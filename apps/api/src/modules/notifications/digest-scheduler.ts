import { Injectable, OnModuleInit } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { logger } from '../../common/logger';

@Injectable()
export class DigestScheduler implements OnModuleInit {
  constructor(
    @InjectQueue('digest') private readonly digestQueue: Queue,
  ) {}

  async onModuleInit() {
    const existing = await this.digestQueue.getRepeatableJobs();
    for (const job of existing) {
      if (job.name === 'daily-digest') {
        await this.digestQueue.removeRepeatableByKey(job.key);
      }
    }

    await this.digestQueue.add(
      'daily-digest',
      {},
      {
        repeat: { pattern: '0 * * * *' },
        removeOnComplete: { count: 24 },
        removeOnFail: { count: 48 },
      },
    );

    logger.info('Digest cron registered (hourly)');
  }
}
