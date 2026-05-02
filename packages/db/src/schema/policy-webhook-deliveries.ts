import {
  pgTable,
  uuid,
  varchar,
  jsonb,
  timestamp,
  integer,
  index,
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
  ],
);
