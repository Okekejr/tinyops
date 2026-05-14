import { pgTable, uuid, varchar, text, timestamp, index } from 'drizzle-orm/pg-core';
import { users } from './users';
import { organizations } from './organizations';

export const notifications = pgTable(
  'notifications',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    orgId: uuid('org_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    category: varchar('category', { length: 50 }).notNull(),
    title: varchar('title', { length: 255 }).notNull(),
    body: text('body').notNull(),
    actionUrl: text('action_url'),
    resourceType: varchar('resource_type', { length: 50 }),
    resourceId: varchar('resource_id', { length: 255 }),
    severity: varchar('severity', { length: 20 }).notNull().default('info'),
    reason: varchar('reason', { length: 255 }),
    readAt: timestamp('read_at', { withTimezone: true }),
    emailSentAt: timestamp('email_sent_at', { withTimezone: true }),
    emailMessageId: varchar('email_message_id', { length: 255 }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('idx_notifications_user_org_read').on(table.userId, table.orgId, table.readAt),
    index('idx_notifications_user_org_cat_created').on(
      table.userId, table.orgId, table.category, table.createdAt,
    ),
    index('idx_notifications_org_cat_resource_created').on(
      table.orgId, table.category, table.resourceId, table.createdAt,
    ),
    index('idx_notifications_user_created').on(table.userId, table.createdAt),
    index('idx_notifications_user_org_email_sent').on(
      table.userId,
      table.orgId,
      table.emailSentAt,
    ),
  ],
);
