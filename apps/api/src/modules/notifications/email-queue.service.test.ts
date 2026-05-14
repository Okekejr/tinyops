import { describe, it, expect, vi, beforeEach } from 'vitest';
import { EmailQueueService } from './email-queue.service';

vi.mock('../../common/logger', () => ({
  logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn() },
}));

const { logger } = await import('../../common/logger');

describe('EmailQueueService', () => {
  let mockQueue: { add: ReturnType<typeof vi.fn> };
  let service: EmailQueueService;

  const params = {
    to: 'user@example.com',
    subject: 'Test',
    templateId: 'welcome',
    data: {},
    notificationId: 'notif-123',
  };

  beforeEach(() => {
    mockQueue = { add: vi.fn() };
    service = new EmailQueueService(mockQueue as never);
    vi.mocked(logger.warn).mockClear();
  });

  it('returns true on successful queue add', async () => {
    mockQueue.add.mockResolvedValue({});

    const result = await service.queueEmail(params);

    expect(result).toBe(true);
  });

  it('returns false and logs warning on queue failure', async () => {
    mockQueue.add.mockRejectedValue(new Error('Queue unavailable'));

    const result = await service.queueEmail(params);

    expect(result).toBe(false);
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ templateId: 'welcome', notificationId: 'notif-123' }),
      expect.stringContaining('Failed to queue email'),
    );
  });

  it('passes correct job options', async () => {
    mockQueue.add.mockResolvedValue({});

    await service.queueEmail(params);

    expect(mockQueue.add).toHaveBeenCalledWith('send', params, {
      attempts: 3,
      backoff: { type: 'exponential', delay: 2000 },
      removeOnComplete: { count: 500 },
      removeOnFail: { count: 1000 },
    });
  });
});
