import nodemailer from 'nodemailer';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import mongoose from 'mongoose';
import { cache } from '../config/redis.js';
import { env } from '../config/env.js';
import { KycVaultAsset } from '../models/KycVaultAsset.js';
import { AppError } from '../utils/AppError.js';
import { decryptBuffer, encryptBuffer } from '../utils/encryption.js';
import { logger } from '../utils/logger.js';

export interface IntegrationStatus {
  email: { configured: boolean; provider: string };
  smsOtp: { configured: boolean; provider: string };
  pushNotifications: { configured: boolean; provider: string };
  fileStorage: { configured: boolean; provider: string };
  kycProvider: { configured: boolean; provider: string };
  strictKycGate: boolean;
}

export function isStrictKycGateActive(): boolean {
  if (process.env.FORCE_TEST_STRICT_KYC === 'true') return true;
  if (process.env.FORCE_TEST_STRICT_KYC === 'false') return false;
  if (env.NODE_ENV === 'test') return false;
  return Boolean(env.STRICT_KYC_GATE);
}

export function getIntegrationStatus(): IntegrationStatus {
  const isTestEnv = env.NODE_ENV === 'test';
  const emailWebhookConfigured = !isTestEnv && Boolean(env.EMAIL_WEBHOOK_URL);
  const brevoConfigured = !isTestEnv && Boolean(env.BREVO_API_KEY);
  const resendConfigured = !isTestEnv && Boolean(env.RESEND_API_KEY);
  const smtpConfigured = !isTestEnv && Boolean(env.SMTP_HOST && env.SMTP_USER && env.SMTP_PASS);
  const emailConfigured =
    emailWebhookConfigured || brevoConfigured || resendConfigured || smtpConfigured;

  const twilioConfigured =
    !isTestEnv &&
    env.OTP_PROVIDER === 'twilio' &&
    Boolean(
      env.TWILIO_ACCOUNT_SID &&
        env.TWILIO_AUTH_TOKEN &&
        (env.TWILIO_VERIFY_SERVICE_SID || env.TWILIO_PHONE_NUMBER)
    );
  const msg91Configured =
    !isTestEnv &&
    env.OTP_PROVIDER === 'msg91' &&
    Boolean(env.MSG91_AUTH_KEY && env.MSG91_TEMPLATE_ID);
  const webhookConfigured =
    !isTestEnv &&
    env.OTP_PROVIDER === 'webhook' &&
    Boolean(env.SMS_WEBHOOK_URL);
  const whatsappConfigured =
    !isTestEnv &&
    Boolean(env.WHATSAPP_ACCESS_TOKEN && env.WHATSAPP_PHONE_NUMBER_ID);
  const smsConfigured =
    twilioConfigured ||
    msg91Configured ||
    webhookConfigured ||
    (env.OTP_PROVIDER === 'whatsapp' && whatsappConfigured);

  const pushConfigured = Boolean(env.FIREBASE_PROJECT_ID && env.FIREBASE_CLIENT_EMAIL);
  const cloudinaryConfigured = Boolean(
    env.CLOUDINARY_CLOUD_NAME && env.CLOUDINARY_API_KEY && env.CLOUDINARY_API_SECRET
  );
  const cashfreeConfigured = Boolean(env.CASHFREE_CLIENT_ID && env.CASHFREE_CLIENT_SECRET);
  const surepassConfigured = Boolean(env.SUREPASS_API_TOKEN);

  return {
    email: {
      configured: emailConfigured,
      provider: brevoConfigured
        ? 'brevo'
        : emailWebhookConfigured
          ? 'email-webhook'
          : resendConfigured
            ? 'resend'
            : smtpConfigured
              ? 'smtp'
              : 'dev-log',
    },
    smsOtp: {
      configured: smsConfigured,
      provider:
        env.OTP_PROVIDER === 'whatsapp' && whatsappConfigured
          ? 'whatsapp'
          : webhookConfigured
            ? 'webhook'
            : msg91Configured
              ? 'msg91'
              : twilioConfigured
                ? 'twilio'
                : 'dev-log',
    },
    pushNotifications: {
      configured: pushConfigured,
      provider: pushConfigured ? 'fcm' : 'disabled',
    },
    fileStorage: {
      configured: true,
      provider: cloudinaryConfigured ? 'cloudinary' : 'encrypted-mongo-vault',
    },
    kycProvider: {
      configured: cashfreeConfigured || surepassConfigured,
      provider: cashfreeConfigured
        ? 'cashfree-secure-id'
        : surepassConfigured
          ? 'surepass'
          : env.GEMINI_API_KEY
            ? 'verhoeff+gemini-vision'
            : 'verhoeff+manual-review',
    },
    strictKycGate: isStrictKycGateActive(),
  };
}

export async function sendEmail(params: {
  to: string;
  subject: string;
  html: string;
  text: string;
  attachments?: Array<{ filename: string; content: Buffer; contentType?: string }>;
}): Promise<{ delivered: boolean; mode: 'email-webhook' | 'brevo' | 'resend' | 'smtp' | 'dev-log' }> {
  const status = getIntegrationStatus();
  if (!status.email.configured) {
    logger.info('[EmailAdapter:dev-log]', {
      to: params.to,
      subject: params.subject,
      preview: params.text.slice(0, 140),
      attachmentCount: params.attachments?.length || 0,
    });
    return { delivered: false, mode: 'dev-log' };
  }

  // 1. Brevo HTTP REST API (300 free real transactional emails/day to ANY user Inbox over port 443)
  if (env.BREVO_API_KEY) {
    const fromMatch = env.EMAIL_FROM.match(/^(.*?)<([^>]+)>$/);
    const senderName = fromMatch ? fromMatch[1].trim() || 'FlipZo Security' : 'FlipZo Security';
    const senderEmail = fromMatch ? fromMatch[2].trim() : env.EMAIL_FROM.trim();
    const resp = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: {
        'api-key': env.BREVO_API_KEY,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        sender: { name: senderName, email: senderEmail },
        to: [{ email: params.to }],
        subject: params.subject,
        htmlContent: params.html,
        textContent: params.text,
        ...(params.attachments?.length
          ? {
              attachment: params.attachments.map((att) => ({
                name: att.filename,
                content: att.content.toString('base64'),
              })),
            }
          : {}),
      }),
      signal: AbortSignal.timeout(12000),
    });
    if (!resp.ok) {
      const errBody = await resp.text().catch(() => '');
      throw new AppError(
        `Brevo email delivery failed (${resp.status}): ${errBody.slice(0, 160)}`,
        502,
        'EMAIL_DELIVERY_FAILED'
      );
    }
    return { delivered: true, mode: 'brevo' };
  }

  // 2. HTTPS Google Apps Script / Custom Email Webhook (fallback for free hosting)
  if (env.EMAIL_WEBHOOK_URL) {
    try {
      const resp = await fetch(env.EMAIL_WEBHOOK_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        redirect: 'follow',
        body: JSON.stringify({
          secret: env.EMAIL_WEBHOOK_SECRET || undefined,
          from: env.EMAIL_FROM,
          to: params.to,
          subject: params.subject,
          text: params.text,
          html: params.html,
        }),
        signal: AbortSignal.timeout(12000),
      });
      const raw = await resp.text().catch(() => '');
      const contentType = (resp.headers.get('content-type') || '').toLowerCase();
      if (!resp.ok) {
        throw new AppError(
          `Email webhook failed (${resp.status}). Check EMAIL_WEBHOOK_URL on server.`,
          502,
          'EMAIL_DELIVERY_FAILED'
        );
      }
      const trimmed = raw.trim();
      if (!trimmed || contentType.includes('text/html') || trimmed.startsWith('<')) {
        throw new AppError(
          'Email webhook returned HTML instead of JSON. Re-deploy Google Apps Script Web App with "Who has access: Anyone" and copy the /exec URL.',
          502,
          'EMAIL_DELIVERY_FAILED'
        );
      }
      let parsed: { ok?: boolean; error?: string } | null = null;
      try {
        parsed = JSON.parse(trimmed) as { ok?: boolean; error?: string };
      } catch {
        throw new AppError(
          'Email webhook returned non-JSON response. Check Google Apps Script deployment URL.',
          502,
          'EMAIL_DELIVERY_FAILED'
        );
      }
      if (!parsed || parsed.ok !== true) {
        throw new AppError(
          parsed?.error || 'Email webhook rejected the request.',
          502,
          'EMAIL_DELIVERY_FAILED'
        );
      }
      return { delivered: true, mode: 'email-webhook' };
    } catch (err) {
      if (err instanceof AppError) throw err;
      throw new AppError(
        'Email webhook timed out or failed. Verify EMAIL_WEBHOOK_URL deployment.',
        502,
        'EMAIL_DELIVERY_FAILED'
      );
    }
  }

  // 3. Resend HTTPS REST API
  if (env.RESEND_API_KEY) {
    const resp = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${env.RESEND_API_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: env.EMAIL_FROM,
        to: [params.to],
        subject: params.subject,
        html: params.html,
        text: params.text,
        ...(params.attachments?.length
          ? {
              attachments: params.attachments.map((att) => ({
                filename: att.filename,
                content: att.content.toString('base64'),
              })),
            }
          : {}),
      }),
      signal: AbortSignal.timeout(12000),
    });
    if (!resp.ok) {
      const errBody = await resp.text().catch(() => '');
      throw new AppError(
        `Resend email delivery failed (${resp.status}): ${errBody.slice(0, 160)}`,
        502,
        'EMAIL_DELIVERY_FAILED'
      );
    }
    return { delivered: true, mode: 'resend' };
  }

  // 4. SMTP fallback (fails fast in 8s if hosting blocks outbound port 587/465)
  const transporter = nodemailer.createTransport({
    host: env.SMTP_HOST,
    port: env.SMTP_PORT,
    secure: env.SMTP_SECURE,
    connectionTimeout: 8000,
    greetingTimeout: 8000,
    socketTimeout: 10000,
    auth: {
      user: env.SMTP_USER,
      pass: env.SMTP_PASS,
    },
  });

  try {
    await transporter.sendMail({
      from: env.EMAIL_FROM,
      to: params.to,
      subject: params.subject,
      text: params.text,
      html: params.html,
      ...(params.attachments ? { attachments: params.attachments } : {}),
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'SMTP error';
    logger.error('[EmailAdapter:smtp-failed]', { to: params.to, msg });
    throw new AppError(
      'Gmail SMTP timed out (outbound port 587 is blocked on free hosting). Set EMAIL_WEBHOOK_URL or BREVO_API_KEY in server env.',
      502,
      'EMAIL_DELIVERY_FAILED'
    );
  }

  return { delivered: true, mode: 'smtp' };
}

async function sendTwilioSms(
  phone: string,
  bodyText: string
): Promise<{ delivered: boolean; mode: 'twilio' | 'dev-log' }> {
  const status = getIntegrationStatus();
  if (!status.smsOtp.configured) {
    logger.info('[SmsAdapter:dev-log]', {
      phoneMasked: `***${phone.slice(-4)}`,
      preview: bodyText.slice(0, 100),
    });
    return { delivered: false, mode: 'dev-log' };
  }

  // Twilio REST integration via native fetch (no extra heavyweight SDK required)
  const auth = Buffer.from(`${env.TWILIO_ACCOUNT_SID}:${env.TWILIO_AUTH_TOKEN}`).toString('base64');
  const body = new URLSearchParams({
    To: phone,
    From: env.TWILIO_PHONE_NUMBER,
    Body: bodyText,
  });

  const resp = await fetch(
    `https://api.twilio.com/2010-04-01/Accounts/${env.TWILIO_ACCOUNT_SID}/Messages.json`,
    {
      method: 'POST',
      headers: {
        Authorization: `Basic ${auth}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: body.toString(),
    }
  );

  if (!resp.ok) {
    const errJson = (await resp.json().catch(() => ({}))) as { message?: string };
    throw new AppError(
      errJson.message || `Twilio SMS delivery failed with status ${resp.status}`,
      resp.status >= 400 && resp.status < 500 ? 400 : 502,
      'TWILIO_SMS_ERROR'
    );
  }
  return { delivered: true, mode: 'twilio' };
}

async function sendTwilioVerifyOtp(phone: string): Promise<{ delivered: boolean; mode: 'twilio' }> {
  const auth = Buffer.from(`${env.TWILIO_ACCOUNT_SID}:${env.TWILIO_AUTH_TOKEN}`).toString('base64');
  const body = new URLSearchParams({
    To: phone,
    Channel: 'sms',
  });
  const resp = await fetch(
    `https://verify.twilio.com/v2/Services/${env.TWILIO_VERIFY_SERVICE_SID}/Verifications`,
    {
      method: 'POST',
      headers: {
        Authorization: `Basic ${auth}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: body.toString(),
    }
  );
  if (!resp.ok) {
    const errJson = (await resp.json().catch(() => ({}))) as { message?: string };
    throw new AppError(
      errJson.message || `Twilio Verify OTP failed with status ${resp.status}`,
      resp.status >= 400 && resp.status < 500 ? 400 : 502,
      'TWILIO_VERIFY_ERROR'
    );
  }
  return { delivered: true, mode: 'twilio' };
}

export async function verifySmsOtpWithProvider(
  phone: string,
  code: string
): Promise<'approved' | 'rejected' | 'not-applicable'> {
  const [sentViaWebhook, sentViaWhatsapp, sentViaEmail] = await Promise.all([
    cache.get(`otp:via-webhook:${phone}`),
    cache.get(`otp:via-whatsapp:${phone}`),
    cache.get(`otp:via-email:${phone}`),
  ]);
  if (sentViaWebhook || sentViaWhatsapp || sentViaEmail) {
    return 'not-applicable';
  }

  if (
    env.OTP_PROVIDER === 'twilio' &&
    env.TWILIO_VERIFY_SERVICE_SID &&
    env.TWILIO_ACCOUNT_SID &&
    env.TWILIO_AUTH_TOKEN &&
    env.NODE_ENV !== 'test'
  ) {
    const auth = Buffer.from(`${env.TWILIO_ACCOUNT_SID}:${env.TWILIO_AUTH_TOKEN}`).toString('base64');
    const resp = await fetch(
      `https://verify.twilio.com/v2/Services/${env.TWILIO_VERIFY_SERVICE_SID}/VerificationCheck`,
      {
        method: 'POST',
        headers: {
          Authorization: `Basic ${auth}`,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: new URLSearchParams({ To: phone, Code: code.trim() }).toString(),
      }
    );
    const json = (await resp.json().catch(() => ({}))) as { status?: string; valid?: boolean };
    if (resp.ok && (json.status === 'approved' || json.valid === true)) {
      return 'approved';
    }
    return 'rejected';
  }
  return 'not-applicable';
}

async function sendWebhookSms(
  phone: string,
  message: string,
  otp?: string
): Promise<{ delivered: boolean; mode: 'webhook' }> {
  const rawTemplate = env.SMS_WEBHOOK_URL.trim();
  if (!rawTemplate) {
    throw new AppError('SMS webhook URL is not configured.', 500, 'SMS_WEBHOOK_NOT_CONFIGURED');
  }

  const headers: Record<string, string> = {};
  if (env.SMS_WEBHOOK_SECRET.trim()) {
    headers['x-webhook-secret'] = env.SMS_WEBHOOK_SECRET.trim();
  }

  const hasPlaceholders =
    rawTemplate.includes('{phone}') ||
    rawTemplate.includes('{otp}') ||
    rawTemplate.includes('{message}');

  let resp: Response;
  if (env.SMS_WEBHOOK_METHOD === 'POST' && !hasPlaceholders) {
    headers['Content-Type'] = 'application/json';
    resp = await fetch(rawTemplate, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        phone,
        otp: otp || '',
        message,
      }),
    });
  } else {
    let targetUrl: string;
    if (hasPlaceholders) {
      targetUrl = rawTemplate
        .replace(/\{phone\}/g, encodeURIComponent(phone))
        .replace(/\{otp\}/g, encodeURIComponent(otp || ''))
        .replace(/\{message\}/g, encodeURIComponent(message));
    } else {
      const parsedUrl = new URL(rawTemplate);
      parsedUrl.searchParams.set('phone', phone);
      if (otp) parsedUrl.searchParams.set('otp', otp);
      parsedUrl.searchParams.set('message', message);
      targetUrl = parsedUrl.toString();
    }
    resp = await fetch(targetUrl, {
      method: env.SMS_WEBHOOK_METHOD,
      headers,
    });
  }

  if (!resp.ok) {
    const errText = await resp.text().catch(() => '');
    throw new AppError(
      `SIM SMS webhook failed (${resp.status}): ${errText.slice(0, 140) || 'No response'}`,
      502,
      'SMS_WEBHOOK_ERROR'
    );
  }

  await cache.set(`otp:via-webhook:${phone}`, '1', 600);
  return { delivered: true, mode: 'webhook' };
}

async function sendWhatsAppOtp(
  phone: string,
  otp: string
): Promise<{ delivered: boolean; mode: 'whatsapp' }> {
  const token = env.WHATSAPP_ACCESS_TOKEN.trim();
  const phoneNumberId = env.WHATSAPP_PHONE_NUMBER_ID.trim();
  if (!token || !phoneNumberId) {
    throw new AppError('WhatsApp Cloud API is not configured.', 500, 'WHATSAPP_NOT_CONFIGURED');
  }

  const digits = phone.replace(/\D/g, '');
  const to = digits.length === 10 ? `91${digits}` : digits;

  const resp = await fetch(
    `https://graph.facebook.com/v21.0/${encodeURIComponent(phoneNumberId)}/messages`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to,
        type: 'template',
        template: {
          name: env.WHATSAPP_OTP_TEMPLATE_NAME || 'flipzo_otp',
          language: { code: env.WHATSAPP_OTP_LANGUAGE || 'en_US' },
          components: [
            {
              type: 'body',
              parameters: [{ type: 'text', text: otp }],
            },
            {
              type: 'button',
              sub_type: 'url',
              index: '0',
              parameters: [{ type: 'text', text: otp }],
            },
          ],
        },
      }),
    }
  );

  if (!resp.ok) {
    const errJson = (await resp.json().catch(() => ({}))) as {
      error?: { message?: string };
    };
    throw new AppError(
      errJson.error?.message || `WhatsApp OTP failed with status ${resp.status}`,
      502,
      'WHATSAPP_OTP_ERROR'
    );
  }

  await cache.set(`otp:via-whatsapp:${phone}`, '1', 600);
  return { delivered: true, mode: 'whatsapp' };
}

async function sendMsg91Otp(phone: string, otp: string): Promise<{ delivered: boolean; mode: 'msg91' }> {
  const cleanDigits = phone.replace(/\D/g, '');
  const mobile = cleanDigits.length === 10 ? `91${cleanDigits}` : cleanDigits;
  const resp = await fetch('https://control.msg91.com/api/v5/otp', {
    method: 'POST',
    headers: {
      authkey: env.MSG91_AUTH_KEY,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      template_id: env.MSG91_TEMPLATE_ID,
      mobile,
      otp,
      otp_expiry: 10,
      sender: env.MSG91_SENDER_ID || 'FLIPZO',
    }),
  });
  if (!resp.ok) {
    const errText = await resp.text().catch(() => '');
    throw new Error(`MSG91 OTP failed (${resp.status}): ${errText.slice(0, 180)}`);
  }
  return { delivered: true, mode: 'msg91' };
}

export async function sendSmsOtp(
  phone: string,
  otp: string
): Promise<{ delivered: boolean; mode: 'msg91' | 'twilio' | 'webhook' | 'whatsapp' | 'dev-log' }> {
  const message = `Your FlipZo verification code is ${otp}. Valid for 10 minutes. Never share this code.`;

  if (
    env.OTP_PROVIDER === 'whatsapp' &&
    env.WHATSAPP_ACCESS_TOKEN &&
    env.WHATSAPP_PHONE_NUMBER_ID &&
    env.NODE_ENV !== 'test'
  ) {
    return sendWhatsAppOtp(phone, otp);
  }

  if (env.OTP_PROVIDER === 'webhook' && env.SMS_WEBHOOK_URL && env.NODE_ENV !== 'test') {
    return sendWebhookSms(phone, message, otp);
  }

  if (
    env.OTP_PROVIDER === 'twilio' &&
    env.TWILIO_VERIFY_SERVICE_SID &&
    env.TWILIO_ACCOUNT_SID &&
    env.TWILIO_AUTH_TOKEN &&
    env.NODE_ENV !== 'test'
  ) {
    await Promise.all([
      cache.del(`otp:via-webhook:${phone}`),
      cache.del(`otp:via-whatsapp:${phone}`),
    ]);
    try {
      return await sendTwilioVerifyOtp(phone);
    } catch (err) {
      if (env.WHATSAPP_ACCESS_TOKEN.trim() && env.WHATSAPP_PHONE_NUMBER_ID.trim()) {
        logger.warn('[SmsAdapter:twilio-fallback-to-whatsapp]', {
          phoneMasked: `***${phone.slice(-4)}`,
          reason: err instanceof Error ? err.message : 'Twilio error',
        });
        return sendWhatsAppOtp(phone, otp);
      }
      if (env.SMS_WEBHOOK_URL.trim()) {
        logger.warn('[SmsAdapter:twilio-fallback-to-webhook]', {
          phoneMasked: `***${phone.slice(-4)}`,
          reason: err instanceof Error ? err.message : 'Twilio error',
        });
        return sendWebhookSms(phone, message, otp);
      }
      throw err;
    }
  }

  if (env.OTP_PROVIDER === 'msg91' && env.MSG91_AUTH_KEY && env.MSG91_TEMPLATE_ID) {
    return sendMsg91Otp(phone, otp);
  }

  if (env.OTP_PROVIDER === 'twilio') {
    try {
      return await sendTwilioSms(phone, message);
    } catch (err) {
      if (env.SMS_WEBHOOK_URL.trim()) {
        logger.warn('[SmsAdapter:twilio-sms-fallback-to-webhook]', {
          phoneMasked: `***${phone.slice(-4)}`,
          reason: err instanceof Error ? err.message : 'Twilio SMS error',
        });
        return sendWebhookSms(phone, message, otp);
      }
      throw err;
    }
  }

  return sendTwilioSms(phone, message);
}

export async function sendAlertSms(
  phone: string,
  message: string
): Promise<{ delivered: boolean; mode: 'twilio' | 'dev-log' }> {
  return sendTwilioSms(phone, message);
}

async function getFcmAccessToken(): Promise<string | null> {
  if (!env.FIREBASE_CLIENT_EMAIL || !env.FIREBASE_PRIVATE_KEY) return null;
  const now = Math.floor(Date.now() / 1000);
  const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url');
  const claim = Buffer.from(
    JSON.stringify({
      iss: env.FIREBASE_CLIENT_EMAIL,
      scope: 'https://www.googleapis.com/auth/firebase.messaging',
      aud: 'https://oauth2.googleapis.com/token',
      exp: now + 3600,
      iat: now,
    })
  ).toString('base64url');

  const unsigned = `${header}.${claim}`;
  const privateKey = env.FIREBASE_PRIVATE_KEY.replace(/\\n/g, '\n');
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(unsigned);
  const signature = signer.sign(privateKey, 'base64url');

  const resp = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: `${unsigned}.${signature}`,
    }).toString(),
  });
  if (!resp.ok) return null;
  const json = (await resp.json()) as { access_token?: string };
  return json.access_token || null;
}

export async function sendPushNotification(params: {
  tokens: string[];
  title: string;
  body: string;
  data?: Record<string, string>;
}): Promise<{ delivered: boolean; mode: 'fcm' | 'disabled' }> {
  const status = getIntegrationStatus();
  if (!status.pushNotifications.configured || params.tokens.length === 0) {
    return { delivered: false, mode: 'disabled' };
  }

  try {
    const accessToken = await getFcmAccessToken();
    if (!accessToken) {
      logger.warn('[PushAdapter] Could not obtain FCM OAuth2 access token');
      return { delivered: false, mode: 'disabled' };
    }

    const endpoint = `https://fcm.googleapis.com/v1/projects/${env.FIREBASE_PROJECT_ID}/messages:send`;
    await Promise.allSettled(
      params.tokens.map((token) =>
        fetch(endpoint, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            message: {
              token,
              notification: { title: params.title, body: params.body },
              data: params.data || {},
            },
          }),
        })
      )
    );
    return { delivered: true, mode: 'fcm' };
  } catch (err) {
    logger.warn('[PushAdapter] FCM send failed', { error: (err as Error).message });
    return { delivered: false, mode: 'disabled' };
  }
}

export async function storeUploadedFile(params: {
  buffer: Buffer;
  mimetype: string;
  folder: 'profiles' | 'kyc';
}): Promise<{ url: string; provider: 'cloudinary' | 'local' }> {
  const status = getIntegrationStatus();

  if (status.fileStorage.provider === 'cloudinary' && env.NODE_ENV !== 'test') {
    try {
      // Signed Cloudinary upload via multipart form
      const timestamp = Math.floor(Date.now() / 1000);
      const folder = `cashconnect/${params.folder}`;
      const signaturePayload = `folder=${folder}&timestamp=${timestamp}${env.CLOUDINARY_API_SECRET}`;
      const signature = crypto.createHash('sha1').update(signaturePayload).digest('hex');

      const form = new FormData();
      const blob = new Blob([new Uint8Array(params.buffer)], { type: params.mimetype });
      form.append('file', blob);
      form.append('api_key', env.CLOUDINARY_API_KEY);
      form.append('timestamp', String(timestamp));
      form.append('folder', folder);
      form.append('signature', signature);

      const resp = await fetch(
        `https://api.cloudinary.com/v1_1/${env.CLOUDINARY_CLOUD_NAME}/image/upload`,
        { method: 'POST', body: form, signal: AbortSignal.timeout(10000) }
      );
      if (resp.ok) {
        const json = (await resp.json()) as { secure_url: string };
        return { url: json.secure_url, provider: 'cloudinary' };
      }
      logger.warn('[StorageAdapter] Cloudinary upload failed, falling back to local storage');
    } catch (err) {
      logger.warn('[StorageAdapter] Cloudinary request error, falling back to local storage', {
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  if (params.folder === 'profiles') {
    const dataUri = `data:${params.mimetype};base64,${params.buffer.toString('base64')}`;
    return { url: dataUri, provider: 'local' };
  }

  const ext = params.mimetype === 'image/png' ? 'png' : params.mimetype === 'image/webp' ? 'webp' : 'jpg';
  const uploadDir = path.resolve(process.cwd(), 'uploads', params.folder);
  fs.mkdirSync(uploadDir, { recursive: true });
  const filename = `${crypto.randomUUID()}.${ext}`;
  const fullPath = path.join(uploadDir, filename);
  fs.writeFileSync(fullPath, params.buffer);

  return {
    url: `${env.API_BASE_URL}/uploads/${params.folder}/${filename}`,
    provider: 'local',
  };
}

/**
 * Stores highly sensitive KYC documents and live selfies in a private, AES-256-GCM
 * encrypted vault (never served via public static /uploads HTTP paths).
 */
export async function storePrivateKycAsset(params: {
  buffer: Buffer;
  mimetype: string;
  category: 'id-doc' | 'live-selfie';
}): Promise<{
  assetKey: string;
  provider: 'cloudinary-private' | 'encrypted-local-vault' | 'encrypted-mongo-vault';
}> {
  const status = getIntegrationStatus();
  const ext = params.mimetype === 'image/png' ? 'png' : params.mimetype === 'image/webp' ? 'webp' : 'jpg';

  if (status.fileStorage.provider === 'cloudinary') {
    const timestamp = Math.floor(Date.now() / 1000);
    const folder = `flipzo/private_kyc/${params.category}`;
    const toSign = `folder=${folder}&timestamp=${timestamp}&type=authenticated${env.CLOUDINARY_API_SECRET}`;
    const signature = crypto.createHash('sha1').update(toSign).digest('hex');

    const form = new FormData();
    form.append('file', new Blob([new Uint8Array(params.buffer)], { type: params.mimetype }));
    form.append('folder', folder);
    form.append('timestamp', String(timestamp));
    form.append('type', 'authenticated');
    form.append('api_key', env.CLOUDINARY_API_KEY);
    form.append('signature', signature);

    const resp = await fetch(
      `https://api.cloudinary.com/v1_1/${env.CLOUDINARY_CLOUD_NAME}/image/upload`,
      { method: 'POST', body: form }
    );
    if (resp.ok) {
      const data = (await resp.json()) as { secure_url: string; public_id: string };
      return {
        assetKey: `cloudinary-auth://${data.public_id}?url=${encodeURIComponent(data.secure_url)}`,
        provider: 'cloudinary-private',
      };
    }
    logger.warn('[PrivateKycVault] Cloudinary authenticated upload failed, using encrypted vault.');
  }

  const safeId = `${crypto.randomUUID()}.${ext}.enc`;
  const encrypted = encryptBuffer(params.buffer);

  if (mongoose.connection.readyState === 1) {
    await KycVaultAsset.create({
      assetId: safeId,
      category: params.category,
      mimetype: params.mimetype,
      cipherData: encrypted,
    });
    return {
      assetKey: `mongo-vault://${safeId}`,
      provider: 'encrypted-mongo-vault',
    };
  }

  const vaultDir = path.resolve(process.cwd(), 'private_kyc_vault', params.category);
  fs.mkdirSync(vaultDir, { recursive: true });
  const fullPath = path.join(vaultDir, safeId);
  fs.writeFileSync(fullPath, encrypted);

  return {
    assetKey: `vault://${params.category}/${safeId}`,
    provider: 'encrypted-local-vault',
  };
}

export async function readPrivateKycAsset(assetKey: string): Promise<{ buffer: Buffer; mimetype: string }> {
  if (assetKey.startsWith('mongo-vault://')) {
    const assetId = assetKey.slice('mongo-vault://'.length);
    const record = await KycVaultAsset.findOne({ assetId });
    if (!record) {
      throw new Error('Encrypted KYC asset not found in MongoDB vault.');
    }
    const buffer = decryptBuffer(Buffer.from(record.cipherData));
    return { buffer, mimetype: record.mimetype || 'image/jpeg' };
  }

  if (assetKey.startsWith('vault://')) {
    const rel = assetKey.slice('vault://'.length);
    const vaultRoot = path.resolve(process.cwd(), 'private_kyc_vault');
    const resolved = path.resolve(vaultRoot, rel);
    if (!resolved.startsWith(vaultRoot) || !fs.existsSync(resolved)) {
      throw new Error('Encrypted KYC asset not found.');
    }
    const encrypted = fs.readFileSync(resolved);
    const buffer = decryptBuffer(encrypted);
    const mimetype = rel.includes('.png.')
      ? 'image/png'
      : rel.includes('.webp.')
        ? 'image/webp'
        : 'image/jpeg';
    return { buffer, mimetype };
  }

  if (assetKey.startsWith('cloudinary-auth://')) {
    const queryIdx = assetKey.indexOf('?url=');
    const signedUrl = queryIdx >= 0 ? decodeURIComponent(assetKey.slice(queryIdx + 5)) : '';
    if (!signedUrl) throw new Error('Invalid Cloudinary asset key.');
    const resp = await fetch(signedUrl);
    if (!resp.ok) throw new Error('Unable to fetch authenticated Cloudinary KYC asset.');
    const arr = await resp.arrayBuffer();
    const contentType = resp.headers.get('content-type') || 'image/jpeg';
    return { buffer: Buffer.from(arr), mimetype: contentType };
  }

  throw new Error('Unsupported KYC asset key.');
}
