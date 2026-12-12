import rateLimit from 'express-rate-limit';
import { env } from '../config/env.js';

const isDevOrTest = env.NODE_ENV === 'test' || env.NODE_ENV === 'development';

export const generalApiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: isDevOrTest ? 5000 : 300,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    error: { code: 'RATE_LIMITED', message: 'Too many requests. Please slow down.' },
  },
});

export const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: isDevOrTest ? 1000 : 25,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    error: { code: 'AUTH_RATE_LIMITED', message: 'Too many authentication attempts. Try again later.' },
  },
});

export const otpLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  max: isDevOrTest ? 500 : 15,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    error: { code: 'OTP_RATE_LIMITED', message: 'Too many OTP requests. Please wait before retrying.' },
  },
});

export const requestCreationLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: isDevOrTest ? 500 : 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    error: { code: 'REQUEST_RATE_LIMITED', message: 'Too many exchange requests created recently.' },
  },
});
