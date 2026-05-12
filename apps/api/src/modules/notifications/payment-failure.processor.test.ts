import { describe, it, expect, vi, beforeEach } from 'vitest';
import { PaymentFailureProcessor } from './payment-failure.processor';

vi.mock('../../common/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

vi.mock('@tinyops/shared', () => ({
  PLAN_PRICING: { free: 0, pro: 19, team: 49, business: 99 },
  getPlanPrice: (plan: string, options?: { fallback?: boolean }) => {
    const prices: Record<string, number> = { free: 0, pro: 19, team: 49, business: 99 };
    const price = prices[plan];
    if (price !== undefined) return price;
    if (options?.fallback) return prices['pro'];
    throw new Error(`No pricing defined for plan: ${plan}`);
  },
}));

let queryResults: unknown[] = [];
let queryIndex = 0;

vi.mock('@tinyops/db', () => {
  const createChain = () => {
    const chain: Record<string, unknown> = {};
    const methods = ['select', 'from', 'where', 'limit'];
    for (const m of methods) {
      chain[m] = vi.fn(() => {
        if (m === 'limit') {
          const result = queryResults[queryIndex] ?? [];
          queryIndex++;
          return Promise.resolve(result);
        }
        return chain;
      });
    }
    chain.then = (resolve: (v: unknown) => void) => {
      const result = queryResults[queryIndex] ?? [];
      queryIndex++;
      return Promise.resolve(result).then(resolve);
    };
    return chain;
  };

  return {
    getDb: () => ({ select: () => createChain() }),
    organizations: { id: 'id', ownerId: 'owner_id', paymentStatus: 'payment_status', plan: 'plan' },
    users: { id: 'id', email: 'email', name: 'name' },
  };
});

const createOrg = (overrides: Record<string, unknown> = {}) => ({
  id: 'org-1',
  ownerId: 'owner-1',
  plan: 'pro',
  paymentStatus: 'past_due',
  ...overrides,
});

const createOwner = (overrides: Record<string, unknown> = {}) => ({
  email: 'owner@example.com',
  name: 'Jane',
  ...overrides,
});

describe('PaymentFailureProcessor', () => {
  let mockNotifications: { notify: ReturnType<typeof vi.fn> };
  let mockResolver: { resolve: ReturnType<typeof vi.fn> };
  let processor: PaymentFailureProcessor;

  beforeEach(() => {
    vi.stubEnv('FRONTEND_URL', 'https://app.tinyops.cc');
    queryResults = [];
    queryIndex = 0;
    mockNotifications = { notify: vi.fn().mockResolvedValue({ sent: 1, failed: 0, failedRecipients: [] }) };
    mockResolver = { resolve: vi.fn().mockResolvedValue([{ userId: 'owner-1', email: 'owner@example.com', role: 'owner' }]) };
    processor = new PaymentFailureProcessor(mockNotifications as never, mockResolver as never, { beat: vi.fn() } as never);
  });

  it('sends day3 retry notification with correct severity', async () => {
    queryResults = [[createOrg()], [createOwner()]];

    await processor.process({ data: { orgId: 'org-1', emailType: 'day3' } } as never);

    expect(mockNotifications.notify).toHaveBeenCalledWith(
      expect.objectContaining({
        severity: 'warning',
        emailData: expect.objectContaining({ severity: 'retry', attemptNumber: 2 }),
      }),
    );
  });

  it('sends day7 retry notification', async () => {
    queryResults = [[createOrg()], [createOwner()]];

    await processor.process({ data: { orgId: 'org-1', emailType: 'day7' } } as never);

    expect(mockNotifications.notify).toHaveBeenCalledWith(
      expect.objectContaining({
        emailData: expect.objectContaining({ severity: 'retry', attemptNumber: 3 }),
      }),
    );
  });

  it('sends day12 final notification with danger severity', async () => {
    queryResults = [[createOrg()], [createOwner()]];

    await processor.process({ data: { orgId: 'org-1', emailType: 'day12' } } as never);

    expect(mockNotifications.notify).toHaveBeenCalledWith(
      expect.objectContaining({
        severity: 'danger',
        emailData: expect.objectContaining({ severity: 'final', attemptNumber: 4 }),
      }),
    );
  });

  it('skips when org has active payment status', async () => {
    queryResults = [[createOrg({ paymentStatus: 'active' })]];

    await processor.process({ data: { orgId: 'org-1', emailType: 'day3' } } as never);

    expect(mockNotifications.notify).not.toHaveBeenCalled();
  });

  it('skips when org not found', async () => {
    queryResults = [[]];

    await processor.process({ data: { orgId: 'missing', emailType: 'day3' } } as never);

    expect(mockNotifications.notify).not.toHaveBeenCalled();
  });

  it('uses plan price from PLAN_PRICING for pro plan', async () => {
    queryResults = [[createOrg({ plan: 'pro' })], [createOwner()]];

    await processor.process({ data: { orgId: 'org-1', emailType: 'day3' } } as never);

    expect(mockNotifications.notify).toHaveBeenCalledWith(
      expect.objectContaining({
        emailData: expect.objectContaining({ amount: '$19' }),
      }),
    );
  });

  it('uses plan price from PLAN_PRICING for team plan', async () => {
    queryResults = [[createOrg({ plan: 'team' })], [createOwner()]];

    await processor.process({ data: { orgId: 'org-1', emailType: 'day3' } } as never);

    expect(mockNotifications.notify).toHaveBeenCalledWith(
      expect.objectContaining({
        emailData: expect.objectContaining({ amount: '$49' }),
      }),
    );
  });

  it('falls back to $19 for unknown plan', async () => {
    queryResults = [[createOrg({ plan: 'legacy-custom' })], [createOwner()]];

    await processor.process({ data: { orgId: 'org-1', emailType: 'day3' } } as never);

    expect(mockNotifications.notify).toHaveBeenCalledWith(
      expect.objectContaining({
        emailData: expect.objectContaining({ amount: '$19' }),
      }),
    );
  });

  it('fetches owner email and uses name in email data', async () => {
    queryResults = [[createOrg()], [createOwner({ name: 'Alice' })]];

    await processor.process({ data: { orgId: 'org-1', emailType: 'day3' } } as never);

    expect(mockNotifications.notify).toHaveBeenCalledWith(
      expect.objectContaining({
        emailData: expect.objectContaining({ firstName: 'Alice' }),
      }),
    );
  });

  it('skips when owner has no email', async () => {
    queryResults = [[createOrg()], [{ email: null, name: null }]];

    await processor.process({ data: { orgId: 'org-1', emailType: 'day3' } } as never);

    expect(mockNotifications.notify).not.toHaveBeenCalled();
  });
});
