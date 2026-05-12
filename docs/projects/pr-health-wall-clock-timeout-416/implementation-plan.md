## AI Context Summary

- **Purpose**: Fix PR Health digest processor to enforce a global wall-clock timeout, retry skipped orgs, and randomize processing order
- **Use When**: Implementing issue #416 — PR Health digest can run indefinitely
- **Key Components**: PrHealthDigestService, PrHealthDigestProcessor, pr-health-digest queue
- **Critical Dependencies**: BullMQ queue system, Redis, FailedOperationsService
- **Common Patterns**: Wall-clock timeout (from pr-health-recovery.processor.ts), Fisher-Yates shuffle, BullMQ delayed job requeue
- **Related Files**: `apps/api/src/modules/pr-health/pr-health-digest.service.ts`, `apps/api/src/modules/pr-health/pr-health-digest.processor.ts`, `apps/api/src/modules/pr-health/pr-health-recovery.processor.ts`

# PR Health Digest Wall-Clock Timeout Implementation Plan

## Skills To Be Used

- **manage-tests**: Use when implementing unit tests for the wall-clock timeout, shuffle, and requeue logic (Phase 3)

## Overview

The PR Health digest processor iterates through all orgs sequentially with a 60s per-org timeout but no global wall-clock guard. In the worst case (500 orgs all timing out), the job runs for 8+ hours, blocking the entire queue processor and delaying all other scheduled jobs.

This plan adds three coordinated fixes that ship together:
1. A 10-minute wall-clock timeout that breaks the loop early
2. A retry mechanism that requeues skipped orgs as a delayed follow-up job
3. Randomized org processing order so the same orgs aren't always at risk

## Current State Analysis

### Key Discoveries:
- `pr-health-digest.service.ts:76-99` — Sequential loop with `Promise.race()` per-org timeout (60s) but no outer bound
- `pr-health-digest.service.ts:107-109` — Post-loop warning if >10 minutes, but fires too late (after all processing is done)
- `pr-health-recovery.processor.ts:20-34` — Correct pattern: checks `Date.now() - startTime > WALL_CLOCK_TIMEOUT_MS` before each iteration, breaks if exceeded
- `pr-health-digest.processor.ts:12-16` — Simple wrapper that calls `digestService.sendDigestsForAllOrgs()` and logs result
- `pr-health-digest.scheduler.ts:18-22` — Daily at 9 AM UTC, concurrency 1, keeps 7 completed / 14 failed
- The service already has `@Inject('REDIS')` and `FailedOperationsService` available
- The processor already has `@InjectQueue` available via the scheduler (but the processor itself doesn't inject the queue)

### Existing Infrastructure:
- The digest processor uses `@Processor('pr-health-digest', { concurrency: 1 })` 
- BullMQ queue `pr-health-digest` is registered in `pr-health.module.ts`
- The service already records timeouts via `recordDigestTimeout()` and notifies admins via `notifyDigestSkipped()`
- Redis keys `digest:processing:{orgId}` are set for each org being processed

## What We're NOT Doing

- No new queue registration (reusing existing `pr-health-digest` queue for retry jobs)
- No admin UI for monitoring wall-clock triggers (structured logs + existing observability are sufficient)
- No user-facing "digest delayed" notifications beyond what `notifyDigestSkipped()` already provides
- No parallelism changes (concurrency remains 1; parallelism is a separate future optimization)
- No changes to the per-org 60s timeout (it remains as a safety net for individual org processing)

## Implementation Approach

The fix modifies `PrHealthDigestService.sendDigestsForAllOrgs()` to:
1. Check elapsed time before processing each org (wall-clock guard)
2. Shuffle the `orgRepoMap` entries before iterating (fairness)
3. When the wall-clock fires, collect skipped orgs and requeue them as a delayed BullMQ job
4. Remove the redundant post-loop >10-minute warning

The `PrHealthDigestProcessor` needs to inject the queue so it can pass it to the service for requeuing. Alternatively, the service can inject the queue directly — since the scheduler already does this, we follow the same pattern and inject it into the service.

---

## Phase 1: Wall-Clock Timeout + Shuffle

### Overview
Add the global timeout guard and randomize processing order in the digest service.

### Implementation:

#### 1. Add wall-clock constant and shuffle utility
**File**: `apps/api/src/modules/pr-health/pr-health-digest.service.ts`
**Changes**: Add constant, inject queue, add shuffle helper, modify the main loop

```typescript
// Add at top of file, after existing constants (after line 16)
const WALL_CLOCK_MAX_MS = 10 * 60 * 1000; // 10 minutes global timeout

// Add shuffle utility (after RULE_LABELS block, before @Injectable)
function shuffleArray<T>(arr: T[]): T[] {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}
```

#### 2. Inject the BullMQ queue into the service
**File**: `apps/api/src/modules/pr-health/pr-health-digest.service.ts`
**Changes**: Add `@InjectQueue` to constructor

```typescript
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';

// In constructor:
constructor(
  private readonly notificationsService: NotificationsService,
  @Inject('REDIS') private readonly redis: IORedis | null,
  private readonly failedOpsService: FailedOperationsService,
  @InjectQueue('pr-health-digest') private readonly digestQueue: Queue,
) {}
```

#### 3. Modify the processing loop
**File**: `apps/api/src/modules/pr-health/pr-health-digest.service.ts`
**Changes**: Replace lines 67-109 (the processing section after pagination) with wall-clock + shuffle logic

The new processing section:

```typescript
    const processed: string[] = [];
    const failed: string[] = [];

    // Reset startTime after pagination so wall-clock only measures digest processing
    const processingStartTime = Date.now();

    // Shuffle org order for fairness — prevents same orgs from always being in the "tail"
    const orgEntries = shuffleArray([...orgRepoMap.entries()]);

    for (const orgId of orgRepoMap.keys()) {
      await this.redis?.set(`digest:processing:${orgId}`, Date.now().toString(), 'PX', 600_000);
    }

    const ORG_DIGEST_TIMEOUT_MS = 60_000;

    for (const [orgId, repo] of orgEntries) {
      // Wall-clock guard: stop processing if we've exceeded the global timeout
      if (Date.now() - processingStartTime > WALL_CLOCK_MAX_MS) {
        const remaining = orgEntries.length - processed.length - failed.length;
        const skipped = orgEntries.slice(processed.length + failed.length);
        logger.warn(
          { processed: processed.length, failed: failed.length, remaining, elapsed: Date.now() - processingStartTime },
          'PR Health digest hit wall-clock timeout — stopping and requeueing remaining orgs',
        );
        await this.requeueSkippedOrgs(skipped);
        break;
      }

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

    const durationMs = Date.now() - startTime;
    logger.info(
      { processed: processed.length, failed: failed.length, durationMs },
      'PR Health digest run completed',
    );

    return { processed: processed.length, failed: failed.length };
```

Key changes from original:
- `processingStartTime` is captured AFTER pagination completes, so wall-clock only measures digest sending (not DB pagination time)
- `orgRepoMap` entries are shuffled into `orgEntries` before iteration
- Wall-clock check uses `processingStartTime` at the top of the loop (before each org)
- When wall-clock fires: logs with structured data, calls `requeueSkippedOrgs()`, then breaks
- Final `durationMs` still uses original `startTime` for total job duration reporting (including pagination)
- Removed the post-loop `if (durationMs > 600_000)` warning (lines 107-109) — now redundant since the wall-clock guard prevents this case

---

## Phase 2: Requeue Skipped Orgs

### Overview
Add a method that takes the remaining (unprocessed) orgs and schedules them as a delayed BullMQ job on the same queue.

### Implementation:

#### 1. Add the requeue method
**File**: `apps/api/src/modules/pr-health/pr-health-digest.service.ts`
**Changes**: Add new private method after `notifyDigestSkipped()`

```typescript
  private async requeueSkippedOrgs(skipped: [string, string][]): Promise<void> {
    if (skipped.length === 0) return;

    try {
      await this.digestQueue.add(
        'digest-retry',
        { orgEntries: skipped, isRetry: true },
        {
          delay: 2 * 60 * 1000, // 2-minute delay to avoid competing with other jobs
          removeOnComplete: { count: 3 },
          removeOnFail: { count: 7 },
          attempts: 1, // Single attempt — if this also times out, wait for next daily run
        },
      );
      logger.info(
        { skippedCount: skipped.length, delayMs: 120_000 },
        'Requeued skipped orgs for retry',
      );
    } catch (err) {
      logger.error({ err: String(err), skippedCount: skipped.length }, 'Failed to requeue skipped orgs');

      // Record a single summary entry covering all skipped orgs (no per-org cap)
      const skippedOrgIds = skipped.map(([id]) => id);
      await this.failedOpsService.record({
        orgId: skippedOrgIds[0],
        category: FAILED_OP_CATEGORIES.EMAIL_NOTIFICATION,
        operation: FAILED_OP_OPERATIONS.SEND_DIGEST_EMAIL,
        severity: 'critical',
        title: `PR Health digest skipped for ${skipped.length} org(s) — retry failed`,
        detail: `Wall-clock timeout skipped ${skipped.length} orgs and the retry job could not be scheduled. These orgs will not receive digests until the next daily run.`,
        context: { skippedOrgIds },
        retryable: 'yes',
      }).catch(e => logger.error({ err: String(e) }, 'Failed to record requeue failure'));

      // Notify each skipped org so users see an in-app notification
      for (const [orgId] of skipped) {
        await this.notifyDigestSkipped(orgId);
      }
    }
  }
```

#### 2. Add a method to process retry jobs with specific org entries
**File**: `apps/api/src/modules/pr-health/pr-health-digest.service.ts`
**Changes**: Add public method that the processor will call for retry jobs

```typescript
  async sendDigestsForOrgs(orgEntries: [string, string][]) {
    const startTime = Date.now();
    const processed: string[] = [];
    const failed: string[] = [];

    for (const [orgId] of orgEntries) {
      await this.redis?.set(`digest:processing:${orgId}`, Date.now().toString(), 'PX', 600_000);
    }

    for (const [orgId, repo] of orgEntries) {
      if (Date.now() - startTime > WALL_CLOCK_MAX_MS) {
        const remaining = orgEntries.length - processed.length - failed.length;
        const skippedOrgs = orgEntries.slice(processed.length + failed.length);
        logger.warn(
          { processed: processed.length, failed: failed.length, remaining, elapsed: Date.now() - startTime },
          'PR Health digest retry also hit wall-clock timeout — remaining orgs will wait for next daily run',
        );

        // Notify skipped orgs so users know their digest was missed
        for (const [skippedOrgId] of skippedOrgs) {
          await this.notifyDigestSkipped(skippedOrgId);
          await this.redis?.del(`digest:processing:${skippedOrgId}`);
        }
        break;
      }

      let timer: ReturnType<typeof setTimeout> | null = null;
      try {
        await Promise.race([
          this.sendDigestForOrg(orgId, repo),
          new Promise<never>((_, reject) => {
            timer = setTimeout(() => reject(new Error('Digest timeout')), 60_000);
          }),
        ]);
        processed.push(orgId);
        await this.redis?.del(`digest:processing:${orgId}`);
      } catch (err) {
        const isTimeout = err instanceof Error && err.message === 'Digest timeout';
        logger.error({ orgId, err: String(err), isTimeout }, 'PR Health digest retry failed for org');
        failed.push(orgId);
        await this.redis?.del(`digest:processing:${orgId}`);
        if (isTimeout) {
          await this.recordDigestTimeout(orgId);
        }
      } finally {
        if (timer) clearTimeout(timer);
      }
    }

    logger.info(
      { processed: processed.length, failed: failed.length, durationMs: Date.now() - startTime },
      'PR Health digest retry run completed',
    );

    return { processed: processed.length, failed: failed.length };
  }
```

#### 3. Update the processor to handle retry jobs
**File**: `apps/api/src/modules/pr-health/pr-health-digest.processor.ts`
**Changes**: Add routing for `digest-retry` jobs

```typescript
import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Job } from 'bullmq';
import { PrHealthDigestService } from './pr-health-digest.service';
import { logger } from '../../common/logger';

@Processor('pr-health-digest', { concurrency: 1 })
export class PrHealthDigestProcessor extends WorkerHost {
  constructor(private readonly digestService: PrHealthDigestService) {
    super();
  }

  async process(job: Job): Promise<void> {
    if (job.name === 'digest-retry') {
      const data = job.data;
      if (!data || !Array.isArray(data.orgEntries) || data.orgEntries.length === 0) {
        logger.error({ jobId: job.id, data }, 'Invalid digest-retry job payload — skipping');
        return;
      }
      const orgEntries = data.orgEntries as [string, string][];
      logger.info({ orgCount: orgEntries.length }, 'Running PR Health digest retry for skipped orgs');
      const result = await this.digestService.sendDigestsForOrgs(orgEntries);
      logger.info({ processed: result.processed, failed: result.failed }, 'PR Health digest retry complete');
      return;
    }

    logger.info('Running PR Health daily digest');
    const result = await this.digestService.sendDigestsForAllOrgs();
    logger.info({ processed: result.processed, failed: result.failed }, 'PR Health digest complete');
  }
}
```

### Success Criteria:

#### Automated Verification:
- [x] TypeScript compiles without errors (`pnpm --filter @tinyops/api build`)
- [x] Linting passes (`pnpm --filter @tinyops/api lint`)
- [x] Existing tests pass

#### Manual Verification:
- [ ] Structured logs show wall-clock timeout message when triggered
- [ ] Retry job appears in the BullMQ queue with correct 2-minute delay
- [ ] Retry job processes the remaining orgs
- [ ] If retry also hits wall-clock, it logs and stops gracefully (no infinite retry loop)

---

## Phase 3: Tests

### Overview
Write unit tests covering the wall-clock timeout, shuffle behavior, and requeue logic.

### Tests (write alongside implementation -- TDD):

> Use the `manage-tests` skill (planning mode) to generate detailed specs for this phase.

#### Unit Tests:

**File**: `apps/api/src/modules/pr-health/__tests__/pr-health-digest.service.spec.ts` (create or extend)

1. **Wall-clock timeout triggers correctly**:
   - Mock `Date.now()` to advance past 10 minutes after processing N orgs
   - Verify the loop breaks and remaining orgs are passed to `requeueSkippedOrgs()`
   - Verify structured log includes processed count, remaining count, and elapsed time
   - Verify `processingStartTime` is used (not original `startTime` that includes pagination)

2. **Shuffle randomizes org order**:
   - Provide a deterministic seed (mock `Math.random`) and verify the order changes
   - Run multiple times and verify not all runs produce the same order (statistical test with fixed seed)

3. **Requeue creates a delayed job**:
   - Mock `digestQueue.add()` and verify it's called with correct parameters:
     - Job name: `'digest-retry'`
     - Data contains `orgEntries` array and `isRetry: true`
     - Options include `delay: 120_000` and `attempts: 1`
   - Verify that if `digestQueue.add()` throws, a single summary `failedOpsService.record()` is called (not per-org capped at 10)
   - Verify that if requeue fails, `notifyDigestSkipped()` is called for each skipped org

4. **Retry method (`sendDigestsForOrgs`) respects wall-clock**:
   - Mock `Date.now()` to advance past timeout
   - Verify it breaks without requeueing (no infinite retry chain)
   - Verify `notifyDigestSkipped()` is called for each remaining org
   - Verify Redis `digest:processing:{orgId}` keys are cleaned up for skipped orgs
   - Verify it logs the retry-specific wall-clock message

5. **Processor validates job payload**:
   - Call `process()` with a job named `'digest-retry'` containing valid `orgEntries`
   - Verify `digestService.sendDigestsForOrgs()` is called (not `sendDigestsForAllOrgs`)
   - Call `process()` with a job named `'digest-retry'` but invalid/empty payload
   - Verify it logs an error and returns early without calling the service
   - Call `process()` with a job named `'daily-digest'`
   - Verify `digestService.sendDigestsForAllOrgs()` is called

6. **Post-loop >10min warning removed**:
   - Process all orgs within wall-clock limit
   - Verify no "took >10 minutes" warning is logged (regression test for removed code)

7. **Redis processing keys set/cleaned in retry path**:
   - Verify `sendDigestsForOrgs` sets `digest:processing:{orgId}` keys at the start
   - Verify keys are cleaned up on success, failure, and wall-clock break

#### Integration Tests:
- Not required for this change — the fix is internal to the service with no new endpoints or external API changes

### Success Criteria:

#### Automated Verification:
- [x] All new tests pass (`pnpm --filter @tinyops/api test -- --testPathPattern=pr-health-digest`)
- [x] No regressions in existing test suite
- [x] TypeScript compiles without errors

#### Manual Verification:
- [x] Test names clearly describe the behavior being verified
- [x] Mock setup is minimal and focused

---

## Testing Strategy

Tests are written alongside implementation (TDD approach):
- Phase 1 & 2 changes are implemented together since they're tightly coupled
- Phase 3 tests verify all behaviors from Phase 1 & 2
- A phase is complete when all tests pass and TypeScript compiles cleanly

---

## Performance Considerations

- **Shuffle overhead**: Fisher-Yates on a 500-element array is O(n) — negligible (~0.01ms)
- **Retry job delay**: 2-minute delay ensures the retry doesn't compete with any other jobs in the queue
- **No infinite retry**: Retry job has `attempts: 1` and the retry method does NOT requeue again if it also times out. Worst case: some orgs wait until the next daily run (24h later at 9 AM UTC)
- **Memory**: `orgEntries` array is serialized into the BullMQ job payload. At 500 orgs with ~100 chars per entry, this is ~50KB — well within BullMQ's job data limits
- **Sequential `notifyDigestSkipped` in retry timeout**: The loop that notifies skipped orgs after a retry timeout is sequential (`for...await`). This is acceptable because: (a) it's an edge case that only fires when the retry ALSO times out, (b) `notifyDigestSkipped` is a single DB insert limited to 50 admin members per org, and (c) we're already past the wall-clock break so no further digest processing is competing

---

## Quality Rules Compliance

| Rule | Relevant? | How Satisfied |
|------|-----------|---------------|
| QR-001: No sequential loop updates | No | No DB updates in a loop — this fix is about timeouts, not DB operations |
| QR-002: All queries must have limits | N/A | No new queries added; existing queries already have limits |
| QR-003: No raw parseInt | N/A | No parseInt usage in this change |
| QR-004: JSONB typed access | N/A | No JSONB access changes |
| QR-005: Rate limiting fails closed | N/A | No rate limiting changes |
| QR-006: Dedup respects TTL | N/A | No dedup changes |
| QR-007: Token validation | N/A | No token handling |
| QR-008: Public endpoint rate limiting | N/A | No new endpoints |
| QR-009: Fire-and-forget error logging | Yes | `requeueSkippedOrgs` catch block logs at ERROR level; fallback `failedOpsService.record()` has `.catch()` with error logging |
| QR-010: Loops must have timeouts | **Yes** | This is the primary fix — adds `WALL_CLOCK_MAX_MS` check to the digest loop. Both `sendDigestsForAllOrgs` and `sendDigestsForOrgs` enforce it |
| QR-011: DB commit before fallible side-effects | N/A | No DB commits followed by side-effects in the new code |
| QR-012: No hardcoded enum strings | Yes | Uses existing `FAILED_OP_CATEGORIES` and `FAILED_OP_OPERATIONS` constants |
| QR-013: Centralized config | Partially | `WALL_CLOCK_MAX_MS` is a module-level constant (same pattern as recovery processor). Not in `appConfig` — matches the accepted pattern for queue-internal timeouts (see #415 which tracks centralizing these) |
| QR-014: Distinct states | N/A | No new status values |
| QR-015: Bulk-load before loop | N/A | No DB lookups inside the new loop logic |

---

## Changelog

**Include entry:** No
**Reason:** This is an internal reliability fix with no user-visible behavior change. Users already expect to receive their digests; this fix ensures they do more reliably. No new features or UI changes.

---

## Migration Notes

- No database migrations needed
- No environment variable changes
- Backward compatible — the retry job uses the existing `pr-health-digest` queue
- If a deployment happens mid-retry, the delayed job in Redis will still be processed by the new code since job name routing is handled in the processor

---

## References

- Original issue: GitHub #416
- Recovery processor (reference pattern): `apps/api/src/modules/pr-health/pr-health-recovery.processor.ts:20-34`
- Digest service (fix target): `apps/api/src/modules/pr-health/pr-health-digest.service.ts:76-109`
- Digest processor (routing update): `apps/api/src/modules/pr-health/pr-health-digest.processor.ts`
- Audit baseline entry: `docs/context/audit-baseline.md` line 90 (issue #416 tracked)
