import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';

@Injectable()
export class SessionCleanupScheduler implements OnModuleInit {
  private readonly logger = new Logger(SessionCleanupScheduler.name);

  constructor(@InjectQueue('session-cleanup') private readonly queue: Queue) {}

  async onModuleInit() {
    const existing = await this.queue.getRepeatableJobs();
    for (const job of existing) {
      if (job.name === 'cleanup-old-sessions') {
        await this.queue.removeRepeatableByKey(job.key);
      }
    }

    await this.queue.add('cleanup-old-sessions', {}, {
      repeat: { pattern: '0 3 * * *' },
      removeOnComplete: { count: 30 },
      removeOnFail: { count: 60 },
    });

    this.logger.log('Session cleanup cron registered (daily 3 AM UTC)');
  }
}
