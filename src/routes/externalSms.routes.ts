import { Router } from 'express';
import { externalClientAuth } from '../middlewares/externalAuth.middleware';
import {
  externalOtpRequestLimiter,
  externalOtpVerifyLimiter,
  externalSmsSendLimiter,
} from '../middlewares/rateLimiter';
import {
  getSmsStatus,
  requestOtp,
  sendSms,
  verifyOtp,
} from '../controllers/externalSms.controller';

const router = Router();

/**
 * @swagger
 * /v1/integrations/otp/request:
 *   post:
 *     summary: Request an OTP over SMS (external server-to-server)
 *     tags: [Integrations]
 *     parameters:
 *       - in: header
 *         name: X-Api-Key
 *         required: true
 *         schema: { type: string }
 *       - in: header
 *         name: X-Timestamp
 *         required: true
 *         schema: { type: string }
 *       - in: header
 *         name: X-Nonce
 *         required: true
 *         schema: { type: string }
 *       - in: header
 *         name: X-Signature
 *         required: true
 *         schema: { type: string }
 *       - in: header
 *         name: Idempotency-Key
 *         required: false
 *         schema: { type: string }
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [phone_number, purpose]
 *             properties:
 *               phone_number:
 *                 type: string
 *                 example: "02099999999"
 *               purpose:
 *                 type: string
 *                 enum: [customer_registration, login, password_reset, contract_signing, disbursement]
 *     responses:
 *       200:
 *         description: OTP sent or simulated (sandbox)
 *       401:
 *         description: Authentication failed
 *       429:
 *         description: Rate limited or cooldown active
 */
router.post(
  '/otp/request',
  externalClientAuth('otp:request'),
  externalOtpRequestLimiter,
  requestOtp,
);

/**
 * @swagger
 * /v1/integrations/otp/verify:
 *   post:
 *     summary: Verify an OTP (one-time use)
 *     tags: [Integrations]
 *     parameters:
 *       - in: header
 *         name: X-Api-Key
 *         required: true
 *         schema: { type: string }
 *       - in: header
 *         name: X-Timestamp
 *         required: true
 *         schema: { type: string }
 *       - in: header
 *         name: X-Nonce
 *         required: true
 *         schema: { type: string }
 *       - in: header
 *         name: X-Signature
 *         required: true
 *         schema: { type: string }
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [phone_number, purpose, code]
 *             properties:
 *               phone_number:
 *                 type: string
 *               purpose:
 *                 type: string
 *                 enum: [customer_registration, login, password_reset, contract_signing, disbursement]
 *               code:
 *                 type: string
 *                 example: "123456"
 *     responses:
 *       200:
 *         description: OTP verified
 *       400:
 *         description: OTP_INVALID or OTP_MAX_ATTEMPTS
 */
router.post('/otp/verify', externalClientAuth('otp:verify'), externalOtpVerifyLimiter, verifyOtp);

/**
 * @swagger
 * /v1/integrations/sms/send:
 *   post:
 *     summary: Send a template-based SMS (no free text)
 *     tags: [Integrations]
 *     parameters:
 *       - in: header
 *         name: X-Api-Key
 *         required: true
 *         schema: { type: string }
 *       - in: header
 *         name: X-Timestamp
 *         required: true
 *         schema: { type: string }
 *       - in: header
 *         name: X-Nonce
 *         required: true
 *         schema: { type: string }
 *       - in: header
 *         name: X-Signature
 *         required: true
 *         schema: { type: string }
 *       - in: header
 *         name: Idempotency-Key
 *         required: false
 *         schema: { type: string }
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [phone_number, template]
 *             properties:
 *               phone_number:
 *                 type: string
 *               template:
 *                 type: string
 *                 enum: [customer_registration_success, loan_approved, payment_reminder]
 *               variables:
 *                 type: object
 *                 additionalProperties: { type: string }
 *     responses:
 *       200:
 *         description: SMS sent or simulated
 *       422:
 *         description: Template not allowed or invalid variables
 */
router.post('/sms/send', externalClientAuth('sms:send'), externalSmsSendLimiter, sendSms);

/**
 * @swagger
 * /v1/integrations/sms/{messageId}/status:
 *   get:
 *     summary: Get the status of an SMS sent through the integration API
 *     tags: [Integrations]
 *     parameters:
 *       - in: path
 *         name: messageId
 *         required: true
 *         schema: { type: string }
 *       - in: header
 *         name: X-Api-Key
 *         required: true
 *         schema: { type: string }
 *       - in: header
 *         name: X-Timestamp
 *         required: true
 *         schema: { type: string }
 *       - in: header
 *         name: X-Nonce
 *         required: true
 *         schema: { type: string }
 *       - in: header
 *         name: X-Signature
 *         required: true
 *         schema: { type: string }
 *     responses:
 *       200:
 *         description: Message status
 *       404:
 *         description: SMS_MESSAGE_NOT_FOUND
 */
router.get(
  '/sms/:messageId/status',
  externalClientAuth('sms:send'),
  externalSmsSendLimiter,
  getSmsStatus,
);

export default router;
