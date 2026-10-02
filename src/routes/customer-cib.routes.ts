import { Router } from 'express';
import multer from 'multer';
import customerCibController from '../controllers/customer-cib.controller';
import { verifyToken } from '../middlewares/auth.middleware';

const router = Router();

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 } // 10MB
});

/**
 * @swagger
 * tags:
 *   name: Customer CIB
 *   description: Centralized Customer-Centric CIB Profile and Debt Management
 */

/**
 * @swagger
 * /customers/{customerId}/cib/active:
 *   get:
 *     summary: Retrieve active (non-expired) CIB profile for a customer
 *     tags: [Customer CIB]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: customerId
 *         required: true
 *         schema:
 *           type: integer
 */
router.get('/:customerId/cib/active', verifyToken, customerCibController.getActiveProfile);

/**
 * @swagger
 * /customers/{customerId}/cib/latest:
 *   get:
 *     summary: Retrieve latest CIB profile for a customer (whether expired or not)
 *     tags: [Customer CIB]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: customerId
 *         required: true
 *         schema:
 *           type: integer
 */
router.get('/:customerId/cib/latest', verifyToken, customerCibController.getLatestProfile);

/**
 * @swagger
 * /customers/{customerId}/cib/history:
 *   get:
 *     summary: Retrieve all historical CIB profiles for a customer
 *     tags: [Customer CIB]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: customerId
 *         required: true
 *         schema:
 *           type: integer
 */
router.get('/:customerId/cib/history', verifyToken, customerCibController.getProfileHistory);

/**
 * @swagger
 * /customers/{customerId}/cib:
 *   post:
 *     summary: Save or update customer CIB profile and debts (updates existing active profile without duplication)
 *     tags: [Customer CIB]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: customerId
 *         required: true
 *         schema:
 *           type: integer
 */
router.post('/:customerId/cib', verifyToken, customerCibController.saveOrUpdateCib);

/**
 * @swagger
 * /customers/{customerId}/cib/upload-pdf:
 *   post:
 *     summary: Upload official CIB PDF report, extract debts via AI, and save/update customer profile
 *     tags: [Customer CIB]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: customerId
 *         required: true
 *         schema:
 *           type: integer
 */
router.post(
  '/:customerId/cib/upload-pdf',
  verifyToken,
  upload.single('cib_report_file'),
  customerCibController.uploadAndParseCibPdf
);

export default router;
