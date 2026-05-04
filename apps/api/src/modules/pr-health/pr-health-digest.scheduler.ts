import { Injectable, OnModuleInit } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { logger } from '../../common/logger';

@Injectable()
export class PrHealthDigestScheduler implements OnModuleInit {
  constructor(@InjectQueue('pr-health-digest') private readonly queue: Queue) {}

  async onModuleInit(): Promise<void> {
    const existing = await this.queue.getRepeatableJobs();
    for (const job of existing) {
      if (job.name === 'daily-digest') {
        await this.queue.removeRepeatableByKey(job.key);
      }
    }

    await this.queue.add('daily-digest', {}, {
      repeat: { pattern: '0 9 * * *' },
      removeOnComplete: { count: 7 },
      removeOnFail: { count: 14 },
    });

    logger.info('PR Health digest scheduler registered (daily at 9 AM UTC)');
  }
}
