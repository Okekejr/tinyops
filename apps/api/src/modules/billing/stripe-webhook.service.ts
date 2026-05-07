import { Injectable, Inject, BadRequestException } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import type IORedis from 'ioredis';
import Stripe from 'stripe';
import { Queue } from 'bullmq';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { getStripe } from './billing.service';
import { BillingService } from './billing.service';
import { LAST_PROCESSED_KEY_PREFIX, FALLBACK_COUNT_KEY } from './billing.constants';
import { logger as rootLogger } from '../../common/logger';
import { healthRegistry } from '../../common/health-registry';
import { appConfig } from '../../common/app-config';

const log = rootLogger.child({ service: 'StripeWebhookService' });

// 72 hours — matches Stripe's live-mode retry window
const DEDUP_TTL_MS = 72 * 60 * 60 * 1000;
const FALLBACK_DEDUP_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_FALLBACK_ENTRIES = 10_000;
const THROTTLE_DEDUP_LOG_MS = 60_000;

@Injectable()
export class StripeWebhookService {
  private readonly dedupMap = new Map<string, number>();
  private readonly orgCache = new Map<string, { orgId: string | null; expiresAt: number }>();
  private static readonly ORG_CACHE_TTL_MS = 60_000;
  private dedupMode: 'redis' | 'memory-fallback';
  private lastDegradedEmitAt = 0;

  constructor(
    private readonly billingService: BillingService,
    @Inject('REDIS') private readonly redis: IORedis | null,
    private readonly eventEmitter: EventEmitter2,
    @InjectQueue('stripe-webhooks') private readonly webhookQueue: Queue,
  ) {
    this.dedupMode = this.redis ? 'redis' : 'memory-fallback';
    healthRegistry.register('stripe-dedup', () => ({ mode: this.dedupMode }));
  }

  getDedupMode(): 'redis' | 'memory-fallback' {
    return this.dedupMode;
  }

  private async resolveOrgFromCustomer(customerId: string): Promise<string | null> {
    const cached = this.orgCache.get(customerId);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.orgId;
    }

    const orgId = await this.billingService.resolveOrgIdByCustomerId(customerId);
    this.orgCache.set(customerId, { orgId, expiresAt: Date.now() + StripeWebhookService.ORG_CACHE_TTL_MS });

    if (this.orgCache.size > 500) {
      const firstKey = this.orgCache.keys().next().value;
      if (firstKey) this.orgCache.delete(firstKey);
    }

    return orgId;
  }

  verifyAndConstruct(payload: Buffer | string, signature: string): Stripe.Event {
    const stripe = getStripe();
    const secret = process.env.STRIPE_WEBHOOK_SECRET;
    if (!secret) throw new BadRequestException('Webhook secret not configured');
    return stripe.webhooks.constructEvent(payload, signature, secret);
  }

  async handleEvent(event: Stripe.Event): Promise<{ received: boolean }> {
    const webhookQueueEnabled = appConfig.webhookQueueEnabled ?? false;
    const orgId = this.extractOrgId(event);

    if (webhookQueueEnabled && orgId) {
      try {
        await this.webhookQueue.add(
          `stripe-webhook:${orgId}`,
          { event, orgId },
          {
            jobId: event.id,
            attempts: 3,
            backoff: { type: 'exponential', delay: 1000 },
          },
        );
      } catch (queueErr) {
        log.warn({ eventId: event.id, queueErr }, 'Queue add failed — processing inline');
        await this.processEventWithDedup(event);
      }
    } else {
      await this.processEventWithDedup(event);
    }

    return { received: true };
  }

  private async processEventWithDedup(event: Stripe.Event): Promise<void> {
    const isDuplicate = await this.tryMarkProcessed(event.id);
    if (isDuplicate) return;

    try {
      await this.processEvent(event);
    } catch (error) {
      await this.unmarkProcessed(event.id);
      throw error;
    }
  }

  async processEvent(event: Stripe.Event): Promise<void> {
    switch (event.type) {
      case 'checkout.session.completed':
        await this.billingService.handleCheckoutCompleted(
          event.data.object as Stripe.Checkout.Session,
        );
        break;
      case 'customer.subscription.updated':
        await this.billingService.handleSubscriptionUpdated(
          event.data.object as Stripe.Subscription,
        );
        break;
      case 'customer.subscription.deleted':
        await this.billingService.handleSubscriptionDeleted(
          event.data.object as Stripe.Subscription,
        );
        break;
      case 'invoice.payment_failed':
        await this.billingService.handlePaymentFailed(
          event.data.object as Stripe.Invoice,
        );
        break;
      case 'invoice.payment_succeeded':
        await this.billingService.handlePaymentSucceeded(
          event.data.object as Stripe.Invoice,
        );
        break;
    }

    await this.updateLastProcessedAt(event);
  }

  private extractOrgId(event: Stripe.Event): string | null {
    const obj = event.data.object as unknown as Record<string, unknown>;
    if (obj.metadata && typeof obj.metadata === 'object') {
      const orgId = (obj.metadata as Record<string, string>).orgId;
      if (orgId) return orgId;
    }
    return null;
  }

  private async tryMarkProcessed(eventId: string): Promise<boolean> {
    if (this.redis) {
      try {
        const result = await this.redis.set(
          `stripe-webhook:dedup:${eventId}`,
          '1',
          'PX',
          DEDUP_TTL_MS,
          'NX',
        );

        if (this.dedupMode === 'memory-fallback') {
          this.dedupMode = 'redis';
          this.eventEmitter.emit('system.recovered', {
            type: 'stripe-dedup-recovered',
            message: 'Stripe webhook dedup restored to Redis',
          });
        }

        return result === null;
      } catch (err) {
        log.warn({ err: String(err), eventId }, 'Redis dedup failed, using in-memory fallback');

        if (this.dedupMode === 'redis') {
          this.dedupMode = 'memory-fallback';
        }
        const now = Date.now();
        if (now - this.lastDegradedEmitAt > THROTTLE_DEDUP_LOG_MS) {
          this.lastDegradedEmitAt = now;
          this.eventEmitter.emit('system.degraded', {
            type: 'stripe-dedup-fallback',
            message: 'Stripe webhook dedup using in-memory fallback — reduced TTL window',
          });
        }
      }
    }

    return this.tryFallbackDedup(eventId);
  }

  private tryFallbackDedup(eventId: string): boolean {
    const ts = this.dedupMap.get(eventId);
    if (ts !== undefined) {
      if (Date.now() - ts <= FALLBACK_DEDUP_TTL_MS) {
        return true;
      }
      this.dedupMap.delete(eventId);
    }

    if (this.dedupMap.size >= MAX_FALLBACK_ENTRIES) {
      this.evictExpiredOrOldest();
    }

    this.dedupMap.set(eventId, Date.now());
    return false;
  }

  private evictExpiredOrOldest(): void {
    const now = Date.now();

    let evicted = 0;
    for (const [key, ts] of this.dedupMap) {
      if (now - ts > FALLBACK_DEDUP_TTL_MS) {
        this.dedupMap.delete(key);
        evicted++;
        if (evicted >= 100) break;
      }
    }

    if (evicted === 0) {
      const firstKey = this.dedupMap.keys().next().value;
      if (firstKey) this.dedupMap.delete(firstKey);
    }
  }

  private async unmarkProcessed(eventId: string): Promise<void> {
    if (this.redis) {
      try {
        await this.redis.del(`stripe-webhook:dedup:${eventId}`);
      } catch (err) {
        log.warn(
          { err, eventId },
          'Failed to remove dedup key from Redis — stale entry may prevent retry',
        );
      }
    }
    this.dedupMap.delete(eventId);
  }

  private async updateLastProcessedAt(event: Stripe.Event): Promise<void> {
    if (!this.redis) return;

    const obj = event.data.object as unknown as Record<string, unknown>;
    let orgId: string | undefined;

    if (obj.metadata && typeof obj.metadata === 'object') {
      orgId = (obj.metadata as Record<string, string>).orgId;
    }

    if (!orgId && typeof obj.customer === 'string') {
      try {
        const resolved = await this.resolveOrgFromCustomer(obj.customer);
        if (resolved) {
          orgId = resolved;
        } else {
          log.warn(
            { eventId: event.id, eventType: event.type, customerId: obj.customer },
            'Stripe event has no orgId metadata and customer ID not found in DB — skipping last-processed tracking',
          );
          await this.incrementFallbackCount();
          return;
        }
      } catch (err) {
        log.warn(
          { err: String(err), eventId: event.id, customerId: obj.customer },
          'Failed to resolve org from customer ID — skipping last-processed tracking',
        );
        return;
      }
    }

    if (!orgId) return;

    try {
      await this.redis.set(
        `${LAST_PROCESSED_KEY_PREFIX}${orgId}`,
        Date.now().toString(),
        'EX',
        30 * 24 * 60 * 60,
      );
    } catch (err) {
      log.debug({ err: String(err), orgId }, 'Failed to set last-processed key — best-effort tracking');
    }
  }

  private async incrementFallbackCount(): Promise<void> {
    if (!this.redis) return;
    try {
      const newCount = await this.redis.incr(FALLBACK_COUNT_KEY);
      await this.redis.expire(FALLBACK_COUNT_KEY, 7 * 24 * 60 * 60);

      if (newCount === 5 || newCount === 20 || newCount === 50) {
        log.error(
          { fallbackCount: newCount, window: '7d' },
          'Billing webhook tracking gap — multiple Stripe events could not be matched to organizations',
        );
      }
    } catch (err) {
      log.debug({ err: String(err) }, 'Failed to increment billing fallback count');
    }
  }

  async getFallbackCount(): Promise<number> {
    if (!this.redis) return 0;
    try {
      const count = await this.redis.get(FALLBACK_COUNT_KEY);
      return count ? parseInt(count, 10) : 0;
    } catch {
      return 0;
    }
  }

  async getLastProcessedAt(orgId: string): Promise<{ lastProcessedAt: number | null }> {
    if (!this.redis) return { lastProcessedAt: null };

    try {
      const ts = await this.redis.get(`${LAST_PROCESSED_KEY_PREFIX}${orgId}`);
      return { lastProcessedAt: ts ? parseInt(ts, 10) : null };
    } catch {
      return { lastProcessedAt: null };
    }
  }
}
