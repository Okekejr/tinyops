import { pgTable, uuid, varchar, timestamp, integer, index, jsonb, uniqueIndex } from 'drizzle-orm/pg-core';
import { users } from './users';
import { organizations } from './organizations';

export const LIFECYCLE_STATUS = {
  PENDING: 'pending',
  SENT: 'sent',
  SKIPPED: 'skipped',
  CANCELLED: 'cancelled',
  RESCHEDULED: 'rescheduled',
} as const;

export type LifecycleStatus = (typeof LIFECYCLE_STATUS)[keyof typeof LIFECYCLE_STATUS];

export const lifecycleEmails = pgTable(
  'lifecycle_emails',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: uuid('org_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    userId: uuid('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    sequenceDay: integer('sequence_day').notNull(),
    status: varchar('status', { length: 20 }).notNull().default('pending'),
    variant: varchar('variant', { length: 50 }),
    skipReason: varchar('skip_reason', { length: 100 }),
    sentAt: timestamp('sent_at', { withTimezone: true }),
    openedAt: timestamp('opened_at', { withTimezone: true }),
    clickedAt: timestamp('clicked_at', { withTimezone: true }),
    scheduledFor: timestamp('scheduled_for', { withTimezone: true }).notNull(),
    jobId: varchar('job_id', { length: 100 }),
    metadata: jsonb('metadata').$type<Record<string, unknown>>(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('idx_lifecycle_emails_org_user_day').on(table.orgId, table.userId, table.sequenceDay),
    index('idx_lifecycle_emails_status').on(table.status),
    index('idx_lifecycle_emails_job_id').on(table.jobId),
    index('idx_lifecycle_emails_pending_no_job').on(table.orgId, table.status),
  ],
);
