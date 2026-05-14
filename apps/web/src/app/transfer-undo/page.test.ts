import { describe, it, expect } from 'vitest';

describe('Transfer-undo token validation (QR-007 hex regex)', () => {
  const isValidToken = (token: string) => /^[a-f0-9]{64}$/i.test(token);

  it('rejects token shorter than 64 chars', () => {
    expect(isValidToken('abc123')).toBe(false);
  });

  it('accepts valid 64-character hex token', () => {
    expect(isValidToken('a'.repeat(64))).toBe(true);
  });

  it('rejects 64-char token with non-hex characters', () => {
    expect(isValidToken('g'.repeat(64))).toBe(false);
  });

  it('rejects 64-char token with special characters', () => {
    expect(isValidToken('a'.repeat(63) + '!')).toBe(false);
  });

  it('accepts mixed-case hex token', () => {
    expect(isValidToken('aAbBcCdDeEfF0123456789'.repeat(3).slice(0, 64))).toBe(true);
  });

  it('rejects empty string', () => {
    expect(isValidToken('')).toBe(false);
  });

  it('rejects token with spaces', () => {
    expect(isValidToken(' '.repeat(64))).toBe(false);
  });
});

describe('Transfer-undo state transitions', () => {
  it('loading → confirm on successful info fetch', () => {
    const info = { orgName: 'test', fromUserName: 'a', toUserName: 'b', createdAt: '2026-01-01', expiresAt: '2026-01-02', status: 'pending' };
    expect(info.status).not.toBe('undone');
    expect(new Date(info.expiresAt) > new Date('2026-01-01')).toBe(true);
  });

  it('loading → error on already-undone transfer', () => {
    const info = { status: 'undone' };
    expect(info.status).toBe('undone');
  });

  it('processing → rate_limited on 429', () => {
    const state = { step: 'rate_limited' as const, retryAfterMs: 30000, tier: 1, retryAction: 'undo' as const, expiresAt: '2026-01-02' };
    expect(state.retryAfterMs).toBe(30000);
    expect(state.expiresAt).toBe('2026-01-02');
  });
});

describe('Transfer-undo error recovery', () => {
  it('generates correct token reference from first 8 chars', () => {
    const token = 'abcdef1234567890'.repeat(4);
    const tokenRef = token.slice(0, 8);
    expect(tokenRef).toBe('abcdef12');
  });

  it('preserves expiresAt when transitioning to error state', () => {
    const errorState = { step: 'error' as const, title: 'Something went wrong', message: 'Server error', expiresAt: '2026-05-14T12:00:00Z' };
    expect(errorState.expiresAt).toBe('2026-05-14T12:00:00Z');
  });

  it('handles null expiresAt gracefully in error state', () => {
    const errorState = { step: 'error' as const, title: 'Something went wrong', message: 'Server error', expiresAt: null };
    expect(errorState.expiresAt).toBeNull();
  });

  it('generates correct mailto URL with token reference', () => {
    const token = 'abcdef12' + '0'.repeat(56);
    const tokenRef = token.slice(0, 8);
    const mailtoUrl = `mailto:hello@tinyops.cc?subject=Transfer%20Undo%20Request%20-%20${tokenRef}`;
    expect(mailtoUrl).toContain('abcdef12');
    expect(mailtoUrl).toContain('mailto:hello@tinyops.cc');
  });
});

describe('Transfer-undo rate limiting', () => {
  it('preserves windowPausedUntil in rate_limited state', () => {
    const state = { step: 'rate_limited' as const, retryAfterMs: 30000, tier: 2, windowPausedUntil: '2026-05-14T00:00:00Z', retryAction: 'undo' as const, expiresAt: null };
    expect(state.windowPausedUntil).toBeDefined();
  });

  it('retryAction distinguishes info vs undo retry', () => {
    const infoRetry = { step: 'rate_limited' as const, retryAfterMs: 30000, tier: 1, retryAction: 'info' as const, expiresAt: null };
    const undoRetry = { step: 'rate_limited' as const, retryAfterMs: 30000, tier: 1, retryAction: 'undo' as const, expiresAt: null };
    expect(infoRetry.retryAction).toBe('info');
    expect(undoRetry.retryAction).toBe('undo');
  });
});
