import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Inject } from '@nestjs/common';
import { Job } from 'bullmq';
import { randomUUID } from 'crypto';
import type IORedis from 'ioredis';
import type Stripe from 'stripe';
import { StripeWebhookService } from './stripe-webhook.service';
import { logger as rootLogger } from '../../common/logger';
import { QUEUE_NAMES } from '../../common/queue-config';

const log = rootLogger.child({ service: 'StripeWebhookProcessor' });

@Processor(QUEUE_NAMES.STRIPE_WEBHOOKS, { concurrency: 5 })
export class StripeWebhookProcessor extends WorkerHost {
  constructor(
    private readonly stripeWebhookService: StripeWebhookService,
    @Inject('REDIS') private readonly redis: IORedis | null,
  ) {
    super();
  }

  async process(job: Job<{ event: Stripe.Event; orgId: string }>): Promise<void> {
    const { event, orgId } = job.data;

    if (!this.redis) {
      await this.stripeWebhookService.processEvent(event);
      return;
    }

    const lockKey = `stripe-webhook:lock:${orgId}`;
    const lockOwner = randomUUID();
    const lockTtl = 30_000;

    const acquired = await this.redis.set(lockKey, lockOwner, 'PX', lockTtl, 'NX');
    if (!acquired) {
      throw new Error(`Org ${orgId} webhook lock held — will retry`);
    }

    try {
      await this.stripeWebhookService.processEvent(event);
    } finally {
      const current = await this.redis.get(lockKey);
      if (current === lockOwner) {
        await this.redis.del(lockKey).catch((err) =>
          log.warn({ err, orgId }, 'Failed to release webhook lock'),
        );
      }
    }
  }
}
