import { Router } from 'express';
import multer from 'multer';
import {
  getVerificationStatus,
  sendEmailVerification,
  sendPhoneOtp,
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
router.post('/email/send', otpLimiter, asyncHandler(sendEmailVerification));
router.post('/email/verify', validateBody(verifyEmailSchema), asyncHandler(verifyEmail));
router.post(
  '/identity',
  upload.single('document'),
  validateBody(submitKycSchema),
  asyncHandler(submitIdentityVerification)
);

export default router;
