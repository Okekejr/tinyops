import { Injectable, OnModuleInit } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { logger } from '../../common/logger';
import { QUEUE_NAMES, CRON_PATTERNS, JOB_RETENTION } from '../../common/queue-config';

@Injectable()
export class PrHealthRecoveryScheduler implements OnModuleInit {
  constructor(@InjectQueue(QUEUE_NAMES.PR_HEALTH_RECOVERY) private readonly queue: Queue) {}

  async onModuleInit(): Promise<void> {
    const existing = await this.queue.getRepeatableJobs();
    for (const job of existing) {
      if (job.name === 'attempt-recovery') {
        await this.queue.removeRepeatableByKey(job.key);
      }
    }

    await this.queue.add('attempt-recovery', {}, {
      repeat: { every: CRON_PATTERNS.PR_HEALTH_RECOVERY_INTERVAL_MS },
      removeOnComplete: { count: JOB_RETENTION.MEDIUM_COMPLETE },
      removeOnFail: { count: JOB_RETENTION.MEDIUM_FAIL },
    });

    logger.info('PR Health recovery scheduler registered (every 15m)');
  }
}
