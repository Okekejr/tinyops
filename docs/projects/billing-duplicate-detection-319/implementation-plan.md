## AI Context Summary

- **Purpose**: Add duplicate event detection and collapsing in the billing activity log UI, with backend wiring to populate stripeEventId
- **Use When**: Implementing issue #319 — duplicate event detection in billing activity log
- **Key Components**: stripe-webhook.service.ts, billing.service.ts, billing-activity-log.tsx, api-client.ts, detect-duplicates.ts
- **Critical Dependencies**: stripeEventId column (exists but never populated), existing Badge/Tooltip UI components, usePermissions hook
- **Common Patterns**: Cursor-based pagination, role-gated UI via canManageBilling, progressive disclosure (two-action with role-gated detail)
- **Related Files**: packages/db/src/schema/billing-events.ts, apps/web/src/hooks/use-permissions.ts

# Duplicate Event Detection in Billing Activity Log

## Skills To Be Used

- **manage-tests**: Use when implementing test files in Phase 1 (backend unit tests) and Phase 3 (frontend detection logic tests)

## Overview

When Stripe retries webhooks (after Redis dedup failure + server restart), duplicate billing events appear in the activity log. Users seeing "Subscription canceled" twice panic and contact support or dispute charges.

This plan wires up the `stripeEventId` column (already in schema, never populated), exposes it to the frontend, and adds a collapsed-by-default duplicate detection UI with two-action progressive disclosure (collapsed badge → expanded detail, with role-gated admin info inline) and inline reassurance for high-severity events.

## Current State Analysis

### Key Discoveries:

- `billingEvents` schema has `stripeEventId` column (billing-events.ts:11) — nullable varchar(128)
- `logBillingEvent` accepts optional `stripeEventId` parameter (billing.service.ts:858) — but NO caller ever passes it
- `stripe-webhook.service.ts:44` has access to `event.id` but passes only `event.data.object` to billing handlers
- Each billing handler (`handleCheckoutCompleted` at :259, `handleSubscriptionUpdated` at :277, `handleSubscriptionDeleted` at :346, `handlePaymentFailed` at :429, `handlePaymentSucceeded` at :497) calls `logBillingEvent` with only 3 args (orgId, eventType, description)
- Non-webhook callers of `logBillingEvent`: `fixBillingDrift` at :758 (`reconciliation.fix`) and `syncOrgBillingWithStripe` at :835/:844 (`billing.sync`) — these are user-initiated actions, NOT webhook events, so they do NOT receive a stripeEventId (intentional)
- `handleSubscriptionUpdated` only logs a billing event when `planInfo` is found (line 277). If `planInfo` is null (unknown price ID), some `subscription.updated` webhook events will not produce billing event entries even after this change. This is pre-existing behavior and not in scope to change.
- Frontend `BillingEvent` interface (billing-activity-log.tsx:12-17) does NOT include `stripeEventId`
- API client type (api-client.ts:348) does NOT include `stripeEventId`
- `getBillingEvents` (billing.service.ts:875-893) uses `db.select()` which returns all columns — stripeEventId is already in the DB result, just not typed in the frontend
- Only `owner` role has `canManageBilling: true` (permissions.ts:31) — use `canManageBilling` permission flag for admin debug view (future-proof if roles change)
- Badge component supports: `default`, `warning`, `success`, `danger`, `outline` variants with `sm`/`md`/`lg` sizes
- Tooltip component: pure CSS hover/focus, 320px max-width, supports `top`/`bottom`/`left`/`right` sides

### Data Flow Gap:
```
Stripe Event → webhook service has event.id → passes only event.data.object to handlers → handlers call logBillingEvent WITHOUT stripeEventId → column is NULL
```

## What We're NOT Doing

- Schema migrations (column already exists)
- Backend dedup improvements (handled by #300)
- Changing the dedup TTL or Redis fallback logic
- Adding new API endpoints (getBillingEvents already returns all columns)
- Email notifications about duplicates
- Historical backfill of stripeEventId for existing events
- Fixing the `handleSubscriptionUpdated` conditional log (pre-existing behavior, not related to #319)

## Implementation Approach

Three phases:
1. **Backend**: Wire `event.id` through webhook handlers to `logBillingEvent` — future events get `stripeEventId` populated
2. **Frontend types**: Expose `stripeEventId` in the API client type
3. **Frontend UI**: Collapsed duplicate detection with two-action progressive disclosure (badge click to expand, role-gated admin detail inline within expanded view)

---

## Phase 1: Wire stripeEventId Through Backend

### Overview
Pass `event.id` from the Stripe webhook handler through each billing service method to `logBillingEvent`, so future events populate the `stripe_event_id` column.

**Note**: Only the 5 webhook handlers receive `stripeEventId`. The non-webhook callers (`fixBillingDrift` at :758, `syncOrgBillingWithStripe` at :835/:844) are user-initiated actions and intentionally omit `stripeEventId` since they do not originate from Stripe events.

### Implementation:

#### 1. Update billing handler method signatures
**File**: `apps/api/src/modules/billing/billing.service.ts`
**Changes**: Add `stripeEventId?: string` parameter to each webhook handler and pass it to `logBillingEvent`

```typescript
// handleCheckoutCompleted — add stripeEventId parameter
async handleCheckoutCompleted(session: Stripe.Checkout.Session, stripeEventId?: string) {
  // ... existing logic ...
  await this.logBillingEvent(orgId, 'checkout.completed', `Plan upgraded to ${newPlan}`, stripeEventId);
}

// handleSubscriptionUpdated — add stripeEventId parameter
async handleSubscriptionUpdated(subscription: Stripe.Subscription, stripeEventId?: string) {
  // ... existing logic ...
  await this.logBillingEvent(org.id, 'subscription.updated', `Subscription updated to ${planInfo.plan}`, stripeEventId);
}

// handleSubscriptionDeleted — add stripeEventId parameter
async handleSubscriptionDeleted(subscription: Stripe.Subscription, stripeEventId?: string) {
  // ... existing logic ...
  await this.logBillingEvent(org.id, 'subscription.deleted', 'Subscription canceled — downgraded to Free', stripeEventId);
}

// handlePaymentFailed — add stripeEventId parameter
async handlePaymentFailed(invoice: Stripe.Invoice, stripeEventId?: string) {
  // ... existing logic ...
  await this.logBillingEvent(org.id, 'payment.failed', `Payment failed (attempt ${attemptCount})`, stripeEventId);
}

// handlePaymentSucceeded — add stripeEventId parameter
async handlePaymentSucceeded(invoice: Stripe.Invoice, stripeEventId?: string) {
  // ... existing logic ...
  await this.logBillingEvent(org.id, 'payment.succeeded', 'Payment received — subscription restored', stripeEventId);
}
```

#### 2. Pass event.id from webhook service
**File**: `apps/api/src/modules/billing/stripe-webhook.service.ts`
**Changes**: Pass `event.id` as second argument to each billing service call

```typescript
// In handleEvent, lines 51-77:
case 'checkout.session.completed':
  await this.billingService.handleCheckoutCompleted(
    event.data.object as Stripe.Checkout.Session,
    event.id,
  );
  break;
case 'customer.subscription.updated':
  await this.billingService.handleSubscriptionUpdated(
    event.data.object as Stripe.Subscription,
    event.id,
  );
  break;
case 'customer.subscription.deleted':
  await this.billingService.handleSubscriptionDeleted(
    event.data.object as Stripe.Subscription,
    event.id,
  );
  break;
case 'invoice.payment_failed':
  await this.billingService.handlePaymentFailed(
    event.data.object as Stripe.Invoice,
    event.id,
  );
  break;
case 'invoice.payment_succeeded':
  await this.billingService.handlePaymentSucceeded(
    event.data.object as Stripe.Invoice,
    event.id,
  );
  break;
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `stripe-webhook.service.test.ts`: Update existing assertions to use `toHaveBeenCalledWith(event.data.object, event.id)` instead of just `toHaveBeenCalledOnce()`. Verify `event.id` is passed to each billing handler method.
- `billing.service.test.ts`: Verify `logBillingEvent` receives `stripeEventId` when called from each handler

#### Integration Tests:
- End-to-end webhook flow: send a mock Stripe event → verify `billing_events` row has non-null `stripe_event_id`

### Success Criteria:

#### Automated Verification:
- [x] All existing billing tests pass (updated assertions, no regressions)
- [x] New tests verify stripeEventId propagation
- [x] TypeScript compiles without errors
- [x] Lint passes

#### Manual Verification:
- [ ] Trigger a test Stripe webhook → verify the resulting billing event row has `stripe_event_id` populated in the DB

---

## Phase 2: Expose stripeEventId in Frontend Types

### Overview
Add `stripeEventId` to the frontend API client type and component interface. No backend changes needed — `getBillingEvents` already returns all columns via `db.select()`.

### Implementation:

#### 1. Update API client type
**File**: `apps/web/src/lib/api-client.ts`
**Changes**: Add `stripeEventId` to the getBillingEvents response type (line 348)

```typescript
getBillingEvents: (cursor?: number) =>
  request<{
    events: { id: number; eventType: string; description: string; createdAt: string; stripeEventId?: string | null }[];
    hasMore: boolean;
    nextCursor?: number;
  }>(`/api/billing/events${cursor ? `?cursor=${cursor}` : ''}`),
```

#### 2. Update component interface
**File**: `apps/web/src/components/billing/billing-activity-log.tsx`
**Changes**: Add `stripeEventId` to the BillingEvent interface (line 12-17)

```typescript
interface BillingEvent {
  id: number;
  eventType: string;
  description: string;
  createdAt: string;
  stripeEventId?: string | null;
}
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- TypeScript compilation verifies the type is correct

### Success Criteria:

#### Automated Verification:
- [x] TypeScript compiles without errors
- [x] Existing frontend tests pass

#### Manual Verification:
- [ ] Verify network response in browser DevTools includes `stripeEventId` field

---

## Phase 3: Duplicate Detection UI

### Overview
Implement collapsed duplicate detection in the billing activity log with two-action progressive disclosure:
- **Default**: Collapsed group with `[Nx]` badge + chevron — user never sees the scary headline twice
- **On click**: Expanded sub-entries with timestamps + "retry" badge + reassurance (admin users additionally see Stripe event IDs inline — no third action required)

### Implementation:

#### 1. Detection utility function (extracted for testability)
**File**: `apps/web/src/lib/detect-duplicates.ts`

This file exports the `BillingEvent` interface as the single source of truth. The component file (`billing-activity-log.tsx`) should import this interface rather than defining its own — remove the local `interface BillingEvent` from Phase 2 and import from here instead.

```typescript
export interface BillingEvent {
  id: number;
  eventType: string;
  description: string;
  createdAt: string;
  stripeEventId?: string | null;
}

export interface EventGroup {
  primary: BillingEvent;
  duplicates: BillingEvent[];
}

export function detectDuplicates(events: BillingEvent[]): EventGroup[] {
  const groups: EventGroup[] = [];
  const stripeIdIndex = new Map<string, number>();

  for (const event of events) {
    // Exact match: same stripeEventId (definitive)
    if (event.stripeEventId) {
      const existingIdx = stripeIdIndex.get(event.stripeEventId);
      if (existingIdx !== undefined) {
        groups[existingIdx].duplicates.push(event);
        continue;
      }
      stripeIdIndex.set(event.stripeEventId, groups.length);
    }

    // Fuzzy fallback: same eventType + same description within 5 minutes (only for null stripeEventId)
    // Note: 5-minute window targets events from the same webhook retry burst. Stripe's exponential
    // backoff (1hr, 2hr, 4hr) means retries separated by hours will NOT be grouped for old events
    // without stripeEventId. This is an accepted limitation — once Phase 1 deploys, new events will
    // use exact stripeEventId matching which handles all retry intervals correctly.
    if (!event.stripeEventId) {
      const fiveMin = 5 * 60 * 1000;
      const nearMatch = groups.findIndex(g => {
        if (g.primary.stripeEventId) return false;
        if (g.primary.eventType !== event.eventType) return false;
        if (g.primary.description !== event.description) return false;
        // Compare against latest event in the group (not just primary) to handle
        // chains of 3+ retries where each is <5min from the previous but >5min from the first
        const latestInGroup = g.duplicates.length > 0
          ? g.duplicates[g.duplicates.length - 1]
          : g.primary;
        return Math.abs(
          new Date(latestInGroup.createdAt).getTime() - new Date(event.createdAt).getTime()
        ) < fiveMin;
      });

      if (nearMatch !== -1) {
        groups[nearMatch].duplicates.push(event);
        continue;
      }
    }

    groups.push({ primary: event, duplicates: [] });
  }

  return groups;
}
```

**Key decisions:**
- Exact `stripeEventId` matching is primary (definitive — no false positives)
- Fuzzy match requires BOTH same eventType AND same description (prevents false positives on different events of same type)
- Only applies fuzzy match when `stripeEventId` is null (old events before Phase 1)
- Compares against latest event in group (not just primary) to correctly chain 3+ retries
- Later events in array = later insertions = the retries (always flagged as duplicates)
- Extracted to separate file for direct unit testing without component rendering

**Known limitation — pagination boundaries**: Detection runs on the accumulated events array in component state. If a duplicate pair is split across page boundaries (primary on page 1, duplicate on page 2), they won't be grouped until "Load more" is clicked (which merges both into the array and re-runs detection). Since duplicates from webhook retries typically arrive within seconds, they'll be adjacent in the same 20-event page. This edge case is accepted.

#### 2. High-severity event types constant
**File**: `apps/web/src/components/billing/billing-activity-log.tsx`

```typescript
const HIGH_SEVERITY_TYPES = new Set(['subscription.deleted', 'payment.failed']);
```

#### 3. DuplicateBadge sub-component (with tooltip and chevron affordance)
**File**: `apps/web/src/components/billing/billing-activity-log.tsx`

```typescript
function DuplicateBadge({ count, expanded, onClick }: { count: number; expanded: boolean; onClick: () => void }) {
  const tooltipId = useId();
  return (
    <button
      type="button"
      onClick={onClick}
      aria-expanded={expanded}
      aria-describedby={tooltipId}
      aria-label={`${count + 1} occurrences, click to ${expanded ? 'collapse' : 'expand'} details`}
      className="relative group/tooltip ml-auto min-h-[44px] min-w-[44px] flex items-center justify-center focus-visible:ring-1 focus-visible:ring-accent rounded"
    >
      <Badge variant="default" size="sm" className="cursor-pointer hover:bg-bg-raised/80 motion-safe:transition-colors">
        <span>{count + 1}x</span>
        <ChevronDown className={cn("h-2.5 w-2.5 motion-safe:transition-transform motion-safe:duration-200", expanded && "rotate-180")} />
      </Badge>
      <span
        id={tooltipId}
        role="tooltip"
        className="pointer-events-none absolute bottom-full mb-2 left-1/2 -translate-x-1/2 rounded-lg bg-surface-elevated border border-edge px-2.5 py-1.5 text-2xs text-content-secondary opacity-0 group-hover/tooltip:opacity-100 group-focus-within/tooltip:opacity-100 motion-safe:transition-opacity duration-150 max-w-[320px] whitespace-normal shadow-lg break-words z-[var(--z-tooltip)]"
      >
        Received {count + 1} times due to payment provider retries. Your billing was not affected. Click for details.
      </span>
    </button>
  );
}
```

**Design decisions:**
- Tooltip is rendered inline within the button element (NOT via the Tooltip wrapper component) to avoid double-focus-stop issue (Tooltip component adds `tabIndex={0}` on its wrapper `<span>`, creating nested focusable elements)
- `aria-describedby` links the button to its tooltip content for screen readers
- Chevron icon provides universal expand affordance (Linear/Vercel pattern)
- `min-h-[44px] min-w-[44px]` ensures 44pt minimum touch target on mobile
- `focus-visible:ring-1 focus-visible:ring-accent` provides visible keyboard focus indicator
- `motion-safe:` prefix respects `prefers-reduced-motion`
- Tooltip appears on hover AND focus-within (keyboard accessible without double tab stop)

#### 4. ExpandedDuplicates sub-component (background tint, not border-l)
**File**: `apps/web/src/components/billing/billing-activity-log.tsx`

```typescript
function ExpandedDuplicates({ duplicates, isAdmin }: { duplicates: BillingEvent[]; isAdmin: boolean }) {
  return (
    <div className="ml-4 mt-1.5 space-y-1.5 bg-bg-raised/30 rounded-md px-2.5 py-2">
      {duplicates.map((dup, index) => (
        <div
          key={dup.id}
          className="flex items-center gap-2 text-2xs text-content-tertiary motion-safe:animate-fade-in"
          style={{ animationDelay: `${Math.min(index * 50, 200)}ms` }}
        >
          <time dateTime={dup.createdAt} className="tabular-nums font-mono min-w-[5rem]">
            {formatRelative(dup.createdAt)}
          </time>
          <Tooltip content="Webhook retry. No duplicate charge was created.">
            <Badge variant="outline" size="sm">retry</Badge>
          </Tooltip>
          {isAdmin && dup.stripeEventId && (
            <CopyableEventId eventId={dup.stripeEventId} />
          )}
        </div>
      ))}
    </div>
  );
}
```

**Design decisions:**
- `bg-bg-raised/30 rounded-md` creates nesting via background depth, NOT dashed left-border (brand rule: no left-border accents)
- `variant="outline"` for "retry" badge avoids visual conflict with actual warning states — outline communicates "informational annotation"
- "retry" label instead of "replay" — "replay" implies intentional user action; "retry" is accurate and unambiguous
- Staggered entrance animation capped at 200ms max delay (prevents slow reveal for 10+ duplicates)
- `tabular-nums font-mono min-w-[5rem]` on timestamps for scan-ability alignment
- Expanded tooltip text differentiated from badge tooltip ("Webhook retry. No duplicate charge was created." vs the badge's "Received N times..." context) to avoid repetition
- `aria-live` moved to a separate sr-only region (see Section 8) to avoid re-announcement on React re-renders

#### 5. CopyableEventId sub-component (admin only, with error handling)
**File**: `apps/web/src/components/billing/billing-activity-log.tsx`

```typescript
function CopyableEventId({ eventId }: { eventId: string }) {
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle');

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(eventId);
      setState('copied');
      setTimeout(() => setState('idle'), 2000);
    } catch {
      // Clipboard API unavailable (non-HTTPS, permissions denied)
      // Show selectable text state so user can manually Cmd+C
      setState('failed');
      setTimeout(() => setState('idle'), 3000);
    }
  };

  return (
    <button
      type="button"
      onClick={handleCopy}
      className="flex items-center gap-1 font-mono text-2xs text-content-tertiary hover:text-content-secondary motion-safe:transition-colors"
      title={state === 'failed' ? 'Select and copy manually' : 'Copy Stripe event ID'}
    >
      <span className={cn("truncate max-w-[120px]", state === 'failed' && "select-all underline")}>{eventId}</span>
      {state === 'copied' && <Check className="h-3 w-3 text-success" />}
      {state === 'idle' && <Copy className="h-3 w-3" />}
      {state === 'failed' && <span className="text-warning text-2xs">select & copy</span>}
    </button>
  );
}
```

**Design decisions:**
- Three states: idle (copy icon), copied (checkmark), failed (select-all hint)
- No deprecated `document.execCommand` fallback — instead, shows the ID as `select-all` text so user can manually Cmd+C
- Failed state auto-clears after 3 seconds
- Clean degradation for non-HTTPS environments without relying on deprecated APIs
```

#### 6. Inline reassurance for high-severity duplicates (persistent in both states)
**File**: `apps/web/src/components/billing/billing-activity-log.tsx`

When a high-severity event (subscription.deleted, payment.failed) has duplicates, show an inline callout. This callout remains visible regardless of expanded/collapsed state — the anxious user who clicks to investigate should feel MORE reassured, not less.

```typescript
function DuplicateReassurance({ count }: { count: number }) {
  return (
    <p className="text-2xs text-content-tertiary mt-1 bg-bg-raised/50 rounded px-2 py-1">
      This event was received {count + 1} times due to a payment provider retry. Your billing state is correct.{' '}
      <a href="#billing-status" className="text-accent-text hover:underline">View current plan</a>
    </p>
  );
}
```

**Prerequisite**: Add `id="billing-status"` to the billing status hero card in `apps/web/src/components/settings/billing-tab.tsx` (the plan/subscription info section at the top of the billing tab). This is the anchor target for the "View current plan" link. If the billing tab restructures in the future, this link degrades gracefully (scrolls to top which shows the plan info).

**Design decisions:**
- Shows in BOTH collapsed and expanded states (removed `!isExpanded` condition)
- "View current plan" link anchors to the billing status section above the activity log, giving panicked users a one-click path to verify their subscription state
- No tooltip dependency — visible without any interaction for high-severity events

#### 7. Health indicator (responsive: dot on desktop, badge on mobile)
**File**: `apps/web/src/components/billing/billing-activity-log.tsx`

```typescript
// In the header:
<h3 className="text-xs font-medium text-content-tertiary mb-3 flex items-center gap-2">
  Recent Activity
  {hasDuplicates && (
    <>
      {/* Desktop: dot with inline tooltip (avoids Tooltip component's double-focus-stop) */}
      <button
        type="button"
        aria-label="Billing health: retries detected"
        className="relative group/tooltip hidden sm:inline-flex focus:outline-none focus-visible:ring-1 focus-visible:ring-accent rounded-full p-1"
      >
        <span className="h-2 w-2 rounded-full bg-warning block" />
        <span
          role="tooltip"
          className="pointer-events-none absolute bottom-full mb-2 left-1/2 -translate-x-1/2 rounded-lg bg-surface-elevated border border-edge px-2.5 py-1.5 text-2xs text-content-secondary opacity-0 group-hover/tooltip:opacity-100 group-focus-within/tooltip:opacity-100 motion-safe:transition-opacity duration-150 max-w-[280px] whitespace-normal shadow-lg z-[var(--z-tooltip)]"
        >
          Some events were retried due to webhook delivery. Your billing state is correct.
        </span>
      </button>
      {/* Mobile: inline text badge (tooltips unreliable on touch) */}
      <Badge variant="warning" size="sm" className="sm:hidden">retries detected</Badge>
    </>
  )}
</h3>
```

**Design decisions:**
- Desktop: dot with inline tooltip rendered within the button itself (avoids wrapping an interactive element inside the Tooltip component which adds a second `tabIndex={0}` wrapper — double focus stop issue)
- Tooltip shows on hover AND focus-within (keyboard accessible with single tab stop)
- Dot size increased to `h-2 w-2` (8px) for visibility — 1.5px was below WCAG minimum
- Mobile: inline text badge replaces dot+tooltip since hover is unreliable on touch
- Focus ring for keyboard users navigating to the health indicator

#### 8. Updated event rendering (main component body)
**File**: `apps/web/src/components/billing/billing-activity-log.tsx`

Replace the current `events.map(...)` with grouped rendering:

```typescript
import { usePermissions } from '@/hooks/use-permissions';
import { detectDuplicates } from '@/lib/detect-duplicates';

// Inside component body:
const { canManageBilling } = usePermissions();
const groups = useMemo(() => detectDuplicates(events), [events]);
const hasDuplicates = groups.some(g => g.duplicates.length > 0);

// Track expanded state per group (keyed by primary event ID for stability across re-renders)
const [expandedGroups, setExpandedGroups] = useState<Set<number>>(new Set());

const toggleGroup = (primaryId: number) => {
  setExpandedGroups(prev => {
    const next = new Set(prev);
    if (next.has(primaryId)) next.delete(primaryId);
    else next.add(primaryId);
    return next;
  });
};
```

Then in JSX:
```tsx
{groups.map((group) => {
  const hasDups = group.duplicates.length > 0;
  const isExpanded = expandedGroups.has(group.primary.id);
  const isHighSeverity = HIGH_SEVERITY_TYPES.has(group.primary.eventType);

  return (
    <div key={group.primary.id} className="relative flex flex-col pb-4" role="listitem">
      <div className="flex gap-3">
        <div className={cn(
          'absolute left-[-17px] top-1.5 h-[9px] w-[9px] rounded-full border-2 border-surface-primary',
          dotColor(group.primary.eventType),
        )} />
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2">
            <EventIcon type={group.primary.eventType} className="h-3.5 w-3.5 text-content-tertiary hidden sm:block" />
            <span className="text-xs text-content-secondary">{group.primary.description}</span>
            {hasDups && (
              <DuplicateBadge count={group.duplicates.length} expanded={isExpanded} onClick={() => toggleGroup(group.primary.id)} />
            )}
          </div>
          <time dateTime={group.primary.createdAt} className="text-2xs text-content-tertiary">
            {formatRelative(group.primary.createdAt)}
          </time>
          {hasDups && isHighSeverity && (
            <DuplicateReassurance count={group.duplicates.length} />
          )}
        </div>
      </div>
      {hasDups && (
        <>
          {/* Animated visual expansion */}
          <div className={cn(
            "grid motion-safe:transition-[grid-template-rows] motion-safe:duration-200 motion-safe:ease-in-out",
            isExpanded ? "grid-rows-[1fr]" : "grid-rows-[0fr]"
          )}>
            <div className="overflow-hidden" aria-hidden="true">
              <ExpandedDuplicates duplicates={group.duplicates} isAdmin={canManageBilling} />
            </div>
          </div>
          {/* Screen reader announcement (separate from visual animation to avoid re-read issues) */}
          <div className="sr-only" aria-live="polite">
            {isExpanded && `${group.duplicates.length} duplicate entries from webhook retries`}
          </div>
        </>
      )}
    </div>
  );
})}
```

**Design decisions:**
- `canManageBilling` from `usePermissions()` instead of `role === 'owner'` — future-proof (if admin gets billing access, no code change needed)
- Expand/collapse animated via CSS grid `grid-rows-[0fr]` → `grid-rows-[1fr]` — no JS measurement, works with dynamic height content
- `motion-safe:` prefix on all transitions respects `prefers-reduced-motion`
- `DuplicateReassurance` renders unconditionally for high-severity events (both collapsed and expanded states)
- Expanded state keyed by `group.primary.id` (stable across re-renders when events change)
- Screen reader announcement via separate `sr-only` + `aria-live="polite"` region (not on the animated container itself, which could re-announce on React re-renders or fail to announce when content is merely revealed via CSS overflow)
- Visual expanded content uses `aria-hidden="true"` since the sr-only region provides the accessible announcement (avoids double-reading)

#### 9. Import additions
**File**: `apps/web/src/components/billing/billing-activity-log.tsx`

```typescript
import { useState, useEffect, useCallback, useMemo, useId } from 'react';
import { ArrowUp, ArrowDown, AlertTriangle, CreditCard, RefreshCw, Copy, Check, ChevronDown } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Tooltip } from '@/components/ui/tooltip';
import { usePermissions } from '@/hooks/use-permissions';
import { detectDuplicates, type BillingEvent } from '@/lib/detect-duplicates';
```

**Note**: The local `interface BillingEvent` definition (from Phase 2) should be removed from this file. Import `BillingEvent` from `@/lib/detect-duplicates` instead — single source of truth.

#### 10. Add anchor ID to billing status section
**File**: `apps/web/src/components/settings/billing-tab.tsx`
**Changes**: Add `id="billing-status"` to the plan/subscription hero card section at the top of the billing tab

```typescript
// On the billing status hero card wrapper div:
<div id="billing-status" className="...existing classes...">
```

This provides the anchor target for the "View current plan" link in `DuplicateReassurance`.

#### 11. Animation note

The project's `tailwind.config.ts` already defines `animate-fade-in` (opacity-only, 200ms). Use this existing animation for the staggered entry appearance — no custom CSS keyframes needed. The inline `style={{ animationDelay }}` sets per-entry stagger. The existing animation does NOT set `animation-delay` so inline style takes precedence correctly.

If a slide-up effect is desired during implementation, use the existing `animate-slide-up` (translateY(8px) + opacity) instead. Both are already configured in the project.

### Tests (write alongside implementation — TDD):

#### Unit Tests (`apps/web/src/lib/detect-duplicates.test.ts`):
- `detectDuplicates` with no duplicates → all groups have empty duplicates array
- `detectDuplicates` with matching stripeEventId → events grouped correctly
- `detectDuplicates` with null stripeEventId + same eventType + same description within 5 min → fuzzy grouped
- `detectDuplicates` with null stripeEventId + same eventType + DIFFERENT description → NOT grouped (false positive prevention)
- `detectDuplicates` with same eventType but different stripeEventId → NOT grouped
- `detectDuplicates` with null stripeEventId + same eventType + same description but >5 min apart → NOT grouped
- `detectDuplicates` with 3+ duplicates of same event → all in one group (chain matching: each within 5min of previous)
- `detectDuplicates` with 3+ retries where each is <5min from previous but >5min from first → still grouped (chain comparison validates this)
- Edge: single event → one group with no duplicates
- Edge: empty events → empty groups

#### Component Tests (`apps/web/src/components/billing/billing-activity-log.test.tsx`):
- Render with no duplicates → no badges, no health dot, zero visual difference
- Render with duplicates → badge visible with "2x" text and chevron, health indicator visible
- Click badge → expanded view appears with "retry" badges and background tint
- High-severity duplicate → inline reassurance callout visible WITHOUT clicking
- High-severity duplicate expanded → reassurance callout STILL visible
- "View current plan" link present and points to `#billing-status`
- `canManageBilling: true` → Stripe event ID visible in expanded view
- `canManageBilling: false` → Stripe event ID hidden
- Copy button → clipboard write called (mock navigator.clipboard)
- Clipboard failure → state shows "select & copy" hint (no deprecated execCommand)
- Badge has aria-expanded attribute toggling correctly
- sr-only aria-live region announces duplicate count when expanded
- Badge tooltip visible on hover/focus (inline tooltip, not Tooltip wrapper)
- No double tab-stop on badge (single focusable element)
- Expanded state persists across "Load more" re-renders (keyed by primary.id)

### Success Criteria:

#### Automated Verification:
- [x] All unit tests for `detectDuplicates` pass
- [ ] Component tests for duplicate rendering pass
- [x] TypeScript compiles without errors
- [x] Lint passes
- [x] Existing billing tests still pass

#### Manual Verification:
- [ ] Activity log renders normally when no duplicates exist (zero visual difference from before)
- [ ] When duplicate events exist: badge shows "2x" with chevron, timeline is clean (scary headline NOT repeated)
- [ ] Clicking badge expands with smooth animation to show sub-entries with "retry" label
- [ ] Tooltip on badge provides immediate context ("Received N times due to payment provider retries...")
- [ ] Tooltip on "retry" badge shows reassurance message
- [ ] High-severity duplicates (subscription.deleted, payment.failed) show inline reassurance WITHOUT clicking
- [ ] Inline reassurance remains visible when expanded (does NOT disappear)
- [ ] "View current plan" link scrolls/navigates to billing status section
- [ ] Health indicator: dot visible on desktop (hover shows tooltip), text badge on mobile
- [ ] `canManageBilling` users see Stripe event ID in expanded view with copy button
- [ ] Non-billing-manager roles do NOT see Stripe event ID
- [ ] Copy button copies event ID to clipboard with checkmark feedback
- [ ] Copy failure shows "select & copy" hint with selectable text (non-HTTPS graceful degradation)
- [ ] Mobile: badge touch target is 44pt minimum, expanded entries stack correctly
- [ ] Accessibility: badge is keyboard-accessible with single tab stop (no double-focus), aria-expanded works, tooltip reachable via focus-within
- [ ] Accessibility: expanded content announced via sr-only aria-live region
- [ ] Accessibility: health dot button has single tab stop with focus ring visible
- [ ] Reduced motion: animations disabled when `prefers-reduced-motion: reduce` is set
- [ ] Chevron rotates on expand/collapse (or snaps with reduced motion)
- [ ] Staggered entrance animation on expanded entries (subtle 50ms delay per entry)

---

## Testing Strategy

Tests are written alongside implementation (TDD approach):
- Phase 1: Backend unit tests verifying stripeEventId propagation through the webhook → handler → logBillingEvent chain. Update existing `stripe-webhook.service.test.ts` assertions to verify arguments with `toHaveBeenCalledWith`.
- Phase 2: Type verification via TypeScript compilation
- Phase 3: Unit tests for `detectDuplicates` logic (pure function, no component rendering needed) + component render tests for the UI states

Use the `manage-tests` skill (planning mode) when implementing test files.

## Performance Considerations

- `detectDuplicates` runs on at most 20 events per page (cursor pagination limit). The fuzzy `findIndex` is O(n*m) where n=events and m=groups, but with n=20 this is negligible.
- `useMemo` ensures detection only re-runs when `events` array changes.
- No additional API calls or network requests — purely frontend computation on already-fetched data.
- Expanded state stored in component local state (not persisted) — resets on navigation/refresh.
- CSS grid animation uses GPU-composited properties (no layout thrashing).

## Quality Rules Compliance (REQUIRED)

| Rule | Relevant? | How Satisfied |
|------|-----------|---------------|
| QR-001: No sequential loop updates | No | No DB updates in this feature |
| QR-002: All queries must have limits | Yes | `getBillingEvents` already has `.limit(20)` — unchanged |
| QR-003: No raw parseInt | No | No parseInt usage |
| QR-004: JSONB typed access | No | No JSONB access |
| QR-005: Rate limiting fail closed | No | No rate limiting changes |
| QR-006: Dedup/idempotency TTL | No | No dedup changes (read-only feature) |
| QR-007: Token format validation | No | No token handling |
| QR-008: Public endpoint rate limiting | No | No new endpoints |
| QR-009: Fire-and-forget error logging | No | No fire-and-forget patterns |
| QR-010: Loops/waits with timeouts | No | No polling or waits |
| QR-011: DB commit before side-effects | No | No DB writes in this feature (frontend only for detection) |
| QR-012: No hardcoded enum strings | Yes | Event type strings used in `HIGH_SEVERITY_TYPES` and detection — these match the values already stored in DB by existing code. Using a Set constant, not inline strings in business logic. |
| QR-013: Centralized config | No | No env vars used |
| QR-014: Distinct states | No | No new status fields |
| QR-015: Bulk-load before loop | No | No loop DB queries |

## Migration Notes

- No schema migration needed — `stripe_event_id` column already exists
- Existing events will have `stripeEventId = null` — the fuzzy fallback handles these (within 5-minute windows)
- New events (after Phase 1 deploy) will have `stripeEventId` populated — exact matching applies regardless of retry interval
- No data backfill needed — the dual detection strategy handles both old and new events gracefully
- **Transition for existing users**: Users who previously saw duplicate entries will now see them collapsed with a badge. The first time this appears, the badge tooltip explains the pattern. No migration banner needed since the change is purely additive (information preserved, just grouped differently).

## Known Limitations (Accepted)

1. **Fuzzy window for old events**: The 5-minute fuzzy match window may miss duplicates from Stripe's exponential backoff (retries at 1hr, 2hr intervals). This only affects pre-Phase-1 events with null stripeEventId. After Phase 1 deploys, all new events use exact stripeEventId matching which handles any retry interval.

2. **Pagination boundary**: If duplicates are split across page boundaries (unlikely for webhook retries which arrive within seconds), they won't be grouped until both pages are loaded. After "Load more", the merged array correctly groups them.

3. **handleSubscriptionUpdated conditional logging**: Some `subscription.updated` events with unknown price IDs don't produce billing event entries. Pre-existing behavior, not in scope.

## References

- Issue: #319
- Parent issue: #304 (silent failures)
- Related fix: #300 (dedup TTL)
- Schema: `packages/db/src/schema/billing-events.ts:11`
- Backend service: `apps/api/src/modules/billing/billing.service.ts:854-893`
- Webhook service: `apps/api/src/modules/billing/stripe-webhook.service.ts:44-86`
- Frontend component: `apps/web/src/components/billing/billing-activity-log.tsx`
- API client: `apps/web/src/lib/api-client.ts:346-351`
- Permissions: `packages/shared/src/constants/permissions.ts`
- UI components: `apps/web/src/components/ui/badge.tsx`, `apps/web/src/components/ui/tooltip.tsx`
- Detection utility: `apps/web/src/lib/detect-duplicates.ts` (new file)
- Billing tab (anchor target): `apps/web/src/components/settings/billing-tab.tsx`
