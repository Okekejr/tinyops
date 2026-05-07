import { vi } from 'vitest';

export function createStorageMock() {
  return {
    uploadStream: vi.fn().mockResolvedValue(undefined),
    generateDownloadUrl: vi.fn().mockResolvedValue('https://r2.mock/presigned-url?expires=3600'),
    deleteObject: vi.fn().mockResolvedValue(undefined),
    getObjectSize: vi.fn().mockResolvedValue(1024),
  };
}
