import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Job } from 'bullmq';
import { getDb, organizations, users } from '@tinyops/db';
import { eq } from 'drizzle-orm';
import { PLAN_PRICING, getPlanPrice } from '@tinyops/shared';
import { NotificationsService } from './notifications.service';
import { RecipientResolver } from './recipient-resolver';
import { ProcessorHeartbeatService } from './processor-heartbeat.service';
import { logger } from '../../common/logger';
import { appConfig } from '../../common/app-config';

interface PaymentFailureJobData {
  orgId: string;
  emailType: 'day3' | 'day7' | 'day12';
}

const SEVERITY_MAP: Record<string, 'first' | 'retry' | 'final'> = {
  day3: 'retry',
  day7: 'retry',
  day12: 'final',
};

@Processor('payment-failure-emails', { concurrency: 1 })
export class PaymentFailureProcessor extends WorkerHost {
  constructor(
    private readonly notificationsService: NotificationsService,
    private readonly recipientResolver: RecipientResolver,
    private readonly heartbeat: ProcessorHeartbeatService,
  ) {
    super();
  }

  async process(job: Job<PaymentFailureJobData>): Promise<void> {
    const { orgId, emailType } = job.data;
    const db = getDb();

    const [org] = await db
      .select({
        id: organizations.id,
        plan: organizations.plan,
        ownerId: organizations.ownerId,
        paymentStatus: organizations.paymentStatus,
        name: organizations.name,
      })
      .from(organizations)
      .where(eq(organizations.id, orgId))
      .limit(1);
    if (!org) return;

    if (org.paymentStatus === 'active') return;

    const [owner] = await db
      .select({ email: users.email, name: users.name })
      .from(users)
      .where(eq(users.id, org.ownerId));
    if (!owner?.email) return;

    const frontendUrl = appConfig.frontendUrl;
    const planName =
      (org.plan ?? 'free').charAt(0).toUpperCase() + (org.plan ?? 'free').slice(1);
    const severity = SEVERITY_MAP[emailType] ?? 'retry';
    const attemptNumber = emailType === 'day3' ? 2 : emailType === 'day7' ? 3 : 4;

    const subjects: Record<string, string> = {
      day3: 'Payment retry failed — update needed',
      day7: `Action needed: update your payment method`,
      day12: `Your ${planName} plan will be restricted`,
    };

    await this.notificationsService.notify({
      orgId,
      category: 'billing',
      title: subjects[emailType],
      body: `Payment for ${planName} plan has been failing.`,
      actionUrl: `${frontendUrl}/settings?tab=billing`,
      resourceType: 'billing',
      resourceId: orgId,
      severity: severity === 'final' ? 'danger' : 'warning',
      recipients: await this.recipientResolver.resolve(orgId, 'billing'),
      emailTemplateId: 'payment-failed',
      emailSubject: subjects[emailType],
      emailData: {
        severity,
        firstName: owner.name ?? 'there',
        planName,
        amount: `$${getPlanPrice(org.plan ?? 'free', { fallback: true })}`,
        attemptNumber,
        retryDate:
          emailType === 'day3'
            ? new Date(Date.now() + 4 * 86400000).toLocaleDateString('en-US', {
                month: 'long',
                day: 'numeric',
                year: 'numeric',
              })
            : undefined,
        finalDate: new Date(Date.now() + 2 * 86400000).toLocaleDateString(
          'en-US',
          { month: 'long', day: 'numeric', year: 'numeric' },
        ),
        memberCount: 0,
        ruleCount: 0,
        appUrl: frontendUrl,
      },
    });

    logger.info({ orgId, emailType, severity }, 'Payment failure notification sent');
    await this.heartbeat.beat('payment-failure-emails');
  }
}
