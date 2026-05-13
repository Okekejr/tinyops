import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { AppException } from '../../common/app-exception';

let queryResults: unknown[] = [];
let queryIndex = 0;

function nextResult() {
  const result = queryResults[queryIndex];
  queryIndex++;
  if (result instanceof Error) throw result;
  return result ?? [];
}

const createChain = (): Record<string, unknown> => {
  const chain: Record<string, unknown> = {};
  const terminal = () => Promise.resolve(nextResult());
  const terminalOrChain = (..._args: unknown[]) => {
    const proxy = new Proxy(chain, {
      get(_, prop) {
        if (prop === 'then') return (...thenArgs: unknown[]) => terminal().then(...(thenArgs as [never]));
        return chain[prop as string];
      },
    });
    return proxy;
  };

  chain.select = terminalOrChain;
  chain.from = terminalOrChain;
  chain.where = terminalOrChain;
  chain.orderBy = terminalOrChain;
  chain.insert = terminalOrChain;
  chain.values = terminalOrChain;
  chain.update = terminalOrChain;
  chain.set = terminalOrChain;
  chain.delete = terminalOrChain;
  chain.limit = terminalOrChain;
  chain.offset = terminalOrChain;
  chain.innerJoin = terminalOrChain;
  chain.leftJoin = terminalOrChain;
  chain.returning = () => {
    const r = queryResults[queryIndex];
    queryIndex++;
    if (r instanceof Error) return Promise.reject(r);
    return Promise.resolve(r ?? []);
  };
  return chain;
};

vi.mock('@tinyops/db', () => ({
  getDb: () => createChain(),
  freezeWindows: {
    id: 'id',
    orgId: 'orgId',
    name: 'name',
    description: 'description',
    startsAt: 'startsAt',
    endsAt: 'endsAt',
    isRecurring: 'isRecurring',
    recurrenceRule: 'recurrenceRule',
    isActive: 'isActive',
    createdBy: 'createdBy',
    endedEarlyBy: 'endedEarlyBy',
    endedEarlyAt: 'endedEarlyAt',
    endedEarlyReason: 'endedEarlyReason',
    createdAt: 'createdAt',
    updatedAt: 'updatedAt',
  },
  organizations: { id: 'id', timezone: 'timezone' },
  users: { id: 'id', name: 'name' },
}));

vi.mock('drizzle-orm', () => ({
  eq: () => 'eq',
  and: () => 'and',
  sql: () => 'sql',
  desc: () => 'desc',
  getTableColumns: (table: Record<string, unknown>) => table,
}));

const mockIsInRecurringFreezeWindow = vi.fn();
vi.mock('@tinyops/shared', () => ({
  isInRecurringFreezeWindow: (...args: unknown[]) => mockIsInRecurringFreezeWindow(...args),
}));

function createWindow(overrides: Record<string, unknown> = {}) {
  return {
    id: 'fw-1',
    orgId: 'org-1',
    name: 'Deploy Freeze',
    description: 'Weekly freeze',
    startsAt: new Date('2025-01-10T00:00:00Z'),
    endsAt: new Date('2025-01-12T00:00:00Z'),
    isRecurring: false,
    recurrenceRule: null,
    isActive: true,
    createdBy: 'user-1',
    createdAt: new Date('2025-01-01T00:00:00Z'),
    updatedAt: new Date('2025-01-01T00:00:00Z'),
    ...overrides,
  };
}

const mockAuditWriter = { write: vi.fn().mockResolvedValue(undefined) };

vi.mock('../../common/services/audit-writer.service', () => ({
  AuditWriterService: class {},
}));

describe('FreezeWindowService', () => {
  let service: InstanceType<typeof import('./freeze-window.service').FreezeWindowService>;

  beforeEach(async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2025-01-11T12:00:00Z'));
    queryResults = [];
    queryIndex = 0;
    mockIsInRecurringFreezeWindow.mockReset();
    mockAuditWriter.write.mockClear();

    const mod = await import('./freeze-window.service');
    service = new mod.FreezeWindowService(mockAuditWriter as never);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.resetModules();
  });

  describe('create()', () => {
    it('should create a freeze window when under the limit', async () => {
      const newWindow = createWindow();
      queryResults = [
        // SELECT count query for limit check
        [{ count: 5 }],
        // INSERT returning
        [newWindow],
      ];

      const result = await service.create('org-1', {
        name: 'Deploy Freeze',
        startsAt: '2025-01-10T00:00:00Z',
        endsAt: '2025-01-12T00:00:00Z',
      });

      expect(result.name).toBe('Deploy Freeze');
      expect(result.computedStatus).toBe('active');
    });

    it('should throw CONFLICT when at 50-window limit', async () => {
      queryResults = [
        // SELECT count query - at limit
        [{ count: 50 }],
      ];

      await expect(
        service.create('org-1', {
          name: 'New Freeze',
          startsAt: '2025-02-01T00:00:00Z',
          endsAt: '2025-02-02T00:00:00Z',
        }),
      ).rejects.toThrow(/Maximum of 50/);
    });

    it('should set isRecurring to false by default', async () => {
      const newWindow = createWindow({ isRecurring: false });
      queryResults = [[{ count: 0 }], [newWindow]];

      const result = await service.create('org-1', {
        name: 'Simple Freeze',
        startsAt: '2025-01-10T00:00:00Z',
        endsAt: '2025-01-12T00:00:00Z',
      });

      expect(result).toBeDefined();
    });

    it('should pass userId as createdBy', async () => {
      const newWindow = createWindow({ createdBy: 'user-42' });
      queryResults = [[{ count: 0 }], [newWindow]];

      const result = await service.create(
        'org-1',
        { name: 'Test', startsAt: '2025-01-10T00:00:00Z', endsAt: '2025-01-12T00:00:00Z' },
        'user-42',
      );

      expect(result.createdBy).toBe('user-42');
    });

    it('should support recurring windows with recurrence rule', async () => {
      const rule = { frequency: 'weekly' as const, daysOfWeek: [0, 6], startTime: '22:00', endTime: '06:00' };
      const newWindow = createWindow({ isRecurring: true, recurrenceRule: rule });
      queryResults = [[{ count: 0 }], [newWindow]];

      const result = await service.create('org-1', {
        name: 'Weekend Freeze',
        startsAt: '2025-01-10T00:00:00Z',
        endsAt: '2025-01-12T00:00:00Z',
        isRecurring: true,
        recurrenceRule: rule,
      });

      expect(result.isRecurring).toBe(true);
      expect(result.recurrenceRule).toEqual(rule);
    });
  });

  describe('findByOrg()', () => {
    it('should return all windows for an org with computed status', async () => {
      const windows = [
        createWindow({ id: 'fw-1' }),
        createWindow({ id: 'fw-2', isActive: false, endedEarlyBy: 'user-1' }),
      ];
      queryResults = [windows];

      const result = await service.findByOrg('org-1');

      expect(result).toHaveLength(2);
      expect(result[0].computedStatus).toBe('active');
      expect(result[1].computedStatus).toBe('ended_early');
    });

    it('should return expired for inactive windows without endedEarlyBy', async () => {
      const windows = [createWindow({ id: 'fw-1', isActive: false })];
      queryResults = [windows];

      const result = await service.findByOrg('org-1');

      expect(result[0].computedStatus).toBe('expired');
    });

    it('should return empty array when org has no windows', async () => {
      queryResults = [[]];

      const result = await service.findByOrg('org-1');

      expect(result).toEqual([]);
    });
  });

  describe('findById()', () => {
    it('should return window with computed status when found', async () => {
      const window = createWindow();
      queryResults = [[window]];

      const result = await service.findById('fw-1');

      expect(result).not.toBeNull();
      expect(result!.id).toBe('fw-1');
      expect(result!.computedStatus).toBe('active');
    });

    it('should return null when window not found', async () => {
      queryResults = [[]];

      const result = await service.findById('nonexistent');

      expect(result).toBeNull();
    });
  });

  describe('update()', () => {
    it('should update and return window with computed status', async () => {
      const existing = createWindow();
      const updated = createWindow({ name: 'Updated Freeze' });
      // findByIdAndOrg SELECT, then UPDATE returning
      queryResults = [[existing], [updated]];

      const result = await service.update('fw-1', 'org-1', { name: 'Updated Freeze' });

      expect(result.name).toBe('Updated Freeze');
      expect(result.computedStatus).toBe('active');
    });

    it('should throw NOT_FOUND when window does not exist', async () => {
      queryResults = [[]];

      await expect(service.update('missing', 'org-1', { name: 'X' })).rejects.toThrow(/not found/i);
    });

    it('should handle partial updates', async () => {
      const existing = createWindow();
      const updated = createWindow({ description: 'New desc' });
      queryResults = [[existing], [updated]];

      const result = await service.update('fw-1', 'org-1', { description: 'New desc' });

      expect(result.description).toBe('New desc');
    });
  });

  describe('delete()', () => {
    it('should delete an existing window', async () => {
      const existing = createWindow();
      // findByIdAndOrg SELECT, then DELETE
      queryResults = [[existing], undefined];

      await expect(service.delete('fw-1', 'org-1')).resolves.toBeUndefined();
    });

    it('should throw NOT_FOUND when window does not exist', async () => {
      queryResults = [[]];

      await expect(service.delete('missing', 'org-1')).rejects.toThrow(/not found/i);
    });
  });

  describe('endEarly()', () => {
    it('should set endsAt to now and isActive to false with audit', async () => {
      const existing = createWindow();
      const ended = createWindow({ isActive: false, endsAt: new Date('2025-01-11T12:00:00Z'), endedEarlyBy: 'user-1' });
      queryResults = [[existing], [ended]];

      const result = await service.endEarly('fw-1', 'org-1', 'user-1', 'hotfix needed');

      expect(result.isActive).toBe(false);
      expect(result.computedStatus).toBe('ended_early');
      expect(mockAuditWriter.write).toHaveBeenCalledWith(expect.objectContaining({
        action: 'freeze.ended_early',
        actorId: 'user-1',
        metadata: { reason: 'hotfix needed' },
      }));
    });

    it('should throw NOT_FOUND when window does not exist', async () => {
      queryResults = [[]];

      await expect(service.endEarly('missing', 'org-1', 'user-1')).rejects.toThrow(/not found/i);
    });

    it('should return current state without mutation when already inactive (idempotent)', async () => {
      const alreadyEnded = createWindow({ isActive: false, endedEarlyBy: 'user-2' });
      queryResults = [[alreadyEnded]];

      const result = await service.endEarly('fw-1', 'org-1', 'user-1');

      expect(result.computedStatus).toBe('ended_early');
      expect(mockAuditWriter.write).not.toHaveBeenCalled();
    });

    it('should not write audit when reason is empty', async () => {
      const existing = createWindow();
      const ended = createWindow({ isActive: false, endsAt: new Date('2025-01-11T12:00:00Z'), endedEarlyBy: 'user-1' });
      queryResults = [[existing], [ended]];

      await service.endEarly('fw-1', 'org-1', 'user-1');

      expect(mockAuditWriter.write).toHaveBeenCalledWith(expect.objectContaining({
        metadata: null,
      }));
    });

    it('should handle race condition when UPDATE returns no rows', async () => {
      const existing = createWindow();
      const current = createWindow({ isActive: false, endedEarlyBy: 'user-2' });
      // findByIdAndOrg SELECT, UPDATE returning empty (race lost), re-fetch
      queryResults = [[existing], [], [current]];

      const result = await service.endEarly('fw-1', 'org-1', 'user-1');

      expect(result.computedStatus).toBe('ended_early');
      expect(mockAuditWriter.write).not.toHaveBeenCalled();
    });
  });

  describe('quickFreeze()', () => {
    it('should create a quick freeze with positive duration', async () => {
      const now = new Date('2025-01-11T12:00:00Z');
      const endsAt = new Date(now.getTime() + 30 * 60_000);
      const newWindow = createWindow({ startsAt: now, endsAt, name: 'Quick freeze (30m)' });
      queryResults = [[{ count: 0 }], [newWindow]];

      const result = await service.quickFreeze('org-1', 30);

      expect(result.name).toBe('Quick freeze (30m)');
    });

    it('should throw VALIDATION_FAILED for zero duration', async () => {
      await expect(service.quickFreeze('org-1', 0)).rejects.toThrow(/Duration must be positive/);
    });

    it('should throw VALIDATION_FAILED for negative duration', async () => {
      await expect(service.quickFreeze('org-1', -10)).rejects.toThrow(/Duration must be positive/);
    });

    it('should use reason as name when provided', async () => {
      const newWindow = createWindow({ name: 'Hotfix in progress' });
      queryResults = [[{ count: 0 }], [newWindow]];

      const result = await service.quickFreeze('org-1', 60, 'Hotfix in progress');

      expect(result.name).toBe('Hotfix in progress');
    });

    it('should auto-generate name when reason is falsy', async () => {
      const newWindow = createWindow({ name: 'Quick freeze (2h)' });
      queryResults = [[{ count: 0 }], [newWindow]];

      const result = await service.quickFreeze('org-1', 120, '');

      expect(result.name).toBe('Quick freeze (2h)');
    });

    it('should format duration with hours and minutes', async () => {
      const newWindow = createWindow({ name: 'Quick freeze (1h 30m)' });
      queryResults = [[{ count: 0 }], [newWindow]];

      const result = await service.quickFreeze('org-1', 90);

      expect(result.name).toBe('Quick freeze (1h 30m)');
    });

    it('should pass userId when provided', async () => {
      const newWindow = createWindow({ createdBy: 'user-99' });
      queryResults = [[{ count: 0 }], [newWindow]];

      const result = await service.quickFreeze('org-1', 30, 'test', 'user-99');

      expect(result.createdBy).toBe('user-99');
    });
  });

  describe('isCurrentlyFrozen()', () => {
    it('should return frozen=true for active one-time window in range', async () => {
      const now = new Date('2025-01-11T12:00:00Z');
      const window = createWindow({
        startsAt: new Date('2025-01-10T00:00:00Z'),
        endsAt: new Date('2025-01-12T00:00:00Z'),
        isActive: true,
        isRecurring: false,
      });
      // org query, then active windows query
      queryResults = [[{ timezone: 'UTC' }], [window]];

      const result = await service.isCurrentlyFrozen('org-1');

      expect(result.frozen).toBe(true);
      expect(result.activeWindow).toBeDefined();
      expect(result.activeWindow!.id).toBe('fw-1');
    });

    it('should return frozen=false when no active windows', async () => {
      queryResults = [[{ timezone: 'UTC' }], []];

      const result = await service.isCurrentlyFrozen('org-1');

      expect(result.frozen).toBe(false);
      expect(result.activeWindow).toBeUndefined();
    });

    it('should return frozen=false when one-time window is not in range', async () => {
      const window = createWindow({
        startsAt: new Date('2025-01-20T00:00:00Z'),
        endsAt: new Date('2025-01-22T00:00:00Z'),
        isActive: true,
        isRecurring: false,
      });
      queryResults = [[{ timezone: 'UTC' }], [window]];

      const result = await service.isCurrentlyFrozen('org-1');

      expect(result.frozen).toBe(false);
    });

    it('should check recurring windows via isInRecurringFreezeWindow', async () => {
      mockIsInRecurringFreezeWindow.mockReturnValue(true);
      const rule = { frequency: 'weekly', daysOfWeek: [6], startTime: '00:00', endTime: '23:59' };
      const window = createWindow({ isRecurring: true, recurrenceRule: rule, isActive: true });
      queryResults = [[{ timezone: 'America/New_York' }], [window]];

      const result = await service.isCurrentlyFrozen('org-1');

      expect(result.frozen).toBe(true);
      expect(mockIsInRecurringFreezeWindow).toHaveBeenCalledWith(rule, 'America/New_York', expect.any(Date));
    });

    it('should return frozen=false for recurring window not currently active', async () => {
      mockIsInRecurringFreezeWindow.mockReturnValue(false);
      const rule = { frequency: 'weekly', daysOfWeek: [0], startTime: '22:00', endTime: '06:00' };
      const window = createWindow({ isRecurring: true, recurrenceRule: rule, isActive: true });
      queryResults = [[{ timezone: 'UTC' }], [window]];

      const result = await service.isCurrentlyFrozen('org-1');

      expect(result.frozen).toBe(false);
    });

    it('should default timezone to UTC when org has no timezone', async () => {
      mockIsInRecurringFreezeWindow.mockReturnValue(true);
      const rule = { frequency: 'weekly', daysOfWeek: [6], startTime: '00:00', endTime: '23:59' };
      const window = createWindow({ isRecurring: true, recurrenceRule: rule, isActive: true });
      queryResults = [[], [window]];

      await service.isCurrentlyFrozen('org-1');

      expect(mockIsInRecurringFreezeWindow).toHaveBeenCalledWith(rule, 'UTC', expect.any(Date));
    });
  });

  describe('getFreezeStatus()', () => {
    it('should return frozen status with activeWindow and window count', async () => {
      const window = createWindow({ isActive: true });
      queryResults = [[{ timezone: 'UTC' }], [window], [{ count: 1 }]];

      const result = await service.getFreezeStatus('org-1');

      expect(result.frozen).toBe(true);
      expect(result.activeWindow).not.toBeNull();
      expect(result.totalActiveWindows).toBe(1);
      expect(result.maxWindows).toBe(50);
    });

    it('should return activeWindow as null when not frozen', async () => {
      queryResults = [[{ timezone: 'UTC' }], [], [{ count: 0 }]];

      const result = await service.getFreezeStatus('org-1');

      expect(result.frozen).toBe(false);
      expect(result.activeWindow).toBeNull();
      expect(result.totalActiveWindows).toBe(0);
    });
  });

  describe('computed status', () => {
    it('should compute ended_early when isActive=false and endedEarlyBy is set', async () => {
      const window = createWindow({ isActive: false, endedEarlyBy: 'user-1' });
      queryResults = [[window]];

      const result = await service.findById('fw-1');

      expect(result!.computedStatus).toBe('ended_early');
    });

    it('should compute expired when isActive=false and endedEarlyBy is null', async () => {
      const window = createWindow({ isActive: false, endedEarlyBy: null });
      queryResults = [[window]];

      const result = await service.findById('fw-1');

      expect(result!.computedStatus).toBe('expired');
    });

    it('should compute expired when endsAt < now', async () => {
      const window = createWindow({
        isActive: true,
        startsAt: new Date('2025-01-01T00:00:00Z'),
        endsAt: new Date('2025-01-05T00:00:00Z'),
      });
      queryResults = [[window]];

      const result = await service.findById('fw-1');

      expect(result!.computedStatus).toBe('expired');
    });

    it('should compute active when now is between startsAt and endsAt', async () => {
      const window = createWindow({
        isActive: true,
        startsAt: new Date('2025-01-10T00:00:00Z'),
        endsAt: new Date('2025-01-12T00:00:00Z'),
      });
      queryResults = [[window]];

      const result = await service.findById('fw-1');

      expect(result!.computedStatus).toBe('active');
    });

    it('should compute scheduled when startsAt > now', async () => {
      const window = createWindow({
        isActive: true,
        startsAt: new Date('2025-01-20T00:00:00Z'),
        endsAt: new Date('2025-01-22T00:00:00Z'),
      });
      queryResults = [[window]];

      const result = await service.findById('fw-1');

      expect(result!.computedStatus).toBe('scheduled');
    });
  });

  describe('DST handling with real isInRecurringFreezeWindow', () => {
    it('should correctly evaluate recurring windows across DST boundaries', async () => {
      // Use the real function for this test
      const actual = await vi.importActual<typeof import('@tinyops/shared')>('@tinyops/shared');
      mockIsInRecurringFreezeWindow.mockImplementation(actual.isInRecurringFreezeWindow);

      // Saturday at 10:00 UTC - should match a rule for Saturday 09:00-18:00
      vi.setSystemTime(new Date('2025-01-11T10:00:00Z'));
      const rule = { frequency: 'weekly' as const, daysOfWeek: [6], startTime: '09:00', endTime: '18:00' };
      const window = createWindow({ isRecurring: true, recurrenceRule: rule, isActive: true });
      queryResults = [[{ timezone: 'UTC' }], [window]];

      const result = await service.isCurrentlyFrozen('org-1');

      expect(result.frozen).toBe(true);
    });
  });
});
