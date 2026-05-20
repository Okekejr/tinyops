import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('@tinyops/db', () => ({
  getDb: vi.fn(),
  organizations: { id: 'organizations.id', stripeSubscriptionId: 'organizations.stripeSubscriptionId' },
}));
vi.mock('drizzle-orm', () => ({ isNotNull: vi.fn() }));
vi.mock('../../common/logger', () => ({ logger: { child: () => ({ info: vi.fn(), warn: vi.fn() }) } }));
vi.mock('../../common/queue-config', () => ({
  CRON_PATTERNS: { BILLING_RECONCILIATION: '0 0 * * *' },
  TIMEOUTS: { BILLING_RECONCILIATION_MS: 30_000 },
}));

import { getDb } from '@tinyops/db';
import { BillingReconciliationCron } from './billing-reconciliation.cron';

describe('BillingReconciliationCron', () => {
  let cron: BillingReconciliationCron;
  let mockBillingService: { getReconciliationMismatches: ReturnType<typeof vi.fn> };
  let mockEventEmitter: { emit: ReturnType<typeof vi.fn> };
  let mockDbChain: {
    select: ReturnType<typeof vi.fn>;
    from: ReturnType<typeof vi.fn>;
    where: ReturnType<typeof vi.fn>;
    limit: ReturnType<typeof vi.fn>;
  };

  beforeEach(() => {
    vi.useFakeTimers();

    mockBillingService = { getReconciliationMismatches: vi.fn() };
    mockEventEmitter = { emit: vi.fn() };
    cron = new BillingReconciliationCron(mockBillingService as never, mockEventEmitter as never);

    mockDbChain = {
      select: vi.fn().mockReturnThis(),
      from: vi.fn().mockReturnThis(),
      where: vi.fn().mockReturnThis(),
      limit: vi.fn().mockResolvedValue([]),
    };
    vi.mocked(getDb).mockReturnValue(mockDbChain as never);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.clearAllMocks();
  });

  describe('reconcile', () => {
    it('queries orgs with stripeSubscriptionId (limit 200)', async () => {
      mockDbChain.limit.mockResolvedValue([
        { id: 'org-1' },
        { id: 'org-2' },
        { id: 'org-3' },
      ]);
      mockBillingService.getReconciliationMismatches.mockResolvedValue({ status: 'ok', mismatches: [] });

      await cron.reconcile();

      expect(mockDbChain.select).toHaveBeenCalled();
      expect(mockDbChain.from).toHaveBeenCalled();
      expect(mockDbChain.where).toHaveBeenCalled();
      expect(mockDbChain.limit).toHaveBeenCalledWith(200);
      expect(mockBillingService.getReconciliationMismatches).toHaveBeenCalledTimes(3);
    });

    it('calls getReconciliationMismatches for each org', async () => {
      mockDbChain.limit.mockResolvedValue([
        { id: 'org-1' },
        { id: 'org-2' },
        { id: 'org-3' },
      ]);
      mockBillingService.getReconciliationMismatches.mockResolvedValue({ status: 'ok', mismatches: [] });

      await cron.reconcile();

      expect(mockBillingService.getReconciliationMismatches).toHaveBeenCalledTimes(3);
      expect(mockBillingService.getReconciliationMismatches).toHaveBeenCalledWith('org-1');
      expect(mockBillingService.getReconciliationMismatches).toHaveBeenCalledWith('org-2');
      expect(mockBillingService.getReconciliationMismatches).toHaveBeenCalledWith('org-3');
    });

    it('counts mismatches correctly when status is mismatch_detected', async () => {
      mockDbChain.limit.mockResolvedValue([{ id: 'org-1' }]);
      mockBillingService.getReconciliationMismatches.mockResolvedValue({
        status: 'mismatch_detected',
        mismatches: [{}, {}],
      });

      await cron.reconcile();

      expect(mockEventEmitter.emit).toHaveBeenCalledWith(
        'billing.reconciliation.completed',
        expect.objectContaining({ mismatchCount: 2 }),
      );
    });

    it('counts failures correctly when status is check_failed', async () => {
      mockDbChain.limit.mockResolvedValue([
        { id: 'org-1' },
        { id: 'org-2' },
      ]);
      mockBillingService.getReconciliationMismatches
        .mockResolvedValueOnce({ status: 'check_failed' })
        .mockResolvedValueOnce({ status: 'check_failed' });

      await cron.reconcile();

      expect(mockEventEmitter.emit).toHaveBeenCalledWith(
        'billing.reconciliation.completed',
        expect.objectContaining({ failedCount: 2 }),
      );
    });

    it('emits billing.reconciliation.completed with status "complete" on success', async () => {
      mockDbChain.limit.mockResolvedValue([
        { id: 'org-1' },
        { id: 'org-2' },
      ]);
      mockBillingService.getReconciliationMismatches.mockResolvedValue({ status: 'ok', mismatches: [] });

      await cron.reconcile();

      expect(mockEventEmitter.emit).toHaveBeenCalledWith(
        'billing.reconciliation.completed',
        expect.objectContaining({
          status: 'complete',
          processedCount: 2,
          totalOrgs: 2,
          mismatchCount: 0,
          failedCount: 0,
        }),
      );
      // Verify elapsedMs is present
      const emitPayload = mockEventEmitter.emit.mock.calls[0][1];
      expect(emitPayload).toHaveProperty('elapsedMs');
      expect(typeof emitPayload.elapsedMs).toBe('number');
    });

    it('emits status "issues" when failedCount > 0', async () => {
      mockDbChain.limit.mockResolvedValue([
        { id: 'org-1' },
        { id: 'org-2' },
        { id: 'org-3' },
      ]);
      mockBillingService.getReconciliationMismatches
        .mockResolvedValueOnce({ status: 'ok', mismatches: [] })
        .mockResolvedValueOnce({ status: 'check_failed' })
        .mockResolvedValueOnce({ status: 'ok', mismatches: [] });

      await cron.reconcile();

      expect(mockEventEmitter.emit).toHaveBeenCalledWith(
        'billing.reconciliation.completed',
        expect.objectContaining({
          status: 'issues',
          processedCount: 3,
          totalOrgs: 3,
          failedCount: 1,
        }),
      );
    });

    it('emits status "partial" when deadline is reached', async () => {
      mockDbChain.limit.mockResolvedValue([
        { id: 'org-1' },
        { id: 'org-2' },
        { id: 'org-3' },
        { id: 'org-4' },
        { id: 'org-5' },
      ]);
      mockBillingService.getReconciliationMismatches.mockImplementation(async () => {
        vi.advanceTimersByTime(15_001);
        return { status: 'ok', mismatches: [] };
      });

      await cron.reconcile();

      expect(mockEventEmitter.emit).toHaveBeenCalledWith(
        'billing.reconciliation.completed',
        expect.objectContaining({
          status: 'partial',
          totalOrgs: 5,
        }),
      );
    });

    it('stops processing when deadline exceeded', async () => {
      mockDbChain.limit.mockResolvedValue([
        { id: 'org-1' },
        { id: 'org-2' },
        { id: 'org-3' },
        { id: 'org-4' },
        { id: 'org-5' },
      ]);
      mockBillingService.getReconciliationMismatches.mockImplementation(async () => {
        vi.advanceTimersByTime(15_001);
        return { status: 'ok', mismatches: [] };
      });

      await cron.reconcile();

      // Deadline is 30_000ms. Each call advances 15_001ms.
      // After 2 calls: elapsed = 30_002ms > 30_000ms, loop breaks before processing org-3.
      expect(mockBillingService.getReconciliationMismatches).toHaveBeenCalledTimes(2);
      expect(mockEventEmitter.emit).toHaveBeenCalledWith(
        'billing.reconciliation.completed',
        expect.objectContaining({
          processedCount: 2,
          totalOrgs: 5,
        }),
      );
    });

    it('handles empty org list gracefully', async () => {
      mockDbChain.limit.mockResolvedValue([]);

      await cron.reconcile();

      expect(mockBillingService.getReconciliationMismatches).not.toHaveBeenCalled();
      expect(mockEventEmitter.emit).toHaveBeenCalledWith(
        'billing.reconciliation.completed',
        expect.objectContaining({
          status: 'complete',
          processedCount: 0,
          totalOrgs: 0,
          mismatchCount: 0,
          failedCount: 0,
        }),
      );
    });
  });
});
