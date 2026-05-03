import { Injectable, OnModuleInit } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { logger } from '../../common/logger';

@Injectable()
export class UsageLimitScheduler implements OnModuleInit {
  constructor(
    @InjectQueue('usage-limit') private readonly usageLimitQueue: Queue,
  ) {}

  async onModuleInit() {
    const existing = await this.usageLimitQueue.getRepeatableJobs();
    for (const job of existing) {
      if (job.name === 'check-usage-limits') {
        await this.usageLimitQueue.removeRepeatableByKey(job.key);
      }
    }

    await this.usageLimitQueue.add(
      'check-usage-limits',
      {},
      {
        repeat: { pattern: '0 * * * *' },
        removeOnComplete: { count: 24 },
        removeOnFail: { count: 48 },
      },
    );

    logger.info('Usage limit check cron registered (hourly)');
  }
}
