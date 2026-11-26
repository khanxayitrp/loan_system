import { SmsApiError, SmsClient } from './smsClient';

const requireEnv = (name: string): string => {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Missing environment variable: ${name}`);
  }
  return value;
};

export const createSmsClient = (): SmsClient =>
  new SmsClient({
    baseUrl: requireEnv('SMS_API_BASE_URL'),
    apiKeyId: requireEnv('SMS_API_KEY_ID'),
    apiSecret: requireEnv('SMS_API_SECRET'),
    timeoutMs: 15000,
    maxRetries: 2,
  });

export const startCustomerRegistration = async (phoneNumber: string) => {
  const sms = createSmsClient();

  try {
    const response = await sms.requestOtp({
      phoneNumber,
      purpose: 'customer_registration',
    });

    return {
      requestId: response.data.request_id,
      expiresIn: response.data.expires_in,
      resendAfter: response.data.resend_after,
      sandboxOtp: response.data.dev_otp,
    };
  } catch (error) {
    if (error instanceof SmsApiError) {
      return { errorCode: error.code, errorMessage: error.message, requestId: error.requestId };
    }
    throw error;
  }
};

export const confirmCustomerRegistration = async (phoneNumber: string, code: string) => {
  const sms = createSmsClient();

  try {
    const response = await sms.verifyOtp({
      phoneNumber,
      purpose: 'customer_registration',
      code,
    });

    return {
      verified: response.data.verified,
      otpRequestId: response.data.otp_request_id,
    };
  } catch (error) {
    if (error instanceof SmsApiError) {
      return { errorCode: error.code, errorMessage: error.message, requestId: error.requestId };
    }
    throw error;
  }
};

export const notifyLoanApproved = async (phoneNumber: string, loanNumber: string) => {
  const sms = createSmsClient();

  try {
    const response = await sms.sendSms({
      phoneNumber,
      template: 'loan_approved',
      variables: { loan_no: loanNumber },
    });

    return {
      messageId: response.data.message_id,
      status: response.data.status,
    };
  } catch (error) {
    if (error instanceof SmsApiError) {
      return { errorCode: error.code, errorMessage: error.message, requestId: error.requestId };
    }
    throw error;
  }
};
