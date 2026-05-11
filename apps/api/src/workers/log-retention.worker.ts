import { Queue, Worker, type ConnectionOptions } from 'bullmq';
import { getDb, executions, organizations } from '@tinyops/db';
import { and, eq, gt, asc, sql } from 'drizzle-orm';
import { logger } from '../common/logger';

const BATCH_SIZE = 1000;
const ORG_BATCH_SIZE = 500;
const FREE_RETENTION_DAYS = 30;
const PAID_RETENTION_DAYS = 90;

async function deleteExpiredExecutions(orgIds: string[], threshold: Date): Promise<number> {
  const db = getDb();
  let totalDeleted = 0;
  let deletedCount = BATCH_SIZE;

  while (deletedCount >= BATCH_SIZE) {
    const result = await db.execute(sql`
      DELETE FROM ${executions}
      WHERE id IN (
        SELECT id FROM ${executions}
        WHERE ${executions.orgId} = ANY(${orgIds})
          AND ${executions.startedAt} < ${threshold}
        LIMIT ${BATCH_SIZE}
      )
    `);
    deletedCount = (result as any).rowCount ?? 0;
    totalDeleted += deletedCount;
  }

  return totalDeleted;
}

async function processOrgTier(planCondition: ReturnType<typeof eq>, threshold: Date): Promise<number> {
  const db = getDb();
  let totalDeleted = 0;
  let orgCursor: string | null = null;

  while (true) {
    const conditions: any[] = [planCondition];
    if (orgCursor) conditions.push(gt(organizations.id, orgCursor));

    const orgBatch = await db.select({ id: organizations.id })
      .from(organizations)
      .where(and(...conditions))
      .orderBy(asc(organizations.id))
      .limit(ORG_BATCH_SIZE);

    if (orgBatch.length === 0) break;

    const orgIds = orgBatch.map(o => o.id);
    totalDeleted += await deleteExpiredExecutions(orgIds, threshold);

    if (orgBatch.length < ORG_BATCH_SIZE) break;
    orgCursor = orgBatch[orgBatch.length - 1].id;
  }

  return totalDeleted;
}

export async function createLogRetentionWorker(connection: ConnectionOptions) {
  const queue = new Queue('log-retention', { connection });

  await queue.add('prune-logs', {}, {
    repeat: { pattern: '0 3 * * *' },
  });

  const worker = new Worker(
    'log-retention',
    async () => {
      const now = new Date();
      const freeThreshold = new Date(now.getTime() - FREE_RETENTION_DAYS * 86_400_000);
      const paidThreshold = new Date(now.getTime() - PAID_RETENTION_DAYS * 86_400_000);

      const freeDeleted = await processOrgTier(eq(organizations.plan, 'free'), freeThreshold);
      const paidDeleted = await processOrgTier(sql`${organizations.plan} != 'free'` as any, paidThreshold);

      const totalDeleted = freeDeleted + paidDeleted;
      if (totalDeleted > 0) {
        logger.info({ totalDeleted, freeDeleted, paidDeleted }, 'Pruned old execution logs');
      }
    },
    { connection },
  );

  worker.on('failed', (job, err) => {
    logger.error({ jobId: job?.id, err: err.message }, 'Log retention job failed');
  });

  return { queue, worker };
}
