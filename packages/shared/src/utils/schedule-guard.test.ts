import { describe, it, expect } from 'vitest';
import { evaluateScheduleGuard } from './schedule-guard';
import type { BusinessHoursSchedule, ScheduleGuard } from '../types/rule';

const DEFAULT_SCHEDULE: BusinessHoursSchedule = {
  monday: { enabled: true, start: '09:00', end: '17:00' },
  tuesday: { enabled: true, start: '09:00', end: '17:00' },
  wednesday: { enabled: true, start: '09:00', end: '17:00' },
  thursday: { enabled: true, start: '09:00', end: '17:00' },
  friday: { enabled: true, start: '09:00', end: '17:00' },
  saturday: { enabled: false, start: '09:00', end: '17:00' },
  sunday: { enabled: false, start: '09:00', end: '17:00' },
};

function makeDate(dayOfWeek: number, hour: number, minute: number): Date {
  const d = new Date('2026-04-27T00:00:00Z');
  const currentDay = d.getUTCDay();
  d.setUTCDate(d.getUTCDate() + (dayOfWeek - currentDay));
  d.setUTCHours(hour, minute, 0, 0);
  return d;
}

describe('evaluateScheduleGuard', () => {
  describe('no guard', () => {
    it('returns allowed when guard has no constraints set', () => {
      const result = evaluateScheduleGuard({}, null, 'UTC', new Date());
      expect(result.allowed).toBe(true);
    });
  });

  describe('freeze windows (checked first)', () => {
    it('blocks when freeze window is active and excludeFreezeWindows is true', () => {
      const guard: ScheduleGuard = { excludeFreezeWindows: true };
      const freeze = { name: 'Holiday freeze', endsAt: new Date('2026-12-31T09:00:00Z') };

      const result = evaluateScheduleGuard(guard, null, 'UTC', new Date(), freeze);

      expect(result.allowed).toBe(false);
      expect(result.reason).toContain('Holiday freeze');
    });

    it('allows when excludeFreezeWindows is true but no freeze is active', () => {
      const guard: ScheduleGuard = { excludeFreezeWindows: true };
      const result = evaluateScheduleGuard(guard, null, 'UTC', new Date(), null);
      expect(result.allowed).toBe(true);
    });

    it('freeze reason takes priority over business hours reason', () => {
      const guard: ScheduleGuard = {
        excludeFreezeWindows: true,
        duringBusinessHours: true,
      };
      const freeze = { name: 'Release freeze', endsAt: new Date('2026-12-31T09:00:00Z') };
      const saturday = makeDate(6, 22, 0);

      const result = evaluateScheduleGuard(guard, DEFAULT_SCHEDULE, 'UTC', saturday, freeze);

      expect(result.allowed).toBe(false);
      expect(result.reason).toContain('Release freeze');
      expect(result.reason).not.toContain('business hours');
    });
  });

  describe('duringBusinessHours', () => {
    it('allows during business hours on a weekday', () => {
      const guard: ScheduleGuard = { duringBusinessHours: true };
      const wednesday10am = makeDate(3, 10, 0);

      const result = evaluateScheduleGuard(guard, DEFAULT_SCHEDULE, 'UTC', wednesday10am);
      expect(result.allowed).toBe(true);
    });

    it('blocks outside business hours on a weekday', () => {
      const guard: ScheduleGuard = { duringBusinessHours: true };
      const wednesday10pm = makeDate(3, 22, 0);

      const result = evaluateScheduleGuard(guard, DEFAULT_SCHEDULE, 'UTC', wednesday10pm);

      expect(result.allowed).toBe(false);
      expect(result.reason).toContain('Outside business hours');
    });

    it('blocks on a non-business day (Saturday)', () => {
      const guard: ScheduleGuard = { duringBusinessHours: true };
      const saturday10am = makeDate(6, 10, 0);

      const result = evaluateScheduleGuard(guard, DEFAULT_SCHEDULE, 'UTC', saturday10am);

      expect(result.allowed).toBe(false);
      expect(result.reason).toContain('Saturday');
      expect(result.reason).toContain('not a business day');
    });

    it('allows when no business hours are configured (permissive default)', () => {
      const guard: ScheduleGuard = { duringBusinessHours: true };
      const result = evaluateScheduleGuard(guard, null, 'UTC', new Date());
      expect(result.allowed).toBe(true);
    });

    it('respects custom per-day hours (Friday ends at 14:00)', () => {
      const customSchedule: BusinessHoursSchedule = {
        ...DEFAULT_SCHEDULE,
        friday: { enabled: true, start: '09:00', end: '14:00' },
      };
      const guard: ScheduleGuard = { duringBusinessHours: true };
      const friday3pm = makeDate(5, 15, 0);

      const result = evaluateScheduleGuard(guard, customSchedule, 'UTC', friday3pm);
      expect(result.allowed).toBe(false);
    });

    it('blocks at exactly end time (end is exclusive)', () => {
      const guard: ScheduleGuard = { duringBusinessHours: true };
      const wednesday5pm = makeDate(3, 17, 0);

      const result = evaluateScheduleGuard(guard, DEFAULT_SCHEDULE, 'UTC', wednesday5pm);
      expect(result.allowed).toBe(false);
    });

    it('allows at exactly start time (start is inclusive)', () => {
      const guard: ScheduleGuard = { duringBusinessHours: true };
      const wednesday9am = makeDate(3, 9, 0);

      const result = evaluateScheduleGuard(guard, DEFAULT_SCHEDULE, 'UTC', wednesday9am);
      expect(result.allowed).toBe(true);
    });
  });

  describe('overnight business hours (midnight crossing)', () => {
    const overnightSchedule: BusinessHoursSchedule = {
      monday: { enabled: true, start: '22:00', end: '06:00' },
      tuesday: { enabled: true, start: '22:00', end: '06:00' },
      wednesday: { enabled: true, start: '22:00', end: '06:00' },
      thursday: { enabled: true, start: '22:00', end: '06:00' },
      friday: { enabled: true, start: '22:00', end: '06:00' },
      saturday: { enabled: false, start: '09:00', end: '17:00' },
      sunday: { enabled: false, start: '09:00', end: '17:00' },
    };

    it('allows during overnight hours — after start (23:00)', () => {
      const guard: ScheduleGuard = { duringBusinessHours: true };
      const monday11pm = makeDate(1, 23, 0);

      const result = evaluateScheduleGuard(guard, overnightSchedule, 'UTC', monday11pm);
      expect(result.allowed).toBe(true);
    });

    it('allows during overnight hours — before end (04:00)', () => {
      const guard: ScheduleGuard = { duringBusinessHours: true };
      const monday4am = makeDate(1, 4, 0);

      const result = evaluateScheduleGuard(guard, overnightSchedule, 'UTC', monday4am);
      expect(result.allowed).toBe(true);
    });

    it('blocks outside overnight hours (10:00)', () => {
      const guard: ScheduleGuard = { duringBusinessHours: true };
      const monday10am = makeDate(1, 10, 0);

      const result = evaluateScheduleGuard(guard, overnightSchedule, 'UTC', monday10am);
      expect(result.allowed).toBe(false);
      expect(result.reason).toContain('Outside business hours');
    });

    it('blocks at end boundary — end exclusive (06:00)', () => {
      const guard: ScheduleGuard = { duringBusinessHours: true };
      const monday6am = makeDate(1, 6, 0);

      const result = evaluateScheduleGuard(guard, overnightSchedule, 'UTC', monday6am);
      expect(result.allowed).toBe(false);
    });

    it('allows at start boundary — start inclusive (22:00)', () => {
      const guard: ScheduleGuard = { duringBusinessHours: true };
      const monday10pm = makeDate(1, 22, 0);

      const result = evaluateScheduleGuard(guard, overnightSchedule, 'UTC', monday10pm);
      expect(result.allowed).toBe(true);
    });
  });

  describe('week boundary carryover', () => {
    it('allows Monday early morning when Sunday has overnight carryover', () => {
      const scheduleWithSundayOvernight: BusinessHoursSchedule = {
        monday: { enabled: true, start: '09:00', end: '17:00' },
        tuesday: { enabled: true, start: '09:00', end: '17:00' },
        wednesday: { enabled: true, start: '09:00', end: '17:00' },
        thursday: { enabled: true, start: '09:00', end: '17:00' },
        friday: { enabled: true, start: '09:00', end: '17:00' },
        saturday: { enabled: false, start: '09:00', end: '17:00' },
        sunday: { enabled: true, start: '22:00', end: '06:00' },
      };
      const guard: ScheduleGuard = { duringBusinessHours: true };
      const monday4am = makeDate(1, 4, 0);

      const result = evaluateScheduleGuard(guard, scheduleWithSundayOvernight, 'UTC', monday4am);
      expect(result.allowed).toBe(true);
    });

    it('blocks Monday morning when Sunday is disabled', () => {
      const scheduleNoSunday: BusinessHoursSchedule = {
        monday: { enabled: true, start: '09:00', end: '17:00' },
        tuesday: { enabled: true, start: '09:00', end: '17:00' },
        wednesday: { enabled: true, start: '09:00', end: '17:00' },
        thursday: { enabled: true, start: '09:00', end: '17:00' },
        friday: { enabled: true, start: '09:00', end: '17:00' },
        saturday: { enabled: false, start: '09:00', end: '17:00' },
        sunday: { enabled: false, start: '22:00', end: '06:00' },
      };
      const guard: ScheduleGuard = { duringBusinessHours: true };
      const monday4am = makeDate(1, 4, 0);

      const result = evaluateScheduleGuard(guard, scheduleNoSunday, 'UTC', monday4am);
      expect(result.allowed).toBe(false);
    });

    it('blocks Monday morning past carryover end (07:00 vs 06:00 end)', () => {
      const scheduleWithSundayOvernight: BusinessHoursSchedule = {
        monday: { enabled: true, start: '09:00', end: '17:00' },
        tuesday: { enabled: true, start: '09:00', end: '17:00' },
        wednesday: { enabled: true, start: '09:00', end: '17:00' },
        thursday: { enabled: true, start: '09:00', end: '17:00' },
        friday: { enabled: true, start: '09:00', end: '17:00' },
        saturday: { enabled: false, start: '09:00', end: '17:00' },
        sunday: { enabled: true, start: '22:00', end: '06:00' },
      };
      const guard: ScheduleGuard = { duringBusinessHours: true };
      const monday7am = makeDate(1, 7, 0);

      const result = evaluateScheduleGuard(guard, scheduleWithSundayOvernight, 'UTC', monday7am);
      expect(result.allowed).toBe(false);
    });
  });

  describe('daysOfWeek', () => {
    it('allows on an included day', () => {
      const guard: ScheduleGuard = { daysOfWeek: [1, 2, 3, 4, 5] };
      const wednesday = makeDate(3, 12, 0);

      const result = evaluateScheduleGuard(guard, null, 'UTC', wednesday);
      expect(result.allowed).toBe(true);
    });

    it('blocks on an excluded day (Saturday)', () => {
      const guard: ScheduleGuard = { daysOfWeek: [1, 2, 3, 4, 5] };
      const saturday = makeDate(6, 12, 0);

      const result = evaluateScheduleGuard(guard, null, 'UTC', saturday);

      expect(result.allowed).toBe(false);
      expect(result.allowed).toBe(false);
      expect(result.reason).toContain('Not a scheduled day');
      expect(result.reason).toContain('Saturday');
    });

    it('blocks on Sunday (day 0)', () => {
      const guard: ScheduleGuard = { daysOfWeek: [1, 2, 3, 4, 5] };
      const sunday = makeDate(0, 12, 0);

      const result = evaluateScheduleGuard(guard, null, 'UTC', sunday);
      expect(result.allowed).toBe(false);
    });

    it('allows on Sunday when explicitly included', () => {
      const guard: ScheduleGuard = { daysOfWeek: [0] };
      const sunday = makeDate(0, 12, 0);

      const result = evaluateScheduleGuard(guard, null, 'UTC', sunday);
      expect(result.allowed).toBe(true);
    });
  });

  describe('combined constraints (AND logic)', () => {
    it('blocks when business hours pass but day is excluded', () => {
      const guard: ScheduleGuard = {
        duringBusinessHours: true,
        daysOfWeek: [1, 2, 3, 4],
      };
      const fridaySchedule: BusinessHoursSchedule = {
        ...DEFAULT_SCHEDULE,
      };
      const friday10am = makeDate(5, 10, 0);

      const result = evaluateScheduleGuard(guard, fridaySchedule, 'UTC', friday10am);
      expect(result.allowed).toBe(false);
      expect(result.reason).toContain('Not a scheduled day');
    });

    it('allows when all constraints pass', () => {
      const guard: ScheduleGuard = {
        duringBusinessHours: true,
        daysOfWeek: [1, 2, 3, 4, 5],
      };
      const tuesday2pm = makeDate(2, 14, 0);

      const result = evaluateScheduleGuard(guard, DEFAULT_SCHEDULE, 'UTC', tuesday2pm);
      expect(result.allowed).toBe(true);
    });

    it('returns on FIRST failure (business hours checked before days)', () => {
      const guard: ScheduleGuard = {
        duringBusinessHours: true,
        daysOfWeek: [1, 2, 3, 4, 5],
      };
      const saturday10pm = makeDate(6, 22, 0);

      const result = evaluateScheduleGuard(guard, DEFAULT_SCHEDULE, 'UTC', saturday10pm);
      expect(result.allowed).toBe(false);
      expect(result.reason).toContain('not a business day');
    });
  });

  describe('timezone handling', () => {
    it('evaluates business hours in the org timezone', () => {
      const guard: ScheduleGuard = { duringBusinessHours: true };
      const utc2am = new Date('2026-04-29T02:00:00Z');

      const resultNY = evaluateScheduleGuard(guard, DEFAULT_SCHEDULE, 'America/New_York', utc2am);
      expect(resultNY.allowed).toBe(false);

      const utc2pm = new Date('2026-04-29T14:00:00Z');
      const resultNY2 = evaluateScheduleGuard(guard, DEFAULT_SCHEDULE, 'America/New_York', utc2pm);
      expect(resultNY2.allowed).toBe(true);
    });

    it('includes timezone abbreviation in reason message', () => {
      const guard: ScheduleGuard = { duringBusinessHours: true };
      const saturdayUTC = new Date('2026-05-02T10:00:00Z');

      const result = evaluateScheduleGuard(guard, DEFAULT_SCHEDULE, 'America/New_York', saturdayUTC);
      expect(result.allowed).toBe(false);
      expect(result.reason).toContain('EDT');
    });
  });
});
