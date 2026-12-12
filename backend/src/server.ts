import http from 'http';
import { createApp } from './app.js';
import { connectDatabase, disconnectDatabase } from './config/db.js';
import { env } from './config/env.js';
import { cache } from './config/redis.js';
import { seedDatabaseData } from './scripts/seed.js';
import { expireStaleRequestsAndMatches } from './services/matchingService.js';
import { initSocketServer } from './socket/index.js';
import { logger } from './utils/logger.js';

async function bootstrap() {
  if (env.NODE_ENV === 'production') {
    if (env.USE_IN_MEMORY_DB) {
      throw new Error('Refusing to boot in production with USE_IN_MEMORY_DB=true.');
    }
    if (
      env.JWT_ACCESS_SECRET.includes('change-in-prod') ||
      env.JWT_REFRESH_SECRET.includes('change-in-prod')
    ) {
      throw new Error('Refusing to boot in production with default development JWT secrets.');
    }
  }

  await connectDatabase();
  if (process.env.AUTO_SEED_DEV === 'true' && env.NODE_ENV === 'development') {
    await seedDatabaseData();
  }
  await cache.init();

  const app = createApp();
  const httpServer = http.createServer(app);
  initSocketServer(httpServer);

  // Periodically expire stale requests and pending match invitations every 30s
  const expiryTimer = setInterval(() => {
    expireStaleRequestsAndMatches().catch((err) => {
      logger.warn('Scheduled expiry sweep error', { error: (err as Error).message });
    });
  }, 30000);

  httpServer.listen(env.PORT, () => {
    logger.info(`FlipZo API server listening on port ${env.PORT}`, {
      env: env.NODE_ENV,
      docs: `${env.API_BASE_URL}/api-docs`,
    });
  });

  const shutdown = async () => {
    clearInterval(expiryTimer);
    httpServer.close();
    await cache.close();
    await disconnectDatabase();
    process.exit(0);
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

bootstrap().catch((err) => {
  console.error('Fatal server startup error:', err);
  process.exit(1);
});
