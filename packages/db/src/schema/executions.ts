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
import { organizations } from './organizations';
import { rules } from './rules';

export const executions = pgTable(
  'executions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: uuid('org_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    ruleId: uuid('rule_id')
      .references(() => rules.id, { onDelete: 'cascade' })
      .notNull(),
    idempotencyKey: varchar('idempotency_key', { length: 255 }).unique(),
    status: varchar('status', { length: 20 }).notNull(),
    mode: varchar('mode', { length: 10 }).notNull().default('live'),
    triggerData: jsonb('trigger_data'),
    conditionResult: boolean('condition_result'),
    conditionData: jsonb('condition_data'),
    actionResult: jsonb('action_result'),
    error: text('error'),
    durationMs: integer('duration_ms'),
    startedAt: timestamp('started_at', { withTimezone: true }).defaultNow(),
    completedAt: timestamp('completed_at', { withTimezone: true }),
  },
  (table) => [
    index('idx_executions_org_id').on(table.orgId),
    index('idx_executions_rule_id').on(table.ruleId),
    index('idx_executions_org_started').on(table.orgId, table.startedAt),
    index('idx_executions_org_status_started').on(
      table.orgId,
      table.status,
      table.startedAt,
    ),
    index('idx_executions_org_mode_started').on(
      table.orgId,
      table.mode,
      table.startedAt,
    ),
    index('idx_executions_org_rule_started').on(
      table.orgId,
      table.ruleId,
      table.startedAt,
    ),
  ],
);
