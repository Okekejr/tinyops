import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Job } from 'bullmq';
import { getDb, failedOperations } from '@tinyops/db';
import { sql } from 'drizzle-orm';
import { FAILED_OPERATION_STATUS } from '@tinyops/shared';
import { logger } from '../../common/logger';

const CLEANUP_BATCH_SIZE = 5000;
const CLEANUP_TIMEOUT_MS = 30_000;

@Processor('system-maintenance', { concurrency: 1 })
export class FailedOperationsCleanupProcessor extends WorkerHost {
  async process(job: Job): Promise<void> {
    if (job.name !== 'cleanup-failed-operations') return;

    const db = getDb();
    let totalDeleted = 0;
    const startTime = Date.now();

    while (Date.now() - startTime < CLEANUP_TIMEOUT_MS) {
      const result = await db.execute(sql`
        DELETE FROM ${failedOperations}
        WHERE ${failedOperations.id} IN (
          SELECT ${failedOperations.id} FROM ${failedOperations}
          WHERE ${failedOperations.status} IN (${FAILED_OPERATION_STATUS.RESOLVED}, ${FAILED_OPERATION_STATUS.DISMISSED})
          AND ${failedOperations.resolvedAt} < NOW() - INTERVAL '30 days'
          LIMIT ${CLEANUP_BATCH_SIZE}
        )
      `);

      const deletedCount = Number((result as unknown as { rowCount: number }).rowCount ?? 0);
      totalDeleted += deletedCount;

      if (deletedCount < CLEANUP_BATCH_SIZE) break;
    }

    if (Date.now() - startTime >= CLEANUP_TIMEOUT_MS) {
      logger.warn({ totalDeleted }, 'Cleanup processor hit timeout — will continue next run');
    }

    logger.info({ deletedCount: totalDeleted }, 'Cleaned up old failed operations');
  }
}
