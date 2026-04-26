import { describe, it, expect } from 'vitest';
import { RuleParserService } from './rule-parser.service';
import { BadRequestException } from '@nestjs/common';

const parser = new RuleParserService();

describe('RuleParserService', () => {
  describe('parseOne', () => {
    it('parses valid YAML rule', () => {
      const yaml = `
name: test-rule
trigger:
  type: schedule
  cron: "0 9 * * *"
action:
  provider: slack
  method: send_message
  params:
    channel: "#alerts"
    message: "Hello"
`;
      const result = parser.parseOne(yaml);
      expect(result.name).toBe('test-rule');
      expect(result.trigger.type).toBe('schedule');
      expect(result.action.provider).toBe('slack');
    });

    it('parses rule with condition', () => {
      const yaml = `
name: cost-guard
trigger:
  type: schedule
  cron: "0 9 * * *"
condition:
  provider: vercel
  check: billing.mtd
  operator: gt
  value: 50
action:
  provider: slack
  method: send_message
  params:
    channel: "#alerts"
    message: "Cost alert"
`;
      const result = parser.parseOne(yaml);
      expect(result.condition).toBeDefined();
      expect(result.condition?.operator).toBe('gt');
    });

    it('throws on invalid YAML syntax', () => {
      expect(() => parser.parseOne('{ invalid: yaml: : }')).toThrow(BadRequestException);
    });

    it('throws on missing required fields', () => {
      const yaml = `
name: bad-rule
`;
      expect(() => parser.parseOne(yaml)).toThrow(BadRequestException);
    });

    it('throws on unknown operator', () => {
      const yaml = `
name: bad-op
trigger:
  type: schedule
  cron: "0 9 * * *"
condition:
  provider: vercel
  check: billing.mtd
  operator: between
  value: 50
action:
  provider: slack
  method: send
  params: {}
`;
      expect(() => parser.parseOne(yaml)).toThrow(BadRequestException);
    });
  });

  describe('parse (multi-rule)', () => {
    it('parses array of rules', () => {
      const yaml = `
- name: rule-one
  trigger:
    type: schedule
    cron: "0 9 * * *"
  action:
    provider: slack
    method: send_message
    params:
      channel: "#a"
      message: "1"
- name: rule-two
  trigger:
    type: webhook
    event: github.push
  action:
    provider: slack
    method: send_message
    params:
      channel: "#b"
      message: "2"
`;
      const result = parser.parse(yaml);
      expect(result.rules).toHaveLength(2);
      expect(result.rules[0].name).toBe('rule-one');
      expect(result.rules[1].name).toBe('rule-two');
    });

    it('rejects multiple rules via parseOne', () => {
      const yaml = `
- name: rule-one
  trigger:
    type: schedule
    cron: "0 9 * * *"
  action:
    provider: slack
    method: send
    params: {}
- name: rule-two
  trigger:
    type: schedule
    cron: "0 10 * * *"
  action:
    provider: slack
    method: send
    params: {}
`;
      expect(() => parser.parseOne(yaml)).toThrow(BadRequestException);
    });
  });
});
