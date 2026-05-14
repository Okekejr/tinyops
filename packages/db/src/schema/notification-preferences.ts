import { pgTable, uuid, varchar, boolean, timestamp, uniqueIndex } from 'drizzle-orm/pg-core';
import { users } from './users';
import { organizations } from './organizations';

export const notificationPreferences = pgTable(
  'notification_preferences',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    orgId: uuid('org_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    category: varchar('category', { length: 50 }).notNull(),
    emailEnabled: boolean('email_enabled').notNull().default(true),
    emailFrequency: varchar('email_frequency', { length: 20 }).notNull().default('immediate'),
    inAppEnabled: boolean('in_app_enabled').notNull().default(true),
    quietHoursEnabled: boolean('quiet_hours_enabled').notNull().default(false),
    quietHoursStart: varchar('quiet_hours_start', { length: 5 }),
    quietHoursEnd: varchar('quiet_hours_end', { length: 5 }),
    quietHoursTimezone: varchar('quiet_hours_timezone', { length: 64 }),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow(),
    updatedBy: uuid('updated_by').references(() => users.id, { onDelete: 'set null' }),
    updatedVia: varchar('updated_via', { length: 30 }).notNull().default('authenticated'),
  },
  (table) => [
    uniqueIndex('idx_notification_prefs_user_org_cat').on(
      table.userId,
      table.orgId,
      table.category,
    ),
  ],
);
