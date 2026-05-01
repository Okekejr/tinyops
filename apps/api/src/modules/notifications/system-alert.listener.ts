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
    logger.warn(
      { orgId: payload.orgId, type: payload.type },
      'System degradation detected — notifying admins',
    );

    await this.triggerQueue.add('system-alert', {
      type: 'system_alert',
      orgId: payload.orgId,
      title: 'Notification system degraded',
      body: payload.message,
      severity: 'warning',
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
    logger.info({ orgId: payload.orgId }, 'System recovered');
  }
}
