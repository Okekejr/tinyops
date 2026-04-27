import {
  pgTable,
  uuid,
  varchar,
  jsonb,
  timestamp,
  integer,
  index,
} from 'drizzle-orm/pg-core';
import { rules } from './rules';

export const webhookDeliveries = pgTable(
  'webhook_deliveries',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ruleId: uuid('rule_id')
      .notNull()
      .references(() => rules.id, { onDelete: 'cascade' }),
    status: varchar('status', { length: 20 }).notNull(),
    statusCode: integer('status_code').notNull(),
    requestHeaders: jsonb('request_headers'),
    requestBody: jsonb('request_body'),
    requestBodySize: integer('request_body_size'),
    sourceIp: varchar('source_ip', { length: 45 }),
    requestId: varchar('request_id', { length: 255 }),
    rejectReason: varchar('reject_reason', { length: 255 }),
    executionId: uuid('execution_id'),
    receivedAt: timestamp('received_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index('idx_webhook_deliveries_rule_id').on(table.ruleId),
    index('idx_webhook_deliveries_rule_received').on(
      table.ruleId,
      table.receivedAt,
    ),
  ],
);
