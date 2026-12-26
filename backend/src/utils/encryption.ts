import crypto from 'crypto';
import { env } from '../config/env.js';

const ENVELOPE_PREFIX = 'enc:v1:';

function getEncryptionKey(): Buffer {
  const secret = env.DATA_ENCRYPTION_KEY?.trim() || `${env.JWT_ACCESS_SECRET}::flipzo-kyc-vault`;
  return crypto.createHash('sha256').update(secret).digest();
}

function getBlindHmacKey(): Buffer {
  const secret = env.DATA_ENCRYPTION_KEY?.trim() || `${env.JWT_ACCESS_SECRET}::flipzo-blind-index`;
  return crypto.createHash('sha256').update(`hmac:${secret}`).digest();
}

/**
 * Encrypts sensitive PII (name, masked Aadhaar, PAN, document URL, KYC metadata)
 * using AES-256-GCM authenticated encryption.
 */
export function encryptSensitiveText(plainText: string): string {
  const clean = plainText ?? '';
  if (!clean) return '';
  if (clean.startsWith(ENVELOPE_PREFIX)) return clean;

  const key = getEncryptionKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(clean, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return `${ENVELOPE_PREFIX}${iv.toString('hex')}:${authTag.toString('hex')}:${encrypted.toString('hex')}`;
}

export function decryptSensitiveText(cipherPayload?: string | null): string {
  if (!cipherPayload) return '';
  if (!cipherPayload.startsWith(ENVELOPE_PREFIX)) {
    return cipherPayload;
  }

  const raw = cipherPayload.slice(ENVELOPE_PREFIX.length);
  const [ivHex, tagHex, dataHex] = raw.split(':');
  if (!ivHex || !tagHex || !dataHex) {
    throw new Error('Invalid encrypted payload structure.');
  }

  const key = getEncryptionKey();
  const iv = Buffer.from(ivHex, 'hex');
  const authTag = Buffer.from(tagHex, 'hex');
  const data = Buffer.from(dataHex, 'hex');

  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(authTag);
  const decrypted = Buffer.concat([decipher.update(data), decipher.final()]);
  return decrypted.toString('utf8');
}

/**
 * Safe variant for listing endpoints so records encrypted under a rotated/previous
 * key never crash the Admin Dashboard with HTTP 500.
 */
export function safeDecryptSensitiveText(
  cipherPayload?: string | null,
  fallback = ''
): string {
  if (!cipherPayload) return '';
  try {
    return decryptSensitiveText(cipherPayload);
  } catch {
    return fallback;
  }
}

/**
 * Encrypts raw binary KYC documents/selfies at rest using AES-256-GCM.
 */
export function encryptBuffer(plainBuffer: Buffer): Buffer {
  const key = getEncryptionKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plainBuffer), cipher.final()]);
  const authTag = cipher.getAuthTag();
  const magic = Buffer.from('FZK1', 'ascii'); // 4-byte FlipZo KYC v1 header
  return Buffer.concat([magic, iv, authTag, encrypted]);
}

export function decryptBuffer(vaultBuffer: Buffer): Buffer {
  if (vaultBuffer.length < 32 || vaultBuffer.subarray(0, 4).toString('ascii') !== 'FZK1') {
    return vaultBuffer;
  }
  const key = getEncryptionKey();
  const iv = vaultBuffer.subarray(4, 16);
  const authTag = vaultBuffer.subarray(16, 32);
  const encrypted = vaultBuffer.subarray(32);

  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(authTag);
  return Buffer.concat([decipher.update(encrypted), decipher.final()]);
}

/**
 * Deterministic keyed HMAC-SHA256 blind index for duplicate/banned fraud checks
 * without storing plaintext Aadhaar or PAN anywhere in the database.
 */
export function computeBlindHmac(namespace: 'aadhaar' | 'pan' | 'phone' | 'upi', value: string): string {
  const normalized =
    namespace === 'upi'
      ? value.trim().toLowerCase()
      : value.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
  if (!normalized) return '';
  return crypto
    .createHmac('sha256', getBlindHmacKey())
    .update(`${namespace}:${normalized}`)
    .digest('hex');
}

const VERHOEFF_D = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
  [1, 2, 3, 4, 0, 6, 7, 8, 9, 5],
  [2, 3, 4, 0, 1, 7, 8, 9, 5, 6],
  [3, 4, 0, 1, 2, 8, 9, 5, 6, 7],
  [4, 0, 1, 2, 3, 9, 5, 6, 7, 8],
  [5, 9, 8, 7, 6, 0, 4, 3, 2, 1],
  [6, 5, 9, 8, 7, 1, 0, 4, 3, 2],
  [7, 6, 5, 9, 8, 2, 1, 0, 4, 3],
  [8, 7, 6, 5, 9, 3, 2, 1, 0, 4],
  [9, 8, 7, 6, 5, 4, 3, 2, 1, 0],
];

const VERHOEFF_P = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
  [1, 5, 7, 6, 2, 8, 3, 0, 9, 4],
  [5, 8, 0, 3, 7, 9, 6, 1, 4, 2],
  [8, 9, 1, 6, 0, 4, 3, 5, 2, 7],
  [9, 4, 5, 3, 1, 2, 6, 8, 7, 0],
  [4, 2, 8, 6, 5, 7, 3, 9, 0, 1],
  [2, 7, 9, 3, 8, 0, 6, 4, 1, 5],
  [7, 0, 4, 6, 9, 1, 3, 2, 5, 8],
];

/**
 * Validates a 12-digit Indian Aadhaar number using UIDAI's official Verhoeff checksum.
 * Note: Plaintext 12-digit Aadhaar must never be stored in the DB (UIDAI guideline).
 */
export function isValidVerhoeffAadhaar(aadhaarInput: string): boolean {
  const digits = aadhaarInput.replace(/\D/g, '');
  if (!/^[2-9][0-9]{11}$/.test(digits)) {
    return false;
  }
  let c = 0;
  const reversed = digits.split('').reverse().map(Number);
  for (let i = 0; i < reversed.length; i += 1) {
    c = VERHOEFF_D[c][VERHOEFF_P[i % 8][reversed[i]]];
  }
  return c === 0;
}

export function maskAadhaar(aadhaarInput: string): string {
  const digits = aadhaarInput.replace(/\D/g, '');
  const last4 = digits.slice(-4);
  return `XXXX-XXXX-${last4}`;
}

export function isValidPanNumber(panInput: string): boolean {
  return /^[A-Z]{5}[0-9]{4}[A-Z]$/.test(panInput.trim().toUpperCase());
}

export function maskPan(panInput: string): string {
  const clean = panInput.trim().toUpperCase();
  if (clean.length !== 10) return clean;
  return `${clean.slice(0, 2)}XXXXX${clean.slice(7)}`;
}
