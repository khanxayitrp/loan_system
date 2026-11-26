// src/middlewares/upload.middleware.ts

import multer from 'multer';
import { Request } from 'express';
import { FILE_UPLOAD_CONFIG } from '../types/file.types';
import path from 'path';

/**
 * Multer memory storage - เก็บไฟล์ใน buffer เพื่อให้ service จัดการต่อ
 */
const memoryStorage = multer.memoryStorage();

/**
 * File filter function
 */
const createFileFilter = (allowedMimeTypes: readonly string[]) => {
  return (
    req: Request,
    file: Express.Multer.File,
    cb: multer.FileFilterCallback
  ) => {
    if (allowedMimeTypes.includes(file.mimetype)) {
      cb(null, true);
    } else {
      cb(new Error(`Invalid file type. Allowed types: ${allowedMimeTypes.join(', ')}`));
    }
  };
};

/**
 * Multer configurations for different upload types
 */

// สำหรับเอกสาร (ID Card, House Reg, Salary Slip)
export const uploadDocument = multer({
  storage: memoryStorage,
  limits: {
    fileSize: FILE_UPLOAD_CONFIG.DOCUMENTS.maxFileSize
  },
  fileFilter: createFileFilter(FILE_UPLOAD_CONFIG.DOCUMENTS.allowedMimeTypes)
});

// สำหรับรูปสถานที
export const uploadLocationImage = multer({
  storage: memoryStorage,
  limits: {
    fileSize: FILE_UPLOAD_CONFIG.LOCATION_IMAGES.maxFileSize,
    files: 2 // จำกัดไม่เกิน 2 รูป
  },
  fileFilter: createFileFilter(FILE_UPLOAD_CONFIG.LOCATION_IMAGES.allowedMimeTypes)
});

// สำหรับรูปสินค้าย่อย
export const uploadVariantImage = multer({
  storage: memoryStorage,
  limits: {
    fileSize: FILE_UPLOAD_CONFIG.VARIANT_IMAGES.maxFileSize,
    files: 2 // จำกัดไม่เกิน 2 รูป
  },
  fileFilter: createFileFilter(FILE_UPLOAD_CONFIG.VARIANT_IMAGES.allowedMimeTypes)
});

// สำหรับรูปสินค้า
export const uploadProductImage = multer({
  storage: memoryStorage,
  limits: {
    fileSize: FILE_UPLOAD_CONFIG.PRODUCT_IMAGES.maxFileSize,
    files: 5 // จำกัดไม่เกิน 5 รูป
  },
  fileFilter: createFileFilter(FILE_UPLOAD_CONFIG.PRODUCT_IMAGES.allowedMimeTypes)
});

// สำหรับโลโก้ร้านค้า
export const uploadShopLogo = multer({
  storage: memoryStorage,
  limits: {
    fileSize: FILE_UPLOAD_CONFIG.SHOP_LOGOS.maxFileSize
  },
  fileFilter: createFileFilter(FILE_UPLOAD_CONFIG.SHOP_LOGOS.allowedMimeTypes)
});

// สำหรับหลักฐานการชำระเงิน
export const uploadPaymentProof = multer({
  storage: memoryStorage,
  limits: {
    fileSize: FILE_UPLOAD_CONFIG.PAYMENT_PROOFS.maxFileSize
  },
  fileFilter: createFileFilter(FILE_UPLOAD_CONFIG.PAYMENT_PROOFS.allowedMimeTypes)
});

// 🌟 ส่วนที่เพิ่มใหม่: สำหรับรูปโปรไฟล์ลูกค้า (Profile Image)
export const uploadProfileImage = multer({
  storage: memoryStorage,
  limits: {
    fileSize: FILE_UPLOAD_CONFIG.PROFILE_IMAGES.maxFileSize
  },
  fileFilter: createFileFilter(FILE_UPLOAD_CONFIG.PROFILE_IMAGES.allowedMimeTypes)
});

// สำหรับรูปภาพเซ็นชื่อ
export const uploadSignature = multer({
  storage: memoryStorage,
  limits: {
    fileSize: FILE_UPLOAD_CONFIG.SIGNATURE_IMAGES.maxFileSize
  },
  fileFilter: createFileFilter(FILE_UPLOAD_CONFIG.SIGNATURE_IMAGES.allowedMimeTypes)
});

export const uploadOverrideEvidence = multer({
  storage: memoryStorage,
  limits: {
    fileSize: FILE_UPLOAD_CONFIG.OVERRIDE_EVIDENCES.maxFileSize
  },
  fileFilter: createFileFilter(FILE_UPLOAD_CONFIG.OVERRIDE_EVIDENCES.allowedMimeTypes)
});

// 🌟 ส่วนที่เพิ่มใหม่: สำหรับรูปโปรโมชัน (Promotion Image)
export const uploadPromotionImage = multer({
  storage: memoryStorage,
  limits: {
    fileSize: FILE_UPLOAD_CONFIG.PROMOTION_IMAGES.maxFileSize
  },
  fileFilter: createFileFilter(FILE_UPLOAD_CONFIG.PROMOTION_IMAGES.allowedMimeTypes)
});

/**
 * Generic upload middleware
 */
export const createUploadMiddleware = (
  maxFileSize: number,
  allowedMimeTypes: readonly string[],
  maxFiles: number = 1
) => {
  return multer({
    storage: memoryStorage,
    limits: {
      fileSize: maxFileSize,
      files: maxFiles
    },
    fileFilter: createFileFilter(allowedMimeTypes)
  });
};