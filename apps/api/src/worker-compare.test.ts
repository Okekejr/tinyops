import { describe, it, expect } from 'vitest';
import { compare, evaluateCondition, getNestedValue } from './worker-conditions';

describe('worker compare() — all 12 operators', () => {
  describe('numeric operators', () => {
    it('gt', () => {
      expect(compare(5, 'gt', 3)).toBe(true);
      expect(compare(3, 'gt', 5)).toBe(false);
      expect(compare('abc', 'gt', 3)).toBe(false);
    });
    it('lt', () => {
      expect(compare(2, 'lt', 5)).toBe(true);
      expect(compare(5, 'lt', 2)).toBe(false);
    });
    it('gte', () => {
      expect(compare(5, 'gte', 5)).toBe(true);
      expect(compare(4, 'gte', 5)).toBe(false);
    });
    it('lte', () => {
      expect(compare(5, 'lte', 5)).toBe(true);
      expect(compare(6, 'lte', 5)).toBe(false);
    });
  });

  describe('string operators', () => {
    it('eq', () => {
      expect(compare('hello', 'eq', 'hello')).toBe(true);
      expect(compare('hello', 'eq', 'world')).toBe(false);
      expect(compare(42, 'eq', '42')).toBe(true);
    });
    it('contains', () => {
      expect(compare('hello world', 'contains', 'world')).toBe(true);
      expect(compare('hello', 'contains', 'xyz')).toBe(false);
    });
    it('not_contains', () => {
      expect(compare('hello world', 'not_contains', 'xyz')).toBe(true);
      expect(compare('hello world', 'not_contains', 'world')).toBe(false);
    });
  });

  describe('empty operators', () => {
    it('is_empty: null', () => expect(compare(null, 'is_empty', '')).toBe(true));
    it('is_empty: undefined', () => expect(compare(undefined, 'is_empty', '')).toBe(true));
    it('is_empty: empty string', () => expect(compare('', 'is_empty', '')).toBe(true));
    it('is_empty: non-empty', () => expect(compare('x', 'is_empty', '')).toBe(false));
    it('is_not_empty: string', () => expect(compare('x', 'is_not_empty', '')).toBe(true));
    it('is_not_empty: null', () => expect(compare(null, 'is_not_empty', '')).toBe(false));
  });

  describe('glob operators', () => {
    it('matches: single value against pattern', () => {
      expect(compare('src/auth/login.ts', 'matches', '*.ts')).toBe(true);
      expect(compare('README.md', 'matches', '*.ts')).toBe(false);
    });

    it('matches: pattern with path', () => {
      expect(compare('src/auth/login.ts', 'matches', 'src/**/*.ts')).toBe(true);
      expect(compare('lib/util.ts', 'matches', 'src/**/*.ts')).toBe(false);
    });

    it('none_match: array with no matches → true', () => {
      const files = ['src/index.ts', 'src/app.ts', 'package.json'];
      expect(compare(files, 'none_match', '*.test.*')).toBe(true);
    });

    it('none_match: array with a match → false', () => {
      const files = ['src/index.ts', 'src/app.test.ts', 'package.json'];
      expect(compare(files, 'none_match', '*.test.*')).toBe(false);
    });

    it('none_match: null data → true (vacuous truth)', () => {
      expect(compare(null, 'none_match', '*.test.*')).toBe(true);
    });

    it('none_match: undefined data → true (vacuous truth)', () => {
      expect(compare(undefined, 'none_match', '*.test.*')).toBe(true);
    });

    it('none_match: single non-array value', () => {
      expect(compare('src/app.ts', 'none_match', '*.test.*')).toBe(true);
      expect(compare('src/app.test.ts', 'none_match', '*.test.*')).toBe(false);
    });

    it('any_match: array with a match → true', () => {
      const files = ['src/index.ts', 'src/auth/login.ts'];
      expect(compare(files, 'any_match', 'src/auth/**')).toBe(true);
    });

    it('any_match: array with no match → false', () => {
      const files = ['src/index.ts', 'lib/util.ts'];
      expect(compare(files, 'any_match', 'src/auth/**')).toBe(false);
    });

    it('any_match: null data → false (empty array, nothing matches)', () => {
      expect(compare(null, 'any_match', '*.ts')).toBe(false);
    });

    it('any_match: single non-array value', () => {
      expect(compare('src/auth/login.ts', 'any_match', 'src/auth/**')).toBe(true);
      expect(compare('lib/util.ts', 'any_match', 'src/auth/**')).toBe(false);
    });
  });

  describe('edge cases', () => {
    it('unknown operator returns false', () => {
      expect(compare('anything', 'unknown_op', 'value')).toBe(false);
    });

    it('empty glob pattern returns false', () => {
      expect(compare('file.ts', 'matches', '')).toBe(false);
    });

    it('glob pattern > 200 chars returns false', () => {
      const longPattern = '*'.repeat(201);
      expect(compare('file.ts', 'matches', longPattern)).toBe(false);
    });
  });
});

describe('evaluateCondition', () => {
  it('resolves nested path and evaluates', () => {
    const result = evaluateCondition(
      { check: 'pull_request.title', operator: 'contains', value: 'fix' },
      { pull_request: { title: 'fix: resolve bug' } },
    );
    expect(result.passed).toBe(true);
    expect(result.actualValue).toBe('fix: resolve bug');
  });

  it('returns typeMismatch for numeric operator on non-numeric data', () => {
    const result = evaluateCondition(
      { check: 'count', operator: 'gt', value: 5 },
      { count: 'not-a-number' },
    );
    expect(result.passed).toBe(false);
    expect(result.typeMismatch).toBeDefined();
    expect(result.typeMismatch!.message).toContain('not a number');
  });

  it('handles null data gracefully', () => {
    const result = evaluateCondition(
      { check: 'files', operator: 'none_match', value: '*.test.*' },
      null,
    );
    expect(result.passed).toBe(true);
  });

  it('unwraps enriched data with value property', () => {
    const result = evaluateCondition(
      { check: 'pr.lines_changed', operator: 'gt', value: 50 },
      { value: 53, pr: { title: 'feat: add auth', number: 5, url: 'https://github.com/org/repo/pull/5' } },
    );
    expect(result.passed).toBe(true);
    expect(result.actualValue).toBe(53);
  });

  it('unwraps enriched data for pr.age_hours', () => {
    const result = evaluateCondition(
      { check: 'pr.age_hours', operator: 'gt', value: 24 },
      { value: 48, pr: { title: 'old PR', number: 1, url: 'https://github.com/org/repo/pull/1' } },
    );
    expect(result.passed).toBe(true);
    expect(result.actualValue).toBe(48);
  });
});

describe('getNestedValue', () => {
  it('resolves dot-separated paths', () => {
    expect(getNestedValue({ a: { b: { c: 42 } } }, 'a.b.c')).toBe(42);
  });

  it('returns undefined for missing paths', () => {
    expect(getNestedValue({ a: 1 }, 'b.c')).toBeUndefined();
  });

  it('returns undefined for null input', () => {
    expect(getNestedValue(null, 'a')).toBeUndefined();
  });
});
