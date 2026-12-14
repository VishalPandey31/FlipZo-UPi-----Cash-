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
    coordinates: [number, number]; // [lng, lat]
  };
  currentAreaLabel?: string;
  lastLocationAt?: string;
  notificationPreferences: {
    push: boolean;
    email: boolean;
    nearbyAlerts: boolean;
    chatAlerts: boolean;
  };
  blockedUsers: string[];
  cancelCooldownUntil?: string;
  suspiciousFlagsCount: number;
}

export interface ExchangeRequestItem {
  id: string;
  direction: ExchangeDirection;
  amount: number;
  minimumMatchAmount: number;
  maximumMatchAmount: number;
  allowPartialMatch: boolean;
  approximateLocation: [number, number]; // [lng, lat]
  areaLabel: string;
  searchRadiusKm: number;
  status: 'SEARCHING' | 'MATCHED' | 'EXPIRED' | 'CANCELLED' | 'COMPLETED';
  note?: string;
  expiresAt: string;
  createdAt: string;
}

export interface CandidateMatch {
  requestId: string;
  user: PublicUser;
  direction: ExchangeDirection;
  requestedAmount: number;
  agreedAmount: number;
  allowPartialMatch: boolean;
  compatibilityType: 'EXACT' | 'PARTIAL';
  distanceKm: number;
  etaMinutes?: number;
  geohashCell?: string;
  dispatchRing?: number;
  approximateLocation: [number, number];
  areaLabel: string;
  matchScore: number;
  scoreBreakdown: {
    amountScore: number;
    distanceScore: number;
    reputationScore: number;
    reliabilityScore: number;
  };
  note?: string;
  expiresAt: string;
}

export interface NearbyOnlinePeer {
  user: PublicUser;
  distanceKm: number;
  etaMinutes?: number;
  geohashCell?: string;
  approximateLocation: [number, number];
  areaLabel: string;
  lastLocationAt?: string;
}

export interface DispatchTelemetry {
  geohashCell: string;
  scannedRadiusKm: number;
  activeRingLabel: string;
  compatibleCount: number;
  nearbyAlertedCount: number;
  closestEtaMinutes: number | null;
  dispatchLatencyMs: number;
}

export interface RapidoBroadcastItem {
  requestId: string;
  requester: PublicUser;
  direction: ExchangeDirection;
  amount: number;
  distanceKm: number;
  etaMinutes?: number;
  approximateLocation?: [number, number];
  areaLabel: string;
  headline: string;
  message: string;
  note?: string;
  expiresAt: string;
}

export interface MatchInvitation {
  id: string;
  role: 'REQUESTER' | 'RECEIVER';
  requester: PublicUser;
  receiver: PublicUser;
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
  status: string;
  expiresAt: string;
  createdAt: string;
}

export type ParticipantExchangeRole =
  | 'CASH_GIVER_UPI_RECEIVER'
  | 'UPI_SENDER_CASH_RECEIVER';

export type ExchangeProofType =
  | 'UPI_SCREEN_PHOTO'
  | 'UPI_RECEIPT_SCREENSHOT'
  | 'CASH_HANDOVER_CROSS_PHOTO'
  | 'CASH_RECEIVED_LIVE_PHOTO';

export interface ExchangeProofItem {
  proofType: ExchangeProofType;
  uploadedByUserId: string;
  uploaderExchangeRole: ParticipantExchangeRole;
  imageUrl?: string;
  imageHash: string;
  captureMode: 'LIVE_CAMERA' | 'SCREENSHOT_UPLOAD';
  aiAudit: {
    passed: boolean;
    aiVerified: boolean;
    provider: string;
    detectedAmount?: number;
    paymentStatus?: string;
    detectedUtr?: string;
    detectedCounterpartyName?: string;
    nameMatchesKyc?: boolean;
    reason: string;
  };
  verifiedAt: string;
}

export interface ParticipantConfirmation {
  userId: string;
  confirmed: boolean;
  statement: string;
  confirmedAt?: string;
  ratingGiven?: number;
  upiReference?: string;
  biometricVerified?: boolean;
  biometricMethod?: 'MOBILE_BIOMETRIC' | 'WEBAUTHN_PLATFORM' | 'LAN_HOLD_ATTESTATION';
  biometricVerifiedAt?: string;
}

export interface ActiveMatchDetail {
  id: string;
  myRole: 'REQUESTER' | 'RECEIVER';
  myExchangeRole?: ParticipantExchangeRole;
  counterparty: PublicUser;
  direction: ExchangeDirection;
  agreedAmount: number;
  distanceKm: number;
  matchScore: number;
  scoreBreakdown?: {
    amountScore: number;
    distanceScore: number;
    reputationScore: number;
    reliabilityScore: number;
  };
  status: string;
  meetupPoint?: {
    label: string;
    coordinates?: [number, number];
    proposedBy?: string;
  };
  meetupOtpVerified?: boolean;
  meetupOtpVerifiedAt?: string;
  meetupOtpCode?: string;
  acceptedAt?: string;
  expiresAt?: string;
  exchangeRecord?: {
    id: string;
    exchangeCode: string;
    completionStatus: string;
    participantConfirmations: ParticipantConfirmation[];
    faceChecks?: Array<{
      capturedByUserId: string;
      subjectUserId: string;
      imageUrl: string;
      status: 'CLEAR' | 'BLACKLIST_MATCH' | 'PROFILE_MISMATCH' | 'NO_FACE_DETECTED';
      confidenceNote: string;
      checkedAgainstBlacklistCount: number;
      verifiedAt: string;
    }>;
    mutualFaceVerified?: boolean;
    exchangeProofs?: ExchangeProofItem[];
    mutualProofsVerified?: boolean;
    fraudFreezeReport?: {
      reasonCode: string;
      receivedAmount?: number;
      shortfallAmount?: number;
      description: string;
      complaintCode?: string;
      complaintId?: string;
      frozenAt: string;
    };
    riskDisclaimerAcceptedBy?: string[];
    disputeStatus: string;
    disputeReason?: string;
    completedAt?: string;
  } | null;
}

export interface ChatMessage {
  id: string;
  matchId: string;
  senderId: string;
  message: string;
  messageType: 'USER' | 'SYSTEM';
  redacted: boolean;
  readBy: string[];
  createdAt: string;
}

export interface NotificationItem {
  id: string;
  type: string;
  title: string;
  body: string;
  data?: Record<string, unknown>;
  readStatus: boolean;
  createdAt: string;
}

export interface ExchangeHistoryItem {
  id: string;
  exchangeCode: string;
  matchId: string;
  direction: ExchangeDirection;
  agreedAmount: number;
  completionStatus: string;
  participantConfirmations: ParticipantConfirmation[];
  disputeStatus: string;
  disputeReason?: string;
  counterparty: PublicUser | null;
  createdAt: string;
  completedAt?: string;
}
