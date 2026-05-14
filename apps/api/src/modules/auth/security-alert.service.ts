import { Injectable, Inject, OnModuleInit } from '@nestjs/common';
import type IORedis from 'ioredis';
import { getDb, organizations, orgMembers, users } from '@tinyops/db';
import { eq } from 'drizzle-orm';
import { logger } from '../../common/logger';
import { appConfig } from '../../common/app-config';
import { processMeta } from '../../common/process-meta';
import { NotificationsService } from '../notifications/notifications.service';
import { FailedOperationsService } from '../system/failed-operations.service';
import { FAILED_OP_CATEGORIES, FAILED_OP_OPERATIONS } from '@tinyops/shared';
import { BoundedMap } from '../../common/bounded-map';
import { CACHE_NAMES } from '../../common/cache-names';

const alertLogger = logger.child({ module: 'security-alert' });

export interface SecurityAlertConfig {
  enabled: boolean;
  tokenRejectionThreshold: number;
  notifyRoles: ('owner' | 'admin')[];
  alertCooldownHours: number;
}

const DEFAULT_CONFIG: SecurityAlertConfig = {
  enabled: true,
  tokenRejectionThreshold: 5,
  notifyRoles: ['owner'],
  alertCooldownHours: 4,
};

@Injectable()
export class SecurityAlertService implements OnModuleInit {
  private fallbackCounts = new BoundedMap<string, { count: number; windowStart: number; alerted: boolean }>({
    maxSize: 1_000,
    ttlMs: 3_600_000,
    mode: 'count',
    name: CACHE_NAMES.SECURITY_ALERT_FALLBACK,
  });
  private lastAlertSent = new BoundedMap<string, number>({
    maxSize: 1_000,
    ttlMs: 4 * 3_600_000,
    mode: 'count',
    name: CACHE_NAMES.SECURITY_ALERT_COOLDOWN,
  });

  constructor(
    @Inject('REDIS') private readonly redis: IORedis | null,
    private readonly notificationsService: NotificationsService,
    private readonly failedOpsService: FailedOperationsService,
  ) {}

  async onModuleInit(): Promise<void> {
    if (processMeta.restartCount > 0 && !this.redis) {
      alertLogger.warn('Security alert counters were reset due to restart. Redis is unavailable — fallback counters are not persistent.');

      try {
        const db = getDb();
        const orgs = await db.select({ id: organizations.id, securityAlertConfig: organizations.securityAlertConfig })
          .from(organizations)
          .limit(500);
        const enabledOrgs = orgs.filter(o => {
          const config = o.securityAlertConfig as SecurityAlertConfig | null;
          return config?.enabled !== false;
        });

        await Promise.all(enabledOrgs.map(org =>
          this.notificationsService.notify({
            orgId: org.id,
            category: 'security',
            title: 'Security monitoring had a brief gap',
            body: 'A system restart cleared security counters (Redis was unavailable). Review your audit log for any missed events during this window.',
            actionUrl: '/audit-log?resourceType=auth',
            resourceType: 'security_alert',
            resourceId: `sa-reset-${org.id}-${Date.now()}`,
            severity: 'warning',
            recipients: [],
            suppressionKey: `sa-reset-${org.id}`,
            suppressionWindowMs: 24 * 3_600_000,
          }),
        ));
      } catch (err) {
        alertLogger.error({ err }, 'Failed to send security reset notifications on startup');
      }
    }
  }

  async onTokenRejected(orgId: string, metadata: Record<string, unknown>): Promise<void> {
    if (orgId === 'system') return;

    try {
      const config = await this.getOrgSecurityConfig(orgId);
      if (!config.enabled) return;

      const count = await this.incrementCounter(orgId);

      const inCooldown = await this.isInCooldown(orgId, config.alertCooldownHours);
      if (count >= config.tokenRejectionThreshold && !inCooldown) {
        const delivered = await this.sendSecurityAlert(orgId, config.notifyRoles, {
          eventSummary: 'failed authentication attempts',
          count,
          metadata,
        });
        if (delivered) {
          await this.markAlerted(orgId);
        }
      }
    } catch (error) {
      alertLogger.error({ err: error, orgId }, 'Failed to process security alert');
    }
  }

  async getOrgSecurityConfig(orgId: string): Promise<SecurityAlertConfig> {
    try {
      const db = getDb();
      const [org] = await db.select({ securityAlertConfig: organizations.securityAlertConfig })
        .from(organizations).where(eq(organizations.id, orgId)).limit(1);
      return (org?.securityAlertConfig as SecurityAlertConfig) ?? DEFAULT_CONFIG;
    } catch {
      return DEFAULT_CONFIG;
    }
  }

  async updateSecurityConfig(orgId: string, updates: Partial<SecurityAlertConfig>): Promise<SecurityAlertConfig> {
    const db = getDb();
    const current = await this.getOrgSecurityConfig(orgId);
    const merged = { ...current, ...updates };
    await db.update(organizations)
      .set({ securityAlertConfig: merged, updatedAt: new Date() })
      .where(eq(organizations.id, orgId));
    return merged;
  }

  private async incrementCounter(orgId: string): Promise<number> {
    if (this.redis) {
      try {
        const key = `security:rejections:${orgId}`;
        const count = await this.redis.incr(key);
        if (count === 1) await this.redis.expire(key, 3600);
        return count;
      } catch {
        // Fall through to in-memory
      }
    }
    return this.incrementFallbackCounter(orgId);
  }

  private incrementFallbackCounter(orgId: string): number {
    const now = Date.now();
    const entry = this.fallbackCounts.get(orgId);
    if (!entry || now - entry.windowStart > 3600_000) {
      this.fallbackCounts.set(orgId, { count: 1, windowStart: now, alerted: false });
      return 1;
    }
    entry.count++;
    this.fallbackCounts.set(orgId, entry);
    return entry.count;
  }

  private async isInCooldown(orgId: string, cooldownHours: number): Promise<boolean> {
    if (this.redis) {
      try {
        const lastSent = await this.redis.get(`security:lastalert:${orgId}`);
        if (lastSent) return true;
      } catch (err) {
        alertLogger.warn({ err, orgId }, 'Redis cooldown check failed, using in-memory fallback');
      }
    }
    const lastSent = this.lastAlertSent.get(orgId);
    if (!lastSent) return false;
    return Date.now() - lastSent < cooldownHours * 3_600_000;
  }

  private async markAlerted(orgId: string): Promise<void> {
    if (this.redis) {
      try {
        const config = await this.getOrgSecurityConfig(orgId);
        await this.redis.set(`security:lastalert:${orgId}`, String(Date.now()), 'EX', config.alertCooldownHours * 3600);
      } catch (err) {
        alertLogger.warn({ err, orgId }, 'Redis cooldown write failed, using in-memory fallback');
      }
    }
    this.lastAlertSent.set(orgId, Date.now());
    const entry = this.fallbackCounts.get(orgId);
    if (entry) entry.alerted = true;
  }

  private async sendSecurityAlert(
    orgId: string,
    notifyRoles: ('owner' | 'admin')[],
    data: { eventSummary: string; count: number; metadata: Record<string, unknown> },
  ): Promise<boolean> {
    const db = getDb();
    const [org] = await db.select({ name: organizations.name })
      .from(organizations).where(eq(organizations.id, orgId)).limit(1);
    if (!org) return false;

    const members = await db.select({ userId: orgMembers.userId, email: users.email, role: orgMembers.role })
      .from(orgMembers)
      .innerJoin(users, eq(users.id, orgMembers.userId))
      .where(eq(orgMembers.orgId, orgId))
      .limit(200);

    const recipients = members
      .filter(m => notifyRoles.includes(m.role as 'owner' | 'admin') && m.email)
      .map(m => ({ userId: m.userId, email: m.email!, role: m.role }));

    if (recipients.length === 0) return false;

    const appUrl = appConfig.frontendUrl;
    const now = new Date();
    const windowStart = new Date(now.getTime() - 3600_000);

    const result = await this.notificationsService.notify({
      orgId,
      category: 'security',
      title: `Security alert: ${data.eventSummary}`,
      body: `${data.count} ${data.eventSummary} detected on ${org.name} in the last hour.`,
      actionUrl: `/audit-log?resourceType=auth&from=${windowStart.toISOString()}&to=${now.toISOString()}`,
      resourceType: 'security_alert',
      resourceId: `sa-${orgId}-${Date.now()}`,
      severity: 'danger',
      recipients,
      emailTemplateId: 'security-alert',
      emailSubject: `Security alert: ${data.eventSummary} on ${org.name}`,
      emailData: {
        orgName: org.name,
        eventSummary: data.eventSummary,
        eventCount: data.count,
        timeWindow: 'in the last hour',
        ip: data.metadata.ip ? String(data.metadata.ip) : null,
        auditLogUrl: `${appUrl}/audit-log?resourceType=auth&from=${windowStart.toISOString()}&to=${now.toISOString()}`,
        sessionsUrl: `${appUrl}/settings?tab=security`,
        appUrl,
      },
      suppressionKey: `security-alert-${orgId}`,
      suppressionWindowMs: 4 * 3600_000,
    });

    if (result.sent === 0 && result.failed > 0) {
      await this.failedOpsService.record({
        orgId,
        category: FAILED_OP_CATEGORIES.SECURITY_ALERT,
        operation: FAILED_OP_OPERATIONS.SEND_SECURITY_ALERT,
        severity: 'critical',
        title: `Security alert delivery failed: ${data.eventSummary}`,
        detail: `All ${result.failed} email(s) failed to deliver. Alert is visible in the notification center.`,
        context: { eventSummary: data.eventSummary, count: data.count, metadata: data.metadata },
        retryable: 'yes',
      });

      await this.notificationsService.notify({
        orgId,
        category: 'system_alerts',
        title: 'Security alert email could not be delivered',
        body: `A security alert ("${data.eventSummary}") was detected but email delivery to your team failed. The alert is in your notification center, but team members may not see it unless they log in.`,
        actionUrl: `/audit-log?resourceType=auth&from=${windowStart.toISOString()}&to=${now.toISOString()}`,
        resourceType: 'security_alert',
        resourceId: `sa-delivery-fail-${orgId}-${Date.now()}`,
        severity: 'danger',
        recipients,
      });

      return false;
    }

    alertLogger.info({ orgId, sent: result.sent, failed: result.failed }, 'Security alert dispatched');
    return true;
  }
}
