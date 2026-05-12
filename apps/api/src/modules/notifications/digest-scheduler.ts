import { Injectable, OnModuleInit } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { logger } from '../../common/logger';
import { QUEUE_NAMES, CRON_PATTERNS, JOB_RETENTION } from '../../common/queue-config';

@Injectable()
export class DigestScheduler implements OnModuleInit {
  constructor(
    @InjectQueue(QUEUE_NAMES.DIGEST) private readonly digestQueue: Queue,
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
        repeat: { pattern: CRON_PATTERNS.DIGEST_HOURLY },
        removeOnComplete: { count: JOB_RETENTION.MEDIUM_COMPLETE },
        removeOnFail: { count: JOB_RETENTION.MEDIUM_FAIL },
      },
    );

    logger.info('Digest cron registered (hourly)');
  }
}
