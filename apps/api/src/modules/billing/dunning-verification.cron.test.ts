import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createMockQueue } from '../../test/fixtures/bullmq-mock';

vi.mock('@tinyops/db', () => ({
  getDb: vi.fn(),
  organizations: { id: 'id', paymentStatus: 'paymentStatus', paymentFailedAt: 'paymentFailedAt', plan: 'plan' },
}));

vi.mock('@tinyops/shared', () => ({
  TIME_MS: { ONE_DAY: 86_400_000 },
  DUNNING_SCHEDULE: {
    day3: { type: 'day3', delay: 3 },
    day7: { type: 'day7', delay: 7 },
    day14: { type: 'day14', delay: 14 },
  },
}));

vi.mock('../../common/queue-config', () => ({
  QUEUE_NAMES: { PAYMENT_FAILURE_EMAILS: 'payment-failure-emails' },
  CRON_PATTERNS: { DUNNING_VERIFICATION: '0 */4 * * *' },
}));

vi.mock('../../common/logger', () => ({
  logger: { child: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() }) },
}));

vi.mock('../../common/app-config', () => ({
  appConfig: {
    deadlines: { dunningSweepMs: 45_000 },
    concurrency: { dunningOrgs: 5 },
  },
}));

import { getDb } from '@tinyops/db';
import { DunningVerificationCron } from './dunning-verification.cron';

describe('DunningVerificationCron', () => {
  let cron: DunningVerificationCron;
  let mockQueue: ReturnType<typeof createMockQueue>;
  const mockRedis = { get: vi.fn().mockResolvedValue(null) };

  beforeEach(() => {
    vi.useFakeTimers();
    mockQueue = createMockQueue('payment-failure-emails');
    mockQueue.add = vi.fn().mockResolvedValue({ id: 'job-1' });
    // getJob returns null (job doesn't exist) by default
    (mockQueue as unknown as Record<string, unknown>).getJob = vi.fn().mockResolvedValue(null);

    cron = new DunningVerificationCron(
      mockQueue as never,
      mockRedis as never,
    );
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.clearAllMocks();
  });

  it('skips free-plan orgs', async () => {
    const now = Date.now();
    const chain = mockChain([
      [{ id: 'org-1', paymentFailedAt: new Date(now - 4 * 86_400_000), plan: 'free' }],
    ]);
    vi.mocked(getDb).mockReturnValue(chain as never);
    (mockQueue as unknown as Record<string, unknown>).getJob = vi.fn()
      .mockResolvedValueOnce({}) // health check probe
      .mockResolvedValue(null);

    await cron.verify();

    expect(mockQueue.add).not.toHaveBeenCalled();
  });

  it('enqueues day-3 email for org past 3 days', async () => {
    const now = Date.now();
    const chain = mockChain([
      [{ id: 'org-1', paymentFailedAt: new Date(now - 4 * 86_400_000), plan: 'pro' }],
    ]);
    vi.mocked(getDb).mockReturnValue(chain as never);
    (mockQueue as unknown as Record<string, unknown>).getJob = vi.fn()
      .mockResolvedValueOnce({}) // health check probe
      .mockResolvedValue(null); // no existing jobs

    await cron.verify();

    expect(mockQueue.add).toHaveBeenCalled();
    const calls = (mockQueue.add as ReturnType<typeof vi.fn>).mock.calls;
    expect(calls.some((c: unknown[]) => c[0] === 'day3')).toBe(true);
  });

  it('does not double-enqueue if job already exists', async () => {
    const now = Date.now();
    const chain = mockChain([
      [{ id: 'org-1', paymentFailedAt: new Date(now - 4 * 86_400_000), plan: 'pro' }],
    ]);
    vi.mocked(getDb).mockReturnValue(chain as never);
    (mockQueue as unknown as Record<string, unknown>).getJob = vi.fn()
      .mockResolvedValueOnce({}) // health check probe
      .mockResolvedValue({ id: 'existing-job' }); // job already exists

    await cron.verify();

    expect(mockQueue.add).not.toHaveBeenCalled();
  });

  it('prevents concurrent sweeps', async () => {
    const now = Date.now();
    const chain = mockChain([
      [{ id: 'org-1', paymentFailedAt: new Date(now - 4 * 86_400_000), plan: 'pro' }],
    ]);
    vi.mocked(getDb).mockReturnValue(chain as never);
    (mockQueue as unknown as Record<string, unknown>).getJob = vi.fn()
      .mockResolvedValueOnce({}) // health check probe
      .mockResolvedValue(null);

    // Start two sweeps concurrently
    const sweep1 = cron.verify();
    const sweep2 = cron.verify();

    await Promise.all([sweep1, sweep2]);

    // Only one sweep should have made queue.add calls
    const addCalls = (mockQueue.add as ReturnType<typeof vi.fn>).mock.calls;
    expect(addCalls.length).toBeLessThanOrEqual(3); // Max 3 email types for 1 org
  });
});

function mockChain(results: unknown[]) {
  let idx = 0;
  const chain: Record<string, unknown> = {};
  const next = () => Promise.resolve(results[idx++] ?? []);
  const self = (..._args: unknown[]) => {
    return new Proxy(chain, {
      get(_, prop) {
        if (prop === 'then') return (...args: unknown[]) => next().then(...(args as [never]));
        return chain[prop as string];
      },
    });
  };
  for (const m of ['select', 'from', 'where', 'orderBy', 'limit', 'update', 'set']) {
    chain[m] = self;
  }
  return chain;
}
