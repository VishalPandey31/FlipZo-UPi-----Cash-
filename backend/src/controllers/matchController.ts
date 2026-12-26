import { Request, Response } from 'express';
import { Types } from 'mongoose';
import { z } from 'zod';
import { env } from '../config/env.js';
import { ExchangeRecord } from '../models/ExchangeRecord.js';
import { ExchangeRequest } from '../models/ExchangeRequest.js';
import { Match } from '../models/Match.js';
import { IUser } from '../models/User.js';
import {
  acceptMatchInvitation,
  cancelMatchByParticipant,
  createMatchInvitation,
  expireStaleRequestsAndMatches,
  findCompatibleMatchesForRequest,
  rejectMatchInvitation,
  verifyMeetupOtp,
} from '../services/matchingService.js';
import { resolveParticipantExchangeRole } from '../services/exchangeProofService.js';
import { emitToMatchRoom, emitToUser } from '../socket/index.js';
import {
  findMapboxSafeSpotsAroundMidpoint,
  reverseGeocodeLocation,
  searchIndianPlaces,
} from '../services/mapsService.js';
import { estimateMeetupEtaMinutes } from '../services/spatialDispatch.js';
import { AppError } from '../utils/AppError.js';
import { haversineDistanceKm } from '../utils/security.js';

function isValidCoordPair(coords?: number[]): coords is [number, number] {
  return (
    Array.isArray(coords) &&
    coords.length === 2 &&
    Number.isFinite(coords[0]) &&
    Number.isFinite(coords[1]) &&
    (coords[0] !== 0 || coords[1] !== 0)
  );
}

async function resolveAcceptedMatchCoordinates(params: {
  match: InstanceType<typeof Match>;
  reqUser: IUser;
  recUser: IUser;
  viewerUserId: string;
}): Promise<{
  myLocation?: [number, number];
  peerLocation?: [number, number];
  peerAreaLabel?: string;
  livePeerDistanceKm?: number;
  livePeerEtaMinutes?: number;
  myDistanceToMeetupKm?: number;
  myEtaToMeetupMinutes?: number;
  peerDistanceToMeetupKm?: number;
  peerEtaToMeetupMinutes?: number;
}> {
  const { match, reqUser, recUser, viewerUserId } = params;
  if (!['ACCEPTED', 'DISPUTED', 'COMPLETED'].includes(match.status)) {
    return {};
  }

  const isRequester = reqUser._id.toString() === viewerUserId;
  const meUser = isRequester ? reqUser : recUser;
  const peerUser = isRequester ? recUser : reqUser;

  let myCoords: [number, number] | undefined = isValidCoordPair(meUser.currentLocation?.coordinates)
    ? [meUser.currentLocation!.coordinates[0], meUser.currentLocation!.coordinates[1]]
    : undefined;
  let peerCoords: [number, number] | undefined = isValidCoordPair(peerUser.currentLocation?.coordinates)
    ? [peerUser.currentLocation!.coordinates[0], peerUser.currentLocation!.coordinates[1]]
    : undefined;

  if (!myCoords || !peerCoords) {
    const reqs = await ExchangeRequest.find({ _id: { $in: match.requestIds } }).select(
      'userId approximateLocation'
    );
    for (const r of reqs) {
      if (!myCoords && r.userId.toString() === meUser._id.toString() && isValidCoordPair(r.approximateLocation?.coordinates)) {
        myCoords = [r.approximateLocation.coordinates[0], r.approximateLocation.coordinates[1]];
      }
      if (!peerCoords && r.userId.toString() === peerUser._id.toString() && isValidCoordPair(r.approximateLocation?.coordinates)) {
        peerCoords = [r.approximateLocation.coordinates[0], r.approximateLocation.coordinates[1]];
      }
    }
  }

  const livePeerDistanceKm =
    myCoords && peerCoords ? haversineDistanceKm(myCoords, peerCoords) : match.distanceKm;
  const livePeerEtaMinutes = estimateMeetupEtaMinutes(livePeerDistanceKm);

  const meetupCoords = isValidCoordPair(match.meetupPoint?.coordinates)
    ? [match.meetupPoint!.coordinates[0], match.meetupPoint!.coordinates[1]] as [number, number]
    : undefined;

  const myDistanceToMeetupKm =
    meetupCoords && myCoords ? haversineDistanceKm(myCoords, meetupCoords) : undefined;
  const peerDistanceToMeetupKm =
    meetupCoords && peerCoords ? haversineDistanceKm(peerCoords, meetupCoords) : undefined;

  return {
    myLocation: myCoords,
    peerLocation: peerCoords,
    peerAreaLabel: peerUser.currentAreaLabel || peerUser.preferredMeetupArea,
    livePeerDistanceKm,
    livePeerEtaMinutes,
    myDistanceToMeetupKm,
    myEtaToMeetupMinutes:
      myDistanceToMeetupKm !== undefined ? estimateMeetupEtaMinutes(myDistanceToMeetupKm) : undefined,
    peerDistanceToMeetupKm,
    peerEtaToMeetupMinutes:
      peerDistanceToMeetupKm !== undefined ? estimateMeetupEtaMinutes(peerDistanceToMeetupKm) : undefined,
  };
}

export const inviteMatchSchema = z.object({
  requesterRequestId: z.string().min(10),
  targetRequestId: z.string().min(10),
});

export const cancelMatchSchema = z.object({
  reason: z.string().trim().max(240).optional(),
});

export const setMeetupPointSchema = z.object({
  label: z.string().trim().min(3).max(160),
  latitude: z.coerce.number().min(-90).max(90).optional(),
  longitude: z.coerce.number().min(-180).max(180).optional(),
});

export const verifyMeetupOtpSchema = z.object({
  otp: z.string().trim().regex(/^\d{4}$/, 'Meetup OTP must be a 4-digit code'),
  latitude: z.coerce.number().min(-90).max(90).optional(),
  longitude: z.coerce.number().min(-180).max(180).optional(),
});

export async function searchMatchesForRequest(req: Request, res: Response): Promise<void> {
  const requestId = String(req.params.requestId);
  if (!Types.ObjectId.isValid(requestId)) {
    throw new AppError('Invalid request ID.', 400, 'INVALID_ID');
  }

  const request = await ExchangeRequest.findOne({
    _id: requestId,
    userId: req.user!._id,
  });
  if (!request) {
    throw new AppError('Exchange request not found.', 404, 'REQUEST_NOT_FOUND');
  }

  const candidates = await findCompatibleMatchesForRequest(request, req.user!);
  res.json({
    success: true,
    data: {
      requestStatus: request.status,
      expiresAt: request.expiresAt,
      candidates,
    },
  });
}

export async function inviteMatch(req: Request, res: Response): Promise<void> {
  const { requesterRequestId, targetRequestId } = req.body as z.infer<typeof inviteMatchSchema>;
  const match = await createMatchInvitation({
    requester: req.user!,
    requesterRequestId,
    targetRequestId,
  });

  res.status(201).json({
    success: true,
    data: {
      match: {
        id: match._id.toString(),
        status: match.status,
        agreedAmount: match.agreedAmount,
        distanceKm: match.distanceKm,
        matchScore: match.matchScore,
        expiresAt: match.expiresAt,
      },
    },
  });
}

export async function getIncomingInvitations(req: Request, res: Response): Promise<void> {
  await expireStaleRequestsAndMatches();
  const userId = req.user!._id;

  const invitations = await Match.find({
    $or: [{ receiverId: userId }, { requesterId: userId }],
    status: 'PENDING',
    expiresAt: { $gt: new Date() },
  })
    .sort({ createdAt: -1 })
    .populate('requesterId')
    .populate('receiverId');

  const formatted = invitations.map((m) => {
    const reqUser = m.requesterId as unknown as IUser;
    const recUser = m.receiverId as unknown as IUser;
    return {
      id: m._id.toString(),
      role: reqUser._id.toString() === userId.toString() ? 'REQUESTER' : 'RECEIVER',
      requester: reqUser.toPublicProfile(),
      receiver: recUser.toPublicProfile(),
      direction: m.direction,
      agreedAmount: m.agreedAmount,
      distanceKm: m.distanceKm,
      matchScore: m.matchScore,
      scoreBreakdown: m.scoreBreakdown,
      status: m.status,
      expiresAt: m.expiresAt,
      createdAt: m.createdAt,
    };
  });

  res.json({ success: true, data: { invitations: formatted } });
}

export async function getMyActiveMatches(req: Request, res: Response): Promise<void> {
  await expireStaleRequestsAndMatches();
  const userId = req.user!._id;

  const matches = await Match.find({
    $or: [{ requesterId: userId }, { receiverId: userId }],
    status: { $in: ['ACCEPTED', 'DISPUTED'] },
  })
    .select('+meetupOtpCode')
    .sort({ updatedAt: -1 })
    .populate('requesterId')
    .populate('receiverId');

  const matchIds = matches.map((m) => m._id);
  const records = await ExchangeRecord.find({ matchId: { $in: matchIds } });
  const recordMap = new Map(records.map((r) => [r.matchId.toString(), r]));

  const activeMatches = matches.filter((m) => {
    if (m.status !== 'DISPUTED') return true;
    const rec = recordMap.get(m._id.toString());
    return rec?.disputeStatus !== 'RESOLVED';
  });

  const data = activeMatches.map((m) => {
    const reqUser = m.requesterId as unknown as IUser;
    const recUser = m.receiverId as unknown as IUser;
    const counterparty =
      reqUser._id.toString() === userId.toString()
        ? recUser.toPublicProfile()
        : reqUser.toPublicProfile();
    const record = recordMap.get(m._id.toString());

    const isRequester = reqUser._id.toString() === userId.toString();
    return {
      id: m._id.toString(),
      myRole: isRequester ? 'REQUESTER' : 'RECEIVER',
      myExchangeRole: resolveParticipantExchangeRole({ match: m, userId }),
      counterparty,
      direction: m.direction,
      agreedAmount: m.agreedAmount,
      distanceKm: m.distanceKm,
      matchScore: m.matchScore,
      status: m.status,
      meetupPoint: m.meetupPoint,
      meetupOtpVerified: m.meetupOtpVerified,
      meetupOtpCode: isRequester ? m.meetupOtpCode : undefined,
      acceptedAt: m.acceptedAt,
      exchangeRecord: record
        ? {
            id: record._id.toString(),
            exchangeCode: record.exchangeCode,
            completionStatus: record.completionStatus,
            participantConfirmations: record.participantConfirmations,
            disputeStatus: record.disputeStatus,
            completedAt: record.completedAt,
          }
        : null,
    };
  });

  res.json({ success: true, data: { matches: data } });
}

export async function getMatchDetail(req: Request, res: Response): Promise<void> {
  const matchId = String(req.params.matchId);
  if (!Types.ObjectId.isValid(matchId)) {
    throw new AppError('Invalid match ID.', 400, 'INVALID_ID');
  }

  const userId = req.user!._id.toString();
  const match = await Match.findById(matchId)
    .select('+meetupOtpCode')
    .populate('requesterId')
    .populate('receiverId');

  if (
    !match ||
    (match.requesterId._id.toString() !== userId && match.receiverId._id.toString() !== userId)
  ) {
    throw new AppError('Match not found.', 404, 'MATCH_NOT_FOUND');
  }

  const reqUser = match.requesterId as unknown as IUser;
  const recUser = match.receiverId as unknown as IUser;
  const counterparty =
    reqUser._id.toString() === userId ? recUser.toPublicProfile() : reqUser.toPublicProfile();
  const record = await ExchangeRecord.findOne({ matchId: match._id });

  const isRequester = reqUser._id.toString() === userId;
  const coordMetrics = await resolveAcceptedMatchCoordinates({
    match,
    reqUser,
    recUser,
    viewerUserId: userId,
  });

  res.json({
    success: true,
    data: {
      match: {
        id: match._id.toString(),
        myRole: isRequester ? 'REQUESTER' : 'RECEIVER',
        myExchangeRole: resolveParticipantExchangeRole({ match, userId }),
        counterparty,
        direction: match.direction,
        agreedAmount: match.agreedAmount,
        distanceKm: match.distanceKm,
        livePeerDistanceKm: coordMetrics.livePeerDistanceKm,
        livePeerEtaMinutes: coordMetrics.livePeerEtaMinutes,
        myLocation: coordMetrics.myLocation,
        peerLocation: coordMetrics.peerLocation,
        peerAreaLabel: coordMetrics.peerAreaLabel,
        matchScore: match.matchScore,
        scoreBreakdown: match.scoreBreakdown,
        status: match.status,
        meetupPoint: match.meetupPoint
          ? {
              label: match.meetupPoint.label,
              coordinates: match.meetupPoint.coordinates,
              proposedBy: match.meetupPoint.proposedBy?.toString(),
              myDistanceToMeetupKm: coordMetrics.myDistanceToMeetupKm,
              myEtaToMeetupMinutes: coordMetrics.myEtaToMeetupMinutes,
              peerDistanceToMeetupKm: coordMetrics.peerDistanceToMeetupKm,
              peerEtaToMeetupMinutes: coordMetrics.peerEtaToMeetupMinutes,
            }
          : undefined,
        meetupOtpVerified: match.meetupOtpVerified,
        meetupOtpVerifiedAt: match.meetupOtpVerifiedAt,
        meetupOtpCode: isRequester ? match.meetupOtpCode : undefined,
        acceptedAt: match.acceptedAt,
        expiresAt: match.expiresAt,
      },
      exchangeRecord: record,
    },
  });
}

export async function acceptMatch(req: Request, res: Response): Promise<void> {
  const matchId = String(req.params.matchId);
  if (!Types.ObjectId.isValid(matchId)) {
    throw new AppError('Invalid match ID.', 400, 'INVALID_ID');
  }

  const result = await acceptMatchInvitation({
    receiverId: req.user!._id.toString(),
    matchId,
  });

  res.json({
    success: true,
    data: {
      match: {
        id: result.match._id.toString(),
        status: result.match.status,
        agreedAmount: result.match.agreedAmount,
        acceptedAt: result.match.acceptedAt,
      },
      exchangeRecord: {
        id: result.exchangeRecord._id.toString(),
        exchangeCode: result.exchangeRecord.exchangeCode,
        completionStatus: result.exchangeRecord.completionStatus,
      },
    },
  });
}

export async function rejectMatch(req: Request, res: Response): Promise<void> {
  const matchId = String(req.params.matchId);
  if (!Types.ObjectId.isValid(matchId)) {
    throw new AppError('Invalid match ID.', 400, 'INVALID_ID');
  }

  const match = await rejectMatchInvitation({
    receiverId: req.user!._id.toString(),
    matchId,
  });

  res.json({
    success: true,
    data: { matchId: match._id.toString(), status: match.status },
  });
}

export async function cancelMatch(req: Request, res: Response): Promise<void> {
  const matchId = String(req.params.matchId);
  if (!Types.ObjectId.isValid(matchId)) {
    throw new AppError('Invalid match ID.', 400, 'INVALID_ID');
  }
  const { reason } = req.body as z.infer<typeof cancelMatchSchema>;

  const match = await cancelMatchByParticipant({
    userId: req.user!._id.toString(),
    matchId,
    reason,
  });

  res.json({
    success: true,
    data: { matchId: match._id.toString(), status: match.status },
  });
}

export async function setMeetupPoint(req: Request, res: Response): Promise<void> {
  const matchId = String(req.params.matchId);
  const { label, latitude, longitude } = req.body as z.infer<typeof setMeetupPointSchema>;
  const userId = req.user!._id;

  const match = await Match.findOne({
    _id: matchId,
    $or: [{ requesterId: userId }, { receiverId: userId }],
    status: 'ACCEPTED',
  })
    .populate('requesterId')
    .populate('receiverId');

  if (!match) {
    throw new AppError('Accepted match not found.', 404, 'MATCH_NOT_FOUND');
  }

  let resolvedLabel = label.trim();
  let resolvedLat = latitude;
  let resolvedLng = longitude;

  const reqUser = match.requesterId as unknown as IUser;
  const recUser = match.receiverId as unknown as IUser;
  const preMetrics = await resolveAcceptedMatchCoordinates({
    match,
    reqUser,
    recUser,
    viewerUserId: userId.toString(),
  });

  const biasLat =
    preMetrics.myLocation && preMetrics.peerLocation
      ? (preMetrics.myLocation[1] + preMetrics.peerLocation[1]) / 2
      : preMetrics.myLocation?.[1] ?? preMetrics.peerLocation?.[1];
  const biasLng =
    preMetrics.myLocation && preMetrics.peerLocation
      ? (preMetrics.myLocation[0] + preMetrics.peerLocation[0]) / 2
      : preMetrics.myLocation?.[0] ?? preMetrics.peerLocation?.[0];

  if (env.NODE_ENV !== 'test') {
    if (resolvedLat !== undefined && resolvedLng !== undefined) {
      if (/^(selected map point|pinned spot|map pin)$/i.test(resolvedLabel)) {
        try {
          const rev = await reverseGeocodeLocation(resolvedLat, resolvedLng);
          if (rev?.areaLabel) resolvedLabel = rev.areaLabel;
        } catch {
          // Keep default label cleanly
        }
      }
    } else {
      try {
        const searchRes = await searchIndianPlaces(resolvedLabel, biasLat, biasLng);
        const top = searchRes.places[0];
        if (top) {
          resolvedLat = top.latitude;
          resolvedLng = top.longitude;
          if (!resolvedLabel || resolvedLabel.length < 4) {
            resolvedLabel = top.label;
          }
        }
      } catch {
        // Leave coordinates unset if offline/unavailable
      }
    }
  }

  match.meetupPoint = {
    label: resolvedLabel.slice(0, 160),
    coordinates:
      resolvedLat !== undefined && resolvedLng !== undefined
        ? [resolvedLng, resolvedLat]
        : undefined,
    proposedBy: userId,
  };
  await match.save();

  await ExchangeRecord.updateOne(
    { matchId: match._id, completionStatus: 'ACCEPTED' },
    { $set: { completionStatus: 'MEETUP_PLANNED' } }
  );

  const postMetrics = await resolveAcceptedMatchCoordinates({
    match,
    reqUser,
    recUser,
    viewerUserId: userId.toString(),
  });

  const payload = {
    matchId: match._id.toString(),
    meetupPoint: {
      label: match.meetupPoint.label,
      coordinates: match.meetupPoint.coordinates,
      proposedBy: userId.toString(),
    },
  };
  emitToMatchRoom(match._id.toString(), 'match:meetup_updated', payload);
  emitToUser(reqUser._id.toString(), 'match:meetup_updated', payload);
  emitToUser(recUser._id.toString(), 'match:meetup_updated', payload);

  res.json({
    success: true,
    data: {
      meetupPoint: {
        ...payload.meetupPoint,
        myDistanceToMeetupKm: postMetrics.myDistanceToMeetupKm,
        myEtaToMeetupMinutes: postMetrics.myEtaToMeetupMinutes,
        peerDistanceToMeetupKm: postMetrics.peerDistanceToMeetupKm,
        peerEtaToMeetupMinutes: postMetrics.peerEtaToMeetupMinutes,
      },
    },
  });
}

export async function verifyMeetupOtpHandler(req: Request, res: Response): Promise<void> {
  const matchId = String(req.params.matchId);
  if (!Types.ObjectId.isValid(matchId)) {
    throw new AppError('Invalid match ID.', 400, 'INVALID_ID');
  }
  const { otp, latitude, longitude } = req.body as z.infer<typeof verifyMeetupOtpSchema>;

  const result = await verifyMeetupOtp({
    userId: req.user!._id.toString(),
    matchId,
    otp,
    latitude,
    longitude,
    ipAddress: req.ip,
  });

  res.json({
    success: true,
    data: {
      meetupOtpVerified: result.verified,
      ...(result.distanceWarning ? { distanceWarning: result.distanceWarning } : {}),
      message: result.distanceWarning
        ? `OTP verified! ${result.distanceWarning}`
        : 'Peer verified! Proceed safely with your offline Cash ↔ UPI exchange.',
    },
  });
}

export async function getSafeMeetupSpots(req: Request, res: Response): Promise<void> {
  const matchId = String(req.params.matchId);
  if (!Types.ObjectId.isValid(matchId)) {
    throw new AppError('Invalid match ID.', 400, 'INVALID_ID');
  }

  const userId = req.user!._id.toString();
  const match = await Match.findById(matchId);
  if (
    !match ||
    (match.requesterId.toString() !== userId && match.receiverId.toString() !== userId)
  ) {
    throw new AppError('Match not found.', 404, 'MATCH_NOT_FOUND');
  }

  const reqs = await ExchangeRequest.find({ _id: { $in: match.requestIds } }).select(
    'approximateLocation areaLabel'
  );
  let midLat = 12.9756;
  let midLng = 77.6245;
  if (reqs.length > 0) {
    const sum = reqs.reduce(
      (acc, r) => [
        acc[0] + r.approximateLocation.coordinates[1],
        acc[1] + r.approximateLocation.coordinates[0],
      ],
      [0, 0]
    );
    midLat = Number((sum[0] / reqs.length).toFixed(5));
    midLng = Number((sum[1] / reqs.length).toFixed(5));
  }

  interface SafeSpot {
    label: string;
    category: string;
    latitude: number;
    longitude: number;
    mapsUrl: string;
  }

  const spots: SafeSpot[] = [];

  if (env.NODE_ENV !== 'test') {
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 3500);
      const query = `[out:json][timeout:4];(node["amenity"~"bank|atm|marketplace|fuel|cafe"](around:1200,${midLat},${midLng});node["railway"="station"](around:1500,${midLat},${midLng});node["shop"="mall"](around:1500,${midLat},${midLng}););out 6;`;
      const resp = await fetch('https://overpass-api.de/api/interpreter', {
        method: 'POST',
        body: `data=${encodeURIComponent(query)}`,
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        signal: controller.signal,
      });
      clearTimeout(timeout);
      if (resp.ok) {
        const json = (await resp.json()) as {
          elements?: Array<{
            lat?: number;
            lon?: number;
            tags?: { name?: string; amenity?: string; railway?: string; shop?: string };
          }>;
        };
        for (const el of json.elements || []) {
          if (el.lat && el.lon && el.tags?.name) {
            spots.push({
              label: `${el.tags.name}`,
              category: (el.tags.railway || el.tags.shop || el.tags.amenity || 'public spot').toUpperCase(),
              latitude: el.lat,
              longitude: el.lon,
              mapsUrl: `https://www.google.com/maps/search/?api=1&query=${el.lat},${el.lon}`,
            });
          }
          if (spots.length >= 4) break;
        }
      }
    } catch {
      // Fallback to curated midpoint safe public spot labels cleanly
    }
  }

  if (spots.length < 2) {
    const mapboxSpots = await findMapboxSafeSpotsAroundMidpoint(midLat, midLng);
    for (const ms of mapboxSpots) {
      if (!spots.some((s) => s.label.toLowerCase() === ms.label.toLowerCase())) {
        spots.push(ms);
      }
      if (spots.length >= 4) break;
    }
  }

  if (spots.length === 0) {
    spots.push(
      {
        label: 'Nearest Metro / Railway Station Concourse',
        category: 'TRANSIT HUB',
        latitude: midLat,
        longitude: midLng,
        mapsUrl: `https://www.google.com/maps/search/?api=1&query=${midLat},${midLng}`,
      },
      {
        label: 'Main Commercial Bank Branch Lobby (Daylight)',
        category: 'BANK / CCTV',
        latitude: midLat,
        longitude: midLng,
        mapsUrl: `https://www.google.com/maps/search/?api=1&query=${midLat},${midLng}`,
      },
      {
        label: 'Shopping Mall Main Atrium / Food Court',
        category: 'MALL',
        latitude: midLat,
        longitude: midLng,
        mapsUrl: `https://www.google.com/maps/search/?api=1&query=${midLat},${midLng}`,
      }
    );
  }

  res.json({
    success: true,
    data: {
      midpoint: { latitude: midLat, longitude: midLng },
      spots,
    },
  });
}
