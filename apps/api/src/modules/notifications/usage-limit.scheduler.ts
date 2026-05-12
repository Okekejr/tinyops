import { Injectable, OnModuleInit } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { logger } from '../../common/logger';
import { QUEUE_NAMES, CRON_PATTERNS, JOB_RETENTION } from '../../common/queue-config';

@Injectable()
export class UsageLimitScheduler implements OnModuleInit {
  constructor(
    @InjectQueue(QUEUE_NAMES.USAGE_LIMIT) private readonly usageLimitQueue: Queue,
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
        repeat: { pattern: CRON_PATTERNS.USAGE_LIMIT_HOURLY },
        removeOnComplete: { count: JOB_RETENTION.MEDIUM_COMPLETE },
        removeOnFail: { count: JOB_RETENTION.MEDIUM_FAIL },
      },
    );

    logger.info('Usage limit check cron registered (hourly)');
  }
}
