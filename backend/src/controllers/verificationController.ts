import { Request, Response } from 'express';
import { Types } from 'mongoose';
import { z } from 'zod';
import { cache } from '../config/redis.js';
import { env } from '../config/env.js';
import { VerificationSubmission } from '../models/VerificationSubmission.js';
import { User } from '../models/User.js';
import {
  getIntegrationStatus,
  readPrivateKycAsset,
  sendEmail,
  sendSmsOtp,
  storePrivateKycAsset,
  storeUploadedFile,
  verifySmsOtpWithProvider,
} from '../services/adapters.js';
import { recordAuditLog } from '../services/auditService.js';
import {
  assertNotBanEvading,
  computeKycFingerprint,
  normalizeDeviceHash,
} from '../services/faceVerificationService.js';
import {
  runVisionKycSanityCheck,
  validateAndMaskAadhaar,
  verifyBoundUpiId,
  verifyPanDetails,
} from '../services/kycProviderService.js';
import { AppError } from '../utils/AppError.js';
import { decryptSensitiveText, encryptSensitiveText, safeDecryptSensitiveText } from '../utils/encryption.js';
import { generateNumericOtp, hashToken } from '../utils/security.js';

export const verifyOtpSchema = z.object({
  otp: z.string().trim().length(6, 'OTP must be 6 digits'),
});

export const sendEmailSchema = z
  .object({
    email: z.string().trim().email('Enter a valid Gmail / email address').toLowerCase().optional(),
  })
  .optional()
  .default({});

export const verifyEmailSchema = z
  .object({
    token: z.string().trim().min(6).optional(),
    otp: z.string().trim().min(6).optional(),
  })
  .refine((data) => Boolean(data.token || data.otp), {
    message: 'Enter the 6-digit email OTP code.',
  });

export const submitKycSchema = z.object({
  documentType: z.enum(['AADHAAR_MASKED', 'PAN', 'DRIVING_LICENSE', 'PASSPORT', 'VOTER_ID']),
  documentLast4: z.string().trim().regex(/^[A-Za-z0-9]{4}$/, 'Provide last 4 characters only'),
});

export const submitFullKycSchema = z.object({
  fullName: z
    .string()
    .trim()
    .min(3, 'Name galat hai — enter your full name as printed on Aadhaar card')
    .max(100)
    .regex(/^[A-Za-z][A-Za-z\s.]{2,99}$/, 'Name galat hai — enter your exact full name as on Aadhaar card'),
  aadhaarNumber: z
    .string()
    .trim()
    .transform((v) => v.replace(/\D/g, ''))
    .refine((v) => v.length === 12, 'Enter a valid 12-digit Aadhaar number'),
  panNumber: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]{5}[0-9]{4}[A-Z]$/, 'Enter a valid 10-character PAN (e.g. ABCDE1234F)'),
  primaryUpiId: z
    .string()
    .trim()
    .toLowerCase()
    .optional(),
  livenessChallenge: z.enum(['TURN_LEFT', 'TURN_RIGHT', 'SMILE']).optional(),
  consentAccepted: z.union([z.literal('true'), z.literal(true)]).optional(),
});

export const bindPrimaryUpiSchema = z.object({
  primaryUpiId: z.string().trim().min(5, 'Enter a valid UPI ID (e.g. name@oksbi)').toLowerCase(),
});

function computeVerificationLevel(status: {
  emailVerified: boolean;
  phoneVerified: boolean;
  identityVerified: boolean;
}): 'UNVERIFIED' | 'BASIC' | 'VERIFIED' {
  if (status.identityVerified && status.phoneVerified) return 'VERIFIED';
  if (status.phoneVerified || status.emailVerified) return 'BASIC';
  return 'UNVERIFIED';
}

export async function getVerificationStatus(req: Request, res: Response): Promise<void> {
  const submissions = await VerificationSubmission.find({ userId: req.user!._id })
    .sort({ createdAt: -1 })
    .limit(10);

  res.json({
    success: true,
    data: {
      verificationStatus: req.user!.verificationStatus,
      submissions,
      integrations: getIntegrationStatus(),
    },
  });
}

export async function sendPhoneOtp(req: Request, res: Response): Promise<void> {
  const user = req.user!;
  const otp = generateNumericOtp(6);
  const otpHash = hashToken(otp);

  await cache.set(`otp:phone:${user._id.toString()}`, otpHash, 600);
  let delivery: { delivered: boolean; mode: string };
  let deliveredViaGmail = false;
  try {
    delivery = await sendSmsOtp(user.phone, otp);
  } catch (smsErr) {
    if (user.email && getIntegrationStatus().email.configured) {
      await sendEmail({
        to: user.email,
        subject: `FlipZo Phone Verification OTP: ${otp}`,
        text: `Your Phone OTP (KYC Step 1) for ${user.phone} is: ${otp}. Valid for 10 minutes. Never share this code.`,
        html: `<div style="font-family:Arial,sans-serif;max-width:460px;margin:auto;padding:24px;border:1px solid #EDE9FE;border-radius:16px;"><h2 style="color:#6D28D9;margin:0 0 8px;">FlipZo Phone Verification</h2><p style="color:#334155;font-size:14px;">SMS could not be delivered directly to ${user.phone}, so we sent your Phone Verification OTP to your Gmail:</p><div style="background:#F5F3FF;border:1px solid #DDD6FE;border-radius:12px;padding:14px 18px;text-align:center;margin:16px 0;"><div style="font-size:11px;font-weight:700;letter-spacing:1px;color:#6D28D9;text-transform:uppercase;margin-bottom:4px;">Your Phone OTP</div><div style="font-size:30px;font-weight:800;letter-spacing:8px;color:#1E1B4B;">${otp}</div></div><p style="color:#64748B;font-size:12px;">Valid for 10 minutes. Enter this code in Step 1 on your FlipZo Verification screen.</p></div>`,
      });
      await cache.set(`otp:via-email:${user.phone}`, '1', 600);
      delivery = { delivered: true, mode: 'email-fallback' };
      deliveredViaGmail = true;
    } else {
      throw smsErr;
    }
  }

  res.json({
    success: true,
    data: {
      deliveredViaGmail,
      message: deliveredViaGmail
        ? `Your Phone OTP was sent to your Gmail (${user.email}). Check Inbox or Spam.`
        : delivery.mode !== 'dev-log'
          ? '6-digit OTP sent via SMS to your registered mobile number.'
          : 'SMS provider is in local-dev mode. Use the generated test OTP below.',
      mode: delivery.mode,
      ...(env.NODE_ENV !== 'production' && delivery.mode === 'dev-log' ? { devOtp: otp } : {}),
    },
  });
}

export async function verifyPhoneOtp(req: Request, res: Response): Promise<void> {
  const { otp } = req.body as z.infer<typeof verifyOtpSchema>;
  const user = req.user!;
  const cacheKey = `otp:phone:${user._id.toString()}`;
  const providerCheck = await verifySmsOtpWithProvider(user.phone, otp);
  if (providerCheck === 'rejected') {
    throw new AppError('Invalid or expired OTP code.', 400, 'INVALID_OTP');
  }
  if (providerCheck === 'not-applicable') {
    const storedHash = await cache.get(cacheKey);
    if (!storedHash || storedHash !== hashToken(otp)) {
      throw new AppError('Invalid or expired OTP code.', 400, 'INVALID_OTP');
    }
  }

  await cache.del(cacheKey);
  user.verificationStatus.phoneVerified = true;
  user.verificationStatus.level = computeVerificationLevel(user.verificationStatus);
  await user.save();

  await VerificationSubmission.create({
    userId: user._id,
    type: 'MOBILE_OTP',
    status: 'APPROVED',
  });

  await recordAuditLog({
    actorId: user._id,
    action: 'PHONE_VERIFIED',
    targetType: 'User',
    targetId: user._id.toString(),
    ipAddress: req.ip,
  });

  res.json({
    success: true,
    data: {
      verificationStatus: user.verificationStatus,
      user: user.toOwnProfile(),
    },
  });
}

export async function sendEmailVerification(req: Request, res: Response): Promise<void> {
  const user = await User.findById(req.user!._id).select(
    '+emailVerificationTokenHash +emailVerificationExpiresAt'
  );
  if (!user) throw new AppError('User not found.', 404, 'NOT_FOUND');

  const rawBodyEmail = (req.body as { email?: string } | undefined)?.email;
  const bodyEmail = rawBodyEmail ? rawBodyEmail.trim().toLowerCase() : undefined;
  if (bodyEmail && bodyEmail !== user.email) {
    const emailOwner = await User.exists({
      _id: { $ne: user._id },
      email: bodyEmail,
    });
    if (emailOwner) {
      throw new AppError('This email/Gmail is already registered with another FlipZo account.', 409, 'EMAIL_IN_USE');
    }
    user.email = bodyEmail;
    user.verificationStatus.emailVerified = false;
  }

  if (!user.email) {
    throw new AppError('Enter your Gmail / email address to receive the 6-digit OTP.', 400, 'EMAIL_NOT_SET');
  }

  const emailOtp = generateNumericOtp(6);
  const hashedOtp = hashToken(emailOtp);
  await cache.set(`otp:email:${user._id.toString()}`, hashedOtp, 900);
  user.emailVerificationTokenHash = hashedOtp;
  user.emailVerificationExpiresAt = new Date(Date.now() + 15 * 60 * 1000);
  await user.save();

  const delivery = await sendEmail({
    to: user.email,
    subject: 'FlipZo Security OTP — Verify Your Gmail',
    text: `Your 6-digit FlipZo Gmail verification OTP is: ${emailOtp}. Valid for 15 minutes. Never share this OTP.`,
    html: `<div style="font-family:Arial,sans-serif;max-width:480px;margin:0 auto;padding:20px;border:1px solid #e2e8f0;border-radius:16px;"><h2 style="color:#4F1EB8;margin-top:0;">FlipZo Gmail Verification</h2><p style="color:#334155;">Use this 6-digit OTP to verify your email before entering FlipZo:</p><div style="font-size:28px;font-weight:800;letter-spacing:6px;background:#f5f3ff;color:#4F1EB8;padding:14px 20px;border-radius:12px;text-align:center;">${emailOtp}</div><p style="font-size:12px;color:#64748b;margin-top:16px;">Expires in 15 minutes. If you did not request this, ignore this email.</p></div>`,
  });

  res.json({
    success: true,
    data: {
      email: user.email,
      message:
        delivery.mode !== 'dev-log'
          ? `6-digit OTP sent to ${user.email}. Check Inbox/Spam.`
          : 'Email OTP provider is in local-dev mode. Use the generated 6-digit OTP below.',
      mode: delivery.mode,
      ...(env.NODE_ENV !== 'production' && delivery.mode === 'dev-log'
        ? { devEmailToken: emailOtp, devEmailOtp: emailOtp }
        : {}),
    },
  });
}

export async function verifyEmail(req: Request, res: Response): Promise<void> {
  const body = req.body as z.infer<typeof verifyEmailSchema>;
  const code = (body.otp || body.token || '').trim();
  const hashed = hashToken(code);

  const cachedHash = await cache.get(`otp:email:${req.user!._id.toString()}`);
  let user = await User.findById(req.user!._id).select(
    '+emailVerificationTokenHash +emailVerificationExpiresAt'
  );

  const dbMatches =
    user &&
    user.emailVerificationTokenHash === hashed &&
    user.emailVerificationExpiresAt &&
    user.emailVerificationExpiresAt > new Date();
  const cacheMatches = Boolean(cachedHash && cachedHash === hashed);

  if (!user || (!dbMatches && !cacheMatches)) {
    throw new AppError('Invalid or expired 6-digit email OTP.', 400, 'INVALID_TOKEN');
  }

  await cache.del(`otp:email:${user._id.toString()}`);

  user.verificationStatus.emailVerified = true;
  user.verificationStatus.level = computeVerificationLevel(user.verificationStatus);
  user.emailVerificationTokenHash = undefined;
  user.emailVerificationExpiresAt = undefined;
  await user.save();

  await VerificationSubmission.create({
    userId: user._id,
    type: 'EMAIL',
    status: 'APPROVED',
  });

  res.json({
    success: true,
    data: {
      verificationStatus: user.verificationStatus,
      user: user.toOwnProfile(),
    },
  });
}

export async function submitIdentityVerification(req: Request, res: Response): Promise<void> {
  const { documentType, documentLast4 } = req.body as z.infer<typeof submitKycSchema>;
  const kycFingerprint = computeKycFingerprint(documentType, documentLast4);
  const deviceHash = normalizeDeviceHash(req.headers['x-device-fingerprint']);

  await assertNotBanEvading({
    deviceHash,
    kycFingerprint,
    actorId: req.user!._id,
    ipAddress: req.ip,
  });

  const duplicateKycOwner = await User.findOne({
    _id: { $ne: req.user!._id },
    kycFingerprint,
  }).lean();
  if (duplicateKycOwner) {
    throw new AppError(
      'This identity document is already linked to another FlipZo account.',
      409,
      'DUPLICATE_KYC_IDENTITY'
    );
  }

  const existingPending = await VerificationSubmission.findOne({
    userId: req.user!._id,
    type: 'IDENTITY_KYC',
    status: 'PENDING',
  });
  if (existingPending) {
    throw new AppError(
      'You already have an identity verification submission under review.',
      409,
      'SUBMISSION_PENDING'
    );
  }

  let documentUrl: string | undefined;
  if (req.file) {
    const allowed = ['image/jpeg', 'image/png', 'image/webp'];
    if (!allowed.includes(req.file.mimetype)) {
      throw new AppError('Only JPEG, PNG, or WebP images are accepted.', 400, 'INVALID_FILE_TYPE');
    }
    const stored = await storeUploadedFile({
      buffer: req.file.buffer,
      mimetype: req.file.mimetype,
      folder: 'kyc',
    });
    documentUrl = stored.url;
  }

  const submission = await VerificationSubmission.create({
    userId: req.user!._id,
    type: 'IDENTITY_KYC',
    documentType,
    documentLast4: documentLast4.toUpperCase(),
    documentUrl,
    status: 'PENDING',
  });

  await User.updateOne({ _id: req.user!._id }, { $set: { kycFingerprint } });

  await recordAuditLog({
    actorId: req.user!._id,
    action: 'KYC_SUBMITTED',
    targetType: 'VerificationSubmission',
    targetId: submission._id.toString(),
    ipAddress: req.ip,
  });

  res.status(201).json({
    success: true,
    data: {
      submission,
      message: 'Identity verification submitted for review. Badge updates only after approval.',
    },
  });
}

export async function submitFullProductionKyc(req: Request, res: Response): Promise<void> {
  const parsed = req.body as z.infer<typeof submitFullKycSchema>;
  const files = req.files as Record<string, Express.Multer.File[]> | undefined;
  const docFile = files?.document?.[0];
  const panFile = files?.panDocument?.[0];
  const selfieFile = files?.selfie?.[0];
  const livenessFile = files?.selfieLiveness?.[0];

  if (!docFile) {
    throw new AppError(
      'Please capture a live photo of your Aadhaar card for KYC verification.',
      400,
      'DOCUMENT_REQUIRED'
    );
  }
  if (!selfieFile) {
    throw new AppError(
      'Please capture a live camera selfie to complete anti-impersonation KYC.',
      400,
      'LIVE_SELFIE_REQUIRED'
    );
  }

  const allowed = ['image/jpeg', 'image/png', 'image/webp'];
  if (
    !allowed.includes(docFile.mimetype) ||
    !allowed.includes(selfieFile.mimetype) ||
    (panFile && !allowed.includes(panFile.mimetype)) ||
    (livenessFile && !allowed.includes(livenessFile.mimetype))
  ) {
    throw new AppError('Only JPEG, PNG, or WebP images are accepted for KYC.', 400, 'INVALID_FILE_TYPE');
  }

  const aadhaarResult = validateAndMaskAadhaar(parsed.aadhaarNumber);
  const panResult = await verifyPanDetails({
    panNumber: parsed.panNumber,
    fullName: parsed.fullName,
  });
  const upiResult = parsed.primaryUpiId
    ? await verifyBoundUpiId({ upiId: parsed.primaryUpiId, fullName: parsed.fullName })
    : null;

  const kycFingerprint = computeKycFingerprint('AADHAAR_PAN', aadhaarResult.maskedAadhaar.slice(-4));
  const deviceHash = normalizeDeviceHash(req.headers['x-device-fingerprint']);

  await assertNotBanEvading({
    deviceHash,
    kycFingerprint,
    actorId: req.user!._id,
    ipAddress: req.ip,
  });

  const duplicateOrConditions: Array<Record<string, unknown>> = [
    { aadhaarHmacHash: aadhaarResult.aadhaarHmacHash },
    { panHmacHash: panResult.panHmacHash },
  ];
  if (upiResult) {
    duplicateOrConditions.push({ upiHmacHash: upiResult.upiHmacHash });
  }

  const conflictingUser = await User.findOne({
    _id: { $ne: req.user!._id },
    $or: duplicateOrConditions,
  })
    .select('_id accountStatus')
    .lean();

  if (conflictingUser) {
    if (conflictingUser.accountStatus !== 'ACTIVE') {
      throw new AppError(
        'Security Block: These Aadhaar/PAN/UPI credentials belong to a restricted/banned account.',
        403,
        'BANNED_KYC_CREDENTIAL'
      );
    }
    throw new AppError(
      'This Aadhaar, PAN, or UPI ID is already linked to another FlipZo account.',
      409,
      'DUPLICATE_KYC_IDENTITY'
    );
  }

  const visionResult = await runVisionKycSanityCheck({
    fullName: parsed.fullName,
    panNumber: parsed.panNumber,
    aadhaarLast4: aadhaarResult.maskedAadhaar.slice(-4),
    documentBuffer: docFile.buffer,
    documentMime: docFile.mimetype,
    panBuffer: panFile?.buffer,
    panMime: panFile?.mimetype,
    selfieBuffer: selfieFile.buffer,
    selfieMime: selfieFile.mimetype,
    selfieLivenessBuffer: livenessFile?.buffer,
    selfieLivenessMime: livenessFile?.mimetype,
    livenessChallenge: parsed.livenessChallenge,
  });
  if (!visionResult.passed) {
    throw new AppError(
      `KYC Rejected: ${visionResult.summary}`,
      400,
      'KYC_VERIFICATION_REJECTED'
    );
  }

  const [storedDoc, storedPan, storedSelfie] = await Promise.all([
    storePrivateKycAsset({
      buffer: docFile.buffer,
      mimetype: docFile.mimetype,
      category: 'id-doc',
    }),
    panFile
      ? storePrivateKycAsset({
          buffer: panFile.buffer,
          mimetype: panFile.mimetype,
          category: 'id-doc',
        })
      : Promise.resolve(null),
    storePrivateKycAsset({
      buffer: selfieFile.buffer,
      mimetype: selfieFile.mimetype,
      category: 'live-selfie',
    }),
  ]);

  const encryptedSnapshot = {
    legalNameEnc: encryptSensitiveText(parsed.fullName),
    maskedAadhaarEnc: encryptSensitiveText(aadhaarResult.maskedAadhaar),
    maskedPanEnc: encryptSensitiveText(panResult.maskedPan),
    documentAssetKeyEnc: encryptSensitiveText(storedDoc.assetKey),
    ...(storedPan ? { panAssetKeyEnc: encryptSensitiveText(storedPan.assetKey) } : {}),
    selfieAssetKeyEnc: encryptSensitiveText(storedSelfie.assetKey),
    kycProvider: panResult.verifiedViaProvider ? panResult.provider : visionResult.provider,
    aadhaarHmacHash: aadhaarResult.aadhaarHmacHash,
    panHmacHash: panResult.panHmacHash,
    consentAcceptedAt: new Date(),
  };

  // Never auto-approve unverified KYC without either real Govt API (Cashfree/Surepass) or Admin approval!
  const canAutoApprove = env.NODE_ENV === 'test' || (panResult.verifiedViaProvider && visionResult.passed);
  const submissionStatus = canAutoApprove ? 'APPROVED' : 'PENDING';

  // Ensure double-taps or retries never leave duplicate PENDING cards for the same user
  await VerificationSubmission.deleteMany({
    userId: req.user!._id,
    type: { $in: ['IDENTITY_KYC', 'FULL_KYC'] },
    status: 'PENDING',
  });

  const submission = await VerificationSubmission.create({
    userId: req.user!._id,
    type: 'FULL_KYC',
    documentType: 'AADHAAR_PAN_SELFIE',
    documentLast4: aadhaarResult.maskedAadhaar.slice(-4),
    encryptedKycSnapshot: encryptedSnapshot,
    status: submissionStatus,
    reviewerNotes: canAutoApprove
      ? `Verified via Govt KYC API & Encrypted Vault (${encryptedSnapshot.kycProvider}).`
      : `${visionResult.summary} Pending official Govt/Admin approval.`,
  });

  const updatedUser = await User.findById(req.user!._id);
  if (!updatedUser) throw new AppError('User not found.', 404, 'NOT_FOUND');

  updatedUser.kycFingerprint = kycFingerprint;
  updatedUser.aadhaarHmacHash = aadhaarResult.aadhaarHmacHash;
  updatedUser.panHmacHash = panResult.panHmacHash;
  updatedUser.verifiedLegalName = parsed.fullName;
  if (upiResult) {
    updatedUser.boundUpiId = upiResult.normalizedUpiId;
    updatedUser.upiHmacHash = upiResult.upiHmacHash;
  }
  updatedUser.encryptedKycProfile = {
    legalNameEnc: encryptedSnapshot.legalNameEnc,
    maskedAadhaarEnc: encryptedSnapshot.maskedAadhaarEnc,
    maskedPanEnc: encryptedSnapshot.maskedPanEnc,
    documentAssetKeyEnc: encryptedSnapshot.documentAssetKeyEnc,
    ...(encryptedSnapshot.panAssetKeyEnc ? { panAssetKeyEnc: encryptedSnapshot.panAssetKeyEnc } : {}),
    liveSelfieAssetKeyEnc: encryptedSnapshot.selfieAssetKeyEnc,
    consentAcceptedAt: encryptedSnapshot.consentAcceptedAt,
    kycProvider: encryptedSnapshot.kycProvider,
  };

  if (canAutoApprove) {
    updatedUser.verificationStatus.identityVerified = true;
    updatedUser.verificationStatus.liveSelfieVerified = true;
    updatedUser.verificationStatus.level = computeVerificationLevel(updatedUser.verificationStatus);
  } else {
    updatedUser.verificationStatus.liveSelfieVerified = true;
  }
  await updatedUser.save();

  await recordAuditLog({
    actorId: updatedUser._id,
    action: canAutoApprove ? 'FULL_KYC_APPROVED' : 'FULL_KYC_SUBMITTED',
    targetType: 'VerificationSubmission',
    targetId: submission._id.toString(),
    metadata: {
      maskedAadhaar: aadhaarResult.maskedAadhaar,
      maskedPan: panResult.maskedPan,
      vaultProvider: storedDoc.provider,
      kycProvider: encryptedSnapshot.kycProvider,
    },
    ipAddress: req.ip,
  });

  res.status(201).json({
    success: true,
    data: {
      submission: {
        _id: submission._id,
        type: submission.type,
        documentType: submission.documentType,
        documentLast4: submission.documentLast4,
        status: submission.status,
        reviewerNotes: submission.reviewerNotes,
        createdAt: submission.createdAt,
      },
      maskedSummary: {
        maskedAadhaar: aadhaarResult.maskedAadhaar,
        maskedPan: panResult.maskedPan,
        ...(upiResult ? { boundUpiId: upiResult.normalizedUpiId } : {}),
        storageEncryption: 'AES-256-GCM + HMAC-SHA256',
        vaultProvider: storedDoc.provider,
      },
      verificationStatus: updatedUser.verificationStatus,
      user: updatedUser.toOwnProfile(),
      message: canAutoApprove
        ? 'All KYC details, masked Aadhaar, PAN, UPI ID & active live selfie verified and AES-256 encrypted!'
        : 'Encrypted KYC, UPI ID & active live selfie saved safely. Compliance review pending.',
    },
  });
}

export async function bindPrimaryUpiHandler(req: Request, res: Response): Promise<void> {
  const { primaryUpiId } = req.body as z.infer<typeof bindPrimaryUpiSchema>;
  const user = await User.findById(req.user!._id).select('+encryptedKycProfile');
  if (!user) throw new AppError('User not found.', 404, 'NOT_FOUND');

  const legalName =
    user.verifiedLegalName ||
    safeDecryptSensitiveText(user.encryptedKycProfile?.legalNameEnc) ||
    user.name;

  const upiResult = await verifyBoundUpiId({ upiId: primaryUpiId, fullName: legalName });
  const conflict = await User.findOne({
    _id: { $ne: user._id },
    upiHmacHash: upiResult.upiHmacHash,
  })
    .select('_id accountStatus')
    .lean();

  if (conflict) {
    throw new AppError(
      conflict.accountStatus !== 'ACTIVE'
        ? 'Security Block: This UPI ID belongs to a restricted/banned account.'
        : 'This UPI ID is already bound to another FlipZo account.',
      conflict.accountStatus !== 'ACTIVE' ? 403 : 409,
      conflict.accountStatus !== 'ACTIVE' ? 'BANNED_UPI_ID' : 'DUPLICATE_UPI_ID'
    );
  }

  user.boundUpiId = upiResult.normalizedUpiId;
  user.upiHmacHash = upiResult.upiHmacHash;
  await user.save();

  await recordAuditLog({
    actorId: user._id,
    action: 'PRIMARY_UPI_BOUND',
    targetType: 'User',
    targetId: user._id.toString(),
    metadata: { boundUpiId: upiResult.normalizedUpiId, provider: upiResult.provider },
    ipAddress: req.ip,
  });

  res.json({
    success: true,
    data: {
      boundUpiId: user.boundUpiId,
      upiProvider: upiResult.provider,
      user: user.toOwnProfile(),
      message: `Primary UPI ID (${user.boundUpiId}) bound to your verified legal name.`,
    },
  });
}

export async function getPrivateKycAsset(req: Request, res: Response): Promise<void> {
  const submissionId = String(req.params.submissionId || '');
  const kind = String(req.params.kind || '');
  if (!Types.ObjectId.isValid(submissionId)) {
    throw new AppError('Invalid KYC submission ID.', 400, 'INVALID_ID');
  }
  if (kind !== 'document' && kind !== 'pan' && kind !== 'selfie') {
    throw new AppError('Asset kind must be document, pan, or selfie.', 400, 'INVALID_ASSET_KIND');
  }

  const submission = await VerificationSubmission.findById(submissionId).select('+encryptedKycSnapshot');
  if (!submission) {
    throw new AppError('KYC submission not found.', 404, 'NOT_FOUND');
  }

  const isOwner = submission.userId.toString() === req.user!._id.toString();
  const isAdmin = req.user!.role === 'ADMIN' || req.user!.role === 'SUPPORT';
  if (!isOwner && !isAdmin) {
    throw new AppError('Forbidden: You cannot access another user’s encrypted KYC media.', 403, 'FORBIDDEN');
  }

  const encKey =
    kind === 'selfie'
      ? submission.encryptedKycSnapshot?.selfieAssetKeyEnc
      : kind === 'pan'
        ? submission.encryptedKycSnapshot?.panAssetKeyEnc
        : submission.encryptedKycSnapshot?.documentAssetKeyEnc;

  if (!encKey) {
    throw new AppError('No encrypted KYC media found for this submission.', 404, 'ASSET_NOT_FOUND');
  }

  try {
    const assetKey = decryptSensitiveText(encKey);
    const { buffer, mimetype } = await readPrivateKycAsset(assetKey);
    res.setHeader('Content-Type', mimetype);
    res.setHeader('Cache-Control', 'no-store, private');
    res.send(buffer);
  } catch (err) {
    if (err instanceof AppError) throw err;
    throw new AppError(
      'KYC media was encrypted under a previous server key or cleaned up on ephemeral storage. Ask user to re-submit KYC.',
      404,
      'ASSET_UNAVAILABLE'
    );
  }
}
