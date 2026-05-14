import { describe, it, expect, vi, beforeEach } from 'vitest';
import { PrHealthRecoveryProcessor } from './pr-health-recovery.processor';
import { PrHealthService } from './pr-health.service';
import { FailedOperationsService } from '../system/failed-operations.service';

vi.mock('../../common/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

describe('PrHealthRecoveryProcessor', () => {
  let processor: PrHealthRecoveryProcessor;
  let mockPrHealthService: {
    getDegradedOrgs: ReturnType<typeof vi.fn>;
    attemptAutoRecovery: ReturnType<typeof vi.fn>;
  };
  let mockFailedOperationsService: { record: ReturnType<typeof vi.fn> };
  let mockSystemEventListener: { onRecoveryStalled: ReturnType<typeof vi.fn> };

  beforeEach(() => {
    mockPrHealthService = {
      getDegradedOrgs: vi.fn().mockResolvedValue([]),
      attemptAutoRecovery: vi.fn().mockResolvedValue({ recovered: true }),
    };

    mockFailedOperationsService = {
      record: vi.fn().mockResolvedValue(undefined),
    };

    mockSystemEventListener = {
      onRecoveryStalled: vi.fn().mockResolvedValue(undefined),
    };

    processor = new PrHealthRecoveryProcessor(
      mockPrHealthService as never,
      mockFailedOperationsService as never,
      mockSystemEventListener as never,
    );
  });

  describe('process()', () => {
    it('completes successfully when no degraded orgs', async () => {
      mockPrHealthService.getDegradedOrgs.mockResolvedValueOnce([]);

      await processor.process({} as never);

      expect(mockPrHealthService.getDegradedOrgs).toHaveBeenCalledOnce();
      expect(mockPrHealthService.attemptAutoRecovery).not.toHaveBeenCalled();
    });

    it('calls attemptAutoRecovery for each degraded org', async () => {
      mockPrHealthService.getDegradedOrgs.mockResolvedValueOnce([
        { id: 'org-1' },
        { id: 'org-2' },
      ]);
      mockPrHealthService.attemptAutoRecovery.mockResolvedValue({ recovered: true });

      await processor.process({} as never);

      expect(mockPrHealthService.attemptAutoRecovery).toHaveBeenCalledWith('org-1');
      expect(mockPrHealthService.attemptAutoRecovery).toHaveBeenCalledWith('org-2');
      expect(mockPrHealthService.attemptAutoRecovery).toHaveBeenCalledTimes(2);
    });

    it('continues processing other orgs when one recovery succeeds', async () => {
      mockPrHealthService.getDegradedOrgs.mockResolvedValueOnce([
        { id: 'org-1' },
        { id: 'org-2' },
      ]);
      mockPrHealthService.attemptAutoRecovery
        .mockResolvedValueOnce({ recovered: true })
        .mockResolvedValueOnce({ recovered: false, reason: 'token_expired' });

      await processor.process({} as never);

      expect(mockPrHealthService.attemptAutoRecovery).toHaveBeenCalledTimes(2);
    });

    it('does not record failed operation when recovery succeeds', async () => {
      mockPrHealthService.getDegradedOrgs.mockResolvedValueOnce([{ id: 'org-1' }]);
      mockPrHealthService.attemptAutoRecovery.mockResolvedValueOnce({ recovered: true });

      await processor.process({} as never);

      expect(mockFailedOperationsService.record).not.toHaveBeenCalled();
    });

    it('does not record failed operation when already recovered', async () => {
      mockPrHealthService.getDegradedOrgs.mockResolvedValueOnce([{ id: 'org-1' }]);
      mockPrHealthService.attemptAutoRecovery.mockResolvedValueOnce({
        recovered: false,
        reason: 'already_recovered',
      });

      await processor.process({} as never);

      expect(mockFailedOperationsService.record).not.toHaveBeenCalled();
    });

    it('does not record failed operation when max attempts not reached', async () => {
      mockPrHealthService.getDegradedOrgs.mockResolvedValueOnce([{ id: 'org-1' }]);
      mockPrHealthService.attemptAutoRecovery.mockResolvedValueOnce({
        recovered: false,
        reason: 'token_expired',
      });

      await processor.process({} as never);

      expect(mockFailedOperationsService.record).not.toHaveBeenCalled();
    });

    it('logs error when max_attempts_reached', async () => {
      const { logger } = await import('../../common/logger');
      mockPrHealthService.getDegradedOrgs.mockResolvedValueOnce([{ id: 'org-1' }]);
      mockPrHealthService.attemptAutoRecovery.mockResolvedValueOnce({
        recovered: false,
        reason: 'max_attempts_reached',
      });

      await processor.process({} as never);

      expect(logger.error).toHaveBeenCalledWith(
        { orgId: 'org-1' },
        'PR Health recovery exhausted all attempts',
      );
      expect(mockFailedOperationsService.record).not.toHaveBeenCalled();
    });

    it('records failed operation when attemptAutoRecovery throws error', async () => {
      mockPrHealthService.getDegradedOrgs.mockResolvedValueOnce([{ id: 'org-1' }]);
      mockPrHealthService.attemptAutoRecovery.mockRejectedValueOnce(
        new Error('Network timeout'),
      );

      await processor.process({} as never);

      expect(mockFailedOperationsService.record).toHaveBeenCalledWith(
        expect.objectContaining({
          orgId: 'org-1',
          category: 'recovery',
          operation: 'auto_recovery',
          severity: 'critical',
          title: 'PR Health auto-recovery failed',
          retryable: 'no',
          context: { error: 'Error: Network timeout' },
        }),
      );
    });

    it('continues processing other orgs when one throws error', async () => {
      mockPrHealthService.getDegradedOrgs.mockResolvedValueOnce([
        { id: 'org-1' },
        { id: 'org-2' },
      ]);
      mockPrHealthService.attemptAutoRecovery
        .mockRejectedValueOnce(new Error('Failure'))
        .mockResolvedValueOnce({ recovered: true });

      await processor.process({} as never);

      expect(mockPrHealthService.attemptAutoRecovery).toHaveBeenCalledWith('org-1');
      expect(mockPrHealthService.attemptAutoRecovery).toHaveBeenCalledWith('org-2');
      expect(mockFailedOperationsService.record).toHaveBeenCalledOnce();
    });

    it('logs info message when recovery succeeds', async () => {
      const { logger } = await import('../../common/logger');
      mockPrHealthService.getDegradedOrgs.mockResolvedValueOnce([{ id: 'org-1' }]);
      mockPrHealthService.attemptAutoRecovery.mockResolvedValueOnce({ recovered: true });

      await processor.process({} as never);

      expect(logger.info).toHaveBeenCalledWith(
        { orgId: 'org-1' },
        'PR Health auto-recovery succeeded',
      );
    });

    it('logs debug message when recovery skipped or failed', async () => {
      const { logger } = await import('../../common/logger');
      mockPrHealthService.getDegradedOrgs.mockResolvedValueOnce([{ id: 'org-1' }]);
      mockPrHealthService.attemptAutoRecovery.mockResolvedValueOnce({
        recovered: false,
        reason: 'token_expired',
      });

      await processor.process({} as never);

      expect(logger.debug).toHaveBeenCalledWith(
        { orgId: 'org-1', reason: 'token_expired' },
        'PR Health auto-recovery skipped/failed',
      );
    });

    it('logs error with error details when exception thrown', async () => {
      const { logger } = await import('../../common/logger');
      const error = new Error('Connection refused');
      mockPrHealthService.getDegradedOrgs.mockResolvedValueOnce([{ id: 'org-1' }]);
      mockPrHealthService.attemptAutoRecovery.mockRejectedValueOnce(error);

      await processor.process({} as never);

      expect(logger.error).toHaveBeenCalledWith(
        { err: error, orgId: 'org-1' },
        'PR Health auto-recovery threw unexpected error',
      );
    });
  });
});
