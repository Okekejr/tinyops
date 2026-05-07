import { describe, it, expect, vi, beforeEach } from 'vitest';
import { ExecutorService, type StoredRule } from './executor.service';
import { ConditionService } from './condition.service';
import { ActionService } from './action.service';
import { ExecutionGuardService } from './execution-guard.service';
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
});
