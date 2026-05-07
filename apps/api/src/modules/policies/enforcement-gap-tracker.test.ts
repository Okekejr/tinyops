import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('@tinyops/db', () => ({
  getDb: () => {
    const chain: Record<string, unknown> = {};
    const terminalOrChain = (..._args: unknown[]) => {
      const proxy = new Proxy(chain, {
        get(_, prop) {
          if (prop === 'then') return (...thenArgs: unknown[]) => Promise.resolve([]).then(...(thenArgs as [never]));
          return chain[prop as string];
        },
      });
      return proxy;
    };
    chain.select = terminalOrChain;
    chain.from = terminalOrChain;
    chain.where = terminalOrChain;
    chain.orderBy = terminalOrChain;
    chain.limit = terminalOrChain;
    return chain;
  },
  policyEvaluations: {
    orgId: 'orgId',
    policyId: 'policyId',
    status: 'status',
    evaluatedAt: 'evaluatedAt',
  },
}));

vi.mock('drizzle-orm', () => ({
  eq: () => 'eq',
  and: () => 'and',
  gte: () => 'gte',
  inArray: () => 'inArray',
}));

vi.mock('../../common/logger', () => ({
  logger: { child: () => ({ warn: vi.fn(), error: vi.fn(), info: vi.fn() }) },
}));

import { EnforcementGapTracker } from './enforcement-gap-tracker';

describe('EnforcementGapTracker', () => {
  let tracker: EnforcementGapTracker;
  let mockEmit: ReturnType<typeof vi.fn>;
  let eventEmitter: { emit: ReturnType<typeof vi.fn> };

  beforeEach(() => {
    mockEmit = vi.fn();
    eventEmitter = { emit: mockEmit };
    tracker = new EnforcementGapTracker(eventEmitter as any);
  });

  it('emits gap.started after 3 failures within 5 min', () => {
    tracker.recordFailure('org-1', 'p1', 'My Policy', 'error');
    tracker.recordFailure('org-1', 'p1', 'My Policy', 'error');
    expect(mockEmit).not.toHaveBeenCalled();

    tracker.recordFailure('org-1', 'p1', 'My Policy', 'error');
    expect(mockEmit).toHaveBeenCalledWith('enforcement.gap.started', expect.objectContaining({
      orgId: 'org-1',
      policyId: 'p1',
      policyName: 'My Policy',
      cause: 'error_cluster',
    }));
  });

  it('resets on success — no emission', () => {
    tracker.recordFailure('org-1', 'p1', 'My Policy', 'error');
    tracker.recordFailure('org-1', 'p1', 'My Policy', 'error');
    tracker.recordSuccess('org-1', 'p1');
    tracker.recordFailure('org-1', 'p1', 'My Policy', 'error');

    expect(mockEmit).not.toHaveBeenCalled();
  });

  it('does not emit twice for the same cluster', () => {
    tracker.recordFailure('org-1', 'p1', 'My Policy', 'error');
    tracker.recordFailure('org-1', 'p1', 'My Policy', 'error');
    tracker.recordFailure('org-1', 'p1', 'My Policy', 'error');
    tracker.recordFailure('org-1', 'p1', 'My Policy', 'error');

    expect(mockEmit).toHaveBeenCalledTimes(1);
  });

  it('uses timeout_cluster cause for timeout failures', () => {
    tracker.recordFailure('org-1', 'p1', 'My Policy', 'timeout');
    tracker.recordFailure('org-1', 'p1', 'My Policy', 'timeout');
    tracker.recordFailure('org-1', 'p1', 'My Policy', 'timeout');

    expect(mockEmit).toHaveBeenCalledWith('enforcement.gap.started', expect.objectContaining({
      cause: 'timeout_cluster',
    }));
  });

  it('tracks different policies independently', () => {
    tracker.recordFailure('org-1', 'p1', 'Policy 1', 'error');
    tracker.recordFailure('org-1', 'p1', 'Policy 1', 'error');
    tracker.recordFailure('org-1', 'p2', 'Policy 2', 'error');

    expect(mockEmit).not.toHaveBeenCalled();

    tracker.recordFailure('org-1', 'p1', 'Policy 1', 'error');
    expect(mockEmit).toHaveBeenCalledTimes(1);
    expect(mockEmit).toHaveBeenCalledWith('enforcement.gap.started', expect.objectContaining({
      policyId: 'p1',
    }));
  });
});
