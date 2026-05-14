import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

let queryResults: unknown[][] = [];
let queryIndex = 0;

function nextResult() {
  const r = queryResults[queryIndex];
  queryIndex++;
  if (r instanceof Error) throw r;
  return r ?? [];
}

const createChain = (): Record<string, unknown> => {
  const chain: Record<string, unknown> = {};
  const terminalOrChain = (..._args: unknown[]) =>
    new Proxy(chain, {
      get(_, prop) {
        if (prop === 'then') {
          const terminal = () => Promise.resolve(nextResult());
          return (...a: unknown[]) => terminal().then(...(a as [never]));
        }
        return chain[prop as string];
      },
    });
  chain.select = terminalOrChain;
  chain.from = terminalOrChain;
  chain.where = terminalOrChain;
  chain.limit = terminalOrChain;
  return chain;
};

vi.mock('@tinyops/db', () => ({
  getDb: () => createChain(),
  orgMembers: { orgId: 'orgId', userId: 'userId', role: 'role' },
}));

vi.mock('drizzle-orm', () => ({
  eq: () => 'eq',
  and: () => 'and',
}));

vi.mock('../../../common/logger', () => ({
  logger: { child: () => ({ warn: vi.fn() }) },
}));

function setQueryResults(results: unknown[][]) {
  queryResults = results;
  queryIndex = 0;
}

function createMockContext(method: string, user: Record<string, unknown> | null) {
  const request = { method, user } as never;
  return {
    switchToHttp: () => ({ getRequest: () => request }),
  } as never;
}

let RoleFreshnessGuard: typeof import('./role-freshness.guard').RoleFreshnessGuard;

beforeEach(async () => {
  vi.clearAllMocks();
  setQueryResults([]);
  vi.useFakeTimers();
  vi.resetModules();
  const mod = await import('./role-freshness.guard');
  RoleFreshnessGuard = mod.RoleFreshnessGuard;
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('RoleFreshnessGuard', () => {
  describe('pass-through', () => {
    it('returns true when user is null', async () => {
      const guard = new RoleFreshnessGuard();
      const result = await guard.canActivate(createMockContext('GET', null));
      expect(result).toBe(true);
    });

    it('returns true when user is missing orgId', async () => {
      const guard = new RoleFreshnessGuard();
      const result = await guard.canActivate(createMockContext('GET', { userId: 'u1' }));
      expect(result).toBe(true);
    });

    it('returns true when user is missing userId', async () => {
      const guard = new RoleFreshnessGuard();
      const result = await guard.canActivate(createMockContext('GET', { orgId: 'o1' }));
      expect(result).toBe(true);
    });
  });

  describe('read requests (GET, HEAD, OPTIONS)', () => {
    const user = { userId: 'u1', orgId: 'o1', orgRole: 'member' };

    it('allows request and populates cache on first access', async () => {
      setQueryResults([[{ role: 'admin' }]]);
      const guard = new RoleFreshnessGuard();
      const result = await guard.canActivate(createMockContext('GET', { ...user }));
      expect(result).toBe(true);
    });

    it('treats HEAD and OPTIONS methods as read requests (uses cache)', async () => {
      setQueryResults([[{ role: 'admin' }]]);
      const guard = new RoleFreshnessGuard();
      await guard.canActivate(createMockContext('HEAD', { ...user }));

      // Second call within TTL — should not query DB again
      setQueryResults([]);
      const result = await guard.canActivate(createMockContext('OPTIONS', { ...user }));
      expect(result).toBe(true);
    });

    it('returns cached result within 5-minute TTL (no DB query)', async () => {
      setQueryResults([[{ role: 'admin' }]]);
      const guard = new RoleFreshnessGuard();
      await guard.canActivate(createMockContext('GET', { ...user }));

      vi.advanceTimersByTime(4 * 60 * 1000); // 4 minutes — within TTL

      // Reset query results to prove DB is NOT called
      setQueryResults([]);
      const userCopy = { ...user };
      const result = await guard.canActivate(createMockContext('GET', userCopy));
      expect(result).toBe(true);
      expect(userCopy.orgRole).toBe('admin');
    });

    it('re-queries DB after cache TTL expires', async () => {
      setQueryResults([[{ role: 'admin' }]]);
      const guard = new RoleFreshnessGuard();
      await guard.canActivate(createMockContext('GET', { ...user }));

      vi.advanceTimersByTime(5 * 60 * 1000 + 1); // 5 min + 1ms — expired

      setQueryResults([[{ role: 'owner' }]]);
      const userCopy = { ...user };
      await guard.canActivate(createMockContext('GET', userCopy));
      expect(userCopy.orgRole).toBe('owner');
    });

    it('throws ORG_MEMBERSHIP_REVOKED when member not found in DB', async () => {
      setQueryResults([[]]);
      const guard = new RoleFreshnessGuard();
      await expect(guard.canActivate(createMockContext('GET', { ...user }))).rejects.toThrow('revoked');
    });

    it('deletes cache entry when membership is revoked', async () => {
      setQueryResults([[{ role: 'admin' }]]);
      const guard = new RoleFreshnessGuard();
      await guard.canActivate(createMockContext('GET', { ...user }));

      vi.advanceTimersByTime(5 * 60 * 1000 + 1);

      // Member removed — should throw and clear cache
      setQueryResults([[]]);
      await expect(guard.canActivate(createMockContext('GET', { ...user }))).rejects.toThrow('revoked');

      // Subsequent request should still hit DB (cache was cleared)
      setQueryResults([[{ role: 'member' }]]);
      const userCopy = { ...user };
      const result = await guard.canActivate(createMockContext('GET', userCopy));
      expect(result).toBe(true);
      expect(userCopy.orgRole).toBe('member');
    });
  });

  describe('write requests (POST/PUT/DELETE)', () => {
    const user = { userId: 'u1', orgId: 'o1', orgRole: 'member' };

    it('always queries DB regardless of cache state', async () => {
      setQueryResults([[{ role: 'admin' }]]);
      const guard = new RoleFreshnessGuard();
      // Populate cache via GET
      await guard.canActivate(createMockContext('GET', { ...user }));

      // POST should still query DB
      setQueryResults([[{ role: 'owner' }]]);
      const userCopy = { ...user };
      await guard.canActivate(createMockContext('POST', userCopy));
      expect(userCopy.orgRole).toBe('owner');
    });

    it('updates cache after successful DB lookup', async () => {
      setQueryResults([[{ role: 'owner' }]]);
      const guard = new RoleFreshnessGuard();
      await guard.canActivate(createMockContext('POST', { ...user }));

      // Subsequent GET within TTL should use cache with updated role
      setQueryResults([]);
      const userCopy = { ...user };
      await guard.canActivate(createMockContext('GET', userCopy));
      expect(userCopy.orgRole).toBe('owner');
    });

    it('throws ORG_MEMBERSHIP_REVOKED when member not found', async () => {
      setQueryResults([[]]);
      const guard = new RoleFreshnessGuard();
      await expect(guard.canActivate(createMockContext('PUT', { ...user }))).rejects.toThrow('revoked');
    });

    it('updates req.user.orgRole with fresh role from DB', async () => {
      setQueryResults([[{ role: 'admin' }]]);
      const guard = new RoleFreshnessGuard();
      const userCopy = { ...user };
      await guard.canActivate(createMockContext('DELETE', userCopy));
      expect(userCopy.orgRole).toBe('admin');
    });
  });

  describe('failure modes', () => {
    const user = { userId: 'u1', orgId: 'o1', orgRole: 'member' };

    it('throws SERVICE_UNAVAILABLE on write request when DB query fails', async () => {
      setQueryResults([new Error('ECONNREFUSED') as never]);
      const guard = new RoleFreshnessGuard();
      await expect(guard.canActivate(createMockContext('POST', { ...user }))).rejects.toThrow(
        'temporarily unable to verify your permissions',
      );
    });

    it('throws SERVICE_UNAVAILABLE on read request with cold cache when DB is down', async () => {
      setQueryResults([new Error('ECONNREFUSED') as never]);
      const guard = new RoleFreshnessGuard();
      await expect(guard.canActivate(createMockContext('GET', { ...user }))).rejects.toThrow(
        'temporarily unable to verify your permissions',
      );
    });

    it('throws with SERVICE_UNAVAILABLE error code (not raw DB error) on connection timeout', async () => {
      setQueryResults([new Error('Connection terminated unexpectedly') as never]);
      const guard = new RoleFreshnessGuard();
      try {
        await guard.canActivate(createMockContext('POST', { ...user }));
        expect.unreachable('should have thrown');
      } catch (e: unknown) {
        expect((e as { code?: string }).code).toBe('SERVICE_UNAVAILABLE');
      }
    });

    it('includes recoveryHint in the error response', async () => {
      setQueryResults([new Error('ECONNREFUSED') as never]);
      const guard = new RoleFreshnessGuard();
      try {
        await guard.canActivate(createMockContext('POST', { ...user }));
        expect.unreachable('should have thrown');
      } catch (e: unknown) {
        expect((e as { recoveryHint?: string }).recoveryHint).toContain('transient infrastructure issue');
      }
    });

    it('allows cached read requests even when DB is down', async () => {
      setQueryResults([[{ role: 'admin' }]]);
      const guard = new RoleFreshnessGuard();
      await guard.canActivate(createMockContext('GET', { ...user }));

      setQueryResults([new Error('ECONNREFUSED') as never]);
      const userCopy = { ...user };
      const result = await guard.canActivate(createMockContext('GET', userCopy));
      expect(result).toBe(true);
      expect(userCopy.orgRole).toBe('admin');
    });

    it('throws SERVICE_UNAVAILABLE on write request even when read cache exists', async () => {
      setQueryResults([[{ role: 'admin' }]]);
      const guard = new RoleFreshnessGuard();
      await guard.canActivate(createMockContext('GET', { ...user }));

      setQueryResults([new Error('ECONNREFUSED') as never]);
      await expect(guard.canActivate(createMockContext('POST', { ...user }))).rejects.toThrow(
        'temporarily unable to verify your permissions',
      );
    });
  });

  describe('cache behavior', () => {
    it('caches by userId:orgId composite key', async () => {
      setQueryResults([[{ role: 'admin' }]]);
      const guard = new RoleFreshnessGuard();
      await guard.canActivate(createMockContext('GET', { userId: 'u1', orgId: 'o1', orgRole: 'member' }));

      // Different user same org — should query DB
      setQueryResults([[{ role: 'member' }]]);
      const user2 = { userId: 'u2', orgId: 'o1', orgRole: 'member' };
      await guard.canActivate(createMockContext('GET', user2));
      expect(user2.orgRole).toBe('member');
    });

    it('does not share cache between different users', async () => {
      setQueryResults([[{ role: 'admin' }]]);
      const guard = new RoleFreshnessGuard();
      await guard.canActivate(createMockContext('GET', { userId: 'u1', orgId: 'o1', orgRole: 'member' }));

      // u2 should require its own DB query
      setQueryResults([[{ role: 'viewer' }]]);
      const u2 = { userId: 'u2', orgId: 'o1', orgRole: 'member' };
      await guard.canActivate(createMockContext('GET', u2));
      expect(u2.orgRole).toBe('viewer');
    });

    it('does not share cache between different orgs', async () => {
      setQueryResults([[{ role: 'admin' }]]);
      const guard = new RoleFreshnessGuard();
      await guard.canActivate(createMockContext('GET', { userId: 'u1', orgId: 'o1', orgRole: 'member' }));

      // Same user different org — should query DB
      setQueryResults([[{ role: 'member' }]]);
      const userDiffOrg = { userId: 'u1', orgId: 'o2', orgRole: 'member' };
      await guard.canActivate(createMockContext('GET', userDiffOrg));
      expect(userDiffOrg.orgRole).toBe('member');
    });
  });
});
