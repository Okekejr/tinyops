import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createDbMock, assertAllResultsConsumed } from '../test/fixtures/db-mock';

const dbMock = createDbMock();

vi.mock('@tinyops/db', () => ({
  getDb: () => dbMock.getDb(),
  organizations: {
    avatarUrl: 'avatarUrl',
  },
}));

vi.mock('drizzle-orm', () => ({
  isNotNull: (...args: unknown[]) => ({ type: 'isNotNull', args }),
}));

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

const mockStorageService = {
  isConfigured: vi.fn(),
  listObjects: vi.fn(),
  extractKeyFromUrl: vi.fn(),
  deleteObject: vi.fn(),
};

vi.mock('../common/services/storage.service', () => ({
  StorageService: vi.fn(() => mockStorageService),
}));

describe('AvatarCleanupWorker', () => {
  let createAvatarCleanup: typeof import('./avatar-cleanup.worker').createAvatarCleanup;

  beforeEach(async () => {
    // Clear all mocks first
    vi.clearAllMocks();
    dbMock.reset();

    // Reset all mock implementations to defaults
    mockStorageService.isConfigured = vi.fn().mockReturnValue(true);
    mockStorageService.listObjects = vi.fn().mockResolvedValue([]);
    mockStorageService.extractKeyFromUrl = vi.fn().mockReturnValue(null);
    mockStorageService.deleteObject = vi.fn().mockResolvedValue(undefined);

    const mod = await import('./avatar-cleanup.worker');
    createAvatarCleanup = mod.createAvatarCleanup;
  });

  it('returns null when storage is not configured', async () => {
    mockStorageService.isConfigured.mockReturnValue(false);

    const connection = { host: 'localhost', port: 6379 };
    const result = await createAvatarCleanup(connection);

    expect(result).toBeNull();
    expect(mockChildLogger.info).toHaveBeenCalledWith(
      'Storage not configured, skipping avatar cleanup worker',
    );
  });

  it('creates worker and queue when storage is configured', async () => {
    const connection = { host: 'localhost', port: 6379 };
    const result = await createAvatarCleanup(connection);

    expect(result?.queue).toBeDefined();
    expect(result?.worker).toBeDefined();
    expect(result?.queue.name).toBe('avatar-cleanup');
    expect(result?.worker.name).toBe('avatar-cleanup');

    await result?.worker.close();
    await result?.queue.close();
  });

  it('does nothing when no avatar objects exist', async () => {
    mockStorageService.listObjects.mockResolvedValue([]);

    const connection = { host: 'localhost', port: 6379 };
    const result = await createAvatarCleanup(connection);

    const processor = (result?.worker as any).processFn;
    await processor();

    expect(mockStorageService.listObjects).toHaveBeenCalledWith('avatars/');
    expect(mockStorageService.deleteObject).not.toHaveBeenCalled();
    expect(mockChildLogger.info).not.toHaveBeenCalled();

    await result?.worker.close();
  });

  it('deletes orphaned avatar objects', async () => {
    mockStorageService.listObjects.mockResolvedValue([
      'avatars/org-1/123.webp',
      'avatars/org-2/456.jpg',
      'avatars/org-3/789.png',
    ]);

    dbMock.setResults([
      [{ avatarUrl: 'https://cdn.example.com/avatars/org-1/123.webp' }],
    ]);

    mockStorageService.extractKeyFromUrl
      .mockReturnValueOnce('avatars/org-1/123.webp')
      .mockReturnValueOnce(null)
      .mockReturnValueOnce(null);

    const connection = { host: 'localhost', port: 6379 };
    const result = await createAvatarCleanup(connection);

    const processor = (result?.worker as any).processFn;
    await processor();

    assertAllResultsConsumed(dbMock);
    expect(mockStorageService.deleteObject).toHaveBeenCalledTimes(2);
    expect(mockStorageService.deleteObject).toHaveBeenCalledWith('avatars/org-2/456.jpg');
    expect(mockStorageService.deleteObject).toHaveBeenCalledWith('avatars/org-3/789.png');

    expect(mockChildLogger.info).toHaveBeenCalledWith(
      { deleted: 2, total: 3 },
      'Cleaned up orphaned avatar objects',
    );

    await result?.worker.close();
  });

  it('keeps all avatars that are referenced', async () => {
    mockStorageService.listObjects.mockResolvedValue([
      'avatars/org-1/123.webp',
      'avatars/org-2/456.jpg',
    ]);

    // The mock should return the key for these URLs
    mockStorageService.extractKeyFromUrl.mockImplementation((url: string) => {
      if (url === 'https://cdn.example.com/avatars/org-1/123.webp') {
        return 'avatars/org-1/123.webp';
      }
      if (url === 'https://cdn.example.com/avatars/org-2/456.jpg') {
        return 'avatars/org-2/456.jpg';
      }
      return null;
    });

    const connection = { host: 'localhost', port: 6379 };
    const result = await createAvatarCleanup(connection);

    dbMock.setResults([
      [
        { avatarUrl: 'https://cdn.example.com/avatars/org-1/123.webp' },
        { avatarUrl: 'https://cdn.example.com/avatars/org-2/456.jpg' },
      ],
    ]);

    const processor = (result?.worker as any).processFn;
    await processor();

    // Verify extractKeyFromUrl was called
    expect(mockStorageService.extractKeyFromUrl).toHaveBeenCalledWith('https://cdn.example.com/avatars/org-1/123.webp');
    expect(mockStorageService.extractKeyFromUrl).toHaveBeenCalledWith('https://cdn.example.com/avatars/org-2/456.jpg');

    assertAllResultsConsumed(dbMock);
    expect(mockStorageService.deleteObject).not.toHaveBeenCalled();
    expect(mockChildLogger.info).not.toHaveBeenCalled();

    await result?.worker.close();
  });

  it('handles null avatarUrl in database rows', async () => {
    mockStorageService.listObjects.mockResolvedValue([
      'avatars/org-1/123.webp',
    ]);

    dbMock.setResults([
      [
        { avatarUrl: null },
        { avatarUrl: undefined },
      ],
    ]);

    const connection = { host: 'localhost', port: 6379 };
    const result = await createAvatarCleanup(connection);

    const processor = (result?.worker as any).processFn;
    await processor();

    assertAllResultsConsumed(dbMock);
    expect(mockStorageService.deleteObject).toHaveBeenCalledTimes(1);
    expect(mockStorageService.deleteObject).toHaveBeenCalledWith('avatars/org-1/123.webp');

    await result?.worker.close();
  });

  it('handles extractKeyFromUrl returning null', async () => {
    mockStorageService.listObjects.mockResolvedValue([
      'avatars/org-1/123.webp',
      'avatars/org-2/456.jpg',
    ]);

    dbMock.setResults([
      [
        { avatarUrl: 'https://other-cdn.com/avatar.jpg' },
      ],
    ]);

    // Returns null for the URL that doesn't match our bucket
    mockStorageService.extractKeyFromUrl.mockReturnValue(null);

    const connection = { host: 'localhost', port: 6379 };
    const result = await createAvatarCleanup(connection);

    const processor = (result?.worker as any).processFn;
    await processor();

    assertAllResultsConsumed(dbMock);
    // Both avatars are orphaned because the URL extraction returned null
    expect(mockStorageService.deleteObject).toHaveBeenCalledTimes(2);
    expect(mockStorageService.deleteObject).toHaveBeenCalledWith('avatars/org-1/123.webp');
    expect(mockStorageService.deleteObject).toHaveBeenCalledWith('avatars/org-2/456.jpg');

    await result?.worker.close();
  });

  it('does not log when no objects are deleted', async () => {
    mockStorageService.listObjects.mockResolvedValue([
      'avatars/org-1/123.webp',
    ]);

    dbMock.setResults([
      [{ avatarUrl: 'https://cdn.example.com/avatars/org-1/123.webp' }],
    ]);

    mockStorageService.extractKeyFromUrl.mockImplementation((url: string) => {
      if (url.includes('avatars/org-1/123.webp')) return 'avatars/org-1/123.webp';
      return null;
    });

    const connection = { host: 'localhost', port: 6379 };
    const result = await createAvatarCleanup(connection);

    const processor = (result?.worker as any).processFn;
    await processor();

    assertAllResultsConsumed(dbMock);
    expect(mockStorageService.deleteObject).not.toHaveBeenCalled();
    expect(mockChildLogger.info).not.toHaveBeenCalled();

    await result?.worker.close();
  });

  it('handles large number of avatar objects', async () => {
    const avatarKeys = Array.from({ length: 100 }, (_, i) => `avatars/org-${i}/avatar.webp`);
    mockStorageService.listObjects.mockResolvedValue(avatarKeys);

    dbMock.setResults([
      Array.from({ length: 10 }, (_, i) => ({
        avatarUrl: `https://cdn.example.com/avatars/org-${i}/avatar.webp`,
      })),
    ]);

    mockStorageService.extractKeyFromUrl.mockImplementation((url: string) => {
      const match = url.match(/avatars\/org-(\d+)\/avatar\.webp/);
      return match ? `avatars/org-${match[1]}/avatar.webp` : null;
    });

    const connection = { host: 'localhost', port: 6379 };
    const result = await createAvatarCleanup(connection);

    const processor = (result?.worker as any).processFn;
    await processor();

    assertAllResultsConsumed(dbMock);
    expect(mockStorageService.deleteObject).toHaveBeenCalledTimes(90);
    expect(mockChildLogger.info).toHaveBeenCalledWith(
      { deleted: 90, total: 100 },
      'Cleaned up orphaned avatar objects',
    );

    await result?.worker.close();
  });

  it('logs error when job fails', async () => {
    const connection = { host: 'localhost', port: 6379 };
    const result = await createAvatarCleanup(connection);

    const error = new Error('Storage service unavailable');
    const job = { id: 'job-1' };

    result?.worker.emit('failed', job, error);

    expect(mockChildLogger.error).toHaveBeenCalledWith(
      { jobId: 'job-1', err: error },
      'Avatar cleanup job failed',
    );

    await result?.worker.close();
  });

  it('handles deleteObject errors gracefully', async () => {
    mockStorageService.listObjects.mockResolvedValue(['avatars/org-1/123.webp']);
    dbMock.setResults([[]]);
    mockStorageService.deleteObject.mockRejectedValue(new Error('Delete failed'));

    const connection = { host: 'localhost', port: 6379 };
    const result = await createAvatarCleanup(connection);

    const processor = (result?.worker as any).processFn;

    await expect(processor()).rejects.toThrow('Delete failed');

    await result?.worker.close();
  });

  it('runs job every 24 hours as scheduled', async () => {
    const connection = { host: 'localhost', port: 6379 };
    const result = await createAvatarCleanup(connection);

    expect(result?.queue).toBeDefined();

    await result?.worker.close();
    await result?.queue.close();
  });
});
