import { describe, it, expect, vi, beforeEach } from 'vitest';
import { SystemEventListener } from './system-event.listener';

describe('SystemEventListener', () => {
  let mockNotify: ReturnType<typeof vi.fn>;
  let mockResolver: { resolve: ReturnType<typeof vi.fn> };
  let listener: SystemEventListener;

  beforeEach(() => {
    mockNotify = vi.fn().mockResolvedValue({ sent: 1, failed: 0, failedRecipients: [] });
    mockResolver = { resolve: vi.fn().mockResolvedValue([{ userId: 'admin-1', email: 'admin@test.com', role: 'owner' }]) };
    listener = new SystemEventListener(
      { notify: mockNotify } as never,
      mockResolver as never,
    );
  });

  describe('onBillingRestorationFailed', () => {
    it('calls notify with correct category and severity', async () => {
      await listener.onBillingRestorationFailed('org-1');

      expect(mockNotify).toHaveBeenCalledWith(
        expect.objectContaining({
          category: 'system_alerts',
          severity: 'warning',
          actionUrl: '/settings?tab=billing',
          resourceType: 'billing',
        }),
      );
    });

    it('resolves recipients from billing category', async () => {
      await listener.onBillingRestorationFailed('org-1');

      expect(mockResolver.resolve).toHaveBeenCalledWith('org-1', 'billing');
    });
  });

  describe('onRecoveryStalled', () => {
    it('includes attempt count in body', async () => {
      await listener.onRecoveryStalled('org-1', 5);

      expect(mockNotify).toHaveBeenCalledWith(
        expect.objectContaining({
          body: expect.stringContaining('5 times'),
        }),
      );
    });

    it('uses 24h suppression window', async () => {
      await listener.onRecoveryStalled('org-1', 3);

      expect(mockNotify).toHaveBeenCalledWith(
        expect.objectContaining({
          suppressionKey: 'recovery-stalled:org-1',
          suppressionWindowMs: 24 * 3_600_000,
        }),
      );
    });
  });

  describe('onProcessorDegraded', () => {
    it('uses processor name in suppression key', async () => {
      await listener.onProcessorDegraded('org-1', 'email-delivery', 'Email notifications', 2);

      expect(mockNotify).toHaveBeenCalledWith(
        expect.objectContaining({
          suppressionKey: 'processor-degraded:email-delivery',
          suppressionWindowMs: 4 * 3_600_000,
        }),
      );
    });

    it('uses info severity when stale < 4 hours', async () => {
      await listener.onProcessorDegraded('org-1', 'digest', 'Daily digests', 2);

      expect(mockNotify).toHaveBeenCalledWith(
        expect.objectContaining({ severity: 'info' }),
      );
    });

    it('uses warning severity when stale >= 4 hours', async () => {
      await listener.onProcessorDegraded('org-1', 'digest', 'Daily digests', 6);

      expect(mockNotify).toHaveBeenCalledWith(
        expect.objectContaining({ severity: 'warning' }),
      );
    });
  });
});
