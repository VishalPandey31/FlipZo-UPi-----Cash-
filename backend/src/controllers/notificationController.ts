import { Request, Response } from 'express';
import { Types } from 'mongoose';
import { Notification } from '../models/Notification.js';
import { AppError } from '../utils/AppError.js';

export async function getNotifications(req: Request, res: Response): Promise<void> {
  const page = Math.max(1, Number(req.query.page) || 1);
  const limit = Math.min(50, Math.max(1, Number(req.query.limit) || 20));
  const skip = (page - 1) * limit;

  const [notifications, total, unreadCount] = await Promise.all([
    Notification.find({ userId: req.user!._id })
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit),
    Notification.countDocuments({ userId: req.user!._id }),
    Notification.countDocuments({ userId: req.user!._id, readStatus: false }),
  ]);

  res.json({
    success: true,
    data: {
      notifications: notifications.map((n) => ({
        id: n._id.toString(),
        type: n.type,
        title: n.title,
        body: n.body,
        data: n.data,
        readStatus: n.readStatus,
        createdAt: n.createdAt,
      })),
      unreadCount,
      pagination: { page, limit, total, pages: Math.ceil(total / limit) },
    },
  });
}

export async function markNotificationRead(req: Request, res: Response): Promise<void> {
  const notificationId = String(req.params.notificationId);
  if (!Types.ObjectId.isValid(notificationId)) {
    throw new AppError('Invalid notification ID.', 400, 'INVALID_ID');
  }

  const updated = await Notification.findOneAndUpdate(
    { _id: notificationId, userId: req.user!._id },
    { $set: { readStatus: true } },
    { new: true }
  );

  if (!updated) {
    throw new AppError('Notification not found.', 404, 'NOT_FOUND');
  }

  res.json({ success: true, data: { notificationId, readStatus: true } });
}

export async function markAllNotificationsRead(req: Request, res: Response): Promise<void> {
  await Notification.updateMany(
    { userId: req.user!._id, readStatus: false },
    { $set: { readStatus: true } }
  );
  res.json({ success: true, data: { message: 'All notifications marked as read.' } });
}
