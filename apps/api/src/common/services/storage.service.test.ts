import { describe, it, expect, vi, beforeEach } from 'vitest';
import { StorageService } from './storage.service';
import { Readable } from 'node:stream';

// Mock AWS SDK
const mockSend = vi.fn();
const mockGetSignedUrl = vi.fn();
const mockUploadDone = vi.fn();

vi.mock('@aws-sdk/client-s3', () => {
  const mockS3ClientFn = vi.fn(() => ({ send: mockSend }));
  return {
    S3Client: mockS3ClientFn,
    PutObjectCommand: vi.fn((params) => ({ name: 'PutObjectCommand', params })),
    GetObjectCommand: vi.fn((params) => ({ name: 'GetObjectCommand', params })),
    DeleteObjectCommand: vi.fn((params) => ({ name: 'DeleteObjectCommand', params })),
    HeadObjectCommand: vi.fn((params) => ({ name: 'HeadObjectCommand', params })),
    ListObjectsV2Command: vi.fn((params) => ({ name: 'ListObjectsV2Command', params })),
  };
});

vi.mock('@aws-sdk/s3-request-presigner', () => ({
  getSignedUrl: (...args: unknown[]) => mockGetSignedUrl(...args),
}));

vi.mock('@aws-sdk/lib-storage', () => {
  const mockUploadFn = vi.fn().mockImplementation(() => ({
    done: mockUploadDone,
  }));
  return {
    Upload: mockUploadFn,
  };
});

vi.mock('../app-config', () => ({
  appConfig: {
    isStorageConfigured: true,
    storage: {
      bucket: 'test-bucket',
      publicUrl: 'https://cdn.tinyops.test',
      endpoint: 'https://s3.us-east-1.amazonaws.com',
      accessKey: 'test-access-key',
      secretKey: 'test-secret-key',
    },
  },
}));

describe('StorageService', () => {
  let service: StorageService;

  beforeEach(() => {
    service = new StorageService();
    vi.clearAllMocks();
  });

  // Constructor is tested implicitly by all other tests using the service

  describe('isConfigured()', () => {
    it('returns true when storage is configured', () => {
      expect(service.isConfigured()).toBe(true);
    });
  });

  describe('validateAvatarKey()', () => {
    it('accepts valid avatar key with webp extension', () => {
      const result = service.validateAvatarKey('avatars/abc-123/1234567890.webp', 'abc-123');
      expect(result).toBe(true);
    });

    it('accepts valid avatar key with jpg extension', () => {
      const result = service.validateAvatarKey('avatars/abc-123/1234567890.jpg', 'abc-123');
      expect(result).toBe(true);
    });

    it('accepts valid avatar key with png extension', () => {
      const result = service.validateAvatarKey('avatars/abc-123/1234567890.png', 'abc-123');
      expect(result).toBe(true);
    });

    it('rejects key with wrong orgId', () => {
      const result = service.validateAvatarKey('avatars/org-456/1234567890.webp', 'org-123');
      expect(result).toBe(false);
    });

    it('rejects key with invalid extension', () => {
      const result = service.validateAvatarKey('avatars/abc-123/1234567890.gif', 'abc-123');
      expect(result).toBe(false);
    });

    it('rejects key with path traversal attempt', () => {
      const result = service.validateAvatarKey('avatars/../secrets/1234567890.webp', 'abc-123');
      expect(result).toBe(false);
    });

    it('rejects key without timestamp', () => {
      const result = service.validateAvatarKey('avatars/abc-123/avatar.webp', 'abc-123');
      expect(result).toBe(false);
    });

    it('rejects key with wrong prefix', () => {
      const result = service.validateAvatarKey('images/abc-123/1234567890.webp', 'abc-123');
      expect(result).toBe(false);
    });

    it('rejects key with additional path segments', () => {
      const result = service.validateAvatarKey('avatars/abc-123/subdir/1234567890.webp', 'abc-123');
      expect(result).toBe(false);
    });

    it('rejects key with uppercase UUID (not matching [a-f0-9-]+)', () => {
      const result = service.validateAvatarKey('avatars/ABC-123/1234567890.webp', 'ABC-123');
      expect(result).toBe(false);
    });
  });

  describe('validateExportKey()', () => {
    it('accepts valid export key', () => {
      const result = service.validateExportKey('exports/abc-123/def-456.zip', 'abc-123');
      expect(result).toBe(true);
    });

    it('rejects key with wrong orgId', () => {
      const result = service.validateExportKey('exports/org-456/def-456.zip', 'org-123');
      expect(result).toBe(false);
    });

    it('rejects key with invalid extension', () => {
      const result = service.validateExportKey('exports/abc-123/def-456.tar.gz', 'abc-123');
      expect(result).toBe(false);
    });

    it('rejects key without proper UUID format', () => {
      const result = service.validateExportKey('exports/abc-123/export.zip', 'abc-123');
      expect(result).toBe(false);
    });

    it('rejects key with path traversal', () => {
      const result = service.validateExportKey('exports/../secrets/def-456.zip', 'abc-123');
      expect(result).toBe(false);
    });
  });

  describe('generateUploadUrl()', () => {
    it('generates presigned PUT URL with 300s expiry', async () => {
      mockGetSignedUrl.mockResolvedValue('https://presigned-url.example.com');

      const url = await service.generateUploadUrl('avatars/org-1/123.webp', 'image/webp');

      expect(url).toBe('https://presigned-url.example.com');
      expect(mockGetSignedUrl).toHaveBeenCalledWith(
        expect.objectContaining({ send: mockSend }),
        expect.objectContaining({
          name: 'PutObjectCommand',
          params: {
            Bucket: 'test-bucket',
            Key: 'avatars/org-1/123.webp',
            ContentType: 'image/webp',
          },
        }),
        { expiresIn: 300 },
      );
    });

    it('uses correct content type', async () => {
      mockGetSignedUrl.mockResolvedValue('https://url.test');

      await service.generateUploadUrl('exports/org-1/data.zip', 'application/zip');

      expect(mockGetSignedUrl).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          params: expect.objectContaining({
            ContentType: 'application/zip',
          }),
        }),
        expect.anything(),
      );
    });
  });

  describe('generateDownloadUrl()', () => {
    it('generates presigned GET URL with default 3600s expiry', async () => {
      mockGetSignedUrl.mockResolvedValue('https://download-url.example.com');

      const url = await service.generateDownloadUrl('exports/org-1/data.zip');

      expect(url).toBe('https://download-url.example.com');
      expect(mockGetSignedUrl).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          name: 'GetObjectCommand',
          params: {
            Bucket: 'test-bucket',
            Key: 'exports/org-1/data.zip',
          },
        }),
        { expiresIn: 3600 },
      );
    });

    it('respects custom expiry time', async () => {
      mockGetSignedUrl.mockResolvedValue('https://url.test');

      await service.generateDownloadUrl('exports/org-1/data.zip', 7200);

      expect(mockGetSignedUrl).toHaveBeenCalledWith(
        expect.anything(),
        expect.anything(),
        { expiresIn: 7200 },
      );
    });
  });

  describe('getObjectSize()', () => {
    it('returns content length from head object', async () => {
      mockSend.mockResolvedValue({ ContentLength: 1024 });

      const size = await service.getObjectSize('avatars/org-1/123.webp');

      expect(size).toBe(1024);
      expect(mockSend).toHaveBeenCalledWith(
        expect.objectContaining({
          name: 'HeadObjectCommand',
          params: {
            Bucket: 'test-bucket',
            Key: 'avatars/org-1/123.webp',
          },
        }),
      );
    });

    it('returns 0 when ContentLength is undefined', async () => {
      mockSend.mockResolvedValue({});

      const size = await service.getObjectSize('test-key');

      expect(size).toBe(0);
    });
  });

  describe('deleteObject()', () => {
    it('sends delete command for the key', async () => {
      mockSend.mockResolvedValue({});

      await service.deleteObject('avatars/org-1/old.webp');

      expect(mockSend).toHaveBeenCalledWith(
        expect.objectContaining({
          name: 'DeleteObjectCommand',
          params: {
            Bucket: 'test-bucket',
            Key: 'avatars/org-1/old.webp',
          },
        }),
      );
    });
  });

  describe('listObjects()', () => {
    it('lists all objects with prefix', async () => {
      mockSend.mockResolvedValue({
        Contents: [
          { Key: 'avatars/org-1/file1.webp' },
          { Key: 'avatars/org-1/file2.webp' },
        ],
        NextContinuationToken: undefined,
      });

      const keys = await service.listObjects('avatars/org-1/');

      expect(keys).toEqual(['avatars/org-1/file1.webp', 'avatars/org-1/file2.webp']);
      expect(mockSend).toHaveBeenCalledWith(
        expect.objectContaining({
          name: 'ListObjectsV2Command',
          params: {
            Bucket: 'test-bucket',
            Prefix: 'avatars/org-1/',
            ContinuationToken: undefined,
          },
        }),
      );
    });

    it('paginates through multiple pages', async () => {
      mockSend
        .mockResolvedValueOnce({
          Contents: [{ Key: 'file1.webp' }],
          NextContinuationToken: 'token-1',
        })
        .mockResolvedValueOnce({
          Contents: [{ Key: 'file2.webp' }],
          NextContinuationToken: 'token-2',
        })
        .mockResolvedValueOnce({
          Contents: [{ Key: 'file3.webp' }],
          NextContinuationToken: undefined,
        });

      const keys = await service.listObjects('prefix/');

      expect(keys).toEqual(['file1.webp', 'file2.webp', 'file3.webp']);
      expect(mockSend).toHaveBeenCalledTimes(3);

      // Verify continuation token usage
      expect(mockSend).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({
          params: expect.objectContaining({ ContinuationToken: 'token-1' }),
        }),
      );
      expect(mockSend).toHaveBeenNthCalledWith(
        3,
        expect.objectContaining({
          params: expect.objectContaining({ ContinuationToken: 'token-2' }),
        }),
      );
    });

    it('handles empty results', async () => {
      mockSend.mockResolvedValue({
        Contents: undefined,
        NextContinuationToken: undefined,
      });

      const keys = await service.listObjects('empty/');

      expect(keys).toEqual([]);
    });

    it('filters out objects without keys', async () => {
      mockSend.mockResolvedValue({
        Contents: [
          { Key: 'file1.webp' },
          { Key: undefined }, // malformed entry
          { Key: 'file2.webp' },
        ],
        NextContinuationToken: undefined,
      });

      const keys = await service.listObjects('prefix/');

      expect(keys).toEqual(['file1.webp', 'file2.webp']);
    });
  });

  describe('getPublicUrl()', () => {
    it('constructs public URL from key', () => {
      const url = service.getPublicUrl('avatars/org-1/123.webp');
      expect(url).toBe('https://cdn.tinyops.test/avatars/org-1/123.webp');
    });

    it('handles keys with special characters', () => {
      const url = service.getPublicUrl('exports/org-1/data%20file.zip');
      expect(url).toBe('https://cdn.tinyops.test/exports/org-1/data%20file.zip');
    });
  });

  describe('extractKeyFromUrl()', () => {
    it('extracts key from valid public URL', () => {
      const key = service.extractKeyFromUrl('https://cdn.tinyops.test/avatars/org-1/123.webp');
      expect(key).toBe('avatars/org-1/123.webp');
    });

    it('returns null for URL with wrong domain', () => {
      const key = service.extractKeyFromUrl('https://other-cdn.com/avatars/org-1/123.webp');
      expect(key).toBe(null);
    });

    it('returns null for URL without trailing slash', () => {
      const key = service.extractKeyFromUrl('https://cdn.tinyops.test');
      expect(key).toBe(null);
    });

    it('extracts nested paths correctly', () => {
      const key = service.extractKeyFromUrl('https://cdn.tinyops.test/exports/org-1/subfolder/file.zip');
      expect(key).toBe('exports/org-1/subfolder/file.zip');
    });

    it('handles URL with query parameters', () => {
      const key = service.extractKeyFromUrl('https://cdn.tinyops.test/avatars/org-1/123.webp?v=1');
      expect(key).toBe('avatars/org-1/123.webp?v=1');
    });
  });

  describe('uploadBuffer()', () => {
    it('uploads buffer with content type', async () => {
      mockSend.mockResolvedValue({});
      const buffer = Buffer.from('test data');

      await service.uploadBuffer('test-key', buffer, 'text/plain');

      expect(mockSend).toHaveBeenCalledWith(
        expect.objectContaining({
          name: 'PutObjectCommand',
          params: {
            Bucket: 'test-bucket',
            Key: 'test-key',
            Body: buffer,
            ContentType: 'text/plain',
          },
        }),
      );
    });
  });

  describe('uploadStream()', () => {
    it('uploads stream with 5MB part size', async () => {
      mockUploadDone.mockResolvedValue({});
      const stream = Readable.from(['chunk1', 'chunk2']);
      const { Upload } = await import('@aws-sdk/lib-storage');

      await service.uploadStream('stream-key', stream, 'application/octet-stream');

      expect(Upload).toHaveBeenCalledWith({
        client: expect.objectContaining({ send: mockSend }),
        params: {
          Bucket: 'test-bucket',
          Key: 'stream-key',
          Body: stream,
          ContentType: 'application/octet-stream',
        },
        partSize: 5 * 1024 * 1024, // 5MB
      });
      expect(mockUploadDone).toHaveBeenCalled();
    });

    it('returns Upload instance', async () => {
      mockUploadDone.mockResolvedValue({});
      const stream = Readable.from(['data']);

      const upload = await service.uploadStream('key', stream, 'text/plain');

      expect(upload).toBeDefined();
      expect(upload.done).toBe(mockUploadDone);
    });
  });
});
