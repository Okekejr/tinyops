import { describe, it, expect, vi, beforeEach } from 'vitest';
import { HttpStatus } from '@nestjs/common';

vi.mock('lru-cache', () => ({ LRUCache: vi.fn().mockImplementation(() => ({ get: vi.fn(), set: vi.fn(), has: vi.fn() })) }));
vi.mock('ua-parser-js', () => ({ default: vi.fn().mockReturnValue({ getBrowser: () => ({}), getOS: () => ({}) }) }));
vi.mock('@tinyops/db', () => ({ getDb: vi.fn(), rules: {}, sessions: {}, orgMembers: {} }));

import { RulesController } from './rules.controller';
import { AppException } from '../../common/app-exception';

const mockRule = {
  id: 'rule-1',
  orgId: 'org-1',
  name: 'test-rule',
  mode: 'shadow',
  createdBy: 'user-1',
  enabled: true,
};

const mockRulesService = {
  create: vi.fn().mockResolvedValue({ ...mockRule, warnings: [] }),
  findByOrg: vi.fn().mockResolvedValue({ data: [], total: 0, page: 1, pageSize: 20, totalPages: 0 }),
  findByIdAndOrg: vi.fn().mockResolvedValue(mockRule),
  update: vi.fn().mockResolvedValue(mockRule),
  toggle: vi.fn().mockResolvedValue(mockRule),
  setMode: vi.fn().mockResolvedValue(mockRule),
  getHealthCounts: vi.fn().mockResolvedValue({ failing: 0, disabled: 0, total: 0 }),
  retrySchedulerRegistration: vi.fn().mockResolvedValue(mockRule),
};

const mockOrganizationsService = {
  findById: vi.fn().mockResolvedValue({ plan: 'pro' }),
  findWithOwner: vi.fn().mockResolvedValue({ plan: 'pro', owner: { email: 'admin@test.com' } }),
};

const mockExecutionsService = {
  findByOrgId: vi.fn().mockResolvedValue({ data: [], total: 0 }),
  getShadowStats: vi.fn(),
};

const mockIntegrationsService = { fetchData: vi.fn(), executeAction: vi.fn() };
const mockConditionService = { evaluate: vi.fn() };
const mockActionService = { resolveTemplates: vi.fn() };
const mockDeliveriesService = { findByRuleId: vi.fn(), getLastReceivedAt: vi.fn() };
const mockWebhookService = { receiveWebhook: vi.fn() };
const mockRateLimiter = { getMode: vi.fn() };

function makeReq(role: string, userId = 'user-1') {
  return { user: { orgId: 'org-1', userId, orgRole: role } } as never;
}

describe('RulesController — Authorization', () => {
  let controller: RulesController;

  beforeEach(() => {
    vi.clearAllMocks();
    mockRulesService.findByIdAndOrg.mockResolvedValue(mockRule);
    controller = new RulesController(
      mockRulesService as never,
      mockOrganizationsService as never,
      mockIntegrationsService as never,
      mockConditionService as never,
      mockActionService as never,
      mockExecutionsService as never,
      mockDeliveriesService as never,
      mockWebhookService as never,
      mockRateLimiter as never,
    );
  });

  describe('create', () => {
    it('passes callerRole to service for members', async () => {
      await controller.create(makeReq('member'), { yaml: 'name: test\ntrigger:\n  type: schedule\n  cron: "0 9 * * *"\naction:\n  provider: slack\n  method: send\n  params:\n    channel: general\n    message: hi' });
      expect(mockRulesService.create).toHaveBeenCalledWith(
        'org-1',
        expect.any(String),
        'pro',
        'user-1',
        'member',
      );
    });

    it('passes callerRole to service for admins', async () => {
      await controller.create(makeReq('admin'), { yaml: 'name: test\ntrigger:\n  type: schedule\n  cron: "0 9 * * *"\naction:\n  provider: slack\n  method: send\n  params:\n    channel: general\n    message: hi' });
      expect(mockRulesService.create).toHaveBeenCalledWith(
        'org-1',
        expect.any(String),
        'pro',
        'user-1',
        'admin',
      );
    });
  });

  describe('update — ownership/state guards', () => {
    it('allows admin to edit any rule', async () => {
      await controller.update(makeReq('admin'), 'rule-1', { yaml: 'name: updated' });
      expect(mockRulesService.update).toHaveBeenCalled();
    });

    it('allows member to edit their own shadow rule', async () => {
      mockRulesService.findByIdAndOrg.mockResolvedValue({ ...mockRule, mode: 'shadow', createdBy: 'user-1' });
      await controller.update(makeReq('member', 'user-1'), 'rule-1', { yaml: 'name: updated' });
      expect(mockRulesService.update).toHaveBeenCalled();
    });

    it('blocks member from editing another users rule', async () => {
      mockRulesService.findByIdAndOrg.mockResolvedValue({ ...mockRule, mode: 'shadow', createdBy: 'other-user' });
      await expect(
        controller.update(makeReq('member', 'user-1'), 'rule-1', { yaml: 'name: updated' }),
      ).rejects.toThrow(AppException);
      expect(mockRulesService.update).not.toHaveBeenCalled();
    });

    it('blocks member from editing their own live rule', async () => {
      mockRulesService.findByIdAndOrg.mockResolvedValue({ ...mockRule, mode: 'live', createdBy: 'user-1' });
      await expect(
        controller.update(makeReq('member', 'user-1'), 'rule-1', { yaml: 'name: updated' }),
      ).rejects.toThrow(AppException);
      expect(mockRulesService.update).not.toHaveBeenCalled();
    });

    it('returns 404 when rule not found for member', async () => {
      mockRulesService.findByIdAndOrg.mockResolvedValue(null);
      try {
        await controller.update(makeReq('member'), 'nonexistent', { yaml: 'name: x' });
        expect.fail('should have thrown');
      } catch (e) {
        expect((e as AppException).code).toBe('NOT_FOUND');
      }
    });
  });

  describe('setState — admin-only for live', () => {
    it('allows admin to set any mode', async () => {
      await controller.setState(makeReq('admin'), 'rule-1', { mode: 'live' });
      expect(mockRulesService.setMode).toHaveBeenCalledWith('rule-1', 'org-1', 'live');
    });

    it('blocks member from setting live', async () => {
      await expect(
        controller.setState(makeReq('member'), 'rule-1', { mode: 'live' }),
      ).rejects.toThrow(AppException);
      expect(mockRulesService.setMode).not.toHaveBeenCalled();
    });

    it('allows member to set own shadow rule to disabled', async () => {
      mockRulesService.findByIdAndOrg.mockResolvedValue({ ...mockRule, mode: 'shadow', createdBy: 'user-1' });
      await controller.setState(makeReq('member', 'user-1'), 'rule-1', { mode: 'disabled' });
      expect(mockRulesService.setMode).toHaveBeenCalledWith('rule-1', 'org-1', 'disabled');
    });

    it('blocks member from changing state of others rule', async () => {
      mockRulesService.findByIdAndOrg.mockResolvedValue({ ...mockRule, mode: 'shadow', createdBy: 'other-user' });
      await expect(
        controller.setState(makeReq('member', 'user-1'), 'rule-1', { mode: 'disabled' }),
      ).rejects.toThrow(AppException);
    });

    it('blocks member from changing state of live rule', async () => {
      mockRulesService.findByIdAndOrg.mockResolvedValue({ ...mockRule, mode: 'live', createdBy: 'user-1' });
      await expect(
        controller.setState(makeReq('member', 'user-1'), 'rule-1', { mode: 'disabled' }),
      ).rejects.toThrow(AppException);
    });

    it('rejects invalid mode values', async () => {
      await expect(
        controller.setState(makeReq('admin'), 'rule-1', { mode: 'invalid' }),
      ).rejects.toThrow(AppException);
    });
  });

  describe('toggle — blocks disabled-to-live escalation', () => {
    it('allows admin to toggle any rule', async () => {
      await controller.toggle(makeReq('admin'), 'rule-1');
      expect(mockRulesService.toggle).toHaveBeenCalled();
    });

    it('allows member to toggle own shadow rule (shadow -> disabled)', async () => {
      mockRulesService.findByIdAndOrg.mockResolvedValue({ ...mockRule, mode: 'shadow', createdBy: 'user-1' });
      await controller.toggle(makeReq('member', 'user-1'), 'rule-1');
      expect(mockRulesService.toggle).toHaveBeenCalled();
    });

    it('blocks member from toggling own disabled rule (would go to live)', async () => {
      mockRulesService.findByIdAndOrg.mockResolvedValue({ ...mockRule, mode: 'disabled', createdBy: 'user-1' });
      await expect(
        controller.toggle(makeReq('member', 'user-1'), 'rule-1'),
      ).rejects.toThrow(AppException);
      expect(mockRulesService.toggle).not.toHaveBeenCalled();
    });

    it('blocks member from toggling own live rule', async () => {
      mockRulesService.findByIdAndOrg.mockResolvedValue({ ...mockRule, mode: 'live', createdBy: 'user-1' });
      await expect(
        controller.toggle(makeReq('member', 'user-1'), 'rule-1'),
      ).rejects.toThrow(AppException);
      expect(mockRulesService.toggle).not.toHaveBeenCalled();
    });

    it('blocks member from toggling others rule', async () => {
      mockRulesService.findByIdAndOrg.mockResolvedValue({ ...mockRule, mode: 'shadow', createdBy: 'other-user' });
      await expect(
        controller.toggle(makeReq('member', 'user-1'), 'rule-1'),
      ).rejects.toThrow(AppException);
    });
  });

  describe('list — pagination clamping', () => {
    it('clamps pageSize to max 100', async () => {
      await controller.list(makeReq('member'), '1', '999');
      expect(mockRulesService.findByOrg).toHaveBeenCalledWith('org-1', 1, 100);
    });

    it('defaults page to 1 and pageSize to 20', async () => {
      await controller.list(makeReq('member'), undefined, undefined);
      expect(mockRulesService.findByOrg).toHaveBeenCalledWith('org-1', 1, 20);
    });

    it('accepts valid pagination params', async () => {
      await controller.list(makeReq('member'), '2', '50');
      expect(mockRulesService.findByOrg).toHaveBeenCalledWith('org-1', 2, 50);
    });

    it('coerces negative page to 1', async () => {
      await controller.list(makeReq('member'), '-1', '20');
      expect(mockRulesService.findByOrg).toHaveBeenCalledWith('org-1', 1, 20);
    });
  });

  describe('test endpoints — open to all roles', () => {
    it('allows member to test a rule', async () => {
      mockRulesService.findByIdAndOrg.mockResolvedValue({
        ...mockRule,
        conditionConfig: null,
        actionConfig: { provider: 'slack', method: 'send', params: { channel: 'test', message: 'hi' } },
      });
      mockIntegrationsService.executeAction.mockResolvedValue({ success: true, data: { channel: '#test' } });
      mockActionService.resolveTemplates.mockReturnValue({ resolved: { channel: 'test', message: 'hi' }, unresolvedVars: [] });
      mockOrganizationsService.findById.mockResolvedValue({ plan: 'pro', owner: { email: 'test@test.com' } });

      const result = await controller.test(makeReq('member'), 'rule-1');
      expect(result.success).toBe(true);
    });

    it('allows member to test webhook', async () => {
      mockRulesService.findByIdAndOrg.mockResolvedValue({ ...mockRule, webhookSecret: 'secret123' });
      mockWebhookService.receiveWebhook.mockResolvedValue({ ok: true });

      await controller.testWebhook(makeReq('member'), 'rule-1');
      expect(mockWebhookService.receiveWebhook).toHaveBeenCalled();
    });

    it('skips fetchData for webhook rules in test run and shows info steps', async () => {
      mockRulesService.findByIdAndOrg.mockResolvedValue({
        ...mockRule,
        mode: 'live',
        triggerType: 'webhook',
        conditionConfig: { provider: 'github', check: 'ref', operator: 'eq', value: 'refs/heads/main' },
        actionConfig: { provider: 'slack', method: 'send_message', params: { channel: '#dev-alerts', message: 'test' } },
      });
      mockActionService.resolveTemplates.mockReturnValue({ resolved: { channel: 'dev-alerts', message: 'test' }, unresolvedVars: [] });
      mockIntegrationsService.executeAction.mockResolvedValue({ success: true, data: { sent: true } });
      mockOrganizationsService.findWithOwner.mockResolvedValue({ plan: 'pro', owner: { email: 'admin@test.com' } });

      const result = await controller.test(makeReq('owner'), 'rule-1');

      expect(mockIntegrationsService.fetchData).not.toHaveBeenCalled();
      expect(result.steps).toEqual(expect.arrayContaining([
        expect.objectContaining({ type: 'condition_fetch', label: expect.stringContaining('webhook payload field: ref') }),
      ]));
      expect(mockIntegrationsService.executeAction).toHaveBeenCalledWith(
        'org-1', 'slack', 'send_message', expect.any(Object), expect.any(Object),
      );
    });

    it('calls fetchData for non-webhook rules in test run', async () => {
      mockRulesService.findByIdAndOrg.mockResolvedValue({
        ...mockRule,
        mode: 'live',
        triggerType: 'schedule',
        conditionConfig: { provider: 'vercel', check: 'billing.mtd', operator: 'gt', value: 50 },
        actionConfig: { provider: 'slack', method: 'send_message', params: { channel: 'alerts', message: 'hi' } },
      });
      mockIntegrationsService.fetchData.mockResolvedValue(42);
      mockConditionService.evaluate.mockReturnValue({ passed: false, actualValue: 42 });
      mockOrganizationsService.findWithOwner.mockResolvedValue({ plan: 'pro', owner: { email: 'admin@test.com' } });

      const result = await controller.test(makeReq('owner'), 'rule-1');

      expect(mockIntegrationsService.fetchData).toHaveBeenCalledWith('org-1', 'vercel', 'billing.mtd', { repo: undefined });
      expect(result.steps).toEqual(expect.arrayContaining([
        expect.objectContaining({ type: 'condition_fetch', label: expect.stringContaining('Fetching vercel.billing.mtd') }),
      ]));
    });
  });
});
