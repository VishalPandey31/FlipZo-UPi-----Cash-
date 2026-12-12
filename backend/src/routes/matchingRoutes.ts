import { Router } from 'express';
import {
  inviteMatch,
  inviteMatchSchema,
  searchMatchesForRequest,
} from '../controllers/matchController.js';
import { authenticate } from '../middleware/auth.js';
import { validateBody } from '../middleware/validate.js';
import { asyncHandler } from '../utils/asyncHandler.js';

const router = Router();

router.use(authenticate);
router.get('/search/:requestId', asyncHandler(searchMatchesForRequest));
router.post('/invite', validateBody(inviteMatchSchema), asyncHandler(inviteMatch));

export default router;
