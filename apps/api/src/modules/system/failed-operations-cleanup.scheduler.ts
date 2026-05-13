import { Injectable, OnModuleInit } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { QUEUE_NAMES, CRON_PATTERNS, JOB_RETENTION } from '../../common/queue-config';

@Injectable()
export class FailedOperationsCleanupScheduler implements OnModuleInit {
  constructor(@InjectQueue(QUEUE_NAMES.SYSTEM_MAINTENANCE) private readonly queue: Queue) {}

  async onModuleInit(): Promise<void> {
    const existing = await this.queue.getRepeatableJobs();
    for (const job of existing) {
      if (job.name === 'cleanup-failed-operations') {
        await this.queue.removeRepeatableByKey(job.key);
      }
    }
    await this.queue.add('cleanup-failed-operations', {}, {
      repeat: { pattern: CRON_PATTERNS.FAILED_OPS_CLEANUP },
      removeOnComplete: { count: JOB_RETENTION.SHORT_COMPLETE },
      removeOnFail: { count: JOB_RETENTION.SHORT_FAIL },
    });
  }
}
