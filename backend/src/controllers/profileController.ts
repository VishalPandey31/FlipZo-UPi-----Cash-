import { Request, Response } from 'express';
import { Types } from 'mongoose';
import { z } from 'zod';
import { Match } from '../models/Match.js';
import { User } from '../models/User.js';
import { storeUploadedFile } from '../services/adapters.js';
import { recordAuditLog } from '../services/auditService.js';
import { cancelMatchByParticipant } from '../services/matchingService.js';
import { broadcastLiveUserLocation } from '../services/realtimeLocation.js';
import { emitToMatchRoom } from '../socket/index.js';
import { AppError } from '../utils/AppError.js';

export const updateProfileSchema = z.object({
  name: z.string().trim().min(2).max(80).optional(),
  preferredMeetupArea: z.string().trim().max(120).optional(),
  isAvailable: z.boolean().optional(),
  notificationPreferences: z
    .object({
      push: z.boolean().optional(),
      email: z.boolean().optional(),
      nearbyAlerts: z.boolean().optional(),
      chatAlerts: z.boolean().optional(),
    })
    .optional(),
});

export const fcmTokenSchema = z.object({
  token: z.string().min(10).max(500),
});

export const updateLocationSchema = z.object({
  latitude: z.coerce.number().min(-90).max(90),
  longitude: z.coerce.number().min(-180).max(180),
  areaLabel: z.string().trim().max(120).optional(),
});

export async function getOwnProfile(req: Request, res: Response): Promise<void> {
  res.json({ success: true, data: { user: req.user!.toOwnProfile() } });
}

export async function updateOwnProfile(req: Request, res: Response): Promise<void> {
  const payload = req.body as z.infer<typeof updateProfileSchema>;
  const user = req.user!;

  if (payload.name !== undefined) user.name = payload.name;
  if (payload.preferredMeetupArea !== undefined) {
    user.preferredMeetupArea = payload.preferredMeetupArea;
  }
  if (payload.isAvailable !== undefined) user.isAvailable = payload.isAvailable;
  if (payload.notificationPreferences) {
    user.notificationPreferences = {
      ...user.notificationPreferences,
      ...payload.notificationPreferences,
    };
  }
  user.lastActiveAt = new Date();
  await user.save();

  res.json({ success: true, data: { user: user.toOwnProfile() } });
}

export async function uploadProfileAvatar(req: Request, res: Response): Promise<void> {
  if (!req.file) {
    throw new AppError('Please select an image file to upload.', 400, 'FILE_REQUIRED');
  }

  const allowed = ['image/jpeg', 'image/png', 'image/webp'];
  if (!allowed.includes(req.file.mimetype)) {
    throw new AppError('Only JPEG, PNG, and WebP images are allowed.', 400, 'INVALID_FILE_TYPE');
  }

  const stored = await storeUploadedFile({
    buffer: req.file.buffer,
    mimetype: req.file.mimetype,
    folder: 'profiles',
  });

  req.user!.profileImage = stored.url;
  await req.user!.save();

  res.json({
    success: true,
    data: {
      profileImage: stored.url,
      storageProvider: stored.provider,
      user: req.user!.toOwnProfile(),
    },
  });
}

export async function getPublicUserProfile(req: Request, res: Response): Promise<void> {
  const userId = String(req.params.userId);
  if (!Types.ObjectId.isValid(userId)) {
    throw new AppError('Invalid user id.', 400, 'INVALID_ID');
  }

  const target = await User.findById(userId);
  if (!target) {
    throw new AppError('User not found.', 404, 'USER_NOT_FOUND');
  }

  res.json({ success: true, data: { user: target.toPublicProfile() } });
}

export async function blockUser(req: Request, res: Response): Promise<void> {
  const userId = String(req.params.userId);
  if (!Types.ObjectId.isValid(userId)) {
    throw new AppError('Invalid user id.', 400, 'INVALID_ID');
  }
  if (userId === req.user!._id.toString()) {
    throw new AppError('You cannot block yourself.', 400, 'INVALID_ACTION');
  }

  const target = await User.findById(userId);
  if (!target) {
    throw new AppError('User not found.', 404, 'USER_NOT_FOUND');
  }

  await User.updateOne(
    { _id: req.user!._id },
    { $addToSet: { blockedUsers: target._id } }
  );

  // Immediately terminate any pending or active exchanges between these users
  const activeMatches = await Match.find({
    $or: [
      { requesterId: req.user!._id, receiverId: target._id },
      { requesterId: target._id, receiverId: req.user!._id },
    ],
    status: { $in: ['PENDING', 'ACCEPTED'] },
  }).select('_id');

  for (const m of activeMatches) {
    await cancelMatchByParticipant({
      userId: req.user!._id.toString(),
      matchId: m._id.toString(),
      reason: 'Counterparty blocked by user',
    });
    emitToMatchRoom(m._id.toString(), 'exchange:completion_updated', {
      matchId: m._id.toString(),
      completionStatus: 'CANCELLED',
      reason: 'USER_BLOCKED',
    });
  }

  await recordAuditLog({
    actorId: req.user!._id,
    action: 'USER_BLOCKED',
    targetType: 'User',
    targetId: userId,
    metadata: { cancelledMatchCount: activeMatches.length },
    ipAddress: req.ip,
  });

  res.json({
    success: true,
    data: {
      message: 'User blocked and active exchanges terminated.',
      cancelledMatchCount: activeMatches.length,
    },
  });
}

export async function unblockUser(req: Request, res: Response): Promise<void> {
  const userId = String(req.params.userId);
  if (!Types.ObjectId.isValid(userId)) {
    throw new AppError('Invalid user id.', 400, 'INVALID_ID');
  }

  await User.updateOne(
    { _id: req.user!._id },
    { $pull: { blockedUsers: new Types.ObjectId(userId) } }
  );

  res.json({ success: true, data: { message: 'User unblocked.' } });
}

export async function getBlockedUsers(req: Request, res: Response): Promise<void> {
  const user = await User.findById(req.user!._id).populate('blockedUsers');
  const blocked = (user?.blockedUsers || []).map((u) => {
    const doc = u as unknown as { toPublicProfile?: () => unknown };
    return doc.toPublicProfile ? doc.toPublicProfile() : u;
  });
  res.json({ success: true, data: { blockedUsers: blocked } });
}

export async function registerFcmToken(req: Request, res: Response): Promise<void> {
  const { token } = req.body as z.infer<typeof fcmTokenSchema>;
  await User.updateOne(
    { _id: req.user!._id },
    { $addToSet: { fcmTokens: token } }
  );
  res.json({ success: true, data: { message: 'Push token registered.' } });
}

export async function updateLiveLocation(req: Request, res: Response): Promise<void> {
  const { latitude, longitude, areaLabel } = req.body as z.infer<typeof updateLocationSchema>;
  req.user!.currentLocation = {
    type: 'Point',
    coordinates: [longitude, latitude],
  };
  if (areaLabel) req.user!.currentAreaLabel = areaLabel;
  req.user!.lastLocationAt = new Date();
  req.user!.lastActiveAt = new Date();
  await req.user!.save();

  void broadcastLiveUserLocation({
    userId: req.user!._id.toString(),
    latitude,
    longitude,
    areaLabel: areaLabel || req.user!.currentAreaLabel,
  }).catch(() => undefined);

  res.json({
    success: true,
    data: {
      locationUpdated: true,
      areaLabel: req.user!.currentAreaLabel,
      lastLocationAt: req.user!.lastLocationAt,
    },
  });
}
