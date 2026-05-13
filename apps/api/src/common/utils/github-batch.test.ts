import { describe, it, expect, vi } from 'vitest';

vi.mock('../logger', () => ({
  logger: { child: () => ({ warn: vi.fn(), info: vi.fn(), error: vi.fn() }) },
}));

import { githubBatch } from './github-batch';

describe('githubBatch', () => {
  it('posts all items successfully', async () => {
    const items = ['a', 'b', 'c'];
    const result = await githubBatch({
      items,
      concurrency: 2,
      deadlineMs: 10_000,
      operation: vi.fn().mockResolvedValue(undefined),
    });

    expect(result.posted).toBe(3);
    expect(result.failed).toBe(0);
    expect(result.rateLimited).toBe(0);
    expect(result.abortedByDeadline).toBe(0);
  });

  it('counts regular failures', async () => {
    const items = ['ok', 'fail', 'ok2'];
    const result = await githubBatch({
      items,
      concurrency: 3,
      deadlineMs: 10_000,
      operation: async (item) => {
        if (item === 'fail') throw new Error('Not found');
      },
    });

    expect(result.posted).toBe(2);
    expect(result.failed).toBe(1);
    expect(result.rateLimited).toBe(0);
  });

  it('detects 429 rate limit and increments backoff', async () => {
    const items = ['a', 'b', 'c'];
    let callCount = 0;
    const result = await githubBatch({
      items,
      concurrency: 1,
      deadlineMs: 30_000,
      operation: async () => {
        callCount++;
        if (callCount === 2) {
          const err = new Error('rate limited') as Error & { status: number };
          err.status = 429;
          throw err;
        }
      },
    });

    expect(result.posted).toBe(2);
    expect(result.rateLimited).toBe(1);
  });

  it('detects 403 as rate limit', async () => {
    const items = ['a'];
    const result = await githubBatch({
      items,
      concurrency: 1,
      deadlineMs: 10_000,
      operation: async () => {
        const err = new Error('forbidden') as Error & { status: number };
        err.status = 403;
        throw err;
      },
    });

    expect(result.rateLimited).toBe(1);
    expect(result.failed).toBe(0);
  });

  it('handles empty items', async () => {
    const result = await githubBatch({
      items: [],
      concurrency: 3,
      deadlineMs: 10_000,
      operation: vi.fn(),
    });

    expect(result.posted).toBe(0);
    expect(result.failed).toBe(0);
  });
});
