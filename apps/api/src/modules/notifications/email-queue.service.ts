import { Injectable } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { logger } from '../../common/logger';

export interface EmailJobData {
  to: string;
  subject: string;
  templateId: string;
  data: Record<string, unknown>;
  notificationId: string | null;
  unsubscribeUrl?: string | null;
}

@Injectable()
export class EmailQueueService {
  constructor(
    @InjectQueue('email-delivery') private readonly emailQueue: Queue,
  ) {}

  async queueEmail(params: EmailJobData, options?: { delay?: number }): Promise<boolean> {
    try {
      await this.emailQueue.add('send', params, {
        ...(options?.delay != null && { delay: options.delay }),
        attempts: 3,
        backoff: { type: 'exponential', delay: 2000 },
        removeOnComplete: { count: 500 },
        removeOnFail: { count: 1000 },
      });
      return true;
    } catch (error) {
      logger.warn(
        { error: String(error), templateId: params.templateId, notificationId: params.notificationId },
        'Failed to queue email — in-app notification still delivered',
      );
      return false;
    }
  }
}
