import { Queue, Worker, type ConnectionOptions } from 'bullmq';
import { logger } from '../common/logger';
import { PrHealthDigestService } from '../modules/pr-health/pr-health-digest.service';

export async function createPrHealthDigestWorker(connection: ConnectionOptions) {
  const queue = new Queue('pr-health-digest', { connection });
  const digestService = new PrHealthDigestService();

  await queue.add('daily-digest', {}, {
    repeat: { pattern: '0 9 * * *' },
  });

  const worker = new Worker(
    'pr-health-digest',
    async () => {
      logger.info('Running PR Health daily digest');
      const result = await digestService.sendDigestsForAllOrgs();
      logger.info({ processed: result.processed }, 'PR Health digest complete');
    },
    { connection },
  );

  worker.on('failed', (job, err) => {
    logger.error({ jobId: job?.id, err: err.message }, 'PR Health digest job failed');
  });

  return { queue, worker };
}
