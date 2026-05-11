import { describe, it, expect, vi, beforeEach } from 'vitest';
import { GapAlertListener } from './gap-alert.listener';

vi.mock('../../common/logger', () => ({
  logger: {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    child: vi.fn().mockReturnValue({
      info: vi.fn(),
      warn: vi.fn(),
      error: vi.fn(),
    }),
  },
}));

describe('GapAlertListener', () => {
  let mockNotificationsService: {
    notify: ReturnType<typeof vi.fn>;
  };
  let mockRecipientResolver: {
    resolve: ReturnType<typeof vi.fn>;
  };
  let listener: GapAlertListener;

  beforeEach(() => {
    mockNotificationsService = {
      notify: vi.fn().mockResolvedValue(undefined),
    };

    mockRecipientResolver = {
      resolve: vi.fn().mockResolvedValue([
        { email: 'admin@example.com', userId: 'user-1' },
      ]),
    };

    listener = new GapAlertListener(
      mockNotificationsService as never,
      mockRecipientResolver as never,
    );
  });

  describe('handleGapStarted', () => {
    it('should send warning notification when enforcement gap starts', async () => {
      const payload = {
        orgId: 'org-1',
        policyId: 'policy-1',
        policyName: 'Security Policy',
        cause: 'rate_limit',
        startedAt: '2026-05-11T10:00:00Z',
      };

      await listener.handleGapStarted(payload);

      expect(mockRecipientResolver.resolve).toHaveBeenCalledWith('org-1', 'system_alerts');
      expect(mockNotificationsService.notify).toHaveBeenCalledWith({
        orgId: 'org-1',
        category: 'system_alerts',
        title: 'Checks paused: Security Policy',
        body: 'Policy "Security Policy" is temporarily skipping checks. PRs merging now will not be verified against this policy.',
        actionUrl: '/policies/policy-1?tab=gaps',
        resourceType: 'policy',
        resourceId: 'policy-1',
        severity: 'warning',
        recipients: [{ email: 'admin@example.com', userId: 'user-1' }],
        suppressionKey: 'gap-start:policy-1',
        suppressionWindowMs: 1800000,
      });
    });

    it('should handle different policy names correctly', async () => {
      const payload = {
        orgId: 'org-2',
        policyId: 'policy-2',
        policyName: 'Compliance Check',
        cause: 'system_error',
        startedAt: '2026-05-11T11:00:00Z',
      };

      await listener.handleGapStarted(payload);

      expect(mockNotificationsService.notify).toHaveBeenCalledWith(
        expect.objectContaining({
          title: 'Checks paused: Compliance Check',
          body: 'Policy "Compliance Check" is temporarily skipping checks. PRs merging now will not be verified against this policy.',
        }),
      );
    });

    it('should not throw when notification fails', async () => {
      mockNotificationsService.notify.mockRejectedValue(new Error('Notification failed'));

      const payload = {
        orgId: 'org-3',
        policyId: 'policy-3',
        policyName: 'Test Policy',
        cause: 'webhook_timeout',
        startedAt: '2026-05-11T12:00:00Z',
      };

      await expect(listener.handleGapStarted(payload)).resolves.not.toThrow();
    });

    it('should not throw when recipient resolution fails', async () => {
      mockRecipientResolver.resolve.mockRejectedValue(new Error('Resolver failed'));

      const payload = {
        orgId: 'org-4',
        policyId: 'policy-4',
        policyName: 'Failed Policy',
        cause: 'network_error',
        startedAt: '2026-05-11T13:00:00Z',
      };

      await expect(listener.handleGapStarted(payload)).resolves.not.toThrow();
    });

    it('should use 30-minute suppression window', async () => {
      const payload = {
        orgId: 'org-5',
        policyId: 'policy-5',
        policyName: 'Suppression Test',
        cause: 'rate_limit',
        startedAt: '2026-05-11T14:00:00Z',
      };

      await listener.handleGapStarted(payload);

      expect(mockNotificationsService.notify).toHaveBeenCalledWith(
        expect.objectContaining({
          suppressionWindowMs: 30 * 60 * 1000,
        }),
      );
    });
  });

  describe('handleGapEnded', () => {
    it('should send warning notification when gap ends with affected PRs', async () => {
      const payload = {
        orgId: 'org-1',
        policyId: 'policy-1',
        policyName: 'Security Policy',
        endedAt: '2026-05-11T10:30:00Z',
        startedAt: '2026-05-11T10:00:00Z',
        affectedPRCount: 3,
      };

      await listener.handleGapEnded(payload);

      expect(mockRecipientResolver.resolve).toHaveBeenCalledWith('org-1', 'system_alerts');
      expect(mockNotificationsService.notify).toHaveBeenCalledWith({
        orgId: 'org-1',
        category: 'system_alerts',
        title: 'Checks resumed: Security Policy',
        body: 'Policy "Security Policy" is back to normal. 3 PRs merged during the gap without verification.',
        actionUrl: '/policies/policy-1?tab=gaps',
        resourceType: 'policy',
        resourceId: 'policy-1',
        severity: 'warning',
        recipients: [{ email: 'admin@example.com', userId: 'user-1' }],
        suppressionKey: 'gap-end:policy-1',
        suppressionWindowMs: 300000,
      });
    });

    it('should send success notification when gap ends with no affected PRs', async () => {
      const payload = {
        orgId: 'org-2',
        policyId: 'policy-2',
        policyName: 'Compliance Check',
        endedAt: '2026-05-11T11:30:00Z',
        startedAt: '2026-05-11T11:00:00Z',
        affectedPRCount: 0,
      };

      await listener.handleGapEnded(payload);

      expect(mockNotificationsService.notify).toHaveBeenCalledWith(
        expect.objectContaining({
          title: 'Checks resumed: Compliance Check',
          body: 'Policy "Compliance Check" is back to normal. 0 PRs merged during the gap without verification.',
          severity: 'success',
        }),
      );
    });

    it('should use singular "PR" for single affected PR', async () => {
      const payload = {
        orgId: 'org-3',
        policyId: 'policy-3',
        policyName: 'Test Policy',
        endedAt: '2026-05-11T12:30:00Z',
        startedAt: '2026-05-11T12:00:00Z',
        affectedPRCount: 1,
      };

      await listener.handleGapEnded(payload);

      expect(mockNotificationsService.notify).toHaveBeenCalledWith(
        expect.objectContaining({
          body: 'Policy "Test Policy" is back to normal. 1 PR merged during the gap without verification.',
        }),
      );
    });

    it('should use plural "PRs" for multiple affected PRs', async () => {
      const payload = {
        orgId: 'org-4',
        policyId: 'policy-4',
        policyName: 'Multi Policy',
        endedAt: '2026-05-11T13:30:00Z',
        startedAt: '2026-05-11T13:00:00Z',
        affectedPRCount: 5,
      };

      await listener.handleGapEnded(payload);

      expect(mockNotificationsService.notify).toHaveBeenCalledWith(
        expect.objectContaining({
          body: 'Policy "Multi Policy" is back to normal. 5 PRs merged during the gap without verification.',
        }),
      );
    });

    it('should not throw when notification fails', async () => {
      mockNotificationsService.notify.mockRejectedValue(new Error('Notification failed'));

      const payload = {
        orgId: 'org-5',
        policyId: 'policy-5',
        policyName: 'Failed Policy',
        endedAt: '2026-05-11T14:30:00Z',
        startedAt: '2026-05-11T14:00:00Z',
        affectedPRCount: 2,
      };

      await expect(listener.handleGapEnded(payload)).resolves.not.toThrow();
    });

    it('should not throw when recipient resolution fails', async () => {
      mockRecipientResolver.resolve.mockRejectedValue(new Error('Resolver failed'));

      const payload = {
        orgId: 'org-6',
        policyId: 'policy-6',
        policyName: 'Resolver Test',
        endedAt: '2026-05-11T15:30:00Z',
        startedAt: '2026-05-11T15:00:00Z',
        affectedPRCount: 1,
      };

      await expect(listener.handleGapEnded(payload)).resolves.not.toThrow();
    });

    it('should use 5-minute suppression window', async () => {
      const payload = {
        orgId: 'org-7',
        policyId: 'policy-7',
        policyName: 'Suppression Test',
        endedAt: '2026-05-11T16:30:00Z',
        startedAt: '2026-05-11T16:00:00Z',
        affectedPRCount: 0,
      };

      await listener.handleGapEnded(payload);

      expect(mockNotificationsService.notify).toHaveBeenCalledWith(
        expect.objectContaining({
          suppressionWindowMs: 5 * 60 * 1000,
        }),
      );
    });

    it('should handle null startedAt', async () => {
      const payload = {
        orgId: 'org-8',
        policyId: 'policy-8',
        policyName: 'Null Start',
        endedAt: '2026-05-11T17:30:00Z',
        startedAt: null,
        affectedPRCount: 2,
      };

      await listener.handleGapEnded(payload);

      expect(mockNotificationsService.notify).toHaveBeenCalledWith(
        expect.objectContaining({
          orgId: 'org-8',
          resourceId: 'policy-8',
        }),
      );
    });

    it('should correctly set action URL with tab query parameter', async () => {
      const payload = {
        orgId: 'org-9',
        policyId: 'policy-9',
        policyName: 'Action URL Test',
        endedAt: '2026-05-11T18:30:00Z',
        startedAt: '2026-05-11T18:00:00Z',
        affectedPRCount: 0,
      };

      await listener.handleGapEnded(payload);

      expect(mockNotificationsService.notify).toHaveBeenCalledWith(
        expect.objectContaining({
          actionUrl: '/policies/policy-9?tab=gaps',
        }),
      );
    });
  });

  describe('recipient resolution', () => {
    it('should resolve system_alerts recipients for gap started', async () => {
      const payload = {
        orgId: 'org-1',
        policyId: 'policy-1',
        policyName: 'Test',
        cause: 'rate_limit',
        startedAt: '2026-05-11T10:00:00Z',
      };

      await listener.handleGapStarted(payload);

      expect(mockRecipientResolver.resolve).toHaveBeenCalledWith('org-1', 'system_alerts');
    });

    it('should resolve system_alerts recipients for gap ended', async () => {
      const payload = {
        orgId: 'org-2',
        policyId: 'policy-2',
        policyName: 'Test',
        endedAt: '2026-05-11T10:30:00Z',
        startedAt: '2026-05-11T10:00:00Z',
        affectedPRCount: 0,
      };

      await listener.handleGapEnded(payload);

      expect(mockRecipientResolver.resolve).toHaveBeenCalledWith('org-2', 'system_alerts');
    });
  });
});
