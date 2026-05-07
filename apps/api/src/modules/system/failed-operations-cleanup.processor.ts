import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Job } from 'bullmq';
import { getDb, failedOperations } from '@tinyops/db';
import { sql } from 'drizzle-orm';
import { logger } from '../../common/logger';

@Processor('system-maintenance', { concurrency: 1 })
export class FailedOperationsCleanupProcessor extends WorkerHost {
  async process(job: Job): Promise<void> {
    if (job.name !== 'cleanup-failed-operations') return;

    const db = getDb();
    const result = await db
      .delete(failedOperations)
      .where(sql`${failedOperations.status} IN ('resolved', 'dismissed') AND ${failedOperations.resolvedAt} < NOW() - INTERVAL '30 days'`)
      .returning({ id: failedOperations.id });

    logger.info({ deletedCount: result.length }, 'Cleaned up old failed operations');
  }
}
