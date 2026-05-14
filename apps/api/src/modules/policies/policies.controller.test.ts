import { describe, it, expect, vi, beforeEach } from 'vitest';
import { PoliciesController } from './policies.controller';
import { AppException } from '../../common/app-exception';

const mockPoliciesService = {
  validateConditionProviders: vi.fn().mockResolvedValue([]),
  create: vi.fn(),
  findAll: vi.fn(),
  findById: vi.fn(),
  update: vi.fn(),
  delete: vi.fn(),
  activate: vi.fn(),
  deactivate: vi.fn(),
  promote: vi.fn(),
  resetCircuitBreaker: vi.fn(),
  getEvaluations: vi.fn(),
  duplicate: vi.fn(),
  bulkAction: vi.fn(),
  pauseAll: vi.fn(),
  resumeAll: vi.fn(),
  getSummary: vi.fn(),
  getRecentErrorTrend: vi.fn(),
  getHealthStatus: vi.fn(),
  getAttentionCount: vi.fn(),
};

const mockEnforcementService = {
  dryRunPolicy: vi.fn(),
};

const mockReq = { user: { orgId: 'org-1', userId: 'user-1', orgRole: 'admin' } } as never;

describe('PoliciesController', () => {
  let controller: PoliciesController;

  beforeEach(() => {
    vi.clearAllMocks();
    controller = new PoliciesController(
      null as never,
      mockPoliciesService as never,
      mockEnforcementService as never,
      {} as never,
    );
  });

  describe('validateConditions', () => {
    const validConditions = {
      conditions: {
        logic: 'and',
        conditions: [{ provider: 'github', check: 'pr.files', operator: 'contains', value: '*.test.*' }],
      },
    };

    it('accepts valid condition group', async () => {
      const result = await controller.validateConditions(mockReq, validConditions);
      expect(result).toEqual({ warnings: [] });
      expect(mockPoliciesService.validateConditionProviders).toHaveBeenCalled();
    });

    it('rejects empty conditions array', async () => {
      await expect(
        controller.validateConditions(mockReq, { conditions: { logic: 'and', conditions: [] } }),
      ).rejects.toThrow(AppException);
    });

    it('rejects more than 50 conditions', async () => {
      const conditions = Array.from({ length: 51 }, () => ({
        provider: 'github',
        check: 'pr.files',
        operator: 'contains',
      }));
      await expect(
        controller.validateConditions(mockReq, { conditions: { logic: 'and', conditions } }),
      ).rejects.toThrow(AppException);
    });

    it('rejects missing conditions field', async () => {
      await expect(
        controller.validateConditions(mockReq, {}),
      ).rejects.toThrow(AppException);
    });
  });

  describe('bulkAction', () => {
    const validBody = { policyIds: ['p-1', 'p-2'], action: 'delete' as const };

    it('owner can bulk delete', async () => {
      const ownerReq = { user: { orgId: 'org-1', userId: 'user-1', orgRole: 'owner' } } as never;
      mockPoliciesService.bulkAction.mockResolvedValue({ succeeded: 2, failed: 0 });
      const result = await controller.bulkAction(ownerReq, validBody);
      expect(mockPoliciesService.bulkAction).toHaveBeenCalledWith('org-1', ['p-1', 'p-2'], 'delete');
      expect(result).toEqual({ succeeded: 2, failed: 0 });
    });

    it('admin can bulk delete', async () => {
      mockPoliciesService.bulkAction.mockResolvedValue({ succeeded: 2, failed: 0 });
      const result = await controller.bulkAction(mockReq, validBody);
      expect(mockPoliciesService.bulkAction).toHaveBeenCalledWith('org-1', ['p-1', 'p-2'], 'delete');
      expect(result).toEqual({ succeeded: 2, failed: 0 });
    });

    it('member cannot bulk delete', async () => {
      const memberReq = { user: { orgId: 'org-1', userId: 'user-2', orgRole: 'member' } } as never;
      await expect(controller.bulkAction(memberReq, validBody)).rejects.toThrow(
        expect.objectContaining({ code: 'FORBIDDEN', message: expect.stringMatching(/requires the (.+) role/) }),
      );
    });

    it('activate/deactivate bypasses role check for member', async () => {
      const memberReq = { user: { orgId: 'org-1', userId: 'user-2', orgRole: 'member' } } as never;
      mockPoliciesService.bulkAction.mockResolvedValue({ succeeded: 2, failed: 0 });
      const result = await controller.bulkAction(memberReq, { policyIds: ['p-1', 'p-2'], action: 'activate' });
      expect(result).toEqual({ succeeded: 2, failed: 0 });
    });

    it('rejects empty policyIds', async () => {
      await expect(
        controller.bulkAction(mockReq, { policyIds: [], action: 'delete' }),
      ).rejects.toThrow(expect.objectContaining({ code: 'VALIDATION_FAILED' }));
    });

    it('rejects more than 50 policyIds', async () => {
      const ids = Array.from({ length: 51 }, (_, i) => `p-${i}`);
      await expect(
        controller.bulkAction(mockReq, { policyIds: ids, action: 'delete' }),
      ).rejects.toThrow(expect.objectContaining({ code: 'VALIDATION_FAILED' }));
    });

    it('rejects missing policyIds', async () => {
      await expect(
        controller.bulkAction(mockReq, { action: 'delete' } as any),
      ).rejects.toThrow(expect.objectContaining({ code: 'VALIDATION_FAILED' }));
    });
  });
});
