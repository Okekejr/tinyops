import { Queue, Worker, type ConnectionOptions } from 'bullmq';
import type { ExecutionsService } from '../modules/executions/executions.service';

export async function createStaleExecutionCleanup(
  connection: ConnectionOptions,
  executionsService: ExecutionsService,
) {
  const cleanupQueue = new Queue('cleanup', { connection });

  await cleanupQueue.add('stale-check', {}, {
    repeat: { every: 5 * 60 * 1000 },
  });

  const worker = new Worker(
    'cleanup',
    async () => {
      const staleThreshold = new Date(Date.now() - 5 * 60 * 1000);
      const count = await executionsService.markStaleAsTimeout(staleThreshold);
      if (count > 0) {
        console.log(`Marked ${count} stale executions as timeout`);
      }
    },
    { connection },
  );

  worker.on('failed', (job, err) => {
    console.error(`Stale cleanup job ${job?.id} failed:`, err.message);
  });

  return { queue: cleanupQueue, worker };
}
