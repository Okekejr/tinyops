export function buildOrganization(overrides: Record<string, unknown> = {}) {
  return {
    id: 'org-1',
    name: 'Test Org',
    slug: 'test-org',
    ownerId: 'user-owner',
    plan: 'pro',
    stripeCustomerId: null,
    stripeSubscriptionId: null,
    paymentStatus: 'active',
    timezone: 'UTC',
    policyWebhookSecret: null,
    previousPolicyWebhookSecret: null,
    previousPolicySecretExpiresAt: null,
    policySecretConfiguredAt: null,
    policySignatureEnforcedAt: null,
    notificationPreferences: {},
    avatarUrl: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}
