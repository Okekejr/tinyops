import { pgTable, uuid, varchar, text, timestamp, integer, index, jsonb } from 'drizzle-orm/pg-core';
import { organizations } from './organizations';

export const failedOperations = pgTable(
  'failed_operations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: uuid('org_id').references(() => organizations.id, { onDelete: 'cascade' }).notNull(),
    category: varchar('category', { length: 50 }).notNull(),
    operation: varchar('operation', { length: 100 }).notNull(),
    severity: varchar('severity', { length: 20 }).notNull().default('warning'),
    title: varchar('title', { length: 255 }).notNull(),
    detail: text('detail'),
    context: jsonb('context').$type<Record<string, unknown>>(),
    retryable: varchar('retryable', { length: 10 }).notNull().default('yes'),
    status: varchar('status', { length: 20 }).notNull().default('open'),
    resolvedAt: timestamp('resolved_at', { withTimezone: true }),
    resolvedBy: varchar('resolved_by', { length: 50 }),
    retryCount: integer('retry_count').notNull().default(0),
    lastRetryAt: timestamp('last_retry_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('idx_failed_ops_org_status').on(table.orgId, table.status),
    index('idx_failed_ops_org_category').on(table.orgId, table.category),
    index('idx_failed_ops_created').on(table.createdAt),
  ],
);
