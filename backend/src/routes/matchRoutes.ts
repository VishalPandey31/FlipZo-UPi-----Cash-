import { Router } from 'express';
import {
  acceptMatch,
  cancelMatch,
  cancelMatchSchema,
  getIncomingInvitations,
  getMatchDetail,
  getMyActiveMatches,
  getSafeMeetupSpots,
  rejectMatch,
  setMeetupPoint,
  setMeetupPointSchema,
  verifyMeetupOtpHandler,
  verifyMeetupOtpSchema,
} from '../controllers/matchController.js';
import { authenticate } from '../middleware/auth.js';
import { validateBody } from '../middleware/validate.js';
import { asyncHandler } from '../utils/asyncHandler.js';

const router = Router();

router.use(authenticate);
router.get('/invitations', asyncHandler(getIncomingInvitations));
router.get('/active', asyncHandler(getMyActiveMatches));
router.get('/:matchId', asyncHandler(getMatchDetail));
router.get('/:matchId/safe-spots', asyncHandler(getSafeMeetupSpots));
router.post('/:matchId/accept', asyncHandler(acceptMatch));
router.post('/:matchId/reject', asyncHandler(rejectMatch));
router.post('/:matchId/cancel', validateBody(cancelMatchSchema), asyncHandler(cancelMatch));
router.patch('/:matchId/meetup', validateBody(setMeetupPointSchema), asyncHandler(setMeetupPoint));
router.post(
  '/:matchId/verify-meetup-otp',
  validateBody(verifyMeetupOtpSchema),
  asyncHandler(verifyMeetupOtpHandler)
);

export default router;
