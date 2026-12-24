import { PrismaClient } from '@prisma/client';
import { env } from './env';

const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };

const databaseUrl = (() => {
  const raw = env.DATABASE_URL;
  if (!raw || raw.includes('connection_limit=')) return raw;
  const separator = raw.includes('?') ? '&' : '?';
  return `${raw}${separator}connection_limit=20&pool_timeout=20`;
})();

export const TX_OPTIONS = { maxWait: 20_000, timeout: 20_000 };

export const prisma =
  globalForPrisma.prisma ??
  new PrismaClient({
    log: process.env.NODE_ENV === 'development' ? ['error', 'warn'] : ['error'],
    datasources: databaseUrl ? { db: { url: databaseUrl } } : undefined,
  });

if (process.env.NODE_ENV !== 'production') globalForPrisma.prisma = prisma;
