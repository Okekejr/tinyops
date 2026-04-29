import { Queue, Worker, type ConnectionOptions } from 'bullmq';
import type { ExecutionsService } from '../modules/executions/executions.service';
import { logger as rootLogger } from '../common/logger';

const log = rootLogger.child({ service: 'StaleCleanupWorker' });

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
        log.info({ count }, 'Marked stale executions as timeout');
      }
    },
    { connection },
  );

  worker.on('failed', (job, err) => {
    log.error({ jobId: job?.id, err }, 'Stale cleanup job failed');
  });

  return { queue: cleanupQueue, worker };
}
