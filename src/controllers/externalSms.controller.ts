import { Request, Response } from 'express';
import { randomUUID } from 'crypto';
import { externalSmsService } from '../services/externalSms.service';
import { sendExternalError } from '../middlewares/externalAuth.middleware';
import {
  ApiMeta,
  ApiSuccess,
  ExternalApiError,
  ExternalRequestContext,
  OtpPurpose,
  SendSmsResult,
  VerifyOtpResult,
} from '../types/externalSms.types';
import { logger } from '../utils/logger';

const buildContext = (req: Request): ExternalRequestContext | null => {
  if (!req.externalClient) {
    return null;
  }

  return {
    client: req.externalClient,
    requestId: req.externalRequestId || randomUUID(),
    ip: req.ip,
  };
};

const getBody = (req: Request): Record<string, unknown> => {
  if (typeof req.body !== 'object' || req.body === null || Array.isArray(req.body)) {
    throw new ExternalApiError('VALIDATION_ERROR', 422, 'Request body must be a JSON object.');
  }
  return req.body as Record<string, unknown>;
};

const requireString = (body: Record<string, unknown>, key: string): string => {
  const value = body[key];
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new ExternalApiError('VALIDATION_ERROR', 422, `${key} is required.`);
  }
  return value;
};

const getMeta = (ctx: ExternalRequestContext, replayed?: boolean): ApiMeta => ({
  request_id: ctx.requestId,
  tenant_id: ctx.client.tenantId,
  mode: ctx.client.mode,
  ...(replayed !== undefined ? { replayed } : {}),
});

const getIdempotencyKey = (req: Request): string | undefined => {
  const header = req.headers['idempotency-key'];
  if (Array.isArray(header)) {
    return header[0];
  }
  return header;
};

const respondError = (res: Response, error: unknown, meta: ApiMeta): void => {
  if (error instanceof ExternalApiError) {
    sendExternalError(res, error.statusCode, error.code, error.message, meta, error.details);
    return;
  }

  logger.error('[ExternalSMS] Unhandled error', {
    request_id: meta.request_id,
    tenant_id: meta.tenant_id,
    error: error instanceof Error ? error.message : 'unknown',
  });

  sendExternalError(res, 500, 'INTERNAL_ERROR', 'Internal server error.', meta);
};

export const requestOtp = async (req: Request, res: Response): Promise<void> => {
  const ctx = buildContext(req);
  if (!ctx) {
    sendExternalError(res, 401, 'AUTH_REQUIRED', 'Authentication required.', {
      request_id: randomUUID(),
    });
    return;
  }

  const meta = getMeta(ctx);

  try {
    const body = getBody(req);
    const phoneNumber = requireString(body, 'phone_number');
    const purpose = requireString(body, 'purpose') as OtpPurpose;

    const { data, replayed } = await externalSmsService.executeIdempotent(
      ctx,
      getIdempotencyKey(req),
      () => externalSmsService.requestOtp(ctx, { phoneNumber, purpose }),
    );

    const response: ApiSuccess<typeof data> = {
      success: true,
      message: ctx.client.mode === 'sandbox' ? 'OTP simulated (sandbox mode).' : 'OTP sent.',
      data,
      meta: getMeta(ctx, replayed),
    };
    res.status(200).json(response);
  } catch (error) {
    respondError(res, error, meta);
  }
};

export const verifyOtp = async (req: Request, res: Response): Promise<void> => {
  const ctx = buildContext(req);
  if (!ctx) {
    sendExternalError(res, 401, 'AUTH_REQUIRED', 'Authentication required.', {
      request_id: randomUUID(),
    });
    return;
  }

  const meta = getMeta(ctx);

  try {
    const body = getBody(req);
    const phoneNumber = requireString(body, 'phone_number');
    const purpose = requireString(body, 'purpose') as OtpPurpose;
    const code = requireString(body, 'code');

    const data: VerifyOtpResult = await externalSmsService.verifyOtp(ctx, {
      phoneNumber,
      purpose,
      code,
    });

    const response: ApiSuccess<VerifyOtpResult> = {
      success: true,
      message: 'OTP verified.',
      data,
      meta,
    };
    res.status(200).json(response);
  } catch (error) {
    respondError(res, error, meta);
  }
};

export const sendSms = async (req: Request, res: Response): Promise<void> => {
  const ctx = buildContext(req);
  if (!ctx) {
    sendExternalError(res, 401, 'AUTH_REQUIRED', 'Authentication required.', {
      request_id: randomUUID(),
    });
    return;
  }

  const meta = getMeta(ctx);

  try {
    const body = getBody(req);
    const phoneNumber = requireString(body, 'phone_number');
    const template = requireString(body, 'template');

    const rawVariables = body.variables;
    if (
      rawVariables !== undefined &&
      (typeof rawVariables !== 'object' || rawVariables === null || Array.isArray(rawVariables))
    ) {
      throw new ExternalApiError('VALIDATION_ERROR', 422, 'variables must be a JSON object.');
    }

    const variables = (rawVariables as Record<string, unknown> | undefined) ?? {};
    const templateVariables: Record<string, string> = {};
    for (const [key, value] of Object.entries(variables)) {
      if (typeof value !== 'string') {
        throw new ExternalApiError('VALIDATION_ERROR', 422, `variables.${key} must be a string.`);
      }
      templateVariables[key] = value;
    }

    const { data, replayed } = await externalSmsService.executeIdempotent(
      ctx,
      getIdempotencyKey(req),
      () =>
        externalSmsService.sendSms(ctx, { phoneNumber, template, variables: templateVariables }),
    );

    const response: ApiSuccess<SendSmsResult> = {
      success: true,
      message: ctx.client.mode === 'sandbox' ? 'SMS simulated (sandbox mode).' : 'SMS sent.',
      data,
      meta: getMeta(ctx, replayed),
    };
    res.status(200).json(response);
  } catch (error) {
    respondError(res, error, meta);
  }
};

export const getSmsStatus = async (req: Request, res: Response): Promise<void> => {
  const ctx = buildContext(req);
  if (!ctx) {
    sendExternalError(res, 401, 'AUTH_REQUIRED', 'Authentication required.', {
      request_id: randomUUID(),
    });
    return;
  }

  const meta = getMeta(ctx);

  try {
    const data = await externalSmsService.getMessageStatus(req.params.messageId);

    const response: ApiSuccess<typeof data> = {
      success: true,
      message: 'Message status retrieved.',
      data,
      meta,
    };
    res.status(200).json(response);
  } catch (error) {
    respondError(res, error, meta);
  }
};
