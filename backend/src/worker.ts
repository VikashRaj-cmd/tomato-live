import { startDispatchWorker } from './workers/dispatch.worker';
import { connectRedis, redis } from './config/redis';
import { prisma } from './config/database';

const start = async () => {
  await connectRedis();
  const worker = startDispatchWorker();
  console.log(`[dispatch-worker] ready on order-dispatch [${process.env.NODE_ENV || 'development'}]`);

  const shutdown = async () => {
    await worker.close();
    await redis.quit().catch(() => undefined);
    await prisma.$disconnect().catch(() => undefined);
    process.exit(0);
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
};

start().catch((error) => {
  console.error('[dispatch-worker] failed to start:', error);
  process.exit(1);
});
