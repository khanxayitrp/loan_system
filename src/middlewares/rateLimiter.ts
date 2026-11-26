import { Request, Response } from 'express';
import rateLimit from 'express-rate-limit';
import RedisStore from 'rate-limit-redis';
import redisService from '../services/redis.service';


// 🟢 ส້າງ Store Function พร้อมรับค่า prefix เพื่อแยกหมวดหมู่
const getRedisStore = (prefixName: string) => {
    // ຖ້າ Redis ເຊື່ອມຕໍ່ແລ້ວ ໃຫ້ໃຊ້ Redis Store
    if (redisService.isClientConnected()) {
        return new RedisStore({
            sendCommand: (...args: string[]) => redisService.getClient().sendCommand(args),
            prefix: prefixName, // 👈 สำคัญมาก! ช่วยแยกไม่ให้โควตาตีกันใน Redis
        });
    }
    // ຖ້າ Redis ຕາຍ ມັນຈະກັບໄປໃຊ້ Memory Store ຂອງແຕ່ລະເຄື່ອງອັດຕະໂນມັດ (Fallback)
    console.warn(`[RateLimit] Redis is not connected. Using Memory Store for ${prefixName}`);
    return undefined; 
};
// =================================================================
// 🟢 1. Global Limiter: ສຳລັບ API ທົ່ວໄປ (ດຶງຂໍ້ມູນ, ບັນທຶກຂໍ້ມູນທົ່ວໄປ)
// =================================================================
export const globalLimiter = rateLimit({
  store: getRedisStore('rate-limit:global:'), // 👈 ใส่ Prefix สำหรับ Global
    windowMs: 10 * 60 * 1000, // 10 ນາທີ
    max: 500, // ອະນຸຍາດ 500 Request ຕໍ່ 1 IP
    message: {
        success: false,
        message: "ມີການຮ້ອງຂໍຫຼາຍເກີນໄປ, ກະລຸນາລອງໃໝ່ຫຼັງຈາກ 10 ນາທີ"
    },
    standardHeaders: true,
    legacyHeaders: false,
});

// =================================================================
// 🔴 2. Heavy Task Limiter: ສຳລັບ API ທີ່ກິນ CPU ໜັກ (ເຊັ່ນ ສ້າງ PDF)
// =================================================================
export const heavyTaskLimiter = rateLimit({
  store: getRedisStore('rate-limit:heavy:'), // 👈 ใส่ Prefix สำหรับ Heavy Task
    windowMs: 5 * 60 * 1000, // 5 ນາທີ
    max: 60, // ອະນຸຍາດແຄ່ 60 Request ຕໍ່ 1 IP (ປ້ອງກັນ Server ຄ້າງ)
    message: {
        success: false,
        message: "ສ້າງເອກະສານຫຼາຍເກີນໄປ ເພື່ອປ້ອງກັນເຊີບເວີເຮັດວຽກໜັກ, ກະລຸນາລອງໃໝ່ໃນອີກ 5 ນາທີ"
    },
    standardHeaders: true,
    legacyHeaders: false,
});

// =================================================================
// 🔑 3. External API-key Limiters: ສຳລັບ server-to-server integrations
//    ໃຊ້ key_id ເປັນ key ເພື່ອບໍ່ໃຫ້ server ຫຼາຍເຄື່ອງທີ່ຢູ່ behind NAT ຕີກັນ
// =================================================================
const externalKeyGenerator = (req: Request): string =>
  req.externalClient?.keyId ?? 'unauthenticated';

const externalWindowMs = parseInt(process.env.EXTERNAL_SMS_RATE_LIMIT_WINDOW_MS || '60000', 10);

const externalRateLimitHandler =
  (message: string) =>
  (req: Request, res: Response): void => {
    res.status(429).json({
      success: false,
      message,
      error: { code: 'RATE_LIMITED' },
      meta: {
        request_id: req.externalRequestId ?? 'unknown',
        ...(req.externalClient
          ? { tenant_id: req.externalClient.tenantId, mode: req.externalClient.mode }
          : {}),
      },
    });
  };

export const externalOtpRequestLimiter = rateLimit({
  store: getRedisStore('rate-limit:ext-otp-request:'),
  windowMs: externalWindowMs,
  max: parseInt(process.env.EXTERNAL_SMS_OTP_REQUEST_LIMIT_MAX || '20', 10),
  keyGenerator: externalKeyGenerator,
  handler: externalRateLimitHandler('Too many OTP requests for this API key.'),
  standardHeaders: true,
  legacyHeaders: false,
});

export const externalOtpVerifyLimiter = rateLimit({
  store: getRedisStore('rate-limit:ext-otp-verify:'),
  windowMs: externalWindowMs,
  max: parseInt(process.env.EXTERNAL_SMS_OTP_VERIFY_LIMIT_MAX || '60', 10),
  keyGenerator: externalKeyGenerator,
  handler: externalRateLimitHandler('Too many OTP verification attempts for this API key.'),
  standardHeaders: true,
  legacyHeaders: false,
});

export const externalSmsSendLimiter = rateLimit({
  store: getRedisStore('rate-limit:ext-sms-send:'),
  windowMs: externalWindowMs,
  max: parseInt(process.env.EXTERNAL_SMS_SEND_LIMIT_MAX || '60', 10),
  keyGenerator: externalKeyGenerator,
  handler: externalRateLimitHandler('Too many SMS requests for this API key.'),
  standardHeaders: true,
  legacyHeaders: false,
});

// =================================================================
// 🟠 4. Auth Strict Limiter: ສຳລັບ API Login / Refresh
// =================================================================
export const authLimiter = rateLimit({
  store: getRedisStore('rate-limit:auth:'), // 👈 ใส่ Prefix สำหรับ Auth
    windowMs: 15 * 60 * 1000, // 15 ນາທີ
    max: 15, // ໃສ່ລະຫັດຜິດ ຫຼື ລ໋ອກອິນລົວໆ ໄດ້ສູງສຸດ 15 ຄັ້ງ
    message: {
        success: false,
        message: "ພະຍາຍາມເຂົ້າສູ່ລະບົບຫຼາຍເກີນໄປ, ກະລຸນາລອງໃໝ່ໃນອີກ 15 ນາທີ"
    },
    standardHeaders: true,
    legacyHeaders: false,
});