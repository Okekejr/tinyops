import { Queue, Worker, type ConnectionOptions } from 'bullmq';
import { getDb, executions, organizations } from '@tinyops/db';
import { lt, and, eq, inArray, sql } from 'drizzle-orm';
import { logger } from '../common/logger';

const BATCH_SIZE = 1000;
const FREE_RETENTION_DAYS = 30;
const PAID_RETENTION_DAYS = 90;

export async function createLogRetentionWorker(connection: ConnectionOptions) {
  const queue = new Queue('log-retention', { connection });

  await queue.add('prune-logs', {}, {
    repeat: { pattern: '0 3 * * *' },
  });

  const worker = new Worker(
    'log-retention',
    async () => {
      const db = getDb();
      const now = new Date();

      const freeThreshold = new Date(now.getTime() - FREE_RETENTION_DAYS * 86_400_000);
      const paidThreshold = new Date(now.getTime() - PAID_RETENTION_DAYS * 86_400_000);

      const freeOrgs = await db.select({ id: organizations.id })
        .from(organizations)
        .where(eq(organizations.plan, 'free'));
      const freeOrgIds = freeOrgs.map((o) => o.id);

      let totalDeleted = 0;

      if (freeOrgIds.length > 0) {
        let deleted = BATCH_SIZE;
        while (deleted === BATCH_SIZE) {
          const result = await db.delete(executions).where(
            and(
              inArray(executions.orgId, freeOrgIds),
              lt(executions.startedAt, freeThreshold),
            ),
          );
          deleted = Math.min((result as unknown as { rowCount: number }).rowCount ?? 0, BATCH_SIZE);
          totalDeleted += deleted;
        }
      }

      const paidOrgs = await db.select({ id: organizations.id })
        .from(organizations)
        .where(sql`${organizations.plan} != 'free'`);
      const paidOrgIds = paidOrgs.map((o) => o.id);

      if (paidOrgIds.length > 0) {
        let deleted = BATCH_SIZE;
        while (deleted === BATCH_SIZE) {
          const result = await db.delete(executions).where(
            and(
              inArray(executions.orgId, paidOrgIds),
              lt(executions.startedAt, paidThreshold),
            ),
          );
          deleted = Math.min((result as unknown as { rowCount: number }).rowCount ?? 0, BATCH_SIZE);
          totalDeleted += deleted;
        }
      }

      if (totalDeleted > 0) {
        logger.info({ totalDeleted }, 'Pruned old execution logs');
      }
    },
    { connection },
  );

  worker.on('failed', (job, err) => {
    logger.error({ jobId: job?.id, err: err.message }, 'Log retention job failed');
  });

  return { queue, worker };
}
