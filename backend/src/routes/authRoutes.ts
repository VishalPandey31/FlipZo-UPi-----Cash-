import { Router } from 'express';
import {
  changePassword,
  changePasswordSchema,
  forgotPassword,
  forgotPasswordSchema,
  getIntegrationsInfo,
  listSessions,
  login,
  loginSchema,
  logout,
  logoutAll,
  refresh,
  resetPassword,
  resetPasswordSchema,
  revokeSession,
  sendEmailLoginOtp,
  sendEmailOtpSchema,
  sendLoginOtp,
  sendLoginOtpSchema,
  signup,
  signupSchema,
  verifyEmailLoginOtp,
  verifyEmailOtpSchema,
  verifyLoginOtp,
  verifyLoginOtpSchema,
} from '../controllers/authController.js';
import { authenticate, csrfCookieGuard } from '../middleware/auth.js';
import { authLimiter, otpLimiter } from '../middleware/rateLimit.js';
import { validateBody } from '../middleware/validate.js';
import { asyncHandler } from '../utils/asyncHandler.js';

const router = Router();

router.post('/signup', authLimiter, validateBody(signupSchema), asyncHandler(signup));
router.post('/login', authLimiter, validateBody(loginSchema), asyncHandler(login));
router.post('/otp/send', otpLimiter, validateBody(sendLoginOtpSchema), asyncHandler(sendLoginOtp));
router.post('/otp/verify', otpLimiter, validateBody(verifyLoginOtpSchema), asyncHandler(verifyLoginOtp));
router.post('/email-otp/send', otpLimiter, validateBody(sendEmailOtpSchema), asyncHandler(sendEmailLoginOtp));
router.post('/email-otp/verify', otpLimiter, validateBody(verifyEmailOtpSchema), asyncHandler(verifyEmailLoginOtp));
router.post('/refresh', csrfCookieGuard, asyncHandler(refresh));
router.post('/logout', csrfCookieGuard, asyncHandler(logout));
router.post('/logout-all', authenticate, asyncHandler(logoutAll));
router.get('/sessions', authenticate, asyncHandler(listSessions));
router.delete('/sessions/:sessionId', authenticate, asyncHandler(revokeSession));
router.post(
  '/forgot-password',
  authLimiter,
  validateBody(forgotPasswordSchema),
  asyncHandler(forgotPassword)
);
router.post(
  '/reset-password',
  authLimiter,
  validateBody(resetPasswordSchema),
  asyncHandler(resetPassword)
);
router.post(
  '/change-password',
  authenticate,
  validateBody(changePasswordSchema),
  asyncHandler(changePassword)
);
router.get('/integrations', asyncHandler(getIntegrationsInfo));

export default router;
