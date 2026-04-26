import { describe, it, expect } from 'vitest';
import { RuleValidatorService } from './rule-validator.service';
import { BadRequestException } from '@nestjs/common';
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
    it('rejects pr.files check with schedule trigger', () => {
      const rule = makeRule({
        condition: { provider: 'github', check: 'pr.files', operator: 'none_match', value: '*.test.*' },
      });
      expect(() => validator.validate(rule, 'free')).toThrow(BadRequestException);
    });

    it('rejects pr.labels check with poll trigger', () => {
      const rule = makeRule({
        trigger: { type: 'poll', interval: '1h' },
        condition: { provider: 'github', check: 'pr.labels', operator: 'any_match', value: 'urgent' },
      });
      expect(() => validator.validate(rule, 'free')).toThrow(BadRequestException);
    });

    it('allows pr.files check with webhook trigger', () => {
      const rule = makeRule({
        trigger: { type: 'webhook', event: 'github.pull_request.opened' },
        condition: { provider: 'github', check: 'pr.files', operator: 'none_match', value: '*.test.*' },
      });
      expect(() => validator.validate(rule, 'free')).not.toThrow();
    });

    it('allows repo.open_issues check with any trigger', () => {
      const rule = makeRule({
        condition: { provider: 'github', check: 'repo.open_issues', operator: 'gt', value: 100 },
      });
      expect(() => validator.validate(rule, 'free')).not.toThrow();
    });
  });

  describe('poll interval enforcement', () => {
    it('rejects poll interval below plan minimum (free: 15m)', () => {
      const rule = makeRule({ trigger: { type: 'poll', interval: '5m' } });
      expect(() => validator.validate(rule, 'free')).toThrow(BadRequestException);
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
});
