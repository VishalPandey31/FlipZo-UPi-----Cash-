import { Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import { cache } from '../config/redis.js';
import { env } from '../config/env.js';
import { Session } from '../models/Session.js';
import { User } from '../models/User.js';
import {
  sendEmail,
  sendSmsOtp,
  getIntegrationStatus,
  verifySmsOtpWithProvider,
} from '../services/adapters.js';
import { recordAuditLog } from '../services/auditService.js';
import { assertNotBanEvading, normalizeDeviceHash } from '../services/faceVerificationService.js';
import { AppError } from '../utils/AppError.js';
import {
  generateNumericOtp,
  generateRandomToken,
  hashPassword,
  hashToken,
  verifyPassword,
} from '../utils/security.js';
import { RefreshTokenPayload, signAccessToken, signRefreshToken } from '../middleware/auth.js';

export const signupSchema = z.object({
  name: z.string().trim().min(2, 'Name must be at least 2 characters').max(80),
  email: z.string().trim().email('Valid email required').toLowerCase(),
  phone: z
    .string()
    .trim()
    .regex(/^[+]?[0-9]{10,15}$/, 'Valid mobile number (10-15 digits) required'),
  password: z
    .string()
    .min(8, 'Password must be at least 8 characters')
    .max(100)
    .regex(/[A-Z]/, 'Password must contain an uppercase letter')
    .regex(/[0-9]/, 'Password must contain a number'),
  preferredMeetupArea: z.string().trim().max(120).optional(),
});

export const loginSchema = z.object({
  identifier: z.string().trim().min(3, 'Email or phone is required'),
  password: z.string().min(1, 'Password is required'),
});

export const forgotPasswordSchema = z.object({
  email: z.string().trim().email().toLowerCase(),
});

export const resetPasswordSchema = z.object({
  token: z.string().min(10),
  newPassword: z
    .string()
    .min(8)
    .max(100)
    .regex(/[A-Z]/, 'Must contain uppercase letter')
    .regex(/[0-9]/, 'Must contain number'),
});

export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1),
  newPassword: z
    .string()
    .min(8)
    .max(100)
    .regex(/[A-Z]/, 'Must contain uppercase letter')
    .regex(/[0-9]/, 'Must contain number'),
});

export const sendLoginOtpSchema = z.object({
  phone: z
    .string()
    .trim()
    .transform((v) => v.replace(/[\s()-]/g, ''))
    .pipe(z.string().regex(/^[+]?[0-9]{10,15}$/, 'Enter a valid 10-digit mobile number')),
  email: z
    .string()
    .trim()
    .toLowerCase()
    .email('Enter a valid Gmail / email address')
    .optional()
    .or(z.literal('').transform(() => undefined)),
  deliverBothToEmail: z.boolean().optional(),
});

export const verifyLoginOtpSchema = z.object({
  phone: z
    .string()
    .trim()
    .transform((v) => v.replace(/[\s()-]/g, ''))
    .pipe(z.string().regex(/^[+]?[0-9]{10,15}$/, 'Enter a valid mobile number')),
  otp: z.string().trim().regex(/^\d{6}$/, 'Enter the 6-digit Phone OTP'),
  email: z
    .string()
    .trim()
    .toLowerCase()
    .email('Enter a valid Gmail / email address')
    .optional()
    .or(z.literal('').transform(() => undefined)),
  emailOtp: z
    .string()
    .trim()
    .regex(/^\d{6}$/, 'Enter the 6-digit Gmail OTP')
    .optional()
    .or(z.literal('').transform(() => undefined)),
  name: z.string().trim().min(2).max(80).optional(),
});

export const sendEmailOtpSchema = z.object({
  email: z.string().trim().email('Enter a valid Gmail / email address').toLowerCase(),
});

export const verifyEmailOtpSchema = z.object({
  email: z.string().trim().email('Enter a valid Gmail / email address').toLowerCase(),
  otp: z.string().trim().regex(/^\d{6}$/, 'Enter the 6-digit OTP'),
  name: z.string().trim().min(2, 'Name must be at least 2 characters').max(80).optional(),
  phone: z
    .string()
    .trim()
    .transform((v) => v.replace(/[\s()-]/g, ''))
    .pipe(z.string().regex(/^[+]?[0-9]{10,15}$/, 'Enter a valid 10-digit mobile number'))
    .optional(),
});

function normalizeIndianPhone(raw: string): string {
  const digits = raw.replace(/\D/g, '');
  if (digits.length === 11 && digits.startsWith('0')) return `+91${digits.slice(1)}`;
  if (digits.length === 10) return `+91${digits}`;
  if (digits.length === 12 && digits.startsWith('91')) return `+${digits}`;
  if (raw.startsWith('+')) return `+${digits}`;
  return `+${digits}`;
}

function isPersistentAppClient(req: Request): boolean {
  const platform = String(req.headers['x-client-platform'] || '').toLowerCase();
  return platform === 'mobile' || platform === 'pwa-standalone';
}

async function issueUserSessionTokens(
  req: Request,
  res: Response,
  user: InstanceType<typeof User>
) {
  const persistent = isPersistentAppClient(req);
  const ttlMs = (persistent ? 3650 : 7) * 24 * 60 * 60 * 1000;

  const session = new Session({
    userId: user._id,
    refreshTokenHash: 'pending',
    userAgent: req.headers['user-agent'] || 'unknown',
    ipAddress: req.ip || 'unknown',
    expiresAt: new Date(Date.now() + ttlMs),
  });
  const refreshToken = signRefreshToken(
    user._id.toString(),
    session._id.toString(),
    persistent ? '3650d' : undefined
  );
  session.refreshTokenHash = hashToken(refreshToken);
  await session.save();

  const accessToken = signAccessToken(user, persistent ? '365d' : undefined);
  const csrfToken = generateRandomToken(16);
  setAuthCookies(res, refreshToken, csrfToken);

  return {
    accessToken,
    refreshToken: persistent ? refreshToken : undefined,
    csrfToken,
  };
}

function setAuthCookies(res: Response, refreshToken: string, csrfToken: string): void {
  const maxAgeMs = 7 * 24 * 60 * 60 * 1000;
  res.cookie('cc_refresh', refreshToken, {
    httpOnly: true,
    secure: env.COOKIE_SECURE,
    sameSite: env.COOKIE_SAME_SITE,
    maxAge: maxAgeMs,
    path: '/api/auth',
  });
  res.cookie('cc_csrf', csrfToken, {
    httpOnly: false,
    secure: env.COOKIE_SECURE,
    sameSite: env.COOKIE_SAME_SITE,
    maxAge: maxAgeMs,
    path: '/',
  });
}

function clearAuthCookies(res: Response): void {
  res.clearCookie('cc_refresh', { path: '/api/auth' });
  res.clearCookie('cc_csrf', { path: '/' });
}

export async function signup(req: Request, res: Response): Promise<void> {
  const { name, email, phone, password, preferredMeetupArea } = req.body as z.infer<
    typeof signupSchema
  >;

  const deviceHash = normalizeDeviceHash(req.headers['x-device-fingerprint']);
  await assertNotBanEvading({
    deviceHash,
    phone,
    ipAddress: req.ip,
  });

  const existing = await User.findOne({ $or: [{ email }, { phone }] });
  if (existing) {
    throw new AppError(
      existing.email === email
        ? 'An account with this email already exists.'
        : 'An account with this mobile number already exists.',
      409,
      'DUPLICATE_ACCOUNT'
    );
  }

  const passwordHash = await hashPassword(password);
  const emailVerifyRaw = generateRandomToken(24);

  // Role is ALWAYS 'USER' on public signup - never accept role from client
  const user = await User.create({
    name,
    email,
    phone,
    passwordHash,
    role: 'USER',
    preferredMeetupArea: preferredMeetupArea || '',
    ...(deviceHash ? { knownDeviceHashes: [deviceHash] } : {}),
    emailVerificationTokenHash: hashToken(emailVerifyRaw),
    emailVerificationExpiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
  });

  const tokens = await issueUserSessionTokens(req, res, user);

  if (user.email) {
    await sendEmail({
      to: user.email,
      subject: 'Verify your FlipZo email',
      text: `Welcome to FlipZo! Your verification token is: ${emailVerifyRaw}`,
      html: `<p>Welcome to <strong>FlipZo</strong>!</p><p>Use this verification code/link to confirm your email: <code>${emailVerifyRaw}</code></p>`,
    });
  }

  await recordAuditLog({
    actorId: user._id,
    action: 'USER_SIGNUP',
    targetType: 'User',
    targetId: user._id.toString(),
    ipAddress: req.ip,
  });

  res.status(201).json({
    success: true,
    data: {
      accessToken: tokens.accessToken,
      ...(tokens.refreshToken ? { refreshToken: tokens.refreshToken } : {}),
      csrfToken: tokens.csrfToken,
      user: user.toOwnProfile(),
    },
  });
}

export async function login(req: Request, res: Response): Promise<void> {
  const { identifier, password } = req.body as z.infer<typeof loginSchema>;
  const normalized = identifier.toLowerCase();

  const user = await User.findOne({
    $or: [{ email: normalized }, { phone: identifier }],
  }).select('+passwordHash');

  if (!user) {
    throw new AppError('Invalid credentials.', 401, 'INVALID_CREDENTIALS');
  }

  const valid = await verifyPassword(password, user.passwordHash);
  if (!valid) {
    await recordAuditLog({
      actorId: user._id,
      action: 'LOGIN_FAILED',
      targetType: 'User',
      targetId: user._id.toString(),
      ipAddress: req.ip,
    });
    throw new AppError('Invalid credentials.', 401, 'INVALID_CREDENTIALS');
  }

  if (env.OTP_ONLY_USER_LOGIN && env.NODE_ENV !== 'test' && user.role !== 'ADMIN') {
    throw new AppError(
      'FlipZo accounts use OTP-only login. Please sign in with Gmail OTP or Mobile OTP.',
      403,
      'OTP_ONLY_LOGIN_REQUIRED'
    );
  }

  if (user.accountStatus !== 'ACTIVE') {
    throw new AppError(
      `Account is ${user.accountStatus.toLowerCase()}. Contact support for assistance.`,
      403,
      'ACCOUNT_RESTRICTED'
    );
  }

  user.lastActiveAt = new Date();
  const deviceHash = normalizeDeviceHash(req.headers['x-device-fingerprint']);
  await assertNotBanEvading({
    deviceHash,
    phone: user.phone,
    actorId: user._id,
    ipAddress: req.ip,
  });
  if (deviceHash && !user.knownDeviceHashes.includes(deviceHash)) {
    user.knownDeviceHashes.push(deviceHash);
  }
  await user.save();

  const tokens = await issueUserSessionTokens(req, res, user);

  await recordAuditLog({
    actorId: user._id,
    action: 'USER_LOGIN',
    targetType: 'User',
    targetId: user._id.toString(),
    ipAddress: req.ip,
  });

  res.json({
    success: true,
    data: {
      accessToken: tokens.accessToken,
      ...(tokens.refreshToken ? { refreshToken: tokens.refreshToken } : {}),
      csrfToken: tokens.csrfToken,
      user: user.toOwnProfile(),
    },
  });
}

export async function refresh(req: Request, res: Response): Promise<void> {
  const rawToken =
    (req.cookies?.cc_refresh as string | undefined) ||
    (req.headers['x-refresh-token'] as string | undefined) ||
    (typeof req.body?.refreshToken === 'string' ? req.body.refreshToken : undefined);
  if (!rawToken) {
    throw new AppError('Refresh token missing.', 401, 'NO_REFRESH_TOKEN');
  }

  let decoded: RefreshTokenPayload;
  try {
    decoded = jwt.verify(rawToken, env.JWT_REFRESH_SECRET) as RefreshTokenPayload;
  } catch {
    clearAuthCookies(res);
    throw new AppError('Refresh token expired or invalid.', 401, 'INVALID_REFRESH_TOKEN');
  }

  const session = await Session.findOne({
    _id: decoded.sid,
    userId: decoded.sub,
    revokedAt: { $exists: false },
    expiresAt: { $gt: new Date() },
  });

  const presentedHash = hashToken(rawToken);
  const withinRotationGrace =
    Boolean(session?.prevRefreshTokenHash) &&
    session?.prevRefreshTokenHash === presentedHash &&
    Boolean(session?.prevRefreshRotatedAt) &&
    Date.now() - session!.prevRefreshRotatedAt!.getTime() < 15 * 60 * 1000;

  if (!session || (session.refreshTokenHash !== presentedHash && !withinRotationGrace)) {
    clearAuthCookies(res);
    throw new AppError('Session is invalid or revoked.', 401, 'SESSION_REVOKED');
  }

  const user = await User.findById(decoded.sub);
  if (!user || user.accountStatus !== 'ACTIVE') {
    clearAuthCookies(res);
    throw new AppError('Account unavailable.', 403, 'ACCOUNT_RESTRICTED');
  }

  // Lifetime persistent TTL (10 years, non-rotating on mobile so network races never invalidate token)
  const persistent = isPersistentAppClient(req);
  const ttlMs = (persistent ? 3650 : 7) * 24 * 60 * 60 * 1000;
  let outgoingRefreshToken = rawToken;
  const shouldRotate = !persistent && !withinRotationGrace;

  if (shouldRotate) {
    outgoingRefreshToken = signRefreshToken(
      user._id.toString(),
      session._id.toString()
    );
    session.prevRefreshTokenHash = session.refreshTokenHash;
    session.prevRefreshRotatedAt = new Date();
    session.refreshTokenHash = hashToken(outgoingRefreshToken);
  }
  session.expiresAt = new Date(Date.now() + ttlMs);
  await session.save();

  const accessToken = signAccessToken(user, persistent ? '365d' : undefined);
  const csrfToken = generateRandomToken(16);
  setAuthCookies(res, outgoingRefreshToken, csrfToken);

  res.json({
    success: true,
    data: {
      accessToken,
      ...(persistent ? { refreshToken: outgoingRefreshToken } : {}),
      csrfToken,
      user: user.toOwnProfile(),
    },
  });
}

export async function logout(req: Request, res: Response): Promise<void> {
  const rawToken =
    (req.cookies?.cc_refresh as string | undefined) ||
    (req.headers['x-refresh-token'] as string | undefined) ||
    (typeof req.body?.refreshToken === 'string' ? req.body.refreshToken : undefined);
  if (rawToken) {
    try {
      const decoded = jwt.verify(rawToken, env.JWT_REFRESH_SECRET) as RefreshTokenPayload;
      await Session.updateOne(
        { _id: decoded.sid, userId: decoded.sub },
        { $set: { revokedAt: new Date() } }
      );
    } catch {
      // Ignore expired tokens on logout
    }
  }
  clearAuthCookies(res);
  res.json({ success: true, data: { message: 'Logged out successfully.' } });
}

export async function listSessions(req: Request, res: Response): Promise<void> {
  const sessions = await Session.find({
    userId: req.user!._id,
    revokedAt: { $exists: false },
    expiresAt: { $gt: new Date() },
  })
    .sort({ createdAt: -1 })
    .select('_id userAgent ipAddress createdAt expiresAt');

  res.json({ success: true, data: { sessions } });
}

export async function revokeSession(req: Request, res: Response): Promise<void> {
  const { sessionId } = req.params;
  const result = await Session.updateOne(
    { _id: sessionId, userId: req.user!._id },
    { $set: { revokedAt: new Date() } }
  );
  if (result.matchedCount === 0) {
    throw new AppError('Session not found.', 404, 'NOT_FOUND');
  }
  res.json({ success: true, data: { message: 'Session revoked.' } });
}

export async function logoutAll(req: Request, res: Response): Promise<void> {
  await Session.updateMany(
    { userId: req.user!._id, revokedAt: { $exists: false } },
    { $set: { revokedAt: new Date() } }
  );
  clearAuthCookies(res);
  res.json({ success: true, data: { message: 'All sessions signed out.' } });
}

export async function forgotPassword(req: Request, res: Response): Promise<void> {
  const { email } = req.body as z.infer<typeof forgotPasswordSchema>;
  const user = await User.findOne({ email });

  let devResetToken: string | undefined;

  if (user && user.email) {
    const rawToken = generateRandomToken(24);
    user.passwordResetTokenHash = hashToken(rawToken);
    user.passwordResetExpiresAt = new Date(Date.now() + 30 * 60 * 1000);
    await user.save();

    const resetUrl = `${env.CLIENT_URL}/reset-password?token=${rawToken}`;
    const result = await sendEmail({
      to: user.email,
      subject: 'FlipZo Password Reset',
      text: `Reset your password using this link (valid 30 minutes): ${resetUrl}`,
      html: `<p>Click to reset your FlipZo password (valid 30 minutes): <a href="${resetUrl}">${resetUrl}</a></p>`,
    });

    if (env.NODE_ENV !== 'production' && result.mode === 'dev-log') {
      devResetToken = rawToken;
    }

    await recordAuditLog({
      actorId: user._id,
      action: 'PASSWORD_RESET_REQUESTED',
      targetType: 'User',
      targetId: user._id.toString(),
      ipAddress: req.ip,
    });
  }

  // Always return generic success to avoid email enumeration
  res.json({
    success: true,
    data: {
      message: 'If an account matches that email, password reset instructions have been sent.',
      ...(devResetToken ? { devNote: 'SMTP not configured; local dev token provided.', devResetToken } : {}),
    },
  });
}

export async function resetPassword(req: Request, res: Response): Promise<void> {
  const { token, newPassword } = req.body as z.infer<typeof resetPasswordSchema>;
  const hashed = hashToken(token);

  const user = await User.findOne({
    passwordResetTokenHash: hashed,
    passwordResetExpiresAt: { $gt: new Date() },
  }).select('+passwordResetTokenHash +passwordResetExpiresAt');

  if (!user) {
    throw new AppError('Reset token is invalid or has expired.', 400, 'INVALID_RESET_TOKEN');
  }

  user.passwordHash = await hashPassword(newPassword);
  user.passwordResetTokenHash = undefined;
  user.passwordResetExpiresAt = undefined;
  await user.save();

  await Session.updateMany(
    { userId: user._id, revokedAt: { $exists: false } },
    { $set: { revokedAt: new Date() } }
  );

  await recordAuditLog({
    actorId: user._id,
    action: 'PASSWORD_RESET_COMPLETED',
    targetType: 'User',
    targetId: user._id.toString(),
    ipAddress: req.ip,
  });

  res.json({ success: true, data: { message: 'Password updated. Please log in again.' } });
}

export async function changePassword(req: Request, res: Response): Promise<void> {
  const { currentPassword, newPassword } = req.body as z.infer<typeof changePasswordSchema>;
  const user = await User.findById(req.user!._id).select('+passwordHash');
  if (!user) {
    throw new AppError('User not found.', 404, 'NOT_FOUND');
  }

  const valid = await verifyPassword(currentPassword, user.passwordHash);
  if (!valid) {
    throw new AppError('Current password is incorrect.', 400, 'INVALID_PASSWORD');
  }

  user.passwordHash = await hashPassword(newPassword);
  await user.save();

  await recordAuditLog({
    actorId: user._id,
    action: 'PASSWORD_CHANGED',
    targetType: 'User',
    targetId: user._id.toString(),
    ipAddress: req.ip,
  });

  res.json({ success: true, data: { message: 'Password updated successfully.' } });
}

export async function getIntegrationsInfo(_req: Request, res: Response): Promise<void> {
  res.json({ success: true, data: { integrations: getIntegrationStatus() } });
}

export async function sendLoginOtp(req: Request, res: Response): Promise<void> {
  const { phone, email, deliverBothToEmail } = req.body as z.infer<typeof sendLoginOtpSchema>;
  const normalizedPhone = normalizeIndianPhone(phone);
  const normalizedEmail = email ? email.trim().toLowerCase() : undefined;

  const existingUser = await User.findOne({ phone: normalizedPhone });
  if (existingUser && existingUser.accountStatus !== 'ACTIVE') {
    throw new AppError(
      `Account is ${existingUser.accountStatus.toLowerCase()}. Contact support for assistance.`,
      403,
      'ACCOUNT_RESTRICTED'
    );
  }

  if (normalizedEmail) {
    const emailOwner = await User.findOne({ email: normalizedEmail });
    if (emailOwner && (!existingUser || emailOwner._id.toString() !== existingUser._id.toString())) {
      throw new AppError(
        'This Gmail is already registered with another FlipZo mobile number. Sign in with that Gmail or use a different Gmail.',
        409,
        'EMAIL_ALREADY_EXISTS'
      );
    }
  }

  const targetEmail = normalizedEmail || existingUser?.email;
  const phoneOtp = generateNumericOtp(6);
  await cache.set(`auth-otp:${normalizedPhone}`, hashToken(phoneOtp), 600);

  let gmailOtp = '';
  let delivery: { delivered: boolean; mode: string } = { delivered: false, mode: 'dev-log' };
  let deliveredViaGmail = false;
  let requiresGmailOtp = false;

  const sendDualOtpToGmail = async (emailAddr: string, reasonText: string) => {
    gmailOtp = generateNumericOtp(6);
    while (gmailOtp === phoneOtp) {
      gmailOtp = generateNumericOtp(6);
    }
    await Promise.all([
      cache.set(`auth-email-otp:${emailAddr}`, hashToken(gmailOtp), 600),
      cache.set(`otp:via-email:${normalizedPhone}`, emailAddr, 600),
    ]);

    const emailResult = await sendEmail({
      to: emailAddr,
      subject: `FlipZo OTPs — Phone (${phoneOtp}) & Gmail (${gmailOtp})`,
      text: `${reasonText}\n\nYour Phone OTP: ${phoneOtp}\nYour Gmail OTP: ${gmailOtp}\n\nValid for 10 minutes. Enter both 6-digit OTPs in the FlipZo app to log in. Never share these codes.`,
      html: `<div style="font-family:Arial,sans-serif;max-width:480px;margin:auto;padding:24px;border:1px solid #EDE9FE;border-radius:18px;background:#FFFFFF;">
        <h2 style="color:#6D28D9;margin:0 0 8px;">FlipZo Verification OTPs</h2>
        <p style="color:#334155;font-size:14px;line-height:1.5;margin:0 0 16px;">${reasonText}</p>
        <div style="background:#F5F3FF;border:1px solid #DDD6FE;border-radius:14px;padding:14px 16px;margin-bottom:12px;">
          <div style="font-size:11px;font-weight:700;letter-spacing:1.2px;color:#6D28D9;text-transform:uppercase;margin-bottom:6px;">Your Phone OTP (${normalizedPhone})</div>
          <div style="font-size:28px;font-weight:800;letter-spacing:8px;color:#1E1B4B;">${phoneOtp}</div>
        </div>
        <div style="background:#ECFDF5;border:1px solid #A7F3D0;border-radius:14px;padding:14px 16px;margin-bottom:16px;">
          <div style="font-size:11px;font-weight:700;letter-spacing:1.2px;color:#047857;text-transform:uppercase;margin-bottom:6px;">Your Gmail OTP (${emailAddr})</div>
          <div style="font-size:28px;font-weight:800;letter-spacing:8px;color:#064E3B;">${gmailOtp}</div>
        </div>
        <p style="color:#64748B;font-size:12px;margin:0;">Enter both 6-digit OTPs in your FlipZo app to complete login. Valid for 10 minutes. Never share these codes.</p>
      </div>`,
    });

    delivery = {
      delivered: emailResult.delivered,
      mode: emailResult.mode === 'dev-log' ? 'dev-log' : 'email-fallback',
    };
    deliveredViaGmail = true;
    requiresGmailOtp = true;
  };

  if (deliverBothToEmail) {
    if (!targetEmail) {
      throw new AppError(
        'Enter your Gmail address so FlipZo can send both Your Phone OTP & Your Gmail OTP for free.',
        400,
        'EMAIL_REQUIRED_FOR_PHONE_OTP'
      );
    }
    await sendDualOtpToGmail(
      targetEmail,
      `Free backup delivery requested for ${normalizedPhone}. Here are both verification codes:`
    );
  } else {
    try {
      delivery = await sendSmsOtp(normalizedPhone, phoneOtp);
    } catch (smsErr) {
      if (targetEmail && (getIntegrationStatus().email.configured || env.NODE_ENV === 'test')) {
        await sendDualOtpToGmail(
          targetEmail,
          `SMS could not be delivered to ${normalizedPhone} (unverified number on carrier gateway), so FlipZo delivered both your Phone OTP and Gmail OTP to your inbox for free:`
        );
      } else if (!targetEmail) {
        throw new AppError(
          'This phone number is not verified for direct SMS yet. Enter your Gmail address above so we can send BOTH Your Phone OTP & Your Gmail OTP to your Gmail for free!',
          400,
          'EMAIL_REQUIRED_FOR_PHONE_OTP'
        );
      } else {
        throw smsErr;
      }
    }
  }

  res.json({
    success: true,
    data: {
      phone: normalizedPhone,
      ...(targetEmail ? { email: targetEmail } : {}),
      isNewUser: !existingUser,
      mode: delivery.mode,
      deliveredViaGmail,
      requiresGmailOtp,
      message: deliveredViaGmail
        ? `Both Your Phone OTP & Your Gmail OTP have been sent to ${targetEmail}. Check Inbox or Spam.`
        : delivery.mode !== 'dev-log'
          ? `6-digit OTP sent to ${normalizedPhone}.`
          : `Local dev mode: OTP generated for ${normalizedPhone}.`,
      ...(env.NODE_ENV !== 'production' && delivery.mode === 'dev-log'
        ? {
            devOtp: phoneOtp,
            ...(requiresGmailOtp ? { devEmailOtp: gmailOtp } : {}),
          }
        : {}),
    },
  });
}

export async function verifyLoginOtp(req: Request, res: Response): Promise<void> {
  const { phone, otp, email, emailOtp, name } = req.body as z.infer<typeof verifyLoginOtpSchema>;
  const normalizedPhone = normalizeIndianPhone(phone);
  const failKey = `auth-otp-fails:${normalizedPhone}`;
  const failCount = Number((await cache.get(failKey)) || '0');
  if (failCount >= 5) {
    throw new AppError(
      'Too many failed OTP attempts. Please request a fresh OTP after 10 minutes.',
      429,
      'TOO_MANY_OTP_ATTEMPTS'
    );
  }

  const cacheKey = `auth-otp:${normalizedPhone}`;
  const providerCheck = await verifySmsOtpWithProvider(normalizedPhone, otp);

  if (providerCheck === 'rejected') {
    await cache.set(failKey, String(failCount + 1), 600);
    throw new AppError('Invalid or expired Phone OTP. Please request a new code.', 400, 'INVALID_OTP');
  }

  if (providerCheck === 'not-applicable') {
    const storedHash = await cache.get(cacheKey);
    if (!storedHash || storedHash !== hashToken(otp)) {
      await cache.set(failKey, String(failCount + 1), 600);
      throw new AppError('Invalid or expired Phone OTP. Please request a new code.', 400, 'INVALID_OTP');
    }
  }

  const viaEmailRaw = await cache.get(`otp:via-email:${normalizedPhone}`);
  const viaEmailAddress = viaEmailRaw && viaEmailRaw.includes('@') ? viaEmailRaw : undefined;
  const normalizedEmail = email ? email.trim().toLowerCase() : viaEmailAddress;
  const emailCacheKey = normalizedEmail ? `auth-email-otp:${normalizedEmail}` : undefined;
  let gmailVerifiedNow = false;

  if (viaEmailAddress || emailOtp) {
    if (!normalizedEmail) {
      throw new AppError('Gmail address is required to verify your Gmail OTP.', 400, 'EMAIL_REQUIRED');
    }
    if (!emailOtp) {
      throw new AppError(
        'Enter the 6-digit Gmail OTP sent alongside Your Phone OTP.',
        400,
        'GMAIL_OTP_REQUIRED'
      );
    }
    const storedEmailHash = await cache.get(emailCacheKey!);
    if (!storedEmailHash || storedEmailHash !== hashToken(emailOtp)) {
      await cache.set(failKey, String(failCount + 1), 600);
      throw new AppError(
        'Invalid or expired Gmail OTP. Check "Your Gmail OTP" in your inbox.',
        400,
        'INVALID_GMAIL_OTP'
      );
    }
    gmailVerifiedNow = true;
  }

  await cache.del(failKey);

  const deviceHash = normalizeDeviceHash(req.headers['x-device-fingerprint']);
  await assertNotBanEvading({
    deviceHash,
    phone: normalizedPhone,
    ipAddress: req.ip,
  });

  let user = await User.findOne({ phone: normalizedPhone });
  if (!user) {
    if (!name || name.trim().length < 2) {
      throw new AppError(
        'Please enter your full name to finish creating your FlipZo account.',
        400,
        'NAME_REQUIRED_FOR_SIGNUP'
      );
    }
    if (normalizedEmail) {
      const emailConflict = await User.findOne({ email: normalizedEmail });
      if (emailConflict) {
        throw new AppError(
          'This Gmail is already linked to another FlipZo account.',
          409,
          'EMAIL_ALREADY_EXISTS'
        );
      }
    }
    // Create new mobile-verified USER account (never trust role from client)
    const randomPwdHash = await hashPassword(generateRandomToken(24));
    user = await User.create({
      name: name.trim(),
      phone: normalizedPhone,
      ...(normalizedEmail ? { email: normalizedEmail } : {}),
      passwordHash: randomPwdHash,
      role: 'USER',
      ...(deviceHash ? { knownDeviceHashes: [deviceHash] } : {}),
      verificationStatus: {
        emailVerified: gmailVerifiedNow,
        phoneVerified: true,
        identityVerified: false,
        level: 'BASIC',
      },
      isAvailable: true,
    });
  } else {
    if (user.accountStatus !== 'ACTIVE') {
      throw new AppError(
        `Account is ${user.accountStatus.toLowerCase()}. Contact support.`,
        403,
        'ACCOUNT_RESTRICTED'
      );
    }
    if (normalizedEmail && gmailVerifiedNow) {
      if (!user.email) {
        const emailConflict = await User.findOne({ email: normalizedEmail });
        if (emailConflict && emailConflict._id.toString() !== user._id.toString()) {
          throw new AppError(
            'This Gmail is already linked to another FlipZo account.',
            409,
            'EMAIL_ALREADY_EXISTS'
          );
        }
        user.email = normalizedEmail;
      }
      if (user.email === normalizedEmail) {
        user.verificationStatus.emailVerified = true;
      }
    }
    user.verificationStatus.phoneVerified = true;
    if (user.verificationStatus.level === 'UNVERIFIED') {
      user.verificationStatus.level = 'BASIC';
    }
    user.lastActiveAt = new Date();
    if (deviceHash && !user.knownDeviceHashes.includes(deviceHash)) {
      user.knownDeviceHashes.push(deviceHash);
    }
    await user.save();
  }

  await cache.del(cacheKey);
  if (gmailVerifiedNow && emailCacheKey) {
    await Promise.all([
      cache.del(emailCacheKey),
      cache.del(`otp:via-email:${normalizedPhone}`),
    ]);
  }

  const tokens = await issueUserSessionTokens(req, res, user);

  await recordAuditLog({
    actorId: user._id,
    action: gmailVerifiedNow ? 'USER_DUAL_PHONE_GMAIL_OTP_LOGIN' : 'USER_OTP_LOGIN',
    targetType: 'User',
    targetId: user._id.toString(),
    ipAddress: req.ip,
  });

  res.json({
    success: true,
    data: {
      accessToken: tokens.accessToken,
      ...(tokens.refreshToken ? { refreshToken: tokens.refreshToken } : {}),
      csrfToken: tokens.csrfToken,
      user: user.toOwnProfile(),
    },
  });
}

export async function sendEmailLoginOtp(req: Request, res: Response): Promise<void> {
  const { email } = req.body as z.infer<typeof sendEmailOtpSchema>;
  const normalizedEmail = email.trim().toLowerCase();

  const existingUser = await User.findOne({ email: normalizedEmail });
  if (existingUser && existingUser.accountStatus !== 'ACTIVE') {
    throw new AppError(
      `Account is ${existingUser.accountStatus.toLowerCase()}. Contact support for assistance.`,
      403,
      'ACCOUNT_RESTRICTED'
    );
  }

  const otp = generateNumericOtp(6);
  await cache.set(`auth-email-otp:${normalizedEmail}`, hashToken(otp), 600);

  const delivery = await sendEmail({
    to: normalizedEmail,
    subject: `FlipZo Login OTP: ${otp}`,
    text: `Your FlipZo login & signup verification code is ${otp}. Valid for 10 minutes. Never share this code with anyone.`,
    html: `<div style="font-family:Arial,sans-serif;max-width:460px;margin:auto;padding:24px;border:1px solid #EDE9FE;border-radius:16px;"><h2 style="color:#6D28D9;margin:0 0 8px;">FlipZo Verification Code</h2><p style="color:#334155;font-size:14px;">Use this 6-digit OTP to continue to your FlipZo account:</p><div style="font-size:30px;font-weight:800;letter-spacing:8px;color:#1E1B4B;background:#F5F3FF;padding:14px 18px;border-radius:12px;text-align:center;margin:16px 0;">${otp}</div><p style="color:#64748B;font-size:12px;">Valid for 10 minutes. Never share this code with anyone — FlipZo staff will never ask for it.</p></div>`,
  });

  res.json({
    success: true,
    data: {
      email: normalizedEmail,
      isNewUser: !existingUser,
      mode: delivery.mode,
      message:
        delivery.mode !== 'dev-log'
          ? `6-digit OTP sent to ${normalizedEmail}. Check Inbox or Spam folder.`
          : `Local dev mode: OTP generated for ${normalizedEmail}.`,
      ...(env.NODE_ENV !== 'production' && delivery.mode === 'dev-log' ? { devOtp: otp } : {}),
    },
  });
}

export async function verifyEmailLoginOtp(req: Request, res: Response): Promise<void> {
  const { email, otp, name, phone } = req.body as z.infer<typeof verifyEmailOtpSchema>;
  const normalizedEmail = email.trim().toLowerCase();
  const failKey = `auth-email-otp-fails:${normalizedEmail}`;
  const failCount = Number((await cache.get(failKey)) || '0');
  if (failCount >= 5) {
    throw new AppError(
      'Too many failed OTP attempts. Please request a fresh OTP after 10 minutes.',
      429,
      'TOO_MANY_OTP_ATTEMPTS'
    );
  }

  const cacheKey = `auth-email-otp:${normalizedEmail}`;
  const storedHash = await cache.get(cacheKey);
  if (!storedHash || storedHash !== hashToken(otp)) {
    await cache.set(failKey, String(failCount + 1), 600);
    throw new AppError('Invalid or expired Gmail OTP. Please request a new code.', 400, 'INVALID_OTP');
  }
  await cache.del(failKey);

  const deviceHash = normalizeDeviceHash(req.headers['x-device-fingerprint']);
  const normalizedPhone = phone ? normalizeIndianPhone(phone) : undefined;
  await assertNotBanEvading({
    deviceHash,
    ...(normalizedPhone ? { phone: normalizedPhone } : {}),
    ipAddress: req.ip,
  });

  let user = await User.findOne({ email: normalizedEmail });
  if (!user) {
    if (!name || name.trim().length < 2) {
      throw new AppError(
        'Enter your full name to create your FlipZo account.',
        400,
        'NAME_REQUIRED_FOR_SIGNUP'
      );
    }
    if (!normalizedPhone) {
      throw new AppError(
        'Enter your 10-digit mobile number to finish creating your FlipZo account.',
        400,
        'PHONE_REQUIRED_FOR_SIGNUP'
      );
    }
    const phoneConflict = await User.findOne({ phone: normalizedPhone });
    if (phoneConflict) {
      throw new AppError(
        phoneConflict.email
          ? 'This mobile number is already linked to another Gmail account. Sign in with that Gmail first.'
          : 'This mobile number already has a Phone-OTP FlipZo account. Sign in using Phone OTP.',
        409,
        'DUPLICATE_ACCOUNT'
      );
    }

    const randomPwdHash = await hashPassword(generateRandomToken(24));
    user = await User.create({
      name: name.trim(),
      email: normalizedEmail,
      phone: normalizedPhone,
      passwordHash: randomPwdHash,
      role: 'USER',
      ...(deviceHash ? { knownDeviceHashes: [deviceHash] } : {}),
      verificationStatus: {
        emailVerified: true,
        phoneVerified: false,
        identityVerified: false,
        level: 'BASIC',
      },
      isAvailable: true,
    });
  } else {
    if (user.accountStatus !== 'ACTIVE') {
      throw new AppError(
        `Account is ${user.accountStatus.toLowerCase()}. Contact support.`,
        403,
        'ACCOUNT_RESTRICTED'
      );
    }
    user.verificationStatus.emailVerified = true;
    if (user.verificationStatus.level === 'UNVERIFIED') {
      user.verificationStatus.level = 'BASIC';
    }
    user.lastActiveAt = new Date();
    if (deviceHash && !user.knownDeviceHashes.includes(deviceHash)) {
      user.knownDeviceHashes.push(deviceHash);
    }
    await user.save();
  }

  await cache.del(cacheKey);
  const tokens = await issueUserSessionTokens(req, res, user);

  await recordAuditLog({
    actorId: user._id,
    action: 'USER_EMAIL_OTP_LOGIN',
    targetType: 'User',
    targetId: user._id.toString(),
    ipAddress: req.ip,
  });

  res.json({
    success: true,
    data: {
      accessToken: tokens.accessToken,
      ...(tokens.refreshToken ? { refreshToken: tokens.refreshToken } : {}),
      csrfToken: tokens.csrfToken,
      user: user.toOwnProfile(),
    },
  });
}
