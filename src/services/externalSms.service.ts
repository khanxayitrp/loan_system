import { createHash, createHmac, randomUUID, timingSafeEqual } from 'crypto';
import { externalSmsConfig } from '../config/externalSms.config';
import { laoTelecomService } from './laotelecom.service';
import redisService from './redis.service';
import { logger } from '../utils/logger';
import {
  createOTPMessage,
  formatPhoneNumber,
  generateOTP,
  isValidLaoPhoneNumber,
} from '../utils/otp';
import {
  ExternalApiError,
  ExternalRequestContext,
  OtpPurpose,
  RequestOtpInput,
  RequestOtpResult,
  SendSmsInput,
  SendSmsResult,
  SmsMessageStatusResult,
  SmsTemplateDefinition,
  StoredOtpRecord,
  VerifyOtpInput,
  VerifyOtpResult,
} from '../types/externalSms.types';

const OTP_KEY_PREFIX = 'ext:otp:';
const OTP_COOLDOWN_PREFIX = 'ext:otp:cd:';
const OTP_DAILY_PREFIX = 'ext:otp:daily:';
const OTP_VERIFY_LOCK_PREFIX = 'ext:otp:verify:';
const SMS_STATUS_PREFIX = 'ext:sms:msg:';
const IDEMPOTENCY_PREFIX = 'ext:idem:';

const IDEMPOTENCY_TTL_SECONDS = 24 * 60 * 60;
const SMS_STATUS_TTL_SECONDS = 24 * 60 * 60;

export const OTP_PURPOSES: OtpPurpose[] = [
  'customer_registration',
  'login',
  'password_reset',
  'contract_signing',
  'disbursement',
];

const VARIABLE_PATTERN = /^[\p{L}\p{N} .,'/-]+$/u;

/**
 * Template-only SMS. External callers can never send free text,
 * which prevents the gateway from being abused for phishing or spam.
 */
const SMS_TEMPLATES: Record<string, SmsTemplateDefinition> = {
  customer_registration_success: {
    requiredVariables: ['name'],
    build: (variables) => `INSEE: ຍິນດີຕ້ອນຮັບ ${variables.name}. ບັນຊີຂອງທ່ານຖືກສ້າງສຳເລັດແລ້ວ.`,
  },
  loan_approved: {
    requiredVariables: ['loan_no'],
    build: (variables) =>
      `INSEE: ສິນເຊື່ອເລກທີ ${variables.loan_no} ໄດ້ຮັບການອະນຸມັດແລ້ວ. ກະລຸນາກວດສອບໃນແອັບ.`,
  },
  payment_reminder: {
    requiredVariables: ['amount', 'due_date'],
    build: (variables) => `INSEE: ກະລຸນາຊຳລະ ${variables.amount} ₭ ພາຍໃນ ${variables.due_date}.`,
  },
};

const maskPhoneNumber = (formattedPhone: string): string => {
  if (formattedPhone.length <= 6) {
    return '***';
  }
  return `${formattedPhone.slice(0, 4)}${'*'.repeat(Math.max(3, formattedPhone.length - 6))}${formattedPhone.slice(-2)}`;
};

const getDailyKey = (): string => {
  const localDate = new Date(Date.now() + 7 * 60 * 60 * 1000).toISOString().slice(0, 10);
  return localDate;
};

const safeEqualHex = (provided: string, expected: string): boolean => {
  const providedBuffer = Buffer.from(provided, 'hex');
  const expectedBuffer = Buffer.from(expected, 'hex');

  if (providedBuffer.length !== expectedBuffer.length) {
    return false;
  }

  return timingSafeEqual(providedBuffer, expectedBuffer);
};

class ExternalSmsService {
  private static instance: ExternalSmsService;

  private constructor() {}

  public static getInstance(): ExternalSmsService {
    if (!ExternalSmsService.instance) {
      ExternalSmsService.instance = new ExternalSmsService();
    }
    return ExternalSmsService.instance;
  }

  private assertRedisAvailable(): void {
    if (!redisService.isClientConnected()) {
      throw new ExternalApiError(
        'SERVICE_UNAVAILABLE',
        503,
        'OTP store is unavailable. Please retry later.',
      );
    }
  }

  private normalizePhone(phoneNumber: unknown): { formatted: string; masked: string } {
    if (
      typeof phoneNumber !== 'string' ||
      phoneNumber.trim().length === 0 ||
      phoneNumber.length > 30
    ) {
      throw new ExternalApiError(
        'VALIDATION_ERROR',
        422,
        'phone_number must be a non-empty string.',
      );
    }

    if (!isValidLaoPhoneNumber(phoneNumber)) {
      throw new ExternalApiError(
        'VALIDATION_ERROR',
        422,
        'phone_number is not a valid Lao phone number.',
      );
    }

    const formatted = formatPhoneNumber(phoneNumber);
    return { formatted, masked: maskPhoneNumber(formatted) };
  }

  private assertOtpPurpose(purpose: unknown): asserts purpose is OtpPurpose {
    if (typeof purpose !== 'string' || !OTP_PURPOSES.includes(purpose as OtpPurpose)) {
      throw new ExternalApiError(
        'VALIDATION_ERROR',
        422,
        `purpose must be one of: ${OTP_PURPOSES.join(', ')}.`,
      );
    }
  }

  private otpKey(tenantId: string, purpose: OtpPurpose, phone: string): string {
    return `${OTP_KEY_PREFIX}${tenantId}:${purpose}:${phone}`;
  }

  private hashOtp(tenantId: string, purpose: OtpPurpose, phone: string, code: string): string {
    return createHmac('sha256', externalSmsConfig.otp.hashSecret)
      .update(`${tenantId}:${purpose}:${phone}:${code}`)
      .digest('hex');
  }

  private sanitizeVariable(name: string, value: unknown): string {
    if (typeof value !== 'string') {
      throw new ExternalApiError('VALIDATION_ERROR', 422, `variables.${name} must be a string.`);
    }

    const trimmed = value.trim();
    if (trimmed.length === 0 || trimmed.length > 60 || !VARIABLE_PATTERN.test(trimmed)) {
      throw new ExternalApiError(
        'VALIDATION_ERROR',
        422,
        `variables.${name} is empty, too long, or contains invalid characters.`,
      );
    }

    return trimmed;
  }

  public async requestOtp(
    ctx: ExternalRequestContext,
    input: RequestOtpInput,
  ): Promise<RequestOtpResult> {
    this.assertRedisAvailable();
    this.assertOtpPurpose(input.purpose);

    const { formatted, masked } = this.normalizePhone(input.phoneNumber);
    const startedAt = Date.now();
    const tenantId = ctx.client.tenantId;
    const purpose = input.purpose;

    const cooldownKey = `${OTP_COOLDOWN_PREFIX}${tenantId}:${formatted}`;
    const cooldownAcquired = await redisService.setLock(
      cooldownKey,
      ctx.requestId,
      externalSmsConfig.otp.resendCooldownSeconds,
    );

    if (!cooldownAcquired) {
      const ttl = await redisService.ttl(cooldownKey);
      throw new ExternalApiError(
        'OTP_RATE_LIMITED',
        429,
        'Please wait before requesting another OTP.',
        {
          retry_after: ttl > 0 ? ttl : externalSmsConfig.otp.resendCooldownSeconds,
        },
      );
    }

    const dailyKey = `${OTP_DAILY_PREFIX}${tenantId}:${formatted}:${getDailyKey()}`;
    const dailyCount = await redisService.incr(dailyKey);
    if (dailyCount === 1) {
      await redisService.expire(dailyKey, 90_000);
    }
    if (dailyCount > externalSmsConfig.otp.dailyLimitPerPhone) {
      throw new ExternalApiError(
        'OTP_RATE_LIMITED',
        429,
        'Daily OTP limit reached for this phone number.',
        {
          retry_after: 86_400,
        },
      );
    }

    const otp = generateOTP(externalSmsConfig.otp.length);
    const expiresIn = externalSmsConfig.otp.expiryMinutes * 60;
    const isSandbox = ctx.client.mode === 'sandbox';

    if (!isSandbox) {
      const smsResult = await laoTelecomService.sendSMS(
        formatted,
        createOTPMessage(otp, externalSmsConfig.otp.expiryMinutes),
      );

      if (smsResult.status !== 'success') {
        logger.error('[ExternalSMS] otp.provider_failed', {
          request_id: ctx.requestId,
          tenant_id: tenantId,
          api_key_id: ctx.client.keyId,
          purpose,
          phone: masked,
          error_code: smsResult.errorCode,
          latency_ms: Date.now() - startedAt,
        });
        throw new ExternalApiError(
          'SMS_PROVIDER_ERROR',
          502,
          'SMS provider failed to accept the message.',
        );
      }
    }

    const now = new Date();
    const record: StoredOtpRecord = {
      hash: this.hashOtp(tenantId, purpose, formatted, otp),
      attempts: 0,
      requestId: ctx.requestId,
      createdAt: now.toISOString(),
      expiresAt: new Date(now.getTime() + expiresIn * 1000).toISOString(),
    };
    await redisService.set(
      this.otpKey(tenantId, purpose, formatted),
      JSON.stringify(record),
      expiresIn,
    );

    logger.info('[ExternalSMS] otp.requested', {
      request_id: ctx.requestId,
      tenant_id: tenantId,
      api_key_id: ctx.client.keyId,
      purpose,
      phone: masked,
      mode: ctx.client.mode,
      latency_ms: Date.now() - startedAt,
    });

    const result: RequestOtpResult = {
      request_id: ctx.requestId,
      channel: 'sms',
      expires_in: expiresIn,
      resend_after: externalSmsConfig.otp.resendCooldownSeconds,
    };

    if (isSandbox && externalSmsConfig.sandboxReturnOtp) {
      result.dev_otp = otp;
    }

    return result;
  }

  public async verifyOtp(
    ctx: ExternalRequestContext,
    input: VerifyOtpInput,
  ): Promise<VerifyOtpResult> {
    this.assertRedisAvailable();
    this.assertOtpPurpose(input.purpose);

    const { formatted, masked } = this.normalizePhone(input.phoneNumber);

    if (typeof input.code !== 'string' || !/^\d{4,8}$/.test(input.code)) {
      throw new ExternalApiError('VALIDATION_ERROR', 422, 'code must be a 4-8 digit string.');
    }

    const tenantId = ctx.client.tenantId;
    const purpose = input.purpose;
    const otpKey = this.otpKey(tenantId, purpose, formatted);
    const lockKey = `${OTP_VERIFY_LOCK_PREFIX}${tenantId}:${purpose}:${formatted}`;

    const lockAcquired = await redisService.setLock(lockKey, ctx.requestId, 10);
    if (!lockAcquired) {
      throw new ExternalApiError(
        'OTP_IN_PROGRESS',
        409,
        'This OTP is already being verified. Please retry.',
      );
    }

    try {
      const raw = await redisService.get(otpKey);
      if (!raw) {
        throw new ExternalApiError('OTP_INVALID', 400, 'OTP is invalid or has expired.');
      }

      let record: StoredOtpRecord;
      try {
        record = JSON.parse(raw) as StoredOtpRecord;
      } catch {
        await redisService.del(otpKey);
        throw new ExternalApiError('OTP_INVALID', 400, 'OTP is invalid or has expired.');
      }

      const providedHash = this.hashOtp(tenantId, purpose, formatted, input.code);
      const isMatch = safeEqualHex(providedHash, record.hash);

      if (isMatch) {
        // One-time use: delete before returning success.
        await redisService.del(otpKey);
        logger.info('[ExternalSMS] otp.verified', {
          request_id: ctx.requestId,
          tenant_id: tenantId,
          api_key_id: ctx.client.keyId,
          purpose,
          phone: masked,
          otp_request_id: record.requestId,
        });
        return { verified: true, otp_request_id: record.requestId };
      }

      record.attempts += 1;

      if (record.attempts >= externalSmsConfig.otp.maxAttempts) {
        await redisService.del(otpKey);
        logger.warn('[ExternalSMS] otp.max_attempts', {
          request_id: ctx.requestId,
          tenant_id: tenantId,
          api_key_id: ctx.client.keyId,
          purpose,
          phone: masked,
        });
        throw new ExternalApiError(
          'OTP_MAX_ATTEMPTS',
          400,
          'Maximum verification attempts exceeded. Please request a new OTP.',
        );
      }

      const remainingTtl = Math.max(
        1,
        Math.floor((new Date(record.expiresAt).getTime() - Date.now()) / 1000),
      );
      await redisService.set(otpKey, JSON.stringify(record), remainingTtl);

      logger.warn('[ExternalSMS] otp.invalid', {
        request_id: ctx.requestId,
        tenant_id: tenantId,
        api_key_id: ctx.client.keyId,
        purpose,
        phone: masked,
      });

      throw new ExternalApiError('OTP_INVALID', 400, 'OTP is invalid or has expired.');
    } finally {
      await redisService.del(lockKey).catch(() => undefined);
    }
  }

  public async sendSms(ctx: ExternalRequestContext, input: SendSmsInput): Promise<SendSmsResult> {
    this.assertRedisAvailable();

    const template = SMS_TEMPLATES[input.template];
    if (!template) {
      throw new ExternalApiError('SMS_TEMPLATE_NOT_ALLOWED', 422, 'template is not allowed.');
    }

    const { formatted, masked } = this.normalizePhone(input.phoneNumber);
    const variables = input.variables ?? {};
    const rendered: Record<string, string> = {};

    for (const name of template.requiredVariables) {
      rendered[name] = this.sanitizeVariable(name, variables[name]);
    }

    const message = template.build(rendered);
    if (message.length === 0 || message.length > 320) {
      throw new ExternalApiError('VALIDATION_ERROR', 422, 'Rendered message length is invalid.');
    }

    const isSandbox = ctx.client.mode === 'sandbox';
    let messageId: string;
    let status: SendSmsResult['status'];
    let providerTransactionId: string | undefined;

    if (isSandbox) {
      messageId = `sandbox_${randomUUID()}`;
      status = 'simulated';
    } else {
      const smsResult = await laoTelecomService.sendSMS(formatted, message);
      if (smsResult.status !== 'success') {
        logger.error('[ExternalSMS] sms.provider_failed', {
          request_id: ctx.requestId,
          tenant_id: ctx.client.tenantId,
          api_key_id: ctx.client.keyId,
          template: input.template,
          phone: masked,
          error_code: smsResult.errorCode,
        });
        throw new ExternalApiError(
          'SMS_PROVIDER_ERROR',
          502,
          'SMS provider failed to accept the message.',
        );
      }
      messageId = smsResult.messageId || smsResult.transactionId || `local_${randomUUID()}`;
      providerTransactionId = smsResult.transactionId;
      status = 'sent';
    }

    const record: SmsMessageStatusResult = {
      message_id: messageId,
      status,
      created_at: new Date().toISOString(),
      ...(providerTransactionId ? { provider_transaction_id: providerTransactionId } : {}),
    };

    await redisService.set(
      `${SMS_STATUS_PREFIX}${messageId}`,
      JSON.stringify(record),
      SMS_STATUS_TTL_SECONDS,
    );

    logger.info('[ExternalSMS] sms.sent', {
      request_id: ctx.requestId,
      tenant_id: ctx.client.tenantId,
      api_key_id: ctx.client.keyId,
      template: input.template,
      phone: masked,
      mode: ctx.client.mode,
      message_id: messageId,
    });

    return { message_id: messageId, status };
  }

  public async getMessageStatus(messageId: string): Promise<SmsMessageStatusResult> {
    this.assertRedisAvailable();

    if (!/^[A-Za-z0-9_-]{4,64}$/.test(messageId)) {
      throw new ExternalApiError('VALIDATION_ERROR', 422, 'Invalid message id.');
    }

    const raw = await redisService.get(`${SMS_STATUS_PREFIX}${messageId}`);
    if (!raw) {
      throw new ExternalApiError('SMS_MESSAGE_NOT_FOUND', 404, 'Message not found or expired.');
    }

    try {
      return JSON.parse(raw) as SmsMessageStatusResult;
    } catch {
      throw new ExternalApiError('SMS_MESSAGE_NOT_FOUND', 404, 'Message not found or expired.');
    }
  }

  /**
   * Serializes retries that carry the same Idempotency-Key and returns the cached response.
   */
  public async executeIdempotent<T>(
    ctx: ExternalRequestContext,
    idempotencyKey: string | undefined,
    action: () => Promise<T>,
  ): Promise<{ data: T; replayed: boolean }> {
    if (!idempotencyKey) {
      return { data: await action(), replayed: false };
    }

    if (idempotencyKey.length < 8 || idempotencyKey.length > 128) {
      throw new ExternalApiError(
        'VALIDATION_ERROR',
        422,
        'Idempotency-Key must be 8-128 characters.',
      );
    }

    this.assertRedisAvailable();

    const keyHash = createHash('sha256').update(idempotencyKey).digest('hex');
    const cacheKey = `${IDEMPOTENCY_PREFIX}${ctx.client.keyId}:${keyHash}`;
    const lockKey = `${cacheKey}:lock`;

    const lockAcquired = await redisService.setLock(lockKey, ctx.requestId, 30);
    if (!lockAcquired) {
      throw new ExternalApiError(
        'IDEMPOTENCY_IN_PROGRESS',
        409,
        'A request with this Idempotency-Key is already in progress.',
      );
    }

    try {
      const cached = await redisService.get(cacheKey);
      if (cached) {
        try {
          return { data: JSON.parse(cached) as T, replayed: true };
        } catch {
          await redisService.del(cacheKey);
        }
      }

      const result = await action();
      await redisService.set(cacheKey, JSON.stringify(result), IDEMPOTENCY_TTL_SECONDS);
      return { data: result, replayed: false };
    } finally {
      await redisService.del(lockKey).catch(() => undefined);
    }
  }
}

export const externalSmsService = ExternalSmsService.getInstance();
