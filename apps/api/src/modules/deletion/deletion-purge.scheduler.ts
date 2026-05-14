import { Injectable, OnModuleInit } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { logger } from '../../common/logger';
import { QUEUE_NAMES, CRON_PATTERNS, JOB_RETENTION } from '../../common/queue-config';

@Injectable()
export class DeletionPurgeScheduler implements OnModuleInit {
  constructor(
    @InjectQueue(QUEUE_NAMES.DELETION_PURGE) private readonly purgeQueue: Queue,
  ) {}

  async onModuleInit() {
    const existing = await this.purgeQueue.getRepeatableJobs();
    for (const job of existing) {
      if (job.name === 'purge-expired-deletions') {
        await this.purgeQueue.removeRepeatableByKey(job.key);
      }
    }

    await this.purgeQueue.add(
      'purge-expired-deletions',
      {},
      {
        repeat: { pattern: CRON_PATTERNS.DELETION_PURGE },
        removeOnComplete: { count: JOB_RETENTION.LONG_COMPLETE },
        removeOnFail: { count: JOB_RETENTION.LONG_FAIL },
      },
    );

    logger.info('Deletion purge cron registered (daily at 4 AM UTC)');
  }
}
