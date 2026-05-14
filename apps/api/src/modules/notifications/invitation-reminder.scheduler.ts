import { Injectable, OnModuleInit } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { logger } from '../../common/logger';
import { QUEUE_NAMES, CRON_PATTERNS, JOB_RETENTION } from '../../common/queue-config';

@Injectable()
export class InvitationReminderScheduler implements OnModuleInit {
  constructor(
    @InjectQueue(QUEUE_NAMES.INVITATION_REMINDERS) private readonly queue: Queue,
  ) {}

  async onModuleInit() {
    const existing = await this.queue.getRepeatableJobs();
    for (const job of existing) {
      if (job.name === 'check-expiring-invitations') {
        await this.queue.removeRepeatableByKey(job.key);
      }
    }

    await this.queue.add(
      'check-expiring-invitations',
      {},
      {
        repeat: { pattern: CRON_PATTERNS.INVITATION_REMINDERS },
        removeOnComplete: { count: JOB_RETENTION.SHORT_COMPLETE },
        removeOnFail: { count: JOB_RETENTION.SHORT_FAIL },
      },
    );

    logger.info('Invitation reminder cron registered (daily at 10 AM UTC)');
  }
}
