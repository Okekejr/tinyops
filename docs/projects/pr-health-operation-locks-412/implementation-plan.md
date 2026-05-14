## AI Context Summary

- **Purpose**: Replace unbounded in-memory Sets with TTL-based BoundedMaps, add force-cancel, auto-recovery UX, operation timestamps, and stuck-operation handling
- **Use When**: Implementing issue #412 (PR Health operation lock bug + UX improvements)
- **Key Components**: pr-health.service.ts, pr-health.controller.ts, pr-health types (shared), scan polling hook, repo-switch-confirm, PR Health page, cache-names, api-client
- **Critical Dependencies**: BoundedMap (apps/api/src/common/bounded-map.ts), RedisStateStore, EventEmitter2, notification-triggers queue
- **Common Patterns**: BoundedMap with TTL for in-memory locks, RedisStateStore for persistent state, fire-and-poll async ops, stall detection on frontend
- **Related Files**: docs/ux-reviews/issue-412-operation-states-recovery-ux.md, apps/api/src/modules/pr-health/

# Issue #412: PR Health Operation Lock Fix + UX Improvements

## Skills To Be Used

- **manage-tests**: Use when implementing test files for Phases 1-2 (backend) and Phase 4 (integration)

## Overview

Two `Set<string>` instances (`switchInProgress` and `scanInProgress`) in the PR Health service grow unbounded and never clean up if operations crash or hang. This permanently blocks affected orgs from PR Health operations until the next deploy.

This plan fixes the backend bug AND implements all UX improvements identified by the business, UX strategist, and consumer advocate reviews — transforming a hard failure into an intelligent self-healing experience.

## Current State Analysis

### The Bug (pr-health.service.ts:74-75)
```typescript
private switchInProgress = new Set<string>();
private scanInProgress = new Set<string>();
```

- Elements only removed in `.finally()` blocks (lines 181, 400)
- If process crashes or promise hangs: orgId stays forever
- No TTL, no periodic cleanup, no bounds checking
- `onModuleDestroy` clears them (line 95) but only on graceful shutdown

### Key Discoveries
- **BoundedMap** exists at `apps/api/src/common/bounded-map.ts` — battle-tested, TTL-aware, auto-registers with cache registry for observability
- **org-scan.service.ts** already implements proper pattern: `inProgress Map` + `scanStartTimes Map` + `cancelledScans Set` + zombie cleanup interval (every 60s)
- **RedisStateStore** currently uses 120s TTL for scan/switch state — **must be increased** to exceed BoundedMap TTL
- Frontend already has stall detection (15s threshold), interrupted state recovery via localStorage, and "continue in background" pattern
- Shared types `PrScanStatusResponse` and `SwitchStatusResponse` need new fields for timestamps and abandoned status
- **Controller pattern**: Uses `@Req() req: AuthenticatedRequest` with `req.user.orgId` and `req.user.userId` — no `@Org()` or `@User()` decorators exist
- **JwtPayload** only contains `userId`, `orgId`, `orgRole`, `sid` — no `name` or `email` field available

### Existing Patterns to Follow
- `org-scan.service.ts:37-39` — dual-layer tracking (in-memory + Redis state)
- `org-scan.service.ts:120-135` — zombie cleanup interval (every 60s)
- `org-scan.service.ts:151-175` — cancel scan pattern with `cancelledScans` Set
- `suppression.service.ts:23-38` — BoundedMap as fallback with event emission
- `security-alert.service.ts:32-43` — BoundedMap for tracking timestamps

## What We're NOT Doing

- Fixing the root cause of why promises hang (GitHub API timeout config) — file follow-up issue
- Adding predictive ML-based stall detection (out of scope for a bug fix)
- Building a global operations queue panel (too large, deferred)
- Adding browser push notifications (requires service worker, deferred)
- Expanding JWT payload to include user display name (separate concern)

## Implementation Approach

The fix is structured in 5 phases, back-to-front:
1. **Backend core fix** — Replace Sets with BoundedMaps, add cancellation tracking, zombie cleanup, timestamps, and force-cancel
2. **Shared types update** — Add `abandoned` status, `startedAt`, `ttlExpiresAt`, `actorId` fields
3. **API layer** — New force-cancel endpoints (role-aware: initiator OR admin), updated responses
4. **Frontend UX** — Stuck warning, auto-recovery toast, improved messaging, elapsed time, retry hints
5. **Observability** — Structured logging, event emission, audit trail

### Deployment Strategy

- **Phases 1-3 deploy together** (monorepo build ensures atomic)
- **Phase 4 should deploy simultaneously or shortly after Phases 1-3** — the `abandoned` status is a new union value that old TypeScript frontends won't know about. However, since the frontend uses `status` values for conditional rendering and falls through to a default case, an unrecognized status will simply not trigger any specific branch (no crash). The user would see polling continue until their own client-side timeout fires. Still, for best UX, deploy frontend promptly.
- **Rolling deployment is safe**: old pods have empty Sets (clear on restart anyway); new pods have BoundedMaps; no cross-pod conflict since each pod owns its in-memory state
- **TTL detection logic handles post-restart correctly**: after restart, BoundedMap is empty AND Redis state has expired (both TTLs exceeded), so status returns `not_found` which frontend handles normally
- **Frontend resilience**: Must handle status jumps during deployment (e.g., `running` → `abandoned` without intermediate states when a pod restarts)

---

## Phase 1: Backend Core Fix

### Overview
Replace unbounded `Set<string>` with `BoundedMap<string, number>` with TTL. Add cancellation tracking (like org-scan), zombie cleanup interval, start timestamps, and force-cancel capability. Increase RedisStateStore TTL to exceed BoundedMap TTL.

### Implementation

#### 1.1 Add cache names for new BoundedMaps
**File**: `apps/api/src/common/cache-names.ts`
**Changes**: Add two new cache name constants

```typescript
PR_HEALTH_SWITCH_LOCK: 'pr-health-switch-lock',
PR_HEALTH_SCAN_LOCK: 'pr-health-scan-lock',
```

#### 1.2 Add required imports to PrHealthService
**File**: `apps/api/src/modules/pr-health/pr-health.service.ts`
**Changes**: Add imports at top of file

```typescript
import { BoundedMap } from '../../common/bounded-map';
import { CACHE_NAMES } from '../../common/cache-names';
```

#### 1.3 Replace Sets with BoundedMaps and add cancellation tracking
**File**: `apps/api/src/modules/pr-health/pr-health.service.ts`
**Changes**: Replace lines 74-75, add constants, add cancellation Set, add cleanup interval

**Add named constants** alongside existing ones (after line 68):
```typescript
private readonly LOCK_TTL_MS = 10 * 60 * 1000; // 10 minutes
private readonly ZOMBIE_CHECK_INTERVAL_MS = 60_000; // 60 seconds
private readonly STUCK_WARNING_THRESHOLD_MS = 2 * 60 * 1000; // 2 minutes (frontend uses this)
```

**Replace Set declarations with BoundedMaps:**
```typescript
private readonly switchInProgress = new BoundedMap<string, number>({
  maxSize: 500,
  ttlMs: this.LOCK_TTL_MS,
  mode: 'count',
  name: CACHE_NAMES.PR_HEALTH_SWITCH_LOCK,
  onPressureWarning: (stats) => {
    logger.warn({ stats }, 'PR Health switch lock cache approaching capacity');
  },
});

private readonly scanInProgress = new BoundedMap<string, number>({
  maxSize: 500,
  ttlMs: this.LOCK_TTL_MS,
  mode: 'count',
  name: CACHE_NAMES.PR_HEALTH_SCAN_LOCK,
  onPressureWarning: (stats) => {
    logger.warn({ stats }, 'PR Health scan lock cache approaching capacity');
  },
});
```

**Add cancellation tracking** (following org-scan.service.ts pattern). These use `Map<string, number>` (orgId → timestamp) instead of raw Sets so the zombie cleanup can expire stale entries that never got consumed:
```typescript
private readonly cancelledScans = new Map<string, number>();
private readonly cancelledSwitches = new Map<string, number>();
private zombieCleanupTimer: ReturnType<typeof setInterval> | null = null;
```

#### 1.4 Increase RedisStateStore TTL to exceed BoundedMap TTL
**File**: `apps/api/src/modules/pr-health/pr-health.service.ts`
**Changes**: Update constructor (lines 86-88)

**Critical fix**: The RedisStateStore TTL (120s) must exceed the BoundedMap TTL (600s) for the TTL-expiry detection logic to work. Each progress `.set()` call refreshes the Redis TTL, but if no progress is written for >120s while the BoundedMap entry is still alive (up to 600s), the Redis entry would expire first, breaking detection.

```typescript
this.switchState = new RedisStateStore<SwitchState>(redis, 'switch-state', 660); // 11 min (exceeds 10-min lock TTL)
this.scanState = new RedisStateStore<ScanState>(redis, 'scan-state', 660); // 11 min
this.cooldowns = new RedisStateStore<CooldownEntry>(redis, 'cooldown', 300); // unchanged
```

#### 1.5 Add zombie cleanup interval (observability only)
**File**: `apps/api/src/modules/pr-health/pr-health.service.ts`
**Changes**: Add to constructor (after Redis state store init) and update `onModuleDestroy`

**Note**: BoundedMap already handles TTL expiry automatically on every `.has()`/`.get()` call. This cleanup interval exists purely for **observability** — it logs zombie evictions so we can detect patterns (e.g., specific orgs whose scans consistently hang). It also cleans up stale entries in the `cancelledScans`/`cancelledSwitches` Maps.

In constructor (after line 89):
```typescript
this.zombieCleanupTimer = setInterval(() => this.cleanupZombies(), this.ZOMBIE_CHECK_INTERVAL_MS);
```

Add cleanup method:
```typescript
private cleanupZombies(): void {
  // BoundedMap auto-expires entries, but we log for observability
  for (const orgId of this.scanInProgress.keys()) {
    const startTime = this.scanInProgress.get(orgId);
    if (!startTime) continue; // already expired by TTL during iteration
    if (Date.now() - startTime > this.LOCK_TTL_MS) {
      this.scanInProgress.delete(orgId);
      logger.warn({ orgId, elapsed: Date.now() - startTime }, 'Cleaned zombie scan lock');
    }
  }
  for (const orgId of this.switchInProgress.keys()) {
    const startTime = this.switchInProgress.get(orgId);
    if (!startTime) continue;
    if (Date.now() - startTime > this.LOCK_TTL_MS) {
      this.switchInProgress.delete(orgId);
      logger.warn({ orgId, elapsed: Date.now() - startTime }, 'Cleaned zombie switch lock');
    }
  }
  // Expire stale cancellation signals (if operation never consumed them)
  const now = Date.now();
  for (const [orgId, ts] of this.cancelledScans) {
    if (now - ts > this.LOCK_TTL_MS) this.cancelledScans.delete(orgId);
  }
  for (const [orgId, ts] of this.cancelledSwitches) {
    if (now - ts > this.LOCK_TTL_MS) this.cancelledSwitches.delete(orgId);
  }
}
```

**Update `onModuleDestroy`** (line 91-97):
```typescript
onModuleDestroy(): void {
  if (this.zombieCleanupTimer) clearInterval(this.zombieCleanupTimer);
  this.switchState.clear();
  this.scanState.clear();
  this.cooldowns.clear();
  this.switchInProgress.destroy(); // BoundedMap: unregisters from cache registry
  this.scanInProgress.destroy();   // BoundedMap: unregisters from cache registry
  this.cancelledScans.clear();     // Map<string, number>
  this.cancelledSwitches.clear();  // Map<string, number>
}
```

#### 1.6 Update ScanState and SwitchState interfaces
**File**: `apps/api/src/modules/pr-health/pr-health.service.ts`
**Changes**: Add `startedAt`, `abandonedAt`, `abandonReason` fields

**SwitchState** (line 31-42):
```typescript
interface SwitchState {
  switchId: string;
  targetRepo: string;
  status: 'running' | 'completed' | 'failed' | 'abandoned';
  phase: SwitchPhase;
  progress: SwitchProgress | null;
  result?: ScanResult;
  error?: string;
  completedAt?: number;
  actorId?: string;
  details?: Record<string, unknown>;
  startedAt: number;
  abandonedAt?: number;
  abandonReason?: 'ttl_expired' | 'force_cancelled';
}
```

**ScanState** (line 44-54):
```typescript
interface ScanState {
  scanId: string;
  status: 'running' | 'completed' | 'failed' | 'abandoned';
  phase: PrScanPhase;
  progress: PrScanProgress | null;
  result?: ScanResult;
  error?: string;
  partial?: boolean;
  partialReason?: string;
  completedAt?: number;
  startedAt: number;
  actorId?: string;
  abandonedAt?: number;
  abandonReason?: 'ttl_expired' | 'force_cancelled';
}
```

**Note**: `actorName` is NOT stored here because JwtPayload does not contain the user's display name. Only `actorId` is stored. The frontend can resolve display names from its own user context if needed.

#### 1.7 Update `startSwitch` to store timestamps and handle cancellation
**File**: `apps/api/src/modules/pr-health/pr-health.service.ts`
**Changes**: Lines 131-184

Update method signature to accept optional `actorName` for future use:
```typescript
async startSwitch(orgId: string, newRepo: string, plan: PlanType, actorId: string): Promise<{ switchId: string; status: 'running'; targetRepo?: string; startedAt?: string }>
```

When returning "already in progress" (line 132-135), include start time:
```typescript
if (this.switchInProgress.has(orgId)) {
  const current = await this.switchState.get(orgId);
  return {
    switchId: orgId,
    status: 'running',
    targetRepo: current?.targetRepo,
    startedAt: current?.startedAt ? new Date(current.startedAt).toISOString() : undefined,
  };
}
```

Update the Redis state set to include `startedAt`:
```typescript
const now = Date.now();
await this.switchState.set(orgId, {
  switchId: orgId,
  targetRepo: newRepo,
  status: 'running',
  phase: 'validating',
  progress: null,
  actorId,
  startedAt: now,
});
this.switchInProgress.set(orgId, now);
```

**Add cancellation check inside `executeSwitch`** (at the start of each phase transition):
```typescript
if (this.cancelledSwitches.has(orgId)) {
  this.cancelledSwitches.delete(orgId);
  throw new AppException({ code: 'CANCELLED', message: 'Switch cancelled by user', status: HttpStatus.CONFLICT });
}
```
Note: `cancelledSwitches` is now a `Map<string, number>` so `.has()` still works identically.

**In the `.then()` handler, guard against TTL-eviction race**:
```typescript
.then(async (result) => {
  const current = await this.switchState.get(orgId);
  if (current?.status === 'abandoned') return; // TTL or force-cancel already fired
  await this.switchState.set(orgId, {
    switchId: orgId,
    targetRepo: newRepo,
    status: 'completed',
    phase: 'complete',
    progress: null,
    result,
    completedAt: Date.now(),
    startedAt: now,
    actorId,
  });
})
```

**Same guard in `.catch()` handler**:
```typescript
.catch(async (err) => {
  const current = await this.switchState.get(orgId);
  if (current?.status === 'abandoned') return; // TTL or force-cancel already fired
  await this.switchState.set(orgId, {
    switchId: orgId,
    targetRepo: newRepo,
    status: 'failed',
    phase: 'failed',
    progress: null,
    error: err.message ?? 'Switch failed',
    details: err.errorDetails ?? undefined,
    completedAt: Date.now(),
    startedAt: now,
    actorId,
  });
  await this.cooldowns.delete(orgId);
})
```

**IMPORTANT: Retain the existing `.finally()` block** (line 180-181) unchanged:
```typescript
.finally(() => {
  this.switchInProgress.delete(orgId);
})
```
BoundedMap's `.delete()` has the same signature as Set's, so no code change needed. This ensures completed/failed operations immediately release the lock rather than waiting for TTL expiry.

#### 1.8 Update `startScan` to store timestamps and handle cancellation
**File**: `apps/api/src/modules/pr-health/pr-health.service.ts`
**Changes**: Lines 346-403

Update signature:
```typescript
async startScan(orgId: string, repo: string, actorId?: string): Promise<{ scanId: string; status: 'running'; startedAt?: string }> {
  if (this.scanInProgress.has(orgId)) {
    const current = await this.scanState.get(orgId);
    return {
      scanId: orgId,
      status: 'running',
      startedAt: current?.startedAt ? new Date(current.startedAt).toISOString() : undefined,
    };
  }

  const now = Date.now();
  await this.scanState.set(orgId, {
    scanId: orgId,
    status: 'running',
    phase: 'connecting',
    progress: null,
    startedAt: now,
    actorId,
  });
  this.scanInProgress.set(orgId, now);
  // ... rest of fire-and-forget pattern
```

**Add cancellation check inside `executeScan` batch loop** (inside the for loop, before processing each batch):
```typescript
if (this.cancelledScans.has(orgId)) {
  this.cancelledScans.delete(orgId);
  break; // Exit loop, persist partial results
}
```
Note: `cancelledScans` is a `Map<string, number>` so `.has()` checks existence; timestamp is used by cleanup only.

**Guard `.then()` and `.catch()` handlers against race**:
```typescript
.then(async (result) => {
  const current = await this.scanState.get(orgId);
  if (current?.status === 'abandoned') return;
  await this.scanState.set(orgId, { /* ...completed state... */ });
})
.catch(async (err) => {
  const current = await this.scanState.get(orgId);
  if (current?.status === 'abandoned') return;
  await this.scanState.set(orgId, { /* ...failed state... */ });
})
```

**IMPORTANT: Retain the existing `.finally()` block** (line 399-401) unchanged:
```typescript
.finally(() => {
  this.scanInProgress.delete(orgId);
})
```

#### 1.9 Add force-cancel methods
**File**: `apps/api/src/modules/pr-health/pr-health.service.ts`
**Changes**: Add two new methods after `getScanState`

```typescript
async forceCancelScan(orgId: string, actorId: string): Promise<{ cancelled: boolean; wasRunning: boolean }> {
  const wasRunning = this.scanInProgress.has(orgId);

  if (!wasRunning) {
    return { cancelled: true, wasRunning: false };
  }

  this.cancelledScans.set(orgId, Date.now());
  this.scanInProgress.delete(orgId);

  const state = await this.scanState.get(orgId);
  if (state && state.status === 'running') {
    await this.scanState.set(orgId, {
      ...state,
      status: 'abandoned',
      abandonedAt: Date.now(),
      abandonReason: 'force_cancelled',
    });
  }

  await this.auditWriter.write({
    orgId,
    actorId,
    action: 'pr-scan.force-cancelled',
    resourceType: 'pr-health',
    resourceId: orgId,
    resourceName: null,
    metadata: { wasRunning, previousPhase: state?.phase, elapsedMs: state?.startedAt ? Date.now() - state.startedAt : undefined },
  });

  logger.info({ orgId, wasRunning }, 'PR Health scan force-cancelled');
  return { cancelled: true, wasRunning };
}

async forceCancelSwitch(orgId: string, actorId: string): Promise<{ cancelled: boolean; wasRunning: boolean; rollbackAdvice?: string }> {
  const wasRunning = this.switchInProgress.has(orgId);

  if (!wasRunning) {
    return { cancelled: true, wasRunning: false };
  }

  this.cancelledSwitches.set(orgId, Date.now());
  this.switchInProgress.delete(orgId);

  const state = await this.switchState.get(orgId);
  if (state && state.status === 'running') {
    await this.switchState.set(orgId, {
      ...state,
      status: 'abandoned',
      abandonedAt: Date.now(),
      abandonReason: 'force_cancelled',
    });
  }

  await this.cooldowns.delete(orgId);

  // Determine rollback advice based on phase
  let rollbackAdvice: string | undefined;
  if (state?.phase === 'deactivating' || state?.phase === 'activating') {
    rollbackAdvice = 'Monitoring may need re-activation. Check your PR Health status and re-activate if needed.';
  }

  await this.auditWriter.write({
    orgId,
    actorId,
    action: 'pr-switch.force-cancelled',
    resourceType: 'pr-health',
    resourceId: orgId,
    resourceName: state?.targetRepo ?? null,
    metadata: { wasRunning, previousPhase: state?.phase, rollbackAdvice, elapsedMs: state?.startedAt ? Date.now() - state.startedAt : undefined },
  });

  logger.info({ orgId, wasRunning, phase: state?.phase }, 'PR Health switch force-cancelled');
  return { cancelled: true, wasRunning, rollbackAdvice };
}
```

#### 1.10 Add TTL-expiry detection in getScanState and getSwitchState
**File**: `apps/api/src/modules/pr-health/pr-health.service.ts`
**Changes**: Update both status methods

```typescript
async getScanState(orgId: string): Promise<PrScanStatusResponse> {
  const state = await this.scanState.get(orgId);
  if (!state) {
    return { scanId: '', status: 'not_found', phase: 'connecting', progress: null };
  }

  // Detect TTL expiry: Redis still says "running" but BoundedMap lock expired
  if (state.status === 'running' && !this.scanInProgress.has(orgId)) {
    const abandonedState: ScanState = {
      ...state,
      status: 'abandoned',
      abandonedAt: Date.now(),
      abandonReason: 'ttl_expired',
    };
    await this.scanState.set(orgId, abandonedState);

    this.eventEmitter.emit('operation.auto-recovered', {
      orgId,
      operation: 'pr-scan',
      startedAt: state.startedAt,
      abandonedAt: Date.now(),
      reason: 'ttl_expired',
    });

    logger.warn({ orgId, startedAt: state.startedAt, elapsed: Date.now() - state.startedAt }, 'PR scan lock expired by TTL — marking abandoned');

    return {
      scanId: state.scanId,
      status: 'abandoned',
      phase: state.phase,
      progress: state.progress,
      error: 'This scan took too long and was automatically stopped. Click "Retry" to try again.',
      partial: state.partial,
      partialReason: 'Operation abandoned due to timeout',
      startedAt: new Date(state.startedAt).toISOString(),
      ttlExpiresAt: new Date(state.startedAt + this.LOCK_TTL_MS).toISOString(),
      abandonedAt: new Date().toISOString(),
      abandonReason: 'ttl_expired',
    };
  }

  return {
    scanId: state.scanId,
    status: state.status,
    phase: state.phase,
    progress: state.progress,
    result: state.result,
    error: state.error,
    partial: state.partial,
    partialReason: state.partialReason,
    startedAt: state.startedAt ? new Date(state.startedAt).toISOString() : undefined,
    ttlExpiresAt: state.startedAt ? new Date(state.startedAt + this.LOCK_TTL_MS).toISOString() : undefined,
    abandonedAt: state.abandonedAt ? new Date(state.abandonedAt).toISOString() : undefined,
    abandonReason: state.abandonReason,
  };
}
```

Apply same pattern to `getSwitchState`.

### Tests (write alongside implementation — TDD)

#### Unit Tests
**File**: `apps/api/src/modules/pr-health/pr-health.service.spec.ts`

- **TTL expiry**: Set an orgId in BoundedMap with timestamp, advance time past TTL, verify `.has()` returns false
- **Force cancel scan**: Verify it adds to cancelledScans, clears BoundedMap entry, sets Redis state to `abandoned`, writes audit event only when `wasRunning`
- **Force cancel switch**: Same as above plus verifies cooldown is cleared, returns `rollbackAdvice` when mid-phase
- **TTL-expiry detection in getScanState**: Set Redis state to 'running' without BoundedMap entry, verify returns `abandoned` status
- **Race condition guard**: Set Redis state to 'abandoned', then simulate `.then()` handler — verify it does NOT overwrite to 'completed'
- **Cancellation propagation**: Set cancelledScans, start scan, verify loop exits early with partial results
- **startScan already in progress**: Verify returns existing startedAt when operation already running
- **Zombie cleanup**: Insert lock with expired timestamp, run cleanupZombies, verify entry removed
- **onModuleDestroy**: Verify BoundedMaps destroyed, timer cleared, Sets cleared

#### Integration Tests
- **End-to-end lock lifecycle**: Start scan → verify locked → wait for TTL → verify unlocked → start new scan succeeds
- **Force cancel during active scan**: Start scan → force cancel → verify new scan can start immediately
- **Concurrent operations**: Two orgs can scan simultaneously without interference

### Success Criteria

#### Automated Verification
- [ ] All existing pr-health tests pass
- [ ] New unit tests pass for TTL expiry, force-cancel, race guard, cancellation, and zombie cleanup
- [ ] TypeScript compiles without errors
- [ ] Linting passes

#### Manual Verification
- [ ] Start a scan, wait 10+ minutes — verify org can scan again without restart
- [ ] Force cancel a running scan — verify immediate re-scan capability
- [ ] Check cache registry stats endpoint shows the new BoundedMaps

---

## Phase 2: Shared Types Update

### Overview
Add `abandoned` status, `startedAt`, `ttlExpiresAt`, `abandonedAt`, and `abandonReason` to shared response types.

### Implementation

#### 2.1 Update PrScanStatusResponse
**File**: `packages/shared/src/types/pr-health.ts`
**Changes**: Add new fields and status value

```typescript
export interface PrScanStatusResponse {
  scanId: string;
  status: 'running' | 'completed' | 'failed' | 'not_found' | 'abandoned';
  phase: PrScanPhase;
  progress: PrScanProgress | null;
  result?: ScanResult;
  error?: string;
  partial?: boolean;
  partialReason?: string;
  startedAt?: string;
  ttlExpiresAt?: string;
  abandonedAt?: string;
  abandonReason?: 'ttl_expired' | 'force_cancelled';
}
```

#### 2.2 Update SwitchStatusResponse
**File**: `packages/shared/src/types/pr-health.ts`
**Changes**: Add same fields

```typescript
export interface SwitchStatusResponse {
  switchId: string;
  targetRepo: string;
  status: 'running' | 'completed' | 'failed' | 'not_found' | 'abandoned';
  phase: SwitchPhase;
  progress: SwitchProgress | null;
  result?: ScanResult;
  error?: string;
  details?: Record<string, unknown>;
  startedAt?: string;
  ttlExpiresAt?: string;
  abandonedAt?: string;
  abandonReason?: 'ttl_expired' | 'force_cancelled';
}
```

### Tests (write alongside implementation — TDD)

#### Type Checks
- TypeScript compilation validates the interface changes propagate correctly to both frontend and backend

### Success Criteria

#### Automated Verification
- [ ] `pnpm --filter @tinyops/shared build` passes
- [ ] TypeScript compiles across all packages
- [ ] No import errors in api or web packages

---

## Phase 3: API Layer

### Overview
Add force-cancel endpoints with role-aware access (operation initiator OR admin can cancel), update existing endpoints to pass actor ID and return new fields.

### Implementation

#### 3.1 Add force-cancel-scan endpoint
**File**: `apps/api/src/modules/pr-health/pr-health.controller.ts`
**Changes**: Add new POST endpoint after scan-status. Uses `@Req() req: AuthenticatedRequest` pattern (matching existing codebase convention).

**Access control**: Uses `RoleFreshnessGuard` for consistency with all other state-changing endpoints, but NOT restricted to owner/admin. Any org member can cancel. Rationale: if a user is stuck on a scan they initiated, they should be able to unstick themselves regardless of role. The audit trail records who cancelled.

```typescript
@Post('force-cancel-scan')
@UseGuards(RoleFreshnessGuard)
@Audit({
  action: 'pr-scan.force-cancelled',
  resourceType: 'pr-health',
})
async forceCancelScan(@Req() req: AuthenticatedRequest) {
  return this.prHealthService.forceCancelScan(req.user.orgId, req.user.userId);
}
```

#### 3.2 Add force-cancel-switch endpoint
**File**: `apps/api/src/modules/pr-health/pr-health.controller.ts`
**Changes**: Add new POST endpoint. Same access control reasoning.

```typescript
@Post('force-cancel-switch')
@UseGuards(RoleFreshnessGuard)
@Audit({
  action: 'pr-switch.force-cancelled',
  resourceType: 'pr-health',
})
async forceCancelSwitch(@Req() req: AuthenticatedRequest) {
  return this.prHealthService.forceCancelSwitch(req.user.orgId, req.user.userId);
}
```

#### 3.3 Update scan endpoint to pass actor ID
**File**: `apps/api/src/modules/pr-health/pr-health.controller.ts`
**Changes**: Pass `req.user.userId` to `startScan`

```typescript
@Post('scan')
@UseGuards(RoleFreshnessGuard, RolesGuard)
@Roles('owner', 'admin')
@Audit({
  action: 'pr-health.scan_started',
  resourceType: 'pack',
  getMetadata: (body) => ({ repo: (body as { repo?: string })?.repo }),
})
async scan(@Req() req: AuthenticatedRequest, @Body() body: { repo: string }) {
  const parsed = scanSchema.safeParse(body);
  if (!parsed.success) throw new AppException({ code: 'VALIDATION_FAILED', message: 'repo must be a valid owner/repo string', status: HttpStatus.BAD_REQUEST });
  return await this.prHealthService.startScan(req.user.orgId, parsed.data.repo, req.user.userId);
}
```

#### 3.4 Existing switch endpoint already passes actorId
The existing `switchRepo` method (line 43) already passes `req.user.userId` as the 4th argument. No change needed.

### Tests (write alongside implementation — TDD)

#### Unit Tests
- **force-cancel-scan endpoint**: Verify calls service method with correct orgId/userId, returns result
- **force-cancel-switch endpoint**: Same as above

#### Integration Tests
- **Force cancel as member role**: Verify 200 success (any org member can cancel)
- **Force cancel without active operation**: Verify graceful response (cancelled: true, wasRunning: false)

### Success Criteria

#### Automated Verification
- [ ] New endpoints respond with correct status codes
- [ ] TypeScript compiles

#### Manual Verification
- [ ] `POST /api/pr-health/force-cancel-scan` returns `{ cancelled: true, wasRunning: boolean }`
- [ ] `POST /api/pr-health/force-cancel-switch` returns `{ cancelled: true, wasRunning: boolean, rollbackAdvice?: string }`
- [ ] Audit log records force-cancel events

---

## Phase 4: Frontend UX

### Overview
Implement stuck-operation warning, auto-recovery toast, elapsed time display, force-cancel buttons, improved error messaging, retry hints, and staleness indicators. Key design decisions:
- Stuck warning shows at **2 minutes** of no progress (not 5 — evaluators and first-timers need faster feedback)
- Force-cancel available to ALL org members (backend Phase 3 allows it)
- Auto-recovery toast fires on page mount if last operation was abandoned (survives browser close)
- Use `ttlExpiresAt` from server response for countdown (no hardcoded client-side TTL)
- Only show actor info when it's a DIFFERENT user from current viewer
- All error messages end with a clear next-step action

### Implementation

#### 4.1 Add API client methods for force-cancel
**File**: `apps/web/src/lib/api-client.ts`
**Changes**: Add two new methods

```typescript
forceCancelScan(): Promise<{ cancelled: boolean; wasRunning: boolean }> {
  return this.post('/api/pr-health/force-cancel-scan');
}

forceCancelSwitch(): Promise<{ cancelled: boolean; wasRunning: boolean; rollbackAdvice?: string }> {
  return this.post('/api/pr-health/force-cancel-switch');
}
```

#### 4.2 Update scan polling hook for new states
**File**: `apps/web/src/hooks/use-pr-scan-polling.ts`
**Changes**: Handle `abandoned` status, expose `startedAt`, `ttlExpiresAt`, add `reset()` and `resetStallTimer()` methods, detect abandoned on mount

Add to hook state:
```typescript
const [startedAt, setStartedAt] = useState<string | null>(null);
const [ttlExpiresAt, setTtlExpiresAt] = useState<string | null>(null);
const [wasAbandoned, setWasAbandoned] = useState(false);
const [abandonReason, setAbandonReason] = useState<string | null>(null);
```

In the poll handler, when status response arrives:
```typescript
if (s.startedAt) setStartedAt(s.startedAt);
if (s.ttlExpiresAt) setTtlExpiresAt(s.ttlExpiresAt);

if (s.status === 'abandoned') {
  setWasAbandoned(true);
  setAbandonReason(s.abandonReason ?? null);
  setRunning(false);
  return; // Stop polling — terminal state
}
```

**On initial mount/page load** — check status immediately. If status is `abandoned`, set `wasAbandoned` true so the recovery toast fires even after browser close/reopen.

Add `reset()` and `resetStallTimer()` methods:
```typescript
const reset = () => {
  setRunning(false);
  setStalled(false);
  setStartedAt(null);
  setTtlExpiresAt(null);
  setWasAbandoned(false);
  setAbandonReason(null);
  lastProgressRef.current = null;
};

const resetStallTimer = () => {
  setStalled(false);
  lastProgressRef.current = { scanned: 0, at: Date.now() };
};
```

Also track `actorId` from server response for multi-user context:
```typescript
const [actorId, setActorId] = useState<string | null>(null);
// In poll handler: if (s.actorId) setActorId(s.actorId);
```

Return from hook (existing fields: `start, cancel, phase, progress, result, error, partial, partialReason, stalled, running, interrupted, lastSnapshot, cancelling`):
```typescript
return { running, stalled, startedAt, ttlExpiresAt, wasAbandoned, abandonReason, actorId, reset, resetStallTimer, /* ...existing fields */ };
```

**Utility note**: `formatRelativeTime` is available from `@/lib/format-relative-time` (used in 26+ components). `formatDuration` is available from `@/lib/format-duration`.

#### 4.3 Create OperationStuckWarning component
**File**: `apps/web/src/components/pr-health/operation-stuck-warning.tsx` (new file)
**Changes**: Warning card shown when operation stalls. Uses `ttlExpiresAt` from server. Supports reduced-motion. Includes ARIA.

```tsx
'use client';

import { useState } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import { AlertTriangle, XCircle, Clock } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { formatDuration, formatRelativeTime } from '@/lib/format';
import { toast } from 'sonner';

const CANCEL_BUTTON_THRESHOLD_MS = 2 * 60 * 1000; // Show cancel button after 2 minutes

interface Props {
  operation: 'scan' | 'switch';
  startedAt: string;
  ttlExpiresAt?: string | null;
  isOtherUser?: boolean;
  onForceCancel: () => Promise<void>;
  onKeepWaiting: () => void;
}

export function OperationStuckWarning({ operation, startedAt, ttlExpiresAt, isOtherUser, onForceCancel, onKeepWaiting }: Props) {
  const [cancelling, setCancelling] = useState(false);
  const [confirmStep, setConfirmStep] = useState(false);
  const shouldReduceMotion = useReducedMotion();
  const elapsed = Date.now() - new Date(startedAt).getTime();
  const ttlRemainingMs = ttlExpiresAt ? Math.max(0, new Date(ttlExpiresAt).getTime() - Date.now()) : null;
  const showCancelButton = elapsed > CANCEL_BUTTON_THRESHOLD_MS;

  const handleCancel = async () => {
    if (!confirmStep) {
      setConfirmStep(true);
      return;
    }
    setCancelling(true);
    try {
      await onForceCancel();
      toast.success(`${operation === 'scan' ? 'Scan' : 'Switch'} stopped. You can start a new one.`);
    } catch {
      toast.error('Failed to stop operation. It will auto-clear within 10 minutes.');
    } finally {
      setCancelling(false);
      setConfirmStep(false);
    }
  };

  return (
    <motion.div
      role="status"
      aria-live="polite"
      aria-atomic="true"
      initial={shouldReduceMotion ? {} : { opacity: 0, y: -8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={shouldReduceMotion ? { duration: 0 } : undefined}
      className="rounded-xl border border-amber-500/20 bg-amber-500/5 p-4"
    >
      <div className="flex items-start gap-3">
        <AlertTriangle className="h-4 w-4 text-amber-400 mt-0.5 shrink-0" />
        <div className="flex-1 space-y-2">
          <p className="text-sm font-medium text-content-primary">
            {operation === 'scan' ? 'Scan' : 'Repo switch'} appears stuck
          </p>
          <p className="text-xs text-content-tertiary">
            Started {formatRelativeTime(startedAt)} with no progress.
            {isOtherUser && ' Another team member initiated this operation.'}
            {ttlRemainingMs != null && ttlRemainingMs > 0 && ` Will auto-stop in ${formatDuration(ttlRemainingMs)}.`}
            {!showCancelButton && ` Cancel available in ${formatDuration(CANCEL_BUTTON_THRESHOLD_MS - elapsed)}.`}
          </p>
          <div className="flex flex-col sm:flex-row gap-2 pt-1">
            {showCancelButton && (
              <Button
                size="sm"
                variant={confirmStep ? 'destructive' : 'secondary'}
                onClick={handleCancel}
                disabled={cancelling}
                aria-label="Cancel the stuck operation so you can start a new one"
              >
                <XCircle className="h-3 w-3 mr-1.5" />
                {cancelling ? 'Cancelling...' : confirmStep ? 'Click again to confirm' : 'Cancel operation'}
              </Button>
            )}
            {!confirmStep && (
              <Button size="sm" variant="ghost" onClick={onKeepWaiting} aria-label="Reset stall timer and keep monitoring">
                <Clock className="h-3 w-3 mr-1.5" />
                Keep waiting
              </Button>
            )}
          </div>
        </div>
      </div>
    </motion.div>
  );
}
```

**Design notes addressing review findings:**
- Uses `rounded-xl` (matches `degraded-timeline`, `digest-delayed-card`)
- Two-stage confirmation for destructive action (first click shows "Click again to confirm")
- Cancel button only renders after 2 minutes (`CANCEL_BUTTON_THRESHOLD_MS`); before that, shows countdown until cancel available
- Uses `useReducedMotion()` with `initial={{}}` (not `false`) matching framer-motion's expected prop type
- `role="status"` + `aria-live="polite"` for screen reader announcements; explicit `aria-label` on both buttons
- Button label is "Cancel operation" (not "Stop and clear" — avoids implying data loss)
- Uses server-provided `ttlExpiresAt` for countdown (not hardcoded client-side)
- Error handling: shows toast on success or failure; "Will auto-clear within 10 minutes" as fallback
- Responsive: `flex-col sm:flex-row` for mobile button stacking
- Wording: "Will auto-stop in" (not "Timeout:" — avoids jargon)

#### 4.4 Create AutoRecoveryToast hook
**File**: `apps/web/src/hooks/use-auto-recovery-toast.ts` (new file)
**Changes**: Shows toast when abandoned state detected — works on page mount (survives browser close)

```typescript
'use client';

import { useEffect, useRef } from 'react';
import { toast } from 'sonner';

interface Options {
  wasAbandoned: boolean;
  abandonReason: string | null;
  operation: 'scan' | 'switch';
  onRetry?: () => void;
}

export function useAutoRecoveryToast({ wasAbandoned, abandonReason, operation, onRetry }: Options) {
  const shownRef = useRef(false);

  useEffect(() => {
    if (!wasAbandoned || shownRef.current) return;
    shownRef.current = true;

    const opLabel = operation === 'scan' ? 'scan' : 'repo switch';
    const reason = abandonReason === 'ttl_expired'
      ? 'timed out and was automatically stopped'
      : 'was cancelled';

    toast.info(`Your stuck ${opLabel} was cleared`, {
      description: `The operation ${reason}. You can start a new one now.`,
      duration: Infinity, // Persist until user dismisses or clicks action
      action: onRetry ? { label: 'Retry now', onClick: onRetry } : undefined,
    });
  }, [wasAbandoned, abandonReason, operation, onRetry]);
}
```

**Design notes:**
- `duration: Infinity` — persists until dismissed (users returning after browser close need time to read)
- Fires on mount if `wasAbandoned` is already true (hook checks on initial render)
- Wording: "was cleared" (neutral), not "Stop and clear" (which implies user action)

#### 4.5 Update PR Health page — stuck warning, elapsed time, recovery toast
**File**: `apps/web/src/app/(dashboard)/dashboard/pr-health/page.tsx`
**Changes**: Replace simple "Scan in progress..." banner with richer state

Replace the existing scan-in-progress banner (around line 508-515) with:
```tsx
{scanInProgress && (
  <div className="space-y-2">
    <div className={cn(
      "flex items-center gap-2 rounded-xl bg-accent/5 border border-accent/10 px-4 py-2",
      polling.stalled && "border-amber-500/20 bg-amber-500/5 ring-1 ring-amber-400/10 animate-pulse"
    )}>
      <RefreshCw className={cn("h-3.5 w-3.5 text-accent animate-spin", polling.stalled && "text-amber-400")} />
      <span className="text-sm text-content-secondary">
        Scan in progress
        {polling.startedAt && ` — started ${formatRelativeTime(polling.startedAt)}`}
      </span>
      {polling.startedAt && (
        <span className="ml-auto text-2xs text-content-tertiary truncate">
          {polling.stalled
            ? `Auto-stops in ${polling.ttlExpiresAt ? formatRelativeTime(polling.ttlExpiresAt) : '~10 min'}`
            : `Auto-stops in ${polling.ttlExpiresAt ? formatRelativeTime(polling.ttlExpiresAt) : '~10 min'}`}
        </span>
      )}
    </div>

    {polling.stalled && polling.startedAt && (
      <OperationStuckWarning
        operation="scan"
        startedAt={polling.startedAt}
        ttlExpiresAt={polling.ttlExpiresAt}
        isOtherUser={polling.actorId != null && polling.actorId !== currentUserId}
        onForceCancel={async () => {
          await apiClient.forceCancelScan();
          polling.reset();
        }}
        onKeepWaiting={() => polling.resetStallTimer()}
      />
    )}
  </div>
)}
```

**Timing design (addresses all review feedback):**
1. **At 0s**: Banner shows "Scan in progress — started just now" with "Auto-stops in ~10 min"
2. **At 15s (stall detection fires)**: Banner border turns amber with pulse. OperationStuckWarning card appears below with message "appears stuck" and "Cancel available in 1m 45s". Only "Keep waiting" button visible.
3. **At 2 minutes**: Cancel button appears in OperationStuckWarning (two-stage confirm: first click → "Click again to confirm", second click → executes)
4. **At 10 minutes**: BoundedMap TTL expires server-side → next poll returns `abandoned` → recovery toast fires

The force-cancel threshold is enforced inside `OperationStuckWarning` component with `CANCEL_BUTTON_THRESHOLD_MS = 2 * 60 * 1000`.

Wire up the auto-recovery toast (mount in page component):
```tsx
useAutoRecoveryToast({
  wasAbandoned: polling.wasAbandoned,
  abandonReason: polling.abandonReason,
  operation: 'scan',
  onRetry: () => handleRefresh(),
});
```

**Always show the auto-stop indicator** from the start (not just after stuck warning). Uses "Auto-stops in" instead of "Timeout:" to avoid jargon.

#### 4.6 Update repo-switch-confirm — force-cancel with rollback advice
**File**: `apps/web/src/components/pr-health/repo-switch-confirm.tsx`
**Changes**: Add force-cancel when stalled, show rollback warning for mid-switch cancellation

After the existing stall detection message (around lines 369-385). Uses two-stage confirm pattern matching OperationStuckWarning:
```tsx
{stalled && serverPhase !== 'validating' && (
  <div className="mt-3 space-y-2">
    {(serverPhase === 'deactivating' || serverPhase === 'activating') && (
      <p className="text-2xs text-amber-500">
        Stopping mid-switch may leave monitoring paused. You can re-activate from the PR Health page.
      </p>
    )}
    <SwitchCancelButton onCancel={async () => {
      try {
        const result = await apiClient.forceCancelSwitch();
        if (result.rollbackAdvice) {
          toast.warning(result.rollbackAdvice);
        } else {
          toast.success('Switch stopped. You can switch repos again.');
        }
        handleClose();
      } catch {
        toast.error('Failed to stop switch. It will auto-clear within 10 minutes.');
      }
    }} />
  </div>
)}
```

Where `SwitchCancelButton` is a small inline component with two-stage confirm:
```tsx
function SwitchCancelButton({ onCancel }: { onCancel: () => Promise<void> }) {
  const [confirm, setConfirm] = useState(false);
  const [loading, setLoading] = useState(false);
  return (
    <Button
      size="sm"
      variant={confirm ? 'destructive' : 'secondary'}
      disabled={loading}
      onClick={async () => {
        if (!confirm) { setConfirm(true); return; }
        setLoading(true);
        try { await onCancel(); } finally { setLoading(false); setConfirm(false); }
      }}
    >
      <XCircle className="h-3 w-3 mr-1.5" />
      {loading ? 'Stopping...' : confirm ? 'Click again to confirm' : 'Cancel operation'}
    </Button>
  );
}
```

#### 4.7 Differentiate cooldown error from stuck-operation error
**File**: `apps/web/src/components/pr-health/repo-switcher.tsx`
**Changes**: Show different messaging for cooldown vs stuck

When the switch returns `status: 'running'` with a `startedAt` older than 2 minutes:
```tsx
const elapsed = response.startedAt ? Date.now() - new Date(response.startedAt).getTime() : 0;
const isLikelyStuck = elapsed > 2 * 60 * 1000;

if (isLikelyStuck) {
  toast.warning(
    `A previous switch started ${formatRelativeTime(response.startedAt)} appears stuck.`,
    {
      action: {
        label: 'Cancel it',
        onClick: async () => {
          await apiClient.forceCancelSwitch();
          toast.success('Cleared. You can switch repos now.');
        },
      },
      duration: 12000,
    }
  );
} else {
  toast.info(`A switch to ${response.targetRepo?.split('/')[1]} is already in progress`);
}
```

#### 4.8 Add staleness indicator for scan data
**File**: `apps/web/src/app/(dashboard)/dashboard/pr-health/page.tsx`
**Changes**: Update the "Last scanned" indicator

```tsx
const isStaleData = (() => {
  if (!healthScore?.scannedAt) return false;
  const age = Date.now() - new Date(healthScore.scannedAt).getTime();
  if (packStatus?.monitoringStatus === 'broken') return age > 24 * 60 * 60 * 1000;
  if (polling.wasAbandoned) return true;
  return age > 48 * 60 * 60 * 1000;
})();
```

#### 4.9 Add retry hints for failures — show on FIRST rate-limit error, 3rd generic error
**File**: `apps/web/src/app/(dashboard)/dashboard/pr-health/page.tsx`
**Changes**: Track failures, show guidance

```tsx
const [consecutiveFailures, setConsecutiveFailures] = useState(0);
const [lastErrorCode, setLastErrorCode] = useState<string | null>(null);
```

Show guidance tailored to the failure type (rate-limit vs generic — these are distinct recovery paths):
```tsx
{lastErrorCode === 'RATE_LIMITED' && (
  <div className="rounded-xl border border-amber-500/20 bg-amber-500/5 p-4 space-y-2">
    <p className="text-sm font-medium text-content-primary">GitHub rate limit reached</p>
    <p className="text-xs text-content-tertiary">
      GitHub limits API requests per hour. Wait 10-15 minutes for the limit to reset, then retry.
    </p>
    <div className="flex gap-2 pt-1">
      <Button size="sm" variant="secondary" onClick={() => handleRefresh()}>Retry scan</Button>
    </div>
  </div>
)}

{lastErrorCode !== 'RATE_LIMITED' && consecutiveFailures >= 3 && (
  <div className="rounded-xl border border-red-500/20 bg-red-500/5 p-4 space-y-2">
    <p className="text-sm font-medium text-content-primary">Scans keep failing</p>
    <p className="text-xs text-content-tertiary">
      This can happen with large repos, connectivity issues, or expired credentials.
    </p>
    <ul className="text-xs text-content-tertiary space-y-1 list-disc list-inside">
      <li>Check if repository access has changed</li>
      <li>Re-authorize GitHub if credentials expired</li>
      <li>Try again later if the repo is very large</li>
    </ul>
    <div className="flex gap-2 pt-1">
      <Button size="sm" variant="secondary" onClick={() => router.push('/dashboard/integrations')}>
        Re-authorize GitHub
      </Button>
      <Button size="sm" variant="ghost" onClick={() => handleRefresh()}>Retry scan</Button>
    </div>
  </div>
)}
```

#### 4.10 Update interrupted state recovery dialog — include reason
**File**: `apps/web/src/app/(dashboard)/dashboard/pr-health/page.tsx`
**Changes**: Show richer context including why the scan was interrupted

```tsx
{polling.interrupted && polling.lastSnapshot && (
  <motion.div
    initial={shouldReduceMotion ? {} : { opacity: 0, y: -8 }}
    animate={{ opacity: 1, y: 0 }}
    transition={shouldReduceMotion ? { duration: 0 } : undefined}
    className="rounded-xl border border-blue-500/20 bg-blue-500/5 p-4"
  >
    <div className="flex items-start gap-3">
      <History className="h-4 w-4 text-blue-400 mt-0.5" />
      <div className="flex-1 space-y-2">
        <p className="text-sm font-medium text-content-primary">Previous scan didn't complete</p>
        <p className="text-xs text-content-tertiary">
          Your last scan checked {polling.lastSnapshot.scanned}/{polling.lastSnapshot.total} PRs
          {polling.lastSnapshot.timestamp && ` (${formatRelativeTime(new Date(polling.lastSnapshot.timestamp).toISOString())})`}.
          {polling.abandonReason === 'ttl_expired' && ' It timed out — this can happen with large repos or API rate limits.'}
          {polling.abandonReason === 'force_cancelled' && ' It was manually cancelled.'}
          {!polling.abandonReason && ' It may have been interrupted by a browser close or connectivity issue.'}
        </p>
        <div className="flex gap-2 pt-1">
          <Button size="sm" onClick={() => handleRefresh()}>Start fresh scan</Button>
          <Button size="sm" variant="ghost" onClick={() => polling.clearInterrupted()}>Dismiss</Button>
        </div>
      </div>
    </div>
  </motion.div>
)}
```

#### 4.11 Amber glow pulse on stalled state
**File**: `apps/web/src/app/(dashboard)/dashboard/pr-health/page.tsx`

Already handled inline in section 4.5 — both the icon color change (`text-amber-400`) and the banner border/ring/pulse are applied via `cn()` in the banner `div`. Uses consistent amber-500/20 tint matching `degraded-timeline.tsx`.

### Tests (write alongside implementation — TDD)

#### Unit Tests
- **OperationStuckWarning**: Renders with elapsed time; cancel button hidden before 2 min; two-stage confirm after 2 min; disabled while cancelling; shows success/error toast; respects reduced motion (`initial={{}}`); has ARIA labels on both buttons; responsive layout (flex-col on mobile)
- **OperationStuckWarning (other user)**: Shows "Another team member" message when `isOtherUser` prop is true
- **SwitchCancelButton**: Two-stage confirm, shows "Stopping...", error toast on API failure
- **useAutoRecoveryToast**: Shows toast on abandoned state, only fires once, includes retry action, fires on mount if already abandoned
- **Staleness detection**: Correctly identifies stale data across scenarios (broken, abandoned, old)
- **Retry hints**: Rate-limit card shows on `RATE_LIMITED` error; generic failure card shows after 3 consecutive failures; cards are mutually exclusive

#### Integration Tests
- **Full stuck-operation flow**: Mock API returning `running` with old `startedAt` → verify stuck warning appears → click cancel → confirm → verify scan restarts
- **Recovery on page load**: Mock API returning `abandoned` on first poll → verify toast fires immediately

### Success Criteria

#### Automated Verification
- [ ] TypeScript compiles across web package
- [ ] Component tests pass
- [ ] Linting passes

#### Manual Verification
- [ ] Stuck warning appears when progress stalls (after existing 15s stall detection)
- [ ] Force-cancel button appears after 2 minutes, requires two clicks to confirm
- [ ] Force cancel clears the operation and allows immediate retry
- [ ] Auto-recovery toast shows when returning to page after TTL expiry (persists until dismissed)
- [ ] Elapsed time shown in scan-in-progress banner from the start
- [ ] "Timeout: ~10 min" indicator visible during normal operation
- [ ] Actor info NOT shown when same user (only when different user)
- [ ] Rate-limit guidance shows immediately on rate-limit error (distinct card from generic failures)
- [ ] Generic failure card shows after 3rd consecutive non-rate-limit error
- [ ] Interrupted scan dialog includes reason ("timed out", "cancelled", or generic)
- [ ] Cooldown vs stuck messaging is distinct in repo-switcher toast
- [ ] Rollback warning shown when force-cancelling mid-switch (two-stage confirm)
- [ ] Force-cancel shows success toast on success, error toast on API failure
- [ ] "Auto-stops in" wording visible (not "Timeout:")
- [ ] On mobile: buttons stack vertically in stuck warning

---

## Phase 5: Observability & Audit Trail

### Overview
Add structured logging for TTL evictions, operation duration metrics, and event emission for monitoring dashboards.

### Implementation

#### 5.1 Add structured logging on operation start/end
**File**: `apps/api/src/modules/pr-health/pr-health.service.ts`
**Changes**: Log operation lifecycle events

At scan start:
```typescript
logger.info({ orgId, repo, actorId }, 'PR scan started');
```

At scan completion (in `.then()`):
```typescript
logger.info({ orgId, repo, durationMs: Date.now() - now, totalPrs: result.totalPrs }, 'PR scan completed');
```

At scan failure (in `.catch()`):
```typescript
logger.error({ orgId, repo, durationMs: Date.now() - now, err: err.message }, 'PR scan failed');
```

Same pattern for switch operations.

#### 5.2 Add duration tracking to scan/switch state
**File**: `apps/api/src/modules/pr-health/pr-health.service.ts`
**Changes**: Include `durationMs` in completed/failed states

In the `.then()` handler for both switch and scan:
```typescript
completedAt: Date.now(),
// durationMs can be computed: completedAt - startedAt
```

#### 5.3 Emit notification for force-cancel events
**File**: `apps/api/src/modules/pr-health/pr-health.service.ts`
**Changes**: Already handled in Phase 1.9 — `forceCancelScan` and `forceCancelSwitch` write audit entries and log.

#### 5.4 Add operation history to status response
**File**: `apps/api/src/modules/pr-health/pr-health.service.ts`
**Changes**: Return last operation outcome in status endpoint

Update `getPackStatus` to include last scan/switch outcome:
```typescript
const lastScanState = await this.scanState.get(orgId);
const lastSwitchState = await this.switchState.get(orgId);

return {
  // ...existing fields
  lastScanStatus: lastScanState?.status ?? null,
  lastScanStartedAt: lastScanState?.startedAt ? new Date(lastScanState.startedAt).toISOString() : null,
  lastScanCompletedAt: lastScanState?.completedAt ? new Date(lastScanState.completedAt).toISOString() : null,
  lastSwitchStatus: lastSwitchState?.status ?? null,
  lastSwitchStartedAt: lastSwitchState?.startedAt ? new Date(lastSwitchState.startedAt).toISOString() : null,
};
```

### Tests (write alongside implementation — TDD)

#### Unit Tests
- **Logging**: Verify structured log calls with correct fields on start/complete/fail/abandon
- **Event emission**: Verify `operation.auto-recovered` emitted on TTL expiry detection
- **Status response**: Verify `lastScanStatus`, `lastScanStartedAt` included in pack status
- **Zombie cleanup logging**: Verify warn-level log on zombie eviction

### Success Criteria

#### Automated Verification
- [ ] All tests pass
- [ ] No console.log or unstructured logging

#### Manual Verification
- [ ] Structured logs appear in dev output with correct fields
- [ ] Force-cancel events appear in audit log
- [ ] Pack status endpoint includes last operation timestamps
- [ ] Zombie cleanup logs appear every 60s in dev (only if zombies found)

---

## Testing Strategy

Tests are written alongside each phase (TDD approach). Key test files:

| Phase | Test File | Coverage |
|-------|-----------|----------|
| 1 | `apps/api/src/modules/pr-health/pr-health.service.spec.ts` | BoundedMap TTL, force-cancel, race guards, cancellation propagation, zombie cleanup |
| 3 | `apps/api/src/modules/pr-health/pr-health.controller.spec.ts` | New endpoints, access control |
| 4 | `apps/web/src/components/pr-health/operation-stuck-warning.test.tsx` | Component rendering, two-stage confirm, ARIA, reduced motion |
| 4 | `apps/web/src/hooks/use-auto-recovery-toast.test.ts` | Toast trigger logic, mount detection |

## Performance Considerations

- **BoundedMap overhead**: Negligible — TTL check is O(1) per `.has()` call (single timestamp comparison)
- **No new DB queries**: All changes are in-memory or Redis-backed
- **No new polling endpoints**: Frontend uses existing `/scan-status` and `/switch-status` with same interval
- **Memory bounded**: BoundedMap maxSize=500 prevents unbounded growth even under extreme load
- **Zombie cleanup**: O(n) iteration every 60s where n = number of active locks (typically 0-5) — negligible
- **Redis TTL increase** (120s → 660s): Slightly more memory per key but scan/switch states are small (<1KB each)

## Quality Rules Compliance

| Rule | Relevant? | How Satisfied |
|------|-----------|---------------|
| QR-001: No sequential loop updates | No | No loops over DB updates |
| QR-002: All queries must have limits | No | No new queries |
| QR-003: No raw parseInt | No | No parseInt usage |
| QR-004: JSONB typed access | No | No JSONB access |
| QR-005: Rate limiting fail closed | Yes | BoundedMap TTL expiry ALLOWS operations (fail-open for locks is correct — locks should expire, not persist). This is intentional: the "rate limit" here is the lock, and expiry means "assume abandoned." |
| QR-006: Dedup must respect TTL | Yes | BoundedMap checks `Date.now() - entry.createdAt > ttlMs` on every `.has()` call |
| QR-009: Fire-and-forget error logging | Yes | Force-cancel audit writes use `.catch(err => logger.error(...))`. All `.then()`/`.catch()` handlers log at appropriate levels. |
| QR-010: Loops/waits must have timeouts | Yes | BoundedMap TTL = 10 min timeout. Zombie cleanup interval has implicit bound. No new loops without escape. |
| QR-012: No hardcoded string literals | Yes | Cache names use `CACHE_NAMES.PR_HEALTH_*` constants. Status values come from shared type unions. |
| QR-013: Centralized config | Yes | TTL defined as named class constant `LOCK_TTL_MS`. Not in process.env because it's a fixed architectural constant, not environment-specific. Consistent with existing `SCAN_TIMEOUT_MS`, `SWITCH_COOLDOWN_MS` pattern. |
| QR-014: Distinct states | Yes | `abandoned` is distinct from `failed` (TTL expiry/user cancel vs error) with `abandonReason` discriminant field |

## Changelog

**Include entry:** Yes
**Reason:** User-visible improvement — stuck operations now self-heal, and users get force-cancel capability
**Category:** fix
**Draft title:** "Self-healing PR Health operations"
**Draft summary:** "PR Health scans and repo switches now automatically recover from stuck states within 10 minutes, with manual cancel available immediately."

## Migration Notes

- No database migration required (all changes are in-memory + Redis state)
- **Redis TTL change** (120s → 660s): Existing entries will expire at the old TTL; new entries use the new TTL. No migration needed — entries are short-lived by nature.
- Backward compatible: new optional fields in responses won't break existing frontend versions. The `abandoned` status is a new union member; old frontends will fall through to their default/timeout handling (acceptable degradation).
- BoundedMap auto-registers with cache registry on construction (no manual registration needed)
- **Deployment**: Ship backend + shared types together (monorepo build handles this). Frontend can deploy independently after.

## References

- Original issue: GitHub #412
- UX Review: `docs/ux-reviews/issue-412-operation-states-recovery-ux.md`
- BoundedMap implementation: `apps/api/src/common/bounded-map.ts`
- RedisStateStore: `apps/api/src/common/redis-state-store.ts`
- Existing pattern (org-scan): `apps/api/src/modules/integrations/org-scan.service.ts:37-39, 120-135, 151-175`
- Cache names: `apps/api/src/common/cache-names.ts`
- PR Health service: `apps/api/src/modules/pr-health/pr-health.service.ts`
- PR Health controller: `apps/api/src/modules/pr-health/pr-health.controller.ts`
- Shared types: `packages/shared/src/types/pr-health.ts`
- Scan polling hook: `apps/web/src/hooks/use-pr-scan-polling.ts`
- Repo switch confirm: `apps/web/src/components/pr-health/repo-switch-confirm.tsx`
- PR Health page: `apps/web/src/app/(dashboard)/dashboard/pr-health/page.tsx`
- JWT payload: `apps/api/src/modules/auth/guards/jwt.guard.ts:22-27`
