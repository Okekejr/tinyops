## AI Context Summary

- **Purpose**: Fix critical webhook rate limiter fail-open vulnerability by implementing in-memory fallback, user-facing communication, and configurable rate limits
- **Use When**: Implementing issue #259 — webhook rate limiter disabled when Redis unavailable
- **Key Components**: WebhookRateLimiter, webhook.service, webhook.controller, SystemAlertListener, OpsPulse (extended), WebhookDeliveryLog, PolicyWebhookActivity, ProtectionScore, dashboard
- **Critical Dependencies**: Redis (IORedis), EventEmitter2, BullMQ notification-triggers queue, Drizzle ORM, Resend email (direct fallback), Framer Motion
- **Common Patterns**: Map-based fallback (auth.controller.ts, suppression.service.ts, redis-state-store.ts), throttled logging, system.degraded events, usePoll hook
- **Related Files**: .context/issue-259-reviews.md, packages/shared/src/types/webhook-delivery.ts, packages/db/src/schema/webhook-deliveries.ts, packages/db/src/schema/rules.ts

# Webhook Rate Limiter Fallback & Communication — Implementation Plan

## Skills To Be Used

- **manage-tests**: Use when implementing test files in Phases 1, 2, 3, 5, 6, and 7

## Overview

Issue #259 identified that `WebhookRateLimiter.checkLimit()` returns `{ allowed: true }` when Redis is null (line 24-26 of `webhook-rate-limiter.ts`), completely disabling rate limiting during Redis outages. This is a security defect: during any Redis restart, an attacker or misconfigured integration can flood webhook endpoints without throttling.

The fix: implement an in-memory fallback rate limiter (not fail-closed), add user-facing communication so users understand when degradation occurs, make rate limits configurable per-rule, and surface rate limit health across the dashboard. Three parallel reviews (business, consumer, UX) plus a validation review informed this plan.

### Design Principles (from reviews)

1. **Consumer-first language**: No technical jargon (Redis, fallback, in-memory) in user-facing copy. Use "temporary system update" / "backup method" / "resolves automatically."
2. **"No action required" messaging**: Every degradation touchpoint (email, banner, tooltip) must immediately tell users they don't need to do anything.
3. **Consolidated health signals**: Do NOT create separate SystemHealthPulse — extend the existing OpsPulse component. Users see one health indicator, not seven.
4. **Notification resilience**: The alert about Redis being down cannot depend solely on Redis (BullMQ). Add direct Resend API fallback.
5. **Honest empty/null states**: Every new UI component must specify loading, empty, error, and null-data states explicitly.
6. **No data, no component**: Defer RateLimitForecast and RateLimitTimeline to a follow-up issue — they require a history API that doesn't exist yet.

## Current State Analysis

### The Vulnerability
- **File**: `apps/api/src/modules/webhooks/webhook-rate-limiter.ts:24-26`
- When `this.redis` is null, all requests are allowed with full remaining quota
- Redis can be null when: (1) `REDIS_URL` not set (local dev), or (2) Redis connection lost (production — common on Railway)

### Existing Fallback Patterns (to follow)
- **auth.controller.ts:17-27, 121-152**: `Map<string, { count: number; resetAt: number }>`, MAX_FALLBACK_ENTRIES=500, 5-min cleanup interval, FIFO eviction, OnModuleDestroy
- **suppression.service.ts:8-91**: `Map<string, number>`, throttled logging (60s), `emitDegradedOnce()`, `system.degraded` event with type+message+orgId
- **redis-state-store.ts:19-103**: Generic `Map<K, { data: T; expiresAt: number }>`, dual-write, TTL expiry, MAX_FALLBACK_SIZE=500, `logFallbackOnce()`

### Event System
- **EventEmitter2** via `@nestjs/event-emitter` (app.module.ts:31)
- **SystemAlertListener** (`system-alert.listener.ts`): catches `system.degraded` → queues `system-alert` job on `notification-triggers` BullMQ queue → `NotificationTriggerProcessor` → `RecipientResolver` (owner+admins) → `EmailQueueService` → Resend API using `system-alert` email template
- **system.recovered** event: queues success notification via same pipeline

### Webhook Processing Flow (webhook.service.ts:43-260)
1. Content-type validation (line 45)
2. Payload size check (line 77)
3. Rule lookup (line 90)
4. Secret authentication (line 112)
5. HMAC verification (line 131)
6. Enabled/disabled check (line 176)
7. **Rate limiting** (line 193) ← vulnerability here
8. Deduplication (line 211)
9. Queue processing (line 238)

### Database Schema
- **rules.ts**: No rate limit fields. Hardcoded 60/min in `webhook-rate-limiter.ts`
- **webhook-deliveries.ts**: `status` varchar(20) — values: `accepted`, `rejected`, `rate_limited`, `disabled`, `duplicate`
- **WebhookDeliveryStatus type** (packages/shared): 5 values, no `throttled_degraded`
- **PLAN_LIMITS** (packages/shared/src/constants/limits.ts): No webhook rate limit field

### Frontend State
- **WebhookDeliveryLog** (`components/rules/webhook-delivery-log.tsx`): statusConfig maps 5 statuses to icons/badges/help text
- **PolicyWebhookActivity** (`components/settings/policy-webhook-activity.tsx`): 4 KPI cards, expandable rows with dual-dot status, help text per status, 10s polling
- **Sidebar** (`components/dashboard/sidebar.tsx`): Footer has user info + OpsPulse + docs/signout
- **ProtectionScore** (`components/dashboard/protection-score.tsx`): Gauge with delta tracking, glow classes
- **usePoll** (`hooks/use-poll.ts`): Returns data/loading/error/refresh/isStale/isWarning/lastSuccessAt
- **Dashboard** (`app/(dashboard)/dashboard/page.tsx`): 12-col grid, ProtectionScore+QuickStats → ProtectionZones → EvalHealth → ProtectionPulse → TeamActivity+PendingActions → RecentActivity → UsageBars

### Key Discoveries
- Rate limiter has zero unit tests — only tested indirectly via `webhook.service.test.ts:368-384` (2 cases)
- No health endpoint exists for Redis/rate-limiter status (only `/health` for basic uptime)
- The `system-alert` email template already exists and works for degraded/recovered events
- The `RecipientResolver` already handles `system_alerts` category → owner + admins
- `OpsPulse` component in sidebar already tracks health status (healthy/attention/critical) — extend this rather than creating a duplicate
- `KpiCard` is a local function inside `policy-webhook-activity.tsx` (line 65), NOT a shared component — must extract or redefine
- The `WebhookResponse` interface (`webhook.service.ts:22-25`) only has `{ statusCode, body }` — must add `headers` field
- `PolicyWebhookActivity` uses `REJECT_HELP` (keyed by reject reason) and `EVAL_STATUS_CONFIG` (keyed by eval status), NOT a `receiptHelpMap` keyed by delivery status
- The rules queue is created in `main.ts` and passed via `setQueue()` — there is NO `RULES_QUEUE` DI token
- Existing test mock at `webhook.service.test.ts:31` returns `{ allowed, remaining, retryAfterSeconds }` without `mode` — all existing tests will break when `mode` is added

## What We're NOT Doing

- **Fail-closed approach** — rejected because it would block all webhook delivery from GitHub/Stripe/etc during Redis restarts, causing more damage than approximate rate limiting
- **Shared rate-limiting abstraction** — follow per-service fallback pattern for now; extract utility when 4+ consumers exist
- **Separate SystemHealthPulse component** — extend existing OpsPulse instead; avoids duplicate health indicators in the same sidebar slot
- **RateLimitForecast component** — requires a time-series history API (`GET /api/rules/:id/rate-limit/history`) that doesn't exist; defer to follow-up issue
- **RateLimitTimeline visualization** — same dependency on history API; defer to follow-up issue
- **IP-based rate limiting** — out of scope, tracked separately
- **Token bucket algorithm** — Fixed Window is sufficient and matches the existing Redis Lua implementation
- **Queue-and-replay for rejected webhooks** — nice-to-have but complex; tracked separately
- **Exposing `X-RateLimit-Mode` on public webhook endpoints** — leaks infrastructure state to external senders; only expose on authenticated dashboard APIs

## Implementation Approach

8 phases, ordered by dependency chain. Phases 1-3 are backend core, Phase 4 is the schema migration, Phases 5-7 are frontend, Phase 8 is documentation.

---

## Phase 1: In-Memory Fallback Rate Limiter

### Overview
Replace the fail-open behavior with an in-memory Map-based rate limiter that activates when Redis is unavailable. Follow the established pattern from `auth.controller.ts` and `suppression.service.ts`.

### Implementation

#### 1. Update WebhookResponse interface (MUST be done first)
**File**: `apps/api/src/modules/webhooks/webhook.service.ts`
**Changes**: Add `headers` field to the `WebhookResponse` interface (lines 22-25). All **11** existing return statements in `receiveWebhook()` must be updated to include `headers: {}` (empty object) to satisfy the new interface. The 11 returns are at approximately: line 68 (415), 84 (413), 98 (401 rule not found), 122 (401 secret), 144 (401 missing sig), 169 (401 HMAC), 183 (200 disabled), 201 (429 rate limited), 219 (200 duplicate), 232 (503 queue), 256 (200 success).

```typescript
interface WebhookResponse {
  statusCode: number;
  headers: Record<string, string>;
  body: Record<string, unknown>;
}
```

Every existing `return { statusCode: ..., body: ... }` becomes `return { statusCode: ..., headers: {}, body: ... }`. There are 11 such returns (not 8 — count carefully from the source).

#### 2. Rewrite WebhookRateLimiter
**File**: `apps/api/src/modules/webhooks/webhook-rate-limiter.ts`
**Changes**: Add fallback Map, bounded entries, cleanup interval, throttled logging, per-org degraded event emission, hysteresis, OnModuleDestroy, unlimited plan guard

```typescript
import { Injectable, Inject, OnModuleDestroy, Logger } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import type IORedis from 'ioredis';

const RATE_LIMIT_SCRIPT = `
local current = redis.call('INCR', KEYS[1])
if current == 1 then
  redis.call('PEXPIRE', KEYS[1], ARGV[1])
end
return current
`;

const MAX_FALLBACK_ENTRIES = 1000;
const CLEANUP_INTERVAL_MS = 5 * 60_000;
const HYSTERESIS_MS = 60_000;
const THROTTLE_LOG_MS = 60_000;

export type RateLimitMode = 'redis' | 'memory-fallback';

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
  mode: RateLimitMode;
}

@Injectable()
export class WebhookRateLimiter implements OnModuleDestroy {
  private readonly logger = new Logger(WebhookRateLimiter.name);
  private readonly fallbackCounters = new Map<string, { count: number; resetAt: number }>();
  private readonly degradedOrgs = new Map<string, number>();
  private readonly cleanupInterval: ReturnType<typeof setInterval>;
  private fallbackLoggedAt = 0;
  private usingFallback = false;
  private redisRestoredAt = 0;

  constructor(
    @Inject('REDIS') private readonly redis: IORedis | null,
    private readonly eventEmitter: EventEmitter2,
  ) {
    this.cleanupInterval = setInterval(() => this.evictStale(), CLEANUP_INTERVAL_MS);
  }

  onModuleDestroy(): void {
    clearInterval(this.cleanupInterval);
    this.fallbackCounters.clear();
    this.degradedOrgs.clear();
  }

  async checkLimit(
    ruleId: string,
    maxPerMinute: number = 60,
    orgId?: string,
  ): Promise<RateLimitResult> {
    // -1 means unlimited (business plan) — skip all rate limiting
    if (maxPerMinute === -1) {
      return { allowed: true, remaining: Number.MAX_SAFE_INTEGER, retryAfterSeconds: 0, mode: this.getMode() };
    }

    if (!this.redis) {
      return this.checkFallback(ruleId, maxPerMinute, orgId);
    }

    try {
      const result = await this.checkRedis(ruleId, maxPerMinute);

      if (this.usingFallback) {
        const now = Date.now();
        if (!this.redisRestoredAt) {
          this.redisRestoredAt = now;
        }
        if (now - this.redisRestoredAt >= HYSTERESIS_MS) {
          this.usingFallback = false;
          this.redisRestoredAt = 0;
          this.fallbackCounters.clear();
          if (orgId) {
            this.eventEmitter.emit('system.recovered', {
              orgId,
              type: 'webhook-rate-limiter-recovered',
            });
          }
          this.degradedOrgs.clear();
        }
      }

      return result;
    } catch {
      return this.checkFallback(ruleId, maxPerMinute, orgId);
    }
  }

  getMode(): RateLimitMode {
    return this.usingFallback ? 'memory-fallback' : 'redis';
  }

  private async checkRedis(
    ruleId: string,
    maxPerMinute: number,
  ): Promise<RateLimitResult> {
    const key = `webhook:rate:${ruleId}`;
    const ttlMs = 60_000;

    const current = (await this.redis!.eval(
      RATE_LIMIT_SCRIPT, 1, key, ttlMs.toString(),
    )) as number;

    const allowed = current <= maxPerMinute;
    const remaining = Math.max(0, maxPerMinute - current);

    let retryAfterSeconds = 0;
    if (!allowed) {
      const ttl = await this.redis!.pttl(key);
      retryAfterSeconds = Math.ceil(Math.max(0, ttl) / 1000);
    }

    return { allowed, remaining, retryAfterSeconds, mode: 'redis' };
  }

  private checkFallback(
    ruleId: string,
    maxPerMinute: number,
    orgId?: string,
  ): RateLimitResult {
    if (!this.usingFallback) {
      this.usingFallback = true;
      this.redisRestoredAt = 0;
    }

    this.logFallbackOnce('Webhook rate limiter using in-memory fallback — Redis unavailable');
    if (orgId) {
      this.emitDegradedForOrg(orgId);
    }

    this.evictIfFull();
    const now = Date.now();
    const entry = this.fallbackCounters.get(ruleId);

    if (!entry || now >= entry.resetAt) {
      this.fallbackCounters.set(ruleId, { count: 1, resetAt: now + 60_000 });
      return { allowed: true, remaining: maxPerMinute - 1, retryAfterSeconds: 0, mode: 'memory-fallback' };
    }

    entry.count++;
    const allowed = entry.count <= maxPerMinute;
    const remaining = Math.max(0, maxPerMinute - entry.count);
    const retryAfterSeconds = allowed ? 0 : Math.ceil((entry.resetAt - now) / 1000);

    return { allowed, remaining, retryAfterSeconds, mode: 'memory-fallback' };
  }

  private evictStale(): void {
    const now = Date.now();
    for (const [key, val] of this.fallbackCounters) {
      if (now >= val.resetAt) this.fallbackCounters.delete(key);
    }
  }

  private evictIfFull(): void {
    if (this.fallbackCounters.size >= MAX_FALLBACK_ENTRIES) {
      const oldest = this.fallbackCounters.keys().next().value;
      if (oldest) this.fallbackCounters.delete(oldest);
    }
  }

  private logFallbackOnce(message: string): void {
    const now = Date.now();
    if (now - this.fallbackLoggedAt > THROTTLE_LOG_MS) {
      this.logger.warn(message);
      this.fallbackLoggedAt = now;
    }
  }

  // Per-org throttling: each org gets notified independently, throttled to once per 60s per org
  // Bounded to MAX_FALLBACK_ENTRIES to prevent unbounded growth
  private emitDegradedForOrg(orgId: string): void {
    const now = Date.now();
    const lastEmitted = this.degradedOrgs.get(orgId) ?? 0;
    if (now - lastEmitted <= THROTTLE_LOG_MS) return;

    if (this.degradedOrgs.size >= MAX_FALLBACK_ENTRIES) {
      const oldest = this.degradedOrgs.keys().next().value;
      if (oldest) this.degradedOrgs.delete(oldest);
    }

    this.degradedOrgs.set(orgId, now);
    this.eventEmitter.emit('system.degraded', {
      orgId,
      type: 'webhook-rate-limiter-degraded',
      message: 'Webhook rate limiting is using a backup method. Your webhooks continue processing normally. This resolves automatically.',
    });
  }
}
```

**Key changes from v1**:
- **Per-org notification throttle**: Uses `Map<orgId, timestamp>` instead of a single global `degradedEmittedAt`. Bounded to 1000 entries with FIFO eviction. Fixes: if Org A triggers first, Org B still gets notified.
- **Unlimited plan guard**: `if (maxPerMinute === -1) return allowed: true` — prevents `-1` from breaking `entry.count <= -1` (always false, would block ALL requests on business plan).
- **Recovery event includes `type`**: `system.recovered` payload now has `type: 'webhook-rate-limiter-recovered'` so the email says "Webhook rate limiting restored" rather than generic "System monitoring restored."
- **Consumer-friendly event message**: No jargon — "using a backup method" not "operating with reduced accuracy."

#### 3. Update WebhookService to pass orgId and use new return type
**File**: `apps/api/src/modules/webhooks/webhook.service.ts`
**Changes**: Pass `orgId` to `checkLimit()`, use `mode` from result, store mode in delivery record, add rate limit headers to response. **Note**: In Phase 1, use the hardcoded default `60` — do NOT reference `rule.webhookRateLimit` (that field doesn't exist until Phase 4).

At line 193, update the rate limit check:
```typescript
const rateCheck = await this.rateLimiter.checkLimit(ruleId, 60, rule.orgId);
if (!rateCheck.allowed) {
  const status = rateCheck.mode === 'memory-fallback' ? 'throttled_degraded' : 'rate_limited';
  await this.deliveriesService.create({
    ...baseDelivery,
    status,
    statusCode: 429,
    rejectReason: rateCheck.mode === 'memory-fallback'
      ? 'Rate limit enforced via fallback (Redis unavailable)'
      : `Rate limit exceeded (${rateCheck.remaining} remaining)`,
  });
  return {
    statusCode: 429,
    headers: {
      'Retry-After': String(rateCheck.retryAfterSeconds),
      'X-RateLimit-Limit': '60',
      'X-RateLimit-Remaining': '0',
      'X-RateLimit-Reset': String(Math.ceil(Date.now() / 1000) + rateCheck.retryAfterSeconds),
    },
    body: {
      error: rateCheck.mode === 'memory-fallback'
        ? 'Rate limit temporarily enforced with reduced precision. Your request is safe to retry.'
        : 'Rate limit exceeded',
      retryAfter: rateCheck.retryAfterSeconds,
      degraded: rateCheck.mode === 'memory-fallback',
    },
  };
}
```

**Note**: `X-RateLimit-Mode` is NOT included on public webhook responses (security: leaks infrastructure state). It is only exposed via the authenticated `/api/system/health` endpoint (Phase 3).

For successful (allowed) responses, include standard rate limit headers:
```typescript
headers: {
  'X-RateLimit-Limit': '60',
  'X-RateLimit-Remaining': String(rateCheck.remaining),
  'X-RateLimit-Reset': String(Math.ceil(Date.now() / 1000) + 60),
},
```

#### 4. Update WebhookController to set response headers
**File**: `apps/api/src/modules/webhooks/webhook.controller.ts`
**Changes**: Read `result.headers` and set them on the Express response

```typescript
const result = await this.webhookService.receiveWebhook({ ... });

for (const [key, value] of Object.entries(result.headers)) {
  res.setHeader(key, value);
}

return res.status(result.statusCode).json(result.body);
```

#### 5. Update WebhookModule
**File**: `apps/api/src/modules/webhooks/webhook.module.ts`
**Changes**:
- `EventEmitter2` is globally available via `EventEmitterModule.forRoot()` — no import needed for the new constructor parameter.
- **Add `WebhookRateLimiter` to the module's `exports` array** (currently only exports `WebhookService` and `WebhookDeliveriesService` at line 13). This is required for Phase 3's `SystemModule` and `RulesController` to inject `WebhookRateLimiter`:

```typescript
exports: [WebhookService, WebhookDeliveriesService, WebhookRateLimiter],
```

#### 6. Update existing test mocks
**File**: `apps/api/src/modules/webhooks/webhook.service.test.ts`
**Changes**: All existing `rateLimiter.checkLimit` mock return values must include the new `mode` field. Update the mock at line 31 and all `mockResolvedValue` calls:

```typescript
// Before:
rateLimiter.checkLimit.mockResolvedValue({ allowed: true, remaining: 119, retryAfterSeconds: 0 });
// After:
rateLimiter.checkLimit.mockResolvedValue({ allowed: true, remaining: 119, retryAfterSeconds: 0, mode: 'redis' });
```

Also update all return assertions to expect the new `headers` field in `WebhookResponse`. Update the `validRule()` helper if needed to include `orgId`.

### Tests (write alongside implementation — TDD)

> Use the `manage-tests` skill (planning mode) to generate detailed specs for this phase.

#### Unit Tests
**File**: `apps/api/src/modules/webhooks/webhook-rate-limiter.test.ts` (new)

- **Fallback activates when Redis is null**: Construct with `redis: null`, verify `checkLimit` returns `mode: 'memory-fallback'` and still rate-limits
- **Fallback activates on Redis error**: Construct with Redis mock that throws, verify fallback activates
- **Unlimited plan bypass**: `maxPerMinute: -1` → always returns `allowed: true` without touching fallback map
- **Bounded map eviction**: Fill 1001 entries, verify map size stays at 1000
- **Stale entry cleanup**: Create entries with past resetAt, call evictStale, verify they're removed
- **Per-rule counting**: Two different ruleIds each get independent counters
- **Limit enforcement**: Same ruleId called 61 times → 60 allowed, 1 rejected
- **Window reset**: Entry expires after 60s, new requests allowed
- **Hysteresis**: After Redis error then Redis success, verify stays in fallback for 60s before switching back
- **system.degraded event emitted**: Verify eventEmitter.emit called with correct type on first fallback
- **Per-org throttled event emission**: Org A and Org B both get notified within 60s; same org only once per 60s
- **system.recovered event emitted**: After hysteresis period, verify recovered event emitted with `type: 'webhook-rate-limiter-recovered'`
- **OnModuleDestroy cleanup**: Verify interval cleared and all maps emptied
- **getMode() returns correct state**: Before/after fallback activation

#### Integration Tests (webhook.service.test.ts updates)
- **All existing tests pass**: Verify updating mock return values doesn't break existing assertions
- **429 response includes rate limit headers**: Verify Retry-After, X-RateLimit-Limit, Remaining, Reset headers present
- **Degraded rate limit returns `throttled_degraded` status**: Verify delivery record has correct status
- **200 response includes rate limit headers**: Verify headers on allowed requests
- **`degraded: true` in 429 body during fallback**: Verify body shape
- **Degraded 429 body uses consumer-friendly error message**: Verify "safe to retry" message, not generic "Rate limit exceeded"
- **X-RateLimit-Mode NOT present on public responses**: Verify header is absent

### Success Criteria

#### Automated Verification
- [ ] `pnpm --filter @tinyops/api test` passes with all new unit tests AND all existing tests
- [ ] `pnpm --filter @tinyops/api typecheck` passes
- [ ] `pnpm --filter @tinyops/api lint` passes
- [ ] New test file `webhook-rate-limiter.test.ts` exists with 14+ test cases

#### Manual Verification
- [ ] With Redis stopped: webhook requests are rate-limited (not allowed through)
- [ ] With Redis stopped then started: system transitions back to Redis mode after 60s
- [ ] Rate limit headers appear on both 200 and 429 responses
- [ ] `X-RateLimit-Mode` does NOT appear on webhook responses

---

## Phase 2: Distinct Delivery Status, Alert Listener & Notification Resilience

### Overview
Add `throttled_degraded` as a new delivery status, update the SystemAlertListener for webhook-specific events, and add a direct email fallback for when BullMQ (Redis) is unavailable.

### Implementation

#### 1. Update WebhookDeliveryStatus type
**File**: `packages/shared/src/types/webhook-delivery.ts`
**Changes**: Add `throttled_degraded` to the union type

```typescript
export type WebhookDeliveryStatus =
  | 'accepted'
  | 'rejected'
  | 'rate_limited'
  | 'throttled_degraded'
  | 'disabled'
  | 'duplicate';
```

#### 2. Update SystemAlertListener title mapping & recovery handler
**File**: `apps/api/src/modules/notifications/system-alert.listener.ts`
**Changes**: Add `webhook-rate-limiter-degraded` to title map, update severity mapping, add `type` support to recovery handler, and add direct email fallback when BullMQ queue is unavailable.

```typescript
const titleMap: Record<string, string> = {
  'pr-health-rollback-failed': 'PR Health monitoring broken',
  'pr-health-recovery-exhausted': 'PR Health auto-recovery failed — manual action required',
  'webhook-rate-limiter-degraded': 'Webhook rate limiting using backup method',
  'notification-suppression': 'Notification delivery degraded',
};

const recoveryTitleMap: Record<string, string> = {
  'webhook-rate-limiter-recovered': 'Webhook rate limiting fully restored',
};

// Severity mapping (unchanged logic, new type covered):
const severity = ['pr-health-rollback-failed', 'pr-health-recovery-exhausted'].includes(payload.type)
  ? 'danger'
  : 'warning';
```

**Update `handleRecovered` payload type**: The existing handler at `system-alert.listener.ts:45` types its payload as `{ orgId: string }`. Phase 1 now emits `{ orgId, type: 'webhook-rate-limiter-recovered' }`. Update the handler signature to accept the optional `type` field:

```typescript
@OnEvent('system.recovered')
async handleRecovered(payload: { orgId: string; type?: string }): Promise<void> {
  const title = (payload.type && recoveryTitleMap[payload.type])
    ?? 'System monitoring restored';
  // ... rest of handler uses title instead of hardcoded string
}
```

This is backward-compatible — existing callers that emit `{ orgId }` without `type` still work (the field is optional).

**Consumer-friendly email content for degraded events:**
- Title: "Webhook rate limiting using backup method"
- Body: "Your webhooks continue processing normally. Rate limit enforcement is temporarily using a backup method that will resolve automatically. No action is needed on your part. You'll be notified when full operation resumes."
- Body must NOT contain: "Redis", "in-memory", "fallback", "per-instance"

**Consumer-friendly email content for recovery events:**
- Title: "Webhook rate limiting fully restored"
- Body: "Rate limiting is back to full operation. All your webhook integrations are processing normally."

#### 3. Add direct email fallback to SystemAlertListener
**File**: `apps/api/src/modules/notifications/system-alert.listener.ts`
**Changes**: Wrap `this.triggerQueue.add()` in try/catch. If the BullMQ queue add fails (Redis is down = the exact scenario we're alerting about), fall back to direct email send via Resend API.

```typescript
@OnEvent('system.degraded')
async handleDegraded(payload: { orgId: string; type: string; message: string }): Promise<void> {
  const title = titleMap[payload.type] ?? 'System operating in degraded mode';
  const severity = /* ... */;

  try {
    await this.triggerQueue.add('system-alert', { ... }, { attempts: 1, ... });
  } catch (err) {
    // BullMQ queue unavailable (Redis down) — send email directly
    this.logger.warn('BullMQ unavailable for system alert, sending email directly');
    await this.sendDirectEmail(payload.orgId, title, payload.message, severity);
  }
}

private async sendDirectEmail(orgId: string, title: string, message: string, severity: string): Promise<void> {
  // 1. Resolve recipients using injected RecipientResolver (already a provider in NotificationsModule)
  const recipients = await this.recipientResolver.resolveForCategory(orgId, 'security');

  // 2. Send via Resend API using dynamic import (matches EmailProcessor pattern at email.processor.ts:57-58)
  const { sendTemplateEmail } = await import('@tinyops/email');
  for (const recipient of recipients) {
    await sendTemplateEmail('system-alert', {
      to: recipient.email,
      subject: title,
      props: { title, body: message, appUrl: process.env.APP_URL ?? '' },
    });
  }
  // This bypasses suppression and preferences — acceptable for system alerts
}
```

**Constructor change**: Inject `RecipientResolver` as a second dependency (already available in the same module at `notifications.module.ts:33`):
```typescript
constructor(
  @InjectQueue('notification-triggers') private readonly triggerQueue: Queue,
  private readonly recipientResolver: RecipientResolver,
) {}
```

### Tests (write alongside implementation — TDD)

#### Unit Tests
- **Type compilation**: Verify `throttled_degraded` is assignable to `WebhookDeliveryStatus`
- **SystemAlertListener degraded**: Test that `webhook-rate-limiter-degraded` event produces correct title and `warning` severity
- **SystemAlertListener recovered**: Test that `webhook-rate-limiter-recovered` event produces "fully restored" title
- **Direct email fallback**: Mock triggerQueue.add to throw, verify sendDirectEmail is called
- **Consumer-friendly messages**: Verify email title/body contain no technical jargon (no "Redis", "fallback", "in-memory")

### Success Criteria

#### Automated Verification
- [ ] `pnpm typecheck` passes across all packages (shared type change propagates)
- [ ] SystemAlertListener tests cover new event type and direct email fallback
- [ ] `pnpm --filter @tinyops/api test` passes

#### Manual Verification
- [ ] Delivery record with `throttled_degraded` status persists to database without error
- [ ] With Redis stopped: degraded email is sent directly via Resend API (bypassing BullMQ)

---

## Phase 3: System Health API Endpoint

### Overview
Add a `GET /api/system/health` endpoint that returns Redis connectivity, rate limiter mode, and queue health. Add a `GET /api/rules/:id/rate-limit/status` endpoint for per-rule rate limit state.

### Implementation

#### 1. Create SystemHealthController
**File**: `apps/api/src/modules/system/system-health.controller.ts` (new)
**Changes**: New controller with health endpoint. **Note**: There is NO `RULES_QUEUE` DI token — the rules queue is created in `main.ts` and passed via `setQueue()`. Instead, check queue health by attempting a Redis ping (queues run on the same Redis instance). If Redis is healthy, queue is healthy.

```typescript
@Controller('api/system')
export class SystemHealthController {
  constructor(
    @Inject('REDIS') private readonly redis: IORedis | null,
    private readonly rateLimiter: WebhookRateLimiter,
  ) {}

  @Get('health')
  @UseGuards(AuthGuard)
  async getHealth(): Promise<SystemHealthResponse> {
    const redisStatus = await this.checkRedis();
    // Queue health is derived from Redis health — they share the same Redis instance
    const queueStatus = redisStatus;

    return {
      redis: redisStatus,
      queue: queueStatus,
      rateLimiter: this.rateLimiter.getMode(),
      timestamp: new Date().toISOString(),
    };
  }

  private async checkRedis(): Promise<'healthy' | 'degraded' | 'unavailable'> {
    if (!this.redis) return 'unavailable';
    try {
      await this.redis.ping();
      return 'healthy';
    } catch {
      return 'degraded';
    }
  }
}
```

#### 2. Add rate limit status to RulesController
**File**: `apps/api/src/modules/rules/rules.controller.ts`
**Changes**: Add `GET /api/rules/:id/rate-limit/status` endpoint. Inject `WebhookRateLimiter` into the controller. **Note**: In Phase 3, use hardcoded default `60` — `rule.webhookRateLimit` field doesn't exist until Phase 4.

```typescript
@Get(':id/rate-limit/status')
@UseGuards(AuthGuard)
async getRateLimitStatus(
  @Param('id', ParseUUIDPipe) id: string,
  @Req() req: AuthRequest,
): Promise<RateLimitStatusResponse> {
  const rule = await this.rulesService.findByIdAndOrg(id, req.org.id);
  if (!rule) throw new NotFoundException();

  return {
    ruleId: id,
    mode: this.rateLimiter.getMode(),
    limit: 60,
    // current/remaining/resetsAt require per-key Redis query; return null in fallback mode
    current: null,
    remaining: null,
    resetsAt: null,
  };
}
```

#### 3. Add shared types
**File**: `packages/shared/src/types/system-health.ts` (new)

```typescript
export type ComponentHealth = 'healthy' | 'degraded' | 'unavailable';
export type RateLimitMode = 'redis' | 'memory-fallback';

export interface SystemHealthResponse {
  redis: ComponentHealth;
  queue: ComponentHealth;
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

#### 4. Create SystemModule and register in AppModule
**File**: `apps/api/src/modules/system/system.module.ts` (new)

```typescript
import { Module } from '@nestjs/common';
import { SystemHealthController } from './system-health.controller';
import { WebhookModule } from '../webhooks/webhook.module';

@Module({
  imports: [WebhookModule],  // provides WebhookRateLimiter (exported in Phase 1 Step 5)
  controllers: [SystemHealthController],
})
export class SystemModule {}
```

**Notes**:
- `REDIS` token is globally available via `RedisModule` (decorated with `@Global()` at `redis.module.ts:4-5`) — no import needed.
- `EventEmitter2` is globally available via `EventEmitterModule.forRoot()` — no import needed.
- `AuthGuard` is used by `SystemHealthController` — verify it is globally registered or import `AuthModule` if needed.

**File**: `apps/api/src/app.module.ts` — add `SystemModule` to the `imports` array.

#### 5. Add API client methods
**File**: `apps/web/src/lib/api-client.ts`
**Changes**: Add `getSystemHealth()` and `getRateLimitStatus(ruleId)` methods

```typescript
async getSystemHealth(): Promise<SystemHealthResponse> {
  const res = await this.fetch('/api/system/health');
  return res.json();
}

async getRateLimitStatus(ruleId: string): Promise<RateLimitStatusResponse> {
  const res = await this.fetch(`/api/rules/${ruleId}/rate-limit/status`);
  return res.json();
}
```

### Tests (write alongside implementation — TDD)

#### Unit Tests
- **Health endpoint**: Mock Redis ping success → returns `healthy`; mock Redis null → returns `unavailable`; mock Redis error → returns `degraded`
- **Queue health derived from Redis**: When Redis is healthy, queue is healthy; when Redis is unavailable, queue is unavailable
- **Rate limit status**: Returns hardcoded limit of 60 and current mode
- **Rate limit status 404**: Non-existent ruleId returns 404
- **Auth required**: Unauthenticated request returns 401

### Success Criteria

#### Automated Verification
- [ ] `pnpm --filter @tinyops/api test` passes
- [ ] `pnpm typecheck` passes
- [ ] New `system.module.ts` and `system-health.controller.ts` exist

#### Manual Verification
- [ ] `curl /api/system/health` (with auth) returns JSON with redis/queue/rateLimiter fields
- [ ] `curl /api/rules/:id/rate-limit/status` (with auth) returns rate limit info

---

## Phase 4: Database Migration — Configurable Rate Limits

### Overview
Add `webhook_rate_limit` column to the rules table and `maxWebhookRatePerMinute` to plan limits, so rate limits are configurable per-rule with plan-based defaults. Then wire the new field into the webhook service and rate limit status endpoint.

### Implementation

#### 1. Update rules schema
**File**: `packages/db/src/schema/rules.ts`
**Changes**: Add `webhookRateLimit` column

```typescript
webhookRateLimit: integer('webhook_rate_limit'), // null = use plan default
```

#### 2. Generate and apply migration
```bash
# Generate SQL:
pnpm --filter @tinyops/db db:generate

# Review the generated SQL file in packages/db/src/migrations/
# Then apply:
DATABASE_URL=<from apps/api/.env.local> pnpm --filter @tinyops/db db:migrate
```

#### 3. Update PLAN_LIMITS
**File**: `packages/shared/src/constants/limits.ts`
**Changes**: Add `maxWebhookRatePerMinute` to each plan tier

```typescript
free:     { ..., maxWebhookRatePerMinute: 30 },
pro:      { ..., maxWebhookRatePerMinute: 120 },
team:     { ..., maxWebhookRatePerMinute: 300 },
business: { ..., maxWebhookRatePerMinute: -1 },  // unlimited — checkLimit handles -1
```

**Important**: The `WebhookRateLimiter.checkLimit()` (Phase 1) already guards against `-1`: it returns `allowed: true` immediately without touching the fallback map. This prevents `-1` from breaking `entry.count <= -1` (which would block ALL requests).

#### 4. Update webhook.service.ts to use rule.webhookRateLimit
**File**: `apps/api/src/modules/webhooks/webhook.service.ts`
**Changes**: Replace the hardcoded `60` from Phase 1 with the rule's configured limit, falling back to plan default. Also update all `X-RateLimit-Limit` header values to use the resolved limit.

```typescript
const planLimits = PLAN_LIMITS[org.plan];
const maxPerMinute = rule.webhookRateLimit ?? planLimits.maxWebhookRatePerMinute ?? 60;
const rateCheck = await this.rateLimiter.checkLimit(ruleId, maxPerMinute, rule.orgId);

// In headers:
'X-RateLimit-Limit': maxPerMinute === -1 ? 'unlimited' : String(maxPerMinute),
```

#### 5. Update rate limit status endpoint
**File**: `apps/api/src/modules/rules/rules.controller.ts`
**Changes**: Replace the hardcoded `60` from Phase 3 with:

```typescript
const planLimits = PLAN_LIMITS[req.org.plan];
const limit = rule.webhookRateLimit ?? planLimits.maxWebhookRatePerMinute ?? 60;
return { ruleId: id, mode: this.rateLimiter.getMode(), limit, current: null, remaining: null, resetsAt: null };
```

#### 6. Update Rule DTOs
**File**: `apps/api/src/modules/rules/` — update create/update DTOs to accept optional `webhookRateLimit` field (validated: integer, min 1, max plan limit, or null to use default)

### Tests (write alongside implementation — TDD)

#### Unit Tests
- **Plan default used when rule has no custom limit**: Mock rule with `webhookRateLimit: null` → uses plan limit
- **Custom rate limit honored**: Mock rule with `webhookRateLimit: 120` → passes 120 to checkLimit
- **Unlimited plan (business)**: `maxWebhookRatePerMinute: -1` → rate limiter returns `allowed: true`
- **X-RateLimit-Limit header says "unlimited"**: For business plan, header value is "unlimited" not "-1"
- **Validation rejects invalid values**: Negative numbers (except -1 via plan), zero, above plan max

### Success Criteria

#### Automated Verification
- [ ] Migration file generated in `packages/db/src/migrations/`
- [ ] `pnpm typecheck` passes
- [ ] `pnpm --filter @tinyops/api test` passes

#### Manual Verification
- [ ] Migration applies cleanly to database
- [ ] Existing rules continue working (null → plan default)
- [ ] Business plan rules bypass rate limiting entirely

---

## Phase 5: Frontend — OpsPulse Extension & DegradedModeBanner

### Overview
Extend the existing OpsPulse component to include infrastructure health (instead of creating a duplicate SystemHealthPulse). Add a persistent degraded mode banner on webhook-related pages with consumer-friendly language.

### Implementation

#### 1. Create SystemHealthProvider context (single polling instance)
**File**: `apps/web/src/contexts/system-health-context.tsx` (new)
**Changes**: Context provider that wraps the dashboard layout, ensuring a single polling instance for system health. Both OpsPulse (sidebar) and DegradedModeBanner (page content) consume the same data — no duplicate polling.

```typescript
const SystemHealthContext = createContext<ReturnType<typeof usePoll<SystemHealthResponse>> | null>(null);

export function SystemHealthProvider({ children }: { children: ReactNode }) {
  const health = usePoll<SystemHealthResponse>(
    () => apiClient.getSystemHealth(),
    30_000,
  );
  return (
    <SystemHealthContext.Provider value={health}>
      {children}
    </SystemHealthContext.Provider>
  );
}

export function useSystemHealth() {
  const ctx = useContext(SystemHealthContext);
  if (!ctx) throw new Error('useSystemHealth must be used within SystemHealthProvider');
  return ctx;
}
```

**File**: `apps/web/src/app/(dashboard)/layout.tsx`
**Changes**: Wrap the dashboard layout with `<SystemHealthProvider>`. This ensures one poll for the entire dashboard session.

Returns: `{ data, loading, error, refresh, setData, isStale, isWarning, lastSuccessAt }`

#### 2. Extend OpsPulse to include infrastructure health
**File**: `apps/web/src/components/dashboard/ops-pulse.tsx`
**Changes**: Add `useSystemHealth()` call. When rate limiter is in fallback mode, change OpsPulse status to `attention` (amber dot) regardless of rule failure count. In the popover, add a new section above the failures list:

```tsx
{health?.rateLimiter === 'memory-fallback' && (
  <div className="rounded-lg bg-warning/5 border border-warning/20 px-3 py-2 mb-3">
    <p className="text-2xs font-medium text-content-primary">
      System using backup method
    </p>
    <p className="text-2xs text-content-secondary mt-0.5">
      Rate limit enforcement is temporarily approximate. Your webhooks continue processing. This resolves automatically.
    </p>
  </div>
)}
```

**Note on color tokens**: Use `bg-warning/5 border border-warning/20` to match the existing OpsPulse "since last visit" section (line 151).

**Health state merge priority**: When modifying the `pulseStatus` derivation (around line 107), ensure the merge logic preserves priority: `critical > attention(system-degraded) > attention(failures) > healthy`. The existing `critical` state (>= 3 failures) must always take precedence over the system-degraded `attention` state. The `--warning` and `--status-warning` CSS variables are aliased in `globals.css:149` (`--warning: var(--status-warning)`), so they resolve to the same color. Using the same token pattern as the existing code ensures visual consistency.

**Accessibility**: The existing OpsPulse expanded variant already has visible text labels — no changes needed there. For the **collapsed variant** (line 117-125), the `<button>` inside the `<Tooltip>` currently has no `aria-label`. Add `aria-label={label}` to the collapsed button element (e.g., `aria-label="System health: attention"`). Do NOT add aria-label to the `StatusPulse` dot itself — it is decorative and the label belongs on the interactive button element.

**No new SystemHealthPulse component** — this avoids cognitive overload from duplicate health indicators in the same sidebar slot.

#### 3. Create DegradedModeBanner component
**File**: `apps/web/src/components/webhooks/degraded-mode-banner.tsx` (new)
**Changes**: Persistent warning banner with consumer-friendly language.

- `role="alert"` and `aria-live="polite"` for accessibility
- Dismiss button with `aria-label="Dismiss system notification"`
- Framer Motion entrance: use `position: sticky` at top to **avoid layout shift** (content does not push down)
- Warning styling: `border border-status-warning/20 bg-status-warning-subtle`
- **Consumer-friendly content** (NO jargon):
  - "System update: Webhook processing continues normally. Rate limit enforcement is temporarily using a backup method. No action needed. [Learn more](/docs/system-health/rate-limiter)"
  - The "Learn more" `href` is `/docs/system-health/rate-limiter` — this page is created in Phase 8 Step 3. Verify the `(docs)` route group exists in the app structure before implementation; if not, use `/help/rate-limiter` under the dashboard layout instead.
  - Do NOT mention: "Redis", "fallback mode", "per-rule limits are approximate", "connection lost at {timestamp}"
- **Dismissal behavior**: Store `lastDismissedAt` in sessionStorage. Only re-show if `lastDegradedAt > lastDismissedAt` (tracks via health API timestamp). This prevents the annoying "dismiss, navigate, see again" loop during prolonged outages. Banner reappears only if system recovers AND degrades again.
- **Recovery transition**: When health poll returns `redis` mode, transition banner to green "All systems operating normally" for 10 seconds, then auto-dismiss.
- **Frontend debounce**: Only show banner if 2+ consecutive poll cycles report degraded mode (prevents flicker during Redis flapping). Only hide if 2+ consecutive cycles report healthy.
- `prefers-reduced-motion`: entrance is instant (no height animation), just opacity change.

```tsx
function DegradedModeBanner() {
  const { data } = useSystemHealth();
  const [consecutiveDegraded, setConsecutiveDegraded] = useState(0);
  const [consecutiveHealthy, setConsecutiveHealthy] = useState(0);
  const [dismissed, setDismissed] = useState(false);
  const [showRecovery, setShowRecovery] = useState(false);

  // Track consecutive states for debounce
  useEffect(() => {
    if (!data) return;
    if (data.rateLimiter === 'memory-fallback') {
      setConsecutiveDegraded(c => c + 1);
      setConsecutiveHealthy(0);
    } else {
      setConsecutiveHealthy(c => c + 1);
      if (consecutiveDegraded >= 2) setShowRecovery(true);
      setConsecutiveDegraded(0);
    }
  }, [data]);

  const showBanner = consecutiveDegraded >= 2 && !dismissed;
  const showRecoveryBanner = showRecovery && consecutiveHealthy >= 2;
  // ... render logic
}
```

#### 4. Add DegradedModeBanner to webhook-related pages
**Files**:
- `apps/web/src/app/(dashboard)/rules/[id]/page.tsx` — rule detail page
- `apps/web/src/components/settings/policy-webhook-activity.tsx` — policy webhook settings

**Changes**: Render `<DegradedModeBanner />` at the top of the page content area. On mobile (where sidebar is hidden), this is the primary notification channel — so it renders at page level, not sidebar-dependent.

#### 5. Handle health endpoint failure (meta-failure)
When the `/api/system/health` endpoint itself fails (API is down), `usePoll` sets `isStale = true` after 3 failures. In OpsPulse, show the dot as gray with tooltip: "Unable to check system health. Your webhooks may still be processing normally."

### Tests (write alongside implementation — TDD)

#### Unit Tests
- **OpsPulse extension**: When health returns `memory-fallback`, status is `attention` (amber dot)
- **OpsPulse extension**: Popover shows infrastructure section when degraded
- **OpsPulse aria-label**: Status dot has correct aria-label for each state
- **DegradedModeBanner**: Renders only after 2+ consecutive degraded polls (debounce)
- **DegradedModeBanner**: Hidden when `redis` mode
- **DegradedModeBanner**: Dismissible, stays dismissed until `lastDegradedAt > lastDismissedAt`
- **DegradedModeBanner**: Shows green recovery message when system recovers
- **DegradedModeBanner**: Recovery message auto-dismisses after 10 seconds
- **DegradedModeBanner**: No jargon in rendered text (no "Redis", "fallback", "in-memory")
- **DegradedModeBanner**: `role="alert"` and `aria-live="polite"` present
- **DegradedModeBanner**: Dismiss button has `aria-label`
- **DegradedModeBanner**: Respects `prefers-reduced-motion` (no height animation)
- **SystemHealthProvider**: Single polling instance shared across consumers
- **useSystemHealth**: Throws when used outside provider
- **useSystemHealth**: Returns correct loading/data/error states
- **Meta-failure**: OpsPulse shows gray dot when health endpoint is unreachable
- **No duplicate polling**: OpsPulse and DegradedModeBanner on same page share one poll instance

### Success Criteria

#### Automated Verification
- [ ] `pnpm --filter @tinyops/web typecheck` passes
- [ ] `pnpm --filter @tinyops/web lint` passes
- [ ] New `degraded-mode-banner.tsx` and `use-system-health.ts` exist
- [ ] No new `system-health-pulse.tsx` file (consolidated into OpsPulse)
- [ ] `system-health-context.tsx` exists with single-instance provider

#### Manual Verification
- [ ] Sidebar OpsPulse dot turns amber when rate limiter degrades
- [ ] OpsPulse popover shows "System using backup method" section
- [ ] Banner appears on rule detail and policy webhook pages after ~60s of degraded mode (2 poll cycles)
- [ ] Banner is dismissible and stays dismissed during same degradation event
- [ ] Banner transitions to green "All systems normal" on recovery
- [ ] On mobile, banner is visible (not sidebar-dependent)
- [ ] Animations respect `prefers-reduced-motion`

---

## Phase 6: Frontend — Enhanced Delivery Log & Rate Limit Gauge

### Overview
Update delivery log components to show contextual help text for `throttled_degraded` status, add a filter option, and add a rate limit usage gauge to the rule detail page with proper null/empty states.

### Implementation

#### 1. Update WebhookDeliveryLog statusConfig
**File**: `apps/web/src/components/rules/webhook-delivery-log.tsx`
**Changes**: Add `throttled_degraded` entry to statusConfig (lines 13-19)

```typescript
throttled_degraded: {
  icon: AlertTriangle,
  badge: 'warning',
  label: 'Throttled (System)',
  helpText: 'This delivery was temporarily slowed due to a brief system update. Your webhook was still received. No action needed — this resolves automatically.',
},
```

**Note**: Help text uses consumer-friendly language. No "Redis", "fallback", "in-memory".

#### 2. Update PolicyWebhookActivity help text and filter
**File**: `apps/web/src/components/settings/policy-webhook-activity.tsx`
**Changes**:

**a)** Add `throttled_degraded` to the `REJECT_HELP` map (keyed by reject reason, NOT a "receiptHelpMap" — that doesn't exist):
```typescript
// In REJECT_HELP (or wherever reject reason help text lives):
'Rate limit enforced via fallback (Redis unavailable)': 'This delivery was temporarily slowed due to a brief system update. No action needed.',
```

**b)** Add `throttled_degraded` to the receipt status filter `<select>` dropdown, under the "Receipt" optgroup:
```html
<option value="throttled_degraded">Throttled (System)</option>
```

#### 3. Create RateLimitGauge component
**File**: `apps/web/src/components/rules/rate-limit-gauge.tsx` (new)
**Changes**: Progress bar showing current rate limit usage for a rule

- Poll `apiClient.getRateLimitStatus(ruleId)` every **30 seconds** (not 5s — a 60s window doesn't need sub-5s resolution; reduces server load)
- Progress bar: width = `(current / limit) * 100%`
- Color thresholds: `bg-accent` (<60%), `bg-status-warning` (60-85%), `bg-status-danger` (>85%)
- **Color-blind accessible**: Include percentage label adjacent to the bar (e.g., "42% used") so thresholds aren't communicated by color alone
- Subtle glow at 100%: `box-shadow: 0 0 8px rgb(var(--status-danger) / 0.3)`
- `role="progressbar"` with `aria-valuenow`, `aria-valuemin=0`, `aria-valuemax={limit}`, `aria-label="Webhook rate limit usage"`
- Countdown: `aria-live="polite"` region for "Resets in Xs" so screen readers announce changes
- `prefers-reduced-motion`: CSS transition is `none` (instant width change); glow animation disabled. Bar still updates, just without easing.

```css
.rate-gauge-fill {
  transition: width 200ms ease-in-out;
}
@media (prefers-reduced-motion: reduce) {
  .rate-gauge-fill {
    transition: none;
  }
}
```

- **Null state (fallback mode)**: When `current` and `remaining` are `null` (API returns null during fallback), do NOT render an empty/broken progress bar. Instead show:
  "Rate limiting active via backup method. Exact usage unavailable. Limit: {limit}/min."
  Use a text-only display in `text-2xs text-content-tertiary` with no progress bar.

- **Empty state (zero traffic)**: When rule has received zero webhooks, show:
  "No webhook traffic yet. Usage will appear here once this rule receives its first delivery."

- **Error state**: When the rate limit status endpoint returns 404 (rule deleted), show nothing (unmount gracefully).

- **Loading state**: Skeleton bar matching the gauge dimensions.

- **Mode indicator**: Below the bar, in `text-2xs text-content-tertiary`: "Mode: backup (approximate)" when degraded, nothing when redis mode (healthy is the default, no need to call it out).

#### 4. Add RateLimitGauge to rule detail page
**File**: `apps/web/src/app/(dashboard)/rules/[id]/page.tsx`
**Changes**: Render `<RateLimitGauge ruleId={id} />` in the webhook section, above the delivery log, only for webhook-type rules

### Tests (write alongside implementation — TDD)

#### Unit Tests
- **WebhookDeliveryLog**: `throttled_degraded` renders AlertTriangle icon and correct help text (no jargon)
- **PolicyWebhookActivity**: `throttled_degraded` appears in filter dropdown
- **RateLimitGauge**: Renders correct color at each threshold (50%, 75%, 95%)
- **RateLimitGauge**: Shows percentage label for color-blind accessibility
- **RateLimitGauge**: Shows "Resets in Xs" countdown with `aria-live="polite"`
- **RateLimitGauge null state**: When `current: null`, shows text-only "backup method" message, no progress bar
- **RateLimitGauge empty state**: When zero traffic, shows "No webhook traffic yet" message
- **RateLimitGauge error state**: 404 response → component unmounts gracefully
- **RateLimitGauge loading state**: Skeleton bar rendered
- **RateLimitGauge reduced motion**: No CSS transition when `prefers-reduced-motion`
- **RateLimitGauge role**: Has `role="progressbar"` with correct aria attributes

### Success Criteria

#### Automated Verification
- [ ] `pnpm --filter @tinyops/web typecheck` passes
- [ ] `pnpm --filter @tinyops/web lint` passes

#### Manual Verification
- [ ] `throttled_degraded` entries show distinct icon and consumer-friendly help text in delivery log
- [ ] `throttled_degraded` appears in PolicyWebhookActivity filter dropdown
- [ ] Rate limit gauge renders on rule detail page for webhook rules
- [ ] Gauge shows text-only state during fallback mode (no broken progress bar)
- [ ] Gauge shows "No webhook traffic yet" for rules with zero deliveries
- [ ] Gauge color transitions smoothly between thresholds
- [ ] Gauge respects reduced-motion preference
- [ ] Percentage label is visible alongside the color bar

---

## Phase 7: Frontend — Dashboard Widget, ProtectionScore & Rate Limit Config

### Overview
Add webhook health widget to the dashboard, integrate rate limiter state into ProtectionScore with clear explanation, and add a rate limit configuration panel with upgrade path. **Deferred to follow-up**: RateLimitForecast and RateLimitTimeline (require a history API that doesn't exist).

### Implementation

#### 7a. Create WebhookHealthWidget
**File**: `apps/web/src/components/dashboard/webhook-health-widget.tsx` (new)
**Changes**: Dashboard widget with 4 KPI cards + rate limiter status

**Note**: `KpiCard` is a local function inside `policy-webhook-activity.tsx` (line 65), NOT a shared component. Either: (a) extract `KpiCard` to a shared `components/ui/kpi-card.tsx` first, or (b) define a local KPI card component in this widget. Option (a) is preferred for consistency.

KPI cards:
- **Received**: Total webhooks received in period, with trend arrow
- **Accepted**: Success rate percentage, with trend
- **Rate Limited**: Count of rate-limited + throttled-degraded deliveries, with trend
- **Avg Intake Latency**: Average time from webhook receipt to response in ms (renamed from "Avg Response" for precision; tooltip: "Average time from webhook receipt to response, excludes downstream action execution")

Bottom row: "Rate Limiter: ● Active" or "Rate Limiter: ● Using backup method" with `role="status"` for screen readers

**Loading state**: 4 skeleton KPI cards matching dimensions (follow existing Skeleton patterns in PolicyWebhookActivity)

**Empty state**: When no webhook rules exist, show: "No webhook rules configured. Create a webhook rule to see delivery statistics here."

**Data source — backend endpoint (implement alongside the widget)**:

**File**: `apps/api/src/modules/webhooks/webhook-deliveries.service.ts`
**Changes**: Add `getHealthStats(orgId, period)` method that aggregates over webhook_deliveries table:

```typescript
async getHealthStats(orgId: string, period: '24h' | '7d' | '30d'): Promise<WebhookHealthStats> {
  const since = new Date(Date.now() - periodToMs(period));
  // Single query: COUNT(*), COUNT(CASE WHEN status='accepted'), COUNT(CASE WHEN status IN ('rate_limited','throttled_degraded')), AVG response time
  // Grouped by rule_id with JOIN on rules WHERE rules.org_id = orgId AND rules.trigger_type = 'webhook'
}
```

**File**: `apps/api/src/modules/webhooks/webhook.controller.ts` (or a new `webhook-stats.controller.ts`)
**Changes**: Add `GET /api/webhooks/health-stats?period=7d` endpoint (requires AuthGuard, scoped to org).

**File**: `packages/shared/src/types/webhook-delivery.ts`
**Changes**: Add `WebhookHealthStats` interface:
```typescript
export interface WebhookHealthStats {
  total: number;
  accepted: number;
  rateLimited: number;
  throttledDegraded: number;
  avgIntakeLatencyMs: number | null;
  period: string;
}
```

**File**: `apps/web/src/lib/api-client.ts`
**Changes**: Add `getWebhookHealthStats(period)` method.

#### 7b. Add WebhookHealthWidget to dashboard
**File**: `apps/web/src/app/(dashboard)/dashboard/page.tsx`
**Changes**: Add `<WebhookHealthWidget />` to the dashboard grid after EvaluationHealthWidget, with `col-span-full`. Conditional rendering: only show if org has at least one webhook-type rule (avoid empty widget on orgs that don't use webhooks).

#### 7c. Integrate rate limiter into ProtectionScore
**File**: `apps/web/src/components/dashboard/protection-score.tsx`
**Also update**: `packages/shared/src/types/analytics.ts`
**Changes**:

**Step 1: Extend `ScoreFactorId` type**
**File**: `packages/shared/src/types/analytics.ts`
The existing type at line 45 is a closed union: `'activeRules' | 'repoCoverage' | 'enforcementStrength' | 'passRate' | 'policyDiversity'`. Add the new value:
```typescript
export type ScoreFactorId = 'activeRules' | 'repoCoverage' | 'enforcementStrength' | 'passRate' | 'policyDiversity' | 'infrastructureHealth';
```

**Step 2: Add CHANGE_EXPLANATIONS entry**
**File**: `apps/web/src/components/dashboard/protection-score.tsx`
Add to the `CHANGE_EXPLANATIONS` record (lines 46-52). The record is typed as `Record<ScoreFactorId, { up: string; down: string }>`, so the entry must match that shape:
```typescript
infrastructureHealth: {
  up: 'Infrastructure health restored — rate limiting back to full operation.',
  down: 'Score decreased because rate limiting is temporarily using a backup method.',
},
```

**Step 3: Add score factor**
Subtract exactly 6 points (not 5) from the raw protection score when in fallback mode. This must be 6 because the existing delta notification threshold at line 118 is `delta > 5` — a 5-point deduction would NOT trigger the explanation. Using 6 ensures the consumer-friendly explanation fires.

```typescript
{ id: 'infrastructureHealth', label: 'Infrastructure Health', earned: mode === 'redis' ? 6 : 0, max: 6 }
```

This ensures users can see WHY their score changed in the existing `ScoreBreakdown` component. The factor explanation: "Your score is temporarily reduced because rate limiting is using a backup method. This will return to normal automatically."

**Step 4: Replace existing glow logic**
The existing code at `protection-score.tsx:203` applies `glow-accent` when `score >= 80`. The `glow-accent` class IS defined in `globals.css:215` (emerald box-shadow). The plan REPLACES this existing conditional with threshold-based logic (do not stack both):

```typescript
// REPLACE line 203's existing: score >= 80 && 'glow-accent'
// WITH:
const glowClass = protectionLevel >= 90
  ? 'glow-accent'
  : protectionLevel >= 70
    ? 'shadow-[0_0_20px_rgb(var(--status-warning)/0.15)]'
    : 'shadow-[0_0_20px_rgb(var(--status-danger)/0.18)]';
```

This uses the existing `glow-accent` class for healthy state (green, already defined) and inline shadow utilities for warning/danger states (since `glow-warning` doesn't exist in the codebase). The replacement prevents double-shadow stacking.

**Important**: `protectionLevel` is a NEW derived variable — compute it before the className expression: `const protectionLevel = score - (mode === 'memory-fallback' ? 6 : 0)`. Do NOT use the raw `score` prop for the glow conditional — use the adjusted `protectionLevel`. The existing `bg-danger/[0.02]` at line 204 can remain keyed on `score` (it uses `cn()` / `twMerge` which handles background-color and box-shadow independently).

**Step 5: Consumer note in delta notification**
When score drops due to infrastructure, the delta notification (existing pattern: explanation text auto-dismisses after 8s, numeric delta badge after 5s) should say: "Your protection score decreased because rate limiting is temporarily using a backup method. Your configuration is unchanged — this resolves automatically." This prevents users from thinking their own config regressed.

#### 7d. Create RateLimitConfig panel
**File**: `apps/web/src/components/rules/rate-limit-config.tsx` (new)
**Changes**: Settings panel on rule edit page for configuring rate limits

- Requests per minute input (number type, `min=1`, `max={planMax}`)
- Plan default indicator: "Your plan allows up to {planMax}/min"
- Helper text: "Tip: GitHub can send 5-10 webhooks per push event. Setting this too low may cause legitimate deliveries to be rate-limited."
- "Reset to plan default" button with inline confirmation: click once → "Are you sure? Default is {planDefault}/min" → click again to confirm (matches existing pattern)
- Save via existing rule update API with optimistic UI
- **Save confirmation**: sonner toast "Rate limit updated" on success
- **Upgrade path**: When user enters a value above their plan max:
  "Your plan allows up to {planMax}/min. [Upgrade to {nextPlan} for {nextPlanMax}/min →]"
  Use `text-status-warning` for the limit message, `text-accent` for the upgrade link.
- Accessible: keyboard-navigable, `<label>` with `htmlFor`, proper `aria-describedby` for helper text, 44x44pt touch targets on buttons

#### 7e. Add RateLimitConfig to rule edit flow
**File**: Rule edit page or modal (wherever rule editing happens)
**Changes**: Insert `<RateLimitConfig ruleId={id} currentLimit={rule.webhookRateLimit} planDefault={planLimit} planMax={planMax} />` in the webhook configuration section, below the webhook secret and above the delivery log

### Tests (write alongside implementation — TDD)

#### Unit Tests
- **WebhookHealthWidget**: Renders 4 KPI cards with correct values and trends
- **WebhookHealthWidget**: Shows correct rate limiter status badge with `role="status"`
- **WebhookHealthWidget loading**: Renders 4 skeleton cards
- **WebhookHealthWidget empty**: Shows "No webhook rules" message when no webhook rules exist
- **KpiCard extraction**: If extracted, shared component renders correctly
- **ProtectionScore degraded**: Score decreases by 6 when rate limiter is in fallback mode (triggers delta > 5 threshold)
- **ProtectionScore factor**: `infrastructureHealth` factor appears in score breakdown with `max: 6`
- **ProtectionScore delta**: Delta notification explains backup method when score drops for infrastructure reason
- **ProtectionScore glow**: Uses `glow-accent` when healthy (>= 90), warning shadow when 70-89, danger shadow when < 70
- **ProtectionScore glow no stacking**: Existing `glow-accent` at line 203 is replaced, not stacked
- **ScoreFactorId type**: `'infrastructureHealth'` is accepted by TypeScript (shared type updated)
- **CHANGE_EXPLANATIONS**: `infrastructureHealth` key exists in explanations record
- **RateLimitConfig**: Validates input against plan max
- **RateLimitConfig**: Shows upgrade CTA when value exceeds plan max
- **RateLimitConfig**: Save updates rule via API and shows toast
- **RateLimitConfig**: Reset button has inline confirmation
- **RateLimitConfig**: Helper text visible and linked via aria-describedby
- **RateLimitConfig**: Keyboard-navigable (tab through input, buttons)

### Success Criteria

#### Automated Verification
- [ ] `pnpm --filter @tinyops/web typecheck` passes
- [ ] `pnpm --filter @tinyops/web lint` passes
- [ ] All new component files exist
- [ ] No `rate-limit-forecast.tsx` or `rate-limit-timeline.tsx` files (deferred)

#### Manual Verification
- [ ] Webhook health widget appears on dashboard with correct stats (not visible when no webhook rules)
- [ ] "Avg Intake Latency" label with tooltip explanation
- [ ] ProtectionScore shows `-6` infrastructure factor when degraded, with explanation
- [ ] `ScoreFactorId` in `packages/shared/src/types/analytics.ts` includes `'infrastructureHealth'`
- [ ] `CHANGE_EXPLANATIONS` in `protection-score.tsx` has `infrastructureHealth` entry
- [ ] ProtectionScore glow shifts from green to amber when degraded
- [ ] Rate limit config panel saves and shows toast confirmation
- [ ] Rate limit config shows upgrade CTA when exceeding plan
- [ ] Reset button requires double-click confirmation

---

## Phase 8: Documentation & Notification Templates

### Overview
Update webhook documentation for consumers, add error handling guidance, ensure email notifications work for the new event type, and add the "Learn more" docs page that the DegradedModeBanner links to.

### Implementation

#### 1. Verify and update system-alert email template
**File**: `packages/email/src/templates/system-alert.tsx`
**Changes**: Verify the template renders correctly for `webhook-rate-limiter-degraded` type. The template is generic (takes title + body), so it should work — but verify the CTA link points to the correct page (webhooks section, not PR Health).

If the template hardcodes a link to PR Health dashboard, add conditional logic:
```typescript
const ctaUrl = type?.includes('webhook') ? `${appUrl}/settings#webhooks` : `${appUrl}/dashboard`;
```

**Email copy for degraded event** (consumer-friendly, no jargon):
- Subject: "Webhook rate limiting using backup method"
- Body: "Your webhooks continue processing normally. Rate limit enforcement is temporarily using a backup method that will resolve automatically. No action is needed. This typically resolves within a few minutes. You'll receive another email when full operation resumes."
- Do NOT include: "Redis", "in-memory", "fallback", "per-instance", "approximate"

**Email copy for recovery event**:
- Subject: "Webhook rate limiting fully restored"
- Body: "Rate limiting is back to full operation. All your webhook integrations are processing normally."

#### 2. Add Retry-After to all 503 responses
**File**: `apps/api/src/modules/webhooks/webhook.service.ts`
**Changes**: Review all `statusCode: 503` paths (queue unavailable, line 225) and ensure they include `Retry-After` header using the `headers` field added in Phase 1

```typescript
// At line 225 (queue unavailable):
return {
  statusCode: 503,
  headers: {
    'Retry-After': '30',
  },
  body: { error: 'Service temporarily unavailable', retryAfter: 30 },
};
```

#### 3. Create "Learn more" docs page for degraded mode
**File**: `apps/web/src/app/(docs)/system-health/rate-limiter/page.tsx` (new, or wherever docs are structured)
**Changes**: The DegradedModeBanner's "Learn more" link points here. Content:

- "What does 'backup method' mean?": When our caching service has a brief interruption, rate limits continue to be enforced using a local backup method. Your webhooks keep processing normally.
- "Do I need to do anything?": No. This resolves automatically, typically within a few minutes.
- "Will I lose any webhooks?": No. All webhooks continue to be received and processed. Rate limits may be slightly more lenient during this period because each server tracks limits independently.
- "How will I know when it's resolved?": You'll see a green "All systems normal" confirmation, and you'll receive an email notification.
- "What does 'Throttled (System)' mean in my delivery log?": During a brief system update, some deliveries may be temporarily slowed. These are marked as 'Throttled (System)' rather than 'Rate Limited' to distinguish from normal rate limiting.

#### 4. Update API rate limit documentation
**File**: `apps/web/src/app/(docs)/` or wherever docs live
**Changes**: Add/update documentation sections:

**"Rate Limits" section updates:**
- Document per-plan rate limits (Free: 30/min, Pro: 120/min, Team: 300/min, Business: unlimited)
- Explain that custom per-rule limits can be configured via rule settings
- Mention that during rare system updates, rate limits may be temporarily more lenient (not more conservative — this is the consumer-accurate description)

**"Handling Transient Errors" new section:**
- Explain 429 (rate limited) vs 503 (service unavailable)
- Document `Retry-After` header (always present on 429 and 503)
- Document `X-RateLimit-Limit`, `X-RateLimit-Remaining`, `X-RateLimit-Reset` headers
- Document `degraded: true` field in 429 response body: "When `degraded` is true, the system is operating with a backup rate limiting method. Your request was rate-limited but is safe to retry normally after the Retry-After period."
- Note: `X-RateLimit-Mode` is NOT exposed on public endpoints
- Provide code examples for exponential backoff:

```typescript
// Node.js example
async function sendWebhook(url, payload, maxRetries = 5) {
  for (let attempt = 0; attempt < maxRetries; attempt++) {
    const res = await fetch(url, {
      method: 'POST',
      body: JSON.stringify(payload),
      headers: { 'Content-Type': 'application/json' },
    });
    if (res.ok) return res;
    const retryAfter = parseInt(res.headers.get('Retry-After') ?? '0', 10);
    const delay = retryAfter > 0
      ? retryAfter * 1000
      : Math.min(1000 * 2 ** attempt, 30000);
    await new Promise(r => setTimeout(r, delay));
  }
  throw new Error('Max retries exceeded');
}
```

### Tests (write alongside implementation — TDD)

#### Unit Tests
- **503 response includes Retry-After**: Verify header present on queue-unavailable response
- **Email template rendering**: Verify system-alert template renders with webhook-rate-limiter-degraded type
- **Email copy verification**: Verify rendered email contains no jargon ("Redis", "fallback", "in-memory")
- **CTA link routing**: Verify webhook-type events link to `/settings#webhooks`, not `/dashboard`

### Success Criteria

#### Automated Verification
- [ ] `pnpm typecheck` passes
- [ ] `pnpm --filter @tinyops/api test` passes
- [ ] All 503 paths include Retry-After header
- [ ] Docs page file exists at correct path

#### Manual Verification
- [ ] system-alert email renders correctly for webhook degradation with consumer-friendly copy
- [ ] Recovery email renders correctly
- [ ] "Learn more" page renders and answers user questions in plain language
- [ ] Rate limits documentation shows correct per-plan limits
- [ ] "Handling Transient Errors" section has working code examples

---

## Testing Strategy

Tests are integrated into each phase above (TDD approach). Summary:

| Phase | Test Type | Location | Key Coverage |
|-------|-----------|----------|--------------|
| 1 | Unit + Integration | `webhook-rate-limiter.test.ts` (new), `webhook.service.test.ts` (update) | 14+ unit tests for fallback, eviction, hysteresis, per-org events, unlimited guard. 7 integration tests for headers, status, consumer-friendly messages. Existing test mock updates for `mode` field. |
| 2 | Unit | Type compilation check, system-alert.listener test | New delivery status type, alert title mapping, direct email fallback, no-jargon email copy |
| 3 | Unit | `system-health.controller.test.ts` (new) | Health endpoint, Redis ping, derived queue health, auth guard, 404 handling |
| 4 | Unit | `webhook.service.test.ts` (update) | Plan default fallback, custom rate limit, unlimited plan bypass, X-RateLimit-Limit header value |
| 5 | Unit | Component tests | OpsPulse extension, banner debounce, banner dismissal, recovery transition, meta-failure, accessibility |
| 6 | Unit | Component tests | Delivery log status config, gauge thresholds, null/empty/error/loading states, accessibility |
| 7 | Unit | Component tests | KPI cards, protection score factor integration, config validation, upgrade CTA, toast confirmation |
| 8 | Unit | `webhook.service.test.ts` (update), email template test | 503 Retry-After header, email template rendering, CTA link routing |

## Performance Considerations

- **In-memory fallback map**: Bounded at 1000 entries, FIFO eviction. Worst case: ~1000 * (UUID + 2 numbers) ≈ 80KB — negligible.
- **Per-org degraded tracking map**: Also bounded at 1000 entries with FIFO eviction. ~1000 * (UUID + timestamp) ≈ 48KB.
- **Cleanup interval**: Runs every 5 minutes, iterates map — O(n) with n ≤ 1000, sub-millisecond.
- **Hysteresis**: 60s delay before switching back to Redis prevents flapping during unstable Redis connections.
- **Per-instance rate limits during fallback**: Each API instance tracks independently. Effective rate = `maxPerMinute * instances`. Accepted tradeoff — documented in "Learn more" page and the DegradedModeBanner tooltip ("rate limits may be slightly more lenient during this period").
- **usePoll intervals**: System health at 30s, rate limit gauge at 30s (only when on rule detail page). Minimal server load.
- **Dashboard widget**: Uses a dedicated `getWebhookHealthStats()` endpoint backed by DB aggregation over webhook_deliveries.
- **Direct email fallback**: Only triggered when BullMQ queue is unavailable. Uses a direct DB query for org owner email + direct Resend API call. Bypasses suppression — acceptable for system alerts.

## Migration Notes

- **Schema migration**: New `webhook_rate_limit` column is nullable integer with no default — all existing rules continue using plan defaults. Zero-downtime migration.
- **Delivery status**: New `throttled_degraded` value (18 chars) for `status` varchar(20) — fits within existing column with 2 chars headroom. No migration needed for the deliveries table.
- **WebhookResponse interface**: Adding `headers: Record<string, string>` requires updating all 8 existing return statements in `receiveWebhook()` to include `headers: {}`. Done in Phase 1 Step 1.
- **Existing test updates**: All `rateLimiter.checkLimit` mock return values must include the new `mode` field. Done in Phase 1 Step 6.
- **Backward compatibility**: The `checkLimit()` method signature adds optional `orgId` parameter — existing callers continue working.
- **Phase ordering**: Phase 1 uses hardcoded `60` default. Phase 4 introduces `rule.webhookRateLimit` field and updates to use it. This prevents TypeScript errors from referencing a field that doesn't exist yet.
- **No rollback risk**: The migration only adds a nullable column. Rollback = drop column (no data loss). The fallback rate limiter gracefully handles missing column (null → default).

## Deferred to Follow-Up Issues

| Item | Reason | Prerequisite |
|------|--------|--------------|
| RateLimitForecast component | Requires time-series history API (`GET /api/rules/:id/rate-limit/history`) that doesn't exist | History API + storage mechanism |
| RateLimitTimeline visualization | Same dependency on history API | History API + storage mechanism |
| Degradation event history log | Users cannot see past degradation events | New system_events table or logs endpoint |
| Multi-instance rate limit correction | During fallback, could divide maxPerMinute by estimated instance count | Instance count discovery mechanism |
| Webhook replay for rejected deliveries | Queue rejected webhooks during degraded mode and auto-replay on recovery | New replay queue + storage |

## References

- Original issue: GitHub #259
- Reviews: `.context/issue-259-reviews.md`
- Existing fallback pattern: `apps/api/src/modules/auth/auth.controller.ts:17-27, 121-152`
- Existing fallback pattern: `apps/api/src/modules/notifications/suppression.service.ts:8-91`
- Existing fallback pattern: `apps/api/src/common/redis-state-store.ts:19-103`
- Event system: `apps/api/src/modules/notifications/system-alert.listener.ts`
- Rate limiter (current): `apps/api/src/modules/webhooks/webhook-rate-limiter.ts`
- Webhook service: `apps/api/src/modules/webhooks/webhook.service.ts:193-208`
- Webhook response interface: `apps/api/src/modules/webhooks/webhook.service.ts:22-25`
- Delivery types: `packages/shared/src/types/webhook-delivery.ts`
- Rules schema: `packages/db/src/schema/rules.ts`
- Plan limits: `packages/shared/src/constants/limits.ts`
- Dashboard layout: `apps/web/src/app/(dashboard)/dashboard/page.tsx`
- OpsPulse: `apps/web/src/components/dashboard/ops-pulse.tsx`
- ProtectionScore: `apps/web/src/components/dashboard/protection-score.tsx`
- KpiCard (local): `apps/web/src/components/settings/policy-webhook-activity.tsx:65`
- REJECT_HELP: `apps/web/src/components/settings/policy-webhook-activity.tsx` (keyed by reject reason string)
- Queue creation: `apps/api/src/main.ts` (rules queue created imperatively, no DI token)
