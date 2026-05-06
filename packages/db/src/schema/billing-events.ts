import { pgTable, varchar, timestamp, uuid, jsonb, serial, index } from 'drizzle-orm/pg-core';
import { organizations } from './organizations';

export const billingEvents = pgTable('billing_events', {
  id: serial('id').primaryKey(),
  orgId: uuid('org_id')
    .notNull()
    .references(() => organizations.id, { onDelete: 'cascade' }),
  eventType: varchar('event_type', { length: 64 }).notNull(),
  description: varchar('description', { length: 512 }).notNull(),
  stripeEventId: varchar('stripe_event_id', { length: 128 }),
  metadata: jsonb('metadata').$type<Record<string, unknown>>(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
}, (table) => ({
  orgCreatedIdx: index('billing_events_org_created_idx').on(table.orgId, table.createdAt),
}));
