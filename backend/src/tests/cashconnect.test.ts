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

    // Single confirmation with UPI UTR reference keeps status COMPLETION_PENDING
    const confA = await request(app)
      .post(`/api/exchanges/${matchId}/confirm`)
      .set('Authorization', `Bearer ${a.token}`)
      .send({
        statement: 'I have handed over ₹1,000 cash.',
        rating: 5,
        upiReference: '412398765432',
      });
    expect(confA.status).toBe(200);
    expect(confA.body.data.exchangeRecord.completionStatus).toBe('COMPLETION_PENDING');

    // Second confirmation completes exchange
    const confB = await request(app)
      .post(`/api/exchanges/${matchId}/confirm`)
      .set('Authorization', `Bearer ${b.token}`)
      .send({ statement: 'I confirm receiving ₹1,000 cash and sending UPI.', rating: 5 });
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

    await request(app)
      .post(`/api/exchanges/${match1Id}/confirm`)
      .set('Authorization', `Bearer ${alice.token}`)
      .send({ statement: 'Received ₹1,500 UPI safely.', rating: 5 });

    const bobConfirm1 = await request(app)
      .post(`/api/exchanges/${match1Id}/confirm`)
      .set('Authorization', `Bearer ${bob.token}`)
      .send({
        statement: 'Paid ₹1,500 UPI and collected cash.',
        rating: 5,
        upiReference: 'UTR999888777666',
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

    await request(app)
      .post(`/api/exchanges/${matchId}/confirm`)
      .set('Authorization', `Bearer ${honestPeer.token}`)
      .send({
        statement: 'Paid ₹2,000 via UPI and handed over.',
        rating: 5,
        upiReference: 'UTR_HONEST_998877',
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

      // Strict gate blocks unverified users from creating exchange requests
      const blockedReq = await request(app)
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
      expect(blockedReq.status).toBe(403);
      expect(blockedReq.body.error.code).toBe('KYC_GATE_INCOMPLETE');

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

      // 4. Valid Verhoeff Aadhaar + PAN + Live Selfie
      const fullKycRes = await request(app)
        .post('/api/verification/full-kyc')
        .set('Authorization', `Bearer ${alice.token}`)
        .field('fullName', 'Alice Sharma')
        .field('aadhaarNumber', validAadhaar)
        .field('panNumber', 'ABCDE1234F')
        .field('consentAccepted', 'true')
        .attach('document', fakePng, { filename: 'doc.png', contentType: 'image/png' })
        .attach('selfie', fakePng, { filename: 'selfie.png', contentType: 'image/png' });
      expect(fullKycRes.status).toBe(201);
      expect(fullKycRes.body.data.verificationStatus.identityVerified).toBe(true);
      expect(fullKycRes.body.data.maskedSummary.maskedAadhaar).toMatch(/^XXXX-XXXX-\d{4}$/);
      expect(fullKycRes.body.data.maskedSummary.maskedPan).toBe('ABXXXXX34F');
      const submissionId = fullKycRes.body.data.submission._id as string;

      // DB contains encrypted PII & blind HMAC hashes, never raw 12-digit Aadhaar
      const savedUser = await User.findOne({ email: 'alice17@gmail.com' }).select(
        '+encryptedKycProfile +aadhaarHmacHash +panHmacHash'
      );
      expect(savedUser?.encryptedKycProfile?.legalNameEnc?.startsWith('enc:v1:')).toBe(true);
      expect(savedUser?.encryptedKycProfile?.maskedAadhaarEnc?.startsWith('enc:v1:')).toBe(true);
      expect(decryptSensitiveText(savedUser?.encryptedKycProfile?.legalNameEnc)).toBe('Alice Sharma');
      expect(JSON.stringify(savedUser?.toObject())).not.toContain(validAadhaar);
      expect(JSON.stringify(savedUser?.toObject())).not.toContain('ABCDE1234F');

      // Private KYC asset allowed for owner, forbidden for stranger
      const ownerAsset = await request(app)
        .get(`/api/verification/kyc-asset/${submissionId}/selfie`)
        .set('Authorization', `Bearer ${alice.token}`);
      expect(ownerAsset.status).toBe(200);
      expect(ownerAsset.headers['content-type']).toBe('image/png');

      const stranger = await signupUser({
        name: 'Stranger 17',
        email: 'stranger17@test.local',
        phone: '+919876541702',
      });
      const strangerAsset = await request(app)
        .get(`/api/verification/kyc-asset/${submissionId}/selfie`)
        .set('Authorization', `Bearer ${stranger.token}`);
      expect(strangerAsset.status).toBe(403);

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

      // Now Alice has unlocked the strict KYC gate and can create requests
      const allowedReq = await request(app)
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
      expect(allowedReq.status).toBe(201);
    } finally {
      delete process.env.FORCE_TEST_STRICT_KYC;
    }
  });
});
