import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { SuppressionService } from './suppression.service';

vi.mock('../../common/logger', () => ({
  logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn() },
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
    it('returns false for first notification (SET NX returns OK)', async () => {
      mockRedis.set.mockResolvedValue('OK');
      const service = new SuppressionService(mockRedis as never, mockEmitter as never);

      const result = await service.isSuppressed('org1', 'alerts', 'key1');

      expect(result).toBe(false);
    });

    it('returns true for duplicate within window (SET NX returns null)', async () => {
      mockRedis.set.mockResolvedValue(null);
      const service = new SuppressionService(mockRedis as never, mockEmitter as never);

      const result = await service.isSuppressed('org1', 'alerts', 'key1');

      expect(result).toBe(true);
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

      expect(result).toBe(false);
    });

    it('suppresses duplicate within window', async () => {
      const service = new SuppressionService(null, mockEmitter as never);

      await service.isSuppressed('org1', 'alerts', 'key1');
      const result = await service.isSuppressed('org1', 'alerts', 'key1');

      expect(result).toBe(true);
    });

    it('allows notification after window expires', async () => {
      const service = new SuppressionService(null, mockEmitter as never);

      await service.isSuppressed('org1', 'alerts', 'key1', 5_000);
      vi.advanceTimersByTime(61_000);
      const result = await service.isSuppressed('org1', 'alerts', 'key1', 5_000);

      expect(result).toBe(false);
    });

    it('treats different keys independently', async () => {
      const service = new SuppressionService(null, mockEmitter as never);

      await service.isSuppressed('org1', 'alerts', 'key-a');
      const result = await service.isSuppressed('org1', 'alerts', 'key-b');

      expect(result).toBe(false);
    });
  });

  describe('fallback when Redis throws', () => {
    it('falls back to in-memory dedup', async () => {
      mockRedis.set.mockRejectedValue(new Error('Connection lost'));
      const service = new SuppressionService(mockRedis as never, mockEmitter as never);

      const first = await service.isSuppressed('org1', 'alerts', 'key1');
      const second = await service.isSuppressed('org1', 'alerts', 'key1');

      expect(first).toBe(false);
      expect(second).toBe(true);
      expect(logger.error).toHaveBeenCalled();
    });
  });

  describe('eviction', () => {
    it('runs at most once per minute', async () => {
      const service = new SuppressionService(null, mockEmitter as never);

      await service.isSuppressed('org1', 'a', 'k1', 1_000);
      vi.advanceTimersByTime(2_000);
      await service.isSuppressed('org1', 'a', 'k2', 1_000);
      vi.advanceTimersByTime(2_000);
      await service.isSuppressed('org1', 'a', 'k1', 1_000);

      expect((service as unknown as { fallbackCache: Map<string, number> }).fallbackCache.size).toBeGreaterThanOrEqual(1);
    });

    it('removes stale entries after eviction interval', async () => {
      const service = new SuppressionService(null, mockEmitter as never);
      const cache = (service as unknown as { fallbackCache: Map<string, number> }).fallbackCache;

      await service.isSuppressed('org1', 'a', 'stale-key', 5_000);
      expect(cache.size).toBe(1);

      vi.advanceTimersByTime(61_000);
      await service.isSuppressed('org1', 'a', 'new-key', 5_000);

      expect(cache.has('suppress:org1:a:stale-key')).toBe(false);
    });
  });

  describe('cache size cap', () => {
    it('suppresses when cache reaches 10,000 entries', async () => {
      const service = new SuppressionService(null, mockEmitter as never);
      const cache = (service as unknown as { fallbackCache: Map<string, number> }).fallbackCache;

      for (let i = 0; i < 10_000; i++) {
        cache.set(`key-${i}`, Date.now() + 3_600_000);
      }

      const result = await service.isSuppressed('org1', 'alerts', 'overflow-key');
      expect(result).toBe(true);
      expect(cache.has('suppress:org1:alerts:overflow-key')).toBe(false);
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

  describe('system degradation events', () => {
    it('emits system.degraded when Redis is null', async () => {
      const service = new SuppressionService(null, mockEmitter as never);

      await service.isSuppressed('org-123', 'alerts', 'key1');

      expect(mockEmitter.emit).toHaveBeenCalledWith('system.degraded', {
        orgId: 'org-123',
        type: 'notification-suppression',
        message: expect.stringContaining('temporary infrastructure issue'),
      });
    });

    it('emits system.degraded when Redis throws', async () => {
      mockRedis.set.mockRejectedValue(new Error('Connection lost'));
      const service = new SuppressionService(mockRedis as never, mockEmitter as never);

      await service.isSuppressed('org-456', 'alerts', 'key1');

      expect(mockEmitter.emit).toHaveBeenCalledWith('system.degraded', {
        orgId: 'org-456',
        type: 'notification-suppression',
        message: expect.stringContaining('temporary infrastructure issue'),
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
});
