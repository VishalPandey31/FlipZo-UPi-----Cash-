# CashConnect — Security, Legal & Compliance Review Checklist

Complete and verify every item below with legal counsel and security engineering prior to public production launch.

## 1. Regulatory & Financial Scope Boundaries
- [x] **No Custody / No Escrow:** Platform never collects, pools, holds, transfers, or guarantees user funds.
- [x] **No Fake Settlement Verification:** Platform never accepts screenshots as settlement proof and never displays fake bank-verified screens.
- [x] **Self-Reported Confirmations Only:** UI and API responses explicitly label exchange confirmations as participant self-reported.
- [ ] **Legal Counsel Sign-Off:** Obtain local legal opinion on peer-to-peer cash/UPI coordination classification under RBI payment/intermediary guidelines and local KYC/AML thresholds.
- [ ] **Transaction Limits Review:** Calibrate `MIN_EXCHANGE_AMOUNT` / `MAX_EXCHANGE_AMOUNT` and daily velocity caps in `SystemSetting` to match compliance policy.

## 2. Authentication, Authorization & Session Security
- [x] Passwords hashed with `bcryptjs` (never stored or logged in plaintext).
- [x] Short-lived JWT access tokens (`15m`) + rotating `httpOnly` refresh token cookies (`Session` collection with server-side revocation).
- [x] Role enforcement (`USER`, `ADMIN`, `SUPPORT`) checked server-side on every request; public `/signup` hardcodes `role: 'USER'` regardless of client payload.
- [x] CSRF origin and double-submit cookie checks on cookie-based `refresh` and `logout` endpoints.
- [x] Password reset & email verification tokens stored hashed (SHA-256) with strict expiration windows.

## 3. Input Validation, Injection & Chat Guardrails
- [x] Zod schema validation on API request bodies and queries.
- [x] Recursive sanitization stripping MongoDB `$` operators, dot-notation keys, and `<script>` tags.
- [x] Sensitive payment credential redaction in chat (`redactSensitivePaymentInfo` masks UPI PINs, OTPs, card numbers, CVVs, and passwords).
- [x] Helmet security headers, strict CORS origin (`CLIENT_URL`), and tiered rate limiting (`generalApiLimiter`, `authLimiter`, `otpLimiter`, `requestCreationLimiter`).

## 4. Location & PII Privacy
- [x] Public profiles (`toPublicProfile`) never expose phone numbers, email addresses, blocked lists, or verification documents.
- [x] Discovery APIs return jittered/grid-rounded `approximateLocation` coordinates instead of exact user coordinates.
- [x] KYC documents (`uploads/kyc`) are excluded from static file serving; only `uploads/profiles` avatars are statically served.
- [x] Active exchange requests automatically expire (`expiresAt`), and notifications enforce a 60-day TTL retention index.

## 5. Auditability & Abuse Prevention
- [x] Immutable `AuditLog` entries recorded for signups, failed logins, match acceptances/cancellations, completions, disputes, user blocks/reports, and all admin actions.
- [x] Atomic conditional updates (`findOneAndUpdate`) prevent duplicate match acceptance and race conditions.
- [ ] Configure external log aggregation, SIEM alerting on `LOGIN_FAILED` / `EXCHANGE_DISPUTED` spikes, and encrypted cloud object storage (Cloudinary private authenticated delivery or S3 with KMS) for KYC files in production.
