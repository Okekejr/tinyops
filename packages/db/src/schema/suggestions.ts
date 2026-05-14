import {
  pgTable,
  uuid,
  varchar,
  text,
  integer,
  jsonb,
  timestamp,
  index,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import { organizations } from './organizations';
import { rules } from './rules';
import { users } from './users';

export interface SuggestionEvidenceDB {
  metric: string;
  value: number | Record<string, unknown>;
  total: number;
  timeframe: string;
  scannedAt: string;
  sourceUrl?: string;
}

export interface SuggestedRuleConfigDB {
  name: string;
  triggerType: 'webhook' | 'schedule' | 'poll';
  triggerConfig: Record<string, unknown>;
  conditionConfig: Record<string, unknown>;
  actionConfig: Record<string, unknown>;
  targetRepos: string[];
  defaultMode: 'shadow';
}

export const suggestions = pgTable(
  'suggestions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: uuid('org_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    source: varchar('source', { length: 20 }).notNull(),
    trigger: varchar('trigger', { length: 20 }).notNull(),
    category: varchar('category', { length: 30 }).notNull(),
    title: varchar('title', { length: 255 }).notNull(),
    description: text('description'),
    reason: text('reason').notNull(),
    confidence: integer('confidence').notNull(),
    confidenceReason: varchar('confidence_reason', { length: 500 }),
    dataPoints: jsonb('data_points').$type<Record<string, unknown>>(),
    evidence: jsonb('evidence').$type<SuggestionEvidenceDB>(),
    suggestedRule: jsonb('suggested_rule').$type<SuggestedRuleConfigDB>(),
    status: varchar('status', { length: 20 }).notNull().default('active'),
    dismissedAt: timestamp('dismissed_at', { withTimezone: true }),
    dismissedBy: uuid('dismissed_by').references(() => users.id),
    dismissReason: varchar('dismiss_reason', { length: 50 }),
    snoozedUntil: timestamp('snoozed_until', { withTimezone: true }),
    acceptedRuleId: uuid('accepted_rule_id').references(() => rules.id, { onDelete: 'set null' }),
    acceptedBy: uuid('accepted_by').references(() => users.id),
    acceptedAt: timestamp('accepted_at', { withTimezone: true }),
    deduplicationKey: varchar('deduplication_key', { length: 255 }).notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('idx_suggestions_org_status').on(table.orgId, table.status),
    index('idx_suggestions_org_source').on(table.orgId, table.source),
    index('idx_suggestions_expires').on(table.expiresAt),
    index('idx_suggestions_snoozed_until').on(table.snoozedUntil),
    index('idx_suggestions_accepted_rule').on(table.acceptedRuleId),
    uniqueIndex('idx_suggestions_dedup').on(table.orgId, table.deduplicationKey),
  ],
);
