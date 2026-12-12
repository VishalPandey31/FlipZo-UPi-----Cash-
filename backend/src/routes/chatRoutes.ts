import { Router } from 'express';
import {
  getMatchMessages,
  sendMatchMessage,
  sendMessageSchema,
} from '../controllers/chatController.js';
import { authenticate } from '../middleware/auth.js';
import { validateBody } from '../middleware/validate.js';
import { asyncHandler } from '../utils/asyncHandler.js';

const router = Router();

router.use(authenticate);
router.get('/:matchId/messages', asyncHandler(getMatchMessages));
router.post('/:matchId/messages', validateBody(sendMessageSchema), asyncHandler(sendMatchMessage));

export default router;
