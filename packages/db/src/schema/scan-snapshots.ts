import {
  pgTable,
  uuid,
  varchar,
  jsonb,
  timestamp,
  index,
} from 'drizzle-orm/pg-core';
import { organizations } from './organizations';

export const scanSnapshots = pgTable(
  'scan_snapshots',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: uuid('org_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    provider: varchar('provider', { length: 20 }).notNull(),
    metric: varchar('metric', { length: 64 }).notNull(),
    value: jsonb('value').$type<Record<string, unknown> | number | string>().notNull(),
    scannedAt: timestamp('scanned_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('idx_snapshots_org_provider_metric').on(table.orgId, table.provider, table.metric),
  ],
);
