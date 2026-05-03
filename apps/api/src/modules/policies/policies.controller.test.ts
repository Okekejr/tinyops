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
      mockPoliciesService as never,
      mockEnforcementService as never,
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
});
