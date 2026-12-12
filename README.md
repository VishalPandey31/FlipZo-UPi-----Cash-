# CashConnect

**Tagline:** *"Your Cash. Your Digital. Your Nearby Match."*

CashConnect is a full-stack hyperlocal peer-to-peer cash and digital payment (UPI) matching platform. It connects nearby users with opposite liquidity needs (`CASH_TO_UPI` and `UPI_TO_CASH`) in real time using geospatial queries, explainable match ranking, Socket.IO events, protected in-app chat, and dual-confirmation exchange completion.

> **Platform Role Disclaimer:** CashConnect is strictly a matching and coordination platform. It never collects, pools, holds, escrows, transfers, or guarantees customer funds, and self-reported confirmations do not certify bank/UPI settlement.

---

## Tech Stack

- **Frontend:** React 18, TypeScript, Vite, Tailwind CSS, Framer Motion, React Router, TanStack Query, React Hook Form + Zod, Socket.IO Client, Leaflet + React Leaflet (OpenStreetMap), Lucide Icons.
- **Backend:** Node.js, Express 5, TypeScript, MongoDB + Mongoose (2dsphere geospatial indexing), Socket.IO, JWT Access + HttpOnly Refresh Cookie Sessions, Bcryptjs, Zod, Helmet, Rate Limiting, Swagger/OpenAPI.
- **Optional Third-Party Adapters (with graceful local fallbacks):**
  - Redis (`REDIS_URL`) for caching (falls back to in-memory TTL cache)
  - Nodemailer SMTP (`SMTP_*`) for email verification & password reset (falls back to local dev log/preview)
  - Twilio (`OTP_PROVIDER=twilio`, `TWILIO_*`) for mobile OTPs (falls back to `mock` dev OTP)
  - Firebase Cloud Messaging (`FIREBASE_*`) for browser push (falls back to Socket.IO + in-app notifications)
  - Cloudinary (`CLOUDINARY_*`) for avatar & KYC storage (falls back to local `backend/uploads/`)

---

## Project Structure

```
.
├── backend/
│   ├── src/
│   │   ├── config/          # env.ts, db.ts, redis.ts, swagger.ts
│   │   ├── controllers/     # auth, profile, verification, request, match, chat, exchange, report, admin
│   │   ├── middleware/      # auth, validate, rateLimit, errorHandler
│   │   ├── models/          # User, Session, ExchangeRequest, Match, ExchangeRecord, Message, Notification, Report, VerificationSubmission, AuditLog, SystemSetting
│   │   ├── routes/          # Modular /api/* Express routers
│   │   ├── services/        # matchingService, notificationService, auditService, adapters
│   │   ├── socket/          # Authenticated Socket.IO server & rooms
│   │   ├── scripts/         # seed.ts (local dev demo accounts)
│   │   └── tests/           # Vitest + Supertest integration suite
├── frontend/
│   ├── src/
│   │   ├── components/      # AppShell, PublicLayout, NearbyMap, ProtectedRoute, StateViews
│   │   ├── context/         # AuthContext, SocketContext
│   │   ├── lib/             # api.ts (JWT refresh interceptor), format.ts
│   │   ├── pages/           # Public, Authenticated User App, and Admin Console
│   │   └── test/            # Vitest + React Testing Library suite
├── .env.example
├── SECURITY_AND_COMPLIANCE.md
└── package.json
```

---

## Local Setup & Installation

### 1. Prerequisites
- **Node.js** `>= 20.x` (tested on `v22.13.1`)
- **MongoDB** `>= 6.x` running locally (`mongodb://127.0.0.1:27017/cashconnect`) or a MongoDB Atlas URI.
  - *Quick Dev Fallback:* If MongoDB is not running locally, set `USE_IN_MEMORY_DB=true` in `backend/.env` to start an ephemeral in-memory MongoDB automatically.

### 2. Install Dependencies
```bash
npm install
npm --prefix backend install
npm --prefix frontend install
```

### 3. Configure Environment Variables
Copy `.env.example` to `backend/.env` (and optionally `frontend/.env` if overriding `VITE_API_URL`):
```bash
cp .env.example backend/.env
```
Update `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `CSRF_SECRET`, and `MONGODB_URI`.

### 4. Seed Local Development Data (Optional)
Seeds clearly labelled demo accounts (`arjun@cashconnect.local`, `priya@cashconnect.local`, `rohan@cashconnect.local`, `admin@cashconnect.local`, `support@cashconnect.local`, password `CashConnect@2026`):
```bash
npm run seed
```

### 5. Run Backend and Frontend
Start both servers concurrently:
```bash
npm run dev
```
Or run them individually:
```bash
# Terminal 1 - Backend API & Socket.IO (http://localhost:5000)
npm --prefix backend run dev

# Terminal 2 - Frontend Vite App (http://localhost:5173)
npm --prefix frontend run dev
```

---

## API Documentation & Health Check
- **Swagger / OpenAPI Docs:** `http://localhost:5000/api-docs`
- **Health Check:** `GET http://localhost:5000/api/health`

### API Groups
- `POST /api/auth/signup`, `login`, `refresh`, `logout`, `logout-all`, `forgot-password`, `reset-password`, `change-password`, `GET /sessions`
- `GET/PATCH /api/profile`, `POST /api/profile/avatar`, `POST /api/profile/fcm-token`
- `GET /api/users/dashboard`, `GET /api/users/:userId`, `POST/DELETE /api/users/:userId/block`
- `GET /api/verification/status`, `POST /phone/send`, `POST /phone/verify`, `POST /email/send`, `POST /email/verify`, `POST /identity`
- `POST/GET /api/requests`, `GET /api/requests/active`, `PATCH /api/requests/:id/radius`, `DELETE /api/requests/:id`
- `GET /api/matching/search/:requestId`, `POST /api/matching/invite`
- `GET /api/matches/invitations`, `GET /api/matches/active`, `GET /api/matches/:matchId`, `POST /accept`, `POST /reject`, `POST /cancel`, `PATCH /meetup`
- `GET/POST /api/chat/:matchId/messages`
- `GET /api/notifications`, `PATCH /api/notifications/:id/read`, `PATCH /api/notifications/read-all`
- `GET /api/exchanges/history`, `GET /api/exchanges/:exchangeId`, `PATCH /api/exchanges/:matchId/stage`, `POST /confirm`, `POST /dispute`
- `POST /api/reports`, `GET /api/reports/mine`
- `GET/PATCH/PUT /api/admin/*` (`overview`, `users`, `verifications`, `requests`, `matches`, `reports`, `disputes`, `suspicious`, `analytics`, `settings`)

---

## Running Tests & Production Build

```bash
# Run all backend & frontend tests
npm test

# Typecheck & build both backend and frontend
npm run build
```

---

## Credentials Needed for Full Production Integrations
1. `MONGODB_URI` — Managed MongoDB Atlas cluster (Replica Set recommended for multi-document transactions).
2. `REDIS_URL` — Managed Redis for distributed caching and rate-limiting.
3. `SMTP_HOST`, `SMTP_USER`, `SMTP_PASS` — Transactional email provider (SES, Postmark, SendGrid).
4. `OTP_PROVIDER=twilio`, `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_PHONE_NUMBER` — Live SMS OTPs.
5. `FIREBASE_*` & `VITE_FIREBASE_*` — Firebase Cloud Messaging web push notifications.
6. `CLOUDINARY_*` — Encrypted media/document storage.

---

## Deployment Checklist
1. Set `NODE_ENV=production`, `COOKIE_SECURE=true`, `COOKIE_SAME_SITE=strict` (or `lax` for subdomain), and strong 64+ character `JWT_*` & `CSRF_SECRET` values.
2. Put backend behind TLS/HTTPS reverse proxy (Nginx / Cloudflare / AWS ALB) with WebSocket upgrade headers enabled for `/socket.io`.
3. Build frontend (`npm --prefix frontend run build`) and serve static assets via CDN/Nginx with `VITE_API_URL` and `VITE_SOCKET_URL` pointing to your HTTPS API origin.
4. Set `USE_IN_MEMORY_DB=false` and connect to a replica-set MongoDB cluster with automated backups.
