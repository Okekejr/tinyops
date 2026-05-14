import { describe, it, expect } from 'vitest';
import { acceptInvitationSchema, transferOwnershipSchema, updateApprovalSettingsSchema, invitationStatusSchema, activityCategorySchema } from './team-schema';

describe('acceptInvitationSchema', () => {
  const validToken = 'a'.repeat(64);

  it('accepts valid 64-char hex token', () => {
    expect(acceptInvitationSchema.parse({ token: validToken })).toEqual({ token: validToken });
  });

  it('rejects empty string', () => {
    const result = acceptInvitationSchema.safeParse({ token: '' });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0].message).toContain('incomplete');
    }
  });

  it('rejects wrong-length hex', () => {
    const result = acceptInvitationSchema.safeParse({ token: 'a'.repeat(32) });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0].message).toContain('invalid');
    }
  });

  it('rejects non-hex characters', () => {
    const result = acceptInvitationSchema.safeParse({ token: 'z'.repeat(64) });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0].message).toContain('invalid');
    }
  });

  it('rejects missing token field', () => {
    const result = acceptInvitationSchema.safeParse({});
    expect(result.success).toBe(false);
  });
});

describe('transferOwnershipSchema', () => {
  it('accepts valid UUID', () => {
    const uuid = '550e8400-e29b-41d4-a716-446655440000';
    expect(transferOwnershipSchema.parse({ newOwnerId: uuid })).toEqual({ newOwnerId: uuid });
  });

  it('rejects non-UUID string', () => {
    const result = transferOwnershipSchema.safeParse({ newOwnerId: 'abc123' });
    expect(result.success).toBe(false);
  });

  it('rejects empty string', () => {
    const result = transferOwnershipSchema.safeParse({ newOwnerId: '' });
    expect(result.success).toBe(false);
  });
});

describe('updateApprovalSettingsSchema', () => {
  it('accepts valid action keys', () => {
    const result = updateApprovalSettingsSchema.parse({
      requireApprovalFor: ['enable_production_rule', 'delete_rule_with_history'],
    });
    expect(result.requireApprovalFor).toHaveLength(2);
  });

  it('accepts empty array', () => {
    const result = updateApprovalSettingsSchema.parse({ requireApprovalFor: [] });
    expect(result.requireApprovalFor).toHaveLength(0);
  });

  it('rejects unknown action keys', () => {
    const result = updateApprovalSettingsSchema.safeParse({
      requireApprovalFor: ['unknown_action'],
    });
    expect(result.success).toBe(false);
  });

  it('rejects missing field', () => {
    const result = updateApprovalSettingsSchema.safeParse({});
    expect(result.success).toBe(false);
  });

  it('rejects non-array value', () => {
    const result = updateApprovalSettingsSchema.safeParse({
      requireApprovalFor: 'enable_production_rule',
    });
    expect(result.success).toBe(false);
  });
});

describe('invitationStatusSchema', () => {
  it('accepts pending', () => {
    expect(invitationStatusSchema.safeParse('pending').success).toBe(true);
  });

  it('accepts accepted', () => {
    expect(invitationStatusSchema.safeParse('accepted').success).toBe(true);
  });

  it('accepts revoked', () => {
    expect(invitationStatusSchema.safeParse('revoked').success).toBe(true);
  });

  it('rejects invalid status', () => {
    const result = invitationStatusSchema.safeParse('expired');
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0].message).toContain('pending, accepted, or revoked');
    }
  });

  it('rejects empty string', () => {
    expect(invitationStatusSchema.safeParse('').success).toBe(false);
  });
});

describe('activityCategorySchema', () => {
  it('accepts all valid categories', () => {
    for (const cat of ['team', 'policy', 'rule', 'override', 'integration', 'freeze', 'approval']) {
      expect(activityCategorySchema.safeParse(cat).success).toBe(true);
    }
  });

  it('rejects invalid category', () => {
    const result = activityCategorySchema.safeParse('billing');
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0].message).toBe('Invalid activity filter');
    }
  });

  it('rejects empty string', () => {
    expect(activityCategorySchema.safeParse('').success).toBe(false);
  });
});
