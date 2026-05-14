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
import { eq, and, isNull, desc, inArray, asc, gt, sql } from 'drizzle-orm';
import { EmailQueueService } from './email-queue.service';
import { NotificationsService } from './notifications.service';
import { ProcessorHeartbeatService } from './processor-heartbeat.service';
import { DEFAULT_PREFERENCES, DIGEST_CATEGORIES, CATEGORY_LABELS } from './constants';
import { logger } from '../../common/logger';
import { appConfig } from '../../common/app-config';
import { QUEUE_NAMES, BATCH_SIZES, TIMEOUTS } from '../../common/queue-config';
import { checkTimeoutWarning } from '../../common/timeout-warning';

@Processor(QUEUE_NAMES.DIGEST, {
  concurrency: 1,
  lockDuration: TIMEOUTS.DIGEST_LOCK_DURATION_MS,
  stalledInterval: TIMEOUTS.DIGEST_STALLED_INTERVAL_MS,
})
export class DigestProcessor extends WorkerHost {
  constructor(
    private readonly emailQueue: EmailQueueService,
    private readonly notificationsService: NotificationsService,
    @Inject('REDIS') private readonly redis: IORedis | null,
    private readonly heartbeat: ProcessorHeartbeatService,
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
      if (Date.now() - startTime > TIMEOUTS.DIGEST_JOB_MS) {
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
        .limit(BATCH_SIZES.DIGEST_ORG_BATCH);

      if (orgs.length === 0) break;

      for (const org of orgs) {
        if (Date.now() - startTime > TIMEOUTS.DIGEST_JOB_MS) break;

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

      if (orgs.length < BATCH_SIZES.DIGEST_ORG_BATCH) break;
    }

    await this.redis?.del('digest:cursor');

    const durationMs = Date.now() - startTime;
    checkTimeoutWarning('digest-processor', durationMs, TIMEOUTS.DIGEST_JOB_MS, { orgsProcessed });
    logger.info({ orgsProcessed, digestsSent, durationMs }, 'Digest run completed');
    await this.heartbeat.beat(QUEUE_NAMES.DIGEST);
    return { orgsProcessed, digestsSent, durationMs };
  }

  private async processOrg(org: {
    id: string;
    timezone: string;
    ownerId: string;
  }): Promise<number> {
    const orgHour = this.getHourInTimezone(new Date(), org.timezone);
    if (orgHour < 9) return 0;

    const db = getDb();
    let sent = 0;
    let memberCursor: string | null = null;

    while (true) {
      const conditions = [eq(orgMembers.orgId, org.id)];
      if (memberCursor) conditions.push(gt(orgMembers.userId, memberCursor));

      const batch = await db
        .select({ userId: orgMembers.userId, email: users.email, name: users.name })
        .from(orgMembers)
        .innerJoin(users, eq(users.id, orgMembers.userId))
        .where(and(...conditions))
        .orderBy(asc(orgMembers.userId))
        .limit(BATCH_SIZES.DIGEST_MEMBER_BATCH);

      for (const member of batch) {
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

      if (batch.length < BATCH_SIZES.DIGEST_MEMBER_BATCH) break;
      memberCursor = batch[batch.length - 1].userId;
    }
    return sent;
  }

  private async processUserDigest(
    member: { userId: string; email: string; name: string | null },
    org: { id: string; timezone: string; ownerId: string },
  ): Promise<boolean> {
    const db = getDb();

    const pendingConditions = and(
      eq(notifications.userId, member.userId),
      eq(notifications.orgId, org.id),
      isNull(notifications.emailSentAt),
      inArray(notifications.category, DIGEST_CATEGORIES),
    );

    const pendingItems = await db
      .select({
        id: notifications.id,
        category: notifications.category,
        title: notifications.title,
        body: notifications.body,
        actionUrl: notifications.actionUrl,
        severity: notifications.severity,
        createdAt: notifications.createdAt,
      })
      .from(notifications)
      .where(pendingConditions)
      .orderBy(desc(notifications.createdAt))
      .limit(BATCH_SIZES.MAX_DIGEST_NOTIFICATIONS);

    const [{ totalPending }] = await db
      .select({ totalPending: sql<number>`count(*)::int` })
      .from(notifications)
      .where(pendingConditions);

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

    const todayStr = this.getDateStringInTimezone(new Date(), org.timezone);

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
      const markerDateStr = this.getDateStringInTimezone(latestMarker.createdAt, org.timezone);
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

      const displayItems = catItems.slice(0, BATCH_SIZES.MAX_ITEMS_PER_CATEGORY);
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

    const overflowCount = totalPending > BATCH_SIZES.MAX_DIGEST_NOTIFICATIONS
      ? totalPending - BATCH_SIZES.MAX_DIGEST_NOTIFICATIONS
      : 0;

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
        overflowCount: overflowCount > 0 ? overflowCount : undefined,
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

  private getDateStringInTimezone(date: Date, timezone: string): string {
    try {
      return new Intl.DateTimeFormat('en-CA', { timeZone: timezone }).format(date);
    } catch {
      return date.toISOString().slice(0, 10);
    }
  }
}
