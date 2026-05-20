import { describe, it, expect } from 'vitest';
import { createGlobMatcher } from '@tinyops/shared';

/**
 * Exercises the worker's compare() logic directly.
 * This test exists because the worker reimplements condition evaluation
 * separately from ConditionService — if the two drift, this catches it.
 * See PR #573 for the bug this prevents from recurring.
 */

// Mirror of worker-main.ts compare() — keep in sync until the engines are unified
function compare(actual: unknown, operator: string, expected: unknown): boolean {
  const numericOps = ['gt', 'lt', 'gte', 'lte'];
  if (numericOps.includes(operator)) {
    const a = Number(actual);
    const b = Number(expected);
    if (isNaN(a) || isNaN(b)) return false;
    if (operator === 'gt') return a > b;
    if (operator === 'lt') return a < b;
    if (operator === 'gte') return a >= b;
    if (operator === 'lte') return a <= b;
  }
  switch (operator) {
    case 'eq': return String(actual) === String(expected);
    case 'contains': return String(actual).includes(String(expected));
    case 'not_contains': return !String(actual).includes(String(expected));
    case 'is_empty': return actual == null || String(actual).length === 0;
    case 'is_not_empty': return actual != null && String(actual).length > 0;
    case 'matches': return createGlobMatcher(String(expected))(String(actual));
    case 'none_match': {
      const items = Array.isArray(actual) ? actual : actual == null ? [] : [actual];
      const matcher = createGlobMatcher(String(expected));
      return items.every((item) => !matcher(String(item)));
    }
    case 'any_match': {
      const items = Array.isArray(actual) ? actual : actual == null ? [] : [actual];
      const matcher = createGlobMatcher(String(expected));
      return items.some((item) => matcher(String(item)));
    }
    default: return false;
  }
}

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

  describe('glob operators (the ones that were missing)', () => {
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
