import { describe, it, expect, vi, beforeEach } from 'vitest';
import { ScheduleGuardService } from './schedule-guard.service';
import { BusinessHoursService } from '../schedules/business-hours.service';
import { FreezeWindowService } from '../schedules/freeze-window.service';
import type { StoredRule } from './executor.service';

vi.mock('@tinyops/shared', async () => {
  const actual = await vi.importActual('@tinyops/shared');
  return {
    ...actual,
    evaluateScheduleGuard: vi.fn((guard, schedule, timezone, now, freezeWindow) => {
      if (freezeWindow) {
        return { allowed: false, reason: `Deployment freeze: ${freezeWindow.name}` };
      }
      return { allowed: true };
    }),
  };
});

describe('ScheduleGuardService', () => {
  let service: ScheduleGuardService;
  let mockBusinessHoursService: { getScheduleAndTimezone: ReturnType<typeof vi.fn> };
  let mockFreezeWindowService: { isCurrentlyFrozen: ReturnType<typeof vi.fn> };

  beforeEach(() => {
    mockBusinessHoursService = {
      getScheduleAndTimezone: vi.fn().mockResolvedValue({
        schedule: { monday: { enabled: true, start: '09:00', end: '17:00' } },
        timezone: 'America/New_York',
      }),
    };

    mockFreezeWindowService = {
      isCurrentlyFrozen: vi.fn().mockResolvedValue({ frozen: false, activeWindow: null }),
    };

    service = new ScheduleGuardService(
      mockBusinessHoursService as never,
      mockFreezeWindowService as never,
    );
  });

  describe('evaluate()', () => {
    it('returns allowed true when rule has no scheduleGuard', async () => {
      const rule = { scheduleGuard: null } as StoredRule;
      const result = await service.evaluate(rule, 'org-1');

      expect(result).toEqual({ allowed: true });
      expect(mockBusinessHoursService.getScheduleAndTimezone).not.toHaveBeenCalled();
    });

    it('returns allowed true when scheduleGuard is undefined', async () => {
      const rule = {} as StoredRule;
      const result = await service.evaluate(rule, 'org-1');

      expect(result).toEqual({ allowed: true });
    });

    it('calls businessHoursService to get schedule and timezone', async () => {
      const rule = {
        scheduleGuard: { excludeFreezeWindows: false, businessHoursOnly: true },
      } as StoredRule;

      await service.evaluate(rule, 'org-1');

      expect(mockBusinessHoursService.getScheduleAndTimezone).toHaveBeenCalledWith('org-1');
    });

    it('checks freeze windows when excludeFreezeWindows is true', async () => {
      const rule = {
        scheduleGuard: { excludeFreezeWindows: true, businessHoursOnly: false },
      } as StoredRule;

      await service.evaluate(rule, 'org-1');

      expect(mockFreezeWindowService.isCurrentlyFrozen).toHaveBeenCalledWith('org-1');
    });

    it('does not check freeze windows when excludeFreezeWindows is false', async () => {
      const rule = {
        scheduleGuard: { excludeFreezeWindows: false, businessHoursOnly: false },
      } as StoredRule;

      await service.evaluate(rule, 'org-1');

      expect(mockFreezeWindowService.isCurrentlyFrozen).not.toHaveBeenCalled();
    });

    it('returns not allowed when freeze window is active', async () => {
      mockFreezeWindowService.isCurrentlyFrozen.mockResolvedValue({
        frozen: true,
        activeWindow: { name: 'Holiday Freeze', endsAt: new Date('2026-12-31') },
      });

      const rule = {
        scheduleGuard: { excludeFreezeWindows: true, businessHoursOnly: false },
      } as StoredRule;

      const result = await service.evaluate(rule, 'org-1');

      expect(result).toEqual({
        allowed: false,
        reason: 'Deployment freeze: Holiday Freeze',
      });
    });

    it('passes schedule, timezone, and current date to evaluateScheduleGuard', async () => {
      const { evaluateScheduleGuard } = await import('@tinyops/shared');
      const rule = {
        scheduleGuard: { excludeFreezeWindows: false, businessHoursOnly: true },
      } as StoredRule;

      await service.evaluate(rule, 'org-1');

      expect(evaluateScheduleGuard).toHaveBeenCalledWith(
        rule.scheduleGuard,
        { monday: { enabled: true, start: '09:00', end: '17:00' } },
        'America/New_York',
        expect.any(Date),
        null,
      );
    });

    it('passes active freeze window to evaluateScheduleGuard when frozen', async () => {
      const { evaluateScheduleGuard } = await import('@tinyops/shared');
      const activeWindow = { name: 'Q4 Freeze', endsAt: new Date('2026-12-31') };
      mockFreezeWindowService.isCurrentlyFrozen.mockResolvedValue({
        frozen: true,
        activeWindow,
      });

      const rule = {
        scheduleGuard: { excludeFreezeWindows: true, businessHoursOnly: false },
      } as StoredRule;

      await service.evaluate(rule, 'org-1');

      expect(evaluateScheduleGuard).toHaveBeenCalledWith(
        rule.scheduleGuard,
        expect.any(Object),
        'America/New_York',
        expect.any(Date),
        activeWindow,
      );
    });

    it('ignores freeze window even if frozen when excludeFreezeWindows is false', async () => {
      const { evaluateScheduleGuard } = await import('@tinyops/shared');
      mockFreezeWindowService.isCurrentlyFrozen.mockResolvedValue({
        frozen: true,
        activeWindow: { name: 'Some Freeze', endsAt: new Date() },
      });

      const rule = {
        scheduleGuard: { excludeFreezeWindows: false, businessHoursOnly: true },
      } as StoredRule;

      await service.evaluate(rule, 'org-1');

      expect(mockFreezeWindowService.isCurrentlyFrozen).not.toHaveBeenCalled();
      expect(evaluateScheduleGuard).toHaveBeenCalledWith(
        rule.scheduleGuard,
        expect.any(Object),
        'America/New_York',
        expect.any(Date),
        null,
      );
    });
  });
});
