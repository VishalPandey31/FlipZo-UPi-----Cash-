import { Request, Response } from 'express';
import { Types } from 'mongoose';
import { z } from 'zod';
import { isStrictExchangeMode } from '../config/env.js';
import { ExchangeRecord } from '../models/ExchangeRecord.js';
import { ExchangeRequest } from '../models/ExchangeRequest.js';
import { Match } from '../models/Match.js';
import { Message } from '../models/Message.js';
import { Report } from '../models/Report.js';
import { IUser, User } from '../models/User.js';
import { recordAuditLog } from '../services/auditService.js';
import {
  applySuspiciousFlagAndAutoSuspend,
  assertMeetupGeofence,
  assertUniqueUpiReference,
  assertUsersNotBlocked,
  validateAndUpdateUserLocation,
} from '../services/fraudGuard.js';
import { verifyAndSavePeerFaceCheck } from '../services/faceVerificationService.js';
import {
  computeMutualProofStatus,
  issueBiometricChallenge,
  parseProofImageDataUrl,
  verifyAndConsumeBiometricChallenge,
  verifyAndSaveExchangeProof,
} from '../services/exchangeProofService.js';
import { createFraudComplaintFromRoomFreeze } from '../services/fraudComplaintService.js';
import { createAndDispatchNotification } from '../services/notificationService.js';
import { emitToMatchRoom, emitToUser } from '../socket/index.js';
import { AppError } from '../utils/AppError.js';

export const confirmCompletionSchema = z.object({
  statement: z.string().trim().min(5).max(300),
  rating: z.coerce.number().int().min(1).max(5).optional(),
  upiReference: z
    .string()
    .trim()
    .regex(/^[a-zA-Z0-9._-]{6,40}$/, 'Enter a valid 6-40 char UPI UTR / Ref ID')
    .optional(),
  riskDisclaimerAccepted: z.boolean().optional(),
  biometricChallenge: z.string().trim().min(10).optional(),
  biometricMethod: z.enum(['MOBILE_BIOMETRIC', 'WEBAUTHN_PLATFORM', 'LAN_HOLD_ATTESTATION']).optional(),
  biometricAttestationToken: z.string().trim().max(500).optional(),
});

export const submitExchangeProofSchema = z.object({
  proofType: z.enum([
    'UPI_SCREEN_PHOTO',
    'UPI_RECEIPT_SCREENSHOT',
    'CASH_HANDOVER_CROSS_PHOTO',
    'CASH_RECEIVED_LIVE_PHOTO',
  ]),
  captureMode: z.enum(['LIVE_CAMERA', 'SCREENSHOT_UPLOAD']),
  imageDataUrl: z.string().trim().min(30, 'Live photo or screenshot proof is required.'),
  claimedUtr: z
    .string()
    .trim()
    .regex(/^[a-zA-Z0-9._-]{6,40}$/, 'Enter a valid 6-40 char UPI UTR / Ref ID')
    .optional(),
  latitude: z.coerce.number().min(-90).max(90).optional(),
  longitude: z.coerce.number().min(-180).max(180).optional(),
  aiTestSimulation: z
    .object({
      detectedAmount: z.number().optional(),
      paymentStatus: z.enum(['SUCCESS', 'PENDING', 'FAILED']).optional(),
      detectedUtr: z.string().optional(),
      detectedCounterpartyName: z.string().optional(),
      indianCurrencyNotesVisible: z.boolean().optional(),
      personHoldingCashVisible: z.boolean().optional(),
      isLivePhysicalPhoto: z.boolean().optional(),
      tamperingDetected: z.boolean().optional(),
    })
    .optional(),
});

export const freezeFraudSchema = z.object({
  reasonCode: z.enum([
    'PARTIAL_CASH',
    'PARTIAL_UPI',
    'MULE_ACCOUNT',
    'NO_SHOW_OR_FLED',
    'COUNTERFEIT_NOTES',
    'HARASSMENT_SPAM',
  ]),
  receivedAmount: z.coerce.number().min(0).optional(),
  description: z.string().trim().min(10, 'Describe what happened in at least 10 characters').max(1000),
  evidencePhotoDataUrl: z.string().trim().min(30).optional(),
  utrProvided: z.string().trim().max(60).optional(),
});

export const verifyPeerFaceSchema = z.object({
  imageDataUrl: z.string().trim().min(30, 'Live camera face capture required'),
  captureContext: z.enum(['FACE_AND_CASH', 'FACE_AND_UPI_TRANSFER']).optional(),
  latitude: z.coerce.number().min(-90).max(90).optional(),
  longitude: z.coerce.number().min(-180).max(180).optional(),
  testSimulation: z
    .object({
      faceDetected: z.boolean().optional(),
      matchesProfilePhoto: z.boolean().optional(),
      handoverContextVisible: z.boolean().optional(),
    })
    .optional(),
});

export const disputeExchangeSchema = z.object({
  reason: z.enum([
    'NO_SHOW',
    'AMOUNT_MISMATCH',
    'PAYMENT_DISPUTE',
    'COUNTERFEIT_CONCERN',
    'SUSPICIOUS_BEHAVIOR',
    'OTHER',
  ]),
  description: z.string().trim().min(10, 'Please describe the issue in at least 10 characters').max(1000),
});

export const updateStageSchema = z.object({
  stage: z.enum(['MEETUP_PLANNED', 'EXCHANGE_IN_PROGRESS']),
});

export const saveUpiReferenceSchema = z.object({
  upiReference: z
    .string()
    .trim()
    .regex(/^[a-zA-Z0-9._-]{6,40}$/, 'Enter a valid 6-40 char UPI UTR / Ref ID'),
});

export async function getExchangeHistory(req: Request, res: Response): Promise<void> {
  const userId = req.user!._id;
  const filter = (req.query.status as string | undefined)?.toUpperCase() || 'ALL';
  const page = Math.max(1, Number(req.query.page) || 1);
  const limit = Math.min(50, Math.max(1, Number(req.query.limit) || 20));
  const skip = (page - 1) * limit;

  const query: Record<string, unknown> = { participants: userId };
  if (filter === 'COMPLETED') {
    query.completionStatus = 'COMPLETED';
  } else if (filter === 'CANCELLED') {
    query.completionStatus = 'CANCELLED';
  } else if (filter === 'DISPUTED') {
    query.completionStatus = 'DISPUTED';
  }

  const [records, total] = await Promise.all([
    ExchangeRecord.find(query)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .populate('participants'),
    ExchangeRecord.countDocuments(query),
  ]);

  const formatted = records.map((rec) => {
    const participants = rec.participants as unknown as IUser[];
    const counterparty = participants.find((p) => p._id.toString() !== userId.toString());
    return {
      id: rec._id.toString(),
      exchangeCode: rec.exchangeCode,
      matchId: rec.matchId.toString(),
      direction: rec.direction,
      agreedAmount: rec.agreedAmount,
      completionStatus: rec.completionStatus,
      participantConfirmations: rec.participantConfirmations.map((c) => ({
        userId: c.userId.toString(),
        confirmed: c.confirmed,
        statement: c.statement,
        confirmedAt: c.confirmedAt,
        ratingGiven: c.ratingGiven,
        upiReference: c.upiReference,
      })),
      disputeStatus: rec.disputeStatus,
      disputeReason: rec.disputeReason,
      counterparty: counterparty ? counterparty.toPublicProfile() : null,
      createdAt: rec.createdAt,
      completedAt: rec.completedAt,
    };
  });

  res.json({
    success: true,
    data: {
      exchanges: formatted,
      pagination: { page, limit, total, pages: Math.ceil(total / limit) },
      disclaimer:
        'Exchange confirmations are self-reported by participants. FlipZo does not hold, process, or bank-certify funds.',
    },
  });
}

export async function getExchangeDetail(req: Request, res: Response): Promise<void> {
  const exchangeId = String(req.params.exchangeId);
  if (!Types.ObjectId.isValid(exchangeId)) {
    throw new AppError('Invalid exchange ID.', 400, 'INVALID_ID');
  }

  const userId = req.user!._id;
  const record = await ExchangeRecord.findOne({
    _id: exchangeId,
    participants: userId,
  }).populate('participants');

  if (!record) {
    throw new AppError('Exchange record not found.', 404, 'NOT_FOUND');
  }

  const participants = record.participants as unknown as IUser[];
  const counterparty = participants.find((p) => p._id.toString() !== userId.toString());

  res.json({
    success: true,
    data: {
      exchange: {
        id: record._id.toString(),
        exchangeCode: record.exchangeCode,
        matchId: record.matchId.toString(),
        direction: record.direction,
        agreedAmount: record.agreedAmount,
        completionStatus: record.completionStatus,
        participantConfirmations: record.participantConfirmations.map((c) => ({
          userId: c.userId.toString(),
          confirmed: c.confirmed,
          statement: c.statement,
          confirmedAt: c.confirmedAt,
          ratingGiven: c.ratingGiven,
        })),
        disputeStatus: record.disputeStatus,
        disputeReason: record.disputeReason,
        counterparty: counterparty ? counterparty.toPublicProfile() : null,
        createdAt: record.createdAt,
        completedAt: record.completedAt,
      },
    },
  });
}

export async function updateExchangeStage(req: Request, res: Response): Promise<void> {
  const matchId = String(req.params.matchId);
  const { stage } = req.body as z.infer<typeof updateStageSchema>;
  const userId = req.user!._id;

  const record = await ExchangeRecord.findOne({
    matchId: new Types.ObjectId(matchId),
    participants: userId,
    completionStatus: { $in: ['ACCEPTED', 'MEETUP_PLANNED'] },
  });

  if (!record) {
    throw new AppError('Active exchange not found.', 404, 'NOT_FOUND');
  }

  if (record.participants.length >= 2) {
    await assertUsersNotBlocked(record.participants[0], record.participants[1]);
  }

  record.completionStatus = stage;
  await record.save();

  emitToMatchRoom(matchId, 'exchange:stage_updated', {
    matchId,
    completionStatus: record.completionStatus,
  });

  res.json({ success: true, data: { completionStatus: record.completionStatus } });
}

export async function confirmExchangeCompletion(req: Request, res: Response): Promise<void> {
  const matchId = String(req.params.matchId);
  if (!Types.ObjectId.isValid(matchId)) {
    throw new AppError('Invalid match ID.', 400, 'INVALID_ID');
  }

  const {
    statement,
    rating,
    upiReference,
    riskDisclaimerAccepted,
    biometricChallenge,
    biometricMethod,
    biometricAttestationToken,
  } = req.body as z.infer<typeof confirmCompletionSchema>;
  const userId = req.user!._id;

  const record = await ExchangeRecord.findOne({
    matchId: new Types.ObjectId(matchId),
    participants: userId,
  });

  if (!record) {
    throw new AppError('Exchange record not found.', 404, 'NOT_FOUND');
  }

  if (record.participants.length >= 2) {
    await assertUsersNotBlocked(record.participants[0], record.participants[1]);
  }

  if (['COMPLETED', 'CANCELLED', 'DISPUTED'].includes(record.completionStatus) || record.fraudFreezeReport) {
    throw new AppError(
      `Exchange is already ${record.completionStatus.toLowerCase()}.`,
      409,
      'INVALID_STATE'
    );
  }

  const matchDoc = await Match.findById(record.matchId).select('+meetupOtpHash');
  if (!matchDoc) {
    throw new AppError('Match record not found.', 404, 'MATCH_NOT_FOUND');
  }
  if (!matchDoc.meetupOtpVerified) {
    throw new AppError(
      'Please verify the 4-digit Meetup OTP face-to-face before confirming exchange completion.',
      400,
      'MEETUP_OTP_REQUIRED'
    );
  }

  if (
    record.faceChecks.some(
      (fc) => fc.status === 'BLACKLIST_MATCH' || fc.status === 'PROFILE_MISMATCH'
    )
  ) {
    throw new AppError(
      'Face check failed or mismatched the peer’s profile photo. Freeze/Cancel exchange — do not confirm.',
      403,
      'FACE_MISMATCH_BLOCKED'
    );
  }

  if (isStrictExchangeMode()) {
    if (!record.mutualFaceVerified) {
      throw new AppError(
        'Both participants must capture a live Peer Face Check photo before confirming exchange completion.',
        400,
        'MUTUAL_FACE_CHECK_REQUIRED'
      );
    }

    const proofStatus = computeMutualProofStatus(matchDoc, record, userId);
    if (proofStatus.missingForMe.length > 0) {
      throw new AppError(
        `Upload your mandatory AI-audited proofs first (${proofStatus.missingForMe.join(', ')}).`,
        400,
        'MY_PROOFS_REQUIRED'
      );
    }
    if (!proofStatus.mutualProofsVerified) {
      throw new AppError(
        `Counterparty proof upload still pending (${proofStatus.missingForPeer.join(', ')}). Exchange cannot confirm until both upload live proofs.`,
        400,
        'PEER_PROOFS_REQUIRED'
      );
    }
  }

  const alreadyAcceptedRisk = record.riskDisclaimerAcceptedBy.some(
    (id) => id.toString() === userId.toString()
  );
  if (!riskDisclaimerAccepted && !alreadyAcceptedRisk) {
    throw new AppError(
      'Please accept the zero-escrow peer transfer responsibility notice first.',
      400,
      'RISK_DISCLAIMER_REQUIRED'
    );
  }

  if (!biometricChallenge || !biometricMethod) {
    throw new AppError(
      'Biometric thumb confirmation challenge and method are required.',
      400,
      'BIOMETRIC_CONFIRMATION_REQUIRED'
    );
  }

  const biometricResult = verifyAndConsumeBiometricChallenge({
    record,
    userId,
    challenge: biometricChallenge,
    method: biometricMethod,
    attestationToken: biometricAttestationToken,
  });

  const idx = record.participantConfirmations.findIndex(
    (c) => c.userId.toString() === userId.toString()
  );
  if (idx === -1) {
    throw new AppError('Participant confirmation slot not found.', 403, 'FORBIDDEN');
  }

  if (record.participantConfirmations[idx].confirmed) {
    throw new AppError('You have already confirmed this exchange.', 409, 'ALREADY_CONFIRMED');
  }

  const normalizedUpiReference = upiReference
    ? await assertUniqueUpiReference({
        upiReference,
        currentRecordId: record._id,
        actorId: userId,
        ipAddress: req.ip,
      })
    : undefined;

  record.participantConfirmations[idx].confirmed = true;
  record.participantConfirmations[idx].statement = statement;
  record.participantConfirmations[idx].confirmedAt = biometricResult.verifiedAt;
  record.participantConfirmations[idx].biometricVerified = true;
  record.participantConfirmations[idx].biometricMethod = biometricResult.method;
  record.participantConfirmations[idx].biometricVerifiedAt = biometricResult.verifiedAt;
  record.participantConfirmations[idx].biometricChallengeId = biometricResult.challengeId;
  if (rating !== undefined) {
    record.participantConfirmations[idx].ratingGiven = rating;
  }
  if (normalizedUpiReference) {
    record.participantConfirmations[idx].upiReference = normalizedUpiReference;
  }
  if (
    riskDisclaimerAccepted &&
    !record.riskDisclaimerAcceptedBy.some((id) => id.toString() === userId.toString())
  ) {
    record.riskDisclaimerAcceptedBy.push(userId);
  }

  const allConfirmed = record.participantConfirmations.every((c) => c.confirmed);
  const counterpartyId = record.participants.find(
    (p) => p.toString() !== userId.toString()
  );

  if (allConfirmed) {
    record.completionStatus = 'COMPLETED';
    record.completedAt = new Date();
    await record.save();

    const match = await Match.findByIdAndUpdate(
      record.matchId,
      { $set: { status: 'COMPLETED' } },
      { new: true }
    );
    if (match) {
      await ExchangeRequest.updateMany(
        { _id: { $in: match.requestIds } },
        { $set: { status: 'COMPLETED' } }
      );
    }

    // Update both participants' completed count and reputation ratings
    for (const participantId of record.participants) {
      const ratingFromOther = record.participantConfirmations.find(
        (c) => c.userId.toString() !== participantId.toString()
      )?.ratingGiven;

      const userDoc = await User.findById(participantId);
      if (userDoc) {
        userDoc.reputation.completedExchanges += 1;
        if (ratingFromOther !== undefined) {
          const prevTotal = userDoc.reputation.totalRatings;
          const prevSum = userDoc.reputation.score * prevTotal;
          userDoc.reputation.totalRatings = prevTotal + 1;
          userDoc.reputation.score =
            Math.round(((prevSum + ratingFromOther) / (prevTotal + 1)) * 100) / 100;
        }
        await userDoc.save();
      }
    }

    await Message.create({
      matchId: record.matchId,
      senderId: userId,
      messageType: 'SYSTEM',
      message:
        'Both participants have independently confirmed completion of this exchange (self-reported).',
      readBy: [],
    });

    for (const p of record.participants) {
      emitToUser(p.toString(), 'exchange:completed', {
        matchId,
        exchangeCode: record.exchangeCode,
      });
      await createAndDispatchNotification({
        userId: p,
        type: 'EXCHANGE_COMPLETED',
        title: 'Exchange marked completed',
        body: `Exchange ${record.exchangeCode} for ₹${record.agreedAmount.toLocaleString('en-IN')} has been confirmed by both parties.`,
        data: { matchId, exchangeRecordId: record._id.toString() },
      });
    }

    await recordAuditLog({
      actorId: userId,
      action: 'EXCHANGE_COMPLETED',
      targetType: 'ExchangeRecord',
      targetId: record._id.toString(),
      metadata: { agreedAmount: record.agreedAmount },
    });
  } else {
    record.completionStatus = 'COMPLETION_PENDING';
    await record.save();

    await Message.create({
      matchId: record.matchId,
      senderId: userId,
      messageType: 'SYSTEM',
      message: `${req.user!.name} confirmed: "${statement}". Waiting for counterparty confirmation.`,
      readBy: [],
    });

    if (counterpartyId) {
      emitToUser(counterpartyId.toString(), 'exchange:completion_requested', {
        matchId,
        byUserId: userId.toString(),
      });
      await createAndDispatchNotification({
        userId: counterpartyId,
        type: 'COMPLETION_REQUESTED',
        title: 'Completion confirmation needed',
        body: `${req.user!.name} confirmed the ₹${record.agreedAmount.toLocaleString('en-IN')} exchange. Please confirm if completed or report a dispute.`,
        data: { matchId },
      });
    }
  }

  emitToMatchRoom(matchId, 'exchange:completion_updated', {
    matchId,
    completionStatus: record.completionStatus,
    participantConfirmations: record.participantConfirmations,
    completedAt: record.completedAt,
  });

  res.json({
    success: true,
    data: {
      exchangeRecord: record,
      selfReportedNotice:
        'User-reported confirmation recorded. FlipZo does not verify or settle bank/UPI transfers.',
    },
  });
}

export async function disputeExchange(req: Request, res: Response): Promise<void> {
  const matchId = String(req.params.matchId);
  if (!Types.ObjectId.isValid(matchId)) {
    throw new AppError('Invalid match ID.', 400, 'INVALID_ID');
  }

  const { reason, description } = req.body as z.infer<typeof disputeExchangeSchema>;
  const userId = req.user!._id;

  const record = await ExchangeRecord.findOne({
    matchId: new Types.ObjectId(matchId),
    participants: userId,
  });

  if (!record) {
    throw new AppError('Exchange record not found.', 404, 'NOT_FOUND');
  }

  if (record.completionStatus === 'DISPUTED') {
    throw new AppError('A dispute is already open for this exchange.', 409, 'ALREADY_DISPUTED');
  }

  record.completionStatus = 'DISPUTED';
  record.disputeStatus = 'OPEN';
  record.disputeReason = `${reason}: ${description}`;
  record.disputeReportedBy = userId;
  await record.save();

  await Match.updateOne({ _id: record.matchId }, { $set: { status: 'DISPUTED' } });

  const counterpartyId = record.participants.find(
    (p) => p.toString() !== userId.toString()
  );

  if (counterpartyId) {
    await Report.create({
      reporterId: userId,
      reportedUserId: counterpartyId,
      matchId: record.matchId,
      reason,
      description,
      status: 'OPEN',
    });

    await applySuspiciousFlagAndAutoSuspend({
      targetUserId: counterpartyId,
      actorId: userId,
      auditAction: 'DISPUTE_FLAG_APPLIED',
      targetType: 'ExchangeRecord',
      targetId: record._id.toString(),
      metadata: { reason, matchId },
      ipAddress: req.ip,
      incrementDisputedCount: true,
    });

    emitToUser(counterpartyId.toString(), 'exchange:disputed', {
      matchId,
      exchangeCode: record.exchangeCode,
    });

    await createAndDispatchNotification({
      userId: counterpartyId,
      type: 'DISPUTE_OPENED',
      title: 'Exchange dispute opened',
      body: `A dispute has been raised for exchange ${record.exchangeCode}. Support will review the audit log.`,
      data: { matchId },
    });
  }

  await Message.create({
    matchId: record.matchId,
    senderId: userId,
    messageType: 'SYSTEM',
    message: `A dispute was opened (${reason}). Support has preserved the record for review.`,
    readBy: [],
  });

  await recordAuditLog({
    actorId: userId,
    action: 'EXCHANGE_DISPUTED',
    targetType: 'ExchangeRecord',
    targetId: record._id.toString(),
    metadata: { reason, matchId },
    ipAddress: req.ip,
  });

  res.status(201).json({
    success: true,
    data: {
      exchangeRecord: record,
      message: 'Dispute opened and support ticket created.',
    },
  });
}

export async function saveUpiReference(req: Request, res: Response): Promise<void> {
  const matchId = String(req.params.matchId);
  if (!Types.ObjectId.isValid(matchId)) {
    throw new AppError('Invalid match ID.', 400, 'INVALID_ID');
  }

  const { upiReference } = req.body as z.infer<typeof saveUpiReferenceSchema>;
  const userId = req.user!._id;

  const record = await ExchangeRecord.findOne({
    matchId: new Types.ObjectId(matchId),
    participants: userId,
  });

  if (!record) {
    throw new AppError('Exchange record not found.', 404, 'NOT_FOUND');
  }

  if (record.participants.length >= 2) {
    await assertUsersNotBlocked(record.participants[0], record.participants[1]);
  }
  if (['CANCELLED', 'DISPUTED'].includes(record.completionStatus)) {
    throw new AppError(
      `Cannot save UTR because exchange is ${record.completionStatus.toLowerCase()}.`,
      409,
      'INVALID_STATE'
    );
  }

  const idx = record.participantConfirmations.findIndex(
    (c) => c.userId.toString() === userId.toString()
  );
  if (idx === -1) {
    throw new AppError('Participant confirmation slot not found.', 403, 'FORBIDDEN');
  }

  const normalizedUpiReference = await assertUniqueUpiReference({
    upiReference,
    currentRecordId: record._id,
    actorId: userId,
    ipAddress: req.ip,
  });

  record.participantConfirmations[idx].upiReference = normalizedUpiReference;
  await record.save();

  emitToMatchRoom(matchId, 'exchange:completion_updated', {
    matchId,
    completionStatus: record.completionStatus,
  });

  await recordAuditLog({
    actorId: userId,
    action: 'EXCHANGE_UTR_ATTACHED',
    targetType: 'ExchangeRecord',
    targetId: record._id.toString(),
    metadata: { matchId, upiReference },
    ipAddress: req.ip,
  });

  res.json({
    success: true,
    data: {
      upiReference,
      message: 'UPI UTR reference saved to exchange receipt.',
    },
  });
}

export async function verifyPeerFaceHandler(req: Request, res: Response): Promise<void> {
  const matchId = String(req.params.matchId);
  if (!Types.ObjectId.isValid(matchId)) {
    throw new AppError('Invalid match ID.', 400, 'INVALID_ID');
  }

  const { imageDataUrl, captureContext, latitude, longitude, testSimulation } = req.body as z.infer<
    typeof verifyPeerFaceSchema
  >;
  const userId = req.user!._id;

  const record = await ExchangeRecord.findOne({
    matchId: new Types.ObjectId(matchId),
    participants: userId,
  });

  if (!record) {
    throw new AppError('Exchange record not found.', 404, 'NOT_FOUND');
  }

  if (['COMPLETED', 'CANCELLED', 'DISPUTED'].includes(record.completionStatus)) {
    throw new AppError(
      `Cannot verify face because exchange is already ${record.completionStatus.toLowerCase()}.`,
      409,
      'INVALID_STATE'
    );
  }

  if (record.participants.length >= 2) {
    await assertUsersNotBlocked(record.participants[0], record.participants[1]);
  }

  if (latitude !== undefined && longitude !== undefined) {
    await validateAndUpdateUserLocation({
      user: req.user!,
      latitude,
      longitude,
      ipAddress: req.ip,
    });
  }

  const matchDoc = await Match.findById(record.matchId).select('requesterId receiverId requestIds');
  if (matchDoc) {
    await assertMeetupGeofence({
      requesterId: matchDoc.requesterId,
      receiverId: matchDoc.receiverId,
      requestIds: matchDoc.requestIds,
      softWarn: process.env.NODE_ENV !== 'test',
    });
  }

  const counterpartyId = record.participants.find((p) => p.toString() !== userId.toString());
  const subjectUser = counterpartyId ? await User.findById(counterpartyId) : null;
  if (!subjectUser) {
    throw new AppError('Counterparty profile not found.', 404, 'USER_NOT_FOUND');
  }

  const result = await verifyAndSavePeerFaceCheck({
    record,
    capturedByUserId: userId,
    subjectUser,
    imageDataUrl,
    captureContext,
    ipAddress: req.ip,
    ...(process.env.NODE_ENV === 'test' && testSimulation ? { testSimulation } : {}),
  });

  const failed = result.status === 'BLACKLIST_MATCH' || result.status === 'PROFILE_MISMATCH';
  res.status(failed ? 403 : 200).json({
    success: !failed,
    ...(failed
      ? {
          error: {
            code: result.status,
            message:
              result.warning ||
              'Face verification alert: do not continue this exchange.',
          },
        }
      : {}),
    data: result,
  });
}

export async function acceptRiskDisclaimerHandler(req: Request, res: Response): Promise<void> {
  const matchId = String(req.params.matchId);
  if (!Types.ObjectId.isValid(matchId)) {
    throw new AppError('Invalid match ID.', 400, 'INVALID_ID');
  }

  const userId = req.user!._id;
  const existingRecord = await ExchangeRecord.findOne({
    matchId: new Types.ObjectId(matchId),
    participants: userId,
  });
  if (!existingRecord) {
    throw new AppError('Exchange record not found.', 404, 'NOT_FOUND');
  }
  if (existingRecord.participants.length >= 2) {
    await assertUsersNotBlocked(existingRecord.participants[0], existingRecord.participants[1]);
  }
  if (['COMPLETED', 'CANCELLED', 'DISPUTED'].includes(existingRecord.completionStatus)) {
    throw new AppError(
      `Exchange is already ${existingRecord.completionStatus.toLowerCase()}.`,
      409,
      'INVALID_STATE'
    );
  }

  const record = await ExchangeRecord.findOneAndUpdate(
    { _id: existingRecord._id },
    { $addToSet: { riskDisclaimerAcceptedBy: userId } },
    { new: true }
  );

  if (!record) {
    throw new AppError('Exchange record not found.', 404, 'NOT_FOUND');
  }

  await recordAuditLog({
    actorId: userId,
    action: 'EXCHANGE_OWN_RISK_ACKNOWLEDGED',
    targetType: 'ExchangeRecord',
    targetId: record._id.toString(),
    metadata: { matchId },
    ipAddress: req.ip,
  });

  res.json({
    success: true,
    data: {
      riskAccepted: true,
      message: 'User acknowledged independent transfer responsibility.',
    },
  });
}

export async function submitExchangeProofHandler(req: Request, res: Response): Promise<void> {
  const matchId = String(req.params.matchId);
  if (!Types.ObjectId.isValid(matchId)) {
    throw new AppError('Invalid match ID.', 400, 'INVALID_ID');
  }

  const payload = req.body as z.infer<typeof submitExchangeProofSchema>;
  const userId = req.user!._id;

  const [record, matchDoc] = await Promise.all([
    ExchangeRecord.findOne({
      matchId: new Types.ObjectId(matchId),
      participants: userId,
    }),
    Match.findById(matchId),
  ]);

  if (!record || !matchDoc) {
    throw new AppError('Exchange record not found.', 404, 'NOT_FOUND');
  }

  if (['COMPLETED', 'CANCELLED', 'DISPUTED'].includes(record.completionStatus) || record.fraudFreezeReport) {
    throw new AppError(
      `Cannot upload proofs because exchange is already ${record.completionStatus.toLowerCase()}.`,
      409,
      'INVALID_STATE'
    );
  }

  if (record.participants.length >= 2) {
    await assertUsersNotBlocked(record.participants[0], record.participants[1]);
  }

  if (!matchDoc.meetupOtpVerified) {
    throw new AppError(
      'Verify the 4-digit face-to-face Meetup OTP (<200m) before uploading payment/cash proofs.',
      400,
      'MEETUP_OTP_REQUIRED'
    );
  }

  if (payload.latitude !== undefined && payload.longitude !== undefined) {
    await validateAndUpdateUserLocation({
      user: req.user!,
      latitude: payload.latitude,
      longitude: payload.longitude,
      ipAddress: req.ip,
    });
  }

  await assertMeetupGeofence({
    requesterId: matchDoc.requesterId,
    receiverId: matchDoc.receiverId,
    requestIds: matchDoc.requestIds,
  });

  const counterpartyId = record.participants.find((p) => p.toString() !== userId.toString());
  const counterparty = counterpartyId ? await User.findById(counterpartyId) : null;
  if (!counterparty) {
    throw new AppError('Counterparty profile not found.', 404, 'USER_NOT_FOUND');
  }

  const result = await verifyAndSaveExchangeProof({
    match: matchDoc,
    record,
    uploader: req.user!,
    counterparty,
    proofType: payload.proofType,
    captureMode: payload.captureMode,
    imageDataUrl: payload.imageDataUrl,
    claimedUtr: payload.claimedUtr,
    ipAddress: req.ip,
    aiTestSimulation: payload.aiTestSimulation,
  });

  emitToMatchRoom(matchId, 'exchange:completion_updated', {
    matchId,
    completionStatus: record.completionStatus,
    mutualProofsVerified: result.mutualProofsVerified,
  });

  res.status(200).json({
    success: true,
    data: {
      proof: {
        proofType: result.proof.proofType,
        uploaderExchangeRole: result.proof.uploaderExchangeRole,
        captureMode: result.proof.captureMode,
        aiAudit: result.proof.aiAudit,
        verifiedAt: result.proof.verifiedAt,
      },
      mutualProofsVerified: result.mutualProofsVerified,
      missingForMe: result.missingForMe,
      missingForPeer: result.missingForPeer,
    },
  });
}

export async function issueBiometricChallengeHandler(req: Request, res: Response): Promise<void> {
  const matchId = String(req.params.matchId);
  if (!Types.ObjectId.isValid(matchId)) {
    throw new AppError('Invalid match ID.', 400, 'INVALID_ID');
  }

  const userId = req.user!._id;
  const [record, matchDoc] = await Promise.all([
    ExchangeRecord.findOne({
      matchId: new Types.ObjectId(matchId),
      participants: userId,
    }),
    Match.findById(matchId),
  ]);

  if (!record || !matchDoc) {
    throw new AppError('Exchange record not found.', 404, 'NOT_FOUND');
  }
  if (record.participants.length >= 2) {
    await assertUsersNotBlocked(record.participants[0], record.participants[1]);
  }
  if (['COMPLETED', 'CANCELLED', 'DISPUTED'].includes(record.completionStatus) || record.fraudFreezeReport) {
    throw new AppError(
      `Exchange is already ${record.completionStatus.toLowerCase()}.`,
      409,
      'INVALID_STATE'
    );
  }

  const issued = await issueBiometricChallenge({
    match: matchDoc,
    record,
    userId,
  });

  res.json({
    success: true,
    data: issued,
  });
}

export async function freezeExchangeForFraudHandler(req: Request, res: Response): Promise<void> {
  const matchId = String(req.params.matchId);
  if (!Types.ObjectId.isValid(matchId)) {
    throw new AppError('Invalid match ID.', 400, 'INVALID_ID');
  }

  const payload = req.body as z.infer<typeof freezeFraudSchema>;
  const userId = req.user!._id;

  const [record, matchDoc] = await Promise.all([
    ExchangeRecord.findOne({
      matchId: new Types.ObjectId(matchId),
      participants: userId,
    }),
    Match.findById(matchId),
  ]);

  if (!record || !matchDoc) {
    throw new AppError('Exchange record not found.', 404, 'NOT_FOUND');
  }

  if (record.completionStatus === 'DISPUTED' || record.fraudFreezeReport) {
    throw new AppError('This exchange is already frozen for fraud review.', 409, 'ALREADY_FROZEN');
  }

  let evidencePhotoHash: string | undefined;
  if (payload.evidencePhotoDataUrl) {
    const parsed = parseProofImageDataUrl(payload.evidencePhotoDataUrl);
    evidencePhotoHash = parsed.imageHash;
  }

  const shortfallAmount =
    payload.receivedAmount !== undefined
      ? Math.max(0, record.agreedAmount - payload.receivedAmount)
      : undefined;

  const counterpartyId = record.participants.find((p) => p.toString() !== userId.toString());
  const counterpartyUser = counterpartyId ? await User.findById(counterpartyId) : null;

  const counterpartyUtr =
    payload.utrProvided ||
    record.participantConfirmations.find(
      (c) => counterpartyId && c.userId.toString() === counterpartyId.toString()
    )?.upiReference;

  const faceCaptured = Boolean(
    counterpartyId &&
      record.faceChecks?.some((fc) => fc.subjectUserId.toString() === counterpartyId.toString())
  );

  // Immediately lock exchange so completion is impossible
  record.completionStatus = 'DISPUTED';
  record.disputeStatus = 'OPEN';
  record.disputeReason = `${payload.reasonCode}: ${payload.description}`;
  record.disputeReportedBy = userId;

  const escalated = await createFraudComplaintFromRoomFreeze({
    reporter: req.user!,
    accusedUser: counterpartyUser,
    matchId: record.matchId,
    exchangeRecordId: record._id,
    exchangeCode: record.exchangeCode,
    agreedAmount: record.agreedAmount,
    meetupArea: matchDoc.meetupPoint?.label,
    meetupCoords: matchDoc.meetupPoint?.coordinates as [number, number] | undefined,
    reasonCode: payload.reasonCode,
    receivedAmount: payload.receivedAmount,
    shortfallAmount,
    description: payload.description,
    utrCounterProof: counterpartyUtr,
    faceCheckCaptured: faceCaptured,
    proofPhotosCapturedCount: (record.exchangeProofs || []).length,
    fraudEvidenceCaptured: Boolean(evidencePhotoHash),
  });

  record.fraudFreezeReport = {
    reportedByUserId: userId,
    accusedUserId: counterpartyId,
    reasonCode: payload.reasonCode,
    receivedAmount: payload.receivedAmount,
    shortfallAmount,
    description: payload.description,
    evidencePhotoUrl: payload.evidencePhotoDataUrl,
    evidencePhotoHash,
    aiEvidenceSummary:
      shortfallAmount !== undefined
        ? `Reported shortfall INR ${shortfallAmount.toLocaleString('en-IN')} out of INR ${record.agreedAmount.toLocaleString('en-IN')}.`
        : `Reported ${payload.reasonCode}.`,
    complaintId: escalated.complaint._id,
    complaintCode: escalated.complaint.complaintCode,
    frozenAt: new Date(),
  };
  await record.save();

  await Match.updateOne({ _id: record.matchId }, { $set: { status: 'DISPUTED' } });
  await ExchangeRequest.updateMany(
    { _id: { $in: matchDoc.requestIds }, status: 'MATCHED' },
    { $set: { status: 'CANCELLED' } }
  );

  if (counterpartyId) {
    // Permanently block accused peer for the victim so they can never see/match again
    await User.updateOne({ _id: userId }, { $addToSet: { blockedUsers: counterpartyId } });

    await Report.create({
      reporterId: userId,
      reportedUserId: counterpartyId,
      matchId: record.matchId,
      reason:
        payload.reasonCode === 'COUNTERFEIT_NOTES'
          ? 'COUNTERFEIT_CONCERN'
          : payload.reasonCode === 'PARTIAL_CASH' || payload.reasonCode === 'PARTIAL_UPI'
            ? 'AMOUNT_MISMATCH'
            : payload.reasonCode === 'NO_SHOW_OR_FLED'
              ? 'NO_SHOW'
              : 'SUSPICIOUS_BEHAVIOR',
      description: payload.description,
      status: 'OPEN',
    });

    await applySuspiciousFlagAndAutoSuspend({
      targetUserId: counterpartyId,
      actorId: userId,
      auditAction: `IN_ROOM_FRAUD_FREEZE_${payload.reasonCode}`,
      targetType: 'ExchangeRecord',
      targetId: record._id.toString(),
      metadata: {
        reasonCode: payload.reasonCode,
        receivedAmount: payload.receivedAmount,
        shortfallAmount,
        complaintCode: escalated.complaint.complaintCode,
      },
      ipAddress: req.ip,
      incrementDisputedCount: true,
    });

    emitToUser(counterpartyId.toString(), 'exchange:disputed', {
      matchId,
      exchangeCode: record.exchangeCode,
      complaintCode: escalated.complaint.complaintCode,
    });

    await createAndDispatchNotification({
      userId: counterpartyId,
      type: 'DISPUTE_OPENED',
      title: `Exchange Frozen (${escalated.complaint.complaintCode})`,
      body: `Exchange ${record.exchangeCode} was frozen due to a fraud report (${payload.reasonCode}).`,
      data: { matchId },
    });
  }

  emitToMatchRoom(matchId, 'exchange:completion_updated', {
    matchId,
    completionStatus: 'DISPUTED',
    reason: payload.reasonCode,
    complaintCode: escalated.complaint.complaintCode,
  });

  await Message.create({
    matchId: record.matchId,
    senderId: userId,
    messageType: 'SYSTEM',
    message: `FRAUD FREEZE (${escalated.complaint.complaintCode}): ${payload.reasonCode}. Exchange locked & counterparty blocked.`,
    readBy: [],
  });

  await recordAuditLog({
    actorId: userId,
    action: 'EXCHANGE_FRAUD_FROZEN',
    targetType: 'ExchangeRecord',
    targetId: record._id.toString(),
    metadata: {
      reasonCode: payload.reasonCode,
      complaintCode: escalated.complaint.complaintCode,
      shortfallAmount,
    },
    ipAddress: req.ip,
  });

  res.status(201).json({
    success: true,
    data: {
      exchangeRecord: record,
      blockedPeer: Boolean(counterpartyId),
      complaint: {
        id: escalated.complaint._id.toString(),
        complaintCode: escalated.complaint.complaintCode,
        pdfUrl: escalated.pdfUrl,
        cyberPortalUrl: escalated.cyberPortalUrl,
        helpline: escalated.helpline,
      },
      message: `Exchange frozen, ${counterpartyUser?.name || 'peer'} blocked, and Cyber-Cell Dossier ${escalated.complaint.complaintCode} generated.`,
    },
  });
}
