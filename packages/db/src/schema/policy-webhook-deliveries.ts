import {
  pgTable,
  uuid,
  varchar,
  jsonb,
  timestamp,
  integer,
  index,
  text,
} from 'drizzle-orm/pg-core';
import { organizations } from './organizations';

export const policyWebhookDeliveries = pgTable(
  'policy_webhook_deliveries',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: uuid('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    status: varchar('status', { length: 20 }).notNull(),
    statusCode: integer('status_code').notNull(),
    event: varchar('event', { length: 50 }),
    action: varchar('action', { length: 50 }),
    repo: varchar('repo', { length: 255 }),
    prNumber: integer('pr_number'),
    requestHeaders: jsonb('request_headers'),
    requestBodySize: integer('request_body_size'),
    sourceIp: varchar('source_ip', { length: 45 }),
    deliveryId: varchar('delivery_id', { length: 255 }),
    rejectReason: varchar('reject_reason', { length: 255 }),
    signatureValid: varchar('signature_valid', { length: 20 }),
    evalStatus: varchar('eval_status', { length: 30 }),
    evalAttempts: integer('eval_attempts'),
    evalMaxAttempts: integer('eval_max_attempts'),
    evalLastError: text('eval_last_error'),
    evalCompletedAt: timestamp('eval_completed_at', { withTimezone: true }),
    evalNextRetryAt: timestamp('eval_next_retry_at', { withTimezone: true }),
    evalRetryHistory: jsonb('eval_retry_history'),
    commitStatusPosted: varchar('commit_status_posted', { length: 20 }),
    responseRetryAfter: integer('response_retry_after'),
    responseRateLimitRemaining: integer('response_rate_limit_remaining'),
    receivedAt: timestamp('received_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index('idx_policy_webhook_deliveries_org_id').on(table.orgId),
    index('idx_policy_webhook_deliveries_org_received').on(
      table.orgId,
      table.receivedAt,
    ),
    index('idx_policy_webhook_deliveries_eval_status').on(
      table.orgId,
      table.evalStatus,
    ),
    index('idx_policy_webhook_deliveries_received_at').on(table.receivedAt),
  ],
);
