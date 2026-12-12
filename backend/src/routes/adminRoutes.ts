import { Router } from 'express';
import {
  getAdminAnalytics,
  getAdminOverview,
  getSuspiciousActivity,
  getSystemSettings,
  listAllMatches,
  listAllRequests,
  listDisputes,
  listFraudComplaints,
  listReports,
  listUsers,
  listVerificationSubmissions,
  resolveDispute,
  resolveDisputeSchema,
  resolveFraudComplaintHandler,
  resolveFraudComplaintSchema,
  reviewVerificationSchema,
  reviewVerificationSubmission,
  updateReportSchema,
  updateReportStatus,
  updateSettingSchema,
  updateSystemSetting,
  updateUserAccountStatus,
  updateUserStatusSchema,
} from '../controllers/adminController.js';
import { authenticate, requireRole } from '../middleware/auth.js';
import { validateBody } from '../middleware/validate.js';
import { asyncHandler } from '../utils/asyncHandler.js';

const router = Router();

router.use(authenticate, requireRole('ADMIN', 'SUPPORT'));

router.get('/overview', asyncHandler(getAdminOverview));
router.get('/users', asyncHandler(listUsers));
router.patch(
  '/users/:userId/status',
  requireRole('ADMIN'),
  validateBody(updateUserStatusSchema),
  asyncHandler(updateUserAccountStatus)
);
router.get('/verifications', asyncHandler(listVerificationSubmissions));
router.patch(
  '/verifications/:submissionId',
  validateBody(reviewVerificationSchema),
  asyncHandler(reviewVerificationSubmission)
);
router.get('/requests', asyncHandler(listAllRequests));
router.get('/matches', asyncHandler(listAllMatches));
router.get('/reports', asyncHandler(listReports));
router.patch('/reports/:reportId', validateBody(updateReportSchema), asyncHandler(updateReportStatus));
router.get('/disputes', asyncHandler(listDisputes));
router.patch(
  '/disputes/:exchangeId',
  validateBody(resolveDisputeSchema),
  asyncHandler(resolveDispute)
);
router.get('/complaints', asyncHandler(listFraudComplaints));
router.post(
  '/complaints/:complaintId/resolve',
  requireRole('ADMIN'),
  validateBody(resolveFraudComplaintSchema),
  asyncHandler(resolveFraudComplaintHandler)
);
router.get('/suspicious', asyncHandler(getSuspiciousActivity));
router.get('/analytics', asyncHandler(getAdminAnalytics));
router.get('/settings', asyncHandler(getSystemSettings));
router.put(
  '/settings',
  requireRole('ADMIN'),
  validateBody(updateSettingSchema),
  asyncHandler(updateSystemSetting)
);

export default router;
