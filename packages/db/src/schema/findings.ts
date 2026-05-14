import {
  pgTable,
  uuid,
  varchar,
  text,
  integer,
  timestamp,
  index,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import { organizations } from './organizations';

export const findings = pgTable(
  'findings',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: uuid('org_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    repo: varchar('repo', { length: 255 }).notNull(),
    prNumber: integer('pr_number').notNull(),
    prTitle: varchar('pr_title', { length: 500 }),
    author: varchar('author', { length: 100 }),
    rule: varchar('rule', { length: 64 }).notNull(),
    severity: varchar('severity', { length: 20 }).notNull(),
    detail: text('detail'),
    value: integer('value'),
    url: varchar('url', { length: 1000 }),
    status: varchar('status', { length: 20 }).notNull().default('active'),
    snoozedUntil: timestamp('snoozed_until', { withTimezone: true }),
    firstDetectedAt: timestamp('first_detected_at', { withTimezone: true }).notNull().defaultNow(),
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true }).notNull().defaultNow(),
    lastAlertedAt: timestamp('last_alerted_at', { withTimezone: true }),
    resolvedAt: timestamp('resolved_at', { withTimezone: true }),
  },
  (table) => [
    index('idx_findings_org_repo').on(table.orgId, table.repo),
    index('idx_findings_org_status').on(table.orgId, table.status),
    uniqueIndex('idx_findings_unique').on(table.orgId, table.repo, table.prNumber, table.rule),
    index('idx_findings_org_last_alerted').on(table.orgId, table.lastAlertedAt),
    index('idx_findings_org_repo_status').on(table.orgId, table.repo, table.status),
  ],
);
