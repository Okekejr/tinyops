## AI Context Summary

- **Purpose**: Fix unbounded queries that load all records into memory across analytics, usage-limit, and PR health digest services
- **Use When**: Implementing issue #301 fixes for memory safety and scalability
- **Key Components**: analytics.service.ts, usage-limit.processor.ts, pr-health-digest.service.ts, executions schema, dashboard page, usePoll hook
- **Critical Dependencies**: Drizzle ORM, PostgreSQL on Railway, Bull queues, usePoll hook
- **Common Patterns**: Offset-based pagination, chunked IN clauses, Promise.allSettled batching, Promise.race timeout
- **Related Files**: docs/context/quality-rules.md (QR-001, QR-002), docs/context/audit-baseline.md (#301)

# Fix Unbounded Queries (#301) — Implementation Plan

## Skills To Be Used

- **manage-tests**: Use when implementing test files for phases 1-5

## Overview

Three backend services load entire tables into memory without limits, causing OOM crashes and timeouts at scale. This plan fixes all three with batched internal queries, adds missing database indexes, implements application-level query timeouts via `Promise.race`, and adds frontend resilience (independent widget fetching with per-widget loading states, progressive loading text, degraded state handling with cached fallback, observability indicators).

All review findings (4 reviews) are addressed. Nothing is deferred.

## Current State Analysis

### Key Discoveries:

- **analytics.service.ts:157-160** — `getDashboardSummary` loads ALL pack rules for an org (`SELECT * FROM rules WHERE orgId = ? AND packId IS NOT NULL`) with no limit. For 500+ rules, loads full row objects (including JSONB `conditionConfig` + `actionConfig`) into memory.
- **analytics.service.ts:183-244** — Four parallel execution queries use `inArray(executions.ruleId, allRuleIds)` which creates massive IN clauses (500+ UUIDs). These DO aggregate via SQL (GROUP BY, count), so the issue is the IN clause size, not in-memory aggregation.
- **analytics.service.ts:181** — Policies query is unbounded: `db.select().from(policies).where(eq(policies.orgId, orgId))` — low cardinality but needs safety guard.
- **usage-limit.processor.ts:22-24** — Loads ALL organizations with no limit. Processes in batches of 10 afterward, but the initial fetch defeats the purpose.
- **pr-health-digest.service.ts:29-32** — Loads ALL PR-health rules globally (entire platform). Then iterates orgs sequentially. Members fetched per-org are unbounded (line 127-131), emails sent one-by-one in a loop.
- **Existing indexes on executions**: `(orgId, startedAt)`, `(orgId, status, startedAt)`, `(orgId, mode, startedAt)` — but NO composite index covering `(orgId, ruleId, startedAt)` which is the exact pattern used by the 4 aggregation queries.
- **Frontend (dashboard/page.tsx)**: Uses single `usePoll` that fires `Promise.all([summary, analytics, heartbeat])` — if summary is slow, everything blocks. Already has `StaleDataBanner`, `WidgetErrorBoundary`, exponential backoff on errors.
- **calculateProtectionScore** accepts rule/policy arrays. The `RuleInput` interface requires only: `id`, `name`, `enabled`, `packId`, `conditionConfig`, `actionConfig`.
- **Connection pool**: Pool max is 10 (confirmed in `packages/db/src/index.ts`). Concurrent batch queries must stay within this budget.
- **Drizzle migration runner** runs each migration file inside an implicit transaction — `CREATE INDEX CONCURRENTLY` cannot be used within migrations.

### Critical Insight:

The analytics service does NOT paginate data to the frontend. It aggregates internally and returns: zones (max 6), protection score (single number), suggested packs (small list). The response shape stays identical. **Pagination is purely a backend optimization** — chunk the internal queries, return the same complete aggregates.

## What We're NOT Doing

- No frontend pagination controls (dashboard shows aggregated zones, not lists)
- No visible "page 1 of N" UI (aggregation is server-side)
- No fundamental re-architecture of the analytics service (same response contract)
- No pre-computed materialized views (would require a cron and cache invalidation)
- No changes to the `calculateProtectionScore` algorithm (only to what it receives)
- No PostgreSQL transaction-level `SET LOCAL statement_timeout` (incompatible with pooled connections and parallel queries — using application-level `Promise.race` instead)

## Implementation Approach

**Strategy**: Fix from backend outward. Each phase is independently shippable.

1. **Phase 1** — Database: Add composite indexes for analytics queries
2. **Phase 2** — Backend: Batch all three unbounded services
3. **Phase 3** — Backend: Add application-level query timeouts + graceful degradation
4. **Phase 4** — Frontend: Per-widget loading states + progressive loading + degraded state handling
5. **Phase 5** — Observability: Timestamps on usage emails, digest delivery indicators, job logging

**Deployment order**: Phase 1 → Phase 2 → Phase 3 → Phase 5 → Phase 4. Frontend Phase 4 should only deploy AFTER backend Phases 1-3 are stable in production (it depends on the `degraded` flag from Phase 3).

---

## Phase 1: Database Indexes for Analytics Performance

### Overview
Add composite indexes that cover the exact query patterns used by analytics aggregation queries. This alone will dramatically improve performance even without query changes.

### Implementation:

#### 1. Migration: Add composite indexes
**File**: `packages/db/src/migrations/0039_unbounded_query_indexes.sql`
**Changes**: Add indexes using standard (non-CONCURRENT) CREATE INDEX. Tables are currently <1M rows; lock duration will be brief (<1s).

```sql
-- Composite index for analytics aggregation queries (issue #301)
-- Covers: failures-by-rule, last-execution-per-rule, daily-trend, today-count
-- All use WHERE orgId = ? AND ruleId IN (...) AND startedAt >= ?
CREATE INDEX IF NOT EXISTS idx_executions_org_rule_started
ON executions (org_id, rule_id, started_at DESC);

-- Index for pack-level rule lookups (getDashboardSummary, getHeartbeat)
-- Currently does seq scan on rules for packId filter
CREATE INDEX IF NOT EXISTS idx_rules_org_pack
ON rules (org_id, pack_id) WHERE pack_id IS NOT NULL;

-- Index for PR health digest: rules by pack_id globally
CREATE INDEX IF NOT EXISTS idx_rules_pack_id
ON rules (pack_id) WHERE pack_id IS NOT NULL;

-- Index for findings queries in digest service
CREATE INDEX IF NOT EXISTS idx_findings_org_repo_status
ON findings (org_id, repo, status);
```

**Note**: Non-concurrent index creation is acceptable here because:
- Executions table is <500K rows at current scale
- Lock is SHARE (reads still work), only blocks writes briefly
- Deployment window is low-traffic (can schedule if needed)
- When tables exceed 1M rows, create a separate script that runs indexes with `CONCURRENTLY` outside the migration transaction

#### 2. Schema: Add indexes to Drizzle schema definitions
**File**: `packages/db/src/schema/executions.ts`
**Changes**: Add the new index definition. Note: Drizzle ORM `.on()` does not support directional indexes natively. The SQL migration handles the DESC ordering. The schema definition serves as documentation:

```typescript
index('idx_executions_org_rule_started').on(table.orgId, table.ruleId, table.startedAt),
```

**File**: `packages/db/src/schema/rules.ts`
**Changes**: Add pack-related indexes with partial filter to match the SQL migration

```typescript
index('idx_rules_org_pack').on(table.orgId, table.packId).where(sql`pack_id IS NOT NULL`),
index('idx_rules_pack_id').on(table.packId).where(sql`pack_id IS NOT NULL`),
```

**File**: `packages/db/src/schema/findings.ts`
**Changes**: Add composite index for digest queries

```typescript
index('idx_findings_org_repo_status').on(table.orgId, table.repo, table.status),
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- Schema definitions compile without errors
- Migration SQL is valid (dry-run against test DB)

#### Integration Tests:
- After migration: `EXPLAIN ANALYZE` on the 4 analytics aggregation queries shows index scan, not seq scan
- Query plan for `SELECT FROM rules WHERE org_id = ? AND pack_id IS NOT NULL` uses new index

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/db db:generate` produces the migration file
- [ ] `pnpm --filter @tinyops/db db:migrate` applies without error (no CONCURRENTLY inside transaction)
- [ ] TypeScript compilation passes (`pnpm tsc --noEmit`)

#### Manual Verification:
- [ ] `EXPLAIN ANALYZE` on analytics queries shows index usage (not seq scan)
- [ ] Dashboard P95 load time drops below 2s for orgs with 100+ rules (measure before/after)

---

## Phase 2: Backend Batching (All Three Services)

### Overview
Fix all unbounded queries by chunking IN clauses, paginating org fetches with deterministic ordering, and batching email sends. The response contracts remain identical. Limits that may truncate data are logged as warnings and surfaced to consumers.

### Implementation:

#### 1. Analytics Service — Chunked IN Clauses
**File**: `apps/api/src/modules/analytics/analytics.service.ts`
**Changes**: 

**a) Select only needed columns from rules (line 157-160):**

Replace the unbounded `SELECT *` with a lean select:

```typescript
// Before:
const allPackRules = await db
  .select()
  .from(rules)
  .where(and(...conditions));

// After:
const allPackRules = await db
  .select({
    id: rules.id,
    name: rules.name,
    enabled: rules.enabled,
    packId: rules.packId,
    conditionConfig: rules.conditionConfig,
    actionConfig: rules.actionConfig,
  })
  .from(rules)
  .where(and(...conditions));
```

**b) Chunk the IN clause for execution queries (line 183-244):**

Add a helper at the top of the file. Batch size is 200 (not 50) because with the new composite index, PostgreSQL handles IN clauses of 200 UUIDs efficiently. This reduces total round-trips for a 500-rule org from 10 sequential batches to 3, keeping latency low.

```typescript
const RULE_BATCH_SIZE = 200;

async function queryInBatches<T>(
  ruleIds: string[],
  queryFn: (batchIds: string[]) => Promise<T[]>,
): Promise<T[]> {
  if (ruleIds.length === 0) return [];
  if (ruleIds.length <= RULE_BATCH_SIZE) return queryFn(ruleIds);

  const results: T[] = [];
  for (let i = 0; i < ruleIds.length; i += RULE_BATCH_SIZE) {
    const batch = ruleIds.slice(i, i + RULE_BATCH_SIZE);
    const batchResults = await queryFn(batch);
    results.push(...batchResults);
  }
  return results;
}
```

**Design decision on batch parallelism**: Batches within each `queryInBatches` call run sequentially (not parallel) to avoid saturating the connection pool (max 10). Since the outer `Promise.all` already runs 4 query streams in parallel, adding inner parallelism would risk pool exhaustion when background jobs (usage-limit, digest) run concurrently. With the composite index and batch size of 200, each individual query completes in <50ms.

Replace the 4 parallel queries (lines 183-244) to use chunked batches:

```typescript
const [allRecentFailures, allLastExecutions, allDailyTrend, allTodayExecs] = allRuleIds.length > 0
  ? await Promise.all([
      queryInBatches(allRuleIds, (batchIds) =>
        db.select({
          ruleId: executions.ruleId,
          count: sql<number>`count(*)::int`,
        })
        .from(executions)
        .where(and(
          eq(executions.orgId, orgId),
          eq(executions.status, 'failure'),
          gte(executions.startedAt, sql`${now24hAgo}::timestamptz`),
          inArray(executions.ruleId, batchIds),
        ))
        .groupBy(executions.ruleId),
      ),
      queryInBatches(allRuleIds, (batchIds) =>
        db.selectDistinctOn([executions.ruleId], {
          ruleId: executions.ruleId,
          startedAt: executions.startedAt,
          status: executions.status,
        })
        .from(executions)
        .where(and(
          eq(executions.orgId, orgId),
          inArray(executions.ruleId, batchIds),
        ))
        .orderBy(executions.ruleId, desc(executions.startedAt)),
      ),
      queryInBatches(allRuleIds, (batchIds) =>
        db.select({
          ruleId: executions.ruleId,
          date: sql<string>`date_trunc('day', ${executions.startedAt})::date::text`,
          total: sql<number>`count(*)::int`,
          success: sql<number>`count(*) filter (where ${executions.status} = 'success')::int`,
        })
        .from(executions)
        .where(and(
          eq(executions.orgId, orgId),
          gte(executions.startedAt, sql`${now7dAgo}::timestamptz`),
          inArray(executions.ruleId, batchIds),
        ))
        .groupBy(executions.ruleId, sql`2`)
        .orderBy(sql`2`),
      ),
      queryInBatches(allRuleIds, (batchIds) =>
        db.select({
          ruleId: executions.ruleId,
          count: sql<number>`count(*)::int`,
        })
        .from(executions)
        .where(and(
          eq(executions.orgId, orgId),
          gte(executions.startedAt, sql`${nowTodayStart}::timestamptz`),
          inArray(executions.ruleId, batchIds),
        ))
        .groupBy(executions.ruleId),
      ),
    ])
  : [[], [], [], []];
```

**c) Add limit to policies query with truncation warning (line 181):**

```typescript
const POLICY_LIMIT = 200;
const orgPolicies = await db.select().from(policies).where(eq(policies.orgId, orgId)).limit(POLICY_LIMIT);
if (orgPolicies.length === POLICY_LIMIT) {
  logger.warn({ orgId, count: POLICY_LIMIT }, 'Policies query hit limit — protection score may be based on partial data');
}
```

**d) Apply same chunking pattern to `getPackAnalytics` and `getHeartbeat`:**

For `getPackAnalytics`, the `ruleIds` are already per-pack (typically <20), but apply the same `queryInBatches` wrapper for safety.

For `getHeartbeat`, apply chunking to the `inArray(executions.ruleId, ruleIds)` clause. The subsequent execution query already has `.limit(limit)`.

**e) Apply chunking to `getDashboard` helper methods:**

The `getOverviewStats` (line 79-109) and `getTrend` (line 111-145) methods both accept an optional `ruleIds` parameter and use `inArray(executions.ruleId, ruleIds)`. When called from `getDashboard` with a repo filter, `ruleIds` comes from `findRuleIdsByRepo` which is unbounded. Apply the same `queryInBatches` wrapper inside these methods when `ruleIds` is provided and length exceeds `RULE_BATCH_SIZE`.

**f) Add limit to `findRuleIdsByRepo` (line 515-527):**

Per QR-002, this helper returns all rule IDs matching a repo with no limit. Add a safety guard:

```typescript
private async findRuleIdsByRepo(orgId: string, repo: string): Promise<string[]> {
  const db = getDb();
  const REPO_RULES_LIMIT = 1000;
  const matched = await db
    .select({ id: rules.id })
    .from(rules)
    .where(
      and(
        eq(rules.orgId, orgId),
        sql`(${rules.conditionConfig}->>'repo' = ${repo} OR ${rules.actionConfig}->>'repo' = ${repo})`,
      ),
    )
    .limit(REPO_RULES_LIMIT);

  if (matched.length === REPO_RULES_LIMIT) {
    logger.warn({ orgId, repo, limit: REPO_RULES_LIMIT }, 'findRuleIdsByRepo hit limit');
  }
  return matched.map((r) => r.id);
}
```

**g) Lean column select for policies query:**

The `policies` table has ~20 columns including large JSONB `conditions`. The `calculateProtectionScore` function only needs: `id`, `name`, `enforcementLevel`, `evaluationCount`, `passCount`, `failCount`, `repos`, `type`, `isActive`. Apply column selection to avoid loading unused JSONB:

```typescript
const POLICY_LIMIT = 200;
const orgPolicies = await db
  .select({
    id: policies.id,
    name: policies.name,
    enforcementLevel: policies.enforcementLevel,
    evaluationCount: policies.evaluationCount,
    passCount: policies.passCount,
    failCount: policies.failCount,
    repos: policies.repos,
    type: policies.type,
    isActive: policies.isActive,
  })
  .from(policies)
  .where(eq(policies.orgId, orgId))
  .limit(POLICY_LIMIT);

if (orgPolicies.length === POLICY_LIMIT) {
  logger.warn({ orgId, count: POLICY_LIMIT }, 'Policies query hit limit — protection score may be based on partial data');
}
```

#### 2. Usage Limit Processor — Paginated Org Fetch with Deterministic Ordering
**File**: `apps/api/src/modules/notifications/usage-limit.processor.ts`
**Changes**: Replace unbounded org fetch with offset pagination. Add `.orderBy(organizations.id)` for stable pagination guarantees.

```typescript
async process(_job: Job): Promise<void> {
  const db = getDb();
  const PAGE_SIZE = 1000;
  const BATCH_SIZE = 10;
  let offset = 0;
  let totalProcessed = 0;

  while (true) {
    const orgs = await db
      .select({ id: organizations.id, plan: organizations.plan, name: organizations.name })
      .from(organizations)
      .orderBy(organizations.id)
      .limit(PAGE_SIZE)
      .offset(offset);

    if (orgs.length === 0) break;

    for (let i = 0; i < orgs.length; i += BATCH_SIZE) {
      const batch = orgs.slice(i, i + BATCH_SIZE);
      await Promise.allSettled(batch.map((org) => this.checkOrgUsage(org)));
    }

    totalProcessed += orgs.length;
    offset += PAGE_SIZE;

    if (orgs.length < PAGE_SIZE) break;
  }

  logger.info({ totalProcessed }, 'Usage limit check completed');
}
```

**Note on pagination safety**: Offset pagination with `ORDER BY id` is deterministic — no duplicates or reordering within a single run. However, UUIDv4 (`defaultRandom()`) is randomly distributed, so newly inserted orgs may sort anywhere in the keyspace (not necessarily at the end). This means:
- Orgs inserted DURING a run whose UUID sorts within already-processed pages will be skipped. They will be picked up on the next hourly run.
- Orgs deleted mid-run may cause one org to shift between pages, but the suppression key (4-hour window) prevents duplicate notifications.
- At current scale (<10K orgs) with hourly runs, this is acceptable. No org waits more than 1 hour to be checked.

#### 3. PR Health Digest — Paginated Rules + Batched Emails + Overflow Handling
**File**: `apps/api/src/modules/pr-health/pr-health-digest.service.ts`
**Changes**:

**a) Paginate global rules query with deterministic ordering:**

```typescript
async sendDigestsForAllOrgs() {
  const startTime = Date.now();
  const db = getDb();
  const PAGE_SIZE = 500;
  let offset = 0;

  const orgRepoMap = new Map<string, string>();

  while (true) {
    const batch = await db
      .select({ orgId: rules.orgId, conditionConfig: rules.conditionConfig })
      .from(rules)
      .where(eq(rules.packId, PR_HEALTH_PACK_ID))
      .orderBy(rules.id)
      .limit(PAGE_SIZE)
      .offset(offset);

    if (batch.length === 0) break;

    for (const r of batch) {
      if (orgRepoMap.has(r.orgId)) continue;
      const repo = (r.conditionConfig as Record<string, unknown>)?.repo as string | undefined;
      if (repo) orgRepoMap.set(r.orgId, repo);
    }

    offset += PAGE_SIZE;
    if (batch.length < PAGE_SIZE) break;
  }

  const processed: string[] = [];
  const failed: string[] = [];

  for (const [orgId, repo] of orgRepoMap) {
    try {
      await this.sendDigestForOrg(orgId, repo);
      processed.push(orgId);
    } catch (err) {
      logger.error({ orgId, err: String(err) }, 'PR Health digest failed for org');
      failed.push(orgId);
    }
  }

  const durationMs = Date.now() - startTime;
  logger.info(
    { processed: processed.length, failed: failed.length, durationMs },
    'PR Health digest run completed',
  );

  if (durationMs > 600_000) {
    logger.warn({ durationMs, processed: processed.length, failed: failed.length }, 'PR Health digest job took >10 minutes');
  }

  return { processed: processed.length, failed: failed.length };
}
```

**b) Add limits to findings queries with overflow tracking:**

```typescript
const FINDINGS_LIMIT = 500;

const activeFindings = await db
  .select()
  .from(findings)
  .where(and(eq(findings.orgId, orgId), eq(findings.repo, repo), eq(findings.status, 'active')))
  .orderBy(desc(findings.lastSeenAt))
  .limit(FINDINGS_LIMIT);

const findingsOverflow = activeFindings.length === FINDINGS_LIMIT;
if (findingsOverflow) {
  logger.warn({ orgId, repo, limit: FINDINGS_LIMIT }, 'Active findings query hit limit — digest may be incomplete');
}

const resolvedRecently = await db
  .select()
  .from(findings)
  .where(and(
    eq(findings.orgId, orgId),
    eq(findings.repo, repo),
    eq(findings.status, 'resolved'),
    gt(findings.resolvedAt, oneDayAgo),
  ))
  .orderBy(desc(findings.resolvedAt))
  .limit(FINDINGS_LIMIT);
```

In the email data, when `findingsOverflow` is true, run a cheap `COUNT(*)` query (uses the new index) to get the real total, then compute overflow accurately:

```typescript
let totalActiveCount = activeFindings.length;
if (findingsOverflow) {
  const [{ count }] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(findings)
    .where(and(eq(findings.orgId, orgId), eq(findings.repo, repo), eq(findings.status, 'active')));
  totalActiveCount = count;
}
const overflowCount = Math.max(0, totalActiveCount - 5);
```

The email template renders `overflowCount` as "and N more issues". When truncated, the count is accurate (not a lower bound), so users see the real scope of the problem.

**c) Add limit to members query with warning:**

```typescript
const MEMBERS_LIMIT = 500;

const members = await db
  .select({ userId: orgMembers.userId, email: users.email, name: users.name, role: orgMembers.role })
  .from(orgMembers)
  .innerJoin(users, eq(users.id, orgMembers.userId))
  .where(eq(orgMembers.orgId, orgId))
  .limit(MEMBERS_LIMIT);

if (members.length === MEMBERS_LIMIT) {
  logger.error(
    { orgId, limit: MEMBERS_LIMIT },
    'Members query hit limit — some team members will not receive digest',
  );
}
```

**d) Batch email sends with Promise.allSettled:**

Replace the sequential `for (const member of members)` loop:

```typescript
const EMAIL_BATCH_SIZE = 10;
let sentCount = 0;
const eligibleMembers = members.filter((member) => {
  const pref = prefsMap.get(member.userId);
  const emailEnabled = pref?.emailEnabled ?? true;
  const emailFrequency = pref?.emailFrequency ?? 'daily_digest';
  return emailEnabled && emailFrequency === 'daily_digest' && member.email;
});

for (let i = 0; i < eligibleMembers.length; i += EMAIL_BATCH_SIZE) {
  const batch = eligibleMembers.slice(i, i + EMAIL_BATCH_SIZE);
  const results = await Promise.allSettled(
    batch.map(async (member) => {
      let unsubscribeToken: string;
      try {
        unsubscribeToken = await this.notificationsService.getOrCreateUnsubscribeToken(
          member.userId,
          orgId,
        );
      } catch (err) {
        logger.warn({ userId: member.userId, orgId, err: String(err) }, 'Failed to generate unsubscribe token, skipping member');
        return;
      }

      const unsubscribeUrl = `${appConfig.frontendUrl}/unsubscribe/${unsubscribeToken}`;
      const apiBaseUrl = appConfig.apiUrl;
      const memberFreqOptions = {
        current: 'daily_digest' as const,
        immediateUrl: `${apiBaseUrl}/api/unsubscribe/${unsubscribeToken}/category/pr_health/frequency/immediate`,
        digestUrl: `${apiBaseUrl}/api/unsubscribe/${unsubscribeToken}/category/pr_health/frequency/daily_digest`,
        disableUrl: `${apiBaseUrl}/api/unsubscribe/${unsubscribeToken}/category/pr_health`,
      };

      await sendTemplateEmail({
        to: member.email!,
        subject,
        templateId: 'pr-health-digest',
        unsubscribeUrl,
        data: {
          firstName: member.name?.split(' ')[0] || 'there',
          date: new Date().toLocaleDateString('en-US', { dateStyle: 'long' }),
          healthScore: score,
          mergedCount: resolvedCount,
          issueCount: activeFindings.length,
          issues: displayIssues.map(mapIssue),
          issueGroups,
          overflowCount,
          repos: [{ name: repo, healthPercent: score, prCount: allPrNumbers.size }],
          appUrl: appConfig.frontendUrl,
          unsubscribeUrl,
          frequencyOptions: memberFreqOptions,
          orgName: org.name,
          roleName: member.role,
        },
      });
      sentCount++;
    }),
  );

  const failures = results.filter((r) => r.status === 'rejected');
  if (failures.length > 0) {
    logger.error({ orgId, failureCount: failures.length, batchIndex: i }, 'Some digest emails failed in batch');
  }
}
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `queryInBatches` helper: correctly splits 500 IDs into 3 batches of 200, merges results
- `queryInBatches` helper: returns empty array for 0 IDs
- `queryInBatches` helper: single batch for <=200 IDs (no split)
- `findRuleIdsByRepo`: respects 1000 limit, logs warning when hit
- Policies query: selects only needed columns (no JSONB `conditions` loaded)
- Policies query: logs warning when 200 limit is hit
- Usage-limit processor: processes orgs in pages of 1000, stops when page is empty
- Usage-limit processor: uses `ORDER BY id` for deterministic pagination
- PR health digest: paginates rules query with `ORDER BY id`, builds correct orgRepoMap
- PR health digest: batches email sends in groups of 10
- PR health digest: logs warning when findings hit 500 limit, runs COUNT(*) for accurate overflow
- PR health digest: logs error when members hit 500 limit, stores Redis flag

#### Integration Tests:
- Analytics `getDashboardSummary`: returns identical response shape with batching vs. without (seed 100 rules, compare output)
- Usage-limit processor: handles 0 orgs, 1 org, 1500 orgs (crosses page boundary)
- PR health digest: sends emails for all eligible members in org with 25 members

### Success Criteria:

#### Automated Verification:
- [ ] All existing tests pass (`pnpm test`)
- [ ] TypeScript compilation passes
- [ ] New unit tests for `queryInBatches` pass
- [ ] Integration tests for all 3 services pass

#### Manual Verification:
- [ ] Dashboard returns same data before/after changes (compare JSON responses for a seeded org with 100+ rules)
- [ ] Usage-limit cron processes correctly with test data
- [ ] PR health digest sends to all eligible members
- [ ] Logs show truncation warnings when limits are hit (seed test data to trigger)

---

## Phase 3: Application-Level Query Timeouts + Graceful Degradation

### Overview
Add application-level query timeouts using `Promise.race` (NOT PostgreSQL `SET LOCAL statement_timeout` which requires transaction isolation incompatible with pooled parallel queries). Implement a degraded response mode that returns stale-safe data when timeouts occur.

### Implementation:

#### 1. Timeout Utility Using Promise.race
**File**: `apps/api/src/common/db-utils.ts` (new file)
**Changes**: Create an application-level timeout wrapper. This avoids the transaction-isolation problem: `SET LOCAL statement_timeout` only affects queries on the same transaction connection, but our batched queries run on separate pooled connections via `Promise.all`. `Promise.race` correctly times out the entire operation regardless of connection topology.

```typescript
import { logger } from './logger';

export class QueryTimeoutError extends Error {
  constructor(public readonly timeoutMs: number) {
    super(`Query exceeded ${timeoutMs}ms timeout`);
    this.name = 'QueryTimeoutError';
  }
}

export async function withQueryTimeout<T>(
  timeoutMs: number,
  queryFn: () => Promise<T>,
  fallbackFn?: () => T,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;

  const timeoutPromise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new QueryTimeoutError(timeoutMs)), timeoutMs);
  });

  try {
    const result = await Promise.race([queryFn(), timeoutPromise]);
    clearTimeout(timer!);
    return result;
  } catch (err: unknown) {
    clearTimeout(timer!);
    if (err instanceof QueryTimeoutError) {
      logger.warn({ timeoutMs }, 'Query timed out, using fallback');
      if (fallbackFn) return fallbackFn();
    }
    throw err;
  }
}
```

**Why Promise.race over transaction-level timeout**:
1. Our batched queries run 4 parallel streams via `Promise.all`, each issuing sequential queries on separate pooled connections. `SET LOCAL` cannot span multiple connections.
2. `Promise.race` correctly bounds the total wall-clock time of the entire operation.
3. Note: timed-out queries continue executing on the database until completion — they are not cancelled. This is acceptable because with the new indexes, individual queries complete in <50ms. The timeout (15s) is only a safety net for pathological cases.

#### 2. Analytics Service — Timeout + Degraded Response
**File**: `apps/api/src/modules/analytics/analytics.service.ts`
**Changes**: Wrap the heavy aggregation queries in a timeout with fallback. Timeout is 15s (not 10s) to accommodate legitimate slow queries on large orgs with cold connections.

```typescript
import { withQueryTimeout } from '../../common/db-utils';

const ANALYTICS_TIMEOUT_MS = 15_000;

// In getDashboardSummary, wrap the 4 parallel execution queries:
let degraded = false;
const [allRecentFailures, allLastExecutions, allDailyTrend, allTodayExecs] = allRuleIds.length > 0
  ? await withQueryTimeout(
      ANALYTICS_TIMEOUT_MS,
      () => Promise.all([
        queryInBatches(allRuleIds, (batchIds) => /* ...recent failures query... */),
        queryInBatches(allRuleIds, (batchIds) => /* ...last executions query... */),
        queryInBatches(allRuleIds, (batchIds) => /* ...daily trend query... */),
        queryInBatches(allRuleIds, (batchIds) => /* ...today execs query... */),
      ]),
      () => { degraded = true; return [[], [], [], []] as [never[], never[], never[], never[]]; },
    )
  : [[], [], [], []];
```

When the fallback triggers:
- Zones will show `healthStatus: 'inactive'` (no execution data)
- Protection score still computes correctly (based on rule/policy counts, not executions)
- The `degraded` flag tells the frontend to preserve cached zone health (see Phase 4)

#### 3. Surface Degraded State in Response
**File**: `packages/shared/src/types/analytics.ts` (or wherever DashboardSummary is defined)
**Changes**: Add optional `degraded` flag

```typescript
export interface DashboardSummary {
  // ...existing fields...
  degraded?: boolean;
}
```

In the service, return the flag:

```typescript
return {
  protectionScore,
  scoreFactors,
  improvements,
  scoreMeta,
  zones,
  activePacks,
  totalPacks,
  suggestedPacks,
  degraded,
  ...(await this.getEvalMetrics(orgId)),
};
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `withQueryTimeout`: returns result when query completes within timeout
- `withQueryTimeout`: calls fallback when timeout exceeded (use a delayed promise)
- `withQueryTimeout`: throws non-timeout errors (does NOT catch general DB errors)
- `withQueryTimeout`: clears timer on both success and failure (no leaks)
- `QueryTimeoutError` has correct `name` and `timeoutMs` properties
- Analytics service: returns `degraded: true` when execution queries time out
- Analytics service: still returns correct protection score when degraded

#### Integration Tests:
- Use a mock slow query (setTimeout-based) to verify fallback triggers at exactly the timeout threshold
- Verify degraded response has all required fields (zones, score, suggestedPacks) with valid data

### Success Criteria:

#### Automated Verification:
- [ ] Unit tests for `withQueryTimeout` pass
- [ ] Analytics degraded-mode tests pass
- [ ] TypeScript compilation passes (shared types updated)
- [ ] No timer leaks in tests (Jest fake timers verify cleanup)

#### Manual Verification:
- [ ] Force timeout (set to 1ms temporarily) — API returns `degraded: true` with valid zones/score
- [ ] Normal operation (15s timeout) — dashboard loads as before, `degraded` is false/undefined
- [ ] Verify timed-out queries don't accumulate DB connections (check pool stats after timeout)

---

## Phase 4: Frontend Resilience

### Overview
Split the monolithic `usePoll` call into independent widget-level fetches with per-widget loading states. Add progressive loading text for slow loads. Handle degraded state by preserving cached zone health. Ensure period/repo changes trigger correct subset of refetches.

### Implementation:

#### 1. Split Dashboard Into Independent Polls with Per-Widget Loading
**File**: `apps/web/src/app/(dashboard)/dashboard/page.tsx`
**Changes**: Replace single `usePoll<DashboardData>` with three independent polls. Each widget receives its own loading state. Memoize fetchers to control which polls re-fire on dependency changes.

```typescript
// Memoize fetchers to control re-fetch triggers:
const summaryFn = useCallback(
  () => apiClient.getDashboardSummary(repoArg),
  [repoArg], // Only re-fetches on repo change
);

const analyticsFn = useCallback(
  () => apiClient.getDashboardAnalytics(period, repoArg),
  [period, repoArg], // Re-fetches on period OR repo change
);

const heartbeatFn = useCallback(
  () => apiClient.getHeartbeat(50, repoArg),
  [repoArg], // Only re-fetches on repo change
);

// Independent polls:
const {
  data: summary,
  loading: summaryLoading,
  error: summaryError,
  refresh: refreshSummary,
  isStale: summaryStale,
  lastSuccessAt: summaryLastSuccess,
} = usePoll(summaryFn, 60_000);

const {
  data: analytics,
  loading: analyticsLoading,
  error: analyticsError,
  refresh: refreshAnalytics,
  isStale: analyticsStale,
  lastSuccessAt: analyticsLastSuccess,
} = usePoll(analyticsFn, 60_000);

const {
  data: heartbeat,
  loading: heartbeatLoading,
  error: heartbeatError,
  refresh: refreshHeartbeat,
  isStale: heartbeatStale,
  lastSuccessAt: heartbeatLastSuccess,
} = usePoll(heartbeatFn, 60_000);

// Composite values for shared UI:
const allLoading = summaryLoading && analyticsLoading && heartbeatLoading; // true only on initial mount (used for full-page skeleton)
// For empty state check, use summaryLoading specifically (activePacks comes from summary):
// const isEmpty = !summaryLoading && summary && summary.activePacks === 0;
const isStale = summaryStale || analyticsStale; // Only critical polls trigger stale banner (not heartbeat)

// Compute worst-case freshness for stale banner (oldest of the two critical polls).
// usePoll returns Date | null — must use getTime() for comparison, then reconstruct a Date.
const lastSuccessAt: Date | null = (() => {
  const times = [summaryLastSuccess, analyticsLastSuccess].filter(Boolean) as Date[];
  if (times.length === 0) return null;
  return new Date(Math.min(...times.map(d => d.getTime())));
})();

const refresh = useCallback(() => {
  refreshSummary();
  refreshAnalytics();
  refreshHeartbeat();
}, [refreshSummary, refreshAnalytics, refreshHeartbeat]);
```

**Period/Repo change handling**:

Note: `usePoll` stores `fn` via `fnRef.current = fn` (line 17-18 of use-poll.ts) and always calls the latest closure. This means the `useCallback` memoization serves as documentation/reader signal, not as a polling-restart trigger. The explicit `useEffect` blocks below are necessary to trigger immediate re-fetches on user interaction (otherwise the user would wait up to 60s for the next poll tick to use the new closure).

```typescript
// Guard against double-fetch on initial mount (usePoll already fires on mount):
const mountedRef = useRef(false);
useEffect(() => {
  if (!mountedRef.current) { mountedRef.current = true; return; }
}, []);

// Period change: only analytics needs refetch
useEffect(() => {
  if (!mountedRef.current) return;
  refreshAnalytics();
}, [period]); // eslint-disable-line react-hooks/exhaustive-deps

// Repo change: all three need refetch
useEffect(() => {
  if (!mountedRef.current) return;
  refresh();
}, [activeRepo]); // eslint-disable-line react-hooks/exhaustive-deps
```

The `mountedRef` guard prevents the initial render from firing duplicate requests (since `usePoll` already calls `execute()` on mount). After the first render, the ref is set to `true` and subsequent dependency changes trigger immediate refetches.

**Per-widget loading props** — update widget rendering:

```typescript
<ProtectionScore
  data={summary}
  loading={summaryLoading}
  lastSuccessAt={summaryLastSuccess}
/>
<QuickStatsPanel
  data={analytics}
  loading={analyticsLoading}
/>
{/* Zones use summary data */}
{summary?.zones?.map((zone) => (
  <ProtectionZone
    key={zone.packId}
    zone={zone}
    loading={summaryLoading}
    degraded={summary?.degraded}
  />
))}
<ProtectionPulse
  data={analytics?.trend}
  loading={analyticsLoading}
/>
<HeartbeatStrip
  data={heartbeat}
  loading={heartbeatLoading}
/>
```

**Per-widget opacity on user-initiated refetch** (replaces the global `updating` opacity):

Only dim widgets when the refetch was user-initiated (period change, repo change, manual retry) — NOT during background 60s poll cycles. Track user-initiated state at the page level:

```typescript
const [userRefreshing, setUserRefreshing] = useState<'period' | 'repo' | 'manual' | null>(null);

// In the period useEffect:
useEffect(() => {
  if (!mountedRef.current) return;
  setUserRefreshing('period');
  refreshAnalytics();
}, [period]);

// In the repo useEffect:
useEffect(() => {
  if (!mountedRef.current) return;
  setUserRefreshing('repo');
  refresh();
}, [activeRepo]);

// Clear when relevant loading finishes:
useEffect(() => {
  if (userRefreshing === 'period' && !analyticsLoading) setUserRefreshing(null);
  if (userRefreshing === 'repo' && !summaryLoading && !analyticsLoading) setUserRefreshing(null);
  if (userRefreshing === 'manual' && !summaryLoading) setUserRefreshing(null);
}, [summaryLoading, analyticsLoading, userRefreshing]);
```

Widgets dim only when `userRefreshing` targets them:

```typescript
// QuickStatsPanel and ProtectionPulse (analytics-dependent):
<div className={cn(
  'transition-opacity duration-150',
  (userRefreshing === 'period' || userRefreshing === 'repo') && analyticsLoading ? 'opacity-70' : '',
)}>

// ProtectionScore and Zones (summary-dependent):
<div className={cn(
  'transition-opacity duration-150',
  userRefreshing === 'repo' && summaryLoading ? 'opacity-70' : '',
)}>
```

This ensures background polls never cause visual flicker. Only explicit user actions (period toggle, repo switch, retry button) trigger the dim → restore cycle.

#### 2. Degraded State Handling with Cached Fallback
**File**: `apps/web/src/app/(dashboard)/dashboard/page.tsx`
**Changes**: When `summary?.degraded` is true, preserve last-known zone health from the previous successful poll rather than showing all zones as "inactive".

```typescript
// Track last-known non-degraded summary (persists across re-renders, survives degraded windows):
const lastGoodSummaryRef = useRef<DashboardSummary | null>(null);

useEffect(() => {
  if (summary && !summary.degraded) {
    lastGoodSummaryRef.current = summary;
    // Persist to sessionStorage so page refreshes during transient degradation retain cache:
    try { sessionStorage.setItem('dashboard-last-good-summary', JSON.stringify(summary)); } catch {}
  }
}, [summary]);

// Hydrate from sessionStorage on mount (handles page refresh during degraded window):
useEffect(() => {
  if (!lastGoodSummaryRef.current) {
    try {
      const stored = sessionStorage.getItem('dashboard-last-good-summary');
      if (stored) lastGoodSummaryRef.current = JSON.parse(stored);
    } catch {}
  }
}, []);

// Use cached zones when degraded:
const displayZones = summary?.degraded
  ? (lastGoodSummaryRef.current?.zones ?? summary?.zones)
  : summary?.zones;

// Cold-start degraded detection (first visit ever, no cache, backend degraded):
const isColdStartDegraded = summary?.degraded && !lastGoodSummaryRef.current;
```

When `isColdStartDegraded` is true, zones should show skeleton placeholders (not "inactive" icons) and the degraded banner uses distinct copy:

```typescript
{isColdStartDegraded && (
  <div role="status" aria-live="polite" className="...amber banner styles...">
    <span className="size-1.5 rounded-full bg-amber-400 shrink-0" aria-hidden="true" />
    <span>
      We're loading your activity data — this usually resolves in a few seconds.
      Your protection rules are running normally.
      <button onClick={refreshSummary} className="ml-1 underline hover:no-underline">
        Retry now
      </button>
    </span>
  </div>
)}
```

For the zones section, when `isColdStartDegraded`:
```typescript
{isColdStartDegraded ? (
  // Show zone skeletons, not "inactive" zones — avoids misleading first impression
  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
    {Array.from({ length: 3 }).map((_, i) => <ZoneSkeleton key={i} />)}
  </div>
) : (
  displayZones?.map((zone) => <ProtectionZone key={zone.packId} zone={zone} ... />)
)}
```

**Degraded banner** — placed immediately above the zones row with accessible attributes, actionable copy, loading state on retry button, and mutual exclusivity with stale banner:

```typescript
{/* Show degraded banner OR stale banner, never both. Degraded = server responded but with partial data. Stale = server not responding at all. */}
{summary?.degraded && !isStale && !isColdStartDegraded && (
  <div
    role="status"
    aria-live="polite"
    className="text-xs text-muted-foreground bg-amber-50 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-800 rounded-md px-3 py-2 flex items-center gap-2"
  >
    <span className="size-1.5 rounded-full bg-amber-400 shrink-0" aria-hidden="true" />
    <span>
      Activity charts are temporarily unavailable. Protection scores and rules are running normally.
      <button
        onClick={() => { setUserRefreshing('manual'); refreshSummary(); }}
        disabled={summaryLoading}
        className={cn(
          'ml-1 underline hover:no-underline',
          summaryLoading && 'opacity-50 cursor-not-allowed no-underline',
        )}
      >
        {summaryLoading ? 'Retrying...' : 'Retry now'}
      </button>
    </span>
  </div>
)}
```

The button is disabled during the retry to prevent multiple concurrent requests. `summaryLoading` gates the disabled state since the retry targets the summary endpoint.

**"All quiet" banner in degraded mode**: When degraded, hide the "All quiet" section rather than showing stale data:

```typescript
const showAllQuiet = !summary?.degraded && totalExecs > 0 && totalFailures === 0;
```

**ProtectionPulse in degraded mode**: Gracefully hide rather than rendering empty chart:

```typescript
{analytics && !summary?.degraded && zones.length > 0 && (
  <ProtectionPulse ... />
)}
```

#### 3. Progressive Loading Text (All Widget Groups)
**File**: `apps/web/src/components/dashboard/protection-score.tsx`
**Changes**: Show contextual loading text after 1.5s. Apply the same pattern to other slow-loading widgets.

```typescript
const [slowLoad, setSlowLoad] = useState(false);

useEffect(() => {
  if (!loading) { setSlowLoad(false); return; }
  const timer = setTimeout(() => setSlowLoad(true), 1500);
  return () => clearTimeout(timer);
}, [loading]);

// In the loading skeleton (only shows when no prior data — prevents flash during background polls):
{loading && !data && (
  <div className="...skeleton...">
    {slowLoad && (
      <p className="text-xs text-muted-foreground mt-2 animate-in fade-in duration-200">
        Loading protection data...
      </p>
    )}
  </div>
)}

// Note: When data arrives and slowLoad resets, the text disappears. Add a short fade-out
// by wrapping in a transition group or using CSS transition on opacity with a 150ms delay.
// The animate-in handles appearance; for disappearance, use:
// className={cn('text-xs text-muted-foreground mt-2 transition-opacity duration-150', slowLoad ? 'opacity-100' : 'opacity-0 pointer-events-none')}
```

Apply the same pattern to:
- **QuickStatsPanel**: "Calculating activity stats..."
- **HeartbeatStrip**: "Loading recent events..."

These use the same `useEffect` + `setTimeout(1500)` pattern within their respective components.

#### 4. Stale Banner — Only Trigger From Critical Polls
**File**: `apps/web/src/app/(dashboard)/dashboard/page.tsx`
**Changes**: Only show stale banner when summary or analytics is stale (not heartbeat, which is non-critical):

```typescript
const isStale = summaryStale || analyticsStale;
// Note: heartbeatStale intentionally excluded — it is non-critical data
```

Pass `lastSuccessAt` (oldest of summary/analytics) to StaleDataBanner for worst-case freshness display.

#### 5. Remove `retryAfter` — Existing Backoff is Sufficient
The existing `usePoll` hook already implements exponential backoff on errors (caps at 60s). The `StaleDataBanner` already shows a "Retry" button for user-initiated immediate retry. Adding a separate `retryAfter` countdown would conflict with the existing retry button UX and introduce unnecessary re-renders (useState in the hot polling path). **Decision: Do not add `retryAfter`.** The existing mechanism is sufficient.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- Dashboard renders ProtectionScore with `summary` data while `analytics` is still loading
- Dashboard renders QuickStatsPanel independently with its own loading skeleton
- Period change triggers only analytics refetch (mock `refreshAnalytics` called, `refreshSummary` not)
- Repo change triggers all three refetches
- Initial mount does NOT double-fire requests (mountedRef guard)
- Progressive loading text appears after 1500ms timeout, fades out on data load
- Degraded banner shows when `summary.degraded === true` and `isStale === false` and not cold-start
- Degraded banner hidden when stale banner is showing (mutual exclusivity)
- Degraded banner retry button disabled during loading, shows "Retrying..."
- Cold-start degraded: shows zone skeletons (not "inactive" icons) + distinct banner copy
- Cached zones preserved when degraded (lastGoodSummaryRef behavior)
- sessionStorage hydration: cached zones survive page refresh during degraded window
- "All quiet" banner hidden when degraded
- ProtectionPulse hidden when degraded
- Stale banner NOT triggered by heartbeat-only staleness
- Empty state check uses `summaryLoading` (not `allLoading`)
- Per-widget opacity dim ONLY on user-initiated refetch (not background poll)
- `lastSuccessAt` computed as Date (not number) — oldest of summary/analytics

#### Integration Tests:
- Dashboard with all three polls: each section renders independently
- Throttle one API endpoint — other sections still render

### Success Criteria:

#### Automated Verification:
- [ ] All existing frontend tests pass
- [ ] New component tests pass
- [ ] TypeScript compilation passes
- [ ] `pnpm lint` passes
- [ ] No layout shift (CLS) — skeleton placeholders maintain widget dimensions

#### Manual Verification:
- [ ] Dashboard loads each section independently (throttle one response in DevTools)
- [ ] Period change (7d → 30d) dims only QuickStatsPanel and ProtectionPulse, not zones/score
- [ ] Repo change re-fetches all sections
- [ ] Progressive loading text appears after 1.5s on slow connection (per widget)
- [ ] Degraded banner appears with retry button when API returns `degraded: true`
- [ ] Zones show last-known health (not "inactive") when degraded
- [ ] Stale banner and degraded banner never appear simultaneously
- [ ] Screen reader announces degraded banner (test with VoiceOver)

---

## Phase 5: Observability & Trust Indicators

### Overview
Add timestamps to usage-limit emails (in org timezone), "last digest sent" to notification preferences, store actual check timestamps (not just notification times), and add job duration logging to the digest service.

### Implementation:

#### 1. Usage Limit Email — "As of" Timestamp + Record Check Time in Redis
**File**: `apps/api/src/modules/notifications/usage-limit.processor.ts`
**Changes**: 

**DI prerequisite**: The `UsageLimitProcessor` does not currently inject Redis. Add Redis injection to the constructor:

```typescript
import { Inject } from '@nestjs/common';
import type { Redis } from 'ioredis';

@Processor('usage-limit', { concurrency: 1 })
export class UsageLimitProcessor extends WorkerHost {
  constructor(
    private readonly notificationsService: NotificationsService,
    private readonly recipientResolver: RecipientResolver,
    @Inject('REDIS') private readonly redis: Redis | null, // From global RedisModule
  ) {
    super();
  }
```

The `RedisModule` is `@Global()` in this codebase, so no additional module import is needed — DI will resolve it. The `Redis | null` type matches the existing factory pattern (returns null when Redis URL is not configured).

Add timestamp to email data and record check time:

```typescript
private async checkOrgUsage(org: { id: string; plan: string | null; name: string }) {
  const db = getDb();
  // ...existing logic...

  // Record the check time in Redis (regardless of whether notification is sent):
  await this.recordCheckTime(org.id);

  // Format timestamp for email (ISO-ish, fixed format, no locale dependency):
  const checkedAt = new Date().toISOString().replace('T', ' ').slice(0, 16) + ' UTC';

  await this.notificationsService.notify({
    // ...existing fields...
    emailData: {
      // ...existing fields...
      checkedAt,
    },
  });
}

private async recordCheckTime(orgId: string) {
  // Store in Redis with 24h TTL — represents actual check time, not notification time.
  // Null-guard: if Redis is unavailable, skip silently (observability is best-effort).
  if (!this.redis) return;
  try {
    await this.redis.set(`usage-check:${orgId}`, new Date().toISOString(), 'EX', 86400);
  } catch (err) {
    logger.warn({ orgId, err: String(err) }, 'Failed to record usage check time in Redis');
  }
}
```

**Important**: `recordCheckTime` must be called BEFORE the notification check (`if (percentage < 80) return`) so that the check time is stored even when no notification is sent. Move the call to the top of `checkOrgUsage`, right after computing `percentage`:

```typescript
private async checkOrgUsage(org: { id: string; plan: string | null; name: string }) {
  const db = getDb();
  const plan = (org.plan ?? 'free') as PlanType;
  const limits = PLAN_LIMITS[plan];
  if (!limits || limits.maxExecutionsPerDay <= 0) return;

  const [{ execToday }] = await db.select(...)...;
  const percentage = Math.round((execToday / limits.maxExecutionsPerDay) * 100);

  // Record check time BEFORE the early return — so users always see recent "last verified" time
  await this.recordCheckTime(org.id);

  if (percentage < 80) return;
  // ...rest of notification logic...
}
```

**File**: `packages/email/src/templates/usage-limit.tsx`
**Changes**: Display the timestamp in the email body

```tsx
<Text className="text-xs text-gray-500 mt-1">
  Checked at {checkedAt}
</Text>
```

#### 2. Usage Check Status — Return Actual Check Time (Not Notification Time)
**File**: `apps/api/src/modules/notifications/notifications.controller.ts`
**Changes**: Add `GET /notifications/usage-check-status` that reads the actual check timestamp from Redis (set in step 1 above), NOT the last notification time. Inject Redis via DI.

```typescript
import { Inject } from '@nestjs/common';
import type { Redis } from 'ioredis';

// In the controller constructor:
constructor(
  private readonly notificationsService: NotificationsService,
  @Inject('REDIS') private readonly redis: Redis | null,
) {}

@Get('usage-check-status')
async getUsageCheckStatus(@CurrentOrg() org: OrgContext) {
  if (!this.redis) return { lastCheckedAt: null };
  const lastChecked = await this.redis.get(`usage-check:${org.id}`);
  return { lastCheckedAt: lastChecked ?? null };
}
```

**Why not use notification time**: If an org's usage is below 80%, no notification is sent, but the check still ran. Using notification time would show "Last checked: 3 days ago" even though the system checked this morning. The Redis key accurately reflects the last check regardless of notification outcome.

**File**: `apps/web/src/components/settings/billing-tab.tsx`
**Changes**: Show last checked timestamp near the usage meters with clear labeling

```typescript
{usageCheckStatus?.lastCheckedAt && (
  <p className="text-xs text-muted-foreground">
    Usage limits last verified: {formatRelativeTime(usageCheckStatus.lastCheckedAt)}
  </p>
)}
```

#### 3. Notification Preferences — "Last Digest Sent" Indicator
**File**: `apps/web/src/components/settings/notifications-tab.tsx`
**Changes**: Show last digest timestamp for PR health category. The notifications tab already has a `DigestStatusCard` that shows digest status. Verify this component already fetches `digestStatus.lastSentAt` from the existing API. If it does, no new endpoint is needed — just ensure the data is surfaced in the PR health category row.

If the existing `DigestStatusCard` does NOT cover per-category last-sent time, add a lightweight endpoint:

**File**: `apps/api/src/modules/pr-health/pr-health.controller.ts`
**Changes**: Add `GET /pr-health/digest-status`

```typescript
@Get('digest-status')
async getDigestStatus(@CurrentOrg() org: OrgContext) {
  const db = getDb();
  const [latest] = await db
    .select({ lastAlertedAt: findings.lastAlertedAt })
    .from(findings)
    .where(and(eq(findings.orgId, org.id), eq(findings.status, 'active')))
    .orderBy(desc(findings.lastAlertedAt))
    .limit(1);

  return { lastDigestSentAt: latest?.lastAlertedAt?.toISOString() ?? null };
}
```

In the notifications tab, for the `pr_health` category:

```typescript
{category === 'pr_health' && digestStatus?.lastDigestSentAt && (
  <p className="text-xs text-muted-foreground">
    Last digest sent: {formatRelativeTime(digestStatus.lastDigestSentAt)}
  </p>
)}
{category === 'pr_health' && !digestStatus?.lastDigestSentAt && (
  <p className="text-xs text-muted-foreground">
    Your first digest will arrive tomorrow at 9 AM UTC (if there are active findings)
  </p>
)}
```

**Note**: Verify that `formatRelativeTime` (from `@/lib/format-relative-time`) gracefully handles `null`, `undefined`, and future dates before using it here.

#### 4. Digest Delivery Status in digest-status Endpoint
**File**: `apps/api/src/modules/pr-health/pr-health.controller.ts`
**Changes**: Include `membersSkipped` count when the 500-member limit was hit (log data from Phase 2 is available via the job result)

```typescript
// In the controller, inject Redis via DI:
constructor(
  private readonly prHealthDigestService: PrHealthDigestService,
  @Inject('REDIS') private readonly redis: Redis | null,
) {}

@Get('digest-status')
async getDigestStatus(@CurrentOrg() org: OrgContext) {
  const db = getDb();
  const [latest] = await db
    .select({ lastAlertedAt: findings.lastAlertedAt })
    .from(findings)
    .where(and(eq(findings.orgId, org.id), eq(findings.status, 'active')))
    .orderBy(desc(findings.lastAlertedAt))
    .limit(1);

  // Check if this org hit the member limit on last run (from Redis, null-safe)
  let membersLimitHit = false;
  if (this.redis) {
    const flag = await this.redis.get(`digest-members-overflow:${org.id}`);
    membersLimitHit = flag === 'true';
  }

  return {
    lastDigestSentAt: latest?.lastAlertedAt?.toISOString() ?? null,
    membersLimitHit,
  };
}
```

**DI prerequisite for PrHealthDigestService**: Inject Redis:

```typescript
import { Inject } from '@nestjs/common';
import type { Redis } from 'ioredis';

@Injectable()
export class PrHealthDigestService {
  constructor(
    private readonly notificationsService: NotificationsService,
    @Inject('REDIS') private readonly redis: Redis | null, // From global RedisModule
  ) {}
```

In the digest service, store the overflow flag in Redis when detected:

```typescript
if (members.length === MEMBERS_LIMIT) {
  if (this.redis) {
    try {
      await this.redis.set(`digest-members-overflow:${orgId}`, 'true', 'EX', 86400);
    } catch {}
  }
  logger.error({ orgId, limit: MEMBERS_LIMIT }, 'Members query hit limit — some team members will not receive digest');
}
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- Usage-limit email data includes `checkedAt` field in ISO-ish format
- `recordCheckTime` stores ISO timestamp in Redis with 24h TTL
- Usage check status endpoint reads from Redis key, not notification history
- Digest status endpoint returns `lastDigestSentAt` from findings
- Digest status endpoint returns `membersLimitHit: true` when Redis flag is set
- Digest service logs duration and warns when >10 min

#### Integration Tests:
- `GET /pr-health/digest-status` returns null when no digests sent
- `GET /pr-health/digest-status` returns ISO timestamp after digest is sent
- `GET /notifications/usage-check-status` returns timestamp even when no notification was sent (below 80%)

### Success Criteria:

#### Automated Verification:
- [ ] All tests pass
- [ ] TypeScript compilation passes
- [ ] New endpoints return correct shapes
- [ ] Redis keys set correctly with TTL

#### Manual Verification:
- [ ] Usage-limit email shows "Checked at [time] UTC" text
- [ ] Notification preferences page shows "Last digest sent: X ago" for PR health
- [ ] Billing page shows "Usage limits last verified: X ago" (even when usage is below threshold)
- [ ] Digest job logs include duration and org counts
- [ ] First-time user without digest history sees "Your first digest will arrive tomorrow" message

---

## Testing Strategy

Tests are integrated into each phase above (TDD approach). Summary:

| Phase | Unit Tests | Integration Tests |
|-------|-----------|-------------------|
| 1 (Indexes) | Schema compiles | EXPLAIN ANALYZE shows index usage |
| 2 (Batching) | queryInBatches helper, processor pagination, digest batching, truncation logging | Response shape parity, boundary conditions |
| 3 (Timeouts) | withQueryTimeout (Promise.race), degraded mode, timer cleanup | Timeout fallback triggers correctly |
| 4 (Frontend) | Per-widget loading, cached degraded zones, progressive text, mutual-exclusive banners | Full dashboard with mixed loading states |
| 5 (Observability) | Email timestamps, Redis check storage, endpoint shapes | End-to-end status endpoint responses |

## Performance Considerations

- **Chunked IN clauses** (200 IDs per batch): With the composite index, PostgreSQL handles 200-UUID IN clauses in <50ms. Batch size of 200 means a 500-rule org does 3 sequential batches per query stream (not 10), keeping total latency low while avoiding >1000-element IN clauses that degrade planner performance.
- **Sequential batches within each query stream**: Avoids connection pool saturation. With 4 parallel streams (Promise.all) and max 3 sequential batches each, peak concurrency is 4 connections — well within the pool of 10, leaving headroom for background jobs.
- **Composite index** `(orgId, ruleId, startedAt DESC)`: Covers all 4 aggregation query patterns with a single index. DESC on startedAt benefits the `selectDistinctOn` and recent-failures queries.
- **Offset pagination** for orgs/rules: Acceptable at current scale (<100K rows). `ORDER BY id` ensures deterministic results. If tables exceed 1M rows, switch to cursor-based pagination (keyset) in a future issue.
- **15s query timeout**: Generous enough for legitimate slow queries on large orgs (500+ rules with cold connections), strict enough to prevent runaway queries from blocking the API for minutes. With indexes, normal queries complete in <2s.
- **Independent widget polls**: Reduces perceived latency — fastest-loading widget renders immediately. Three polls share the same 60s interval but fire independently, so network cost is identical to the current `Promise.all` approach (3 requests per cycle either way).
- **No `retryAfter` useState**: Avoids unnecessary re-renders in the polling hot path. The existing `useRef` + exponential backoff mechanism is sufficient.

## Quality Rules Compliance (REQUIRED)

| Rule | Relevant? | How Satisfied |
|------|-----------|---------------|
| QR-001: No sequential loop updates | Yes | Email sends batched via `Promise.allSettled`, not sequential `await` in loop |
| QR-002: All queries must have limits | Yes | **Primary fix target.** All unbounded queries get `.limit()` or paginated fetching. Truncation logged when limits are hit. |
| QR-003: No raw parseInt | No | N/A — no parseInt in these changes |
| QR-004: JSONB typed access | Partial | `conditionConfig` accessed as `Record<string, unknown>` in digest — existing pattern, not introduced by this fix |
| QR-005: Rate limiting fails closed | No | N/A |
| QR-006: Dedup/idempotency TTL | No | N/A |
| QR-007: Token validation | No | N/A |
| QR-008: Public endpoints rate limited | Yes | New endpoints (`digest-status`, `usage-check-status`) are behind auth, not public |
| QR-009: Fire-and-forget error logging | Yes | All `Promise.allSettled` failures logged at ERROR level. Truncation warnings logged at WARN. |
| QR-010: Loops/waits must have timeouts | Yes | Pagination loops terminate on `batch.length < PAGE_SIZE`. Application-level `Promise.race` timeout (15s) prevents indefinite waits. Timer is always cleaned up. |
| QR-011: DB commit before side-effects | No | N/A |
| QR-012: No hardcoded string literals | Yes | Using existing constants (`PR_HEALTH_PACK_ID`, `PLAN_LIMITS`). New constants: `RULE_BATCH_SIZE`, `PAGE_SIZE`, `EMAIL_BATCH_SIZE`, `ANALYTICS_TIMEOUT_MS`, `FINDINGS_LIMIT`, `MEMBERS_LIMIT`, `POLICY_LIMIT` |
| QR-013: Centralized config | Yes | Timeout and batch sizes defined as module constants. If they need runtime configurability, add to appConfig. |
| QR-014: Distinct states | Yes | `degraded` is a distinct boolean flag — separate from error/stale states. Frontend shows mutually exclusive banners. |
| QR-015: Bulk-load before loop | Yes | Members bulk-loaded before email batch loop. Preferences bulk-loaded before filtering. No per-iteration fetches. |

## Migration Notes

- **Index creation uses standard `CREATE INDEX`** (not CONCURRENTLY) — compatible with Drizzle migration runner's implicit transaction. Brief SHARE lock on tables <1M rows is acceptable. If tables grow beyond 1M rows in the future, create a separate non-transactional script for CONCURRENT index creation.
- **No schema changes to existing tables** — only new indexes added
- **New optional field `degraded` on DashboardSummary** — backwards compatible (undefined = not degraded)
- **New endpoints** (`digest-status`, `usage-check-status`) — additive, no breaking changes
- **New Redis keys** (`usage-check:{orgId}`, `digest-members-overflow:{orgId}`) — 24h TTL, no cleanup needed
- **Rollback**: Drop indexes (no data loss), revert service code (old behavior returns), delete Redis keys (auto-expire)
- **Deployment order**: Phase 1 → 2 → 3 → 5 → 4. Frontend Phase 4 depends on the `degraded` flag from Phase 3 being live. If rolled back, frontend gracefully handles `degraded === undefined` (banner simply doesn't show).

## References

- Original issue: #301
- Quality rules: `docs/context/quality-rules.md` (QR-001, QR-002, QR-009, QR-010, QR-015)
- Audit baseline: `docs/context/audit-baseline.md` (tracked as #301)
- Existing batch pattern: `apps/api/src/modules/notifications/usage-limit.processor.ts:26-30`
- Similar fix: `docs/projects/billing-batch-updates-298/` (N+1 sequential update fix)
- Frontend polling: `apps/web/src/hooks/use-poll.ts`
- Protection score: `apps/api/src/modules/analytics/protection-score.ts`
- Connection pool config: `packages/db/src/index.ts` (POOL_MAX = 10)
