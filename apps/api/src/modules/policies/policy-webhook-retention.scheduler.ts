import { Injectable, OnModuleInit } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { logger } from '../../common/logger';

@Injectable()
export class PolicyWebhookRetentionScheduler implements OnModuleInit {
  constructor(
    @InjectQueue('policy-webhook-retention')
    private readonly retentionQueue: Queue,
  ) {}

  async onModuleInit() {
    const existing = await this.retentionQueue.getRepeatableJobs();
    for (const job of existing) {
      if (job.name === 'purge-old-policy-deliveries') {
        await this.retentionQueue.removeRepeatableByKey(job.key);
      }
    }

    await this.retentionQueue.add(
      'purge-old-policy-deliveries',
      {},
      {
        repeat: { pattern: '30 4 * * *' },
        removeOnComplete: { count: 30 },
        removeOnFail: { count: 60 },
      },
    );

    logger.info('Policy webhook retention cron registered (daily at 4:30 AM UTC)');
  }
}
