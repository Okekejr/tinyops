import 'reflect-metadata';
import { Worker, Queue } from 'bullmq';
import IORedis from 'ioredis';
import { logger } from './common/logger';
import { getDb, rules, executions } from '@tinyops/db';
import { eq, and, isNull, lt } from 'drizzle-orm';

const redisUrl = process.env.REDIS_URL ?? 'redis://localhost:6379';
const connection = new IORedis(redisUrl, { maxRetriesPerRequest: null });

logger.info({ redisUrl: redisUrl.replace(/\/\/.*@/, '//***@') }, 'Worker starting');

const ruleWorker = new Worker(
  'rules',
  async (job) => {
    const { ruleId } = job.data;
    logger.info({ ruleId, jobId: job.id }, 'Processing rule execution');

    const db = getDb();
    const [rule] = await db.select().from(rules).where(eq(rules.id, ruleId)).limit(1);
    if (!rule || !rule.enabled) {
      logger.info({ ruleId }, 'Rule not found or disabled, skipping');
      return;
    }

    const [execution] = await db.insert(executions).values({
      orgId: rule.orgId,
      ruleId: rule.id,
      status: 'running',
    }).returning();

    try {
      await db.update(executions).set({
        status: 'success',
        completedAt: new Date(),
        durationMs: Date.now() - new Date(execution.startedAt!).getTime(),
      }).where(and(eq(executions.id, execution.id), isNull(executions.completedAt)));

      await db.update(rules).set({
        lastRunAt: new Date(),
        lastStatus: 'success',
        runCount: (rule.runCount ?? 0) + 1,
      }).where(eq(rules.id, rule.id));

      logger.info({ ruleId, executionId: execution.id }, 'Rule execution completed');
    } catch (error) {
      await db.update(executions).set({
        status: 'failure',
        error: String(error),
        completedAt: new Date(),
        durationMs: Date.now() - new Date(execution.startedAt!).getTime(),
      }).where(and(eq(executions.id, execution.id), isNull(executions.completedAt)));

      await db.update(rules).set({
        lastRunAt: new Date(),
        lastStatus: 'failure',
      }).where(eq(rules.id, rule.id));

      logger.error({ ruleId, error: String(error) }, 'Rule execution failed');
    }
  },
  { connection, concurrency: 10 },
);

ruleWorker.on('failed', (job, err) => {
  logger.error({ jobId: job?.id, error: err.message }, 'Worker job failed');
});

ruleWorker.on('ready', () => {
  logger.info('Rule executor worker ready');
});

const cleanupWorker = new Worker(
  'cleanup',
  async () => {
    const db = getDb();
    const threshold = new Date(Date.now() - 5 * 60 * 1000);
    const result = await db.update(executions).set({
      status: 'timeout',
      completedAt: new Date(),
      error: 'Worker crashed or timed out',
    }).where(and(
      eq(executions.status, 'running'),
      lt(executions.startedAt, threshold),
      isNull(executions.completedAt),
    ));
    const count = (result as unknown as { rowCount: number }).rowCount ?? 0;
    if (count > 0) logger.info({ count }, 'Marked stale executions as timeout');
  },
  { connection },
);

const cleanupQueue = new Queue('cleanup', { connection });
cleanupQueue.add('stale-check', {}, { repeat: { every: 5 * 60 * 1000 } }).catch(() => {});

logger.info('Workers started — listening for jobs on "rules" and "cleanup" queues');

process.on('SIGTERM', async () => {
  logger.info('SIGTERM received, shutting down workers');
  await ruleWorker.close();
  await cleanupWorker.close();
  process.exit(0);
});
