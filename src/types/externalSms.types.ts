import type { ExternalSmsMode, ExternalSmsScope } from '../config/externalSms.config';

export interface ExternalClientContext {
  keyId: string;
  tenantId: string;
  scopes: ExternalSmsScope[];
  mode: ExternalSmsMode;
}

export interface ExternalRequestContext {
  client: ExternalClientContext;
  requestId: string;
  ip?: string;
}

export type OtpPurpose =
  | 'customer_registration'
  | 'login'
  | 'password_reset'
  | 'contract_signing'
  | 'disbursement';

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
  template: string;
  variables: Record<string, string>;
}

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

export interface SmsMessageStatusResult {
  message_id: string;
  status: 'sent' | 'simulated' | 'failed';
  provider_transaction_id?: string;
  created_at: string;
}

export interface StoredOtpRecord {
  hash: string;
  attempts: number;
  requestId: string;
  createdAt: string;
  expiresAt: string;
}

export interface SmsTemplateDefinition {
  requiredVariables: string[];
  build: (variables: Record<string, string>) => string;
}

export interface ApiMeta {
  request_id: string;
  tenant_id?: string;
  mode?: ExternalSmsMode;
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

/**
 * Domain error that controllers translate into a stable API envelope.
 * `message` is safe to return to external callers.
 */
export class ExternalApiError extends Error {
  public readonly code: string;
  public readonly statusCode: number;
  public readonly details?: unknown;

  constructor(code: string, statusCode: number, message: string, details?: unknown) {
    super(message);
    this.name = 'ExternalApiError';
    this.code = code;
    this.statusCode = statusCode;
    this.details = details;
    Error.captureStackTrace(this, this.constructor);
  }
}
