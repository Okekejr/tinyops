import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Inject } from '@nestjs/common';
import { Job } from 'bullmq';
import type IORedis from 'ioredis';
import {
  getDb,
  notifications,
  organizations,
  orgMembers,
  users,
  notificationPreferences,
} from '@tinyops/db';
import { eq, and, isNull, desc, inArray, asc, gt } from 'drizzle-orm';
import { EmailQueueService } from './email-queue.service';
import { NotificationsService } from './notifications.service';
import { DEFAULT_PREFERENCES } from './constants';
import { logger } from '../../common/logger';
import { appConfig } from '../../common/app-config';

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
const ORG_BATCH_SIZE = 100;
const JOB_TIMEOUT_MS = 240_000;

@Processor('digest', {
  concurrency: 1,
  lockDuration: 300_000,
  stalledInterval: 60_000,
})
export class DigestProcessor extends WorkerHost {
  private static readonly INVALID_TZ_TITLE = 'Invalid timezone setting';
  constructor(
    private readonly emailQueue: EmailQueueService,
    private readonly notificationsService: NotificationsService,
    @Inject('REDIS') private readonly redis: IORedis | null,
  ) {
    super();
  }

  async process(_job: Job): Promise<{ orgsProcessed: number; digestsSent: number; durationMs: number }> {
    const startTime = Date.now();
    logger.info('Digest processor running');
    const db = getDb();

    let orgsProcessed = 0;
    let digestsSent = 0;
    let cursor = await this.redis?.get('digest:cursor') ?? null;

    while (true) {
      if (Date.now() - startTime > JOB_TIMEOUT_MS) {
        logger.warn({ orgsProcessed, cursor }, 'Digest job approaching timeout — stopping');
        break;
      }

      const baseQuery = db
        .select({
          id: organizations.id,
          timezone: organizations.timezone,
          ownerId: organizations.ownerId,
        })
        .from(organizations);

      const filtered = cursor
        ? baseQuery.where(gt(organizations.id, cursor))
        : baseQuery;

      const orgs = await filtered
        .orderBy(asc(organizations.id))
        .limit(ORG_BATCH_SIZE);

      if (orgs.length === 0) break;

      for (const org of orgs) {
        if (Date.now() - startTime > JOB_TIMEOUT_MS) break;

        try {
          const sent = await this.processOrg(org);
          digestsSent += sent;
        } catch (error) {
          logger.warn(
            { orgId: org.id, error: String(error) },
            'Digest processing failed for org — skipping',
          );
        }
        orgsProcessed++;
      }

      cursor = orgs[orgs.length - 1].id;
      await this.redis?.set('digest:cursor', cursor);

      if (orgs.length < ORG_BATCH_SIZE) break;
    }

    await this.redis?.del('digest:cursor');

    const durationMs = Date.now() - startTime;
    logger.info({ orgsProcessed, digestsSent, durationMs }, 'Digest run completed');
    return { orgsProcessed, digestsSent, durationMs };
  }

  private async processOrg(org: {
    id: string;
    timezone: string;
    ownerId: string;
  }): Promise<number> {
    if (!this.isValidTimezone(org.timezone)) {
      logger.error({ timezone: org.timezone, orgId: org.id }, 'Invalid timezone in org — skipping digest');
      await this.notifyInvalidTimezone(org);
      return 0;
    }

    const orgHour = this.getHourInTimezone(new Date(), org.timezone, org.id);
    if (orgHour < 9) return 0;

    const db = getDb();
    const members = await db
      .select({ userId: orgMembers.userId, email: users.email, name: users.name })
      .from(orgMembers)
      .innerJoin(users, eq(users.id, orgMembers.userId))
      .where(eq(orgMembers.orgId, org.id));

    let sent = 0;
    for (const member of members) {
      try {
        const didSend = await this.processUserDigest(member, org);
        if (didSend) sent++;
      } catch (error) {
        logger.warn(
          { userId: member.userId, orgId: org.id, error: String(error) },
          'Digest failed for user — skipping',
        );
      }
    }
    return sent;
  }

  private async processUserDigest(
    member: { userId: string; email: string; name: string | null },
    org: { id: string; timezone: string; ownerId: string },
  ): Promise<boolean> {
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
      .orderBy(desc(notifications.createdAt))
      .limit(MAX_ITEMS_PER_CATEGORY * DIGEST_CATEGORIES.length);

    const userPrefs = await db
      .select({
        category: notificationPreferences.category,
        emailFrequency: notificationPreferences.emailFrequency,
      })
      .from(notificationPreferences)
      .where(
        and(
          eq(notificationPreferences.userId, member.userId),
          eq(notificationPreferences.orgId, org.id),
        ),
      );

    const prefMap = new Map(userPrefs.map((p) => [p.category, p]));

    const digestEligible = pendingItems.filter((item) => {
      const pref = prefMap.get(item.category);
      const frequency =
        pref?.emailFrequency ??
        DEFAULT_PREFERENCES[item.category]?.emailFrequency ??
        'daily_digest';
      return frequency === 'daily_digest';
    });

    if (digestEligible.length === 0) return false;

    const todayStr = this.getDateStringInTimezone(new Date(), org.timezone, org.id);

    const [latestMarker] = await db
      .select({ createdAt: notifications.createdAt })
      .from(notifications)
      .where(
        and(
          eq(notifications.userId, member.userId),
          eq(notifications.orgId, org.id),
          eq(notifications.category, '_digest_sent'),
        ),
      )
      .orderBy(desc(notifications.createdAt))
      .limit(1);

    if (latestMarker?.createdAt) {
      const markerDateStr = this.getDateStringInTimezone(latestMarker.createdAt, org.timezone, org.id);
      if (todayStr === markerDateStr) return false;
    }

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

    if (sections.length === 0) return false;

    const now = new Date();
    const frontendUrl = appConfig.frontendUrl;

    await this.emailQueue.queueEmail({
      to: member.email,
      subject: `Daily digest: ${digestEligible.length} notification${digestEligible.length !== 1 ? 's' : ''}`,
      templateId: 'daily-digest',
      data: {
        firstName: member.name ?? member.email.split('@')[0],
        date: this.formatDateForEmail(now, org.timezone),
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
    return true;
  }

  private isValidTimezone(timezone: string): boolean {
    try {
      Intl.DateTimeFormat(undefined, { timeZone: timezone });
      return true;
    } catch {
      return false;
    }
  }

  private async notifyInvalidTimezone(org: { id: string; ownerId: string; timezone: string }): Promise<void> {
    const db = getDb();

    const [recent] = await db
      .select({ id: notifications.id })
      .from(notifications)
      .where(
        and(
          eq(notifications.orgId, org.id),
          eq(notifications.category, 'integration_issues'),
          eq(notifications.title, DigestProcessor.INVALID_TZ_TITLE),
          gt(notifications.createdAt, new Date(Date.now() - 24 * 60 * 60 * 1000)),
        ),
      )
      .limit(1);

    if (recent) return;

    await db.insert(notifications).values({
      userId: org.ownerId,
      orgId: org.id,
      category: 'integration_issues',
      title: DigestProcessor.INVALID_TZ_TITLE,
      body: 'Your organization timezone is not recognized. Digest delivery is suspended until you select a valid timezone in Settings.',
      severity: 'warning',
      actionUrl: '/settings/organization',
    });
  }

  private getHourInTimezone(date: Date, timezone: string, orgId: string): number {
    try {
      const formatted = date.toLocaleString('en-US', {
        hour: 'numeric',
        hour12: false,
        timeZone: timezone,
      });
      const hour = parseInt(formatted, 10);
      if (Number.isNaN(hour)) {
        logger.error({ timezone, orgId }, 'Timezone format returned NaN — falling back to UTC');
        return date.getUTCHours();
      }
      return hour;
    } catch {
      logger.error({ timezone, orgId }, 'Timezone formatting failed — falling back to UTC');
      return date.getUTCHours();
    }
  }

  private getDateStringInTimezone(date: Date, timezone: string, orgId: string): string {
    try {
      return new Intl.DateTimeFormat('en-CA', { timeZone: timezone }).format(date);
    } catch {
      logger.error({ timezone, orgId }, 'Timezone formatting failed — falling back to UTC');
      return date.toISOString().slice(0, 10);
    }
  }

  private formatDateForEmail(date: Date, timezone: string): string {
    try {
      return date.toLocaleDateString('en-US', {
        month: 'long',
        day: 'numeric',
        year: 'numeric',
        timeZone: timezone,
      });
    } catch {
      return date.toLocaleDateString('en-US', {
        month: 'long',
        day: 'numeric',
        year: 'numeric',
        timeZone: 'UTC',
      });
    }
  }
}
