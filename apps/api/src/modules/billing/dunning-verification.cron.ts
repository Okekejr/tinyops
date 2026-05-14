import { Injectable, Inject } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import pLimit from 'p-limit';
import IORedis from 'ioredis';
import { getDb, organizations } from '@tinyops/db';
import { eq, and, isNotNull, asc } from 'drizzle-orm';
import { TIME_MS, DUNNING_SCHEDULE } from '@tinyops/shared';
import { logger as rootLogger } from '../../common/logger';
import { QUEUE_NAMES, CRON_PATTERNS } from '../../common/queue-config';
import { appConfig } from '../../common/app-config';

const log = rootLogger.child({ service: 'DunningVerificationCron' });

@Injectable()
export class DunningVerificationCron {
  private sweepInProgress = false;
  private readonly sentThisSweep = new Set<string>();

  constructor(
    @InjectQueue(QUEUE_NAMES.PAYMENT_FAILURE_EMAILS) private readonly paymentFailureQueue: Queue,
    @Inject('REDIS') private readonly redis: IORedis | null,
  ) {}

  @Cron(CRON_PATTERNS.DUNNING_VERIFICATION)
  async verify() {
    if (this.sweepInProgress) {
      log.info('Dunning verification: previous sweep still running, skipping');
      return;
    }
    this.sweepInProgress = true;

    try {
      log.info('Running dunning verification sweep');
      const db = getDb();
      const deadline = Date.now() + appConfig.deadlines.dunningSweepMs;

      const pastDueOrgs = await db
        .select({ id: organizations.id, paymentFailedAt: organizations.paymentFailedAt, plan: organizations.plan })
        .from(organizations)
        .where(and(
          eq(organizations.paymentStatus, 'past_due'),
          isNotNull(organizations.paymentFailedAt),
        ))
        .orderBy(asc(organizations.paymentFailedAt))
        .limit(100);

      try {
        await this.paymentFailureQueue.getJob('__health-check-probe__');
      } catch (probeErr) {
        log.error({ error: String(probeErr) }, 'Dunning verification: BullMQ unavailable, skipping sweep');
        return;
      }

      let reEnqueued = 0;
      let skippedByDeadline = 0;
      const limit = pLimit(appConfig.concurrency.dunningOrgs);

      const tasks = pastDueOrgs.map((org) =>
        limit(async () => {
          if (Date.now() > deadline) {
            skippedByDeadline++;
            return 0;
          }
          return this.processOrg(org);
        }),
      );

      const results = await Promise.allSettled(tasks);
      for (const r of results) {
        if (r.status === 'fulfilled') reEnqueued += r.value;
      }

      if (skippedByDeadline > 0) {
        log.warn(
          { skippedByDeadline, reEnqueued, totalChecked: pastDueOrgs.length },
          'Dunning verification: hit deadline, some orgs deferred to next sweep',
        );
      } else if (reEnqueued > 0) {
        log.warn({ reEnqueued, totalChecked: pastDueOrgs.length }, 'Dunning verification: re-enqueued missing reminder jobs');
      } else {
        log.info({ totalChecked: pastDueOrgs.length }, 'Dunning verification: all jobs present');
      }
    } finally {
      this.sentThisSweep.clear();
      this.sweepInProgress = false;
    }
  }

  private async processOrg(org: { id: string; paymentFailedAt: Date | null; plan: string | null }): Promise<number> {
    if (!org.paymentFailedAt) return 0;
    if (org.plan === 'free') return 0;

    const daysSinceFailure = (Date.now() - org.paymentFailedAt.getTime()) / TIME_MS.ONE_DAY;
    const emailTypes = Object.values(DUNNING_SCHEDULE);
    let enqueued = 0;

    /* eslint-disable tinyops/no-await-in-loop -- bounded 3 iterations per org, sequential intentional for dedup correctness */
    for (const { type, delay } of emailTypes) {
      if (daysSinceFailure < delay) continue;

      const jobId = `${org.id}-${type}`;
      const existingJob = await this.paymentFailureQueue.getJob(jobId).catch(() => null);
      if (existingJob) continue;

      const sentKey = `dunning:sent:${org.id}:${type}`;
      if (this.sentThisSweep.has(sentKey)) continue;

      if (this.redis) {
        try {
          const alreadySent = await this.redis.get(sentKey);
          if (alreadySent) continue;
        } catch {
          // Redis unavailable — fall through to in-memory guard (QR-005)
        }
      }

      // Catch-up: if org is past day-7 but no day-3 record exists, send day-3 too
      if (type !== 'day3' && daysSinceFailure > delay + 1) {
        const earlierTypes = emailTypes.filter((e) => e.delay < delay);
        for (const earlier of earlierTypes) {
          const earlierKey = `dunning:sent:${org.id}:${earlier.type}`;
          if (this.sentThisSweep.has(earlierKey)) continue;
          const earlierJobId = `${org.id}-${earlier.type}`;
          const earlierExists = await this.paymentFailureQueue.getJob(earlierJobId).catch(() => null);
          if (!earlierExists) {
            await this.enqueueEmail(org.id, earlier.type, earlier.delay, daysSinceFailure).catch((err) => {
              log.error({ err, orgId: org.id, type: earlier.type }, 'Catch-up enqueue failed');
            });
          }
        }
      }

      const success = await this.enqueueEmail(org.id, type, delay, daysSinceFailure);
      if (success) enqueued++;
    }
    /* eslint-enable tinyops/no-await-in-loop */

    return enqueued;
  }

  private async enqueueEmail(orgId: string, type: string, delay: number, daysSinceFailure: number): Promise<boolean> {
    const sentKey = `dunning:sent:${orgId}:${type}`;
    const jobId = `${orgId}-${type}`;
    const remainingDelay = Math.max(0, (delay - daysSinceFailure) * TIME_MS.ONE_DAY);
    const isOverdue = daysSinceFailure > delay + 0.5;

    try {
      await this.paymentFailureQueue.add(
        type,
        {
          orgId,
          emailType: type,
          isOverdue,
          daysSinceFailure: Math.floor(daysSinceFailure),
          daysRemaining: Math.max(0, 14 - Math.floor(daysSinceFailure)),
        },
        { delay: remainingDelay, removeOnComplete: { count: 10 }, removeOnFail: { count: 5 }, jobId },
      );
      this.sentThisSweep.add(sentKey);
      return true;
    } catch (err) {
      log.error({ error: String(err), orgId, emailType: type }, 'Dunning verification: failed to re-enqueue');
      return false;
    }
  }
}
