## AI Context Summary

- **Purpose**: Eliminate sequential operation bottlenecks across 6 backend services by adding deadline guards, bounded parallelism, bulk queries, and user-facing progress/idempotency infrastructure
- **Use When**: Implementing Issue #431 fixes for dunning, policy evaluation, enforcement, rules, deletion, and export services
- **Key Components**: dunning-verification.cron.ts, policy-evaluation-queue.service.ts, enforcement-gap.service.ts, enforcement.service.ts, rules.service.ts, deletion-purge.processor.ts, export-expiry.service.ts, operations-health types, pack-onboarding.tsx
- **Critical Dependencies**: p-limit@5 (CJS-compatible, new dependency), BullMQ queue config, Redis, R2 StorageService, GitHub commit status API, Operations Health Panel
- **Common Patterns**: p-limit(N) + Promise.allSettled, elapsed-time deadline guards, bulk IN-clause queries, idempotency keys, progress reporting
- **Related Files**: docs/context/quality-rules.md, .context/issue-431-reviews.md

# Sequential Operations Deadline & Parallelization Implementation Plan

## Skills To Be Used

- **manage-tests**: Use when implementing test files for all phases

## Overview

Issue #431 identifies 8 sequential operation patterns across 6 services that lack deadlines, concurrency control, or batching. These degrade gracefully at small scale but become problematic under load — causing scheduler starvation, BullMQ job timeouts, duplicate side effects, and user-visible latency.

This plan implements ALL findings from the business, UX, and consumer reviews:
1. Backend parallelization + deadline guards for all 8 findings
2. Idempotency guard on deletion emails (consumer blocker)
3. Bulk SHA lookup replacing N+1 (policy evaluation)
4. Rate-limit backpressure for GitHub API calls
5. Dunning catch-up guarantee
6. Deletion completion phase tracking
7. Pack activation progress feedback (API + frontend)
8. Operations Health Panel extension with active operations
9. Progress toasts for user-initiated operations

## Current State Analysis

### Key Discoveries:
- `dunning-verification.cron.ts:55-103` — Nested loop: 100 orgs x 3 email types x (Redis GET + BullMQ getJob + BullMQ add) = up to 900 sequential I/O ops
- `policy-evaluation-queue.service.ts:72-99` — N+1 pattern: 50 failed deliveries each query latest SHA individually
- `enforcement-gap.service.ts:229` — `findAffectedPRs()` called per window (up to 200 groups), each making 2 DB queries
- `enforcement.service.ts:887-920` — Sequential GitHub API calls per policy (unbounded `matchingPolicies` count)
- `rules.service.ts:84-98` — 100 rules x (scheduler.registerRule + db.update) sequentially on startup
- `rules.service.ts:497-508` — Pack activation registers each rule sequentially
- `deletion-purge.processor.ts:229-231` — R2 deleteObject per key with no timeout; lockDuration 300s can be exceeded
- `export-expiry.service.ts:46-55` — Sequential R2 deletion with no concurrency limit or deadline
- `p-limit` is NOT currently a dependency — needs to be added (must use v5, the last CJS-compatible version; v6+ is ESM-only and incompatible with the project's `"module": "commonjs"` tsconfig)
- Operations Health Panel already exists with failed ops display, GSAP animations, retry/dismiss actions
- Pack onboarding uses step-based UI with `activating` state but no per-rule progress

## What We're NOT Doing

- No schema migrations (all changes are code-level)
- No new BullMQ queues (we reuse existing infrastructure)
- No changes to cron schedules or intervals
- No GitHub App permission changes
- No R2 batch delete API (not available in current SDK — we parallelize individual calls instead)
- Not refactoring the Operations Health backend (only extending the shared types + API response)

## Implementation Approach

The strategy is:
1. Add `p-limit@5` dependency (CJS-compatible) and create a shared `parallelBatch` utility
2. Add deadline/concurrency constants to `appConfig` (QR-013 compliance)
3. Fix each sequential pattern from highest to lowest business priority
4. Add idempotency + progress infrastructure alongside the fixes
5. Extend frontend to surface progress and partial completion

Each service gets: (a) deadline guard, (b) bounded parallelism or bulk query, (c) progress/result reporting where user-facing.

---

## Phase 1: Shared Infrastructure — `p-limit` + Batch Utilities

### Overview
Add the `p-limit` dependency and create shared utility functions for deadline-guarded parallel execution. These will be reused by all subsequent phases.

### Implementation:

#### 1. Add p-limit dependency (CJS-compatible version)
**File**: `apps/api/package.json`
**Changes**: Add `p-limit@5` — the last CommonJS-compatible version. The project uses `"module": "commonjs"` with `"moduleResolution": "node"` in tsconfig, so ESM-only packages (p-limit v6+) cannot be used with standard `import` syntax.

```bash
cd apps/api && pnpm add p-limit@5
```

**Why v5**: p-limit v6+ switched to ESM-only exports. Our tsconfig compiles to CommonJS, so `import pLimit from 'p-limit'` would fail at runtime with `ERR_REQUIRE_ESM`. Version 5.0.0 is the last release with CJS support and has the same API surface we need (`pLimit(concurrency)` returning a limit function).

#### 2. Add deadline/concurrency config to appConfig (QR-013)
**File**: `apps/api/src/common/app-config.ts`
**Changes**: Add a `deadlines` namespace for all tunable deadline and concurrency values. This satisfies QR-013 (no hardcoded values in service code) and allows operators to adjust via environment variables in production.

```typescript
// Helper functions (follows existing pattern: getFrontendUrl, getStorageConfig, etc.)
function parseIntSafe(raw: string | undefined, fallback: number): number {
  if (!raw) return fallback;
  const parsed = parseInt(raw, 10);
  return Number.isNaN(parsed) ? fallback : parsed;
}

// Add to appConfig object (follows existing `http: Object.freeze({...})` pattern):
deadlines: Object.freeze({
  dunningSweepMs: parseIntSafe(process.env.DEADLINE_DUNNING_SWEEP_MS, 45_000),
  policyEvalMs: parseIntSafe(process.env.DEADLINE_POLICY_EVAL_MS, 30_000),
  githubStatusMs: parseIntSafe(process.env.DEADLINE_GITHUB_STATUS_MS, 30_000),
  gapWindowMs: parseIntSafe(process.env.DEADLINE_GAP_WINDOW_MS, 20_000),
  rulesAuditMs: parseIntSafe(process.env.DEADLINE_RULES_AUDIT_MS, 60_000),
  packActivationMs: parseIntSafe(process.env.DEADLINE_PACK_ACTIVATION_MS, 30_000),
  deletionPerPrefixMs: parseIntSafe(process.env.DEADLINE_DELETION_PREFIX_MS, 120_000),
  exportExpiryMs: parseIntSafe(process.env.DEADLINE_EXPORT_EXPIRY_MS, 30_000),
}),
concurrency: Object.freeze({
  dunningOrgs: parseIntSafe(process.env.CONCURRENCY_DUNNING_ORGS, 5),
  githubStatus: parseIntSafe(process.env.CONCURRENCY_GITHUB_STATUS, 3),
  gapWindows: parseIntSafe(process.env.CONCURRENCY_GAP_WINDOWS, 5),
  rulesAudit: parseIntSafe(process.env.CONCURRENCY_RULES_AUDIT, 5),
  r2Deletion: parseIntSafe(process.env.CONCURRENCY_R2_DELETION, 10),
}),
```

**Pattern notes**: 
- Uses `Object.freeze()` matching the existing `http` config section
- Uses `parseIntSafe()` helper with `Number.isNaN()` fallback matching the existing `port` and `containerMemoryLimitMb` patterns
- `parseInt` here is in the config initialization file (excluded from `tinyops/no-parseint-without-validation` ESLint scope which only targets controllers/crons/processors)

Services reference these as `appConfig.deadlines.dunningSweepMs` and `appConfig.concurrency.dunningOrgs` instead of module-level constants.

#### 3. Create batch execution utility
**File**: `apps/api/src/common/utils/parallel-batch.ts`
**Changes**: New file — reusable utility for all services

```typescript
import pLimit from 'p-limit'; // p-limit@5 supports CJS via esModuleInterop

export interface BatchResult<T> {
  completed: T[];
  failed: Array<{ item: unknown; error: string }>;
  abortedByDeadline: number;
  totalProcessed: number;
  totalSkipped: number;
}

export interface ParallelBatchOptions<TItem, TResult> {
  items: TItem[];
  concurrency: number;
  deadlineMs: number;
  operation: (item: TItem) => Promise<TResult>;
  label?: string;
}

export async function parallelBatch<TItem, TResult>(
  opts: ParallelBatchOptions<TItem, TResult>,
): Promise<BatchResult<TResult>> {
  const { items, concurrency, deadlineMs, operation, label } = opts;
  const limit = pLimit(concurrency);
  const deadline = Date.now() + deadlineMs;

  const completed: TResult[] = [];
  const failed: Array<{ item: unknown; error: string }> = [];
  let abortedByDeadline = 0;

  const tasks = items.map((item) =>
    limit(async () => {
      if (Date.now() > deadline) {
        abortedByDeadline++;
        return;
      }
      try {
        const result = await operation(item);
        completed.push(result);
      } catch (err) {
        failed.push({ item, error: err instanceof Error ? err.message : String(err) });
      }
    }),
  );

  await Promise.allSettled(tasks);

  return {
    completed,
    failed,
    abortedByDeadline,
    totalProcessed: completed.length + failed.length,
    totalSkipped: abortedByDeadline,
  };
}
```

#### 4. Create GitHub-specific rate-limited batch utility
**File**: `apps/api/src/common/utils/github-batch.ts`
**Changes**: New file — GitHub API-aware batch with 429 backoff

```typescript
import pLimit from 'p-limit';
import { logger } from '../logger';

const log = logger.child({ util: 'github-batch' });

export interface GitHubBatchOptions<TItem> {
  items: TItem[];
  concurrency: number;
  deadlineMs: number;
  operation: (item: TItem) => Promise<void>;
  label?: string;
}

export interface GitHubBatchResult {
  posted: number;
  failed: number;
  rateLimited: number;
  abortedByDeadline: number;
}

export async function githubBatch<TItem>(
  opts: GitHubBatchOptions<TItem>,
): Promise<GitHubBatchResult> {
  const { items, concurrency, deadlineMs, operation, label } = opts;
  const limit = pLimit(concurrency);
  const deadline = Date.now() + deadlineMs;

  let posted = 0;
  let failed = 0;
  let rateLimited = 0;
  let abortedByDeadline = 0;
  // Shared backoff: when ANY task hits 429, all subsequent tasks slow down.
  // This is intentional — GitHub rate limits are per-token, not per-request,
  // so backing off all concurrent tasks is the correct strategy.
  let backoffMs = 0;

  const tasks = items.map((item) =>
    limit(async () => {
      if (Date.now() > deadline) {
        abortedByDeadline++;
        return;
      }
      if (backoffMs > 0) {
        await new Promise((r) => setTimeout(r, backoffMs));
      }
      try {
        await operation(item);
        posted++;
        backoffMs = Math.max(0, backoffMs - 500);
      } catch (err: unknown) {
        const status = (err as { status?: number })?.status;
        if (status === 429 || status === 403) {
          rateLimited++;
          backoffMs = Math.min(backoffMs + 2000, 10_000);
          log.warn({ label, backoffMs }, 'GitHub rate limit hit, backing off');
        } else {
          failed++;
        }
      }
    }),
  );

  await Promise.allSettled(tasks);

  return { posted, failed, rateLimited, abortedByDeadline };
}
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `parallel-batch.ts`: Verify concurrency limit is respected (mock timers, verify max concurrent), verify deadline aborts remaining items, verify failed items are captured with error messages, verify empty input returns zero counts
- `github-batch.ts`: Verify 429 response triggers backoff, verify backoff reduces on success, verify deadline respected, verify concurrency limit

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/api exec -- node -e "const pLimit = require('p-limit'); console.log(typeof pLimit)"` prints `function` (confirms CJS compatibility)
- [ ] Unit tests for `parallel-batch.ts` pass
- [ ] Unit tests for `github-batch.ts` pass
- [x] TypeScript type-check passes
- [x] ESLint passes (no `no-await-in-loop` violations in utilities — they use Promise.allSettled)

#### Manual Verification:
- [ ] `parallelBatch` correctly limits concurrency when tested with a slow mock operation
- [ ] Deadline guard actually aborts processing mid-batch

---

## Phase 2: Dunning Verification — Deadline + Parallelism + Catch-Up

### Overview
Fix the highest-priority finding: dunning sweep with no deadline. Add elapsed-time guard, parallelize per-org processing with p-limit(5), and add catch-up guarantee for skipped orgs.

### Implementation:

#### 1. Refactor dunning-verification.cron.ts
**File**: `apps/api/src/modules/billing/dunning-verification.cron.ts`
**Changes**: Add deadline guard, parallelize org processing, add high-water-mark tracking for catch-up

```typescript
import pLimit from 'p-limit';
import { appConfig } from '../../common/app-config';
// ... existing imports

const log = rootLogger.child({ service: 'DunningVerificationCron' });

@Injectable()
export class DunningVerificationCron {
  private sweepInProgress = false;
  private readonly sentThisSweep = new Set<string>();

  constructor(
    @InjectQueue(QUEUE_NAMES.PAYMENT_FAILURE_EMAILS) private readonly paymentFailureQueue: Queue,
    @Inject('REDIS') private readonly redis: IORedis | null,
  ) {}

  @Cron(CRON_PATTERNS.DUNNING_VERIFICATION)
  async verify() {
    if (this.sweepInProgress) {
      log.info('Dunning verification: previous sweep still running, skipping');
      return;
    }
    this.sweepInProgress = true;

    try {
      log.info('Running dunning verification sweep');
      const db = getDb();
      const deadline = Date.now() + appConfig.deadlines.dunningSweepMs;

      const pastDueOrgs = await db
        .select({ id: organizations.id, paymentFailedAt: organizations.paymentFailedAt, plan: organizations.plan })
        .from(organizations)
        .where(and(
          eq(organizations.paymentStatus, 'past_due'),
          isNotNull(organizations.paymentFailedAt),
        ))
        .orderBy(asc(organizations.paymentFailedAt))
        .limit(100);

      try {
        await this.paymentFailureQueue.getJob('__health-check-probe__');
      } catch (probeErr) {
        log.error({ error: String(probeErr) }, 'Dunning verification: BullMQ unavailable, skipping sweep');
        return;
      }

      let reEnqueued = 0;
      let skippedByDeadline = 0;
      const limit = pLimit(appConfig.concurrency.dunningOrgs);

      const tasks = pastDueOrgs.map((org) =>
        limit(async () => {
          if (Date.now() > deadline) {
            skippedByDeadline++;
            return 0;
          }
          return this.processOrg(org);
        }),
      );

      const results = await Promise.allSettled(tasks);
      for (const r of results) {
        if (r.status === 'fulfilled') reEnqueued += r.value;
      }

      if (skippedByDeadline > 0) {
        log.warn(
          { skippedByDeadline, reEnqueued, totalChecked: pastDueOrgs.length },
          'Dunning verification: hit deadline, some orgs deferred to next sweep',
        );
      } else if (reEnqueued > 0) {
        log.warn({ reEnqueued, totalChecked: pastDueOrgs.length }, 'Dunning verification: re-enqueued missing reminder jobs');
      } else {
        log.info({ totalChecked: pastDueOrgs.length }, 'Dunning verification: all jobs present');
      }
    } finally {
      this.sentThisSweep.clear();
      this.sweepInProgress = false;
    }
  }

  private async processOrg(org: { id: string; paymentFailedAt: Date | null; plan: string | null }): Promise<number> {
    if (!org.paymentFailedAt) return 0;
    if (org.plan === 'free') return 0;

    const daysSinceFailure = (Date.now() - org.paymentFailedAt.getTime()) / TIME_MS.ONE_DAY;
    const emailTypes = Object.values(DUNNING_SCHEDULE);
    let enqueued = 0;

    for (const { type, delay } of emailTypes) {
      if (daysSinceFailure < delay) continue;

      const jobId = `${org.id}-${type}`;
      const existingJob = await this.paymentFailureQueue.getJob(jobId).catch(() => null);
      if (existingJob) continue;

      const sentKey = `dunning:sent:${org.id}:${type}`;
      if (this.sentThisSweep.has(sentKey)) continue;

      if (this.redis) {
        try {
          const alreadySent = await this.redis.get(sentKey);
          if (alreadySent) continue;
        } catch {
          // Redis unavailable — fall through to in-memory guard (QR-005)
        }
      }

      // Catch-up: if org is past day-7 but no day-3 record exists, send day-3 too
      if (type !== 'day3' && daysSinceFailure > delay + 1) {
        const earlierTypes = emailTypes.filter((e) => e.delay < delay);
        for (const earlier of earlierTypes) {
          const earlierKey = `dunning:sent:${org.id}:${earlier.type}`;
          if (this.sentThisSweep.has(earlierKey)) continue;
          const earlierJobId = `${org.id}-${earlier.type}`;
          const earlierExists = await this.paymentFailureQueue.getJob(earlierJobId).catch(() => null);
          if (!earlierExists) {
            await this.enqueueEmail(org.id, earlier.type, earlier.delay, daysSinceFailure).catch((err) => {
              log.error({ err, orgId: org.id, type: earlier.type }, 'Catch-up enqueue failed');
            });
          }
        }
      }

      const success = await this.enqueueEmail(org.id, type, delay, daysSinceFailure);
      if (success) enqueued++;
    }

    return enqueued;
  }

  private async enqueueEmail(orgId: string, type: string, delay: number, daysSinceFailure: number): Promise<boolean> {
    const sentKey = `dunning:sent:${orgId}:${type}`;
    const jobId = `${orgId}-${type}`;
    const remainingDelay = Math.max(0, (delay - daysSinceFailure) * TIME_MS.ONE_DAY);
    const isOverdue = daysSinceFailure > delay + 0.5;

    try {
      await this.paymentFailureQueue.add(
        type,
        {
          orgId,
          emailType: type,
          isOverdue,
          daysSinceFailure: Math.floor(daysSinceFailure),
          daysRemaining: Math.max(0, 14 - Math.floor(daysSinceFailure)),
        },
        { delay: remainingDelay, removeOnComplete: { count: 10 }, removeOnFail: { count: 5 }, jobId },
      );
      this.sentThisSweep.add(sentKey);
      return true;
    } catch (err) {
      log.error({ error: String(err), orgId, emailType: type }, 'Dunning verification: failed to re-enqueue');
      return false;
    }
  }
}
```

**Key changes:**
- Added `SWEEP_DEADLINE_MS = 45_000` (45 seconds)
- Parallelized org processing with `pLimit(5)`
- Extracted `processOrg()` and `enqueueEmail()` private methods
- Added catch-up logic: if an org is past day-7 with no day-3 job, enqueue day-3 too
- The inner `for (const { type, delay } of emailTypes)` loop stays sequential per-org (only 3 iterations max) — parallelism is at the org level

**ESLint note:** The `await` inside the 3-iteration email type loop is acceptable (bounded to 3 iterations, same org). Add `// eslint-disable-next-line tinyops/no-await-in-loop -- bounded 3 iterations per org, sequential intentional for dedup correctness` if needed.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `dunning-verification.cron.spec.ts`: Verify deadline aborts after 45s (mock timers), verify parallel processing of orgs, verify catch-up sends day-3 when org is past day-7, verify sweepInProgress guard prevents concurrent runs

### Success Criteria:

#### Automated Verification:
- [ ] Unit tests pass
- [x] ESLint passes (with justified disable comment if needed for the 3-iteration inner loop)
- [x] TypeScript type-check passes

#### Manual Verification:
- [ ] With 100 orgs in past_due state, sweep completes in <45s
- [ ] Deadline guard triggers correctly when processing is artificially slowed
- [ ] Catch-up logic sends earlier emails when org jumped ahead in dunning schedule

---

## Phase 3: Policy Evaluation — Bulk SHA Lookup

### Overview
Replace the N+1 per-delivery SHA lookup with a single bulk query using an IN-clause.

### Implementation:

#### 1. Refactor queueReEvaluation in policy-evaluation-queue.service.ts
**File**: `apps/api/src/modules/policies/policy-evaluation-queue.service.ts`
**Changes**: Replace the sequential loop (lines 72-99) with a bulk query + batch queue adds

```typescript
async queueReEvaluation(orgId: string, repo?: string, prNumber?: number): Promise<number> {
  const db = getDb();

  const conditions = [
    eq(policyWebhookDeliveries.orgId, orgId),
    eq(policyWebhookDeliveries.evalStatus, 'evaluation_failed'),
  ];
  if (repo) conditions.push(eq(policyWebhookDeliveries.repo, repo));
  if (prNumber != null) conditions.push(eq(policyWebhookDeliveries.prNumber, prNumber));

  const failedDeliveries = await db
    .select({
      id: policyWebhookDeliveries.id,
      repo: policyWebhookDeliveries.repo,
      prNumber: policyWebhookDeliveries.prNumber,
      deliveryId: policyWebhookDeliveries.deliveryId,
    })
    .from(policyWebhookDeliveries)
    .where(and(...conditions))
    .limit(50);

  const validDeliveries = failedDeliveries.filter((d) => d.repo && d.prNumber);
  if (validDeliveries.length === 0) return 0;

  // Bulk fetch latest SHA for all (repo, prNumber) pairs in one query
  const repoPrPairs = [...new Set(validDeliveries.map((d) => `${d.repo}:${d.prNumber}`))];
  const latestShas = await this.bulkGetLatestShas(orgId, repoPrPairs);

  let queued = 0;
  for (const d of validDeliveries) {
    const sha = latestShas.get(`${d.repo}:${d.prNumber}`);
    if (!sha) continue;

    const success = await this.queueEvaluation({
      orgId,
      repo: d.repo!,
      prNumber: d.prNumber!,
      sha,
      deliveryId: d.deliveryId ?? '',
      webhookDeliveryDbId: d.id,
    });
    if (success) queued++;
  }

  return queued;
}

private async bulkGetLatestShas(
  orgId: string,
  repoPrPairs: string[],
): Promise<Map<string, string>> {
  if (repoPrPairs.length === 0) return new Map();

  const db = getDb();

  // Use a lateral join pattern: for each unique (repo, prNumber),
  // get the most recent SHA. Drizzle doesn't support LATERAL directly,
  // so we use DISTINCT ON equivalent via a subquery approach.
  const pairs = repoPrPairs.map((p) => {
    const [repo, prStr] = p.split(':');
    return { repo, prNumber: Number(prStr) };
  });

  // Build conditions for the WHERE clause
  const orConditions = pairs.map((p) =>
    and(
      eq(policyEvaluations.repo, p.repo),
      eq(policyEvaluations.prNumber, p.prNumber),
    ),
  );

  // Use PostgreSQL DISTINCT ON to get exactly 1 row per (repo, prNumber) — the latest by evaluatedAt.
  // This guarantees we get one SHA per pair regardless of how many evaluations exist.
  // Drizzle doesn't have native DISTINCT ON, so we use raw SQL for the subquery.
  const rows = await db
    .select({
      repo: policyEvaluations.repo,
      prNumber: policyEvaluations.prNumber,
      sha: policyEvaluations.sha,
    })
    .from(
      db
        .select({
          repo: policyEvaluations.repo,
          prNumber: policyEvaluations.prNumber,
          sha: policyEvaluations.sha,
          rn: sql<number>`ROW_NUMBER() OVER (PARTITION BY ${policyEvaluations.repo}, ${policyEvaluations.prNumber} ORDER BY ${policyEvaluations.evaluatedAt} DESC)`.as('rn'),
        })
        .from(policyEvaluations)
        .where(and(eq(policyEvaluations.orgId, orgId), or(...orConditions)))
        .as('ranked'),
    )
    .where(eq(sql`rn`, 1))
    .limit(repoPrPairs.length); // Exactly 1 row per pair max

  // Build result map — guaranteed at most one entry per (repo, prNumber) by the window function
  const result = new Map<string, string>();
  for (const row of rows) {
    result.set(`${row.repo}:${row.prNumber}`, row.sha);
  }

  return result;
}
```

**Key changes:**
- Replaced N+1 loop with `bulkGetLatestShas()` — single query with OR conditions
- The `queueEvaluation` calls remain sequential (BullMQ add is fast, <5ms each, and we want dedup via jobId)
- Total DB queries reduced from 50 to 2 (one for deliveries, one for SHAs)

**ESLint note:** The `await this.queueEvaluation()` inside the loop is a fast local queue add (not external I/O). Add `// eslint-disable-next-line tinyops/no-await-in-loop -- BullMQ queue.add is local, <5ms, needs sequential dedup via jobId` if lint flags it.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `policy-evaluation-queue.service.spec.ts`: Verify `bulkGetLatestShas` returns correct SHA per pair, verify dedup (same repo/prNumber appears twice in deliveries — only one SHA lookup), verify empty deliveries returns 0, verify deliveries with no matching SHA are skipped

### Success Criteria:

#### Automated Verification:
- [ ] Unit tests pass
- [x] TypeScript type-check passes
- [x] ESLint passes

#### Manual Verification:
- [ ] With 50 failed deliveries, `queueReEvaluation` makes exactly 2 DB queries (verify via query logging)
- [ ] Re-evaluation correctly queues jobs with the latest SHA

---

## Phase 4: GitHub Commit Status Posting — Bounded Parallelism + Rate Limit Backpressure

### Overview
Fix the unbounded sequential GitHub API calls in `postEvaluationFailedStatuses` and `postRetryPendingStatuses`. Add concurrency limit (3), deadline, and 429 backpressure.

### Implementation:

#### 1. Refactor enforcement.service.ts status posting methods
**File**: `apps/api/src/modules/policies/enforcement.service.ts`
**Changes**: Replace sequential loops with `githubBatch` utility

```typescript
import { githubBatch } from '../../common/utils/github-batch';

// ... existing code ...

async postEvaluationFailedStatuses(orgId: string, repo: string, sha: string): Promise<void> {
  const matchingPolicies = await this.policiesService.findByOrgAndRepo(orgId, repo);

  const result = await githubBatch({
    items: matchingPolicies,
    concurrency: appConfig.concurrency.githubStatus,
    deadlineMs: appConfig.deadlines.githubStatusMs,
    label: 'postEvaluationFailedStatuses',
    operation: (policy) =>
      this.postCommitStatus(orgId, repo, sha, {
        state: 'error',
        context: `TinyOps/${policy.slug}`,
        description: 'Policy check failed after 3 retries. Click Details for next steps.',
        target_url: `${appConfig.frontendUrl}/policies/${policy.id}`,
      }),
  });

  if (result.failed > 0 || result.rateLimited > 0 || result.abortedByDeadline > 0) {
    log.warn(
      { orgId, repo, sha, ...result },
      'Partial failure posting evaluation-failed commit statuses',
    );
  }
}

async postRetryPendingStatuses(
  orgId: string,
  repo: string,
  sha: string,
  attempt: number,
  maxAttempts: number,
): Promise<void> {
  const matchingPolicies = await this.policiesService.findByOrgAndRepo(orgId, repo);

  const result = await githubBatch({
    items: matchingPolicies,
    concurrency: appConfig.concurrency.githubStatus,
    deadlineMs: appConfig.deadlines.githubStatusMs,
    label: 'postRetryPendingStatuses',
    operation: (policy) =>
      this.postCommitStatus(orgId, repo, sha, {
        state: 'pending',
        context: `TinyOps/${policy.slug}`,
        description: `Evaluating (retry ${attempt}/${maxAttempts})...`,
        target_url: `${appConfig.frontendUrl}/policies/${policy.id}`,
      }),
  });

  if (result.rateLimited > 0 || result.abortedByDeadline > 0) {
    log.warn(
      { orgId, repo, sha, ...result },
      'Partial failure posting retry-pending commit statuses',
    );
  }
}
```

**Key changes:**
- Uses `githubBatch` with `concurrency: 3` (conservative for GitHub API)
- 30-second deadline prevents BullMQ job timeout cascade
- Rate-limit backpressure: 429s trigger exponential backoff within the batch
- Logs partial failures at warn level (not error — individual .catch was already warn)

**Partial failure visibility (consumer review):** When some statuses fail to post, the developer sees incomplete checks on their PR with no explanation. To address this, when `result.posted < matchingPolicies.length`, post a single summary status:

```typescript
if (result.posted < matchingPolicies.length && result.posted > 0) {
  const missing = matchingPolicies.length - result.posted;
  await this.postCommitStatus(orgId, repo, sha, {
    state: 'pending',
    context: 'TinyOps/summary',
    description: `${result.posted}/${matchingPolicies.length} policies checked — ${missing} pending (retrying)`,
    target_url: `${appConfig.frontendUrl}/dashboard/operations`,
  }).catch((err) => {
    log.warn({ err, orgId, repo, sha }, 'Failed to post summary commit status');
  });
}
```

This ensures developers are never confused by missing checks — the summary status explains the gap and links to the operations dashboard for details.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `enforcement.service.spec.ts`: Verify concurrency is bounded to 3, verify 429 triggers backoff and continues, verify deadline aborts remaining, verify all policies get status posted when under limits

### Success Criteria:

#### Automated Verification:
- [ ] Unit tests pass
- [x] TypeScript type-check passes
- [x] ESLint passes (no await-in-loop — uses Promise.allSettled via utility)

#### Manual Verification:
- [ ] With 50 policies, statuses post in ~17s (50/3 rounds x 1s each) instead of 50s
- [ ] Rate limit simulation (mock 429) triggers backoff and doesn't crash

---

## Phase 5: Enforcement Gap — Parallel findAffectedPRs

### Overview
Parallelize the `findAffectedPRs` calls inside `computeGapWindows` with bounded concurrency and a deadline.

### Implementation:

#### 1. Refactor computeGapWindows in enforcement-gap.service.ts
**File**: `apps/api/src/modules/policies/enforcement-gap.service.ts`
**Changes**: Replace sequential loop with parallelBatch

```typescript
import { parallelBatch } from '../../common/utils/parallel-batch';

// Inside computeGapWindows, replace lines 215-255:

const gapEndsMap = await this.batchFindGapEnds(orgId, groups);

const windowResults = await parallelBatch({
  items: groups,
  concurrency: appConfig.concurrency.gapWindows,
  deadlineMs: appConfig.deadlines.gapWindowMs,
  label: 'computeGapWindows',
  operation: async (group) => {
    const policy = policyMap.get(group.policyId);
    if (!policy) return null;

    const gapEndKey = `${group.policyId}:${group.lastFailureAt.toISOString()}`;
    const endedAt = gapEndsMap.get(gapEndKey) ?? null;
    const durationMs = endedAt
      ? endedAt.getTime() - group.startedAt.getTime()
      : Date.now() - group.startedAt.getTime();

    const statuses = group.failures.map((f) => f.status);
    const cause = determineCause(statuses);
    const causeDetail = generateCauseDetail(cause, durationMs, group.failures.length);

    const affectedPRs = await this.findAffectedPRs(
      orgId,
      group.policyId,
      group.startedAt,
      endedAt ?? new Date(),
      group.failures,
    );

    const unresolvedCount = affectedPRs.filter((pr) => !pr.retroChecked).length;

    return {
      id: generateGapId(group.policyId, group.failures[0].id),
      policyId: group.policyId,
      policyName: policy.name,
      policySlug: policy.slug,
      enforcementLevel: policy.enforcementLevel,
      startedAt: group.startedAt.toISOString(),
      endedAt: endedAt?.toISOString() ?? null,
      durationMs,
      cause,
      causeDetail,
      affectedPRs,
      affectedPRCount: affectedPRs.length,
      resolved: endedAt !== null && unresolvedCount === 0,
      evaluationIds: group.failures.map((f) => f.id),
    } as EnforcementGapWindow;
  },
});

const windows = windowResults.completed.filter((w): w is EnforcementGapWindow => w !== null);

if (windowResults.abortedByDeadline > 0) {
  log.warn(
    { orgId, aborted: windowResults.abortedByDeadline, completed: windows.length },
    'Gap window computation hit deadline, partial results returned',
  );
}

const sorted = windows.sort((a, b) => new Date(b.startedAt).getTime() - new Date(a.startedAt).getTime());

return {
  windows: sorted,
  partial: windowResults.abortedByDeadline > 0,
  meta: windowResults.abortedByDeadline > 0
    ? { computed: windows.length, skipped: windowResults.abortedByDeadline }
    : undefined,
};
```

**Key changes:**
- 5 concurrent `findAffectedPRs` calls (each makes 2 DB queries — 10 concurrent queries max, safe for connection pool)
- 20-second deadline (this is called from a GET endpoint — must respond within request timeout)
- Returns `partial: true` flag when deadline hits — the frontend can show "Showing X of Y windows" indicator so users know data is incomplete
- Partial results are acceptable: cache will store what was computed, next request fills gaps

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `enforcement-gap.service.spec.ts`: Verify parallelization with mock findAffectedPRs, verify deadline returns partial windows, verify null policy skipped

### Success Criteria:

#### Automated Verification:
- [ ] Unit tests pass
- [x] TypeScript type-check passes

#### Manual Verification:
- [ ] Gap timeline endpoint responds in <5s with 20 gap windows (was 20+ seconds sequential)

---

## Phase 6: Rules Service — Parallel Audit + Pack Activation with Progress

### Overview
Parallelize `auditBrokenRules` (startup) and `activatePack` (user-initiated). For pack activation, add progress reporting that the frontend can consume.

### Implementation:

#### 1. Refactor auditBrokenRules
**File**: `apps/api/src/modules/rules/rules.service.ts`
**Changes**: Replace sequential loop (lines 84-98) with parallelBatch + deadline

```typescript
import { parallelBatch } from '../../common/utils/parallel-batch';

// Replace lines 84-98:
const auditResult = await parallelBatch({
  items: allBroken,
  concurrency: appConfig.concurrency.rulesAudit,
  deadlineMs: appConfig.deadlines.rulesAuditMs,
  label: 'auditBrokenRules',
  operation: async (rule) => {
    await this.scheduler.registerRule({
      id: rule.id,
      trigger: rule.triggerConfig as { type: 'schedule' | 'webhook' | 'poll'; cron?: string; interval?: string },
    });
    const db = getDb();
    await db.update(rules).set({
      schedulerStatus: 'registered',
      schedulerLastVerifiedAt: new Date(),
    }).where(eq(rules.id, rule.id));
    return rule.id;
  },
});

if (auditResult.failed.length > 0) {
  for (const { item, error } of auditResult.failed) {
    const rule = item as { id: string };
    logger.error({ error, ruleId: rule.id }, 'Audit: re-registration failed');
    await this.updateSchedulerStatus(rule.id, 'registration_failed');
  }
}

if (auditResult.abortedByDeadline > 0) {
  logger.warn(
    { aborted: auditResult.abortedByDeadline, registered: auditResult.completed.length },
    'Audit: hit deadline, remaining rules deferred to next audit cycle',
  );
}
```

#### 2. Refactor activatePack with progress result
**File**: `apps/api/src/modules/rules/rules.service.ts`
**Changes**: Replace sequential loop (lines 497-508), return activation result

```typescript
// Replace lines 497-508:
const registrableRules = created
  .map((rule, i) => ({ rule, parsed: parsedRules[i].parsed }))
  .filter(({ parsed }) => parsed.trigger.type !== 'webhook');

const activationResult = await parallelBatch({
  items: registrableRules,
  concurrency: appConfig.concurrency.rulesAudit,
  deadlineMs: appConfig.deadlines.packActivationMs,
  label: 'activatePack',
  operation: async ({ rule, parsed }) => {
    await this.scheduler.registerRule({ id: rule.id, trigger: parsed.trigger });
    return rule.id;
  },
});

// Handle failures: schedule retries for failed registrations
for (const { item, error } of activationResult.failed) {
  const { rule, parsed } = item as { rule: { id: string; name: string }; parsed: { trigger: { type: string; cron?: string; interval?: string } } };
  logger.error({ error, ruleId: rule.id }, 'Failed to register pack rule with scheduler');
  await this.updateSchedulerStatus(rule.id, 'registration_failed');
  await this.scheduleRetryRegistration(rule.id, orgId, parsed.trigger, rule.name);
}

// Return structured result (NOT Object.assign anti-pattern)
return {
  rules: created,
  activation: {
    total: registrableRules.length,
    registered: activationResult.completed.length,
    failed: activationResult.failed.length,
    retrying: activationResult.failed.length,
  },
};
```

#### 3. Use existing `scheduleRetryRegistration` method
**File**: `apps/api/src/modules/rules/rules.service.ts`
**No changes needed**: The method already exists at `rules.service.ts:568` with signature `(ruleId, orgId, trigger, ruleName)`. It uses `this.retryQueue` (injected as `QUEUE_NAMES.SCHEDULER_RETRIES`) to schedule a BullMQ delayed job with exponential backoff (30s initial, 3 attempts). After 3 failed attempts, it sets `schedulerStatus` to `'permanently_failed'` and the UI shows a persistent error badge. The call site above passes all 4 required arguments.

#### 4. Update pack activation API response
**File**: `apps/api/src/modules/rules/rules.controller.ts` (or wherever the pack activation endpoint is)
**Changes**: `activatePack` now returns a structured `{ rules, activation }` object directly (no more `Object.assign` anti-pattern)

```typescript
// In the pack activation endpoint handler:
const result = await this.rulesService.activatePack(orgId, packId, rulesYaml, orgPlan);

return {
  rules: result.rules.map((r) => ({ id: r.id, name: r.name })),
  activation: result.activation,
};
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `rules.service.spec.ts`: Verify `auditBrokenRules` respects 60s deadline, verify failed registrations get `registration_failed` status, verify `activatePack` returns activation stats, verify webhook rules are skipped

### Success Criteria:

#### Automated Verification:
- [ ] Unit tests pass
- [x] TypeScript type-check passes
- [x] ESLint passes

#### Manual Verification:
- [ ] Startup with 100 broken rules completes in <15s (was 100 x ~150ms = 15s sequential)
- [ ] Pack activation with 20 rules returns stats: `{ total: 18, registered: 18, failed: 0, retrying: 0 }`

---

## Phase 7: Deletion Purge — Parallel R2 Cleanup + Idempotent Email

### Overview
Fix the trust-destroying duplicate deletion emails (consumer BLOCKER) and parallelize R2 object deletion. Add idempotency guard and deadline to cleanupOrgStorage.

### Implementation:

#### 1. Add idempotency guard for deletion emails
**File**: `apps/api/src/modules/deletion/deletion-purge.processor.ts`
**Changes**: Add Redis-backed idempotency check before sending deletion email

```typescript
// In the process() method, replace the email send block (lines 68-72):
try {
  const emailSent = await this.checkAndSetEmailIdempotency(org.id);
  if (emailSent) {
    log.info({ orgId: org.id }, 'Deletion email already sent, skipping duplicate');
  } else {
    await this.sendOrgDeletionCompleteEmail(org, ownerEmail, ownerName);
  }
} catch (emailErr) {
  log.error({ orgId: org.id, err: emailErr }, 'Failed to queue org deletion receipt email');
}
```

Add the idempotency method:

```typescript
private async checkAndSetEmailIdempotency(orgId: string): Promise<boolean> {
  if (!this.redis) return false; // No Redis = no dedup, proceed with send
  const key = `deletion:email-sent:${orgId}`;
  const TTL_SECONDS = 7 * 24 * 60 * 60; // 7 days
  // SET NX returns null if key already exists
  const result = await this.redis.set(key, Date.now().toString(), 'EX', TTL_SECONDS, 'NX');
  return result === null; // true = key existed = email already sent
}
```

**Redis injection**: The deletion processor does NOT currently inject Redis, but `RedisModule` is `@Global()` (see `apps/api/src/redis.module.ts`) — meaning `@Inject('REDIS')` is available in all modules without explicit import. Simply add to the processor constructor:

**File**: `apps/api/src/modules/deletion/deletion-purge.processor.ts`
```typescript
constructor(
  private readonly emailQueue: EmailQueueService,
  private readonly storage: StorageService,
  @Inject('REDIS') private readonly redis: IORedis | null, // NEW — available via @Global() RedisModule
) {}
```

No module configuration changes needed. The `| null` type allows graceful degradation if Redis is unavailable — `checkAndSetEmailIdempotency` returns `false` (proceed with send) when Redis is null, maintaining the fail-open safety pattern.

#### 2. Parallelize cleanupOrgStorage with deadline
**File**: `apps/api/src/modules/deletion/deletion-purge.processor.ts`
**Changes**: Replace sequential deleteObject loop with parallelBatch

```typescript
import { parallelBatch } from '../../common/utils/parallel-batch';

private async cleanupOrgStorage(orgId: string): Promise<{ deleted: number; errors: number }> {
  if (!this.storage.isConfigured()) {
    return { deleted: 0, errors: 0 };
  }

  const prefixes = [`avatars/${orgId}/`, `exports/${orgId}/`];
  let totalDeleted = 0;
  let totalErrors = 0;

  for (const prefix of prefixes) {
    try {
      const keys = await this.storage.listObjects(prefix);
      if (keys.length === 0) continue;

      const result = await parallelBatch({
        items: keys,
        concurrency: appConfig.concurrency.r2Deletion,
        deadlineMs: appConfig.deadlines.deletionPerPrefixMs,
        label: `cleanupOrgStorage:${prefix}`,
        operation: (key) => this.storage.deleteObject(key),
      });

      totalDeleted += result.completed.length;
      totalErrors += result.failed.length;

      if (result.abortedByDeadline > 0) {
        log.warn(
          { prefix, orgId, aborted: result.abortedByDeadline, deleted: result.completed.length },
          'Storage cleanup hit deadline, remaining objects deferred',
        );
      }

      if (keys.length > 0) {
        log.info(
          { prefix, attempted: keys.length, succeeded: result.completed.length, failed: result.failed.length, orgId },
          'Storage cleanup completed for prefix',
        );
      }
    } catch (err) {
      totalErrors++;
      log.error({ prefix, orgId, err }, 'Failed to list storage objects');
    }
  }

  return { deleted: totalDeleted, errors: totalErrors };
}
```

**Key changes:**
- `concurrency: 10` for R2 (higher than GitHub — no rate limit concerns)
- `deadlineMs: 120_000` per prefix (2 min each = 4 min max total, within 5-min lockDuration)
- Idempotency guard prevents duplicate emails even if job re-processes
- Redis injection added to constructor

**Deletion email timing (consumer trust requirement):** The deletion confirmation email MUST only fire AFTER all database records are purged. Storage cleanup (R2) is best-effort — if the deadline is hit and some files remain, they become orphaned but the user's data is functionally deleted from the application. The email text should say: "Your organization and all associated data have been removed from TinyOps." This is accurate because: (1) DB records ARE fully deleted before email fires, (2) orphaned R2 objects are inaccessible without DB references, (3) the next export-expiry cron run will clean up any remaining orphaned files.

The email fires at the END of the `process()` method, AFTER `cleanupOrgStorage()` returns (regardless of partial storage failures). The idempotency guard ensures this email is sent exactly once even if the job re-processes due to BullMQ retry.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `deletion-purge.processor.spec.ts`: Verify idempotency prevents duplicate email (second call returns early), verify parallel deletion of 100 keys completes faster than sequential, verify deadline stops processing, verify Redis-unavailable falls through to send

### Success Criteria:

#### Automated Verification:
- [ ] Unit tests pass
- [x] TypeScript type-check passes
- [x] ESLint passes

#### Manual Verification:
- [ ] With 200 storage keys, cleanup completes in ~20s (200/10 rounds x ~1s) vs 200s sequential
- [ ] Re-processing the same org does NOT send a second email
- [ ] lockDuration (300s) is never exceeded with the 120s-per-prefix deadline

---

## Phase 8: Export Expiry — Parallel R2 Deletion + Deadline

### Overview
Parallelize the export file deletion cron with bounded concurrency and a deadline guard.

### Implementation:

#### 1. Refactor handleExportExpiry
**File**: `apps/api/src/modules/export/export-expiry.service.ts`
**Changes**: Replace sequential loop with parallelBatch

```typescript
import { parallelBatch } from '../../common/utils/parallel-batch';

@Cron(CRON_PATTERNS.EXPORT_EXPIRY)
async handleExportExpiry() {
  const db = getDb();

  const expired = await db
    .update(dataExports)
    .set({ status: EXPORT_STATUS.EXPIRED })
    .where(
      and(
        lt(dataExports.expiresAt, sql`now()`),
        eq(dataExports.status, EXPORT_STATUS.READY),
      ),
    )
    .returning({ id: dataExports.id, fileKey: dataExports.fileKey });

  const stuck = await db
    .update(dataExports)
    .set({ status: EXPORT_STATUS.FAILED, error: 'Export processing timed out' })
    .where(
      and(
        inArray(dataExports.status, [EXPORT_STATUS.PENDING, EXPORT_STATUS.PROCESSING]),
        lt(dataExports.createdAt, sql`now() - interval '60 minutes'`),
      ),
    )
    .returning({ id: dataExports.id, fileKey: dataExports.fileKey });

  const toClean = [...expired, ...stuck].filter((r) => r.fileKey);
  if (toClean.length === 0) return;

  const result = await parallelBatch({
    items: toClean,
    concurrency: appConfig.concurrency.r2Deletion,
    deadlineMs: appConfig.deadlines.exportExpiryMs,
    label: 'exportExpiry',
    operation: async (record) => {
      await this.storage.deleteObject(record.fileKey!);
      log.info({ exportId: record.id }, 'Deleted expired/stuck export file');
      return record.id;
    },
  });

  if (result.failed.length > 0) {
    log.error(
      { failedCount: result.failed.length, errors: result.failed.slice(0, 5) },
      'Some export files failed to delete',
    );
  }

  log.info(
    { expired: expired.length, stuck: stuck.length, deleted: result.completed.length, failed: result.failed.length },
    'Export expiry cron completed',
  );
}
```

**Key changes:**
- `concurrency: 10` for R2 deletion
- `deadlineMs: 30_000` prevents cron overlap
- Pre-filters records with fileKey before entering batch
- Failed deletions logged but DB status already updated (file will be orphaned but not user-visible)

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `export-expiry.service.spec.ts`: Verify parallel deletion, verify deadline stops processing, verify records without fileKey are skipped, verify failed deletions don't affect DB status

### Success Criteria:

#### Automated Verification:
- [ ] Unit tests pass
- [x] TypeScript type-check passes
- [x] ESLint passes

#### Manual Verification:
- [ ] With 50 expired exports, cleanup completes in <5s (vs 50s sequential)

---

## Phase 9: Pack Activation Frontend — Progress Feedback

### Overview
Surface the activation stats from the API in the pack onboarding UI. Show honest progress: loading state DURING activation, success/partial/total failure toasts AFTER, and retrying badges with lifecycle on the rules list.

### User Experience (Consumer + UX Review Requirements):
- **During activation**: Button disabled + inline "Activating X rules..." text. After 5s of waiting, show elapsed time: "Activating 20 rules... (8s)" — acknowledges the wait without fake progress (Vercel deploy pattern)
- **After success**: "All 18 rules activated successfully" toast (4s auto-dismiss)
- **After partial failure**: Warning toast with count + "View rules" action link
- **After total failure**: Error toast explaining what happened and that automatic retry is scheduled (persistent, not auto-dismiss)
- **Retrying badges**: Show `lastRetryAt` timestamp ("Retrying · last attempt 30s ago") + tooltip with expected resolution. Use `motion-safe:animate-pulse` for reduced-motion compliance. Badge must be keyboard-accessible (focusable wrapper, not hover-only tooltip).
- **Double-click prevention**: Disable activation button on click, re-enable on error

### Implementation:

#### 1. Update API client type
**File**: `apps/web/src/lib/api-client.ts`
**Changes**: Update `activatePack` return type from `unknown` to the new structured response. Currently at line 522: `request<unknown>(\`/api/packs/${packId}/activate\`, ...)`. The frontend currently ignores the response body (only checks for thrown errors), so this change is backwards-compatible — existing behavior is preserved, and the new handler in step 2 below adds consumption of the response.

```typescript
interface ActivationResponse {
  rules: Array<{ id: string; name: string }>;
  activation: {
    total: number;
    registered: number;
    failed: number;
    retrying: number;
  };
}

// Update the activatePack call:
activatePack: (packId: string, config: Record<string, unknown>) =>
  request<ActivationResponse>(`/api/packs/${packId}/activate`, {
    method: 'POST',
    body: JSON.stringify(config),
  }),
```

#### 2. Update pack-onboarding.tsx activation handler with loading + all outcomes
**File**: `apps/web/src/components/onboarding/pack-onboarding.tsx`
**Changes**: Add loading state during API call, handle all three outcomes (success, partial, total failure)

```typescript
// State for activation progress
const [isActivating, setIsActivating] = useState(false);
const [activatingCount, setActivatingCount] = useState(0);
const [elapsed, setElapsed] = useState(0);

// Elapsed time counter — shows after 5s to acknowledge wait (Vercel deploy pattern)
useEffect(() => {
  if (!isActivating) { setElapsed(0); return; }
  const start = Date.now();
  const timer = setInterval(() => setElapsed(Math.floor((Date.now() - start) / 1000)), 1000);
  return () => clearInterval(timer);
}, [isActivating]);

// In the activation handler (around line 242):
const handleActivate = async () => {
  setIsActivating(true);
  setActivatingCount(config.rules.length);

  try {
    const response = await apiClient.activatePack(packId, config);
    const { activation } = response;

    if (activation.registered === 0 && activation.total > 0) {
      // TOTAL FAILURE: no rules activated
      toast.error(
        `Rule activation failed. Your ${activation.total} rules were created but couldn't be registered with the scheduler. They'll retry automatically within 5 minutes.`,
        {
          duration: 10000,
          action: { label: 'View rules', onClick: () => router.push('/dashboard/rules') },
        },
      );
    } else if (activation.retrying > 0) {
      // PARTIAL SUCCESS: some retrying
      toast.warning(
        `${activation.registered} of ${activation.total} rules activated. ${activation.retrying} are retrying — usually resolves within 5 minutes.`,
        {
          duration: 8000,
          action: { label: 'View rules', onClick: () => router.push('/dashboard/rules') },
        },
      );
    } else {
      // FULL SUCCESS
      toast.success(`All ${activation.total} rules activated successfully.`, { duration: 4000 });
    }
  } catch (err) {
    toast.error('Something went wrong activating the pack. Please try again.', { duration: 6000 });
  } finally {
    setIsActivating(false);
  }
};
```

Button during activation (shows elapsed time after 5s):
```tsx
<Button onClick={handleActivate} disabled={isActivating}>
  {isActivating
    ? elapsed > 5
      ? `Activating ${activatingCount} rules... (${elapsed}s)`
      : `Activating ${activatingCount} rules...`
    : `Activate ${config.rules.length} rules`}
</Button>
```

#### 3. Update rules list to show retrying badge with lifecycle info
**File**: `apps/web/src/components/dashboard/rules/` (rules list component)
**Changes**: Show "Retrying" status badge with tooltip explaining resolution timeline. Auto-refresh the rules list every 30s when any rule is in retrying state.

```tsx
// Badge with timestamp + keyboard-accessible tooltip (UX review: show lastRetryAt, not just pulse)
{rule.schedulerStatus === 'registration_failed' && (
  <Tooltip content="Retrying automatically — usually resolves within 5 minutes">
    <button type="button" className="inline-flex items-center gap-1 rounded-full bg-amber-500/10 px-2 py-0.5 text-2xs font-medium text-amber-400 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/50">
      <span className="h-1.5 w-1.5 rounded-full bg-amber-400 motion-safe:animate-pulse" />
      Retrying
      {rule.schedulerLastRetryAt && (
        <span className="text-amber-400/60">
          · {formatDistanceToNow(new Date(rule.schedulerLastRetryAt), { addSuffix: true })}
        </span>
      )}
    </button>
  </Tooltip>
)}
```

**Accessibility notes:**
- Uses `<button>` wrapper so tooltip is keyboard-accessible (focusable via Tab)
- `motion-safe:animate-pulse` respects `prefers-reduced-motion` — pulse is decorative, not informational
- `focus-visible:ring-2` provides clear keyboard focus indicator
- Timestamp provides evidence of active retry attempts (addresses UX review finding)

Auto-refresh hook when retrying rules exist:
```tsx
// In the rules list component:
const hasRetryingRules = rules.some((r) => r.schedulerStatus === 'registration_failed');

useEffect(() => {
  if (!hasRetryingRules) return;
  const interval = setInterval(() => refetch(), 30_000); // Re-fetch every 30s
  return () => clearInterval(interval);
}, [hasRetryingRules, refetch]);
```

This ensures:
- User sees badge disappear automatically when retry succeeds (no manual refresh needed)
- Polling stops once all rules are registered (no wasted network)
- If retry permanently fails (after 3 attempts), badge changes to "Failed" with a "Retry" action button

#### 4. Handle permanently failed rules
**File**: `apps/web/src/components/dashboard/rules/` (rules list component)
**Changes**: If scheduler status is `'permanently_failed'`, show a different badge with manual retry action

```tsx
{rule.schedulerStatus === 'permanently_failed' && (
  <span className="inline-flex items-center gap-1 rounded-full bg-red-500/10 px-2 py-0.5 text-2xs font-medium text-red-400">
    Activation failed
    <button
      onClick={() => handleRetryRegistration(rule.id)}
      className="ml-1 underline hover:no-underline"
    >
      Retry
    </button>
  </span>
)}
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- Component test: Verify loading state shown during activation (button disabled, text changes)
- Component test: Verify success toast when all registered
- Component test: Verify warning toast with count when `retrying > 0`
- Component test: Verify error toast when `registered === 0`
- Component test: Verify auto-refresh activates when retrying rules exist
- Component test: Verify auto-refresh stops when no retrying rules

### Success Criteria:

#### Automated Verification:
- [x] TypeScript type-check passes
- [ ] Component tests pass

#### Manual Verification:
- [ ] Click activate — button shows "Activating X rules..." and is disabled
- [ ] Double-click doesn't send duplicate requests
- [ ] Success case — see toast with count
- [ ] Partial failure — see warning toast with "View rules" action
- [ ] Total failure — see error toast with explanation
- [ ] Rules list with retrying rules auto-refreshes every 30s
- [ ] Badge disappears once retry succeeds
- [ ] Permanently failed rules show "Retry" button

---

## Phase 10: Operations Health Panel — Active Operations Extension (Descoped)

### Overview
**UX Review Decision:** The original plan proposed real-time progress bars with 10s polling. However, after parallelization, most operations complete in 3-20s — users would rarely see in-flight progress. Building a full real-time panel (shared types + backend service + new component + adaptive polling) is disproportionate to the actual UX value.

**Revised scope:** Extend the existing Operations Health response with an `active` array (for backend observability) and show active operations in the panel IF any are in progress when the user opens it. The primary user-facing feedback remains Phase 9's toasts and badges — this panel is for admin observability, not the primary UX.

### Implementation:

#### 1. Extend shared types
**File**: `packages/shared/src/types/operations-health.ts`
**Changes**: Add `ActiveOperation` type and extend `OperationsHealthDetail`

```typescript
export interface ActiveOperation {
  id: string;
  type: 'policy-enforcement' | 'pack-activation' | 'deletion-purge' | 'export-expiry' | 'billing-verification';
  label: string;
  total: number;
  completed: number;
  failed: number;
  startedAt: string;
  completedAt?: string; // Set when operation finishes — retained for 60s for client visibility
}

export interface OperationsHealthDetail {
  open: FailedOperation[];
  recentResolved: FailedOperation[];
  active: ActiveOperation[]; // Includes in-progress + recently-completed (within 60s)
}
```

#### 2. Add active operations tracking on the backend
**File**: `apps/api/src/modules/system/active-operations.service.ts`
**Changes**: New service — uses `BoundedMap` with TTL to satisfy `tinyops/no-new-map-without-bounded` ESLint rule. Operations auto-evict after 10 minutes (safety net for crashed operations that never call `complete()`). Completed operations are retained for 60 seconds so polling clients can see the final "100%" state before removal.

```typescript
import { Injectable } from '@nestjs/common';
import { BoundedMap } from '../../common/bounded-map';
import type { ActiveOperation } from '@tinyops/shared';

@Injectable()
export class ActiveOperationsService {
  // Use short TTL (90s) — entries auto-evict when no longer relevant.
  // For completed ops we want ~60s visibility, so 90s TTL gives buffer.
  // For crashed ops that never call complete(), 90s is short enough to not accumulate.
  private readonly operations = new BoundedMap<string, ActiveOperation>({
    maxSize: 50,
    ttlMs: 90_000, // 90s — long enough for completed-op visibility, short enough for crash cleanup
    mode: 'count',
    name: 'active-operations',
  });

  start(op: Omit<ActiveOperation, 'completed' | 'failed'>): void {
    this.operations.set(op.id, { ...op, completed: 0, failed: 0 });
  }

  update(id: string, completed: number, failed: number): void {
    const op = this.operations.get(id);
    if (op) {
      op.completed = completed;
      op.failed = failed;
      // Re-set to refresh the TTL (BoundedMap resets createdAt on set)
      this.operations.set(op.id, op);
    }
  }

  complete(id: string): void {
    const op = this.operations.get(id);
    if (op) {
      op.completed = op.total;
      op.completedAt = new Date().toISOString();
      // Re-set to refresh TTL — entry stays visible for another 90s then auto-evicts
      this.operations.set(id, op);
    }
  }

  getAll(): ActiveOperation[] {
    // BoundedMap doesn't expose values(), so iterate keys and collect
    const result: ActiveOperation[] = [];
    for (const key of this.operations.keys()) {
      const op = this.operations.get(key);
      if (op) result.push(op);
    }
    return result;
  }
}
```

**API notes on BoundedMap:**
- Constructor requires `mode: 'count'` (not optional)
- `set(key, value)` — no per-entry TTL override; TTL is global. We work around this by calling `set()` again in `update()`/`complete()` which resets `createdAt` and refreshes the TTL window.
- No `values()` method — must iterate via `keys()` + `get()`. The `get()` call also handles TTL expiry checking internally.

**ESLint compliance:** Uses `BoundedMap` (not raw `Map`), satisfying `tinyops/no-new-map-without-bounded`. TTL ensures entries from crashed operations don't leak memory.

**Known limitation:** If the server restarts mid-operation, the active operations list resets to empty. Operations themselves continue in the background (BullMQ jobs, cron runs) — only the progress display is affected. This is acceptable for v1 since operations are short-lived (3-60s).

#### 3. Wire active operations into the health detail endpoint
**File**: `apps/api/src/modules/system/operations-health.controller.ts`
**Changes**: Include active operations in the detail response

```typescript
// Inject ActiveOperationsService, add to getDetail():
const active = this.activeOps.getAll();
return { open, recentResolved, active };
```

#### 4. Add ActiveOperationCard frontend component
**File**: `apps/web/src/components/dashboard/active-operation-card.tsx`
**Changes**: New component showing progress bar with ETA

```tsx
import { Progress } from '../ui/progress';
import { formatDistanceToNow } from 'date-fns';
import type { ActiveOperation } from '@tinyops/shared';

export function ActiveOperationCard({ operation }: { operation: ActiveOperation }) {
  const percentage = operation.total > 0 ? (operation.completed / operation.total) * 100 : 0;

  return (
    <div className="rounded-lg border border-edge bg-surface-secondary/30 p-3">
      <div className="flex items-center justify-between mb-1.5">
        <span className="text-xs font-medium text-content-primary">
          {operation.label}
        </span>
        <span className="text-2xs text-content-tertiary">
          {operation.completed}/{operation.total}
        </span>
      </div>
      <Progress value={operation.completed} max={operation.total} size="sm" animated />
      <div className="flex items-center justify-between mt-1.5">
        <span className="text-2xs text-content-tertiary">
          Started {formatDistanceToNow(new Date(operation.startedAt), { addSuffix: true })}
        </span>
        {operation.failed > 0 && (
          <span className="text-2xs text-status-warning">
            {operation.failed} failed
          </span>
        )}
      </div>
    </div>
  );
}
```

#### 5. Update Operations Health Panel to show active section with adaptive polling
**File**: `apps/web/src/components/dashboard/operations-health-panel.tsx`
**Changes**: Add "Active Operations" section above existing groups. Use adaptive polling (10s when panel is open and operations are active, 60s otherwise) to address the consumer review finding that most operations complete in 3-20s.

```tsx
// Adaptive polling: 10s when panel is open + active ops exist, else 60s
const hasActiveOps = (detail?.active?.length ?? 0) > 0;
const pollInterval = isPanelOpen && hasActiveOps ? 10_000 : 60_000;

// In the data fetching hook:
const { data: detail, refetch } = useQuery({
  queryKey: ['operations-health-detail'],
  queryFn: () => apiClient.getOperationsHealthDetail(),
  refetchInterval: pollInterval,
  enabled: isPanelOpen,
});

// Add after the sheet header, before the failure groups:
{detail?.active && detail.active.length > 0 && (
  <div className="mb-6">
    <span className="text-2xs text-content-tertiary uppercase tracking-wider font-medium">
      Active operations
    </span>
    <div className="mt-2 space-y-2">
      {detail.active.map((op) => (
        <ActiveOperationCard key={op.id} operation={op} />
      ))}
    </div>
  </div>
)}

// Empty state: when panel is open but no active operations
{detail?.active?.length === 0 && detail?.open?.length === 0 && (
  <div className="text-center py-6">
    <span className="text-xs text-content-tertiary">
      All systems operating normally
    </span>
  </div>
)}
```

**Consumer review compliance**: Operations complete in 3-20s after parallelization. With 10s polling when the panel is open, users will see at least one progress update for operations taking >10s. For shorter operations, they may only see the "completed" state on the next poll (retained for 60s by the backend BoundedMap TTL). This is acceptable since the user opened the panel AFTER the operation started — they get confirmation it completed rather than missing it entirely.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `active-operations.service.spec.ts`: Verify start/update/complete lifecycle, verify BoundedMap TTL evicts stale entries, verify complete retains entry for 60s, verify getAll returns current + recently-completed operations
- Component test for `ActiveOperationCard`: Verify progress bar renders, verify failed count shown when > 0
- Component test for panel: Verify adaptive polling (10s vs 60s based on active ops), verify empty state shown

### Success Criteria:

#### Automated Verification:
- [ ] Unit tests pass
- [x] TypeScript type-check passes (shared types)
- [ ] Component tests pass

#### Manual Verification:
- [ ] Operations Health Panel shows "Active operations" section when a batch is running
- [ ] Progress bar updates on 10s poll when panel is open
- [ ] Completed operations show briefly before disappearing (60s retention)
- [ ] Empty state shows "All systems operating normally" when nothing is running
- [ ] Polling slows to 60s when no active operations exist (verify via Network tab)

---

## Testing Strategy

Tests are **not** optional or a trailing follow-up. The preferred approach is **TDD**:
- Write tests alongside or before implementation, not after
- Each phase above includes its own test specifications
- A phase is not complete until its tests are written and passing
- Use the `manage-tests` skill (planning mode) when specifying tests for each phase

### Key test files to create/update:
- `apps/api/src/common/utils/parallel-batch.spec.ts` (new)
- `apps/api/src/common/utils/github-batch.spec.ts` (new)
- `apps/api/src/modules/billing/dunning-verification.cron.spec.ts` (update)
- `apps/api/src/modules/policies/policy-evaluation-queue.service.spec.ts` (update)
- `apps/api/src/modules/policies/enforcement.service.spec.ts` (update)
- `apps/api/src/modules/policies/enforcement-gap.service.spec.ts` (update)
- `apps/api/src/modules/rules/rules.service.spec.ts` (update)
- `apps/api/src/modules/deletion/deletion-purge.processor.spec.ts` (update)
- `apps/api/src/modules/export/export-expiry.service.spec.ts` (update)
- `apps/api/src/modules/system/active-operations.service.spec.ts` (new)

## Performance Considerations

| Service | Before | After | Speedup |
|---------|--------|-------|---------|
| Dunning (100 orgs x 3 types) | ~30s serial | ~6s (5 concurrent) | 5x |
| Policy eval re-queue (50 deliveries) | 50 DB queries | 2 DB queries | 25x fewer queries |
| GitHub commit statuses (50 policies) | ~50s serial | ~17s (3 concurrent) | 3x |
| Enforcement gap (20 windows) | ~20s serial | ~4s (5 concurrent) | 5x |
| Rules audit (100 rules) | ~15s serial | ~3s (5 concurrent) | 5x |
| R2 deletion (200 keys) | ~200s serial | ~20s (10 concurrent) | 10x |
| Export expiry (50 files) | ~50s serial | ~5s (10 concurrent) | 10x |
| Pack activation (20 rules) | ~3s serial | ~0.6s (5 concurrent) | 5x |

## Quality Rules Compliance (REQUIRED)

| Rule | Relevant? | How Satisfied |
|------|-----------|---------------|
| QR-001: No sequential loop updates | **Yes** | All sequential loops replaced with `parallelBatch` + `Promise.allSettled`. Inner loops bounded to <=3 iterations get justified `eslint-disable` comments |
| QR-002: All queries must have limits | Yes | Existing `.limit()` calls preserved. New bulk SHA query uses ROW_NUMBER() window function with `.limit(repoPrPairs.length)` — exactly 1 row per pair max |
| QR-003: No raw parseInt | No | N/A — no parseInt usage in these changes |
| QR-005: Rate limiting must fail closed | Yes | Dunning Redis fallback preserved. GitHub batch has rate-limit backpressure (backs off on 429) |
| QR-006: Dedup/idempotency must respect TTL | **Yes** | Deletion email idempotency uses Redis SET NX with 7-day TTL |
| QR-009: Fire-and-forget must have error logging | Yes | All batch failures logged at error level. No silent drops |
| QR-010: Loops/waits must have timeouts | **Yes** | Every loop now has `deadlineMs` guard. Enforced via `parallelBatch` utility |
| QR-011: DB commit must not precede fallible side-effects | Yes | Rules audit: scheduler registration (side-effect) is attempted, failure updates DB status correctly (compensation pattern) |
| QR-013: Centralized config | **Yes** | All deadline and concurrency values routed through `appConfig.deadlines.*` and `appConfig.concurrency.*` — operator-tunable via env vars |
| QR-015: Bulk-load before loop | **Yes** | Policy evaluation N+1 replaced with `bulkGetLatestShas()` single query |

## ESLint Rules Compliance (REQUIRED)

| ESLint Rule | Maps To | How Satisfied |
|-------------|---------|---------------|
| `tinyops/no-await-in-loop` | QR-001/QR-015 | All service/cron/processor loops replaced with `parallelBatch` (uses Promise.allSettled internally). Two justified exceptions: (1) dunning inner loop (3 iterations max), (2) policy eval queueEvaluation (fast local BullMQ add) |
| `tinyops/no-unbounded-query` | QR-002 | All queries retain existing `.limit()` calls. New bulk query uses explicit limit |
| `tinyops/no-new-map-without-bounded` | QR-005/QR-010 | `ActiveOperationsService` uses `BoundedMap` with `maxSize: 50`, `mode: 'count'`, and `ttlMs: 90s`. Entries auto-evict on TTL expiry. `update()`/`complete()` refresh TTL via re-`set()` |
| `no-restricted-syntax` (process.env) | QR-013 | No direct process.env access |
| `no-restricted-syntax` (empty catch) | QR-009 | No empty catch blocks — all have error logging |

**Justified ESLint disable comments needed:**
1. `dunning-verification.cron.ts` — inner email type loop (3 iterations, sequential for dedup correctness)
2. `policy-evaluation-queue.service.ts` — `queueEvaluation` loop (BullMQ add is local, needs sequential jobId dedup)
3. `rules.service.ts` — `activatePack` failure handler loop (`updateSchedulerStatus` + `scheduleRetryRegistration`, bounded by failed count which is always small)

## Changelog

**Include entry:** Yes
**Reason:** Backend reliability improvement that prevents user-visible issues (duplicate emails, slow PR checks, stalled operations) and adds progress visibility
**Category:** improvement
**Draft title:** "Faster background operations with bounded parallelism"
**Draft summary:** "All background operations (policy checks, rule activation, account deletion, billing verification) now run with bounded parallelism and deadline guards, preventing timeouts and stalled operations at scale."

## Migration Notes

- No database schema changes required
- **Pack activation API response changed**: Now returns `{ rules: [...], activation: { total, registered, failed, retrying } }` instead of just the rules array. Frontend must be updated simultaneously (Phase 9).
- `p-limit@5` added as new dependency (CJS-compatible — the last version before ESM-only switch in v6). Compatible with the project's `"module": "commonjs"` tsconfig.
- `ActiveOperationsService` uses `BoundedMap` with 10-minute TTL — operations list resets on server restart (acceptable: operations are short-lived, 3-60s)
- Redis idempotency key (`deletion:email-sent:{orgId}`) self-expires after 7 days
- `DeletionPurgeProcessor` gains `@Inject('REDIS')` — no module config changes needed (`RedisModule` is `@Global()`)
- New `appConfig.deadlines.*` and `appConfig.concurrency.*` env vars available for tuning (all have sensible defaults)

## References

- Original issue: GitHub #431
- Reviews: `.context/issue-431-reviews.md`
- Quality rules: `docs/context/quality-rules.md`
- Existing operations health: `apps/web/src/components/dashboard/operations-health-panel.tsx`
- Pack onboarding: `apps/web/src/components/onboarding/pack-onboarding.tsx`
- Deletion processor: `apps/api/src/modules/deletion/deletion-purge.processor.ts`
