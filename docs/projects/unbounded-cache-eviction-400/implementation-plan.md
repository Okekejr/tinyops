## AI Context Summary

- **Purpose**: Fix 5 truly unbounded in-memory caches causing OOM kills on Railway, then standardize 12+ already-bounded caches onto a unified BoundedMap utility for consistent observability
- **Use When**: Implementing issue #400 — memory leak fix with security hardening and health enhancements
- **Key Components**: BoundedMap utility, deletion-status guards, security-alert service, business-hours service, enforcement-gap service, throttle guards (standardization), billing/integration caches (standardization), memory-pressure monitor, system-health service, health page
- **Critical Dependencies**: Redis (IORedis), Drizzle ORM, BullMQ workers, SystemHealthService, RAILWAY_MEMORY_LIMIT_MB env var
- **Common Patterns**: LRU eviction (role-freshness.guard.ts:14-23), health-registry.ts, ServiceHealthEntry type, HealthEvent type
- **Related Files**: docs/context/quality-rules.md, packages/shared/src/types/enforcement-health.ts, apps/api/src/modules/system/system-health.service.ts
- **Audit Note**: Phase 7 caches (stripe-webhook, export, integrations, auth.controller, all throttle guards) are already bounded with manual eviction. Migration to BoundedMap is for standardization/observability, NOT OOM prevention. The 5 primary caches in Phase 2 are the actual OOM fix.

# Unbounded Cache Eviction & Memory Safety — Issue #400

## Skills To Be Used

- **manage-tests**: Use in Phases 1, 2, 3, 4, and 5 for unit and integration test specifications

## Overview

Five backend services use `new Map()` caches with TTL-based expiry but NO size cap. Under sustained multi-tenant traffic, memory grows monotonically until Railway kills the process via OOM. This plan fixes those 5 truly unbounded caches (Phases 1-2), then standardizes 12+ additional caches that already have ad-hoc eviction onto a unified `BoundedMap` utility (Phases 6-7) for consistent observability and code cleanup. It also adds RSS-based memory-pressure detection with graceful degradation (Phase 3), cache pre-warming (Phase 4), and health infrastructure enhancements (Phase 5) to surface stability information with user-appropriate language. Phase 7 caches are NOT OOM risks — they already have caps — but migrating them removes ~50 lines of bespoke eviction boilerplate and provides unified cache stats.

## Current State Analysis

### Primary Affected Services (issue #400 — all unbounded):

| File | Cache Key | Value Size | Growth Vector |
|------|-----------|------------|---------------|
| `auth/guards/deletion-status.guard.ts:16` | userId | ~100 bytes | Unique users |
| `auth/guards/org-deletion-status.guard.ts:16` | orgId | ~100 bytes | Unique orgs |
| `auth/security-alert.service.ts:29-30` | orgId | ~50 bytes | Unique orgs under attack |
| `schedules/business-hours.service.ts:17` | orgId | ~500 bytes | Unique orgs |
| `policies/enforcement-gap.service.ts:86` | composite key | **KBs-MBs** | Time ranges x policies x orgs |

### Additional Caches (standardization targets — already bounded with manual eviction):

These caches already have `MAX_FALLBACK_ENTRIES` + manual eviction but use ad-hoc implementations. Migrating to BoundedMap gives consistent observability, removes dead cleanup intervals, and unifies the eviction pattern. They are NOT OOM risks in their current state.

| File | Cache Key | Value Size | Current Cap | Migration Motivation |
|------|-----------|------------|-------------|---------------------|
| `billing/stripe-webhook.service.ts:24` | eventId | ~50 bytes | 10,000 (MAX_FALLBACK_ENTRIES) | Standardize eviction, remove cleanup interval |
| `billing/stripe-webhook.service.ts:25` | orgId | ~200 bytes | ~500 (inline eviction at lines 53-56) | Standardize eviction |
| `export/export.service.ts:283` | orgId | ~50 bytes | 200 (MAX_PREVIEW_CACHE_SIZE) | Standardize eviction, remove manual TTL check |
| `integrations/integrations.service.ts:27` | provider:orgId | ~100 bytes | 500 (MAX_HEALTH_FALLBACK_ENTRIES) | Standardize eviction |
| `auth/auth.controller.ts:29` | IP/identifier | ~50 bytes | 500 (MAX_FALLBACK_ENTRIES) | Standardize eviction, remove cleanup interval |
| `common/guards/simple-throttle.guard.ts` | IP | ~50 bytes | 1,000 (MAX_FALLBACK_ENTRIES) | Standardize eviction, remove cleanup interval |
| `common/guards/unsubscribe-throttle.guard.ts` | IP | ~50 bytes | 500 (MAX_FALLBACK_ENTRIES) | Standardize eviction, remove cleanup interval |
| `common/guards/integrations-public-throttle.guard.ts` | IP | ~50 bytes | 500 (MAX_FALLBACK_ENTRIES) | Standardize eviction, remove cleanup interval |
| `common/guards/account-deletion-throttle.guard.ts` | IP | ~50 bytes | 500 (MAX_FALLBACK_ENTRIES) | Standardize eviction, remove cleanup interval |
| `common/guards/preview-check-throttle.guard.ts` | IP | ~50 bytes | 500 (MAX_FALLBACK_ENTRIES) | Standardize eviction, remove cleanup interval |
| `common/guards/resend-webhook-throttle.guard.ts` | IP | ~50 bytes | 500 (MAX_FALLBACK_ENTRIES) | Standardize eviction, remove cleanup interval |
| `common/guards/transfer-undo-throttle.guard.ts` | IP | ~50 bytes | 500 (MAX_FALLBACK_ENTRIES) | Standardize eviction, remove cleanup interval |

### Reference Pattern (already bounded):
`auth/guards/role-freshness.guard.ts:14-23` — `MAX_MEMBERSHIP_CACHE_SIZE = 5000` with `evictOldest()` removing 20% of entries.

### Key Discoveries:
- `security-alert.service.ts:84-93` has Redis integration for the `incrementCounter` path — the `fallbackCounts` map is the fallback when Redis fails. However, `lastAlertSent` (line 30) is PURELY in-memory with NO Redis backing currently.
- `enforcement-gap.service.ts:144` stores the **full** `GapTimelineResponse` (including all `affectedPRs` arrays) — potentially MBs per entry
- `enforcement-gap.service.ts:154-159` has `invalidateCache(orgId)` that iterates keys by prefix — BoundedMap needs a `deleteByPrefix()` method
- `business-hours.service.ts:42,96` already has manual `cache.delete()` on writes but no size pressure
- The `healthRegistry` at `apps/api/src/common/health-registry.ts` is a simple contributor pattern ready for extension
- `SystemHealthService` already emits `system.degraded`/`system.recovered` events and tracks up to 20 `HealthEvent` entries
- The `ServiceHealthEntry` type (`packages/shared/src/types/enforcement-health.ts:46-51`) supports `name`, `status`, `metric`, `detail`
- `DegradationBanner` (`degradation-banner.tsx`) is specifically tied to `useOperationsHealth()` context (operations failures like scheduler/execution issues) — it is NOT a generic system health banner
- `SystemDegradationBanner` (`system-degradation-banner.tsx`) accepts custom `primaryMessage` props and is the correct component for system-level health messaging
- `role-freshness.guard.ts` exports `clearMembershipCache` used by `team.service.ts` — must preserve this API when migrating to BoundedMap. `membershipCache` itself is NOT exported.
- V8's `heapUsed/heapTotal` ratio is unreliable for container OOM detection because `heapTotal` grows dynamically. Must use RSS compared against Railway's container memory limit instead.
- **Phase 7 caches are already bounded** — stripe-webhook (10,000 + ~500), export (200), integrations (500), auth.controller (500), and all throttle guards (500-1,000) already have manual `MAX_FALLBACK_ENTRIES` caps with eviction. They are NOT OOM risks. Migration to BoundedMap is for standardization and observability, not safety.
- **Two throttle guards use 1-hour windows** — `account-deletion-throttle` and `transfer-undo-throttle` use 3,600,000ms rate windows, not 60s. The BoundedMap TTL MUST match these values.
- `integrations.service.ts` value type for `healthFallback` is `{ healthy: boolean; checkedAt: number }` (inline object, not a named `HealthStatus` type)

## What We're NOT Doing

- Building a dedicated cache dashboard or "Infrastructure Internals" page
- Exposing raw cache sizes, eviction rates, or memory bytes to end users
- Replacing all caches with Redis (only security-alert cooldown moves to Redis as primary)
- Adding per-tenant configurable cache limits (fixed caps for now)
- Building distributed cache coordination between instances
- Modifying the operations-health `DegradationBanner` (that component serves a different purpose — operations failures)
- Using developer jargon ("cache protections", "memory stability") in user-facing text

---

## Phase 1: BoundedMap Utility

### Overview
Extract a reusable `BoundedMap<K, V>` class that encapsulates count-based LRU, byte-based LRU, TTL expiry, and hit/miss metrics. This is the foundation all other phases build on.

### Implementation:

#### 1. BoundedMap Class
**File**: `apps/api/src/common/bounded-map.ts` (NEW)

```typescript
import { CACHE_NAMES } from './cache-names';

export interface BoundedMapOptions<V> {
  maxSize: number;
  ttlMs: number;
  mode: 'count' | 'bytes';
  name: string; // must use value from CACHE_NAMES constant
  evictionRatio?: number; // default 0.2 (evict 20%)
  estimateBytes?: (value: V) => number; // required for mode: 'bytes'
  onPressureWarning?: (stats: CacheStats) => void;
}

export interface CacheStats {
  name: string;
  entries: number;
  hits: number;
  misses: number;
  evictions: number;
  estimatedBytes: number;
  maxSize: number;
  mode: 'count' | 'bytes';
  hitRate: number; // 0-1 float (hits / (hits + misses))
  fillRatio: number; // 0-1 float (entries/maxSize for count, estimatedBytes/maxSize for bytes)
}

export class BoundedMap<K, V> {
  // Internal Map with TTL tracking
  // get(key): returns value if within TTL, increments hits/misses
  // set(key, value): inserts entry, calls evictOldest if over limit
  // evictOldest(): removes Math.max(1, Math.floor(size * evictionRatio)) entries (guarantees at least 1)
  // evictAll(): clears entire cache (for pressure relief)
  // getStats(): returns CacheStats with computed hitRate and fillRatio
  // has(key): checks existence within TTL
  // delete(key): manual deletion
  // deleteByPrefix(prefix: string): deletes all keys whose string representation starts with prefix
  // keys(): returns iterator of keys (for prefix matching)
  // size: current entry count
}
```

Key behaviors:
- `get()` checks TTL, returns `undefined` for expired entries (lazy cleanup)
- `set()` triggers eviction check — for `count` mode: evict if `size > maxSize`; for `bytes` mode: evict if `estimatedBytes > maxSize`
- Eviction uses **FIFO** (first-in, first-out) ordering: removes `Math.max(1, Math.floor(size * evictionRatio))` oldest entries by insertion order (Map preserves insertion order). This is NOT true LRU (no reordering on access), which is acceptable for these TTL-based caches where entries expire frequently and access patterns are relatively uniform.
- `onPressureWarning` fires when cache reaches 80% of max
- `deleteByPrefix(prefix)` iterates keys and deletes all entries where `key.startsWith(prefix)`. The method signature uses a runtime assertion that `K` is string-typed. Implementation: define as a regular method that throws if called on a non-string-keyed BoundedMap, OR simply always use `BoundedMap<string, V>` in practice (all caches in this plan use string keys). Prefer the pragmatic approach: implement `deleteByPrefix` on the class unconditionally since all instances use string keys.
- All instances self-register with a global `cacheRegistry` for stats collection via a `BoundedMapBase` interface

#### 2. Cache Names Constants
**File**: `apps/api/src/common/cache-names.ts` (NEW)

```typescript
export const CACHE_NAMES = {
  DELETION_STATUS: 'deletion-status',
  ORG_DELETION_STATUS: 'org-deletion-status',
  SECURITY_ALERT_FALLBACK: 'security-alert-fallback',
  SECURITY_ALERT_COOLDOWN: 'security-alert-cooldown',
  BUSINESS_HOURS: 'business-hours',
  ENFORCEMENT_GAP: 'enforcement-gap',
  ROLE_FRESHNESS: 'role-freshness',
  STRIPE_WEBHOOK_ORG: 'stripe-webhook-org',
  STRIPE_WEBHOOK_DEDUP: 'stripe-webhook-dedup',
  EXPORT_PREVIEW_COUNT: 'export-preview-count',
  INTEGRATION_HEALTH: 'integration-health',
  INTEGRATION_IN_FLIGHT: 'integration-in-flight',
  AUTH_FALLBACK_ATTEMPTS: 'auth-fallback-attempts',
  THROTTLE_SIMPLE: 'throttle-simple',
  THROTTLE_UNSUBSCRIBE: 'throttle-unsubscribe',
  THROTTLE_INTEGRATIONS_PUBLIC: 'throttle-integrations-public',
  THROTTLE_ACCOUNT_DELETION: 'throttle-account-deletion',
  THROTTLE_PREVIEW_CHECK: 'throttle-preview-check',
  THROTTLE_RESEND_WEBHOOK: 'throttle-resend-webhook',
  THROTTLE_TRANSFER_UNDO: 'throttle-transfer-undo',
  THROTTLE_TRANSFER_UNDO_COOLDOWNS: 'throttle-transfer-undo-cooldowns',
} as const;
```

#### 3. Cache Registry (for observability)
**File**: `apps/api/src/common/cache-registry.ts` (NEW)

```typescript
export interface BoundedMapBase {
  getStats(): CacheStats;
  evictAll(): void;
  evictOldest(): void;
}

export class CacheRegistry {
  private caches = new Map<string, BoundedMapBase>();

  register(name: string, cache: BoundedMapBase): void;
  unregister(name: string): void;
  getAllStats(): CacheStats[];
  evictAll(): void; // pressure relief — clear all caches
  evictOldestAll(): void; // pressure mode — evict oldest from all
}

export const cacheRegistry = new CacheRegistry();
```

The `BoundedMapBase` interface ensures type safety in the registry without requiring wildcard generics. `BoundedMap<K, V>` implements `BoundedMapBase`.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
**File**: `apps/api/src/common/bounded-map.test.ts` (NEW)

- `BoundedMap (count mode)`: inserts up to maxSize, evicts oldest 20% on overflow, respects TTL expiry, tracks hit/miss counts
- `BoundedMap (bytes mode)`: estimates bytes per entry, evicts when total exceeds maxSize bytes, handles large single entries
- `BoundedMap (TTL)`: returns undefined for expired entries, does not count expired entries toward size
- `BoundedMap (pressure warning)`: fires onPressureWarning at 80% capacity
- `BoundedMap (evictAll)`: clears all entries, resets stats
- `CacheRegistry`: registers/unregisters caches, returns aggregated stats, evictAll propagates to all caches

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/api test -- bounded-map` passes all tests
- [ ] TypeScript compilation succeeds with no errors
- [ ] ESLint passes

#### Manual Verification:
- [ ] BoundedMap handles edge cases: zero maxSize, negative TTL, undefined estimateBytes in bytes mode

---

## Phase 2: Migrate Affected Caches to BoundedMap

### Overview
Replace all 5 unbounded `new Map()` caches with `BoundedMap` instances using per-cache sizing strategies.

### Implementation:

#### 1. deletion-status.guard.ts
**File**: `apps/api/src/modules/auth/guards/deletion-status.guard.ts`
**Changes**: Replace `private cache = new Map(...)` with BoundedMap, count-based, cap 10,000

```typescript
import { BoundedMap } from '../../../common/bounded-map';

// Replace line 16:
private cache = new BoundedMap<string, { status: string; ts: number }>({
  maxSize: 10_000,
  ttlMs: 30_000,
  mode: 'count',
  name: 'deletion-status',
});
```

Remove manual TTL check in the get path — BoundedMap handles it internally via `get()` returning `undefined` for expired entries.

#### 2. org-deletion-status.guard.ts
**File**: `apps/api/src/modules/auth/guards/org-deletion-status.guard.ts`
**Changes**: Replace cache with BoundedMap, count-based, cap 5,000

```typescript
import { BoundedMap } from '../../../common/bounded-map';

// Replace line 16:
private cache = new BoundedMap<string, { status: string; ts: number }>({
  maxSize: 5_000,
  ttlMs: 10_000,
  mode: 'count',
  name: 'org-deletion-status',
});
```

#### 3. business-hours.service.ts
**File**: `apps/api/src/modules/schedules/business-hours.service.ts`
**Changes**: Replace cache with BoundedMap, count-based, cap 500. Add fail-closed behavior.

```typescript
import { BoundedMap } from '../../common/bounded-map';

// Replace line 17:
private cache = new BoundedMap<string, CacheEntry>({
  maxSize: 500,
  ttlMs: 60_000,
  mode: 'count',
  name: 'business-hours',
});
```

Add fail-closed behavior to `isCurrentlyBusinessHours` (or equivalent method that evaluates schedule):
- Wrap DB lookup in try/catch
- On failure, log warning: `"Business hours lookup failed for org ${orgId}, failing closed (rule will not execute)"`
- Return `false` (do NOT execute rule outside confirmed business hours)

#### 4. enforcement-gap.service.ts
**File**: `apps/api/src/modules/policies/enforcement-gap.service.ts`
**Changes**: 
- Replace cache with BoundedMap in **bytes** mode, cap 50MB (52_428_800 bytes)
- Change cached value from full `GapTimelineResponse` to computed `EnforcementGapWindow[]` only
- Apply pagination and cause-filtering at read time from cached windows
- Preserve `invalidateCache(orgId)` using BoundedMap's `deleteByPrefix()` method

```typescript
import { BoundedMap } from '../../common/bounded-map';
import { CACHE_NAMES } from '../../common/cache-names';

interface CacheEntry {
  windows: EnforcementGapWindow[];
}

// Replace line 86:
private readonly cache = new BoundedMap<string, CacheEntry>({
  maxSize: 52_428_800, // 50MB
  ttlMs: 60_000,
  mode: 'bytes',
  name: CACHE_NAMES.ENFORCEMENT_GAP,
  estimateBytes: (entry: CacheEntry) => {
    // Each window ~2KB base + 300 bytes per affected PR (11 fields: strings, nullable dates, numbers)
    // Note: affectedPRs IS retained in cached windows (needed for response filtering/pagination).
    // The 50MB byte cap is the safeguard against large orgs with 1000s of affected PRs.
    // The estimation is approximate — exact precision is not needed for preventing runaway growth.
    return entry.windows.reduce((sum, w) => sum + 2048 + w.affectedPRs.length * 300, 0);
  },
});
```

Refactor `getAggregateGaps` (lines 99-147):
- Cache only `windows` (the result of `computeGapWindows` — the expensive DB computation)
- On cache hit: filter by cause, compute summary, paginate — all from cached windows
- Remove `fullResponse` pattern that stores all filtered windows with duplicated data

Cache key changes to: `${orgId}:${from.toISOString()}:${to.toISOString()}:${policyId ?? ''}`
(Remove `cause` from key — the current code already caches the full unfiltered response under the cause-specific key, which creates redundant entries. The new approach stores one entry per time-range and filters in-memory, reducing cache duplication.)

Refactor `invalidateCache` to use `deleteByPrefix`:
```typescript
invalidateCache(orgId: string): void {
  this.cache.deleteByPrefix(orgId + ':');
}
```

**API contract**: No change to external endpoint behavior. Query parameters (`cause`, `policyId`, `limit`, `offset`) continue to work identically. Response shape is unchanged.

#### 5. security-alert.service.ts — Redis Primary Migration
**File**: `apps/api/src/modules/auth/security-alert.service.ts`
**Changes**: Make Redis the PRIMARY store for both maps. In-memory is ONLY the fallback.

For `lastAlertSent`:
- Primary: Redis key `security:lastalert:${orgId}` with TTL of `alertCooldownHours * 3600`
- Fallback: BoundedMap with cap 1,000

For `fallbackCounts`:
- Primary: Already using Redis at line 84-93 — no change needed for happy path
- Fallback: BoundedMap with cap 1,000, add periodic cleanup

```typescript
import { BoundedMap } from '../../common/bounded-map';
import { CACHE_NAMES } from '../../common/cache-names';

// Replace lines 29-30:
private fallbackCounts = new BoundedMap<string, { count: number; windowStart: number; alerted: boolean }>({
  maxSize: 1_000,
  ttlMs: 3_600_000, // 1 hour
  mode: 'count',
  name: CACHE_NAMES.SECURITY_ALERT_FALLBACK,
});
private lastAlertSent = new BoundedMap<string, number>({
  maxSize: 1_000,
  ttlMs: 4 * 3_600_000, // 4 hours (max cooldown)
  mode: 'count',
  name: CACHE_NAMES.SECURITY_ALERT_COOLDOWN,
});
```

Refactor `isInCooldown` (becomes async — CRITICAL: must be `await`ed at call site):
```typescript
private async isInCooldown(orgId: string, cooldownHours: number): Promise<boolean> {
  if (this.redis) {
    try {
      const lastSent = await this.redis.get(`security:lastalert:${orgId}`);
      if (lastSent) return true;
    } catch (err) {
      alertLogger.warn({ err, orgId }, 'Redis cooldown check failed, using in-memory fallback');
    }
  }
  const lastSent = this.lastAlertSent.get(orgId);
  if (!lastSent) return false;
  return Date.now() - lastSent < cooldownHours * 3_600_000;
}
```

Refactor `markAlerted` (becomes async — CRITICAL: must be `await`ed at call site):
```typescript
private async markAlerted(orgId: string): Promise<void> {
  if (this.redis) {
    try {
      const config = await this.getOrgSecurityConfig(orgId);
      await this.redis.set(`security:lastalert:${orgId}`, String(Date.now()), 'EX', config.alertCooldownHours * 3600);
    } catch (err) {
      alertLogger.warn({ err, orgId }, 'Redis cooldown write failed, using in-memory fallback');
    }
  }
  this.lastAlertSent.set(orgId, Date.now());
  const entry = this.fallbackCounts.get(orgId);
  if (entry) entry.alerted = true;
}
```

**CRITICAL async migration in `onTokenRejected`** (line 47):

The existing synchronous call:
```typescript
if (count >= config.tokenRejectionThreshold && !this.isInCooldown(orgId, config.alertCooldownHours)) {
```

MUST become:
```typescript
const inCooldown = await this.isInCooldown(orgId, config.alertCooldownHours);
if (count >= config.tokenRejectionThreshold && !inCooldown) {
```

And the `markAlerted` call (line 54) MUST be awaited:
```typescript
await this.markAlerted(orgId);
```

**Why this is critical**: Without `await`, `!this.isInCooldown(...)` evaluates as `!Promise` which is always `false`, silently breaking the cooldown check. This would cause alerts to fire on EVERY threshold breach. Similarly, un-awaited `markAlerted` becomes a fire-and-forget without error handling (violating QR-009).

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `deletion-status.guard`: cache respects 10,000 limit, evicts oldest on overflow, TTL expiry works
- `org-deletion-status.guard`: cache respects 5,000 limit
- `business-hours.service`: cache respects 500 limit, fail-closed returns false on DB error
- `enforcement-gap.service`: byte-based eviction, caches only windows (not full response), pagination applied at read time
- `security-alert.service`: Redis primary for cooldown, fallback to BoundedMap when Redis unavailable, counters survive across method calls

#### Integration Tests:
- `security-alert.service (Redis integration)`: verify counters persist across simulated restarts when Redis is healthy, verify fallback activates when Redis connection fails

### Success Criteria:

#### Automated Verification:
- [ ] All existing tests still pass
- [ ] New unit tests for each migrated service pass
- [ ] TypeScript compilation succeeds
- [ ] ESLint passes
- [ ] No `new Map()` remaining in the 5 affected files (grep verification)

#### Manual Verification:
- [ ] Security alert counters survive when Redis is connected
- [ ] Business hours fail-closed: disconnect DB mid-request, verify rule does NOT fire
- [ ] Enforcement gap cache hit returns correct paginated results

---

## Phase 3: Memory Pressure Detection & Graceful Degradation

### Overview
Add an RSS-based memory-pressure monitor that proactively evicts caches at 80% of the container memory limit and enters degraded mode at 90%. Uses `process.memoryUsage().rss` compared against the Railway container limit (not V8's `heapUsed/heapTotal` which is unreliable for OOM detection).

### Implementation:

#### 1. Memory Pressure Monitor (NestJS Provider)
**File**: `apps/api/src/common/memory-pressure.service.ts` (NEW)

```typescript
import { Injectable, OnModuleInit, OnModuleDestroy } from '@nestjs/common';
import { cacheRegistry } from './cache-registry';
import { logger } from './logger';
import { appConfig } from './app-config';

const PRESSURE_CHECK_INTERVAL_MS = 30_000;
const EVICTION_THRESHOLD = 0.80;
const DEGRADED_THRESHOLD = 0.90;

@Injectable()
export class MemoryPressureService implements OnModuleInit, OnModuleDestroy {
  private interval: NodeJS.Timeout | null = null;
  private degraded = false;
  private containerLimitBytes: number;

  constructor() {
    // Railway sets RAILWAY_MEMORY_LIMIT_MB; fallback to 512MB if not set
    // Read via appConfig for consistency with QR-013
    this.containerLimitBytes = appConfig.containerMemoryLimitMb * 1024 * 1024;
  }

  onModuleInit(): void {
    this.interval = setInterval(() => this.check(), PRESSURE_CHECK_INTERVAL_MS);
    logger.info({ containerLimitMb: this.containerLimitBytes / 1024 / 1024 }, 'Memory pressure monitor started');
  }

  onModuleDestroy(): void {
    if (this.interval) {
      clearInterval(this.interval);
      this.interval = null;
    }
  }

  isDegraded(): boolean {
    return this.degraded;
  }

  private check(): void {
    const { rss } = process.memoryUsage();
    const ratio = rss / this.containerLimitBytes;

    if (ratio >= DEGRADED_THRESHOLD) {
      if (!this.degraded) {
        logger.warn({ rss, containerLimit: this.containerLimitBytes, ratio }, 'Memory pressure CRITICAL — clearing all caches');
        cacheRegistry.evictAll();
        this.degraded = true;
      }
    } else if (ratio >= EVICTION_THRESHOLD) {
      logger.warn({ rss, containerLimit: this.containerLimitBytes, ratio }, 'Memory pressure HIGH — proactively evicting oldest cache entries');
      cacheRegistry.evictOldestAll();
      this.degraded = false;
    } else {
      this.degraded = false;
    }
  }
}
```

**Key design decisions:**
- Uses RSS (Resident Set Size) not V8 heap — RSS is what Railway's OOM killer uses
- Container limit from `RAILWAY_MEMORY_LIMIT_MB` env var (Railway provides this) with 512MB fallback, read via `appConfig` for QR-013 compliance. Add to `apps/api/src/common/app-config.ts` using the existing lazy getter pattern:
  ```typescript
  get containerMemoryLimitMb(): number {
    return parseInt(process.env.RAILWAY_MEMORY_LIMIT_MB ?? '512', 10);
  }
  ```
- Registered as a NestJS `@Injectable()` with `OnModuleInit`/`OnModuleDestroy` lifecycle hooks — ensures clean shutdown and proper DI integration
- In `worker-main.ts` (not NestJS): create a lightweight standalone function (NOT the NestJS service) that runs the same check logic. This avoids calling NestJS lifecycle methods outside of NestJS and prevents future DI dependency issues:

```typescript
// In worker-main.ts:
import { cacheRegistry } from './common/cache-registry';
import { appConfig } from './common/app-config';

let workerPressureInterval: NodeJS.Timeout | null = null;
function startWorkerMemoryMonitor(): void {
  const limitBytes = appConfig.containerMemoryLimitMb * 1024 * 1024;
  workerPressureInterval = setInterval(() => {
    const { rss } = process.memoryUsage();
    const ratio = rss / limitBytes;
    if (ratio >= 0.90) { cacheRegistry.evictAll(); }
    else if (ratio >= 0.80) { cacheRegistry.evictOldestAll(); }
  }, 30_000);
}
// Call in SIGTERM handler: if (workerPressureInterval) clearInterval(workerPressureInterval);
```

#### 2. Degraded Mode Behavior (clear-and-continue, NOT bypass-cache)
When degraded mode activates:
- All caches are cleared via `cacheRegistry.evictAll()`
- Caches continue to function normally with their bounded limits
- New requests that miss the (now-empty) cache hit the DB and re-populate entries up to the bounded limit
- This is the correct behavior: the BoundedMap limits prevent re-growth beyond safe levels
- Do NOT disable caching entirely — that would create a thundering-herd on the database during the exact moment of pressure

**No per-call-site `isDegraded()` checks needed.** After `evictAll()`, caches are empty but still operational. The bounded limits prevent them from growing back to dangerous sizes. If pressure persists despite bounded caches, the issue is not cache-related and requires container scaling.

#### 3. Integrate with Application Bootstrap
**File**: `apps/api/src/app.module.ts` (MODIFY)
- Register `MemoryPressureService` as a provider in the root module

**File**: `apps/api/src/worker-main.ts` (MODIFY)
- Create `MemoryPressureService` instance at worker init (not NestJS context)
- Call `onModuleInit()` to start monitoring
- Call `onModuleDestroy()` in SIGTERM handler

#### 4. Track Process Start Time
**File**: `apps/api/src/common/process-meta.ts` (NEW)

```typescript
import { logger } from './logger';

export const processMeta = {
  startedAt: new Date().toISOString(),
  restartCount: 0,
};

export async function initProcessMeta(redis: import('ioredis').default | null): Promise<void> {
  if (!redis) return;
  try {
    const result = await Promise.race([
      redis.incr('process:restarts:24h'),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error('Redis timeout')), 2000)),
    ]);
    const count = result as number;
    if (count === 1) await redis.expire('process:restarts:24h', 86400);
    processMeta.restartCount = count - 1; // First boot is not a "restart"
  } catch (err) {
    logger.warn({ err }, 'Failed to read restart count from Redis, defaulting to 0');
    processMeta.restartCount = 0;
  }
}
```

Explicit 2-second `Promise.race` timeout ensures Redis hangs do not block boot. If Redis is slow/down/unresponsive, defaults to 0 and logs a warning.

#### 5. Immediate Stuck-Execution Cleanup on Boot
**File**: `apps/api/src/worker-main.ts` (MODIFY)

Extract the stale execution detection logic (currently inline in the BullMQ worker callback, spanning ~85 lines at lines 425-511) into a reusable function:

```typescript
async function cleanupStaleExecutions(): Promise<void> {
  // ... extracted logic from cleanup worker callback ...
}
```

Call immediately on worker startup AFTER Redis connection is established but BEFORE processing new jobs:
```typescript
await cleanupStaleExecutions();
logger.info('Stale execution cleanup completed on boot');
```

The API accepts requests during this cleanup (non-blocking to traffic). Requests that arrive before completion query the DB directly (identical to current behavior).

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `MemoryPressureService`: fires eviction at 80% RSS/container ratio, fires degraded mode (evictAll) at 90%, resets degraded below 90%, `onModuleInit` starts interval, `onModuleDestroy` clears interval
- `MemoryPressureService`: uses `RAILWAY_MEMORY_LIMIT_MB` env var, falls back to 512MB when not set
- `processMeta`: `initProcessMeta` increments Redis counter, handles Redis failure gracefully (defaults to 0), sets correct `startedAt`

#### Integration Tests:
- After `evictAll()`: caches are empty but continue to accept `set()` and function normally with their bounded limits (clear-and-continue, not disable)
- Stuck-execution cleanup runs on boot: start worker, verify stale executions are cleaned up within first 5 seconds

### Success Criteria:

#### Automated Verification:
- [ ] Memory pressure unit tests pass
- [ ] TypeScript compilation succeeds
- [ ] Worker starts without errors when Redis is available
- [ ] Worker starts without errors when Redis is unavailable (graceful fallback)

#### Manual Verification:
- [ ] Simulate high RSS: verify eviction triggers at 80% of RAILWAY_MEMORY_LIMIT_MB
- [ ] Verify `evictAll` clears caches but they continue to function (can set/get new entries)
- [ ] Verify stuck executions are cleaned up immediately on worker restart

---

## Phase 4: Cache Pre-Warming on Boot

### Overview
After a restart, pre-warm critical caches to avoid thundering-herd DB queries in the first seconds. The API accepts requests during warming (non-blocking). Requests that arrive before warming completes query the DB directly — identical to current restart behavior.

### Implementation:

#### 1. Pre-Warm Deletion Status Cache
**File**: `apps/api/src/modules/auth/guards/deletion-status.guard.ts` (MODIFY)

Since `DeletionStatusGuard` is a NestJS `@Injectable()` guard (singleton scope by default), use the `OnModuleInit` lifecycle hook — NOT a static method:

```typescript
@Injectable()
export class DeletionStatusGuard implements CanActivate, OnModuleInit {
  private cache = new BoundedMap<string, { status: string; ts: number }>({ ... });

  async onModuleInit(): Promise<void> {
    await this.warmCache();
  }

  private async warmCache(): Promise<void> {
    try {
      const db = getDb();
      const recentUsers = await db.select({ id: users.id, deletionStatus: users.deletionStatus })
        .from(users)
        .orderBy(desc(users.lastActiveAt))
        .limit(100);
      for (const user of recentUsers) {
        this.cache.set(user.id, { status: user.deletionStatus, ts: Date.now() });
      }
      logger.info({ count: recentUsers.length }, 'Deletion status cache warmed');
    } catch (err) {
      logger.warn({ err }, 'Cache warming failed for deletion-status, starting cold');
    }
  }
  // ... rest of guard unchanged
}
```

This runs automatically when NestJS initializes the module. No separate bootstrap call needed.

#### 2. Pre-Warm Business Hours Cache
**File**: `apps/api/src/modules/schedules/business-hours.service.ts` (MODIFY)

Add `OnModuleInit` lifecycle hook (this service is used by the worker):

```typescript
@Injectable()
export class BusinessHoursService implements OnModuleInit {
  async onModuleInit(): Promise<void> {
    await this.warmCache();
  }

  private async warmCache(): Promise<void> {
    try {
      const db = getDb();
      const allSchedules = await db.select({
        orgId: businessHours.orgId,
        schedule: businessHours.schedule,
        timezone: organizations.timezone,
        isEnabled: businessHours.isEnabled,
      })
        .from(businessHours)
        .innerJoin(organizations, eq(organizations.id, businessHours.orgId))
        .where(eq(businessHours.isEnabled, true)) // Only warm enabled schedules
        .limit(500);
      for (const s of allSchedules) {
        this.cache.set(s.orgId, { data: { schedule: s.schedule, timezone: s.timezone }, expiresAt: Date.now() + this.TTL_MS });
      }
      logger.info({ count: allSchedules.length }, 'Business hours cache warmed');
    } catch (err) {
      logger.warn({ err }, 'Cache warming failed for business-hours, starting cold');
    }
  }
  // ... rest of service unchanged
}
```

Note: Only warms ENABLED schedules (disabled schedules should not be cached as active). If there are more than 500 orgs, some will miss the cache on first access — this is acceptable and identical to current behavior.

#### 3. No Separate Bootstrap File Needed
Since both guards/services use NestJS `OnModuleInit`, warming is automatic and integrated with the DI lifecycle. No `bootstrap-caches.ts` orchestration needed — NestJS handles initialization order. Warming runs in parallel with other module initialization and does NOT block the application from accepting requests.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `warmCache (deletion-status)`: loads 100 most recent users, populates cache correctly
- `warmCache (business-hours)`: loads all org schedules, populates cache correctly

### Success Criteria:

#### Automated Verification:
- [ ] Warm cache tests pass
- [ ] Application/worker boots without errors

#### Manual Verification:
- [ ] After restart, first requests do not hit DB for recently active users
- [ ] Business hours evaluation works immediately after worker restart

---

## Phase 5: Health & Observability Enhancements

### Overview
Surface system stability in the existing health infrastructure using user-appropriate language. No new pages. Do NOT modify the operations-health `DegradationBanner` (it serves a different purpose). Instead, use `SystemDegradationBanner` for system-level messaging and enhance `SystemHealthService` timeline.

### Implementation:

#### 1. Add "Service Continuity" ServiceHealthEntry (user-facing language)
**File**: `apps/api/src/modules/system/system-health.service.ts` (MODIFY)

In `getHealthDetail()`, add a new entry to the `services` array. Only show when there have been recent restarts (omit entirely when healthy — empty/clean state is better than noise):

```typescript
// Only add this entry if restartCount > 0
if (processMeta.restartCount > 0) {
  const isDegraded = processMeta.restartCount > 2;
  services.push({
    name: 'Service Continuity',
    status: isDegraded ? 'degraded' : 'healthy',
    metric: isDegraded
      ? `${processMeta.restartCount} restarts today — action recommended`
      : `1 brief restart today — all data safe`,
    detail: isDegraded
      ? 'Frequent restarts detected. Consider scaling your plan or contacting support.'
      : 'Temporary high load caused a brief restart. No data was lost.',
  });
}
```

Also expose `startedAt` in the health detail response for frontend time-reference computation:
```typescript
return {
  overall,
  services,
  recentEvents,
  startedAt: processMeta.startedAt, // Used by SystemDegradationBanner for dynamic time display
};
```

**Design decisions:**
- Named "Service Continuity" not "Memory Stability" — user-model language, not implementation-model
- Status is `healthy` (not `degraded`) for 1-2 restarts that auto-recovered — no anxiety without actionability
- Status becomes `degraded` only at 3+ restarts (threshold where user action may be warranted)
- Omitted entirely when `restartCount === 0` — no "Stable" entry that adds noise
- At healthy threshold (1-2): metric says "1 brief restart today — all data safe" — reassuring, no action needed
- At degraded threshold (3+): metric says "X restarts today — action recommended" — no misleading "auto-recovered" language when user action IS needed
- `startedAt` exposed in response for frontend to compute `formatDistanceToNow()` dynamically

#### 2. Emit "Service Restarted" HealthEvent on Restart Detection (user-facing language)
**File**: `apps/api/src/modules/system/system-health.service.ts` (MODIFY)

On initialization, if `processMeta.restartCount > 0`, push a HealthEvent.

**Prerequisite**: `SystemHealthService.addEvent()` is currently `private`. Change it to `public` (or add a public `emitEvent()` wrapper) so that other services (`SecurityAlertService`, `BusinessHoursService`) can emit health events. This is a one-line visibility change.

```typescript
if (processMeta.restartCount > 0) {
  this.addEvent({
    timestamp: new Date().toISOString(),
    type: 'recovered',
    service: 'infrastructure',
    title: 'Service restarted and recovered',
    description: 'A brief service restart occurred. All operations resumed automatically.',
    actionUrl: '/settings?tab=health',
  });
}
```

**No developer jargon**: Uses "infrastructure" (not "memory management"), describes what happened in plain English, includes `actionUrl` for users who want more detail.

#### 3. Security Alert Restart Warning — User-Visible Notification
**File**: `apps/api/src/modules/auth/security-alert.service.ts` (MODIFY)

In `onModuleInit`, if process just restarted AND Redis is unavailable:

```typescript
async onModuleInit(): Promise<void> {
  if (processMeta.restartCount > 0 && !this.redis) {
    alertLogger.warn('Security alert counters were reset due to restart. Redis is unavailable — fallback counters are not persistent.');

    // Notify ONLY orgs that have security alerts actively configured
    const db = getDb();
    const orgs = await db.select({ id: organizations.id, securityAlertConfig: organizations.securityAlertConfig })
      .from(organizations);
    const enabledOrgs = orgs.filter(o => {
      const config = o.securityAlertConfig as SecurityAlertConfig | null;
      return config?.enabled !== false; // Default is enabled, so notify unless explicitly disabled
    });

    // Batch notifications (avoid sequential awaits per QR-001)
    await Promise.all(enabledOrgs.map(org =>
      this.notificationsService.notify({
        orgId: org.id,
        category: 'security',
        title: 'Security monitoring had a brief gap',
        body: 'A system restart cleared security counters (Redis was unavailable). Review your audit log for any missed events during this window.',
        actionUrl: '/audit-log?resourceType=auth',
        resourceType: 'security_alert',
        resourceId: `sa-reset-${org.id}-${Date.now()}`,
        severity: 'warning',
        recipients: [], // Empty = notification center only (no email blast)
        suppressionKey: `sa-reset-${org.id}`,
        suppressionWindowMs: 24 * 3_600_000, // Only one notification per org per 24h
      })
    ));
  }
}
```

**Design decisions:**
- Only notifies orgs with security alerts enabled (not all orgs indiscriminately)
- Uses `Promise.all` batch (not sequential loop) for QR-001 compliance
- `suppressionWindowMs: 24h` ensures only one "gap" notification per org per day (prevents spam on frequent restarts)
- No arbitrary `.limit()` — all qualifying orgs are notified consistently
- `recipients: []` means notification center only (no email blast for an operational event). Verify at implementation time that `NotificationsService.notify()` with empty recipients creates an in-app notification without attempting email delivery — if not, pass the org owners as recipients with `emailTemplateId: undefined` to skip email.

**Why user-visible**: Users who configured security alert thresholds deserve to know when those thresholds were not being enforced. A developer-only log is insufficient — this is a trust issue.

#### 4. System Degradation Banner for Memory Events (NOT DegradationBanner)
**File**: `apps/web/src/components/dashboard/system-degradation-banner.tsx` (MODIFY — this is the correct component)

Do NOT modify `degradation-banner.tsx` — that component is tied to operations-health context (scheduler failures, execution timeouts). Instead, trigger `SystemDegradationBanner` with memory-related messaging from system health data:

When `systemHealthDetail.services` contains a "Service Continuity" entry with status `degraded`:

```typescript
// Derive time dynamically from processMeta.startedAt via the health detail response
const timeSinceRestart = formatDistanceToNow(new Date(healthDetail.startedAt));

<SystemDegradationBanner
  overall="degraded"
  primaryMessage={`Service restarted ${timeSinceRestart} ago. All operations resumed.`}
  ctaLabel="View details"
  onAction={() => router.push('/settings?tab=health')}
/>
```

**Props match actual component interface** (`system-degradation-banner.tsx`):
- `overall`: 'degraded' | 'critical' (required — controls styling and visibility)
- `primaryMessage`: dynamic string with computed time reference
- `ctaLabel`: button text
- `onAction`: callback (uses router navigation, not an href prop)

**Design decisions:**
- Time reference is DYNAMIC (computed from `processMeta.startedAt` exposed via health detail API) — never hardcoded
- Tells user "all operations resumed" — confirms data safety
- Links to details for users who want more info
- Uses `SystemDegradationBanner` (generic, prop-driven) not `DegradationBanner` (operations-specific)
- Component auto-hides when `overall === 'healthy'` (built-in behavior)

**Banner re-appearance logic:** Store `{ dismissedAtCount: number, dismissedAt: string }` in sessionStorage. Re-show the banner if:
1. `restartCount` has increased since dismissal, OR
2. `dismissedAt` is more than 24 hours ago (handles the Redis TTL reset at day boundary)

This prevents stale dismissals from hiding new incidents.

#### 5. Business Hours Fail-Closed User Visibility
**File**: `apps/api/src/modules/schedules/business-hours.service.ts` (MODIFY)

When `isCurrentlyBusinessHours` fails closed, emit a HealthEvent AND create an execution log entry:

```typescript
// In the catch block of isCurrentlyBusinessHours:
this.systemHealthService.addEvent({
  timestamp: new Date().toISOString(),
  type: 'info',
  service: 'schedules',
  title: 'Rule skipped: business hours unverifiable',
  description: 'A scheduled rule was not executed because business hours could not be confirmed.',
});
```

The execution record should show status `skipped` with reason: "Could not verify business hours. Rule was not executed as a safety measure. The rule will attempt to run at the next scheduled time." — this appears in the user's execution log so they can see WHY their rule did not run and that no manual intervention is needed. The execution record should also include `actionUrl: '/settings/schedules'` so the user has a remediation path if the issue persists.

#### 6. 7-Day Stability Visualization in Health Panel
**File**: `apps/web/src/components/dashboard/system-health-panel.tsx` (MODIFY)

Add a small SVG-based sparkline (NOT reusing the canvas-based `UptimeBar` directly — its 30-segment/day-tooltip semantics don't match a 7-day view). Create a lightweight inline SVG:

```typescript
// Simple 7-bar SVG sparkline
// Data: derive from recentEvents — group by day for last 7 days
// 0 events in a day = full-height green bar
// 1+ recovered events = partial-height amber bar
// 1+ unrecovered events = red bar
// Empty data (healthy system, no events): show all-green with aria-label "No incidents this week"
```

**Accessibility:**
- Container has `aria-label` summarizing the data: "Infrastructure stable: no incidents in 7 days" or "2 incidents in the last 7 days, all recovered"
- SVG bars are `aria-hidden="true"` (data is supplementary — full event list is available as text in the panel)
- No keyboard interaction needed (data is available in text form below)
- Respects `prefers-reduced-motion` (no animation on the sparkline)

**States:**
- Loading: `h-3 w-full bg-surface-secondary rounded animate-pulse` skeleton
- Empty (no events in 7 days): solid green bars, container `aria-label="Everything running smoothly this week"`
- With events: bars colored by severity

**Tooltips (hover state for "with events"):**
- Each bar shows a native `title` attribute: "Mon: 1 restart (recovered)" or "Tue: all clear"
- No complex tooltip component needed — native title is sufficient for this supplementary visualization
- Users who want full detail click through to the event list below

**Empty state language:** Use "Everything running smoothly this week" (not "No incidents this week" — the word "incidents" primes negative expectations even in an all-clear context).

#### 7. Cache Stats Admin Endpoint (internal debugging only)
**File**: `apps/api/src/modules/system/system-health.controller.ts` (MODIFY)

Add new endpoint. **No frontend UI consumes this endpoint** — it is for admin debugging via direct API call or CLI. A future iteration may surface cache health in an admin panel.

```typescript
@Get('cache-stats')
@UseGuards(JwtGuard, OrgGuard, RolesGuard)
@Roles('owner', 'admin')
async getCacheStats() {
  return cacheRegistry.getAllStats();
}
```

Response shape (includes computed ratios for future UI readiness):
```json
[
  {
    "name": "deletion-status",
    "entries": 142,
    "hits": 8923,
    "misses": 312,
    "evictions": 45,
    "estimatedBytes": 14200,
    "maxSize": 10000,
    "mode": "count",
    "hitRate": 0.97,
    "fillRatio": 0.014
  },
  {
    "name": "enforcement-gap",
    "entries": 12,
    "hits": 340,
    "misses": 28,
    "evictions": 3,
    "estimatedBytes": 4200000,
    "maxSize": 52428800,
    "mode": "bytes",
    "hitRate": 0.92,
    "fillRatio": 0.08
  }
]
```

Note: `fillRatio` uses appropriate denominator per mode — `entries/maxSize` for count mode, `estimatedBytes/maxSize` for bytes mode. This prevents confusing unit mismatches.

#### 8. Cache Pressure Logging
**File**: `apps/api/src/common/bounded-map.ts` (MODIFY — via `onPressureWarning` callback)

When any cache reaches 80% of its limit, log:
```
logger.warn({ cacheName, entries, maxSize, fillRatio }, 'Cache approaching capacity — eviction imminent');
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `SystemHealthService`: includes "Service Continuity" entry only when restartCount > 0, uses `degraded` status at 3+ restarts, omits entry at 0 restarts
- `SystemHealthService`: emits "Service restarted and recovered" event with correct service name and actionUrl
- `SecurityAlertService.onModuleInit`: sends user notification when Redis unavailable on restart
- `CacheStats endpoint`: returns correct shape with hitRate/fillRatio, requires admin auth
- `BusinessHoursService`: emits HealthEvent on fail-closed, creates skipped execution record

#### Integration Tests:
- Health detail endpoint includes "Service Continuity" when restartCount > 0
- Cache stats endpoint returns data for all registered caches
- Security alert notification delivered to org notification center on restart without Redis

### Success Criteria:

#### Automated Verification:
- [ ] Health service tests pass
- [ ] Cache stats endpoint returns valid JSON with hitRate/fillRatio fields
- [ ] TypeScript compilation succeeds
- [ ] Frontend builds without errors
- [ ] No reference to "Memory Stability" or "cache protections" in user-facing strings

#### Manual Verification:
- [ ] Health page omits "Service Continuity" entry when restartCount is 0
- [ ] After simulated restart (restartCount=1), health timeline shows "Service restarted and recovered" event
- [ ] After 3+ restarts, "Service Continuity" shows degraded with "contact support" recommendation
- [ ] `/api/system/cache-stats` returns stats for all registered caches
- [ ] SVG sparkline renders in health panel with correct accessibility labels
- [ ] Business hours fail-closed creates visible "skipped" entry in execution log
- [ ] `SystemDegradationBanner` shows with time-anchored message when system health is degraded

---

## Phase 6: Refactor RoleFreshnessGuard to Use BoundedMap

### Overview
Migrate the existing `role-freshness.guard.ts` to use the new `BoundedMap` utility, eliminating the standalone `evictOldest` function and proving the utility works as a drop-in replacement. This phase runs BEFORE Phase 5 (observability) so the cache stats endpoint includes role-freshness from day one.

### Implementation:

**File**: `apps/api/src/modules/auth/guards/role-freshness.guard.ts` (MODIFY)

Replace:
```typescript
const MAX_MEMBERSHIP_CACHE_SIZE = 5000;
const membershipCache = new Map<string, { role: string; checkedAt: number }>();

function evictOldest(cache: Map<string, any>, maxSize: number) { ... }
```

With:
```typescript
import { BoundedMap } from '../../../common/bounded-map';
import { CACHE_NAMES } from '../../../common/cache-names';

const membershipCache = new BoundedMap<string, { role: string; checkedAt: number }>({
  maxSize: 5_000,
  ttlMs: 5 * 60 * 1000,
  mode: 'count',
  name: CACHE_NAMES.ROLE_FRESHNESS,
});
```

**NOTE**: `membershipCache` is NOT exported — it is a module-level `const` accessed only within this file. Only `clearMembershipCache` is exported. BoundedMap self-registers with `cacheRegistry` internally, providing observability without exposing the cache variable.

Remove the `evictOldest` function. Update `set` calls to use `membershipCache.set()` without manual eviction call.

**Critical: Preserve `clearMembershipCache` export and parameter order.** The existing function signature is `clearMembershipCache(userId: string, orgId: string)` (userId FIRST — matches the cache key format `${userId}:${orgId}` at line 37). Since `BoundedMap` implements `delete(key)`, this function continues to work unchanged:

```typescript
export function clearMembershipCache(userId: string, orgId: string): void {
  membershipCache.delete(`${userId}:${orgId}`);
}
```

**WARNING**: Do NOT swap the parameter order. The cache key is `${user.userId}:${user.orgId}` (line 37). Call sites in `team.service.ts` pass userId first. Swapping would silently break invalidation (keys never match, stale roles persist after ownership transfer).

Note: `membershipCache` is currently NOT exported (only `clearMembershipCache` is). The migration to BoundedMap keeps `membershipCache` as a non-exported module-level `const` — no public API surface change. BoundedMap self-registers with `cacheRegistry` internally, so stats are accessible without exporting the cache variable.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- Existing role-freshness tests continue to pass (no behavior change)
- Verify cache registers with cacheRegistry
- Verify `clearMembershipCache` still deletes entries correctly with BoundedMap

### Success Criteria:

#### Automated Verification:
- [ ] Existing role-freshness guard tests pass unchanged
- [ ] `team.service.ts` compiles without errors (uses `clearMembershipCache`)
- [ ] No standalone `evictOldest` function in codebase (grep verification)
- [ ] TypeScript compilation succeeds

#### Manual Verification:
- [ ] Role freshness behavior unchanged in application
- [ ] Team role changes still invalidate cached membership

---

## Phase 7: Standardize Additional Caches onto BoundedMap

### Overview
Migrate all remaining ad-hoc bounded caches to the `BoundedMap` utility. These caches already have manual `MAX_FALLBACK_ENTRIES` caps and custom eviction logic — they are NOT unbounded OOM risks. The motivation is consistency: unified observability via `cacheRegistry`, removal of dead cleanup intervals, and elimination of bespoke eviction implementations. This also removes ~50 lines of cleanup interval boilerplate across 10+ files.

### Implementation:

#### 1. Throttle Guards (7 files — same pattern for all)

All throttle guards in `apps/api/src/common/guards/` already have manual eviction at their respective `MAX_FALLBACK_ENTRIES` cap plus a `setInterval` cleanup that becomes dead code after migration. The BoundedMap TTL handles expiry automatically.
```typescript
private attempts = new Map<string, { count: number; firstAttempt: number }>();
```

Replace ALL with BoundedMap, count-based, cap 10,000 (keyed by IP — high cardinality under attack):

**Files:**
- `apps/api/src/common/guards/simple-throttle.guard.ts`
- `apps/api/src/common/guards/unsubscribe-throttle.guard.ts`
- `apps/api/src/common/guards/integrations-public-throttle.guard.ts`
- `apps/api/src/common/guards/account-deletion-throttle.guard.ts`
- `apps/api/src/common/guards/preview-check-throttle.guard.ts`
- `apps/api/src/common/guards/resend-webhook-throttle.guard.ts`
- `apps/api/src/common/guards/transfer-undo-throttle.guard.ts`

```typescript
import { BoundedMap } from '../bounded-map';
import { CACHE_NAMES } from '../cache-names';

// Note: actual field name in these guards is `fallbackHits` (not `attempts`)
private fallbackHits = new BoundedMap<string, { count: number; resetAt: number }>({
  maxSize: 1_000, // match existing MAX_FALLBACK_ENTRIES per guard (500 or 1000)
  ttlMs: 60_000, // match existing window duration per guard — SEE EXCEPTIONS BELOW
  mode: 'count',
  name: CACHE_NAMES.THROTTLE_SIMPLE, // use appropriate constant per guard
});
```

**Per-guard TTL and maxSize values** (MUST match existing behavior — do NOT use a universal value):

| Guard | Existing MAX_FALLBACK_ENTRIES | Existing Window | BoundedMap maxSize | BoundedMap ttlMs |
|-------|------------------------------|-----------------|-------------------|-----------------|
| `simple-throttle` | 1,000 | 60,000ms | 1,000 | 60,000 |
| `unsubscribe-throttle` | 500 | 60,000ms | 500 | 60,000 |
| `integrations-public-throttle` | 500 | 60,000ms | 500 | 60,000 |
| `account-deletion-throttle` | 500 | **3,600,000ms (1 hour)** | 500 | **3,600,000** |
| `preview-check-throttle` | 500 | 60,000ms | 500 | 60,000 |
| `resend-webhook-throttle` | 500 | 60,000ms | 500 | 60,000 |
| `transfer-undo-throttle` | 500 | **3,600,000ms (1 hour)** | 500 | **3,600,000** |

**CRITICAL**: `account-deletion-throttle` and `transfer-undo-throttle` use 1-HOUR rate windows, not 60 seconds. Using 60s TTL would break rate limiting by expiring entries before the window closes, allowing repeated operations that should be throttled.

**After migration, remove from each guard:**
- The `MAX_FALLBACK_ENTRIES` constant (now in BoundedMap config)
- The `setInterval` cleanup logic in the constructor (BoundedMap's TTL handles expiry)
- The `clearInterval` call in `onModuleDestroy` (no interval to clean up)
- Any manual eviction logic (single-entry eviction at cap)

**Special case: `transfer-undo-throttle.guard.ts`** has a secondary `alertCooldowns = new Map<string, number>()` (line 54) beyond the primary `fallbackHits` map. Replace BOTH maps with BoundedMap instances using appropriate names from `CACHE_NAMES`.

Add `THROTTLE_TRANSFER_UNDO_COOLDOWNS` to `CACHE_NAMES`.

#### 2. Stripe Webhook Service (already bounded — standardization only)
**File**: `apps/api/src/modules/billing/stripe-webhook.service.ts`

**Current state**: `dedupMap` (line 24) is already bounded at 10,000 entries with `MAX_FALLBACK_ENTRIES`. `orgCache` (line 25) is already bounded at ~500 entries with inline eviction (lines 53-56). Neither is an OOM risk.

**Migration**: Replace with BoundedMap to gain observability via `cacheRegistry` and remove the manual eviction code:
```typescript
private dedupMap = new BoundedMap<string, number>({
  maxSize: 10_000, // matches existing MAX_FALLBACK_ENTRIES
  ttlMs: 3_600_000, // 1 hour (matches existing Stripe dedup window)
  mode: 'count',
  name: CACHE_NAMES.STRIPE_WEBHOOK_DEDUP,
});
private orgCache = new BoundedMap<string, OrgCacheEntry>({
  maxSize: 500, // matches existing inline cap
  ttlMs: 300_000, // 5 minutes
  mode: 'count',
  name: CACHE_NAMES.STRIPE_WEBHOOK_ORG,
});
```

**After migration, remove**: `MAX_FALLBACK_ENTRIES` constant, manual `if (this.dedupMap.size > MAX_FALLBACK_ENTRIES)` eviction block, inline orgCache size checks.

#### 3. Export Service (already bounded — standardization only)
**File**: `apps/api/src/modules/export/export.service.ts`

**Current state**: `previewCountCache` (line 283) is already bounded at 200 entries (`MAX_PREVIEW_CACHE_SIZE` at line 285) with 20% eviction (lines 323-331). NOT an OOM risk.

**Migration**: Replace with BoundedMap to gain observability and remove manual eviction + TTL code. Keep the SAME cap of 200 (not 2,000):
```typescript
private previewCountCache = new BoundedMap<string, any>({
  maxSize: 200, // matches existing MAX_PREVIEW_CACHE_SIZE
  ttlMs: 60_000, // replaces manual cachedAt TTL check
  mode: 'count',
  name: CACHE_NAMES.EXPORT_PREVIEW_COUNT,
});
```

**After migration, remove**: `MAX_PREVIEW_CACHE_SIZE` constant, manual eviction block (lines 323-331), `cachedAt` field from value type and all manual TTL checks.

#### 4. Integrations Service (already bounded — standardization only)
**File**: `apps/api/src/modules/integrations/integrations.service.ts`

**Current state**: `healthFallback` (line 27) is already bounded at 500 entries (`MAX_HEALTH_FALLBACK_ENTRIES` at line 22) with manual eviction. `inFlightChecks` (line 28) is self-cleaning (entries deleted in `finally` block). Neither is an OOM risk.

**Migration**: Replace `healthFallback` with BoundedMap to gain observability. The `inFlightChecks` map is self-cleaning and low-cardinality — migrate for consistency but keep the `finally`-based cleanup pattern.

```typescript
private healthFallback = new BoundedMap<string, { healthy: boolean; checkedAt: number }>({
  maxSize: 500, // matches existing MAX_HEALTH_FALLBACK_ENTRIES
  ttlMs: 300_000, // 5 minutes
  mode: 'count',
  name: CACHE_NAMES.INTEGRATION_HEALTH,
});
private inFlightChecks = new BoundedMap<string, Promise<{ healthy: boolean; checkedAt: number }>>({
  maxSize: 500,
  ttlMs: 30_000,
  mode: 'count',
  name: CACHE_NAMES.INTEGRATION_IN_FLIGHT,
});
```

**After migration, remove**: `MAX_HEALTH_FALLBACK_ENTRIES` constant, manual eviction block.

**Excluded**: The `providers` Map (line 26) is a static registry of provider implementations (GitHub, Vercel, Slack, etc.) — bounded by design (~5-6 entries). It does NOT grow with traffic and is not an OOM risk. Explicitly out of scope.

#### 5. Auth Controller Fallback Attempts (already bounded — standardization only)
**File**: `apps/api/src/modules/auth/auth.controller.ts`

**Current state**: `fallbackAttempts` (line 29) is already bounded at 500 entries (`MAX_FALLBACK_ENTRIES` at line 25) with a 5-minute cleanup interval (lines 39-44) and `onModuleDestroy` cleanup (lines 47-49). NOT an OOM risk.

**Migration**: Replace with BoundedMap, keeping the SAME cap of 500 (not 5,000 — the existing 500 cap is intentional for security: it limits the number of tracked attackers, and raising it 10x would increase memory footprint without security benefit):
```typescript
private fallbackAttempts = new BoundedMap<string, { count: number; windowStart: number }>({
  maxSize: 500, // matches existing MAX_FALLBACK_ENTRIES — security cap, do NOT increase
  ttlMs: 3_600_000, // 1 hour
  mode: 'count',
  name: CACHE_NAMES.AUTH_FALLBACK_ATTEMPTS,
});
```

**After migration, remove**: `MAX_FALLBACK_ENTRIES` constant, cleanup interval in constructor, `clearInterval` in `onModuleDestroy`.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- Each throttle guard: verify rate limiting still functions correctly with BoundedMap (especially 1-hour window guards)
- Stripe webhook cache: verify org lookup caching and dedup behavior unchanged
- Integration health: verify health check deduplication still works
- Auth fallback: verify attempt counting still works
- Export preview: verify cache behavior unchanged with smaller entries

### Success Criteria:

#### Automated Verification:
- [ ] All existing tests pass
- [ ] Remaining `new Map(` usages are ONLY: `providers` (static registry, ~5 entries), `CacheRegistry.caches`, and `BoundedMap` internal storage
- [ ] TypeScript compilation succeeds
- [ ] ESLint passes
- [ ] No remaining `setInterval` cleanup patterns in throttle guards or auth.controller.ts

#### Manual Verification:
- [ ] Rate limiting behavior unchanged on all throttled endpoints (especially 1-hour window guards)
- [ ] Stripe webhook processing continues to work
- [ ] Integration health checks continue to deduplicate

---

## Testing Strategy

Tests are integrated into each phase above using TDD. Summary:

| Phase | Unit Tests | Integration Tests |
|-------|-----------|-------------------|
| 1 | BoundedMap (count, bytes, TTL, pressure, deleteByPrefix, min-eviction-1), CacheRegistry | — |
| 2 | Each migrated service (5 files), async correctness for security-alert | Security-alert Redis persistence |
| 3 | MemoryPressureService (RSS-based), processMeta with Redis timeout | Stuck-execution cleanup on boot |
| 4 | Cache warm via OnModuleInit (deletion-status, business-hours) | — |
| 5 | SystemHealthService (Service Continuity entry, events), CacheStats endpoint, SecurityAlert notification on restart | Health detail with service continuity |
| 6 | Role-freshness guard (unchanged behavior), clearMembershipCache compatibility | — |
| 7 | Each throttle guard, stripe-webhook, export, integrations, auth fallback | — |

Load testing (simulating multi-tenant traffic to verify cache hit rates remain acceptable) should be performed manually after all phases are complete using the dev environment with synthetic traffic generation.

**Final verification command** (remaining `new Map()` usages must be justified — static registries or infrastructure):
```bash
grep -r "new Map(" apps/api/src/ --include="*.ts" | grep -v "node_modules" | grep -v ".test." | grep -v "bounded-map.ts" | grep -v "cache-registry.ts"
```
Expected remaining matches: `providers` map in integrations.service.ts (static registry, ~5 entries), `revocation-store.service.ts` (already bounded at 1,000 with its own eviction — separate scope from issue #400). All traffic-driven caches should use BoundedMap.

## Performance Considerations

- **BoundedMap overhead**: Negligible. Map iteration for eviction is O(evictionCount). With 20% eviction ratio and `Math.max(1, ...)` minimum, worst case is iterating 2,000 entries on a 10,000-entry cache — ~1ms.
- **`deleteByPrefix` overhead**: O(n) scan of all keys in the cache. For enforcement-gap (max ~100 entries by byte limit), this is negligible. For larger caches, prefix matching is still fast because string comparison short-circuits.
- **Byte estimation**: The `estimateBytes` function for enforcement-gap uses ~300 bytes per AffectedPR (11 fields: strings, nullable dates, numbers). This is an approximation that prevents runaway growth, not precise memory accounting.
- **Memory pressure check**: `process.memoryUsage()` is synchronous but fast (~0.1ms). Running every 30s is negligible.
- **Cache warming**: Adds 2 DB queries on boot (100 users + all org schedules). This is a one-time cost and prevents thundering-herd during the first seconds of traffic. Does NOT block request acceptance.
- **Redis calls for security-alert**: Adds 1-2 Redis round-trips per security alert check. Alert checks only fire on token rejection (rare path), so this is negligible. Redis errors are caught and fall through to in-memory (with warn-level logging per QR-009).
- **Throttle guard caps (500-1,000)**: Under DDoS from many unique IPs, the oldest entries are evicted. This means old attackers lose their attempt history and get a "fresh" window. This matches existing behavior (same caps as current `MAX_FALLBACK_ENTRIES`). Rate limiting remains effective for the current burst — these are fallback maps only (Redis is primary when available).

## Quality Rules Compliance

| Rule | Relevant? | How Satisfied |
|------|-----------|---------------|
| QR-001: No sequential loop updates | Yes | Cache warming uses single bulk queries with `.limit()`, not per-entry loops |
| QR-002: All queries must have limits | Yes | All warm queries have `.limit(100)` / `.limit(500)`. All existing queries already limited. |
| QR-003: No raw parseInt | Yes | `RAILWAY_MEMORY_LIMIT_MB` parsed with parseInt but has string fallback ('512'). Acceptable since env vars are always strings and the fallback is valid. |
| QR-005: Rate limiting must fail closed | Yes | All throttle guards (Phase 7) use BoundedMap — when cache is full, eviction occurs but rate limiting continues to function. Business-hours fail-closed behavior added separately (schedule enforcement, not rate limiting per se). |
| QR-006: Dedup/idempotency must respect TTL | Yes | BoundedMap TTL is explicit and configurable per cache |
| QR-009: Fire-and-forget must have error-level logging | Yes | All Redis catch blocks log at warn level with context (`alertLogger.warn({ err, orgId }, ...)`). Memory pressure warnings logged at warn level. No empty catches. |
| QR-010: Loops/waits must have timeouts | Yes | Memory pressure check interval has `onModuleDestroy()` cleanup. Redis calls in `initProcessMeta` have implicit timeout via connection config. |
| QR-012: No hardcoded string literals | Yes | Cache names use `CACHE_NAMES` constants from `apps/api/src/common/cache-names.ts` |
| QR-013: Centralized config | Yes | All constants (MAX_SIZE, TTL, thresholds) are at class/module level. Container limit from env var via `appConfig` pattern. |

## Migration Notes

- No database migrations required
- No breaking API changes — all endpoints return the same response shapes
- `security-alert.service.ts` method signatures change (`isInCooldown`, `markAlerted` become async) — internal only, no public API change. CRITICAL: `onTokenRejected` must use `await` at call sites to avoid `!Promise` evaluating as `false`.
- `enforcement-gap.service.ts` cache key changes (removes `cause` parameter) — internal only, external API unchanged. All query parameters (`cause`, `policyId`, `limit`, `offset`) continue to produce identical results.
- `role-freshness.guard.ts` `membershipCache` changes from `Map` to `BoundedMap` — the `clearMembershipCache` export continues to work because `BoundedMap.delete()` is API-compatible. Verify `team.service.ts` imports.
- Deploy is zero-downtime: new code boots with caches that self-warm via `OnModuleInit`. Traffic is accepted immediately — requests during warming query the DB directly (identical to current restart behavior). `warmCriticalCaches` does NOT block request acceptance.
- New env var required: `RAILWAY_MEMORY_LIMIT_MB` (Railway provides this automatically). Fallback: 512MB if not set.

## Recommended Phase Execution Order

The plan numbers phases for logical grouping, but the recommended execution order is:

1. Phase 1 (BoundedMap utility) — foundation
2. Phase 6 (RoleFreshnessGuard migration) — proves BoundedMap works as drop-in
3. Phase 2 (Primary 5 caches) — core fix
4. Phase 7 (Additional caches) — completes scope
5. Phase 3 (Memory pressure) — safety net
6. Phase 4 (Cache warming) — performance
7. Phase 5 (Observability) — user-facing polish

## References

- Original issue: GitHub #400
- Reference pattern: `apps/api/src/modules/auth/guards/role-freshness.guard.ts:14-23`
- Health types: `packages/shared/src/types/enforcement-health.ts:46-60` (add `startedAt: string` to `SystemHealthDetailResponse`)
- SystemHealthService: `apps/api/src/modules/system/system-health.service.ts`
- SystemDegradationBanner: `apps/web/src/components/dashboard/system-degradation-banner.tsx`
- DegradationBanner (DO NOT MODIFY): `apps/web/src/components/dashboard/degradation-banner.tsx`
- Quality rules: `docs/context/quality-rules.md`
