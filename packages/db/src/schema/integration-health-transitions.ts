import { pgTable, uuid, varchar, boolean, timestamp, index } from 'drizzle-orm/pg-core';
import { organizations } from './organizations';

export const integrationHealthTransitions = pgTable(
  'integration_health_transitions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: uuid('org_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    provider: varchar('provider', { length: 50 }).notNull(),
    fromHealthy: boolean('from_healthy').notNull(),
    toHealthy: boolean('to_healthy').notNull(),
    trigger: varchar('trigger', { length: 20 }).notNull().default('automatic'),
    notificationSent: boolean('notification_sent').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('idx_health_transitions_org_provider').on(table.orgId, table.provider, table.createdAt),
  ],
);
