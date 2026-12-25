import { Router } from 'express';
import {
  acceptBroadcast,
  acceptBroadcastSchema,
  cancelExchangeRequest,
  createExchangeRequest,
  createExchangeRequestSchema,
  expandRequestRadius,
  getActiveRequestAndMatches,
  getMyRequests,
  getNearbyBroadcasts,
  rejectBroadcast,
  respondBroadcast,
  updateRadiusSchema,
  updateRequestLocation,
  updateRequestLocationSchema,
} from '../controllers/requestController.js';
import { authenticate } from '../middleware/auth.js';
import { requestCreationLimiter } from '../middleware/rateLimit.js';
import { validateBody } from '../middleware/validate.js';
import { asyncHandler } from '../utils/asyncHandler.js';

const router = Router();

router.use(authenticate);
router.post(
  '/',
  requestCreationLimiter,
  validateBody(createExchangeRequestSchema),
  asyncHandler(createExchangeRequest)
);
router.get('/', asyncHandler(getMyRequests));
router.get('/active', asyncHandler(getActiveRequestAndMatches));
router.get('/nearby-broadcasts', asyncHandler(getNearbyBroadcasts));
router.post(
  '/:requestId/respond-broadcast',
  validateBody(acceptBroadcastSchema),
  asyncHandler(respondBroadcast)
);
router.post(
  '/:requestId/accept-broadcast',
  validateBody(acceptBroadcastSchema),
  asyncHandler(acceptBroadcast)
);
router.post('/:requestId/reject-broadcast', asyncHandler(rejectBroadcast));
router.patch(
  '/:requestId/radius',
  validateBody(updateRadiusSchema),
  asyncHandler(expandRequestRadius)
);
router.patch(
  '/:requestId/location',
  validateBody(updateRequestLocationSchema),
  asyncHandler(updateRequestLocation)
);
router.delete('/:requestId', asyncHandler(cancelExchangeRequest));

export default router;
