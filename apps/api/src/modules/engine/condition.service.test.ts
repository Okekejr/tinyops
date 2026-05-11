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

describe('glob pattern security (ReDoS resistance)', () => {
  it('malicious pattern *****a completes in < 50ms', () => {
    const start = Date.now();
    const result = service.evaluate(cond('matches', '*****a'), { value: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbb' });
    const elapsed = Date.now() - start;
    expect(elapsed).toBeLessThan(50);
    expect(result.passed).toBe(false);
  });

  it('long non-matching input with complex pattern completes fast', () => {
    const start = Date.now();
    const longInput = 'a'.repeat(1000);
    const result = service.evaluate(cond('matches', '*b*c*d*e*f'), { value: longInput });
    const elapsed = Date.now() - start;
    expect(elapsed).toBeLessThan(50);
    expect(result.passed).toBe(false);
  });

  it('max-length pattern (200 chars) completes fast', () => {
    const pattern = '*' + 'a'.repeat(198) + '*';
    const start = Date.now();
    service.evaluate(cond('matches', pattern), { value: 'test' });
    const elapsed = Date.now() - start;
    expect(elapsed).toBeLessThan(50);
  });
});

describe('picomatch glob semantics with matchBase', () => {
  it('pattern without slash matches against basename (backward compat)', () => {
    expect(service.evaluate(cond('matches', '*.test.*'), { value: 'src/app.test.ts' }).passed).toBe(true);
  });

  it('pattern without slash matches flat filenames', () => {
    expect(service.evaluate(cond('matches', '*.test.*'), { value: 'app.test.ts' }).passed).toBe(true);
  });

  it('pattern with slash: ** matches full path across directories', () => {
    expect(service.evaluate(cond('matches', 'src/**/*.ts'), { value: 'src/deep/file.ts' }).passed).toBe(true);
  });

  it('pattern with slash: * does not cross / (security hardening)', () => {
    expect(service.evaluate(cond('matches', 'src/*.ts'), { value: 'src/deep/file.ts' }).passed).toBe(false);
  });

  it('pattern with slash: * matches within single directory level', () => {
    expect(service.evaluate(cond('matches', 'src/*.ts'), { value: 'src/file.ts' }).passed).toBe(true);
  });

  it('pattern with slash: ** matches deeply nested paths', () => {
    expect(service.evaluate(cond('matches', 'src/**/*.ts'), { value: 'src/deep/nested/file.ts' }).passed).toBe(true);
  });

  it('? matches single character', () => {
    expect(service.evaluate(cond('matches', 'file?.ts'), { value: 'file1.ts' }).passed).toBe(true);
    expect(service.evaluate(cond('matches', 'file?.ts'), { value: 'file12.ts' }).passed).toBe(false);
  });

  it('matches dotfiles', () => {
    expect(service.evaluate(cond('matches', '.*'), { value: '.env' }).passed).toBe(true);
  });

  it('consecutive wildcards are normalized', () => {
    expect(service.evaluate(cond('matches', '*****a'), { value: 'ba' }).passed).toBe(true);
    expect(service.evaluate(cond('matches', '*****a'), { value: 'b' }).passed).toBe(false);
  });

  it('bracket expressions work', () => {
    expect(service.evaluate(cond('matches', '[abc].ts'), { value: 'a.ts' }).passed).toBe(true);
    expect(service.evaluate(cond('matches', '[abc].ts'), { value: 'd.ts' }).passed).toBe(false);
  });

  it('empty pattern returns false', () => {
    expect(service.evaluate(cond('matches', ''), { value: 'anything' }).passed).toBe(false);
  });
});

describe('array operators with picomatch (backward compat)', () => {
  it('none_match: *.test.* still catches test files in subdirectories', () => {
    const data = { value: ['src/app.ts', 'src/app.test.ts'] };
    expect(service.evaluate(cond('none_match', '*.test.*'), data).passed).toBe(false);
  });

  it('none_match: passes when no files match', () => {
    const data = { value: ['src/app.ts', 'src/index.ts'] };
    expect(service.evaluate(cond('none_match', '*.test.*'), data).passed).toBe(true);
  });

  it('any_match: finds test files via basename matching', () => {
    const data = { value: ['docs/readme.md', 'src/deep/file.test.ts'] };
    expect(service.evaluate(cond('any_match', '*.test.*'), data).passed).toBe(true);
  });

  it('any_match: ** pattern works for nested paths', () => {
    const data = { value: ['docs/readme.md', 'src/deep/file.test.ts'] };
    expect(service.evaluate(cond('any_match', '**/*.test.*'), data).passed).toBe(true);
  });

  it('performance: 100 files evaluated without recompiling pattern', () => {
    const files = Array.from({ length: 100 }, (_, i) => `src/file${i}.ts`);
    const start = Date.now();
    service.evaluate(cond('none_match', '*.test.*'), { value: files });
    const elapsed = Date.now() - start;
    expect(elapsed).toBeLessThan(100);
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
