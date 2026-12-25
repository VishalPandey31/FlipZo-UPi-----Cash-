import { Server as HttpServer } from 'http';
import jwt from 'jsonwebtoken';
import { Server, Socket } from 'socket.io';
import { env, isAllowedOrigin } from '../config/env.js';
import { AccessTokenPayload } from '../middleware/auth.js';
import { Match } from '../models/Match.js';
import { User } from '../models/User.js';
import { broadcastLiveUserLocation } from '../services/realtimeLocation.js';
import { logger } from '../utils/logger.js';

let ioInstance: Server | null = null;

export function getIO(): Server | null {
  return ioInstance;
}

export function emitToUser(userId: string, event: string, payload: unknown): void {
  if (!ioInstance) return;
  ioInstance.to(`user:${userId}`).emit(event, payload);
}

export function emitToMatchRoom(matchId: string, event: string, payload: unknown): void {
  if (!ioInstance) return;
  ioInstance.to(`match:${matchId}`).emit(event, payload);
}

export function emitGlobal(event: string, payload: unknown): void {
  if (!ioInstance) return;
  ioInstance.emit(event, payload);
}

export function initSocketServer(httpServer: HttpServer): Server {
  const io = new Server(httpServer, {
    cors: {
      origin: (origin, callback) => {
        callback(null, isAllowedOrigin(origin));
      },
      credentials: true,
    },
    pingTimeout: 20000,
  });

  // Authenticate every socket connection via JWT
  io.use(async (socket, next) => {
    try {
      const token =
        (socket.handshake.auth?.token as string | undefined) ||
        (socket.handshake.headers.authorization?.startsWith('Bearer ')
          ? socket.handshake.headers.authorization.slice(7)
          : undefined);

      if (!token) {
        return next(new Error('Authentication required'));
      }

      const decoded = jwt.verify(token, env.JWT_ACCESS_SECRET) as AccessTokenPayload;
      if (decoded.type !== 'access' || !decoded.sub) {
        return next(new Error('Invalid token'));
      }

      const user = await User.findById(decoded.sub).select('_id role accountStatus name');
      if (!user || user.accountStatus !== 'ACTIVE') {
        return next(new Error('Account unavailable'));
      }

      socket.data.userId = user._id.toString();
      socket.data.role = user.role;
      next();
    } catch {
      next(new Error('Invalid or expired token'));
    }
  });

  io.on('connection', (socket: Socket) => {
    const userId = socket.data.userId as string;
    socket.join(`user:${userId}`);
    logger.info('Socket connected', { userId, socketId: socket.id });

    // Join match room only if user is an authorized participant
    socket.on('match:join', async (matchId: string, ack?: (res: { ok: boolean; error?: string }) => void) => {
      try {
        const match = await Match.findById(matchId).select('requesterId receiverId');
        if (
          !match ||
          (match.requesterId.toString() !== userId && match.receiverId.toString() !== userId)
        ) {
          ack?.({ ok: false, error: 'Not authorized for this match room.' });
          return;
        }
        socket.join(`match:${matchId}`);
        ack?.({ ok: true });
      } catch {
        ack?.({ ok: false, error: 'Failed to join match room.' });
      }
    });

    socket.on('match:leave', (matchId: string) => {
      socket.leave(`match:${matchId}`);
    });

    socket.on('chat:typing', (payload: { matchId: string; isTyping: boolean }) => {
      if (!payload?.matchId) return;
      socket.to(`match:${payload.matchId}`).emit('chat:typing', {
        matchId: payload.matchId,
        userId,
        isTyping: Boolean(payload.isTyping),
      });
    });

    // Real-time live GPS location stream over Socket.io
    socket.on(
      'location:update',
      async (payload: { latitude?: number; longitude?: number; areaLabel?: string }) => {
        try {
          const lat = Number(payload?.latitude);
          const lng = Number(payload?.longitude);
          if (
            !Number.isFinite(lat) ||
            !Number.isFinite(lng) ||
            Math.abs(lat) > 90 ||
            Math.abs(lng) > 180 ||
            (lat === 0 && lng === 0)
          ) {
            return;
          }
          const areaLabel =
            typeof payload?.areaLabel === 'string' ? payload.areaLabel.trim().slice(0, 120) : undefined;
          await User.updateOne(
            { _id: userId },
            {
              $set: {
                currentLocation: { type: 'Point', coordinates: [lng, lat] },
                ...(areaLabel ? { currentAreaLabel: areaLabel } : {}),
                lastLocationAt: new Date(),
                lastActiveAt: new Date(),
              },
            }
          );
          await broadcastLiveUserLocation({
            userId,
            latitude: lat,
            longitude: lng,
            areaLabel,
          });
        } catch {
          // Ignore malformed location socket ticks cleanly
        }
      }
    );

    socket.on('disconnect', () => {
      logger.info('Socket disconnected', { userId, socketId: socket.id });
    });
  });

  ioInstance = io;
  return io;
}
