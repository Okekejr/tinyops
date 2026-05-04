## AI Context Summary

- **Purpose**: Fix org scan state TTL expiry that causes scans to appear failed for large orgs, plus harden frontend resilience
- **Use When**: Implementing issue #254 — org scan TTL bug fix and UX hardening
- **Key Components**: OrgScanService, RedisStateStore, OrgScanReveal, scan-snapshot, scan-message, shared types
- **Critical Dependencies**: Redis (via ioredis), Framer Motion, sonner (toast), scan-snapshot localStorage layer
- **Common Patterns**: RedisStateStore SETEX with TTL refresh, polling with adaptive intervals, localStorage snapshots (see `use-pr-scan-polling.ts`)
- **Related Files**: `org-scan.service.ts`, `redis-state-store.ts`, `org-scan-reveal.tsx`, `scan-snapshot.ts`, `use-pr-scan-polling.ts`, `org-scan.service.test.ts`

# Fix Org Scan State TTL Expiry (#254) — Implementation Plan

## Skills To Be Used

- **manage-tests**: Use in Phases 1, 2, and 3 for backend unit tests and frontend resilience tests

## Overview

The org scan service stores progress state in Redis with a 120-second TTL. For orgs with 50+ repos, scans can exceed this TTL, causing the Redis key to expire mid-scan. Polling clients then receive `status: 'not_found'` — the scan appears failed even though it's still running in the background. The user never sees results.

This plan fixes the backend TTL, adds heartbeat refreshes, adds a phase-aware `inProgress` fallback with last-known progress, hardens the frontend with snapshot persistence / 3-strike escalation / hard timeout / circuit breaker, and improves UX with a phase-aware navigate-away banner, priority-based single-slot status banners, and plain-language messaging.

## Current State Analysis

### Backend

- **TTL**: `org-scan.service.ts:83` — `new RedisStateStore<OrgScanState>(redis, 'org-scan-state', 120)` — 120s default
- **Result cache**: `org-scan.service.ts:82` — `new RedisStateStore<CacheEntry>(redis, 'org-scan-cache', 300)` — 300s (5 min)
- **Progress flush**: `org-scan.service.ts:197-208` — `flushProgress()` throttled to 1s intervals, calls `scanState.set()` which issues SETEX (refreshes TTL from write time)
- **Gap phases**: The `discovering` phase (lines 158-166) typically completes in a single API call (`perPage: 100`, breaks at `>= 100`), so its gap is minimal (~2s). The `analyzing` phase (lines 378-405) runs synchronous `generateSuggestions()` (microseconds), so its gap is also minimal. The real TTL risk is during `scanning` if the last batch of repos is slow (rate-limited), creating a gap between the last `flushProgress()` and the `analyzing` entry write
- **Fire-and-forget**: `org-scan.service.ts:110-134` — `.then()` and `.catch()` write final state but don't account for expired intermediate state
- **`getScanState()`**: `org-scan.service.ts:31-61` — returns `not_found` when Redis key is gone, even if `this.inProgress.has(orgId)` is true
- **`RedisStateStore.get()` fallback deletion**: `redis-state-store.ts:49-51` — When Redis returns null (TTL expired), `get()` **actively deletes** the in-memory fallback entry. This means the fallback Map does NOT protect against TTL expiry — only against Redis connection failures. The `inProgress` fallback at the service layer is the correct mitigation
- **SCAN_TIMEOUT**: `org-scan.service.ts:185` — 60s per-repo timeout, but total wall time = discovery + scan + analyze, which can exceed 120s
- **`inProgress` is instance-local**: `org-scan.service.ts:29` — `private inProgress = new Set<string>()` is in-memory. In a multi-instance deployment, polling may hit a different pod than the one running the scan. This is acceptable for the current single-instance architecture but documented as a known limitation

### Frontend

- **Polling**: `org-scan-reveal.tsx:148-228` — adaptive intervals (1s → 3s → 5s), handles `not_found` by falling back to time-based progress estimation (lines 210-212)
- **No snapshot**: Unlike `use-pr-scan-polling.ts` (which uses `scan-snapshot.ts`), org scan doesn't save/restore snapshots
- **No escalation**: When `not_found` is received during an active scan, frontend silently degrades — no counter, no cache check, no user feedback
- **Stall detection**: `org-scan-reveal.tsx:190-196` — 15s no-progress threshold, shows warning but with vague messaging
- **No navigate-away UX**: User has no indication they can leave and come back
- **No return path**: `onboarding-scan-flow.tsx:118-121` only caches completed scans to localStorage. If user navigates away during scanning, there is no recovery mechanism on return

### Key Discoveries

- `redis-state-store.ts:27-28` — `set()` accepts optional `ttlSeconds` param, already supports explicit TTL refresh
- `scan-snapshot.ts:12` — Already supports `'orgScan'` type in the `SnapshotType` union — ready to use
- `use-pr-scan-polling.ts:97-113` — The **correct pattern**: snapshot check + 3-strike `not_found` escalation + `interrupted` state + hard timeout. Org scan should replicate this exactly
- `org-scan.service.test.ts:166-176` — Existing test "retains completed state via Redis TTL (120s)" will need updating
- `redis-state-store.ts:49-51` — `get()` deletes fallback on Redis null return. The fallback only helps on Redis connection errors, not TTL expiry. Service-layer `inProgress` fallback is the correct defense

## What We're NOT Doing

- **Server-Sent Events / WebSockets**: Polling is adequate for this use case. No architecture change needed.
- **Persistent toast when navigating away**: Requires a global layout provider change. Out of scope for this fix.
- **Sound design**: Out of scope.
- **Estimated duration before scan starts**: Would require an additional API call before scan initiation. Out of scope for this fix.
- **Database changes**: No migrations needed. All state is in Redis + localStorage.
- **Multi-instance `inProgress` synchronization**: Current architecture is single-instance. Documented as known limitation.
- **Cancel scan endpoint**: Would require a new API route and abort signal propagation. Out of scope; stall warning uses "Refresh status" button that resets stall/reconnecting state without restarting the scan.

## Implementation Approach

Four phases, each independently testable:

1. **Backend TTL fix** — Increase TTL (state=300s, result cache=600s), add heartbeats, add phase-aware `inProgress` Map fallback with last-known progress
2. **Frontend resilience** — Handle `not_found` gracefully with snapshot + 3-strike escalation + hard timeout circuit breaker
3. **Frontend UX improvements** — Priority-based single-slot status banners, phase-aware navigate-away, plain-language messaging, motion polish, return path
4. **Test updates** — Update existing tests, add new coverage with correct patterns

---

## Phase 1: Backend TTL Fix + Heartbeat + Phase-Aware Fallback

### Overview
Fix the root cause: increase TTL, widen the gap between state TTL and result cache TTL, add heartbeat refreshes, and add a phase-aware `inProgress` Map fallback in `getScanState()` that returns last-known phase and progress.

### Implementation

#### 1a. Increase scan state TTL from 120s to 300s

**File**: `apps/api/src/modules/integrations/org-scan.service.ts`
**Line 83**: Change `120` to `300`

```typescript
// Before:
this.scanState = new RedisStateStore<OrgScanState>(redis, 'org-scan-state', 120);

// After:
this.scanState = new RedisStateStore<OrgScanState>(redis, 'org-scan-state', 300);
```

#### 1b. Increase result cache TTL from 300s to 600s

**File**: `apps/api/src/modules/integrations/org-scan.service.ts`
**Line 82**: Change `300` to `600`

This ensures the result cache outlives the scan state TTL. When scan state expires at ~300s, the result cache (600s) is still available as a fallback in `getScanState()`.

```typescript
// Before:
this.scanResultCache = new RedisStateStore<CacheEntry>(redis, 'org-scan-cache', 300);

// After:
this.scanResultCache = new RedisStateStore<CacheEntry>(redis, 'org-scan-cache', 600);
```

Also update the `expiresAt` calculation in `startScan()` to match:

```typescript
// Line 112 — Before:
await this.scanResultCache.set(orgId, { result, expiresAt: Date.now() + 5 * 60 * 1000 });

// After:
await this.scanResultCache.set(orgId, { result, expiresAt: Date.now() + 10 * 60 * 1000 });
```

And update `getLastScanTime()`:

```typescript
// Line 71 — Before:
lastScanAt: new Date(cached.expiresAt - 5 * 60 * 1000).toISOString(),

// After:
lastScanAt: new Date(cached.expiresAt - 10 * 60 * 1000).toISOString(),
```

And `getScanState()`:

```typescript
// Line 56 — Before:
result: { ...cached.result, cachedAt: new Date(cached.expiresAt - 5 * 60 * 1000).toISOString() },

// After:
result: { ...cached.result, cachedAt: new Date(cached.expiresAt - 10 * 60 * 1000).toISOString() },
```

#### 1c. Update TTL invariant comment in RedisStateStore

**File**: `apps/api/src/common/redis-state-store.ts`
**Lines 12-14**: Update the comment to reflect new TTLs with specific constants

```typescript
// Before:
 * TTL invariant: scan state TTL (120s) must exceed SCAN_TIMEOUT (60s) plus a buffer.
 * Each SETEX refreshes the TTL from the time of write, so throttled progress writes
 * act as implicit TTL refreshes.

// After:
 * TTL invariant: org-scan state TTL (300s) must exceed expected wall time for 100-repo
 * scans (~3 min). Heartbeat writes in gap phases ensure TTL refreshes during longer scans.
 * Each SETEX refreshes the TTL from the time of write.
 * Note: get() deletes the fallback when Redis returns null (TTL expired). The fallback
 * only protects against Redis connection failures, not TTL expiry. Service-layer
 * inProgress fallback provides the TTL-expiry safety net.
```

#### 1d. Add heartbeat refresh during discovering phase (unconditional)

**File**: `apps/api/src/modules/integrations/org-scan.service.ts`
**Lines 158-166**: Fire heartbeat on every loop iteration (not just page 2+), covering rate-limited scenarios where even page 1 is slow

```typescript
let allRepos: GitHubRepo[] = [];
let page = 1;
while (allRepos.length < 100) {
  const { repos, hasMore } = await provider.listRepos(creds, { page, perPage: 100 });
  allRepos = allRepos.concat(repos);
  // Heartbeat: refresh TTL after each page fetch (covers rate-limited slow responses)
  await this.scanState.set(orgId, {
    scanId: orgId,
    status: 'running',
    phase: 'discovering',
    progress: { total: allRepos.length, scanned: 0, currentRepo: '', recentRepos: [] },
  });
  if (!hasMore || allRepos.length >= 100) break;
  page++;
}
```

#### 1e. Add forced progress flush before analyzing phase

**File**: `apps/api/src/modules/integrations/org-scan.service.ts`
**Before line 378**: Add a direct awaited state write (not through the non-async `flushProgress()` wrapper) to minimize the gap between the last scan batch and the analyzing phase entry. Using `await this.updateScanState()` directly ensures both the `inProgress` Map is updated and the Redis write completes before the phase transition:

```typescript
// Force-flush final scanning progress before phase transition (bypass throttle, awaited)
await this.updateScanState(orgId, {
  scanId: orgId,
  status: 'running',
  phase: 'scanning',
  progress: { total: allRepos.length, scanned: reposScanned, currentRepo, recentRepos: [...recentRepos] },
});
```

The existing analyzing phase write at line 378 already sets state. No additional post-`generateSuggestions()` heartbeat needed since `generateSuggestions()` is synchronous and completes in microseconds.

#### 1f. Change `inProgress` from Set to Map with last-known state

**File**: `apps/api/src/modules/integrations/org-scan.service.ts`

Change the type and update all call sites:

```typescript
// Line 29 — Before:
private inProgress = new Set<string>();

// After (phase narrowed to exclude terminal states that are never stored in the Map):
type ActiveScanPhase = Exclude<ScanPhase, 'complete' | 'failed'>;
private inProgress = new Map<string, { phase: ActiveScanPhase; progress: OrgScanState['progress'] }>();
```

Update `startScan()`:
```typescript
// Line 102 — Before:
this.inProgress.add(orgId);

// After:
this.inProgress.set(orgId, { phase: 'connecting', progress: null });
```

Update `finally` block:
```typescript
// Line 133 — Before:
this.inProgress.delete(orgId);

// After:
this.inProgress.delete(orgId);
```

Add a helper to update `inProgress` on every `scanState.set()` call. The Map update is synchronous; the Redis write can be awaited or fire-and-forget depending on context:

```typescript
private updateScanState(orgId: string, state: OrgScanState): Promise<void> {
  // Synchronous Map update (always immediate)
  if (this.inProgress.has(orgId)) {
    this.inProgress.set(orgId, { phase: state.phase, progress: state.progress });
  }
  // Return the promise — caller decides whether to await
  return this.scanState.set(orgId, state);
}
```

Replace all `this.scanState.set(orgId, ...)` calls inside `executeScan()` and `startScan()` (lines 103, 151, 168, 201, 378 and the new heartbeats) with `this.updateScanState(orgId, ...)`:

- **Awaited calls** (lines 103, 151, 168, 378 and new heartbeats in 1d/1e): These are phase transitions where state must be committed before proceeding. Use `await this.updateScanState(...)`.
- **Fire-and-forget calls** (line 201, inside `flushProgress()`): The existing `flushProgress()` is non-async and discards the promise intentionally for throttled progress updates. Replace `this.scanState.set(orgId, ...)` with `this.updateScanState(orgId, ...)` (no `await`). The synchronous Map update happens immediately; the Redis write fires in the background. This preserves existing fire-and-forget semantics while keeping the Map in sync.
- **`.then()` and `.catch()` handlers** (lines 113, 123): Keep using `this.scanState.set()` directly since `inProgress` is deleted in `.finally()` and these write terminal states (`completed`/`failed`).

#### 1g. Add phase-aware `inProgress` fallback in `getScanState()`

**File**: `apps/api/src/modules/integrations/org-scan.service.ts`
**Lines 31-61**: After `scanState.get()` returns null, check `inProgress` Map and return last-known phase + progress

```typescript
async getScanState(orgId: string): Promise<ScanStatusResponse> {
  const state = await this.scanState.get(orgId);
  if (state) {
    return {
      scanId: state.scanId,
      status: state.status,
      phase: state.phase,
      progress: state.progress,
      result: state.result,
      error: state.error,
    };
  }

  // Fallback: scan is still running on this instance but Redis state expired
  const activeState = this.inProgress.get(orgId);
  if (activeState) {
    return {
      scanId: orgId,
      status: 'running',
      phase: activeState.phase,
      progress: activeState.progress,
    };
  }

  const cached = await this.scanResultCache.get(orgId);
  // ... rest unchanged
}
```

#### 1h. Update `onModuleDestroy` for Map

```typescript
// Line 89 — Before:
this.inProgress.clear();

// After (no change needed — Map.clear() works the same):
this.inProgress.clear();
```

### Tests (write alongside implementation — TDD)

#### Unit Tests (`org-scan.service.test.ts`):

- **`getScanState returns running with last-known phase when inProgress has orgId but state expired`**: Start scan with long-running mock, advance time past 300s (to expire in-memory fallback), verify `getScanState()` returns `{ status: 'running', phase: <last-known>, progress: <last-known> }` not `not_found`
- **`heartbeat fires on every discovery page fetch`**: Mock `listRepos` to return 1 repo with `hasMore: true` then 1 repo with `hasMore: false`. Verify `getScanState()` during discovery returns `discovering` phase with non-null progress
- **Update existing test at line 166**: Rename to "retains completed state via result cache (600s) after scan finishes". Advance past old 120s TTL AND past new 300s state TTL. Verify completed result still available via the 600s result cache fallback
- **`state expires at 300s boundary`**: Start scan, complete it, advance exactly 301s. Verify scan state itself is gone but result is still available via result cache. Advance to 601s. Verify result cache is also gone and `not_found` is returned. This validates both TTL boundaries

### Success Criteria

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/api test -- org-scan.service` passes
- [ ] `pnpm --filter @tinyops/api typecheck` passes
- [ ] All new and updated tests pass

#### Manual Verification:
- [ ] Start scan for an org with 50+ repos
- [ ] Scan completes and results are shown (no `not_found` during scan)
- [ ] `getScanState()` returns `running` with correct phase even if Redis state temporarily expires (verified via logs)

---

## Phase 2: Frontend Resilience — Snapshot + 3-Strike Escalation + Hard Timeout

### Overview
Make the frontend handle `not_found` during an active scan gracefully. This phase specifically targets **server restart resilience** — the scenario where `inProgress` is lost because the API pod restarted mid-scan. Phase 1's `inProgress` fallback handles the primary TTL-expiry scenario; Phase 2 provides defense-in-depth for the restart edge case.

### Implementation

#### 2a. Accept `orgId` prop in OrgScanReveal

**File**: `apps/web/src/components/onboarding/org-scan-reveal.tsx`

Update the props interface and component signature. Add `resuming` prop so the parent can tell the component a scan is already running (avoids redundant `runScan()` call and brief "Initializing" flash on return-path recovery):

```typescript
interface OrgScanRevealProps {
  orgId: string;
  resuming?: boolean;
  onComplete: (result: OrgScanResult) => void;
  onCancel: () => void;
}

export function OrgScanReveal({ orgId, resuming = false, onComplete, onCancel }: OrgScanRevealProps) {
```

In the scan-start effect (lines 245-253), skip `runScan()` when `resuming` and go straight to polling:

```typescript
useEffect(() => {
  if (scanStarted.current) return;
  scanStarted.current = true;
  if (!resuming) {
    runScan();
  }
  // Polling effect runs regardless via the separate useEffect
  return () => {
    abortRef.current?.abort();
    if (completeTimerRef.current) clearTimeout(completeTimerRef.current);
  };
}, [runScan, resuming]);
```

**File**: `apps/web/src/components/onboarding/onboarding-scan-flow.tsx`

Pass `orgId` and `resuming` to `OrgScanReveal`. Add state to track whether we detected a running scan on mount:

```typescript
const [resumingScan, setResumingScan] = useState(false);
```

In the return-path recovery (Phase 2f), set this when a running scan is detected:

```typescript
if (scanStatus.status === 'running') {
  setResumingScan(true);
  setStep('scan');
  return;
}
```

Pass both props:

```tsx
// Line 416-419 — Before:
<OrgScanReveal onComplete={handleScanComplete} onCancel={onBack} />

// After:
<OrgScanReveal orgId={orgId} resuming={resumingScan} onComplete={handleScanComplete} onCancel={onBack} />
```

#### 2b. Save org scan snapshots during polling with actual orgId

**File**: `apps/web/src/components/onboarding/org-scan-reveal.tsx`

Add imports:
```typescript
import { saveScanSnapshot, getScanSnapshot, clearScanSnapshot } from '@/lib/scan-snapshot';
```

Inside the polling effect, when progress is received (after line 161), save a snapshot. When receiving `status: 'running'` with `progress: null` (inProgress fallback), refresh the snapshot timestamp without overwriting progress data:

```typescript
if (status.status !== 'not_found') {
  notFoundCountRef.current = 0;
  setReconnecting(false);
  setScanProgress(status.progress);
  setPhase(status.phase);

  // Save snapshot for recovery (skip when orgId is empty — session may not be loaded yet)
  if (orgId && status.progress) {
    saveScanSnapshot('orgScan', orgId, {
      phase: status.phase,
      scanned: status.progress.scanned,
      total: status.progress.total,
      timestamp: Date.now(),
      startTime: scanAbsoluteStartRef.current,
    });
  } else if (orgId && status.status === 'running') {
    // inProgress fallback returned null progress — refresh snapshot timestamp to keep it alive
    const existing = getScanSnapshot('orgScan', orgId);
    if (existing) {
      const { version: _, ...rest } = existing;
      saveScanSnapshot('orgScan', orgId, { ...rest, timestamp: Date.now() });
    }
  }
  // ... rest of existing logic
}
```

On completion/failure, clear the snapshot (guarded on `orgId`):
```typescript
if (status.status === 'completed' && status.result) {
  if (orgId) clearScanSnapshot('orgScan', orgId);
  clearTimeout(slowTimer);
  handleScanComplete(status.result);
  return;
}

if (status.status === 'failed') {
  if (orgId) clearScanSnapshot('orgScan', orgId);
  clearTimeout(slowTimer);
  handleScanError(new Error(status.error ?? 'Scan failed'));
  return;
}
```

#### 2c. Make snapshot freshness configurable per type

**File**: `apps/web/src/lib/scan-snapshot.ts`

Replace the single constant with per-type freshness to avoid stale PR scan snapshots incorrectly triggering `interrupted` state in `use-pr-scan-polling.ts`:

```typescript
// Before:
const SNAPSHOT_FRESHNESS_MS = 150_000;

// After:
const SNAPSHOT_FRESHNESS: Record<SnapshotType, number> = {
  prScan: 150_000,   // PR scans have 45-90s hard timeout
  orgScan: 360_000,  // Org scans have 300s Redis state TTL — need buffer
  switch: 150_000,
};
```

Update the `ScanSnapshot` interface to include optional `startTime`:

```typescript
export interface ScanSnapshot {
  version: number;
  phase: string;
  scanned: number;
  total: number;
  timestamp: number;
  startTime?: number;
}
```

Update `getScanSnapshot()` to use the per-type freshness:

```typescript
export function getScanSnapshot(type: SnapshotType, orgId: string): ScanSnapshot | null {
  try {
    const raw = localStorage.getItem(snapshotKey(type, orgId));
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed.version !== SNAPSHOT_VERSION || typeof parsed.scanned !== 'number') return null;
    if (Date.now() - parsed.timestamp > SNAPSHOT_FRESHNESS[type]) {
      localStorage.removeItem(snapshotKey(type, orgId));
      return null;
    }
    return parsed as ScanSnapshot;
  } catch {
    return null;
  }
}
```

**No changes to `use-pr-scan-polling.ts` hard-timeout path.** The per-type freshness (`prScan: 150_000`) ensures stale PR snapshots auto-expire within 2.5 minutes, which is shorter than the hard timeout (45-90s) plus any reasonable poll delay. Clearing the snapshot on timeout would break the `interrupted` + `lastSnapshot` recovery flow that lets users see their last-known progress on the next scan attempt.

#### 2d. Add `not_found` escalation with 3-strike threshold, snapshot recovery, and hard timeout

**File**: `apps/web/src/components/onboarding/org-scan-reveal.tsx`

Add new state and refs:
```typescript
const [reconnecting, setReconnecting] = useState(false);
const notFoundCountRef = useRef(0);
const HARD_TIMEOUT_MS = 5 * 60 * 1000; // 5 minutes
const scanAbsoluteStartRef = useRef(Date.now()); // persists across navigations via snapshot
```

On mount, check if an existing snapshot has a saved start time and restore it instead of resetting to `Date.now()`:

```typescript
useEffect(() => {
  const snapshot = getScanSnapshot('orgScan', orgId);
  if (snapshot?.startTime) {
    scanAbsoluteStartRef.current = snapshot.startTime;
  }
}, [orgId]);
```

Replace the `not_found` branch in the polling effect (lines 210-213):
```typescript
} else {
  // State lost — server may have restarted (Phase 1 inProgress fallback handles TTL expiry)
  notFoundCountRef.current++;
  setReconnecting(true);

  // Hard timeout: uses absolute start time (persisted in snapshot) so navigation doesn't reset it
  if (Date.now() - scanAbsoluteStartRef.current > HARD_TIMEOUT_MS) {
    if (orgId) clearScanSnapshot('orgScan', orgId);
    clearTimeout(slowTimer);
    setReconnecting(false);
    handleScanError(new Error('We lost the scan connection. Go back and start a new scan.'));
    return;
  }

  // After 3 consecutive not_found (matching use-pr-scan-polling pattern), check snapshot
  if (notFoundCountRef.current >= 3) {
    const snapshot = getScanSnapshot('orgScan', orgId);
    if (snapshot) {
      // Restore last-known progress from snapshot
      setScanProgress({ total: snapshot.total, scanned: snapshot.scanned, currentRepo: '', recentRepos: [] });
    }
  }

  // Show last-known progress or fall back to time-based estimation
  if (!scanProgress) {
    const elapsedSec = (Date.now() - scanStartTime.current) / 1000;
    setProgress(Math.min(8, 2 + elapsedSec * 1.5));
  }
}
```

Reset the counter and reconnecting state when a valid response is received (already in 2b above — `notFoundCountRef.current = 0; setReconnecting(false);`).

#### 2e. Reset reconnecting state in visibilitychange handler

**File**: `apps/web/src/components/onboarding/org-scan-reveal.tsx`
**Lines 230-243**: Update the visibilitychange handler to reset reconnecting state:

```typescript
useEffect(() => {
  const handler = () => {
    if (document.visibilityState === 'visible' && !scanResult) {
      apiClient.pollScanState().then(s => {
        if (s.status !== 'not_found') {
          notFoundCountRef.current = 0;
          setReconnecting(false);
          if (s.progress) setScanProgress(s.progress);
          if (s.phase) setPhase(s.phase);
        }
      }).catch((e) => { console.error(e); });
    }
  };
  document.addEventListener('visibilitychange', handler);
  return () => document.removeEventListener('visibilitychange', handler);
}, [scanResult]);
```

#### 2f. Add return-path recovery in onboarding-scan-flow

**File**: `apps/web/src/components/onboarding/onboarding-scan-flow.tsx`

The existing mount `useEffect` (lines 97-116) runs before `useSession()` resolves, so `orgId` is `''` on first render. Instead of inlining the recovery check there, add a **separate session-dependent effect** that triggers when `orgId` becomes truthy. This ensures return-path recovery works on page reload:

```typescript
// MODIFY existing mount effect (lines 97-116): skip the health check when orgId is
// already available on first render (cached session). Defer to the new session-dependent
// effect below, which will do the return-path check + health check in the right order.
// Only fall through to checkIntegrationHealth when orgId is empty (session still loading).
//
// After the localStorage cache check (line 108):
if (!orgId) {
  apiClient.checkIntegrationHealth('github')
    .then(({ healthy }) => setStep(healthy ? 'scan' : 'connect'))
    .catch(() => setStep('connect'));
}

// NEW EFFECT: Return-path recovery + health check — runs when session loads and orgId is available.
// This replaces the mount effect's health check when orgId is truthy (cached session),
// ensuring return-path recovery runs BEFORE deciding whether to show 'scan' or 'connect'.
useEffect(() => {
  if (!orgId) return; // Wait for session to resolve
  // Only check during early init states (don't override post-scan steps)
  if (step !== 'loading' && step !== 'scan' && step !== 'connect') return;

  apiClient.pollScanState()
    .then((scanStatus) => {
      if (scanStatus.status === 'running') {
        setResumingScan(true);
        setStep('scan');
      } else if (scanStatus.status === 'completed' && scanStatus.result) {
        setScanResult(scanStatus.result);
        if (scanStatus.result.suggestions.length === 0) {
          setStep('all-clear');
        } else {
          fetchQuota();
          setStep('suggestions');
        }
      } else {
        // No running/completed scan — fall back to integration health check
        apiClient.checkIntegrationHealth('github')
          .then(({ healthy }) => setStep(healthy ? 'scan' : 'connect'))
          .catch(() => setStep('connect'));
      }
    })
    .catch(() => {
      // pollScanState failed — fall back to health check
      apiClient.checkIntegrationHealth('github')
        .then(({ healthy }) => setStep(healthy ? 'scan' : 'connect'))
        .catch(() => setStep('connect'));
    });
}, [orgId]); // eslint-disable-line react-hooks/exhaustive-deps
```

This effect handles two scenarios:
1. **Cached session (orgId truthy on first render)**: Mount effect skips health check (per the `if (!orgId)` guard). This effect fires immediately, checks for a running scan first, then falls back to health check. No race — only one code path runs the health check.
2. **Slow session (orgId empty on first render)**: Mount effect runs health check (orgId is empty, so the guard falls through). When session loads, this effect fires and can correct the step if a running scan is found (the step guard allows overriding `'scan'` and `'connect'`).

### Tests (write alongside implementation — TDD)

#### Unit Tests:

- **`saves orgScan snapshot with orgId on each progress update`**: Verify `saveScanSnapshot` is called with type `'orgScan'` and actual orgId when polling returns valid progress
- **`clears orgScan snapshot on completion`**: Verify `clearScanSnapshot` is called when scan completes
- **`shows reconnecting state after first not_found during active scan`**: Verify reconnecting state is set
- **`restores last-known progress from snapshot after 3 consecutive not_found`**: Verify `getScanSnapshot` is called at threshold and progress is restored
- **`hard timeout fires after 5 minutes and shows error`**: Verify handleScanError is called after HARD_TIMEOUT_MS
- **`visibilitychange handler resets reconnecting and notFoundCount`**: Verify state is reset when tab regains focus with valid response

### Success Criteria

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/web typecheck` passes
- [ ] No lint errors

#### Manual Verification:
- [ ] Start scan, verify snapshot appears in localStorage (`tinyops:orgScan-snapshot:<orgId>`)
- [ ] Snapshot is cleared on scan completion
- [ ] If server restarts mid-scan, "Reconnecting" banner appears, then hard timeout error after 5 min
- [ ] If user navigates away and returns while scan is running, progress UI resumes automatically
- [ ] Tab backgrounding and foregrounding resets reconnecting state correctly

---

## Phase 3: Frontend UX Improvements — Banners + Messaging + Motion

### Overview
Implement a single-slot priority-based status banner system, phase-aware navigate-away logic, plain-language messaging, motion-polished reconnecting banner, and constellation breathing animation during reconnection.

### Implementation

#### 3a. Single-slot priority-based banner system

**File**: `apps/web/src/components/onboarding/org-scan-reveal.tsx`

Instead of rendering multiple conditional banners that can stack, compute a single active banner:

```typescript
// Compute which banner to show (only one at a time, by priority)
const activeBanner: 'error' | 'reconnecting' | 'stalled' | 'navigate-away' | null =
  error && scanProgress && scanProgress.scanned > 0 ? 'error'
  : reconnecting && !error ? 'reconnecting'
  : stalled && !error && !reconnecting ? 'stalled'
  : showNavigateAway && !scanResult && !error && !reconnecting && !stalled ? 'navigate-away'
  : null;
```

Render a single `{activeBanner && (...)}` block with a switch/conditional instead of separate blocks.

#### 3b. Phase-aware navigate-away banner with scan-start guard

**File**: `apps/web/src/components/onboarding/org-scan-reveal.tsx`

```typescript
useEffect(() => {
  if (scanResult || error) return;
  if (!scanStarted.current) return;
  // Suppress during analyzing phase (scan is nearly done)
  if (phase === 'analyzing' || phase === 'complete') return;
  const timer = setTimeout(() => setShowNavigateAway(true), 30_000);
  return () => clearTimeout(timer);
}, [scanResult, error, phase]);
```

Changed from 15s to 30s. The banner now only appears when scanning is underway (not during analyzing/complete) and only after the scan has actually started. This ensures the user has seen meaningful progress before being told they can leave.

The banner text includes a return-path promise backed by Phase 2f:

```tsx
{activeBanner === 'navigate-away' && (
  <motion.div
    initial={{ opacity: 0, height: 0 }}
    animate={{ opacity: 1, height: 'auto' }}
    exit={{ opacity: 0, height: 0 }}
    transition={{ duration: 0.25 }}
    className="flex items-center gap-3 rounded-xl border border-edge/30 bg-surface-secondary/30 px-3 py-2 sm:px-4 sm:py-3 overflow-hidden"
    aria-live="polite"
  >
    <span className="text-xs text-content-tertiary">
      You can navigate away. Return to onboarding anytime to see progress.
    </span>
  </motion.div>
)}
```

#### 3c. Motion-polished reconnecting banner with guidance

**File**: `apps/web/src/components/onboarding/org-scan-reveal.tsx`

Add `Loader2` to the lucide-react import. Wrap in AnimatePresence with slide-down + fade-in entrance:

```tsx
{activeBanner === 'reconnecting' && (
  <motion.div
    initial={{ opacity: 0, height: 0 }}
    animate={{ opacity: 1, height: 'auto' }}
    exit={{ opacity: 0, height: 0 }}
    transition={{ duration: 0.25 }}
    className="flex items-center gap-3 rounded-xl border border-accent/20 bg-accent/5 px-3 py-2 sm:px-4 sm:py-3 overflow-hidden"
    aria-live="polite"
  >
    <Loader2 className="h-4 w-4 text-accent animate-spin shrink-0" />
    <div className="flex-1">
      <span className="text-sm text-content-secondary">Waiting for the scan to respond...</span>
      <p className="text-xs text-content-tertiary mt-0.5">
        {notFoundCountRef.current > 6
          ? 'Still checking. If nothing appears soon, try refreshing the page.'
          : 'If this continues, try refreshing the page.'}
      </p>
    </div>
  </motion.div>
)}
```

Uses honest language ("lost contact") instead of asserting the scan is still running. Provides actionable guidance ("try refreshing").

#### 3d. Improve stall warning with plain language and adaptive threshold

**File**: `apps/web/src/components/onboarding/org-scan-reveal.tsx`

Update the stall detection threshold to be adaptive for large orgs:
```typescript
// In the polling effect, replace the 15_000 stall threshold:
const stallThreshold = scanProgress && scanProgress.total > 30 ? 30_000 : 15_000;
if (Date.now() - lastProgressChange.current.at > stallThreshold) {
  setStalled(true);
}
```

Update the stall banner with plain language (no developer jargon) and rename "Start fresh scan" to "Resume scanning" since the server-side `inProgress` guard prevents actual restart:

```tsx
{activeBanner === 'stalled' && (
  <motion.div
    initial={{ opacity: 0, height: 0 }}
    animate={{ opacity: 1, height: 'auto' }}
    exit={{ opacity: 0, height: 0 }}
    transition={{ duration: 0.25 }}
    className="flex items-center gap-3 rounded-xl border border-warning/20 px-3 py-2 sm:px-4 sm:py-3 overflow-hidden"
    aria-live="polite"
  >
    <AlertTriangle className="h-4 w-4 text-warning shrink-0" />
    <span className="text-sm text-content-secondary flex-1">
      This is taking longer than usual. Large organizations take more time to scan.
    </span>
    <button
      onClick={() => {
        lastProgressChange.current = { scanned: lastProgressChange.current.scanned, at: Date.now() };
        setStalled(false);
      }}
      className="text-xs text-content-secondary hover:text-content-primary font-medium"
    >
      Keep waiting
    </button>
    <button
      onClick={() => {
        // Don't reset scanProgress or progress — keep showing last-known state
        // to avoid a visual glitch (jump to 0%) before polling resumes
        setStalled(false);
        setReconnecting(false);
        notFoundCountRef.current = 0;
        lastProgressChange.current = { scanned: lastProgressChange.current.scanned, at: Date.now() };
      }}
      className="text-xs text-accent hover:text-accent-muted font-medium"
    >
      Refresh status
    </button>
  </motion.div>
)}
```

#### 3e. Improve slow scan messaging with premium copy

**File**: `apps/web/src/components/onboarding/org-scan-reveal.tsx`
**Lines 386-395**: Replace slow message. Hide the time estimate when `slow === true` or `reconnecting` since it becomes inaccurate:

Extract the message logic into a helper for readability (avoids 3-level nested ternary):

```typescript
function getProgressMessage(
  reconnecting: boolean,
  slow: boolean,
  progress: number,
  scanProgress: ScanStatusResponse['progress'],
  phase: ScanPhase,
): string {
  if (reconnecting) return 'Waiting for the scan to respond...';
  if (slow && progress < 90) {
    if (scanProgress && scanProgress.total > 0) {
      return `Working through ${scanProgress.total} repositories. ${scanProgress.scanned} checked so far.`;
    }
    return 'Scanning a larger account. This might take a moment...';
  }
  return getScanMessage(phase, scanProgress);
}
```

```tsx
<p className="text-sm text-content-tertiary">
  {getProgressMessage(reconnecting, slow, progress, scanProgress, phase)}
</p>
{scanProgress && remaining > 0 && progress < 80 && !slow && !reconnecting && (
  <p className="text-xs text-content-tertiary/50">~{remaining}s remaining</p>
)}
```

#### 3f. Constellation breathing animation during reconnecting

**File**: `apps/web/src/components/onboarding/repo-constellation.tsx`

Add `reconnecting` prop and apply a subtle pulse to all nodes when reconnecting:

```typescript
interface RepoConstellationProps {
  nodes: RepoNode[];
  reconnecting?: boolean;
}

export function RepoConstellation({ nodes, reconnecting = false }: RepoConstellationProps) {
```

On each circle element, add conditional breathing animation. Respect `useReducedMotion()` — show static dimmed opacity instead of pulse:

```tsx
// In RepoConstellation, add:
const shouldReduceMotion = useReducedMotion();

<motion.circle
  // ... existing props
  animate={{
    // ... existing scale, fill
    opacity: reconnecting
      ? (shouldReduceMotion ? 0.7 : [0.5, 1, 0.5])
      : 1,
  }}
  transition={{
    // ... existing scale, fill transitions
    opacity: reconnecting && !shouldReduceMotion
      ? { repeat: Infinity, duration: 2, ease: 'easeInOut' }
      : undefined,
  }}
/>
```

Pass `reconnecting` from `OrgScanReveal`:
```tsx
<RepoConstellation nodes={constellationNodes} reconnecting={reconnecting} />
```

### Tests (write alongside implementation — TDD)

#### Unit Tests:
- **`renders only one banner at a time (priority system)`**: Set multiple banner conditions, verify only the highest-priority renders
- **`navigate-away banner appears after 30s during scanning phase only`**: Verify timer, verify it doesn't show during `analyzing`
- **`stall threshold is 30s for orgs with >30 repos`**: Set `scanProgress.total = 50`, verify stall fires at 30s not 15s
- **`time estimate hidden when slow or reconnecting`**: Verify `~Xs remaining` is not rendered during these states
- **`reconnecting banner has motion entrance/exit`**: Verify `motion.div` wrapper with initial/animate/exit
- **`navigate-away banner has aria-live`**: Verify accessibility attribute

### Success Criteria

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/web typecheck` passes
- [ ] No lint errors

#### Manual Verification:
- [ ] Only one status banner visible at any time
- [ ] Navigate-away banner appears after 30s during scanning, not during analyzing
- [ ] Stall warning uses plain language, no "rate-limiting"
- [ ] "Resume scanning" button correctly re-enters polling (not true restart)
- [ ] Reconnecting banner slides in smoothly with Framer Motion
- [ ] Constellation nodes pulse gently during reconnecting state
- [ ] Time estimate disappears when slow or reconnecting
- [ ] All banners use responsive padding (`px-3 py-2 sm:px-4 sm:py-3`)

---

## Phase 4: Test Updates + New Coverage

### Overview
Update existing tests to reflect new TTLs and add comprehensive tests using correct patterns (no invalid spy approaches).

### Implementation

#### 4a. Update existing TTL test

**File**: `apps/api/src/modules/integrations/org-scan.service.test.ts`
**Lines 166-176**: Update to test that completed state survives past old 120s TTL and past new 300s state TTL via the 600s result cache:

```typescript
it('retains completed state via result cache (600s) after scan state expires', async () => {
  mockListRepos.mockResolvedValueOnce({ repos: [], hasMore: false });

  await service.startScan('org-1');
  await vi.advanceTimersByTimeAsync(1000);

  // Advance past old TTL (120s) and new state TTL (300s) — result cache (600s) still alive
  await vi.advanceTimersByTimeAsync(350_000);

  const state = await service.getScanState('org-1');
  expect(state.status).toBe('completed');
});
```

#### 4b. Add TTL boundary test

**File**: `apps/api/src/modules/integrations/org-scan.service.test.ts`

```typescript
it('state expires at 300s but result cache lasts until 600s', async () => {
  mockListRepos.mockResolvedValueOnce({ repos: [], hasMore: false });

  await service.startScan('org-1');
  await vi.advanceTimersByTimeAsync(1000); // scan completes

  // At 301s: state TTL expired, but result cache still alive
  await vi.advanceTimersByTimeAsync(301_000);
  const midState = await service.getScanState('org-1');
  expect(midState.status).toBe('completed'); // via result cache fallback

  // At 601s: both expired
  await vi.advanceTimersByTimeAsync(300_000);
  const lateState = await service.getScanState('org-1');
  expect(lateState.status).toBe('not_found');
});
```

#### 4c. Add inProgress fallback test with phase-awareness

**File**: `apps/api/src/modules/integrations/org-scan.service.test.ts`

```typescript
it('returns running status with last-known phase via inProgress fallback when state expired', async () => {
  // Start a scan that hangs during discovery (never progresses past listRepos)
  mockListRepos.mockImplementation(() => new Promise(() => {}));

  await service.startScan('org-1');

  // Advance past the 300s state TTL to expire the in-memory fallback entry
  await vi.advanceTimersByTimeAsync(301_000);

  // getScanState should return running via inProgress Map fallback
  const state = await service.getScanState('org-1');
  expect(state.status).toBe('running');
  // Phase should be 'connecting' or 'discovering' (not hardcoded 'scanning')
  expect(['connecting', 'discovering']).toContain(state.phase);
});
```

#### 4d. Add heartbeat verification test (behavior-based, no spy)

**File**: `apps/api/src/modules/integrations/org-scan.service.test.ts`

```typescript
it('scan that takes >120s still completes successfully with 300s TTL', async () => {
  const repos = Array.from({ length: 20 }, (_, i) => makeRepo(`repo-${i}`));
  mockListRepos.mockResolvedValueOnce({ repos, hasMore: false });
  globalFetch.mockImplementation(() => makeFetchResponse(false, 404));

  await service.startScan('org-1');
  // Advance 130s — past the old 120s TTL
  await vi.advanceTimersByTimeAsync(130_000);

  const state = await service.getScanState('org-1');
  expect(state.status).not.toBe('not_found');
});
```

#### 4e. Add concurrent scan guard test

```typescript
it('inProgress Map prevents duplicate scans for same org', async () => {
  mockListRepos.mockImplementation(() => new Promise(() => {}));

  const [r1, r2] = await Promise.all([
    service.startScan('org-1'),
    service.startScan('org-1'),
  ]);

  expect(r1.status).toBe('running');
  expect(r2.status).toBe('running');

  // Only one scan should be tracked
  const state = await service.getScanState('org-1');
  expect(state.status).toBe('running');
});
```

### Success Criteria

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/api test -- org-scan.service` — all tests pass
- [ ] `pnpm --filter @tinyops/api typecheck` passes
- [ ] `pnpm --filter @tinyops/web typecheck` passes

#### Manual Verification:
- [ ] Full onboarding scan flow works end-to-end for an org with 50+ repos
- [ ] Scan completes and results are displayed
- [ ] No `not_found` status during active scan (verified via network tab)
- [ ] If tab is backgrounded and returned, progress resumes correctly
- [ ] If user navigates away and returns to onboarding page, scan UI resumes
- [ ] Stall warning and navigate-away banner appear at expected times
- [ ] After 5 minutes of unresolved reconnecting, hard timeout error shows

---

## Performance Considerations

- **Redis memory**: Increasing state TTL from 120s to 300s and result cache from 300s to 600s means keys persist longer. At ~2KB per state entry and ~10KB per result cache entry, with one scan at a time per org, this is negligible
- **Heartbeat writes**: 1-2 extra `scanState.set()` calls per scan during discovery + forced flush before analyzing. SETEX operations — O(1), sub-millisecond
- **localStorage**: Snapshot writes are ~200 bytes each, throttled by poll interval (1-5s). Increased freshness (360s) just delays cleanup, not storage cost
- **`inProgress` fallback**: Single `Map.get()` check — O(1). Falls on the happy path where Redis state exists
- **Single-slot banner**: Cheaper than rendering multiple conditional banners (fewer DOM nodes, fewer motion instances)

## Known Limitations

- **`inProgress` is instance-local**: In multi-instance deployments, the `inProgress` Map fallback only works on the instance running the scan. If polling hits a different instance, it falls through to result cache or `not_found`. Mitigated by the 300s TTL + heartbeats making TTL expiry unlikely
- **`RedisStateStore.get()` deletes fallback on null**: The in-memory fallback in `RedisStateStore` is cleared when Redis returns null (key expired). The fallback only protects against Redis connection failures. The service-layer `inProgress` Map is the correct defense for TTL expiry

## Migration Notes

No database migrations needed. All state is ephemeral (Redis + localStorage). The TTL changes take effect immediately on deployment. Active scans at deploy time may experience a brief interruption (Redis state from old TTL may expire), but the `inProgress` fallback will cover this. The increased snapshot freshness (150s → 360s) applies to both PR and org scans but is safe since PR scans have their own hard timeout.

## References

- Original issue: GitHub #254
- Redis state store pattern: `apps/api/src/common/redis-state-store.ts`
- PR scan polling reference: `apps/web/src/hooks/use-pr-scan-polling.ts` (the correct pattern to follow)
- Scan snapshot utility: `apps/web/src/lib/scan-snapshot.ts` (already supports `'orgScan'` type)
- Shared types: `packages/shared/src/types/org-scan.ts`
