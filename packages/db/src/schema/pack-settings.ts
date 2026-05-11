import {
  pgTable,
  uuid,
  varchar,
  jsonb,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import { organizations } from './organizations';

export const packSettings = pgTable(
  'pack_settings',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: uuid('org_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    packId: varchar('pack_id', { length: 100 }).notNull(),
    config: jsonb('config').notNull().default({}).$type<Record<string, unknown>>(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow(),
  },
  (table) => [
    uniqueIndex('idx_pack_settings_org_pack').on(table.orgId, table.packId),
  ],
);
