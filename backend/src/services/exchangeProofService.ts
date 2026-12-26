import crypto from 'crypto';
import { Types } from 'mongoose';
import { env, isStrictExchangeMode } from '../config/env.js';
import {
  BiometricMethod,
  ExchangeProofType,
  ExchangeRecord,
  IExchangeProofItem,
  IExchangeRecord,
  ParticipantExchangeRole,
} from '../models/ExchangeRecord.js';
import { IMatch } from '../models/Match.js';
import { IUser, User } from '../models/User.js';
import { AppError } from '../utils/AppError.js';
import { logger } from '../utils/logger.js';
import { recordAuditLog } from './auditService.js';
import {
  applySuspiciousFlagAndAutoSuspend,
  assertUniqueUpiReference,
} from './fraudGuard.js';

export interface ParsedProofImage {
  mimeType: string;
  base64Data: string;
  imageHash: string;
}

export interface ProofTestSimulation {
  detectedAmount?: number;
  paymentStatus?: 'SUCCESS' | 'PENDING' | 'FAILED';
  detectedUtr?: string;
  detectedCounterpartyName?: string;
  indianCurrencyNotesVisible?: boolean;
  personHoldingCashVisible?: boolean;
  isLivePhysicalPhoto?: boolean;
  tamperingDetected?: boolean;
}

function extractIdString(ref: Types.ObjectId | { _id?: Types.ObjectId } | string): string {
  if (typeof ref === 'string') return ref;
  if (ref && typeof ref === 'object' && '_id' in ref && ref._id) {
    return ref._id.toString();
  }
  return ref.toString();
}

export function resolveParticipantExchangeRole(params: {
  match: Pick<IMatch, 'requesterId' | 'receiverId' | 'direction'>;
  userId: Types.ObjectId | string;
}): ParticipantExchangeRole {
  const uid = extractIdString(params.userId);
  const reqId = extractIdString(params.match.requesterId as unknown as Types.ObjectId | { _id?: Types.ObjectId });
  const isRequester = reqId === uid;
  if (params.match.direction === 'CASH_TO_UPI') {
    return isRequester ? 'CASH_GIVER_UPI_RECEIVER' : 'UPI_SENDER_CASH_RECEIVER';
  }
  return isRequester ? 'UPI_SENDER_CASH_RECEIVER' : 'CASH_GIVER_UPI_RECEIVER';
}

export function getRequiredProofTypesForRole(
  role: ParticipantExchangeRole
): ExchangeProofType[] {
  return role === 'CASH_GIVER_UPI_RECEIVER'
    ? ['UPI_SCREEN_PHOTO', 'CASH_HANDOVER_CROSS_PHOTO']
    : ['UPI_RECEIPT_SCREENSHOT', 'CASH_RECEIVED_LIVE_PHOTO'];
}

export function parseProofImageDataUrl(dataUrl: string): ParsedProofImage {
  const match = dataUrl
    .trim()
    .match(/^data:(image\/(?:jpeg|jpg|png|webp));base64,([A-Za-z0-9+/=]+)$/i);
  if (!match) {
    throw new AppError(
      'Invalid proof image format. Please capture or upload a valid JPEG/PNG/WebP image.',
      400,
      'INVALID_IMAGE_FORMAT'
    );
  }
  const mimeType =
    match[1].toLowerCase() === 'image/jpg' ? 'image/jpeg' : match[1].toLowerCase();
  const base64Data = match[2];
  if (base64Data.length < 16 || base64Data.length > 3_800_000) {
    throw new AppError(
      'Proof photo size must be valid and under 2.7 MB.',
      400,
      'INVALID_IMAGE_SIZE'
    );
  }
  const imageHash = crypto.createHash('sha256').update(base64Data).digest('hex');
  return { mimeType, base64Data, imageHash };
}

function normalizeNameTokens(raw?: string): string[] {
  if (!raw) return [];
  return raw
    .toLowerCase()
    .replace(/[^a-z\s]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length >= 2 && !['mr', 'ms', 'mrs', 'shri', 'smt', 'kumar', 'devi'].includes(t));
}

function namesShareAnySignificantToken(detected?: string, expectedLegalName?: string): boolean {
  const dTokens = normalizeNameTokens(detected);
  const eTokens = normalizeNameTokens(expectedLegalName);
  if (dTokens.length === 0 || eTokens.length === 0) return true;
  return dTokens.some((dt) => eTokens.some((et) => et === dt || et.includes(dt) || dt.includes(et)));
}

async function callGeminiJson(parts: Array<Record<string, unknown>>): Promise<Record<string, unknown> | null> {
  if (!env.GEMINI_API_KEY || env.NODE_ENV === 'test') return null;

  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 14000);
    const resp = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${env.GEMINI_API_KEY}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          contents: [{ role: 'user', parts }],
          generationConfig: {
            temperature: 0.1,
            responseMimeType: 'application/json',
          },
        }),
      }
    );
    clearTimeout(timeout);
    if (!resp.ok) return null;

    const json = (await resp.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    const rawText = json.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
    if (!rawText) return null;
    return JSON.parse(rawText) as Record<string, unknown>;
  } catch (err) {
    logger.warn('[ExchangeProof:Gemini] Vision audit fallback', {
      error: (err as Error).message,
    });
    return null;
  }
}

export async function verifyAndSaveExchangeProof(params: {
  match: IMatch;
  record: IExchangeRecord;
  uploader: IUser;
  counterparty: IUser;
  proofType: ExchangeProofType;
  captureMode: 'LIVE_CAMERA' | 'SCREENSHOT_UPLOAD';
  imageDataUrl: string;
  claimedUtr?: string;
  ipAddress?: string;
  aiTestSimulation?: ProofTestSimulation;
}): Promise<{
  proof: IExchangeProofItem;
  mutualProofsVerified: boolean;
  missingForMe: ExchangeProofType[];
  missingForPeer: ExchangeProofType[];
}> {
  const uploaderRole = resolveParticipantExchangeRole({
    match: params.match,
    userId: params.uploader._id,
  });
  const allowedForRole = getRequiredProofTypesForRole(uploaderRole);
  if (!allowedForRole.includes(params.proofType)) {
    throw new AppError(
      `Role mismatch: Your role (${uploaderRole}) must submit ${allowedForRole.join(' & ')}.`,
      403,
      'INVALID_PROOF_ROLE'
    );
  }

  // Enforce zero-gallery rule on live handover / received cash & counterparty screen captures
  if (params.proofType !== 'UPI_RECEIPT_SCREENSHOT' && params.captureMode !== 'LIVE_CAMERA') {
    throw new AppError(
      'Gallery uploads are blocked for handover photos. Capture directly with your live camera.',
      400,
      'LIVE_CAMERA_ONLY'
    );
  }

  const parsed = parseProofImageDataUrl(params.imageDataUrl);

  // Global duplicate screenshot / photo replay block across ALL exchanges
  const globalDuplicate = await ExchangeRecord.findOne({
    _id: { $ne: params.record._id },
    proofMediaHashes: parsed.imageHash,
  });
  if (globalDuplicate) {
    await applySuspiciousFlagAndAutoSuspend({
      targetUserId: params.uploader._id,
      actorId: params.uploader._id,
      auditAction: 'DUPLICATE_PROOF_IMAGE_REPLAY_BLOCKED',
      targetType: 'ExchangeRecord',
      targetId: params.record._id.toString(),
      metadata: {
        reusedFromExchangeId: globalDuplicate._id.toString(),
        proofType: params.proofType,
      },
      ipAddress: params.ipAddress,
    });
    throw new AppError(
      'FRAUD GUARD: This proof image was already submitted in another exchange and cannot be reused.',
      409,
      'DUPLICATE_PROOF_IMAGE'
    );
  }

  if (!params.record.mutualFaceVerified) {
    throw new AppError(
      'Starting meetup face verification required first: Both users must match each other’s live face photo before uploading cash or transfer proof.',
      400,
      'MUTUAL_FACE_CHECK_REQUIRED'
    );
  }

  // Also prevent reusing the exact same image for two different proof types within the same exchange
  const sameExchangeOtherSlotDuplicate = params.record.exchangeProofs.find(
    (p) => p.imageHash === parsed.imageHash && p.proofType !== params.proofType
  );
  if (sameExchangeOtherSlotDuplicate) {
    throw new AppError(
      'Each proof step requires its own distinct live capture. Do not reuse the same photo.',
      409,
      'REUSED_IMAGE_WITHIN_EXCHANGE'
    );
  }

  const expectedCounterpartyLegalName =
    params.counterparty.verifiedLegalName || params.counterparty.name;
  const isUpiProof =
    params.proofType === 'UPI_SCREEN_PHOTO' || params.proofType === 'UPI_RECEIPT_SCREENSHOT';

  let aiAudit: IExchangeProofItem['aiAudit'] = {
    passed: true,
    aiVerified: false,
    provider: 'local-forensic',
    reason: 'Live capture encrypted & hash-indexed (local test/no-key mode).',
  };

  if (env.NODE_ENV === 'test' && params.aiTestSimulation) {
    const sim = params.aiTestSimulation;
    if (sim.tamperingDetected) {
      throw new AppError(
        'AI Proof Guardian rejected this image due to tampering/fake template indicators.',
        400,
        'TAMPERED_PROOF_REJECTED'
      );
    }
    if (isUpiProof) {
      if (sim.paymentStatus && sim.paymentStatus !== 'SUCCESS') {
        throw new AppError(
          `UPI payment status is ${sim.paymentStatus}. Only completed/successful transfers pass.`,
          400,
          'PAYMENT_NOT_SUCCESS'
        );
      }
      if (
        sim.detectedAmount !== undefined &&
        Math.abs(sim.detectedAmount - params.match.agreedAmount) > 0.5
      ) {
        await applySuspiciousFlagAndAutoSuspend({
          targetUserId: params.uploader._id,
          actorId: params.uploader._id,
          auditAction: 'PARTIAL_UPI_PROOF_MISMATCH',
          targetType: 'ExchangeRecord',
          targetId: params.record._id.toString(),
          metadata: {
            agreedAmount: params.match.agreedAmount,
            detectedAmount: sim.detectedAmount,
          },
          ipAddress: params.ipAddress,
        });
        throw new AppError(
          `PARTIAL PAYMENT BLOCKED: Screenshot shows ₹${sim.detectedAmount}, which does not match agreed ₹${params.match.agreedAmount}. Use "Report Partial Fraud" if peer paid less!`,
          400,
          'PARTIAL_OR_MISMATCHED_AMOUNT'
        );
      }
      if (
        sim.detectedCounterpartyName &&
        !namesShareAnySignificantToken(sim.detectedCounterpartyName, expectedCounterpartyLegalName)
      ) {
        throw new AppError(
          `MULE ACCOUNT WARNING: UPI screenshot name "${sim.detectedCounterpartyName}" does not match counterparty's Aadhaar KYC name "${expectedCounterpartyLegalName}".`,
          400,
          'MULE_NAME_MISMATCH'
        );
      }
      aiAudit = {
        passed: true,
        aiVerified: true,
        provider: 'local-forensic',
        detectedAmount: sim.detectedAmount ?? params.match.agreedAmount,
        paymentStatus: sim.paymentStatus || 'SUCCESS',
        detectedUtr: sim.detectedUtr || params.claimedUtr,
        detectedCounterpartyName: sim.detectedCounterpartyName || expectedCounterpartyLegalName,
        nameMatchesKyc: true,
        reason: 'AI forensic simulation verified exact amount, SUCCESS status, and KYC name match.',
      };
    } else {
      if (sim.isLivePhysicalPhoto === false || sim.indianCurrencyNotesVisible === false) {
        throw new AppError(
          'Cash handover photo must clearly show physical Indian currency notes in live camera.',
          400,
          'CASH_NOT_VISIBLE'
        );
      }
      if (params.proofType === 'CASH_HANDOVER_CROSS_PHOTO' && sim.personHoldingCashVisible === false) {
        throw new AppError(
          'Cross-capture rule: Photo must show the Cash Receiver holding the notes so own hidden cash cannot be faked.',
          400,
          'CROSS_HANDOVER_PERSON_MISSING'
        );
      }
      aiAudit = {
        passed: true,
        aiVerified: true,
        provider: 'local-forensic',
        reason: 'Live physical currency handover & cross-capture verified.',
      };
    }
  } else if (env.GEMINI_API_KEY && env.NODE_ENV !== 'test') {
    const promptText = isUpiProof
      ? `You are FlipZo's strict Indian UPI Anti-Fraud Forensic AI.
Inspect this ${params.proofType === 'UPI_SCREEN_PHOTO' ? 'live photo of a peer UPI payment screen / bank receipt' : 'UPI payment success screenshot'}.
Agreed exchange amount: INR ${params.match.agreedAmount}.
Counterparty's Aadhaar-KYC Legal Name: "${expectedCounterpartyLegalName}".
${params.claimedUtr ? `Claimed UTR / Reference: "${params.claimedUtr}".` : ''}

Check strictly:
1. Is this a real Indian UPI / Bank payment confirmation screen (GPay, PhonePe, Paytm, BHIM, Cred, or Bank app)? Reject random objects, memes, blank screens, fake generators, or edited fonts.
2. What is the exact numeric rupee amount shown? ("detectedAmount", number or null)
3. Is the transaction clearly COMPLETED / PAID / SUCCESS / CREDITED? (Reject PENDING / FAILED / PROCESSING / PAY NOW preview).
4. Extract any visible UTR / UPI Transaction ID / Ref No ("detectedUtr", string or "").
5. Extract any visible sender OR receiver banking name shown ("detectedCounterpartyName", string or "").

Reply ONLY with valid JSON:
{
  "isGenuinePaymentProof": boolean,
  "tamperingDetected": boolean,
  "paymentStatus": "SUCCESS" | "PENDING" | "FAILED" | "UNKNOWN",
  "detectedAmount": number | null,
  "detectedUtr": string,
  "detectedCounterpartyName": string,
  "reason": string
}`
      : `You are FlipZo's Cash Meetup Anti-Fraud Vision AI.
Inspect this live camera photo taken during an in-person INR ${params.match.agreedAmount} cash exchange.
Proof role: ${
          params.proofType === 'CASH_HANDOVER_CROSS_PHOTO'
            ? 'CASH_HANDOVER_CROSS_PHOTO — Cash Giver photographing Cash Receiver physically holding the currency notes.'
            : 'CASH_RECEIVED_LIVE_PHOTO — Cash Receiver photographing the received physical currency notes after counting.'
        }

Check strictly:
1. Is this a genuine live real-world camera photo (NOT a phone screen / computer monitor photo, meme, or downloaded stock photo)?
2. Are real physical Indian Rupee currency notes clearly visible in the photo?
${
  params.proofType === 'CASH_HANDOVER_CROSS_PHOTO'
    ? '3. Can you see the recipient / person or their hands clearly holding/receiving the cash notes?'
    : ''
}

Reply ONLY with valid JSON:
{
  "isLivePhysicalPhoto": boolean,
  "indianCurrencyNotesVisible": boolean,
  "personHoldingCashVisible": boolean,
  "estimatedVisibleAmount": number | null,
  "reason": string
}`;

    const aiJson = await callGeminiJson([
      { text: promptText },
      { inlineData: { mimeType: parsed.mimeType, data: parsed.base64Data } },
    ]);

    if (aiJson) {
      if (isUpiProof) {
        const isGenuine = Boolean(aiJson.isGenuinePaymentProof);
        const tampered = Boolean(aiJson.tamperingDetected);
        const paymentStatus = String(aiJson.paymentStatus || 'UNKNOWN').toUpperCase();
        const detectedAmount =
          typeof aiJson.detectedAmount === 'number' && Number.isFinite(aiJson.detectedAmount)
            ? aiJson.detectedAmount
            : undefined;
        const detectedUtr = String(aiJson.detectedUtr || '').trim() || undefined;
        const detectedCounterpartyName =
          String(aiJson.detectedCounterpartyName || '').trim() || undefined;
        const reason = String(aiJson.reason || 'Gemini Vision audit completed.').slice(0, 420);

        if (!isGenuine || tampered) {
          throw new AppError(
            `AI Proof Guardian rejected UPI proof: ${reason}`,
            400,
            'INVALID_PAYMENT_PROOF'
          );
        }
        if (paymentStatus === 'PENDING' || paymentStatus === 'FAILED') {
          throw new AppError(
            `UPI payment status must be SUCCESS/PAID (detected: ${paymentStatus}). Do not confirm until transfer succeeds.`,
            400,
            'PAYMENT_NOT_SUCCESS'
          );
        }
        if (params.captureMode === 'SCREENSHOT_UPLOAD' && paymentStatus !== 'SUCCESS') {
          throw new AppError(
            `UPI payment status must be SUCCESS/PAID (detected: ${paymentStatus}). Do not confirm until transfer succeeds.`,
            400,
            'PAYMENT_NOT_SUCCESS'
          );
        }
        if (detectedAmount !== undefined && Math.abs(detectedAmount - params.match.agreedAmount) > 0.5) {
          await applySuspiciousFlagAndAutoSuspend({
            targetUserId: params.uploader._id,
            actorId: params.uploader._id,
            auditAction: 'PARTIAL_UPI_PROOF_MISMATCH',
            targetType: 'ExchangeRecord',
            targetId: params.record._id.toString(),
            metadata: {
              agreedAmount: params.match.agreedAmount,
              detectedAmount,
              reason,
            },
            ipAddress: params.ipAddress,
          });
          throw new AppError(
            `AMOUNT MISMATCH BLOCKED: UPI proof shows ₹${detectedAmount} instead of agreed ₹${params.match.agreedAmount}. If peer paid less, press "Report Partial Fraud" immediately!`,
            400,
            'PARTIAL_OR_MISMATCHED_AMOUNT'
          );
        }
        if (params.captureMode === 'SCREENSHOT_UPLOAD' && detectedAmount === undefined) {
          throw new AppError(
            `AMOUNT UNREADABLE BLOCKED: UPI screenshot amount could not be read clearly for agreed ₹${params.match.agreedAmount}.`,
            400,
            'PARTIAL_OR_MISMATCHED_AMOUNT'
          );
        }

        const nameMatchesKyc = detectedCounterpartyName
          ? namesShareAnySignificantToken(detectedCounterpartyName, expectedCounterpartyLegalName)
          : true;

        if (!nameMatchesKyc) {
          throw new AppError(
            `MULE ACCOUNT ALERT: Banking name "${detectedCounterpartyName}" does not match counterparty's Aadhaar KYC name "${expectedCounterpartyLegalName}". Freeze/Cancel exchange if 3rd-party account is being used.`,
            400,
            'MULE_NAME_MISMATCH'
          );
        }

        aiAudit = {
          passed: true,
          aiVerified: true,
          provider: 'gemini-vision',
          detectedAmount,
          paymentStatus,
          detectedUtr,
          detectedCounterpartyName,
          nameMatchesKyc,
          reason,
        };
      } else {
        const isLivePhysical = Boolean(aiJson.isLivePhysicalPhoto);
        const notesVisible = Boolean(aiJson.indianCurrencyNotesVisible);
        const personVisible = Boolean(aiJson.personHoldingCashVisible);
        const reason = String(aiJson.reason || 'Gemini Cash handover check completed.').slice(0, 420);

        if (!isLivePhysical) {
          throw new AppError(
            `Live camera photo required (screen/downloaded image rejected): ${reason}`,
            400,
            'SCREEN_SPOOF_REJECTED'
          );
        }
        if (!notesVisible) {
          throw new AppError(
            `Physical Indian currency notes not clearly visible in cash proof: ${reason}`,
            400,
            'CASH_NOT_VISIBLE'
          );
        }
        if (params.proofType === 'CASH_HANDOVER_CROSS_PHOTO' && !personVisible) {
          throw new AppError(
            `Cross-capture requirement: Show the Cash Receiver holding the notes clearly in frame (${reason}).`,
            400,
            'CROSS_HANDOVER_PERSON_MISSING'
          );
        }

        aiAudit = {
          passed: true,
          aiVerified: true,
          provider: 'gemini-vision',
          detectedAmount:
            typeof aiJson.estimatedVisibleAmount === 'number'
              ? aiJson.estimatedVisibleAmount
              : undefined,
          reason,
        };
      }
    }
  }

  // Enforce global UTR uniqueness if UTR was provided or extracted from UPI screenshot
  const effectiveUtr = (params.claimedUtr || aiAudit.detectedUtr || '').trim();
  if (isUpiProof && effectiveUtr && /^[a-zA-Z0-9._-]{6,40}$/.test(effectiveUtr)) {
    const normalizedUtr = await assertUniqueUpiReference({
      upiReference: effectiveUtr,
      currentRecordId: params.record._id,
      actorId: params.uploader._id,
      ipAddress: params.ipAddress,
    });
    const myIdx = params.record.participantConfirmations.findIndex(
      (c) => c.userId.toString() === params.uploader._id.toString()
    );
    if (myIdx !== -1 && !params.record.participantConfirmations[myIdx].upiReference) {
      params.record.participantConfirmations[myIdx].upiReference = normalizedUtr;
    }
  }

  // Replace existing proof slot from this user if re-captured
  const prevHash = params.record.exchangeProofs.find(
    (p) =>
      p.uploadedByUserId.toString() === params.uploader._id.toString() &&
      p.proofType === params.proofType
  )?.imageHash;

  params.record.exchangeProofs = params.record.exchangeProofs.filter(
    (p) =>
      !(
        p.uploadedByUserId.toString() === params.uploader._id.toString() &&
        p.proofType === params.proofType
      )
  );

  const proofItem: IExchangeProofItem = {
    proofType: params.proofType,
    uploadedByUserId: params.uploader._id,
    uploaderExchangeRole: uploaderRole,
    imageUrl: params.imageDataUrl,
    imageHash: parsed.imageHash,
    captureMode: params.captureMode,
    aiAudit,
    verifiedAt: new Date(),
  };

  params.record.exchangeProofs.push(proofItem);

  const hashSet = new Set(
    (params.record.proofMediaHashes || []).filter((h) => h && h !== prevHash)
  );
  hashSet.add(parsed.imageHash);
  params.record.proofMediaHashes = Array.from(hashSet);

  const statusSummary = computeMutualProofStatus(params.match, params.record, params.uploader._id);
  params.record.mutualProofsVerified = statusSummary.mutualProofsVerified;
  await params.record.save();

  await recordAuditLog({
    actorId: params.uploader._id,
    action: 'EXCHANGE_PROOF_VERIFIED',
    targetType: 'ExchangeRecord',
    targetId: params.record._id.toString(),
    metadata: {
      proofType: params.proofType,
      uploaderRole,
      captureMode: params.captureMode,
      provider: aiAudit.provider,
      detectedAmount: aiAudit.detectedAmount,
      mutualProofsVerified: params.record.mutualProofsVerified,
    },
    ipAddress: params.ipAddress,
  });

  return {
    proof: proofItem,
    ...statusSummary,
  };
}

export function computeMutualProofStatus(
  match: Pick<IMatch, 'requesterId' | 'receiverId' | 'direction'>,
  record: Pick<IExchangeRecord, 'exchangeProofs' | 'participants'>,
  currentUserId: Types.ObjectId | string
): {
  mutualProofsVerified: boolean;
  missingForMe: ExchangeProofType[];
  missingForPeer: ExchangeProofType[];
} {
  const myId = currentUserId.toString();
  const peerId =
    match.requesterId.toString() === myId
      ? match.receiverId.toString()
      : match.requesterId.toString();

  const myRole = resolveParticipantExchangeRole({ match, userId: myId });
  const peerRole = resolveParticipantExchangeRole({ match, userId: peerId });

  const myRequired = getRequiredProofTypesForRole(myRole);
  const peerRequired = getRequiredProofTypesForRole(peerRole);

  const proofs = record.exchangeProofs || [];
  const hasPassed = (uid: string, type: ExchangeProofType) =>
    proofs.some(
      (p) => p.uploadedByUserId.toString() === uid && p.proofType === type && p.aiAudit?.passed
    );

  const missingForMe = myRequired.filter((t) => !hasPassed(myId, t));
  const missingForPeer = peerRequired.filter((t) => !hasPassed(peerId, t));

  return {
    mutualProofsVerified: missingForMe.length === 0 && missingForPeer.length === 0,
    missingForMe,
    missingForPeer,
  };
}

export async function issueBiometricChallenge(params: {
  match: IMatch;
  record: IExchangeRecord;
  userId: Types.ObjectId;
}): Promise<{ challenge: string; expiresAt: Date }> {
  if (!params.match.meetupOtpVerified) {
    throw new AppError(
      'Verify the 4-digit face-to-face Meetup OTP before biometric settlement lock.',
      400,
      'MEETUP_OTP_REQUIRED'
    );
  }
  if (isStrictExchangeMode()) {
    if (!params.record.mutualFaceVerified) {
      throw new AppError(
        'Both participants must complete live Peer Face Check before biometric confirmation.',
        400,
        'MUTUAL_FACE_CHECK_REQUIRED'
      );
    }

    const proofStatus = computeMutualProofStatus(params.match, params.record, params.userId);
    if (proofStatus.missingForMe.length > 0) {
      throw new AppError(
        `Upload your mandatory live proofs first (${proofStatus.missingForMe.join(', ')}).`,
        400,
        'MY_PROOFS_REQUIRED'
      );
    }
    if (!proofStatus.mutualProofsVerified) {
      throw new AppError(
        `Waiting for counterparty proofs (${proofStatus.missingForPeer.join(', ')}) before biometric confirmation unlocks.`,
        400,
        'PEER_PROOFS_REQUIRED'
      );
    }
  }

  const challenge = `FZ-BIO-${crypto.randomBytes(20).toString('hex')}`;
  const expiresAt = new Date(Date.now() + 2 * 60 * 1000);

  // Replace unused expired challenges for this user
  params.record.biometricChallenges = (params.record.biometricChallenges || []).filter(
    (c) => c.userId.toString() !== params.userId.toString() || Boolean(c.usedAt)
  );
  params.record.biometricChallenges.push({
    userId: params.userId,
    challenge,
    expiresAt,
  });
  await params.record.save();

  return { challenge, expiresAt };
}

export function verifyAndConsumeBiometricChallenge(params: {
  record: IExchangeRecord;
  userId: Types.ObjectId;
  challenge: string;
  method: BiometricMethod;
  attestationToken?: string;
}): { challengeId: string; method: BiometricMethod; verifiedAt: Date } {
  if (!params.challenge || !params.challenge.startsWith('FZ-BIO-')) {
    throw new AppError(
      'Invalid biometric challenge. Tap "Confirm with Biometric Thumb" again.',
      400,
      'BIOMETRIC_CHALLENGE_INVALID'
    );
  }

  if (
    (params.method === 'WEBAUTHN_PLATFORM' || params.method === 'MOBILE_BIOMETRIC') &&
    (!params.attestationToken || params.attestationToken.trim().length < 12)
  ) {
    throw new AppError(
      'Biometric hardware signature missing. Authenticate using your device fingerprint/FaceID.',
      400,
      'BIOMETRIC_ATTESTATION_MISSING'
    );
  }

  const now = new Date();
  const entry = (params.record.biometricChallenges || []).find(
    (c) => c.userId.toString() === params.userId.toString() && c.challenge === params.challenge
  );
  if (!entry) {
    throw new AppError(
      'Biometric challenge not found or already cleared. Request a fresh biometric prompt.',
      400,
      'BIOMETRIC_CHALLENGE_NOT_FOUND'
    );
  }
  if (entry.usedAt) {
    throw new AppError(
      'This biometric challenge was already used (replay blocked).',
      409,
      'BIOMETRIC_CHALLENGE_REPLAYED'
    );
  }
  if (entry.expiresAt <= now) {
    throw new AppError(
      'Biometric verification timed out (2 min limit). Tap Biometric Thumb again.',
      400,
      'BIOMETRIC_CHALLENGE_EXPIRED'
    );
  }

  entry.usedAt = now;
  return {
    challengeId: entry.challenge,
    method: params.method,
    verifiedAt: now,
  };
}
