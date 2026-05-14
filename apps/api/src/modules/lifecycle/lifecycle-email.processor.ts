import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Injectable } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Job, Queue } from 'bullmq';
import { logger } from '../../common/logger';
import { QUEUE_NAMES } from '../../common/queue-config';
import { LifecycleStateService, type LifecycleState } from './lifecycle-state.service';
import { LifecycleEmailService } from './lifecycle-email.service';
import { getDb, lifecycleEmails, LIFECYCLE_STATUS } from '@tinyops/db';
import { eq, and, isNull, lte } from 'drizzle-orm';
import { SKIP_THRESHOLDS, type LifecycleDay } from './lifecycle.constants';

export interface LifecycleJobData {
  userId: string;
  orgId: string;
  sequenceDay: LifecycleDay;
  lifecycleEmailId: string;
}

@Processor(QUEUE_NAMES.LIFECYCLE_EMAILS, { concurrency: 3 })
@Injectable()
export class LifecycleEmailProcessor extends WorkerHost {
  constructor(
    private readonly stateService: LifecycleStateService,
    private readonly emailService: LifecycleEmailService,
    @InjectQueue(QUEUE_NAMES.LIFECYCLE_EMAILS) private readonly lifecycleQueue: Queue,
  ) {
    super();
  }

  async process(job: Job<LifecycleJobData>): Promise<void> {
    if (job.name === 'lifecycle-orphan-check') {
      await this.processOrphans();
      return;
    }

    const { userId, orgId, sequenceDay, lifecycleEmailId } = job.data;
    const db = getDb();

    const [record] = await db.select({ status: lifecycleEmails.status })
      .from(lifecycleEmails)
      .where(eq(lifecycleEmails.id, lifecycleEmailId))
      .limit(1);

    if (!record || record.status !== LIFECYCLE_STATUS.PENDING) {
      logger.info({ lifecycleEmailId, status: record?.status }, 'Lifecycle email no longer pending, skipping');
      return;
    }

    const state = await this.stateService.getUserState(userId, orgId);

    const skipResult = this.stateService.shouldSkipFromState(state);
    if (skipResult.skip) {
      await this.markSkipped(lifecycleEmailId, skipResult.reason!);
      return;
    }

    const unsubscribed = await this.emailService.isUnsubscribed(userId, orgId);
    if (unsubscribed) {
      await this.markSkipped(lifecycleEmailId, 'unsubscribed');
      return;
    }

    if (sequenceDay > 3 && state.sequenceEmailsSent >= 2 && !state.lastEmailOpenedAt) {
      await this.markSkipped(lifecycleEmailId, 'zero_engagement');
      logger.info({ userId, orgId, sequenceDay }, 'Lifecycle sequence stopped: zero engagement');
      return;
    }

    if (sequenceDay === 3) {
      const shouldDelay = await this.checkAdaptiveDelay(userId, orgId);
      if (shouldDelay) {
        await this.emailService.rescheduleEmail(lifecycleEmailId, 24 * 60 * 60 * 1000);
        return;
      }
    }

    const daySkip = this.shouldSkipDay(sequenceDay, state);
    if (daySkip.skip) {
      await this.markSkipped(lifecycleEmailId, daySkip.reason!);
      return;
    }

    const variant = this.selectVariant(sequenceDay, state);

    await this.emailService.sendLifecycleEmail({
      userId,
      orgId,
      sequenceDay,
      variant,
      state,
      lifecycleEmailId,
    });

    await db.update(lifecycleEmails)
      .set({ status: LIFECYCLE_STATUS.SENT, variant, sentAt: new Date() })
      .where(eq(lifecycleEmails.id, lifecycleEmailId));

    logger.info({ userId, orgId, sequenceDay, variant }, 'Lifecycle email sent');
  }

  private shouldSkipDay(day: LifecycleDay, state: LifecycleState): { skip: boolean; reason?: string } {
    switch (day) {
      case 1:
        if (state.hasActiveRules && state.hasExecutions) {
          return { skip: true, reason: 'already_activated' };
        }
        return { skip: false };

      case 3:
        return { skip: false };

      case 7:
        if (state.hasUpgraded) {
          return { skip: true, reason: 'already_upgraded' };
        }
        return { skip: false };

      case 14:
        if (state.hasUpgraded) {
          return { skip: true, reason: 'already_upgraded' };
        }
        return { skip: false };

      default:
        return { skip: false };
    }
  }

  private selectVariant(day: LifecycleDay, state: LifecycleState): string {
    switch (day) {
      case 1:
        if (!state.hasIntegration) return 'no_integration';
        return 'has_integration';

      case 3:
        if (state.hasExecutions && state.issuesFoundCount > 0) return 'active_with_issues';
        if (state.hasExecutions) return 'active_no_issues';
        if (state.hasIntegration) return 'connected_no_executions';
        return 'inactive';

      case 7:
        if (state.activeRuleCount < SKIP_THRESHOLDS.DAY_7_MIN_RULES &&
            state.executionCount < SKIP_THRESHOLDS.DAY_7_MIN_EXECUTIONS) {
          return 'tips';
        }
        if (state.executionCount > 10) return 'power_user';
        return 'standard';

      case 14:
        if (state.executionCount > 0) return 'active_free';
        return 'dormant_free';

      default:
        return 'default';
    }
  }

  private async checkAdaptiveDelay(userId: string, orgId: string): Promise<boolean> {
    const db = getDb();
    const [day1Record] = await db.select({
      openedAt: lifecycleEmails.openedAt,
      sentAt: lifecycleEmails.sentAt,
      status: lifecycleEmails.status,
    })
      .from(lifecycleEmails)
      .where(and(
        eq(lifecycleEmails.userId, userId),
        eq(lifecycleEmails.orgId, orgId),
        eq(lifecycleEmails.sequenceDay, 1),
      ))
      .limit(1);

    if (!day1Record || day1Record.status !== LIFECYCLE_STATUS.SENT) return false;
    if (day1Record.openedAt) return false;

    const sentAt = day1Record.sentAt;
    if (sentAt && Date.now() - sentAt.getTime() < 48 * 60 * 60 * 1000) {
      return true;
    }

    return false;
  }

  private async markSkipped(id: string, reason: string): Promise<void> {
    const db = getDb();
    await db.update(lifecycleEmails)
      .set({ status: LIFECYCLE_STATUS.SKIPPED, skipReason: reason })
      .where(eq(lifecycleEmails.id, id));
  }

  private async processOrphans(): Promise<void> {
    const db = getDb();
    const orphans = await db.select({
      id: lifecycleEmails.id,
      userId: lifecycleEmails.userId,
      orgId: lifecycleEmails.orgId,
      sequenceDay: lifecycleEmails.sequenceDay,
    })
      .from(lifecycleEmails)
      .where(and(
        eq(lifecycleEmails.status, LIFECYCLE_STATUS.PENDING),
        isNull(lifecycleEmails.jobId),
        lte(lifecycleEmails.scheduledFor, new Date()),
      ))
      .limit(10);

    const updates: Array<{ id: string; jobId: string }> = [];

    // eslint-disable-next-line tinyops/no-await-in-loop -- bounded to max 10 items
    for (const orphan of orphans) {
      try {
        const enqueued = await this.lifecycleQueue.add(
          `lifecycle-day-${orphan.sequenceDay}`,
          { userId: orphan.userId, orgId: orphan.orgId, sequenceDay: orphan.sequenceDay, lifecycleEmailId: orphan.id },
          { attempts: 3, backoff: { type: 'exponential', delay: 60_000 } },
        );
        updates.push({ id: orphan.id, jobId: enqueued.id! });
      } catch (err) {
        logger.error({ err: String(err), lifecycleEmailId: orphan.id }, 'Failed to re-enqueue orphan');
      }
    }

    if (updates.length > 0) {
      await Promise.all(
        updates.map((u) => db.update(lifecycleEmails).set({ jobId: u.jobId }).where(eq(lifecycleEmails.id, u.id))),
      );
      logger.info({ count: updates.length }, 'Re-enqueued orphan lifecycle emails');
    }
  }
}
