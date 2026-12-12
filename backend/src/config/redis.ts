import { env } from './env.js';

interface CacheEntry {
  value: string;
  expiresAt: number | null;
}

class CacheAdapter {
  private memoryStore = new Map<string, CacheEntry>();
  private redisClient: {
    get: (key: string) => Promise<string | null>;
    set: (key: string, val: string, mode?: string, ttl?: number) => Promise<unknown>;
    del: (key: string) => Promise<number>;
    quit: () => Promise<unknown>;
  } | null = null;
  private isRedisConnected = false;

  async init(): Promise<void> {
    if (!env.REDIS_URL) {
      return;
    }
    try {
      const ioredisMod = await import('ioredis');
      const RedisCtor = (ioredisMod as unknown as { default: new (url: string, opts: unknown) => NonNullable<CacheAdapter['redisClient']> & { connect: () => Promise<void> } }).default ||
        (ioredisMod as unknown as new (url: string, opts: unknown) => NonNullable<CacheAdapter['redisClient']> & { connect: () => Promise<void> });
      const client = new RedisCtor(env.REDIS_URL, {
        maxRetriesPerRequest: 2,
        lazyConnect: true,
      });
      await client.connect();
      this.redisClient = client;
      this.isRedisConnected = true;
      console.info('[Cache] Connected to Redis');
    } catch (err) {
      console.warn('[Cache] Redis unavailable, falling back to in-memory cache:', (err as Error).message);
      this.redisClient = null;
      this.isRedisConnected = false;
    }
  }

  async get(key: string): Promise<string | null> {
    if (this.redisClient && this.isRedisConnected) {
      return this.redisClient.get(key);
    }
    const entry = this.memoryStore.get(key);
    if (!entry) return null;
    if (entry.expiresAt && Date.now() > entry.expiresAt) {
      this.memoryStore.delete(key);
      return null;
    }
    return entry.value;
  }

  async set(key: string, value: string, ttlSeconds?: number): Promise<void> {
    if (this.redisClient && this.isRedisConnected) {
      if (ttlSeconds) {
        await this.redisClient.set(key, value, 'EX', ttlSeconds);
      } else {
        await this.redisClient.set(key, value);
      }
      return;
    }
    this.memoryStore.set(key, {
      value,
      expiresAt: ttlSeconds ? Date.now() + ttlSeconds * 1000 : null,
    });
  }

  async del(key: string): Promise<void> {
    if (this.redisClient && this.isRedisConnected) {
      await this.redisClient.del(key);
      return;
    }
    this.memoryStore.delete(key);
  }

  getStatus(): { provider: 'redis' | 'memory'; connected: boolean } {
    return {
      provider: this.isRedisConnected ? 'redis' : 'memory',
      connected: true,
    };
  }

  async close(): Promise<void> {
    if (this.redisClient) {
      await this.redisClient.quit();
      this.redisClient = null;
      this.isRedisConnected = false;
    }
    this.memoryStore.clear();
  }
}

export const cache = new CacheAdapter();
