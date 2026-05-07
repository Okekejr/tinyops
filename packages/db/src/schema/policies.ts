import {
  pgTable,
  uuid,
  varchar,
  text,
  jsonb,
  boolean,
  integer,
  timestamp,
  index,
  unique,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import type { PolicyConditionGroup } from '@tinyops/shared';
import { organizations } from './organizations';

export const policies = pgTable(
  'policies',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: uuid('org_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    name: varchar('name', { length: 255 }).notNull(),
    slug: varchar('slug', { length: 255 }).notNull(),
    description: text('description'),
    type: varchar('type', { length: 20 }).notNull(),
    enforcementLevel: varchar('enforcement_level', { length: 20 }).notNull().default('advisory'),
    errorBehavior: varchar('error_behavior', { length: 20 }).notNull().default('auto_pass'),
    conditions: jsonb('conditions').$type<PolicyConditionGroup>().notNull(),
    repos: jsonb('repos').notNull().default(sql`'[]'::jsonb`),
    message: text('message'),
    templateId: varchar('template_id', { length: 64 }),
    isActive: boolean('is_active').default(true),
    advisoryStartedAt: timestamp('advisory_started_at', { withTimezone: true }),
    evaluationCount: integer('evaluation_count').default(0),
    passCount: integer('pass_count').default(0),
    failCount: integer('fail_count').default(0),
    errorCount: integer('error_count').default(0).notNull(),
    lastEvaluatedAt: timestamp('last_evaluated_at', { withTimezone: true }),
    circuitBreakerTrippedAt: timestamp('circuit_breaker_tripped_at', { withTimezone: true }),
    circuitBreakerTripCount: integer('circuit_breaker_trip_count').default(0).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow(),
  },
  (table) => [
    index('idx_policies_org_id').on(table.orgId),
    index('idx_policies_org_active')
      .on(table.orgId, table.isActive)
      .where(sql`${table.isActive} = true`),
    unique('uq_policies_org_slug').on(table.orgId, table.slug),
  ],
);
