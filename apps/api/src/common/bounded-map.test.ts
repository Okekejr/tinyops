import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { BoundedMap } from './bounded-map';
import { cacheRegistry } from './cache-registry';

describe('BoundedMap', () => {
  let cache: BoundedMap<string, string>;

  afterEach(() => {
    cache?.destroy();
  });

  describe('count mode', () => {
    beforeEach(() => {
      cache = new BoundedMap<string, string>({
        maxSize: 5,
        ttlMs: 10_000,
        mode: 'count',
        name: 'test-count',
      });
    });

    it('stores and retrieves values', () => {
      cache.set('a', 'value-a');
      expect(cache.get('a')).toBe('value-a');
    });

    it('returns undefined for missing keys', () => {
      expect(cache.get('missing')).toBeUndefined();
    });

    it('evicts oldest entries when over maxSize', () => {
      for (let i = 0; i < 7; i++) {
        cache.set(`key-${i}`, `val-${i}`);
      }
      expect(cache.size).toBeLessThanOrEqual(5);
      expect(cache.get('key-0')).toBeUndefined();
      expect(cache.get('key-6')).toBe('val-6');
    });

    it('evicts at least 1 entry even with small cache', () => {
      const tiny = new BoundedMap<string, string>({
        maxSize: 2,
        ttlMs: 10_000,
        mode: 'count',
        name: 'test-tiny',
        evictionRatio: 0.01,
      });
      tiny.set('a', '1');
      tiny.set('b', '2');
      tiny.set('c', '3');
      expect(tiny.size).toBeLessThanOrEqual(2);
      tiny.destroy();
    });

    it('tracks hit/miss counts', () => {
      cache.set('a', 'val');
      cache.get('a');
      cache.get('a');
      cache.get('missing');

      const stats = cache.getStats();
      expect(stats.hits).toBe(2);
      expect(stats.misses).toBe(1);
      expect(stats.hitRate).toBeCloseTo(2 / 3);
    });

    it('respects TTL expiry', () => {
      vi.useFakeTimers();
      cache.set('a', 'val');
      expect(cache.get('a')).toBe('val');

      vi.advanceTimersByTime(11_000);
      expect(cache.get('a')).toBeUndefined();
      vi.useRealTimers();
    });

    it('has() returns false for expired entries', () => {
      vi.useFakeTimers();
      cache.set('a', 'val');
      expect(cache.has('a')).toBe(true);

      vi.advanceTimersByTime(11_000);
      expect(cache.has('a')).toBe(false);
      vi.useRealTimers();
    });

    it('delete removes an entry', () => {
      cache.set('a', 'val');
      expect(cache.delete('a')).toBe(true);
      expect(cache.get('a')).toBeUndefined();
      expect(cache.delete('nonexistent')).toBe(false);
    });

    it('deleteByPrefix removes matching entries', () => {
      cache.set('org:1:data', 'a');
      cache.set('org:1:meta', 'b');
      cache.set('org:2:data', 'c');
      cache.deleteByPrefix('org:1:');
      expect(cache.get('org:1:data')).toBeUndefined();
      expect(cache.get('org:1:meta')).toBeUndefined();
      expect(cache.get('org:2:data')).toBe('c');
    });

    it('evictAll clears all entries', () => {
      cache.set('a', '1');
      cache.set('b', '2');
      cache.evictAll();
      expect(cache.size).toBe(0);
      expect(cache.get('a')).toBeUndefined();
    });

    it('cache continues to work after evictAll', () => {
      cache.set('a', '1');
      cache.evictAll();
      cache.set('b', '2');
      expect(cache.get('b')).toBe('2');
    });

    it('updates value for existing key without growing size', () => {
      cache.set('a', 'old');
      cache.set('a', 'new');
      expect(cache.get('a')).toBe('new');
      expect(cache.size).toBe(1);
    });
  });

  describe('bytes mode', () => {
    let bytesCache: BoundedMap<string, { data: string }>;

    beforeEach(() => {
      bytesCache = new BoundedMap<string, { data: string }>({
        maxSize: 100,
        ttlMs: 10_000,
        mode: 'bytes',
        name: 'test-bytes',
        estimateBytes: (v) => v.data.length,
      });
    });

    afterEach(() => {
      bytesCache.destroy();
    });

    it('evicts when total bytes exceed maxSize', () => {
      bytesCache.set('a', { data: 'x'.repeat(40) });
      bytesCache.set('b', { data: 'y'.repeat(40) });
      bytesCache.set('c', { data: 'z'.repeat(40) });
      expect(bytesCache.size).toBeLessThan(3);
    });

    it('tracks estimated bytes in stats', () => {
      bytesCache.set('a', { data: 'hello' });
      const stats = bytesCache.getStats();
      expect(stats.estimatedBytes).toBe(5);
      expect(stats.mode).toBe('bytes');
    });

    it('adjusts bytes on delete', () => {
      bytesCache.set('a', { data: 'x'.repeat(50) });
      bytesCache.delete('a');
      expect(bytesCache.getStats().estimatedBytes).toBe(0);
    });

    it('adjusts bytes on value update', () => {
      bytesCache.set('a', { data: 'x'.repeat(50) });
      bytesCache.set('a', { data: 'y'.repeat(10) });
      expect(bytesCache.getStats().estimatedBytes).toBe(10);
    });

    it('throws if estimateBytes is not provided in bytes mode', () => {
      expect(
        () =>
          new BoundedMap<string, string>({
            maxSize: 100,
            ttlMs: 10_000,
            mode: 'bytes',
            name: 'test-no-estimator',
          }),
      ).toThrow('estimateBytes is required');
    });
  });

  describe('pressure warning', () => {
    it('fires onPressureWarning at 80% capacity', () => {
      const onWarning = vi.fn();
      const pressureCache = new BoundedMap<string, string>({
        maxSize: 10,
        ttlMs: 10_000,
        mode: 'count',
        name: 'test-pressure',
        onPressureWarning: onWarning,
      });

      for (let i = 0; i < 7; i++) {
        pressureCache.set(`k${i}`, `v${i}`);
      }
      expect(onWarning).not.toHaveBeenCalled();

      pressureCache.set('k7', 'v7');
      expect(onWarning).toHaveBeenCalledTimes(1);
      expect(onWarning).toHaveBeenCalledWith(
        expect.objectContaining({ name: 'test-pressure', entries: 8 }),
      );

      pressureCache.set('k8', 'v8');
      expect(onWarning).toHaveBeenCalledTimes(1);

      pressureCache.destroy();
    });

    it('resets pressure warning after eviction', () => {
      const onWarning = vi.fn();
      const pressureCache = new BoundedMap<string, string>({
        maxSize: 10,
        ttlMs: 10_000,
        mode: 'count',
        name: 'test-pressure-reset',
        onPressureWarning: onWarning,
      });

      for (let i = 0; i < 8; i++) {
        pressureCache.set(`k${i}`, `v${i}`);
      }
      expect(onWarning).toHaveBeenCalledTimes(1);

      pressureCache.evictAll();

      for (let i = 0; i < 8; i++) {
        pressureCache.set(`new-${i}`, `v${i}`);
      }
      expect(onWarning).toHaveBeenCalledTimes(2);

      pressureCache.destroy();
    });
  });

  describe('CacheRegistry integration', () => {
    it('self-registers on construction', () => {
      const regCache = new BoundedMap<string, string>({
        maxSize: 10,
        ttlMs: 10_000,
        mode: 'count',
        name: 'test-registry',
      });

      const allStats = cacheRegistry.getAllStats();
      expect(allStats.some((s) => s.name === 'test-registry')).toBe(true);
      regCache.destroy();
    });

    it('unregisters on destroy', () => {
      const regCache = new BoundedMap<string, string>({
        maxSize: 10,
        ttlMs: 10_000,
        mode: 'count',
        name: 'test-unreg',
      });
      regCache.destroy();
      const allStats = cacheRegistry.getAllStats();
      expect(allStats.some((s) => s.name === 'test-unreg')).toBe(false);
    });

    it('evictAll propagates through registry', () => {
      const c1 = new BoundedMap<string, string>({
        maxSize: 10,
        ttlMs: 10_000,
        mode: 'count',
        name: 'test-reg-1',
      });
      const c2 = new BoundedMap<string, string>({
        maxSize: 10,
        ttlMs: 10_000,
        mode: 'count',
        name: 'test-reg-2',
      });
      c1.set('a', '1');
      c2.set('b', '2');

      cacheRegistry.evictAll();

      expect(c1.size).toBe(0);
      expect(c2.size).toBe(0);

      c1.destroy();
      c2.destroy();
    });

    it('evictOldestAll propagates through registry', () => {
      const c1 = new BoundedMap<string, string>({
        maxSize: 10,
        ttlMs: 10_000,
        mode: 'count',
        name: 'test-evict-oldest-1',
      });
      for (let i = 0; i < 5; i++) c1.set(`k${i}`, `v${i}`);

      cacheRegistry.evictOldestAll();

      expect(c1.size).toBeLessThan(5);
      c1.destroy();
    });
  });

  describe('getStats', () => {
    it('computes fillRatio correctly for count mode', () => {
      cache = new BoundedMap<string, string>({
        maxSize: 10,
        ttlMs: 10_000,
        mode: 'count',
        name: 'test-fill-ratio',
      });
      cache.set('a', '1');
      cache.set('b', '2');
      const stats = cache.getStats();
      expect(stats.fillRatio).toBeCloseTo(0.2);
    });

    it('computes fillRatio correctly for bytes mode', () => {
      const bc = new BoundedMap<string, { data: string }>({
        maxSize: 100,
        ttlMs: 10_000,
        mode: 'bytes',
        name: 'test-fill-ratio-bytes',
        estimateBytes: (v) => v.data.length,
      });
      bc.set('a', { data: 'x'.repeat(25) });
      const stats = bc.getStats();
      expect(stats.fillRatio).toBeCloseTo(0.25);
      bc.destroy();
    });

    it('hitRate is 0 when no gets have been made', () => {
      cache = new BoundedMap<string, string>({
        maxSize: 10,
        ttlMs: 10_000,
        mode: 'count',
        name: 'test-hitrate-zero',
      });
      expect(cache.getStats().hitRate).toBe(0);
    });

    it('tracks eviction count', () => {
      cache = new BoundedMap<string, string>({
        maxSize: 3,
        ttlMs: 10_000,
        mode: 'count',
        name: 'test-eviction-count',
      });
      for (let i = 0; i < 5; i++) cache.set(`k${i}`, `v${i}`);
      expect(cache.getStats().evictions).toBeGreaterThan(0);
    });
  });
});
