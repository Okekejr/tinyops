## AI Context Summary

- **Purpose**: Configure database connection pooling, add DB health probes, implement DB operation retry logic, classify connection errors for frontend auto-retry, and add observability
- **Use When**: Implementing issue #279 — database connection pool resilience
- **Key Components**: packages/db, apps/api exception-filter, health controllers, apps/web error handling (useApiCall + usePoll), @tinyops/shared error codes
- **Critical Dependencies**: postgres.js v3.4.9 driver, Drizzle ORM, @tinyops/shared types, NestJS exception filter, Sonner toast system
- **Common Patterns**: Exponential backoff (audit-writer.service.ts), Redis-primary-with-fallback (redis-state-store.ts), ErrorCode classification (exception-filter.ts), StatusPulse component
- **Related Files**: packages/db/src/index.ts, apps/api/src/common/exception-filter.ts, apps/api/src/health.controller.ts, apps/api/src/modules/system/system-health.controller.ts, packages/shared/src/constants/error-codes.ts, apps/web/src/hooks/use-api-call.ts, apps/web/src/hooks/use-poll.ts, apps/web/src/components/ui/status-pulse.tsx

# Database Connection Pool Resilience — Implementation Plan

## Skills To Be Used

- **manage-tests**: Phases 1, 2, 3, 4 for unit and integration tests

## Overview

The database client (`packages/db/src/index.ts`) initializes two postgres.js instances with zero pool configuration, risking connection exhaustion under load. The health endpoints don't probe the database, so monitoring can't detect failures. When connections exhaust, raw postgres errors bubble as generic `INTERNAL_ERROR` — the frontend's existing retry button (triggered by `'retry'` action) requires manual user interaction, but these transient errors should auto-recover without user effort.

This plan configures pooling, adds health probes, wraps critical DB operations with retry logic, classifies connection errors distinctly for automatic frontend retry, and adds pool observability.

## Current State Analysis

### Key Discoveries:

- `packages/db/src/index.ts:18` — `postgres(connectionString)` with no explicit options. postgres.js v3.4.9 defaults: `max: 10`, `idle_timeout: null`, `max_lifetime: function returning random 30-60min`, `connect_timeout: 30`
- `packages/db/src/index.ts:29` — `rawClient` is a **second** unconfigured pool (same issue, doubles connection usage)
- `apps/api/src/health.controller.ts:8-19` — `/health` returns process info only, no DB probe
- `apps/api/src/modules/system/system-health.controller.ts:17-26` — `/api/system/health` checks Redis only
- `apps/api/src/common/exception-filter.ts:66-68` — raw `Error` instances get generic `INTERNAL_ERROR`. The branch only logs; does not set status/code/message for transient DB errors
- `packages/shared/src/constants/error-codes.ts:11` — `SERVICE_UNAVAILABLE` code exists
- `packages/shared/src/constants/error-actions.ts:24` — `SERVICE_UNAVAILABLE` maps to `'retry'` (shows manual retry button in toast)
- `apps/web/src/lib/format-error.ts:48` — `SERVICE_UNAVAILABLE` message: `'Service temporarily unavailable. Try again.'`
- `apps/web/src/hooks/use-api-call.ts` — No auto-retry logic. Only shows a toast with a manual "Retry" button via `showErrorToast`
- `apps/web/src/hooks/use-poll.ts` — Has exponential backoff on errors, `refresh()` method, `isStale`/`isWarning` flags. No `connection-retry` listener.
- `apps/web/src/components/providers/connection-status-provider.tsx:89-91` — `retry()` only increments `manualRetries` counter; does NOT trigger any network request
- `apps/web/src/components/ui/status-pulse.tsx` — Existing component with `'active' | 'warning' | 'critical' | 'inactive'` statuses
- postgres.js v3.4.9 internals:
  - `connections` array is closure-local (NOT exposed on sql object)
  - `options.onclose(connectionId)` is the only public lifecycle callback
  - No `onopen`/`onconnect` callback exposed
  - Default `max_lifetime` is a FUNCTION: `() => 60 * (30 + Math.random() * 30)` (30-60 min with jitter). Passing a static number removes jitter. Passing `null` DISABLES recycling entirely (`!null === true` in the timer function, so it becomes a no-op). Must OMIT the key to preserve the default.
  - Connection errors emit codes: `CONNECT_TIMEOUT`, `CONNECTION_CLOSED`, `CONNECTION_DESTROYED`. There is NO `CONNECTION_CLOSED_UNSTARTED` variant.
  - `CONNECTION_CLOSED` fires both when a query is mid-flight AND when idle connections close (no way to distinguish from the error alone)

### Frontend Already Has:

- `ApiError` class with recoverable flag, requestId, error code
- `showErrorToast()` with retry actions (manual button, not auto)
- `formatError()` handling `SERVICE_UNAVAILABLE` → "Service temporarily unavailable. Try again."
- `ConnectionStatusProvider` with degraded (3 failures) / disconnected (5 failures) thresholds
- `ConnectionBanner` with animated UI + manual retry button (but retry button is decorative — only increments counter, triggers no request)
- `usePoll()` with exponential backoff on errors, `refresh()` method, stale/warning detection
- `getErrorAction()` mapping `SERVICE_UNAVAILABLE` → `'retry'` (manual retry button)
- Connection listener in `api-client.ts` that reports all 5xx as failures to `ConnectionStatusProvider`
- `SHOW_DEBOUNCE_MS = 10_000` before connection banner appears
- `StatusPulse` component with active/warning/critical/inactive states

### What's Missing:

1. Pool configuration on both DB clients (explicit limits + idle timeout)
2. DB probe in health endpoints (neither public nor authenticated)
3. Backend classification of postgres connection errors as `SERVICE_UNAVAILABLE` (503)
4. Retry wrapper for transient DB failures (connection-level errors only)
5. Change `SERVICE_UNAVAILABLE` from `'retry'` (manual) to `'auto_retry'` (automatic) in error-actions
6. Frontend auto-retry in `useApiCall` with proper state management, unmount guards, abort controller, and idempotency awareness
7. `usePoll` wired to `connection-retry` event (primary dashboard data uses `usePoll`, not `useApiCall`)
8. Connection banner `retry()` wired to trigger actual health check + refetch
9. Pool utilization tracking (peak-based since instantaneous is nearly always zero)

## What We're NOT Doing

- Switching to a dedicated connection pooler (PgBouncer) — overkill for current scale
- Adding a full APM/metrics system (Prometheus, Datadog) — future work
- Changing the postgres.js driver or Drizzle ORM
- Building a standalone infrastructure monitoring dashboard
- Adding WebSocket-based real-time health streaming
- Retrying `CONNECTION_CLOSED` errors (ambiguous — query may have executed)
- Retrying non-idempotent write operations automatically

## Implementation Approach

Layered: fix the pool first (immediate reliability), add detection (health probes), add resilience (retry + error classification), then close the loop with frontend auto-retry. Each phase is independently shippable.

**Railway Connection Limit**: Before implementation, confirm the plan's PostgreSQL connection limit. Assume a conservative `max: 10` per pool (20 total across both pools) until confirmed.

---

## Phase 1: Pool Configuration + Health Probes

### Overview
Configure both postgres.js clients with production pool settings and add database connectivity probes to both health endpoints. Health probes include a timeout with cleanup and a cache to prevent cascading failures.

### Implementation:

#### 1. Configure Pool Options
**File**: `packages/db/src/index.ts`
**Changes**: Add pool configuration to both `client` and `rawClient`. Omit `max_lifetime` entirely (preserves the built-in jitter function; passing `null` would disable it). Track peak concurrent queries for observability.

```typescript
import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import * as schema from './schema';

export * from './schema';
export { whereActive } from './helpers/soft-delete';

const connectionString = process.env.DATABASE_URL;

const POOL_MAX = 10;

let peakConcurrentQueries = 0;
let activeConcurrentQueries = 0;

const POOL_CONFIG: Parameters<typeof postgres>[1] = {
  max: POOL_MAX,
  idle_timeout: 20,
  // Do NOT pass max_lifetime — omitting it preserves the default jitter function.
  // Passing null would DISABLE recycling entirely (null is falsy, timer becomes no-op).
  connect_timeout: 10,
};

let db: ReturnType<typeof drizzle<typeof schema>>;
let rawClient: ReturnType<typeof postgres>;

export function getDb() {
  if (!db) {
    if (!connectionString) {
      throw new Error('DATABASE_URL environment variable is required');
    }
    const client = postgres(connectionString, POOL_CONFIG);
    db = drizzle(client, { schema });
  }
  return db;
}

export function getRawClient() {
  if (!rawClient) {
    if (!connectionString) {
      throw new Error('DATABASE_URL environment variable is required');
    }
    rawClient = postgres(connectionString, POOL_CONFIG);
  }
  return rawClient;
}

export function trackQueryStart() {
  activeConcurrentQueries++;
  if (activeConcurrentQueries > peakConcurrentQueries) {
    peakConcurrentQueries = activeConcurrentQueries;
  }
}

export function trackQueryEnd() {
  activeConcurrentQueries = Math.max(0, activeConcurrentQueries - 1);
}

export function getPoolStats() {
  return {
    maxPerPool: POOL_MAX,
    totalMax: POOL_MAX * 2,
    activeConcurrentQueries,
    peakConcurrentQueries,
  };
}

export function resetPeakStats() {
  peakConcurrentQueries = activeConcurrentQueries;
}

export type Database = ReturnType<typeof getDb>;
```

**Pool sizing rationale**: `max: 10` per pool × 2 pools = 20 total. Railway's hobby plan allows ~25 connections, pro plan allows ~100. Using 10 leaves headroom for migrations, admin access, and Railway's own probes. `max_lifetime` is intentionally OMITTED (not set to `null`) — this preserves the postgres.js default jitter function (`60 * (30 + Math.random() * 30)`, giving each connection a random lifetime of 30-60 minutes). Setting `null` would DISABLE the timer entirely because `!null === true` in the timer function. `idle_timeout: 20` recycles idle connections — this is the **primary fix** for the reported issue, since the default `idle_timeout: null` means connections live forever after opening. `connect_timeout: 10` is reduced from default 30 because a 30-second hang is unacceptable for user-initiated actions.

**What `max: 10` actually changes**: postgres.js already defaults to `max: 10`. Setting it explicitly is a documentation/intentionality choice, not a behavioral change. The REAL behavioral fixes are `idle_timeout: 20` (prevents connection accumulation — the root cause of the leak) and `connect_timeout: 10` (faster failure detection).

**Queue behavior**: When all 10 connections are busy, postgres.js queues new queries indefinitely (no queue timeout exists in the library). The `connect_timeout` only applies to NEW TCP connections, not queued queries waiting for a free pooled connection. This is a known limitation — for this codebase's scale, the retry wrapper (Phase 2) and error classification (Phase 3) provide adequate user-facing feedback when the queue gets long enough to trigger `CONNECT_TIMEOUT` on reconnection attempts.

**Note on `activeQueries` vs pool connections**: `activeConcurrentQueries` counts in-flight queries at the application layer, not actual pool connections. This can exceed `POOL_MAX` if queries are queued. The peak metric is more useful for capacity planning than the instantaneous count (which is nearly always 0-1 for fast queries).

#### 2. Add DB Probe to Public Health Endpoint (with timeout + cleanup + cache)
**File**: `apps/api/src/health.controller.ts`
**Changes**: Import `getDb`, add `SELECT 1` probe with 3-second timeout (with proper cleanup to avoid unhandled rejections) and 5-second cache

```typescript
import { Controller, Get } from '@nestjs/common';
import { Public } from './modules/auth/decorators/public.decorator';
import { getDb } from '@tinyops/db';
import { sql } from 'drizzle-orm';
import type { ComponentHealth } from '@tinyops/shared';

let cachedDbStatus: { status: ComponentHealth; checkedAt: number } | null = null;
const HEALTH_CACHE_TTL_MS = 5_000;
const DB_PROBE_TIMEOUT_MS = 3_000;

@Controller()
export class HealthController {
  @Public()
  @Get('health')
  async health() {
    const dbStatus = await this.probeDatabase();

    return {
      status: dbStatus === 'unavailable' ? 'degraded' : 'ok',
      timestamp: new Date().toISOString(),
      version: process.env.npm_package_version ?? '0.1.0',
      uptime: process.uptime(),
      memory: {
        rss: Math.round(process.memoryUsage().rss / 1024 / 1024),
        heap: Math.round(process.memoryUsage().heapUsed / 1024 / 1024),
      },
      database: dbStatus,
    };
  }

  private async probeDatabase(): Promise<ComponentHealth> {
    if (cachedDbStatus && Date.now() - cachedDbStatus.checkedAt < HEALTH_CACHE_TTL_MS) {
      return cachedDbStatus.status;
    }

    let status: ComponentHealth;
    const start = Date.now();
    let timeout: ReturnType<typeof setTimeout>;

    try {
      await Promise.race([
        getDb().execute(sql`SELECT 1`),
        new Promise<never>((_, reject) => {
          timeout = setTimeout(() => reject(new Error('DB probe timeout')), DB_PROBE_TIMEOUT_MS);
        }),
      ]);
      status = Date.now() - start > 1000 ? 'degraded' : 'healthy';
    } catch {
      status = 'unavailable';
    } finally {
      clearTimeout(timeout!);
    }

    cachedDbStatus = { status, checkedAt: Date.now() };
    return status;
  }
}
```

#### 3. Add DB Probe to System Health Endpoint
**File**: `apps/api/src/modules/system/system-health.controller.ts`
**Changes**: Add `checkDatabase()` with same timeout/cleanup pattern; include pool stats

```typescript
import { Controller, Get, Inject, Query, Req, UseGuards } from '@nestjs/common';
import type IORedis from 'ioredis';
import { JwtGuard, type AuthenticatedRequest } from '../auth/guards/jwt.guard';
import { OrgGuard } from '../auth/guards/org.guard';
import { WebhookRateLimiter } from '../webhooks/webhook-rate-limiter';
import { WebhookDeliveriesService } from '../webhooks/webhook-deliveries.service';
import type { SystemHealthResponse, ComponentHealth, WebhookHealthStats } from '@tinyops/shared';
import { getDb, getPoolStats } from '@tinyops/db';
import { sql } from 'drizzle-orm';

const DB_PROBE_TIMEOUT_MS = 3_000;

@Controller('api/system')
export class SystemHealthController {
  constructor(
    @Inject('REDIS') private readonly redis: IORedis | null,
    private readonly rateLimiter: WebhookRateLimiter,
    private readonly deliveriesService: WebhookDeliveriesService,
  ) {}

  @Get('health')
  @UseGuards(JwtGuard, OrgGuard)
  async getHealth(): Promise<SystemHealthResponse> {
    const [redisStatus, dbStatus] = await Promise.all([
      this.checkRedis(),
      this.checkDatabase(),
    ]);

    const poolStats = getPoolStats();

    return {
      redis: redisStatus,
      queue: redisStatus,
      database: dbStatus,
      pool: {
        maxPerPool: poolStats.maxPerPool,
        totalMax: poolStats.totalMax,
        peakConcurrentQueries: poolStats.peakConcurrentQueries,
      },
      rateLimiter: this.rateLimiter.getMode(),
      timestamp: new Date().toISOString(),
    };
  }

  @Get('webhook-health-stats')
  @UseGuards(JwtGuard, OrgGuard)
  async getWebhookHealthStats(
    @Req() req: AuthenticatedRequest,
    @Query('period') period?: string,
  ): Promise<WebhookHealthStats> {
    const validPeriod = ['24h', '7d', '30d'].includes(period ?? '') ? period as '24h' | '7d' | '30d' : '7d';
    return this.deliveriesService.getHealthStats(req.user.orgId, validPeriod);
  }

  private async checkRedis(): Promise<ComponentHealth> {
    if (!this.redis) return 'unavailable';
    try {
      await this.redis.ping();
      return 'healthy';
    } catch {
      return 'degraded';
    }
  }

  private async checkDatabase(): Promise<ComponentHealth> {
    const start = Date.now();
    let timeout: ReturnType<typeof setTimeout>;
    try {
      await Promise.race([
        getDb().execute(sql`SELECT 1`),
        new Promise<never>((_, reject) => {
          timeout = setTimeout(() => reject(new Error('DB probe timeout')), DB_PROBE_TIMEOUT_MS);
        }),
      ]);
      return Date.now() - start > 1000 ? 'degraded' : 'healthy';
    } catch {
      return 'unavailable';
    } finally {
      clearTimeout(timeout!);
    }
  }
}
```

#### 4. Update Shared Types
**File**: `packages/shared/src/types/system-health.ts`
**Changes**: Add optional `database` and `pool` fields. Optional to avoid breaking existing test mocks.

```typescript
export type ComponentHealth = 'healthy' | 'degraded' | 'unavailable';
export type RateLimitMode = 'redis' | 'memory-fallback';

export interface PoolHealth {
  maxPerPool: number;
  totalMax: number;
  peakConcurrentQueries: number;
}

export interface SystemHealthResponse {
  redis: ComponentHealth;
  queue: ComponentHealth;
  database?: ComponentHealth;
  pool?: PoolHealth;
  rateLimiter: RateLimitMode;
  timestamp: string;
}

export interface RateLimitStatusResponse {
  ruleId: string;
  mode: RateLimitMode;
  limit: number;
  current: number | null;
  remaining: number | null;
  resetsAt: string | null;
}
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- **Pool config**: Verify `POOL_CONFIG.max === 10`, `idle_timeout === 20`, `connect_timeout === 10`, and `max_lifetime` is NOT present in the object (omitted to preserve default jitter function)
- **trackQueryStart/End**: Increment/decrement correctly; peak tracks maximum; never goes below 0
- **Health controller**: Test `probeDatabase()` returns 'healthy' (<1s), 'degraded' (>1s), 'unavailable' (throws)
- **Health controller cache**: Second call within 5s returns cached result without executing DB query
- **Health controller timeout**: DB probe that takes >3s returns 'unavailable' (timeout fires, cleanup runs)
- **Health controller cleanup**: `clearTimeout` is called in both success and failure paths (no leaked timers)
- **System health controller**: `checkDatabase()` independently tested

#### Integration Tests:
- **GET /health**: Returns `database: 'healthy'` with real DB connection
- **GET /api/system/health**: Returns `database` and `pool` fields alongside `redis` and `queue`

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/db build` passes
- [ ] `pnpm --filter @tinyops/api build` passes
- [ ] `pnpm --filter @tinyops/shared build` passes
- [ ] Type checking passes (`pnpm typecheck`)
- [ ] Unit tests for health controllers pass
- [ ] Health probe timeout test passes (mock slow DB)
- [ ] No unhandled rejection warnings in test output

#### Manual Verification:
- [ ] Deploy to preview — `/health` shows `database: healthy`
- [ ] `/health` responds within 3 seconds even if DB is slow (timeout + cleanup works)
- [ ] Rapid polling of `/health` doesn't flood DB (cache works — only one query per 5s)
- [ ] Kill DB connection temporarily — `/health` shows `database: unavailable`, overall status: `degraded`

---

## Phase 2: Database Operation Retry Wrapper

### Overview
Create a reusable retry utility for transient database failures. ONLY retries connection-level errors where we can be CERTAIN the query never executed. Specifically: PostgreSQL error codes for connection establishment failures plus `CONNECT_TIMEOUT` from postgres.js. Does NOT retry `CONNECTION_CLOSED` (ambiguous — query may have been mid-flight).

### Implementation:

#### 1. Create DB Retry Utility
**File**: `apps/api/src/common/utils/db-retry.ts` (new file)
**Changes**: Exponential backoff wrapper with conservative transient error classification

```typescript
interface RetryOptions {
  maxAttempts?: number;
  baseDelayMs?: number;
  context?: string;
  logger?: { warn: (...args: unknown[]) => void };
}

// PostgreSQL error codes for connection-level failures (query NEVER reached the database)
const CONNECTION_ERROR_CODES = new Set([
  '53300', // too_many_connections
  '57P03', // cannot_connect_now
  '08006', // connection_failure
  '08001', // sqlclient_unable_to_establish_sqlconnection
  '08004', // sqlserver_rejected_establishment_of_sqlconnection
]);

// postgres.js specific: CONNECT_TIMEOUT fires when pool cannot acquire a connection
// CONNECTION_DESTROYED fires when query is sent to a terminated connection (pre-execution)
const POSTGRES_JS_RETRYABLE = ['CONNECT_TIMEOUT', 'CONNECTION_DESTROYED'] as const;

// Message patterns that indicate connection could not be established (pre-query)
const PRE_CONNECTION_MESSAGES = [
  'connection refused',
  'too many clients',
  'connection terminated unexpectedly',
] as const;

export function isTransientDbError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;

  const code = (error as { code?: string }).code;
  if (code && CONNECTION_ERROR_CODES.has(code)) return true;

  // postgres.js sets error.code = 'CONNECT_TIMEOUT' | 'CONNECTION_DESTROYED' (more robust than message matching)
  if (code && (POSTGRES_JS_RETRYABLE as readonly string[]).includes(code)) return true;

  // Fallback: check message for pre-connection failure patterns
  const lower = error.message.toLowerCase();
  for (const pattern of PRE_CONNECTION_MESSAGES) {
    if (lower.includes(pattern)) return true;
  }

  return false;
}

export async function withDbRetry<T>(
  operation: () => Promise<T>,
  options: RetryOptions = {},
): Promise<T> {
  const {
    maxAttempts = 3,
    baseDelayMs = 500,
    context = 'db-operation',
    logger: log,
  } = options;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await operation();
    } catch (error) {
      const isTransient = isTransientDbError(error);

      if (attempt === maxAttempts || !isTransient) {
        throw error;
      }

      const delay = Math.min(baseDelayMs * Math.pow(2, attempt - 1), 5000);
      log?.warn(
        { err: error, attempt, maxAttempts, delay, context },
        'Transient DB connection error, retrying',
      );
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }
  throw new Error('Unreachable');
}
```

**Safety rationale — what we do NOT retry**:
- `CONNECTION_CLOSED`: This fires when a connection drops. If a query was in-flight, the database may have processed it. Retrying could duplicate writes. We exclude it entirely.
- Bare "timeout" string matches: Too broad. A query returning a column named "timeout" in an error message would false-positive.
- `idle timeout`: Normal lifecycle — postgres.js handles reconnection transparently. Not an error the application should see.

**What we DO retry (all are pre-query failures)**:
- PostgreSQL error codes `53300`, `57P03`, `08006`, `08001`, `08004`: Server rejected the connection attempt
- `CONNECT_TIMEOUT`: Pool couldn't acquire a connection within `connect_timeout` seconds
- `CONNECTION_DESTROYED`: Query was sent to an already-terminated connection (never executed)
- `connection refused` / `too many clients`: Network-level connection failures

**Logger is optional**: Defaults to no logging if not provided. This decouples the utility from the API app's logger and makes it portable to other packages if needed.

#### 2. Integrate Query Tracking
**File**: `apps/api/src/common/utils/db-retry.ts`
**Addition**: Tracked wrapper for observability

```typescript
import { trackQueryStart, trackQueryEnd } from '@tinyops/db';

export async function withTrackedDbRetry<T>(
  operation: () => Promise<T>,
  options: RetryOptions = {},
): Promise<T> {
  trackQueryStart();
  try {
    return await withDbRetry(operation, options);
  } finally {
    trackQueryEnd();
  }
}
```

#### 3. Apply to Read Paths Only
**Strategy**: Apply `withTrackedDbRetry` to high-traffic READ operations. Write operations are NOT wrapped because even with conservative error classification, the retry wrapper is designed for reads.

Priority services:
- Dashboard data fetches (high traffic, read-only)
- Policy list/detail queries (read-only)
- PR scan status queries (read-only, high frequency polling)
- Organization/team member lookups (read-only)
- Notification count queries (polled every 15s)

Writes are NOT wrapped. If a write fails with a transient error, it bubbles to the exception filter (Phase 3) which returns 503, and the frontend shows a manual retry button (not auto-retry, since writes have `idempotent: false`).

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- **isTransientDbError()**:
  - Returns `true` for each code in `CONNECTION_ERROR_CODES`
  - Returns `true` for `CONNECT_TIMEOUT` message
  - Returns `true` for `CONNECTION_DESTROYED` message
  - Returns `true` for `'connection refused'` and `'too many clients'` messages
  - Returns `false` for `CONNECTION_CLOSED` (ambiguous, excluded)
  - Returns `false` for generic `Error('timeout')` (bare "timeout" NOT matched)
  - Returns `false` for constraint violations (code `23505`)
  - Returns `false` for syntax errors
  - Returns `false` for non-Error values
  - Returns `false` for `Error('idle timeout')` (normal lifecycle)
- **withDbRetry()**:
  - Succeeds first attempt → returns immediately, no retry
  - Transient error attempt 1, success attempt 2 → retries once
  - Non-transient error → throws immediately without retry
  - All attempts fail → throws final error after maxAttempts
  - Respects `maxAttempts` option
  - Exponential backoff: 500ms, 1000ms, 2000ms... capped at 5000ms (mock timers)
  - Optional logger: called on retry when provided, no error when omitted
- **withTrackedDbRetry()**: Calls `trackQueryStart`/`trackQueryEnd` correctly on both success and error

#### Integration Tests:
- **Service with retry**: Mock `CONNECT_TIMEOUT` on first call, success on second → operation succeeds

### Success Criteria:

#### Automated Verification:
- [ ] Unit tests pass with 100% branch coverage on `isTransientDbError`
- [ ] `CONNECTION_CLOSED` is explicitly tested as NOT retryable
- [ ] Type checking passes
- [ ] No regression in existing service tests

#### Manual Verification:
- [ ] Simulate connection blip — retried read operations succeed transparently
- [ ] Constraint violations throw immediately without retry
- [ ] Logger output shows attempt count and context on retry

---

## Phase 3: Error Classification + Frontend Auto-Retry

### Overview
When retries are exhausted and the DB is genuinely unavailable, classify the error as `SERVICE_UNAVAILABLE` (503). Upgrade frontend from manual retry to automatic retry with: abort controller for in-flight requests, unmount cleanup, idempotency-aware behavior, staggered retry on connection-retry event, and coordinated toast/banner system.

### Implementation:

#### 1. Classify Connection Errors in Exception Filter
**File**: `apps/api/src/common/exception-filter.ts`
**Changes**: Detect transient DB errors and map to `SERVICE_UNAVAILABLE`

```typescript
import { isTransientDbError } from './utils/db-retry';

// Replace the existing `else if (exception instanceof Error)` branch (lines 66-68):
} else if (exception instanceof Error) {
  if (isTransientDbError(exception)) {
    status = HttpStatus.SERVICE_UNAVAILABLE;
    message = 'Service temporarily unavailable. Please try again in a moment.';
    code = 'SERVICE_UNAVAILABLE';
    recoverable = true;
    logger.warn({ err: exception, path: request.url, requestId }, 'Transient DB error surfaced to client');
  } else {
    logger.error({ err: exception, path: request.url, requestId }, 'Unhandled exception');
  }
}
```

**Logging distinction**: `logger.warn` for transient (expected under load, actionable via capacity planning). `logger.error` for truly unexpected errors.

#### 2. Update Error Action Mapping
**File**: `packages/shared/src/constants/error-actions.ts`
**Changes**: Change `SERVICE_UNAVAILABLE` from `'retry'` (manual button) to `'auto_retry'` (automatic)

```typescript
SERVICE_UNAVAILABLE: 'auto_retry',
```

**Existing test**: Update `apps/web/src/lib/error-actions.test.ts` to expect `'auto_retry'` for `SERVICE_UNAVAILABLE`.

#### 3. Frontend: Auto-Retry in useApiCall with Full State Management
**File**: `apps/web/src/hooks/use-api-call.ts`
**Changes**: Complete rewrite with abort controller, unmount guard, idempotency flag (defaulting to FALSE for safety), staggered connection-retry, and coordinated toast suppression.

```typescript
'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { showErrorToast } from '@/lib/error-toast';
import { getErrorAction } from '@/lib/error-actions';
import { ApiError } from '@/lib/api-client';
import { useConnectionStatus } from '@/components/providers/connection-status-provider';
import { toast } from 'sonner';

type ErrorMode = 'toast' | 'inline';

interface UseApiCallOptions<T> {
  onError?: ErrorMode;
  retryable?: boolean;
  idempotent?: boolean;
  fallback?: T;
  enabled?: boolean;
}

interface UseApiCallResult<T> {
  data: T | null;
  loading: boolean;
  error: unknown;
  retrying: boolean;
  retryCount: number;
  retry: () => Promise<void>;
  setData: React.Dispatch<React.SetStateAction<T | null>>;
}

const MAX_AUTO_RETRIES = 3;
const AUTO_RETRY_TOAST_ID = 'auto-retry-global';

export function useApiCall<T>(
  fn: () => Promise<T>,
  options: UseApiCallOptions<T> = {},
): UseApiCallResult<T> {
  const { onError = 'toast', retryable = true, idempotent = false, fallback, enabled = true } = options;
  const [data, setData] = useState<T | null>(fallback ?? null);
  const [loading, setLoading] = useState(enabled);
  const [error, setError] = useState<unknown>(null);
  const [retrying, setRetrying] = useState(false);
  const [retryCount, setRetryCount] = useState(0);

  const fnRef = useRef(fn);
  fnRef.current = fn;
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;
  const retryableRef = useRef(retryable);
  retryableRef.current = retryable;
  const idempotentRef = useRef(idempotent);
  idempotentRef.current = idempotent;
  const connectionStatusRef = useRef<'connected' | 'degraded' | 'disconnected'>('connected');
  const executeRef = useRef<() => Promise<void>>();
  const mountedRef = useRef(true);
  const retryTimerRef = useRef<ReturnType<typeof setTimeout>>();
  const abortRef = useRef<AbortController | null>(null);
  const retryCountRef = useRef(0);
  const isRetryingRef = useRef(false);

  const { status: connectionStatus } = useConnectionStatus();
  connectionStatusRef.current = connectionStatus;

  const execute = useCallback(async () => {
    if (!mountedRef.current) return;

    // Abort any in-flight request before starting a new one
    abortRef.current?.abort();
    abortRef.current = new AbortController();

    // Reset retry tracking at the START of a fresh execution (not a retry)
    if (!isRetryingRef.current) {
      retryCountRef.current = 0;
      setRetryCount(0);
    }

    setLoading(true);
    setError(null);

    try {
      const result = await fnRef.current();
      if (!mountedRef.current) return;
      setData(result);

      // Show recovery confirmation if we were retrying
      if (isRetryingRef.current) {
        toast.success('Done. Connection recovered.', {
          id: AUTO_RETRY_TOAST_ID,
          duration: 2000,
        });
        isRetryingRef.current = false;
        retryCountRef.current = 0;
        setRetryCount(0);
        setRetrying(false);
      }
    } catch (e) {
      if (!mountedRef.current) return;
      // Ignore aborted requests (we aborted intentionally)
      if (e instanceof DOMException && e.name === 'AbortError') return;

      const action = e instanceof ApiError ? getErrorAction(e) : 'retry';
      const canAutoRetry = action === 'auto_retry'
        && idempotentRef.current
        && retryCountRef.current < MAX_AUTO_RETRIES;

      if (canAutoRetry) {
        retryCountRef.current++;
        isRetryingRef.current = true;
        setRetryCount(retryCountRef.current);
        setRetrying(true);

        // Show updating toast (single shared ID to prevent spam from multiple hooks)
        if (connectionStatusRef.current === 'connected') {
          toast.loading(`Reconnecting... (attempt ${retryCountRef.current}/${MAX_AUTO_RETRIES})`, {
            id: AUTO_RETRY_TOAST_ID,
            description: 'Retrying automatically.',
          });
        }

        const delay = Math.min(1000 * Math.pow(2, retryCountRef.current - 1), 5000);
        retryTimerRef.current = setTimeout(() => {
          if (mountedRef.current) void executeRef.current?.();
        }, delay);
        return; // Don't set error state during auto-retry
      }

      // Auto-retry exhausted or not applicable
      setError(e);
      setRetrying(false);
      isRetryingRef.current = false;

      if (retryCountRef.current > 0) {
        // Final failure after retries
        toast.error('Could not complete request', {
          id: AUTO_RETRY_TOAST_ID,
          description: 'The service is temporarily unavailable.',
          action: retryableRef.current
            ? { label: 'Retry now', onClick: () => void executeRef.current?.() }
            : undefined,
          duration: 30_000,
        });
        retryCountRef.current = 0;
        setRetryCount(0);
      } else if (onErrorRef.current === 'toast') {
        showErrorToast(e, retryableRef.current
          ? { onRetry: () => void executeRef.current?.() }
          : undefined);
      }
    } finally {
      if (mountedRef.current) setLoading(false);
    }
  }, []); // No dependencies — all values read from refs
  executeRef.current = execute;

  // Cleanup on unmount
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      clearTimeout(retryTimerRef.current);
      abortRef.current?.abort();
    };
  }, []);

  // Initial execution + cleanup retries when disabled
  useEffect(() => {
    if (enabled) {
      void execute();
    } else {
      // Cancel any in-progress retry when hook is disabled
      clearTimeout(retryTimerRef.current);
      abortRef.current?.abort();
      isRetryingRef.current = false;
      retryCountRef.current = 0;
      setRetrying(false);
      setRetryCount(0);
    }
  }, [enabled, execute]);

  // Listen for connection-retry event (staggered to prevent thundering herd)
  useEffect(() => {
    const handler = () => {
      // Only retry hooks that are in an error state
      if (error === null && !isRetryingRef.current) return;
      // Stagger: random delay 0-2000ms to prevent all hooks firing at once
      const stagger = Math.random() * 2000;
      retryCountRef.current = 0;
      isRetryingRef.current = false;
      setRetryCount(0);
      setRetrying(false);
      setTimeout(() => {
        if (mountedRef.current) void executeRef.current?.();
      }, stagger);
    };
    window.addEventListener('connection-retry', handler);
    return () => window.removeEventListener('connection-retry', handler);
  }, [error]);

  return { data, loading, error, retrying, retryCount, retry: execute, setData };
}
```

**Key design decisions**:
- **`idempotent` defaults to `false`** (safe default). Call sites that are data-fetching must opt in with `idempotent: true`. This prevents future developers from accidentally auto-retrying mutations.
- **Shared toast ID** (`AUTO_RETRY_TOAST_ID`): When multiple hooks retry simultaneously, they all update the same toast instead of creating separate ones. Prevents toast spam.
- **AbortController**: Before each `execute()`, the previous in-flight request is aborted. Prevents stale responses from races.
- **`isRetryingRef`**: Separate from `retryCountRef` to track whether the current call is part of a retry cycle. Reset at the start of fresh executions.
- **`connectionStatusRef`**: Read from a ref (not a dependency), so `execute` has a stable reference and doesn't trigger re-fetches on connection status changes.
- **No `connectionStatus` in useCallback deps**: The `execute` function has an empty dependency array (`[]`). All values are read from refs. This prevents unwanted re-execution when connection status transitions.
- **Staggered connection-retry**: Random 0-2s delay prevents all hooks from hitting the server simultaneously. Only hooks in error state respond.
- **Final-failure toast duration: 30 seconds** (not Infinity): Prevents persistent clutter on route changes. Long enough for user to see and act.
- **AbortError handling**: Aborted requests are silently ignored (we triggered the abort intentionally).

#### 4. Wire `usePoll` to Connection-Retry Event
**File**: `apps/web/src/hooks/use-poll.ts`
**Changes**: Add a separate `useEffect` for `connection-retry` with its own lifecycle guard (cannot reference `cancelled` from the polling effect since it's a different scope)

```typescript
// Add as a NEW useEffect in usePoll (separate from the polling effect):
useEffect(() => {
  if (!enabled) return;
  let active = true;
  let staggerTimer: ReturnType<typeof setTimeout>;

  const handler = () => {
    const stagger = Math.random() * 2000;
    staggerTimer = setTimeout(() => {
      if (active) void execute();
    }, stagger);
  };

  window.addEventListener('connection-retry', handler);
  return () => {
    active = false;
    clearTimeout(staggerTimer);
    window.removeEventListener('connection-retry', handler);
  };
}, [enabled, execute]);
```

This ensures dashboard pages (which use `usePoll` for live data) also respond to the banner's retry button. Uses its own `active` guard and cleans up the stagger timer on unmount.

#### 5. Wire Connection Banner Retry to Dispatch Event
**File**: `apps/web/src/components/providers/connection-status-provider.tsx`
**Changes**: Make `retry()` dispatch `connection-retry` event

```typescript
const retry = useCallback(() => {
  setState((prev) => ({ ...prev, manualRetries: prev.manualRetries + 1 }));
  window.dispatchEvent(new CustomEvent('connection-retry'));
}, []);
```

#### 6. Add Cancel Action to Retry Toast
When auto-retry is in progress, the user should be able to abort:

```typescript
// In the toast.loading call (step 3), add a cancel action:
toast.loading(`Reconnecting... (attempt ${retryCountRef.current}/${MAX_AUTO_RETRIES})`, {
  id: AUTO_RETRY_TOAST_ID,
  description: 'Retrying automatically.',
  action: {
    label: 'Cancel',
    onClick: () => {
      clearTimeout(retryTimerRef.current);
      abortRef.current?.abort();
      isRetryingRef.current = false;
      retryCountRef.current = 0;
      setRetryCount(0);
      setRetrying(false);
      toast.dismiss(AUTO_RETRY_TOAST_ID);
    },
  },
});
```

This gives users an escape hatch from the 31.5s worst-case wait.

#### 7. Update formatError (no lying about retry state)
**File**: `apps/web/src/lib/format-error.ts`
**Changes**: Keep message generic — the hook handles contextual messaging

```typescript
SERVICE_UNAVAILABLE: () => ({ message: 'Service temporarily unavailable. Please try again in a moment.' }),
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- **Exception filter**: Transient DB error → 503 + `SERVICE_UNAVAILABLE` + `recoverable: true` + `logger.warn`
- **Exception filter**: Non-transient `Error` → 500 + `INTERNAL_ERROR` + `logger.error`
- **Error actions**: `SERVICE_UNAVAILABLE` → `'auto_retry'` (update existing test)
- **useApiCall auto-retry**:
  - `auto_retry` action + `idempotent: true` → retries up to 3 times
  - `auto_retry` action + `idempotent: false` (default) → shows manual retry toast, no auto-retry
  - Retry succeeds on attempt 2 → `retrying` becomes false, success toast shown with shared ID
  - All retries fail → error state set, toast with "Retry now" button (30s duration, not infinite)
  - Component unmounts during retry → timer cleared, abort fired, no state updates
  - AbortError from aborted request → silently ignored
  - Multiple hooks retrying → all share `AUTO_RETRY_TOAST_ID` (single updating toast)
  - `connection-retry` event → only hooks in error state respond, with random stagger delay
  - `connection-retry` event → hooks NOT in error state ignore it
  - Cancel action in toast → clears timer, aborts request, resets state
- **usePoll connection-retry**: Event triggers immediate `execute()` with stagger

#### Integration Tests:
- **Full flow**: Simulate DB unavailable → API returns 503 → frontend auto-retries (with `idempotent: true`) → DB recovers → success toast

### Success Criteria:

#### Automated Verification:
- [ ] Exception filter tests pass
- [ ] Shared package builds
- [ ] `useApiCall` tests pass (all scenarios including abort, stagger, cancel)
- [ ] `usePoll` tests pass (connection-retry listener)
- [ ] `error-actions.test.ts` updated and passing
- [ ] Type checking passes across all packages
- [ ] No `act()` warnings in test output

#### Manual Verification:
- [ ] Trigger connection exhaustion → "Reconnecting... (attempt 1/3)" toast appears
- [ ] Retry succeeds → "Done. Connection recovered." toast (2s auto-dismiss)
- [ ] All retries fail → "Could not complete request" toast with "Retry now" (30s duration)
- [ ] Click "Cancel" during retry → retrying stops, toast dismisses
- [ ] Navigate away during retry → no zombie toasts or console warnings
- [ ] Connection banner "Retry" → dashboard data refetches (usePoll hooks respond)
- [ ] Connection banner "Retry" → staggered requests (not all at once, check network tab)
- [ ] Non-idempotent mutation → shows manual retry button only, no auto-retry
- [ ] Multiple simultaneous failures → single updating toast (not spam)
- [ ] When connection banner is visible → per-request toasts suppressed
- [ ] Screen reader: VoiceOver announces toast updates

---

## Phase 4: Observability + Admin Health Display

### Overview
Display database health and peak pool utilization in the admin settings system health section. Use the existing `StatusPulse` component. Include stale-data indicator and a proactive degradation hint for non-admin users (mounted in the dashboard layout near `ConnectionBanner`).

### Implementation:

#### 1. Display Database + Pool Health in Admin Settings
**File**: Find the system health display in the settings area.
**Changes**: Add database status row with `StatusPulse` mapping, peak queries, and explanatory text for degraded state.

```tsx
import { StatusPulse } from '@/components/ui/status-pulse';
import { cn } from '@/lib/utils';
import type { ComponentHealth } from '@tinyops/shared';

const healthToPulseStatus: Record<ComponentHealth, 'active' | 'warning' | 'critical' | 'inactive'> = {
  healthy: 'active',
  degraded: 'warning',
  unavailable: 'critical',
};

// In the health display section:

{/* Database */}
{health.database && (
  <div className="flex items-center justify-between">
    <span className="text-sm text-content-secondary">Database</span>
    <div className="flex items-center gap-2">
      <StatusPulse status={healthToPulseStatus[health.database]} />
      <span className="text-sm capitalize">{health.database}</span>
      {health.database === 'degraded' && (
        <span className="text-2xs text-content-tertiary">(responding slowly)</span>
      )}
    </div>
  </div>
)}

{/* Connection Pool (peak-based — more useful than instantaneous) */}
{health.pool && (
  <div className="flex items-center justify-between">
    <span className="text-sm text-content-secondary">Peak Concurrent Queries</span>
    <div className="flex items-center gap-2">
      <span className="text-sm tabular-nums">
        {health.pool.peakConcurrentQueries}/{health.pool.totalMax}
      </span>
      <div className="h-1.5 w-16 rounded-full bg-surface-secondary overflow-hidden">
        <div
          className={cn(
            'h-full rounded-full transition-all duration-500',
            health.pool.peakConcurrentQueries / health.pool.totalMax > 0.8 ? 'bg-danger' :
            health.pool.peakConcurrentQueries / health.pool.totalMax > 0.6 ? 'bg-warning' : 'bg-success'
          )}
          style={{ width: `${Math.min((health.pool.peakConcurrentQueries / health.pool.totalMax) * 100, 100)}%` }}
        />
      </div>
    </div>
  </div>
)}

{/* Stale data indicator */}
{isStale && (
  <div className="text-2xs text-warning mt-2">
    Health data may be outdated — could not reach the server
  </div>
)}
```

**Label says "Peak Concurrent Queries"** (not "Pool Utilization") to accurately represent what the counter measures. Includes note that peakConcurrentQueries can exceed totalMax when queries are queued.

#### 2. Proactive Degradation Indicator for All Users
**File**: `apps/web/src/app/(dashboard)/layout.tsx` (or the layout component that wraps `ConnectionBanner`)
**Changes**: Add a sibling component near `ConnectionBanner` that shows when DB is degraded but connection status is still `connected`

```tsx
// New component: apps/web/src/components/dashboard/degradation-hint.tsx
'use client';

import { useState } from 'react';
import { StatusPulse } from '@/components/ui/status-pulse';
import { useConnectionStatus } from '@/components/providers/connection-status-provider';

interface DegradationHintProps {
  databaseStatus?: 'healthy' | 'degraded' | 'unavailable';
}

export function DegradationHint({ databaseStatus }: DegradationHintProps) {
  const { status: connectionStatus } = useConnectionStatus();
  const [dismissed, setDismissed] = useState(false);

  if (dismissed) return null;
  if (connectionStatus !== 'connected') return null;
  if (databaseStatus !== 'degraded') return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="flex items-center justify-between gap-2 px-3 py-1.5 text-2xs text-content-tertiary bg-surface-secondary/50 rounded-md"
    >
      <div className="flex items-center gap-1.5">
        <StatusPulse status="warning" size="sm" />
        <span>System is slower than usual</span>
      </div>
      <button
        onClick={() => setDismissed(true)}
        className="text-content-tertiary hover:text-content-secondary transition-colors"
        aria-label="Dismiss"
      >
        ×
      </button>
    </div>
  );
}
```

**Mounting point**: Rendered in `(dashboard)/layout.tsx` below the `ConnectionBanner`, receiving `databaseStatus` from the system health poll that already runs in the layout. Dismissible per-session via local state (reappears on next degradation episode since `dismissed` resets on remount).

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- **Health display**: Renders database status with correct `StatusPulse` mapping for each ComponentHealth value
- **Health display**: Peak bar renders correct width and color at 0%, 50%, 70%, 90% of totalMax
- **Health display**: "degraded" shows "(responding slowly)" helper text
- **Health display**: Stale indicator appears when `isStale` is true
- **DegradationHint**: Renders when `database === 'degraded'` AND `connectionStatus === 'connected'`
- **DegradationHint**: Does NOT render when connection is degraded/disconnected (banner takes over)
- **DegradationHint**: Dismiss button hides the indicator
- **DegradationHint**: Has `role="status"` and `aria-live="polite"` for accessibility

#### Integration Tests:
- **GET /api/system/health**: Returns `pool.peakConcurrentQueries` in response
- **Frontend**: Health section shows database row and peak bar with real data

### Success Criteria:

#### Automated Verification:
- [ ] Shared types build with optional fields
- [ ] System health endpoint returns pool stats
- [ ] `StatusPulse` mapping covers all `ComponentHealth` values
- [ ] `DegradationHint` component tests pass
- [ ] Type checking passes

#### Manual Verification:
- [ ] Admin settings → system health shows "Database: healthy" with green pulse
- [ ] Peak queries counter reflects activity after making several requests
- [ ] Bar turns amber >60%, red >80%
- [ ] "degraded" state shows "(responding slowly)" text
- [ ] Non-admin sees "System is slower than usual" when DB is degraded
- [ ] Dismiss button hides the indicator; reappears on page navigation
- [ ] Stale data indicator appears when health poll fails
- [ ] Screen reader announces degradation hint

---

## Testing Strategy

Tests are integrated into each phase above (TDD). Summary:

| Phase | Unit Tests | Integration Tests |
|-------|-----------|-------------------|
| 1 | Pool config values, health probe (healthy/degraded/unavailable), timeout cleanup, cache TTL | `/health` and `/api/system/health` with real DB |
| 2 | `isTransientDbError()` (all codes + messages + excluded patterns), `withDbRetry()` (behavior, timing, caps, optional logger) | Service retry under simulated connection failure |
| 3 | Exception filter (transient→503, generic→500, log levels), error actions, `useApiCall` (auto-retry, abort, unmount, idempotency, stagger, cancel, shared toast ID), `usePoll` (connection-retry listener) | Full-stack 503 → retry → success |
| 4 | Health display (StatusPulse mapping, bar colors, stale indicator), DegradationHint (render conditions, dismiss, accessibility) | Health endpoint response shape, UI display |

## Performance Considerations

- **Pool config**: Zero performance cost. `max_lifetime` is omitted (not passed), which preserves the default jitter function (30-60min random per connection). `idle_timeout: 20` adds connection recycling that was previously absent.
- **Health probe cache**: Limits DB probe to once per 5 seconds. `clearTimeout` in finally block prevents timer leaks.
- **Health probe timeout**: 3-second ceiling. Prevents health endpoint from blocking when DB is slow.
- **Retry wrapper**: Zero overhead on happy path. On retry: 500ms-5s delay only during failures.
- **`connect_timeout: 10`**: Reduced from default 30. Worst-case wait per attempt: 10s. Total worst-case for 3 auto-retries: 10s + 1s + 10s + 2s + 10s = 33s. The cancel button in the retry toast gives users an escape from this wait.
- **Query tracking counters**: Simple increment/decrement in a single-threaded Node.js event loop. Negligible cost. Not atomic in the multi-process sense, but correct for single-container Railway deployment.
- **Connection-retry stagger**: Random 0-2s delay per hook prevents request storm after banner retry. Under 10 active hooks, requests spread over 2 seconds.
- **AbortController per request**: Ensures only one in-flight request per hook. Prevents stale response races during retry.
- **Shared toast ID**: All auto-retry hooks update the same toast. Prevents N toasts from N failing hooks.

## Migration Notes

- No database schema changes
- No data migration
- Shared types: new optional fields `database?` and `pool?` — backwards compatible
- `SERVICE_UNAVAILABLE` action: `'retry'` → `'auto_retry'`. For hooks with `idempotent: false` (the default), behavior is unchanged (manual retry button). Only hooks that explicitly opt in with `idempotent: true` get auto-retry.
- `useApiCall` return type gains `retrying: boolean` and `retryCount: number`. Non-breaking additions.
- `usePoll` gains `connection-retry` event listener. Invisible to consumers of the hook.
- **Existing `useApiCall` call sites**: Must add `idempotent: true` if they are read-only and want auto-retry. Without this, they get the same manual-retry behavior as today. This is intentional — safe default. As part of Phase 3, sweep all existing `useApiCall` call sites and add `idempotent: true` to read-only fetches (this is what enables the user-facing benefit).
- **Existing `error-actions.test.ts`**: Update to expect `'auto_retry'` for `SERVICE_UNAVAILABLE`. Add explicit test case in `apps/web/src/lib/error-actions.test.ts`.
- Railway: Verify PostgreSQL connection limit before deploy. If ≤30, reduce `POOL_MAX` to 8. If ≥100, can safely increase to 15.
- Public `/health` becomes async — verify external monitors handle up to 3s response time (only on first call after cache expires with slow DB).

## References

- Original issue: GitHub issue #279
- postgres.js v3.4.9 source: defaults at `src/index.js:447-454`; `onclose` option at line 493; `max_lifetime` jitter function at lines 515-517; connection error codes at `src/connection.js:453,457`
- Retry pattern source: `apps/api/src/common/services/audit-writer.service.ts:20-51`
- Redis fallback pattern: `apps/api/src/common/redis-state-store.ts`
- Shared error types: `packages/shared/src/constants/error-codes.ts`
- Error action mapping: `packages/shared/src/constants/error-actions.ts:24` (currently `'retry'`)
- Frontend error handling: `apps/web/src/lib/format-error.ts:48`
- Frontend API hook: `apps/web/src/hooks/use-api-call.ts`
- Frontend poll hook: `apps/web/src/hooks/use-poll.ts` (exposes `refresh`, `isStale`, `isWarning`)
- Connection monitoring: `apps/web/src/components/providers/connection-status-provider.tsx`
- Connection banner: `apps/web/src/components/dashboard/connection-banner.tsx`
- Status display component: `apps/web/src/components/ui/status-pulse.tsx`
- Exception filter: `apps/api/src/common/exception-filter.ts:66-68`
