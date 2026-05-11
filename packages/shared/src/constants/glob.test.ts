import { describe, it, expect } from 'vitest';
import { isGlobOperator, normalizeGlobPattern, createGlobMatcher, validateGlobSyntax, GLOB_PATTERN_MAX_LENGTH } from './glob';

describe('isGlobOperator', () => {
  it('returns true for matches', () => {
    expect(isGlobOperator('matches')).toBe(true);
  });
  it('returns true for any_match', () => {
    expect(isGlobOperator('any_match')).toBe(true);
  });
  it('returns true for none_match', () => {
    expect(isGlobOperator('none_match')).toBe(true);
  });
  it('returns false for contains', () => {
    expect(isGlobOperator('contains')).toBe(false);
  });
  it('returns false for eq', () => {
    expect(isGlobOperator('eq')).toBe(false);
  });
  it('returns false for empty string', () => {
    expect(isGlobOperator('')).toBe(false);
  });
});

describe('normalizeGlobPattern', () => {
  it('collapses *** to **', () => {
    expect(normalizeGlobPattern('***foo')).toBe('**foo');
  });
  it('collapses ***** to **', () => {
    expect(normalizeGlobPattern('*****')).toBe('**');
  });
  it('leaves ** unchanged', () => {
    expect(normalizeGlobPattern('**')).toBe('**');
  });
  it('leaves single * unchanged', () => {
    expect(normalizeGlobPattern('*')).toBe('*');
  });
  it('handles mixed patterns', () => {
    expect(normalizeGlobPattern('src/***/*.ts')).toBe('src/**/*.ts');
  });
});

describe('createGlobMatcher', () => {
  it('returns false-function for empty string', () => {
    const matcher = createGlobMatcher('');
    expect(matcher('anything')).toBe(false);
  });

  describe('slash-less patterns (matchBase: true)', () => {
    it('*.test.* matches basename app.test.ts', () => {
      const matcher = createGlobMatcher('*.test.*');
      expect(matcher('app.test.ts')).toBe(true);
    });
    it('*.test.* matches full path via basename', () => {
      const matcher = createGlobMatcher('*.test.*');
      expect(matcher('src/app.test.ts')).toBe(true);
    });
    it('*.test.* does not match app.ts', () => {
      const matcher = createGlobMatcher('*.test.*');
      expect(matcher('app.ts')).toBe(false);
    });
    it('*.ts matches deeply nested path via basename', () => {
      const matcher = createGlobMatcher('*.ts');
      expect(matcher('src/deep/file.ts')).toBe(true);
    });
    it('matches dotfiles with dot: true', () => {
      const matcher = createGlobMatcher('.*');
      expect(matcher('.env')).toBe(true);
    });
  });

  describe('slash patterns (matchBase: false)', () => {
    it('src/**/*.ts matches deep paths', () => {
      const matcher = createGlobMatcher('src/**/*.ts');
      expect(matcher('src/deep/file.ts')).toBe(true);
    });
    it('src/*.ts does NOT match nested paths (* stops at /)', () => {
      const matcher = createGlobMatcher('src/*.ts');
      expect(matcher('src/deep/file.ts')).toBe(false);
    });
    it('src/*.ts matches direct children', () => {
      const matcher = createGlobMatcher('src/*.ts');
      expect(matcher('src/file.ts')).toBe(true);
    });
  });

  it('normalizes consecutive wildcards', () => {
    const matcher = createGlobMatcher('*****a');
    expect(matcher('ba')).toBe(true);
    expect(matcher('b')).toBe(false);
  });

  it('? matches single character', () => {
    const matcher = createGlobMatcher('file?.ts');
    expect(matcher('file1.ts')).toBe(true);
    expect(matcher('file12.ts')).toBe(false);
  });

  it('bracket expressions work', () => {
    const matcher = createGlobMatcher('[abc].ts');
    expect(matcher('a.ts')).toBe(true);
    expect(matcher('d.ts')).toBe(false);
  });
});

describe('validateGlobSyntax', () => {
  it('returns valid for normal patterns', () => {
    expect(validateGlobSyntax('*.test.*')).toEqual({ valid: true });
  });
  it('returns valid for complex patterns', () => {
    expect(validateGlobSyntax('src/**/*.{ts,tsx}')).toEqual({ valid: true });
  });
  it('returns invalid for empty string', () => {
    const result = validateGlobSyntax('');
    expect(result.valid).toBe(false);
    expect(result.error).toBe('Pattern cannot be empty');
  });
  it('returns invalid for unmatched bracket', () => {
    const result = validateGlobSyntax('[invalid');
    expect(result.valid).toBe(false);
    expect(result.error).toContain('bracket');
  });
  it('returns invalid for unmatched brace', () => {
    const result = validateGlobSyntax('{invalid');
    expect(result.valid).toBe(false);
    expect(result.error).toContain('brace');
  });
  it('returns invalid for unmatched paren', () => {
    const result = validateGlobSyntax('(invalid');
    expect(result.valid).toBe(false);
    expect(result.error).toContain('parenthesis');
  });
});

describe('GLOB_PATTERN_MAX_LENGTH', () => {
  it('is 200', () => {
    expect(GLOB_PATTERN_MAX_LENGTH).toBe(200);
  });
});
