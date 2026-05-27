import { describe, it, expect } from 'vitest';
import { RuleValidatorService } from './rule-validator.service';
import { AppException } from '../../common/app-exception';
import type { RuleInput } from '@tinyops/shared';

const validator = new RuleValidatorService();

function makeRule(overrides: Partial<RuleInput> = {}): RuleInput {
  return {
    name: 'test',
    trigger: { type: 'schedule', cron: '0 9 * * *' },
    action: { provider: 'slack', method: 'send_message', params: {} },
    ...overrides,
  };
}

describe('RuleValidatorService', () => {
  describe('trigger-condition compatibility', () => {
    it('allows pr.files check with schedule trigger', () => {
      const rule = makeRule({
        condition: { provider: 'github', check: 'pr.files', operator: 'none_match', value: '*.test.*', repo: 'user/repo' },
      });
      expect(() => validator.validate(rule, 'free')).not.toThrow();
    });

    it('allows pr.labels check with poll trigger', () => {
      const rule = makeRule({
        trigger: { type: 'poll', interval: '1h' },
        condition: { provider: 'github', check: 'pr.labels', operator: 'any_match', value: 'urgent', repo: 'user/repo' },
      });
      expect(() => validator.validate(rule, 'free')).not.toThrow();
    });

    it('allows pr.review_status check with poll trigger', () => {
      const rule = makeRule({
        trigger: { type: 'poll', interval: '15m' },
        condition: { provider: 'github', check: 'pr.review_status', operator: 'eq', value: 'pending', repo: 'user/repo' },
      });
      expect(() => validator.validate(rule, 'free')).not.toThrow();
    });

    it('allows pr.files check with webhook trigger', () => {
      const rule = makeRule({
        trigger: { type: 'webhook', event: 'github.pull_request.opened' },
        condition: { provider: 'github', check: 'pr.files', operator: 'none_match', value: '*.test.*', repo: 'user/repo' },
      });
      expect(() => validator.validate(rule, 'free')).not.toThrow();
    });

    it('allows repo.open_issues check with any trigger', () => {
      const rule = makeRule({
        condition: { provider: 'github', check: 'repo.open_issues', operator: 'gt', value: 100, repo: 'user/repo' },
      });
      expect(() => validator.validate(rule, 'free')).not.toThrow();
    });
  });

  describe('poll interval enforcement', () => {
    it('rejects poll interval below plan minimum (free: 15m)', () => {
      const rule = makeRule({ trigger: { type: 'poll', interval: '5m' } });
      expect(() => validator.validate(rule, 'free')).toThrow(AppException);
    });

    it('accepts poll interval at plan minimum (free: 15m)', () => {
      const rule = makeRule({ trigger: { type: 'poll', interval: '15m' } });
      expect(() => validator.validate(rule, 'free')).not.toThrow();
    });

    it('accepts 5m poll for pro plan', () => {
      const rule = makeRule({ trigger: { type: 'poll', interval: '5m' } });
      expect(() => validator.validate(rule, 'pro')).not.toThrow();
    });

    it('accepts 1m poll for team plan', () => {
      const rule = makeRule({ trigger: { type: 'poll', interval: '1m' } });
      expect(() => validator.validate(rule, 'team')).not.toThrow();
    });
  });

  describe('GitHub repo requirement', () => {
    it('rejects GitHub condition without repo', () => {
      const rule = makeRule({
        condition: { provider: 'github', check: 'repo.open_issues', operator: 'gt', value: 10 },
      });
      expect(() => validator.validate(rule, 'free')).toThrow(AppException);
    });

    it('rejects GitHub action without repo', () => {
      const rule = makeRule({
        action: { provider: 'github', method: 'create_issue', params: { title: 'Test' } },
      });
      expect(() => validator.validate(rule, 'free')).toThrow(AppException);
    });

    it('accepts GitHub condition with repo', () => {
      const rule = makeRule({
        condition: { provider: 'github', check: 'repo.open_issues', operator: 'gt', value: 10, repo: 'user/repo' },
      });
      expect(() => validator.validate(rule, 'free')).not.toThrow();
    });

    it('accepts GitHub action with repo', () => {
      const rule = makeRule({
        action: { provider: 'github', method: 'create_issue', params: { title: 'Test' }, repo: 'user/repo' },
      });
      expect(() => validator.validate(rule, 'free')).not.toThrow();
    });

    it('does not require repo for non-GitHub providers', () => {
      const rule = makeRule({
        condition: { provider: 'vercel', check: 'billing.mtd', operator: 'gt', value: 50 },
      });
      expect(() => validator.validate(rule, 'free')).not.toThrow();
    });

    it('skips repo requirement for webhook-triggered GitHub rules', () => {
      const rule = makeRule({
        trigger: { type: 'webhook', event: 'github.pull_request.opened' },
        condition: { provider: 'github', check: 'pr.files', operator: 'none_match', value: '*.test.*', repo: 'user/repo' },
        action: { provider: 'github', method: 'pr_comment', params: { body: 'Add tests' } },
      });
      expect(() => validator.validate(rule, 'free')).not.toThrow();
    });
  });

  describe('glob pattern validation', () => {
    it('rejects patterns over 200 characters', () => {
      const rule = makeRule({
        trigger: { type: 'webhook', event: 'github.pull_request.opened' },
        condition: { provider: 'github', check: 'pr.files', operator: 'matches', value: '*'.repeat(201), repo: 'user/repo' },
      });
      expect(() => validator.validate(rule, 'free')).toThrow('200 characters');
    });

    it('accepts patterns at exactly 200 characters', () => {
      const rule = makeRule({
        trigger: { type: 'webhook', event: 'github.pull_request.opened' },
        condition: { provider: 'github', check: 'pr.files', operator: 'matches', value: '*'.repeat(200), repo: 'user/repo' },
      });
      expect(() => validator.validate(rule, 'free')).not.toThrow();
    });

    it('rejects undefined value for glob operators', () => {
      const rule = makeRule({
        trigger: { type: 'webhook', event: 'github.pull_request.opened' },
        condition: { provider: 'github', check: 'pr.files', operator: 'matches', value: undefined as unknown as string, repo: 'user/repo' },
      });
      expect(() => validator.validate(rule, 'free')).toThrow('pattern value is required');
    });

    it('rejects empty string value for glob operators', () => {
      const rule = makeRule({
        trigger: { type: 'webhook', event: 'github.pull_request.opened' },
        condition: { provider: 'github', check: 'pr.files', operator: 'matches', value: '', repo: 'user/repo' },
      });
      expect(() => validator.validate(rule, 'free')).toThrow('pattern value is required');
    });

    it('rejects unmatched brackets (strictBrackets)', () => {
      const rule = makeRule({
        trigger: { type: 'webhook', event: 'github.pull_request.opened' },
        condition: { provider: 'github', check: 'pr.files', operator: 'matches', value: '[invalid', repo: 'user/repo' },
      });
      expect(() => validator.validate(rule, 'free')).toThrow('Invalid glob pattern');
    });

    it('skips validation for non-glob operators', () => {
      const rule = makeRule({
        condition: { provider: 'github', check: 'repo.open_issues', operator: 'contains', value: '*'.repeat(300), repo: 'user/repo' },
      });
      expect(() => validator.validate(rule, 'free')).not.toThrow();
    });

    it('accepts valid patterns with brackets', () => {
      const rule = makeRule({
        trigger: { type: 'webhook', event: 'github.pull_request.opened' },
        condition: { provider: 'github', check: 'pr.files', operator: 'matches', value: '[abc]*.ts', repo: 'user/repo' },
      });
      expect(() => validator.validate(rule, 'free')).not.toThrow();
    });
  });
});
