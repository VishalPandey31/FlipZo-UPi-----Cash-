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

export type ExchangeProofType =
  | 'UPI_SCREEN_PHOTO'
  | 'UPI_RECEIPT_SCREENSHOT'
  | 'CASH_HANDOVER_CROSS_PHOTO'
  | 'CASH_RECEIVED_LIVE_PHOTO';

export type ParticipantExchangeRole =
  | 'CASH_GIVER_UPI_RECEIVER'
  | 'UPI_SENDER_CASH_RECEIVER';

export type BiometricMethod =
  | 'MOBILE_BIOMETRIC'
  | 'WEBAUTHN_PLATFORM'
  | 'LAN_HOLD_ATTESTATION';

export type FraudFreezeReasonCode =
  | 'PARTIAL_CASH'
  | 'PARTIAL_UPI'
  | 'MULE_ACCOUNT'
  | 'NO_SHOW_OR_FLED'
  | 'COUNTERFEIT_NOTES'
  | 'HARASSMENT_SPAM';

export interface IParticipantConfirmation {
  userId: Types.ObjectId;
  confirmed: boolean;
  statement: string;
  confirmedAt?: Date;
  ratingGiven?: number;
  upiReference?: string;
  biometricVerified?: boolean;
  biometricMethod?: BiometricMethod;
  biometricVerifiedAt?: Date;
  biometricChallengeId?: string;
}

export interface IExchangeProofItem {
  proofType: ExchangeProofType;
  uploadedByUserId: Types.ObjectId;
  uploaderExchangeRole: ParticipantExchangeRole;
  imageUrl: string;
  imageHash: string;
  captureMode: 'LIVE_CAMERA' | 'SCREENSHOT_UPLOAD';
  aiAudit: {
    passed: boolean;
    aiVerified: boolean;
    provider: 'gemini-vision' | 'local-forensic';
    detectedAmount?: number;
    paymentStatus?: string;
    detectedUtr?: string;
    detectedCounterpartyName?: string;
    nameMatchesKyc?: boolean;
    reason: string;
  };
  verifiedAt: Date;
}

export interface IBiometricChallenge {
  userId: Types.ObjectId;
  challenge: string;
  expiresAt: Date;
  usedAt?: Date;
}

export interface IFraudFreezeReport {
  reportedByUserId: Types.ObjectId;
  accusedUserId?: Types.ObjectId;
  reasonCode: FraudFreezeReasonCode;
  receivedAmount?: number;
  shortfallAmount?: number;
  description: string;
  evidencePhotoUrl?: string;
  evidencePhotoHash?: string;
  aiEvidenceSummary?: string;
  complaintId?: Types.ObjectId;
  complaintCode?: string;
  frozenAt: Date;
}

export interface IFaceCheckRecord {
  capturedByUserId: Types.ObjectId;
  subjectUserId: Types.ObjectId;
  imageUrl: string;
  imageHash: string;
  status: 'CLEAR' | 'BLACKLIST_MATCH' | 'PROFILE_MISMATCH' | 'NO_FACE_DETECTED';
  captureContext?: 'FACE_IDENTITY' | 'FACE_AND_CASH' | 'FACE_AND_UPI_TRANSFER';
  matchedProfilePhoto?: boolean;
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
  exchangeProofs: IExchangeProofItem[];
  mutualProofsVerified: boolean;
  proofMediaHashes: string[];
  biometricChallenges: IBiometricChallenge[];
  fraudFreezeReport?: IFraudFreezeReport;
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
    biometricVerified: { type: Boolean, default: false },
    biometricMethod: {
      type: String,
      enum: ['MOBILE_BIOMETRIC', 'WEBAUTHN_PLATFORM', 'LAN_HOLD_ATTESTATION'],
    },
    biometricVerifiedAt: { type: Date },
    biometricChallengeId: { type: String, maxlength: 120 },
  },
  { _id: false }
);

const exchangeProofSchema = new Schema<IExchangeProofItem>(
  {
    proofType: {
      type: String,
      enum: [
        'UPI_SCREEN_PHOTO',
        'UPI_RECEIPT_SCREENSHOT',
        'CASH_HANDOVER_CROSS_PHOTO',
        'CASH_RECEIVED_LIVE_PHOTO',
      ],
      required: true,
    },
    uploadedByUserId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    uploaderExchangeRole: {
      type: String,
      enum: ['CASH_GIVER_UPI_RECEIVER', 'UPI_SENDER_CASH_RECEIVER'],
      required: true,
    },
    imageUrl: { type: String, required: true },
    imageHash: { type: String, required: true },
    captureMode: {
      type: String,
      enum: ['LIVE_CAMERA', 'SCREENSHOT_UPLOAD'],
      required: true,
    },
    aiAudit: {
      passed: { type: Boolean, required: true },
      aiVerified: { type: Boolean, default: false },
      provider: { type: String, enum: ['gemini-vision', 'local-forensic'], required: true },
      detectedAmount: { type: Number },
      paymentStatus: { type: String, maxlength: 60 },
      detectedUtr: { type: String, maxlength: 60 },
      detectedCounterpartyName: { type: String, maxlength: 120 },
      nameMatchesKyc: { type: Boolean },
      reason: { type: String, default: '', maxlength: 500 },
    },
    verifiedAt: { type: Date, default: Date.now },
  },
  { _id: false }
);

const biometricChallengeSchema = new Schema<IBiometricChallenge>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    challenge: { type: String, required: true },
    expiresAt: { type: Date, required: true },
    usedAt: { type: Date },
  },
  { _id: false }
);

const fraudFreezeReportSchema = new Schema<IFraudFreezeReport>(
  {
    reportedByUserId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    accusedUserId: { type: Schema.Types.ObjectId, ref: 'User' },
    reasonCode: {
      type: String,
      enum: [
        'PARTIAL_CASH',
        'PARTIAL_UPI',
        'MULE_ACCOUNT',
        'NO_SHOW_OR_FLED',
        'COUNTERFEIT_NOTES',
        'HARASSMENT_SPAM',
      ],
      required: true,
    },
    receivedAmount: { type: Number },
    shortfallAmount: { type: Number },
    description: { type: String, required: true, maxlength: 1000 },
    evidencePhotoUrl: { type: String },
    evidencePhotoHash: { type: String },
    aiEvidenceSummary: { type: String, maxlength: 500 },
    complaintId: { type: Schema.Types.ObjectId, ref: 'FraudComplaint' },
    complaintCode: { type: String },
    frozenAt: { type: Date, default: Date.now },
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
    captureContext: {
      type: String,
      enum: ['FACE_IDENTITY', 'FACE_AND_CASH', 'FACE_AND_UPI_TRANSFER'],
    },
    matchedProfilePhoto: { type: Boolean },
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
    exchangeProofs: { type: [exchangeProofSchema], default: [] },
    mutualProofsVerified: { type: Boolean, default: false },
    proofMediaHashes: { type: [String], default: [] },
    biometricChallenges: { type: [biometricChallengeSchema], default: [] },
    fraudFreezeReport: { type: fraudFreezeReportSchema },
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
exchangeRecordSchema.index({ proofMediaHashes: 1 });

export const ExchangeRecord = mongoose.model<IExchangeRecord>(
  'ExchangeRecord',
  exchangeRecordSchema
);
