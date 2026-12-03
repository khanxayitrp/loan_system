// src/types/file.types.ts

export interface UploadedFile {
  fieldname: string;
  originalname: string;
  encoding: string;
  mimetype: string;
  size: number;
  destination: string;
  filename: string;
  path: string;
  buffer?: Buffer;
}

export interface FileValidationResult {
  isValid: boolean;
  error?: string;
}

export interface UploadResult {
  success: boolean;
  fileUrl?: string;
  fileName?: string;
  filePath?: string;
  error?: string;
}

export interface FileUploadConfig {
  maxFileSize: number; // in bytes
  allowedMimeTypes: string[] | readonly string[];
  uploadDir: string;
  fileNamePrefix?: string;
}

// 🌟 1. ย้าย override_evidence มาไว้ใน DocumentType (เพราะรองรับ PDF ด้วย)
export type DocumentType = 'id_card' | 'house_reg' | 'salary_slip' | 'face_scan' | 'other';

// 🌟 2. เอาออกจาก ImageType
export type ImageType = 'product' | 'shop_logo' | 'payment_proof' | 'signature' | 'promotion';

export const FILE_UPLOAD_CONFIG = {
  // Document uploads (ID Card, House Registration, etc.)
  DOCUMENTS: {
    maxFileSize: 5 * 1024 * 1024, // 5MB
    allowedMimeTypes: [
      'image/jpeg',
      'image/jpg',
      'image/png',
      'application/pdf'
    ],
    uploadDir: 'uploads/documents'
  },

  PROFILE_IMAGES: {
    maxFileSize: 5 * 1024 * 1024, // 5MB
    allowedMimeTypes: [
      'image/jpeg',
      'image/jpg',
      'image/png',
      'image/webp'
    ],
    uploadDir: 'uploads/profiles' // MinIO จะเปลี่ยนเป็นโฟลเดอร์ profiles อัตโนมัติ
  },

  // Override Evidence
  OVERRIDE_EVIDENCES: {
    maxFileSize: 5 * 1024 * 1024, // 5MB
    allowedMimeTypes: [
      'image/jpeg',
      'image/jpg',
      'image/png',
      'application/pdf'
    ],
    uploadDir: 'uploads/override'
  },

  // Signature
  SIGNATURE_IMAGES: {
    maxFileSize: 5 * 1024 * 1024, // 5MB
    allowedMimeTypes: [
      'image/jpeg',
      'image/jpg',
      'image/png',
      'image/webp',
      'image/gif',
      'application/pdf'
    ],
    uploadDir: 'uploads/signatures'
  },

  // Location images
  LOCATION_IMAGES: {
    maxFileSize: 3 * 1024 * 1024, // 3MB
    allowedMimeTypes: [
      'image/jpeg',
      'image/jpg',
      'image/png',
      'image/webp',
      'image/gif'
    ],
    uploadDir: 'uploads/locations'
  },

  // Product images
  PRODUCT_IMAGES: {
    maxFileSize: 3 * 1024 * 1024, // 3MB
    allowedMimeTypes: [
      'image/jpeg',
      'image/jpg',
      'image/png',
      'image/webp',
      'image/gif'
    ],
    uploadDir: 'uploads/products'
  },

  // Variant images
  VARIANT_IMAGES: {
    maxFileSize: 3 * 1024 * 1024, // 3MB
    allowedMimeTypes: [
      'image/jpeg',
      'image/jpg',
      'image/png',
      'image/webp',
      'image/gif'
    ],
    uploadDir: 'uploads/variants'
  },

  // Shop logos
  SHOP_LOGOS: {
    maxFileSize: 2 * 1024 * 1024, // 2MB
    allowedMimeTypes: [
      'image/jpeg',
      'image/jpg',
      'image/png',
      'image/webp'
    ],
    uploadDir: 'uploads/shops'
  },

  // Payment proofs
  PAYMENT_PROOFS: {
    maxFileSize: 5 * 1024 * 1024, // 5MB
    allowedMimeTypes: [
      'image/jpeg',
      'image/jpg',
      'image/png',
      'application/pdf'
    ],
    uploadDir: 'uploads/payments'
  },
  // 🌟 เพิ่ม Config สำหรับ Promotion
  PROMOTION_IMAGES: {
    maxFileSize: 3 * 1024 * 1024, // 3MB (เพื่อความเร็วในการโหลดบน Superapp)
    allowedMimeTypes: [
      'image/jpeg',
      'image/jpg',
      'image/png',
      'image/webp'
    ],
    uploadDir: 'uploads/promotions'
  }
} as const;

export const ALLOWED_EXTENSIONS = {
  IMAGES: ['.jpg', '.jpeg', '.png', '.webp'],
  DOCUMENTS: ['.jpg', '.jpeg', '.png', '.pdf']
} as const;

export type UploadCategory = keyof typeof FILE_UPLOAD_CONFIG;

export interface PresignedUploadResult {
  uploadUrl: string;
  fileUrl: string;
  fileName: string;
  objectKey: string;
  expiresIn: number;
}

export interface PresignedDownloadResult {
  downloadUrl: string;
  objectKey: string;
  expiresIn: number;
}
