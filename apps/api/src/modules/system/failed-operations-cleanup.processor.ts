import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Job } from 'bullmq';
import { getDb, failedOperations } from '@tinyops/db';
import { sql } from 'drizzle-orm';
import { FAILED_OPERATION_STATUS } from '@tinyops/shared';
import { logger } from '../../common/logger';
import { QUEUE_NAMES, TIMEOUTS, BATCH_SIZES, RETENTION } from '../../common/queue-config';
import { checkTimeoutWarning } from '../../common/timeout-warning';

const CLEANUP_BATCH_SIZE = BATCH_SIZES.CLEANUP;
const CLEANUP_TIMEOUT_MS = TIMEOUTS.CLEANUP_BATCH_MS;

@Processor(QUEUE_NAMES.SYSTEM_MAINTENANCE, { concurrency: 1 })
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
          AND ${failedOperations.resolvedAt} < NOW() - INTERVAL ${sql.raw(`'${RETENTION.FAILED_OPS_DAYS} days'`)}
          LIMIT ${CLEANUP_BATCH_SIZE}
        )
      `);

      const deletedCount = Number((result as unknown as { rowCount: number }).rowCount ?? 0);
      totalDeleted += deletedCount;

      checkTimeoutWarning('failed-ops-cleanup', Date.now() - startTime, CLEANUP_TIMEOUT_MS, { totalDeleted });

      if (deletedCount < CLEANUP_BATCH_SIZE) break;
    }

    if (Date.now() - startTime >= CLEANUP_TIMEOUT_MS) {
      logger.warn({ totalDeleted }, 'Cleanup processor hit timeout — will continue next run');
    }

    logger.info({ deletedCount: totalDeleted }, 'Cleaned up old failed operations');
  }
}
