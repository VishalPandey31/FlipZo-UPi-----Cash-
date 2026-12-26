import crypto from 'crypto';
import { Types } from 'mongoose';
import { env, isStrictExchangeMode } from '../config/env.js';
import { ExchangeRecord } from '../models/ExchangeRecord.js';
import { ExchangeDirection, ExchangeRequest, IExchangeRequest } from '../models/ExchangeRequest.js';
import { IMatch, Match } from '../models/Match.js';
import { Message } from '../models/Message.js';
import { IUser, PublicUserProfile, User } from '../models/User.js';
import { emitGlobal, emitToMatchRoom, emitToUser } from '../socket/index.js';
import { AppError } from '../utils/AppError.js';
import {
  approximateCoordinates,
  generateNumericOtp,
  hashToken,
  haversineDistanceKm,
} from '../utils/security.js';
import { recordAuditLog } from './auditService.js';
import {
  applySuspiciousFlagAndAutoSuspend,
  assertMeetupGeofence,
  assertUsersCanMatch,
  assertUsersNotBlocked,
  REPEAT_CANCEL_COOLDOWN_HOURS,
  REPEAT_CANCEL_WINDOW_HOURS,
  validateAndUpdateUserLocation,
} from './fraudGuard.js';
import { createAndDispatchNotification } from './notificationService.js';
import {
  BinaryHeap,
  classifyDispatchRing,
  encodeGeohash,
  estimateMeetupEtaMinutes,
} from './spatialDispatch.js';

export interface CandidateMatchResult {
  requestId: string;
  user: PublicUserProfile;
  direction: ExchangeDirection;
  requestedAmount: number;
  agreedAmount: number;
  allowPartialMatch: boolean;
  compatibilityType: 'EXACT' | 'PARTIAL';
  distanceKm: number;
  etaMinutes: number;
  geohashCell: string;
  dispatchRing: number;
  approximateLocation: [number, number]; // [lng, lat]
  areaLabel: string;
  matchScore: number;
  scoreBreakdown: {
    amountScore: number;
    distanceScore: number;
    reputationScore: number;
    reliabilityScore: number;
  };
  note?: string;
  expiresAt: Date;
}

export interface NearbyOnlinePeer {
  user: PublicUserProfile;
  distanceKm: number;
  etaMinutes: number;
  geohashCell: string;
  approximateLocation: [number, number];
  areaLabel: string;
  lastLocationAt?: Date;
}

export function getOppositeDirection(direction: ExchangeDirection): ExchangeDirection {
  return direction === 'CASH_TO_UPI' ? 'UPI_TO_CASH' : 'CASH_TO_UPI';
}

export function computeCompatibleAmount(
  reqA: Pick<
    IExchangeRequest,
    'amount' | 'minimumMatchAmount' | 'maximumMatchAmount' | 'allowPartialMatch'
  >,
  reqB: Pick<
    IExchangeRequest,
    'amount' | 'minimumMatchAmount' | 'maximumMatchAmount' | 'allowPartialMatch'
  >
): { compatible: boolean; agreedAmount: number; type: 'EXACT' | 'PARTIAL' } {
  if (reqA.amount === reqB.amount) {
    return { compatible: true, agreedAmount: reqA.amount, type: 'EXACT' };
  }

  if (!reqA.allowPartialMatch || !reqB.allowPartialMatch) {
    return { compatible: false, agreedAmount: 0, type: 'PARTIAL' };
  }

  const candidateAmount = Math.min(reqA.amount, reqB.amount);
  const withinA =
    candidateAmount >= reqA.minimumMatchAmount && candidateAmount <= reqA.maximumMatchAmount;
  const withinB =
    candidateAmount >= reqB.minimumMatchAmount && candidateAmount <= reqB.maximumMatchAmount;

  if (!withinA || !withinB || candidateAmount <= 0) {
    return { compatible: false, agreedAmount: 0, type: 'PARTIAL' };
  }

  return { compatible: true, agreedAmount: candidateAmount, type: 'PARTIAL' };
}

export function computeMatchScore(params: {
  requesterAmount: number;
  agreedAmount: number;
  compatibilityType: 'EXACT' | 'PARTIAL';
  distanceKm: number;
  maxRadiusKm: number;
  candidateUser: IUser;
}): {
  total: number;
  breakdown: {
    amountScore: number;
    distanceScore: number;
    reputationScore: number;
    reliabilityScore: number;
  };
} {
  const amountScore =
    params.compatibilityType === 'EXACT'
      ? 45
      : Math.round(15 + 20 * Math.min(1, params.agreedAmount / Math.max(params.requesterAmount, 1)));

  const radius = Math.max(params.maxRadiusKm, 0.5);
  const distanceRatio = Math.max(0, Math.min(1, 1 - params.distanceKm / radius));
  const distanceScore = Math.round(distanceRatio * 30 * 10) / 10;

  const repScore = Math.max(0, Math.min(5, params.candidateUser.reputation.score));
  const reputationScore = Math.round((repScore / 5) * 15 * 10) / 10;

  const completed = params.candidateUser.reputation.completedExchanges;
  const cancelled = params.candidateUser.reputation.cancelledExchanges;
  const totalFinished = completed + cancelled;
  const completionRate = totalFinished > 0 ? completed / totalFinished : 1;
  let reliabilityScore = completionRate * 8;
  if (params.candidateUser.verificationStatus.level === 'VERIFIED') {
    reliabilityScore += 2;
  } else if (params.candidateUser.verificationStatus.level === 'BASIC') {
    reliabilityScore += 1;
  }
  reliabilityScore = Math.round(Math.min(10, reliabilityScore) * 10) / 10;

  const total =
    Math.round((amountScore + distanceScore + reputationScore + reliabilityScore) * 10) / 10;

  return {
    total: Math.min(100, total),
    breakdown: {
      amountScore,
      distanceScore,
      reputationScore,
      reliabilityScore,
    },
  };
}

let lastExpirySweepAt = 0;
let expirySweepInFlight: Promise<{ expiredRequests: number; expiredMatches: number }> | null = null;

export async function expireStaleRequestsAndMatches(): Promise<{
  expiredRequests: number;
  expiredMatches: number;
}> {
  if (env.NODE_ENV !== 'test') {
    if (expirySweepInFlight) return expirySweepInFlight;
    if (Date.now() - lastExpirySweepAt < 15_000) {
      return { expiredRequests: 0, expiredMatches: 0 };
    }
  }

  const run = (async () => {
    const now = new Date();

    const [staleRequests, staleMatches] = await Promise.all([
      ExchangeRequest.find({
        status: 'SEARCHING',
        expiresAt: { $lte: now },
      }).select('_id userId'),
      Match.find({
        status: 'PENDING',
        expiresAt: { $lte: now },
      }),
    ]);

    if (staleRequests.length > 0) {
      await ExchangeRequest.updateMany(
        { _id: { $in: staleRequests.map((r) => r._id) }, status: 'SEARCHING' },
        { $set: { status: 'EXPIRED' } }
      );
      for (const reqDoc of staleRequests) {
        emitToUser(reqDoc.userId.toString(), 'request:expired', {
          requestId: reqDoc._id.toString(),
        });
      }
    }

    if (staleMatches.length > 0) {
      await Match.updateMany(
        { _id: { $in: staleMatches.map((m) => m._id) }, status: 'PENDING' },
        { $set: { status: 'EXPIRED' } }
      );
      await Promise.all(
        staleMatches.map((m) => {
          emitToUser(m.requesterId.toString(), 'match:expired', { matchId: m._id.toString() });
          emitToUser(m.receiverId.toString(), 'match:expired', { matchId: m._id.toString() });
          return createAndDispatchNotification({
            userId: m.requesterId,
            type: 'MATCH_EXPIRED',
            title: 'Match invitation expired',
            body: `Your match invitation for ₹${m.agreedAmount.toLocaleString('en-IN')} expired without a response.`,
            data: { matchId: m._id.toString() },
          });
        })
      );
    }

    lastExpirySweepAt = Date.now();
    return {
      expiredRequests: staleRequests.length,
      expiredMatches: staleMatches.length,
    };
  })();

  if (env.NODE_ENV !== 'test') {
    expirySweepInFlight = run.finally(() => {
      expirySweepInFlight = null;
    });
    return expirySweepInFlight;
  }
  return run;
}

export async function findCompatibleMatchesForRequest(
  request: IExchangeRequest,
  requesterUser: IUser
): Promise<CandidateMatchResult[]> {
  await expireStaleRequestsAndMatches();

  if (request.status !== 'SEARCHING' || request.expiresAt <= new Date()) {
    return [];
  }

  const oppositeDirection = getOppositeDirection(request.direction);
  const blockedIds = (requesterUser.blockedUsers || []).map((id) => new Types.ObjectId(id));
  const now = new Date();

  const geoResults = await ExchangeRequest.aggregate<
    IExchangeRequest & { distanceMeters: number }
  >([
    {
      $geoNear: {
        near: {
          type: 'Point',
          coordinates: request.location.coordinates,
        },
        distanceField: 'distanceMeters',
        maxDistance: request.searchRadiusKm * 1000,
        spherical: true,
        query: {
          status: 'SEARCHING',
          direction: oppositeDirection,
          expiresAt: { $gt: now },
          userId: { $nin: [requesterUser._id, ...blockedIds] },
        },
      },
    },
    { $limit: 50 },
  ]);

  if (geoResults.length === 0) {
    return [];
  }

  const candidateUserIds = [...new Set(geoResults.map((r) => r.userId.toString()))];
  const candidateUsers = await User.find({
    _id: { $in: candidateUserIds },
    accountStatus: 'ACTIVE',
    isAvailable: true,
  });

  const userMap = new Map<string, IUser>();
  for (const u of candidateUsers) {
    const candidateBlockedRequester = (u.blockedUsers || []).some(
      (b) => b.toString() === requesterUser._id.toString()
    );
    if (!candidateBlockedRequester) {
      userMap.set(u._id.toString(), u);
    }
  }

  const rankHeap = new BinaryHeap<CandidateMatchResult>((a, b) => {
    if (b.matchScore !== a.matchScore) return b.matchScore - a.matchScore;
    if (a.compatibilityType !== b.compatibilityType) {
      return a.compatibilityType === 'EXACT' ? -1 : 1;
    }
    return a.distanceKm - b.distanceKm;
  });

  for (const candidateReq of geoResults) {
    const candidateUser = userMap.get(candidateReq.userId.toString());
    if (!candidateUser) continue;

    const compatibility = computeCompatibleAmount(request, candidateReq);
    if (!compatibility.compatible) continue;

    const distanceKm = Math.round((candidateReq.distanceMeters / 1000) * 100) / 100;
    const score = computeMatchScore({
      requesterAmount: request.amount,
      agreedAmount: compatibility.agreedAmount,
      compatibilityType: compatibility.type,
      distanceKm,
      maxRadiusKm: request.searchRadiusKm,
      candidateUser,
    });
    const [candLng, candLat] = candidateReq.approximateLocation.coordinates;

    rankHeap.push({
      requestId: candidateReq._id.toString(),
      user: candidateUser.toPublicProfile(),
      direction: candidateReq.direction,
      requestedAmount: candidateReq.amount,
      agreedAmount: compatibility.agreedAmount,
      allowPartialMatch: candidateReq.allowPartialMatch,
      compatibilityType: compatibility.type,
      distanceKm,
      etaMinutes: estimateMeetupEtaMinutes(distanceKm),
      geohashCell: encodeGeohash(candLat, candLng, 6),
      dispatchRing: classifyDispatchRing(distanceKm).ring,
      approximateLocation: candidateReq.approximateLocation.coordinates,
      areaLabel: candidateReq.areaLabel,
      matchScore: score.total,
      scoreBreakdown: score.breakdown,
      note: candidateReq.note || undefined,
      expiresAt: candidateReq.expiresAt,
    });
  }

  return rankHeap.drainSorted();
}

/**
 * Rapido-style peer radar: finds ALL nearby active & available FlipZo users
 * with recent live location (even if they haven't created an ExchangeRequest yet).
 */
export async function findNearbyOnlinePeersForRequest(
  request: IExchangeRequest,
  requesterUser: IUser,
  excludeUserIds: string[] = []
): Promise<NearbyOnlinePeer[]> {
  const blockedIds = (requesterUser.blockedUsers || []).map((id) => new Types.ObjectId(id));
  const excludeObjectIds = excludeUserIds.map((id) => new Types.ObjectId(id));
  const recentThreshold = new Date(Date.now() - 72 * 60 * 60 * 1000);

  const nearbyUsers = await User.aggregate<IUser & { distanceMeters: number }>([
    {
      $geoNear: {
        near: {
          type: 'Point',
          coordinates: request.location.coordinates,
        },
        distanceField: 'distanceMeters',
        maxDistance: request.searchRadiusKm * 1000,
        spherical: true,
        query: {
          _id: { $nin: [requesterUser._id, ...blockedIds, ...excludeObjectIds] },
          accountStatus: 'ACTIVE',
          isAvailable: true,
          lastLocationAt: { $gt: recentThreshold },
        },
      },
    },
    { $limit: 100 },
  ]);

  const peers: NearbyOnlinePeer[] = [];
  for (const raw of nearbyUsers) {
    const blockedRequester = (raw.blockedUsers || []).some(
      (b) => b.toString() === requesterUser._id.toString()
    );
    if (blockedRequester) continue;

    const coords = raw.currentLocation?.coordinates || [0, 0];
    const approx = approximateCoordinates(coords[0], coords[1], raw._id.toString());
    const distanceKm = Math.round((raw.distanceMeters / 1000) * 100) / 100;

    peers.push({
      user: {
        id: raw._id.toString(),
        name: raw.name,
        profileImage: raw.profileImage || undefined,
        verificationStatus: raw.verificationStatus,
        isAvailable: raw.isAvailable,
        preferredMeetupArea: raw.preferredMeetupArea,
        reputation: raw.reputation,
        accountStatus: raw.accountStatus,
        createdAt: raw.createdAt,
      },
      distanceKm,
      etaMinutes: estimateMeetupEtaMinutes(distanceKm),
      geohashCell: encodeGeohash(approx[1], approx[0], 6),
      approximateLocation: approx,
      areaLabel: raw.currentAreaLabel || raw.preferredMeetupArea || 'Nearby FlipZo User',
      lastLocationAt: raw.lastLocationAt,
    });
  }

  return peers;
}

/**
 * Broadcasts a live Rapido-style alert to BOTH compatible request holders AND
 * all nearby online FlipZo users within radius.
 */
export async function notifyNearbyCompatibleUsers(
  newRequest: IExchangeRequest,
  requester: IUser,
  precomputed?: {
    candidates: CandidateMatchResult[];
    nearbyPeers: NearbyOnlinePeer[];
  }
): Promise<{ compatibleCount: number; nearbyPeersCount: number }> {
  const candidates =
    precomputed?.candidates ?? (await findCompatibleMatchesForRequest(newRequest, requester));
  const candidateUserIds = candidates.map((c) => c.user.id);
  const nearbyPeers =
    precomputed?.nearbyPeers ??
    (await findNearbyOnlinePeersForRequest(newRequest, requester, candidateUserIds));

  const amountFormatted = `₹${newRequest.amount.toLocaleString('en-IN')}`;
  const promptHeadline =
    newRequest.direction === 'CASH_TO_UPI'
      ? `You have online ${amountFormatted}?`
      : `You have ${amountFormatted} Cash?`;
  const promptSub =
    newRequest.direction === 'CASH_TO_UPI'
      ? `${requester.name} has ${amountFormatted} Cash nearby and needs UPI!`
      : `${requester.name} has online ${amountFormatted} UPI nearby and needs Cash!`;

  const notificationTasks: Array<Promise<unknown>> = [];

  for (const candidate of candidates.slice(0, 15)) {
    const distanceLabel =
      candidate.distanceKm < 0.2 ? 'within 0.2 km' : `approximately ${candidate.distanceKm} km`;

    const etaMinutes = Math.max(2, Math.round(candidate.distanceKm * 12));
    emitToUser(candidate.user.id, 'nearby:compatible_request', {
      requestId: newRequest._id.toString(),
      requesterRequestId: candidate.requestId,
      requester: requester.toPublicProfile(),
      direction: newRequest.direction,
      amount: newRequest.amount,
      agreedAmount: candidate.agreedAmount,
      distanceKm: candidate.distanceKm,
      etaMinutes,
      matchScore: candidate.matchScore,
      areaLabel: newRequest.areaLabel,
      expiresAt: newRequest.expiresAt,
    });

    emitToUser(candidate.user.id, 'rapido:broadcast_request', {
      requestId: newRequest._id.toString(),
      requester: requester.toPublicProfile(),
      direction: newRequest.direction,
      amount: newRequest.amount,
      distanceKm: candidate.distanceKm,
      etaMinutes,
      areaLabel: newRequest.areaLabel,
      headline: promptHeadline,
      message: promptSub,
      note: newRequest.note || undefined,
      expiresAt: newRequest.expiresAt,
    });

    notificationTasks.push(
      createAndDispatchNotification({
        userId: candidate.user.id,
        type: 'NEARBY_REQUEST',
        title: promptHeadline,
        body: `${promptSub} Distance: ${distanceLabel}.`,
        data: {
          targetRequestId: newRequest._id.toString(),
          myRequestId: candidate.requestId,
          distanceKm: candidate.distanceKm,
        },
      }).catch(() => undefined)
    );
  }

  for (const peer of nearbyPeers.slice(0, 100)) {
    const distanceLabel =
      peer.distanceKm < 0.2 ? 'within 0.2 km' : `approximately ${peer.distanceKm} km`;

    const etaMinutes = Math.max(2, Math.round(peer.distanceKm * 12));
    emitToUser(peer.user.id, 'rapido:broadcast_request', {
      requestId: newRequest._id.toString(),
      requester: requester.toPublicProfile(),
      direction: newRequest.direction,
      amount: newRequest.amount,
      distanceKm: peer.distanceKm,
      etaMinutes,
      areaLabel: newRequest.areaLabel,
      headline: promptHeadline,
      message: promptSub,
      note: newRequest.note || undefined,
      expiresAt: newRequest.expiresAt,
    });

    notificationTasks.push(
      createAndDispatchNotification({
        userId: peer.user.id,
        type: 'NEARBY_REQUEST',
        title: promptHeadline,
        body: `${promptSub} Distance: ${distanceLabel}.`,
        data: {
          targetRequestId: newRequest._id.toString(),
          distanceKm: peer.distanceKm,
        },
      }).catch(() => undefined)
    );
  }

  await Promise.all(notificationTasks);

  return {
    compatibleCount: candidates.length,
    nearbyPeersCount: nearbyPeers.length,
  };
}

export async function createMatchInvitation(params: {
  requester: IUser;
  requesterRequestId: string;
  targetRequestId: string;
}): Promise<IMatch> {
  await expireStaleRequestsAndMatches();

  const [requesterReq, targetReq] = await Promise.all([
    ExchangeRequest.findOne({
      _id: params.requesterRequestId,
      userId: params.requester._id,
      status: 'SEARCHING',
      expiresAt: { $gt: new Date() },
    }),
    ExchangeRequest.findOne({
      _id: params.targetRequestId,
      status: 'SEARCHING',
      expiresAt: { $gt: new Date() },
    }),
  ]);

  if (!requesterReq) {
    throw new AppError(
      'Your exchange request is no longer active or has expired.',
      400,
      'REQUEST_INACTIVE'
    );
  }
  if (!targetReq) {
    throw new AppError(
      'The selected counterparty request is no longer available.',
      409,
      'TARGET_REQUEST_UNAVAILABLE'
    );
  }
  if (targetReq.userId.toString() === params.requester._id.toString()) {
    throw new AppError('You cannot match with your own request.', 400, 'SELF_MATCH_FORBIDDEN');
  }
  if (requesterReq.direction === targetReq.direction) {
    throw new AppError(
      'Both requests have the same direction. Opposite requirements are required.',
      400,
      'DIRECTION_MISMATCH'
    );
  }

  const targetUser = await User.findById(targetReq.userId);
  if (!targetUser || targetUser.accountStatus !== 'ACTIVE' || !targetUser.isAvailable) {
    throw new AppError('Counterparty is currently unavailable.', 409, 'USER_UNAVAILABLE');
  }

  const isBlocked =
    params.requester.blockedUsers.some((id) => id.toString() === targetUser._id.toString()) ||
    targetUser.blockedUsers.some((id) => id.toString() === params.requester._id.toString());
  if (isBlocked) {
    throw new AppError('Cannot send match invitation to this user.', 403, 'USER_BLOCKED');
  }

  const compatibility = computeCompatibleAmount(requesterReq, targetReq);
  if (!compatibility.compatible) {
    throw new AppError(
      'Requested amounts are incompatible. Partial matching must be enabled by both users.',
      400,
      'AMOUNT_INCOMPATIBLE'
    );
  }

  await assertUsersCanMatch(
    params.requester,
    targetUser,
    compatibility.agreedAmount,
    params.requester._id
  );

  const distanceKm = haversineDistanceKm(
    requesterReq.location.coordinates,
    targetReq.location.coordinates
  );
  if (distanceKm > requesterReq.searchRadiusKm) {
    throw new AppError(
      'Counterparty is outside your selected search radius.',
      400,
      'OUT_OF_RADIUS'
    );
  }

  const existing = await Match.findOne({
    $or: [
      { requesterRequestId: requesterReq._id, receiverRequestId: targetReq._id },
      { requesterRequestId: targetReq._id, receiverRequestId: requesterReq._id },
    ],
    status: { $in: ['PENDING', 'ACCEPTED'] },
  });
  if (existing) {
    return existing;
  }

  const score = computeMatchScore({
    requesterAmount: requesterReq.amount,
    agreedAmount: compatibility.agreedAmount,
    compatibilityType: compatibility.type,
    distanceKm,
    maxRadiusKm: requesterReq.searchRadiusKm,
    candidateUser: targetUser,
  });

  const expiresAt = new Date(
    Date.now() + env.MATCH_INVITATION_EXPIRY_MINUTES * 60 * 1000
  );

  const match = await Match.create({
    requesterId: params.requester._id,
    receiverId: targetUser._id,
    requesterRequestId: requesterReq._id,
    receiverRequestId: targetReq._id,
    requestIds: [requesterReq._id, targetReq._id],
    direction: requesterReq.direction,
    agreedAmount: compatibility.agreedAmount,
    distanceKm,
    matchScore: score.total,
    scoreBreakdown: score.breakdown,
    status: 'PENDING',
    expiresAt,
  });

  const invitationPayload = {
    matchId: match._id.toString(),
    requester: params.requester.toPublicProfile(),
    direction: requesterReq.direction,
    agreedAmount: match.agreedAmount,
    distanceKm: match.distanceKm,
    matchScore: match.matchScore,
    expiresAt: match.expiresAt,
    areaLabel: requesterReq.areaLabel,
  };

  emitToUser(targetUser._id.toString(), 'match:invitation', invitationPayload);

  await createAndDispatchNotification({
    userId: targetUser._id,
    type: 'MATCH_REQUEST_RECEIVED',
    title: 'New match request!',
    body: `${params.requester.name} wants to exchange ₹${match.agreedAmount.toLocaleString('en-IN')} (${match.distanceKm} km away).`,
    data: { matchId: match._id.toString(), agreedAmount: match.agreedAmount },
  });

  return match;
}

/**
 * Rapido-style direct accept of a nearby broadcast request (works even if the
 * accepting friend did not pre-create an ExchangeRequest!).
 */
export async function acceptBroadcastRequest(params: {
  acceptor: IUser;
  requestId: string;
  latitude?: number;
  longitude?: number;
  areaLabel?: string;
}) {
  await expireStaleRequestsAndMatches();
  const now = new Date();

  const targetReq = await ExchangeRequest.findOne({
    _id: params.requestId,
    status: 'SEARCHING',
    expiresAt: { $gt: now },
  });

  if (!targetReq) {
    throw new AppError(
      'This nearby request has already been matched, cancelled, or expired.',
      409,
      'REQUEST_ALREADY_MATCHED'
    );
  }

  if (targetReq.userId.toString() === params.acceptor._id.toString()) {
    throw new AppError('You cannot accept your own request.', 400, 'SELF_MATCH_FORBIDDEN');
  }

  const requesterUser = await User.findById(targetReq.userId);
  if (!requesterUser || requesterUser.accountStatus !== 'ACTIVE') {
    throw new AppError('Requester account is unavailable.', 409, 'USER_UNAVAILABLE');
  }

  const isBlocked =
    params.acceptor.blockedUsers.some((id) => id.toString() === requesterUser._id.toString()) ||
    requesterUser.blockedUsers.some((id) => id.toString() === params.acceptor._id.toString());
  if (isBlocked) {
    throw new AppError('Cannot accept request from this user.', 403, 'USER_BLOCKED');
  }

  await assertUsersCanMatch(
    requesterUser,
    params.acceptor,
    targetReq.amount,
    params.acceptor._id
  );

  // Atomically claim the requester's SEARCHING request -> MATCHED
  const claimedRequesterReq = await ExchangeRequest.findOneAndUpdate(
    {
      _id: targetReq._id,
      status: 'SEARCHING',
      expiresAt: { $gt: now },
    },
    { $set: { status: 'MATCHED' } },
    { new: true }
  );

  if (!claimedRequesterReq) {
    throw new AppError(
      'Another nearby FlipZo peer just accepted this request.',
      409,
      'REQUEST_ALREADY_MATCHED'
    );
  }

  // Reuse or create acceptor's opposite-direction request in MATCHED state
  const oppositeDir = getOppositeDirection(claimedRequesterReq.direction);
  const accCoords: [number, number] =
    params.longitude !== undefined && params.latitude !== undefined
      ? [params.longitude, params.latitude]
      : params.acceptor.currentLocation?.coordinates || claimedRequesterReq.location.coordinates;

  let acceptorReq = await ExchangeRequest.findOneAndUpdate(
    {
      userId: params.acceptor._id,
      direction: oppositeDir,
      status: 'SEARCHING',
      expiresAt: { $gt: now },
    },
    { $set: { status: 'MATCHED' } },
    { new: true }
  );

  if (!acceptorReq) {
    const newId = new Types.ObjectId();
    acceptorReq = await ExchangeRequest.create({
      _id: newId,
      userId: params.acceptor._id,
      direction: oppositeDir,
      amount: claimedRequesterReq.amount,
      minimumMatchAmount: claimedRequesterReq.amount,
      maximumMatchAmount: claimedRequesterReq.amount,
      allowPartialMatch: false,
      location: { type: 'Point', coordinates: accCoords },
      approximateLocation: {
        type: 'Point',
        coordinates: approximateCoordinates(accCoords[0], accCoords[1], newId.toString()),
      },
      areaLabel:
        params.areaLabel ||
        params.acceptor.currentAreaLabel ||
        params.acceptor.preferredMeetupArea ||
        'Nearby area',
      searchRadiusKm: claimedRequesterReq.searchRadiusKm,
      status: 'MATCHED',
      expiresAt: claimedRequesterReq.expiresAt,
    });
  }

  const distanceKm = haversineDistanceKm(claimedRequesterReq.location.coordinates, accCoords);
  if (params.latitude !== undefined && params.longitude !== undefined) {
    params.acceptor.currentLocation = {
      type: 'Point',
      coordinates: accCoords,
    };
    params.acceptor.lastLocationAt = now;
    await params.acceptor.save();
  }
  const score = computeMatchScore({
    requesterAmount: claimedRequesterReq.amount,
    agreedAmount: claimedRequesterReq.amount,
    compatibilityType: 'EXACT',
    distanceKm,
    maxRadiusKm: claimedRequesterReq.searchRadiusKm,
    candidateUser: params.acceptor,
  });

  // Generate Rapido-style 4-digit Meetup OTP
  const meetupOtp = generateNumericOtp(4);

  const match = await Match.create({
    requesterId: claimedRequesterReq.userId,
    receiverId: params.acceptor._id,
    requesterRequestId: claimedRequesterReq._id,
    receiverRequestId: acceptorReq._id,
    requestIds: [claimedRequesterReq._id, acceptorReq._id],
    direction: claimedRequesterReq.direction,
    agreedAmount: claimedRequesterReq.amount,
    distanceKm,
    matchScore: score.total,
    scoreBreakdown: score.breakdown,
    status: 'ACCEPTED',
    meetupOtpCode: meetupOtp,
    meetupOtpHash: hashToken(meetupOtp),
    meetupOtpVerified: false,
    meetupOtpAttempts: 0,
    acceptedAt: now,
    expiresAt: claimedRequesterReq.expiresAt,
  });

  const exchangeCode = `FZ-${new Date().getFullYear()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
  const exchangeRecord = await ExchangeRecord.create({
    exchangeCode,
    matchId: match._id,
    participants: [match.requesterId, match.receiverId],
    agreedAmount: match.agreedAmount,
    direction: match.direction,
    completionStatus: 'ACCEPTED',
    meetupOtpVerified: false,
    participantConfirmations: [
      { userId: match.requesterId, confirmed: false, statement: '' },
      { userId: match.receiverId, confirmed: false, statement: '' },
    ],
  });

  await Message.create({
    matchId: match._id,
    senderId: params.acceptor._id,
    messageType: 'SYSTEM',
    message:
      'Match accepted! Choose a public daylight meetup spot. When you meet offline, verify the 4-digit Meetup OTP before exchanging Cash & UPI.',
    readBy: [],
  });

  const acceptPayload = {
    matchId: match._id.toString(),
    exchangeRecordId: exchangeRecord._id.toString(),
    exchangeCode: exchangeRecord.exchangeCode,
    agreedAmount: match.agreedAmount,
    direction: match.direction,
    distanceKm,
    etaMinutes: Math.max(2, Math.round(distanceKm * 12)),
    areaLabel: claimedRequesterReq.areaLabel,
  };

  emitToUser(match.requesterId.toString(), 'match:accepted', {
    ...acceptPayload,
    counterparty: params.acceptor.toPublicProfile(),
  });
  emitToUser(match.receiverId.toString(), 'match:accepted', {
    ...acceptPayload,
    ...(requesterUser ? { counterparty: requesterUser.toPublicProfile() } : {}),
  });
  emitGlobal('broadcast:closed', {
    requestId: claimedRequesterReq._id.toString(),
    winningMatchId: match._id.toString(),
    winnerUserId: params.acceptor._id.toString(),
    reason: 'Another nearby FlipZo peer just claimed this request!',
  });

  await createAndDispatchNotification({
    userId: match.requesterId,
    type: 'MATCH_ACCEPTED',
    title: 'Nearby match accepted!',
    body: `${params.acceptor.name} accepted your ₹${match.agreedAmount.toLocaleString('en-IN')} request (~${distanceKm} km away). Share your 4-digit Meetup OTP only when you meet.`,
    data: acceptPayload,
  });

  await recordAuditLog({
    actorId: params.acceptor._id,
    action: 'BROADCAST_REQUEST_ACCEPTED',
    targetType: 'Match',
    targetId: match._id.toString(),
    metadata: { agreedAmount: match.agreedAmount, requestId: params.requestId },
  });

  return { match, exchangeRecord };
}

export async function cleanupBroadcastOffersAndNotify(params: {
  requestId: string;
  winningMatchId?: string;
  winnerUserId?: string;
  reason?: string;
}): Promise<void> {
  const { requestId, winningMatchId, winnerUserId, reason } = params;
  const offerTag = `BROADCAST_OFFER:${requestId}`;

  // Reject any remaining PENDING offers tied to this broadcast request
  const losingMatches = await Match.find({
    ...(winningMatchId ? { _id: { $ne: new Types.ObjectId(winningMatchId) } } : {}),
    receiverRequestId: new Types.ObjectId(requestId),
    status: 'PENDING',
  }).select('_id requesterId requesterRequestId');

  if (losingMatches.length > 0) {
    await Match.updateMany(
      { _id: { $in: losingMatches.map((m) => m._id) }, status: 'PENDING' },
      { $set: { status: 'REJECTED' } }
    );
    for (const lm of losingMatches) {
      emitToUser(lm.requesterId.toString(), 'broadcast:closed', {
        requestId,
        winningMatchId,
        winnerUserId,
        takenByOther: true,
        reason: reason || 'Requester selected another nearby FlipZo peer!',
      });
    }
  }

  // Cancel any temporary auto-created SEARCHING offer placeholder requests tied to this broadcast
  await ExchangeRequest.updateMany(
    {
      note: offerTag,
      status: 'SEARCHING',
    },
    { $set: { status: 'CANCELLED' } }
  );

  emitGlobal('broadcast:closed', {
    requestId,
    winningMatchId,
    winnerUserId,
    takenByOther: Boolean(winningMatchId),
    reason: reason || 'This nearby request has already been matched.',
  });
}

/**
 * inDrive / Rapido offer-picker responder flow:
 * Multiple nearby online peers can respond "I'm Ready" on a broadcast request without locking out
 * other candidates. Each creates a PENDING offer so the requester can review & pick 1 peer.
 */
export async function respondToBroadcastRequest(params: {
  acceptor: IUser;
  requestId: string;
  latitude?: number;
  longitude?: number;
  areaLabel?: string;
}) {
  await expireStaleRequestsAndMatches();
  const now = new Date();

  const targetReq = await ExchangeRequest.findOne({
    _id: params.requestId,
    status: 'SEARCHING',
    expiresAt: { $gt: now },
  });

  if (!targetReq) {
    throw new AppError(
      'This nearby request has already been matched, cancelled, or expired.',
      409,
      'REQUEST_ALREADY_MATCHED'
    );
  }

  if (targetReq.userId.toString() === params.acceptor._id.toString()) {
    throw new AppError('You cannot respond to your own request.', 400, 'SELF_MATCH_FORBIDDEN');
  }

  const requesterUser = await User.findById(targetReq.userId);
  if (!requesterUser || requesterUser.accountStatus !== 'ACTIVE') {
    throw new AppError('Requester account is unavailable.', 409, 'USER_UNAVAILABLE');
  }

  const isBlocked =
    params.acceptor.blockedUsers.some((id) => id.toString() === requesterUser._id.toString()) ||
    requesterUser.blockedUsers.some((id) => id.toString() === params.acceptor._id.toString());
  if (isBlocked) {
    throw new AppError('Cannot respond to this user.', 403, 'USER_BLOCKED');
  }

  await assertUsersCanMatch(
    requesterUser,
    params.acceptor,
    targetReq.amount,
    params.acceptor._id
  );

  // Return cleanly if this peer already sent a live PENDING offer for this broadcast
  const existingOffer = await Match.findOne({
    requesterId: params.acceptor._id,
    receiverId: requesterUser._id,
    receiverRequestId: targetReq._id,
    status: 'PENDING',
    expiresAt: { $gt: now },
  });

  const accCoords: [number, number] =
    params.longitude !== undefined && params.latitude !== undefined
      ? [params.longitude, params.latitude]
      : params.acceptor.currentLocation?.coordinates || targetReq.location.coordinates;

  if (params.latitude !== undefined && params.longitude !== undefined) {
    params.acceptor.currentLocation = { type: 'Point', coordinates: accCoords };
    params.acceptor.lastLocationAt = now;
    if (params.areaLabel) params.acceptor.currentAreaLabel = params.areaLabel;
    await params.acceptor.save();
  }

  const distanceKm = haversineDistanceKm(targetReq.location.coordinates, accCoords);
  const etaMinutes = Math.max(2, Math.round(distanceKm * 12));

  if (existingOffer) {
    return {
      match: existingOffer,
      alreadySent: true,
      distanceKm,
      etaMinutes,
    };
  }

  // Cancel any orphaned auto-created offer placeholder belonging to this responder if its target ended
  const staleOfferReq = await ExchangeRequest.findOne({
    userId: params.acceptor._id,
    status: 'SEARCHING',
    note: { $regex: /^BROADCAST_OFFER:/ },
  });
  if (staleOfferReq) {
    const prevTargetId = staleOfferReq.note?.replace('BROADCAST_OFFER:', '') || '';
    const stillActiveTarget =
      Types.ObjectId.isValid(prevTargetId) &&
      (await ExchangeRequest.exists({
        _id: new Types.ObjectId(prevTargetId),
        status: 'SEARCHING',
        expiresAt: { $gt: now },
      }));
    const hasPendingOnPrev = await Match.exists({
      requesterRequestId: staleOfferReq._id,
      status: 'PENDING',
      expiresAt: { $gt: now },
    });
    if (!stillActiveTarget || !hasPendingOnPrev) {
      staleOfferReq.status = 'CANCELLED';
      await staleOfferReq.save();
    }
  }

  const oppositeDir = getOppositeDirection(targetReq.direction);
  let acceptorReq = await ExchangeRequest.findOne({
    userId: params.acceptor._id,
    status: 'SEARCHING',
    expiresAt: { $gt: now },
  });

  if (!acceptorReq) {
    const newId = new Types.ObjectId();
    acceptorReq = await ExchangeRequest.create({
      _id: newId,
      userId: params.acceptor._id,
      direction: oppositeDir,
      amount: targetReq.amount,
      minimumMatchAmount: targetReq.amount,
      maximumMatchAmount: targetReq.amount,
      allowPartialMatch: false,
      location: { type: 'Point', coordinates: accCoords },
      approximateLocation: {
        type: 'Point',
        coordinates: approximateCoordinates(accCoords[0], accCoords[1], newId.toString()),
      },
      areaLabel:
        params.areaLabel ||
        params.acceptor.currentAreaLabel ||
        params.acceptor.preferredMeetupArea ||
        'Nearby area',
      searchRadiusKm: targetReq.searchRadiusKm,
      status: 'SEARCHING',
      note: `BROADCAST_OFFER:${targetReq._id.toString()}`,
      expiresAt: targetReq.expiresAt,
    });
  }

  const score = computeMatchScore({
    requesterAmount: targetReq.amount,
    agreedAmount: targetReq.amount,
    compatibilityType: 'EXACT',
    distanceKm,
    maxRadiusKm: targetReq.searchRadiusKm,
    candidateUser: params.acceptor,
  });

  // Note: requesterId = acceptor (helper offering), receiverId = requesterUser (picks 1 winner!)
  const match = await Match.create({
    requesterId: params.acceptor._id,
    receiverId: requesterUser._id,
    requesterRequestId: acceptorReq._id,
    receiverRequestId: targetReq._id,
    requestIds: [acceptorReq._id, targetReq._id],
    direction: targetReq.direction,
    agreedAmount: targetReq.amount,
    distanceKm,
    matchScore: score.total,
    scoreBreakdown: score.breakdown,
    status: 'PENDING',
    expiresAt: targetReq.expiresAt,
  });

  const offerPayload = {
    matchId: match._id.toString(),
    requestId: targetReq._id.toString(),
    peer: params.acceptor.toPublicProfile(),
    direction: targetReq.direction,
    amount: targetReq.amount,
    distanceKm,
    etaMinutes,
    matchScore: score.total,
    areaLabel:
      params.areaLabel ||
      params.acceptor.currentAreaLabel ||
      params.acceptor.preferredMeetupArea ||
      'Nearby zone',
    createdAt: match.createdAt,
  };

  emitToUser(requesterUser._id.toString(), 'broadcast:offer_received', offerPayload);
  emitToUser(requesterUser._id.toString(), 'match:invitation', {
    matchId: match._id.toString(),
    requester: params.acceptor.toPublicProfile(),
    direction: targetReq.direction,
    agreedAmount: targetReq.amount,
    distanceKm,
    etaMinutes,
    matchScore: score.total,
    areaLabel: offerPayload.areaLabel,
  });

  await createAndDispatchNotification({
    userId: requesterUser._id,
    type: 'MATCH_REQUEST_RECEIVED',
    title: `${params.acceptor.name} is ready for ₹${targetReq.amount.toLocaleString('en-IN')}!`,
    body: `${params.acceptor.name} (${distanceKm.toFixed(1)} km away) accepted your request. Tap to pick your match!`,
    data: { matchId: match._id.toString(), requestId: targetReq._id.toString() },
  });

  return { match, alreadySent: false, distanceKm, etaMinutes };
}

/**
 * Atomically accepts a PENDING 1-to-1 match invitation, claims both ExchangeRequests,
 * generates the 4-digit Rapido Meetup OTP, and creates the ExchangeRecord.
 */
export async function acceptMatchInvitation(params: {
  receiverId: string;
  matchId: string;
}) {
  await expireStaleRequestsAndMatches();
  const now = new Date();

  const pendingMatch = await Match.findOne({
    _id: params.matchId,
    receiverId: new Types.ObjectId(params.receiverId),
    status: 'PENDING',
    expiresAt: { $gt: now },
  });

  if (!pendingMatch) {
    throw new AppError(
      'This match invitation has already been processed, expired, or does not belong to you.',
      409,
      'MATCH_UNAVAILABLE'
    );
  }

  const [requesterUser, receiverUser] = await Promise.all([
    User.findById(pendingMatch.requesterId),
    User.findById(pendingMatch.receiverId),
  ]);
  if (!requesterUser || !receiverUser) {
    throw new AppError('Match participant not found.', 404, 'USER_NOT_FOUND');
  }
  await assertUsersCanMatch(
    requesterUser,
    receiverUser,
    pendingMatch.agreedAmount,
    receiverUser._id
  );

  const meetupOtp = generateNumericOtp(4);

  const match = await Match.findOneAndUpdate(
    {
      _id: params.matchId,
      receiverId: new Types.ObjectId(params.receiverId),
      status: 'PENDING',
      expiresAt: { $gt: now },
    },
    {
      $set: {
        status: 'ACCEPTED',
        acceptedAt: now,
        meetupOtpCode: meetupOtp,
        meetupOtpHash: hashToken(meetupOtp),
        meetupOtpVerified: false,
        meetupOtpAttempts: 0,
      },
    },
    { new: true }
  );

  if (!match) {
    throw new AppError(
      'This match invitation has already been processed, expired, or does not belong to you.',
      409,
      'MATCH_UNAVAILABLE'
    );
  }

  const reqClaim1 = await ExchangeRequest.findOneAndUpdate(
    {
      _id: match.requesterRequestId,
      status: 'SEARCHING',
      expiresAt: { $gt: now },
    },
    { $set: { status: 'MATCHED' } },
    { new: true }
  );

  if (!reqClaim1) {
    await Match.updateOne({ _id: match._id }, { $set: { status: 'EXPIRED' } });
    throw new AppError(
      'The requester is no longer searching or matched with someone else.',
      409,
      'REQUEST_ALREADY_MATCHED'
    );
  }

  const reqClaim2 = await ExchangeRequest.findOneAndUpdate(
    {
      _id: match.receiverRequestId,
      status: 'SEARCHING',
      expiresAt: { $gt: now },
    },
    { $set: { status: 'MATCHED' } },
    { new: true }
  );

  if (!reqClaim2) {
    await ExchangeRequest.updateOne(
      { _id: match.requesterRequestId, status: 'MATCHED' },
      { $set: { status: 'SEARCHING' } }
    );
    await Match.updateOne({ _id: match._id }, { $set: { status: 'EXPIRED' } });
    throw new AppError(
      'Your exchange request is no longer active or already matched.',
      409,
      'REQUEST_ALREADY_MATCHED'
    );
  }

  const competing = await Match.find({
    _id: { $ne: match._id },
    status: 'PENDING',
    $or: [
      { requesterRequestId: { $in: [match.requesterRequestId, match.receiverRequestId] } },
      { receiverRequestId: { $in: [match.requesterRequestId, match.receiverRequestId] } },
    ],
  });

  if (competing.length > 0) {
    await Match.updateMany(
      { _id: { $in: competing.map((c) => c._id) }, status: 'PENDING' },
      { $set: { status: 'EXPIRED' } }
    );
    for (const c of competing) {
      emitToUser(c.requesterId.toString(), 'match:expired', { matchId: c._id.toString() });
      emitToUser(c.receiverId.toString(), 'match:expired', { matchId: c._id.toString() });
    }
  }

  const exchangeCode = `FZ-${new Date().getFullYear()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
  const exchangeRecord = await ExchangeRecord.create({
    exchangeCode,
    matchId: match._id,
    participants: [match.requesterId, match.receiverId],
    agreedAmount: match.agreedAmount,
    direction: match.direction,
    completionStatus: 'ACCEPTED',
    meetupOtpVerified: false,
    participantConfirmations: [
      { userId: match.requesterId, confirmed: false, statement: '' },
      { userId: match.receiverId, confirmed: false, statement: '' },
    ],
  });

  await Message.create({
    matchId: match._id,
    senderId: match.receiverId,
    messageType: 'SYSTEM',
    message:
      'Match accepted! Coordinate a busy public daylight meetup spot. Verify the 4-digit Meetup OTP face-to-face before exchanging Cash & UPI.',
    readBy: [],
  });

  const [reqUserDoc, recUserDoc] = await Promise.all([
    User.findById(match.requesterId),
    User.findById(match.receiverId),
  ]);
  const acceptPayload = {
    matchId: match._id.toString(),
    exchangeRecordId: exchangeRecord._id.toString(),
    exchangeCode: exchangeRecord.exchangeCode,
    agreedAmount: match.agreedAmount,
    direction: match.direction,
    distanceKm: match.distanceKm,
    etaMinutes: Math.max(2, Math.round(match.distanceKm * 12)),
  };

  emitToUser(match.requesterId.toString(), 'match:accepted', {
    ...acceptPayload,
    ...(recUserDoc ? { counterparty: recUserDoc.toPublicProfile() } : {}),
  });
  emitToUser(match.receiverId.toString(), 'match:accepted', {
    ...acceptPayload,
    ...(reqUserDoc ? { counterparty: reqUserDoc.toPublicProfile() } : {}),
  });

  await createAndDispatchNotification({
    userId: match.requesterId,
    type: 'MATCH_ACCEPTED',
    title: 'Request accepted!',
    body: `Your ₹${match.agreedAmount.toLocaleString('en-IN')} match has been accepted. Share your 4-digit Meetup OTP when you meet.`,
    data: acceptPayload,
  });

  await recordAuditLog({
    actorId: params.receiverId,
    action: 'MATCH_ACCEPTED',
    targetType: 'Match',
    targetId: match._id.toString(),
    metadata: { agreedAmount: match.agreedAmount },
  });

  await Promise.all([
    cleanupBroadcastOffersAndNotify({
      requestId: match.receiverRequestId.toString(),
      winningMatchId: match._id.toString(),
      winnerUserId: match.requesterId.toString(),
      reason: 'Requester chose another nearby peer for this swap!',
    }),
    cleanupBroadcastOffersAndNotify({
      requestId: match.requesterRequestId.toString(),
      winningMatchId: match._id.toString(),
      winnerUserId: match.receiverId.toString(),
      reason: 'This peer just matched with someone else!',
    }),
  ]);

  return { match, exchangeRecord };
}

/**
 * Rapido-style 4-digit Meetup OTP verification by the acceptor when meeting offline.
 */
export async function verifyMeetupOtp(params: {
  userId: string;
  matchId: string;
  otp: string;
  latitude?: number;
  longitude?: number;
  ipAddress?: string;
}) {
  const match = await Match.findById(params.matchId).select('+meetupOtpHash +meetupOtpCode');
  if (!match) {
    throw new AppError('Match not found.', 404, 'MATCH_NOT_FOUND');
  }

  const isParticipant =
    match.requesterId.toString() === params.userId ||
    match.receiverId.toString() === params.userId;
  if (!isParticipant) {
    throw new AppError('Not authorized for this match.', 403, 'FORBIDDEN');
  }
  await assertUsersNotBlocked(match.requesterId, match.receiverId);
  if (match.status !== 'ACCEPTED') {
    throw new AppError('Meetup OTP can only be verified on an accepted match.', 400, 'INVALID_STATE');
  }
  if (match.meetupOtpVerified) {
    return { verified: true, alreadyVerified: true };
  }
  if (match.receiverId.toString() !== params.userId) {
    throw new AppError(
      'Only the accepting peer enters the 4-digit Meetup OTP shared by the requester.',
      403,
      'RECEIVER_MUST_VERIFY_OTP'
    );
  }
  if (params.latitude !== undefined && params.longitude !== undefined) {
    const actor = await User.findById(params.userId);
    if (actor) {
      await validateAndUpdateUserLocation({
        user: actor,
        latitude: params.latitude,
        longitude: params.longitude,
        ipAddress: params.ipAddress,
      });
    }
  }
  const distanceMeters = await assertMeetupGeofence({
    requesterId: match.requesterId,
    receiverId: match.receiverId,
    requestIds: match.requestIds,
    softWarn: !isStrictExchangeMode(),
  });
  const distanceWarning =
    distanceMeters !== null && distanceMeters > 200
      ? `Distance notice: GPS shows ~${(distanceMeters / 1000).toFixed(1)} km apart (${distanceMeters}m). Only share/enter cash & UPI after meeting in person.`
      : undefined;
  if (match.meetupOtpAttempts >= 5) {
    throw new AppError(
      'Maximum Meetup OTP attempts reached. Please cancel or raise a safety report if needed.',
      429,
      'OTP_ATTEMPTS_EXCEEDED'
    );
  }

  if (!match.meetupOtpHash || hashToken(params.otp.trim()) !== match.meetupOtpHash) {
    match.meetupOtpAttempts += 1;
    await match.save();
    if (match.meetupOtpAttempts === 5) {
      await applySuspiciousFlagAndAutoSuspend({
        targetUserId: new Types.ObjectId(params.userId),
        actorId: new Types.ObjectId(params.userId),
        auditAction: 'OTP_BRUTEFORCE_FLAG',
        targetType: 'Match',
        targetId: match._id.toString(),
        metadata: { attempts: match.meetupOtpAttempts },
      });
    }
    throw new AppError(
      `Invalid Meetup OTP. ${Math.max(0, 5 - match.meetupOtpAttempts)} attempt(s) remaining.`,
      400,
      'INVALID_MEETUP_OTP'
    );
  }

  const now = new Date();
  match.meetupOtpVerified = true;
  match.meetupOtpVerifiedAt = now;
  await match.save();

  await ExchangeRecord.updateOne(
    { matchId: match._id },
    {
      $set: {
        meetupOtpVerified: true,
        meetupOtpVerifiedAt: now,
        completionStatus: 'EXCHANGE_IN_PROGRESS',
      },
    }
  );

  await Message.create({
    matchId: match._id,
    senderId: new Types.ObjectId(params.userId),
    messageType: 'SYSTEM',
    message:
      '4-digit Meetup OTP verified! Both peers confirmed meeting face-to-face. You may now complete your Cash ↔ UPI exchange.',
    readBy: [],
  });

  emitToMatchRoom(match._id.toString(), 'match:otp_verified', {
    matchId: match._id.toString(),
    meetupOtpVerifiedAt: now,
  });
  emitToUser(match.requesterId.toString(), 'match:otp_verified', {
    matchId: match._id.toString(),
    meetupOtpVerifiedAt: now,
  });
  emitToUser(match.receiverId.toString(), 'match:otp_verified', {
    matchId: match._id.toString(),
    meetupOtpVerifiedAt: now,
  });

  await recordAuditLog({
    actorId: params.userId,
    action: 'MEETUP_OTP_VERIFIED',
    targetType: 'Match',
    targetId: match._id.toString(),
  });

  return { verified: true, alreadyVerified: false, ...(distanceWarning ? { distanceWarning } : {}) };
}

export async function rejectMatchInvitation(params: {
  receiverId: string;
  matchId: string;
}) {
  const match = await Match.findOneAndUpdate(
    {
      _id: params.matchId,
      receiverId: new Types.ObjectId(params.receiverId),
      status: 'PENDING',
    },
    { $set: { status: 'REJECTED' } },
    { new: true }
  );

  if (!match) {
    throw new AppError('Match invitation not found or already resolved.', 404, 'MATCH_NOT_FOUND');
  }

  emitToUser(match.requesterId.toString(), 'match:rejected', {
    matchId: match._id.toString(),
  });

  await createAndDispatchNotification({
    userId: match.requesterId,
    type: 'MATCH_REJECTED',
    title: 'Match declined',
    body: 'That user declined the match invitation. You can select another nearby match.',
    data: { matchId: match._id.toString() },
  });

  return match;
}

export async function cancelMatchByParticipant(params: {
  userId: string;
  matchId: string;
  reason?: string;
}) {
  const userObjId = new Types.ObjectId(params.userId);
  const match = await Match.findOne({
    _id: params.matchId,
    $or: [{ requesterId: userObjId }, { receiverId: userObjId }],
    status: { $in: ['PENDING', 'ACCEPTED'] },
  });

  if (!match) {
    throw new AppError('Active match not found or cannot be cancelled.', 404, 'MATCH_NOT_FOUND');
  }

  const wasAccepted = match.status === 'ACCEPTED';
  match.status = 'CANCELLED';
  match.cancelledBy = userObjId;
  match.cancellationReason = params.reason || 'Cancelled by participant';
  await match.save();

  if (wasAccepted) {
    await ExchangeRecord.updateOne(
      { matchId: match._id, completionStatus: { $nin: ['COMPLETED', 'DISPUTED'] } },
      { $set: { completionStatus: 'CANCELLED' } }
    );

    await ExchangeRequest.updateMany(
      { _id: { $in: match.requestIds }, status: 'MATCHED' },
      { $set: { status: 'CANCELLED' } }
    );

    const actorUser = await User.findById(userObjId);
    if (actorUser) {
      actorUser.reputation.cancelledExchanges += 1;
      const windowCutoff = new Date(Date.now() - REPEAT_CANCEL_WINDOW_HOURS * 60 * 60 * 1000);
      const recentCancels = [
        ...(actorUser.recentCancelTimestamps || []).filter((ts) => ts > windowCutoff),
        new Date(),
      ];
      actorUser.recentCancelTimestamps = recentCancels;
      if (recentCancels.length >= 2) {
        actorUser.cancelCooldownUntil = new Date(
          Date.now() + REPEAT_CANCEL_COOLDOWN_HOURS * 60 * 60 * 1000
        );
        await createAndDispatchNotification({
          userId: actorUser._id,
          type: 'SAFETY_UPDATE',
          title: `${REPEAT_CANCEL_COOLDOWN_HOURS}h Repeat-Cancel Cooldown Active`,
          body: `You cancelled ${recentCancels.length} accepted meetups within 24 hours. New requests are paused for ${REPEAT_CANCEL_COOLDOWN_HOURS} hours.`,
          data: { matchId: match._id.toString() },
        });
      }
      await actorUser.save();
    }

    await Message.create({
      matchId: match._id,
      senderId: userObjId,
      messageType: 'SYSTEM',
      message: `This match was cancelled${params.reason ? `: ${params.reason}` : '.'}`,
      readBy: [],
    });
  }

  const otherUserId =
    match.requesterId.toString() === params.userId
      ? match.receiverId.toString()
      : match.requesterId.toString();

  emitToUser(otherUserId, 'match:cancelled', {
    matchId: match._id.toString(),
    reason: match.cancellationReason,
  });

  await createAndDispatchNotification({
    userId: otherUserId,
    type: 'MATCH_CANCELLED',
    title: 'Match cancelled',
    body: `The ₹${match.agreedAmount.toLocaleString('en-IN')} match was cancelled by your counterparty.`,
    data: { matchId: match._id.toString() },
  });

  await recordAuditLog({
    actorId: params.userId,
    action: 'MATCH_CANCELLED',
    targetType: 'Match',
    targetId: match._id.toString(),
    metadata: { reason: match.cancellationReason },
  });

  return match;
}
