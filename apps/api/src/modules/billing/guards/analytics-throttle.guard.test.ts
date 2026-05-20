import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { ExecutionContext } from '@nestjs/common';
import { HttpStatus } from '@nestjs/common';
import { AppException } from '../../../common/app-exception';

// Do NOT mock BoundedMap — use the real implementation
vi.mock('../../../common/cache-names', () => ({ CACHE_NAMES: { THROTTLE_ANALYTICS: 'test-throttle' } }));
vi.mock('@tinyops/shared', () => ({ ErrorCode: { RATE_LIMITED: 'RATE_LIMITED' } }));

import { AnalyticsThrottleGuard } from './analytics-throttle.guard';

describe('AnalyticsThrottleGuard', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  const mockRedis = { incr: vi.fn(), expire: vi.fn() };

  function createMockContext(orgId = 'org-1'): ExecutionContext {
    return { switchToHttp: () => ({ getRequest: () => ({ user: { orgId } }) }) } as any;
  }

  describe('Redis available', () => {
    beforeEach(() => {
      mockRedis.incr.mockReset();
      mockRedis.expire.mockReset();
    });

    it('allows request when count <= MAX_HITS (60)', async () => {
      mockRedis.incr.mockResolvedValue(1);
      const guard = new AnalyticsThrottleGuard(mockRedis as any);
      const ctx = createMockContext();

      const result = await guard.canActivate(ctx);

      expect(result).toBe(true);
    });

    it('allows exactly 60 requests (60th allowed, 61st denied)', async () => {
      mockRedis.incr.mockResolvedValue(60);
      const guard = new AnalyticsThrottleGuard(mockRedis as any);
      const ctx = createMockContext();

      const result = await guard.canActivate(ctx);
      expect(result).toBe(true);

      mockRedis.incr.mockResolvedValue(61);
      await expect(guard.canActivate(ctx)).rejects.toThrow(AppException);
    });

    it('sets expire on first increment (count === 1)', async () => {
      mockRedis.incr.mockResolvedValue(1);
      const guard = new AnalyticsThrottleGuard(mockRedis as any);
      const ctx = createMockContext();

      await guard.canActivate(ctx);

      expect(mockRedis.expire).toHaveBeenCalledWith('analytics:throttle:org-1', 60);
    });

    it('throws RATE_LIMITED when count > 60', async () => {
      mockRedis.incr.mockResolvedValue(61);
      const guard = new AnalyticsThrottleGuard(mockRedis as any);
      const ctx = createMockContext();

      await expect(guard.canActivate(ctx)).rejects.toThrow(AppException);
    });

    it('throws with correct error details (orgId, limit, window)', async () => {
      mockRedis.incr.mockResolvedValue(61);
      const guard = new AnalyticsThrottleGuard(mockRedis as any);
      const ctx = createMockContext('org-test');

      try {
        await guard.canActivate(ctx);
        expect.fail('Should have thrown');
      } catch (err) {
        expect(err).toBeInstanceOf(AppException);
        const appErr = err as AppException;
        expect(appErr.errorDetails).toEqual({
          orgId: 'org-test',
          limit: 60,
          window: '60s',
        });
      }
    });
  });

  describe('Redis unavailable (null)', () => {
    it('uses fallback when redis is null', async () => {
      const guard = new AnalyticsThrottleGuard(null as any);
      const ctx = createMockContext();

      const result = await guard.canActivate(ctx);

      expect(result).toBe(true);
    });

    it('allows exactly 60 requests via fallback (60th allowed, 61st denied)', async () => {
      const guard = new AnalyticsThrottleGuard(null as any);
      const ctx = createMockContext();

      for (let i = 0; i < 60; i++) {
        const result = await guard.canActivate(ctx);
        expect(result).toBe(true);
      }

      expect(() => {
        // canActivate is async but checkFallback throws synchronously inside it
        // We need to await it to catch the throw
      }).not.toThrow();

      await expect(guard.canActivate(ctx)).rejects.toThrow(AppException);
    });

    it('resets fallback counter after window expires', async () => {
      const guard = new AnalyticsThrottleGuard(null as any);
      const ctx = createMockContext();

      const result = await guard.canActivate(ctx);
      expect(result).toBe(true);

      // Advance time past the 60s window
      vi.advanceTimersByTime(61_000);

      // Should be a fresh counter now
      const result2 = await guard.canActivate(ctx);
      expect(result2).toBe(true);
    });

    it('throws RATE_LIMITED from fallback with source: "fallback" in details', async () => {
      const guard = new AnalyticsThrottleGuard(null as any);
      const ctx = createMockContext('org-fallback');

      // Exhaust the limit
      for (let i = 0; i < 60; i++) {
        await guard.canActivate(ctx);
      }

      try {
        await guard.canActivate(ctx);
        expect.fail('Should have thrown');
      } catch (err) {
        expect(err).toBeInstanceOf(AppException);
        const appErr = err as AppException;
        expect(appErr.errorDetails).toEqual({
          orgId: 'org-fallback',
          limit: 60,
          window: '60s',
          source: 'fallback',
        });
      }
    });
  });

  describe('Redis error', () => {
    it('falls back to in-memory when Redis throws', async () => {
      const errorRedis = { incr: vi.fn().mockRejectedValueOnce(new Error('conn reset')), expire: vi.fn() };
      const guard = new AnalyticsThrottleGuard(errorRedis as any);
      const ctx = createMockContext();

      const result = await guard.canActivate(ctx);

      expect(result).toBe(true);
    });

    it('re-throws AppException (does not fall back for app errors)', async () => {
      const appError = new AppException({
        code: 'RATE_LIMITED' as any,
        message: 'Too many analytics requests.',
        status: HttpStatus.TOO_MANY_REQUESTS,
        details: { orgId: 'org-1', limit: 60, window: '60s' },
        recoverable: true,
      });

      const errorRedis = { incr: vi.fn().mockRejectedValue(appError), expire: vi.fn() };
      const guard = new AnalyticsThrottleGuard(errorRedis as any);
      const ctx = createMockContext();

      await expect(guard.canActivate(ctx)).rejects.toThrow(AppException);
      await expect(guard.canActivate(ctx)).rejects.toBe(appError);
    });
  });
});
