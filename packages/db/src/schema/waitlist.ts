import { pgTable, uuid, varchar, timestamp, index, uniqueIndex } from 'drizzle-orm/pg-core';

export const waitlist = pgTable(
  'waitlist',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    email: varchar('email', { length: 320 }).notNull().unique(),
    name: varchar('name', { length: 255 }),
    source: varchar('source', { length: 128 }),
    unsubscribeToken: varchar('unsubscribe_token', { length: 64 }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('idx_waitlist_created_at').on(table.createdAt),
    index('idx_waitlist_source').on(table.source),
    uniqueIndex('idx_waitlist_unsub_token').on(table.unsubscribeToken),
  ],
);
