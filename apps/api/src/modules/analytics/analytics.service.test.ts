import { describe, it, expect, vi, beforeEach } from 'vitest';
import { AnalyticsService } from './analytics.service';

let queryResults: unknown[] = [];
let queryIndex = 0;

function createThenableChain(): unknown {
  let resolved = false;
  const getValue = () => {
    if (!resolved) { resolved = true; return queryResults[queryIndex++] ?? []; }
    return [];
  };

  const handler: ProxyHandler<() => void> = {
    get: (_target, prop) => {
      if (prop === 'then') return (resolve: (v: unknown) => void) => Promise.resolve(getValue()).then(resolve);
      return () => createThenableChain();
    },
    apply: () => createThenableChain(),
  };

  return new Proxy(() => {}, handler);
}

vi.mock('@tinyops/db', () => ({
  getDb: () => ({ select: () => createThenableChain(), execute: () => Promise.resolve([]) }),
  executions: { orgId: 'orgId', startedAt: 'startedAt', status: 'status', durationMs: 'durationMs' },
}));

vi.mock('drizzle-orm', () => {
  const s = (strings: TemplateStringsArray, ...values: unknown[]) => ({ strings, values });
  s.raw = (str: string) => ({ raw: str });
  return { eq: (...a: unknown[]) => a, and: (...a: unknown[]) => a, gte: (...a: unknown[]) => a, lt: (...a: unknown[]) => a, sql: s };
});

const mockBillingService = { getUsage: vi.fn() };
const mockIntegrationsService = { getConnectedCount: vi.fn().mockResolvedValue(2) };

describe('AnalyticsService', () => {
  let service: AnalyticsService;

  beforeEach(() => {
    vi.clearAllMocks();
    queryIndex = 0;
    queryResults = [];
    service = new AnalyticsService(mockBillingService as never, mockIntegrationsService as never);
    mockBillingService.getUsage.mockResolvedValue({
      plan: 'free', rules: { used: 3, limit: 5 },
      executionsPerDay: { used: 42, limit: 100 }, integrations: { used: 1, limit: 2 },
    });
  });

  function setup(
    current: { total: number; successCount: number; avgDurationMs: number },
    previous: { total: number; successCount: number; avgDurationMs: number },
    trend: Array<{ date: string; total: number; success: number; failure: number }>,
  ) { queryResults = [[current], [previous], trend]; }

  it('returns correct shape', async () => {
    setup({ total: 50, successCount: 40, avgDurationMs: 250 }, { total: 30, successCount: 20, avgDurationMs: 300 },
      [{ date: '2026-04-20', total: 10, success: 8, failure: 2 }]);
    const r = await service.getDashboard('org-1', '7d');
    expect(r.period).toBe('7d');
    expect(r.overview.totalExecutions).toBe(50);
    expect(r.overview.successRate).toBe(80);
    expect(r.overview.estimatedTimeSavedMin).toBe(200);
    expect(r.trend).toHaveLength(1);
    expect(r.usage.plan).toBe('free');
  });

  it('handles zero executions', async () => {
    setup({ total: 0, successCount: 0, avgDurationMs: 0 }, { total: 0, successCount: 0, avgDurationMs: 0 }, []);
    const r = await service.getDashboard('org-1', '7d');
    expect(r.overview.successRate).toBe(0);
    expect(r.trend).toEqual([]);
  });

  it('uses 30d', async () => {
    setup({ total: 100, successCount: 90, avgDurationMs: 200 }, { total: 80, successCount: 70, avgDurationMs: 220 }, []);
    const r = await service.getDashboard('org-1', '30d');
    expect(r.period).toBe('30d');
  });

  it('precision', async () => {
    setup({ total: 3, successCount: 2, avgDurationMs: 100 }, { total: 0, successCount: 0, avgDurationMs: 0 }, []);
    const r = await service.getDashboard('org-1', '7d');
    expect(r.overview.successRate).toBe(66.67);
  });

  it('delegates to BillingService', async () => {
    setup({ total: 0, successCount: 0, avgDurationMs: 0 }, { total: 0, successCount: 0, avgDurationMs: 0 }, []);
    await service.getDashboard('org-1', '7d');
    expect(mockBillingService.getUsage).toHaveBeenCalledWith('org-1');
  });

  it('maps usage', async () => {
    setup({ total: 0, successCount: 0, avgDurationMs: 0 }, { total: 0, successCount: 0, avgDurationMs: 0 }, []);
    const r = await service.getDashboard('org-1', '7d');
    expect(r.usage).toEqual({ plan: 'free', rules: { used: 3, limit: 5 }, executionsToday: { used: 42, limit: 100 }, integrations: { used: 1, limit: 2 } });
  });
});
