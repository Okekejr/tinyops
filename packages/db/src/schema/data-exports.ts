import {
  pgTable,
  uuid,
  varchar,
  jsonb,
  integer,
  bigint,
  timestamp,
  index,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { organizations } from './organizations';
import { users } from './users';

export const dataExports = pgTable(
  'data_exports',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: uuid('org_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    requestedBy: uuid('requested_by')
      .references(() => users.id)
      .notNull(),
    status: varchar('status', { length: 20 }).notNull().default('pending'),
    includes: jsonb('includes').$type<string[]>().notNull(),
    progress: integer('progress').default(0).notNull(),
    currentStep: varchar('current_step', { length: 50 }),
    fileKey: varchar('file_key', { length: 500 }),
    fileSize: bigint('file_size', { mode: 'number' }),
    fileName: varchar('file_name', { length: 255 }),
    expiresAt: timestamp('expires_at', { withTimezone: true }),
    error: varchar('error', { length: 500 }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow(),
    completedAt: timestamp('completed_at', { withTimezone: true }),
  },
  (table) => [
    index('idx_data_exports_org_status').on(table.orgId, table.status),
    index('idx_data_exports_org_created').on(table.orgId, table.createdAt),
    uniqueIndex('idx_data_exports_active_per_org')
      .on(table.orgId)
      .where(sql`status IN ('pending', 'processing')`),
  ],
);
