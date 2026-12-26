import fs from 'fs';
import http from 'http';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import { createApp } from '../app.js';
import { ExchangeRecord } from '../models/ExchangeRecord.js';
import { ExchangeRequest } from '../models/ExchangeRequest.js';
import { Match } from '../models/Match.js';
import { User } from '../models/User.js';
import { expireStaleRequestsAndMatches } from '../services/matchingService.js';
import { hashPassword } from '../utils/security.js';

let mongo: MongoMemoryServer;
let app: ReturnType<typeof createApp>;

beforeAll(async () => {
  const localMongod = 'C:\\Program Files\\MongoDB\\Server\\8.2\\bin\\mongod.exe';
  mongo = await MongoMemoryServer.create(
    fs.existsSync(localMongod) ? { binary: { systemBinary: localMongod } } : undefined
  );
  await mongoose.connect(mongo.getUri(), { autoIndex: true });
  await ExchangeRequest.syncIndexes();
  await User.syncIndexes();
  app = createApp();
});

afterAll(async () => {
  await mongoose.disconnect();
  await mongo.stop();
});

beforeEach(async () => {
  const collections = mongoose.connection.collections;
  for (const key of Object.keys(collections)) {
    await collections[key].deleteMany({});
  }
});

async function signupUser(overrides: {
  name: string;
  email: string;
  phone: string;
  password?: string;
}) {
  const res = await request(app).post('/api/auth/signup').send({
    name: overrides.name,
    email: overrides.email,
    phone: overrides.phone,
    password: overrides.password || 'StrongPass@123',
  });
  return {
    token: res.body.data.accessToken as string,
    user: res.body.data.user as { id: string; role: string },
    res,
  };
}

let imgSeq = 0;
function makeTestImageDataUrl(label: string): string {
  imgSeq += 1;
  const payload = Buffer.from(`FLIPZO-LIVE-IMAGE-PAYLOAD-${imgSeq}-${label}-${Date.now()}`).toString('base64');
  return `data:image/jpeg;base64,${payload}`;
}

async function satisfyPreConfirmGates(
  matchId: string,
  cashGiverToken: string,
  upiSenderToken: string
): Promise<{ cashGiverChallenge: string; upiSenderChallenge: string }> {
  await request(app)
    .post(`/api/exchanges/${matchId}/face-check`)
    .set('Authorization', `Bearer ${cashGiverToken}`)
    .send({ imageDataUrl: makeTestImageDataUrl('face-cg') });
  await request(app)
    .post(`/api/exchanges/${matchId}/face-check`)
    .set('Authorization', `Bearer ${upiSenderToken}`)
    .send({ imageDataUrl: makeTestImageDataUrl('face-us') });

  await request(app)
    .post(`/api/exchanges/${matchId}/proofs`)
    .set('Authorization', `Bearer ${cashGiverToken}`)
    .send({
      proofType: 'UPI_SCREEN_PHOTO',
      captureMode: 'LIVE_CAMERA',
      imageDataUrl: makeTestImageDataUrl('upi-screen'),
    });
  await request(app)
    .post(`/api/exchanges/${matchId}/proofs`)
    .set('Authorization', `Bearer ${cashGiverToken}`)
    .send({
      proofType: 'CASH_HANDOVER_CROSS_PHOTO',
      captureMode: 'LIVE_CAMERA',
      imageDataUrl: makeTestImageDataUrl('cash-handover'),
    });
  await request(app)
    .post(`/api/exchanges/${matchId}/proofs`)
    .set('Authorization', `Bearer ${upiSenderToken}`)
    .send({
      proofType: 'UPI_RECEIPT_SCREENSHOT',
      captureMode: 'SCREENSHOT_UPLOAD',
      imageDataUrl: makeTestImageDataUrl('upi-receipt'),
    });
  await request(app)
    .post(`/api/exchanges/${matchId}/proofs`)
    .set('Authorization', `Bearer ${upiSenderToken}`)
    .send({
      proofType: 'CASH_RECEIVED_LIVE_PHOTO',
      captureMode: 'LIVE_CAMERA',
      imageDataUrl: makeTestImageDataUrl('cash-received'),
    });

  await request(app)
    .post(`/api/exchanges/${matchId}/accept-risk`)
    .set('Authorization', `Bearer ${cashGiverToken}`);
  await request(app)
    .post(`/api/exchanges/${matchId}/accept-risk`)
    .set('Authorization', `Bearer ${upiSenderToken}`);

  const chCg = await request(app)
    .post(`/api/exchanges/${matchId}/biometric-challenge`)
    .set('Authorization', `Bearer ${cashGiverToken}`);
  const chUs = await request(app)
    .post(`/api/exchanges/${matchId}/biometric-challenge`)
    .set('Authorization', `Bearer ${upiSenderToken}`);

  return {
    cashGiverChallenge: chCg.body.data.challenge as string,
    upiSenderChallenge: chUs.body.data.challenge as string,
  };
}

describe('CashConnect Backend Integration Tests', () => {
  it('1. Authentication & Role Escalation Protection: signup always forces role=USER and enforces password/auth', async () => {
    const signupRes = await request(app).post('/api/auth/signup').send({
      name: 'Attempt Admin',
      email: 'hacker@test.local',
      phone: '+919900112233',
      password: 'StrongPass@123',
      role: 'ADMIN', // Must be ignored
    });

    expect(signupRes.status).toBe(201);
    expect(signupRes.body.data.user.role).toBe('USER');
    const token = signupRes.body.data.accessToken;

    // Ordinary user must be forbidden from admin endpoints
    const adminRes = await request(app)
      .get('/api/admin/overview')
      .set('Authorization', `Bearer ${token}`);
    expect(adminRes.status).toBe(403);

    // Unauthenticated access rejected
    const unauthRes = await request(app).get('/api/profile');
    expect(unauthRes.status).toBe(401);
  });

  it('2. Admin Authorization: ADMIN role can access overview and suspend user with audit log', async () => {
    const adminDoc = await User.create({
      name: 'Admin Tester',
      email: 'admin@test.local',
      phone: '+919900000000',
      passwordHash: await hashPassword('StrongPass@123'),
      role: 'ADMIN',
    });
    const loginRes = await request(app).post('/api/auth/login').send({
      identifier: adminDoc.email,
      password: 'StrongPass@123',
    });
    expect(loginRes.status).toBe(200);
    const adminToken = loginRes.body.data.accessToken;

    const regular = await signupUser({
      name: 'Regular User',
      email: 'reg@test.local',
      phone: '+919900000001',
    });

    const overviewRes = await request(app)
      .get('/api/admin/overview')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(overviewRes.status).toBe(200);
    expect(overviewRes.body.data.metrics.registeredUsers).toBe(2);

    const suspendRes = await request(app)
      .patch(`/api/admin/users/${regular.user.id}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ accountStatus: 'SUSPENDED', reason: 'Test suspension' });
    expect(suspendRes.status).toBe(200);
    expect(suspendRes.body.data.user.accountStatus).toBe('SUSPENDED');
  });

  it('3. Opposite-Direction, Amount Compatibility, and Geospatial Matching Rules', async () => {
    const cashUser = await signupUser({
      name: 'Cash Holder',
      email: 'cash@test.local',
      phone: '+919800000001',
    });
    const exactUpiUser = await signupUser({
      name: 'Exact UPI Holder',
      email: 'upi1@test.local',
      phone: '+919800000002',
    });
    const partialUpiUser = await signupUser({
      name: 'Partial UPI Holder',
      email: 'upi2@test.local',
      phone: '+919800000003',
    });
    const farUpiUser = await signupUser({
      name: 'Far UPI Holder',
      email: 'upifar@test.local',
      phone: '+919800000004',
    });
    const sameDirUser = await signupUser({
      name: 'Same Direction Cash',
      email: 'cash2@test.local',
      phone: '+919800000005',
    });

    // Exact UPI user at ~0.5km from Indiranagar
    await request(app)
      .post('/api/requests')
      .set('Authorization', `Bearer ${exactUpiUser.token}`)
      .send({
        direction: 'UPI_TO_CASH',
        amount: 1000,
        allowPartialMatch: false,
        latitude: 12.979,
        longitude: 77.645,
        areaLabel: 'Indiranagar East',
        searchRadiusKm: 5,
      });

    // Different amount (500) without partial match opt-in -> MUST NOT match cashUser (1000)
    await request(app)
      .post('/api/requests')
      .set('Authorization', `Bearer ${partialUpiUser.token}`)
      .send({
        direction: 'UPI_TO_CASH',
        amount: 500,
        allowPartialMatch: false,
        latitude: 12.9785,
        longitude: 77.642,
        areaLabel: 'Indiranagar Center',
        searchRadiusKm: 5,
      });

    // Far user (~18km away in Electronic City) -> MUST NOT match within 5km radius
    await request(app)
      .post('/api/requests')
      .set('Authorization', `Bearer ${farUpiUser.token}`)
      .send({
        direction: 'UPI_TO_CASH',
        amount: 1000,
        allowPartialMatch: false,
        latitude: 12.8452,
        longitude: 77.6602,
        areaLabel: 'Electronic City',
        searchRadiusKm: 5,
      });

    // Same direction (CASH_TO_UPI) -> MUST NOT match
    await request(app)
      .post('/api/requests')
      .set('Authorization', `Bearer ${sameDirUser.token}`)
      .send({
        direction: 'CASH_TO_UPI',
        amount: 1000,
        allowPartialMatch: false,
        latitude: 12.9784,
        longitude: 77.6412,
        areaLabel: 'Indiranagar',
        searchRadiusKm: 5,
      });

    // Now Cash Holder searches for 1000 CASH_TO_UPI within 5km
    const searchRes = await request(app)
      .post('/api/requests')
      .set('Authorization', `Bearer ${cashUser.token}`)
      .send({
        direction: 'CASH_TO_UPI',
        amount: 1000,
        allowPartialMatch: true,
        minimumMatchAmount: 500,
        latitude: 12.9784,
        longitude: 77.6412,
        areaLabel: 'Indiranagar 100ft Rd',
        searchRadiusKm: 5,
      });

    expect(searchRes.status).toBe(201);
    const candidates = searchRes.body.data.candidates as Array<{
      user: { name: string };
      agreedAmount: number;
      etaMinutes: number;
      geohashCell: string;
      approximateLocation: [number, number];
    }>;

    // Only Exact UPI Holder matches! (partialUpiUser had allowPartialMatch=false, farUpiUser > 5km, sameDirUser same direction)
    expect(candidates).toHaveLength(1);
    expect(candidates[0].user.name).toBe('Exact UPI Holder');
    expect(candidates[0].agreedAmount).toBe(1000);
    expect(candidates[0].etaMinutes).toBeGreaterThanOrEqual(2);
    expect(candidates[0].geohashCell).toHaveLength(6);
    // Exact coordinates (77.645, 12.979) should be approximated/masked
    expect(candidates[0].approximateLocation).toBeDefined();
    expect(searchRes.body.data.dispatchTelemetry.geohashCell).toHaveLength(6);
    expect(searchRes.body.data.dispatchTelemetry.compatibleCount).toBe(1);
  });

  it('4. Race-Condition & Duplicate Acceptance Prevention: concurrent acceptances only succeed once', async () => {
    const reqUser = await signupUser({
      name: 'Requester',
      email: 'req@test.local',
      phone: '+919700000001',
    });
    const recUser1 = await signupUser({
      name: 'Receiver 1',
      email: 'rec1@test.local',
      phone: '+919700000002',
    });
    const recUser2 = await signupUser({
      name: 'Receiver 2',
      email: 'rec2@test.local',
      phone: '+919700000003',
    });

    const r1 = await request(app)
      .post('/api/requests')
      .set('Authorization', `Bearer ${recUser1.token}`)
      .send({
        direction: 'UPI_TO_CASH',
        amount: 1500,
        latitude: 12.9784,
        longitude: 77.6412,
        searchRadiusKm: 5,
      });
    const r2 = await request(app)
      .post('/api/requests')
      .set('Authorization', `Bearer ${recUser2.token}`)
      .send({
        direction: 'UPI_TO_CASH',
        amount: 1500,
        latitude: 12.9785,
        longitude: 77.6415,
        searchRadiusKm: 5,
      });

    const mainReq = await request(app)
      .post('/api/requests')
      .set('Authorization', `Bearer ${reqUser.token}`)
      .send({
        direction: 'CASH_TO_UPI',
        amount: 1500,
        latitude: 12.9784,
        longitude: 77.6412,
        searchRadiusKm: 5,
      });

    const mainReqId = mainReq.body.data.request.id;

    // Invite both receivers
    const inv1 = await request(app)
      .post('/api/matching/invite')
      .set('Authorization', `Bearer ${reqUser.token}`)
      .send({ requesterRequestId: mainReqId, targetRequestId: r1.body.data.request.id });
    const inv2 = await request(app)
      .post('/api/matching/invite')
      .set('Authorization', `Bearer ${reqUser.token}`)
      .send({ requesterRequestId: mainReqId, targetRequestId: r2.body.data.request.id });

    const matchId1 = inv1.body.data.match.id;
    const matchId2 = inv2.body.data.match.id;

    // Both accept concurrently
    const [acc1, acc2] = await Promise.all([
      request(app)
        .post(`/api/matches/${matchId1}/accept`)
        .set('Authorization', `Bearer ${recUser1.token}`),
      request(app)
        .post(`/api/matches/${matchId2}/accept`)
        .set('Authorization', `Bearer ${recUser2.token}`),
    ]);

    const statuses = [acc1.status, acc2.status].sort();
    expect(statuses).toEqual([200, 409]);

    // Duplicate accept on same match must also fail with 409
    const dupRes = await request(app)
      .post(`/api/matches/${matchId1}/accept`)
      .set('Authorization', `Bearer ${recUser1.token}`);
    expect(dupRes.status).toBe(409);
  });

  it('5. Match Expiration: expired pending invitations cannot be accepted', async () => {
    const u1 = await signupUser({ name: 'U1', email: 'u1@test.local', phone: '+919600000001' });
    const u2 = await signupUser({ name: 'U2', email: 'u2@test.local', phone: '+919600000002' });

    const req2 = await request(app)
      .post('/api/requests')
      .set('Authorization', `Bearer ${u2.token}`)
      .send({
        direction: 'UPI_TO_CASH',
        amount: 2000,
        latitude: 12.9784,
        longitude: 77.6412,
        searchRadiusKm: 5,
      });

    const req1 = await request(app)
      .post('/api/requests')
      .set('Authorization', `Bearer ${u1.token}`)
      .send({
        direction: 'CASH_TO_UPI',
        amount: 2000,
        latitude: 12.9784,
        longitude: 77.6412,
        searchRadiusKm: 5,
      });

    const inv = await request(app)
      .post('/api/matching/invite')
      .set('Authorization', `Bearer ${u1.token}`)
      .send({
        requesterRequestId: req1.body.data.request.id,
        targetRequestId: req2.body.data.request.id,
      });

    const matchId = inv.body.data.match.id;
    await Match.updateOne({ _id: matchId }, { $set: { expiresAt: new Date(Date.now() - 1000) } });
    await expireStaleRequestsAndMatches();

    const acceptExpired = await request(app)
      .post(`/api/matches/${matchId}/accept`)
      .set('Authorization', `Bearer ${u2.token}`);
    expect(acceptExpired.status).toBe(409);
  });

  it('6. Chat Authorization, Credential Redaction, Dual Confirmation & Dispute Flow', async () => {
    const a = await signupUser({ name: 'Alice', email: 'alice@test.local', phone: '+919500000001' });
    const b = await signupUser({ name: 'Bob', email: 'bob@test.local', phone: '+919500000002' });
    const outsider = await signupUser({
      name: 'Outsider',
      email: 'out@test.local',
      phone: '+919500000003',
    });

    const reqB = await request(app)
      .post('/api/requests')
      .set('Authorization', `Bearer ${b.token}`)
      .send({
        direction: 'UPI_TO_CASH',
        amount: 1000,
        latitude: 12.9784,
        longitude: 77.6412,
        searchRadiusKm: 5,
      });
    const reqA = await request(app)
      .post('/api/requests')
      .set('Authorization', `Bearer ${a.token}`)
      .send({
        direction: 'CASH_TO_UPI',
        amount: 1000,
        latitude: 12.9784,
        longitude: 77.6412,
        searchRadiusKm: 5,
      });

    const inv = await request(app)
      .post('/api/matching/invite')
      .set('Authorization', `Bearer ${a.token}`)
      .send({
        requesterRequestId: reqA.body.data.request.id,
        targetRequestId: reqB.body.data.request.id,
      });
    const matchId = inv.body.data.match.id;

    await request(app)
      .post(`/api/matches/${matchId}/accept`)
      .set('Authorization', `Bearer ${b.token}`);

    // Outsider CANNOT read or post in chat
    const outRead = await request(app)
      .get(`/api/chat/${matchId}/messages`)
      .set('Authorization', `Bearer ${outsider.token}`);
    expect(outRead.status).toBe(403);

    // Participant message redacts UPI PIN / OTP
    const chatRes = await request(app)
      .post(`/api/chat/${matchId}/messages`)
      .set('Authorization', `Bearer ${a.token}`)
      .send({ message: 'Meet at metro gate. My upi pin is 123456' });
    expect(chatRes.status).toBe(201);
    expect(chatRes.body.data.message.redacted).toBe(true);
    expect(chatRes.body.data.message.message).not.toContain('123456');

    // Confirming BEFORE verifying 4-digit Rapido Meetup OTP must be blocked
    const prematureConf = await request(app)
      .post(`/api/exchanges/${matchId}/confirm`)
      .set('Authorization', `Bearer ${a.token}`)
      .send({ statement: 'Premature confirmation' });
    expect(prematureConf.status).toBe(400);

    // Requester retrieves 4-digit Meetup OTP; Receiver verifies it face-to-face
    const matchAsReq = await request(app)
      .get(`/api/matches/${matchId}`)
      .set('Authorization', `Bearer ${a.token}`);
    const meetupOtpCode = matchAsReq.body.data.match.meetupOtpCode as string;
    expect(meetupOtpCode).toMatch(/^\d{4}$/);

    const matchAsRec = await request(app)
      .get(`/api/matches/${matchId}`)
      .set('Authorization', `Bearer ${b.token}`);
    expect(matchAsRec.body.data.match.meetupOtpCode).toBeUndefined();

    const otpVerifyRes = await request(app)
      .post(`/api/matches/${matchId}/verify-meetup-otp`)
      .set('Authorization', `Bearer ${b.token}`)
      .send({ otp: meetupOtpCode });
    expect(otpVerifyRes.status).toBe(200);
    expect(otpVerifyRes.body.data.meetupOtpVerified).toBe(true);

    // Check Safe Midpoint Spots endpoint
    const spotsRes = await request(app)
      .get(`/api/matches/${matchId}/safe-spots`)
      .set('Authorization', `Bearer ${a.token}`);
    expect(spotsRes.status).toBe(200);
    expect(spotsRes.body.data.spots.length).toBeGreaterThanOrEqual(1);
    expect(spotsRes.body.data.spots[0].mapsUrl).toContain('google.com/maps');

    // Complete mutual face check, 4 cross-capture proofs, and single-use biometric challenges
    const bio6 = await satisfyPreConfirmGates(matchId, a.token, b.token);

    // Single confirmation with UPI UTR reference keeps status COMPLETION_PENDING
    const confA = await request(app)
      .post(`/api/exchanges/${matchId}/confirm`)
      .set('Authorization', `Bearer ${a.token}`)
      .send({
        statement: 'I have handed over ₹1,000 cash.',
        rating: 5,
        upiReference: '412398765432',
        riskDisclaimerAccepted: true,
        biometricChallenge: bio6.cashGiverChallenge,
        biometricMethod: 'MOBILE_BIOMETRIC',
        biometricAttestationToken: 'bio-att-alice-test-6',
      });
    expect(confA.status).toBe(200);
    expect(confA.body.data.exchangeRecord.completionStatus).toBe('COMPLETION_PENDING');

    // Second confirmation completes exchange
    const confB = await request(app)
      .post(`/api/exchanges/${matchId}/confirm`)
      .set('Authorization', `Bearer ${b.token}`)
      .send({
        statement: 'I confirm receiving ₹1,000 cash and sending UPI.',
        rating: 5,
        riskDisclaimerAccepted: true,
        biometricChallenge: bio6.upiSenderChallenge,
        biometricMethod: 'WEBAUTHN_PLATFORM',
        biometricAttestationToken: 'webauthn-bob-test-6',
      });
    expect(confB.status).toBe(200);
    expect(confB.body.data.exchangeRecord.completionStatus).toBe('COMPLETED');

    // Test dispute creation on a second match
    const reqB2 = await request(app)
      .post('/api/requests')
      .set('Authorization', `Bearer ${b.token}`)
      .send({
        direction: 'UPI_TO_CASH',
        amount: 500,
        latitude: 12.9784,
        longitude: 77.6412,
        searchRadiusKm: 5,
      });
    const reqA2 = await request(app)
      .post('/api/requests')
      .set('Authorization', `Bearer ${a.token}`)
      .send({
        direction: 'CASH_TO_UPI',
        amount: 500,
        latitude: 12.9784,
        longitude: 77.6412,
        searchRadiusKm: 5,
      });
    const inv2 = await request(app)
      .post('/api/matching/invite')
      .set('Authorization', `Bearer ${a.token}`)
      .send({
        requesterRequestId: reqA2.body.data.request.id,
        targetRequestId: reqB2.body.data.request.id,
      });
    const matchId2 = inv2.body.data.match.id;
    await request(app)
      .post(`/api/matches/${matchId2}/accept`)
      .set('Authorization', `Bearer ${b.token}`);

    const dispRes = await request(app)
      .post(`/api/exchanges/${matchId2}/dispute`)
      .set('Authorization', `Bearer ${a.token}`)
      .send({
        reason: 'PAYMENT_DISPUTE',
        description: 'Counterparty UPI transfer did not arrive in my bank app.',
      });
    expect(dispRes.status).toBe(201);
    expect(dispRes.body.data.exchangeRecord.completionStatus).toBe('DISPUTED');
    expect(dispRes.body.data.exchangeRecord.disputeStatus).toBe('OPEN');

    const dbRec = await ExchangeRecord.findOne({ matchId: matchId2 });
    expect(dbRec?.disputeStatus).toBe('OPEN');
  });

  it('7. FlipZo AI Concierge: discovers wider-radius real matches and gracefully closes when none exist', async () => {
    const u1 = await signupUser({ name: 'AI User 1', email: 'ai1@test.local', phone: '+919400000001' });
    const u2 = await signupUser({ name: 'AI User 2', email: 'ai2@test.local', phone: '+919400000002' });

    // U1 creates request with narrow 1km radius
    await request(app)
      .post('/api/requests')
      .set('Authorization', `Bearer ${u1.token}`)
      .send({
        direction: 'CASH_TO_UPI',
        amount: 1000,
        latitude: 12.9784,
        longitude: 77.6412,
        searchRadiusKm: 1,
      });

    // No opposite request exists yet -> AI checks wider radii and replies "try sometime later" + "thank you"
    const noMatchAi = await request(app)
      .post('/api/ai/concierge')
      .set('Authorization', `Bearer ${u1.token}`)
      .send({
        channel: 'VOICE_CALL',
        message: 'Check nearby match for me',
      });

    expect(noMatchAi.status).toBe(200);
    expect(noMatchAi.body.data.matchFound).toBe(false);
    expect(noMatchAi.body.data.suggestEndCall).toBe(true);
    expect(noMatchAi.body.data.reply.toLowerCase()).toContain('try sometime later');
    expect(noMatchAi.body.data.reply.toLowerCase()).toContain('thank you');

    // Now U2 creates a compatible request ~3.2 km away (outside U1's 1km, inside AI's expanded 5km scan)
    await request(app)
      .post('/api/requests')
      .set('Authorization', `Bearer ${u2.token}`)
      .send({
        direction: 'UPI_TO_CASH',
        amount: 1000,
        latitude: 12.952,
        longitude: 77.6412,
        areaLabel: 'Koramangala North',
        searchRadiusKm: 5,
      });

    const foundAi = await request(app)
      .post('/api/ai/concierge')
      .set('Authorization', `Bearer ${u1.token}`)
      .send({
        channel: 'CHAT',
        message: 'Check again please',
      });

    expect(foundAi.status).toBe(200);
    expect(foundAi.body.data.matchFound).toBe(true);
    expect(foundAi.body.data.candidates.length).toBe(1);
    expect(foundAi.body.data.candidates[0].user.name).toBe('AI User 2');
  });

  it('8. Rapido-Style Nearby Peer Discovery, Broadcast Accept & 4-Digit Meetup OTP Verification', async () => {
    const me = await signupUser({ name: 'Vishal', email: 'vishal@test.local', phone: '+919300000001' });
    const friend1 = await signupUser({ name: 'Dost 1', email: 'dost1@test.local', phone: '+919300000002' });
    const friend2 = await signupUser({ name: 'Dost 2', email: 'dost2@test.local', phone: '+919300000003' });

    // Friends only open the app & send live GPS heartbeat (NO ExchangeRequest created)
    await request(app)
      .post('/api/users/location')
      .set('Authorization', `Bearer ${friend1.token}`)
      .send({ latitude: 12.9785, longitude: 77.6414, areaLabel: 'Near Metro' });

    await request(app)
      .post('/api/users/location')
      .set('Authorization', `Bearer ${friend2.token}`)
      .send({ latitude: 12.9786, longitude: 77.6415, areaLabel: 'Near Metro' });

    // Requester has ₹5,000 cash and searches for nearby UPI peer
    const reqRes = await request(app)
      .post('/api/requests')
      .set('Authorization', `Bearer ${me.token}`)
      .send({
        direction: 'CASH_TO_UPI',
        amount: 5000,
        latitude: 12.9784,
        longitude: 77.6412,
        areaLabel: 'Indiranagar Metro',
        searchRadiusKm: 2,
      });

    expect(reqRes.status).toBe(201);
    expect(reqRes.body.data.nearbyPeers.length).toBe(2);
    const reqId = reqRes.body.data.request.id as string;

    // Friend 1 checks nearby broadcasts and sees the Rapido prompt
    const broadcastsRes = await request(app)
      .get('/api/requests/nearby-broadcasts')
      .set('Authorization', `Bearer ${friend1.token}`);
    expect(broadcastsRes.status).toBe(200);
    expect(broadcastsRes.body.data.broadcasts.length).toBe(1);
    expect(broadcastsRes.body.data.broadcasts[0].headline).toContain('5,000');

    // Both friends try to accept concurrently -> only 1 succeeds atomically!
    const [acc1, acc2] = await Promise.all([
      request(app)
        .post(`/api/requests/${reqId}/accept-broadcast`)
        .set('Authorization', `Bearer ${friend1.token}`)
        .send({ latitude: 12.9785, longitude: 77.6414 }),
      request(app)
        .post(`/api/requests/${reqId}/accept-broadcast`)
        .set('Authorization', `Bearer ${friend2.token}`)
        .send({ latitude: 12.9786, longitude: 77.6415 }),
    ]);

    expect([acc1.status, acc2.status].sort()).toEqual([200, 409]);
    const winner = acc1.status === 200 ? { token: friend1.token, res: acc1 } : { token: friend2.token, res: acc2 };
    const matchId = winner.res.body.data.match.id as string;

    // Requester reads 4-digit Meetup OTP; wrong OTP fails, right OTP verifies
    const matchDetail = await request(app)
      .get(`/api/matches/${matchId}`)
      .set('Authorization', `Bearer ${me.token}`);
    const otp = matchDetail.body.data.match.meetupOtpCode as string;
    expect(otp).toMatch(/^\d{4}$/);

    const wrongOtp = otp === '9999' ? '1111' : '9999';
    const badVerify = await request(app)
      .post(`/api/matches/${matchId}/verify-meetup-otp`)
      .set('Authorization', `Bearer ${winner.token}`)
      .send({ otp: wrongOtp });
    expect(badVerify.status).toBe(400);

    const goodVerify = await request(app)
      .post(`/api/matches/${matchId}/verify-meetup-otp`)
      .set('Authorization', `Bearer ${winner.token}`)
      .send({ otp });
    expect(goodVerify.status).toBe(200);
    expect(goodVerify.body.data.meetupOtpVerified).toBe(true);
  });

  it('9. Rapido-Style Mobile OTP Signup & Login: creates phone-verified user without requiring email', async () => {
    const send1 = await request(app).post('/api/auth/otp/send').send({ phone: '9876500001' });
    expect(send1.status).toBe(200);
    expect(send1.body.data.isNewUser).toBe(true);
    const otp1 = send1.body.data.devOtp as string;
    expect(otp1).toMatch(/^\d{6}$/);

    // New user must provide name
    const missingName = await request(app)
      .post('/api/auth/otp/verify')
      .send({ phone: '9876500001', otp: otp1 });
    expect(missingName.status).toBe(400);

    // Valid new user OTP verify creates phone-verified account
    const verify1 = await request(app)
      .post('/api/auth/otp/verify')
      .send({ phone: '9876500001', otp: otp1, name: 'Mobile Dost' });
    expect(verify1.status).toBe(200);
    expect(verify1.body.data.accessToken).toBeTruthy();
    expect(verify1.body.data.user.verificationStatus.phoneVerified).toBe(true);
    expect(verify1.body.data.user.role).toBe('USER');

    // Second login for existing phone with leading 0 sets isNewUser: false and logs in without name
    const send2 = await request(app).post('/api/auth/otp/send').send({ phone: '09876500001' });
    expect(send2.status).toBe(200);
    expect(send2.body.data.phone).toBe('+919876500001');
    expect(send2.body.data.isNewUser).toBe(false);
    const verify2 = await request(app)
      .post('/api/auth/otp/verify')
      .send({ phone: '9876500001', otp: send2.body.data.devOtp });
    expect(verify2.status).toBe(200);
    expect(verify2.body.data.user.name).toBe('Mobile Dost');

    // Brute-force lockout after 5 wrong OTP attempts
    await request(app).post('/api/auth/otp/send').send({ phone: '9876500002' });
    for (let i = 0; i < 5; i++) {
      const bad = await request(app)
        .post('/api/auth/otp/verify')
        .send({ phone: '9876500002', otp: '000000', name: 'Attacker' });
      expect(bad.status).toBe(400);
    }
    const locked = await request(app)
      .post('/api/auth/otp/verify')
      .send({ phone: '9876500002', otp: '000000', name: 'Attacker' });
    expect(locked.status).toBe(429);
  });

  it('10. Help Center Callback Request & Purpose-Aware AI Support Resolution', async () => {
    const user = await signupUser({
      name: 'Help Caller',
      email: 'caller@test.local',
      phone: '+919876500099',
    });

    // 1. Raise a callback request for VERIFICATION_HELP (also verify leading-0 normalization -> +91)
    const callReqRes = await request(app)
      .post('/api/ai/call/request')
      .set('Authorization', `Bearer ${user.token}`)
      .send({
        phone: '09876500099',
        purpose: 'VERIFICATION_HELP',
        language: 'HINGLISH',
      });

    expect(callReqRes.status).toBe(201);
    expect(callReqRes.body.data.callRequest.phone).toBe('+919876500099');
    const callId = callReqRes.body.data.callRequest.id as string;
    expect(callReqRes.body.data.callRequest.status).toBe('RINGING');

    // Poll call record status via GET /api/ai/call/:callId
    const pollRes = await request(app).get(`/api/ai/call/${callId}`);
    expect(pollRes.status).toBe(200);
    expect(pollRes.body.data.callRequest.id).toBe(callId);
    expect(pollRes.body.data.callRequest.status).toBe('RINGING');

    // Initial Twilio TwiML pickup presents IVR 1/2/3 menu
    const ivrMenuRes = await request(app).post(`/api/ai/call/twiml?callId=${callId}`);
    expect(ivrMenuRes.status).toBe(200);
    expect(ivrMenuRes.text).toContain('input="dtmf speech"');
    expect(ivrMenuRes.text).toContain('For English, press 1. Hindi ke liye 2 dabayein. Marathi sathi 3 daba.');

    // Pressing 3 selects Marathi respectfully
    const marathiRes = await request(app)
      .post(`/api/ai/call/twiml?callId=${callId}`)
      .send({ Digits: '3' });
    expect(marathiRes.status).toBe(200);
    expect(marathiRes.text).toContain('मराठी');

    // Twilio TwiML webhook returns valid XML and resolves real user DB context
    const twimlRes = await request(app)
      .post(`/api/ai/call/twiml?callId=${callId}&purpose=VERIFICATION_HELP&lang=HINGLISH`)
      .send({ SpeechResult: 'Check my verification status' });
    expect(twimlRes.status).toBe(200);
    expect(twimlRes.headers['content-type']).toContain('xml');
    expect(twimlRes.text).toContain('<Response>');
    expect(twimlRes.text).toContain('UNVERIFIED');

    // Twilio status callback webhook transitions status to COMPLETED
    const cbRes = await request(app)
      .post(`/api/ai/call/twilio-status?callId=${callId}`)
      .send({ CallStatus: 'completed' });
    expect(cbRes.status).toBe(204);
    const afterCb = await request(app).get(`/api/ai/call/${callId}`);
    expect(afterCb.body.data.callRequest.status).toBe('COMPLETED');

    // 2. Manual call status update
    const patchRes = await request(app)
      .patch(`/api/ai/call/${callId}`)
      .send({ status: 'CONNECTED' });
    expect(patchRes.status).toBe(200);
    expect(patchRes.body.data.callRequest.status).toBe('CONNECTED');

    // 3. AI responds using user's real DB verification status
    const aiTurn = await request(app)
      .post('/api/ai/concierge')
      .set('Authorization', `Bearer ${user.token}`)
      .send({
        channel: 'VOICE_CALL',
        purpose: 'VERIFICATION_HELP',
        language: 'HINGLISH',
        message: 'Check my verification status',
      });
    expect(aiTurn.status).toBe(200);
    expect(aiTurn.body.data.intent).toBe('PURPOSE_RESOLVED');
    expect(aiTurn.body.data.reply).toContain('UNVERIFIED');
  });

  it('11. Live Mid-Call AI Voice Agent Tooling: finds nearby peers & sends real match invite on ongoing call', async () => {
    const caller = await signupUser({
      name: 'Voice Caller',
      email: 'voicecaller@test.local',
      phone: '+919876511101',
    });
    const peer = await signupUser({
      name: 'Cash Peer Koramangala',
      email: 'korm@test.local',
      phone: '+919876511102',
    });

    // Peer opens a UPI_TO_CASH request 6km away
    const peerReq = await request(app)
      .post('/api/requests')
      .set('Authorization', `Bearer ${peer.token}`)
      .send({
        direction: 'UPI_TO_CASH',
        amount: 2000,
        latitude: 12.9352,
        longitude: 77.6271,
        areaLabel: 'Koramangala',
        searchRadiusKm: 10,
      });
    expect(peerReq.status).toBe(201);

    // Caller raises AI Call request for NO_MATCH_FOUND
    const callRes = await request(app)
      .post('/api/ai/call/request')
      .set('Authorization', `Bearer ${caller.token}`)
      .send({
        phone: '+919876511101',
        purpose: 'NO_MATCH_FOUND',
        language: 'HINGLISH',
      });
    expect(callRes.status).toBe(201);
    const callId = callRes.body.data.callRequest.id as string;

    // 1. Mid-call AI tool expands & searches wider radius via Bolna/REST tool endpoint
    const toolBroadcast = await request(app).post('/api/ai/call/tool').send({
      action: 'broadcast_and_notify_peers',
      callId,
      direction: 'CASH_TO_UPI',
      amount: 2000,
      area: 'Indiranagar',
      radiusKm: 10,
    });
    expect(toolBroadcast.status).toBe(200);
    expect(toolBroadcast.body.data.matchFound).toBe(true);
    expect(toolBroadcast.body.data.spokenSummary).toContain('Cash Peer Koramangala');

    // 2. Vapi mid-call tool-calls webhook triggers send_match_invitation live during the call
    const vapiToolRes = await request(app)
      .post(`/api/ai/call/vapi-webhook?callId=${callId}`)
      .send({
        message: {
          type: 'tool-calls',
          call: { id: 'vapi-call-99', metadata: { callId } },
          toolCallList: [
            {
              id: 'tc-1',
              name: 'send_match_invitation',
              arguments: { targetRequestId: peerReq.body.data.request.id },
            },
          ],
        },
      });
    expect(vapiToolRes.status).toBe(200);
    expect(vapiToolRes.body.results[0].toolCallId).toBe('tc-1');
    expect(vapiToolRes.body.results[0].result).toContain('Match invitation sent successfully');
  });

  it('12. Anti-fraud hardening: trust-tier cap, duplicate UTR block, open-dispute hold, and 3-flag auto-suspend', async () => {
    const alice = await signupUser({
      name: 'FraudGuard Alice',
      email: 'fgalice@test.local',
      phone: '+919876599901',
    });
    const bob = await signupUser({
      name: 'FraudGuard Bob',
      email: 'fgbob@test.local',
      phone: '+919876599902',
    });
    const charlie = await signupUser({
      name: 'FraudGuard Charlie',
      email: 'fgcharlie@test.local',
      phone: '+919876599903',
    });

    // 1. Trust-tier cap: UNVERIFIED user blocked above ₹5,000
    const overTierRes = await request(app)
      .post('/api/requests')
      .set('Authorization', `Bearer ${alice.token}`)
      .send({
        direction: 'CASH_TO_UPI',
        amount: 10000,
        latitude: 12.9784,
        longitude: 77.6412,
        areaLabel: 'Indiranagar',
        searchRadiusKm: 3,
      });
    expect(overTierRes.status).toBe(403);
    expect(overTierRes.body.error.code).toBe('TRUST_TIER_LIMIT_EXCEEDED');

    // 2. Match 1 completes with a valid UTR
    const req1 = await request(app)
      .post('/api/requests')
      .set('Authorization', `Bearer ${alice.token}`)
      .send({
        direction: 'CASH_TO_UPI',
        amount: 1500,
        latitude: 12.9784,
        longitude: 77.6412,
        areaLabel: 'Indiranagar',
        searchRadiusKm: 3,
      });
    expect(req1.status).toBe(201);

    const acc1 = await request(app)
      .post(`/api/requests/${req1.body.data.request.id}/accept-broadcast`)
      .set('Authorization', `Bearer ${bob.token}`)
      .send({ latitude: 12.9785, longitude: 77.6413, areaLabel: 'Indiranagar' });
    expect(acc1.status).toBe(200);
    const match1Id = acc1.body.data.match.id as string;

    const match1Detail = await request(app)
      .get(`/api/matches/${match1Id}`)
      .set('Authorization', `Bearer ${alice.token}`);
    const bobId = match1Detail.body.data.match.counterparty.id as string;
    const otp1 = match1Detail.body.data.match.meetupOtpCode as string;

    const verifyOtp1 = await request(app)
      .post(`/api/matches/${match1Id}/verify-meetup-otp`)
      .set('Authorization', `Bearer ${bob.token}`)
      .send({ otp: otp1 });
    expect(verifyOtp1.status).toBe(200);

    const bio12 = await satisfyPreConfirmGates(match1Id, alice.token, bob.token);

    await request(app)
      .post(`/api/exchanges/${match1Id}/confirm`)
      .set('Authorization', `Bearer ${alice.token}`)
      .send({
        statement: 'Received ₹1,500 UPI safely.',
        rating: 5,
        riskDisclaimerAccepted: true,
        biometricChallenge: bio12.cashGiverChallenge,
        biometricMethod: 'MOBILE_BIOMETRIC',
        biometricAttestationToken: 'bio-att-alice-12',
      });

    const bobConfirm1 = await request(app)
      .post(`/api/exchanges/${match1Id}/confirm`)
      .set('Authorization', `Bearer ${bob.token}`)
      .send({
        statement: 'Paid ₹1,500 UPI and collected cash.',
        rating: 5,
        upiReference: 'UTR999888777666',
        riskDisclaimerAccepted: true,
        biometricChallenge: bio12.upiSenderChallenge,
        biometricMethod: 'MOBILE_BIOMETRIC',
        biometricAttestationToken: 'bio-att-bob-12',
      });
    expect(bobConfirm1.status).toBe(200);

    // 3. Match 2: Bob attempts to replay the same UTR (case-insensitive) -> blocked + flagged (#1)
    const req2 = await request(app)
      .post('/api/requests')
      .set('Authorization', `Bearer ${charlie.token}`)
      .send({
        direction: 'CASH_TO_UPI',
        amount: 1000,
        latitude: 12.9784,
        longitude: 77.6412,
        areaLabel: 'Indiranagar',
        searchRadiusKm: 3,
      });
    expect(req2.status).toBe(201);

    const acc2 = await request(app)
      .post(`/api/requests/${req2.body.data.request.id}/accept-broadcast`)
      .set('Authorization', `Bearer ${bob.token}`)
      .send({ latitude: 12.9786, longitude: 77.6414, areaLabel: 'Indiranagar' });
    expect(acc2.status).toBe(200);
    const match2Id = acc2.body.data.match.id as string;

    const dupUtrRes = await request(app)
      .patch(`/api/exchanges/${match2Id}/utr`)
      .set('Authorization', `Bearer ${bob.token}`)
      .send({ upiReference: 'utr999888777666' });
    expect(dupUtrRes.status).toBe(409);
    expect(dupUtrRes.body.error.code).toBe('DUPLICATE_UTR_DETECTED');

    // 4. Charlie disputes Match 2 -> Bob gets flag #2; Charlie is placed on OPEN_DISPUTE_HOLD
    const disputeRes = await request(app)
      .post(`/api/exchanges/${match2Id}/dispute`)
      .set('Authorization', `Bearer ${charlie.token}`)
      .send({
        reason: 'PAYMENT_DISPUTE',
        description: 'Counterparty tried to submit a duplicate UPI UTR reference.',
      });
    expect(disputeRes.status).toBe(201);

    const blockedByDispute = await request(app)
      .post('/api/requests')
      .set('Authorization', `Bearer ${charlie.token}`)
      .send({
        direction: 'CASH_TO_UPI',
        amount: 1000,
        latitude: 12.9784,
        longitude: 77.6412,
        areaLabel: 'Indiranagar',
        searchRadiusKm: 3,
      });
    expect(blockedByDispute.status).toBe(403);
    expect(blockedByDispute.body.error.code).toBe('OPEN_DISPUTE_HOLD');

    // 5. Alice reports Bob -> hits 3 suspicious flags -> auto-suspended & session revoked
    const reportRes = await request(app)
      .post('/api/reports')
      .set('Authorization', `Bearer ${alice.token}`)
      .send({
        reportedUserId: bobId,
        reason: 'COUNTERFEIT_CONCERN',
        description: 'Repeated suspicious activity observed during exchange.',
      });
    expect(reportRes.status).toBe(201);
    expect(reportRes.body.data.autoSuspended).toBe(true);

    const suspendedCheck = await request(app)
      .get('/api/users/dashboard')
      .set('Authorization', `Bearer ${bob.token}`);
    expect([401, 403]).toContain(suspendedCheck.status);
  });

  it('13. Mutual face screening & Sybil ban-evasion block: blocks banned device, duplicate/banned KYC, and blacklisted face on new account', async () => {
    const peerA = await signupUser({
      name: 'Genuine Peer A',
      email: 'genuineA@test.local',
      phone: '+919876588801',
    });
    const reporter1 = await signupUser({
      name: 'Reporter One',
      email: 'rep1@test.local',
      phone: '+919876588802',
    });
    const reporter2 = await signupUser({
      name: 'Reporter Two',
      email: 'rep2@test.local',
      phone: '+919876588803',
    });

    // Scammer B signs up with device fingerprint + submits KYC
    const scammerSignup = await request(app)
      .post('/api/auth/signup')
      .set('x-device-fingerprint', 'scammer-device-fp-001')
      .send({
        name: 'Scammer B',
        email: 'scammerb@test.local',
        phone: '+919876588804',
        password: 'Password123',
      });
    expect(scammerSignup.status).toBe(201);
    const scammerToken = scammerSignup.body.data.accessToken as string;
    const scammerId = scammerSignup.body.data.user.id as string;

    const kycRes = await request(app)
      .post('/api/verification/identity')
      .set('Authorization', `Bearer ${scammerToken}`)
      .set('x-device-fingerprint', 'scammer-device-fp-001')
      .send({ documentType: 'AADHAAR_MASKED', documentLast4: '8844' });
    expect(kycRes.status).toBe(201);

    // Match 1: Peer A & Scammer B perform mutual live face capture before ban -> both CLEAR
    const req1 = await request(app)
      .post('/api/requests')
      .set('Authorization', `Bearer ${peerA.token}`)
      .send({
        direction: 'CASH_TO_UPI',
        amount: 1000,
        latitude: 12.9784,
        longitude: 77.6412,
        areaLabel: 'Indiranagar',
        searchRadiusKm: 3,
      });
    expect(req1.status).toBe(201);

    const acc1 = await request(app)
      .post(`/api/requests/${req1.body.data.request.id}/accept-broadcast`)
      .set('Authorization', `Bearer ${scammerToken}`)
      .send({ latitude: 12.9785, longitude: 77.6413, areaLabel: 'Indiranagar' });
    expect(acc1.status).toBe(200);
    const match1Id = acc1.body.data.match.id as string;

    const peerAFace = `data:image/jpeg;base64,${Buffer.from('PEER_A_LIVE_FACE_IMAGE_001').toString('base64')}`;
    const scammerBFace = `data:image/jpeg;base64,${Buffer.from('SCAMMER_B_LIVE_FACE_IMAGE_002').toString('base64')}`;

    const fc1 = await request(app)
      .post(`/api/exchanges/${match1Id}/face-check`)
      .set('Authorization', `Bearer ${peerA.token}`)
      .send({ imageDataUrl: scammerBFace });
    expect(fc1.status).toBe(200);
    expect(fc1.body.data.status).toBe('CLEAR');
    expect(fc1.body.data.mutualFaceVerified).toBe(false);

    const fc2 = await request(app)
      .post(`/api/exchanges/${match1Id}/face-check`)
      .set('Authorization', `Bearer ${scammerToken}`)
      .send({ imageDataUrl: peerAFace });
    expect(fc2.status).toBe(200);
    expect(fc2.body.data.status).toBe('CLEAR');
    expect(fc2.body.data.mutualFaceVerified).toBe(true);

    const riskAck = await request(app)
      .post(`/api/exchanges/${match1Id}/accept-risk`)
      .set('Authorization', `Bearer ${peerA.token}`);
    expect(riskAck.status).toBe(200);
    expect(riskAck.body.data.riskAccepted).toBe(true);

    // 3 safety reports auto-suspend & blacklist Scammer B (device + KYC + captured face)
    for (const tok of [peerA.token, reporter1.token, reporter2.token]) {
      const rep = await request(app)
        .post('/api/reports')
        .set('Authorization', `Bearer ${tok}`)
        .send({
          reportedUserId: scammerId,
          reason: 'SUSPICIOUS_BEHAVIOR',
          description: 'Fraud behavior reported to blacklist scammer device, KYC, and face.',
        });
      expect(rep.status).toBe(201);
    }

    // Ban-Evasion Check A: Same device tries signing up with new credentials -> BLOCKED (403 BAN_EVASION_DETECTED)
    const sameDeviceSignup = await request(app)
      .post('/api/auth/signup')
      .set('x-device-fingerprint', 'scammer-device-fp-001')
      .send({
        name: 'Fake New Name',
        email: 'evader1@test.local',
        phone: '+919876588890',
        password: 'Password123',
      });
    expect(sameDeviceSignup.status).toBe(403);
    expect(sameDeviceSignup.body.error.code).toBe('BAN_EVASION_DETECTED');

    // Ban-Evasion Check B: Brand new device + new credentials, but tries re-using banned Aadhaar 8844 -> BLOCKED
    const newDeviceSignup = await request(app)
      .post('/api/auth/signup')
      .set('x-device-fingerprint', 'brand-new-clean-device-999')
      .send({
        name: 'Evader New Phone',
        email: 'evader2@test.local',
        phone: '+919876588891',
        password: 'Password123',
      });
    expect(newDeviceSignup.status).toBe(201);
    const evaderToken = newDeviceSignup.body.data.accessToken as string;

    const kycReuseAttempt = await request(app)
      .post('/api/verification/identity')
      .set('Authorization', `Bearer ${evaderToken}`)
      .set('x-device-fingerprint', 'brand-new-clean-device-999')
      .send({ documentType: 'AADHAAR_MASKED', documentLast4: '8844' });
    expect(kycReuseAttempt.status).toBe(403);
    expect(kycReuseAttempt.body.error.code).toBe('BAN_EVASION_DETECTED');

    // Ban-Evasion Check C: Evader meets another peer at meetup -> peer captures Evader's face -> caught via Blacklist!
    const peerC = await signupUser({
      name: 'Genuine Peer C',
      email: 'genuineC@test.local',
      phone: '+919876588892',
    });

    const req2 = await request(app)
      .post('/api/requests')
      .set('Authorization', `Bearer ${peerC.token}`)
      .send({
        direction: 'UPI_TO_CASH',
        amount: 1200,
        latitude: 12.9784,
        longitude: 77.6412,
        areaLabel: 'Indiranagar',
        searchRadiusKm: 3,
      });
    expect(req2.status).toBe(201);

    const acc2 = await request(app)
      .post(`/api/requests/${req2.body.data.request.id}/accept-broadcast`)
      .set('Authorization', `Bearer ${evaderToken}`)
      .send({ latitude: 12.9785, longitude: 77.6413, areaLabel: 'Indiranagar' });
    expect(acc2.status).toBe(200);
    const match2Id = acc2.body.data.match.id as string;

    const faceMatchHit = await request(app)
      .post(`/api/exchanges/${match2Id}/face-check`)
      .set('Authorization', `Bearer ${peerC.token}`)
      .send({ imageDataUrl: scammerBFace });
    expect(faceMatchHit.status).toBe(403);
    expect(faceMatchHit.body.data.status).toBe('BLACKLIST_MATCH');
    expect(faceMatchHit.body.data.warning).toContain('FRAUD ALERT');
  });

  it('14. Blocking a counterparty immediately cancels active matches and locks all chat, OTP, face-check, and exchange confirmation actions', async () => {
    const userA = await signupUser({
      name: 'Blocker User A',
      email: 'blocka@test.local',
      phone: '+919876577701',
    });
    const userB = await signupUser({
      name: 'Blocked User B',
      email: 'blockb@test.local',
      phone: '+919876577702',
    });

    const reqA = await request(app)
      .post('/api/requests')
      .set('Authorization', `Bearer ${userA.token}`)
      .send({
        direction: 'CASH_TO_UPI',
        amount: 2000,
        latitude: 12.9784,
        longitude: 77.6412,
        areaLabel: 'Indiranagar',
        searchRadiusKm: 3,
      });
    expect(reqA.status).toBe(201);

    const accB = await request(app)
      .post(`/api/requests/${reqA.body.data.request.id}/accept-broadcast`)
      .set('Authorization', `Bearer ${userB.token}`)
      .send({ latitude: 12.9785, longitude: 77.6413, areaLabel: 'Indiranagar' });
    expect(accB.status).toBe(200);
    const matchId = accB.body.data.match.id as string;

    const detailRes = await request(app)
      .get(`/api/matches/${matchId}`)
      .set('Authorization', `Bearer ${userA.token}`);
    const userBId = detailRes.body.data.match.counterparty.id as string;
    const otpCode = detailRes.body.data.match.meetupOtpCode as string;

    // User A blocks User B while the exchange is active
    const blockRes = await request(app)
      .post(`/api/users/${userBId}/block`)
      .set('Authorization', `Bearer ${userA.token}`);
    expect(blockRes.status).toBe(200);
    expect(blockRes.body.data.cancelledMatchCount).toBe(1);

    // Verify Match and ExchangeRecord switched to CANCELLED
    const afterDetail = await request(app)
      .get(`/api/matches/${matchId}`)
      .set('Authorization', `Bearer ${userA.token}`);
    expect(afterDetail.body.data.match.status).toBe('CANCELLED');
    expect(afterDetail.body.data.exchangeRecord.completionStatus).toBe('CANCELLED');

    // User B cannot verify OTP, send chat, confirm payment, attach UTR, or run face-check
    const otpBlocked = await request(app)
      .post(`/api/matches/${matchId}/verify-meetup-otp`)
      .set('Authorization', `Bearer ${userB.token}`)
      .send({ otp: otpCode });
    expect(otpBlocked.status).toBe(403);
    expect(otpBlocked.body.error.code).toBe('USER_BLOCKED');

    const chatBlocked = await request(app)
      .post(`/api/chat/${matchId}/messages`)
      .set('Authorization', `Bearer ${userB.token}`)
      .send({ message: 'Still there?' });
    expect(chatBlocked.status).toBe(403);
    expect(chatBlocked.body.error.code).toBe('USER_BLOCKED');

    const confirmBlocked = await request(app)
      .post(`/api/exchanges/${matchId}/confirm`)
      .set('Authorization', `Bearer ${userB.token}`)
      .send({ statement: 'Trying to confirm after block' });
    expect([403, 409]).toContain(confirmBlocked.status);

    const utrBlocked = await request(app)
      .patch(`/api/exchanges/${matchId}/utr`)
      .set('Authorization', `Bearer ${userB.token}`)
      .send({ upiReference: 'UTR1234567890' });
    expect(utrBlocked.status).toBe(403);
    expect(utrBlocked.body.error.code).toBe('USER_BLOCKED');

    const faceBlocked = await request(app)
      .post(`/api/exchanges/${matchId}/face-check`)
      .set('Authorization', `Bearer ${userB.token}`)
      .send({
        imageDataUrl: `data:image/jpeg;base64,${Buffer.from('TEST_FACE_AFTER_BLOCK_001').toString('base64')}`,
      });
    expect([403, 409]).toContain(faceBlocked.status);
  });

  it('15. FlipZo AI Fraud Escalation: creates complaint, locks accused peer, notifies owner, and serves Cyber-Cell Evidence PDF', async () => {
    const victim = await signupUser({
      name: 'Victim User',
      email: 'victim15@test.local',
      phone: '+919876566601',
    });
    const accused = await signupUser({
      name: 'Vishal Fraudster',
      email: 'vishalscam15@test.local',
      phone: '+919876566602',
    });
    const stranger = await signupUser({
      name: 'Random Third Party',
      email: 'stranger15@test.local',
      phone: '+919876566603',
    });

    const req1 = await request(app)
      .post('/api/requests')
      .set('Authorization', `Bearer ${victim.token}`)
      .send({
        direction: 'CASH_TO_UPI',
        amount: 500,
        latitude: 12.9784,
        longitude: 77.6412,
        areaLabel: 'Indiranagar',
        searchRadiusKm: 3,
      });
    expect(req1.status).toBe(201);

    const acc = await request(app)
      .post(`/api/requests/${req1.body.data.request.id}/accept-broadcast`)
      .set('Authorization', `Bearer ${accused.token}`)
      .send({ latitude: 12.9785, longitude: 77.6413, areaLabel: 'Indiranagar' });
    expect(acc.status).toBe(200);
    const matchId = acc.body.data.match.id as string;

    const aiReport = await request(app)
      .post('/api/ai/concierge')
      .set('Authorization', `Bearer ${victim.token}`)
      .send({
        channel: 'CHAT',
        purpose: 'GENERAL_SUPPORT',
        language: 'HINGLISH',
        message:
          'Are maere pass 500 cash tha maine 500 upi request raise ki jisee mujhe vishal name ka user mila usee maine physically paise exchange kiye and usko cash dediye usne online nhi mara bhag gya mere sath yeh fraud hua hai',
      });

    expect(aiReport.status).toBe(200);
    expect(aiReport.body.data.intent).toBe('FRAUD_COMPLAINT_RAISED');
    expect(aiReport.body.data.complaint.complaintCode).toMatch(/^FZ-CYBER-/);
    expect(aiReport.body.data.complaint.accusedFlaggedForReview).toBe(true);
    expect(aiReport.body.data.complaint.accusedName).toBe('Vishal Fraudster');
    const pdfUrl = aiReport.body.data.complaint.pdfUrl as string;

    // Victim can download valid PDF dossier
    const pdfRes = await request(app)
      .get(pdfUrl)
      .set('Authorization', `Bearer ${victim.token}`)
      .buffer(true)
      .parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      });
    expect(pdfRes.status).toBe(200);
    expect(pdfRes.headers['content-type']).toContain('application/pdf');
    const pdfText = (pdfRes.body as Buffer).toString('utf8');
    expect(pdfText.startsWith('%PDF-1.4')).toBe(true);
    expect(pdfText).toContain('FLIPZO CYBER-CRIME & POLICE EVIDENCE DOSSIER');
    expect(pdfText).toContain('Vishal Fraudster');

    // Stranger cannot access victim's Cyber-Cell evidence PDF
    const strangerPdf = await request(app)
      .get(pdfUrl)
      .set('Authorization', `Bearer ${stranger.token}`);
    expect(strangerPdf.status).toBe(403);

    // Match/exchange record was frozen as DISPUTED
    const matchAfter = await request(app)
      .get(`/api/matches/${matchId}`)
      .set('Authorization', `Bearer ${victim.token}`);
    expect(matchAfter.body.data.exchangeRecord.completionStatus).toBe('DISPUTED');

    // Admin verifies evidence & bans confirmed scammer via CONFIRM_SCAM_BAN
    const adminUser = await signupUser({
      name: 'Owner Admin 15',
      email: 'owneradmin15@test.local',
      phone: '+919876566699',
    });
    await User.updateOne({ email: 'owneradmin15@test.local' }, { $set: { role: 'ADMIN' } });

    const confirmScamRes = await request(app)
      .post(`/api/admin/complaints/${aiReport.body.data.complaint.id}/resolve`)
      .set('Authorization', `Bearer ${adminUser.token}`)
      .send({ decision: 'CONFIRM_SCAM_BAN', adminNotes: 'Confirmed scammer blocked.' });
    expect(confirmScamRes.status).toBe(200);
    expect(confirmScamRes.body.data.accusedSuspended).toBe(true);

    const accusedAfterBan = await request(app)
      .get('/api/users/dashboard')
      .set('Authorization', `Bearer ${accused.token}`);
    expect([401, 403]).toContain(accusedAfterBan.status);
  });

  it('16. Pure Matchmaking False-Claim Protection: honest peer with UTR proof is NOT banned on fake complaint; false reporter is penalized by Admin review', async () => {
    const dishonestReporter = await signupUser({
      name: 'Fake Victim A',
      email: 'fakevictim16@test.local',
      phone: '+919876544401',
    });
    const honestPeer = await signupUser({
      name: 'Honest Peer B',
      email: 'honestb16@test.local',
      phone: '+919876544402',
    });

    const reqA = await request(app)
      .post('/api/requests')
      .set('Authorization', `Bearer ${dishonestReporter.token}`)
      .send({
        direction: 'CASH_TO_UPI',
        amount: 2000,
        latitude: 12.9784,
        longitude: 77.6412,
        areaLabel: 'Indiranagar',
        searchRadiusKm: 3,
      });
    const accB = await request(app)
      .post(`/api/requests/${reqA.body.data.request.id}/accept-broadcast`)
      .set('Authorization', `Bearer ${honestPeer.token}`)
      .send({ latitude: 12.9785, longitude: 77.6413, areaLabel: 'Indiranagar' });
    const matchId = accB.body.data.match.id as string;

    const detail = await request(app)
      .get(`/api/matches/${matchId}`)
      .set('Authorization', `Bearer ${dishonestReporter.token}`);
    const otp = detail.body.data.match.meetupOtpCode as string;

    await request(app)
      .post(`/api/matches/${matchId}/verify-meetup-otp`)
      .set('Authorization', `Bearer ${honestPeer.token}`)
      .send({ otp });

    const bio16 = await satisfyPreConfirmGates(matchId, dishonestReporter.token, honestPeer.token);

    await request(app)
      .post(`/api/exchanges/${matchId}/confirm`)
      .set('Authorization', `Bearer ${honestPeer.token}`)
      .send({
        statement: 'Paid ₹2,000 via UPI and handed over.',
        rating: 5,
        upiReference: 'UTR_HONEST_998877',
        riskDisclaimerAccepted: true,
        biometricChallenge: bio16.upiSenderChallenge,
        biometricMethod: 'MOBILE_BIOMETRIC',
        biometricAttestationToken: 'bio-att-honest-16',
      });

    // Dishonest complainant raises a fake fraud claim trying to frame Honest Peer B
    const fakeAiReport = await request(app)
      .post('/api/ai/concierge')
      .set('Authorization', `Bearer ${dishonestReporter.token}`)
      .send({
        channel: 'CHAT',
        purpose: 'GENERAL_SUPPORT',
        language: 'ENGLISH',
        message: 'Honest Peer B cheated me fraud happened did not pay!',
      });
    expect(fakeAiReport.status).toBe(200);
    expect(fakeAiReport.body.data.complaint.utrCounterProof).toBe('UTR_HONEST_998877');
    const complaintId = fakeAiReport.body.data.complaint.id as string;

    // Honest Peer B is STILL ACTIVE (never blindly suspended on a single false complaint!)
    const honestMe = await request(app)
      .get('/api/users/dashboard')
      .set('Authorization', `Bearer ${honestPeer.token}`);
    expect(honestMe.status).toBe(200);

    // Admin verifies Honest Peer's UTR and rejects the false claim
    const adminUser = await signupUser({
      name: 'Owner Admin 16',
      email: 'owneradmin16@test.local',
      phone: '+919876544499',
    });
    await User.updateOne({ email: 'owneradmin16@test.local' }, { $set: { role: 'ADMIN' } });

    const rejectRes = await request(app)
      .post(`/api/admin/complaints/${complaintId}/resolve`)
      .set('Authorization', `Bearer ${adminUser.token}`)
      .send({ decision: 'FALSE_CLAIM_REJECTED', adminNotes: 'Bank UTR verified valid payment.' });
    expect(rejectRes.status).toBe(200);
    expect(rejectRes.body.data.falseReporterFlagged).toBe(true);

    // Dishonest fake complainant receives a fraud penalty flag while honest peer stays safe!
    const fakeUserDoc = await User.findOne({ email: 'fakevictim16@test.local' });
    expect(fakeUserDoc?.suspiciousFlagsCount).toBe(1);
    const honestAfter = await request(app)
      .get('/api/users/dashboard')
      .set('Authorization', `Bearer ${honestPeer.token}`);
    expect(honestAfter.status).toBe(200);
  });

  it('17. Strict entry KYC gate: 6-digit Gmail OTP, Verhoeff Aadhaar, PAN, AES-256-GCM encryption & private KYC asset lock', async () => {
    const { isValidVerhoeffAadhaar, encryptSensitiveText, decryptSensitiveText } = await import(
      '../utils/encryption.js'
    );

    // Find a valid 12-digit Verhoeff test number starting with 2..9 (never real UIDAI PII)
    let validAadhaar = '';
    for (let d = 0; d <= 9; d += 1) {
      const candidate = `23456789012${d}`;
      if (isValidVerhoeffAadhaar(candidate)) {
        validAadhaar = candidate;
        break;
      }
    }
    expect(validAadhaar).toHaveLength(12);

    // Verify AES-256-GCM field round-trip
    const cipher = encryptSensitiveText('Test Legal Name');
    expect(cipher.startsWith('enc:v1:')).toBe(true);
    expect(cipher).not.toContain('Test Legal Name');
    expect(decryptSensitiveText(cipher)).toBe('Test Legal Name');

    process.env.FORCE_TEST_STRICT_KYC = 'true';
    try {
      const alice = await signupUser({
        name: 'Alice KYC Gate',
        email: 'alice17@test.local',
        phone: '+919876541701',
      });
      const verifiedPeer = await signupUser({
        name: 'Verified Peer 17',
        email: 'vpeer17@test.local',
        phone: '+919876541709',
      });
      await User.updateOne(
        { email: 'vpeer17@test.local' },
        {
          $set: {
            'verificationStatus.emailVerified': true,
            'verificationStatus.phoneVerified': true,
            'verificationStatus.identityVerified': true,
            'verificationStatus.level': 'VERIFIED',
          },
        }
      );

      // Progressive Verification Steps 1–3: Unverified Alice CAN enter ₹1,000 & search nearby peers
      const searchReqRes = await request(app)
        .post('/api/requests')
        .set('Authorization', `Bearer ${alice.token}`)
        .send({
          direction: 'CASH_TO_UPI',
          amount: 1000,
          longitude: 72.87,
          latitude: 19.07,
          areaLabel: 'Andheri West',
          searchRadiusKm: 3,
        });
      expect(searchReqRes.status).toBe(201);

      const peerReqRes = await request(app)
        .post('/api/requests')
        .set('Authorization', `Bearer ${verifiedPeer.token}`)
        .send({
          direction: 'UPI_TO_CASH',
          amount: 1000,
          longitude: 72.8702,
          latitude: 19.0702,
          areaLabel: 'Andheri West',
          searchRadiusKm: 3,
        });
      expect(peerReqRes.status).toBe(201);

      // Step 4: Accepting/activating match while KYC is pending is blocked with KYC_GATE_INCOMPLETE
      const blockedAccept = await request(app)
        .post(`/api/requests/${peerReqRes.body.data.request.id}/accept-broadcast`)
        .set('Authorization', `Bearer ${alice.token}`)
        .send({ latitude: 19.07, longitude: 72.87 });
      expect(blockedAccept.status).toBe(403);
      expect(blockedAccept.body.error.code).toBe('KYC_GATE_INCOMPLETE');

      // 1. Mobile 6-digit OTP
      const phoneSend = await request(app)
        .post('/api/verification/phone/send')
        .set('Authorization', `Bearer ${alice.token}`);
      expect(phoneSend.status).toBe(200);
      const phoneOtp = phoneSend.body.data.devOtp as string;
      const phoneVerify = await request(app)
        .post('/api/verification/phone/verify')
        .set('Authorization', `Bearer ${alice.token}`)
        .send({ otp: phoneOtp });
      expect(phoneVerify.status).toBe(200);
      expect(phoneVerify.body.data.verificationStatus.phoneVerified).toBe(true);

      // 2. Gmail 6-digit OTP
      const emailSend = await request(app)
        .post('/api/verification/email/send')
        .set('Authorization', `Bearer ${alice.token}`)
        .send({ email: 'alice17@gmail.com' });
      expect(emailSend.status).toBe(200);
      const emailOtp = emailSend.body.data.devEmailOtp as string;
      expect(emailOtp).toMatch(/^\d{6}$/);

      const emailVerify = await request(app)
        .post('/api/verification/email/verify')
        .set('Authorization', `Bearer ${alice.token}`)
        .send({ otp: emailOtp });
      expect(emailVerify.status).toBe(200);
      expect(emailVerify.body.data.verificationStatus.emailVerified).toBe(true);

      // 3. Invalid Aadhaar rejected by Verhoeff checksum
      const fakePng = Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
        'base64'
      );
      const badAadhaarRes = await request(app)
        .post('/api/verification/full-kyc')
        .set('Authorization', `Bearer ${alice.token}`)
        .field('fullName', 'Alice Sharma')
        .field('aadhaarNumber', '123456789012')
        .field('panNumber', 'ABCDE1234F')
        .field('consentAccepted', 'true')
        .attach('document', fakePng, { filename: 'doc.png', contentType: 'image/png' })
        .attach('selfie', fakePng, { filename: 'selfie.png', contentType: 'image/png' });
      expect(badAadhaarRes.status).toBe(400);
      expect(badAadhaarRes.body.error.code).toBe('INVALID_AADHAAR_NUMBER');

      // 4. Valid Verhoeff Aadhaar + PAN + Bound UPI + 2-Step Live Selfie + Live PAN Photo
      const fullKycRes = await request(app)
        .post('/api/verification/full-kyc')
        .set('Authorization', `Bearer ${alice.token}`)
        .field('fullName', 'Alice Sharma')
        .field('aadhaarNumber', validAadhaar)
        .field('panNumber', 'ABCDE1234F')
        .field('primaryUpiId', 'alicesharma17@oksbi')
        .field('livenessChallenge', 'SMILE')
        .field('consentAccepted', 'true')
        .attach('document', fakePng, { filename: 'doc.png', contentType: 'image/png' })
        .attach('panDocument', fakePng, { filename: 'pan.png', contentType: 'image/png' })
        .attach('selfie', fakePng, { filename: 'selfie.png', contentType: 'image/png' })
        .attach('selfieLiveness', fakePng, { filename: 'selfie-smile.png', contentType: 'image/png' });
      expect(fullKycRes.status).toBe(201);
      expect(fullKycRes.body.data.verificationStatus.identityVerified).toBe(true);
      expect(fullKycRes.body.data.maskedSummary.maskedAadhaar).toMatch(/^XXXX-XXXX-\d{4}$/);
      expect(fullKycRes.body.data.maskedSummary.maskedPan).toBe('ABXXXXX34F');
      expect(fullKycRes.body.data.maskedSummary.boundUpiId).toBe('alicesharma17@oksbi');
      expect(fullKycRes.body.data.user.verifiedLegalName).toBe('Alice Sharma');
      expect(fullKycRes.body.data.user.boundUpiId).toBe('alicesharma17@oksbi');
      const submissionId = fullKycRes.body.data.submission._id as string;

      // DB contains encrypted PII & blind HMAC hashes, never raw 12-digit Aadhaar
      const savedUser = await User.findOne({ email: 'alice17@gmail.com' }).select(
        '+encryptedKycProfile +aadhaarHmacHash +panHmacHash'
      );
      expect(savedUser?.encryptedKycProfile?.legalNameEnc?.startsWith('enc:v1:')).toBe(true);
      expect(savedUser?.encryptedKycProfile?.maskedAadhaarEnc?.startsWith('enc:v1:')).toBe(true);
      expect(savedUser?.encryptedKycProfile?.panAssetKeyEnc).toBeTruthy();
      expect(decryptSensitiveText(savedUser?.encryptedKycProfile?.legalNameEnc)).toBe('Alice Sharma');
      expect(JSON.stringify(savedUser?.toObject())).not.toContain(validAadhaar);
      expect(JSON.stringify(savedUser?.toObject())).not.toContain('ABCDE1234F');

      // Private KYC assets (selfie & pan) allowed for owner, forbidden for stranger
      const ownerAsset = await request(app)
        .get(`/api/verification/kyc-asset/${submissionId}/selfie`)
        .set('Authorization', `Bearer ${alice.token}`);
      expect(ownerAsset.status).toBe(200);
      expect(ownerAsset.headers['content-type']).toBe('image/png');

      const ownerPanAsset = await request(app)
        .get(`/api/verification/kyc-asset/${submissionId}/pan`)
        .set('Authorization', `Bearer ${alice.token}`);
      expect(ownerPanAsset.status).toBe(200);
      expect(ownerPanAsset.headers['content-type']).toBe('image/png');

      const stranger = await signupUser({
        name: 'Stranger 17',
        email: 'stranger17@test.local',
        phone: '+919876541702',
      });
      const strangerAsset = await request(app)
        .get(`/api/verification/kyc-asset/${submissionId}/selfie`)
        .set('Authorization', `Bearer ${stranger.token}`);
      expect(strangerAsset.status).toBe(403);

      const strangerPanAsset = await request(app)
        .get(`/api/verification/kyc-asset/${submissionId}/pan`)
        .set('Authorization', `Bearer ${stranger.token}`);
      expect(strangerPanAsset.status).toBe(403);

      // Duplicate PAN/Aadhaar blocked on another account
      const dupKyc = await request(app)
        .post('/api/verification/full-kyc')
        .set('Authorization', `Bearer ${stranger.token}`)
        .field('fullName', 'Alice Sharma')
        .field('aadhaarNumber', validAadhaar)
        .field('panNumber', 'ABCDE1234F')
        .field('consentAccepted', 'true')
        .attach('document', fakePng, { filename: 'doc.png', contentType: 'image/png' })
        .attach('selfie', fakePng, { filename: 'selfie.png', contentType: 'image/png' });
      expect(dupKyc.status).toBe(409);

      // Probation cap: newly KYC-verified account capped at ₹3,000 for first 3 exchanges
      const overProbationReq = await request(app)
        .post('/api/requests')
        .set('Authorization', `Bearer ${alice.token}`)
        .send({
          direction: 'CASH_TO_UPI',
          amount: 4000,
          longitude: 72.87,
          latitude: 19.07,
          areaLabel: 'Andheri West',
          searchRadiusKm: 3,
        });
      expect(overProbationReq.status).toBe(403);
      expect(overProbationReq.body.error.code).toBe('PROBATION_LIMIT_EXCEEDED');

      // Now Alice has unlocked KYC -> Step 4 match accept succeeds cleanly (reusable verified profile)
      const unlockedAccept = await request(app)
        .post(`/api/requests/${peerReqRes.body.data.request.id}/accept-broadcast`)
        .set('Authorization', `Bearer ${alice.token}`)
        .send({ latitude: 19.07, longitude: 72.87 });
      expect(unlockedAccept.status).toBe(200);
      expect(unlockedAccept.body.data.match.agreedAmount).toBe(1000);
    } finally {
      delete process.env.FORCE_TEST_STRICT_KYC;
    }
  });

  it('18. Anti-spoof GPS impossible travel, 200m meetup geofence, 1-active-meetup lock & 12h repeat-cancel cooldown', async () => {
    const peerA = await signupUser({
      name: 'Geo Peer A',
      email: 'geopeera18@test.local',
      phone: '+919876591801',
    });
    const peerB = await signupUser({
      name: 'Geo Peer B',
      email: 'geopeerb18@test.local',
      phone: '+919876591802',
    });

    // 1. GPS impossible-travel spoof check: Mumbai -> Delhi within seconds blocked & flagged
    const loc1 = await request(app)
      .post('/api/users/location')
      .set('Authorization', `Bearer ${peerA.token}`)
      .send({ latitude: 19.076, longitude: 72.8777, areaLabel: 'Mumbai' });
    expect(loc1.status).toBe(200);

    const spoofJump = await request(app)
      .post('/api/users/location')
      .set('Authorization', `Bearer ${peerA.token}`)
      .send({ latitude: 28.6139, longitude: 77.209, areaLabel: 'Delhi Fake GPS' });
    expect(spoofJump.status).toBe(403);
    expect(spoofJump.body.error.code).toBe('GPS_SPOOF_DETECTED');

    // 2. 200m Meetup Geofence: peers 600m apart cannot verify Meetup OTP until moving within 200m
    const req1 = await request(app)
      .post('/api/requests')
      .set('Authorization', `Bearer ${peerA.token}`)
      .send({
        direction: 'CASH_TO_UPI',
        amount: 1200,
        latitude: 19.076,
        longitude: 72.8777,
        areaLabel: 'Andheri',
        searchRadiusKm: 5,
      });
    expect(req1.status).toBe(201);

    const acc1 = await request(app)
      .post(`/api/requests/${req1.body.data.request.id}/accept-broadcast`)
      .set('Authorization', `Bearer ${peerB.token}`)
      .send({ latitude: 19.0815, longitude: 72.8777, areaLabel: 'Jogeshwari (~610m away)' });
    expect(acc1.status).toBe(200);
    const match1Id = acc1.body.data.match.id as string;

    const detail = await request(app)
      .get(`/api/matches/${match1Id}`)
      .set('Authorization', `Bearer ${peerA.token}`);
    const otp1 = detail.body.data.match.meetupOtpCode as string;

    const farOtpRes = await request(app)
      .post(`/api/matches/${match1Id}/verify-meetup-otp`)
      .set('Authorization', `Bearer ${peerB.token}`)
      .send({ otp: otp1 });
    expect(farOtpRes.status).toBe(403);
    expect(farOtpRes.body.error.code).toBe('MEETUP_GEOFENCE_OUT_OF_RANGE');

    // Peer B walks within 15m of Peer A -> OTP succeeds
    const closeOtpRes = await request(app)
      .post(`/api/matches/${match1Id}/verify-meetup-otp`)
      .set('Authorization', `Bearer ${peerB.token}`)
      .send({ otp: otp1, latitude: 19.0761, longitude: 72.8777 });
    expect(closeOtpRes.status).toBe(200);

    // 3. Single-Active-Meetup Lock: Peer A cannot create a 2nd request while Match 1 is unsettled
    const secondReqBlocked = await request(app)
      .post('/api/requests')
      .set('Authorization', `Bearer ${peerA.token}`)
      .send({
        direction: 'CASH_TO_UPI',
        amount: 1000,
        latitude: 19.076,
        longitude: 72.8777,
        areaLabel: 'Andheri',
        searchRadiusKm: 3,
      });
    expect(secondReqBlocked.status).toBe(409);
    expect(secondReqBlocked.body.error.code).toBe('ACTIVE_MEETUP_EXISTS');

    // 4. Cancel Match 1 -> Repeat-Cancel 12h Cooldown triggers on 2nd accepted match cancellation
    const cancel1 = await request(app)
      .post(`/api/matches/${match1Id}/cancel`)
      .set('Authorization', `Bearer ${peerA.token}`)
      .send({ reason: 'Changed plan' });
    expect(cancel1.status).toBe(200);

    const req2 = await request(app)
      .post('/api/requests')
      .set('Authorization', `Bearer ${peerA.token}`)
      .send({
        direction: 'CASH_TO_UPI',
        amount: 1000,
        latitude: 19.076,
        longitude: 72.8777,
        areaLabel: 'Andheri',
        searchRadiusKm: 3,
      });
    expect(req2.status).toBe(201);

    const acc2 = await request(app)
      .post(`/api/requests/${req2.body.data.request.id}/accept-broadcast`)
      .set('Authorization', `Bearer ${peerB.token}`)
      .send({ latitude: 19.0761, longitude: 72.8778 });
    expect(acc2.status).toBe(200);

    const cancel2 = await request(app)
      .post(`/api/matches/${acc2.body.data.match.id}/cancel`)
      .set('Authorization', `Bearer ${peerA.token}`)
      .send({ reason: 'Cancelled again' });
    expect(cancel2.status).toBe(200);

    const cooldownBlocked = await request(app)
      .post('/api/requests')
      .set('Authorization', `Bearer ${peerA.token}`)
      .send({
        direction: 'CASH_TO_UPI',
        amount: 1000,
        latitude: 19.076,
        longitude: 72.8777,
        areaLabel: 'Andheri',
        searchRadiusKm: 3,
      });
    expect(cooldownBlocked.status).toBe(429);
    expect(cooldownBlocked.body.error.code).toBe('REPEAT_CANCEL_COOLDOWN');
  });

  it('19. Zero-loophole Cross-Capture AI Proof Guardian, ₹800 partial UPI block, Mule name block, Duplicate screenshot block, Biometric gate & In-Room Partial-Cash Fraud Freeze', async () => {
    const cashGiver = await signupUser({
      name: 'Raju CashGiver',
      email: 'raju19@test.local',
      phone: '+919876511901',
    });
    const upiSender = await signupUser({
      name: 'Mohan UpiSender',
      email: 'mohan19@test.local',
      phone: '+919876511902',
    });

    const reqCg = await request(app)
      .post('/api/requests')
      .set('Authorization', `Bearer ${cashGiver.token}`)
      .send({
        direction: 'CASH_TO_UPI',
        amount: 1000,
        latitude: 19.076,
        longitude: 72.8777,
        areaLabel: 'Andheri',
        searchRadiusKm: 3,
      });
    expect(reqCg.status).toBe(201);

    const acc = await request(app)
      .post(`/api/requests/${reqCg.body.data.request.id}/accept-broadcast`)
      .set('Authorization', `Bearer ${upiSender.token}`)
      .send({ latitude: 19.0761, longitude: 72.8778, areaLabel: 'Andheri' });
    expect(acc.status).toBe(200);
    const matchId = acc.body.data.match.id as string;

    const matchDet = await request(app)
      .get(`/api/matches/${matchId}`)
      .set('Authorization', `Bearer ${cashGiver.token}`);
    expect(matchDet.body.data.match.myExchangeRole).toBe('CASH_GIVER_UPI_RECEIVER');
    const otp = matchDet.body.data.match.meetupOtpCode as string;

    await request(app)
      .post(`/api/matches/${matchId}/verify-meetup-otp`)
      .set('Authorization', `Bearer ${upiSender.token}`)
      .send({ otp });

    // Mutual face check first
    await request(app)
      .post(`/api/exchanges/${matchId}/face-check`)
      .set('Authorization', `Bearer ${cashGiver.token}`)
      .send({ imageDataUrl: makeTestImageDataUrl('19-face-1') });
    await request(app)
      .post(`/api/exchanges/${matchId}/face-check`)
      .set('Authorization', `Bearer ${upiSender.token}`)
      .send({ imageDataUrl: makeTestImageDataUrl('19-face-2') });

    // 1. Self-upload cash handover loophole blocked: UPI sender CANNOT upload CASH_HANDOVER_CROSS_PHOTO
    const wrongRoleRes = await request(app)
      .post(`/api/exchanges/${matchId}/proofs`)
      .set('Authorization', `Bearer ${upiSender.token}`)
      .send({
        proofType: 'CASH_HANDOVER_CROSS_PHOTO',
        captureMode: 'LIVE_CAMERA',
        imageDataUrl: makeTestImageDataUrl('19-self-cash'),
      });
    expect(wrongRoleRes.status).toBe(403);
    expect(wrongRoleRes.body.error.code).toBe('INVALID_PROOF_ROLE');

    // 2. Gallery upload blocked on live cash photo
    const galleryBlocked = await request(app)
      .post(`/api/exchanges/${matchId}/proofs`)
      .set('Authorization', `Bearer ${upiSender.token}`)
      .send({
        proofType: 'CASH_RECEIVED_LIVE_PHOTO',
        captureMode: 'SCREENSHOT_UPLOAD',
        imageDataUrl: makeTestImageDataUrl('19-gallery-cash'),
      });
    expect(galleryBlocked.status).toBe(400);
    expect(galleryBlocked.body.error.code).toBe('LIVE_CAMERA_ONLY');

    // 3. Partial ₹800 UPI screenshot on ₹1,000 exchange -> rejected + suspicious flag added
    const partialUpiRes = await request(app)
      .post(`/api/exchanges/${matchId}/proofs`)
      .set('Authorization', `Bearer ${upiSender.token}`)
      .send({
        proofType: 'UPI_RECEIPT_SCREENSHOT',
        captureMode: 'SCREENSHOT_UPLOAD',
        imageDataUrl: makeTestImageDataUrl('19-partial-800'),
        aiTestSimulation: {
          detectedAmount: 800,
          paymentStatus: 'SUCCESS',
        },
      });
    expect(partialUpiRes.status).toBe(400);
    expect(partialUpiRes.body.error.code).toBe('PARTIAL_OR_MISMATCHED_AMOUNT');

    // 4. Mule 3rd-party banking name mismatch -> rejected
    const muleNameRes = await request(app)
      .post(`/api/exchanges/${matchId}/proofs`)
      .set('Authorization', `Bearer ${upiSender.token}`)
      .send({
        proofType: 'UPI_RECEIPT_SCREENSHOT',
        captureMode: 'SCREENSHOT_UPLOAD',
        imageDataUrl: makeTestImageDataUrl('19-mule-name'),
        aiTestSimulation: {
          detectedAmount: 1000,
          paymentStatus: 'SUCCESS',
          detectedCounterpartyName: 'Unknown Gangster Trader',
        },
      });
    expect(muleNameRes.status).toBe(400);
    expect(muleNameRes.body.error.code).toBe('MULE_NAME_MISMATCH');

    // 5. Biometric challenge blocked before all 4 mutual proofs pass
    const bioPremature = await request(app)
      .post(`/api/exchanges/${matchId}/biometric-challenge`)
      .set('Authorization', `Bearer ${upiSender.token}`);
    expect(bioPremature.status).toBe(400);
    expect(bioPremature.body.error.code).toBe('MY_PROOFS_REQUIRED');

    // 6. Both upload valid ₹1,000 proofs -> save one hash for replay check later
    const reusableUpiReceiptImg = makeTestImageDataUrl('19-valid-upi-receipt');
    await request(app)
      .post(`/api/exchanges/${matchId}/proofs`)
      .set('Authorization', `Bearer ${cashGiver.token}`)
      .send({
        proofType: 'UPI_SCREEN_PHOTO',
        captureMode: 'LIVE_CAMERA',
        imageDataUrl: makeTestImageDataUrl('19-valid-upi-screen'),
        aiTestSimulation: { detectedAmount: 1000, paymentStatus: 'SUCCESS' },
      });
    await request(app)
      .post(`/api/exchanges/${matchId}/proofs`)
      .set('Authorization', `Bearer ${cashGiver.token}`)
      .send({
        proofType: 'CASH_HANDOVER_CROSS_PHOTO',
        captureMode: 'LIVE_CAMERA',
        imageDataUrl: makeTestImageDataUrl('19-valid-cross-cash'),
        aiTestSimulation: { isLivePhysicalPhoto: true, indianCurrencyNotesVisible: true, personHoldingCashVisible: true },
      });
    await request(app)
      .post(`/api/exchanges/${matchId}/proofs`)
      .set('Authorization', `Bearer ${upiSender.token}`)
      .send({
        proofType: 'UPI_RECEIPT_SCREENSHOT',
        captureMode: 'SCREENSHOT_UPLOAD',
        imageDataUrl: reusableUpiReceiptImg,
        claimedUtr: 'UTR1900001000',
        aiTestSimulation: { detectedAmount: 1000, paymentStatus: 'SUCCESS', detectedCounterpartyName: 'Raju CashGiver' },
      });
    await request(app)
      .post(`/api/exchanges/${matchId}/proofs`)
      .set('Authorization', `Bearer ${upiSender.token}`)
      .send({
        proofType: 'CASH_RECEIVED_LIVE_PHOTO',
        captureMode: 'LIVE_CAMERA',
        imageDataUrl: makeTestImageDataUrl('19-valid-cash-rec'),
        aiTestSimulation: { isLivePhysicalPhoto: true, indianCurrencyNotesVisible: true },
      });

    // 7. Partial-Cash Fraud Freeze Scenario: Peer gave ₹500 instead of ₹1,000 & asked for udhar!
    const freezeRes = await request(app)
      .post(`/api/exchanges/${matchId}/fraud-freeze`)
      .set('Authorization', `Bearer ${upiSender.token}`)
      .send({
        reasonCode: 'PARTIAL_CASH',
        receivedAmount: 500,
        description: 'Gave ₹1000 UPI first, peer only handed ₹500 cash and refused remaining ₹500.',
        evidencePhotoDataUrl: makeTestImageDataUrl('19-500-cash-evidence'),
      });
    expect(freezeRes.status).toBe(201);
    expect(freezeRes.body.data.blockedPeer).toBe(true);
    expect(freezeRes.body.data.complaint.complaintCode).toMatch(/^FZ-CYBER-/);
    expect(freezeRes.body.data.exchangeRecord.completionStatus).toBe('DISPUTED');

    // Download generated Cyber-Cell Evidence PDF from freeze complaint
    const pdfRes = await request(app)
      .get(freezeRes.body.data.complaint.pdfUrl)
      .set('Authorization', `Bearer ${upiSender.token}`);
    expect(pdfRes.status).toBe(200);
    expect(pdfRes.headers['content-type']).toContain('application/pdf');

    // 8. Scammer cannot confirm a frozen exchange & victim blocked them
    const bioAfterFreeze = await request(app)
      .post(`/api/exchanges/${matchId}/biometric-challenge`)
      .set('Authorization', `Bearer ${cashGiver.token}`);
    expect(bioAfterFreeze.status).toBe(403); // Blocked by victim!

    // 9. Proof image replay across another user/exchange is permanently blocked (409 DUPLICATE_PROOF_IMAGE)
    const charlie = await signupUser({
      name: 'Charlie Victim',
      email: 'charlie19@test.local',
      phone: '+919876511903',
    });
    const dave = await signupUser({
      name: 'Dave Attacker',
      email: 'dave19@test.local',
      phone: '+919876511904',
    });
    const reqC = await request(app)
      .post('/api/requests')
      .set('Authorization', `Bearer ${charlie.token}`)
      .send({
        direction: 'CASH_TO_UPI',
        amount: 1000,
        latitude: 19.076,
        longitude: 72.8777,
        areaLabel: 'Andheri',
        searchRadiusKm: 3,
      });
    expect(reqC.status).toBe(201);

    const accC = await request(app)
      .post(`/api/requests/${reqC.body.data.request.id}/accept-broadcast`)
      .set('Authorization', `Bearer ${dave.token}`)
      .send({ latitude: 19.0761, longitude: 72.8778, areaLabel: 'Andheri' });
    expect(accC.status).toBe(200);
    const match2Id = accC.body.data.match.id as string;

    const match2Det = await request(app)
      .get(`/api/matches/${match2Id}`)
      .set('Authorization', `Bearer ${charlie.token}`);
    await request(app)
      .post(`/api/matches/${match2Id}/verify-meetup-otp`)
      .set('Authorization', `Bearer ${dave.token}`)
      .send({ otp: match2Det.body.data.match.meetupOtpCode });

    const replayProofRes = await request(app)
      .post(`/api/exchanges/${match2Id}/proofs`)
      .set('Authorization', `Bearer ${dave.token}`)
      .send({
        proofType: 'UPI_RECEIPT_SCREENSHOT',
        captureMode: 'SCREENSHOT_UPLOAD',
        imageDataUrl: reusableUpiReceiptImg,
      });
    expect(replayProofRes.status).toBe(409);
    expect(replayProofRes.body.error.code).toBe('DUPLICATE_PROOF_IMAGE');
  });

  it('20. Passwordless Gmail/Email OTP supports new user signup and subsequent OTP-only login with persistent mobile session', async () => {
    const email = 'gmaillogin20@gmail.com';

    // 1. Send OTP to new Gmail user
    const sendSignupRes = await request(app)
      .post('/api/auth/email-otp/send')
      .send({ email });
    expect(sendSignupRes.status).toBe(200);
    expect(sendSignupRes.body.data.isNewUser).toBe(true);
    const devOtp1 = sendSignupRes.body.data.devOtp as string;
    expect(devOtp1).toMatch(/^\d{6}$/);

    // 2. Verify OTP without name/phone fails clearly on signup
    const missingNameRes = await request(app)
      .post('/api/auth/email-otp/verify')
      .send({ email, otp: devOtp1 });
    expect(missingNameRes.status).toBe(400);
    expect(missingNameRes.body.error.code).toBe('NAME_REQUIRED_FOR_SIGNUP');

    // 3. Complete Gmail OTP signup with Name + Mobile
    const completeSignupRes = await request(app)
      .post('/api/auth/email-otp/verify')
      .set('x-client-platform', 'mobile')
      .send({
        email,
        otp: devOtp1,
        name: 'Kiran Verma',
        phone: '98765 43920',
      });
    expect(completeSignupRes.status).toBe(200);
    expect(completeSignupRes.body.data.accessToken).toBeTruthy();
    expect(completeSignupRes.body.data.refreshToken).toBeTruthy();
    expect(completeSignupRes.body.data.user.email).toBe(email);
    expect(completeSignupRes.body.data.user.verificationStatus.emailVerified).toBe(true);

    // 4. Subsequent login with same Gmail asks ONLY OTP (no name/phone, no password)
    const sendLoginRes = await request(app)
      .post('/api/auth/email-otp/send')
      .send({ email });
    expect(sendLoginRes.status).toBe(200);
    expect(sendLoginRes.body.data.isNewUser).toBe(false);
    const devOtp2 = sendLoginRes.body.data.devOtp as string;

    const loginRes = await request(app)
      .post('/api/auth/email-otp/verify')
      .set('x-client-platform', 'mobile')
      .send({ email, otp: devOtp2 });
    expect(loginRes.status).toBe(200);
    expect(loginRes.body.data.user.name).toBe('Kiran Verma');
    expect(loginRes.body.data.refreshToken).toBeTruthy();
  });

  it('21. Multi-Responder Broadcast Offer Queue: Requester reviews multiple responders and picks 1 winner while locking out others', async () => {
    const requester = await signupUser({ name: 'Requester One', email: 'req21@test.local', phone: '+919390000001' });
    const p1 = await signupUser({ name: 'Peer One', email: 'peer21a@test.local', phone: '+919390000002' });
    const p2 = await signupUser({ name: 'Peer Two', email: 'peer21b@test.local', phone: '+919390000003' });
    const p3 = await signupUser({ name: 'Peer Three', email: 'peer21c@test.local', phone: '+919390000004' });
    const p4 = await signupUser({ name: 'Late Peer', email: 'peer21d@test.local', phone: '+919390000005' });

    const reqRes = await request(app)
      .post('/api/requests')
      .set('Authorization', `Bearer ${requester.token}`)
      .send({
        direction: 'CASH_TO_UPI',
        amount: 1000,
        latitude: 19.418,
        longitude: 72.818,
        areaLabel: 'Nalasopara',
        searchRadiusKm: 15,
      });
    expect(reqRes.status).toBe(201);
    const reqId = reqRes.body.data.request.id as string;

    // 3 peers respond simultaneously without locking each other out before requester picks
    const [r1, r2, r3] = await Promise.all([
      request(app)
        .post(`/api/requests/${reqId}/respond-broadcast`)
        .set('Authorization', `Bearer ${p1.token}`)
        .send({ latitude: 19.420, longitude: 72.820, areaLabel: 'Vasai' }),
      request(app)
        .post(`/api/requests/${reqId}/respond-broadcast`)
        .set('Authorization', `Bearer ${p2.token}`)
        .send({ latitude: 19.425, longitude: 72.825, areaLabel: 'Virar' }),
      request(app)
        .post(`/api/requests/${reqId}/respond-broadcast`)
        .set('Authorization', `Bearer ${p3.token}`)
        .send({ latitude: 19.430, longitude: 72.830, areaLabel: 'Naigaon' }),
    ]);

    expect(r1.status).toBe(200);
    expect(r2.status).toBe(200);
    expect(r3.status).toBe(200);
    expect(r1.body.data.status).toBe('PENDING_OFFER');
    expect(r2.body.data.match.status).toBe('PENDING');

    // Requester sees all 3 ready responders inside active incomingOffers
    const activeRes = await request(app)
      .get('/api/requests/active')
      .set('Authorization', `Bearer ${requester.token}`);
    expect(activeRes.status).toBe(200);
    expect(activeRes.body.data.incomingOffers.length).toBe(3);

    // Requester picks Peer Two
    const pickedMatchId = r2.body.data.match.id as string;
    const acceptRes = await request(app)
      .post(`/api/matches/${pickedMatchId}/accept`)
      .set('Authorization', `Bearer ${requester.token}`);
    expect(acceptRes.status).toBe(200);
    expect(acceptRes.body.data.match.status).toBe('ACCEPTED');

    // Losing offers cannot be accepted and late peer cannot respond anymore
    const lateRes = await request(app)
      .post(`/api/requests/${reqId}/respond-broadcast`)
      .set('Authorization', `Bearer ${p4.token}`)
      .send({ latitude: 19.419, longitude: 72.819 });
    expect(lateRes.status).toBe(409);

    const closedBroadcasts = await request(app)
      .get('/api/requests/nearby-broadcasts?lat=19.418&lng=72.818&radiusKm=15')
      .set('Authorization', `Bearer ${p4.token}`);
    expect(closedBroadcasts.body.data.broadcasts.length).toBe(0);
  });

  it('22. Call DTMF Language Lock, Auto Radius Expansion, User/Admin Searchable Complaint PDFs & Signed Download', async () => {
    const victim = await signupUser({
      name: 'Rohit Sharma',
      email: 'rohit22@test.local',
      phone: '+919390000022',
    });
    const admin = await signupUser({
      name: 'Admin Reviewer',
      email: 'admin22@test.local',
      phone: '+919390000099',
    });
    await User.updateOne({ email: 'admin22@test.local' }, { $set: { role: 'ADMIN' } });

    // Create active 5km request first
    await request(app)
      .post('/api/requests')
      .set('Authorization', `Bearer ${victim.token}`)
      .send({
        direction: 'CASH_TO_UPI',
        amount: 2000,
        latitude: 19.418,
        longitude: 72.818,
        areaLabel: 'Virar East',
        searchRadiusKm: 5,
      });

    // Raise AI call starting in Hinglish
    const callRes = await request(app)
      .post('/api/ai/call/request')
      .set('Authorization', `Bearer ${victim.token}`)
      .send({
        phone: '+919390000022',
        purpose: 'NO_MATCH_FOUND',
        language: 'HINGLISH',
      });
    expect(callRes.status).toBe(201);
    const callId = callRes.body.data.callRequest.id as string;

    // 1. User presses 1 on keypad -> switches & locks call language to ENGLISH
    const langToolRes = await request(app).post('/api/ai/call/tool').send({
      action: 'select_language',
      callId,
      dtmfDigit: '1',
    });
    expect(langToolRes.status).toBe(200);
    expect(langToolRes.body.data.lockedLanguage).toBe('ENGLISH');

    // Subsequent turn on this call stays ENGLISH and automatically expands active request radar > 5 km!
    const findToolRes = await request(app).post('/api/ai/call/tool').send({
      action: 'find_nearby_peers',
      callId,
      phone: '+919390000022',
    });
    expect(findToolRes.status).toBe(200);
    expect(findToolRes.body.data.lockedLanguage).toBe('ENGLISH');

    const activeAfter = await request(app)
      .get('/api/requests/active')
      .set('Authorization', `Bearer ${victim.token}`);
    expect(activeAfter.status).toBe(200);
    expect(activeAfter.body.data.request.searchRadiusKm).toBeGreaterThan(5);

    // 2. Fraud report during call stays ENGLISH, generates dossier PDF & returns tailored guidance
    const fraudToolRes = await request(app).post('/api/ai/call/tool').send({
      action: 'report_fraud',
      callId,
      phone: '+919390000022',
      amount: 2000,
      message: 'I gave 2000 cash but peer did not send UPI payment',
    });
    expect(fraudToolRes.status).toBe(200);
    expect(fraudToolRes.body.data.lockedLanguage).toBe('ENGLISH');
    expect(fraudToolRes.body.data.complaintCode).toMatch(/^FZ-CYBER-/);
    expect(fraudToolRes.body.data.spokenSummary).toContain('1930');

    // 3. Victim sees complaint & PDF link in My Fraud Complaints API
    const myCompRes = await request(app)
      .get('/api/ai/complaints/my')
      .set('Authorization', `Bearer ${victim.token}`);
    expect(myCompRes.status).toBe(200);
    expect(myCompRes.body.data.complaints.length).toBe(1);
    const pdfUrl = myCompRes.body.data.complaints[0].pdfUrl as string;

    // 4. Admin can search complaints by victim name and download PDF
    const adminSearchRes = await request(app)
      .get('/api/admin/complaints?search=Rohit')
      .set('Authorization', `Bearer ${admin.token}`);
    expect(adminSearchRes.status).toBe(200);
    expect(adminSearchRes.body.data.complaints.length).toBeGreaterThanOrEqual(1);
    expect(adminSearchRes.body.data.complaints[0].reporterName).toBe('Rohit Sharma');

    const pdfDownload = await request(app)
      .get(pdfUrl)
      .set('Authorization', `Bearer ${admin.token}`);
    expect(pdfDownload.status).toBe(200);
    expect(pdfDownload.headers['content-type']).toContain('application/pdf');
  });

  it('23. Dual Phone + Gmail Free OTP Fallback: delivers both Phone OTP & Gmail OTP to Gmail and verifies both flags', async () => {
    // Missing email on free Gmail fallback prompts user clearly inside Phone OTP flow
    const noEmail = await request(app)
      .post('/api/auth/otp/send')
      .send({ phone: '9876500023', deliverBothToEmail: true });
    expect(noEmail.status).toBe(400);
    expect(noEmail.body.error.code).toBe('EMAIL_REQUIRED_FOR_PHONE_OTP');

    // Sending with Gmail delivers distinct Phone OTP and Gmail OTP
    const sendDual = await request(app)
      .post('/api/auth/otp/send')
      .send({
        phone: '9876500023',
        email: 'dualotp@test.local',
        deliverBothToEmail: true,
      });
    expect(sendDual.status).toBe(200);
    expect(sendDual.body.data.deliveredViaGmail).toBe(true);
    expect(sendDual.body.data.requiresGmailOtp).toBe(true);
    expect(sendDual.body.data.email).toBe('dualotp@test.local');
    const phoneOtp = sendDual.body.data.devOtp as string;
    const gmailOtp = sendDual.body.data.devEmailOtp as string;
    expect(phoneOtp).toMatch(/^\d{6}$/);
    expect(gmailOtp).toMatch(/^\d{6}$/);
    expect(gmailOtp).not.toBe(phoneOtp);

    // Reject if Gmail OTP is omitted when Dual OTP delivery was used
    const missingGmailOtp = await request(app)
      .post('/api/auth/otp/verify')
      .send({ phone: '9876500023', otp: phoneOtp, name: 'Dual OTP User' });
    expect(missingGmailOtp.status).toBe(400);
    expect(missingGmailOtp.body.error.code).toBe('GMAIL_OTP_REQUIRED');

    // Reject wrong Gmail OTP
    const wrongGmailOtp = await request(app)
      .post('/api/auth/otp/verify')
      .send({
        phone: '9876500023',
        otp: phoneOtp,
        email: 'dualotp@test.local',
        emailOtp: gmailOtp === '999999' ? '111111' : '999999',
        name: 'Dual OTP User',
      });
    expect(wrongGmailOtp.status).toBe(400);
    expect(wrongGmailOtp.body.error.code).toBe('INVALID_GMAIL_OTP');

    // Succeed when BOTH Phone OTP & Gmail OTP match -> marks both phoneVerified and emailVerified
    const verified = await request(app)
      .post('/api/auth/otp/verify')
      .send({
        phone: '9876500023',
        otp: phoneOtp,
        email: 'dualotp@test.local',
        emailOtp: gmailOtp,
        name: 'Dual OTP User',
      });
    expect(verified.status).toBe(200);
    expect(verified.body.data.accessToken).toBeTruthy();
    expect(verified.body.data.user.email).toBe('dualotp@test.local');
    expect(verified.body.data.user.verificationStatus.phoneVerified).toBe(true);
    expect(verified.body.data.user.verificationStatus.emailVerified).toBe(true);
  });

  it('24. One-Time Profile Photo Lock & Mutual Meetup Face + Cash/Transfer Profile Matching', async () => {
    const userA = await signupUser({
      name: 'Cash Giver A',
      email: 'faceusera24@test.local',
      phone: '+919876592401',
    });
    const userB = await signupUser({
      name: 'UPI Sender B',
      email: 'faceuserb24@test.local',
      phone: '+919876592402',
    });

    const avatarA = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
    const avatarB = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

    // 1. First profile photo upload succeeds and permanently locks
    const upA = await request(app)
      .post('/api/profile/avatar')
      .set('Authorization', `Bearer ${userA.token}`)
      .send({ imageDataUrl: avatarA });
    expect(upA.status).toBe(200);
    expect(upA.body.data.profilePhotoLocked).toBe(true);

    // 2. Second attempt to change profile photo is rejected permanently
    const upA2 = await request(app)
      .post('/api/profile/avatar')
      .set('Authorization', `Bearer ${userA.token}`)
      .send({ imageDataUrl: avatarB });
    expect(upA2.status).toBe(403);
    expect(upA2.body.error.code).toBe('PROFILE_PHOTO_LOCKED');

    const upB = await request(app)
      .post('/api/profile/avatar')
      .set('Authorization', `Bearer ${userB.token}`)
      .send({ imageDataUrl: avatarB });
    expect(upB.status).toBe(200);
    expect(upB.body.data.profilePhotoLocked).toBe(true);

    // 3. Create & accept INR 500 exchange at meetup spot
    const reqRes = await request(app)
      .post('/api/requests')
      .set('Authorization', `Bearer ${userA.token}`)
      .send({
        direction: 'CASH_TO_UPI',
        amount: 500,
        latitude: 19.076,
        longitude: 72.8777,
        areaLabel: 'Borivali Station',
        searchRadiusKm: 5,
      });
    expect(reqRes.status).toBe(201);

    const accRes = await request(app)
      .post(`/api/requests/${reqRes.body.data.request.id}/accept-broadcast`)
      .set('Authorization', `Bearer ${userB.token}`)
      .send({ latitude: 19.0761, longitude: 72.8777, areaLabel: 'Borivali Station' });
    expect(accRes.status).toBe(200);
    const matchId = accRes.body.data.match.id as string;

    // Verify 4-digit Meetup OTP
    const matchDetail = await request(app)
      .get(`/api/matches/${matchId}`)
      .set('Authorization', `Bearer ${userA.token}`);
    const otp = matchDetail.body.data.match.meetupOtpCode as string;
    const otpVerify = await request(app)
      .post(`/api/matches/${matchId}/verify-meetup-otp`)
      .set('Authorization', `Bearer ${userB.token}`)
      .send({ otp, latitude: 19.0761, longitude: 72.8777 });
    expect(otpVerify.status).toBe(200);

    // 4. User A photographs imposter whose face does NOT match User B's locked profile photo -> 403 block
    const mismatchRes = await request(app)
      .post(`/api/exchanges/${matchId}/face-check`)
      .set('Authorization', `Bearer ${userA.token}`)
      .send({
        imageDataUrl: 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8U',
        captureContext: 'FACE_AND_UPI_TRANSFER',
        latitude: 19.076,
        longitude: 72.8777,
        testSimulation: {
          faceDetected: true,
          matchesProfilePhoto: false,
          handoverContextVisible: true,
        },
      });
    expect(mismatchRes.status).toBe(403);
    expect(mismatchRes.body.data.status).toBe('PROFILE_MISMATCH');
    expect(mismatchRes.body.data.faceMatched).toBe(false);
    expect(mismatchRes.body.data.mutualFaceVerified).toBe(false);

    // Confirmation is strictly blocked while face mismatch exists
    const confirmBlocked = await request(app)
      .post(`/api/exchanges/${matchId}/confirm`)
      .set('Authorization', `Bearer ${userA.token}`)
      .send({
        statement: 'Trying to confirm despite mismatch',
        riskDisclaimerAccepted: true,
        biometricChallenge: 'mismatch-guard-check-1234',
        biometricMethod: 'LAN_HOLD_ATTESTATION',
      });
    expect(confirmBlocked.status).toBe(403);
    expect(confirmBlocked.body.error.code).toBe('FACE_MISMATCH_BLOCKED');

    // 5. Real User B + UPI transfer photo matches Profile Photo B; Real User A + Cash photo matches Profile Photo A
    const matchAtoB = await request(app)
      .post(`/api/exchanges/${matchId}/face-check`)
      .set('Authorization', `Bearer ${userA.token}`)
      .send({
        imageDataUrl: 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8U',
        captureContext: 'FACE_AND_UPI_TRANSFER',
        latitude: 19.076,
        longitude: 72.8777,
        testSimulation: {
          faceDetected: true,
          matchesProfilePhoto: true,
          handoverContextVisible: true,
        },
      });
    expect(matchAtoB.status).toBe(200);
    expect(matchAtoB.body.data.status).toBe('CLEAR');
    expect(matchAtoB.body.data.faceMatched).toBe(true);
    expect(matchAtoB.body.data.mutualFaceVerified).toBe(false);

    const matchBtoA = await request(app)
      .post(`/api/exchanges/${matchId}/face-check`)
      .set('Authorization', `Bearer ${userB.token}`)
      .send({
        imageDataUrl: 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEAWgBaAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8U',
        captureContext: 'FACE_AND_CASH',
        latitude: 19.0761,
        longitude: 72.8777,
        testSimulation: {
          faceDetected: true,
          matchesProfilePhoto: true,
          handoverContextVisible: true,
        },
      });
    expect(matchBtoA.status).toBe(200);
    expect(matchBtoA.body.data.status).toBe('CLEAR');
    expect(matchBtoA.body.data.faceMatched).toBe(true);
    expect(matchBtoA.body.data.mutualFaceVerified).toBe(true);
  });

  it('25. Sequential Meetup Gate: locks Cash/Transfer Handover Proofs until BOTH peers pass Face Match first', async () => {
    const giver = await signupUser({
      name: 'Seq Cash Giver',
      email: 'seqgiver25@test.local',
      phone: '+919876592501',
    });
    const receiver = await signupUser({
      name: 'Seq UPI Sender',
      email: 'seqreceiver25@test.local',
      phone: '+919876592502',
    });

    const reqRes = await request(app)
      .post('/api/requests')
      .set('Authorization', `Bearer ${giver.token}`)
      .send({
        direction: 'CASH_TO_UPI',
        amount: 500,
        latitude: 19.076,
        longitude: 72.8777,
        areaLabel: 'Dadar Station',
        searchRadiusKm: 5,
      });
    expect(reqRes.status).toBe(201);

    const accRes = await request(app)
      .post(`/api/requests/${reqRes.body.data.request.id}/accept-broadcast`)
      .set('Authorization', `Bearer ${receiver.token}`)
      .send({ latitude: 19.0761, longitude: 72.8777, areaLabel: 'Dadar Station' });
    expect(accRes.status).toBe(200);
    const matchId = accRes.body.data.match.id as string;

    // 1. Handover proof BEFORE mutual face verification is BLOCKED
    const lockedProof = await request(app)
      .post(`/api/exchanges/${matchId}/proofs`)
      .set('Authorization', `Bearer ${giver.token}`)
      .send({
        proofType: 'UPI_SCREEN_PHOTO',
        captureMode: 'LIVE_CAMERA',
        imageDataUrl: makeTestImageDataUrl('seq-premature-upi'),
      });
    expect(lockedProof.status).toBe(400);
    expect(lockedProof.body.error.code).toBe('MUTUAL_FACE_CHECK_REQUIRED');

    // 2. User 1 takes User 2 face -> still not mutual yet, so proofs remain locked
    const face1 = await request(app)
      .post(`/api/exchanges/${matchId}/face-check`)
      .set('Authorization', `Bearer ${giver.token}`)
      .send({
        imageDataUrl: makeTestImageDataUrl('seq-face-1'),
        captureContext: 'FACE_IDENTITY',
      });
    expect(face1.status).toBe(200);
    expect(face1.body.data.mutualFaceVerified).toBe(false);

    const stillLocked = await request(app)
      .post(`/api/exchanges/${matchId}/proofs`)
      .set('Authorization', `Bearer ${receiver.token}`)
      .send({
        proofType: 'CASH_RECEIVED_LIVE_PHOTO',
        captureMode: 'LIVE_CAMERA',
        imageDataUrl: makeTestImageDataUrl('seq-still-locked'),
      });
    expect(stillLocked.status).toBe(400);
    expect(stillLocked.body.error.code).toBe('MUTUAL_FACE_CHECK_REQUIRED');

    // 3. User 2 takes User 1 face -> MUTUAL FACE VERIFIED! Handover photos unlock!
    const face2 = await request(app)
      .post(`/api/exchanges/${matchId}/face-check`)
      .set('Authorization', `Bearer ${receiver.token}`)
      .send({
        imageDataUrl: makeTestImageDataUrl('seq-face-2'),
        captureContext: 'FACE_IDENTITY',
      });
    expect(face2.status).toBe(200);
    expect(face2.body.data.mutualFaceVerified).toBe(true);

    // 4. Both users now upload Peer + Transfer & Peer + Cash handover photos
    const proofGiver = await request(app)
      .post(`/api/exchanges/${matchId}/proofs`)
      .set('Authorization', `Bearer ${giver.token}`)
      .send({
        proofType: 'UPI_SCREEN_PHOTO',
        captureMode: 'LIVE_CAMERA',
        imageDataUrl: makeTestImageDataUrl('seq-giver-transfer'),
        aiTestSimulation: { detectedAmount: 500, paymentStatus: 'SUCCESS' },
      });
    expect(proofGiver.status).toBe(200);

    const proofReceiver = await request(app)
      .post(`/api/exchanges/${matchId}/proofs`)
      .set('Authorization', `Bearer ${receiver.token}`)
      .send({
        proofType: 'CASH_RECEIVED_LIVE_PHOTO',
        captureMode: 'LIVE_CAMERA',
        imageDataUrl: makeTestImageDataUrl('seq-receiver-cash'),
        aiTestSimulation: { isLivePhysicalPhoto: true, indianCurrencyNotesVisible: true },
      });
    expect(proofReceiver.status).toBe(200);
  });
});
