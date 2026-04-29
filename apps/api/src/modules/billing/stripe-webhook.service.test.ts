import { describe, it, expect, vi, beforeEach } from 'vitest';
import { StripeWebhookService } from './stripe-webhook.service';
import { BillingService } from './billing.service';
import type Stripe from 'stripe';

function mockBillingService(): BillingService {
  return {
    handleCheckoutCompleted: vi.fn().mockResolvedValue(undefined),
    handleSubscriptionUpdated: vi.fn().mockResolvedValue(undefined),
    handleSubscriptionDeleted: vi.fn().mockResolvedValue(undefined),
    handlePaymentFailed: vi.fn().mockResolvedValue(undefined),
    handlePaymentSucceeded: vi.fn().mockResolvedValue(undefined),
  } as unknown as BillingService;
}

function makeEvent(type: string, data: unknown, id?: string): Stripe.Event {
  return {
    id: id ?? `evt_${Date.now()}_${Math.random()}`,
    type,
    data: { object: data },
  } as unknown as Stripe.Event;
}

describe('StripeWebhookService', () => {
  let service: StripeWebhookService;
  let billing: BillingService;

  beforeEach(() => {
    billing = mockBillingService();
    service = new StripeWebhookService(billing);
  });

  it('handles checkout.session.completed', async () => {
    const event = makeEvent('checkout.session.completed', {
      metadata: { orgId: 'org1' },
      subscription: 'sub_123',
      customer: 'cus_123',
    });

    const result = await service.handleEvent(event);
    expect(result.received).toBe(true);
    expect(billing.handleCheckoutCompleted).toHaveBeenCalledOnce();
  });

  it('handles customer.subscription.updated', async () => {
    const event = makeEvent('customer.subscription.updated', {
      customer: 'cus_123',
      items: { data: [{ price: { id: 'price_pro_monthly' } }] },
    });

    await service.handleEvent(event);
    expect(billing.handleSubscriptionUpdated).toHaveBeenCalledOnce();
  });

  it('handles customer.subscription.deleted', async () => {
    const event = makeEvent('customer.subscription.deleted', {
      customer: 'cus_123',
    });

    await service.handleEvent(event);
    expect(billing.handleSubscriptionDeleted).toHaveBeenCalledOnce();
  });

  it('handles invoice.payment_failed', async () => {
    const event = makeEvent('invoice.payment_failed', {
      customer: 'cus_123',
      attempt_count: 2,
    });

    await service.handleEvent(event);
    expect(billing.handlePaymentFailed).toHaveBeenCalledOnce();
  });

  it('handles invoice.payment_succeeded', async () => {
    const event = makeEvent('invoice.payment_succeeded', {
      customer: 'cus_123',
    });

    await service.handleEvent(event);
    expect(billing.handlePaymentSucceeded).toHaveBeenCalledOnce();
  });

  it('ignores unknown event types', async () => {
    const event = makeEvent('some.unknown.event', {});

    const result = await service.handleEvent(event);
    expect(result.received).toBe(true);
    expect(billing.handleCheckoutCompleted).not.toHaveBeenCalled();
  });

  it('deduplicates events by id', async () => {
    const event = makeEvent('checkout.session.completed', {
      metadata: { orgId: 'org1' },
      subscription: 'sub_123',
      customer: 'cus_123',
    }, 'evt_fixed_id');

    await service.handleEvent(event);
    await service.handleEvent(event);

    expect(billing.handleCheckoutCompleted).toHaveBeenCalledOnce();
  });
});
