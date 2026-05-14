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
      const { resolved, unresolvedVars } = service.resolveTemplates(params, context);
      expect(resolved.message).toBe('Billing is $47.2');
      expect(unresolvedVars).toEqual([]);
    });

    it('resolves {{org.owner.email}}', () => {
      const params = { to: '{{org.owner.email}}' };
      const { resolved } = service.resolveTemplates(params, context);
      expect(resolved.to).toBe('admin@test.com');
    });

    it('resolves {{rule.name}}', () => {
      const params = { subject: 'Alert from {{rule.name}}' };
      const { resolved } = service.resolveTemplates(params, context);
      expect(resolved.subject).toBe('Alert from cost-guard');
    });

    it('resolves {{now}}', () => {
      const params = { body: 'Generated at {{now}}' };
      const { resolved } = service.resolveTemplates(params, context);
      expect(resolved.body).toBe('Generated at 2026-04-25T12:00:00Z');
    });

    it('resolves {{trigger.data.*}}', () => {
      const params = { body: 'Repo: {{trigger.data.repo}}' };
      const { resolved } = service.resolveTemplates(params, context);
      expect(resolved.body).toBe('Repo: my-repo');
    });

    it('replaces unresolved variables with [unavailable]', () => {
      const params = { msg: 'Value is {{unknown.path}}' };
      const { resolved, unresolvedVars } = service.resolveTemplates(params, context);
      expect(resolved.msg).toBe('Value is [unavailable]');
      expect(unresolvedVars).toEqual(['unknown.path']);
    });

    it('resolves nested objects', () => {
      const params = { nested: { inner: '{{rule.name}}' } };
      const { resolved } = service.resolveTemplates(params, context);
      expect((resolved.nested as Record<string, unknown>).inner).toBe('cost-guard');
    });

    it('preserves non-string values', () => {
      const params = { count: 42, flag: true };
      const { resolved } = service.resolveTemplates(params, context);
      expect(resolved.count).toBe(42);
      expect(resolved.flag).toBe(true);
    });

    it('resolves multiple templates in one string', () => {
      const params = { msg: '{{rule.name}} sent to {{org.owner.email}}' };
      const { resolved } = service.resolveTemplates(params, context);
      expect(resolved.msg).toBe('cost-guard sent to admin@test.com');
    });

    it('tracks multiple unresolved vars independently', () => {
      const params = { msg: '{{missing.one}} and {{missing.two}}' };
      const { resolved, unresolvedVars } = service.resolveTemplates(params, context);
      expect(resolved.msg).toBe('[unavailable] and [unavailable]');
      expect(unresolvedVars).toEqual(['missing.one', 'missing.two']);
    });

    it('concurrent calls do not share state', () => {
      const params1 = { msg: '{{unknown.a}}' };
      const params2 = { msg: '{{rule.name}}' };
      const { unresolvedVars: vars1 } = service.resolveTemplates(params1, context);
      const { unresolvedVars: vars2 } = service.resolveTemplates(params2, context);
      expect(vars1).toEqual(['unknown.a']);
      expect(vars2).toEqual([]);
    });
  });

});
