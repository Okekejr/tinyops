import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { SuppressionService } from './suppression.service';

vi.mock('../../common/logger', () => ({
  logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn(), debug: vi.fn() },
}));

vi.mock('../../common/cache-registry', () => ({
  cacheRegistry: { register: vi.fn(), unregister: vi.fn() },
}));

const { logger } = await import('../../common/logger');

describe('SuppressionService', () => {
  let mockRedis: { set: ReturnType<typeof vi.fn> };
  let mockEmitter: { emit: ReturnType<typeof vi.fn> };

  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    mockRedis = { set: vi.fn() };
    mockEmitter = { emit: vi.fn() };
    vi.mocked(logger.warn).mockClear();
    vi.mocked(logger.error).mockClear();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe('with Redis available', () => {
    it('returns { suppressed: false } for first notification (SET NX returns OK)', async () => {
      mockRedis.set.mockResolvedValue('OK');
      const service = new SuppressionService(mockRedis as never, mockEmitter as never);

      const result = await service.isSuppressed('org1', 'alerts', 'key1');

      expect(result).toEqual({ suppressed: false, reason: 'none' });
    });

    it('returns { suppressed: true, reason: duplicate } for duplicate within window', async () => {
      mockRedis.set.mockResolvedValue(null);
      const service = new SuppressionService(mockRedis as never, mockEmitter as never);

      const result = await service.isSuppressed('org1', 'alerts', 'key1');

      expect(result).toEqual({ suppressed: true, reason: 'duplicate' });
    });

    it('constructs correct Redis key', async () => {
      mockRedis.set.mockResolvedValue('OK');
      const service = new SuppressionService(mockRedis as never, mockEmitter as never);

      await service.isSuppressed('org-abc', 'billing', 'invoice-123');

      expect(mockRedis.set).toHaveBeenCalledWith(
        'suppress:org-abc:billing:invoice-123',
        '1',
        'EX',
        expect.any(Number),
        'NX',
      );
    });

    it('uses correct TTL from windowMs', async () => {
      mockRedis.set.mockResolvedValue('OK');
      const service = new SuppressionService(mockRedis as never, mockEmitter as never);

      await service.isSuppressed('org1', 'alerts', 'key1', 120_000);

      expect(mockRedis.set).toHaveBeenCalledWith(
        expect.any(String),
        '1',
        'EX',
        120,
        'NX',
      );
    });

    it('defaults windowMs to 3600000 (1 hour)', async () => {
      mockRedis.set.mockResolvedValue('OK');
      const service = new SuppressionService(mockRedis as never, mockEmitter as never);

      await service.isSuppressed('org1', 'alerts', 'key1');

      expect(mockRedis.set).toHaveBeenCalledWith(
        expect.any(String),
        '1',
        'EX',
        3600,
        'NX',
      );
    });
  });

  describe('fallback when Redis is null', () => {
    it('allows first notification through', async () => {
      const service = new SuppressionService(null, mockEmitter as never);

      const result = await service.isSuppressed('org1', 'alerts', 'key1');

      expect(result).toEqual({ suppressed: false, reason: 'none' });
    });

    it('suppresses duplicate within window', async () => {
      const service = new SuppressionService(null, mockEmitter as never);

      await service.isSuppressed('org1', 'alerts', 'key1');
      const result = await service.isSuppressed('org1', 'alerts', 'key1');

      expect(result).toEqual({ suppressed: true, reason: 'duplicate' });
    });

    it('allows notification after BoundedMap TTL expires', async () => {
      const service = new SuppressionService(null, mockEmitter as never);

      await service.isSuppressed('org1', 'alerts', 'key1', 5_000);
      vi.advanceTimersByTime(5 * 3_600_000);
      const result = await service.isSuppressed('org1', 'alerts', 'key1', 5_000);

      expect(result).toEqual({ suppressed: false, reason: 'none' });
    });

    it('treats different keys independently', async () => {
      const service = new SuppressionService(null, mockEmitter as never);

      await service.isSuppressed('org1', 'alerts', 'key-a');
      const result = await service.isSuppressed('org1', 'alerts', 'key-b');

      expect(result).toEqual({ suppressed: false, reason: 'none' });
    });
  });

  describe('fallback when Redis throws', () => {
    it('falls back to in-memory dedup', async () => {
      mockRedis.set.mockRejectedValue(new Error('Connection lost'));
      const service = new SuppressionService(mockRedis as never, mockEmitter as never);

      const first = await service.isSuppressed('org1', 'alerts', 'key1');
      const second = await service.isSuppressed('org1', 'alerts', 'key1');

      expect(first).toEqual({ suppressed: false, reason: 'none' });
      expect(second).toEqual({ suppressed: true, reason: 'duplicate' });
      expect(logger.error).toHaveBeenCalled();
    });
  });

  describe('fail-open behavior (BoundedMap eviction)', () => {
    it('never blocks notifications when cache is at capacity', async () => {
      const service = new SuppressionService(null, mockEmitter as never);

      for (let i = 0; i < 10_000; i++) {
        await service.isSuppressed('org1', 'a', `key-${i}`);
      }

      const result = await service.isSuppressed('org1', 'alerts', 'overflow-key');
      expect(result).toEqual({ suppressed: false, reason: 'none' });
    });

    it('evicts oldest entries via LRU when full', async () => {
      const service = new SuppressionService(null, mockEmitter as never);

      for (let i = 0; i < 10_001; i++) {
        await service.isSuppressed('org1', 'a', `key-${i}`);
      }

      const stats = service.getHealthStatus();
      expect(stats.cacheStats.size).toBeLessThanOrEqual(10_000);
    });
  });

  describe('rate cap enforcement', () => {
    it('allows up to MAX_SENDS_PER_KEY sends per key per hour', async () => {
      const service = new SuppressionService(null, mockEmitter as never);

      // Use short windowMs so the per-key expiry passes quickly.
      // BoundedMap TTL (4h) keeps the entry alive, but our manual
      // expiresAt > Date.now() check sees it as expired → treated as "new".
      const results = [];
      for (let i = 0; i < 5; i++) {
        results.push(await service.isSuppressed('org1', 'alerts', 'capped-key', 1_000));
        vi.advanceTimersByTime(2_000); // expire the per-key window
      }

      const allowed = results.filter((r) => !r.suppressed);
      expect(allowed.length).toBe(3);
    });

    it('rate-caps after exceeding max sends', async () => {
      const service = new SuppressionService(null, mockEmitter as never);

      for (let i = 0; i < 3; i++) {
        await service.isSuppressed('org1', 'alerts', 'capped-key', 1_000);
        vi.advanceTimersByTime(2_000);
      }

      const result = await service.isSuppressed('org1', 'alerts', 'capped-key', 1_000);
      expect(result).toEqual({ suppressed: true, reason: 'rate-capped' });
    });

    it('resets rate cap after window expires', async () => {
      const service = new SuppressionService(null, mockEmitter as never);

      for (let i = 0; i < 4; i++) {
        await service.isSuppressed('org1', 'alerts', 'reset-key', 1_000);
        vi.advanceTimersByTime(2_000);
      }

      // Advance past the resend window (1 hour)
      vi.advanceTimersByTime(3_600_001);

      const result = await service.isSuppressed('org1', 'alerts', 'reset-key', 1_000);
      expect(result).toEqual({ suppressed: false, reason: 'none' });
    });
  });

  describe('health status', () => {
    it('reports healthy when Redis is working', async () => {
      mockRedis.set.mockResolvedValue('OK');
      const service = new SuppressionService(mockRedis as never, mockEmitter as never);

      const health = service.getHealthStatus();
      expect(health.status).toBe('healthy');
    });

    it('reports degraded when Redis is null', async () => {
      const service = new SuppressionService(null, mockEmitter as never);

      await service.isSuppressed('org1', 'alerts', 'key1');

      const health = service.getHealthStatus();
      expect(health.status).toBe('degraded');
    });

    it('returns cache stats', async () => {
      const service = new SuppressionService(null, mockEmitter as never);
      await service.isSuppressed('org1', 'a', 'k1');

      const health = service.getHealthStatus();
      expect(health.cacheStats.size).toBe(1);
      expect(health.cacheStats.fillRatio).toBeGreaterThan(0);
    });
  });

  describe('system degradation events', () => {
    it('emits system.degraded when Redis is null', async () => {
      const service = new SuppressionService(null, mockEmitter as never);

      await service.isSuppressed('org-123', 'alerts', 'key1');

      expect(mockEmitter.emit).toHaveBeenCalledWith('system.degraded', {
        orgId: 'org-123',
        type: 'notification-suppression',
        message: expect.stringContaining('degraded mode'),
      });
    });

    it('emits system.degraded when Redis throws', async () => {
      mockRedis.set.mockRejectedValue(new Error('Connection lost'));
      const service = new SuppressionService(mockRedis as never, mockEmitter as never);

      await service.isSuppressed('org-456', 'alerts', 'key1');

      expect(mockEmitter.emit).toHaveBeenCalledWith('system.degraded', {
        orgId: 'org-456',
        type: 'notification-suppression',
        message: expect.stringContaining('degraded mode'),
      });
    });

    it('throttles degraded events to once per minute', async () => {
      const service = new SuppressionService(null, mockEmitter as never);

      await service.isSuppressed('org1', 'a', 'k1');
      await service.isSuppressed('org1', 'a', 'k2');
      await service.isSuppressed('org1', 'a', 'k3');

      const degradedCalls = mockEmitter.emit.mock.calls.filter(
        (c: unknown[]) => c[0] === 'system.degraded',
      );
      expect(degradedCalls.length).toBe(1);
    });

    it('does not emit when Redis works normally', async () => {
      mockRedis.set.mockResolvedValue('OK');
      const service = new SuppressionService(mockRedis as never, mockEmitter as never);

      await service.isSuppressed('org1', 'alerts', 'key1');

      expect(mockEmitter.emit).not.toHaveBeenCalled();
    });
  });

  describe('recovery events', () => {
    it('emits system.recovered after 60s of stable Redis', async () => {
      mockRedis.set.mockRejectedValueOnce(new Error('Connection lost'));
      const service = new SuppressionService(mockRedis as never, mockEmitter as never);

      await service.isSuppressed('org1', 'alerts', 'key1');
      expect(mockEmitter.emit).toHaveBeenCalledWith('system.degraded', expect.anything());

      mockRedis.set.mockResolvedValue('OK');
      await service.isSuppressed('org1', 'alerts', 'key2');
      vi.advanceTimersByTime(60_001);
      await service.isSuppressed('org1', 'alerts', 'key3');

      expect(mockEmitter.emit).toHaveBeenCalledWith('system.recovered', {
        orgId: 'org1',
        type: 'notification-suppression-recovered',
      });
    });

    it('does not emit recovery before 60s hysteresis', async () => {
      mockRedis.set.mockRejectedValueOnce(new Error('Connection lost'));
      const service = new SuppressionService(mockRedis as never, mockEmitter as never);

      await service.isSuppressed('org1', 'alerts', 'key1');

      mockRedis.set.mockResolvedValue('OK');
      await service.isSuppressed('org1', 'alerts', 'key2');
      vi.advanceTimersByTime(30_000);
      await service.isSuppressed('org1', 'alerts', 'key3');

      const recoveryCalls = mockEmitter.emit.mock.calls.filter(
        (c: unknown[]) => c[0] === 'system.recovered',
      );
      expect(recoveryCalls.length).toBe(0);
    });
  });

  describe('log throttling', () => {
    it('logs fallback warning only once per minute', async () => {
      const service = new SuppressionService(null, mockEmitter as never);

      await service.isSuppressed('org1', 'a', 'k1');
      await service.isSuppressed('org1', 'a', 'k2');
      await service.isSuppressed('org1', 'a', 'k3');

      const warnCalls = vi.mocked(logger.warn).mock.calls.filter(
        (c) => typeof c[0] === 'string' && c[0].includes('fallback'),
      );
      expect(warnCalls.length).toBe(1);
    });
  });
});
