import { Injectable, OnModuleInit } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { logger } from '../../common/logger';

@Injectable()
export class DeletionPurgeScheduler implements OnModuleInit {
  constructor(
    @InjectQueue('deletion-purge') private readonly purgeQueue: Queue,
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
        repeat: { pattern: '0 4 * * *' },
        removeOnComplete: { count: 30 },
        removeOnFail: { count: 60 },
      },
    );

    logger.info('Deletion purge cron registered (daily at 4 AM UTC)');
  }
}
