import { Types } from 'mongoose';
import { INotification, Notification, NotificationType } from '../models/Notification.js';
import { User } from '../models/User.js';
import { emitToUser } from '../socket/index.js';
import { sendPushNotification } from './adapters.js';

export async function createAndDispatchNotification(params: {
  userId: string | Types.ObjectId;
  type: NotificationType;
  title: string;
  body: string;
  data?: Record<string, unknown>;
}): Promise<INotification> {
  const userIdStr = params.userId.toString();
  const notification = await Notification.create({
    userId: new Types.ObjectId(userIdStr),
    type: params.type,
    title: params.title,
    body: params.body,
    data: params.data,
  });

  emitToUser(userIdStr, 'notification:new', {
    id: notification._id.toString(),
    type: notification.type,
    title: notification.title,
    body: notification.body,
    data: notification.data,
    readStatus: notification.readStatus,
    createdAt: notification.createdAt,
  });

  // Dispatch Web Push if user opted in and has registered FCM tokens
  const user = await User.findById(userIdStr).select('notificationPreferences fcmTokens');
  if (user && user.notificationPreferences.push && user.fcmTokens.length > 0) {
    const stringData: Record<string, string> = {};
    if (params.data) {
      for (const [k, v] of Object.entries(params.data)) {
        stringData[k] = String(v);
      }
    }
    await sendPushNotification({
      tokens: user.fcmTokens,
      title: params.title,
      body: params.body,
      data: stringData,
    });
  }

  return notification;
}
