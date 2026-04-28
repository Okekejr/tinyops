import { pgTable, uuid, jsonb, varchar, text, timestamp, index } from 'drizzle-orm/pg-core';

export const failedAuditEvents = pgTable(
  'failed_audit_events',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: uuid('org_id').notNull(),
    payload: jsonb('payload').notNull(),
    errorMessage: varchar('error_message', { length: 1000 }).notNull(),
    errorStack: text('error_stack'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow(),
  },
  (table) => [
    index('idx_failed_audit_events_org_created').on(table.orgId, table.createdAt),
  ],
);
