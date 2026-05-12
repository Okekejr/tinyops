import { describe, it, expect } from 'vitest';
import { parseConditionConfig, parseActionConfig, parseActionResult } from './config-parsers';

describe('parseConditionConfig', () => {
  const validCondition = {
    provider: 'github',
    check: 'repo.open_prs',
    operator: 'gt',
    value: 5,
    repo: 'org/repo',
  };

  it('returns success with valid data', () => {
    const result = parseConditionConfig(validCondition);
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.provider).toBe('github');
      expect(result.data.check).toBe('repo.open_prs');
      expect(result.data.operator).toBe('gt');
      expect(result.data.value).toBe(5);
      expect(result.data.repo).toBe('org/repo');
    }
  });

  it('returns failure with null input', () => {
    const result = parseConditionConfig(null);
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.failure.field).toBe('conditionConfig');
      expect(result.failure.zodErrors[0].message).toBe('Value is null or undefined');
    }
  });

  it('returns failure with undefined input', () => {
    const result = parseConditionConfig(undefined);
    expect(result.success).toBe(false);
  });

  it('returns failure with missing required provider field', () => {
    const result = parseConditionConfig({ check: 'repo.open_prs', operator: 'gt' });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.failure.field).toBe('conditionConfig');
    }
  });

  it('returns failure with empty provider string', () => {
    const result = parseConditionConfig({ provider: '', check: 'test', operator: 'gt' });
    expect(result.success).toBe(false);
  });

  it('returns failure with missing operator (required)', () => {
    const result = parseConditionConfig({ provider: 'github', check: 'repo.open_prs' });
    expect(result.success).toBe(false);
  });

  it('returns failure with non-object input', () => {
    expect(parseConditionConfig('string').success).toBe(false);
    expect(parseConditionConfig(42).success).toBe(false);
    expect(parseConditionConfig([1, 2]).success).toBe(false);
  });

  it('returns failure with invalid operator value', () => {
    const result = parseConditionConfig({ provider: 'github', check: 'test', operator: 'foobar' });
    expect(result.success).toBe(false);
  });

  it('accepts all valid operator values', () => {
    const operators = ['gt', 'lt', 'eq', 'gte', 'lte', 'contains', 'not_contains', 'matches', 'none_match', 'any_match', 'is_empty', 'is_not_empty'];
    for (const op of operators) {
      const result = parseConditionConfig({ provider: 'github', check: 'test', operator: op });
      expect(result.success).toBe(true);
    }
  });

  it('succeeds with optional fields missing', () => {
    const result = parseConditionConfig({ provider: 'github', check: 'test', operator: 'eq' });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.repo).toBeUndefined();
      expect(result.data.channel).toBeUndefined();
      expect(result.data.value).toBeUndefined();
    }
  });

  it('includes context in failure when provided', () => {
    const result = parseConditionConfig(null, { ruleId: 'rule-1', orgId: 'org-1', ruleName: 'My Rule' });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.failure.ruleId).toBe('rule-1');
      expect(result.failure.orgId).toBe('org-1');
      expect(result.failure.ruleName).toBe('My Rule');
    }
  });
});

describe('parseActionConfig', () => {
  const validAction = {
    provider: 'slack',
    method: 'send_message',
    params: { channel: '#alerts', message: 'hello' },
    repo: 'org/repo',
  };

  it('returns success with valid data', () => {
    const result = parseActionConfig(validAction);
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.provider).toBe('slack');
      expect(result.data.method).toBe('send_message');
      expect(result.data.params).toEqual({ channel: '#alerts', message: 'hello' });
      expect(result.data.repo).toBe('org/repo');
    }
  });

  it('returns failure with null input', () => {
    const result = parseActionConfig(null);
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.failure.field).toBe('actionConfig');
      expect(result.failure.zodErrors[0].message).toBe('Value is null or undefined');
    }
  });

  it('returns failure with missing method field', () => {
    const result = parseActionConfig({ provider: 'slack' });
    expect(result.success).toBe(false);
  });

  it('defaults params to empty object when missing', () => {
    const result = parseActionConfig({ provider: 'slack', method: 'send_message' });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.params).toEqual({});
    }
  });

  it('handles explicit null params by defaulting to empty object', () => {
    const result = parseActionConfig({ provider: 'slack', method: 'send_message', params: null });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.params).toEqual({});
    }
  });

  it('includes context in failure when provided', () => {
    const result = parseActionConfig(null, { ruleId: 'rule-2', orgId: 'org-2' });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.failure.ruleId).toBe('rule-2');
      expect(result.failure.orgId).toBe('org-2');
    }
  });
});

describe('parseActionResult', () => {
  it('returns parsed object with summary field', () => {
    const result = parseActionResult({ summary: 'Sent notification', status: 'ok' });
    expect(result).not.toBeNull();
    expect(result!.summary).toBe('Sent notification');
    expect(result!.status).toBe('ok');
  });

  it('returns null for null input', () => {
    expect(parseActionResult(null)).toBeNull();
  });

  it('returns null for undefined input', () => {
    expect(parseActionResult(undefined)).toBeNull();
  });

  it('returns null for non-object input', () => {
    expect(parseActionResult('string')).toBeNull();
    expect(parseActionResult(42)).toBeNull();
  });

  it('passes through extra fields', () => {
    const result = parseActionResult({ summary: 'test', extra: 'data', count: 5 });
    expect(result).not.toBeNull();
    expect((result as Record<string, unknown>).extra).toBe('data');
    expect((result as Record<string, unknown>).count).toBe(5);
  });

  it('returns object with undefined summary/status when not provided', () => {
    const result = parseActionResult({ other: 'field' });
    expect(result).not.toBeNull();
    expect(result!.summary).toBeUndefined();
    expect(result!.status).toBeUndefined();
  });
});
