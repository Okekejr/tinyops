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
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { organizations } from './organizations';
import { users } from './users';

export const rules = pgTable(
  'rules',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: uuid('org_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    name: varchar('name', { length: 255 }).notNull(),
    description: text('description'),
    yamlSource: text('yaml_source').notNull(),
    parsedRule: jsonb('parsed_rule').notNull().$type<Record<string, unknown>>(),
    enabled: boolean('enabled').default(true),
    mode: varchar('mode', { length: 10 }).notNull().default('live'),
    shadowSuccessCount: integer('shadow_success_count').default(0),
    shadowEvaluationCount: integer('shadow_evaluation_count').default(0),
    triggerType: varchar('trigger_type', { length: 20 }).notNull(),
    triggerConfig: jsonb('trigger_config').notNull().$type<Record<string, unknown>>(),
    conditionConfig: jsonb('condition_config').$type<Record<string, unknown> | null>(),
    actionConfig: jsonb('action_config').notNull().$type<Record<string, unknown>>(),
    webhookSecret: varchar('webhook_secret', { length: 64 }),
    hmacSecret: varchar('hmac_secret', { length: 255 }),
    previousWebhookSecret: varchar('previous_webhook_secret', { length: 64 }),
    previousSecretExpiresAt: timestamp('previous_secret_expires_at', { withTimezone: true }),
    packId: varchar('pack_id', { length: 64 }),
    lastRunAt: timestamp('last_run_at', { withTimezone: true }),
    lastStatus: varchar('last_status', { length: 20 }),
    schedulerStatus: varchar('scheduler_status', { length: 30 }).default('registered').notNull(),
    lastScheduledAt: timestamp('last_scheduled_at', { withTimezone: true }),
    schedulerLastVerifiedAt: timestamp('scheduler_last_verified_at', { withTimezone: true }),
    runCount: integer('run_count').default(0),
    scheduleGuard: jsonb('schedule_guard').$type<{ duringBusinessHours?: boolean; excludeFreezeWindows?: boolean; daysOfWeek?: number[] } | null>(),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    updatedBy: uuid('updated_by').references(() => users.id, { onDelete: 'set null' }),
    source: varchar('source', { length: 20 }),
    sourceTemplateId: varchar('source_template_id', { length: 255 }),
    disabledByDowngrade: boolean('disabled_by_downgrade').default(false).notNull(),
    webhookRateLimit: integer('webhook_rate_limit'),
    previousMode: varchar('previous_mode', { length: 10 }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow(),
  },
  (table) => [
    index('idx_rules_org_id').on(table.orgId),
    index('idx_rules_org_enabled')
      .on(table.orgId, table.enabled)
      .where(sql`${table.enabled} = true`),
    index('idx_rules_org_mode')
      .on(table.orgId, table.mode)
      .where(sql`${table.mode} != 'disabled'`),
    index('idx_rules_trigger_type')
      .on(table.triggerType)
      .where(sql`${table.mode} != 'disabled'`),
    index('idx_rules_org_scheduler_status')
      .on(table.orgId, table.schedulerStatus)
      .where(sql`${table.schedulerStatus} = 'registration_failed'`),
    index('idx_rules_org_pack')
      .on(table.orgId, table.packId)
      .where(sql`pack_id IS NOT NULL`),
    index('idx_rules_pack_id')
      .on(table.packId)
      .where(sql`pack_id IS NOT NULL`),
    index('idx_rules_org_source_template')
      .on(table.orgId, table.sourceTemplateId)
      .where(sql`source_template_id IS NOT NULL`),
  ],
);
