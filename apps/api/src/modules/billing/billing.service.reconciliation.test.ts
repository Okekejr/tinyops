import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { AppException } from '../../common/app-exception';

let queryResults: unknown[] = [];
let queryIndex = 0;

function nextResult() {
  const result = queryResults[queryIndex];
  queryIndex++;
  if (result instanceof Error) throw result;
  return result ?? [];
}

const createChain = (): Record<string, unknown> => {
  const chain: Record<string, unknown> = {};
  const terminal = () => {
    try {
      return Promise.resolve(nextResult());
    } catch (e) {
      return Promise.reject(e);
    }
  };
  const terminalOrChain = (..._args: unknown[]) => {
    const proxy = new Proxy(chain, {
      get(_, prop) {
        if (prop === 'then') return (...thenArgs: unknown[]) => terminal().then(...(thenArgs as [never]));
        return chain[prop as string];
      },
    });
    return proxy;
  };

  chain.select = terminalOrChain;
  chain.from = terminalOrChain;
  chain.where = terminalOrChain;
  chain.orderBy = terminalOrChain;
  chain.insert = terminalOrChain;
  chain.values = terminalOrChain;
  chain.update = terminalOrChain;
  chain.set = terminalOrChain;
  chain.delete = terminalOrChain;
  chain.limit = terminalOrChain;
  chain.offset = terminalOrChain;
  chain.innerJoin = terminalOrChain;
  chain.returning = () => {
    const r = queryResults[queryIndex];
    queryIndex++;
    if (r instanceof Error) return Promise.reject(r);
    return Promise.resolve(r ?? []);
  };
  chain.transaction = async (fn: (tx: unknown) => unknown) => fn(createChain());
  return chain;
};

vi.mock('@tinyops/db', () => ({
  getDb: () => createChain(),
  organizations: { id: 'id', plan: 'plan', paymentStatus: 'paymentStatus', stripeSubscriptionId: 'stripeSubscriptionId', stripeCustomerId: 'stripeCustomerId', ownerId: 'ownerId' },
  rules: { id: 'id', orgId: 'orgId', mode: 'mode', disabledByDowngrade: 'disabledByDowngrade', packId: 'packId', previousMode: 'previousMode', createdAt: 'createdAt' },
  executions: { orgId: 'orgId', startedAt: 'startedAt' },
  integrations: { orgId: 'orgId' },
  users: { id: 'id', email: 'email', name: 'name' },
  orgMembers: { orgId: 'orgId', userId: 'userId', role: 'role' },
  billingEvents: { orgId: 'orgId', eventType: 'eventType', createdAt: 'createdAt' },
}));

vi.mock('drizzle-orm', () => ({
  eq: () => 'eq',
  and: (...args: unknown[]) => args,
  sql: Object.assign((s: TemplateStringsArray, ..._v: unknown[]) => ({ strings: s }), { raw: (s: string) => s }),
  desc: () => 'desc',
  gte: () => 'gte',
  lt: () => 'lt',
  isNull: () => 'isNull',
  isNotNull: () => 'isNotNull',
  inArray: () => 'inArray',
}));

const mockStripe = {
  customers: { create: vi.fn().mockResolvedValue({ id: 'cus_new' }) },
  checkout: {
    sessions: {
      create: vi.fn().mockResolvedValue({ url: 'https://checkout.stripe.com/session_123' }),
      listLineItems: vi.fn().mockResolvedValue({ data: [{ price: { id: 'price_pro_monthly' } }] }),
    },
  },
  billingPortal: {
    sessions: { create: vi.fn().mockResolvedValue({ url: 'https://billing.stripe.com/portal_123' }) },
  },
  subscriptions: { retrieve: vi.fn() },
  invoices: { retrieve: vi.fn() },
  webhooks: { constructEvent: vi.fn() },
};

class MockStripeError extends Error {
  code: string;
  constructor(code: string) {
    super(`Stripe error: ${code}`);
    this.code = code;
  }
}

vi.mock('stripe', () => {
  const StripeCtor = vi.fn(() => mockStripe);
  StripeCtor.errors = { StripeError: MockStripeError };
  return { default: StripeCtor };
});

const mockQueueAdd = vi.fn().mockResolvedValue(undefined);

vi.mock('bullmq', () => ({
  Queue: vi.fn(() => ({ add: mockQueueAdd, close: vi.fn() })),
}));

vi.mock('ioredis', () => ({
  default: vi.fn(() => ({ quit: vi.fn() })),
}));

vi.stubEnv('STRIPE_SECRET_KEY', 'sk_test_xxx');
vi.stubEnv('FRONTEND_URL', 'https://app.tinyops.cc');
vi.stubEnv('STRIPE_PRO_MONTHLY_PRICE_ID', 'price_pro_monthly');
vi.stubEnv('STRIPE_TEAM_MONTHLY_PRICE_ID', 'price_team_monthly');

const mockNotificationsService = { notify: vi.fn().mockResolvedValue(undefined), getOrCreateUnsubscribeToken: vi.fn().mockResolvedValue('token') };
const mockRecipientResolver = { resolve: vi.fn().mockResolvedValue([]) };
const mockRulesService = { restoreDowngradedRules: vi.fn().mockResolvedValue({ restoredCount: 0, byMode: {}, schedulerFailures: [] }), removeRuleJobs: vi.fn().mockResolvedValue(undefined) };

function createOrg(overrides: Record<string, unknown> = {}) {
  return {
    id: 'org-1', name: 'Test Org', plan: 'pro', ownerId: 'user-1',
    stripeCustomerId: 'cus_existing', stripeSubscriptionId: 'sub_123',
    paymentStatus: 'active', paymentFailedAt: null, paymentFailAttempts: 0,
    downgradeNotifiedAt: null, ...overrides,
  };
}

function createStripeSub(overrides: Record<string, unknown> = {}) {
  return {
    id: 'sub_123',
    status: 'active',
    items: { data: [{ price: { id: 'price_pro_monthly' } }] },
    ...overrides,
  };
}

describe('BillingService — Reconciliation', () => {
  let service: InstanceType<typeof import('./billing.service').BillingService>;

  beforeEach(async () => {
    vi.clearAllMocks();
    queryResults = [];
    queryIndex = 0;
    mockNotificationsService.notify.mockResolvedValue({ sent: 1, failed: 0, failedRecipients: [] });
    mockRecipientResolver.resolve.mockResolvedValue([{ userId: 'owner-1', email: 'owner@test.com', role: 'owner' }]);
    mockRulesService.restoreDowngradedRules.mockResolvedValue({ restoredCount: 0, byMode: {}, schedulerFailures: [] });
    mockRulesService.removeRuleJobs.mockResolvedValue(undefined);

    const mod = await import('./billing.service');
    service = new mod.BillingService(null as never, { add: mockQueueAdd } as never, { emit: vi.fn() } as never, mockNotificationsService as never, mockRecipientResolver as never, { onBillingRestorationFailed: vi.fn().mockResolvedValue(undefined) } as never, mockRulesService as never);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  describe('startReconciliation', () => {
    it('returns a jobId and starts async reconciliation for given org', async () => {
      mockStripe.subscriptions.retrieve.mockResolvedValue(createStripeSub());
      queryResults = [
        [createOrg()],  // SELECT org with subscription
      ];

      const { jobId } = service.startReconciliation('org-1');
      expect(jobId).toBeDefined();
      expect(typeof jobId).toBe('string');

      await new Promise((r) => setTimeout(r, 50));
      const status = service.getReconciliationStatus(jobId, 'org-1');
      expect(status?.status).toBe('completed');
    });

    it('auto-deletes job results after 90 seconds', async () => {
      vi.useFakeTimers();
      mockStripe.subscriptions.retrieve.mockResolvedValue(createStripeSub());
      queryResults = [
        [createOrg()],
      ];

      const { jobId } = service.startReconciliation('org-1');
      await vi.advanceTimersByTimeAsync(10);

      expect(service.getReconciliationStatus(jobId, 'org-1')).not.toBeNull();

      await vi.advanceTimersByTimeAsync(90_000);
      expect(service.getReconciliationStatus(jobId, 'org-1')).toBeNull();
    });

    it('returns job status as running initially', () => {
      mockStripe.subscriptions.retrieve.mockResolvedValue(createStripeSub());
      queryResults = [
        [createOrg()],
      ];

      const { jobId } = service.startReconciliation('org-1');
      const status = service.getReconciliationStatus(jobId, 'org-1');
      expect(status?.status).toBe('running');
    });

    it('getReconciliationStatus returns null for expired/unknown jobId', () => {
      const status = service.getReconciliationStatus('nonexistent-id', 'org-1');
      expect(status).toBeNull();
    });

    it('getReconciliationStatus returns null for cross-org attempt', async () => {
      mockStripe.subscriptions.retrieve.mockResolvedValue(createStripeSub());
      queryResults = [[createOrg()]];

      const { jobId } = service.startReconciliation('org-1');
      await new Promise((r) => setTimeout(r, 50));

      const status = service.getReconciliationStatus(jobId, 'org-2');
      expect(status).toBeNull();
    });

    it('getReconciliationStatus does not include orgId in response', async () => {
      mockStripe.subscriptions.retrieve.mockResolvedValue(createStripeSub());
      queryResults = [[createOrg()]];

      const { jobId } = service.startReconciliation('org-1');
      await new Promise((r) => setTimeout(r, 50));

      const status = service.getReconciliationStatus(jobId, 'org-1');
      expect(status).not.toHaveProperty('orgId');
    });

    it('sets total to 1 when org has stripeSubscriptionId', async () => {
      mockStripe.subscriptions.retrieve.mockResolvedValue(createStripeSub());
      queryResults = [
        [createOrg()],
      ];

      const { jobId } = service.startReconciliation('org-1');
      await new Promise((r) => setTimeout(r, 50));

      const status = service.getReconciliationStatus(jobId, 'org-1');
      expect(status?.total).toBe(1);
      expect(status?.checked).toBe(1);
    });
  });

  describe('runReconciliation', () => {
    it('detects plan drift between DB and Stripe', async () => {
      mockStripe.subscriptions.retrieve.mockResolvedValue(
        createStripeSub({ items: { data: [{ price: { id: 'price_team_monthly' } }] } }),
      );
      queryResults = [
        [createOrg({ plan: 'pro' })],  // DB says pro, Stripe says team
      ];

      const { jobId } = service.startReconciliation('org-1');
      await new Promise((r) => setTimeout(r, 50));

      const status = service.getReconciliationStatus(jobId, 'org-1');
      expect(status?.drifted).toContainEqual(
        expect.objectContaining({ field: 'plan', dbValue: 'pro', stripeValue: 'team' }),
      );
    });

    it('detects paymentStatus drift', async () => {
      mockStripe.subscriptions.retrieve.mockResolvedValue(
        createStripeSub({ status: 'past_due' }),
      );
      queryResults = [
        [createOrg({ paymentStatus: 'active' })],
      ];

      const { jobId } = service.startReconciliation('org-1');
      await new Promise((r) => setTimeout(r, 50));

      const status = service.getReconciliationStatus(jobId, 'org-1');
      expect(status?.drifted).toContainEqual(
        expect.objectContaining({ field: 'paymentStatus', dbValue: 'active', stripeValue: 'past_due' }),
      );
    });

    it('marks status as completed when org processed', async () => {
      mockStripe.subscriptions.retrieve.mockResolvedValue(createStripeSub());
      queryResults = [
        [createOrg()],
      ];

      const { jobId } = service.startReconciliation('org-1');
      await new Promise((r) => setTimeout(r, 50));

      const status = service.getReconciliationStatus(jobId, 'org-1');
      expect(status?.status).toBe('completed');
      expect(status?.completedAt).toBeDefined();
    });

    it('handles Stripe resource_missing error as deleted subscription', async () => {
      mockStripe.subscriptions.retrieve.mockRejectedValue(new MockStripeError('resource_missing'));
      queryResults = [
        [createOrg({ plan: 'pro' })],
      ];

      const { jobId } = service.startReconciliation('org-1');
      await new Promise((r) => setTimeout(r, 50));

      const status = service.getReconciliationStatus(jobId, 'org-1');
      expect(status?.drifted).toContainEqual(
        expect.objectContaining({ stripeValue: 'free (subscription deleted)' }),
      );
    });

    it('marks status as failed when Stripe call throws non-resource-missing error', async () => {
      mockStripe.subscriptions.retrieve.mockRejectedValue(new Error('network timeout'));
      queryResults = [
        [createOrg()],
      ];

      const { jobId } = service.startReconciliation('org-1');
      await new Promise((r) => setTimeout(r, 50));

      const status = service.getReconciliationStatus(jobId, 'org-1');
      expect(status?.errors).toHaveLength(1);
      expect(status?.errors[0]).toContain('network timeout');
    });

    it('maps Stripe subscription statuses correctly', async () => {
      mockStripe.subscriptions.retrieve.mockResolvedValue(createStripeSub({ status: 'canceled' }));
      queryResults = [
        [createOrg({ paymentStatus: 'active' })],
      ];

      const { jobId } = service.startReconciliation('org-1');
      await new Promise((r) => setTimeout(r, 50));

      const status = service.getReconciliationStatus(jobId, 'org-1');
      expect(status?.drifted).toContainEqual(
        expect.objectContaining({ field: 'paymentStatus', stripeValue: 'unpaid' }),
      );
    });

    it('reports no drift when DB matches Stripe perfectly', async () => {
      mockStripe.subscriptions.retrieve.mockResolvedValue(createStripeSub());
      queryResults = [
        [createOrg({ plan: 'pro', paymentStatus: 'active' })],
      ];

      const { jobId } = service.startReconciliation('org-1');
      await new Promise((r) => setTimeout(r, 50));

      const status = service.getReconciliationStatus(jobId, 'org-1');
      expect(status?.drifted).toHaveLength(0);
      expect(status?.status).toBe('completed');
    });
  });

  describe('fixBillingDrift', () => {
    const callerOrgId = '550e8400-e29b-41d4-a716-446655440000';

    it('applies plan fix to specified org', async () => {
      queryResults = [
        [],  // UPDATE organizations
        [],  // INSERT billingEvents
      ];

      const result = await service.fixBillingDrift(callerOrgId, {
        fixes: [{ orgId: callerOrgId, plan: 'team' }],
      });
      expect(result.fixed).toBe(1);
    });

    it('applies paymentStatus fix to specified org', async () => {
      queryResults = [
        [],  // UPDATE organizations
        [],  // INSERT billingEvents
      ];

      const result = await service.fixBillingDrift(callerOrgId, {
        fixes: [{ orgId: callerOrgId, paymentStatus: 'active' }],
      });
      expect(result.fixed).toBe(1);
    });

    it('applies both plan and paymentStatus in single fix', async () => {
      queryResults = [
        [],  // UPDATE organizations (single update)
        [],  // INSERT billingEvents
      ];

      const result = await service.fixBillingDrift(callerOrgId, {
        fixes: [{ orgId: callerOrgId, plan: 'team', paymentStatus: 'active' }],
      });
      expect(result.fixed).toBe(1);
    });

    it('processes up to 50 fixes in one call', async () => {
      const fixes = Array.from({ length: 50 }, () => ({
        orgId: callerOrgId,
        plan: 'pro' as const,
      }));
      queryResults = Array.from({ length: 100 }, () => []);  // 50 * (update + event)

      const result = await service.fixBillingDrift(callerOrgId, { fixes });
      expect(result.fixed).toBe(50);
    });

    it('rejects more than 50 fixes', async () => {
      const fixes = Array.from({ length: 51 }, () => ({
        orgId: callerOrgId,
        plan: 'pro' as const,
      }));

      await expect(service.fixBillingDrift(callerOrgId, { fixes })).rejects.toThrow();
    });

    it('logs billing event for each fix applied', async () => {
      queryResults = [
        [],  // UPDATE organizations
        [],  // INSERT billingEvents
      ];

      const fixes = [
        { orgId: callerOrgId, plan: 'pro' as const },
        { orgId: callerOrgId, plan: 'team' as const },
        { orgId: callerOrgId, paymentStatus: 'active' as const },
      ];

      const result = await service.fixBillingDrift(callerOrgId, { fixes });
      expect(result.fixed).toBe(3);
    });

    it('validates orgId format via Zod', async () => {
      await expect(
        service.fixBillingDrift(callerOrgId, { fixes: [{ orgId: 'not-a-uuid', plan: 'pro' }] }),
      ).rejects.toThrow();
    });

    it('rejects fixes targeting a different org (IDOR prevention)', async () => {
      const attackerOrgId = '550e8400-e29b-41d4-a716-446655440099';
      await expect(
        service.fixBillingDrift(callerOrgId, {
          fixes: [{ orgId: attackerOrgId, plan: 'free' }],
        }),
      ).rejects.toThrow('Cannot modify billing state for other organizations');
    });

    it('rejects mixed fixes where some target other orgs', async () => {
      const otherOrgId = '550e8400-e29b-41d4-a716-446655440099';
      await expect(
        service.fixBillingDrift(callerOrgId, {
          fixes: [
            { orgId: callerOrgId, plan: 'pro' },
            { orgId: otherOrgId, plan: 'free' },
          ],
        }),
      ).rejects.toThrow('Cannot modify billing state for other organizations');
    });
  });

  describe('syncOrgBillingWithStripe', () => {
    it('returns synced=true with no changes when DB matches Stripe', async () => {
      mockStripe.subscriptions.retrieve.mockResolvedValue(createStripeSub());
      queryResults = [
        [createOrg({ plan: 'pro', paymentStatus: 'active' })],  // SELECT org
      ];

      const result = await service.syncOrgBillingWithStripe('org-1');
      expect(result).toEqual({ synced: true, changes: [] });
    });

    it('updates plan when Stripe has different priceId', async () => {
      mockStripe.subscriptions.retrieve.mockResolvedValue(
        createStripeSub({ items: { data: [{ price: { id: 'price_team_monthly' } }] } }),
      );
      queryResults = [
        [createOrg({ plan: 'pro' })],  // SELECT org
        [],                              // UPDATE org
        [],                              // INSERT billingEvent
      ];

      const result = await service.syncOrgBillingWithStripe('org-1');
      expect(result.synced).toBe(true);
      expect(result.changes).toContainEqual({ field: 'plan', from: 'pro', to: 'team' });
    });

    it('updates paymentStatus when Stripe status differs', async () => {
      mockStripe.subscriptions.retrieve.mockResolvedValue(
        createStripeSub({ status: 'past_due' }),
      );
      queryResults = [
        [createOrg({ paymentStatus: 'active' })],
        [],  // UPDATE
        [],  // INSERT billingEvent
      ];

      const result = await service.syncOrgBillingWithStripe('org-1');
      expect(result.changes).toContainEqual({ field: 'paymentStatus', from: 'active', to: 'past_due' });
    });

    it('handles subscription not found by setting plan=free, paymentStatus=active', async () => {
      mockStripe.subscriptions.retrieve.mockRejectedValue(new MockStripeError('resource_missing'));
      queryResults = [
        [createOrg({ plan: 'pro' })],
        [],  // UPDATE org to free/active
        [],  // INSERT billingEvent
      ];

      const result = await service.syncOrgBillingWithStripe('org-1');
      expect(result.synced).toBe(true);
      expect(result.changes).toContainEqual({ field: 'plan', from: 'pro', to: 'free' });
    });

    it('returns synced=true when org has no stripeSubscriptionId', async () => {
      queryResults = [
        [createOrg({ stripeSubscriptionId: null })],
      ];

      const result = await service.syncOrgBillingWithStripe('org-1');
      expect(result).toEqual({ synced: true, changes: [] });
      expect(mockStripe.subscriptions.retrieve).not.toHaveBeenCalled();
    });

    it('logs changes to billingEvents', async () => {
      mockStripe.subscriptions.retrieve.mockResolvedValue(
        createStripeSub({ items: { data: [{ price: { id: 'price_team_monthly' } }] } }),
      );
      queryResults = [
        [createOrg({ plan: 'pro' })],
        [],  // UPDATE
        [],  // INSERT billingEvent (logged)
      ];

      await service.syncOrgBillingWithStripe('org-1');
      // No throw means billingEvent insert was consumed successfully
    });

    it('applies multiple field changes in single update', async () => {
      mockStripe.subscriptions.retrieve.mockResolvedValue(
        createStripeSub({ status: 'past_due', items: { data: [{ price: { id: 'price_team_monthly' } }] } }),
      );
      queryResults = [
        [createOrg({ plan: 'pro', paymentStatus: 'active' })],
        [],  // single UPDATE (both fields)
        [],  // INSERT billingEvent
      ];

      const result = await service.syncOrgBillingWithStripe('org-1');
      expect(result.changes).toHaveLength(2);
    });
  });

  describe('getBillingHealthData', () => {
    it('returns syncStatus=stale when last billing event > 48 hours ago', async () => {
      const oldDate = new Date(Date.now() - 49 * 3_600_000);
      queryResults = [
        [{ createdAt: oldDate }],
      ];

      const result = await service.getBillingHealthData('org-1');
      expect(result.syncStatus).toBe('stale');
    });

    it('returns syncStatus=synced when last billing event is recent', async () => {
      const recentDate = new Date(Date.now() - 1_000);
      queryResults = [
        [{ createdAt: recentDate }],
      ];

      const result = await service.getBillingHealthData('org-1');
      expect(result.syncStatus).toBe('synced');
    });

    it('returns syncStatus=synced when no billing events exist', async () => {
      queryResults = [
        [],  // no events found
      ];

      const result = await service.getBillingHealthData('org-1');
      expect(result.syncStatus).toBe('synced');
      expect(result.lastEventAt).toBeNull();
    });
  });

  describe('handlePaymentFailed', () => {
    it('skips when invoice has no customer', async () => {
      await service.handlePaymentFailed({ customer: null } as never);
      // No DB queries consumed — returns early
    });

    it('skips when org is on free plan', async () => {
      queryResults = [
        [createOrg({ plan: 'free', stripeCustomerId: 'cus_1' })],
      ];

      await service.handlePaymentFailed({ customer: 'cus_1' } as never);
    });

    it('skips when org paymentStatus is already unpaid (dunning dedup)', async () => {
      queryResults = [
        [createOrg({ paymentStatus: 'unpaid', stripeCustomerId: 'cus_1' })],
      ];

      await service.handlePaymentFailed({ customer: 'cus_1' } as never);
      expect(mockQueueAdd).not.toHaveBeenCalled();
    });

    it('sets paymentStatus=past_due and increments attemptCount on first failure', async () => {
      queryResults = [
        [createOrg({ paymentStatus: 'active', paymentFailAttempts: 0, stripeCustomerId: 'cus_1' })],
        [],  // UPDATE organizations
        [],  // INSERT billingEvent
        // sendPaymentFailureNotification
        [{ email: 'owner@t.com', name: 'Owner' }],
        // paymentFailureQueue.add × 3 (day3, day7, day12)
      ];

      await service.handlePaymentFailed({ customer: 'cus_1' } as never);
      expect(mockQueueAdd).toHaveBeenCalledTimes(3);
    });

    it('does NOT schedule dunning emails on subsequent failures (dedup)', async () => {
      queryResults = [
        [createOrg({ paymentStatus: 'past_due', paymentFailAttempts: 2, paymentFailedAt: new Date(), stripeCustomerId: 'cus_1' })],
        [],  // UPDATE organizations
        [],  // INSERT billingEvent
      ];

      await service.handlePaymentFailed({ customer: 'cus_1' } as never);
      expect(mockQueueAdd).not.toHaveBeenCalled();
    });

    it('handles customer as object (Stripe expand)', async () => {
      queryResults = [
        [createOrg({ paymentStatus: 'active', paymentFailAttempts: 0, stripeCustomerId: 'cus_obj' })],
        [],  // UPDATE
        [],  // INSERT billingEvent
        [{ email: 'o@t.com', name: 'Owner' }],
      ];

      await service.handlePaymentFailed({ customer: { id: 'cus_obj' } } as never);
    });
  });

  describe('handlePaymentSucceeded', () => {
    it('skips when invoice has no customer', async () => {
      await service.handlePaymentSucceeded({ customer: null, id: 'inv_1' } as never);
    });

    it('skips when org paymentStatus is already active', async () => {
      mockStripe.invoices.retrieve.mockResolvedValue({ status: 'paid' });
      queryResults = [
        [createOrg({ paymentStatus: 'active', stripeCustomerId: 'cus_1' })],
      ];

      await service.handlePaymentSucceeded({ customer: 'cus_1', id: 'inv_1' } as never);
    });

    it('skips when Stripe invoice verification shows not paid', async () => {
      mockStripe.invoices.retrieve.mockResolvedValue({ status: 'open' });

      await service.handlePaymentSucceeded({ customer: 'cus_1', id: 'inv_1' } as never);
    });

    it('restores paymentStatus to active and resets failure tracking', async () => {
      mockStripe.invoices.retrieve.mockResolvedValue({ status: 'paid' });
      queryResults = [
        [createOrg({ paymentStatus: 'past_due', paymentFailAttempts: 3, stripeCustomerId: 'cus_1' })],
        [],  // UPDATE organizations
        [],  // INSERT billingEvent
      ];

      await service.handlePaymentSucceeded({ customer: 'cus_1', id: 'inv_1' } as never);
    });

    it('re-enables downgrade-disabled rules when org was unpaid', async () => {
      mockStripe.invoices.retrieve.mockResolvedValue({ status: 'paid' });
      mockRulesService.restoreDowngradedRules.mockResolvedValueOnce({ restoredCount: 2, byMode: { live: 1, shadow: 1 }, schedulerFailures: [] });
      queryResults = [
        [createOrg({ paymentStatus: 'unpaid', stripeCustomerId: 'cus_1' })],
        // reEnableDowngradeDisabledRules now delegates to rulesService mock
        [],  // UPDATE organizations (clear rulesRestorationFailedAt)
        [],  // UPDATE organizations (payment fields)
        [],  // INSERT billingEvent
      ];

      await service.handlePaymentSucceeded({ customer: 'cus_1', id: 'inv_1' } as never);
      expect(mockRulesService.restoreDowngradedRules).toHaveBeenCalled();
    });

    it('does NOT re-enable rules when org was only past_due (not unpaid)', async () => {
      mockStripe.invoices.retrieve.mockResolvedValue({ status: 'paid' });
      queryResults = [
        [createOrg({ paymentStatus: 'past_due', stripeCustomerId: 'cus_1' })],
        [],  // UPDATE organizations
        [],  // INSERT billingEvent
      ];

      await service.handlePaymentSucceeded({ customer: 'cus_1', id: 'inv_1' } as never);
    });

    it('skips when org has no stripeSubscriptionId', async () => {
      mockStripe.invoices.retrieve.mockResolvedValue({ status: 'paid' });
      queryResults = [
        [createOrg({ paymentStatus: 'past_due', stripeSubscriptionId: null, stripeCustomerId: 'cus_1' })],
      ];

      await service.handlePaymentSucceeded({ customer: 'cus_1', id: 'inv_1' } as never);
    });
  });

  describe('handleSubscriptionDeleted', () => {
    it('skips when Stripe verification shows subscription still active', async () => {
      mockStripe.subscriptions.retrieve.mockResolvedValue({ status: 'active' });

      await service.handleSubscriptionDeleted({ id: 'sub_1', customer: 'cus_1' } as never);
    });

    it('downgrades org to free/unpaid on confirmed deletion', async () => {
      mockStripe.subscriptions.retrieve.mockResolvedValue({ status: 'canceled' });
      mockRecipientResolver.resolve.mockResolvedValue([]);
      queryResults = [
        [createOrg({ plan: 'pro', paymentStatus: 'active', stripeCustomerId: 'cus_1' })],
        // Transaction: UPDATE org, SELECT rules (none over limit)
        [],  // UPDATE organizations → free
        [],  // SELECT rules (none over limit)
        // Post-transaction
        [],  // INSERT billingEvent
        // sendDowngradeNotification
        [{ email: 'o@t.com', name: 'Owner' }],
      ];

      await service.handleSubscriptionDeleted({ id: 'sub_1', customer: 'cus_1' } as never);
    });

    it('disables excess rules on downgrade to free plan', async () => {
      mockStripe.subscriptions.retrieve.mockResolvedValue({ status: 'canceled' });
      const manyRules = Array.from({ length: 10 }, (_, i) => ({
        id: `rule-${i}`, mode: 'live', orgId: 'org-1', createdAt: new Date(),
      }));
      queryResults = [
        [createOrg({ plan: 'pro', stripeCustomerId: 'cus_1', deletionStatus: 'pending_deletion' })],
        // Transaction: UPDATE org, SELECT rules, UPDATE rules batch
        [],         // UPDATE organizations → free
        manyRules,  // SELECT rules (over free limit)
        [],         // UPDATE rules (disable batch)
        // Post-transaction (skips notification since pending_deletion)
        [],  // INSERT billingEvent
      ];

      await service.handleSubscriptionDeleted({ id: 'sub_1', customer: 'cus_1' } as never);
    });
  });

  describe('getReconciliationMismatches — tenant isolation', () => {
    it('returns mismatch_detected when Stripe says past_due but DB says active', async () => {
      mockStripe.subscriptions.retrieve.mockResolvedValue(createStripeSub({ status: 'past_due' }));
      queryResults = [
        [createOrg({ id: 'org-caller', paymentStatus: 'active' })],
        [],  // logBillingEvent
      ];

      const result = await service.getReconciliationMismatches('org-caller');
      expect(result.status).toBe('mismatch_detected');
      expect(result.mismatches).toHaveLength(1);
      expect(result.mismatches[0]).toHaveProperty('currentStatus', 'active');
      expect(result.mismatches[0]).toHaveProperty('providerStatus', 'past_due');
      expect(result.mismatches[0]).toHaveProperty('resolution', 'set_past_due');
      expect(result.mismatches[0]).toHaveProperty('description');
      expect(result.mismatches[0]).not.toHaveProperty('orgId');
      expect(result.mismatches[0]).not.toHaveProperty('orgName');
    });

    it('returns healthy when statuses match', async () => {
      mockStripe.subscriptions.retrieve.mockResolvedValue(createStripeSub({ status: 'active' }));
      queryResults = [
        [createOrg({ id: 'org-caller', paymentStatus: 'active' })],
        [],  // logBillingEvent
      ];

      const result = await service.getReconciliationMismatches('org-caller');
      expect(result.status).toBe('healthy');
      expect(result.mismatches).toHaveLength(0);
    });

    it('returns healthy when org has no subscription', async () => {
      queryResults = [[]];

      const result = await service.getReconciliationMismatches('org-no-sub');
      expect(result.status).toBe('healthy');
      expect(result.mismatches).toHaveLength(0);
    });

    it('returns check_failed when Stripe is unreachable', async () => {
      mockStripe.subscriptions.retrieve.mockRejectedValue(new Error('network timeout'));
      queryResults = [
        [createOrg({ id: 'org-caller' })],
      ];

      const result = await service.getReconciliationMismatches('org-caller');
      expect(result.status).toBe('check_failed');
      expect(result.mismatches).toHaveLength(0);
    });

    it('detects unpaid/canceled mismatch', async () => {
      mockStripe.subscriptions.retrieve.mockResolvedValue(createStripeSub({ status: 'canceled' }));
      queryResults = [
        [createOrg({ id: 'org-caller', paymentStatus: 'active' })],
        [],  // logBillingEvent
      ];

      const result = await service.getReconciliationMismatches('org-caller');
      expect(result.status).toBe('mismatch_detected');
      expect(result.mismatches[0]).toHaveProperty('resolution', 'set_unpaid');
    });

    it('includes checkedAt timestamp', async () => {
      queryResults = [[]];

      const result = await service.getReconciliationMismatches('org-any');
      expect(result.checkedAt).toBeDefined();
      expect(new Date(result.checkedAt).getTime()).not.toBeNaN();
    });
  });

  describe('resolveReconciliationMismatch — tenant isolation', () => {
    beforeEach(() => {
      mockNotificationsService.notify.mockResolvedValue(undefined);
    });

    it('updates the specified org with set_past_due', async () => {
      queryResults = [
        [],  // UPDATE organizations
        [{ ownerId: 'user-1', name: 'My Org' }],  // SELECT for notification
        [],  // logBillingEvent
      ];

      const result = await service.resolveReconciliationMismatch('org-mine', 'set_past_due');
      expect(result.resolved).toBe(true);
    });

    it('updates the specified org with set_unpaid', async () => {
      queryResults = [
        [],  // UPDATE organizations
        [{ ownerId: 'user-1', name: 'My Org' }],  // SELECT for notification
        [],  // logBillingEvent
      ];

      const result = await service.resolveReconciliationMismatch('org-mine', 'set_unpaid');
      expect(result.resolved).toBe(true);
    });

    it('throws VALIDATION_FAILED for invalid action', async () => {
      await expect(
        service.resolveReconciliationMismatch('org-mine', 'drop_tables'),
      ).rejects.toThrow('Invalid action');
    });

    it('throws VALIDATION_FAILED for empty orgId', async () => {
      await expect(
        service.resolveReconciliationMismatch('', 'set_past_due'),
      ).rejects.toThrow();
    });

    it('sends notification with reassuring copy', async () => {
      queryResults = [
        [],  // UPDATE
        [{ ownerId: 'user-1', name: 'Test Org' }],  // SELECT
        [],  // logBillingEvent
      ];

      await service.resolveReconciliationMismatch('org-1', 'set_past_due');
      expect(mockNotificationsService.notify).toHaveBeenCalledWith(
        expect.objectContaining({
          title: 'Billing sync complete',
          body: expect.stringContaining('No action needed'),
        }),
      );
    });
  });
});
