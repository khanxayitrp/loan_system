import { Request, Response } from 'express';
import promotionService from '../services/promotion.service';
import notificationService from '../services/notification.service';
import fileUploadService from '../services/fileUpload.service';
import { FILE_UPLOAD_CONFIG } from '../types/file.types';
import { parseLocalDateBoundary } from '../utils/formatters';
import { Op } from 'sequelize';
import { db } from '../models/init-models';

const chunkArray = <T>(array: T[], size: number): T[][] => {
    const chunked: T[][] = [];
    for (let i = 0; i < array.length; i += size) {
        chunked.push(array.slice(i, i + size));
    }
    return chunked;
};

export class PromotionController {

    /**
     * ດຶງລາຍການໂປຣໂມຊັ່ນທັງໝົດ (ມີ Redis Cache ຮອງຮັບ)
     */
    public async getAll(req: Request, res: Response) {
        try {
            const promotions = await promotionService.getAllPromotions();
            return res.status(200).json({ success: true, data: promotions });
        } catch (error: any) {
            return res.status(500).json({ success: false, message: error.message });
        }
    }

    /**
     * 🌟 ສ້າງໂປຣໂມຊັ່ນໃໝ່ (ພ້ອມລະບົບກວດສອບໄຟລ໌ຮູບພາບ ແລະ MinIO Rollback)
     */
    public async create(req: Request, res: Response) {
        let imageUrl: string | null = null;
        let imagePath: string | null = null;

        try {
            // 🔍 [AUDIT LOG: CREATE PROMOTION]
            console.log('====================================================');
            console.log('📥 [BACKEND DEBUG: CREATE PROMOTION REQUEST]');
            console.log('Content-Type Header:', req.headers['content-type']);
            console.log('Raw req.body:', req.body);

            // 1. ກວດສອບສະຖານະຂອງ File ທີ່ຜ່ານ Multer ເຂົ້າມາ
            if (req.file) {
                console.log('✅ [FILE DETECTED IN CREATE]:', {
                    fieldname: req.file.fieldname,
                    originalname: req.file.originalname,
                    encoding: req.file.encoding,
                    mimetype: req.file.mimetype,
                    sizeBytes: req.file.size,
                    hasBuffer: !!req.file.buffer
                });
            } else {
                console.warn('⚠️ [NO FILE DETECTED IN CREATE]: req.file is undefined. Multer did not capture any file under field name "image".');
            }
            console.log('====================================================');

            // 2. ກວດສອບ ແລະ Parse Payload JSON String
            if (!req.body.payload) {
                return res.status(400).json({
                    success: false,
                    message: 'Payload is required. Ensure payload field is appended in FormData.'
                });
            }

            let payload: any;
            try {
                payload = typeof req.body.payload === 'string' ? JSON.parse(req.body.payload) : req.body.payload;
            } catch (err: any) {
                return res.status(400).json({
                    success: false,
                    message: `Invalid JSON payload format: ${err.message}`
                });
            }

            const createdBy = (req as any).userPayload?.userId || (req as any).user?.id || 1;

            // 3. ອັບໂຫລດຂຶ້ນ MinIO ຖ້າມີໄຟລ໌
            if (req.file) {
                console.log(`🚀 [MinIO] Uploading new promotion image: ${req.file.originalname}...`);
                const uploadResult = await fileUploadService.uploadSingleFile(
                    req.file,
                    FILE_UPLOAD_CONFIG.PROMOTION_IMAGES,
                    `promo_${Date.now()}`
                );

                if (!uploadResult.success) {
                    throw new Error(uploadResult.error || 'Failed to upload promotion image to MinIO');
                }

                imageUrl = uploadResult.fileUrl!;
                imagePath = uploadResult.filePath!;
                console.log(`✅ [MinIO Upload Success]: Path: ${imagePath} | URL: ${imageUrl}`);
            }

            // 4. ບັນທຶກລົງ Database (MySQL)
            const promotion = await promotionService.createPromotion({
                title: payload.title,
                description: payload.description,
                start_date: payload.start_date,
                end_date: payload.end_date,
                image_url: imageUrl,
                is_active: 0, // 👈 ບັງຄັບປິດການໃຊ້ງານກ່ອນ
                created_by: createdBy
            });

            console.log(`🎉 [DB Success] Promotion created with ID: ${promotion.id}`);
            return res.status(201).json({ success: true, data: promotion });

        } catch (error: any) {
            console.error('❌ [ERROR in create promotion]:', error.message);

            // 🔴 MinIO Atomic Rollback: ລຶບຮູບຖິ້ມຫາກບັນທຶກ DB ຜິດພາດ
            if (imagePath) {
                console.warn(`🧹 [MinIO Rollback] Cleaning up orphaned file: ${imagePath}...`);
                await fileUploadService.deleteFile(imagePath).catch((err) => {
                    console.error('Failed to cleanup promotion image from MinIO during rollback:', err);
                });
            }

            return res.status(400).json({ success: false, message: error.message });
        }
    }

    /**
     * 🌟 ແກ້ໄຂໂປຣໂມຊັ່ນ (ພ້ອມລະບົບກວດສອບໄຟລ໌ຮູບພາບ ແລະ MinIO Rollback)
     */
    public async update(req: Request, res: Response) {
        let imageUrl: string | null = null;
        let imagePath: string | null = null;

        try {
            const promoId = req.params.id;

            // 🔍 [AUDIT LOG: UPDATE PROMOTION]
            console.log('====================================================');
            console.log(`📥 [BACKEND DEBUG: UPDATE PROMOTION ID: ${promoId}]`);
            console.log('Content-Type Header:', req.headers['content-type']);
            console.log('Raw req.body:', req.body);

            // 1. ກວດສອບສະຖານະຂອງ File ທີ່ສົ່ງເຂົ້າມາອັບເດດ
            if (req.file) {
                console.log('✅ [NEW FILE DETECTED IN UPDATE]:', {
                    fieldname: req.file.fieldname,
                    originalname: req.file.originalname,
                    encoding: req.file.encoding,
                    mimetype: req.file.mimetype,
                    sizeBytes: req.file.size,
                    hasBuffer: !!req.file.buffer
                });
            } else {
                console.log('ℹ️ [NO NEW FILE IN UPDATE]: req.file is undefined. Performing text-only update.');
            }
            console.log('====================================================');

            // 2. ກວດສອບ ແລະ Parse Payload JSON String
            if (!req.body.payload) {
                return res.status(400).json({
                    success: false,
                    message: 'Payload is required. Ensure payload field is appended in FormData.'
                });
            }

            let payload: any;
            try {
                payload = typeof req.body.payload === 'string' ? JSON.parse(req.body.payload) : req.body.payload;
            } catch (err: any) {
                return res.status(400).json({
                    success: false,
                    message: `Invalid JSON payload format: ${err.message}`
                });
            }

            // 3. ອັບໂຫລດຂຶ້ນ MinIO ຖ້າມີໄຟລ໌ໃໝ່ແນບມາ
            if (req.file) {
                console.log(`🚀 [MinIO] Uploading replacement promotion image: ${req.file.originalname}...`);
                const uploadResult = await fileUploadService.uploadSingleFile(
                    req.file,
                    FILE_UPLOAD_CONFIG.PROMOTION_IMAGES,
                    `promo_${Date.now()}`
                );

                if (!uploadResult.success) {
                    throw new Error(uploadResult.error || 'Failed to upload new image to MinIO');
                }

                imageUrl = uploadResult.fileUrl!;
                imagePath = uploadResult.filePath!;
                console.log(`✅ [MinIO Replacement Success]: Path: ${imagePath} | URL: ${imageUrl}`);
            }

            // 4. ສ້າງ Data ສຳລັບການອັບເດດ (ຖ້າບໍ່ມີໄຟລ໌ໃໝ່ ຈະບໍ່ແຕະຕ້ອງ image_url ເດີມ)
            const updateData: any = {
                title: payload.title,
                description: payload.description,
                start_date: payload.start_date,
                end_date: payload.end_date,
                ...(payload.is_active !== undefined && { is_active: payload.is_active }),
                ...(imageUrl && { image_url: imageUrl })
            };

            const updatedPromo = await promotionService.updatePromotion(promoId, updateData);
            console.log(`🎉 [DB Success] Promotion ID ${promoId} updated successfully.`);

            return res.status(200).json({ success: true, data: updatedPromo });

        } catch (error: any) {
            console.error(`❌ [ERROR in update promotion ${req.params.id}]:`, error.message);

            // 🔴 MinIO Atomic Rollback ສຳລັບໄຟລ໌ໃໝ່
            if (imagePath) {
                console.warn(`🧹 [MinIO Rollback] Cleaning up unreferenced file: ${imagePath}...`);
                await fileUploadService.deleteFile(imagePath).catch((err) => {
                    console.error('Failed to cleanup promotion image from MinIO during update rollback:', err);
                });
            }

            return res.status(400).json({ success: false, message: error.message });
        }
    }

    /**
     * ເປີດ/ປິດ ສະຖານະ (Active / Inactive)
     */
    public async toggleActive(req: Request, res: Response) {
        try {
            // 🌟 ແກ້ໄຂ: ໃຊ້ req.body?.is_active (ໃສ່ເຄື່ອງໝາຍ ?) 
            // ເພື່ອປ້ອງກັນ Error ຖ້າໜ້າບ້ານຍິງ API ມາແບບບໍ່ມີ Body
            const targetStatus = req.body?.is_active;

            const promotion = await promotionService.toggleStatus(req.params.id, targetStatus);
            return res.status(200).json({ success: true, data: promotion });
        } catch (error: any) {
            const statusCode = error.message === 'Promotion not found' ? 404 : 500;
            return res.status(statusCode).json({ success: false, message: error.message });
        }
    }

    /**
     * ຍິງ Broadcast ແຈ້ງເຕືອນຜ່ານ Superapp
     */
    public async broadcast(req: Request, res: Response) {
        try {
            const { target_phones } = req.body;
            console.log("[DEBUG] target_phones: ", target_phones);
            if (!Array.isArray(target_phones) || target_phones.length === 0) {
                return res.status(400).json({ success: false, message: 'ກະລຸນາລະບຸເບີໂທລະສັບທີ່ຕ້ອງການສົ່ງ' });
            }

            const promotion = await promotionService.getPromotionById(req.params.id);
            if (!promotion) return res.status(404).json({ success: false, message: 'ບໍ່ພົບໂປຣໂມຊັ່ນ' });

            if (!promotion.is_active) {
                return res.status(400).json({ success: false, message: 'ໂປຣໂມຊັ່ນນີ້ຖືກປິດໃຊ້ງານ' });
            }

            const today = new Date();
            today.setHours(0, 0, 0, 0);

            // 🌟 กำหนด startDate ให้เริ่มที่ 00:00:00.000 และ endDate สิ้นสุดที่ 23:59:59.999
            const startDate = parseLocalDateBoundary(promotion.start_date, 'start');
            const endDate = parseLocalDateBoundary(promotion.end_date, 'end');

            if (!startDate || !endDate) {
                return res.status(400).json({ success: false, message: 'ຂໍ້ມູນວັນທີຂອງໂປຣໂມຊັ່ນບໍ່ຄົບຖ້ວນ ຫຼື ບໍ່ຖືກຕ້ອງ' });
            }

            if (today < startDate || today > endDate) {
                return res.status(400).json({ success: false, message: 'ວັນທີປະຈຸບັນ ບໍ່ໄດ້ຢູ່ໃນຊ່ວງເວລາຂອງໂປຣໂມຊັ່ນ' });
            }

            // ປ້ອງກັນ MySQL Memory Packet Limit ດ້ວຍການ Chunk ກວດສອບເບີ
            const DB_CHUNK_SIZE = 5000;
            const phoneChunksForVerification = chunkArray(target_phones, DB_CHUNK_SIZE);
            const verifiedPhoneSet = new Set<string>();

            for (const chunk of phoneChunksForVerification) {
                const customers = await db.customers.findAll({
                    attributes: ['phone'],
                    where: {
                        phone: {
                            [Op.in]: chunk,
                            [Op.not]: null as any,
                            [Op.ne]: ''
                        }
                    },
                    raw: true
                });
                customers.forEach(c => verifiedPhoneSet.add(c.phone));
            }

            const verifiedPhones = Array.from(verifiedPhoneSet);
            if (verifiedPhones.length === 0) {
                return res.status(400).json({ success: false, message: 'ບໍ່ພົບເບີໂທລະສັບທີ່ກົງກັບຖານຂໍ້ມູນລູກຄ້າ' });
            }

            // ແບ່ງ Batch ລະ 10,000 ເບີ ແລະ ຍິງຂະໜານ (Parallel Execution)
            const BATCH_SIZE = 10000;
            const phoneChunks = chunkArray(verifiedPhones, BATCH_SIZE);

            const broadcastTasks = phoneChunks.map(chunk =>
                notificationService.sendSuperAppNotificationBulk(chunk, promotion.title!, promotion.description!)
            );

            const results = await Promise.all(broadcastTasks);

            let totalSuccess = 0;
            let allFailedPhones: string[] = [];

            for (const result of results) {
                totalSuccess += result.successCount;
                allFailedPhones = [...allFailedPhones, ...result.failedPhones];
            }

            return res.status(200).json({
                success: true,
                message: 'ຍິງ Notification ສຳເລັດ',
                summary: {
                    total_requested: target_phones.length,
                    total_verified_in_db: verifiedPhones.length,
                    total_success: totalSuccess,
                    total_failed: allFailedPhones.length,
                    failed_numbers: allFailedPhones
                }
            });

        } catch (error: any) {
            console.error('Broadcast failed:', error.message);
            return res.status(500).json({ success: false, message: 'ການຍິງ Notification ບໍ່ສຳເລັດ' });
        }
    }
}

export default new PromotionController();