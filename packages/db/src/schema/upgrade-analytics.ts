import { pgTable, uuid, varchar, jsonb, timestamp, index } from 'drizzle-orm/pg-core';
import { organizations } from './organizations';
import { users } from './users';

export const upgradeAnalytics = pgTable('upgrade_analytics', {
  id: uuid('id').primaryKey().defaultRandom(),
  orgId: uuid('org_id')
    .notNull()
    .references(() => organizations.id, { onDelete: 'cascade' }),
  userId: uuid('user_id')
    .references(() => users.id, { onDelete: 'set null' }),
  eventType: varchar('event_type', { length: 50 }).notNull(),
  resource: varchar('resource', { length: 30 }),
  location: varchar('location', { length: 100 }),
  plan: varchar('plan', { length: 20 }),
  metadata: jsonb('metadata').$type<Record<string, string>>().default({}),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index('idx_upgrade_analytics_org_created').on(table.orgId, table.createdAt),
  index('idx_upgrade_analytics_type_created').on(table.eventType, table.createdAt),
]);
