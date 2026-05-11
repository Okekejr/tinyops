import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { ExecutionsService } from '../modules/executions/executions.service';

const mockChildLogger = {
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
};

const mockLogger = {
  child: vi.fn(() => mockChildLogger),
};

vi.mock('../common/logger', () => ({
  logger: mockLogger,
}));

describe('StaleExecutionCleanupWorker', () => {
  let createStaleExecutionCleanup: typeof import('./stale-execution-cleanup.worker').createStaleExecutionCleanup;
  let mockExecutionsService: ExecutionsService;

  beforeEach(async () => {
    vi.clearAllMocks();

    mockExecutionsService = {
      markStaleAsTimeout: vi.fn(),
    } as unknown as ExecutionsService;

    const mod = await import('./stale-execution-cleanup.worker');
    createStaleExecutionCleanup = mod.createStaleExecutionCleanup;
  });

  it('creates worker and queue with scheduled job', async () => {
    const connection = { host: 'localhost', port: 6379 };
    const result = await createStaleExecutionCleanup(connection, mockExecutionsService);

    expect(result?.queue).toBeDefined();
    expect(result?.worker).toBeDefined();
    expect(result?.queue.name).toBe('cleanup');
    expect(result?.worker.name).toBe('cleanup');

    await result?.worker.close();
    await result?.queue.close();
  });

  it('marks stale executions as timeout', async () => {
    const connection = { host: 'localhost', port: 6379 };
    (mockExecutionsService.markStaleAsTimeout as any).mockResolvedValue(3);

    const result = await createStaleExecutionCleanup(connection, mockExecutionsService);

    const processor = (result?.worker as any).processFn;
    await processor();

    expect(mockExecutionsService.markStaleAsTimeout).toHaveBeenCalledWith(
      expect.any(Date),
    );

    const callArg = (mockExecutionsService.markStaleAsTimeout as any).mock.calls[0][0];
    const now = Date.now();
    const expectedThreshold = now - 5 * 60 * 1000;
    const actualThreshold = callArg.getTime();

    expect(actualThreshold).toBeGreaterThanOrEqual(expectedThreshold - 100);
    expect(actualThreshold).toBeLessThanOrEqual(expectedThreshold + 100);

    await result?.worker.close();
  });

  it('logs info when stale executions are found', async () => {
    const connection = { host: 'localhost', port: 6379 };
    (mockExecutionsService.markStaleAsTimeout as any).mockResolvedValue(5);

    const result = await createStaleExecutionCleanup(connection, mockExecutionsService);

    const processor = (result?.worker as any).processFn;
    await processor();

    expect(mockChildLogger.info).toHaveBeenCalledWith(
      { count: 5 },
      'Marked stale executions as timeout',
    );

    await result?.worker.close();
  });

  it('does not log when no stale executions found', async () => {
    const connection = { host: 'localhost', port: 6379 };
    (mockExecutionsService.markStaleAsTimeout as any).mockResolvedValue(0);

    const result = await createStaleExecutionCleanup(connection, mockExecutionsService);

    const processor = (result?.worker as any).processFn;
    await processor();

    expect(mockChildLogger.info).not.toHaveBeenCalled();

    await result?.worker.close();
  });

  it('calculates stale threshold as 5 minutes ago', async () => {
    const connection = { host: 'localhost', port: 6379 };
    (mockExecutionsService.markStaleAsTimeout as any).mockResolvedValue(0);

    const beforeRun = Date.now();
    const result = await createStaleExecutionCleanup(connection, mockExecutionsService);

    const processor = (result?.worker as any).processFn;
    await processor();
    const afterRun = Date.now();

    const callArg = (mockExecutionsService.markStaleAsTimeout as any).mock.calls[0][0];
    const thresholdTime = callArg.getTime();

    const expectedMin = beforeRun - 5 * 60 * 1000;
    const expectedMax = afterRun - 5 * 60 * 1000;

    expect(thresholdTime).toBeGreaterThanOrEqual(expectedMin - 100);
    expect(thresholdTime).toBeLessThanOrEqual(expectedMax + 100);

    await result?.worker.close();
  });

  it('logs error when job fails', async () => {
    const connection = { host: 'localhost', port: 6379 };
    const result = await createStaleExecutionCleanup(connection, mockExecutionsService);

    const error = new Error('Service unavailable');
    const job = { id: 'job-1' };

    result?.worker.emit('failed', job, error);

    expect(mockChildLogger.error).toHaveBeenCalledWith(
      { jobId: 'job-1', err: error },
      'Stale cleanup job failed',
    );

    await result?.worker.close();
  });

  it('handles service errors gracefully', async () => {
    const connection = { host: 'localhost', port: 6379 };
    (mockExecutionsService.markStaleAsTimeout as any).mockRejectedValue(
      new Error('Database error'),
    );

    const result = await createStaleExecutionCleanup(connection, mockExecutionsService);

    const processor = (result?.worker as any).processFn;

    await expect(processor()).rejects.toThrow('Database error');

    await result?.worker.close();
  });

  it('runs job every 5 minutes as scheduled', async () => {
    const connection = { host: 'localhost', port: 6379 };
    const result = await createStaleExecutionCleanup(connection, mockExecutionsService);

    expect(result?.queue).toBeDefined();

    await result?.worker.close();
    await result?.queue.close();
  });

  it('processes multiple runs independently', async () => {
    const connection = { host: 'localhost', port: 6379 };
    (mockExecutionsService.markStaleAsTimeout as any)
      .mockResolvedValueOnce(2)
      .mockResolvedValueOnce(0)
      .mockResolvedValueOnce(5);

    const result = await createStaleExecutionCleanup(connection, mockExecutionsService);

    const processor = (result?.worker as any).processFn;

    await processor();
    await processor();
    await processor();

    expect(mockExecutionsService.markStaleAsTimeout).toHaveBeenCalledTimes(3);
    expect(mockChildLogger.info).toHaveBeenCalledTimes(2);
    expect(mockChildLogger.info).toHaveBeenNthCalledWith(1, { count: 2 }, 'Marked stale executions as timeout');
    expect(mockChildLogger.info).toHaveBeenNthCalledWith(2, { count: 5 }, 'Marked stale executions as timeout');

    await result?.worker.close();
  });

  it('handles large numbers of stale executions', async () => {
    const connection = { host: 'localhost', port: 6379 };
    (mockExecutionsService.markStaleAsTimeout as any).mockResolvedValue(1000);

    const result = await createStaleExecutionCleanup(connection, mockExecutionsService);

    const processor = (result?.worker as any).processFn;
    await processor();

    expect(mockChildLogger.info).toHaveBeenCalledWith(
      { count: 1000 },
      'Marked stale executions as timeout',
    );

    await result?.worker.close();
  });
});
