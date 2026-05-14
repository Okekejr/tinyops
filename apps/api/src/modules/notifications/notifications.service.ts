import { Injectable, Inject, HttpStatus } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import type IORedis from 'ioredis';
import {
  getDb,
  notifications,
  notificationPreferences,
  unsubscribeTokens,
  users,
  organizations,
  auditEvents,
} from '@tinyops/db';
import { eq, and, desc, isNull, sql, inArray, or, gte, ne } from 'drizzle-orm';
import { randomBytes } from 'crypto';
import { NOTIFICATION_UPDATE_SOURCES } from '@tinyops/shared';
import { SuppressionService } from './suppression.service';
import { EmailQueueService } from './email-queue.service';
import { AuditWriterService } from '../../common/services/audit-writer.service';
import type { NotificationRecipient } from './recipient-resolver';
import { logger } from '../../common/logger';
import { AppException } from '../../common/app-exception';
import { appConfig } from '../../common/app-config';
import { MANDATORY_CATEGORIES, DEFAULT_PREFERENCES, QUIET_HOURS_EXEMPT_CATEGORIES, DIGEST_CATEGORIES, CATEGORY_LABELS, VALID_FREQUENCIES, ValidFrequency } from './constants';
import { TIMEOUTS } from '../../common/queue-config';

export interface NotifyResult {
  sent: number;
  failed: number;
  failedRecipients: string[];
}

interface PrefetchedRecipientData {
  userMap: Map<string, { id: string; email: string | null; emailBouncedAt: Date | null }>;
  prefMap: Map<string, typeof notificationPreferences.$inferSelect>;
  tokenMap: Map<string, string>;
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
  metadata?: Record<string, unknown>;
}

@Injectable()
export class NotificationsService {
  constructor(
    @Inject('REDIS') private readonly redis: IORedis | null,
    private readonly suppression: SuppressionService,
    private readonly emailQueue: EmailQueueService,
    private readonly auditWriter: AuditWriterService,
    private readonly eventEmitter: EventEmitter2,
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
      const suppressionResult = await this.suppression.isSuppressed(
        orgId,
        category,
        suppressionKey,
        suppressionWindowMs,
      );
      if (suppressionResult.suppressed) {
        if (suppressionResult.reason === 'rate-capped') {
          logger.error(
            { orgId, category, suppressionKey },
            'Notification rate-capped — exceeded max resends in degraded mode',
          );
        }
        void this.auditWriter.write({
          orgId,
          actorId: 'system',
          action: suppressionResult.reason === 'rate-capped'
            ? 'notification.rate_capped'
            : 'notification.suppressed_duplicate',
          resourceType: 'notification',
          resourceId: suppressionKey,
          resourceName: category,
          metadata: { reason: suppressionResult.reason, category },
        }).catch((err) => logger.debug({ err }, 'Audit write failed (best-effort)'));
        return { sent: 0, failed: 0, failedRecipients: [] };
      }
    }

    if (resourceId && this.redis) {
      const idempotencyKey = `notif-idem:${orgId}:${category}:${resourceId}`;
      const acquired = await this.redis.set(idempotencyKey, '1', 'PX', 5 * 60 * 1000, 'NX');
      if (!acquired) {
        logger.debug({ orgId, resourceId, category }, 'Notification deduplicated by idempotency');
        return { sent: 0, failed: 0, failedRecipients: [] };
      }
    }

    let sent = 0;
    let failed = 0;
    const failedRecipients: string[] = [];

    const userIds = recipients
      .filter((r) => r.userId)
      .map((r) => r.userId!);

    let prefetchedData: PrefetchedRecipientData | null = null;

    if (userIds.length > 1) {
      try {
        const db = getDb();
        const [userRecords, prefRecords, tokenRecords] = await Promise.all([
          db.select({ id: users.id, email: users.email, emailBouncedAt: users.emailBouncedAt })
            .from(users)
            .where(inArray(users.id, userIds)),
          db.select()
            .from(notificationPreferences)
            .where(
              and(
                inArray(notificationPreferences.userId, userIds),
                eq(notificationPreferences.orgId, orgId),
                eq(notificationPreferences.category, category),
              ),
            ),
          db.select()
            .from(unsubscribeTokens)
            .where(
              and(
                inArray(unsubscribeTokens.userId, userIds),
                eq(unsubscribeTokens.orgId, orgId),
              ),
            ),
        ]);

        prefetchedData = {
          userMap: new Map(userRecords.map((u) => [u.id, u])),
          prefMap: new Map(prefRecords.map((p) => [p.userId, p])),
          tokenMap: new Map(tokenRecords.map((t) => [t.userId, t.token])),
        };
      } catch (err) {
        logger.error({ err, recipientCount: userIds.length }, 'Prefetch failed, falling back to per-recipient queries');
      }
    }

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
        }, prefetchedData);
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

    if (sent > 0 && suppressionKey) {
      void this.auditWriter.write({
        orgId,
        actorId: 'system',
        action: 'notification.delivered',
        resourceType: 'notification',
        resourceId: suppressionKey,
        resourceName: category,
        metadata: { sent, failed, category, suppressionKey },
      }).catch((err) => logger.debug({ err }, 'Audit write failed (best-effort)'));
    }

    return { sent, failed, failedRecipients };
  }

  private async notifyRecipient(
    recipient: NotificationRecipient,
    params: Omit<NotifyParams, 'recipients' | 'suppressionKey' | 'suppressionWindowMs'>,
    prefetched?: PrefetchedRecipientData | null,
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

    let prefs: Awaited<ReturnType<typeof this.getEffectivePreference>> | null = null;
    if (recipient.userId) {
      const userId = recipient.userId;
      const cachedUser = prefetched?.userMap.get(userId);
      const user = cachedUser ?? (await db
        .select({ id: users.id, email: users.email, emailBouncedAt: users.emailBouncedAt })
        .from(users)
        .where(eq(users.id, userId))
        .limit(1)
      ).at(0);
      if (user?.emailBouncedAt) return;
      if (!recipient.email && user?.email) {
        recipient = { ...recipient, email: user.email };
      }

      const cachedPref = prefetched?.prefMap.get(userId);
      prefs = cachedPref
        ? { emailEnabled: cachedPref.emailEnabled ?? true, emailFrequency: cachedPref.emailFrequency ?? 'immediate' }
        : await this.getEffectivePreference(userId, orgId, category);
      if (!prefs.emailEnabled) return;
      if (prefs.emailFrequency === 'daily_digest') return;
    }

    if (!recipient.email) return;

    let unsubscribeUrl: string | null = null;
    let unsubToken: string | null = null;
    if (recipient.userId) {
      unsubToken = prefetched?.tokenMap.get(recipient.userId)
        ?? await this.getOrCreateUnsubscribeToken(recipient.userId, orgId);
      unsubscribeUrl = `${appConfig.frontendUrl}/unsubscribe/${unsubToken}?c=${category}`;
    }

    const isMandatory = MANDATORY_CATEGORIES.includes(category);
    const readInAppDelay = isMandatory ? 0 : TIMEOUTS.READ_IN_APP_DELAY_MS;
    const quietHoursDelay = recipient.userId
      ? await this.computeQuietHoursDelay(recipient.userId, orgId, category)
      : undefined;
    const effectiveDelay = Math.max(quietHoursDelay ?? 0, readInAppDelay) || undefined;

    let frequencyOptions = null;
    if (recipient.userId && unsubscribeUrl && unsubToken && prefs) {
      const apiBaseUrl = appConfig.apiUrl;
      frequencyOptions = {
        current: prefs.emailFrequency as 'immediate' | 'daily_digest',
        immediateUrl: `${appConfig.frontendUrl}/unsubscribe/${unsubToken}/confirm?category=${category}&frequency=immediate`,
        digestUrl: `${appConfig.frontendUrl}/unsubscribe/${unsubToken}/confirm?category=${category}&frequency=daily_digest`,
        disableUrl: `${apiBaseUrl}/api/unsubscribe/${unsubToken}/category/${category}`,
      };
    }

    const isResend = this.suppression.getHealthStatus().status === 'degraded';

    await this.emailQueue.queueEmail({
      to: recipient.email,
      subject: emailSubject,
      templateId: emailTemplateId,
      data: { ...(emailData ?? {}), unsubscribeUrl, frequencyOptions, isResend },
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
    options?: { source?: string; actorId?: string },
  ): Promise<void> {
    if (!(category in DEFAULT_PREFERENCES)) {
      throw new AppException({
        code: 'VALIDATION_FAILED',
        message: `Invalid notification category: ${category}`,
        status: HttpStatus.BAD_REQUEST,
        recoverable: false,
      });
    }

    if (updates.emailFrequency && !VALID_FREQUENCIES.includes(updates.emailFrequency as ValidFrequency)) {
      throw new AppException({
        code: 'VALIDATION_FAILED',
        message: `Invalid email frequency: ${updates.emailFrequency}`,
        status: HttpStatus.BAD_REQUEST,
        recoverable: false,
      });
    }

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
        .set({
          ...updates,
          updatedAt: new Date(),
          updatedBy: options?.actorId ?? userId,
          updatedVia: options?.source ?? NOTIFICATION_UPDATE_SOURCES.AUTHENTICATED,
        })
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
        updatedBy: options?.actorId ?? userId,
        updatedVia: options?.source ?? NOTIFICATION_UPDATE_SOURCES.AUTHENTICATED,
      });
    }

    if (updates.emailEnabled === true) {
      const [user] = await db
        .select({ emailBouncedAt: users.emailBouncedAt, emailSuppressionReason: users.emailSuppressionReason })
        .from(users)
        .where(eq(users.id, userId))
        .limit(1);
      if (user?.emailBouncedAt && user.emailSuppressionReason === 'complained') {
        await db.update(users).set({ emailBouncedAt: null, emailSuppressionReason: null }).where(eq(users.id, userId));
      }
    }

    if (updates.emailEnabled === false) {
      this.eventEmitter.emit('notification.category.disabled', { userId, orgId, category });
    }

    void this.auditWriter.write({
      orgId,
      actorId: options?.actorId ?? userId,
      action: 'notification.preference_changed',
      resourceType: 'notification_preference',
      resourceId: null,
      resourceName: category,
      metadata: {
        ...updates,
        category,
        source: options?.source ?? NOTIFICATION_UPDATE_SOURCES.AUTHENTICATED,
      },
    }).catch((err) => logger.error({ err, userId, category }, 'Failed to write preference audit event'));
  }

  async batchDisableNonMandatory(
    userId: string,
    orgId: string,
    options?: { source?: string; actorId?: string },
  ): Promise<void> {
    const db = getDb();
    const categories = Object.keys(DEFAULT_PREFERENCES).filter(
      (c) => !MANDATORY_CATEGORIES.includes(c),
    );

    const now = new Date();
    const updatedBy = options?.actorId ?? userId;
    const updatedVia = options?.source ?? NOTIFICATION_UPDATE_SOURCES.AUTHENTICATED;

    const values = categories.map((category) => ({
      userId,
      orgId,
      category,
      emailEnabled: false,
      emailFrequency: DEFAULT_PREFERENCES[category]?.emailFrequency ?? 'immediate',
      updatedAt: now,
      updatedBy,
      updatedVia,
    }));

    await db.execute(sql`
      INSERT INTO notification_preferences (user_id, org_id, category, email_enabled, email_frequency, updated_at, updated_by, updated_via)
      VALUES ${sql.join(
        values.map(
          (v) => sql`(${v.userId}, ${v.orgId}, ${v.category}, ${v.emailEnabled}, ${v.emailFrequency}, ${v.updatedAt}, ${v.updatedBy}, ${v.updatedVia})`,
        ),
        sql`, `,
      )}
      ON CONFLICT (user_id, org_id, category)
      DO UPDATE SET
        email_enabled = false,
        updated_at = EXCLUDED.updated_at,
        updated_by = EXCLUDED.updated_by,
        updated_via = EXCLUDED.updated_via
    `);

    this.eventEmitter.emit('notification.category.disabled', { userId, orgId, category: 'onboarding' });

    void this.auditWriter.write({
      orgId,
      actorId: updatedBy,
      action: 'notification.bulk_unsubscribed',
      resourceType: 'notification_preference',
      resourceId: null,
      resourceName: null,
      metadata: {
        categories,
        source: updatedVia,
      },
    }).catch((err) => logger.error({ err, userId }, 'Failed to write bulk unsubscribe audit event'));
  }

  async revokeUnsubscribeToken(userId: string, orgId: string): Promise<void> {
    const db = getDb();
    await db
      .delete(unsubscribeTokens)
      .where(
        and(
          eq(unsubscribeTokens.userId, userId),
          eq(unsubscribeTokens.orgId, orgId),
        ),
      );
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
      updatedAt: string | null;
      updatedVia: string | null;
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
          {
            emailEnabled: o.emailEnabled,
            emailFrequency: o.emailFrequency,
            updatedAt: o.updatedAt?.toISOString() ?? null,
            updatedVia: o.updatedVia,
          },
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
        updatedAt: override?.updatedAt ?? null,
        updatedVia: override?.updatedVia ?? null,
      };
    });
  }

  async getPreferenceHistory(
    userId: string,
    orgId: string,
    category: string,
    limit: number,
  ): Promise<Array<{
    action: string;
    metadata: Record<string, unknown> | null;
    createdAt: string;
    source: string | null;
  }>> {
    const db = getDb();
    const events = await db
      .select({
        action: auditEvents.action,
        metadata: auditEvents.metadata,
        createdAt: auditEvents.createdAt,
      })
      .from(auditEvents)
      .where(
        and(
          eq(auditEvents.orgId, orgId),
          eq(auditEvents.actorId, userId),
          eq(auditEvents.resourceType, 'notification_preference'),
          eq(auditEvents.resourceName, category),
        ),
      )
      .orderBy(desc(auditEvents.createdAt))
      .limit(limit);

    return events.map((e) => ({
      action: e.action,
      metadata: e.metadata as Record<string, unknown> | null,
      createdAt: (e.createdAt ?? new Date()).toISOString(),
      source: (e.metadata as Record<string, unknown>)?.source as string | null,
    }));
  }

  async undoPreferenceChange(
    userId: string,
    orgId: string,
    category: string,
  ): Promise<{ success: boolean; message: string }> {
    const db = getDb();
    const UNDO_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

    const [current] = await db
      .select()
      .from(notificationPreferences)
      .where(
        and(
          eq(notificationPreferences.userId, userId),
          eq(notificationPreferences.orgId, orgId),
          eq(notificationPreferences.category, category),
        ),
      )
      .limit(1);

    if (!current) {
      return { success: false, message: 'No preference found to undo' };
    }

    if (current.updatedVia === NOTIFICATION_UPDATE_SOURCES.AUTHENTICATED) {
      return { success: false, message: 'Only changes made via unsubscribe link can be undone here' };
    }

    const updatedAt = current.updatedAt ? new Date(current.updatedAt).getTime() : 0;
    if (Date.now() - updatedAt > UNDO_WINDOW_MS) {
      return { success: false, message: 'Undo window expired (7 days)' };
    }

    const defaults = DEFAULT_PREFERENCES[category] ?? { emailEnabled: true, emailFrequency: 'immediate' };
    await db
      .update(notificationPreferences)
      .set({
        emailEnabled: defaults.emailEnabled,
        emailFrequency: defaults.emailFrequency,
        updatedAt: new Date(),
        updatedBy: userId,
        updatedVia: NOTIFICATION_UPDATE_SOURCES.AUTHENTICATED,
      })
      .where(eq(notificationPreferences.id, current.id));

    void this.auditWriter.write({
      orgId,
      actorId: userId,
      action: 'notification.preference_changed',
      resourceType: 'notification_preference',
      resourceId: null,
      resourceName: category,
      metadata: {
        emailEnabled: defaults.emailEnabled,
        emailFrequency: defaults.emailFrequency,
        category,
        source: 'undo',
        previousSource: current.updatedVia,
      },
    }).catch((err) => logger.error({ err, userId, category }, 'Failed to write undo audit event'));

    return { success: true, message: 'Preference restored to default' };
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
        .select({
          id: notifications.id,
          userId: notifications.userId,
          orgId: notifications.orgId,
          category: notifications.category,
          title: notifications.title,
          body: notifications.body,
          actionUrl: notifications.actionUrl,
          severity: notifications.severity,
          createdAt: notifications.createdAt,
          readAt: notifications.readAt,
        })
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

  async getDigestStatus(
    userId: string,
    orgId: string,
  ): Promise<{
    lastSentAt: string | null;
    nextScheduledHour: number;
    hasDigestPreference: boolean;
    pendingItemCount: number;
    orgTimezone: string;
    history: Array<{ sentAt: string; itemCount: number | null }>;
  }> {
    const db = getDb();

    const [
      [lastMarker],
      digestPrefs,
      [pendingResult],
      [org],
      historyRows,
    ] = await Promise.all([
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

      db
        .select({ count: sql<number>`count(*)` })
        .from(notifications)
        .where(
          and(
            eq(notifications.userId, userId),
            eq(notifications.orgId, orgId),
            isNull(notifications.emailSentAt),
            ne(notifications.category, '_digest_sent'),
            inArray(notifications.category, DIGEST_CATEGORIES),
          ),
        ),

      db
        .select({ timezone: organizations.timezone })
        .from(organizations)
        .where(eq(organizations.id, orgId))
        .limit(1),

      db
        .select({
          createdAt: notifications.createdAt,
          body: notifications.body,
        })
        .from(notifications)
        .where(
          and(
            eq(notifications.userId, userId),
            eq(notifications.orgId, orgId),
            eq(notifications.category, '_digest_sent'),
          ),
        )
        .orderBy(desc(notifications.createdAt))
        .limit(5),
    ]);

    const defaultDigestCategories = Object.entries(DEFAULT_PREFERENCES)
      .filter(([, pref]) => pref.emailFrequency === 'daily_digest')
      .map(([cat]) => cat);

    let hasDigestPreference: boolean;
    if (digestPrefs.length > 0) {
      hasDigestPreference = true;
    } else {
      const [overrideCount] = await db
        .select({ count: sql<number>`count(*)` })
        .from(notificationPreferences)
        .where(
          and(
            eq(notificationPreferences.userId, userId),
            eq(notificationPreferences.orgId, orgId),
            inArray(notificationPreferences.category, defaultDigestCategories),
            ne(notificationPreferences.emailFrequency, 'daily_digest'),
          ),
        );
      hasDigestPreference = Number(overrideCount?.count ?? 0) < defaultDigestCategories.length;
    }

    const history = historyRows.map((row) => {
      const match = row.body.match(/(\d+)\s+(?:item|notification|update)/i)?.[1]
        ?? row.body.match(/^(\d+)/)?.[1];
      return {
        sentAt: row.createdAt.toISOString(),
        itemCount: match ? parseInt(match, 10) : null,
      };
    });

    const DIGEST_HOUR = 9;

    return {
      lastSentAt: lastMarker?.createdAt?.toISOString() ?? null,
      nextScheduledHour: DIGEST_HOUR,
      hasDigestPreference,
      pendingItemCount: Number(pendingResult?.count ?? 0),
      orgTimezone: org?.timezone ?? 'UTC',
      history,
    };
  }

  async sendTestDigest(
    userId: string,
    orgId: string,
  ): Promise<{ sent: boolean; itemCount: number }> {
    const db = getDb();

    const [user] = await db
      .select({ email: users.email, name: users.name, emailBouncedAt: users.emailBouncedAt })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);

    if (!user || user.emailBouncedAt) return { sent: false, itemCount: 0 };

    const pendingItems = await db
      .select({
        id: notifications.id,
        category: notifications.category,
        title: notifications.title,
        body: notifications.body,
        actionUrl: notifications.actionUrl,
        createdAt: notifications.createdAt,
      })
      .from(notifications)
      .where(
        and(
          eq(notifications.userId, userId),
          eq(notifications.orgId, orgId),
          isNull(notifications.emailSentAt),
          ne(notifications.category, '_digest_sent'),
          inArray(notifications.category, DIGEST_CATEGORIES),
        ),
      )
      .orderBy(desc(notifications.createdAt))
      .limit(100);

    if (pendingItems.length === 0) {
      return { sent: false, itemCount: 0 };
    }

    const sections: Array<{
      category: string;
      label: string;
      items: Array<{ title: string; detail: string; url?: string }>;
      overflowCount?: number;
    }> = [];

    for (const cat of DIGEST_CATEGORIES) {
      const catItems = pendingItems.filter((i) => i.category === cat);
      if (catItems.length === 0) continue;

      const displayItems = catItems.slice(0, 20);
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

    if (sections.length === 0) return { sent: false, itemCount: 0 };

    const unsubToken = await this.getOrCreateUnsubscribeToken(userId, orgId);
    const now = new Date();

    const [orgRow] = await db
      .select({ timezone: organizations.timezone })
      .from(organizations)
      .where(eq(organizations.id, orgId))
      .limit(1);
    const orgTz = orgRow?.timezone ?? 'UTC';

    await this.emailQueue.queueEmail({
      to: user.email,
      templateId: 'daily-digest',
      data: {
        firstName: user.name ?? user.email.split('@')[0],
        date: now.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: orgTz }),
        sections,
        appUrl: appConfig.frontendUrl,
      },
      subject: 'TinyOps daily digest (test)',
      notificationId: null,
      unsubscribeUrl: `${appConfig.frontendUrl}/unsubscribe/${unsubToken}`,
    });

    return { sent: true, itemCount: pendingItems.length };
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

    const rawStart = parseInt(qh.start ?? '21', 10);
    const rawEnd = parseInt(qh.end ?? '8', 10);
    const start = Number.isNaN(rawStart) ? 21 : Math.min(Math.max(rawStart, 0), 23);
    const end = Number.isNaN(rawEnd) ? 8 : Math.min(Math.max(rawEnd, 0), 23);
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

  async getDeliveryStats(orgId: string) {
    const db = getDb();
    const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 3_600_000);

    const [attempted] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(notifications)
      .where(and(
        eq(notifications.orgId, orgId),
        gte(notifications.createdAt, sevenDaysAgo),
        isNull(notifications.reason),
      ))
      .limit(1);

    const [sent] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(notifications)
      .where(and(
        eq(notifications.orgId, orgId),
        gte(notifications.createdAt, sevenDaysAgo),
        isNull(notifications.reason),
        sql`${notifications.emailSentAt} IS NOT NULL`,
      ))
      .limit(1);

    const attemptedCount = attempted?.count ?? 0;
    const sentCount = sent?.count ?? 0;

    return {
      attemptedCount,
      sentCount,
      sendRate: attemptedCount > 0
        ? Math.round(sentCount / attemptedCount * 1000) / 10
        : null,
      period: '7d' as const,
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
    const expiresAt = new Date(Date.now() + appConfig.unsubscribeTokenTtlMs);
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
