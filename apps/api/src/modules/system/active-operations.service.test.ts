import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { ActiveOperationsService } from './active-operations.service';

vi.mock('../../common/bounded-map', () => {
  class MockBoundedMap<K, V> {
    private map = new Map<K, { value: V; expiresAt: number }>();
    private ttlMs: number;
    private maxSize: number;

    constructor(opts: { maxSize: number; ttlMs: number; mode: string; name: string }) {
      this.ttlMs = opts.ttlMs;
      this.maxSize = opts.maxSize;
    }

    set(key: K, value: V): void {
      if (this.map.size >= this.maxSize && !this.map.has(key)) {
        const first = this.map.keys().next().value;
        if (first !== undefined) this.map.delete(first);
      }
      this.map.set(key, { value, expiresAt: Date.now() + this.ttlMs });
    }

    get(key: K): V | undefined {
      const entry = this.map.get(key);
      if (!entry) return undefined;
      if (Date.now() > entry.expiresAt) {
        this.map.delete(key);
        return undefined;
      }
      return entry.value;
    }

    keys(): IterableIterator<K> {
      return this.map.keys();
    }
  }

  return { BoundedMap: MockBoundedMap };
});

describe('ActiveOperationsService', () => {
  let service: ActiveOperationsService;

  beforeEach(() => {
    vi.useFakeTimers();
    service = new ActiveOperationsService();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('starts an operation and returns it via getAll', () => {
    service.start({
      id: 'op-1',
      type: 'pack-activation',
      label: 'Activating PR Health',
      total: 10,
      startedAt: new Date().toISOString(),
    });

    const all = service.getAll();
    expect(all).toHaveLength(1);
    expect(all[0].id).toBe('op-1');
    expect(all[0].completed).toBe(0);
    expect(all[0].failed).toBe(0);
    expect(all[0].total).toBe(10);
  });

  it('updates progress of an existing operation', () => {
    service.start({
      id: 'op-1',
      type: 'deletion-purge',
      label: 'Purging org data',
      total: 50,
      startedAt: new Date().toISOString(),
    });

    service.update('op-1', 25, 2);

    const op = service.getAll()[0];
    expect(op.completed).toBe(25);
    expect(op.failed).toBe(2);
  });

  it('ignores update for non-existent operation', () => {
    service.update('non-existent', 10, 0);
    expect(service.getAll()).toHaveLength(0);
  });

  it('completes an operation with completedAt timestamp', () => {
    service.start({
      id: 'op-1',
      type: 'policy-enforcement',
      label: 'Policy checks',
      total: 5,
      startedAt: new Date().toISOString(),
    });

    service.complete('op-1');

    const op = service.getAll()[0];
    expect(op.completed).toBe(5);
    expect(op.completedAt).toBeDefined();
  });

  it('evicts entries after TTL expires', () => {
    service.start({
      id: 'op-1',
      type: 'export-expiry',
      label: 'Cleaning exports',
      total: 3,
      startedAt: new Date().toISOString(),
    });

    expect(service.getAll()).toHaveLength(1);

    vi.advanceTimersByTime(91_000);

    expect(service.getAll()).toHaveLength(0);
  });

  it('refreshes TTL on update', () => {
    service.start({
      id: 'op-1',
      type: 'billing-verification',
      label: 'Dunning check',
      total: 20,
      startedAt: new Date().toISOString(),
    });

    vi.advanceTimersByTime(80_000);
    service.update('op-1', 10, 0);

    vi.advanceTimersByTime(80_000);
    expect(service.getAll()).toHaveLength(1);

    vi.advanceTimersByTime(11_000);
    expect(service.getAll()).toHaveLength(0);
  });

  it('returns empty array when no operations', () => {
    expect(service.getAll()).toEqual([]);
  });
});
