import { Injectable } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { getDb, organizations } from '@tinyops/db';
import { eq, and, isNotNull, asc } from 'drizzle-orm';
import { logger as rootLogger } from '../../common/logger';

const log = rootLogger.child({ service: 'DunningVerificationCron' });

@Injectable()
export class DunningVerificationCron {
  private sweepInProgress = false;

  constructor(
    @InjectQueue('payment-failure-emails') private readonly paymentFailureQueue: Queue,
  ) {}

  @Cron('0 */6 * * *')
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

        const daysSinceFailure = (Date.now() - org.paymentFailedAt.getTime()) / 86400000;

        const emailTypes = [
          { type: 'day3', delay: 3 },
          { type: 'day7', delay: 7 },
          { type: 'day12', delay: 12 },
        ];

        for (const { type, delay } of emailTypes) {
          if (daysSinceFailure >= delay) continue;

          const jobId = `${org.id}-${type}`;
          const existingJob = await this.paymentFailureQueue.getJob(jobId).catch(() => null);
          if (existingJob) continue;

          const remainingDelay = Math.max(0, (delay - daysSinceFailure) * 86400000);
          try {
            await this.paymentFailureQueue.add(
              type,
              { orgId: org.id, emailType: type },
              { delay: remainingDelay, removeOnComplete: { count: 10 }, removeOnFail: { count: 5 }, jobId },
            );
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
      this.sweepInProgress = false;
    }
  }
}
