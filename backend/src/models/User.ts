import mongoose, { Document, Schema, Types } from 'mongoose';

export type UserRole = 'USER' | 'ADMIN' | 'SUPPORT';
export type AccountStatus = 'ACTIVE' | 'SUSPENDED' | 'BANNED';
export type VerificationLevel = 'UNVERIFIED' | 'BASIC' | 'VERIFIED';

export interface IUser extends Document {
  _id: Types.ObjectId;
  name: string;
  email?: string;
  phone: string;
  passwordHash: string;
  profileImage?: string;
  profilePhotoLocked?: boolean;
  role: UserRole;
  verificationStatus: {
    emailVerified: boolean;
    phoneVerified: boolean;
    identityVerified: boolean;
    liveSelfieVerified?: boolean;
    level: VerificationLevel;
  };
  isAvailable: boolean;
  preferredMeetupArea: string;
  currentLocation?: {
    type: 'Point';
    coordinates: [number, number]; // [lng, lat]
  };
  currentAreaLabel?: string;
  lastLocationAt?: Date;
  reputation: {
    score: number;
    totalRatings: number;
    completedExchanges: number;
    cancelledExchanges: number;
    disputedExchanges: number;
  };
  accountStatus: AccountStatus;
  blockedUsers: Types.ObjectId[];
  notificationPreferences: {
    push: boolean;
    email: boolean;
    nearbyAlerts: boolean;
    chatAlerts: boolean;
  };
  fcmTokens: string[];
  knownDeviceHashes: string[];
  kycFingerprint?: string;
  aadhaarHmacHash?: string;
  panHmacHash?: string;
  upiHmacHash?: string;
  boundUpiId?: string;
  verifiedLegalName?: string;
  encryptedKycProfile?: {
    legalNameEnc?: string;
    maskedAadhaarEnc?: string;
    maskedPanEnc?: string;
    liveSelfieAssetKeyEnc?: string;
    documentAssetKeyEnc?: string;
    panAssetKeyEnc?: string;
    consentAcceptedAt?: Date;
    kycProvider?: string;
  };
  cancelCooldownUntil?: Date;
  recentCancelTimestamps?: Date[];
  suspiciousFlagsCount: number;
  lastActiveAt: Date;
  passwordResetTokenHash?: string;
  passwordResetExpiresAt?: Date;
  emailVerificationTokenHash?: string;
  emailVerificationExpiresAt?: Date;
  createdAt: Date;
  updatedAt: Date;
  toPublicProfile(): PublicUserProfile;
  toOwnProfile(): OwnUserProfile;
}

export interface PublicUserProfile {
  id: string;
  name: string;
  verifiedLegalName?: string;
  boundUpiId?: string;
  profileImage?: string;
  profilePhotoLocked?: boolean;
  verificationStatus: IUser['verificationStatus'];
  isAvailable: boolean;
  preferredMeetupArea: string;
  currentLocation?: {
    type: 'Point';
    coordinates: [number, number]; // [lng, lat]
  };
  currentAreaLabel?: string;
  lastLocationAt?: Date;
  reputation: IUser['reputation'];
  accountStatus: AccountStatus;
  createdAt: Date;
}

export interface OwnUserProfile extends PublicUserProfile {
  email?: string;
  phone: string;
  role: UserRole;
  notificationPreferences: IUser['notificationPreferences'];
  blockedUsers: string[];
  cancelCooldownUntil?: Date;
  suspiciousFlagsCount: number;
}

const userSchema = new Schema<IUser>(
  {
    name: { type: String, required: true, trim: true, minlength: 2, maxlength: 80 },
    email: { type: String, unique: true, sparse: true, lowercase: true, trim: true },
    phone: { type: String, required: true, unique: true, trim: true },
    passwordHash: { type: String, required: true, select: false },
    profileImage: { type: String, default: '' },
    profilePhotoLocked: { type: Boolean, default: false },
    role: { type: String, enum: ['USER', 'ADMIN', 'SUPPORT'], default: 'USER' },
    verificationStatus: {
      emailVerified: { type: Boolean, default: false },
      phoneVerified: { type: Boolean, default: false },
      identityVerified: { type: Boolean, default: false },
      liveSelfieVerified: { type: Boolean, default: false },
      level: { type: String, enum: ['UNVERIFIED', 'BASIC', 'VERIFIED'], default: 'UNVERIFIED' },
    },
    isAvailable: { type: Boolean, default: true },
    preferredMeetupArea: { type: String, default: '', maxlength: 120 },
    currentLocation: {
      type: { type: String, enum: ['Point'] },
      coordinates: { type: [Number] },
    },
    currentAreaLabel: { type: String, default: '', maxlength: 120 },
    lastLocationAt: { type: Date },
    reputation: {
      score: { type: Number, default: 0, min: 0, max: 5 },
      totalRatings: { type: Number, default: 0, min: 0 },
      completedExchanges: { type: Number, default: 0, min: 0 },
      cancelledExchanges: { type: Number, default: 0, min: 0 },
      disputedExchanges: { type: Number, default: 0, min: 0 },
    },
    accountStatus: { type: String, enum: ['ACTIVE', 'SUSPENDED', 'BANNED'], default: 'ACTIVE' },
    blockedUsers: [{ type: Schema.Types.ObjectId, ref: 'User' }],
    notificationPreferences: {
      push: { type: Boolean, default: true },
      email: { type: Boolean, default: true },
      nearbyAlerts: { type: Boolean, default: true },
      chatAlerts: { type: Boolean, default: true },
    },
    fcmTokens: [{ type: String }],
    knownDeviceHashes: [{ type: String }],
    kycFingerprint: { type: String, select: false, index: true, sparse: true },
    aadhaarHmacHash: { type: String, select: false, index: true, sparse: true },
    panHmacHash: { type: String, select: false, index: true, sparse: true },
    upiHmacHash: { type: String, select: false, index: true, sparse: true },
    boundUpiId: { type: String, lowercase: true, trim: true, maxlength: 120 },
    verifiedLegalName: { type: String, trim: true, maxlength: 120 },
    encryptedKycProfile: {
      type: {
        legalNameEnc: { type: String },
        maskedAadhaarEnc: { type: String },
        maskedPanEnc: { type: String },
        liveSelfieAssetKeyEnc: { type: String },
        documentAssetKeyEnc: { type: String },
        panAssetKeyEnc: { type: String },
        consentAcceptedAt: { type: Date },
        kycProvider: { type: String },
      },
      select: false,
    },
    cancelCooldownUntil: { type: Date },
    recentCancelTimestamps: [{ type: Date }],
    suspiciousFlagsCount: { type: Number, default: 0, min: 0 },
    lastActiveAt: { type: Date, default: Date.now },
    passwordResetTokenHash: { type: String, select: false },
    passwordResetExpiresAt: { type: Date, select: false },
    emailVerificationTokenHash: { type: String, select: false },
    emailVerificationExpiresAt: { type: Date, select: false },
  },
  { timestamps: true }
);

userSchema.index({ accountStatus: 1, isAvailable: 1 });
userSchema.index({ currentLocation: '2dsphere' });
userSchema.index({ role: 1 });
userSchema.index({ createdAt: -1 });

userSchema.methods.toPublicProfile = function (this: IUser): PublicUserProfile {
  return {
    id: this._id.toString(),
    name: this.name,
    ...(this.verifiedLegalName ? { verifiedLegalName: this.verifiedLegalName } : {}),
    ...(this.boundUpiId ? { boundUpiId: this.boundUpiId } : {}),
    profileImage: this.profileImage || undefined,
    profilePhotoLocked: Boolean(
      this.profilePhotoLocked || (this.profileImage && this.profileImage.trim().length > 0)
    ),
    verificationStatus: this.verificationStatus,
    isAvailable: this.isAvailable,
    preferredMeetupArea: this.preferredMeetupArea,
    reputation: this.reputation,
    accountStatus: this.accountStatus,
    createdAt: this.createdAt,
  };
};

userSchema.methods.toOwnProfile = function (this: IUser): OwnUserProfile {
  const coords = this.currentLocation?.coordinates;
  const hasRealLocation =
    Array.isArray(coords) && coords.length === 2 && (coords[0] !== 0 || coords[1] !== 0);

  return {
    ...this.toPublicProfile(),
    email: this.email,
    phone: this.phone,
    role: this.role,
    ...(hasRealLocation ? { currentLocation: this.currentLocation } : {}),
    ...(this.currentAreaLabel ? { currentAreaLabel: this.currentAreaLabel } : {}),
    ...(this.lastLocationAt ? { lastLocationAt: this.lastLocationAt } : {}),
    notificationPreferences: this.notificationPreferences,
    blockedUsers: (this.blockedUsers || []).map((id) => id.toString()),
    ...(this.cancelCooldownUntil ? { cancelCooldownUntil: this.cancelCooldownUntil } : {}),
    suspiciousFlagsCount: this.suspiciousFlagsCount,
  };
};

export const User = mongoose.model<IUser>('User', userSchema);
