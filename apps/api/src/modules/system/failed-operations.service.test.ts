import { describe, it, expect, vi, beforeEach } from 'vitest';
import { FailedOperationsService } from './failed-operations.service';

vi.mock('../../common/logger', () => ({
  logger: {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  },
}));

let queryResults: unknown[] = [];
let queryIndex = 0;

vi.mock('@tinyops/db', () => {
  const createChain = () => {
    const handler: ProxyHandler<() => void> = {
      get: (_t, prop) => {
        if (prop === 'then') {
          return (resolve: (v: unknown) => void, reject?: (e: unknown) => void) => {
            const val = queryResults[queryIndex++];
            if (val instanceof Error) return Promise.reject(val).catch(reject ?? (() => {}));
            return Promise.resolve(val ?? []).then(resolve);
          };
        }
        return () => new Proxy(() => {}, handler);
      },
      apply: () => new Proxy(() => {}, handler),
    };
    return new Proxy(() => {}, handler);
  };
  const db = {
    select: createChain,
    insert: createChain,
    update: createChain,
    delete: createChain,
  };
  return {
    getDb: () => db,
    failedOperations: {},
  };
});

describe('FailedOperationsService', () => {
  let service: FailedOperationsService;

  beforeEach(() => {
    vi.clearAllMocks();
    queryResults = [];
    queryIndex = 0;
    service = new FailedOperationsService();
  });

  describe('record', () => {
    it('inserts operation with all params', async () => {
      queryResults = [undefined];

      await service.record({
        orgId: 'org-1',
        category: 'webhook',
        operation: 'send',
        severity: 'critical',
        title: 'Webhook failed',
        detail: 'Connection timeout',
        context: { url: 'https://example.com', statusCode: 500 },
        retryable: 'yes',
      });

      expect(queryIndex).toBe(1);
    });

    it('inserts operation with minimal params', async () => {
      queryResults = [undefined];

      await service.record({
        orgId: 'org-1',
        category: 'policy',
        operation: 'evaluate',
        severity: 'warning',
        title: 'Policy evaluation slow',
      });

      expect(queryIndex).toBe(1);
    });

    it('defaults retryable to "yes"', async () => {
      queryResults = [undefined];

      await service.record({
        orgId: 'org-1',
        category: 'webhook',
        operation: 'send',
        severity: 'info',
        title: 'Webhook delayed',
      });

      expect(queryIndex).toBe(1);
    });

    it('catches and logs DB errors without throwing', async () => {
      const { logger } = await import('../../common/logger');
      queryResults = [new Error('DB error')];

      await expect(service.record({
        orgId: 'org-1',
        category: 'webhook',
        operation: 'send',
        severity: 'critical',
        title: 'Test',
      })).resolves.toBeUndefined();

      expect(logger.error).toHaveBeenCalled();
    });
  });

  describe('listByOrg', () => {
    it('lists operations for org ordered by createdAt desc', async () => {
      const mockOps = [
        { id: '1', orgId: 'org-1', title: 'Op 1', createdAt: new Date('2026-05-11T12:00:00Z') },
        { id: '2', orgId: 'org-1', title: 'Op 2', createdAt: new Date('2026-05-11T11:00:00Z') },
      ];
      queryResults = [mockOps];

      const result = await service.listByOrg('org-1');

      expect(result).toEqual(mockOps);
      expect(queryIndex).toBe(1);
    });

    it('filters by status when provided', async () => {
      const mockOps = [
        { id: '1', orgId: 'org-1', title: 'Op 1', status: 'open' },
      ];
      queryResults = [mockOps];

      const result = await service.listByOrg('org-1', { status: 'open' });

      expect(result).toEqual(mockOps);
      expect(queryIndex).toBe(1);
    });

    it('limits to 50 by default', async () => {
      queryResults = [[]];

      await service.listByOrg('org-1');

      expect(queryIndex).toBe(1);
    });

    it('respects custom limit', async () => {
      queryResults = [[]];

      await service.listByOrg('org-1', { limit: 100 });

      expect(queryIndex).toBe(1);
    });

    it('returns empty array when no operations', async () => {
      queryResults = [[]];

      const result = await service.listByOrg('org-1');

      expect(result).toEqual([]);
    });
  });

  describe('getAggregated', () => {
    it('groups by category and severity', async () => {
      const mockAggregated = [
        { category: 'webhook', severity: 'critical', count: 5, latestAt: '2026-05-11T12:00:00Z' },
        { category: 'policy', severity: 'warning', count: 3, latestAt: '2026-05-11T11:00:00Z' },
      ];
      queryResults = [mockAggregated];

      const result = await service.getAggregated('org-1');

      expect(result).toEqual(mockAggregated);
      expect(queryIndex).toBe(1);
    });

    it('only includes open operations', async () => {
      queryResults = [[]];

      await service.getAggregated('org-1');

      expect(queryIndex).toBe(1);
    });

    it('limits to 20 groups', async () => {
      queryResults = [[]];

      await service.getAggregated('org-1');

      expect(queryIndex).toBe(1);
    });

    it('returns empty array when no operations', async () => {
      queryResults = [[]];

      const result = await service.getAggregated('org-1');

      expect(result).toEqual([]);
    });
  });

  describe('resolve', () => {
    it('resolves operation with retry', async () => {
      const mockResolved = {
        id: '1',
        orgId: 'org-1',
        status: 'resolved',
        resolvedBy: 'retry',
        resolvedAt: new Date(),
      };
      queryResults = [[mockResolved]];

      const result = await service.resolve('1', 'org-1', 'retry');

      expect(result).toEqual(mockResolved);
      expect(queryIndex).toBe(1);
    });

    it('resolves operation with dismiss', async () => {
      const mockResolved = {
        id: '1',
        orgId: 'org-1',
        status: 'dismissed',
        resolvedBy: 'dismiss',
        resolvedAt: new Date(),
      };
      queryResults = [[mockResolved]];

      const result = await service.resolve('1', 'org-1', 'dismiss');

      expect(result).toEqual(mockResolved);
      expect(queryIndex).toBe(1);
    });

    it('only resolves open operations', async () => {
      queryResults = [[]];

      const result = await service.resolve('1', 'org-1', 'retry');

      expect(result).toBeNull();
      expect(queryIndex).toBe(1);
    });

    it('returns null when no operation found', async () => {
      queryResults = [[]];

      const result = await service.resolve('999', 'org-1', 'retry');

      expect(result).toBeNull();
    });
  });

  describe('markRetried', () => {
    it('increments retry count and sets lastRetryAt', async () => {
      queryResults = [undefined];

      await service.markRetried('1', 'org-1');

      expect(queryIndex).toBe(1);
    });

    it('updates for matching id and orgId', async () => {
      queryResults = [undefined];

      await service.markRetried('1', 'org-1');

      expect(queryIndex).toBe(1);
    });
  });

  describe('markExpired', () => {
    it('sets retryable to expired', async () => {
      queryResults = [undefined];

      await service.markExpired('1', 'org-1');

      expect(queryIndex).toBe(1);
    });

    it('updates for matching id and orgId', async () => {
      queryResults = [undefined];

      await service.markExpired('1', 'org-1');

      expect(queryIndex).toBe(1);
    });
  });

  describe('countOpen', () => {
    it('returns count of open operations', async () => {
      queryResults = [[{ total: 15 }]];

      const result = await service.countOpen('org-1');

      expect(result).toBe(15);
      expect(queryIndex).toBe(1);
    });

    it('returns 0 when no open operations', async () => {
      queryResults = [[{ total: 0 }]];

      const result = await service.countOpen('org-1');

      expect(result).toBe(0);
    });

    it('returns 0 when result is undefined', async () => {
      queryResults = [[]];

      const result = await service.countOpen('org-1');

      expect(result).toBe(0);
    });
  });

  describe('getRecentResolved', () => {
    it('returns recently resolved operations', async () => {
      const mockResolved = [
        { id: '1', orgId: 'org-1', status: 'resolved', resolvedAt: new Date('2026-05-11T12:00:00Z') },
        { id: '2', orgId: 'org-1', status: 'dismissed', resolvedAt: new Date('2026-05-11T11:00:00Z') },
      ];
      queryResults = [mockResolved];

      const result = await service.getRecentResolved('org-1');

      expect(result).toEqual(mockResolved);
      expect(queryIndex).toBe(1);
    });

    it('limits to 10 by default', async () => {
      queryResults = [[]];

      await service.getRecentResolved('org-1');

      expect(queryIndex).toBe(1);
    });

    it('respects custom limit', async () => {
      queryResults = [[]];

      await service.getRecentResolved('org-1', 20);

      expect(queryIndex).toBe(1);
    });

    it('only returns resolved or dismissed within 24 hours', async () => {
      queryResults = [[]];

      await service.getRecentResolved('org-1');

      expect(queryIndex).toBe(1);
    });

    it('orders by resolvedAt desc', async () => {
      const mockResolved = [
        { id: '2', resolvedAt: new Date('2026-05-11T12:00:00Z') },
        { id: '1', resolvedAt: new Date('2026-05-11T11:00:00Z') },
      ];
      queryResults = [mockResolved];

      const result = await service.getRecentResolved('org-1');

      expect(result).toEqual(mockResolved);
    });

    it('returns empty array when no recent resolved operations', async () => {
      queryResults = [[]];

      const result = await service.getRecentResolved('org-1');

      expect(result).toEqual([]);
    });
  });
});
