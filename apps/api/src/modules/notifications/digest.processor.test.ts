import { describe, it, expect, vi, beforeEach } from 'vitest';
import { DigestProcessor } from './digest.processor';
import { logger } from '../../common/logger';

vi.mock('../../common/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

const mockLogger = logger as unknown as { info: ReturnType<typeof vi.fn>; warn: ReturnType<typeof vi.fn>; error: ReturnType<typeof vi.fn> };

let selectResult: unknown[] = [];
let selectIndex = 0;

vi.mock('@tinyops/db', () => {
  const createChain = () => {
    const chain: Record<string, unknown> = {};
    const terminalMethods = ['limit', 'values'];
    const allMethods = [
      'select', 'from', 'where', 'limit', 'orderBy', 'innerJoin',
      'insert', 'values', 'update', 'set',
    ];
    for (const m of allMethods) {
      chain[m] = vi.fn(() => {
        if (terminalMethods.includes(m)) {
          const result = selectResult[selectIndex] ?? [];
          selectIndex++;
          return Promise.resolve(result);
        }
        return chain;
      });
    }
    chain.then = (resolve: (v: unknown) => void) => {
      const result = selectResult[selectIndex] ?? [];
      selectIndex++;
      return Promise.resolve(result).then(resolve);
    };
    return chain;
  };

  return {
    getDb: () => ({
      select: () => createChain(),
      insert: () => createChain(),
      update: () => createChain(),
    }),
    notifications: {
      id: 'id', userId: 'user_id', orgId: 'org_id', category: 'category',
      title: 'title', body: 'body', actionUrl: 'action_url',
      emailSentAt: 'email_sent_at', createdAt: 'created_at',
      severity: 'severity', resourceId: 'resource_id', resourceType: 'resource_type',
    },
    organizations: { id: 'id', timezone: 'timezone', ownerId: 'owner_id' },
    orgMembers: { userId: 'user_id', orgId: 'org_id' },
    users: { id: 'id', email: 'email', name: 'name' },
    notificationPreferences: {
      userId: 'user_id', orgId: 'org_id', category: 'category',
      emailFrequency: 'email_frequency',
    },
  };
});

describe('DigestProcessor', () => {
  let mockEmailQueue: { queueEmail: ReturnType<typeof vi.fn> };
  let mockNotificationsService: { getOrCreateUnsubscribeToken: ReturnType<typeof vi.fn> };
  let mockRedis: { get: ReturnType<typeof vi.fn>; set: ReturnType<typeof vi.fn>; del: ReturnType<typeof vi.fn> };
  let processor: DigestProcessor;

  beforeEach(() => {
    vi.stubEnv('FRONTEND_URL', 'https://app.tinyops.cc');
    selectResult = [];
    selectIndex = 0;
    mockEmailQueue = { queueEmail: vi.fn().mockResolvedValue(true) };
    mockNotificationsService = { getOrCreateUnsubscribeToken: vi.fn().mockResolvedValue('token-123') };
    mockRedis = { get: vi.fn().mockResolvedValue(null), set: vi.fn(), del: vi.fn() };
    processor = new DigestProcessor(
      mockEmailQueue as never,
      mockNotificationsService as never,
      mockRedis as never,
    );
  });

  describe('process()', () => {
    it('returns metrics after processing', async () => {
      selectResult = [
        [], // first org batch returns empty = no orgs
      ];

      const result = await processor.process({ data: {} } as never);

      expect(result).toEqual(
        expect.objectContaining({
          orgsProcessed: expect.any(Number),
          digestsSent: expect.any(Number),
          durationMs: expect.any(Number),
        }),
      );
    });

    it('persists cursor in Redis between batches', async () => {
      selectResult = [
        [{ id: 'org-1', timezone: 'UTC', ownerId: 'owner-1' }],
        [], // members for org-1 (hour check will skip since UTC may not be >= 9)
        [], // second batch empty
      ];

      await processor.process({ data: {} } as never);

      expect(mockRedis.del).toHaveBeenCalledWith('digest:cursor');
    });

    it('resumes from Redis cursor if available', async () => {
      mockRedis.get.mockResolvedValue('cursor-org-id');
      selectResult = [[]];

      await processor.process({ data: {} } as never);

      expect(mockRedis.get).toHaveBeenCalledWith('digest:cursor');
    });
  });

  describe('isValidTimezone()', () => {
    it('returns true for valid IANA timezone', () => {
      const result = (processor as unknown as { isValidTimezone: (tz: string) => boolean })
        .isValidTimezone('America/New_York');

      expect(result).toBe(true);
    });

    it('returns false for invalid timezone', () => {
      const result = (processor as unknown as { isValidTimezone: (tz: string) => boolean })
        .isValidTimezone('Invalid/Timezone');

      expect(result).toBe(false);
    });

    it('returns true for UTC', () => {
      const result = (processor as unknown as { isValidTimezone: (tz: string) => boolean })
        .isValidTimezone('UTC');

      expect(result).toBe(true);
    });
  });

  describe('getDateStringInTimezone()', () => {
    it('returns YYYY-MM-DD format for valid timezone', () => {
      const date = new Date('2026-05-01T15:00:00Z');
      const result = (processor as unknown as { getDateStringInTimezone: (d: Date, tz: string, orgId: string) => string })
        .getDateStringInTimezone(date, 'America/New_York', 'org-1');

      expect(result).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    });

    it('falls back to UTC ISO string for invalid timezone and logs error', () => {
      const date = new Date('2026-05-01T15:00:00Z');
      const result = (processor as unknown as { getDateStringInTimezone: (d: Date, tz: string, orgId: string) => string })
        .getDateStringInTimezone(date, 'Invalid/Timezone', 'org-1');

      expect(result).toBe('2026-05-01');
      expect(mockLogger.error).toHaveBeenCalledWith(
        expect.objectContaining({ timezone: 'Invalid/Timezone', orgId: 'org-1' }),
        expect.any(String),
      );
    });
  });

  describe('getHourInTimezone()', () => {
    it('returns correct hour for valid timezone', () => {
      const date = new Date('2026-05-01T15:00:00Z');
      const result = (processor as unknown as { getHourInTimezone: (d: Date, tz: string, orgId: string) => number })
        .getHourInTimezone(date, 'America/New_York', 'org-1');

      expect(result).toBe(11); // EDT = UTC-4
    });

    it('falls back to UTC hours for invalid timezone and logs error', () => {
      const date = new Date('2026-05-01T15:00:00Z');
      const result = (processor as unknown as { getHourInTimezone: (d: Date, tz: string, orgId: string) => number })
        .getHourInTimezone(date, 'Invalid/Timezone', 'org-1');

      expect(result).toBe(15);
      expect(mockLogger.error).toHaveBeenCalledWith(
        expect.objectContaining({ timezone: 'Invalid/Timezone', orgId: 'org-1' }),
        expect.any(String),
      );
    });
  });

  describe('formatDateForEmail()', () => {
    it('formats date with valid timezone', () => {
      const date = new Date('2026-05-01T15:00:00Z');
      const result = (processor as unknown as { formatDateForEmail: (d: Date, tz: string) => string })
        .formatDateForEmail(date, 'America/New_York');

      expect(result).toContain('May');
      expect(result).toContain('2026');
    });

    it('falls back to UTC formatting for invalid timezone', () => {
      const date = new Date('2026-05-01T15:00:00Z');
      const result = (processor as unknown as { formatDateForEmail: (d: Date, tz: string) => string })
        .formatDateForEmail(date, 'Invalid/Timezone');

      expect(result).toContain('May');
      expect(result).toContain('2026');
    });
  });

  describe('processOrg() with invalid timezone', () => {
    it('skips org and returns 0 when timezone is invalid', async () => {
      selectResult = [];
      selectIndex = 0;

      const org = { id: 'org-1', timezone: 'Invalid/Timezone', ownerId: 'owner-1' };

      // Mock: dedup query returns empty (no recent notification)
      selectResult = [[]];

      const processOrg = (processor as unknown as { processOrg: (org: { id: string; timezone: string; ownerId: string }) => Promise<number> }).processOrg.bind(processor);
      const result = await processOrg(org);

      expect(result).toBe(0);
      expect(mockLogger.error).toHaveBeenCalledWith(
        expect.objectContaining({ timezone: 'Invalid/Timezone', orgId: 'org-1' }),
        'Invalid timezone in org — skipping digest',
      );
    });
  });
});
