import crypto from 'crypto';
import bcrypt from 'bcryptjs';

const BCRYPT_ROUNDS = 10;

export async function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, BCRYPT_ROUNDS);
}

export async function verifyPassword(password: string, hash: string): Promise<boolean> {
  return bcrypt.compare(password, hash);
}

export function generateRandomToken(bytes = 32): string {
  return crypto.randomBytes(bytes).toString('hex');
}

export function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export function generateNumericOtp(length = 6): string {
  const min = Math.pow(10, length - 1);
  const max = Math.pow(10, length) - 1;
  return crypto.randomInt(min, max + 1).toString();
}

/**
 * Recursively strips MongoDB operator keys ($where, $ne, etc.) and prototype pollution keys.
 */
export function sanitizeObject<T>(input: T): T {
  if (input === null || input === undefined) return input;
  if (Array.isArray(input)) {
    return input.map((item) => sanitizeObject(item)) as unknown as T;
  }
  if (typeof input === 'object' && !(input instanceof Date)) {
    const clean: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(input as Record<string, unknown>)) {
      if (key.startsWith('$') || key === '__proto__' || key === 'constructor' || key === 'prototype') {
        continue;
      }
      const sanitizedKey = key.replace(/\./g, '_');
      clean[sanitizedKey] = sanitizeObject(value);
    }
    return clean as T;
  }
  if (typeof input === 'string') {
    return input.replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, '') as unknown as T;
  }
  return input;
}

/**
 * Redacts sensitive banking/payment credentials (UPI PINs, OTPs, card numbers, CVVs) from chat text.
 */
export function redactSensitivePaymentInfo(text: string): {
  sanitized: string;
  redacted: boolean;
  warnings: string[];
} {
  let sanitized = text;
  const warnings: string[] = [];

  // Card numbers (13-19 digits with optional spaces/hyphens)
  const cardPattern = /\b(?:\d[ -]*?){13,19}\b/g;
  if (cardPattern.test(sanitized)) {
    sanitized = sanitized.replace(cardPattern, '[REDACTED_CARD_NUMBER]');
    warnings.push('Card numbers are not permitted in chat.');
  }

  // Explicit UPI PIN / ATM PIN / CVV / password mentions followed by digits
  const pinPattern = /\b(upi\s*pin|mpin|atm\s*pin|pin\s*is|cvv|cvc|password|passcode)\s*[:=\-]?\s*([a-zA-Z0-9@#$%!]{3,16})/gi;
  if (pinPattern.test(sanitized)) {
    sanitized = sanitized.replace(pinPattern, '$1: [REDACTED_SECRET]');
    warnings.push('PINs, CVVs, and passwords must never be shared.');
  }

  // Explicit OTP mentions
  const otpPattern = /\b(otp|verification\s*code)\s*(?:is|:|=|-)?\s*(\d{4,8})\b/gi;
  if (otpPattern.test(sanitized)) {
    sanitized = sanitized.replace(otpPattern, '$1: [REDACTED_OTP]');
    warnings.push('OTPs must never be shared in chat.');
  }

  return {
    sanitized,
    redacted: warnings.length > 0,
    warnings,
  };
}

/**
 * Produces privacy-preserving approximate coordinates (~200-300m grid rounding + deterministic offset)
 * so exact home/user coordinates are never exposed in discovery APIs.
 */
export function approximateCoordinates(
  lng: number,
  lat: number,
  seedId: string
): [number, number] {
  const hash = crypto.createHash('sha256').update(seedId).digest();
  const lngOffset = ((hash[0] / 255) - 0.5) * 0.004; // ~220m max jitter
  const latOffset = ((hash[1] / 255) - 0.5) * 0.004;
  const approxLng = Math.round((lng + lngOffset) * 1000) / 1000;
  const approxLat = Math.round((lat + latOffset) * 1000) / 1000;
  return [approxLng, approxLat];
}

export function haversineDistanceKm(
  coords1: [number, number],
  coords2: [number, number]
): number {
  const [lng1, lat1] = coords1;
  const [lng2, lat2] = coords2;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(R * c * 100) / 100;
}
