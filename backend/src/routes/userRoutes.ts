import { Router } from 'express';
import { getDashboardSummary } from '../controllers/dashboardController.js';
import {
  blockUser,
  getBlockedUsers,
  getPublicUserProfile,
  unblockUser,
  updateLiveLocation,
  updateLocationSchema,
} from '../controllers/profileController.js';
import { authenticate } from '../middleware/auth.js';
import { validateBody } from '../middleware/validate.js';
import { asyncHandler } from '../utils/asyncHandler.js';

const router = Router();

router.use(authenticate);
router.get('/dashboard', asyncHandler(getDashboardSummary));
router.post('/location', validateBody(updateLocationSchema), asyncHandler(updateLiveLocation));
router.get('/blocked', asyncHandler(getBlockedUsers));
router.get('/:userId', asyncHandler(getPublicUserProfile));
router.post('/:userId/block', asyncHandler(blockUser));
router.delete('/:userId/block', asyncHandler(unblockUser));

export default router;
