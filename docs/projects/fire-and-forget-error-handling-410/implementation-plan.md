## AI Context Summary

- **Purpose**: Fix fire-and-forget promise chains missing `.catch()` handlers and add user-facing error feedback for silent failures in PR Health, notifications, and integrations
- **Use When**: Implementing issue #410 — covers backend reliability + frontend UX for degraded states
- **Key Components**: pr-health.service.ts, integrations.service.ts, notification-trigger.processor.ts, scan-reveal.tsx, use-pr-scan-polling.ts, background-task-tray.tsx, delivery-confidence.tsx, health-score-gauge.tsx, notification-center.tsx
- **Critical Dependencies**: Redis state store, BullMQ notification queue, NestJS EventEmitter, Framer Motion, polling-based frontend (no WebSocket, no react-query — uses useEffect + apiClient)
- **Common Patterns**: `.catch(err => log.error({...}))` for fire-and-forget, throttled progress flush, tiered stall escalation, persistent toasts for delivery failures
- **Related Files**: docs/context/quality-rules.md (QR-009, QR-011), docs/context/audit-baseline.md

# Issue #410: Fire-and-Forget Error Handling Implementation Plan

## Skills To Be Used

- **manage-tests**: Use when implementing test files for Phases 1-3 (backend) and Phase 5 (frontend hooks)

## Overview

Multiple fire-and-forget promise chains in the backend silently swallow errors, causing frozen progress bars, invisible notification failures, and audit trail gaps. This plan fixes all QR-009 violations AND adds comprehensive user-facing feedback so failures are never silent from the user's perspective.

The plan has 7 phases:
1. Backend: PR Health progress flush fix
2. Backend: Integration health transition correctness
3. Backend: Notification delivery observability
4. Frontend: Tiered progress stall escalation
5. Frontend: Background task retry + scan recovery
6. Frontend: Notification delivery failure surfacing
7. Frontend: System health visualization

## Current State Analysis

### Key Discoveries:
- `pr-health.service.ts:319-324` — Only true QR-009 violation: `.then()` chain with NO `.catch()` on the progress flush
- `integrations.service.ts:381,415` — `notificationSent: true` set BEFORE the async notification fires (QR-011 violation)
- `integrations.service.ts:405-406` — Outer `.catch()` exists but logs with no `orgId`/`provider` context
- `notification-trigger.processor.ts:616-683` — All delivery log writes already HAVE `.catch()` handlers; issue is that failures are only logged, not tracked as metrics
- Frontend uses **polling** (no WebSocket/SSE) — real-time failure surfacing must use existing poll endpoints
- `use-pr-scan-polling.ts:129` — Stall detection at fixed 15s, single threshold, no tiered escalation
- `scan-reveal.tsx:156-160` — Stall state shows text message only, progress bar appearance unchanged
- `background-task-tray.tsx` — Failed tasks show icon but no retry action
- `delivery-confidence.tsx` — Shows aggregate send rate but no recent failures list
- `health-score-gauge.tsx` — SVG arc animation with end-cap glow, uses `shouldReduceMotion` from `useReducedMotion()`, no ambient "scan in progress" indicator
- No WebSocket gateway exists — must use polling-based approach for all real-time feedback
- `SwitchProgress` type lives in `packages/shared/src/types/pr-health.ts:36` (NOT in pr-health.service.ts)
- `PrScanProgress` (line 41-45) is the type used in `PrScanStatusResponse.progress` — also needs `progressStale`
- `notification-trigger.processor.ts` does NOT inject `EventEmitter2` — only has `notificationsService`, `recipientResolver`, `suppressionService`, `heartbeat`
- `system-alert.listener.ts:41` expects payload `{ orgId: string; type: string; message: string }` — uses `type` field, NOT `component`
- `TITLE_MAP` in system-alert.listener.ts needs a matching entry for any new degradation type
- Existing `UptimeBarIncident` in `apps/web/src/components/integrations/uptime-bar.tsx` should be reused
- `notifications.controller.ts:360` — `getProcessorHealth()` has no `@Req()` parameter; other endpoints use `req.user.orgId`
- `getPrScanStatus()` in api-client.ts takes no arguments
- `formatDuration` lives at `apps/web/src/lib/format-duration.ts` and takes `(ms: number)` not two dates
- `scan-reveal.tsx` already imports `useReducedMotion` and stores result as `shouldReduceMotion`
- `health-score-gauge.tsx` uses `shouldReduceMotion` (not `prefersReducedMotion`)

### Scope Note:
This plan addresses issue #410 specifically. Issue #339 (broader QR-009 violations across other modules) remains open and is tracked separately in the audit baseline.

## What We're NOT Doing

- Adding WebSocket/SSE infrastructure (out of scope; polling is sufficient)
- Implementing a retry queue for failed notifications (separate initiative)
- Changing the core scan execution flow (only fixing the progress reporting)
- Adding new database tables or migrations (using existing schema)
- Per-channel delivery status tracking (requires new schema column — future work)

## Named Constants

All thresholds referenced in this plan MUST be defined as named constants, not inline magic numbers:

**Backend** (`apps/api/src/modules/notifications/notification-trigger.processor.ts`):
```typescript
const DELIVERY_LOG_DEGRADATION_THRESHOLD_MS = 300_000; // 5 minutes
const DEGRADATION_THROTTLE_MS = 60_000; // once per org per minute
```

**Frontend** (`apps/web/src/hooks/use-pr-scan-polling.ts`):
```typescript
const STALL_TIER_SLOW_MS = 10_000;
const STALL_TIER_STALLED_MS = 20_000;
const STALL_TIER_STUCK_MS = 45_000;
```

**Frontend** (`apps/web/src/hooks/use-notifications.ts`):
```typescript
const DELIVERY_HEALTH_POLL_INTERVAL_MS = 60_000;
const DELIVERY_DEGRADED_THRESHOLD_PERCENT = 90;
```

**Frontend** (gap detection):
```typescript
const AUDIT_GAP_THRESHOLD_MS = 3_600_000; // 1 hour
```

## Implementation Approach

Backend-first (Phases 1-3) to ensure errors are properly caught and metrics exposed, then frontend (Phases 4-7) to surface those signals to users. Each phase is independently testable. **Deploy coupling**: Phases 3 and 6 MUST ship together since Phase 3 changes the `getProcessorHealth` response shape that Phase 6's frontend consumes. All other phases can ship independently.

---

## Phase 1: PR Health Progress Flush Fix

### Overview
Add `.catch()` to the fire-and-forget progress flush in `onProgress` callback and expose a `progressStale` flag in scan state so the frontend can detect when progress reporting has degraded.

### Implementation:

#### 1. Add `progressStale` to shared types
**File**: `packages/shared/src/types/pr-health.ts`
**Lines**: 36-39 (`SwitchProgress`) and 41-45 (`PrScanProgress`)

Add `progressStale?: boolean` to BOTH types since the PR scan status endpoint maps `SwitchProgress` to `PrScanStatusResponse`:

```typescript
export interface SwitchProgress {
  phase: SwitchPhase;
  scanProgress?: { scanned: number; total: number };
  progressStale?: boolean;
}

export interface PrScanProgress {
  scanned: number;
  total: number;
  currentPr?: { number: number; title: string };
  progressStale?: boolean;
}
```

#### 2. Fix the fire-and-forget promise chain
**File**: `apps/api/src/modules/pr-health/pr-health.service.ts`
**Lines**: 315-326

Replace the bare `.then()` chain with proper error handling. Since the `.catch()` path needs to set `progressStale` but Redis may be entirely down (making a second `.get()` also fail), use a local flag that gets written on the next successful flush:

```typescript
let progressStaleFlag = false;

const onProgress = (scanned: number, total: number) => {
  const now = Date.now();
  if (now - lastSwitchFlush >= PrHealthService.PROGRESS_FLUSH_MS) {
    lastSwitchFlush = now;
    this.switchState.get(orgId).then((s) => {
      if (s?.progress) {
        s.progress.scanProgress = { scanned, total };
        s.progress.progressStale = progressStaleFlag;
        progressStaleFlag = false;
        this.switchState.set(orgId, s).catch((err) => {
          log.error({ err, orgId }, 'Failed to write scan progress state');
          progressStaleFlag = true;
        });
      }
    }).catch((err) => {
      log.error({ err, orgId }, 'Failed to read scan progress state');
      progressStaleFlag = true;
    });
  }
};
```

This approach uses a local `progressStaleFlag` variable (available in the closure) that gets written to Redis on the NEXT successful flush. This avoids the double-read problem where a second `.get()` would also fail during a Redis outage.

#### 3. Ensure `progressStale` flows through to scan status response
**File**: `apps/api/src/modules/pr-health/pr-health.controller.ts`
**Location**: The `getScanStatus` endpoint handler

Verify that the mapping from `SwitchState.progress.progressStale` to `PrScanStatusResponse.progress.progressStale` is included. If the controller manually constructs the response, add the field. If it passes through directly from `switchState`, it flows automatically from the type addition in Step 1.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `pr-health.service.spec.ts`: Mock `switchState.get()` to reject → verify error logged with `orgId`, next successful flush includes `progressStale: true`
- `pr-health.service.spec.ts`: Mock `switchState.set()` to reject → verify `progressStaleFlag` set, next flush writes `progressStale: true`
- `pr-health.service.spec.ts`: Happy path → verify `progressStale` is `false` on successful flush

#### Integration Tests:
- `pr-health.e2e-spec.ts`: Start a scan, kill Redis mid-scan → verify scan completes (progress is non-critical) and `progressStale` appears in status response

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/api test` passes
- [ ] `pnpm --filter @tinyops/api lint` passes
- [ ] No unhandled promise rejection warnings in test output
- [ ] TypeScript compiles without errors (`pnpm --filter @tinyops/shared build` and `pnpm --filter @tinyops/api build`)

#### Manual Verification:
- [ ] Start a PR Health scan → progress updates normally with `progressStale: false`
- [ ] Simulate Redis disconnect during scan → scan completes, `progressStale: true` in status response, error logged

---

## Phase 2: Integration Health Transition Correctness

### Overview
Fix the QR-011 violation where `notificationSent: true` is written to the DB before the notification actually sends. Also add structured context (`orgId`, `provider`) to outer `.catch()` handlers.

**Trade-off acknowledged**: The new flow sets `notificationSent: false` in the DB, fires the notification, then updates to `true`. If the process crashes AFTER the notification sends but BEFORE the DB update, the row stays `notificationSent: false` permanently (false negative). This is a better trade-off than the current false positive (`notificationSent: true` when notification never sent) because:
- False negatives are detectable (query for `notificationSent: false` older than 5 minutes)
- False positives create invisible audit gaps

### Implementation:

#### 1. Move `notificationSent` to after notification confirmation
**File**: `apps/api/src/modules/integrations/integrations.service.ts`
**Lines**: 372-406 (healthy→unhealthy transition) and 407-438 (unhealthy→healthy transition)

Restructure the healthy→unhealthy flow:

```typescript
if (wasHealthy === true && !healthy) {
  log.info({ orgId, provider: providerName, transition: 'healthy→unhealthy' }, 'Integration health transition detected');
  const db = getDb();
  const transitionResult = await db.insert(integrationHealthTransitions).values({
    orgId,
    provider: providerName,
    fromHealthy: true,
    toHealthy: false,
    trigger: previousHealthOverride !== undefined ? 'manual' : 'automatic',
    notificationSent: false,
  }).returning({ id: integrationHealthTransitions.id })
    .catch((err) => {
      log.error({ error: String(err), orgId, provider: providerName }, 'Failed to write health transition log');
      return [] as { id: string }[];
    });
  const transitionId = transitionResult[0]?.id ?? null;

  void Promise.resolve().then(async () => {
    const affectedRuleCount = await this.countAffectedRules(orgId, providerName);
    await this.notificationsService.notify({
      orgId,
      category: 'integration_issues',
      title: `${displayName} disconnected`,
      body: `Your ${displayName} integration needs reconnection. ${affectedRuleCount} rule${affectedRuleCount !== 1 ? 's' : ''} affected.`,
      actionUrl: '/integrations',
      resourceType: 'integration',
      resourceId: `${orgId}:${providerName}`,
      severity: 'warning',
      recipients: await this.recipientResolver.resolve(orgId, 'integration_issues'),
      emailTemplateId: 'integration-issue',
      emailSubject: `${displayName} needs reconnection`,
      emailData: {
        providerName: displayName,
        reason: `Your ${displayName} access token has expired or been revoked. Rules depending on ${displayName} data will not execute until reconnected.`,
        affectedRuleCount,
        appUrl: appConfig.frontendUrl,
      },
      suppressionKey: `integration-issue:${orgId}:${providerName}`,
      suppressionWindowMs: 3_600_000,
    });
    if (transitionId) {
      await db.update(integrationHealthTransitions)
        .set({ notificationSent: true })
        .where(eq(integrationHealthTransitions.id, transitionId))
        .catch((err) => log.error({ error: String(err), orgId, provider: providerName }, 'Failed to mark transition notification sent'));
    }
  }).catch((error) => log.error({ error: String(error), orgId, provider: providerName }, 'Integration issue notification pipeline error'));
}
```

Apply the same pattern to the unhealthy→healthy transition (lines 407-438).

#### 2. The `notify()` call is now `await`ed
In the restructured code above, `await this.notificationsService.notify(...)` ensures rejections propagate to the outer `.catch()`. This fixes the floating promise issue at lines 385 and 418.

#### 3. Structured context already included in outer `.catch()`
The restructured code above includes `{ orgId, provider: providerName }` in the outer `.catch()` log call.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `integrations.service.spec.ts`: Mock `notify()` to reject → verify `notificationSent` remains `false` in DB
- `integrations.service.spec.ts`: Mock `notify()` to resolve → verify `notificationSent` updated to `true`
- `integrations.service.spec.ts`: Verify outer `.catch()` log includes `orgId` and `provider`
- `integrations.service.spec.ts`: Mock DB insert to fail → verify notification still fires (graceful degradation)

#### Integration Tests:
- `integrations.e2e-spec.ts`: Trigger healthy→unhealthy transition → verify transition record has `notificationSent: false` initially, then `true` after notification sends

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/api test` passes
- [ ] TypeScript compiles without errors
- [ ] `notificationSent` column never set to `true` before notification confirmation

#### Manual Verification:
- [ ] Disconnect an integration → verify transition row shows `notificationSent: false` until notification delivers
- [ ] Check logs → outer `.catch()` includes orgId and provider context

---

## Phase 3: Notification Delivery Observability

### Overview
Promote delivery log write failures from log-only to tracked metrics. Add a `deliveryLogFailures` counter to the processor health endpoint. Emit throttled `system.degraded` event when failures persist >5 minutes. Emit `system.recovered` when writes resume.

### Implementation:

#### 1. Add EventEmitter2 injection to NotificationTriggerProcessor
**File**: `apps/api/src/modules/notifications/notification-trigger.processor.ts`
**Lines**: 168-175 (constructor)

Add `EventEmitter2` to the constructor:

```typescript
import { EventEmitter2 } from '@nestjs/event-emitter';

constructor(
  private readonly notificationsService: NotificationsService,
  private readonly recipientResolver: RecipientResolver,
  private readonly suppressionService: SuppressionService,
  private readonly heartbeat: ProcessorHeartbeatService,
  private readonly eventEmitter: EventEmitter2,
)
```

#### 2. Add failure counter and health tracking to ProcessorHeartbeatService
**File**: `apps/api/src/modules/notifications/processor-heartbeat.service.ts`

Add methods for delivery log failure tracking:

```typescript
async incrementDeliveryLogFailures(orgId: string): Promise<void> {
  if (!this.redis) return;
  const key = `metrics:delivery-log-failures:${orgId}`;
  await this.redis.incr(key).catch(() => void 0);
  await this.redis.expire(key, 86400).catch(() => void 0);
}

async getDeliveryLogFailures(orgId: string): Promise<number> {
  if (!this.redis) return 0;
  const val = await this.redis.get(`metrics:delivery-log-failures:${orgId}`).catch(() => null);
  if (!val) return 0;
  const parsed = parseInt(val, 10);
  return Number.isNaN(parsed) ? 0 : Math.min(parsed, 100_000);
}

async markDeliveryLogHealthy(orgId: string): Promise<void> {
  if (!this.redis) return;
  await this.redis.set(
    `metrics:delivery-log-last-success:${orgId}`,
    Date.now().toString(),
    'EX',
    86400,
  ).catch(() => void 0);
}

async getDeliveryLogLastSuccess(orgId: string): Promise<number | null> {
  if (!this.redis) return null;
  const val = await this.redis.get(`metrics:delivery-log-last-success:${orgId}`).catch(() => null);
  if (!val) return null;
  const parsed = parseInt(val, 10);
  return Number.isNaN(parsed) ? null : parsed;
}
```

Note: `getDeliveryLogFailures` uses `Number.isNaN` check and clamps to 100,000 max to satisfy QR-003 (no raw parseInt without validation).

#### 3. Add degradation throttle tracking
**File**: `apps/api/src/modules/notifications/notification-trigger.processor.ts`

Add an in-memory throttle map (per-org) to prevent event flooding:

```typescript
private readonly degradationThrottleMap = new Map<string, number>();

private shouldEmitDegradation(orgId: string): boolean {
  const lastEmitted = this.degradationThrottleMap.get(orgId) ?? 0;
  if (Date.now() - lastEmitted < DEGRADATION_THROTTLE_MS) return false;
  this.degradationThrottleMap.set(orgId, Date.now());
  return true;
}
```

#### 4. Update delivery log write `.catch()` handlers with metrics + throttled alerting
**File**: `apps/api/src/modules/notifications/notification-trigger.processor.ts`
**Lines**: 625, 641, 683

Replace each `.catch()` handler. Example for line 625:

```typescript
await db.insert(notificationDeliveryLog).values({...})
  .then(() => {
    this.heartbeat.markDeliveryLogHealthy(payload.orgId).catch(() => void 0);
  })
  .catch((logErr) => {
    logger.error({ error: String(logErr), orgId: payload.orgId }, 'Failed to write notification delivery log');
    this.heartbeat.incrementDeliveryLogFailures(payload.orgId).catch(() => void 0);
    this.heartbeat.getDeliveryLogLastSuccess(payload.orgId)
      .then((lastSuccess) => {
        if (lastSuccess && Date.now() - lastSuccess > DELIVERY_LOG_DEGRADATION_THRESHOLD_MS) {
          if (this.shouldEmitDegradation(payload.orgId)) {
            this.eventEmitter.emit('system.degraded', {
              orgId: payload.orgId,
              type: 'notification-delivery-log',
              message: 'Audit logging temporarily interrupted — delivery records may have gaps',
            });
          }
        }
      })
      .catch(() => void 0);
  });
```

Key fixes from review findings:
- Uses `type` (not `component`) to match `SystemAlertListener.handleDegraded()` payload contract
- Uses `.then()` chain (not `async` catch) to avoid unhandled rejection risk from sync throws
- Throttled via `shouldEmitDegradation()` to prevent event flooding during sustained outage
- All inner promises have `.catch(() => void 0)` terminal handlers

#### 5. Add `TITLE_MAP` entry for the new degradation type
**File**: `apps/api/src/modules/notifications/system-alert.listener.ts`
**Line**: 11-18 (`TITLE_MAP`)

Add entry:
```typescript
'notification-delivery-log': 'Notification audit logging interrupted',
```

#### 6. Emit `system.recovered` when delivery log writes resume
**File**: `apps/api/src/modules/notifications/notification-trigger.processor.ts`

In the success `.then()` handler, check if we were previously degraded and emit recovery:

```typescript
.then(() => {
  this.heartbeat.markDeliveryLogHealthy(payload.orgId).catch(() => void 0);
  if (this.degradationThrottleMap.has(payload.orgId)) {
    this.degradationThrottleMap.delete(payload.orgId);
    this.eventEmitter.emit('system.recovered', {
      orgId: payload.orgId,
      type: 'notification-delivery-log-recovered',
    });
  }
})
```

Add `RECOVERY_TITLE_MAP` and `RECOVERY_BODY_MAP` entries in `system-alert.listener.ts`:
```typescript
'notification-delivery-log-recovered': 'Notification audit logging restored',
// body:
'notification-delivery-log-recovered': 'Delivery record logging is operating normally. All notifications are being tracked correctly.',
```

#### 7. Expose failure count in processor-health endpoint
**File**: `apps/api/src/modules/notifications/notifications.controller.ts`
**Location**: `getProcessorHealth()` endpoint (line 359)

Add `@Req()` parameter and `deliveryLogFailures` to the response:

```typescript
@Get('processor-health')
async getProcessorHealth(@Req() req: AuthenticatedRequest) {
  const raw = await this.heartbeatService.getHealth();
  const deliveryLogFailures = await this.heartbeatService.getDeliveryLogFailures(req.user.orgId);
  const result: Record<string, { status: 'healthy' | 'stale'; lastBeatAt: string | null }> = {};
  for (const [name, entry] of Object.entries(raw)) {
    result[name] = {
      status: entry.stale ? 'stale' : 'healthy',
      lastBeatAt: entry.lastBeat ? new Date(entry.lastBeat).toISOString() : null,
    };
  }
  return { processors: result, deliveryLogFailures };
}
```

Note: Uses `req.user.orgId` (not `req.org.id`) to match the codebase convention. The response shape changes from a flat Record to `{ processors: Record<...>, deliveryLogFailures: number }`. The frontend `ProcessorHealth` type in `delivery-confidence.tsx` must be updated accordingly (addressed in Phase 6).

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `processor-heartbeat.service.spec.ts`: `incrementDeliveryLogFailures` → verify Redis INCR called
- `processor-heartbeat.service.spec.ts`: `getDeliveryLogFailures` with corrupt value → verify returns 0
- `processor-heartbeat.service.spec.ts`: `getDeliveryLogFailures` with value > 100000 → verify clamped
- `notification-trigger.processor.spec.ts`: Delivery log write failure → verify counter incremented
- `notification-trigger.processor.spec.ts`: Gap >5 minutes → verify `system.degraded` event emitted with `type: 'notification-delivery-log'`
- `notification-trigger.processor.spec.ts`: Two failures within 60s from same org → verify only ONE `system.degraded` emitted (throttle works)
- `notification-trigger.processor.spec.ts`: Success after degradation → verify `system.recovered` emitted
- `notification-trigger.processor.spec.ts`: Success without prior degradation → verify NO `system.recovered` emitted

#### Integration Tests:
- `notifications.e2e-spec.ts`: Call `processor-health` endpoint → verify response includes `deliveryLogFailures` number and `processors` object

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/api test` passes
- [ ] TypeScript compiles without errors
- [ ] Processor health endpoint returns `{ processors: {...}, deliveryLogFailures: number }`

#### Manual Verification:
- [ ] Trigger a notification → delivery log writes succeed → counter stays at 0
- [ ] Simulate DB failure on delivery log write → counter increments → after 5 min gap, system alert fires (throttled to once per 60s)
- [ ] Delivery log writes resume → `system.recovered` event fires → recovery notification sent

---

## Phase 4: Tiered Progress Stall Escalation

### Overview
Replace the single 15-second stall threshold with a three-tier escalation system. The progress bar visually transitions through ambient → warning → error states. All animations respect `prefers-reduced-motion`. All state changes are announced to screen readers via `aria-live`.

### Implementation:

#### 1. Add tiered stall detection to polling hook
**File**: `apps/web/src/hooks/use-pr-scan-polling.ts`
**Lines**: 126-131

Add named constants at the top of the file:
```typescript
const STALL_TIER_SLOW_MS = 10_000;
const STALL_TIER_STALLED_MS = 20_000;
const STALL_TIER_STUCK_MS = 45_000;
```

Replace the binary `stalled` state with a tiered `stallLevel`:

```typescript
const [stallLevel, setStallLevel] = useState<'none' | 'slow' | 'stalled' | 'stuck'>('none');

// Backward compat: derive stalled boolean for existing consumers
const stalled = stallLevel !== 'none';

// In the poll handler, replace lines 126-131:
if (s.progress.scanned !== lastProgressRef.current.scanned) {
  lastProgressRef.current = { scanned: s.progress.scanned, at: Date.now() };
  setStallLevel('none');
} else {
  const stallDuration = Date.now() - lastProgressRef.current.at;
  if (stallDuration > STALL_TIER_STUCK_MS) setStallLevel('stuck');
  else if (stallDuration > STALL_TIER_STALLED_MS) setStallLevel('stalled');
  else if (stallDuration > STALL_TIER_SLOW_MS) setStallLevel('slow');
  else setStallLevel('none');
}

// Check backend progressStale flag:
if (s.progress?.progressStale) {
  setStallLevel((prev) => prev === 'none' ? 'slow' : prev);
}
```

Export both `stalled` (boolean, backward compat) and `stallLevel` (enum) from the hook's return value. Update the hook's return type interface to include `stallLevel`.

#### 2. Update scan-reveal progress bar with visual states
**File**: `apps/web/src/components/pr-health/scan-reveal.tsx`
**Lines**: 139-160

The component already has `const shouldReduceMotion = useReducedMotion()` at line 40. Use it to gate pulse animations:

```tsx
<div
  className={cn(
    "h-1 rounded-full overflow-hidden transition-colors duration-300",
    stallLevel === 'stuck' && "bg-danger/10",
    stallLevel === 'stalled' && "bg-warning/10",
    (stallLevel === 'slow' || stallLevel === 'none') && "bg-surface-tertiary",
  )}
  role="progressbar"
  aria-valuenow={Math.round(Math.min(progressPct, 90))}
  aria-valuemin={0}
  aria-valuemax={100}
  aria-valuetext={
    progressStale ? `Progress reporting degraded, approximately ${Math.round(progressPct)}%` :
    stallLevel === 'stuck' ? `Stalled at ${Math.round(progressPct)}%` :
    stallLevel === 'stalled' ? `Slow progress at ${Math.round(progressPct)}%` :
    `${Math.round(Math.min(progressPct, 90))}% complete`
  }
>
  <motion.div
    className={cn(
      "h-full rounded-full",
      stallLevel === 'stuck' && "bg-danger/80",
      stallLevel === 'stalled' && "bg-gradient-to-r from-warning/80 to-warning/60",
      (stallLevel === 'slow' || stallLevel === 'none') && "bg-accent",
    )}
    animate={{
      width: `${Math.min(progressPct, 90)}%`,
      ...(stallLevel === 'stalled' && !shouldReduceMotion && { opacity: [1, 0.6, 1] }),
    }}
    transition={
      stallLevel === 'stalled' && !shouldReduceMotion
        ? { opacity: { duration: 2, repeat: Infinity } }
        : { duration: 0.5, ease: 'linear' }
    }
  />
</div>
```

#### 3. Add tiered status messages with aria-live
**File**: `apps/web/src/components/pr-health/scan-reveal.tsx`
**Lines**: 156-160 (replace stalled message)

Wrap in a persistent `aria-live` container so screen readers announce transitions:

```tsx
<div aria-live="polite" aria-atomic="true" className="min-h-[20px] mt-1">
  {stallLevel === 'slow' && (
    <p className="text-xs text-content-tertiary">Processing...</p>
  )}
  {stallLevel === 'stalled' && (
    <p className="text-xs text-warning">Taking longer than usual</p>
  )}
  {stallLevel === 'stuck' && (
    <motion.div
      initial={shouldReduceMotion ? false : { opacity: 0, y: -4 }}
      animate={{ opacity: 1, y: 0 }}
      className="flex items-center gap-2"
    >
      <div className="w-1.5 h-1.5 rounded-full bg-danger" />
      <span className="text-xs text-danger">Scan appears stuck</span>
      <button
        ref={retryButtonRef}
        onClick={handleRetry}
        disabled={retrying}
        className="text-xs text-accent hover:text-accent/80 font-medium ml-auto disabled:opacity-50"
      >
        {retrying ? 'Retrying...' : 'Retry scan'}
      </button>
    </motion.div>
  )}
</div>
```

Add retry handler with loading state and focus management:

```typescript
const [retrying, setRetrying] = useState(false);
const progressBarRef = useRef<HTMLDivElement>(null);

const handleRetry = () => {
  setRetrying(true);
  polling.start(repo);
  // Focus moves to progress bar container after state resets
  requestAnimationFrame(() => {
    progressBarRef.current?.focus();
    setRetrying(false);
  });
};
```

#### 4. Add "Check results" button to connection-lost error state
**File**: `apps/web/src/components/pr-health/scan-reveal.tsx`
**Location**: Error display section (lines 94-113)

Add a secondary action alongside "Rescan all" for the connection-lost case, with loading state:

```tsx
const [checking, setChecking] = useState(false);

// In the error display:
{polling.error?.includes('Connection lost') && (
  <button
    onClick={async () => {
      setChecking(true);
      await polling.checkOnce();
      setChecking(false);
    }}
    disabled={checking}
    className="text-xs text-accent hover:text-accent/80 font-medium disabled:opacity-50"
  >
    {checking ? 'Checking...' : 'Check if results are ready'}
  </button>
)}
```

Add `checkOnce` method to `use-pr-scan-polling.ts` — a single fetch of scan status without restarting the scan. Note: `apiClient.getPrScanStatus()` takes no arguments:

```typescript
const checkOnce = useCallback(async () => {
  try {
    const s = await apiClient.getPrScanStatus();
    if (s?.status === 'completed' && s.result) {
      setResult(s.result);
      setRunning(false);
      setError(null);
      onCompleteRef.current?.(s.result);
    } else if (s?.status === 'running') {
      setError('Scan is still running — results will appear when complete.');
    }
  } catch (err) {
    console.error('checkOnce failed:', err);
  }
}, []);
```

Note: `catch` logs to console (not swallowed silently) to comply with QR-009 spirit for frontend code. Also handles the "still running" middle state.

#### 5. Browser sleep recovery
**File**: `apps/web/src/hooks/use-pr-scan-polling.ts`
**Location**: Visibility change handler (lines 74-87)

On visibility resume, check elapsed time against BOTH timeout thresholds (analyzing and non-analyzing). Augment the existing handler rather than replacing it:

```typescript
if (document.visibilityState === 'visible' && runningRef.current) {
  const elapsed = Date.now() - startTimeRef.current;
  const isAnalyzing = phaseRef.current === 'analyzing';
  const timeout = options.hardTimeoutMs ?? (isAnalyzing ? 90_000 : 45_000);
  if (elapsed > timeout) {
    setError('Scan timed out while this tab was inactive. Check if results are ready or start a new scan.');
    setRunning(false);
    return;
  }
  // Reset stall timer to avoid false stall detection after resume
  lastProgressRef.current = { ...lastProgressRef.current, at: Date.now() };
  setStallLevel('none');
  // Existing re-sync behavior continues below...
}
```

Timeout message is definitive (not "may have") and offers two clear next actions.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `use-pr-scan-polling.test.ts`: Simulate 10s no progress → verify `stallLevel === 'slow'`
- `use-pr-scan-polling.test.ts`: Simulate 20s no progress → verify `stallLevel === 'stalled'`
- `use-pr-scan-polling.test.ts`: Simulate 45s no progress → verify `stallLevel === 'stuck'`
- `use-pr-scan-polling.test.ts`: Progress resumes → verify `stallLevel` resets to `'none'`
- `use-pr-scan-polling.test.ts`: `progressStale: true` in response → verify at least `'slow'`
- `use-pr-scan-polling.test.ts`: `checkOnce` with completed result → verify sets result and clears error
- `use-pr-scan-polling.test.ts`: `checkOnce` with "running" result → verify shows "still running" message
- `use-pr-scan-polling.test.ts`: `checkOnce` failure → verify logs to console (not swallowed)
- `use-pr-scan-polling.test.ts`: Browser sleep > analyzing timeout (90s) → verify error set
- `use-pr-scan-polling.test.ts`: Browser sleep > non-analyzing timeout (45s) → verify error set
- `use-pr-scan-polling.test.ts`: Backward compat → verify `stalled` boolean derived from `stallLevel`

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/web lint` passes
- [ ] `pnpm --filter @tinyops/web typecheck` passes
- [ ] Hook unit tests pass for all stall tiers

#### Manual Verification:
- [ ] Start scan → observe smooth blue progress bar
- [ ] Simulate slow backend → bar shows "Processing..." at 10s, pulses amber at 20s (if reduced motion disabled), turns red at 45s with retry button
- [ ] Click "Retry scan" from stuck state → button shows "Retrying...", new scan starts, focus moves to progress bar
- [ ] Put browser to sleep mid-scan for >90s → on resume shows definitive timeout message with "Check results"
- [ ] With `prefers-reduced-motion: reduce` → no pulsing animation, static amber bar instead
- [ ] Screen reader: navigate to progress bar during stall → hear "Slow progress at X%" or "Stalled at X%"

---

## Phase 5: Background Task Retry + Scan Recovery

### Overview
Add retry action to failed tasks in the BackgroundTaskTray (with max retry limit). Add "ghost scan" recovery prompt (with accurate language). Add stale data indicator with entrance animation.

### Implementation:

#### 1. Add retry action to failed tasks
**File**: `apps/web/src/components/dashboard/background-task-tray.tsx`
**Location**: Failed task rendering section (inside `TaskItem`, after the status icon section)

Add `failureReason`, `onRetry`, and `retryCount` to the BackgroundTask type in the context:

```typescript
interface BackgroundTask {
  // ... existing fields
  failureReason?: string;
  onRetry?: () => void;
  retryCount?: number;
}

const MAX_TASK_RETRIES = 3;
```

Render retry button for failed tasks with guardrails:

```tsx
{task.status === 'failed' && (
  <div className="flex flex-col gap-1 mt-1 sm:flex-row sm:items-center sm:gap-2">
    <p className="text-2xs text-danger flex-1 truncate">
      {task.failureReason ?? 'Operation failed'}
    </p>
    {task.onRetry && (task.retryCount ?? 0) < MAX_TASK_RETRIES && (
      <button
        onClick={() => task.onRetry?.()}
        className="text-2xs text-accent hover:text-accent/80 font-medium shrink-0 py-1 px-2 -mx-1"
      >
        Retry
      </button>
    )}
    {(task.retryCount ?? 0) >= MAX_TASK_RETRIES && (
      <span className="text-2xs text-content-tertiary">Max retries reached</span>
    )}
  </div>
)}
```

Note: On mobile (narrow viewport), failure reason and retry stack vertically (`flex-col`). Retry button has extra padding for 44px touch target. After 3 retries, shows "Max retries reached" instead of button.

#### 2. Ghost scan recovery prompt (accurate language)
**File**: `apps/web/src/components/pr-health/scan-reveal.tsx`
**Location**: Before the main scan UI, check for interrupted state

Add `RefreshCw` to the lucide-react import statement.

Before showing the recovery prompt, perform a single status check to avoid showing it for a still-running scan:

```tsx
const [recoveryChecked, setRecoveryChecked] = useState(false);

useEffect(() => {
  if (polling.interrupted && polling.lastSnapshot && !recoveryChecked) {
    apiClient.getPrScanStatus().then((s) => {
      if (s?.status === 'running') {
        // Scan is actually still running — reconnect to it
        polling.reconnect();
      }
      setRecoveryChecked(true);
    }).catch(() => setRecoveryChecked(true));
  }
}, [polling.interrupted, polling.lastSnapshot, recoveryChecked]);

// Render only after check confirms scan is NOT running:
{polling.interrupted && polling.lastSnapshot && recoveryChecked && (
  <motion.div
    initial={shouldReduceMotion ? false : { opacity: 0 }}
    animate={{ opacity: 1 }}
    className="rounded-xl border border-edge/50 bg-surface-secondary/50 p-5 text-center space-y-3"
  >
    <div className="w-10 h-10 rounded-xl bg-warning/10 flex items-center justify-center mx-auto">
      <RefreshCw className="w-5 h-5 text-warning" />
    </div>
    <div>
      <p className="text-sm font-medium text-content-primary">Previous scan was interrupted</p>
      <p className="text-xs text-content-tertiary mt-1">
        Got to {polling.lastSnapshot.scanned}/{polling.lastSnapshot.total} PRs before losing connection.
        A new scan will start from the beginning.
      </p>
    </div>
    <div className="flex gap-3 justify-center">
      <Button size="sm" onClick={() => polling.start(repo)}>
        Start new scan
      </Button>
      <Button size="sm" variant="ghost" onClick={() => polling.dismissInterrupted()}>
        Dismiss
      </Button>
    </div>
  </motion.div>
)}
```

Key fixes from reviews:
- Button says "Start new scan" (not "Resume scan") — honest about behavior
- Copy clarifies "A new scan will start from the beginning"
- Checks if scan is still running before showing prompt (avoids race condition)
- Uses `shouldReduceMotion` for entrance animation

Add `dismissInterrupted` and `reconnect` to the polling hook:

```typescript
const dismissInterrupted = useCallback(() => {
  clearScanSnapshot('prScan', orgIdRef.current ?? '');
  setInterrupted(false);
}, []);

const reconnect = useCallback(() => {
  setInterrupted(false);
  setRunning(true);
  // Resume polling the existing scan
  timerRef.current = setTimeout(poll, getPollInterval(0));
}, []);
```

#### 3. Stale data indicator (with entrance animation)
**File**: `apps/web/src/components/pr-health/scan-reveal.tsx` (or the parent dashboard component that shows the health score)
**Location**: Near the "Last scanned: X ago" text

When the last successful scan is >24 hours old, show with motion entrance to match plan's motion language:

```tsx
{isStaleData && (
  <motion.div
    initial={shouldReduceMotion ? false : { opacity: 0, y: -4 }}
    animate={{ opacity: 1, y: 0 }}
    className="flex items-center gap-2 px-3 py-2 rounded-lg bg-warning/5 border border-warning/10"
  >
    <AlertTriangle className="w-3.5 h-3.5 text-warning shrink-0" />
    <span className="text-xs text-content-secondary">Your health score may be outdated</span>
    <button
      onClick={() => polling.start(repo)}
      className="text-xs text-accent hover:text-accent/80 font-medium ml-auto"
    >
      Refresh now
    </button>
  </motion.div>
)}
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `background-task-tray.test.tsx`: Render failed task with `onRetry` → verify retry button shown
- `background-task-tray.test.tsx`: Click retry button → verify `onRetry` callback called
- `background-task-tray.test.tsx`: Failed task without `onRetry` → verify no retry button
- `background-task-tray.test.tsx`: `retryCount >= 3` → verify "Max retries reached" shown instead of button
- `scan-reveal.test.tsx`: `interrupted: true` with snapshot + scan NOT running → verify recovery prompt rendered
- `scan-reveal.test.tsx`: `interrupted: true` with snapshot + scan IS running → verify reconnects (no prompt)
- `scan-reveal.test.tsx`: Click "Start new scan" → verify `polling.start` called
- `scan-reveal.test.tsx`: Click "Dismiss" → verify `dismissInterrupted` called and snapshot cleared

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/web lint` passes
- [ ] `pnpm --filter @tinyops/web typecheck` passes
- [ ] Component tests pass

#### Manual Verification:
- [ ] Trigger a background task failure → see retry button in tray → click → task restarts
- [ ] Retry 3 times → after 3rd failure, see "Max retries reached" instead of button
- [ ] Start scan, close browser tab mid-scan → reopen → see "Previous scan was interrupted" prompt with "Start new scan" button
- [ ] With no scan for 24h+ → see animated amber "Your health score may be outdated" banner
- [ ] On mobile viewport → retry button stacks below failure reason, still tappable

---

## Phase 6: Notification Delivery Failure Surfacing

### Overview
Surface notification delivery failures in the UI using existing polling endpoints. Add an amber indicator to NotificationCenter when send rate drops. Add "Recent failures" section to DeliveryConfidence. Update frontend `ProcessorHealth` type to match new backend response shape.

### Implementation:

#### 1. Update frontend ProcessorHealth type
**File**: `apps/web/src/components/notifications/delivery-confidence.tsx` (and/or shared types)
**Location**: The `ProcessorHealth` type definition

Update to match the new backend response from Phase 3, Step 7:

```typescript
interface ProcessorHealthResponse {
  processors: Record<string, { status: 'healthy' | 'stale'; lastBeatAt: string | null }>;
  deliveryLogFailures: number;
}
```

Update `api-client.ts` (`getProcessorHealth` return type) to match.

#### 2. Add delivery health status to notification polling
**File**: `apps/web/src/hooks/use-notifications.ts`
**Location**: Add a secondary poll for delivery stats

Add named constant and low-frequency check:

```typescript
const DELIVERY_HEALTH_POLL_INTERVAL_MS = 60_000;
const DELIVERY_DEGRADED_THRESHOLD_PERCENT = 90;

const [deliveryHealth, setDeliveryHealth] = useState<'healthy' | 'degraded' | 'unknown'>('unknown');

// In a separate useEffect with 60s interval:
useEffect(() => {
  let timer: ReturnType<typeof setInterval>;
  const check = async () => {
    try {
      const stats = await apiClient.getDeliveryStats();
      setDeliveryHealth(
        stats.sendRate < DELIVERY_DEGRADED_THRESHOLD_PERCENT ? 'degraded' : 'healthy'
      );
    } catch {
      // Don't change state on fetch failure — keep last known
    }
  };
  check();
  timer = setInterval(check, DELIVERY_HEALTH_POLL_INTERVAL_MS);
  return () => clearInterval(timer);
}, []);
```

Export `deliveryHealth` from the hook for use by NotificationCenter.

#### 3. Add amber indicator to NotificationCenter (NOT infinitely pulsing)
**File**: `apps/web/src/components/notifications/notification-center.tsx`
**Location**: Near the bell icon/badge area (lines 241-255)

Add `Link` import from `next/link`. When delivery health is degraded, show a static amber indicator (not `animate-pulse` which violates WCAG 2.2.2 for indefinite animation):

```tsx
{deliveryHealth === 'degraded' && (
  <Link
    href="/settings/notifications"
    className="absolute -left-1 -bottom-1 flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-warning/10 border border-warning/20 min-h-[28px]"
    aria-label="Notification delivery issues — click to view details"
  >
    <div className="w-1.5 h-1.5 rounded-full bg-warning" />
    <span className="text-2xs text-warning font-medium">Issues</span>
  </Link>
)}
```

The pill disappears automatically when `deliveryHealth` returns to `'healthy'` (explicit "return to healthy" behavior — no separate "resolved" UI needed since the polling interval is 60s).

On mobile, ensure min-height of 28px for tap target (below 44px ideal, but the bell icon area itself is the main interaction target — the pill is a supplementary signal). The entire bell button area should remain the primary touch target.

#### 4. Add "Recent failures" section to DeliveryConfidence with empty state
**File**: `apps/web/src/components/notifications/delivery-confidence.tsx`
**Location**: Inside the expanded section (after the processor health grid)

Fetch recent failed delivery log entries and show them. Include both empty and populated states:

```tsx
{expanded && (
  <div className="pt-2 border-t border-edge space-y-1.5">
    <span className="text-2xs text-content-tertiary font-medium">Recent deliveries</span>
    {recentFailures.length === 0 ? (
      <div className="flex items-center gap-2 text-xs text-emerald-400">
        <CheckCircle2 className="w-3.5 h-3.5" />
        <span>All notifications delivered successfully</span>
      </div>
    ) : (
      <>
        {recentFailures.slice(0, 3).map((f) => (
          <div key={f.id} className="flex items-center gap-2 text-xs">
            <div className="w-1.5 h-1.5 rounded-full bg-danger" />
            <span className="text-content-secondary truncate flex-1">{f.title}</span>
            <span className="text-content-tertiary text-2xs">{formatRelativeTime(f.createdAt)}</span>
          </div>
        ))}
        {recentFailures.length > 3 && (
          <Link href="/settings/notifications" className="text-2xs text-accent hover:text-accent/80">
            View all {recentFailures.length} failures
          </Link>
        )}
      </>
    )}
  </div>
)}
```

Fetch failures from the existing delivery-log endpoint with `status=failed` filter.

#### 5. Add "metric may be incomplete" disclaimer (keyboard accessible)
**File**: `apps/web/src/components/notifications/delivery-confidence.tsx`
**Location**: Near the send rate percentage display

When the processor health response includes `deliveryLogFailures > 0`:

```tsx
{processorHealth?.deliveryLogFailures > 0 && (
  <Tooltip content="Notifications were still sent — only the delivery record could not be saved. Your actual notifications are unaffected.">
    <button className="inline-flex" aria-label="Delivery metric disclaimer">
      <AlertCircle className="w-3.5 h-3.5 text-content-secondary cursor-help" />
    </button>
  </Tooltip>
)}
```

Key fixes:
- Tooltip wraps a `<button>` (keyboard accessible via focus, not just hover)
- Icon uses `text-content-secondary` (better contrast than `text-content-tertiary`)
- Icon size bumped to `w-3.5 h-3.5` for visibility
- Copy clarifies that notifications WERE sent — only logging failed (prevents trust erosion)

#### 6. Resolution context on Settings > Notifications page
When user arrives at `/settings/notifications` from the amber pill, the `NotificationHealthWidget` (Phase 7) is at the top of the page. Add a brief contextual explanation within it:

```tsx
{deliveryLogFailures > 0 && (
  <div className="rounded-lg bg-warning/5 border border-warning/10 p-3 text-xs text-content-secondary">
    <p className="font-medium text-content-primary">What this means</p>
    <p className="mt-1">
      Some notification delivery records could not be saved. Your notifications are still being sent —
      only the tracking records were affected. This usually resolves automatically.
    </p>
  </div>
)}
```

This closes the "dead-end" gap identified in the consumer review — users who follow the pill find an explanation and understand no action is needed.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `notification-center.test.tsx`: `deliveryHealth === 'degraded'` → verify amber indicator rendered with correct aria-label
- `notification-center.test.tsx`: `deliveryHealth === 'healthy'` → verify no indicator (explicit "return to healthy")
- `delivery-confidence.test.tsx`: Recent failures present → verify list rendered with "View all" link if >3
- `delivery-confidence.test.tsx`: Zero recent failures → verify "All notifications delivered successfully" shown
- `delivery-confidence.test.tsx`: `deliveryLogFailures > 0` → verify disclaimer button rendered and focusable

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/web lint` passes
- [ ] `pnpm --filter @tinyops/web typecheck` passes
- [ ] Component tests pass
- [ ] `Link` imported from `next/link` in notification-center.tsx

#### Manual Verification:
- [ ] With healthy notification pipeline → no amber indicator on bell icon
- [ ] Simulate failed deliveries (send rate <90%) → amber indicator appears → clicking navigates to /settings/notifications
- [ ] At /settings/notifications → see "What this means" explanation
- [ ] Expand delivery confidence widget → see "All notifications delivered successfully" when healthy
- [ ] Expand with failures → see list with "View all" link
- [ ] With `deliveryLogFailures > 0` → tab to disclaimer icon → tooltip shows
- [ ] Delivery issues resolve → next 60s poll → indicator disappears automatically

---

## Phase 7: System Health Visualization

### Overview
Add a "Scan Pulse" ambient indicator to the HealthScoreGauge. Add an audit gap indicator component. Add a system health widget reusing the existing `UptimeBarIncident` component from integrations.

### Implementation:

#### 1. Scan Pulse ring on HealthScoreGauge
**File**: `apps/web/src/components/pr-health/health-score-gauge.tsx`
**Location**: Inside the SVG, after the main arc circle (after line 97)

The component already has `const shouldReduceMotion = useReducedMotion()` at line 31. Use `scale` transform instead of animating SVG `r` attribute (avoids layout recalculation, stays on GPU compositor):

```tsx
{scanInProgress && !shouldReduceMotion && (
  <motion.circle
    cx={cx}
    cy={cy}
    r={radius + 6}
    fill="none"
    stroke={
      stallLevel === 'stuck' ? 'rgb(var(--danger))' :
      stallLevel === 'stalled' ? 'rgb(var(--warning))' :
      'rgb(var(--accent-base))'
    }
    strokeWidth={1}
    style={{ transformOrigin: `${cx}px ${cy}px` }}
    initial={{ opacity: 0.4, scale: 1 }}
    animate={{
      scale: [1, 1.15, 1],
      opacity: [0.4, 0.15, 0.4],
    }}
    transition={{
      duration: stallLevel === 'stalled' ? 4 : 2.5,
      repeat: Infinity,
      ease: "easeInOut",
    }}
  />
)}
{scanInProgress && shouldReduceMotion && (
  <circle
    cx={cx}
    cy={cy}
    r={radius + 6}
    fill="none"
    stroke={
      stallLevel === 'stuck' ? 'rgb(var(--danger))' :
      stallLevel === 'stalled' ? 'rgb(var(--warning))' :
      'rgb(var(--accent-base))'
    }
    strokeWidth={1}
    opacity={0.3}
  />
)}
{scanFailed && (
  <g>
    <circle cx={cx + radius - 4} cy={cy - radius + 4} r={4} fill="rgb(var(--danger))" />
    <title>Last scan incomplete</title>
  </g>
)}
```

When reduced motion is preferred, show a static ring (no animation) as a simple indicator. Props to add: `scanInProgress?: boolean`, `stallLevel?: 'none' | 'slow' | 'stalled' | 'stuck'`, `scanFailed?: boolean`.

#### 2. Audit gap marker component
**File**: `apps/web/src/components/notifications/audit-gap-marker.tsx` (new file)

Import `formatDuration` from the correct path (`@/lib/format-duration`) and compute ms from the two dates:

```tsx
import { formatDuration } from '@/lib/format-duration';

interface AuditGapMarkerProps {
  gapStart: string;
  gapEnd: string;
  possibleReason?: string;
}

export function AuditGapMarker({ gapStart, gapEnd, possibleReason }: AuditGapMarkerProps) {
  const gapMs = new Date(gapEnd).getTime() - new Date(gapStart).getTime();

  return (
    <div className="relative py-3" role="separator" aria-label={`No activity recorded for ${formatDuration(gapMs)}`}>
      <div className="absolute left-[19px] top-0 bottom-0 border-l border-dashed border-content-tertiary/30" />
      <div className="flex items-center gap-3 pl-3">
        <div className="w-2 h-2 rounded-full bg-content-tertiary/40 ring-2 ring-surface-primary z-10" />
        <div className="flex items-center gap-2 px-3 py-1.5 rounded-lg bg-surface-tertiary/50">
          <span className="text-2xs text-content-tertiary">
            No activity recorded ({formatDuration(gapMs)})
          </span>
          {possibleReason && (
            <span className="text-2xs text-content-tertiary/60">— {possibleReason}</span>
          )}
        </div>
      </div>
    </div>
  );
}
```

Key fixes:
- Uses neutral language "No activity recorded" (not "Service interruption" which alarms compliance users)
- `formatDuration(gapMs)` called with milliseconds as the existing function expects
- Import path is `@/lib/format-duration` (not `@/lib/date-utils` which doesn't exist)
- Has `role="separator"` and `aria-label` for accessibility

#### 3. Integrate gap markers into notification audit trail
**File**: Where the notification audit trail / activity log is rendered

Add gap detection with named constant and sort-order assertion:

```typescript
const AUDIT_GAP_THRESHOLD_MS = 3_600_000; // 1 hour

function detectGaps(entries: AuditEntry[]): GapEntry[] {
  if (entries.length < 2) return [];
  const gaps: GapEntry[] = [];

  // Entries must be in descending order (newest first) — assert this
  const isDescending = new Date(entries[0].createdAt).getTime() >= new Date(entries[entries.length - 1].createdAt).getTime();
  const sorted = isDescending ? entries : [...entries].reverse();

  for (let i = 1; i < sorted.length; i++) {
    const timeDiff = new Date(sorted[i - 1].createdAt).getTime() - new Date(sorted[i].createdAt).getTime();
    if (timeDiff > AUDIT_GAP_THRESHOLD_MS) {
      gaps.push({
        gapStart: sorted[i].createdAt,
        gapEnd: sorted[i - 1].createdAt,
        afterIndex: i - 1,
      });
    }
  }
  return gaps;
}
```

Render `AuditGapMarker` between timeline entries where gaps are detected. The `possibleReason` field can be omitted for now — the neutral "No activity recorded" is sufficient without speculating about cause.

#### 4. System health widget (Notification Health) — reusing existing UptimeBarIncident
**File**: `apps/web/src/components/notifications/notification-health-widget.tsx` (new file)

Reuse the existing `UptimeBarIncident` component from `@/components/integrations/uptime-bar` rather than creating a new one. Note: The `Incident` interface in `uptime-bar.tsx` (line 125) is NOT exported — you MUST export it from that file as part of this phase:

```typescript
// In apps/web/src/components/integrations/uptime-bar.tsx, line 125:
export interface Incident {
```

Note: `@tanstack/react-query` is NOT installed in the web app. All data fetching uses `useEffect` + `apiClient` directly (see `delivery-confidence.tsx:50-58` for the existing pattern). Use that same pattern here:

```tsx
'use client';

import { useState, useEffect } from 'react';
import { cn } from '@/lib/utils';
import { UptimeBarIncident } from '@/components/integrations/uptime-bar';
import { apiClient } from '@/lib/api-client';

interface ProcessorHealthResponse {
  processors: Record<string, { status: 'healthy' | 'stale'; lastBeatAt: string | null }>;
  deliveryLogFailures: number;
}

export function NotificationHealthWidget() {
  const [health, setHealth] = useState<ProcessorHealthResponse | null>(null);
  const [stats, setStats] = useState<{ incidents?: unknown[] } | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    Promise.all([
      apiClient.getProcessorHealth(),
      apiClient.getDeliveryStats(),
    ])
      .then(([h, s]) => { setHealth(h); setStats(s); })
      .catch(() => void 0)
      .finally(() => setLoading(false));
  }, []);

  if (loading) {
    return (
      <div className="rounded-xl border border-edge bg-surface-secondary p-4 animate-pulse h-32" />
    );
  }

  const processors = health?.processors ? Object.entries(health.processors) : [];

  return (
    <div className="rounded-xl border border-edge bg-surface-secondary p-4 space-y-3">
      <h3 className="text-sm font-medium text-content-primary">Notification Health</h3>

      {health?.deliveryLogFailures != null && health.deliveryLogFailures > 0 && (
        <div className="rounded-lg bg-warning/5 border border-warning/10 p-3 text-xs text-content-secondary">
          <p className="font-medium text-content-primary">What this means</p>
          <p className="mt-1">
            Some notification delivery records could not be saved. Your notifications are still being sent —
            only the tracking records were affected. This usually resolves automatically.
          </p>
        </div>
      )}

      {processors.length === 0 ? (
        <p className="text-xs text-content-tertiary">No processor data available</p>
      ) : (
        <div className="space-y-2">
          {processors.map(([name, p]) => (
            <div key={name} className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <div className={cn(
                  "w-2 h-2 rounded-full",
                  p.status === 'healthy' ? "bg-emerald-400" : "bg-amber-400"
                )} />
                <span className="text-xs text-content-secondary capitalize">{name.replace(/-/g, ' ')}</span>
              </div>
              <span className="text-xs text-content-tertiary">
                {p.status === 'healthy' ? 'Operational' : 'Delayed'}
              </span>
            </div>
          ))}
        </div>
      )}

      {stats?.incidents && (
        <div className="pt-2 border-t border-edge">
          <span className="text-2xs text-content-tertiary">30-day delivery history</span>
          <div className="mt-1.5">
            <UptimeBarIncident incidents={stats.incidents} />
          </div>
        </div>
      )}
    </div>
  );
}
```

This reuses `UptimeBarIncident` which already handles:
- 30-day visualization with proper day status computation
- `role="img"` with `aria-label` for accessibility
- `prefers-reduced-motion` check for bar entrance animations
- Prop name confirmed: `incidents` (see `uptime-bar.tsx:165`)
- Tooltip on hover per day
- Responsive sizing

#### 5. Backend: Add delivery history data to delivery-stats endpoint
**File**: `apps/api/src/modules/notifications/notifications.controller.ts`
**Location**: Enhance existing `getDeliveryStats` endpoint (line 372) or add as new endpoint

Use the existing `delivery-health-history` approach but using Drizzle's `sql` template properly. Avoid `FILTER (WHERE ...)` syntax which may not interpolate correctly in Drizzle — use a CASE expression instead:

```typescript
@Get('delivery-health-history')
async getDeliveryHealthHistory(@Req() req: AuthenticatedRequest) {
  const db = getDb();
  const history = await db
    .select({
      date: sql<string>`DATE(${notificationDeliveryLog.createdAt})`,
      total: sql<number>`COUNT(*)::int`,
      failed: sql<number>`SUM(CASE WHEN ${notificationDeliveryLog.status} = 'failed' THEN 1 ELSE 0 END)::int`,
    })
    .from(notificationDeliveryLog)
    .where(and(
      eq(notificationDeliveryLog.orgId, req.user.orgId),
      gte(notificationDeliveryLog.createdAt, sql`NOW() - INTERVAL '30 days'`),
    ))
    .groupBy(sql`DATE(${notificationDeliveryLog.createdAt})`)
    .orderBy(sql`DATE(${notificationDeliveryLog.createdAt})`)
    .limit(30);

  return history.map((day) => ({
    date: day.date,
    fromHealthy: day.failed === 0,
    toHealthy: day.failed === 0,
    createdAt: day.date,
    trigger: 'automatic',
    provider: 'notifications',
  }));
}
```

Note: Uses `req.user.orgId` (not `req.org.id`). Uses `SUM(CASE WHEN...)` instead of `FILTER (WHERE ...)` for Drizzle compatibility. Return shape matches `Incident` interface expected by `UptimeBarIncident`. Query uses 30-day interval (not 90) to match `UptimeBarIncident`'s 30-day rendering window — no over-fetching.

**Import additions required**: The current imports in `notifications.controller.ts` are `eq, and, desc` from `drizzle-orm`. This endpoint also needs `gte` and `sql`. Add them to the existing import statement:
```typescript
import { eq, and, desc, gte, sql } from 'drizzle-orm';
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `health-score-gauge.test.tsx`: `scanInProgress=true` + `shouldReduceMotion=false` → verify animated pulse circle rendered
- `health-score-gauge.test.tsx`: `scanInProgress=true` + `shouldReduceMotion=true` → verify static circle rendered (no animation)
- `health-score-gauge.test.tsx`: `stallLevel='stalled'` → verify warning color and 4s duration
- `health-score-gauge.test.tsx`: `scanFailed=true` → verify red badge rendered with title
- `audit-gap-marker.test.tsx`: Render with gap → verify "No activity recorded" text and formatted duration
- `audit-gap-marker.test.tsx`: Verify `role="separator"` and `aria-label` present
- `notification-health-widget.test.tsx`: Render with healthy processors → verify green dots and "Operational" text
- `notification-health-widget.test.tsx`: Render with zero processors → verify "No processor data available"
- `notification-health-widget.test.tsx`: Loading state → verify skeleton placeholder
- `notification-health-widget.test.tsx`: `deliveryLogFailures > 0` → verify "What this means" explanation shown

#### Integration Tests:
- `notifications.e2e-spec.ts`: Call `/delivery-health-history` → verify returns up to 30 days of data with correct `Incident`-compatible shape

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/web lint` passes
- [ ] `pnpm --filter @tinyops/web typecheck` passes
- [ ] `pnpm --filter @tinyops/api test` passes
- [ ] Component tests pass

#### Manual Verification:
- [ ] Start a scan → see breathing blue ring around gauge (or static ring with reduced motion)
- [ ] Scan stalls → ring slows and turns amber
- [ ] Scan fails → ring stops, red badge appears on gauge
- [ ] View audit trail with 1h+ gap → see dashed gap marker with "No activity recorded (Xh Ym)"
- [ ] Visit Settings > Notifications → see Notification Health widget with processor dots and 30-day bar
- [ ] New org with no history → widget shows empty state gracefully

---

## Testing Strategy

Tests are integrated into each phase above (TDD approach). Summary:

**Backend (Phases 1-3):**
- Unit tests for each modified service method
- Integration tests for endpoint responses
- Focus: Error paths, metric increments, event emissions, throttle behavior

**Frontend (Phases 4-7):**
- Component tests (React Testing Library) for visual states
- Hook tests for polling state transitions
- Focus: State transitions at timer thresholds, user interactions (retry, dismiss), accessibility attributes, reduced motion behavior

Use the `manage-tests` skill (planning mode) when implementing test files.

## Performance Considerations

- **Progress flush `.catch()` handler** (Phase 1): Uses local `progressStaleFlag` variable — no double Redis read. Flag persists in closure and gets written on next successful flush.
- **Redis counter increments** (Phase 3): Fire-and-forget with `.catch(() => void 0)` — counter loss on Redis failure is acceptable since it's observability, not business logic.
- **Degradation throttle** (Phase 3): In-memory Map per org, checked before event emission. Prevents flooding during sustained outage.
- **Polling frequency** unchanged — delivery health check added at 60s interval (not per-second). Minimal additional load.
- **30-day history query** (Phase 7): Uses existing index `idx_delivery_log_org_created`. GROUP BY on DATE is efficient for 30 rows max. Matches `UptimeBarIncident`'s 30-day rendering window.
- **Framer Motion animations** (Phases 4, 7): All use `opacity` and `scale` (GPU-composited, no layout thrashing). Pulse uses Framer's `animate` prop. SVG ring uses `scale` transform instead of `r` attribute animation to avoid layout recalculation.
- **All animations gated behind `shouldReduceMotion`** — static fallback for users with motion sensitivity.

## Quality Rules Compliance (REQUIRED)

| Rule | Relevant? | How Satisfied |
|------|-----------|---------------|
| QR-001: No sequential loop updates | No | No loops in this implementation |
| QR-002: All queries must have limits | Yes | Phase 7 history query has `.limit(30)` |
| QR-003: No raw parseInt | Yes | Phase 3 uses `Number.isNaN()` check + `Math.min(parsed, 100_000)` clamp |
| QR-004: JSONB columns must have typed access | No | No JSONB access |
| QR-005: Rate limiting must fail closed | No | No rate limiting added |
| QR-006: Dedup/idempotency must respect TTL | No | No dedup changes |
| QR-007: Token validation format check | No | No token handling |
| QR-008: Public endpoints must have rate limiting | No | New endpoint is authenticated |
| QR-009: Fire-and-forget must have error-level logging | **Yes** | **Primary fix** — all fire-and-forget chains get `.catch(err => log.error({...}))` |
| QR-010: Loops/waits must have timeouts | No | No new loops |
| QR-011: DB commit must not precede fallible side-effects | **Yes** | Phase 2 moves `notificationSent: true` to AFTER notification sends (trade-off documented) |
| QR-012: No hardcoded string literals | Yes | Status values use existing typed fields; stall levels are TypeScript union literal type |
| QR-013: Use centralized config | Yes | All thresholds are named constants (documented in "Named Constants" section above) |
| QR-014: Never conflate distinct states | Yes | Four distinct stall levels with clear semantics; delivery health has 3 distinct states |
| QR-015: Bulk-load before loop | No | No loop processing |

## Accessibility Compliance

| Requirement | How Satisfied |
|-------------|---------------|
| Color contrast AA (4.5:1) | All error/warning colors (red-400, amber-400) on dark backgrounds exceed 4.5:1. Disclaimer icon uses `content-secondary` (not `tertiary`) |
| Keyboard accessible | All interactive elements are `<button>` or `<Link>`. Tooltip uses focusable `<button>` wrapper. UptimeBar uses `role="img"` summary (not 90 tab stops) |
| Screen reader | Progress bar has `aria-valuetext` including stale/stall states. Stall messages in `aria-live="polite"` container. Gap markers have `role="separator"` with `aria-label` |
| `prefers-reduced-motion` | All pulse/breathing animations gated behind `shouldReduceMotion`. Static fallbacks provided. Uses existing `useReducedMotion()` hook |
| Focus management | Retry button disables during action. Focus moves to progress bar after retry. No focus loss on unmount |
| Touch targets | Retry buttons have `py-1 px-2` padding for mobile. Mobile layout stacks vertically |
| WCAG 2.2.2 (Pause, Stop, Hide) | No indefinite `animate-pulse` — amber indicator is static dot. Scan pulse is ambient (non-essential) and gated by reduced motion |

## Changelog

**Include entry:** Yes
**Reason:** User-facing improvements: progress bar now shows stall/error states, failed tasks get retry buttons, notification delivery issues are surfaced, and scan recovery prompts appear for interrupted scans.
**Category:** fix
**Draft title:** "Smarter error feedback for background operations"
**Draft summary:** "PR Health scans now show clear stall and error states with retry options. Notification delivery issues surface proactively. Failed background tasks offer retry. Audit gaps are marked in the activity timeline."

## Migration Notes

No database migrations needed. All changes use existing schema:
- `progressStale` field added to shared types (TypeScript only, not DB column)
- `notificationSent` column already exists — just changing when it's set to `true`
- `deliveryLogFailures` counter is Redis-only (ephemeral, 24h TTL)
- New `delivery-health-history` endpoint queries existing `notification_delivery_log` table
- `getProcessorHealth` response shape changes from flat Record to `{ processors, deliveryLogFailures }` — frontend consumers must update

## References

- Original issue: https://github.com/Okekejr/tinyops/issues/410
- Quality rules: `docs/context/quality-rules.md` (QR-009, QR-011)
- Audit baseline: `docs/context/audit-baseline.md` (issue #410 tracked)
- Similar fix: `apps/api/src/modules/pr-health/pr-health.service.ts:257-259` (existing `.catch()` pattern)
- RedisStateStore fail-open: `apps/api/src/modules/pr-health/redis-state-store.ts`
- System alert listener: `apps/api/src/modules/notifications/system-alert.listener.ts` (handles `system.degraded` event)
- Existing UptimeBarIncident: `apps/web/src/components/integrations/uptime-bar.tsx` (reused in Phase 7)
- Shared types: `packages/shared/src/types/pr-health.ts` (SwitchProgress, PrScanProgress)
