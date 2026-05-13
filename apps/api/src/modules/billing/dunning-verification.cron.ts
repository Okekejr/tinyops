import { Injectable, Inject } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import IORedis from 'ioredis';
import { getDb, organizations } from '@tinyops/db';
import { eq, and, isNotNull, asc } from 'drizzle-orm';
import { TIME_MS, DUNNING_SCHEDULE } from '@tinyops/shared';
import { logger as rootLogger } from '../../common/logger';
import { QUEUE_NAMES, CRON_PATTERNS } from '../../common/queue-config';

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

      for (const org of pastDueOrgs) {
        if (!org.paymentFailedAt) continue;
        if (org.plan === 'free') continue;

        const daysSinceFailure = (Date.now() - org.paymentFailedAt.getTime()) / TIME_MS.ONE_DAY;

        const emailTypes = Object.values(DUNNING_SCHEDULE);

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

          const remainingDelay = Math.max(0, (delay - daysSinceFailure) * TIME_MS.ONE_DAY);
          const isOverdue = daysSinceFailure > delay + 0.5;
          try {
            await this.paymentFailureQueue.add(
              type,
              {
                orgId: org.id,
                emailType: type,
                isOverdue,
                daysSinceFailure: Math.floor(daysSinceFailure),
                daysRemaining: Math.max(0, 14 - Math.floor(daysSinceFailure)),
              },
              { delay: remainingDelay, removeOnComplete: { count: 10 }, removeOnFail: { count: 5 }, jobId },
            );
            this.sentThisSweep.add(sentKey);
            reEnqueued++;
          } catch (err) {
            log.error({ error: String(err), orgId: org.id, emailType: type }, 'Dunning verification: failed to re-enqueue');
          }
        }
      }

      if (reEnqueued > 0) {
        log.warn({ reEnqueued, totalChecked: pastDueOrgs.length }, 'Dunning verification: re-enqueued missing reminder jobs');
      } else {
        log.info({ totalChecked: pastDueOrgs.length }, 'Dunning verification: all jobs present');
      }
    } finally {
      this.sentThisSweep.clear();
      this.sweepInProgress = false;
    }
  }
}
