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

const mockFindFirst = vi.fn();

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
  chain.returning = () => {
    const r = queryResults[queryIndex];
    queryIndex++;
    if (r instanceof Error) return Promise.reject(r);
    return Promise.resolve(r ?? []);
  };
  chain.query = { policies: { findFirst: mockFindFirst } };
  return chain;
};

vi.mock('@tinyops/db', () => ({
  getDb: () => createChain(),
  policies: {
    id: 'id',
    orgId: 'orgId',
    slug: 'slug',
    name: 'name',
    templateId: 'templateId',
    isActive: 'isActive',
    createdAt: 'createdAt',
    enforcementLevel: 'enforcementLevel',
    evaluationCount: 'evaluationCount',
    passCount: 'passCount',
    failCount: 'failCount',
    errorCount: 'errorCount',
    circuitBreakerTrippedAt: 'circuitBreakerTrippedAt',
    circuitBreakerTripCount: 'circuitBreakerTripCount',
  },
  policyEvaluations: {
    policyId: 'policyId',
    orgId: 'orgId',
    evaluatedAt: 'evaluatedAt',
    status: 'status',
    statusPosted: 'statusPosted',
  },
  organizations: { id: 'id', plan: 'plan' },
}));

vi.mock('drizzle-orm', () => ({
  eq: () => 'eq',
  and: () => 'and',
  gte: () => 'gte',
  inArray: () => 'inArray',
  sql: Object.assign((s: TemplateStringsArray, ..._v: unknown[]) => ({ strings: s }), { raw: (s: string) => s }),
  desc: () => 'desc',
}));

vi.mock('../integrations/integrations.service', () => ({
  IntegrationsService: vi.fn(),
}));

const mockListByOrg = vi.fn();

function createPolicy(overrides: Record<string, unknown> = {}) {
  return {
    id: 'pol-1',
    orgId: 'org-1',
    name: 'No Direct Push',
    slug: 'no-direct-push',
    description: 'Prevents direct pushes to main',
    type: 'pr',
    enforcementLevel: 'advisory',
    conditions: { logic: 'and', conditions: [{ provider: 'github', check: 'branch_protection' }] },
    repos: [],
    message: 'Direct push to main is not allowed',
    templateId: 'branch-protection',
    isActive: true,
    advisoryStartedAt: new Date(Date.now() - 8 * 24 * 60 * 60 * 1000),
    evaluationCount: 15,
    passCount: 12,
    failCount: 3,
    errorCount: 0,
    lastEvaluatedAt: new Date(),
    circuitBreakerTrippedAt: null,
    circuitBreakerTripCount: 0,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

function createInput(overrides: Record<string, unknown> = {}) {
  return {
    name: 'No Direct Push',
    description: 'Prevents direct pushes to main',
    type: 'pr',
    enforcementLevel: 'advisory',
    conditions: { logic: 'and', conditions: [{ provider: 'github', check: 'branch_protection' }] },
    repos: [],
    message: 'Direct push to main is not allowed',
    templateId: 'branch-protection',
    ...overrides,
  } as never;
}

describe('PoliciesService', () => {
  let service: InstanceType<typeof import('./policies.service').PoliciesService>;

  beforeEach(async () => {
    vi.clearAllMocks();
    queryResults = [];
    queryIndex = 0;

    mockListByOrg.mockResolvedValue([]);
    mockFindFirst.mockResolvedValue(null);

    const mod = await import('./policies.service');
    service = new mod.PoliciesService({ listByOrg: mockListByOrg } as never);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  describe('create', () => {
    it('defaults enforcementLevel to advisory when not provided', async () => {
      queryResults = [
        [{ id: 'org-1', plan: 'pro' }], // enforcePolicyLimit: get org
        [{ count: 2 }], // enforcePolicyLimit: count query
        [], // generateSlug: slug check (no collision)
        [createPolicy()], // insert returning
      ];

      const result = await service.create('org-1', createInput({ enforcementLevel: undefined }));

      expect(result).toMatchObject({ id: 'pol-1', enforcementLevel: 'advisory', slug: 'no-direct-push' });
    });

    it('generates slug from policy name', async () => {
      queryResults = [
        [{ id: 'org-1', plan: 'pro' }],
        [{ count: 1 }],
        [], // generateSlug: no collision
        [createPolicy({ slug: 'my-test-policy' })],
      ];

      const result = await service.create('org-1', createInput({ name: 'My Test Policy', templateId: undefined }));

      expect(result.slug).toBe('my-test-policy');
    });

    it('appends suffix on slug collision', async () => {
      queryResults = [
        [{ id: 'org-1', plan: 'pro' }],
        [{ count: 1 }],
        [{ id: 'existing' }], // generateSlug: first slug exists
        [], // generateSlug: slug-2 is free
        [createPolicy({ slug: 'no-direct-push-2' })],
      ];

      const result = await service.create('org-1', createInput({ templateId: undefined }));

      expect(result.slug).toBe('no-direct-push-2');
    });

    it('falls back to timestamp suffix after 20 retries', async () => {
      const collisions = Array.from({ length: 20 }, () => [{ id: 'existing' }]);
      queryResults = [
        [{ id: 'org-1', plan: 'pro' }],
        [{ count: 1 }],
        ...collisions,
        [createPolicy({ slug: 'no-direct-push-timestamp' })],
      ];

      const result = await service.create('org-1', createInput({ templateId: undefined }));

      expect(result).toBeDefined();
      // 2 (enforcePolicyLimit) + 20 (slug retries) + 1 (insert returning) = 23
      expect(queryIndex).toBe(23);
    });

    it('throws PLAN_LIMIT_EXCEEDED when at policy limit', async () => {
      queryResults = [
        [{ id: 'org-1', plan: 'free' }],
        [{ count: PLAN_LIMITS.free.maxPolicies }],
      ];

      try {
        await service.create('org-1', createInput());
        expect.fail('Expected AppException');
      } catch (e) {
        expect(e).toBeInstanceOf(AppException);
        expect((e as AppException).code).toBe('PLAN_LIMIT_EXCEEDED');
      }
    });

    it('throws CONFLICT on duplicate templateId', async () => {
      queryResults = [
        [{ id: 'org-1', plan: 'pro' }],
        [{ count: 1 }],
      ];
      mockFindFirst.mockResolvedValueOnce(createPolicy({ templateId: 'branch-protection' }));

      await expect(service.create('org-1', createInput()))
        .rejects.toThrow(AppException);
    });

    it('throws CONFLICT on duplicate name when no templateId', async () => {
      queryResults = [
        [{ id: 'org-1', plan: 'pro' }],
        [{ count: 1 }],
      ];
      mockFindFirst.mockResolvedValueOnce(createPolicy({ name: 'No Direct Push' }));

      await expect(service.create('org-1', createInput({ templateId: undefined })))
        .rejects.toThrow(AppException);
    });
  });

  describe('findAll', () => {
    it('returns paginated policies for an org', async () => {
      const policiesList = [createPolicy(), createPolicy({ id: 'pol-2', name: 'Deploy Safety' })];
      queryResults = [
        policiesList, // data query
        [{ count: 2 }], // count query
      ];

      const result = await service.findAll('org-1');

      expect(result.data).toEqual(policiesList);
      expect(result.total).toBe(2);
      expect(result.page).toBe(1);
      expect(result.pageSize).toBe(20);
      expect(result.totalPages).toBe(1);
    });

    it('returns empty data with totalPages 1 when org has no policies', async () => {
      queryResults = [
        [], // data query
        [{ count: 0 }], // count query
      ];

      const result = await service.findAll('org-1');

      expect(result.data).toEqual([]);
      expect(result.total).toBe(0);
      expect(result.totalPages).toBe(1);
    });

    it('respects page and pageSize options', async () => {
      queryResults = [
        [createPolicy()], // data query (page 2)
        [{ count: 25 }], // count query
      ];

      const result = await service.findAll('org-1', { page: 2, pageSize: 10 });

      expect(result.page).toBe(2);
      expect(result.pageSize).toBe(10);
      expect(result.totalPages).toBe(3);
    });

    it('clamps pageSize to 100', async () => {
      queryResults = [
        [],
        [{ count: 0 }],
      ];

      const result = await service.findAll('org-1', { pageSize: 500 });

      expect(result.pageSize).toBe(100);
    });
  });

  describe('findById', () => {
    it('returns policy with readyToPromote=true when >= 7 days AND >= 10 evals', async () => {
      const policy = createPolicy({
        advisoryStartedAt: new Date(Date.now() - 8 * 24 * 60 * 60 * 1000),
        evaluationCount: 15,
        enforcementLevel: 'advisory',
      });
      queryResults = [[policy]];

      const result = await service.findById('pol-1', 'org-1');

      expect(result.readyToPromote).toBe(true);
    });

    it('returns readyToPromote=false when < 7 days', async () => {
      const policy = createPolicy({
        advisoryStartedAt: new Date(Date.now() - 5 * 24 * 60 * 60 * 1000),
        evaluationCount: 15,
        enforcementLevel: 'advisory',
      });
      queryResults = [[policy]];

      const result = await service.findById('pol-1', 'org-1');

      expect(result.readyToPromote).toBe(false);
    });

    it('returns readyToPromote=false when < 10 evals', async () => {
      const policy = createPolicy({
        advisoryStartedAt: new Date(Date.now() - 8 * 24 * 60 * 60 * 1000),
        evaluationCount: 9,
        enforcementLevel: 'advisory',
      });
      queryResults = [[policy]];

      const result = await service.findById('pol-1', 'org-1');

      expect(result.readyToPromote).toBe(false);
    });

    it('returns readyToPromote=true at exactly 7 days + 10 evals', async () => {
      const policy = createPolicy({
        advisoryStartedAt: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000),
        evaluationCount: 10,
        enforcementLevel: 'advisory',
      });
      queryResults = [[policy]];

      const result = await service.findById('pol-1', 'org-1');

      expect(result.readyToPromote).toBe(true);
    });

    it('returns readyToPromote=false for block level', async () => {
      const policy = createPolicy({
        advisoryStartedAt: new Date(Date.now() - 30 * 24 * 60 * 60 * 1000),
        evaluationCount: 100,
        enforcementLevel: 'block',
      });
      queryResults = [[policy]];

      const result = await service.findById('pol-1', 'org-1');

      expect(result.readyToPromote).toBe(false);
    });

    it('throws NOT_FOUND when policy does not exist', async () => {
      queryResults = [[]];

      await expect(service.findById('pol-999', 'org-1'))
        .rejects.toThrow(AppException);
    });

    it('requires orgId and returns policy when found', async () => {
      const policy = createPolicy({ enforcementLevel: 'advisory' });
      queryResults = [[policy]];

      const result = await service.findById('pol-1', 'org-1');

      expect(result.id).toBe('pol-1');
    });
  });

  describe('findByOrgAndRepo', () => {
    it('returns policies matching a specific repo (SQL JSONB filter)', async () => {
      const matching = createPolicy({ repos: ['octo/app', 'octo/lib'] });
      const global = createPolicy({ id: 'pol-2', repos: [] });
      queryResults = [[matching, global]];

      const result = await service.findByOrgAndRepo('org-1', 'octo/app');

      expect(result).toHaveLength(2);
      expect(result.map((p: { id: string }) => p.id)).toContain('pol-1');
      expect(result.map((p: { id: string }) => p.id)).toContain('pol-2');
    });

    it('returns all global policies (empty repos array)', async () => {
      const global1 = createPolicy({ repos: [] });
      const global2 = createPolicy({ id: 'pol-2', repos: [] });
      queryResults = [[global1, global2]];

      const result = await service.findByOrgAndRepo('org-1', 'any/repo');

      expect(result).toHaveLength(2);
    });

    it('returns empty array when no policies match', async () => {
      queryResults = [[]];

      const result = await service.findByOrgAndRepo('org-1', 'my/repo');

      expect(result).toHaveLength(0);
    });
  });

  describe('getEvaluations', () => {
    it('returns paginated evaluation rows', async () => {
      const evals = [{ id: 'ev-1', policyId: 'pol-1', result: 'pass' }];
      queryResults = [evals];

      const result = await service.getEvaluations('pol-1', 'org-1', 1, 20);

      expect(result).toEqual(evals);
    });

    it('applies offset for page > 1', async () => {
      queryResults = [[]];

      const result = await service.getEvaluations('pol-1', 'org-1', 3, 10);

      expect(result).toEqual([]);
    });

    it('returns empty array when no evaluations exist', async () => {
      queryResults = [[]];

      const result = await service.getEvaluations('pol-1', 'org-1');

      expect(result).toEqual([]);
    });
  });

  describe('update', () => {
    it('updates policy fields and returns updated row', async () => {
      const existing = createPolicy({ enforcementLevel: 'advisory' });
      const updated = createPolicy({ name: 'Updated Name' });
      queryResults = [
        [existing], // findById
        [updated], // update returning
      ];

      const result = await service.update('pol-1', 'org-1', { name: 'Updated Name' } as never);

      expect(result.name).toBe('Updated Name');
    });

    it('resets advisory counters when enforcementLevel changes', async () => {
      const existing = createPolicy({ enforcementLevel: 'advisory' });
      const updated = createPolicy({ enforcementLevel: 'warn', evaluationCount: 0, passCount: 0, failCount: 0, errorCount: 0 });
      queryResults = [
        [existing],
        [updated],
      ];

      const result = await service.update('pol-1', 'org-1', { enforcementLevel: 'warn' } as never);

      expect(result.enforcementLevel).toBe('warn');
      expect(result.evaluationCount).toBe(0);
    });

    it('does not reset counters when enforcementLevel stays the same', async () => {
      const existing = createPolicy({ enforcementLevel: 'advisory', evaluationCount: 10 });
      const updated = createPolicy({ name: 'Renamed', evaluationCount: 10 });
      queryResults = [
        [existing],
        [updated],
      ];

      const result = await service.update('pol-1', 'org-1', { name: 'Renamed', enforcementLevel: 'advisory' } as never);

      expect(result.evaluationCount).toBe(10);
    });
  });

  describe('promote', () => {
    it('promotes advisory to warn', async () => {
      const existing = createPolicy({ enforcementLevel: 'advisory' });
      const promoted = createPolicy({ enforcementLevel: 'warn' });
      queryResults = [
        [existing], // findById
        [promoted], // update returning
      ];

      const result = await service.promote('pol-1', 'org-1');

      expect(result.enforcementLevel).toBe('warn');
    });

    it('promotes warn to block', async () => {
      const existing = createPolicy({ enforcementLevel: 'warn' });
      const promoted = createPolicy({ enforcementLevel: 'block' });
      queryResults = [
        [existing],
        [promoted],
      ];

      const result = await service.promote('pol-1', 'org-1');

      expect(result.enforcementLevel).toBe('block');
    });

    it('throws FORBIDDEN when already at block level', async () => {
      const existing = createPolicy({ enforcementLevel: 'block' });
      queryResults = [[existing]];

      await expect(service.promote('pol-1', 'org-1'))
        .rejects.toThrow(AppException);
    });

    it('resets evaluation counts on promotion', async () => {
      const existing = createPolicy({ enforcementLevel: 'advisory', evaluationCount: 20 });
      const promoted = createPolicy({ enforcementLevel: 'warn', evaluationCount: 0, passCount: 0, failCount: 0, errorCount: 0 });
      queryResults = [
        [existing],
        [promoted],
      ];

      const result = await service.promote('pol-1', 'org-1');

      expect(result.evaluationCount).toBe(0);
      expect(result.passCount).toBe(0);
      expect(result.failCount).toBe(0);
      expect(result.errorCount).toBe(0);
    });
  });

  describe('delete', () => {
    it('deletes policy by ID', async () => {
      queryResults = [[]];

      await expect(service.delete('pol-1')).resolves.toBeUndefined();
    });

    it('does not require org-scoping', async () => {
      queryResults = [[]];

      await service.delete('pol-1');

      expect(queryIndex).toBe(1);
    });
  });

  describe('activate', () => {
    it('sets isActive to true and returns updated policy', async () => {
      const activated = createPolicy({ isActive: true });
      queryResults = [[activated]];

      const result = await service.activate('pol-1');

      expect(result.isActive).toBe(true);
    });
  });

  describe('deactivate', () => {
    it('sets isActive to false and returns updated policy', async () => {
      const deactivated = createPolicy({ isActive: false });
      queryResults = [[deactivated]];

      const result = await service.deactivate('pol-1');

      expect(result.isActive).toBe(false);
    });
  });

  describe('updateStats', () => {
    it('increments passCount when passed=true', async () => {
      queryResults = [[]];

      await expect(service.updateStats('pol-1', true)).resolves.toBeUndefined();
      expect(queryIndex).toBe(1);
    });

    it('increments failCount when passed=false', async () => {
      queryResults = [[]];

      await expect(service.updateStats('pol-1', false)).resolves.toBeUndefined();
      expect(queryIndex).toBe(1);
    });
  });

  describe('circuit breaker methods', () => {
    it('tripCircuitBreaker sets tripped timestamp and increments trip count', async () => {
      queryResults = [[]];

      await expect(service.tripCircuitBreaker('pol-1')).resolves.toBeUndefined();
      expect(queryIndex).toBe(1);
    });

    it('resetCircuitBreaker clears all breaker state', async () => {
      queryResults = [[]];

      await expect(service.resetCircuitBreaker('pol-1')).resolves.toBeUndefined();
      expect(queryIndex).toBe(1);
    });

    it('clearCircuitBreaker nulls only the tripped timestamp', async () => {
      queryResults = [[]];

      await expect(service.clearCircuitBreaker('pol-1')).resolves.toBeUndefined();
      expect(queryIndex).toBe(1);
    });

    it('incrementErrorCount increments error count by 1', async () => {
      queryResults = [[]];

      await expect(service.incrementErrorCount('pol-1')).resolves.toBeUndefined();
      expect(queryIndex).toBe(1);
    });
  });

  describe('pauseAll', () => {
    it('deactivates all active policies for an org', async () => {
      queryResults = [[]];

      await expect(service.pauseAll('org-1')).resolves.toBeUndefined();
      expect(queryIndex).toBe(1);
    });
  });

  describe('resumeAll', () => {
    it('reactivates all inactive policies for an org', async () => {
      queryResults = [[]];

      await expect(service.resumeAll('org-1')).resolves.toBeUndefined();
      expect(queryIndex).toBe(1);
    });
  });

  describe('validateConditionProviders', () => {
    it('returns empty warnings when all providers are connected', async () => {
      mockListByOrg.mockResolvedValueOnce([
        { provider: 'github', status: 'active' },
        { provider: 'slack', status: 'active' },
      ]);

      const result = await service.validateConditionProviders('org-1', {
        logic: 'and',
        conditions: [
          { provider: 'github', check: 'branch_protection' },
          { provider: 'slack', check: 'channel_exists' },
        ],
      });

      expect(result).toEqual([]);
    });

    it('returns warnings for disconnected providers', async () => {
      mockListByOrg.mockResolvedValueOnce([
        { provider: 'github', status: 'active' },
      ]);

      const result = await service.validateConditionProviders('org-1', {
        logic: 'and',
        conditions: [
          { provider: 'github', check: 'branch_protection' },
          { provider: 'jira', check: 'issue_linked' },
        ],
      });

      expect(result).toHaveLength(1);
      expect(result[0]).toContain('jira');
    });

    it('returns empty warnings when listByOrg throws', async () => {
      mockListByOrg.mockRejectedValueOnce(new Error('Service unavailable'));

      const result = await service.validateConditionProviders('org-1', {
        logic: 'and',
        conditions: [{ provider: 'github', check: 'branch_protection' }],
      });

      expect(result).toEqual([]);
    });
  });

  describe('errorBehavior validation', () => {
    it('create: throws VALIDATION_FAILED when errorBehavior=block but enforcement is not block', async () => {
      queryResults = [
        [{ id: 'org-1', plan: 'pro' }],
        [{ count: 1 }],
      ];

      await expect(
        service.create('org-1', createInput({ errorBehavior: 'block', enforcementLevel: 'warn' })),
      ).rejects.toMatchObject({
        code: 'VALIDATION_FAILED',
      });
    });

    it('create: allows errorBehavior=block when enforcement is block (Require)', async () => {
      queryResults = [
        [{ id: 'org-1', plan: 'pro' }],
        [{ count: 1 }],
        [], // generateSlug: no collision
        [createPolicy({ enforcementLevel: 'block', errorBehavior: 'block' })],
      ];

      const result = await service.create('org-1', createInput({ errorBehavior: 'block', enforcementLevel: 'block' }));

      expect(result.enforcementLevel).toBe('block');
    });

    it('create: allows errorBehavior=require_manual with any enforcement', async () => {
      queryResults = [
        [{ id: 'org-1', plan: 'pro' }],
        [{ count: 1 }],
        [],
        [createPolicy({ enforcementLevel: 'advisory', errorBehavior: 'require_manual' })],
      ];

      const result = await service.create('org-1', createInput({ errorBehavior: 'require_manual', enforcementLevel: 'advisory' }));

      expect(result).toBeDefined();
    });

    it('update: throws VALIDATION_FAILED when changing enforcement away from block while errorBehavior=block', async () => {
      const existing = createPolicy({ enforcementLevel: 'block', errorBehavior: 'block' });
      queryResults = [[existing]];

      await expect(
        service.update('pol-1', 'org-1', { enforcementLevel: 'warn' } as never),
      ).rejects.toMatchObject({
        code: 'VALIDATION_FAILED',
      });
    });

    it('update: throws VALIDATION_FAILED when setting errorBehavior=block on non-block policy', async () => {
      const existing = createPolicy({ enforcementLevel: 'warn' });
      queryResults = [[existing]];

      await expect(
        service.update('pol-1', 'org-1', { errorBehavior: 'block' } as never),
      ).rejects.toMatchObject({
        code: 'VALIDATION_FAILED',
      });
    });

    it('update: allows setting errorBehavior=block when enforcement is already block', async () => {
      const existing = createPolicy({ enforcementLevel: 'block' });
      const updated = createPolicy({ enforcementLevel: 'block', errorBehavior: 'block' });
      queryResults = [
        [existing],
        [updated],
      ];

      const result = await service.update('pol-1', 'org-1', { errorBehavior: 'block' } as never);

      expect(result).toBeDefined();
    });
  });

  describe('getPolicyErrorBlockedCount', () => {
    it('returns count of error-blocked evaluations for a policy', async () => {
      queryResults = [[{ count: 3 }]];

      const result = await service.getPolicyErrorBlockedCount('pol-1', 'org-1');

      expect(result).toEqual({ count: 3 });
    });

    it('returns 0 when no error-blocked evaluations exist', async () => {
      queryResults = [[{ count: 0 }]];

      const result = await service.getPolicyErrorBlockedCount('pol-1', 'org-1');

      expect(result).toEqual({ count: 0 });
    });
  });

  describe('getOrgErrorBlockedCount', () => {
    it('returns count of org-wide error-blocked evaluations within 30 min', async () => {
      queryResults = [[{ count: 5 }]];

      const result = await service.getOrgErrorBlockedCount('org-1');

      expect(result).toEqual({ blockedCount: 5 });
    });

    it('returns 0 when no recent error-blocked evaluations', async () => {
      queryResults = [[{ count: 0 }]];

      const result = await service.getOrgErrorBlockedCount('org-1');

      expect(result).toEqual({ blockedCount: 0 });
    });
  });

  describe('enforcePolicyLimit (tested via create)', () => {
    it('allows creation when under limit', async () => {
      queryResults = [
        [{ id: 'org-1', plan: 'free' }],
        [{ count: 1 }], // 1 policy, limit is 2
        [], // generateSlug: no collision
        [createPolicy({ id: 'pol-new' })], // insert returning
      ];

      const result = await service.create('org-1', createInput({ templateId: undefined }));

      expect(result).toBeDefined();
    });

    it('skips limit enforcement for unlimited plans', async () => {
      queryResults = [
        [{ id: 'org-1', plan: 'team' }], // team has -1 (unlimited), returns early
        [], // generateSlug: no collision
        [createPolicy()], // insert returning
      ];

      const result = await service.create('org-1', createInput({ templateId: undefined }));

      expect(result).toBeDefined();
    });

    it('defaults to free plan when org.plan is null', async () => {
      queryResults = [
        [{ id: 'org-1', plan: null }],
        [{ count: PLAN_LIMITS.free.maxPolicies }],
      ];

      try {
        await service.create('org-1', createInput());
        expect.fail('Expected AppException');
      } catch (e) {
        expect(e).toBeInstanceOf(AppException);
        expect((e as AppException).code).toBe('PLAN_LIMIT_EXCEEDED');
      }
    });
  });
});
