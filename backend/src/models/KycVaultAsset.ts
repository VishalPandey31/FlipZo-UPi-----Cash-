import mongoose, { Document, Schema } from 'mongoose';

export interface IKycVaultAsset extends Document {
  assetId: string;
  category: 'id-doc' | 'live-selfie';
  mimetype: string;
  cipherData: Buffer;
  createdAt: Date;
}

const kycVaultAssetSchema = new Schema<IKycVaultAsset>(
  {
    assetId: { type: String, required: true, unique: true, index: true },
    category: { type: String, enum: ['id-doc', 'live-selfie'], required: true },
    mimetype: { type: String, required: true },
    cipherData: { type: Buffer, required: true },
  },
  {
    timestamps: { createdAt: true, updatedAt: false },
  }
);

export const KycVaultAsset = mongoose.model<IKycVaultAsset>('KycVaultAsset', kycVaultAssetSchema);
