## AI Context Summary

- **Purpose**: Fix policy webhook rate limiter to fail closed with graceful degradation, matching the established pattern in `webhook-rate-limiter.ts`
- **Use When**: Implementing issue #333 — policy webhook rate limiter fails open on Redis connection error
- **Key Components**: PolicyWebhookService, Redis module, system health endpoint, DegradedModeBanner, PolicyWebhookActivity, WebhookHealthWidget, rate-limiter help page
- **Critical Dependencies**: Redis module config, EventEmitter ('system.degraded'/'system.recovered'), SystemAlertListener, SystemHealthController, shared types
- **Common Patterns**: Fail-closed with in-memory fallback, hysteresis recovery, event-driven degradation alerts, 2-poll debounce on frontend
- **Related Files**: `apps/api/src/modules/webhooks/webhook-rate-limiter.ts`, `apps/api/src/modules/notifications/system-alert.listener.ts`, `docs/context/quality-rules.md`

# Policy Webhook Rate Limiter Fail-Closed Fix (Issue #333)

## Skills To Be Used

- **manage-tests**: Use when implementing test updates in Phases 1, 2, 3, 4, 5, 6, 7, 8, 9

## Overview

The policy webhook rate limiter (`PolicyWebhookService.checkRateLimit`) has no error handling around Redis `eval()`/`pttl()` calls. When Redis connection flaps (common on Railway), unhandled exceptions propagate as 500 errors. GitHub retries 500s aggressively, causing thundering herd on Redis recovery.

The generic webhook system (`WebhookRateLimiter`) already solved this with: in-memory fallback, hysteresis recovery, system events, email notifications, and frontend degradation banners. This plan wires the policy webhook rate limiter into that same infrastructure.

## Current State Analysis

### The Bug (confirmed):
- **File**: `apps/api/src/modules/policies/policy-webhook.service.ts:183-209`
- No try/catch around `this.redis.eval()` or `this.redis.pttl()`
- When Redis is `null`, returns `allowed: true` (fail-open) — line 188-189
- When Redis throws, exception propagates → 500 → GitHub retries → thundering herd

### Existing Pattern to Follow:
- **File**: `apps/api/src/modules/webhooks/webhook-rate-limiter.ts`
- Has in-memory fallback counters (Map-based, 1000 entry cap)
- Emits `system.degraded` / `system.recovered` events with 60s hysteresis
- Throttles degradation events (once/60s per org) via `degradedOrgs` Map
- Frontend detects via `SystemHealthContext` polling every 30s
- Uses `{ count: number; resetAt: number }` for fallback counter entries

### Key Discoveries:
- `redis.module.ts:8-11` — `maxRetriesPerRequest: null` means ioredis retries indefinitely (hangs possible)
- `system-alert.listener.ts:31` — Already listens for `system.degraded` and sends emails
- `system-alert.listener.ts:63-90` — `handleRecovered` uses hardcoded body per type; must add `policy-rate-limiter-recovered` case
- `policy-webhook-activity.tsx:12` — Already imports `DegradedModeBanner` but it never triggers for policy webhooks
- `policy-webhook.service.test.ts:146,469-485` — Tests instantiate service with single arg; must update ALL instantiations for new EventEmitter2 param
- Existing `throttled_degraded` status already supported in `policy-webhook-activity.tsx:238` filter dropdown
- `PoliciesModule` already exports `PolicyWebhookService` (line 45 of `policies.module.ts`)
- `SystemModule` already imports `PoliciesModule` (line 10 of `system.module.ts`) — no circular dependency
- BullMQ uses its own dedicated Redis connection (separate from the app's injected `REDIS` token)

### Infrastructure:
- Redis on Railway (connection flaps during autoscaling/maintenance)
- `commandTimeout` not set (defaults vary by ioredis version)
- Frontend polls health every 30s (`system-health-context.tsx:13-16`)
- BullMQ creates its own ioredis instance internally — not affected by app Redis config changes
- Existing composite index `idx_policy_webhook_deliveries_org_received` covers `(orgId, receivedAt)` queries

## What We're NOT Doing

- Replacing Redis with a different rate limiting backend
- Changing the rate limit algorithm (Lua script stays the same)
- Adding multi-instance coordination for the memory fallback (acceptable: duplicates > lost webhooks)
- Changing the generic webhook rate limiter (already working correctly)
- Building a circuit breaker (hysteresis + memory fallback achieves the same effect more simply)
- Adding try/catch to `isDuplicate`/`markProcessed` (they already have in-memory fallback for `!this.redis` case; note: during Redis errors in these calls, the error will propagate to the controller's existing catch-all which logs and continues — acceptable since dedup is best-effort)

## Known Limitations

- **Recovery event is per-org**: `system.recovered` emits with the orgId of whichever org makes the first successful Redis call after 60s hysteresis. Recovery notification goes to that org's admins. Other orgs' admins receive the degradation email but may not receive a recovery email until their next successful call. This matches the existing `WebhookRateLimiter` behavior.
- **Instance-local dedup during outage**: During Redis downtime, dedup state is local to a single server instance. If Railway runs multiple replicas, duplicate deliveries could slip through. This is acceptable (processing duplicates > losing webhooks).
- **Race between `get` and `pttl` in status endpoint**: The rate limit key could expire between these two calls. Handled by returning `resetsInMs: 0` when `pttl <= 0`.

---

## Phase 1: Database Migration (must run before backend code changes)

### Overview
Add columns to `policy_webhook_deliveries` for storing rate limit response headers. This must be done first because Phase 2 code writes to these columns.

### Implementation:

#### 1. Schema Update
**File**: `packages/db/src/schema/policy-webhook-deliveries.ts`
**Changes**: Add two nullable integer columns.

```typescript
responseRetryAfter: integer('response_retry_after'),
responseRateLimitRemaining: integer('response_rate_limit_remaining'),
```

#### 2. Generate Migration
Run `drizzle-kit generate` to produce the SQL migration file.

#### 3. Shared Types — Add Response Fields
**File**: `packages/shared/src/types/policy-webhook.ts`
**Changes**: Add `responseRetryAfter?: number | null` and `responseRateLimitRemaining?: number | null` to `PolicyWebhookDelivery` type.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- **logDelivery**: Stores `responseRetryAfter` and `responseRateLimitRemaining` when provided
- **logDelivery**: Accepts null/undefined for new columns (backwards compatible)

### Success Criteria:

#### Automated Verification:
- [ ] Migration generates valid SQL
- [ ] Migration applies without errors
- [ ] TypeScript compilation passes

#### Manual Verification:
- [ ] Query `policy_webhook_deliveries` — new nullable columns exist

---

## Phase 2: Core Backend Fix — Fail Closed with Memory Fallback

### Overview
Add try/catch around Redis calls, implement in-memory fallback counters with per-org event throttling, set command timeout, and add observability logging. This is the critical safety fix.

### Implementation:

#### 1. Redis Module — Add Command Timeout
**File**: `apps/api/src/redis.module.ts`
**Changes**: Add `commandTimeout: 5000` to prevent indefinite hangs. Using 5000ms (not 3000ms) because the global Redis instance is shared — BullMQ uses its own connection, but other consumers (dedup, generic rate limiter) may have slightly longer operations. 5s catches truly hung connections without false-positiving on legitimate operations.

```typescript
const redis = new IORedis(process.env.REDIS_URL!, {
  maxRetriesPerRequest: null,
  commandTimeout: 5000,
});
```

#### 2. PolicyWebhookService — Inject EventEmitter and Update Constructor
**File**: `apps/api/src/modules/policies/policy-webhook.service.ts`
**Changes**: Add `EventEmitter2` injection. Implement `OnModuleDestroy` interface.

```typescript
import { Injectable, Inject, OnModuleDestroy } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';

@Injectable()
export class PolicyWebhookService implements OnModuleDestroy {
  // New fields for fallback infrastructure
  private readonly fallbackCounters = new Map<string, { count: number; resetAt: number }>();
  private readonly degradedOrgs = new Map<string, number>(); // orgId → lastEmittedAt (throttle)
  private usingFallback = false;
  private redisRestoredAt = 0;
  private lastLoggedAt = 0;
  private fallbackCleanupInterval: ReturnType<typeof setInterval> | null = null;

  constructor(
    @Inject('REDIS') private readonly redis: IORedis | null,
    private readonly eventEmitter: EventEmitter2,
  ) {
    this.fallbackCleanupInterval = setInterval(
      () => this.cleanupFallbackCounters(),
      FALLBACK_CLEANUP_INTERVAL_MS,
    );
  }

  onModuleDestroy() {
    if (this.fallbackCleanupInterval) {
      clearInterval(this.fallbackCleanupInterval);
    }
    this.fallbackCounters.clear();
    this.degradedOrgs.clear();
  }
}
```

**New constants** (matching gold-standard naming from `webhook-rate-limiter.ts`):
```typescript
const MAX_FALLBACK_ENTRIES = 1000;
const FALLBACK_CLEANUP_INTERVAL_MS = 5 * 60 * 1000;
const HYSTERESIS_MS = 60_000;
const LOG_THROTTLE_MS = 60_000;
const DEGRADED_EVENT_THROTTLE_MS = 60_000;
const MAX_DEGRADED_ORGS = 1000;
const INFRA_RETRY_AFTER_SECONDS = 30;
```

#### 3. PolicyWebhookService — Fail-Closed Rate Limiting with Memory Fallback
**File**: `apps/api/src/modules/policies/policy-webhook.service.ts`
**Changes**: Replace `checkRateLimit` method. Return type uses `mode: RateLimitMode` (matching gold-standard pattern, not `degraded: boolean`).

```typescript
async checkRateLimit(orgId: string): Promise<{
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
  mode: 'redis' | 'memory-fallback';
}> {
  if (!this.redis) {
    // Redis intentionally not configured — use fallback but do NOT emit degraded events
    return this.checkFallback(orgId, undefined, false);
  }

  try {
    const key = `policy-webhook:rate:${orgId}`;
    const current = (await this.redis.eval(
      RATE_LIMIT_SCRIPT,
      1,
      key,
      RATE_LIMIT_WINDOW_MS.toString(),
    )) as number;

    const allowed = current <= RATE_LIMIT_MAX;
    const remaining = Math.max(0, RATE_LIMIT_MAX - current);

    let retryAfterSeconds = 0;
    if (!allowed) {
      const ttl = await this.redis.pttl(key);
      retryAfterSeconds = Math.ceil(Math.max(0, ttl) / 1000);
    }

    // Hysteresis: track recovery
    if (this.usingFallback) {
      if (!this.redisRestoredAt) {
        this.redisRestoredAt = Date.now();
      } else if (Date.now() - this.redisRestoredAt >= HYSTERESIS_MS) {
        this.usingFallback = false;
        this.redisRestoredAt = 0;
        this.fallbackCounters.clear();
        this.degradedOrgs.clear();
        this.eventEmitter.emit('system.recovered', {
          orgId,
          type: 'policy-rate-limiter-recovered',
        });
      }
    }

    return { allowed, remaining, retryAfterSeconds, mode: 'redis' };
  } catch (err) {
    this.redisRestoredAt = 0;
    return this.checkFallback(orgId, err, true);
  }
}

private checkFallback(
  orgId: string,
  err: unknown | undefined,
  emitEvents: boolean,
): {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
  mode: 'memory-fallback';
} {
  if (!this.usingFallback) {
    this.usingFallback = true;
  }

  const now = Date.now();

  // Throttled logging (once per 60s regardless of org)
  if (now - this.lastLoggedAt >= LOG_THROTTLE_MS) {
    this.lastLoggedAt = now;
    log.warn(
      { orgId, err: err ? String(err) : 'Redis not configured' },
      'Policy rate limit check failed — using memory fallback',
    );
  }

  // Emit degraded event — throttled per org (once per 60s per org)
  if (emitEvents) {
    this.emitDegradedForOrg(orgId);
  }

  // In-memory rate check (using resetAt pattern from gold-standard)
  const key = `policy-rate:${orgId}`;
  const entry = this.fallbackCounters.get(key);

  if (!entry || now >= entry.resetAt) {
    if (this.fallbackCounters.size >= MAX_FALLBACK_ENTRIES) {
      const firstKey = this.fallbackCounters.keys().next().value;
      if (firstKey) this.fallbackCounters.delete(firstKey);
    }
    this.fallbackCounters.set(key, { count: 1, resetAt: now + RATE_LIMIT_WINDOW_MS });
    return { allowed: true, remaining: RATE_LIMIT_MAX - 1, retryAfterSeconds: 0, mode: 'memory-fallback' };
  }

  entry.count++;
  const allowed = entry.count <= RATE_LIMIT_MAX;
  const remaining = Math.max(0, RATE_LIMIT_MAX - entry.count);
  const retryAfterSeconds = allowed ? 0 : INFRA_RETRY_AFTER_SECONDS;

  return { allowed, remaining, retryAfterSeconds, mode: 'memory-fallback' };
}

private emitDegradedForOrg(orgId: string): void {
  const now = Date.now();
  const lastEmitted = this.degradedOrgs.get(orgId);
  if (lastEmitted && now - lastEmitted < DEGRADED_EVENT_THROTTLE_MS) {
    return; // Throttled — already emitted recently for this org
  }

  if (this.degradedOrgs.size >= MAX_DEGRADED_ORGS) {
    const firstKey = this.degradedOrgs.keys().next().value;
    if (firstKey) this.degradedOrgs.delete(firstKey);
  }

  this.degradedOrgs.set(orgId, now);
  this.eventEmitter.emit('system.degraded', {
    orgId,
    type: 'policy-rate-limiter-degraded',
    message: 'Policy webhook rate limiting is using a backup method. Your webhooks continue processing normally. This resolves automatically.',
  });
}

private cleanupFallbackCounters(): void {
  const now = Date.now();
  for (const [key, entry] of this.fallbackCounters) {
    if (now >= entry.resetAt) {
      this.fallbackCounters.delete(key);
    }
  }
}
```

#### 4. PolicyWebhookService — Expose Rate Limiter Mode
**File**: `apps/api/src/modules/policies/policy-webhook.service.ts`

```typescript
getRateLimiterMode(): 'redis' | 'memory-fallback' {
  if (!this.redis || this.usingFallback) return 'memory-fallback';
  return 'redis';
}
```

#### 5. PolicyWebhookService — Update logDelivery for New Columns
**File**: `apps/api/src/modules/policies/policy-webhook.service.ts`
**Changes**: Update `DeliveryInput` interface and `logDelivery` to accept response header values.

```typescript
interface DeliveryInput {
  // ... existing fields
  responseRetryAfter?: number | null;
  responseRateLimitRemaining?: number | null;
}
```

#### 6. Policy Webhook Controller — Handle `mode` and Use Existing `setHeader` + `throw` Pattern
**File**: `apps/api/src/modules/policies/policy-webhook.controller.ts`
**Changes**: When rate limit returns `mode: 'memory-fallback'` and `allowed: false`, log with status `throttled_degraded`. Use existing `res.setHeader()` + `throw` pattern (NOT `res.status().json()`).

```typescript
// At rate limit check (line ~106-122):
const rateLimit = await this.webhookService.checkRateLimit(orgId);
if (!rateLimit.allowed) {
  const status = rateLimit.mode === 'memory-fallback' ? 'throttled_degraded' : 'rate_limited';

  await this.webhookService.logDelivery({
    orgId,
    status,
    statusCode: 429,
    rejectReason: status,
    responseRetryAfter: rateLimit.retryAfterSeconds,
    responseRateLimitRemaining: rateLimit.remaining,
    // ... other fields (event, action, repo, etc.)
  });

  res.setHeader('Retry-After', String(rateLimit.retryAfterSeconds));
  res.setHeader('X-RateLimit-Remaining', String(rateLimit.remaining));
  res.setHeader('X-RateLimit-Reset', String(Math.ceil(Date.now() / 1000) + rateLimit.retryAfterSeconds));
  throw new AppException({
    code: 'RATE_LIMITED',
    message: 'Too many webhook requests',
    status: HttpStatus.TOO_MANY_REQUESTS,
  });
}
```

### Tests (write alongside implementation — TDD):

**IMPORTANT**: All test instantiations must be updated. The existing test file (`policy-webhook.service.test.ts`) creates the service at lines 146 and 471 with a single arg. ALL must pass a mock `EventEmitter2` as the second argument:

```typescript
// In beforeEach:
const mockEventEmitter = { emit: vi.fn() } as unknown as EventEmitter2;
service = new mod.PolicyWebhookService(mockRedis as never, mockEventEmitter);

// For null-redis test:
const nullRedisService = new mod.PolicyWebhookService(null as never, mockEventEmitter);
```

#### Unit Tests:
- **checkRateLimit (Redis success)**: Returns `{ allowed, remaining, retryAfterSeconds, mode: 'redis' }`
- **checkRateLimit (Redis error)**: Falls back to memory, returns `{ mode: 'memory-fallback' }`
- **checkRateLimit (Redis null)**: Uses fallback, does NOT emit `system.degraded` events
- **checkRateLimit (memory fallback)**: Enforces rate limit (120/min), rejects at threshold
- **checkRateLimit (hysteresis)**: 60s of successful Redis calls before emitting `system.recovered`
- **checkRateLimit (hysteresis)**: Redis failure during hysteresis resets `redisRestoredAt`
- **emitDegradedForOrg**: Emitted on first fallback for an org
- **emitDegradedForOrg**: Throttled — NOT emitted if called again within 60s for same org
- **emitDegradedForOrg**: Different org gets its own emission
- **emitDegradedForOrg**: Evicts oldest org when map exceeds 1000
- **checkFallback (counter eviction)**: Evicts at MAX_FALLBACK_ENTRIES
- **checkFallback (window expiry)**: Resets counter when `now >= resetAt`
- **onModuleDestroy**: Clears interval, counters, and degradedOrgs
- **getRateLimiterMode**: Returns `'redis'` when healthy, `'memory-fallback'` when degraded or Redis null

#### Integration Tests:
- **Controller (Redis error)**: Returns 429 with `Retry-After: 30`, `X-RateLimit-Remaining` headers, logs `throttled_degraded`
- **Controller (legitimate rate limit)**: Returns 429 with actual TTL, logs `rate_limited`
- **Redis module**: Verify `commandTimeout: 5000` is set

### Success Criteria:

#### Automated Verification:
- [ ] All existing tests pass (updated mock expectations for new constructor signature)
- [ ] New unit tests for fallback, hysteresis, throttled event emission pass
- [ ] TypeScript compilation passes
- [ ] Linting passes

#### Manual Verification:
- [ ] Kill Redis locally → webhook returns 429 (not 500) with `Retry-After: 30`
- [ ] Restart Redis → after 60s, system emits `system.recovered` event
- [ ] Memory fallback correctly counts and rejects at 120/min threshold
- [ ] No event spam: check that `system.degraded` fires at most once/60s per org

---

## Phase 3: System Health Integration — Events, Alerts, and Status Reporting

### Overview
Wire the policy rate limiter degradation into the existing system health infrastructure: event titles in SystemAlertListener, health endpoint reporting, and email notifications with clear copy.

### Implementation:

#### 1. SystemAlertListener — Add Policy Rate Limiter Event Titles and Recovery Body
**File**: `apps/api/src/modules/notifications/system-alert.listener.ts`
**Changes**: Add title mappings and recovery body.

```typescript
// In ALERT_TITLES map (line ~11-17):
// NOTE: This title is used as the email subject line (prefixed with "TinyOps: " by the email template).
// Keep it concise and non-alarming — managers scan subjects to decide if action is needed.
'policy-rate-limiter-degraded': 'Policy rate limiting temporarily adjusted (no action needed)',

// In RECOVERY_TITLES map (line ~19-21):
'policy-rate-limiter-recovered': 'Policy rate limiting fully restored',

// In handleRecovered (line ~63-90), add body for the new type.
// NOTE: The existing code uses a ternary for body selection. Refactor to if-else chain
// or a RECOVERY_BODY_MAP to cleanly support the new type:
const RECOVERY_BODY: Record<string, string> = {
  'webhook-rate-limiter-recovered': 'Rate limiting is back to full operation. All your webhook integrations are processing normally.',
  'policy-rate-limiter-recovered': 'Policy webhook rate limiting is back to full operation. All policy checks are processing normally.',
};
const body = RECOVERY_BODY[payload.type ?? ''] ?? `${title} — all systems operating normally.`;
```

**Email copy specification (single source of truth — TITLE_MAP entries ARE the email subjects):**
- The existing pipeline uses `ALERT_TITLES[type]` as the email subject and `payload.message` as the email body.
- **Degraded**: subject = TITLE_MAP entry above; body = `payload.message` from `system.degraded` event (set in `emitDegradedForOrg`)
- **Recovery**: subject = RECOVERY_TITLES entry above; body = hardcoded in `handleRecovered` switch/if (added above)
- No separate subject configuration is needed — the TITLE_MAP IS the subject.

#### 2. SystemHealthController — Report Policy Rate Limiter Mode
**File**: `apps/api/src/modules/system/system-health.controller.ts`
**Changes**: Add `PolicyWebhookService` to constructor injection (module wiring already exists: `SystemModule` imports `PoliciesModule` which exports `PolicyWebhookService`). Include `policyRateLimiter` mode in the health response.

```typescript
// Add to constructor:
private readonly policyWebhookService: PolicyWebhookService,

// In getHealth() response (line ~47):
policyRateLimiter: this.policyWebhookService.getRateLimiterMode(),
```

#### 3. Shared Types — Add `policyRateLimiter` to SystemHealthResponse
**File**: `packages/shared/src/types/system-health.ts`
**Changes**: Add optional field (allows staggered deploy — frontend deployed before backend gets `undefined`, which safely evaluates as falsy).

```typescript
export interface SystemHealthResponse {
  // ... existing fields
  rateLimiter: RateLimitMode;
  policyRateLimiter?: RateLimitMode; // Optional for backwards-compat during deploy
  // ...
}
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- **SystemAlertListener**: `system.degraded` with type `policy-rate-limiter-degraded` uses correct title
- **SystemAlertListener**: `system.recovered` with type `policy-rate-limiter-recovered` uses correct title and body text
- **PolicyWebhookService.getRateLimiterMode**: Returns `'redis'` when healthy, `'memory-fallback'` when degraded

#### Integration Tests:
- **Health endpoint**: Returns `policyRateLimiter: 'memory-fallback'` when service is degraded
- **Health endpoint**: Returns `policyRateLimiter: 'redis'` when healthy

### Success Criteria:

#### Automated Verification:
- [ ] SystemAlertListener tests pass with new event types
- [ ] Health endpoint returns correct `policyRateLimiter` mode
- [ ] TypeScript compilation passes with updated shared types

#### Manual Verification:
- [ ] Trigger Redis failure → check email notification received with correct subject/body
- [ ] Check health endpoint returns `policyRateLimiter: 'memory-fallback'` during degradation
- [ ] Verify recovery email sent after 60s hysteresis with correct subject/body

---

## Phase 4: Frontend — Degraded Banner Activation and Delivery Log Enhancements

### Overview
Activate the existing `DegradedModeBanner` for policy webhooks, add `throttled_degraded` help text with reassurance, surface response info in human-readable format, define banner priority logic, and add a recovery toast.

### Implementation:

#### 1. DegradedModeBanner — Check Policy Rate Limiter Status + Priority Logic
**File**: `apps/web/src/components/webhooks/degraded-mode-banner.tsx`
**Changes**: 
- Check both `data.rateLimiter` and `data.policyRateLimiter` for degraded state
- Define single `getWorstStatus()` to resolve multi-subsystem state into one banner message
- Update banner copy from "System update" to "Temporary rate limit adjustment"
- Update "Learn more" link to `/help/rate-limiter#policy-webhooks`

**IMPORTANT — Integration with existing code**: The existing component (line 24-44) has a `useEffect` that manages `consecutiveDegraded` / `consecutiveHealthy` state based on `data.rateLimiter === 'memory-fallback'`. Replace that check on line 27 with `getWorstStatus(data) === 'degraded'`. Do NOT add a parallel state machine — edit the existing one.

```typescript
// Priority logic — only ONE banner state at a time:
function getWorstStatus(data: SystemHealthResponse | null): 'healthy' | 'degraded' {
  if (!data) return 'healthy';
  if (data.rateLimiter === 'memory-fallback' || data.policyRateLimiter === 'memory-fallback') {
    return 'degraded';
  }
  return 'healthy';
}

// Replace existing check at line 27:
// OLD: const isDegraded = data?.rateLimiter === 'memory-fallback';
// NEW: const isDegraded = getWorstStatus(data) === 'degraded';

// Banner copy (not "System update" — that implies planned maintenance):
// Title: "Temporary rate limit adjustment"
// Body: "Rate limiting is using a backup method. Your webhooks continue processing normally. 
//        This typically resolves within minutes."
// Link: "Learn more" → /help/rate-limiter#policy-webhooks
```

#### 2. Recovery Toast — Closure Notification
**File**: `apps/web/src/components/webhooks/degraded-mode-banner.tsx`
**Changes**: When health transitions from degraded → healthy, fire a sonner toast ONLY if the banner was previously dismissed (user navigated away or explicitly dismissed). If the recovery banner is showing (user is still on the page), the banner already provides closure — do not double-notify.

```typescript
// When consecutive healthy polls detected (existing 2-poll debounce):
// The existing code shows a green recovery banner. ADDITIONALLY:
// If the degraded banner was dismissed (state: wasDismissed === true), fire toast instead:
if (wasDismissed) {
  toast.success('Rate limiting restored', {
    description: 'All systems operating normally.',
    duration: 6000,
  });
}
// If banner is still visible, the green recovery state provides sufficient closure.
```

#### 3. PolicyWebhookActivity — Updated `throttled_degraded` Help Text
**File**: `apps/web/src/components/settings/policy-webhook-activity.tsx`
**Changes**: Help text that closes the anxiety loop for all personas.

```typescript
// In REJECT_HELP map:
throttled_degraded: 'This delivery was temporarily slowed during a brief system adjustment. No action needed — GitHub automatically retries with the Retry-After header, and your policy check will be processed when the retry arrives (usually within 30 seconds). Learn more',
// "Learn more" links to /help/rate-limiter#policy-webhooks
```

#### 4. PolicyWebhookActivity — Human-Readable Response Info in Expanded View
**File**: `apps/web/src/components/settings/policy-webhook-activity.tsx`
**Changes**: For `rate_limited` and `throttled_degraded` deliveries, show a human-readable sentence (not raw headers) in the expanded row. Raw headers available via "Show technical details" disclosure.

```typescript
// In expanded delivery detail section:
{(delivery.status === 'rate_limited' || delivery.status === 'throttled_degraded') && (
  <div className="rounded-lg bg-surface-primary border border-edge px-3 py-2 mt-3">
    <p className="text-xs text-content-secondary">
      GitHub was told to retry after <span className="font-mono text-content-primary">{delivery.responseRetryAfter ?? 30}s</span>.
      {delivery.status === 'throttled_degraded' 
        ? ' This was a temporary system adjustment — no action needed.'
        : ' You are sending more than 120 webhooks per minute.'}
    </p>
    <details className="mt-2">
      <summary className="text-2xs text-content-tertiary cursor-pointer hover:text-content-secondary">
        Show technical details
      </summary>
      <div className="mt-1 space-y-1 font-mono text-2xs text-content-tertiary">
        <div>Retry-After: {delivery.responseRetryAfter ?? 30}</div>
        <div>X-RateLimit-Remaining: {delivery.responseRateLimitRemaining ?? 0}</div>
      </div>
    </details>
  </div>
)}
```

#### 5. PolicyWebhookActivity — Filter Cross-Reference Note
**File**: `apps/web/src/components/settings/policy-webhook-activity.tsx`
**Changes**: When user filters by "Rate Limited" and there are `throttled_degraded` entries, show a subtle note.

```typescript
// Above filtered results when filter === 'rate_limited' and throttled_degraded entries exist:
// "System-throttled entries appear under 'Throttled (System)' in the filter."
// text-2xs text-content-tertiary, dismissible
```

#### 6. API Client — Update SystemHealthResponse Type
**File**: `apps/web/src/lib/api-client.ts`
**Changes**: Ensure `getSystemHealth()` response type includes `policyRateLimiter?: RateLimitMode`.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- **DegradedModeBanner**: Shows when `policyRateLimiter === 'memory-fallback'`
- **DegradedModeBanner**: Shows when both generic and policy rate limiters degraded (single banner, not two)
- **DegradedModeBanner**: Banner copy says "Temporary rate limit adjustment" (not "System update")
- **DegradedModeBanner**: Recovery toast fires on transition from degraded → healthy
- **getWorstStatus**: Returns `'degraded'` when either or both subsystems degraded
- **PolicyWebhookActivity**: `throttled_degraded` entries show correct help text with "Learn more" link
- **PolicyWebhookActivity**: Expanded row shows human-readable response info

#### Integration Tests:
- **Full flow**: Redis fails → health endpoint reports degraded → frontend shows banner within 2 poll cycles (60s)

### Success Criteria:

#### Automated Verification:
- [ ] Frontend TypeScript compilation passes
- [ ] Component unit tests pass
- [ ] Shared types match backend response

#### Manual Verification:
- [ ] DegradedModeBanner appears on policy webhook activity page during Redis outage
- [ ] Banner says "Temporary rate limit adjustment" (not "System update")
- [ ] Recovery toast appears when system transitions to healthy
- [ ] Response info visible in expanded delivery row (human-readable + technical details disclosure)
- [ ] Filter cross-reference note appears when filtering "Rate Limited" with throttled_degraded entries present

---

## Phase 5: Proactive Rate Limit Warning Toast

### Overview
Add a toast notification (via sonner) that fires when a rule crosses 90% rate limit usage, giving users advance warning before webhooks start getting rejected.

### Implementation:

#### 1. Backend — Rate Limit Status Endpoint
**File**: `apps/api/src/modules/policies/policy-webhook.controller.ts`
**Changes**: Add `GET /api/policy-webhooks/rate-limit-status` endpoint returning current usage. Returns `resetsInMs` (server-calculated) to avoid clock-skew issues.

```typescript
@Get('rate-limit-status')
async getRateLimitStatus(@Req() req) {
  const orgId = req.org.id;
  return this.webhookService.getRateLimitStatus(orgId);
}
```

#### 2. PolicyWebhookService — getRateLimitStatus method
**File**: `apps/api/src/modules/policies/policy-webhook.service.ts`
**Changes**: Add method to query current rate limit counters. Uses `Number.isNaN` check per QR-003.

```typescript
async getRateLimitStatus(orgId: string): Promise<{
  mode: 'redis' | 'memory-fallback';
  current: number;
  limit: number;
  resetsInMs: number;
}> {
  const mode = this.getRateLimiterMode();
  if (mode === 'memory-fallback') {
    const key = `policy-rate:${orgId}`;
    const entry = this.fallbackCounters.get(key);
    const current = entry ? entry.count : 0;
    const resetsInMs = entry ? Math.max(0, entry.resetAt - Date.now()) : 0;
    return { mode, current, limit: RATE_LIMIT_MAX, resetsInMs };
  }

  if (!this.redis) {
    return { mode, current: 0, limit: RATE_LIMIT_MAX, resetsInMs: 0 };
  }

  try {
    const key = `policy-webhook:rate:${orgId}`;
    const raw = await this.redis.get(key);
    const parsed = raw ? parseInt(raw, 10) : 0;
    const current = Number.isNaN(parsed) ? 0 : parsed;
    const pttl = await this.redis.pttl(key);
    const resetsInMs = pttl > 0 ? pttl : 0;
    return { mode, current, limit: RATE_LIMIT_MAX, resetsInMs };
  } catch {
    return { mode: 'memory-fallback', current: 0, limit: RATE_LIMIT_MAX, resetsInMs: 0 };
  }
}
```

#### 3. Rate Limit Warning Hook
**File**: `apps/web/src/hooks/use-rate-limit-warning.ts` (new file)
**Changes**: Hook that polls rate limit status and fires toast at 90% threshold.

```typescript
// Hook polls GET /api/policy-webhooks/rate-limit-status every 30s
// Optimization: only start polling after the first webhook delivery is detected
//   (check existing deliveryStats.total > 0 from the activity page data — if 0, skip polling entirely)
// When current/limit >= 0.9, trigger sonner toast
// Deduplicate: only fire once per rate-limit window (track lastFiredAt, compare with resetsInMs)
// Only fires for the active org context
// "Don't show again" option → stores preference in localStorage with key `rate-limit-warning-dismissed-${orgId}`
```

#### 4. Toast Configuration
**Changes**: Persistent toast (no auto-dismiss) with explicit actions. Note: 120/min is currently a fixed limit (not user-configurable), so the CTA routes to the help page for context rather than a settings page that has nothing to adjust.

```typescript
// Toast config:
// Icon: AlertTriangle in text-status-warning
// Title: "Approaching rate limit"
// Body: "You're at {X}% of the 120 webhook/minute limit. If exceeded, 
//        GitHub will be asked to slow down and retry."
// Actions: "Learn more" (routes to /help/rate-limiter#policy-webhooks), "Got it" (dismiss)
// Persistent: no auto-dismiss, requires user action
// "Don't show again" link → localStorage preference with key `rate-limit-warning-dismissed-${orgId}`
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- **getRateLimitStatus**: Returns correct data when Redis healthy
- **getRateLimitStatus**: Returns fallback data when Redis unavailable
- **getRateLimitStatus**: Uses `Number.isNaN` check (QR-003 compliant)
- **use-rate-limit-warning hook**: Fires toast at 90% threshold
- **use-rate-limit-warning hook**: Does not re-fire within same window
- **use-rate-limit-warning hook**: Respects "don't show again" preference

#### Integration Tests:
- **Endpoint**: `GET /api/policy-webhooks/rate-limit-status` returns 200 with valid shape

### Success Criteria:

#### Automated Verification:
- [ ] Endpoint returns correct schema
- [ ] Hook tests pass with mocked API responses
- [ ] TypeScript passes

#### Manual Verification:
- [ ] Toast appears when rate limit hits 90%
- [ ] Toast is persistent (does not auto-dismiss)
- [ ] "Learn more" navigates to help page (#policy-webhooks section)
- [ ] "Don't show again" persists across sessions (localStorage)

---

## Phase 6: Policy Rate Limit Radial Pressure Gauge

### Overview
Create a new `PolicyRateLimitGauge` component as a radial pressure meter with threshold-based glow transitions. Place as a standalone element (not inside the KPI grid) to maintain visual rhythm. The existing `RateLimitGauge` (per-rule horizontal bar) remains unchanged.

### Implementation:

#### 1. Policy Rate Limit Radial Gauge (New Component)
**File**: `apps/web/src/components/settings/policy-rate-limit-gauge.tsx` (new file)
**Changes**: Create a new radial gauge component specifically for the policy webhook org-level rate limit. The existing `rate-limit-gauge.tsx` remains unchanged (it is per-rule, uses a different API endpoint `getRateLimitStatus(ruleId)`, and returns `resetsAt` as ISO string). This new component uses the Phase 5 endpoint (`GET /api/policy-webhooks/rate-limit-status`) which returns `resetsInMs` (server-calculated milliseconds).

```typescript
// Visual states:
// <60% usage: accent fill, no glow
// 60-85%: status-warning fill, faint amber outer glow (shadow-[0_0_12px_rgb(var(--status-warning)/0.12)])
// >85%: status-danger fill, static glow (NOT pulse — avoid conflicting with StatusPulse)
// 100%: full arc, persistent danger glow
// Degraded mode: dashed stroke (SVG stroke-dasharray), tooltip: "Exact usage unavailable. Limit is still enforced."

// Accessibility (matching existing horizontal gauge pattern):
// Container: role="meter" aria-valuenow={current} aria-valuemin={0} aria-valuemax={limit}
//            aria-label="Webhook rate limit: {percentage}% used{threshold state}"
// Example: "Webhook rate limit: 87% used, approaching limit"

// Below gauge: "Resets in {X}s" countdown (font-mono, text-2xs, text-content-tertiary)
// Usage text: "{current}/{limit} per min" (font-mono, text-xs, text-content-secondary)

// Reduced motion: static arc fill, no glow animation, no transitions
```

#### 2. Policy Rate Limit Gauge Integration
**File**: `apps/web/src/components/settings/policy-webhook-activity.tsx`
**Changes**: Add the radial gauge as a standalone element BETWEEN the KPI row and the delivery log. Give it breathing room with proper spacing (`my-6`). Do NOT insert into the KPI grid (different shape/density would break visual rhythm).

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- **PolicyRateLimitGauge**: Renders correct arc fill percentage
- **PolicyRateLimitGauge**: Shows warning state at 60-85%
- **PolicyRateLimitGauge**: Shows danger state above 85% (static glow, NOT pulse)
- **PolicyRateLimitGauge**: Shows dashed stroke in degraded mode
- **PolicyRateLimitGauge**: Has `role="meter"` with correct aria attributes
- **PolicyRateLimitGauge**: Reduced motion renders static (no animation classes)

### Success Criteria:

#### Automated Verification:
- [ ] Component renders without errors at all threshold levels
- [ ] TypeScript passes
- [ ] ARIA attributes present and correct
- [ ] `prefers-reduced-motion` media query applied

#### Manual Verification:
- [ ] Gauge visually matches ProtectionScore glow language (static glow at danger, not pulse)
- [ ] Smooth transitions between states (unless reduced motion)
- [ ] Countdown timer updates correctly
- [ ] Degraded mode dashed stroke is visually distinct
- [ ] Does NOT compete with StatusPulse animation elsewhere on page

---

## Phase 7: Delivery Timeline Clustering

### Overview
When 3+ consecutive deliveries share the same status and occur within 60 seconds, collapse them into a single cluster row. Clustering is computed per-page only (not across paginated data).

### Implementation:

#### 1. Clustering Logic
**File**: `apps/web/src/components/settings/policy-webhook-activity.tsx`
**Changes**: Add client-side clustering with proper accessibility.

```typescript
// Clustering algorithm (per-page):
// 1. Iterate deliveries in display order (desc by receivedAt)
// 2. If current.status === previous.status && timeDiff < 60s, add to cluster
// 3. When cluster size >= 3, render cluster row instead of individual rows
// 4. Cluster row: status icon + "N deliveries {status} across M repos" + time range
// 5. Click to expand: render individual entries immediately (entries already in memory from page fetch)

// Cluster row element:
// <button> with aria-expanded={isOpen} controlling the expanded region
// Wrap expanded content in role="group" aria-label="N deliveries, status"
// After expansion, focus remains on button (standard disclosure pattern)

// Cluster row styling:
// bg-surface-secondary/40 (not directional gradient — consistent with existing surface patterns)
// Slightly increased padding (p-4 vs p-3 for regular rows)
// Subtle horizontal rule separating from adjacent single rows
// Status icon color communicates severity (no background gradient needed)
// No left-border accent (per brand rules)

// Cluster summary includes repo names:
// "12 deliveries throttled (system) across 3 repos, 14:02–14:08"
```

#### 2. Cluster Loading State
For clusters rendered from paginated data (already in memory from the page fetch), render immediately. No loading state needed since entries are client-side. If a future enhancement adds server-side clustering with lazy loading, add skeleton state then.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- **Clustering**: 3 consecutive same-status deliveries within 60s form a cluster
- **Clustering**: Different statuses break the cluster
- **Clustering**: Deliveries >60s apart break the cluster
- **Clustering**: <3 entries render individually (no cluster)
- **Clustering**: Expand/collapse toggles aria-expanded
- **Clustering**: Cluster summary includes repo count
- **Clustering**: Focus remains on button after expand

### Success Criteria:

#### Automated Verification:
- [ ] Clustering logic produces correct groups for test data
- [ ] TypeScript passes
- [ ] ARIA attributes correct (aria-expanded, role="group")
- [ ] No layout shift on expand/collapse

#### Manual Verification:
- [ ] During simulated thundering herd, log is readable (not 60+ individual rows)
- [ ] Expanding a cluster shows all individual entries with repo names
- [ ] Time range display is correct
- [ ] Keyboard navigation works (Enter/Space to toggle, focus management)

---

## Phase 8: Degraded Mode Flapping State Visual

### Overview
Add a distinct visual state for Redis connection flapping (intermittent) vs full fallback (sustained). The flapping state uses a static visual indicator (dashed border) rather than animation, with an animated gradient only for users without reduced-motion preference.

### Implementation:

#### 1. Backend — Track Flapping State
**File**: `apps/api/src/modules/policies/policy-webhook.service.ts`
**Changes**: Track transitions between Redis and fallback. Filter timestamps on push (not just on read) to prevent unbounded growth.

```typescript
private transitionTimestamps: number[] = [];
private readonly FLAP_WINDOW_MS = 5 * 60 * 1000;
private readonly FLAP_THRESHOLD = 3;

private recordTransition(): void {
  const now = Date.now();
  // Filter on push to prevent unbounded growth
  this.transitionTimestamps = this.transitionTimestamps.filter(t => now - t < this.FLAP_WINDOW_MS);
  this.transitionTimestamps.push(now);
}

get isFlapping(): boolean {
  // Array is already pruned on each push via recordTransition().
  // Only need length check here — no redundant filtering.
  return this.transitionTimestamps.length >= this.FLAP_THRESHOLD;
}
```

Call `recordTransition()` at the point where `usingFallback` changes state (both entering and leaving fallback).

#### 2. Health Endpoint — Expose Flapping
**File**: `apps/api/src/modules/system/system-health.controller.ts`
**Changes**: Add `policyRateLimiterFlapping?: boolean` to health response.

```typescript
policyRateLimiterFlapping: this.policyWebhookService.isFlapping,
```

#### 3. Shared Types — Add Flapping Field
**File**: `packages/shared/src/types/system-health.ts`
**Changes**: Add `policyRateLimiterFlapping?: boolean` to `SystemHealthResponse`.

#### 4. DegradedModeBanner — Flapping Visual with Reduced-Motion Fallback
**File**: `apps/web/src/components/webhooks/degraded-mode-banner.tsx`
**Changes**: When `policyRateLimiterFlapping === true`, render distinct visual.

```typescript
// Flapping state visual:
// Default (motion OK): oscillating gradient background (8s CSS cycle)
//   bg-[linear-gradient(90deg,rgb(var(--status-warning)/0.04)_0%,transparent_50%,rgb(var(--status-warning)/0.04)_100%)]
//   background-size: 200% 100%; animation: shimmer 8s ease-in-out infinite;
//
// Reduced motion fallback: static dashed border
//   border-dashed border-status-warning/40
//   No animation, communicates instability via the dashed pattern
//
// Minimum display duration: 5 seconds once shown (prevents sub-second flash if next poll resolves it)
//
// Copy (concise for busy managers — no jargon):
// Bold status: "Connection unstable. Recovering automatically."
// Detail: "Rate limiting is experiencing brief interruptions. Your webhooks continue 
//          processing. Some deliveries may receive temporary 429 responses — GitHub 
//          retries these automatically."
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- **recordTransition + isFlapping**: Returns false with <3 transitions in 5 minutes
- **recordTransition + isFlapping**: Returns true with 3+ transitions in 5 minutes
- **recordTransition**: Old timestamps outside window are purged on push
- **recordTransition**: Array does not grow unboundedly between reads
- **DegradedModeBanner**: Renders animated gradient when flapping=true (motion OK)
- **DegradedModeBanner**: Renders dashed border when flapping=true (reduced motion)
- **DegradedModeBanner**: Standard warning when flapping=false but degraded
- **DegradedModeBanner**: Minimum 5-second display duration

### Success Criteria:

#### Automated Verification:
- [ ] Flapping detection logic tests pass
- [ ] TypeScript passes with new shared type field
- [ ] Banner renders both motion states without errors

#### Manual Verification:
- [ ] Oscillating gradient visually distinct from solid degraded banner
- [ ] Dashed border renders correctly with `prefers-reduced-motion`
- [ ] Banner shows minimum 5 seconds even if next poll is healthy
- [ ] Flapping state text leads with "Connection unstable. Recovering automatically." (scannable)

---

## Phase 9: Webhook Health Sparkline and Dashboard Widget

### Overview
Add a sparkline next to OpsPulse showing policy webhook success rate over the last hour, and extend the WebhookHealthWidget to include policy webhook stats. Includes empty-state handling.

### Implementation:

#### 1. Backend — Historical Policy Webhook Health Data
**File**: `apps/api/src/modules/policies/policy-webhook.controller.ts`
**Changes**: Add `GET /api/policy-webhooks/health-history` endpoint returning up to 12 data points.

```typescript
@Get('health-history')
async getHealthHistory(@Req() req) {
  const orgId = req.org.id;
  return this.webhookService.getHealthHistory(orgId);
}
```

#### 2. PolicyWebhookService — getHealthHistory
**File**: `apps/api/src/modules/policies/policy-webhook.service.ts`
**Changes**: Query delivery stats in 5-minute buckets. Uses existing composite index `idx_policy_webhook_deliveries_org_received` on `(orgId, receivedAt)`.

```typescript
async getHealthHistory(orgId: string): Promise<{ timestamp: string; successRate: number }[]> {
  const db = getDb();
  const since = new Date(Date.now() - 60 * 60 * 1000);
  
  const buckets = await db
    .select({
      bucket: sql<string>`date_trunc('hour', ${policyWebhookDeliveries.receivedAt}) + 
        (floor(extract(minute from ${policyWebhookDeliveries.receivedAt}) / 5) * interval '5 minutes')`,
      total: sql<number>`count(*)::int`,
      successful: sql<number>`count(*) filter (where ${policyWebhookDeliveries.status} = 'accepted')::int`,
    })
    .from(policyWebhookDeliveries)
    .where(and(
      eq(policyWebhookDeliveries.orgId, orgId),
      gte(policyWebhookDeliveries.receivedAt, since),
    ))
    .groupBy(sql`1`)
    .orderBy(sql`1`)
    .limit(12);

  return buckets.map(b => ({
    timestamp: b.bucket,
    successRate: b.total > 0 ? Math.round((b.successful / b.total) * 100) : 100,
  }));
}
```

#### 3. OpsPulse — Sparkline Component
**File**: `apps/web/src/components/dashboard/ops-pulse.tsx`
**Changes**: Add a 40x16px SVG sparkline next to the status label when sidebar is expanded.

```typescript
// SVG path, 40px wide, 16px tall
// Plots last 12 data points (5-min intervals = 1 hour)
// Color: accent when all healthy, gradient stroke (accent → warning → danger) when failures
// On hover: tooltip with exact percentage at that point
// Collapsed sidebar: hidden (only dot shows)
// Reduced motion: static line (no draw animation)

// Empty state (no data or all 100%):
// Render a subtle flat line at top of sparkline in text-content-tertiary/30 opacity
// Communicates "monitoring active, nothing to report" — no layout shift when data arrives
```

#### 4. WebhookHealthWidget — Include Policy Webhook Stats
**File**: `apps/web/src/components/dashboard/webhook-health-widget.tsx`
**Changes**: Add "Policy Webhooks" section. When policy rate limiter is in backup mode, bubble the status indicator to the top of the widget (above KPIs) to draw attention for managers who only glance.

```typescript
// When policyRateLimiter === 'memory-fallback':
//   Move status line to TOP of widget with subtle bg-status-warning/5 background tint
//   Status: "Policy Rate Limiter: Backup ⚠" (pulsing dot)
// When healthy:
//   Status line appears below KPIs in normal position
//   Status: "Policy Rate Limiter: Redis ✓"
//
// Additional KPIs (below existing):
// "Policy Webhooks" subheading (text-2xs uppercase tracking-wider)
// Received (7d), Eval Success Rate, Failed Checks
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- **getHealthHistory**: Returns up to 12 buckets with correct success rates
- **getHealthHistory**: Empty data returns empty array (not faked 100% points)
- **Sparkline**: Renders SVG path from data points
- **Sparkline**: Empty/all-100% state renders flat line (not hidden)
- **WebhookHealthWidget**: Shows policy webhook stats section
- **WebhookHealthWidget**: Status indicator bubbles to top when degraded
- **WebhookHealthWidget**: Status indicator in normal position when healthy

### Success Criteria:

#### Automated Verification:
- [ ] History endpoint returns correct shape with 12 max data points
- [ ] Sparkline renders from test data including empty state
- [ ] Widget TypeScript passes

#### Manual Verification:
- [ ] Sparkline visible in expanded sidebar, hidden when collapsed
- [ ] Sparkline gradient reflects actual health
- [ ] Policy webhook KPIs on dashboard match activity page data
- [ ] Policy rate limiter status indicator bubbles to top when degraded
- [ ] No layout shift when sparkline data loads

---

## Phase 10: Help Page and Documentation Updates

### Overview
Update the rate-limiter help page to cover policy webhooks accurately, add inline help links, ensure discoverability, and document instance-local dedup behavior.

### Implementation:

#### 1. Help Page — Cover Policy Webhooks
**File**: `apps/web/src/app/(dashboard)/help/rate-limiter/page.tsx`
**Changes**: Add a "Policy Webhooks" section with `id="policy-webhooks"` anchor. Content:

- **How it works**: "Policy webhooks are rate-limited to 120 requests per minute per organization."
- **What happens during infrastructure issues**: "During brief infrastructure adjustments, rate limiting switches to a backup method. Some webhooks may receive a temporary 429 response with a Retry-After header."
- **Are my webhooks lost?**: "No webhook data is lost. During brief system adjustments, some webhooks receive a temporary 429 response with a Retry-After header. GitHub automatically retries these, and the retry is processed successfully."
- **Status meanings**:
  - `rate_limited` = "You're sending more than 120 webhooks per minute. Consider reducing webhook frequency or upgrading your plan."
  - `throttled_degraded` = "A brief system adjustment temporarily slowed processing. No action needed — this resolves automatically."
- **Recovery**: "Recovery is automatic. You'll see a green banner in the dashboard when full operation is restored. In most cases you'll also receive a recovery email. If the dashboard shows healthy but you haven't received a recovery email, the system has already recovered — no action needed."
- **Duplicate processing note**: "During brief system updates, duplicate detection uses local memory. In rare cases, a webhook may be processed twice. This is preferable to losing webhook data."
- **Technical details** (expandable section for power users): "Rate limiting uses Redis for distributed counting. During brief Redis connectivity issues, a per-instance in-memory counter takes over. This may result in slightly different limits across servers."

#### 2. Help Page — Discoverability
**File**: `apps/web/src/components/settings/policy-webhook-activity.tsx`
**Changes**: Add a small `?` icon button next to the page title that links to `/help/rate-limiter#policy-webhooks`. This ensures the help page is discoverable even when no errors are present.

#### 3. Help Page — Link from Delivery Log
**File**: `apps/web/src/components/settings/policy-webhook-activity.tsx`
**Changes**: Both `rate_limited` and `throttled_degraded` help text strings end with a "Learn more" link to `/help/rate-limiter#policy-webhooks`.

#### 4. Help Page — First-Timer Onboarding Hint
**File**: `apps/web/src/components/settings/policy-webhook-activity.tsx`
**Changes**: In the empty state (no deliveries yet), include a brief inline note: "Policy webhooks are rate-limited to 120 per minute. In rare cases, you may see temporary throttling during system maintenance — GitHub handles this automatically."

#### 5. Duplicate Status Help Text
**File**: `apps/web/src/components/settings/policy-webhook-activity.tsx`
**Changes**: Add `REJECT_HELP` entry for `duplicate` status if not already present.

```typescript
duplicate: 'This webhook was already processed. Duplicate detection prevented it from running twice.',
```

#### 6. Recent Event Indicator
**File**: `apps/web/src/components/settings/policy-webhook-activity.tsx`
**Changes**: When `throttled_degraded` entries exist in the last hour but the system is now healthy (no active degradation), show a subtle note above the delivery list.

```typescript
// "System briefly used backup rate limiting {relative time}. All retries were processed successfully."
// text-xs text-content-secondary, with a CheckCircle icon in text-status-success
// Only shows if there are throttled_degraded entries in the current page AND system is healthy
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- **Help page**: Renders without errors
- **Help page**: Contains element with `id="policy-webhooks"`
- **Delivery log links**: `rate_limited` help text includes "Learn more" link
- **Delivery log links**: `throttled_degraded` help text includes "Learn more" link
- **Empty state**: Shows onboarding hint about rate limits
- **Recent event indicator**: Shows when throttled_degraded entries exist + system healthy
- **Recent event indicator**: Hidden when system is degraded (banner takes over)

### Success Criteria:

#### Automated Verification:
- [ ] Help page renders without hydration errors
- [ ] All internal links resolve (no 404s)
- [ ] TypeScript passes
- [ ] REJECT_HELP entries all present

#### Manual Verification:
- [ ] Help page is navigable and readable
- [ ] `?` icon next to page title links correctly
- [ ] "Learn more" links from delivery log open correct section
- [ ] Content is clear to a non-technical user
- [ ] Empty state shows onboarding hint
- [ ] Recent event indicator shows after recovery with correct relative time

---

## Testing Strategy

Tests are integrated into each phase above (TDD approach). Summary of test coverage:

| Area | Type | Count |
|------|------|-------|
| Rate limit fallback + hysteresis | Unit | 14 |
| Event throttling (degradedOrgs) | Unit | 4 |
| Controller response codes + headers | Integration | 3 |
| Health endpoint reporting | Integration | 2 |
| Email notification (titles + body) | Unit | 2 |
| Frontend banner + recovery toast | Unit | 7 |
| Rate limit status endpoint | Unit | 4 |
| Warning toast hook | Unit | 3 |
| Radial gauge + accessibility | Unit | 6 |
| Clustering logic + a11y | Unit | 7 |
| Flapping detection | Unit | 4 |
| Flapping banner visuals | Unit | 4 |
| Sparkline + dashboard widget | Unit | 7 |
| Help page + delivery log links | Unit | 7 |
| Database migration | Unit | 2 |

**Critical test updates**: `policy-webhook.service.test.ts` — ALL `new PolicyWebhookService(...)` calls (lines 146, 471, and any others) must be updated to pass mock `EventEmitter2` as second argument. The test at line 469-485 must change from `.rejects.toThrow('Redis connection lost')` to validating graceful `{ mode: 'memory-fallback', allowed: true/false }` response.

## Performance Considerations

- **Memory fallback**: Capped at 1000 entries with FIFO eviction — bounded memory usage
- **Cleanup interval**: 5-minute sweep removes stale counters — prevents memory leak
- **Event throttling**: Degraded events throttled to 1/60s per org via `degradedOrgs` Map (1000 max) — prevents notification spam
- **Command timeout**: 5000ms ensures Redis calls fail fast without false-positiving legitimate operations. BullMQ is unaffected (uses own connection).
- **Sparkline data**: 12 points max, uses existing composite index — minimal payload and fast query
- **Clustering**: Client-side only, O(n) single pass over already-fetched page data — no extra API calls
- **Health polling**: Uses existing 30s poll — no additional network requests for banner
- **Flapping timestamps**: Array filtered on push, bounded to 5-minute window — never grows unboundedly

## Quality Rules Compliance (REQUIRED)

| Rule | Relevant? | How Satisfied |
|------|-----------|---------------|
| QR-001: No sequential loop updates | No | No batch DB operations in this fix |
| QR-002: All queries must have limits | Yes | `getHealthHistory` has `.limit(12)`, all existing queries already limited |
| QR-003: No raw parseInt | Yes | `getRateLimitStatus` uses `parseInt` + `Number.isNaN` guard: `const parsed = raw ? parseInt(raw, 10) : 0; const current = Number.isNaN(parsed) ? 0 : parsed;` |
| QR-004: JSONB typed access | No | No JSONB columns affected |
| QR-005: Rate limiting must fail closed | **YES — PRIMARY** | This is the fix. Memory fallback enforces same 120/min limit with in-memory counters. Matches `webhook-rate-limiter.ts` pattern. `degradedOrgs` Map throttles events. |
| QR-006: Dedup/idempotency TTL | No | Dedup logic not modified (already has TTL check) |
| QR-007: Token validation | No | No token handling |
| QR-008: Public endpoints rate limited | No | New endpoints are behind JwtGuard+OrgGuard |
| QR-009: Fire-and-forget error logging | Yes | Event emission is synchronous via EventEmitter2 — no lost events. `logDelivery` already has try/catch with `log.warn`. |
| QR-010: Loops/waits must have timeouts | Yes | `commandTimeout: 5000` prevents indefinite hangs. Cleanup interval on fixed schedule (no polling loop). |
| QR-011: DB commit before fallible side-effects | No | No DB+side-effect combos introduced |
| QR-012: No hardcoded string literals | Yes | Status values use string constants matching shared type definitions. Event types are deterministic strings used in Map lookups. |
| QR-013: Centralized config | Yes | Rate limit constants are module-level (same as existing pattern). `commandTimeout` is in redis.module.ts initialization (appropriate location). |
| QR-014: Distinct states | **YES** | Using separate `throttled_degraded` status (infra issue) vs `rate_limited` (legitimate over-limit). Controller selects based on `rateLimit.mode`. |
| QR-015: Bulk-load before loop | No | No loop-based lookups |

## Migration Notes

- **Database migration**: Single additive migration (two nullable integer columns). No data backfill needed. Fully backwards-compatible. **Must be applied before Phase 2 code deploys** (Phase 1 in this plan).
- **Shared types**: `policyRateLimiter?: RateLimitMode` is optional. Frontend receives `undefined` before backend deploys — safely evaluates as falsy. No deployment ordering constraint.
- **Redis command timeout**: 5000ms on the global app Redis instance. BullMQ uses its own connection (unaffected). Verified: no other commands in the codebase legitimately exceed 5s.
- **Event types**: New event types (`policy-rate-limiter-degraded`/`-recovered`) added to SystemAlertListener title maps. `handleRecovered` extended with body text for the new type.
- **Constructor change**: `PolicyWebhookService` now requires `EventEmitter2` as second constructor arg. All test instantiations must be updated. NestJS DI handles this automatically in production.
- **Deploy order**: Apply DB migration → deploy backend → deploy frontend. Frontend is backwards-compatible at all stages.

## References

- Original ticket: Issue #333
- Quality rules: `docs/context/quality-rules.md` (QR-005 specifically)
- Pattern reference: `apps/api/src/modules/webhooks/webhook-rate-limiter.ts` (the gold standard)
- Event system: `apps/api/src/modules/notifications/system-alert.listener.ts`
- Frontend health: `apps/web/src/contexts/system-health-context.tsx`
- Existing test: `apps/api/src/modules/policies/policy-webhook.service.test.ts:146,469-485`
- Related fix: Issue #299 (deploy-safety rate limiting fails open — same pattern, already resolved)
- Module wiring: `apps/api/src/modules/system/system.module.ts:10` (imports PoliciesModule), `apps/api/src/modules/policies/policies.module.ts:45` (exports PolicyWebhookService)
