import { Request, Response, NextFunction } from 'express';
import { createHash, createHmac, randomUUID, timingSafeEqual } from 'crypto';
import { externalSmsConfig, findExternalClient } from '../config/externalSms.config';
import {
  ApiFailure,
  ApiMeta,
  ExternalClientContext,
  ExternalApiError,
} from '../types/externalSms.types';
import redisService from '../services/redis.service';
import { logger } from '../utils/logger';

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      rawBody?: Buffer;
      externalClient?: ExternalClientContext;
      externalRequestId?: string;
    }
  }
}

const getHeader = (value: string | string[] | undefined): string | undefined => {
  if (Array.isArray(value)) {
    return value[0];
  }
  return value;
};

const getRequestId = (req: Request): string => {
  const headerId = getHeader(req.headers['x-request-id']);
  if (headerId && headerId.length > 0 && headerId.length <= 128 && /^[\w.:-]+$/.test(headerId)) {
    return headerId;
  }
  return randomUUID();
};

export const sendExternalError = (
  res: Response,
  statusCode: number,
  code: string,
  message: string,
  meta: ApiMeta,
  details?: unknown,
): void => {
  const body: ApiFailure = {
    success: false,
    message,
    error: {
      code,
      ...(details !== undefined ? { details } : {}),
    },
    meta,
  };
  res.status(statusCode).json(body);
};

const safeEqualHex = (provided: string, expected: string): boolean => {
  if (!/^[a-f0-9]+$/i.test(provided)) {
    return false;
  }

  const providedBuffer = Buffer.from(provided, 'hex');
  const expectedBuffer = Buffer.from(expected, 'hex');

  if (providedBuffer.length !== expectedBuffer.length) {
    return false;
  }

  return timingSafeEqual(providedBuffer, expectedBuffer);
};

/**
 * Server-to-server authentication:
 *   X-Api-Key   -> key_id configured in EXTERNAL_SMS_CLIENTS
 *   X-Timestamp -> unix seconds, must be within EXTERNAL_SMS_SIGNATURE_TTL_SECONDS
 *   X-Nonce     -> unique per request, replay-protected in Redis
 *   X-Signature -> HMAC-SHA256(secret, `${timestamp}.${METHOD}.${originalUrl}.${sha256(rawBody)}`)
 */
export const externalClientAuth = (requiredScope: ExternalClientContext['scopes'][number]) => {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const requestId = getRequestId(req);
    req.externalRequestId = requestId;
    res.setHeader('X-Request-Id', requestId);

    try {
      if (!externalSmsConfig.enabled) {
        sendExternalError(
          res,
          503,
          'EXTERNAL_SMS_DISABLED',
          'External SMS API is not configured on this server.',
          { request_id: requestId },
        );
        return;
      }

      if (!redisService.isClientConnected()) {
        sendExternalError(
          res,
          503,
          'SERVICE_UNAVAILABLE',
          'Authentication cache is unavailable. Please retry later.',
          { request_id: requestId },
        );
        return;
      }

      const keyId = getHeader(req.headers['x-api-key']);
      if (!keyId) {
        sendExternalError(res, 401, 'AUTH_INVALID_API_KEY', 'Missing X-Api-Key header.', {
          request_id: requestId,
        });
        return;
      }

      const client = findExternalClient(keyId);
      if (!client) {
        logger.warn('[ExternalSMS] Unknown API key presented', {
          request_id: requestId,
          ip: req.ip,
        });
        sendExternalError(res, 401, 'AUTH_INVALID_API_KEY', 'Invalid API key.', {
          request_id: requestId,
        });
        return;
      }

      const clientContext: ExternalClientContext = {
        keyId: client.keyId,
        tenantId: client.tenantId,
        scopes: client.scopes,
        mode: client.mode,
      };
      const meta: ApiMeta = {
        request_id: requestId,
        tenant_id: client.tenantId,
        mode: client.mode,
      };

      const timestampHeader = getHeader(req.headers['x-timestamp']);
      const timestamp = Number(timestampHeader);
      const nowSeconds = Math.floor(Date.now() / 1000);

      if (
        !timestampHeader ||
        !Number.isFinite(timestamp) ||
        Math.abs(nowSeconds - timestamp) > externalSmsConfig.signatureTtlSeconds
      ) {
        sendExternalError(
          res,
          401,
          'AUTH_TIMESTAMP_EXPIRED',
          'Request timestamp is missing or outside the allowed window.',
          meta,
        );
        return;
      }

      const signature = (getHeader(req.headers['x-signature']) || '').trim().toLowerCase();
      if (!signature) {
        sendExternalError(res, 401, 'AUTH_INVALID_SIGNATURE', 'Missing X-Signature header.', meta);
        return;
      }

      const bodyHash = createHash('sha256')
        .update(req.rawBody ?? Buffer.alloc(0))
        .digest('hex');
      const signingPayload = `${timestampHeader}.${req.method.toUpperCase()}.${req.originalUrl}.${bodyHash}`;
      const expectedSignature = createHmac('sha256', client.secret)
        .update(signingPayload)
        .digest('hex');

      if (!safeEqualHex(signature, expectedSignature)) {
        logger.warn('[ExternalSMS] Signature mismatch', {
          request_id: requestId,
          api_key_id: client.keyId,
          ip: req.ip,
        });
        sendExternalError(res, 401, 'AUTH_INVALID_SIGNATURE', 'Invalid request signature.', meta);
        return;
      }

      if (!client.scopes.includes(requiredScope)) {
        sendExternalError(
          res,
          403,
          'AUTH_INSUFFICIENT_SCOPE',
          `API key is not allowed to ${requiredScope}.`,
          meta,
        );
        return;
      }

      const nonce = (getHeader(req.headers['x-nonce']) || '').trim();
      if (nonce.length < 8 || nonce.length > 128) {
        sendExternalError(
          res,
          400,
          'AUTH_INVALID_NONCE',
          'X-Nonce header must be 8-128 characters.',
          meta,
        );
        return;
      }

      const nonceKey = `ext:nonce:${client.keyId}:${nonce}`;
      const acceptedNonce = await redisService.setLock(
        nonceKey,
        requestId,
        externalSmsConfig.signatureTtlSeconds,
      );
      if (!acceptedNonce) {
        sendExternalError(res, 401, 'AUTH_NONCE_REUSED', 'Nonce has already been used.', meta);
        return;
      }

      req.externalClient = clientContext;
      next();
    } catch (error) {
      logger.error('[ExternalSMS] Authentication middleware failed', {
        request_id: requestId,
        error: error instanceof Error ? error.message : 'unknown',
      });
      sendExternalError(res, 500, 'INTERNAL_ERROR', 'Internal server error.', {
        request_id: requestId,
      });
    }
  };
};

export const isExternalApiError = (error: unknown): error is ExternalApiError => {
  return error instanceof ExternalApiError;
};
