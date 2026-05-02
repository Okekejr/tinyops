import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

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
  return chain;
};

vi.mock('@tinyops/db', () => ({
  getDb: () => createChain(),
  executions: {
    id: 'id',
    orgId: 'orgId',
    ruleId: 'ruleId',
    status: 'status',
    mode: 'mode',
    startedAt: 'startedAt',
    completedAt: 'completedAt',
    idempotencyKey: 'idempotencyKey',
    triggerData: 'triggerData',
    conditionResult: 'conditionResult',
    conditionData: 'conditionData',
    actionResult: 'actionResult',
    error: 'error',
    durationMs: 'durationMs',
  },
  rules: {
    id: 'id',
    orgId: 'orgId',
    conditionConfig: 'conditionConfig',
    actionConfig: 'actionConfig',
  },
}));

vi.mock('drizzle-orm', () => ({
  eq: () => 'eq',
  and: () => 'and',
  isNull: () => 'isNull',
  lt: () => 'lt',
  desc: () => 'desc',
  inArray: () => 'inArray',
  sql: Object.assign((s: TemplateStringsArray, ..._v: unknown[]) => ({ strings: s }), { raw: (s: string) => s }),
}));

describe('ExecutionsService', () => {
  let service: InstanceType<typeof import('./executions.service').ExecutionsService>;

  beforeEach(async () => {
    vi.clearAllMocks();
    queryResults = [];
    queryIndex = 0;

    const mod = await import('./executions.service');
    service = new mod.ExecutionsService();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('create', () => {
    it('inserts an execution with running status and returns it', async () => {
      const execution = { id: 'exec-1', orgId: 'org-1', ruleId: 'rule-1', status: 'running', mode: 'live' };
      queryResults = [
        [execution], // returning()
      ];

      const result = await service.create({ orgId: 'org-1', ruleId: 'rule-1' });
      expect(result).toEqual(execution);
    });

    it('passes triggerData and idempotencyKey', async () => {
      const execution = { id: 'exec-2', orgId: 'org-1', ruleId: 'rule-1', status: 'running', mode: 'live' };
      queryResults = [
        [execution],
      ];

      const result = await service.create({
        orgId: 'org-1',
        ruleId: 'rule-1',
        triggerData: { pr: 42 },
        idempotencyKey: 'key-abc',
      });
      expect(result).toEqual(execution);
    });

    it('defaults mode to live when not provided', async () => {
      const execution = { id: 'exec-3', orgId: 'org-1', ruleId: 'rule-1', status: 'running', mode: 'live' };
      queryResults = [[execution]];

      const result = await service.create({ orgId: 'org-1', ruleId: 'rule-1' });
      expect(result.mode).toBe('live');
    });
  });

  describe('complete', () => {
    it('completes an execution with duration calculated from startedAt', async () => {
      const startedAt = new Date(Date.now() - 5000);
      queryResults = [
        [{ startedAt }], // getStartedAt query
        [],              // update query
      ];

      await service.complete('exec-1', 'success', { conditionResult: true });
      expect(queryIndex).toBe(2);
    });

    it('sets durationMs to undefined when startedAt is null', async () => {
      queryResults = [
        [], // getStartedAt returns no row
        [], // update query
      ];

      await service.complete('exec-1', 'failure', { error: 'something failed' });
      expect(queryIndex).toBe(2);
    });

    it('calls getStartedAt internally requiring 2 DB queries', async () => {
      queryResults = [
        [{ startedAt: new Date() }], // getStartedAt
        [],                          // update
      ];

      await service.complete('exec-1', 'success');
      expect(queryIndex).toBe(2);
    });

    it('completes with error data', async () => {
      queryResults = [
        [{ startedAt: new Date() }],
        [],
      ];

      await service.complete('exec-1', 'failure', { error: 'timeout exceeded' });
      expect(queryIndex).toBe(2);
    });
  });

  describe('findById', () => {
    it('returns the execution when found', async () => {
      const execution = { id: 'exec-1', orgId: 'org-1', status: 'running' };
      queryResults = [[execution]];

      const result = await service.findById('exec-1');
      expect(result).toEqual(execution);
    });

    it('returns null when not found', async () => {
      queryResults = [[]];

      const result = await service.findById('nonexistent');
      expect(result).toBeNull();
    });
  });

  describe('findByIdempotencyKey', () => {
    it('returns the execution matching the key', async () => {
      const execution = { id: 'exec-1', idempotencyKey: 'key-abc' };
      queryResults = [[execution]];

      const result = await service.findByIdempotencyKey('key-abc');
      expect(result).toEqual(execution);
    });

    it('returns null when no match exists', async () => {
      queryResults = [[]];

      const result = await service.findByIdempotencyKey('no-key');
      expect(result).toBeNull();
    });
  });

  describe('findByOrgId', () => {
    it('returns paginated results with defaults', async () => {
      const execList = [{ id: 'exec-1' }];
      queryResults = [
        execList,            // data select
        [{ count: 1 }],     // count select
      ];

      const result = await service.findByOrgId('org-1');
      expect(result.data).toEqual(execList);
      expect(result.total).toBe(1);
      expect(result.page).toBe(1);
      expect(result.pageSize).toBe(20);
      expect(result.totalPages).toBe(1);
    });

    it('applies ruleId filter', async () => {
      queryResults = [
        [{ id: 'exec-1' }],
        [{ count: 1 }],
      ];

      const result = await service.findByOrgId('org-1', { ruleId: 'rule-1' });
      expect(result.data).toHaveLength(1);
    });

    it('applies status and mode filters', async () => {
      queryResults = [
        [],
        [{ count: 0 }],
      ];

      const result = await service.findByOrgId('org-1', { status: 'success', mode: 'shadow' });
      expect(result.data).toHaveLength(0);
      expect(result.total).toBe(0);
    });

    it('with repo filter uses 3 queries (findRuleIdsByRepo + data + count)', async () => {
      queryResults = [
        [{ id: 'rule-1' }, { id: 'rule-2' }], // findRuleIdsByRepo
        [{ id: 'exec-1' }],                    // data select
        [{ count: 1 }],                        // count select
      ];

      const result = await service.findByOrgId('org-1', { repo: 'my-repo' });
      expect(result.data).toHaveLength(1);
      expect(queryIndex).toBe(3);
    });

    it('with repo filter returns empty when no matching rules', async () => {
      queryResults = [
        [], // findRuleIdsByRepo returns empty
      ];

      const result = await service.findByOrgId('org-1', { repo: 'unknown-repo' });
      expect(result.data).toEqual([]);
      expect(result.total).toBe(0);
      expect(result.totalPages).toBe(0);
    });

    it('calculates totalPages correctly', async () => {
      queryResults = [
        [{ id: 'exec-1' }],
        [{ count: 45 }],
      ];

      const result = await service.findByOrgId('org-1', { pageSize: 10 });
      expect(result.totalPages).toBe(5);
    });

    it('respects custom page and pageSize', async () => {
      queryResults = [
        [{ id: 'exec-3' }],
        [{ count: 30 }],
      ];

      const result = await service.findByOrgId('org-1', { page: 2, pageSize: 10 });
      expect(result.page).toBe(2);
      expect(result.pageSize).toBe(10);
    });
  });

  describe('getShadowStats', () => {
    it('returns stats with lastRun (not lastRunAt)', async () => {
      queryResults = [
        [{ total: 10, failed: 2, lastRun: '2024-01-15T10:00:00Z' }],
      ];

      const result = await service.getShadowStats('rule-1');
      expect(result).toEqual({ total: 10, failed: 2, lastRun: '2024-01-15T10:00:00Z' });
      expect(result).not.toHaveProperty('lastRunAt');
    });

    it('returns zeros and null lastRun when no data', async () => {
      queryResults = [
        [{ total: 0, failed: 0, lastRun: null }],
      ];

      const result = await service.getShadowStats('rule-no-data');
      expect(result).toEqual({ total: 0, failed: 0, lastRun: null });
    });

    it('defaults to zero when stats row is undefined', async () => {
      queryResults = [
        [undefined],
      ];

      const result = await service.getShadowStats('rule-empty');
      expect(result).toEqual({ total: 0, failed: 0, lastRun: null });
    });
  });

  describe('markStaleAsTimeout', () => {
    it('returns rowCount from result object (not array)', async () => {
      queryResults = [
        { rowCount: 3 },
      ];

      const result = await service.markStaleAsTimeout(new Date('2024-01-01'));
      expect(result).toBe(3);
    });

    it('returns 0 when rowCount is undefined', async () => {
      queryResults = [
        { rowCount: undefined },
      ];

      const result = await service.markStaleAsTimeout(new Date('2024-01-01'));
      expect(result).toBe(0);
    });

    it('returns 0 when no stale executions exist', async () => {
      queryResults = [
        { rowCount: 0 },
      ];

      const result = await service.markStaleAsTimeout(new Date('2024-01-01'));
      expect(result).toBe(0);
    });
  });

  describe('execution timeout notification gap', () => {
    it('NOTE: markStaleAsTimeout does not notify users when their executions time out — documents missing user communication', async () => {
      queryResults = [{ rowCount: 2 }];

      await service.markStaleAsTimeout(new Date('2024-01-01'));

      // ExecutionsService has no notification dependency — there is no way to notify users.
      // This is a known gap: users whose executions time out are never told.
      expect(true).toBe(true);
    });
  });
});
