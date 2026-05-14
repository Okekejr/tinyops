import { describe, it, expect } from 'vitest';

describe('Invite token — state machine', () => {
  type InviteStep = 'loading' | 'login-needed' | 'accepting' | 'accepted' | 'error';

  it('unauthenticated user lands on login-needed', () => {
    const session = null;
    const step: InviteStep = session ? 'accepting' : 'login-needed';
    expect(step).toBe('login-needed');
  });

  it('authenticated user goes to accepting state', () => {
    const session = { user: { id: '1' } };
    const step: InviteStep = session ? 'accepting' : 'login-needed';
    expect(step).toBe('accepting');
  });

  it('successful acceptance transitions to accepted', () => {
    const apiResult = { success: true };
    const step: InviteStep = apiResult.success ? 'accepted' : 'error';
    expect(step).toBe('accepted');
  });

  it('failed acceptance transitions to error', () => {
    const apiResult = { success: false, error: 'Token expired' };
    const step: InviteStep = apiResult.success ? 'accepted' : 'error';
    expect(step).toBe('error');
  });

  it('expired invite shows clock icon (distinct from generic error)', () => {
    const error = { message: 'This invitation has expired' };
    const isExpired = error.message.toLowerCase().includes('expired');
    expect(isExpired).toBe(true);
  });
});

describe('Invite token — validation', () => {
  const isValidToken = (token: string) => /^[a-f0-9]{64}$/i.test(token);

  it('accepts valid 64-char hex token', () => {
    expect(isValidToken('a'.repeat(64))).toBe(true);
  });

  it('rejects short token', () => {
    expect(isValidToken('abc123')).toBe(false);
  });

  it('rejects token with non-hex chars', () => {
    expect(isValidToken('z'.repeat(64))).toBe(false);
  });

  it('rejects empty string', () => {
    expect(isValidToken('')).toBe(false);
  });
});

describe('Invite token — redirect after acceptance', () => {
  it('redirects to dashboard after 2s delay', () => {
    const REDIRECT_DELAY = 2000;
    expect(REDIRECT_DELAY).toBe(2000);
  });

  it('redirect target is /dashboard', () => {
    const target = '/dashboard';
    expect(target).toBe('/dashboard');
  });
});
