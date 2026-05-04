import {
  pgTable,
  uuid,
  varchar,
  text,
  integer,
  timestamp,
  index,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import { eq } from 'drizzle-orm';
import { organizations } from './organizations';
import { policies } from './policies';
import { policyEvaluations } from './policy-evaluations';
import { users } from './users';

export const policyOverrides = pgTable(
  'policy_overrides',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: uuid('org_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    policyId: uuid('policy_id')
      .references(() => policies.id, { onDelete: 'cascade' })
      .notNull(),
    evaluationId: uuid('evaluation_id')
      .references(() => policyEvaluations.id)
      .notNull(),
    repo: varchar('repo', { length: 255 }).notNull(),
    prNumber: integer('pr_number').notNull(),
    sha: varchar('sha', { length: 40 }).notNull(),
    requestedBy: uuid('requested_by')
      .references(() => users.id, { onDelete: 'set null' }),
    requestReason: text('request_reason').notNull(),
    status: varchar('status', { length: 20 }).notNull().default('pending'),
    approvedBy: uuid('approved_by').references(() => users.id, { onDelete: 'set null' }),
    approvalReason: text('approval_reason'),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow(),
    resolvedAt: timestamp('resolved_at', { withTimezone: true }),
  },
  (table) => [
    index('idx_policy_overrides_org').on(table.orgId),
    index('idx_policy_overrides_policy').on(table.policyId),
    index('idx_policy_overrides_status').on(table.status),
    uniqueIndex('idx_policy_overrides_pending_unique')
      .on(table.evaluationId, table.orgId)
      .where(eq(table.status, 'pending')),
  ],
);
