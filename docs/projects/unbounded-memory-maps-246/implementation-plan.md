## AI Context Summary

- **Purpose**: Fix three unbounded in-memory data structures (passwordAttempts, healthCache, processedEvents) by migrating to Redis-backed storage with bounded fallbacks
- **Use When**: Implementing issue #246 fixes for memory leaks and multi-instance consistency
- **Key Components**: StripeWebhookService, AuthController, IntegrationsService, ConnectedCard, HealthDetail, BillingTab
- **Critical Dependencies**: Redis via `@Inject('REDIS')` (IORedis | null), existing patterns in PolicyWebhookService and SlugCheckThrottleGuard
- **Common Patterns**: Redis primary with bounded in-memory fallback, `@Inject('REDIS')` DI, OnModuleDestroy cleanup, atomic SET NX for dedup
- **Related Files**: `apps/api/src/modules/billing/stripe-webhook.service.ts`, `apps/api/src/modules/auth/auth.controller.ts`, `apps/api/src/modules/integrations/integrations.service.ts`

# Fix Unbounded In-Memory Maps (#246) Implementation Plan

## Skills To Be Used

- **manage-tests**: Use when implementing tests in Phases 1, 2, 3

## Overview

Three in-memory Map/Set structures grow without bounds, causing memory leaks and multi-instance inconsistency. All three are migrated to Redis-backed storage using proven patterns already in the codebase, with bounded in-memory fallbacks and fail-safe behavior. UX improvements surface health freshness and billing sync status to users.

## Current State Analysis

### Key Discoveries:

- **`stripe-webhook.service.ts:6`** — Module-scoped `processedEvents` Set with broken eviction. `Array.from(processedEvents).slice(0, 5000)` deletes entries without time awareness; recent event IDs can be evicted, allowing duplicate webhook processing (double charges).
- **`auth.controller.ts:45`** — Instance-scoped `passwordAttempts` Map with O(n) cleanup on every call (line 49-51). No size cap. Grows unbounded with unique userIds.
- **`integrations.service.ts:23`** — Instance-scoped `healthCache` Map with 10-minute TTL-on-read. No automatic eviction of stale entries for disconnected orgs/providers.
- **`policy-webhook.service.ts:438-468`** — Template for Redis dedup: `isDuplicate()` checks Redis `EXISTS`, `markProcessed()` uses `redis.set(key, '1', 'PX', TTL)`, with bounded Map fallback (max 10K entries, insertion-order eviction).
- **`simple-throttle.guard.ts:9-74`** — Template for Redis rate limiting: `redis.incr(key)` + `redis.expire()`, falls back to bounded Map (max 500), periodic cleanup interval with `OnModuleDestroy`.
- **`redis.module.ts:1-24`** — Global module (`@Global()`) provides `@Inject('REDIS')` as `IORedis | null` (null when `REDIS_URL` is unset). Available to all modules without explicit import.
- **`billing.module.ts:7-13`** — `StripeWebhookService` is a provider but does NOT currently inject Redis.
- **`integrations.service.ts:25-28`** — `IntegrationsService` constructor takes `NotificationsService` and `RecipientResolver`, does not inject Redis.
- **`auth.controller.ts:1`** — `AuthController` has no constructor at all. Adding `@Inject('REDIS')` is valid because `RedisModule` is `@Global()` — same pattern used by `SlugCheckThrottleGuard` and `PolicyWebhookService`. NestJS resolves DI tokens for controllers from the global module context.
- **`billing.controller.ts:66-78`** — Webhook endpoint returns `handleEvent()` result directly; no 503 fail-safe currently.
- **`connected-card.tsx:17-18`** — `HealthData` interface has `lastSync: string` but it is populated with mock placeholder `'2 min ago'`, not real cache freshness data.
- **`health-detail.tsx:29-35`** — `MOCK_EVENTS` array is hardcoded; no API endpoint exists to serve real health event history.
- **`billing-tab.tsx:86`** — `isBillingManager` is derived from `isOwner || isAdmin` (see `billing.service.ts:177`), which aligns exactly with `@Roles('owner', 'admin')`.
- **`integrations/page.tsx:261-282`** — `healthData` in the integrations page is entirely synthetic (seeded Math.sin curves); `lastSync` is always `'2 min ago'`.
- **`api-client.ts:213-214`** — `checkIntegrationHealth` returns `{ healthy: boolean }`. Will need to also return `checkedAt` for freshness display.

## What We're NOT Doing

- Database migrations (all changes are Redis keys + in-memory)
- New admin dashboard or webhook events table (future work)
- Security activity feed or failed login notifications
- Async webhook processing queue (current sync approach is fine at scale)

## Pre-Deployment Requirement: Stripe Reconciliation

Before or within 72 hours of deploying this fix, run a reconciliation query against Stripe to identify any duplicate charges caused by the broken dedup logic. Steps:

1. Query Stripe API for all `checkout.session.completed` events in the last 90 days
2. Group by `metadata.orgId` + `subscription` — any org with duplicate events for the same subscription in a short window was potentially double-charged
3. Cross-reference with the `organizations` table to verify plan state
4. For any confirmed double-charges: issue Stripe credit via `stripe.creditNotes.create()` and send a personal apology email using the `payment-failed` email template adapted for refund notification
5. File this as a separate ticket with a 72-hour SLA, but block the deploy note on it

## Post-Deployment: Changelog Entry

Add to the product changelog: "Improved reliability of billing webhook processing, integration health checks, and login security. If you believe you experienced a billing discrepancy, contact support."

## Implementation Approach

Follow the priority order from the business review: P0 Stripe dedup, P1 password rate limiting, P2 health cache. Each phase migrates one structure to Redis with a bounded fallback, adds fail-safe behavior, and includes tests. Phase 4 handles all frontend UX changes. Phase 5 adds the billing sync status endpoint and display.

---

## Phase 1: Stripe Webhook Dedup — Redis Migration (P0)

### Overview
Replace the module-scoped `processedEvents` Set with Redis-backed dedup using an **atomic `SET NX PX`** operation (check-and-mark in one call to eliminate the TOCTOU race condition). Add bounded Map fallback. Add fail-safe 503 when handler processing fails. Mark events as processed **after** successful handling (not before) to prevent permanently lost events when handlers throw.

### Implementation:

#### 1. Inject Redis into StripeWebhookService
**File**: `apps/api/src/modules/billing/stripe-webhook.service.ts`
**Changes**: Update imports to include `Inject`. Add `@Inject('REDIS')` constructor parameter. Remove module-scoped Set. Add atomic dedup method.

```typescript
import { Injectable, Inject, BadRequestException } from '@nestjs/common';
import type IORedis from 'ioredis';
import Stripe from 'stripe';
import { getStripe } from './billing.service';
import { BillingService } from './billing.service';
import { logger as rootLogger } from '../../common/logger';

const log = rootLogger.child({ service: 'StripeWebhookService' });

// Remove: const processedEvents = new Set<string>();

// 72 hours — matches Stripe's live-mode retry window.
// See: https://docs.stripe.com/webhooks#retries
const DEDUP_TTL_MS = 72 * 60 * 60 * 1000;

// Shorter TTL for in-memory fallback (Redis handles the full 72h window)
const FALLBACK_DEDUP_TTL_MS = 60 * 60 * 1000; // 1 hour
const MAX_FALLBACK_ENTRIES = 10_000;

@Injectable()
export class StripeWebhookService {
  private readonly dedupMap = new Map<string, number>();

  constructor(
    private readonly billingService: BillingService,
    @Inject('REDIS') private readonly redis: IORedis | null,
  ) {}

  /**
   * Atomic check-and-mark: uses SET NX PX to both check and mark in one
   * Redis call, eliminating the TOCTOU race between isDuplicate/markProcessed.
   * Returns true if the event was already processed (duplicate).
   */
  private async tryMarkProcessed(eventId: string): Promise<boolean> {
    if (this.redis) {
      try {
        const result = await this.redis.set(
          `stripe-webhook:dedup:${eventId}`,
          '1',
          'PX',
          DEDUP_TTL_MS,
          'NX',
        );
        // result is 'OK' if key was set (new event), null if key existed (duplicate)
        return result === null;
      } catch {
        // Fall through to in-memory
      }
    }

    // Fallback: bounded in-memory map (uses eventId directly, no prefix overhead)
    const ts = this.dedupMap.get(eventId);
    if (ts !== undefined && Date.now() - ts <= FALLBACK_DEDUP_TTL_MS) {
      return true; // duplicate
    }

    // Mark as processed in fallback
    if (this.dedupMap.size >= MAX_FALLBACK_ENTRIES) {
      const firstKey = this.dedupMap.keys().next().value;
      if (firstKey) this.dedupMap.delete(firstKey);
    }
    this.dedupMap.set(eventId, Date.now());
    return false; // not a duplicate
  }

  /**
   * Remove dedup mark on failure so Stripe retries can succeed.
   */
  private async unmarkProcessed(eventId: string): Promise<void> {
    if (this.redis) {
      try {
        await this.redis.del(`stripe-webhook:dedup:${eventId}`);
      } catch {
        // Best-effort
      }
    }
    this.dedupMap.delete(eventId);
  }
}
```

**Note on semantic change**: The old `processedEvents` was module-scoped (survived service reconstruction within the same process). The new `dedupMap` is instance-scoped. Without Redis, dedup state is lost on service restart. This is by design — Redis is the durable dedup store; the Map is a degraded-mode fallback only.

#### 2. Update handleEvent to use atomic dedup with rollback
**File**: `apps/api/src/modules/billing/stripe-webhook.service.ts`
**Changes**: Replace inline Set logic with `tryMarkProcessed`. On handler failure, call `unmarkProcessed` so Stripe retries can succeed.

```typescript
async handleEvent(event: Stripe.Event): Promise<{ received: boolean }> {
  const isDuplicate = await this.tryMarkProcessed(event.id);
  if (isDuplicate) {
    return { received: true };
  }

  try {
    switch (event.type) {
      case 'checkout.session.completed':
        await this.billingService.handleCheckoutCompleted(
          event.data.object as Stripe.Checkout.Session,
        );
        break;
      case 'customer.subscription.updated':
        await this.billingService.handleSubscriptionUpdated(
          event.data.object as Stripe.Subscription,
        );
        break;
      case 'customer.subscription.deleted':
        await this.billingService.handleSubscriptionDeleted(
          event.data.object as Stripe.Subscription,
        );
        break;
      case 'invoice.payment_failed':
        await this.billingService.handlePaymentFailed(
          event.data.object as Stripe.Invoice,
        );
        break;
      case 'invoice.payment_succeeded':
        await this.billingService.handlePaymentSucceeded(
          event.data.object as Stripe.Invoice,
        );
        break;
    }
  } catch (error) {
    await this.unmarkProcessed(event.id);
    throw error;
  }

  await this.updateLastProcessedAt(event);

  return { received: true };
}
```

#### 3. Module wiring
**File**: `apps/api/src/modules/billing/billing.module.ts`
**Changes**: No module change needed. `RedisModule` is `@Global()`, so the `'REDIS'` token is available to all modules including `BillingModule`. Verified by existing usage in `PolicyWebhookService`, `SlugCheckThrottleGuard`, etc.

#### 4. Add fail-safe 503 to webhook controller with ERROR logging
**File**: `apps/api/src/modules/billing/billing.controller.ts`
**Changes**: Catch unhandled errors in the webhook endpoint. Log at ERROR level (for alerting/PagerDuty), then return 503 so Stripe retries.

```typescript
@Post('webhooks/stripe')
async handleWebhook(
  @Req() req: RawBodyRequest<Request>,
  @Headers('stripe-signature') signature: string,
) {
  if (!signature) throw new AppException({ code: 'VALIDATION_FAILED', message: 'Missing stripe-signature header', status: HttpStatus.BAD_REQUEST });

  const rawBody = req.rawBody;
  if (!rawBody) throw new AppException({ code: 'VALIDATION_FAILED', message: 'Missing raw body', status: HttpStatus.BAD_REQUEST });

  const event = this.webhookService.verifyAndConstruct(rawBody, signature);

  try {
    return await this.webhookService.handleEvent(event);
  } catch (error) {
    if (error instanceof AppException) throw error;
    log.error({ error: String(error), eventId: event.id, eventType: event.type }, 'Stripe webhook handler failed — returning 503 for retry');
    throw new AppException({
      code: 'SERVICE_UNAVAILABLE',
      message: 'Webhook processing failed, Stripe will retry',
      status: HttpStatus.SERVICE_UNAVAILABLE,
    });
  }
}
```

Add logger import at top of billing.controller.ts:
```typescript
import { logger as rootLogger } from '../../common/logger';
const log = rootLogger.child({ service: 'BillingController' });
```

### Tests (write alongside implementation — TDD):

> Use the `manage-tests` skill (planning mode) to generate detailed specs for this phase.

#### Unit Tests:
**File**: `apps/api/src/modules/billing/stripe-webhook.service.test.ts`

**Test setup change**: The existing `beforeEach` uses `const mod = await import('./stripe-webhook.service')` to work around the module-scoped Set. Since we are moving to instance-scoped `dedupMap`, simplify to direct instantiation: `service = new StripeWebhookService(billing as never, null)`. The dynamic import is no longer necessary.

All 12 existing tests must be updated to pass `null` as the second constructor argument (`redis`).

New dedup tests:

- **tryMarkProcessed (Redis available)**: Mock Redis `set` returning `'OK'` for new events, `null` for duplicates. Verify single Redis call per check (atomic — no separate EXISTS).
- **tryMarkProcessed (Redis null)**: Verify fallback Map is used. Verify bounded eviction at 10K entries (oldest entry evicted first). Verify 1-hour fallback TTL expiration.
- **tryMarkProcessed (Redis error)**: Verify graceful fallback to in-memory when Redis throws.
- **unmarkProcessed on handler failure**: Verify that when a billing handler throws, the dedup mark is removed (both Redis DEL and Map delete). Verify the error is re-thrown.
- **Dedup across calls**: Same event ID returns `isDuplicate=true` on second call.
- **Concurrent safety note**: The atomic SET NX eliminates the TOCTOU race. A test should verify that two calls with the same event ID where the first SET NX succeeds and the second gets null (duplicate) works correctly.

#### Integration Tests:
- **Webhook controller 503 fail-safe**: Verify that when `handleEvent` throws a non-AppException error, the controller returns 503 and logs at ERROR level.

### Success Criteria:

#### Automated Verification:
- [ ] All existing `stripe-webhook.service.test.ts` tests pass (updated for new constructor signature: `new StripeWebhookService(billing, null)`)
- [ ] New dedup unit tests pass (atomic Redis path, fallback path, Redis error path, rollback on failure)
- [ ] `pnpm --filter @tinyops/api typecheck` passes
- [ ] `pnpm --filter @tinyops/api lint` passes

#### Manual Verification:
- [ ] Module-scoped `processedEvents` Set is fully removed
- [ ] No `Array.from(processedEvents)` bulk-delete logic remains
- [ ] Dedup uses atomic `SET NX PX` (single Redis call, no TOCTOU race)
- [ ] `markProcessed` happens atomically before processing, with `unmarkProcessed` rollback on failure

---

## Phase 2: Password Rate Limiting — Redis Migration (P1)

### Overview
Replace the instance-scoped `passwordAttempts` Map in `AuthController` with Redis-backed rate limiting using the `SlugCheckThrottleGuard` pattern. When Redis errors occur, fall through to the bounded in-memory Map (not hard-block) with an honest error message. Add periodic cleanup and `OnModuleDestroy`. Keep the existing HTTP 400 status code for backwards compatibility.

**Architecture note**: `@Inject('REDIS')` on a controller is valid because `RedisModule` is `@Global()`. NestJS resolves DI tokens from the global module context regardless of whether the injection target is a service or controller.

### Implementation:

#### 1. Add Redis injection and refactor rate limiting
**File**: `apps/api/src/modules/auth/auth.controller.ts`
**Changes**: Add constructor with `@Inject('REDIS')`, implement Redis-first rate limiting, add bounded fallback with periodic cleanup. Eviction only happens in the write path (`recordFailedPasswordAttempt`), never in the read path (`checkPasswordRateLimit`).

```typescript
import { Controller, Get, Patch, Body, UseGuards, Req, HttpStatus, Inject, OnModuleDestroy } from '@nestjs/common';
import type IORedis from 'ioredis';
import { AppException } from '../../common/app-exception';
import { JwtGuard } from './guards/jwt.guard';
import { OrgGuard } from './guards/org.guard';
import { getDb, users } from '@tinyops/db';
import { eq } from 'drizzle-orm';
import { hash, compare } from 'bcryptjs';
import type { AuthenticatedRequest } from './guards/jwt.guard';

const RATE_LIMIT_MAX = 5;
const RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000; // 15 minutes
const MAX_FALLBACK_ENTRIES = 500;

@Controller('api/auth')
export class AuthController implements OnModuleDestroy {
  private readonly fallbackAttempts = new Map<string, { count: number; resetAt: number }>();
  private readonly cleanupInterval: ReturnType<typeof setInterval>;

  constructor(@Inject('REDIS') private readonly redis: IORedis | null) {
    this.cleanupInterval = setInterval(() => {
      const now = Date.now();
      for (const [key, val] of this.fallbackAttempts) {
        if (now >= val.resetAt) this.fallbackAttempts.delete(key);
      }
    }, 5 * 60_000);
  }

  onModuleDestroy(): void {
    clearInterval(this.cleanupInterval);
    this.fallbackAttempts.clear();
  }

  private async checkPasswordRateLimit(userId: string): Promise<void> {
    const key = `auth:pwd-attempts:${userId}`;

    if (this.redis) {
      try {
        const countStr = await this.redis.get(key);
        const count = countStr ? parseInt(countStr, 10) : 0;
        if (count >= RATE_LIMIT_MAX) {
          const ttl = await this.redis.pttl(key);
          const minutes = Math.ceil(Math.max(0, ttl) / 60000);
          throw new AppException({
            code: 'VALIDATION_FAILED',
            message: `Too many password attempts. Please try again in ${minutes} minute${minutes !== 1 ? 's' : ''}.`,
            status: HttpStatus.BAD_REQUEST,
          });
        }
        return;
      } catch (error) {
        if (error instanceof AppException) throw error;
        // Redis error — fall through to in-memory check (not hard-block).
        // The bounded fallback map is safe; hard-blocking would lock out
        // legitimate users on their first attempt during Redis outages.
      }
    }

    // Fallback: bounded in-memory map (read-only check, no eviction here)
    const now = Date.now();
    const attempts = this.fallbackAttempts.get(userId);
    if (attempts && attempts.count >= RATE_LIMIT_MAX && now < attempts.resetAt) {
      throw new AppException({
        code: 'VALIDATION_FAILED',
        message: 'Too many password attempts. Please try again in a few minutes.',
        status: HttpStatus.BAD_REQUEST,
      });
    }
  }

  private async recordFailedPasswordAttempt(userId: string): Promise<void> {
    const key = `auth:pwd-attempts:${userId}`;

    if (this.redis) {
      try {
        const count = await this.redis.incr(key);
        if (count === 1) {
          await this.redis.pexpire(key, RATE_LIMIT_WINDOW_MS);
        }
        return;
      } catch {
        // Fall through to in-memory
      }
    }

    // Eviction only happens in the write path (not read path)
    if (this.fallbackAttempts.size >= MAX_FALLBACK_ENTRIES) {
      const oldest = this.fallbackAttempts.keys().next().value;
      if (oldest) this.fallbackAttempts.delete(oldest);
    }

    const now = Date.now();
    const existing = this.fallbackAttempts.get(userId);
    if (!existing || now >= existing.resetAt) {
      this.fallbackAttempts.set(userId, { count: 1, resetAt: now + RATE_LIMIT_WINDOW_MS });
    } else {
      existing.count++;
    }
  }

  private async clearPasswordAttempts(userId: string): Promise<void> {
    if (this.redis) {
      try {
        await this.redis.del(`auth:pwd-attempts:${userId}`);
      } catch {
        // Best-effort
      }
    }
    this.fallbackAttempts.delete(userId);
  }
}
```

**Note on HTTP status code**: The existing code returns `HttpStatus.BAD_REQUEST` (400) for rate limit errors. We keep 400 for backwards compatibility. While 429 is semantically more correct, changing it would be a breaking API contract change. This can be revisited in a future API versioning effort.

**Note on fail-open vs fail-closed**: On Redis errors, we fall through to the in-memory map rather than hard-blocking. Rationale: hard-blocking would deny legitimate users on their first password change attempt during Redis outages — an unacceptable UX. The bounded fallback map (max 500 entries) is safe for per-instance rate limiting.

#### 2. Update updateProfile to use async rate limiting methods
**File**: `apps/api/src/modules/auth/auth.controller.ts`
**Changes**: `checkPasswordRateLimit`, `recordFailedPasswordAttempt`, and the success clear path become `await` calls.

```typescript
// Change from:
this.checkPasswordRateLimit(req.user.userId);
// ...
this.recordFailedPasswordAttempt(req.user.userId);
// ...
this.passwordAttempts.delete(req.user.userId);

// To:
await this.checkPasswordRateLimit(req.user.userId);
// ...
await this.recordFailedPasswordAttempt(req.user.userId);
// ...
await this.clearPasswordAttempts(req.user.userId);
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
**File**: `apps/api/src/modules/auth/auth.controller.test.ts` (update existing — file already exists with 15 tests)

**Test setup**: `new AuthController(null)` for fallback tests, `new AuthController(mockRedis)` for Redis tests.

- **Rate limiting (Redis available)**: Verify 5 failed attempts triggers rate limit. Verify 6th attempt is denied with 400 status. Verify successful password change clears attempts.
- **Rate limiting (Redis null)**: Verify fallback Map is used. Verify bounded at 500 entries. Verify periodic cleanup removes expired entries.
- **Rate limiting (Redis error)**: Verify fall-through to in-memory check (NOT hard-block). A user with 0 attempts should be allowed through even when Redis throws.
- **Eviction only in write path**: Verify `checkPasswordRateLimit` does NOT evict from the fallback Map. Verify `recordFailedPasswordAttempt` performs eviction when at capacity.
- **Rate limiting (TTL)**: Verify Redis key expires after 15 minutes. Verify fallback entry expires after 15 minutes.
- **clearPasswordAttempts**: Verify Redis DEL is called. Verify fallback map entry is removed. Both paths cleared.
- **OnModuleDestroy**: Verify interval is cleared and map is emptied.
- **HTTP status**: Verify rate limit errors return 400 (not 429).

### Success Criteria:

#### Automated Verification:
- [ ] New auth rate-limiting unit tests pass
- [ ] Existing auth controller tests updated: all `new AuthController()` calls MUST become `new AuthController(null)` (15 existing tests affected)
- [ ] `pnpm --filter @tinyops/api typecheck` passes
- [ ] `pnpm --filter @tinyops/api lint` passes

#### Manual Verification:
- [ ] O(n) iteration on every call is eliminated (cleanup only in interval + write path)
- [ ] `OnModuleDestroy` properly cleans up interval and map
- [ ] Old `private passwordAttempts` Map is fully removed
- [ ] Rate limit errors return HTTP 400 (unchanged from current behavior)
- [ ] Redis errors fall through to in-memory (not hard-block)

---

## Phase 3: Health Cache — Redis Migration (P2)

### Overview
Replace the instance-scoped `healthCache` Map in `IntegrationsService` with Redis-backed caching using `redis.set` with PX TTL. Add bounded Map fallback. Return `checkedAt` timestamp from the health endpoint to support frontend freshness display. **Critical**: preserve the `wasHealthy` value for health-transition notifications by reading the previous cached state before the early-return path.

### Implementation:

#### 1. Inject Redis and refactor healthCache
**File**: `apps/api/src/modules/integrations/integrations.service.ts`
**Changes**: Add `@Inject('REDIS')` as the **last** constructor parameter (NestJS resolves by decorator metadata, not position — placing it last minimizes test churn). Replace `healthCache` Map with Redis-first approach.

```typescript
import { Injectable, HttpStatus, Inject } from '@nestjs/common';
import type IORedis from 'ioredis';

const HEALTH_CACHE_TTL_MS = 10 * 60 * 1000; // 10 minutes
const MAX_HEALTH_FALLBACK_ENTRIES = 500;

@Injectable()
export class IntegrationsService implements IntegrationBridge {
  private providers: Map<string, BaseProvider> = new Map();
  private readonly healthFallback = new Map<string, { healthy: boolean; checkedAt: number }>();

  constructor(
    private readonly notificationsService: NotificationsService,
    private readonly recipientResolver: RecipientResolver,
    @Inject('REDIS') private readonly redis: IORedis | null,
  ) {
    // ... existing provider setup unchanged
  }

  /**
   * Returns cached health if fresh. Also returns stale entries (with fresh=false)
   * so callers can read the previous health state for transition detection.
   */
  private async getCachedHealth(cacheKey: string): Promise<{
    healthy: boolean;
    checkedAt: number;
    fresh: boolean;
  } | null> {
    if (this.redis) {
      try {
        const raw = await this.redis.get(`health:${cacheKey}`);
        if (raw) {
          const parsed = JSON.parse(raw) as { healthy: boolean; checkedAt: number };
          // Redis TTL handles expiry, so if the key exists it is fresh
          return { ...parsed, fresh: true };
        }
        return null;
      } catch {
        // Fall through to in-memory
      }
    }

    const cached = this.healthFallback.get(cacheKey);
    if (!cached) return null;

    const fresh = Date.now() - cached.checkedAt < HEALTH_CACHE_TTL_MS;
    return { healthy: cached.healthy, checkedAt: cached.checkedAt, fresh };
  }

  private async setCachedHealth(cacheKey: string, healthy: boolean): Promise<number> {
    const checkedAt = Date.now();

    if (this.redis) {
      try {
        const value = JSON.stringify({ healthy, checkedAt });
        await this.redis.set(`health:${cacheKey}`, value, 'PX', HEALTH_CACHE_TTL_MS);
        return checkedAt;
      } catch {
        // Fall through to in-memory
      }
    }

    if (this.healthFallback.size >= MAX_HEALTH_FALLBACK_ENTRIES) {
      const oldest = this.healthFallback.keys().next().value;
      if (oldest) this.healthFallback.delete(oldest);
    }
    this.healthFallback.set(cacheKey, { healthy, checkedAt });
    return checkedAt;
  }
}
```

#### 2. Update checkHealth to preserve wasHealthy for notifications
**File**: `apps/api/src/modules/integrations/integrations.service.ts`
**Changes**: Read cached value first. If fresh, return immediately. If stale or missing, proceed with health check but use the stale value for `wasHealthy` transition detection.

```typescript
async checkHealth(orgId: string, providerName: string): Promise<{ healthy: boolean; checkedAt: number }> {
  const cacheKey = `${orgId}:${providerName}`;
  const cached = await this.getCachedHealth(cacheKey);

  // If cache is fresh, return it immediately
  if (cached?.fresh) {
    return { healthy: cached.healthy, checkedAt: cached.checkedAt };
  }

  // Read the previous health state (even from stale cache) for transition notifications
  const wasHealthy = cached?.healthy;

  let healthy: boolean;
  try {
    const creds = await this.getCredentials(orgId, providerName);
    const provider = this.getProvider(providerName);
    let timer: ReturnType<typeof setTimeout>;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('Health check timed out')), 3000);
    });
    const validation = provider.validateCredentials(creds).catch(
      () => ({ valid: false, enriched: {} }) as Awaited<ReturnType<typeof provider.validateCredentials>>,
    );
    try {
      const { valid } = await Promise.race([validation, timeout]);
      healthy = valid;
    } finally {
      clearTimeout(timer!);
    }
  } catch {
    healthy = false;
  }

  const checkedAt = await this.setCachedHealth(cacheKey, healthy);

  // ... existing notification logic unchanged (uses wasHealthy) ...
  const displayName = providerName.charAt(0).toUpperCase() + providerName.slice(1);

  if (wasHealthy === true && !healthy) {
    // ... existing unhealthy notification ...
  } else if (wasHealthy === false && healthy) {
    // ... existing healthy notification ...
  }

  return { healthy, checkedAt };
}
```

#### 3. Add force-refresh endpoint for "Check Now" functionality
**File**: `apps/api/src/modules/integrations/integrations.controller.ts`
**Changes**: Add a `POST :provider/health/check` endpoint that bypasses the cache by deleting the cached entry before checking.

```typescript
@Post(':provider/health/check')
@UseGuards(JwtGuard, OrgGuard)
async forceCheckHealth(
  @Req() req: AuthenticatedRequest,
  @Param('provider') provider: string,
) {
  return this.integrationsService.forceCheckHealth(req.user.orgId, provider);
}
```

**File**: `apps/api/src/modules/integrations/integrations.service.ts`
**Changes**: Add `forceCheckHealth` that clears cache before checking.

```typescript
async forceCheckHealth(orgId: string, providerName: string): Promise<{ healthy: boolean; checkedAt: number }> {
  const cacheKey = `${orgId}:${providerName}`;

  // Clear cached entry so checkHealth does a live probe
  if (this.redis) {
    try { await this.redis.del(`health:${cacheKey}`); } catch { /* best-effort */ }
  }
  this.healthFallback.delete(cacheKey);

  return this.checkHealth(orgId, providerName);
}
```

#### 4. Module and endpoint wiring
**File**: `apps/api/src/modules/integrations/integrations.module.ts`
**Changes**: No changes needed. Redis is globally provided.

**File**: `apps/api/src/modules/integrations/integrations.controller.ts`
**Changes**: The existing `GET :provider/health` returns `{ healthy: boolean; checkedAt: number }`. The new `POST :provider/health/check` returns the same shape. Both are automatically typed.

#### 5. Update test factory for new constructor signature
**File**: `apps/api/src/modules/integrations/integrations.service.test.ts`
**Changes**: The `createService` function must be updated. Since `@Inject('REDIS')` is the **last** parameter:

```typescript
// Before:
const svc = new IntegrationsService(
  { notify: mockNotify } as never,
  { resolve: mockResolveRecipients } as never,
);

// After:
const svc = new IntegrationsService(
  { notify: mockNotify } as never,
  { resolve: mockResolveRecipients } as never,
  null, // Redis (null = use fallback)
);
```

All existing `checkHealth` test assertions checking `result.healthy` must also verify `result.checkedAt` is a recent number:
```typescript
expect(result.checkedAt).toBeTypeOf('number');
expect(result.checkedAt).toBeGreaterThan(Date.now() - 5000);
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
**File**: `apps/api/src/modules/integrations/integrations.service.test.ts` (update existing)

- **Health cache (Redis available)**: Verify fresh cache hit returns stored value without calling provider. Verify cache miss calls provider and stores result. Verify `checkedAt` is a number.
- **Health cache (Redis null)**: Verify fallback Map is used. Verify bounded at 500 entries. Verify TTL expiration.
- **Health cache (Redis error)**: Verify graceful fallback to in-memory.
- **wasHealthy transition detection**: Verify that when cache expires (stale), the previous `healthy` value is still available for notification logic. Verify healthy-to-unhealthy sends notification. Verify unhealthy-to-healthy sends notification.
- **forceCheckHealth**: Verify it clears cache (Redis DEL + fallback delete) before checking. Verify it returns a fresh result.
- **Existing tests**: All 12+ existing `checkHealth` tests pass with updated constructor (add `null` as third arg) and `checkedAt` assertion.

### Success Criteria:

#### Automated Verification:
- [ ] All existing `integrations.service.test.ts` checkHealth tests pass (updated constructor + `checkedAt` assertions)
- [ ] New Redis-path unit tests pass
- [ ] `pnpm --filter @tinyops/api typecheck` passes
- [ ] `pnpm --filter @tinyops/api lint` passes

#### Manual Verification:
- [ ] Old `private healthCache` Map is fully removed
- [ ] `checkedAt` timestamp is a Unix epoch millisecond value in the API response
- [ ] Health transition notifications still work (healthy -> unhealthy sends email)
- [ ] `wasHealthy` correctly reads stale cache value (not always undefined)
- [ ] `forceCheckHealth` bypasses cache and does a live probe
- [ ] `forceCheckHealth` does NOT trigger health transition notifications (wasHealthy is undefined after cache clear, which is correct — manual checks should not fire disconnect/reconnect alerts)

---

## Phase 4: Frontend UX — Health Freshness & Check Now

### Overview
Surface health cache freshness to users on connected integration cards. Add a "Check Now" button that triggers a live health probe via the new `POST` force-check endpoint. Fix the mock events display to be transparent. Reuse the existing `formatRelative` utility from `@/lib/format-time` (extended with an epoch-ms overload) instead of creating a duplicate. Update all `healthStatus` references for the type change. Add accessibility support for new elements. Label synthetic sparkline data to prevent misleading users.

### Implementation:

#### 1. Extend existing formatRelative to accept epoch milliseconds
**File**: `apps/web/src/lib/format-time.ts` (existing file — do NOT create a new date-utils.ts)
**Changes**: Add an overload to `formatRelative` that accepts `number | null | undefined` (epoch ms). This reuses the existing time-bucketing logic (just now / Xm ago / Xh ago / Xd ago) without duplication.

```typescript
// Add before the existing formatRelative function:
export function formatRelativeFromEpoch(epochMs: number | null | undefined): string | null {
  if (!epochMs || epochMs <= 0) return null;
  return formatRelative(new Date(epochMs));
}
```

This delegates to the existing `formatRelative(date: string | Date)` which already handles `just now / Xm ago / Xh ago / Xd ago / date fallback` and returns `'—'` for invalid dates. No duplicated bucketing logic.

Throughout the rest of this plan, references to `formatRelativeFromEpoch(...)` should be read as `formatRelativeFromEpoch(...)` imported from `@/lib/format-time`.

#### 2. Update API client
**File**: `apps/web/src/lib/api-client.ts`
**Changes**: Update health endpoint return type. Add force-check method.

```typescript
checkIntegrationHealth: (provider: string) =>
  request<{ healthy: boolean; checkedAt: number }>(`/api/integrations/${provider}/health`),

forceCheckIntegrationHealth: (provider: string) =>
  request<{ healthy: boolean; checkedAt: number }>(`/api/integrations/${provider}/health/check`, { method: 'POST' }),
```

#### 3. Update integrations page state and all references
**File**: `apps/web/src/app/(dashboard)/integrations/page.tsx`
**Changes**: Change `healthStatus` type. Update ALL references. Add `handleCheckNow` with cooldown.

**Complete list of references that must change** (missing ANY one = broken page):

| Line | Current | Updated |
|------|---------|---------|
| ~214 | `useState<Record<string, boolean \| undefined>>({})` | `useState<Record<string, { healthy: boolean; checkedAt: number } \| undefined>>({})` |
| ~250 | `.then((res) => setHealthStatus((prev) => ({ ...prev, [providerId]: res.healthy })))` | `.then((res) => setHealthStatus((prev) => ({ ...prev, [providerId]: res })))` |
| ~252 | `setHealthStatus((prev) => ({ ...prev, [providerId]: false }))` | `setHealthStatus((prev) => ({ ...prev, [providerId]: { healthy: false, checkedAt: Date.now() } }))` |
| ~255 | `setHealthStatus((prev) => ({ ...prev, [providerId]: undefined }))` | `setHealthStatus((prev) => ({ ...prev, [providerId]: undefined }))` (unchanged) |
| ~263 | `for (const [id, healthy] of Object.entries(healthStatus))` + `if (healthy === true)` | `for (const [id, entry] of Object.entries(healthStatus))` + `if (entry?.healthy === true)` |
| ~271 | `} else if (healthy === false) {` | `} else if (entry?.healthy === false) {` |
| ~379 | `healthStatus={healthStatus[p.id]}` (ConnectedCard prop) | `healthStatus={healthStatus[p.id]?.healthy}` |
| ~381 | `healthLoading` derivation using `healthStatus[provider.id] === undefined` | Same logic but accessing `healthStatus[provider.id] === undefined` (unchanged structure) |
| ~476 | `healthy={healthStatus[healthProvider.id]}` (HealthDetail prop) | `healthy={healthStatus[healthProvider.id]?.healthy}` |

Use real `checkedAt` for `lastSync` in `healthData` useMemo:

```typescript
import { formatRelativeFromEpoch } from '@/lib/format-time';

// Update the explicit type annotation (line 262 of page.tsx):
// Before: Record<string, { points: number[]; eventsPerDay: number; lastSync: string } | null>
// After:  Record<string, { points: number[]; eventsPerDay: number } | null>
const data: Record<string, { points: number[]; eventsPerDay: number } | null> = {};

// In healthData useMemo:
const entry = healthStatus[id];
if (entry?.healthy === true) {
  data[id] = {
    points: Array.from({ length: 14 }, (_, i) => 80 + Math.sin(seed + i * 0.7) * 15 + Math.cos(i * 1.3) * 5),
    eventsPerDay: 120 + seed * 3,
  };
} else if (entry?.healthy === false) {
  data[id] = {
    points: [90, 88, 85, 70, 45, 30, 20, 15, 10, 8, 5, 3, 2, 0],
    eventsPerDay: 0,
  };
}
```

Add `handleCheckNow` with cooldown state:

```typescript
const [refreshingProviders, setRefreshingProviders] = useState<Set<string>>(new Set());

const handleCheckNow = (providerId: string) => {
  if (refreshingProviders.has(providerId)) return; // debounce
  setRefreshingProviders((prev) => new Set(prev).add(providerId));

  apiClient.forceCheckIntegrationHealth(providerId)
    .then((res) => {
      setHealthStatus((prev) => ({ ...prev, [providerId]: res }));
    })
    .catch(() => {
      const providerName = providers.find((p) => p.id === providerId)?.name ?? providerId;
      showErrorToast(new Error(`Failed to check ${providerName} health`));
    })
    .finally(() => {
      setRefreshingProviders((prev) => {
        const next = new Set(prev);
        next.delete(providerId);
        return next;
      });
    });
};
```

Pass to `ConnectedCard`:
```tsx
<ConnectedCard
  ...
  healthStatus={healthStatus[p.id]?.healthy}
  checkedAt={healthStatus[p.id]?.checkedAt}
  isRefreshing={refreshingProviders.has(p.id)}
  onCheckNow={() => handleCheckNow(p.id)}
/>
```

#### 4. Update ConnectedCard with freshness and refresh button
**File**: `apps/web/src/components/integrations/connected-card.tsx`
**Changes**: Add `checkedAt`, `isRefreshing`, `onCheckNow` props. Show freshness in metadata. Add "Check Now" to overflow menu (after "View Health"). Add accessibility.

Complete updated interface:
```typescript
interface ConnectedCardProps {
  provider: ProviderInfo;
  healthStatus: boolean | undefined;
  healthData?: HealthData | null;
  healthLoading?: boolean;
  username?: string;
  repoCount?: number;
  canManage: boolean;
  checkedAt?: number;
  isRefreshing?: boolean;
  onConfigure: () => void;
  onUpdateCredentials: () => void;
  onViewHealth: () => void;
  onCheckNow?: () => void;
  onDisconnect: () => void;
}
```

Update the function signature destructuring to include new props:
```typescript
export function ConnectedCard({
  provider, healthStatus, healthData, healthLoading,
  username, repoCount, canManage,
  checkedAt, isRefreshing,
  onConfigure, onUpdateCredentials, onViewHealth, onCheckNow, onDisconnect,
}: ConnectedCardProps) {
```

Metadata section — replace `lastSync` with real `checkedAt`:
```tsx
import { formatRelativeFromEpoch } from '@/lib/format-time';
import { RefreshCw } from 'lucide-react';

{/* Metadata */}
<div className="flex items-center gap-3 mb-4 text-2xs text-content-tertiary">
  {checkedAt ? (
    <span>Verified {formatRelativeFromEpoch(checkedAt)}</span>
  ) : healthStatus === undefined ? null : (
    <span>Last verified: unknown</span>
  )}
  {healthData?.eventsPerDay ? (
    <>
      <span className="text-edge-secondary">&middot;</span>
      <span>{healthData.eventsPerDay.toLocaleString()} events/day</span>
    </>
  ) : null}
  {!checkedAt && healthStatus === undefined && (
    <>
      {provider.checksCount > 0 && <span>{provider.checksCount} checks</span>}
      {provider.checksCount > 0 && provider.actionsCount > 0 && <span className="text-edge-secondary">&middot;</span>}
      {provider.actionsCount > 0 && <span>{provider.actionsCount} actions</span>}
    </>
  )}
</div>
```

Do NOT also show `healthData.lastSync` — use `checkedAt` only to avoid redundant display.

Overflow menu — "Check Now" after "View Health":
```tsx
<button
  onClick={() => { setMenuOpen(false); onViewHealth(); }}
  className="flex w-full items-center gap-2 px-3 py-2.5 text-xs text-content-secondary hover:bg-surface-secondary transition-colors"
>
  <Activity className="h-3.5 w-3.5" />
  View Health
</button>
{onCheckNow && (
  <button
    onClick={() => { setMenuOpen(false); onCheckNow(); }}
    disabled={isRefreshing}
    className="flex w-full items-center gap-2 px-3 py-2.5 text-xs text-content-secondary hover:bg-surface-secondary transition-colors disabled:opacity-50"
    aria-label={`Refresh ${provider.name} health status`}
  >
    <RefreshCw className={cn('h-3.5 w-3.5', isRefreshing && 'animate-spin')} />
    {isRefreshing ? 'Checking...' : 'Check Now'}
  </button>
)}
```

Add `aria-live` region for status changes:
```tsx
<span className="sr-only" aria-live="polite">
  {provider.name} status: {statusLabel}
</span>
```

#### 5. Update HealthDetail to label mock events
**File**: `apps/web/src/components/integrations/health-detail.tsx`
**Changes**: Add "Sample data" label to the Recent Events section since mock data remains until a real health history API is built.

```tsx
{/* Recent events */}
<div>
  <div className="flex items-center gap-2 mb-3">
    <h4 className="text-xs font-medium text-content-primary">Recent Events</h4>
    <span className="text-2xs text-content-tertiary bg-surface-tertiary/50 px-1.5 py-0.5 rounded">Sample data</span>
  </div>
  <div className="space-y-1">
    {MOCK_EVENTS.map((evt) => (
      // ... existing event rendering unchanged
    ))}
  </div>
</div>
```

#### 6. Label synthetic sparkline data
**File**: `apps/web/src/components/integrations/connected-card.tsx`
**Changes**: The sparkline `points` array is currently generated from `Math.sin(seed)` — synthetic data that could mislead users into thinking they see real health trends. Add a subtle tooltip to the sparkline area indicating it is illustrative.

```tsx
{/* Health sparkline area */}
<div className="mb-3 h-8" title="Trend data is illustrative — real health history coming soon">
  {healthLoading ? (
    <Skeleton className="h-8 w-full rounded" />
  ) : healthData?.points ? (
    <MiniSparkline points={healthData.points} />
  ) : (
    <p className="text-2xs text-content-tertiary leading-8">Health data unavailable</p>
  )}
</div>
```

This is a minimal change — a `title` attribute provides disclosure on hover without cluttering the visual design. The tooltip text is clear and non-alarming.

#### 7. Remove orphaned lastSync from HealthData interface
**File**: `apps/web/src/components/integrations/connected-card.tsx`
**Changes**: Since `lastSync` is no longer rendered (replaced by `checkedAt` prop), remove it from the `HealthData` interface to avoid dead fields and maintenance confusion.

```typescript
// Before:
interface HealthData {
  points: number[];
  eventsPerDay: number;
  lastSync: string;
}

// After:
interface HealthData {
  points: number[];
  eventsPerDay: number;
}
```

Update the integrations page `healthData` useMemo to stop producing `lastSync`:
```typescript
data[id] = {
  points: Array.from({ length: 14 }, ...),
  eventsPerDay: 120 + seed * 3,
  // lastSync removed — use checkedAt prop instead
};
```

#### 8. Mobile responsiveness check
The "Verified X ago" label uses `text-2xs` which is already compact. On mobile, if cards overlap in the fan layout, the metadata row may be clipped. Add responsive hiding for secondary metadata:

```tsx
{healthData?.eventsPerDay ? (
  <>
    <span className="text-edge-secondary hidden sm:inline">&middot;</span>
    <span className="hidden sm:inline">{healthData.eventsPerDay.toLocaleString()} events/day</span>
  </>
) : null}
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
**File**: `apps/web/src/lib/format-time.test.ts` (update existing or create)
- **formatRelativeFromEpoch**: Returns result from `formatRelative` for valid epoch ms values. Delegates correctly (same bucketing: just now / Xm ago / Xh ago / Xd ago / date).
- **formatRelativeFromEpoch edge cases**: Returns null for 0, null, undefined. Returns null for negative values. Valid positive epoch delegates to `formatRelative(new Date(epochMs))`.

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/web typecheck` passes
- [ ] `pnpm --filter @tinyops/web lint` passes
- [ ] `formatRelativeFromEpoch` unit tests pass

#### Manual Verification:
- [ ] Connected integration cards show "Verified X min ago" with real timestamp
- [ ] Cards with unknown health show "Last verified: unknown" (not empty)
- [ ] "Check Now" appears in overflow menu AFTER "View Health"
- [ ] "Check Now" shows spinning icon and "Checking..." text while in progress
- [ ] "Check Now" is disabled during an active check (no double-fire)
- [ ] "Check Now" triggers a real backend probe (not cached result)
- [ ] Error toast shown if check fails (uses provider display name, not slug)
- [ ] HealthDetail modal shows "Sample data" badge on Recent Events section
- [ ] Sparkline area has title tooltip disclosing data is illustrative
- [ ] `HealthData` interface no longer contains orphaned `lastSync` field
- [ ] ARIA live region announces status changes for screen readers
- [ ] "Check Now" button has descriptive aria-label
- [ ] On mobile (375px), "events/day" metadata is hidden; "Verified" label remains visible
- [ ] No visual regression on cards without health data (email provider)
- [ ] HealthDetail `healthy` prop correctly receives boolean (not object)

---

## Phase 5: Billing Sync Status Line

### Overview
Add a minimal per-org "Last Stripe event" status indicator to the billing tab, visible to all team members (read-only). Billing managers see management actions; all members see sync health. The indicator labels honestly ("Last Stripe event: X ago") rather than implying full sync verification.

### Implementation:

#### 1. Track last processed timestamp per org
**File**: `apps/api/src/modules/billing/stripe-webhook.service.ts`
**Changes**: After successful event handling, store per-org timestamp in Redis with a 30-day TTL.

```typescript
private async updateLastProcessedAt(event: Stripe.Event): Promise<void> {
  if (!this.redis) return;

  // Extract orgId from event data for per-org scoping
  let orgId: string | undefined;
  const obj = event.data.object as Record<string, unknown>;
  if (obj.metadata && typeof obj.metadata === 'object') {
    orgId = (obj.metadata as Record<string, string>).orgId;
  }
  if (!orgId && typeof obj.customer === 'string') {
    // For subscription/invoice events, we can't easily get orgId without a DB lookup.
    // Store under the customer ID as a fallback key.
    orgId = obj.customer as string;
  }
  if (!orgId) return;

  try {
    await this.redis.set(
      `stripe-webhook:last-processed:${orgId}`,
      Date.now().toString(),
      'EX',
      30 * 24 * 60 * 60, // 30 day TTL
    );
  } catch {
    // Best-effort
  }
}

async getLastProcessedAt(orgId: string): Promise<{ lastProcessedAt: number | null }> {
  if (!this.redis) return { lastProcessedAt: null };

  try {
    // Try org ID first, then fall back to customer ID lookup
    const ts = await this.redis.get(`stripe-webhook:last-processed:${orgId}`);
    return { lastProcessedAt: ts ? parseInt(ts, 10) : null };
  } catch {
    return { lastProcessedAt: null };
  }
}
```

**Note**: For `customer.subscription.*` and `invoice.*` events, the orgId is not in metadata. The `handleEvent` caller already extracts it. A simpler approach: have `handleEvent` accept an optional orgId hint from the billing controller or extract it from the billing service after processing. For the initial implementation, we store under the orgId from `metadata` (covers `checkout.session.completed`) and accept that other event types may not update the timestamp. This is sufficient for the "last Stripe event" indicator — checkout events are the most important for user-visible confirmation.

#### 2. Add webhook sync status endpoint
**File**: `apps/api/src/modules/billing/billing.controller.ts`
**Changes**: Add a `GET /api/billing/webhook-status` endpoint. Available to all authenticated org members (not restricted to billing managers).

```typescript
@Get('webhook-status')
@UseGuards(JwtGuard, OrgGuard)
async getWebhookStatus(@Req() req: AuthenticatedRequest) {
  return this.webhookService.getLastProcessedAt(req.user.orgId);
}
```

#### 3. Add API client method
**File**: `apps/web/src/lib/api-client.ts`
**Changes**: Add `getWebhookStatus` method.

```typescript
getWebhookStatus: () =>
  request<{ lastProcessedAt: number | null }>('/api/billing/webhook-status'),
```

#### 4. Add BillingSyncStatus component
**File**: `apps/web/src/components/billing/billing-sync-status.tsx` (new file)
**Changes**: Honest "Last Stripe event" label. Fade-in animation to prevent layout shift. Available to all members (not just billing managers). Stale threshold increased to 48 hours with contextual hint.

```tsx
'use client';

import { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { apiClient } from '@/lib/api-client';
import { formatRelativeFromEpoch } from '@/lib/format-time';

export function BillingSyncStatus() {
  const [lastProcessed, setLastProcessed] = useState<number | null | undefined>(undefined);

  useEffect(() => {
    apiClient.getWebhookStatus()
      .then((res) => setLastProcessed(res.lastProcessedAt))
      .catch(() => setLastProcessed(null));
  }, []);

  if (lastProcessed === undefined) return null; // loading
  if (lastProcessed === null) return null; // no data — don't clutter

  const isStale = Date.now() - lastProcessed > 48 * 60 * 60 * 1000; // >48 hours
  const timeLabel = formatRelativeFromEpoch(lastProcessed);

  return (
    <AnimatePresence>
      <motion.div
        initial={{ opacity: 0, height: 0 }}
        animate={{ opacity: 1, height: 'auto' }}
        className="flex items-center gap-2 text-2xs text-content-tertiary"
      >
        <div className={`h-1.5 w-1.5 rounded-full flex-shrink-0 ${isStale ? 'bg-warning' : 'bg-success'}`} />
        <span title="Timestamp of the last billing webhook processed for your organization">
          Last Stripe event: {timeLabel ?? 'unknown'}
          {isStale && <span className="ml-1 text-content-tertiary/60">(normal if no recent billing changes)</span>}
        </span>
      </motion.div>
    </AnimatePresence>
  );
}
```

#### 5. Add BillingSyncStatus to billing tab
**File**: `apps/web/src/components/settings/billing-tab.tsx`
**Changes**: Render `BillingSyncStatus` between `RecoveryConfirmation` and hero card. Visible to all members with an active Stripe customer (not restricted to billing managers — it is read-only status, not a management action).

```tsx
import { BillingSyncStatus } from '@/components/billing/billing-sync-status';

// Inside the BillingTab return, after RecoveryConfirmation and before the hero card:
{hasStripeCustomer && <BillingSyncStatus />}
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- **getLastProcessedAt (Redis available, org key exists)**: Returns stored timestamp.
- **getLastProcessedAt (Redis available, no key)**: Returns `{ lastProcessedAt: null }`.
- **getLastProcessedAt (Redis null)**: Returns `{ lastProcessedAt: null }`.
- **updateLastProcessedAt**: Verifies Redis SET with per-org key and 30-day TTL.
- **updateLastProcessedAt (no orgId in metadata)**: Verifies no-op when orgId cannot be extracted.

#### Unit Tests (frontend):
- **formatRelativeFromEpoch**: Already covered in Phase 4 shared utility tests.

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/api typecheck` passes
- [ ] `pnpm --filter @tinyops/web typecheck` passes
- [ ] `pnpm --filter @tinyops/api lint` passes
- [ ] `pnpm --filter @tinyops/web lint` passes
- [ ] New unit tests pass

#### Manual Verification:
- [ ] All team members (not just billing managers) see "Last Stripe event: X ago" with green dot
- [ ] When no webhook has ever been processed for this org, nothing is shown
- [ ] When last event is >48h old, shows amber dot with "(normal if no recent billing changes)" hint
- [ ] Component fades in smoothly (no layout shift)
- [ ] Label says "Last Stripe event" (not "Billing synced" — honest about what it measures)
- [ ] Tooltip on hover explains what the indicator measures
- [ ] Redis key is per-org (not global)

---

## Testing Strategy

Tests are **not** optional or a trailing follow-up. The preferred approach is **TDD**:
- Write tests alongside or before implementation, not after
- Each phase above includes its own test specifications
- A phase is not complete until its tests are written and passing
- Use the `manage-tests` skill (planning mode) when specifying tests for each phase

**Test summary across all phases:**

| Phase | File | New Tests | Updated Tests |
|-------|------|-----------|---------------|
| 1 | `stripe-webhook.service.test.ts` | ~8 (atomic dedup, fallback, rollback, error paths) | ~12 (constructor: `new Service(billing, null)`) |
| 2 | `auth.controller.test.ts` | ~8 (Redis rate limit, fallback, fail-open, eviction paths) | ~0 (new file) |
| 3 | `integrations.service.test.ts` | ~6 (Redis health cache, fallback, wasHealthy, forceCheck) | ~12 (constructor: add `null` as 3rd arg, add `checkedAt` assertions) |
| 4 | `format-time.test.ts` | ~4 (formatRelativeFromEpoch delegation + null guards) | 0 |
| 5 | `stripe-webhook.service.test.ts` | ~5 (per-org lastProcessedAt, TTL, no-orgId) | 0 |

## Performance Considerations

- **Redis round-trips**: Stripe dedup uses 1 atomic `SET NX PX` call per event (replaces the previous 0 Redis calls). Health cache adds 1 GET per check (at most once per 10 minutes per provider). Password rate limiting adds 1 GET per check + 1 INCR on failure. All negligible at current scale.
- **Fallback Map sizes**: All three fallbacks are bounded (10K, 500, 500). Maximum combined memory: ~1MB worst case.
- **Cleanup intervals**: Only `AuthController` has a periodic cleanup interval (5 min). `IntegrationsService` relies on TTL-on-read and Redis TTL. `StripeWebhookService` relies on insertion-order eviction and Redis TTL.
- **No blocking operations**: All Redis calls are awaited but non-blocking to the event loop. Fallback paths are synchronous Map operations (microseconds).
- **Force-check rate limiting**: The `POST :provider/health/check` endpoint is protected by `JwtGuard + OrgGuard`. No additional rate limiting is needed since each check takes 3s max and users must be authenticated.

## Migration Notes

- **Zero-downtime deployment**: No database migrations. Redis keys are created on demand. Old in-memory data is simply lost on deploy (acceptable — it was per-instance anyway).
- **Backwards compatibility**: The `checkHealth` endpoint now returns `{ healthy: boolean, checkedAt: number }` instead of `{ healthy: boolean }`. Frontend code that only reads `.healthy` is unaffected. The `checkedAt` field is additive.
- **HTTP status codes**: Rate limit errors remain HTTP 400 (unchanged). No API contract breakage.
- **Redis key namespace**: All new keys use descriptive prefixes: `stripe-webhook:dedup:`, `stripe-webhook:last-processed:`, `auth:pwd-attempts:`, `health:`. No collision risk with existing keys (`throttle:`, `policy-webhook:`, etc.).
- **Rollback**: If issues arise, reverting the deploy restores the old in-memory behavior. No Redis key cleanup needed (keys expire via TTL).
- **Dedup semantic change**: Dedup state is now instance-scoped (was module-scoped). Without Redis, a new `StripeWebhookService` instance has a fresh dedup Map. With Redis, dedup persists across restarts. This is the intended design.

## References

- Original issue: [#246](https://github.com/Okekejr/tinyops/issues/246)
- Redis dedup template: `apps/api/src/modules/policies/policy-webhook.service.ts:438-468`
- Redis throttle template: `apps/api/src/common/guards/simple-throttle.guard.ts:9-74`
- Redis module: `apps/api/src/redis.module.ts`
- Business/Consumer/UX/Validation reviews: All agree on P0/P1/P2 priority and Redis approach
- Stripe retry docs: https://docs.stripe.com/webhooks#retries (72-hour retry window)
