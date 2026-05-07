import { describe, it, expect, vi, beforeEach } from 'vitest';
import { HttpStatus } from '@nestjs/common';

vi.mock('@tinyops/db', () => ({
  getDb: () => ({}),
  policyEvaluations: {},
  policyWebhookDeliveries: {},
  policies: {},
}));

vi.mock('drizzle-orm', () => ({
  eq: () => 'eq',
  and: () => 'and',
  gte: () => 'gte',
  lte: () => 'lte',
  ne: () => 'ne',
  asc: () => 'asc',
  desc: () => 'desc',
  inArray: () => 'inArray',
  sql: Object.assign((s: TemplateStringsArray) => ({ strings: s }), { raw: (s: string) => s }),
}));

vi.mock('../../common/logger', () => ({
  logger: { child: () => ({ warn: vi.fn(), error: vi.fn(), info: vi.fn() }) },
}));

import { EnforcementGapController } from './enforcement-gap.controller';
import { EnforcementGapService } from './enforcement-gap.service';
import { PolicyEvaluationQueueService } from './policy-evaluation-queue.service';
import { PoliciesService } from './policies.service';
import { AppException } from '../../common/app-exception';

function createMockReq(orgId = 'org-1') {
  return { user: { orgId, userId: 'user-1', role: 'owner' } } as any;
}

describe('EnforcementGapController', () => {
  let controller: EnforcementGapController;
  let gapService: { getAggregateGaps: ReturnType<typeof vi.fn>; getGapsForPolicy: ReturnType<typeof vi.fn>; getSummary: ReturnType<typeof vi.fn>; invalidateCache: ReturnType<typeof vi.fn> };
  let evalQueueService: { queueReEvaluation: ReturnType<typeof vi.fn> };
  let policiesService: { findById: ReturnType<typeof vi.fn> };

  beforeEach(() => {
    gapService = {
      getAggregateGaps: vi.fn().mockResolvedValue({ gaps: [], summary: { totalGaps: 0, totalGapDurationMs: 0, totalAffectedPRs: 0, unresolvedPRs: 0, longestGap: null, policiesAffected: 0 }, timeRange: { from: '', to: '' }, pagination: { total: 0, limit: 20, offset: 0 } }),
      getGapsForPolicy: vi.fn().mockResolvedValue({ gaps: [], summary: { totalGaps: 0, totalGapDurationMs: 0, totalAffectedPRs: 0, unresolvedPRs: 0, longestGap: null, policiesAffected: 0 }, timeRange: { from: '', to: '' }, pagination: { total: 0, limit: 20, offset: 0 } }),
      getSummary: vi.fn().mockResolvedValue({ totalGaps: 0 }),
      invalidateCache: vi.fn(),
    };
    evalQueueService = { queueReEvaluation: vi.fn().mockResolvedValue(1) };
    policiesService = { findById: vi.fn().mockResolvedValue({ id: 'p1', orgId: 'org-1' }) };

    controller = new EnforcementGapController(
      gapService as any,
      evalQueueService as any,
      policiesService as any,
    );
  });

  describe('GET /api/policies/gaps', () => {
    it('validates missing from/to → 400', async () => {
      await expect(
        controller.getAggregateGaps(createMockReq(), {}),
      ).rejects.toThrow(AppException);
    });

    it('validates from after to → 400', async () => {
      await expect(
        controller.getAggregateGaps(createMockReq(), {
          from: '2026-01-02T00:00:00Z',
          to: '2026-01-01T00:00:00Z',
        }),
      ).rejects.toThrow(AppException);
    });

    it('validates range > 90 days → 400', async () => {
      await expect(
        controller.getAggregateGaps(createMockReq(), {
          from: '2026-01-01T00:00:00Z',
          to: '2026-06-01T00:00:00Z',
        }),
      ).rejects.toThrow(AppException);
    });

    it('calls service with parsed params', async () => {
      const query = {
        from: '2026-01-01T00:00:00Z',
        to: '2026-01-15T00:00:00Z',
        limit: '10',
        offset: '5',
      };

      await controller.getAggregateGaps(createMockReq(), query);

      expect(gapService.getAggregateGaps).toHaveBeenCalledWith(
        'org-1',
        new Date('2026-01-01T00:00:00Z'),
        new Date('2026-01-15T00:00:00Z'),
        undefined,
        undefined,
        10,
        5,
      );
    });

    it('clamps limit to max 100', async () => {
      const query = {
        from: '2026-01-01T00:00:00Z',
        to: '2026-01-15T00:00:00Z',
        limit: '500',
      };

      // Zod schema caps limit at 100, so validation should fail for > 100
      await expect(
        controller.getAggregateGaps(createMockReq(), query),
      ).rejects.toThrow(AppException);
    });
  });

  describe('POST /api/policies/gaps/:gapId/recheck', () => {
    it('returns queued count', async () => {
      gapService.getAggregateGaps.mockResolvedValue({
        gaps: [{
          id: 'gap-1',
          affectedPRs: [
            { repo: 'org/repo', prNumber: 1, retroChecked: false },
            { repo: 'org/repo', prNumber: 2, retroChecked: false },
          ],
        }],
        summary: {},
        timeRange: {},
        pagination: {},
      });

      const result = await controller.recheckGap(
        createMockReq(),
        'gap-1',
        { from: '2026-01-01T00:00:00Z', to: '2026-01-15T00:00:00Z' },
      );

      expect(result.queued).toBe(2);
      expect(result.total).toBe(2);
      expect(result.truncated).toBe(false);
      expect(result.prs).toHaveLength(2);
    });

    it('returns 404 when gap not found', async () => {
      gapService.getAggregateGaps.mockResolvedValue({
        gaps: [],
        summary: {},
        timeRange: {},
        pagination: {},
      });

      await expect(
        controller.recheckGap(
          createMockReq(),
          'nonexistent',
          { from: '2026-01-01T00:00:00Z', to: '2026-01-15T00:00:00Z' },
        ),
      ).rejects.toThrow(AppException);
    });
  });

  describe('GET /api/policies/:id/gaps', () => {
    it('validates policy belongs to org → 404 on mismatch', async () => {
      policiesService.findById.mockResolvedValue(null);

      await expect(
        controller.getPolicyGaps(
          createMockReq(),
          'bad-policy-id',
          { from: '2026-01-01T00:00:00Z', to: '2026-01-15T00:00:00Z' },
        ),
      ).rejects.toThrow(AppException);
    });
  });
});
