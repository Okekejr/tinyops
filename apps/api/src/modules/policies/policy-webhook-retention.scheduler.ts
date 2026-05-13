import { Injectable, OnModuleInit } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { logger } from '../../common/logger';
import { QUEUE_NAMES, CRON_PATTERNS, JOB_RETENTION } from '../../common/queue-config';

@Injectable()
export class PolicyWebhookRetentionScheduler implements OnModuleInit {
  constructor(
    @InjectQueue(QUEUE_NAMES.POLICY_WEBHOOK_RETENTION)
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
        repeat: { pattern: CRON_PATTERNS.POLICY_WEBHOOK_RETENTION },
        removeOnComplete: { count: JOB_RETENTION.LONG_COMPLETE },
        removeOnFail: { count: JOB_RETENTION.LONG_FAIL },
      },
    );

    logger.info('Policy webhook retention cron registered (daily at 4:30 AM UTC)');
  }
}
