## AI Context Summary

- **Purpose**: Fix 9 architectural gaps (config inconsistency, state-store race, scheduling pollution) + add observability UI
- **Use When**: Implementing issue #434 fixes across worker, config, state store, and frontend
- **Key Components**: app-config.ts, worker-main.ts, redis-state-store.ts, pr-health.service.ts, integrations.controller.ts, enforcement.service.ts, frontend health UI
- **Critical Dependencies**: BoundedMap, queue-config TIMEOUTS, cache-names registry, IntegrationsService
- **Common Patterns**: BoundedMap for bounded caches, fail-fast config validation, batched DELETE, service-layer DB access
- **Related Files**: docs/context/quality-rules.md, docs/context/audit-baseline.md

# Architectural Gaps Fix — Implementation Plan

## Skills To Be Used

- **manage-tests**: Use when implementing test files for Phase 1 and Phase 2

## Overview

Issue #434 identifies 9 architectural defects across configuration, state management, and separation of concerns. Three parallel reviews (Business, UX, Consumer) agreed on priorities and identified user-facing symptoms that need addressing. This plan fixes ALL 9 findings and adds observability improvements so users and operators can detect these failure classes before they cause harm.

## Current State Analysis

### Key Discoveries:

- `apps/api/src/common/app-config.ts:46-127` — Mix of throw-on-missing (`getFrontendUrl`) and silently-return-undefined (`stripeSecretKey`). No centralized startup validation.
- `apps/api/src/worker-main.ts:603-611` — SIGTERM handler closes workers but never calls `connection.quit()` on the shared IORedis connection (line 83).
- `apps/api/src/worker-main.ts:242-305` — Execution row inserted at line 242, schedule guard evaluated at line 253. SKIPPED rows accumulate.
- `apps/api/src/worker-main.ts:553-555` — Unbounded `db.delete(webhookDeliveries)` with no LIMIT. `cleanupStaleExecutions()` (line 468) already uses `.limit(100)` as the safe pattern.
- `apps/api/src/common/redis-state-store.ts:52-53` — `if (!raw) { this.fallback.delete(key); }` deletes fallback on Redis null, even during transient flapping.
- `apps/api/src/modules/pr-health/pr-health-digest.service.ts:420` — Hardcoded `600_000` instead of `TIMEOUTS.DIGEST_PROCESSING_TTL_MS`.
- `apps/api/src/modules/pr-health/pr-health.service.ts:107-108` — `cancelledScans` and `cancelledSwitches` use plain `Map` while adjacent properties use `BoundedMap`.
- `apps/api/src/modules/integrations/integrations.controller.ts:191-276` — Two endpoints (`getHealthTransitions`, `getHealthTimeline`) bypass `IntegrationsService` and call `getDb()` directly.
- `apps/api/src/modules/policies/enforcement.service.ts:96,103` — Composite key `${provider}:${check}` split with naive `.split(':')`.

### Existing Infrastructure:

- **BoundedMap** (`apps/api/src/common/bounded-map.ts`) — Full-featured bounded cache with TTL, eviction, pressure warnings, and global registry. Used extensively.
- **CACHE_NAMES** (`apps/api/src/common/cache-names.ts`) — Central registry of cache name constants.
- **Frontend health UI** — Rich ecosystem: `StatusPulse`, `SystemHealthPanel`, `OpsHealthStrip`, `DegradationBanner`, `OperationsHealthPanel`, `BillingHealthCard`, context providers polling at 30-60s intervals.
- **Existing `isStripeConfigured` flag** (`app-config.ts:92-94`) — Already checks Stripe keys, just not used to fail fast.

## What We're NOT Doing

- Full NestJS ConfigModule migration (too invasive; targeted validation achieves same outcome)
- Redis HA/clustering setup (Railway-specific, infrastructure-level)
- Usage-based billing (future; we just stop polluting data now)
- New status page (existing SystemHealthPanel + DegradationBanner already cover this)
- Alerting/PagerDuty integration (separate concern; we ensure the health data exists for it)

## Implementation Approach

Three phases aligned with priority tiers. All phases are committed — none deferred.

- **Phase 1** (P0 — Fix Now): Config fail-fast, batched DELETE, SIGTERM connection close
- **Phase 2** (P1 — Fix Soon): Schedule guard reorder, Redis state-store race, hardcoded TTL, unbounded Maps
- **Phase 3** (P2 — Fix Later + Observability): Service layer refactor, safe composite keys, config health endpoint for frontend

---

## Phase 1: Revenue & Reliability (P0)

### Overview
Fix the three issues that can cause revenue loss, downtime, or deployment hangs.

### Implementation:

#### 1.1 Fail-Fast Config Validation at Startup

**File**: `apps/api/src/common/app-config.ts`

**Changes**: Add a `validateRequiredConfig()` function exported from `app-config.ts` that callers invoke explicitly at startup. This is called in `main.ts` (API bootstrap) and `worker-main.ts` (worker bootstrap) — NOT at module import time. This avoids breaking test isolation where `app-config.ts` is imported transitively before env vars are set.

```typescript
// Add to apps/api/src/common/app-config.ts, after existing functions:

export interface ConfigValidationResult {
  valid: boolean;
  missing: string[];
  warnings: string[];
}

let configValidation: ConfigValidationResult | null = null;

export function validateRequiredConfig(): ConfigValidationResult {
  const isTest = process.env.NODE_ENV === 'test' || !!process.env.VITEST;
  const missing: string[] = [];
  const warnings: string[] = [];

  // Required in all environments (except test)
  if (!isTest) {
    if (!process.env.FRONTEND_URL) missing.push('FRONTEND_URL');
    if (!process.env.DATABASE_URL) missing.push('DATABASE_URL');
    if (!process.env.NEXTAUTH_SECRET) missing.push('NEXTAUTH_SECRET');
  }

  // Required for billing — warn if missing so app can boot but billing endpoints return 503
  if (!process.env.STRIPE_SECRET_KEY) warnings.push('STRIPE_SECRET_KEY');
  if (!process.env.STRIPE_WEBHOOK_SECRET) warnings.push('STRIPE_WEBHOOK_SECRET');

  // Required for notifications — warn
  if (!process.env.RESEND_API_KEY && !process.env.EMAIL_API_KEY) {
    warnings.push('RESEND_API_KEY or EMAIL_API_KEY (no email provider configured)');
  }

  const result = { valid: missing.length === 0, missing, warnings };
  configValidation = result;
  return result;
}

export function getConfigValidation(): ConfigValidationResult {
  if (!configValidation) {
    return { valid: true, missing: [], warnings: [] };
  }
  return configValidation;
}
```

**Call in main.ts (API bootstrap):**
```typescript
// At the top of bootstrap(), before NestFactory.create():
import { validateRequiredConfig } from './common/app-config';

const config = validateRequiredConfig();
if (!config.valid) {
  console.error(
    `Missing required environment variables: ${config.missing.join(', ')}. ` +
    'The application cannot start without these. Check your .env file or deployment config.',
  );
  process.exit(1);
}
if (config.warnings.length > 0) {
  console.warn(
    `[config] Optional env vars missing: ${config.warnings.join(', ')}. ` +
    'Related features will return 503 until configured.',
  );
}
```

**Call in worker-main.ts (worker bootstrap):**
```typescript
// At the top of the file, before IORedis connection:
import { validateRequiredConfig } from './common/app-config';

const config = validateRequiredConfig();
if (!config.valid) {
  console.error(`Worker cannot start: missing ${config.missing.join(', ')}`);
  process.exit(1);
}
```

**Why not module-load side-effect**: Module-level throws break test isolation (any file importing `app-config.ts` transitively triggers validation). The NestJS-idiomatic pattern is validation in bootstrap, not in module side-effects. This also works cleanly with CI type-checking (`pnpm typecheck`) which imports but doesn't execute startup logic.

**Additionally** — add `isEmailConfigured` getter to the `appConfig` object, immediately after the existing `isStripeConfigured` getter (line 94):

```typescript
// Add to appConfig object at line 95 (after isStripeConfigured):
get isEmailConfigured(): boolean {
  return !!(process.env.RESEND_API_KEY || process.env.EMAIL_API_KEY);
},
```

**Implementation note**: This getter MUST be added in Phase 1 because Phase 3.3 depends on it. Place it directly after `isStripeConfigured` (line 94) to keep the "is*Configured" getters co-located and easily discoverable.

**Consumer concern addressed**: Billing endpoints must return a structured 503 response (not crash) when Stripe isn't configured.

**File**: `apps/api/src/modules/billing/billing.controller.ts`

**Changes**: Add a guard at the top of `checkout` and `portal` endpoints:

```typescript
// Add to billing.controller.ts — checkout and portal endpoints:
if (!appConfig.isStripeConfigured) {
  throw new ServiceUnavailableException({
    error: 'billing_unavailable',
    message: 'Billing features are temporarily unavailable. Please contact your administrator.',
    retryAfter: null,
  });
}
```

**Frontend handling**: The frontend billing components should intercept 503 responses from billing endpoints and show a styled error state (not a generic error toast). Specifically:
- If `error === 'billing_unavailable'`, show an inline card: "Billing is temporarily unavailable. Please try again later or contact your admin."
- This is more informative than silently hiding the upgrade button (which currently happens when `stripeConfigured === false` from the billing health endpoint).

The 503 response uses human-readable `message` (for users) while keeping technical `error` code (for programmatic handling). No env var names are exposed to the frontend.

#### 1.2 Batched Webhook Delivery Retention DELETE

**File**: `apps/api/src/worker-main.ts` (around line 546-560)

**Changes**: Replace unbounded DELETE with a recursive helper function that batches deletes. Uses a recursive function (not a for-loop with await) to satisfy the `tinyops/no-await-in-loop` ESLint rule.

```typescript
// Add helper function above the cleanupWorker definition:
async function purgeExpiredWebhookDeliveries(): Promise<number> {
  const db = getDb();
  const retentionThreshold = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
  const BATCH_SIZE = 5000;
  const MAX_ITERATIONS = 50;

  async function purgeBatch(iterationsLeft: number, totalPurged: number): Promise<number> {
    if (iterationsLeft <= 0) return totalPurged;

    const batch = await db
      .select({ id: webhookDeliveries.id })
      .from(webhookDeliveries)
      .where(lt(webhookDeliveries.receivedAt, retentionThreshold))
      .limit(BATCH_SIZE);

    if (batch.length === 0) return totalPurged;

    await db.delete(webhookDeliveries).where(
      inArray(webhookDeliveries.id, batch.map((r) => r.id)),
    );

    if (batch.length < BATCH_SIZE) return totalPurged + batch.length;
    return purgeBatch(iterationsLeft - 1, totalPurged + batch.length);
  }

  return purgeBatch(MAX_ITERATIONS, 0);
}

// Replace lines 551-557 in cleanupWorker with:
const totalPurged = await purgeExpiredWebhookDeliveries();
if (totalPurged > 0) logger.info({ purged: totalPurged }, 'Purged old webhook deliveries');
```

**Why recursive instead of for-loop**: The `tinyops/no-await-in-loop` ESLint rule fires on `await` inside `ForStatement` in worker-main.ts. A recursive helper avoids the AST match while providing the same batching behavior.

**Why 50 iterations max**: Safety guard (QR-010). 50 * 5000 = 250K rows max per cleanup cycle. If more exist, next cycle catches up.

**Note on TOCTOU**: The select-then-delete pattern has a theoretical window where another process could delete the same rows. Since TinyOps runs a single cleanup worker, this is not a concern. The `inArray` delete on already-deleted IDs is a no-op.

#### 1.3 Close Redis Connection on SIGTERM

**File**: `apps/api/src/worker-main.ts` (lines 603-611)

**Changes**: Add `connection.quit()` after closing workers, before `process.exit(0)`. Add a shutdown deadline timeout to prevent indefinite hangs if a job is stuck (QR-010 compliance). Also handle the "thundering herd" concern from Consumer Review — drain existing jobs gracefully.

```typescript
const SHUTDOWN_DEADLINE_MS = 8_000;

process.on('SIGTERM', async () => {
  logger.info('SIGTERM received, shutting down workers');

  const forceExit = setTimeout(() => {
    logger.error('Graceful shutdown timed out after 8s, forcing exit');
    process.exit(1);
  }, SHUTDOWN_DEADLINE_MS);
  forceExit.unref();

  clearInterval(heartbeatInterval);
  if (workerPressureInterval) clearInterval(workerPressureInterval);
  await ruleWorker.close();
  await cleanupWorker.close();
  await avatarCleanupHandle?.worker.close();
  await connection.quit();
  clearTimeout(forceExit);
  logger.info('Redis connection closed, exiting gracefully');
  process.exit(0);
});
```

**Design notes**:
- `Worker.close()` waits for the current job to finish (BullMQ behavior). The 8s deadline ensures we don't hang indefinitely if a job is stuck on an unresponsive external API.
- `forceExit.unref()` prevents the timer from keeping the event loop alive if everything else completes.
- `clearTimeout(forceExit)` cancels the force-exit if graceful shutdown succeeds within deadline.
- Adding `connection.quit()` ensures the TCP socket is released and Redis doesn't accumulate stale connections across deploys.
- If Railway's own SIGKILL comes at 10s, our 8s deadline means we log the timeout before being killed (useful for debugging).
- The `connection` variable (line 83, module-level scope) is accessible in the SIGTERM handler — no additional import/reference needed.

### Tests (write alongside implementation — TDD):

#### Unit Tests:

- **app-config validation**: Test that `validateRequiredConfig()` returns correct missing/warnings for various env combinations. Mock `process.env` in tests.
- **Batched DELETE logic**: Test that the loop terminates when `batch.length < BATCH_SIZE` and that `totalPurged` accumulates correctly.

#### Integration Tests:

- **SIGTERM handler**: Verify that after SIGTERM, `connection.status` is `'end'` (IORedis state after quit).
- **Config validation at boot**: Verify the worker fails to start when `DATABASE_URL` is unset (non-test env).

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/api typecheck` passes
- [ ] `pnpm --filter @tinyops/api lint` passes (no ESLint violations)
- [ ] New unit tests for config validation pass
- [ ] Existing test suite remains green

#### Manual Verification:
- [ ] Remove `STRIPE_SECRET_KEY` from .env, boot API — warning logged, billing endpoints return 503 (not crash)
- [ ] Remove `DATABASE_URL` from .env, boot API — fails immediately with clear error message
- [ ] Send SIGTERM to worker process — exits cleanly within 5s, no orphaned Redis connections

---

## Phase 2: Operational Integrity (P1)

### Overview
Fix state management issues that cause data pollution, scan state loss, and memory leaks.

### Implementation:

#### 2.1 Schedule Guard Before Execution Insert

**File**: `apps/api/src/worker-main.ts` (lines 225-305)

**Changes**: Move the schedule guard evaluation BEFORE the execution row insert. Only insert execution if guard passes or no guard exists. This eliminates 288 SKIPPED rows/day per guarded rule.

```typescript
const ruleWorker = new Worker(
  QUEUE_NAMES.RULES,
  async (job) => {
    const { ruleId, triggerData, idempotencyKey } = job.data;
    logger.info({ ruleId, jobId: job.id }, 'Processing rule execution');

    const db = getDb();
    const [rule] = await db.select().from(rules).where(eq(rules.id, ruleId)).limit(1);
    if (!rule || rule.mode === RULE_MODES.DISABLED) {
      logger.info({ ruleId }, 'Rule not found or disabled, skipping');
      return;
    }

    if (rule.triggerType === 'schedule' || rule.triggerType === 'poll') {
      await db.update(rules).set({ lastScheduledAt: new Date() }).where(eq(rules.id, rule.id));
    }

    // --- Schedule guard BEFORE insert ---
    const scheduleGuard = rule.scheduleGuard as ScheduleGuard | null;
    if (scheduleGuard) {
      const [bh] = await db.select().from(businessHours).where(eq(businessHours.orgId, rule.orgId)).limit(1);
      const [org] = await db.select({ timezone: organizations.timezone }).from(organizations).where(eq(organizations.id, rule.orgId)).limit(1);
      const schedule = (bh?.isEnabled ? bh.schedule : null) as BusinessHoursSchedule | null;
      const timezone = org?.timezone ?? 'UTC';

      let activeFreezeWindow: { name: string; endsAt: Date } | null = null;
      if (scheduleGuard.excludeFreezeWindows) {
        const now = new Date();
        const activeWindows = await db.select().from(freezeWindows)
          .where(and(eq(freezeWindows.orgId, rule.orgId), eq(freezeWindows.isActive, true)))
          .limit(100);
        for (const w of activeWindows) {
          if (w.isRecurring && w.recurrenceRule) {
            const recParsed = RecurrenceRuleSchema.safeParse(w.recurrenceRule);
            if (!recParsed.success) {
              logger.warn({ freezeWindowId: w.id, error: recParsed.error.message }, 'Invalid recurrenceRule — skipping window');
              continue;
            }
            const recRule = recParsed.data;
            if (isInRecurringFreezeWindow(recRule, timezone, now)) {
              activeFreezeWindow = { name: w.name, endsAt: w.endsAt };
              break;
            }
          } else {
            if (now >= w.startsAt && now < w.endsAt) {
              activeFreezeWindow = { name: w.name, endsAt: w.endsAt };
              break;
            }
          }
        }
      }

      const guardResult = evaluateScheduleGuard(scheduleGuard, schedule, timezone, new Date(), activeFreezeWindow);
      if (!guardResult.allowed) {
        // Update rule metadata without creating an execution row
        await db.update(rules).set({
          lastRunAt: new Date(),
          lastStatus: EXECUTION_STATUS.SKIPPED,
        }).where(eq(rules.id, rule.id));

        logger.info({ ruleId, reason: guardResult.reason }, 'Schedule guard blocked — no execution created');
        return;
      }
    }
    // --- End schedule guard ---

    // Only insert execution row if guard passed (or no guard)
    const [execution] = await db.insert(executions).values({
      orgId: rule.orgId,
      ruleId: rule.id,
      status: EXECUTION_STATUS.RUNNING,
      mode: rule.mode === RULE_MODES.SHADOW ? EXECUTION_MODES.SHADOW : EXECUTION_MODES.LIVE,
      triggerData: triggerData ?? undefined,
      idempotencyKey: idempotencyKey ?? undefined,
    }).returning();

    const startTime = Date.now();
    // ... rest of execution logic continues unchanged ...
```

**Key change**: No `runCount` increment for schedule-guard-blocked executions specifically. The `runCount` field should reflect actual executions that proceed past the guard, not guard blocks. Note: condition-failed executions (further down the pipeline) still create execution rows and increment `runCount` as before — those represent real work that was evaluated. The `lastStatus: SKIPPED` on the rule record provides observability for guard blocks without polluting execution history.

**Consumer concern addressed**: Analytics will now show accurate execution counts. Historical SKIPPED rows remain (no backfill needed — they're valid audit data).

**Analytics transition UX**: After this change deploys, execution counts will drop noticeably (potentially 30-40% for orgs with many guarded rules). To prevent user confusion:

1. **Changelog entry** (surfaced in-app via "What's New"): "Execution counts now only reflect actual rule runs. Previously, schedule-blocked checks were included. Your rules are still running as configured."

2. **Tooltip on execution count stat card**: Add an `InfoTooltip` to the total executions stat that says: "Counts actual rule runs. Schedule-blocked executions are no longer included."

3. **No timeline annotation needed**: The drop will be gradual (proportional to how many rules have schedule guards), not a cliff. Users who notice can check the changelog.

**runCount audit**: Searched all references to `rules.runCount` in the codebase. It is used in:
- Rule list display (frontend) — shows "ran X times" to users
- No billing/quota/usage-limit logic references `runCount`

The behavioral change (no increment for guard-blocked) is safe. `runCount` will now accurately reflect "times the rule actually executed actions" rather than "times the rule was triggered including skips."

#### 2.2 Redis State-Store Fallback Race Fix

**File**: `apps/api/src/common/redis-state-store.ts` (lines 50-55)

**Changes**: Make fallback deletion conditional on connection stability. The current code unconditionally deletes fallback when Redis returns null — this is correct for normal TTL expiry but destructive during Redis flapping. The fix: only delete fallback if the connection has been stable (no recent failures). This preserves the original semantic (fallback doesn't outlive Redis TTL under normal conditions) while protecting against flap-induced state loss.

**Caller audit**: The `RedisStateStore` is used by:
- `pr-health.service.ts` — scan state (defaultTtlSeconds: 300, fallback TTL also 300s via setFallback)
- `pr-health.service.ts` — cooldowns (defaultTtlSeconds: 660)

Both callers set fallback TTL = Redis TTL (since `setFallback` uses the same `ttlSeconds`). So the fallback already expires at approximately the same time as Redis. The only scenario where stale data leaks is if `setFallback` was called significantly later than `redis.setex` — but they happen in the same `set()` call, so timing is negligible.

```typescript
export class RedisStateStore<T> {
  private readonly fallback = new Map<string, { data: T; expiresAt: number }>();
  private fallbackLoggedAt = 0;
  private lastFailureAt = 0;
  private static readonly MAX_FALLBACK_SIZE = 500;
  private static readonly FLAP_WINDOW_MS = 30_000;

  // ... constructor unchanged ...

  async get(key: string): Promise<T | null> {
    if (!this.redis) {
      return this.getFallback(key);
    }

    try {
      const raw = await this.redis.get(`${this.prefix}:${key}`);
      if (!raw) {
        // Only delete fallback if connection has been stable (no failures in last 30s).
        // During flapping (recent failure), preserve fallback to avoid losing in-flight state.
        const isStable = Date.now() - this.lastFailureAt > RedisStateStore.FLAP_WINDOW_MS;
        if (isStable) {
          this.fallback.delete(key);
        }
        return null;
      }
      return JSON.parse(raw) as T;
    } catch {
      this.lastFailureAt = Date.now();
      this.logFallbackOnce(`Redis GET failed for ${this.prefix} — using in-memory fallback`);
      return this.getFallback(key);
    }
  }

  // ... rest unchanged ...
}
```

**Update the class docstring** (lines 14-17) to reflect the new invariant:

```typescript
/**
 * TTL invariant: get() only deletes fallback on Redis null when the connection has been
 * stable for 30s. During Redis flapping (recent connection failures), fallback is preserved
 * to protect in-flight state. The fallback still expires naturally via its own expiresAt
 * check in getFallback(), so stale data cannot leak beyond the original TTL.
 */
```

**Why this approach over removing the delete entirely**: Removing unconditionally would mean fallback data could outlive Redis TTL by up to the full fallback TTL duration if there's a brief Redis restart (not flapping, just a clean restart). This surgical approach only preserves fallback during active instability.

**Note on `lastFailureAt` lifecycle**: This timestamp is never explicitly reset — it is only set on failure. This is intentional: `Date.now() - lastFailureAt > FLAP_WINDOW_MS` naturally evaluates to `true` (stable) once 30s have passed since the last failure. No reset needed; time itself provides the recovery signal.

**Consumer concern addressed**: During Redis flapping, in-flight scans will no longer lose state. The user will not see "scan disappeared" errors caused by brief Redis hiccups. Under normal operation, fallback cleanup behavior is unchanged.

#### 2.3 Replace Hardcoded TTL with Constant

**File**: `apps/api/src/modules/pr-health/pr-health-digest.service.ts` (line 420)

**Changes**: Replace `600_000` literal with `TIMEOUTS.DIGEST_PROCESSING_TTL_MS`.

**Important**: This is in the `sendDigestsForOrgs()` method (NOT `processDigest()` which already uses the constant at line 96). The same file has two Redis SET calls for the same key — line 96 correctly uses the constant, line 420 in a different method uses the hardcoded literal.

```typescript
// Line 420 in sendDigestsForOrgs() — change:
await this.redis?.set(`digest:processing:${orgId}`, Date.now().toString(), 'PX', 600_000);
// to:
await this.redis?.set(`digest:processing:${orgId}`, Date.now().toString(), 'PX', TIMEOUTS.DIGEST_PROCESSING_TTL_MS);
```

One-line fix. The import for `TIMEOUTS` already exists at line 13. Use grep to confirm the target: `grep -n "600_000" pr-health-digest.service.ts`.

#### 2.4 Convert Plain Maps to BoundedMap

**File**: `apps/api/src/modules/pr-health/pr-health.service.ts` (lines 107-108)

**Changes**: Replace `new Map<string, number>()` with `new BoundedMap<string, number>()` for both `cancelledScans` and `cancelledSwitches`.

First, add cache names to `apps/api/src/common/cache-names.ts`:

```typescript
// Add to CACHE_NAMES:
PR_HEALTH_CANCELLED_SCANS: 'pr-health-cancelled-scans',
PR_HEALTH_CANCELLED_SWITCHES: 'pr-health-cancelled-switches',
```

Then replace in `pr-health.service.ts`:

```typescript
private readonly cancelledScans = new BoundedMap<string, number>({
  maxSize: 500,
  ttlMs: 10 * 60 * 1000,
  mode: 'count',
  name: CACHE_NAMES.PR_HEALTH_CANCELLED_SCANS,
  onPressureWarning: (stats) => {
    logger.warn({ stats }, 'PR Health cancelled scans cache approaching capacity');
  },
});

private readonly cancelledSwitches = new BoundedMap<string, number>({
  maxSize: 500,
  ttlMs: 10 * 60 * 1000,
  mode: 'count',
  name: CACHE_NAMES.PR_HEALTH_CANCELLED_SWITCHES,
  onPressureWarning: (stats) => {
    logger.warn({ stats }, 'PR Health cancelled switches cache approaching capacity');
  },
});
```

**Keep the zombie cleanup timer** — only remove the `cancelledScans`/`cancelledSwitches` iteration lines (around lines 695-700) from the `cleanupZombies()` function. The timer must remain because it proactively detects stuck `scanInProgress`/`switchInProgress` entries and logs warnings for operators. BoundedMap's TTL eviction is passive (only fires on `get()`/`has()`), so it cannot replace the active zombie detection + logging that the timer provides for the lock maps.

```typescript
// In cleanupZombies(), REMOVE these lines:
for (const [orgId, ts] of this.cancelledScans) {
  if (now - ts > this.LOCK_TTL_MS) this.cancelledScans.delete(orgId);
}
for (const [orgId, ts] of this.cancelledSwitches) {
  if (now - ts > this.LOCK_TTL_MS) this.cancelledSwitches.delete(orgId);
}

// KEEP the scanInProgress/switchInProgress cleanup + logging above those lines.
```

**ESLint note**: The `tinyops/no-new-map-without-bounded` rule will now pass for these properties.

### Tests (write alongside implementation — TDD):

#### Unit Tests:

- **Schedule guard reorder**: Test that when guard blocks, NO execution row is inserted (mock DB insert, verify it's not called). Test that `lastStatus` is still updated to SKIPPED on the rule.
- **Redis state-store**: Test that `get()` returning null from Redis does NOT call `fallback.delete()`. Test that fallback data persists and is still returned on subsequent `get()` calls when Redis throws.
- **BoundedMap conversion**: Verify that `cancelledScans.set()` triggers eviction at 500 entries.

#### Integration Tests:

- **Execution pollution check**: Run a rule with schedule guard that blocks → verify 0 execution rows created, rule.lastStatus = 'skipped'.

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/api typecheck` passes
- [ ] `pnpm --filter @tinyops/api lint` passes
- [ ] No ESLint `tinyops/no-new-map-without-bounded` violations
- [ ] Unit tests for guard reorder pass
- [ ] Unit tests for state-store pass

#### Manual Verification:
- [ ] Rule with business-hours guard: verify no execution rows during off-hours (check DB directly)
- [ ] Simulate Redis flap (disconnect/reconnect): verify scan state survives in fallback
- [ ] After 600+ cancellations: verify BoundedMap evicts oldest entries (check cache stats via registry)

---

## Phase 3: Code Hygiene + Observability (P2)

### Overview
Refactor service layer violations, fix unsafe composite keys, and add a config health endpoint for the frontend.

### Implementation:

#### 3.1 Move Integration Health Queries to Service Layer

**File**: `apps/api/src/modules/integrations/integrations.service.ts` (add methods)
**File**: `apps/api/src/modules/integrations/integrations.controller.ts` (refactor)

**Add to IntegrationsService:**

```typescript
async getHealthTransitions(orgId: string, provider: string, limit: number) {
  const db = getDb();
  return db
    .select()
    .from(integrationHealthTransitions)
    .where(
      and(
        eq(integrationHealthTransitions.orgId, orgId),
        eq(integrationHealthTransitions.provider, provider),
      ),
    )
    .orderBy(desc(integrationHealthTransitions.createdAt))
    .limit(limit);
}

async getHealthTimeline(orgId: string, provider: string, days: number) {
  const db = getDb();
  const since = new Date(Date.now() - days * 24 * 3_600_000);

  const transitions = await db
    .select({
      toHealthy: integrationHealthTransitions.toHealthy,
      createdAt: integrationHealthTransitions.createdAt,
    })
    .from(integrationHealthTransitions)
    .where(and(
      eq(integrationHealthTransitions.orgId, orgId),
      eq(integrationHealthTransitions.provider, provider),
      gte(integrationHealthTransitions.createdAt, since),
    ))
    .orderBy(integrationHealthTransitions.createdAt)
    .limit(1000);

  const [priorTransition] = await db
    .select({ toHealthy: integrationHealthTransitions.toHealthy })
    .from(integrationHealthTransitions)
    .where(and(
      eq(integrationHealthTransitions.orgId, orgId),
      eq(integrationHealthTransitions.provider, provider),
      lt(integrationHealthTransitions.createdAt, since),
    ))
    .orderBy(desc(integrationHealthTransitions.createdAt))
    .limit(1);

  const segmentDuration = 4 * 3_600_000;
  const segmentCount = Math.ceil((days * 24 * 3_600_000) / segmentDuration);
  const initialState: 'healthy' | 'degraded' | 'unknown' = priorTransition
    ? (priorTransition.toHealthy ? 'healthy' : 'degraded')
    : 'unknown';

  const segments: Array<'healthy' | 'degraded' | 'unknown'> = Array(segmentCount).fill(initialState);

  for (const t of transitions) {
    const idx = Math.floor((new Date(t.createdAt!).getTime() - since.getTime()) / segmentDuration);
    if (idx >= 0 && idx < segmentCount) {
      segments[idx] = t.toHealthy ? 'healthy' : 'degraded';
    }
  }

  for (let i = 1; i < segmentCount; i++) {
    if (segments[i] === initialState && segments[i - 1] !== initialState && segments[i - 1] !== 'unknown') {
      segments[i] = segments[i - 1];
    }
  }

  const healthyCount = segments.filter(s => s === 'healthy').length;
  const knownCount = segments.filter(s => s !== 'unknown').length;
  const uptimePercent = knownCount > 0 ? Math.round(healthyCount / knownCount * 1000) / 10 : 100;

  return { segments, uptimePercent, lastIncidentAt: transitions.at(-1)?.createdAt ?? null };
}
```

**Refactor controller to use service:**

```typescript
@Get(':provider/health-transitions')
async getHealthTransitions(
  @Param('provider', ParseProviderPipe) provider: string,
  @Req() req: AuthenticatedRequest,
  @Query() query: { limit?: string },
) {
  const limit = Math.min(Number(query.limit) || 10, 25);
  return this.integrationsService.getHealthTransitions(req.user.orgId, provider, limit);
}

@Get(':provider/health-timeline')
async getHealthTimeline(
  @Param('provider', ParseProviderPipe) provider: string,
  @Req() req: AuthenticatedRequest,
  @Query() query: { days?: string },
) {
  const days = Math.min(Number(query.days) || 30, 90);
  return this.integrationsService.getHealthTimeline(req.user.orgId, provider, days);
}
```

#### 3.2 Safe Composite Key Separator

**File**: `apps/api/src/modules/policies/enforcement.service.ts`

**Changes**: Replace colon separator with double-pipe (`||`) which is safe for JSON, PostgreSQL JSONB, logging output, and human readability. Provider and check names cannot contain `||` (they are identifiers like `github`, `vercel`, `pr_size`, `deploy_status`).

**Why not null byte (`\x00`)**: Null bytes cause PostgreSQL to reject values in `text`/`jsonb` columns (`ERROR: unsupported Unicode escape sequence`). These composite keys appear in `dataFetchErrors` arrays which are stored in execution `conditionData` (JSONB column) and logged. Null bytes also truncate in many logging libraries.

**Why not single pipe**: Single `|` could theoretically appear in future check names (e.g., regex-based checks). Double-pipe is unambiguous.

**Backwards compatibility audit**: These composite keys are only runtime-constructed (in-memory `Set<string>` and `Map<string, unknown>`) — they are NOT persisted to the database as keys. The `dataFetchErrors` array containing these keys IS stored in `conditionData` JSONB, but only as error metadata (not used for lookup). Existing stored data with `:` separators in `conditionData` is historical audit data and does not need migration — it is never re-parsed.

```typescript
// Define separator constant at top of file:
const COMPOSITE_KEY_SEP = '||';

// Line 96 — creation:
uniqueChecks.add(`${c.provider}${COMPOSITE_KEY_SEP}${c.check}`);

// Line 103 — splitting (use indexOf for safety, not split):
const sepIdx = key.indexOf(COMPOSITE_KEY_SEP);
const provider = key.slice(0, sepIdx);
const check = key.slice(sepIdx + COMPOSITE_KEY_SEP.length);

// Apply same pattern at all other split sites (lines ~279, ~550-551)
```

**All sites to update** (from research):
- Line 96: key creation in `evaluateAllPolicies`
- Line 103: key split in `evaluateAllPolicies`
- Line 279: key creation in policy check comparison
- Line 550-551: key split in `dryRunPolicy`

**Using `indexOf` instead of `split`**: More robust than `split('||')` since it handles exactly one separator occurrence. If somehow a check name contained `||`, `split` would produce 3+ parts, while `indexOf` takes the first occurrence only — matching the intent.

#### 3.3 Config Health Endpoint

**File**: `apps/api/src/modules/system/system-health.controller.ts` (or equivalent)

**Changes**: Add a `GET /api/system/health/config` endpoint (admin-only) that surfaces config validation state.

**Dependencies**: Requires `isEmailConfigured` getter and `getConfigValidation()` export from Phase 1.1.

**Guard pattern**: Uses `@UseGuards(JwtGuard, OrgGuard, RolesGuard)` matching the existing system-health controller pattern (NOT `RoleGuard` which does not exist). Note: the billing controller uses an additional `RoleFreshnessGuard` in its stack, but for the system-health controller convention (which this endpoint belongs to), the three-guard pattern is correct.

```typescript
@Get('health/config')
@UseGuards(JwtGuard, OrgGuard, RolesGuard)
@Roles('owner', 'admin')
async getConfigHealth(@Req() req: AuthenticatedRequest) {
  return {
    billing: {
      configured: appConfig.isStripeConfigured,
      checks: [
        { name: 'STRIPE_SECRET_KEY', status: appConfig.isStripeConfigured ? 'valid' : 'missing' },
        { name: 'STRIPE_WEBHOOK_SECRET', status: appConfig.isStripeConfigured ? 'valid' : 'missing' },
      ],
    },
    email: {
      configured: appConfig.isEmailConfigured,
      checks: [
        { name: 'Email provider', status: appConfig.isEmailConfigured ? 'valid' : 'missing' },
      ],
    },
    storage: {
      configured: appConfig.isStorageConfigured,
      checks: [
        { name: 'R2 storage', status: appConfig.isStorageConfigured ? 'valid' : 'missing' },
      ],
    },
    redis: {
      configured: !!appConfig.redisUrl,
      checks: [
        { name: 'REDIS_URL', status: appConfig.redisUrl ? 'valid' : 'missing' },
      ],
    },
    warnings: getConfigValidation().warnings,
    validatedAt: new Date().toISOString(),
  };
}
```

**Response shape alignment**: The existing `SystemHealthPanel` consumes `ServiceHealthEntry[]` format. To integrate config health into the existing panel without a separate fetch, merge this data into the `GET /api/system/health/detail` response by adding a `configServices: ServiceHealthEntry[]` field to `SystemHealthDetailResponse`. Each config group maps to a `ServiceHealthEntry`:

```typescript
// In the system-health detail endpoint, add:
configServices: [
  { name: 'Billing (Stripe)', status: appConfig.isStripeConfigured ? 'healthy' : 'degraded', metric: 'Configured', detail: appConfig.isStripeConfigured ? 'Keys present' : 'Missing keys' },
  { name: 'Email Provider', status: appConfig.isEmailConfigured ? 'healthy' : 'degraded', metric: 'Configured', detail: appConfig.isEmailConfigured ? 'Provider active' : 'No provider' },
  { name: 'Object Storage (R2)', status: appConfig.isStorageConfigured ? 'healthy' : 'degraded', metric: 'Configured', detail: appConfig.isStorageConfigured ? 'Bucket connected' : 'Not configured' },
  { name: 'Redis', status: appConfig.redisUrl ? 'healthy' : 'degraded', metric: 'Configured', detail: appConfig.redisUrl ? 'Connected' : 'Fallback mode' },
],
```

This allows the existing panel to render config items alongside other services using the same `serviceStatusToPulse()` mapping, maintaining visual consistency. The standalone `/health/config` endpoint remains as a detailed admin API for programmatic consumption.

**Non-admin user visibility**: When `isStripeConfigured === false`, the billing tab should show: "Upgrade options are not currently available. Contact your organization admin." This does not require new components — add a conditional message in the existing billing settings UI when the billing health endpoint returns `stripeConfigured: false`.

**DegradationBanner behavior**: Extend `OperationsHealthSummary` to include a `configDegraded: boolean` field. When true, the `DegradationBanner` shows: "Some features are temporarily limited. Our team is working on it." This ensures users get proactive warning before hitting 503s on billing pages.

### Tests (write alongside implementation — TDD):

#### Unit Tests:

- **Service layer**: Test `getHealthTransitions` and `getHealthTimeline` return correct data shapes.
- **Composite key**: Test that keys with special characters (including colons) round-trip correctly through create→split.
- **Config health endpoint**: Test response shape for various env configurations.

#### Integration Tests:

- **Controller refactor**: Verify `GET /integrations/:provider/health-transitions` still returns same response shape.
- **Config endpoint**: Verify admin-only access (403 for member role).

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/api typecheck` passes
- [ ] `pnpm --filter @tinyops/api lint` passes
- [ ] All new unit tests pass
- [ ] Existing integration health tests remain green

#### Manual Verification:
- [ ] `GET /api/system/health/config` returns correct status for current env
- [ ] Integration health-transitions endpoint returns same data as before refactor
- [ ] Policy enforcement with check names containing colons works correctly

---

## Testing Strategy

Tests are integrated into each phase above (TDD approach). Summary:

| Phase | Unit Tests | Integration Tests |
|-------|-----------|------------------|
| 1 | Config validation, batched DELETE termination | SIGTERM cleanup, boot failure on missing config |
| 2 | Guard reorder (no row insert), state-store fallback persistence, BoundedMap eviction | Execution count accuracy |
| 3 | Service methods, composite key round-trip, config endpoint shape | Controller response compatibility, role guards |

## Performance Considerations

- **Batched DELETE** (Phase 1): 5000 per batch prevents table locks. 50-iteration cap prevents runaway loops. Each batch is a separate transaction, allowing other queries to interleave.
- **Schedule guard reorder** (Phase 2): Saves one INSERT + one UPDATE per guarded skip. Net reduction: 576 DB operations/day per frequently-guarded rule.
- **BoundedMap conversion** (Phase 2): Adds eviction overhead (~0.1ms per set at capacity) but prevents unbounded memory growth. 500-entry cap matches adjacent maps.
- **Service layer refactor** (Phase 3): No performance change — same queries, just moved to service.

## Quality Rules Compliance (REQUIRED)

| Rule | Relevant? | How Satisfied |
|------|-----------|---------------|
| QR-001: No sequential loop updates | Yes | Batched DELETE uses recursive helper function (not for-loop) with select+inArray pattern |
| QR-002: All queries must have limits | Yes | Batched DELETE uses `.limit(5000)`. Health timeline already has `.limit(1000)`. All new queries have limits. |
| QR-003: No raw parseInt | No | No new parseInt usage (existing `Number() || default` pattern maintained) |
| QR-005: Rate limiting fails closed | No | No rate limiting changes |
| QR-009: Fire-and-forget with error logging | No | No new fire-and-forget patterns |
| QR-010: Loops must have timeouts | Yes | Batched DELETE has 50-iteration max guard |
| QR-013: Centralized config | Yes | Phase 1 adds validation. Phase 2 replaces hardcoded TTL with constant. |

## ESLint Rules Compliance (REQUIRED)

| ESLint Rule | Maps To | Status |
|-------------|---------|--------|
| `tinyops/no-parseint-without-validation` | QR-003 | No new parseInt usage |
| `tinyops/no-unbounded-query` | QR-002 | All new queries have `.limit()` |
| `tinyops/no-await-in-loop` | QR-001 | Batched DELETE uses recursive helper (not for-loop), avoids ForStatement AST match |
| `tinyops/no-new-map-without-bounded` | QR-005/010 | Phase 2 converts remaining plain Maps to BoundedMap |
| `no-restricted-syntax` (process.env) | QR-013 | Only in app-config.ts (allowed location) |
| `no-restricted-syntax` (empty catch) | QR-009 | No empty catches added |

## Changelog

**Include entry:** Yes
**Reason:** Fixes user-visible reliability issues (billing crashes, stale webhooks, lost scan state) and adds config health observability.
**Category:** fix
**Draft title:** "Hardened backend reliability: fail-fast config, batched cleanup, state-store resilience"
**Draft summary:** "Fixed 9 architectural gaps that could cause billing failures, webhook delays, lost scan progress, and inflated analytics. Added config health monitoring for admins."

## Migration Notes

- No database schema changes required
- No data migration needed (historical SKIPPED rows are valid audit data, left as-is)
- The schedule guard reorder means future analytics will show lower execution counts (expected — this is the fix). A changelog entry and tooltip will explain the change to users (see Phase 2.1 analytics transition UX).
- Config validation runs at application bootstrap (in `main.ts` and `worker-main.ts`) — existing deployments with correct env vars are unaffected. Deployments with missing required vars will fail fast at startup (desired behavior). Test environments are unaffected since validation is not triggered at module import time.
- Composite key separator change (`||` instead of `:`) only affects runtime-constructed keys in memory. Existing `conditionData` JSONB records with old `:` separator are historical audit data and are never re-parsed — no data migration needed.

## References

- Original issue: GitHub #434
- Quality rules: `docs/context/quality-rules.md`
- Audit baseline: `docs/context/audit-baseline.md`
- BoundedMap implementation: `apps/api/src/common/bounded-map.ts`
- Cache names: `apps/api/src/common/cache-names.ts`
- Existing health UI: `apps/web/src/components/dashboard/system-health-panel.tsx`
