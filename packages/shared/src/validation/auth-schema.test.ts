import { describe, it, expect } from 'vitest';
import { updateProfileSchema } from './auth-schema';

describe('updateProfileSchema', () => {
  it('accepts name-only update', () => {
    const result = updateProfileSchema.safeParse({ name: 'John Doe' });
    expect(result.success).toBe(true);
  });

  it('trims and validates name', () => {
    const result = updateProfileSchema.safeParse({ name: '  Jo  ' });
    expect(result.success).toBe(true);
    if (result.success) expect(result.data.name).toBe('Jo');
  });

  it('rejects name shorter than 2 chars after trim', () => {
    expect(updateProfileSchema.safeParse({ name: ' a ' }).success).toBe(false);
  });

  it('rejects name longer than 50 chars', () => {
    expect(updateProfileSchema.safeParse({ name: 'A'.repeat(51) }).success).toBe(false);
  });

  it('rejects newPassword without currentPassword', () => {
    const result = updateProfileSchema.safeParse({ newPassword: 'newpass123' });
    expect(result.success).toBe(false);
    if (!result.success) {
      const paths = result.error.issues.map((i) => i.path.join('.'));
      expect(paths).toContain('currentPassword');
    }
  });

  it('accepts password change with currentPassword', () => {
    const result = updateProfileSchema.safeParse({
      currentPassword: 'old123456',
      newPassword: 'new123456',
    });
    expect(result.success).toBe(true);
  });

  it('rejects newPassword shorter than 8 chars', () => {
    expect(updateProfileSchema.safeParse({ currentPassword: 'old', newPassword: 'short' }).success).toBe(false);
  });

  it('rejects newPassword longer than 72 chars', () => {
    expect(updateProfileSchema.safeParse({ currentPassword: 'old', newPassword: 'a'.repeat(73) }).success).toBe(false);
  });

  it('accepts empty body', () => {
    expect(updateProfileSchema.safeParse({}).success).toBe(true);
  });
});
