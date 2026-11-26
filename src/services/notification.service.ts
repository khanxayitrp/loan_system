import { laoTelecomService } from './laotelecom.service';
import { logger } from '../utils/logger';
import { formatPhoneNumber, isValidLaoPhoneNumber } from '../utils/otp'; // ยืมฟังก์ชันฟอร์แมตเบอร์โทรมาจาก OTP utils
import { db } from '../models/init-models'; // ถ้าต้องการเข้าถึงฐานข้อมูล (เช่น ดึงเบอร์โทรจากลูกค้า)
import redisService from './redis.service';
import { Op, Transaction } from 'sequelize';
import { CreateNotificationInput, RecipientType } from '../types/notification';
import axios from 'axios';
import crypto from 'crypto';

export interface BulkNotificationResult {
    totalSent: number;
    successCount: number;
    failedPhones: string[];
}

// export interface SendNotificationDTO {
//     recipient_type: 'CUSTOMER' | 'STAFF';
//     recipient_id: number;
//     event_type: string;
//     title: string;
//     body: string;
//     reference_type?: string;
//     reference_id?: number;
//     data?: any; // JSON object
// }
class NotificationService {

    /**
     * ส่ง SMS แจ้งเตือน (Reminder / General Notification)
     * @param phoneNumber เบอร์โทรศัพท์ลูกค้า (เช่น '020xxxx', '20xxxx')
     * @param message ข้อความที่จะส่ง
     * @returns Boolean (true = สำเร็จ, false = ล้มเหลว)
     */
    public async sendSMS(phoneNumber: string, message: string): Promise<boolean> {
        try {
            // 1. ตรวจสอบความถูกต้องของเบอร์โทร
            if (!isValidLaoPhoneNumber(phoneNumber)) {
                logger.warn(`[NotificationService] Invalid phone number format: ${phoneNumber}`);
                return false;
            }

            // 2. ฟอร์แมตเบอร์ให้ตรงกับรูปแบบที่ Lao Telecom ต้องการ (เช่น +85620...)
            const formattedPhone = formatPhoneNumber(phoneNumber);

            logger.info(`[NotificationService] Sending SMS to ${formattedPhone}...`);

            // 3. เรียกใช้ LaoTelecom Service เพื่อส่งข้อความ
            // หมายเหตุ: สามารถส่ง senderId (เช่น 'INSEE') และ transactionId เป็น parameter ที่ 3 และ 4 ได้ถ้ามี
            const smsResult = await laoTelecomService.sendSMS(formattedPhone, message);

            if (smsResult.status === 'success') {
                logger.info(`[NotificationService] SMS sent successfully to ${formattedPhone}. Message ID: ${smsResult.messageId}`);
                return true;
            } else {
                logger.error(`[NotificationService] Failed to send SMS to ${formattedPhone}. Error: ${smsResult.errorMessage}`);
                return false;
            }

        } catch (error) {
            logger.error(`[NotificationService] Critical error sending SMS to ${phoneNumber}: ${(error as Error).message}`);
            return false;
        }
    }

    // อนาคตถ้ามี Push Notification (Firebase) สามารถสร้างฟังก์ชันเผื่อไว้ตรงนี้ได้
    // public async sendPushNotification(fcmToken: string, title: string, body: string) { ... }
    // 🌟 1. ฟังก์ชันส่งการแจ้งเตือน (สร้างใหม่)
    public async sendNotification(payload: CreateNotificationInput, transaction?: Transaction) {
        try {
            // 1.1 บันทึกลง Database (Map โครงสร้างให้ชัดเจน ป้องกัน Type Mismatch)
            const notification = await db.notifications.create({
                recipient_type: payload.recipient_type, // 'CUSTOMER' หรือ 'STAFF'
                recipient_id: payload.recipient_id,
                event_type: payload.event_type,
                title: payload.title,
                body: payload.body,
                // 🌟 แก้ไข: ใช้ ?? undefined แทน || null เพื่อแก้ปัญหา TS2322 
                // Sequelize จะตัดฟิลด์ที่เป็น undefined ทิ้ง และ DB จะใส่ค่า DEFAULT NULL ให้เอง
                reference_type: payload.reference_type ?? undefined,
                reference_id: payload.reference_id ?? undefined,
                // 🌟 แก้ไข: ถอด JSON.stringify ออก ส่ง Object เข้าไปตรงๆ ได้เลย
                // Sequelize จะทำการแปลง Object ให้เป็น JSON String ตอนบันทึกลง DB ให้อัตโนมัติ
                data: payload.data ?? undefined,
            }, { transaction });

            // 1.2 เพิ่มยอด Unread Count ใน Redis
            // 🌟 หุ้มด้วย Try-Catch แยกต่างหาก เพื่อไม่ให้ Redis Error ไปทำให้ DB Rollback
            try {
                const redisKey = `unread_count:${payload.recipient_type}:${payload.recipient_id}`;
                await redisService.incr(redisKey);
            } catch (redisError) {
                logger.warn(`[NotificationService] Redis increment failed for ${payload.recipient_type}:${payload.recipient_id}: ${(redisError as Error).message}`);
            }

            // 1.3 (Option) โยนเข้า Message Queue 
            // try { ... } catch (queueError) { ... }

            return notification;

        } catch (error) {
            // 🌟 พิมพ์ Error จาก Database ให้ชัดเจน ว่าทำไมถึง Insert ไม่ลง
            logger.error(`[NotificationService] Failed to insert notification to DB: ${(error as Error).message}`);
            throw error;
        }
    }

    // 🌟 2. ดึงรายการแจ้งเตือน (พร้อม Pagination)
    public async getNotifications(recipient_type: RecipientType, recipient_id: number, page: number = 1, limit: number = 20) {

        const offset = (page - 1) * limit;
        const ninetyDaysAgo = new Date();
        ninetyDaysAgo.setDate(ninetyDaysAgo.getDate() - 90);

        const notifications = await db.notifications.findAndCountAll({
            where: { recipient_type, recipient_id, created_at: { [Op.gte]: ninetyDaysAgo } },
            order: [['created_at', 'DESC']], // เรียงจากใหม่ไปเก่า
            limit,
            offset,
            raw: true // ดึงข้อมูลแบบ raw เพื่อให้ได้รูปแบบง่ายๆ (ไม่ต้องแปลงเป็น Model instance)
        });

        return {
            data: notifications.rows,
            total: notifications.count,
            current_page: page,
            total_pages: Math.ceil(notifications.count / limit)
        };
    }

    // 🌟 3. อัปเดตสถานะ "อ่านแล้ว"
    public async markAsRead(notification_id: number, recipient_type: RecipientType, recipient_id: number) {
        const notification = await db.notifications.findOne({
            where: {
                id: notification_id,
                recipient_type: recipient_type,
                recipient_id: recipient_id,
                read_at: null
            } as any
        });

        if (!notification) return null; // ไม่มี หรืออ่านไปแล้ว

        // อัปเดตเวลาที่อ่าน
        notification.read_at = new Date();
        await notification.save();

        // ลดจำนวน Unread ใน Redis
        const redisKey = `unread_count:${recipient_type}:${recipient_id}`;
        const currentCount = await redisService.get(redisKey);
        if (Number(currentCount) > 0) {
            await redisService.decr(redisKey); // ลบ 1 อัตโนมัติ
        }

        return notification;
    }

    // 🌟 4. ดึงจำนวนที่ยังไม่ได้อ่าน (Unread Count)
    public async getUnreadCount(recipient_type: RecipientType, recipient_id: number) {
        const redisKey = `unread_count:${recipient_type}:${recipient_id}`;
        let count: string | number | null = await redisService.get(redisKey);

        // ถ้า Redis ไม่มีค่า (Cache Miss) ให้ไปนับจาก DB แล้วเซ็ตกลับลง Redis
        if (count === null) {
            const ninetyDaysAgo = new Date();
            ninetyDaysAgo.setDate(ninetyDaysAgo.getDate() - 90);

            const dbCount = await db.notifications.count({
                where: {
                    recipient_type: recipient_type,
                    recipient_id: recipient_id,
                    read_at: null,
                    created_at: { [Op.gte]: ninetyDaysAgo }
                } as any
            });
            await redisService.set(redisKey, dbCount.toString(), 86400); // เก็บไว้ 1 วัน
            return Number(dbCount);
        }

        return Number(count);
    }


    /**
     * 🌟 ສົ່ງ Push Notification ຜ່ານ API ຂອງ SuperApp
     * @param phones Array ຂອງເບີໂທ (ເຊັ່ນ ['203333355', '20xxxxxxxx'])
     * @param title ຫົວຂໍ້ການແຈ້ງເຕືອນ
     * @param message ລາຍລະອຽດແຈ້ງເຕືອນ
     */
    public async sendSuperAppNotification(phones: string[], title: string, message: string): Promise<boolean> {
        try {
            // ດຶງ URL ແລະ Signature ຈາກ Environment Variables (.env) 
            // ຖ້າບໍ່ມີໃນ .env ຈະໃຊ້ຄ່າ Default ທີ່ທ່ານໃຫ້ມາ
            const url = process.env.SUPERAPP_NOTIFICATION_URL || 'https://notification.inseemicrofinance.com/api/v1/notification/sendnotification-finance';
            // 🌟 1. ດຶງ Secret Key ດິບ (Raw Secret) ອອກມາ
            // (ແນະນຳໃຫ້ເອົາ Secret Key ໄປໃສ່ໃນໄຟລ໌ .env ໂຕດຽວກັບທີ່ໃຊ້ໃນ Postman)
            const secretKey = process.env.SUPERAPP_SECRET_KEY || '7b27909a12c2b9ef48d911624e6041d860b0d3a06bff2825646968c75ceb674f';

            // 🌟 2. ເຂົ້າລະຫັດ (Hash) ດ້ວຍ SHA256 ແລ້ວແປງເປັນ Hex String
            const signature = crypto.createHash('sha256').update(secretKey).digest('hex');
            // ຈັດການ Format ເບີໂທໃຫ້ເປັນ 20xxxxxxx ຕາມທີ່ API ຕ້ອງການ
            const formattedPhones = phones.map(p => {
                let clean = p.replace(/\D/g, ''); // ລົບຕົວອັກສອນທີ່ບໍ່ແມ່ນຕົວເລກອອກ
                if (clean.startsWith('856')) clean = clean.substring(3); // ຕັດ 856 ອອກ
                if (clean.startsWith('0')) clean = clean.substring(1);   // ຕັດ 0 ອອກ (ເຊັ່ນ 020 ຈະເຫຼືອແຄ່ 20)
                return clean;
            }).filter(p => p.length >= 8); // ກັ່ນຕອງເອົາສະເພາະເບີທີ່ຖືກຕ້ອງ

            if (formattedPhones.length === 0) {
                logger.warn(`[SuperApp Notif] No valid phone numbers provided.`);
                return false;
            }

            const payload = {
                phones: formattedPhones,
                title: title,
                message: message
            };

            logger.info(`[SuperApp Notif] Sending to ${formattedPhones.join(', ')}...`);

            // ຍິງ API ໄປຫາ SuperApp
            const response = await axios.post(url, payload, {
                headers: {
                    'signature': signature,
                    'Content-Type': 'application/json'
                },
                timeout: 10000 // ຕັ້ງ Timeout 10 ວິນາທີ ປ້ອງກັນ API ທາງນັ້ນຊ້າແລ້ວດຶງ Server ເຮົາຄ້າງ
            });

            logger.info(`[SuperApp Notif] Success! Response: ${JSON.stringify(response.data)}`);
            return true;

        } catch (error: any) {
            const errorMsg = error.response?.data?.message || error.message;
            logger.error(`[SuperApp Notif] Failed to send: ${errorMsg}`);
            return false;
        }
    }

    /**
     * 🌟 ฟังก์ชันใหม่สำหรับ Broadcast (รองรับการดึงเบอร์ที่ล้มเหลวกลับมา)
     */
    public async sendSuperAppNotificationBulk(phones: string[], title: string, message: string): Promise<BulkNotificationResult> {
        let successCount = 0;
        let failedPhones: string[] = [];

        try {
            const url = process.env.SUPERAPP_NOTIFICATION_URL || 'https://notification.inseemicrofinance.com/api/v1/notification/sendnotification-finance';
            const secretKey = process.env.SUPERAPP_SECRET_KEY || '7b27909a12c2b9ef48d911624e6041d860b0d3a06bff2825646968c75ceb674f';
            if (!url || !secretKey) {
                logger.error('[SuperApp Notif Bulk] Missing Environment Variables: SUPERAPP_NOTIFICATION_URL or SUPERAPP_SECRET_KEY');
                return { totalSent: phones.length, successCount: 0, failedPhones: phones }; // Fail-Fast
            }

            const signature = crypto.createHash('sha256').update(secretKey).digest('hex');

            // 2. จัดการ Format เบอร์โทร
            const formattedPhones = phones.map(p => {
                let clean = p.replace(/\D/g, '');
                if (clean.startsWith('856')) clean = clean.substring(3);
                if (clean.startsWith('0')) clean = clean.substring(1);
                return clean;
            }).filter(p => p.length >= 8);

            if (formattedPhones.length === 0) {
                return { totalSent: 0, successCount: 0, failedPhones: phones };
            }

            const payload = { phones: formattedPhones, title, message };

            // 3. ยิง API
            const response = await axios.post(url, payload, {
                headers: { 'signature': signature, 'Content-Type': 'application/json' },
                timeout: 15000 // 15 วินาที
            });

            // 4. คำนวณผลลัพธ์
            const responseData = response.data || {};
            const apiFailedPhones: string[] = responseData.failed_phones || responseData.errors || [];

            failedPhones = [...apiFailedPhones];
            successCount = formattedPhones.length - failedPhones.length;

            return { totalSent: formattedPhones.length, successCount, failedPhones };

        } catch (error: any) {
            logger.error(`[SuperApp Notif Bulk] Failed: ${error.message}`);
            return { totalSent: phones.length, successCount: 0, failedPhones: phones };
        }
    }

}

export default new NotificationService();