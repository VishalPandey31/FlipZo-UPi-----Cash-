import { Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { Types } from 'mongoose';
import { z } from 'zod';
import { env } from '../config/env.js';
import { AccessTokenPayload } from '../middleware/auth.js';
import { AiCallRequest } from '../models/AiCallRequest.js';
import { FraudComplaint } from '../models/FraudComplaint.js';
import { IUser, User } from '../models/User.js';
import {
  buildEnrichedCyberComplaintPdfBuffer,
  escalateFraudComplaintFromAi,
  signComplaintPdfToken,
  verifyComplaintPdfToken,
} from '../services/fraudComplaintService.js';
import {
  executeVoiceAgentTool,
  getAiIntegrationStatus,
  processAiConciergeTurn,
  requestAiCallback,
  resolvePublicHttpsOrigin,
  SupportedCallLanguage,
  synthesizeGeminiSpeechWav,
  updateAiCallStatus,
  VoiceToolInput,
} from '../services/aiConciergeService.js';
import { AppError } from '../utils/AppError.js';

const purposeEnum = z.enum([
  'NO_MATCH_FOUND',
  'ACTIVE_MATCH_OTP',
  'EXCHANGE_DISPUTE',
  'VERIFICATION_HELP',
  'GENERAL_SUPPORT',
]);

export const aiTurnSchema = z.object({
  channel: z.enum(['VOICE_CALL', 'CHAT']).default('CHAT'),
  purpose: purposeEnum.optional(),
  language: z.enum(['HINGLISH', 'ENGLISH', 'MARATHI']).default('HINGLISH'),
  message: z.string().trim().min(1).max(600),
  history: z
    .array(
      z.object({
        role: z.enum(['user', 'assistant']),
        content: z.string().max(600),
      })
    )
    .max(12)
    .optional(),
  latitude: z.coerce.number().min(-90).max(90).optional(),
  longitude: z.coerce.number().min(-180).max(180).optional(),
  direction: z.enum(['CASH_TO_UPI', 'UPI_TO_CASH']).optional(),
  amount: z.coerce.number().positive().max(50000).optional(),
});

export const callbackRequestSchema = z.object({
  phone: z
    .string()
    .trim()
    .regex(/^[+]?[0-9]{10,15}$/, 'Enter a valid 10-digit mobile number'),
  purpose: purposeEnum,
  language: z.enum(['HINGLISH', 'ENGLISH', 'MARATHI']).default('HINGLISH'),
  notes: z.string().trim().max(400).optional(),
});

export const updateCallStatusSchema = z.object({
  status: z.enum(['CONNECTED', 'COMPLETED', 'FAILED']),
  summary: z.string().trim().max(1000).optional(),
});

async function resolveOptionalUser(req: Request): Promise<IUser | undefined> {
  if (req.user) return req.user;
  const authHeader = req.headers.authorization;
  const bearer = authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() : null;
  if (!bearer) return undefined;
  try {
    const decoded = jwt.verify(bearer, env.JWT_ACCESS_SECRET) as AccessTokenPayload;
    if (decoded.type === 'access' && decoded.sub) {
      const user = await User.findById(decoded.sub);
      if (user && user.accountStatus === 'ACTIVE') return user;
    }
  } catch {
    return undefined;
  }
  return undefined;
}

function getRequestOrigin(req: Request): string {
  const protoHeader = (req.headers['x-forwarded-proto'] as string | undefined) || req.protocol || 'http';
  const proto = protoHeader.split(',')[0].trim();
  const host = (req.headers['x-forwarded-host'] as string | undefined) || req.get('host') || '';
  if (!host) return '';
  return `${proto}://${host.split(',')[0].trim()}`;
}

export async function handleAiConciergeTurn(req: Request, res: Response): Promise<void> {
  const body = req.body as z.infer<typeof aiTurnSchema>;
  const user = await resolveOptionalUser(req);

  const result = await processAiConciergeTurn({
    user,
    channel: body.channel,
    purpose: body.purpose,
    language: body.language,
    message: body.message,
    history: body.history,
    latitude: body.latitude,
    longitude: body.longitude,
    direction: body.direction,
    amount: body.amount,
  });

  res.json({
    success: true,
    data: {
      ...result,
      capabilities: getAiIntegrationStatus(getRequestOrigin(req)),
    },
  });
}

export async function createCallbackRequest(req: Request, res: Response): Promise<void> {
  const body = req.body as z.infer<typeof callbackRequestSchema>;
  const user = await resolveOptionalUser(req);

  const callRecord = await requestAiCallback({
    user,
    phone: body.phone,
    purpose: body.purpose,
    language: body.language,
    notes: body.notes,
    requestOrigin: getRequestOrigin(req),
  });

  const isRealPhone =
    callRecord.provider === 'bolna-pstn' ||
    callRecord.provider === 'twilio-pstn' ||
    callRecord.provider === 'vapi-pstn';

  const routedFromTrial = !isRealPhone && Boolean(callRecord.failureReason);

  res.status(201).json({
    success: true,
    data: {
      callRequest: {
        id: callRecord._id.toString(),
        phone: callRecord.phone,
        purpose: callRecord.purpose,
        language: callRecord.language,
        provider: callRecord.provider,
        externalCallSid: callRecord.externalCallSid,
        status: callRecord.status,
        fallbackFromPstn: routedFromTrial,
        createdAt: callRecord.createdAt,
      },
      message: isRealPhone
        ? `FlipZo AI Support is dialing your physical phone (${callRecord.phone}) now! Answer on your mobile.`
        : routedFromTrial
          ? `Unverified trial number detected — connecting Instant In-App AI Voice Call for ${callRecord.phone} (Bluetooth / Earpiece / Speaker ready).`
          : `Call request raised for ${callRecord.phone}. Answer inside the app to talk live with FlipZo AI Support.`,
    },
  });
}

export async function getCallById(req: Request, res: Response): Promise<void> {
  const callId = String(req.params.callId);
  if (!Types.ObjectId.isValid(callId)) {
    throw new AppError('Invalid call ID.', 400, 'INVALID_ID');
  }
  const callRecord = await AiCallRequest.findById(callId);
  if (!callRecord) {
    throw new AppError('Call request not found.', 404, 'NOT_FOUND');
  }

  // Live sync with Bolna execution status when polling from local dev or before webhook fires
  if (
    callRecord.provider === 'bolna-pstn' &&
    callRecord.externalCallSid &&
    (callRecord.status === 'QUEUED' || callRecord.status === 'RINGING') &&
    process.env.BOLNA_API_KEY
  ) {
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 3500);
      const bolnaResp = await fetch(
        `https://api.bolna.ai/executions/${encodeURIComponent(callRecord.externalCallSid)}`,
        {
          headers: { Authorization: `Bearer ${process.env.BOLNA_API_KEY}` },
          signal: controller.signal,
        }
      );
      clearTimeout(timeout);
      if (bolnaResp.ok) {
        const exec = (await bolnaResp.json()) as {
          status?: string;
          error_message?: string;
          summary?: string;
          transcript?: string;
        };
        const st = (exec.status || '').toLowerCase();
        const errMsg = exec.error_message || '';
        if (st === 'in-progress' || st === 'answered') {
          callRecord.status = 'CONNECTED';
          await callRecord.save();
        } else if (st === 'completed' || st === 'ended') {
          callRecord.status = 'COMPLETED';
          if (exec.summary || exec.transcript) {
            callRecord.aiResolutionSummary = (exec.summary || exec.transcript || '').slice(0, 950);
          }
          await callRecord.save();
        } else if (['failed', 'error', 'canceled', 'busy', 'no-answer'].includes(st)) {
          if (/verified|trial|unverified|caller|whitelist|21219/i.test(errMsg) || st === 'failed' || st === 'error') {
            callRecord.provider = 'in-app-ai-call';
            callRecord.status = 'RINGING';
            callRecord.failureReason =
              errMsg || 'Number unverified on Bolna trial; auto-switched to In-App AI Voice Call.';
          } else {
            callRecord.status = 'FAILED';
            callRecord.failureReason = errMsg || `Call ended (${st})`;
          }
          await callRecord.save();
        }
      }
    } catch {
      // Keep current status on transient Bolna network check
    }
  }

  res.json({
    success: true,
    data: {
      callRequest: {
        id: callRecord._id.toString(),
        phone: callRecord.phone,
        purpose: callRecord.purpose,
        language: callRecord.language,
        provider: callRecord.provider,
        externalCallSid: callRecord.externalCallSid,
        status: callRecord.status,
        aiResolutionSummary: callRecord.aiResolutionSummary,
        failureReason: callRecord.failureReason,
        createdAt: callRecord.createdAt,
        updatedAt: callRecord.updatedAt,
      },
    },
  });
}

export async function patchCallStatus(req: Request, res: Response): Promise<void> {
  const callId = String(req.params.callId);
  if (!Types.ObjectId.isValid(callId)) {
    throw new AppError('Invalid call ID.', 400, 'INVALID_ID');
  }
  const { status, summary } = req.body as z.infer<typeof updateCallStatusSchema>;
  const updated = await updateAiCallStatus({ callId, status, summary });
  if (!updated) {
    throw new AppError('Call request not found.', 404, 'NOT_FOUND');
  }
  res.json({ success: true, data: { callRequest: updated } });
}

export async function getMyCallHistory(req: Request, res: Response): Promise<void> {
  const user = await resolveOptionalUser(req);
  if (!user) {
    res.json({ success: true, data: { calls: [] } });
    return;
  }
  const calls = await AiCallRequest.find({ userId: user._id }).sort({ createdAt: -1 }).limit(10);
  res.json({ success: true, data: { calls } });
}

function escapeXml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/**
 * TwiML webhook endpoint for Twilio PSTN voice integration.
 */
export async function handleTwilioVoiceWebhook(req: Request, res: Response): Promise<void> {
  const callId = (req.query.callId as string | undefined) || '';
  const purpose = (req.query.purpose as string) || 'NO_MATCH_FOUND';
  const digits = ((req.body?.Digits as string | undefined) || '').trim();
  const speechResult = (req.body?.SpeechResult as string | undefined) || '';
  const langAlreadySelected = req.query.langSelected === '1';

  const callRecord =
    callId && Types.ObjectId.isValid(callId) ? await AiCallRequest.findById(callId) : null;

  // Persist & strictly lock caller's keypad choice (1=EN, 2=HI, 3=MR) across every subsequent turn of this call
  let language: SupportedCallLanguage =
    callRecord?.language ||
    (req.query.lang === 'ENGLISH'
      ? 'ENGLISH'
      : req.query.lang === 'MARATHI'
        ? 'MARATHI'
        : 'HINGLISH');

  if (digits === '1') language = 'ENGLISH';
  else if (digits === '2') language = 'HINGLISH';
  else if (digits === '3') language = 'MARATHI';

  let resolvedUser: IUser | undefined;
  if (callRecord?.userId) {
    resolvedUser = (await User.findById(callRecord.userId)) || undefined;
  } else if (callRecord?.phone) {
    resolvedUser = (await User.findOne({ phone: callRecord.phone })) || undefined;
  }

  if (callRecord) {
    if (digits === '1' || digits === '2' || digits === '3') {
      callRecord.language = language;
    }
    if (callRecord.status === 'QUEUED' || callRecord.status === 'RINGING') {
      callRecord.status = 'CONNECTED';
    }
    await callRecord.save();
  }

  let replyText =
    'Namaste! FlipZo Customer Care me aapka swagat hai. For English, press 1. Hindi ke liye 2 dabayein. Marathi sathi 3 daba.';
  let shouldEndCall = false;

  if (digits && !speechResult) {
    const turn = await processAiConciergeTurn({
      user: resolvedUser,
      channel: 'VOICE_CALL',
      purpose: purpose as z.infer<typeof purposeEnum>,
      language,
      callId: callId || undefined,
      message: digits,
    });
    replyText = turn.reply;
  } else if (speechResult.trim()) {
    const turn = await processAiConciergeTurn({
      user: resolvedUser,
      channel: 'VOICE_CALL',
      purpose: purpose as z.infer<typeof purposeEnum>,
      language,
      callId: callId || undefined,
      message: speechResult.trim(),
    });
    replyText = turn.reply;
    shouldEndCall = turn.suggestEndCall;
    if (shouldEndCall && callRecord) {
      callRecord.status = 'COMPLETED';
      callRecord.aiResolutionSummary = turn.reply.slice(0, 950);
      await callRecord.save();
    }
  }

  const safeText = escapeXml(replyText);
  const publicOrigin = resolvePublicHttpsOrigin(getRequestOrigin(req)) || env.API_BASE_URL.replace(/\/$/, '');
  const voiceBaseUrl = env.AI_VOICE_WEBHOOK_URL || `${publicOrigin}/api/ai/call/twiml`;
  const sep = voiceBaseUrl.includes('?') ? '&' : '?';
  const nextSelected = Boolean(langAlreadySelected || digits === '1' || digits === '2' || digits === '3');
  const actionUrl = escapeXml(
    `${voiceBaseUrl}${sep}callId=${encodeURIComponent(callId)}&purpose=${encodeURIComponent(purpose)}&lang=${language}&langSelected=${nextSelected ? '1' : '0'}`
  );
  const gatherLang = language === 'ENGLISH' ? 'en-IN' : language === 'MARATHI' ? 'mr-IN' : 'hi-IN';
  const numDigitsAttr = nextSelected ? '' : ' numDigits="1"';

  const twiml = shouldEndCall
    ? `<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Say voice="Polly.Aditi">${safeText}</Say>
  <Hangup/>
</Response>`
    : `<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Gather input="dtmf speech"${numDigitsAttr} language="${gatherLang}" speechTimeout="auto" action="${actionUrl}" method="POST">
    <Say voice="Polly.Aditi">${safeText}</Say>
  </Gather>
  <Say voice="Polly.Aditi">Thank you for calling FlipZo. Please try sometime later!</Say>
  <Hangup/>
</Response>`;

  res.type('text/xml').send(twiml);
}

export async function handleTwilioCallStatusWebhook(req: Request, res: Response): Promise<void> {
  const callId = (req.query.callId as string | undefined) || '';
  const callSid = (req.body?.CallSid as string | undefined) || '';
  const rawStatus = ((req.body?.CallStatus as string | undefined) || '').toLowerCase();

  let nextStatus: 'QUEUED' | 'RINGING' | 'CONNECTED' | 'COMPLETED' | 'FAILED' | null = null;
  if (rawStatus === 'queued' || rawStatus === 'initiated') nextStatus = 'QUEUED';
  else if (rawStatus === 'ringing') nextStatus = 'RINGING';
  else if (rawStatus === 'in-progress' || rawStatus === 'answered') nextStatus = 'CONNECTED';
  else if (rawStatus === 'completed') nextStatus = 'COMPLETED';
  else if (['busy', 'failed', 'no-answer', 'canceled'].includes(rawStatus)) nextStatus = 'FAILED';

  if (nextStatus) {
    const query =
      callId && Types.ObjectId.isValid(callId)
        ? { _id: callId }
        : callSid
          ? { externalCallSid: callSid }
          : null;
    if (query) {
      await AiCallRequest.findOneAndUpdate(query, {
        $set: {
          status: nextStatus,
          ...(nextStatus === 'FAILED' ? { failureReason: `Twilio status: ${rawStatus}` } : {}),
        },
      });
    }
  }

  res.status(204).send();
}

export async function handleVapiWebhook(req: Request, res: Response): Promise<void> {
  const callId = (req.query.callId as string | undefined) || '';
  const msg = req.body?.message as
    | {
        type?: string;
        status?: string;
        summary?: string;
        call?: { id?: string; metadata?: { callId?: string }; customer?: { number?: string } };
        toolCallList?: Array<{
          id?: string;
          name?: string;
          arguments?: Record<string, unknown>;
          function?: { name?: string; arguments?: Record<string, unknown> | string };
        }>;
      }
    | undefined;

  const targetCallId = callId || msg?.call?.metadata?.callId || '';
  const externalCallSid = msg?.call?.id || '';
  const query =
    targetCallId && Types.ObjectId.isValid(targetCallId)
      ? { _id: targetCallId }
      : externalCallSid
        ? { externalCallSid }
        : null;

  if (msg?.type === 'tool-calls' && Array.isArray(msg.toolCallList)) {
    const results: Array<{ toolCallId: string; result: string }> = [];
    for (const tc of msg.toolCallList) {
      const fnName = (tc.name || tc.function?.name || 'find_nearby_peers') as VoiceToolInput['action'];
      const rawArgs = tc.arguments ?? tc.function?.arguments ?? {};
      const parsedArgs =
        typeof rawArgs === 'string'
          ? (JSON.parse(rawArgs) as Record<string, unknown>)
          : rawArgs;

      const out = await executeVoiceAgentTool({
        action: [
          'find_nearby_peers',
          'broadcast_and_notify_peers',
          'send_match_invitation',
          'check_account_status',
        ].includes(fnName)
          ? fnName
          : 'find_nearby_peers',
        callId: targetCallId || undefined,
        phone: (parsedArgs.phone as string | undefined) || msg.call?.customer?.number,
        direction: parsedArgs.direction as 'CASH_TO_UPI' | 'UPI_TO_CASH' | undefined,
        amount: parsedArgs.amount ? Number(parsedArgs.amount) : undefined,
        radiusKm: parsedArgs.radiusKm ? Number(parsedArgs.radiusKm) : undefined,
        area: parsedArgs.area as string | undefined,
        targetRequestId: parsedArgs.targetRequestId as string | undefined,
      });

      results.push({
        toolCallId: tc.id || 'tool-1',
        result: out.spokenSummary,
      });
    }
    res.json({ results });
    return;
  }

  if (query && msg?.type) {
    if (msg.type === 'status-update' && msg.status) {
      const s = msg.status.toLowerCase();
      const mapped =
        s === 'ringing'
          ? 'RINGING'
          : s === 'in-progress'
            ? 'CONNECTED'
            : s === 'ended'
              ? 'COMPLETED'
              : null;
      if (mapped) {
        await AiCallRequest.findOneAndUpdate(query, { $set: { status: mapped } });
      }
    } else if (msg.type === 'end-of-call-report') {
      await AiCallRequest.findOneAndUpdate(query, {
        $set: {
          status: 'COMPLETED',
          ...(msg.summary ? { aiResolutionSummary: msg.summary.slice(0, 950) } : {}),
        },
      });
    }
  }

  res.json({ ok: true });
}

export async function handleVoiceAgentToolCall(req: Request, res: Response): Promise<void> {
  const b = (req.body || {}) as Record<string, unknown>;
  const rawAction = String(b.action || 'find_nearby_peers') as VoiceToolInput['action'];
  const validAction: VoiceToolInput['action'] = [
    'select_language',
    'report_fraud',
    'find_nearby_peers',
    'broadcast_and_notify_peers',
    'send_match_invitation',
    'check_account_status',
  ].includes(rawAction)
    ? rawAction
    : 'find_nearby_peers';

  const result = await executeVoiceAgentTool({
    action: validAction,
    callId: (b.callId as string | undefined) || (b.flipzo_call_id as string | undefined),
    phone: (b.phone as string | undefined) || (b.recipient_phone_number as string | undefined),
    dtmfDigit: (b.dtmfDigit as string | undefined) || (b.digits as string | undefined) || (b.dtmf as string | undefined),
    message: (b.message as string | undefined) || (b.summary as string | undefined) || (b.reason as string | undefined),
    language: b.language as SupportedCallLanguage | undefined,
    direction: b.direction as 'CASH_TO_UPI' | 'UPI_TO_CASH' | undefined,
    amount: b.amount ? Number(b.amount) : undefined,
    radiusKm: b.radiusKm ? Number(b.radiusKm) : undefined,
    area: b.area as string | undefined,
    latitude: b.latitude ? Number(b.latitude) : undefined,
    longitude: b.longitude ? Number(b.longitude) : undefined,
    targetRequestId: b.targetRequestId as string | undefined,
  });

  res.json({ success: true, data: result });
}

export async function handleBolnaWebhook(req: Request, res: Response): Promise<void> {
  const executionId = (req.body?.id as string | undefined) || (req.body?.execution_id as string | undefined) || '';
  const status = ((req.body?.status as string | undefined) || '').toLowerCase();
  const transcriptText =
    (req.body?.transcript as string | undefined) ||
    (req.body?.summary as string | undefined) ||
    '';
  const summary = transcriptText || undefined;
  const callIdFromData = (req.body?.user_data?.flipzo_call_id as string | undefined) || '';
  const dtmfRaw = String(req.body?.dtmf || req.body?.digits || '').trim();

  const query =
    callIdFromData && Types.ObjectId.isValid(callIdFromData)
      ? { _id: callIdFromData }
      : executionId
        ? { externalCallSid: executionId }
        : null;

  if (query && (dtmfRaw === '1' || dtmfRaw === '2' || dtmfRaw === '3')) {
    const locked = dtmfRaw === '1' ? 'ENGLISH' : dtmfRaw === '3' ? 'MARATHI' : 'HINGLISH';
    await AiCallRequest.findOneAndUpdate(query, { $set: { language: locked } });
  }

  if (query && status) {
    const mapped =
      status === 'ringing' || status === 'initiated'
        ? 'RINGING'
        : status === 'in-progress' || status === 'answered'
          ? 'CONNECTED'
          : status === 'completed' || status === 'ended'
            ? 'COMPLETED'
            : ['failed', 'busy', 'no-answer', 'canceled'].includes(status)
              ? 'FAILED'
              : null;

    if (mapped) {
      const updatedCall = await AiCallRequest.findOneAndUpdate(
        query,
        {
          $set: {
            status: mapped,
            ...(summary ? { aiResolutionSummary: summary.slice(0, 950) } : {}),
          },
        },
        { new: true }
      );

      // If caller reported fraud verbally during the call and call completed, auto-escalate + email Owner with PDF
      if (
        mapped === 'COMPLETED' &&
        transcriptText &&
        /\b(fraud|scam|cheat|dhokha|dhoka|bhag|didn'?t\s*pay|not\s*paid|upi\s*nahi|cash\s*de|complaint)\b/i.test(
          transcriptText
        )
      ) {
        const callerUser = updatedCall?.userId
          ? (await User.findById(updatedCall.userId)) || undefined
          : updatedCall?.phone
            ? (await User.findOne({ phone: updatedCall.phone })) || undefined
            : undefined;
        const recentlyFiled = callerUser
          ? await FraudComplaint.exists({
              reporterId: callerUser._id,
              createdAt: { $gte: new Date(Date.now() - 10 * 60 * 1000) },
            })
          : false;
        if (!recentlyFiled) {
          await escalateFraudComplaintFromAi({
            user: callerUser,
            message: `[Voice Call Report] ${transcriptText.slice(0, 900)}`,
          }).catch(() => undefined);
        }
      }
    }
  }

  res.json({ ok: true });
}

export async function getAiCapabilities(req: Request, res: Response): Promise<void> {
  res.json({
    success: true,
    data: { capabilities: getAiIntegrationStatus(getRequestOrigin(req)) },
  });
}

export const ttsBodySchema = z.object({
  text: z.string().trim().min(1).max(700),
});

export async function synthesizeAiSpeech(req: Request, res: Response): Promise<void> {
  const { text } = req.body as z.infer<typeof ttsBodySchema>;
  const wavBuffer = await synthesizeGeminiSpeechWav(text);
  if (!wavBuffer) {
    res.status(503).json({
      success: false,
      error: { code: 'TTS_UNAVAILABLE', message: 'Cloud TTS unavailable; use browser speech.' },
    });
    return;
  }
  res.setHeader('Content-Type', 'audio/wav');
  res.setHeader('Cache-Control', 'no-store');
  res.send(wavBuffer);
}

export async function listMyFraudComplaints(req: Request, res: Response): Promise<void> {
  const complaints = await FraudComplaint.find({ reporterId: req.user!._id })
    .sort({ createdAt: -1 })
    .limit(50);

  res.json({
    success: true,
    data: {
      complaints: complaints.map((c) => ({
        id: c._id.toString(),
        complaintCode: c.complaintCode,
        reasonCode: c.reasonCode || 'GENERAL_SCAM',
        disputedAmount: c.disputedAmount,
        receivedAmount: c.receivedAmount,
        shortfallAmount: c.shortfallAmount,
        description: c.summary,
        status: c.status,
        resolutionDecision: c.resolutionDecision,
        createdAt: c.createdAt,
        reporterName: c.evidenceSnapshot?.reporterName || req.user!.name,
        accusedName: c.evidenceSnapshot?.accusedName || 'Under Investigation',
        accusedPhone: c.evidenceSnapshot?.accusedPhone,
        exchangeCode: c.evidenceSnapshot?.exchangeCode,
        meetupArea: c.evidenceSnapshot?.meetupArea,
        pdfUrl: `/api/ai/complaints/${c._id.toString()}/pdf`,
      })),
    },
  });
}

export async function getFraudComplaintSignedLink(req: Request, res: Response): Promise<void> {
  const complaintId = String(req.params.complaintId || '');
  if (!Types.ObjectId.isValid(complaintId)) {
    throw new AppError('Invalid complaint ID.', 400, 'INVALID_ID');
  }
  const complaint = await FraudComplaint.findById(complaintId);
  if (!complaint) {
    throw new AppError('Fraud complaint dossier not found.', 404, 'COMPLAINT_NOT_FOUND');
  }
  if (
    complaint.reporterId &&
    req.user!._id.toString() !== complaint.reporterId.toString() &&
    !['ADMIN', 'SUPPORT'].includes(req.user!.role)
  ) {
    throw new AppError('Not authorized to access this fraud complaint PDF.', 403, 'FORBIDDEN');
  }
  const baseOrigin = (
    resolvePublicHttpsOrigin(getRequestOrigin(req)) || env.API_BASE_URL
  ).replace(/\/$/, '');
  const token = signComplaintPdfToken(complaint._id.toString());
  res.json({
    success: true,
    data: {
      signedUrl: `${baseOrigin}/api/ai/complaints/${complaint._id.toString()}/pdf?dl=${token}`,
    },
  });
}

export async function downloadFraudComplaintPdf(req: Request, res: Response): Promise<void> {
  const complaintId = String(req.params.complaintId || '');
  if (!Types.ObjectId.isValid(complaintId)) {
    throw new AppError('Invalid complaint ID.', 400, 'INVALID_ID');
  }

  const dlSig = typeof req.query.dl === 'string' ? req.query.dl.trim() : undefined;
  const hasSignedLink = verifyComplaintPdfToken(complaintId, dlSig);

  const user = await resolveOptionalUser(req);
  const complaint = await FraudComplaint.findById(complaintId);
  if (!complaint) {
    throw new AppError('Fraud complaint dossier not found.', 404, 'COMPLAINT_NOT_FOUND');
  }

  if (complaint.reporterId && !hasSignedLink) {
    if (
      !user ||
      (user._id.toString() !== complaint.reporterId.toString() &&
        !['ADMIN', 'SUPPORT'].includes(user.role))
    ) {
      throw new AppError('Not authorized to download this fraud complaint PDF.', 403, 'FORBIDDEN');
    }
  }

  const pdfBuffer = await buildEnrichedCyberComplaintPdfBuffer(complaint);
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader(
    'Content-Disposition',
    `attachment; filename="${complaint.complaintCode}-cybercell-evidence.pdf"`
  );
  res.setHeader('Cache-Control', 'no-store');
  res.send(pdfBuffer);
}
