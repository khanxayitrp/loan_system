import { Router } from 'express';
import promotionController from '../controllers/promotion.controller';
import { uploadPromotionImage } from '../middlewares/upload.middleware'; // Multer middleware
import { verifyToken, isAuthorized } from '../middlewares/auth.middleware'; // สมมติว่ามี Auth

const router = Router();

// ปกป้อง Routes ด้วย Auth Middleware เสมอ
router.use(verifyToken);

router.get('/', promotionController.getAll);
router.post('/', uploadPromotionImage.single('image'), isAuthorized(['admin']), promotionController.create);
router.patch('/:id/toggle', isAuthorized(['admin']), promotionController.toggleActive);
router.post('/:id/broadcast', isAuthorized(['admin']), promotionController.broadcast);

// 🌟 ຕ້ອງມີແຖວນີ້ເພື່ອແກ້ໄຂ 404 Route Not Found
router.put('/:id', uploadPromotionImage.single('image'), isAuthorized(['admin']), promotionController.update);

export default router;