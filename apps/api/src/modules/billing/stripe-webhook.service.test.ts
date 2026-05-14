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
    resolveOrgIdByCustomerId: vi.fn().mockResolvedValue(null),
  };
}

function mockQueue() {
  return { add: vi.fn().mockResolvedValue(undefined) } as never;
}

function makeEvent(type: string, data: unknown, id?: string): Stripe.Event {
  return {
    id: id ?? `evt_${Date.now()}_${Math.random()}`,
    type,
    data: { object: data },
  } as unknown as Stripe.Event;
}

function mockEventEmitter() {
  return { emit: vi.fn() };
}

describe('StripeWebhookService', () => {
  let service: InstanceType<typeof import('./stripe-webhook.service').StripeWebhookService>;
  let billing: ReturnType<typeof mockBillingService>;
  let emitter: ReturnType<typeof mockEventEmitter>;

  beforeEach(async () => {
    vi.clearAllMocks();
    billing = mockBillingService();
    emitter = mockEventEmitter();
    const mod = await import('./stripe-webhook.service');
    service = new mod.StripeWebhookService(billing as never, null, emitter as never, mockQueue());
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

  describe('dedup with Redis', () => {
    it('uses atomic SET NX PX for dedup when Redis is available', async () => {
      const mockRedis = { set: vi.fn().mockResolvedValue('OK'), del: vi.fn().mockResolvedValue(1) };
      const mod = await import('./stripe-webhook.service');
      const redisService = new mod.StripeWebhookService(billing as never, mockRedis as never, emitter as never, mockQueue());

      const event = makeEvent('checkout.session.completed', {
        metadata: { orgId: 'org1' }, subscription: 'sub_123', customer: 'cus_123',
      }, 'evt_redis_test');

      await redisService.handleEvent(event);

      expect(mockRedis.set).toHaveBeenCalledWith(
        'stripe-webhook:dedup:evt_redis_test',
        '1',
        'PX',
        72 * 60 * 60 * 1000,
        'NX',
      );
      expect(billing.handleCheckoutCompleted).toHaveBeenCalledOnce();
    });

    it('treats null SET result as duplicate', async () => {
      const mockRedis = { set: vi.fn().mockResolvedValue(null) };
      const mod = await import('./stripe-webhook.service');
      const redisService = new mod.StripeWebhookService(billing as never, mockRedis as never, emitter as never, mockQueue());

      const event = makeEvent('checkout.session.completed', {
        metadata: { orgId: 'org1' },
      }, 'evt_dup');

      const result = await redisService.handleEvent(event);

      expect(result.received).toBe(true);
      expect(billing.handleCheckoutCompleted).not.toHaveBeenCalled();
    });

    it('falls back to in-memory when Redis throws', async () => {
      const mockRedis = { set: vi.fn().mockRejectedValue(new Error('Redis down')) };
      const mod = await import('./stripe-webhook.service');
      const redisService = new mod.StripeWebhookService(billing as never, mockRedis as never, emitter as never, mockQueue());

      const event = makeEvent('checkout.session.completed', {
        metadata: { orgId: 'org1' },
      });

      const result = await redisService.handleEvent(event);

      expect(result.received).toBe(true);
      expect(billing.handleCheckoutCompleted).toHaveBeenCalledOnce();
    });
  });

  describe('rollback on failure', () => {
    it('unmarks the event in Redis when handler throws', async () => {
      const mockRedis = {
        set: vi.fn().mockResolvedValue('OK'),
        del: vi.fn().mockResolvedValue(1),
      };
      const mod = await import('./stripe-webhook.service');
      const redisService = new mod.StripeWebhookService(billing as never, mockRedis as never, emitter as never, mockQueue());
      billing.handleCheckoutCompleted.mockRejectedValue(new Error('handler failed'));

      const event = makeEvent('checkout.session.completed', {
        metadata: { orgId: 'org1' },
      }, 'evt_rollback');

      await expect(redisService.handleEvent(event)).rejects.toThrow('handler failed');
      expect(mockRedis.del).toHaveBeenCalledWith('stripe-webhook:dedup:evt_rollback');
    });

    it('allows retry after handler failure (in-memory fallback)', async () => {
      billing.handleCheckoutCompleted
        .mockRejectedValueOnce(new Error('transient'))
        .mockResolvedValueOnce(undefined);

      const event = makeEvent('checkout.session.completed', {
        metadata: { orgId: 'org1' },
      }, 'evt_retry');

      await service.handleEvent(event).catch(() => void 0); // intentional: testing retry after failure
      const result = await service.handleEvent(event);

      expect(result.received).toBe(true);
      expect(billing.handleCheckoutCompleted).toHaveBeenCalledTimes(2);
    });
  });

  describe('fallback map bounds', () => {
    it('evicts oldest entry when map reaches capacity', async () => {
      const mod = await import('./stripe-webhook.service');
      const svc = new mod.StripeWebhookService(billing as never, null, emitter as never, mockQueue());

      for (let i = 0; i < 10_001; i++) {
        const event = makeEvent('checkout.session.completed', {
          metadata: { orgId: 'org1' },
        }, `evt_${i}`);
        await svc.handleEvent(event);
      }

      billing.handleCheckoutCompleted.mockClear();
      const retryEvent = makeEvent('checkout.session.completed', {
        metadata: { orgId: 'org1' },
      }, 'evt_0');
      await svc.handleEvent(retryEvent);
      expect(billing.handleCheckoutCompleted).toHaveBeenCalledOnce();
    });
  });

  describe('updateLastProcessedAt', () => {
    it('stores per-org timestamp when Redis available and metadata has orgId', async () => {
      const mockRedis = {
        set: vi.fn().mockResolvedValue('OK'),
        get: vi.fn().mockResolvedValue(null),
      };
      const mod = await import('./stripe-webhook.service');
      const svc = new mod.StripeWebhookService(billing as never, mockRedis as never, emitter as never, mockQueue());

      const event = makeEvent('checkout.session.completed', {
        metadata: { orgId: 'org-123' },
      });
      await svc.handleEvent(event);

      const lastProcessedCall = mockRedis.set.mock.calls.find(
        (c: string[]) => c[0].startsWith('stripe-webhook:last-processed:'),
      );
      expect(lastProcessedCall).toBeDefined();
      expect(lastProcessedCall![0]).toBe('stripe-webhook:last-processed:org-123');
      expect(lastProcessedCall![2]).toBe('EX');
      expect(lastProcessedCall![3]).toBe(30 * 24 * 60 * 60);
    });

    it('resolves org via DB lookup when metadata has no orgId', async () => {
      billing.resolveOrgIdByCustomerId.mockResolvedValue('org-resolved-uuid');
      const mockRedis = {
        set: vi.fn().mockResolvedValue('OK'),
        get: vi.fn().mockResolvedValue(null),
        incr: vi.fn().mockResolvedValue(1),
        expire: vi.fn().mockResolvedValue(1),
      };
      const mod = await import('./stripe-webhook.service');
      const svc = new mod.StripeWebhookService(billing as never, mockRedis as never, emitter as never, mockQueue());

      const event = makeEvent('customer.subscription.updated', {
        customer: 'cus_abc',
        items: { data: [{ price: { id: 'price_1' } }] },
      });
      await svc.handleEvent(event);

      const lastProcessedCall = mockRedis.set.mock.calls.find(
        (c: string[]) => c[0].startsWith('stripe-webhook:last-processed:'),
      );
      expect(lastProcessedCall).toBeDefined();
      expect(lastProcessedCall![0]).toBe('stripe-webhook:last-processed:org-resolved-uuid');
      expect(billing.resolveOrgIdByCustomerId).toHaveBeenCalledWith('cus_abc');
    });

    it('increments fallback count when customer ID not found in DB', async () => {
      billing.resolveOrgIdByCustomerId.mockResolvedValue(null);
      const mockRedis = {
        set: vi.fn().mockResolvedValue('OK'),
        get: vi.fn().mockResolvedValue(null),
        incr: vi.fn().mockResolvedValue(1),
        expire: vi.fn().mockResolvedValue(1),
      };
      const mod = await import('./stripe-webhook.service');
      const svc = new mod.StripeWebhookService(billing as never, mockRedis as never, emitter as never, mockQueue());

      const event = makeEvent('customer.subscription.updated', {
        customer: 'cus_unknown',
        items: { data: [{ price: { id: 'price_1' } }] },
      });
      await svc.handleEvent(event);

      const lastProcessedCall = mockRedis.set.mock.calls.find(
        (c: string[]) => c[0].startsWith('stripe-webhook:last-processed:'),
      );
      expect(lastProcessedCall).toBeUndefined();
      expect(mockRedis.incr).toHaveBeenCalledWith('stripe-webhook:fallback-count');
    });

    it('is a no-op when Redis is null', async () => {
      const event = makeEvent('checkout.session.completed', {
        metadata: { orgId: 'org-1' },
      });
      await service.handleEvent(event);
      // No throw, no Redis interaction
    });
  });

  describe('getLastProcessedAt', () => {
    it('returns stored timestamp when Redis key exists', async () => {
      const now = Date.now();
      const mockRedis = {
        get: vi.fn().mockResolvedValue(now.toString()),
        set: vi.fn().mockResolvedValue('OK'),
      };
      const mod = await import('./stripe-webhook.service');
      const svc = new mod.StripeWebhookService(billing as never, mockRedis as never, emitter as never, mockQueue());

      const result = await svc.getLastProcessedAt('org-1');

      expect(result.lastProcessedAt).toBe(now);
      expect(mockRedis.get).toHaveBeenCalledWith('stripe-webhook:last-processed:org-1');
    });

    it('returns null when Redis key does not exist', async () => {
      const mockRedis = {
        get: vi.fn().mockResolvedValue(null),
        set: vi.fn().mockResolvedValue('OK'),
      };
      const mod = await import('./stripe-webhook.service');
      const svc = new mod.StripeWebhookService(billing as never, mockRedis as never, emitter as never, mockQueue());

      const result = await svc.getLastProcessedAt('org-1');
      expect(result.lastProcessedAt).toBeNull();
    });

    it('returns null when Redis is unavailable', async () => {
      const result = await service.getLastProcessedAt('org-1');
      expect(result.lastProcessedAt).toBeNull();
    });

    it('returns null when Redis value is non-numeric string', async () => {
      const mockRedis = {
        get: vi.fn().mockResolvedValue('not-a-number'),
        set: vi.fn().mockResolvedValue('OK'),
      };
      const mod = await import('./stripe-webhook.service');
      const svc = new mod.StripeWebhookService(billing as never, mockRedis as never, emitter as never, mockQueue());

      const result = await svc.getLastProcessedAt('org-1');
      expect(result.lastProcessedAt).toBeNull();
    });

    it('returns null when Redis value is empty string', async () => {
      const mockRedis = {
        get: vi.fn().mockResolvedValue(''),
        set: vi.fn().mockResolvedValue('OK'),
      };
      const mod = await import('./stripe-webhook.service');
      const svc = new mod.StripeWebhookService(billing as never, mockRedis as never, emitter as never, mockQueue());

      const result = await svc.getLastProcessedAt('org-1');
      expect(result.lastProcessedAt).toBeNull();
    });

    it('returns null when Redis throws', async () => {
      const mockRedis = {
        get: vi.fn().mockRejectedValue(new Error('timeout')),
        set: vi.fn().mockResolvedValue('OK'),
      };
      const mod = await import('./stripe-webhook.service');
      const svc = new mod.StripeWebhookService(billing as never, mockRedis as never, emitter as never, mockQueue());

      const result = await svc.getLastProcessedAt('org-1');
      expect(result.lastProcessedAt).toBeNull();
    });
  });

  describe('getFallbackCount — NaN validation', () => {
    it('returns 0 when Redis value is null', async () => {
      const mockRedis = {
        get: vi.fn().mockResolvedValue(null),
        set: vi.fn().mockResolvedValue('OK'),
      };
      const mod = await import('./stripe-webhook.service');
      const svc = new mod.StripeWebhookService(billing as never, mockRedis as never, emitter as never, mockQueue());

      expect(await svc.getFallbackCount()).toBe(0);
    });

    it('returns 0 when Redis value is empty string', async () => {
      const mockRedis = {
        get: vi.fn().mockResolvedValue(''),
        set: vi.fn().mockResolvedValue('OK'),
      };
      const mod = await import('./stripe-webhook.service');
      const svc = new mod.StripeWebhookService(billing as never, mockRedis as never, emitter as never, mockQueue());

      expect(await svc.getFallbackCount()).toBe(0);
    });

    it('returns correct number when Redis value is valid', async () => {
      const mockRedis = {
        get: vi.fn().mockResolvedValue('5'),
        set: vi.fn().mockResolvedValue('OK'),
      };
      const mod = await import('./stripe-webhook.service');
      const svc = new mod.StripeWebhookService(billing as never, mockRedis as never, emitter as never, mockQueue());

      expect(await svc.getFallbackCount()).toBe(5);
    });

    it('returns 0 when Redis value is non-numeric string', async () => {
      const mockRedis = {
        get: vi.fn().mockResolvedValue('error'),
        set: vi.fn().mockResolvedValue('OK'),
      };
      const mod = await import('./stripe-webhook.service');
      const svc = new mod.StripeWebhookService(billing as never, mockRedis as never, emitter as never, mockQueue());

      expect(await svc.getFallbackCount()).toBe(0);
    });

    it('returns 0 when Redis is null (not configured)', async () => {
      expect(await service.getFallbackCount()).toBe(0);
    });

    it('returns 0 when Redis throws', async () => {
      const mockRedis = {
        get: vi.fn().mockRejectedValue(new Error('connection lost')),
        set: vi.fn().mockResolvedValue('OK'),
      };
      const mod = await import('./stripe-webhook.service');
      const svc = new mod.StripeWebhookService(billing as never, mockRedis as never, emitter as never, mockQueue());

      expect(await svc.getFallbackCount()).toBe(0);
    });
  });
});
