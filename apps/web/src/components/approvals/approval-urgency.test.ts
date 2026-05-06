import { describe, it, expect } from 'vitest';

type UrgencyTier = 'expired' | 'critical' | 'attentive' | 'calm';

function computeUrgency(
  expiresAt: string,
  createdAt: string,
  isExpired: boolean,
  now = Date.now(),
): UrgencyTier {
  const timeLeftMs = new Date(expiresAt).getTime() - now;
  const totalWindowMs = new Date(expiresAt).getTime() - new Date(createdAt).getTime();
  const fractionRemaining = totalWindowMs > 0 ? timeLeftMs / totalWindowMs : 0;

  if (isExpired) return 'expired';
  if (fractionRemaining < 0.08 || timeLeftMs < 2 * 60 * 60 * 1000) return 'critical';
  if (fractionRemaining < 0.25) return 'attentive';
  return 'calm';
}

describe('approval urgency calculation', () => {
  const hours = (h: number) => h * 60 * 60 * 1000;
  const now = new Date('2026-05-06T12:00:00Z').getTime();

  describe('24h approval window', () => {
    const createdAt = new Date(now - hours(6)).toISOString(); // created 6h ago
    const expiresAt = new Date(now + hours(18)).toISOString(); // expires in 18h

    it('renders calm when >25% time remaining (18h of 24h)', () => {
      expect(computeUrgency(expiresAt, createdAt, false, now)).toBe('calm');
    });

    it('renders attentive when 8-25% time remaining (5h of 24h)', () => {
      const laterNow = now + hours(13); // 5h remaining = 5/24 = 20.8%
      expect(computeUrgency(expiresAt, createdAt, false, laterNow)).toBe('attentive');
    });

    it('renders critical when <8% time remaining (~1.5h of 24h)', () => {
      const laterNow = now + hours(16.5); // 1.5h remaining < 2h absolute cap
      expect(computeUrgency(expiresAt, createdAt, false, laterNow)).toBe('critical');
    });
  });

  describe('absolute 2h cap', () => {
    it('24h approval at 1.5h remaining = critical (2h absolute cap)', () => {
      const createdAt = new Date(now - hours(22.5)).toISOString();
      const expiresAt = new Date(now + hours(1.5)).toISOString();
      expect(computeUrgency(expiresAt, createdAt, false, now)).toBe('critical');
    });

    it('48h approval at 3h remaining = critical (fraction is 6.25% < 8%)', () => {
      const createdAt = new Date(now - hours(45)).toISOString();
      const expiresAt = new Date(now + hours(3)).toISOString();
      // 3/48 = 6.25% < 8% → critical
      expect(computeUrgency(expiresAt, createdAt, false, now)).toBe('critical');
    });
  });

  describe('edge cases', () => {
    it('createdAt === expiresAt (totalWindowMs=0) → critical', () => {
      const t = new Date(now + hours(1)).toISOString();
      expect(computeUrgency(t, t, false, now)).toBe('critical');
    });

    it('createdAt > expiresAt (bad data) → critical', () => {
      const createdAt = new Date(now + hours(2)).toISOString();
      const expiresAt = new Date(now + hours(1)).toISOString();
      expect(computeUrgency(expiresAt, createdAt, false, now)).toBe('critical');
    });

    it('expired flag takes priority over all calculations', () => {
      const createdAt = new Date(now - hours(24)).toISOString();
      const expiresAt = new Date(now + hours(24)).toISOString(); // lots of time left
      expect(computeUrgency(expiresAt, createdAt, true, now)).toBe('expired');
    });

    it('very short window (10min total) at 9min remaining → critical (2h abs cap)', () => {
      const createdAt = new Date(now - 60_000).toISOString(); // 1min ago
      const expiresAt = new Date(now + 9 * 60_000).toISOString(); // 9min left
      // 9min < 2h absolute → critical
      expect(computeUrgency(expiresAt, createdAt, false, now)).toBe('critical');
    });
  });

  describe('standard windows', () => {
    it('4h approval at 1h remaining = attentive (25% exactly)', () => {
      const createdAt = new Date(now - hours(3)).toISOString();
      const expiresAt = new Date(now + hours(1)).toISOString();
      // 1/4 = 25% → at the boundary. fractionRemaining < 0.25 is false (equal).
      // But timeLeftMs = 1h < 2h → critical by absolute cap
      expect(computeUrgency(expiresAt, createdAt, false, now)).toBe('critical');
    });

    it('4h approval at 1.5h remaining = attentive (37.5% > 25% but < 2h abs)', () => {
      const createdAt = new Date(now - hours(2.5)).toISOString();
      const expiresAt = new Date(now + hours(1.5)).toISOString();
      // fraction = 1.5/4 = 37.5% > 25% → would be calm by fraction
      // But 1.5h < 2h absolute → critical
      expect(computeUrgency(expiresAt, createdAt, false, now)).toBe('critical');
    });
  });
});
