import { Request, Response } from 'express';
import { Types } from 'mongoose';
import { z } from 'zod';
import { env } from '../config/env.js';
import { AuditLog } from '../models/AuditLog.js';
import { BlacklistEntry } from '../models/BlacklistEntry.js';
import { ExchangeRecord } from '../models/ExchangeRecord.js';
import { ExchangeRequest } from '../models/ExchangeRequest.js';
import { Match } from '../models/Match.js';
import { Report } from '../models/Report.js';
import { SystemSetting } from '../models/SystemSetting.js';
import { User } from '../models/User.js';
import { FraudComplaint } from '../models/FraudComplaint.js';
import { VerificationSubmission } from '../models/VerificationSubmission.js';
import { recordAuditLog } from '../services/auditService.js';
import { blacklistUserAccount } from '../services/faceVerificationService.js';
import { adjudicateFraudComplaintByAdmin } from '../services/fraudComplaintService.js';
import { createAndDispatchNotification } from '../services/notificationService.js';
import { AppError } from '../utils/AppError.js';
import { safeDecryptSensitiveText } from '../utils/encryption.js';

export const updateUserStatusSchema = z.object({
  accountStatus: z.enum(['ACTIVE', 'SUSPENDED', 'BANNED']),
  reason: z.string().trim().min(3).max(300).optional(),
});

export const reviewVerificationSchema = z.object({
  status: z.enum(['APPROVED', 'REJECTED']),
  reviewerNotes: z.string().trim().max(500).optional(),
});

export const updateReportSchema = z.object({
  status: z.enum(['OPEN', 'INVESTIGATING', 'RESOLVED', 'DISMISSED']),
  adminNotes: z.string().trim().max(1000).optional(),
});

export const resolveDisputeSchema = z.object({
  disputeStatus: z.enum(['UNDER_REVIEW', 'RESOLVED']),
  adminResolutionNotes: z.string().trim().min(5).max(1000),
});

export const updateSettingSchema = z.object({
  key: z.string().trim().min(2).max(80),
  value: z.unknown(),
  description: z.string().trim().max(300).optional(),
});

export async function getAdminOverview(_req: Request, res: Response): Promise<void> {
  const [
    registeredUsers,
    activeUsers,
    activeExchangeRequests,
    activeMatches,
    completedExchanges,
    cancelledRequests,
    reportedDisputes,
    openReports,
    pendingVerifications,
    recentAuditLogs,
  ] = await Promise.all([
    User.countDocuments({}),
    User.countDocuments({ accountStatus: 'ACTIVE', isAvailable: true }),
    ExchangeRequest.countDocuments({ status: 'SEARCHING', expiresAt: { $gt: new Date() } }),
    Match.countDocuments({ status: { $in: ['PENDING', 'ACCEPTED'] } }),
    ExchangeRecord.countDocuments({ completionStatus: 'COMPLETED' }),
    ExchangeRequest.countDocuments({ status: 'CANCELLED' }),
    ExchangeRecord.countDocuments({ completionStatus: 'DISPUTED' }),
    Report.countDocuments({ status: { $in: ['OPEN', 'INVESTIGATING'] } }),
    VerificationSubmission.countDocuments({ status: 'PENDING', type: { $in: ['IDENTITY_KYC', 'FULL_KYC'] } }),
    AuditLog.find({}).sort({ timestamp: -1 }).limit(12).populate('actorId', 'name email role'),
  ]);

  res.json({
    success: true,
    data: {
      metrics: {
        registeredUsers,
        activeUsers,
        activeExchangeRequests,
        activeMatches,
        completedExchanges,
        cancelledRequests,
        reportedDisputes,
        openReports,
        pendingVerifications,
      },
      recentAuditLogs,
    },
  });
}

export async function listUsers(req: Request, res: Response): Promise<void> {
  const search = (req.query.search as string | undefined)?.trim();
  const status = req.query.status as string | undefined;
  const page = Math.max(1, Number(req.query.page) || 1);
  const limit = Math.min(50, Math.max(1, Number(req.query.limit) || 20));
  const skip = (page - 1) * limit;

  const query: Record<string, unknown> = {};
  if (status) query.accountStatus = status;
  if (search) {
    query.$or = [
      { name: { $regex: search, $options: 'i' } },
      { email: { $regex: search, $options: 'i' } },
      { phone: { $regex: search, $options: 'i' } },
    ];
  }

  const [users, total] = await Promise.all([
    User.find(query).sort({ createdAt: -1 }).skip(skip).limit(limit),
    User.countDocuments(query),
  ]);

  res.json({
    success: true,
    data: {
      users: users.map((u) => u.toOwnProfile()),
      pagination: { page, limit, total, pages: Math.ceil(total / limit) },
    },
  });
}

export async function updateUserAccountStatus(req: Request, res: Response): Promise<void> {
  const userId = String(req.params.userId);
  if (!Types.ObjectId.isValid(userId)) {
    throw new AppError('Invalid user ID.', 400, 'INVALID_ID');
  }
  const { accountStatus, reason } = req.body as z.infer<typeof updateUserStatusSchema>;

  if (userId === req.user!._id.toString()) {
    throw new AppError('You cannot suspend or ban your own admin account.', 400, 'INVALID_ACTION');
  }

  const target = await User.findByIdAndUpdate(
    userId,
    {
      $set: {
        accountStatus,
        ...(accountStatus !== 'ACTIVE' ? { isAvailable: false } : {}),
      },
    },
    { new: true }
  );

  if (!target) {
    throw new AppError('User not found.', 404, 'USER_NOT_FOUND');
  }

  if (accountStatus === 'SUSPENDED' || accountStatus === 'BANNED') {
    await blacklistUserAccount({
      userId: target._id,
      reason: reason || `Admin marked account as ${accountStatus}`,
    });
  } else if (accountStatus === 'ACTIVE') {
    await BlacklistEntry.updateMany(
      { sourceUserId: target._id, active: true },
      { $set: { active: false } }
    );
  }

  await recordAuditLog({
    actorId: req.user!._id,
    action: `ADMIN_USER_${accountStatus}`,
    targetType: 'User',
    targetId: userId,
    metadata: { reason },
    ipAddress: req.ip,
  });

  res.json({
    success: true,
    data: { user: target.toOwnProfile() },
  });
}

export async function listVerificationSubmissions(req: Request, res: Response): Promise<void> {
  const status = req.query.status as string | undefined;
  const query: Record<string, unknown> = { type: { $in: ['IDENTITY_KYC', 'FULL_KYC'] } };
  if (status) query.status = status;

  const docs = await VerificationSubmission.find(query)
    .select('+encryptedKycSnapshot')
    .sort({ createdAt: -1 })
    .limit(50)
    .populate('userId', 'name email phone boundUpiId verifiedLegalName verificationStatus accountStatus');

  const seenUserIds = new Set<string>();
  const uniqueDocs = docs.filter((doc) => {
    const pop = doc.userId as { _id?: Types.ObjectId } | Types.ObjectId | undefined;
    const uid = (pop && typeof pop === 'object' && '_id' in pop ? pop._id : doc.userId)?.toString();
    if (!uid) return true;
    if (seenUserIds.has(uid)) return false;
    seenUserIds.add(uid);
    return true;
  });

  const submissions = uniqueDocs.map((doc) => {
    const obj = doc.toObject();
    const snap = obj.encryptedKycSnapshot;
    const populatedUser = obj.userId as { name?: string } | undefined;
    const kycSummary = snap
      ? {
          legalName:
            safeDecryptSensitiveText(snap.legalNameEnc, populatedUser?.name || '') ||
            populatedUser?.name ||
            '',
          maskedAadhaar: safeDecryptSensitiveText(snap.maskedAadhaarEnc, 'Protected (Legacy Key)'),
          maskedPan: safeDecryptSensitiveText(snap.maskedPanEnc, 'Protected (Legacy Key)'),
          kycProvider: snap.kycProvider || '',
          hasDocumentAsset: Boolean(snap.documentAssetKeyEnc),
          hasPanAsset: Boolean(snap.panAssetKeyEnc),
          hasSelfieAsset: Boolean(snap.selfieAssetKeyEnc),
          consentAcceptedAt: snap.consentAcceptedAt,
        }
      : undefined;
    delete obj.encryptedKycSnapshot;
    return {
      ...obj,
      kycSummary,
    };
  });

  res.json({ success: true, data: { submissions } });
}

export async function reviewVerificationSubmission(req: Request, res: Response): Promise<void> {
  const submissionId = String(req.params.submissionId);
  if (!Types.ObjectId.isValid(submissionId)) {
    throw new AppError('Invalid submission ID.', 400, 'INVALID_ID');
  }

  const { status, reviewerNotes } = req.body as z.infer<typeof reviewVerificationSchema>;
  const allowedPreviousStatuses =
    status === 'REJECTED' ? ['PENDING', 'APPROVED'] : ['PENDING', 'REJECTED'];

  const submission = await VerificationSubmission.findOneAndUpdate(
    { _id: submissionId, status: { $in: allowedPreviousStatuses } },
    {
      $set: {
        status,
        reviewerId: req.user!._id,
        reviewerNotes,
      },
    },
    { new: true }
  );
  if (!submission) {
    const existing = await VerificationSubmission.exists({ _id: submissionId });
    if (existing) {
      throw new AppError(
        'This verification submission has already been reviewed.',
        409,
        'ALREADY_REVIEWED'
      );
    }
    throw new AppError('Verification submission not found.', 404, 'NOT_FOUND');
  }

  if (status === 'APPROVED') {
    await VerificationSubmission.updateMany(
      {
        _id: { $ne: submission._id },
        userId: submission.userId,
        type: submission.type,
        status: 'PENDING',
      },
      {
        $set: {
          status: 'APPROVED',
          reviewerId: req.user!._id,
          reviewerNotes: 'Superseded by approved verification.',
        },
      }
    );
  }

  const user = await User.findById(submission.userId);
  if (user) {
    user.verificationStatus.identityVerified = status === 'APPROVED';
    if (submission.type === 'FULL_KYC') {
      user.verificationStatus.liveSelfieVerified = status === 'APPROVED';
    }
    user.verificationStatus.level =
      user.verificationStatus.identityVerified && user.verificationStatus.phoneVerified
        ? 'VERIFIED'
        : user.verificationStatus.phoneVerified || user.verificationStatus.emailVerified
          ? 'BASIC'
          : 'UNVERIFIED';
    await user.save();

    await createAndDispatchNotification({
      userId: user._id,
      type: 'VERIFICATION_UPDATE',
      title: `Identity verification ${status.toLowerCase()}`,
      body:
        status === 'APPROVED'
          ? 'Your identity verification was approved.'
          : `Your identity verification was not approved${reviewerNotes ? `: ${reviewerNotes}` : '.'}`,
      data: { submissionId },
    });
  }

  await recordAuditLog({
    actorId: req.user!._id,
    action: `ADMIN_KYC_${status}`,
    targetType: 'VerificationSubmission',
    targetId: submissionId,
    metadata: { reviewerNotes },
    ipAddress: req.ip,
  });

  res.json({ success: true, data: { submission } });
}

export async function listAllRequests(req: Request, res: Response): Promise<void> {
  const status = req.query.status as string | undefined;
  const direction = req.query.direction as string | undefined;
  const query: Record<string, unknown> = {};
  if (status) query.status = status;
  if (direction) query.direction = direction;

  const requests = await ExchangeRequest.find(query)
    .sort({ createdAt: -1 })
    .limit(60)
    .select('-location')
    .populate('userId', 'name email accountStatus reputation');

  res.json({ success: true, data: { requests } });
}

export async function listAllMatches(req: Request, res: Response): Promise<void> {
  const status = req.query.status as string | undefined;
  const query: Record<string, unknown> = {};
  if (status) query.status = status;

  const matches = await Match.find(query)
    .sort({ createdAt: -1 })
    .limit(60)
    .populate('requesterId', 'name email')
    .populate('receiverId', 'name email');

  res.json({ success: true, data: { matches } });
}

export async function listReports(req: Request, res: Response): Promise<void> {
  const status = req.query.status as string | undefined;
  const query: Record<string, unknown> = {};
  if (status) query.status = status;

  const reports = await Report.find(query)
    .sort({ createdAt: -1 })
    .limit(60)
    .populate('reporterId', 'name email')
    .populate('reportedUserId', 'name email accountStatus suspiciousFlagsCount');

  res.json({ success: true, data: { reports } });
}

export async function updateReportStatus(req: Request, res: Response): Promise<void> {
  const reportId = String(req.params.reportId);
  if (!Types.ObjectId.isValid(reportId)) {
    throw new AppError('Invalid report ID.', 400, 'INVALID_ID');
  }
  const { status, adminNotes } = req.body as z.infer<typeof updateReportSchema>;

  const report = await Report.findByIdAndUpdate(
    reportId,
    { $set: { status, adminNotes, resolvedBy: req.user!._id } },
    { new: true }
  );

  if (!report) {
    throw new AppError('Report not found.', 404, 'NOT_FOUND');
  }

  await recordAuditLog({
    actorId: req.user!._id,
    action: 'ADMIN_REPORT_UPDATED',
    targetType: 'Report',
    targetId: reportId,
    metadata: { status, adminNotes },
    ipAddress: req.ip,
  });

  res.json({ success: true, data: { report } });
}

export async function listDisputes(_req: Request, res: Response): Promise<void> {
  const disputes = await ExchangeRecord.find({
    $or: [{ completionStatus: 'DISPUTED' }, { disputeStatus: { $ne: 'NONE' } }],
  })
    .sort({ updatedAt: -1 })
    .limit(50)
    .populate('participants', 'name email accountStatus');

  res.json({ success: true, data: { disputes } });
}

export async function resolveDispute(req: Request, res: Response): Promise<void> {
  const exchangeId = String(req.params.exchangeId);
  if (!Types.ObjectId.isValid(exchangeId)) {
    throw new AppError('Invalid exchange ID.', 400, 'INVALID_ID');
  }
  const { disputeStatus, adminResolutionNotes } = req.body as z.infer<
    typeof resolveDisputeSchema
  >;

  const record = await ExchangeRecord.findByIdAndUpdate(
    exchangeId,
    { $set: { disputeStatus, adminResolutionNotes } },
    { new: true }
  );

  if (!record) {
    throw new AppError('Exchange record not found.', 404, 'NOT_FOUND');
  }

  if (disputeStatus === 'RESOLVED') {
    await Match.updateOne(
      { _id: record.matchId, status: 'DISPUTED' },
      { $set: { status: 'CANCELLED' } }
    );
  }

  await recordAuditLog({
    actorId: req.user!._id,
    action: 'ADMIN_DISPUTE_UPDATED',
    targetType: 'ExchangeRecord',
    targetId: exchangeId,
    metadata: { disputeStatus, adminResolutionNotes },
    ipAddress: req.ip,
  });

  res.json({ success: true, data: { exchangeRecord: record } });
}

export async function getSuspiciousActivity(_req: Request, res: Response): Promise<void> {
  const flaggedUsers = await User.find({
    $or: [
      { suspiciousFlagsCount: { $gt: 0 } },
      { 'reputation.cancelledExchanges': { $gte: 3 } },
      { 'reputation.disputedExchanges': { $gte: 1 } },
    ],
  })
    .sort({ suspiciousFlagsCount: -1, 'reputation.cancelledExchanges': -1 })
    .limit(30);

  const recentSecurityLogs = await AuditLog.find({
    action: {
      $in: [
        'LOGIN_FAILED',
        'USER_REPORTED',
        'EXCHANGE_DISPUTED',
        'ADMIN_USER_SUSPENDED',
        'ADMIN_USER_BANNED',
      ],
    },
  })
    .sort({ timestamp: -1 })
    .limit(40)
    .populate('actorId', 'name email');

  res.json({
    success: true,
    data: {
      flaggedUsers: flaggedUsers.map((u) => u.toOwnProfile()),
      recentSecurityLogs,
    },
  });
}

export async function getAdminAnalytics(_req: Request, res: Response): Promise<void> {
  const [
    requestsByDirection,
    matchStatusCounts,
    amountRanges,
    areaDemand,
    avgMatchTimeAgg,
    repeatUsersAgg,
    totalUsers,
  ] = await Promise.all([
    ExchangeRequest.aggregate([
      { $group: { _id: '$direction', count: { $sum: 1 }, totalAmount: { $sum: '$amount' } } },
    ]),
    Match.aggregate([{ $group: { _id: '$status', count: { $sum: 1 } } }]),
    ExchangeRequest.aggregate([
      {
        $bucket: {
          groupBy: '$amount',
          boundaries: [0, 500, 1000, 2500, 5000, 10000, 100000],
          default: '50000+',
          output: { count: { $sum: 1 } },
        },
      },
    ]),
    ExchangeRequest.aggregate([
      { $group: { _id: '$areaLabel', count: { $sum: 1 } } },
      { $sort: { count: -1 } },
      { $limit: 8 },
    ]),
    Match.aggregate([
      { $match: { acceptedAt: { $exists: true } } },
      {
        $project: {
          secondsToAccept: {
            $divide: [{ $subtract: ['$acceptedAt', '$createdAt'] }, 1000],
          },
        },
      },
      { $group: { _id: null, avgSeconds: { $avg: '$secondsToAccept' } } },
    ]),
    User.countDocuments({ 'reputation.completedExchanges': { $gte: 2 } }),
    User.countDocuments({}),
  ]);

  const totalMatches = matchStatusCounts.reduce((acc, m) => acc + m.count, 0);
  const successfulMatches = matchStatusCounts
    .filter((m) => ['ACCEPTED', 'COMPLETED'].includes(m._id))
    .reduce((acc, m) => acc + m.count, 0);

  res.json({
    success: true,
    data: {
      requestsByDirection,
      matchStatusCounts,
      matchSuccessRate:
        totalMatches > 0 ? Math.round((successfulMatches / totalMatches) * 1000) / 10 : 0,
      amountRanges,
      areaDemand,
      avgMatchingTimeSeconds:
        avgMatchTimeAgg[0]?.avgSeconds !== undefined
          ? Math.round(avgMatchTimeAgg[0].avgSeconds)
          : 0,
      repeatUserRetentionPercent:
        totalUsers > 0 ? Math.round((repeatUsersAgg / totalUsers) * 1000) / 10 : 0,
    },
  });
}

export async function getSystemSettings(_req: Request, res: Response): Promise<void> {
  const settings = await SystemSetting.find({}).sort({ key: 1 });
  res.json({
    success: true,
    data: {
      settings,
      defaults: {
        minExchangeAmount: env.MIN_EXCHANGE_AMOUNT,
        maxExchangeAmount: env.MAX_EXCHANGE_AMOUNT,
        defaultSearchRadiusKm: env.DEFAULT_SEARCH_RADIUS_KM,
        maxSearchRadiusKm: env.MAX_SEARCH_RADIUS_KM,
        defaultRequestExpiryMinutes: env.DEFAULT_REQUEST_EXPIRY_MINUTES,
        matchInvitationExpiryMinutes: env.MATCH_INVITATION_EXPIRY_MINUTES,
      },
    },
  });
}

export async function updateSystemSetting(req: Request, res: Response): Promise<void> {
  const { key, value, description } = req.body as z.infer<typeof updateSettingSchema>;

  const setting = await SystemSetting.findOneAndUpdate(
    { key },
    { $set: { value, description, updatedBy: req.user!._id } },
    { upsert: true, new: true }
  );

  await recordAuditLog({
    actorId: req.user!._id,
    action: 'ADMIN_SETTING_UPDATED',
    targetType: 'SystemSetting',
    targetId: key,
    metadata: { value },
    ipAddress: req.ip,
  });

  res.json({ success: true, data: { setting } });
}

export const resolveFraudComplaintSchema = z.object({
  decision: z.enum(['CONFIRM_SCAM_BAN', 'FALSE_CLAIM_REJECTED']),
  adminNotes: z.string().trim().min(3).max(500).optional(),
});

export async function listFraudComplaints(req: Request, res: Response): Promise<void> {
  const rawSearch = (req.query.search as string | undefined)?.trim();
  const query: Record<string, unknown> = {};
  if (rawSearch) {
    const regex = { $regex: rawSearch, $options: 'i' };
    query.$or = [
      { complaintCode: regex },
      { reasonCode: regex },
      { summary: regex },
      { 'evidenceSnapshot.reporterName': regex },
      { 'evidenceSnapshot.reporterPhone': regex },
      { 'evidenceSnapshot.reporterEmail': regex },
      { 'evidenceSnapshot.accusedName': regex },
      { 'evidenceSnapshot.accusedPhone': regex },
      { 'evidenceSnapshot.exchangeCode': regex },
    ];
  }

  const docs = await FraudComplaint.find(query).sort({ createdAt: -1 }).limit(100);
  const complaints = docs.map((c) => ({
    id: c._id.toString(),
    complaintCode: c.complaintCode,
    reasonCode: c.reasonCode || 'GENERAL_SCAM',
    description: c.summary,
    disputedAmount: c.disputedAmount,
    receivedAmount: c.receivedAmount,
    shortfallAmount: c.shortfallAmount,
    status: c.status,
    resolutionDecision: c.resolutionDecision,
    createdAt: c.createdAt,
    reporterName: c.evidenceSnapshot?.reporterName || 'FlipZo User',
    reporterPhone: c.evidenceSnapshot?.reporterPhone,
    reporterEmail: c.evidenceSnapshot?.reporterEmail,
    accusedName: c.evidenceSnapshot?.accusedName || 'Under Investigation',
    accusedPhone: c.evidenceSnapshot?.accusedPhone,
    accusedEmail: c.evidenceSnapshot?.accusedEmail,
    exchangeCode: c.evidenceSnapshot?.exchangeCode,
    meetupArea: c.evidenceSnapshot?.meetupArea,
    ownerEmailDelivered: c.ownerEmailDelivered,
    pdfUrl: `/api/ai/complaints/${c._id.toString()}/pdf`,
  }));

  res.json({ success: true, data: { complaints } });
}

export async function resolveFraudComplaintHandler(req: Request, res: Response): Promise<void> {
  const complaintId = String(req.params.complaintId || '');
  if (!Types.ObjectId.isValid(complaintId)) {
    throw new AppError('Invalid complaint ID.', 400, 'INVALID_ID');
  }
  const { decision, adminNotes } = req.body as z.infer<typeof resolveFraudComplaintSchema>;
  const result = await adjudicateFraudComplaintByAdmin({
    complaintId,
    decision,
    adminId: req.user!._id,
    adminNotes,
  });

  res.json({
    success: true,
    data: {
      complaint: result.complaint,
      accusedSuspended: result.accusedSuspended,
      falseReporterFlagged: result.falseReporterFlagged,
      message:
        decision === 'CONFIRM_SCAM_BAN'
          ? 'Confirmed scam: accused account suspended and blacklisted.'
          : 'False claim rejected: honest peer cleared and dishonest complainant flagged.',
    },
  });
}
