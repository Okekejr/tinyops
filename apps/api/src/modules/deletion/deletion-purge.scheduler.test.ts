import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createMockQueue } from '../../test/fixtures/bullmq-mock';

vi.mock('../../common/logger', () => ({
  logger: { info: vi.fn(), error: vi.fn(), warn: vi.fn() },
}));

describe('DeletionPurgeScheduler', () => {
  let scheduler: InstanceType<typeof import('./deletion-purge.scheduler').DeletionPurgeScheduler>;
  let mockQueue: ReturnType<typeof createMockQueue>;

  beforeEach(async () => {
    vi.clearAllMocks();
    mockQueue = createMockQueue('deletion-purge');

    const mod = await import('./deletion-purge.scheduler');
    scheduler = new mod.DeletionPurgeScheduler(mockQueue as never);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('onModuleInit', () => {
    it('removes existing repeatable job before registering new one', async () => {
      mockQueue.getRepeatableJobs.mockResolvedValue([
        { name: 'purge-expired-deletions', key: 'existing-key' },
      ]);

      await scheduler.onModuleInit();

      expect(mockQueue.removeRepeatableByKey).toHaveBeenCalledWith('existing-key');
      expect(mockQueue.add).toHaveBeenCalled();
    });

    it('registers daily 4 AM UTC repeatable job', async () => {
      await scheduler.onModuleInit();

      expect(mockQueue.add).toHaveBeenCalledWith(
        'purge-expired-deletions',
        {},
        expect.objectContaining({
          repeat: { pattern: '0 4 * * *' },
        }),
      );
    });

    it('handles no existing repeatable jobs gracefully', async () => {
      mockQueue.getRepeatableJobs.mockResolvedValue([]);

      await scheduler.onModuleInit();

      expect(mockQueue.removeRepeatableByKey).not.toHaveBeenCalled();
      expect(mockQueue.add).toHaveBeenCalledTimes(1);
    });

    it('sets correct job options: removeOnComplete=30, removeOnFail=60', async () => {
      await scheduler.onModuleInit();

      expect(mockQueue.add).toHaveBeenCalledWith(
        'purge-expired-deletions',
        {},
        expect.objectContaining({
          removeOnComplete: { count: 30 },
          removeOnFail: { count: 60 },
        }),
      );
    });
  });
});
