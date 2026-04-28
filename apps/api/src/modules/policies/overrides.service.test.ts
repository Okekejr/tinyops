import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NotFoundException, ForbiddenException, ConflictException } from '@nestjs/common';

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
  const self = () => chain;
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

  chain.select = self;
  chain.from = self;
  chain.where = self;
  chain.orderBy = self;
  chain.insert = self;
  chain.values = self;
  chain.update = self;
  chain.set = self;
  chain.limit = terminalOrChain;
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
  policyOverrides: { id: 'id', orgId: 'orgId', policyId: 'policyId', evaluationId: 'evaluationId', status: 'status', requestedBy: 'requestedBy', expiresAt: 'expiresAt' },
  policyEvaluations: { id: 'id', orgId: 'orgId' },
  policies: { id: 'id', orgId: 'orgId' },
}));

vi.mock('drizzle-orm', () => ({
  eq: () => 'eq',
  and: () => 'and',
  desc: () => 'desc',
}));

const mockIntegrationsService = { executeAction: vi.fn() };

describe('OverridesService', () => {
  let service: InstanceType<typeof import('./overrides.service').OverridesService>;

  beforeEach(async () => {
    vi.clearAllMocks();
    queryResults = [];
    queryIndex = 0;
    const mod = await import('./overrides.service');
    service = new mod.OverridesService(mockIntegrationsService as never);
  });

  const validInput = {
    orgId: 'org1', policyId: 'pol1', evaluationId: 'eval1',
    repo: 'org/repo', prNumber: 1, sha: 'a'.repeat(40),
    requestedBy: 'user1', requestReason: 'Valid reason here',
  };

  describe('requestOverride', () => {
    it('rejects cross-org evaluationId', async () => {
      queryResults = [[]];
      await expect(service.requestOverride(validInput)).rejects.toThrow(NotFoundException);
    });

    it('rejects cross-org policyId', async () => {
      queryResults = [[{ id: 'eval1' }], []];
      await expect(service.requestOverride(validInput)).rejects.toThrow(NotFoundException);
    });

    it('handles duplicate pending (23505)', async () => {
      const err = Object.assign(new Error('unique'), { code: '23505' });
      queryResults = [[{ id: 'eval1' }], [{ id: 'pol1' }], err as never];
      await expect(service.requestOverride(validInput)).rejects.toThrow(ConflictException);
    });
  });

  describe('approve', () => {
    it('rejects non-existent override', async () => {
      queryResults = [[]];
      await expect(service.approve('id1', 'org1', 'user2')).rejects.toThrow(NotFoundException);
    });

    it('rejects self-approval', async () => {
      queryResults = [[{ requestedBy: 'user1', expiresAt: new Date(Date.now() + 100000) }]];
      await expect(service.approve('id1', 'org1', 'user1')).rejects.toThrow(ForbiddenException);
    });

    it('rejects expired override', async () => {
      queryResults = [[{ requestedBy: 'user2', expiresAt: new Date(Date.now() - 100000) }]];
      await expect(service.approve('id1', 'org1', 'user1')).rejects.toThrow(ForbiddenException);
    });

    it('rejects already-resolved', async () => {
      queryResults = [
        [{ requestedBy: 'user2', expiresAt: new Date(Date.now() + 100000) }],
        [],
      ];
      await expect(service.approve('id1', 'org1', 'user1')).rejects.toThrow(NotFoundException);
    });
  });

  describe('deny', () => {
    it('rejects non-existent override', async () => {
      queryResults = [[]];
      await expect(service.deny('id1', 'org1', 'user1')).rejects.toThrow(NotFoundException);
    });

    it('rejects expired override', async () => {
      queryResults = [[{ expiresAt: new Date(Date.now() - 100000) }]];
      await expect(service.deny('id1', 'org1', 'user1')).rejects.toThrow(ForbiddenException);
    });

    it('rejects already-resolved', async () => {
      queryResults = [[{ expiresAt: new Date(Date.now() + 100000) }], []];
      await expect(service.deny('id1', 'org1', 'user1')).rejects.toThrow(NotFoundException);
    });
  });

  describe('findById', () => {
    it('rejects wrong orgId', async () => {
      queryResults = [[]];
      await expect(service.findById('id1', 'wrong-org')).rejects.toThrow(NotFoundException);
    });
  });
});
