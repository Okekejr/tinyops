import { Injectable, BadRequestException } from '@nestjs/common';
import Stripe from 'stripe';
import { getStripe } from './billing.service';
import { BillingService } from './billing.service';

const processedEvents = new Set<string>();

@Injectable()
export class StripeWebhookService {
  constructor(private readonly billingService: BillingService) {}

  verifyAndConstruct(payload: Buffer | string, signature: string): Stripe.Event {
    const stripe = getStripe();
    const secret = process.env.STRIPE_WEBHOOK_SECRET;
    if (!secret) throw new BadRequestException('Webhook secret not configured');
    return stripe.webhooks.constructEvent(payload, signature, secret);
  }

  async handleEvent(event: Stripe.Event): Promise<{ received: boolean }> {
    if (processedEvents.has(event.id)) {
      return { received: true };
    }
    processedEvents.add(event.id);

    // Keep set bounded
    if (processedEvents.size > 10_000) {
      const entries = Array.from(processedEvents);
      for (let i = 0; i < 5_000; i++) {
        processedEvents.delete(entries[i]);
      }
    }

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

    return { received: true };
  }
}
