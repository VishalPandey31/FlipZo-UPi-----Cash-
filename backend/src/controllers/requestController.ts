import { Request, Response } from 'express';
import { Types } from 'mongoose';
import { z } from 'zod';
import { env } from '../config/env.js';
import { ExchangeRequest } from '../models/ExchangeRequest.js';
import { Match } from '../models/Match.js';
import { IUser, User } from '../models/User.js';
import {
  acceptBroadcastRequest,
  cleanupBroadcastOffersAndNotify,
  expireStaleRequestsAndMatches,
  findCompatibleMatchesForRequest,
  findNearbyOnlinePeersForRequest,
  notifyNearbyCompatibleUsers,
  respondToBroadcastRequest,
} from '../services/matchingService.js';
import { recordAuditLog } from '../services/auditService.js';
import { assertUserCanTransact } from '../services/fraudGuard.js';
import { broadcastLiveUserLocation } from '../services/realtimeLocation.js';
import {
  classifyDispatchRing,
  encodeGeohash,
  estimateMeetupEtaMinutes,
} from '../services/spatialDispatch.js';
import { AppError } from '../utils/AppError.js';
import { approximateCoordinates } from '../utils/security.js';

const MAX_SUPPORTED_RADIUS_KM = Math.max(env.MAX_SEARCH_RADIUS_KM, 250);

export const createExchangeRequestSchema = z.object({
  direction: z.enum(['CASH_TO_UPI', 'UPI_TO_CASH']),
  amount: z.coerce
    .number()
    .int('Amount must be a whole rupee value')
    .min(env.MIN_EXCHANGE_AMOUNT, `Minimum amount is ₹${env.MIN_EXCHANGE_AMOUNT}`)
    .max(env.MAX_EXCHANGE_AMOUNT, `Maximum amount is ₹${env.MAX_EXCHANGE_AMOUNT}`),
  allowPartialMatch: z.boolean().default(false),
  minimumMatchAmount: z.coerce.number().int().positive().optional(),
  maximumMatchAmount: z.coerce.number().int().positive().optional(),
  latitude: z.coerce.number().min(-90).max(90),
  longitude: z.coerce.number().min(-180).max(180),
  areaLabel: z.string().trim().min(2).max(120).default('Nearby area'),
  searchRadiusKm: z.coerce
    .number()
    .min(0.5)
    .max(MAX_SUPPORTED_RADIUS_KM, `Max radius is ${MAX_SUPPORTED_RADIUS_KM} km`)
    .default(env.DEFAULT_SEARCH_RADIUS_KM),
  expiryMinutes: z.coerce
    .number()
    .int()
    .min(5)
    .max(180)
    .default(env.DEFAULT_REQUEST_EXPIRY_MINUTES),
  note: z.string().trim().max(240).optional(),
});

export const updateRadiusSchema = z.object({
  searchRadiusKm: z.coerce.number().min(0.5).max(MAX_SUPPORTED_RADIUS_KM),
});

export const updateRequestLocationSchema = z.object({
  latitude: z.coerce.number().min(-90).max(90),
  longitude: z.coerce.number().min(-180).max(180),
  areaLabel: z.string().trim().min(2).max(120).optional(),
});

export const acceptBroadcastSchema = z.object({
  latitude: z.coerce.number().min(-90).max(90).optional(),
  longitude: z.coerce.number().min(-180).max(180).optional(),
  areaLabel: z.string().trim().max(120).optional(),
});

export async function createExchangeRequest(req: Request, res: Response): Promise<void> {
  const body = req.body as z.infer<typeof createExchangeRequestSchema>;
  const user = req.user!;

  if (!user.isAvailable) {
    throw new AppError(
      'You are currently Offline. Turn ON the Online toggle to search for nearby Cash ↔ UPI peers.',
      400,
      'USER_OFFLINE'
    );
  }

  await assertUserCanTransact(user, body.amount);
  await expireStaleRequestsAndMatches();

  // Cancel any stale active searching request if user creates a new one, or enforce single active request
  const activeExisting = await ExchangeRequest.findOne({
    userId: user._id,
    status: 'SEARCHING',
    expiresAt: { $gt: new Date() },
  });

  if (activeExisting) {
    throw new AppError(
      'You already have an active searching request. Cancel or complete it before creating another.',
      409,
      'ACTIVE_REQUEST_EXISTS',
      { existingRequestId: activeExisting._id.toString() }
    );
  }

  const minAmt = body.allowPartialMatch
    ? Math.min(body.minimumMatchAmount || Math.max(env.MIN_EXCHANGE_AMOUNT, Math.floor(body.amount * 0.25)), body.amount)
    : body.amount;
  const maxAmt = body.allowPartialMatch
    ? Math.max(body.maximumMatchAmount || body.amount, body.amount)
    : body.amount;

  const tempId = new Types.ObjectId();
  const approxCoords = approximateCoordinates(body.longitude, body.latitude, tempId.toString());

  let newRequest;
  try {
    newRequest = await ExchangeRequest.create({
      _id: tempId,
      userId: user._id,
      direction: body.direction,
      amount: body.amount,
      minimumMatchAmount: minAmt,
      maximumMatchAmount: maxAmt,
      allowPartialMatch: body.allowPartialMatch,
      location: {
        type: 'Point',
        coordinates: [body.longitude, body.latitude],
      },
      approximateLocation: {
        type: 'Point',
        coordinates: approxCoords,
      },
      areaLabel: body.areaLabel,
      searchRadiusKm: body.searchRadiusKm,
      status: 'SEARCHING',
      note: body.note || '',
      expiresAt: new Date(Date.now() + body.expiryMinutes * 60 * 1000),
    });
  } catch (err) {
    if ((err as { code?: number })?.code === 11000) {
      throw new AppError(
        'You already have an active searching request. Cancel or complete it before creating another.',
        409,
        'ACTIVE_REQUEST_EXISTS'
      );
    }
    throw err;
  }

  // Ensure user is marked available & save live location for Rapido peer radar
  user.currentLocation = {
    type: 'Point',
    coordinates: [body.longitude, body.latitude],
  };
  user.currentAreaLabel = body.areaLabel;
  user.lastLocationAt = new Date();
  user.lastActiveAt = new Date();
  if (!user.isAvailable) {
    user.isAvailable = true;
  }
  await user.save();

  // Run spatial matching + broadcast to nearby compatible & online FlipZo users without duplicate queries
  const t0 = Date.now();
  const candidates = await findCompatibleMatchesForRequest(newRequest, user);
  const nearbyPeers = await findNearbyOnlinePeersForRequest(
    newRequest,
    user,
    candidates.map((c) => c.user.id)
  );
  await Promise.all([
    notifyNearbyCompatibleUsers(newRequest, user, { candidates, nearbyPeers }),
    recordAuditLog({
      actorId: user._id,
      action: 'EXCHANGE_REQUEST_CREATED',
      targetType: 'ExchangeRequest',
      targetId: newRequest._id.toString(),
      metadata: { direction: body.direction, amount: body.amount, radiusKm: body.searchRadiusKm },
      ipAddress: req.ip,
    }),
  ]);
  const dispatchLatencyMs = Math.max(1, Date.now() - t0);
  const allEtas = [...candidates.map((c) => c.etaMinutes), ...nearbyPeers.map((p) => p.etaMinutes)];
  const createDispatchTelemetry = {
    geohashCell: encodeGeohash(body.latitude, body.longitude, 6),
    scannedRadiusKm: newRequest.searchRadiusKm,
    activeRingLabel: classifyDispatchRing(newRequest.searchRadiusKm).label,
    compatibleCount: candidates.length,
    nearbyAlertedCount: nearbyPeers.length,
    closestEtaMinutes: allEtas.length > 0 ? Math.min(...allEtas) : null,
    dispatchLatencyMs,
  };

  res.status(201).json({
    success: true,
    data: {
      request: {
        id: newRequest._id.toString(),
        direction: newRequest.direction,
        amount: newRequest.amount,
        minimumMatchAmount: newRequest.minimumMatchAmount,
        maximumMatchAmount: newRequest.maximumMatchAmount,
        allowPartialMatch: newRequest.allowPartialMatch,
        approximateLocation: newRequest.approximateLocation.coordinates,
        areaLabel: newRequest.areaLabel,
        searchRadiusKm: newRequest.searchRadiusKm,
        status: newRequest.status,
        note: newRequest.note,
        expiresAt: newRequest.expiresAt,
        createdAt: newRequest.createdAt,
      },
      candidates,
      nearbyPeers,
      dispatchTelemetry: createDispatchTelemetry,
    },
  });
}

export async function getMyRequests(req: Request, res: Response): Promise<void> {
  await expireStaleRequestsAndMatches();
  const statusFilter = req.query.status as string | undefined;

  const query: Record<string, unknown> = { userId: req.user!._id };
  if (statusFilter) {
    query.status = statusFilter;
  }

  const requests = await ExchangeRequest.find(query)
    .sort({ createdAt: -1 })
    .limit(30)
    .select('-location'); // Never unnecessarily return exact raw coordinates

  res.json({
    success: true,
    data: {
      requests: requests.map((r) => ({
        id: r._id.toString(),
        direction: r.direction,
        amount: r.amount,
        minimumMatchAmount: r.minimumMatchAmount,
        maximumMatchAmount: r.maximumMatchAmount,
        allowPartialMatch: r.allowPartialMatch,
        approximateLocation: r.approximateLocation.coordinates,
        areaLabel: r.areaLabel,
        searchRadiusKm: r.searchRadiusKm,
        status: r.status,
        note: r.note,
        expiresAt: r.expiresAt,
        createdAt: r.createdAt,
      })),
    },
  });
}

export async function getActiveRequestAndMatches(req: Request, res: Response): Promise<void> {
  await expireStaleRequestsAndMatches();
  const activeRequest = await ExchangeRequest.findOne({
    userId: req.user!._id,
    status: 'SEARCHING',
    expiresAt: { $gt: new Date() },
  }).sort({ createdAt: -1 });

  if (!activeRequest) {
    res.json({
      success: true,
      data: { request: null, candidates: [], nearbyPeers: [], incomingOffers: [] },
    });
    return;
  }

  const t0 = Date.now();
  const [candidates, pendingOfferDocs] = await Promise.all([
    findCompatibleMatchesForRequest(activeRequest, req.user!),
    Match.find({
      receiverRequestId: activeRequest._id,
      receiverId: req.user!._id,
      status: 'PENDING',
      expiresAt: { $gt: new Date() },
    })
      .sort({ matchScore: -1, createdAt: 1 })
      .populate('requesterId'),
  ]);
  const incomingOffers = pendingOfferDocs.map((m) => {
    const peerUser = m.requesterId as unknown as IUser;
    return {
      matchId: m._id.toString(),
      requestId: activeRequest._id.toString(),
      peer: peerUser.toPublicProfile(),
      direction: m.direction,
      amount: m.agreedAmount,
      distanceKm: m.distanceKm,
      etaMinutes: estimateMeetupEtaMinutes(m.distanceKm),
      matchScore: m.matchScore,
      areaLabel: peerUser.currentAreaLabel || peerUser.preferredMeetupArea || 'Nearby zone',
      createdAt: m.createdAt,
    };
  });
  const nearbyPeers = await findNearbyOnlinePeersForRequest(
    activeRequest,
    req.user!,
    candidates.map((c) => c.user.id)
  );
  const dispatchLatencyMs = Math.max(1, Date.now() - t0);
  const allEtas = [...candidates.map((c) => c.etaMinutes), ...nearbyPeers.map((p) => p.etaMinutes)];
  const [reqLng, reqLat] = activeRequest.approximateLocation.coordinates;
  const activeDispatchTelemetry = {
    geohashCell: encodeGeohash(reqLat, reqLng, 6),
    scannedRadiusKm: activeRequest.searchRadiusKm,
    activeRingLabel: classifyDispatchRing(activeRequest.searchRadiusKm).label,
    compatibleCount: candidates.length,
    nearbyAlertedCount: nearbyPeers.length,
    closestEtaMinutes: allEtas.length > 0 ? Math.min(...allEtas) : null,
    dispatchLatencyMs,
  };

  res.json({
    success: true,
    data: {
      request: {
        id: activeRequest._id.toString(),
        direction: activeRequest.direction,
        amount: activeRequest.amount,
        minimumMatchAmount: activeRequest.minimumMatchAmount,
        maximumMatchAmount: activeRequest.maximumMatchAmount,
        allowPartialMatch: activeRequest.allowPartialMatch,
        approximateLocation: activeRequest.approximateLocation.coordinates,
        areaLabel: activeRequest.areaLabel,
        searchRadiusKm: activeRequest.searchRadiusKm,
        status: activeRequest.status,
        note: activeRequest.note,
        expiresAt: activeRequest.expiresAt,
        createdAt: activeRequest.createdAt,
      },
      candidates,
      nearbyPeers,
      incomingOffers,
      dispatchTelemetry: activeDispatchTelemetry,
    },
  });
}

export async function getNearbyBroadcasts(req: Request, res: Response): Promise<void> {
  await expireStaleRequestsAndMatches();
  const user = req.user!;
  const queryLat = req.query.lat !== undefined ? Number(req.query.lat) : undefined;
  const queryLng = req.query.lng !== undefined ? Number(req.query.lng) : undefined;
  const hasQueryCoords =
    typeof queryLat === 'number' &&
    typeof queryLng === 'number' &&
    Number.isFinite(queryLat) &&
    Number.isFinite(queryLng) &&
    (queryLat !== 0 || queryLng !== 0);

  const userCoords = user.currentLocation?.coordinates;
  const hasSavedCoords =
    Array.isArray(userCoords) &&
    userCoords.length === 2 &&
    (userCoords[0] !== 0 || userCoords[1] !== 0);

  const centerCoords: [number, number] | null = hasQueryCoords
    ? [queryLng!, queryLat!]
    : user.isAvailable && hasSavedCoords
      ? [userCoords![0], userCoords![1]]
      : null;

  if (!centerCoords) {
    res.json({ success: true, data: { broadcasts: [], onlinePeers: [] } });
    return;
  }

  const blockedIds = (user.blockedUsers || []).map((id) => new Types.ObjectId(id));
  const now = new Date();
  const rawQueryRadius = req.query.radiusKm !== undefined ? Number(req.query.radiusKm) : undefined;
  const queryRadiusKm =
    typeof rawQueryRadius === 'number' && Number.isFinite(rawQueryRadius)
      ? Math.max(0.5, Math.min(MAX_SUPPORTED_RADIUS_KM, rawQueryRadius))
      : undefined;

  const activeUserReq = await ExchangeRequest.findOne({
    userId: user._id,
    status: 'SEARCHING',
    expiresAt: { $gt: now },
  }).select('searchRadiusKm');

  const viewerRadiusKm = queryRadiusKm ?? activeUserReq?.searchRadiusKm ?? 25;
  const broadcastScanMaxKm = Math.max(viewerRadiusKm, MAX_SUPPORTED_RADIUS_KM);

  const [nearbyRequests, myPendingOffers] = await Promise.all([
    ExchangeRequest.aggregate([
      {
        $geoNear: {
          near: { type: 'Point', coordinates: centerCoords },
          distanceField: 'distanceMeters',
          maxDistance: broadcastScanMaxKm * 1000,
          spherical: true,
          query: {
            status: 'SEARCHING',
            expiresAt: { $gt: now },
            userId: { $nin: [user._id, ...blockedIds] },
            note: { $not: /^BROADCAST_OFFER:/ },
          },
        },
      },
      { $limit: 60 },
    ]),
    Match.find({
      requesterId: user._id,
      status: 'PENDING',
      expiresAt: { $gt: now },
    }).select('receiverRequestId'),
  ]);

  const alreadyRespondedReqIds = new Set(
    myPendingOffers.map((m) => m.receiverRequestId.toString())
  );

  const populated = await ExchangeRequest.populate(nearbyRequests, { path: 'userId' });
  const broadcasts = populated
    .filter((r) => {
      const owner = r.userId as unknown as IUser;
      const distKm =
        Math.round(((r as unknown as { distanceMeters: number }).distanceMeters / 1000) * 100) /
        100;
      const allowedRadiusKm = Math.max(r.searchRadiusKm, queryRadiusKm ?? 0);
      return (
        owner &&
        owner.accountStatus === 'ACTIVE' &&
        !alreadyRespondedReqIds.has(r._id.toString()) &&
        !(owner.blockedUsers || []).some((b) => b.toString() === user._id.toString()) &&
        distKm <= allowedRadiusKm
      );
    })
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
    .map((r) => {
      const owner = r.userId as unknown as IUser;
      const distKm =
        Math.round(((r as unknown as { distanceMeters: number }).distanceMeters / 1000) * 100) / 100;
      const amtFmt = `₹${r.amount.toLocaleString('en-IN')}`;
      return {
        requestId: r._id.toString(),
        requester: owner.toPublicProfile(),
        direction: r.direction,
        amount: r.amount,
        distanceKm: distKm,
        etaMinutes: estimateMeetupEtaMinutes(distKm),
        approximateLocation: r.approximateLocation.coordinates,
        areaLabel: r.areaLabel,
        headline:
          r.direction === 'CASH_TO_UPI'
            ? `You have online ${amtFmt}?`
            : `You have ${amtFmt} Cash?`,
        message:
          r.direction === 'CASH_TO_UPI'
            ? `${owner.name} has ${amtFmt} Cash nearby and needs UPI!`
            : `${owner.name} has online ${amtFmt} UPI nearby and needs Cash!`,
        note: r.note || undefined,
        expiresAt: r.expiresAt,
      };
    });

  // Also include live nearby online FlipZo users who have shared their live location
  const broadcastOwnerIds = broadcasts.map((b) => new Types.ObjectId(b.requester.id));
  const freshSince = new Date(Date.now() - 24 * 60 * 60 * 1000);
  const rawOnlinePeers = await User.aggregate([
    {
      $geoNear: {
        near: { type: 'Point', coordinates: centerCoords },
        distanceField: 'distanceMeters',
        maxDistance: viewerRadiusKm * 1000,
        spherical: true,
        query: {
          _id: { $nin: [user._id, ...blockedIds, ...broadcastOwnerIds] },
          accountStatus: 'ACTIVE',
          isAvailable: true,
          lastLocationAt: { $gte: freshSince },
        },
      },
    },
    { $limit: 30 },
  ]);

  const onlinePeers = rawOnlinePeers
    .filter((u) => {
      const c = (u as { currentLocation?: { coordinates?: [number, number] } }).currentLocation
        ?.coordinates;
      return Array.isArray(c) && (c[0] !== 0 || c[1] !== 0);
    })
    .map((u) => {
      const raw = u as unknown as IUser & { distanceMeters: number };
      const distKm = Math.round((raw.distanceMeters / 1000) * 100) / 100;
      const peerCoords = raw.currentLocation!.coordinates;
      const approx = approximateCoordinates(peerCoords[0], peerCoords[1], raw._id.toString());
      return {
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
        distanceKm: distKm,
        etaMinutes: estimateMeetupEtaMinutes(distKm),
        approximateLocation: approx,
        areaLabel: raw.currentAreaLabel || raw.preferredMeetupArea || 'Nearby FlipZo User',
        lastLocationAt: raw.lastLocationAt,
      };
    });

  res.json({ success: true, data: { broadcasts, onlinePeers } });
}

export async function respondBroadcast(req: Request, res: Response): Promise<void> {
  const requestId = String(req.params.requestId);
  if (!Types.ObjectId.isValid(requestId)) {
    throw new AppError('Invalid request ID.', 400, 'INVALID_ID');
  }
  const body = req.body as z.infer<typeof acceptBroadcastSchema>;
  const result = await respondToBroadcastRequest({
    acceptor: req.user!,
    requestId,
    latitude: body.latitude,
    longitude: body.longitude,
    areaLabel: body.areaLabel,
  });

  res.json({
    success: true,
    data: {
      status: 'PENDING_OFFER',
      alreadySent: result.alreadySent,
      match: {
        id: result.match._id.toString(),
        status: result.match.status,
        agreedAmount: result.match.agreedAmount,
        distanceKm: result.distanceKm,
        etaMinutes: result.etaMinutes,
      },
    },
  });
}

export async function acceptBroadcast(req: Request, res: Response): Promise<void> {
  const requestId = String(req.params.requestId);
  if (!Types.ObjectId.isValid(requestId)) {
    throw new AppError('Invalid request ID.', 400, 'INVALID_ID');
  }
  const body = req.body as z.infer<typeof acceptBroadcastSchema>;
  const result = await acceptBroadcastRequest({
    acceptor: req.user!,
    requestId,
    latitude: body.latitude,
    longitude: body.longitude,
    areaLabel: body.areaLabel,
  });

  res.json({
    success: true,
    data: {
      match: {
        id: result.match._id.toString(),
        status: result.match.status,
        agreedAmount: result.match.agreedAmount,
        meetupOtpVerified: result.match.meetupOtpVerified,
      },
      exchangeRecord: {
        id: result.exchangeRecord._id.toString(),
        exchangeCode: result.exchangeRecord.exchangeCode,
      },
    },
  });
}

export async function rejectBroadcast(_req: Request, res: Response): Promise<void> {
  res.json({ success: true, data: { dismissed: true } });
}

export async function expandRequestRadius(req: Request, res: Response): Promise<void> {
  const { requestId } = req.params;
  const { searchRadiusKm } = req.body as z.infer<typeof updateRadiusSchema>;

  const request = await ExchangeRequest.findOneAndUpdate(
    {
      _id: requestId,
      userId: req.user!._id,
      status: 'SEARCHING',
      expiresAt: { $gt: new Date() },
    },
    { $set: { searchRadiusKm } },
    { new: true }
  );

  if (!request) {
    throw new AppError('Active searching request not found.', 404, 'REQUEST_NOT_FOUND');
  }

  const candidates = await findCompatibleMatchesForRequest(request, req.user!);
  void notifyNearbyCompatibleUsers(request, req.user!).catch(() => undefined);

  res.json({
    success: true,
    data: {
      request: {
        id: request._id.toString(),
        direction: request.direction,
        amount: request.amount,
        searchRadiusKm: request.searchRadiusKm,
        approximateLocation: request.approximateLocation.coordinates,
        areaLabel: request.areaLabel,
        status: request.status,
        expiresAt: request.expiresAt,
      },
      candidates,
    },
  });
}

export async function updateRequestLocation(req: Request, res: Response): Promise<void> {
  const requestId = String(req.params.requestId);
  const { latitude, longitude, areaLabel } = req.body as z.infer<typeof updateRequestLocationSchema>;
  const approxCoords = approximateCoordinates(longitude, latitude, requestId);

  const updateFields: Record<string, unknown> = {
    location: { type: 'Point', coordinates: [longitude, latitude] },
    approximateLocation: { type: 'Point', coordinates: approxCoords },
  };
  if (areaLabel) {
    updateFields.areaLabel = areaLabel;
  }

  const request = await ExchangeRequest.findOneAndUpdate(
    {
      _id: requestId,
      userId: req.user!._id,
      status: 'SEARCHING',
      expiresAt: { $gt: new Date() },
    },
    { $set: updateFields },
    { new: true }
  );

  if (!request) {
    throw new AppError('Active searching request not found.', 404, 'REQUEST_NOT_FOUND');
  }

  const candidates = await findCompatibleMatchesForRequest(request, req.user!);
  void notifyNearbyCompatibleUsers(request, req.user!).catch(() => undefined);
  void broadcastLiveUserLocation({
    userId: req.user!._id.toString(),
    latitude,
    longitude,
    areaLabel: areaLabel || request.areaLabel,
  }).catch(() => undefined);

  res.json({
    success: true,
    data: {
      request: {
        id: request._id.toString(),
        direction: request.direction,
        amount: request.amount,
        searchRadiusKm: request.searchRadiusKm,
        approximateLocation: request.approximateLocation.coordinates,
        areaLabel: request.areaLabel,
        status: request.status,
        expiresAt: request.expiresAt,
      },
      candidates,
    },
  });
}

export async function cancelExchangeRequest(req: Request, res: Response): Promise<void> {
  const { requestId } = req.params;
  const request = await ExchangeRequest.findOneAndUpdate(
    {
      _id: requestId,
      userId: req.user!._id,
      status: 'SEARCHING',
    },
    { $set: { status: 'CANCELLED' } },
    { new: true }
  );

  if (!request) {
    throw new AppError('Active request not found.', 404, 'REQUEST_NOT_FOUND');
  }

  await cleanupBroadcastOffersAndNotify({
    requestId: request._id.toString(),
    reason: 'The requester cancelled their swap request.',
  });

  res.json({
    success: true,
    data: { message: 'Exchange request cancelled.', requestId: request._id.toString() },
  });
}
