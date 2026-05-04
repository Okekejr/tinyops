import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { WebhookRateLimiter } from './webhook-rate-limiter';
import type { RateLimitResult } from './webhook-rate-limiter';

function createMockEventEmitter() {
  return { emit: vi.fn() } as any;
}

function createMockRedis(overrides: Record<string, unknown> = {}) {
  return {
    eval: vi.fn().mockResolvedValue(1),
    pttl: vi.fn().mockResolvedValue(60000),
    ...overrides,
  } as any;
}

describe('WebhookRateLimiter', () => {
  let eventEmitter: ReturnType<typeof createMockEventEmitter>;

  beforeEach(() => {
    eventEmitter = createMockEventEmitter();
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe('fallback activation', () => {
    it('activates fallback when Redis is null', async () => {
      const limiter = new WebhookRateLimiter(null, eventEmitter);
      const result = await limiter.checkLimit('rule-1', 60, 'org-1');
      expect(result.mode).toBe('memory-fallback');
      expect(result.allowed).toBe(true);
      limiter.onModuleDestroy();
    });

    it('activates fallback on Redis error', async () => {
      const redis = createMockRedis({ eval: vi.fn().mockRejectedValue(new Error('connection lost')) });
      const limiter = new WebhookRateLimiter(redis, eventEmitter);
      const result = await limiter.checkLimit('rule-1', 60, 'org-1');
      expect(result.mode).toBe('memory-fallback');
      expect(result.allowed).toBe(true);
      limiter.onModuleDestroy();
    });

    it('still rate-limits in fallback mode', async () => {
      const limiter = new WebhookRateLimiter(null, eventEmitter);
      for (let i = 0; i < 60; i++) {
        const r = await limiter.checkLimit('rule-1', 60);
        expect(r.allowed).toBe(true);
      }
      const rejected = await limiter.checkLimit('rule-1', 60);
      expect(rejected.allowed).toBe(false);
      expect(rejected.remaining).toBe(0);
      expect(rejected.retryAfterSeconds).toBeGreaterThan(0);
      limiter.onModuleDestroy();
    });
  });

  describe('unlimited plan bypass', () => {
    it('returns allowed=true without touching fallback map when maxPerMinute is -1', async () => {
      const limiter = new WebhookRateLimiter(null, eventEmitter);
      const result = await limiter.checkLimit('rule-1', -1);
      expect(result.allowed).toBe(true);
      expect(result.remaining).toBe(Number.MAX_SAFE_INTEGER);
      // getMode() returns 'redis' because the -1 guard fires before checkFallback sets usingFallback
      expect(result.mode).toBe('redis');
      limiter.onModuleDestroy();
    });

    it('does not emit degraded event for unlimited plans', async () => {
      const limiter = new WebhookRateLimiter(null, eventEmitter);
      await limiter.checkLimit('rule-1', -1, 'org-1');
      expect(eventEmitter.emit).not.toHaveBeenCalled();
      limiter.onModuleDestroy();
    });
  });

  describe('bounded map eviction', () => {
    it('keeps map size at MAX_FALLBACK_ENTRIES (1000)', async () => {
      const limiter = new WebhookRateLimiter(null, eventEmitter);
      for (let i = 0; i < 1001; i++) {
        await limiter.checkLimit(`rule-${i}`, 60);
      }
      // Access private map via any cast for testing
      const map = (limiter as any).fallbackCounters as Map<string, unknown>;
      expect(map.size).toBe(1000);
      limiter.onModuleDestroy();
    });
  });

  describe('stale entry cleanup', () => {
    it('removes expired entries during eviction', async () => {
      const limiter = new WebhookRateLimiter(null, eventEmitter);
      await limiter.checkLimit('rule-1', 60);
      const map = (limiter as any).fallbackCounters as Map<string, { count: number; resetAt: number }>;
      expect(map.size).toBe(1);

      vi.advanceTimersByTime(61_000);
      (limiter as any).evictStale();
      expect(map.size).toBe(0);
      limiter.onModuleDestroy();
    });
  });

  describe('per-rule counting', () => {
    it('tracks different rules independently', async () => {
      const limiter = new WebhookRateLimiter(null, eventEmitter);
      for (let i = 0; i < 60; i++) {
        await limiter.checkLimit('rule-A', 60);
      }
      const rejectedA = await limiter.checkLimit('rule-A', 60);
      expect(rejectedA.allowed).toBe(false);

      const allowedB = await limiter.checkLimit('rule-B', 60);
      expect(allowedB.allowed).toBe(true);
      expect(allowedB.remaining).toBe(59);
      limiter.onModuleDestroy();
    });
  });

  describe('window reset', () => {
    it('allows requests again after window expires', async () => {
      const limiter = new WebhookRateLimiter(null, eventEmitter);
      for (let i = 0; i < 60; i++) {
        await limiter.checkLimit('rule-1', 60);
      }
      const rejected = await limiter.checkLimit('rule-1', 60);
      expect(rejected.allowed).toBe(false);

      vi.advanceTimersByTime(61_000);
      const allowed = await limiter.checkLimit('rule-1', 60);
      expect(allowed.allowed).toBe(true);
      expect(allowed.remaining).toBe(59);
      limiter.onModuleDestroy();
    });
  });

  describe('hysteresis', () => {
    it('stays in fallback for 60s after Redis recovers', async () => {
      const redis = createMockRedis();
      redis.eval.mockRejectedValueOnce(new Error('down'));
      const limiter = new WebhookRateLimiter(redis, eventEmitter);

      const fallback = await limiter.checkLimit('rule-1', 60, 'org-1');
      expect(fallback.mode).toBe('memory-fallback');
      expect(limiter.getMode()).toBe('memory-fallback');

      redis.eval.mockResolvedValue(1);
      const afterRecovery = await limiter.checkLimit('rule-1', 60, 'org-1');
      expect(afterRecovery.mode).toBe('redis');
      expect(limiter.getMode()).toBe('memory-fallback');

      vi.advanceTimersByTime(30_000);
      await limiter.checkLimit('rule-1', 60, 'org-1');
      expect(limiter.getMode()).toBe('memory-fallback');

      vi.advanceTimersByTime(31_000);
      await limiter.checkLimit('rule-1', 60, 'org-1');
      expect(limiter.getMode()).toBe('redis');
      limiter.onModuleDestroy();
    });
  });

  describe('system.degraded event', () => {
    it('emits degraded event with correct type on first fallback', async () => {
      const limiter = new WebhookRateLimiter(null, eventEmitter);
      await limiter.checkLimit('rule-1', 60, 'org-1');
      expect(eventEmitter.emit).toHaveBeenCalledWith('system.degraded', {
        orgId: 'org-1',
        type: 'webhook-rate-limiter-degraded',
        message: expect.stringContaining('backup method'),
      });
      limiter.onModuleDestroy();
    });

    it('does not emit when orgId is undefined', async () => {
      const limiter = new WebhookRateLimiter(null, eventEmitter);
      await limiter.checkLimit('rule-1', 60);
      expect(eventEmitter.emit).not.toHaveBeenCalled();
      limiter.onModuleDestroy();
    });
  });

  describe('per-org throttled event emission', () => {
    it('notifies different orgs independently within 60s', async () => {
      const limiter = new WebhookRateLimiter(null, eventEmitter);
      await limiter.checkLimit('rule-1', 60, 'org-A');
      await limiter.checkLimit('rule-2', 60, 'org-B');
      expect(eventEmitter.emit).toHaveBeenCalledTimes(2);
      expect(eventEmitter.emit).toHaveBeenCalledWith('system.degraded', expect.objectContaining({ orgId: 'org-A' }));
      expect(eventEmitter.emit).toHaveBeenCalledWith('system.degraded', expect.objectContaining({ orgId: 'org-B' }));
      limiter.onModuleDestroy();
    });

    it('throttles same org to once per 60s', async () => {
      const limiter = new WebhookRateLimiter(null, eventEmitter);
      await limiter.checkLimit('rule-1', 60, 'org-A');
      await limiter.checkLimit('rule-2', 60, 'org-A');
      await limiter.checkLimit('rule-3', 60, 'org-A');
      expect(eventEmitter.emit).toHaveBeenCalledTimes(1);
      limiter.onModuleDestroy();
    });
  });

  describe('system.recovered event', () => {
    it('emits recovered event with type after hysteresis period', async () => {
      const redis = createMockRedis();
      redis.eval.mockRejectedValueOnce(new Error('down'));
      const limiter = new WebhookRateLimiter(redis, eventEmitter);

      await limiter.checkLimit('rule-1', 60, 'org-1');
      expect(eventEmitter.emit).toHaveBeenCalledWith('system.degraded', expect.objectContaining({ orgId: 'org-1' }));

      redis.eval.mockResolvedValue(1);
      await limiter.checkLimit('rule-1', 60, 'org-1');
      vi.advanceTimersByTime(61_000);
      await limiter.checkLimit('rule-1', 60, 'org-1');

      const recoveredCalls = eventEmitter.emit.mock.calls.filter(
        ([event]: string[]) => event === 'system.recovered',
      );
      expect(recoveredCalls).toHaveLength(1);
      expect(recoveredCalls[0][1]).toEqual({
        orgId: 'org-1',
        type: 'webhook-rate-limiter-recovered',
      });
      limiter.onModuleDestroy();
    });
  });

  describe('onModuleDestroy', () => {
    it('clears interval and all maps', () => {
      const limiter = new WebhookRateLimiter(null, eventEmitter);
      limiter.onModuleDestroy();
      const counters = (limiter as any).fallbackCounters as Map<string, unknown>;
      const orgs = (limiter as any).degradedOrgs as Map<string, unknown>;
      expect(counters.size).toBe(0);
      expect(orgs.size).toBe(0);
    });
  });

  describe('getMode', () => {
    it('returns redis before any fallback', async () => {
      const redis = createMockRedis();
      const limiter = new WebhookRateLimiter(redis, eventEmitter);
      expect(limiter.getMode()).toBe('redis');
      limiter.onModuleDestroy();
    });

    it('returns memory-fallback after fallback activation', async () => {
      const limiter = new WebhookRateLimiter(null, eventEmitter);
      await limiter.checkLimit('rule-1', 60);
      expect(limiter.getMode()).toBe('memory-fallback');
      limiter.onModuleDestroy();
    });
  });
});
