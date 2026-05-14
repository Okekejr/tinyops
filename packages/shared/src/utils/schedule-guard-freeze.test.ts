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

describe('evaluateScheduleGuard — freeze window integration', () => {
  describe('excludeFreezeWindows with active window', () => {
    it('blocks when freeze window is active', () => {
      const guard: ScheduleGuard = { excludeFreezeWindows: true };
      const freeze = { name: 'Deploy freeze', endsAt: new Date('2026-12-31T09:00:00Z') };

      const result = evaluateScheduleGuard(guard, null, 'UTC', new Date(), freeze);

      expect(result.allowed).toBe(false);
      expect(result.reason).toContain('Deploy freeze');
      expect(result.reason).toContain('Freeze window active');
    });

    it('includes end time in reason message', () => {
      const guard: ScheduleGuard = { excludeFreezeWindows: true };
      const endsAt = new Date('2026-06-15T14:00:00Z');
      const freeze = { name: 'Release window', endsAt };

      const result = evaluateScheduleGuard(guard, null, 'UTC', new Date(), freeze);

      expect(result.allowed).toBe(false);
      expect(result.reason).toContain('14:00');
    });

    it('allows when excludeFreezeWindows is true but no active freeze', () => {
      const guard: ScheduleGuard = { excludeFreezeWindows: true };

      const result = evaluateScheduleGuard(guard, null, 'UTC', new Date(), null);
      expect(result.allowed).toBe(true);
    });

    it('allows when excludeFreezeWindows is true but freeze is undefined', () => {
      const guard: ScheduleGuard = { excludeFreezeWindows: true };

      const result = evaluateScheduleGuard(guard, null, 'UTC', new Date());
      expect(result.allowed).toBe(true);
    });

    it('ignores freeze when excludeFreezeWindows is false', () => {
      const guard: ScheduleGuard = { excludeFreezeWindows: false };
      const freeze = { name: 'Should be ignored', endsAt: new Date() };

      const result = evaluateScheduleGuard(guard, null, 'UTC', new Date(), freeze);
      expect(result.allowed).toBe(true);
    });

    it('ignores freeze when excludeFreezeWindows is not set', () => {
      const guard: ScheduleGuard = { duringBusinessHours: true };
      const freeze = { name: 'Should be ignored', endsAt: new Date() };
      const wednesday10am = new Date('2026-04-29T10:00:00Z');

      const result = evaluateScheduleGuard(guard, DEFAULT_SCHEDULE, 'UTC', wednesday10am, freeze);
      expect(result.allowed).toBe(true);
    });
  });

  describe('freeze + business hours combined', () => {
    it('freeze reason takes priority when both would block', () => {
      const guard: ScheduleGuard = {
        excludeFreezeWindows: true,
        duringBusinessHours: true,
      };
      const freeze = { name: 'Holiday freeze', endsAt: new Date('2026-12-31T00:00:00Z') };
      const saturday11pm = new Date('2026-05-02T23:00:00Z');

      const result = evaluateScheduleGuard(guard, DEFAULT_SCHEDULE, 'UTC', saturday11pm, freeze);

      expect(result.allowed).toBe(false);
      expect(result.reason).toContain('Holiday freeze');
      expect(result.reason).not.toContain('business hours');
    });

    it('business hours blocks when freeze is not active', () => {
      const guard: ScheduleGuard = {
        excludeFreezeWindows: true,
        duringBusinessHours: true,
      };
      const saturday11pm = new Date('2026-05-02T23:00:00Z');

      const result = evaluateScheduleGuard(guard, DEFAULT_SCHEDULE, 'UTC', saturday11pm, null);

      expect(result.allowed).toBe(false);
      expect(result.reason).toContain('not a business day');
    });

    it('allows when no freeze and within business hours', () => {
      const guard: ScheduleGuard = {
        excludeFreezeWindows: true,
        duringBusinessHours: true,
      };
      const wednesday10am = new Date('2026-04-29T10:00:00Z');

      const result = evaluateScheduleGuard(guard, DEFAULT_SCHEDULE, 'UTC', wednesday10am, null);
      expect(result.allowed).toBe(true);
    });
  });

  describe('freeze + daysOfWeek combined', () => {
    it('freeze blocks even on an allowed day', () => {
      const guard: ScheduleGuard = {
        excludeFreezeWindows: true,
        daysOfWeek: [1, 2, 3, 4, 5],
      };
      const freeze = { name: 'Emergency freeze', endsAt: new Date('2026-12-31T00:00:00Z') };
      const wednesday = new Date('2026-04-29T10:00:00Z');

      const result = evaluateScheduleGuard(guard, null, 'UTC', wednesday, freeze);

      expect(result.allowed).toBe(false);
      expect(result.reason).toContain('Emergency freeze');
    });
  });
});
