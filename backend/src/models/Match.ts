import mongoose, { Document, Schema, Types } from 'mongoose';
import { ExchangeDirection } from './ExchangeRequest.js';

export type MatchStatus =
  | 'PENDING'
  | 'ACCEPTED'
  | 'REJECTED'
  | 'EXPIRED'
  | 'CANCELLED'
  | 'COMPLETED'
  | 'DISPUTED';

export interface IMatch extends Document {
  _id: Types.ObjectId;
  requesterId: Types.ObjectId;
  receiverId: Types.ObjectId;
  requesterRequestId: Types.ObjectId;
  receiverRequestId: Types.ObjectId;
  requestIds: Types.ObjectId[];
  direction: ExchangeDirection;
  agreedAmount: number;
  distanceKm: number;
  matchScore: number;
  scoreBreakdown: {
    amountScore: number;
    distanceScore: number;
    reputationScore: number;
    reliabilityScore: number;
  };
  status: MatchStatus;
  meetupPoint?: {
    label: string;
    coordinates?: [number, number];
    proposedBy?: Types.ObjectId;
  };
  meetupOtpHash?: string;
  meetupOtpCode?: string; // Stored only for authorized requester display, never in public listings
  meetupOtpVerified: boolean;
  meetupOtpVerifiedAt?: Date;
  meetupOtpAttempts: number;
  acceptedAt?: Date;
  expiresAt: Date;
  cancelledBy?: Types.ObjectId;
  cancellationReason?: string;
  createdAt: Date;
  updatedAt: Date;
}

const matchSchema = new Schema<IMatch>(
  {
    requesterId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    receiverId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    requesterRequestId: { type: Schema.Types.ObjectId, ref: 'ExchangeRequest', required: true },
    receiverRequestId: { type: Schema.Types.ObjectId, ref: 'ExchangeRequest', required: true },
    requestIds: [{ type: Schema.Types.ObjectId, ref: 'ExchangeRequest', required: true }],
    direction: { type: String, enum: ['CASH_TO_UPI', 'UPI_TO_CASH'], required: true },
    agreedAmount: { type: Number, required: true, min: 1 },
    distanceKm: { type: Number, required: true, min: 0 },
    matchScore: { type: Number, required: true, min: 0, max: 100 },
    scoreBreakdown: {
      amountScore: { type: Number, default: 0 },
      distanceScore: { type: Number, default: 0 },
      reputationScore: { type: Number, default: 0 },
      reliabilityScore: { type: Number, default: 0 },
    },
    status: {
      type: String,
      enum: ['PENDING', 'ACCEPTED', 'REJECTED', 'EXPIRED', 'CANCELLED', 'COMPLETED', 'DISPUTED'],
      default: 'PENDING',
    },
    meetupPoint: {
      label: { type: String, maxlength: 160 },
      coordinates: { type: [Number] },
      proposedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    },
    meetupOtpHash: { type: String, select: false },
    meetupOtpCode: { type: String, select: false },
    meetupOtpVerified: { type: Boolean, default: false },
    meetupOtpVerifiedAt: { type: Date },
    meetupOtpAttempts: { type: Number, default: 0 },
    acceptedAt: { type: Date },
    expiresAt: { type: Date, required: true },
    cancelledBy: { type: Schema.Types.ObjectId, ref: 'User' },
    cancellationReason: { type: String, maxlength: 240 },
  },
  { timestamps: true }
);

matchSchema.index({ requesterId: 1, status: 1, createdAt: -1 });
matchSchema.index({ receiverId: 1, status: 1, createdAt: -1 });
matchSchema.index({ status: 1, expiresAt: 1 });
matchSchema.index({ requesterRequestId: 1, receiverRequestId: 1 });

export const Match = mongoose.model<IMatch>('Match', matchSchema);
