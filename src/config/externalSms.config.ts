import dotenv from 'dotenv';
import { randomBytes } from 'crypto';
import { logger } from '../utils/logger';
import { smsConfig } from './sms.config';

dotenv.config();

export type ExternalSmsMode = 'live' | 'sandbox';
export type ExternalSmsScope = 'otp:request' | 'otp:verify' | 'sms:send';

const ALLOWED_SCOPES: ExternalSmsScope[] = ['otp:request', 'otp:verify', 'sms:send'];

export interface ExternalSmsClientConfig {
  keyId: string;
  secret: string;
  tenantId: string;
  scopes: ExternalSmsScope[];
  mode: ExternalSmsMode;
}

export interface ExternalSmsConfig {
  enabled: boolean;
  clients: ExternalSmsClientConfig[];
  defaultMode: ExternalSmsMode;
  sandboxReturnOtp: boolean;
  signatureTtlSeconds: number;
  otp: {
    length: number;
    expiryMinutes: number;
    maxAttempts: number;
    resendCooldownSeconds: number;
    dailyLimitPerPhone: number;
    hashSecret: string;
  };
}

const parseMode = (value: string | undefined, fallback: ExternalSmsMode): ExternalSmsMode => {
  return value === 'live' || value === 'sandbox' ? value : fallback;
};

const parsePositiveInt = (value: string | undefined, fallback: number): number => {
  const parsed = parseInt(value || '', 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
};

const isScope = (value: unknown): value is ExternalSmsScope => {
  return typeof value === 'string' && ALLOWED_SCOPES.includes(value as ExternalSmsScope);
};

/**
 * Clients are provided through the EXTERNAL_SMS_CLIENTS env var as a JSON array.
 * Secrets MUST come from env / a secret manager and are never logged.
 */
const parseClients = (
  raw: string | undefined,
  defaultMode: ExternalSmsMode,
): ExternalSmsClientConfig[] => {
  if (!raw) {
    return [];
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    logger.error(
      '[ExternalSMS] EXTERNAL_SMS_CLIENTS is not valid JSON. External SMS API stays disabled.',
    );
    return [];
  }

  if (!Array.isArray(parsed)) {
    logger.error(
      '[ExternalSMS] EXTERNAL_SMS_CLIENTS must be a JSON array. External SMS API stays disabled.',
    );
    return [];
  }

  const clients: ExternalSmsClientConfig[] = [];

  parsed.forEach((item, index) => {
    if (typeof item !== 'object' || item === null) {
      logger.warn(`[ExternalSMS] Skipping client at index ${index}: not an object`);
      return;
    }

    const candidate = item as Record<string, unknown>;
    const keyId = typeof candidate.key_id === 'string' ? candidate.key_id.trim() : '';
    const secret = typeof candidate.secret === 'string' ? candidate.secret : '';
    const tenantId = typeof candidate.tenant_id === 'string' ? candidate.tenant_id.trim() : '';
    const scopes = Array.isArray(candidate.scopes) ? candidate.scopes.filter(isScope) : [];
    const mode = parseMode(
      typeof candidate.mode === 'string' ? candidate.mode : undefined,
      defaultMode,
    );

    if (!keyId || keyId.length > 64) {
      logger.warn(`[ExternalSMS] Skipping client at index ${index}: invalid key_id`);
      return;
    }
    if (secret.length < 32) {
      logger.warn(
        `[ExternalSMS] Skipping client "${keyId}": secret must be at least 32 characters`,
      );
      return;
    }
    if (!tenantId || tenantId.length > 64) {
      logger.warn(`[ExternalSMS] Skipping client "${keyId}": invalid tenant_id`);
      return;
    }
    if (scopes.length === 0) {
      logger.warn(`[ExternalSMS] Skipping client "${keyId}": no valid scopes`);
      return;
    }

    clients.push({ keyId, secret, tenantId, scopes, mode });
  });

  return clients;
};

const defaultMode = parseMode(process.env.EXTERNAL_SMS_DEFAULT_MODE, 'sandbox');
const clients = parseClients(process.env.EXTERNAL_SMS_CLIENTS, defaultMode);
const enabled = process.env.EXTERNAL_SMS_ENABLED !== 'false' && clients.length > 0;

let hashSecret = process.env.EXTERNAL_SMS_OTP_HASH_SECRET || '';
if (hashSecret.length < 32) {
  hashSecret = randomBytes(32).toString('hex');
  logger.warn(
    '[ExternalSMS] EXTERNAL_SMS_OTP_HASH_SECRET is missing or too short. ' +
      'Using an ephemeral secret; OTPs become invalid after a restart. Set a stable secret in production.',
  );
}

export const externalSmsConfig: ExternalSmsConfig = {
  enabled,
  clients,
  defaultMode,
  sandboxReturnOtp: process.env.EXTERNAL_SMS_SANDBOX_RETURN_OTP === 'true',
  signatureTtlSeconds: parsePositiveInt(process.env.EXTERNAL_SMS_SIGNATURE_TTL_SECONDS, 300),
  otp: {
    length: smsConfig.otp.length,
    expiryMinutes: smsConfig.otp.expiryMinutes,
    maxAttempts: smsConfig.otp.maxAttempts || 5,
    resendCooldownSeconds: parsePositiveInt(
      process.env.EXTERNAL_SMS_OTP_RESEND_COOLDOWN_SECONDS,
      60,
    ),
    dailyLimitPerPhone: parsePositiveInt(process.env.EXTERNAL_SMS_OTP_DAILY_LIMIT_PER_PHONE, 10),
    hashSecret,
  },
};

export const findExternalClient = (keyId: string): ExternalSmsClientConfig | undefined => {
  return externalSmsConfig.clients.find((client) => client.keyId === keyId);
};
