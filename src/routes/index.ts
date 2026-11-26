import express from 'express';
import authRouter from './auth.routes';
import uploadRouter from './upload.routes';
import permissionRouter from './permission.routes';
import customerRouter from './customer.routes';
import loanAppRouter from './loan-application.routes';
import otpRouter from './otp.routes';
import userRouter from './user.routes';
import productTypeRouter from './product_type.routes';
import partnerRouter from './partner.routes';
import productRouter from './product.routes';
import imageGalleryRotuer from './product_gallery.routes'
import custLocationRotuer from './customerLocation.routes'
import proposalRouter from './proposal.routes'
import pdfRouter from './pdf.routes'
import loanContractRouter from './loan_contract.routes'
import checklistRouter from './checklist.routes';
import deliveryRouter from './delivery_receipt.routes';
import custPortalRouter from './customer-portal.routes';
import globalCategoriesRouter from './global_categories.routes';
import repaymentRouter from './repayment.routes';
import addressRouter from './province_district.routes';
import loanSuperAppRouter from './loan_superapp.routes';
import notiRouter from './notification.routes';
import loanRestructureRouter from './loan-restructure.routes';
import dashboardRouter from './dashboard.routes';
import adminRouter from './admin.routes'
import reportRouter from './report.routes'
import publicRouter from './public.routes';
import purposeRouter from './credit-purpose.routes';
import membershipRouter from './membership-origination.routes';
import promotionRouter from './promotion.routes';
import customerCibRouter from './customer-cib.routes';
import externalSmsRouter from './externalSms.routes';

const router = express.Router();


router.use('/auth', authRouter);

router.use('/upload', uploadRouter);

router.use('/permissions', permissionRouter);

router.use('/customer', customerRouter);

router.use('/loan-application', loanAppRouter);

router.use('/otp', otpRouter);

router.use('/users', userRouter);

router.use('/productTypes', productTypeRouter);

router.use('/shops', partnerRouter);

router.use('/products', productRouter);

router.use('/images', imageGalleryRotuer);

router.use('/customer-locations', custLocationRotuer);

router.use('/proposal', proposalRouter)

router.use('/pdf', pdfRouter)

router.use('/loan-contract', loanContractRouter)

router.use('/checklist', checklistRouter);

router.use('/delivery-receipt', deliveryRouter);

router.use('/portal', custPortalRouter);

router.use('/global-categories', globalCategoriesRouter);

router.use('/repayments', repaymentRouter);

router.use('/address', addressRouter);

router.use('/loan-superapp', loanSuperAppRouter);

router.use('/notifications', notiRouter);

router.use('/loan-restructure', loanRestructureRouter);

router.use('/dashboard', dashboardRouter);

router.use('/admin', adminRouter)

router.use('/reports', reportRouter)

router.use('/public', publicRouter); // 🌐 Public Verification Routes (ไม่ต้องมี verifyToken)

router.use('/membership-purposes', purposeRouter); // 🏦 Credit Purpose Routes

router.use('/membership', membershipRouter); // 🏦 Membership Origination Routes

router.use('/promotions', promotionRouter); // 🏦 Promotion Routes
 
router.use('/customers', customerCibRouter); // 🏦 Customer-Centric CIB Routes

router.use('/v1/integrations', externalSmsRouter); // 🔐 External server-to-server OTP/SMS API

export default router;
