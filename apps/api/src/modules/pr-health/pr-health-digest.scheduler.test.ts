import { describe, it, expect, vi, beforeEach } from 'vitest';
import { PrHealthDigestScheduler } from './pr-health-digest.scheduler';
import { CRON_PATTERNS, JOB_RETENTION } from '../../common/queue-config';

vi.mock('../../common/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

describe('PrHealthDigestScheduler', () => {
  let mockQueue: {
    getRepeatableJobs: ReturnType<typeof vi.fn>;
    removeRepeatableByKey: ReturnType<typeof vi.fn>;
    add: ReturnType<typeof vi.fn>;
  };
  let scheduler: PrHealthDigestScheduler;

  beforeEach(() => {
    mockQueue = {
      getRepeatableJobs: vi.fn().mockResolvedValue([]),
      removeRepeatableByKey: vi.fn().mockResolvedValue(undefined),
      add: vi.fn().mockResolvedValue(undefined),
    };
    scheduler = new PrHealthDigestScheduler(mockQueue as never);
  });

  it('calls getRepeatableJobs on init', async () => {
    await scheduler.onModuleInit();

    expect(mockQueue.getRepeatableJobs).toHaveBeenCalledOnce();
  });

  it('removes existing daily-digest repeatable jobs', async () => {
    mockQueue.getRepeatableJobs.mockResolvedValue([
      { name: 'daily-digest', key: 'digest-key-1' },
      { name: 'daily-digest', key: 'digest-key-2' },
    ]);

    await scheduler.onModuleInit();

    expect(mockQueue.removeRepeatableByKey).toHaveBeenCalledTimes(2);
    expect(mockQueue.removeRepeatableByKey).toHaveBeenCalledWith('digest-key-1');
    expect(mockQueue.removeRepeatableByKey).toHaveBeenCalledWith('digest-key-2');
  });

  it('does not remove repeatable jobs with different names', async () => {
    mockQueue.getRepeatableJobs.mockResolvedValue([
      { name: 'other-job', key: 'other-key' },
      { name: 'daily-digest', key: 'digest-key' },
    ]);

    await scheduler.onModuleInit();

    expect(mockQueue.removeRepeatableByKey).toHaveBeenCalledTimes(1);
    expect(mockQueue.removeRepeatableByKey).toHaveBeenCalledWith('digest-key');
  });

  it('registers daily-digest with cron pattern 0 9 * * *', async () => {
    await scheduler.onModuleInit();

    expect(mockQueue.add).toHaveBeenCalledWith(
      'daily-digest',
      {},
      expect.objectContaining({
        repeat: { pattern: CRON_PATTERNS.PR_HEALTH_DIGEST },
      }),
    );
  });

  it('sets removeOnComplete count to 7', async () => {
    await scheduler.onModuleInit();

    expect(mockQueue.add).toHaveBeenCalledWith(
      'daily-digest',
      {},
      expect.objectContaining({
        removeOnComplete: { count: JOB_RETENTION.SHORT_COMPLETE },
      }),
    );
  });

  it('sets removeOnFail count to 14', async () => {
    await scheduler.onModuleInit();

    expect(mockQueue.add).toHaveBeenCalledWith(
      'daily-digest',
      {},
      expect.objectContaining({
        removeOnFail: { count: JOB_RETENTION.SHORT_FAIL },
      }),
    );
  });

  it('only calls add once (no duplicate registration)', async () => {
    await scheduler.onModuleInit();

    expect(mockQueue.add).toHaveBeenCalledOnce();
  });
});
