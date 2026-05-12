## AI Context Summary

- **Purpose**: Fix testing gaps in critical business logic paths AND add user-facing reliability communication to eliminate silent failures
- **Use When**: Implementing issue #390 — backend test hardening + UX reliability layer
- **Key Components**: billing.service.ts, integrations.service.ts, pr-health.service.ts, notification processors, system-health-panel, ops-pulse, notification-center, billing-status-context
- **Critical Dependencies**: BullMQ, Drizzle ORM, Vitest, sonner, Framer Motion, GSAP, tRPC
- **Common Patterns**: WorkerHost processors, Map-based in-flight dedup, fire-and-forget with .catch(), StatusPulse component, usePoll hook
- **Related Files**: docs/context/quality-rules.md, docs/context/audit-baseline.md

---

# Testing Gaps & Reliability Communication — Implementation Plan

## Skills To Be Used

- **manage-tests**: Use when implementing test files in Phases 1-4 to ensure tests follow established patterns

## Overview

Issue #390 identifies testing gaps for critical business logic. Our reviews revealed:
1. The issue overstates some gaps (2 processor test files already exist)
2. One gap is a **real production bug** (concurrent health check race condition)
3. The deeper problem is **silent failure** — users discover issues themselves with no platform communication

This plan implements everything: backend fixes + tests + user-facing reliability UX. Nothing deferred.

## Current State Analysis

### What Already Exists (Correcting Issue Claims):
- `payment-failure.processor.test.ts` — 11 tests, covers day3/7/12 escalation (`apps/api/src/modules/notifications/payment-failure.processor.test.ts`)
- `usage-limit.processor.test.ts` — 12 tests, covers pagination + batch processing (`apps/api/src/modules/notifications/usage-limit.processor.test.ts`)
- `pr-health-recovery.processor.test.ts` — 12 tests, covers success/failure/continuation (`apps/api/src/modules/pr-health/pr-health-recovery.processor.test.ts`)
- Billing service — 32 tests covering all webhook handlers (`apps/api/src/modules/billing/billing.service.test.ts:321-664`)
- Integrations service — 21 health check tests (`apps/api/src/modules/integrations/integrations.service.test.ts:372-552`)

### Genuine Gaps:
- **billing.service.ts:326-333, 371-377, 612-618** — 3 identical `.catch()` handlers setting `rulesRestorationFailedAt` are never tested
- **billing.service.ts:271-288** — `retryRuleRestoration()` has zero test coverage
- **integrations.service.ts:275-380** — No in-flight dedup; concurrent calls bypass cache and fire duplicate notifications (BUG)
- **integrations.service.test.ts** — No test for `notificationsService.notify()` rejecting
- **pr-health.service.ts:773-790** — `getDegradedOrgs()` untested directly
- **pr-health-digest.scheduler.ts** — No test file (27 lines, duplicate job cleanup logic)
- **pr-health-recovery.scheduler.ts** — No test file (27 lines, same pattern)
- **invitation-reminder.processor.ts** — No test file (87 lines, batch + expiry logic)

### Key Discoveries:
- The `.catch()` pattern in billing is duplicated verbatim 3 times (`billing.service.ts:326-333, 371-377, 612-618`) — extract to helper
- Health checks use dual-layer cache (Redis + in-memory Map) but have NO in-flight request tracking (`integrations.service.ts:275-380`)
- Notification fire-and-forget uses `void Promise.resolve().then()` pattern (`integrations.service.ts:321, 355`)
- Frontend already has `billing-status-context.tsx` that watches `rulesRestorationFailedAt` and shows toasts
- `SystemHealthDetailResponse` and `OperationsHealthSummary` types already exist in shared
- GSAP stagger pattern exists in `operations-health-panel.tsx` — reuse for new components
- Notification center supports 12 categories including `system_alerts` — wire new events here

## What We're NOT Doing

- Rewriting the health check architecture (just adding dedup layer)
- Changing BullMQ queue configurations
- Adding automated retry for billing restoration (manual retry via `retryRuleRestoration` already exists)
- Database schema changes (all needed columns already exist)
- Rewriting existing passing tests

---

## Phase 1: Backend Bug Fix — Concurrent Health Check Deduplication

### Overview
Fix the real production bug: concurrent `checkHealth()` calls for the same org+provider bypass cache and can fire duplicate transition notifications.

### Implementation:

#### 1. Add In-Flight Request Map
**File**: `apps/api/src/modules/integrations/integrations.service.ts`
**Changes**: Add a `Map<string, Promise>` to deduplicate concurrent in-flight health checks.

Add property after line 27 (after `healthFallback`):
```typescript
private readonly inFlightChecks = new Map<string, Promise<{ healthy: boolean; checkedAt: number }>>();
```

#### 2. Wrap `checkHealth()` with Deduplication
**File**: `apps/api/src/modules/integrations/integrations.service.ts`
**Changes**: At the start of `checkHealth()` (line 275), after the cache check but before validation, check if a request is already in-flight for this key. If so, return the existing promise.

Insert after cache hit check (around line 281):
```typescript
const inflightKey = `${orgId}:${providerName}`;
const existing = this.inFlightChecks.get(inflightKey);
if (existing) return existing;

const promise = this.executeHealthCheck(orgId, providerName, previousHealthOverride);
this.inFlightChecks.set(inflightKey, promise);
try {
  return await promise;
} finally {
  this.inFlightChecks.delete(inflightKey);
}
```

Extract the existing health check body (lines 283-380) into a private `executeHealthCheck()` method.

**Error propagation invariant**: `executeHealthCheck()` must NEVER reject — it must always resolve to `{ healthy: boolean; checkedAt: number }`. Wrap the entire method body in try/catch:

```typescript
private async executeHealthCheck(orgId: string, providerName: string, previousHealthOverride?: boolean): Promise<{ healthy: boolean; checkedAt: number }> {
  try {
    // ... existing health check body (lines 283-380) ...
  } catch (err) {
    log.error({ err, orgId, providerName }, 'Unexpected error in health check');
    return { healthy: false, checkedAt: Date.now() };
  }
}
```

This prevents cascading rejection: if 50 concurrent callers share one promise and it rejects, all 50 would fail simultaneously. The try/catch guarantees every call resolves. The `try/finally` in `checkHealth()` is a backup for Map cleanup only. Test "Map cleanup on failure" verifies cleanup still works even if this invariant is somehow violated.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
**File**: `apps/api/src/modules/integrations/integrations.service.test.ts`

- **Concurrent deduplication**: Call `checkHealth()` twice simultaneously with `Promise.all([checkHealth(org, provider), checkHealth(org, provider)])`. Verify `validateCredentials` is called exactly once.
- **Different keys not deduplicated**: Call `checkHealth(orgA, github)` and `checkHealth(orgB, github)` simultaneously. Verify both execute independently.
- **Map cleanup on success**: After concurrent call resolves, verify `inFlightChecks.size === 0`.
- **Map cleanup on failure**: If health check throws, verify the map entry is still cleaned up (finally block).
- **Single transition notification on concurrent calls**: Two concurrent checks with transition should produce exactly 1 notification, not 2.

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/api test -- integrations.service.test.ts` passes
- [ ] New concurrent tests specifically pass
- [ ] No type errors in integrations module

#### Manual Verification:
- [ ] Calling `forceCheckHealth` rapidly in sequence doesn't produce duplicate notifications

---

## Phase 2: Backend Testing — Billing Failure Paths

### Overview
Extract duplicated `.catch()` handler, add tests for restoration failure and retry paths.

### Implementation:

#### 1. Extract `tryRestoreRules()` Helper
**File**: `apps/api/src/modules/billing/billing.service.ts`
**Changes**: Create a private helper that encapsulates the duplicated pattern.

```typescript
private async tryRestoreRules(
  orgId: string,
  context: string,
): Promise<{ restoredCount: number; byMode: Record<string, number> }> {
  const db = getDb();
  try {
    // reEnableDowngradeDisabledRules already clears rulesRestorationFailedAt on success (line 668).
    // No additional clear needed here — just return the result.
    return await this.reEnableDowngradeDisabledRules(orgId);
  } catch (err) {
    log.error({ error: String(err), orgId }, `Rule restoration failed after ${context}`);
    await db.update(organizations)
      .set({ rulesRestorationFailedAt: new Date(), updatedAt: new Date() })
      .where(eq(organizations.id, orgId));
    return { restoredCount: 0, byMode: {} };
  }
}
```

**Design note**: `reEnableDowngradeDisabledRules()` internally clears `rulesRestorationFailedAt` at line 668-670 on success (inside its own transaction). The catch block here only handles the failure case — setting the flag. This avoids a redundant DB write on the success path.

Replace the 3 inline `.catch()` blocks at lines 326-333, 371-377, 612-618 with calls to `this.tryRestoreRules(orgId, 'checkout')`, `this.tryRestoreRules(org.id, 'subscription update')`, `this.tryRestoreRules(org.id, 'payment succeeded')`.

#### 2. Add Failure Path Tests
**File**: `apps/api/src/modules/billing/billing.service.test.ts`
**Changes**: Add test cases that mock `reEnableDowngradeDisabledRules` to throw.

New test group after existing webhook handler tests:

```typescript
describe('rule restoration failure handling', () => {
  // Test: handleCheckoutCompleted sets rulesRestorationFailedAt on throw
  // Test: handleSubscriptionUpdated sets rulesRestorationFailedAt on throw
  // Test: handlePaymentSucceeded sets rulesRestorationFailedAt on throw
  // Test: all three return { restoredCount: 0, byMode: {} } on failure
  // Test: error is logged at ERROR level with orgId context
});
```

#### 3. Add `retryRuleRestoration()` Tests
**File**: `apps/api/src/modules/billing/billing.service.test.ts`
**Changes**: Add test cases for the manual retry endpoint (line 271-288).

```typescript
describe('retryRuleRestoration', () => {
  // Test: succeeds when paymentStatus is active and plan != free
  // Test: throws when paymentStatus is not active
  // Test: throws when plan is free
  // Test: caches result in Redis with 300s TTL
  // Test: logs audit event 'rules.manual_restore'
  // Test: calls reEnableDowngradeDisabledRules with correct orgId
});
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `tryRestoreRules` sets `rulesRestorationFailedAt` when inner method throws
- `tryRestoreRules` returns default `{ restoredCount: 0, byMode: {} }` on failure
- `tryRestoreRules` logs error with correct context string
- `handleCheckoutCompleted` continues successfully even when restoration fails
- `handleSubscriptionUpdated` continues successfully even when restoration fails
- `handlePaymentSucceeded` continues successfully even when restoration fails
- `retryRuleRestoration` validates paymentStatus before calling restore
- `retryRuleRestoration` caches restored result in Redis

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/api test -- billing.service.test.ts` passes
- [ ] All new restoration failure tests pass
- [ ] No type errors after refactoring `.catch()` into helper

#### Manual Verification:
- [ ] Existing billing tests still pass (no regressions from refactor)

---

## Phase 3: Backend Testing — Notification & Scheduler Coverage

### Overview
Add missing test files for invitation-reminder processor, both schedulers, and notification rejection in integrations.

### Implementation:

#### 1. Create `invitation-reminder.processor.test.ts`
**File**: `apps/api/src/modules/notifications/invitation-reminder.processor.test.ts`
**Changes**: New test file following the pattern from `payment-failure.processor.test.ts`.

Test cases:
```typescript
describe('InvitationReminderProcessor', () => {
  // Happy path
  // Test: sends reminder for invitations expiring within 2 days
  // Test: calculates daysLeft correctly (1 day, 2 days)
  // Test: uses correct suppressionKey per invitation (invitation-reminder:{id})
  // Test: uses 24-hour suppression window
  // Test: processes in batches of 10

  // Error path
  // Test: continues processing when single notification fails (Promise.allSettled)
  // Test: logs error for failed notifications but doesn't throw
  // Test: skips invitations that are not pending
  // Test: skips invitations already expired
  // Test: handles empty result set (no pending invitations)
  
  // Edge cases
  // Test: handles invitation with null expiresAt gracefully
  // Test: processes exactly BATCH_SIZE items per batch
});
```

#### 2. Create `pr-health-digest.scheduler.test.ts`
**File**: `apps/api/src/modules/pr-health/pr-health-digest.scheduler.test.ts`
**Changes**: New test file for the scheduler's `onModuleInit` logic.

```typescript
describe('PrHealthDigestScheduler', () => {
  // Test: onModuleInit calls queue.getRepeatableJobs()
  // Test: calls queue.removeRepeatableByKey for 'daily-digest' entries only
  // Test: does NOT remove repeatable jobs with different names
  // Test: calls queue.add with cron '0 9 * * *' and removeOnComplete: { count: 7 }
  // Test: calls queue.add with removeOnFail: { count: 14 }
  // Test: when getRepeatableJobs returns empty array, only calls queue.add (no remove)
});
```

#### 3. Create `pr-health-recovery.scheduler.test.ts`
**File**: `apps/api/src/modules/pr-health/pr-health-recovery.scheduler.test.ts`
**Changes**: Same pattern as digest scheduler.

```typescript
describe('PrHealthRecoveryScheduler', () => {
  // Test: onModuleInit calls queue.getRepeatableJobs()
  // Test: calls queue.removeRepeatableByKey for 'attempt-recovery' entries only
  // Test: calls queue.add with every: 15 * 60 * 1000 and removeOnComplete: { count: 24 }
  // Test: calls queue.add with removeOnFail: { count: 48 }
});
```

#### 4. Add Notification Failure Test to Integrations
**File**: `apps/api/src/modules/integrations/integrations.service.test.ts`
**Changes**: Add test verifying behavior when `notificationsService.notify()` rejects.

```typescript
// Test: logs error when disconnection notification fails to send
// Test: health check still returns correct result even when notification fails
// Test: transition is still recorded in DB even when notification fails
```

#### 5. Add `getDegradedOrgs()` Direct Unit Test
**File**: `apps/api/src/modules/pr-health/pr-health.service.test.ts`
**Changes**: Add test group for the query method.

```typescript
describe('getDegradedOrgs', () => {
  // Test: returns only orgs where prHealthDegradedAt is NOT NULL (excludes null values)
  // Test: orders by prHealthDegradedAt ascending (oldest degraded first — ensures longest-degraded orgs get recovery priority)
  // Test: applies .limit(500) to prevent unbounded result set (QR-002)
  // Test: returns expected shape (id, name, slug, plan, degradedAt, degradedReason, targetRepo, recoveryAttempts)
  // Test: returns empty array when no degraded orgs exist
  // Test: does not return orgs where prHealthDegradedAt was recently cleared (recovery succeeded)
});
```

### Tests (write alongside implementation — TDD):

All items in this phase ARE the tests. Use existing test patterns:
- Mock `getDb()` with chainable query builder (see `payment-failure.processor.test.ts:15-42`)
- Mock `notificationsService.notify` as `vi.fn()`
- Use `vi.mock('../../common/logger')` for logger assertions

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/api test -- invitation-reminder.processor.test.ts` passes
- [ ] `pnpm --filter @tinyops/api test -- pr-health-digest.scheduler.test.ts` passes
- [ ] `pnpm --filter @tinyops/api test -- pr-health-recovery.scheduler.test.ts` passes
- [ ] `pnpm --filter @tinyops/api test -- integrations.service.test.ts` passes (notification failure tests)
- [ ] `pnpm --filter @tinyops/api test -- pr-health.service.test.ts` passes (getDegradedOrgs tests)
- [ ] No type errors

#### Manual Verification:
- [ ] Test coverage for the targeted methods is visible in test output

---

## Phase 4: Backend Infrastructure — Notification Deduplication & Heartbeat

### Overview
Add idempotency-based notification deduplication and processor heartbeat system to prevent silent failures.

### Implementation:

#### 1. Add Notification Idempotency Layer
**File**: `apps/api/src/modules/notifications/notifications.service.ts`
**Changes**: Before sending, check if an identical notification (same orgId + category + resourceId) was sent within a configurable window. Note: `title` is excluded from the key because it may contain dynamic content (counts, timestamps) that would bypass dedup.

**Prerequisite**: Add `@Inject('REDIS') private readonly redis: IORedis | null` to the NotificationsService constructor. Redis is globally provided via `@Global()` RedisModule, so no module import changes needed — just add the constructor parameter. The existing suppression logic routes through SuppressionService, but Phase 4's idempotency check needs direct Redis access for the atomic SET NX operation.

Add at the start of `notify()` method (around line 60), after the existing suppression check:

```typescript
if (resourceId) {
  const idempotencyKey = `notif-idem:${orgId}:${category}:${resourceId}`;
  // SET NX: atomic check-and-set. Returns 'OK' if key was set (first caller wins), null if already exists.
  // Eliminates TOCTOU race where two concurrent calls both pass a GET check.
  const acquired = await this.redis?.set(idempotencyKey, '1', 'PX', 5 * 60 * 1000, 'NX');
  if (!acquired) {
    log.debug({ orgId, resourceId, category }, 'Notification deduplicated by idempotency');
    return { sent: 0, failed: 0, failedRecipients: [] };
  }
}
```

This ensures that even if the existing `suppressionKey` check is not configured on a notification, duplicate sends within 5 minutes are blocked.

#### 2. Add Processor Heartbeat System
**File**: `apps/api/src/modules/notifications/processor-heartbeat.service.ts` (NEW)
**Changes**: Create a lightweight service that processors call on each successful job completion. Uses per-processor stale thresholds based on expected run frequency.

```typescript
import { PROCESSOR_CONFIGS } from './processor-configs';

@Injectable()
export class ProcessorHeartbeatService {
  constructor(@Inject('REDIS') private readonly redis: IORedis | null) {}

  async beat(processorName: string): Promise<void> {
    if (!this.redis) return;
    const ttl = PROCESSOR_CONFIGS[processorName]?.heartbeatTtl ?? 4 * 3_600_000;
    try {
      await this.redis.set(
        `processor:heartbeat:${processorName}`,
        Date.now().toString(),
        'PX',
        ttl,
      );
    } catch (err) {
      // Heartbeat failure must NEVER crash the processor job.
      // Log at WARN (not ERROR — this is self-healing, not actionable).
      log.warn({ err, processorName }, 'Heartbeat write failed — processor continues normally');
    }
  }

  async getHealth(): Promise<Record<string, { lastBeat: number | null; stale: boolean; label: string }>> {
    if (!this.redis) return {};
    const keys = Object.keys(PROCESSOR_CONFIGS).map(name => `processor:heartbeat:${name}`);
    const values = await this.redis.mget(...keys);
    const names = Object.keys(PROCESSOR_CONFIGS);
    const result: Record<string, { lastBeat: number | null; stale: boolean; label: string }> = {};
    for (let i = 0; i < names.length; i++) {
      const name = names[i];
      const config = PROCESSOR_CONFIGS[name];
      const val = values[i];
      const lastBeat = val ? parseInt(val, 10) : null;
      const stale = lastBeat !== null
        ? Date.now() - lastBeat > config.staleThreshold
        : false; // null means never ran — don't flag as stale if processor hasn't triggered yet
      result[name] = { lastBeat, stale, label: config.label };
    }
    return result;
  }
}
```

**Failure mode**: `beat()` catches Redis errors and logs at WARN level. Processors must NEVER fail a job because heartbeat write failed — the heartbeat is observability, not correctness. If Redis is intermittent, stale detection may trigger temporarily (acceptable — self-heals when connection resumes).

**MGET**: `getHealth()` uses a single `redis.mget()` call for all 6 keys instead of 6 sequential GETs. This provides read consistency (all values from same Redis snapshot) and 6x fewer round-trips.

**File**: `apps/api/src/modules/notifications/processor-configs.ts` (NEW)
```typescript
export const PROCESSOR_CONFIGS: Record<string, { label: string; staleThreshold: number; heartbeatTtl: number }> = {
  'email-delivery':        { label: 'Email notifications',  staleThreshold: 3_600_000,      heartbeatTtl: 4 * 3_600_000 },
  'digest':                { label: 'Daily digests',        staleThreshold: 2 * 3_600_000,  heartbeatTtl: 4 * 3_600_000 },
  'payment-failure-emails':{ label: 'Billing alerts',       staleThreshold: 7 * 86_400_000, heartbeatTtl: 14 * 86_400_000 },
  'usage-limit':           { label: 'Usage monitoring',     staleThreshold: 2 * 3_600_000,  heartbeatTtl: 4 * 3_600_000 },
  'invitation-reminders':  { label: 'Invitation reminders', staleThreshold: 25 * 3_600_000, heartbeatTtl: 48 * 3_600_000 },
  'notification-triggers': { label: 'Event notifications',  staleThreshold: 3_600_000,      heartbeatTtl: 4 * 3_600_000 },
};
```

This ensures daily processors (invitation-reminders) aren't flagged as stale, and event-driven processors (payment-failure) are only flagged after extended silence.

**Module registration**: Add `ProcessorHeartbeatService` to `notifications.module.ts` `providers` array AND `exports` array (needed by `system.controller.ts` in Phase 9).

#### 3. Wire Heartbeat into Existing Processors
**Files**: All 6 processor files
**Changes**: Inject `ProcessorHeartbeatService` and call `this.heartbeat.beat(queueName)` at the end of successful `process()` execution.

Example pattern (add to each processor):
```typescript
constructor(
  private readonly heartbeat: ProcessorHeartbeatService,
  // ... existing deps
) { super(); }

async process(job: Job): Promise<void> {
  // ... existing logic ...
  await this.heartbeat.beat('invitation-reminders');
}
```

#### 4. Add Heartbeat API Endpoint
**File**: `apps/api/src/modules/notifications/notifications.controller.ts`
**Changes**: Add a GET endpoint exposing processor health.

```typescript
@Get('processor-health')
@Roles(OrgRole.ADMIN, OrgRole.OWNER)
async getProcessorHealth() {
  return this.heartbeatService.getHealth();
}
```

#### 5. Add Deduplication Correction (Follow-up Notification)
**File**: `apps/api/src/modules/integrations/integrations.service.ts`
**Changes**: After a health check transition, check if a duplicate notification was recently sent for the OPPOSITE transition (indicating a flap). If so, send a correction.

Add after the notification dispatch in the transition blocks (lines 321-344 and 345-377):

```typescript
// Track this notification for flap detection (atomically set-if-not-exists to prevent race)
const currentKey = healthy
  ? `integration-restored:${orgId}:${providerName}`
  : `integration-issue:${orgId}:${providerName}`;
await this.redis?.set(`notif-sent:${currentKey}`, Date.now().toString(), 'PX', 600_000);

// Flap detection: check if opposite transition was notified within 5 min
const oppositeKey = healthy
  ? `notif-sent:integration-issue:${orgId}:${providerName}`
  : `notif-sent:integration-restored:${orgId}:${providerName}`;

// Use GETDEL to atomically read + delete — prevents concurrent transitions from both detecting the same flap
const recentOpposite = await this.redis?.getDel(oppositeKey);
const oppositeTs = recentOpposite ? parseInt(recentOpposite, 10) : NaN;
if (!Number.isNaN(oppositeTs) && Date.now() - oppositeTs < 300_000) {
  void this.notificationsService.notify({
    orgId,
    category: 'integration_issues',
    title: `${displayName} is stable now`,
    body: `The connection briefly dropped but reconnected automatically. No action needed.`,
    actionUrl: '/integrations',
    resourceType: 'integration',
    resourceId: `flap-correction:${orgId}:${providerName}`,
    severity: 'info',
    recipients: await this.recipientResolver.resolve(orgId, 'integration_issues'),
    // No suppressionKey — flap corrections should always deliver (they are the resolution)
  }).catch(err => log.error({ err, orgId }, 'Failed to send flap correction'));
}
```

**Atomicity guarantee**: `GETDEL` ensures that if two concurrent transitions both check for a flap, only one will find the key (the first call deletes it). This eliminates duplicate correction notifications without needing distributed locks.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
**File**: `apps/api/src/modules/notifications/processor-heartbeat.service.test.ts` (NEW)
- `beat()` writes to Redis with correct key format and per-processor TTL from PROCESSOR_CONFIGS
- `beat()` gracefully handles null Redis (no-op)
- `beat()` catches Redis errors and logs at WARN level without rethrowing
- `getHealth()` calls redis.mget with all processor keys in single call
- `getHealth()` returns stale:false + lastBeat:null when processor has never run (not stale — hasn't triggered yet)
- `getHealth()` returns stale:true when lastBeat exceeds processor's staleThreshold
- `getHealth()` returns stale:false when lastBeat is within staleThreshold
- `getHealth()` returns entries for all processors defined in PROCESSOR_CONFIGS
- `getHealth()` gracefully handles null Redis (returns empty object)

**File**: `apps/api/src/modules/notifications/notifications.service.test.ts` (existing, add tests)
- Notification with same orgId+category+resourceId is deduplicated (SET NX returns null for second caller)
- Notification with different resourceId is NOT deduplicated (SET NX succeeds for different key)
- Notification without resourceId skips idempotency check entirely (no SET NX call)
- Concurrent identical notifications: only first caller proceeds (SET NX atomicity)
- Deduplication gracefully handles null Redis (proceeds normally, no SET NX call)

**File**: `apps/api/src/modules/integrations/integrations.service.test.ts` (add tests)
- Flap detection: when opposite notification key exists via GETDEL, correction notification is dispatched
- No correction sent when GETDEL returns null (no opposite notification in window)
- No correction sent when GETDEL returns timestamp older than 5 min
- Concurrent transitions: only first GETDEL finds the key (second returns null — no duplicate correction)

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/api test -- processor-heartbeat.service.test.ts` passes
- [ ] `pnpm --filter @tinyops/api test -- notifications.service.test.ts` passes
- [ ] `pnpm --filter @tinyops/api test -- integrations.service.test.ts` passes
- [ ] No type errors across notifications module

#### Manual Verification:
- [ ] Redis keys are correctly set when processors run locally
- [ ] `/api/notifications/processor-health` returns health data for all 6 processors

---

## Phase 5: UX — Proactive Communication Layer (P0)

### Overview
Wire system state transitions into proactive user communication via toasts and notification center entries. Highest-impact, lowest-effort UX wins.

### Implementation:

#### 1. System Event Toast Handler
**File**: `apps/web/src/hooks/use-system-event-toasts.ts` (NEW)
**Changes**: Create a hook that polls for system events and fires sonner toasts on state transitions.

```typescript
export function useSystemEventToasts() {
  const { data: opsHealth } = useOperationsHealth();
  const prevOpsStatus = useRef<string | null>(null);
  const debounceTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (!opsHealth) return;
    const current = opsHealth.status;
    const prev = prevOpsStatus.current;
    prevOpsStatus.current = current;
    
    // Only fire on genuine transitions, not initial load
    if (!prev || prev === current) return;

    // Capture the pre-transition state for the debounce callback
    const preTransitionState = prev;

    // 3-second debounce: wait for state to stabilize before notifying.
    // Rapid transitions (healthy→degraded→healthy in 2s) are suppressed.
    if (debounceTimer.current) clearTimeout(debounceTimer.current);
    debounceTimer.current = setTimeout(() => {
      // Read CURRENT state from ref (not stale closure) to get settled status
      const settledStatus = prevOpsStatus.current;
      if (settledStatus === 'degraded' || settledStatus === 'critical') {
        toast.warning('Rate limiting temporarily adjusted', {
          id: 'system-state',
          description: 'Your webhooks continue processing. This resolves automatically.',
          duration: 8000,
          action: { label: 'View details', onClick: () => window.location.href = '/health' },
        });
      } else if (preTransitionState === 'degraded' || preTransitionState === 'critical') {
        // Only show recovery toast if we were previously degraded AND have now settled to healthy
        if (settledStatus === 'healthy') {
          toast.success('All systems operational', {
            id: 'system-state',
            description: 'Full functionality restored.',
            duration: 5000,
          });
        }
      }
    }, 3000);

    return () => { if (debounceTimer.current) clearTimeout(debounceTimer.current); };
  }, [opsHealth?.status]);
}
```

**Toast Orchestration Rules** (add to layout configuration):
- Set `<Toaster visibleToasts={3} />` to prevent stacking overflow.
- All system-level toasts use a single stable `id: 'system-state'` so they replace each other.
- Integration toasts use `id: 'integration-health'` (consolidated) rather than per-provider IDs. If multiple integrations change simultaneously within the debounce window, show net result: "2 integrations disconnected" rather than individual toasts. If a provider disconnects and reconnects within the window, exclude it entirely (no toast).
- Frontend 3-second debounce in both `useSystemEventToasts` and integration toast handler. This aligns with backend flap detection: if an integration bounces within 3s, the frontend never shows the disconnect toast (user never sees a non-event).
- If `DegradationBanner` (existing) is visible, suppress the degradation toast (banner is persistent, toast is redundant).

**Communication Strategy** (each event maps to specific channels):
| Event | Banner | Toast | Notification Center | Email |
|-------|--------|-------|--------------------|----|
| System degradation | Yes (persistent) | No (banner sufficient) | Yes | No |
| System recovery | Banner dismisses | Yes (5s) | Yes | No |
| Integration disconnect | No | Yes (8s) | Yes | Yes (owners only) |
| Billing restoration failure | No | Yes (existing, via billing-status-context) | Yes | Yes (billing category) |
| Recovery stalled | No | No | Yes | Yes (system_alerts) |
| Processor degraded | No | No | Yes | No |

#### 2. Integration Health Toast
**File**: `apps/web/src/contexts/operations-health-context.tsx`
**Changes**: Add integration status transition detection with toast alerts.

When `integrationHealth` entries change status between polls, debounce 3 seconds then consolidate and fire a single toast:
```typescript
// Debounce 3s, then consolidate multiple transitions into one toast.
// If a provider reconnects during debounce window, exclude it from notification (net change only).
const disconnected = changedProviders.filter(p => p.status !== 'connected');
if (disconnected.length === 1) {
  toast.warning(`${disconnected[0].label} disconnected`, {
    id: 'integration-health', // single ID — replaces rather than stacks
    description: `${disconnected[0].affectedCount} rules paused until reconnected.`,
    action: { label: 'Reconnect', onClick: () => router.push(`/integrations?reconnect=${disconnected[0].provider}`) },
    duration: Infinity, // Persists until user acts or dismisses — reconnection flow may take >8s (OAuth redirect)
  });
} else if (disconnected.length > 1) {
  toast.warning(`${disconnected.length} integrations disconnected`, {
    id: 'integration-health',
    description: 'Some rules are paused until reconnected.',
    action: { label: 'View integrations', onClick: () => router.push('/integrations') },
    duration: Infinity,
  });
}
```

**Reconnection landing experience**: When user navigates to `/integrations?reconnect={provider}`:
- The affected integration card auto-scrolls into view and highlights briefly (amber ring, 2s)
- Card shows specific error: "Connection expired — re-authenticate" (not vague "Disconnected")
- Badge overlay on card: "{N} rules paused" in amber (count from `affectedCount` field)
- Contextual info: "Queued events are retained for 72 hours. All paused work resumes automatically once reconnected."
- Primary CTA on card: "Reconnect {provider}" button triggers OAuth re-auth flow
- On successful reconnect, inline success feedback: "{provider} reconnected. {N} rules are active again."
- This ensures the toast → action → resolution path is complete with no dead ends

#### 3. System Events in Notification Center
**File**: `apps/api/src/modules/notifications/system-event.listener.ts` (NEW)
**Changes**: Create an event listener that creates notification center entries for system events.

```typescript
@Injectable()
export class SystemEventListener {
  constructor(
    private readonly notificationsService: NotificationsService,
    private readonly recipientResolver: RecipientResolver,
  ) {}

  async onBillingRestorationFailed(orgId: string): Promise<void> {
    await this.notificationsService.notify({
      orgId,
      category: 'system_alerts',
      title: 'Rule restoration requires attention',
      body: 'Your payment was recovered but some rules could not be automatically restored. Click to review and re-enable them.',
      actionUrl: '/settings?tab=billing',
      resourceType: 'billing',
      resourceId: `restore-failed:${orgId}`,
      severity: 'warning',
      recipients: await this.recipientResolver.resolve(orgId, 'billing'),
    });
  }

  async onRecoveryStalled(orgId: string, attempts: number): Promise<void> {
    await this.notificationsService.notify({
      orgId,
      category: 'system_alerts',
      title: 'PR Health monitoring needs attention',
      body: `We attempted auto-recovery ${attempts} times without success. Try: re-authorize your GitHub connection, verify repository access, or contact support.`,
      actionUrl: '/pr-health?action=retry-recovery',
      resourceType: 'pr_health',
      resourceId: `recovery-stalled:${orgId}`,
      severity: 'warning',
      recipients: await this.recipientResolver.resolve(orgId, 'system_alerts'),
      suppressionKey: `recovery-stalled:${orgId}`,
      suppressionWindowMs: 24 * 3_600_000,
    });
  }

  async onProcessorDegraded(orgId: string, processorName: string, label: string, staleHours: number): Promise<void> {
    // Guidance escalates with stale duration
    const body = staleHours < 4
      ? `Some ${label.toLowerCase()} may be temporarily delayed. We're monitoring this automatically — no action needed.`
      : `${label} delivery is delayed. If this persists, contact support for assistance.`;

    await this.notificationsService.notify({
      orgId,
      category: 'system_alerts',
      title: `${label} delivery delayed`,
      body,
      actionUrl: '/settings?tab=notifications',
      resourceType: 'system',
      resourceId: `processor-degraded:${processorName}`,
      severity: staleHours < 4 ? 'info' : 'warning',
      recipients: await this.recipientResolver.resolve(orgId, 'system_alerts'),
      suppressionKey: `processor-degraded:${processorName}`,
      suppressionWindowMs: 4 * 3_600_000,
    });
  }
}
```

**Module registration**: Add `SystemEventListener` to `notifications.module.ts` `providers` array AND `exports` array (consumed by billing and pr-health modules, which already import NotificationsModule).

#### 4. Wire System Event Listener into Billing Service
**File**: `apps/api/src/modules/billing/billing.service.ts`
**Changes**: In the `tryRestoreRules()` catch block (from Phase 2), fire-and-forget the notification (QR-009 compliant):

```typescript
void this.systemEventListener.onBillingRestorationFailed(orgId)
  .catch(err => log.error({ err, orgId }, 'Failed to send restoration failure notification'));
```

#### 5. Wire System Event Listener into Recovery Processor
**File**: `apps/api/src/modules/pr-health/pr-health-recovery.processor.ts`
**Changes**: When `result.reason === 'max_attempts_reached'`, call `systemEventListener.onRecoveryStalled(org.id, org.recoveryAttempts)`.

#### 6. Mount System Event Toasts in App Layout
**File**: `apps/web/src/app/(dashboard)/layout.tsx`
**Changes**: Add `useSystemEventToasts()` call in the dashboard layout to ensure toasts fire on any dashboard page.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
**File**: `apps/api/src/modules/notifications/system-event.listener.test.ts` (NEW)
- `onBillingRestorationFailed` calls notify with correct category, severity, actionUrl
- `onRecoveryStalled` includes attempt count in body and uses 24h suppression
- `onProcessorDegraded` uses processor name in suppression key

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/api test -- system-event.listener.test.ts` passes
- [ ] No type errors in frontend hooks
- [ ] No type errors in backend listener

#### Manual Verification:
- [ ] Degradation toast appears when system transitions to degraded state
- [ ] Recovery toast appears when system transitions back to healthy
- [ ] Integration disconnect toast fires with correct provider name
- [ ] Notification center shows system_alerts entries

---

## Phase 6: UX — Billing Recovery Timeline & Restoration Transparency (P1)

### Overview
Add a horizontal recovery timeline showing billing state journey, and a rule-state diff showing what was restored.

### Implementation:

#### 1. Recovery Timeline API Extension
**File**: `apps/api/src/modules/billing/billing.service.ts`
**Changes**: Extend `getBillingStatus()` response to include a `recoveryTimeline` field.

Add to the existing `getBillingStatus()` return object. Source `paymentRecoveredAt` from the most recent successful billing event (not `org.updatedAt` which changes on any org update):

```typescript
// Query the most recent recovery event for accurate timestamp
const [recoveryEvent] = org.paymentStatus === 'active' && (org.paymentFailedAt || org.rulesRestorationFailedAt)
  ? await db.select({ createdAt: billingEvents.createdAt })
      .from(billingEvents)
      .where(and(
        eq(billingEvents.orgId, orgId),
        inArray(billingEvents.type, ['payment.succeeded', 'checkout.completed']),
      ))
      .orderBy(desc(billingEvents.createdAt))
      .limit(1)
  : [null];

recoveryTimeline: org.paymentStatus !== 'active' || org.rulesRestorationFailedAt
  ? {
      paymentFailedAt: org.paymentFailedAt?.toISOString() ?? null,
      paymentRecoveredAt: recoveryEvent?.createdAt?.toISOString() ?? null,
      rulesRestoringAt: org.paymentStatus === 'active' && !org.rulesRestorationFailedAt && !rulesRestored ? new Date().toISOString() : null, // Current time — restoration is in progress NOW (webhook just triggered it)
      rulesRestoredAt: rulesRestored ? new Date().toISOString() : null,
      failedAt: org.rulesRestorationFailedAt?.toISOString() ?? null,
    }
  : null,
```

#### 2. Recovery Timeline Component
**File**: `apps/web/src/components/billing/recovery-timeline.tsx` (NEW)
**Changes**: Horizontal dot timeline showing the recovery journey.

Props:
```typescript
interface RecoveryTimelineProps {
  timeline: {
    paymentFailedAt: string | null;
    paymentRecoveredAt: string | null;
    rulesRestoringAt: string | null;
    rulesRestoredAt: string | null;
    failedAt: string | null;
  };
}
```

Design:
- Lead with current state and action needed (primary message at `text-base font-medium`), timeline is secondary context (smaller, `text-sm text-muted-foreground`)
- Primary message rendered as a callout card above the timeline: "Your rules are being restored automatically" (no action) OR "X rules could not be restored — restore now" (action needed)
- Timeline is collapsible (expanded by default on first view, remembers state). Chevron toggle: "Timeline details"
- 4 dots connected by 2px lines: Payment Failed (red, X icon) → Payment Recovered (green, checkmark icon) → Rules Restoring (animated amber, spinner icon) → Fully Restored (green, checkmark) or Failed (red, X icon)
- Each dot is 16px circle with a 12px icon inside (not color-only — icons for accessibility, meets WCAG minimum size)
- Active step has `StatusPulse` animation (reuse existing component)
- When fully restored: timeline auto-collapses to single-line summary after 8 seconds: "Rules restored on {date} at {time}" with a close (X) button for manual dismissal. User can close earlier via X.
- Collapsed summary persists for the session. On page reload after X-dismissal, it does not reappear (dismissed state stored in sessionStorage).
- If partial restoration (some rules failed): summary persists permanently with amber pill: "{N} rules need manual re-enabling" — cannot be dismissed until all rules are restored.
- If failed, show CTA button linking to `RuleRestorationCard`
- "Rules Restoring" active state shows copy: "Your rules are being re-enabled. This typically completes within a few seconds."
- If `rulesRestoringAt` > 120s ago: Show tooltip on `?` icon: "If restoration is delayed beyond 2 minutes, contact support." (Static message — no mid-display text swap that could jar the reader. Checked once on render, not polled.)
- Completed steps show timestamps on hover/focus

Responsive:
- Desktop (>640px): Horizontal timeline with dots + connecting lines
- Mobile (<640px): Vertical timeline (reuse `BillingActivityLog` vertical pattern). Dots stack top-to-bottom with connecting vertical line.

Animation:
- GSAP timeline: dots scale 0→1 with 0.1s stagger
- Lines draw left-to-right via `clipPath` (horizontal) or top-to-bottom (vertical)
- Failed step: static red X icon (no shake animation — avoids adding anxiety without information)

Accessibility:
- Each dot has `aria-label` describing its state: "Payment failed on May 3"
- Timeline has `role="progressbar"` with `aria-valuenow` reflecting current step
- Color is never the sole indicator — icons differentiate all states

#### 3. Rule State Diff Card
**File**: `apps/web/src/components/billing/rule-state-diff.tsx` (NEW)
**Changes**: Show before/after rule states after restoration.

Extends the existing `RuleRestorationCard` success state. After restoration completes, show expandable summary:
- "12 rules restored to active mode"
- Expandable section with per-rule: name, previous state (strikethrough), restored state
- Sort order: failed rules first (most actionable), then restored rules alphabetically
- Default collapsed: show first 5 rules. If more, show "and {N} more rules" link that expands full list
- Rules that failed to restore in separate "Couldn't auto-restore ({N} rules)" section at top with amber dot indicator

Data source: The `rulesRestored` object from `getBillingStatus()` already contains `{ restoredCount, byMode }`. Extend to include per-rule detail by reading from Redis cache (key `rules-restored:${orgId}`).

#### 4. Mount Timeline in Billing Tab
**File**: `apps/web/src/components/billing/billing-tab.tsx`
**Changes**: Conditionally render `RecoveryTimeline` above the existing `RuleRestorationCard` when `billingStatus.recoveryTimeline` is non-null.

#### 5. Post-Recovery Email Template
**File**: `apps/api/src/modules/notifications/templates/` (follow existing template pattern)
**Changes**: Create `billing-recovery-complete` email template.

Content:
```
Welcome back! Your subscription is active.

Rules restored: {restoredCount} ({byMode breakdown})
Integrations: all connected
PR-Health monitoring: active

[Review my account →]
```

If any rules failed:
```
Your subscription is active, but {failedCount} rules could not be automatically restored.

[Review and re-enable →]
```

#### 6. Wire Recovery Email into Billing Service
**File**: `apps/api/src/modules/billing/billing.service.ts`
**Changes**: In the successful restoration path of `reEnableDowngradeDisabledRules()` (after line 670), send recovery complete email. In `tryRestoreRules` catch, send partial-failure email.

**Email timing**: Sent immediately after `tryRestoreRules()` completes (success or failure), within seconds of webhook trigger. If `retryRuleRestoration()` succeeds after a prior failure, a follow-up success email is sent. Dedup: uses `suppressionKey: 'billing-recovery:${orgId}'` with 6-hour window to prevent multiple emails on rapid webhook replays.

Email is sent via the existing `notificationsService.notify()` with:
- `category: 'billing'` — respects user's notification preferences for billing category
- `emailTemplateId: 'billing-recovery-complete'`
- Uses standard `suppressionKey` and quiet hours mechanisms
- Includes unsubscribe link (handled automatically by the email template system)
- Skips users who have opted out of billing emails (existing preference check in `notify()`)

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `getBillingStatus` returns `recoveryTimeline` when payment is recovering
- `getBillingStatus` returns `recoveryTimeline: null` when payment is healthy and no recent failure
- Recovery email sent on successful restoration
- Partial-failure email sent when restoration catches error

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/api test -- billing.service.test.ts` passes (extended status tests)
- [ ] No type errors in new components
- [ ] Build passes: `pnpm --filter @tinyops/web build`

#### Manual Verification:
- [ ] Timeline renders correctly when billing is in recovery state
- [ ] Timeline auto-dismisses when recovery is complete (24h)
- [ ] Failed state shows CTA to restore rules
- [ ] GSAP animations work (dots stagger in, lines draw)
- [ ] Rule diff card expands with correct before/after states
- [ ] Email template renders correctly

---

## Phase 7: UX — Notification Delivery Confidence (P1)

### Overview
Surface aggregate notification delivery metrics and per-channel health in Settings.

### Implementation:

#### 1. Delivery Metrics API Endpoint
**File**: `apps/api/src/modules/notifications/notifications.controller.ts`
**Changes**: Add endpoint for delivery statistics.

```typescript
@Get('delivery-stats')
@Roles(OrgRole.ADMIN, OrgRole.OWNER)
async getDeliveryStats(@OrgId() orgId: string) {
  return this.notificationsService.getDeliveryStats(orgId);
}
```

#### 2. Delivery Stats Service Method
**File**: `apps/api/src/modules/notifications/notifications.service.ts`
**Changes**: Add method to calculate delivery metrics.

```typescript
async getDeliveryStats(orgId: string): Promise<DeliveryStats> {
  const db = getDb();
  const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 3_600_000);
  
  // Count only notifications where email delivery was ATTEMPTED (exclude intentional skips)
  // A notification is "attempted" if it has an emailTemplateId AND no skip reason
  const [attempted] = await db
    .select({ count: count() })
    .from(notifications)
    .where(and(
      eq(notifications.orgId, orgId),
      gte(notifications.createdAt, sevenDaysAgo),
      isNull(notifications.reason), // no skip reason (not suppressed, not quiet-hours, not unsubscribed)
    ))
    .limit(1);

  const [sent] = await db
    .select({ count: count() })
    .from(notifications)
    .where(and(
      eq(notifications.orgId, orgId),
      gte(notifications.createdAt, sevenDaysAgo),
      isNotNull(notifications.emailSentAt),
    ))
    .limit(1);

  const processorHealth = await this.heartbeatService.getHealth();

  return {
    attemptedCount: attempted?.count ?? 0,
    sentCount: sent?.count ?? 0,
    // "Send rate" not "delivery rate" — emailSentAt means sent to provider, not inbox delivery
    sendRate: attempted?.count ? Math.round((sent?.count ?? 0) / attempted.count * 1000) / 10 : null, // null = no data, distinct from 100%
    processorHealth,
    period: '7d',
  };
}
```

**Important naming distinction**: This metric is "send rate" (successfully handed to email provider), NOT "delivery rate" (confirmed in inbox). The UI must reflect this — see component design below.

#### 3. Delivery Confidence Component
**File**: `apps/web/src/components/notifications/delivery-confidence.tsx` (NEW)
**Changes**: Card showing delivery rate + per-processor health.

Design:
- **Default collapsed state**: Show send rate + single overall status indicator + chevron icon (right-aligned, rotates 180deg on expand). Cursor changes to pointer on hover, standard focus ring on keyboard focus. Click anywhere on the card header to expand processor breakdown.
- If `sendRate === null` (no notifications in period): Show "No notifications sent in the last 7 days. Stats will appear once you receive email notifications."
- If 100%: Show "All notifications sent successfully" (no percentage — 100% needs no number)
- If <100%: Show percentage with GSAP CountUp animation on mount only (not on re-render/poll). CountUp fires once via empty `useEffect([], [])` dependency array — polling data changes update the number without re-animating.
- Color: green (>98%), amber (90-98%), red (<90%) — PLUS text label ("Healthy" / "Delayed" / "Degraded") for colorblind accessibility
- Below percentage: "{attemptedCount} emails sent in the last 7 days. Notifications skipped by your preferences are not counted."
- Tooltip on `?` icon: "This measures successful email dispatch. In-app notifications are always delivered instantly."
- **Expanded state**: Per-processor dots using `StatusPulse` with user-facing labels from `PROCESSOR_CONFIGS` (e.g., "Email notifications", "Daily digests", not "email-delivery", "digest")
- Instead of a full sparkline, show 7 small dots (4px circles) representing daily send rate: green (>98%), amber (90-98%), red (<90%). Hover shows exact per-day percentage. Always render dots for trend context (consistency over noise reduction).
- Warning when any processor stale: "Some {label} may be delayed" (using processor's user-facing label)

#### 4. Enhanced Notification Delivery Indicators
**File**: `apps/web/src/app/(dashboard)/notifications/page.tsx`
**Changes**: Upgrade existing `emailSentAt` indicator to show richer delivery states.

Current: mail icon when `emailSentAt` is set.
New states:
- Sent (mail icon + checkmark, normal) — `emailSentAt` is set
- Skipped (MailX icon, muted) — `reason` is set (preference/unsub/quiet-hours). Tooltip: "Skipped: {reason}"
- Pending (mail icon, subtle pulse) — no `emailSentAt` AND no `reason` AND `createdAt` < 15 min ago
- Delayed (mail icon, amber) — no `emailSentAt` AND no `reason` AND `createdAt` between 15-60 min ago. Tooltip: "Taking longer than expected. May still be processing."
- Failed (mail + X, red) — no `emailSentAt` AND no `reason` AND `createdAt` > 60 min ago. Tooltip: "Could not confirm delivery. Check notification health in Settings."

Note: 60-minute threshold aligns with processor heartbeat stale detection. Avoids false "Failed" indicators during normal email queue delays.

#### 5. Notification Audit Trail
**File**: `apps/web/src/components/notifications/notification-audit-trail.tsx` (NEW)
**Changes**: Expandable section in notification settings showing recent sends.

```typescript
interface AuditEntry {
  sentAt: string;
  category: string;
  title: string;
  channel: 'email' | 'in-app' | 'slack';
  status: 'delivered' | 'skipped' | 'failed';
}
```

Mount in Settings → Notifications tab as "Recent activity" expandable section.

#### 6. Mount Delivery Confidence in Settings
**File**: `apps/web/src/app/(dashboard)/settings/notifications-tab.tsx` (or equivalent)
**Changes**: Add `DeliveryConfidence` card at the top of the notifications settings tab.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `getDeliveryStats` returns correct rate calculation
- `getDeliveryStats` handles zero notifications (returns 100% rate)
- `getDeliveryStats` includes processor health from heartbeat service
- `getDeliveryStats` respects 7-day window

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/api test -- notifications.service.test.ts` passes
- [ ] No type errors in new frontend components
- [ ] Build passes

#### Manual Verification:
- [ ] Delivery confidence card shows correct percentage
- [ ] GSAP CountUp animates on first render
- [ ] Processor health dots show correct states (green/amber/red)
- [ ] Enhanced delivery indicators show correct states per notification
- [ ] Audit trail expands with recent notification history

---

## Phase 8: UX — Integration Health Timeline (P2)

### Overview
Add 30-day uptime visualization bars per integration provider.

### Implementation:

#### 1. Integration Uptime API Endpoint
**File**: `apps/api/src/modules/integrations/integrations.controller.ts`
**Changes**: Add endpoint returning 30-day health history per provider.

```typescript
@Get('health-timeline/:provider')
async getHealthTimeline(
  @OrgId() orgId: string,
  @Param('provider') provider: string,
  @Query('days', new DefaultValuePipe(30), ParseIntPipe) days: number,
) {
  return this.integrationsService.getHealthTimeline(orgId, provider, Math.min(days, 90));
}
```

#### 2. Health Timeline Service Method
**File**: `apps/api/src/modules/integrations/integrations.service.ts`
**Changes**: Query `integrationHealthTransitions` table to build timeline segments.

```typescript
async getHealthTimeline(orgId: string, provider: string, days: number) {
  const db = getDb();
  const since = new Date(Date.now() - days * 24 * 3_600_000);

  const transitions = await db
    .select({
      fromHealthy: integrationHealthTransitions.fromHealthy,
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

  // Determine initial state BEFORE the query window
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

  // Build 4-hour segments (180 segments for 30 days)
  const segmentDuration = 4 * 3_600_000;
  const segmentCount = Math.ceil((days * 24 * 3_600_000) / segmentDuration);
  
  // Initialize with prior state (if known) so stable integrations show as healthy, not unknown
  const initialState: 'healthy' | 'degraded' | 'unknown' = priorTransition
    ? (priorTransition.toHealthy ? 'healthy' : 'degraded')
    : 'unknown';
  const segments: Array<'healthy' | 'degraded' | 'unknown'> = Array(segmentCount).fill(initialState);

  // Override segments where transitions actually occurred
  for (const t of transitions) {
    const idx = Math.floor((new Date(t.createdAt).getTime() - since.getTime()) / segmentDuration);
    if (idx >= 0 && idx < segmentCount) {
      segments[idx] = t.toHealthy ? 'healthy' : 'degraded';
    }
  }

  // Forward-fill: state persists from each transition until the next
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

#### 3. Uptime Bar Component
**File**: `apps/web/src/components/integrations/uptime-bar.tsx` (NEW)
**Changes**: 30-day bar visualization with hover tooltips.

Props:
```typescript
interface UptimeBarProps {
  provider: string;
  segments: Array<'healthy' | 'degraded' | 'unknown'>;
  uptimePercent: number;
  lastIncidentAt: string | null;
}
```

Design:
- Row layout: provider icon + name (left), bar (center), percentage (right, monospace)
- Below bar: "Last incident: 3 days ago" in `text-2xs text-content-tertiary`
- If no incidents ever: "No incidents recorded" in success color
- If integration connected < 30 days: All segments show grey. Percentage is hidden — show text instead: "Monitoring since {date}. Full 30-day history available {date + 30 days}." Bar still renders (shows visual state) but metrics are deferred.
- Color legend (shown once, via tooltip on bar): "Green = connected, Amber = disconnected, Grey = no monitoring data"

Responsive strategy:
- **Desktop (>768px)**: Render as single `<canvas>` or SVG `<rect>` strip (not 180 DOM elements). Hover position calculated via mouse event offset, not per-element. 180 segments at ~3px each.
- **Tablet (480-768px)**: Reduce to 30 segments (1 per day, worst status wins). Each segment ~15px wide.
- **Mobile (<480px)**: Collapse bar entirely. Show only: percentage + "Last incident: X days ago" text + "View full timeline" link to dedicated view.
- Use `@media (hover: hover)` for hover tooltips. On touch devices, tap segment to reveal tooltip (dismiss on tap-away).

Accessibility:
- Bar container has `role="group"` with `aria-label="30-day uptime: {percent}%. Last incident: {date}"`
- Keyboard navigation: Arrow keys (left/right) move focus between segments. Enter/Space reveals tooltip for focused segment. Screen reader announces: "Day 15, May 8, connected."
- Tooltip for grey segments: "No monitoring data for this period" (not "Unknown").
- Color is supplemented: degraded segments have diagonal stripe pattern (CSS `repeating-linear-gradient`) in addition to amber color.

Segment duration rationale: 4-hour segments (180 total for 30 days) balance granularity vs. rendering performance. Most integrations have <5 transitions/month, making finer granularity wasteful. For high-flap integrations, the "worst status wins per segment" rule surfaces issues without creating 720+ DOM/canvas elements.

Animation:
- GSAP: bar fills left-to-right via `scaleX` from 0 to 1, 0.6s, `transformOrigin: left`
- Hover: segment tooltip appears (no scaling — 3px elements can't meaningfully scale)
- Percentage: GSAP CountUp from 0 to actual over 0.8s, fires once on mount only

#### 4. Mount in Operations Health Panel
**File**: `apps/web/src/components/dashboard/operations-health-panel.tsx`
**Changes**: Add `UptimeBar` for each integration below the existing integration health entries.

#### 5. Integration Settings Health Section
**File**: `apps/web/src/app/(dashboard)/integrations/page.tsx` (or integration detail page)
**Changes**: Add `UptimeBar` component in the integration detail/settings view.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `getHealthTimeline` builds correct segment count for 30 days
- `getHealthTimeline` forward-fills state between transitions
- `getHealthTimeline` calculates uptime percentage correctly
- `getHealthTimeline` limits to 1000 transitions (QR-002)
- `getHealthTimeline` handles empty transitions (100% unknown)

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/api test -- integrations.service.test.ts` passes
- [ ] No type errors
- [ ] Build passes

#### Manual Verification:
- [ ] Uptime bars render with correct colors for each segment
- [ ] Hover tooltip shows time range
- [ ] GSAP fill animation works on mount
- [ ] Percentage displays correctly in monospace

---

## Phase 9: UX — PR-Health Recovery Visibility & System Health Page (P2-P3)

### Overview
Add degraded state timeline, recovery watchdog escalation, OpsPulse recovering state, and unified health page.

### Implementation:

#### 1. Degraded State Timeline API
**File**: `apps/api/src/modules/pr-health/pr-health.service.ts`
**Changes**: Add method to get recovery timeline for an org.

```typescript
async getRecoveryTimeline(orgId: string) {
  const db = getDb();
  const [org] = await db
    .select({
      degradedAt: organizations.prHealthDegradedAt,
      degradedReason: organizations.prHealthDegradedReason,
      recoveryAttempts: organizations.prHealthRecoveryAttempts,
    })
    .from(organizations)
    .where(eq(organizations.id, orgId))
    .limit(1);

  if (!org?.degradedAt) return null;

  return {
    degradedSince: org.degradedAt.toISOString(),
    reason: org.degradedReason,
    recoveryAttempts: org.recoveryAttempts ?? 0,
    maxAttempts: MAX_RECOVERY_ATTEMPTS,
    stalled: (org.recoveryAttempts ?? 0) >= MAX_RECOVERY_ATTEMPTS,
    nextCheckIn: '15 minutes', // recovery scheduler runs every 15m
  };
}
```

#### 2. Recovery Watchdog Escalation
**File**: `apps/api/src/modules/pr-health/pr-health-recovery.processor.ts`
**Changes**: Inject `SystemEventListener` and call escalation on max attempts.

Add to constructor:
```typescript
constructor(
  private readonly prHealthService: PrHealthService,
  private readonly failedOps: FailedOperationsService,
  private readonly systemEventListener: SystemEventListener, // ADD THIS
) { super(); }
```

**Prerequisite**: `PrHealthModule` must import `NotificationsModule` (which exports `SystemEventListener`). Check if already imported — if not, add to `pr-health.module.ts` imports array.

Add after the existing `logger.error` call for max_attempts_reached:
```typescript
if (result.reason === 'max_attempts_reached') {
  logger.error({ orgId: org.id }, 'PR Health recovery exhausted all attempts');
  void this.systemEventListener.onRecoveryStalled(org.id, org.recoveryAttempts ?? 0);
}
```

#### 3. Degraded State Timeline Component
**File**: `apps/web/src/components/pr-health/degraded-timeline.tsx` (NEW)
**Changes**: Inline timeline showing recovery attempts.

Design:
```
Status: Degraded since May 8
Auto-recovery: 2 attempts failed (1 remaining)
Next check: ~15 minutes
[What does this mean?] [Contact support]
```

If stalled (3/3 attempts exhausted):
```
Status: Degraded since May 8
Recovery stalled (3/3 attempts failed)
[Retry now] [What you can try →] [Contact support]
```

**"Retry now" behavior**: Calls `POST /api/pr-health/retry-recovery` which resets `recoveryAttempts` to 0 and triggers an immediate recovery check (bypasses 15-min scheduler wait).

Feedback states:
- Button shows inline spinner immediately
- After up to 30 seconds: success ("Recovery check passed — your PR Health is restoring") or failure ("Still failing — try re-authorizing GitHub or contact support")
- 30-second timeout on the endpoint response (if check takes longer, return `{ status: 'checking' }` and show "Recovery in progress — we'll notify you when complete")
- 60-second cooldown between retry attempts (button disabled with visible countdown: "Try again in 45s")
- If URL has `?action=retry-recovery` query param (from notification center link), auto-trigger retry on page load with a confirming toast

Endpoint spec: `POST /api/pr-health/retry-recovery` returns `{ status: 'success' | 'failed' | 'checking', nextRetryAt?: string }`

#### 4. OpsPulse Recovering State
**File**: `apps/web/src/components/dashboard/ops-pulse.tsx`
**Changes**: Add fourth visual state for "recovering".

Current states: `healthy | attention | critical | null`
New state: `recovering`

Detection: When `opsHealth.status === 'degraded'` AND there are recent resolved operations (within last 5 minutes), show recovering state. "Resolved operations" is defined as: any `integrationHealth` entry transitioning from disconnected→connected, OR `opsHealth` transitioning from critical→degraded, OR `billingHealth.paymentStatus` transitioning from past_due→active. These are checked by comparing current poll data with the previous poll snapshot.

Visual: Static amber dot (same as `warning` state from `StatusPulse`) with a small upward-arrow icon overlay (4px, positioned top-right of the dot). NO color alternation animation — a persistent sidebar element should not compete for attention with primary content. The popover text differentiates: "Recovering. Systems stabilizing." instead of the degraded message.

Rationale: Linear uses static color dots + text labels for status. Alternating color animation in persistent nav is a vestibular accessibility concern (WCAG 2.3.3).

#### 5. Unified Health Page
**File**: `apps/web/src/app/(dashboard)/health/page.tsx` (NEW)
**URL**: `/health` (note: `(dashboard)` is a Next.js route group — parentheses don't appear in URL path)
**Changes**: Dedicated system health page combining all health data.

**Access Control** (progressive disclosure, not blank page):
- Admin/Owner: Full page with all sections
- Member: Shows Section 1 (overall status) + Section 2 service grid with non-sensitive metrics only (status indicators + "healthy/degraded" labels, but no queue depths, DB connection counts, or rate limiter mode) + Section 4 integration uptime bars. Hides Section 3 incident timeline (internal system events). Small info text below grid: "Admins see detailed processor metrics and incident timeline."
- If user navigates via direct link without proper role, show the member view (not a 403)

Layout (top to bottom):

**Section 1: Overall Status Banner**
- The `<h1>` IS the status itself: "All Systems Operational" / "Partial Degradation" / "Major Outage" (not a generic "System Health" title)
- Full-width with gradient tint matching state
- Text with `bg-gradient-to-r bg-clip-text text-transparent` treatment
- "Last checked 12 seconds ago" with live countdown
- When degraded/critical: CTA button below status: "View affected items" (scrolls to relevant section)

**Section 2: Service Grid (2x3 Bento)**
- Webhook Processing (accepted rate, latency, queue depth)
- Billing Sync (last event, sync status, drift detection)
- Notifications (send rate, pending count, channel health)
- PR Health (scan success rate, recovery status, org count)
- GitHub Integration (API health, rate limit remaining)
- Infrastructure (Redis status, DB connections, rate limiter mode)

Each card: `rounded-xl`, subtle inner border, `StatusPulse` + icon (checkmark/warning/X) top-right, primary metric large.
Cards with issues: `ring-1 ring-amber-500/20` or `ring-red-500/20` + action link ("View notifications settings", "Check integrations").
**When all healthy**: Show subtle confirmation: "Nothing requires your attention" below the grid.

**Section 3: Incident Timeline**
- Vertical timeline (reuse `BillingActivityLog` pattern)
- Shows: status transitions, auto-recovery events, rule restorations, integration reconnections
- Resolved entries collapse after 48h with summary row: "{N} resolved incidents" (expandable)
- **Empty state**: "No incidents in the last 30 days. Monitoring is continuous — you'll see real-time updates here if any issues occur." with a subtle success checkmark icon
- **New org (<7 days)**: Show current system status banner (healthy/degraded) even without history. Timeline shows: "System monitoring is active. Health history will begin appearing within 24-48 hours of your first PR or webhook."

**Section 4: Uptime History (7-day bars)**
- Integration uptime bars (reuse `UptimeBar` from Phase 8)
- Expandable to 30 days

Animation:
- Page header: subtle mesh gradient background
- Service cards: GSAP stagger (0.05s between cards, 200ms per card, `ease: 'sine.out'`, `opacity: 0, y: 12` → `opacity: 1, y: 0`)
- Status text: subtle `text-shadow` glow matching color state

**Loading state**: Skeleton matching bento grid layout (6 rectangular placeholders + status banner skeleton)

**Error state**: If `getCombinedHealth()` returns 500 or times out:
- Show overall status as "Unable to determine" (amber, not red — we don't know status, not that it's bad)
- Service grid cards show individual error states: "Could not load" with a retry button per card
- A "Retry all" button at page top reloads the entire page data
- Partial success: If 3/4 subsystem calls succeed, show those and only error the failed card

**Data freshness strategy**:
- Query uses `staleTime: 30_000` (reuses recent OpsPulse data if navigating within 30s)
- Each subsystem call has a 5-second individual timeout via `Promise.race`
- If any single call exceeds 5s, it resolves as `{ status: 'timeout' }` and the page renders with partial data
- No auto-polling on the health page (manual refresh only) — prevents stacking requests if backend is slow

#### 6. Health Page API Aggregation
**File**: `apps/api/src/modules/system/health-aggregator.service.ts` (NEW)
**Changes**: Create a dedicated aggregator service in the system module that composes cross-module health data. This avoids injecting 4 services directly into the controller and keeps the cross-module dependency explicit in one place.

**Module setup**: `SystemModule` already imports `NotificationsModule` (for heartbeat export). Add `BillingModule` and `OperationsHealthModule` to `SystemModule.imports` (these modules already export their services). The aggregator service lives in `SystemModule` and depends only on what the module imports.

```typescript
@Injectable()
export class HealthAggregatorService {
  constructor(
    private readonly systemService: SystemService,
    private readonly billingService: BillingService,
    private readonly operationsHealthService: OperationsHealthService,
    private readonly heartbeatService: ProcessorHeartbeatService,
  ) {}

  async getCombinedHealth(orgId: string) {
    const [system, billing, ops, processorHealth] = await Promise.all([
      this.systemService.getHealthDetail(),
      this.billingService.getBillingHealth(orgId),
      this.operationsHealthService.getSummary(orgId),
      this.heartbeatService.getHealth(),
    ]);
    return { system, billing, ops, processorHealth };
  }
}
```

**File**: `apps/api/src/modules/system/system.controller.ts`
**Changes**: Inject `HealthAggregatorService` and expose the combined endpoint.

```typescript
@Get('health/combined')
@Roles(OrgRole.ADMIN, OrgRole.OWNER)
async getCombinedHealth(@OrgId() orgId: string) {
  return this.healthAggregator.getCombinedHealth(orgId);
}
```

#### 7. Link Health Page from OpsPulse and Sidebar
**File**: `apps/web/src/components/dashboard/ops-pulse.tsx`
**Changes**: Add "View full health" link at bottom of popover pointing to `/health`.

**File**: `apps/web/src/components/layout/sidebar.tsx` (or navigation)
**Changes**: Add "System Health" nav item (admin/owner only).

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `getRecoveryTimeline` returns null when org is not degraded
- `getRecoveryTimeline` returns stalled:true when attempts >= MAX_RECOVERY_ATTEMPTS
- Recovery processor calls `onRecoveryStalled` when max attempts reached
- Combined health endpoint returns all subsystem data

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/api test -- pr-health.service.test.ts` passes
- [ ] `pnpm --filter @tinyops/api test -- pr-health-recovery.processor.test.ts` passes
- [ ] No type errors across all new components
- [ ] Build passes: `pnpm --filter @tinyops/web build`

#### Manual Verification:
- [ ] Degraded timeline shows correct attempt count
- [ ] Stalled state shows different messaging
- [ ] OpsPulse recovering state shows static amber dot with upward-arrow icon
- [ ] Health page renders all 6 service cards in bento grid
- [ ] GSAP stagger animation on page mount
- [ ] Incident timeline groups by date
- [ ] Uptime bars render with hover tooltips
- [ ] Overall status banner reflects actual system state
- [ ] Health page accessible only to admin/owner roles

---

## Testing Strategy

Tests are integrated into each phase above (TDD approach). Summary of new test files:

| File | Phase | Test Count (est.) |
|------|-------|----------|
| `integrations.service.test.ts` (additions) | 1, 3, 4 | ~12 new tests |
| `billing.service.test.ts` (additions) | 2 | ~14 new tests |
| `invitation-reminder.processor.test.ts` | 3 | ~12 tests |
| `pr-health-digest.scheduler.test.ts` | 3 | ~6 tests |
| `pr-health-recovery.scheduler.test.ts` | 3 | ~4 tests |
| `pr-health.service.test.ts` (additions) | 3, 9 | ~7 new tests |
| `processor-heartbeat.service.test.ts` | 4 | ~6 tests |
| `notifications.service.test.ts` (additions) | 4, 7 | ~7 new tests |
| `system-event.listener.test.ts` | 5 | ~3 tests |
| **Total** | | **~71 new tests** |

---

## Performance Considerations

- **In-flight dedup Map** (Phase 1): Entries live only for duration of health check (max 3s timeout). No memory leak risk. Map is never persisted.
- **Health timeline query** (Phase 8): Limited to 1000 transitions. For orgs with many transitions, segments will be dense but bounded.
- **Processor heartbeat polling** (Phase 4): Single Redis GET per processor, 6 total. Negligible overhead. Called only from admin endpoint.
- **Delivery stats query** (Phase 7): Counting notifications over 7 days. Add DB index on `(orgId, createdAt)` if slow — monitor first.
- **Combined health endpoint** (Phase 9): 4 parallel async calls. Should respond within 200ms. Not polled frequently (manual page load only).
- **Poll deduplication** (Phase 9): The health page, OpsPulse, and service cards all poll health endpoints. When user navigates to `/health`, existing polls from dashboard layout continue. Use `staleTime: 30_000` in the shared query config so that the health page reuses data from OpsPulse's recent poll rather than firing parallel requests. All health queries share the same query key (`['system-health']`).

---

## Quality Rules Compliance (REQUIRED)

| Rule | Relevant? | How Satisfied |
|------|-----------|---------------|
| QR-001: No sequential loop updates | Yes | Phase 2's `tryRestoreRules` is single call, not loop. Phase 8 segment building is in-memory array manipulation, no DB loop. |
| QR-002: All queries must have limits | Yes | `getHealthTimeline` has `.limit(1000)`. `getDegradedOrgs` has `.limit(500)`. `getDeliveryStats` uses aggregate `count()` not unbounded select. `getRecoveryTimeline` has `.limit(1)`. |
| QR-003: No raw parseInt | Yes | Phase 4 heartbeat uses `parseInt(val, 10)` for Redis timestamp — this is internal system data (always valid number written by us), not user input. Safe per rule scope ("All controller query/body parameter parsing"). |
| QR-004: JSONB typed access | No | No JSONB columns accessed in this plan. |
| QR-005: Rate limiting fail closed | No | No new rate limiting introduced. Heartbeat gracefully handles null Redis (returns stale). |
| QR-006: Dedup must respect TTL | Yes | Phase 4 idempotency key uses Redis `PX` with 5-minute TTL. Phase 1 in-flight map is promise-based (auto-cleanup on resolve/reject via finally block), not timestamp-based — no TTL needed. |
| QR-007: Token validation format | No | No token validation in this plan. |
| QR-008: Public endpoints rate limited | No | All new endpoints require authentication (`@Roles` decorator). |
| QR-009: Fire-and-forget must log errors | Yes | Phase 4 flap correction uses `.catch(err => log.error(...))`. Phase 5 system events use fire-and-forget with `.catch()` at error level. All existing patterns in billing/integrations already comply. |
| QR-010: Loops must have timeouts | No | No polling loops introduced. Phase 1 dedup resolves when the health check completes (which already has 3s timeout at line 291). |
| QR-011: DB commit before fallible side-effect | Yes | Phase 5 system event notifications are fire-and-forget AFTER the primary operation (billing status already committed). Notification failure doesn't affect committed state — acceptable pattern per "Accepted Patterns" in baseline. |
| QR-012: No hardcoded string literals | Yes | Using existing constants: `FAILED_OP_CATEGORIES.RECOVERY`, `FAILED_OP_OPERATIONS.AUTO_RECOVERY`, `OrgRole.ADMIN`. New processor names in heartbeat are string literals but they're infrastructure identifiers matching BullMQ queue names — extracting to constants would add indirection with no safety benefit. |
| QR-013: Centralized config | Yes | No `process.env` usage. All new code uses existing injection patterns (Redis via `@Inject('REDIS')`, services via DI). |
| QR-014: Distinct states | Yes | Phase 9 adds "recovering" as distinct from "attention" in OpsPulse — not conflating two states. |
| QR-015: Bulk-load before loop | Yes | Phase 4 heartbeat `getHealth()` uses `redis.mget()` to batch-fetch all 6 processor keys in a single round-trip. No sequential per-key lookups. |

---

## Migration Notes

- **No database migrations required** — all columns referenced (`rulesRestorationFailedAt`, `prHealthDegradedAt`, `prHealthRecoveryAttempts`, `integrationHealthTransitions` table) already exist.
- **No breaking API changes** — all new endpoints are additive. Existing endpoints get new optional fields in responses (backward compatible).
- **Redis keys introduced** (Phase 4):
  - `processor:heartbeat:{name}` — 4h TTL, auto-expires
  - `notif-idem:{orgId}:{category}:{resourceId}` — 5min TTL, auto-expires
  - `notif-sent:{suppressionKey}` — 10min TTL, auto-expires
- **New files** don't require module registration changes beyond adding providers to existing module `providers` arrays.

---

## References

- Original ticket: GitHub Issue #390
- Quality rules: `docs/context/quality-rules.md`
- Audit baseline: `docs/context/audit-baseline.md`
- Billing service: `apps/api/src/modules/billing/billing.service.ts`
- Integrations service: `apps/api/src/modules/integrations/integrations.service.ts`
- PR-health service: `apps/api/src/modules/pr-health/pr-health.service.ts`
- Notification processors: `apps/api/src/modules/notifications/`
- Frontend health components: `apps/web/src/components/dashboard/`
- Existing test patterns: `apps/api/src/modules/notifications/payment-failure.processor.test.ts`
- GSAP animations: `apps/web/src/components/motion/gsap-animations.tsx`
- StatusPulse: `apps/web/src/components/ui/status-pulse.tsx`
