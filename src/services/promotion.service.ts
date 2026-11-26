import { db } from '../models/init-models';
import redisService from './redis.service';

const CACHE_KEY = 'admin:promotions:list';

export class PromotionService {

    public async getAllPromotions() {
        try {
            const cachedData = await redisService.get(CACHE_KEY);
            if (cachedData) return JSON.parse(cachedData);
        } catch (redisError) {
            console.warn('[Redis] Failed to get cache:', redisError);
        }

        const promotions = await db.promotions.findAll({ order: [['created_at', 'DESC']] });

        try {
            await redisService.set(CACHE_KEY, JSON.stringify(promotions), 3600);
        } catch (redisError) {
            console.warn('[Redis] Failed to set cache:', redisError);
        }

        return promotions;
    }

    public async getPromotionById(id: number | string) {
        return await db.promotions.findByPk(id);
    }

    public async createPromotion(data: any) {
        const promotion = await db.promotions.create(data);
        await redisService.del(CACHE_KEY);
        return promotion;
    }

    public async updatePromotion(id: number | string, data: any) {
        const promotion = await db.promotions.findByPk(id);
        if (!promotion) throw new Error('Promotion not found');

        await promotion.update(data);
        await redisService.del(CACHE_KEY);
        return promotion;
    }

    /**
     * 🌟 แກ້ໄຂ: ຮອງຮັບການກຳນົດສະຖານະແບບຕາຍຕົວ (1 ຫຼຶ 0) ຫຼື ສລັບຄ່າ (Toggle)
     */
    public async toggleStatus(id: number | string, targetStatus?: number | boolean | string) {
        const promotion = await db.promotions.findByPk(id);
        if (!promotion) throw new Error('Promotion not found');

        // ຖ້າມີການສົ່ງຄ່າສະຖານະມາແນ່ນອນ (ເຊັ່ນ ຍິງຜ່ານ Postman ຫຼື ພັດທະນາໜ້າບ້ານເພີ່ມ)
        if (targetStatus !== undefined && targetStatus !== null) {
            promotion.is_active = (targetStatus === 1 || targetStatus === '1' || targetStatus === true) ? 1 : 0;
        } else {
            // ຖ້າບໍ່ມີການສົ່ງຫຍັງມາ, ໃຫ້ເຮັດວຽກແບບ Toggle (ສະລັບຄ່າ)
            promotion.is_active = promotion.is_active === 1 ? 0 : 1;
        }

        await promotion.save();
        await redisService.del(CACHE_KEY);
        return promotion;
    }
}

export default new PromotionService();