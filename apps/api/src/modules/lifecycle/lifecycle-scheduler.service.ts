import { Injectable } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { getDb, lifecycleEmails, organizations, LIFECYCLE_STATUS } from '@tinyops/db';
import { eq, and, inArray } from 'drizzle-orm';
import { QUEUE_NAMES, JOB_RETENTION } from '../../common/queue-config';
import { LIFECYCLE_DELAYS_MS, type LifecycleDay } from './lifecycle.constants';
import { logger } from '../../common/logger';

@Injectable()
export class LifecycleSchedulerService {
  constructor(
    @InjectQueue(QUEUE_NAMES.LIFECYCLE_EMAILS) private readonly queue: Queue,
  ) {}

  async startSequence(userId: string, orgId: string): Promise<void> {
    const db = getDb();

    const [org] = await db.select({ ownerId: organizations.ownerId, timezone: organizations.timezone })
      .from(organizations)
      .where(eq(organizations.id, orgId))
      .limit(1);

    if (!org || org.ownerId !== userId) {
      logger.debug({ userId, orgId }, 'Lifecycle: not org owner, skipping');
      return;
    }

    const [existingAnyOrg] = await db.select({ id: lifecycleEmails.id })
      .from(lifecycleEmails)
      .where(and(
        eq(lifecycleEmails.userId, userId),
        eq(lifecycleEmails.status, LIFECYCLE_STATUS.PENDING),
      ))
      .limit(1);

    if (existingAnyOrg) {
      logger.debug({ userId, orgId }, 'Lifecycle: user already has active sequence');
      return;
    }

    const now = new Date();
    const daysToSchedule: Array<Exclude<LifecycleDay, 0>> = [1, 3, 7, 14];
    const timezone = org.timezone ?? 'UTC';

    const allRecords = [
      { orgId, userId, sequenceDay: 0, status: LIFECYCLE_STATUS.PENDING, scheduledFor: now },
      ...daysToSchedule.map((day) => ({
        orgId,
        userId,
        sequenceDay: day,
        status: LIFECYCLE_STATUS.PENDING,
        scheduledFor: new Date(now.getTime() + LIFECYCLE_DELAYS_MS[day]),
      })),
    ];

    const inserted = await db.insert(lifecycleEmails)
      .values(allRecords)
      .onConflictDoNothing({ target: [lifecycleEmails.orgId, lifecycleEmails.userId, lifecycleEmails.sequenceDay] })
      .returning();

    if (inserted.length === 0) {
      logger.debug({ userId, orgId }, 'Lifecycle: sequence already exists (conflict)');
      return;
    }

    const pendingRecords = inserted.filter((r) => r.status === LIFECYCLE_STATUS.PENDING);
    const failedEnqueues: string[] = [];

    // eslint-disable-next-line tinyops/no-await-in-loop -- bounded to max 5 lifecycle days per org
    for (const record of pendingRecords) {
      const day = record.sequenceDay as LifecycleDay;
      const delay = day === 0 ? 0 : this.calculateSendTime(LIFECYCLE_DELAYS_MS[day], timezone);
      const actualSendTime = new Date(Date.now() + delay);

      try {
        const job = await this.queue.add(
          `lifecycle-day-${day}`,
          {
            userId,
            orgId,
            sequenceDay: day,
            lifecycleEmailId: record.id,
          },
          {
            delay,
            jobId: `lifecycle-${orgId}-day-${day}`,
            removeOnComplete: { count: JOB_RETENTION.SHORT_COMPLETE },
            removeOnFail: { count: JOB_RETENTION.SHORT_FAIL },
            attempts: 3,
            backoff: { type: 'exponential', delay: 60_000 },
          },
        );

        await db.update(lifecycleEmails)
          .set({ jobId: job.id, scheduledFor: actualSendTime })
          .where(eq(lifecycleEmails.id, record.id));
      } catch (error) {
        logger.error({ error: String(error), lifecycleEmailId: record.id, day }, 'Failed to enqueue lifecycle job');
        failedEnqueues.push(record.id);
      }
    }

    if (failedEnqueues.length > 0) {
      logger.warn({ orgId, failedCount: failedEnqueues.length }, 'Some lifecycle jobs failed to enqueue, orphan cron will retry');
    }

    logger.info({ userId, orgId, scheduled: pendingRecords.length - failedEnqueues.length }, 'Lifecycle sequence started');
  }

  async cancelSequence(orgId: string, reason: string): Promise<void> {
    const db = getDb();

    const pending = await db.select({ id: lifecycleEmails.id, jobId: lifecycleEmails.jobId })
      .from(lifecycleEmails)
      .where(and(
        eq(lifecycleEmails.orgId, orgId),
        eq(lifecycleEmails.status, LIFECYCLE_STATUS.PENDING),
      ))
      .limit(20);

    if (pending.length === 0) return;

    const pendingIds = pending.map((r) => r.id);
    await db.update(lifecycleEmails)
      .set({ status: LIFECYCLE_STATUS.CANCELLED, skipReason: reason })
      .where(inArray(lifecycleEmails.id, pendingIds));

    // eslint-disable-next-line tinyops/no-await-in-loop -- bounded to max 4 items
    for (const record of pending) {
      if (record.jobId) {
        try {
          const job = await this.queue.getJob(record.jobId);
          if (job) await job.remove();
        } catch {
          // Job may be active or already removed — processor will check status
        }
      }
    }

    logger.info({ orgId, reason, cancelled: pending.length }, 'Lifecycle sequence cancelled');
  }

  private calculateSendTime(baseDelayMs: number, timezone: string): number {
    const targetDate = new Date(Date.now() + baseDelayMs);

    try {
      const hourFormatter = new Intl.DateTimeFormat('en-US', {
        timeZone: timezone,
        hour: 'numeric',
        hour12: false,
      });
      const currentHour = parseInt(hourFormatter.format(targetDate), 10);
      if (Number.isNaN(currentHour)) return baseDelayMs;

      const hoursUntil10AM = (10 - currentHour + 24) % 24;
      let adjustedDate = new Date(targetDate.getTime() + hoursUntil10AM * 60 * 60 * 1000);

      const dayFormatter = new Intl.DateTimeFormat('en-US', {
        timeZone: timezone,
        weekday: 'short',
      });
      const weekday = dayFormatter.format(adjustedDate);
      if (weekday === 'Sat') adjustedDate = new Date(adjustedDate.getTime() + 2 * 86_400_000);
      if (weekday === 'Sun') adjustedDate = new Date(adjustedDate.getTime() + 86_400_000);

      return Math.max(0, adjustedDate.getTime() - Date.now());
    } catch {
      return baseDelayMs;
    }
  }
}
