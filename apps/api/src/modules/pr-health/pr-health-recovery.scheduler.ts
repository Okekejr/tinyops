import { Injectable, OnModuleInit } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { logger } from '../../common/logger';

@Injectable()
export class PrHealthRecoveryScheduler implements OnModuleInit {
  constructor(@InjectQueue('pr-health-recovery') private readonly queue: Queue) {}

  async onModuleInit(): Promise<void> {
    const existing = await this.queue.getRepeatableJobs();
    for (const job of existing) {
      if (job.name === 'attempt-recovery') {
        await this.queue.removeRepeatableByKey(job.key);
      }
    }

    await this.queue.add('attempt-recovery', {}, {
      repeat: { every: 15 * 60 * 1000 },
      removeOnComplete: { count: 24 },
      removeOnFail: { count: 48 },
    });

    logger.info('PR Health recovery scheduler registered (every 15m)');
  }
}
