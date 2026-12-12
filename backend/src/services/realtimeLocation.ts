import { Types } from 'mongoose';
import { env } from '../config/env.js';
import { ExchangeRequest } from '../models/ExchangeRequest.js';
import { Match } from '../models/Match.js';
import { User } from '../models/User.js';
import { emitToMatchRoom, emitToUser } from '../socket/index.js';
import { approximateCoordinates } from '../utils/security.js';

/**
 * Broadcasts privacy-safe real-time location updates over Socket.io:
 * - Pre-match: only fuzzed approximate coordinates to nearby online/searching users
 * - Post-accept: precise meetup navigation coordinates to active matched participants only
 */
export async function broadcastLiveUserLocation(params: {
  userId: string;
  latitude: number;
  longitude: number;
  areaLabel?: string;
}): Promise<void> {
  const { userId, latitude, longitude, areaLabel } = params;
  if (!Types.ObjectId.isValid(userId)) return;

  const senderObjectId = new Types.ObjectId(userId);
  const sender = await User.findById(senderObjectId).select(
    'accountStatus blockedUsers currentAreaLabel preferredMeetupArea'
  );
  if (!sender || sender.accountStatus !== 'ACTIVE') return;

  const senderBlocked = (sender.blockedUsers || []).map((id) => id.toString());
  const resolvedLabel = areaLabel || sender.currentAreaLabel || sender.preferredMeetupArea || 'Nearby';
  const approx = approximateCoordinates(longitude, latitude, userId);
  const nowIso = new Date().toISOString();

  // 1. Pre-match discovery: emit approximate location to nearby online/searching peers
  const freshSince = new Date(Date.now() - 24 * 60 * 60 * 1000);
  const maxMeters = env.MAX_SEARCH_RADIUS_KM * 1000;

  const [nearbyUsers, nearbyRequests] = await Promise.all([
    User.aggregate([
      {
        $geoNear: {
          near: { type: 'Point', coordinates: [longitude, latitude] },
          distanceField: 'distanceMeters',
          maxDistance: maxMeters,
          spherical: true,
          query: {
            _id: { $ne: senderObjectId },
            accountStatus: 'ACTIVE',
            isAvailable: true,
            lastLocationAt: { $gte: freshSince },
          },
        },
      },
      { $limit: 40 },
    ]),
    ExchangeRequest.aggregate([
      {
        $geoNear: {
          near: { type: 'Point', coordinates: [longitude, latitude] },
          distanceField: 'distanceMeters',
          maxDistance: maxMeters,
          spherical: true,
          query: {
            userId: { $ne: senderObjectId },
            status: 'SEARCHING',
            expiresAt: { $gt: new Date() },
          },
        },
      },
      { $limit: 40 },
    ]),
  ]);

  const recipientIds = new Set<string>();
  for (const u of nearbyUsers) {
    const id = (u as { _id: Types.ObjectId })._id.toString();
    if (!senderBlocked.includes(id)) recipientIds.add(id);
  }
  for (const r of nearbyRequests) {
    const uid = (r as { userId: Types.ObjectId }).userId.toString();
    if (!senderBlocked.includes(uid)) recipientIds.add(uid);
  }

  for (const targetId of recipientIds) {
    emitToUser(targetId, 'peer:location_updated', {
      userId,
      approximateLocation: approx,
      areaLabel: resolvedLabel,
      updatedAt: nowIso,
    });
  }

  // 2. Post-accept: emit precise live movement into active match rooms for meetup navigation
  const activeMatches = await Match.find({
    status: 'ACCEPTED',
    $or: [{ requesterId: senderObjectId }, { receiverId: senderObjectId }],
  }).select('_id');

  for (const m of activeMatches) {
    emitToMatchRoom(m._id.toString(), 'match:peer_location', {
      matchId: m._id.toString(),
      userId,
      latitude,
      longitude,
      areaLabel: resolvedLabel,
      updatedAt: nowIso,
    });
  }
}
