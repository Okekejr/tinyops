import { describe, it, expect, vi, beforeEach } from 'vitest';
import { SchedulesController } from './schedules.controller';
import { AppException } from '../../common/app-exception';

const mockBusinessHoursService = {
  getByOrgId: vi.fn(),
  upsert: vi.fn(),
  isCurrentlyBusinessHours: vi.fn(),
  getOrgTimezone: vi.fn(),
  setOrgTimezone: vi.fn(),
};

const mockFreezeWindowService = {
  findByOrg: vi.fn(),
  create: vi.fn().mockResolvedValue({ id: 'fw-1' }),
  findById: vi.fn(),
  update: vi.fn().mockResolvedValue({ id: 'fw-1', name: 'Updated' }),
  delete: vi.fn(),
  endEarly: vi.fn(),
  quickFreeze: vi.fn().mockResolvedValue({ id: 'fw-2' }),
  getFreezeStatus: vi.fn(),
};

const mockReq = { user: { orgId: 'org-1', userId: 'user-1' } } as never;

describe('SchedulesController', () => {
  let controller: SchedulesController;

  beforeEach(() => {
    vi.clearAllMocks();
    controller = new SchedulesController(
      mockBusinessHoursService as never,
      mockFreezeWindowService as never,
    );
  });

  describe('updateFreezeWindow', () => {
    it('accepts valid partial update', async () => {
      await controller.updateFreezeWindow(mockReq, 'fw-1', { name: 'Updated' });
      expect(mockFreezeWindowService.update).toHaveBeenCalledWith('fw-1', 'org-1', expect.objectContaining({ name: 'Updated' }));
    });

    it('rejects invalid datetime', async () => {
      await expect(
        controller.updateFreezeWindow(mockReq, 'fw-1', { startsAt: 'not-a-date' }),
      ).rejects.toThrow(AppException);
    });

    it('rejects endsAt before startsAt', async () => {
      await expect(
        controller.updateFreezeWindow(mockReq, 'fw-1', {
          startsAt: '2026-12-26T00:00:00Z',
          endsAt: '2026-12-24T00:00:00Z',
        }),
      ).rejects.toThrow(AppException);
    });

    it('accepts single date field without cross-validation', async () => {
      await controller.updateFreezeWindow(mockReq, 'fw-1', { startsAt: '2026-12-24T00:00:00Z' });
      expect(mockFreezeWindowService.update).toHaveBeenCalled();
    });

    it('accepts empty update', async () => {
      await controller.updateFreezeWindow(mockReq, 'fw-1', {});
      expect(mockFreezeWindowService.update).toHaveBeenCalled();
    });
  });

  describe('createFreezeWindow', () => {
    const validInput = {
      name: 'Holiday freeze',
      startsAt: '2026-12-24T00:00:00Z',
      endsAt: '2026-12-26T00:00:00Z',
    };

    it('accepts valid freeze window input', async () => {
      await controller.createFreezeWindow(mockReq, validInput);
      expect(mockFreezeWindowService.create).toHaveBeenCalledWith(
        'org-1',
        expect.objectContaining({ name: 'Holiday freeze' }),
        'user-1',
      );
    });

    it('rejects missing name', async () => {
      await expect(
        controller.createFreezeWindow(mockReq, { startsAt: '2026-12-24T00:00:00Z', endsAt: '2026-12-26T00:00:00Z' }),
      ).rejects.toThrow(AppException);
    });

    it('rejects name exceeding 100 characters', async () => {
      await expect(
        controller.createFreezeWindow(mockReq, { ...validInput, name: 'a'.repeat(101) }),
      ).rejects.toThrow(AppException);
    });

    it('rejects endsAt before startsAt', async () => {
      await expect(
        controller.createFreezeWindow(mockReq, {
          ...validInput,
          startsAt: '2026-12-26T00:00:00Z',
          endsAt: '2026-12-24T00:00:00Z',
        }),
      ).rejects.toThrow(AppException);
    });

    it('rejects invalid datetime format for startsAt', async () => {
      await expect(
        controller.createFreezeWindow(mockReq, { ...validInput, startsAt: 'not-a-date' }),
      ).rejects.toThrow(AppException);
    });

    it('rejects description exceeding 500 characters', async () => {
      await expect(
        controller.createFreezeWindow(mockReq, { ...validInput, description: 'a'.repeat(501) }),
      ).rejects.toThrow(AppException);
    });

    it('accepts valid input with optional fields', async () => {
      await controller.createFreezeWindow(mockReq, {
        ...validInput,
        description: 'A short desc',
        isRecurring: true,
        recurrenceRule: { frequency: 'weekly', daysOfWeek: [5, 6, 0, 1] },
      });
      expect(mockFreezeWindowService.create).toHaveBeenCalled();
    });
  });

  describe('quickFreeze', () => {
    it('accepts valid durationMinutes', async () => {
      await controller.quickFreeze(mockReq, { durationMinutes: 60 });
      expect(mockFreezeWindowService.quickFreeze).toHaveBeenCalledWith('org-1', 60, undefined, 'user-1');
    });

    it('accepts string durationMinutes via coercion', async () => {
      await controller.quickFreeze(mockReq, { durationMinutes: '30' });
      expect(mockFreezeWindowService.quickFreeze).toHaveBeenCalledWith('org-1', 30, undefined, 'user-1');
    });

    it('rejects durationMinutes of 0', async () => {
      await expect(
        controller.quickFreeze(mockReq, { durationMinutes: 0 }),
      ).rejects.toThrow(AppException);
    });

    it('rejects negative durationMinutes', async () => {
      await expect(
        controller.quickFreeze(mockReq, { durationMinutes: -10 }),
      ).rejects.toThrow(AppException);
    });

    it('rejects durationMinutes exceeding 43200', async () => {
      await expect(
        controller.quickFreeze(mockReq, { durationMinutes: 99999 }),
      ).rejects.toThrow(AppException);
    });

    it('rejects NaN durationMinutes', async () => {
      await expect(
        controller.quickFreeze(mockReq, { durationMinutes: 'abc' }),
      ).rejects.toThrow(AppException);
    });

    it('rejects reason exceeding 500 characters', async () => {
      await expect(
        controller.quickFreeze(mockReq, { durationMinutes: 60, reason: 'a'.repeat(501) }),
      ).rejects.toThrow(AppException);
    });

    it('passes reason to service when provided', async () => {
      await controller.quickFreeze(mockReq, { durationMinutes: 60, reason: 'Release deployment' });
      expect(mockFreezeWindowService.quickFreeze).toHaveBeenCalledWith('org-1', 60, 'Release deployment', 'user-1');
    });
  });

  describe('upsertBusinessHours', () => {
    it('accepts valid schedule object', async () => {
      await controller.upsertBusinessHours(mockReq, { schedule: { monday: { enabled: true } } });
      expect(mockBusinessHoursService.upsert).toHaveBeenCalledWith('org-1', expect.objectContaining({ monday: { enabled: true } }));
    });

    it('rejects empty schedule object', async () => {
      await expect(
        controller.upsertBusinessHours(mockReq, { schedule: {} }),
      ).rejects.toThrow(AppException);
    });

    it('rejects missing schedule field', async () => {
      await expect(
        controller.upsertBusinessHours(mockReq, {}),
      ).rejects.toThrow(AppException);
    });
  });

  describe('setTimezone', () => {
    it('accepts valid IANA timezone', async () => {
      await controller.setTimezone(mockReq, { timezone: 'America/New_York' });
      expect(mockBusinessHoursService.setOrgTimezone).toHaveBeenCalledWith('org-1', 'America/New_York');
    });

    it('rejects invalid timezone string', async () => {
      await expect(
        controller.setTimezone(mockReq, { timezone: 'Not/A/Timezone' }),
      ).rejects.toThrow(AppException);
    });

    it('rejects empty timezone', async () => {
      await expect(
        controller.setTimezone(mockReq, { timezone: '' }),
      ).rejects.toThrow(AppException);
    });
  });
});
