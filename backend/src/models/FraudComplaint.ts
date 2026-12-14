import mongoose, { Document, Schema, Types } from 'mongoose';

export interface IFraudComplaint extends Document {
  _id: Types.ObjectId;
  complaintCode: string;
  reporterId?: Types.ObjectId;
  accusedUserId?: Types.ObjectId;
  accusedNameHint?: string;
  exchangeRecordId?: Types.ObjectId;
  matchId?: Types.ObjectId;
  disputedAmount?: number;
  receivedAmount?: number;
  shortfallAmount?: number;
  reasonCode?: string;
  utrCounterProof?: string;
  resolutionDecision: 'PENDING_REVIEW' | 'CONFIRM_SCAM_BAN' | 'FALSE_CLAIM_REJECTED';
  adminNotes?: string;
  resolvedBy?: Types.ObjectId;
  resolvedAt?: Date;
  summary: string;
  evidenceSnapshot: {
    reporterName: string;
    reporterPhone?: string;
    reporterEmail?: string;
    accusedName?: string;
    accusedPhone?: string;
    accusedEmail?: string;
    accusedVerificationLevel?: string;
    accusedDeviceCount?: number;
    exchangeCode?: string;
    meetupArea?: string;
    meetupCoordinates?: [number, number];
    faceCheckCaptured?: boolean;
    proofPhotosCapturedCount?: number;
    fraudEvidenceCaptured?: boolean;
  };
  ownerAlertEmail?: string;
  ownerAlertPhone?: string;
  ownerEmailDelivered: boolean;
  ownerSmsDelivered: boolean;
  status: 'ESCALATED' | 'UNDER_REVIEW' | 'RESOLVED';
  createdAt: Date;
  updatedAt: Date;
}

const fraudComplaintSchema = new Schema<IFraudComplaint>(
  {
    complaintCode: { type: String, required: true, unique: true, index: true },
    reporterId: { type: Schema.Types.ObjectId, ref: 'User', index: true },
    accusedUserId: { type: Schema.Types.ObjectId, ref: 'User', index: true },
    accusedNameHint: { type: String, maxlength: 100 },
    exchangeRecordId: { type: Schema.Types.ObjectId, ref: 'ExchangeRecord' },
    matchId: { type: Schema.Types.ObjectId, ref: 'Match' },
    disputedAmount: { type: Number },
    receivedAmount: { type: Number },
    shortfallAmount: { type: Number },
    reasonCode: { type: String, maxlength: 60 },
    utrCounterProof: { type: String },
    resolutionDecision: {
      type: String,
      enum: ['PENDING_REVIEW', 'CONFIRM_SCAM_BAN', 'FALSE_CLAIM_REJECTED'],
      default: 'PENDING_REVIEW',
    },
    adminNotes: { type: String, maxlength: 1000 },
    resolvedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    resolvedAt: { type: Date },
    summary: { type: String, required: true, maxlength: 1500 },
    evidenceSnapshot: {
      reporterName: { type: String, default: 'FlipZo User' },
      reporterPhone: { type: String },
      reporterEmail: { type: String },
      accusedName: { type: String },
      accusedPhone: { type: String },
      accusedEmail: { type: String },
      accusedVerificationLevel: { type: String },
      accusedDeviceCount: { type: Number, default: 0 },
      exchangeCode: { type: String },
      meetupArea: { type: String },
      meetupCoordinates: { type: [Number] },
      faceCheckCaptured: { type: Boolean, default: false },
      proofPhotosCapturedCount: { type: Number, default: 0 },
      fraudEvidenceCaptured: { type: Boolean, default: false },
    },
    ownerAlertEmail: { type: String },
    ownerAlertPhone: { type: String },
    ownerEmailDelivered: { type: Boolean, default: false },
    ownerSmsDelivered: { type: Boolean, default: false },
    status: {
      type: String,
      enum: ['ESCALATED', 'UNDER_REVIEW', 'RESOLVED'],
      default: 'ESCALATED',
    },
  },
  { timestamps: true }
);

export const FraudComplaint = mongoose.model<IFraudComplaint>(
  'FraudComplaint',
  fraudComplaintSchema
);
