import {
  pgTable,
  uuid,
  varchar,
  jsonb,
  boolean,
  text,
  integer,
  timestamp,
  index,
} from 'drizzle-orm/pg-core';
import type { ConditionEvalResult } from '@tinyops/shared';
import { policies } from './policies';
import { organizations } from './organizations';

export const policyEvaluations = pgTable(
  'policy_evaluations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: uuid('org_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    policyId: uuid('policy_id')
      .references(() => policies.id, { onDelete: 'cascade' })
      .notNull(),
    repo: varchar('repo', { length: 255 }).notNull(),
    prNumber: integer('pr_number').notNull(),
    sha: varchar('sha', { length: 40 }).notNull(),
    passed: boolean('passed').notNull(),
    status: varchar('status', { length: 20 }).notNull().default('evaluated'),
    enforcementLevel: varchar('enforcement_level', { length: 20 }).notNull(),
    conditionResults: jsonb('condition_results').$type<ConditionEvalResult[]>().notNull(),
    statusPosted: varchar('status_posted', { length: 20 }),
    violationMessage: text('violation_message'),
    errorMessage: text('error_message'),
    overrideBy: uuid('override_by'),
    overrideReason: text('override_reason'),
    durationMs: integer('duration_ms'),
    evaluatedAt: timestamp('evaluated_at', { withTimezone: true }).defaultNow(),
  },
  (table) => [
    index('idx_policy_evals_org').on(table.orgId),
    index('idx_policy_evals_policy').on(table.policyId),
    index('idx_policy_evals_repo_pr').on(table.repo, table.prNumber),
    index('idx_policy_evals_sha').on(table.sha),
    index('idx_policy_evals_policy_time').on(table.policyId, table.evaluatedAt),
    index('idx_policy_evals_status').on(table.policyId, table.status),
  ],
);
