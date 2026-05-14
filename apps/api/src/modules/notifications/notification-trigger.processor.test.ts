import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NotificationTriggerProcessor } from './notification-trigger.processor';

vi.mock('../../common/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

describe('NotificationTriggerProcessor', () => {
  let mockNotifications: { notify: ReturnType<typeof vi.fn> };
  let mockResolver: { resolve: ReturnType<typeof vi.fn> };
  let mockSuppression: { isSuppressed: ReturnType<typeof vi.fn>; record: ReturnType<typeof vi.fn> };
  let processor: NotificationTriggerProcessor;

  const recipients = [
    { userId: 'owner-1', email: 'owner@test.com', role: 'owner' },
    { userId: 'admin-1', email: 'admin@test.com', role: 'admin' },
  ];

  beforeEach(() => {
    vi.stubEnv('FRONTEND_URL', 'https://app.tinyops.cc');
    mockNotifications = { notify: vi.fn().mockResolvedValue({ sent: 1, failed: 0, failedRecipients: [] }) };
    mockResolver = { resolve: vi.fn().mockResolvedValue(recipients) };
    mockSuppression = { isSuppressed: vi.fn().mockResolvedValue({ suppressed: false, reason: 'none' }), record: vi.fn().mockResolvedValue(undefined) };
    processor = new NotificationTriggerProcessor(
      mockNotifications as never,
      mockResolver as never,
      mockSuppression as never,
      { beat: vi.fn() } as never,
    );
  });

  describe('process()', () => {
    it('routes rule_failure to handleRuleFailure', async () => {
      const job = {
        data: {
          type: 'rule_failure',
          orgId: 'org-1',
          ruleId: 'rule-1',
          ruleName: 'Auto-scale check',
          errorMessage: 'Connection timeout',
          failedAt: '2026-05-01T10:00:00Z',
          failureCount: 3,
        },
      };

      await processor.process(job as never);

      expect(mockNotifications.notify).toHaveBeenCalledTimes(1);
    });

    it('logs warning for unknown trigger type', async () => {
      const { logger } = await import('../../common/logger');
      const job = { data: { type: 'unknown_type' } };

      await processor.process(job as never);

      expect(vi.mocked(logger.warn)).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'unknown_type' }),
        expect.any(String),
      );
      expect(mockNotifications.notify).not.toHaveBeenCalled();
    });
  });

  describe('handleRuleFailure()', () => {
    const ruleFailureData = {
      type: 'rule_failure' as const,
      orgId: 'org-1',
      ruleId: 'rule-42',
      ruleName: 'Deploy safety check',
      errorMessage: 'API returned 503',
      failedAt: '2026-05-01T14:30:00Z',
      failureCount: 5,
      circuitBreakerTripped: false,
      ruleCreatorId: 'creator-1',
    };

    it('notifies with correct category and suppression key', async () => {
      await processor.process({ data: ruleFailureData } as never);

      expect(mockNotifications.notify).toHaveBeenCalledWith(
        expect.objectContaining({
          category: 'rule_alerts',
          suppressionKey: 'rule-failure:rule-42',
          suppressionWindowMs: 3_600_000,
        }),
      );
    });

    it('resolves recipients with ruleCreatorId context', async () => {
      await processor.process({ data: ruleFailureData } as never);

      expect(mockResolver.resolve).toHaveBeenCalledWith(
        'org-1',
        'rule_alerts',
        { ruleCreatorId: 'creator-1' },
      );
    });

    it('sets danger severity when circuit breaker tripped', async () => {
      await processor.process({
        data: { ...ruleFailureData, circuitBreakerTripped: true },
      } as never);

      expect(mockNotifications.notify).toHaveBeenCalledWith(
        expect.objectContaining({ severity: 'danger' }),
      );
    });

    it('sets warning severity when circuit breaker not tripped', async () => {
      await processor.process({ data: ruleFailureData } as never);

      expect(mockNotifications.notify).toHaveBeenCalledWith(
        expect.objectContaining({ severity: 'warning' }),
      );
    });

    it('truncates error message to 200 characters in body', async () => {
      const longError = 'x'.repeat(300);
      await processor.process({
        data: { ...ruleFailureData, errorMessage: longError },
      } as never);

      expect(mockNotifications.notify).toHaveBeenCalledWith(
        expect.objectContaining({
          body: 'x'.repeat(200),
        }),
      );
    });

    it('passes email template data with all fields', async () => {
      await processor.process({ data: ruleFailureData } as never);

      expect(mockNotifications.notify).toHaveBeenCalledWith(
        expect.objectContaining({
          emailTemplateId: 'rule-alert',
          emailData: expect.objectContaining({
            ruleName: 'Deploy safety check',
            errorMessage: 'API returned 503',
            failureCount: 5,
            circuitBreakerTripped: false,
            ruleId: 'rule-42',
          }),
        }),
      );
    });
  });
});
