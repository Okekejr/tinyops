import { describe, it, expect, vi, beforeEach } from 'vitest';
import { PrHealthRecoveryScheduler } from './pr-health-recovery.scheduler';
import { CRON_PATTERNS, JOB_RETENTION } from '../../common/queue-config';

vi.mock('../../common/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

describe('PrHealthRecoveryScheduler', () => {
  let mockQueue: {
    getRepeatableJobs: ReturnType<typeof vi.fn>;
    removeRepeatableByKey: ReturnType<typeof vi.fn>;
    add: ReturnType<typeof vi.fn>;
  };
  let scheduler: PrHealthRecoveryScheduler;

  beforeEach(() => {
    mockQueue = {
      getRepeatableJobs: vi.fn().mockResolvedValue([]),
      removeRepeatableByKey: vi.fn().mockResolvedValue(undefined),
      add: vi.fn().mockResolvedValue(undefined),
    };
    scheduler = new PrHealthRecoveryScheduler(mockQueue as never);
  });

  it('calls getRepeatableJobs on init', async () => {
    await scheduler.onModuleInit();

    expect(mockQueue.getRepeatableJobs).toHaveBeenCalledOnce();
  });

  it('removes existing attempt-recovery repeatable jobs', async () => {
    mockQueue.getRepeatableJobs.mockResolvedValue([
      { name: 'attempt-recovery', key: 'recovery-key-1' },
    ]);

    await scheduler.onModuleInit();

    expect(mockQueue.removeRepeatableByKey).toHaveBeenCalledWith('recovery-key-1');
  });

  it('does not remove repeatable jobs with different names', async () => {
    mockQueue.getRepeatableJobs.mockResolvedValue([
      { name: 'other-job', key: 'other-key' },
    ]);

    await scheduler.onModuleInit();

    expect(mockQueue.removeRepeatableByKey).not.toHaveBeenCalled();
  });

  it('registers attempt-recovery with every 15 minutes', async () => {
    await scheduler.onModuleInit();

    expect(mockQueue.add).toHaveBeenCalledWith(
      'attempt-recovery',
      {},
      expect.objectContaining({
        repeat: { every: CRON_PATTERNS.PR_HEALTH_RECOVERY_INTERVAL_MS },
      }),
    );
  });

  it('sets removeOnComplete count to 24', async () => {
    await scheduler.onModuleInit();

    expect(mockQueue.add).toHaveBeenCalledWith(
      'attempt-recovery',
      {},
      expect.objectContaining({
        removeOnComplete: { count: JOB_RETENTION.MEDIUM_COMPLETE },
      }),
    );
  });

  it('sets removeOnFail count to 48', async () => {
    await scheduler.onModuleInit();

    expect(mockQueue.add).toHaveBeenCalledWith(
      'attempt-recovery',
      {},
      expect.objectContaining({
        removeOnFail: { count: JOB_RETENTION.MEDIUM_FAIL },
      }),
    );
  });
});
