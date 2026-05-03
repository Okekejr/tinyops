import { Injectable } from '@nestjs/common';
import {
  getDb,
  notifications,
  notificationPreferences,
  unsubscribeTokens,
  users,
} from '@tinyops/db';
import { eq, and, desc, isNull, sql, inArray, or, gte, ne } from 'drizzle-orm';
import { randomBytes } from 'crypto';
import { SuppressionService } from './suppression.service';
import { EmailQueueService } from './email-queue.service';
import type { NotificationRecipient } from './recipient-resolver';
import { logger } from '../../common/logger';
import { appConfig } from '../../common/app-config';
import { MANDATORY_CATEGORIES, DEFAULT_PREFERENCES, QUIET_HOURS_EXEMPT_CATEGORIES } from './constants';

export interface NotifyResult {
  sent: number;
  failed: number;
  failedRecipients: string[];
}

interface NotifyParams {
  orgId: string;
  category: string;
  title: string;
  body: string;
  actionUrl: string;
  resourceType: string;
  resourceId: string;
  severity: 'info' | 'warning' | 'danger' | 'success';
  recipients: NotificationRecipient[];
  emailTemplateId?: string;
  emailData?: Record<string, unknown>;
  emailSubject?: string;
  suppressionKey?: string;
  suppressionWindowMs?: number;
}

@Injectable()
export class NotificationsService {
  constructor(
    private readonly suppression: SuppressionService,
    private readonly emailQueue: EmailQueueService,
  ) {}

  async notify(params: NotifyParams): Promise<NotifyResult> {
    const {
      orgId,
      category,
      title,
      body,
      actionUrl,
      resourceType,
      resourceId,
      severity,
      recipients,
      emailTemplateId,
      emailData,
      emailSubject,
      suppressionKey,
      suppressionWindowMs,
    } = params;

    if (suppressionKey) {
      // Only notifications with explicit suppression keys are subject to dedup.
      // Notifications without a key always fire regardless of Redis availability.
      const suppressed = await this.suppression.isSuppressed(
        orgId,
        category,
        suppressionKey,
        suppressionWindowMs,
      );
      if (suppressed) {
        logger.info({ category, suppressionKey }, 'Notification suppressed');
        return { sent: 0, failed: 0, failedRecipients: [] };
      }
    }

    let sent = 0;
    let failed = 0;
    const failedRecipients: string[] = [];

    for (const recipient of recipients) {
      try {
        await this.notifyRecipient(recipient, {
          orgId,
          category,
          title,
          body,
          actionUrl,
          resourceType,
          resourceId,
          severity,
          emailTemplateId,
          emailData,
          emailSubject,
        });
        sent++;
      } catch (error) {
        failed++;
        if (recipient.userId) failedRecipients.push(recipient.userId);
        logger.warn(
          { error: String(error), userId: recipient.userId, category },
          'Failed to notify recipient — continuing with others',
        );
      }
    }

    if (failed > 0) {
      logger.warn(
        { category, sent, failed, total: recipients.length },
        'Notification batch completed with partial failures',
      );
    }

    return { sent, failed, failedRecipients };
  }

  private async notifyRecipient(
    recipient: NotificationRecipient,
    params: Omit<NotifyParams, 'recipients' | 'suppressionKey' | 'suppressionWindowMs'>,
  ): Promise<void> {
    const db = getDb();
    const {
      orgId,
      category,
      title,
      body,
      actionUrl,
      resourceType,
      resourceId,
      severity,
      emailTemplateId,
      emailData,
      emailSubject,
    } = params;

    let notificationId: string | null = null;

    if (recipient.userId) {
      const [inserted] = await db
        .insert(notifications)
        .values({
          userId: recipient.userId,
          orgId,
          category,
          title,
          body,
          actionUrl,
          resourceType,
          resourceId,
          severity,
          reason: recipient.reason,
        })
        .returning({ id: notifications.id });
      notificationId = inserted.id;
    }

    if (!emailTemplateId || !emailSubject) return;

    if (recipient.userId) {
      const userId = recipient.userId;
      const [user] = await db
        .select({ email: users.email, emailBouncedAt: users.emailBouncedAt })
        .from(users)
        .where(eq(users.id, userId))
        .limit(1);
      if (user?.emailBouncedAt) return;
      if (!recipient.email && user?.email) {
        recipient = { ...recipient, email: user.email };
      }

      const prefs = await this.getEffectivePreference(userId, orgId, category);
      if (!prefs.emailEnabled) return;
      if (prefs.emailFrequency === 'daily_digest') return;
    }

    if (!recipient.email) return;

    let unsubscribeUrl: string | null = null;
    if (recipient.userId) {
      const token = await this.getOrCreateUnsubscribeToken(
        recipient.userId,
        orgId,
      );
      unsubscribeUrl = `${appConfig.frontendUrl}/unsubscribe/${token}`;
    }

    const isMandatory = MANDATORY_CATEGORIES.includes(category);
    const readInAppDelay = isMandatory ? 0 : 60_000;
    const quietHoursDelay = recipient.userId
      ? await this.computeQuietHoursDelay(recipient.userId, orgId, category)
      : undefined;
    const effectiveDelay = Math.max(quietHoursDelay ?? 0, readInAppDelay) || undefined;

    let frequencyOptions = null;
    if (recipient.userId && unsubscribeUrl) {
      const freqToken = await this.getOrCreateUnsubscribeToken(recipient.userId, orgId);
      const apiBaseUrl = appConfig.apiUrl;
      const prefs = await this.getEffectivePreference(recipient.userId, orgId, category);
      frequencyOptions = {
        current: prefs.emailFrequency as 'immediate' | 'daily_digest',
        immediateUrl: `${apiBaseUrl}/api/unsubscribe/${freqToken}/category/${category}/frequency/immediate`,
        digestUrl: `${apiBaseUrl}/api/unsubscribe/${freqToken}/category/${category}/frequency/daily_digest`,
        disableUrl: `${apiBaseUrl}/api/unsubscribe/${freqToken}/category/${category}`,
      };
    }

    await this.emailQueue.queueEmail({
      to: recipient.email,
      subject: emailSubject,
      templateId: emailTemplateId,
      data: { ...(emailData ?? {}), unsubscribeUrl, frequencyOptions },
      notificationId,
      unsubscribeUrl,
    }, effectiveDelay != null ? { delay: effectiveDelay } : undefined);
  }

  async getEffectivePreference(
    userId: string,
    orgId: string,
    category: string,
  ): Promise<{ emailEnabled: boolean; emailFrequency: string }> {
    if (MANDATORY_CATEGORIES.includes(category)) {
      return { emailEnabled: true, emailFrequency: 'immediate' };
    }

    const db = getDb();
    const [override] = await db
      .select({
        emailEnabled: notificationPreferences.emailEnabled,
        emailFrequency: notificationPreferences.emailFrequency,
      })
      .from(notificationPreferences)
      .where(
        and(
          eq(notificationPreferences.userId, userId),
          eq(notificationPreferences.orgId, orgId),
          eq(notificationPreferences.category, category),
        ),
      )
      .limit(1);

    if (override) {
      return {
        emailEnabled: override.emailEnabled,
        emailFrequency: override.emailFrequency,
      };
    }

    return (
      DEFAULT_PREFERENCES[category] ?? {
        emailEnabled: true,
        emailFrequency: 'immediate',
      }
    );
  }

  async updatePreference(
    userId: string,
    orgId: string,
    category: string,
    updates: { emailEnabled?: boolean; emailFrequency?: string },
  ): Promise<void> {
    if (MANDATORY_CATEGORIES.includes(category)) return;

    const db = getDb();
    const existing = await db
      .select({ id: notificationPreferences.id })
      .from(notificationPreferences)
      .where(
        and(
          eq(notificationPreferences.userId, userId),
          eq(notificationPreferences.orgId, orgId),
          eq(notificationPreferences.category, category),
        ),
      )
      .limit(1);

    if (existing.length > 0) {
      await db
        .update(notificationPreferences)
        .set({ ...updates, updatedAt: new Date() })
        .where(eq(notificationPreferences.id, existing[0].id));
    } else {
      const defaults = DEFAULT_PREFERENCES[category] ?? {
        emailEnabled: true,
        emailFrequency: 'immediate',
      };
      await db.insert(notificationPreferences).values({
        userId,
        orgId,
        category,
        emailEnabled: updates.emailEnabled ?? defaults.emailEnabled,
        emailFrequency: updates.emailFrequency ?? defaults.emailFrequency,
      });
    }
  }

  async getAllPreferences(
    userId: string,
    orgId: string,
  ): Promise<
    Array<{
      category: string;
      emailEnabled: boolean;
      emailFrequency: string;
      mandatory: boolean;
    }>
  > {
    const db = getDb();
    const overrides = await db
      .select()
      .from(notificationPreferences)
      .where(
        and(
          eq(notificationPreferences.userId, userId),
          eq(notificationPreferences.orgId, orgId),
        ),
      );

    const overrideMap = new Map(
      overrides
        .filter((o) => o.category !== '_quiet_hours')
        .map((o) => [
          o.category,
          { emailEnabled: o.emailEnabled, emailFrequency: o.emailFrequency },
        ]),
    );

    return Object.entries(DEFAULT_PREFERENCES).map(([cat, defaults]) => {
      const override = overrideMap.get(cat);
      const mandatory = MANDATORY_CATEGORIES.includes(cat);
      return {
        category: cat,
        emailEnabled: mandatory
          ? true
          : (override?.emailEnabled ?? defaults.emailEnabled),
        emailFrequency: mandatory
          ? 'immediate'
          : (override?.emailFrequency ?? defaults.emailFrequency),
        mandatory,
      };
    });
  }

  async getNotifications(
    userId: string,
    orgId: string,
    filters?: {
      unreadOnly?: boolean;
      category?: string;
      limit?: number;
      offset?: number;
    },
  ) {
    const db = getDb();
    const limit = filters?.limit ?? 20;
    const offset = filters?.offset ?? 0;

    const conditions = [
      eq(notifications.userId, userId),
      eq(notifications.orgId, orgId),
      ne(notifications.category, '_digest_sent'),
    ];

    if (filters?.unreadOnly) {
      conditions.push(isNull(notifications.readAt));
    }
    if (filters?.category) {
      conditions.push(eq(notifications.category, filters.category));
    }

    const [items, countResult] = await Promise.all([
      db
        .select()
        .from(notifications)
        .where(and(...conditions))
        .orderBy(desc(notifications.createdAt))
        .limit(limit)
        .offset(offset),
      db
        .select({ count: sql<number>`count(*)` })
        .from(notifications)
        .where(and(...conditions)),
    ]);

    return {
      items,
      total: Number(countResult[0]?.count ?? 0),
      limit,
      offset,
    };
  }

  async markRead(userId: string, notificationIds: string[]): Promise<void> {
    if (notificationIds.length === 0) return;
    const db = getDb();
    await db
      .update(notifications)
      .set({ readAt: new Date() })
      .where(
        and(
          eq(notifications.userId, userId),
          inArray(notifications.id, notificationIds),
          isNull(notifications.readAt),
        ),
      );
  }

  async markAllRead(userId: string, orgId: string): Promise<void> {
    const db = getDb();
    await db
      .update(notifications)
      .set({ readAt: new Date() })
      .where(
        and(
          eq(notifications.userId, userId),
          eq(notifications.orgId, orgId),
          isNull(notifications.readAt),
        ),
      );
  }

  async getDigestStatus(
    userId: string,
    orgId: string,
  ): Promise<{
    lastSentAt: string | null;
    nextScheduledHour: number;
    hasDigestPreference: boolean;
  }> {
    const db = getDb();
    const [[marker], digestPref] = await Promise.all([
      db
        .select({ createdAt: notifications.createdAt })
        .from(notifications)
        .where(
          and(
            eq(notifications.userId, userId),
            eq(notifications.orgId, orgId),
            eq(notifications.category, '_digest_sent'),
          ),
        )
        .orderBy(desc(notifications.createdAt))
        .limit(1),
      db
        .select({ id: notificationPreferences.id })
        .from(notificationPreferences)
        .where(
          and(
            eq(notificationPreferences.userId, userId),
            eq(notificationPreferences.orgId, orgId),
            eq(notificationPreferences.emailFrequency, 'daily_digest'),
          ),
        )
        .limit(1),
    ]);

    return {
      lastSentAt: marker?.createdAt?.toISOString() ?? null,
      nextScheduledHour: 9,
      hasDigestPreference:
        digestPref.length > 0 ||
        Object.values(DEFAULT_PREFERENCES).some(
          (pref) => pref.emailFrequency === 'daily_digest',
        ),
    };
  }

  async markCategoryRead(
    userId: string,
    orgId: string,
    category: string,
  ): Promise<{ updated: number }> {
    const db = getDb();
    const rows = await db
      .update(notifications)
      .set({ readAt: new Date() })
      .where(
        and(
          eq(notifications.userId, userId),
          eq(notifications.orgId, orgId),
          eq(notifications.category, category),
          isNull(notifications.readAt),
        ),
      )
      .returning({ id: notifications.id });
    return { updated: rows.length };
  }

  async getUnreadCount(userId: string, orgId: string): Promise<number> {
    const db = getDb();
    const [result] = await db
      .select({ count: sql<number>`count(*)` })
      .from(notifications)
      .where(
        and(
          eq(notifications.userId, userId),
          eq(notifications.orgId, orgId),
          isNull(notifications.readAt),
        ),
      );
    return Number(result?.count ?? 0);
  }

  private async computeQuietHoursDelay(
    userId: string,
    orgId: string,
    category: string,
  ): Promise<number | undefined> {
    if (QUIET_HOURS_EXEMPT_CATEGORIES.includes(category)) return undefined;

    const db = getDb();
    const [qh] = await db
      .select({
        enabled: notificationPreferences.quietHoursEnabled,
        start: notificationPreferences.quietHoursStart,
        end: notificationPreferences.quietHoursEnd,
        timezone: notificationPreferences.quietHoursTimezone,
      })
      .from(notificationPreferences)
      .where(
        and(
          eq(notificationPreferences.userId, userId),
          eq(notificationPreferences.orgId, orgId),
          eq(notificationPreferences.category, '_quiet_hours'),
        ),
      )
      .limit(1);

    if (!qh?.enabled) return undefined;

    const tz = qh.timezone ?? 'UTC';
    const now = new Date();
    let userHour: number;
    try {
      userHour = parseInt(
        now.toLocaleString('en-US', { hour: 'numeric', hour12: false, timeZone: tz }),
        10,
      );
    } catch {
      userHour = now.getUTCHours();
    }

    const start = parseInt(qh.start ?? '21', 10);
    const end = parseInt(qh.end ?? '8', 10);
    const inQuietHours = start > end
      ? (userHour >= start || userHour < end)
      : (userHour >= start && userHour < end);

    if (!inQuietHours) return undefined;

    const hoursUntilEnd = start > end
      ? (end - userHour + 24) % 24
      : end - userHour;

    return hoursUntilEnd * 3_600_000;
  }

  async updateQuietHours(
    userId: string,
    orgId: string,
    config: {
      enabled: boolean;
      start: string;
      end: string;
      timezone: string;
    },
  ): Promise<void> {
    const db = getDb();
    const existing = await db
      .select({ id: notificationPreferences.id })
      .from(notificationPreferences)
      .where(
        and(
          eq(notificationPreferences.userId, userId),
          eq(notificationPreferences.orgId, orgId),
          eq(notificationPreferences.category, '_quiet_hours'),
        ),
      )
      .limit(1);

    const values = {
      quietHoursEnabled: config.enabled,
      quietHoursStart: config.start,
      quietHoursEnd: config.end,
      quietHoursTimezone: config.timezone,
      updatedAt: new Date(),
    };

    if (existing.length > 0) {
      await db
        .update(notificationPreferences)
        .set(values)
        .where(eq(notificationPreferences.id, existing[0].id));
    } else {
      await db.insert(notificationPreferences).values({
        userId,
        orgId,
        category: '_quiet_hours',
        emailEnabled: true,
        emailFrequency: 'immediate',
        ...values,
      });
    }
  }

  async getQuietHours(
    userId: string,
    orgId: string,
  ): Promise<{
    enabled: boolean;
    start: string;
    end: string;
    timezone: string;
  }> {
    const db = getDb();
    const [row] = await db
      .select({
        enabled: notificationPreferences.quietHoursEnabled,
        start: notificationPreferences.quietHoursStart,
        end: notificationPreferences.quietHoursEnd,
        timezone: notificationPreferences.quietHoursTimezone,
      })
      .from(notificationPreferences)
      .where(
        and(
          eq(notificationPreferences.userId, userId),
          eq(notificationPreferences.orgId, orgId),
          eq(notificationPreferences.category, '_quiet_hours'),
        ),
      )
      .limit(1);

    return {
      enabled: row?.enabled ?? false,
      start: row?.start ?? '21',
      end: row?.end ?? '8',
      timezone: row?.timezone ?? 'UTC',
    };
  }

  async getOrCreateUnsubscribeToken(
    userId: string,
    orgId: string,
  ): Promise<string> {
    const db = getDb();
    const [existing] = await db
      .select({ token: unsubscribeTokens.token, expiresAt: unsubscribeTokens.expiresAt })
      .from(unsubscribeTokens)
      .where(
        and(
          eq(unsubscribeTokens.userId, userId),
          eq(unsubscribeTokens.orgId, orgId),
          or(
            isNull(unsubscribeTokens.expiresAt),
            gte(unsubscribeTokens.expiresAt, new Date()),
          ),
        ),
      )
      .limit(1);

    if (existing) return existing.token;

    const token = randomBytes(32).toString('hex');
    const expiresAt = new Date(Date.now() + 365 * 24 * 60 * 60 * 1000);
    try {
      await db.insert(unsubscribeTokens).values({ userId, orgId, token, expiresAt });
    } catch {
      const [retry] = await db
        .select({ token: unsubscribeTokens.token })
        .from(unsubscribeTokens)
        .where(
          and(
            eq(unsubscribeTokens.userId, userId),
            eq(unsubscribeTokens.orgId, orgId),
          ),
        )
        .limit(1);
      if (retry) return retry.token;
      throw new Error('Failed to create unsubscribe token');
    }
    return token;
  }
}
