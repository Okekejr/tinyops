import { Injectable } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { logger } from '../../common/logger';
import { QUEUE_NAMES } from '../../common/queue-config';

export interface EmailJobData {
  to: string;
  subject: string;
  templateId: string;
  data: Record<string, unknown>;
  notificationId: string | null;
  unsubscribeUrl?: string | null;
  tags?: Array<{ name: string; value: string }>;
}

@Injectable()
export class EmailQueueService {
  constructor(
    @InjectQueue(QUEUE_NAMES.EMAIL_DELIVERY) private readonly emailQueue: Queue,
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

  async queueEmailBulk(jobs: EmailJobData[]): Promise<number> {
    if (jobs.length === 0) return 0;
    try {
      const bulkJobs = jobs.map((data) => ({
        name: 'send',
        data,
        opts: {
          attempts: 3,
          backoff: { type: 'exponential' as const, delay: 2000 },
          removeOnComplete: { count: 500 },
          removeOnFail: { count: 1000 },
        },
      }));
      await this.emailQueue.addBulk(bulkJobs);
      return jobs.length;
    } catch (error) {
      logger.warn(
        { error: String(error), count: jobs.length },
        'Failed to bulk queue emails',
      );
      return 0;
    }
  }
}
