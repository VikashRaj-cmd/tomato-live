import { startDispatchWorker } from './workers/dispatch.worker';

const worker = startDispatchWorker();

console.log(`[dispatch-worker] ready on order-dispatch [${process.env.NODE_ENV || 'development'}]`);

const shutdown = async () => {
  await worker.close();
  process.exit(0);
};

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
