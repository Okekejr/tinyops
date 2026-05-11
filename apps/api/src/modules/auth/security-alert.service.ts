import { Injectable, Inject } from '@nestjs/common';
import type IORedis from 'ioredis';
import { getDb, organizations, orgMembers, users } from '@tinyops/db';
import { eq, and } from 'drizzle-orm';
import { sendTemplateEmail } from '@tinyops/email';
import { logger } from '../../common/logger';
import { appConfig } from '../../common/app-config';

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
export class SecurityAlertService {
  private fallbackCounts = new Map<string, { count: number; windowStart: number; alerted: boolean }>();
  private lastAlertSent = new Map<string, number>();

  constructor(@Inject('REDIS') private readonly redis: IORedis | null) {}

  async onTokenRejected(orgId: string, metadata: Record<string, unknown>): Promise<void> {
    if (orgId === 'system') return;

    try {
      const config = await this.getOrgSecurityConfig(orgId);
      if (!config.enabled) return;

      const count = await this.incrementCounter(orgId);

      if (count >= config.tokenRejectionThreshold && !this.isInCooldown(orgId, config.alertCooldownHours)) {
        this.markAlerted(orgId);
        await this.sendSecurityAlert(orgId, config.notifyRoles, {
          eventSummary: 'failed authentication attempts',
          count,
          metadata,
        });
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
    return entry.count;
  }

  private isInCooldown(orgId: string, cooldownHours: number): boolean {
    const lastSent = this.lastAlertSent.get(orgId);
    if (!lastSent) return false;
    return Date.now() - lastSent < cooldownHours * 3600_000;
  }

  private markAlerted(orgId: string): void {
    this.lastAlertSent.set(orgId, Date.now());
    const entry = this.fallbackCounts.get(orgId);
    if (entry) entry.alerted = true;
  }

  private async sendSecurityAlert(
    orgId: string,
    notifyRoles: ('owner' | 'admin')[],
    data: { eventSummary: string; count: number; metadata: Record<string, unknown> },
  ): Promise<void> {
    try {
      const db = getDb();
      const [org] = await db.select({ name: organizations.name })
        .from(organizations).where(eq(organizations.id, orgId)).limit(1);
      if (!org) return;

      const members = await db.select({ email: users.email, role: orgMembers.role })
        .from(orgMembers)
        .innerJoin(users, eq(users.id, orgMembers.userId))
        .where(eq(orgMembers.orgId, orgId))
        .limit(200);

      const recipients = members.filter(m => notifyRoles.includes(m.role as 'owner' | 'admin'));

      const appUrl = appConfig.frontendUrl;
      const now = new Date();
      const windowStart = new Date(now.getTime() - 3600_000);

      const emailPromises = recipients
        .filter(r => r.email)
        .map(recipient => sendTemplateEmail({
          to: recipient.email,
          subject: `Security alert: ${data.eventSummary} on ${org.name}`,
          templateId: 'security-alert',
          data: {
            orgName: org.name,
            eventSummary: data.eventSummary,
            eventCount: data.count,
            timeWindow: 'in the last hour',
            ip: data.metadata.ip ? String(data.metadata.ip) : null,
            auditLogUrl: `${appUrl}/audit-log?resourceType=auth&from=${windowStart.toISOString()}&to=${now.toISOString()}`,
            sessionsUrl: `${appUrl}/settings?tab=security`,
            appUrl,
          },
        }).catch(err =>
          alertLogger.error({ err, email: recipient.email }, 'Failed to send security alert')
        ));
      await Promise.all(emailPromises);

      alertLogger.info({ orgId, recipientCount: recipients.length, count: data.count }, 'Security alert sent');
    } catch (error) {
      alertLogger.error({ err: error, orgId }, 'Failed to send security alert email');
    }
  }
}
