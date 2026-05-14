import { describe, it, expect } from 'vitest';
import { policyConditionGroupSchema, policyConditionSchema } from './policy-schema';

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

describe('policyConditionSchema glob validation', () => {
  it('rejects matches operator with value > 200 chars', () => {
    const result = policyConditionSchema.safeParse({
      provider: 'github',
      check: 'pr.files',
      operator: 'matches',
      value: '*'.repeat(201),
    });
    expect(result.success).toBe(false);
  });

  it('rejects any_match operator with undefined value', () => {
    const result = policyConditionSchema.safeParse({
      provider: 'github',
      check: 'pr.files',
      operator: 'any_match',
    });
    expect(result.success).toBe(false);
  });

  it('accepts valid glob pattern', () => {
    const result = policyConditionSchema.safeParse({
      provider: 'github',
      check: 'pr.files',
      operator: 'none_match',
      value: '*.test.*',
    });
    expect(result.success).toBe(true);
  });

  it('does not apply glob limits to non-glob operators', () => {
    const result = policyConditionSchema.safeParse({
      provider: 'github',
      check: 'pr.files',
      operator: 'contains',
      value: '*'.repeat(300),
    });
    expect(result.success).toBe(true);
  });
});
