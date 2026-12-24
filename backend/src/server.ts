import app from './app';
import { env } from './config/env';
import { connectRedis, redis } from './config/redis';
import { prisma } from './config/database';
import { enqueueDispatch } from './queue/dispatch.queue';
import { startDispatchWorker } from './workers/dispatch.worker';

const recoverReadyOrders = async (): Promise<void> => {
  const ready = await prisma.order.findMany({ where: { status: 'READY' }, select: { id: true } });
  for (const order of ready) {
    await enqueueDispatch(order.id);
  }
  if (ready.length) console.log(`[startup] re-enqueued ${ready.length} READY order(s)`);
};

const start = async () => {
  await connectRedis();
  await recoverReadyOrders();

  const worker = env.RUN_DISPATCH_WORKER ? startDispatchWorker() : null;
  if (worker) console.log('[dispatch-worker] embedded worker ready');

  const server = app.listen(env.PORT, () => {
    console.log(`🚀 Tomato Live API running on port ${env.PORT} [${env.NODE_ENV}]`);
  });

  const shutdown = async () => {
    server.close();
    if (worker) await worker.close();
    await redis.quit().catch(() => undefined);
    await prisma.$disconnect().catch(() => undefined);
    process.exit(0);
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
};

start().catch((error) => {
  console.error('Failed to start server:', error);
  process.exit(1);
});
