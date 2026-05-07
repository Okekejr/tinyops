import { describe, it, expect, vi, beforeEach } from 'vitest';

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
  chain.limit = terminalOrChain;
  chain.offset = terminalOrChain;
  chain.insert = terminalOrChain;
  chain.values = terminalOrChain;
  chain.returning = terminalOrChain;
  return chain;
};

vi.mock('@tinyops/db', () => ({
  getDb: () => createChain(),
  policyEvaluations: {
    id: 'id',
    orgId: 'orgId',
    policyId: 'policyId',
    repo: 'repo',
    prNumber: 'prNumber',
    sha: 'sha',
    status: 'status',
    evaluatedAt: 'evaluatedAt',
  },
  policyWebhookDeliveries: {
    orgId: 'orgId',
    repo: 'repo',
    prNumber: 'prNumber',
    receivedAt: 'receivedAt',
    evalStatus: 'evalStatus',
  },
  policies: {
    id: 'id',
    name: 'name',
    slug: 'slug',
    enforcementLevel: 'enforcementLevel',
  },
}));

vi.mock('drizzle-orm', () => ({
  eq: () => 'eq',
  and: () => 'and',
  gte: () => 'gte',
  lte: () => 'lte',
  ne: () => 'ne',
  asc: () => 'asc',
  desc: () => 'desc',
  inArray: () => 'inArray',
  sql: Object.assign(
    (s: TemplateStringsArray, ..._v: unknown[]) => ({ strings: s }),
    {
      raw: (s: string) => s,
      join: (values: unknown[], separator: unknown) => ({ values, separator }),
    }
  ),
}));

vi.mock('../../common/logger', () => ({
  logger: { child: () => ({ warn: vi.fn(), error: vi.fn(), info: vi.fn() }) },
}));

import { EnforcementGapService } from './enforcement-gap.service';

function makeFailure(overrides: Partial<{
  id: string;
  policyId: string;
  repo: string;
  prNumber: number;
  sha: string;
  status: string;
  evaluatedAt: Date;
}> = {}) {
  return {
    id: overrides.id ?? 'eval-1',
    policyId: overrides.policyId ?? 'policy-1',
    repo: overrides.repo ?? 'org/repo',
    prNumber: overrides.prNumber ?? 1,
    sha: overrides.sha ?? 'abc123',
    status: overrides.status ?? 'error',
    evaluatedAt: overrides.evaluatedAt ?? new Date('2026-01-01T10:00:00Z'),
  };
}

describe('EnforcementGapService', () => {
  let service: EnforcementGapService;

  beforeEach(() => {
    service = new EnforcementGapService();
    queryResults = [];
    queryIndex = 0;
  });

  describe('window grouping', () => {
    it('groups 3 failures within 5 min into 1 window', async () => {
      const base = new Date('2026-01-01T10:00:00Z');
      queryResults = [
        // failures query
        [
          makeFailure({ id: 'e1', evaluatedAt: base }),
          makeFailure({ id: 'e2', evaluatedAt: new Date(base.getTime() + 2 * 60_000) }),
          makeFailure({ id: 'e3', evaluatedAt: new Date(base.getTime() + 4 * 60_000) }),
        ],
        // policies lookup
        [{ id: 'policy-1', name: 'Test Policy', slug: 'test-policy', enforcementLevel: 'block' }],
        // batchFindGapEnds (returns all gap ends for all policies at once)
        [{ policyId: 'policy-1', evaluatedAt: new Date(base.getTime() + 10 * 60_000) }],
        // findAffectedPRs deliveries
        [],
      ];

      const result = await service.getAggregateGaps(
        'org-1',
        new Date('2026-01-01T00:00:00Z'),
        new Date('2026-01-02T00:00:00Z'),
      );

      expect(result.gaps).toHaveLength(1);
      expect(result.gaps[0].evaluationIds).toHaveLength(3);
    });

    it('splits failures 10 min apart into 2 separate windows', async () => {
      const base = new Date('2026-01-01T10:00:00Z');
      queryResults = [
        // failures query
        [
          makeFailure({ id: 'e1', evaluatedAt: base }),
          makeFailure({ id: 'e2', evaluatedAt: new Date(base.getTime() + 2 * 60_000) }),
          makeFailure({ id: 'e3', evaluatedAt: new Date(base.getTime() + 12 * 60_000) }),
        ],
        // policies lookup
        [{ id: 'policy-1', name: 'Test Policy', slug: 'test-policy', enforcementLevel: 'block' }],
        // batchFindGapEnds (returns gap ends for both windows at once)
        [
          { policyId: 'policy-1', evaluatedAt: new Date(base.getTime() + 6 * 60_000) },
          { policyId: 'policy-1', evaluatedAt: new Date(base.getTime() + 15 * 60_000) },
        ],
        // findAffectedPRs for first window
        [],
        // findAffectedPRs for second window
        [],
      ];

      const result = await service.getAggregateGaps(
        'org-1',
        new Date('2026-01-01T00:00:00Z'),
        new Date('2026-01-02T00:00:00Z'),
      );

      expect(result.gaps).toHaveLength(2);
    });
  });

  describe('cause detection', () => {
    it('majority circuit_breaker_skip → cause is circuit_breaker', async () => {
      const base = new Date('2026-01-01T10:00:00Z');
      queryResults = [
        [
          makeFailure({ id: 'e1', status: 'circuit_breaker_skip', evaluatedAt: base }),
          makeFailure({ id: 'e2', status: 'circuit_breaker_skip', evaluatedAt: new Date(base.getTime() + 60_000) }),
          makeFailure({ id: 'e3', status: 'error', evaluatedAt: new Date(base.getTime() + 120_000) }),
        ],
        [{ id: 'policy-1', name: 'Test Policy', slug: 'test-policy', enforcementLevel: 'block' }],
        [{ policyId: 'policy-1', evaluatedAt: new Date(base.getTime() + 10 * 60_000) }],
        [],
      ];

      const result = await service.getAggregateGaps(
        'org-1',
        new Date('2026-01-01T00:00:00Z'),
        new Date('2026-01-02T00:00:00Z'),
      );

      expect(result.gaps[0].cause).toBe('circuit_breaker');
    });

    it('majority timeout → cause is timeout_cluster', async () => {
      const base = new Date('2026-01-01T10:00:00Z');
      queryResults = [
        [
          makeFailure({ id: 'e1', status: 'timeout', evaluatedAt: base }),
          makeFailure({ id: 'e2', status: 'timeout', evaluatedAt: new Date(base.getTime() + 60_000) }),
          makeFailure({ id: 'e3', status: 'error', evaluatedAt: new Date(base.getTime() + 120_000) }),
        ],
        [{ id: 'policy-1', name: 'Test Policy', slug: 'test-policy', enforcementLevel: 'block' }],
        [{ policyId: 'policy-1', evaluatedAt: new Date(base.getTime() + 10 * 60_000) }],
        [],
      ];

      const result = await service.getAggregateGaps(
        'org-1',
        new Date('2026-01-01T00:00:00Z'),
        new Date('2026-01-02T00:00:00Z'),
      );

      expect(result.gaps[0].cause).toBe('timeout_cluster');
    });
  });

  describe('duration calculation', () => {
    it('calculates endedAt - startedAt', async () => {
      const base = new Date('2026-01-01T10:00:00Z');
      const end = new Date('2026-01-01T10:30:00Z');
      queryResults = [
        [makeFailure({ id: 'e1', evaluatedAt: base })],
        [{ id: 'policy-1', name: 'Test Policy', slug: 'test-policy', enforcementLevel: 'block' }],
        [{ policyId: 'policy-1', evaluatedAt: end }],
        [],
      ];

      const result = await service.getAggregateGaps(
        'org-1',
        new Date('2026-01-01T00:00:00Z'),
        new Date('2026-01-02T00:00:00Z'),
      );

      expect(result.gaps[0].durationMs).toBe(30 * 60_000);
      expect(result.gaps[0].endedAt).toBe(end.toISOString());
    });
  });

  describe('ongoing gap', () => {
    it('returns null endedAt and resolved=false when no success eval exists', async () => {
      const base = new Date('2026-01-01T10:00:00Z');
      queryResults = [
        [makeFailure({ id: 'e1', evaluatedAt: base })],
        [{ id: 'policy-1', name: 'Test Policy', slug: 'test-policy', enforcementLevel: 'block' }],
        [], // no gap end found
        [], // no affected PRs
      ];

      const result = await service.getAggregateGaps(
        'org-1',
        new Date('2026-01-01T00:00:00Z'),
        new Date('2026-01-02T00:00:00Z'),
      );

      expect(result.gaps[0].endedAt).toBeNull();
      expect(result.gaps[0].resolved).toBe(false);
    });
  });

  describe('affected PRs', () => {
    it('includes only deliveries within window timeframe', async () => {
      const base = new Date('2026-01-01T10:00:00Z');
      const end = new Date('2026-01-01T10:30:00Z');
      queryResults = [
        [makeFailure({ id: 'e1', evaluatedAt: base })],
        [{ id: 'policy-1', name: 'Test Policy', slug: 'test-policy', enforcementLevel: 'block' }],
        [{ policyId: 'policy-1', evaluatedAt: end }],
        // deliveries within window
        [
          { repo: 'org/repo', prNumber: 42, receivedAt: new Date('2026-01-01T10:15:00Z'), evalStatus: 'evaluation_failed' },
        ],
        // retroCheck query - no success found
        [],
      ];

      const result = await service.getAggregateGaps(
        'org-1',
        new Date('2026-01-01T00:00:00Z'),
        new Date('2026-01-02T00:00:00Z'),
      );

      expect(result.gaps[0].affectedPRs).toHaveLength(1);
      expect(result.gaps[0].affectedPRs[0].repo).toBe('org/repo');
      expect(result.gaps[0].affectedPRs[0].prNumber).toBe(42);
      expect(result.gaps[0].affectedPRs[0].prUrl).toBe('https://github.com/org/repo/pull/42');
    });
  });

  describe('retroCheck', () => {
    it('marks PR as retroChecked when success eval exists after gap', async () => {
      const base = new Date('2026-01-01T10:00:00Z');
      const end = new Date('2026-01-01T10:30:00Z');
      const retroTime = new Date('2026-01-01T11:00:00Z');
      queryResults = [
        [makeFailure({ id: 'e1', repo: 'org/repo', prNumber: 42, sha: 'abc123', evaluatedAt: base })],
        [{ id: 'policy-1', name: 'Test Policy', slug: 'test-policy', enforcementLevel: 'block' }],
        [{ policyId: 'policy-1', evaluatedAt: end }],
        [{ repo: 'org/repo', prNumber: 42, receivedAt: new Date('2026-01-01T10:15:00Z'), evalStatus: 'evaluation_failed' }],
        // retroCheck: batch query returns success eval
        [{ repo: 'org/repo', prNumber: 42, sha: 'abc123', evaluatedAt: retroTime }],
      ];

      const result = await service.getAggregateGaps(
        'org-1',
        new Date('2026-01-01T00:00:00Z'),
        new Date('2026-01-02T00:00:00Z'),
      );

      expect(result.gaps[0].affectedPRs[0].retroChecked).toBe(true);
      expect(result.gaps[0].affectedPRs[0].retroCheckedAt).toBe(retroTime.toISOString());
    });
  });

  describe('summary aggregation', () => {
    it('computes totals correctly across multiple gaps', async () => {
      const base = new Date('2026-01-01T10:00:00Z');
      queryResults = [
        // Two gaps from different policies
        [
          makeFailure({ id: 'e1', policyId: 'p1', evaluatedAt: base }),
          makeFailure({ id: 'e2', policyId: 'p2', evaluatedAt: new Date(base.getTime() + 60_000) }),
        ],
        // policies lookup
        [
          { id: 'p1', name: 'Policy 1', slug: 'p1', enforcementLevel: 'block' },
          { id: 'p2', name: 'Policy 2', slug: 'p2', enforcementLevel: 'warn' },
        ],
        // batchFindGapEnds for both policies
        [
          { policyId: 'p1', evaluatedAt: new Date(base.getTime() + 20 * 60_000) },
          { policyId: 'p2', evaluatedAt: new Date(base.getTime() + 15 * 60_000) },
        ],
        // deliveries for p1
        [{ repo: 'org/repo', prNumber: 1, receivedAt: new Date(base.getTime() + 5 * 60_000), evalStatus: 'evaluation_failed' }],
        // retroCheck for p1 PR
        [],
        // deliveries for p2
        [],
      ];

      const result = await service.getAggregateGaps(
        'org-1',
        new Date('2026-01-01T00:00:00Z'),
        new Date('2026-01-02T00:00:00Z'),
      );

      expect(result.summary.totalGaps).toBe(2);
      expect(result.summary.totalAffectedPRs).toBe(1);
      expect(result.summary.policiesAffected).toBe(2);
      expect(result.summary.longestGap).not.toBeNull();
    });
  });

  describe('pagination', () => {
    it('applies limit/offset to computed windows', async () => {
      const base = new Date('2026-01-01T10:00:00Z');
      queryResults = [
        [
          makeFailure({ id: 'e1', evaluatedAt: base }),
          makeFailure({ id: 'e2', evaluatedAt: new Date(base.getTime() + 12 * 60_000) }),
        ],
        [{ id: 'policy-1', name: 'Test Policy', slug: 'test-policy', enforcementLevel: 'block' }],
        // batchFindGapEnds for both windows
        [
          { policyId: 'policy-1', evaluatedAt: new Date(base.getTime() + 6 * 60_000) },
          { policyId: 'policy-1', evaluatedAt: new Date(base.getTime() + 18 * 60_000) },
        ],
        [],
        [],
      ];

      const result = await service.getAggregateGaps(
        'org-1',
        new Date('2026-01-01T00:00:00Z'),
        new Date('2026-01-02T00:00:00Z'),
        undefined,
        undefined,
        1,
        0,
      );

      expect(result.gaps).toHaveLength(1);
      expect(result.pagination.total).toBe(2);
      expect(result.pagination.limit).toBe(1);
    });
  });

  describe('empty result', () => {
    it('returns empty gaps and zero summary when no failures', async () => {
      queryResults = [[]]; // no failures found

      const result = await service.getAggregateGaps(
        'org-1',
        new Date('2026-01-01T00:00:00Z'),
        new Date('2026-01-02T00:00:00Z'),
      );

      expect(result.gaps).toHaveLength(0);
      expect(result.summary.totalGaps).toBe(0);
      expect(result.summary.totalGapDurationMs).toBe(0);
      expect(result.summary.totalAffectedPRs).toBe(0);
      expect(result.summary.longestGap).toBeNull();
    });
  });

  describe('gap ID stability', () => {
    it('produces same ID for same inputs', async () => {
      const base = new Date('2026-01-01T10:00:00Z');
      const setupResults = () => {
        queryResults = [
          [makeFailure({ id: 'eval-fixed-id', evaluatedAt: base })],
          [{ id: 'policy-1', name: 'Test Policy', slug: 'test-policy', enforcementLevel: 'block' }],
          [{ policyId: 'policy-1', evaluatedAt: new Date(base.getTime() + 10 * 60_000) }],
          [],
        ];
        queryIndex = 0;
      };

      setupResults();
      const result1 = await service.getAggregateGaps(
        'org-1',
        new Date('2026-01-01T00:00:00Z'),
        new Date('2026-01-02T00:00:00Z'),
      );

      service.invalidateCache('org-1');
      setupResults();
      const result2 = await service.getAggregateGaps(
        'org-1',
        new Date('2026-01-01T00:00:00Z'),
        new Date('2026-01-02T00:00:00Z'),
      );

      expect(result1.gaps[0].id).toBe(result2.gaps[0].id);
      expect(result1.gaps[0].id).toHaveLength(16);
    });
  });

  describe('caching', () => {
    it('returns cached results within TTL', async () => {
      const base = new Date('2026-01-01T10:00:00Z');
      queryResults = [
        [makeFailure({ id: 'e1', evaluatedAt: base })],
        [{ id: 'policy-1', name: 'Test Policy', slug: 'test-policy', enforcementLevel: 'block' }],
        [{ policyId: 'policy-1', evaluatedAt: new Date(base.getTime() + 10 * 60_000) }],
        [],
      ];

      const result1 = await service.getAggregateGaps(
        'org-1',
        new Date('2026-01-01T00:00:00Z'),
        new Date('2026-01-02T00:00:00Z'),
      );

      // Second call should use cache (queryIndex won't advance)
      const result2 = await service.getAggregateGaps(
        'org-1',
        new Date('2026-01-01T00:00:00Z'),
        new Date('2026-01-02T00:00:00Z'),
      );

      expect(result1.gaps[0].id).toBe(result2.gaps[0].id);
    });

    it('invalidateCache clears entries for org', async () => {
      const base = new Date('2026-01-01T10:00:00Z');
      queryResults = [
        [makeFailure({ id: 'e1', evaluatedAt: base })],
        [{ id: 'policy-1', name: 'Test Policy', slug: 'test-policy', enforcementLevel: 'block' }],
        [{ policyId: 'policy-1', evaluatedAt: new Date(base.getTime() + 10 * 60_000) }],
        [],
      ];

      await service.getAggregateGaps(
        'org-1',
        new Date('2026-01-01T00:00:00Z'),
        new Date('2026-01-02T00:00:00Z'),
      );

      service.invalidateCache('org-1');

      // After invalidation, next call needs fresh query results
      queryResults = [[]];
      queryIndex = 0;

      const result = await service.getAggregateGaps(
        'org-1',
        new Date('2026-01-01T00:00:00Z'),
        new Date('2026-01-02T00:00:00Z'),
      );

      expect(result.gaps).toHaveLength(0);
    });
  });
});
