import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { cacheRegistry } from './cache-registry';
import { BoundedMap } from './bounded-map';

describe('MemoryPressureService', () => {
  let service: any;

  beforeEach(async () => {
    vi.resetModules();
    process.env.RAILWAY_MEMORY_LIMIT_MB = '512';
    const mod = await import('./memory-pressure.service');
    service = new mod.MemoryPressureService();
  });

  afterEach(() => {
    service.onModuleDestroy();
    delete process.env.RAILWAY_MEMORY_LIMIT_MB;
  });

  it('starts interval on onModuleInit', () => {
    service.onModuleInit();
    expect(service['interval']).not.toBeNull();
  });

  it('clears interval on onModuleDestroy', () => {
    service.onModuleInit();
    service.onModuleDestroy();
    expect(service['interval']).toBeNull();
  });

  it('isDegraded returns false initially', () => {
    expect(service.isDegraded()).toBe(false);
  });

  it('uses RAILWAY_MEMORY_LIMIT_MB for container limit', () => {
    expect(service['containerLimitBytes']).toBe(512 * 1024 * 1024);
  });

  it('falls back to 512MB when env var is not set', async () => {
    vi.resetModules();
    delete process.env.RAILWAY_MEMORY_LIMIT_MB;
    const mod = await import('./memory-pressure.service');
    const s = new mod.MemoryPressureService();
    expect(s['containerLimitBytes']).toBe(512 * 1024 * 1024);
  });
});

describe('initProcessMeta', () => {
  beforeEach(() => {
    vi.resetModules();
  });

  it('increments Redis counter and sets restartCount', async () => {
    const { initProcessMeta, processMeta } = await import('./process-meta');
    const mockRedis = {
      incr: vi.fn().mockResolvedValue(3),
      expire: vi.fn().mockResolvedValue(1),
    } as any;

    await initProcessMeta(mockRedis);

    expect(mockRedis.incr).toHaveBeenCalledWith('process:restarts:24h');
    expect(processMeta.restartCount).toBe(2);
  });

  it('sets expire on first boot (count=1)', async () => {
    const { initProcessMeta } = await import('./process-meta');
    const mockRedis = {
      incr: vi.fn().mockResolvedValue(1),
      expire: vi.fn().mockResolvedValue(1),
    } as any;

    await initProcessMeta(mockRedis);

    expect(mockRedis.expire).toHaveBeenCalledWith('process:restarts:24h', 86400);
  });

  it('defaults to 0 when Redis is null', async () => {
    const { initProcessMeta, processMeta } = await import('./process-meta');
    await initProcessMeta(null);
    expect(processMeta.restartCount).toBe(0);
  });

  it('defaults to 0 on Redis failure', async () => {
    const { initProcessMeta, processMeta } = await import('./process-meta');
    const mockRedis = {
      incr: vi.fn().mockRejectedValue(new Error('connection refused')),
    } as any;

    await initProcessMeta(mockRedis);

    expect(processMeta.restartCount).toBe(0);
  });

  it('handles Redis timeout (2s)', async () => {
    vi.useFakeTimers();
    const { initProcessMeta, processMeta } = await import('./process-meta');
    const mockRedis = {
      incr: vi.fn().mockImplementation(() => new Promise(() => {})),
    } as any;

    const promise = initProcessMeta(mockRedis);
    vi.advanceTimersByTime(2100);
    await promise;

    expect(processMeta.restartCount).toBe(0);
    vi.useRealTimers();
  });
});
