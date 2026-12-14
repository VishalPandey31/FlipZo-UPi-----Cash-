import mongoose from 'mongoose';
import { env } from './env.js';

let memoryServer: { stop: () => Promise<unknown>; getUri: () => string } | null = null;

export async function connectDatabase(): Promise<void> {
  if (mongoose.connection.readyState === 1) return;

  let uri = env.MONGODB_URI;

  if (env.USE_IN_MEMORY_DB) {
    const fs = await import('fs');
    const memoryPkg = 'mongodb-memory-server';
    const { MongoMemoryServer } = (await import(memoryPkg)) as {
      MongoMemoryServer: {
        create: (opts?: unknown) => Promise<{ stop: () => Promise<unknown>; getUri: () => string }>;
      };
    };
    const localMongod = 'C:\\Program Files\\MongoDB\\Server\\8.2\\bin\\mongod.exe';
    const instance = await MongoMemoryServer.create(
      fs.existsSync(localMongod) ? { binary: { systemBinary: localMongod } } : undefined
    );
    memoryServer = instance;
    uri = instance.getUri();
    console.info('[DB] Started in-memory MongoDB instance for local dev/testing');
  }

  mongoose.set('strictQuery', true);
  await mongoose.connect(uri, {
    autoIndex: true,
    serverSelectionTimeoutMS: 20000,
    family: 4,
  });

  console.info(`[DB] Connected to MongoDB (${env.USE_IN_MEMORY_DB ? 'in-memory' : 'external'})`);
}

export async function disconnectDatabase(): Promise<void> {
  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect();
  }
  if (memoryServer) {
    await memoryServer.stop();
    memoryServer = null;
  }
}
