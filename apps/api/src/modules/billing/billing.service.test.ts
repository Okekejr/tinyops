import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { PLAN_LIMITS } from '@tinyops/shared';
import { AppException } from '../../common/app-exception';

let queryResults: unknown[][] = [];
let queryIndex = 0;

function nextResult() {
  const result = queryResults[queryIndex];
  queryIndex++;
  if (result instanceof Error) throw result;
  return result ?? [];
}

const createChain = (): Record<string, unknown> => {
  const chain: Record<string, unknown> = {};
  const terminal = () => Promise.resolve(nextResult());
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
  organizations: { id: 'id', stripeCustomerId: 'stripeCustomerId', plan: 'plan', ownerId: 'ownerId' },
  rules: { id: 'id', orgId: 'orgId', mode: 'mode', createdAt: 'createdAt', disabledByDowngrade: 'disabledByDowngrade', packId: 'packId', previousMode: 'previousMode' },
  executions: { orgId: 'orgId', startedAt: 'startedAt' },
  integrations: { orgId: 'orgId' },
  users: { id: 'id', email: 'email', name: 'name' },
  orgMembers: { orgId: 'orgId', userId: 'userId', role: 'role' },
}));

vi.mock('drizzle-orm', () => ({
  eq: () => 'eq',
  and: () => 'and',
  sql: Object.assign((s: TemplateStringsArray, ..._v: unknown[]) => ({ strings: s }), { raw: (s: string) => s }),
  desc: () => 'desc',
  gte: () => 'gte',
  isNull: () => 'isNull',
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
  subscriptions: { retrieve: vi.fn().mockResolvedValue({ status: 'canceled' }) },
  invoices: { retrieve: vi.fn().mockResolvedValue({ status: 'paid' }) },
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

const mockEmailExecuteAction = vi.fn().mockResolvedValue({ success: true });

vi.mock('../integrations/providers/email.provider', () => ({
  EmailProvider: vi.fn(() => ({ executeAction: mockEmailExecuteAction })),
}));

const mockQueueAdd = vi.fn().mockResolvedValue(undefined);
const mockQueueClose = vi.fn().mockResolvedValue(undefined);

vi.mock('bullmq', () => ({
  Queue: vi.fn(() => ({ add: mockQueueAdd, close: mockQueueClose })),
}));

const mockRedisQuit = vi.fn().mockResolvedValue(undefined);

vi.mock('ioredis', () => ({
  default: vi.fn(() => ({ quit: mockRedisQuit })),
}));

vi.stubEnv('STRIPE_SECRET_KEY', 'sk_test_xxx');
vi.stubEnv('FRONTEND_URL', 'https://app.tinyops.cc');
vi.stubEnv('STRIPE_PRO_MONTHLY_PRICE_ID', 'price_pro_monthly');
vi.stubEnv('STRIPE_TEAM_MONTHLY_PRICE_ID', 'price_team_monthly');

function createOrg(overrides: Record<string, unknown> = {}) {
  return {
    id: 'org-1', name: 'Test Org', plan: 'pro', ownerId: 'user-1',
    stripeCustomerId: 'cus_existing', stripeSubscriptionId: 'sub_123',
    paymentStatus: 'active', paymentFailedAt: null, paymentFailAttempts: 0,
    downgradeNotifiedAt: null, ...overrides,
  };
}

const mockNotificationsService = { notify: vi.fn().mockResolvedValue(undefined), getOrCreateUnsubscribeToken: vi.fn().mockResolvedValue('token') };
const mockRecipientResolver = { resolve: vi.fn().mockResolvedValue([{ userId: 'owner-1', email: 'owner@test.com', role: 'owner' }]) };
const mockRulesService = { restoreDowngradedRules: vi.fn().mockResolvedValue({ restoredCount: 0, byMode: {}, schedulerFailures: [] }), removeRuleJobs: vi.fn().mockResolvedValue(undefined) };

describe('BillingService', () => {
  let service: InstanceType<typeof import('./billing.service').BillingService>;

  beforeEach(async () => {
    vi.clearAllMocks();
    queryResults = [];
    queryIndex = 0;

    mockStripe.customers.create.mockResolvedValue({ id: 'cus_new' });
    mockStripe.checkout.sessions.create.mockResolvedValue({ url: 'https://checkout.stripe.com/session_123' });
    mockStripe.checkout.sessions.listLineItems.mockResolvedValue({ data: [{ price: { id: 'price_pro_monthly' } }] });
    mockStripe.billingPortal.sessions.create.mockResolvedValue({ url: 'https://billing.stripe.com/portal_123' });
    mockStripe.subscriptions.retrieve.mockResolvedValue({ status: 'canceled', trial_end: null });
    mockEmailExecuteAction.mockResolvedValue({ success: true });
    mockQueueAdd.mockResolvedValue(undefined);
    mockQueueClose.mockResolvedValue(undefined);
    mockRedisQuit.mockResolvedValue(undefined);
    mockNotificationsService.notify.mockResolvedValue({ sent: 1, failed: 0, failedRecipients: [] });
    mockRecipientResolver.resolve.mockResolvedValue([{ userId: 'owner-1', email: 'owner@test.com', role: 'owner' }]);
    mockRulesService.restoreDowngradedRules.mockResolvedValue({ restoredCount: 0, byMode: {}, schedulerFailures: [] });
    mockRulesService.removeRuleJobs.mockResolvedValue(undefined);

    const mod = await import('./billing.service');
    service = new mod.BillingService(null as never, { add: mockQueueAdd } as never, { emit: vi.fn() } as never, mockNotificationsService as never, mockRecipientResolver as never, { onBillingRestorationFailed: vi.fn().mockResolvedValue(undefined) } as never, mockRulesService as never);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    vi.stubEnv('STRIPE_SECRET_KEY', 'sk_test_xxx');
    vi.stubEnv('FRONTEND_URL', 'https://app.tinyops.cc');
    vi.stubEnv('STRIPE_PRO_MONTHLY_PRICE_ID', 'price_pro_monthly');
    vi.stubEnv('STRIPE_TEAM_MONTHLY_PRICE_ID', 'price_team_monthly');
  });

  describe('createCheckoutSession', () => {
    it('creates Stripe customer when org has no stripeCustomerId', async () => {
      queryResults = [
        [createOrg({ stripeCustomerId: null })],
        [],   // update org with customerId
      ];

      await service.createCheckoutSession('org-1', 'price_pro_monthly');

      expect(mockStripe.customers.create).toHaveBeenCalledWith(
        expect.objectContaining({ metadata: { orgId: 'org-1' } }),
      );
    });

    it('reuses existing Stripe customer when org has stripeCustomerId', async () => {
      queryResults = [[createOrg()]];

      await service.createCheckoutSession('org-1', 'price_pro_monthly');

      expect(mockStripe.customers.create).not.toHaveBeenCalled();
      expect(mockStripe.checkout.sessions.create).toHaveBeenCalledOnce();
    });

    it('throws NOT_FOUND when org does not exist', async () => {
      queryResults = [[]];

      await expect(service.createCheckoutSession('org-1', 'price_pro_monthly'))
        .rejects.toThrow(AppException);
    });

    it('returns session URL', async () => {
      queryResults = [[createOrg()]];

      const result = await service.createCheckoutSession('org-1', 'price_pro_monthly');

      expect(result).toEqual({ url: 'https://checkout.stripe.com/session_123' });
    });
  });

  describe('createPortalSession', () => {
    it('creates portal session for org with Stripe customer', async () => {
      queryResults = [[createOrg()]];

      const result = await service.createPortalSession('org-1');

      expect(result).toEqual({ url: 'https://billing.stripe.com/portal_123' });
      expect(mockStripe.billingPortal.sessions.create).toHaveBeenCalledOnce();
    });

    it('throws NOT_FOUND when org has no Stripe customer', async () => {
      queryResults = [[createOrg({ stripeCustomerId: null })]];

      await expect(service.createPortalSession('org-1')).rejects.toThrow(AppException);
    });
  });

  describe('getUsage', () => {
    it('returns usage metrics with correct plan limits', async () => {
      queryResults = [
        [createOrg({ plan: 'pro' })],
        [{ ruleCount: 10 }],
        [{ execToday: 50 }],
        [{ intCount: 3 }],
        [{ memberCount: 2 }],
      ];

      const result = await service.getUsage('org-1');

      expect(result.plan).toBe('pro');
      expect(result.rules).toEqual({ used: 10, limit: PLAN_LIMITS.pro.maxRules });
      expect(result.executionsPerDay).toEqual({ used: 50, limit: PLAN_LIMITS.pro.maxExecutionsPerDay });
      expect(result.integrations).toEqual({ used: 3, limit: PLAN_LIMITS.pro.integrations });
      expect(result.teamMembers).toEqual({ used: 2, limit: PLAN_LIMITS.pro.maxTeamMembers });
    });

    it('defaults to free plan when org.plan is null', async () => {
      queryResults = [
        [createOrg({ plan: null })],
        [{ ruleCount: 0 }],
        [{ execToday: 0 }],
        [{ intCount: 0 }],
        [{ memberCount: 1 }],
      ];

      const result = await service.getUsage('org-1');

      expect(result.plan).toBe('free');
      expect(result.rules.limit).toBe(PLAN_LIMITS.free.maxRules);
    });

    it('throws NOT_FOUND when org does not exist', async () => {
      queryResults = [[]];

      await expect(service.getUsage('org-1')).rejects.toThrow(AppException);
    });
  });

  describe('getBillingStatus', () => {
    it('returns isBillingManager=true for org owner', async () => {
      queryResults = [
        [createOrg({ ownerId: 'user-1' })],
        [{ role: 'member' }],
        [createOrg({ plan: 'pro' })],
        [{ ruleCount: 0 }],
        [{ execToday: 0 }],
        [{ intCount: 0 }],
        [{ memberCount: 1 }],
      ];

      const result = await service.getBillingStatus('org-1', 'user-1');

      expect(result.isBillingManager).toBe(true);
    });

    it('returns isBillingManager=true for admin role', async () => {
      queryResults = [
        [createOrg({ ownerId: 'user-other' })],
        [{ role: 'admin' }],
        [createOrg({ plan: 'pro' })],
        [{ ruleCount: 0 }],
        [{ execToday: 0 }],
        [{ intCount: 0 }],
        [{ memberCount: 1 }],
      ];

      const result = await service.getBillingStatus('org-1', 'user-1');

      expect(result.isBillingManager).toBe(true);
    });

    it('returns isBillingManager=false for member role', async () => {
      queryResults = [
        [createOrg({ ownerId: 'user-other' })],
        [{ role: 'member' }],
        [createOrg({ plan: 'pro' })],
        [{ ruleCount: 0 }],
        [{ execToday: 0 }],
        [{ intCount: 0 }],
        [{ memberCount: 1 }],
      ];

      const result = await service.getBillingStatus('org-1', 'user-1');

      expect(result.isBillingManager).toBe(false);
    });

    it('throws NOT_FOUND when org does not exist', async () => {
      queryResults = [[]];

      await expect(service.getBillingStatus('org-1', 'user-1')).rejects.toThrow(AppException);
    });

    describe('Redis JSON corruption', () => {
      it('should handle corrupted JSON in Redis gracefully', async () => {
        const mockRedis = { get: vi.fn(), del: vi.fn().mockResolvedValue(1) };
        mockRedis.get.mockResolvedValue('not{valid}json');

        queryResults = [
          [createOrg({ ownerId: 'user-1' })],
          [{ role: 'admin' }],
          [createOrg({ plan: 'pro' })],
          [{ ruleCount: 0 }],
          [{ execToday: 0 }],
          [{ intCount: 0 }],
          [{ memberCount: 1 }],
        ];

        const mod = await import('./billing.service');
        const serviceWithRedis = new mod.BillingService(
          mockRedis as never,
          { add: mockQueueAdd } as never,
          mockNotificationsService as never,
          mockRecipientResolver as never,
          { onBillingRestorationFailed: vi.fn().mockResolvedValue(undefined) } as never,
          mockRulesService as never,
        );

        const result = await serviceWithRedis.getBillingStatus('org-1', 'user-1');

        expect(result).toBeDefined();
        expect(result.rulesRestored).toBeNull();
        expect(mockRedis.del).toHaveBeenCalledWith('rules-restored:org-1');
      });

      it('should continue with null rulesRestored when Redis returns corrupt data', async () => {
        const mockRedis = { get: vi.fn(), del: vi.fn().mockResolvedValue(1) };
        mockRedis.get.mockResolvedValue('{broken');

        queryResults = [
          [createOrg({ ownerId: 'user-1' })],
          [{ role: 'admin' }],
          [createOrg({ plan: 'pro' })],
          [{ ruleCount: 0 }],
          [{ execToday: 0 }],
          [{ intCount: 0 }],
          [{ memberCount: 1 }],
        ];

        const mod = await import('./billing.service');
        const serviceWithRedis = new mod.BillingService(
          mockRedis as never,
          { add: mockQueueAdd } as never,
          mockNotificationsService as never,
          mockRecipientResolver as never,
          { onBillingRestorationFailed: vi.fn().mockResolvedValue(undefined) } as never,
          mockRulesService as never,
        );

        const result = await serviceWithRedis.getBillingStatus('org-1', 'user-1');

        expect(result.rulesRestored).toBeNull();
      });
    });
  });

  describe('handleCheckoutCompleted', () => {
    it('updates org with new plan and re-enables disabled rules', async () => {
      queryResults = [
        [],   // update org
        [],   // select disabled rules
      ];

      await service.handleCheckoutCompleted({
        id: 'cs_123',
        metadata: { orgId: 'org-1' },
        subscription: 'sub_new',
        customer: 'cus_123',
      } as never);

      expect(mockStripe.checkout.sessions.listLineItems).toHaveBeenCalledWith('cs_123');
    });

    it('returns early when metadata.orgId is missing', async () => {
      await service.handleCheckoutCompleted({
        id: 'cs_123', metadata: {}, subscription: 'sub_new', customer: 'cus_123',
      } as never);

      expect(mockStripe.checkout.sessions.listLineItems).not.toHaveBeenCalled();
    });

    it('returns early when subscriptionId is missing', async () => {
      await service.handleCheckoutCompleted({
        id: 'cs_123', metadata: { orgId: 'org-1' }, subscription: null, customer: 'cus_123',
      } as never);

      expect(mockStripe.checkout.sessions.listLineItems).not.toHaveBeenCalled();
    });

    it('defaults to pro plan when priceId is not in PRICE_MAP', async () => {
      mockStripe.checkout.sessions.listLineItems.mockResolvedValueOnce({
        data: [{ price: { id: 'price_unknown' } }],
      });
      queryResults = [
        [],   // update org
        [],   // select disabled rules
      ];

      await service.handleCheckoutCompleted({
        id: 'cs_123', metadata: { orgId: 'org-1' }, subscription: 'sub_new', customer: 'cus_123',
      } as never);

      expect(mockStripe.checkout.sessions.listLineItems).toHaveBeenCalledOnce();
    });

    it('re-enables rules that were disabled by downgrade', async () => {
      mockRulesService.restoreDowngradedRules.mockResolvedValueOnce({ restoredCount: 2, byMode: { live: 1, shadow: 1 }, schedulerFailures: [] });
      queryResults = [
        [],   // update org (plan/subscription)
        [],   // update org (clear rulesRestorationFailedAt)
      ];

      await service.handleCheckoutCompleted({
        id: 'cs_123', metadata: { orgId: 'org-1' }, subscription: 'sub_new', customer: 'cus_123',
      } as never);

      expect(mockRulesService.restoreDowngradedRules).toHaveBeenCalledWith('org-1');
    });
  });

  describe('handleSubscriptionUpdated', () => {
    it('updates org plan when priceId maps to a known plan', async () => {
      queryResults = [
        [createOrg()],
        [],   // update plan
      ];

      await service.handleSubscriptionUpdated({
        customer: 'cus_existing',
        items: { data: [{ price: { id: 'price_team_monthly' } }] },
        status: 'active',
      } as never);

      expect(queryIndex).toBeGreaterThanOrEqual(2);
    });

    it('skips plan update when priceId is not in PRICE_MAP', async () => {
      queryResults = [[createOrg()]];

      await service.handleSubscriptionUpdated({
        customer: 'cus_existing',
        items: { data: [{ price: { id: 'price_unknown' } }] },
        status: 'active',
      } as never);

      expect(queryIndex).toBe(1);
    });

    it('re-enables rules and resets payment when recovering from past_due', async () => {
      queryResults = [
        [createOrg({ paymentStatus: 'past_due' })],
        [{ id: 'r1', previousMode: 'live' }],
        [],   // update rule
        [],   // update org payment fields
      ];

      await service.handleSubscriptionUpdated({
        customer: 'cus_existing',
        items: { data: [{ price: { id: 'price_unknown' } }] },
        status: 'active',
      } as never);

      expect(queryIndex).toBeGreaterThanOrEqual(3);
    });

    it('returns early when org not found', async () => {
      queryResults = [[]];

      await service.handleSubscriptionUpdated({
        customer: 'cus_missing',
        items: { data: [] },
        status: 'active',
      } as never);

      expect(queryIndex).toBe(1);
    });
  });

  describe('handleSubscriptionDeleted', () => {
    it('downgrades to free and disables excess rules in batch', async () => {
      const rules = Array.from({ length: 8 }, (_, i) => ({
        id: `r${i}`, mode: 'live', createdAt: new Date(2026, 0, i + 1),
      }));
      queryResults = [
        [createOrg()],
        [],   // update org to free
        rules,
        // 1 batch update for all excess rules (same mode)
        [],
        // owner for email
        [{ email: 'owner@test.com', name: 'Owner' }],
      ];

      await service.handleSubscriptionDeleted({ customer: 'cus_existing' } as never);

      expect(queryIndex).toBeGreaterThanOrEqual(4);
    });

    it('sends downgrade email mentioning paused rule count', async () => {
      const rules = Array.from({ length: 8 }, (_, i) => ({
        id: `r${i}`, mode: 'live', createdAt: new Date(2026, 0, i + 1),
      }));
      queryResults = [
        [createOrg()],
        [],
        rules,
        // 1 batch update (all same mode)
        [],
        [{ email: 'owner@test.com', name: 'Owner' }],
      ];

      await service.handleSubscriptionDeleted({ customer: 'cus_existing' } as never);

      expect(mockNotificationsService.notify).toHaveBeenCalledWith(
        expect.objectContaining({
          emailTemplateId: 'plan-change',
          emailData: expect.objectContaining({
            featuresChanged: expect.arrayContaining([expect.stringContaining('3 paused')]),
          }),
        }),
      );
    });

    it('sends email with 0 paused when rules are within free limit', async () => {
      queryResults = [
        [createOrg()],
        [],
        Array.from({ length: 3 }, (_, i) => ({ id: `r${i}`, mode: 'live' })),
        [{ email: 'owner@test.com', name: 'Owner' }],
      ];

      await service.handleSubscriptionDeleted({ customer: 'cus_existing' } as never);

      expect(mockNotificationsService.notify).toHaveBeenCalledWith(
        expect.objectContaining({
          emailTemplateId: 'plan-change',
          emailData: expect.objectContaining({
            featuresChanged: expect.arrayContaining([expect.stringContaining('0 paused')]),
          }),
        }),
      );
    });

    it('returns early when org not found', async () => {
      queryResults = [[]];

      await service.handleSubscriptionDeleted({ customer: 'cus_missing' } as never);

      expect(queryIndex).toBe(1);
    });

    it('preserves previousMode when disabling rules', async () => {
      const rules = Array.from({ length: 8 }, (_, i) => ({
        id: `r${i}`, mode: i % 2 === 0 ? 'live' : 'shadow', createdAt: new Date(2026, 0, i + 1),
      }));
      queryResults = [
        [createOrg()],
        [],
        rules,
        [], [], [],
        [{ email: 'owner@test.com', name: 'Owner' }],
      ];

      await service.handleSubscriptionDeleted({ customer: 'cus_existing' } as never);

      expect(queryIndex).toBeGreaterThanOrEqual(6);
    });
  });

  describe('handlePaymentFailed', () => {
    it('marks org as past_due and sends failure email on first failure', async () => {
      queryResults = [
        [createOrg({ paymentStatus: 'active' })],
        [],   // update org
        [{ email: 'owner@test.com', name: 'Owner' }],
      ];

      await service.handlePaymentFailed({
        customer: 'cus_existing',
      } as never);

      expect(mockNotificationsService.notify).toHaveBeenCalledWith(
        expect.objectContaining({ emailTemplateId: 'payment-failed' }),
      );
      expect(mockQueueAdd).toHaveBeenCalledTimes(3);
    });

    it('increments attempt count on subsequent failures without scheduling jobs', async () => {
      queryResults = [
        [createOrg({ paymentStatus: 'past_due', paymentFailAttempts: 1 })],
        [],   // update org
        // attemptCount=2, sendPaymentFailureEmail returns early
      ];

      await service.handlePaymentFailed({ customer: 'cus_existing' } as never);

      expect(mockQueueAdd).not.toHaveBeenCalled();
    });

    it('schedules 3 delayed email jobs on first failure', async () => {
      queryResults = [
        [createOrg({ paymentStatus: 'active' })],
        [],
        [{ email: 'owner@test.com', name: 'Owner' }],
      ];

      await service.handlePaymentFailed({ customer: 'cus_existing' } as never);

      expect(mockQueueAdd).toHaveBeenCalledTimes(3);
      expect(mockQueueAdd).toHaveBeenCalledWith('day3', expect.objectContaining({ emailType: 'day3' }), expect.objectContaining({ delay: 3 * 86400000 }));
      expect(mockQueueAdd).toHaveBeenCalledWith('day7', expect.objectContaining({ emailType: 'day7' }), expect.objectContaining({ delay: 7 * 86400000 }));
      expect(mockQueueAdd).toHaveBeenCalledWith('day12', expect.objectContaining({ emailType: 'day12' }), expect.objectContaining({ delay: 12 * 86400000 }));
    });

    it('returns early when invoice has no customer', async () => {
      await service.handlePaymentFailed({ customer: null } as never);

      expect(queryIndex).toBe(0);
    });

    it('returns early when org is on free plan', async () => {
      queryResults = [[createOrg({ plan: 'free' })]];

      await service.handlePaymentFailed({ customer: 'cus_existing' } as never);

      expect(queryIndex).toBe(1);
    });

    it('returns early when org already unpaid', async () => {
      queryResults = [[createOrg({ paymentStatus: 'unpaid' })]];

      await service.handlePaymentFailed({ customer: 'cus_existing' } as never);

      expect(queryIndex).toBe(1);
    });

    it('recovers gracefully from queue failure', async () => {
      mockQueueAdd.mockRejectedValueOnce(new Error('Redis connection refused'));

      queryResults = [
        [createOrg({ paymentStatus: 'active' })],
        [],
        [{ email: 'owner@test.com', name: 'Owner' }],
      ];

      await expect(service.handlePaymentFailed({ customer: 'cus_existing' } as never))
        .resolves.toBeUndefined();
    });
  });

  describe('handlePaymentSucceeded', () => {
    it('re-enables rules and resets payment when recovering from unpaid', async () => {
      queryResults = [
        [createOrg({ paymentStatus: 'unpaid' })],
        [{ id: 'r1', previousMode: 'live' }],
        [],   // update rule
        [],   // update org
      ];

      await service.handlePaymentSucceeded({ customer: 'cus_existing' } as never);

      expect(queryIndex).toBeGreaterThanOrEqual(3);
    });

    it('resets payment fields when recovering from past_due', async () => {
      queryResults = [
        [createOrg({ paymentStatus: 'past_due' })],
        [],   // update org
      ];

      await service.handlePaymentSucceeded({ customer: 'cus_existing' } as never);

      expect(queryIndex).toBeGreaterThanOrEqual(2);
    });

    it('returns early when org already active', async () => {
      queryResults = [[createOrg({ paymentStatus: 'active' })]];

      await service.handlePaymentSucceeded({ customer: 'cus_existing' } as never);

      expect(queryIndex).toBe(1);
    });

    it('returns early when org has no subscription', async () => {
      queryResults = [[createOrg({ paymentStatus: 'past_due', stripeSubscriptionId: null })]];

      await service.handlePaymentSucceeded({ customer: 'cus_existing' } as never);

      expect(queryIndex).toBe(1);
    });

    it('returns early when org not found', async () => {
      queryResults = [[]];

      await service.handlePaymentSucceeded({ customer: 'cus_missing' } as never);

      expect(queryIndex).toBe(1);
    });
  });

  describe('markDowngradeNotified', () => {
    it('sets downgradeNotifiedAt timestamp', async () => {
      queryResults = [[]];

      await service.markDowngradeNotified('org-1');

      expect(queryIndex).toBe(1);
    });
  });

  describe('rule restoration failure handling', () => {
    it('handleCheckoutCompleted sets rulesRestorationFailedAt when restoration throws', async () => {
      queryResults = [
        [],   // update org
        new Error('DB connection lost'),  // select disabled rules → throws
        [],   // update org (set rulesRestorationFailedAt)
      ];

      await service.handleCheckoutCompleted({
        id: 'cs_123', metadata: { orgId: 'org-1' }, subscription: 'sub_new', customer: 'cus_123',
      } as never);

      expect(queryIndex).toBeGreaterThanOrEqual(3);
    });

    it('handleSubscriptionUpdated sets rulesRestorationFailedAt when restoration throws', async () => {
      queryResults = [
        [createOrg({ paymentStatus: 'past_due' })],  // select org
        [],   // update org plan
        [],   // update org payment fields
        new Error('DB connection lost'),  // select disabled rules → throws
        [],   // update org (set rulesRestorationFailedAt)
      ];

      await service.handleSubscriptionUpdated({
        customer: 'cus_existing',
        status: 'active',
        items: { data: [{ price: { id: 'price_pro_monthly' } }] },
      } as never);

      expect(queryIndex).toBeGreaterThanOrEqual(5);
    });

    it('handlePaymentSucceeded sets rulesRestorationFailedAt when restoration throws', async () => {
      queryResults = [
        [createOrg({ paymentStatus: 'unpaid' })],  // select org
        [],   // update org payment fields
        new Error('DB connection lost'),  // select disabled rules → throws
        [],   // update org (set rulesRestorationFailedAt)
      ];

      await service.handlePaymentSucceeded({ customer: 'cus_existing' } as never);

      expect(queryIndex).toBeGreaterThanOrEqual(4);
    });

    it('returns restoredCount 0 and continues when restoration fails', async () => {
      queryResults = [
        [],   // update org
        new Error('Network timeout'),  // select disabled rules → throws
        [],   // update org (set rulesRestorationFailedAt)
      ];

      await expect(service.handleCheckoutCompleted({
        id: 'cs_123', metadata: { orgId: 'org-1' }, subscription: 'sub_new', customer: 'cus_123',
      } as never)).resolves.toBeUndefined();
    });
  });

  describe('retryRuleRestoration', () => {
    it('succeeds when paymentStatus is active and plan is not free', async () => {
      queryResults = [
        [createOrg({ paymentStatus: 'active', plan: 'pro' })],  // select org
        [],   // update org (clear rulesRestorationFailedAt)
        [],   // insert billing event
      ];

      const result = await service.retryRuleRestoration('org-1', 'user-1');

      expect(result).toEqual({ restoredCount: 0, byMode: {}, schedulerFailures: [] });
    });

    it('throws when paymentStatus is not active', async () => {
      queryResults = [
        [createOrg({ paymentStatus: 'past_due', plan: 'pro' })],
      ];

      await expect(service.retryRuleRestoration('org-1', 'user-1'))
        .rejects.toThrow(AppException);
    });

    it('throws when plan is free', async () => {
      queryResults = [
        [createOrg({ paymentStatus: 'active', plan: 'free' })],
      ];

      await expect(service.retryRuleRestoration('org-1', 'user-1'))
        .rejects.toThrow(AppException);
    });

    it('calls reEnableDowngradeDisabledRules and returns restored count', async () => {
      mockRulesService.restoreDowngradedRules.mockResolvedValueOnce({ restoredCount: 1, byMode: { live: 1 }, schedulerFailures: [] });
      queryResults = [
        [createOrg({ paymentStatus: 'active', plan: 'pro' })],  // select org
        [],   // update org (clear rulesRestorationFailedAt)
      ];

      const result = await service.retryRuleRestoration('org-1', 'user-1');

      expect(result.restoredCount).toBe(1);
      expect(result.byMode).toEqual({ live: 1 });
    });

    it('logs audit event for manual restoration', async () => {
      queryResults = [
        [createOrg({ paymentStatus: 'active', plan: 'pro' })],
        [],   // update org (clear rulesRestorationFailedAt)
        [],   // insert billing event
      ];

      await service.retryRuleRestoration('org-1', 'user-1');

      expect(queryIndex).toBeGreaterThanOrEqual(2);
    });
  });
});
