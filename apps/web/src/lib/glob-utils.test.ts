import { describe, it, expect } from 'vitest';
import { validatePattern, getPatternExamples, GLOB_PATTERN_MAX_LENGTH } from './glob-utils';

describe('validatePattern', () => {
  it('returns valid for normal patterns', () => {
    const result = validatePattern('*.test.*');
    expect(result.valid).toBe(true);
    expect(result.error).toBeUndefined();
  });

  it('returns error for patterns over max length', () => {
    const result = validatePattern('*'.repeat(201));
    expect(result.valid).toBe(false);
    expect(result.error).toContain('under 200 characters');
  });

  it('returns warning for consecutive wildcards', () => {
    const result = validatePattern('***foo');
    expect(result.valid).toBe(true);
    expect(result.warning).toContain('simplified');
    expect(result.warning).toContain('***foo');
    expect(result.warning).toContain('**foo');
  });

  it('returns error for unmatched brackets', () => {
    const result = validatePattern('[invalid');
    expect(result.valid).toBe(false);
    expect(result.error).toContain('bracket');
  });

  it('returns valid with no warning for clean patterns', () => {
    const result = validatePattern('src/**/*.ts');
    expect(result.valid).toBe(true);
    expect(result.warning).toBeUndefined();
  });
});

describe('getPatternExamples', () => {
  it('returns matching paths for *.test.*', () => {
    const examples = getPatternExamples('*.test.*');
    expect(examples.length).toBeGreaterThan(0);
    expect(examples.every((e) => e.includes('.test.'))).toBe(true);
  });

  it('returns empty array for invalid patterns', () => {
    expect(getPatternExamples('[invalid')).toEqual([]);
  });

  it('returns empty array for empty string', () => {
    expect(getPatternExamples('')).toEqual([]);
  });

  it('returns empty array for whitespace-only', () => {
    expect(getPatternExamples('   ')).toEqual([]);
  });

  it('returns at most 3 results', () => {
    const examples = getPatternExamples('*');
    expect(examples.length).toBeLessThanOrEqual(3);
  });
});

describe('GLOB_PATTERN_MAX_LENGTH', () => {
  it('is 200', () => {
    expect(GLOB_PATTERN_MAX_LENGTH).toBe(200);
  });
});
