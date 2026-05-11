import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { RedisStateStore } from './redis-state-store';
import type IORedis from 'ioredis';

vi.mock('./logger', () => ({
  logger: {
    warn: vi.fn(),
  },
}));

describe('RedisStateStore', () => {
  let mockRedis: IORedis;
  let store: RedisStateStore<{ value: string }>;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();

    mockRedis = {
      setex: vi.fn().mockResolvedValue('OK'),
      get: vi.fn().mockResolvedValue(null),
      del: vi.fn().mockResolvedValue(1),
    } as unknown as IORedis;

    store = new RedisStateStore(mockRedis, 'test-prefix', 300);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe('set', () => {
    it('writes to both Redis and fallback', async () => {
      const data = { value: 'test-data' };
      await store.set('key1', data);

      expect(mockRedis.setex).toHaveBeenCalledWith('test-prefix:key1', 300, JSON.stringify(data));

      // Verify fallback has it by making Redis GET fail (triggers fallback read)
      mockRedis.get = vi.fn().mockRejectedValue(new Error('Redis down'));
      const retrieved = await store.get('key1');
      expect(retrieved).toEqual(data);
    });

    it('writes to fallback even when Redis fails', async () => {
      mockRedis.setex = vi.fn().mockRejectedValue(new Error('Redis error'));
      const data = { value: 'test-data' };

      await store.set('key1', data);

      // Should still be in fallback
      mockRedis.get = vi.fn().mockRejectedValue(new Error('Redis error'));
      const retrieved = await store.get('key1');
      expect(retrieved).toEqual(data);
    });

    it('uses custom TTL when provided', async () => {
      const data = { value: 'test-data' };
      await store.set('key1', data, 600);

      expect(mockRedis.setex).toHaveBeenCalledWith('test-prefix:key1', 600, JSON.stringify(data));
    });

    it('uses default TTL when not provided', async () => {
      const data = { value: 'test-data' };
      await store.set('key1', data);

      expect(mockRedis.setex).toHaveBeenCalledWith('test-prefix:key1', 300, JSON.stringify(data));
    });

    it('works when Redis is null', async () => {
      const storeWithoutRedis = new RedisStateStore<{ value: string }>(null, 'test-prefix', 300);
      const data = { value: 'test-data' };

      await storeWithoutRedis.set('key1', data);

      const retrieved = await storeWithoutRedis.get('key1');
      expect(retrieved).toEqual(data);
    });
  });

  describe('get', () => {
    it('returns from Redis on success', async () => {
      const data = { value: 'test-data' };
      mockRedis.get = vi.fn().mockResolvedValue(JSON.stringify(data));

      const result = await store.get('key1');

      expect(result).toEqual(data);
      expect(mockRedis.get).toHaveBeenCalledWith('test-prefix:key1');
    });

    it('returns from fallback when Redis fails', async () => {
      const data = { value: 'test-data' };
      await store.set('key1', data);

      mockRedis.get = vi.fn().mockRejectedValue(new Error('Redis error'));

      const result = await store.get('key1');

      expect(result).toEqual(data);
    });

    it('returns null when Redis returns null', async () => {
      mockRedis.get = vi.fn().mockResolvedValue(null);

      const result = await store.get('key1');

      expect(result).toBeNull();
    });

    it('deletes from fallback when Redis returns null (expired)', async () => {
      const data = { value: 'test-data' };
      await store.set('key1', data);

      // Simulate Redis returning null (expired)
      mockRedis.get = vi.fn().mockResolvedValue(null);

      const result = await store.get('key1');

      expect(result).toBeNull();

      // Try to get from fallback directly by making Redis fail
      mockRedis.get = vi.fn().mockRejectedValue(new Error('Redis error'));
      const fallbackResult = await store.get('key1');
      expect(fallbackResult).toBeNull();
    });

    it('returns null for expired fallback entries', async () => {
      const data = { value: 'test-data' };
      await store.set('key1', data, 1);

      // Advance time past TTL
      vi.advanceTimersByTime(2000);

      mockRedis.get = vi.fn().mockRejectedValue(new Error('Redis error'));

      const result = await store.get('key1');

      expect(result).toBeNull();
    });

    it('returns from fallback when Redis is null', async () => {
      const storeWithoutRedis = new RedisStateStore<{ value: string }>(null, 'test-prefix', 300);
      const data = { value: 'test-data' };

      await storeWithoutRedis.set('key1', data);
      const result = await storeWithoutRedis.get('key1');

      expect(result).toEqual(data);
    });
  });

  describe('delete', () => {
    it('deletes from both Redis and fallback', async () => {
      const data = { value: 'test-data' };
      await store.set('key1', data);

      await store.delete('key1');

      expect(mockRedis.del).toHaveBeenCalledWith('test-prefix:key1');

      // Verify it's gone from fallback
      mockRedis.get = vi.fn().mockRejectedValue(new Error('Redis error'));
      const result = await store.get('key1');
      expect(result).toBeNull();
    });

    it('deletes from fallback even when Redis fails', async () => {
      const data = { value: 'test-data' };
      await store.set('key1', data);

      mockRedis.del = vi.fn().mockRejectedValue(new Error('Redis error'));

      await store.delete('key1');

      // Verify it's gone from fallback
      mockRedis.get = vi.fn().mockRejectedValue(new Error('Redis error'));
      const result = await store.get('key1');
      expect(result).toBeNull();
    });

    it('works when Redis is null', async () => {
      const storeWithoutRedis = new RedisStateStore<{ value: string }>(null, 'test-prefix', 300);
      const data = { value: 'test-data' };

      await storeWithoutRedis.set('key1', data);
      await storeWithoutRedis.delete('key1');

      const result = await storeWithoutRedis.get('key1');
      expect(result).toBeNull();
    });
  });

  describe('clear', () => {
    it('clears in-memory fallback', async () => {
      const data1 = { value: 'data1' };
      const data2 = { value: 'data2' };

      await store.set('key1', data1);
      await store.set('key2', data2);

      store.clear();

      // Verify fallback is cleared
      mockRedis.get = vi.fn().mockRejectedValue(new Error('Redis error'));
      const result1 = await store.get('key1');
      const result2 = await store.get('key2');

      expect(result1).toBeNull();
      expect(result2).toBeNull();
    });
  });

  describe('eviction at MAX_FALLBACK_SIZE', () => {
    it('evicts oldest entry when exceeding 500 entries', async () => {
      // Fill up to 500 entries
      for (let i = 0; i < 500; i++) {
        await store.set(`key${i}`, { value: `data${i}` });
      }

      // Add one more to trigger eviction
      await store.set('key500', { value: 'data500' });

      // First entry should be evicted from fallback
      mockRedis.get = vi.fn().mockRejectedValue(new Error('Redis error'));
      const firstResult = await store.get('key0');
      expect(firstResult).toBeNull();

      // Last entry should still exist in fallback
      const lastResult = await store.get('key500');
      expect(lastResult).toEqual({ value: 'data500' });
    });

    it('maintains FIFO order during eviction', async () => {
      // Fill to capacity
      for (let i = 0; i < 500; i++) {
        await store.set(`key${i}`, { value: `data${i}` });
      }

      // Add 5 more to evict first 5
      for (let i = 500; i < 505; i++) {
        await store.set(`key${i}`, { value: `data${i}` });
      }

      mockRedis.get = vi.fn().mockRejectedValue(new Error('Redis error'));

      // First 5 should be evicted
      for (let i = 0; i < 5; i++) {
        const result = await store.get(`key${i}`);
        expect(result).toBeNull();
      }

      // Entry 5-504 should exist
      const midResult = await store.get('key250');
      expect(midResult).toEqual({ value: 'data250' });

      // New entries should exist
      const newResult = await store.get('key504');
      expect(newResult).toEqual({ value: 'data504' });
    });
  });

  describe('throttled logging', () => {
    it('logs Redis fallback warning once', async () => {
      const { logger } = await import('./logger');
      mockRedis.get = vi.fn().mockRejectedValue(new Error('Redis error'));

      await store.get('key1');
      await store.get('key2');
      await store.get('key3');

      expect(logger.warn).toHaveBeenCalledTimes(1);
      expect(logger.warn).toHaveBeenCalledWith('Redis GET failed for test-prefix — using in-memory fallback');
    });

    it('logs again after 60 seconds', async () => {
      const { logger } = await import('./logger');
      mockRedis.get = vi.fn().mockRejectedValue(new Error('Redis error'));

      await store.get('key1');
      expect(logger.warn).toHaveBeenCalledTimes(1);

      // Advance time by 59 seconds
      vi.advanceTimersByTime(59_000);
      await store.get('key2');
      expect(logger.warn).toHaveBeenCalledTimes(1);

      // Advance time by 1 more second (60 total)
      vi.advanceTimersByTime(1_001);
      await store.get('key3');
      expect(logger.warn).toHaveBeenCalledTimes(2);
    });

    it('throttles SET failures', async () => {
      const { logger } = await import('./logger');
      mockRedis.setex = vi.fn().mockRejectedValue(new Error('Redis error'));

      await store.set('key1', { value: 'data1' });
      await store.set('key2', { value: 'data2' });
      await store.set('key3', { value: 'data3' });

      expect(logger.warn).toHaveBeenCalledTimes(1);
      expect(logger.warn).toHaveBeenCalledWith('Redis SET failed for test-prefix — using in-memory fallback');
    });

    it('throttles DEL failures', async () => {
      const { logger } = await import('./logger');
      mockRedis.del = vi.fn().mockRejectedValue(new Error('Redis error'));

      await store.delete('key1');
      await store.delete('key2');
      await store.delete('key3');

      expect(logger.warn).toHaveBeenCalledTimes(1);
      expect(logger.warn).toHaveBeenCalledWith('Redis DEL failed for test-prefix:key1');
    });
  });
});
