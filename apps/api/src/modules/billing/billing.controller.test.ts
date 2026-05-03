import { describe, it, expect, vi, beforeEach } from 'vitest';
import 'reflect-metadata';
import { GUARDS_METADATA } from '@nestjs/common/constants';

vi.mock('../../common/validate', () => ({
  validate: vi.fn((_schema: unknown, data: Record<string, unknown>) => {
    if (!data?.priceId) throw new Error('priceId is required');
    return data;
  }),
}));

vi.mock('@tinyops/shared', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return { ...actual, billingCheckoutSchema: {} };
});

import { BillingController } from './billing.controller';
import { JwtGuard } from '../auth/guards/jwt.guard';
import { OrgGuard } from '../auth/guards/org.guard';
import { RoleFreshnessGuard } from '../auth/guards/role-freshness.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import type { AuthenticatedRequest } from '../auth/guards/jwt.guard';

const mockBillingService = {
  createCheckoutSession: vi.fn().mockResolvedValue({ url: 'https://checkout.stripe.com/xyz' }),
  createPortalSession: vi.fn().mockResolvedValue({ url: 'https://billing.stripe.com/portal' }),
  getUsage: vi.fn().mockResolvedValue({ rules: 5 }),
  getBillingStatus: vi.fn().mockResolvedValue({ plan: 'pro' }),
  markDowngradeNotified: vi.fn().mockResolvedValue({ ok: true }),
};

const mockWebhookService = {
  verifyAndConstruct: vi.fn().mockReturnValue({ type: 'checkout.session.completed' }),
  handleEvent: vi.fn().mockResolvedValue({ received: true }),
};

function makeReq(overrides: Partial<AuthenticatedRequest['user']> = {}): AuthenticatedRequest {
  return {
    user: { userId: 'user-1', orgId: 'org-1', orgRole: 'admin', ...overrides },
  } as AuthenticatedRequest;
}

describe('BillingController', () => {
  let controller: BillingController;

  beforeEach(() => {
    vi.clearAllMocks();
    controller = new BillingController(mockBillingService as never, mockWebhookService as never);
  });

  describe('POST /api/billing/webhooks/stripe', () => {
    it('throws VALIDATION_FAILED when stripe-signature header is missing', async () => {
      const req = { rawBody: Buffer.from('body') } as never;
      await expect(controller.handleWebhook(req, '')).rejects.toThrow('Missing stripe-signature');
    });

    it('throws VALIDATION_FAILED when raw body is missing', async () => {
      const req = { rawBody: undefined } as never;
      await expect(controller.handleWebhook(req, 'sig_test')).rejects.toThrow('Missing raw body');
    });

    it('calls webhookService.verifyAndConstruct with raw body and signature', async () => {
      const rawBody = Buffer.from('{"type":"test"}');
      const req = { rawBody } as never;
      await controller.handleWebhook(req, 'sig_test');
      expect(mockWebhookService.verifyAndConstruct).toHaveBeenCalledWith(rawBody, 'sig_test');
    });

    it('propagates error when verifyAndConstruct throws (invalid Stripe signature)', async () => {
      mockWebhookService.verifyAndConstruct.mockImplementation(() => {
        throw new Error('Invalid signature');
      });
      const req = { rawBody: Buffer.from('body') } as never;
      await expect(controller.handleWebhook(req, 'bad_sig')).rejects.toThrow('Invalid signature');
    });

    it('calls webhookService.handleEvent with the constructed event', async () => {
      const event = { type: 'invoice.paid' };
      mockWebhookService.verifyAndConstruct.mockReturnValue(event);
      const req = { rawBody: Buffer.from('body') } as never;
      await controller.handleWebhook(req, 'sig_test');
      expect(mockWebhookService.handleEvent).toHaveBeenCalledWith(event);
    });

    it('returns the result from handleEvent', async () => {
      mockWebhookService.handleEvent.mockResolvedValue({ received: true });
      const req = { rawBody: Buffer.from('body') } as never;
      const result = await controller.handleWebhook(req, 'sig_test');
      expect(result).toEqual({ received: true });
    });
  });

  describe('POST /api/billing/checkout', () => {
    it('throws VALIDATION_FAILED when priceId is missing', async () => {
      await expect(controller.createCheckout(makeReq(), {})).rejects.toThrow();
    });

    it('calls billingService.createCheckoutSession with orgId and priceId', async () => {
      await controller.createCheckout(makeReq(), { priceId: 'price_abc' });
      expect(mockBillingService.createCheckoutSession).toHaveBeenCalledWith('org-1', 'price_abc');
    });

    it('returns checkout session URL', async () => {
      const result = await controller.createCheckout(makeReq(), { priceId: 'price_abc' });
      expect(result).toEqual({ url: 'https://checkout.stripe.com/xyz' });
    });
  });

  describe('POST /api/billing/portal', () => {
    it('calls billingService.createPortalSession with orgId', async () => {
      await controller.createPortal(makeReq());
      expect(mockBillingService.createPortalSession).toHaveBeenCalledWith('org-1');
    });
  });

  describe('GET /api/billing/usage', () => {
    it('calls billingService.getUsage with orgId', async () => {
      await controller.getUsage(makeReq());
      expect(mockBillingService.getUsage).toHaveBeenCalledWith('org-1');
    });
  });

  describe('GET /api/billing/status', () => {
    it('calls billingService.getBillingStatus with orgId and userId', async () => {
      await controller.getStatus(makeReq());
      expect(mockBillingService.getBillingStatus).toHaveBeenCalledWith('org-1', 'user-1');
    });
  });

  describe('POST /api/billing/downgrade-notified', () => {
    it('calls billingService.markDowngradeNotified with orgId', async () => {
      await controller.markDowngradeNotified(makeReq());
      expect(mockBillingService.markDowngradeNotified).toHaveBeenCalledWith('org-1');
    });
  });

  describe('guard enforcement', () => {
    function getGuards(method: Function) {
      return Reflect.getMetadata(GUARDS_METADATA, method) ?? [];
    }

    function getRoles(method: Function) {
      return Reflect.getMetadata('roles', method) ?? [];
    }

    it('checkout endpoint requires JwtGuard, RoleFreshnessGuard, OrgGuard, RolesGuard', () => {
      const guards = getGuards(BillingController.prototype.createCheckout);
      expect(guards).toEqual([JwtGuard, RoleFreshnessGuard, OrgGuard, RolesGuard]);
    });

    it('portal endpoint requires JwtGuard, RoleFreshnessGuard, OrgGuard, RolesGuard', () => {
      const guards = getGuards(BillingController.prototype.createPortal);
      expect(guards).toEqual([JwtGuard, RoleFreshnessGuard, OrgGuard, RolesGuard]);
    });

    it('downgrade-notified endpoint requires JwtGuard, RoleFreshnessGuard, OrgGuard, RolesGuard', () => {
      const guards = getGuards(BillingController.prototype.markDowngradeNotified);
      expect(guards).toEqual([JwtGuard, RoleFreshnessGuard, OrgGuard, RolesGuard]);
    });

    it('usage endpoint requires JwtGuard, OrgGuard (no RoleFreshnessGuard)', () => {
      const guards = getGuards(BillingController.prototype.getUsage);
      expect(guards).toEqual([JwtGuard, OrgGuard]);
    });

    it('status endpoint requires JwtGuard, OrgGuard (no RoleFreshnessGuard)', () => {
      const guards = getGuards(BillingController.prototype.getStatus);
      expect(guards).toEqual([JwtGuard, OrgGuard]);
    });

    it('webhook endpoint has no auth guards (public endpoint)', () => {
      const guards = getGuards(BillingController.prototype.handleWebhook);
      expect(guards).toEqual([]);
    });

    it('checkout, portal, and downgrade-notified endpoints require owner or admin role', () => {
      expect(getRoles(BillingController.prototype.createCheckout)).toEqual(['owner', 'admin']);
      expect(getRoles(BillingController.prototype.createPortal)).toEqual(['owner', 'admin']);
      expect(getRoles(BillingController.prototype.markDowngradeNotified)).toEqual(['owner', 'admin']);
    });
  });
});
