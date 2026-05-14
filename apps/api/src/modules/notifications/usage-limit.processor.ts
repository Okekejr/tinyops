import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Inject } from '@nestjs/common';
import { Job } from 'bullmq';
import type IORedis from 'ioredis';
import { getDb, organizations, executions, users } from '@tinyops/db';
import { eq, and, gte, gt, sql } from 'drizzle-orm';
import { PLAN_LIMITS, type PlanType } from '@tinyops/shared';
import { NotificationsService } from './notifications.service';
import { RecipientResolver } from './recipient-resolver';
import { ProcessorHeartbeatService } from './processor-heartbeat.service';
import { logger } from '../../common/logger';
import { appConfig } from '../../common/app-config';
import { QUEUE_NAMES } from '../../common/queue-config';

@Processor(QUEUE_NAMES.USAGE_LIMIT, { concurrency: 1, lockDuration: 300_000, stalledInterval: 60_000 })
export class UsageLimitProcessor extends WorkerHost {
  private static readonly JOB_TIMEOUT_MS = 240_000;
  private static readonly PAGE_SIZE = 1000;
  private static readonly BATCH_SIZE = 10;
  private static readonly CURSOR_KEY = 'usage-limit:cursor';
  private static readonly CURSOR_TTL_SECONDS = 7200;

  constructor(
    private readonly notificationsService: NotificationsService,
    private readonly recipientResolver: RecipientResolver,
    @Inject('REDIS') private readonly redis: IORedis | null,
    private readonly heartbeat: ProcessorHeartbeatService,
  ) {
    super();
  }

  async process(_job: Job): Promise<void> {
    const db = getDb();
    const startTime = Date.now();
    let totalProcessed = 0;
    let timedOut = false;

    let cursor = await this.redis?.get(UsageLimitProcessor.CURSOR_KEY) ?? null;

    while (true) {
      if (Date.now() - startTime > UsageLimitProcessor.JOB_TIMEOUT_MS) {
        logger.warn(
          { totalProcessed, cursor, elapsedMs: Date.now() - startTime },
          'Usage-limit job approaching timeout — stopping. Will resume from cursor on next run.',
        );
        timedOut = true;
        break;
      }

      const orgs = cursor
        ? await db
            .select({ id: organizations.id, plan: organizations.plan, name: organizations.name })
            .from(organizations)
            .where(gt(organizations.id, cursor))
            .orderBy(organizations.id)
            .limit(UsageLimitProcessor.PAGE_SIZE)
        : await db
            .select({ id: organizations.id, plan: organizations.plan, name: organizations.name })
            .from(organizations)
            .orderBy(organizations.id)
            .limit(UsageLimitProcessor.PAGE_SIZE);

      if (orgs.length === 0) break;

      for (let i = 0; i < orgs.length; i += UsageLimitProcessor.BATCH_SIZE) {
        if (Date.now() - startTime > UsageLimitProcessor.JOB_TIMEOUT_MS) {
          timedOut = true;
          break;
        }
        const batch = orgs.slice(i, i + UsageLimitProcessor.BATCH_SIZE);
        await Promise.allSettled(batch.map((org) => this.checkOrgUsage(org)));
        totalProcessed += batch.length;
      }

      if (timedOut) break;
      cursor = orgs[orgs.length - 1].id;
      await this.redis?.set(
        UsageLimitProcessor.CURSOR_KEY,
        cursor,
        'EX',
        UsageLimitProcessor.CURSOR_TTL_SECONDS,
      );

      if (orgs.length < UsageLimitProcessor.PAGE_SIZE) break;
    }

    if (!timedOut) {
      await this.redis?.del(UsageLimitProcessor.CURSOR_KEY);
    }

    logger.info(
      { totalProcessed, timedOut, durationMs: Date.now() - startTime },
      timedOut ? 'Usage limit check stopped at timeout' : 'Usage limit check completed',
    );
    await this.heartbeat.beat(QUEUE_NAMES.USAGE_LIMIT);
  }

  private async checkOrgUsage(org: { id: string; plan: string | null; name: string }) {
    const db = getDb();
    const plan = (org.plan ?? 'free') as PlanType;
    const limits = PLAN_LIMITS[plan];
    if (!limits || limits.maxExecutionsPerDay <= 0) return;

    const [{ execToday }] = await db
      .select({ execToday: sql<number>`count(*)::int` })
      .from(executions)
      .where(and(
        eq(executions.orgId, org.id),
        gte(executions.startedAt, sql`date_trunc('day', now())`),
      ));

    const percentage = Math.round((execToday / limits.maxExecutionsPerDay) * 100);

    await this.recordCheckTime(org.id);

    if (percentage < 80) return;

    const frontendUrl = appConfig.frontendUrl;
    const nextPlan = this.getNextPlan(plan);

    const recipients = await this.recipientResolver.resolve(org.id, 'billing');
    const ownerRecipient = recipients[0];
    if (!ownerRecipient) return;

    const [owner] = ownerRecipient.userId
      ? await db.select({ name: users.name }).from(users).where(eq(users.id, ownerRecipient.userId)).limit(1)
      : [{ name: 'there' }];

    await this.notificationsService.notify({
      orgId: org.id,
      category: 'billing',
      title: `Approaching daily limit: ${percentage}%`,
      body: `${execToday} of ${limits.maxExecutionsPerDay} daily executions used.`,
      actionUrl: `${frontendUrl}/settings?tab=billing`,
      resourceType: 'billing',
      resourceId: `usage-${org.id}`,
      severity: percentage >= 90 ? 'danger' : 'warning',
      recipients,
      emailTemplateId: 'usage-limit',
      emailSubject: percentage >= 90
        ? `Running out of executions today. ${percentage}% used`
        : `You're at ${percentage}% of your daily limit`,
      emailData: {
        firstName: owner?.name ?? 'there',
        planName: plan.charAt(0).toUpperCase() + plan.slice(1),
        used: execToday,
        limit: limits.maxExecutionsPerDay,
        percentage,
        nextPlan: nextPlan.name,
        nextLimit: nextPlan.limit,
        appUrl: frontendUrl,
        checkedAt: new Date().toISOString().replace('T', ' ').slice(0, 16) + ' UTC',
      },
      suppressionKey: `usage-limit:${org.id}`,
      suppressionWindowMs: 4 * 3_600_000,
    });

    logger.info({ orgId: org.id, percentage }, 'Usage limit notification sent');
  }

  private async recordCheckTime(orgId: string) {
    if (!this.redis) return;
    try {
      await this.redis.set(`usage-check:${orgId}`, new Date().toISOString(), 'EX', 86400);
    } catch (err) {
      logger.warn({ orgId, err: String(err) }, 'Failed to record usage check time in Redis');
    }
  }

  private getNextPlan(current: PlanType): { name: string; limit: string } {
    const upgrades: Record<string, { name: string; limit: string }> = {
      free: { name: 'Pro', limit: '5,000/day' },
      pro: { name: 'Team', limit: '25,000/day' },
      team: { name: 'Business', limit: '100,000/day' },
      business: { name: 'Enterprise', limit: 'Unlimited' },
    };
    return upgrades[current] ?? { name: 'Pro', limit: '5,000/day' };
  }
}
