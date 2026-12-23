import { Job, Worker } from 'bullmq';
import { bullConnection } from '../queue/connection';
import { DISPATCH_JOB_NAME, DISPATCH_QUEUE_NAME } from '../queue/constants';
import { dispatchOrder } from '../modules/dispatch/dispatch.service';

interface DispatchJobData {
  orderId: string;
}

export const startDispatchWorker = (): Worker<DispatchJobData> => {
  const worker = new Worker<DispatchJobData>(
    DISPATCH_QUEUE_NAME,
    async (job: Job<DispatchJobData>) => {
      if (job.name !== DISPATCH_JOB_NAME) return null;

      console.log(`[dispatch-worker] received order=${job.data.orderId}`);
      const result = await dispatchOrder(job.data.orderId);
      console.log(`[dispatch-worker] result ${JSON.stringify(result)}`);
      return result;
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
