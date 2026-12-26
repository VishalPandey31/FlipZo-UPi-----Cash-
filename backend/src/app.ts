import cookieParser from 'cookie-parser';
import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import morgan from 'morgan';
import path from 'path';
import swaggerUi from 'swagger-ui-express';
import { env, isAllowedOrigin } from './config/env.js';
import { swaggerSpec } from './config/swagger.js';
import { errorHandler } from './middleware/errorHandler.js';
import { generalApiLimiter } from './middleware/rateLimit.js';
import { sanitizeRequestMiddleware } from './middleware/validate.js';
import adminRoutes from './routes/adminRoutes.js';
import aiRoutes from './routes/aiRoutes.js';
import authRoutes from './routes/authRoutes.js';
import chatRoutes from './routes/chatRoutes.js';
import exchangeRoutes from './routes/exchangeRoutes.js';
import healthRoutes from './routes/healthRoutes.js';
import mapsRoutes from './routes/mapsRoutes.js';
import matchingRoutes from './routes/matchingRoutes.js';
import matchRoutes from './routes/matchRoutes.js';
import notificationRoutes from './routes/notificationRoutes.js';
import profileRoutes from './routes/profileRoutes.js';
import reportRoutes from './routes/reportRoutes.js';
import requestRoutes from './routes/requestRoutes.js';
import userRoutes from './routes/userRoutes.js';
import verificationRoutes from './routes/verificationRoutes.js';

export function createApp() {
  const app = express();

  app.set('trust proxy', 1);

  app.use(
    helmet({
      crossOriginResourcePolicy: { policy: 'cross-origin' },
    })
  );

  app.use(
    cors({
      origin: (origin, callback) => {
        callback(null, isAllowedOrigin(origin));
      },
      credentials: true,
    })
  );

  app.use(cookieParser());
  app.use(express.json({ limit: '15mb' }));
  app.use(express.urlencoded({ extended: true, limit: '15mb' }));
  app.use(sanitizeRequestMiddleware);

  if (env.NODE_ENV !== 'test') {
    app.use(morgan('dev'));
  }

  // Only public profile avatars are statically exposed; KYC documents are NEVER publicly served
  app.use(
    '/uploads/profiles',
    express.static(path.resolve(process.cwd(), 'uploads', 'profiles'))
  );

  app.use('/api-docs', swaggerUi.serve, swaggerUi.setup(swaggerSpec));

  app.use('/api/health', healthRoutes);
  app.get('/api/app-version', (_req, res) => {
    res.json({
      success: true,
      data: {
        latestVersion: env.APP_LATEST_VERSION,
        latestBuildCode: env.APP_LATEST_BUILD_CODE,
        minSupportedBuildCode: env.APP_MIN_SUPPORTED_BUILD_CODE,
        forceUpdate: Boolean(env.APP_FORCE_UPDATE),
        apkUrl: env.APP_APK_URL,
        releaseNotes: env.APP_RELEASE_NOTES,
      },
    });
  });
  app.use('/api', generalApiLimiter);
  app.use('/api/auth', authRoutes);
  app.use('/api/users', userRoutes);
  app.use('/api/profile', profileRoutes);
  app.use('/api/verification', verificationRoutes);
  app.use('/api/requests', requestRoutes);
  app.use('/api/matching', matchingRoutes);
  app.use('/api/matches', matchRoutes);
  app.use('/api/chat', chatRoutes);
  app.use('/api/notifications', notificationRoutes);
  app.use('/api/exchanges', exchangeRoutes);
  app.use('/api/reports', reportRoutes);
  app.use('/api/admin', adminRoutes);
  app.use('/api/ai', aiRoutes);
  app.use('/api/maps', mapsRoutes);

  app.use((_req, res) => {
    res.status(404).json({
      success: false,
      error: { code: 'NOT_FOUND', message: 'API route not found.' },
    });
  });

  app.use(errorHandler);

  return app;
}
