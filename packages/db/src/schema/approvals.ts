import { pgTable, uuid, varchar, text, jsonb, timestamp, index, integer } from 'drizzle-orm/pg-core';
import type { RuleSnapshot } from '@tinyops/shared';
import { users } from './users';
import { organizations } from './organizations';
import { rules } from './rules';

export const approvals = pgTable(
  'approvals',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: uuid('org_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    ruleId: uuid('rule_id')
      .references(() => rules.id, { onDelete: 'cascade' })
      .notNull(),
    requestedBy: uuid('requested_by')
      .references(() => users.id, { onDelete: 'set null' }),
    actionType: varchar('action_type', { length: 30 }).notNull(),
    status: varchar('status', { length: 50 }).notNull().default('pending'),
    notes: text('notes'),
    ruleSnapshot: jsonb('rule_snapshot').$type<RuleSnapshot | null>(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow(),
    resolvedAt: timestamp('resolved_at', { withTimezone: true }),
    resolvedBy: uuid('resolved_by').references(() => users.id, { onDelete: 'set null' }),
    executedAt: timestamp('executed_at', { withTimezone: true }),
    retryCount: integer('retry_count').notNull().default(0),
    lastRetryAt: timestamp('last_retry_at', { withTimezone: true }),
    lastError: text('last_error'),
    notificationStatus: jsonb('notification_status').$type<{
      delivered: number;
      failed: number;
      failedRecipients?: string[];
      sentAt: string;
    }>(),
  },
  (table) => [
    index('idx_approvals_org').on(table.orgId),
    index('idx_approvals_org_status').on(table.orgId, table.status),
    index('idx_approvals_rule').on(table.ruleId),
    // idx_approvals_pending_expires is a partial index (WHERE status='pending')
    // managed via raw SQL migration 0031, not expressible in Drizzle's index API.
  ],
);

export const approvalResponses = pgTable(
  'approval_responses',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    approvalId: uuid('approval_id')
      .references(() => approvals.id, { onDelete: 'cascade' })
      .notNull(),
    responderId: uuid('responder_id')
      .references(() => users.id, { onDelete: 'set null' }),
    decision: varchar('decision', { length: 20 }).notNull(),
    comment: text('comment'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow(),
  },
  (table) => [
    index('idx_approval_responses_approval').on(table.approvalId),
  ],
);
