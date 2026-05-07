import { Injectable, OnModuleInit } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';

@Injectable()
export class FailedOperationsCleanupScheduler implements OnModuleInit {
  constructor(@InjectQueue('system-maintenance') private readonly queue: Queue) {}

  async onModuleInit(): Promise<void> {
    const existing = await this.queue.getRepeatableJobs();
    for (const job of existing) {
      if (job.name === 'cleanup-failed-operations') {
        await this.queue.removeRepeatableByKey(job.key);
      }
    }
    await this.queue.add('cleanup-failed-operations', {}, {
      repeat: { pattern: '0 3 * * *' },
      removeOnComplete: { count: 7 },
      removeOnFail: { count: 14 },
    });
  }
}
