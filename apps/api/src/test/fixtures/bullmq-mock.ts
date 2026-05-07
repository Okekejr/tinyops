import { vi } from 'vitest';

export function createMockJob<T = unknown>(
  data: T,
  overrides: Record<string, unknown> = {},
) {
  return {
    id: 'job-1',
    data,
    progress: 0,
    updateProgress: vi.fn(),
    attemptsMade: 0,
    log: vi.fn(),
    ...overrides,
  };
}

export function createMockQueue(name = 'test-queue') {
  return {
    name,
    add: vi.fn().mockResolvedValue({ id: 'job-1' }),
    getRepeatableJobs: vi.fn().mockResolvedValue([]),
    removeRepeatableByKey: vi.fn().mockResolvedValue(undefined),
    close: vi.fn().mockResolvedValue(undefined),
  };
}
