import { pgTable, uuid, varchar, jsonb, timestamp, index } from 'drizzle-orm/pg-core';
import { users } from './users';
import { organizations } from './organizations';

export const auditEvents = pgTable(
  'audit_events',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: uuid('org_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    actorId: uuid('actor_id')
      .references(() => users.id, { onDelete: 'set null' }),
    action: varchar('action', { length: 100 }).notNull(),
    resourceType: varchar('resource_type', { length: 30 }).notNull(),
    resourceId: uuid('resource_id'),
    resourceName: varchar('resource_name', { length: 255 }),
    metadata: jsonb('metadata'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow(),
  },
  (table) => [
    index('idx_audit_events_org').on(table.orgId),
    index('idx_audit_events_org_created').on(table.orgId, table.createdAt),
    index('idx_audit_events_actor').on(table.actorId),
    index('idx_audit_events_resource').on(table.resourceType, table.resourceId),
  ],
);
