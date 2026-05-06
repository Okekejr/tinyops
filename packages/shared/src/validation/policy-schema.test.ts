import { describe, it, expect } from 'vitest';
import { policyConditionGroupSchema } from './policy-schema';

describe('policyConditionGroupSchema at evaluation time', () => {
  it('validates well-formed conditions', () => {
    const result = policyConditionGroupSchema.safeParse({
      logic: 'and',
      conditions: [
        { provider: 'github', check: 'approvals', operator: 'gte', value: 2 },
      ],
    });
    expect(result.success).toBe(true);
  });

  it('rejects missing logic field', () => {
    const result = policyConditionGroupSchema.safeParse({
      conditions: [{ provider: 'github', check: 'approvals', operator: 'gte', value: 2 }],
    });
    expect(result.success).toBe(false);
  });

  it('rejects null', () => {
    const result = policyConditionGroupSchema.safeParse(null);
    expect(result.success).toBe(false);
  });

  it('rejects undefined', () => {
    const result = policyConditionGroupSchema.safeParse(undefined);
    expect(result.success).toBe(false);
  });

  it('rejects string input', () => {
    const result = policyConditionGroupSchema.safeParse('not valid');
    expect(result.success).toBe(false);
  });

  it('rejects empty conditions array', () => {
    const result = policyConditionGroupSchema.safeParse({
      logic: 'and',
      conditions: [],
    });
    expect(result.success).toBe(false);
  });

  it('rejects invalid operator', () => {
    const result = policyConditionGroupSchema.safeParse({
      logic: 'and',
      conditions: [{ provider: 'github', check: 'x', operator: 'invalid' }],
    });
    expect(result.success).toBe(false);
  });

  it('rejects object that looks nothing like conditions', () => {
    const result = policyConditionGroupSchema.safeParse({ broken: true });
    expect(result.success).toBe(false);
  });
});
