## AI Context Summary

- **Purpose**: Fix silent billing tracking failure where Stripe webhook uses customer ID as org ID for last-processed key, plus add billing health observability
- **Use When**: Implementing issue #334 — Stripe webhook org ID resolution, billing health UI, and webhook observability
- **Key Components**: StripeWebhookService, BillingService, BillingSyncStatus, BillingHealthCard, CommandPalette, SystemHealthResponse
- **Critical Dependencies**: Redis, Drizzle ORM (organizations table with new index), Stripe webhook events, BillingService handlers
- **Common Patterns**: `db.select().from(organizations).where(eq(organizations.stripeCustomerId, customerId)).limit(1)`, usePoll hook, OpsHealthStrip card pattern, StatusPulse, GSAP stagger
- **Related Files**: `apps/api/src/modules/billing/stripe-webhook.service.ts`, `apps/api/src/modules/billing/billing.service.ts`, `apps/api/src/modules/billing/stripe-webhook.processor.ts`, `apps/web/src/components/billing/billing-sync-status.tsx`, `packages/shared/src/types/system-health.ts`

# Issue #334: Stripe Webhook Org ID Resolution & Billing Health Observability

## Skills To Be Used

- **manage-tests**: Use when implementing test files across all phases

## Overview

The `StripeWebhookService.updateLastProcessedAt` method (line 226-228) falls back to using the Stripe customer ID (`cus_abc123`) as the org ID when `metadata.orgId` is missing. Since `getLastProcessedAt(orgId)` is always called with a real org UUID, these keys are never matched — making dedup/tracking silently broken for events without metadata.

This plan fixes the root cause, adds a database index for the new lookup, eliminates the duplicate call while preserving queue-processor compatibility, adds belt-and-suspenders tracking from billing handlers, updates the frontend to surface billing health with user-centric copy, adds a navigable Billing Health card to the dashboard, and integrates with the command palette.

## Current State Analysis

### Key Discoveries:

- **Bug location**: `stripe-webhook.service.ts:226-228` — fallback `orgId = obj.customer` stores key under `cus_*` prefix
- **Duplicate call**: `updateLastProcessedAt` called at both `processEventWithDedup:85` AND `processEvent:117`
- **Queue processor calls processEvent directly**: `stripe-webhook.processor.ts:25,39` — the `StripeWebhookProcessor` calls `processEvent` (not `processEventWithDedup`), so removing the call from `processEvent` would break tracking for queued events
- **No index on stripeCustomerId**: `packages/db/src/schema/organizations.ts:12` — `varchar('stripe_customer_id', { length: 255 })` has no index, causing full table scans on lookup
- **Existing pattern**: `BillingService` already resolves org by `stripeCustomerId` in 4 handlers (lines 267, 336, 434, 501) using `db.select().from(organizations).where(eq(organizations.stripeCustomerId, customerId)).limit(1)`
- **Broken test**: `stripe-webhook.service.test.ts:299-318` explicitly asserts the broken behavior (`expect key to be cus_abc`)
- **Frontend hides failures**: `billing-sync-status.tsx:19` returns `null` when `lastProcessed === null` — paid customers see nothing
- **Stale threshold too aggressive**: 48-hour staleness (line 21) fires false warnings for monthly billing customers
- **Sync doesn't refresh key**: `syncOrgBillingWithStripe` (billing.service.ts:821-878) updates plan/status but never touches the last-processed Redis key
- **Health endpoint exists**: `GET /api/billing/health` returns `syncStatus` and `dedupMode` but not webhook-specific tracking data
- **Command palette**: Uses `Command[]` array with `{ id, label, icon, group, action }` structure (command-palette.tsx:42-48). Quick Access commands follow "View [noun]" or "[Noun] status" naming patterns
- **Dashboard cards use `bg-surface-secondary` and `p-5`**: Confirmed in `OpsHealthStrip`, `WebhookHealthWidget`, `QuickStatsPanel`, `UsageBars`
- **OpsHealthStrip cards are all `<Link>` components**: With `hover:border-accent/30 hover:-translate-y-px` and `focus-visible:ring-2`
- **`system.degraded` events require `orgId`**: `SystemAlertListener.handleDegraded` at line 32 expects `{ orgId: string; type: string; message: string }` and uses `payload.orgId` for notification routing

## What We're NOT Doing

- No changes to the Stripe webhook verification or queue routing logic
- No changes to the dedup mechanism itself (TTL, NX set, fallback map)
- No breaking changes to existing API contracts (only additive fields)
- No new API endpoints (extending existing `/api/billing/health` and `/api/billing/webhook-status`)
- No exposing internal system terms (`dedupMode`, `fallbackCount`) in user-facing UI copy

## Implementation Approach

1. Add database index on `stripe_customer_id` (prerequisite for performant lookups)
2. Fix the root cause (resolve org via DB lookup) while keeping queue-processor compatibility
3. Add belt-and-suspenders tracking from billing handlers that already have the org
4. Update frontend to surface all billing states with user-centric language
5. Add navigable Billing Health card with proper error/empty/loading states
6. Wire into command palette with correct naming conventions

---

## Phase 0: Database Index Migration

### Overview
Add an index on `organizations.stripe_customer_id` to support the new DB lookup in `updateLastProcessedAt` without full table scans. This column is already queried in 4+ billing handlers but has never been indexed.

### Implementation:

#### 1. Generate Drizzle migration
**Command**: `pnpm --filter @tinyops/db drizzle-kit generate`

The migration SQL should be:
```sql
CREATE INDEX CONCURRENTLY IF NOT EXISTS "organizations_stripe_customer_id_idx"
ON "organizations" ("stripe_customer_id");
```

Note: Use `CONCURRENTLY` to avoid locking the table during index creation on production.

#### 2. Apply migration
**Command**: `DATABASE_URL=<from apps/api/.env.local> pnpm --filter @tinyops/db db:migrate`

### Tests (write alongside implementation — TDD):

#### Automated Verification:
- [ ] Migration file generated in `packages/db/drizzle/` directory
- [ ] Migration applies cleanly against local database
- [ ] `SELECT indexname FROM pg_indexes WHERE tablename = 'organizations' AND indexdef LIKE '%stripe_customer_id%'` returns the new index

### Success Criteria:

#### Automated Verification:
- [ ] Index exists after migration
- [ ] Existing queries still work (no regressions)

#### Manual Verification:
- [ ] `EXPLAIN ANALYZE` on `SELECT id FROM organizations WHERE stripe_customer_id = 'cus_test'` shows Index Scan (not Seq Scan)

---

## Phase 1: Core Bug Fix — Org ID Resolution

### Overview
Fix `updateLastProcessedAt` to resolve org from DB when metadata lacks orgId. Remove the duplicate call from `processEventWithDedup` (keeping the one in `processEvent` for queue-processor compatibility). Add structured logging and a fallback counter for unmatchable events. Extract Redis key prefixes to constants per QR-012.

### Implementation:

#### 1. Extract Redis key constants to shared billing constants file (QR-012 compliance)
**File**: `apps/api/src/modules/billing/billing.constants.ts` (new file)
**Changes**: Shared constants avoid coupling BillingService → StripeWebhookService

```typescript
export const LAST_PROCESSED_KEY_PREFIX = 'stripe-webhook:last-processed:';
export const FALLBACK_COUNT_KEY = 'stripe-webhook:fallback-count';
```

Import in both `stripe-webhook.service.ts` and `billing.service.ts`:
```typescript
import { LAST_PROCESSED_KEY_PREFIX, FALLBACK_COUNT_KEY } from './billing.constants';
```

#### 2. Add `resolveOrgIdByCustomerId` to BillingService
**File**: `apps/api/src/modules/billing/billing.service.ts`
**Changes**: Add a reusable method that encapsulates the existing query pattern

```typescript
async resolveOrgIdByCustomerId(customerId: string): Promise<string | null> {
  const db = getDb();
  const [org] = await db
    .select({ id: organizations.id })
    .from(organizations)
    .where(eq(organizations.stripeCustomerId, customerId))
    .limit(1);
  return org?.id ?? null;
}
```

#### 3. Add in-memory cache for customer-to-org resolution
**File**: `apps/api/src/modules/billing/stripe-webhook.service.ts`
**Changes**: Add a short-lived cache to avoid redundant DB queries during webhook bursts

```typescript
private readonly orgCache = new Map<string, { orgId: string | null; expiresAt: number }>();
private static readonly ORG_CACHE_TTL_MS = 60_000; // 60 seconds

private async resolveOrgFromCustomer(customerId: string): Promise<string | null> {
  const cached = this.orgCache.get(customerId);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.orgId;
  }

  const orgId = await this.billingService.resolveOrgIdByCustomerId(customerId);
  this.orgCache.set(customerId, { orgId, expiresAt: Date.now() + StripeWebhookService.ORG_CACHE_TTL_MS });

  // Evict oldest entries if cache grows beyond reasonable bounds
  if (this.orgCache.size > 500) {
    const firstKey = this.orgCache.keys().next().value;
    if (firstKey) this.orgCache.delete(firstKey);
  }

  return orgId;
}
```

#### 4. Fix `updateLastProcessedAt` in StripeWebhookService
**File**: `apps/api/src/modules/billing/stripe-webhook.service.ts`
**Changes**: Replace customer ID fallback with cached DB lookup, add structured logging

```typescript
private async updateLastProcessedAt(event: Stripe.Event): Promise<void> {
  if (!this.redis) return;

  const obj = event.data.object as unknown as Record<string, unknown>;
  let orgId: string | undefined;

  if (obj.metadata && typeof obj.metadata === 'object') {
    orgId = (obj.metadata as Record<string, string>).orgId;
  }

  if (!orgId && typeof obj.customer === 'string') {
    const resolved = await this.resolveOrgFromCustomer(obj.customer);
    if (resolved) {
      orgId = resolved;
    } else {
      log.warn(
        { eventId: event.id, eventType: event.type, customerId: obj.customer },
        'Stripe event has no orgId metadata and customer ID not found in DB — skipping last-processed tracking',
      );
      await this.incrementFallbackCount();
      return;
    }
  }

  if (!orgId) return;

  try {
    await this.redis.set(
      `${LAST_PROCESSED_KEY_PREFIX}${orgId}`,
      Date.now().toString(),
      'EX',
      30 * 24 * 60 * 60,
    );
  } catch (err) {
    log.debug({ err: String(err), orgId }, 'Failed to set last-processed key — best-effort tracking');
  }
}
```

#### 5. Add fallback count tracking
**File**: `apps/api/src/modules/billing/stripe-webhook.service.ts`
**Changes**: Add Redis counter for events that couldn't be tracked. Log at debug level on failure (QR-009 spirit).

```typescript
private async incrementFallbackCount(): Promise<void> {
  if (!this.redis) return;
  try {
    await this.redis.incr(FALLBACK_COUNT_KEY);
    await this.redis.expire(FALLBACK_COUNT_KEY, 7 * 24 * 60 * 60); // 7-day rolling window
  } catch (err) {
    log.debug({ err: String(err) }, 'Failed to increment billing fallback count');
  }
}

async getFallbackCount(): Promise<number> {
  if (!this.redis) return 0;
  try {
    const count = await this.redis.get(FALLBACK_COUNT_KEY);
    return count ? parseInt(count, 10) : 0;
  } catch {
    return 0;
  }
}
```

#### 6. Remove duplicate `updateLastProcessedAt` call from `processEventWithDedup`
**File**: `apps/api/src/modules/billing/stripe-webhook.service.ts`
**Changes**: Remove the call at line 85 in `processEventWithDedup()` — keep the one at line 117 in `processEvent()`

**Rationale**: The `StripeWebhookProcessor` (queue processor) calls `processEvent` directly (lines 25, 39 of `stripe-webhook.processor.ts`). If we removed the call from `processEvent`, queue-processed events would never get tracking updated. By keeping it in `processEvent` and removing from `processEventWithDedup`, we ensure both paths work correctly and there is exactly one call per event.

```typescript
private async processEventWithDedup(event: Stripe.Event): Promise<void> {
  const isDuplicate = await this.tryMarkProcessed(event.id);
  if (isDuplicate) return;

  try {
    await this.processEvent(event);
  } catch (error) {
    await this.unmarkProcessed(event.id);
    throw error;
  }
  // Removed: updateLastProcessedAt — already called inside processEvent
}
```

#### 7. Update existing test mocks
**File**: `apps/api/src/modules/billing/stripe-webhook.service.test.ts`
**Changes**: 
- Update test at line 299-318 to expect resolved org UUID (mock `billingService.resolveOrgIdByCustomerId` returning `'org-resolved-123'`)
- Ensure mock billing service includes `resolveOrgIdByCustomerId` method
- Add `webhookQueue` as 4th constructor param in ALL 10 existing `new mod.StripeWebhookService(...)` constructor calls throughout the test file (pass `{} as never` for each). The test currently uses 3-arg construction at lines 44, 163, 178, 198, 214, 276, 283, 305, 321, 338 — all need the 4th param.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- **updateLastProcessedAt with metadata.orgId**: Verify key uses the UUID from metadata (existing test at line 285-297 should still pass)
- **updateLastProcessedAt with customer ID (DB hit)**: Mock `resolveOrgIdByCustomerId` returning a UUID → verify key uses the resolved UUID
- **updateLastProcessedAt with customer ID (DB miss)**: Mock returning null → verify NO Redis write, fallback count incremented, log.warn called
- **updateLastProcessedAt with no orgId and no customer**: Verify early return, no Redis interaction
- **resolveOrgFromCustomer caches results**: Call twice with same customer ID → verify DB called only once
- **resolveOrgFromCustomer cache expires after 60s**: Verify cache miss after TTL
- **processEventWithDedup does NOT call updateLastProcessedAt directly**: Verify only `processEvent` calls it
- **resolveOrgIdByCustomerId**: Unit test the new BillingService method (existing org, missing org)
- **Redis key uses constant prefix**: Verify key starts with `LAST_PROCESSED_KEY_PREFIX`

#### Integration Tests:
- **Full webhook flow with metadata**: Event with `metadata.orgId` → key stored correctly
- **Full webhook flow without metadata but with customer**: Event without metadata → DB lookup → key stored under resolved UUID
- **Full webhook flow with unknown customer**: Event with unknown customer → no key stored, fallback count incremented
- **Queue-processed event**: Processor calls `processEvent` directly → tracking still works

### Success Criteria:

#### Automated Verification:
- [ ] All existing tests pass (line 299-318 test updated)
- [ ] New tests for DB-lookup path and cache pass
- [ ] `pnpm --filter @tinyops/api typecheck` passes
- [ ] `pnpm --filter @tinyops/api lint` passes
- [ ] Zero `stripe-webhook:last-processed:cus_*` keys would be created by new events

#### Manual Verification:
- [ ] Send test webhook with `metadata.orgId` → verify key stored under UUID
- [ ] Send test webhook without metadata → verify DB lookup resolves correctly
- [ ] Send test webhook with unknown customer → verify graceful skip with log warning

---

## Phase 2: Belt-and-Suspenders — BillingService Handler Updates

### Overview
Since all billing handlers already resolve the org via `stripeCustomerId`, they should ALSO update the last-processed key. This provides redundancy: if the DB lookup cache misses or `updateLastProcessedAt` hits an edge case, the handlers still ensure correct tracking. Also makes "Sync with Stripe" refresh the key.

### Implementation:

#### 1. Inject Redis into BillingService
**File**: `apps/api/src/modules/billing/billing.service.ts`
**Changes**: Add Redis injection. The Redis provider is `@Global()` from `RedisModule`, so no explicit module import needed.

```typescript
import type IORedis from 'ioredis';
import { Inject } from '@nestjs/common';

// In constructor:
constructor(
  @Inject('REDIS') private readonly redis: IORedis | null,
  // ... existing deps (NotificationsService, RecipientResolver, @InjectQueue)
)
```

**File**: `apps/api/src/modules/billing/billing.module.ts`
**Changes**: No changes needed — Redis is globally provided. However, verify that the module compiles correctly.

#### 2. Add `refreshLastProcessedKey` to BillingService
**File**: `apps/api/src/modules/billing/billing.service.ts`
**Changes**: Add private helper with debug-level logging on failure (QR-009 compliant)

```typescript
private async refreshLastProcessedKey(orgId: string): Promise<void> {
  if (!this.redis) return;
  try {
    await this.redis.set(
      `${LAST_PROCESSED_KEY_PREFIX}${orgId}`,
      Date.now().toString(),
      'EX',
      30 * 24 * 60 * 60,
    );
  } catch (err) {
    log.debug({ err: String(err), orgId }, 'Belt-and-suspenders Redis write failed — primary tracking not affected');
  }
}
```

Import the constant:
```typescript
import { LAST_PROCESSED_KEY_PREFIX } from './billing.constants';
```

#### 3. Call from billing handlers
**File**: `apps/api/src/modules/billing/billing.service.ts`
**Changes**: Add call at end of each handler after successful processing

- `handleSubscriptionUpdated` (after line 296): `await this.refreshLastProcessedKey(org.id);`
- `handleSubscriptionDeleted` (after processing): `await this.refreshLastProcessedKey(org.id);`
- `handlePaymentFailed` (after processing): `await this.refreshLastProcessedKey(org.id);`
- `handlePaymentSucceeded` (after processing): `await this.refreshLastProcessedKey(org.id);`
- `handleCheckoutCompleted` (uses `session.metadata?.orgId`): `if (orgId) await this.refreshLastProcessedKey(orgId);`

#### 4. Make "Sync with Stripe" refresh the tracking key
**File**: `apps/api/src/modules/billing/billing.service.ts`
**Changes**: In `syncOrgBillingWithStripe`, update the last-processed key on successful sync

Add at line 866 (after successful sync, before return):
```typescript
await this.refreshLastProcessedKey(orgId);
```

This gives users an immediate escape hatch — clicking "Sync with Stripe" clears the stale indicator.

#### 5. Update test mocks for BillingService
**File**: `apps/api/src/modules/billing/billing.service.test.ts` (and any other tests instantiating BillingService)
**Changes**: Add REDIS token to test module providers

```typescript
// In test module setup:
{ provide: 'REDIS', useValue: mockRedis }
```

Where `mockRedis` is:
```typescript
const mockRedis = {
  set: vi.fn().mockResolvedValue('OK'),
  get: vi.fn().mockResolvedValue(null),
  incr: vi.fn().mockResolvedValue(1),
  expire: vi.fn().mockResolvedValue(1),
  del: vi.fn().mockResolvedValue(1),
};
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- **handleSubscriptionUpdated refreshes key**: Mock Redis, verify `set` called with correct org ID after handler completes
- **handlePaymentSucceeded refreshes key**: Same pattern
- **handlePaymentFailed refreshes key**: Same pattern
- **handleCheckoutCompleted refreshes key**: Verify uses `session.metadata.orgId`
- **syncOrgBillingWithStripe refreshes key**: Verify key updated after successful sync
- **Redis failure in refreshLastProcessedKey doesn't throw**: Mock Redis.set to throw → handler still completes
- **refreshLastProcessedKey logs at debug level on failure**: Verify log.debug called

#### Integration Tests:
- **Sync button flow**: Call POST /api/billing/sync → verify last-processed key updated in Redis

### Success Criteria:

#### Automated Verification:
- [ ] All billing handler tests pass with new Redis assertions
- [ ] No circular dependency errors at module initialization
- [ ] Type checking passes
- [ ] Existing billing service tests updated with REDIS mock — all pass

#### Manual Verification:
- [ ] Trigger a subscription.updated webhook → verify last-processed key shows correct org UUID
- [ ] Click "Sync with Stripe" in UI → verify stale indicator immediately clears

---

## Phase 3: Frontend — BillingSyncStatus Fix & Billing Health Response

### Overview
Fix the frontend component to never hide for paid customers, make the stale threshold plan-aware, extend the webhook-status endpoint to return richer data, use `usePoll` instead of one-shot fetch for live updates after sync, remove inert `AnimatePresence` wrappers, and add proper accessibility attributes.

### Implementation:

#### 1. `GET /api/billing/webhook-status` — no changes needed
**File**: `apps/api/src/modules/billing/billing.controller.ts`
**Changes**: None. This endpoint remains as-is, returning only `{ lastProcessedAt: number | null }`. The `fallbackCount` is a global (not per-org) counter and should NOT be exposed in per-org endpoints. It is only available via the admin-only `GET /api/billing/health` endpoint.

#### 2. Extend `GET /api/billing/health` response
**File**: `apps/api/src/modules/billing/billing.controller.ts`
**Changes**: Add billing webhook tracking data

```typescript
@Get('health')
@UseGuards(JwtGuard, RoleFreshnessGuard, OrgGuard, RolesGuard)
@Roles('owner', 'admin')
async getBillingHealth(@Req() req: AuthenticatedRequest) {
  const health = await this.billingService.getBillingHealthData(req.user.orgId);
  const dedupMode = this.webhookService.getDedupMode();
  const lastProcessed = await this.webhookService.getLastProcessedAt(req.user.orgId);
  const fallbackCount = await this.webhookService.getFallbackCount();
  const sparkline = await this.billingService.getBillingEventSparkline(req.user.orgId);
  return {
    ...health,
    dedupMode,
    lastProcessedAt: lastProcessed.lastProcessedAt,
    fallbackCount,
    sparkline,
  };
}
```

#### 3. Update shared types for billing health
**File**: `packages/shared/src/types/enforcement-health.ts` (existing file — `BillingHealthResponse` already exists here at line 27)
**Changes**: Extend the existing `BillingHealthResponse` interface with new fields. Do NOT create a new file to avoid duplicate type names.

```typescript
// Extend existing BillingHealthResponse (already has syncStatus, lastEventAt, dedupMode):
export interface BillingHealthResponse {
  syncStatus: 'synced' | 'stale' | 'drift_detected' | 'unknown';
  lastEventAt: string | null;
  dedupMode: 'redis' | 'memory-fallback';
  lastProcessedAt: number | null;
  fallbackCount: number;
  sparkline: number[];
}
```

Add a separate type for the webhook-status endpoint (simpler, no admin fields):
```typescript
export interface BillingWebhookStatus {
  lastProcessedAt: number | null;
}
```

Export both from shared package index.

#### 4. Verify API client methods
**File**: `apps/web/src/lib/api-client.ts`
**Changes**: Both methods already exist (lines 351 and 1068). Update their return types to use the shared interfaces:

```typescript
// Already exists at line 351 — update return type:
async getWebhookStatus(): Promise<BillingWebhookStatus> { ... }

// Already exists at line 1068 — update return type:
async getBillingHealth(): Promise<BillingHealthResponse> { ... }
```

Import types from `@tinyops/shared`.

#### 5. Specify `billingInterval` data source
**File**: `apps/web/src/components/billing/billing-sync-status.tsx`
**Changes**: Derive `billingInterval` from the existing billing status context

The `billing-tab.tsx` already fetches billing status via `apiClient.getBillingStatus()` which returns the org's plan info. The billing interval can be derived from the Stripe subscription's `plan.interval` field.

**File**: `apps/api/src/modules/billing/billing.service.ts`
**Changes**: Add `billingInterval` to `getBillingStatus` response:

```typescript
// In getBillingStatus return, add:
billingInterval: subscription?.items?.data?.[0]?.plan?.interval ?? null,
```

This surfaces as `billingInterval: 'month' | 'year' | null` in the billing status response that the billing tab already consumes.

**File**: `apps/web/src/components/settings/billing-tab.tsx` (line ~110)
**Changes**: Update the `BillingSyncStatus` call site to pass the prop:

```tsx
// Replace: <BillingSyncStatus />
// With:
<BillingSyncStatus billingInterval={billingStatus?.billingInterval ?? null} />
```

Where `billingStatus` comes from the existing `useBillingStatus()` or the billing status API response already consumed in this component.

#### 6. Fix `BillingSyncStatus` component
**File**: `apps/web/src/components/billing/billing-sync-status.tsx`
**Changes**: Use `usePoll` for live updates (not one-shot fetch), plan-aware threshold, show "unavailable" state with user-centric guidance, remove inert `AnimatePresence`, add accessibility attributes, make clickable to scroll to activity log

```tsx
'use client';

import { motion } from 'framer-motion';
import { usePoll } from '@/hooks/use-poll';
import { apiClient } from '@/lib/api-client';
import { formatRelativeFromEpoch } from '@/lib/format-time';
import { Tooltip } from '@/components/ui/tooltip';
import type { BillingWebhookStatus } from '@tinyops/shared';

interface Props {
  billingInterval?: 'month' | 'year' | null;
}

export function BillingSyncStatus({ billingInterval }: Props) {
  const { data } = usePoll<BillingWebhookStatus>(
    () => apiClient.getWebhookStatus(),
    60_000,
  );

  if (!data) return null; // usePoll handles loading internally — null means initial load

  const lastProcessed = data.lastProcessedAt;

  // Plan-aware staleness: monthly = 35 days, yearly = 370 days, default = 7 days
  const staleThresholdMs = billingInterval === 'year'
    ? 370 * 24 * 60 * 60 * 1000
    : billingInterval === 'month'
      ? 35 * 24 * 60 * 60 * 1000
      : 7 * 24 * 60 * 60 * 1000;

  const handleClick = () => {
    const activitySection = document.getElementById('billing-activity');
    activitySection?.scrollIntoView({ behavior: 'smooth' });
  };

  if (lastProcessed === null) {
    return (
      <motion.button
        type="button"
        onClick={handleClick}
        initial={{ opacity: 0, height: 0 }}
        animate={{ opacity: 1, height: 'auto' }}
        className="flex items-center gap-2 text-2xs text-content-tertiary hover:opacity-80 transition-opacity"
        role="status"
        aria-live="polite"
      >
        <div className="h-1.5 w-1.5 rounded-full flex-shrink-0 bg-content-tertiary/50" />
        <span>Billing connected — waiting for first sync event</span>
      </motion.button>
    );
  }

  const isStale = Date.now() - lastProcessed > staleThresholdMs;
  const timeLabel = formatRelativeFromEpoch(lastProcessed);

  const indicator = (
    <motion.button
      type="button"
      onClick={handleClick}
      initial={{ opacity: 0, height: 0 }}
      animate={{ opacity: 1, height: 'auto' }}
      className="flex items-center gap-2 text-2xs text-content-tertiary hover:opacity-80 transition-opacity"
      role="status"
      aria-live="polite"
    >
      <div className={`h-1.5 w-1.5 rounded-full flex-shrink-0 ${isStale ? 'bg-warning' : 'bg-success'}`} />
      <span>Last Stripe event: {timeLabel ?? 'unknown'}</span>
    </motion.button>
  );

  if (isStale) {
    return (
      <Tooltip
        content="No recent billing activity. This is normal if no billing changes occurred. Use Sync with Stripe below if your plan seems incorrect."
        side="bottom"
      >
        {indicator}
      </Tooltip>
    );
  }

  return indicator;
}
```

Key changes from original:
- Uses `usePoll` (60s) so it auto-refreshes after sync without page reload
- `button` element for keyboard accessibility and click-to-scroll
- Removed inert `AnimatePresence` wrappers (no exit animations needed)
- "unavailable" state shows "Billing connected — waiting for first sync event" (user-centric)
- Default stale threshold changed from 48h to 7 days (less aggressive for unknown intervals)
- `role="status"` and `aria-live="polite"` for screen readers

#### 7. Add `id="billing-activity"` to BillingActivityLog and update sync copy
**File**: `apps/web/src/components/billing/billing-activity-log.tsx`
**Changes**: 
1. Add ID to the section element for scroll targeting:
```tsx
<section className="space-y-1" id="billing-activity">
```

2. Update the "no changes" sync result message (line 97) to guide users who still suspect an issue:
```tsx
// Replace:
setSyncResult('Your billing is up to date');
// With:
setSyncResult('Your billing is up to date. If this doesn’t look right, check the activity log below.');
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- **Renders "waiting for first sync event" when lastProcessed is null**: Verify text content and neutral dot
- **Renders success state when lastProcessed is recent**: Verify green dot and time label
- **Renders stale warning when over threshold**: Verify amber dot and tooltip
- **Monthly billing: no false stale at 5 days**: `billingInterval='month'`, lastProcessed 5 days ago → NOT stale
- **Monthly billing: stale at 36 days**: `billingInterval='month'`, lastProcessed 36 days ago → IS stale
- **Yearly billing: no false stale at 60 days**: `billingInterval='year'`, lastProcessed 60 days ago → NOT stale
- **Has role="status" and aria-live="polite"**: Accessibility check
- **Click triggers scroll to billing-activity element**: Mock getElementById and scrollIntoView
- **BillingActivityLog has id="billing-activity"**: Render component and verify section has the ID attribute
- **Auto-refreshes via usePoll at 60s interval**: Verify polling behavior
- **billing-tab passes billingInterval prop**: Render billing tab and verify BillingSyncStatus receives prop

### Success Criteria:

#### Automated Verification:
- [ ] Component tests pass for all states (null, stale, fresh)
- [ ] Type checking passes across frontend and shared packages
- [ ] No regressions in existing billing tests
- [ ] Accessibility audit passes (axe-core or similar)
- [ ] BillingActivityLog section has `id="billing-activity"` (test assertion)
- [ ] billing-tab.tsx passes `billingInterval` prop to BillingSyncStatus (test assertion)

#### Manual Verification:
- [ ] Navigate to Settings > Billing with a fresh paid org → see "Billing connected — waiting for first sync event"
- [ ] After syncing → green dot appears within 60s (next poll cycle)
- [ ] Monthly plan with last event 5 days ago → see green (not amber)
- [ ] Click sync status → page scrolls to activity log
- [ ] Sync with no changes shows "Your billing is up to date. If this doesn't look right, check the activity log below."
- [ ] Screen reader announces status changes

---

## Phase 4: Billing Health Card & Dashboard Integration

### Overview
Add a navigable `BillingHealthCard` to the dashboard following the `OpsHealthStrip` card pattern exactly: `bg-surface-secondary`, `p-5`, `<Link>` wrapper, error state with retry, ARIA live region. Gate to paid orgs only. Log high fallback counts (do NOT emit `system.degraded` without orgId).

### Implementation:

#### 1. Create BillingHealthCard component
**File**: `apps/web/src/components/dashboard/billing-health-card.tsx` (new file)

```tsx
'use client';

import Link from 'next/link';
import { CreditCard } from 'lucide-react';
import { usePoll } from '@/hooks/use-poll';
import { apiClient } from '@/lib/api-client';
import { Skeleton } from '@/components/ui/skeleton';
import { StatusPulse } from '@/components/ui/status-pulse';
import { Tooltip } from '@/components/ui/tooltip';
import { formatRelativeFromEpoch } from '@/lib/format-time';
import { BillingSparkline } from '@/components/billing/billing-sparkline';
import type { BillingHealthResponse } from '@tinyops/shared';

export function BillingHealthCard() {
  const { data, loading, error, refresh } = usePoll<BillingHealthResponse>(
    () => apiClient.getBillingHealth(),
    60_000,
  );

  if (loading && !data) {
    return (
      <div className="rounded-xl border border-edge bg-surface-secondary p-5 space-y-2">
        <Skeleton className="h-4 w-24" />
        <Skeleton className="h-3 w-32" />
      </div>
    );
  }

  if (error && !data) {
    return (
      <div className="rounded-xl border border-edge bg-surface-secondary p-5 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <CreditCard className="h-4 w-4 text-content-tertiary" />
          <span className="text-xs text-content-tertiary">Billing health unavailable</span>
        </div>
        <button onClick={refresh} className="text-xs text-accent hover:underline">
          Retry
        </button>
      </div>
    );
  }

  if (!data) return null;

  const status = data.syncStatus === 'drift_detected'
    ? 'critical'
    : data.syncStatus === 'stale'
      ? 'warning'
      : 'active';

  const statusLabel = data.syncStatus === 'synced'
    ? 'Synced'
    : data.syncStatus === 'stale'
      ? 'No recent activity'
      : data.syncStatus === 'drift_detected'
        ? 'May need sync'
        : 'Checking';

  return (
    <Link
      href="/settings?tab=billing"
      className="rounded-xl border border-edge bg-surface-secondary p-5 block transition-all hover:border-accent/30 hover:-translate-y-px focus-visible:ring-2 focus-visible:ring-accent/50 focus-visible:outline-none"
    >
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <CreditCard className="h-4 w-4 text-content-tertiary" />
          <span className="text-xs font-medium text-content-secondary">Billing</span>
        </div>
        <StatusPulse status={status} size="sm" />
      </div>
      <div className="mt-2 space-y-1">
        <p className="text-2xs text-content-tertiary">
          {data.lastProcessedAt
            ? `Last update: ${formatRelativeFromEpoch(data.lastProcessedAt)}`
            : 'Waiting for first billing event'}
        </p>
        {data.syncStatus === 'drift_detected' && (
          <p className="text-2xs text-danger">
            Plan data may be out of sync — click to fix
          </p>
        )}
      </div>
      {data.sparkline && <BillingSparkline data={data.sparkline} />}
      <div role="status" aria-live="polite" className="sr-only">
        Billing health: {statusLabel}.
      </div>
    </Link>
  );
}
```

Key design decisions:
- `bg-surface-secondary` and `p-5` — matches all other dashboard cards
- `<Link>` wrapper with `hover:border-accent/30 hover:-translate-y-px` — matches OpsHealthStrip cards
- `focus-visible:ring-2` — keyboard accessibility
- Error state with retry — matches OpsHealthStrip pattern (line 41-47)
- No per-card entrance animation — let parent `DashboardReveal` handle orchestration
- User-centric copy: "No recent activity" not "Stale", "May need sync" not "Drift detected"
- Fallback count NOT shown to users — it is an internal metric. Only admin-visible in system health panel.
- ARIA live region for screen readers
- `BillingSparkline` rendered inline

#### 2. Gate BillingHealthCard to paid orgs only
**File**: Where `BillingHealthCard` is rendered in the dashboard
**Changes**: Conditionally render based on billing status

```tsx
import { useBillingStatus } from '@/hooks/use-billing-status';

// In dashboard component:
const { data: billingStatus } = useBillingStatus();
const hasBilling = billingStatus?.hasStripeCustomer;

{hasBilling && <BillingHealthCard />}
```

#### 3. Place BillingHealthCard in dashboard grid
**File**: Dashboard page where health cards are rendered
**Changes**: Place immediately after `WebhookHealthWidget` (both are infrastructure health)

```tsx
<WebhookHealthWidget />
<BillingHealthCard />
```

#### 4. Log high fallback counts (instead of system.degraded)
**File**: `apps/api/src/modules/billing/stripe-webhook.service.ts`
**Changes**: In `incrementFallbackCount`, log at error level when count reaches threshold. Do NOT emit `system.degraded` because the event lacks `orgId` which the `SystemAlertListener` requires.

```typescript
private async incrementFallbackCount(): Promise<void> {
  if (!this.redis) return;
  try {
    const newCount = await this.redis.incr(FALLBACK_COUNT_KEY);
    await this.redis.expire(FALLBACK_COUNT_KEY, 7 * 24 * 60 * 60);

    if (newCount === 5 || newCount === 20 || newCount === 50) {
      log.error(
        { fallbackCount: newCount, window: '7d' },
        'Billing webhook tracking gap — multiple Stripe events could not be matched to organizations',
      );
    }
  } catch (err) {
    log.debug({ err: String(err) }, 'Failed to increment billing fallback count');
  }
}
```

Rationale: `system.degraded` events require `orgId` for notification routing (`SystemAlertListener:32`). Since fallback events are org-less by definition, we use structured error logging instead. Ops can set up log-based alerting (e.g., Datadog, Sentry) to catch these.

#### 5. Create BillingPulse micro-visualization
**File**: `apps/web/src/components/billing/billing-pulse.tsx` (new file)

```tsx
'use client';

type PulseStatus = 'healthy' | 'stale' | 'unavailable';

interface Props {
  status: PulseStatus;
  className?: string;
}

const paths: Record<PulseStatus, string> = {
  healthy: 'M0,6 L6,6 L8,2 L10,10 L12,6 L24,6',
  stale: 'M0,6 L24,6',
  unavailable: 'M0,6 L4,6 M8,6 L12,6 M16,6 L20,6 M22,6 L24,6',
};

const colors: Record<PulseStatus, string> = {
  healthy: 'var(--color-success)',
  stale: 'var(--color-warning)',
  unavailable: 'var(--color-content-tertiary)',
};

export function BillingPulse({ status, className }: Props) {
  return (
    <svg
      width="24"
      height="12"
      viewBox="0 0 24 12"
      className={`inline-block align-middle ${className ?? ''}`}
      role="img"
      aria-label={`Billing status: ${status}`}
    >
      <path
        d={paths[status]}
        stroke={colors[status]}
        strokeWidth="1.5"
        fill="none"
        strokeLinecap="round"
        className="motion-safe:animate-[draw_0.8s_ease-out_forwards]"
        style={{ strokeDasharray: 1, strokeDashoffset: 1 }}
      />
    </svg>
  );
}
```

Key changes from original:
- Uses CSS animation with `motion-safe:` prefix (matches dashboard convention) instead of framer-motion `useReducedMotion`
- Static SVG path without framer-motion dependency — consistent with neighboring dashboard components
- `align-middle` for vertical text alignment
- `className` prop for flexibility
- No entrance animation pop — path is always visible (stroke-dashoffset animates if motion allowed)

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- **BillingHealthCard loading state**: Verify skeleton renders with correct classes (`bg-surface-secondary p-5`)
- **BillingHealthCard error state**: Verify "Billing health unavailable" text and Retry button
- **BillingHealthCard error state retry**: Click retry → verify `refresh` called
- **BillingHealthCard healthy state**: Verify active StatusPulse, "Synced" label, Link to billing
- **BillingHealthCard stale state**: Verify warning StatusPulse, "No recent activity"
- **BillingHealthCard drift state**: Verify critical StatusPulse, "May need sync — click to fix"
- **BillingHealthCard is a Link to /settings?tab=billing**: Verify href
- **BillingHealthCard has hover/focus styles**: Verify class presence
- **BillingHealthCard ARIA live region announces status**: Verify sr-only div content
- **BillingHealthCard not rendered for free plan**: Gate check
- **BillingPulse renders correct SVG path for each status**
- **BillingPulse uses motion-safe class**: Verify `motion-safe:` in className
- **log.error called at count 5, 20, 50**: Verify threshold logging

#### Integration Tests:
- **GET /api/billing/health returns extended response**: Verify all fields present including sparkline

### Success Criteria:

#### Automated Verification:
- [ ] Component tests pass for all states (loading, error, healthy, stale, drift)
- [ ] API response shape matches BillingHealthResponse type
- [ ] Lint and type check pass
- [ ] Accessibility audit: focusable, has ARIA landmarks

#### Manual Verification:
- [ ] Dashboard shows Billing card with correct status (only for paid orgs)
- [ ] Card reflects real-time health (poll every 60s)
- [ ] Clicking card navigates to Settings > Billing
- [ ] Card hover shows border accent and slight elevation
- [ ] Tab/keyboard navigation: card receives focus ring
- [ ] Error state: disconnect API → card shows "unavailable" + Retry
- [ ] Free plan user: card does not appear
- [ ] BillingPulse animation respects prefers-reduced-motion (check system settings)
- [ ] Dark mode: verify SVG colors render correctly with CSS variables

---

## Phase 5: Command Palette & Event Timeline Sparkline

### Overview
Add "View billing health" command to the command palette with correct naming convention and differentiated icon. Add sparkline visualization to the health card.

### Implementation:

#### 1. Add billing health command
**File**: `apps/web/src/components/command-palette/command-palette.tsx`
**Changes**: Add command entry in the Quick Access group with `Activity` icon (differentiates from existing `CreditCard` used by "Settings: Billing & Plans")

```typescript
import { HeartPulse } from 'lucide-react'; // Add to existing import

// Add to commands array in Quick Access group:
{ id: 'quick-billing-health', label: 'View billing health', icon: HeartPulse, group: 'Quick Access', action: () => router.push('/settings?tab=billing') },
```

Naming follows existing pattern: "View pending approvals", "View recent failures", "View all activity".
Icon uses `HeartPulse` to differentiate from both `CreditCard` (used by `settings-billing`) and `Activity` (used by "View recent failures" at line 180).

#### 2. Create BillingSparkline component
**File**: `apps/web/src/components/billing/billing-sparkline.tsx` (new file)

```tsx
'use client';

import { Tooltip } from '@/components/ui/tooltip';

interface Props {
  data: number[];
}

const DAY_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export function BillingSparkline({ data }: Props) {
  if (data.length === 0 || data.every(d => d === 0)) {
    return (
      <p className="text-2xs text-content-tertiary mt-2">
        Activity will appear as billing events occur.
      </p>
    );
  }

  const max = Math.max(...data, 1);
  const width = 56;
  const height = 16;
  const barWidth = 6;
  const gap = 2;

  // Build tooltip showing daily breakdown
  // data[0] is 6 days ago, data[6] is today
  const tooltipLines = data.map((count, i) => {
    const date = new Date(Date.now() - (6 - i) * 24 * 60 * 60 * 1000);
    return `${DAY_LABELS[date.getDay()]}: ${count}`;
  }).join(', ');

  return (
    <Tooltip content={`Events (7d): ${tooltipLines}`} side="bottom">
      <svg
        width={width}
        height={height}
        viewBox={`0 0 ${width} ${height}`}
        className="inline-block mt-2"
        role="img"
        aria-label={`Billing events last 7 days: ${tooltipLines}`}
      >
        {data.map((count, i) => {
          const barHeight = Math.max((count / max) * height, count > 0 ? 2 : 0);
          return (
            <rect
              key={`day-${i}`}
              x={i * (barWidth + gap)}
              y={height - barHeight}
              width={barWidth}
              height={barHeight}
              rx={1}
              className="fill-success/60"
            />
          );
        })}
      </svg>
    </Tooltip>
  );
}
```

Key changes from original:
- Shows empty state text instead of returning null (new customer experience)
- Tooltip on hover showing daily breakdown with day labels
- Uses `key={`day-${i}`}` instead of raw index
- Accessible `aria-label` includes day names
- `mt-2` spacing matches card layout

#### 3. Add getBillingEventSparkline to BillingService
**File**: `apps/api/src/modules/billing/billing.service.ts`
**Changes**: Add method to return last 7 days of billing event counts

```typescript
async getBillingEventSparkline(orgId: string): Promise<number[]> {
  const db = getDb();
  const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);

  const rows = await db
    .select({
      day: sql<string>`to_char(${billingEvents.createdAt}, 'YYYY-MM-DD')`,
      count: sql<number>`cast(count(*) as int)`,
    })
    .from(billingEvents)
    .where(and(
      eq(billingEvents.orgId, orgId),
      gte(billingEvents.createdAt, sevenDaysAgo),
    ))
    .groupBy(sql`to_char(${billingEvents.createdAt}, 'YYYY-MM-DD')`)
    .orderBy(sql`to_char(${billingEvents.createdAt}, 'YYYY-MM-DD')`);

  const counts: number[] = [];
  for (let i = 6; i >= 0; i--) {
    const date = new Date(Date.now() - i * 24 * 60 * 60 * 1000).toISOString().split('T')[0];
    const row = rows.find(r => r.day === date);
    counts.push(row?.count ?? 0);
  }
  return counts;
}
```

Note: Uses `to_char` instead of `DATE()` — both are Postgres-specific but `to_char` returns a string directly matching our comparison format. The query is filtered by `orgId + createdAt >= sevenDaysAgo` which uses the composite index on `(orgId, createdAt)`. The GROUP BY sort is done in-memory on at most 7 rows — negligible cost.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- **Command palette includes "View billing health"**: Filter commands, verify entry exists with Activity icon
- **Command navigates to /settings?tab=billing**: Simulate execution, verify router.push
- **No duplicate with "Settings: Billing & Plans"**: Different id, different icon, same route is acceptable (different intent)
- **getBillingEventSparkline returns 7 elements**: Verify always returns array of 7 numbers
- **getBillingEventSparkline fills gaps with 0**: Create events on 3 of 7 days, verify 4 zeros
- **BillingSparkline renders bars proportionally**: Max value gets full height
- **BillingSparkline shows empty state text when all zeros**: Verify "Activity will appear..." text
- **BillingSparkline has tooltip on hover**: Verify Tooltip wraps SVG
- **BillingSparkline has accessible label with day names**: Verify aria-label format
- **BillingSparkline uses `key={day-N}`**: Verify no raw index keys

### Success Criteria:

#### Automated Verification:
- [ ] Command palette test verifies new entry with correct icon and label
- [ ] Sparkline query test passes
- [ ] Component renders correct number of bars
- [ ] Type checking passes

#### Manual Verification:
- [ ] `Cmd+K` → type "billing" → see both "View billing health" (Activity icon) and "Settings: Billing & Plans" (CreditCard icon) — visually distinct
- [ ] Dashboard card shows 7-bar sparkline reflecting actual event pattern
- [ ] Hover sparkline → tooltip shows "Events (7d): Mon: 0, Tue: 1, ..."
- [ ] New customer with no events → sees "Activity will appear as billing events occur."
- [ ] Sparkline looks correct with various data patterns (sparse, dense, single-day)

---

## Testing Strategy

Tests are integrated into each phase above (TDD approach). Summary of test files:

| File | Phase | Coverage |
|------|-------|----------|
| `apps/api/src/modules/billing/stripe-webhook.service.test.ts` | 1, 4 | updateLastProcessedAt DB lookup, cache, fallback count, error logging |
| `apps/api/src/modules/billing/billing.service.test.ts` | 2, 5 | resolveOrgIdByCustomerId, refreshLastProcessedKey, sparkline query |
| `apps/web/src/components/billing/billing-sync-status.test.tsx` | 3 | All render states, plan-aware threshold, scroll, accessibility, usePoll |
| `apps/web/src/components/dashboard/billing-health-card.test.tsx` | 4 | Loading, error, healthy, stale, drift states, Link, ARIA |
| `apps/web/src/components/billing/billing-pulse.test.tsx` | 4 | SVG paths, motion-safe class |
| `apps/web/src/components/billing/billing-sparkline.test.tsx` | 5 | Bars, empty state, tooltip, accessibility |
| `apps/web/src/components/command-palette/command-palette.test.tsx` | 5 | New command entry |

## Performance Considerations

- **DB lookup in updateLastProcessedAt**: Now indexed (Phase 0). Additionally, 60-second in-memory cache prevents repeated lookups during webhook bursts. At worst, one indexed SELECT per unique customer per minute.
- **Duplicate Redis writes**: Phase 2 belt-and-suspenders writes same key twice per event (once from `processEvent`, once from handler). Both are idempotent SET with same TTL — negligible overhead (< 0.1ms per write). Justified because it covers the queue-processor path independently.
- **Fallback counter**: Single `INCR` + `EXPIRE` per skipped event — negligible overhead.
- **Sparkline query**: Filters on composite index `(orgId, createdAt)`, returns at most 7 grouped rows. GROUP BY sorting is on 7 rows in-memory — fast.
- **usePoll 60s interval**: Matches existing health polling — no additional thundering herd risk.
- **Org cache eviction**: Simple FIFO eviction at 500 entries. Given typical webhook volumes (< 50 unique customers per minute), this will rarely trigger.

## Quality Rules Compliance

| Rule | Relevant? | How Satisfied |
|------|-----------|---------------|
| QR-001: No sequential loop updates | No | No loop operations in this fix |
| QR-002: All queries must have limits | Yes | `resolveOrgIdByCustomerId` uses `.limit(1)`. Sparkline query bounded by 7-day WHERE + at most 7 GROUP BY rows. |
| QR-003: No raw parseInt | Yes | `getFallbackCount` uses `parseInt(count, 10)` on Redis INCR result (guaranteed numeric string). `getLastProcessedAt` uses parseInt on timestamp from Redis SET (also guaranteed numeric). Both safe by construction — Redis INCR only produces integers and our SET only stores `Date.now().toString()`. |
| QR-004: JSONB typed access | No | No JSONB columns accessed |
| QR-005: Rate limiting fail-closed | No | Not a rate-limiting feature |
| QR-006: Dedup/idempotency TTL | No | No changes to dedup mechanism |
| QR-007: Token validation | No | No token handling |
| QR-008: Public endpoint rate limiting | No | No new public endpoints |
| QR-009: Fire-and-forget logging | Yes | `refreshLastProcessedKey` catch logs at debug level: `log.debug({ err, orgId }, '...')`. `incrementFallbackCount` catch logs at debug level. Neither is truly fire-and-forget (both awaited), but the catch blocks now have logging rather than being empty. |
| QR-010: Loops/waits must have timeouts | No | No polling loops added server-side |
| QR-011: DB commit before fallible side-effects | Yes | `refreshLastProcessedKey` is called AFTER DB commits in handlers — if Redis fails, DB state is still correct. Redis write is tracking-only, not business-critical. Acceptable ordering. |
| QR-012: No hardcoded string literals | Yes | Redis key prefixes extracted to exported constants: `LAST_PROCESSED_KEY_PREFIX`, `FALLBACK_COUNT_KEY`. Used consistently in both StripeWebhookService and BillingService. |
| QR-013: Centralized config | No | No new env vars needed |
| QR-014: Distinct states | Yes | BillingSyncStatus has 3 distinct states: null (unavailable/waiting), fresh (green), stale (amber). BillingHealthCard has 4: loading, error, healthy, stale/drift. Each with different UI treatment and user guidance. |
| QR-015: Bulk-load before loop | No | No loop processing |

## Migration Notes

- **Database migration required**: Add index on `organizations.stripe_customer_id` (Phase 0). Use `CREATE INDEX CONCURRENTLY` for zero-downtime on production.
- **Existing orphaned keys** (`stripe-webhook:last-processed:cus_*`) will naturally expire within 30 days (their TTL). No cleanup migration needed.
- **Backwards compatibility**: The extended API responses add fields (`fallbackCount`, `sparkline`) — existing consumers ignore unknown fields (additive change).
- **BillingService Redis injection**: Requires adding `@Inject('REDIS')` to BillingService constructor. Redis is globally provided — no module import changes. Test mocks need REDIS token added.
- **Rollback plan**: If the index migration causes issues, drop it. The code gracefully handles the absence (just slower). If the fix introduces regressions, revert the `updateLastProcessedAt` change — the old behavior (customer ID as key) is broken but not harmful.
- **Pre-existing bug (out of scope)**: The existing `system.degraded` emission at `stripe-webhook.service.ts:158` (for dedup fallback) also lacks `orgId` in its payload. This predates issue #334 and affects the `SystemAlertListener`. Filed as a known issue — not addressed in this PR to keep scope focused, but should be fixed in a follow-up (either add an admin-scoped notification path or remove the emission).

## Edge Cases Handled

| Scenario | Handling |
|----------|----------|
| Orphaned Stripe customer (DB returns null) | Skip key write, increment fallback count, log warning. User sees no change. |
| Race condition: event before org has stripeCustomerId set | `checkout.session.completed` uses `metadata.orgId` (always present). Subsequent events may miss the window — cache miss triggers DB lookup. If org not found yet, fallback count catches this. Belt-and-suspenders in handler will succeed once the handler itself resolves the org. |
| Redis unavailable | Early return (existing pattern). Belt-and-suspenders also early-returns. No DB fallback needed for tracking-only data. |
| Multiple orgs with same stripeCustomerId | `.limit(1)` returns first match. Stripe assigns unique customer IDs, so this shouldn't happen. If it does, first org gets tracked (acceptable degradation). |
| processEvent called directly by queue processor | `updateLastProcessedAt` remains in `processEvent` — queue-processed events are still tracked. Belt-and-suspenders from billing handlers provides additional coverage. |
| Webhook burst (many events for same customer) | In-memory cache (60s TTL) prevents repeated DB lookups. At most 1 DB query per customer per minute. |
| Free plan user visits dashboard | BillingHealthCard gated by `hasStripeCustomer` — not rendered for free plans. |
| API failure for billing health endpoint | BillingHealthCard shows "Billing health unavailable" with Retry button (matches OpsHealthStrip error pattern). |
| BillingSyncStatus after manual sync | `usePoll` at 60s auto-refreshes — green dot appears within one poll cycle after sync updates the key. |
| "Sync with Stripe" does not fix a real issue | Sync result message updated: when `res.changes.length === 0`, show "Your billing is up to date. If this doesn't look right, check the activity log below." The activity log provides event history for cross-reference. Support is accessible from the settings page header. |

## References

- Original issue: GitHub #334
- Bug location: `apps/api/src/modules/billing/stripe-webhook.service.ts:226-228`
- Queue processor: `apps/api/src/modules/billing/stripe-webhook.processor.ts:25,39` (calls `processEvent` directly)
- Broken test: `apps/api/src/modules/billing/stripe-webhook.service.test.ts:299-318`
- Existing query pattern: `apps/api/src/modules/billing/billing.service.ts:267`
- Frontend component: `apps/web/src/components/billing/billing-sync-status.tsx`
- Health infrastructure: `apps/api/src/common/health-registry.ts`
- Operations health: `apps/web/src/components/dashboard/operations-health-dot.tsx`
- Command palette: `apps/web/src/components/command-palette/command-palette.tsx:61-199`
- Dashboard card pattern: `apps/web/src/components/dashboard/ops-health-strip.tsx` (bg-surface-secondary, p-5, Link, hover/focus styles)
- SystemAlertListener: `apps/api/src/modules/notifications/system-alert.listener.ts:32` (requires orgId in payload)
- Organizations schema: `packages/db/src/schema/organizations.ts:12` (no index on stripeCustomerId)
