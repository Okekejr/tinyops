import { Injectable } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { logger } from '../../common/logger';
import { appConfig } from '../../common/app-config';
import { RecipientResolver } from './recipient-resolver';
import { FailedOperationsService } from '../system/failed-operations.service';
import { FAILED_OP_CATEGORIES, FAILED_OP_OPERATIONS } from '@tinyops/shared';
import { QUEUE_NAMES } from '../../common/queue-config';

const TITLE_MAP: Record<string, string> = {
  'pr-health-rollback-failed': 'PR Health monitoring broken',
  'pr-health-recovery-exhausted': 'PR Health auto-recovery failed — manual action required',
  'webhook-rate-limiter-degraded': 'Webhook rate limiting using backup method',
  'policy-rate-limiter-degraded': 'Policy rate limiting temporarily adjusted (no action needed)',
  'notification-suppression': 'Notification delivery running in degraded mode',
  'policy-enforcement-degraded': 'Policy enforcement partially degraded',
  'notification-delivery-log': 'Notification audit logging interrupted',
  'scheduler-disconnected': 'Rule scheduler lost connection',
  'rule-schedule-missed': 'Scheduled rules delayed',
};

const RECOVERY_TITLE_MAP: Record<string, string> = {
  'webhook-rate-limiter-recovered': 'Webhook rate limiting fully restored',
  'policy-rate-limiter-recovered': 'Policy webhook rate limiting fully restored',
  'notification-suppression-recovered': 'Notification delivery fully restored',
  'notification-delivery-log-recovered': 'Notification audit logging restored',
  'scheduler-disconnected': 'Rule scheduler reconnected',
};

const RECOVERY_BODY_MAP: Record<string, string> = {
  'webhook-rate-limiter-recovered': 'Rate limiting is back to full operation. All your webhook integrations are processing normally.',
  'policy-rate-limiter-recovered': 'Policy webhook rate limiting is back to full operation. All policy checks are processing normally.',
  'notification-suppression-recovered': 'Notification deduplication is operating normally. All notifications are being delivered and deduplicated correctly.',
  'notification-delivery-log-recovered': 'Delivery record logging is operating normally. All notifications are being tracked correctly.',
  'scheduler-disconnected': 'Rule scheduler reconnected successfully. All scheduled and polled rules are running normally again.',
};

@Injectable()
export class SystemAlertListener {
  constructor(
    @InjectQueue(QUEUE_NAMES.NOTIFICATION_TRIGGERS) private readonly triggerQueue: Queue,
    private readonly recipientResolver: RecipientResolver,
    private readonly failedOperationsService: FailedOperationsService,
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
    const body = (payload.type && RECOVERY_BODY_MAP[payload.type])
      ?? 'All health checks are running normally. No action required.';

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

      const results = await Promise.allSettled(
        recipients.map(recipient =>
          sendTemplateEmail({
            to: recipient.email,
            subject: title,
            templateId: 'system-alert',
            data: { title, body: message, appUrl, severity, alertType },
          }),
        ),
      );

      const failures = results
        .map((r, i) => ({ result: r, recipient: recipients[i] }))
        .filter((entry): entry is { result: PromiseRejectedResult; recipient: typeof recipients[number] } =>
          entry.result.status === 'rejected',
        );
      if (failures.length > 0) {
        logger.error(
          { orgId, failureCount: failures.length, totalRecipients: recipients.length, reasons: failures.map(f => String(f.result.reason)) },
          'Some direct alert emails failed to send',
        );
        for (const { recipient } of failures) {
          void this.failedOperationsService.record({
            orgId,
            category: FAILED_OP_CATEGORIES.EMAIL_NOTIFICATION,
            operation: FAILED_OP_OPERATIONS.SEND_ALERT_EMAIL,
            severity: 'critical',
            title: 'System alert email failed to deliver',
            detail: `Failed to send "${title}" alert to ${recipient.email}`,
            context: { recipientEmail: recipient.email, subject: title, emailData: { title, body: message, appUrl, severity, alertType } },
          });
        }
      }
    } catch (err) {
      logger.error({ error: String(err) }, 'Direct email send failed for system alert');
    }
  }
}
