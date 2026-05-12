import { describe, it, expect } from 'vitest';
import { overrideDecisionSchema } from './override-schema';

describe('overrideDecisionSchema', () => {
  it('accepts valid reason', () => {
    const result = overrideDecisionSchema.safeParse({ reason: 'Approved for hotfix' });
    expect(result.success).toBe(true);
    if (result.success) expect(result.data.reason).toBe('Approved for hotfix');
  });

  it('accepts omitted reason field', () => {
    const result = overrideDecisionSchema.safeParse({});
    expect(result.success).toBe(true);
    if (result.success) expect(result.data.reason).toBeUndefined();
  });

  it('transforms empty string to undefined', () => {
    const result = overrideDecisionSchema.safeParse({ reason: '' });
    expect(result.success).toBe(true);
    if (result.success) expect(result.data.reason).toBeUndefined();
  });

  it('transforms whitespace-only string to undefined', () => {
    const result = overrideDecisionSchema.safeParse({ reason: '   ' });
    expect(result.success).toBe(true);
    if (result.success) expect(result.data.reason).toBeUndefined();
  });

  it('trims whitespace from valid reason', () => {
    const result = overrideDecisionSchema.safeParse({ reason: '  hotfix needed  ' });
    expect(result.success).toBe(true);
    if (result.success) expect(result.data.reason).toBe('hotfix needed');
  });

  it('rejects reason exceeding 500 characters', () => {
    const result = overrideDecisionSchema.safeParse({ reason: 'a'.repeat(501) });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0].message).toContain('500');
    }
  });

  it('accepts reason at exactly 500 characters', () => {
    const result = overrideDecisionSchema.safeParse({ reason: 'a'.repeat(500) });
    expect(result.success).toBe(true);
  });
});
