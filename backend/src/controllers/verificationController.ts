import { Request, Response } from 'express';
import { z } from 'zod';
import { cache } from '../config/redis.js';
import { env } from '../config/env.js';
import { VerificationSubmission } from '../models/VerificationSubmission.js';
import { User } from '../models/User.js';
import {
  getIntegrationStatus,
  sendEmail,
  sendSmsOtp,
  storeUploadedFile,
} from '../services/adapters.js';
import { recordAuditLog } from '../services/auditService.js';
import {
  assertNotBanEvading,
  computeKycFingerprint,
  normalizeDeviceHash,
} from '../services/faceVerificationService.js';
import { AppError } from '../utils/AppError.js';
import { generateNumericOtp, generateRandomToken, hashToken } from '../utils/security.js';

export const verifyOtpSchema = z.object({
  otp: z.string().trim().length(6, 'OTP must be 6 digits'),
});

export const verifyEmailSchema = z.object({
  token: z.string().trim().min(8),
});

export const submitKycSchema = z.object({
  documentType: z.enum(['AADHAAR_MASKED', 'PAN', 'DRIVING_LICENSE', 'PASSPORT', 'VOTER_ID']),
  documentLast4: z.string().trim().regex(/^[A-Za-z0-9]{4}$/, 'Provide last 4 characters only'),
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
  const delivery = await sendSmsOtp(user.phone, otp);

  res.json({
    success: true,
    data: {
      message:
        delivery.mode === 'twilio'
          ? 'OTP sent to your registered mobile number.'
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
  const storedHash = await cache.get(cacheKey);

  if (!storedHash || storedHash !== hashToken(otp)) {
    throw new AppError('Invalid or expired OTP code.', 400, 'INVALID_OTP');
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
  if (!user.email) {
    throw new AppError('No email address is linked to this account yet.', 400, 'EMAIL_NOT_SET');
  }

  const rawToken = generateRandomToken(20);
  user.emailVerificationTokenHash = hashToken(rawToken);
  user.emailVerificationExpiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);
  await user.save();

  const delivery = await sendEmail({
    to: user.email,
    subject: 'FlipZo Email Verification',
    text: `Your FlipZo email verification code is: ${rawToken}`,
    html: `<p>Your FlipZo email verification code is: <code>${rawToken}</code></p>`,
  });

  res.json({
    success: true,
    data: {
      message:
        delivery.mode === 'smtp'
          ? 'Verification email sent.'
          : 'SMTP not configured; local dev verification code generated.',
      mode: delivery.mode,
      ...(env.NODE_ENV !== 'production' && delivery.mode === 'dev-log'
        ? { devEmailToken: rawToken }
        : {}),
    },
  });
}

export async function verifyEmail(req: Request, res: Response): Promise<void> {
  const { token } = req.body as z.infer<typeof verifyEmailSchema>;
  const hashed = hashToken(token);

  const user = await User.findOne({
    _id: req.user!._id,
    emailVerificationTokenHash: hashed,
    emailVerificationExpiresAt: { $gt: new Date() },
  }).select('+emailVerificationTokenHash +emailVerificationExpiresAt');

  if (!user) {
    throw new AppError('Invalid or expired email verification token.', 400, 'INVALID_TOKEN');
  }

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
