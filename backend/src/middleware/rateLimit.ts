import { Request } from 'express';
import rateLimit from 'express-rate-limit';
import { env } from '../config/env.js';

const isDevOrTest = env.NODE_ENV === 'test' || env.NODE_ENV === 'development';

const POLL_SAFE_GET_PATHS = [
  '/requests/active',
  '/requests/nearby-broadcasts',
  '/matches/invitations',
  '/users/dashboard',
  '/users/nearby',
  '/notifications',
  '/maps/reverse',
];

function clientKey(req: Request): string {
  const userId = req.user?._id?.toString();
  if (userId) return `user:${userId}`;
  const fp =
    typeof req.headers['x-device-fingerprint'] === 'string'
      ? req.headers['x-device-fingerprint'].trim()
      : '';
  return fp ? `${req.ip || 'ip'}:${fp}` : req.ip || 'ip';
}

export const generalApiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: isDevOrTest ? 10000 : 3000,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: clientKey,
  skip: (req) =>
    req.method === 'GET' && POLL_SAFE_GET_PATHS.some((prefix) => req.path.startsWith(prefix)),
  message: {
    success: false,
    error: { code: 'RATE_LIMITED', message: 'Too many requests. Please slow down.' },
  },
});

export const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: isDevOrTest ? 1000 : 60,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: clientKey,
  message: {
    success: false,
    error: { code: 'AUTH_RATE_LIMITED', message: 'Too many authentication attempts. Try again later.' },
  },
});

export const otpLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  max: isDevOrTest ? 500 : 30,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => {
    const body = (req.body || {}) as { phone?: unknown; email?: unknown };
    const target =
      typeof body.phone === 'string'
        ? body.phone.trim()
        : typeof body.email === 'string'
          ? body.email.trim().toLowerCase()
          : '';
    return target ? `${clientKey(req)}:${target}` : clientKey(req);
  },
  message: {
    success: false,
    error: { code: 'OTP_RATE_LIMITED', message: 'Too many OTP requests. Please wait a minute before retrying.' },
  },
});

export const requestCreationLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: isDevOrTest ? 500 : 120,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: clientKey,
  message: {
    success: false,
    error: { code: 'REQUEST_RATE_LIMITED', message: 'Too many exchange requests created recently. Please wait a moment.' },
  },
});
