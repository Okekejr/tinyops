import { describe, it, expect } from 'vitest';
import { ruleSchema } from './rule-schema';

describe('ruleSchema', () => {
  describe('valid rules', () => {
    it('accepts a schedule trigger rule', () => {
      const result = ruleSchema.safeParse({
        name: 'vercel-cost-guard',
        description: 'Alert when Vercel bill exceeds threshold',
        trigger: { type: 'schedule', cron: '0 9 * * *' },
        condition: {
          provider: 'vercel',
          check: 'billing.mtd',
          operator: 'gt',
          value: 50,
        },
        action: {
          provider: 'slack',
          method: 'send_message',
          params: { channel: '#alerts', message: 'Cost alert' },
        },
      });
      expect(result.success).toBe(true);
    });

    it('accepts a webhook trigger rule', () => {
      const result = ruleSchema.safeParse({
        name: 'pr-without-tests',
        trigger: { type: 'webhook', event: 'github.pull_request.opened' },
        condition: {
          provider: 'github',
          check: 'pr.files',
          operator: 'none_match',
          value: '*.test.*',
        },
        action: {
          provider: 'github',
          method: 'pr_comment',
          params: { body: 'Please add tests.' },
        },
      });
      expect(result.success).toBe(true);
    });

    it('accepts a poll trigger rule', () => {
      const result = ruleSchema.safeParse({
        name: 'supabase-row-limit',
        trigger: { type: 'poll', interval: '1h' },
        condition: {
          provider: 'supabase',
          check: 'table.users.count',
          operator: 'gt',
          value: 10000,
        },
        action: {
          provider: 'email',
          method: 'send',
          params: { to: 'admin@test.com', subject: 'Alert', body: 'Too many rows' },
        },
      });
      expect(result.success).toBe(true);
    });

    it('accepts a rule without condition', () => {
      const result = ruleSchema.safeParse({
        name: 'deploy-notify',
        trigger: { type: 'webhook', event: 'github.push' },
        action: {
          provider: 'slack',
          method: 'send_message',
          params: { channel: '#deploys', message: 'New push' },
        },
      });
      expect(result.success).toBe(true);
    });

    it('accepts condition without value for is_empty operator', () => {
      const result = ruleSchema.safeParse({
        name: 'check-empty',
        trigger: { type: 'schedule', cron: '0 9 * * *' },
        condition: {
          provider: 'github',
          check: 'pr.description',
          operator: 'is_empty',
        },
        action: {
          provider: 'slack',
          method: 'send_message',
          params: { channel: '#alerts', message: 'Empty description' },
        },
      });
      expect(result.success).toBe(true);
    });
  });

  describe('invalid rules', () => {
    it('rejects rule without name', () => {
      const result = ruleSchema.safeParse({
        trigger: { type: 'schedule', cron: '0 9 * * *' },
        action: { provider: 'slack', method: 'send', params: {} },
      });
      expect(result.success).toBe(false);
    });

    it('rejects rule with empty name', () => {
      const result = ruleSchema.safeParse({
        name: '',
        trigger: { type: 'schedule', cron: '0 9 * * *' },
        action: { provider: 'slack', method: 'send', params: {} },
      });
      expect(result.success).toBe(false);
    });

    it('rejects schedule trigger without cron', () => {
      const result = ruleSchema.safeParse({
        name: 'bad-rule',
        trigger: { type: 'schedule' },
        action: { provider: 'slack', method: 'send', params: {} },
      });
      expect(result.success).toBe(false);
    });

    it('rejects webhook trigger without event', () => {
      const result = ruleSchema.safeParse({
        name: 'bad-rule',
        trigger: { type: 'webhook' },
        action: { provider: 'slack', method: 'send', params: {} },
      });
      expect(result.success).toBe(false);
    });

    it('rejects poll trigger with invalid interval format', () => {
      const result = ruleSchema.safeParse({
        name: 'bad-rule',
        trigger: { type: 'poll', interval: 'invalid' },
        action: { provider: 'slack', method: 'send', params: {} },
      });
      expect(result.success).toBe(false);
    });

    it('rejects poll trigger with 0m interval', () => {
      const result = ruleSchema.safeParse({
        name: 'bad-rule',
        trigger: { type: 'poll', interval: '0m' },
        action: { provider: 'slack', method: 'send', params: {} },
      });
      expect(result.success).toBe(false);
    });

    it('rejects unknown operator', () => {
      const result = ruleSchema.safeParse({
        name: 'bad-rule',
        trigger: { type: 'schedule', cron: '0 9 * * *' },
        condition: {
          provider: 'vercel',
          check: 'billing.mtd',
          operator: 'between',
          value: 50,
        },
        action: { provider: 'slack', method: 'send', params: {} },
      });
      expect(result.success).toBe(false);
    });

    it('rejects rule without action', () => {
      const result = ruleSchema.safeParse({
        name: 'no-action',
        trigger: { type: 'schedule', cron: '0 9 * * *' },
      });
      expect(result.success).toBe(false);
    });

    it('rejects rule with name exceeding 255 chars', () => {
      const result = ruleSchema.safeParse({
        name: 'a'.repeat(256),
        trigger: { type: 'schedule', cron: '0 9 * * *' },
        action: { provider: 'slack', method: 'send', params: {} },
      });
      expect(result.success).toBe(false);
    });
  });

  describe('generic webhook trigger', () => {
    const baseAction = {
      provider: 'slack',
      method: 'send_message',
      params: { channel: '#alerts', message: 'Webhook fired' },
    };

    it('accepts webhook trigger with source: generic', () => {
      const result = ruleSchema.safeParse({
        name: 'stripe-alert',
        trigger: { type: 'webhook', event: 'stripe.payment', source: 'generic' },
        action: baseAction,
      });
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.trigger.source).toBe('generic');
      }
    });

    it('accepts webhook trigger with source: github (explicit)', () => {
      const result = ruleSchema.safeParse({
        name: 'pr-check',
        trigger: { type: 'webhook', event: 'github.push', source: 'github' },
        action: baseAction,
      });
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.trigger.source).toBe('github');
      }
    });

    it('defaults source to github when omitted (backward compat)', () => {
      const result = ruleSchema.safeParse({
        name: 'legacy-rule',
        trigger: { type: 'webhook', event: 'github.pull_request.opened' },
        action: baseAction,
      });
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.trigger.source).toBe('github');
      }
    });

    it('rejects webhook trigger with invalid source value', () => {
      const result = ruleSchema.safeParse({
        name: 'bad-source',
        trigger: { type: 'webhook', event: 'test', source: 'custom' },
        action: baseAction,
      });
      expect(result.success).toBe(false);
    });
  });

  describe('schedule_guard field', () => {
    const baseRule = {
      name: 'guarded-rule',
      trigger: { type: 'schedule' as const, cron: '0 9 * * *' },
      action: { provider: 'slack', method: 'send_message', params: { channel: '#alerts' } },
    };

    it('accepts rule with valid schedule_guard', () => {
      const result = ruleSchema.safeParse({
        ...baseRule,
        schedule_guard: {
          during_business_hours: true,
          exclude_freeze_windows: true,
          days_of_week: [1, 2, 3, 4, 5],
        },
      });
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.schedule_guard).toBeDefined();
        expect(result.data.schedule_guard?.during_business_hours).toBe(true);
        expect(result.data.schedule_guard?.days_of_week).toEqual([1, 2, 3, 4, 5]);
      }
    });

    it('accepts rule without schedule_guard (optional)', () => {
      const result = ruleSchema.safeParse(baseRule);
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.schedule_guard).toBeUndefined();
      }
    });

    it('accepts partial schedule_guard (only business hours)', () => {
      const result = ruleSchema.safeParse({
        ...baseRule,
        schedule_guard: { during_business_hours: true },
      });
      expect(result.success).toBe(true);
    });

    it('accepts empty schedule_guard object', () => {
      const result = ruleSchema.safeParse({
        ...baseRule,
        schedule_guard: {},
      });
      expect(result.success).toBe(true);
    });

    it('rejects days_of_week with invalid day number (8)', () => {
      const result = ruleSchema.safeParse({
        ...baseRule,
        schedule_guard: { days_of_week: [1, 8] },
      });
      expect(result.success).toBe(false);
    });

    it('rejects days_of_week with negative number', () => {
      const result = ruleSchema.safeParse({
        ...baseRule,
        schedule_guard: { days_of_week: [-1] },
      });
      expect(result.success).toBe(false);
    });

    it('rejects days_of_week with non-integer', () => {
      const result = ruleSchema.safeParse({
        ...baseRule,
        schedule_guard: { days_of_week: [1.5] },
      });
      expect(result.success).toBe(false);
    });

    it('preserves schedule_guard through parse (not stripped)', () => {
      const result = ruleSchema.safeParse({
        ...baseRule,
        schedule_guard: {
          during_business_hours: true,
          exclude_freeze_windows: false,
          days_of_week: [0, 6],
        },
      });
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.schedule_guard?.during_business_hours).toBe(true);
        expect(result.data.schedule_guard?.exclude_freeze_windows).toBe(false);
        expect(result.data.schedule_guard?.days_of_week).toEqual([0, 6]);
      }
    });
  });

  describe('repo field', () => {
    it('accepts condition with optional repo field', () => {
      const result = ruleSchema.safeParse({
        name: 'github-rule',
        trigger: { type: 'webhook', event: 'github.push' },
        condition: {
          provider: 'github',
          check: 'repo.open_issues',
          operator: 'gt',
          value: 10,
          repo: 'user/my-repo',
        },
        action: {
          provider: 'slack',
          method: 'send_message',
          params: { channel: '#alerts', message: 'Issues high' },
        },
      });
      expect(result.success).toBe(true);
    });

    it('accepts action with optional repo field', () => {
      const result = ruleSchema.safeParse({
        name: 'github-action-rule',
        trigger: { type: 'schedule', cron: '0 9 * * *' },
        action: {
          provider: 'github',
          method: 'create_issue',
          params: { title: 'Daily check' },
          repo: 'org/project',
        },
      });
      expect(result.success).toBe(true);
    });

    it('accepts condition and action without repo (backward compat)', () => {
      const result = ruleSchema.safeParse({
        name: 'no-repo-rule',
        trigger: { type: 'schedule', cron: '0 9 * * *' },
        condition: {
          provider: 'vercel',
          check: 'billing.mtd',
          operator: 'gt',
          value: 50,
        },
        action: {
          provider: 'slack',
          method: 'send_message',
          params: { channel: '#alerts', message: 'Cost alert' },
        },
      });
      expect(result.success).toBe(true);
    });

    it('rejects empty repo string', () => {
      const result = ruleSchema.safeParse({
        name: 'bad-repo',
        trigger: { type: 'schedule', cron: '0 9 * * *' },
        action: {
          provider: 'github',
          method: 'create_issue',
          params: { title: 'Test' },
          repo: '',
        },
      });
      expect(result.success).toBe(false);
    });
  });

  describe('condition schema glob validation', () => {
    const baseRule = {
      name: 'test-rule',
      trigger: { type: 'webhook' as const, event: 'github.pull_request.opened' },
      action: { provider: 'slack', method: 'send_message', params: {} },
    };

    it('rejects matches operator with value > 200 chars', () => {
      const result = ruleSchema.safeParse({
        ...baseRule,
        condition: { provider: 'github', check: 'pr.files', operator: 'matches', value: '*'.repeat(201) },
      });
      expect(result.success).toBe(false);
    });

    it('accepts matches operator with value <= 200 chars', () => {
      const result = ruleSchema.safeParse({
        ...baseRule,
        condition: { provider: 'github', check: 'pr.files', operator: 'matches', value: '*.test.*' },
      });
      expect(result.success).toBe(true);
    });

    it('rejects matches operator with undefined value', () => {
      const result = ruleSchema.safeParse({
        ...baseRule,
        condition: { provider: 'github', check: 'pr.files', operator: 'matches' },
      });
      expect(result.success).toBe(false);
    });

    it('does not apply length limit to non-glob operators', () => {
      const result = ruleSchema.safeParse({
        ...baseRule,
        condition: { provider: 'github', check: 'pr.files', operator: 'contains', value: '*'.repeat(300) },
      });
      expect(result.success).toBe(true);
    });

    it('allows non-glob operators without a value', () => {
      const result = ruleSchema.safeParse({
        ...baseRule,
        condition: { provider: 'github', check: 'pr.labels', operator: 'is_empty' },
      });
      expect(result.success).toBe(true);
    });
  });
});
