import { describe, it, expect, vi, beforeEach } from 'vitest';
import { ExecutionsController } from './executions.controller';

const mockService = {
  findByOrgId: vi.fn().mockResolvedValue({ data: [], total: 0, page: 1, pageSize: 20, totalPages: 0 }),
  findById: vi.fn(),
};

const mockReq = { user: { orgId: 'org-1', userId: 'user-1' } } as never;

describe('ExecutionsController', () => {
  let controller: ExecutionsController;

  beforeEach(() => {
    vi.clearAllMocks();
    controller = new ExecutionsController(mockService as never);
  });

  describe('list', () => {
    it('passes valid pagination to service', async () => {
      await controller.list(mockReq, undefined, undefined, undefined, undefined, '3', '10');
      expect(mockService.findByOrgId).toHaveBeenCalledWith('org-1', expect.objectContaining({ page: 3, pageSize: 10 }));
    });

    it('falls back to defaults for page=abc (not NaN)', async () => {
      await controller.list(mockReq, undefined, undefined, undefined, undefined, 'abc', undefined);
      const call = mockService.findByOrgId.mock.calls[0][1];
      expect(call.page).toBe(1);
      expect(call.pageSize).toBe(20);
    });

    it('falls back to defaults for page=-1', async () => {
      await controller.list(mockReq, undefined, undefined, undefined, undefined, '-1', undefined);
      const call = mockService.findByOrgId.mock.calls[0][1];
      expect(call.page).toBe(1);
    });

    it('falls back to defaults for page=0', async () => {
      await controller.list(mockReq, undefined, undefined, undefined, undefined, '0', undefined);
      const call = mockService.findByOrgId.mock.calls[0][1];
      expect(call.page).toBe(1);
    });

    it('clamps pageSize to 100 for over-max values', async () => {
      await controller.list(mockReq, undefined, undefined, undefined, undefined, undefined, '500');
      const call = mockService.findByOrgId.mock.calls[0][1];
      expect(call.pageSize).toBe(100);
    });
  });
});
