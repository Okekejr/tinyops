import { Injectable, OnModuleInit } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { QUEUE_NAMES, JOB_RETENTION } from '../../common/queue-config';
import { logger } from '../../common/logger';

@Injectable()
export class LifecycleOrphanScheduler implements OnModuleInit {
  constructor(
    @InjectQueue(QUEUE_NAMES.LIFECYCLE_EMAILS) private readonly queue: Queue,
  ) {}

  async onModuleInit() {
    const existing = await this.queue.getRepeatableJobs();
    for (const job of existing) {
      if (job.name === 'lifecycle-orphan-check') {
        await this.queue.removeRepeatableByKey(job.key);
      }
    }

    await this.queue.add('lifecycle-orphan-check', {}, {
      repeat: { pattern: '0 * * * *' },
      removeOnComplete: { count: JOB_RETENTION.SHORT_COMPLETE },
      removeOnFail: { count: JOB_RETENTION.SHORT_FAIL },
    });

    logger.info('Lifecycle orphan check cron registered');
  }
}
