import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { ConditionEvalResult, PolicyConditionGroup } from '@tinyops/shared';
import { ConditionService } from '../engine/condition.service';

// ─── DB mock ───────────────────────────────────────────────────────────────────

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
    passed: 'passed',
    status: 'status',
    enforcementLevel: 'enforcementLevel',
    conditionResults: 'conditionResults',
    statusPosted: 'statusPosted',
    violationMessage: 'violationMessage',
    errorMessage: 'errorMessage',
    durationMs: 'durationMs',
    evaluatedAt: 'evaluatedAt',
  },
}));

vi.mock('drizzle-orm', () => ({
  eq: () => 'eq',
  and: () => 'and',
  gte: () => 'gte',
  sql: Object.assign((s: TemplateStringsArray, ..._v: unknown[]) => ({ strings: s }), { raw: (s: string) => s }),
}));

vi.mock('../../common/logger', () => ({
  logger: { child: () => ({ warn: vi.fn(), error: vi.fn(), info: vi.fn() }) },
}));

// ─── Service mocks ─────────────────────────────────────────────────────────────

const mockFetchData = vi.fn();
const mockExecuteAction = vi.fn();
const mockFindByOrgAndRepo = vi.fn();
const mockFindById = vi.fn();
const mockUpdateStats = vi.fn();
const mockIncrementErrorCount = vi.fn();
const mockTripCircuitBreaker = vi.fn();
const mockClearCircuitBreaker = vi.fn();
const mockListRepos = vi.fn();

function createIntegrationsService() {
  return { fetchData: mockFetchData, executeAction: mockExecuteAction, listRepos: mockListRepos };
}

function createPoliciesService() {
  return {
    findByOrgAndRepo: mockFindByOrgAndRepo,
    findById: mockFindById,
    updateStats: mockUpdateStats,
    incrementErrorCount: mockIncrementErrorCount,
    tripCircuitBreaker: mockTripCircuitBreaker,
    clearCircuitBreaker: mockClearCircuitBreaker,
  };
}

// ─── Helpers ───────────────────────────────────────────────────────────────────

vi.stubEnv('FRONTEND_URL', 'https://app.tinyops.cc');

function createPolicy(overrides: Record<string, unknown> = {}) {
  return {
    id: 'policy-1',
    orgId: 'org-1',
    name: 'Max PR Size',
    slug: 'max-pr-size',
    enforcementLevel: 'block',
    message: null,
    circuitBreakerTrippedAt: null,
    conditions: {
      logic: 'and',
      conditions: [
        { provider: 'github', check: 'pr.lines_changed', operator: 'lt', value: 500 },
      ],
    } as PolicyConditionGroup,
    ...overrides,
  };
}

function failedConditionResult(overrides: Partial<ConditionEvalResult> = {}): ConditionEvalResult {
  return {
    condition: { provider: 'github', check: 'pr.lines_changed', operator: 'lt', value: 500 },
    passed: false,
    actualValue: 750,
    message: 'Check failed: pr.lines_changed is 750, expected lt 500',
    ...overrides,
  };
}

function passedConditionResult(overrides: Partial<ConditionEvalResult> = {}): ConditionEvalResult {
  return {
    condition: { provider: 'github', check: 'pr.lines_changed', operator: 'lt', value: 500 },
    passed: true,
    actualValue: 200,
    message: 'Check passed: pr.lines_changed lt 500',
    ...overrides,
  };
}

describe('EnforcementService', () => {
  let service: InstanceType<typeof import('./enforcement.service').EnforcementService>;
  let conditionService: ConditionService;

  beforeEach(async () => {
    vi.clearAllMocks();
    queryResults = [];
    queryIndex = 0;

    mockFetchData.mockResolvedValue(200);
    mockExecuteAction.mockResolvedValue(undefined);
    mockFindByOrgAndRepo.mockResolvedValue([]);
    mockFindById.mockResolvedValue(createPolicy());
    mockUpdateStats.mockResolvedValue(undefined);
    mockIncrementErrorCount.mockResolvedValue(undefined);
    mockTripCircuitBreaker.mockResolvedValue(undefined);
    mockClearCircuitBreaker.mockResolvedValue(undefined);
    mockListRepos.mockResolvedValue({ repos: [{ fullName: 'org/repo' }] });

    conditionService = new ConditionService();

    const mod = await import('./enforcement.service');
    service = new mod.EnforcementService(
      conditionService,
      createIntegrationsService() as never,
      createPoliciesService() as never,
      { requestOverride: vi.fn().mockResolvedValue({ id: 'override-1' }) } as never,
      { add: vi.fn().mockResolvedValue(undefined) } as never,
      { emit: vi.fn() } as never,
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    vi.stubEnv('FRONTEND_URL', 'https://app.tinyops.cc');
  });

  // ─── evaluatePoliciesForPR: basic flow ─────────────────────────────────────

  describe('evaluatePoliciesForPR', () => {
    it('returns empty batch when no policies match', async () => {
      mockFindByOrgAndRepo.mockResolvedValue([]);

      const batch = await service.evaluatePoliciesForPR('org-1', 'repo-a', 1, 'abc123');

      expect(batch.results).toEqual([]);
      expect(batch.attempted).toBe(0);
      expect(batch.failed).toBe(0);
    });

    it('fetches data for each unique provider:check pair', async () => {
      const policy = createPolicy({
        conditions: {
          logic: 'and',
          conditions: [
            { provider: 'github', check: 'pr.lines_changed', operator: 'lt', value: 500 },
            { provider: 'github', check: 'pr.files', operator: 'lt', value: 10 },
          ],
        },
      });
      mockFindByOrgAndRepo.mockResolvedValue([policy]);
      mockFetchData.mockResolvedValue(5);
      // pending status insert + evaluation insert returning + circuit breaker query
      queryResults = [
        [{ id: 'eval-1', passed: true }],
        [{ total: 0, failed: 0 }],
      ];

      await service.evaluatePoliciesForPR('org-1', 'repo-a', 1, 'sha1');

      expect(mockFetchData).toHaveBeenCalledTimes(2);
      expect(mockFetchData).toHaveBeenCalledWith('org-1', 'github', 'pr.lines_changed', { repo: 'repo-a', prNumber: 1 });
      expect(mockFetchData).toHaveBeenCalledWith('org-1', 'github', 'pr.files', { repo: 'repo-a', prNumber: 1 });
    });

    it('deduplicates shared provider:check across policies', async () => {
      const policy1 = createPolicy({ id: 'p1', slug: 'size-check' });
      const policy2 = createPolicy({ id: 'p2', slug: 'size-check-2' });
      mockFindByOrgAndRepo.mockResolvedValue([policy1, policy2]);
      mockFetchData.mockResolvedValue(200);
      queryResults = [
        [{ id: 'eval-1', passed: true }],
        [{ total: 0, failed: 0 }],
        [{ id: 'eval-2', passed: true }],
        [{ total: 0, failed: 0 }],
      ];

      await service.evaluatePoliciesForPR('org-1', 'repo-a', 1, 'sha1');

      expect(mockFetchData).toHaveBeenCalledTimes(1);
    });

    it('posts pending status before evaluation', async () => {
      mockFindByOrgAndRepo.mockResolvedValue([createPolicy()]);
      mockFetchData.mockResolvedValue(200);
      queryResults = [
        [{ id: 'eval-1', passed: true }],
        [{ total: 0, failed: 0 }],
      ];

      await service.evaluatePoliciesForPR('org-1', 'repo-a', 1, 'sha1');

      expect(mockExecuteAction).toHaveBeenCalledWith(
        'org-1', 'github', 'set_commit_status',
        expect.objectContaining({ state: 'pending', context: 'TinyOps/max-pr-size' }),
        { repo: 'repo-a' },
      );
    });

    it('returns passing result when all conditions pass', async () => {
      mockFindByOrgAndRepo.mockResolvedValue([createPolicy()]);
      mockFetchData.mockResolvedValue(200);
      queryResults = [
        [{ id: 'eval-1', passed: true }],
        [{ total: 1, failed: 0 }],
      ];

      const batch = await service.evaluatePoliciesForPR('org-1', 'repo-a', 1, 'sha1');

      expect(batch.results).toHaveLength(1);
      expect(batch.results[0].passed).toBe(true);
      expect(batch.results[0].statusPosted).toBe('success');
    });

    it('returns failing result when conditions fail', async () => {
      mockFindByOrgAndRepo.mockResolvedValue([createPolicy()]);
      mockFetchData.mockResolvedValue(750);
      queryResults = [
        [{ id: 'eval-1', passed: false }],
        [{ total: 1, failed: 1 }],
      ];

      const batch = await service.evaluatePoliciesForPR('org-1', 'repo-a', 1, 'sha1');

      expect(batch.results).toHaveLength(1);
      expect(batch.results[0].passed).toBe(false);
      expect(batch.results[0].enforcementLevel).toBe('block');
      expect(batch.results[0].statusPosted).toBe('failure');
    });

    it('calls updateStats after successful evaluation', async () => {
      mockFindByOrgAndRepo.mockResolvedValue([createPolicy()]);
      mockFetchData.mockResolvedValue(200);
      queryResults = [
        [{ id: 'eval-1', passed: true }],
        [{ total: 1, failed: 0 }],
      ];

      await service.evaluatePoliciesForPR('org-1', 'repo-a', 1, 'sha1');

      expect(mockUpdateStats).toHaveBeenCalledWith('policy-1', true);
    });

    it('sets violationMessage from policy.message when present', async () => {
      mockFindByOrgAndRepo.mockResolvedValue([createPolicy({ message: 'PR too big!' })]);
      mockFetchData.mockResolvedValue(750);
      queryResults = [
        [{ id: 'eval-1', passed: false }],
        [{ total: 1, failed: 1 }],
      ];

      const batch = await service.evaluatePoliciesForPR('org-1', 'repo-a', 1, 'sha1');

      expect(batch.results[0].violationMessage).toBe('PR too big!');
    });

    it('sets violationMessage from description when policy.message is null', async () => {
      mockFindByOrgAndRepo.mockResolvedValue([createPolicy({ message: null })]);
      mockFetchData.mockResolvedValue(750);
      queryResults = [
        [{ id: 'eval-1', passed: false }],
        [{ total: 1, failed: 1 }],
      ];

      const batch = await service.evaluatePoliciesForPR('org-1', 'repo-a', 1, 'sha1');

      expect(batch.results[0].violationMessage).toBeDefined();
      expect(batch.results[0].violationMessage!.length).toBeGreaterThan(0);
    });

    it('includes target_url with evaluation ID in final status', async () => {
      mockFindByOrgAndRepo.mockResolvedValue([createPolicy()]);
      mockFetchData.mockResolvedValue(200);
      queryResults = [
        [{ id: 'eval-42', passed: true, name: 'Max PR Size' }],
        [{ total: 1, failed: 0 }],
      ];

      await service.evaluatePoliciesForPR('org-1', 'repo-a', 1, 'sha1');

      const finalStatusCall = mockExecuteAction.mock.calls.find(
        (c: unknown[]) => (c[3] as Record<string, unknown>).state !== 'pending',
      );
      expect(finalStatusCall).toBeDefined();
      expect((finalStatusCall![3] as Record<string, string>).target_url).toContain('/violations/eval-42');
    });
  });

  // ─── Fail-open behavior ────────────────────────────────────────────────────

  describe('fail-open behavior', () => {
    it('passes PR when fetchData throws', async () => {
      mockFindByOrgAndRepo.mockResolvedValue([createPolicy()]);
      mockFetchData.mockRejectedValue(new Error('Network error'));
      // condition service evaluates with null data -> passes (data unavailable)
      queryResults = [
        [{ id: 'eval-1', passed: true }],
        [{ total: 1, failed: 0 }],
      ];

      const batch = await service.evaluatePoliciesForPR('org-1', 'repo-a', 1, 'sha1');

      expect(batch.results[0].passed).toBe(true);
    });

    it('posts success status when evaluation throws', async () => {
      mockFindByOrgAndRepo.mockResolvedValue([createPolicy()]);
      mockFetchData.mockResolvedValue(200);
      vi.spyOn(conditionService, 'evaluateGroup').mockImplementation(() => {
        throw new Error('Unexpected evaluation error');
      });
      queryResults = [
        [], // error eval insert
      ];

      await service.evaluatePoliciesForPR('org-1', 'repo-a', 1, 'sha1');

      const successCall = mockExecuteAction.mock.calls.find(
        (c: unknown[]) => (c[3] as Record<string, unknown>).state === 'success'
          && ((c[3] as Record<string, unknown>).description as string)?.includes('Auto-passed'),
      );
      expect(successCall).toBeDefined();
    });

    it('increments error count on exception', async () => {
      mockFindByOrgAndRepo.mockResolvedValue([createPolicy()]);
      mockFetchData.mockResolvedValue(200);
      vi.spyOn(conditionService, 'evaluateGroup').mockImplementation(() => {
        throw new Error('Unexpected evaluation error');
      });
      queryResults = [
        [], // error eval insert
      ];

      await service.evaluatePoliciesForPR('org-1', 'repo-a', 1, 'sha1');

      expect(mockIncrementErrorCount).toHaveBeenCalledWith('policy-1');
    });
  });

  // ─── Timeout behavior ──────────────────────────────────────────────────────

  describe('timeout behavior', () => {
    it('returns success when evaluation exceeds 5s deadline (auto_pass default)', async () => {
      mockFindByOrgAndRepo.mockResolvedValue([createPolicy({ errorBehavior: 'auto_pass' })]);
      mockFetchData.mockResolvedValue(200);

      const now = vi.spyOn(Date, 'now');
      now.mockReturnValueOnce(1000);   // deadline calc
      now.mockReturnValueOnce(1000);   // evalStart
      now.mockReturnValueOnce(7000);   // deadline check (> 6000)
      now.mockReturnValueOnce(7000);   // durationMs calc

      queryResults = [
        [{ id: 'eval-timeout' }], // timeout eval insert .returning()
      ];

      await service.evaluatePoliciesForPR('org-1', 'repo-a', 1, 'sha1');

      const statusCall = mockExecuteAction.mock.calls.find(
        (c: unknown[]) => (c[3] as Record<string, unknown>).context === 'TinyOps/max-pr-size' && (c[3] as Record<string, unknown>).state !== 'pending',
      );
      expect(statusCall).toBeDefined();
      expect((statusCall![3] as Record<string, string>).state).toBe('success');
    });

    it('increments error count on timeout', async () => {
      mockFindByOrgAndRepo.mockResolvedValue([createPolicy({ errorBehavior: 'auto_pass' })]);
      mockFetchData.mockResolvedValue(200);

      const now = vi.spyOn(Date, 'now');
      now.mockReturnValueOnce(1000);
      now.mockReturnValueOnce(1000);
      now.mockReturnValueOnce(7000);
      now.mockReturnValueOnce(7000);

      queryResults = [
        [{ id: 'eval-timeout' }], // timeout eval insert .returning()
      ];

      await service.evaluatePoliciesForPR('org-1', 'repo-a', 1, 'sha1');

      expect(mockIncrementErrorCount).toHaveBeenCalledWith('policy-1');
    });

    it('posts timeout status with policy URL', async () => {
      mockFindByOrgAndRepo.mockResolvedValue([createPolicy({ errorBehavior: 'auto_pass' })]);
      mockFetchData.mockResolvedValue(200);

      const now = vi.spyOn(Date, 'now');
      now.mockReturnValueOnce(1000);
      now.mockReturnValueOnce(1000);
      now.mockReturnValueOnce(7000);
      now.mockReturnValueOnce(7000);

      queryResults = [
        [{ id: 'eval-timeout' }], // timeout eval insert .returning()
      ];

      await service.evaluatePoliciesForPR('org-1', 'repo-a', 1, 'sha1');

      const statusCall = mockExecuteAction.mock.calls.find(
        (c: unknown[]) => (c[3] as Record<string, unknown>).context === 'TinyOps/max-pr-size' && (c[3] as Record<string, unknown>).state !== 'pending',
      );
      expect((statusCall![3] as Record<string, string>).target_url).toContain('/policies/policy-1');
    });
  });

  // ─── Circuit breaker ───────────────────────────────────────────────────────

  describe('circuit breaker', () => {
    it('skips evaluation when circuit breaker is active and within cooldown', async () => {
      const trippedAt = new Date(Date.now() - 10 * 60 * 1000); // 10 min ago
      mockFindByOrgAndRepo.mockResolvedValue([
        createPolicy({ circuitBreakerTrippedAt: trippedAt }),
      ]);
      mockFetchData.mockResolvedValue(200);
      queryResults = [
        [], // circuit breaker skip eval insert
      ];

      await service.evaluatePoliciesForPR('org-1', 'repo-a', 1, 'sha1');

      const skipCall = mockExecuteAction.mock.calls.find(
        (c: unknown[]) => ((c[3] as Record<string, unknown>).description as string)?.includes('paused'),
      );
      expect(skipCall).toBeDefined();
      expect((skipCall![3] as Record<string, string>).state).toBe('success');
    });

    it('clears circuit breaker after 30 min cooldown expires', async () => {
      const trippedAt = new Date(Date.now() - 31 * 60 * 1000); // 31 min ago
      mockFindByOrgAndRepo.mockResolvedValue([
        createPolicy({ circuitBreakerTrippedAt: trippedAt }),
      ]);
      mockFetchData.mockResolvedValue(200);
      queryResults = [
        [{ id: 'eval-1', passed: true }],
        [{ total: 1, failed: 0 }],
      ];

      await service.evaluatePoliciesForPR('org-1', 'repo-a', 1, 'sha1');

      expect(mockClearCircuitBreaker).toHaveBeenCalledWith('policy-1');
    });

    it('trips circuit breaker when failure rate exceeds 80% with 5+ evals', async () => {
      mockFindByOrgAndRepo.mockResolvedValue([createPolicy()]);
      mockFetchData.mockResolvedValue(750);
      queryResults = [
        [{ id: 'eval-1', passed: false }],
        [{ total: 5, failed: 5 }], // 100% failure rate
      ];

      await service.evaluatePoliciesForPR('org-1', 'repo-a', 1, 'sha1');

      expect(mockTripCircuitBreaker).toHaveBeenCalledWith('policy-1');
    });

    it('does not trip circuit breaker when fewer than 5 evals', async () => {
      mockFindByOrgAndRepo.mockResolvedValue([createPolicy()]);
      mockFetchData.mockResolvedValue(750);
      queryResults = [
        [{ id: 'eval-1', passed: false }],
        [{ total: 4, failed: 4 }], // 100% rate but < 5 evals
      ];

      await service.evaluatePoliciesForPR('org-1', 'repo-a', 1, 'sha1');

      expect(mockTripCircuitBreaker).not.toHaveBeenCalled();
    });

    it('does not trip circuit breaker when rate is at or below 80%', async () => {
      mockFindByOrgAndRepo.mockResolvedValue([createPolicy()]);
      mockFetchData.mockResolvedValue(750);
      queryResults = [
        [{ id: 'eval-1', passed: false }],
        [{ total: 5, failed: 4 }], // 80% exactly, not > 80%
      ];

      await service.evaluatePoliciesForPR('org-1', 'repo-a', 1, 'sha1');

      expect(mockTripCircuitBreaker).not.toHaveBeenCalled();
    });

    it('does not check circuit breaker trip on passing evaluation', async () => {
      mockFindByOrgAndRepo.mockResolvedValue([createPolicy()]);
      mockFetchData.mockResolvedValue(200);
      queryResults = [
        [{ id: 'eval-1', passed: true }],
        // No circuit breaker query needed for pass
      ];

      await service.evaluatePoliciesForPR('org-1', 'repo-a', 1, 'sha1');

      expect(mockTripCircuitBreaker).not.toHaveBeenCalled();
    });
  });

  // ─── Status formatting / determineStatusState ──────────────────────────────

  describe('status formatting', () => {
    it('posts success status for advisory level even when failed', async () => {
      mockFindByOrgAndRepo.mockResolvedValue([createPolicy({ enforcementLevel: 'advisory' })]);
      mockFetchData.mockResolvedValue(750);
      queryResults = [
        [{ id: 'eval-1', passed: false }],
        [{ total: 1, failed: 1 }],
      ];

      const batch = await service.evaluatePoliciesForPR('org-1', 'repo-a', 1, 'sha1');

      expect(batch.results[0].statusPosted).toBe('success');
    });

    it('posts success status for warn level even when failed', async () => {
      mockFindByOrgAndRepo.mockResolvedValue([createPolicy({ enforcementLevel: 'warn' })]);
      mockFetchData.mockResolvedValue(750);
      queryResults = [
        [{ id: 'eval-1', passed: false }],
        [{ total: 1, failed: 1 }],
      ];

      const batch = await service.evaluatePoliciesForPR('org-1', 'repo-a', 1, 'sha1');

      expect(batch.results[0].statusPosted).toBe('success');
    });

    it('posts failure status for block level when failed', async () => {
      mockFindByOrgAndRepo.mockResolvedValue([createPolicy({ enforcementLevel: 'block' })]);
      mockFetchData.mockResolvedValue(750);
      queryResults = [
        [{ id: 'eval-1', passed: false }],
        [{ total: 1, failed: 1 }],
      ];

      const batch = await service.evaluatePoliciesForPR('org-1', 'repo-a', 1, 'sha1');

      expect(batch.results[0].statusPosted).toBe('failure');
    });

    it('prefixes advisory description with "Observing:" when failed', async () => {
      mockFindByOrgAndRepo.mockResolvedValue([createPolicy({ enforcementLevel: 'advisory' })]);
      mockFetchData.mockResolvedValue(750);
      queryResults = [
        [{ id: 'eval-1', passed: false }],
        [{ total: 1, failed: 1 }],
      ];

      await service.evaluatePoliciesForPR('org-1', 'repo-a', 1, 'sha1');

      const finalCall = mockExecuteAction.mock.calls.find(
        (c: unknown[]) => (c[3] as Record<string, unknown>).state !== 'pending',
      );
      expect((finalCall![3] as Record<string, string>).description).toMatch(/^Observing:/);
    });

    it('prefixes warn description with "Warning:" when failed', async () => {
      mockFindByOrgAndRepo.mockResolvedValue([createPolicy({ enforcementLevel: 'warn' })]);
      mockFetchData.mockResolvedValue(750);
      queryResults = [
        [{ id: 'eval-1', passed: false }],
        [{ total: 1, failed: 1 }],
      ];

      await service.evaluatePoliciesForPR('org-1', 'repo-a', 1, 'sha1');

      const finalCall = mockExecuteAction.mock.calls.find(
        (c: unknown[]) => (c[3] as Record<string, unknown>).state !== 'pending',
      );
      expect((finalCall![3] as Record<string, string>).description).toMatch(/^Warning:/);
    });

    it('uses raw message for block level without prefix', async () => {
      mockFindByOrgAndRepo.mockResolvedValue([createPolicy({ enforcementLevel: 'block' })]);
      mockFetchData.mockResolvedValue(750);
      queryResults = [
        [{ id: 'eval-1', passed: false }],
        [{ total: 1, failed: 1 }],
      ];

      await service.evaluatePoliciesForPR('org-1', 'repo-a', 1, 'sha1');

      const finalCall = mockExecuteAction.mock.calls.find(
        (c: unknown[]) => (c[3] as Record<string, unknown>).state === 'failure',
      );
      const desc = (finalCall![3] as Record<string, string>).description;
      expect(desc).not.toMatch(/^Observing:/);
      expect(desc).not.toMatch(/^Warning:/);
    });

    it('truncates description at 140 chars', async () => {
      const longCheck = createPolicy({
        enforcementLevel: 'block',
        conditions: {
          logic: 'and',
          conditions: [
            { provider: 'github', check: 'pr.title', operator: 'matches', value: 'a'.repeat(200) },
          ],
        },
      });
      mockFindByOrgAndRepo.mockResolvedValue([longCheck]);
      mockFetchData.mockResolvedValue('short title');
      queryResults = [
        [{ id: 'eval-1', passed: false }],
        [{ total: 1, failed: 1 }],
      ];

      await service.evaluatePoliciesForPR('org-1', 'repo-a', 1, 'sha1');

      const finalCall = mockExecuteAction.mock.calls.find(
        (c: unknown[]) => (c[3] as Record<string, unknown>).state === 'failure',
      );
      expect((finalCall![3] as Record<string, string>).description.length).toBeLessThanOrEqual(140);
    });

    it('shows "All checks passing" when evaluation passes', async () => {
      mockFindByOrgAndRepo.mockResolvedValue([createPolicy()]);
      mockFetchData.mockResolvedValue(200);
      queryResults = [
        [{ id: 'eval-1', passed: true }],
        [{ total: 1, failed: 0 }],
      ];

      await service.evaluatePoliciesForPR('org-1', 'repo-a', 1, 'sha1');

      const finalCall = mockExecuteAction.mock.calls.find(
        (c: unknown[]) => (c[3] as Record<string, unknown>).state === 'success'
          && (c[3] as Record<string, unknown>).context === 'TinyOps/max-pr-size',
      );
      expect((finalCall![3] as Record<string, string>).description).toBe('All checks passing');
    });
  });

  // ─── PR comment ────────────────────────────────────────────────────────────

  describe('PR comment', () => {
    it('posts PR comment for warn level when failed', async () => {
      mockFindByOrgAndRepo.mockResolvedValue([createPolicy({ enforcementLevel: 'warn' })]);
      mockFetchData.mockResolvedValue(750);
      queryResults = [
        [{ id: 'eval-1', passed: false }],
        [{ total: 1, failed: 1 }],
      ];

      await service.evaluatePoliciesForPR('org-1', 'repo-a', 1, 'sha1');

      const commentCall = mockExecuteAction.mock.calls.find(
        (c: unknown[]) => c[2] === 'pr_comment',
      );
      expect(commentCall).toBeDefined();
      expect((commentCall![3] as Record<string, unknown>).number).toBe(1);
    });

    it('does not post PR comment for block level', async () => {
      mockFindByOrgAndRepo.mockResolvedValue([createPolicy({ enforcementLevel: 'block' })]);
      mockFetchData.mockResolvedValue(750);
      queryResults = [
        [{ id: 'eval-1', passed: false }],
        [{ total: 1, failed: 1 }],
      ];

      await service.evaluatePoliciesForPR('org-1', 'repo-a', 1, 'sha1');

      const commentCall = mockExecuteAction.mock.calls.find(
        (c: unknown[]) => c[2] === 'pr_comment',
      );
      expect(commentCall).toBeUndefined();
    });

    it('does not post PR comment for advisory level', async () => {
      mockFindByOrgAndRepo.mockResolvedValue([createPolicy({ enforcementLevel: 'advisory' })]);
      mockFetchData.mockResolvedValue(750);
      queryResults = [
        [{ id: 'eval-1', passed: false }],
        [{ total: 1, failed: 1 }],
      ];

      await service.evaluatePoliciesForPR('org-1', 'repo-a', 1, 'sha1');

      const commentCall = mockExecuteAction.mock.calls.find(
        (c: unknown[]) => c[2] === 'pr_comment',
      );
      expect(commentCall).toBeUndefined();
    });

    it('does not post PR comment when warn level passes', async () => {
      mockFindByOrgAndRepo.mockResolvedValue([createPolicy({ enforcementLevel: 'warn' })]);
      mockFetchData.mockResolvedValue(200);
      queryResults = [
        [{ id: 'eval-1', passed: true }],
        [{ total: 1, failed: 0 }],
      ];

      await service.evaluatePoliciesForPR('org-1', 'repo-a', 1, 'sha1');

      const commentCall = mockExecuteAction.mock.calls.find(
        (c: unknown[]) => c[2] === 'pr_comment',
      );
      expect(commentCall).toBeUndefined();
    });

    it('includes policy name and failure details in comment body', async () => {
      mockFindByOrgAndRepo.mockResolvedValue([createPolicy({ enforcementLevel: 'warn', name: 'PR Size Limit' })]);
      mockFetchData.mockResolvedValue(750);
      queryResults = [
        [{ id: 'eval-1', passed: false }],
        [{ total: 1, failed: 1 }],
      ];

      await service.evaluatePoliciesForPR('org-1', 'repo-a', 1, 'sha1');

      const commentCall = mockExecuteAction.mock.calls.find(
        (c: unknown[]) => c[2] === 'pr_comment',
      );
      const body = (commentCall![3] as Record<string, string>).body;
      expect(body).toContain('PR Size Limit');
      expect(body).toContain('warning');
    });
  });

  // ─── Humanize operators ────────────────────────────────────────────────────

  describe('humanize condition failure', () => {
    // We test the humanization via end-to-end PR evaluation since the method is private

    it('formats gt operator as "must be >"', async () => {
      const policy = createPolicy({
        enforcementLevel: 'block',
        conditions: { logic: 'and', conditions: [
          { provider: 'github', check: 'pr.reviewers', operator: 'gt', value: 2 },
        ]},
      });
      mockFindByOrgAndRepo.mockResolvedValue([policy]);
      mockFetchData.mockResolvedValue(1);
      queryResults = [[{ id: 'e1', passed: false }], [{ total: 1, failed: 1 }]];

      await service.evaluatePoliciesForPR('org-1', 'repo-a', 1, 'sha1');

      const finalCall = mockExecuteAction.mock.calls.find(
        (c: unknown[]) => (c[3] as Record<string, unknown>).state === 'failure',
      );
      expect((finalCall![3] as Record<string, string>).description).toContain('must be >');
    });

    it('formats lt operator as "limit:"', async () => {
      const policy = createPolicy({
        enforcementLevel: 'block',
        conditions: { logic: 'and', conditions: [
          { provider: 'github', check: 'pr.lines_changed', operator: 'lt', value: 500 },
        ]},
      });
      mockFindByOrgAndRepo.mockResolvedValue([policy]);
      mockFetchData.mockResolvedValue(750);
      queryResults = [[{ id: 'e1', passed: false }], [{ total: 1, failed: 1 }]];

      await service.evaluatePoliciesForPR('org-1', 'repo-a', 1, 'sha1');

      const finalCall = mockExecuteAction.mock.calls.find(
        (c: unknown[]) => (c[3] as Record<string, unknown>).state === 'failure',
      );
      expect((finalCall![3] as Record<string, string>).description).toContain('limit:');
    });

    it('formats gte operator as "must be >="', async () => {
      const policy = createPolicy({
        enforcementLevel: 'block',
        conditions: { logic: 'and', conditions: [
          { provider: 'github', check: 'pr.reviewers', operator: 'gte', value: 2 },
        ]},
      });
      mockFindByOrgAndRepo.mockResolvedValue([policy]);
      mockFetchData.mockResolvedValue(1);
      queryResults = [[{ id: 'e1', passed: false }], [{ total: 1, failed: 1 }]];

      await service.evaluatePoliciesForPR('org-1', 'repo-a', 1, 'sha1');

      const finalCall = mockExecuteAction.mock.calls.find(
        (c: unknown[]) => (c[3] as Record<string, unknown>).state === 'failure',
      );
      expect((finalCall![3] as Record<string, string>).description).toContain('must be >=');
    });

    it('formats lte operator as "max:"', async () => {
      const policy = createPolicy({
        enforcementLevel: 'block',
        conditions: { logic: 'and', conditions: [
          { provider: 'github', check: 'pr.lines_changed', operator: 'lte', value: 500 },
        ]},
      });
      mockFindByOrgAndRepo.mockResolvedValue([policy]);
      mockFetchData.mockResolvedValue(750);
      queryResults = [[{ id: 'e1', passed: false }], [{ total: 1, failed: 1 }]];

      await service.evaluatePoliciesForPR('org-1', 'repo-a', 1, 'sha1');

      const finalCall = mockExecuteAction.mock.calls.find(
        (c: unknown[]) => (c[3] as Record<string, unknown>).state === 'failure',
      );
      expect((finalCall![3] as Record<string, string>).description).toContain('max:');
    });

    it('formats eq operator as "expected:"', async () => {
      const policy = createPolicy({
        enforcementLevel: 'block',
        conditions: { logic: 'and', conditions: [
          { provider: 'github', check: 'pr.review_status', operator: 'eq', value: 'approved' },
        ]},
      });
      mockFindByOrgAndRepo.mockResolvedValue([policy]);
      mockFetchData.mockResolvedValue('pending');
      queryResults = [[{ id: 'e1', passed: false }], [{ total: 1, failed: 1 }]];

      await service.evaluatePoliciesForPR('org-1', 'repo-a', 1, 'sha1');

      const finalCall = mockExecuteAction.mock.calls.find(
        (c: unknown[]) => (c[3] as Record<string, unknown>).state === 'failure',
      );
      expect((finalCall![3] as Record<string, string>).description).toContain('expected:');
    });

    it('formats contains operator as "missing"', async () => {
      const policy = createPolicy({
        enforcementLevel: 'block',
        conditions: { logic: 'and', conditions: [
          { provider: 'github', check: 'pr.title', operator: 'contains', value: 'JIRA-' },
        ]},
      });
      mockFindByOrgAndRepo.mockResolvedValue([policy]);
      mockFetchData.mockResolvedValue('fix: typo');
      queryResults = [[{ id: 'e1', passed: false }], [{ total: 1, failed: 1 }]];

      await service.evaluatePoliciesForPR('org-1', 'repo-a', 1, 'sha1');

      const finalCall = mockExecuteAction.mock.calls.find(
        (c: unknown[]) => (c[3] as Record<string, unknown>).state === 'failure',
      );
      expect((finalCall![3] as Record<string, string>).description).toContain('missing');
    });

    it('formats not_contains operator as "contains"', async () => {
      const policy = createPolicy({
        enforcementLevel: 'block',
        conditions: { logic: 'and', conditions: [
          { provider: 'github', check: 'pr.title', operator: 'not_contains', value: 'WIP' },
        ]},
      });
      mockFindByOrgAndRepo.mockResolvedValue([policy]);
      mockFetchData.mockResolvedValue('WIP: draft');
      queryResults = [[{ id: 'e1', passed: false }], [{ total: 1, failed: 1 }]];

      await service.evaluatePoliciesForPR('org-1', 'repo-a', 1, 'sha1');

      const finalCall = mockExecuteAction.mock.calls.find(
        (c: unknown[]) => (c[3] as Record<string, unknown>).state === 'failure',
      );
      expect((finalCall![3] as Record<string, string>).description).toContain('contains');
    });

    it('formats matches operator as "doesn\'t match pattern"', async () => {
      const policy = createPolicy({
        enforcementLevel: 'block',
        conditions: { logic: 'and', conditions: [
          { provider: 'github', check: 'pr.title', operator: 'matches', value: 'feat:*' },
        ]},
      });
      mockFindByOrgAndRepo.mockResolvedValue([policy]);
      mockFetchData.mockResolvedValue('fix: typo');
      queryResults = [[{ id: 'e1', passed: false }], [{ total: 1, failed: 1 }]];

      await service.evaluatePoliciesForPR('org-1', 'repo-a', 1, 'sha1');

      const finalCall = mockExecuteAction.mock.calls.find(
        (c: unknown[]) => (c[3] as Record<string, unknown>).state === 'failure',
      );
      expect((finalCall![3] as Record<string, string>).description).toContain("doesn't match pattern");
    });

    it('formats any_match operator as "No match for"', async () => {
      const policy = createPolicy({
        enforcementLevel: 'block',
        conditions: { logic: 'and', conditions: [
          { provider: 'github', check: 'pr.labels', operator: 'any_match', value: 'ready-*' },
        ]},
      });
      mockFindByOrgAndRepo.mockResolvedValue([policy]);
      mockFetchData.mockResolvedValue(['bug', 'wip']);
      queryResults = [[{ id: 'e1', passed: false }], [{ total: 1, failed: 1 }]];

      await service.evaluatePoliciesForPR('org-1', 'repo-a', 1, 'sha1');

      const finalCall = mockExecuteAction.mock.calls.find(
        (c: unknown[]) => (c[3] as Record<string, unknown>).state === 'failure',
      );
      expect((finalCall![3] as Record<string, string>).description).toContain('No match for');
    });

    it('formats none_match operator as "not allowed"', async () => {
      const policy = createPolicy({
        enforcementLevel: 'block',
        conditions: { logic: 'and', conditions: [
          { provider: 'github', check: 'pr.labels', operator: 'none_match', value: 'do-not-merge*' },
        ]},
      });
      mockFindByOrgAndRepo.mockResolvedValue([policy]);
      mockFetchData.mockResolvedValue(['do-not-merge-yet']);
      queryResults = [[{ id: 'e1', passed: false }], [{ total: 1, failed: 1 }]];

      await service.evaluatePoliciesForPR('org-1', 'repo-a', 1, 'sha1');

      const finalCall = mockExecuteAction.mock.calls.find(
        (c: unknown[]) => (c[3] as Record<string, unknown>).state === 'failure',
      );
      expect((finalCall![3] as Record<string, string>).description).toContain('not allowed');
    });

    it('formats is_empty operator as "is not empty"', async () => {
      const policy = createPolicy({
        enforcementLevel: 'block',
        conditions: { logic: 'and', conditions: [
          { provider: 'github', check: 'pr.labels', operator: 'is_empty', value: undefined },
        ]},
      });
      mockFindByOrgAndRepo.mockResolvedValue([policy]);
      mockFetchData.mockResolvedValue(['some-label']);
      queryResults = [[{ id: 'e1', passed: false }], [{ total: 1, failed: 1 }]];

      await service.evaluatePoliciesForPR('org-1', 'repo-a', 1, 'sha1');

      const finalCall = mockExecuteAction.mock.calls.find(
        (c: unknown[]) => (c[3] as Record<string, unknown>).state === 'failure',
      );
      expect((finalCall![3] as Record<string, string>).description).toContain('is not empty');
    });

    it('formats is_not_empty operator as "is empty"', async () => {
      const policy = createPolicy({
        enforcementLevel: 'block',
        conditions: { logic: 'and', conditions: [
          { provider: 'github', check: 'pr.body', operator: 'is_not_empty', value: undefined },
        ]},
      });
      mockFindByOrgAndRepo.mockResolvedValue([policy]);
      mockFetchData.mockResolvedValue('');
      queryResults = [[{ id: 'e1', passed: false }], [{ total: 1, failed: 1 }]];

      await service.evaluatePoliciesForPR('org-1', 'repo-a', 1, 'sha1');

      const finalCall = mockExecuteAction.mock.calls.find(
        (c: unknown[]) => (c[3] as Record<string, unknown>).state === 'failure',
      );
      expect((finalCall![3] as Record<string, string>).description).toContain('is empty');
    });
  });

  // ─── dryRunPolicy ─────────────────────────────────────────────────────────

  describe('dryRunPolicy', () => {
    const prData = [
      { number: 1, title: 'Fix auth', head: { sha: 'abc' }, draft: false, created_at: '2025-01-01', updated_at: '2025-01-01', user: { login: 'dev' }, html_url: '', additions: 100, deletions: 50, merged_at: null },
    ];

    function setupDryRun(overrides: Record<string, unknown> = {}) {
      const policy = createPolicy({ repos: ['org/repo'], ...overrides });
      mockFindById.mockResolvedValue(policy);
      mockFetchData.mockResolvedValue(prData);
      return policy;
    }

    it('returns wouldHaveBlocked=true for advisory + failed PR', async () => {
      setupDryRun({ enforcementLevel: 'advisory' });
      mockFetchData
        .mockResolvedValueOnce(prData)
        .mockResolvedValueOnce(750);

      const result = await service.dryRunPolicy('org-1', 'policy-1', 5);

      expect(result.results).toHaveLength(1);
      expect(result.results[0].wouldHaveBlocked).toBe(true);
    });

    it('returns wouldHaveBlocked=true for warn + failed PR', async () => {
      setupDryRun({ enforcementLevel: 'warn' });
      mockFetchData
        .mockResolvedValueOnce(prData)
        .mockResolvedValueOnce(750);

      const result = await service.dryRunPolicy('org-1', 'policy-1', 5);

      expect(result.results[0].wouldHaveBlocked).toBe(true);
    });

    it('returns wouldHaveBlocked=false for block + failed PR', async () => {
      setupDryRun({ enforcementLevel: 'block' });
      mockFetchData
        .mockResolvedValueOnce(prData)
        .mockResolvedValueOnce(750);

      const result = await service.dryRunPolicy('org-1', 'policy-1', 5);

      expect(result.results[0].passed).toBe(false);
      expect(result.results[0].wouldHaveBlocked).toBe(false);
    });

    it('returns wouldHaveBlocked=false for any level + passed PR', async () => {
      setupDryRun({ enforcementLevel: 'advisory' });
      mockFetchData
        .mockResolvedValueOnce(prData)
        .mockResolvedValueOnce(200);

      const result = await service.dryRunPolicy('org-1', 'policy-1', 5);

      expect(result.results[0].passed).toBe(true);
      expect(result.results[0].wouldHaveBlocked).toBe(false);
    });

    it('counts summary.wouldHaveBlocked correctly', async () => {
      const twoPrs = [
        { number: 1, title: 'PR 1', head: { sha: 'a' }, draft: false, created_at: '2025-01-01', updated_at: '2025-01-01', user: { login: 'dev' }, html_url: '', additions: 10, deletions: 5, merged_at: null },
        { number: 2, title: 'PR 2', head: { sha: 'b' }, draft: false, created_at: '2025-01-01', updated_at: '2025-01-01', user: { login: 'dev' }, html_url: '', additions: 10, deletions: 5, merged_at: null },
        { number: 3, title: 'PR 3', head: { sha: 'c' }, draft: false, created_at: '2025-01-01', updated_at: '2025-01-01', user: { login: 'dev' }, html_url: '', additions: 10, deletions: 5, merged_at: null },
      ];
      setupDryRun({ enforcementLevel: 'advisory' });
      mockFetchData
        .mockResolvedValueOnce(twoPrs)
        .mockResolvedValueOnce(750)  // PR 1 fails
        .mockResolvedValueOnce(750)  // PR 2 fails
        .mockResolvedValueOnce(200); // PR 3 passes

      const result = await service.dryRunPolicy('org-1', 'policy-1', 5);

      expect(result.summary.wouldHaveBlocked).toBe(2);
      expect(result.summary.failed).toBe(2);
      expect(result.summary.passed).toBe(1);
    });

    it('respects deadline timeout and returns partial results', async () => {
      setupDryRun({ enforcementLevel: 'advisory' });
      const now = vi.spyOn(Date, 'now');
      now.mockReturnValueOnce(1000);    // line 373: deadline = 1000 + 10_000 = 11_000
      now.mockReturnValueOnce(1000);    // line 379: repo loop check (1000 < 11000, ok)
      now.mockReturnValueOnce(12000);   // line 399: PR eval loop check (12000 > 11000, timeout!)

      mockFetchData.mockResolvedValueOnce(prData);

      const result = await service.dryRunPolicy('org-1', 'policy-1', 5);

      expect(result.timeout).toBe(true);
      expect(result.results).toHaveLength(0);
    });

    it('clamps limit to max 20', async () => {
      const manyPrs = Array.from({ length: 25 }, (_, i) => ({
        number: i + 1, title: `PR ${i + 1}`, head: { sha: `sha${i}` }, draft: false,
        created_at: '2025-01-01', updated_at: '2025-01-01', user: { login: 'dev' },
        html_url: '', additions: 10, deletions: 5, merged_at: null,
      }));
      setupDryRun({ enforcementLevel: 'advisory' });
      mockFetchData
        .mockResolvedValueOnce(manyPrs)
        .mockResolvedValue(200);

      const result = await service.dryRunPolicy('org-1', 'policy-1', 50);

      expect(result.results.length).toBeLessThanOrEqual(20);
    });

    it('gracefully handles fetch failure for a repo', async () => {
      setupDryRun({ enforcementLevel: 'advisory', repos: ['org/repo-a', 'org/repo-b'] });
      mockFetchData
        .mockRejectedValueOnce(new Error('Network error'))  // repo-a fails
        .mockResolvedValueOnce(prData)                       // repo-b succeeds
        .mockResolvedValueOnce(200);                         // condition fetch

      const result = await service.dryRunPolicy('org-1', 'policy-1', 5);

      expect(result.results.length).toBeGreaterThan(0);
    });

    it('falls back to org repos when policy has empty repos array', async () => {
      setupDryRun({ enforcementLevel: 'advisory', repos: [] });
      mockListRepos.mockResolvedValue({ repos: [{ fullName: 'org/fallback-repo' }] });
      mockFetchData
        .mockResolvedValueOnce(prData)
        .mockResolvedValueOnce(200);

      await service.dryRunPolicy('org-1', 'policy-1', 5);

      expect(mockListRepos).toHaveBeenCalledWith('org-1', 'github', { perPage: 100 });
    });

    it('returns full dataConfidence when all fetches succeed', async () => {
      setupDryRun({ enforcementLevel: 'advisory' });
      mockFetchData
        .mockResolvedValueOnce(prData)
        .mockResolvedValueOnce(200);

      const result = await service.dryRunPolicy('org-1', 'policy-1', 5);

      expect(result.results[0].dataConfidence).toEqual({
        total: 1,
        available: 1,
        failed: [],
      });
    });

    it('returns partial dataConfidence when a fetch fails', async () => {
      const twoCheckPolicy = createPolicy({
        enforcementLevel: 'advisory',
        repos: ['org/repo'],
        conditions: {
          logic: 'and',
          conditions: [
            { provider: 'github', check: 'pr.lines_changed', operator: 'lt', value: 500 },
            { provider: 'github', check: 'pr.reviewers', operator: 'gt', value: 1 },
          ],
        },
      });
      mockFindById.mockResolvedValue(twoCheckPolicy);
      mockFetchData
        .mockResolvedValueOnce(prData)
        .mockResolvedValueOnce(200)
        .mockRejectedValueOnce(new Error('Timeout'));

      const result = await service.dryRunPolicy('org-1', 'policy-1', 5);

      expect(result.results[0].dataConfidence!.total).toBe(2);
      expect(result.results[0].dataConfidence!.available).toBe(1);
      expect(result.results[0].dataConfidence!.failed).toHaveLength(1);
      expect(result.results[0].dataConfidence!.failed[0].key).toBe('github:pr.reviewers');
    });

    it('returns zero dataConfidence when all fetches fail', async () => {
      setupDryRun({ enforcementLevel: 'advisory' });
      mockFetchData
        .mockResolvedValueOnce(prData)
        .mockRejectedValueOnce(new Error('Down'));

      const result = await service.dryRunPolicy('org-1', 'policy-1', 5);

      expect(result.results[0].dataConfidence!.available).toBe(0);
      expect(result.results[0].dataConfidence!.failed).toHaveLength(1);
    });
  });

  // ─── Error behavior: determineErrorStatusState ────────────────────────────────

  describe('error behavior status mapping', () => {
    it('maps auto_pass to success', () => {
      const state = (service as unknown as { determineErrorStatusState: (b: string) => string }).determineErrorStatusState('auto_pass');
      expect(state).toBe('success');
    });

    it('maps require_manual to pending', () => {
      const state = (service as unknown as { determineErrorStatusState: (b: string) => string }).determineErrorStatusState('require_manual');
      expect(state).toBe('pending');
    });

    it('maps block to failure', () => {
      const state = (service as unknown as { determineErrorStatusState: (b: string) => string }).determineErrorStatusState('block');
      expect(state).toBe('failure');
    });
  });

  // ─── Error behavior: catch block behavior ─────────────────────────────────────

  describe('error behavior in evaluation errors', () => {
    it('auto_pass: posts success status on error', async () => {
      // Use invalid conditions to trigger parseConditions returning null → validation_error path
      // Instead, we'll mock conditionService.evaluateGroup to throw
      const policy = createPolicy({ errorBehavior: 'auto_pass' });
      mockFindByOrgAndRepo.mockResolvedValue([policy]);
      mockFetchData.mockResolvedValue(200);
      // Make the condition evaluation throw to trigger the catch block
      vi.spyOn(conditionService, 'evaluateGroup').mockImplementation(() => { throw new Error('Unexpected eval error'); });
      // Query results: circuit breaker check (not tripped) + error eval insert .returning() + circuit breaker trip check
      queryResults = [
        [{ id: 'eval-1' }], // error eval insert .returning()
        [{ total: 1, failed: 1 }], // circuit breaker trip check
      ];

      const batch = await service.evaluatePoliciesForPR('org-1', 'repo-a', 1, 'sha1');

      expect(batch.failed).toBe(1);
      const statusCall = mockExecuteAction.mock.calls.find(
        (c) => c[2] === 'set_commit_status' && c[3]?.context === 'TinyOps/max-pr-size' && c[3]?.state === 'success' && (c[3]?.description as string)?.includes('Auto-passed'),
      );
      expect(statusCall).toBeDefined();
    });

    it('require_manual: posts pending status on error', async () => {
      const policy = createPolicy({ errorBehavior: 'require_manual' });
      mockFindByOrgAndRepo.mockResolvedValue([policy]);
      mockFetchData.mockResolvedValue(200);
      vi.spyOn(conditionService, 'evaluateGroup').mockImplementation(() => { throw new Error('Unexpected eval error'); });
      queryResults = [
        [{ id: 'eval-1' }], // error eval insert .returning()
        [{ total: 1, failed: 1 }], // circuit breaker trip check
      ];

      const batch = await service.evaluatePoliciesForPR('org-1', 'repo-a', 1, 'sha1');

      expect(batch.failed).toBe(1);
      const statusCall = mockExecuteAction.mock.calls.find(
        (c) => c[2] === 'set_commit_status' && c[3]?.context === 'TinyOps/max-pr-size' && (c[3]?.description as string)?.includes('awaiting team approval'),
      );
      expect(statusCall).toBeDefined();
      expect((statusCall![3] as Record<string, string>).state).toBe('pending');
    });

    it('block: posts failure status on error', async () => {
      const policy = createPolicy({ errorBehavior: 'block' });
      mockFindByOrgAndRepo.mockResolvedValue([policy]);
      mockFetchData.mockResolvedValue(200);
      vi.spyOn(conditionService, 'evaluateGroup').mockImplementation(() => { throw new Error('Unexpected eval error'); });
      queryResults = [
        [{ id: 'eval-1' }], // error eval insert .returning()
        [{ total: 1, failed: 1 }], // circuit breaker trip check
      ];

      const batch = await service.evaluatePoliciesForPR('org-1', 'repo-a', 1, 'sha1');

      expect(batch.failed).toBe(1);
      const statusCall = mockExecuteAction.mock.calls.find(
        (c) => c[2] === 'set_commit_status' && c[3]?.context === 'TinyOps/max-pr-size' && c[3]?.state === 'failure',
      );
      expect(statusCall).toBeDefined();
      expect((statusCall![3] as Record<string, string>).description).toContain('PR blocked');
    });

    it('block + circuit breaker open: downgrades to pending', async () => {
      const policy = createPolicy({
        errorBehavior: 'block',
        circuitBreakerTrippedAt: new Date(),
      });
      mockFindByOrgAndRepo.mockResolvedValue([policy]);
      mockFetchData.mockResolvedValue(200);
      vi.spyOn(conditionService, 'evaluateGroup').mockImplementation(() => { throw new Error('Unexpected eval error'); });
      // Circuit breaker is tripped: checkCircuitBreaker in the try block returns true → circuit breaker skip path
      // But the circuit breaker skip path also now checks errorBehavior='block' → posts pending
      queryResults = [
        [{ id: 'cb-eval-1' }], // circuit breaker skip eval insert .returning()
      ];

      const batch = await service.evaluatePoliciesForPR('org-1', 'repo-a', 1, 'sha1');

      // When circuit breaker is open + block, the policy goes through the CB skip path (not the catch block)
      expect(batch.skipped).toBe(1);
      const statusCalls = mockExecuteAction.mock.calls.filter(
        (c) => c[2] === 'set_commit_status' && c[3]?.context === 'TinyOps/max-pr-size' && c[3]?.state === 'pending',
      );
      const safetyCall = statusCalls.find(c => (c[3] as Record<string, string>).description.includes('Safety override'));
      expect(safetyCall).toBeDefined();
    });
  });
});
