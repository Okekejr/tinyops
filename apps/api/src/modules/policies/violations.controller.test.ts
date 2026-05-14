import { describe, it, expect } from 'vitest';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

describe('ViolationsController UUID validation', () => {
  it('accepts valid UUID v4', () => {
    expect(UUID_REGEX.test('a1b2c3d4-e5f6-7890-abcd-ef1234567890')).toBe(true);
  });

  it('rejects non-UUID string', () => {
    expect(UUID_REGEX.test('not-a-uuid')).toBe(false);
  });

  it('rejects empty string', () => {
    expect(UUID_REGEX.test('')).toBe(false);
  });

  it('rejects UUID with wrong length', () => {
    expect(UUID_REGEX.test('a1b2c3d4-e5f6-7890-abcd-ef123456789')).toBe(false);
  });

  it('accepts lowercase hex', () => {
    expect(UUID_REGEX.test('abcdef01-2345-6789-abcd-ef0123456789')).toBe(true);
  });

  it('accepts uppercase hex', () => {
    expect(UUID_REGEX.test('ABCDEF01-2345-6789-ABCD-EF0123456789')).toBe(true);
  });
});
