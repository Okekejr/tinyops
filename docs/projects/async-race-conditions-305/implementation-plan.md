## AI Context Summary

- **Purpose**: Fix three async race conditions: health check duplicate notifications, semaphore indefinite blocking, and DB-before-scheduler commit ordering
- **Use When**: Implementing fix for issue #305
- **Key Components**: integrations.service.ts, org-scan.service.ts, rules.service.ts, rules.controller.ts, rule detail page, rules list page, use-pr-scan-polling.ts
- **Critical Dependencies**: BullMQ (for scheduler retries), notification suppression system
- **Common Patterns**: Notification suppression key for dedup, Promise.race for timeouts, warnings array pattern from rules.create()
- **Related Files**: docs/context/quality-rules.md (QR-009, QR-010, QR-011), scheduler-retry.processor.ts, notification-trigger.processor.ts

# Async Race Conditions & Missing Timeouts — Implementation Plan

## Skills To Be Used

- **manage-tests**: Use when implementing test files for Phases 1-5

## Overview

Fix three confirmed bugs in the integrations and rules modules:

1. **Health check duplicate notifications** — "reconnected" notification has no suppression key, allowing duplicates from concurrent health checks
2. **Semaphore indefinite blocking** — `waitForSlot()` polls forever with no timeout escape, blocking org scans permanently
3. **Rule setMode/update commits DB before scheduler** — returns success even when scheduler registration fails, leaving users with phantom "live" rules

All three violate documented quality rules (QR-009, QR-010, QR-011) and were identified in the deep backend audit on 2026-05-05.

## Current State Analysis

### Key Discoveries:

- `integrations.service.ts:287` — "disconnected" notification has `suppressionKey` + 1hr window, but "reconnected" at line 302 has **none**
- `integrations.service.ts:289,310` — Fire-and-forget catches use `log.warn` instead of `log.error` (violates QR-009)
- `org-scan.service.ts:241-252` — `waitForSlot()` is a recursive `setTimeout(check, 50)` with no timeout (violates QR-010)
- `org-scan.service.ts:210` — `SCAN_TIMEOUT = 60_000` only gates new repos starting, not in-flight waits
- `org-scan.service.ts:31` — `inProgress` Map has no cleanup timer; leaks if `executeScan` never settles
- `rules.service.ts:268-272` — DB commit before scheduler call in `setMode()` (violates QR-011)
- `rules.service.ts:174-191` — `update()` has the **same QR-011 pattern** — DB commit, then scheduler, returns without warnings
- `rules.service.ts:294` — returns `updated` regardless of scheduler failure — no warnings array
- `rules.controller.ts:288` — `setState` endpoint returns `toRuleResponse(result)` without warnings
- `rules.controller.ts:238-239` — `toggle` endpoint also calls `setMode()` but doesn't extract warnings
- `rules.service.ts:69-77` — `create()` already has the correct warnings pattern to follow
- `rules.service.ts:513` — `scheduleRetryRegistration` catch uses `logger.warn` (violates QR-009)
- `scheduler-retry.processor.ts:39-44` — Retry exhaustion already fires `scheduler_registration_failed` notification via trigger queue
- Frontend `page.tsx:369-378` — `applyModeChange` does optimistic update, never checks for warnings in response
- Frontend `page.tsx:780-804` — Detail page already has banners for `registration_failed` and `pending_registration`
- Rules list page has no scheduler status indicators at all
- The suppression service (`suppression.service.ts:35`) already uses Redis `SET NX` internally — adding a separate lock around notifications would be redundant

### Timeout Hierarchy (constants rationale):

```
SLOT_TIMEOUT (15s) < SCAN_TIMEOUT (60s) < HARD_SCAN_TIMEOUT (90s) < ZOMBIE_CLEANUP_MS (180s)
```

- **SLOT_TIMEOUT (15s)**: Per-repo wait for concurrency slot. 15s is generous — a healthy batch of 5 repos finishes in 2-5s each. If a slot isn't free in 15s, something is stuck.
- **SCAN_TIMEOUT (60s)**: Existing constant. Gates new repos from starting. Ensures partial results rather than indefinite growth.
- **HARD_SCAN_TIMEOUT (90s)**: Overall Promise.race deadline. 30s buffer above SCAN_TIMEOUT allows in-flight repos to complete after new work stops.
- **ZOMBIE_CLEANUP_MS (180s)**: Safety net for leaks. Double the hard timeout ensures cleanup only catches truly abandoned entries.

### Pre-existing limitations (documented, not fixed here):

1. The semaphore check-and-increment (`if (semaphore.active < maxConcurrency) { semaphore.active++ }`) is not truly atomic. While JavaScript is single-threaded, two async calls can both read the condition as true in the same microtask before either increments. The batch size (5) matches maxConcurrency (5), limiting practical overflow. This is acceptable for this fix but noted for future hardening.

2. The `partialReason` variable is shared across concurrent `scanRepo` calls in the same batch. If two repos in the same batch both timeout simultaneously, the last writer wins for `partialReason`. This is cosmetic — both messages are valid and the `partial = true` flag is the important signal. Not worth adding synchronization for a display string.

## What We're NOT Doing

- Rewriting the entire health check caching system (cache architecture is sound)
- Adding a separate Redis lock for health transitions (the suppression key via `suppression.service.ts` already uses SET NX internally — adding another lock is redundant complexity)
- Adding a full "stabilization window" requiring multiple consecutive healthy checks (over-engineering — suppression key solves the immediate duplicate problem)
- Building a frontend notification grouping/dedup system (the backend suppression key prevents duplicates at source)
- Adding a heartbeat sparkline visualization (separate enhancement, not a bug fix)
- Adding "Run in background" escape hatch for scans (the frontend already handles stall detection and hard timeouts)
- Handling `removeRuleJob` failures on disable (existing behavior — the scheduler processor checks `rule.enabled` before executing, so an orphaned job for a disabled rule is harmless)

## Implementation Approach

Fix each bug in isolation with minimal blast radius. Each phase is independently shippable and testable. Priority order matches severity:

1. **Phase 1** — Semaphore timeout (highest severity: blocks scans permanently)
2. **Phase 2** — Health check suppression + QR-009 fixes (user-facing spam)
3. **Phase 3** — Rule setMode/update/toggle warnings (silent trust erosion)
4. **Phase 4** — Frontend: scanner cancel, rule warnings, list page indicators
5. **Phase 5** — Retroactive audit for pre-existing broken rules

---

## Phase 1: Semaphore Timeout & Scan Hardening

### Overview
Add timeout to `waitForSlot()`, add hard overall timeout to `executeScan()` with proper timer cleanup, and add a cleanup interval for `inProgress` map leaks with proper lifecycle management.

### Implementation:

#### 1. Add timeout to `waitForSlot()`
**File**: `apps/api/src/modules/integrations/org-scan.service.ts:241-252`
**Changes**: Replace unbounded polling with timeout-aware version

```typescript
const SLOT_TIMEOUT = 15_000;

const waitForSlot = () =>
  new Promise<void>((resolve, reject) => {
    const start = Date.now();
    const check = () => {
      if (semaphore.active < semaphore.maxConcurrency) {
        semaphore.active++;
        resolve();
      } else if (Date.now() - start > SLOT_TIMEOUT) {
        reject(new Error('Slot acquisition timeout'));
      } else {
        setTimeout(check, 50);
      }
    };
    check();
  });
```

#### 2. Wrap `executeScan()` in hard overall timeout with timer cleanup
**File**: `apps/api/src/modules/integrations/org-scan.service.ts:129`
**Changes**: Add Promise.race around the scan execution in `startScan()`, store and clear the timer handle

```typescript
private static readonly HARD_SCAN_TIMEOUT = 90_000;

// In startScan(), replace the existing this.executeScan(orgId) chain:
let hardTimeoutTimer: ReturnType<typeof setTimeout> | undefined;
const scanPromise = this.executeScan(orgId);
const timeoutPromise = new Promise<never>((_, reject) => {
  hardTimeoutTimer = setTimeout(
    () => reject(new Error('Scan hard timeout exceeded')),
    OrgScanService.HARD_SCAN_TIMEOUT,
  );
});

Promise.race([scanPromise, timeoutPromise])
  .then(async (result) => {
    await this.scanResultCache.set(orgId, { result, expiresAt: Date.now() + 10 * 60 * 1000 });
    await this.scanState.set(orgId, {
      scanId: orgId,
      status: 'completed',
      phase: 'complete',
      progress: null,
      result,
      completedAt: Date.now(),
    });
  })
  .catch(async (err) => {
    await this.scanState.set(orgId, {
      scanId: orgId,
      status: 'failed',
      phase: 'failed',
      progress: null,
      error: err.message ?? 'Scan failed',
      completedAt: Date.now(),
    });
  })
  .finally(() => {
    clearTimeout(hardTimeoutTimer);
    this.inProgress.delete(orgId);
    this.scanStartTimes.delete(orgId);
    this.cancelledScans.delete(orgId);
  });
```

#### 3. Handle slot timeout gracefully in `scanRepo`
**File**: `apps/api/src/modules/integrations/org-scan.service.ts:277`
**Changes**: Wrap `await waitForSlot()` in try-catch, mark partial on timeout. Use user-friendly message.

```typescript
try {
  await waitForSlot();
} catch {
  partial = true;
  partialReason = `Some repositories could not be scanned in time. ${reposScanned} of ${allRepos.length} completed successfully.`;
  return;
}
```

#### 4. Add secondary cancellation check after slot acquisition
**File**: `apps/api/src/modules/integrations/org-scan.service.ts` (inside `scanRepo`, after `waitForSlot`)
**Changes**: Check cancellation flag after acquiring the slot and before making API calls

```typescript
await waitForSlot();
try {
  // Check cancellation after slot acquired (before expensive API calls)
  if (this.cancelledScans.has(orgId)) {
    partial = true;
    partialReason = `Scan cancelled. ${reposScanned} of ${allRepos.length} repos completed.`;
    return;
  }
  // ... existing API calls ...
} finally {
  releaseSlot();
}
```

#### 5. Add `inProgress` map cleanup timer with proper lifecycle
**File**: `apps/api/src/modules/integrations/org-scan.service.ts`
**Changes**: Add a safety net that clears zombie entries. Store the interval handle and clear it in `onModuleDestroy()`.

```typescript
private static readonly ZOMBIE_CLEANUP_MS = 180_000;
private scanStartTimes = new Map<string, number>();
private cleanupIntervalHandle?: ReturnType<typeof setInterval>;

// Call from constructor:
private startCleanupInterval(): void {
  this.cleanupIntervalHandle = setInterval(() => {
    const now = Date.now();
    for (const [orgId, startedAt] of this.scanStartTimes) {
      if (now - startedAt > OrgScanService.ZOMBIE_CLEANUP_MS) {
        this.inProgress.delete(orgId);
        this.scanStartTimes.delete(orgId);
        log.error({ orgId, elapsed: now - startedAt }, 'Cleaned up zombie scan entry');
      }
    }
  }, 60_000);
}

// Update onModuleDestroy:
onModuleDestroy(): void {
  if (this.cleanupIntervalHandle) clearInterval(this.cleanupIntervalHandle);
  this.scanResultCache.clear();
  this.scanState.clear();
  this.inProgress.clear();
}
```

In `startScan()`, track start time:
```typescript
this.scanStartTimes.set(orgId, Date.now());
```

#### 6. Add `startedAt` to scan state + zombie detection with cleanup in `getScanState`
**File**: `apps/api/src/modules/integrations/org-scan.service.ts`
**Changes**: Include `startedAt` in the OrgScanState interface. When `getScanState()` detects a zombie, clean it up immediately (not just report failed).

Add to `OrgScanState` interface:
```typescript
startedAt?: number;
```

In `startScan()`, include `startedAt: Date.now()` in the initial state.

In `getScanState()`:
```typescript
// After checking inProgress Map:
const activeState = this.inProgress.get(orgId);
if (activeState) {
  const startedAt = this.scanStartTimes.get(orgId);
  if (startedAt && Date.now() - startedAt > OrgScanService.ZOMBIE_CLEANUP_MS) {
    // Zombie detected — clean up immediately and report failed
    this.inProgress.delete(orgId);
    this.scanStartTimes.delete(orgId);
    return {
      scanId: orgId,
      status: 'failed',
      phase: 'failed',
      progress: activeState.progress,
      error: 'Scan timed out. You can start a new scan.',
    };
  }
  return {
    scanId: orgId,
    status: 'running',
    phase: activeState.phase,
    progress: activeState.progress,
  };
}
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `waitForSlot` resolves immediately when slot available
- `waitForSlot` rejects with 'Slot acquisition timeout' after SLOT_TIMEOUT when all slots occupied
- `executeScan` marks partial with user-friendly message when slot timeout occurs
- Hard scan timeout triggers failure state in Redis
- Hard timeout timer is cleared on normal completion (no open handles)
- `inProgress` map cleaned up after zombie timeout
- `getScanState` returns `failed` AND cleans up for zombie scans
- `getScanState` returns `running` for non-zombie active scans
- Cleanup interval is cleared on module destroy (no leaked handles)
- Cancellation check after slot acquisition prevents unnecessary API calls

#### Integration Tests:
- Full scan with one stalled API call completes as partial (not hang)
- Concurrent scans with full semaphore timeout gracefully
- Scan state transitions correctly through running → partial → completed

### Success Criteria:

#### Automated Verification:
- [ ] All new unit tests pass
- [ ] TypeScript compilation succeeds
- [ ] Existing org-scan tests still pass
- [ ] No open handle warnings in test suite (jest --detectOpenHandles)
- [ ] Lint passes

#### Manual Verification:
- [ ] Scan with slow GitHub API response completes as partial within 90s
- [ ] `getScanState` returns correct status throughout lifecycle
- [ ] No memory leaks in long-running server (inProgress map stays bounded)

---

## Phase 2: Health Check Notification Suppression & QR-009 Fixes

### Overview
Add suppression key to the "reconnected" notification (preventing duplicates via the existing suppression service which uses SET NX internally) and fix all fire-and-forget log levels to ERROR.

**Design note:** The suppression service (`suppression.service.ts:24-35`) already uses Redis `SET NX` to check-and-set suppression keys atomically. A separate Redis lock around the notification code would be redundant — the suppression key IS the deduplication mechanism. Two concurrent health checks that both detect a transition will both attempt to notify, but only the first will pass the suppression gate.

### Implementation:

#### 1. Add suppressionKey to reconnected notification
**File**: `apps/api/src/modules/integrations/integrations.service.ts:293-311`
**Changes**: Add `suppressionKey` and `suppressionWindowMs` to the restored notification (matching the "disconnected" pattern at line 287-288)

```typescript
// At line ~309, before the closing of the notify call:
suppressionKey: `integration-restored:${orgId}:${providerName}`,
suppressionWindowMs: 3_600_000,
```

**Trade-off documented:** The 1-hour suppression window means if an integration genuinely disconnects and reconnects twice within an hour, the second "reconnected" notification is suppressed. This is acceptable because: (1) the integrations page always shows current real-time health status regardless of notifications, and (2) rapid flapping within an hour is more likely a transient issue than two discrete events requiring separate alerts.

#### 2. Fix fire-and-forget log levels (QR-009) in integrations service
**File**: `apps/api/src/modules/integrations/integrations.service.ts:120,289,290,310,311`
**Changes**: Replace all `log.warn` in fire-and-forget catch blocks with `log.error`

```typescript
// Line 120:
}).catch((error) => log.error({ error: String(error) }, 'Failed to send integration notification'));

// Line 289:
}).catch((error) => log.error({ error: String(error) }, 'Failed to send integration issue notification'));

// Line 290 (outer catch):
}).catch((error) => log.error({ error: String(error) }, 'Integration issue notification pipeline error'));

// Line 310:
}).catch((error) => log.error({ error: String(error) }, 'Failed to send integration restored notification'));

// Line 311 (outer catch):
}).catch((error) => log.error({ error: String(error) }, 'Integration restored notification pipeline error'));
```

#### 3. Fix fire-and-forget log level in rules service (QR-009)
**File**: `apps/api/src/modules/rules/rules.service.ts:513`
**Changes**: Replace `logger.warn` with `logger.error` in `scheduleRetryRegistration` catch

```typescript
// Line 513 — change from:
}).catch((err) => logger.warn({ err, ruleId }, 'Failed to queue scheduler retry'));
// To:
}).catch((err) => logger.error({ err, ruleId }, 'Failed to queue scheduler retry'));
```

#### 4. Fix fire-and-forget log level in scheduler-retry processor (QR-009)
**File**: `apps/api/src/modules/rules/scheduler-retry.processor.ts:45`
**Changes**: Replace `log.warn` with `log.error` in the notification queue catch

```typescript
// Line 45 — change from:
.catch((err) => log.warn({ err, ruleId }, 'Failed to queue scheduler failure notification'));
// To:
.catch((err) => log.error({ err, ruleId }, 'Failed to queue scheduler failure notification'));
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- Reconnected notification includes `suppressionKey: 'integration-restored:${orgId}:${providerName}'` and `suppressionWindowMs: 3_600_000`
- Two concurrent `checkHealth()` calls that both detect recovery: suppression service blocks the second notification
- Fire-and-forget catches log at error level (verify with spy)
- `scheduleRetryRegistration` catch logs at error level

#### Integration Tests:
- Rapid reconnection within 1hr window produces exactly one "reconnected" notification (suppression blocks duplicates)
- Disconnected + reconnected use separate suppression keys (a disconnect does not suppress a reconnect)

### Success Criteria:

#### Automated Verification:
- [ ] All new unit tests pass
- [ ] Existing health check tests still pass
- [ ] TypeScript compilation succeeds
- [ ] Grep verification: no `log.warn` in fire-and-forget catches in `integrations.service.ts`
- [ ] Grep verification: no `logger.warn` in fire-and-forget catches in `rules.service.ts`

#### Manual Verification:
- [ ] Rapid reconnection produces exactly one "reconnected" notification per 1hr window
- [ ] Integrations page shows current health status regardless of notification suppression

---

## Phase 3: Rule setMode/update/toggle Warnings

### Overview
Fix `setMode()` AND `update()` to return warnings when scheduler registration fails (matching `create()` pattern). Update the controller for both `setState` AND `toggle` endpoints to pass warnings through.

### Implementation:

#### 1. Add warnings to `setMode()` return value
**File**: `apps/api/src/modules/rules/rules.service.ts:252-295`
**Changes**: Track scheduler failure and return warnings array

```typescript
async setMode(id: string, orgId: string, mode: RuleMode) {
  const existing = await this.findByIdAndOrg(id, orgId);
  if (!existing) throw new AppException({ code: 'NOT_FOUND', message: 'Rule not found', status: HttpStatus.NOT_FOUND, recoverable: false });

  const db = getDb();
  const updates: Record<string, unknown> = {
    mode,
    enabled: mode !== 'disabled',
    updatedAt: new Date(),
  };

  if (mode === 'shadow') {
    updates.shadowSuccessCount = 0;
    updates.shadowEvaluationCount = 0;
  }

  const [updated] = await db
    .update(rules)
    .set(updates)
    .where(and(eq(rules.id, id), eq(rules.orgId, orgId)))
    .returning();

  let schedulerFailed = false;
  try {
    if (mode === 'disabled') {
      await this.scheduler.removeRuleJob({
        id: updated.id,
        trigger: updated.triggerConfig as { type: 'schedule' | 'webhook' | 'poll'; cron?: string; interval?: string },
      });
    } else {
      await this.scheduler.registerRule({
        id: updated.id,
        trigger: updated.triggerConfig as { type: 'schedule' | 'webhook' | 'poll'; cron?: string; interval?: string },
      });
    }
  } catch (error) {
    if (mode !== 'disabled') {
      schedulerFailed = true;
      logger.error({ error: String(error), ruleId: updated.id }, 'Failed to register rule with scheduler on mode change');
      await this.updateSchedulerStatus(updated.id, 'registration_failed');
      await this.scheduleRetryRegistration(updated.id, orgId, updated.triggerConfig as { type: 'schedule' | 'webhook' | 'poll'; cron?: string; interval?: string }, updated.name);
    }
  }

  if (schedulerFailed) {
    updated.schedulerStatus = 'registration_failed';
  }

  const warnings: Array<{ code: string; message: string }> = [];
  if (schedulerFailed) {
    warnings.push({
      code: 'SCHEDULER_DEGRADED',
      message: 'Rule saved but scheduling is temporarily paused. We will retry automatically.',
    });
  }

  return { ...updated, warnings };
}
```

#### 2. Add warnings to `update()` method
**File**: `apps/api/src/modules/rules/rules.service.ts:142-191`
**Changes**: Apply the same warnings pattern to `update()` (same QR-011 violation). **Important**: Preserve the existing `if (existing.mode !== 'disabled')` guard around the scheduler call — only register non-disabled rules.

```typescript
// After the existing scheduler try/catch in update() (around line 174-188):
let schedulerFailed = false;
if (existing.mode !== 'disabled') {
  try {
    await this.scheduler.registerRule({ id: rule.id, trigger: parsed.trigger });
  } catch (error) {
    schedulerFailed = true;
    logger.error({ error: String(error), ruleId: rule.id }, 'Failed to register rule with scheduler on update');
    await this.updateSchedulerStatus(rule.id, 'registration_failed');
    await this.scheduleRetryRegistration(rule.id, rule.orgId, parsed.trigger, rule.name);
  }
}

if (schedulerFailed) {
  rule.schedulerStatus = 'registration_failed';
}

const warnings: Array<{ code: string; message: string }> = [];
if (schedulerFailed) {
  warnings.push({
    code: 'SCHEDULER_DEGRADED',
    message: 'Rule saved but scheduling is temporarily paused. We will retry automatically.',
  });
}

return { ...rule, warnings };
```

#### 3. Update `setState` controller to pass warnings in response
**File**: `apps/api/src/modules/rules/rules.controller.ts:287-288`
**Changes**: Destructure warnings from result (matching `create()` pattern at line 72-73)

```typescript
const result = await this.rulesService.setMode(id, req.user.orgId, mode);
const { warnings, ...rule } = result;
return { ...toRuleResponse(rule), warnings };
```

#### 4. Update `toggle` controller to pass warnings in response
**File**: `apps/api/src/modules/rules/rules.controller.ts:238-239`
**Changes**: Same destructuring pattern for the toggle endpoint

```typescript
const result = await this.rulesService.toggle(id, req.user.orgId);
const { warnings, ...rule } = result;
return { ...toRuleResponse(rule), warnings };
```

#### 5. Update `update` controller to pass warnings in response
**File**: `apps/api/src/modules/rules/rules.controller.ts` (the PUT/PATCH handler for rule updates)
**Changes**: Same destructuring pattern

```typescript
const result = await this.rulesService.update(...);
const { warnings, ...rule } = result;
return { ...toRuleResponse(rule), warnings };
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `setMode()` returns `{ ...rule, warnings: [] }` on scheduler success
- `setMode()` returns `{ ...rule, warnings: [{ code: 'SCHEDULER_DEGRADED', ... }] }` on scheduler failure
- `setMode()` returns `schedulerStatus: 'registration_failed'` when scheduler fails
- `update()` returns warnings on scheduler failure (same pattern)
- Controller `setState` includes warnings in response body
- Controller `toggle` includes warnings in response body
- Controller `update` includes warnings in response body
- `toggle()` correctly propagates warnings through the full chain

#### Integration Tests:
- Full mode change flow: success returns empty warnings array
- Full mode change flow: scheduler failure returns SCHEDULER_DEGRADED warning with correct schedulerStatus
- Rule update with scheduler failure returns warnings

### Success Criteria:

#### Automated Verification:
- [ ] All new unit tests pass
- [ ] Existing setMode/update/toggle tests updated and passing
- [ ] TypeScript compilation succeeds
- [ ] All three controller endpoints (setState, toggle, update) return `{ ...RuleResponse, warnings }`

#### Manual Verification:
- [ ] Mode change with healthy scheduler returns `warnings: []`
- [ ] Mode change with failed scheduler returns warning and correct `schedulerStatus`
- [ ] Rule edit with failed scheduler returns warning
- [ ] Toggle with failed scheduler returns warning
- [ ] Retry processor still fires notification after retries exhaust

---

## Phase 4: Frontend — Rule Warnings, Scanner Cancel & List Indicators

### Overview
Update the frontend to handle warnings from mode changes (with proper toast copy), show scheduler status on rules list page using Badge components (not bare icons), add a cancel scan flow that continues polling until backend confirms, and add a success toast for the happy path.

### Implementation:

#### 1. Handle warnings in `applyModeChange` with proper toast copy
**File**: `apps/web/src/app/(dashboard)/rules/[id]/page.tsx:369-378`
**Changes**: Check response for warnings, show warning or success toast. No em-dashes in copy.

```typescript
const applyModeChange = async (newMode: RuleMode) => {
  const prevMode = rule?.mode;
  setRule((prev) => prev ? { ...prev, mode: newMode } : prev);
  try {
    const result = await apiClient.setRuleMode(ruleId, newMode);
    if (result.warnings?.length) {
      toast.warning('Schedule temporarily paused', {
        description: 'Rule saved but scheduling could not register. We will retry automatically.',
        action: { label: 'View details', onClick: () => window.scrollTo({ top: 0, behavior: 'smooth' }) },
      });
      setRule((prev) => prev ? { ...prev, mode: newMode, schedulerStatus: result.schedulerStatus } : prev);
    } else {
      toast.success(`Rule set to ${newMode}`);
    }
  } catch (e) {
    setRule((prev) => prev ? { ...prev, mode: (prevMode ?? 'live') as RuleMode } : prev);
    showErrorToast(e);
  }
};
```

#### 2. Update API client type for setRuleMode response
**File**: The API client types file

```typescript
interface RuleModeResponse extends RuleResponse {
  warnings?: Array<{ code: string; message: string }>;
}
```

#### 3. Add scheduler status Badge to rules list page
**File**: `apps/web/src/app/(dashboard)/rules/page.tsx`
**Changes**: After the existing mode dot (line 849-851), add a Badge (not bare icon) for failed scheduler. Badge provides both icon + text, works on mobile without hover tooltips.

```typescript
{rule.triggerType === 'schedule' && rule.schedulerStatus === 'registration_failed' && (
  <Badge variant="danger" className="gap-1 text-2xs">
    <AlertTriangle className="h-3 w-3" />
    Schedule paused
  </Badge>
)}
{rule.triggerType === 'schedule' && rule.schedulerStatus === 'pending_registration' && (
  <Badge variant="warning" className="gap-1 text-2xs">
    <Clock className="h-3 w-3 animate-pulse" />
    Registering
  </Badge>
)}
```

#### 4. Verify rules list query includes `schedulerStatus`
**File**: Check the rules list API endpoint (controller `list()` method and any `.select()` queries)
**Changes**: Ensure `schedulerStatus` is included in the response. If the list endpoint uses a selective query (not `select(*)`), add `schedulerStatus` to the selected columns. If it returns full rule objects via `toRuleResponse()`, it already includes the field (since `RuleResponse` includes `schedulerStatus`).

#### 5. Add cancel endpoint for org scans with force-cancel for zombies
**File**: `apps/api/src/modules/integrations/org-scan.service.ts`
**Changes**: Add a `cancelScan` method that also handles zombie cleanup. If a scan is stuck beyond the zombie threshold, force-clear it immediately.

```typescript
private cancelledScans = new Set<string>();

async cancelScan(orgId: string): Promise<{ cancelled: boolean; forced: boolean }> {
  if (!this.inProgress.has(orgId)) {
    return { cancelled: false, forced: false };
  }

  const startedAt = this.scanStartTimes.get(orgId);
  const isZombie = startedAt && Date.now() - startedAt > OrgScanService.ZOMBIE_CLEANUP_MS;

  if (isZombie) {
    // Force-clear zombie immediately — the scan loop will never check the flag
    this.inProgress.delete(orgId);
    this.scanStartTimes.delete(orgId);
    await this.scanState.set(orgId, {
      scanId: orgId,
      status: 'failed',
      phase: 'failed',
      progress: null,
      error: 'Scan was stuck and has been cancelled. You can start a new scan.',
      completedAt: Date.now(),
    });
    return { cancelled: true, forced: true };
  }

  this.cancelledScans.add(orgId);
  return { cancelled: true, forced: false };
}
```

#### 6. Add cancel endpoint to integrations controller
**File**: `apps/api/src/modules/integrations/integrations.controller.ts`

```typescript
@Post('scan/cancel')
async cancelScan(@Req() req: AuthenticatedRequest) {
  return this.orgScanService.cancelScan(req.user.orgId);
}
```

#### 7. Update frontend cancel to continue polling until backend confirms
**File**: `apps/web/src/hooks/use-pr-scan-polling.ts`
**Changes**: Instead of immediately stopping the poll loop on cancel, call the API and show a "Cancelling..." state. Continue polling until the backend transitions to completed/failed.

```typescript
const cancel = useCallback(() => {
  // Don't stop polling yet — let the backend confirm cancellation
  apiClient.cancelOrgScan().then(({ cancelled }) => {
    if (!cancelled) {
      // Nothing to cancel (scan already finished)
      return;
    }
    // Set a "cancelling" indicator — the poll loop continues
    // and will pick up the partial/failed state from the backend
    setCancelling(true);
  }).catch((err) => {
    console.error('Failed to cancel scan', err);
    toast.error('Could not cancel the scan. It may still be running.');
  });
}, []);
```

Add a `cancelling` state:
```typescript
const [cancelling, setCancelling] = useState(false);
```

Expose `cancelling` in the hook's return value so the UI can show "Cancelling..." text.

The existing poll loop will naturally pick up the backend's `failed` or `completed` (partial) state and terminate.

#### 8. Add `cancelOrgScan` to API client
**File**: The API client file

```typescript
async cancelOrgScan(): Promise<{ cancelled: boolean; forced: boolean }> {
  return this.post('/integrations/scan/cancel');
}
```

#### 9. Specify cancel button placement in scan UI
**File**: The scan progress component (e.g., `scan-reveal.tsx` or wherever the progress bar renders)
**Changes**: Add a cancel button below the progress bar, visible once the scan has been running for 10+ seconds.

```typescript
{running && elapsed > 10_000 && (
  <Button
    variant="ghost"
    size="sm"
    onClick={cancel}
    disabled={cancelling}
    className="mt-2"
  >
    {cancelling ? 'Cancelling...' : 'Cancel scan'}
  </Button>
)}
```

After cancellation completes (backend confirms partial results), the existing `ScanInterruptedCard` or partial results UI handles display. User sees their partial results, not a blank state.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `cancelScan()` returns `{ cancelled: false, forced: false }` when no scan in progress
- `cancelScan()` returns `{ cancelled: true, forced: false }` for active scan
- `cancelScan()` returns `{ cancelled: true, forced: true }` for zombie scan and cleans up state
- Cancellation flag checked after `waitForSlot()` prevents API calls
- Frontend: `applyModeChange` shows warning toast when response has warnings
- Frontend: `applyModeChange` shows success toast on happy path
- Frontend: Rules list shows Badge for `registration_failed` status
- Frontend: Cancel sets `cancelling` state and continues polling

#### Integration Tests:
- Cancel endpoint returns 200 with `{ cancelled: true }` during active scan
- Cancel endpoint force-cancels zombie scans
- Cancelled scan produces partial result with user-friendly reason
- Mode change with scheduler degraded shows warning toast (E2E if available)

### Success Criteria:

#### Automated Verification:
- [ ] All new tests pass
- [ ] TypeScript compilation succeeds (frontend + backend)
- [ ] Lint passes
- [ ] Existing scan polling tests still pass
- [ ] No em-dashes in user-facing toast copy

#### Manual Verification:
- [ ] Cancel button appears after 10s and stops scan gracefully
- [ ] "Cancelling..." state shown while waiting for backend confirmation
- [ ] Partial results displayed after cancel completes (not blank)
- [ ] Rules list page shows "Schedule paused" badge for failed rules (readable on mobile)
- [ ] Mode change with scheduler down shows warning toast with "View details" action
- [ ] Mode change with healthy scheduler shows success toast
- [ ] Returning to rule detail page shows the existing "Schedule paused" banner

---

## Phase 5: Retroactive Audit for Pre-Existing Broken Rules

### Overview
Users who were already affected by the silent scheduler failure bug have rules in `mode = 'live'` or `mode = 'shadow'` with `schedulerStatus = 'registration_failed'`. These rules appear active but never fire. This phase adds a one-time check + notification for affected users.

### Implementation:

#### 1. Add a startup audit for broken rules
**File**: `apps/api/src/modules/rules/rules.service.ts` (or a new `rules-health.service.ts` if cleaner)
**Changes**: On app boot, query for rules where `mode != 'disabled'` AND `schedulerStatus = 'registration_failed'`, then attempt re-registration for each.

**Note**: Add `ne` to the drizzle-orm import: `import { eq, and, sql, isNull, ne } from 'drizzle-orm';`

```typescript
async auditBrokenRules(): Promise<void> {
  const db = getDb();
  const brokenRules = await db
    .select()
    .from(rules)
    .where(
      and(
        ne(rules.mode, 'disabled'),
        eq(rules.schedulerStatus, 'registration_failed'),
      ),
    )
    .limit(100);

  if (brokenRules.length === 0) return;

  logger.info({ count: brokenRules.length }, 'Found rules with failed scheduler registration, attempting recovery');

  for (const rule of brokenRules) {
    try {
      await this.scheduler.registerRule({
        id: rule.id,
        trigger: rule.triggerConfig as { type: 'schedule' | 'webhook' | 'poll'; cron?: string; interval?: string },
      });
      await this.updateSchedulerStatus(rule.id, 'registered');
      logger.info({ ruleId: rule.id }, 'Recovered broken rule scheduler registration');
    } catch {
      // Still broken — the existing banner + notification system handles this
      logger.warn({ ruleId: rule.id }, 'Rule scheduler recovery failed, will remain in registration_failed state');
    }
  }
}
```

#### 2. Call audit on module init with proper timer cleanup
**File**: `apps/api/src/modules/rules/rules.module.ts` or the service's `onModuleInit`

```typescript
private auditTimer?: ReturnType<typeof setTimeout>;

async onModuleInit(): Promise<void> {
  // Delay slightly to let scheduler connections establish
  this.auditTimer = setTimeout(() => this.auditBrokenRules().catch((err) =>
    logger.error({ err }, 'Broken rules audit failed')
  ), 10_000);
}

onModuleDestroy(): void {
  if (this.auditTimer) clearTimeout(this.auditTimer);
}
```

This runs once on deploy. It will automatically fix any rules that were silently broken before this fix shipped. Rules that still can't register will remain visible via the new list page badges. The timer is stored and cleared on destroy to prevent test open-handle warnings.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `auditBrokenRules` queries rules with correct filters
- Successfully re-registers rules and updates status to 'registered'
- Handles individual rule failures gracefully (doesn't crash on first failure)
- Does nothing when no broken rules exist

### Success Criteria:

#### Automated Verification:
- [ ] Unit tests pass
- [ ] TypeScript compilation succeeds
- [ ] Query uses `.limit(100)` (QR-002 compliance)

#### Manual Verification:
- [ ] On deploy, broken rules are auto-recovered where possible
- [ ] Rules that remain broken show the new "Schedule paused" badge on the list page
- [ ] Recovered rules begin executing on their configured schedule

---

## Testing Strategy

Tests are TDD — written alongside each phase, not after. Each phase has unit tests for the specific fix and integration tests for the full flow.

**Test file locations:**
- `apps/api/src/modules/integrations/org-scan.service.test.ts` — Phases 1 & 4 (scan timeout, cancel)
- `apps/api/src/modules/integrations/integrations.service.test.ts` — Phase 2 (suppression, log levels)
- `apps/api/src/modules/rules/rules.service.test.ts` — Phases 3 & 5 (warnings, audit)

**Testing approach:**
- Mock the scheduler to simulate failures (already done in existing tests)
- Mock suppression service for notification dedup testing
- Use fake timers for timeout testing (`jest.useFakeTimers()`)
- Test concurrent access patterns with `Promise.all` for race conditions
- Use `jest --detectOpenHandles` to verify no timer leaks

---

## Performance Considerations

- **Suppression key (Phase 2)**: Single Redis SET NX (via suppression service). Already used throughout the codebase. Zero additional latency vs. a custom lock.
- **Semaphore timeout (Phase 1)**: Adds one `Date.now()` call per 50ms poll iteration. Negligible overhead.
- **Hard scan timeout (Phase 1)**: Single `setTimeout` per scan, cleared on completion. No dangling timers.
- **Zombie cleanup interval (Phase 1)**: Runs once per 60s, iterates a Map that typically has 0-3 entries. Negligible. Properly cleared on shutdown.
- **Warnings in setMode/update (Phase 3)**: Zero overhead on success path (just an empty array allocation). On failure path, no additional DB queries.
- **Startup audit (Phase 5)**: One-time query on deploy. Limited to 100 rules. Runs after 10s delay to avoid blocking startup.

---

## Quality Rules Compliance (REQUIRED)

| Rule | Relevant? | How Satisfied |
|------|-----------|---------------|
| QR-001: No sequential loop updates | Yes | Phase 5 audit uses individual registerRule calls (not DB updates in a loop). Scheduler registration is an external call that must be individual. The DB status update per rule is acceptable here because it's a one-time startup recovery, not a hot path. |
| QR-002: All queries must have limits | Yes | Phase 5 audit query uses `.limit(100)` |
| QR-003: No raw parseInt | No | N/A — no parseInt usage |
| QR-004: JSONB typed access | No | N/A — no JSONB changes |
| QR-005: Rate limiting fails closed | No | N/A — no rate limiting changes |
| QR-006: Dedup respects TTL | No | N/A — using notification suppression service (already TTL-aware via SET NX with EX) |
| QR-007: Token validation format | No | N/A — no token handling |
| QR-008: Public endpoints rate limited | Yes | Cancel scan endpoint is authenticated (behind auth guard), not public |
| QR-009: Fire-and-forget error logging | **Yes** | Phase 2 fixes all `log.warn` → `log.error` in `integrations.service.ts`, `rules.service.ts:513`, AND `scheduler-retry.processor.ts:45`. Phase 4 cancel API call logs error on failure (not swallowed silently). |
| QR-010: Loops/waits must have timeouts | **Yes** | Phase 1 adds 15s timeout to `waitForSlot()` and 90s hard timeout to scan. Timer properly cleared. |
| QR-011: DB commit before fallible side-effects | **Yes** | Phase 3 adds warnings return to `setMode()`, `update()`, AND `toggle()` chain. All three controller endpoints surface warnings. |
| QR-012: No hardcoded string literals | No | N/A — using existing imported types |
| QR-013: Centralized config | Yes | Timeout constants defined as `static readonly` class members, not process.env |
| QR-014: Distinct states | No | N/A — no status field changes |
| QR-015: Bulk-load before loop | Yes | Phase 5 bulk-loads all broken rules first, then iterates. No N+1. |

### QR-011 Design Decision

The issue text suggests "wrap in transaction, or reverse the order." We chose **neither** in the traditional sense because:

1. **Reversing order** (register first, commit if successful) breaks on restart — if the server crashes between scheduler registration and DB commit, the scheduler has a phantom job with no DB record.
2. **Transaction wrapping** doesn't help because the scheduler is an external system (BullMQ/Redis) that can't participate in a Postgres transaction.

Instead, we follow the **saga/compensation pattern** already in place (retry processor + failure notification) but **surface the degraded state to the caller immediately** via the warnings array. This matches the `create()` pattern at line 69-77 and ensures the frontend can show appropriate feedback. The existing retry mechanism (2 attempts with exponential backoff) + exhaustion notification covers the recovery path.

---

## Migration Notes

No database migrations required. All changes are code-only:
- New fields on the API response (warnings array) are additive and backwards-compatible
- Scan state `startedAt` field is optional (existing states without it still work)
- Cancel endpoint is new (no breaking changes to existing API)
- Startup audit is idempotent (safe to run on every deploy)

---

## References

- Original issue: GitHub #305
- Quality rules: `docs/context/quality-rules.md` (QR-009, QR-010, QR-011)
- Dev workflow: `docs/context/dev-workflow.md`
- Existing warnings pattern: `apps/api/src/modules/rules/rules.service.ts:69-77`
- Scheduler retry processor: `apps/api/src/modules/rules/scheduler-retry.processor.ts`
- Notification trigger (scheduler fail): `apps/api/src/modules/notifications/notification-trigger.processor.ts:495-513`
- Existing suppression key usage: `integrations.service.ts:287` (disconnected notification)
- Suppression service SET NX: `apps/api/src/modules/notifications/suppression.service.ts:24-35`
- Frontend scheduler banners: `apps/web/src/app/(dashboard)/rules/[id]/page.tsx:780-804`
- Frontend scan interrupted card: `apps/web/src/components/ui/scan-interrupted-card.tsx`
