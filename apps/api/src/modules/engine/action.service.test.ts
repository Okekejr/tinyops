import { describe, it, expect } from 'vitest';
import { ActionService, type TemplateContext } from './action.service';

const service = new ActionService();

describe('ActionService', () => {
  describe('resolveTemplates', () => {
    const context: TemplateContext = {
      condition: { result: 47.2 },
      trigger: { data: { repo: 'my-repo' } },
      org: { owner: { email: 'admin@test.com' } },
      rule: { name: 'cost-guard' },
      now: '2026-04-25T12:00:00Z',
    };

    it('resolves {{condition.result}}', () => {
      const params = { message: 'Billing is ${{condition.result}}' };
      const resolved = service.resolveTemplates(params, context);
      expect(resolved.message).toBe('Billing is $47.2');
    });

    it('resolves {{org.owner.email}}', () => {
      const params = { to: '{{org.owner.email}}' };
      const resolved = service.resolveTemplates(params, context);
      expect(resolved.to).toBe('admin@test.com');
    });

    it('resolves {{rule.name}}', () => {
      const params = { subject: 'Alert from {{rule.name}}' };
      const resolved = service.resolveTemplates(params, context);
      expect(resolved.subject).toBe('Alert from cost-guard');
    });

    it('resolves {{now}}', () => {
      const params = { body: 'Generated at {{now}}' };
      const resolved = service.resolveTemplates(params, context);
      expect(resolved.body).toBe('Generated at 2026-04-25T12:00:00Z');
    });

    it('resolves {{trigger.data.*}}', () => {
      const params = { body: 'Repo: {{trigger.data.repo}}' };
      const resolved = service.resolveTemplates(params, context);
      expect(resolved.body).toBe('Repo: my-repo');
    });

    it('preserves unresolved variables', () => {
      const params = { msg: 'Value is {{unknown.path}}' };
      const resolved = service.resolveTemplates(params, context);
      expect(resolved.msg).toBe('Value is {{unknown.path}}');
    });

    it('resolves nested objects', () => {
      const params = { nested: { inner: '{{rule.name}}' } };
      const resolved = service.resolveTemplates(params, context);
      expect((resolved.nested as Record<string, unknown>).inner).toBe('cost-guard');
    });

    it('preserves non-string values', () => {
      const params = { count: 42, flag: true };
      const resolved = service.resolveTemplates(params, context);
      expect(resolved.count).toBe(42);
      expect(resolved.flag).toBe(true);
    });

    it('resolves multiple templates in one string', () => {
      const params = { msg: '{{rule.name}} sent to {{org.owner.email}}' };
      const resolved = service.resolveTemplates(params, context);
      expect(resolved.msg).toBe('cost-guard sent to admin@test.com');
    });
  });

  describe('executeAction', () => {
    it('throws when no action handler is configured', async () => {
      await expect(
        service.executeAction('slack', 'send_message', { channel: '#test' }),
      ).rejects.toThrow('No action handler configured for slack.send_message');
    });

    it('delegates to provided fetch action callback', async () => {
      const mockFetch = async () => ({ success: true as const, data: { sent: true } });
      const result = await service.executeAction('slack', 'send_message', { channel: '#test' }, mockFetch);
      expect(result.success).toBe(true);
    });
  });
});
