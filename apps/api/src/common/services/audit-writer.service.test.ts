import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('../logger', () => ({
  logger: { child: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), fatal: vi.fn() }) },
}));

import { AuditWriterService } from './audit-writer.service';

let queryResults: unknown[] = [];
let queryIndex = 0;

vi.mock('@tinyops/db', () => {
  const createChain = () => {
    const handler: ProxyHandler<() => void> = {
      get: (_t, prop) => {
        if (prop === 'then') {
          return (resolve: (v: unknown) => void, reject?: (e: unknown) => void) => {
            const result = queryResults[queryIndex++];
            if (result instanceof Error) {
              return reject ? Promise.reject(result).catch(reject) : Promise.reject(result);
            }
            return Promise.resolve(result ?? []).then(resolve);
          };
        }
        return () => new Proxy(() => {}, handler);
      },
      apply: () => new Proxy(() => {}, handler),
    };
    return new Proxy(() => {}, handler);
  };
  const db = { select: createChain, insert: createChain, update: createChain, delete: createChain };
  return { getDb: () => db, auditEvents: {}, failedAuditEvents: {} };
});

vi.mock('drizzle-orm', () => ({
  eq: (...args: unknown[]) => args,
}));

describe('AuditWriterService', () => {
  let service: AuditWriterService;

  const basePayload = {
    orgId: 'org-123',
    actorId: 'user-456',
    action: 'rule.created',
    resourceType: 'rule',
    resourceId: 'rule-789',
    resourceName: 'Test Rule',
    metadata: { key: 'value' },
  };

  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    queryResults = [];
    queryIndex = 0;
    service = new AuditWriterService();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe('write()', () => {
    it('writes audit event successfully on first attempt', async () => {
      queryResults = [undefined];

      await service.write(basePayload);

      expect(queryIndex).toBe(1);
    });

    it('retries on failure and succeeds on second attempt', async () => {
      const error = new Error('DB connection lost');
      queryResults = [
        error,
        undefined, // succeeds on retry
      ];

      const writePromise = service.write(basePayload);
      await vi.advanceTimersByTimeAsync(1100); // Wait for 1s delay
      await writePromise;

      expect(queryIndex).toBe(2);
    }, 10000);

    it('retries twice with exponential backoff before succeeding', async () => {
      const error = new Error('Timeout');
      queryResults = [
        error, // attempt 0 fails
        error, // attempt 1 fails after 1s
        undefined, // attempt 2 succeeds after 2s
      ];

      const writePromise = service.write(basePayload);
      await vi.advanceTimersByTimeAsync(3100); // 1s + 2s + buffer
      await writePromise;

      expect(queryIndex).toBe(3);
    }, 10000);

    it('writes to dead letter after 3 failed attempts', async () => {
      const error = new Error('Persistent failure');
      queryResults = [
        error, // attempt 0
        error, // attempt 1
        error, // attempt 2
        undefined, // dead letter insert succeeds
      ];

      const writePromise = service.write(basePayload);
      await vi.advanceTimersByTimeAsync(3100);
      await writePromise;

      expect(queryIndex).toBe(4); // 3 attempts + 1 dead letter
    }, 10000);

    it('handles null fields in payload', async () => {
      const payloadWithNulls = {
        orgId: 'org-123',
        actorId: null,
        action: 'anonymous.action',
        resourceType: 'system',
        resourceId: null,
        resourceName: null,
        metadata: null,
      };
      queryResults = [undefined];

      await service.write(payloadWithNulls);

      expect(queryIndex).toBe(1);
    });
  });

  describe('writeToDeadLetter()', () => {
    it('writes to failedAuditEvents table after all retries fail', async () => {
      const error = new Error('Connection timeout');
      error.stack = 'Error: Connection timeout\n    at test.ts:1:1';

      queryResults = [
        error,
        error,
        error,
        undefined, // dead letter succeeds
      ];

      const writePromise = service.write(basePayload);
      await vi.advanceTimersByTimeAsync(3100);
      await writePromise;

      expect(queryIndex).toBe(4);
    }, 10000);

    it('handles dead letter write failure gracefully', async () => {
      const primaryError = new Error('Primary DB failure');
      const dlqError = new Error('Dead letter DB failure');

      queryResults = [
        primaryError,
        primaryError,
        primaryError,
        dlqError, // dead letter also fails
      ];

      const writePromise = service.write(basePayload);
      await vi.advanceTimersByTimeAsync(3100);

      // Should not throw, just log fatal
      await expect(writePromise).resolves.toBeUndefined();

      expect(queryIndex).toBe(4);
    }, 10000);

    it('handles error without stack property', async () => {
      const error = new Error('No stack');
      delete error.stack;

      queryResults = [
        error,
        error,
        error,
        undefined,
      ];

      const writePromise = service.write(basePayload);
      await vi.advanceTimersByTimeAsync(3100);
      await writePromise;

      expect(queryIndex).toBe(4);
    }, 10000);
  });

  describe('retry timing', () => {
    it('uses 1 second delay for first retry (2^0 * 1000)', async () => {
      const error = new Error('Fail');
      queryResults = [
        error,
        undefined,
      ];

      const writePromise = service.write(basePayload);

      // Should not succeed yet
      await vi.advanceTimersByTimeAsync(999);
      expect(queryIndex).toBe(1);

      // Should succeed after 1000ms
      await vi.advanceTimersByTimeAsync(1);
      await writePromise;
      expect(queryIndex).toBe(2);
    }, 10000);

    it('uses 2 second delay for second retry (2^1 * 1000)', async () => {
      const error = new Error('Fail');
      queryResults = [
        error,
        error,
        undefined,
      ];

      const writePromise = service.write(basePayload);

      // First retry after 1s
      await vi.advanceTimersByTimeAsync(1000);
      expect(queryIndex).toBe(2);

      // Should not succeed yet at 1999ms total (1000 + 999)
      await vi.advanceTimersByTimeAsync(999);
      expect(queryIndex).toBe(2);

      // Should succeed after 2000ms more (total 3000ms)
      await vi.advanceTimersByTimeAsync(1);
      await writePromise;
      expect(queryIndex).toBe(3);
    }, 10000);
  });

  describe('edge cases', () => {
    it('completes immediately when first attempt succeeds', async () => {
      queryResults = [undefined];

      const start = Date.now();
      await service.write(basePayload);
      const duration = Date.now() - start;

      expect(queryIndex).toBe(1);
      expect(duration).toBeLessThan(100); // No delay needed
    });

    it('attempts exactly 3 times before dead letter', async () => {
      const error = new Error('All fail');
      queryResults = [
        error, // attempt 0
        error, // attempt 1
        error, // attempt 2
        undefined, // dead letter
      ];

      const writePromise = service.write(basePayload);
      await vi.advanceTimersByTimeAsync(3100);
      await writePromise;

      expect(queryIndex).toBe(4);
    }, 10000);
  });
});
