import { describe, it, expect } from 'vitest';
import { parseIntervalMinutes, parseIntervalMs, PLAN_LIMITS } from './limits';

describe('parseIntervalMinutes', () => {
  it('parses minutes', () => {
    expect(parseIntervalMinutes('1m')).toBe(1);
    expect(parseIntervalMinutes('30m')).toBe(30);
  });

  it('parses hours', () => {
    expect(parseIntervalMinutes('1h')).toBe(60);
    expect(parseIntervalMinutes('24h')).toBe(1440);
  });

  it('parses days', () => {
    expect(parseIntervalMinutes('1d')).toBe(1440);
    expect(parseIntervalMinutes('7d')).toBe(10080);
  });

  it('parses 0m as 0', () => {
    expect(parseIntervalMinutes('0m')).toBe(0);
  });

  it('throws on invalid format', () => {
    expect(() => parseIntervalMinutes('invalid')).toThrow('Invalid interval');
    expect(() => parseIntervalMinutes('5x')).toThrow('Invalid interval');
    expect(() => parseIntervalMinutes('')).toThrow('Invalid interval');
    expect(() => parseIntervalMinutes('m')).toThrow('Invalid interval');
  });
});

describe('parseIntervalMs', () => {
  it('converts to milliseconds', () => {
    expect(parseIntervalMs('1m')).toBe(60_000);
    expect(parseIntervalMs('1h')).toBe(3_600_000);
    expect(parseIntervalMs('1d')).toBe(86_400_000);
  });
});

describe('PLAN_LIMITS', () => {
  it('has expected plans', () => {
    expect(PLAN_LIMITS.free.maxRules).toBe(5);
    expect(PLAN_LIMITS.pro.maxRules).toBe(50);
    expect(PLAN_LIMITS.team.maxRules).toBe(-1);
    expect(PLAN_LIMITS.business.maxRules).toBe(-1);
  });

  it('free plan has strictest limits', () => {
    expect(PLAN_LIMITS.free.maxExecutionsPerDay).toBeLessThan(
      PLAN_LIMITS.pro.maxExecutionsPerDay,
    );
    expect(PLAN_LIMITS.free.minPollIntervalMin).toBeGreaterThan(
      PLAN_LIMITS.pro.minPollIntervalMin,
    );
  });

  it('includes maxProtectedRepos for all plans', () => {
    expect(PLAN_LIMITS.free.maxProtectedRepos).toBe(1);
    expect(PLAN_LIMITS.pro.maxProtectedRepos).toBe(10);
    expect(PLAN_LIMITS.team.maxProtectedRepos).toBe(-1);
    expect(PLAN_LIMITS.business.maxProtectedRepos).toBe(-1);
  });
});
