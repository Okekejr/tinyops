import { pgTable, uuid, varchar, timestamp, text, integer, index } from 'drizzle-orm/pg-core';
import { organizations } from './organizations';

export const notificationDeliveryLog = pgTable(
  'notification_delivery_log',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: uuid('org_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    triggerType: varchar('trigger_type', { length: 50 }).notNull(),
    category: varchar('category', { length: 50 }).notNull(),
    title: varchar('title', { length: 255 }).notNull(),
    resourceType: varchar('resource_type', { length: 50 }),
    resourceId: varchar('resource_id', { length: 255 }),
    status: varchar('status', { length: 20 }).notNull().default('sent'),
    errorMessage: text('error_message'),
    recipientCount: integer('recipient_count'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('idx_delivery_log_org_created').on(table.orgId, table.createdAt),
    index('idx_delivery_log_org_trigger').on(table.orgId, table.triggerType, table.createdAt),
    index('idx_delivery_log_org_resource').on(table.orgId, table.resourceType, table.resourceId),
  ],
);
