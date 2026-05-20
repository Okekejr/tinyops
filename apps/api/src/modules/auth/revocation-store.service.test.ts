import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { getDb } from '@tinyops/db';
import { RevocationStoreService } from './revocation-store.service';

vi.mock('@tinyops/db', () => ({
  getDb: vi.fn(),
  users: { id: 'users.id', tokenInvalidatedAt: 'users.tokenInvalidatedAt' },
  sessions: { id: 'sessions.id', revokedAt: 'sessions.revokedAt' },
}));

vi.mock('drizzle-orm', () => ({ eq: vi.fn() }));

vi.mock('../../common/logger', () => ({
  logger: { child: () => ({ warn: vi.fn(), error: vi.fn(), info: vi.fn() }) },
}));

function createMockRedis() {
  return {
    get: vi.fn().mockResolvedValue(null),
    setex: vi.fn().mockResolvedValue('OK'),
  };
}

function createMockAuditWriter() {
  return { write: vi.fn().mockResolvedValue(undefined) };
}

function createMockDbChain() {
  const chain = {
    select: vi.fn().mockReturnThis(),
    from: vi.fn().mockReturnThis(),
    where: vi.fn().mockReturnThis(),
    limit: vi.fn().mockResolvedValue([]),
  };
  return chain;
}

describe('RevocationStoreService', () => {
  let service: RevocationStoreService;
  let mockRedis: ReturnType<typeof createMockRedis>;
  let mockAuditWriter: ReturnType<typeof createMockAuditWriter>;
  let mockDbChain: ReturnType<typeof createMockDbChain>;

  beforeEach(() => {
    vi.useFakeTimers();
    mockRedis = createMockRedis();
    mockAuditWriter = createMockAuditWriter();
    mockDbChain = createMockDbChain();
    (getDb as ReturnType<typeof vi.fn>).mockReturnValue(mockDbChain);
    service = new RevocationStoreService(mockRedis as any, mockAuditWriter as any);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe('isRevoked', () => {
    it('returns true when Redis has revocation cached', async () => {
      mockRedis.get.mockResolvedValueOnce(JSON.stringify(true));
      const result = await service.isRevoked('session-1');
      expect(result).toBe(true);
      expect(mockDbChain.select).not.toHaveBeenCalled();
    });

    it('returns false when Redis has non-revoked session cached', async () => {
      mockRedis.get.mockResolvedValueOnce(JSON.stringify(false));
      const result = await service.isRevoked('session-1');
      expect(result).toBe(false);
      expect(mockDbChain.select).not.toHaveBeenCalled();
    });

    it('falls through to memory cache when Redis returns null', async () => {
      // Pre-populate memory cache by doing a successful DB lookup first
      mockDbChain.limit.mockResolvedValueOnce([{ revokedAt: new Date() }]);
      await service.isRevoked('session-1');

      // Now Redis returns null again, but memory cache should have the value
      mockRedis.get.mockResolvedValueOnce(null);
      const result = await service.isRevoked('session-1');
      expect(result).toBe(true);
      // DB should only have been called once (the first time)
      expect(mockDbChain.limit).toHaveBeenCalledTimes(1);
    });

    it('falls through to DB when both Redis and memory miss', async () => {
      mockRedis.get.mockResolvedValueOnce(null);
      mockDbChain.limit.mockResolvedValueOnce([{ revokedAt: null }]);
      const result = await service.isRevoked('session-new');
      expect(result).toBe(false);
      expect(mockDbChain.select).toHaveBeenCalled();
    });

    it('returns DB result (revoked) when session.revokedAt is not null', async () => {
      mockRedis.get.mockResolvedValueOnce(null);
      mockDbChain.limit.mockResolvedValueOnce([{ revokedAt: new Date('2024-01-01') }]);
      const result = await service.isRevoked('session-revoked');
      expect(result).toBe(true);
    });

    it('returns DB result (not revoked) when session.revokedAt is null', async () => {
      mockRedis.get.mockResolvedValueOnce(null);
      mockDbChain.limit.mockResolvedValueOnce([{ revokedAt: null }]);
      const result = await service.isRevoked('session-active');
      expect(result).toBe(false);
    });

    it('caches DB result in memory after successful lookup', async () => {
      mockRedis.get.mockResolvedValueOnce(null);
      mockDbChain.limit.mockResolvedValueOnce([{ revokedAt: new Date() }]);
      await service.isRevoked('session-cache-test');

      // Verify memory cache was populated
      const sessionCache = (service as any).sessionCache as Map<string, unknown>;
      expect(sessionCache.has('session-cache-test')).toBe(true);
    });

    it('returns true (fail-closed) on first DB failure, before reaching threshold', async () => {
      mockRedis.get.mockResolvedValueOnce(null);
      mockDbChain.limit.mockRejectedValueOnce(new Error('DB down'));
      const result = await service.isRevoked('session-fail');
      expect(result).toBe(true);
    });

    it('returns true (fail-closed) on every DB failure — fail-closed is unconditional', async () => {
      // Every single DB failure should return true, regardless of how many have occurred
      for (let i = 0; i < 5; i++) {
        mockRedis.get.mockResolvedValueOnce(null);
        mockDbChain.limit.mockRejectedValueOnce(new Error(`DB down attempt ${i}`));
        const result = await service.isRevoked(`session-${i}`);
        expect(result).toBe(true);
      }
    });

    it('increments consecutiveFailures on each DB error', async () => {
      expect((service as any).consecutiveFailures).toBe(0);

      mockRedis.get.mockResolvedValueOnce(null);
      mockDbChain.limit.mockRejectedValueOnce(new Error('DB down 1'));
      await service.isRevoked('session-1');
      expect((service as any).consecutiveFailures).toBe(1);

      mockRedis.get.mockResolvedValueOnce(null);
      mockDbChain.limit.mockRejectedValueOnce(new Error('DB down 2'));
      await service.isRevoked('session-2');
      expect((service as any).consecutiveFailures).toBe(2);

      mockRedis.get.mockResolvedValueOnce(null);
      mockDbChain.limit.mockRejectedValueOnce(new Error('DB down 3'));
      await service.isRevoked('session-3');
      expect((service as any).consecutiveFailures).toBe(3);
    });

    it('escalates to error-level logging and audit write when consecutiveFailures reaches threshold (3)', async () => {
      // First two failures: below threshold — no audit write
      for (let i = 0; i < 2; i++) {
        mockRedis.get.mockResolvedValueOnce(null);
        mockDbChain.limit.mockRejectedValueOnce(new Error('DB down'));
        await service.isRevoked(`session-${i}`);
      }
      expect(mockAuditWriter.write).not.toHaveBeenCalled();

      // Third failure: hits threshold — should trigger audit write
      mockRedis.get.mockResolvedValueOnce(null);
      mockDbChain.limit.mockRejectedValueOnce(new Error('DB down'));
      await service.isRevoked('session-threshold');

      expect((service as any).consecutiveFailures).toBe(3);
      expect(mockAuditWriter.write).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'security.revocation_fail_closed',
          resourceType: 'auth',
        }),
      );
    });

    it('throttles audit event logging to once per 60s after threshold', async () => {
      // Trigger 3 failures to reach threshold — audit should be written
      for (let i = 0; i < 3; i++) {
        mockRedis.get.mockResolvedValueOnce(null);
        mockDbChain.limit.mockRejectedValueOnce(new Error('DB down'));
        await service.isRevoked(`session-${i}`);
      }
      expect(mockAuditWriter.write).toHaveBeenCalledTimes(1);

      // Trigger another failure immediately — should NOT write again (throttled)
      mockRedis.get.mockResolvedValueOnce(null);
      mockDbChain.limit.mockRejectedValueOnce(new Error('DB down'));
      await service.isRevoked('session-throttled');
      expect(mockAuditWriter.write).toHaveBeenCalledTimes(1);

      // Advance 60 seconds and trigger again — should write again
      vi.advanceTimersByTime(60_001);
      mockRedis.get.mockResolvedValueOnce(null);
      mockDbChain.limit.mockRejectedValueOnce(new Error('DB down'));
      await service.isRevoked('session-after-throttle');
      expect(mockAuditWriter.write).toHaveBeenCalledTimes(2);
    });

    it('resets consecutiveFailures to 0 on successful Redis read', async () => {
      // Create some failures first
      mockRedis.get.mockResolvedValueOnce(null);
      mockDbChain.limit.mockRejectedValueOnce(new Error('DB down'));
      await service.isRevoked('session-fail');
      expect((service as any).consecutiveFailures).toBe(1);

      // Successful Redis read should reset
      mockRedis.get.mockResolvedValueOnce(JSON.stringify(false));
      await service.isRevoked('session-ok');
      expect((service as any).consecutiveFailures).toBe(0);
    });

    it('resets consecutiveFailures to 0 on successful DB read', async () => {
      // Create some failures first
      mockRedis.get.mockResolvedValueOnce(null);
      mockDbChain.limit.mockRejectedValueOnce(new Error('DB down'));
      await service.isRevoked('session-fail');
      expect((service as any).consecutiveFailures).toBe(1);

      // Successful DB read should reset
      mockRedis.get.mockResolvedValueOnce(null);
      mockDbChain.limit.mockResolvedValueOnce([{ revokedAt: null }]);
      await service.isRevoked('session-db-ok');
      expect((service as any).consecutiveFailures).toBe(0);
    });

    it('returns undefined from Redis when redis is null (skips Redis tier)', async () => {
      // Create service without Redis
      const serviceNoRedis = new RevocationStoreService(null, mockAuditWriter as any);
      mockDbChain.limit.mockResolvedValueOnce([{ revokedAt: null }]);
      const result = await serviceNoRedis.isRevoked('session-no-redis');
      expect(result).toBe(false);
      // Redis should never be called
      expect(mockRedis.get).not.toHaveBeenCalled();
    });
  });

  describe('getTokenInvalidatedAt', () => {
    it('returns Date from Redis when cached', async () => {
      const isoDate = '2024-06-15T10:00:00.000Z';
      mockRedis.get.mockResolvedValueOnce(JSON.stringify(isoDate));
      const result = await service.getTokenInvalidatedAt('user-1');
      expect(result).toEqual(new Date(isoDate));
      expect(mockDbChain.select).not.toHaveBeenCalled();
    });

    it('returns Date from memory cache when Redis misses', async () => {
      // First call: populate memory cache via DB
      const dbDate = new Date('2024-03-01T12:00:00.000Z');
      mockRedis.get.mockResolvedValueOnce(null);
      mockDbChain.limit.mockResolvedValueOnce([{ tokenInvalidatedAt: dbDate }]);
      await service.getTokenInvalidatedAt('user-1');

      // Second call: Redis misses again, but memory cache hit
      mockRedis.get.mockResolvedValueOnce(null);
      const result = await service.getTokenInvalidatedAt('user-1');
      expect(result).toEqual(dbDate);
      // DB should only have been called once
      expect(mockDbChain.limit).toHaveBeenCalledTimes(1);
    });

    it('fails closed with new Date() when all backends fail', async () => {
      mockRedis.get.mockResolvedValueOnce(null);
      mockDbChain.limit.mockRejectedValueOnce(new Error('DB down'));

      const before = Date.now();
      const result = await service.getTokenInvalidatedAt('user-fail');
      const after = Date.now();

      // Should return a Date approximately now (all tokens treated as invalidated = safe default)
      expect(result).toBeInstanceOf(Date);
      expect(result!.getTime()).toBeGreaterThanOrEqual(before);
      expect(result!.getTime()).toBeLessThanOrEqual(after);
    });
  });

  describe('memory cache', () => {
    it('evicts oldest entry (FIFO) when cache reaches MAX_CACHE_SIZE (1000)', async () => {
      const sessionCache = (service as any).sessionCache as Map<string, unknown>;

      // Populate cache to 999 entries
      for (let i = 0; i < 999; i++) {
        sessionCache.set(`session-${i}`, { data: false, expiresAt: Date.now() + 60_000 });
      }
      expect(sessionCache.size).toBe(999);

      // Add one more via the service (will be the 1000th)
      mockRedis.get.mockResolvedValueOnce(null);
      mockDbChain.limit.mockResolvedValueOnce([{ revokedAt: null }]);
      await service.isRevoked('session-999');
      expect(sessionCache.size).toBe(1000);

      // Add yet another — should trigger FIFO eviction of the oldest (session-0)
      mockRedis.get.mockResolvedValueOnce(null);
      mockDbChain.limit.mockResolvedValueOnce([{ revokedAt: null }]);
      await service.isRevoked('session-1000');
      expect(sessionCache.size).toBe(1000);
      expect(sessionCache.has('session-0')).toBe(false);
      expect(sessionCache.has('session-1000')).toBe(true);
    });

    it('returns undefined for expired cache entries (TTL 60s)', async () => {
      // Populate memory cache via DB lookup
      mockRedis.get.mockResolvedValueOnce(null);
      mockDbChain.limit.mockResolvedValueOnce([{ revokedAt: new Date() }]);
      await service.isRevoked('session-ttl');

      const sessionCache = (service as any).sessionCache as Map<string, unknown>;
      expect(sessionCache.has('session-ttl')).toBe(true);

      // Advance past the 60s TTL
      vi.advanceTimersByTime(60_001);

      // Now memory cache should miss (expired), falling through to DB
      mockRedis.get.mockResolvedValueOnce(null);
      mockDbChain.limit.mockResolvedValueOnce([{ revokedAt: null }]);
      const result = await service.isRevoked('session-ttl');
      // If cache had been used, it would have returned true (revoked),
      // but since it expired, it falls to DB which returns not-revoked
      expect(result).toBe(false);
    });
  });

  describe('writeRevocationToCache', () => {
    it('writes to both memory and Redis', async () => {
      await service.writeRevocationToCache('session-write');

      const sessionCache = (service as any).sessionCache as Map<string, { data: boolean }>;
      expect(sessionCache.has('session-write')).toBe(true);
      expect(sessionCache.get('session-write')!.data).toBe(true);
      expect(mockRedis.setex).toHaveBeenCalledWith(
        'revocation:session:session-write',
        86_400,
        JSON.stringify(true),
      );
    });

    it('succeeds even if Redis write fails', async () => {
      mockRedis.setex.mockRejectedValueOnce(new Error('Redis write failed'));
      await expect(service.writeRevocationToCache('session-redis-fail')).resolves.toBeUndefined();

      const sessionCache = (service as any).sessionCache as Map<string, { data: boolean }>;
      expect(sessionCache.has('session-redis-fail')).toBe(true);
      expect(sessionCache.get('session-redis-fail')!.data).toBe(true);
    });
  });

  describe('writeInvalidationToCache', () => {
    it('writes Date to both memory and Redis', async () => {
      const date = new Date('2024-07-01T00:00:00.000Z');
      await service.writeInvalidationToCache('user-write', date);

      const invalidationCache = (service as any).invalidationCache as Map<string, { data: Date }>;
      expect(invalidationCache.has('user-write')).toBe(true);
      expect(invalidationCache.get('user-write')!.data).toEqual(date);
      expect(mockRedis.setex).toHaveBeenCalledWith(
        'revocation:user-invalidated:user-write',
        86_400,
        JSON.stringify(date.toISOString()),
      );
    });

    it('succeeds even if Redis write fails', async () => {
      mockRedis.setex.mockRejectedValueOnce(new Error('Redis write failed'));
      const date = new Date('2024-07-01T00:00:00.000Z');
      await expect(service.writeInvalidationToCache('user-fail', date)).resolves.toBeUndefined();

      const invalidationCache = (service as any).invalidationCache as Map<string, { data: Date }>;
      expect(invalidationCache.has('user-fail')).toBe(true);
      expect(invalidationCache.get('user-fail')!.data).toEqual(date);
    });
  });

  describe('getHealthStatus', () => {
    it('returns healthy when all checks are recent and no failures', () => {
      const status = service.getHealthStatus();
      expect(status.status).toBe('healthy');
      expect(status.lastDbCheck).toBeDefined();
      expect(status.lastRedisCheck).toBeDefined();
    });

    it('returns degraded when DB check is stale (>60s)', () => {
      (service as any).lastSuccessfulDbCheck = new Date(Date.now() - 61_000);
      const status = service.getHealthStatus();
      expect(status.status).toBe('degraded');
    });

    it('returns degraded when Redis check is stale (>60s)', () => {
      (service as any).lastSuccessfulRedisCheck = new Date(Date.now() - 61_000);
      const status = service.getHealthStatus();
      expect(status.status).toBe('degraded');
    });

    it('returns degraded when consecutiveFailures >= 3', () => {
      (service as any).consecutiveFailures = 3;
      const status = service.getHealthStatus();
      expect(status.status).toBe('degraded');
    });
  });
});
