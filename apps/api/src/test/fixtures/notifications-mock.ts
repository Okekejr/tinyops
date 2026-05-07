import { vi } from 'vitest';

export function createNotificationsMock() {
  return {
    notify: vi.fn().mockResolvedValue(undefined),
    getOrCreateUnsubscribeToken: vi.fn().mockResolvedValue('unsub-token-123'),
  };
}

export function createEmailQueueMock() {
  return {
    queueEmail: vi.fn().mockResolvedValue(undefined),
    queueEmailBulk: vi.fn().mockResolvedValue(undefined),
  };
}

export function createAuditWriterMock() {
  return {
    write: vi.fn().mockResolvedValue(undefined),
  };
}
