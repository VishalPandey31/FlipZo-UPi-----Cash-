import { Request, Response } from 'express';
import { Types } from 'mongoose';
import { z } from 'zod';
import { Report } from '../models/Report.js';
import { User } from '../models/User.js';
import { applySuspiciousFlagAndAutoSuspend } from '../services/fraudGuard.js';
import { AppError } from '../utils/AppError.js';

export const createReportSchema = z.object({
  reportedUserId: z.string().min(10),
  matchId: z.string().optional(),
  reason: z.enum([
    'NO_SHOW',
    'AMOUNT_MISMATCH',
    'SUSPICIOUS_BEHAVIOR',
    'HARASSMENT',
    'REQUESTED_SENSITIVE_INFO',
    'COUNTERFEIT_CONCERN',
    'PAYMENT_DISPUTE',
    'OTHER',
  ]),
  description: z.string().trim().min(10).max(1000),
});

export async function createReport(req: Request, res: Response): Promise<void> {
  const { reportedUserId, matchId, reason, description } = req.body as z.infer<
    typeof createReportSchema
  >;

  if (!Types.ObjectId.isValid(reportedUserId)) {
    throw new AppError('Invalid reported user ID.', 400, 'INVALID_ID');
  }
  if (reportedUserId === req.user!._id.toString()) {
    throw new AppError('You cannot report yourself.', 400, 'INVALID_ACTION');
  }

  const reported = await User.findById(reportedUserId);
  if (!reported) {
    throw new AppError('Reported user not found.', 404, 'USER_NOT_FOUND');
  }

  const report = await Report.create({
    reporterId: req.user!._id,
    reportedUserId: reported._id,
    matchId: matchId && Types.ObjectId.isValid(matchId) ? new Types.ObjectId(matchId) : undefined,
    reason,
    description,
    status: 'OPEN',
  });

  const { autoSuspended } = await applySuspiciousFlagAndAutoSuspend({
    targetUserId: reported._id,
    actorId: req.user!._id,
    auditAction: 'USER_REPORTED',
    targetType: 'Report',
    targetId: report._id.toString(),
    metadata: { reportedUserId, reason },
    ipAddress: req.ip,
  });

  res.status(201).json({
    success: true,
    data: {
      report,
      autoSuspended,
      message: 'Report submitted to our safety team.',
    },
  });
}

export async function getMyReports(req: Request, res: Response): Promise<void> {
  const reports = await Report.find({ reporterId: req.user!._id })
    .sort({ createdAt: -1 })
    .limit(30);
  res.json({ success: true, data: { reports } });
}
