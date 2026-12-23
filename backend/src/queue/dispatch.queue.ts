import { Queue } from 'bullmq';
import { bullConnection } from './connection';
import { DISPATCH_JOB_NAME, DISPATCH_QUEUE_NAME } from './constants';

export const dispatchQueue = new Queue(DISPATCH_QUEUE_NAME, { connection: bullConnection });

export const enqueueDispatch = async (
  orderId: string,
  options?: { delay?: number },
): Promise<void> => {
  await dispatchQueue.add(
    DISPATCH_JOB_NAME,
    { orderId },
    {
      jobId: `dispatch-${orderId}-${Date.now()}`,
      delay: options?.delay ?? 0,
      attempts: 3,
      backoff: { type: 'exponential', delay: 2000 },
      removeOnComplete: 50,
      removeOnFail: 50,
    },
  );
};
