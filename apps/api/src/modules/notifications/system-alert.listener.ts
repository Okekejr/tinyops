import { Injectable } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { logger } from '../../common/logger';
import { appConfig } from '../../common/app-config';
import { RecipientResolver } from './recipient-resolver';

const TITLE_MAP: Record<string, string> = {
  'pr-health-rollback-failed': 'PR Health monitoring broken',
  'pr-health-recovery-exhausted': 'PR Health auto-recovery failed — manual action required',
  'webhook-rate-limiter-degraded': 'Webhook rate limiting using backup method',
  'notification-suppression': 'Notification delivery degraded',
  'policy-enforcement-degraded': 'Policy enforcement partially degraded',
};

const RECOVERY_TITLE_MAP: Record<string, string> = {
  'webhook-rate-limiter-recovered': 'Webhook rate limiting fully restored',
};

@Injectable()
export class SystemAlertListener {
  constructor(
    @InjectQueue('notification-triggers') private readonly triggerQueue: Queue,
    private readonly recipientResolver: RecipientResolver,
  ) {}

  @OnEvent('system.degraded')
  async handleDegraded(payload: { orgId: string; type: string; message: string }): Promise<void> {
    const severity = payload.type === 'pr-health-rollback-failed' || payload.type === 'pr-health-recovery-exhausted'
      ? 'danger' as const
      : 'warning' as const;

    const title = TITLE_MAP[payload.type] ?? 'System operating in degraded mode';

    logger.warn(
      { orgId: payload.orgId, type: payload.type },
      'System degradation detected — notifying admins',
    );

    try {
      await this.triggerQueue.add('system-alert', {
        type: 'system_alert',
        orgId: payload.orgId,
        title,
        body: payload.message,
        severity,
        alertType: payload.type,
      }, {
        attempts: 1,
        removeOnComplete: { count: 10 },
        removeOnFail: { count: 10 },
      });
    } catch (error) {
      logger.warn({ error: String(error) }, 'BullMQ unavailable for system alert, sending email directly');
      await this.sendDirectEmail(payload.orgId, title, payload.message, severity, payload.type);
    }
  }

  @OnEvent('system.recovered')
  async handleRecovered(payload: { orgId: string; type?: string }): Promise<void> {
    const title = (payload.type && RECOVERY_TITLE_MAP[payload.type])
      ?? 'System monitoring restored';
    const body = payload.type === 'webhook-rate-limiter-recovered'
      ? 'Rate limiting is back to full operation. All your webhook integrations are processing normally.'
      : 'All health checks are running normally. No action required.';

    logger.info({ orgId: payload.orgId, type: payload.type }, 'System recovered — notifying admins');

    try {
      await this.triggerQueue.add('system-alert', {
        type: 'system_alert',
        orgId: payload.orgId,
        title,
        body,
        severity: 'success' as const,
        alertType: payload.type,
      }, {
        attempts: 1,
        removeOnComplete: { count: 10 },
        removeOnFail: { count: 10 },
      });
    } catch (error) {
      logger.warn({ error: String(error) }, 'BullMQ unavailable for recovery alert, sending email directly');
      await this.sendDirectEmail(payload.orgId, title, body, 'success', payload.type);
    }
  }

  private async sendDirectEmail(
    orgId: string,
    title: string,
    message: string,
    severity: string,
    alertType?: string,
  ): Promise<void> {
    try {
      const recipients = await this.recipientResolver.resolve(orgId, 'security');
      const { sendTemplateEmail } = await import('@tinyops/email');
      const appUrl = appConfig.frontendUrl;

      await Promise.allSettled(
        recipients.map(recipient =>
          sendTemplateEmail({
            to: recipient.email,
            subject: title,
            templateId: 'system-alert',
            data: { title, body: message, appUrl, severity, alertType },
          }),
        ),
      );
    } catch (err) {
      logger.error({ error: String(err) }, 'Direct email send failed for system alert');
    }
  }
}
