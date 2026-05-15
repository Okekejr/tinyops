import { pgTable, uuid, varchar, text, timestamp, integer, index, jsonb } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { organizations } from './organizations';
import { users } from './users';

export const apiKeys = pgTable(
  'api_keys',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: uuid('org_id').references(() => organizations.id, { onDelete: 'cascade' }).notNull(),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    name: varchar('name', { length: 100 }).notNull(),
    description: text('description'),
    prefix: varchar('prefix', { length: 12 }).notNull(),
    keyHash: varchar('key_hash', { length: 128 }).notNull(),
    scope: varchar('scope', { length: 10 }).notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }),
    lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    rateLimit: integer('rate_limit'),
    metadata: jsonb('metadata').$type<{ clientName?: string; createdVia?: string }>(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow(),
  },
  (table) => [
    index('idx_api_keys_org').on(table.orgId),
    index('idx_api_keys_hash').on(table.keyHash),
    index('idx_api_keys_prefix').on(table.prefix),
    index('idx_api_keys_org_active')
      .on(table.orgId)
      .where(sql`${table.revokedAt} IS NULL`),
  ],
);
