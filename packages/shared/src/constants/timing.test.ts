import { describe, it, expect } from 'vitest';
import { TIME_MS } from './timing';

describe('TIME_MS constants (behavioral contract)', () => {
  it('ONE_MINUTE equals 60000 ms', () => {
    expect(TIME_MS.ONE_MINUTE).toBe(60_000);
  });

  it('ONE_HOUR equals 3600000 ms', () => {
    expect(TIME_MS.ONE_HOUR).toBe(3_600_000);
  });

  it('ONE_DAY equals 86400000 ms', () => {
    expect(TIME_MS.ONE_DAY).toBe(86_400_000);
  });
});
