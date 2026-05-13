import { describe, it, expect } from 'vitest';

describe('Stripe metadata orgId extraction (behavioral contract)', () => {
  function extractOrgId(event: { data: { object: unknown } }): string | null {
    const obj = event.data.object as unknown as Record<string, unknown>;
    if (obj.metadata && typeof obj.metadata === 'object') {
      const orgId = (obj.metadata as Record<string, string>).orgId;
      if (orgId) return orgId;
    }
    return null;
  }

  it('extracts orgId from checkout.session.completed metadata', () => {
    const event = {
      data: { object: { metadata: { orgId: 'org_123' }, customer: 'cus_abc' } },
    };
    expect(extractOrgId(event)).toBe('org_123');
  });

  it('extracts orgId from subscription event metadata', () => {
    const event = {
      data: { object: { metadata: { orgId: 'org_456', plan: 'pro' } } },
    };
    expect(extractOrgId(event)).toBe('org_456');
  });

  it('returns null when metadata is missing', () => {
    const event = { data: { object: { customer: 'cus_abc' } } };
    expect(extractOrgId(event)).toBeNull();
  });

  it('returns null when metadata has no orgId', () => {
    const event = { data: { object: { metadata: { plan: 'pro' } } } };
    expect(extractOrgId(event)).toBeNull();
  });

  it('returns null when metadata is not an object', () => {
    const event = { data: { object: { metadata: 'string' } } };
    expect(extractOrgId(event)).toBeNull();
  });

  it('returns null when orgId is empty string', () => {
    const event = { data: { object: { metadata: { orgId: '' } } } };
    expect(extractOrgId(event)).toBeNull();
  });
});
