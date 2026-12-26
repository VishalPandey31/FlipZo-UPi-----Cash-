import dotenv from 'dotenv';
import path from 'path';
import { z } from 'zod';

dotenv.config({ path: path.resolve(process.cwd(), '.env') });

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(5000),
  CLIENT_URL: z.string().default('http://localhost:5173'),
  API_BASE_URL: z.string().default('http://localhost:5000'),
  MONGODB_URI: z.string().default('mongodb://127.0.0.1:27017/cashconnect'),
  USE_IN_MEMORY_DB: z
    .string()
    .optional()
    .transform((v) => v === 'true'),
  JWT_ACCESS_SECRET: z
    .string()
    .min(16)
    .default('cashconnect-dev-access-secret-change-in-prod-2026'),
  JWT_REFRESH_SECRET: z
    .string()
    .min(16)
    .default('cashconnect-dev-refresh-secret-change-in-prod-2026'),
  JWT_ACCESS_EXPIRES_IN: z.string().default('15m'),
  JWT_REFRESH_EXPIRES_IN: z.string().default('7d'),
  COOKIE_SECURE: z
    .string()
    .optional()
    .transform((v) => v === 'true'),
  COOKIE_SAME_SITE: z.enum(['lax', 'strict', 'none']).default('lax'),
  CSRF_SECRET: z.string().default('cashconnect-dev-csrf-secret-change-in-prod-2026'),
  MIN_EXCHANGE_AMOUNT: z.coerce.number().positive().default(100),
  MAX_EXCHANGE_AMOUNT: z.coerce.number().positive().default(50000),
  DEFAULT_SEARCH_RADIUS_KM: z.coerce.number().positive().default(2),
  MAX_SEARCH_RADIUS_KM: z.coerce.number().positive().default(250),
  DEFAULT_REQUEST_EXPIRY_MINUTES: z.coerce.number().positive().default(30),
  MATCH_INVITATION_EXPIRY_MINUTES: z.coerce.number().positive().default(10),
  REDIS_URL: z.string().optional().default(''),
  SMTP_HOST: z.string().optional().default(''),
  SMTP_PORT: z.coerce.number().default(587),
  SMTP_SECURE: z
    .string()
    .optional()
    .transform((v) => v === 'true'),
  SMTP_USER: z.string().optional().default(''),
  SMTP_PASS: z.string().optional().default(''),
  EMAIL_FROM: z.string().default('FlipZo <no-reply@flipzo.local>'),
  OTP_PROVIDER: z.enum(['mock', 'twilio', 'msg91', 'webhook', 'whatsapp']).default('mock'),
  SMS_WEBHOOK_URL: z.string().optional().default(''),
  SMS_WEBHOOK_METHOD: z.enum(['GET', 'POST']).default('GET'),
  SMS_WEBHOOK_SECRET: z.string().optional().default(''),
  WHATSAPP_ACCESS_TOKEN: z.string().optional().default(''),
  WHATSAPP_PHONE_NUMBER_ID: z.string().optional().default(''),
  WHATSAPP_OTP_TEMPLATE_NAME: z.string().optional().default('flipzo_otp'),
  WHATSAPP_OTP_LANGUAGE: z.string().optional().default('en_US'),
  TWILIO_ACCOUNT_SID: z.string().optional().default(''),
  TWILIO_AUTH_TOKEN: z.string().optional().default(''),
  TWILIO_PHONE_NUMBER: z.string().optional().default(''),
  TWILIO_VERIFY_SERVICE_SID: z.string().optional().default(''),
  MSG91_AUTH_KEY: z.string().optional().default(''),
  MSG91_TEMPLATE_ID: z.string().optional().default(''),
  MSG91_SENDER_ID: z.string().optional().default('FLIPZO'),
  RESEND_API_KEY: z.string().optional().default(''),
  BREVO_API_KEY: z.string().optional().default(''),
  EMAIL_WEBHOOK_URL: z.string().optional().default(''),
  EMAIL_WEBHOOK_SECRET: z.string().optional().default(''),
  OTP_ONLY_USER_LOGIN: z
    .string()
    .optional()
    .transform((v) => v === 'true'),
  DATA_ENCRYPTION_KEY: z.string().optional().default(''),
  CASHFREE_CLIENT_ID: z.string().optional().default(''),
  CASHFREE_CLIENT_SECRET: z.string().optional().default(''),
  CASHFREE_ENV: z.enum(['sandbox', 'production']).default('sandbox'),
  SUREPASS_API_TOKEN: z.string().optional().default(''),
  STRICT_KYC_GATE: z
    .string()
    .optional()
    .transform((v) => v === 'true'),
  STRICT_EXCHANGE_GATES: z
    .string()
    .optional()
    .transform((v) => v === 'true'),
  FIREBASE_PROJECT_ID: z.string().optional().default(''),
  FIREBASE_CLIENT_EMAIL: z.string().optional().default(''),
  FIREBASE_PRIVATE_KEY: z.string().optional().default(''),
  CLOUDINARY_CLOUD_NAME: z.string().optional().default(''),
  CLOUDINARY_API_KEY: z.string().optional().default(''),
  CLOUDINARY_API_SECRET: z.string().optional().default(''),
  GEMINI_API_KEY: z.string().optional().default(''),
  AI_VOICE_WEBHOOK_URL: z.string().optional().default(''),
  VAPI_API_KEY: z.string().optional().default(''),
  VAPI_PHONE_NUMBER_ID: z.string().optional().default(''),
  VAPI_ASSISTANT_ID: z.string().optional().default(''),
  BOLNA_API_KEY: z.string().optional().default(''),
  BOLNA_AGENT_ID: z.string().optional().default(''),
  BOLNA_FROM_PHONE_NUMBER: z.string().optional().default(''),
  MAPBOX_TOKEN: z.string().optional().default(''),
  GOOGLE_MAPS_API_KEY: z.string().optional().default(''),
  OWNER_ALERT_EMAIL: z.string().optional().default(''),
  OWNER_ALERT_PHONE: z.string().optional().default(''),
  APP_LATEST_VERSION: z.string().optional().default('1.6.0'),
  APP_LATEST_BUILD_CODE: z.coerce.number().int().positive().default(12),
  APP_MIN_SUPPORTED_BUILD_CODE: z.coerce.number().int().positive().default(4),
  APP_FORCE_UPDATE: z
    .string()
    .optional()
    .transform((v) => v === 'true'),
  APP_APK_URL: z
    .string()
    .optional()
    .default('https://github.com/VishalPandey31/FlipZo-UPi-----Cash-/releases/download/v1.6.0-build12/FlipZo-v1.6.0-build12.apk'),
  APP_RELEASE_NOTES: z
    .string()
    .optional()
    .default('v1.6.0 Build 12: Clean signed universal APK (Google Pixel, Android, JioPhone Next) + Primary Inbox Brevo OTP, Locked Profile Photo & Sequential Face Verification.'),
});

const parsed = envSchema.safeParse(process.env);
if (!parsed.success) {
  console.error('Invalid environment configuration:', parsed.error.flatten().fieldErrors);
  process.exit(1);
}

export const env = parsed.data;

const BUILTIN_FLIPZO_ORIGINS = [
  'https://flipzo.surge.sh',
  'https://flipzo-upicash.surge.sh',
];

export function isStrictExchangeMode(): boolean {
  if (process.env.FORCE_STRICT_EXCHANGE === 'true') return true;
  if (process.env.FORCE_STRICT_EXCHANGE === 'false') return false;
  if (env.NODE_ENV === 'test') return true;
  return Boolean(env.STRICT_EXCHANGE_GATES);
}

export function isAllowedOrigin(origin?: string): boolean {
  if (!origin) return true;
  if (env.NODE_ENV !== 'production') return true;
  const configured = env.CLIENT_URL.split(',')
    .map((o) => o.trim())
    .filter(Boolean);
  if (configured.includes(origin) || BUILTIN_FLIPZO_ORIGINS.includes(origin)) {
    return true;
  }
  if (/^https:\/\/[a-z0-9-]+--flipzo\.surge\.sh$/i.test(origin)) {
    return true;
  }
  return false;
}
