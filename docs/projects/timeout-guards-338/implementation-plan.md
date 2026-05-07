## AI Context Summary

- **Purpose**: Add timeout guards to three polling/while loops that can block indefinitely (QR-010 compliance)
- **Use When**: Implementing fix for issue #338
- **Key Components**: UsageLimitProcessor, PrHealthService.executeSwitch, PolicyWebhookService.deleteOlderThan, PolicyWebhookRetentionProcessor (caller update)
- **Critical Dependencies**: DigestProcessor timeout pattern (partial reference), Redis for cursor persistence
- **Common Patterns**: `Date.now() - startTime > TIMEOUT_MS` check, cursor-based pagination, structured timeout logging
- **Related Files**: `apps/api/src/modules/notifications/digest.processor.ts` (partial reference — see deviations)

# Timeout Guards for Polling/While Loops — Implementation Plan

## Skills To Be Used

- **manage-tests**: Use when implementing test files for Phase 1, 2, and 3

## Overview

Three `while(true)` loops and one polling pattern lack timeout guards, violating QR-010. If exit conditions are never met (DB slowness, crash before `.finally()`, unbounded data), these loops block indefinitely — leaking memory, starving workers, or exceeding BullMQ lock timeouts.

The fix applies the DigestProcessor's elapsed-time check pattern (structured logging + graceful break) to all three locations, with context-specific timeout values. Phase 2 **improves** on the DigestProcessor by conditionally persisting the cursor on timeout (the DigestProcessor unconditionally deletes its cursor even on timeout — see deviation note below).

## Current State Analysis

### Reference Implementation (DigestProcessor — `digest.processor.ts`)
- **Line 22**: `const JOB_TIMEOUT_MS = 240_000` (4 minutes)
- **Line 39**: `const startTime = Date.now()`
- **Line 48-51**: Outer loop check → `logger.warn()` + `break`
- **Line 72**: Inner loop check → `break`
- **Lines 45, 87**: Redis cursor set during pagination (`digest:cursor` key)
- **Line 92**: `await this.redis?.del('digest:cursor')` — **called unconditionally after the while loop, even on timeout**

**Important deviation note**: The DigestProcessor does NOT persist its cursor on timeout. It always deletes the cursor after exiting the loop (line 92), meaning a timed-out digest job restarts from the beginning on the next run. Phase 2 of this plan intentionally improves on this by only clearing the cursor on full completion, enabling true resume-on-next-run. This is a new pattern, not a replication of existing behavior.

### Broken Locations

| Location | File | Pattern | Risk |
|----------|------|---------|------|
| UsageLimitProcessor | `notifications/usage-limit.processor.ts:30` | `while(true)` offset pagination | Infinite if DB slow or org count explodes |
| PR Health scan-wait | `pr-health/pr-health.service.ts:284-294` | `setTimeout(check, 500)` recursive | Infinite if `scanInProgress` never cleared (crash before `.finally()`) |
| Policy deleteOlderThan | `policies/policy-webhook.service.ts:522-547` | `while(true)` batch deletion | Exceeds BullMQ 5-min lock → duplicate processing |

### Key Discovery: Frontend Already Handles UX

The PR Health frontend (`repo-switch-confirm.tsx`) already has:
- Adaptive polling intervals (1s → 2s → 3s)
- Client-side hard timeouts (45s pre-scan, 90s scanning)
- 15-second stall detection with "taking longer than expected" notice
- Error/partial result handling with retry UI

**No frontend changes required.** The backend timeout is a safety net for worker health — the client already handles the user-facing timeout gracefully.

**Timing relationship**: The scan-wait occurs AFTER the `activating` phase completes (line 284 comes after activation at line 224). By the time scan-wait begins, the client has already transitioned to the `scanning` phase (90s budget). So the 30s backend scan-wait timeout is well within the client's 90s scanning timeout. The frontend's 15s stall detection will fire during the wait (expected behavior — user sees "Taking longer than expected" with a "Keep waiting" option). The 30s timeout was chosen as 2x the stall threshold, giving the user one chance to acknowledge the stall before the backend gives up on the old scan.

**Concurrent scan note**: After the scan-wait timeout fires, the backend proceeds to start a fresh scan via `executeScan()` (line 318). If the stuck scan eventually recovers, two scans could briefly run concurrently for the same org. This is acceptable because: (1) `executeScan` and the switch flow use separate Redis state stores (`scanState` vs `switchState`), (2) both hit GitHub's API but API calls are already rate-limited per-org, and (3) the frontend already handles partial results gracefully. The risk is GitHub rate limiting causing the new scan to return partial results — which the existing error handling (lines 319-330) handles by returning `partial: true`.

### User-Facing Impact Summary

| Phase | What User Experiences on Timeout | Visibility |
|-------|----------------------------------|------------|
| Phase 1: scan-wait | Nothing — scan restarts, client already handles slow scans via stall detection + partial results | Invisible (backend safety net) |
| Phase 2: usage-limit | Notification may be delayed by one job interval (hourly). Next run resumes from cursor. | Invisible — user gets notification next cycle |
| Phase 3: deleteOlderThan | Nothing — old webhook delivery records persist slightly longer. Not user-visible (ops-only data). | Invisible — purely backend cleanup |

## What We're NOT Doing

- No frontend changes (client already handles timeouts)
- No new API endpoints
- No database migrations
- No changes to the DigestProcessor (it's already correct for its use case)
- No alerting/metrics infrastructure (just structured logging for now; alerting is a separate concern)
- No cursor persistence for `deleteOlderThan` (unnecessary — the query `receivedAt < threshold` is idempotent; next run picks up remaining rows automatically)

## Implementation Approach

Apply the elapsed-time check pattern to each location:
1. Define a `TIMEOUT_MS` constant appropriate to the context
2. Capture `startTime = Date.now()` before the loop
3. Check elapsed time at the top of each loop iteration
4. On timeout: log a structured warning with state context (including last-processed orgId for support diagnostics), then `break` gracefully
5. For UsageLimitProcessor: add Redis cursor persistence with TTL for resume capability

---

## Phase 1: PR Health Scan-Wait Timeout (P0 — User-Facing)

### Overview
Add a 30-second timeout to the recursive `setTimeout` polling loop that waits for `scanInProgress` to clear. If the timeout fires, resolve the promise and proceed with a fresh scan (current behavior on error). Clear pending timers on exit to prevent closure leaks.

### Implementation

#### 1. Timeout on scan-wait polling
**File**: `apps/api/src/modules/pr-health/pr-health.service.ts`
**Lines**: 284-294

**Current code:**
```typescript
if (this.scanInProgress.has(orgId)) {
  try {
    await new Promise<void>((resolve) => {
      const check = () => {
        if (!this.scanInProgress.has(orgId)) { resolve(); return; }
        setTimeout(check, 500);
      };
      check();
    });
  } catch { /* proceed with our own scan */ }
}
```

**New code:**
```typescript
if (this.scanInProgress.has(orgId)) {
  try {
    await new Promise<void>((resolve) => {
      const start = Date.now();
      const check = () => {
        if (!this.scanInProgress.has(orgId)) { resolve(); return; }
        if (Date.now() - start > this.SCAN_WAIT_TIMEOUT_MS) {
          logger.warn({ orgId, waitedMs: Date.now() - start }, 'Scan-wait timeout — proceeding with fresh scan');
          resolve();
          return;
        }
        setTimeout(check, 500);
      };
      check();
    });
  } catch { /* proceed with our own scan */ }
}
```

**Timer lifecycle note**: No `clearTimeout` is needed here. Each `setTimeout(check, 500)` is only scheduled at the end of `check()` if neither exit condition was met. When `resolve()` is called (normal exit or timeout), no future timer has been scheduled yet — the timer that invoked the current `check()` has already fired and been consumed.

#### 2. Add class property for timeout constant
**File**: `apps/api/src/modules/pr-health/pr-health.service.ts`
**Lines**: 61-65 (add alongside existing class properties)

Add to the class property block (near `SCAN_TIMEOUT_MS`):
```typescript
private readonly SCAN_WAIT_TIMEOUT_MS = 30_000;
```

This matches the existing style where timeout constants are class properties (e.g., `SCAN_TIMEOUT_MS = 90_000` at line 63, `SWITCH_COOLDOWN_MS` at line 61).

### Tests (write alongside implementation — TDD)

#### Unit Tests:
- **PrHealthService scan-wait timeout**: Mock `scanInProgress.has()` to always return `true`, verify the promise resolves after ~30s (use fake timers)
- **PrHealthService scan-wait normal**: Mock `scanInProgress.has()` to return `false` after 2 checks, verify resolves quickly
- **PrHealthService scan-wait logging**: Verify `logger.warn` is called with `{ orgId, waitedMs }` context when timeout fires

#### Integration Tests:
- **Full switch with stuck scan**: Set `scanInProgress` for an org, trigger switch, verify it completes within timeout + scan time (not infinite)

### Success Criteria

#### Automated Verification:
- [ ] Unit tests passing for scan-wait timeout, normal exit, logging, and timer cleanup
- [ ] TypeScript compiles without errors
- [ ] Linting passes

#### Manual Verification:
- [ ] Start a switch while a scan is "stuck" (set scanInProgress, never clear it) — verify switch completes after ~30s
- [ ] Normal case: switch while scan finishes quickly — verify no timeout warning logged

---

## Phase 2: UsageLimitProcessor Timeout + Cursor Persistence (P1 — Reliability)

### Overview
Add `JOB_TIMEOUT_MS` (240s, matching DigestProcessor) and Redis cursor persistence with TTL so the job can resume where it left off on the next scheduled run. This **improves** on the DigestProcessor pattern by retaining the cursor on timeout instead of unconditionally deleting it.

### Implementation

#### 1. Update @Processor decorator with lockDuration
**File**: `apps/api/src/modules/notifications/usage-limit.processor.ts`
**Line**: 13

The 240s timeout exceeds BullMQ's default 30s lock. Without updating the decorator, BullMQ will mark the job as stalled and potentially reassign it, causing duplicate concurrent processing.

**Current:**
```typescript
@Processor('usage-limit', { concurrency: 1 })
```

**New:**
```typescript
@Processor('usage-limit', { concurrency: 1, lockDuration: 300_000, stalledInterval: 60_000 })
```

This matches the DigestProcessor pattern (`digest.processor.ts:26-27`) and the PolicyWebhookRetentionProcessor (`policy-webhook-retention.processor.ts:10`).

#### 2. Add timeout and cursor logic
**File**: `apps/api/src/modules/notifications/usage-limit.processor.ts`

**Current code (lines 23-51):**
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

**New code:**
```typescript
private static readonly JOB_TIMEOUT_MS = 240_000;
private static readonly PAGE_SIZE = 1000;
private static readonly BATCH_SIZE = 10;
private static readonly CURSOR_KEY = 'usage-limit:cursor';
private static readonly CURSOR_TTL_SECONDS = 7200; // 2 hours — 2x the hourly schedule interval

async process(_job: Job): Promise<void> {
  const db = getDb();
  const startTime = Date.now();
  let totalProcessed = 0;
  let timedOut = false;

  // Resume from cursor if previous run timed out (cursor has TTL to self-heal on crash)
  let cursor = await this.redis?.get(UsageLimitProcessor.CURSOR_KEY) ?? null;

  while (true) {
    if (Date.now() - startTime > UsageLimitProcessor.JOB_TIMEOUT_MS) {
      logger.warn(
        { totalProcessed, cursor, elapsedMs: Date.now() - startTime },
        'Usage-limit job approaching timeout — stopping. Will resume from cursor on next run.',
      );
      timedOut = true;
      break;
    }

    const orgs = cursor
      ? await db
          .select({ id: organizations.id, plan: organizations.plan, name: organizations.name })
          .from(organizations)
          .where(gt(organizations.id, cursor))
          .orderBy(organizations.id)
          .limit(UsageLimitProcessor.PAGE_SIZE)
      : await db
          .select({ id: organizations.id, plan: organizations.plan, name: organizations.name })
          .from(organizations)
          .orderBy(organizations.id)
          .limit(UsageLimitProcessor.PAGE_SIZE);

    if (orgs.length === 0) break;

    for (let i = 0; i < orgs.length; i += UsageLimitProcessor.BATCH_SIZE) {
      if (Date.now() - startTime > UsageLimitProcessor.JOB_TIMEOUT_MS) {
        timedOut = true;
        break;
      }
      const batch = orgs.slice(i, i + UsageLimitProcessor.BATCH_SIZE);
      await Promise.allSettled(batch.map((org) => this.checkOrgUsage(org)));
      totalProcessed += batch.length;
    }

    if (timedOut) break;
    // Cursor only advances after a full page is processed — on inner-loop timeout,
    // the partial page is re-processed next run (at-least-once; duplicates suppressed
    // by the 4-hour suppressionWindowMs on notifications).
    cursor = orgs[orgs.length - 1].id;
    // Persist cursor with TTL — prevents stale cursor from persisting forever on crash
    await this.redis?.set(
      UsageLimitProcessor.CURSOR_KEY,
      cursor,
      'EX',
      UsageLimitProcessor.CURSOR_TTL_SECONDS,
    );

    if (orgs.length < UsageLimitProcessor.PAGE_SIZE) break;
  }

  // Clear cursor on full completion only — retain with TTL on timeout for resume
  if (!timedOut) {
    await this.redis?.del(UsageLimitProcessor.CURSOR_KEY);
  }

  logger.info(
    { totalProcessed, timedOut, durationMs: Date.now() - startTime },
    timedOut ? 'Usage limit check stopped at timeout' : 'Usage limit check completed',
  );
}
```

#### 3. Add `gt` import
**File**: `apps/api/src/modules/notifications/usage-limit.processor.ts`
**Line 6**: Update drizzle-orm import to include `gt`:

```typescript
import { eq, and, gte, gt, sql } from 'drizzle-orm';
```

#### 4. Redis injection — already present
The processor already injects Redis at line 18: `@Inject('REDIS') private readonly redis: IORedis | null`. No change needed.

**Redis null-safety note**: When `this.redis` is `null` (test environments, local dev without Redis), the cursor logic is entirely bypassed via optional chaining (`this.redis?.get`, `this.redis?.set`). The timeout still works — but without cursor persistence, a timed-out job will restart from the beginning on the next run. This is acceptable graceful degradation; tests should cover the `redis = null` path explicitly.

#### 5. Cursor-based pagination — ID ordering confirmation
`organizations.id` is used with `gt()` + `orderBy(organizations.id)`. This is the same pattern used by the DigestProcessor at line 62: `gt(organizations.id, cursor)`. IDs in this codebase are CUID2 strings, which are lexicographically sortable. The pattern is established and safe.

### Tests (write alongside implementation — TDD)

#### Unit Tests:
- **Timeout fires mid-pagination**: Mock DB to return PAGE_SIZE orgs indefinitely, verify loop exits after ~240s (use fake timers), verify `timedOut` is logged
- **Cursor persistence with TTL**: Verify Redis `set` called with last org ID, `'EX'`, and TTL after each page
- **Cursor resume**: Set Redis cursor before running, verify query uses `gt(id, cursor)` instead of starting from beginning
- **Cursor cleared on completion**: Verify Redis `del` called when all orgs processed without timeout
- **Inner loop timeout**: Verify inner batch loop also respects timeout, and cursor is NOT advanced for the partial page
- **At-least-once on partial page**: Verify that after inner-loop timeout, re-running with the persisted cursor re-processes the incomplete page (duplicates handled by suppression)
- **Redis null path**: Set `this.redis = null`, verify job still completes (no cursor persistence, but timeout works)
- **Stale cursor self-heals**: Verify cursor key has TTL set (2 hours), meaning it auto-expires if job crashes
- **Lock duration configured**: Verify `@Processor` decorator includes `lockDuration: 300_000` and `stalledInterval: 60_000` (prevents BullMQ stall detection during the 240s timeout)

#### Integration Tests:
- **Full run with small dataset**: Verify completes without timeout, cursor cleared
- **Resume after timeout**: First run processes partial orgs and times out, second run starts from cursor position

### Success Criteria

#### Automated Verification:
- [ ] Unit tests passing for timeout, cursor persistence, cursor resume, cursor cleanup, inner timeout, redis-null, and cursor TTL
- [ ] TypeScript compiles without errors (`gt` import added)
- [ ] Linting passes

#### Manual Verification:
- [ ] Trigger job with a large number of orgs — verify it logs timeout warning and stops gracefully
- [ ] Re-run after timeout — verify it resumes from cursor position
- [ ] Run with small dataset — verify cursor is cleaned up after completion

---

## Phase 3: Policy deleteOlderThan Iteration Cap (P2 — Ops Safety)

### Overview
Add a max-iterations cap and elapsed-time timeout to the batched deletion loop. The BullMQ lock is 5 minutes (`lockDuration: 300_000` in `policy-webhook-retention.processor.ts:10`), so the internal timeout must be under that (use 240s, leaving 60s margin). The timeout is the primary guard; the iteration cap (1000) is a secondary defense-in-depth measure that will rarely trigger independently given the time budget.

No cursor persistence is needed for this loop because the query `receivedAt < threshold` is idempotent — remaining rows matching the threshold will be picked up by the next scheduled run automatically.

### Implementation

#### 1. Add timeout and iteration cap
**File**: `apps/api/src/modules/policies/policy-webhook.service.ts`
**Lines**: 522-547

Note: This file uses `log` (not `logger`) — defined at line 11 as `const log = rootLogger.child({ service: 'PolicyWebhookService' })`.

**Current code:**
```typescript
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

**New code:**
```typescript
async deleteOlderThan(days: number): Promise<{ deleted: number; timedOut: boolean }> {
  const db = getDb();
  const threshold = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
  const BATCH_SIZE = 1000;
  const MAX_ITERATIONS = 1000;
  const TIMEOUT_MS = 240_000;
  const startTime = Date.now();
  let totalDeleted = 0;
  let iterations = 0;

  while (true) {
    if (Date.now() - startTime > TIMEOUT_MS || iterations >= MAX_ITERATIONS) {
      log.warn(
        { totalDeleted, iterations, elapsedMs: Date.now() - startTime, days },
        'deleteOlderThan stopping — timeout or iteration cap reached',
      );
      return { deleted: totalDeleted, timedOut: true };
    }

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
    iterations++;

    if (batch.length < BATCH_SIZE) break;
  }

  return { deleted: totalDeleted, timedOut: false };
}
```

#### 2. Update caller: PolicyWebhookRetentionProcessor
**File**: `apps/api/src/modules/policies/policy-webhook-retention.processor.ts`

**Current code (lines 16-21):**
```typescript
async process(_job: Job): Promise<{ purged: number }> {
  const purged = await this.policyWebhookService.deleteOlderThan(RETENTION_DAYS);
  if (purged > 0) {
    log.info({ purged, retentionDays: RETENTION_DAYS }, 'Purged old policy webhook deliveries');
  }
  return { purged };
}
```

**New code:**
```typescript
async process(_job: Job): Promise<{ purged: number; timedOut: boolean }> {
  const { deleted: purged, timedOut } = await this.policyWebhookService.deleteOlderThan(RETENTION_DAYS);
  if (purged > 0) {
    log.info({ purged, timedOut, retentionDays: RETENTION_DAYS }, 'Purged old policy webhook deliveries');
  }
  return { purged, timedOut };
}
```

#### 3. Webhook deliveries are NOT user-visible
Webhook delivery records (`policyWebhookDeliveries`) are an internal ops table used for debugging and audit. They are not exposed in any user-facing UI endpoint. If the cleanup times out and old records persist slightly longer than the retention period, no user is affected. This is confirmed by grep: no frontend code references this table or its data.

### Tests (write alongside implementation — TDD)

#### Unit Tests:
- **Timeout fires**: Mock DB to always return BATCH_SIZE rows, verify exits after ~240s (fake timers), verify `timedOut: true`
- **Iteration cap fires**: Mock DB to always return BATCH_SIZE rows with instant execution, verify exits at 1000 iterations, verify `timedOut: true`
- **Normal completion**: Mock DB to return < BATCH_SIZE on 3rd iteration, verify `{ deleted: N, timedOut: false }`
- **Logging**: Verify `log.warn` (not `logger.warn`) emitted with `{ totalDeleted, iterations, elapsedMs, days }` on timeout/cap
- **Caller update**: Verify `PolicyWebhookRetentionProcessor.process` destructures `{ deleted, timedOut }` and returns `{ purged, timedOut }`

#### Integration Tests:
- **Partial deletion**: Insert 1500 records older than threshold, set MAX_ITERATIONS to 1 (via test override), verify 1000 deleted and `timedOut: true`
- **Full deletion**: Insert 500 records older than threshold, verify all deleted and `timedOut: false`

### Success Criteria

#### Automated Verification:
- [ ] Unit tests passing for timeout, iteration cap, normal completion, logging, and caller update
- [ ] TypeScript compiles without errors (both service and processor files)
- [ ] Linting passes
- [ ] `PolicyWebhookRetentionProcessor` updated and compiles

#### Manual Verification:
- [ ] Trigger cleanup job with a large dataset — verify it stops at timeout/cap and logs warning
- [ ] Verify partial deletion is correct (deleted rows don't reappear, remaining rows still match threshold)
- [ ] Re-run after partial — verify remaining rows get cleaned up on next invocation

---

## Testing Strategy

Tests are integrated into each phase above (TDD approach). Summary:

| Phase | Unit Tests | Integration Tests |
|-------|-----------|------------------|
| 1: PR Health scan-wait | 3 tests (timeout, normal, logging) | 1 test (stuck scan flow) |
| 2: UsageLimitProcessor | 9 tests (timeout, cursor TTL, cursor resume, cursor clear, inner timeout, at-least-once partial page, redis-null, stale cursor, lock duration) | 2 tests (full run, resume) |
| 3: deleteOlderThan | 5 tests (timeout, cap, normal, logging, caller update) | 2 tests (partial, full) |

**Total: 17 unit tests, 5 integration tests**

Use the `manage-tests` skill (planning mode) when implementing each phase's tests.

## Performance Considerations

- **PR Health scan-wait**: No performance impact — just adds an exit condition to an existing poll. 30s worst case is well within the client's 90s scanning-phase timeout.
- **UsageLimitProcessor**: Switching from offset to cursor pagination is a **performance improvement** — offset-based queries get slower as offset grows (`OFFSET 50000` scans and discards 50k rows); cursor-based queries use index scans from the cursor position throughout.
- **deleteOlderThan**: The iteration cap means at most 1M rows deleted per run. For tables with millions of old rows, cleanup spreads across multiple scheduled runs — correct behavior (spreads I/O load, stays within BullMQ lock).

## Quality Rules Compliance (REQUIRED)

| Rule | Relevant? | How Satisfied |
|------|-----------|---------------|
| QR-001: No sequential loop updates | No | Deletion uses `inArray` batch, not per-item updates |
| QR-002: All queries must have limits | Yes | All queries have `.limit(PAGE_SIZE)` or `.limit(BATCH_SIZE)` — preserved |
| QR-003: No raw parseInt | No | No integer parsing in this change |
| QR-004: JSONB typed access | No | No JSONB columns accessed |
| QR-005: Rate limiting fails closed | No | Not rate-limiting code |
| QR-006: Dedup respects TTL | Yes | Cursor key uses TTL (2h) to prevent stale persistence — respects the spirit of TTL-based cleanup |
| QR-007: Token format validation | No | No token validation here |
| QR-008: Public endpoints rate limited | No | No new endpoints |
| QR-009: Fire-and-forget error logging | No | No fire-and-forget introduced |
| **QR-010: Loops/waits must have timeouts** | **Yes** | **This is the rule being implemented — all three loops get timeouts** |
| QR-011: DB commit before fallible side-effects | No | No side-effects after DB writes in this change |
| QR-012: No hardcoded enum strings | No | Only numeric constants (timeouts, batch sizes) |
| QR-013: Centralized config | Yes | Timeout constants are static class properties or module-level constants, not `process.env`. Acceptable for internal implementation constants that aren't deployment-configurable. |
| QR-014: Distinct states | No | No status fields changed |
| QR-015: Bulk-load before loop | No | Already batch-querying, not loading per-iteration |

## References

- Original ticket: GitHub Issue #338
- Reference implementation (partial): `apps/api/src/modules/notifications/digest.processor.ts:22-96`
- Quality rule: `docs/context/quality-rules.md` (QR-010)
- Audit baseline: `docs/context/audit-baseline.md` (Issue #338 tracked)
- Caller to update: `apps/api/src/modules/policies/policy-webhook-retention.processor.ts:16-21`
