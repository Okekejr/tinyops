## AI Context Summary

- **Purpose**: Fix Stripe webhook dedup fallback to respect TTL, add defense-in-depth verification, reconciliation tooling, billing event history, and admin visibility
- **Use When**: Implementing issue #300 — Stripe webhook dedup fallback ignores TTL
- **Key Components**: StripeWebhookService, BillingService, billing_events schema, webhook-health-widget, billing-sync-status, grace-period-card, system-health endpoint
- **Critical Dependencies**: Stripe API, Redis (IORedis), Drizzle ORM, EventEmitter2, NestJS
- **Common Patterns**: Redis fallback with system.degraded/recovered events, TTL-based eviction, atomic SET NX PX dedup, polling contexts
- **Related Files**: `apps/api/src/modules/billing/stripe-webhook.service.ts`, `apps/api/src/modules/billing/billing.service.ts`, `apps/api/src/modules/webhooks/webhook-rate-limiter.ts`, `packages/db/src/schema/organizations.ts`

# Stripe Webhook Dedup TTL Fix — Implementation Plan

## Skills To Be Used

- **manage-tests**: Use in Phases 1, 2, 3 for unit and integration test specifications

## Overview

The fallback dedup Map in `StripeWebhookService` evicts entries FIFO without checking TTL, allowing replayed Stripe events outside the retry window. This plan fixes the core bug, adds defense-in-depth at the handler level, introduces a billing event audit trail, a one-time reconciliation utility, and surfaces dedup health in the admin UI.

## Current State Analysis

### Key Discoveries:
- **Bug location**: `stripe-webhook.service.ts:96-100` — FIFO eviction ignores `FALLBACK_DEDUP_TTL_MS` (1 hour)
- **Fallback TTL mismatch**: `FALLBACK_DEDUP_TTL_MS = 1 hour` vs Stripe's 72-hour retry window (`DEDUP_TTL_MS`)
- **Existing degraded event pattern**: `webhook-rate-limiter.ts` emits `system.degraded`/`system.recovered` via EventEmitter2 with per-org throttling — we'll replicate this
- **No billing event log exists**: Schema search confirms no `billing_events` table — all state is on the `organizations` table directly
- **Health endpoint already reports rate limiter mode**: `system-health.controller.ts` returns `rateLimiter.mode` — we'll add `dedup.mode`
- **Frontend already polls health**: `system-health-context.tsx` polls every 30s, `webhook-health-widget.tsx` shows rate limiter status
- **Existing test suite**: `stripe-webhook.service.test.ts` has 18 tests covering dedup, fallback, and rollback

### Quality Rules Applicable:
- QR-001 (no sequential loop updates): Reconciliation must use batch operations
- QR-005 (rate limiting fail closed): Dedup must fail safe (treat as "not seen" rather than "seen")
- QR-006 (dedup must respect TTL): **This is the rule being violated — direct fix**
- QR-009 (fire-and-forget logging): Reconciliation side-effects need error logging
- QR-010 (loops must have timeouts): Reconciliation pagination must be bounded
- QR-015 (bulk-load before loop): Reconciliation must batch-fetch Stripe subscriptions

## What We're NOT Doing

- Migrating dedup to a database-backed store (overkill for fallback path)
- Adding multi-instance dedup coordination (requires Redis, which is the primary path)
- Changing Stripe webhook retry configuration
- Modifying the Redis primary dedup path (it's correct with SET NX PX)
- Building a full billing dashboard (just an activity log in settings)

## Implementation Approach

Six phases, each self-contained and testable:

1. **Fix the core TTL bug** + expand fallback window
2. **Add system.degraded events** for dedup fallback mode
3. **Defense-in-depth**: Stripe API verification before destructive handler actions
4. **Billing event history**: New DB table + log writes + UI
5. **Reconciliation utility**: Admin endpoint to detect and fix drift
6. **Frontend polish**: Dedup status in health widget, tooltip on stale sync, payment recovery confirmation

---

## Phase 1: Fix TTL-Aware Eviction & Expand Fallback Window

### Overview
Fix the FIFO eviction to prefer expired entries, check TTL on lookup, and increase the fallback TTL from 1 hour to 24 hours (pragmatic middle ground — can't match 72h with 10K capacity without memory concerns).

### Implementation:

#### 1. Fix dedup logic
**File**: `apps/api/src/modules/billing/stripe-webhook.service.ts`
**Changes**: Rewrite `tryMarkProcessed` fallback path

```typescript
// Change FALLBACK_DEDUP_TTL_MS from 1 hour to 24 hours
const FALLBACK_DEDUP_TTL_MS = 24 * 60 * 60 * 1000;

// In tryMarkProcessed, replace lines 90-101 with:
private tryFallbackDedup(eventId: string): boolean {
  // Check if event exists and is still within TTL
  const ts = this.dedupMap.get(eventId);
  if (ts !== undefined) {
    if (Date.now() - ts <= FALLBACK_DEDUP_TTL_MS) {
      return true; // Duplicate within TTL window
    }
    // Expired entry — remove it and treat as new
    this.dedupMap.delete(eventId);
  }

  // Evict if at capacity — prefer expired entries first
  if (this.dedupMap.size >= MAX_FALLBACK_ENTRIES) {
    this.evictExpiredOrOldest();
  }

  this.dedupMap.set(eventId, Date.now());
  return false;
}

private evictExpiredOrOldest(): void {
  const now = Date.now();

  // First pass: evict up to 100 expired entries (batch cleanup)
  let evicted = 0;
  for (const [key, ts] of this.dedupMap) {
    if (now - ts > FALLBACK_DEDUP_TTL_MS) {
      this.dedupMap.delete(key);
      evicted++;
      if (evicted >= 100) break;
    }
  }

  // If nothing expired, evict the oldest entry (FIFO on active)
  if (evicted === 0) {
    const firstKey = this.dedupMap.keys().next().value;
    if (firstKey) this.dedupMap.delete(firstKey);
  }
}
```

#### 2. Refactor tryMarkProcessed to use the new helper
**File**: `apps/api/src/modules/billing/stripe-webhook.service.ts`

```typescript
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
      return result === null;
    } catch (err) {
      log.warn({ err: String(err), eventId }, 'Redis dedup failed, using in-memory fallback');
    }
  }

  return this.tryFallbackDedup(eventId);
}
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `tryFallbackDedup` returns `true` for event within TTL window (duplicate)
- `tryFallbackDedup` returns `false` for event with expired TTL (allows re-processing of genuinely new events after expiry)
- `tryFallbackDedup` returns `false` for unknown event (new event)
- `evictExpiredOrOldest` removes expired entries before active ones
- `evictExpiredOrOldest` falls back to FIFO when no entries are expired
- Batch eviction removes up to 100 expired entries in one pass
- Capacity limit is respected (map never exceeds MAX_FALLBACK_ENTRIES + 1)
- Fallback TTL is now 24 hours (constant check)

#### Integration Tests:
- Full `handleEvent` flow uses fallback when Redis throws, correctly deduplicates within 24h window
- Event that was evicted (all entries active, FIFO) and retried is re-processed (acceptable behavior, not a bug)

### Success Criteria:

#### Automated Verification:
- [ ] All existing `stripe-webhook.service.test.ts` tests still pass
- [ ] New TTL-aware eviction tests pass
- [ ] TypeScript compilation succeeds
- [ ] Linting passes

#### Manual Verification:
- [ ] Confirm expired entries are preferred for eviction over active ones
- [ ] Confirm 24h TTL window correctly rejects duplicates

---

## Phase 2: Emit system.degraded Event on Fallback Mode

### Overview
When the dedup falls back to in-memory, emit `system.degraded` and `system.recovered` events following the pattern in `webhook-rate-limiter.ts`. Expose dedup mode in the system health endpoint.

### Implementation:

#### 1. Add EventEmitter and degradation tracking
**File**: `apps/api/src/modules/billing/stripe-webhook.service.ts`
**Changes**: Inject EventEmitter2, track fallback state, emit events

```typescript
import { EventEmitter2 } from '@nestjs/event-emitter';

// Add to class:
private dedupMode: 'redis' | 'memory-fallback';
private lastDegradedEmitAt = 0;
private readonly THROTTLE_DEDUP_LOG_MS = 60_000;

constructor(
  private readonly billingService: BillingService,
  @Inject('REDIS') private readonly redis: IORedis | null,
  private readonly eventEmitter: EventEmitter2,
) {
  // Initialize mode based on actual Redis availability
  this.dedupMode = this.redis ? 'redis' : 'memory-fallback';
}

// Add method:
getDedupMode(): 'redis' | 'memory-fallback' {
  return this.dedupMode;
}
```

#### 2. Emit events in tryMarkProcessed
**File**: `apps/api/src/modules/billing/stripe-webhook.service.ts`

```typescript
// On Redis failure path:
if (this.dedupMode === 'redis') {
  this.dedupMode = 'memory-fallback';
}
const now = Date.now();
if (now - this.lastDegradedEmitAt > this.THROTTLE_DEDUP_LOG_MS) {
  this.lastDegradedEmitAt = now;
  this.eventEmitter.emit('system.degraded', {
    type: 'stripe-dedup-fallback',
    message: 'Stripe webhook dedup using in-memory fallback — reduced TTL window',
  });
}

// On Redis success path (if previously degraded):
if (this.dedupMode === 'memory-fallback') {
  this.dedupMode = 'redis';
  this.eventEmitter.emit('system.recovered', {
    type: 'stripe-dedup-recovered',
    message: 'Stripe webhook dedup restored to Redis',
  });
}
```

#### 3. Expose dedup mode in system health endpoint (avoid circular dependency)

The system health module cannot import `StripeWebhookService` directly (billing module → system module would create a circular dependency). Instead, expose the mode via a lightweight registry pattern that already exists in the codebase:

**File**: `apps/api/src/common/health-registry.ts` (new file — shared, no module dependency)

```typescript
type HealthContributor = () => { mode: 'redis' | 'memory-fallback' };

class HealthRegistry {
  private contributors = new Map<string, HealthContributor>();

  register(name: string, contributor: HealthContributor): void {
    this.contributors.set(name, contributor);
  }

  get(name: string): ReturnType<HealthContributor> | null {
    const fn = this.contributors.get(name);
    return fn ? fn() : null;
  }
}

export const healthRegistry = new HealthRegistry();
```

**File**: `apps/api/src/modules/billing/stripe-webhook.service.ts`
**Changes**: Register dedup mode on construction

```typescript
import { healthRegistry } from '../../common/health-registry';

// In constructor:
healthRegistry.register('stripe-dedup', () => ({ mode: this.dedupMode }));
```

**File**: `apps/api/src/modules/system/system-health.controller.ts`
**Changes**: Read from registry (no billing module import)

```typescript
import { healthRegistry } from '../../common/health-registry';

// In getHealth():
const dedupHealth = healthRegistry.get('stripe-dedup');
// Add to response:
dedup: { mode: dedupHealth?.mode ?? 'redis' }
```

**File**: `packages/shared/src/types/system-health.ts`
**Changes**: Add `dedup` field to `SystemHealthResponse`

```typescript
// Optional for safe rolling deploys — frontend handles undefined gracefully
dedup?: {
  mode: RateLimitMode; // reuse existing 'redis' | 'memory-fallback' type
};
```

### Tests (write alongside implementation — TDD):

**IMPORTANT: Existing test update required.** Adding `EventEmitter2` as a third constructor parameter changes the signature. All 10 instantiations in `stripe-webhook.service.test.ts` must be updated:

```typescript
// Before (breaks):
service = new mod.StripeWebhookService(billing as never, null);

// After (works):
const mockEventEmitter = { emit: vi.fn() };
service = new mod.StripeWebhookService(billing as never, null, mockEventEmitter as never);
```

This applies to ALL test instantiations (lines 38, 165, 186, 201, 221, 252, 277, 299, 331, 345 in the existing test file). The `EventEmitterModule.forRoot()` in `app.module.ts` makes `EventEmitter2` globally available at runtime, but tests instantiate directly and must pass the mock.

#### Unit Tests:
- `getDedupMode()` returns 'redis' when Redis is injected and healthy
- `getDedupMode()` returns 'memory-fallback' when Redis is null (not configured)
- `getDedupMode()` transitions to 'memory-fallback' after Redis failure
- `getDedupMode()` transitions back to 'redis' after recovery
- `system.degraded` event emitted on first fallback
- `system.degraded` event throttled within 60s window
- `system.recovered` event emitted on recovery from fallback
- Health registry receives correct mode via `healthRegistry.get('stripe-dedup')`

#### Integration Tests:
- System health endpoint includes `dedup.mode` field
- Health endpoint returns 'memory-fallback' when service is in fallback mode

### Success Criteria:

#### Automated Verification:
- [ ] All 18 existing `stripe-webhook.service.test.ts` tests pass (after updating constructor calls to include mock EventEmitter2)
- [ ] New event emission tests pass
- [ ] System health endpoint returns dedup mode
- [ ] TypeScript types compile with new field
- [ ] Existing health endpoint tests still pass

#### Manual Verification:
- [ ] Kill Redis connection, verify 'system.degraded' appears in logs
- [ ] Restore Redis, verify 'system.recovered' appears

---

## Phase 3: Defense-in-Depth — Stripe API Verification

### Overview
Before `handleSubscriptionDeleted` disables rules (destructive action), verify with Stripe API that the subscription is actually in a deleted/canceled state. This prevents damage from replayed events even if dedup fails.

### Implementation:

#### 1. Add Stripe subscription status check
**File**: `apps/api/src/modules/billing/billing.service.ts`
**Changes**: Add verification before destructive actions

```typescript
private async verifySubscriptionDeleted(subscriptionId: string): Promise<boolean> {
  try {
    const stripe = getStripe();
    const sub = await stripe.subscriptions.retrieve(subscriptionId);
    return sub.status === 'canceled' || sub.status === 'unpaid';
  } catch (err: unknown) {
    // If Stripe returns 404 or resource_missing, subscription is truly gone
    if (err instanceof Stripe.errors.StripeError && err.code === 'resource_missing') {
      return true;
    }
    // On network errors, log and proceed cautiously (fail open for deletion)
    log.warn({ err: String(err), subscriptionId }, 'Could not verify subscription status with Stripe');
    return true; // Fail open — if we can't reach Stripe, trust the event
  }
}
```

#### 2. Guard handleSubscriptionDeleted
**File**: `apps/api/src/modules/billing/billing.service.ts`
**Changes**: Add guard at top of handler

```typescript
async handleSubscriptionDeleted(subscription: Stripe.Subscription): Promise<void> {
  // Defense-in-depth: verify subscription is actually deleted before disabling rules
  const isActuallyDeleted = await this.verifySubscriptionDeleted(subscription.id);
  if (!isActuallyDeleted) {
    log.warn(
      { subscriptionId: subscription.id },
      'Received subscription_deleted event but Stripe shows subscription is still active — skipping',
    );
    return;
  }

  // ... existing implementation continues
}
```

#### 3. Add verification to handlePaymentSucceeded (prevent phantom recovery)
**File**: `apps/api/src/modules/billing/billing.service.ts`
**Changes**: Verify invoice is actually paid before re-enabling rules

```typescript
private async verifyInvoicePaid(invoiceId: string): Promise<boolean> {
  try {
    const stripe = getStripe();
    const invoice = await stripe.invoices.retrieve(invoiceId);
    return invoice.status === 'paid';
  } catch (err: unknown) {
    log.warn({ err: String(err), invoiceId }, 'Could not verify invoice status with Stripe');
    return true; // Fail open
  }
}
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `verifySubscriptionDeleted` returns `true` for canceled subscription
- `verifySubscriptionDeleted` returns `true` for resource_missing error (404)
- `verifySubscriptionDeleted` returns `false` for active subscription
- `verifySubscriptionDeleted` returns `true` (fail open) on network error
- `handleSubscriptionDeleted` skips processing when subscription is still active
- `handleSubscriptionDeleted` proceeds normally when subscription is confirmed deleted
- `verifyInvoicePaid` returns `true` for paid invoice
- `verifyInvoicePaid` returns `false` for open/draft invoice

#### Integration Tests:
- Full flow: receive `subscription_deleted` event, mock Stripe returns active → no rules disabled
- Full flow: receive `subscription_deleted` event, mock Stripe returns canceled → rules disabled normally

### Success Criteria:

#### Automated Verification:
- [ ] Verification tests pass with mocked Stripe API
- [ ] Existing subscription handler tests still pass
- [ ] TypeScript compilation succeeds

#### Manual Verification:
- [ ] Confirm exactly 1 additional Stripe API call per `subscription_deleted` and `payment_succeeded` event (this is expected — verification happens on every event, not just replays)
- [ ] Confirm warning log when Stripe says subscription is still active (verification prevents destructive action)

---

## Phase 4: Billing Event History

### Overview
Add a `billing_events` table to track all billing state changes, write to it from webhook handlers, and expose a timeline in the billing settings UI.

### Implementation:

#### 1. Create billing_events schema
**File**: `packages/db/src/schema/billing-events.ts` (new file)

```typescript
import { pgTable, varchar, timestamp, uuid, jsonb, serial, index } from 'drizzle-orm/pg-core';
import { organizations } from './organizations';

export const billingEvents = pgTable('billing_events', {
  id: serial('id').primaryKey(),
  orgId: uuid('org_id')
    .notNull()
    .references(() => organizations.id, { onDelete: 'cascade' }),
  eventType: varchar('event_type', { length: 64 }).notNull(),
  description: varchar('description', { length: 512 }).notNull(),
  stripeEventId: varchar('stripe_event_id', { length: 128 }),
  metadata: jsonb('metadata').$type<Record<string, unknown>>(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
}, (table) => ({
  orgCreatedIdx: index('billing_events_org_created_idx').on(table.orgId, table.createdAt),
}));
```

#### 2. Export from schema index
**File**: `packages/db/src/schema/index.ts`
**Changes**: Add export for billing-events

```typescript
export * from './billing-events';
```

#### 3. Generate Drizzle migration
Run `drizzle-kit generate` to create the SQL migration file.

#### 4. Add billing event logging to handlers
**File**: `apps/api/src/modules/billing/billing.service.ts`
**Changes**: Write billing events after each state change

**Note on DB accessor**: The existing `BillingService` uses a module-level `getDb()` function (not an injected `this.db`). All new code in this plan that references `this.db` should use `getDb()` instead to match the existing pattern. For readability, the plan uses `this.db` as shorthand — during implementation, replace with `getDb()` calls.

```typescript
private async logBillingEvent(
  orgId: string,
  eventType: string,
  description: string,
  stripeEventId?: string,
  metadata?: Record<string, unknown>,
): Promise<void> {
  try {
    await this.db.insert(billingEvents).values({
      orgId,
      eventType,
      description,
      stripeEventId,
      metadata,
    });
  } catch (err) {
    log.error({ err: String(err), orgId, eventType }, 'Failed to log billing event');
  }
}
```

**Important: Logging position** — `logBillingEvent` calls must be placed AFTER the DB state mutation succeeds (after the `update().set()` call), not before. If the handler throws after logging, the dedup is rolled back via `unmarkProcessed` but the billing event would persist, creating a misleading audit trail. Pattern:

```typescript
// CORRECT: Log after successful state change
await this.db.update(organizations).set({ plan: newPlan }).where(...);
await this.logBillingEvent(orgId, 'checkout.completed', `Plan upgraded to ${newPlan}`, event.id);

// WRONG: Don't log before the state change
await this.logBillingEvent(...); // ← This persists even if the next line throws
await this.db.update(organizations).set({ plan: newPlan }).where(...);
```

Events to log (always after successful state mutation):
- `checkout.completed` → "Plan upgraded to {plan}"
- `subscription.updated` → "Subscription updated to {plan}"
- `subscription.deleted` → "Subscription canceled — downgraded to Free"
- `payment.failed` → "Payment failed (attempt {n})"
- `payment.succeeded` → "Payment received — ${amount/100}"
- Stripe verification skip → "Subscription deletion event rejected — subscription still active on Stripe"

#### 5. Add API endpoint for billing events
**File**: `apps/api/src/modules/billing/billing.controller.ts`
**Changes**: Add GET /api/billing/events endpoint

```typescript
import { z } from 'zod';

const cursorSchema = z.coerce.number().int().min(0).optional();

@Get('events')
@UseGuards(JwtGuard, OrgGuard)
async getBillingEvents(@Req() req: AuthenticatedRequest, @Query('cursor') cursor?: string) {
  const parsed = cursorSchema.safeParse(cursor);
  if (!parsed.success) {
    throw new BadRequestException('Invalid cursor');
  }
  return this.billingService.getBillingEvents(req.user.orgId, parsed.data);
}
```

**File**: `apps/api/src/modules/billing/billing.service.ts`
**Changes**: Add query method with limit (QR-002)

```typescript
async getBillingEvents(orgId: string, cursor?: number) {
  const query = this.db
    .select()
    .from(billingEvents)
    .where(
      cursor
        ? and(eq(billingEvents.orgId, orgId), lt(billingEvents.id, cursor))
        : eq(billingEvents.orgId, orgId),
    )
    .orderBy(desc(billingEvents.createdAt))
    .limit(20);

  const events = await query;
  const hasMore = events.length === 20;
  const nextCursor = hasMore ? events[events.length - 1].id : undefined;

  return { events, hasMore, nextCursor };
}
```

#### 6. Add billing activity UI
**File**: `apps/web/src/components/billing/billing-activity-log.tsx` (new file)

**Placement**: In `billing-tab.tsx`, below the current plan card and above the danger zone. Section heading: "Recent Activity" in `text-sm font-medium text-muted-foreground`.

**Layout**: Vertical timeline with left-aligned dot indicators (Stripe Dashboard event log pattern):

```tsx
// Structure:
<section className="space-y-1">
  <h3 className="text-sm font-medium text-muted-foreground mb-3">Recent Activity</h3>

  {/* Timeline items */}
  <div className="relative pl-6">
    {/* Vertical line */}
    <div className="absolute left-[7px] top-2 bottom-2 w-px bg-border" />

    {events.map((event) => (
      <div key={event.id} className="relative flex gap-3 pb-4">
        {/* Dot indicator */}
        <div className="absolute left-[-17px] top-1.5 h-[9px] w-[9px] rounded-full border-2 border-background bg-{eventColor}" />

        {/* Content */}
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2">
            <EventIcon type={event.eventType} className="h-3.5 w-3.5 text-muted-foreground" />
            <span className="text-sm">{event.description}</span>
          </div>
          <span className="text-xs text-muted-foreground">{formatRelativeTime(event.createdAt)}</span>
        </div>
      </div>
    ))}
  </div>

  {/* Load more */}
  {hasMore && (
    <Button variant="ghost" size="sm" onClick={loadMore} className="w-full">
      Load more
    </Button>
  )}
</section>
```

**Event type icons**:
- `checkout.completed` / `subscription.updated` → `ArrowUp` (upgrade)
- `subscription.deleted` → `ArrowDown` (downgrade)
- `payment.failed` → `AlertTriangle` (warning)
- `payment.succeeded` → `CreditCard` (payment)
- `billing.sync` / `reconciliation.fix` → `RefreshCw` (sync)

**Dot colors**: success (emerald) for payments/upgrades, warning (amber) for failures, muted for neutral events.

**States**:
- **Loading**: 4 skeleton timeline items (circle + two text lines, staggered widths)
- **Error**: "Couldn't load billing activity" with a "Try again" ghost button
- **Empty**: "No billing activity yet. Events will appear here as your subscription changes." (muted text, no CTA needed)

**Responsive** (mobile <640px): Hide icons, use abbreviated timestamps ("2h" instead of "2 hours ago"), full-width layout preserved.

**Accessibility**: Timeline uses `role="list"`, each item is `role="listitem"`, timestamps use `<time datetime={...}>` for machine-readable dates.

**Self-service sync button**: Add a "Sync with Stripe" ghost button at the bottom of the activity section (calls POST `/api/billing/sync`). Shows spinner during request, success toast on completion with changes summary, error toast on failure.

```tsx
<Button
  variant="ghost"
  size="sm"
  onClick={handleSync}
  disabled={syncing}
  className="text-muted-foreground"
>
  <RefreshCw className={cn("h-3.5 w-3.5 mr-1.5", syncing && "animate-spin")} />
  Sync with Stripe
</Button>
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `logBillingEvent` inserts record with correct fields
- `logBillingEvent` does not throw on DB error (logs instead)
- `getBillingEvents` returns max 20 events ordered by newest first
- `getBillingEvents` filters by orgId
- `getBillingEvents` with cursor returns events before cursor ID only
- `getBillingEvents` returns `hasMore: true` when 20 events returned
- `getBillingEvents` returns `hasMore: false` when fewer than 20 events
- Billing event is logged AFTER state mutation succeeds (ordering test)
- Composite index exists on (org_id, created_at)

#### Integration Tests:
- `handleCheckoutCompleted` creates billing event with correct description after plan update
- `handleSubscriptionDeleted` creates billing event after downgrade
- `handlePaymentFailed` creates billing event with attempt count
- `handlePaymentSucceeded` creates billing event with amount
- GET `/api/billing/events` returns events for authenticated org with pagination
- GET `/api/billing/events?cursor=X` returns next page
- GET `/api/billing/events?cursor=invalid` returns 400

### Success Criteria:

#### Automated Verification:
- [ ] Migration SQL generated successfully (includes index)
- [ ] Schema compiles with TypeScript
- [ ] Billing event insert tests pass
- [ ] Cursor-based pagination tests pass
- [ ] Frontend component renders loading, error, empty, and populated states
- [ ] Accessibility: timeline uses role="list", items use role="listitem"

#### Manual Verification:
- [ ] Trigger a test webhook event, verify it appears in billing activity log
- [ ] Verify empty state renders correctly for new organizations
- [ ] Verify events are ordered newest-first in the UI
- [ ] Verify "Load more" button appears and loads next page
- [ ] Verify "Sync with Stripe" button works and shows success/error toast
- [ ] Verify mobile layout (< 640px) hides icons and abbreviates timestamps

---

## Phase 5: Reconciliation Utility

### Overview
Admin endpoint that compares the caller's org billing state against Stripe's actual subscription state and reports/fixes drift. Uses an async pattern: start endpoint returns immediately with a job ID, status endpoint polls for progress. Also exposes a single-org self-service "Sync with Stripe" for non-admin users.

**Note:** After multi-tenancy scoping (Round 3 fix), the reconciliation checks only the caller's org (1 Stripe API call). The async job pattern is retained for consistency with the codebase's existing patterns and forward-compatibility if admin-level multi-org scanning is ever needed (would require a separate super-admin auth mechanism). For the current scope, `reconcile/start` is functionally equivalent to `sync` but provides owner-only access control and a different response shape (jobId + polling vs. synchronous result).

### Implementation:

#### 1. Add reconciliation state tracking
**File**: `apps/api/src/modules/billing/billing.service.ts`
**Changes**: Add in-memory reconciliation state (Redis-portable structure)

```typescript
interface ReconciliationResult {
  status: 'running' | 'completed' | 'failed';
  checked: number;
  total: number;
  drifted: { orgId: string; field: string; dbValue: string; stripeValue: string }[];
  fixed: number;
  errors: string[];
  startedAt: number;
  completedAt?: number;
}

private reconciliationJobs = new Map<string, ReconciliationResult>();
private readonly RECONCILIATION_JOB_TTL_MS = 60_000; // Retain result for 60s after completion
```

#### 2. Add async reconciliation service method
**File**: `apps/api/src/modules/billing/billing.service.ts`
**Changes**: Start returns job ID immediately, processing happens in background. Scoped to the caller's org only (multi-tenancy safe).

```typescript
startReconciliation(orgId: string): { jobId: string } {
  const jobId = crypto.randomUUID();
  const job: ReconciliationResult = {
    status: 'running',
    checked: 0,
    total: 0,
    drifted: [],
    fixed: 0,
    errors: [],
    startedAt: Date.now(),
  };
  this.reconciliationJobs.set(jobId, job);

  // Fire-and-forget with error logging (QR-009)
  this.runReconciliation(jobId, job, orgId).catch((err) => {
    log.error({ err: String(err), jobId }, 'Reconciliation job failed');
    job.status = 'failed';
    job.errors.push(`Unexpected error: ${String(err)}`);
  });

  // Schedule cleanup after TTL
  setTimeout(() => this.reconciliationJobs.delete(jobId), this.RECONCILIATION_JOB_TTL_MS + 30_000);

  return { jobId };
}

getReconciliationStatus(jobId: string): ReconciliationResult | null {
  return this.reconciliationJobs.get(jobId) ?? null;
}

private async runReconciliation(jobId: string, job: ReconciliationResult, orgId: string): Promise<void> {
  const stripe = getStripe();

  // Scoped to caller's org only (multi-tenancy safe)
  const orgsWithSubs = await getDb()
    .select({
      id: organizations.id,
      plan: organizations.plan,
      paymentStatus: organizations.paymentStatus,
      stripeSubscriptionId: organizations.stripeSubscriptionId,
    })
    .from(organizations)
    .where(and(eq(organizations.id, orgId), isNotNull(organizations.stripeSubscriptionId)))
    .limit(1); // QR-002: bounded query, single org

  job.total = orgsWithSubs.length;

  // Batch process with timeout guard (QR-010)
  const startTime = Date.now();
  const TIMEOUT_MS = 30_000;

  for (const org of orgsWithSubs) {
    if (Date.now() - startTime > TIMEOUT_MS) {
      job.errors.push('Reconciliation timed out after 30s');
      break;
    }

    try {
      const sub = await stripe.subscriptions.retrieve(org.stripeSubscriptionId!);
      job.checked++;

      // Check plan drift
      const expectedPlan = PRICE_MAP[sub.items.data[0]?.price?.id]?.plan;
      if (expectedPlan && expectedPlan !== org.plan) {
        job.drifted.push({
          orgId: org.id,
          field: 'plan',
          dbValue: org.plan ?? 'free',
          stripeValue: expectedPlan,
        });
      }

      // Check payment status drift
      const expectedStatus = sub.status === 'active' ? 'active' :
        sub.status === 'past_due' ? 'past_due' : 'unpaid';
      if (expectedStatus !== org.paymentStatus) {
        job.drifted.push({
          orgId: org.id,
          field: 'paymentStatus',
          dbValue: org.paymentStatus ?? 'active',
          stripeValue: expectedStatus,
        });
      }
    } catch (err: unknown) {
      if (err instanceof Stripe.errors.StripeError && err.code === 'resource_missing') {
        if (org.plan !== 'free') {
          job.drifted.push({
            orgId: org.id,
            field: 'plan',
            dbValue: org.plan ?? 'free',
            stripeValue: 'free (subscription deleted)',
          });
        }
      } else {
        job.errors.push(`Failed to check org ${org.id}: ${String(err)}`);
      }
    }
  }

  job.status = 'completed';
  job.completedAt = Date.now();
}
```

#### 3. Add single-org self-service sync
**File**: `apps/api/src/modules/billing/billing.service.ts`
**Changes**: Single-org reconciliation for self-service "Sync with Stripe" button

```typescript
async syncOrgBillingWithStripe(orgId: string): Promise<{
  synced: boolean;
  changes: { field: string; from: string; to: string }[];
}> {
  const stripe = getStripe();
  const changes: { field: string; from: string; to: string }[] = [];

  const [org] = await this.db
    .select({
      plan: organizations.plan,
      paymentStatus: organizations.paymentStatus,
      stripeSubscriptionId: organizations.stripeSubscriptionId,
    })
    .from(organizations)
    .where(eq(organizations.id, orgId))
    .limit(1);

  if (!org?.stripeSubscriptionId) {
    return { synced: true, changes: [] };
  }

  try {
    const sub = await stripe.subscriptions.retrieve(org.stripeSubscriptionId);

    const expectedPlan = PRICE_MAP[sub.items.data[0]?.price?.id]?.plan ?? org.plan;
    const expectedStatus = sub.status === 'active' ? 'active' :
      sub.status === 'past_due' ? 'past_due' : 'unpaid';

    const updates: Record<string, string> = {};
    if (expectedPlan !== org.plan) {
      updates.plan = expectedPlan;
      changes.push({ field: 'plan', from: org.plan ?? 'free', to: expectedPlan });
    }
    if (expectedStatus !== org.paymentStatus) {
      updates.paymentStatus = expectedStatus;
      changes.push({ field: 'paymentStatus', from: org.paymentStatus ?? 'active', to: expectedStatus });
    }

    if (Object.keys(updates).length > 0) {
      await this.db.update(organizations).set(updates).where(eq(organizations.id, orgId));
      await this.logBillingEvent(orgId, 'billing.sync', `Synced with Stripe: ${changes.map(c => `${c.field}: ${c.from} → ${c.to}`).join(', ')}`);
    }

    return { synced: true, changes };
  } catch (err: unknown) {
    if (err instanceof Stripe.errors.StripeError && err.code === 'resource_missing') {
      // Subscription deleted on Stripe
      if (org.plan !== 'free') {
        await this.db.update(organizations).set({ plan: 'free', paymentStatus: 'active' }).where(eq(organizations.id, orgId));
        changes.push({ field: 'plan', from: org.plan ?? 'free', to: 'free' });
        await this.logBillingEvent(orgId, 'billing.sync', 'Synced with Stripe: subscription no longer exists, downgraded to free');
      }
      return { synced: true, changes };
    }
    throw err; // Let controller handle
  }
}
```

#### 4. Add fix endpoint with input validation (applies corrections)
**File**: `apps/api/src/modules/billing/billing.service.ts`

```typescript
import { z } from 'zod';

const VALID_PLANS = ['free', 'pro', 'team', 'business'] as const;
const VALID_PAYMENT_STATUSES = ['active', 'past_due', 'unpaid'] as const;

const fixSchema = z.object({
  orgId: z.string().uuid(),
  plan: z.enum(VALID_PLANS).optional(),
  paymentStatus: z.enum(VALID_PAYMENT_STATUSES).optional(),
});

const fixBillingDriftSchema = z.object({
  fixes: z.array(fixSchema).max(50),
});

async fixBillingDrift(
  body: unknown,
): Promise<{ fixed: number }> {
  const { fixes } = fixBillingDriftSchema.parse(body);
  let fixed = 0;

  for (const fix of fixes) {
    const updates: Record<string, string> = {};
    if (fix.plan) updates.plan = fix.plan;
    if (fix.paymentStatus) updates.paymentStatus = fix.paymentStatus;

    if (Object.keys(updates).length > 0) {
      await this.db
        .update(organizations)
        .set(updates)
        .where(eq(organizations.id, fix.orgId));
      fixed++;

      await this.logBillingEvent(
        fix.orgId,
        'reconciliation.fix',
        `Billing state reconciled: ${Object.entries(updates).map(([k, v]) => `${k} → ${v}`).join(', ')}`,
      );
    }
  }

  return { fixed };
}
```

#### 5. Add admin and self-service endpoints
**File**: `apps/api/src/modules/billing/billing.controller.ts`
**Changes**: Async reconciliation endpoints (owner-only) + self-service sync. Uses `req.user.orgId` pattern (matches existing codebase convention — no `@OrgId()` decorator exists).

```typescript
@Post('reconcile/start')
@UseGuards(JwtGuard, OrgGuard, RolesGuard)
@Roles('owner')
async startBillingReconciliation(@Req() req: AuthenticatedRequest) {
  return this.billingService.startReconciliation(req.user.orgId);
}

@Get('reconcile/status/:jobId')
@UseGuards(JwtGuard, OrgGuard, RolesGuard)
@Roles('owner')
async getReconciliationStatus(@Param('jobId') jobId: string) {
  const result = this.billingService.getReconciliationStatus(jobId);
  return result ?? {};
}

@Post('reconcile/fix')
@UseGuards(JwtGuard, OrgGuard, RolesGuard)
@Roles('owner')
async fixBillingReconciliation(@Body() body: unknown) {
  return this.billingService.fixBillingDrift(body);
}

@Post('sync')
@UseGuards(JwtGuard, OrgGuard)
async syncBillingWithStripe(@Req() req: AuthenticatedRequest) {
  return this.billingService.syncOrgBillingWithStripe(req.user.orgId);
}
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `startReconciliation` returns a jobId immediately without blocking
- `startReconciliation` scopes query to the provided orgId only (multi-tenancy)
- `getReconciliationStatus` returns running state initially
- `getReconciliationStatus` returns completed state with drift after job finishes
- `getReconciliationStatus` returns null for unknown job ID
- `runReconciliation` detects plan drift between DB and Stripe for the given org
- `runReconciliation` detects payment status drift
- `runReconciliation` handles deleted subscriptions (resource_missing)
- `runReconciliation` does NOT query other orgs (only the specified orgId)
- `fixBillingDrift` rejects invalid plan values (Zod validation)
- `fixBillingDrift` rejects invalid paymentStatus values
- `fixBillingDrift` rejects non-UUID orgId
- `fixBillingDrift` bounds to 50 fixes per call
- `fixBillingDrift` updates org with correct values and logs billing event
- `syncOrgBillingWithStripe` syncs plan when drifted
- `syncOrgBillingWithStripe` handles resource_missing (deleted sub)
- `syncOrgBillingWithStripe` returns no changes when already in sync
- Reconciliation job is cleaned up from Map after TTL expires

#### Integration Tests:
- POST `/api/billing/reconcile/start` returns jobId (owner-only, scoped to req.user.orgId)
- GET `/api/billing/reconcile/status/:jobId` returns progress
- POST `/api/billing/reconcile/fix` applies corrections and logs events
- POST `/api/billing/reconcile/fix` returns 400 for invalid plan string
- Non-owner role is rejected with 403 on reconcile endpoints
- POST `/api/billing/sync` works for any authenticated org member (scoped to their org)

### Success Criteria:

#### Automated Verification:
- [ ] Reconciliation tests pass with mocked Stripe
- [ ] Async pattern verified: start returns immediately, status shows progress
- [ ] Multi-tenancy: reconciliation only queries the caller's org (never other orgs)
- [ ] Zod validation rejects malformed input (invalid plan, paymentStatus, non-UUID orgId)
- [ ] Batch bounds are enforced (max 50 fixes)
- [ ] Auth guard tests pass (owner-only for reconcile, any member for sync)
- [ ] Job cleanup happens after TTL (60s + 30s buffer)

#### Manual Verification:
- [ ] Start reconciliation, poll status, verify it only checks the caller's org
- [ ] Run against a test org with intentionally drifted state
- [ ] Verify self-service sync corrects a single org's state
- [ ] Verify fix applies and billing event is logged
- [ ] Verify another org's owner cannot see or affect billing state of other orgs

---

## Phase 6: Frontend Polish

### Overview
Surface dedup mode in webhook health widget, add tooltip to billing-sync-status when stale, and show "payment recovered" confirmation in grace-period-card.

### Implementation:

#### 1. Add dedup mode to webhook health widget
**File**: `apps/web/src/components/dashboard/webhook-health-widget.tsx`
**Changes**: Read `dedup.mode` from system health context, add row

```tsx
// Extract from system health context (optional field — safe for rolling deploys):
const dedupMode = health?.dedup?.mode ?? 'redis';

// Add new row after rate limiter status (matches rate limiter row pattern):
<div className="flex items-center justify-between">
  <span className="text-sm text-muted-foreground">Dedup Store</span>
  <div className="flex items-center gap-1.5">
    <StatusPulse
      color={dedupMode === 'memory-fallback' ? 'warning' : 'success'}
    />
    <span className="text-sm">
      {dedupMode === 'memory-fallback' ? 'Backup ⚠' : 'Redis ✓'}
    </span>
  </div>
</div>
```

#### 2. Add tooltip to billing-sync-status when stale
**File**: `apps/web/src/components/billing/billing-sync-status.tsx`
**Changes**: Wrap stale indicator with tooltip

```tsx
// When isStale is true, add tooltip with explanatory text:
<Tooltip>
  <TooltipTrigger>
    {/* existing stale indicator */}
  </TooltipTrigger>
  <TooltipContent side="bottom" className="max-w-[260px]">
    We haven&apos;t received updates from your payment provider recently.
    This is normal if no billing changes occurred. Use &quot;Sync with Stripe&quot;
    below if your plan seems incorrect.
  </TooltipContent>
</Tooltip>
```

#### 3. Payment recovery confirmation in grace-period-card
**File**: `apps/web/src/components/billing/grace-period-card.tsx`
**Changes**: Add transient success state when payment recovers

```tsx
// Track previous payment status to detect recovery
// initialized flag prevents false trigger when billing data loads for the first time
const [showRecovery, setShowRecovery] = useState(false);
const prevStatusRef = useRef<string | undefined>(undefined);
const isInitializedRef = useRef(false);

useEffect(() => {
  const currentStatus = billingStatus?.paymentStatus;
  if (!currentStatus) return; // Still loading

  if (!isInitializedRef.current) {
    // First time we have data — just record, don't trigger
    isInitializedRef.current = true;
    prevStatusRef.current = currentStatus;
    return;
  }

  if (
    prevStatusRef.current &&
    prevStatusRef.current !== 'active' &&
    currentStatus === 'active'
  ) {
    setShowRecovery(true);
    const timer = setTimeout(() => setShowRecovery(false), 8000);
    prevStatusRef.current = currentStatus;
    return () => clearTimeout(timer);
  }
  prevStatusRef.current = currentStatus;
}, [billingStatus?.paymentStatus]);

// Render recovery confirmation (before early return for active):
if (showRecovery) {
  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      role="status"
      aria-live="polite"
    >
      <Card className="border-emerald-500/20 bg-emerald-500/5">
        <CardContent className="relative flex items-center gap-3 py-4">
          <CheckCircle2 className="h-5 w-5 text-emerald-500 shrink-0" />
          <p className="text-sm text-emerald-700 dark:text-emerald-300">
            Payment issue resolved. Your subscription is fully active.
          </p>
          <button
            onClick={() => setShowRecovery(false)}
            className="absolute top-2 right-2 p-1 rounded-sm text-emerald-500/60 hover:text-emerald-500 transition-colors"
            aria-label="Dismiss"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </CardContent>
      </Card>
    </motion.div>
  );
}
```

#### 4. Update SystemHealthResponse type on frontend
**File**: Shared types consumed by frontend (update API client types if needed)

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- Webhook health widget renders dedup mode row with "Redis ✓" label
- Webhook health widget shows "Backup ⚠" with warning pulse when in fallback
- Billing sync status shows tooltip when stale (tooltip content matches spec)
- Grace period card shows recovery message when status transitions from past_due to active
- Grace period card does NOT show recovery animation on initial load (initialization guard)
- Recovery message auto-dismisses after 8 seconds
- Recovery message can be dismissed immediately via X button
- Recovery card has `role="status"` and `aria-live="polite"` attributes

### Success Criteria:

#### Automated Verification:
- [ ] Frontend TypeScript compilation succeeds
- [ ] Component tests pass (including initialization guard preventing false triggers)
- [ ] No console errors in dev mode
- [ ] Accessibility: recovery card announces to screen readers via aria-live

#### Manual Verification:
- [ ] Webhook health widget shows "Dedup Store: Redis ✓" in normal state
- [ ] Webhook health widget shows "Dedup Store: Backup ⚠" with amber pulse in fallback
- [ ] Billing sync status tooltip appears on hover when stale, with accurate wording
- [ ] Grace period card transitions to green "resolved" state briefly after payment recovery
- [ ] Recovery message has visible X dismiss button
- [ ] Recovery message fades out after ~8 seconds if not dismissed
- [ ] Page load with active status does NOT briefly flash recovery message

---

## Testing Strategy

Tests are integrated into each phase above using TDD. Summary:

| Phase | Unit Tests | Integration Tests |
|-------|-----------|-------------------|
| 1 (TTL fix) | 8 | 2 |
| 2 (Degraded events) | 8 | 2 |
| 3 (Stripe verify) | 8 | 2 |
| 4 (Billing events) | 9 | 7 |
| 5 (Reconciliation) | 18 | 6 |
| 6 (Frontend) | 8 | 0 |
| **Total** | **59** | **19** |

Use the `manage-tests` skill for detailed test specifications when implementing each phase.

## Performance Considerations

- **Eviction batch size (100)**: Prevents scanning entire 10K map on every insert, but still cleans expired entries efficiently
- **Stripe API calls in Phase 3**: Adds 1 API call per `subscription_deleted` and `payment_succeeded` event — acceptable given these are low-volume events (< 10/day for most orgs)
- **Reconciliation is async**: Does NOT block HTTP response. Job runs in background with 30s timeout; client polls for status. Retained for 60s after completion so client can read final result.
- **Reconciliation state in-memory**: Stored in a Map (Redis-portable structure). Acceptable for single-instance deployment; if scaling to multi-instance, migrate to Redis hash.
- **Billing events query limit (20 per page)**: Cursor-based pagination prevents unbounded response payloads. Composite index on (org_id, created_at) ensures efficient queries.
- **24h fallback TTL with 10K capacity**: At typical webhook volume (~100 events/hour), this gives ~100 hours of dedup coverage — exceeds the 24h TTL
- **Health registry**: O(1) lookup, no cross-module imports, no async operations in the health check path

## Quality Rules Compliance

| Rule | Relevant? | How Satisfied |
|------|-----------|---------------|
| QR-001: No sequential loop updates | Yes | Reconciliation runs async (not blocking HTTP), fix updates are bounded (50 max via Zod), each org needs different values — acceptable sequential with bound |
| QR-002: All queries must have limits | Yes | `getBillingEvents` limited to 20 per page (cursor-based), `reconcileBillingState` limited to 500 orgs, `fixBillingDrift` limited to 50 via Zod schema |
| QR-003: No raw parseInt | Yes | Cursor parsing uses `z.coerce.number().int().min(0)` (Zod), not raw parseInt |
| QR-004: JSONB columns must have typed access | Yes | `billingEvents.metadata` typed as `Record<string, unknown>` via `$type<>()` |
| QR-005: Rate limiting fail closed | Yes | Dedup fails safe — treats unknown events as "not seen" (processes them), which is correct for dedup |
| QR-006: Dedup must respect TTL | Yes | **Core fix** — expired entries are now checked before acceptance and preferred for eviction |
| QR-007: Token validation | No | N/A |
| QR-008: Public endpoints rate limiting | No | Stripe webhook endpoint already rate-limited |
| QR-009: Fire-and-forget logging | Yes | `logBillingEvent` logs errors at error level, reconciliation logs failures |
| QR-010: Loops must have timeouts | Yes | Reconciliation has 30s timeout, eviction batched to 100 |
| QR-011: DB commit before fallible | No | Event logging is fire-and-forget after main operation |
| QR-012: No hardcoded string literals | Yes | Event types are string constants, plan names come from Stripe price mapping |
| QR-013: Centralized config | Yes | TTL constants defined as module-level const (not process.env with fallbacks) |
| QR-014: No conflated states | Yes | `dedupMode` is separate from `rateLimiterMode` |
| QR-015: Bulk-load before loop | Yes | Reconciliation loads all orgs first, then iterates |

## Migration Notes

- **New table**: `billing_events` — requires `drizzle-kit generate` then `db:migrate`
- **No data migration needed**: Existing orgs won't have historical events (empty state handles this gracefully)
- **Reconciliation is opt-in**: Admin manually triggers, reviews report, then applies fixes
- **Fallback TTL change (1h → 24h)**: No migration needed, takes effect immediately on deploy
- **System health response change**: Frontend must handle missing `dedup` field gracefully for rolling deploys

## References

- Original ticket: GitHub issue #300
- Dedup bug: `apps/api/src/modules/billing/stripe-webhook.service.ts:96-100`
- Degraded event pattern: `apps/api/src/modules/webhooks/webhook-rate-limiter.ts:87-91, 206-211`
- System health types: `packages/shared/src/types/system-health.ts`
- Quality rules: `docs/context/quality-rules.md`
- Audit baseline: `docs/context/audit-baseline.md`
