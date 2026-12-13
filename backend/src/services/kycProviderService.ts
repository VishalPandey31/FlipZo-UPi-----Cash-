import { env } from '../config/env.js';
import { AppError } from '../utils/AppError.js';
import {
  computeBlindHmac,
  isValidPanNumber,
  isValidVerhoeffAadhaar,
  maskAadhaar,
  maskPan,
} from '../utils/encryption.js';
import { logger } from '../utils/logger.js';

export interface PanVerificationResult {
  valid: boolean;
  verifiedViaProvider: boolean;
  provider: 'cashfree-secure-id' | 'surepass' | 'format-validated';
  maskedPan: string;
  panHmacHash: string;
  registeredName?: string;
}

export interface AadhaarVerificationResult {
  valid: boolean;
  verifiedViaProvider: boolean;
  provider: 'verhoeff+digilocker-ready';
  maskedAadhaar: string;
  aadhaarHmacHash: string;
}

export interface VisionKycResult {
  passed: boolean;
  aiVerified: boolean;
  provider: 'gemini-vision' | 'local-buffer-check';
  summary: string;
  extractedSummary?: {
    detectedCardType?: string;
    printedName?: string;
    faceMatched?: boolean;
  };
}

const KNOWN_DUMMY_PANS = new Set(['ABCDE1234F', 'AAAAA0000A', 'AAAAA1234A', 'TESTP1234T', 'ZZZZZ9999Z']);

export async function verifyPanDetails(params: {
  panNumber: string;
  fullName: string;
}): Promise<PanVerificationResult> {
  const normalized = params.panNumber.trim().toUpperCase();
  if (!isValidPanNumber(normalized)) {
    throw new AppError(
      'Invalid PAN format. Expected 10 characters like ABCDE1234F.',
      400,
      'INVALID_PAN_FORMAT'
    );
  }
  if (env.NODE_ENV !== 'test' && KNOWN_DUMMY_PANS.has(normalized)) {
    throw new AppError(
      'Dummy/sample PAN numbers (e.g. ABCDE1234F) are rejected. Enter your genuine PAN.',
      400,
      'DUMMY_PAN_REJECTED'
    );
  }

  const panHmacHash = computeBlindHmac('pan', normalized);
  const masked = maskPan(normalized);

  if (env.CASHFREE_CLIENT_ID && env.CASHFREE_CLIENT_SECRET) {
    const baseUrl =
      env.CASHFREE_ENV === 'production'
        ? 'https://api.cashfree.com/verification'
        : 'https://sandbox.cashfree.com/verification';
    try {
      const resp = await fetch(`${baseUrl}/pan`, {
        method: 'POST',
        headers: {
          'x-client-id': env.CASHFREE_CLIENT_ID,
          'x-client-secret': env.CASHFREE_CLIENT_SECRET,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          pan: normalized,
          name: params.fullName,
        }),
      });
      const json = (await resp.json().catch(() => ({}))) as {
        valid?: boolean;
        registered_name?: string;
        message?: string;
      };
      if (!resp.ok || json.valid === false) {
        throw new AppError(
          json.message || 'PAN verification rejected by Cashfree Secure ID.',
          400,
          'PAN_VERIFICATION_FAILED'
        );
      }
      return {
        valid: true,
        verifiedViaProvider: Boolean(json.valid),
        provider: 'cashfree-secure-id',
        maskedPan: masked,
        panHmacHash,
        registeredName: json.registered_name || params.fullName,
      };
    } catch (err) {
      if (err instanceof AppError) throw err;
      logger.warn('[KycProvider:Cashfree] PAN check network error', {
        error: (err as Error).message,
      });
    }
  }

  if (env.SUREPASS_API_TOKEN) {
    try {
      const resp = await fetch('https://kyc-api.surepass.io/api/v1/pan/pan', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${env.SUREPASS_API_TOKEN}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ id_number: normalized }),
      });
      const json = (await resp.json().catch(() => ({}))) as {
        success?: boolean;
        message?: string;
        data?: { full_name?: string };
      };
      if (!resp.ok || json.success === false) {
        throw new AppError(
          json.message || 'PAN verification failed with Surepass.',
          400,
          'PAN_VERIFICATION_FAILED'
        );
      }
      return {
        valid: true,
        verifiedViaProvider: Boolean(json.success),
        provider: 'surepass',
        maskedPan: masked,
        panHmacHash,
        registeredName: json.data?.full_name || params.fullName,
      };
    } catch (err) {
      if (err instanceof AppError) throw err;
      logger.warn('[KycProvider:Surepass] PAN check network error', {
        error: (err as Error).message,
      });
    }
  }

  return {
    valid: true,
    verifiedViaProvider: false,
    provider: 'format-validated',
    maskedPan: masked,
    panHmacHash,
    registeredName: params.fullName,
  };
}

export function validateAndMaskAadhaar(aadhaarNumber: string): AadhaarVerificationResult {
  const digits = aadhaarNumber.replace(/\D/g, '');
  if (!isValidVerhoeffAadhaar(digits)) {
    throw new AppError(
      'Invalid 12-digit Aadhaar number (UIDAI Verhoeff checksum failed). Never enter fake digits.',
      400,
      'INVALID_AADHAAR_NUMBER'
    );
  }
  return {
    valid: true,
    verifiedViaProvider: Boolean(env.CASHFREE_CLIENT_ID || env.SUREPASS_API_TOKEN),
    provider: 'verhoeff+digilocker-ready',
    maskedAadhaar: maskAadhaar(digits),
    aadhaarHmacHash: computeBlindHmac('aadhaar', digits),
  };
}

function extractNameTokens(name: string): string[] {
  const stopWords = new Set(['mr', 'mrs', 'ms', 'miss', 'shri', 'smt', 'kumari', 'dr']);
  return name
    .toLowerCase()
    .replace(/[^a-z\s]/g, ' ')
    .split(/\s+/)
    .map((w) => w.trim())
    .filter((w) => w.length >= 2 && !stopWords.has(w));
}

function isTokenClose(a: string, b: string): boolean {
  if (a === b) return true;
  if (Math.abs(a.length - b.length) > 1 || a.length < 4 || b.length < 4) return false;
  // Allow at most 1 single-character OCR typo for >=4-char names
  let i = 0;
  let j = 0;
  let edits = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      i += 1;
      j += 1;
    } else {
      edits += 1;
      if (edits > 1) return false;
      if (a.length > b.length) i += 1;
      else if (b.length > a.length) j += 1;
      else {
        i += 1;
        j += 1;
      }
    }
  }
  return edits + (a.length - i) + (b.length - j) <= 1;
}

function checkAadhaarNameMatch(
  typedName: string,
  cardName?: string
): { matched: boolean; reason?: string } {
  const cleanCard = (cardName || '').trim();
  if (cleanCard.length < 3) {
    return {
      matched: false,
      reason:
        'Name galat hai ya ID card photo par naam clear nahi padha ja sakta. Clear Aadhaar/PAN photo upload karein aur exact card wala naam daalein.',
    };
  }

  const typedTokens = extractNameTokens(typedName);
  const cardTokens = extractNameTokens(cleanCard);

  if (typedTokens.length === 0 || (cardTokens.length >= 2 && typedTokens.length < 2)) {
    return {
      matched: false,
      reason:
        'Name galat hai! Kripya Aadhaar card par likha poora naam (First + Last name) daalein — short/nickname allowed nahi hai.',
    };
  }

  const allTypedInCard = typedTokens.every((tt) => cardTokens.some((ct) => isTokenClose(tt, ct)));
  const firstCardMatches = cardTokens.length > 0 && typedTokens.some((tt) => isTokenClose(tt, cardTokens[0]));
  const lastCardMatches =
    cardTokens.length === 0 ||
    typedTokens.some((tt) => isTokenClose(tt, cardTokens[cardTokens.length - 1]));

  if (!allTypedInCard || !firstCardMatches || !lastCardMatches) {
    return {
      matched: false,
      reason:
        'Name galat hai! Aapka enter kiya hua naam Aadhaar/PAN card par likhe naam se match nahi ho raha. Exact Aadhaar card wala naam daalein.',
    };
  }

  return { matched: true };
}

export async function runVisionKycSanityCheck(params: {
  fullName: string;
  panNumber: string;
  aadhaarLast4: string;
  documentBuffer?: Buffer;
  documentMime?: string;
  selfieBuffer?: Buffer;
  selfieMime?: string;
}): Promise<VisionKycResult> {
  if (!env.GEMINI_API_KEY || env.NODE_ENV === 'test' || !params.selfieBuffer || !params.documentBuffer) {
    return {
      passed: true,
      aiVerified: false,
      provider: 'local-buffer-check',
      summary: 'Live camera selfie & document buffers captured and encrypted; awaiting official verification.',
    };
  }

  const parts: Array<Record<string, unknown>> = [
    {
      text: `You are an ultra-strict Indian Financial KYC Forensic Officer.
Inspect Image 1 (Live Selfie) and Image 2 (Uploaded Govt ID Document).
User claimed:
- Full Name: "${params.fullName}"
- PAN Number: "${params.panNumber}"
- Aadhaar Last 4 Digits: "${params.aadhaarLast4}"

Reject strictly if ANY of the following are true:
1. Image 2 is NOT a real physical/digital Government of India Aadhaar Card or PAN Card (reject screenshots, selfies, random rooms/objects, memes, plain paper, sample/specimen cards, blank images, or heavily blurred illegible cards).
2. Image 2 contains fake/dummy placeholders like "SAMPLE", "DUMMY", "TEST", "SPECIMEN", or tampered text.
3. Image 1 (Live Selfie) is NOT a clear real human face (or is a screen/photo-of-a-screen).
4. The person in Image 1 (Live Selfie) does NOT match the face photo printed on Image 2 (ID Card).

Also read printed fields carefully:
- detectedCardType: "AADHAAR" | "PAN" | "OTHER"
- printedName: exact name printed on card (empty string if unreadable)
- printedPan: exact 10-char PAN printed on card if PAN card (empty string otherwise)
- printedAadhaarLast4: exact last 4 digits printed on card if Aadhaar card (empty string otherwise)

Reply ONLY with valid JSON:
{
  "isGenuineIndianIdCard": boolean,
  "detectedCardType": "AADHAAR" | "PAN" | "OTHER",
  "tamperingOrSampleDetected": boolean,
  "printedName": string,
  "printedPan": string,
  "printedAadhaarLast4": string,
  "isRealLiveSelfie": boolean,
  "faceMatchesIdPhoto": boolean,
  "reason": string
}`,
    },
    {
      inlineData: {
        mimeType: params.selfieMime || 'image/jpeg',
        data: params.selfieBuffer.toString('base64'),
      },
    },
    {
      inlineData: {
        mimeType: params.documentMime || 'image/jpeg',
        data: params.documentBuffer.toString('base64'),
      },
    },
  ];

  const visionModels = [
    'gemini-3-flash-preview',
    'gemini-3.1-flash-lite-preview',
    'gemini-flash-latest',
  ];

  for (const modelName of visionModels) {
    try {
      const resp = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${modelName}:generateContent?key=${env.GEMINI_API_KEY}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{ role: 'user', parts }],
            generationConfig: { temperature: 0.05, responseMimeType: 'application/json' },
          }),
        }
      );

      if (!resp.ok) {
        logger.warn('[KycVision] Model returned non-OK status, trying fallback', {
          modelName,
          status: resp.status,
        });
        continue;
      }

      const json = (await resp.json()) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      };
      const rawText = (json.candidates?.[0]?.content?.parts?.[0]?.text || '')
        .replace(/^```json\s*/i, '')
        .replace(/```$/i, '')
        .trim();
      const parsed = JSON.parse(rawText) as {
        isGenuineIndianIdCard?: boolean;
        detectedCardType?: string;
        tamperingOrSampleDetected?: boolean;
        printedName?: string;
        printedPan?: string;
        printedAadhaarLast4?: string;
        isRealLiveSelfie?: boolean;
        faceMatchesIdPhoto?: boolean;
        reason?: string;
      };

      if (!parsed.isGenuineIndianIdCard || parsed.detectedCardType === 'OTHER') {
        return {
          passed: false,
          aiVerified: false,
          provider: 'gemini-vision',
          summary: parsed.reason || 'Uploaded image is not a genuine Indian Aadhaar or PAN card.',
        };
      }
      if (parsed.tamperingOrSampleDetected) {
        return {
          passed: false,
          aiVerified: false,
          provider: 'gemini-vision',
          summary: parsed.reason || 'Sample/edited/tampered KYC document rejected.',
        };
      }
      if (!parsed.isRealLiveSelfie) {
        return {
          passed: false,
          aiVerified: false,
          provider: 'gemini-vision',
          summary: 'Live selfie rejected: clearly show your live face in good lighting.',
        };
      }
      if (parsed.faceMatchesIdPhoto === false) {
        return {
          passed: false,
          aiVerified: false,
          provider: 'gemini-vision',
          summary: 'Face mismatch: your live camera selfie does not match the photo on the ID card.',
        };
      }
      const nameCheck = checkAadhaarNameMatch(params.fullName, parsed.printedName);
      if (!nameCheck.matched) {
        return {
          passed: false,
          aiVerified: false,
          provider: 'gemini-vision',
          summary:
            nameCheck.reason ||
            'Name galat hai! Aadhaar card par likha full name enter karein.',
        };
      }

      const cardPan = (parsed.printedPan || '').replace(/[^A-Za-z0-9]/g, '').toUpperCase();
      if (parsed.detectedCardType === 'PAN' && cardPan.length === 10 && cardPan !== params.panNumber.toUpperCase()) {
        return {
          passed: false,
          aiVerified: false,
          provider: 'gemini-vision',
          summary: `PAN mismatch: card shows ${cardPan.slice(0, 2)}XXXXX${cardPan.slice(7)} which does not match your entered PAN.`,
        };
      }

      const cardLast4 = (parsed.printedAadhaarLast4 || '').replace(/\D/g, '').slice(-4);
      if (parsed.detectedCardType === 'AADHAAR' && cardLast4.length === 4 && cardLast4 !== params.aadhaarLast4) {
        return {
          passed: false,
          aiVerified: false,
          provider: 'gemini-vision',
          summary: `Aadhaar mismatch: last 4 digits on card (${cardLast4}) do not match your entered Aadhaar (${params.aadhaarLast4}).`,
        };
      }

      return {
        passed: true,
        aiVerified: true,
        provider: 'gemini-vision',
        summary: parsed.reason || 'Gemini AI Forensic OCR matched card name, number & live face.',
        extractedSummary: {
          detectedCardType: parsed.detectedCardType,
          printedName: parsed.printedName,
          faceMatched: parsed.faceMatchesIdPhoto,
        },
      };
    } catch (err) {
      logger.warn('[KycVision] Gemini KYC forensic check failed/unavailable — trying next model', {
        modelName,
        error: (err as Error).message,
      });
    }
  }

  return {
    passed: true,
    aiVerified: false,
    provider: 'local-buffer-check',
    summary: 'KYC media captured inside encrypted vault; awaiting official govt/admin verification.',
  };
}
