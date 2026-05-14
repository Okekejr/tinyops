## AI Context Summary

- **Purpose**: Migrate in-memory state Maps to Redis with TTL, add graceful shutdown hooks, and build frontend resilience for scan/switch state recovery
- **Use When**: Implementing issue #209 — in-memory state maps without TTL
- **Key Components**: pr-health.service.ts, org-scan.service.ts, simple-throttle.guard.ts, use-pr-scan-polling.ts, org-scan-reveal.tsx, repo-switch-confirm.tsx, redis.module.ts, shared types
- **Critical Dependencies**: Redis (IORedis, already provisioned), NestJS lifecycle hooks (OnModuleDestroy), suppression.service.ts (reference pattern)
- **Common Patterns**: Redis SET with EX/NX + in-memory fallback (suppression.service.ts), fire-and-poll async operations, adaptive polling with stall detection
- **Related Files**: packages/shared/src/types/pr-health.ts, packages/shared/src/types/org-scan.ts, packages/db/src/schema/findings.ts

# Redis State Migration & Frontend Resilience — Implementation Plan

## Skills To Be Used

- **manage-tests**: Use when implementing test files in Phases 1, 2, 3, and 4

## Overview

Multiple API services store per-org ephemeral state in in-memory Maps that grow unbounded, lose state on server restart, and block multi-instance scaling. This plan migrates all ephemeral state to Redis with TTL keys, adds NestJS lifecycle hooks for graceful shutdown, and builds frontend resilience so users never see frozen progress bars or stale toggle states.

Informed by three parallel reviews (business, consumer, UX) that identified the real gap: the backend fix alone doesn't improve user experience during failure scenarios — the frontend recovery layer is equally important.

## Current State Analysis

### Backend State Maps (9 Maps, 2 Sets, no cleanup hooks)

| Service | Map | Type | Size Limit | Cleanup | File:Line |
|---------|-----|------|-----------|---------|-----------|
| PrHealthService | `switchCooldowns` | Map<orgId, {at, previousRepo}> | 100 entries (eviction) | Manual on access | pr-health.service.ts:25 |
| PrHealthService | `switchStateMap` | Map<orgId, SwitchState> | Unbounded | 60s setTimeout | pr-health.service.ts:30-39 |
| PrHealthService | `switchInProgress` | Set<orgId> | N/A | Manual in finally | pr-health.service.ts:40 |
| PrHealthService | `switchCleanupTimers` | Map<orgId, Timeout> | Unbounded | Paired with state | pr-health.service.ts:41 |
| PrHealthService | `scanStateMap` | Map<orgId, ScanState> | Unbounded | 60s setTimeout | pr-health.service.ts:44-54 |
| PrHealthService | `scanInProgress` | Set<orgId> | N/A | Manual in finally | pr-health.service.ts:55 |
| PrHealthService | `scanCleanupTimers` | Map<orgId, Timeout> | Unbounded | Paired with state | pr-health.service.ts:56 |
| OrgScanService | `cache` | Map<orgId, CacheEntry> | Unbounded | Manual invalidate | org-scan.service.ts:14 |
| OrgScanService | `inProgress` | Set<orgId> | N/A | Manual in finally | org-scan.service.ts:15 |
| OrgScanService | `scanStateMap` | Map<orgId, ScanState> | Unbounded | 60s setTimeout | org-scan.service.ts:19-27 |
| SimpleThrottle | `hits` (module-scope) | Map<key, {count, resetAt}> | Unbounded | 5min setInterval | simple-throttle.guard.ts:4 |

### Frontend Polling (3 implementations, no sessionStorage, no state recovery)

| Component | Adaptive Intervals | Stall Detection | Null Handling | Recovery UI |
|-----------|-------------------|-----------------|---------------|-------------|
| `usePrScanPolling` | 1s/2s/3s | 15s no-progress | Re-poll in 2s | 3-strike error msg |
| `OrgScanReveal` | 1s/3s/5s | 15s no-progress | N/A in component | Error classification |
| `RepoSwitchConfirm` | 1s/2s/3s | 15s no-phase-change | N/A | Continue in background |

### What's Missing

1. **No `OnModuleDestroy`** implementations anywhere in the API — timers leak on shutdown
2. **No Redis for state** — only used for suppression, BullMQ, and webhooks
3. **No `not_found`/`expired` API status** — missing state returns `{}` (empty object)
4. **No frontend state recovery** — if backend state disappears, progress freezes silently
5. **No Redis failure fallback** for state operations
6. **No skeleton states** for Redis-backed reads (will add latency vs in-memory)

### Reference Pattern: suppression.service.ts

The exact pattern to follow exists at `apps/api/src/modules/notifications/suppression.service.ts`:
- `@Inject('REDIS') private readonly redis: IORedis | null`
- Null check → in-memory fallback with bounded cache (10k entries)
- Redis SET with EX (TTL) and NX (atomic)
- Throttled degradation logging (once per 60s)
- `system.degraded` event emission

## What We're NOT Doing

- **Redis pub/sub** — unnecessary for current scale; simple HSET with TTL achieves cross-instance visibility
- **Database table for scan state** — scan state is ephemeral (max 90s lifetime); findings already persist to the `findings` table
- **Monitoring/alerting system** — add log lines at threshold, not a full observability stack
- **Distributed mutex for `inProgress` Sets** — `switchInProgress`/`scanInProgress` remain process-local Sets. In a multi-instance deployment, two instances could theoretically start duplicate scans for the same org simultaneously. This is acceptable because: (a) we currently run a single instance, (b) the scan is idempotent (duplicate writes to the same findings rows), and (c) the worst case is wasted GitHub API quota, not data corruption. When scaling to 2+ instances, add Redis SETNX with TTL as a distributed lock — tracked as a follow-up
- **Scan resumption** — when a scan is interrupted and the user restarts, it runs from scratch. Partial resumption would require persisting per-repo scan cursors, which adds complexity disproportionate to the 30-90s scan duration. The recovery card communicates this clearly: "Restarting will scan all repositories again."

## Implementation Approach

Four phases, independently testable. **Phase 3 (API contract + frontend) MUST deploy as one unit** — Phase 3's API changes will break the frontend's empty-object detection (`!('scanId' in status)`) if deployed without Phase 4's updated status handling:

1. **Shutdown Hooks & Hardening** — fix leaks, add OnModuleDestroy, cap Map sizes (30 min)
2. **Redis State Layer** — extract a reusable `RedisStateStore` service, migrate all 3 services, throttle progress writes (2-3 hrs)
3. **API Contract Enhancement + Frontend State Recovery** — these ship as a single deployment unit (3-4 hrs)
4. **Connection Resilience** — extend existing connection banner, Redis failure fallback behavior (1-2 hrs)

---

## Phase 1: Shutdown Hooks & Hardening

### Overview
Fix the immediate resource leaks: the `setInterval` in `simple-throttle.guard.ts` that runs forever, the missing `OnModuleDestroy` hooks in PrHealthService and OrgScanService, and unbounded Map growth in OrgScanService. This phase requires zero Redis changes and can ship independently.

### Implementation

#### 1.1 Fix simple-throttle.guard.ts
**File**: `apps/api/src/common/guards/simple-throttle.guard.ts`
**Changes**: Convert from module-scope Map + setInterval to proper NestJS Injectable with OnModuleDestroy

Move the `hits` Map and cleanup interval inside the class. Store the interval handle so it can be cleared on shutdown. Add a 500-entry size cap with oldest-first eviction.

```typescript
@Injectable()
export class SlugCheckThrottleGuard implements CanActivate, OnModuleDestroy {
  private readonly hits = new Map<string, { count: number; resetAt: number }>();
  private readonly cleanupInterval: ReturnType<typeof setInterval>;

  constructor() {
    this.cleanupInterval = setInterval(() => {
      const now = Date.now();
      for (const [key, entry] of this.hits) {
        if (now > entry.resetAt) this.hits.delete(key);
      }
    }, 5 * 60_000);
  }

  onModuleDestroy(): void {
    clearInterval(this.cleanupInterval);
    this.hits.clear();
  }

  canActivate(context: ExecutionContext): boolean {
    if (this.hits.size >= 500) {
      // Evict oldest entry
      const oldest = this.hits.keys().next().value;
      if (oldest) this.hits.delete(oldest);
    }
    // ... rest of existing logic unchanged, using this.hits
  }
}
```

Remove the module-scope `const hits` Map and `setInterval` block (lines 4-14).

#### 1.2 Add OnModuleDestroy to PrHealthService
**File**: `apps/api/src/modules/pr-health/pr-health.service.ts`
**Changes**: Implement `OnModuleDestroy` interface, clear all timers and Maps on shutdown

```typescript
export class PrHealthService implements OnModuleDestroy {
  // ... existing constructor and Maps ...

  onModuleDestroy(): void {
    for (const timer of this.switchCleanupTimers.values()) clearTimeout(timer);
    for (const timer of this.scanCleanupTimers.values()) clearTimeout(timer);
    this.switchCleanupTimers.clear();
    this.scanCleanupTimers.clear();
    this.switchStateMap.clear();
    this.scanStateMap.clear();
    this.switchInProgress.clear();
    this.scanInProgress.clear();
    this.switchCooldowns.clear();
  }
}
```

#### 1.3 Add OnModuleDestroy to OrgScanService
**File**: `apps/api/src/modules/integrations/org-scan.service.ts`
**Changes**: Implement `OnModuleDestroy`, clear Maps. Add a `cleanupTimers` Map to store the bare `setTimeout` handle at line 121 (currently untracked). Add 500-entry size cap on `cache` and `scanStateMap`.

```typescript
export class OrgScanService implements OnModuleDestroy {
  private static readonly MAX_CACHE_SIZE = 500;
  private readonly cleanupTimers = new Map<string, ReturnType<typeof setTimeout>>();

  onModuleDestroy(): void {
    for (const timer of this.cleanupTimers.values()) clearTimeout(timer);
    this.cleanupTimers.clear();
    this.cache.clear();
    this.inProgress.clear();
    this.scanStateMap.clear();
  }

  // In the .finally() block (line 121), store the timer handle:
  // Before: setTimeout(() => { ... }, 60_000);
  // After:
  const timer = setTimeout(() => {
    // ... existing cleanup logic ...
    this.cleanupTimers.delete(orgId);
  }, 60_000);
  this.cleanupTimers.set(orgId, timer);

  // In startScan(), before setting cache:
  if (this.cache.size >= OrgScanService.MAX_CACHE_SIZE) {
    const oldest = this.cache.keys().next().value;
    if (oldest) this.cache.delete(oldest);
  }
}
```

**Graceful shutdown note**: If `onModuleDestroy()` fires while a scan's `executeScan()` is running, the in-flight scan's `.then()`/`.catch()` callbacks will write to cleared Maps (no-ops, no crash). The scan result is silently lost. This is acceptable — the frontend recovery card (Phase 3) handles this scenario, and the next scan will produce fresh results. We do NOT block shutdown waiting for in-flight scans to complete.

#### 1.4 Enable NestJS Shutdown Hooks
**File**: `apps/api/src/main.ts`
**Changes**: Call `app.enableShutdownHooks()` before `app.listen()`

```typescript
app.enableShutdownHooks();
await app.listen(port);
```

This ensures NestJS calls `onModuleDestroy` on SIGTERM/SIGINT.

#### 1.5 Add OnModuleDestroy to RedisModule
**File**: `apps/api/src/redis.module.ts`
**Changes**: Close the Redis connection on shutdown to prevent connection leaks

```typescript
@Global()
@Module({
  providers: [
    {
      provide: 'REDIS',
      useFactory: () => {
        if (!process.env.REDIS_URL) return null;
        return new IORedis(process.env.REDIS_URL, { maxRetriesPerRequest: null });
      },
    },
    {
      provide: 'REDIS_CLEANUP',
      useFactory: (redis: IORedis | null) => ({
        onModuleDestroy: () => redis?.disconnect(),
      }),
      inject: ['REDIS'],
    },
  ],
  exports: ['REDIS'],
})
export class RedisModule implements OnModuleDestroy {
  constructor(@Inject('REDIS') private readonly redis: IORedis | null) {}

  onModuleDestroy(): void {
    this.redis?.disconnect();
  }
}
```

### Tests (TDD)

Note: existing codebase uses `.test.ts` suffix (not `.spec.ts`). All new test files follow this convention.

#### Unit Tests:
- `simple-throttle.guard.test.ts`: Verify interval is cleared on `onModuleDestroy()`, verify 500-entry eviction, verify rate limiting still works
- `pr-health.service.test.ts` (update existing): Add test that `onModuleDestroy()` clears all Maps and timers (mock setTimeout/clearTimeout)
- `org-scan.service.test.ts` (update existing): Add test that `onModuleDestroy()` clears all Maps including `cleanupTimers`, verify 500-entry cache cap
- `org-scan.service.test.ts`: Test that `onModuleDestroy()` during active scan doesn't crash (in-flight callbacks write to cleared Maps safely)

#### Integration Tests:
- Verify NestJS app bootstrap calls `enableShutdownHooks()` — test that creating and destroying the app module doesn't leave dangling timers
- Note: `enableShutdownHooks()` listens for SIGTERM/SIGINT which is compatible with Nodemon (sends SIGTERM on restart) — no special handling needed for dev

### Success Criteria

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/api test` passes with new unit tests
- [x] `pnpm --filter @tinyops/api build` compiles without errors (pre-existing policy-webhook errors unrelated)
- [x] No `setInterval` exists at module scope in any API source file

#### Manual Verification:
- [ ] Start API, trigger a scan, then stop the server — process exits cleanly (no hanging)
- [ ] Vitest runner exits cleanly after running throttle guard tests (no open handles warning)

---

## Phase 2: Redis State Layer

### Overview
Extract a reusable `RedisStateStore` helper, then migrate all three services to use Redis with TTL for ephemeral state. Follow the `suppression.service.ts` pattern: Redis primary, in-memory fallback, bounded cache, throttled degradation logging.

### Implementation

#### 2.1 Create RedisStateStore Utility
**File**: `apps/api/src/common/redis-state-store.ts` (new)
**Purpose**: Reusable wrapper for Redis SETEX/GET with TTL and in-memory fallback

Design fixes from review findings:
- **Always write to both Redis AND fallback** on `set()` — prevents data loss when Redis GET fails transiently after a successful SET (senior review finding #6)
- **Log on delete failures** instead of empty catch (senior review nit #2)
- **Clear fallback entry on successful Redis GET** — prevents stale fallback data surviving past Redis TTL expiry (validation finding #5)

```typescript
import type IORedis from 'ioredis';
import { logger } from './logger';

export class RedisStateStore<T> {
  private readonly fallback = new Map<string, { data: T; expiresAt: number }>();
  private fallbackLoggedAt = 0;
  private static readonly MAX_FALLBACK_SIZE = 500;

  constructor(
    private readonly redis: IORedis | null,
    private readonly prefix: string,
    private readonly defaultTtlSeconds: number,
  ) {}

  async set(key: string, value: T, ttlSeconds?: number): Promise<void> {
    const ttl = ttlSeconds ?? this.defaultTtlSeconds;

    // Always write to fallback as a safety net for transient Redis GET failures
    this.setFallback(key, value, ttl);

    if (!this.redis) return;

    try {
      const serialized = JSON.stringify(value);
      await this.redis.setex(`${this.prefix}:${key}`, ttl, serialized);
    } catch (error) {
      this.logFallbackOnce(`Redis SET failed for ${this.prefix} — using in-memory fallback`);
    }
  }

  async get(key: string): Promise<T | null> {
    if (!this.redis) {
      return this.getFallback(key);
    }

    try {
      const raw = await this.redis.get(`${this.prefix}:${key}`);
      if (!raw) {
        // Redis key expired or doesn't exist — clear fallback too to stay consistent
        this.fallback.delete(key);
        return null;
      }
      return JSON.parse(raw) as T;
    } catch (error) {
      this.logFallbackOnce(`Redis GET failed for ${this.prefix} — using in-memory fallback`);
      return this.getFallback(key);
    }
  }

  async delete(key: string): Promise<void> {
    this.fallback.delete(key);
    if (this.redis) {
      try {
        await this.redis.del(`${this.prefix}:${key}`);
      } catch (error) {
        this.logFallbackOnce(`Redis DEL failed for ${this.prefix}:${key}`);
      }
    }
  }

  clear(): void {
    this.fallback.clear();
  }

  private setFallback(key: string, value: T, ttlSeconds: number): void {
    if (this.fallback.size >= RedisStateStore.MAX_FALLBACK_SIZE) {
      const oldest = this.fallback.keys().next().value;
      if (oldest) this.fallback.delete(oldest);
    }
    this.fallback.set(key, { data: value, expiresAt: Date.now() + ttlSeconds * 1000 });
  }

  private getFallback(key: string): T | null {
    const entry = this.fallback.get(key);
    if (!entry) return null;
    if (entry.expiresAt <= Date.now()) {
      this.fallback.delete(key);
      return null;
    }
    return entry.data;
  }

  private logFallbackOnce(message: string): void {
    const now = Date.now();
    if (now - this.fallbackLoggedAt > 60_000) {
      logger.warn(message);
      this.fallbackLoggedAt = now;
    }
  }
}
```

#### 2.2 Migrate PrHealthService State Maps
**File**: `apps/api/src/modules/pr-health/pr-health.service.ts`
**Changes**: Replace `switchStateMap`, `scanStateMap`, `switchCooldowns` with `RedisStateStore` instances. Remove `switchCleanupTimers` and `scanCleanupTimers` entirely (Redis TTL handles cleanup).

Key changes:
- Inject `@Inject('REDIS') private readonly redis: IORedis | null` in constructor
- Create three stores in constructor:
  ```typescript
  private switchState: RedisStateStore<SwitchState>;   // TTL: 120s
  private scanState: RedisStateStore<ScanState>;        // TTL: 120s
  private cooldowns: RedisStateStore<CooldownEntry>;    // TTL: 300s (5 min)
  ```
- Replace all `this.switchStateMap.get(orgId)` with `await this.switchState.get(orgId)`
- Replace all `this.switchStateMap.set(orgId, ...)` with `await this.switchState.set(orgId, ...)`
- Remove all `setTimeout` cleanup logic (lines 145-155, 306-316) — Redis TTL handles this
- Remove `switchCleanupTimers` and `scanCleanupTimers` Maps entirely
- Keep `switchInProgress` and `scanInProgress` as local Sets (short-lived, process-scoped mutex — see "What We're NOT Doing" for multi-instance note)
- Update `getSwitchState()`, `getScanState()`, and `getCooldownState()` to be async (they now hit Redis)
- Update `onModuleDestroy()` to call `.clear()` on all stores

**Progress write throttling** (addresses senior review blocker #1):
The `onProgress` callback in `executeScan()` (line 436, 467) is called on every PR analyzed (~30 times in 30 seconds). Instead of writing every tick to Redis, use a local accumulator with throttled flush:

```typescript
// In executeScan():
let pendingProgress: PrScanProgress | null = null;
let lastFlushAt = 0;
const FLUSH_INTERVAL_MS = 1000; // Write to Redis at most once per second

const onProgress = (progress: PrScanProgress) => {
  pendingProgress = progress;
  const now = Date.now();
  if (now - lastFlushAt >= FLUSH_INTERVAL_MS) {
    lastFlushAt = now;
    this.scanState.set(orgId, { ...currentState, progress: pendingProgress });
  }
};

// After scan completes, always flush final state:
if (pendingProgress) {
  await this.scanState.set(orgId, { ...finalState, progress: pendingProgress });
}
```

This changes Redis writes from ~30 rapid-fire (one per PR in quick succession) to ~30 metered (max one per second), reducing burst pressure while the frontend still polls every 1-3 seconds and sees updated progress.

**`enforceSwitchCooldown()` migration** (addresses audit finding):
Private method at lines 67-89 reads from and deletes entries in `switchCooldowns`. Must become async since it accesses the Redis-backed store:

```typescript
// Before (sync):
private enforceSwitchCooldown(orgId: string, targetRepo: string): void

// After (async):
private async enforceSwitchCooldown(orgId: string, targetRepo: string): Promise<void>
```

Caller `startSwitch()` at line 109 must `await this.enforceSwitchCooldown(orgId, newRepo)`.

**`getCooldownState()` migration** (addresses senior review warning #2):
Method at line 91 reads from `switchCooldowns` synchronously. Must become async:

```typescript
// Before (sync):
getCooldownState(orgId: string): { active: boolean; remainingMs: number }

// After (async):
async getCooldownState(orgId: string): Promise<{ active: boolean; remainingMs: number }>
```

**`scanRepository()` polling loop migration** (addresses senior review warning #3):
Method at lines 336-358 polls `this.scanStateMap.get(orgId)` synchronously every 500ms. Restructure for async:

```typescript
// Before: recursive setTimeout with sync Map read
// After: async loop with await
private async scanRepository(orgId: string, repo: string): Promise<ScanResult> {
  await this.startScan(orgId, repo);
  let nullRetries = 0;
  while (true) {
    await new Promise(resolve => setTimeout(resolve, 500));
    const state = await this.scanState.get(orgId);
    if (!state) {
      // Transient Redis blip — retry a few times before giving up.
      // Dual-write fallback should prevent this, but be defensive.
      nullRetries++;
      if (nullRetries >= 3) throw new Error('Scan state lost');
      continue;
    }
    nullRetries = 0;
    if (state.status === 'completed' && state.result) return state.result;
    if (state.status === 'failed') throw new Error(state.error ?? 'Scan failed');
  }
}
```

**Initial state write must be synchronous (audit finding — write-before-return invariant)**:
In `startSwitch()` (line 115) and `startScan()` (line 269), the initial state write currently uses synchronous Map.set() and returns immediately. After Redis migration, the write becomes async. The initial state MUST be `await`ed before returning to the caller — otherwise the first frontend poll (within milliseconds) could hit Redis before the write completes and get `not_found`, falsely triggering the recovery card.

```typescript
// In startSwitch():
await this.switchState.set(orgId, { switchId, targetRepo, status: 'running', ... }); // AWAIT this
this.executeSwitch(orgId, newRepo, plan).then(...); // Fire-and-forget
return { switchId: orgId, status: 'running' };

// In startScan():
await this.scanState.set(orgId, { scanId, status: 'running', ... }); // AWAIT this
this.executeScan(orgId, repo, onProgress).then(...); // Fire-and-forget
return { scanId: orgId, status: 'running' };
```

Only the initial write needs awaiting. Subsequent progress writes remain fire-and-forget (throttled).

Method signature changes (all methods that touch state stores):
```typescript
// Before (sync):
getSwitchState(orgId: string): SwitchStatusResponse | null
getScanState(orgId: string): PrScanStatusResponse | null
getCooldownState(orgId: string): { active: boolean; remainingMs: number }

// After (async):
async getSwitchState(orgId: string): Promise<SwitchStatusResponse | null>
async getScanState(orgId: string): Promise<PrScanStatusResponse | null>
async getCooldownState(orgId: string): Promise<{ active: boolean; remainingMs: number }>
```

Controller changes (`pr-health.controller.ts`):
- Add `await` to `getSwitchState()`, `getScanState()`, and `getCooldownState()` calls (they're already in async handlers)

#### 2.3 Migrate OrgScanService State Maps
**File**: `apps/api/src/modules/integrations/org-scan.service.ts`
**Changes**: Replace `cache`, `scanStateMap` with `RedisStateStore` instances.

- Inject `@Inject('REDIS') private readonly redis: IORedis | null`
- Create two stores:
  ```typescript
  private scanResultCache: RedisStateStore<CacheEntry>;  // TTL: 300s (5 min)
  private scanState: RedisStateStore<ScanState>;          // TTL: 120s
  ```
- Keep `inProgress` as a local Set (process-scoped mutex — see "What We're NOT Doing" for multi-instance note)
- Replace all Map operations with store operations
- Remove `setTimeout` cleanup logic (line 121-127)
- Update `getScanState()`, `getLastScanTime()`, and `invalidateCache()` to be async
- Remove the TODO comment (line 16-18) — migration is happening now
- Address the NOTE at line 17-18 about `INCR` for atomic increments (see below)

**Concurrent progress write race condition** (addresses senior review blocker #1):
`executeScan()` runs 5 repos concurrently (`semaphore.maxConcurrency: 5`). Each `scanRepo()` increments `reposScanned++` (line 341) and writes to progress. With in-memory Maps this is safe (single-threaded Node.js). With Redis, 5 concurrent `SET` operations could overwrite each other (last-write-wins).

Solution: Use a **local accumulator pattern** — keep a local `reposScanned` counter (safe in single-threaded Node) and throttle Redis writes:

```typescript
// In executeScan():
let reposScanned = 0;
let currentRepo = '';
const recentRepos: string[] = [];
let lastFlushAt = 0;
const FLUSH_INTERVAL_MS = 1000;

// Each concurrent scanRepo() calls this:
const recordProgress = (repo: string) => {
  reposScanned++;  // Safe: Node.js is single-threaded
  currentRepo = repo;
  recentRepos.push(repo);
  if (recentRepos.length > 20) recentRepos.shift();

  const now = Date.now();
  if (now - lastFlushAt >= FLUSH_INTERVAL_MS) {
    lastFlushAt = now;
    // Async fire-and-forget — don't await in hot path.
    // Dual-write in RedisStateStore ensures local fallback is always current,
    // so polling from this instance sees fresh data even if Redis write is in-flight.
    this.scanState.set(orgId, {
      ...currentState,
      progress: { total, scanned: reposScanned, currentRepo, recentRepos: [...recentRepos] },
    });
  }
};

// After all repos complete, always flush final state:
await this.scanState.set(orgId, { ...finalState, progress: { total, scanned: reposScanned, currentRepo, recentRepos } });
```

**TTL invariant**: Scan state TTL (120s) MUST exceed `SCAN_TIMEOUT_MS` (90s for PR health) and the org-scan timeout (60s) plus a buffer. This ensures state never expires while a scan is still running. The throttled progress writes at 1/sec act as implicit TTL refreshes (each `SETEX` resets the TTL to 120s from the last write), so the effective expiry is always 120s after the last progress write, not 120s after scan start. Add a comment in the code documenting this invariant so future TTL changes don't silently break it.

This eliminates the race condition entirely: only one thread increments the counter (Node.js guarantee), and Redis writes are throttled to 1/second.

**`getLastScanTime()` migration** (addresses senior review warning #4):
Method at line 63-71 reads from `this.cache` synchronously. Must become async:

```typescript
// Before (sync):
getLastScanTime(orgId: string): { lastScanAt: string | null; repoCount: number }

// After (async):
async getLastScanTime(orgId: string): Promise<{ lastScanAt: string | null; repoCount: number }>
```

**`invalidateCache()` migration** (addresses senior review warning #4):
Method at line 59-60 manipulates `this.cache` synchronously. Must become async:

```typescript
// Before (sync):
invalidateCache(orgId: string): void

// After (async):
async invalidateCache(orgId: string): Promise<void>
```

**`getScanState()` cache-serving behavior** (addresses validation warning #2):
The current `getScanState()` (lines 29-47) returns a synthetic `'completed'` response from cache when no active scan exists but cached results are available. This behavior MUST be preserved after Redis migration:

```typescript
async getScanState(orgId: string): Promise<ScanStatusResponse | null> {
  // First check active scan state
  const state = await this.scanState.get(orgId);
  if (state) return state;

  // Fall back to cached results (existing behavior)
  const cached = await this.scanResultCache.get(orgId);
  if (cached && cached.expiresAt > Date.now()) {
    return {
      scanId: 'cached',
      status: 'completed',
      phase: 'complete',
      progress: null,
      result: cached.result,
    };
  }

  return null;
}
```

Controller changes (`integrations.controller.ts`):
- Add `await` to `getScanState()` (line 41), `getLastScanTime()` (line 53), and `invalidateCache()` (line 45) calls
- **Important**: `invalidateCache` at line 45 is currently fire-and-forget (`this.orgScanService.invalidateCache(...)` without `await`). After async migration, this MUST be awaited to ensure the Redis DEL completes before responding `{ invalidated: true }` to the client

#### 2.4 Migrate SimpleThrottle to Redis (optional enhancement)
**File**: `apps/api/src/common/guards/simple-throttle.guard.ts`
**Changes**: Use Redis INCR with TTL for rate limiting when available, fall back to in-memory.

```typescript
@Injectable()
export class SlugCheckThrottleGuard implements CanActivate, OnModuleDestroy {
  private readonly fallbackHits = new Map<string, { count: number; resetAt: number }>();
  private readonly cleanupInterval: ReturnType<typeof setInterval>;

  constructor(@Inject('REDIS') private readonly redis: IORedis | null) {
    this.cleanupInterval = setInterval(() => { /* evict expired */ }, 5 * 60_000);
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const key = `slug-check:${request.user?.userId ?? request.ip}`;

    if (this.redis) {
      return this.checkRedis(key);
    }
    return this.checkFallback(key);
  }

  private async checkRedis(key: string): Promise<boolean> {
    try {
      const count = await this.redis!.incr(`throttle:${key}`);
      if (count === 1) {
        await this.redis!.expire(`throttle:${key}`, Math.ceil(WINDOW_MS / 1000));
      }
      if (count > MAX_HITS) {
        throw new HttpException('Rate limit reached. Try again in a moment.', HttpStatus.TOO_MANY_REQUESTS);
      }
      return true;
    } catch (error) {
      if (error instanceof HttpException) throw error;
      return this.checkFallback(key); // Redis error, fall back
    }
  }

  // checkFallback() = existing in-memory logic
  // onModuleDestroy() = clear interval + clear map
}
```

Note: `canActivate` becomes async (returning `Promise<boolean>`). NestJS supports async guards natively.

### Tests (TDD)

#### Unit Tests (new):
- `redis-state-store.test.ts`: Test set/get/delete with mocked Redis, test fallback when Redis is null, test fallback when Redis throws, test TTL expiry in fallback, test 500-entry cap, test that successful Redis GET clears stale fallback, test that set() writes to both Redis and fallback, test concurrent get after SET success + GET failure returns fallback data
- `simple-throttle.guard.test.ts`: Test Redis INCR path, test fallback path, test Redis error triggers fallback

#### Unit Tests (update existing):
- `pr-health.service.test.ts`: Update ALL existing sync assertions (`expect(service.getScanState(...)).toBeNull()`) to use `await` (`expect(await service.getScanState(...)).toBeNull()`). Add tests for progress write throttling (verify Redis SET is called at most once per second during scan). Test getCooldownState async path. Test scanRepository async polling loop.
- `org-scan.service.test.ts`: Same async updates. Add tests for concurrent progress recording (verify local counter is correct after parallel scanRepo calls). Test getLastScanTime async. Test invalidateCache async. Test that getScanState returns cached results when no active scan exists (cache-serving behavior preserved).

#### Integration Tests:
- Test PrHealthService with real Redis (if available in CI) or with `redis: null` fallback
- Test full scan lifecycle: start → poll → complete → TTL expiry → poll returns null
- Test concurrent scan progress: 5 parallel repo scans complete, final scanned count equals total
- Test controller await propagation: verify all controller methods properly await the now-async service methods

### Success Criteria

#### Automated Verification:
- [ ] All existing tests pass after async migration (no behavioral regressions)
- [ ] New unit tests for `RedisStateStore` pass
- [x] `pnpm --filter @tinyops/api build` compiles (async signature changes propagate)
- [x] No `setTimeout` for state cleanup remains in pr-health.service.ts or org-scan.service.ts

#### Manual Verification:
- [ ] Start API with `REDIS_URL` set — scan state persists across server restarts
- [ ] Start API without `REDIS_URL` — falls back to in-memory gracefully (no crashes)
- [ ] Trigger a scan, restart the server, poll status — state still available from Redis
- [ ] Wait 120s after scan completes — state TTL expires, poll returns null
- [ ] Trigger org scan with 20+ repos — progress updates appear every ~1s (not every repo)

---

## Phase 3: API Contract Enhancement + Frontend State Recovery

**IMPORTANT**: This phase combines the previous Phase 3 and Phase 4 into a single deployment unit. The API contract changes (returning `{ status: 'not_found' }` instead of `{}`) WILL break the frontend's existing empty-object detection (`!('scanId' in status)` at `api-client.ts:195`) if deployed without the matching frontend changes. Ship backend + frontend together.

### Overview
Add explicit `expired` and `not_found` statuses to the API response types, then build the complete frontend resilience layer: localStorage snapshots for client-side progress recovery, a premium "scan interrupted" recovery card, smart stall differentiation, and accessibility improvements. This is the phase that turns the backend Redis migration into a user-visible improvement.

### Implementation — Backend

#### 3.1 Extend Shared Types
**File**: `packages/shared/src/types/pr-health.ts`
**Changes**: Add `'expired' | 'not_found'` to status unions

Note: Only `'not_found'` is added — not `'expired'`. Redis returns `null` for both "never existed" and "TTL expired", making them indistinguishable at the application layer. A single `'not_found'` status covers both cases. The frontend treats them identically (check localStorage snapshot for recovery context).

```typescript
export interface SwitchStatusResponse {
  switchId: string;
  targetRepo: string;
  status: 'running' | 'completed' | 'failed' | 'not_found';
  phase: SwitchPhase;
  progress: SwitchProgress | null;
  result?: ScanResult;
  error?: string;
}

export interface PrScanStatusResponse {
  scanId: string;
  status: 'running' | 'completed' | 'failed' | 'not_found';
  phase: PrScanPhase;
  progress: PrScanProgress | null;
  result?: ScanResult;
  error?: string;
  partial?: boolean;
  partialReason?: string;
}
```

**File**: `packages/shared/src/types/org-scan.ts`
**Changes**: Same pattern

```typescript
export interface ScanStatusResponse {
  scanId: string;
  status: 'running' | 'completed' | 'failed' | 'not_found';
  phase: ScanPhase;
  progress: { ... } | null;
  result?: OrgScanResult;
  error?: string;
}
```

#### 3.2 Update Backend Status Endpoints
**File**: `apps/api/src/modules/pr-health/pr-health.service.ts`
**Changes**: `getSwitchState()` and `getScanState()` return explicit status objects instead of null

```typescript
async getSwitchState(orgId: string): Promise<SwitchStatusResponse> {
  const state = await this.switchState.get(orgId);
  if (!state) {
    return {
      switchId: '',
      targetRepo: '',
      status: 'not_found',
      phase: 'validating',
      progress: null,
    };
  }
  return state;
}

async getScanState(orgId: string): Promise<PrScanStatusResponse> {
  const state = await this.scanState.get(orgId);
  if (!state) {
    return {
      scanId: '',
      status: 'not_found',
      phase: 'connecting',
      progress: null,
    };
  }
  return state;
}
```

**File**: `apps/api/src/modules/integrations/org-scan.service.ts`
**Changes**: Same pattern for `getScanState()`, but preserve cache-serving behavior (validation warning #2):

```typescript
async getScanState(orgId: string): Promise<ScanStatusResponse> {
  // First check active scan state
  const state = await this.scanState.get(orgId);
  if (state) return state;

  // Fall back to cached results (preserve existing behavior)
  const cached = await this.scanResultCache.get(orgId);
  if (cached && cached.expiresAt > Date.now()) {
    return {
      scanId: 'cached',
      status: 'completed',
      phase: 'complete',
      progress: null,
      result: cached.result,
    };
  }

  return {
    scanId: '',
    status: 'not_found',
    phase: 'connecting',
    progress: null,
  };
}
```

**File**: `apps/api/src/modules/pr-health/pr-health.controller.ts`
**Changes**: Remove `?? {}` fallbacks — services now return proper objects

**File**: `apps/api/src/modules/integrations/integrations.controller.ts`
**Changes**: Same — remove `?? {}` fallbacks

#### 3.3 Update Frontend API Client + All Detection Points
**File**: `apps/web/src/lib/api-client.ts`
**Changes**: Update return types and detection logic. Replace ALL `!('scanId' in status)` / `!('switchId' in status)` checks with `status.status === 'not_found'` checks.

```typescript
// Before:
async pollScanState(): Promise<ScanStatusResponse | null>
async getPrScanStatus(): Promise<PrScanStatusResponse | Record<string, never>>
async getPrSwitchStatus(): Promise<SwitchStatusResponse | Record<string, never>>

// After:
async pollScanState(): Promise<ScanStatusResponse>
async getPrScanStatus(): Promise<PrScanStatusResponse>
async getPrSwitchStatus(): Promise<SwitchStatusResponse>
```

**CRITICAL — All frontend detection points that must be updated** (audit found these):

| File | Line | Current Check | New Check |
|------|------|---------------|-----------|
| `api-client.ts` | 195 | `!res \|\| !('scanId' in res)` returns null | Return response as-is; callers check `status` field |
| `use-pr-scan-polling.ts` | 70 | `'scanId' in s` | `s.status !== 'not_found'` |
| `use-pr-scan-polling.ts` | 90 | `!('scanId' in status)` | `status.status === 'not_found'` |
| `repo-switch-confirm.tsx` | 130 | `!('switchId' in status)` | `status.status === 'not_found'` |
| `repo-switcher.tsx` | 45 | `status && 'switchId' in status` | `status.status !== 'not_found'` |
| `pr-health/page.tsx` | 97 | `scanStatus && 'scanId' in scanStatus && status === 'running'` | `scanStatus.status === 'running'` |
| `pr-health/page.tsx` | 134 | `'scanId' in status && status === 'running'` | `status.status === 'running'` |

Every instance of `'scanId' in`/`'switchId' in` detection must be replaced. The `status` field is now the canonical discriminator.

### Implementation — Frontend

#### 3.4 LocalStorage Snapshot Utility
**File**: `apps/web/src/lib/scan-snapshot.ts` (new)
**Purpose**: Persist last-known scan progress so the frontend can show meaningful recovery UI when backend state disappears

Uses `localStorage` (not `sessionStorage`) so snapshots survive tab closes, hard refreshes, and multi-tab scenarios. Each snapshot includes a `version` field for schema validation. Keys include `orgId` to prevent cross-org snapshot confusion on org switch/logout.

Freshness threshold: 150 seconds (2.5 minutes) — aligned at 1.25x the Redis TTL of 120s (UX review finding #6). Version mismatch discards the snapshot — acceptable for 30-90s scan windows. Future schema changes bump the version; no migration path needed.

```typescript
// Keys are scoped to orgId to prevent cross-org confusion
function snapshotKey(type: string, orgId: string): string {
  return `tinyops:${type}-snapshot:${orgId}`;
}

const SNAPSHOT_VERSION = 1;
const SNAPSHOT_FRESHNESS_MS = 150_000; // 2.5 min (1.25x Redis TTL)

interface ScanSnapshot {
  version: number;
  phase: string;
  scanned: number;
  total: number;
  timestamp: number;
}

export function saveScanSnapshot(type: keyof typeof SNAPSHOT_KEYS, snapshot: Omit<ScanSnapshot, 'version'>): void {
  try {
    localStorage.setItem(SNAPSHOT_KEYS[type], JSON.stringify({ ...snapshot, version: SNAPSHOT_VERSION }));
  } catch {}
}

export function getScanSnapshot(type: keyof typeof SNAPSHOT_KEYS): ScanSnapshot | null {
  try {
    const raw = localStorage.getItem(SNAPSHOT_KEYS[type]);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    // Schema validation
    if (parsed.version !== SNAPSHOT_VERSION || typeof parsed.scanned !== 'number') return null;
    // Freshness check
    if (Date.now() - parsed.timestamp > SNAPSHOT_FRESHNESS_MS) {
      localStorage.removeItem(SNAPSHOT_KEYS[type]);
      return null;
    }
    return parsed as ScanSnapshot;
  } catch {
    return null;
  }
}

export function clearScanSnapshot(type: keyof typeof SNAPSHOT_KEYS): void {
  try {
    localStorage.removeItem(SNAPSHOT_KEYS[type]);
  } catch {}
}
```

#### 3.5 ScanInterruptedCard Component
**File**: `apps/web/src/components/ui/scan-interrupted-card.tsx` (new)
**Purpose**: Recovery UI shown when scan state disappears mid-operation

Follows the existing premium error card pattern from `OrgScanReveal` (lines 261-274): centered icon container with tinted background, not the generic left-aligned alert pattern. (UX review critical #1)

```tsx
interface ScanInterruptedCardProps {
  scanned: number;
  total: number;
  onRestart: () => void;
  onViewResults?: () => void;
  context?: 'onboarding' | 'dashboard';
  onSkip?: () => void;
}

export function ScanInterruptedCard({
  scanned, total, onRestart, onViewResults, context, onSkip,
}: ScanInterruptedCardProps) {
  const cardRef = useRef<HTMLDivElement>(null);

  // Auto-focus the primary action button for keyboard-first developers.
  // role="alert" on the container announces full content to screen readers without needing container focus.
  const restartRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    restartRef.current?.focus();
  }, []);

  return (
    <div
      role="alert"
      className="text-center py-8"
    >
      <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-warning/10 border border-warning/20 mx-auto mb-3">
        <AlertTriangle className="h-5 w-5 text-warning" />
      </div>
      <p className="text-sm font-medium text-content-primary mb-1">Scan interrupted</p>
      <p className="text-xs text-content-tertiary mb-1 max-w-xs mx-auto">
        {scanned > 0
          ? `Checked ${scanned} of ${total} repositories before the connection was lost.`
          : 'The scan was interrupted before it could begin checking repositories.'}
      </p>
      <p className="text-xs text-content-tertiary mb-4 max-w-xs mx-auto">
        This happens occasionally during service updates. Your data and settings are safe.
        {scanned > 0 && ' Restarting will scan all repositories again.'}
      </p>
      <div className="flex items-center justify-center gap-2">
        <Button ref={restartRef} size="sm" onClick={onRestart}>Restart scan</Button>
        {onViewResults && scanned > 0 && (
          <Button size="sm" variant="ghost" onClick={onViewResults}>View partial results</Button>
        )}
        {context === 'onboarding' && onSkip && (
          <Button size="sm" variant="ghost" onClick={onSkip}>Skip for now</Button>
        )}
      </div>
    </div>
  );
}
```

Key design decisions (addressing review findings):
- **Centered layout with icon container** — matches existing `OrgScanReveal` error pattern, not generic alert card (UX critical #1)
- **Reassuring context** — "This happens occasionally during service updates. Your data is safe." (consumer finding: no explanation creates anxiety)
- **`onViewResults` defined destination** — for PR scan: dismiss recovery state and show the findings table in-place (NOT a navigation — the user is already on the PR Health page); for org scan during onboarding: advance to next onboarding step with partial data; for org scan on dashboard: dismiss recovery and show findings table. Note: PR scan findings are persisted to the DB incrementally during analysis (each PR's findings are upserted to the `findings` table as they're analyzed), so partial results DO exist in the DB when `scanned > 0`
- **`onSkip` for onboarding context** — "Skip for now" when interrupted during onboarding flow (consumer gap #5)
- **Focus management** — `tabIndex={-1}` + `useEffect` auto-focus for screen reader users (UX accessibility)
- **"Restarting will scan all repositories again"** — sets expectation that this is a full restart, not a resume (consumer high-friction #1)

#### 3.6 Update usePrScanPolling Hook
**File**: `apps/web/src/hooks/use-pr-scan-polling.ts`
**Changes**:

1. **Save snapshots on each successful poll**:
   ```typescript
   if (s.progress && s.status === 'running') {
     saveScanSnapshot('prScan', {
       phase: s.phase,
       scanned: s.progress.scanned,
       total: s.progress.total,
       timestamp: Date.now(),
     });
   }
   ```

2. **On mount, check localStorage FIRST** — if a recent snapshot exists and API returns `not_found`, show recovery card immediately rather than attempting a new scan (consumer edge case #3: browser back button):
   ```typescript
   // In start() function, before calling apiClient.startPrScan():
   const existingSnapshot = getScanSnapshot('prScan');
   const status = await apiClient.getPrScanStatus();
   if (status.status === 'not_found' && existingSnapshot) {
     setInterrupted(true);
     setLastSnapshot(existingSnapshot);
     return;
   }
   ```

3. **Detect `not_found` status** (replace null-check logic at lines 87-93):
   ```typescript
   if (s.status === 'not_found') {
     const snapshot = getScanSnapshot('prScan');
     if (snapshot) {
       setInterrupted(true);
       setLastSnapshot(snapshot);
       setRunning(false);
       return; // Stop polling
     }
     // No snapshot — scan genuinely doesn't exist
     // After 3 consecutive not_found responses, stop polling and show terminal state
     notFoundCountRef.current++;
     if (notFoundCountRef.current >= 3) {
       setRunning(false);
       setError('No active scan. Start a new scan to check your repositories.');
       return;
     }
     reschedule(2000);
     return;
   }
   notFoundCountRef.current = 0; // Reset on any non-not_found response
   ```

4. **Add new state fields**:
   ```typescript
   const [interrupted, setInterrupted] = useState(false);
   const [lastSnapshot, setLastSnapshot] = useState<ScanSnapshot | null>(null);
   const notFoundCountRef = useRef(0);
   ```

5. **Reset interrupted state in `cancel()` and `start()`** (consumer blocker #2):
   ```typescript
   // In cancel():
   setInterrupted(false);
   setLastSnapshot(null);
   notFoundCountRef.current = 0;

   // In start():
   setInterrupted(false);
   setLastSnapshot(null);
   notFoundCountRef.current = 0;
   ```

6. **Clear snapshot on completion**:
   ```typescript
   if (s.status === 'completed' || s.status === 'failed') {
     clearScanSnapshot('prScan');
   }
   ```

7. **Return interrupted state** to callers:
   ```typescript
   return { ..., interrupted, lastSnapshot };
   ```

#### 3.7 Update OrgScanReveal Component
**File**: `apps/web/src/components/onboarding/org-scan-reveal.tsx`
**Changes**: Same snapshot + recovery pattern, plus onboarding-specific flows.

1. Save snapshot on each progress update in the polling loop
2. On `not_found` status, check localStorage for recent snapshot
3. If interrupted, replace the progress bar area with `ScanInterruptedCard` using `AnimatePresence` for smooth crossfade transition with reduced-motion support:
   ```tsx
   const shouldReduceMotion = useReducedMotion();
   // IMPORTANT: Place AnimatePresence OUTSIDE the existing aria-live="polite" container.
   // The recovery card uses role="alert" (assertive). Nesting it inside a polite live region
   // causes some screen readers (VoiceOver) to inherit the less urgent politeness level.
   <AnimatePresence mode="wait">
     {interrupted ? (
       <motion.div
         key="interrupted"
         initial={shouldReduceMotion ? false : { opacity: 0 }}
         animate={{ opacity: 1 }}
         exit={shouldReduceMotion ? false : { opacity: 0 }}
       >
         <ScanInterruptedCard
           scanned={lastSnapshot?.scanned ?? 0}
           total={lastSnapshot?.total ?? 0}
           onRestart={handleRestart}
           onViewResults={scanned > 0 ? handleViewPartial : undefined}
           context="onboarding"
           onSkip={onBack}
         />
       </motion.div>
     ) : (
       <motion.div
         key="progress"
         initial={shouldReduceMotion ? false : { opacity: 0 }}
         animate={{ opacity: 1 }}
         exit={shouldReduceMotion ? false : { opacity: 0 }}
       >
         {/* existing progress bar UI */}
       </motion.div>
     )}
   </AnimatePresence>
   ```
4. **"Scan completed while away" check** (consumer recommendation #1): Before showing recovery card, check if the API returns cached/completed results. If the OrgScanService's `getScanState` returns `status: 'completed'` with results (from its cache-serving behavior), skip the recovery card and show results directly.
5. Add `aria-busy="true"` on the progress container during active polling, `aria-busy="false"` when done (UX critical #3)
6. On restart from recovery card: clear snapshot, call `runScan()` again

#### 3.8 Update RepoSwitchConfirm Component
**File**: `apps/web/src/components/pr-health/repo-switch-confirm.tsx`
**Changes**: Same snapshot + recovery pattern for switch operations.

1. Save snapshot on each phase change
2. On `not_found`/`expired` during polling, show recovery card
3. Phase-aware interruption messages (consumer blocker #3 — repo state ambiguity):
   - **Interrupted during `validating`**: "The switch didn't start. Your current repo is still active."
   - **Interrupted during `deactivating` or `activating`**: "The switch was interrupted mid-process. Check your PR Health settings to verify which repo is active." (with link to settings — honest about ambiguity rather than claiming rollback)
   - **Interrupted during `scanning`**: "Your repo was switched successfully. The initial scan was interrupted — results will appear on your next automatic scan."
4. Add `aria-busy="true"` on progress container during active polling (UX critical #3)

#### 3.9 Toggle Loading State (no separate component)
Instead of a separate `ToggleSkeleton` component (UX finding #4: unnecessary for a single element), use the existing `Skeleton` component inline with a 150ms delay guard to prevent skeleton flash for fast Redis reads (1-5ms):

```tsx
function ToggleWithLoading({ isLoading, value, onChange }) {
  const [showSkeleton, setShowSkeleton] = useState(false);

  useEffect(() => {
    if (!isLoading) { setShowSkeleton(false); return; }
    const timer = setTimeout(() => setShowSkeleton(true), 150);
    return () => clearTimeout(timer);
  }, [isLoading]);

  if (isLoading && showSkeleton) {
    return <Skeleton width={36} height={20} className="rounded-full" />;
  }
  if (isLoading) return null; // Brief loading (<150ms) — show nothing to avoid flash
  return <Switch checked={value} onChange={onChange} />;
}
```

Note: the codebase does not use `React.startTransition` (0 matches). The `setTimeout` delay guard is the correct pattern here — it prevents skeleton flash for sub-150ms loads while still showing feedback for slower loads.

#### 3.10 Smart Stall Differentiation
**File**: `apps/web/src/hooks/use-pr-scan-polling.ts` and `org-scan-reveal.tsx`
**Changes**: Differentiate "slow but working" from "broken" with dev-tool-specific copy (UX improvement #8).

```typescript
// When stall detected and status is still 'running' with progress:
`Analyzing ${progress.currentRepo ?? 'repository'} — large repos with many open PRs take longer. ${scanned}/${total} complete.`

// When stall detected in 'connecting' phase:
`Waiting for GitHub API response. This usually resolves in a few seconds.`

// When stall detected and status is 'not_found':
// → Show ScanInterruptedCard (state was lost)
```

### Tests (TDD)

#### Unit Tests:
- `scan-snapshot.test.ts`: Test save/get/clear with localStorage, test version validation (reject old versions), test freshness expiry at 150s, test graceful handling when localStorage unavailable, test cross-tab persistence
- `scan-interrupted-card.test.tsx`: Render test with various props, verify restart callback, verify focus management on mount, verify "Skip for now" only shows in onboarding context, verify reassuring copy
- `use-pr-scan-polling.test.ts`: Test that `not_found` + recent snapshot → `interrupted: true`, test that `not_found` without snapshot + 3 retries → terminal error state, test snapshot is cleared on completion, test `cancel()` and `start()` reset interrupted state, test mount-time snapshot check

#### Backend Unit Tests:
- Test that `getSwitchState` returns `{ status: 'not_found' }` when Redis has no entry
- Test that `getScanState` returns `{ status: 'not_found' }` when Redis has no entry
- Test OrgScanService `getScanState` returns cached results with `status: 'completed'` when cache is valid but no active scan
- Test that running/completed/failed statuses still return correctly

#### Integration Tests:
- Poll scan status before starting any scan — verify `not_found` response
- Start scan, wait for TTL expiry, poll again — verify `not_found` response
- Full lifecycle: start → running → completed → (wait) → not_found
- Full recovery flow: start scan → save snapshots → simulate `not_found` → verify recovery card renders → click restart → verify new scan starts
- "Completed while away" flow: start scan → scan completes → TTL expires → user returns → OrgScanService cache still valid → show results not recovery card

### Success Criteria

#### Automated Verification:
- [x] `pnpm --filter @tinyops/shared build` compiles with new types
- [x] `pnpm --filter @tinyops/api build` compiles with updated signatures
- [x] `pnpm --filter @tinyops/web build` compiles with updated API client and components
- [ ] All existing tests pass after type and async changes
- [ ] New component/hook tests pass
- [x] Accessibility: `ScanInterruptedCard` has `role="alert"` and receives focus on mount
- [ ] Accessibility: progress containers have `aria-busy` during polling

#### Manual Verification:
- [ ] Hit GET `/api/pr-health/scan-status` with no active scan — returns `{ status: 'not_found', ... }` not `{}`
- [ ] Start a PR scan, stop the API server mid-scan, restart it — frontend shows "Scan interrupted" card with restart button (not frozen progress bar)
- [ ] Recovery card shows reassuring message: "This happens occasionally during service updates..."
- [ ] Click "Restart scan" from recovery card — new scan starts successfully
- [ ] Start a scan that completes normally — no recovery card shown, snapshot cleared
- [ ] Open scan page in new tab after interruption — recovery card appears (localStorage persists across tabs)
- [ ] Stall during active scan (slow repo): shows specific message "Analyzing {repo} — large repos..."
- [ ] Stall with lost state: shows "Scan interrupted" recovery card
- [ ] During onboarding interruption: "Skip for now" button is available
- [ ] Screen reader: recovery card is announced when it appears
- [ ] During repo switch interrupted in deactivating phase: shows "Check your PR Health settings to verify which repo is active" (honest about ambiguity)

---

## Phase 4: Connection Resilience

### Overview
Extend the existing connection banner infrastructure with progressive API failure detection, define Redis failure mode behavior, and add a `lastVerifiedAt` indicator to the PR Health dashboard for user confidence.

### Implementation

#### 4.1 Replace ConnectionBanner Implementation
**File**: `apps/web/src/components/dashboard/connection-banner.tsx` (existing file, NOT new)
**Purpose**: Replace the current 39-line `navigator.onLine` implementation with a more capable version that handles API-level degradation. Keep the same file path and export name so no import changes are needed elsewhere. This is a ground-up rewrite of the component internals, not a patch on the existing code. Do NOT create a separate `ui/connection-banner.tsx` — that would duplicate functionality (UX critical #2).

Add a `ConnectionStatusProvider` that wraps the app and tracks consecutive API failures:

```tsx
interface ConnectionState {
  status: 'connected' | 'degraded' | 'disconnected';
  consecutiveFailures: number;
  lastSuccessAt: number;
}

// Thresholds with debounce (consumer edge case #5: mobile/flaky Wi-Fi):
// Show banner: after 10+ seconds of sustained failure (not just 5 fast consecutive failures)
// Hide banner: after 5+ seconds of sustained success (prevents flicker)
// Level 0 (0-2 failures): connected (retry silently)
// Level 1 (3-4 failures, >10s sustained): degraded (amber dot in header)
// Level 2 (5+ failures, >10s sustained): disconnected (slim banner)
```

Progressive escalation after sustained disconnection:
- Initial: "Reconnecting..." with auto-retry countdown ("Retrying in 10s...")
- After 3 manual retries: "Persistent connection issue. Your data is safe. Try refreshing the page." with Refresh button (consumer high-friction #3)

**Reduced motion handling** (UX improvement #7):
```tsx
const shouldReduceMotion = useReducedMotion();

<motion.div
  initial={shouldReduceMotion ? { opacity: 1 } : { height: 0, opacity: 0 }}
  animate={{ height: 36, opacity: 1 }}
  exit={shouldReduceMotion ? { opacity: 0 } : { height: 0, opacity: 0 }}
  transition={shouldReduceMotion ? { duration: 0 } : { duration: 0.2 }}
  className="flex items-center justify-between px-4 border-b border-warning/20 bg-warning/5"
  aria-live="polite"
>
```

**Error indicator hierarchy** (consumer gap #6): When `ConnectionBanner` shows "disconnected" AND a scan is running, suppress scan-specific error UI (stall warnings, interrupted cards). The global banner communicates the root cause. When connection restores, THEN evaluate scan state and show scan-specific recovery if needed.

Design specs:
- 36px height, `bg-warning/5`, `border-b border-warning/20`
- Text: 13px, `text-content-secondary`
- Dot: 6px, `bg-warning`, pulse animation
- Slide-down entrance (200ms ease-out), reverse on reconnect (respects `prefers-reduced-motion`)
- Auto-dismiss toast on reconnection: "Reconnected. Data is current." (3s, via existing sonner toast — does NOT interrupt user typing)

#### 4.2 API Client Connection Tracking
**File**: `apps/web/src/lib/api-client.ts`
**Changes**: Add success/failure hooks for connection tracking

```typescript
// After each successful request:
connectionTracker.recordSuccess();

// After each failed request (network error, 5xx):
connectionTracker.recordFailure();
```

Wire this into the `ConnectionStatusProvider` via a global event emitter or shared ref.

#### 4.3 Redis Failure Mode Definition
**File**: `apps/api/src/common/redis-state-store.ts`
**Changes**: The `RedisStateStore` from Phase 2 already falls back to in-memory. Define explicit behavior per service:

| Service | Redis Unavailable Behavior | Rationale |
|---------|---------------------------|-----------|
| PrHealthService | Falls back to in-memory state (degraded) | Scan continues, just not persisted across restarts |
| OrgScanService | Falls back to in-memory state (degraded) | Same — scan still works |
| SlugCheckThrottleGuard | Falls back to in-memory (fail-closed: still rate-limits) | Never become permissionless |

No code changes needed beyond what Phase 2 already implements — the `RedisStateStore` fallback handles this. Add a log line in each service when degraded mode is entered.

**Compound failure scenario** (validation edge case): If Redis goes down AND the server restarts, both in-memory and Redis state are gone. The frontend recovery (Phase 3) handles this correctly regardless of cause — the same `not_found` + localStorage snapshot → recovery card flow applies.

#### 4.4 LastVerifiedAt Indicator
**File**: `apps/web/src/components/pr-health/` (existing dashboard component)
**Changes**: Add a "Last checked: X ago" indicator that reads from the `findings.lastSeenAt` field (already in DB)

This is a separate endpoint from the existing `OrgScanService.getLastScanTime()` (which reads from the org-scan cache). For PR Health, query the findings table directly:

- Add endpoint: `GET /api/pr-health/last-check`
- Query: `SELECT MAX("lastSeenAt") FROM findings WHERE "orgId" = $1 AND "repo" = $2`
- Display in the PR Health dashboard header, near the repo name

**Loading state**: Show `<Skeleton width={120} height={14} />` while the query loads. If it returns null (never scanned), show "Not yet scanned" (consumer missing flow).

**Stale detection**: If lastVerifiedAt is older than 1 hour when monitoring should check every 30 minutes, show: "Last checked: 3 hours ago. Next check will run automatically." (consumer confidence #3)

**Live updating**: Use `setInterval` (30s) to refresh the relative time display without re-fetching from the API (UX opportunity #12).

### Tests (TDD)

#### Unit Tests:
- `connection-status-provider.test.tsx`: Test state transitions (connected → degraded → disconnected), test recovery (disconnected → connected), test debounce (10s sustained failure before showing, 5s sustained success before hiding), test progressive escalation (3 manual retries → persistent error message)
- `connection-banner.test.tsx` (update existing): Render test, verify aria-live, verify reduced-motion handling, verify auto-retry countdown display

#### Integration Tests:
- Simulate 10s sustained API failures → verify banner appears (not on first failure)
- Simulate recovery → verify banner disappears with toast after 5s sustained success
- Verify error indicator hierarchy: connection banner suppresses scan-specific errors

### Success Criteria

#### Automated Verification:
- [x] `pnpm --filter @tinyops/web build` compiles
- [ ] New/updated component tests pass
- [x] Accessibility: connection banner has `aria-live="polite"` and respects `prefers-reduced-motion`
- [x] No duplicate connection banner components exist (only `dashboard/connection-banner.tsx`)

#### Manual Verification:
- [ ] Stop the API server while on the dashboard — after ~10s, amber banner slides down
- [ ] Rapidly toggle API on/off (simulate flaky Wi-Fi) — banner doesn't flicker (debounce working)
- [ ] Restart the API server — banner slides up after 5s sustained success, brief "Reconnected" toast
- [ ] PR Health dashboard shows "Last checked: X ago" timestamp from DB
- [ ] "Last checked" updates live every 30s without page reload
- [ ] Run API without Redis — everything works with in-memory fallback, no crashes
- [ ] When connection banner is showing AND a scan is running, scan-specific stall warnings are suppressed

---

## Testing Strategy

Tests are integrated into each phase above (TDD approach). All test files use `.test.ts` suffix (existing codebase convention, not `.spec.ts`).

| Phase | Unit Tests | Integration Tests |
|-------|-----------|-------------------|
| 1: Shutdown Hooks | throttle guard, pr-health destroy, org-scan destroy (incl. timer handle tracking) | App bootstrap shutdown, shutdown during active scan |
| 2: Redis State | RedisStateStore (mock + fallback + dual-write + stale-clear), service async migrations, progress throttle, concurrent progress counter | Full scan lifecycle with Redis, controller await propagation |
| 3: API + Frontend | Status response shapes, snapshot utility, interrupted card (focus, context variants), polling hook (not_found detection, cancel/start reset, mount-time check) | End-to-end poll lifecycle, recovery flow, "completed while away" flow |
| 4: Connection Resilience | Provider state machine (debounce, escalation), banner render (reduced-motion, aria-live) | Sustained failure → banner, sustained recovery → hide, error hierarchy |

**Missing test scenarios explicitly added from reviews:**
- Concurrent access: Two simultaneous `startScan()` calls for the same orgId (verify `inProgress` Set prevents duplicates)
- TTL boundary: State read at exact TTL boundary — Redis returns nil, fallback also expired
- Graceful shutdown under load: `onModuleDestroy` while `executeScan()` is running (verify no crash, result silently lost)
- Controller await propagation: All controller methods properly await now-async service methods
- `getScanState` cache behavior: Returns cached results when no active scan (OrgScanService)

## Performance Considerations

- **Redis latency**: GET/SET operations add ~1-5ms per call (local network). Progress writes are throttled to 1/second, so overhead is negligible (~30 writes per 30s scan instead of ~30 unthrottled).
- **Serialization overhead**: JSON.stringify/parse on state objects is <0.1ms for these small payloads.
- **localStorage**: Writes are synchronous but sub-millisecond for small JSON blobs. Cross-tab persistent (unlike sessionStorage).
- **Connection banner**: Uses `AnimatePresence` from framer-motion (already in the bundle). No additional bundle cost. Debounced to prevent flicker on flaky connections.
- **No N+1 queries**: `lastVerifiedAt` is a single MAX query, not per-finding.
- **Skeleton flash prevention**: Toggle loading uses `startTransition` or 150ms delay threshold — sub-5ms Redis reads never show a skeleton.

## Migration Notes

- **Zero-downtime deployment**: Phase 1 and Phase 2 are backward-compatible and can deploy independently. **Phase 3 (API contract + frontend) MUST deploy as a single unit** — the API's `not_found` response includes `{ scanId: '' }` which would pass the old frontend's `'scanId' in status` check and cause incorrect UI state without the matching frontend changes.
- **Deploying during active scan**: Will lose that scan's in-memory state (expected and acceptable — the frontend recovery card from Phase 3 handles this gracefully). The `onModuleDestroy` hooks from Phase 1 ensure clean timer cleanup.
- **REDIS_URL not set**: All services fall back to in-memory behavior. The app works exactly as before, just without persistence across restarts.
- **Rollback**: If Redis causes issues, unset `REDIS_URL` — everything falls back to in-memory automatically.
- **enableShutdownHooks() note**: Listens for SIGTERM/SIGINT. Compatible with Nodemon (sends SIGTERM on restart) and Railway (sends SIGTERM on deploy). No special handling needed.

## Known Limitations

1. **Multi-instance duplicate scan prevention**: `switchInProgress`/`scanInProgress` are process-local Sets. Two instances could start duplicate scans for the same org. Acceptable because scans are idempotent and we currently run a single instance. Follow-up: add Redis SETNX distributed lock when scaling to 2+ instances.
2. **No scan resumption**: Interrupted scans restart from scratch. The 30-90s scan duration makes resumption overhead disproportionate to benefit. Recovery card copy communicates this: "Restarting will scan all repositories again."
3. **localStorage snapshot is device-scoped**: A user who starts a scan on their laptop and checks from their phone won't see the recovery card on the phone (no shared snapshot). Acceptable — scan state is visible via the API regardless.
4. **Multi-tab recovery card duplication**: If two tabs are open and both detect `not_found`, both show recovery cards. If the user clicks "Restart" in both tabs simultaneously, the backend's `inProgress` Set prevents duplicate work (second request returns the existing scan). The other tab will resume polling the new scan on its next poll cycle.
5. **Snapshot schema version migration**: Version mismatch (`SNAPSHOT_VERSION` change on deploy) silently discards the snapshot. A user with an active scan during a version deploy loses the recovery card. Acceptable: scan duration is 30-90s and deploys are infrequent — the confluence is rare.
6. **"Reconnected" toast only for extended disconnections**: The reconnection toast fires only if disconnection lasted >30s. For brief blips (<30s), the banner slides away silently to avoid notification noise on flaky connections.

## References

- Original issue: GitHub #209
- Reference implementation: `apps/api/src/modules/notifications/suppression.service.ts`
- Business review: Reclassify from CRITICAL to P2; 30-min hardening is no-brainer, full migration is scaling prerequisite
- Consumer review: Frontend recovery layer is the real gap — backend fix alone doesn't improve UX during failure scenarios. Key: separate ephemeral state (Redis) from authoritative state (DB); always explain WHY to the user
- UX review: Linear-inspired progressive connection indicator, localStorage snapshots, premium error card pattern (centered icon container, not generic alert), stall copy specific to dev-tool audience, reduced-motion support, focus management on state transitions
- Validation review: Confirmed line references accurate, identified Phase 3/4 deployment coupling, concurrent progress race condition, cache-serving behavior preservation, RedisStateStore dual-write fix
- Shared types: `packages/shared/src/types/pr-health.ts`, `packages/shared/src/types/org-scan.ts`
- DB schema: `packages/db/src/schema/findings.ts`, `packages/db/src/schema/rules.ts`
- Existing components to extend (not duplicate): `dashboard/connection-banner.tsx`, `ui/skeleton.tsx`, `ui/inline-error.tsx`
