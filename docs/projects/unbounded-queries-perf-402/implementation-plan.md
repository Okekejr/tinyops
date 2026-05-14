## AI Context Summary

- **Purpose**: Fix all unbounded queries, add safety timeouts, parallelize sequential operations, add worker heartbeat for liveness detection, improve UX for degraded/slow states across health dashboard, integrations, and digest features
- **Use When**: Implementing issue #402 fixes
- **Key Components**: worker-main.ts, system-health.controller.ts, pr-health-digest.service.ts, invitation-reminder.processor.ts, github.provider.ts, pr-health-recovery.processor.ts, billing.service.ts, rules.service.ts, integrations.service.ts, account.service.ts, observability-dashboard.tsx, connected-card.tsx, health-detail.tsx, system-degradation-banner.tsx, digest-delayed-card.tsx, background-task-tray.tsx
- **Critical Dependencies**: @tinyops/db schema, ioredis, ProcessorHeartbeatService, FailedOperationsService, NotificationsService, usePoll hook, framer-motion, StatusPulse
- **Common Patterns**: ProcessorHeartbeatService.beat(), Promise.all for independent queries, cursor pagination with iteration cap, AbortController for batch timeouts, SWR via localStorage, usePoll with exponential backoff
- **Related Files**: docs/context/quality-rules.md (QR-002, QR-010), docs/context/audit-baseline.md (#402), docs/projects/unbounded-queries-perf-387/implementation-plan.md

# Unbounded Queries, Performance & Reliability Fixes — Issue #402

## Skills To Be Used

- **manage-tests**: Use when implementing test files for Phase 1-5 changes

## Overview

Issue #402 identifies 11 backend performance findings: missing `.limit()` clauses, sequential queries that should be parallel, unbounded loops without timeout caps, and sequential external API calls without abort timeouts. This plan also incorporates findings from three reviews (Business, UX, Consumer):

- **Business**: Fix Tier 1 items immediately (health endpoint, digest cap, invitation limit), implement Tier 2 (worker pagination, GitHub timeout), add defensive limits to org-scoped queries
- **Consumer**: Add worker heartbeat for liveness detection, per-org digest timeout with failure notification, cursor pagination for invitations
- **UX**: SWR pattern for health dashboard, fix HealthDetail error state, sync progress for GitHub, service-wide degradation banner tiering, digest delayed state, background task tray

## Current State Analysis

### Key Discoveries:
- `worker-main.ts:153` — Loads ALL non-disabled rules at startup with no pagination. Only true OOM vector.
- `system-health.controller.ts:78-124` — 4 sequential COUNT queries; each ~50-100ms = 200-400ms total. `Promise.all` cuts to ~100ms.
- `pr-health-digest.service.ts:40` — `while(true)` has proper break conditions but no iteration cap. Already warns at 10 minutes.
- `invitation-reminder.processor.ts:25-43` — Loads ALL expiring invitations without limit. Already batches sending at 10.
- `github.provider.ts:149-189` — Fetches up to 100 PRs, then enriches in batches of 10. No per-batch AbortController timeout.
- `pr-health-recovery.processor.ts:22` — Sequential loop over degraded orgs (already capped at 500 by `getDegradedOrgs`). No wall-clock timeout.
- `billing.service.ts:712-715` — `reEnableDowngradeDisabledRules` scoped to orgId but no safety limit.
- `rules.service.ts:726` — `restoreDowngradedRules` identical pattern, scoped to orgId.
- `integrations.service.ts:594-657` — `getDependencyCount`/`getDependencyDetails` scoped to orgId+providerId.
- `account.service.ts:48-55` — `canDeleteAccount` owned orgs query scoped to userId.
- `worker-main.ts:221-222` — `freezeWindows` query scoped to orgId.
- **ProcessorHeartbeatService** already exists at `apps/api/src/modules/notifications/processor-heartbeat.service.ts` with Redis `set()` pattern.
- **FailedOperationsService** exists at `apps/api/src/modules/system/failed-operations.service.ts` with `record()` method.
- **usePoll** hook already has exponential backoff (doubles after 3 errors, caps at 60s).
- **SystemDegradationBanner** exists with healthy/degraded/critical states.
- **OrgScanReveal** has sophisticated progress/stall detection pattern.
- **ObservabilityDashboard** polls at 60s via `setInterval` with no SWR/caching.
- **HealthDetail** tracks `depError` state but shows no error UI (just empty state).

## What We're NOT Doing

- Adding new database migrations (all changes are code-only)
- Creating external status pages
- Adding WebSocket/SSE for real-time progress (using polling patterns already in codebase)
- Rewriting the entire health polling architecture (enhancing existing patterns)
- Adding user-facing "manual digest re-send" (out of scope, file as separate issue)

## Implementation Approach

**Order**: Backend safety fixes first (Phases 1-3) since frontend depends on backend API responses, then worker heartbeat infrastructure (Phase 4), then frontend UX improvements (Phases 5-7).

Each phase is independently testable and can be verified in isolation.

---

## Phase 1: Critical Backend Fixes (High-Leverage, < 30 min)

### Overview
Fix the highest-impact items: parallelize health queries, add iteration cap to digest loop, add limit to invitation query, add per-org timeout to digest processing.

### Implementation:

#### 1.1 Parallelize Health Endpoint Queries
**File**: `apps/api/src/modules/system/system-health.controller.ts`
**Changes**: Wrap 4 independent COUNT queries in `Promise.all`

Replace the sequential queries (lines ~78-124) with a single `Promise.all`. **IMPORTANT**: Each `db.select()` returns an array, so double-destructure to extract the single row from each result:

```typescript
const [[schedulerHealth], [execHealth], [policyHealth], [approvalHealth], workerHeartbeatRaw] = await Promise.all([
  db.select({
    total: sql<number>`count(*)::int`,
    failed: sql<number>`count(*) filter (where ${rules.schedulerStatus} = 'registration_failed')::int`,
  }).from(rules).where(and(eq(rules.orgId, orgId), ne(rules.mode, 'disabled'))),

  db.select({ timeouts: sql<number>`count(*)::int` })
    .from(executions)
    .where(and(
      eq(executions.orgId, orgId),
      eq(executions.status, 'timeout'),
      gte(executions.completedAt, new Date(Date.now() - 24 * 60 * 60 * 1000)),
    )),

  db.select({ stale: sql<number>`count(*)::int` })
    .from(policyWebhookDeliveries)
    .where(and(
      eq(policyWebhookDeliveries.orgId, orgId),
      inArray(policyWebhookDeliveries.evalStatus, ['evaluating', 'retrying']),
      lt(policyWebhookDeliveries.receivedAt, new Date(Date.now() - 2 * 60 * 1000)),
    )),

  db.select({ pendingRetries: sql<number>`count(*)::int` })
    .from(approvals)
    .where(and(
      eq(approvals.orgId, orgId),
      inArray(approvals.status, ['approved_execution_failed', 'retrying']),
    )),

  // Redis read runs in parallel with DB queries (fast operation)
  this.redis?.get('processor:heartbeat:rules-worker') ?? Promise.resolve(null),
]);

// Worker liveness detection (from heartbeat in Phase 4)
const parsedBeat = workerHeartbeatRaw ? parseInt(workerHeartbeatRaw, 10) : NaN;
const workerLastBeat = Number.isNaN(parsedBeat) ? null : parsedBeat;
const WORKER_STALE_THRESHOLD_MS = 120_000;
const workerAlive = workerLastBeat !== null && (Date.now() - workerLastBeat) < WORKER_STALE_THRESHOLD_MS;
```

**Note**: The 5th element is the Redis heartbeat read, running truly in parallel with the 4 DB queries. Also include `this.sessionService.getCleanupHealth()` as a 6th element in the `Promise.all` (it is an independent async call that currently runs sequentially after the 4 queries):

```typescript
const [[schedulerHealth], [execHealth], [policyHealth], [approvalHealth], workerHeartbeatRaw, sessionCleanupHealth] = await Promise.all([
  // ... 4 DB queries as above ...,
  this.redis?.get('processor:heartbeat:rules-worker') ?? Promise.resolve(null),
  this.sessionService.getCleanupHealth(),
]);
```

#### 1.2 Add Iteration Cap to Digest Pagination Loop
**File**: `apps/api/src/modules/pr-health/pr-health-digest.service.ts`
**Changes**: Add `MAX_ITERATIONS` safety cap to `while(true)` loop at line ~40

```typescript
const MAX_ITERATIONS = 200; // Safety: 200 * 500 = 100K rules max
let iterations = 0;

while (true) {
  if (++iterations > MAX_ITERATIONS) {
    logger.error({ iterations, offset }, 'PR Health digest pagination exceeded MAX_ITERATIONS — aborting');
    break;
  }
  // ... existing batch fetch ...
}
```

#### 1.3 Add Per-Org Timeout to Digest Processing
**File**: `apps/api/src/modules/pr-health/pr-health-digest.service.ts`
**Changes**: Wrap `sendDigestForOrg` in a timeout race. On timeout, record failure and notify affected org.

**Track processing state in Redis** (for DigestDelayedCard frontend):
```typescript
// Before the org loop — mark processing start
for (const orgId of orgRepoMap.keys()) {
  await this.redis?.set(`digest:processing:${orgId}`, Date.now().toString(), 'PX', 600_000);
}
```

In the `for (const [orgId, repo] of orgRepoMap)` loop (~line 70):
```typescript
const ORG_DIGEST_TIMEOUT_MS = 60_000;

for (const [orgId, repo] of orgRepoMap) {
  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    await Promise.race([
      this.sendDigestForOrg(orgId, repo),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('Digest timeout')), ORG_DIGEST_TIMEOUT_MS);
      }),
    ]);
    processed.push(orgId);
    await this.redis?.del(`digest:processing:${orgId}`);
  } catch (err) {
    const isTimeout = err instanceof Error && err.message === 'Digest timeout';
    logger.error({ orgId, err: String(err), isTimeout }, 'PR Health digest failed for org');
    failed.push(orgId);
    await this.redis?.del(`digest:processing:${orgId}`);

    if (isTimeout) {
      await this.recordDigestTimeout(orgId);
    }
  } finally {
    if (timer) clearTimeout(timer);
  }
}
```

Add helper method `recordDigestTimeout`:
```typescript
private async recordDigestTimeout(orgId: string): Promise<void> {
  try {
    await this.failedOpsService.record({
      orgId,
      category: FAILED_OP_CATEGORIES.EMAIL_NOTIFICATION,
      operation: FAILED_OP_OPERATIONS.SEND_DIGEST_EMAIL,
      severity: 'warning',
      title: 'PR Health digest timed out',
      detail: 'Digest processing exceeded 60 seconds for this organization. Will retry next scheduled run.',
      retryable: 'yes',
    });

    await this.notifyDigestSkipped(orgId);
  } catch (notifyErr) {
    logger.error({ orgId, err: String(notifyErr) }, 'Failed to record digest timeout');
  }
}

private async notifyDigestSkipped(orgId: string): Promise<void> {
  const db = getDb();
  const members = await db
    .select({ userId: orgMembers.userId })
    .from(orgMembers)
    .where(and(eq(orgMembers.orgId, orgId), inArray(orgMembers.role, ['admin', 'owner'])))
    .limit(50);

  if (members.length === 0) return;

  const today = new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  await db.insert(notifications).values(
    members.map((m) => ({
      userId: m.userId,
      orgId,
      category: 'pr_health' as const,
      title: 'PR Health digest delayed',
      body: `Your PR Health digest for ${today} could not be delivered due to a processing delay. It will retry on the next scheduled run. View current findings in the PR Health dashboard.`,
      actionUrl: '/pr-health',
      resourceType: 'pr_health_digest' as const,
      resourceId: orgId,
      severity: 'info' as const,
    })),
  );
}
```

**Dependencies**:
- `FailedOperationsService` is already injected as `this.failedOpsService`
- Add `notifications` to the existing `@tinyops/db` import: `import { ..., notifications } from '@tinyops/db';`
- Import `FAILED_OP_CATEGORIES` and `FAILED_OP_OPERATIONS` from `@tinyops/shared` (or from the local constants file where they are defined)
- Use `resourceType: 'pr_health_digest'` to match the existing pattern at line 339 of this file
- `orgMembers` is already imported

#### 1.4 Add Cursor Pagination to Invitation Reminder
**File**: `apps/api/src/modules/notifications/invitation-reminder.processor.ts`
**Changes**: Replace unbounded query with cursor-based pagination

**CRITICAL**: Verify `gt` is imported from `drizzle-orm` in this file. If not, add it to the existing import.

```typescript
async process(_job: Job): Promise<void> {
  const db = getDb();
  const now = new Date();
  const twoDaysFromNow = new Date(now.getTime() + 2 * 24 * 60 * 60 * 1000);
  const frontendUrl = appConfig.frontendUrl;

  const PAGE_SIZE = 100;
  let lastId: string | null = null;
  let totalProcessed = 0;
  const MAX_INVITATIONS = 5000;

  while (totalProcessed < MAX_INVITATIONS) {
    const conditions = [
      eq(teamInvitations.status, 'pending'),
      gt(teamInvitations.expiresAt, now),
      lt(teamInvitations.expiresAt, twoDaysFromNow),
    ];
    if (lastId) conditions.push(gt(teamInvitations.id, lastId));

    const batch = await db
      .select({
        id: teamInvitations.id,
        email: teamInvitations.email,
        role: teamInvitations.role,
        token: teamInvitations.token,
        expiresAt: teamInvitations.expiresAt,
        orgId: teamInvitations.orgId,
        orgName: organizations.name,
      })
      .from(teamInvitations)
      .innerJoin(organizations, eq(teamInvitations.orgId, organizations.id))
      .where(and(...conditions))
      .orderBy(teamInvitations.id)
      .limit(PAGE_SIZE);

    if (batch.length === 0) break;

    const SEND_BATCH_SIZE = 10;
    for (let i = 0; i < batch.length; i += SEND_BATCH_SIZE) {
      const sendBatch = batch.slice(i, i + SEND_BATCH_SIZE);
      await Promise.allSettled(sendBatch.map((inv) => this.sendReminder(inv, now, frontendUrl)));
    }

    lastId = batch[batch.length - 1].id;
    totalProcessed += batch.length;
    if (batch.length < PAGE_SIZE) break;
  }

  if (totalProcessed >= MAX_INVITATIONS) {
    logger.warn({ totalProcessed }, 'Invitation reminder hit MAX_INVITATIONS cap');
  }

  // Preserve existing heartbeat call (moved to end of paginated loop)
  await this.heartbeat.beat('invitation-reminders');
}
```

### Tests (write alongside implementation -- TDD):

#### Unit Tests:
- `system-health.controller.spec.ts`: Verify all 4 queries execute concurrently (mock DB, verify single await)
- `pr-health-digest.service.spec.ts`: Verify MAX_ITERATIONS cap breaks the loop; verify per-org timeout triggers failure recording and notification
- `invitation-reminder.processor.spec.ts`: Verify cursor pagination iterates correctly; verify MAX_INVITATIONS cap

#### Integration Tests:
- Health endpoint returns same data as before (regression)
- Digest service handles timeout gracefully without crashing

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/api test` passes
- [ ] TypeScript compiles without errors
- [ ] Health endpoint response time drops from ~300ms to ~100ms (measurable in tests)

#### Manual Verification:
- [ ] Health dashboard loads noticeably faster
- [ ] Digest processor completes without hanging on test data

---

## Phase 2: Worker Startup Safety (OOM Prevention)

### Overview
Paginate `registerAllRulesFromDb` to prevent OOM at scale, and add freeze windows query limit.

### Implementation:

#### 2.1 Paginate Rule Registration at Startup
**File**: `apps/api/src/worker-main.ts`
**Changes**: Replace unbounded `db.select().from(rules)` with cursor-based pagination

```typescript
async function registerAllRulesFromDb() {
  const db = getDb();
  const BATCH_SIZE = 500;
  let lastId: string | null = null;
  let totalRegistered = 0;
  let totalSkipped = 0;

  logger.info('Beginning rule registration from database...');

  while (true) {
    const conditions = [ne(rules.mode, RULE_MODES.DISABLED)];
    if (lastId) conditions.push(gt(rules.id, lastId));

    const batch = await db
      .select()
      .from(rules)
      .where(and(...conditions))
      .orderBy(rules.id)
      .limit(BATCH_SIZE);

    if (batch.length === 0) break;

    for (const rule of batch) {
      const parsed = TriggerConfigSchema.safeParse(rule.triggerConfig);
      if (!parsed.success) {
        logger.error({ ruleId: rule.id, error: parsed.error.message }, 'Invalid triggerConfig in DB — skipping rule registration');
        totalSkipped++;
        continue;
      }
      // Preserve existing registration logic: creates a BullMQ repeatable job via rulesQueue.add()
      // Copy the entire existing if/else block after safeParse check — it handles cronExpression
      // vs interval scheduling. Do not modify this logic, just wrap it in the pagination structure.
      totalRegistered++;
    }

    lastId = batch[batch.length - 1].id;
    if (batch.length < BATCH_SIZE) break;
  }

  logger.info({ totalRegistered, totalSkipped }, 'Rule registration complete');
}
```

**CRITICAL**: `gt` is NOT currently imported in worker-main.ts. Add it to the existing import at line 8:
```typescript
import { eq, ne, and, isNull, lt, gt, sql, inArray } from 'drizzle-orm';
```

#### 2.2 Add Limit to Freeze Windows Query
**File**: `apps/api/src/worker-main.ts`
**Changes**: Add `.limit(100)` to freeze windows query (~line 221)

```typescript
const activeWindows = await db.select().from(freezeWindows)
  .where(and(eq(freezeWindows.orgId, rule.orgId), eq(freezeWindows.isActive, true)))
  .limit(100);
```

No org will have 100 concurrent freeze windows. This is a defensive cap only.

### Tests (write alongside implementation -- TDD):

#### Unit Tests:
- `worker-main.spec.ts`: Verify rule registration processes in batches (mock DB returning 1200 rules across 3 pages)
- Verify invalid triggerConfig rules are skipped and counted
- Verify freeze windows query includes `.limit(100)`

### Success Criteria:

#### Automated Verification:
- [ ] TypeScript compiles without errors
- [ ] Worker starts successfully with test data

#### Manual Verification:
- [ ] Worker logs show batched registration: "Beginning rule registration..." then "Rule registration complete" with counts

---

## Phase 3: External Call Safety (Timeouts & Caps)

### Overview
Add AbortController timeout to GitHub provider batch calls, add wall-clock timeout to recovery processor, add defensive limits to org-scoped queries.

### Implementation:

#### 3.1 Add Per-Request Timeout to GitHub Provider Batch Calls
**File**: `apps/api/src/modules/integrations/providers/github.provider.ts`
**Changes**: Pass explicit `timeoutMs` to each `httpGet` call in the enrichment loop.

The `httpGet` method in `base.provider.ts:27` already has an internal AbortController with a configurable timeout as its 3rd parameter: `httpGet(url, headers, timeoutMs)`. Currently the batch calls use the default timeout (`appConfig.http.defaultTimeoutMs`). We add an explicit 30s per-request timeout to prevent hung connections:

```typescript
case 'repo.pull_requests': {
  const repo = this.resolveRepo(creds, context);
  const prState = context?.state === 'merged' ? 'closed' : 'open';
  const sortParam = context?.state === 'merged' ? '&sort=updated&direction=desc' : '';
  const listPrs = await this.httpGet(
    `https://api.github.com/repos/${repo}/pulls?state=${prState}&per_page=100${sortParam}`, h,
  ) as Array<Record<string, unknown>>;
  const filtered = context?.state === 'merged'
    ? listPrs.filter((pr) => pr.merged_at !== null)
    : listPrs;
  const nonDraft = filtered.filter((pr) => !pr.draft);

  const BATCH = 10;
  const PER_REQUEST_TIMEOUT_MS = 30_000;
  const enriched: Array<Record<string, unknown>> = [];

  for (let i = 0; i < nonDraft.length; i += BATCH) {
    const batch = nonDraft.slice(i, i + BATCH);
    const details = await Promise.allSettled(
      batch.map((pr) =>
        this.httpGet(
          `https://api.github.com/repos/${repo}/pulls/${pr.number}`,
          h,
          PER_REQUEST_TIMEOUT_MS,
        ) as Promise<Record<string, unknown>>,
      ),
    );

    for (let j = 0; j < batch.length; j++) {
      const detail = details[j];
      const base = batch[j];
      // Use null (not 0) for failed fetches so the UI can distinguish "no data" from "0 changes"
      const additions = detail.status === 'fulfilled' ? ((detail.value.additions as number) ?? null) : null;
      const deletions = detail.status === 'fulfilled' ? ((detail.value.deletions as number) ?? null) : null;
      const linesChanged = (additions !== null && deletions !== null) ? additions + deletions : null;
      enriched.push({
        number: base.number,
        title: base.title,
        author: (base.user as Record<string, unknown>)?.login,
        isDraft: base.draft,
        age: Math.floor((Date.now() - new Date(base.created_at as string).getTime()) / (1000 * 60 * 60 * 24)),
        additions,
        deletions,
        linesChanged,
        url: base.html_url,
        createdAt: base.created_at,
        updatedAt: base.updated_at,
      });
    }
  }
  return enriched;
}
```

**Why this works**: `base.provider.ts:27-37` defines `httpGet(url, headers, timeoutMs)` which already creates its own AbortController and calls `controller.abort()` after `timeoutMs`. Each individual request in the batch will abort after 30s. Since `Promise.allSettled` is used, timed-out requests resolve as `rejected` and we gracefully fall back to 0 for additions/deletions.

#### 3.2 Add Wall-Clock Timeout to Recovery Processor
**File**: `apps/api/src/modules/pr-health/pr-health-recovery.processor.ts`
**Changes**: Add wall-clock timeout to the sequential org processing loop

**CRITICAL**: The existing recovery processor has important branch logic (detecting `max_attempts_reached`, calling `this.systemEventListener.onRecoveryStalled()`, recording failed operations). The wall-clock timeout must wrap AROUND the existing logic, not replace it.

```typescript
async process(_job: Job): Promise<void> {
  const WALL_CLOCK_TIMEOUT_MS = 5 * 60 * 1000; // 5 minutes max
  const startTime = Date.now();
  // getDegradedOrgs returns results ordered by prHealthDegradedAt ASC (longest-degraded first)
  // This ensures wall-clock timeout prioritizes the orgs that have been degraded longest
  const degradedOrgs = await this.prHealthService.getDegradedOrgs();

  let processed = 0;
  let recovered = 0;

  for (const org of degradedOrgs) {
    if (Date.now() - startTime > WALL_CLOCK_TIMEOUT_MS) {
      logger.warn(
        { processed, remaining: degradedOrgs.length - processed, elapsed: Date.now() - startTime },
        'PR Health recovery hit wall-clock timeout — stopping',
      );
      break;
    }

    try {
      const result = await this.prHealthService.attemptAutoRecovery(org.id);
      if (result.recovered) {
        recovered++;
        logger.info({ orgId: org.id }, 'PR Health auto-recovery succeeded');
      } else if (result.reason === 'max_attempts_reached') {
        // PRESERVE: notify admins that recovery is exhausted for this org
        void this.systemEventListener.onRecoveryStalled(org.id, org.recoveryAttempts ?? 0);
      } else {
        logger.debug({ orgId: org.id, reason: result.reason }, 'Recovery not yet successful');
      }
      processed++;
    } catch (err) {
      logger.error({ orgId: org.id, err: String(err) }, 'Recovery attempt failed');
      // Intentionally awaited (not fire-and-forget) — ensures failure is recorded before moving on.
      // Wall-clock timeout above guards against this call being slow.
      await this.failedOperationsService.record({
        orgId: org.id,
        category: FAILED_OP_CATEGORIES.RECOVERY,
        operation: FAILED_OP_OPERATIONS.AUTO_RECOVERY,
        severity: 'warning',
        title: 'PR Health auto-recovery failed',
        detail: String(err),
        retryable: 'yes',
      });
      processed++;
    }
  }

  logger.info({ processed, recovered, total: degradedOrgs.length, durationMs: Date.now() - startTime }, 'Recovery processor run complete');
}
```

**Note**: This preserves ALL existing behavior (stalled notification, failure recording) while adding only the wall-clock timeout check at the top of each iteration.

#### 3.3 Add Defensive Limits to Org-Scoped Queries

These queries are naturally bounded by org/user scope but get safety caps for defensive coding.

**File**: `apps/api/src/modules/billing/billing.service.ts` (~line 712)
```typescript
const disabledRules = await db
  .select({ id: rules.id, previousMode: rules.previousMode })
  .from(rules)
  .where(and(eq(rules.orgId, orgId), eq(rules.disabledByDowngrade, true)))
  .limit(1000);
```

**File**: `apps/api/src/modules/rules/rules.service.ts` (~line 726)
```typescript
const downgradedRules = await db
  .select()
  .from(rules)
  .where(and(eq(rules.orgId, orgId), eq(rules.disabledByDowngrade, true)))
  .limit(1000);
```

**File**: `apps/api/src/modules/integrations/integrations.service.ts` (~line 594 and ~line 630)
```typescript
// getDependencyCount
const dependentRules = await db
  .select({ id: rules.id, scheduleGuard: rules.scheduleGuard })
  .from(rules)
  .where(and(eq(rules.orgId, orgId), or(...)))
  .limit(1000);

// getDependencyDetails
const dependentRules = await db
  .select({ id: rules.id, name: rules.name, mode: rules.mode, scheduleGuard: rules.scheduleGuard })
  .from(rules)
  .where(and(eq(rules.orgId, orgId), sql`${rules.mode} != 'disabled'`, or(...)))
  .limit(1000);
```

**File**: `apps/api/src/modules/account/account.service.ts` (~line 48)
```typescript
const ownedOrgs = await db
  .select({ id: organizations.id, name: organizations.name, createdAt: organizations.createdAt })
  .from(organizations)
  .where(eq(organizations.ownerId, userId))
  .limit(100);
```

### Tests (write alongside implementation -- TDD):

#### Unit Tests:
- `github.provider.spec.ts`: Verify batch timeout aborts after 30s, returns partial results
- `pr-health-recovery.processor.spec.ts`: Verify wall-clock timeout stops processing and logs warning
- Verify all org-scoped queries have `.limit()` appended

### Success Criteria:

#### Automated Verification:
- [ ] TypeScript compiles without errors
- [ ] All existing tests pass
- [ ] New tests for timeout behaviors pass

#### Manual Verification:
- [ ] GitHub provider handles slow GitHub responses gracefully
- [ ] Recovery processor completes within 5 minutes even with many degraded orgs

---

## Phase 4: Worker Heartbeat Infrastructure (Consumer Trust)

### Overview
Add a periodic heartbeat from the worker process to Redis. Expose heartbeat staleness in the health endpoint so the frontend can detect a dead worker.

### Implementation:

#### 4.1 Add Worker Heartbeat
**File**: `apps/api/src/worker-main.ts`
**Changes**: After worker starts, write heartbeat to Redis every 30 seconds

After line ~530 (after `registerAllRulesFromDb()` call), add. **Note**: Heartbeat starts immediately on worker boot, even before rule registration completes. This is intentional — liveness is about the process being alive, not registration completeness:

```typescript
// Worker heartbeat — write liveness signal to Redis every 30s
const HEARTBEAT_INTERVAL_MS = 30_000;
const HEARTBEAT_KEY = 'processor:heartbeat:rules-worker';
const HEARTBEAT_TTL_MS = 120_000; // 2 minutes — if stale, worker is presumed dead

async function writeHeartbeat() {
  try {
    await connection.set(HEARTBEAT_KEY, Date.now().toString(), 'PX', HEARTBEAT_TTL_MS);
  } catch (err) {
    logger.error({ err: String(err) }, 'Worker heartbeat write failed');
  }
}

// Initial heartbeat
void writeHeartbeat();
const heartbeatInterval = setInterval(() => void writeHeartbeat(), HEARTBEAT_INTERVAL_MS);
heartbeatInterval.unref(); // Don't keep the event loop alive if shutdown is in progress
```

**IMPORTANT**: Add `clearInterval(heartbeatInterval)` to the EXISTING SIGTERM handler at line ~534, rather than registering a duplicate listener:

```typescript
process.on('SIGTERM', async () => {
  logger.info('SIGTERM received, shutting down workers');
  clearInterval(heartbeatInterval);  // <-- add this line
  await ruleWorker.close();
  await cleanupWorker.close();
  await avatarCleanupHandle?.worker.close();
  process.exit(0);
});
```

#### 4.2 Expose Worker Liveness in Health Endpoint
**File**: `apps/api/src/modules/system/system-health.controller.ts`
**Changes**: Read heartbeat timestamp from Redis and include worker status in health response

The Redis heartbeat read is already included in the `Promise.all` block from Phase 1.1. The `workerAlive` boolean is computed from the result there. No additional `await` needed here — just include the `worker` object in the response.

Include in response:
```typescript
return {
  // ... existing fields ...
  worker: {
    alive: workerAlive,
    lastBeatAt: workerLastBeat ? new Date(workerLastBeat).toISOString() : null,
    staleThresholdMs: WORKER_STALE_THRESHOLD_MS,
  },
};
```

**Note**: Inject Redis into the controller. The controller likely already has access via NestJS DI (`@Inject('REDIS') private readonly redis: IORedis | null`). If not, add it.

#### 4.3 Update Health Response Type
**File**: `packages/shared/src/types/system-health.ts` (line ~41, `OpsHealthResponse` interface)
**Changes**: Add worker field as a SEPARATE interface (NOT as an `OpsHealthIndicator`) to avoid breaking `OpsHealthStrip`.

**CRITICAL**: The existing `OpsHealthStrip` component does `Object.values(data).some((d) => d.status !== 'healthy')`. If `worker` is added as a plain object without a `.status` field, this will always evaluate to `true` and permanently show "issues". Solution: use a separate response wrapper.

```typescript
export interface WorkerLiveness {
  alive: boolean;
  lastBeatAt: string | null;
  staleThresholdMs: number;
}

// Keep OpsHealthResponse unchanged for backward compatibility
export interface OpsHealthResponse {
  scheduler: OpsHealthIndicator;
  executions: OpsHealthIndicator;
  policies: OpsHealthIndicator;
  approvals: OpsHealthIndicator;
  sessions: OpsHealthIndicator;
}

// New extended response type for the endpoint
export interface OpsHealthWithWorkerResponse extends OpsHealthResponse {
  worker: WorkerLiveness;
}
```

**Frontend usage**: The `OpsHealthStrip` continues using `OpsHealthResponse` (the 5 indicators). The `DegradationBanner` reads `worker` from the operations health context.

**CRITICAL**: The `OpsHealthStrip` component at `ops-health-strip.tsx:53` does `Object.values(data).some((d) => d.status !== 'healthy')`. If `worker` (which has `.alive` not `.status`) is included, this evaluates `undefined !== 'healthy'` = `true`, permanently showing "issues". The strip must destructure `worker` out before iterating.

In the API client type, update `getOpsHealth()`:
```typescript
// api-client.ts
async getOpsHealth(): Promise<OpsHealthWithWorkerResponse> { ... }
```

In `OpsHealthStrip`, destructure before iterating:
```typescript
// ops-health-strip.tsx
const { data } = usePoll<OpsHealthWithWorkerResponse>(() => apiClient.getOpsHealth(), 60_000, enabled);

// Separate worker from the 5 health indicators
const indicators = data ? (() => {
  const { worker, ...rest } = data;
  return rest;
})() : null;

// Use `indicators` (not `data`) for Object.values iteration
const hasIssues = indicators && Object.values(indicators).some((d) => d.status !== 'healthy');
```

In the operations health context (for `DegradationBanner`):
```typescript
// operations-health-context.tsx
const { data } = usePoll<OpsHealthWithWorkerResponse>(() => apiClient.getOpsHealth(), 60_000, isAdminOrOwner);
// Expose full response; DegradationBanner reads data?.worker?.alive ?? true
```

**Note**: The frontend defaults `worker?.alive` to `true` if the field is missing (backward compatibility during rolling deploys).

### Tests (write alongside implementation -- TDD):

#### Unit Tests:
- Verify heartbeat writes to Redis every 30s (mock timer)
- Verify health endpoint reads heartbeat and reports `alive: true` when fresh
- Verify health endpoint reports `alive: false` when heartbeat is stale (>2 min old)
- Verify health endpoint reports `alive: false` when no heartbeat exists (null)

### Success Criteria:

#### Automated Verification:
- [ ] TypeScript compiles without errors
- [ ] Health endpoint includes `worker` field in response
- [ ] Tests verify heartbeat staleness detection

#### Manual Verification:
- [ ] Worker logs confirm heartbeat writes on startup
- [ ] Health endpoint shows `worker.alive: true` when worker is running
- [ ] If worker is killed, health endpoint shows `worker.alive: false` within 2 minutes

---

## Phase 5: Frontend — SWR Pattern & Error States

### Overview
Add stale-while-revalidate pattern to ObservabilityDashboard, fix HealthDetail error state, and enhance SystemDegradationBanner with worker liveness awareness.

### Implementation:

#### 5.1 Add SWR Pattern to ObservabilityDashboard
**File**: `apps/web/src/components/integrations/observability-dashboard.tsx`
**Changes**: Show cached health data instantly from localStorage, refresh in background

```typescript
```typescript
// orgId from useSession() — scopes cache per org to prevent stale cross-org data
const { data: session } = useSession();
const orgId = session?.user?.orgId ?? '';
const CACHE_KEY = `tinyops:health-overview-cache:${orgId}`;
```

```typescript
function getCachedHealth(key: string): HealthOverview | null {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const { data, timestamp } = JSON.parse(raw);
    // Accept cache up to 5 minutes old
    if (Date.now() - timestamp > 5 * 60 * 1000) return null;
    return data;
  } catch { return null; }
}

function setCachedHealth(key: string, data: HealthOverview): void {
  try {
    localStorage.setItem(key, JSON.stringify({ data, timestamp: Date.now() }));
  } catch { /* quota exceeded — ignore */ }
}
```

In the component:
```typescript
const [data, setData] = useState<HealthOverview | null>(() => getCachedHealth(CACHE_KEY));
const [loading, setLoading] = useState(true); // reuses existing loading state
const [isRevalidating, setIsRevalidating] = useState(false);
const [error, setError] = useState(false);

// Track whether we have data via ref to avoid stale closure in useCallback
const hasDataRef = useRef(data !== null);
useEffect(() => { hasDataRef.current = data !== null; }, [data]);

const fetchData = useCallback(async () => {
  if (hasDataRef.current) setIsRevalidating(true);
  else setLoading(true);

  try {
    const fresh = await apiClient.getIntegrationHealthOverview();
    setData(fresh);
    setCachedHealth(CACHE_KEY, fresh);
    setError(false);
  } catch {
    setError(true);
  } finally {
    setIsRevalidating(false);
    setLoading(false);
  }
}, []);
```

**Note**: Import `useRef` from React alongside existing hooks.

Add revalidating indicator and cache age (subtle, not a full skeleton replacement):
```tsx
const [cacheAge, setCacheAge] = useState<number | null>(null);

// On mount, compute how old the cached data is (if any)
useEffect(() => {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    if (raw) {
      const { timestamp } = JSON.parse(raw);
      const ageMin = Math.floor((Date.now() - timestamp) / 60_000);
      // Only show age when meaningfully stale (2+ minutes)
      setCacheAge(ageMin > 1 ? ageMin : null);
    }
  } catch { /* ignore */ }
}, []);

// Clear cache age once fresh data arrives
useEffect(() => { if (!isRevalidating && data) setCacheAge(null); }, [isRevalidating, data]);

// In the header area:
{isRevalidating && (
  <span className="text-2xs text-content-tertiary animate-pulse">updating...</span>
)}
{cacheAge !== null && !isRevalidating && (
  <span className="text-2xs text-content-tertiary">{cacheAge}m ago</span>
)}
```

#### 5.2 Fix HealthDetail Timeout/Error State
**File**: `apps/web/src/components/integrations/health-detail.tsx`
**Changes**: When `depError` is true, show meaningful error state instead of skeleton

**IMPORTANT**: `HealthDetail` does NOT have a `fetchData` function. Data is fetched inside a `useEffect`. Use a `retryCount` state to re-trigger the effect.

Add state:
```tsx
const [retryCount, setRetryCount] = useState(0);
const [retrying, setRetrying] = useState(false);
```

In the existing `useEffect` that fetches dependency data, add `retryCount` to the dependency array so incrementing it re-triggers the fetch.

Replace the section where `depDetails === null` shows Skeleton:
```tsx
import { motion } from 'framer-motion';
import { CloudOff } from 'lucide-react';

{depError ? (
  <motion.div
    initial={{ opacity: 0, y: 4 }}
    animate={{ opacity: 1, y: 0 }}
    transition={{ duration: 0.2 }}
    className="flex flex-col items-center gap-2 rounded-lg border border-dashed border-edge/30 px-4 py-6 text-center"
  >
    <CloudOff className="h-5 w-5 text-content-tertiary" />
    <p className="text-sm text-content-secondary">Couldn&apos;t load dependency details</p>
    <p className="text-2xs text-content-tertiary">Check your connection or try again.</p>
    <button
      onClick={() => { setDepError(false); setRetrying(true); setRetryCount((c) => c + 1); }}
      className="mt-1 text-2xs text-accent hover:text-accent-hover transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50 focus-visible:ring-offset-2 rounded-sm"
    >
      {retrying ? 'Retrying...' : 'Retry'}
    </button>
  </motion.div>
) : depDetails === null ? (
  <Skeleton className="h-16 w-full" />
) : (
  // ... existing dependency display ...
)}
```

In the `useEffect` success handler, add `setRetrying(false)`. On error, also `setRetrying(false)`. This avoids the jarring three-state flash (error → skeleton → data) by keeping the error card visible with "Retrying..." text until the response arrives.

#### 5.3 Enhance DegradationBanner with Worker Liveness
**File**: `apps/web/src/components/dashboard/degradation-banner.tsx` (NOT `system-degradation-banner.tsx`)

**CRITICAL**: The dashboard layout (`apps/web/src/app/(dashboard)/layout.tsx:41`) renders `<DegradationBanner />`, not `<SystemDegradationBanner />`. The `DegradationBanner` component uses `useOperationsHealth()` context. Changes must target this component to be visible.

**Changes**: Read worker status from the operations health context and show worker-specific messaging.

```tsx
export function DegradationBanner() {
  const { data } = useOperationsHealth();
  const workerAlive = data?.worker?.alive ?? true;
  const isCritical = data?.status === 'critical';
  const workerLastBeat = data?.worker?.lastBeatAt;

  // Dismiss key includes lastBeatAt so banner reappears if worker dies again
  const dismissKey = `ops-banner-dismissed-${workerLastBeat ?? 'none'}`;
  const [dismissed, setDismissed] = useState(() =>
    sessionStorage.getItem(dismissKey) === 'true',
  );

  // Show banner if critical OR worker is dead
  const shouldShow = isCritical || !workerAlive;
  if (!shouldShow || dismissed) return null;

  const message = !workerAlive
    ? 'Scheduled rules are temporarily paused — our background processor is restarting. Your existing PR checks and policies remain active. This usually resolves within 2 minutes.'
    : 'Some operations are experiencing issues. View the health dashboard for details.';

  // Worker-down is informational (polite), critical ops failure is assertive
  const ariaLive = isCritical ? 'assertive' : 'polite';
  const ariaRole = isCritical ? 'alert' : 'status';

  return (
    // ... existing banner UI with role={ariaRole} aria-live={ariaLive} and updated message ...
    // onDismiss: sessionStorage.setItem(dismissKey, 'true'); setDismissed(true);
  );
}
```

#### 5.4 Wire Worker Status into Operations Health Context
**File**: `apps/web/src/contexts/operations-health-context.tsx`
**Changes**: The `useOperationsHealth()` context calls `GET /api/operations-health/summary` (via `OperationsHealthController`), NOT `GET /api/system/health/ops`. These are different endpoints. The worker heartbeat is added to the `system-health.controller.ts` endpoint (Phase 4.2).

To make worker liveness available to `DegradationBanner` (which uses `useOperationsHealth()`), we have two options:

**Option chosen**: Have the operations health context ALSO read worker liveness from the ops health endpoint:

```typescript
// operations-health-context.tsx
interface OperationsHealthData {
  summary: OperationsHealthSummary;  // from GET /api/operations-health/summary
  worker: WorkerLiveness | null;      // from GET /api/system/health/ops (worker field)
}

// Poll both endpoints in parallel
const { data: summary } = usePoll<OperationsHealthSummary>(
  () => apiClient.getOperationsHealthSummary(),
  60_000,
  isAdminOrOwner,
);

const { data: opsHealth } = usePoll<OpsHealthWithWorkerResponse>(
  () => apiClient.getOpsHealth(),
  60_000,
  isAdminOrOwner,
);

// Expose combined data
const value = {
  ...summary,
  worker: opsHealth?.worker ?? null,
};
```

The `DegradationBanner` reads `data?.worker?.alive ?? true` with a safe default for backward compatibility. This keeps the ops health endpoint as the single source of truth for worker liveness while making it available through the operations health context that `DegradationBanner` already consumes.

### Tests (write alongside implementation -- TDD):

#### Unit Tests:
- ObservabilityDashboard renders cached data on mount (mock localStorage)
- ObservabilityDashboard shows "updating..." when revalidating
- HealthDetail shows error state when `depError` is true
- SystemDegradationBanner shows critical state when `workerAlive` is false

### Success Criteria:

#### Automated Verification:
- [ ] TypeScript compiles without errors
- [ ] Component tests pass

#### Manual Verification:
- [ ] ObservabilityDashboard shows data instantly on page load (no skeleton flash)
- [ ] HealthDetail shows "Couldn't load dependency details" with retry on error
- [ ] Dashboard shows critical banner when worker heartbeat is stale

---

## Phase 6: Frontend — Digest Delayed Card & Sync Progress

### Overview
Add a DigestDelayedCard component for when digests are in progress/delayed, and enhance GitHub integration sync with better progress communication.

### Implementation:

#### 6.1 Create DigestDelayedCard Component
**File**: `apps/web/src/components/pr-health/digest-delayed-card.tsx` (new file)
**Changes**: Create component that shows when digest processing is delayed

**Trigger mechanism — requires backend change (added in Phase 1.3)**:

The current `GET /api/pr-health/digest-status` endpoint returns `{ lastDigestSentAt, lastDeliveryStatus, membersLimitHit }` — it does NOT currently track in-progress state. Phase 1.3 adds:

1. **Redis tracking**: Before `sendDigestsForAllOrgs` starts, set `digest:processing:{orgId}` with value `Date.now().toString()` and `PX 600_000` (10 min TTL). Clear after success/failure.
2. **Endpoint enhancement**: In the `pr-health.controller.ts` digest-status handler, read the Redis key. If present, include `processingStatus: 'processing'` and `processingStartedAt: <ISO string>`. Otherwise, `processingStatus: 'idle'`.
3. **Frontend**: The existing PR Health page fetches digest status. When `processingStatus === 'processing'`, render `DigestDelayedCard` with `startedAt={processingStartedAt}`.

No new endpoint needed — just an extension of the existing one.

```tsx
'use client';

import { useEffect, useState } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import { Clock, ExternalLink } from 'lucide-react';
import { StatusPulse } from '@/components/ui/status-pulse';

interface DigestDelayedCardProps {
  startedAt: string;
  lastDigestUrl?: string;
}

export function DigestDelayedCard({ startedAt, lastDigestUrl }: DigestDelayedCardProps) {
  const prefersReducedMotion = useReducedMotion();
  const [tick, setTick] = useState(0);

  // Re-render every 30s so elapsed time and warning escalation update
  useEffect(() => {
    const interval = setInterval(() => setTick((t) => t + 1), 30_000);
    return () => clearInterval(interval);
  }, []);

  const rawElapsed = Math.floor((Date.now() - new Date(startedAt).getTime()) / 60_000);
  const elapsed = Number.isNaN(rawElapsed) ? 0 : rawElapsed;
  const isLong = elapsed > 5;

  // Suppress tick lint warning
  void tick;

  return (
    <motion.div
      role="status"
      aria-live="polite"
      initial={prefersReducedMotion ? {} : { opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={prefersReducedMotion ? { duration: 0 } : { duration: 0.2 }}
      className={`rounded-xl border px-4 py-3 ${
        isLong
          ? 'border-warning/20 bg-warning/[0.03]'
          : 'border-edge/30 bg-surface-secondary/30'
      }`}
    >
      <div className="flex items-start gap-3">
        <div className="mt-0.5 flex items-center gap-1.5 shrink-0">
          <StatusPulse status={isLong ? 'warning' : 'inactive'} size="sm" />
          <Clock className={`h-4 w-4 ${isLong ? 'text-warning' : 'text-content-tertiary'}`} />
        </div>
        <div className="flex-1 space-y-1">
          <p className="text-sm font-medium text-content-primary">
            {isLong ? 'Digest preparation is taking longer than expected' : 'Your digest is still being prepared'}
          </p>
          <p className="text-2xs text-content-tertiary">
            {isLong
              ? "We'll email you when it's ready. You can view individual PR health scores on each repository."
              : `Large repositories take longer to analyze. Started ${elapsed} min ago.`}
          </p>
          {lastDigestUrl && (
            <a
              href={lastDigestUrl}
              aria-label="View last digest (opens current PR health)"
              className="inline-flex items-center gap-1 text-2xs text-accent hover:text-accent-hover transition-colors mt-1"
            >
              View last digest <ExternalLink className="h-3 w-3" aria-hidden="true" />
            </a>
          )}
        </div>
      </div>
    </motion.div>
  );
}
```

#### 6.2 Enhance GitHub Sync Progress Communication
**File**: `apps/web/src/components/integrations/connected-card.tsx`
**Changes**: When sync is in progress and taking long (>15s), show stall indicator

Derive `syncStartedAt` internally via `useRef` — no parent changes needed:
```tsx
const syncStartRef = useRef<number | null>(null);
const [syncTick, setSyncTick] = useState(0);

// Capture sync start time when isRefreshing transitions to true
useEffect(() => {
  if (isRefreshing) {
    syncStartRef.current = Date.now();
  } else {
    syncStartRef.current = null;
  }
}, [isRefreshing]);

// Re-render every 5s while syncing to detect stall
useEffect(() => {
  if (!isRefreshing) return;
  const interval = setInterval(() => setSyncTick((t) => t + 1), 5_000);
  return () => clearInterval(interval);
}, [isRefreshing]);

void syncTick; // suppress unused warning — forces re-render
const syncElapsed = syncStartRef.current ? Math.floor((Date.now() - syncStartRef.current) / 1000) : 0;
const isSyncSlow = isRefreshing && syncElapsed > 15;

// Below the existing status badge, conditionally render:
{isSyncSlow && (
  <motion.p
    aria-live="polite"
    initial={{ opacity: 0, height: 0 }}
    animate={{ opacity: 1, height: 'auto' }}
    className="text-2xs text-warning mt-1"
  >
    Syncing is slower than usual. GitHub may be rate-limiting requests.
  </motion.p>
)}
```

### Tests (write alongside implementation -- TDD):

#### Unit Tests:
- DigestDelayedCard renders normal state for elapsed < 5 min
- DigestDelayedCard renders warning state for elapsed > 5 min
- ConnectedCard shows stall warning after 15s of syncing

### Success Criteria:

#### Automated Verification:
- [ ] TypeScript compiles without errors
- [ ] Component tests pass

#### Manual Verification:
- [ ] DigestDelayedCard appears with correct messaging
- [ ] GitHub integration shows "slower than usual" after 15s stall

---

## Phase 7: Frontend — Background Task Tray

### Overview
Add a small persistent indicator in the bottom-right corner showing active background operations (digest processing, sync operations). This provides visibility into batch operations.

### Implementation:

#### 7.1 Create BackgroundTaskTray Component
**File**: `apps/web/src/components/dashboard/background-task-tray.tsx` (new file)

```tsx
'use client';

import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Activity, CheckCircle2, AlertCircle, X } from 'lucide-react';

export interface BackgroundTask {
  id: string;
  label: string;
  status: 'running' | 'stalled' | 'failed' | 'completed';
  progress?: { current: number; total: number };
}

interface BackgroundTaskTrayProps {
  tasks: BackgroundTask[];
  onDismiss?: (taskId: string) => void;
}

export function BackgroundTaskTray({ tasks, onDismiss }: BackgroundTaskTrayProps) {
  const [expanded, setExpanded] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const activeTasks = tasks.filter((t) => t.status !== 'completed');
  const hasActive = activeTasks.length > 0;

  // Keyboard: Escape to collapse, restore focus to trigger
  useEffect(() => {
    if (!expanded) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setExpanded(false);
        triggerRef.current?.focus();
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [expanded]);

  // Focus the panel on expand
  useEffect(() => {
    if (expanded) panelRef.current?.focus();
  }, [expanded]);

  if (tasks.length === 0) return null;

  return (
    <div className="fixed bottom-16 right-4 sm:bottom-4 z-40 max-w-[calc(100vw-2rem)]">
      <AnimatePresence mode="sync">
        {expanded ? (
          <motion.div
            ref={panelRef}
            key="expanded"
            role="region"
            aria-label="Background tasks"
            tabIndex={-1}
            initial={{ opacity: 0, y: 16, scale: 0.95 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 16, scale: 0.95 }}
            transition={{ duration: 0.2, ease: [0.22, 1.2, 0.36, 1] }}
            className="w-80 max-w-[calc(100vw-2rem)] rounded-xl border border-edge bg-surface-secondary shadow-lg shadow-black/20 overflow-hidden outline-none"
          >
            <div className="flex items-center justify-between border-b border-edge/50 px-4 py-2.5">
              <span className="text-xs font-medium text-content-secondary">Background Tasks</span>
              <button
                onClick={() => { setExpanded(false); triggerRef.current?.focus(); }}
                aria-label="Collapse background tasks"
                className="text-content-tertiary hover:text-content-primary rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
            <div className="max-h-64 overflow-y-auto p-3 space-y-3" aria-live="polite">
              {tasks.map((task) => (
                <TaskItem key={task.id} task={task} onDismiss={onDismiss} />
              ))}
            </div>
          </motion.div>
        ) : (
          <motion.button
            ref={triggerRef}
            key="collapsed"
            initial={{ scale: 0 }}
            animate={{ scale: 1 }}
            exit={{ scale: 0 }}
            transition={{ type: 'spring', bounce: 0.15, duration: 0.4 }}
            onClick={() => setExpanded(true)}
            aria-label={hasActive ? `${activeTasks.length} background tasks in progress` : 'Background tasks'}
            aria-expanded={expanded}
            className={`relative flex h-9 w-9 items-center justify-center rounded-full border shadow-md transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50 ${
              hasActive
                ? 'border-accent/30 bg-accent/10 text-accent shadow-accent/10'
                : 'border-edge bg-surface-secondary text-content-tertiary'
            }`}
          >
            <Activity className="h-4 w-4" />
            {hasActive && (
              <span className="absolute -right-0.5 -top-0.5 flex h-4 w-4 items-center justify-center rounded-full bg-accent text-2xs font-bold text-white">
                {activeTasks.length > 9 ? '9+' : activeTasks.length}
              </span>
            )}
          </motion.button>
        )}
      </AnimatePresence>
    </div>
  );
}

function TaskItem({ task, onDismiss }: { task: BackgroundTask; onDismiss?: (id: string) => void }) {
  const statusIcon = {
    running: <Activity className="h-3.5 w-3.5 text-accent animate-pulse" />,
    stalled: <AlertCircle className="h-3.5 w-3.5 text-warning" />,
    failed: <AlertCircle className="h-3.5 w-3.5 text-danger" />,
    completed: <CheckCircle2 className="h-3.5 w-3.5 text-success" />,
  }[task.status];

  const progress = task.progress
    ? Math.round((task.progress.current / task.progress.total) * 100)
    : null;

  return (
    <motion.div
      layout
      initial={{ opacity: 0 }}
      animate={{ opacity: task.status === 'completed' ? 0.5 : 1 }}
      className="space-y-1.5"
    >
      <div className="flex items-center gap-2">
        {statusIcon}
        <span className="flex-1 text-xs text-content-primary truncate">{task.label}</span>
        {task.status === 'completed' && onDismiss && (
          <button
            onClick={() => onDismiss(task.id)}
            aria-label={`Dismiss ${task.label}`}
            className="text-content-tertiary hover:text-content-primary rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50"
          >
            <X className="h-3 w-3" />
          </button>
        )}
      </div>
      {progress !== null && task.status === 'running' && (
        <div className="h-1 w-full rounded-full bg-edge/30 overflow-hidden">
          <motion.div
            className="h-full rounded-full bg-gradient-to-r from-accent to-accent-hover"
            initial={{ width: 0 }}
            animate={{ width: `${progress}%` }}
            transition={{ duration: 0.5, ease: 'linear' }}
          />
        </div>
      )}
      {task.progress && task.status === 'running' && (
        <p className="text-2xs text-content-tertiary">
          {task.progress.current} of {task.progress.total}
        </p>
      )}
      {task.status === 'stalled' && (
        <p className="text-2xs text-warning">Taking longer than expected</p>
      )}
    </motion.div>
  );
}
```

#### 7.2 Create Background Task Context
**File**: `apps/web/src/contexts/background-tasks-context.tsx` (new file)

```tsx
'use client';

import { createContext, useCallback, useContext, useState } from 'react';
import type { BackgroundTask } from '@/components/dashboard/background-task-tray';

interface BackgroundTasksContextValue {
  tasks: BackgroundTask[];
  addTask: (task: BackgroundTask) => void;
  updateTask: (id: string, updates: Partial<BackgroundTask>) => void;
  removeTask: (id: string) => void;
}

const BackgroundTasksContext = createContext<BackgroundTasksContextValue | null>(null);

export function BackgroundTasksProvider({ children }: { children: React.ReactNode }) {
  const [tasks, setTasks] = useState<BackgroundTask[]>([]);

  const addTask = useCallback((task: BackgroundTask) => {
    setTasks((prev) => [...prev.filter((t) => t.id !== task.id), task]);
  }, []);

  const updateTask = useCallback((id: string, updates: Partial<BackgroundTask>) => {
    setTasks((prev) => prev.map((t) => (t.id === id ? { ...t, ...updates } : t)));

    // Auto-dismiss completed tasks after 8 seconds
    if (updates.status === 'completed') {
      setTimeout(() => {
        setTasks((prev) => prev.filter((t) => t.id !== id));
      }, 8_000);
    }
  }, []);

  const removeTask = useCallback((id: string) => {
    setTasks((prev) => prev.filter((t) => t.id !== id));
  }, []);

  return (
    <BackgroundTasksContext.Provider value={{ tasks, addTask, updateTask, removeTask }}>
      {children}
    </BackgroundTasksContext.Provider>
  );
}

export function useBackgroundTasks() {
  const ctx = useContext(BackgroundTasksContext);
  if (!ctx) throw new Error('useBackgroundTasks must be used within BackgroundTasksProvider');
  return ctx;
}
```

#### 7.3 Wire Into Dashboard Layout
**File**: `apps/web/src/app/(dashboard)/layout.tsx`
**Changes**: Add `BackgroundTasksProvider` and render `BackgroundTaskTray`

```tsx
import { BackgroundTasksProvider, useBackgroundTasks } from '@/contexts/background-tasks-context';
import { BackgroundTaskTray } from '@/components/dashboard/background-task-tray';

// Wrap existing providers:
<BackgroundTasksProvider>
  {/* existing layout content */}
  <BackgroundTaskTraySlot />
</BackgroundTasksProvider>

// Internal component to access context:
function BackgroundTaskTraySlot() {
  const { tasks, removeTask } = useBackgroundTasks();
  return <BackgroundTaskTray tasks={tasks} onDismiss={removeTask} />;
}
```

#### 7.4 Wire Integration: GitHub Sync ("Check Now")
**File**: `apps/web/src/components/integrations/connected-card.tsx`
**Changes**: When user clicks "Check Now", add a task to the background task context

```tsx
import { useBackgroundTasks } from '@/contexts/background-tasks-context';

// Inside ConnectedCard:
const { addTask, updateTask } = useBackgroundTasks();

async function handleCheckNow() {
  const taskId = `sync-${provider.id}`;
  addTask({ id: taskId, label: `Syncing ${provider.name}`, status: 'running' });

  try {
    await apiClient.refreshIntegration(provider.id);
    updateTask(taskId, { status: 'completed' });
  } catch {
    updateTask(taskId, { status: 'failed' });
  }
}
```

#### 7.5 Wire Integration: Digest Processing
**File**: `apps/web/src/components/pr-health/pr-health-page.tsx` (or equivalent)
**Changes**: When digest status is `processing`, register a background task

```tsx
import { useBackgroundTasks } from '@/contexts/background-tasks-context';

// Inside the component that fetches digest status:
const { addTask, updateTask, removeTask } = useBackgroundTasks();

useEffect(() => {
  if (digestStatus?.processingStatus === 'processing') {
    addTask({ id: 'digest-processing', label: 'Preparing PR Health digest', status: 'running' });
  } else if (digestStatus?.processingStatus === 'idle') {
    updateTask('digest-processing', { status: 'completed' });
  }
}, [digestStatus?.processingStatus]);
```

This ensures the tray has at least 2 concrete data sources on day one.

### Tests (write alongside implementation -- TDD):

#### Unit Tests:
- BackgroundTaskTray renders collapsed pill with task count
- BackgroundTaskTray expands on click, shows task list
- TaskItem shows progress bar for running tasks
- TaskItem shows stall warning for stalled tasks
- BackgroundTasksProvider add/update/remove work correctly

### Success Criteria:

#### Automated Verification:
- [ ] TypeScript compiles without errors
- [ ] Component tests pass
- [ ] No layout shift on other dashboard elements

#### Manual Verification:
- [ ] Task tray appears in bottom-right when tasks are active
- [ ] Clicking pill expands to show task details
- [ ] Progress bars animate smoothly
- [ ] Completed tasks fade and can be dismissed
- [ ] Tray disappears when no tasks remain

---

## Testing Strategy

Tests are integrated into each phase above (TDD approach). Summary of test coverage:

| Phase | Test Focus | Type |
|-------|-----------|------|
| 1 | Health endpoint parallelization, digest timeout, invitation pagination | Unit + Integration |
| 2 | Worker batched registration, freeze windows limit | Unit |
| 3 | GitHub batch timeout, recovery wall-clock, org-scoped limits | Unit |
| 4 | Worker heartbeat writes, health endpoint reads heartbeat | Unit + Integration |
| 5 | SWR caching, error states, banner worker awareness | Component |
| 6 | DigestDelayedCard states, ConnectedCard stall detection | Component |
| 7 | BackgroundTaskTray expand/collapse, task lifecycle | Component |

## Performance Considerations

- **Health endpoint**: Goes from ~300ms (sequential) to ~100ms (parallel). Every dashboard load benefits.
- **Worker startup**: With cursor pagination (500/batch), startup for 10K rules takes ~20 round-trips instead of 1 massive query. Memory stays bounded.
- **Digest processing**: Per-org timeout prevents one slow org from blocking all others. MAX_ITERATIONS prevents infinite loops.
- **GitHub enrichment**: AbortController prevents hung connections from blocking the worker queue.
- **Frontend SWR**: Eliminates skeleton flash on dashboard revisits. Perceived load time drops to 0ms for cached data.

## Quality Rules Compliance (REQUIRED)

| Rule | Relevant? | How Satisfied |
|------|-----------|---------------|
| QR-001: No sequential loop updates | No | No sequential updates introduced; existing patterns unchanged |
| QR-002: All queries must have limits | **Yes** | All 9 identified queries receive `.limit()` caps (100-5000 depending on scope) |
| QR-003: No raw parseInt | Yes | Heartbeat `parseInt` guarded with explicit `Number.isNaN(parsed)` check; falls back to `null` on corruption |
| QR-004: JSONB typed access | No | No new JSONB access introduced |
| QR-005: Rate limiting fail closed | No | No rate limiting changes |
| QR-006: Dedup TTL | No | No dedup changes |
| QR-007: Token format validation | No | No token changes |
| QR-008: Public endpoint rate limiting | No | No public endpoints changed |
| QR-009: Fire-and-forget logging | Yes | `writeHeartbeat()` is fire-and-forget with error-level `.catch`; `recordDigestTimeout` has error-level catch |
| QR-010: Loops must have timeouts | **Yes** | Digest loop gets MAX_ITERATIONS cap; recovery loop gets wall-clock timeout; GitHub batches get AbortController |
| QR-011: DB commit before side-effects | No | No new commit+side-effect patterns |
| QR-012: No hardcoded string enums | Yes | Uses `RULE_MODES.DISABLED`, notification category constants |
| QR-013: Centralized config | Yes | Timeout constants defined as named constants at module top, not raw `process.env` |
| QR-014: Distinct states | No | No new status fields |
| QR-015: Bulk-load before loop | No | No new N+1 patterns |

## Migration Notes

- No database migrations required. All changes are code-only.
- New `worker` field in health response is additive (backward-compatible). Frontend gracefully defaults to `alive: true` if field is missing.
- BackgroundTaskTray context is additive — no existing functionality changes.

## References

- Original ticket: GitHub issue #402
- Quality rules: `docs/context/quality-rules.md`
- Related plan: `docs/projects/unbounded-queries-perf-387/implementation-plan.md`
- Heartbeat pattern: `apps/api/src/modules/notifications/processor-heartbeat.service.ts`
- Notification pattern: `apps/api/src/worker-main.ts:481-495` (direct insert)
- SWR inspiration: Linear engineering blog (render partial data, never block on full sync)
- Progress pattern: `apps/web/src/components/onboarding/org-scan-reveal.tsx`
- Polling pattern: `apps/web/src/hooks/use-poll.ts`
