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
  quickFreeze: vi.fn(),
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
});
