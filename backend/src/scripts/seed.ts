import { Types } from 'mongoose';
import { connectDatabase, disconnectDatabase } from '../config/db.js';
import { ExchangeRequest } from '../models/ExchangeRequest.js';
import { SystemSetting } from '../models/SystemSetting.js';
import { User } from '../models/User.js';
import { approximateCoordinates, hashPassword } from '../utils/security.js';

export async function seedDatabaseData() {
  const existingCount = await User.countDocuments({});
  if (existingCount > 0) return;

  const passwordHash = await hashPassword('CashConnect@2026');

  const seedUsers = [
    {
      name: 'Admin Operations (Seed)',
      email: 'admin@cashconnect.local',
      phone: '+919000000001',
      role: 'ADMIN' as const,
      verificationStatus: {
        emailVerified: true,
        phoneVerified: true,
        identityVerified: true,
        level: 'VERIFIED' as const,
      },
      preferredMeetupArea: 'MG Road, Bengaluru',
      isAvailable: false,
    },
    {
      name: 'Support Desk (Seed)',
      email: 'support@cashconnect.local',
      phone: '+919000000002',
      role: 'SUPPORT' as const,
      verificationStatus: {
        emailVerified: true,
        phoneVerified: true,
        identityVerified: true,
        level: 'VERIFIED' as const,
      },
      preferredMeetupArea: 'Indiranagar, Bengaluru',
      isAvailable: false,
    },
    {
      name: 'Arjun Mehta (Seed)',
      email: 'arjun@cashconnect.local',
      phone: '+919811100001',
      role: 'USER' as const,
      verificationStatus: {
        emailVerified: true,
        phoneVerified: true,
        identityVerified: true,
        level: 'VERIFIED' as const,
      },
      reputation: {
        score: 4.9,
        totalRatings: 14,
        completedExchanges: 14,
        cancelledExchanges: 0,
        disputedExchanges: 0,
      },
      preferredMeetupArea: 'Indiranagar 100ft Road, Bengaluru',
      isAvailable: true,
    },
    {
      name: 'Priya Nair (Seed)',
      email: 'priya@cashconnect.local',
      phone: '+919811100002',
      role: 'USER' as const,
      verificationStatus: {
        emailVerified: true,
        phoneVerified: true,
        identityVerified: false,
        level: 'BASIC' as const,
      },
      reputation: {
        score: 4.7,
        totalRatings: 6,
        completedExchanges: 6,
        cancelledExchanges: 1,
        disputedExchanges: 0,
      },
      preferredMeetupArea: 'Domlur Flyover / Indiranagar, Bengaluru',
      isAvailable: true,
    },
    {
      name: 'Rohan Kulkarni (Seed)',
      email: 'rohan@cashconnect.local',
      phone: '+919811100003',
      role: 'USER' as const,
      verificationStatus: {
        emailVerified: true,
        phoneVerified: true,
        identityVerified: true,
        level: 'VERIFIED' as const,
      },
      reputation: {
        score: 4.85,
        totalRatings: 11,
        completedExchanges: 11,
        cancelledExchanges: 0,
        disputedExchanges: 0,
      },
      preferredMeetupArea: 'Koramangala 4th Block, Bengaluru',
      isAvailable: true,
    },
  ];

  const createdUsers: Record<string, Types.ObjectId> = {};

  for (const u of seedUsers) {
    const existing = await User.findOne({ email: u.email });
    if (existing) {
      createdUsers[u.email] = existing._id;
    } else {
      const doc = await User.create({ ...u, passwordHash });
      createdUsers[u.email] = doc._id;
    }
  }

  // Seed active sample requests around Indiranagar / Koramangala (Bengaluru)
  const expiresAt = new Date(Date.now() + 2 * 60 * 60 * 1000);
  const seedRequests = [
    {
      userEmail: 'arjun@cashconnect.local',
      direction: 'UPI_TO_CASH' as const,
      amount: 1000,
      allowPartialMatch: false,
      coords: [77.6412, 12.9784] as [number, number], // Indiranagar
      areaLabel: 'Indiranagar 100ft Road',
      searchRadiusKm: 5,
      note: 'At Indiranagar Metro station commercial complex',
    },
    {
      userEmail: 'priya@cashconnect.local',
      direction: 'CASH_TO_UPI' as const,
      amount: 1000,
      allowPartialMatch: true,
      coords: [77.6387, 12.961], // Domlur (~1.9km away)
      areaLabel: 'Domlur Commercial Street',
      searchRadiusKm: 5,
      note: 'Have crisp ₹500 notes, need UPI',
    },
    {
      userEmail: 'rohan@cashconnect.local',
      direction: 'UPI_TO_CASH' as const,
      amount: 2000,
      allowPartialMatch: true,
      coords: [77.6271, 12.9352], // Koramangala (~4.9km away)
      areaLabel: 'Koramangala 4th Block BDA Complex',
      searchRadiusKm: 6,
      note: 'Available near BDA Complex café',
    },
  ];

  for (const r of seedRequests) {
    const uid = createdUsers[r.userEmail];
    const exists = await ExchangeRequest.findOne({
      userId: uid,
      status: 'SEARCHING',
      expiresAt: { $gt: new Date() },
    });
    if (!exists) {
      const id = new Types.ObjectId();
      await ExchangeRequest.create({
        _id: id,
        userId: uid,
        direction: r.direction,
        amount: r.amount,
        minimumMatchAmount: r.allowPartialMatch ? Math.floor(r.amount * 0.5) : r.amount,
        maximumMatchAmount: r.amount,
        allowPartialMatch: r.allowPartialMatch,
        location: { type: 'Point', coordinates: r.coords },
        approximateLocation: {
          type: 'Point',
          coordinates: approximateCoordinates(r.coords[0], r.coords[1], id.toString()),
        },
        areaLabel: r.areaLabel,
        searchRadiusKm: r.searchRadiusKm,
        status: 'SEARCHING',
        note: r.note,
        expiresAt,
      });
    }
  }

  await SystemSetting.findOneAndUpdate(
    { key: 'exchange_limits' },
    {
      $setOnInsert: {
        value: { minAmountInr: 100, maxAmountInr: 50000, maxRadiusKm: 25 },
        description: 'Platform-wide exchange amount and radius bounds',
      },
    },
    { upsert: true }
  );

    console.info('Seed completed! Demo accounts (Password: CashConnect@2026):');
  console.info('  - User (UPI->Cash ₹1000): arjun@cashconnect.local');
  console.info('  - User (Cash->UPI ₹1000): priya@cashconnect.local');
  console.info('  - User (UPI->Cash ₹2000): rohan@cashconnect.local');
  console.info('  - Admin: admin@cashconnect.local');
  console.info('  - Support: support@cashconnect.local');
}

const isDirectRun = process.argv[1]?.includes('seed');
if (isDirectRun) {
  connectDatabase()
    .then(() => seedDatabaseData())
    .then(() => disconnectDatabase())
    .catch((err) => {
      console.error('Seed failed:', err);
      process.exit(1);
    });
}
