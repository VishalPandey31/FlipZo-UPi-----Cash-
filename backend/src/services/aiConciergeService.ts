import { Types } from 'mongoose';
import { env } from '../config/env.js';
import { AiCallRequest, CallPurpose, CallStatus, IAiCallRequest } from '../models/AiCallRequest.js';
import { ExchangeRecord } from '../models/ExchangeRecord.js';
import { ExchangeDirection, ExchangeRequest, IExchangeRequest } from '../models/ExchangeRequest.js';
import { Match } from '../models/Match.js';
import { Notification } from '../models/Notification.js';
import { IUser, User } from '../models/User.js';
import { VerificationSubmission } from '../models/VerificationSubmission.js';
import { AppError } from '../utils/AppError.js';
import { approximateCoordinates } from '../utils/security.js';
import { emitToUser } from '../socket/index.js';
import { recordAuditLog } from './auditService.js';
import { escalateFraudComplaintFromAi } from './fraudComplaintService.js';
import {
  CandidateMatchResult,
  computeCompatibleAmount,
  computeMatchScore,
  createMatchInvitation,
  expireStaleRequestsAndMatches,
  findCompatibleMatchesForRequest,
  findNearbyOnlinePeersForRequest,
  getOppositeDirection,
  notifyNearbyCompatibleUsers,
} from './matchingService.js';
import {
  classifyDispatchRing,
  encodeGeohash,
  estimateMeetupEtaMinutes,
} from './spatialDispatch.js';

export type SupportedCallLanguage = 'HINGLISH' | 'ENGLISH' | 'MARATHI';

export interface AiTurnInput {
  user?: IUser;
  channel: 'VOICE_CALL' | 'CHAT';
  purpose?: CallPurpose;
  language?: SupportedCallLanguage;
  callId?: string;
  message: string;
  history?: Array<{ role: 'user' | 'assistant'; content: string }>;
  latitude?: number;
  longitude?: number;
  direction?: ExchangeDirection;
  amount?: number;
}

export interface AiComplaintCardData {
  id: string;
  complaintCode: string;
  pdfUrl: string;
  cyberPortalUrl: string;
  helpline: string;
  accusedName?: string;
  disputedAmount?: number;
  utrCounterProof?: string;
  resolutionDecision?: string;
  ownerNotifiedEmail: boolean;
  ownerNotifiedPhone: boolean;
  accusedFlaggedForReview: boolean;
}

export interface AiTurnResult {
  reply: string;
  intent:
    | 'GREETING'
    | 'SEARCH_MATCH_FOUND'
    | 'SEARCH_NO_MATCH'
    | 'PURPOSE_RESOLVED'
    | 'FRAUD_COMPLAINT_RAISED'
    | 'GOODBYE'
    | 'GENERAL_HELP';
  searchedRadiusKm?: number;
  matchFound: boolean;
  candidates: CandidateMatchResult[];
  activeRequestId?: string;
  complaint?: AiComplaintCardData;
  suggestEndCall: boolean;
  providerMode: 'gemini' | 'local-ai-engine';
}

const KNOWN_AREAS: Array<{ keywords: string[]; lat: number; lng: number; label: string }> = [
  { keywords: ['indiranagar', 'domlur'], lat: 12.9784, lng: 77.6412, label: 'Indiranagar, Bengaluru' },
  { keywords: ['koramangala', 'hsr'], lat: 12.9352, lng: 77.6271, label: 'Koramangala, Bengaluru' },
  { keywords: ['mg road', 'brigade', 'bengaluru', 'bangalore'], lat: 12.9756, lng: 77.6066, label: 'MG Road, Bengaluru' },
  { keywords: ['delhi', 'connaught', 'cp'], lat: 28.6315, lng: 77.2167, label: 'Connaught Place, Delhi' },
  { keywords: ['mumbai', 'bandra'], lat: 19.0596, lng: 72.8295, label: 'Bandra West, Mumbai' },
];

export function normalizePhoneForCall(raw: string): string {
  const digits = raw.replace(/\D/g, '');
  if (digits.length === 11 && digits.startsWith('0')) {
    return `+91${digits.slice(1)}`;
  }
  if (digits.length === 10) return `+91${digits}`;
  if (digits.length === 12 && digits.startsWith('91')) {
    return `+${digits}`;
  }
  if (raw.startsWith('+')) return `+${digits}`;
  return `+${digits}`;
}

function isFraudOrScamReport(text: string): boolean {
  const lower = text.toLowerCase();
  return (
    /\b(fraud|scam|cheat|cheated|cheating|dhokha|dhoka|bhag\s*gaya|bhag\s*gya|bhaag|stole|stolen|loot|police|cyber\s*cell|cyber\s*crime|complaint|complain|paisa\s*wapas|paise\s*wapas|online\s*nhi\s*mara|online\s*nahi\s*mara|upi\s*nahi|upi\s*nhi|cash\s*de\s*diya|cash\s*dediye|didn'?t\s*pay|not\s*paid|paisa\s*le\s*kar|paise\s*le\s*kar)\b/i.test(
      lower
    )
  );
}

function parseUserIntent(text: string): {
  wantsSearch: boolean;
  wantsGoodbye: boolean;
  direction?: ExchangeDirection;
  amount?: number;
  areaCoords?: { lat: number; lng: number; label: string };
} {
  const lower = text.toLowerCase();

  const wantsGoodbye =
    /\b(bye|goodbye|thank\s*you|thanks|shukriya|dhanyavaad|ok\s*bye|end\s*call|cut|solved|done)\b/i.test(
      lower
    ) && !/\b(find|search|dhund|check|match)\b/i.test(lower);

  const wantsSearch =
    /\b(find|match|dhund|dhundho|khoj|nearby|chahiye|need|have|cash|upi|rupee|rs|₹|expand|radius|badhao|check\s+again|check\s+nearby|check\s+match)\b/i.test(
      lower
    );

  let direction: ExchangeDirection | undefined;
  if (/(have\s*cash|cash\s*to\s*upi|cash\s*de|upi\s*chahiye|need\s*upi)/i.test(lower)) {
    direction = 'CASH_TO_UPI';
  } else if (/(have\s*upi|upi\s*to\s*cash|cash\s*chahiye|need\s*cash|upi\s*de)/i.test(lower)) {
    direction = 'UPI_TO_CASH';
  }

  const amtMatch = lower.match(/(?:₹|rs\.?|inr)?\s*(\d{3,5})\b/);
  const amount = amtMatch ? Number(amtMatch[1]) : undefined;

  let areaCoords: { lat: number; lng: number; label: string } | undefined;
  for (const area of KNOWN_AREAS) {
    if (area.keywords.some((kw) => lower.includes(kw))) {
      areaCoords = { lat: area.lat, lng: area.lng, label: area.label };
      break;
    }
  }

  return { wantsSearch, wantsGoodbye, direction, amount, areaCoords };
}

export async function expandUserActiveRequestRadius(
  user: IUser,
  minTargetKm?: number
): Promise<{ expanded: boolean; newRadiusKm: number; request?: IExchangeRequest }> {
  const activeReq = await ExchangeRequest.findOne({
    userId: user._id,
    status: 'SEARCHING',
    expiresAt: { $gt: new Date() },
  }).sort({ createdAt: -1 });

  if (!activeReq) {
    return { expanded: false, newRadiusKm: minTargetKm || 15 };
  }

  const currentKm = activeReq.searchRadiusKm || 5;
  const autoStep =
    currentKm < 10 ? 15 : currentKm < 25 ? 25 : currentKm < 50 ? 50 : currentKm < 100 ? 100 : 250;
  const desired = Math.min(
    env.MAX_SEARCH_RADIUS_KM,
    Math.max(currentKm, minTargetKm || autoStep)
  );

  if (desired > currentKm) {
    activeReq.searchRadiusKm = desired;
    await activeReq.save();
    void notifyNearbyCompatibleUsers(activeReq, user).catch(() => undefined);
    emitToUser(user._id.toString(), 'search:radius-updated', {
      requestId: activeReq._id.toString(),
      searchRadiusKm: desired,
      source: 'ai-concierge',
    });
    return { expanded: true, newRadiusKm: desired, request: activeReq };
  }

  return { expanded: false, newRadiusKm: currentKm, request: activeReq };
}

async function performAiAssistedDatabaseSearch(params: {
  user?: IUser;
  direction?: ExchangeDirection;
  amount?: number;
  latitude?: number;
  longitude?: number;
}): Promise<{
  candidates: CandidateMatchResult[];
  searchedRadiusKm: number;
  radiusExpandedToKm?: number;
  activeRequestId?: string;
  usedDirection?: ExchangeDirection;
  usedAmount?: number;
}> {
  await expireStaleRequestsAndMatches();

  if (params.user) {
    const activeReq = await ExchangeRequest.findOne({
      userId: params.user._id,
      status: 'SEARCHING',
      expiresAt: { $gt: new Date() },
    }).sort({ createdAt: -1 });

    if (activeReq) {
      // Single-pass geospatial scan up to at least 25 km instead of 5 sequential DB queries
      const maxRadius = Math.min(Math.max(activeReq.searchRadiusKm, 25), env.MAX_SEARCH_RADIUS_KM);
      const cloned = activeReq.toObject() as IExchangeRequest;
      cloned.searchRadiusKm = maxRadius;
      const found = await findCompatibleMatchesForRequest(cloned, params.user);
      const effectiveRadius =
        found.length > 0
          ? Math.max(activeReq.searchRadiusKm, Math.ceil(found[0].distanceKm || activeReq.searchRadiusKm))
          : maxRadius;

      let radiusExpandedToKm: number | undefined;
      if (effectiveRadius > activeReq.searchRadiusKm || found.length === 0) {
        const exp = await expandUserActiveRequestRadius(
          params.user,
          Math.max(effectiveRadius, activeReq.searchRadiusKm < 15 ? 15 : 25)
        );
        if (exp.expanded) {
          radiusExpandedToKm = exp.newRadiusKm;
        }
      }

      return {
        candidates: found,
        searchedRadiusKm: radiusExpandedToKm || effectiveRadius,
        radiusExpandedToKm,
        activeRequestId: activeReq._id.toString(),
        usedDirection: activeReq.direction,
        usedAmount: activeReq.amount,
      };
    }
  }

  const dir = params.direction;
  const amt = params.amount;
  const lat = params.latitude ?? 12.9784;
  const lng = params.longitude ?? 77.6412;

  if (!dir) {
    return { candidates: [], searchedRadiusKm: 10 };
  }

  const opposite = getOppositeDirection(dir);
  const now = new Date();
  const maxRadiusKm = 25;

  const geoResults = await ExchangeRequest.aggregate<
    IExchangeRequest & { distanceMeters: number }
  >([
    {
      $geoNear: {
        near: { type: 'Point', coordinates: [lng, lat] },
        distanceField: 'distanceMeters',
        maxDistance: maxRadiusKm * 1000,
        spherical: true,
        query: {
          status: 'SEARCHING',
          direction: opposite,
          expiresAt: { $gt: now },
          ...(params.user ? { userId: { $ne: params.user._id } } : {}),
        },
      },
    },
    { $limit: 25 },
  ]);

  if (geoResults.length === 0) {
    return {
      candidates: [],
      searchedRadiusKm: maxRadiusKm,
      usedDirection: dir,
      usedAmount: amt,
    };
  }

  const userIds = [...new Set(geoResults.map((r) => r.userId.toString()))];
  const users = await User.find({
    _id: { $in: userIds },
    accountStatus: 'ACTIVE',
    isAvailable: true,
  });
  const userMap = new Map(users.map((u) => [u._id.toString(), u]));

  const candidates: CandidateMatchResult[] = [];
  for (const candReq of geoResults) {
    const u = userMap.get(candReq.userId.toString());
    if (!u) continue;

    if (amt) {
      const comp = computeCompatibleAmount(
        {
          amount: amt,
          minimumMatchAmount: amt,
          maximumMatchAmount: amt,
          allowPartialMatch: true,
        },
        candReq
      );
      if (!comp.compatible) continue;
    }

    const distanceKm = Math.round((candReq.distanceMeters / 1000) * 100) / 100;
    const score = computeMatchScore({
      requesterAmount: amt || candReq.amount,
      agreedAmount: amt ? Math.min(amt, candReq.amount) : candReq.amount,
      compatibilityType: !amt || amt === candReq.amount ? 'EXACT' : 'PARTIAL',
      distanceKm,
      maxRadiusKm,
      candidateUser: u,
    });

    const [cLng, cLat] = candReq.approximateLocation.coordinates;

    candidates.push({
      requestId: candReq._id.toString(),
      user: u.toPublicProfile(),
      direction: candReq.direction,
      requestedAmount: candReq.amount,
      agreedAmount: amt ? Math.min(amt, candReq.amount) : candReq.amount,
      allowPartialMatch: candReq.allowPartialMatch,
      compatibilityType: !amt || amt === candReq.amount ? 'EXACT' : 'PARTIAL',
      distanceKm,
      etaMinutes: estimateMeetupEtaMinutes(distanceKm),
      geohashCell: encodeGeohash(cLat, cLng, 6),
      dispatchRing: classifyDispatchRing(distanceKm).ring,
      approximateLocation: candReq.approximateLocation.coordinates,
      areaLabel: candReq.areaLabel,
      matchScore: score.total,
      scoreBreakdown: score.breakdown,
      note: candReq.note,
      expiresAt: candReq.expiresAt,
    });
  }

  candidates.sort((a, b) => b.matchScore - a.matchScore);

  return {
    candidates,
    searchedRadiusKm: maxRadiusKm,
    usedDirection: dir,
    usedAmount: amt,
  };
}

let geminiCooldownUntil = 0;

function hasUsableGeminiKey(): boolean {
  const key = env.GEMINI_API_KEY?.trim() || '';
  return key.startsWith('AIza') && Date.now() >= geminiCooldownUntil && env.NODE_ENV !== 'test';
}

async function generateNaturalGeminiReply(params: {
  channel: 'VOICE_CALL' | 'CHAT';
  language: SupportedCallLanguage;
  userMessage: string;
  history: Array<{ role: 'user' | 'assistant'; content: string }>;
  contextSummary: string;
}): Promise<string | null> {
  // Short-circuit in <1ms if key is absent, non-AIza (e.g. Vertex/OAuth token), or cooling down after failure
  if (!hasUsableGeminiKey()) return null;

  try {
    const langStyle =
      params.language === 'ENGLISH'
        ? 'Speak in clear, warm, respectful Indian English.'
        : params.language === 'MARATHI'
          ? 'Speak in respectful, polite natural Marathi (using "Namaskar", "Tumhi", "Ji", Devanagari or clean Marathi). Do not switch away from Marathi.'
          : 'Speak in warm, respectful Hinglish (polite Indian customer support style using "Aap", "Ji").';

    const voiceToneRule =
      params.channel === 'VOICE_CALL'
        ? `You are speaking aloud on a live phone support call. Match the exact warm, polite, empathetic tone, pitch and behavior of an Indian FlipZo executive ("Namaste ji", "Ji bilkul", "Chinta mat kijiye"). Never use bullet points, markdown, asterisks (**), links, or emojis. Speak in short natural spoken sentences. If this is the opening turn of the call (no prior history), greet warmly as FlipZo Customer Support and mention they can press 1 for English, 2 for Hindi, or 3 for Marathi anytime while helping directly with their selected topic.`
        : `Keep replies concise (2-3 natural sentences).`;

    const systemInstruction = `You are FlipZo AI Support Agent calling/chatting with a customer from the FlipZo Help Center ("Cash ho ya UPI, Exchange karo!").
Channel: ${params.channel}. ${langStyle} ${voiceToneRule}
CRITICAL RULES:
- Rely ONLY on the real database facts below; never invent matches or fake data.
- If searching for a match and none exists, say clearly: "Please try sometime later — thank you for calling/using FlipZo!"
- Never ask for UPI PIN, OTP, or banking passwords.

REAL CONTEXT & DATABASE FACTS:
${params.contextSummary}`;

    const contents = [
      ...params.history.slice(-6).map((h) => ({
        role: h.role === 'assistant' ? 'model' : 'user',
        parts: [{ text: h.content }],
      })),
      { role: 'user', parts: [{ text: params.userMessage }] },
    ];

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 2500);
    try {
      const resp = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${env.GEMINI_API_KEY}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: systemInstruction }] },
            contents,
            generationConfig: { temperature: 0.6, maxOutputTokens: 256 },
          }),
        }
      );
      clearTimeout(timeout);
      if (!resp.ok) {
        if (resp.status === 400 || resp.status === 401 || resp.status === 403 || resp.status === 429) {
          geminiCooldownUntil = Date.now() + 15 * 60 * 1000;
        }
        return null;
      }
      const json = (await resp.json()) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      };
      const text = json.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
      return text || null;
    } catch {
      clearTimeout(timeout);
      // Put flaky/unreachable Gemini into a 2-minute cooldown so subsequent messages stay instant
      geminiCooldownUntil = Date.now() + 2 * 60 * 1000;
      return null;
    }
  } catch {
    return null;
  }
}

export function resolvePublicHttpsOrigin(requestOrigin?: string): string {
  const candidates = [
    env.API_BASE_URL,
    process.env.RENDER_EXTERNAL_URL || '',
    requestOrigin || '',
  ];
  for (const raw of candidates) {
    const clean = raw.trim().replace(/\/$/, '');
    if (clean.startsWith('https://')) {
      return clean;
    }
  }
  return '';
}

function getTwilioVoiceWebhookUrl(requestOrigin?: string): string {
  if (env.AI_VOICE_WEBHOOK_URL) return env.AI_VOICE_WEBHOOK_URL.trim();
  const httpsOrigin = resolvePublicHttpsOrigin(requestOrigin);
  if (httpsOrigin) {
    return `${httpsOrigin}/api/ai/call/twiml`;
  }
  return '';
}

function getTwilioStatusCallbackUrl(voiceWebhookUrl: string, requestOrigin?: string): string {
  if (voiceWebhookUrl.includes('/twiml')) {
    return voiceWebhookUrl.replace('/twiml', '/twilio-status');
  }
  const httpsOrigin = resolvePublicHttpsOrigin(requestOrigin);
  if (httpsOrigin) {
    return `${httpsOrigin}/api/ai/call/twilio-status`;
  }
  return '';
}

async function buildLiveCallContextSnapshot(params: {
  user?: IUser;
  purpose: CallPurpose;
  notes?: string;
}): Promise<string> {
  const lines: string[] = [
    `Call Purpose: ${params.purpose}`,
    params.notes ? `Customer Note: ${params.notes}` : 'Customer Note: None',
  ];

  if (!params.user) {
    lines.push('Customer Account: Guest caller (no FlipZo account found for this phone number yet).');
    return lines.join('\n');
  }

  lines.push(
    `Dashboard Profile: Name=${params.user.name}, Phone=${params.user.phone}, Status=${
      params.user.isAvailable ? 'Online & Available' : 'Paused/Offline'
    }, Area=${params.user.currentAreaLabel || params.user.preferredMeetupArea || 'Not set'}, Trust Rating=${
      params.user.reputation?.score ?? 5
    }/5 (${params.user.reputation?.completedExchanges ?? 0} completed, ${
      params.user.reputation?.cancelledExchanges ?? 0
    } cancelled).`
  );

  // 1. Active exchange search & nearby peers
  const search = await performAiAssistedDatabaseSearch({ user: params.user });
  if (search.activeRequestId) {
    lines.push(
      `Active Search Request: ${search.usedDirection} for ₹${search.usedAmount}, searched up to ${search.searchedRadiusKm} km, compatible matches found: ${search.candidates.length}.`
    );
    if (search.candidates.length > 0) {
      search.candidates.slice(0, 3).forEach((cand, i) => {
        lines.push(
          `Candidate ${i + 1}: ${cand.user.name}, ~${cand.distanceKm} km away (~${cand.etaMinutes} min), Area: ${cand.areaLabel}, Amount: ₹${cand.agreedAmount} (${cand.compatibilityType}), Score: ${cand.matchScore}/100.`
        );
      });
    }
  } else {
    lines.push('Active Search Request: None currently open.');
  }

  // 2. Incoming pending match invitations on dashboard
  const incomingInvites = await Match.find({
    receiverId: params.user._id,
    status: 'PENDING',
    expiresAt: { $gt: new Date() },
  })
    .populate('requesterId', 'name')
    .sort({ createdAt: -1 })
    .limit(3);

  lines.push(`Incoming Match Invitations: ${incomingInvites.length} pending.`);
  for (const inv of incomingInvites) {
    const reqUser = inv.requesterId as unknown as { name?: string };
    lines.push(
      `- Pending invite from ${reqUser?.name || 'Peer'} for ₹${inv.agreedAmount} (~${inv.distanceKm} km away).`
    );
  }

  // 3. Active accepted match + Meetup spot + 4-digit OTP
  const activeMatch = await Match.findOne({
    $or: [{ requesterId: params.user._id }, { receiverId: params.user._id }],
    status: 'ACCEPTED',
  })
    .select('+meetupOtpCode')
    .populate('requesterId', 'name')
    .populate('receiverId', 'name')
    .sort({ updatedAt: -1 });

  if (activeMatch) {
    const isReq = activeMatch.requesterId._id.toString() === params.user._id.toString();
    const peerName = isReq
      ? (activeMatch.receiverId as unknown as { name?: string })?.name
      : (activeMatch.requesterId as unknown as { name?: string })?.name;
    lines.push(
      `Active Accepted Match: ₹${activeMatch.agreedAmount} with ${peerName || 'Peer'}, role=${
        isReq ? 'REQUESTER' : 'RECEIVER'
      }, Meetup Spot=${activeMatch.meetupPoint?.label || 'Not decided yet'}, OTP Verified=${
        activeMatch.meetupOtpVerified
      }${isReq && activeMatch.meetupOtpCode ? `, 4-Digit Meetup OTP=${activeMatch.meetupOtpCode}` : ''}.`
    );
  } else {
    lines.push('Active Accepted Match: None.');
  }

  // 4. Recent exchange history & unread alerts
  const [recentExchanges, unreadCount, pendingKyc] = await Promise.all([
    ExchangeRecord.find({ participants: params.user._id }).sort({ createdAt: -1 }).limit(3),
    Notification.countDocuments({ userId: params.user._id, readStatus: false }),
    VerificationSubmission.findOne({ userId: params.user._id, status: 'PENDING' }),
  ]);

  if (recentExchanges.length > 0) {
    lines.push(
      `Recent Exchanges: ${recentExchanges
        .map((r) => `${r.exchangeCode} (₹${r.agreedAmount}, ${r.completionStatus})`)
        .join('; ')}.`
    );
  }
  lines.push(`Unread Notifications: ${unreadCount}.`);

  const v = params.user.verificationStatus;
  lines.push(
    `Verification Status: Level ${v.level}, Phone=${v.phoneVerified}, Email=${v.emailVerified}, KYC=${v.identityVerified}, Pending KYC=${Boolean(pendingKyc)}.`
  );

  return lines.join('\n');
}

export async function requestAiCallback(params: {
  user?: IUser;
  phone: string;
  purpose: CallPurpose;
  language: SupportedCallLanguage;
  notes?: string;
  requestOrigin?: string;
}) {
  const normalizedPhone = normalizePhoneForCall(params.phone);
  const callerUser = params.user || (await User.findOne({ phone: normalizedPhone })) || undefined;
  const allowLivePstn = env.NODE_ENV !== 'test';
  const voiceWebhookUrl = getTwilioVoiceWebhookUrl(params.requestOrigin);
  const twilioReady =
    allowLivePstn &&
    Boolean(
      env.TWILIO_ACCOUNT_SID &&
        env.TWILIO_AUTH_TOKEN &&
        env.TWILIO_PHONE_NUMBER &&
        voiceWebhookUrl
    );
  const bolnaReady = allowLivePstn && Boolean(env.BOLNA_API_KEY && env.BOLNA_AGENT_ID);
  const vapiReady = allowLivePstn && Boolean(env.VAPI_API_KEY && env.VAPI_PHONE_NUMBER_ID);

  const provider: 'bolna-pstn' | 'vapi-pstn' | 'twilio-pstn' | 'in-app-ai-call' = bolnaReady
    ? 'bolna-pstn'
    : twilioReady
      ? 'twilio-pstn'
      : vapiReady
        ? 'vapi-pstn'
        : 'in-app-ai-call';

  const callRecord = await AiCallRequest.create({
    userId: callerUser?._id,
    phone: normalizedPhone,
    purpose: params.purpose,
    language: params.language,
    notes: params.notes,
    provider,
    status: provider === 'in-app-ai-call' ? 'RINGING' : 'QUEUED',
  });

  if (provider === 'bolna-pstn') {
    const contextSnapshot = await buildLiveCallContextSnapshot({
      user: callerUser,
      purpose: params.purpose,
      notes: params.notes,
    });

    const resp = await fetch('https://api.bolna.ai/call', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${env.BOLNA_API_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        agent_id: env.BOLNA_AGENT_ID,
        recipient_phone_number: normalizedPhone,
        ...(env.BOLNA_FROM_PHONE_NUMBER
          ? { from_phone_number: env.BOLNA_FROM_PHONE_NUMBER }
          : {}),
        user_data: {
          flipzo_call_id: callRecord._id.toString(),
          caller_display_name: 'FlipZo Customer Executive',
          caller_name: 'FlipZo Customer Executive',
          customer_name: callerUser?.name || 'FlipZo User',
          call_purpose: params.purpose,
          preferred_language: params.language,
          live_flipzo_context: contextSnapshot,
          ivr_language_rule:
            'Always greet as FlipZo Customer Executive. Present 1 for English, 2 for Hindi, 3 for Marathi. The moment caller selects 1/2/3 via keypad or speech, call select_language tool and stay strictly in that locked language until the end of the call.',
        },
      }),
    });

    if (!resp.ok) {
      const errBody = await resp.text();
      callRecord.status = 'FAILED';
      callRecord.failureReason = `Bolna call error (${resp.status}): ${errBody.slice(0, 220)}`;
      await callRecord.save();
      throw new AppError(
        `India AI phone call via Bolna failed: ${errBody.slice(0, 180)}`,
        502,
        'PSTN_CALL_FAILED'
      );
    }

    const json = (await resp.json()) as { execution_id?: string; call_id?: string; id?: string };
    callRecord.externalCallSid = json.execution_id || json.call_id || json.id;
    callRecord.status = 'RINGING';
    await callRecord.save();
  } else if (provider === 'vapi-pstn') {
    const contextSnapshot = await buildLiveCallContextSnapshot({
      user: callerUser,
      purpose: params.purpose,
      notes: params.notes,
    });
    const firstMessage =
      params.language === 'ENGLISH'
        ? `Hello! This is FlipZo AI Support calling regarding your ${params.purpose
            .toLowerCase()
            .replace(/_/g, ' ')} request. How may I assist you respectfully today?`
        : params.language === 'MARATHI'
          ? 'Namaskar! FlipZo Customer Care madhe tumche swagat aahe. For English press 1. Hindi ke liye 2 dabayein. Marathi sathi 3 daba — kinva tumcha prashna sanga!'
          : 'Namaste ji! FlipZo Customer Care me aapka swagat hai. For English press 1. Hindi ke liye 2 dabayein. Marathi sathi 3 daba!';

    const publicWebhook =
      env.API_BASE_URL.startsWith('https://')
        ? `${env.API_BASE_URL.replace(/\/$/, '')}/api/ai/call/vapi-webhook?callId=${callRecord._id.toString()}`
        : undefined;

    const assistantPayload = env.VAPI_ASSISTANT_ID
      ? {
          assistantId: env.VAPI_ASSISTANT_ID,
          assistantOverrides: {
            firstMessage,
            variableValues: {
              flipzoContext: contextSnapshot,
              callPurpose: params.purpose,
              callLanguage: params.language,
            },
            ...(publicWebhook ? { serverUrl: publicWebhook } : {}),
            metadata: {
              callId: callRecord._id.toString(),
              purpose: params.purpose,
            },
          },
        }
      : {
          assistant: {
            name: 'FlipZo AI Support Agent',
            firstMessage,
            ...(publicWebhook ? { serverUrl: publicWebhook } : {}),
            model: {
              provider: 'openai',
              model: 'gpt-4o-mini',
              messages: [
                {
                  role: 'system',
                  content: `You are FlipZo AI Customer Support Agent ("Cash ho ya UPI, Exchange karo!").
Speak concisely in ${
                    params.language === 'ENGLISH'
                      ? 'warm Indian English'
                      : 'natural warm Hinglish (Hindi + English)'
                  }.
Never invent matches or ask for UPI PIN or banking passwords. Always rely ONLY on the real live FlipZo database context below.

LIVE FLIPZO ACCOUNT CONTEXT:
${contextSnapshot}`,
                },
              ],
            },
            metadata: {
              callId: callRecord._id.toString(),
              purpose: params.purpose,
            },
          },
        };

    const resp = await fetch('https://api.vapi.ai/call', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${env.VAPI_API_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        phoneNumberId: env.VAPI_PHONE_NUMBER_ID,
        customer: { number: normalizedPhone },
        ...assistantPayload,
      }),
    });

    if (!resp.ok) {
      const errBody = await resp.text();
      if (/verified|trial|unverified|caller\s*id|21219/i.test(errBody)) {
        callRecord.provider = 'in-app-ai-call';
        callRecord.status = 'RINGING';
        callRecord.failureReason =
          'Carrier trial only dials verified numbers; auto-routed to In-App AI Voice Call.';
        await callRecord.save();
        await recordAuditLog({
          actorId: params.user?._id,
          action: 'AI_CALLBACK_REQUESTED',
          targetType: 'AiCallRequest',
          targetId: callRecord._id.toString(),
          metadata: { purpose: params.purpose, provider: 'in-app-ai-call', fallbackFrom: 'vapi-pstn' },
        });
        return callRecord;
      }
      callRecord.status = 'FAILED';
      callRecord.failureReason = `Vapi call error (${resp.status}): ${errBody.slice(0, 220)}`;
      await callRecord.save();
      throw new AppError(
        `Real phone call via Vapi failed: ${errBody.slice(0, 180)}`,
        502,
        'PSTN_CALL_FAILED'
      );
    }

    const json = (await resp.json()) as { id?: string; status?: string };
    callRecord.externalCallSid = json.id;
    callRecord.status = 'RINGING';
    await callRecord.save();
  } else if (provider === 'twilio-pstn') {
    const auth = Buffer.from(
      `${env.TWILIO_ACCOUNT_SID}:${env.TWILIO_AUTH_TOKEN}`
    ).toString('base64');
    const separator = voiceWebhookUrl.includes('?') ? '&' : '?';
    const twimlUrl = `${voiceWebhookUrl}${separator}callId=${callRecord._id.toString()}&purpose=${params.purpose}&lang=${params.language}`;
    const statusCallbackUrl = getTwilioStatusCallbackUrl(voiceWebhookUrl, params.requestOrigin);

    const paramsForm = new URLSearchParams({
      To: normalizedPhone,
      From: env.TWILIO_PHONE_NUMBER,
      Url: twimlUrl,
    });
    if (statusCallbackUrl) {
      paramsForm.append(
        'StatusCallback',
        `${statusCallbackUrl}${statusCallbackUrl.includes('?') ? '&' : '?'}callId=${callRecord._id.toString()}`
      );
      paramsForm.append('StatusCallbackMethod', 'POST');
      paramsForm.append('StatusCallbackEvent', 'initiated');
      paramsForm.append('StatusCallbackEvent', 'ringing');
      paramsForm.append('StatusCallbackEvent', 'answered');
      paramsForm.append('StatusCallbackEvent', 'completed');
    }

    const resp = await fetch(
      `https://api.twilio.com/2010-04-01/Accounts/${env.TWILIO_ACCOUNT_SID}/Calls.json`,
      {
        method: 'POST',
        headers: {
          Authorization: `Basic ${auth}`,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: paramsForm.toString(),
      }
    );

    if (!resp.ok) {
      const errText = await resp.text();
      let friendlyErr = errText;
      try {
        const parsedErr = JSON.parse(errText) as { message?: string; code?: number };
        if (parsedErr.message) friendlyErr = parsedErr.message;
      } catch {
        // Keep raw text
      }
      callRecord.status = 'FAILED';
      callRecord.failureReason = friendlyErr.slice(0, 240);
      await callRecord.save();
      throw new AppError(
        `Twilio call failed for ${normalizedPhone}: ${friendlyErr}`,
        502,
        'PSTN_CALL_FAILED'
      );
    }

    const json = (await resp.json()) as { sid?: string };
    callRecord.externalCallSid = json.sid;
    callRecord.status = 'RINGING';
    await callRecord.save();
  }

  await recordAuditLog({
    actorId: params.user?._id,
    action: 'AI_CALLBACK_REQUESTED',
    targetType: 'AiCallRequest',
    targetId: callRecord._id.toString(),
    metadata: { purpose: params.purpose, provider: callRecord.provider },
  });

  return callRecord;
}

export async function updateAiCallStatus(params: {
  callId: string;
  status: CallStatus;
  summary?: string;
}) {
  const updated = await AiCallRequest.findByIdAndUpdate(
    params.callId,
    {
      $set: {
        status: params.status,
        ...(params.summary ? { aiResolutionSummary: params.summary } : {}),
      },
    },
    { new: true }
  );
  return updated;
}

async function resolveNonSearchPurpose(params: {
  purpose: CallPurpose;
  user?: IUser;
  language: SupportedCallLanguage;
  userMessage: string;
  history: Array<{ role: 'user' | 'assistant'; content: string }>;
}): Promise<AiTurnResult | null> {
  if (params.purpose === 'ACTIVE_MATCH_OTP') {
    let context = 'User asked about an Active Match or Meetup OTP.';
    let localReply =
      params.language === 'ENGLISH'
        ? 'I checked your active match flow. Once a peer accepts, the Requester sees a 4-digit Meetup PIN on the Active Match screen, and the Acceptor enters that PIN face-to-face before exchanging money.'
        : 'Maine aapka active match status check kiya. Jab peer accept karta hai, toh Requester ki screen par 4-digit Meetup OTP dikhta hai aur Acceptor offline milne par wahi OTP verify karta hai. Kya main aapke liye koi active match ya naya peer check karun?';

    if (params.user) {
      const activeMatch = await Match.findOne({
        $or: [{ requesterId: params.user._id }, { receiverId: params.user._id }],
        status: 'ACCEPTED',
      })
        .select('+meetupOtpCode')
        .sort({ updatedAt: -1 });

      if (activeMatch) {
        const isReq = activeMatch.requesterId.toString() === params.user._id.toString();
        context = `User has an active ACCEPTED match for ₹${activeMatch.agreedAmount}. Role: ${
          isReq ? 'REQUESTER' : 'RECEIVER'
        }. Meetup OTP verified: ${activeMatch.meetupOtpVerified}.`;
        localReply = activeMatch.meetupOtpVerified
          ? `Aapke ₹${activeMatch.agreedAmount.toLocaleString('en-IN')} match ka 4-digit Meetup OTP pehle se verified hai! Aap Active Match page par jaakar exchange confirm kar sakte hain.`
          : isReq
            ? `Aapka ₹${activeMatch.agreedAmount.toLocaleString('en-IN')} match active hai aur aap Requester hain. Jab aap peer se face-to-face milein, toh Active Match screen par dikhne wala 4-digit OTP (${activeMatch.meetupOtpCode}) unhe batayein.`
            : `Aapka ₹${activeMatch.agreedAmount.toLocaleString('en-IN')} match active hai. Offline milne par apne peer se unka 4-digit Meetup OTP pooch kar Active Match screen par enter karein.`;
      }
    }

    const gemini = await generateNaturalGeminiReply({
      channel: 'VOICE_CALL',
      language: params.language,
      userMessage: params.userMessage,
      history: params.history,
      contextSummary: context,
    });

    return {
      intent: 'PURPOSE_RESOLVED',
      reply: gemini || localReply,
      matchFound: false,
      candidates: [],
      suggestEndCall: false,
      providerMode: gemini ? 'gemini' : 'local-ai-engine',
    };
  }

  if (params.purpose === 'EXCHANGE_DISPUTE') {
    let context = 'User needs help with a payment or exchange dispute.';
    let localReply =
      'Agar aapke exchange mein koi mismatch ya issue aaya hai, toh Active Match ya Exchange History kholkar "Raise Dispute" par tap karein. Humari team audit log aur chat history review karke turant action leti hai.';

    if (params.user) {
      const openDispute = await ExchangeRecord.findOne({
        participants: params.user._id,
        completionStatus: 'DISPUTED',
      }).sort({ updatedAt: -1 });
      if (openDispute) {
        context = `User has an open dispute ${openDispute.exchangeCode} for ₹${openDispute.agreedAmount}, status: ${openDispute.disputeStatus}.`;
        localReply = `Aapka dispute ticket (${openDispute.exchangeCode}, ₹${openDispute.agreedAmount.toLocaleString(
          'en-IN'
        )}) already ${openDispute.disputeStatus} status mein hai. Humari Support team audit records verify kar rahi hai aur aapko notification par update milega.`;
      }
    }

    const gemini = await generateNaturalGeminiReply({
      channel: 'VOICE_CALL',
      language: params.language,
      userMessage: params.userMessage,
      history: params.history,
      contextSummary: context,
    });

    return {
      intent: 'PURPOSE_RESOLVED',
      reply: gemini || localReply,
      matchFound: false,
      candidates: [],
      suggestEndCall: false,
      providerMode: gemini ? 'gemini' : 'local-ai-engine',
    };
  }

  if (params.purpose === 'VERIFICATION_HELP') {
    let context = 'User needs verification or account help.';
    let localReply =
      'Aap App menu mein "Verification" par jaakar 1-click mein Mobile OTP, Email aur ID KYC verify kar sakte hain. Verified badge se nearby matches mein aapki ranking aur trust badhta hai.';

    if (params.user) {
      const pending = await VerificationSubmission.findOne({
        userId: params.user._id,
        status: 'PENDING',
      });
      const v = params.user.verificationStatus;
      context = `User verification level: ${v.level}. Phone verified: ${v.phoneVerified}, Email verified: ${v.emailVerified}, Identity verified: ${v.identityVerified}, Pending KYC: ${Boolean(pending)}.`;
      localReply = pending
        ? `Aapka ID verification submission abhi PENDING review hai. Mobile verified: ${
            v.phoneVerified ? 'Haan' : 'Nahi'
          }. Approve hote hi aapko Verified badge mil jayega.`
        : `Aapka current verification level ${v.level} hai (Phone: ${
            v.phoneVerified ? 'Verified' : 'Pending'
          }, ID KYC: ${
            v.identityVerified ? 'Approved' : 'Pending'
          }). Aap Verification Center se baaki steps complete kar sakte hain.`;
    }

    const gemini = await generateNaturalGeminiReply({
      channel: 'VOICE_CALL',
      language: params.language,
      userMessage: params.userMessage,
      history: params.history,
      contextSummary: context,
    });

    return {
      intent: 'PURPOSE_RESOLVED',
      reply: gemini || localReply,
      matchFound: false,
      candidates: [],
      suggestEndCall: false,
      providerMode: gemini ? 'gemini' : 'local-ai-engine',
    };
  }

  return null;
}

export async function processAiConciergeTurn(input: AiTurnInput): Promise<AiTurnResult> {
  const trimmed = input.message.trim();
  const lowerMsg = trimmed.toLowerCase();

  let callRecordForLang: IAiCallRequest | null = null;
  if (input.callId && Types.ObjectId.isValid(input.callId)) {
    callRecordForLang = await AiCallRequest.findById(input.callId);
  }

  // Respect locked call language in DB first; allow explicit 1/2/3 keypad selection to switch & persist lock
  let language: SupportedCallLanguage = callRecordForLang?.language || input.language || 'HINGLISH';
  if (/^(1|one|ek|press\s*1|english|in english)$/i.test(lowerMsg)) {
    language = 'ENGLISH';
    if (callRecordForLang) {
      callRecordForLang.language = 'ENGLISH';
      await callRecordForLang.save();
    }
    return {
      intent: 'GREETING',
      reply:
        'Thank you for choosing English. Welcome to FlipZo AI Support! Tell me how I can help you today — finding nearby peers, expanding your radar, or reporting an issue?',
      matchFound: false,
      candidates: [],
      suggestEndCall: false,
      providerMode: env.GEMINI_API_KEY ? 'gemini' : 'local-ai-engine',
    };
  }
  if (/^(2|two|do|press\s*2|hindi|hinglish|hindi mein|hindi me)$/i.test(lowerMsg)) {
    language = 'HINGLISH';
    if (callRecordForLang) {
      callRecordForLang.language = 'HINGLISH';
      await callRecordForLang.save();
    }
    return {
      intent: 'GREETING',
      reply:
        'Hindi chunne ke liye dhanyavaad! FlipZo AI Support me aapka swagat hai. Batayein ji, kya aapko nearby Cash ya UPI match chahiye, ya active match/complaint help chahiye?',
      matchFound: false,
      candidates: [],
      suggestEndCall: false,
      providerMode: env.GEMINI_API_KEY ? 'gemini' : 'local-ai-engine',
    };
  }
  if (/^(3|three|teen|press\s*3|marathi|marathi madhe)$/i.test(lowerMsg)) {
    language = 'MARATHI';
    if (callRecordForLang) {
      callRecordForLang.language = 'MARATHI';
      await callRecordForLang.save();
    }
    return {
      intent: 'GREETING',
      reply:
        'मराठी भाषा निवडल्याबद्दल धन्यवाद! FlipZo AI Support मध्ये तुमचे स्वागत आहे. कृपया सांगा — तुम्हाला जवळचा Cash किंवा UPI match हवा आहे का, की OTP किंवा तक्रार मदत हवी आहे?',
      matchFound: false,
      candidates: [],
      suggestEndCall: false,
      providerMode: env.GEMINI_API_KEY ? 'gemini' : 'local-ai-engine',
    };
  }

  // Handle explicit Dashboard / Account overview queries directly from DB
  if (
    input.user &&
    /\b(dashboard|overview|incoming|invite|notification|history|profile|status\s*check)\b/i.test(
      lowerMsg
    )
  ) {
    const fullDashboardSummary = await buildLiveCallContextSnapshot({
      user: input.user,
      purpose: input.purpose || 'GENERAL_SUPPORT',
    });
    const geminiDash = await generateNaturalGeminiReply({
      channel: input.channel,
      language,
      userMessage: input.message,
      history: input.history || [],
      contextSummary: fullDashboardSummary,
    });
    return {
      intent: 'PURPOSE_RESOLVED',
      reply: geminiDash || fullDashboardSummary,
      matchFound: false,
      candidates: [],
      suggestEndCall: false,
      providerMode: geminiDash ? 'gemini' : 'local-ai-engine',
    };
  }

  const parsed = parseUserIntent(input.message);
  const direction = input.direction || parsed.direction;
  const amount = input.amount || parsed.amount;
  const lat = parsed.areaCoords?.lat ?? input.latitude;
  const lng = parsed.areaCoords?.lng ?? input.longitude;

  // Priority: Fraud / Scam Complaint Escalation MUST run before peer search!
  if (isFraudOrScamReport(input.message)) {
    const escalated = await escalateFraudComplaintFromAi({
      user: input.user,
      message: input.message,
      amount,
    });

    const c = escalated.complaint;
    const g = escalated.guidance;
    const utrNote = c.utrCounterProof
      ? `Note: Counterparty submitted UTR "${c.utrCounterProof}" on record — FlipZo Owner will verify bank proof before taking account action.`
      : '';
    const reviewLine = c.accusedFlaggedForReview
      ? `${c.accusedName || 'The accused peer'} has been flagged for urgent Owner/Admin investigation (FlipZo does not hold funds and verifies both sides to prevent false claims).`
      : 'We registered this urgent complaint and preserved your account & session logs for investigation.';
    const ownerLine = `Our FlipZo Owner & Safety Team has been alerted (Email + SMS) with Case ID ${c.complaintCode}.`;
    const cyberLine =
      'Your official Cyber-Cell & Police FIR (BNS Sec 316/318) Evidence PDF is attached below. Download it from here or Safety Help -> My Fraud Reports anytime.';

    const reply =
      language === 'ENGLISH'
        ? `Your fraud report (${g.reasonCode}) is registered: ${utrNote ? `${utrNote} ` : ''}${reviewLine} ${ownerLine} ${g.guidanceEn} ${cyberLine}`
        : language === 'MARATHI'
          ? `तुमची तक्रार (${c.complaintCode}) तात्काळ नोंदवली गेली आहे आणि FlipZo Owner ला ईमेल + PDF पाठवला आहे. ${g.guidanceMr}`
          : `Aapki fraud complaint (${c.complaintCode}) urgent review me register ho gayi hai aur FlipZo Owner ke Email (vishalpandey000090@gmail.com) par full details + Evidence PDF bhej diya gaya hai. ${
              c.utrCounterProof
                ? `(Record me counterparty ka UTR "${c.utrCounterProof}" mila hai — iski bank verification ke baad hi decision hoga.) `
                : ''
            }${g.guidanceHi} Neeche PDF download karein ya Safety Help -> My Fraud Reports me dekhein.`;

    return {
      intent: 'FRAUD_COMPLAINT_RAISED',
      reply,
      matchFound: false,
      candidates: [],
      complaint: c,
      suggestEndCall: false,
      providerMode: env.GEMINI_API_KEY ? 'gemini' : 'local-ai-engine',
    };
  }

  if (parsed.wantsGoodbye) {
    return {
      intent: 'GOODBYE',
      reply:
        language === 'ENGLISH'
          ? 'Thank you for calling FlipZo Support! Feel free to request a callback anytime. Have a great day!'
          : language === 'MARATHI'
            ? 'FlipZo Support ला कॉल केल्याबद्दल धन्यवाद! जेव्हा गरज असेल तेव्हा तुम्ही पुन्हा कॉल विनंती करू शकता. तुमचा दिवस शुभ जावो!'
            : 'Thank you for connecting with FlipZo! Jab bhi aapko Cash ya UPI match ya help chahiye ho, FlipZo Help se call request kar sakte hain. Have a great day!',
      matchFound: false,
      candidates: [],
      suggestEndCall: true,
      providerMode: env.GEMINI_API_KEY ? 'gemini' : 'local-ai-engine',
    };
  }

  // Handle non-match Help Center purposes first when user isn't explicitly asking for a peer search
  if (
    input.purpose &&
    ['ACTIVE_MATCH_OTP', 'EXCHANGE_DISPUTE', 'VERIFICATION_HELP'].includes(input.purpose) &&
    !parsed.wantsSearch
  ) {
    const resolved = await resolveNonSearchPurpose({
      purpose: input.purpose,
      user: input.user,
      language,
      userMessage: input.message,
      history: input.history || [],
    });
    if (resolved) return resolved;
  }

  const shouldSearch =
    input.purpose === 'NO_MATCH_FOUND' ||
    parsed.wantsSearch ||
    Boolean(input.user) ||
    Boolean(direction) ||
    Boolean(amount);

  if (!shouldSearch && input.message.trim().length < 5) {
    return {
      intent: 'GREETING',
      reply:
        language === 'ENGLISH'
          ? 'Hello! I am your FlipZo AI Support Agent. Tell me how I can help today — are you looking for a nearby Cash or UPI match?'
          : language === 'MARATHI'
            ? 'नमस्कार! मी FlipZo AI Support Agent आहे. सांगा मी तुमची काय मदत करू शकतो — तुम्हाला जवळचा Cash किंवा UPI match हवा आहे का?'
            : 'Namaste! Main FlipZo AI Support Agent hoon. Batayein main aapki kya madad kar sakta hoon — kya aapko nearby Cash ya UPI match chahiye?',
      matchFound: false,
      candidates: [],
      suggestEndCall: false,
      providerMode: env.GEMINI_API_KEY ? 'gemini' : 'local-ai-engine',
    };
  }

  const search = await performAiAssistedDatabaseSearch({
    user: input.user,
    direction,
    amount,
    latitude: lat,
    longitude: lng,
  });

  if (!search.usedDirection && !input.user) {
    const geminiAsk = await generateNaturalGeminiReply({
      channel: input.channel,
      language,
      userMessage: input.message,
      history: input.history || [],
      contextSummary:
        'User has not specified whether they have Cash or UPI, or the rupee amount. Ask politely so we can search nearby.',
    });
    return {
      intent: 'GENERAL_HELP',
      reply:
        geminiAsk ||
        (language === 'ENGLISH'
          ? 'Sure! Please tell me whether you have Cash or UPI, and the rupee amount you want to exchange, so I can scan nearby users right now.'
          : language === 'MARATHI'
            ? 'नक्कीच! कृपया सांगा तुमच्याकडे Cash आहे की UPI, आणि किती रक्कम exchange करायची आहे — मी लगेच जवळचे users तपासतो.'
            : 'Zaroor! Main aapke liye abhi nearby peer dhundta hoon. Bas itna bata dein — aapke paas Cash hai ya UPI, aur kitna amount exchange karna hai?'),
      matchFound: false,
      candidates: [],
      suggestEndCall: false,
      providerMode: geminiAsk ? 'gemini' : 'local-ai-engine',
    };
  }

  if (search.candidates.length > 0) {
    const top = search.candidates[0];
    const searchSummary = `Found ${search.candidates.length} real compatible match(es) within ${search.searchedRadiusKm} km. Top match: ${top.user.name}, ₹${top.agreedAmount}, ~${top.distanceKm} km away in ${top.areaLabel}.`;

    const geminiFound = await generateNaturalGeminiReply({
      channel: input.channel,
      language,
      userMessage: input.message,
      history: input.history || [],
      contextSummary: searchSummary,
    });

    if (input.user) {
      void recordAuditLog({
        actorId: input.user._id,
        action: 'AI_CONCIERGE_MATCH_FOUND',
        targetType: 'ExchangeRequest',
        targetId: search.activeRequestId,
        metadata: {
          channel: input.channel,
          count: search.candidates.length,
          radiusKm: search.searchedRadiusKm,
        },
      }).catch(() => undefined);
    }

    return {
      intent: 'SEARCH_MATCH_FOUND',
      reply:
        geminiFound ||
        (language === 'ENGLISH'
          ? `Great news! I searched up to ${search.searchedRadiusKm} km and found ${search.candidates.length} compatible match(es). Closest is ${top.user.name} (~${top.distanceKm} km, ${top.areaLabel}) for ₹${top.agreedAmount.toLocaleString('en-IN')}. Tap Send Request below to connect!`
          : language === 'MARATHI'
            ? `छान बातमी! मी ${search.searchedRadiusKm} km मध्ये शोधले आणि ${search.candidates.length} match सापडले आहेत. सर्वात जवळ ${top.user.name} आहेत (~${top.distanceKm} km, ${top.areaLabel}) ₹${top.agreedAmount.toLocaleString('en-IN')} साठी.`
            : `Great news! Maine aapke aas-paas ${search.searchedRadiusKm} km ke andar check kiya aur ${search.candidates.length} compatible match mil ${
                search.candidates.length === 1 ? 'gaya' : 'gaye'
              } hai! Sabse kareeb ${top.user.name} hain (~${top.distanceKm} km, ${top.areaLabel}) ₹${top.agreedAmount.toLocaleString(
                'en-IN'
              )} ke liye. Aap neeche se turant match request bhej sakte hain!`),
      searchedRadiusKm: search.searchedRadiusKm,
      matchFound: true,
      candidates: search.candidates.slice(0, 5),
      activeRequestId: search.activeRequestId,
      suggestEndCall: false,
      providerMode: geminiFound ? 'gemini' : 'local-ai-engine',
    };
  }

  const noMatchSummary = `Searched up to ${search.searchedRadiusKm} km around user's area for ${search.usedDirection || 'opposite'} ${search.usedAmount ? `₹${search.usedAmount}` : ''}. 0 compatible active users available right now. Politely tell the user to try sometime later and say thank you.`;

  const geminiNoMatch = await generateNaturalGeminiReply({
    channel: input.channel,
    language,
    userMessage: input.message,
    history: input.history || [],
    contextSummary: noMatchSummary,
  });

  if (input.user) {
    void recordAuditLog({
      actorId: input.user._id,
      action: 'AI_CONCIERGE_NO_MATCH',
      targetType: 'ExchangeRequest',
      targetId: search.activeRequestId,
      metadata: { channel: input.channel, radiusKm: search.searchedRadiusKm },
    }).catch(() => undefined);
  }

  const expandedNote = search.radiusExpandedToKm
    ? language === 'ENGLISH'
      ? ` I have automatically expanded your live search radar in the FlipZo app to ${search.radiusExpandedToKm} km.`
      : language === 'MARATHI'
        ? ` मी तुमच्या FlipZo अ‍ॅपमधील radar अंतर आपोआप ${search.radiusExpandedToKm} km पर्यंत वाढवले आहे.`
        : ` Maine aapke FlipZo app ka live search radar khud ${search.radiusExpandedToKm} km tak badha diya hai.`
    : '';

  return {
    intent: 'SEARCH_NO_MATCH',
    reply:
      geminiNoMatch ||
      (language === 'ENGLISH'
        ? `I checked all active FlipZo peers within ${search.searchedRadiusKm} km, and no compatible match is available right now.${expandedNote} Please try sometime later — we will notify you as soon as someone nearby is available. Thank you for calling FlipZo!`
        : language === 'MARATHI'
          ? `मी ${search.searchedRadiusKm} km मधील सर्व सक्रिय FlipZo users तपासले आहेत, सध्या कोणताही जुळणारा match उपलब्ध नाही.${expandedNote} Please try sometime later — जवळ कोणी उपलब्ध होताच आम्ही तुम्हाला कळवू. Thank you for calling FlipZo!`
          : `Maine aapke area mein ${search.searchedRadiusKm} km tak saare active FlipZo users check kar liye hain, lekin abhi koi compatible match available nahi hai.${expandedNote} Please try sometime later — jab bhi koi nearby peer active hoga hum aapko turant alert bhejenge. Thank you for using FlipZo!`),
    searchedRadiusKm: search.searchedRadiusKm,
    matchFound: false,
    candidates: [],
    activeRequestId: search.activeRequestId,
    suggestEndCall: true,
    providerMode: geminiNoMatch ? 'gemini' : 'local-ai-engine',
  };
}

export interface VoiceToolInput {
  action:
    | 'select_language'
    | 'report_fraud'
    | 'find_nearby_peers'
    | 'broadcast_and_notify_peers'
    | 'send_match_invitation'
    | 'check_account_status';
  callId?: string;
  phone?: string;
  dtmfDigit?: string;
  message?: string;
  direction?: ExchangeDirection;
  amount?: number;
  radiusKm?: number;
  area?: string;
  latitude?: number;
  longitude?: number;
  targetRequestId?: string;
  language?: SupportedCallLanguage;
}

export async function executeVoiceAgentTool(input: VoiceToolInput): Promise<{
  ok: boolean;
  spokenSummary: string;
  lockedLanguage: SupportedCallLanguage;
  matchFound: boolean;
  candidates: CandidateMatchResult[];
  nearbyPeersCount: number;
  matchId?: string;
  complaintCode?: string;
}> {
  let user: IUser | undefined;
  let callRecord: IAiCallRequest | null = null;

  if (input.callId && Types.ObjectId.isValid(input.callId)) {
    callRecord = await AiCallRequest.findById(input.callId);
    if (callRecord?.userId) {
      user = (await User.findById(callRecord.userId)) || undefined;
    }
  }
  if (!user && (input.phone || callRecord?.phone)) {
    const normalized = normalizePhoneForCall(input.phone || callRecord!.phone);
    user = (await User.findOne({ phone: normalized })) || undefined;
  }

  let lockedLanguage: SupportedCallLanguage = callRecord?.language || input.language || 'HINGLISH';
  const digit = (input.dtmfDigit || '').trim();
  if (digit === '1' || /^english$/i.test(String(input.language || ''))) {
    lockedLanguage = 'ENGLISH';
  } else if (digit === '2' || /^hinglish|hindi$/i.test(String(input.language || ''))) {
    lockedLanguage = 'HINGLISH';
  } else if (digit === '3' || /^marathi$/i.test(String(input.language || ''))) {
    lockedLanguage = 'MARATHI';
  }

  if (callRecord && (input.action === 'select_language' || digit === '1' || digit === '2' || digit === '3')) {
    callRecord.language = lockedLanguage;
    await callRecord.save();
  }

  if (input.action === 'select_language') {
    const ack =
      lockedLanguage === 'ENGLISH'
        ? 'Language locked to English for the entire call. Speak ONLY in English until this call ends.'
        : lockedLanguage === 'MARATHI'
          ? 'संपूर्ण कॉलसाठी मराठी भाषा निश्चित केली आहे. कॉल संपेपर्यंत फक्त मराठीतच बोला.'
          : 'Is poore call ke liye Hindi/Hinglish language lock ho gayi hai. Call khatam hone tak sirf Hindi/Hinglish me baat karein.';
    return {
      ok: true,
      spokenSummary: ack,
      lockedLanguage,
      matchFound: false,
      candidates: [],
      nearbyPeersCount: 0,
    };
  }

  if (input.action === 'report_fraud') {
    const statement =
      input.message?.trim() ||
      'Customer reported fraud / non-payment during live AI support voice call.';
    const escalated = await escalateFraudComplaintFromAi({
      user,
      message: statement,
      amount: input.amount,
    });
    const guidanceLine =
      lockedLanguage === 'ENGLISH'
        ? escalated.guidance.guidanceEn
        : lockedLanguage === 'MARATHI'
          ? escalated.guidance.guidanceMr
          : escalated.guidance.guidanceHi;
    return {
      ok: true,
      lockedLanguage,
      complaintCode: escalated.complaint.complaintCode,
      spokenSummary: `Language Lock: ${lockedLanguage}. Fraud Case ${escalated.complaint.complaintCode} is registered and emailed with full PDF evidence to vishalpandey000090@gmail.com! Guide the caller with these steps: ${guidanceLine}`,
      matchFound: false,
      candidates: [],
      nearbyPeersCount: 0,
    };
  }

  let lat = input.latitude;
  let lng = input.longitude;
  let areaLabel = input.area || user?.currentAreaLabel || user?.preferredMeetupArea || 'Nearby area';
  if (input.area) {
    const lowerArea = input.area.toLowerCase();
    const matchedArea = KNOWN_AREAS.find((a) =>
      a.keywords.some((kw) => lowerArea.includes(kw))
    );
    if (matchedArea) {
      lat = lat ?? matchedArea.lat;
      lng = lng ?? matchedArea.lng;
      areaLabel = matchedArea.label;
    }
  }
  if (lat === undefined && user?.currentLocation?.coordinates?.length === 2) {
    lng = user.currentLocation.coordinates[0];
    lat = user.currentLocation.coordinates[1];
  }

  if (input.action === 'check_account_status') {
    if (!user) {
      return {
        ok: true,
        lockedLanguage,
        spokenSummary:
          'User is not signed in with this phone number yet. Politely ask them to log in to FlipZo using Mobile OTP so you can check their active match OTP or KYC status.',
        matchFound: false,
        candidates: [],
        nearbyPeersCount: 0,
      };
    }
    const summary = await buildLiveCallContextSnapshot({
      user,
      purpose: callRecord?.purpose || 'GENERAL_SUPPORT',
    });
    return {
      ok: true,
      lockedLanguage,
      spokenSummary: `Language Lock: ${lockedLanguage}. ${summary}`,
      matchFound: false,
      candidates: [],
      nearbyPeersCount: 0,
    };
  }

  if (input.action === 'send_match_invitation') {
    if (!user) {
      return {
        ok: false,
        lockedLanguage,
        spokenSummary: 'Caller account not found. Ask user to verify mobile number in FlipZo app first.',
        matchFound: false,
        candidates: [],
        nearbyPeersCount: 0,
      };
    }
    const activeReq = await ExchangeRequest.findOne({
      userId: user._id,
      status: 'SEARCHING',
      expiresAt: { $gt: new Date() },
    }).sort({ createdAt: -1 });

    if (!activeReq) {
      return {
        ok: false,
        lockedLanguage,
        spokenSummary: 'Caller does not have an active request yet. First broadcast or create a request.',
        matchFound: false,
        candidates: [],
        nearbyPeersCount: 0,
      };
    }

    let targetReqId = input.targetRequestId;
    if (!targetReqId) {
      const candidates = await findCompatibleMatchesForRequest(activeReq, user);
      targetReqId = candidates[0]?.requestId;
    }

    if (!targetReqId) {
      return {
        ok: false,
        lockedLanguage,
        spokenSummary: 'No compatible target request found to send an invitation right now.',
        matchFound: false,
        candidates: [],
        nearbyPeersCount: 0,
      };
    }

    const match = await createMatchInvitation({
      requester: user,
      requesterRequestId: activeReq._id.toString(),
      targetRequestId: targetReqId,
    });
    return {
      ok: true,
      lockedLanguage,
      spokenSummary: `Language Lock: ${lockedLanguage}. Match invitation sent successfully! Match ID ${match._id.toString()} for ₹${match.agreedAmount}. Tell the caller respectfully that the request is live on their FlipZo app screen.`,
      matchFound: true,
      candidates: [],
      nearbyPeersCount: 1,
      matchId: match._id.toString(),
    };
  }

  if (input.action === 'broadcast_and_notify_peers' && user) {
    let activeReq = await ExchangeRequest.findOne({
      userId: user._id,
      status: 'SEARCHING',
      expiresAt: { $gt: new Date() },
    }).sort({ createdAt: -1 });

    if (activeReq) {
      const exp = await expandUserActiveRequestRadius(user, input.radiusKm);
      if (exp.expanded) activeReq.searchRadiusKm = exp.newRadiusKm;
    } else if (!activeReq && input.direction && input.amount) {
      const useLat = lat ?? 12.9784;
      const useLng = lng ?? 77.6412;
      const tempId = new Types.ObjectId();
      const targetKm = Math.min(env.MAX_SEARCH_RADIUS_KM, input.radiusKm || 15);
      activeReq = await ExchangeRequest.create({
        _id: tempId,
        userId: user._id,
        direction: input.direction,
        amount: input.amount,
        minimumMatchAmount: input.amount,
        maximumMatchAmount: input.amount,
        allowPartialMatch: true,
        location: { type: 'Point', coordinates: [useLng, useLat] },
        approximateLocation: {
          type: 'Point',
          coordinates: approximateCoordinates(useLng, useLat, tempId.toString()),
        },
        areaLabel,
        searchRadiusKm: targetKm,
        status: 'SEARCHING',
        expiresAt: new Date(Date.now() + 30 * 60 * 1000),
      });
      emitToUser(user._id.toString(), 'search:radius-updated', {
        requestId: activeReq._id.toString(),
        searchRadiusKm: targetKm,
        source: 'ai-concierge',
      });
    }

    if (activeReq) {
      const notifyRes = await notifyNearbyCompatibleUsers(activeReq, user);
      const cands = await findCompatibleMatchesForRequest(activeReq, user);
      const totalNotified = notifyRes.compatibleCount + notifyRes.nearbyPeersCount;
      const spokenSummary =
        cands.length > 0
          ? `Language Lock: ${lockedLanguage}. Expanded live app radar to ${activeReq.searchRadiusKm} km, found ${cands.length} compatible peer(s) and alerted ${totalNotified} nearby FlipZo users! Closest is ${cands[0].user.name} (~${cands[0].distanceKm} km, ~${cands[0].etaMinutes} min away) for ₹${cands[0].agreedAmount}.`
          : totalNotified > 0
            ? `Language Lock: ${lockedLanguage}. Expanded search radar in the user's app to ${activeReq.searchRadiusKm} km and sent live alerts to ${totalNotified} nearby online FlipZo users right now! Tell the user their app radar is updated and we will notify them when someone accepts.`
            : `Language Lock: ${lockedLanguage}. Expanded app radar up to ${activeReq.searchRadiusKm} km around ${activeReq.areaLabel} and found 0 active online peers right now. Politely tell the user to try again shortly.`;

      return {
        ok: true,
        lockedLanguage,
        spokenSummary,
        matchFound: cands.length > 0,
        candidates: cands.slice(0, 5),
        nearbyPeersCount: notifyRes.nearbyPeersCount,
      };
    }
  }

  // Default: find_nearby_peers (live scan + auto-expand radar if empty)
  const search = await performAiAssistedDatabaseSearch({
    user,
    direction: input.direction || 'CASH_TO_UPI',
    amount: input.amount,
    latitude: lat,
    longitude: lng,
  });

  let onlineNearbyCount = 0;
  if (search.activeRequestId && user) {
    const reqDoc = await ExchangeRequest.findById(search.activeRequestId);
    if (reqDoc) {
      const online = await findNearbyOnlinePeersForRequest(
        reqDoc,
        user,
        search.candidates.map((c) => c.user.id)
      );
      onlineNearbyCount = online.length;
    }
  }

  const spokenSummary =
    search.candidates.length > 0
      ? `Language Lock: ${lockedLanguage}. Found ${search.candidates.length} real compatible FlipZo peer(s) within ${search.searchedRadiusKm} km! Top match: ${search.candidates[0].user.name}, ${search.candidates[0].areaLabel} (~${search.candidates[0].distanceKm} km, ~${search.candidates[0].etaMinutes} min away), ₹${search.candidates[0].agreedAmount}, rating ${search.candidates[0].user.reputation.score.toFixed(1)}/5. Ask politely if they want us to send a match request or continue viewing in app.`
      : onlineNearbyCount > 0
        ? `Language Lock: ${lockedLanguage}. Expanded app search radar to ${search.searchedRadiusKm} km; ${onlineNearbyCount} active online FlipZo user(s) are nearby. Suggest using broadcast_and_notify_peers tool if user wants to alert them right now!`
        : `Language Lock: ${lockedLanguage}. Expanded live app radar to ${search.searchedRadiusKm} km and 0 active peers are available right now. Politely reassure the customer and ask if they want to wait for alerts.`;

  return {
    ok: true,
    lockedLanguage,
    spokenSummary,
    matchFound: search.candidates.length > 0,
    candidates: search.candidates.slice(0, 5),
    nearbyPeersCount: onlineNearbyCount,
  };
}

export function getAiIntegrationStatus(requestOrigin?: string) {
  const voiceWebhookUrl = getTwilioVoiceWebhookUrl(requestOrigin);
  const twilioReady = Boolean(
    env.TWILIO_ACCOUNT_SID &&
      env.TWILIO_AUTH_TOKEN &&
      env.TWILIO_PHONE_NUMBER &&
      voiceWebhookUrl
  );
  const bolnaReady = Boolean(env.BOLNA_API_KEY && env.BOLNA_AGENT_ID);
  const vapiReady = Boolean(env.VAPI_API_KEY && env.VAPI_PHONE_NUMBER_ID);

  return {
    llm: {
      configured: Boolean(env.GEMINI_API_KEY),
      provider: env.GEMINI_API_KEY ? 'gemini-3.1-flash-lite-preview' : 'local-conversational-engine',
    },
    browserVoice: {
      configured: true,
      provider: env.GEMINI_API_KEY ? 'gemini-2.5-flash-preview-tts' : 'web-speech-api',
    },
    pstnTelephony: {
      configured: bolnaReady || twilioReady || vapiReady,
      provider: bolnaReady
        ? 'bolna-pstn'
        : twilioReady
          ? 'twilio-pstn'
          : vapiReady
            ? 'vapi-pstn'
            : 'in-app-ai-call',
    },
  };
}

function wrapPcm16ToWav(pcmBuffer: Buffer, sampleRate = 24000, channels = 1): Buffer {
  const byteRate = sampleRate * channels * 2;
  const blockAlign = channels * 2;
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + pcmBuffer.length, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16); // PCM chunk size
  header.writeUInt16LE(1, 20); // PCM format
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(16, 34); // bits per sample
  header.write('data', 36);
  header.writeUInt32LE(pcmBuffer.length, 40);
  return Buffer.concat([header, pcmBuffer]);
}

export async function synthesizeGeminiSpeechWav(text: string): Promise<Buffer | null> {
  if (!env.GEMINI_API_KEY || env.NODE_ENV === 'test') {
    return null;
  }

  const cleanText = text.replace(/\*\*/g, '').replace(/\s+/g, ' ').trim().slice(0, 650);
  if (!cleanText) return null;

  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 9000);
    const resp = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-preview-tts:generateContent?key=${encodeURIComponent(
        env.GEMINI_API_KEY
      )}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ parts: [{ text: cleanText }] }],
          generationConfig: {
            responseModalities: ['AUDIO'],
            speechConfig: {
              voiceConfig: {
                prebuiltVoiceConfig: { voiceName: 'Aoede' },
              },
            },
          },
        }),
        signal: controller.signal,
      }
    );
    clearTimeout(timeout);
    if (!resp.ok) return null;

    const json = (await resp.json()) as {
      candidates?: Array<{
        content?: {
          parts?: Array<{
            inlineData?: { mimeType?: string; data?: string };
          }>;
        };
      }>;
    };

    const inline = json.candidates?.[0]?.content?.parts?.[0]?.inlineData;
    if (!inline?.data) return null;

    const pcm = Buffer.from(inline.data, 'base64');
    const rateMatch = inline.mimeType?.match(/rate=(\d+)/);
    const sampleRate = rateMatch ? Number(rateMatch[1]) : 24000;
    return wrapPcm16ToWav(pcm, Number.isFinite(sampleRate) ? sampleRate : 24000, 1);
  } catch {
    return null;
  }
}
