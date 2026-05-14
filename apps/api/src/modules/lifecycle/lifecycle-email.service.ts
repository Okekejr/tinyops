import { Injectable } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { getDb, users, organizations, notificationPreferences, lifecycleEmails, LIFECYCLE_STATUS } from '@tinyops/db';
import { eq, and } from 'drizzle-orm';
import { EmailQueueService } from '../notifications/email-queue.service';
import { NotificationsService } from '../notifications/notifications.service';
import { LifecyclePromoService } from './lifecycle-promo.service';
import { appConfig } from '../../common/app-config';
import { LIFECYCLE_SUBJECTS, LIFECYCLE_ORDINALS, SEQUENCE_SUBTITLES, type LifecycleDay } from './lifecycle.constants';
import { QUEUE_NAMES, JOB_RETENTION } from '../../common/queue-config';
import { NOTIFICATION_CATEGORIES } from '../notifications/constants';
import type { LifecycleState } from './lifecycle-state.service';
import { logger } from '../../common/logger';

interface SendParams {
  userId: string;
  orgId: string;
  sequenceDay: LifecycleDay;
  variant: string;
  state: LifecycleState;
  lifecycleEmailId: string;
}

@Injectable()
export class LifecycleEmailService {
  constructor(
    private readonly emailQueue: EmailQueueService,
    private readonly notificationsService: NotificationsService,
    private readonly promoService: LifecyclePromoService,
    @InjectQueue(QUEUE_NAMES.LIFECYCLE_EMAILS) private readonly lifecycleQueue: Queue,
  ) {}

  async sendLifecycleEmail(params: SendParams): Promise<void> {
    const { userId, orgId, sequenceDay, variant, state, lifecycleEmailId } = params;
    const db = getDb();

    const [user] = await db.select({ email: users.email, firstName: users.name })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);

    if (!user) {
      logger.warn({ userId }, 'Lifecycle email: user not found at send time');
      throw new Error(`User ${userId} not found at send time`);
    }

    const [org] = await db.select({ name: organizations.name })
      .from(organizations)
      .where(eq(organizations.id, orgId))
      .limit(1);

    const unsubscribeToken = await this.notificationsService.getOrCreateUnsubscribeToken(userId, orgId);
    const unsubscribeUrl = `${appConfig.frontendUrl}/unsubscribe/${unsubscribeToken}?c=onboarding`;

    const subject = this.getSubject(sequenceDay, variant, state);
    const templateId = this.getTemplateId(sequenceDay);

    let promoCode: string | undefined;
    let promoExpiresAt: string | undefined;
    if (sequenceDay === 14) {
      const promo = await this.promoService.createPromoCode(orgId);
      if (promo) {
        promoCode = promo.code;
        promoExpiresAt = promo.expiresAt.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });
      }
    }

    await this.emailQueue.queueEmail({
      to: user.email,
      subject,
      templateId,
      data: {
        firstName: user.firstName ?? user.email.split('@')[0],
        workspaceName: org?.name ?? 'Your workspace',
        variant,
        state: {
          hasIntegration: state.hasIntegration,
          integrationCount: state.integrationCount,
          activeRuleCount: state.activeRuleCount,
          executionCount: state.executionCount,
          issuesFoundCount: state.issuesFoundCount,
          topIssues: state.topIssues,
          usagePercent: state.usagePercent,
          memberCount: state.memberCount,
        },
        emailOrdinal: LIFECYCLE_ORDINALS[sequenceDay],
        sequenceTotal: 5,
        sequenceSubtitle: SEQUENCE_SUBTITLES[sequenceDay],
        lifecycleEmailId,
        appUrl: appConfig.frontendUrl,
        unsubscribeUrl,
        ...(promoCode && { promoCode, promoExpiresAt }),
      },
      notificationId: null,
      unsubscribeUrl,
      tags: [{ name: 'lifecycleEmailId', value: lifecycleEmailId }],
    });
  }

  async isUnsubscribed(userId: string, orgId: string): Promise<boolean> {
    const db = getDb();
    const [pref] = await db.select({ emailEnabled: notificationPreferences.emailEnabled })
      .from(notificationPreferences)
      .where(and(
        eq(notificationPreferences.userId, userId),
        eq(notificationPreferences.orgId, orgId),
        eq(notificationPreferences.category, NOTIFICATION_CATEGORIES.ONBOARDING),
      ))
      .limit(1);

    return pref ? !pref.emailEnabled : false;
  }

  async rescheduleEmail(lifecycleEmailId: string, additionalDelayMs: number): Promise<void> {
    const db = getDb();
    const [record] = await db.select({
      jobId: lifecycleEmails.jobId,
      scheduledFor: lifecycleEmails.scheduledFor,
    })
      .from(lifecycleEmails)
      .where(eq(lifecycleEmails.id, lifecycleEmailId))
      .limit(1);

    if (!record?.jobId) return;

    try {
      const oldJob = await this.lifecycleQueue.getJob(record.jobId);
      if (oldJob) {
        const jobData = oldJob.data;
        await oldJob.remove();

        const newScheduledFor = new Date(record.scheduledFor.getTime() + additionalDelayMs);
        const delayFromNow = Math.max(0, newScheduledFor.getTime() - Date.now());
        const newJobId = `lifecycle-${jobData.orgId}-day-${jobData.sequenceDay}-${Date.now()}`;

        const newJob = await this.lifecycleQueue.add(
          `lifecycle-day-${jobData.sequenceDay}`,
          jobData,
          {
            delay: delayFromNow,
            jobId: newJobId,
            removeOnComplete: { count: JOB_RETENTION.SHORT_COMPLETE },
            removeOnFail: { count: JOB_RETENTION.SHORT_FAIL },
            attempts: 3,
            backoff: { type: 'exponential', delay: 60_000 },
          },
        );

        await db.update(lifecycleEmails)
          .set({ jobId: newJob.id, scheduledFor: newScheduledFor, status: LIFECYCLE_STATUS.PENDING, skipReason: null })
          .where(eq(lifecycleEmails.id, lifecycleEmailId));
      }
    } catch (error) {
      logger.warn({ error: String(error), lifecycleEmailId }, 'Failed to reschedule lifecycle email');
    }
  }

  private getSubject(day: LifecycleDay, variant: string, state: LifecycleState): string {
    switch (day) {
      case 0: return LIFECYCLE_SUBJECTS[0];
      case 1: return LIFECYCLE_SUBJECTS[1];
      case 3:
        if (variant === 'active_with_issues') return LIFECYCLE_SUBJECTS[3].active(state.issuesFoundCount);
        if (variant === 'active_no_issues') return LIFECYCLE_SUBJECTS[3].noIssues;
        return LIFECYCLE_SUBJECTS[3].inactive;
      case 7:
        return variant === 'tips' ? LIFECYCLE_SUBJECTS[7].tips : LIFECYCLE_SUBJECTS[7].standard;
      case 14: return LIFECYCLE_SUBJECTS[14];
      default: return 'Update from your workspace';
    }
  }

  private getTemplateId(day: LifecycleDay): string {
    const map: Record<LifecycleDay, string> = {
      0: 'welcome',
      1: 'lifecycle-activation',
      3: 'lifecycle-value-demo',
      7: 'lifecycle-case-study',
      14: 'lifecycle-upgrade-offer',
    };
    return map[day];
  }
}
