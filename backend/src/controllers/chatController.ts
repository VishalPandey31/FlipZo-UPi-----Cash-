import { Request, Response } from 'express';
import { Types } from 'mongoose';
import { z } from 'zod';
import { Match } from '../models/Match.js';
import { Message } from '../models/Message.js';
import { createAndDispatchNotification } from '../services/notificationService.js';
import { assertUsersNotBlocked } from '../services/fraudGuard.js';
import { emitToMatchRoom } from '../socket/index.js';
import { AppError } from '../utils/AppError.js';
import { redactSensitivePaymentInfo } from '../utils/security.js';

export const sendMessageSchema = z.object({
  message: z.string().trim().min(1, 'Message cannot be empty').max(1000),
});

async function assertMatchParticipant(matchId: string, userId: Types.ObjectId) {
  if (!Types.ObjectId.isValid(matchId)) {
    throw new AppError('Invalid match ID.', 400, 'INVALID_ID');
  }
  const match = await Match.findById(matchId);
  if (!match) {
    throw new AppError('Match not found.', 404, 'MATCH_NOT_FOUND');
  }
  const isParticipant =
    match.requesterId.toString() === userId.toString() ||
    match.receiverId.toString() === userId.toString();
  if (!isParticipant) {
    throw new AppError('You are not authorized to access this chat.', 403, 'FORBIDDEN');
  }
  return match;
}

export async function getMatchMessages(req: Request, res: Response): Promise<void> {
  const matchId = String(req.params.matchId);
  const userId = req.user!._id;
  await assertMatchParticipant(matchId, userId);

  const messages = await Message.find({ matchId: new Types.ObjectId(matchId) })
    .sort({ createdAt: 1 })
    .limit(200);

  // Mark incoming messages as read
  await Message.updateMany(
    {
      matchId: new Types.ObjectId(matchId),
      senderId: { $ne: userId },
      readBy: { $ne: userId },
    },
    { $addToSet: { readBy: userId } }
  );

  res.json({
    success: true,
    data: {
      messages: messages.map((m) => ({
        id: m._id.toString(),
        matchId: m.matchId.toString(),
        senderId: m.senderId.toString(),
        message: m.message,
        messageType: m.messageType,
        redacted: m.redacted,
        readBy: m.readBy.map((id) => id.toString()),
        createdAt: m.createdAt,
      })),
    },
  });
}

export async function sendMatchMessage(req: Request, res: Response): Promise<void> {
  const matchId = String(req.params.matchId);
  const { message } = req.body as z.infer<typeof sendMessageSchema>;
  const userId = req.user!._id;

  const match = await assertMatchParticipant(matchId, userId);
  await assertUsersNotBlocked(match.requesterId, match.receiverId);

  if (!['ACCEPTED', 'DISPUTED', 'COMPLETED'].includes(match.status)) {
    throw new AppError(
      'Chat is only available for accepted matches.',
      400,
      'CHAT_UNAVAILABLE'
    );
  }

  const moderation = redactSensitivePaymentInfo(message);

  const created = await Message.create({
    matchId: match._id,
    senderId: userId,
    message: moderation.sanitized,
    messageType: 'USER',
    redacted: moderation.redacted,
    readBy: [userId],
  });

  const payload = {
    id: created._id.toString(),
    matchId: created.matchId.toString(),
    senderId: created.senderId.toString(),
    message: created.message,
    messageType: created.messageType,
    redacted: created.redacted,
    readBy: [userId.toString()],
    createdAt: created.createdAt,
  };

  emitToMatchRoom(match._id.toString(), 'chat:message', payload);

  const recipientId =
    match.requesterId.toString() === userId.toString()
      ? match.receiverId
      : match.requesterId;

  await createAndDispatchNotification({
    userId: recipientId,
    type: 'CHAT_MESSAGE',
    title: `New message from ${req.user!.name}`,
    body: moderation.sanitized.slice(0, 100),
    data: { matchId: match._id.toString() },
  });

  res.status(201).json({
    success: true,
    data: {
      message: payload,
      moderationWarnings: moderation.warnings,
    },
  });
}
