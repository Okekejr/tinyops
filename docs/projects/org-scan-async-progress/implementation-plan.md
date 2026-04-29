## AI Context Summary

- **Purpose**: Fix the org scan flow that freezes for 10-60s by converting the synchronous blocking endpoint to fire-and-forget with polling
- **Use When**: Implementing the fix for issue #140 (org scan stuck on "Connecting to GitHub...")
- **Key Components**: OrgScanService, IntegrationsController, org-scan-reveal.tsx, api-client.ts, @tinyops/shared org-scan types
- **Critical Dependencies**: Existing polling infrastructure, in-memory progressMap, @tinyops/shared type exports
- **Common Patterns**: Fire-and-forget HTTP + poll for status, adaptive polling intervals, phase-based progress
- **Related Files**: `.context/reviews/business-review-140.md`, `.context/reviews/ux-review-140.md`, `.context/reviews/consumer-review-140.md`

# Org Scan: Async Progress Fix — Implementation Plan

**Issue**: #140 — Org scan stuck on "Connecting to GitHub..." with full progress bar
**Branch**: `fix/org-scan-stuck-connecting`

## Skills To Be Used

- **manage-tests**: Use when implementing test files in Phases 2 and 4

## Overview

The `POST /api/integrations/github/scan-org` endpoint blocks the HTTP response for up to 60 seconds while scanning all GitHub repos. The frontend awaits this single request, so the page freezes — defeating the progress polling UI that was already built. Three independent reviews (business, UX, consumer) all converge on the same fix: return immediately with a scan ID, let the client poll for progress and results.

## Current State Analysis

### Key Discoveries:
- `POST /scan-org` awaits `executeScan()` which blocks up to 60s (`org-scan.service.ts:27-28`, `org-scan.service.ts:101`)
- `progressMap` is not set until AFTER repo listing completes (`org-scan.service.ts:89`), so early polls return `null`
- `progressMap` is deleted immediately on completion (`org-scan.service.ts:290`), creating a race where the client misses the final state
- `setProgress(100)` fires in BOTH success and error paths (`org-scan-reveal.tsx:114,148`), so a failed scan shows a full bar
- `STATUS_MESSAGES` rotate on a 2s timer disconnected from actual scan state (`org-scan-reveal.tsx:107`)
- Frontend already has adaptive polling (`org-scan-reveal.tsx:25-35,54-89`) and constellation visualization — these just need real data
- BullMQ + Redis are configured but not needed here — the in-memory approach is fine for single-instance, just needs the HTTP decoupling
- No existing tests for `org-scan.service.ts` or `integrations.controller.ts`
- `apiClient.getScanStatus` already exists at `api-client.ts:118-119` (maps to `GET /scan-status`, returns `{ lastScanAt, repoCount }`) — the new polling method must use a different name to avoid collision
- The concurrent `reposScanned++` inside `scanRepo()` is safe because Node.js is single-threaded and `++` is atomic within a microtask — but this assumption must be documented for future Redis migration

## What We're NOT Doing

- No BullMQ job queue (in-memory is fine for single instance)
- No SSE/WebSocket (polling is sufficient and already partially built)
- No Redis migration for progress state (follow-up, tracked in TODO)
- No background scan with navigation freedom (follow-up)
- No live repo list alongside constellation (nice-to-have)
- No collapsible scan log (nice-to-have)
- No server-side abort propagation — when the user cancels, the backend scan continues to completion (acceptable for single instance; the scan is bounded by the 60s timeout and the `inProgress` guard prevents duplicate work)
- Not touching `generateSuggestions()`, `checkScanPermissions()`, or any other OrgScanService methods beyond scan/progress
- `scanId` uses `orgId` directly — one scan per org at a time is a natural constraint enforced by the `inProgress` set; a separate UUID adds complexity without benefit

## Implementation Approach

The fix decouples the HTTP response from the scan execution. The backend starts the scan in the background and returns a scan ID immediately. The frontend polls for status, progress, and eventually the result — all through the existing `GET /scan-progress` endpoint (expanded to include status and result). No new endpoints needed; the existing progress endpoint is extended to carry the full lifecycle.

---

## Phase 1: Shared Types

### Overview
Add `ScanPhase`, `ScanStatusResponse` types to `@tinyops/shared` so both backend and frontend share the same contract for the async flow.

### Implementation:

#### 1. Extend shared org-scan types
**File**: `packages/shared/src/types/org-scan.ts`
**Changes**: Add `ScanPhase` and `ScanStatusResponse` types

After the existing `OrgScanResult` interface (line 49), add:

```typescript
export type ScanPhase = 'connecting' | 'discovering' | 'scanning' | 'analyzing' | 'complete' | 'failed';

export interface ScanStatusResponse {
  scanId: string;
  status: 'running' | 'completed' | 'failed';
  phase: ScanPhase;
  progress: {
    total: number;
    scanned: number;
    currentRepo: string;
    recentRepos: string[];
  } | null;
  result?: OrgScanResult;
  error?: string;
}
```

Key design decisions:
- `progress` is `null` during `connecting` phase (before any repo data exists) instead of `{ total: -1, ... }` — forces consumers to null-check rather than risking arithmetic on a magic `-1` value
- `progress.recentRepos` is a rolling buffer of the last 20 repo names scanned — feeds the constellation with real names instead of anonymous placeholders
- `result` carries the existing `OrgScanResult` which already has `partial: boolean` and `partialReason?: string` — no new `partial` status needed in the outer response since consumers check `result.partial` after completion

#### 2. Export new types
**File**: `packages/shared/src/index.ts`
**Changes**: Verify `ScanPhase`, `ScanStatusResponse` are exported (the barrel already re-exports `./types/org-scan`, so they will be auto-available; confirm and add explicit export if needed)

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- Type compilation: verify `ScanStatusResponse` satisfies the expected shape (TypeScript compile check, no runtime test needed)

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/shared build` passes
- [ ] New types are importable from `@tinyops/shared` in both `apps/api` and `apps/web`

#### Manual Verification:
- [ ] No existing imports broken

---

## Phase 2: Backend — Fire-and-Forget Scan

### Overview
Refactor `OrgScanService` so `scanOrg()` starts the scan in the background and returns immediately. Expand the progress map to track the full scan lifecycle (phase, status, result, error). Retain completed state for 60s instead of deleting immediately.

### Implementation:

#### 1. Add scan state tracking to OrgScanService
**File**: `apps/api/src/modules/integrations/org-scan.service.ts`
**Changes**: Replace `progressMap` with a richer `scanStateMap` that tracks the full lifecycle

Replace the current maps (lines 14-17):
```typescript
private cache = new Map<string, CacheEntry>();
private inProgress = new Map<string, Promise<OrgScanResult>>();
// TODO: migrate to Redis alongside cache and inProgress when scaling to multiple API instances
private progressMap = new Map<string, { total: number; scanned: number; currentRepo: string }>();
```

With:
```typescript
private cache = new Map<string, CacheEntry>();
private inProgress = new Set<string>();
// TODO: migrate to Redis alongside cache and inProgress when scaling to multiple API instances.
// NOTE: reposScanned++ inside scanRepo() is safe because Node.js is single-threaded.
// If migrating to Redis, use INCR for atomic increments instead.
private scanStateMap = new Map<string, {
  scanId: string;
  status: 'running' | 'completed' | 'failed';
  phase: ScanPhase;
  progress: { total: number; scanned: number; currentRepo: string; recentRepos: string[] } | null;
  result?: OrgScanResult;
  error?: string;
  completedAt?: number;
}>();
```

Import `ScanPhase` from `@tinyops/shared`.

#### 2. Refactor `scanOrg()` to return immediately
**File**: `apps/api/src/modules/integrations/org-scan.service.ts`
**Changes**: `scanOrg()` returns `{ scanId, status }` instead of blocking for the full result

Replace the current `scanOrg` method (lines 40-59):
```typescript
async startScan(orgId: string): Promise<{ scanId: string; status: 'running' | 'completed' | 'cached' }> {
  const cached = this.cache.get(orgId);
  if (cached && Date.now() < cached.expiresAt) {
    return { scanId: orgId, status: 'cached' };
  }

  if (this.inProgress.has(orgId)) {
    return { scanId: orgId, status: 'running' };
  }

  this.inProgress.add(orgId);
  this.scanStateMap.set(orgId, {
    scanId: orgId,
    status: 'running',
    phase: 'connecting',
    progress: null,
  });

  this.executeScan(orgId)
    .then((result) => {
      this.cache.set(orgId, { result, expiresAt: Date.now() + 5 * 60 * 1000 });
      const state = this.scanStateMap.get(orgId);
      if (state) {
        state.status = 'completed';
        state.phase = 'complete';
        state.result = result;
        state.completedAt = Date.now();
      }
    })
    .catch((err) => {
      const state = this.scanStateMap.get(orgId);
      if (state) {
        state.status = 'failed';
        state.phase = 'failed';
        state.error = err.message ?? 'Scan failed';
        state.completedAt = Date.now();
      }
    })
    .finally(() => {
      this.inProgress.delete(orgId);
      setTimeout(() => {
        const state = this.scanStateMap.get(orgId);
        if (state && state.status !== 'running') {
          this.scanStateMap.delete(orgId);
        }
      }, 60_000);
    });

  return { scanId: orgId, status: 'running' };
}
```

Key design decisions:
- `progress` starts as `null` during `connecting` — no magic `-1` value
- `scanId` is `orgId` directly — one scan per org, no UUID needed

#### 3. Refactor `getProgress()` to return full scan state
**File**: `apps/api/src/modules/integrations/org-scan.service.ts`
**Changes**: Return `ScanStatusResponse` instead of just `{ total, scanned, currentRepo }`

Replace the current `getProgress` method (lines 19-21):
```typescript
getScanState(orgId: string): ScanStatusResponse | null {
  const state = this.scanStateMap.get(orgId);
  if (!state) {
    const cached = this.cache.get(orgId);
    if (cached && Date.now() < cached.expiresAt) {
      return {
        scanId: orgId,
        status: 'completed',
        phase: 'complete',
        progress: {
          total: cached.result.summary.totalRepos,
          scanned: cached.result.summary.reposScanned,
          currentRepo: '',
          recentRepos: [],
        },
        result: { ...cached.result, cachedAt: new Date(cached.expiresAt - 5 * 60 * 1000).toISOString() },
      };
    }
    return null;
  }
  return {
    scanId: state.scanId,
    status: state.status,
    phase: state.phase,
    progress: state.progress,
    result: state.result,
    error: state.error,
  };
}
```

Import `ScanStatusResponse` from `@tinyops/shared`.

#### 4. Update progress tracking inside `executeScan()`
**File**: `apps/api/src/modules/integrations/org-scan.service.ts`
**Changes**: Update `scanStateMap` instead of `progressMap` throughout `executeScan()`

Specific changes within `executeScan()`:
- **Before repo listing** (before line 80): Set phase to `'discovering'`
  ```typescript
  const state = this.scanStateMap.get(orgId);
  if (state) {
    state.phase = 'discovering';
    state.progress = { total: 0, scanned: 0, currentRepo: '', recentRepos: [] };
  }
  ```
- **After repo listing** (replace line 89): Update with real total and switch to `'scanning'` phase
  ```typescript
  const state = this.scanStateMap.get(orgId);
  if (state) {
    state.phase = 'scanning';
    state.progress = { total: allRepos.length, scanned: 0, currentRepo: '', recentRepos: [] };
  }
  ```
- **During repo scan** (replace lines 141-143): Update currentRepo and recentRepos
  ```typescript
  const state = this.scanStateMap.get(orgId);
  if (state && state.progress) {
    state.progress.currentRepo = repoName;
    state.progress.recentRepos.push(repoName);
    if (state.progress.recentRepos.length > 20) state.progress.recentRepos.shift();
  }
  ```
- **After each repo** (replace lines 265-267): Increment scanned count
  ```typescript
  const state = this.scanStateMap.get(orgId);
  if (state && state.progress) {
    state.progress.scanned = reposScanned;
  }
  ```
- **Before generating suggestions** (before line 281): Switch to `'analyzing'` phase
  ```typescript
  const state = this.scanStateMap.get(orgId);
  if (state) state.phase = 'analyzing';
  ```
- **Remove** the `this.progressMap.delete(orgId)` call at line 290 (cleanup now handled by the 60s TTL timer in `startScan`)

#### 5. Update controller endpoints
**File**: `apps/api/src/modules/integrations/integrations.controller.ts`
**Changes**: Update `scanOrg` to call `startScan`, update `getScanProgress` to call `getScanState`

Replace the `scanOrg` handler (lines 24-29):
```typescript
@Post('github/scan-org')
@Roles('owner', 'admin')
@Audit({ action: 'integration.org-scan', resourceType: 'integration' })
async scanOrg(@Req() req: AuthenticatedRequest) {
  return this.orgScanService.startScan(req.user.orgId);
}
```

Replace the `getScanProgress` handler (lines 37-41):
```typescript
@Get('github/scan-progress')
@Roles('owner', 'admin')
async getScanProgress(@Req() req: AuthenticatedRequest) {
  return this.orgScanService.getScanState(req.user.orgId);
}
```

Note: The existing `GET /github/scan-status` endpoint (lines 50-54, `getLastScanTime`) is NOT modified — it continues to return `{ lastScanAt, repoCount }` for the settings page. The new `getScanState` method is exposed through the existing `/scan-progress` endpoint, avoiding any naming or routing collision.

### Tests (write alongside implementation — TDD):

> Use the `manage-tests` skill (planning mode) to generate detailed specs for this phase.

#### Unit Tests:
**File**: `apps/api/src/modules/integrations/org-scan.service.test.ts`

- `startScan()` returns `{ scanId, status: 'cached' }` when cache is fresh
- `startScan()` returns `{ scanId, status: 'running' }` when scan already in progress
- `startScan()` returns `{ scanId, status: 'running' }` and sets initial scan state for new scan
- `startScan()` sets initial state with `phase: 'connecting'` and `progress: null`
- `getScanState()` returns `null` when no scan and no cache
- `getScanState()` returns cached result with `status: 'completed'` when cache exists
- `getScanState()` returns running state with phase and progress during active scan
- `getScanState()` returns completed state with result after scan finishes
- `getScanState()` returns failed state with error message on scan failure
- Scan state is retained for 60s after completion (not immediately deleted)
- Progress updates correctly through phases: `connecting` → `discovering` → `scanning` → `analyzing` → `complete`
- `progress` is `null` during `connecting` phase (before repos are listed)
- `progress.recentRepos` accumulates up to 20 repo names during scanning
- `recentRepos` shifts oldest when exceeding 20 entries
- Completed result includes `partial: true` when scan times out or hits rate limit
- Concurrent `startScan()` calls for the same org return `{ status: 'running' }` (no duplicate scan)

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/api test` passes all new tests
- [ ] `pnpm --filter @tinyops/api build` compiles without errors
- [ ] TypeScript types compile correctly

#### Manual Verification:
- [ ] `POST /scan-org` returns within <100ms with `{ scanId, status }`
- [ ] `GET /scan-progress` returns phase transitions in correct order
- [ ] `GET /scan-status` (existing endpoint) still returns `{ lastScanAt, repoCount }` unchanged
- [ ] Scan still completes and caches result correctly

---

## Phase 3: Frontend — Poll-Only Flow with Honest Progress

### Overview
Remove the blocking `await apiClient.scanOrg()` call. New flow: call `startScan()` to initiate → poll `pollScanState()` for progress → read result from status response on completion. Replace timer-based status messages with real phase-derived messages. Cap progress at 90% with analyzing-phase pulse.

### Implementation:

#### 1. Update API client methods
**File**: `apps/web/src/lib/api-client.ts`
**Changes**: Replace `scanOrg` with `startScan`, replace `getScanProgress` with `pollScanState`

The new method is named `pollScanState` (not `getScanStatus`) to avoid collision with the existing `getScanStatus` method at line 118 which maps to `GET /scan-status` and returns `{ lastScanAt, repoCount }`.

Replace lines 110-115:
```typescript
startScan: (signal?: AbortSignal) =>
  request<{ scanId: string; status: 'running' | 'completed' | 'cached' }>('/api/integrations/github/scan-org', { method: 'POST', signal }),
pollScanState: () =>
  request<ScanStatusResponse | null>('/api/integrations/github/scan-progress'),
```

Import `ScanStatusResponse` from `@tinyops/shared` at the top. The existing `getScanStatus` at line 118 is left unchanged.

#### 2. Rewrite scan flow in org-scan-reveal.tsx
**File**: `apps/web/src/components/onboarding/org-scan-reveal.tsx`

**Remove**:
- The `STATUS_MESSAGES` array (lines 17-23) — replaced by phase-derived messages
- The `statusIdx` state variable
- The `setInterval` for rotating status messages (line 107)
- The blocking `await apiClient.scanOrg()` call (line 110)
- `setProgress(100)` in the error catch block (line 148)

**Add** new imports:
```typescript
import type { OrgScanResult, OrgScanFinding, ScanPhase, ScanStatusResponse } from '@tinyops/shared';
```

**Replace `runScan` callback** (lines 101-182) with a non-blocking start that includes page-refresh recovery:
```typescript
const runScan = useCallback(async () => {
  const abortController = new AbortController();
  abortRef.current = abortController;
  scanStartTime.current = Date.now();

  try {
    // Check if a scan is already running (page refresh recovery)
    const existingStatus = await apiClient.pollScanState();
    if (existingStatus) {
      if (existingStatus.status === 'completed' && existingStatus.result) {
        handleScanComplete(existingStatus.result);
        return;
      }
      if (existingStatus.status === 'running') {
        // Scan already in progress — polling effect will take over
        if (existingStatus.phase) setPhase(existingStatus.phase);
        return;
      }
    }

    // No existing scan — start a new one
    const response = await apiClient.startScan(abortController.signal);
    if (response.status === 'cached') {
      const status = await apiClient.pollScanState();
      if (status?.result) {
        handleScanComplete(status.result);
      }
    }
  } catch (e: unknown) {
    if ((e as Error).name === 'AbortError') return;
    handleScanError(e as Error);
  }
}, [handleScanComplete, handleScanError]);
```

**Replace the polling effect** (lines 54-89) with a unified poll that drives the entire lifecycle:
```typescript
useEffect(() => {
  if (scanResult || error) return;

  let timer: ReturnType<typeof setTimeout>;
  let cancelled = false;
  const slowTimer = setTimeout(() => setSlow(true), 8000);

  const poll = async () => {
    try {
      const status = await apiClient.pollScanState();
      if (cancelled || !status) return;

      setScanProgress(status.progress);
      setPhase(status.phase);

      if (status.progress && status.progress.total > 0) {
        setProgress(Math.min(90, (status.progress.scanned / status.progress.total) * 90));
      } else if (status.phase === 'discovering') {
        setProgress(5);
      }

      // Build constellation nodes from real repo names
      if (status.progress && status.progress.recentRepos.length > 0) {
        const nodes: RepoNode[] = status.progress.recentRepos.map((name, i) => ({
          id: `r-${i}`,
          name,
          status: i < status.progress!.scanned
            ? 'partial' as const
            : i === status.progress!.scanned
              ? 'scanning' as const
              : 'queued' as const,
        }));
        setConstellationNodes(nodes);
      }

      // Stall detection — only during scanning phase (not during discovering/analyzing)
      if (status.phase === 'scanning' && status.progress) {
        if (status.progress.scanned !== lastProgressChange.current.scanned) {
          lastProgressChange.current = { scanned: status.progress.scanned, at: Date.now() };
          setStalled(false);
        } else if (Date.now() - lastProgressChange.current.at > 15_000) {
          setStalled(true);
        }
      }

      if (status.status === 'completed' && status.result) {
        clearTimeout(slowTimer);
        handleScanComplete(status.result);
        return;
      }

      if (status.status === 'failed') {
        clearTimeout(slowTimer);
        handleScanError(new Error(status.error ?? 'Scan failed'));
        return;
      }
    } catch { /* non-critical polling error */ }

    if (!cancelled) {
      const elapsed = Date.now() - scanStartTime.current;
      timer = setTimeout(poll, getPollInterval(elapsed));
    }
  };

  timer = setTimeout(poll, POLL_INTERVALS.initial);
  return () => {
    cancelled = true;
    clearTimeout(timer);
    clearTimeout(slowTimer);
  };
}, [scanResult, error, handleScanComplete, handleScanError]);
```

Key changes from original plan:
- Stall detection is gated on `phase === 'scanning'` only — no false alarms during `discovering` (repo listing takes 5-10s for large orgs) or `analyzing`
- Constellation uses `status.progress.recentRepos` for real repo names instead of anonymous placeholders
- Failed status routes through `handleScanError` for consistent error categorization (not raw `setError`)

**Add `handleScanComplete` helper**:
```typescript
const handleScanComplete = useCallback((result: OrgScanResult) => {
  setProgress(100);
  setScanResult(result);

  if (result.findings.length > 0) {
    const finalNodes: RepoNode[] = result.findings.slice(0, 20).map((f, i) => ({
      id: `f-${i}`,
      name: f.repo,
      status: f.severity === 'critical' ? 'unprotected' as const :
              f.severity === 'warning' ? 'partial' as const : 'protected' as const,
    }));
    setConstellationNodes(finalNodes);
  }

  if (result.findings.length === 0) {
    // Show "All clear!" state for 2 seconds before advancing
    setZeroFindingsAck(true);
    setTimeout(() => {
      if (!abortRef.current?.signal.aborted) onComplete(result);
    }, 2000);
    return;
  }

  const staggerDelay = shouldReduceMotion ? 0 : 400;
  const revealFindings = async () => {
    for (let i = 0; i < result.findings.length; i++) {
      await new Promise((r) => setTimeout(r, staggerDelay));
      if (abortRef.current?.signal.aborted) return;
      setVisibleFindings((prev) => [...prev, result.findings[i]]);
    }
    completeTimerRef.current = setTimeout(() => {
      if (!abortRef.current?.signal.aborted) onComplete(result);
    }, 1000);
  };
  revealFindings();
}, [onComplete, shouldReduceMotion]);
```

Key change: zero-findings now shows a 2-second "All clear!" acknowledgment state instead of instantly calling `onComplete`.

**Add `handleScanError` helper** (used by both the start call and polling failures for consistent categorization):
```typescript
const handleScanError = useCallback((e: Error) => {
  const msg = e.message ?? 'Scan failed';
  if (!navigator.onLine || msg.includes('Failed to fetch') || msg.includes('NetworkError')) {
    setError('Connection lost. Check your internet and try again.');
    setErrorAction('back');
  } else if (msg.includes('token expired') || msg.includes('401') || msg.includes('403')) {
    if (msg.includes('401') || msg.includes('token expired')) {
      setError('Your GitHub token has expired. Please reconnect.');
      setErrorAction('reconnect');
    } else {
      setError('Org scanning requires admin access. Ask your org owner to run this, or try a pack setup instead.');
      setErrorAction('back');
    }
  } else if (msg.includes('rate limit') || msg.includes('429')) {
    setError('GitHub rate limit reached. Try again in a few minutes.');
    setErrorAction('back');
  } else if (msg.includes('not connected') || msg.includes('Not Found')) {
    setError('GitHub is not connected. Please connect your account first.');
    setErrorAction('back');
  } else {
    setError(msg);
    setErrorAction('back');
  }
}, []);
```

#### 3. Replace status messages with phase-derived text
**File**: `apps/web/src/components/onboarding/org-scan-reveal.tsx`
**Changes**: Add `phase` state, derive messages from real data

Add state:
```typescript
const [phase, setPhase] = useState<ScanPhase>('connecting');
const [stalled, setStalled] = useState(false);
const [zeroFindingsAck, setZeroFindingsAck] = useState(false);
const lastProgressChange = useRef({ scanned: 0, at: Date.now() });
```

Replace `contextualMessages` logic (lines 194-202) with a single derived message function:
```typescript
function getScanMessage(phase: ScanPhase, progress: ScanStatusResponse['progress']): string {
  switch (phase) {
    case 'connecting': return 'Initializing scan...';
    case 'discovering': return 'Finding your repositories...';
    case 'scanning':
      if (!progress) return 'Scanning repositories...';
      if (progress.currentRepo) return `Checking ${progress.currentRepo}...`;
      return `Scanned ${progress.scanned} of ${progress.total} repositories`;
    case 'analyzing': return 'Generating recommendations...';
    case 'complete': return 'Scan complete';
    case 'failed': return 'Scan failed';
  }
}
```

#### 4. Add phase strip above progress bar
**File**: `apps/web/src/components/onboarding/org-scan-reveal.tsx`
**Changes**: Add a minimal phase indicator in the scanning UI (Linear/Vercel style)

The phase strip uses `gap-3` spatial separation with typography-based differentiation (no slash separators). It handles terminal states (`complete`, `failed`) by treating all phases as completed.

Above the progress bar (before line 258), add:
```tsx
{!scanResult && (
  <div className="flex items-center gap-3 text-2xs text-content-tertiary mb-2" role="group" aria-label="Scan phases">
    {([
      { key: 'connecting', label: 'Connect' },
      { key: 'discovering', label: 'Discover' },
      { key: 'scanning', label: 'Scan' },
      { key: 'analyzing', label: 'Analyze' },
    ] as const).map((p) => {
      const PHASE_ORDER = ['connecting', 'discovering', 'scanning', 'analyzing', 'complete', 'failed'] as const;
      const currentIdx = PHASE_ORDER.indexOf(phase);
      const thisIdx = PHASE_ORDER.indexOf(p.key);
      const isActive = p.key === phase;
      const isPast = thisIdx < currentIdx || phase === 'complete' || phase === 'failed';

      return (
        <span
          key={p.key}
          className={cn(
            'transition-colors duration-300',
            isActive && 'text-content-primary font-medium',
            isPast && !isActive && 'text-content-secondary',
          )}
          aria-current={isActive ? 'step' : undefined}
        >
          {p.label}
        </span>
      );
    })}
  </div>
)}
```

Key changes from original plan:
- Uses `gap-3` spatial separation instead of `/` separators (UX review)
- Handles terminal states `complete` and `failed` via `PHASE_ORDER` index comparison (no `-1` indexOf issue)
- Adds `aria-current="step"` on the active phase for accessibility
- Uses `role="group"` + `aria-label` for screen reader context

#### 5. Update progress bar with analyzing-phase pulse
**File**: `apps/web/src/components/onboarding/org-scan-reveal.tsx`
**Changes**: Add opacity pulse animation during `analyzing` phase to communicate "still working" at 90%

Replace the progress bar (line 258-264):
```tsx
<div className="h-1 rounded-full bg-surface-tertiary overflow-hidden" role="progressbar" aria-valuenow={Math.round(progress)} aria-valuemin={0} aria-valuemax={100} aria-label="Scan progress">
  <motion.div
    className="h-full bg-accent rounded-full"
    animate={{
      width: `${progress}%`,
      opacity: phase === 'analyzing' && !shouldReduceMotion ? [1, 0.6, 1] : 1,
    }}
    transition={{
      width: { duration: 0.3, ease: 'linear' },
      opacity: { duration: 1.5, repeat: Infinity, ease: 'easeInOut' },
    }}
  />
</div>
```

The pulse is functional motion (indicating state), not decorative — it respects `prefers-reduced-motion` and only activates during the analyzing phase when progress is frozen at 90%.

Replace the status message text (line 265-271) with:
```tsx
<p className="text-xs text-content-tertiary">
  {slow && progress < 90
    ? (progress > 70
      ? 'Almost there — checking the last few repos...'
      : 'Scanning a larger account — this might take a moment...')
    : getScanMessage(phase, scanProgress)}
</p>
```

#### 6. Add zero-findings success state
**File**: `apps/web/src/components/onboarding/org-scan-reveal.tsx`
**Changes**: Add an "All clear!" acknowledgment when scan completes with 0 findings

After the `scanResult && scanResult.summary.totalRepos === 0` block (line 226-242), add a new block for the zero-findings case:
```tsx
{scanResult && zeroFindingsAck && scanResult.summary.totalRepos > 0 && (
  <div className="text-center py-12">
    <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-success/10 mx-auto mb-4">
      <Check className="h-6 w-6 text-success" />
    </div>
    <h3 className="text-lg font-semibold text-content-primary mb-1">All clear</h3>
    <p className="text-sm text-content-tertiary max-w-sm mx-auto">
      No issues found across {scanResult.summary.reposScanned} repositories.
    </p>
  </div>
)}
```

#### 7. Add inline error state for mid-scan failures
**File**: `apps/web/src/components/onboarding/org-scan-reveal.tsx`
**Changes**: When an error occurs after partial progress, show it inline instead of replacing the entire scan UI

Update the error rendering (lines 210-224) to check for partial progress:
```tsx
if (error) {
  // Full-screen error when no progress was made
  if (!scanProgress || scanProgress.scanned === 0) {
    return (
      <div className="text-center py-12">
        <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-danger/10 mx-auto mb-4">
          <AlertCircle className="h-6 w-6 text-danger" />
        </div>
        <p className="text-sm text-danger mb-2">{error}</p>
        <div className="flex gap-3 justify-center mt-4">
          <Button variant="secondary" size="sm" onClick={onCancel}>
            {errorAction === 'reconnect' ? 'Reconnect GitHub' : 'Back to options'}
          </Button>
        </div>
      </div>
    );
  }
  // Inline error when partial progress exists — show context
  // Falls through to the scanning UI below with error banner
}
```

In the scanning UI section, add an inline error banner before the cancel button:
```tsx
{error && scanProgress && scanProgress.scanned > 0 && (
  <div className="rounded-lg border border-danger/20 bg-danger/5 px-4 py-3 text-xs text-danger mt-3" role="alert" aria-live="polite">
    <AlertCircle className="h-3.5 w-3.5 inline mr-1.5" />
    {error} ({scanProgress.scanned}/{scanProgress.total} repos scanned)
    <div className="flex gap-2 mt-2">
      <button
        onClick={() => {
          setError(null);
          setStalled(false);
          scanStarted.current = false;
          runScan();
        }}
        className="text-accent hover:text-accent-muted font-medium"
      >
        Retry
      </button>
      <button onClick={onCancel} className="text-content-secondary hover:text-content-primary">
        {errorAction === 'reconnect' ? 'Reconnect GitHub' : 'Back to options'}
      </button>
    </div>
  </div>
)}
```

#### 8. Stall recovery UI with "Wait" option
**File**: `apps/web/src/components/onboarding/org-scan-reveal.tsx`
**Changes**: Show contextual recovery message when stalled with both Wait and Retry options

After the time estimate, add:
```tsx
{stalled && !error && (
  <div className="flex items-center gap-2 text-xs text-content-secondary mt-2" aria-live="polite">
    <span>Taking longer than usual.</span>
    <button
      onClick={() => {
        lastProgressChange.current = { scanned: lastProgressChange.current.scanned, at: Date.now() };
        setStalled(false);
      }}
      className="text-content-secondary hover:text-content-primary font-medium"
    >
      Wait
    </button>
    <button
      onClick={() => {
        abortRef.current?.abort();
        scanStarted.current = false;
        setStalled(false);
        setProgress(0);
        setPhase('connecting');
        setScanProgress(null);
        runScan();
      }}
      className="text-accent hover:text-accent-muted font-medium"
    >
      Retry
    </button>
  </div>
)}
```

Key changes from original plan:
- "Wait" resets the 15s stall timer so the user can choose to keep waiting (does not restart scan)
- "Retry" restarts the scan (backend scan continues in background; `inProgress` guard returns `running`, polling resumes)
- `aria-live="polite"` for screen reader announcements

#### 9. "Skip scan for now" with destination context
**File**: `apps/web/src/components/onboarding/org-scan-reveal.tsx`
**Changes**: Update cancel button text and add destination clarity

Replace the Cancel button (lines 278-281):
```tsx
<div className="mt-3">
  <Button
    variant="ghost"
    size="sm"
    onClick={() => { abortRef.current?.abort(); onCancel(); }}
  >
    {slow ? 'Continue without scanning' : 'Cancel'}
  </Button>
</div>
```

#### 10. Visibility change handler update
**File**: `apps/web/src/components/onboarding/org-scan-reveal.tsx`
**Changes**: Update the visibility handler (lines 91-99) to use new API

```typescript
useEffect(() => {
  const handler = () => {
    if (document.visibilityState === 'visible' && !scanResult) {
      apiClient.pollScanState().then(s => {
        if (s?.progress) setScanProgress(s.progress);
        if (s?.phase) setPhase(s.phase);
      }).catch(() => {});
    }
  };
  document.addEventListener('visibilitychange', handler);
  return () => document.removeEventListener('visibilitychange', handler);
}, [scanResult]);
```

### Tests (write alongside implementation — TDD):

> Use the `manage-tests` skill (planning mode) to generate detailed specs for this phase.

#### Unit Tests:
- `getScanMessage()` returns correct text for each of the 6 phases
- `getScanMessage()` shows `currentRepo` when available during scanning phase
- `getScanMessage()` returns 'Scan complete' for `complete` phase
- `getScanMessage()` returns 'Scan failed' for `failed` phase

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/web build` compiles without errors
- [ ] TypeScript types compile correctly
- [ ] No `apiClient.scanOrg` references remain in the codebase
- [ ] No `apiClient.getScanProgress` references remain in `org-scan-reveal.tsx`
- [ ] `apiClient.getScanStatus` (the existing method for `{ lastScanAt, repoCount }`) is unchanged

#### Manual Verification:
- [ ] Clicking "Scan my org" returns to the UI within <200ms (no freeze)
- [ ] Progress bar advances smoothly from 0% to 90% during scan
- [ ] Phase strip updates: Connect → Discover → Scan → Analyze (no slash separators)
- [ ] Phase strip handles completion (all phases appear completed)
- [ ] Status messages reflect actual scan state (repo names, counts)
- [ ] Progress hits 100% only when results are displayed
- [ ] Progress bar pulses during analyzing phase (no pulse with reduced motion)
- [ ] Constellation shows real repo names (not `repo-0`, `repo-1`)
- [ ] Findings stagger-animate in correctly
- [ ] `onComplete` fires after findings are revealed
- [ ] Zero findings: "All clear" screen shows for 2s before advancing
- [ ] Stall at 15s shows "Taking longer than usual. Wait | Retry"
- [ ] "Wait" resets the stall timer, "Retry" restarts
- [ ] Mid-scan error shows inline with progress context (e.g., "15/47 repos scanned")
- [ ] Pre-progress error shows full-screen error card
- [ ] "Cancel" changes to "Continue without scanning" after 8s
- [ ] Page refresh mid-scan resumes progress (doesn't restart from 0%)
- [ ] Tab switch and return updates progress correctly

---

## Phase 4: Backend + Frontend Tests

### Overview
Add comprehensive tests for the refactored `OrgScanService` and the frontend `getScanMessage` utility. Tests are consolidated in one phase to avoid duplication.

### Implementation:

#### 1. Backend test file
**File**: `apps/api/src/modules/integrations/org-scan.service.test.ts`

```typescript
describe('OrgScanService', () => {
  describe('startScan', () => {
    it('returns cached status when cache is fresh');
    it('returns running status when scan already in progress');
    it('starts new scan and returns immediately with running status');
    it('sets initial scan state with phase connecting and progress null');
    it('concurrent calls for same org do not start duplicate scans');
  });

  describe('getScanState', () => {
    it('returns null when no scan and no cache');
    it('returns cached result as completed status');
    it('returns running state with phase and progress during active scan');
    it('returns completed state with result after scan finishes');
    it('returns failed state with error message on scan failure');
    it('retains completed state for 60s after completion');
    it('returns null after 60s TTL expires and no cache');
    it('includes recentRepos in progress during scanning');
  });

  describe('executeScan phases', () => {
    it('transitions through connecting → discovering → scanning → analyzing → complete');
    it('sets progress with total after discovering phase');
    it('increments scanned count per repo');
    it('updates currentRepo during scanning');
    it('accumulates recentRepos up to 20 entries');
    it('shifts oldest recentRepo when exceeding 20');
    it('sets phase to analyzing before generating suggestions');
  });

  describe('error handling', () => {
    it('sets failed status when credentials are missing');
    it('sets partial in result when timeout exceeded');
    it('sets partial in result when rate limited');
    it('continues scanning remaining repos after 403 on one repo');
    it('completed result includes partial: true and partialReason for timeout');
  });
});
```

Mock `IntegrationsService` and the module-level `fetchJson`/`checkCodeowners`/`checkCIWorkflows` functions. Use `vi.useFakeTimers()` for the 60s TTL cleanup tests.

#### 2. Frontend test file
**File**: `apps/web/src/components/onboarding/org-scan-reveal.test.ts`

```typescript
describe('getScanMessage', () => {
  it('returns "Initializing scan..." for connecting phase');
  it('returns "Finding your repositories..." for discovering phase');
  it('returns repo name when currentRepo is set during scanning');
  it('returns scanned/total count when no currentRepo during scanning');
  it('returns "Generating recommendations..." for analyzing phase');
  it('returns "Scan complete" for complete phase');
  it('returns "Scan failed" for failed phase');
  it('returns "Scanning repositories..." when scanning with null progress');
});
```

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/api test` passes all new tests
- [ ] Test coverage covers critical paths: start, poll, complete, fail, TTL cleanup, phase transitions

#### Manual Verification:
- [ ] Tests are colocated with source files

---

## Performance Considerations

- `POST /scan-org` response time drops from 10-60s to <100ms
- Polling adds ~1 request/second during scan (existing behavior, just more useful now)
- In-memory scan state is small (one entry per org) and cleaned up after 60s
- No new network requests — same number of polls, just the start request is non-blocking
- `recentRepos` buffer is capped at 20 entries — negligible memory

## Migration Notes

- The `scanOrg` method is renamed to `startScan` with a different return type
- The `getProgress` method is renamed to `getScanState` with a richer return type
- The `GET /scan-progress` endpoint path is unchanged (backward compatible for any direct callers)
- The `POST /scan-org` endpoint path is unchanged (same route, different response shape)
- The `GET /scan-status` endpoint and `apiClient.getScanStatus` are completely unchanged
- Frontend `apiClient.scanOrg` → `apiClient.startScan`
- Frontend `apiClient.getScanProgress` → `apiClient.pollScanState` (distinct from existing `getScanStatus`)
- No database migration needed — all state remains in-memory

## Known Limitations

- **No server-side abort**: When the user cancels, the backend scan continues to completion. This is acceptable for single-instance deployment — the scan is bounded by the 60s timeout and results are cached for reuse. The `inProgress` guard prevents duplicate scans if the user re-initiates.
- **In-memory state**: Progress state is lost on API restart. Documented in existing TODO for Redis migration.
- **Concurrent `reposScanned++`**: Safe in single-threaded Node.js. Must use atomic operations (e.g., Redis INCR) if migrated to distributed state.
- **60s TTL window**: If the user leaves and returns after 60s AND the cache has expired, `getScanState` returns `null`. The frontend's `runScan` handler starts a new scan in this case, which is the correct behavior.

## References

- Original issue: #140
- Related issues: #145 (switch-repo same pattern), #146 (pr-health scan same pattern)
- Business review: `.context/reviews/business-review-140.md`
- UX review: `.context/reviews/ux-review-140.md`
- Consumer review: `.context/reviews/consumer-review-140.md`
- Backend service: `apps/api/src/modules/integrations/org-scan.service.ts`
- Controller: `apps/api/src/modules/integrations/integrations.controller.ts`
- Frontend component: `apps/web/src/components/onboarding/org-scan-reveal.tsx`
- API client: `apps/web/src/lib/api-client.ts`
- Shared types: `packages/shared/src/types/org-scan.ts`
