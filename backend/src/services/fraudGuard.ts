import { Types } from 'mongoose';
import { env } from '../config/env.js';
import { ExchangeRecord } from '../models/ExchangeRecord.js';
import { ExchangeRequest } from '../models/ExchangeRequest.js';
import { Session } from '../models/Session.js';
import { IUser, User, VerificationLevel } from '../models/User.js';
import { emitToUser } from '../socket/index.js';
import { AppError } from '../utils/AppError.js';
import { isStrictKycGateActive } from './adapters.js';
import { recordAuditLog } from './auditService.js';
import { blacklistUserAccount } from './faceVerificationService.js';
import { createAndDispatchNotification } from './notificationService.js';

export const SUSPICIOUS_AUTO_SUSPEND_THRESHOLD = 3;

const TRUST_TIER_LIMITS: Record<VerificationLevel, number> = {
  UNVERIFIED: 5000,
  BASIC: 15000,
  VERIFIED: env.MAX_EXCHANGE_AMOUNT,
};

const DAILY_REQUEST_LIMITS: Record<VerificationLevel, number> = {
  UNVERIFIED: 8,
  BASIC: 12,
  VERIFIED: 25,
};

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function getVerificationLevel(user: Pick<IUser, 'verificationStatus'>): VerificationLevel {
  return user.verificationStatus?.level || 'UNVERIFIED';
}

export function getTierMaxAmount(user: Pick<IUser, 'verificationStatus'>): number {
  const level = getVerificationLevel(user);
  return TRUST_TIER_LIMITS[level] ?? TRUST_TIER_LIMITS.UNVERIFIED;
}

/**
 * Ensures the user has an active, unflagged account and no unresolved disputes.
 */
export async function assertUsersNotBlocked(
  userIdA: Types.ObjectId | string,
  userIdB: Types.ObjectId | string
): Promise<void> {
  const blocked = await User.exists({
    $or: [
      { _id: userIdA, blockedUsers: new Types.ObjectId(userIdB.toString()) },
      { _id: userIdB, blockedUsers: new Types.ObjectId(userIdA.toString()) },
    ],
  });
  if (blocked) {
    throw new AppError(
      'This exchange and communication have been blocked because one participant blocked the other. Do not transfer cash or UPI.',
      403,
      'USER_BLOCKED'
    );
  }
}

export async function assertAccountAndDisputeClear(user: IUser): Promise<void> {
  if (user.accountStatus !== 'ACTIVE') {
    throw new AppError(
      'Your FlipZo account is currently restricted and cannot perform exchanges.',
      403,
      'ACCOUNT_RESTRICTED'
    );
  }

  if (user.suspiciousFlagsCount >= SUSPICIOUS_AUTO_SUSPEND_THRESHOLD) {
    throw new AppError(
      'Safety hold active on your account due to multiple fraud/safety flags. Contact FlipZo Support.',
      403,
      'SAFETY_HOLD_ACTIVE'
    );
  }

  const openDispute = await ExchangeRecord.exists({
    participants: user._id,
    disputeStatus: { $in: ['OPEN', 'UNDER_REVIEW'] },
  });

  if (openDispute) {
    throw new AppError(
      'You have an open exchange dispute under review. Resolve it before starting a new exchange.',
      403,
      'OPEN_DISPUTE_HOLD'
    );
  }
}

/**
 * Enforces trust-tier maximum exchange amount based on verification level.
 */
export function assertTierAmountAllowed(user: IUser, amount: number): void {
  const level = getVerificationLevel(user);
  const maxAllowed = getTierMaxAmount(user);
  if (amount > maxAllowed) {
    throw new AppError(
      `Your verification tier (${level}) supports up to ₹${maxAllowed.toLocaleString('en-IN')} per exchange. Complete verification in Profile to unlock higher limits.`,
      403,
      'TRUST_TIER_LIMIT_EXCEEDED'
    );
  }
}

/**
 * Blocks entry into matchmaking/exchanges until Mobile OTP, Gmail OTP,
 * masked Aadhaar + PAN, and live selfie KYC are completed (when strict gate is enabled).
 */
export function assertStrictKycComplete(user: IUser): void {
  if (!isStrictKycGateActive()) return;
  if (user.role === 'ADMIN' || user.role === 'SUPPORT') return;

  const status = user.verificationStatus;
  if (!status?.phoneVerified || !status?.emailVerified || !status?.identityVerified) {
    throw new AppError(
      'Complete Mobile OTP, Gmail OTP, Aadhaar/PAN & Live Selfie KYC in Verification Center before using FlipZo.',
      403,
      'KYC_GATE_INCOMPLETE'
    );
  }
}

/**
 * Full pre-flight guard before creating a new exchange request:
 * account status, safety flags, open-dispute freeze, strict KYC gate, trust-tier cap, and 24h velocity limit.
 */
export async function assertUserCanTransact(user: IUser, amount: number): Promise<void> {
  assertStrictKycComplete(user);
  await assertAccountAndDisputeClear(user);
  assertTierAmountAllowed(user, amount);

  const level = getVerificationLevel(user);
  const dailyLimit = DAILY_REQUEST_LIMITS[level] ?? DAILY_REQUEST_LIMITS.UNVERIFIED;
  const windowStart = new Date(Date.now() - 24 * 60 * 60 * 1000);

  const recentCount = await ExchangeRequest.countDocuments({
    userId: user._id,
    createdAt: { $gte: windowStart },
  });

  if (recentCount >= dailyLimit) {
    throw new AppError(
      `Daily limit of ${dailyLimit} exchange requests reached for ${level} accounts. Try again later or upgrade verification.`,
      429,
      'DAILY_VELOCITY_LIMIT_EXCEEDED'
    );
  }
}

/**
 * Pre-flight guard before locking two peers into a match.
 */
export async function assertUsersCanMatch(
  requester: IUser,
  receiver: IUser,
  amount: number
): Promise<void> {
  assertStrictKycComplete(requester);
  assertStrictKycComplete(receiver);
  await Promise.all([
    assertAccountAndDisputeClear(requester),
    assertAccountAndDisputeClear(receiver),
  ]);
  assertTierAmountAllowed(requester, amount);
  assertTierAmountAllowed(receiver, amount);
}

/**
 * Rejects duplicate/replayed UPI Reference (UTR) IDs already submitted on another exchange.
 * Logs attempts and increments the submitter's suspicious flag counter.
 */
export async function assertUniqueUpiReference(params: {
  upiReference: string;
  currentRecordId: Types.ObjectId;
  actorId: Types.ObjectId;
  ipAddress?: string;
}): Promise<string> {
  const normalized = params.upiReference.trim().toUpperCase();

  const duplicate = await ExchangeRecord.findOne({
    _id: { $ne: params.currentRecordId },
    'participantConfirmations.upiReference': {
      $regex: new RegExp(`^${escapeRegex(normalized)}$`, 'i'),
    },
  })
    .select('_id exchangeCode')
    .lean();

  if (duplicate) {
    await applySuspiciousFlagAndAutoSuspend({
      targetUserId: params.actorId,
      actorId: params.actorId,
      auditAction: 'DUPLICATE_UTR_ATTEMPT',
      targetType: 'ExchangeRecord',
      targetId: params.currentRecordId.toString(),
      metadata: {
        upiReference: normalized,
        conflictingRecordId: duplicate._id.toString(),
        conflictingExchangeCode: duplicate.exchangeCode,
      },
      ipAddress: params.ipAddress,
    });

    throw new AppError(
      'This UPI Reference / UTR ID has already been used in another FlipZo exchange. Submitting duplicate UTRs is blocked and flagged.',
      409,
      'DUPLICATE_UTR_DETECTED'
    );
  }

  return normalized;
}

/**
 * Atomically increments a user's suspicious flag count, writes the triggering audit log,
 * and auto-suspends the account once the fraud threshold is reached.
 */
export async function applySuspiciousFlagAndAutoSuspend(params: {
  targetUserId: Types.ObjectId;
  actorId: Types.ObjectId;
  auditAction: string;
  targetType: 'User' | 'Report' | 'ExchangeRecord' | 'Match';
  targetId: string;
  metadata?: Record<string, unknown>;
  ipAddress?: string;
  incrementDisputedCount?: boolean;
}): Promise<{ suspiciousFlagsCount: number; autoSuspended: boolean }> {
  const incFields: Record<string, number> = { suspiciousFlagsCount: 1 };
  if (params.incrementDisputedCount) {
    incFields['reputation.disputedExchanges'] = 1;
  }

  const updated = await User.findByIdAndUpdate(
    params.targetUserId,
    { $inc: incFields },
    { new: true }
  );

  await recordAuditLog({
    actorId: params.actorId,
    action: params.auditAction,
    targetType: params.targetType,
    targetId: params.targetId,
    metadata: params.metadata,
    ipAddress: params.ipAddress,
  });

  if (
    !updated ||
    updated.role !== 'USER' ||
    updated.accountStatus !== 'ACTIVE' ||
    updated.suspiciousFlagsCount < SUSPICIOUS_AUTO_SUSPEND_THRESHOLD
  ) {
    return {
      suspiciousFlagsCount: updated?.suspiciousFlagsCount ?? 0,
      autoSuspended: false,
    };
  }

  updated.accountStatus = 'SUSPENDED';
  updated.isAvailable = false;
  await updated.save();

  await Promise.all([
    ExchangeRequest.updateMany(
      { userId: updated._id, status: 'SEARCHING' },
      { $set: { status: 'CANCELLED' } }
    ),
    Session.deleteMany({ userId: updated._id }),
    blacklistUserAccount({
      userId: updated._id,
      reason: `Auto-suspended after reaching ${updated.suspiciousFlagsCount} safety/fraud flags`,
    }),
  ]);

  emitToUser(updated._id.toString(), 'account:suspended', {
    reason: 'SUSPICIOUS_FLAG_THRESHOLD',
    suspiciousFlagsCount: updated.suspiciousFlagsCount,
  });

  await createAndDispatchNotification({
    userId: updated._id,
    type: 'SAFETY_UPDATE',
    title: 'FlipZo Safety Hold Activated',
    body: 'Your account has been automatically suspended after reaching multiple fraud/safety flags. Contact FlipZo Support for review.',
    data: { suspiciousFlagsCount: updated.suspiciousFlagsCount },
  });

  await recordAuditLog({
    actorId: params.actorId,
    action: 'AUTO_SUSPENDED_FRAUD_THRESHOLD',
    targetType: 'User',
    targetId: updated._id.toString(),
    metadata: {
      suspiciousFlagsCount: updated.suspiciousFlagsCount,
      triggerAction: params.auditAction,
    },
    ipAddress: params.ipAddress,
  });

  return {
    suspiciousFlagsCount: updated.suspiciousFlagsCount,
    autoSuspended: true,
  };
}
