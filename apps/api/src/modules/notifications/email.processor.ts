import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Inject } from '@nestjs/common';
import { Job } from 'bullmq';
import type IORedis from 'ioredis';
import { getDb, notifications, users } from '@tinyops/db';
import { eq } from 'drizzle-orm';
import { logger } from '../../common/logger';
import { BoundedMap } from '../../common/bounded-map';
import type { EmailJobData } from './email-queue.service';
import { ProcessorHeartbeatService } from './processor-heartbeat.service';
import { QUEUE_NAMES } from '../../common/queue-config';

@Processor(QUEUE_NAMES.EMAIL_DELIVERY, { concurrency: 3 })
export class EmailProcessor extends WorkerHost {
  private readonly recentSends = new BoundedMap<string, number>({
    maxSize: 2_000,
    ttlMs: 300_000,
    mode: 'count',
    name: 'email-dedup',
  });

  constructor(
    @Inject('REDIS') private readonly redis: IORedis | null,
    private readonly heartbeat: ProcessorHeartbeatService,
  ) {
    super();
  }

  async process(job: Job<EmailJobData>): Promise<void> {
    const { to, subject, templateId, data, notificationId, unsubscribeUrl } =
      job.data;
    logger.info({ templateId, to }, 'Processing email job');

    const db = getDb();
    const [user] = await db
      .select({ emailBouncedAt: users.emailBouncedAt })
      .from(users)
      .where(eq(users.email, to))
      .limit(1);

    if (user?.emailBouncedAt) {
      logger.info({ to }, 'Skipping email — address previously bounced');
      return;
    }

    if (notificationId) {
      const [notif] = await db
        .select({ readAt: notifications.readAt })
        .from(notifications)
        .where(eq(notifications.id, notificationId))
        .limit(1);
      if (notif?.readAt) {
        logger.info({ notificationId, to }, 'Skipping email — already read in-app');
        return;
      }
    }

    const dedupKey = `${to}:${templateId}:${notificationId ?? ''}`;
    if (this.recentSends.has(dedupKey)) {
      logger.warn({ dedupKey, jobId: job.id }, 'Email dedup: skipping duplicate send within 5-minute window');
      return;
    }

    if (this.redis) {
      const rateKey = `email:rate:${Math.floor(Date.now() / 1000)}`;
      const count = await this.redis.incr(rateKey);
      if (count === 1) await this.redis.expire(rateKey, 2);
      if (count >= 8) {
        logger.info('Rate limit approaching — delaying job by 1s');
        await job.moveToDelayed(Date.now() + 1000, job.token);
        return;
      }
    }

    try {
      const { sendTemplateEmail } = await import('@tinyops/email');
      const result = await sendTemplateEmail({
        to,
        subject,
        templateId,
        data,
        unsubscribeUrl,
        idempotencyKey: notificationId ?? undefined,
        tags: job.data.tags,
      });

      if (result.skipped) {
        logger.info({ templateId, to }, 'Email skipped (EMAIL_ENABLED=false)');
        return;
      }

      if (notificationId && result.id) {
        await db
          .update(notifications)
          .set({
            emailSentAt: new Date(),
            emailMessageId: result.id,
          })
          .where(eq(notifications.id, notificationId));
      }

      this.recentSends.set(dedupKey, Date.now());
      logger.info({ templateId, to, messageId: result.id }, 'Email sent');
      await this.heartbeat.beat(QUEUE_NAMES.EMAIL_DELIVERY);
    } catch (error) {
      const err = error as Error & { statusCode?: number };
      const statusCode = err.statusCode ?? 0;

      if (statusCode >= 400 && statusCode < 500 && statusCode !== 429) {
        logger.error(
          { templateId, to, error: err.message, statusCode },
          'Permanent email failure — will not retry',
        );
        return;
      }

      logger.warn(
        { templateId, to, error: err.message, attempt: job.attemptsMade + 1 },
        'Transient email failure — will retry',
      );
      throw error;
    }
  }
}
