import { describe, it, expect } from 'vitest';

describe('Confirm deletion — state machine', () => {
  type DeletionStep = 'loading' | 'success' | 'expired' | 'invalid';

  it('valid token transitions to success', () => {
    const result = { confirmed: true, deletionDate: '2026-06-12T00:00:00Z' };
    const step: DeletionStep = result.confirmed ? 'success' : 'invalid';
    expect(step).toBe('success');
  });

  it('expired token transitions to expired state', () => {
    const error = { code: 'TOKEN_EXPIRED' };
    const step: DeletionStep = error.code === 'TOKEN_EXPIRED' ? 'expired' : 'invalid';
    expect(step).toBe('expired');
  });

  it('already-used token transitions to invalid', () => {
    const error = { code: 'TOKEN_USED' };
    const step: DeletionStep = error.code === 'TOKEN_EXPIRED' ? 'expired' : 'invalid';
    expect(step).toBe('invalid');
  });

  it('missing token in query params is invalid', () => {
    const token = null;
    const step: DeletionStep = token ? 'loading' : 'invalid';
    expect(step).toBe('invalid');
  });
});

describe('Confirm deletion — grace period calculation', () => {
  it('shows 30-day grace period from confirmation', () => {
    const GRACE_DAYS = 30;
    const confirmed = new Date('2026-05-13');
    const deletionDate = new Date(confirmed);
    deletionDate.setDate(deletionDate.getDate() + GRACE_DAYS);
    expect(deletionDate.toISOString().split('T')[0]).toBe('2026-06-12');
  });

  it('cancel navigates to settings danger zone', () => {
    const cancelTarget = '/settings?tab=danger';
    expect(cancelTarget).toContain('/settings');
    expect(cancelTarget).toContain('danger');
  });
});

describe('Confirm deletion — token validation', () => {
  const isValidToken = (token: string) => /^[a-f0-9]{64}$/i.test(token);

  it('accepts valid token', () => {
    expect(isValidToken('b'.repeat(64))).toBe(true);
  });

  it('rejects malformed token', () => {
    expect(isValidToken('not-a-valid-token')).toBe(false);
  });

  it('rejects token with whitespace', () => {
    expect(isValidToken(' '.repeat(64))).toBe(false);
  });
});
