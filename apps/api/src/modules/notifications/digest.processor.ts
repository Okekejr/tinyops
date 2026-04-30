import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Job } from 'bullmq';
import {
  getDb,
  notifications,
  organizations,
  orgMembers,
  users,
  notificationPreferences,
} from '@tinyops/db';
import { eq, and, isNull, desc, inArray, sql } from 'drizzle-orm';
import { EmailQueueService } from './email-queue.service';
import { NotificationsService } from './notifications.service';
import { logger } from '../../common/logger';

const DIGEST_CATEGORIES = [
  'pr_health',
  'rule_alerts',
  'policy_violations',
  'integration_issues',
];

const CATEGORY_LABELS: Record<string, string> = {
  pr_health: 'PR Health',
  rule_alerts: 'Rule Alerts',
  policy_violations: 'Policy Violations',
  integration_issues: 'Integration Issues',
};

const MAX_ITEMS_PER_CATEGORY = 20;

@Processor('digest', { concurrency: 1 })
export class DigestProcessor extends WorkerHost {
  constructor(
    private readonly emailQueue: EmailQueueService,
    private readonly notificationsService: NotificationsService,
  ) {
    super();
  }

  async process(_job: Job): Promise<void> {
    logger.info('Digest processor running');
    const db = getDb();

    const orgs = await db
      .select({
        id: organizations.id,
        timezone: organizations.timezone,
        ownerId: organizations.ownerId,
      })
      .from(organizations);

    for (const org of orgs) {
      try {
        await this.processOrg(org);
      } catch (error) {
        logger.warn(
          { orgId: org.id, error: String(error) },
          'Digest processing failed for org — skipping',
        );
      }
    }
  }

  private async processOrg(org: {
    id: string;
    timezone: string;
    ownerId: string;
  }): Promise<void> {
    const now = new Date();
    const orgHour = this.getHourInTimezone(now, org.timezone);

    if (orgHour < 9) return;

    const db = getDb();

    const members = await db
      .select({ userId: orgMembers.userId, email: users.email, name: users.name })
      .from(orgMembers)
      .innerJoin(users, eq(users.id, orgMembers.userId))
      .where(eq(orgMembers.orgId, org.id));

    for (const member of members) {
      try {
        await this.processUserDigest(member, org, now);
      } catch (error) {
        logger.warn(
          { userId: member.userId, orgId: org.id, error: String(error) },
          'Digest failed for user — skipping',
        );
      }
    }
  }

  private async processUserDigest(
    member: { userId: string; email: string; name: string | null },
    org: { id: string; timezone: string; ownerId: string },
    now: Date,
  ): Promise<void> {
    const db = getDb();

    const pendingItems = await db
      .select()
      .from(notifications)
      .where(
        and(
          eq(notifications.userId, member.userId),
          eq(notifications.orgId, org.id),
          isNull(notifications.emailSentAt),
          inArray(notifications.category, DIGEST_CATEGORIES),
        ),
      )
      .orderBy(desc(notifications.createdAt));

    const digestEligible = [];
    for (const item of pendingItems) {
      const [pref] = await db
        .select({ emailFrequency: notificationPreferences.emailFrequency })
        .from(notificationPreferences)
        .where(
          and(
            eq(notificationPreferences.userId, member.userId),
            eq(notificationPreferences.orgId, org.id),
            eq(notificationPreferences.category, item.category),
          ),
        )
        .limit(1);

      const frequency = pref?.emailFrequency ?? 'daily_digest';
      if (frequency === 'daily_digest') {
        digestEligible.push(item);
      }
    }

    if (digestEligible.length === 0) return;

    const todayStart = this.getStartOfDayInTimezone(now, org.timezone);
    const alreadySent = await db
      .select({ id: notifications.id })
      .from(notifications)
      .where(
        and(
          eq(notifications.userId, member.userId),
          eq(notifications.orgId, org.id),
          eq(notifications.category, '_digest_sent'),
          sql`${notifications.createdAt} >= ${todayStart}`,
        ),
      )
      .limit(1);

    if (alreadySent.length > 0) return;

    const sections: Array<{
      category: string;
      label: string;
      items: Array<{ title: string; detail: string; url?: string }>;
      overflowCount?: number;
    }> = [];

    for (const cat of DIGEST_CATEGORIES) {
      const catItems = digestEligible.filter((i) => i.category === cat);
      if (catItems.length === 0) continue;

      const displayItems = catItems.slice(0, MAX_ITEMS_PER_CATEGORY);
      const overflow = catItems.length - displayItems.length;

      sections.push({
        category: cat,
        label: CATEGORY_LABELS[cat] ?? cat,
        items: displayItems.map((i) => ({
          title: i.title,
          detail: i.body,
          url: i.actionUrl ?? undefined,
        })),
        overflowCount: overflow > 0 ? overflow : undefined,
      });
    }

    if (sections.length === 0) return;

    const frontendUrl = process.env.FRONTEND_URL ?? 'http://localhost:3000';

    await this.emailQueue.queueEmail({
      to: member.email,
      subject: `Daily digest: ${digestEligible.length} notification${digestEligible.length !== 1 ? 's' : ''}`,
      templateId: 'daily-digest',
      data: {
        firstName: member.name ?? member.email.split('@')[0],
        date: now.toLocaleDateString('en-US', {
          month: 'long',
          day: 'numeric',
          year: 'numeric',
          timeZone: org.timezone,
        }),
        sections,
        appUrl: frontendUrl,
      },
      notificationId: null,
      unsubscribeUrl: `${frontendUrl}/unsubscribe/${await this.notificationsService.getOrCreateUnsubscribeToken(member.userId, org.id)}`,
    });

    await db.insert(notifications).values({
      userId: member.userId,
      orgId: org.id,
      category: '_digest_sent',
      title: 'Daily digest sent',
      body: `${digestEligible.length} items`,
      severity: 'info',
    });

    const sentIds = digestEligible.map((i) => i.id);
    if (sentIds.length > 0) {
      await db
        .update(notifications)
        .set({ emailSentAt: new Date() })
        .where(inArray(notifications.id, sentIds));
    }

    logger.info(
      { userId: member.userId, orgId: org.id, itemCount: digestEligible.length },
      'Digest queued',
    );
  }

  private getHourInTimezone(date: Date, timezone: string): number {
    try {
      const formatted = date.toLocaleString('en-US', {
        hour: 'numeric',
        hour12: false,
        timeZone: timezone,
      });
      return parseInt(formatted, 10);
    } catch {
      return date.getUTCHours();
    }
  }

  private getStartOfDayInTimezone(date: Date, timezone: string): Date {
    try {
      const dayStr = date.toLocaleDateString('en-CA', { timeZone: timezone });
      return new Date(`${dayStr}T00:00:00`);
    } catch {
      const d = new Date(date);
      d.setUTCHours(0, 0, 0, 0);
      return d;
    }
  }
}
