import nodemailer from 'nodemailer';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { env } from '../config/env.js';
import { logger } from '../utils/logger.js';

export interface IntegrationStatus {
  email: { configured: boolean; provider: string };
  smsOtp: { configured: boolean; provider: string };
  pushNotifications: { configured: boolean; provider: string };
  fileStorage: { configured: boolean; provider: string };
}

export function getIntegrationStatus(): IntegrationStatus {
  const emailConfigured = Boolean(env.SMTP_HOST && env.SMTP_USER && env.SMTP_PASS);
  const smsConfigured =
    env.OTP_PROVIDER === 'twilio' &&
    Boolean(env.TWILIO_ACCOUNT_SID && env.TWILIO_AUTH_TOKEN && env.TWILIO_PHONE_NUMBER);
  const pushConfigured = Boolean(
    env.FIREBASE_PROJECT_ID && env.FIREBASE_CLIENT_EMAIL && env.FIREBASE_PRIVATE_KEY
  );
  const storageConfigured = Boolean(
    env.CLOUDINARY_CLOUD_NAME && env.CLOUDINARY_API_KEY && env.CLOUDINARY_API_SECRET
  );

  return {
    email: {
      configured: emailConfigured,
      provider: emailConfigured ? 'nodemailer-smtp' : 'local-dev-log',
    },
    smsOtp: {
      configured: smsConfigured,
      provider: smsConfigured ? 'twilio' : 'local-dev-otp',
    },
    pushNotifications: {
      configured: pushConfigured,
      provider: pushConfigured ? 'firebase-fcm' : 'socket-inapp-only',
    },
    fileStorage: {
      configured: storageConfigured,
      provider: storageConfigured ? 'cloudinary' : 'local-uploads',
    },
  };
}

export async function sendEmail(params: {
  to: string;
  subject: string;
  html: string;
  text: string;
  attachments?: Array<{ filename: string; content: Buffer; contentType?: string }>;
}): Promise<{ delivered: boolean; mode: 'smtp' | 'dev-log' }> {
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

  const transporter = nodemailer.createTransport({
    host: env.SMTP_HOST,
    port: env.SMTP_PORT,
    secure: env.SMTP_SECURE,
    auth: {
      user: env.SMTP_USER,
      pass: env.SMTP_PASS,
    },
  });

  await transporter.sendMail({
    from: env.EMAIL_FROM,
    to: params.to,
    subject: params.subject,
    text: params.text,
    html: params.html,
    ...(params.attachments ? { attachments: params.attachments } : {}),
  });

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
    throw new Error(`Twilio SMS delivery failed with status ${resp.status}`);
  }
  return { delivered: true, mode: 'twilio' };
}

export async function sendSmsOtp(
  phone: string,
  otp: string
): Promise<{ delivered: boolean; mode: 'twilio' | 'dev-log' }> {
  return sendTwilioSms(
    phone,
    `Your FlipZo verification code is ${otp}. Valid for 10 minutes. Never share this code.`
  );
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

  if (status.fileStorage.configured) {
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
      { method: 'POST', body: form }
    );
    if (resp.ok) {
      const json = (await resp.json()) as { secure_url: string };
      return { url: json.secure_url, provider: 'cloudinary' };
    }
    logger.warn('[StorageAdapter] Cloudinary upload failed, falling back to local disk');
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
