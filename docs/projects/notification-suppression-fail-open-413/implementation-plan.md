## AI Context Summary

- **Purpose**: Fix notification suppression cache to fail-open when full, replace raw Map with BoundedMap, add duplicate rate cap, and surface notification health to users
- **Use When**: Implementing issue #413 — notification suppression inversion bug
- **Key Components**: SuppressionService, BoundedMap, SystemHealthService, SystemAlertListener, health page, system-event-toasts
- **Critical Dependencies**: BoundedMap (already exists), EventEmitter2, CacheRegistry, ProcessorHeartbeatService, sonner toasts
- **Common Patterns**: BoundedMap eviction, system.degraded/system.recovered event emission, health page card rendering, useSystemEventToasts hook
- **Related Files**: `apps/api/src/modules/notifications/suppression.service.ts`, `apps/api/src/common/bounded-map.ts`, `apps/api/src/modules/system/system-health.service.ts`, `apps/web/src/hooks/use-system-event-toasts.ts`, `apps/web/src/app/(dashboard)/health/page.tsx`

# Notification Suppression Fail-Open Fix — Implementation Plan

## Skills To Be Used

- **manage-tests**: Use when implementing test files for Phase 1 (suppression service unit tests) and Phase 3 (email processor dedup tests)

## Overview

Issue #413: The in-memory suppression fallback cache returns `true` (suppressed) when full at 10,000 entries, silently blocking ALL new notifications. This inverts the expected fail-open behavior — under sustained load, users miss critical alerts (deploy failures, billing issues, security events) with zero visibility.

**This plan fixes the bug, hardens the suppression layer, and adds user-facing observability so degradation is never silent again.**

## Current State Analysis

### The Bug (`suppression.service.ts:68-72`)
```typescript
if (this.fallbackCache.size >= 10_000) {
  this.logFallbackOnce('In-memory suppression cache full (10,000 keys) — suppressing to protect memory');
  return true; // BUG: blocks notifications instead of allowing them
}
```

### Key Discoveries:
- **BoundedMap already exists** (`apps/api/src/common/bounded-map.ts`) with LRU eviction, pressure warnings, TTL, and CacheRegistry integration — built in the previous commit (`78eb9402`)
- **`system.degraded` events already fire** from SuppressionService (line 57) but only when Redis is unavailable, NOT when the cache is full
- **`system.recovered` pattern exists** in `webhook-rate-limiter.ts:77-94` with hysteresis — emit recovery after 60s stability
- **Frontend toast system exists** via `use-system-event-toasts.ts` — watches ops health status transitions and shows sonner toasts
- **Health page already shows notification metrics** — send rate and pending count from `/api/system/health/combined`
- **Audit trail system exists** via `AuditWriterService` — writes to `auditEvents` table with dead-letter fallback
- **Email processor has rate limiting** (8 emails/sec) but NO dedup check before sending

### Architecture Context:
```
NotificationsService.notify()
  → SuppressionService.isSuppressed()  ← BUG HERE
    → Redis SET NX (primary)
    → In-memory Map fallback (when Redis fails)
      → Cache full? → return true (BUG: should be false)
  → IdempotencyCheck (Redis SET NX, 5min TTL)
  → EmailQueueService.queueEmail()
    → EmailProcessor.process()  ← No dedup check here
```

## What We're NOT Doing

- No notification center redesign — this is a bug fix + observability
- No real-time per-message delivery tracking — too complex, low value
- No changes to the Redis primary path (that logic is correct)
- No changes to notification preferences or quiet hours
- No new database tables or migrations
- No changes to the digest system

---

## Implementation Approach

Four phases, all shipping in one PR:

1. **Fix the core bug** — Replace raw Map with BoundedMap, fail-open, add rate cap
2. **Add observability events** — Degradation/recovery events, audit trail logging
3. **Email processor dedup safety net** — Second line of defense at delivery layer
4. **Frontend observability** — Surface notification health status in toasts and health page

---

## Phase 1: Fix Core Bug — Replace Map with BoundedMap + Fail-Open

### Overview
Replace the raw `Map<string, number>` fallback cache with `BoundedMap`, fix the fail-open logic, and add a duplicate rate cap (max 3 re-sends per key per hour).

### Implementation:

#### 1. Rewrite SuppressionService
**File**: `apps/api/src/modules/notifications/suppression.service.ts`
**Changes**: Complete rewrite — replace raw Map with BoundedMap, fix fail-open, add rate cap, emit degraded/recovered events properly

```typescript
import { Injectable, Inject } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import type IORedis from 'ioredis';
import { logger } from '../../common/logger';
import { BoundedMap } from '../../common/bounded-map';

const MAX_SENDS_PER_KEY = 3; // Total sends allowed per key per window (includes original + duplicates)
const RESEND_WINDOW_MS = 3_600_000; // 1 hour

@Injectable()
export class SuppressionService {
  private readonly fallbackCache: BoundedMap<string, number>;
  private readonly resendCounts: BoundedMap<string, { count: number; windowStart: number }>;
  private fallbackLoggedAt = 0;
  private degradedEmittedAt = 0;
  private isDegraded = false;
  private redisRestoredAt = 0;

  constructor(
    @Inject('REDIS') private readonly redis: IORedis | null,
    private readonly eventEmitter: EventEmitter2,
  ) {
    // TTL set to 4 hours (max possible suppression window) so BoundedMap never
    // evicts entries prematurely. Per-key accuracy is enforced by the manual
    // `expiresAt > Date.now()` check in checkFallback().
    this.fallbackCache = new BoundedMap<string, number>({
      maxSize: 10_000,
      ttlMs: 4 * 3_600_000, // 4 hours — generous ceiling; actual per-key TTL is the stored expiresAt
      mode: 'count',
      name: 'notification-suppression',
      onPressureWarning: (stats) => {
        logger.warn({ stats }, 'Notification suppression cache at 80% capacity');
      },
    });

    this.resendCounts = new BoundedMap<string, { count: number; windowStart: number }>({
      maxSize: 5_000,
      ttlMs: RESEND_WINDOW_MS,
      mode: 'count',
      name: 'notification-resend-counter',
    });
  }

  async isSuppressed(
    orgId: string,
    category: string,
    suppressionKey: string,
    windowMs: number = 3_600_000,
  ): Promise<{ suppressed: boolean; reason?: 'duplicate' | 'rate-capped' | 'none' }> {
    const key = `suppress:${orgId}:${category}:${suppressionKey}`;

    if (!this.redis) {
      this.logFallbackOnce('Redis unavailable — using in-memory suppression fallback');
      this.emitDegradedOnce(orgId);
      return this.checkFallback(key, windowMs);
    }

    const windowSeconds = Math.ceil(windowMs / 1000);

    try {
      const result = await this.redis.set(key, '1', 'EX', windowSeconds, 'NX');
      this.tryEmitRecovery(orgId);
      return result === 'OK'
        ? { suppressed: false, reason: 'none' }
        : { suppressed: true, reason: 'duplicate' };
    } catch (error) {
      logger.error({ error: String(error) }, 'Redis suppression check failed');
      this.logFallbackOnce('Falling back to in-memory suppression');
      this.emitDegradedOnce(orgId);
      return this.checkFallback(key, windowMs);
    }
  }

  /** Expose degradation state for health checks */
  getHealthStatus(): { status: 'healthy' | 'degraded'; cacheStats: { size: number; fillRatio: number } } {
    const stats = this.fallbackCache.getStats();
    return {
      status: this.isDegraded ? 'degraded' : 'healthy',
      cacheStats: { size: stats.entries, fillRatio: stats.fillRatio },
    };
  }

  private checkFallback(key: string, windowMs: number): { suppressed: boolean; reason?: 'duplicate' | 'rate-capped' | 'none' } {
    // BoundedMap handles eviction automatically via LRU — no manual evictStale needed

    const expiresAt = this.fallbackCache.get(key);
    if (expiresAt && expiresAt > Date.now()) {
      return { suppressed: true, reason: 'duplicate' };
    }

    // Key not in cache — this is a new notification (or was evicted by LRU).
    // Write to cache FIRST so the suppression window starts immediately,
    // then check rate cap. If rate-capped, the entry still occupies cache space
    // (which is correct — it prevents the next call from also being treated as "new").
    this.fallbackCache.set(key, Date.now() + windowMs);

    // Check resend rate cap: if this key was recently evicted and re-added,
    // cap at MAX_SENDS_PER_KEY total sends per hour to prevent storms
    if (this.isRateCapped(key)) {
      return { suppressed: true, reason: 'rate-capped' };
    }

    return { suppressed: false, reason: 'none' };
  }

  private isRateCapped(key: string): boolean {
    const now = Date.now();
    const entry = this.resendCounts.get(key);

    if (!entry || now - entry.windowStart > RESEND_WINDOW_MS) {
      this.resendCounts.set(key, { count: 1, windowStart: now });
      return false;
    }

    entry.count++;
    this.resendCounts.set(key, entry);

    if (entry.count > MAX_SENDS_PER_KEY) {
      logger.error(
        { key, count: entry.count, maxAllowed: MAX_SENDS_PER_KEY },
        'Notification rate-capped: exceeded max sends per hour for this key',
      );
      return true;
    }

    return false;
  }

  private logFallbackOnce(message: string): void {
    const now = Date.now();
    if (now - this.fallbackLoggedAt > 60_000) {
      logger.warn(message);
      this.fallbackLoggedAt = now;
    }
  }

  private emitDegradedOnce(orgId: string): void {
    const now = Date.now();
    if (now - this.degradedEmittedAt > 60_000) {
      this.degradedEmittedAt = now;
      this.isDegraded = true;
      this.redisRestoredAt = 0;
      this.eventEmitter.emit('system.degraded', {
        orgId,
        type: 'notification-suppression',
        message: 'Notification deduplication is running in degraded mode. Notifications will still be delivered — some may appear more than once.',
      });
    }
  }

  private tryEmitRecovery(orgId: string): void {
    if (!this.isDegraded) return;

    const now = Date.now();
    if (!this.redisRestoredAt) {
      this.redisRestoredAt = now;
      return;
    }

    // 60-second hysteresis before declaring recovery (matches webhook-rate-limiter pattern)
    if (now - this.redisRestoredAt >= 60_000) {
      this.isDegraded = false;
      this.redisRestoredAt = 0;
      this.eventEmitter.emit('system.recovered', {
        orgId,
        type: 'notification-suppression-recovered',
      });
    }
  }
}
```

#### 2. Update NotificationsService to consume new return type
**File**: `apps/api/src/modules/notifications/notifications.service.ts`
**Changes**: Update the `isSuppressed` call site to handle the new `{ suppressed, reason }` return type and emit audit events

**IMPORTANT**: The return type changes from `Promise<boolean>` to `Promise<{ suppressed: boolean; reason?: ... }>`. An object is always truthy, so every `if (await ...isSuppressed(...))` will break silently if not updated.

**All callers that MUST be updated** (verified via grep):

1. `apps/api/src/modules/notifications/notifications.service.ts:81` — `if (suppressed)` → `if (suppressionResult.suppressed)`
2. `apps/api/src/modules/notifications/notification-trigger.processor.ts:595` — `const suppressed = await this.suppressionService.isSuppressed(...); if (suppressed) return;` → `const { suppressed } = await ...; if (suppressed) return;`
3. `apps/api/src/modules/notifications/unsubscribe.controller.ts:259` — same pattern as #2
4. `apps/api/src/modules/engine/executor.service.ts:277` — `!(await this.suppressionService.isSuppressed(...))` → `!(await this.suppressionService.isSuppressed(...)).suppressed`

**Caller #4 is the most dangerous**: without the fix, `!{suppressed: false}` evaluates to `false` (object is truthy, negated = false), which means `isFirstTrigger` would ALWAYS be false, breaking the open-prs grace period logic.

Also update existing tests:
- `apps/api/src/modules/engine/executor.service.test.ts` — mock returns must change from `false`/`true` to `{ suppressed: false }` / `{ suppressed: true, reason: 'duplicate' }`
- `apps/api/src/modules/notifications/notifications.service.test.ts` — same
- `apps/api/src/modules/notifications/notification-trigger.processor.test.ts` — same
- `apps/api/src/modules/notifications/suppression.service.test.ts` — assertions must check object shape

The current call site in notifications.service.ts (approximately line 81-90) does:
```typescript
const suppressed = await this.suppressionService.isSuppressed(orgId, category, suppressionKey, suppressionWindowMs);
if (suppressed) {
  return { sent: 0, failed: 0, failedRecipients: [] };
}
```

Change to:
```typescript
const suppressionResult = await this.suppressionService.isSuppressed(orgId, category, suppressionKey, suppressionWindowMs);
if (suppressionResult.suppressed) {
  if (suppressionResult.reason === 'rate-capped') {
    logger.error(
      { orgId, category, suppressionKey },
      'Notification rate-capped — exceeded max resends in degraded mode',
    );
  }
  return { sent: 0, failed: 0, failedRecipients: [] };
}
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
**File**: `apps/api/src/modules/notifications/suppression.service.test.ts` (update existing test file)

- **Normal Redis flow**: `isSuppressed` returns `{ suppressed: false }` on first call, `{ suppressed: true, reason: 'duplicate' }` on second call with same key
- **Fallback when Redis unavailable**: Falls back to BoundedMap, still deduplicates correctly
- **Fail-open when cache full**: When BoundedMap evicts entries, new keys return `{ suppressed: false }` (never blocks)
- **Rate cap enforcement**: After 3 re-sends of same key within 1 hour, returns `{ suppressed: true, reason: 'rate-capped' }`
- **Rate cap window reset**: After 1 hour, rate cap resets for that key
- **Degraded event emission**: Emits `system.degraded` when Redis fails, throttled to once per 60s
- **Recovery event emission**: Emits `system.recovered` after 60s of stable Redis
- **Health status**: `getHealthStatus()` returns correct degraded/healthy state

#### Integration Tests:
- **Full notification flow under Redis failure**: Notifications still send when Redis is down
- **BoundedMap eviction under load**: 10,000+ keys result in LRU eviction, not blocking

### Success Criteria:

#### Automated Verification:
- [x] All unit tests pass
- [x] TypeScript compiles without errors
- [ ] Lint passes

#### Manual Verification:
- [ ] With Redis stopped, notifications still deliver (not blocked)
- [ ] After 3 re-sends of same key, 4th is rate-capped
- [ ] Cache stats visible in `/api/system/cache-stats` endpoint

---

## Phase 2: Observability Events — Degradation, Recovery, Audit Trail

### Overview
Wire the new suppression health into the existing system health infrastructure so degradation is visible to users via the health page, toasts, and audit trail.

### Implementation:

#### 1. Add notification-suppression to SystemAlertListener title maps
**File**: `apps/api/src/modules/notifications/system-alert.listener.ts`
**Changes**: Add title/body entries for the suppression degradation and recovery events

Update existing TITLE_MAP entry (currently `'Notification delivery degraded'`):
```typescript
'notification-suppression': 'Notification delivery running in degraded mode',
```

Add to RECOVERY_TITLE_MAP:
```typescript
'notification-suppression-recovered': 'Notification delivery fully restored',
```

Add to RECOVERY_BODY_MAP:
```typescript
'notification-suppression-recovered': 'Notification deduplication is operating normally. All notifications are being delivered and deduplicated correctly.',
```

#### 2. Add notification suppression health to combined health endpoint
**File**: `apps/api/src/modules/system/system-health.controller.ts`
**Changes**: Include suppression health status in the combined health response

In `getCombinedHealth()`, add suppression status:
```typescript
const suppressionHealth = this.suppressionService.getHealthStatus();
return {
  ...systemDetail,
  processorHealth,
  suppression: suppressionHealth,
};
```

This requires injecting `SuppressionService` into the controller constructor. No module changes needed — `NotificationsModule` already exports `SuppressionService` (line 56) and `SystemModule` already imports `NotificationsModule` (line 19 of system.module.ts). Just add `private readonly suppressionService: SuppressionService` to `SystemHealthController`'s constructor.

#### 3. Log notification delivery outcomes to audit trail
**File**: `apps/api/src/modules/notifications/notifications.service.ts`
**Changes**: After successful send, write audit event for observability

After the per-recipient loop completes successfully, add:
```typescript
if (sent > 0) {
  void this.auditWriter.write({
    orgId,
    actorId: 'system',
    action: 'notification.delivered',
    resourceType: 'notification',
    resourceId: suppressionKey,
    resourceName: category,
    metadata: { sent, failed, category, suppressionKey },
  }).catch((err) => logger.debug({ err }, 'Audit write failed (best-effort)'));
}
```

When suppression blocks:
```typescript
if (suppressionResult.suppressed) {
  void this.auditWriter.write({
    orgId,
    actorId: 'system',
    action: suppressionResult.reason === 'rate-capped'
      ? 'notification.rate_capped'
      : 'notification.suppressed_duplicate',
    resourceType: 'notification',
    resourceId: suppressionKey,
    resourceName: category,
    metadata: { reason: suppressionResult.reason, category },
  }).catch((err) => logger.debug({ err }, 'Audit write failed (best-effort)'));
}
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- **SystemAlertListener**: Verify `notification-suppression` type maps to correct title/body
- **SystemAlertListener**: Verify `notification-suppression-recovered` type maps to correct recovery message
- **Audit trail**: Verify `notification.delivered`, `notification.suppressed_duplicate`, and `notification.rate_capped` events are written

#### Integration Tests:
- **End-to-end degradation flow**: Redis failure → degraded event → alert queued → recovery after 60s → recovered event → success alert queued

### Success Criteria:

#### Automated Verification:
- [x] Unit tests pass for new title maps
- [x] TypeScript compiles (new injection in controller)
- [x] Audit events written to DB for notification outcomes

#### Manual Verification:
- [ ] When Redis is killed, `system.degraded` event appears in health detail
- [ ] After Redis returns for 60s, `system.recovered` event appears
- [ ] Audit trail shows notification delivery/suppression entries
- [ ] Notification audit trail entries visible in `/api/notifications/audit-trail` endpoint (already exists — verify new action types appear)

---

## Phase 3: Email Processor Dedup Safety Net

### Overview
Add a second line of defense at the email delivery layer — before sending, check if the exact same email (same recipient + template + resource) was sent in the last 5 minutes. This catches duplicates that slip through when suppression is in degraded mode.

### Implementation:

#### 1. Add dedup check to EmailProcessor
**File**: `apps/api/src/modules/notifications/email.processor.ts`
**Changes**: Before calling `sendTemplateEmail()`, check a BoundedMap for recent sends

```typescript
import { BoundedMap } from '../../common/bounded-map';

// At class level:
private readonly recentSends = new BoundedMap<string, number>({
  maxSize: 2_000,
  ttlMs: 300_000, // 5 minutes
  mode: 'count',
  name: 'email-dedup',
});

// In process() method, before sending (after bounce/read checks, before rate limit):
const dedupKey = `${job.data.to}:${job.data.templateId}:${job.data.notificationId ?? ''}`;
if (this.recentSends.has(dedupKey)) {
  logger.warn({ dedupKey, jobId: job.id }, 'Email dedup: skipping duplicate send within 5-minute window');
  return; // Skip — already sent recently
}

// After successful send (after sendTemplateEmail returns):
this.recentSends.set(dedupKey, Date.now());
```

#### 2. Add "re-sent for safety" flag to email data
**File**: `apps/api/src/modules/notifications/notifications.service.ts`
**Changes**: When notification is sent in degraded mode, mark the email job data so the template can include a subtle note

In the notify method, after suppression check passes in degraded mode:
```typescript
const isResendDueToDegradation = this.suppressionService.getHealthStatus().status === 'degraded';
```

Pass this flag through to `queueEmail()` via the `data` field (which is `Record<string, unknown>` for template variables — `EmailJobData` has no `metadata` field):
```typescript
await this.emailQueue.queueEmail({
  ...emailData,
  data: {
    ...emailData.data,
    isResend: isResendDueToDegradation,
  },
});
```

#### 3. Update email template to show resend note
**File**: `packages/email/src/templates/` (whichever base template wraps notification emails)
**Changes**: When `data.isResend === true`, append a subtle footer note above the unsubscribe link:

```html
{{#if isResend}}
<tr>
  <td style="padding: 12px 24px 0; font-size: 12px; color: #6b7280; font-style: italic;">
    This alert was re-sent to ensure delivery during a brief system recovery period.
  </td>
</tr>
{{/if}}
```

This ensures users who receive a duplicate understand WHY — transforming a "broken" perception into a "reliable" one. Without this template change, users would receive unexplained duplicate emails.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- **Email dedup**: First send succeeds, second send within 5 minutes of same key is skipped
- **Email dedup TTL**: After 5 minutes, same key sends again
- **Resend flag**: When suppression is degraded, email job `data` field includes `isResend: true`

#### Integration Tests:
- **Duplicate storm prevention**: Queue 100 identical emails, verify only 1 actually sends

### Success Criteria:

#### Automated Verification:
- [x] Email processor unit tests pass
- [x] No TypeScript errors from new BoundedMap usage

#### Manual Verification:
- [ ] Queue same email twice in quick succession — second is skipped
- [ ] Resend flag appears in email job data during degraded mode

---

## Phase 4: Frontend Observability — Toast + Health Page Enhancement

### Overview
Surface notification delivery health in the frontend via the existing toast system and enhanced health page card.

### Implementation:

#### 1. Add suppression status to existing SystemHealthContext
**File**: `apps/web/src/contexts/system-health-context.tsx`
**Changes**: Extend the existing health context to include suppression data from the combined health endpoint (which is already being polled by the health page). No new polling loops.

The health page already calls `apiClient.getCombinedHealth()`. Add a dedicated context that re-exports the suppression field so the toast hook can consume it without a second poll:

**File**: `apps/web/src/hooks/use-system-event-toasts.ts`
**Changes**: Add a second `useEffect` that watches the suppression status from the existing health context (not a new poll).

```typescript
import { usePoll } from '@/hooks/use-poll';
import { apiClient } from '@/lib/api-client';

// Poll the lightweight suppression-health endpoint (not admin-only, ~50 bytes response)
const { data: suppressionHealth } = usePoll(
  () => apiClient.getSuppressionHealth(),
  30_000,
);

const prevSuppressionStatus = useRef<string | null>(null);
const suppressionDebounce = useRef<ReturnType<typeof setTimeout> | null>(null);

useEffect(() => {
  const status = suppressionHealth?.status;
  if (!status) return;
  const prev = prevSuppressionStatus.current;
  prevSuppressionStatus.current = status;

  if (!prev || prev === status) return;

  // 3-second debounce to match existing toast pattern and prevent flicker
  if (suppressionDebounce.current) clearTimeout(suppressionDebounce.current);
  suppressionDebounce.current = setTimeout(() => {
    const settled = prevSuppressionStatus.current;
    if (!settled) return;

    if (settled === 'degraded') {
      toast.warning('Notification delivery is temporarily impaired', {
        id: 'notification-suppression',
        description: 'Notifications are still being delivered. Some alerts may arrive more than once.',
        duration: Infinity,
        // Sonner renders X dismiss button by default. "View status" is primary action.
        action: { label: 'View status', onClick: () => window.location.href = '/health' },
      });
    } else if (prev === 'degraded' && settled === 'healthy') {
      toast.dismiss('notification-suppression');
      toast.success('Notification delivery restored', {
        id: 'notification-suppression-recovered',
        description: 'All notifications are being delivered normally.',
        duration: 5000,
      });
    }
  }, 3000);

  return () => { if (suppressionDebounce.current) clearTimeout(suppressionDebounce.current); };
}, [suppressionHealth?.status]);
```

**Backend endpoint for toast polling**: The `/api/system/health/combined` endpoint is admin-only. Add a lightweight endpoint accessible to all authenticated users:

**File**: `apps/api/src/modules/notifications/notifications.controller.ts` (or wherever notification endpoints live)
```typescript
@Get('api/notifications/suppression-health')
@UseGuards(JwtGuard, OrgGuard)
getSuppressionHealth() {
  return this.suppressionService.getHealthStatus();
}
```

This is auth-gated (requires login) but NOT role-gated — all org members can see notification delivery health. Returns `{ status: 'healthy' | 'degraded', cacheStats: { size, fillRatio } }` (~50 bytes).

**API client addition** (`apps/web/src/lib/api-client.ts`):
```typescript
getSuppressionHealth: () =>
  request<{ status: 'healthy' | 'degraded'; cacheStats: { size: number; fillRatio: number } }>('/api/notifications/suppression-health'),
```

For admin users viewing the health page, the full combined endpoint also includes suppression data alongside processor health and system details.

#### 2. Update health page notification card to show suppression status
**File**: `apps/web/src/app/(dashboard)/health/page.tsx`
**Changes**: Enhance the Notifications card to show suppression health alongside send rate

Update the notifications card status logic to factor in suppression:
```typescript
{
  name: 'Notifications',
  icon: Bell,
  status: health.suppression?.status === 'degraded' ? 'degraded'
    : health.notifications.sendRate === null ? 'healthy'
    : health.notifications.sendRate > 98 ? 'healthy'
    : health.notifications.sendRate > 90 ? 'degraded' : 'critical',
  metric: health.notifications.sendRate !== null ? `${health.notifications.sendRate}%` : 'N/A',
  detail: health.suppression?.status === 'degraded'
    ? 'Notifications delivered — some may repeat'
    : `${health.notifications.pending} pending`,
}
```

#### 3. Update CombinedHealth type to include suppression
**File**: `apps/web/src/app/(dashboard)/health/page.tsx` (or shared types)
**Changes**: Add `suppression` field to the `CombinedHealth` interface

```typescript
interface CombinedHealth {
  // ...existing fields...
  suppression?: { status: 'healthy' | 'degraded'; cacheStats: { size: number; fillRatio: number } };
}
```

Also update the API client type in `apps/web/src/lib/api-client.ts`:
```typescript
getCombinedHealth: () =>
  request<{
    // ...existing fields...
    suppression?: { status: 'healthy' | 'degraded'; cacheStats: { size: number; fillRatio: number } };
  }>('/api/system/health/combined'),
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- **Toast display**: Mock combinedHealth with `suppression.status = 'degraded'` → verify warning toast fired
- **Toast dismissal**: Transition from degraded → healthy → verify success toast and dismissal of warning

#### Integration Tests:
- **Health page rendering**: With suppression degraded, card shows amber ring and "Notifications delivered — some may repeat" detail text

### Success Criteria:

#### Automated Verification:
- [x] TypeScript compiles with new interface fields
- [x] No lint errors in frontend changes

#### Manual Verification:
- [ ] Kill Redis → notification card turns amber with "Notifications delivered — some may repeat" text
- [ ] Persistent warning toast appears
- [ ] Restore Redis → after 60s, card returns to green, success toast shown
- [ ] Toast dismissed automatically after recovery

---

## Testing Strategy

Tests are embedded in each phase above (TDD approach). Summary:

| Phase | Test Type | What's Covered |
|-------|-----------|---------------|
| 1 | Unit | Suppression logic: fail-open, rate cap, events |
| 1 | Integration | Full notification flow under Redis failure |
| 2 | Unit | Alert listener title maps, audit trail writes |
| 2 | Integration | End-to-end degradation/recovery flow |
| 3 | Unit | Email processor dedup, resend flag |
| 3 | Integration | Duplicate storm prevention |
| 4 | Unit | Toast display/dismissal logic |
| 4 | Integration | Health page rendering with degraded state |

---

## Performance Considerations

- **BoundedMap eviction is O(n) on evict batch** — but only triggers at 80% capacity and evicts 20% (2,000 entries). At 10K ceiling, this is ~2ms worst case. Acceptable.
- **resendCounts BoundedMap** at 5K ceiling adds negligible memory (~100KB max). Note: if LRU evicts a key from resendCounts, that key's send counter resets. Under extreme load (>5K unique keys/hour), the rate cap can be bypassed for evicted keys. This is acceptable — 5K unique notification keys per hour would indicate a systemic issue requiring separate intervention.
- **Email dedup BoundedMap** at 2K ceiling adds ~50KB max
- **No new DB queries in hot path** — audit writes are fire-and-forget (non-blocking)
- **Frontend polling unchanged** — no new API calls, just reading additional field from existing `/combined` response

---

## Quality Rules Compliance

| Rule | Relevant? | How Satisfied |
|------|-----------|---------------|
| QR-001: No sequential loop updates | No | No DB loops introduced |
| QR-002: All queries must have limits | No | No new list queries |
| QR-003: No raw parseInt | No | No parseInt usage |
| QR-004: JSONB typed access | No | No JSONB columns accessed |
| QR-005: Rate limiting must fail closed | **Yes** | Suppression (dedup) is explicitly fail-OPEN — this is correct because suppression != rate limiting. Rate limiting protects the system; suppression prevents duplicates. Failing open accepts duplicates over silent drops. The rate cap (3/hr) is a safety valve. |
| QR-006: Dedup must respect TTL | **Yes** | BoundedMap has `ttlMs` — entries auto-expire. `expiresAt > Date.now()` check preserved in fallback logic. |
| QR-009: Fire-and-forget must log errors | **Yes** | Audit writes use `.catch((err) => logger.debug(...))` — outer catch logs at debug level for traceability. AuditWriterService internally retries and dead-letters failures with error-level logging. |
| QR-010: Loops must have timeouts | No | No loops/waits introduced |
| QR-011: DB commit before fallible side-effect | No | No DB transactions introduced |
| QR-012: No hardcoded enum strings | **Yes** | `'notification-suppression'` and `'notification-suppression-recovered'` are event type strings — added to existing title maps alongside other string literals. These follow the existing pattern in `system-alert.listener.ts`. |
| QR-013: Centralized config | **Yes** | `MAX_SENDS_PER_KEY = 3` and `RESEND_WINDOW_MS = 3_600_000` are module-level constants in the service file (same pattern as `PRESSURE_CHECK_INTERVAL_MS` in memory-pressure.service.ts). Not env-dependent, so centralized config not needed. |

---

## Changelog

**Include entry:** Yes
**Reason:** Critical bug fix that directly impacts user-facing notification delivery + new observability features
**Category:** fix
**Draft title:** "Fixed silent notification drops under sustained load"
**Draft summary:** "Notifications now always deliver when the deduplication cache is under pressure — accepting occasional duplicates over silent drops. Added notification health visibility to the system dashboard and real-time degradation alerts."

---

## Migration Notes

- No database migrations required
- No breaking API changes (suppression health is additive field on existing endpoint)
- BoundedMap auto-registers with CacheRegistry — no manual registration needed
- Frontend gracefully handles missing `suppression` field (optional chaining)

---

## References

- Original issue: #413
- BoundedMap implementation: `apps/api/src/common/bounded-map.ts`
- Recovery pattern reference: `apps/api/src/modules/webhooks/webhook-rate-limiter.ts:77-94`
- Toast pattern reference: `apps/web/src/hooks/use-system-event-toasts.ts`
- Health page reference: `apps/web/src/app/(dashboard)/health/page.tsx`
- Audit writer reference: `apps/api/src/common/services/audit-writer.service.ts`
