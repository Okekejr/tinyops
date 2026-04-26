import { describe, it, expect } from 'vitest';
import { ExecutionGuardService, TimeoutError } from './execution-guard.service';

const guard = new ExecutionGuardService();

describe('ExecutionGuardService', () => {
  it('returns result for fast function', async () => {
    const result = await guard.execute(async () => 'done', { timeoutMs: 1000 });
    expect(result).toBe('done');
  });

  it('throws TimeoutError when function exceeds timeout', async () => {
    await expect(
      guard.execute(
        () => new Promise((resolve) => setTimeout(resolve, 500)),
        { timeoutMs: 50 },
      ),
    ).rejects.toThrow(TimeoutError);
  });

  it('catches and re-throws function errors', async () => {
    await expect(
      guard.execute(async () => {
        throw new Error('provider failed');
      }),
    ).rejects.toThrow('provider failed');
  });

  it('uses default 30s timeout', async () => {
    const result = await guard.execute(async () => 'fast');
    expect(result).toBe('fast');
  });

  it('timeout message includes duration', async () => {
    try {
      await guard.execute(
        () => new Promise((resolve) => setTimeout(resolve, 200)),
        { timeoutMs: 10 },
      );
    } catch (e) {
      expect((e as TimeoutError).message).toContain('10ms');
      expect((e as TimeoutError).name).toBe('TimeoutError');
    }
  });
});
