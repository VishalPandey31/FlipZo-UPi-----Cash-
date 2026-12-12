import mongoose, { Document, Schema, Types } from 'mongoose';

export type NotificationType =
  | 'NEARBY_REQUEST'
  | 'MATCH_REQUEST_RECEIVED'
  | 'MATCH_ACCEPTED'
  | 'MATCH_REJECTED'
  | 'MATCH_EXPIRED'
  | 'MATCH_CANCELLED'
  | 'CHAT_MESSAGE'
  | 'COMPLETION_REQUESTED'
  | 'EXCHANGE_COMPLETED'
  | 'DISPUTE_OPENED'
  | 'SAFETY_UPDATE'
  | 'VERIFICATION_UPDATE';

export interface INotification extends Document {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  type: NotificationType;
  title: string;
  body: string;
  data?: Record<string, unknown>;
  readStatus: boolean;
  createdAt: Date;
}

const notificationSchema = new Schema<INotification>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    type: {
      type: String,
      enum: [
        'NEARBY_REQUEST',
        'MATCH_REQUEST_RECEIVED',
        'MATCH_ACCEPTED',
        'MATCH_REJECTED',
        'MATCH_EXPIRED',
        'MATCH_CANCELLED',
        'CHAT_MESSAGE',
        'COMPLETION_REQUESTED',
        'EXCHANGE_COMPLETED',
        'DISPUTE_OPENED',
        'SAFETY_UPDATE',
        'VERIFICATION_UPDATE',
      ],
      required: true,
    },
    title: { type: String, required: true, maxlength: 140 },
    body: { type: String, required: true, maxlength: 400 },
    data: { type: Schema.Types.Mixed },
    readStatus: { type: Boolean, default: false },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

notificationSchema.index({ userId: 1, readStatus: 1, createdAt: -1 });
notificationSchema.index({ createdAt: 1 }, { expireAfterSeconds: 60 * 60 * 24 * 60 }); // 60 day retention

export const Notification = mongoose.model<INotification>('Notification', notificationSchema);
