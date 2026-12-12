import { Router } from 'express';
import mongoose from 'mongoose';
import { cache } from '../config/redis.js';
import { getIntegrationStatus } from '../services/adapters.js';

const router = Router();

router.get('/', (_req, res) => {
  const dbReady = mongoose.connection.readyState === 1;
  res.status(dbReady ? 200 : 503).json({
    success: true,
    data: {
      status: dbReady ? 'ok' : 'degraded',
      service: 'flipzo-api',
      uptimeSeconds: Math.floor(process.uptime()),
      database: dbReady ? 'connected' : 'disconnected',
      cache: cache.getStatus(),
      integrations: getIntegrationStatus(),
      timestamp: new Date().toISOString(),
    },
  });
});

export default router;
