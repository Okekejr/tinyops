import { Injectable, Inject, BadRequestException } from '@nestjs/common';
import type IORedis from 'ioredis';
import Stripe from 'stripe';
import { getStripe } from './billing.service';
import { BillingService } from './billing.service';
import { logger as rootLogger } from '../../common/logger';

const log = rootLogger.child({ service: 'StripeWebhookService' });

// 72 hours — matches Stripe's live-mode retry window
const DEDUP_TTL_MS = 72 * 60 * 60 * 1000;
const FALLBACK_DEDUP_TTL_MS = 60 * 60 * 1000;
const MAX_FALLBACK_ENTRIES = 10_000;

@Injectable()
export class StripeWebhookService {
  private readonly dedupMap = new Map<string, number>();

  constructor(
    private readonly billingService: BillingService,
    @Inject('REDIS') private readonly redis: IORedis | null,
  ) {}

  verifyAndConstruct(payload: Buffer | string, signature: string): Stripe.Event {
    const stripe = getStripe();
    const secret = process.env.STRIPE_WEBHOOK_SECRET;
    if (!secret) throw new BadRequestException('Webhook secret not configured');
    return stripe.webhooks.constructEvent(payload, signature, secret);
  }

  async handleEvent(event: Stripe.Event): Promise<{ received: boolean }> {
    const isDuplicate = await this.tryMarkProcessed(event.id);
    if (isDuplicate) {
      return { received: true };
    }

    try {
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
    } catch (error) {
      await this.unmarkProcessed(event.id);
      throw error;
    }

    await this.updateLastProcessedAt(event);

    return { received: true };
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
        return result === null;
      } catch (err) {
        log.warn({ err: String(err), eventId }, 'Redis dedup failed, using in-memory fallback');
      }
    }

    const ts = this.dedupMap.get(eventId);
    if (ts !== undefined && Date.now() - ts <= FALLBACK_DEDUP_TTL_MS) {
      return true;
    }

    if (this.dedupMap.size >= MAX_FALLBACK_ENTRIES) {
      const firstKey = this.dedupMap.keys().next().value;
      if (firstKey) this.dedupMap.delete(firstKey);
    }
    this.dedupMap.set(eventId, Date.now());
    return false;
  }

  private async unmarkProcessed(eventId: string): Promise<void> {
    if (this.redis) {
      try {
        await this.redis.del(`stripe-webhook:dedup:${eventId}`);
      } catch {
        // Best-effort
      }
    }
    this.dedupMap.delete(eventId);
  }

  private async updateLastProcessedAt(event: Stripe.Event): Promise<void> {
    if (!this.redis) return;

    let orgId: string | undefined;
    const obj = event.data.object as unknown as Record<string, unknown>;
    if (obj.metadata && typeof obj.metadata === 'object') {
      orgId = (obj.metadata as Record<string, string>).orgId;
    }
    if (!orgId && typeof obj.customer === 'string') {
      orgId = obj.customer as string;
    }
    if (!orgId) return;

    try {
      await this.redis.set(
        `stripe-webhook:last-processed:${orgId}`,
        Date.now().toString(),
        'EX',
        30 * 24 * 60 * 60,
      );
    } catch {
      // Best-effort
    }
  }

  async getLastProcessedAt(orgId: string): Promise<{ lastProcessedAt: number | null }> {
    if (!this.redis) return { lastProcessedAt: null };

    try {
      const ts = await this.redis.get(`stripe-webhook:last-processed:${orgId}`);
      return { lastProcessedAt: ts ? parseInt(ts, 10) : null };
    } catch {
      return { lastProcessedAt: null };
    }
  }
}
