import { Request, Response } from 'express';
import { ExchangeRecord } from '../models/ExchangeRecord.js';
import { ExchangeRequest } from '../models/ExchangeRequest.js';
import { Match } from '../models/Match.js';
import { Notification } from '../models/Notification.js';
import { IUser } from '../models/User.js';
import {
  expireStaleRequestsAndMatches,
  findCompatibleMatchesForRequest,
} from '../services/matchingService.js';

export async function getDashboardSummary(req: Request, res: Response): Promise<void> {
  await expireStaleRequestsAndMatches();
  const user = req.user!;
  const userId = user._id;

  const [
    activeRequest,
    incomingInvitationsCount,
    activeMatches,
    recentExchanges,
    unreadNotificationsCount,
  ] = await Promise.all([
    ExchangeRequest.findOne({
      userId,
      status: 'SEARCHING',
      expiresAt: { $gt: new Date() },
    }).sort({ createdAt: -1 }),
    Match.countDocuments({
      receiverId: userId,
      status: 'PENDING',
      expiresAt: { $gt: new Date() },
    }),
    Match.find({
      $or: [{ requesterId: userId }, { receiverId: userId }],
      status: 'ACCEPTED',
    })
      .sort({ updatedAt: -1 })
      .limit(5)
      .populate('requesterId')
      .populate('receiverId'),
    ExchangeRecord.find({ participants: userId })
      .sort({ createdAt: -1 })
      .limit(5)
      .populate('participants'),
    Notification.countDocuments({ userId, readStatus: false }),
  ]);

  let nearbyEligibleCount = 0;
  if (activeRequest) {
    const candidates = await findCompatibleMatchesForRequest(activeRequest, user);
    nearbyEligibleCount = candidates.length;
  }

  res.json({
    success: true,
    data: {
      user: user.toOwnProfile(),
      activeRequest: activeRequest
        ? {
            id: activeRequest._id.toString(),
            direction: activeRequest.direction,
            amount: activeRequest.amount,
            searchRadiusKm: activeRequest.searchRadiusKm,
            areaLabel: activeRequest.areaLabel,
            status: activeRequest.status,
            expiresAt: activeRequest.expiresAt,
          }
        : null,
      nearbyEligibleCount,
      incomingInvitationsCount,
      activeMatchesCount: activeMatches.length,
      activeMatches: activeMatches.map((m) => {
        const reqU = m.requesterId as unknown as IUser;
        const recU = m.receiverId as unknown as IUser;
        const counterparty =
          reqU._id.toString() === userId.toString()
            ? recU.toPublicProfile()
            : reqU.toPublicProfile();
        return {
          id: m._id.toString(),
          agreedAmount: m.agreedAmount,
          direction: m.direction,
          distanceKm: m.distanceKm,
          status: m.status,
          counterparty,
        };
      }),
      recentExchanges: recentExchanges.map((rec) => {
        const parts = rec.participants as unknown as IUser[];
        const counterparty = parts.find((p) => p._id.toString() !== userId.toString());
        return {
          id: rec._id.toString(),
          exchangeCode: rec.exchangeCode,
          matchId: rec.matchId.toString(),
          agreedAmount: rec.agreedAmount,
          direction: rec.direction,
          completionStatus: rec.completionStatus,
          counterparty: counterparty ? counterparty.toPublicProfile() : null,
          createdAt: rec.createdAt,
          completedAt: rec.completedAt,
        };
      }),
      unreadNotificationsCount,
    },
  });
}
