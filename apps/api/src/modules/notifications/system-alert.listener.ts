import { Injectable } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { logger } from '../../common/logger';

@Injectable()
export class SystemAlertListener {
  constructor(
    @InjectQueue('notification-triggers') private readonly triggerQueue: Queue,
  ) {}

  @OnEvent('system.degraded')
  async handleDegraded(payload: { orgId: string; type: string; message: string }): Promise<void> {
    const severity = payload.type === 'pr-health-rollback-failed' || payload.type === 'pr-health-recovery-exhausted'
      ? 'danger' as const
      : 'warning' as const;

    const titleMap: Record<string, string> = {
      'pr-health-rollback-failed': 'PR Health monitoring broken',
      'pr-health-recovery-exhausted': 'PR Health auto-recovery failed — manual action required',
    };

    logger.warn(
      { orgId: payload.orgId, type: payload.type },
      'System degradation detected — notifying admins',
    );

    await this.triggerQueue.add('system-alert', {
      type: 'system_alert',
      orgId: payload.orgId,
      title: titleMap[payload.type] ?? 'Notification system degraded',
      body: payload.message,
      severity,
    }, {
      attempts: 1,
      removeOnComplete: { count: 10 },
      removeOnFail: { count: 10 },
    }).catch((error) => {
      logger.warn({ error: String(error) }, 'Failed to queue system alert');
    });
  }

  @OnEvent('system.recovered')
  async handleRecovered(payload: { orgId: string }): Promise<void> {
    logger.info({ orgId: payload.orgId }, 'System recovered — notifying admins');

    await this.triggerQueue.add('system-alert', {
      type: 'system_alert',
      orgId: payload.orgId,
      title: 'System monitoring restored',
      body: 'All health checks are running normally. No action required.',
      severity: 'success' as const,
    }, {
      attempts: 1,
      removeOnComplete: { count: 10 },
      removeOnFail: { count: 10 },
    }).catch((error) => {
      logger.warn({ error: String(error) }, 'Failed to queue recovery alert');
    });
  }
}
