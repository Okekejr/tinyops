import { describe, it, expect, vi } from 'vitest';
import { parallelBatch } from './parallel-batch';

describe('parallelBatch', () => {
  it('processes all items within concurrency limit', async () => {
    const items = [1, 2, 3, 4, 5];
    const result = await parallelBatch({
      items,
      concurrency: 2,
      deadlineMs: 10_000,
      operation: async (n) => n * 2,
    });

    expect(result.completed).toHaveLength(5);
    expect(result.completed.sort((a, b) => a - b)).toEqual([2, 4, 6, 8, 10]);
    expect(result.failed).toHaveLength(0);
    expect(result.abortedByDeadline).toBe(0);
    expect(result.totalProcessed).toBe(5);
    expect(result.totalSkipped).toBe(0);
  });

  it('captures failed operations', async () => {
    const items = ['ok', 'fail', 'ok2'];
    const result = await parallelBatch({
      items,
      concurrency: 3,
      deadlineMs: 10_000,
      operation: async (item) => {
        if (item === 'fail') throw new Error('Something broke');
        return item;
      },
    });

    expect(result.completed).toEqual(['ok', 'ok2']);
    expect(result.failed).toHaveLength(1);
    expect(result.failed[0]).toEqual({ item: 'fail', error: 'Something broke' });
    expect(result.totalProcessed).toBe(3);
  });

  it('aborts items past deadline', async () => {
    vi.useFakeTimers();
    const items = Array.from({ length: 10 }, (_, i) => i);

    const resultPromise = parallelBatch({
      items,
      concurrency: 1,
      deadlineMs: 50,
      operation: async (n) => {
        await new Promise((r) => setTimeout(r, 20));
        return n;
      },
    });

    await vi.runAllTimersAsync();
    const result = await resultPromise;

    expect(result.abortedByDeadline).toBeGreaterThan(0);
    expect(result.totalProcessed + result.totalSkipped).toBe(10);
    vi.useRealTimers();
  });

  it('handles empty items array', async () => {
    const result = await parallelBatch({
      items: [],
      concurrency: 5,
      deadlineMs: 10_000,
      operation: async (x) => x,
    });

    expect(result.completed).toHaveLength(0);
    expect(result.failed).toHaveLength(0);
    expect(result.abortedByDeadline).toBe(0);
  });

  it('respects concurrency limit', async () => {
    let activeConcurrency = 0;
    let maxConcurrency = 0;

    const items = Array.from({ length: 20 }, (_, i) => i);
    await parallelBatch({
      items,
      concurrency: 3,
      deadlineMs: 30_000,
      operation: async (n) => {
        activeConcurrency++;
        maxConcurrency = Math.max(maxConcurrency, activeConcurrency);
        await new Promise((r) => setTimeout(r, 5));
        activeConcurrency--;
        return n;
      },
    });

    expect(maxConcurrency).toBeLessThanOrEqual(3);
  });
});
