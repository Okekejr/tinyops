import { pgTable, uuid, varchar, text, timestamp, index } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';

export const users = pgTable(
  'users',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    email: varchar('email', { length: 255 }).unique().notNull(),
    passwordHash: varchar('password_hash', { length: 255 }),
    name: varchar('name', { length: 255 }),
    avatarUrl: text('avatar_url'),
    githubId: varchar('github_id', { length: 100 }).unique(),
    emailBouncedAt: timestamp('email_bounced_at', { withTimezone: true }),
    emailSuppressionReason: varchar('email_suppression_reason', { length: 50 }),
    deletionStatus: varchar('deletion_status', { length: 20 }).default('active').notNull(),
    deletionRequestedAt: timestamp('deletion_requested_at', { withTimezone: true }),
    deletionScheduledFor: timestamp('deletion_scheduled_for', { withTimezone: true }),
    deletionConfirmToken: varchar('deletion_confirm_token', { length: 64 }),
    deletionConfirmTokenExpiresAt: timestamp('deletion_confirm_token_expires_at', { withTimezone: true }),
    tokenInvalidatedAt: timestamp('token_invalidated_at', { withTimezone: true }),
    onboardedAt: timestamp('onboarded_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow(),
  },
  (table) => [
    index('idx_users_deletion_confirm_token')
      .on(table.deletionConfirmToken)
      .where(sql`deletion_confirm_token IS NOT NULL`),
  ],
);
