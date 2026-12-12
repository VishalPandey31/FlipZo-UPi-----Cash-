import mongoose, { Document, Schema, Types } from 'mongoose';

export interface IBlacklistEntry extends Document {
  _id: Types.ObjectId;
  sourceUserId: Types.ObjectId;
  reason: string;
  phone?: string;
  email?: string;
  kycFingerprint?: string;
  deviceHashes: string[];
  faceImageHashes: string[];
  faceSnapshots: string[];
  active: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const blacklistEntrySchema = new Schema<IBlacklistEntry>(
  {
    sourceUserId: { type: Schema.Types.ObjectId, ref: 'User', required: true, unique: true },
    reason: { type: String, required: true, trim: true, maxlength: 300 },
    phone: { type: String, index: true },
    email: { type: String, lowercase: true, trim: true },
    kycFingerprint: { type: String, index: true, sparse: true },
    deviceHashes: [{ type: String, index: true }],
    faceImageHashes: [{ type: String, index: true }],
    faceSnapshots: [{ type: String }],
    active: { type: Boolean, default: true, index: true },
  },
  { timestamps: true }
);

export const BlacklistEntry = mongoose.model<IBlacklistEntry>(
  'BlacklistEntry',
  blacklistEntrySchema
);
