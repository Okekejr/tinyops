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
});
