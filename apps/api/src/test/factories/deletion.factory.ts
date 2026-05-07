export function buildDeletionRequest(overrides: Record<string, unknown> = {}) {
  return {
    id: 'del-req-1',
    entityType: 'organization',
    entityId: 'org-1',
    entityName: 'Test Org',
    requestedBy: 'user-1',
    status: 'pending',
    reason: 'no-longer-needed',
    reasonDetail: null,
    requestedAt: new Date('2026-05-01T10:00:00Z'),
    scheduledFor: new Date('2026-06-01T04:00:00Z'),
    completedAt: null,
    cancelledAt: null,
    ...overrides,
  };
}

export function buildPendingDeletionOrg(overrides: Record<string, unknown> = {}) {
  return {
    id: 'org-1',
    name: 'Test Org',
    slug: 'test-org',
    ownerId: 'user-1',
    plan: 'pro',
    stripeCustomerId: 'cus_123',
    stripeSubscriptionId: 'sub_123',
    paymentStatus: 'active',
    timezone: 'UTC',
    deletionStatus: 'pending_deletion',
    deletionRequestedAt: new Date('2026-05-01T10:00:00Z'),
    deletionScheduledFor: new Date('2026-06-01T04:00:00Z'),
    deletionRequestedBy: 'user-1',
    deletionReason: 'no-longer-needed',
    deletionReasonDetail: null,
    createdAt: new Date('2026-01-01T00:00:00Z'),
    updatedAt: new Date('2026-05-01T10:00:00Z'),
    ...overrides,
  };
}
