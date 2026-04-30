import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { BadRequestException } from '@nestjs/common';
import type Stripe from 'stripe';

const mockConstructEvent = vi.fn();

vi.mock('./billing.service', () => ({
  getStripe: () => ({ webhooks: { constructEvent: mockConstructEvent } }),
  BillingService: vi.fn(),
}));

function mockBillingService() {
  return {
    handleCheckoutCompleted: vi.fn().mockResolvedValue(undefined),
    handleSubscriptionUpdated: vi.fn().mockResolvedValue(undefined),
    handleSubscriptionDeleted: vi.fn().mockResolvedValue(undefined),
    handlePaymentFailed: vi.fn().mockResolvedValue(undefined),
    handlePaymentSucceeded: vi.fn().mockResolvedValue(undefined),
  };
}

function makeEvent(type: string, data: unknown, id?: string): Stripe.Event {
  return {
    id: id ?? `evt_${Date.now()}_${Math.random()}`,
    type,
    data: { object: data },
  } as unknown as Stripe.Event;
}

describe('StripeWebhookService', () => {
  let service: InstanceType<typeof import('./stripe-webhook.service').StripeWebhookService>;
  let billing: ReturnType<typeof mockBillingService>;

  beforeEach(async () => {
    vi.clearAllMocks();
    billing = mockBillingService();
    const mod = await import('./stripe-webhook.service');
    service = new mod.StripeWebhookService(billing as never);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it('dispatches checkout.session.completed to billing', async () => {
    const event = makeEvent('checkout.session.completed', {
      metadata: { orgId: 'org1' }, subscription: 'sub_123', customer: 'cus_123',
    });

    const result = await service.handleEvent(event);

    expect(result.received).toBe(true);
    expect(billing.handleCheckoutCompleted).toHaveBeenCalledOnce();
  });

  it('dispatches customer.subscription.updated to billing', async () => {
    const event = makeEvent('customer.subscription.updated', {
      customer: 'cus_123', items: { data: [{ price: { id: 'price_pro_monthly' } }] },
    });

    await service.handleEvent(event);

    expect(billing.handleSubscriptionUpdated).toHaveBeenCalledOnce();
  });

  it('dispatches customer.subscription.deleted to billing', async () => {
    const event = makeEvent('customer.subscription.deleted', { customer: 'cus_123' });

    await service.handleEvent(event);

    expect(billing.handleSubscriptionDeleted).toHaveBeenCalledOnce();
  });

  it('dispatches invoice.payment_failed to billing', async () => {
    const event = makeEvent('invoice.payment_failed', { customer: 'cus_123', attempt_count: 2 });

    await service.handleEvent(event);

    expect(billing.handlePaymentFailed).toHaveBeenCalledOnce();
  });

  it('dispatches invoice.payment_succeeded to billing', async () => {
    const event = makeEvent('invoice.payment_succeeded', { customer: 'cus_123' });

    await service.handleEvent(event);

    expect(billing.handlePaymentSucceeded).toHaveBeenCalledOnce();
  });

  it('returns received=true for unknown event types without dispatching', async () => {
    const event = makeEvent('some.unknown.event', {});

    const result = await service.handleEvent(event);

    expect(result.received).toBe(true);
    expect(billing.handleCheckoutCompleted).not.toHaveBeenCalled();
  });

  it('deduplicates events by id', async () => {
    const event = makeEvent('checkout.session.completed', {
      metadata: { orgId: 'org1' }, subscription: 'sub_123', customer: 'cus_123',
    }, 'evt_fixed_dedup');

    await service.handleEvent(event);
    await service.handleEvent(event);

    expect(billing.handleCheckoutCompleted).toHaveBeenCalledOnce();
  });

  describe('verifyAndConstruct', () => {
    it('returns event from valid payload and signature', () => {
      vi.stubEnv('STRIPE_WEBHOOK_SECRET', 'whsec_test');
      const expectedEvent = makeEvent('checkout.session.completed', {});
      mockConstructEvent.mockReturnValue(expectedEvent);

      const result = service.verifyAndConstruct(Buffer.from('payload'), 'sig_header');

      expect(result).toBe(expectedEvent);
      expect(mockConstructEvent).toHaveBeenCalledWith(
        Buffer.from('payload'), 'sig_header', 'whsec_test',
      );
    });

    it('throws BadRequestException when STRIPE_WEBHOOK_SECRET is not set', () => {
      vi.stubEnv('STRIPE_WEBHOOK_SECRET', '');

      expect(() => service.verifyAndConstruct(Buffer.from('payload'), 'sig'))
        .toThrow(BadRequestException);
    });

    it('propagates error when signature is invalid', () => {
      vi.stubEnv('STRIPE_WEBHOOK_SECRET', 'whsec_test');
      mockConstructEvent.mockImplementation(() => {
        throw new Error('Signature verification failed');
      });

      expect(() => service.verifyAndConstruct(Buffer.from('payload'), 'bad_sig'))
        .toThrow('Signature verification failed');
    });
  });

  describe('error propagation', () => {
    it('propagates error when BillingService handler throws', async () => {
      billing.handleCheckoutCompleted.mockRejectedValue(new Error('Stripe API down'));
      const event = makeEvent('checkout.session.completed', {
        metadata: { orgId: 'org1' }, subscription: 'sub_123', customer: 'cus_123',
      });

      await expect(service.handleEvent(event)).rejects.toThrow('Stripe API down');
    });

    it('propagates error for payment_failed handler', async () => {
      billing.handlePaymentFailed.mockRejectedValue(new Error('DB write failed'));
      const event = makeEvent('invoice.payment_failed', { customer: 'cus_123' });

      await expect(service.handleEvent(event)).rejects.toThrow('DB write failed');
    });
  });
});
