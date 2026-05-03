import { Injectable, OnModuleInit } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { logger } from '../../common/logger';

@Injectable()
export class InvitationReminderScheduler implements OnModuleInit {
  constructor(
    @InjectQueue('invitation-reminders') private readonly queue: Queue,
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
        repeat: { pattern: '0 10 * * *' },
        removeOnComplete: { count: 7 },
        removeOnFail: { count: 14 },
      },
    );

    logger.info('Invitation reminder cron registered (daily at 10 AM UTC)');
  }
}
