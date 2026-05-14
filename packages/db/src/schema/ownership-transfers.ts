import { pgTable, uuid, varchar, timestamp, index } from 'drizzle-orm/pg-core';
import { organizations } from './organizations';
import { users } from './users';

export const ownershipTransfers = pgTable(
  'ownership_transfers',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: uuid('org_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    fromUserId: uuid('from_user_id')
      .references(() => users.id)
      .notNull(),
    toUserId: uuid('to_user_id')
      .references(() => users.id)
      .notNull(),
    status: varchar('status', { length: 20 }).notNull().default('completed'),
    undoToken: varchar('undo_token', { length: 64 }).unique(),
    undoExpiresAt: timestamp('undo_expires_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow(),
    undoneAt: timestamp('undone_at', { withTimezone: true }),
  },
  (table) => [
    index('idx_ownership_transfers_undo_token').on(table.undoToken),
    index('idx_ownership_transfers_org').on(table.orgId),
  ],
);
