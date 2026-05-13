import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { QUEUE_NAMES, CRON_PATTERNS, JOB_RETENTION } from '../../common/queue-config';

@Injectable()
export class SessionCleanupScheduler implements OnModuleInit {
  private readonly logger = new Logger(SessionCleanupScheduler.name);

  constructor(@InjectQueue(QUEUE_NAMES.SESSION_CLEANUP) private readonly queue: Queue) {}

  async onModuleInit() {
    const existing = await this.queue.getRepeatableJobs();
    for (const job of existing) {
      if (job.name === 'cleanup-old-sessions') {
        await this.queue.removeRepeatableByKey(job.key);
      }
    }

    await this.queue.add('cleanup-old-sessions', {}, {
      repeat: { pattern: CRON_PATTERNS.SESSION_CLEANUP },
      removeOnComplete: { count: JOB_RETENTION.LONG_COMPLETE },
      removeOnFail: { count: JOB_RETENTION.LONG_FAIL },
    });

    this.logger.log('Session cleanup cron registered (daily 3 AM UTC)');
  }
}
