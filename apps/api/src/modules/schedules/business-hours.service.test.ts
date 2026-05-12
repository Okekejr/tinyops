import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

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
  chain.onConflictDoUpdate = terminalOrChain;
  chain.update = terminalOrChain;
  chain.set = terminalOrChain;
  chain.delete = terminalOrChain;
  chain.limit = terminalOrChain;
  chain.offset = terminalOrChain;
  chain.innerJoin = terminalOrChain;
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
  businessHours: {
    id: 'id',
    orgId: 'orgId',
    schedule: 'schedule',
    isEnabled: 'isEnabled',
    createdAt: 'createdAt',
    updatedAt: 'updatedAt',
  },
  organizations: { id: 'id', timezone: 'timezone', updatedAt: 'updatedAt' },
}));

vi.mock('drizzle-orm', () => ({
  eq: () => 'eq',
  and: () => 'and',
}));

const mockToZonedTime = vi.fn();
vi.mock('date-fns-tz', () => ({
  toZonedTime: (...args: unknown[]) => mockToZonedTime(...args),
}));

const standardSchedule = {
  monday: { enabled: true, start: '09:00', end: '17:00' },
  tuesday: { enabled: true, start: '09:00', end: '17:00' },
  wednesday: { enabled: true, start: '09:00', end: '17:00' },
  thursday: { enabled: true, start: '09:00', end: '17:00' },
  friday: { enabled: true, start: '09:00', end: '17:00' },
  saturday: { enabled: false, start: '09:00', end: '17:00' },
  sunday: { enabled: false, start: '09:00', end: '17:00' },
};

function createBusinessHoursRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 'bh-1',
    orgId: 'org-1',
    schedule: standardSchedule,
    isEnabled: true,
    createdAt: new Date('2025-01-01T00:00:00Z'),
    updatedAt: new Date('2025-01-01T00:00:00Z'),
    ...overrides,
  };
}

const mockEventEmitter = { emit: vi.fn() } as any;

describe('BusinessHoursService', () => {
  let service: InstanceType<typeof import('./business-hours.service').BusinessHoursService>;

  beforeEach(async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2025-01-13T14:00:00Z')); // Monday 2pm UTC
    queryResults = [];
    queryIndex = 0;
    mockToZonedTime.mockReset();
    mockEventEmitter.emit.mockClear();

    const mod = await import('./business-hours.service');
    service = new mod.BusinessHoursService(mockEventEmitter);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.resetModules();
  });

  describe('getByOrgId()', () => {
    it('should return business hours row when found', async () => {
      const row = createBusinessHoursRow();
      queryResults = [[row]];

      const result = await service.getByOrgId('org-1');

      expect(result).toEqual(row);
    });

    it('should return null when no business hours configured', async () => {
      queryResults = [[]];

      const result = await service.getByOrgId('org-1');

      expect(result).toBeNull();
    });
  });

  describe('upsert()', () => {
    it('should update existing business hours when row exists', async () => {
      const updated = createBusinessHoursRow({ updatedAt: new Date() });
      // Single atomic INSERT...ON CONFLICT DO UPDATE with returning
      queryResults = [[updated]];

      const result = await service.upsert('org-1', standardSchedule);

      expect(result).toEqual(updated);
    });

    it('should insert new business hours when no row exists', async () => {
      const created = createBusinessHoursRow();
      // Single atomic INSERT...ON CONFLICT DO UPDATE with returning
      queryResults = [[created]];

      const result = await service.upsert('org-1', standardSchedule);

      expect(result).toEqual(created);
    });

    it('should invalidate cache on upsert', async () => {
      // First call - populate cache via isCurrentlyBusinessHours
      mockToZonedTime.mockReturnValue(new Date('2025-01-13T14:00:00Z')); // Monday 2pm
      const row = createBusinessHoursRow();
      queryResults = [[row], [{ timezone: 'UTC' }]];
      await service.isCurrentlyBusinessHours('org-1');

      // Now upsert should invalidate cache
      queryIndex = 0;
      const updated = createBusinessHoursRow();
      queryResults = [[updated]];
      await service.upsert('org-1', standardSchedule);

      // Next call should query DB again (cache invalidated)
      queryIndex = 0;
      queryResults = [[row], [{ timezone: 'UTC' }]];
      mockToZonedTime.mockReturnValue(new Date('2025-01-13T14:00:00Z'));
      await service.isCurrentlyBusinessHours('org-1');
      // If cache was not invalidated, this would not consume queryResults
      expect(queryIndex).toBeGreaterThan(0);
    });
  });

  describe('isCurrentlyBusinessHours()', () => {
    it('should return true when within business hours', async () => {
      // Mock: Monday at 10:00
      mockToZonedTime.mockReturnValue(new Date(2025, 0, 13, 10, 0)); // Monday 10am
      const row = createBusinessHoursRow();
      queryResults = [[row], [{ timezone: 'America/New_York' }]];

      const result = await service.isCurrentlyBusinessHours('org-1');

      expect(result).toBe(true);
    });

    it('should return false when outside business hours', async () => {
      // Mock: Monday at 20:00
      mockToZonedTime.mockReturnValue(new Date(2025, 0, 13, 20, 0)); // Monday 8pm
      const row = createBusinessHoursRow();
      queryResults = [[row], [{ timezone: 'UTC' }]];

      const result = await service.isCurrentlyBusinessHours('org-1');

      expect(result).toBe(false);
    });

    it('should return false when day is not enabled', async () => {
      // Mock: Saturday at 10:00
      mockToZonedTime.mockReturnValue(new Date(2025, 0, 11, 10, 0)); // Saturday 10am
      const row = createBusinessHoursRow();
      queryResults = [[row], [{ timezone: 'UTC' }]];

      const result = await service.isCurrentlyBusinessHours('org-1');

      expect(result).toBe(false);
    });

    it('should return true when business hours are not configured (no row)', async () => {
      queryResults = [[], [{ timezone: 'UTC' }]];

      const result = await service.isCurrentlyBusinessHours('org-1');

      expect(result).toBe(true);
    });

    it('should return true when business hours are disabled', async () => {
      const row = createBusinessHoursRow({ isEnabled: false });
      queryResults = [[row], [{ timezone: 'UTC' }]];

      const result = await service.isCurrentlyBusinessHours('org-1');

      expect(result).toBe(true);
    });

    it('should use cache on second call within TTL', async () => {
      mockToZonedTime.mockReturnValue(new Date(2025, 0, 13, 10, 0)); // Monday 10am
      const row = createBusinessHoursRow();
      queryResults = [[row], [{ timezone: 'UTC' }]];

      await service.isCurrentlyBusinessHours('org-1');

      // Second call - should use cache, no new DB queries needed
      const result = await service.isCurrentlyBusinessHours('org-1');

      expect(result).toBe(true);
      // queryIndex stays at 2 if cache was used (no additional queries)
      expect(queryIndex).toBe(2);
    });

    it('should bypass cache after TTL expires', async () => {
      mockToZonedTime.mockReturnValue(new Date(2025, 0, 13, 10, 0)); // Monday 10am
      const row = createBusinessHoursRow();
      queryResults = [[row], [{ timezone: 'UTC' }]];

      await service.isCurrentlyBusinessHours('org-1');

      // Advance time past TTL (60 seconds)
      vi.advanceTimersByTime(61_000);

      // Need new query results for the expired-cache call
      queryResults = [[row], [{ timezone: 'UTC' }]];
      queryIndex = 0;

      const result = await service.isCurrentlyBusinessHours('org-1');

      expect(result).toBe(true);
      expect(queryIndex).toBe(2); // Two DB queries made
    });

    it('should default timezone to UTC when org has no timezone', async () => {
      mockToZonedTime.mockReturnValue(new Date(2025, 0, 13, 10, 0)); // Monday 10am
      const row = createBusinessHoursRow();
      queryResults = [[row], []]; // Empty org result

      await service.isCurrentlyBusinessHours('org-1');

      expect(mockToZonedTime).toHaveBeenCalledWith(expect.any(Date), 'UTC');
    });

    it('should handle exact boundary - start time inclusive', async () => {
      // Exactly at start time 09:00
      mockToZonedTime.mockReturnValue(new Date(2025, 0, 13, 9, 0)); // Monday 09:00
      const row = createBusinessHoursRow();
      queryResults = [[row], [{ timezone: 'UTC' }]];

      const result = await service.isCurrentlyBusinessHours('org-1');

      expect(result).toBe(true);
    });

    it('should handle exact boundary - end time exclusive', async () => {
      // Exactly at end time 17:00
      mockToZonedTime.mockReturnValue(new Date(2025, 0, 13, 17, 0)); // Monday 17:00
      const row = createBusinessHoursRow();
      queryResults = [[row], [{ timezone: 'UTC' }]];

      const result = await service.isCurrentlyBusinessHours('org-1');

      expect(result).toBe(false);
    });

    it('should handle midnight-crossing schedule — time after start', async () => {
      const nightSchedule = {
        ...standardSchedule,
        monday: { enabled: true, start: '22:00', end: '06:00' },
      };
      mockToZonedTime.mockReturnValue(new Date(2025, 0, 13, 23, 0)); // Monday 23:00
      const row = createBusinessHoursRow({ schedule: nightSchedule });
      queryResults = [[row], [{ timezone: 'UTC' }]];

      const result = await service.isCurrentlyBusinessHours('org-1');

      expect(result).toBe(true);
    });

    it('should handle midnight-crossing schedule — time before end (early morning)', async () => {
      const nightSchedule = {
        ...standardSchedule,
        monday: { enabled: true, start: '22:00', end: '06:00' },
      };
      mockToZonedTime.mockReturnValue(new Date(2025, 0, 13, 4, 0)); // Monday 04:00
      const row = createBusinessHoursRow({ schedule: nightSchedule });
      queryResults = [[row], [{ timezone: 'UTC' }]];

      const result = await service.isCurrentlyBusinessHours('org-1');

      expect(result).toBe(true);
    });

    it('should handle midnight-crossing schedule — end time exclusive', async () => {
      const nightSchedule = {
        ...standardSchedule,
        monday: { enabled: true, start: '22:00', end: '06:00' },
      };
      mockToZonedTime.mockReturnValue(new Date(2025, 0, 13, 6, 0)); // Monday 06:00
      const row = createBusinessHoursRow({ schedule: nightSchedule });
      queryResults = [[row], [{ timezone: 'UTC' }]];

      const result = await service.isCurrentlyBusinessHours('org-1');

      expect(result).toBe(false);
    });

    it('should handle midnight-crossing schedule — time outside window', async () => {
      const nightSchedule = {
        ...standardSchedule,
        monday: { enabled: true, start: '22:00', end: '06:00' },
      };
      mockToZonedTime.mockReturnValue(new Date(2025, 0, 13, 10, 0)); // Monday 10:00
      const row = createBusinessHoursRow({ schedule: nightSchedule });
      queryResults = [[row], [{ timezone: 'UTC' }]];

      const result = await service.isCurrentlyBusinessHours('org-1');

      expect(result).toBe(false);
    });

    it('should handle midnight-crossing schedule — start time inclusive', async () => {
      const nightSchedule = {
        ...standardSchedule,
        monday: { enabled: true, start: '22:00', end: '06:00' },
      };
      mockToZonedTime.mockReturnValue(new Date(2025, 0, 13, 22, 0)); // Monday 22:00
      const row = createBusinessHoursRow({ schedule: nightSchedule });
      queryResults = [[row], [{ timezone: 'UTC' }]];

      const result = await service.isCurrentlyBusinessHours('org-1');

      expect(result).toBe(true);
    });
  });

  describe('week boundary carryover', () => {
    it('should allow Monday early morning when Sunday has overnight hours', async () => {
      const schedule = {
        monday: { enabled: true, start: '09:00', end: '17:00' },
        tuesday: { enabled: true, start: '09:00', end: '17:00' },
        wednesday: { enabled: true, start: '09:00', end: '17:00' },
        thursday: { enabled: true, start: '09:00', end: '17:00' },
        friday: { enabled: true, start: '09:00', end: '17:00' },
        saturday: { enabled: false, start: '09:00', end: '17:00' },
        sunday: { enabled: true, start: '22:00', end: '06:00' },
      };
      // Monday 04:00 — should be within Sunday's carryover (22:00-06:00)
      mockToZonedTime.mockReturnValue(new Date(2025, 0, 13, 4, 0)); // Monday 4am
      const row = createBusinessHoursRow({ schedule });
      queryResults = [[row], [{ timezone: 'UTC' }]];

      const result = await service.isCurrentlyBusinessHours('org-1');

      expect(result).toBe(true);
    });

    it('should not carry over from disabled previous day', async () => {
      const schedule = {
        monday: { enabled: true, start: '09:00', end: '17:00' },
        tuesday: { enabled: true, start: '09:00', end: '17:00' },
        wednesday: { enabled: true, start: '09:00', end: '17:00' },
        thursday: { enabled: true, start: '09:00', end: '17:00' },
        friday: { enabled: true, start: '09:00', end: '17:00' },
        saturday: { enabled: false, start: '09:00', end: '17:00' },
        sunday: { enabled: false, start: '22:00', end: '06:00' },
      };
      // Monday 04:00 — Sunday is disabled, no carryover
      mockToZonedTime.mockReturnValue(new Date(2025, 0, 13, 4, 0));
      const row = createBusinessHoursRow({ schedule });
      queryResults = [[row], [{ timezone: 'UTC' }]];

      const result = await service.isCurrentlyBusinessHours('org-1');

      expect(result).toBe(false);
    });

    it('should not carry over past end time', async () => {
      const schedule = {
        monday: { enabled: true, start: '09:00', end: '17:00' },
        tuesday: { enabled: true, start: '09:00', end: '17:00' },
        wednesday: { enabled: true, start: '09:00', end: '17:00' },
        thursday: { enabled: true, start: '09:00', end: '17:00' },
        friday: { enabled: true, start: '09:00', end: '17:00' },
        saturday: { enabled: false, start: '09:00', end: '17:00' },
        sunday: { enabled: true, start: '22:00', end: '06:00' },
      };
      // Monday 07:00 — past Sunday's carryover end (06:00)
      mockToZonedTime.mockReturnValue(new Date(2025, 0, 13, 7, 0));
      const row = createBusinessHoursRow({ schedule });
      queryResults = [[row], [{ timezone: 'UTC' }]];

      const result = await service.isCurrentlyBusinessHours('org-1');

      expect(result).toBe(false);
    });

    it('should carry over Friday overnight into Saturday morning', async () => {
      const schedule = {
        monday: { enabled: true, start: '09:00', end: '17:00' },
        tuesday: { enabled: true, start: '09:00', end: '17:00' },
        wednesday: { enabled: true, start: '09:00', end: '17:00' },
        thursday: { enabled: true, start: '09:00', end: '17:00' },
        friday: { enabled: true, start: '22:00', end: '06:00' },
        saturday: { enabled: false, start: '09:00', end: '17:00' },
        sunday: { enabled: false, start: '09:00', end: '17:00' },
      };
      // Saturday 03:00 — within Friday's carryover
      mockToZonedTime.mockReturnValue(new Date(2025, 0, 11, 3, 0)); // Saturday 3am
      const row = createBusinessHoursRow({ schedule });
      queryResults = [[row], [{ timezone: 'UTC' }]];

      const result = await service.isCurrentlyBusinessHours('org-1');

      expect(result).toBe(true);
    });

    it('should not carry over from non-overnight previous day', async () => {
      const schedule = {
        monday: { enabled: true, start: '09:00', end: '17:00' },
        tuesday: { enabled: true, start: '09:00', end: '17:00' },
        wednesday: { enabled: true, start: '09:00', end: '17:00' },
        thursday: { enabled: true, start: '09:00', end: '17:00' },
        friday: { enabled: true, start: '09:00', end: '17:00' },
        saturday: { enabled: false, start: '09:00', end: '17:00' },
        sunday: { enabled: true, start: '09:00', end: '17:00' },
      };
      // Monday 04:00 — Sunday has normal hours (09:00-17:00), no overnight carryover
      mockToZonedTime.mockReturnValue(new Date(2025, 0, 13, 4, 0));
      const row = createBusinessHoursRow({ schedule });
      queryResults = [[row], [{ timezone: 'UTC' }]];

      const result = await service.isCurrentlyBusinessHours('org-1');

      expect(result).toBe(false);
    });
  });

  describe('fail-closed behavior', () => {
    it('should return false and emit system.degraded when DB lookup fails', async () => {
      queryResults = [new Error('connection refused')];

      const result = await service.isCurrentlyBusinessHours('org-1');

      expect(result).toBe(false);
      expect(mockEventEmitter.emit).toHaveBeenCalledWith('system.degraded', {
        orgId: 'org-1',
        type: 'business-hours',
        message: 'Business hours verification failed. Rule execution was blocked as a safety measure.',
      });
    });
  });

  describe('getOrgTimezone()', () => {
    it('should return org timezone when set', async () => {
      queryResults = [[{ timezone: 'America/Chicago' }]];

      const result = await service.getOrgTimezone('org-1');

      expect(result).toBe('America/Chicago');
    });

    it('should return UTC when org has no timezone', async () => {
      queryResults = [[]];

      const result = await service.getOrgTimezone('org-1');

      expect(result).toBe('UTC');
    });
  });

  describe('setOrgTimezone()', () => {
    it('should update org timezone and invalidate cache', async () => {
      const updatedOrg = { id: 'org-1', timezone: 'Europe/London', updatedAt: new Date() };
      queryResults = [[updatedOrg]];

      const result = await service.setOrgTimezone('org-1', 'Europe/London');

      expect(result).toEqual(updatedOrg);
    });

    it('should clear cache entry for org', async () => {
      // Populate cache first
      mockToZonedTime.mockReturnValue(new Date(2025, 0, 13, 10, 0));
      const row = createBusinessHoursRow();
      queryResults = [[row], [{ timezone: 'UTC' }]];
      await service.isCurrentlyBusinessHours('org-1');

      // setOrgTimezone should clear cache
      queryIndex = 0;
      const updatedOrg = { id: 'org-1', timezone: 'Asia/Tokyo' };
      queryResults = [[updatedOrg]];
      await service.setOrgTimezone('org-1', 'Asia/Tokyo');

      // Next isCurrentlyBusinessHours should hit DB again
      queryIndex = 0;
      queryResults = [[row], [{ timezone: 'Asia/Tokyo' }]];
      mockToZonedTime.mockReturnValue(new Date(2025, 0, 13, 10, 0));
      await service.isCurrentlyBusinessHours('org-1');

      expect(queryIndex).toBeGreaterThan(0);
    });
  });

  describe('getScheduleAndTimezone()', () => {
    it('should return schedule and timezone from DB', async () => {
      const row = createBusinessHoursRow();
      queryResults = [[row], [{ timezone: 'Europe/Berlin' }]];

      const result = await service.getScheduleAndTimezone('org-1');

      expect(result.schedule).toEqual(standardSchedule);
      expect(result.timezone).toBe('Europe/Berlin');
    });

    it('should return null schedule when not configured', async () => {
      queryResults = [[], [{ timezone: 'UTC' }]];

      const result = await service.getScheduleAndTimezone('org-1');

      expect(result.schedule).toBeNull();
      expect(result.timezone).toBe('UTC');
    });

    it('should return null schedule when disabled', async () => {
      const row = createBusinessHoursRow({ isEnabled: false });
      queryResults = [[row], [{ timezone: 'UTC' }]];

      const result = await service.getScheduleAndTimezone('org-1');

      expect(result.schedule).toBeNull();
    });

    it('should use cached data on second call', async () => {
      const row = createBusinessHoursRow();
      queryResults = [[row], [{ timezone: 'UTC' }]];

      await service.getScheduleAndTimezone('org-1');
      const result = await service.getScheduleAndTimezone('org-1');

      expect(result.schedule).toEqual(standardSchedule);
      expect(queryIndex).toBe(2); // Only first call hits DB
    });
  });
});
