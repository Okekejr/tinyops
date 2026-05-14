import { Injectable, OnModuleInit } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { logger } from '../../common/logger';
import { QUEUE_NAMES, CRON_PATTERNS, JOB_RETENTION } from '../../common/queue-config';

@Injectable()
export class PrHealthDigestScheduler implements OnModuleInit {
  constructor(@InjectQueue(QUEUE_NAMES.PR_HEALTH_DIGEST) private readonly queue: Queue) {}

  async onModuleInit(): Promise<void> {
    const existing = await this.queue.getRepeatableJobs();
    for (const job of existing) {
      if (job.name === 'daily-digest') {
        await this.queue.removeRepeatableByKey(job.key);
      }
    }

    await this.queue.add('daily-digest', {}, {
      repeat: { pattern: CRON_PATTERNS.PR_HEALTH_DIGEST },
      removeOnComplete: { count: JOB_RETENTION.SHORT_COMPLETE },
      removeOnFail: { count: JOB_RETENTION.SHORT_FAIL },
    });

    logger.info('PR Health digest scheduler registered (daily at 9 AM UTC)');
  }
}
