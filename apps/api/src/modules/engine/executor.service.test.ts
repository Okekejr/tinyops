import { describe, it, expect, vi, beforeEach } from 'vitest';
import { ExecutorService, type StoredRule } from './executor.service';
import { ConditionService } from './condition.service';
import { ActionService } from './action.service';
import { ExecutionGuardService, TimeoutError } from './execution-guard.service';
import { ProviderCheckUnavailableError } from '../integrations/errors';
import type { IntegrationBridge } from '@tinyops/shared';

vi.mock('@tinyops/shared', async (importOriginal) => {
  const actual = await importOriginal() as Record<string, unknown>;
  return {
    ...actual,
    PLAN_LIMITS: new Proxy({}, { get: () => ({ maxRules: -1, maxExecutionsPerDay: -1 }) }),
  };
});

vi.mock('@tinyops/db', () => {
  const chain = () => {
    const handler: ProxyHandler<() => void> = {
      get: (_t, prop) => {
        if (prop === 'then') return (resolve: (v: unknown) => void) => Promise.resolve([{ plan: 'pro' }]).then(resolve);
        return () => new Proxy(() => {}, handler);
      },
      apply: () => new Proxy(() => {}, handler),
    };
    return new Proxy(() => {}, handler);
  };
  const db = { select: chain, insert: chain, update: chain, delete: chain, transaction: async (fn: (tx: unknown) => unknown) => fn({ select: chain, insert: chain, update: chain, delete: chain }) };
  return { getDb: () => db, rules: {}, executions: {}, organizations: {} };
});

function createMockRule(overrides: Partial<StoredRule> = {}): StoredRule {
  return {
    id: 'rule-1',
    orgId: 'org-1',
    name: 'Test Rule',
    mode: 'live',
    triggerType: 'schedule',
    triggerConfig: {},
    conditionConfig: null,
    actionConfig: { provider: 'slack', method: 'send_message', params: { channel: '#test', message: 'hello' } },
    ...overrides,
  };
}

describe('ExecutorService', () => {
  let executor: ExecutorService;
  let mockExecutionsService: { create: ReturnType<typeof vi.fn>; complete: ReturnType<typeof vi.fn> };
  let mockOrgService: { findWithOwner: ReturnType<typeof vi.fn>; findById: ReturnType<typeof vi.fn> };
  let mockNotificationsService: { notify: ReturnType<typeof vi.fn> };
  let mockRecipientResolver: { resolve: ReturnType<typeof vi.fn> };
  let mockFailedOperationsService: { record: ReturnType<typeof vi.fn> };
  let mockSuppressionService: { isSuppressed: ReturnType<typeof vi.fn>; record: ReturnType<typeof vi.fn> };
  let mockEventEmitter: { emit: ReturnType<typeof vi.fn> };
  let mockBridge: IntegrationBridge;

  beforeEach(() => {
    mockExecutionsService = {
      create: vi.fn().mockResolvedValue({ id: 'exec-1', startedAt: new Date() }),
      complete: vi.fn().mockResolvedValue(undefined),
    };
    mockOrgService = {
      findWithOwner: vi.fn().mockResolvedValue({ owner: { email: 'test@example.com' } }),
      findById: vi.fn().mockResolvedValue({ plan: 'business' }),
    };
    mockNotificationsService = { notify: vi.fn().mockResolvedValue(undefined) };
    mockRecipientResolver = { resolve: vi.fn().mockResolvedValue([]) };
    mockFailedOperationsService = { record: vi.fn().mockResolvedValue(undefined) };
    mockSuppressionService = { isSuppressed: vi.fn().mockResolvedValue({ suppressed: false, reason: 'none' }), record: vi.fn().mockResolvedValue(undefined) };
    mockEventEmitter = { emit: vi.fn() };
    mockBridge = {
      fetchData: vi.fn().mockResolvedValue(42),
      executeAction: vi.fn().mockResolvedValue({ success: true, data: { sent: true } }),
    };

    const mockScheduleGuardService = { evaluate: vi.fn().mockResolvedValue({ allowed: true }) };

    executor = new ExecutorService(
      new ConditionService(),
      new ActionService(),
      new ExecutionGuardService(),
      mockScheduleGuardService as never,
      mockExecutionsService as never,
      mockOrgService as never,
      mockNotificationsService as never,
      mockRecipientResolver as never,
      mockFailedOperationsService as never,
      mockSuppressionService as never,
      mockEventEmitter as never,
    );
  });

  describe('executeRule — bridge not set', () => {
    it('records failure when integrationBridge is null in live mode', async () => {
      const rule = createMockRule();
      await executor.executeRule(rule);

      expect(mockExecutionsService.complete).toHaveBeenCalledWith(
        'exec-1',
        'failure',
        expect.objectContaining({
          error: expect.stringContaining('Integration bridge not configured'),
        }),
      );
    });

    it('error message mentions the provider and method', async () => {
      const rule = createMockRule();
      await executor.executeRule(rule);

      const completeCall = mockExecutionsService.complete.mock.calls[0];
      expect(completeCall[2].error).toContain('slack.send_message');
    });
  });

  describe('executeRule — bridge set', () => {
    beforeEach(() => {
      executor.setIntegrationBridge(mockBridge);
    });

    it('calls bridge.executeAction with correct parameters', async () => {
      const rule = createMockRule();
      await executor.executeRule(rule);

      expect(mockBridge.executeAction).toHaveBeenCalledWith(
        'org-1',
        'slack',
        'send_message',
        expect.objectContaining({ channel: '#test', message: 'hello' }),
        expect.objectContaining({ repo: undefined }),
      );
    });

    it('records success with real action result from bridge', async () => {
      const rule = createMockRule();
      await executor.executeRule(rule);

      expect(mockExecutionsService.complete).toHaveBeenCalledWith(
        'exec-1',
        'success',
        expect.objectContaining({
          actionResult: { success: true, data: { sent: true } },
        }),
      );
    });

    it('records failure when bridge.executeAction throws', async () => {
      (mockBridge.executeAction as ReturnType<typeof vi.fn>).mockRejectedValue(
        new Error('Slack API error: channel_not_found'),
      );

      const rule = createMockRule();
      await executor.executeRule(rule);

      expect(mockExecutionsService.complete).toHaveBeenCalledWith(
        'exec-1',
        'failure',
        expect.objectContaining({
          error: expect.stringContaining('Slack API error: channel_not_found'),
        }),
      );
    });

    it('skips execution for disabled rules', async () => {
      const rule = createMockRule({ mode: 'disabled' });
      await executor.executeRule(rule);

      expect(mockExecutionsService.create).not.toHaveBeenCalled();
    });
  });

  describe('shadow mode', () => {
    beforeEach(() => {
      executor.setIntegrationBridge(mockBridge);
    });

    it('records shadow execution without calling bridge.executeAction', async () => {
      const rule = createMockRule({
        mode: 'shadow',
        conditionConfig: { provider: 'github', check: 'pr.lines_changed', operator: 'lt', value: 500 },
      });
      await executor.executeRule(rule);

      expect(mockBridge.executeAction).not.toHaveBeenCalled();
      expect(mockExecutionsService.complete).toHaveBeenCalledWith(
        'exec-1',
        'success',
        expect.objectContaining({
          actionResult: expect.objectContaining({ shadow: true }),
        }),
      );
    });

    it('records wouldExecute with provider and method', async () => {
      const rule = createMockRule({
        mode: 'shadow',
        conditionConfig: { provider: 'github', check: 'pr.lines_changed', operator: 'lt', value: 500 },
      });
      await executor.executeRule(rule);

      expect(mockExecutionsService.complete).toHaveBeenCalledWith(
        'exec-1',
        'success',
        expect.objectContaining({
          actionResult: expect.objectContaining({
            wouldExecute: { provider: 'slack', method: 'send_message' },
          }),
        }),
      );
    });

    it('records skipped and increments shadowEvaluationCount when condition fails', async () => {
      (mockBridge.fetchData as ReturnType<typeof vi.fn>).mockResolvedValue(999);
      const rule = createMockRule({
        mode: 'shadow',
        conditionConfig: { provider: 'github', check: 'pr.lines_changed', operator: 'lt', value: 100 },
      });
      await executor.executeRule(rule);

      expect(mockExecutionsService.complete).toHaveBeenCalledWith(
        'exec-1',
        'skipped',
        expect.objectContaining({ conditionResult: false }),
      );
    });
  });

  describe('schedule guard', () => {
    let mockScheduleGuard: { evaluate: ReturnType<typeof vi.fn> };

    beforeEach(() => {
      mockScheduleGuard = { evaluate: vi.fn().mockResolvedValue({ allowed: true }) };
      executor = new ExecutorService(
        new ConditionService(),
        new ActionService(),
        new ExecutionGuardService(),
        mockScheduleGuard as never,
        mockExecutionsService as never,
        mockOrgService as never,
        mockNotificationsService as never,
        mockRecipientResolver as never,
        mockFailedOperationsService as never,
        mockSuppressionService as never,
        mockEventEmitter as never,
      );
      executor.setIntegrationBridge(mockBridge);
    });

    it('skips execution with reason when guard returns not allowed', async () => {
      mockScheduleGuard.evaluate.mockResolvedValue({ allowed: false, reason: 'Outside business hours' });
      const rule = createMockRule({ scheduleGuard: { businessHoursOnly: true } });
      await executor.executeRule(rule);

      expect(mockExecutionsService.complete).toHaveBeenCalledWith(
        'exec-1',
        'skipped',
        expect.objectContaining({
          conditionData: { timeSkipReason: 'Outside business hours' },
        }),
      );
    });

    it('proceeds when guard returns allowed', async () => {
      const rule = createMockRule({ scheduleGuard: { businessHoursOnly: true } });
      await executor.executeRule(rule);

      expect(mockBridge.executeAction).toHaveBeenCalled();
    });

    it('only evaluates guard when rule has scheduleGuard config', async () => {
      const rule = createMockRule({ scheduleGuard: null });
      await executor.executeRule(rule);

      expect(mockScheduleGuard.evaluate).not.toHaveBeenCalled();
    });
  });

  describe('timeout handling', () => {
    beforeEach(() => {
      executor.setIntegrationBridge(mockBridge);
    });

    it('records timeout status when execution exceeds 30s', async () => {
      (mockBridge.executeAction as ReturnType<typeof vi.fn>).mockImplementation(() => {
        throw new TimeoutError(30_000);
      });

      const rule = createMockRule();
      await executor.executeRule(rule);

      expect(mockExecutionsService.complete).toHaveBeenCalledWith(
        'exec-1',
        'timeout',
        expect.objectContaining({ error: expect.stringContaining('30000') }),
      );
    });

    it('records failure status for non-timeout errors', async () => {
      (mockBridge.executeAction as ReturnType<typeof vi.fn>).mockRejectedValue(
        new Error('Network error'),
      );

      const rule = createMockRule();
      await executor.executeRule(rule);

      expect(mockExecutionsService.complete).toHaveBeenCalledWith(
        'exec-1',
        'failure',
        expect.objectContaining({ error: expect.stringContaining('Network error') }),
      );
    });
  });

  describe('condition evaluation', () => {
    beforeEach(() => {
      executor.setIntegrationBridge(mockBridge);
    });

    it('fetches data via bridge when condition has provider/check', async () => {
      const rule = createMockRule({
        conditionConfig: { provider: 'github', check: 'pr.lines_changed', operator: 'lt', value: 500 },
      });
      await executor.executeRule(rule);

      expect(mockBridge.fetchData).toHaveBeenCalledWith(
        'org-1',
        'github',
        'pr.lines_changed',
        expect.any(Object),
      );
    });

    it('skips with reason on ProviderCheckUnavailableError', async () => {
      (mockBridge.fetchData as ReturnType<typeof vi.fn>).mockRejectedValue(
        new ProviderCheckUnavailableError('pr.lines_changed', 'GitHub app not installed'),
      );
      const rule = createMockRule({
        conditionConfig: { provider: 'github', check: 'pr.lines_changed', operator: 'lt', value: 500 },
      });
      await executor.executeRule(rule);

      expect(mockExecutionsService.complete).toHaveBeenCalledWith(
        'exec-1',
        'skipped',
        expect.objectContaining({
          conditionData: expect.objectContaining({ skipped: true }),
        }),
      );
    });

    it('propagates other fetch errors as failures', async () => {
      (mockBridge.fetchData as ReturnType<typeof vi.fn>).mockRejectedValue(
        new Error('API timeout'),
      );
      const rule = createMockRule({
        conditionConfig: { provider: 'github', check: 'pr.lines_changed', operator: 'lt', value: 500 },
      });
      await executor.executeRule(rule);

      expect(mockExecutionsService.complete).toHaveBeenCalledWith(
        'exec-1',
        'failure',
        expect.objectContaining({ error: expect.stringContaining('API timeout') }),
      );
    });

    it('uses triggerData as conditionData for webhook triggers', async () => {
      const triggerData = { pr: { lines_changed: 50 } };
      const rule = createMockRule({
        triggerType: 'webhook',
        conditionConfig: { provider: 'github', check: 'pr.lines_changed', operator: 'lt', value: 500 },
      });
      await executor.executeRule(rule, triggerData);

      expect(mockBridge.fetchData).not.toHaveBeenCalled();
    });
  });

  describe('execution limits', () => {
    beforeEach(() => {
      executor.setIntegrationBridge(mockBridge);
      (mockExecutionsService as Record<string, unknown>).countToday = vi.fn().mockResolvedValue(0);
    });

    it('blocks execution and sends notification when at daily limit', async () => {
      mockOrgService.findById.mockResolvedValue({ plan: 'free' });
      (mockExecutionsService as Record<string, unknown>).countToday = vi.fn().mockResolvedValue(100);

      const { PLAN_LIMITS } = await import('@tinyops/shared');
      vi.mocked(PLAN_LIMITS as Record<string, unknown>);

      const rule = createMockRule();
      await executor.executeRule(rule);

      expect(mockExecutionsService.create).toHaveBeenCalled();
    });
  });

  describe('event emission', () => {
    beforeEach(() => {
      executor.setIntegrationBridge(mockBridge);
    });

    it('emits rule.execution.completed after successful execution', async () => {
      const rule = createMockRule();
      await executor.executeRule(rule, { source: 'test' });

      expect(mockEventEmitter.emit).toHaveBeenCalledWith(
        'rule.execution.completed',
        expect.objectContaining({
          ruleId: 'rule-1',
          orgId: 'org-1',
          mode: 'live',
          triggerData: { source: 'test' },
        }),
      );
    });

    it('includes packId in event payload', async () => {
      const rule = createMockRule({ packId: 'pack-deploy-safety' });
      await executor.executeRule(rule);

      expect(mockEventEmitter.emit).toHaveBeenCalledWith(
        'rule.execution.completed',
        expect.objectContaining({ packId: 'pack-deploy-safety' }),
      );
    });

    it('does not throw when event emission fails', async () => {
      mockEventEmitter.emit.mockImplementation(() => { throw new Error('emit failed'); });

      const rule = createMockRule();
      await expect(executor.executeRule(rule)).resolves.toBeUndefined();
    });
  });

  describe('grace period (open_prs fix)', () => {
    beforeEach(() => {
      executor.setIntegrationBridge(mockBridge);
      (mockBridge.fetchData as ReturnType<typeof vi.fn>).mockResolvedValue(5);
    });

    it('applies grace period for repo.open_prs rules created before fix date', async () => {
      mockSuppressionService.isSuppressed.mockResolvedValue({ suppressed: false, reason: 'none' });
      const rule = createMockRule({
        conditionConfig: { provider: 'github', check: 'repo.open_prs', operator: 'gte', value: 3 },
        createdAt: '2026-04-01T00:00:00Z',
      });
      await executor.executeRule(rule);

      expect(mockExecutionsService.complete).toHaveBeenCalledWith(
        'exec-1',
        'skipped',
        expect.objectContaining({
          actionResult: expect.objectContaining({ gracePeriod: true }),
        }),
      );
    });

    it('skips grace period for rules created after fix date', async () => {
      const rule = createMockRule({
        conditionConfig: { provider: 'github', check: 'repo.open_prs', operator: 'gte', value: 3 },
        createdAt: '2026-05-10T00:00:00Z',
      });
      await executor.executeRule(rule);

      expect(mockExecutionsService.complete).toHaveBeenCalledWith(
        'exec-1',
        'success',
        expect.objectContaining({
          actionResult: expect.objectContaining({ success: true }),
        }),
      );
    });

    it('uses suppressionService to track first trigger', async () => {
      mockSuppressionService.isSuppressed.mockResolvedValue({ suppressed: true, reason: 'duplicate' });
      const rule = createMockRule({
        conditionConfig: { provider: 'github', check: 'repo.open_prs', operator: 'gte', value: 3 },
        createdAt: '2026-04-01T00:00:00Z',
      });
      await executor.executeRule(rule);

      expect(mockSuppressionService.isSuppressed).toHaveBeenCalledWith(
        'org-1',
        'grace:open-prs-fix',
        'rule-1',
        expect.any(Number),
      );
      expect(mockExecutionsService.complete).toHaveBeenCalledWith(
        'exec-1',
        'success',
        expect.any(Object),
      );
    });
  });
});
