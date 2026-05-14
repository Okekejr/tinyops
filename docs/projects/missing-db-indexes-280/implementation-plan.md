## AI Context Summary

- **Purpose**: Add missing database indexes and wire policy webhook retention cron to fix degrading query performance
- **Use When**: Implementing issue #280 — performance fixes for frequently-queried columns
- **Key Components**: deletion-requests schema, users schema, executions schema, findings schema, policy-webhook-deliveries schema, policy webhook retention cron
- **Critical Dependencies**: Drizzle ORM migrations, BullMQ scheduler pattern, PolicyWebhookService
- **Common Patterns**: Drizzle index definitions, NestJS OnModuleInit schedulers, AppException error handling
- **Related Files**: `packages/db/src/schema/*.ts`, `apps/api/src/modules/deletion/deletion-purge.scheduler.ts`, `apps/api/src/modules/policies/policies.module.ts`

# Missing Database Indexes & Retention — Implementation Plan

**Issue**: [#280](https://github.com/Okekejr/tinyops/issues/280)
**Branch**: `fix/issue-280-missing-db-indexes`

## Skills To Be Used

- **manage-tests**: Use when implementing unit tests for the retention scheduler/processor (Phase 2)

## Overview

Add missing indexes to 4 tables and wire a retention cron for `policyWebhookDeliveries` (the table has no cleanup, unlike generic `webhookDeliveries` which is purged at 7 days in the cleanup worker).

## Current State Analysis

### Key Discoveries:

1. **`deletion_requests`** — Zero indexes defined (`packages/db/src/schema/deletion-requests.ts:4`). The purge processor queries by `(entityType, entityId, status)` at `apps/api/src/modules/deletion/deletion-purge.processor.ts:78-84,101-108`.

2. **`users.deletionConfirmToken`** — No index. Token lookup does full table scan at `apps/api/src/modules/account/account.service.ts:180`. However, error messages are already descriptive (expired vs invalid) — the consumer review finding about generic errors is already addressed in the current code.

3. **`executions`** — Has 4 indexes but none include `mode`. The API filters by mode at `apps/api/src/modules/executions/executions.service.ts:114`. Existing indexes: `(orgId)`, `(ruleId)`, `(orgId, startedAt)`, `(orgId, status, startedAt)`. The new index `(orgId, mode, startedAt)` doesn't overlap — it serves a distinct query path.

4. **`findings.lastAlertedAt`** — No index. Used in cooldown check at `apps/api/src/modules/pr-health/pr-health.service.ts:803-805`. However, the `shouldAlert` query uses the unique index `(orgId, repo, prNumber, rule)` for the WHERE clause — `lastAlertedAt` is only read from the result row, not filtered in WHERE. The actual performance issue is if we ever do a batch query filtering BY `lastAlertedAt` — adding a composite `(orgId, lastAlertedAt)` is the correct shape for future batch alerting queries.

5. **`policyWebhookDeliveries`** — Has 3 indexes but NO retention/cleanup. Unlike generic `webhookDeliveries` (purged at 7 days in `worker-main.ts:376-381`), this table grows unbounded. The `PolicyWebhookService` has no `deleteOlderThan` method — we need to add one and wire a scheduler.

6. **Generic `webhookDeliveries`** already has retention (7-day purge in `worker-main.ts` cleanup worker). This issue is specifically about `policyWebhookDeliveries` which is a separate table.

## What We're NOT Doing

- Building a "Database Health" admin UI (no user value — use Railway metrics)
- Adding user-configurable retention settings (product decision, not user setting)
- Adding skeleton loading states to execution filters (separate UX polish PR)
- Modifying the account deletion error messages (already good — discovered during research)
- Adding a `receivedAt` index on `policyWebhookDeliveries` for the retention DELETE query (the existing `idx_policy_webhook_deliveries_org_received` on `(orgId, receivedAt)` covers it, and a standalone `receivedAt` index would be needed for the global DELETE — we'll add it)
- Adding "Showing last 90 days" informational label in the policy webhook delivery log UI (follow-up UX PR — tracked separately to keep this PR focused on backend fixes)

## Implementation Approach

Single PR with two phases:
1. **Schema changes** — Add all indexes in Drizzle schema files, generate one migration
2. **Retention cron** — Add a `deleteOlderThan` method to `PolicyWebhookService`, create a scheduler following the exact pattern of `DeletionPurgeScheduler`

---

## Phase 1: Database Indexes

### Overview
Add 5 indexes across 4 schema files. Generate a single Drizzle migration.

### Implementation:

#### 1. `deletion_requests` — Add composite index for purge queries
**File**: `packages/db/src/schema/deletion-requests.ts`
**Changes**: Add index callback with `(entityType, status)` composite index

```typescript
import { pgTable, uuid, varchar, text, timestamp, index } from 'drizzle-orm/pg-core';
import { users } from './users';

export const deletionRequests = pgTable(
  'deletion_requests',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    entityType: varchar('entity_type', { length: 20 }).notNull(),
    entityId: uuid('entity_id').notNull(),
    entityName: varchar('entity_name', { length: 255 }),
    reason: varchar('reason', { length: 50 }),
    reasonDetail: text('reason_detail'),
    requestedBy: uuid('requested_by').references(() => users.id, { onDelete: 'set null' }),
    requestedAt: timestamp('requested_at', { withTimezone: true }).defaultNow().notNull(),
    scheduledFor: timestamp('scheduled_for', { withTimezone: true }).notNull(),
    completedAt: timestamp('completed_at', { withTimezone: true }),
    cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
    status: varchar('status', { length: 20 }).default('pending').notNull(),
  },
  (table) => [
    index('idx_deletion_requests_entity_status').on(table.entityType, table.status),
  ],
);
```

#### 2. `users` — Add partial index on `deletionConfirmToken`
**File**: `packages/db/src/schema/users.ts`
**Changes**: Add index callback with partial index (WHERE not null)

```typescript
import { pgTable, uuid, varchar, text, timestamp, index } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';

export const users = pgTable(
  'users',
  {
    // ... existing columns unchanged ...
  },
  (table) => [
    index('idx_users_deletion_confirm_token')
      .on(table.deletionConfirmToken)
      .where(sql`deletion_confirm_token IS NOT NULL`),
  ],
);
```

#### 3. `executions` — Add composite index for mode filter
**File**: `packages/db/src/schema/executions.ts`
**Changes**: Add one more index to the existing array. Note: Drizzle's `.on()` creates ASC indexes by default. The API query uses `ORDER BY started_at DESC` but PostgreSQL handles this efficiently via Backward Index Scan on ASC indexes — no explicit DESC definition needed at our scale.

```typescript
// Add to the existing index array:
index('idx_executions_org_mode_started').on(
  table.orgId,
  table.mode,
  table.startedAt,
),
```

#### 4. `findings` — Add index for alerting cooldown queries
**File**: `packages/db/src/schema/findings.ts`
**Changes**: Add composite index `(orgId, lastAlertedAt)` to existing array. Note: the current `shouldAlert` query uses `idx_findings_unique` for its WHERE clause and only reads `lastAlertedAt` from the result — this index is speculative insurance for future batch alerting queries. Cost is negligible (minimal write overhead on a moderate-traffic table).

```typescript
// Add to the existing index array:
index('idx_findings_org_last_alerted').on(table.orgId, table.lastAlertedAt),
```

#### 5. `policyWebhookDeliveries` — Add `receivedAt` index for retention DELETE
**File**: `packages/db/src/schema/policy-webhook-deliveries.ts`
**Changes**: Add standalone `receivedAt` index (the global DELETE doesn't filter by orgId)

```typescript
// Add to the existing index array:
index('idx_policy_webhook_deliveries_received_at').on(table.receivedAt),
```

#### 6. Generate Migration
**Command**: `pnpm --filter @tinyops/db drizzle-kit generate`

This produces a SQL migration file in `packages/db/src/migrations/` with all 5 CREATE INDEX statements.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- None needed — indexes are declarative schema definitions verified by migration generation

#### Integration Tests:
- Verify migration applies cleanly: `DATABASE_URL=... pnpm --filter @tinyops/db db:migrate`

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/db drizzle-kit generate` produces a migration file with 5 CREATE INDEX statements
- [ ] Migration applies without errors against the database
- [ ] TypeScript compilation passes (`pnpm --filter @tinyops/db tsc --noEmit`)

#### Manual Verification:
- [ ] Inspect generated SQL — confirm index names and column orders match intent
- [ ] Confirm partial index on `users.deletion_confirm_token` includes WHERE clause
- [ ] Confirm `executions` index columns are `(org_id, mode, started_at)` — ASC is correct (PostgreSQL uses Backward Index Scan for DESC queries)

---

## Phase 2: Policy Webhook Deliveries Retention Cron

### Overview
Wire a retention job that purges `policyWebhookDeliveries` older than 90 days. Follow the exact pattern of `DeletionPurgeScheduler` + `DeletionPurgeProcessor`.

### Implementation:

#### 1. Add `deleteOlderThan` method to PolicyWebhookService
**File**: `apps/api/src/modules/policies/policy-webhook.service.ts`
**Changes**: Add `lt` to the drizzle-orm import, then add batched retention method (follows `log-retention.worker.ts` pattern to avoid lock timeouts on first run with large backlog)

```typescript
// Update import at line 4:
import { eq, sql, desc, and, gte, lt, inArray } from 'drizzle-orm';

// Add method:
async deleteOlderThan(days: number): Promise<number> {
  const db = getDb();
  const threshold = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
  const BATCH_SIZE = 1000;
  let totalDeleted = 0;

  while (true) {
    const batch = await db
      .select({ id: policyWebhookDeliveries.id })
      .from(policyWebhookDeliveries)
      .where(lt(policyWebhookDeliveries.receivedAt, threshold))
      .limit(BATCH_SIZE);

    if (batch.length === 0) break;

    await db
      .delete(policyWebhookDeliveries)
      .where(inArray(policyWebhookDeliveries.id, batch.map((r) => r.id)));

    totalDeleted += batch.length;

    if (batch.length < BATCH_SIZE) break;
  }

  return totalDeleted;
}
```

This SELECT-then-DELETE batching ensures each iteration only locks ~1000 rows, preventing lock timeouts on first deployment when the entire table history (potentially 100k+ rows) needs purging. After the initial cleanup, daily runs delete near-zero rows.

#### 2. Create retention scheduler
**File**: `apps/api/src/modules/policies/policy-webhook-retention.scheduler.ts` (new)

```typescript
import { Injectable, OnModuleInit } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { logger } from '../../common/logger';

@Injectable()
export class PolicyWebhookRetentionScheduler implements OnModuleInit {
  constructor(
    @InjectQueue('policy-webhook-retention')
    private readonly retentionQueue: Queue,
  ) {}

  async onModuleInit() {
    const existing = await this.retentionQueue.getRepeatableJobs();
    for (const job of existing) {
      if (job.name === 'purge-old-policy-deliveries') {
        await this.retentionQueue.removeRepeatableByKey(job.key);
      }
    }

    await this.retentionQueue.add(
      'purge-old-policy-deliveries',
      {},
      {
        repeat: { pattern: '30 4 * * *' },
        removeOnComplete: { count: 30 },
        removeOnFail: { count: 60 },
      },
    );

    logger.info('Policy webhook retention cron registered (daily at 4:30 AM UTC)');
  }
}
```

Note: Scheduled at 4:30 AM UTC (30 minutes after the deletion purge at 4:00 AM) to avoid overlapping database load.

#### 3. Create retention processor
**File**: `apps/api/src/modules/policies/policy-webhook-retention.processor.ts` (new)

```typescript
import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Job } from 'bullmq';
import { PolicyWebhookService } from './policy-webhook.service';
import { logger as rootLogger } from '../../common/logger';

const log = rootLogger.child({ service: 'PolicyWebhookRetentionProcessor' });

const RETENTION_DAYS = 90;

@Processor('policy-webhook-retention', { concurrency: 1, lockDuration: 300_000 })
export class PolicyWebhookRetentionProcessor extends WorkerHost {
  constructor(private readonly policyWebhookService: PolicyWebhookService) {
    super();
  }

  async process(_job: Job): Promise<{ purged: number }> {
    const purged = await this.policyWebhookService.deleteOlderThan(RETENTION_DAYS);
    if (purged > 0) {
      log.info({ purged, retentionDays: RETENTION_DAYS }, 'Purged old policy webhook deliveries');
    }
    return { purged };
  }
}
```

#### 4. Register in PoliciesModule
**File**: `apps/api/src/modules/policies/policies.module.ts`
**Changes**: Add queue registration, import scheduler + processor

```typescript
import { PolicyWebhookRetentionScheduler } from './policy-webhook-retention.scheduler';
import { PolicyWebhookRetentionProcessor } from './policy-webhook-retention.processor';

@Module({
  imports: [
    IntegrationsModule,
    EngineModule,
    BullModule.registerQueue(
      { name: 'policy-evaluations' },
      { name: 'notification-triggers' },
      { name: 'policy-webhook-retention' },  // NEW
    ),
  ],
  // ...
  providers: [
    // ... existing providers ...
    PolicyWebhookRetentionScheduler,   // NEW
    PolicyWebhookRetentionProcessor,   // NEW
  ],
  // exports unchanged
})
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `PolicyWebhookRetentionProcessor`: mock `PolicyWebhookService.deleteOlderThan`, verify it's called with 90 days, verify return value
- `PolicyWebhookService.deleteOlderThan`: verify correct threshold calculation, verify DELETE query shape

#### Integration Tests:
- Insert test records with `receivedAt` older than 90 days → run processor → verify records deleted
- Insert records newer than 90 days → run processor → verify records retained

### Success Criteria:

#### Automated Verification:
- [ ] TypeScript compilation passes for the API package
- [ ] Unit tests pass for the retention processor
- [ ] NestJS application bootstraps without errors (queue registration works)

#### Manual Verification:
- [ ] Start the API server locally → check logs for "Policy webhook retention cron registered" message
- [ ] Verify the repeatable job exists in Redis: check BullMQ dashboard or `KEYS bull:policy-webhook-retention:*`

---

## Phase 3: Verify & Clean Up (No Code Changes)

### Overview
Apply the migration, verify query performance, confirm no regressions.

### Steps:

1. **Generate the migration**:
   ```bash
   pnpm --filter @tinyops/db drizzle-kit generate
   ```

2. **Review generated SQL** — confirm:
   - `CREATE INDEX idx_deletion_requests_entity_status ON deletion_requests (entity_type, status)`
   - `CREATE INDEX idx_users_deletion_confirm_token ON users (deletion_confirm_token) WHERE deletion_confirm_token IS NOT NULL`
   - `CREATE INDEX idx_executions_org_mode_started ON executions (org_id, mode, started_at)`
   - `CREATE INDEX idx_findings_org_last_alerted ON findings (org_id, last_alerted_at)`
   - `CREATE INDEX idx_policy_webhook_deliveries_received_at ON policy_webhook_deliveries (received_at)`

3. **Apply migration** (when ready to test against real DB):
   ```bash
   DATABASE_URL=$(grep DATABASE_URL apps/api/.env.local | cut -d= -f2-) pnpm --filter @tinyops/db db:migrate
   ```

4. **Verify with EXPLAIN ANALYZE** (optional, on staging):
   ```sql
   EXPLAIN ANALYZE SELECT * FROM deletion_requests WHERE entity_type = 'user' AND status = 'pending';
   EXPLAIN ANALYZE SELECT * FROM users WHERE deletion_confirm_token = 'abc123hash';
   EXPLAIN ANALYZE SELECT * FROM executions WHERE org_id = '...' AND mode = 'shadow' ORDER BY started_at DESC LIMIT 20;
   ```

### Success Criteria:

#### Automated Verification:
- [ ] Migration applies without errors
- [ ] All existing tests continue to pass
- [ ] API server starts cleanly

#### Manual Verification:
- [ ] EXPLAIN shows Index Scan (not Seq Scan) for each target query
- [ ] Execution list mode filter responds under 200ms
- [ ] Deletion confirmation endpoint responds under 300ms

---

## Performance Considerations

- **Index creation is non-blocking** at TinyOps's current scale (thousands of rows, not millions). No `CONCURRENTLY` needed.
- **Retention DELETE** uses true batched deletion (SELECT 1000 IDs → DELETE by IDs, loop until empty). Each iteration locks only ~1000 rows, preventing lock escalation and connection timeouts on first deployment when purging historical backlog. After initial cleanup, daily runs delete near-zero rows.
- **Partial index** on `users.deletionConfirmToken` is optimal — only indexes the ~0-5 rows where a token is actively set (most users never delete their account).

## Migration Notes

- Single Drizzle migration covers all 5 indexes
- Indexes are additive — zero risk of breaking existing queries
- Retention cron is safe to deploy immediately — first run purges any historical data older than 90 days
- The `receivedAt` index on `policyWebhookDeliveries` also benefits the existing `(orgId, receivedAt)` queries as a covering index fallback for the global DELETE

## Index Overlap Analysis

| Existing Index | New Index | Overlap? |
|---|---|---|
| `idx_executions_org_started (orgId, startedAt)` | `idx_executions_org_mode_started (orgId, mode, startedAt)` | No — different second column. The existing one serves queries without mode filter; new one serves mode-filtered queries. Both needed. |
| `idx_executions_org_status_started (orgId, status, startedAt)` | `idx_executions_org_mode_started (orgId, mode, startedAt)` | No — `status` vs `mode` are different filter dimensions. |
| `idx_policy_webhook_deliveries_org_received (orgId, receivedAt)` | `idx_policy_webhook_deliveries_received_at (receivedAt)` | Minimal — the new standalone index serves the global DELETE (no orgId filter). The existing compound index can't serve that query efficiently. |

## References

- Original issue: [#280](https://github.com/Okekejr/tinyops/issues/280)
- Scheduler pattern: `apps/api/src/modules/deletion/deletion-purge.scheduler.ts`
- Processor pattern: `apps/api/src/modules/deletion/deletion-purge.processor.ts`
- Module registration: `apps/api/src/modules/deletion/deletion.module.ts`
- Existing retention: `apps/api/src/worker-main.ts:376-381` (generic webhook deliveries, 7-day)
- Log retention worker: `apps/api/src/workers/log-retention.worker.ts` (execution logs, 30/90 day by plan)
