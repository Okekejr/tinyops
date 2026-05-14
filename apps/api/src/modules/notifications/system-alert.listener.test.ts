import { describe, it, expect, vi, beforeEach } from 'vitest';
import { SystemAlertListener } from './system-alert.listener';

vi.mock('../../common/logger', () => ({
  logger: {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  },
}));

vi.mock('../../common/app-config', () => ({
  appConfig: {
    frontendUrl: 'https://tinyops.cc',
  },
}));

vi.mock('@tinyops/shared', () => ({
  FAILED_OP_CATEGORIES: {
    EMAIL_NOTIFICATION: 'email_notification',
  },
  FAILED_OP_OPERATIONS: {
    SEND_ALERT_EMAIL: 'send_alert_email',
  },
}));

describe('SystemAlertListener', () => {
  let mockTriggerQueue: {
    add: ReturnType<typeof vi.fn>;
  };
  let mockRecipientResolver: {
    resolve: ReturnType<typeof vi.fn>;
  };
  let mockFailedOperationsService: {
    record: ReturnType<typeof vi.fn>;
  };
  let listener: SystemAlertListener;

  beforeEach(() => {
    mockTriggerQueue = {
      add: vi.fn().mockResolvedValue({}),
    };

    mockRecipientResolver = {
      resolve: vi.fn().mockResolvedValue([
        { email: 'admin@example.com', userId: 'user-1' },
      ]),
    };

    mockFailedOperationsService = {
      record: vi.fn().mockResolvedValue(undefined),
    };

    listener = new SystemAlertListener(
      mockTriggerQueue as never,
      mockRecipientResolver as never,
      mockFailedOperationsService as never,
    );
  });

  describe('handleDegraded', () => {
    it('should queue danger alert for pr-health-rollback-failed', async () => {
      const payload = {
        orgId: 'org-1',
        type: 'pr-health-rollback-failed',
        message: 'Failed to rollback PR Health monitoring',
      };

      await listener.handleDegraded(payload);

      expect(mockTriggerQueue.add).toHaveBeenCalledWith(
        'system-alert',
        {
          type: 'system_alert',
          orgId: 'org-1',
          title: 'PR Health monitoring broken',
          body: 'Failed to rollback PR Health monitoring',
          severity: 'danger',
          alertType: 'pr-health-rollback-failed',
        },
        {
          attempts: 1,
          removeOnComplete: { count: 10 },
          removeOnFail: { count: 10 },
        },
      );
    });

    it('should queue danger alert for pr-health-recovery-exhausted', async () => {
      const payload = {
        orgId: 'org-2',
        type: 'pr-health-recovery-exhausted',
        message: 'All recovery attempts failed',
      };

      await listener.handleDegraded(payload);

      expect(mockTriggerQueue.add).toHaveBeenCalledWith(
        'system-alert',
        expect.objectContaining({
          orgId: 'org-2',
          title: 'PR Health auto-recovery failed — manual action required',
          severity: 'danger',
          alertType: 'pr-health-recovery-exhausted',
        }),
        expect.any(Object),
      );
    });

    it('should queue warning alert for webhook-rate-limiter-degraded', async () => {
      const payload = {
        orgId: 'org-3',
        type: 'webhook-rate-limiter-degraded',
        message: 'Using backup rate limiting method',
      };

      await listener.handleDegraded(payload);

      expect(mockTriggerQueue.add).toHaveBeenCalledWith(
        'system-alert',
        expect.objectContaining({
          orgId: 'org-3',
          title: 'Webhook rate limiting using backup method',
          body: 'Using backup rate limiting method',
          severity: 'warning',
          alertType: 'webhook-rate-limiter-degraded',
        }),
        expect.any(Object),
      );
    });

    it('should queue warning alert for policy-rate-limiter-degraded', async () => {
      const payload = {
        orgId: 'org-4',
        type: 'policy-rate-limiter-degraded',
        message: 'Rate limits temporarily adjusted',
      };

      await listener.handleDegraded(payload);

      expect(mockTriggerQueue.add).toHaveBeenCalledWith(
        'system-alert',
        expect.objectContaining({
          title: 'Policy rate limiting temporarily adjusted (no action needed)',
          severity: 'warning',
        }),
        expect.any(Object),
      );
    });

    it('should use default title for unknown degradation type', async () => {
      const payload = {
        orgId: 'org-5',
        type: 'unknown-degradation',
        message: 'Something went wrong',
      };

      await listener.handleDegraded(payload);

      expect(mockTriggerQueue.add).toHaveBeenCalledWith(
        'system-alert',
        expect.objectContaining({
          title: 'System operating in degraded mode',
          body: 'Something went wrong',
          severity: 'warning',
        }),
        expect.any(Object),
      );
    });

    it('should send direct email when BullMQ is unavailable', async () => {
      mockTriggerQueue.add.mockRejectedValue(new Error('Queue unavailable'));

      const mockSendTemplateEmail = vi.fn().mockResolvedValue(undefined);
      vi.doMock('@tinyops/email', () => ({
        sendTemplateEmail: mockSendTemplateEmail,
      }));

      const payload = {
        orgId: 'org-6',
        type: 'webhook-rate-limiter-degraded',
        message: 'Backup rate limiting active',
      };

      await listener.handleDegraded(payload);

      expect(mockRecipientResolver.resolve).toHaveBeenCalledWith('org-6', 'security');
    });
  });

  describe('handleRecovered', () => {
    it('should queue success alert for webhook-rate-limiter-recovered', async () => {
      const payload = {
        orgId: 'org-1',
        type: 'webhook-rate-limiter-recovered',
      };

      await listener.handleRecovered(payload);

      expect(mockTriggerQueue.add).toHaveBeenCalledWith(
        'system-alert',
        {
          type: 'system_alert',
          orgId: 'org-1',
          title: 'Webhook rate limiting fully restored',
          body: 'Rate limiting is back to full operation. All your webhook integrations are processing normally.',
          severity: 'success',
          alertType: 'webhook-rate-limiter-recovered',
        },
        {
          attempts: 1,
          removeOnComplete: { count: 10 },
          removeOnFail: { count: 10 },
        },
      );
    });

    it('should queue success alert for policy-rate-limiter-recovered', async () => {
      const payload = {
        orgId: 'org-2',
        type: 'policy-rate-limiter-recovered',
      };

      await listener.handleRecovered(payload);

      expect(mockTriggerQueue.add).toHaveBeenCalledWith(
        'system-alert',
        expect.objectContaining({
          orgId: 'org-2',
          title: 'Policy webhook rate limiting fully restored',
          body: 'Policy webhook rate limiting is back to full operation. All policy checks are processing normally.',
          severity: 'success',
        }),
        expect.any(Object),
      );
    });

    it('should use default messages for unknown recovery type', async () => {
      const payload = {
        orgId: 'org-3',
        type: 'unknown-recovery',
      };

      await listener.handleRecovered(payload);

      expect(mockTriggerQueue.add).toHaveBeenCalledWith(
        'system-alert',
        expect.objectContaining({
          title: 'System monitoring restored',
          body: 'All health checks are running normally. No action required.',
          severity: 'success',
        }),
        expect.any(Object),
      );
    });

    it('should handle recovery without type specified', async () => {
      const payload = {
        orgId: 'org-4',
      };

      await listener.handleRecovered(payload);

      expect(mockTriggerQueue.add).toHaveBeenCalledWith(
        'system-alert',
        expect.objectContaining({
          title: 'System monitoring restored',
          body: 'All health checks are running normally. No action required.',
          severity: 'success',
          alertType: undefined,
        }),
        expect.any(Object),
      );
    });

    it('should send direct email when BullMQ is unavailable', async () => {
      mockTriggerQueue.add.mockRejectedValue(new Error('Queue unavailable'));

      const mockSendTemplateEmail = vi.fn().mockResolvedValue(undefined);
      vi.doMock('@tinyops/email', () => ({
        sendTemplateEmail: mockSendTemplateEmail,
      }));

      const payload = {
        orgId: 'org-5',
        type: 'webhook-rate-limiter-recovered',
      };

      await listener.handleRecovered(payload);

      expect(mockRecipientResolver.resolve).toHaveBeenCalledWith('org-5', 'security');
    });
  });

  describe('sendDirectEmail', () => {
    it('should resolve security recipients', async () => {
      mockTriggerQueue.add.mockRejectedValue(new Error('Queue unavailable'));

      const mockSendTemplateEmail = vi.fn().mockResolvedValue(undefined);
      vi.doMock('@tinyops/email', () => ({
        sendTemplateEmail: mockSendTemplateEmail,
      }));

      const payload = {
        orgId: 'org-1',
        type: 'pr-health-rollback-failed',
        message: 'Rollback failed',
      };

      await listener.handleDegraded(payload);

      expect(mockRecipientResolver.resolve).toHaveBeenCalledWith('org-1', 'security');
    });

    it('should not throw when direct email fails', async () => {
      mockTriggerQueue.add.mockRejectedValue(new Error('Queue unavailable'));
      mockRecipientResolver.resolve.mockRejectedValue(new Error('Resolver failed'));

      const payload = {
        orgId: 'org-1',
        type: 'webhook-rate-limiter-degraded',
        message: 'Degraded',
      };

      await expect(listener.handleDegraded(payload)).resolves.not.toThrow();
    });
  });

  describe('notification title mapping', () => {
    it('should map notification-suppression correctly', async () => {
      const payload = {
        orgId: 'org-1',
        type: 'notification-suppression',
        message: 'Notification delivery issues',
      };

      await listener.handleDegraded(payload);

      expect(mockTriggerQueue.add).toHaveBeenCalledWith(
        'system-alert',
        expect.objectContaining({
          title: 'Notification delivery running in degraded mode',
        }),
        expect.any(Object),
      );
    });

    it('should map policy-enforcement-degraded correctly', async () => {
      const payload = {
        orgId: 'org-1',
        type: 'policy-enforcement-degraded',
        message: 'Policy enforcement partially down',
      };

      await listener.handleDegraded(payload);

      expect(mockTriggerQueue.add).toHaveBeenCalledWith(
        'system-alert',
        expect.objectContaining({
          title: 'Policy enforcement partially degraded',
        }),
        expect.any(Object),
      );
    });
  });
});
