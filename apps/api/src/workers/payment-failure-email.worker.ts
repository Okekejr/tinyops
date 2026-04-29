import { Queue, Worker, type ConnectionOptions } from 'bullmq';
import { logger } from '../common/logger';
import { getDb, organizations, users } from '@tinyops/db';
import { eq } from 'drizzle-orm';
import { EmailProvider } from '../modules/integrations/providers/email.provider';
import { PLAN_LIMITS } from '@tinyops/shared';

const emailProvider = new EmailProvider();

async function sendEmail(to: string, subject: string, body: string) {
  const result = await emailProvider.executeAction({}, 'send', { to, subject, body });
  if (!result.success) {
    logger.warn({ to, subject, error: result.error }, 'Payment failure email send failed');
  }
}

export async function createPaymentFailureEmailWorker(connection: ConnectionOptions) {
  const queue = new Queue('payment-failure-emails', { connection });

  const worker = new Worker(
    'payment-failure-emails',
    async (job) => {
      const { orgId, emailType } = job.data as { orgId: string; emailType: 'day3' | 'day7' | 'day12' };
      const db = getDb();

      const [org] = await db.select().from(organizations).where(eq(organizations.id, orgId)).limit(1);
      if (!org) return;

      if (org.paymentStatus === 'active') return;

      const [owner] = await db
        .select({ email: users.email, name: users.name })
        .from(users)
        .where(eq(users.id, org.ownerId));
      if (!owner?.email) return;

      const settingsUrl = `${process.env.FRONTEND_URL ?? 'https://app.tinyops.dev'}/settings?tab=billing`;
      const planName = (org.plan ?? 'free').charAt(0).toUpperCase() + (org.plan ?? 'free').slice(1);
      const name = owner.name ?? 'there';

      let subject: string;
      let body: string;

      switch (emailType) {
        case 'day3':
          subject = 'Payment retry failed — update needed';
          body = [
            `Hi ${name},`,
            '',
            `We retried your payment for TinyOps ${planName} and it's still failing.`,
            '',
            `If this isn't resolved, your plan will enter a grace period before being downgraded.`,
            '',
            `Update your payment method:`,
            settingsUrl,
            '',
            '— TinyOps',
          ].join('\n');
          break;
        case 'day7':
          subject = `Update needed: ${planName} plan payment`;
          body = [
            `Hi ${name},`,
            '',
            `Your TinyOps ${planName} payment has been failing for a week.`,
            '',
            `What happens next:`,
            `- Your ${planName} features remain active while Stripe retries`,
            `- After retries are exhausted, your plan will be downgraded to Free`,
            `- You'll lose access to features above the Free tier limits`,
            '',
            `To keep your ${planName} plan:`,
            settingsUrl,
            '',
            `If you intended to cancel, no action needed — your plan will switch to Free automatically.`,
            '',
            '— TinyOps',
          ].join('\n');
          break;
        case 'day12':
          subject = `Your ${planName} plan will be downgraded soon`;
          body = [
            `Hi ${name},`,
            '',
            `Your TinyOps ${planName} payment has been failing for 12 days.`,
            `Your plan will be downgraded to Free when retries are exhausted.`,
            '',
            `After downgrade:`,
            `- Rules limited to ${PLAN_LIMITS.free.maxRules}`,
            `- Executions limited to ${PLAN_LIMITS.free.maxExecutionsPerDay}/day`,
            '',
            `Update your payment method:`,
            settingsUrl,
            '',
            '— TinyOps',
          ].join('\n');
          break;
        default:
          logger.warn({ orgId, emailType }, 'Unknown payment failure email type');
          return;
      }

      await sendEmail(owner.email, subject, body);
    },
    { connection },
  );

  worker.on('failed', (job, err) => {
    logger.error({ jobId: job?.id, err: err.message }, 'Payment failure email job failed');
  });

  return { queue, worker };
}
