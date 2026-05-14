import { describe, it, expect } from 'vitest';
import { escapeIlike } from './escape-ilike';

describe('escapeIlike', () => {
  it('escapes % character', () => {
    expect(escapeIlike('100%')).toBe('100\\%');
  });

  it('escapes _ character', () => {
    expect(escapeIlike('deploy_prod')).toBe('deploy\\_prod');
  });

  it('escapes \\ character', () => {
    expect(escapeIlike('path\\file')).toBe('path\\\\file');
  });

  it('escapes combined special characters in a single string', () => {
    expect(escapeIlike('%_\\')).toBe('\\%\\_\\\\');
  });

  it('passes through normal alphanumeric strings unchanged', () => {
    expect(escapeIlike('hello world 123')).toBe('hello world 123');
  });

  it('handles empty string', () => {
    expect(escapeIlike('')).toBe('');
  });

  it('handles string with only special characters', () => {
    expect(escapeIlike('%%%')).toBe('\\%\\%\\%');
  });
});
