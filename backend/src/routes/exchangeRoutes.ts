import { Router } from 'express';
import {
  acceptRiskDisclaimerHandler,
  confirmCompletionSchema,
  confirmExchangeCompletion,
  disputeExchange,
  disputeExchangeSchema,
  freezeExchangeForFraudHandler,
  freezeFraudSchema,
  getExchangeDetail,
  getExchangeHistory,
  issueBiometricChallengeHandler,
  saveUpiReference,
  saveUpiReferenceSchema,
  submitExchangeProofHandler,
  submitExchangeProofSchema,
  updateExchangeStage,
  updateStageSchema,
  verifyPeerFaceHandler,
  verifyPeerFaceSchema,
} from '../controllers/exchangeController.js';
import { authenticate } from '../middleware/auth.js';
import { validateBody } from '../middleware/validate.js';
import { asyncHandler } from '../utils/asyncHandler.js';

const router = Router();

router.use(authenticate);
router.get('/history', asyncHandler(getExchangeHistory));
router.get('/:exchangeId', asyncHandler(getExchangeDetail));
router.patch('/:matchId/stage', validateBody(updateStageSchema), asyncHandler(updateExchangeStage));
router.post('/:matchId/stage', validateBody(updateStageSchema), asyncHandler(updateExchangeStage));
router.patch('/:matchId/utr', validateBody(saveUpiReferenceSchema), asyncHandler(saveUpiReference));
router.post(
  '/:matchId/proofs',
  validateBody(submitExchangeProofSchema),
  asyncHandler(submitExchangeProofHandler)
);
router.post('/:matchId/biometric-challenge', asyncHandler(issueBiometricChallengeHandler));
router.post(
  '/:matchId/fraud-freeze',
  validateBody(freezeFraudSchema),
  asyncHandler(freezeExchangeForFraudHandler)
);
router.post(
  '/:matchId/confirm',
  validateBody(confirmCompletionSchema),
  asyncHandler(confirmExchangeCompletion)
);
router.post(
  '/:matchId/face-check',
  validateBody(verifyPeerFaceSchema),
  asyncHandler(verifyPeerFaceHandler)
);
router.post('/:matchId/accept-risk', asyncHandler(acceptRiskDisclaimerHandler));
router.post(
  '/:matchId/dispute',
  validateBody(disputeExchangeSchema),
  asyncHandler(disputeExchange)
);

export default router;
