import { pgTable, uuid, varchar, text, integer, timestamp, uniqueIndex, index, jsonb } from 'drizzle-orm/pg-core';
import { users } from './users';

export const organizations = pgTable('organizations', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: varchar('name', { length: 255 }).notNull(),
  slug: varchar('slug', { length: 100 }).unique().notNull(),
  ownerId: uuid('owner_id')
    .references(() => users.id)
    .notNull(),
  plan: varchar('plan', { length: 20 }).default('free').notNull(),
  stripeCustomerId: varchar('stripe_customer_id', { length: 255 }),
  stripeSubscriptionId: varchar('stripe_subscription_id', { length: 255 }),
  paymentStatus: varchar('payment_status', { length: 20 }).default('active').notNull(),
  paymentFailedAt: timestamp('payment_failed_at', { withTimezone: true }),
  paymentFailAttempts: integer('payment_fail_attempts').default(0).notNull(),
  downgradeNotifiedAt: timestamp('downgrade_notified_at', { withTimezone: true }),
  timezone: varchar('timezone', { length: 64 }).notNull().default('UTC'),
  approvalSettings: jsonb('approval_settings').$type<{ requireApproval?: boolean; approvalActions?: string[]; expiryHours?: number } | null>(),
  notificationPreferences: jsonb('notification_preferences').default({}).$type<Record<string, unknown>>(),
  githubAvatarUrl: text('github_avatar_url'),
  avatarUrl: text('avatar_url'),
  policyWebhookSecret: text('policy_webhook_secret'),
  previousPolicyWebhookSecret: text('previous_policy_webhook_secret'),
  previousPolicySecretExpiresAt: timestamp('previous_policy_secret_expires_at', { withTimezone: true }),
  policySecretConfiguredAt: timestamp('policy_secret_configured_at', { withTimezone: true }),
  policySignatureEnforcedAt: timestamp('policy_signature_enforced_at', { withTimezone: true }),
  prHealthDegradedAt: timestamp('pr_health_degraded_at', { withTimezone: true }),
  prHealthDegradedReason: text('pr_health_degraded_reason'),
  prHealthDegradedTargetRepo: varchar('pr_health_degraded_target_repo', { length: 255 }),
  prHealthRecoveryAttempts: integer('pr_health_recovery_attempts').default(0).notNull(),
  prHealthLastRecoveryAt: timestamp('pr_health_last_recovery_at', { withTimezone: true }),
  policyAlertConfig: jsonb('policy_alert_config').$type<{
    failureThreshold: number;
    commitStatusOnFailure: boolean;
    escalationThreshold: number;
  }>(),
  securityAlertConfig: jsonb('security_alert_config').$type<{
    enabled: boolean;
    tokenRejectionThreshold: number;
    notifyRoles: ('owner' | 'admin')[];
    alertCooldownHours: number;
  }>(),
  trialEndsAt: timestamp('trial_ends_at', { withTimezone: true }),
  rulesRestorationFailedAt: timestamp('rules_restoration_failed_at', { withTimezone: true }),
  deletionStatus: varchar('deletion_status', { length: 20 }).default('active').notNull(),
  deletionRequestedAt: timestamp('deletion_requested_at', { withTimezone: true }),
  deletionScheduledFor: timestamp('deletion_scheduled_for', { withTimezone: true }),
  deletionRequestedBy: uuid('deletion_requested_by'),
  deletionReason: varchar('deletion_reason', { length: 50 }),
  deletionReasonDetail: text('deletion_reason_detail'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow(),
}, (table) => [
  index('idx_organizations_stripe_customer_id').on(table.stripeCustomerId),
]);

export const orgMembers = pgTable(
  'org_members',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: uuid('org_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    userId: uuid('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    role: varchar('role', { length: 20 }).default('member').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow(),
  },
  (table) => [
    uniqueIndex('idx_org_members_org_user').on(table.orgId, table.userId),
  ],
);
