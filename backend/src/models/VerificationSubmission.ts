import mongoose, { Document, Schema, Types } from 'mongoose';

export type VerificationType = 'IDENTITY_KYC' | 'FULL_KYC' | 'EMAIL' | 'MOBILE_OTP';
export type VerificationSubmissionStatus = 'PENDING' | 'APPROVED' | 'REJECTED';

export interface IVerificationSubmission extends Document {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  type: VerificationType;
  documentType?: string;
  documentUrl?: string;
  documentLast4?: string;
  encryptedKycSnapshot?: {
    legalNameEnc?: string;
    maskedAadhaarEnc?: string;
    maskedPanEnc?: string;
    documentAssetKeyEnc?: string;
    panAssetKeyEnc?: string;
    selfieAssetKeyEnc?: string;
    kycProvider?: string;
    aadhaarHmacHash?: string;
    panHmacHash?: string;
    consentAcceptedAt?: Date;
  };
  status: VerificationSubmissionStatus;
  reviewerId?: Types.ObjectId;
  reviewerNotes?: string;
  createdAt: Date;
  updatedAt: Date;
}

const verificationSubmissionSchema = new Schema<IVerificationSubmission>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    type: {
      type: String,
      enum: ['IDENTITY_KYC', 'FULL_KYC', 'EMAIL', 'MOBILE_OTP'],
      required: true,
    },
    documentType: { type: String, maxlength: 60 },
    documentUrl: { type: String, maxlength: 500 },
    documentLast4: { type: String, maxlength: 8 },
    encryptedKycSnapshot: {
      type: {
        legalNameEnc: { type: String },
        maskedAadhaarEnc: { type: String },
        maskedPanEnc: { type: String },
        documentAssetKeyEnc: { type: String },
        panAssetKeyEnc: { type: String },
        selfieAssetKeyEnc: { type: String },
        kycProvider: { type: String },
        aadhaarHmacHash: { type: String },
        panHmacHash: { type: String },
        consentAcceptedAt: { type: Date },
      },
      select: false,
    },
    status: {
      type: String,
      enum: ['PENDING', 'APPROVED', 'REJECTED'],
      default: 'PENDING',
    },
    reviewerId: { type: Schema.Types.ObjectId, ref: 'User' },
    reviewerNotes: { type: String, maxlength: 500 },
  },
  { timestamps: true }
);

verificationSubmissionSchema.index({ userId: 1, type: 1, createdAt: -1 });
verificationSubmissionSchema.index({ status: 1, createdAt: -1 });

export const VerificationSubmission = mongoose.model<IVerificationSubmission>(
  'VerificationSubmission',
  verificationSubmissionSchema
);
