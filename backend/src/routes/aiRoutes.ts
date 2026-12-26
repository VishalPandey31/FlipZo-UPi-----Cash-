import { Router } from 'express';
import {
  aiTurnSchema,
  callbackRequestSchema,
  createCallbackRequest,
  downloadFraudComplaintPdf,
  getAiCapabilities,
  getCallById,
  getFraudComplaintSignedLink,
  getMyCallHistory,
  handleAiConciergeTurn,
  handleBolnaWebhook,
  handleTwilioCallStatusWebhook,
  handleTwilioVoiceWebhook,
  handleVapiWebhook,
  handleVoiceAgentToolCall,
  listMyFraudComplaints,
  patchCallStatus,
  synthesizeAiSpeech,
  ttsBodySchema,
  updateCallStatusSchema,
} from '../controllers/aiConciergeController.js';
import { authenticate } from '../middleware/auth.js';
import { validateBody } from '../middleware/validate.js';
import { asyncHandler } from '../utils/asyncHandler.js';

const router = Router();

router.get('/capabilities', asyncHandler(getAiCapabilities));
router.post('/tts', validateBody(ttsBodySchema), asyncHandler(synthesizeAiSpeech));
router.post('/concierge', validateBody(aiTurnSchema), asyncHandler(handleAiConciergeTurn));
router.get('/complaints/my', authenticate, asyncHandler(listMyFraudComplaints));
router.get('/complaints/:complaintId/signed-link', authenticate, asyncHandler(getFraudComplaintSignedLink));
router.get('/complaints/:complaintId/pdf', asyncHandler(downloadFraudComplaintPdf));
router.post(
  '/call/request',
  validateBody(callbackRequestSchema),
  asyncHandler(createCallbackRequest)
);
router.get('/call/history', asyncHandler(getMyCallHistory));
router.get('/call/:callId', asyncHandler(getCallById));
router.patch(
  '/call/:callId',
  validateBody(updateCallStatusSchema),
  asyncHandler(patchCallStatus)
);
router.post('/call/twiml', asyncHandler(handleTwilioVoiceWebhook));
router.post('/call/twilio-status', asyncHandler(handleTwilioCallStatusWebhook));
router.post('/call/vapi-webhook', asyncHandler(handleVapiWebhook));
router.post('/call/bolna-webhook', asyncHandler(handleBolnaWebhook));
router.post('/call/tool', asyncHandler(handleVoiceAgentToolCall));

export default router;
