import { describe, it, expect, vi, beforeEach } from 'vitest';
import { UsageLimitProcessor } from './usage-limit.processor';

let queryResults: unknown[] = [];
let queryIndex = 0;

vi.mock('@tinyops/db', () => {
  const createChain = () => {
    const handler: ProxyHandler<() => void> = {
      get: (_t, prop) => {
        if (prop === 'then') return (resolve: (v: unknown) => void) => Promise.resolve(queryResults[queryIndex++] ?? []).then(resolve);
        return () => new Proxy(() => {}, handler);
      },
      apply: () => new Proxy(() => {}, handler),
    };
    return new Proxy(() => {}, handler);
  };
  const db = { select: createChain, insert: createChain, update: createChain, delete: createChain };
  return { getDb: () => db, organizations: {}, executions: {}, users: {} };
});

vi.mock('drizzle-orm', () => ({
  eq: (...a: unknown[]) => a,
  and: (...a: unknown[]) => a,
  gt: (...a: unknown[]) => a,
  gte: (...a: unknown[]) => a,
  sql: Object.assign((s: unknown) => s, { raw: (v: unknown) => v }),
  desc: () => ({}),
}));

vi.mock('../../common/logger', () => ({
  logger: {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  },
}));

vi.mock('@tinyops/shared', () => ({
  PLAN_LIMITS: {
    free: { maxExecutionsPerDay: 100 },
    pro: { maxExecutionsPerDay: 5000 },
    team: { maxExecutionsPerDay: 25000 },
    business: { maxExecutionsPerDay: 100000 },
  },
}));

vi.mock('../../common/app-config', () => ({
  appConfig: {
    frontendUrl: 'https://tinyops.cc',
  },
}));

describe('UsageLimitProcessor', () => {
  let mockNotificationsService: {
    notify: ReturnType<typeof vi.fn>;
  };
  let mockRecipientResolver: {
    resolve: ReturnType<typeof vi.fn>;
  };
  let mockRedis: {
    get: ReturnType<typeof vi.fn>;
    set: ReturnType<typeof vi.fn>;
    del: ReturnType<typeof vi.fn>;
  };
  let processor: UsageLimitProcessor;

  beforeEach(() => {
    queryResults = [];
    queryIndex = 0;

    mockNotificationsService = {
      notify: vi.fn().mockResolvedValue(undefined),
    };

    mockRecipientResolver = {
      resolve: vi.fn().mockResolvedValue([{ email: 'owner@example.com', userId: 'user-1' }]),
    };

    mockRedis = {
      get: vi.fn().mockResolvedValue(null),
      set: vi.fn().mockResolvedValue('OK'),
      del: vi.fn().mockResolvedValue(1),
    };

    processor = new UsageLimitProcessor(
      mockNotificationsService as never,
      mockRecipientResolver as never,
      mockRedis as never,
      { beat: vi.fn() } as never,
    );
  });

  it('should process zero organizations without errors', async () => {
    queryResults = [
      [],
    ];

    const job = { data: {}, id: 'job-1' };
    await processor.process(job as never);

    expect(mockNotificationsService.notify).not.toHaveBeenCalled();
  });

  it('should check usage for single organization below 80% and not send notification', async () => {
    queryResults = [
      [{ id: 'org-1', plan: 'free', name: 'Test Org' }],
      [{ execToday: 50 }],
      [],
    ];

    const job = { data: {}, id: 'job-1' };
    await processor.process(job as never);

    expect(mockRedis.set).toHaveBeenCalledWith(
      'usage-check:org-1',
      expect.any(String),
      'EX',
      86400,
    );
    expect(mockNotificationsService.notify).not.toHaveBeenCalled();
  });

  it('should send warning notification at 85% usage', async () => {
    queryResults = [
      [{ id: 'org-1', plan: 'free', name: 'Test Org' }],
      [{ execToday: 85 }],
      [{ name: 'John Doe' }],
      [],
    ];

    const job = { data: {}, id: 'job-1' };
    await processor.process(job as never);

    expect(mockRecipientResolver.resolve).toHaveBeenCalledWith('org-1', 'billing');
    expect(mockNotificationsService.notify).toHaveBeenCalledWith(
      expect.objectContaining({
        orgId: 'org-1',
        category: 'billing',
        title: 'Approaching daily limit: 85%',
        body: '85 of 100 daily executions used.',
        actionUrl: 'https://tinyops.cc/settings?tab=billing',
        resourceType: 'billing',
        resourceId: 'usage-org-1',
        severity: 'warning',
        emailTemplateId: 'usage-limit',
        emailSubject: "You're at 85% of your daily limit",
        emailData: expect.objectContaining({
          firstName: 'John Doe',
          planName: 'Free',
          used: 85,
          limit: 100,
          percentage: 85,
          nextPlan: 'Pro',
          nextLimit: '5,000/day',
          appUrl: 'https://tinyops.cc',
        }),
        suppressionKey: 'usage-limit:org-1',
        suppressionWindowMs: 14400000,
      }),
    );
  });

  it('should send danger notification at 95% usage', async () => {
    queryResults = [
      [{ id: 'org-2', plan: 'pro', name: 'Pro Org' }],
      [{ execToday: 4750 }],
      [{ name: 'Jane Smith' }],
      [],
    ];

    const job = { data: {}, id: 'job-1' };
    await processor.process(job as never);

    expect(mockNotificationsService.notify).toHaveBeenCalledWith(
      expect.objectContaining({
        orgId: 'org-2',
        severity: 'danger',
        emailSubject: 'Running out of executions today. 95% used',
        emailData: expect.objectContaining({
          firstName: 'Jane Smith',
          planName: 'Pro',
          used: 4750,
          limit: 5000,
          percentage: 95,
          nextPlan: 'Team',
          nextLimit: '25,000/day',
        }),
      }),
    );
  });

  it('should use "there" when no user found', async () => {
    queryResults = [
      [{ id: 'org-3', plan: 'team', name: 'Team Org' }],
      [{ execToday: 20000 }],
      [],
      [],
    ];

    mockRecipientResolver.resolve.mockResolvedValue([{ email: 'admin@example.com', userId: null }]);

    const job = { data: {}, id: 'job-1' };
    await processor.process(job as never);

    expect(mockNotificationsService.notify).toHaveBeenCalledWith(
      expect.objectContaining({
        emailData: expect.objectContaining({
          firstName: 'there',
        }),
      }),
    );
  });

  it('should skip organizations with no billing recipients', async () => {
    queryResults = [
      [{ id: 'org-4', plan: 'free', name: 'No Recipients Org' }],
      [{ execToday: 90 }],
      [],
    ];

    mockRecipientResolver.resolve.mockResolvedValue([]);

    const job = { data: {}, id: 'job-1' };
    await processor.process(job as never);

    expect(mockNotificationsService.notify).not.toHaveBeenCalled();
  });

  it('should resume from cursor when available', async () => {
    mockRedis.get.mockResolvedValue('org-5');

    queryResults = [
      [{ id: 'org-6', plan: 'free', name: 'Org 6' }],
      [{ execToday: 10 }],
      [],
    ];

    const job = { data: {}, id: 'job-1' };
    await processor.process(job as never);

    expect(mockRedis.get).toHaveBeenCalledWith('usage-limit:cursor');
  });

  it('should save cursor after processing page', async () => {
    queryResults = [
      [
        { id: 'org-1', plan: 'free', name: 'Org 1' },
        { id: 'org-2', plan: 'free', name: 'Org 2' },
      ],
      [{ execToday: 10 }],
      [{ execToday: 20 }],
      [],
    ];

    const job = { data: {}, id: 'job-1' };
    await processor.process(job as never);

    expect(mockRedis.set).toHaveBeenCalledWith(
      'usage-limit:cursor',
      'org-2',
      'EX',
      7200,
    );
  });

  it('should delete cursor after completion', async () => {
    queryResults = [
      [{ id: 'org-1', plan: 'free', name: 'Org 1' }],
      [{ execToday: 10 }],
      [],
    ];

    const job = { data: {}, id: 'job-1' };
    await processor.process(job as never);

    expect(mockRedis.del).toHaveBeenCalledWith('usage-limit:cursor');
  });

  it('should handle organizations with null plan as free tier', async () => {
    queryResults = [
      [{ id: 'org-1', plan: null, name: 'Null Plan Org' }],
      [{ execToday: 85 }],
      [{ name: 'Test User' }],
      [],
    ];

    const job = { data: {}, id: 'job-1' };
    await processor.process(job as never);

    expect(mockNotificationsService.notify).toHaveBeenCalledWith(
      expect.objectContaining({
        emailData: expect.objectContaining({
          planName: 'Free',
          limit: 100,
        }),
      }),
    );
  });

  it('should handle business plan upgrade recommendation', async () => {
    queryResults = [
      [{ id: 'org-1', plan: 'business', name: 'Business Org' }],
      [{ execToday: 92000 }],
      [{ name: 'CEO' }],
      [],
    ];

    const job = { data: {}, id: 'job-1' };
    await processor.process(job as never);

    expect(mockNotificationsService.notify).toHaveBeenCalledWith(
      expect.objectContaining({
        emailData: expect.objectContaining({
          nextPlan: 'Enterprise',
          nextLimit: 'Unlimited',
        }),
      }),
    );
  });

  it('should gracefully handle Redis errors', async () => {
    mockRedis.set.mockImplementation((key: string) => {
      if (key.startsWith('usage-check:')) {
        return Promise.reject(new Error('Redis connection failed'));
      }
      return Promise.resolve('OK');
    });

    queryResults = [
      [{ id: 'org-1', plan: 'free', name: 'Test Org' }],
      [{ execToday: 50 }],
      [],
    ];

    const job = { data: {}, id: 'job-1' };
    await expect(processor.process(job as never)).resolves.not.toThrow();
  });

  it('should process organizations in batches', async () => {
    const orgs = Array.from({ length: 25 }, (_, i) => ({
      id: `org-${i}`,
      plan: 'free',
      name: `Org ${i}`,
    }));

    queryResults = [
      orgs,
      ...orgs.map(() => [{ execToday: 10 }]),
      [],
    ];

    const job = { data: {}, id: 'job-1' };
    await processor.process(job as never);

    expect(mockNotificationsService.notify).not.toHaveBeenCalled();
  });
});
