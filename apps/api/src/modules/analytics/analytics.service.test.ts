import { describe, it, expect, vi, beforeEach } from 'vitest';
import { AnalyticsService } from './analytics.service';

let queryResults: unknown[] = [];
let queryIndex = 0;

function createThenableChain(): unknown {
  let resolved = false;
  const getValue = () => {
    if (!resolved) {
      resolved = true;
      return queryResults[queryIndex++] ?? [];
    }
    return [];
  };

  const handler: ProxyHandler<() => void> = {
    get: (_target, prop) => {
      if (prop === 'then') {
        return (resolve: (v: unknown) => void) => {
          return Promise.resolve(getValue()).then(resolve);
        };
      }
      return () => createThenableChain();
    },
    apply: () => createThenableChain(),
  };

  return new Proxy(() => {}, handler);
}

vi.mock('@tinyops/db', () => ({
  getDb: () => ({
    select: () => createThenableChain(),
  }),
  executions: { orgId: 'orgId', startedAt: 'startedAt', status: 'status', durationMs: 'durationMs' },
}));

vi.mock('drizzle-orm', () => ({
  eq: (...args: unknown[]) => args,
  and: (...args: unknown[]) => args,
  gte: (...args: unknown[]) => args,
  lt: (...args: unknown[]) => args,
  sql: (strings: TemplateStringsArray, ...values: unknown[]) => ({ strings, values }),
}));

const mockBillingService = {
  getUsage: vi.fn(),
};

describe('AnalyticsService', () => {
  let service: AnalyticsService;

  beforeEach(() => {
    vi.clearAllMocks();
    queryIndex = 0;
    queryResults = [];
    service = new AnalyticsService(mockBillingService as never);

    mockBillingService.getUsage.mockResolvedValue({
      plan: 'free',
      rules: { used: 3, limit: 5 },
      executionsPerDay: { used: 42, limit: 100 },
      integrations: { used: 1, limit: 2 },
    });
  });

  function setupQueries(
    current: { total: number; successCount: number; avgDurationMs: number },
    previous: { total: number; successCount: number; avgDurationMs: number },
    trend: Array<{ date: string; total: number; success: number; failure: number }>,
  ) {
    queryResults = [
      [current],
      [previous],
      trend,
    ];
  }

  it('returns correct shape for getDashboard', async () => {
    setupQueries(
      { total: 50, successCount: 40, avgDurationMs: 250 },
      { total: 30, successCount: 20, avgDurationMs: 300 },
      [
        { date: '2026-04-20', total: 10, success: 8, failure: 2 },
        { date: '2026-04-21', total: 15, success: 12, failure: 3 },
      ],
    );

    const result = await service.getDashboard('org-1', '7d');

    expect(result.period).toBe('7d');
    expect(result.overview.totalExecutions).toBe(50);
    expect(result.overview.previousTotal).toBe(30);
    expect(result.overview.successRate).toBe(80);
    expect(result.overview.estimatedTimeSavedMin).toBe(200);
    expect(result.overview.previousTimeSavedMin).toBe(100);
    expect(result.overview.avgDurationMs).toBe(250);
    expect(result.trend).toHaveLength(2);
    expect(result.trend[0]).toEqual({ date: '2026-04-20', total: 10, success: 8, failure: 2 });
    expect(result.usage.plan).toBe('free');
    expect(result.usage.rules).toEqual({ used: 3, limit: 5 });
    expect(result.usage.executionsToday).toEqual({ used: 42, limit: 100 });
  });

  it('handles zero executions gracefully', async () => {
    setupQueries(
      { total: 0, successCount: 0, avgDurationMs: 0 },
      { total: 0, successCount: 0, avgDurationMs: 0 },
      [],
    );

    const result = await service.getDashboard('org-1', '7d');

    expect(result.overview.totalExecutions).toBe(0);
    expect(result.overview.successRate).toBe(0);
    expect(result.overview.avgDurationMs).toBe(0);
    expect(result.overview.estimatedTimeSavedMin).toBe(0);
    expect(result.trend).toEqual([]);
  });

  it('uses 30d window when period is 30d', async () => {
    setupQueries(
      { total: 100, successCount: 90, avgDurationMs: 200 },
      { total: 80, successCount: 70, avgDurationMs: 220 },
      [],
    );

    const result = await service.getDashboard('org-1', '30d');

    expect(result.period).toBe('30d');
    expect(result.overview.totalExecutions).toBe(100);
    expect(result.overview.previousTotal).toBe(80);
  });

  it('calculates success rate with 2 decimal precision', async () => {
    setupQueries(
      { total: 3, successCount: 2, avgDurationMs: 100 },
      { total: 0, successCount: 0, avgDurationMs: 0 },
      [],
    );

    const result = await service.getDashboard('org-1', '7d');

    expect(result.overview.successRate).toBe(66.67);
  });

  it('delegates usage to BillingService', async () => {
    setupQueries(
      { total: 0, successCount: 0, avgDurationMs: 0 },
      { total: 0, successCount: 0, avgDurationMs: 0 },
      [],
    );

    await service.getDashboard('org-1', '7d');

    expect(mockBillingService.getUsage).toHaveBeenCalledOnce();
    expect(mockBillingService.getUsage).toHaveBeenCalledWith('org-1');
  });

  it('maps billing usage fields to analytics usage shape', async () => {
    setupQueries(
      { total: 10, successCount: 8, avgDurationMs: 150 },
      { total: 5, successCount: 3, avgDurationMs: 200 },
      [],
    );

    const result = await service.getDashboard('org-1', '7d');

    expect(result.usage).toEqual({
      plan: 'free',
      rules: { used: 3, limit: 5 },
      executionsToday: { used: 42, limit: 100 },
      integrations: { used: 1, limit: 2 },
    });
  });
});
