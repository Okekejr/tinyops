## AI Context Summary

- **Purpose**: Convert PR health switch-repo and scan endpoints from synchronous blocking to async fire-and-poll, fixing UI freezes of 10-30s and 5-20s respectively
- **Use When**: Implementing fixes for issues #145 (switch-repo blocks UI) and #146 (scan blocks UI)
- **Key Components**: PrHealthService, PrHealthController, repo-switch-confirm.tsx, pack-scan-reveal.tsx, scan-reveal.tsx, repo-switcher.tsx, pr-health/page.tsx, api-client.ts, @tinyops/shared pr-health types
- **Critical Dependencies**: Existing org-scan async pattern (OrgScanService), in-memory state maps, adaptive polling infrastructure
- **Common Patterns**: Fire-and-forget HTTP + poll for status, adaptive polling intervals, phase-based progress, stall detection, partial failure surfacing
- **Related Files**: `.context/reviews/business-review-145-146.md`, `.context/reviews/ux-review-145-146.md`, `.context/reviews/consumer-review-145-146.md`, `docs/projects/org-scan-async-progress/implementation-plan.md`

# PR Health: Async Progress for Switch-Repo & Scan — Implementation Plan

**Issues**: #145 (switch-repo blocks UI 10-30s), #146 (scan blocks UI 5-20s)
**Branch**: `fix/pr-health-async-progress`

## Skills To Be Used

- **manage-tests**: Use when implementing test files in Phases 2 and 4

## Overview

`POST /pr-health/switch-repo` blocks the HTTP response for 10-30s while performing deactivation + activation + full scan. `POST /pr-health/scan` blocks for 5-20s while scanning all open PRs in batches of 10. Both endpoints show fake frontend progress (cosmetic 3-step display, synthetic +2%/100ms bar) completely disconnected from server state. The scan endpoint silently swallows errors and returns `{ score: 100, empty: true }` — fabricating success when the scan actually failed.

All three reviews (business, UX, consumer) agree: apply the same fire-and-forget + poll pattern proven in #140 (org-scan), surface real progress, stop lying to users.

## Current State Analysis

### Key Discoveries:

- `POST /switch-repo` awaits 6 sequential operations in one HTTP request: validate, cooldown check, verify access, deactivate, activate, scan (`pr-health.service.ts:65-121`)
- `POST /scan` iterates all open PRs in batches of 10 with 1 GitHub API call per PR (file list fetch) (`pr-health.service.ts:123-216`)
- **Silent failure**: `switchRepo()` catches scan errors and returns `{ score: 100, findings: [], empty: true }` (`pr-health.service.ts:108-120`) — users see "All clear" when scan failed
- `repo-switch-confirm.tsx` shows 3 fake steps (lines 37-41) that all mark "done" simultaneously when the single API call returns (line 52)
- `pack-scan-reveal.tsx` runs `setInterval(() => setProgress(p + 2), 100)` (line 47) — synthetic progress capped at 90% regardless of server state
- `pack-scan-reveal.tsx` cycles status messages every 1200ms (line 46) disconnected from reality
- `repo-switcher.tsx` suppresses Escape (lines 52-64) and click-outside (lines 39-50) during switching — user is trapped
- In-memory `switchCooldowns` Map (service line 31) is lost on restart, keyed by `orgId`
- `OrgScanService` (`org-scan.service.ts`) provides the exact pattern to replicate: state map, phases, fire-and-forget, 60s TTL cleanup, deduplication
- NestJS controllers returning `null` produce empty HTTP bodies — must return `?? {}` (learned from #140)
- React Strict Mode double-mounts effects — don't pass AbortSignal to fire-and-forget POST requests

### Existing Shared Types:

- `ScanPhase` type in `@tinyops/shared` (`packages/shared/src/types/org-scan.ts:51`): `'connecting' | 'discovering' | 'scanning' | 'analyzing' | 'complete' | 'failed'`
- `ScanResult` interface in `apps/web/src/lib/pr-health.ts:16-23`: `{ repo, totalPrs, findings, score, scannedAt, empty }`
- `Finding` interface in `apps/web/src/lib/pr-health.ts:1-14`

## What We're NOT Doing

- No Redis migration for state maps (in-memory is fine for single instance, add TODO)
- No BullMQ job queue (polling is sufficient)
- No SSE/WebSocket (polling pattern is proven and already established)
- No server-side abort propagation — cancelling on client stops polling, backend continues to completion (bounded by batch count; `inProgress` guard prevents duplicates)
- Not touching `activatePack()`, `deactivatePack()`, `getPackStatus()`, `getHealthScore()`, `snoozeFinding()`, `dismissFinding()`, `getActiveFindings()`, or `updateRuleThreshold()` — only `switchRepo()` and `scanRepository()`
- `switchId` and `scanId` use `orgId` directly — one operation per org at a time, enforced by `inProgress` sets
- Not migrating `switchCooldowns` to Redis (accept in-memory with TODO)
- Not adding server-side abort propagation for cancelled operations — backend runs to completion, bounded by batch count
- Not adding real-time findings streaming during scan (nice-to-have for future — would require `recentFindings` in progress response)

## Implementation Approach

Replicate the `OrgScanService` pattern for both operations. The service gets two in-memory state maps (`switchStateMap`, `scanStateMap`), two `inProgress` sets, and new methods to start/poll each operation. The controller gets four new endpoints (start + status for each). The frontend components get rebuilt with real polling, phase tracking, stall detection, cancel, and honest progress. Shared types are added to `@tinyops/shared` for type safety across API boundary.

---

## Phase 1: Shared Types

### Overview
Add PR health async types to `@tinyops/shared` so both backend and frontend share the same contracts.

### Implementation:

#### 1. New shared type definitions
**File**: `packages/shared/src/types/pr-health.ts` (new file)
**Changes**: Define types for switch-repo and scan async operations

```typescript
// Switch-repo phases: validate → deactivate → activate → scan → complete/failed
export type SwitchPhase = 'validating' | 'deactivating' | 'activating' | 'scanning' | 'complete' | 'failed';

// Scan phases: connect → fetch PRs → analyze batches → complete/failed
export type PrScanPhase = 'connecting' | 'fetching_prs' | 'analyzing' | 'complete' | 'failed';

export interface SwitchProgress {
  phase: SwitchPhase;
  scanProgress?: { scanned: number; total: number };
}

export interface PrScanProgress {
  scanned: number;
  total: number;
  currentPr?: { number: number; title: string };
}

export interface SwitchStatusResponse {
  switchId: string;
  targetRepo: string;
  status: 'running' | 'completed' | 'failed';
  phase: SwitchPhase;
  progress: SwitchProgress | null;
  result?: ScanResult;
  error?: string;
}

export interface PrScanStatusResponse {
  scanId: string;
  status: 'running' | 'completed' | 'failed';
  phase: PrScanPhase;
  progress: PrScanProgress | null;
  result?: ScanResult;
  error?: string;
  partial?: boolean;
  partialReason?: string;
}
```

Note: The `ScanResult` type referenced here is currently defined in the backend service (`pr-health.service.ts:9-27`) and duplicated in the frontend (`apps/web/src/lib/pr-health.ts:16-23`). As part of this phase, move the canonical `ScanResult` and `Finding` interfaces to `@tinyops/shared` so both sides import from one source. Both types go in the same file `packages/shared/src/types/pr-health.ts` (no separate file needed):

```typescript
export interface Finding {
  prNumber: number;
  prTitle: string;
  author: string;
  rule: string;  // 'stale_pr' | 'oversized_pr' | 'missing_tests' | 'healthy' at runtime, but string in DB/API
  severity: 'warning' | 'ok';
  detail: string;
  value: number | null;
  url: string;
  id?: string;
  status?: string;
  lastSeenAt?: string;
  lastAlertedAt?: string;
}

export interface ScanResult {
  repo: string;
  totalPrs: number;
  findings: Finding[];
  score: number | null;  // null when scan failed (never fabricate 100)
  scannedAt: string;
  empty: boolean;
  partial?: boolean;
  partialReason?: string;
}
```

**Type decisions (addressing review findings):**
- `Finding.rule` is `string` (not a union literal) because the DB column returns `string` and the service assigns `string`. Narrowing to a union would cause type conflicts with DB query results. Frontend switch/match statements on `rule` must include a `default` case to handle unknown values gracefully (future rules won't require frontend changes).
- `Finding` includes optional `id`, `status`, `lastSeenAt`, `lastAlertedAt` fields that the frontend already uses (from `apps/web/src/lib/pr-health.ts:10-14`) for dashboard display of persisted findings.
- `ScanResult.score` is `number | null` — returns `null` when scan failed (instead of fabricating `100`). Frontend displays "—" or "Scan failed" when `null`.
- `SwitchStatusResponse` includes `targetRepo: string` so the frontend can display the repo name during resume-on-return without needing to store it locally.
- No `import()` type syntax — all types in the same file use direct references.

#### 2. Export from shared package barrel
**File**: `packages/shared/src/index.ts` (the actual barrel — NOT `types/index.ts` which does not exist)
**Changes**: Add export for new type file

```typescript
export * from './types/pr-health';
```

#### 3. Update backend service to import from shared
**File**: `apps/api/src/modules/pr-health/pr-health.service.ts`
**Changes**: Replace local `Finding` and `ScanResult` interfaces (lines 9-27) with imports from `@tinyops/shared`. The backend's `rule: string` matches the shared type.

#### 4. Update frontend to import from shared
**File**: `apps/web/src/lib/pr-health.ts`
**Changes**: Replace local `Finding` and `ScanResult` interfaces (lines 1-23) with re-exports from `@tinyops/shared`. Keep `HealthScore`, `PackStatus`, `ScoreLabel`, and utility functions as-is.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- Type compilation: verify all new types compile cleanly with `tsc --noEmit` on the shared package

### Success Criteria:

#### Automated Verification:
- [x] `pnpm --filter @tinyops/shared build` passes
- [x] `pnpm --filter @tinyops/api build` passes (backend imports compile)
- [x] `pnpm --filter @tinyops/web build` passes (frontend imports compile)
- [x] No duplicate type definitions — `Finding` and `ScanResult` defined only in `@tinyops/shared`

#### Manual Verification:
- [x] IDE autocomplete works for new types in both backend and frontend files

---

## Phase 2: Backend — Async Switch-Repo

### Overview
Convert `switchRepo()` from synchronous blocking to fire-and-forget with state map and poll endpoint. Remove the silent failure that fabricates `{ score: 100 }`.

### Implementation:

#### 1. Add state maps and inProgress guard to service
**File**: `apps/api/src/modules/pr-health/pr-health.service.ts`
**Changes**: Add new data structures after `switchCooldowns` (line 31)

```typescript
// After line 33 (UNDO_WINDOW_MS)
private switchStateMap = new Map<string, {
  switchId: string;
  targetRepo: string;
  status: 'running' | 'completed' | 'failed';
  phase: SwitchPhase;
  progress: SwitchProgress | null;
  result?: ScanResult;
  error?: string;
  completedAt?: number;
}>();
private switchInProgress = new Set<string>();
private switchCleanupTimers = new Map<string, ReturnType<typeof setTimeout>>();
```

#### 2. New method: `startSwitch()`
**File**: `apps/api/src/modules/pr-health/pr-health.service.ts`
**Changes**: Add new public method that returns immediately

This method:
1. Checks `switchInProgress` — if already running, returns `{ switchId: orgId, status: 'running' }` (deduplication)
2. Calls `enforceSwitchCooldown(orgId, newRepo)` — synchronous, throws 429 if rate-limited
3. Validates repo format (regex check from current line 66-68)
4. Sets initial state in `switchStateMap`: `{ switchId: orgId, targetRepo: newRepo, status: 'running', phase: 'validating', progress: null }`
5. Adds `orgId` to `switchInProgress`
6. Cancels any existing cleanup timer: `clearTimeout(this.switchCleanupTimers.get(orgId))`
7. Calls `executeSwitch(orgId, newRepo, plan)` WITHOUT await — fire-and-forget via `.then().catch().finally()`:
   - `.then()`: Set `status: 'completed'`, `phase: 'complete'`, store `result`, set `completedAt: Date.now()`
   - `.catch(error)`: Set `status: 'failed'`, `phase: 'failed'`, store `error.message`, set `completedAt: Date.now()`. **Delete cooldown entry** (`this.switchCooldowns.delete(orgId)`) so user can retry immediately after failure.
   - `.finally()`: Remove from `switchInProgress`. Schedule TTL cleanup **with running-state guard** (matching `org-scan.service.ts:121-126`):
     ```typescript
     const timer = setTimeout(() => {
       const state = this.switchStateMap.get(orgId);
       if (state && state.status !== 'running') {
         this.switchStateMap.delete(orgId);
       }
       this.switchCleanupTimers.delete(orgId);
     }, 60_000);
     this.switchCleanupTimers.set(orgId, timer);
     ```
8. Returns `{ switchId: orgId, status: 'running' }`

#### 3. Refactor: `executeSwitch()` (renamed from `switchRepo()`)
**File**: `apps/api/src/modules/pr-health/pr-health.service.ts`
**Changes**: Refactor current `switchRepo()` (lines 65-121) into private `executeSwitch()` that updates state map at each phase

The current method becomes `private async executeSwitch(orgId, newRepo, plan)`:

- **Phase: validating** — verify repo access via `integrationsService.fetchData()` (current lines 78-83). On 404, delete cooldown, set state to failed, throw.
- **Phase: deactivating** — update `switchStateMap` phase to `'deactivating'`, then call `deactivatePack(orgId)` (current line 85)
- **Phase: activating** — update phase to `'activating'`, then call `activatePack(orgId, newRepo, plan)` (current lines 87-106). On failure, attempt rollback, set state to failed with specific error ("Activation failed, rolled back to {previousRepo}" or "Activation failed, rollback also failed — please set up monitoring again")
- **Phase: scanning** — update phase to `'scanning'`, update `switchStateMap.progress` to `{ phase: 'scanning', scanProgress: { scanned: 0, total: 0 } }`. Then call `executeScan()` **directly** (NOT through `startScan()`) to avoid conflicting state map entries. The scan updates `switchStateMap.progress.scanProgress` in-place by accepting an optional progress callback parameter:
  ```typescript
  private async executeScan(
    orgId: string,
    repo: string,
    onProgress?: (scanned: number, total: number, currentPr?: { number: number; title: string }) => void,
  ): Promise<ScanResult>
  ```
  When called from `executeSwitch`, the callback writes to `switchStateMap`. When called from `startScan`, the callback writes to `scanStateMap`. This avoids dual state-map confusion.
- **CRITICAL: `upsertFindings` must be called** — the current `scanRepository()` calls `await this.upsertFindings(orgId, repo, allFindings)` at line 213 to persist findings to the database. The refactored `executeScan()` MUST preserve this call. Without it, health score, snooze, dismiss, and the dashboard findings list all break.
- **CRITICAL CHANGE: Remove silent failure catch block** (current lines 108-120). Instead:
  - If scan succeeds: return `ScanResult` as before
  - If scan fails: return `ScanResult` with `{ findings: [], score: null, empty: true, partial: true, partialReason: "Scan failed: {message}" }`. The `status` in the switch state map should still be `'completed'` (the switch itself succeeded), but the result carries the scan failure info. `score: null` (not `0` or `100`) signals "no data" — frontend displays "—" or "Scan failed".
  - **Delete cooldown on pre-scan failure**: If the switch fails during `validating`/`deactivating`/`activating`, delete the cooldown entry so user can retry immediately without waiting 5 minutes.

#### 4. New method: `getSwitchState()`
**File**: `apps/api/src/modules/pr-health/pr-health.service.ts`
**Changes**: Add getter for poll endpoint

```typescript
getSwitchState(orgId: string): SwitchStatusResponse | null {
  return this.switchStateMap.get(orgId) ?? null;
}
```

#### 5. New method: `getCooldownState()`
**File**: `apps/api/src/modules/pr-health/pr-health.service.ts`
**Changes**: Expose cooldown info for frontend

```typescript
getCooldownState(orgId: string): { active: boolean; remainingMs: number } {
  const entry = this.switchCooldowns.get(orgId);
  if (!entry) return { active: false, remainingMs: 0 };
  const elapsed = Date.now() - entry.at;
  if (elapsed >= this.SWITCH_COOLDOWN_MS) {
    this.switchCooldowns.delete(orgId);
    return { active: false, remainingMs: 0 };
  }
  return { active: true, remainingMs: this.SWITCH_COOLDOWN_MS - elapsed };
}
```

Note: `previousRepo` is intentionally omitted from the response — it's only used internally for the undo window logic (service line 57). Exposing it in the API would confuse the frontend (the value is the *new* repo when no previous existed, per line 76's `previousRepo ?? newRepo`).

#### 6. New controller endpoints
**File**: `apps/api/src/modules/pr-health/pr-health.controller.ts`
**Changes**: Replace sync `switchRepo` endpoint, add status + cooldown endpoints

Replace current `POST /switch-repo` (lines 16-21). Use `BadRequestException` (already imported in controller line 1) for consistency with all other endpoints in this controller. Add Zod validation (matching the pattern from commit `0eadb42`):

```typescript
import { z } from 'zod';

const switchRepoSchema = z.object({ newRepo: z.string().min(1).regex(/^[\w.-]+\/[\w.-]+$/) });

@Post('switch-repo')
async switchRepo(@Req() req: AuthenticatedRequest, @Body() body: { newRepo: string }) {
  const parsed = switchRepoSchema.safeParse(body);
  if (!parsed.success) throw new BadRequestException('newRepo must be a valid owner/repo string');
  const org = await this.organizationsService.findById(req.user.orgId);
  return this.prHealthService.startSwitch(req.user.orgId, parsed.data.newRepo, org.plan) ?? {};
}
```

Add new endpoints:
```typescript
@Get('switch-status')
async switchStatus(@Req() req: AuthenticatedRequest) {
  return this.prHealthService.getSwitchState(req.user.orgId) ?? {};
}

@Get('switch-cooldown')
async switchCooldown(@Req() req: AuthenticatedRequest) {
  return this.prHealthService.getCooldownState(req.user.orgId);
}
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `startSwitch()`: returns `{ switchId, status: 'running' }` immediately without awaiting scan
- `startSwitch()`: deduplicates — second call while first is running returns same switchId
- `startSwitch()`: enforces cooldown — throws 429 with remaining time
- `executeSwitch()`: updates phase at each step (validating → deactivating → activating → scanning → complete)
- `executeSwitch()`: passes progress callback to `executeScan()`, switch state map receives scan progress
- `executeSwitch()`: on scan failure, result has `partial: true, partialReason`, `score: null` (NOT `100`)
- `executeSwitch()`: on activation failure with rollback, error message includes previous repo name
- `executeSwitch()`: on pre-scan failure, cooldown is deleted (user can retry immediately)
- `executeSwitch()`: calls `upsertFindings()` on successful scan (verifying DB persistence)
- `getSwitchState()`: returns null when no operation exists
- `getSwitchState()`: returns current state during operation including `targetRepo`
- `getSwitchState()`: state auto-cleans after 60s TTL only if not running (running-state guard)
- `getSwitchState()`: new operation cancels old cleanup timer (no stale timer deletes new state)
- `getCooldownState()`: returns `{ active: true, remainingMs }` during cooldown
- `getCooldownState()`: returns `{ active: false }` after cooldown expires

#### Integration Tests:
- `POST /pr-health/switch-repo` returns immediately with `{ switchId, status: 'running' }`
- `GET /pr-health/switch-status` returns progress during switch
- `GET /pr-health/switch-status` returns `{ status: 'completed', result }` after switch finishes
- `GET /pr-health/switch-cooldown` returns cooldown state

### Success Criteria:

#### Automated Verification:
- [x] All unit tests pass
- [ ] All integration tests pass
- [x] `POST /switch-repo` response time < 500ms (previously 10-30s)
- [x] `GET /switch-status` returns non-null during active switch
- [x] Type checking passes

#### Manual Verification:
- [ ] Switch-repo returns instantly when tested via curl
- [ ] Polling switch-status shows phase progression
- [ ] Scan failure in switch results in `partial: true` (NOT `score: 100`)
- [ ] Second switch during cooldown returns 429 with remaining time

---

## Phase 3: Backend — Async Scan

### Overview
Convert `scanRepository()` to fire-and-forget with state map, poll endpoint, and real progress reporting. Remove synthetic "success" on failure.

### Implementation:

#### 1. Add scan state map and inProgress guard
**File**: `apps/api/src/modules/pr-health/pr-health.service.ts`
**Changes**: Add after switch state structures

```typescript
private scanStateMap = new Map<string, {
  scanId: string;
  status: 'running' | 'completed' | 'failed';
  phase: PrScanPhase;
  progress: PrScanProgress | null;
  result?: ScanResult;
  error?: string;
  partial?: boolean;
  partialReason?: string;
  completedAt?: number;
}>();
private scanInProgress = new Set<string>();
private scanCleanupTimers = new Map<string, ReturnType<typeof setTimeout>>();
private readonly SCAN_TIMEOUT_MS = 90_000; // 90s backend timeout for scan operations
```

#### 2. New method: `startScan()`
**File**: `apps/api/src/modules/pr-health/pr-health.service.ts`
**Changes**: Public method that returns immediately

This method:
1. Checks `scanInProgress` — if already running, returns `{ scanId: orgId, status: 'running' }` (deduplication)
2. Sets initial state: `{ scanId: orgId, status: 'running', phase: 'connecting', progress: null }`
3. Adds `orgId` to `scanInProgress`
4. Cancels any existing cleanup timer: `clearTimeout(this.scanCleanupTimers.get(orgId))`
5. Creates a progress callback that writes to `scanStateMap`:
   ```typescript
   const onProgress = (scanned: number, total: number, currentPr?: { number: number; title: string }) => {
     const state = this.scanStateMap.get(orgId);
     if (state) state.progress = { scanned, total, currentPr };
   };
   ```
6. Calls `executeScan(orgId, repo, onProgress)` WITHOUT await — fire-and-forget:
   - `.then(result)`: Set `status: 'completed'`, `phase: 'complete'`, store `result`, check for partial flag
   - `.catch(error)`: Set `status: 'failed'`, `phase: 'failed'`, store error message
   - `.finally()`: Remove from `scanInProgress`. Schedule TTL cleanup **with running-state guard**:
     ```typescript
     const timer = setTimeout(() => {
       const state = this.scanStateMap.get(orgId);
       if (state && state.status !== 'running') {
         this.scanStateMap.delete(orgId);
       }
       this.scanCleanupTimers.delete(orgId);
     }, 60_000);
     this.scanCleanupTimers.set(orgId, timer);
     ```
7. Returns `{ scanId: orgId, status: 'running' }`

#### 3. Refactor: `executeScan()` (renamed from `scanRepository()`)
**File**: `apps/api/src/modules/pr-health/pr-health.service.ts`
**Changes**: Refactor current `scanRepository()` (lines 123-216) to update state map with real progress

**Architecture decision: `scanRepository()` vs `executeScan()`**

`scanRepository()` remains as a thin public wrapper for callers that don't need fire-and-forget (e.g. future cron jobs). `executeScan()` is the private core that accepts an `onProgress` callback. Both `startScan()` and `executeSwitch()` call `executeScan()` with their respective callbacks — never `startScan()` from `executeSwitch()`.

```typescript
// Public wrapper — retained for non-async callers (cron jobs, webhook triggers).
// Routes through startScan() to respect the inProgress guard, then awaits result.
async scanRepository(orgId: string, repo: string): Promise<ScanResult> {
  const { status } = this.startScan(orgId, repo);
  if (status === 'running') {
    // Wait for completion by polling state map
    return new Promise((resolve, reject) => {
      const check = () => {
        const state = this.scanStateMap.get(orgId);
        if (!state || state.status === 'running') {
          setTimeout(check, 500);
          return;
        }
        if (state.status === 'completed' && state.result) resolve(state.result);
        else reject(new Error(state?.error ?? 'Scan failed'));
      };
      check();
    });
  }
  // Should not reach here — startScan always returns 'running'
  throw new Error('Unexpected scan state');
}

// Private core — accepts optional progress callback
private async executeScan(
  orgId: string,
  repo: string,
  onProgress?: (scanned: number, total: number, currentPr?: { number: number; title: string }) => void,
): Promise<ScanResult>
```

This ensures the `scanInProgress` guard is always respected — a `scanRepository()` call during an active poll-driven scan returns the existing scan's result instead of starting a duplicate.

**Phase progression inside `executeScan()`:**

- **Phase: connecting** — call `onProgress?.(0, 0)` at start
- **Phase: fetching_prs** — before `integrationsService.fetchData()` call (current line 126). On error, classify (401/404/429/other) and throw with specific HttpException (current lines 132-144)
- **Phase: analyzing** — after PR list fetched, before batch loop. Call `onProgress?.(0, prs.length)`
- **During batch loop** (current lines 153-198): After each batch completes, call `onProgress?.(scannedSoFar, total, currentPr)`. Before processing each PR, call `onProgress?.(scannedSoFar, total, { number: pr.number, title: pr.title })`
- **CRITICAL: Preserve `upsertFindings` call** — the current line 213 `await this.upsertFindings(orgId, repo, allFindings)` MUST be preserved. This persists findings to the database for health score, snooze, dismiss, and dashboard display. Without it, the entire PR health feature breaks post-scan.
- **Backend timeout**: Wrap the batch loop in a `Promise.race` with a `SCAN_TIMEOUT_MS` (90s) timer. If timeout fires, return partial results collected so far with `partial: true, partialReason: "Scan timed out after processing {scanned} of {total} PRs"`. Still call `upsertFindings` with partial findings before returning.
- **Partial failure tracking**: Track per-PR file-fetch failures from `Promise.allSettled` rejected results. If some PRs had file fetch failures, set `partial: true, partialReason: "{failedCount} of {total} PRs could not be fully checked"` on the result

**Top-level error handling changes:**
- Add a try/catch around the batch loop that collects partial results
- If batch processing throws after some PRs were scanned, call `upsertFindings` with findings so far, then return partial results with `partial: true`
- `score` is `null` on complete failure, calculated normally on success or partial success
- Never return `{ score: 100, findings: [], empty: true }` on error — this is the single most critical change

#### 4. New method: `getScanState()`
**File**: `apps/api/src/modules/pr-health/pr-health.service.ts`

```typescript
getScanState(orgId: string): PrScanStatusResponse | null {
  return this.scanStateMap.get(orgId) ?? null;
}
```

#### 5. New controller endpoints
**File**: `apps/api/src/modules/pr-health/pr-health.controller.ts`
**Changes**: Replace sync `scan` endpoint, add status endpoint

Replace current `POST /scan` (lines 23-27). Use `BadRequestException` and Zod:

```typescript
const scanRepoSchema = z.object({ repo: z.string().min(1).regex(/^[\w.-]+\/[\w.-]+$/) });

@Post('scan')
async scan(@Req() req: AuthenticatedRequest, @Body() body: { repo: string }) {
  const parsed = scanRepoSchema.safeParse(body);
  if (!parsed.success) throw new BadRequestException('repo must be a valid owner/repo string');
  return this.prHealthService.startScan(req.user.orgId, parsed.data.repo) ?? {};
}
```

Add new endpoint:
```typescript
@Get('scan-status')
async scanStatus(@Req() req: AuthenticatedRequest) {
  return this.prHealthService.getScanState(req.user.orgId) ?? {};
}
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `startScan()`: returns `{ scanId, status: 'running' }` immediately
- `startScan()`: deduplicates — returns existing scanId if already in progress
- `executeScan()`: updates phase progression (connecting → fetching_prs → analyzing → complete)
- `executeScan()`: calls `onProgress` callback with `(scanned, total, currentPr)` during batch loop
- `executeScan()`: updates `progress.scanned` after each batch via callback
- `executeScan()`: updates `progress.currentPr` during processing via callback
- `executeScan()`: calls `upsertFindings()` to persist findings to DB
- `executeScan()`: on partial failure (some PRs failed), result has `partial: true, partialReason`, still calls `upsertFindings` with partial data
- `executeScan()`: on full failure, state is `{ status: 'failed', error: "..." }`, `score: null` (NOT `100`)
- `executeScan()`: classifies errors (401 → token expired, 404 → not found, 429 → rate limit, other → connection failed)
- `executeScan()`: times out after 90s with partial results
- `executeScan()`: 0-PR repo returns immediately with empty result
- `getScanState()`: returns null when no operation exists
- `getScanState()`: state auto-cleans after 60s TTL only if not running (running-state guard)
- `getScanState()`: new operation cancels old cleanup timer

#### Integration Tests:
- `POST /pr-health/scan` returns immediately with `{ scanId, status: 'running' }`
- `GET /pr-health/scan-status` returns progress during scan
- `GET /pr-health/scan-status` returns completed result with findings
- `GET /pr-health/scan-status` returns error state (not fake success) on failure

### Success Criteria:

#### Automated Verification:
- [x] All unit tests pass
- [x] `POST /scan` response time < 500ms (previously 5-20s)
- [x] No code path returns `{ score: 100 }` on error — grep confirms the pattern is removed
- [x] Type checking passes

#### Manual Verification:
- [ ] Scan returns instantly when tested via curl
- [ ] Polling scan-status shows real PR counts progressing
- [ ] Failing scan shows error state (not "All clear")
- [ ] Partial failure shows partial results with reason

---

## Phase 4: Frontend — API Client Methods

### Overview
Add new API client methods for the async pattern. Keep old methods temporarily for backward compat with any other callers.

### Implementation:

#### 1. New API client methods
**File**: `apps/web/src/lib/api-client.ts`
**Changes**: Add 5 new methods after existing `switchRepo` and `scanRepository`

```typescript
startPrSwitch: (newRepo: string) =>
  request<SwitchStatusResponse>('/api/pr-health/switch-repo', {
    method: 'POST',
    body: JSON.stringify({ newRepo }),
  }),

getPrSwitchStatus: () =>
  request<SwitchStatusResponse>('/api/pr-health/switch-status'),

getPrSwitchCooldown: () =>
  request<{ active: boolean; remainingMs: number }>('/api/pr-health/switch-cooldown'),

startPrScan: (repo: string) =>
  request<PrScanStatusResponse>('/api/pr-health/scan', {
    method: 'POST',
    body: JSON.stringify({ repo }),
  }),

getPrScanStatus: () =>
  request<PrScanStatusResponse>('/api/pr-health/scan-status'),
```

Import `SwitchStatusResponse`, `PrScanStatusResponse` from `@tinyops/shared` at the top of the file.

**Naming**: Methods are prefixed `Pr` to avoid collision with existing `startScan` (org-scan, line 121) and `getScanStatus` (org-scan status) methods already on the api client.

#### 2. Migrate existing callers of old methods
**File**: `apps/web/src/lib/api-client.ts`
**Changes**: The old `switchRepo` (line 147) and `scanRepository` (line 152) methods have 4 callers total:

| Caller | File | Line | Migration |
|--------|------|------|-----------|
| `repo-switch-confirm.tsx` | `apps/web/src/components/pr-health/repo-switch-confirm.tsx` | 51 | Rebuilt in Phase 5 → uses `startPrSwitch` |
| `pack-scan-reveal.tsx` | `apps/web/src/components/onboarding/pack-scan-reveal.tsx` | 53 | Rebuilt in Phase 6 → uses `startPrScan` |
| **`scan-reveal.tsx`** | `apps/web/src/components/pr-health/scan-reveal.tsx` | 34 | **MISSED IN ORIGINAL PLAN** — must also be rebuilt |
| **`page.tsx` (dashboard rescan)** | `apps/web/src/app/(dashboard)/dashboard/pr-health/page.tsx` | 71 | **MISSED IN ORIGINAL PLAN** — must migrate `handleRefresh()` |

Both missed callers are addressed below:

**`scan-reveal.tsx`** — This component has the exact same anti-pattern (synthetic progress, cycling messages, blocking await). Rebuild it in Phase 6 alongside `pack-scan-reveal.tsx` using the same async pattern. (See Phase 6 update below.)

**`page.tsx` dashboard rescan** — The `handleRefresh()` function at line 71 calls `await apiClient.scanRepository(packStatus.repo)` synchronously. Migrate to:
```typescript
const handleRefresh = async () => {
  if (!packStatus?.repo || refreshing) return;
  setRefreshing(true);
  let pollCount = 0;
  const MAX_POLLS = 45; // 45 polls * 2s = 90s max (matches backend SCAN_TIMEOUT_MS)
  try {
    await apiClient.startPrScan(packStatus.repo);
    const pollUntilDone = async () => {
      pollCount++;
      try {
        const status = await apiClient.getPrScanStatus();
        if (status.status === 'running' && pollCount < MAX_POLLS) {
          setTimeout(pollUntilDone, 2000);
          return;
        }
        // Terminal state or max polls reached
        const [score, activeFindings] = await Promise.all([
          apiClient.getPrHealthScore(packStatus.repo) as Promise<HealthScore>,
          apiClient.getPrHealthFindings(packStatus.repo) as Promise<Finding[]>,
        ]);
        setHealthScore(score);
        setFindings(activeFindings);
        if (status.partial) {
          // Show toast: "Scan incomplete — {status.partialReason}"
        }
      } catch {
        // Poll request failed (network error, 401 session expired)
        if (pollCount < 3) {
          // Retry up to 3 transient failures
          setTimeout(pollUntilDone, 2000);
          return;
        }
      }
      setRefreshing(false);
    };
    pollUntilDone();
  } catch {
    setRefreshing(false);
  }
};
```

**Dashboard scan-in-progress banner** — When the PR health dashboard page mounts, check `apiClient.getPrScanStatus()`. If `status === 'running'`, show an inline banner: "Scan in progress... results will appear shortly." This handles the case where a user clicks "Continue in background" during onboarding and lands on the dashboard before the scan finishes. Without this, the dashboard shows "All clear" (empty state) while the scan is still running — a milder version of the original silent-success problem.

After all callers are migrated, remove the old `switchRepo` and `scanRepository` methods entirely.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- Type compilation: all new methods have correct return types

### Success Criteria:

#### Automated Verification:
- [x] `pnpm --filter @tinyops/web build` passes
- [x] No `unknown` return types on PR health API methods

#### Manual Verification:
- [ ] Autocomplete in IDE shows correct response shapes

---

## Phase 5: Frontend — Switch-Repo Component Rebuild

### Overview
Rebuild `repo-switch-confirm.tsx` with real server-driven progress, cancel/skip, stall detection, and honest error reporting. Update parent `repo-switcher.tsx` to show cooldown state.

### Implementation:

#### 1. Rebuild repo-switch-confirm.tsx
**File**: `apps/web/src/components/pr-health/repo-switch-confirm.tsx`
**Changes**: Full component rebuild following org-scan-reveal pattern

**New state model:**
```typescript
type SwitchPhase = 'confirm' | 'running' | 'complete' | 'error';
// Server phases tracked separately via poll response
```

**Key changes:**

a) **Replace single await with fire-and-poll:**
- Call `apiClient.startPrSwitch(newRepo)` (no await on the operation itself)
- Start polling `apiClient.getPrSwitchStatus()` with adaptive intervals
- Poll function: `getPollInterval(elapsedMs)` — 1s for first 5s, 2s for 5-20s, 3s after 20s

b) **Replace fake steps with server-driven phases:**
- Remove static `steps` array (current lines 37-41)
- Derive step display from `SwitchStatusResponse.phase`:
  - `validating`: "Verifying repository access..." (spinner)
  - `deactivating`: "Pausing monitoring on {currentRepo}..." (spinner), previous steps show check
  - `activating`: "Setting up rules for {newRepo}..." (spinner)
  - `scanning`: "Checking {progress.scanned} of {progress.total} open PRs..." (spinner + progress bar)
  - `complete`: All steps show checks, progress at 100%
  - `failed`: Failed step shows X icon with error detail

c) **Progress bar (capped at 90%):**
- Pre-scan phases (`validating`, `deactivating`, `activating`): Use a **slow linear ramp** as a safety net. Start at 0%, advance at ~1% per second up to 50%. When the server reports a phase transition that implies a higher floor (e.g. `scanning` starts at 50%), **snap-animate** to that floor over 300ms if the ramp is below it. This prevents both stuck bars (slow phase) and jarring jumps (fast phase completing in 2-3s while ramp is at 3%).
- `scanning` = 50-90% (real: `50 + (scanned/total) * 40`)
- `complete` = animate to 100% over 300ms
- On scan failure after successful switch: stop at ~85%, show warning icon on scanning step, change bar color to `bg-warning` (not `bg-accent`). Do NOT animate to 100% — that contradicts the error message.
- Use `role="progressbar"` with `aria-valuenow`, `aria-valuemin="0"`, `aria-valuemax="100"`, `aria-valuetext="{percent}% — {phaseLabel}"` (screen readers get phase context, not just a number)

d) **Cancel/skip affordances:**
- During `validating`: show "Cancel" button. On click, abort polling, call `onCancel()` prop. Backend may still be verifying, but no mutations have occurred.
- During `deactivating`/`activating`: change label to "Close" (not "Cancel" — backend mutations are in flight and cannot be truly cancelled). On click, close popover, show transitioning dot. Backend continues; result appears when user next checks.
- During `scanning`: show "Continue in background" button (not "Skip scan" — scan continues on backend, just stops blocking UI). On click, stop polling, close popover, show transitioning dot. Add microcopy: "Results will appear on your dashboard when ready." (same language as pack-scan-reveal for consistency).
- Button uses secondary variant, subtle placement below progress
- **Optimistic UI**: When user clicks "Switch & Scan", immediately transition to running phase (don't wait for POST response). The POST returns in <500ms, but the 100-300ms dead zone feels sluggish without this. **Exception**: If cooldown is known-active from the earlier check, skip the optimistic transition and show the error directly (prevents a brief flash of "running" followed by a 429 error).

e) **Stall detection (15s threshold):**
- Track `lastPhaseChange = { phase, at: Date.now() }`
- If phase hasn't changed in 15s during `validating`/`deactivating`/`activating`: show inline stall notice "Taking longer than expected" with "Cancel" / "Keep waiting"
- If `scanned` count hasn't changed in 15s during `scanning`: show stall notice with "Skip scan" / "Keep waiting"
- Stall notice enters with `opacity: 0, height: 0` → `opacity: 1, height: auto` over 200ms
- **Focus management**: When stall notice appears, make the stall action buttons the first focusable elements in tab order within the dialog, so the NEXT Tab press lands on them naturally. Do NOT force-move focus — this interrupts screen reader users mid-reading. The `aria-live="polite"` announcement is sufficient for notification.
- **Stall timer reset on tab return**: Reset the stall timer when the visibility change handler fires. Sequence: tab visible → reset `lastPhaseChange.at` to `Date.now()` → poll → update state. Stall notice only triggers after 15s of continuous foreground time without progress change, not 15s of wall-clock time that includes tab-hidden periods.

f) **Two-tier timeout:**
- Soft timeout at 15s no progress: stall notice (above)
- Hard timeout: **adaptive based on phase**. During pre-scan phases (`validating`/`deactivating`/`activating`): 45s is appropriate. During `scanning`: extend to 90s (large repos with 40+ PRs legitimately need this time; the backend has a 90s timeout). Show "This is taking longer than expected. The switch is still processing on the server." with "Close" (not "Retry" — operation is still running). If user closes, transitioning dot shows on repo switcher; result appears when backend finishes.

g) **AbortController + cleanup:**
```typescript
const abortRef = useRef<AbortController | null>(null);
useEffect(() => {
  return () => { abortRef.current?.abort(); };
}, []);
```
Do NOT pass AbortSignal to the `POST /switch-repo` request (React Strict Mode double-mount would cancel it). Only use it for poll requests.

h) **Visibility change handler:**
```typescript
useEffect(() => {
  const handler = () => {
    if (document.visibilityState === 'visible' && phase === 'running') {
      apiClient.getPrSwitchStatus().then(updateStateFromResponse).catch(() => {});
    }
  };
  document.addEventListener('visibilitychange', handler);
  return () => document.removeEventListener('visibilitychange', handler);
}, [phase]);
```

i) **Error state redesign:**
- Show which step failed with specific error message
- Differentiate "switch failed" (critical — need retry) from "scan failed" (non-critical — monitoring active)
- If scan failed after successful switch: "Repo switched! Initial scan failed — monitoring is active. The scan will run on the next PR." with "Close" / "Retry scan"
- Error card uses `role="alert"` with `aria-live="assertive"`

j) **Phase-aware accessible announcements:**
- Wrap phase text in `aria-live="polite"` region
- Step completions announced via screen reader
- Use `aria-current="step"` on active phase

#### 2. Update repo-switcher.tsx — cooldown UI
**File**: `apps/web/src/components/pr-health/repo-switcher.tsx`
**Changes**: Show cooldown state proactively

a) **Check cooldown on mount and before showing confirm dialog:**
- Call `apiClient.getPrSwitchCooldown()` when popover opens
- **Loading state**: Render the "Switch & Scan" button as `disabled` (no spinner needed — resolves in <300ms) until cooldown check resolves. This prevents the flash where the button appears enabled, user clicks, and then gets a 429 because the cooldown check hadn't completed yet.
- If `active: true`: keep button disabled, show countdown "You can switch again in {formatted time}"
- If `active: false`: enable button
- Countdown updates every second via `setInterval`
- When countdown hits 0, re-enable button automatically

b) **Check for in-progress switch on mount (resume-on-return):**
- Call `apiClient.getPrSwitchStatus()` when component mounts
- If `status: 'running'`: immediately show switching UI with current phase/progress (the `targetRepo` field on the response provides the repo name for display without local state)
- If response is empty (`{}`): no active switch. Check cooldown to see if one recently completed. If cooldown is active, the switch finished — refresh dashboard data.
- This handles page refresh during active switch AND return-after-60s-TTL (where state was cleaned up but cooldown persists as a signal)

c) **Release popover trap:**
- During switching phase, re-enable Escape key to allow cancellation (currently suppressed at lines 52-64)
- Map Escape during switching to the cancel/skip action, not popover close

d) **Transitioning dot state:**
- When switch starts: `dotState = 'transitioning'` (gray pulsing dot)
- When switch completes: `dotState = 'normal'` after 1500ms

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- Component renders confirmation phase correctly
- Clicking "Switch & Scan" calls `apiClient.startPrSwitch()` and transitions to running phase immediately (optimistic UI)
- Phase display updates as poll returns different phases
- Progress bar reflects `scanned/total` during scanning phase
- Cancel button aborts polling and calls onCancel
- Skip scan button stops polling and reports completion
- Stall notice appears after 15s of no phase change
- Hard timeout fires at 45s
- Error state shows specific failed step
- Scan failure after successful switch shows "monitoring active" message
- Cooldown state disables switch button with countdown
- Resume-on-return picks up in-progress switch

### Success Criteria:

#### Automated Verification:
- [x] All unit tests pass
- [x] Type checking passes
- [x] No `setInterval` with synthetic progress (grep confirms removal)
- [x] All interactive elements have accessible labels

#### Manual Verification:
- [ ] Switch-repo shows real phase progression (not all-at-once)
- [ ] Progress bar advances as PRs are scanned
- [ ] Cancel works during early phases
- [ ] Skip scan works during scanning phase
- [ ] Stall notice appears after 15s idle
- [ ] Hard timeout fires at 45s with recovery options
- [ ] Scan failure shows honest error (not "All clear")
- [ ] Cooldown shows countdown timer
- [ ] Page refresh during switch resumes progress
- [ ] Tab switch and return updates progress immediately
- [ ] Escape key triggers cancel during switching (not trapped)

---

## Phase 6: Frontend — Pack Scan Component Rebuild

### Overview
Rebuild `pack-scan-reveal.tsx` with real progress from server, honest error reporting, cancel/skip, and stall detection. Remove all synthetic progress and cycling messages.

### Implementation:

#### 1. Rebuild pack-scan-reveal.tsx
**File**: `apps/web/src/components/onboarding/pack-scan-reveal.tsx`
**Changes**: Full rebuild for PR health pack scan (other pack types like cost-guard and deploy-safety unchanged for now)

#### 1b. Rebuild scan-reveal.tsx (MISSED IN ORIGINAL PLAN)
**File**: `apps/web/src/components/pr-health/scan-reveal.tsx`
**Changes**: This component has the exact same anti-pattern as `pack-scan-reveal.tsx` — synthetic progress (`+2%/100ms`), cycling status messages (`1200ms`), blocking `await apiClient.scanRepository()`. It is used for re-scans from the PR health dashboard (distinct from the onboarding flow). Rebuild with the same async pattern: `apiClient.startPrScan()` + poll `apiClient.getPrScanStatus()`. Same stall detection, cancel, timeout, and error surfacing as `pack-scan-reveal.tsx`.

**Key changes:**

a) **Replace single await with fire-and-poll (for pr-health pack):**
- Call `apiClient.startPrScan(config.repo)` — returns immediately
- Start polling `apiClient.getPrScanStatus()` with adaptive intervals (1s/2s/3s)

b) **Remove ALL synthetic progress:**
```diff
- const progressTimer = setInterval(() => setProgress((p) => Math.min(p + 2, 90)), 100);
- const statusTimer = setInterval(() => setStatusIdx((i) => Math.min(i + 1, messages.length - 1)), 1200);
```
Replace with server-driven state.

c) **Remove cycling status messages:**
```diff
- const statusMessagesByPack = { 'pr-health': ['Connecting...', 'Fetching...', 'Analyzing...'] };
```
Replace with phase-aware copy derived from poll response:
- `connecting`: "Connecting to GitHub..."
- `fetching_prs`: "Fetching open pull requests..."
- `analyzing` with progress: "Checking PR #{currentPr.number} '{currentPr.title}'..." or "Scanned {scanned} of {total} pull requests"
- `complete`: "Scan complete"

**Scan purpose microcopy**: Before progress begins, show a single explanatory line: "Checking for stale PRs, oversized changes, and missing test coverage." This sets expectations for first-timers who have no mental model of what the scan checks for.

d) **Real progress bar:**
- Pre-analysis phases (`connecting`, `fetching_prs`): slow linear ramp from 0% at ~1.5%/sec up to 20% (same approach as switch-repo — avoids stuck bar)
- `analyzing` = 20-90% (real: `20 + (scanned/total) * 70`)
- `complete` = animate to 100% over 300ms
- Cap at 90% until result received
- **0-PR edge case**: If repo has 0 open PRs, backend returns immediately with empty result. Progress jumps from ramp straight to 100%. This is fine — the operation genuinely completes fast. Show "No open PRs found" result state.
- `role="progressbar"` with `aria-valuenow`, `aria-valuemin="0"`, `aria-valuemax="100"`, `aria-valuetext="{percent}% — {statusMessage}"`

e) **Cancel/continue button:**
- Show "Continue in background" below progress bar (not "Skip scan" — scan continues on backend, this label is honest about what happens)
- On click: abort polling, call `onComplete()` to advance onboarding
- Scan continues on backend — results will be there when they visit the dashboard
- Add microcopy below button: "Results will appear on your dashboard"

f) **Stall detection (15s threshold):**
- Track `lastProgressChange = { scanned, at: Date.now() }`
- If `scanned` count unchanged for 15s: show inline "Taking longer than expected" with "Skip scan" / "Keep waiting"

g) **Two-tier timeout:**
- Soft at 15s no progress change: stall notice with "Continue in background" / "Keep waiting"
- Hard timeout: **adaptive** — 45s for pre-analysis phases, 90s once analyzing begins (large repos need this). Show "Scan is taking longer than expected. Results will appear on your dashboard when ready." with "Continue" button. Do NOT abort the backend — it continues with its own 90s timeout.

h) **Surface scan failures (CRITICAL):**
- If `status === 'failed'`: show error card with specific message and "Retry" / "Skip" buttons
- If `partial === true`: show partial results with warning banner "Scan incomplete — {partialReason}. Showing {scanned} of {total} PRs checked."
- NEVER show green "All clear" shield when scan failed — if `status === 'failed'` and no partial results, show "Scan could not complete. [Retry] [Continue without scan]"

i) **AbortController + cleanup:**
Same pattern as switch-repo. Don't pass signal to POST request (Strict Mode). Use for poll requests only.

j) **Visibility change handler:**
Re-poll on tab return when scan is running.

k) **Findings reveal (keep existing pattern):**
The staggered 400ms reveal of findings is good — keep it. Just drive it from real scan results instead of the synthetic data.

l) **Other pack types (cost-guard, deploy-safety):**
These packs don't have async endpoints yet. Keep their existing behavior unchanged for now. The component should check `config.packId === 'pr-health'` to decide whether to use the async path or the legacy sync path. **Scoping note**: This bifurcation is intentional and temporary. Cost-guard and deploy-safety packs use different backend services with different scan patterns. Converting them is separate work tracked outside this PR.

m) **Shared polling hook — `usePrScanPolling`:**
Since `pack-scan-reveal.tsx`, `scan-reveal.tsx`, and `page.tsx` (handleRefresh) all implement the same polling/stall/timeout logic, extract a shared custom hook:
```typescript
function usePrScanPolling(options: {
  onProgress?: (progress: PrScanProgress) => void;
  onComplete?: (result: ScanResult) => void;
  onError?: (error: string) => void;
  hardTimeoutMs?: number;
}): { start: (repo: string) => void; cancel: () => void; phase: PrScanPhase; progress: PrScanProgress | null; stalled: boolean; }
```
This prevents duplication drift between the three consumers. The hook encapsulates: fire-and-forget POST, adaptive polling, stall detection (15s), hard timeout (adaptive), visibility handler, AbortController cleanup, and poll error retry (3 transient failures before giving up).

n) **`onComplete` stability via ref:**
Both scan components receive `onComplete` as a prop. To prevent re-triggering the scan effect when the parent re-renders with a new function reference, use a ref to hold `onComplete`:
```typescript
const onCompleteRef = useRef(onComplete);
onCompleteRef.current = onComplete;
// In effect: onCompleteRef.current(result) instead of onComplete(result)
```
This is explicitly required (not optional) — without it, React Strict Mode + unstable `onComplete` reference causes double-scan on mount.

### Tests (write alongside implementation — TDD):

#### Unit Tests (pack-scan-reveal.tsx):
- Component calls `apiClient.startPrScan()` for pr-health pack
- Progress bar shows 0 initially, advances with poll data
- Status message reflects current phase and PR being checked
- "Continue in background" button aborts polling and advances onboarding
- Stall notice appears after 15s of no progress
- Hard timeout fires appropriately (45s pre-analysis, 90s during analysis)
- Scan failure shows error card (not "All clear")
- Partial failure shows warning banner with partial results
- 0-PR repo shows "No open PRs found" immediately
- Findings stagger in with 400ms delay (existing behavior preserved)
- Component falls back to sync behavior for non-pr-health packs

#### Unit Tests (scan-reveal.tsx):
- Same test coverage as pack-scan-reveal: fire-and-poll, real progress, cancel, stall, error surfacing
- `onComplete` callback receives scan result

#### Unit Tests (page.tsx handleRefresh):
- `handleRefresh` calls `startPrScan` then polls until complete
- Dashboard re-fetches score and findings after scan completes
- Refresh button shows loading state during scan

### Success Criteria:

#### Automated Verification:
- [x] All unit tests pass
- [x] No `setInterval` for synthetic progress (grep confirms)
- [x] No cycling status messages with fixed timer (grep confirms)
- [x] No `score: 100` fabricated on error (grep entire codebase)
- [x] No remaining calls to old `apiClient.scanRepository()` (grep confirms all migrated)
- [x] Type checking passes
- [x] Accessible attributes present on progress bar and error states

#### Manual Verification:
- [ ] Scan shows real PR count progress ("Scanning PR 3 of 12")
- [ ] Status message shows actual PR title being checked
- [ ] "Continue in background" advances onboarding without waiting
- [ ] Stall notice appears after 15s idle
- [ ] Failed scan shows honest error with retry option
- [ ] Partial scan shows results with warning banner
- [ ] 0-PR repo completes instantly with appropriate message
- [ ] Other pack types (cost-guard, deploy-safety) still work unchanged
- [ ] Tab switch and return refreshes progress
- [ ] Findings reveal animation works as before
- [ ] Dashboard "Rescan" button works with new async pattern

---

## Phase 7: Accessibility & Polish

### Overview
Ensure all async UI patterns meet accessibility standards and brand identity. Final cross-component consistency check.

### Implementation:

#### 1. Accessibility audit on switch-repo
**File**: `apps/web/src/components/pr-health/repo-switch-confirm.tsx`
**Changes**:
- Progress bar: `role="progressbar"` with `aria-valuenow`, `aria-valuemin="0"`, `aria-valuemax="100"`, `aria-label="Switch progress"`
- Phase announcements: wrap current step text in `aria-live="polite"` region
- Error state: `role="alert"` with `aria-live="assertive"`
- Stall notice: `aria-live="polite"` (not assertive — informational, not critical)
- Cancel/skip buttons: minimum 44x44pt touch target, always keyboard-focusable
- Active phase: `aria-current="step"` on the current step item
- Color alone does not convey status: spinner icon for active, check icon for done, X icon for failed (distinct shapes)

#### 2. Accessibility audit on pack-scan-reveal
**File**: `apps/web/src/components/onboarding/pack-scan-reveal.tsx`
**Changes**: Same patterns as switch-repo (progressbar, aria-live, role="alert")

#### 3. Reduced motion support
**Both components**:
- Wrap all animations in `prefers-reduced-motion` check
- Reduced motion: instant state transitions, no opacity/transform animations
- Progress bar width changes still animate (functional, not decorative)
- Findings stagger delay reduced to 0ms in reduced motion

#### 4. Animation specs (brand-aligned)
**Both components**:
- Progress bar width: `transition: width 0.5s linear`
- Step check icon: `scale: [0, 1]` spring with `stiffness: 300, damping: 22` (slightly softer than brand max of 400/25 — checks should feel clean, not snappy)
- Stall notice entry: `opacity: 0, height: 0` → `opacity: 1, height: auto` over 200ms
- Findings reveal: stagger 400ms, entry `opacity: 0, x: -8` → `opacity: 1, x: 0` over 300ms (existing — preserve)

#### 4b. Long content handling
**Both components**:
- PR titles in status messages: truncate with `truncate` class and `max-w-[200px]` to prevent overflow in the w-80 popover (switch-repo) or narrow onboarding panel (pack-scan)
- Mobile: same truncation at smaller breakpoint, with `title` attribute for full text on hover

#### 5. Error card consistency
**Both components**: Use consistent error card pattern:
```tsx
<div className="rounded-lg border border-danger/20 bg-danger/5 px-4 py-3">
  <div className="flex items-start gap-3">
    <AlertCircle className="h-4 w-4 text-danger shrink-0 mt-0.5" />
    <div className="flex-1 space-y-1.5">
      <p className="text-sm font-medium text-content-primary">{title}</p>
      <p className="text-xs text-content-tertiary">{detail}</p>
      <div className="flex gap-2 pt-1.5">
        <Button size="sm" variant="secondary">{secondary}</Button>
        <Button size="sm">{primary}</Button>
      </div>
    </div>
  </div>
</div>
```

Warning variant (partial results) uses `border-warning/30 bg-warning/5 text-warning`.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- Progress bar has correct ARIA attributes at each phase
- Error states have `role="alert"`
- Cancel/skip buttons are keyboard-accessible

### Success Criteria:

#### Automated Verification:
- [x] All unit tests pass
- [x] No accessibility warnings from linter (if configured)
- [x] `prefers-reduced-motion` media query present in both components (via useReducedMotion)

#### Manual Verification:
- [ ] Screen reader announces phase changes
- [ ] Screen reader announces errors immediately
- [ ] Keyboard-only navigation works through entire switch-repo flow
- [ ] Keyboard-only navigation works through entire scan flow
- [ ] Reduced motion: no decorative animations, progress still visible
- [ ] Error cards are visually consistent between both components
- [ ] Animation feel matches Linear/Vercel restraint (no bounce, no shimmer)

---

## Performance Considerations

- **Polling overhead**: Adaptive intervals (1s/2s/3s) keep API load low. `GET` status endpoints are O(1) map lookups — no DB queries.
- **Memory**: State maps are bounded by org count, entries auto-clean after 60s with running-state guard. Cleanup timers tracked in separate maps and cleared on new operations to prevent stale timer → new state deletion race. `switchCooldowns` evicts at 100+ entries. Acceptable for single-instance deployment.
- **Network**: Poll responses are small (~200 bytes). No unnecessary data transfer.
- **Backend timeout**: `executeScan()` has a 90s `SCAN_TIMEOUT_MS` to prevent unbounded execution on very large repos. Partial results are returned and persisted on timeout.
- **Client timeout**: Adaptive — 45s for pre-scan phases, 90s during scanning. Client closing the popover does NOT abort the backend operation.
- **React Strict Mode**: AbortSignal not passed to fire-and-forget POSTs (prevents double-mount cancellation). Poll requests use AbortController for cleanup.
- **NestJS null responses**: All controller methods return `?? {}` to prevent empty body errors on client `res.json()`.
- **`onComplete` stability**: Scan components must use a ref to hold `onComplete` (see Phase 6 section n). This is mandatory — without it, React Strict Mode double-mount + unstable function reference causes double-scan.
- **Poll error resilience**: All polling loops (switch-status, scan-status, handleRefresh) must tolerate transient poll failures. Policy: retry up to 3 consecutive failures silently, then surface error to user. Never exit the poll loop on a single network error — only on terminal states (`completed`, `failed`) or explicit cancellation. This is codified in the shared `usePrScanPolling` hook (Phase 6 section m).
- **Cleanup timer tracking**: The `switchCleanupTimers` and `scanCleanupTimers` maps are an improvement over the org-scan reference (which uses fire-and-forget `setTimeout` without tracking). This prevents the race where a new operation starts during the 60s cleanup window and the old timer deletes the new state.

## Scaling Notes (Future)

- When TinyOps scales to multiple API instances, in-memory state maps (`switchStateMap`, `scanStateMap`, `switchCooldowns`) must migrate to Redis. Design the state shape to be JSON-serializable for this migration.
- If scan durations exceed 60s for very large repos (100+ PRs), consider SSE/WebSocket for lower-latency updates. Polling is fine up to ~60s.

## Error Classification Reference

Both frontend components should classify errors consistently:

| Error Source | Detection | User Message | Action Button |
|---|---|---|---|
| Token expired | 401, "Bad credentials" | "GitHub connection expired" | "Reconnect GitHub" → reconnect flow |
| Rate limit | 429, "rate limit" | "GitHub rate limit reached. Try again in {time}." | "Retry in {countdown}" |
| Repo not found | 404 | "Repository not found or not accessible" | "Check repo name" + Back |
| Network failure | `Failed to fetch`, `!navigator.onLine` | "Connection lost" | "Retry" |
| Session expired | 401 on poll request (not GitHub 401) | "Session expired" | "Sign in" → login redirect |
| Client timeout | Adaptive: 45s pre-scan, 90s during scan | "Taking longer than expected" | "Close" (operation continues) |
| Partial completion | `partial: true` in result | "Scan incomplete — {reason}. {scanned} of {total} PRs checked." | "Continue" + "Rescan all" (label clarifies it re-checks all PRs, not just failed ones) |

## References

- Original tickets: Issues #145, #146
- Related issue: #140 (org scan — same anti-pattern, already fixed)
- Reference implementation: `apps/api/src/modules/integrations/org-scan.service.ts`, `apps/web/src/components/onboarding/org-scan-reveal.tsx`
- Review documents: `.context/reviews/business-review-145-146.md`, `.context/reviews/ux-review-145-146.md`, `.context/reviews/consumer-review-145-146.md`
- Brand identity: `.context/brand-identity.md`
- Previous plan (pattern reference): `docs/projects/org-scan-async-progress/implementation-plan.md`
