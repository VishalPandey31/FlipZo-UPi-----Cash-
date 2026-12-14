import { Router } from 'express';
import multer from 'multer';
import {
  bindPrimaryUpiHandler,
  bindPrimaryUpiSchema,
  getPrivateKycAsset,
  getVerificationStatus,
  sendEmailSchema,
  sendEmailVerification,
  sendPhoneOtp,
  submitFullKycSchema,
  submitFullProductionKyc,
  submitIdentityVerification,
  submitKycSchema,
  verifyEmail,
  verifyEmailSchema,
  verifyOtpSchema,
  verifyPhoneOtp,
} from '../controllers/verificationController.js';
import { authenticate } from '../middleware/auth.js';
import { otpLimiter } from '../middleware/rateLimit.js';
import { validateBody } from '../middleware/validate.js';
import { asyncHandler } from '../utils/asyncHandler.js';

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
});

const router = Router();

router.use(authenticate);
router.get('/status', asyncHandler(getVerificationStatus));
router.post('/phone/send', otpLimiter, asyncHandler(sendPhoneOtp));
router.post('/phone/verify', otpLimiter, validateBody(verifyOtpSchema), asyncHandler(verifyPhoneOtp));
router.post('/email/send', otpLimiter, validateBody(sendEmailSchema), asyncHandler(sendEmailVerification));
router.post('/email/verify', otpLimiter, validateBody(verifyEmailSchema), asyncHandler(verifyEmail));
router.post(
  '/identity',
  upload.single('document'),
  validateBody(submitKycSchema),
  asyncHandler(submitIdentityVerification)
);
router.post(
  '/full-kyc',
  upload.fields([
    { name: 'document', maxCount: 1 },
    { name: 'panDocument', maxCount: 1 },
    { name: 'selfie', maxCount: 1 },
    { name: 'selfieLiveness', maxCount: 1 },
  ]),
  validateBody(submitFullKycSchema),
  asyncHandler(submitFullProductionKyc)
);
router.patch('/upi', validateBody(bindPrimaryUpiSchema), asyncHandler(bindPrimaryUpiHandler));
router.get('/kyc-asset/:submissionId/:kind', asyncHandler(getPrivateKycAsset));

export default router;
