export type UserRole = 'USER' | 'ADMIN' | 'SUPPORT';
export type AccountStatus = 'ACTIVE' | 'SUSPENDED' | 'BANNED';
export type VerificationLevel = 'UNVERIFIED' | 'BASIC' | 'VERIFIED';
export type ExchangeDirection = 'CASH_TO_UPI' | 'UPI_TO_CASH';

export interface VerificationStatus {
  emailVerified: boolean;
  phoneVerified: boolean;
  identityVerified: boolean;
  liveSelfieVerified?: boolean;
  level: VerificationLevel;
}

export interface Reputation {
  score: number;
  totalRatings: number;
  completedExchanges: number;
  cancelledExchanges: number;
  disputedExchanges: number;
}

export interface PublicUser {
  id: string;
  name: string;
  verifiedLegalName?: string;
  boundUpiId?: string;
  profileImage?: string;
  profilePhotoLocked?: boolean;
  verificationStatus: VerificationStatus;
  isAvailable: boolean;
  preferredMeetupArea: string;
  reputation: Reputation;
  accountStatus: AccountStatus;
  createdAt: string;
}

export interface OwnUser extends PublicUser {
  email?: string;
  phone: string;
  role: UserRole;
  currentLocation?: {
    type: 'Point';
    coordinates: [number, number];
  };
  currentAreaLabel?: string;
  lastLocationAt?: string;
  blockedUsers: string[];
  notificationPreferences?: {
    push: boolean;
    email: boolean;
    nearbyAlerts: boolean;
    chatAlerts: boolean;
  };
  cancelCooldownUntil?: string;
  suspiciousFlagsCount: number;
}

export interface CandidateMatch {
  requestId: string;
  user: PublicUser;
  direction: ExchangeDirection;
  requestedAmount: number;
  agreedAmount: number;
  distanceKm: number;
  etaMinutes?: number;
  approximateLocation: [number, number];
  areaLabel: string;
  matchScore: number;
  expiresAt: string;
}

export interface NearbyOnlinePeer {
  user: PublicUser;
  distanceKm: number;
  etaMinutes?: number;
  approximateLocation: [number, number];
  areaLabel: string;
}

export interface RapidoBroadcastItem {
  requestId: string;
  requester: PublicUser;
  direction: ExchangeDirection;
  amount: number;
  distanceKm: number;
  etaMinutes: number;
  approximateLocation: [number, number];
  areaLabel: string;
  note?: string;
  expiresAt: string;
}

export interface BroadcastOfferItem {
  matchId: string;
  requestId: string;
  peer: PublicUser;
  direction: ExchangeDirection;
  amount: number;
  distanceKm: number;
  etaMinutes: number;
  matchScore: number;
  areaLabel: string;
  createdAt?: string;
}

export type ParticipantExchangeRole =
  | 'CASH_GIVER_UPI_RECEIVER'
  | 'UPI_SENDER_CASH_RECEIVER';

export type ExchangeProofType =
  | 'UPI_SCREEN_PHOTO'
  | 'UPI_RECEIPT_SCREENSHOT'
  | 'CASH_HANDOVER_CROSS_PHOTO'
  | 'CASH_RECEIVED_LIVE_PHOTO';

export interface ActiveMatchDetail {
  id: string;
  myRole: 'REQUESTER' | 'RECEIVER';
  myExchangeRole?: ParticipantExchangeRole;
  counterparty: PublicUser;
  direction: ExchangeDirection;
  agreedAmount: number;
  distanceKm: number;
  livePeerDistanceKm?: number;
  livePeerEtaMinutes?: number;
  myLocation?: [number, number];
  peerLocation?: [number, number];
  peerAreaLabel?: string;
  matchScore: number;
  status: string;
  meetupPoint?: {
    label: string;
    coordinates?: [number, number];
    proposedBy?: string;
    myDistanceToMeetupKm?: number;
    myEtaToMeetupMinutes?: number;
    peerDistanceToMeetupKm?: number;
    peerEtaToMeetupMinutes?: number;
  };
  meetupOtpVerified: boolean;
  meetupOtpCode?: string;
  acceptedAt?: string;
}

export interface ExchangeRecordItem {
  id?: string;
  _id?: string;
  exchangeCode: string;
  completionStatus: string;
  upiReference?: string;
  meetupOtpVerified?: boolean;
  mutualFaceVerified?: boolean;
  mutualProofsVerified?: boolean;
  riskDisclaimerAcceptedBy?: string[];
  faceChecks?: Array<{
    subjectUserId: string;
    capturedByUserId: string;
    status: string;
    captureContext?: 'FACE_AND_CASH' | 'FACE_AND_UPI_TRANSFER';
    matchedProfilePhoto?: boolean;
    confidenceNote?: string;
  }>;
  exchangeProofs?: Array<{
    proofType: ExchangeProofType;
    uploadedByUserId: string;
    uploaderExchangeRole: ParticipantExchangeRole;
    aiAudit: {
      passed: boolean;
      detectedAmount?: number;
      reason: string;
    };
  }>;
  fraudFreezeReport?: {
    reasonCode: string;
    complaintCode?: string;
    complaintId?: string;
    shortfallAmount?: number;
    description: string;
  };
  participantConfirmations: Array<{
    userId: string;
    confirmed: boolean;
    statement: string;
    upiReference?: string;
    ratingGiven?: number;
    biometricVerified?: boolean;
    biometricMethod?: string;
  }>;
}

export interface ChatMessage {
  id: string;
  senderId: string;
  messageType: 'TEXT' | 'SYSTEM';
  message: string;
  createdAt: string;
}
