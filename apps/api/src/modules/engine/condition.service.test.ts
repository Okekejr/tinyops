import { describe, it, expect } from 'vitest';
import { ConditionService, getNestedValue } from './condition.service';
import type { ConditionConfig, PolicyConditionGroup } from '@tinyops/shared';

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

  describe('NaN guard (typeMismatch)', () => {
    it('non-numeric string vs number returns false with typeMismatch', () => {
      const result = service.evaluate(cond('gt', 5), { value: 'hello' });
      expect(result.passed).toBe(false);
      expect(result.typeMismatch).toBeDefined();
      expect(result.typeMismatch!.message).toContain('not a number');
    });

    it('valid numeric comparison has no typeMismatch', () => {
      const result = service.evaluate(cond('gt', 10), { value: 42 });
      expect(result.passed).toBe(true);
      expect(result.typeMismatch).toBeUndefined();
    });

    it('string numbers coerce correctly (no mismatch)', () => {
      const result = service.evaluate(cond('gt', '10'), { value: '42' });
      expect(result.passed).toBe(true);
      expect(result.typeMismatch).toBeUndefined();
    });

    it('NaN actual value returns typeMismatch', () => {
      const result = service.evaluate(cond('lte', 100), { value: NaN });
      expect(result.passed).toBe(false);
      expect(result.typeMismatch).toBeDefined();
    });

    it('NaN expected value returns typeMismatch', () => {
      const result = service.evaluate(cond('gte', 'abc'), { value: 50 });
      expect(result.passed).toBe(false);
      expect(result.typeMismatch).toBeDefined();
      expect(result.typeMismatch!.operator).toBe('gte');
    });

    it('typeMismatch only for numeric operators (not eq/contains)', () => {
      const result = service.evaluate(cond('contains', 'hello'), { value: 'world' });
      expect(result.passed).toBe(false);
      expect(result.typeMismatch).toBeUndefined();
    });

    it('evaluateGroup propagates typeMismatch in results', () => {
      const group = {
        logic: 'and' as const,
        conditions: [
          { provider: 'test', check: 'value', operator: 'gt' as const, value: 10 },
        ],
      };
      const dataMap = new Map<string, unknown>([['test||value', 'not-a-number']]);
      const { passed, results } = service.evaluateGroup(group, dataMap);
      expect(passed).toBe(false);
      expect(results[0].typeMismatch).toBeDefined();
      expect(results[0].message).toContain('Type mismatch');
    });

    it('evaluateGroup omits typeMismatch when comparison is valid', () => {
      const group = {
        logic: 'and' as const,
        conditions: [
          { provider: 'test', check: 'value', operator: 'gt' as const, value: 10 },
        ],
      };
      const dataMap = new Map<string, unknown>([['test||value', 20]]);
      const { results } = service.evaluateGroup(group, dataMap);
      expect(results[0].typeMismatch).toBeUndefined();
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

describe('evaluateGroup()', () => {
  function makeCondition(provider: string, check: string, operator: ConditionConfig['operator'], value?: unknown): ConditionConfig {
    return { provider, check, operator, value: value as string | number | boolean };
  }

  describe('AND logic', () => {
    it('passes when all conditions pass', () => {
      const group = {
        logic: 'and' as const,
        conditions: [
          makeCondition('github', 'lines_changed', 'lt', 500),
          makeCondition('github', 'approvals', 'gte', 1),
        ],
      };
      const dataMap = new Map<string, unknown>([
        ['github||lines_changed', 200],
        ['github||approvals', 2],
      ]);

      const { passed, results } = service.evaluateGroup(group, dataMap);
      expect(passed).toBe(true);
      expect(results.every(r => r.passed)).toBe(true);
    });

    it('fails when one condition fails (short-circuit)', () => {
      const group = {
        logic: 'and' as const,
        conditions: [
          makeCondition('github', 'lines_changed', 'lt', 100),
          makeCondition('github', 'approvals', 'gte', 1),
        ],
      };
      const dataMap = new Map<string, unknown>([
        ['github||lines_changed', 500],
        ['github||approvals', 2],
      ]);

      const { passed, results } = service.evaluateGroup(group, dataMap);
      expect(passed).toBe(false);
      expect(results).toHaveLength(1);
    });

    it('fails when data is unavailable (fail-closed)', () => {
      const group = {
        logic: 'and' as const,
        dataUnavailableBehavior: 'fail_closed' as const,
        conditions: [
          makeCondition('github', 'lines_changed', 'lt', 500),
          makeCondition('github', 'approvals', 'gte', 1),
        ],
      };
      const dataMap = new Map<string, unknown>([
        ['github||lines_changed', 200],
        ['github||approvals', null],
      ]);

      const { passed, results } = service.evaluateGroup(group, dataMap);
      expect(passed).toBe(false);
      expect(results.some(r => r.dataUnavailable)).toBe(true);
    });

    it('fails immediately on first unavailable condition', () => {
      const group = {
        logic: 'and' as const,
        dataUnavailableBehavior: 'fail_closed' as const,
        conditions: [
          makeCondition('github', 'approvals', 'gte', 1),
          makeCondition('github', 'lines_changed', 'lt', 500),
        ],
      };
      const dataMap = new Map<string, unknown>([
        ['github||approvals', undefined],
        ['github||lines_changed', 200],
      ]);

      const { passed, results } = service.evaluateGroup(group, dataMap);
      expect(passed).toBe(false);
      expect(results).toHaveLength(1);
      expect(results[0].dataUnavailable).toBe(true);
      expect(results[0].message).toContain('Data unavailable');
    });
  });

  describe('OR logic', () => {
    it('passes when one condition passes (short-circuit)', () => {
      const group = {
        logic: 'or' as const,
        conditions: [
          makeCondition('github', 'lines_changed', 'lt', 100),
          makeCondition('github', 'approvals', 'gte', 1),
        ],
      };
      const dataMap = new Map<string, unknown>([
        ['github||lines_changed', 500],
        ['github||approvals', 2],
      ]);

      const { passed, results } = service.evaluateGroup(group, dataMap);
      expect(passed).toBe(true);
    });

    it('fails when all conditions fail', () => {
      const group = {
        logic: 'or' as const,
        conditions: [
          makeCondition('github', 'lines_changed', 'lt', 100),
          makeCondition('github', 'approvals', 'gte', 5),
        ],
      };
      const dataMap = new Map<string, unknown>([
        ['github||lines_changed', 500],
        ['github||approvals', 2],
      ]);

      const { passed } = service.evaluateGroup(group, dataMap);
      expect(passed).toBe(false);
    });

    it('skips unavailable data and passes when another condition passes (fail_closed)', () => {
      const group = {
        logic: 'or' as const,
        dataUnavailableBehavior: 'fail_closed' as const,
        conditions: [
          makeCondition('github', 'approvals', 'gte', 1),
          makeCondition('github', 'lines_changed', 'lt', 500),
        ],
      };
      const dataMap = new Map<string, unknown>([
        ['github||approvals', null],
        ['github||lines_changed', 200],
      ]);

      const { passed, results } = service.evaluateGroup(group, dataMap);
      expect(passed).toBe(true);
      expect(results[0].dataUnavailable).toBe(true);
      expect(results[1].passed).toBe(true);
    });

    it('fails as real violation when unavailable data exists but other conditions legitimately fail', () => {
      const group = {
        logic: 'or' as const,
        dataUnavailableBehavior: 'fail_closed' as const,
        conditions: [
          makeCondition('github', 'approvals', 'gte', 5),
          makeCondition('github', 'lines_changed', 'lt', 100),
          makeCondition('github', 'reviewers', 'gte', 3),
        ],
      };
      const dataMap = new Map<string, unknown>([
        ['github||approvals', 2],
        ['github||lines_changed', 500],
        ['github||reviewers', null],
      ]);

      const { passed, results } = service.evaluateGroup(group, dataMap);
      expect(passed).toBe(false);
      const failedResults = results.filter(r => !r.passed);
      const allFailuresUnavailable = failedResults.every(r => r.dataUnavailable);
      expect(allFailuresUnavailable).toBe(false);
    });

    it('fails when all data is unavailable (fail_closed)', () => {
      const group = {
        logic: 'or' as const,
        dataUnavailableBehavior: 'fail_closed' as const,
        conditions: [
          makeCondition('github', 'approvals', 'gte', 1),
          makeCondition('github', 'lines_changed', 'lt', 500),
        ],
      };
      const dataMap = new Map<string, unknown>([
        ['github||approvals', null],
        ['github||lines_changed', undefined],
      ]);

      const { passed, results } = service.evaluateGroup(group, dataMap);
      expect(passed).toBe(false);
      expect(results.every(r => r.dataUnavailable)).toBe(true);
    });
  });

  describe('dataUnavailable flag', () => {
    it('sets dataUnavailable: true for null data (fail_closed)', () => {
      const group = {
        logic: 'and' as const,
        dataUnavailableBehavior: 'fail_closed' as const,
        conditions: [makeCondition('github', 'approvals', 'gte', 1)],
      };
      const dataMap = new Map<string, unknown>([['github||approvals', null]]);

      const { results } = service.evaluateGroup(group, dataMap);
      expect(results[0].dataUnavailable).toBe(true);
      expect(results[0].passed).toBe(false);
      expect(results[0].actualValue).toBeNull();
    });

    it('sets dataUnavailable: true for undefined data', () => {
      const group = {
        logic: 'and' as const,
        conditions: [makeCondition('github', 'approvals', 'gte', 1)],
      };
      const dataMap = new Map<string, unknown>([['github||approvals', undefined]]);

      const { results } = service.evaluateGroup(group, dataMap);
      expect(results[0].dataUnavailable).toBe(true);
    });

    it('does not set dataUnavailable when data is present', () => {
      const group = {
        logic: 'and' as const,
        conditions: [makeCondition('github', 'approvals', 'gte', 1)],
      };
      const dataMap = new Map<string, unknown>([['github||approvals', 3]]);

      const { results } = service.evaluateGroup(group, dataMap);
      expect(results[0].dataUnavailable).toBeUndefined();
      expect(results[0].passed).toBe(true);
    });

    it('does not set dataUnavailable for key not in map (fail_closed)', () => {
      const group = {
        logic: 'and' as const,
        dataUnavailableBehavior: 'fail_closed' as const,
        conditions: [makeCondition('github', 'approvals', 'gte', 1)],
      };
      const dataMap = new Map<string, unknown>();

      const { results } = service.evaluateGroup(group, dataMap);
      expect(results[0].dataUnavailable).toBe(true);
      expect(results[0].passed).toBe(false);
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

describe('evaluateGroup — dataUnavailableBehavior', () => {
  const condition: ConditionConfig = { provider: 'github', check: 'pr.files', operator: 'gt', value: 0 };

  function group(logic: 'and' | 'or', behavior?: 'fail_closed' | 'skip' | 'fail_open'): PolicyConditionGroup {
    return {
      logic,
      conditions: [condition],
      ...(behavior && { dataUnavailableBehavior: behavior }),
    };
  }

  function multiGroup(logic: 'and' | 'or', behavior: 'fail_closed' | 'skip' | 'fail_open', count = 2): PolicyConditionGroup {
    return {
      logic,
      conditions: Array.from({ length: count }, (_, i) => ({
        provider: `provider${i}`,
        check: 'check',
        operator: 'gt' as const,
        value: 0,
      })),
      dataUnavailableBehavior: behavior,
    };
  }

  describe('fail_closed', () => {
    it('AND group + null data → groupPassed = false', () => {
      const dataMap = new Map<string, unknown>([['github||pr.files', null]]);
      const result = service.evaluateGroup(group('and', 'fail_closed'), dataMap);
      expect(result.passed).toBe(false);
      expect(result.results[0].dataUnavailable).toBe(true);
      expect(result.results[0].passed).toBe(false);
    });

    it('OR group + null data → continues checking (does not auto-fail group)', () => {
      const dataMap = new Map<string, unknown>([
        ['provider0||check', null],
        ['provider1||check', { check: 5 }],
      ]);
      const result = service.evaluateGroup(multiGroup('or', 'fail_closed'), dataMap);
      expect(result.passed).toBe(true);
      expect(result.results[0].passed).toBe(false);
      expect(result.results[0].dataUnavailable).toBe(true);
      expect(result.results[1].passed).toBe(true);
    });
  });

  describe('skip', () => {
    it('AND group + null data → condition skipped, group continues', () => {
      const dataMap = new Map<string, unknown>([
        ['provider0||check', null],
        ['provider1||check', { check: 5 }],
      ]);
      const result = service.evaluateGroup(multiGroup('and', 'skip'), dataMap);
      expect(result.passed).toBe(true);
      expect(result.results[0].skipped).toBe(true);
      expect(result.results[0].dataUnavailable).toBe(true);
    });

    it('OR group + null data → does NOT short-circuit as pass', () => {
      const dataMap = new Map<string, unknown>([
        ['provider0||check', null],
        ['provider1||check', { check: 5 }],
      ]);
      const result = service.evaluateGroup(multiGroup('or', 'skip'), dataMap);
      expect(result.passed).toBe(true);
      expect(result.results[0].skipped).toBe(true);
      expect(result.results[1].passed).toBe(true);
    });

    it('OR group + all null → group fails (no explicit pass)', () => {
      const dataMap = new Map<string, unknown>([
        ['provider0||check', null],
        ['provider1||check', null],
      ]);
      const result = service.evaluateGroup(multiGroup('or', 'skip'), dataMap);
      expect(result.passed).toBe(false);
    });

    it('AND group + all null → group passes vacuously', () => {
      const dataMap = new Map<string, unknown>([
        ['provider0||check', null],
        ['provider1||check', null],
      ]);
      const result = service.evaluateGroup(multiGroup('and', 'skip'), dataMap);
      expect(result.passed).toBe(true);
    });
  });

  describe('fail_open (and backward compat)', () => {
    it('AND group + null data → passed: true, continues', () => {
      const dataMap = new Map<string, unknown>([
        ['provider0||check', null],
        ['provider1||check', { check: 5 }],
      ]);
      const result = service.evaluateGroup(multiGroup('and', 'fail_open'), dataMap);
      expect(result.passed).toBe(true);
      expect(result.results[0].passed).toBe(true);
      expect(result.results[0].dataUnavailable).toBe(true);
    });

    it('OR group + null data → groupPassed = true, breaks', () => {
      const dataMap = new Map<string, unknown>([['github||pr.files', null]]);
      const result = service.evaluateGroup(group('or', 'fail_open'), dataMap);
      expect(result.passed).toBe(true);
      expect(result.results[0].passed).toBe(true);
      expect(result.results[0].dataUnavailable).toBe(true);
    });

    it('no field (backward compat) → same as fail_open', () => {
      const dataMap = new Map<string, unknown>([['github||pr.files', null]]);
      const result = service.evaluateGroup(group('and'), dataMap);
      expect(result.passed).toBe(true);
      expect(result.results[0].passed).toBe(true);
      expect(result.results[0].dataUnavailable).toBe(true);
    });
  });

  describe('data not configured', () => {
    it('{ skipped: true } always skips regardless of behavior setting', () => {
      const dataMap = new Map<string, unknown>([['github||pr.files', { skipped: true }]]);
      const result = service.evaluateGroup(group('and', 'fail_closed'), dataMap);
      expect(result.passed).toBe(true);
      expect(result.results[0].dataNotConfigured).toBe(true);
      expect(result.results[0].dataUnavailable).toBe(true);
    });
  });

  describe('mixed data scenarios', () => {
    it('AND: some null + some valid → fail_closed blocks on null', () => {
      const dataMap = new Map<string, unknown>([
        ['provider0||check', null],
        ['provider1||check', { check: 5 }],
      ]);
      const result = service.evaluateGroup(multiGroup('and', 'fail_closed'), dataMap);
      expect(result.passed).toBe(false);
    });

    it('OR: some null + some valid → fail_closed continues to valid', () => {
      const dataMap = new Map<string, unknown>([
        ['provider0||check', null],
        ['provider1||check', { check: 5 }],
      ]);
      const result = service.evaluateGroup(multiGroup('or', 'fail_closed'), dataMap);
      expect(result.passed).toBe(true);
    });
  });

  describe('retry metadata', () => {
    it('includes retryAttempts from fetchMetadata', () => {
      const dataMap = new Map<string, unknown>([['github||pr.files', null]]);
      const fetchMetadata = new Map([['github||pr.files', { attempts: 3, error: 'timeout' }]]);
      const result = service.evaluateGroup(group('and', 'fail_closed'), dataMap, fetchMetadata);
      expect(result.results[0].retryAttempts).toBe(3);
      expect(result.results[0].message).toContain('3 attempts');
    });
  });
});
