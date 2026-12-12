import mongoose, { Document, Schema, Types } from 'mongoose';

export type MessageType = 'USER' | 'SYSTEM';

export interface IMessage extends Document {
  _id: Types.ObjectId;
  matchId: Types.ObjectId;
  senderId: Types.ObjectId;
  message: string;
  messageType: MessageType;
  redacted: boolean;
  readBy: Types.ObjectId[];
  createdAt: Date;
}

const messageSchema = new Schema<IMessage>(
  {
    matchId: { type: Schema.Types.ObjectId, ref: 'Match', required: true },
    senderId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    message: { type: String, required: true, maxlength: 1000 },
    messageType: { type: String, enum: ['USER', 'SYSTEM'], default: 'USER' },
    redacted: { type: Boolean, default: false },
    readBy: [{ type: Schema.Types.ObjectId, ref: 'User' }],
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

messageSchema.index({ matchId: 1, createdAt: 1 });

export const Message = mongoose.model<IMessage>('Message', messageSchema);
