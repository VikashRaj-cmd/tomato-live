import { Job, Worker } from 'bullmq';
import { prisma } from '../config/database';
import { bullConnection } from '../queue/connection';
import { DISPATCH_JOB_NAME, DISPATCH_QUEUE_NAME } from '../queue/constants';

interface DispatchJobData {
  orderId: string;
}

export const startDispatchWorker = (): Worker<DispatchJobData> => {
  const worker = new Worker<DispatchJobData>(
    DISPATCH_QUEUE_NAME,
    async (job: Job<DispatchJobData>) => {
      if (job.name !== DISPATCH_JOB_NAME) return null;

      const order = await prisma.order.findUnique({ where: { id: job.data.orderId } });
      if (!order) throw new Error(`Order ${job.data.orderId} not found`);

      console.log(`[dispatch-worker] received order=${order.id} status=${order.status}`);
      return { orderId: order.id, status: order.status };
    },
    { connection: bullConnection, concurrency: 5 },
  );

  worker.on('completed', (job) => console.log(`[dispatch-worker] completed job=${job.id}`));
  worker.on('failed', (job, error) =>
    console.error(`[dispatch-worker] failed job=${job?.id}: ${error.message}`),
  );
  worker.on('error', (error) => console.error('[dispatch-worker] error:', error));

  return worker;
};
