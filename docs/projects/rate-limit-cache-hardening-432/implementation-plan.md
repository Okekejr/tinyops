## AI Context Summary

- **Purpose**: Harden all rate limiters and caches to work correctly in multi-instance deployments, add infrastructure observability UI, and improve user-facing rate limit feedback
- **Use When**: Implementing issue #432 — rate limiting and caching gaps that fail open
- **Key Components**: PoliciesController, NotificationsController, main.ts global limiter, ExecutorService orgPlanCache, OpsPulse, Health infrastructure sub-page, DegradedModeBanner, system-alert.listener
- **Critical Dependencies**: Redis (IORedis), BoundedMap, CacheRegistry, MemoryPressureService, existing throttle guard patterns
- **Common Patterns**: Redis-primary/BoundedMap-fallback, AppException with recoveryHint/retryAfterMs, EventEmitter2 system events, usePoll hooks
- **Related Files**: `apps/api/src/common/guards/simple-throttle.guard.ts`, `apps/api/src/common/bounded-map.ts`, `apps/web/src/components/webhooks/degraded-mode-banner.tsx`, `packages/shared/src/types/system-health.ts`

# Rate Limiting & Cache Hardening with Infrastructure Observability

## Skills To Be Used

- **manage-tests**: Use when implementing test files for Phases 1-3 (backend rate limit logic, cache invalidation, API endpoints)

## Overview

Issue #432 identifies four rate limiting and caching mechanisms that fail open in multi-instance deployments. This plan fixes all four backend issues, adds contextual error messages, implements org plan cache invalidation on upgrade, builds a Protection Confidence score, creates an infrastructure observability sub-page, and adds tiered alert correlation.

## Current State Analysis

### Key Discoveries:

- **Two throttle patterns exist**: `simple-throttle.guard.ts:39-41` uses `redis.incr()` + `redis.expire()` (two commands); `integrations-public-throttle.guard.ts:46` uses atomic `THROTTLE_INCR_SCRIPT` (Lua). We use the atomic Lua pattern for new rate limiters (safer under high concurrency).
- **BoundedMap** at `apps/api/src/common/bounded-map.ts:3-195` — supports maxSize, TTL, eviction ratio, CacheRegistry integration. `getStats()` returns `{ name, entries, hits, misses, evictions, estimatedBytes, maxSize, mode, hitRate, fillRatio }` (note: uses `entries` not `currentSize`, `evictions` not `evictionCount`, no `ttlMs` field).
- **ESLint rule** `tinyops/no-new-map-without-bounded` already catches plain `new Map()` — converting the four Maps will satisfy this rule.
- **Redis NOT injected** in PoliciesController or ExecutorService — must add `@Inject('REDIS') private readonly redis: IORedis | null` to both constructors. Redis IS already injected in NotificationsController.
- **EventEmitter2 NOT injected** in BillingService — must add it to emit plan-change events. Only `stripe-webhook.service.ts` in the billing module currently has it.
- **No Redis pub/sub precedent** in the codebase — the pub/sub pattern for cache invalidation is new. Must include full lifecycle management (subscriber stored as property, cleanup in `onModuleDestroy`, error handler on subscriber connection, shutdown guard).
- **Policy webhook controller** at `policy-webhook.controller.ts:51` already extracts `x-forwarded-for` — pattern exists for IP derivation.
- **Stripe webhook** at `stripe-webhook.service.ts:396` already calls `refreshLastProcessedKey()` after plan changes — but this doesn't invalidate the executor's `orgPlanCache`.
- **OpsPulse** at `ops-pulse.tsx:120-126` already handles `infraDegraded` state — can be extended with Infrastructure Confidence.
- **SystemHealthResponse** at `packages/shared/src/types/system-health.ts:10-26` already has `rateLimiter` and `policyRateLimiter` modes — extend with detailed metrics.
- **DegradedModeBanner** at `degraded-mode-banner.tsx:19-35` already has flapping detection and recovery — extend with alert correlation.
- **Existing semantic tokens**: `border-edge`, `text-content-primary/secondary/tertiary`, `bg-surface-primary/secondary/tertiary`, `text-status-warning/danger`. NEVER use `border-border`, `text-muted-foreground`, or generic Tailwind grays.
- **Error code**: Plan limit errors use `PLAN_LIMIT_EXCEEDED` (not `PLAN_LIMIT_REACHED`). Must match `packages/shared/src/constants/error-codes.ts:6`.
- **Existing `ProtectionPulse`** component shows analytics-based protection. Our new concept is "Infrastructure Confidence" (distinct name to avoid confusion).

## What We're NOT Doing

- Building a full Grafana-style APM dashboard (we build a focused infrastructure panel)
- Changing the policy webhook rate limiter architecture (already fixed in #333/#299)
- Adding per-tenant configurable rate limits (future feature)
- Real-time WebSocket streaming of infrastructure events (polling is sufficient)
- Changing the global express-rate-limit library (we only fix the keyGenerator)

## Implementation Approach

**Strategy**: Fix backend issues first (Phase 1-2), then add contextual error improvements (Phase 3), then build the frontend observability layer (Phase 4-6). Each phase is independently shippable and testable.

---

## Phase 1: Backend — Redis-Backed Rate Limits & Bounded Caches

### Overview
Replace all four in-memory Maps with Redis-primary/BoundedMap-fallback implementations. Fix the global rate limiter anonymous bucket.

### Implementation:

#### 1.1 PoliciesController — Replace `retryTimestamps` with Redis
**File**: `apps/api/src/modules/policies/policies.controller.ts`
**Changes**: 
1. **Add Redis injection** to the constructor (it does NOT currently have it):
   ```typescript
   constructor(
     @Inject('REDIS') private readonly redis: IORedis | null, // ADD THIS
     private readonly policiesService: PoliciesService,
     private readonly enforcementService: EnforcementService,
     private readonly evalQueueService: PolicyEvaluationQueueService,
   ) {}
   ```
2. Add imports: `import { Inject, HttpStatus } from '@nestjs/common'`, `import IORedis from 'ioredis'`
3. Remove the plain Map and `checkRateLimit` method. Replace with atomic Lua pattern matching `integrations-public-throttle.guard.ts`.

```typescript
// Remove lines 36, 44-60:
// private readonly retryTimestamps = new Map<string, number>();
// private checkRateLimit(...)

// Add:
import { BoundedMap } from '../../common/bounded-map';
import { CACHE_NAMES } from '../../common/cache-names';
import { THROTTLE_INCR_SCRIPT } from '../../common/redis/throttle-incr-script';

private static readonly RETRY_WINDOW_S = 30;
private readonly retryFallback = new BoundedMap<string, { count: number; resetAt: number }>({
  maxSize: 500,
  ttlMs: 45_000, // 1.5x window
  mode: 'count',
  name: CACHE_NAMES.THROTTLE_POLICY_RETRY,
});

private async checkRetryRateLimit(orgId: string): Promise<void> {
  const key = `throttle:policy-retry:${orgId}`;
  if (this.redis) {
    try {
      const count = await this.redis.eval(
        THROTTLE_INCR_SCRIPT, 1, key, String(PoliciesController.RETRY_WINDOW_S),
      ) as number;
      if (count > 1) {
        const ttl = await this.redis.ttl(key);
        throw new AppException({
          code: 'RATE_LIMITED',
          message: 'This policy is still processing. You can check again shortly.',
          status: HttpStatus.TOO_MANY_REQUESTS,
          details: {
            retryAfter: Math.max(ttl, 1),
            retryAfterMs: Math.max(ttl, 1) * 1000,
            resource: 'policy-retry',
            limit: 1,
            window: '30 seconds',
          },
          recoverable: true,
          recoveryHint: `You can retry in ${Math.max(ttl, 1)} seconds.`,
        });
      }
      return;
    } catch (err) {
      if (err instanceof AppException) throw err;
      // Fall through to memory fallback
    }
  }
  this.checkRetryFallback(orgId);
}

private checkRetryFallback(orgId: string): void {
  const key = `policy-retry:${orgId}`;
  const entry = this.retryFallback.get(key);
  const now = Date.now();
  if (entry && now < entry.resetAt) {
    const retryAfterMs = entry.resetAt - now;
    throw new AppException({
      code: 'RATE_LIMITED',
      message: 'This policy is still processing. You can check again shortly.',
      status: HttpStatus.TOO_MANY_REQUESTS,
      details: {
        retryAfter: Math.ceil(retryAfterMs / 1000),
        retryAfterMs,
        resource: 'policy-retry',
        limit: 1,
        window: '30 seconds',
      },
      recoverable: true,
      recoveryHint: `You can retry in ${Math.ceil(retryAfterMs / 1000)} seconds.`,
    });
  }
  this.retryFallback.set(key, { count: 1, resetAt: now + PoliciesController.RETRY_WINDOW_S * 1000 });
}
```

4. Update `retryPolicyEvaluation()` at line 350 to call `await this.checkRetryRateLimit(orgId)` instead of `this.checkRateLimit(...)`.
5. **Frontend** (wherever the retry endpoint is called, e.g., violations/[id]/page.tsx):
   - On 429 response, extract `retryAfterMs` from the error details
   - Set button to disabled state with countdown display: "Retry in {X}s"
   - Use a `useState<number | null>(null)` for remaining ms and a 1-second `setInterval` to decrement
   - When countdown reaches 0: clear interval, re-enable button, flash opacity from 0.5 → 1 (transition)
   - Do NOT rely solely on the toast — the button itself must show the disabled/countdown state
   - Pattern matches the test digest countdown spec in Phase 3.4

#### 1.2 NotificationsController — Replace `testDigestTimestamps` with Redis
**File**: `apps/api/src/modules/notifications/notifications.controller.ts`
**Changes**: Remove plain Map (line 109), cleanup interval (lines 113-122). Remove `implements OnModuleInit, OnModuleDestroy` from the class declaration and the corresponding imports (since the lifecycle hooks are only used for the Map cleanup timer). Replace with Redis SET NX + BoundedMap fallback.

```typescript
// Remove lines 109-122:
// private testDigestTimestamps = new Map<string, number>();
// private readonly TEST_DIGEST_WINDOW_MS = 300_000;
// onModuleInit() { setInterval... }
// onModuleDestroy() { clearInterval... }

// Add:
private static readonly TEST_DIGEST_WINDOW_S = 300;
private readonly testDigestFallback = new BoundedMap<string, number>({
  maxSize: 200,
  ttlMs: 450_000, // 1.5x window
  mode: 'count',
  name: CACHE_NAMES.THROTTLE_TEST_DIGEST,
});

// Replace rate limit check in sendTestDigest (lines 130-138):
private async checkTestDigestRateLimit(userId: string): Promise<void> {
  const key = `throttle:test-digest:${userId}`;
  if (this.redis) {
    try {
      const result = await this.redis.set(key, '1', 'EX', NotificationsController.TEST_DIGEST_WINDOW_S, 'NX');
      if (result === null) {
        const ttl = await this.redis.ttl(key);
        const retryAfterMs = Math.max(ttl, 1) * 1000;
        throw new AppException({
          code: ErrorCode.RATE_LIMITED,
          message: 'You can send one test digest every 5 minutes.',
          status: HttpStatus.TOO_MANY_REQUESTS,
          details: {
            retryAfter: Math.max(ttl, 1),
            retryAfterMs,
            resource: 'test-digest',
            limit: 1,
            window: '5 minutes',
          },
          recoverable: true,
          recoveryHint: `Next test available in ${Math.ceil(retryAfterMs / 60000)} minutes.`,
        });
      }
      return;
    } catch (err) {
      if (err instanceof AppException) throw err;
      // Fall through to memory fallback
    }
  }
  this.checkTestDigestFallback(userId);
}

private checkTestDigestFallback(userId: string): void {
  const key = `test-digest:${userId}`;
  const lastSent = this.testDigestFallback.get(key);
  const now = Date.now();
  if (lastSent && now - lastSent < NotificationsController.TEST_DIGEST_WINDOW_S * 1000) {
    const remaining = NotificationsController.TEST_DIGEST_WINDOW_S * 1000 - (now - lastSent);
    throw new AppException({
      code: ErrorCode.RATE_LIMITED,
      message: 'You can send one test digest every 5 minutes.',
      status: HttpStatus.TOO_MANY_REQUESTS,
      details: {
        retryAfter: Math.ceil(remaining / 1000),
        retryAfterMs: remaining,
        resource: 'test-digest',
        limit: 1,
        window: '5 minutes',
      },
      recoverable: true,
      recoveryHint: `Next test available in ${Math.ceil(remaining / 60000)} minutes.`,
    });
  }
  this.testDigestFallback.set(key, now);
}
```

#### 1.3 Global Rate Limiter — Fix Anonymous Bucket Keying
**File**: `apps/api/src/main.ts`
**Changes**: Update the `keyGenerator` (lines 36-39) to eliminate the single shared `'anonymous'` bucket.

Note: `trust proxy` is already set to `1` (line 21), so Express populates `req.ip` from `x-forwarded-for` in most proxy scenarios. The `x-forwarded-for` manual extraction is redundant in normal operation but provides defense-in-depth for edge cases where Express's parsing fails. The real fix is replacing the shared `'anonymous'` string with a per-source key.

```typescript
// Replace keyGenerator:
keyGenerator: (req: Request) => {
  const authed = req as AuthenticatedRequest;
  if (authed.user?.orgId) return authed.user.orgId;
  if (req.ip) return req.ip;
  return `anon:${req.socket.remoteAddress ?? 'unknown'}`;
},
```

#### 1.4 ExecutorService — Convert `orgPlanCache` to BoundedMap
**File**: `apps/api/src/modules/engine/executor.service.ts`
**Changes**: Replace plain Map (lines 307-309) and manual eviction (lines 332-341) with BoundedMap.

```typescript
// Remove lines 307-309 and 332-341:
// private static readonly MAX_CACHE_SIZE = 1000;
// private orgPlanCache = new Map<...>();
// private static readonly PLAN_CACHE_TTL = 30_000;
// private evictOldestEntries() {...}

// Add:
import { BoundedMap } from '../../common/bounded-map';
import { CACHE_NAMES } from '../../common/cache-names';

private readonly orgPlanCache = new BoundedMap<string, { plan: PlanType; fetchedAt: number }>({
  maxSize: 1000,
  ttlMs: 30_000,
  mode: 'count',
  name: CACHE_NAMES.EXECUTOR_ORG_PLAN,
});
```

Update the cache access at lines 311-330 to use `this.orgPlanCache.get(orgId)` and `this.orgPlanCache.set(orgId, ...)` (BoundedMap handles TTL and eviction automatically). Remove the manual `evictOldestEntries()` call.

#### 1.5 Add New Cache Names
**File**: `apps/api/src/common/cache-names.ts`
**Changes**: Add new throttle/cache name constants.

```typescript
// Add to existing CACHE_NAMES object:
THROTTLE_POLICY_RETRY: 'throttle-policy-retry',
THROTTLE_TEST_DIGEST: 'throttle-test-digest',
EXECUTOR_ORG_PLAN: 'executor-org-plan',
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- **PoliciesController.checkRetryRateLimit**: Verify Redis path enforces 30s cooldown, verify fallback path works when Redis is null, verify proper AppException with retryAfterMs details
- **NotificationsController.checkTestDigestRateLimit**: Verify Redis SET NX pattern enforces 5-min window, verify fallback enforces same window, verify error includes accurate remaining time
- **main.ts keyGenerator**: Verify org-keyed when authenticated, IP-keyed when unauthenticated with IP, forwarded-for-keyed when no IP but header present, unique anonymous key as last resort
- **ExecutorService orgPlanCache**: Verify BoundedMap TTL behavior, verify CacheRegistry integration

#### Integration Tests:
- Policy retry endpoint returns 429 with correct `retryAfterMs` on rapid retry
- Test digest endpoint returns 429 with correct timing after first send
- Global rate limiter applies different buckets per source

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/api lint` passes (no `no-new-map-without-bounded` violations)
- [ ] `pnpm --filter @tinyops/api test` passes
- [ ] TypeScript compilation succeeds

#### Manual Verification:
- [ ] Policy retry returns 429 with `retryAfterMs` on second attempt within 30s
- [ ] Test digest returns 429 with remaining time on second attempt within 5min
- [ ] Global limiter logs different keys for different sources (check logs)

---

## Phase 2: Backend — Org Plan Cache Invalidation on Upgrade

### Overview
Add event-driven cache invalidation so users see their new plan immediately after upgrading, not after a 30s TTL expiry.

### Implementation:

#### 2.1 Emit Cache Invalidation Event from Billing
**File**: `apps/api/src/modules/billing/billing.service.ts`
**Changes**: 
1. **Add EventEmitter2 injection** (it does NOT currently have it — constructor at lines 70-77 only has Redis, paymentFailureQueue, NotificationsService, RecipientResolver, SystemEventListener, RulesService):
   ```typescript
   import { EventEmitter2 } from '@nestjs/event-emitter';
   
   constructor(
     @Inject('REDIS') private readonly redis: IORedis | null,
     private readonly eventEmitter: EventEmitter2, // ADD THIS
     // ... existing deps
   ) {}
   ```
2. After plan upgrade DB write, emit an event that the executor can listen to:

```typescript
// After the db.update in handleCheckoutCompleted (around line 397):
this.eventEmitter.emit('org.plan-changed', { orgId, newPlan });

// After the db.update in handleSubscriptionUpdated (around line 436):
this.eventEmitter.emit('org.plan-changed', { orgId, newPlan });
```

#### 2.2 Listen for Plan Change in ExecutorService
**File**: `apps/api/src/modules/engine/executor.service.ts`
**Changes**: 
1. **Add Redis injection** (not currently present):
   ```typescript
   import { Inject } from '@nestjs/common';
   import IORedis from 'ioredis';
   
   constructor(
     @Inject('REDIS') private readonly redis: IORedis | null, // ADD THIS
     // ... existing deps
   ) {}
   ```
2. **Implement `OnModuleInit` and `OnModuleDestroy`** interfaces (not currently implemented on this service):
   ```typescript
   import { OnModuleInit, OnModuleDestroy } from '@nestjs/common';
   export class ExecutorService implements OnModuleInit, OnModuleDestroy { ... }
   ```
3. Add an `@OnEvent` listener to invalidate the specific org's cache entry.

#### 2.3 Add Redis Pub/Sub for Multi-Instance Invalidation
**File**: `apps/api/src/modules/engine/executor.service.ts`
**Changes**: For multi-instance, broadcast invalidation via Redis pub/sub so all instances evict the entry. This is a NEW pattern in the codebase (no existing pub/sub usage), so lifecycle must be fully explicit.

```typescript
import { OnEvent } from '@nestjs/event-emitter';

private static readonly PLAN_INVALIDATION_CHANNEL = 'org:plan-invalidated';
private subscriber: IORedis | null = null;
private destroyed = false;

async onModuleInit(): Promise<void> {
  if (this.redis) {
    try {
      this.subscriber = this.redis.duplicate();
      this.subscriber.on('error', (err) => {
        log.warn({ err: String(err) }, 'Plan invalidation subscriber error');
      });
      await this.subscriber.subscribe(ExecutorService.PLAN_INVALIDATION_CHANNEL);
      this.subscriber.on('message', (_channel: string, orgId: string) => {
        if (!this.destroyed) {
          this.orgPlanCache.delete(orgId);
        }
      });
    } catch (err) {
      log.warn({ err: String(err) }, 'Failed to setup plan invalidation subscriber');
      this.subscriber = null;
    }
  }
}

async onModuleDestroy(): Promise<void> {
  this.destroyed = true;
  if (this.subscriber) {
    try {
      await this.subscriber.unsubscribe(ExecutorService.PLAN_INVALIDATION_CHANNEL);
      this.subscriber.disconnect();
    } catch (err) {
      log.warn({ err: String(err) }, 'Plan invalidation subscriber cleanup failed during shutdown');
    }
    this.subscriber = null;
  }
}

@OnEvent('org.plan-changed')
async handlePlanChanged(payload: { orgId: string }): Promise<void> {
  this.orgPlanCache.delete(payload.orgId);
  if (this.redis) {
    await this.redis.publish(ExecutorService.PLAN_INVALIDATION_CHANNEL, payload.orgId)
      .catch(err => log.error({ err: String(err), orgId: payload.orgId }, 'Failed to publish plan invalidation'));
  }
}
```

#### 2.4 Frontend — Auto-Retry on Stale Plan Limit Errors
**File**: `apps/web/src/lib/error-toast.ts`
**Changes**: When a user hits a plan limit error after upgrading, auto-refresh the plan cache in the background and show guidance. Use the CORRECT error code `PLAN_LIMIT_EXCEEDED` (not `PLAN_LIMIT_REACHED` which doesn't exist).

```typescript
// In showErrorToast, add handling for PLAN_LIMIT_EXCEEDED:
if (code === 'PLAN_LIMIT_EXCEEDED') {
  // Auto-refresh plan in background, then prompt retry
  apiClient.refreshOrgPlan()
    .then(() => {
      toast.success('Plan data refreshed. Please try your action again.', {
        id: 'plan-refreshed',
        duration: 5000,
      });
    })
    .catch(() => {
      // Auto-refresh failed — nudge user toward manual button
      toast.warning('Automatic refresh failed. Use the "Refresh plan" button to try manually.', {
        id: 'plan-refresh-failed',
        duration: 8000,
      });
    });
  
  action = {
    label: 'Refresh plan',
    onClick: async () => {
      try {
        await apiClient.refreshOrgPlan();
        toast.success('Plan data refreshed. Please try again.');
      } catch {
        toast.error('Could not refresh. Please reload the page.');
      }
    },
  };
}
```

**Post-checkout experience**: After successful Stripe checkout redirect, show a persistent full-width success banner on the billing page: "You're now on [Plan]. All features are active." Do NOT rely solely on a toast for this critical confirmation moment. The cache invalidation event (Phase 2.1) fires from the Stripe webhook before the user returns to the app, so in most flows the plan is already updated.

#### 2.5 Add Plan Refresh Endpoint (with rate limiting)
**File**: `apps/api/src/modules/billing/billing.controller.ts`
**Changes**: Add a lightweight endpoint that forces orgPlanCache eviction for the requesting org. Delegate the event emission to `BillingService` (which now has EventEmitter2 per Phase 2.1) rather than emitting from the controller directly. Rate-limit to prevent abuse (5 requests per minute per org).

```typescript
@Post('refresh-plan')
@UseGuards(JwtGuard, OrgGuard)
@Throttle({ default: { limit: 5, ttl: 60 } })
async refreshPlan(@Req() req: AuthenticatedRequest): Promise<{ plan: string }> {
  // Delegate to service (which has EventEmitter2 injected):
  return this.billingService.refreshPlanCache(req.user.orgId);
}
```

**File**: `apps/api/src/modules/billing/billing.service.ts`
**Changes**: Add the refresh method:
```typescript
async refreshPlanCache(orgId: string): Promise<{ plan: string }> {
  this.eventEmitter.emit('org.plan-changed', { orgId });
  const org = await this.getOrgPlan(orgId);
  return { plan: org.plan };
}
```

Note: If `@Throttle` decorator is not available in this controller, apply the `SimpleThrottleGuard` pattern with 5 req/60s limit instead.

**File**: `apps/web/src/lib/api-client.ts`
**Changes**: Add the client method (using the module-level `request<T>()` pattern, not class-style `this.get`):
```typescript
refreshOrgPlan: () => request<{ plan: string }>('/api/billing/refresh-plan', { method: 'POST' }),
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- **ExecutorService.handlePlanChanged**: Verify cache entry deleted after event
- **BillingService plan change**: Verify `org.plan-changed` event emitted after DB update
- **Redis pub/sub**: Verify message published on plan change, verify subscriber evicts cache

#### Integration Tests:
- Upgrade plan → immediately evaluate policy → correct plan limits applied (no 30s wait)
- `POST /api/billing/refresh-plan` → cache invalidated → next request uses fresh plan

### Success Criteria:

#### Automated Verification:
- [ ] Unit tests for cache invalidation pass
- [ ] TypeScript compilation succeeds
- [ ] Lint passes

#### Manual Verification:
- [ ] Upgrade from Free → Pro, immediately create 6th rule — succeeds without waiting
- [ ] "Refresh plan" button in error toast triggers cache eviction

---

## Phase 3: Backend — Source-Based Throttling & Contextual Errors

### Overview
Change the IntegrationsPublicThrottleGuard from IP-based to source-based keying. Add contextual "why" information to all rate limit errors.

### Implementation:

#### 3.1 IntegrationsPublicThrottleGuard — Source-Based Keying
**File**: `apps/api/src/common/guards/integrations-public-throttle.guard.ts`
**Changes**: Key by installation/org identifier when available, falling back to IP.

**Important**: Do NOT use GitHub delivery ID (it's a UUID unique per delivery — using it would give each webhook its own bucket, effectively disabling rate limiting). Instead use `X-GitHub-Hook-Installation-Target-ID` (stable per GitHub org/repo installation).

```typescript
// Replace IP-only keying (lines 33-42):
async canActivate(context: ExecutionContext): Promise<boolean> {
  const request = context.switchToHttp().getRequest<Request>();
  const headers = request.headers;

  // Prefer source-based keying: GitHub installation target (stable per org), or IP
  const installationTarget = headers['x-github-hook-installation-target-id'] as string | undefined;
  const sourceKey = installationTarget
    ? `github-install:${installationTarget}`
    : null;

  const ip = (headers['x-forwarded-for'] as string)?.split(',')[0]?.trim()
    ?? request.ip
    ?? request.socket.remoteAddress
    ?? 'unknown';

  const identifier = sourceKey ?? ip;
  const key = `throttle:integrations-public:${identifier}`;

  if (this.redis) {
    return this.checkRedis(key, identifier);
  }
  return this.checkFallback(key, identifier);
}
```

Note: Rename the `ip` parameter in `checkRedis(key: string, ip: string)` and `checkFallback(key: string, ip: string)` to `sourceKey: string` since it now may be an installation ID rather than an IP. Update log fields from `{ ip, count }` to `{ source: sourceKey, count }`.

Update error message to include source attribution:

```typescript
throw new AppException({
  code: ErrorCode.RATE_LIMITED,
  message: 'Too many webhook requests from this source.',
  status: HttpStatus.TOO_MANY_REQUESTS,
  details: {
    retryAfter,
    retryAfterMs: retryAfter * 1000,
    retryAt: new Date(Date.now() + retryAfter * 1000).toISOString(),
    source: sourceIdentifier,
    resource: 'webhook-ingestion',
    current: count,
    limit: MAX_HITS,
    window: `${WINDOW_S} seconds`,
  },
  recoverable: true,
  recoveryHint: `Source "${sourceIdentifier}" exceeded ${MAX_HITS} requests per ${WINDOW_S}s. Try again in ${retryAfter} seconds.`,
});
```

#### 3.2 Standardize Rate Limit Error Details Across All Guards
**File**: All throttle guards
**Changes**: Ensure every rate limit AppException includes these standard details:

```typescript
details: {
  retryAfter: number,      // seconds
  retryAfterMs: number,    // milliseconds
  resource: string,        // what's being limited
  current: number,         // current usage
  limit: number,           // max allowed
  window: string,          // human-readable window
  source?: string,         // who triggered it (if identifiable)
}
```

Update these files to include the standard details:
- `simple-throttle.guard.ts` — add `resource: 'slug-check'`, `current`, `limit`, `window`
- `resend-webhook-throttle.guard.ts` — add `resource: 'resend-webhook'`, `current`, `limit`, `window`
- `integrations-public-throttle.guard.ts` — already updated above
- `account-deletion-throttle.guard.ts` — add `resource: 'account-deletion'`, `current`, `limit`, `window`
- `unsubscribe-throttle.guard.ts` — add `resource: 'unsubscribe'`, `current`, `limit`, `window`

#### 3.3 Frontend — Display Contextual Rate Limit Information
**File**: `apps/web/src/lib/format-error.ts`
**Changes**: Enhance the RATE_LIMITED formatter to show human-readable resource names and timing. Map internal resource names to user vocabulary.

```typescript
// Resource name humanization map (internal → user-friendly):
const RESOURCE_LABELS: Record<string, string> = {
  'policy-retry': 'policy check',
  'test-digest': 'test email',
  'webhook-ingestion': 'webhook delivery',
  'slug-check': 'checking availability',
  'resend-webhook': 'email webhook',
  'account-deletion': 'account deletion',
  'unsubscribe': 'unsubscribe',
};

RATE_LIMITED: (e) => {
  const retryMs = e.details?.retryAfterMs;
  const resource = e.details?.resource;
  const hint = e.recoveryHint;

  // Prefer server-provided recovery hint (already human-readable)
  if (hint) {
    return { message: hint };
  }
  // Humanize resource name for display
  const label = resource ? (RESOURCE_LABELS[resource] ?? resource) : null;
  if (typeof retryMs === 'number' && label) {
    return { message: `Rate limit reached for ${label}. Try again in ${Math.ceil(retryMs / 1000)}s.` };
  }
  if (typeof retryMs === 'number') {
    return { message: `Rate limit reached. Try again in ${Math.ceil(retryMs / 1000)}s.` };
  }
  return { message: 'Rate limit reached. Try again in a moment.' };
},
```

**File**: `apps/web/src/lib/format-error.test.ts`
**Changes**: Update existing tests to cover the new contextual formatting, including humanized resource labels.

#### 3.4 Frontend — Fix Cooldown Mismatch (Test Digest)
**File**: `apps/web/src/components/settings/notifications-tab.tsx` (line 348)
**Changes**: Replace the hardcoded 30s frontend cooldown (`setTimeout(() => setTestDigestCooldown(false), 30000)`) with the server-returned `retryAfterMs`. Also replace the bare `catch` block with `showErrorToast(err)` so contextual rate limit messages surface properly.

```typescript
// Replace the hardcoded 30s timeout with server-driven cooldown:
try {
  await apiClient.sendTestDigest();
  toast.success('Test digest sent. Check your inbox in 1-2 minutes.');
  setTestDigestCooldown(true);
  setTimeout(() => setTestDigestCooldown(false), 300_000); // 5 min matches backend
} catch (err) {
  showErrorToast(err);
  // Extract server-returned cooldown duration
  const retryMs = err instanceof ApiError ? err.details?.retryAfterMs : null;
  if (typeof retryMs === 'number') {
    setTestDigestCooldown(true);
    setTestCooldownRemainingMs(retryMs); // new state for countdown display
    setTimeout(() => setTestDigestCooldown(false), retryMs);
  }
}
```

**Countdown display on button**: Show a visible countdown timer on the button face ("Try again in 4:32") using `testCooldownRemainingMs` state with a 1-second interval decrement. When countdown reaches 0, re-enable the button with a subtle success flash (opacity transition from 0.5 → 1).

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- **IntegrationsPublicThrottleGuard**: Verify source-based keying extracts `X-GitHub-Hook-Installation-Target-ID`, verify IP fallback when no source headers, verify error includes source attribution
- **format-error.ts**: Verify contextual message includes resource name and timing
- **All throttle guards**: Verify standard details object in AppException

#### Integration Tests:
- Two different webhook sources can each make 60 requests without blocking each other
- Rate limit error response includes all standard detail fields

### Success Criteria:

#### Automated Verification:
- [ ] All throttle guard unit tests pass with standard details
- [ ] Frontend format-error tests pass
- [ ] Lint and type check pass

#### Manual Verification:
- [ ] Webhook from source A at 61 requests gets 429 with source attribution
- [ ] Webhook from source B simultaneously succeeds (not blocked by A's traffic)
- [ ] Toast shows "Rate limit reached for webhook-ingestion. Try again in Xs."
- [ ] Test digest button shows accurate 5-minute countdown (not 30s)

---

## Phase 4: Frontend — Infrastructure Confidence Score & OpsPulse Enhancement

### Overview
Add an Infrastructure Confidence score (0-100) that summarizes how strongly infrastructure protections are enforced. Display it in the sidebar OpsPulse component. Named "Infrastructure Confidence" (not "Protection Confidence") to avoid confusion with the existing `ProtectionPulse` component which shows analytics-based protection scores.

### Implementation:

#### 4.1 Shared Types — Infrastructure Confidence & Infrastructure Detail
**File**: `packages/shared/src/types/system-health.ts`
**Changes**: Add new types for detailed infrastructure health. Note: `CacheHealthEntry` uses field names that match the frontend display (not the raw `CacheStats` fields — the backend mapping handles translation).

```typescript
export interface RateLimiterDetail {
  name: string;
  mode: RateLimitMode;
  transitionedAt: string | null;
  currentLoad: number; // percentage of capacity used
  limit: number;
  windowMs: number;
}

export interface CacheHealthEntry {
  name: string;
  capacity: number;      // maps from CacheStats.maxSize
  currentSize: number;   // maps from CacheStats.entries
  fillRatio: number;     // maps from CacheStats.fillRatio
  evictionCount: number; // maps from CacheStats.evictions
  ttlMs: number;         // sourced from BoundedMap instance options (not in CacheStats)
  hitRate: number;       // maps from CacheStats.hitRate
}

export interface InfraEvent {
  timestamp: string;
  type: 'transition' | 'eviction' | 'pressure' | 'recovery';
  component: string;
  detail: string;
  severity: 'info' | 'warning' | 'danger';
}

export interface InfraHealthDetail {
  infraConfidence: number; // 0-100
  infraConfidenceLabel: string; // human-readable: "All protections active" / "Some using backup" / "Multiple degraded"
  rateLimiters: RateLimiterDetail[];
  caches: CacheHealthEntry[];
  events: InfraEvent[];
  instanceCount: number;
  redisConnected: boolean;
  redisLatencyMs: number | null;
}
```

#### 4.2 Backend — Infrastructure Confidence Calculation Endpoint
**File**: `apps/api/src/modules/system/system.controller.ts`
**Changes**: Add endpoint that calculates Infrastructure Confidence and returns infrastructure detail.

```typescript
@Get('health/infrastructure')
@UseGuards(JwtGuard, OrgGuard, RoleGuard)
@Roles('owner', 'admin')
async getInfrastructureHealth(): Promise<InfraHealthDetail> {
  return this.systemService.getInfrastructureHealth();
}
```

**File**: `apps/api/src/modules/system/system.service.ts`
**Changes**: Implement the calculation. Note the `CacheStats` → `CacheHealthEntry` field mapping (CacheStats uses `entries`, `evictions`, `maxSize` — not `currentSize`, `evictionCount`, `capacity`).

To get `ttlMs`, we need to extend `BoundedMap.getStats()` to include the TTL value OR access it from a separate registry. Simpler: extend `CacheStats` interface with an optional `ttlMs` field and populate it from `BoundedMap`.

```typescript
// In bounded-map.ts, extend getStats() to include ttlMs:
getStats(): CacheStats {
  return {
    name: this.name,
    entries: this.map.size,
    hits: this.hits,
    misses: this.misses,
    evictions: this.evictionCount,
    estimatedBytes: this.totalBytes,
    maxSize: this.maxSize,
    mode: this.mode,
    hitRate: ...,
    fillRatio: ...,
    ttlMs: this.ttlMs, // ADD THIS
  };
}
```

```typescript
async getInfrastructureHealth(): Promise<InfraHealthDetail> {
  const redisConnected = !!this.redis;
  let redisLatencyMs: number | null = null;

  if (this.redis) {
    const start = Date.now();
    await this.redis.ping();
    redisLatencyMs = Date.now() - start;
  }

  // Gather cache stats from registry — map CacheStats fields to CacheHealthEntry fields
  const allStats = cacheRegistry.getAllStats();
  const caches: CacheHealthEntry[] = allStats.map(s => ({
    name: s.name,
    capacity: s.maxSize,        // CacheStats.maxSize → CacheHealthEntry.capacity
    currentSize: s.entries,     // CacheStats.entries → CacheHealthEntry.currentSize
    fillRatio: s.fillRatio,
    evictionCount: s.evictions, // CacheStats.evictions → CacheHealthEntry.evictionCount
    ttlMs: s.ttlMs,             // CacheStats.ttlMs (added above, always present) → CacheHealthEntry.ttlMs
    hitRate: s.hitRate,
  }));

  // Gather rate limiter statuses
  const rateLimiters: RateLimiterDetail[] = [
    {
      name: 'global',
      mode: redisConnected ? 'redis' : 'memory-fallback',
      transitionedAt: null,
      currentLoad: 0,
      limit: 1000,
      windowMs: 60_000,
    },
    // Add policy, webhook, integrations limiters from their respective services
  ];

  // Calculate Infrastructure Confidence
  const confidence = this.calculateInfraConfidence(redisConnected, caches, rateLimiters);

  // Gather recent events from infra event buffer
  const events = this.infraEventBuffer.getRecent(50);

  return {
    infraConfidence: confidence.score,
    infraConfidenceLabel: confidence.label,
    rateLimiters,
    caches,
    events,
    instanceCount: 1, // Will be dynamic with multi-instance
    redisConnected,
    redisLatencyMs,
  };
}

private calculateInfraConfidence(
  redisConnected: boolean,
  caches: CacheHealthEntry[],
  rateLimiters: RateLimiterDetail[],
): { score: number; label: string } {
  let score = 100;

  // Redis down = major deduction (don't also deduct per-limiter since they are a consequence)
  if (!redisConnected) {
    score -= 30;
  } else {
    // Only deduct per-limiter fallback when Redis IS connected (indicates per-service issue)
    const fallbackCount = rateLimiters.filter(r => r.mode === 'memory-fallback').length;
    score -= fallbackCount * 10;
  }

  // Caches at high fill ratio
  const highFillCaches = caches.filter(c => c.fillRatio > 0.9);
  score -= highFillCaches.length * 5;

  // Caches at critical fill
  const criticalCaches = caches.filter(c => c.fillRatio > 0.95);
  score -= criticalCaches.length * 10;

  score = Math.max(0, Math.min(100, score));

  // Human-readable label
  const label = score >= 80
    ? 'All protections active'
    : score >= 50
      ? 'Some protections using backup methods'
      : 'Multiple protections degraded';

  return { score, label };
}
```

#### 4.3 Infrastructure Event Buffer
**File**: `apps/api/src/common/infra-event-buffer.ts` (new file)
**Changes**: Ring buffer that stores recent infrastructure events for the timeline. Uses index-based wrapping (not `Array.shift()` which is O(n)) for proper ring buffer performance.

```typescript
import { Injectable } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { InfraEvent } from '@tinyops/shared';

@Injectable()
export class InfraEventBuffer {
  private readonly buffer: (InfraEvent | null)[];
  private writeIndex = 0;
  private count = 0;
  private static readonly MAX_EVENTS = 200;

  constructor() {
    this.buffer = new Array(InfraEventBuffer.MAX_EVENTS).fill(null);
  }

  @OnEvent('infra.pressure')
  @OnEvent('infra.transition')
  @OnEvent('infra.eviction')
  @OnEvent('infra.recovery')
  handleEvent(payload: { type: string; component: string; detail: string; severity: 'info' | 'warning' | 'danger' }): void {
    this.buffer[this.writeIndex] = {
      timestamp: new Date().toISOString(),
      type: payload.type as InfraEvent['type'],
      component: payload.component,
      detail: payload.detail,
      severity: payload.severity,
    };
    this.writeIndex = (this.writeIndex + 1) % InfraEventBuffer.MAX_EVENTS;
    if (this.count < InfraEventBuffer.MAX_EVENTS) this.count++;
  }

  getRecent(count: number): InfraEvent[] {
    const result: InfraEvent[] = [];
    const start = (this.writeIndex - Math.min(count, this.count) + InfraEventBuffer.MAX_EVENTS) % InfraEventBuffer.MAX_EVENTS;
    for (let i = 0; i < Math.min(count, this.count); i++) {
      const idx = (start + i) % InfraEventBuffer.MAX_EVENTS;
      if (this.buffer[idx]) result.push(this.buffer[idx]!);
    }
    return result;
  }
}
```

Emit events from existing transition points. Since `BoundedMap` is a plain class (not `@Injectable`), it cannot have `EventEmitter2` injected. Use the `onPressureWarning` callback to close over the service's emitter:

```typescript
// Example: In ExecutorService (or any service creating a BoundedMap that has EventEmitter2):
private readonly orgPlanCache = new BoundedMap<string, { plan: PlanType; fetchedAt: number }>({
  maxSize: 1000,
  ttlMs: 30_000,
  mode: 'count',
  name: CACHE_NAMES.EXECUTOR_ORG_PLAN,
  onPressureWarning: (stats) => {
    this.eventEmitter.emit('infra.pressure', {
      type: 'pressure',
      component: stats.name,
      detail: `Cache at ${Math.round(stats.fillRatio * 100)}% capacity`,
      severity: 'warning',
    });
  },
});
```

Apply this pattern to ALL BoundedMap instances created in services that have `EventEmitter2` injected:
- **ExecutorService** (already has EventEmitter2 at line 58): `orgPlanCache`
- **PoliciesController** (does NOT have EventEmitter2 — skip, or inject it): `retryFallback`
- **NotificationsController** (does NOT have EventEmitter2 — skip): `testDigestFallback`

For throttle guards that detect Redis fallback, emit directly (guards are `@Injectable`):
- Throttle guards Redis fallback → `this.eventEmitter.emit('infra.transition', { ... })` (add `EventEmitter2` to guard constructors)
- MemoryPressureService eviction → `this.eventEmitter.emit('infra.eviction', { ... })`
- Recovery (when Redis reconnects) → `this.eventEmitter.emit('infra.recovery', { ... })`

**Note**: `@OnEvent` with specific event names (not wildcards) works with the default `EventEmitterModule.forRoot()` config at `app.module.ts:41`. No config change needed.

#### 4.4 Frontend — Infrastructure Confidence in OpsPulse
**File**: `apps/web/src/components/dashboard/ops-pulse.tsx`
**Changes**: Add Infrastructure Confidence display as the FIRST item in the expanded popover (above the existing `infraDegraded` banner), using the correct semantic tokens.

**Role handling**: The infrastructure endpoint is admin-only. For non-admin users, hide the score badge entirely (don't show a clickable element that leads to a 403). Use the existing `useSession()` hook to check role.

```typescript
// Add to the fetch logic (alongside existing health fetch):
// Only fetch if user is admin/owner:
if (session?.user.orgRole === 'owner' || session?.user.orgRole === 'admin') {
  const infraHealth = await apiClient.getInfrastructureHealth();
  setInfraConfidence(infraHealth.infraConfidence);
  setInfraLabel(infraHealth.infraConfidenceLabel);
}

// Add as FIRST item in expanded popover (above infraDegraded section):
{infraConfidence !== null && (
  <Link href="/health/infrastructure" className="flex items-center gap-2 px-3 py-2 border-b border-edge/50 hover:bg-surface-secondary transition-colors">
    <InfraConfidenceGauge score={infraConfidence} size={28} />
    <div className="flex flex-col">
      <span className="text-xs text-content-primary font-medium">{infraConfidence}%</span>
      <span className="text-2xs text-content-tertiary">{infraLabel}</span>
    </div>
  </Link>
)}
```

**Popover overflow**: Add `max-h-[min(400px,calc(100vh-120px))] overflow-y-auto` to the popover `motion.div` to prevent viewport overflow when all sections (infra + degraded + failures + footer) are active simultaneously. The Infrastructure Confidence link should have `sticky top-0 bg-surface-primary z-10` so it stays visible at the top of the scrollable area even on small viewports.

#### 4.5 Infrastructure Confidence Gauge Component
**File**: `apps/web/src/components/infrastructure/infra-confidence-gauge.tsx` (new file)

Reuse the radial gauge pattern from `PolicyRateLimitGauge` (SVG arc with `drop-shadow` glow) at a compact scale. Do NOT introduce a third visualization paradigm — reuse the existing one.

```typescript
// Props: { score: number; size?: number }
// - Compact SVG radial arc (28-32px diameter) matching PolicyRateLimitGauge approach
// - Thresholds: 80-100 = emerald arc + calm glow, 50-79 = amber arc + medium glow, 0-49 = red arc + pulse
// - Uses getGlowClass pattern from PolicyRateLimitGauge
// - Respects useReducedMotion() — no pulse animation if reduced motion preferred
// - aria-label: "Infrastructure confidence: {score}%"
// - Score displayed as numeral inside the arc
```

#### 4.6 API Client Extension
**File**: `apps/web/src/lib/api-client.ts`
**Changes**: Add method for the new endpoint. Uses the module-level `request<T>()` function (NOT class-style `this.get` — `apiClient` is an object literal).

```typescript
getInfrastructureHealth: () =>
  request<InfraHealthDetail>('/api/system/health/infrastructure'),
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- **calculateInfraConfidence**: Score = 100 when all Redis + caches healthy, drops 30 when Redis down (without double-counting per-limiter), drops per fallback limiter only when Redis IS connected, drops per high-fill cache
- **InfraEventBuffer**: Ring buffer wraps correctly at MAX_EVENTS, getRecent returns events in chronological order, handles count > available events gracefully
- **CacheStats.ttlMs**: Verify BoundedMap.getStats() now includes ttlMs field

#### Integration Tests:
- `GET /api/system/health/infrastructure` returns valid InfraHealthDetail shape
- Infrastructure Confidence score reflects current Redis connection state
- Endpoint returns 403 for non-admin users

### Success Criteria:

#### Automated Verification:
- [ ] Shared types compile
- [ ] Backend endpoint returns valid response
- [ ] Unit tests for confidence calculation pass
- [ ] Frontend component renders without errors
- [ ] TypeScript compilation succeeds (CacheStats shape change)

#### Manual Verification:
- [ ] OpsPulse popover shows Infrastructure Confidence gauge (admin/owner only)
- [ ] Non-admin users do NOT see the gauge or link
- [ ] Score reflects actual infrastructure state (Redis up = high, down = lower)
- [ ] Gauge links to /health/infrastructure
- [ ] Label text explains what the score means ("All protections active" / "Some using backup")

---

## Phase 5: Frontend — Infrastructure Health Sub-Page

### Overview
Build the `/health/infrastructure` page with topology visualization, rate limiter details, cache health, and event timeline.

### Implementation:

#### 5.1 Infrastructure Page Route
**File**: `apps/web/src/app/(dashboard)/health/infrastructure/page.tsx` (new file)

**Data fetching**: Use `usePoll` hook with 30s interval + `document.hidden` check (matching existing health page). Show `RefreshCw` spinning icon during re-fetches. Display "Last updated Xs ago" when data is >90s stale.

**Page layout:**
```typescript
// 1. Header: Large InfraConfidenceGauge (48px) + score + label + "Last updated" + refresh button
// 2. Topology section: compact (160px height) on desktop, hidden on mobile (replaced with text summary)
// 3. Rate Limiter panel: cards for each limiter with mode badge, load bar, window
// 4. Cache Health panel: cards with fill bars + hit rate
// 5. Event Timeline: horizontal bar + scrollable event log

// States:
// LOADING: Skeleton matching layout (copy health page pattern: shimmer cards)
// EMPTY (fresh system, no events): Show centered message with Server icon:
//   "All systems healthy. No infrastructure events recorded yet."
//   "Events appear here when systems transition between modes."
// ERROR (endpoint fails): Amber border card:
//   "Could not load infrastructure health. The system may still be operating normally."
//   + Retry button
//   If stale data available from prior poll, show at 0.7 opacity with "Data may be outdated" label
```

**Responsive breakpoints:**
- Topology map: `hidden md:block` — on mobile, replace with text: "Redis: connected. N limiters: X Redis, Y fallback."
- Rate limiter cards: `grid-cols-1 sm:grid-cols-2 lg:grid-cols-4`
- Cache health cards: `grid-cols-1 md:grid-cols-2 lg:grid-cols-3`
- Timeline: full-width all breakpoints, horizontal bar scales naturally
- Infrastructure Confidence gauge: centered, same size on all viewports

**Card entrance animations** (match health page): `initial={{ opacity: 0, y: 12 }}`, `animate={{ opacity: 1, y: 0 }}`, `transition={{ duration: 0.2, delay: i * 0.05, ease: [0.25, 0.46, 0.45, 0.94] }}`. Respect `useReducedMotion()` by falling back to opacity-only.

**Non-admin access**: If `session.user.orgRole` is not `owner` or `admin`, redirect to `/health` with `router.replace('/health')` in a `useEffect` on mount. Do not render any page content before the redirect fires. No error toast — just silent redirect (the link to this page is already hidden for non-admins per Phase 4.4).

**Polling sync with OpsPulse**: The infra-detail poll result must also update the shared `SystemHealthContext` with the latest `infraConfidence` value, so OpsPulse (which polls at 60s) always reflects the freshest data available from either poll source. This avoids contradictory displays during state transitions.

#### 5.2 Infrastructure Topology Map
**File**: `apps/web/src/components/infrastructure/infra-topology-map.tsx` (new file)

Compact (160px height) horizontal status bar rather than a full-width graph. The actionable data lives in cards below — this provides spatial context.

```typescript
// SVG-based compact node diagram:
// - Central Redis node with connection status dot
// - Rate limiter nodes branching left (policy, webhook, global, integrations)
// - Cache nodes branching right (orgPlan, testDigest, policyRetry)
// - Connection lines: solid when Redis primary, dashed when in fallback mode
// - CSS animation on connections (not GSAP): subtle gradient flow
// - Each node shows: name, status dot (using StatusPulse colors), key metric inline
// - Click node: scrollIntoView({ behavior: 'smooth', block: 'start' }) to relevant card section
//
// Visual: bg-surface-secondary, subtle grid background pattern
// Nodes: rounded cards with soft glow matching status color (emerald/amber/red)

// Reduced motion: if useReducedMotion(), show static solid lines (no animated gradient flow),
// status dots use solid color without pulse animation

// Accessibility:
// - SVG wrapper: role="img", aria-label="Infrastructure topology: {N} rate limiters
//   [{all active/M in fallback}], {N} caches [{all healthy/M at high fill}], Redis [{status}]"
// - Individual nodes: tabindex="0", role="button", aria-label="{Node name}: {status}"
// - Decorative connection lines: aria-hidden="true"
// - Provide visually-hidden <dl> text alternative below SVG listing all node statuses

// Responsive: hidden md:block
// Mobile replacement (visible below md):
// <div className="text-xs text-content-secondary">
//   Redis: {status}. {N} limiters active. {N} caches healthy.
// </div>
```

#### 5.3 Rate Limiter Cards
**File**: `apps/web/src/components/infrastructure/rate-limiter-card.tsx` (new file)

```typescript
// Per-limiter card showing:
// - Name + mode badge: bg-emerald-500/10 text-emerald-400 border-emerald-500/20 for Redis,
//   bg-amber-500/10 text-amber-400 border-amber-500/20 for fallback
// - Top-edge gradient bar (2px): emerald for Redis, amber for fallback
// - Load bar: 4px height with gradient fill (emerald → amber at 70% → red at 90%)
// - Window duration text
// - Transition timestamp if recently changed (relative: "3m ago")
// - Flapping indicator: dashed border (matching DegradedModeBanner pattern)
//
// Accessibility: role="meter", aria-valuenow={load}, aria-valuemin=0, aria-valuemax=100,
//   aria-label="Rate limiter {name}: {mode}, {load}% capacity"
//
// Threshold guidance (for admins):
// - At >80%: Show "High load" chip
// - At 100% (in fallback): Show "Operating in backup mode. Protections still active."
```

#### 5.4 Cache Health Cards
**File**: `apps/web/src/components/infrastructure/cache-health-card.tsx` (new file)

```typescript
// Per-cache card showing:
// - Name (humanized: "Org Plan Cache", "Policy Retry", "Test Digest")
// - Capacity badge (e.g., "847/1000")
// - Fill bar: smooth CSS gradient transition emerald → amber → red (not discrete steps)
// - Hit rate percentage
// - Eviction count (label: "Items cleared", not "evictionCount")
// - TTL display (label: "Expiry", not "TTL")
//
// Accessibility: role="meter", aria-valuenow={fillRatio*100}, aria-valuemin=0,
//   aria-valuemax=100, aria-label="Cache {name}: {fillRatio}% capacity used"
//
// Empty state (cache at 0%): green tint background, text "Empty — warm-up in progress"
// Threshold guidance:
// - >90%: "Cache is nearly full. This is normal under high traffic."
// - >95%: "Cache at capacity. Evictions are active." (still informational, not alarming)
```

#### 5.5 Infrastructure Event Timeline
**File**: `apps/web/src/components/infrastructure/infra-timeline.tsx` (new file)

Extends the `StabilitySparkline` pattern from `system-health-panel.tsx` — 24 time buckets (1 bucket = 1 hour) showing worst-status color per bucket.

```typescript
// Horizontal timeline bar (extends StabilitySparkline pattern):
// - 24 buckets representing last 24 hours
// - Each bucket: emerald (all normal), amber (any fallback), red (any failure), blue (eviction only)
// - Hover tooltip: timestamp range + event count + worst event detail
// - Below: scrollable event log (newest first, max-h-[300px] overflow-y-auto)
//   - Each line: font-mono text-2xs timestamp + colored dot (StatusPulse colors) + description + component
//   - Linked to topology node (click component name to scroll up)
//
// Empty state (no events): "No infrastructure events in the last 24 hours. All systems nominal."
//   with subtle checkmark icon
//
// Accessibility:
// - Timeline section: aria-label="Infrastructure events"
// - Event list container: role="log", aria-live="polite" (new events announced)
// - Color dots: accompanied by text label for screen readers
//
// Responsive: full-width on all breakpoints, timeline bar scales horizontally
```

#### 5.6 Link from Health Page
**File**: `apps/web/src/app/(dashboard)/health/page.tsx`
**Changes**: Make the Infrastructure card clickable, linking to the sub-page.

```typescript
// In the Infrastructure card (around line 119-126):
// Wrap with Link to /health/infrastructure
// Add "View details →" link text
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- **InfraTopologyMap**: Renders correct number of nodes for given data
- **RateLimiterCard**: Shows correct mode badge, load percentage
- **CacheHealthCard**: Fill bar width matches fillRatio, color transitions at thresholds
- **InfraTimeline**: Renders events in reverse chronological order

### Success Criteria:

#### Automated Verification:
- [ ] All new components render without errors in test environment
- [ ] TypeScript compilation succeeds
- [ ] Accessibility: all interactive elements have aria-labels, role="meter" on gauges
- [ ] Components render in all three states (loading skeleton, empty, populated)

#### Manual Verification:
- [ ] `/health/infrastructure` loads and shows all sections
- [ ] Loading state: skeleton cards appear immediately, data populates after fetch
- [ ] Empty state: fresh system shows "All systems healthy" message (not blank page)
- [ ] Error state: API failure shows amber card with retry button
- [ ] "Last updated Xs ago" appears when data stale >90s
- [ ] Topology map accurately reflects current system state
- [ ] Topology map hidden on mobile, replaced with text summary
- [ ] Rate limiter cards show correct mode (Redis vs Memory) with color-coded badges
- [ ] Cache cards show fill levels with smooth gradient bars
- [ ] Cache at 0% shows "Empty — warm-up in progress" (not broken-looking empty bar)
- [ ] Event timeline displays recent events or "No events" empty state
- [ ] Clicking Infrastructure card on health page navigates to sub-page
- [ ] Page auto-refreshes (30s polling, pauses when tab hidden)
- [ ] Animations respect `prefers-reduced-motion` (no pulse/flow when enabled)
- [ ] Keyboard navigation: can tab through topology nodes, cards, timeline entries
- [ ] Non-admin users get 403 redirect (not a broken page)

---

## Phase 6: Frontend — Tiered Alert Correlation & Delivery Log Annotations

### Overview
Implement alert correlation (merge related infrastructure alerts into one banner), enhance the delivery log with rate limit annotations, and add the "Refresh" action for stale-state errors.

### Implementation:

#### 6.1 Alert Correlation in DegradedModeBanner
**File**: `apps/web/src/components/webhooks/degraded-mode-banner.tsx`
**Changes**: When multiple systems degrade simultaneously (e.g., Redis drops), show ONE merged banner instead of stacking.

**Language guidelines**: Replace "backup method" with "temporary protection mode" throughout. "Backup method" sounds like data backup to non-technical users. "Temporary protection mode" communicates "still working, slightly different behavior."

```typescript
// Replace individual status checks with aggregated view:
const degradedSystems = [
  data?.rateLimiter === 'memory-fallback' && 'Webhook rate limiting',
  data?.policyRateLimiter === 'memory-fallback' && 'Policy rate limiting',
  data?.dedup?.mode === 'memory-fallback' && 'Deduplication',
].filter(Boolean) as string[];

// Banner message (user-friendly language):
// 1 system: "[System] is in temporary protection mode"
// 2+ systems: "N systems in temporary protection mode" with expandable list showing which ones
// Always include: "Your data is safe. Protections are still active with slightly reduced accuracy."
// Include "Duration: Xm Ys" once degradedAtRef is set
```

#### 6.2 Tiered Alert Logic
**File**: `apps/web/src/components/webhooks/degraded-mode-banner.tsx`
**Changes**: Implement tier thresholds.

```typescript
// Tier 1 (< 5 min degradation): Thin 2px amber gradient bar at top of content area (no text banner).
//   Flapping detection (existing consecutiveDegraded/consecutiveHealthy logic) applies at ALL tiers
//   including Tier 1 — if state flickers rapidly, suppress the bar to avoid visual noise.
//   OpsPulse color changes. The existing infraDegraded label in OpsPulse ("System using temporary
//   protection") still shows — this bridges the gap if user notices the color change.
//   ALSO: if user hits a rate limit error during Tier 1, add inline note in error toast:
//   "System is currently using temporary protection. Errors may resolve on their own."
// Tier 2 (5+ min): Show merged sticky banner with dismiss button.
// Tier 3 (10+ min OR all limiters in fallback): Critical banner — allow "minimize" to thin bar
//   (still visible, but not blocking content). NOT fully undismissable (hostile UX).
//   role="alert" for screen readers.

const degradedDuration = degradedAtRef.current
  ? Date.now() - degradedAtRef.current
  : 0;

const tier = degradedSystems.length === 0
  ? 0
  : degradedDuration > 600_000 || degradedSystems.length >= 3
    ? 3
    : degradedDuration > 300_000
      ? 2
      : 1;

// Tier 3 minimize behavior:
// - Show a "Minimize" button (ChevronDown icon) instead of "Dismiss"
// - Minimized state: 4px height amber/red gradient bar with tooltip "Infrastructure degraded"
// - Click to re-expand
// - Uses aria-expanded for accessibility
```

#### 6.3 Delivery Log Rate Limit Annotations
**File**: `apps/web/src/components/rules/webhook-delivery-log.tsx`
**Changes**: Enhance the rate_limited and throttled_degraded status displays with contextual info. Always end annotations with what happens next (reassurance).

```typescript
// In statusConfig (lines 13-22), enhance:
rate_limited: {
  icon: Clock,
  badge: 'bg-amber-500/10 text-amber-500 border-amber-500/20',
  label: 'Rate Limited',
  helpText: 'This delivery was rate-limited. GitHub will automatically retry.',
  annotation: (delivery) => delivery.responseRetryAfter
    ? `Retrying in ${delivery.responseRetryAfter}s. No action needed.`
    : 'GitHub will retry automatically.',
},
throttled_degraded: {
  icon: AlertTriangle,
  badge: 'bg-orange-500/10 text-orange-500 border-orange-500/20',
  label: 'Rate Limited (Temporary)',  // NOT "Throttled (Backup)" — jargon
  helpText: 'Rate limiting was enforced using temporary protection (Redis was briefly unavailable). Delivery will retry automatically.',
  annotation: () => 'Temporary protection was active. Will retry automatically.',
},
```

#### 6.4 "Refresh" Action on Stale-State Errors
**File**: `apps/web/src/lib/error-toast.ts`
**Changes**: Add refresh action for plan limit errors using the CORRECT error code `PLAN_LIMIT_EXCEEDED` (from `packages/shared/src/constants/error-codes.ts:6`). Show loading state on button during refresh.

```typescript
// In showErrorToast, add handling for PLAN_LIMIT_EXCEEDED:
if (code === 'PLAN_LIMIT_EXCEEDED') {
  action = {
    label: 'Refresh plan',
    onClick: async () => {
      // Show loading state (button disables itself via Sonner's action pattern)
      try {
        await apiClient.refreshOrgPlan();
        toast.success('Plan data refreshed. Please try your action again.', { id: 'plan-refreshed' });
      } catch {
        toast.error('Could not refresh plan. Please reload the page.');
      }
    },
  };
}
```

**File**: `apps/web/src/lib/error-toast.test.ts`
**Changes**: Update test to use correct error code `PLAN_LIMIT_EXCEEDED`.

#### 6.5 Recovery Notification Enhancement
**File**: `apps/web/src/components/webhooks/degraded-mode-banner.tsx`
**Changes**: On recovery, show clear confirmation. Include duration only as secondary info (it's operationally interesting for admins but not actionable for most users).

```typescript
// In recovery toast (around line 58-64):
const duration = degradedAtRef.current
  ? Math.round((Date.now() - degradedAtRef.current) / 1000)
  : null;

toast.success('All systems back to normal.', {
  id: 'infra-recovery',
  description: duration ? `Temporary protection was active for ${formatDuration(duration)}.` : undefined,
  duration: 8000,
});
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- **DegradedModeBanner**: Verify merged message for multiple degraded systems, verify tier thresholds (1/2/3), verify Tier 1 shows thin bar only (no text banner), verify Tier 3 allows minimize, verify recovery shows confirmation toast
- **error-toast.ts**: Verify refresh action appears for `PLAN_LIMIT_EXCEEDED` (correct code), verify refresh calls apiClient.refreshOrgPlan, verify button shows loading state
- **webhook-delivery-log**: Verify annotation renders for rate_limited status, verify "Rate Limited (Temporary)" label (not "Throttled (Backup)")

### Success Criteria:

#### Automated Verification:
- [ ] DegradedModeBanner tests pass for all tier levels
- [ ] error-toast tests pass for refresh action with `PLAN_LIMIT_EXCEEDED`
- [ ] TypeScript compilation succeeds
- [ ] Lint passes

#### Manual Verification:
- [ ] When Redis drops, ONE merged banner appears (not multiple stacked banners)
- [ ] Tier 1 (< 5 min): only thin amber bar visible, no text banner
- [ ] Tier 2 (5+ min): full banner with dismiss button
- [ ] Tier 3 (10+ min): critical banner with minimize (not dismiss) option
- [ ] Recovery toast shows "All systems back to normal" with duration as description
- [ ] Delivery log shows "Retrying in Xs. No action needed." annotation
- [ ] Delivery log shows "Rate Limited (Temporary)" badge (not "Throttled (Backup)")
- [ ] Plan limit error toast has "Refresh plan" button that works
- [ ] After refresh, retrying the action succeeds
- [ ] Polling intervals: banner and OpsPulse show consistent state (same data source)

---

## Testing Strategy

Tests are integrated into each phase above (TDD approach). Summary:

| Phase | Unit Tests | Integration Tests |
|-------|-----------|-------------------|
| 1 | Rate limit Redis path, fallback path, keyGenerator logic | API endpoints return correct 429 responses |
| 2 | Cache invalidation event, pub/sub broadcast | Upgrade → immediate plan availability |
| 3 | Source-based keying, standard error details | Two sources don't block each other |
| 4 | Confidence calculation, event buffer ring | Infrastructure endpoint returns valid shape |
| 5 | Component rendering, data mapping | Page loads with live data |
| 6 | Alert correlation, tier logic, recovery duration | End-to-end degradation → recovery flow |

## Performance Considerations

- **Redis round-trips**: Each rate limit check adds ~1-3ms latency. Acceptable for the endpoints affected (policy retry, test digest — not hot paths).
- **Pub/sub for cache invalidation**: Adds one Redis subscriber connection per instance via `redis.duplicate()`. Negligible overhead. Subscriber must be lifecycle-managed (cleanup in `onModuleDestroy`).
- **Infrastructure health endpoint**: Aggregates data from CacheRegistry (in-memory operation) + Redis ping. Sub-10ms response.
- **Event buffer**: Index-based ring buffer (200 slots, O(1) write). No array shifting.
- **Frontend polling**: Infrastructure page polls every 30s (matching existing health page pattern). Uses `usePoll` hook with document visibility to pause when tab inactive. OpsPulse polls every 60s. To avoid contradictory displays during transitions: when the infrastructure page's 30s poll returns, it updates the shared `SystemHealthContext.infraConfidence` field. This way OpsPulse always shows the freshest data regardless of which component triggered the most recent fetch. Specifically: the infra-detail endpoint response drives both the page content and the shared context score.
- **CacheStats.ttlMs extension**: One additional field returned from `getStats()` — zero runtime cost (reads a stored property).

## Quality Rules Compliance (REQUIRED)

| Rule | Relevant? | How Satisfied |
|------|-----------|---------------|
| QR-001: No sequential loop updates | No | No loops with DB updates introduced |
| QR-002: All queries must have limits | No | No new list queries introduced |
| QR-003: No raw parseInt | No | No parseInt usage in new code |
| QR-004: JSONB typed access | No | No JSONB column access introduced |
| QR-005: Rate limiting must fail closed | **Yes** | All new rate limiters follow Redis-primary/BoundedMap-fallback pattern. Never fail open. |
| QR-006: Dedup must respect TTL | No | No dedup mechanism introduced |
| QR-007: Token validation format | No | No token validation introduced |
| QR-008: Public endpoints must have rate limiting | **Yes** | No new public endpoints. Existing public endpoints get improved keying. |
| QR-009: Fire-and-forget must have error logging | **Yes** | Redis pub/sub publish uses `.catch(err => log.error(...))`. Subscriber error handler uses `log.warn` (acceptable: subscriber reconnects automatically, not a dropped user action). |
| QR-010: Loops/waits must have timeouts | No | No polling loops introduced |
| QR-011: DB commit before fallible side-effects | **Yes** | Plan change event emitted AFTER DB commit (correct order). |
| QR-012: No hardcoded string literals | **Yes** | New cache names added to CACHE_NAMES constant. Rate limit windows use static readonly. |
| QR-013: Use centralized config | **Yes** | No new process.env access. Redis injected via DI. |
| QR-014: Distinct states for distinct conditions | No | No new status fields introduced |
| QR-015: Bulk-load before loop | No | No loop-based data loading introduced |

## ESLint Rules Compliance (REQUIRED)

| ESLint Rule | Maps To | How Satisfied |
|-------------|---------|---------------|
| `tinyops/no-new-map-without-bounded` | QR-005/QR-010 | All four plain Maps replaced with BoundedMap. Zero violations. |
| `tinyops/no-await-in-loop` | QR-001/QR-015 | No await-in-loop patterns introduced |
| `tinyops/no-unbounded-query` | QR-002 | No new DB queries |
| `tinyops/no-parseint-without-validation` | QR-003 | No parseInt usage |
| `no-restricted-syntax` (process.env) | QR-013 | No direct env access |
| `no-restricted-syntax` (empty catch) | QR-009 | All catches log at error level. Only exception: `onModuleDestroy` cleanup catch (best-effort shutdown, no action possible). |

**No eslint-disable comments needed.**

## Changelog

**Include entry:** Yes
**Reason:** This fixes user-facing reliability issues (rate limiting, stale plan data) and adds a new infrastructure health feature
**Category:** improvement
**Draft title:** "Infrastructure hardening & observability"
**Draft summary:** "Rate limiting now works correctly across multiple server instances. Added Infrastructure Confidence score and infrastructure health dashboard for real-time visibility into system protections."

## Migration Notes

- No database migrations required
- New Redis keys introduced (throttle:policy-retry:*, throttle:test-digest:*, org:plan-invalidated channel) — all have TTL, no manual cleanup needed
- New Redis pub/sub channel `org:plan-invalidated` — first pub/sub usage in the codebase. Each instance creates a subscriber connection via `redis.duplicate()`.
- New API endpoint `GET /api/system/health/infrastructure` — admin-only, no breaking changes
- New API endpoint `POST /api/billing/refresh-plan` — authenticated, rate-limited (5/min), no breaking changes
- Frontend: new route `/health/infrastructure` — no existing routes affected
- **Existing tests to update**: `apps/web/src/lib/format-error.test.ts` and `apps/web/src/lib/error-toast.test.ts` must be updated to cover new RATE_LIMITED formatting and PLAN_LIMIT_EXCEEDED refresh action
- **BoundedMap interface change**: `CacheStats` interface extended with required `ttlMs: number` field (always available from BoundedMap constructor options). Existing consumers that destructure `CacheStats` will gain the new field automatically; consumers that iterate won't break.
- **DI wiring changes**: PoliciesController and ExecutorService get new `@Inject('REDIS')` constructor param. BillingService gets new `EventEmitter2` param. Since `RedisModule` is `@Global()`, no module-level provider changes needed for Redis. EventEmitter2Module is also global.

## References

- Original issue: GitHub #432
- Related issues: #400 (unbounded caches), #333 (policy webhook rate limiter), #299 (deploy-safety rate limit)
- Throttle guard pattern: `apps/api/src/common/guards/simple-throttle.guard.ts`
- BoundedMap: `apps/api/src/common/bounded-map.ts`
- CacheRegistry: `apps/api/src/common/cache-registry.ts`
- Health page: `apps/web/src/app/(dashboard)/health/page.tsx`
- OpsPulse: `apps/web/src/components/dashboard/ops-pulse.tsx`
- System health types: `packages/shared/src/types/system-health.ts`
