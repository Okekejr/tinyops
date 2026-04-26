import { describe, it, expect } from 'vitest';
import { ConditionService, getNestedValue } from './condition.service';
import type { ConditionConfig } from '@tinyops/shared';

const service = new ConditionService();

function cond(operator: ConditionConfig['operator'], value?: unknown): ConditionConfig {
  return { provider: 'test', check: 'value', operator, value: value as string | number | boolean };
}

describe('ConditionService', () => {
  describe('numeric operators', () => {
    it('gt: 100 > 50', () => {
      expect(service.evaluate(cond('gt', 50), { value: 100 }).passed).toBe(true);
    });
    it('gt: 50 > 50 is false', () => {
      expect(service.evaluate(cond('gt', 50), { value: 50 }).passed).toBe(false);
    });
    it('lt: 30 < 50', () => {
      expect(service.evaluate(cond('lt', 50), { value: 30 }).passed).toBe(true);
    });
    it('gte: 50 >= 50', () => {
      expect(service.evaluate(cond('gte', 50), { value: 50 }).passed).toBe(true);
    });
    it('lte: 50 <= 50', () => {
      expect(service.evaluate(cond('lte', 50), { value: 50 }).passed).toBe(true);
    });
    it('handles string-to-number coercion', () => {
      expect(service.evaluate(cond('gt', 50), { value: '100' }).passed).toBe(true);
    });
  });

  describe('equality', () => {
    it('eq: same string', () => {
      expect(service.evaluate(cond('eq', 'active'), { value: 'active' }).passed).toBe(true);
    });
    it('eq: number to string coercion', () => {
      expect(service.evaluate(cond('eq', 42), { value: '42' }).passed).toBe(true);
    });
    it('eq: different values', () => {
      expect(service.evaluate(cond('eq', 'active'), { value: 'inactive' }).passed).toBe(false);
    });
  });

  describe('string operators', () => {
    it('contains: substring match', () => {
      expect(service.evaluate(cond('contains', 'test'), { value: 'unit-test-file' }).passed).toBe(true);
    });
    it('not_contains: no match', () => {
      expect(service.evaluate(cond('not_contains', 'wip'), { value: 'feature-branch' }).passed).toBe(true);
    });
    it('matches: glob pattern', () => {
      expect(service.evaluate(cond('matches', '*.test.*'), { value: 'app.test.ts' }).passed).toBe(true);
    });
    it('matches: no match', () => {
      expect(service.evaluate(cond('matches', '*.test.*'), { value: 'app.ts' }).passed).toBe(false);
    });
  });

  describe('array operators', () => {
    it('none_match: no items match pattern', () => {
      const data = { value: ['src/app.ts', 'src/index.ts'] };
      expect(service.evaluate(cond('none_match', '*.test.*'), data).passed).toBe(true);
    });
    it('none_match: some items match', () => {
      const data = { value: ['src/app.ts', 'src/app.test.ts'] };
      expect(service.evaluate(cond('none_match', '*.test.*'), data).passed).toBe(false);
    });
    it('any_match: at least one matches', () => {
      const data = { value: ['bug', 'urgent', 'docs'] };
      expect(service.evaluate(cond('any_match', 'urgent'), data).passed).toBe(true);
    });
    it('any_match: none match', () => {
      const data = { value: ['bug', 'docs'] };
      expect(service.evaluate(cond('any_match', 'urgent'), data).passed).toBe(false);
    });
    it('handles non-array with none_match', () => {
      expect(service.evaluate(cond('none_match', 'test'), { value: null }).passed).toBe(true);
    });
  });

  describe('empty operators', () => {
    it('is_empty: null', () => {
      expect(service.evaluate(cond('is_empty'), { value: null }).passed).toBe(true);
    });
    it('is_empty: empty string', () => {
      expect(service.evaluate(cond('is_empty'), { value: '' }).passed).toBe(true);
    });
    it('is_empty: empty array', () => {
      expect(service.evaluate(cond('is_empty'), { value: [] }).passed).toBe(true);
    });
    it('is_not_empty: non-empty string', () => {
      expect(service.evaluate(cond('is_not_empty'), { value: 'hello' }).passed).toBe(true);
    });
    it('is_not_empty: null', () => {
      expect(service.evaluate(cond('is_not_empty'), { value: null }).passed).toBe(false);
    });
  });

  describe('actualValue in result', () => {
    it('returns the resolved value', () => {
      const result = service.evaluate(cond('gt', 50), { value: 75 });
      expect(result.actualValue).toBe(75);
    });
  });
});

describe('getNestedValue', () => {
  it('resolves dot-path', () => {
    expect(getNestedValue({ billing: { mtd: 47.2 } }, 'billing.mtd')).toBe(47.2);
  });
  it('returns undefined for missing path', () => {
    expect(getNestedValue({ a: 1 }, 'b.c')).toBeUndefined();
  });
  it('handles null data', () => {
    expect(getNestedValue(null, 'a')).toBeUndefined();
  });
});
