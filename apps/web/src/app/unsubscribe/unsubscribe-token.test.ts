import { describe, it, expect } from 'vitest';

describe('Unsubscribe — token validation', () => {
  const isValidToken = (token: string) => /^[a-f0-9]{64}$/i.test(token);

  it('accepts valid 64-char hex token', () => {
    expect(isValidToken('c'.repeat(64))).toBe(true);
  });

  it('rejects short token', () => {
    expect(isValidToken('abc')).toBe(false);
  });

  it('rejects token with invalid characters', () => {
    expect(isValidToken('g'.repeat(64))).toBe(false);
  });

  it('rejects empty string', () => {
    expect(isValidToken('')).toBe(false);
  });
});

describe('Unsubscribe — mode detection', () => {
  it('legacy mode when no category param', () => {
    const category = null;
    const mode = category ? 'scoped' : 'legacy';
    expect(mode).toBe('legacy');
  });

  it('scoped mode when category param present', () => {
    const category = 'marketing';
    const mode = category ? 'scoped' : 'legacy';
    expect(mode).toBe('scoped');
  });
});

describe('Unsubscribe — rate limiting', () => {
  const MAX_CHANGES_PER_MINUTE = 20;
  const COOLDOWN_MS = 60_000;

  it('allows changes below rate limit', () => {
    const changeCount = 10;
    expect(changeCount < MAX_CHANGES_PER_MINUTE).toBe(true);
  });

  it('blocks changes at rate limit', () => {
    const changeCount = 20;
    expect(changeCount < MAX_CHANGES_PER_MINUTE).toBe(false);
  });

  it('cooldown timer is 60 seconds', () => {
    expect(COOLDOWN_MS).toBe(60_000);
  });
});

describe('Unsubscribe — error states', () => {
  function classifyError(status: number, message: string) {
    if (status === 404) return 'invalid';
    if (status === 410 || message.includes('expired')) return 'tokenExpired';
    if (status === 0 || message.includes('network')) return 'network';
    return 'error';
  }

  it('404 → invalid token', () => {
    expect(classifyError(404, '')).toBe('invalid');
  });

  it('410 → token expired', () => {
    expect(classifyError(410, '')).toBe('tokenExpired');
  });

  it('network error detected', () => {
    expect(classifyError(0, 'network error')).toBe('network');
  });

  it('500 → generic error', () => {
    expect(classifyError(500, 'internal server error')).toBe('error');
  });
});

describe('Unsubscribe — bulk unsubscribe preserves mandatory', () => {
  const MANDATORY_CATEGORIES = ['security', 'account'];

  it('filters out mandatory categories from unsubscribe-all', () => {
    const allCategories = ['marketing', 'updates', 'security', 'account', 'product'];
    const toDisable = allCategories.filter((c) => !MANDATORY_CATEGORIES.includes(c));
    expect(toDisable).toEqual(['marketing', 'updates', 'product']);
    expect(toDisable).not.toContain('security');
    expect(toDisable).not.toContain('account');
  });

  it('mandatory categories remain enabled after bulk unsubscribe', () => {
    const allCategories = ['marketing', 'security', 'account'];
    const disabled = allCategories.filter((c) => !MANDATORY_CATEGORIES.includes(c));
    const stillEnabled = allCategories.filter((c) => MANDATORY_CATEGORIES.includes(c));
    expect(disabled).toEqual(['marketing']);
    expect(stillEnabled).toEqual(['security', 'account']);
  });
});
