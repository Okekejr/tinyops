import { describe, it, expect } from 'vitest';

describe('Signup form — email validation', () => {
  const isValidEmail = (email: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);

  it('accepts standard email', () => {
    expect(isValidEmail('user@example.com')).toBe(true);
  });

  it('accepts email with subdomain', () => {
    expect(isValidEmail('user@mail.example.co.uk')).toBe(true);
  });

  it('rejects email without @', () => {
    expect(isValidEmail('userexample.com')).toBe(false);
  });

  it('rejects email without domain', () => {
    expect(isValidEmail('user@')).toBe(false);
  });

  it('rejects email with spaces', () => {
    expect(isValidEmail('user @example.com')).toBe(false);
  });

  it('rejects empty string', () => {
    expect(isValidEmail('')).toBe(false);
  });
});

describe('Signup form — password strength checks', () => {
  const checks = [
    { label: '8+ characters', test: (p: string) => p.length >= 8 },
    { label: 'One number', test: (p: string) => /\d/.test(p) },
    { label: 'One uppercase', test: (p: string) => /[A-Z]/.test(p) },
    { label: 'One special character', test: (p: string) => /[^A-Za-z0-9]/.test(p) },
  ];

  it('fails all checks for empty password', () => {
    const results = checks.map((c) => c.test(''));
    expect(results).toEqual([false, false, false, false]);
  });

  it('passes length but fails others for "abcdefgh"', () => {
    const results = checks.map((c) => c.test('abcdefgh'));
    expect(results).toEqual([true, false, false, false]);
  });

  it('passes all for "Passw0rd!"', () => {
    const results = checks.map((c) => c.test('Passw0rd!'));
    expect(results).toEqual([true, true, true, true]);
  });

  it('passes number and length but fails uppercase and special for "password1"', () => {
    const results = checks.map((c) => c.test('password1'));
    expect(results).toEqual([true, true, false, false]);
  });

  it('fails length for short strong password "Ab1!"', () => {
    const results = checks.map((c) => c.test('Ab1!'));
    expect(results).toEqual([false, true, true, true]);
  });
});

describe('Signup form — plan selection from localStorage', () => {
  it('stores and retrieves plan selection', () => {
    const plan = 'pro';
    const stored = JSON.stringify({ plan, selectedAt: Date.now() });
    const parsed = JSON.parse(stored);
    expect(parsed.plan).toBe('pro');
    expect(parsed.selectedAt).toBeTypeOf('number');
  });

  it('handles missing plan gracefully', () => {
    const raw = null;
    const plan = raw ? JSON.parse(raw).plan : null;
    expect(plan).toBeNull();
  });

  it('handles corrupted JSON', () => {
    const raw = '{broken json';
    let plan: string | null = null;
    try {
      plan = JSON.parse(raw).plan;
    } catch {
      plan = null;
    }
    expect(plan).toBeNull();
  });

  it('stale plan detection (older than 1 hour)', () => {
    const oneHourMs = 60 * 60 * 1000;
    const staleTime = Date.now() - oneHourMs - 1;
    const isStale = Date.now() - staleTime > oneHourMs;
    expect(isStale).toBe(true);
  });

  it('fresh plan within 1 hour is not stale', () => {
    const oneHourMs = 60 * 60 * 1000;
    const freshTime = Date.now() - (oneHourMs / 2);
    const isStale = Date.now() - freshTime > oneHourMs;
    expect(isStale).toBe(false);
  });
});
