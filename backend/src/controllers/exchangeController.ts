import { Request, Response } from 'express';
import { Types } from 'mongoose';
import { z } from 'zod';
import { ExchangeRecord } from '../models/ExchangeRecord.js';
import { ExchangeRequest } from '../models/ExchangeRequest.js';
import { Match } from '../models/Match.js';
import { Message } from '../models/Message.js';
import { Report } from '../models/Report.js';
import { IUser, User } from '../models/User.js';
import { recordAuditLog } from '../services/auditService.js';
import {
  applySuspiciousFlagAndAutoSuspend,
  assertUniqueUpiReference,
  assertUsersNotBlocked,
} from '../services/fraudGuard.js';
import { verifyAndSavePeerFaceCheck } from '../services/faceVerificationService.js';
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
});

export const verifyPeerFaceSchema = z.object({
  imageDataUrl: z.string().trim().min(30, 'Live camera face capture required'),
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

  const { statement, rating, upiReference, riskDisclaimerAccepted } = req.body as z.infer<
    typeof confirmCompletionSchema
  >;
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

  if (['COMPLETED', 'CANCELLED', 'DISPUTED'].includes(record.completionStatus)) {
    throw new AppError(
      `Exchange is already ${record.completionStatus.toLowerCase()}.`,
      409,
      'INVALID_STATE'
    );
  }

  const matchDoc = await Match.findById(record.matchId).select('+meetupOtpHash');
  if (matchDoc?.meetupOtpHash && !matchDoc.meetupOtpVerified) {
    throw new AppError(
      'Please verify the 4-digit Meetup OTP face-to-face before confirming exchange completion.',
      400,
      'MEETUP_OTP_REQUIRED'
    );
  }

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
  record.participantConfirmations[idx].confirmedAt = new Date();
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

  const { imageDataUrl } = req.body as z.infer<typeof verifyPeerFaceSchema>;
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
    ipAddress: req.ip,
  });

  res.status(result.status === 'BLACKLIST_MATCH' ? 403 : 200).json({
    success: result.status !== 'BLACKLIST_MATCH',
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
