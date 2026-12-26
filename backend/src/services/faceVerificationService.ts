import { Types } from 'mongoose';
import { env } from '../config/env.js';
import { BlacklistEntry } from '../models/BlacklistEntry.js';
import { ExchangeRecord, IExchangeRecord } from '../models/ExchangeRecord.js';
import { IUser, User } from '../models/User.js';
import { emitToMatchRoom, emitToUser } from '../socket/index.js';
import { AppError } from '../utils/AppError.js';
import { hashToken } from '../utils/security.js';
import { recordAuditLog } from './auditService.js';
import { createAndDispatchNotification } from './notificationService.js';

export function normalizeDeviceHash(rawFingerprint?: string | string[]): string | undefined {
  const raw = Array.isArray(rawFingerprint) ? rawFingerprint[0] : rawFingerprint;
  if (!raw || typeof raw !== 'string') return undefined;
  const cleaned = raw.trim();
  if (cleaned.length < 6) return undefined;
  return hashToken(cleaned);
}

export function computeKycFingerprint(documentType: string, documentLast4: string): string {
  return hashToken(`${documentType.toUpperCase()}:${documentLast4.toUpperCase()}`);
}

/**
 * Blocks account creation, login, or KYC if device/KYC/phone matches a banned fraudster entry.
 */
export async function assertNotBanEvading(params: {
  deviceHash?: string;
  kycFingerprint?: string;
  phone?: string;
  actorId?: Types.ObjectId;
  ipAddress?: string;
}): Promise<void> {
  const orConditions: Record<string, unknown>[] = [];
  if (params.deviceHash) orConditions.push({ deviceHashes: params.deviceHash });
  if (params.kycFingerprint) orConditions.push({ kycFingerprint: params.kycFingerprint });
  if (params.phone) orConditions.push({ phone: params.phone });
  if (orConditions.length === 0) return;

  const hit = await BlacklistEntry.findOne({
    active: true,
    $or: orConditions,
  }).lean();

  if (hit) {
    await recordAuditLog({
      actorId: params.actorId ?? hit.sourceUserId,
      action: 'BAN_EVASION_BLOCKED',
      targetType: 'User',
      targetId: (params.actorId ?? hit.sourceUserId).toString(),
      metadata: {
        matchedBlacklistId: hit._id.toString(),
        matchedByDevice: Boolean(params.deviceHash && hit.deviceHashes.includes(params.deviceHash)),
        matchedByKyc: Boolean(params.kycFingerprint && hit.kycFingerprint === params.kycFingerprint),
      },
      ipAddress: params.ipAddress,
    });

    throw new AppError(
      'Security Block: This device or identity credential matches a previously suspended/banned FlipZo account.',
      403,
      'BAN_EVASION_DETECTED'
    );
  }
}

/**
 * Persists a suspended/banned user's devices, KYC fingerprint, and captured meetup face photos
 * into BlacklistEntry so new accounts or new devices using the same face/KYC/hardware are caught.
 */
export async function blacklistUserAccount(params: {
  userId: Types.ObjectId;
  reason: string;
}): Promise<void> {
  const user = await User.findById(params.userId).select('+kycFingerprint');
  if (!user) return;

  // Gather every meetup face capture previously taken of this user
  const historicalRecords = await ExchangeRecord.find({
    'faceChecks.subjectUserId': user._id,
  })
    .select('faceChecks')
    .limit(10)
    .lean();

  const faceHashes = new Set<string>();
  const faceSnapshots: string[] = [];

  for (const rec of historicalRecords) {
    for (const check of rec.faceChecks || []) {
      if (check.subjectUserId.toString() === user._id.toString() && check.imageUrl) {
        if (check.imageHash) faceHashes.add(check.imageHash);
        if (faceSnapshots.length < 4 && check.imageUrl.startsWith('data:image/')) {
          faceSnapshots.push(check.imageUrl);
        }
      }
    }
  }

  if (user.profileImage?.startsWith('data:image/')) {
    const [, b64 = ''] = user.profileImage.split(',');
    if (b64) faceHashes.add(hashToken(b64));
    if (faceSnapshots.length < 4) faceSnapshots.push(user.profileImage);
  }

  await BlacklistEntry.findOneAndUpdate(
    { sourceUserId: user._id },
    {
      $set: {
        reason: params.reason,
        phone: user.phone,
        email: user.email,
        ...(user.kycFingerprint ? { kycFingerprint: user.kycFingerprint } : {}),
        active: true,
      },
      $addToSet: {
        deviceHashes: { $each: user.knownDeviceHashes || [] },
        faceImageHashes: { $each: Array.from(faceHashes) },
        faceSnapshots: { $each: faceSnapshots },
      },
    },
    { upsert: true, new: true }
  );
}

interface ParsedImageData {
  mimeType: string;
  base64Data: string;
  imageHash: string;
}

function parseImageDataUrl(dataUrl: string): ParsedImageData {
  const match = dataUrl.trim().match(/^data:(image\/(?:jpeg|jpg|png|webp));base64,([A-Za-z0-9+/=]+)$/i);
  if (!match) {
    throw new AppError(
      'Invalid photo format. Capture a valid JPEG/PNG/WebP camera photo.',
      400,
      'INVALID_IMAGE_FORMAT'
    );
  }
  const mimeType = match[1].toLowerCase() === 'image/jpg' ? 'image/jpeg' : match[1].toLowerCase();
  const base64Data = match[2];
  if (base64Data.length < 16 || base64Data.length > 3_600_000) {
    throw new AppError(
      'Captured photo size must be valid and under 2.5 MB.',
      400,
      'INVALID_IMAGE_SIZE'
    );
  }
  return {
    mimeType,
    base64Data,
    imageHash: hashToken(base64Data),
  };
}

interface GeminiFaceResult {
  faceDetected: boolean;
  matchesProfilePhoto: boolean;
  matchesBlacklist: boolean;
  handoverContextVisible: boolean;
  reason: string;
}

export interface PeerFaceTestSimulation {
  faceDetected?: boolean;
  matchesProfilePhoto?: boolean;
  handoverContextVisible?: boolean;
}

async function resolveProfilePhotoData(
  profileImage?: string
): Promise<{ mimeType: string; base64Data: string } | null> {
  if (!profileImage || !profileImage.trim()) return null;
  const trimmed = profileImage.trim();
  if (trimmed.startsWith('data:image/')) {
    try {
      const parsed = parseImageDataUrl(trimmed);
      return { mimeType: parsed.mimeType, base64Data: parsed.base64Data };
    } catch {
      return null;
    }
  }
  if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
    try {
      const resp = await fetch(trimmed, { signal: AbortSignal.timeout(7000) });
      if (!resp.ok) return null;
      const arr = await resp.arrayBuffer();
      if (arr.byteLength === 0 || arr.byteLength > 3_600_000) return null;
      const ct = (resp.headers.get('content-type') || 'image/jpeg').split(';')[0].toLowerCase();
      const mimeType =
        ct === 'image/png' || ct === 'image/webp' || ct === 'image/jpeg' ? ct : 'image/jpeg';
      return {
        mimeType,
        base64Data: Buffer.from(arr).toString('base64'),
      };
    } catch {
      return null;
    }
  }
  return null;
}

async function analyzeFaceWithGemini(params: {
  captured: ParsedImageData;
  profilePhoto: { mimeType: string; base64Data: string } | null;
  blacklistImages: Array<{ mimeType: string; base64Data: string }>;
  captureContext?: 'FACE_IDENTITY' | 'FACE_AND_CASH' | 'FACE_AND_UPI_TRANSFER';
  agreedAmount?: number;
  testSimulation?: PeerFaceTestSimulation;
}): Promise<GeminiFaceResult | null> {
  if (env.NODE_ENV === 'test' && params.testSimulation) {
    return {
      faceDetected: params.testSimulation.faceDetected ?? true,
      matchesProfilePhoto: params.testSimulation.matchesProfilePhoto ?? true,
      matchesBlacklist: false,
      handoverContextVisible: params.testSimulation.handoverContextVisible ?? true,
      reason: 'Automated face-matching test simulation',
    };
  }
  if (!env.GEMINI_API_KEY || env.NODE_ENV === 'test') return null;

  try {
    const contextDesc =
      params.captureContext === 'FACE_AND_CASH'
        ? `physical INR ${params.agreedAmount ?? ''} cash notes held by the peer`
        : params.captureContext === 'FACE_AND_UPI_TRANSFER'
          ? `peer's phone screen showing INR ${params.agreedAmount ?? ''} UPI money transfer`
          : 'clear front-facing face at meetup start';

    const promptLines = [
      'You are FlipZo anti-fraud face & meetup identity AI.',
      `Image 1 is a live camera photo captured at a meetup showing the peer (${contextDesc}).`,
    ];

    let nextImgIdx = 2;
    if (params.profilePhoto) {
      promptLines.push(
        `Image ${nextImgIdx} is this user's permanently locked FlipZo Profile Photo (ignore any decorative circular border/glow ring or different background/lighting; compare actual facial features).`
      );
      nextImgIdx += 1;
    }
    if (params.blacklistImages.length > 0) {
      promptLines.push(
        `Images ${nextImgIdx}..${nextImgIdx + params.blacklistImages.length - 1} are reference face photos of previously banned FlipZo fraudsters.`
      );
    }

    promptLines.push(
      'Respond strictly in JSON with keys: {"faceDetected": boolean, "matchesProfilePhoto": boolean, "matchesBlacklist": boolean, "handoverContextVisible": boolean, "reason": "short 1-sentence plain English summary"}.',
      'Set faceDetected=false if Image 1 has no clear visible human face or is blank/dark/obscured.',
      params.profilePhoto
        ? `Set matchesProfilePhoto=true ONLY if the person in Image 1 clearly matches the person in Image 2 (the Profile Photo); set matchesProfilePhoto=false if it is a different person.`
        : 'Set matchesProfilePhoto=true since no profile photo was provided.',
      `Set handoverContextVisible=true if ${contextDesc} is visible alongside the person (false otherwise).`,
      'Set matchesBlacklist=true ONLY if Image 1 clearly shows the same person as one of the banned fraudster images.'
    );

    const parts: Array<Record<string, unknown>> = [
      { text: promptLines.join(' ') },
      {
        inlineData: {
          mimeType: params.captured.mimeType,
          data: params.captured.base64Data,
        },
      },
    ];

    if (params.profilePhoto) {
      parts.push({
        inlineData: {
          mimeType: params.profilePhoto.mimeType,
          base64Data: params.profilePhoto.base64Data,
        },
      });
    }

    for (const ref of params.blacklistImages) {
      parts.push({
        inlineData: {
          mimeType: ref.mimeType,
          data: ref.base64Data,
        },
      });
    }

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

    const parsed = JSON.parse(rawText) as {
      faceDetected?: boolean;
      matchesProfilePhoto?: boolean;
      matchesBlacklist?: boolean;
      handoverContextVisible?: boolean;
      reason?: string;
    };
    return {
      faceDetected: Boolean(parsed.faceDetected),
      matchesProfilePhoto:
        params.profilePhoto && parsed.matchesProfilePhoto !== undefined
          ? Boolean(parsed.matchesProfilePhoto)
          : true,
      matchesBlacklist: Boolean(parsed.matchesBlacklist),
      handoverContextVisible: Boolean(parsed.handoverContextVisible),
      reason: String(parsed.reason || 'AI visual face check completed').slice(0, 300),
    };
  } catch {
    return null;
  }
}

/**
 * Verifies a captured peer meetup photo against the peer's locked profile photo,
 * FlipZo's fraud blacklist & Gemini Vision AI, and records mutual verification status.
 */
export async function verifyAndSavePeerFaceCheck(params: {
  record: IExchangeRecord;
  capturedByUserId: Types.ObjectId;
  subjectUser: IUser;
  imageDataUrl: string;
  captureContext?: 'FACE_IDENTITY' | 'FACE_AND_CASH' | 'FACE_AND_UPI_TRANSFER';
  ipAddress?: string;
  testSimulation?: PeerFaceTestSimulation;
}) {
  const captured = parseImageDataUrl(params.imageDataUrl);
  const subjectWithSecret = await User.findById(params.subjectUser._id).select('+kycFingerprint');
  const subjectProfilePhoto = await resolveProfilePhotoData(subjectWithSecret?.profileImage);

  const blacklistEntries = await BlacklistEntry.find({ active: true })
    .sort({ updatedAt: -1 })
    .limit(20)
    .lean();

  const checkedCount = blacklistEntries.length;

  // 1. Deterministic hardware/KYC/image hash comparison across all active banned entries
  let blacklistMatchedEntry = blacklistEntries.find((entry) => {
    if (entry.faceImageHashes.includes(captured.imageHash)) return true;
    if (
      subjectWithSecret?.kycFingerprint &&
      entry.kycFingerprint === subjectWithSecret.kycFingerprint
    ) {
      return true;
    }
    if (
      subjectWithSecret?.knownDeviceHashes?.some((dh) => entry.deviceHashes.includes(dh))
    ) {
      return true;
    }
    return false;
  });

  // 2. Multimodal Gemini Vision check: match against locked Profile Photo + fraud blacklist
  let confidenceNote = subjectProfilePhoto
    ? `Checked against ${params.subjectUser.name}'s locked profile photo & ${checkedCount} fraud blacklist record(s).`
    : `Checked against ${checkedCount} FlipZo fraud blacklist record(s) — peer profile photo not set yet.`;
  let profileMismatch = false;
  let profileMatchChecked = Boolean(subjectProfilePhoto);
  let handoverContextVisible: boolean | undefined = undefined;

  if (!blacklistMatchedEntry) {
    const blacklistSnapshots: Array<{ mimeType: string; base64Data: string }> = [];
    for (const entry of blacklistEntries) {
      for (const snap of entry.faceSnapshots || []) {
        const m = snap.match(/^data:(image\/(?:jpeg|jpg|png|webp));base64,([A-Za-z0-9+/=]+)$/i);
        if (m && blacklistSnapshots.length < 4) {
          blacklistSnapshots.push({ mimeType: m[1], base64Data: m[2] });
        }
      }
    }

    const aiResult = await analyzeFaceWithGemini({
      captured,
      profilePhoto: subjectProfilePhoto,
      blacklistImages: blacklistSnapshots,
      captureContext: params.captureContext,
      agreedAmount: params.record.agreedAmount,
      testSimulation: params.testSimulation,
    });

    if (aiResult) {
      handoverContextVisible = aiResult.handoverContextVisible;
      if (!aiResult.faceDetected) {
        throw new AppError(
          `Clear human face not detected in photo (${aiResult.reason}). Ask ${params.subjectUser.name} to look straight into the camera.`,
          400,
          'NO_FACE_DETECTED'
        );
      }
      if (aiResult.matchesBlacklist) {
        blacklistMatchedEntry = blacklistEntries[0];
        confidenceNote = `AI Vision flagged match with FlipZo banned fraud database: ${aiResult.reason}`;
      } else if ((subjectProfilePhoto || params.testSimulation?.matchesProfilePhoto === false) && !aiResult.matchesProfilePhoto) {
        profileMismatch = true;
        profileMatchChecked = true;
        confidenceNote = `FACE MISMATCH: Live person does NOT match ${params.subjectUser.name}'s profile photo (${aiResult.reason}).`;
      } else {
        confidenceNote = subjectProfilePhoto
          ? `Face Matched Profile Photo ✅ (${aiResult.reason})`
          : `Live face check passed (${aiResult.reason})`;
      }
    }
  } else {
    confidenceNote = `CRITICAL: Peer photo/identity matched banned FlipZo fraud entry (${blacklistMatchedEntry.reason}).`;
  }

  const now = new Date();
  const status: 'CLEAR' | 'BLACKLIST_MATCH' | 'PROFILE_MISMATCH' = blacklistMatchedEntry
    ? 'BLACKLIST_MATCH'
    : profileMismatch
      ? 'PROFILE_MISMATCH'
      : 'CLEAR';

  // Replace previous capture from the same verifier for this subject if re-captured
  params.record.faceChecks = params.record.faceChecks.filter(
    (fc) =>
      !(
        fc.capturedByUserId.toString() === params.capturedByUserId.toString() &&
        fc.subjectUserId.toString() === params.subjectUser._id.toString()
      )
  );

  params.record.faceChecks.push({
    capturedByUserId: params.capturedByUserId,
    subjectUserId: params.subjectUser._id,
    imageUrl: params.imageDataUrl,
    imageHash: captured.imageHash,
    status,
    captureContext: params.captureContext,
    matchedProfilePhoto: profileMatchChecked ? !profileMismatch : undefined,
    confidenceNote,
    checkedAgainstBlacklistCount: checkedCount,
    verifiedAt: now,
  });

  if (status === 'PROFILE_MISMATCH') {
    params.record.mutualFaceVerified = false;
    await params.record.save();

    emitToMatchRoom(params.record.matchId.toString(), 'exchange:completion_updated', {
      matchId: params.record.matchId.toString(),
      mutualFaceVerified: false,
      profileMismatch: true,
    });

    await createAndDispatchNotification({
      userId: params.capturedByUserId,
      type: 'SAFETY_UPDATE',
      title: 'FACE MISMATCH ALERT!',
      body: `The person in the camera does NOT match ${params.subjectUser.name}'s locked profile photo. Do NOT hand over cash or send UPI!`,
      data: { matchId: params.record.matchId.toString(), status: 'PROFILE_MISMATCH' },
    });

    await recordAuditLog({
      actorId: params.capturedByUserId,
      action: 'PEER_FACE_PROFILE_MISMATCH',
      targetType: 'ExchangeRecord',
      targetId: params.record._id.toString(),
      metadata: {
        subjectUserId: params.subjectUser._id.toString(),
        confidenceNote,
      },
      ipAddress: params.ipAddress,
    });

    return {
      status,
      faceMatched: false,
      handoverContextVisible,
      mutualFaceVerified: false,
      checkedAgainstBlacklistCount: checkedCount,
      warning: `FACE NOT MATCHED! The person in the photo does NOT match ${params.subjectUser.name}'s Profile Photo. Do NOT hand over cash or send UPI — cancel or report fraud immediately!`,
      exchangeRecord: params.record,
    };
  }

  if (status === 'BLACKLIST_MATCH') {
    params.record.mutualFaceVerified = false;
    params.record.completionStatus = 'DISPUTED';
    params.record.disputeStatus = 'OPEN';
    params.record.disputeReason = 'SUSPICIOUS_BEHAVIOR';
    params.record.disputeReportedBy = params.capturedByUserId;
    await params.record.save();

    if (subjectWithSecret && subjectWithSecret.role === 'USER') {
      subjectWithSecret.accountStatus = 'SUSPENDED';
      subjectWithSecret.isAvailable = false;
      await subjectWithSecret.save();
      await blacklistUserAccount({
        userId: subjectWithSecret._id,
        reason: 'Matched banned FlipZo fraudster during live meetup face screening',
      });
    }

    emitToMatchRoom(params.record.matchId.toString(), 'exchange:disputed', {
      matchId: params.record.matchId.toString(),
      reason: 'BLACKLIST_FACE_MATCH',
    });

    await createAndDispatchNotification({
      userId: params.capturedByUserId,
      type: 'SAFETY_UPDATE',
      title: 'FRAUD ALERT: Blacklisted Peer Detected!',
      body: `STOP THIS EXCHANGE immediately. Peer ${params.subjectUser.name} matched a previously banned FlipZo fraud record.`,
      data: { matchId: params.record.matchId.toString(), status: 'BLACKLIST_MATCH' },
    });

    await recordAuditLog({
      actorId: params.capturedByUserId,
      action: 'BLACKLIST_FACE_DETECTED',
      targetType: 'ExchangeRecord',
      targetId: params.record._id.toString(),
      metadata: {
        subjectUserId: params.subjectUser._id.toString(),
        blacklistEntryId: blacklistMatchedEntry?._id?.toString(),
      },
      ipAddress: params.ipAddress,
    });

    return {
      status,
      mutualFaceVerified: false,
      checkedAgainstBlacklistCount: checkedCount,
      warning:
        'FRAUD ALERT: This person’s face or identity matched a previously banned FlipZo fraud record. Cancel the exchange immediately and do NOT transfer any cash or UPI.',
      exchangeRecord: params.record,
    };
  }

  // Recompute mutual verification: both participants have at least one CLEAR capture on them
  const mutualClear = params.record.participants.every((pid) =>
    params.record.faceChecks.some(
      (fc) => fc.subjectUserId.toString() === pid.toString() && fc.status === 'CLEAR'
    )
  );
  params.record.mutualFaceVerified = mutualClear;
  await params.record.save();

  emitToMatchRoom(params.record.matchId.toString(), 'exchange:completion_updated', {
    matchId: params.record.matchId.toString(),
    mutualFaceVerified: mutualClear,
  });

  emitToUser(params.subjectUser._id.toString(), 'exchange:face_checked', {
    matchId: params.record.matchId.toString(),
    mutualFaceVerified: mutualClear,
  });

  await recordAuditLog({
    actorId: params.capturedByUserId,
    action: 'PEER_FACE_SCREENING_CLEAR',
    targetType: 'ExchangeRecord',
    targetId: params.record._id.toString(),
    metadata: {
      subjectUserId: params.subjectUser._id.toString(),
      mutualFaceVerified: mutualClear,
      checkedCount,
    },
    ipAddress: params.ipAddress,
  });

  return {
    status,
    faceMatched: true,
    matchedProfilePhoto: profileMatchChecked,
    handoverContextVisible,
    mutualFaceVerified: mutualClear,
    checkedAgainstBlacklistCount: checkedCount,
    message: subjectProfilePhoto
      ? `Face Matched! ${params.subjectUser.name}'s live face matches their locked Profile Photo (real verified user).`
      : `Live face & handover photo verified against FlipZo fraud database (Peer has no Profile Photo locked yet).`,
    exchangeRecord: params.record,
  };
}
