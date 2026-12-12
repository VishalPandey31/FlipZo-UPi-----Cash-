import mongoose, { Document, Schema, Types } from 'mongoose';
import { ExchangeDirection } from './ExchangeRequest.js';

export type ExchangeCompletionStatus =
  | 'MATCHED'
  | 'ACCEPTED'
  | 'MEETUP_PLANNED'
  | 'EXCHANGE_IN_PROGRESS'
  | 'COMPLETION_PENDING'
  | 'COMPLETED'
  | 'CANCELLED'
  | 'DISPUTED';

export type DisputeStatus = 'NONE' | 'OPEN' | 'UNDER_REVIEW' | 'RESOLVED';

export interface IParticipantConfirmation {
  userId: Types.ObjectId;
  confirmed: boolean;
  statement: string;
  confirmedAt?: Date;
  ratingGiven?: number;
  upiReference?: string;
}

export interface IFaceCheckRecord {
  capturedByUserId: Types.ObjectId;
  subjectUserId: Types.ObjectId;
  imageUrl: string;
  imageHash: string;
  status: 'CLEAR' | 'BLACKLIST_MATCH' | 'PROFILE_MISMATCH' | 'NO_FACE_DETECTED';
  confidenceNote: string;
  checkedAgainstBlacklistCount: number;
  verifiedAt: Date;
}

export interface IExchangeRecord extends Document {
  _id: Types.ObjectId;
  exchangeCode: string;
  matchId: Types.ObjectId;
  participants: Types.ObjectId[];
  agreedAmount: number;
  direction: ExchangeDirection;
  completionStatus: ExchangeCompletionStatus;
  participantConfirmations: IParticipantConfirmation[];
  faceChecks: IFaceCheckRecord[];
  mutualFaceVerified: boolean;
  riskDisclaimerAcceptedBy: Types.ObjectId[];
  disputeStatus: DisputeStatus;
  disputeReason?: string;
  disputeReportedBy?: Types.ObjectId;
  adminResolutionNotes?: string;
  meetupOtpVerified: boolean;
  meetupOtpVerifiedAt?: Date;
  createdAt: Date;
  completedAt?: Date;
  updatedAt: Date;
}

const participantConfirmationSchema = new Schema<IParticipantConfirmation>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    confirmed: { type: Boolean, default: false },
    statement: { type: String, default: '' },
    confirmedAt: { type: Date },
    ratingGiven: { type: Number, min: 1, max: 5 },
    upiReference: { type: String, maxlength: 60 },
  },
  { _id: false }
);

const faceCheckSchema = new Schema<IFaceCheckRecord>(
  {
    capturedByUserId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    subjectUserId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    imageUrl: { type: String, required: true },
    imageHash: { type: String, required: true },
    status: {
      type: String,
      enum: ['CLEAR', 'BLACKLIST_MATCH', 'PROFILE_MISMATCH', 'NO_FACE_DETECTED'],
      required: true,
    },
    confidenceNote: { type: String, default: '', maxlength: 400 },
    checkedAgainstBlacklistCount: { type: Number, default: 0 },
    verifiedAt: { type: Date, default: Date.now },
  },
  { _id: false }
);

const exchangeRecordSchema = new Schema<IExchangeRecord>(
  {
    exchangeCode: { type: String, required: true, unique: true },
    matchId: { type: Schema.Types.ObjectId, ref: 'Match', required: true, unique: true },
    participants: [{ type: Schema.Types.ObjectId, ref: 'User', required: true }],
    agreedAmount: { type: Number, required: true, min: 1 },
    direction: { type: String, enum: ['CASH_TO_UPI', 'UPI_TO_CASH'], required: true },
    completionStatus: {
      type: String,
      enum: [
        'MATCHED',
        'ACCEPTED',
        'MEETUP_PLANNED',
        'EXCHANGE_IN_PROGRESS',
        'COMPLETION_PENDING',
        'COMPLETED',
        'CANCELLED',
        'DISPUTED',
      ],
      default: 'ACCEPTED',
    },
    participantConfirmations: [participantConfirmationSchema],
    faceChecks: { type: [faceCheckSchema], default: [] },
    mutualFaceVerified: { type: Boolean, default: false },
    riskDisclaimerAcceptedBy: [{ type: Schema.Types.ObjectId, ref: 'User' }],
    disputeStatus: {
      type: String,
      enum: ['NONE', 'OPEN', 'UNDER_REVIEW', 'RESOLVED'],
      default: 'NONE',
    },
    disputeReason: { type: String, maxlength: 500 },
    disputeReportedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    adminResolutionNotes: { type: String, maxlength: 1000 },
    meetupOtpVerified: { type: Boolean, default: false },
    meetupOtpVerifiedAt: { type: Date },
    completedAt: { type: Date },
  },
  { timestamps: true }
);

exchangeRecordSchema.index({ participants: 1, createdAt: -1 });
exchangeRecordSchema.index({ completionStatus: 1, createdAt: -1 });
exchangeRecordSchema.index({ disputeStatus: 1 });

export const ExchangeRecord = mongoose.model<IExchangeRecord>(
  'ExchangeRecord',
  exchangeRecordSchema
);
