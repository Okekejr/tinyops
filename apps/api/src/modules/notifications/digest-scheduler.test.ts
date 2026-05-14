import { describe, it, expect, vi, beforeEach } from 'vitest';
import { DigestScheduler } from './digest-scheduler';

vi.mock('../../common/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

describe('DigestScheduler', () => {
  let mockQueue: {
    getRepeatableJobs: ReturnType<typeof vi.fn>;
    removeRepeatableByKey: ReturnType<typeof vi.fn>;
    add: ReturnType<typeof vi.fn>;
  };
  let scheduler: DigestScheduler;

  beforeEach(() => {
    mockQueue = {
      getRepeatableJobs: vi.fn().mockResolvedValue([]),
      removeRepeatableByKey: vi.fn().mockResolvedValue(undefined),
      add: vi.fn().mockResolvedValue({}),
    };
    scheduler = new DigestScheduler(mockQueue as never);
  });

  it('registers a repeating cron job on module init', async () => {
    await scheduler.onModuleInit();

    expect(mockQueue.add).toHaveBeenCalledWith(
      'daily-digest',
      {},
      expect.objectContaining({
        repeat: { pattern: '0 * * * *' },
      }),
    );
  });

  it('cleans up stale cron jobs before registering', async () => {
    mockQueue.getRepeatableJobs.mockResolvedValue([
      { key: 'old-cron-key-1', name: 'daily-digest' },
      { key: 'old-cron-key-2', name: 'daily-digest' },
    ]);

    await scheduler.onModuleInit();

    expect(mockQueue.removeRepeatableByKey).toHaveBeenCalledTimes(2);
    expect(mockQueue.removeRepeatableByKey).toHaveBeenCalledWith('old-cron-key-1');
    expect(mockQueue.removeRepeatableByKey).toHaveBeenCalledWith('old-cron-key-2');
    expect(mockQueue.add).toHaveBeenCalledTimes(1);
  });

  it('registers even when no stale jobs exist', async () => {
    mockQueue.getRepeatableJobs.mockResolvedValue([]);

    await scheduler.onModuleInit();

    expect(mockQueue.removeRepeatableByKey).not.toHaveBeenCalled();
    expect(mockQueue.add).toHaveBeenCalledTimes(1);
  });
});
