import { Types } from 'mongoose';
import { env } from '../config/env.js';
import { ExchangeRecord } from '../models/ExchangeRecord.js';
import { ExchangeRequest } from '../models/ExchangeRequest.js';
import { Session } from '../models/Session.js';
import { IUser, User, VerificationLevel } from '../models/User.js';
import { emitToUser } from '../socket/index.js';
import { AppError } from '../utils/AppError.js';
import { haversineDistanceKm } from '../utils/security.js';
import { isStrictKycGateActive } from './adapters.js';
import { recordAuditLog } from './auditService.js';
import { blacklistUserAccount } from './faceVerificationService.js';
import { createAndDispatchNotification } from './notificationService.js';

export const SUSPICIOUS_AUTO_SUSPEND_THRESHOLD = 3;
export const PROBATION_EXCHANGE_THRESHOLD = 3;
export const PROBATION_MAX_AMOUNT = 3000;
export const MEETUP_GEOFENCE_METERS = 200;
export const REPEAT_CANCEL_WINDOW_HOURS = 24;
export const REPEAT_CANCEL_COOLDOWN_HOURS = 12;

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

export function getTierMaxAmount(
  user: Pick<IUser, 'verificationStatus' | 'reputation'>
): number {
  const level = getVerificationLevel(user);
  const tierCap = TRUST_TIER_LIMITS[level] ?? TRUST_TIER_LIMITS.UNVERIFIED;
  const completed = user.reputation?.completedExchanges ?? 0;
  if (user.verificationStatus?.identityVerified && completed < PROBATION_EXCHANGE_THRESHOLD) {
    return Math.min(tierCap, PROBATION_MAX_AMOUNT);
  }
  return tierCap;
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
  const completed = user.reputation?.completedExchanges ?? 0;
  const maxAllowed = getTierMaxAmount(user);
  if (amount > maxAllowed) {
    if (user.verificationStatus?.identityVerified && completed < PROBATION_EXCHANGE_THRESHOLD) {
      throw new AppError(
        `New-account safety cap: your first ${PROBATION_EXCHANGE_THRESHOLD} completed exchanges are capped at ₹${PROBATION_MAX_AMOUNT.toLocaleString('en-IN')} (${completed}/${PROBATION_EXCHANGE_THRESHOLD} completed). Complete ${PROBATION_EXCHANGE_THRESHOLD - completed} more to unlock higher limits.`,
        403,
        'PROBATION_LIMIT_EXCEEDED'
      );
    }
    throw new AppError(
      `Your verification tier (${level}) supports up to ₹${maxAllowed.toLocaleString('en-IN')} per exchange. Complete verification in Profile to unlock higher limits.`,
      403,
      'TRUST_TIER_LIMIT_EXCEEDED'
    );
  }
}

export async function assertNoCancelCooldownAndSingleActiveMeetup(user: IUser): Promise<void> {
  if (user.cancelCooldownUntil && user.cancelCooldownUntil > new Date()) {
    throw new AppError(
      `Repeat-cancel cooldown active until ${user.cancelCooldownUntil.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}. Complete commitments responsibly before booking a new meetup.`,
      429,
      'REPEAT_CANCEL_COOLDOWN'
    );
  }

  const activeMeetup = await ExchangeRecord.exists({
    participants: user._id,
    completionStatus: {
      $in: ['ACCEPTED', 'MEETUP_PLANNED', 'EXCHANGE_IN_PROGRESS', 'COMPLETION_PENDING'],
    },
  });

  if (activeMeetup) {
    throw new AppError(
      'Single-Exchange Lock: Please complete or cancel your current active meetup before starting or accepting another exchange.',
      409,
      'ACTIVE_MEETUP_EXISTS'
    );
  }
}

function isRealCoordinatePair(coords?: number[]): coords is [number, number] {
  return (
    Array.isArray(coords) &&
    coords.length === 2 &&
    Number.isFinite(coords[0]) &&
    Number.isFinite(coords[1]) &&
    (coords[0] !== 0 || coords[1] !== 0)
  );
}

/**
 * Updates live GPS location after screening for impossible-travel speed jumps (Fake-GPS spoofing).
 */
export async function validateAndUpdateUserLocation(params: {
  user: IUser;
  latitude: number;
  longitude: number;
  areaLabel?: string;
  ipAddress?: string;
}): Promise<void> {
  const { user, latitude, longitude, areaLabel, ipAddress } = params;
  const now = new Date();
  const prevCoords = user.currentLocation?.coordinates;
  const prevAt = user.lastLocationAt;

  if (isRealCoordinatePair(prevCoords) && prevAt) {
    const elapsedMs = now.getTime() - prevAt.getTime();
    if (elapsedMs >= 0 && elapsedMs <= 10 * 60 * 1000) {
      const distanceKm = haversineDistanceKm(prevCoords, [longitude, latitude]);
      const elapsedHours = Math.max(elapsedMs / 3_600_000, 1 / 3_600);
      const speedKmh = distanceKm / elapsedHours;

      if (distanceKm > 150 && speedKmh > 800) {
        await applySuspiciousFlagAndAutoSuspend({
          targetUserId: user._id,
          actorId: user._id,
          auditAction: 'GPS_SPOOF_IMPOSSIBLE_TRAVEL',
          targetType: 'User',
          targetId: user._id.toString(),
          metadata: {
            distanceKm: Math.round(distanceKm * 100) / 100,
            elapsedSeconds: Math.round(elapsedMs / 1000),
            speedKmh: Math.round(speedKmh),
          },
          ipAddress,
        });
        throw new AppError(
          `GPS Anti-Spoof Block: Impossible location jump (${Math.round(distanceKm)} km) detected. Turn off Fake GPS apps to continue.`,
          403,
          'GPS_SPOOF_DETECTED'
        );
      }
    }
  }

  user.currentLocation = {
    type: 'Point',
    coordinates: [longitude, latitude],
  };
  if (areaLabel) user.currentAreaLabel = areaLabel;
  user.lastLocationAt = now;
  user.lastActiveAt = now;
  await user.save();
}

/**
 * Verifies both peers are physically within 200 meters for Meetup OTP / Face-Check unlock.
 */
export async function assertMeetupGeofence(params: {
  requesterId: Types.ObjectId;
  receiverId: Types.ObjectId;
  requestIds?: Types.ObjectId[];
  maxMeters?: number;
  softWarn?: boolean;
}): Promise<number | null> {
  const maxMeters = params.maxMeters ?? MEETUP_GEOFENCE_METERS;
  const [requester, receiver] = await Promise.all([
    User.findById(params.requesterId).select('currentLocation'),
    User.findById(params.receiverId).select('currentLocation'),
  ]);

  let coordsA = requester?.currentLocation?.coordinates;
  let coordsB = receiver?.currentLocation?.coordinates;

  if ((!isRealCoordinatePair(coordsA) || !isRealCoordinatePair(coordsB)) && params.requestIds?.length) {
    const reqs = await ExchangeRequest.find({ _id: { $in: params.requestIds } })
      .select('userId location')
      .lean();
    if (!isRealCoordinatePair(coordsA)) {
      coordsA = reqs.find((r) => r.userId.toString() === params.requesterId.toString())?.location
        ?.coordinates;
    }
    if (!isRealCoordinatePair(coordsB)) {
      coordsB = reqs.find((r) => r.userId.toString() === params.receiverId.toString())?.location
        ?.coordinates;
    }
  }

  if (!isRealCoordinatePair(coordsA) || !isRealCoordinatePair(coordsB)) {
    return null;
  }

  const distanceMeters = Math.round(haversineDistanceKm(coordsA, coordsB) * 1000);
  if (distanceMeters > maxMeters && !params.softWarn) {
    throw new AppError(
      `Meetup Geofence: Both peers must be within ${maxMeters}m to unlock face check & meetup OTP (currently ~${distanceMeters}m apart). Move closer to the meetup spot and enable GPS.`,
      403,
      'MEETUP_GEOFENCE_OUT_OF_RANGE'
    );
  }

  return distanceMeters;
}

/**
 * Enforces mandatory Phone, Email & Identity KYC before activating an exchange
 * (Step 4 in Progressive Verification — never blocks browsing or searching).
 */
export function assertStrictKycComplete(
  user: IUser,
  options?: { isCounterparty?: boolean }
): void {
  if (!isStrictKycGateActive()) return;
  if (user.role === 'ADMIN' || user.role === 'SUPPORT') return;

  const status = user.verificationStatus;
  if (!status?.phoneVerified || !status?.emailVerified || !status?.identityVerified) {
    if (options?.isCounterparty) {
      throw new AppError(
        `${user.name} is still completing mandatory verification before exchange activation. Choose another verified peer or check back shortly.`,
        409,
        'COUNTERPARTY_KYC_PENDING'
      );
    }

    const missingSteps: string[] = [];
    if (!status?.phoneVerified) missingSteps.push('PHONE');
    if (!status?.emailVerified) missingSteps.push('EMAIL');
    if (!status?.identityVerified) missingSteps.push('IDENTITY');

    throw new AppError(
      'Quick verification required before activating this exchange. Verify once to build your trust profile, unlock Cash ↔ UPI access, and skip repeat checks on future exchanges.',
      403,
      'KYC_GATE_INCOMPLETE',
      {
        verificationStatus: status,
        missingSteps,
        completedCount: 3 - missingSteps.length,
      }
    );
  }
}

/**
 * Full pre-flight guard before creating a new exchange search request (Steps 1–3):
 * account status, safety flags, open-dispute freeze, probation/tier cap, and 24h velocity limit.
 * Progressive Verification allows unverified users to explore and search nearby peers before Step 4 accept.
 */
export async function assertUserCanTransact(user: IUser, amount: number): Promise<void> {
  await assertAccountAndDisputeClear(user);
  await assertNoCancelCooldownAndSingleActiveMeetup(user);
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
 * Pre-flight guard before locking two peers into an active match (Step 4).
 */
export async function assertUsersCanMatch(
  requester: IUser,
  receiver: IUser,
  amount: number,
  actorUserId?: Types.ObjectId
): Promise<void> {
  if (actorUserId && receiver._id.toString() === actorUserId.toString()) {
    assertStrictKycComplete(receiver, { isCounterparty: false });
    assertStrictKycComplete(requester, { isCounterparty: true });
  } else if (actorUserId && requester._id.toString() === actorUserId.toString()) {
    assertStrictKycComplete(requester, { isCounterparty: false });
    assertStrictKycComplete(receiver, { isCounterparty: true });
  } else {
    assertStrictKycComplete(requester);
    assertStrictKycComplete(receiver);
  }
  await Promise.all([
    assertAccountAndDisputeClear(requester),
    assertAccountAndDisputeClear(receiver),
    assertNoCancelCooldownAndSingleActiveMeetup(requester),
    assertNoCancelCooldownAndSingleActiveMeetup(receiver),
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
