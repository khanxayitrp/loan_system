import { createHash, createHmac, randomUUID } from 'crypto';

export type OtpPurpose =
  | 'customer_registration'
  | 'login'
  | 'password_reset'
  | 'contract_signing'
  | 'disbursement';

export type SmsTemplate =
  | 'customer_registration_success'
  | 'loan_approved'
  | 'payment_reminder';

export type SmsMode = 'live' | 'sandbox';

export interface FetchResponseLike {
  ok: boolean;
  status: number;
  text(): Promise<string>;
}

export type FetchLike = (
  url: string,
  init: {
    method: string;
    headers: Record<string, string>;
    body?: string;
    signal?: AbortSignal;
  }
) => Promise<FetchResponseLike>;

export interface SmsClientConfig {
  baseUrl: string;
  apiKeyId: string;
  apiSecret: string;
  timeoutMs?: number;
  maxRetries?: number;
  fetchImpl?: FetchLike;
}

export interface ApiMeta {
  request_id: string;
  tenant_id?: string;
  mode?: SmsMode;
  replayed?: boolean;
}

export interface ApiSuccess<T> {
  success: true;
  message: string;
  data: T;
  meta: ApiMeta;
}

export interface ApiFailure {
  success: false;
  message: string;
  error: {
    code: string;
    details?: unknown;
  };
  meta: ApiMeta;
}

export type ApiEnvelope<T> = ApiSuccess<T> | ApiFailure;

export interface RequestOtpResult {
  request_id: string;
  channel: 'sms';
  expires_in: number;
  resend_after: number;
  dev_otp?: string;
}

export interface VerifyOtpResult {
  verified: true;
  otp_request_id: string;
}

export interface SendSmsResult {
  message_id: string;
  status: 'sent' | 'simulated';
}

export interface MessageStatusResult {
  message_id: string;
  status: 'sent' | 'simulated' | 'failed';
  provider_transaction_id?: string;
  created_at: string;
}

export interface RequestOtpInput {
  phoneNumber: string;
  purpose: OtpPurpose;
}

export interface VerifyOtpInput {
  phoneNumber: string;
  purpose: OtpPurpose;
  code: string;
}

export interface SendSmsInput {
  phoneNumber: string;
  template: SmsTemplate;
  variables?: Record<string, string>;
}

export interface CallOptions {
  idempotencyKey?: string;
}

export class SmsApiError extends Error {
  public readonly statusCode: number;
  public readonly code: string;
  public readonly details?: unknown;
  public readonly requestId?: string;

  constructor(
    statusCode: number,
    code: string,
    message: string,
    details?: unknown,
    requestId?: string
  ) {
    super(message);
    this.name = 'SmsApiError';
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
    this.requestId = requestId;
  }
}

const OTP_REQUEST_PATH = '/api/v1/integrations/otp/request';
const OTP_VERIFY_PATH = '/api/v1/integrations/otp/verify';
const SMS_SEND_PATH = '/api/v1/integrations/sms/send';

const delay = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

const resolveFetch = (provided?: FetchLike): FetchLike => {
  if (provided) {
    return provided;
  }

  const globalFetch = (globalThis as { fetch?: FetchLike }).fetch;
  if (!globalFetch) {
    throw new Error('global fetch is unavailable; pass SmsClientConfig.fetchImpl');
  }

  return globalFetch;
};

export class SmsClient {
  private readonly baseUrl: string;
  private readonly apiKeyId: string;
  private readonly apiSecret: string;
  private readonly timeoutMs: number;
  private readonly maxRetries: number;
  private readonly fetchImpl: FetchLike;

  constructor(config: SmsClientConfig) {
    if (!config.baseUrl || !config.apiKeyId || !config.apiSecret) {
      throw new Error('baseUrl, apiKeyId and apiSecret are required');
    }

    this.baseUrl = config.baseUrl.replace(/\/+$/, '');
    this.apiKeyId = config.apiKeyId;
    this.apiSecret = config.apiSecret;
    this.timeoutMs = config.timeoutMs ?? 15000;
    this.maxRetries = Math.max(0, config.maxRetries ?? 2);
    this.fetchImpl = resolveFetch(config.fetchImpl);
  }

  public requestOtp(input: RequestOtpInput, options?: CallOptions): Promise<ApiSuccess<RequestOtpResult>> {
    return this.call<RequestOtpResult>(
      'POST',
      OTP_REQUEST_PATH,
      { phone_number: input.phoneNumber, purpose: input.purpose },
      { idempotencyKey: options?.idempotencyKey ?? randomUUID(), retryable: true }
    );
  }

  public verifyOtp(input: VerifyOtpInput): Promise<ApiSuccess<VerifyOtpResult>> {
    return this.call<VerifyOtpResult>(
      'POST',
      OTP_VERIFY_PATH,
      { phone_number: input.phoneNumber, purpose: input.purpose, code: input.code },
      { retryable: false }
    );
  }

  public sendSms(input: SendSmsInput, options?: CallOptions): Promise<ApiSuccess<SendSmsResult>> {
    return this.call<SendSmsResult>(
      'POST',
      SMS_SEND_PATH,
      {
        phone_number: input.phoneNumber,
        template: input.template,
        variables: input.variables ?? {},
      },
      { idempotencyKey: options?.idempotencyKey ?? randomUUID(), retryable: true }
    );
  }

  public getMessageStatus(messageId: string): Promise<ApiSuccess<MessageStatusResult>> {
    return this.call<MessageStatusResult>(
      'GET',
      `/api/v1/integrations/sms/${encodeURIComponent(messageId)}/status`,
      undefined,
      { retryable: true }
    );
  }

  private buildHeaders(
    method: 'GET' | 'POST',
    path: string,
    rawBody: string,
    idempotencyKey?: string
  ): Record<string, string> {
    const timestamp = Math.floor(Date.now() / 1000).toString();
    const nonce = randomUUID();
    const bodyHash = createHash('sha256').update(rawBody).digest('hex');
    const signingPayload = `${timestamp}.${method}.${path}.${bodyHash}`;
    const signature = createHmac('sha256', this.apiSecret).update(signingPayload).digest('hex');

    return {
      'X-Api-Key': this.apiKeyId,
      'X-Timestamp': timestamp,
      'X-Nonce': nonce,
      'X-Signature': signature,
      ...(rawBody ? { 'Content-Type': 'application/json' } : {}),
      ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}),
    };
  }

  private async call<T>(
    method: 'GET' | 'POST',
    path: string,
    body: unknown,
    options: { idempotencyKey?: string; retryable: boolean }
  ): Promise<ApiSuccess<T>> {
    const rawBody = body === undefined ? '' : JSON.stringify(body);
    const maxAttempts = options.retryable ? this.maxRetries + 1 : 1;

    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      try {
        return await this.execute<T>(method, path, rawBody, options.idempotencyKey);
      } catch (error) {
        if (!this.shouldRetry(error) || attempt === maxAttempts - 1) {
          throw error;
        }
        await delay(300 * 2 ** attempt + Math.floor(Math.random() * 100));
      }
    }

    throw new Error('unreachable');
  }

  private async execute<T>(
    method: 'GET' | 'POST',
    path: string,
    rawBody: string,
    idempotencyKey?: string
  ): Promise<ApiSuccess<T>> {
    const headers = this.buildHeaders(method, path, rawBody, idempotencyKey);

    let response: FetchResponseLike;
    try {
      response = await this.fetchImpl(`${this.baseUrl}${path}`, {
        method,
        headers,
        body: method === 'POST' ? rawBody : undefined,
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (error) {
      throw new SmsApiError(
        0,
        'NETWORK_ERROR',
        error instanceof Error ? error.message : 'Network error'
      );
    }

    const text = await response.text();
    let payload: unknown;

    try {
      payload = text ? JSON.parse(text) : {};
    } catch {
      throw new SmsApiError(response.status, 'INVALID_RESPONSE', 'Response is not valid JSON');
    }

    const envelope = payload as ApiEnvelope<T>;

    if (!response.ok || envelope.success !== true) {
      const failure = payload as Partial<ApiFailure>;
      throw new SmsApiError(
        response.status,
        failure.error?.code ?? 'HTTP_ERROR',
        failure.message ?? `HTTP ${response.status}`,
        failure.error?.details,
        failure.meta?.request_id
      );
    }

    return envelope;
  }

  private shouldRetry(error: unknown): boolean {
    if (!(error instanceof SmsApiError)) {
      return false;
    }
    return error.statusCode === 0 || error.statusCode === 429 || error.statusCode >= 500;
  }
}
