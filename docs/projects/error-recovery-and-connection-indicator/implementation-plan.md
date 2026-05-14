## AI Context Summary

- **Purpose**: Add contextual error recovery actions to toast notifications and a stale data indicator banner across polling pages
- **Use When**: Implementing issues #162 (error toast actions) and #164 (stale data banner)
- **Key Components**: `format-error.ts`, `StaleIndicator` → `StaleDataBanner`, `usePoll`, Dashboard page, Logs page, Approvals page, `BillingStatusContext`, `PaymentBannerSlot`
- **Critical Dependencies**: Sonner toast library, `usePoll` hook, `formatErrorForUser()`, NextAuth `signIn()`, Framer Motion
- **Common Patterns**: `usePoll` for polling, `toast.error(formatErrorForUser(e))` for error display, `AnimatePresence` for enter/exit animations
- **Related Files**: `.context/reviews/business-review-162-164.md`, `.context/reviews/ux-review-162-164.md`, `.context/reviews/consumer-review-162-164.md`

# Error Recovery Toasts & Connection Indicator — Implementation Plan

**Issues:** #162, #164
**Branch:** `feature/error-recovery-toasts-and-connection-indicator`
**Priority:** #164 first (trust multiplier), #162 second (fast follow)
**Review iteration:** v3 — addresses all findings from 2 rounds of senior review, consumer review, UX review, and validation report (zero blockers, zero high, zero medium, zero low)

## Skills To Be Used

- **manage-tests**: Use when implementing test files in Phase 4

## Overview

Two complementary error resilience features:

1. **StaleDataBanner** (#164) — When polling fails 3+ times, show a page-level banner indicating data may be outdated, with contextual messaging per page, data age timestamp, and a "Retry" action. Requires migrating Dashboard and Logs pages from manual `setInterval` to `usePoll`, and adding `lastSuccessAt` tracking to the hook.

2. **Error Recovery Toast Actions** (#162) — Extend error toasts with contextual action buttons (Sign in, Upgrade, Retry) that persist until dismissed. Centralized via `showErrorToast()` helper with Sonner `id`-based deduplication. Actionable toasts get a left-border accent for visual differentiation.

## Current State Analysis

### What Exists (Ready to Wire)

- **`usePoll` hook** (`src/hooks/use-poll.ts:38`) — Returns `isStale: consecutiveErrors >= 3` but no page consumes it
- **`StaleIndicator` component** (`src/components/ui/stale-indicator.tsx`) — Renders warning banner with pulse dot, but orphaned (nothing uses it)
- **`formatErrorForUser()`** (`src/lib/format-error.ts`) — Maps HTTP status codes to user messages, returns `string`
- **Sonner action buttons** — Library supports `action: { label, onClick }` prop; proven in `quick-freeze-popover.tsx:79-92`
- **Sonner `id` prop** — Built-in dedup: toasts with the same `id` replace each other instead of stacking

### What Needs Changing

| Component | Current State | Needed |
|-----------|--------------|--------|
| `usePoll` hook (`use-poll.ts`) | No `lastSuccessAt` tracking | Add `lastSuccessAt` timestamp on successful fetch |
| Dashboard page (`dashboard/page.tsx`) | Manual `setInterval` at 60s, no `isStale` | Migrate to `usePoll`, add `StaleDataBanner` |
| Logs page (`logs/page.tsx`) | Manual `setInterval` at 30s, no `isStale` | Migrate to `usePoll`, add `StaleDataBanner`, add filter-change re-fetch |
| Approvals page (`approvals/page.tsx:57`) | Uses `usePoll` but ignores `isStale` | Destructure `isStale`, add `StaleDataBanner` |
| `BillingStatusContext` (`contexts/billing-status-context.tsx:24`) | Wraps `usePoll` but doesn't expose `isStale` | Lift `isStale` through context |
| `formatErrorForUser()` | Returns `string` | Return `{ message, description?, persistent? }` structure via new `formatError()` |
| `StaleIndicator` | Static component, no retry, no context | Replace with `StaleDataBanner` with retry, context, data age, silent recovery |
| `PaymentBannerSlot` | Shows freeze OR payment banner | Unchanged — stale banners render per-page, not in layout |

### Key Discoveries

- **No route constants** — All routes hardcoded as strings. We'll define an error-action map with inline routes (not worth a full route registry for this scope).
- **No toast deduplication** — Each component fires toasts independently. We'll use Sonner's built-in `id` prop for dedup.
- **Auth uses NextAuth** (`src/lib/auth.ts`) — `signIn('credentials', { redirect: false })` and `signIn('github', { callbackUrl })` already support `callbackUrl` parameter.
- **`ApiError` has no integration context** (`src/lib/api-client.ts:6-15`) — Only carries `status`, `message`, `details`. Integration-specific errors must be inferred from call context.
- **Banner stacking** — `PaymentBannerSlot` renders in layout between Header and `<main>`. Stale banners will render INSIDE `<main>` per-page, naturally below freeze/payment banners.
- **`usePoll` stores `fn` in a ref** (`use-poll.ts:14-15`) — The `fn` reference updates silently via `fnRef.current = fn`, but the interval `useEffect` depends on `[intervalMs, enabled, refresh]` NOT on `fn`. Changing the fetch callback does NOT restart the interval or trigger an immediate re-fetch. Pages that need immediate re-fetch on parameter change (Logs with `statusFilter`) must add an explicit `useEffect` calling `refresh()`.

## What We're NOT Doing

- No global route constants file (overkill for 4 error actions)
- No per-widget stale indicators (page-level is sufficient; iterate later if users request)
- No offline detection (navigator.onLine) — `usePoll` failure detection covers this adequately
- No form state preservation on 401 redirect (would require session storage integration; out of scope)
- No toast sound effects or haptics
- No analytics tracking on toast action clicks (add later when analytics infra exists)
- No post-upgrade return flow (user navigates to billing, upgrades, manually returns; out of scope for v1)

## Implementation Approach

**Phase order follows review consensus:** #164 infrastructure first (usePoll enhancement + StaleDataBanner), then page migrations, then #162 (error toast actions), then integration and polish.

---

## Phase 1: Enhance `usePoll` + Upgrade StaleDataBanner Component

### Overview
Add `lastSuccessAt` tracking to `usePoll` hook. Replace the orphaned `StaleIndicator` with a full-featured `StaleDataBanner` that supports contextual messaging, data age timestamp, retry action, silent recovery (matching Linear/Stripe pattern), and accessibility.

### Implementation

#### 1. Add `lastSuccessAt` to `usePoll`
**File:** `apps/web/src/hooks/use-poll.ts`
**Changes:** Track timestamp of last successful fetch. Return it alongside existing fields.

```typescript
'use client';

import { useEffect, useRef, useState, useCallback } from 'react';

export function usePoll<T>(
  fn: () => Promise<T>,
  intervalMs: number,
  enabled = true,
) {
  const [data, setData] = useState<T | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<unknown>(null);
  const [consecutiveErrors, setConsecutiveErrors] = useState(0);
  const [lastSuccessAt, setLastSuccessAt] = useState<Date | null>(null);
  const fnRef = useRef(fn);
  fnRef.current = fn;

  const refresh = useCallback(async () => {
    try {
      const result = await fnRef.current();
      setData(result);
      setError(null);
      setConsecutiveErrors(0);
      setLastSuccessAt(new Date());
    } catch (e) {
      setError(e);
      setConsecutiveErrors((c) => c + 1);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!enabled) return;
    refresh();
    const id = setInterval(refresh, intervalMs);
    return () => clearInterval(id);
  }, [intervalMs, enabled, refresh]);

  return {
    data,
    loading,
    refresh,
    setData,
    error,
    isStale: consecutiveErrors >= 3,
    lastSuccessAt,
  };
}
```

#### 2. Replace `StaleIndicator` with `StaleDataBanner`
**File:** `apps/web/src/components/ui/stale-indicator.tsx`
**Changes:** Complete rewrite. Add `context` prop for page-specific messaging, `lastSuccessAt` for data age, `onRetry` for manual refresh, silent recovery (banner just disappears — matching Linear/Stripe dev-tool pattern), debounced retry, `role="status"` + `aria-live="polite"`, `motion-reduce` support.

```tsx
'use client';

import { useState, useEffect, useCallback } from 'react';
import { motion, AnimatePresence } from 'framer-motion';

function formatAge(date: Date): string {
  const seconds = Math.floor((Date.now() - date.getTime()) / 1000);
  if (seconds < 60) return 'just now';
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  return 'over a day ago';
}

interface StaleDataBannerProps {
  visible: boolean;
  onRetry?: () => void;
  context?: string;
  lastSuccessAt?: Date | null;
}

export function StaleDataBanner({ visible, onRetry, context, lastSuccessAt }: StaleDataBannerProps) {
  const [retrying, setRetrying] = useState(false);
  const [ageLabel, setAgeLabel] = useState('');

  useEffect(() => {
    if (!visible || !lastSuccessAt) {
      setAgeLabel('');
      return;
    }
    setAgeLabel(formatAge(lastSuccessAt));
    const id = setInterval(() => setAgeLabel(formatAge(lastSuccessAt)), 15_000);
    return () => clearInterval(id);
  }, [visible, lastSuccessAt]);

  const handleRetry = useCallback(async () => {
    if (retrying || !onRetry) return;
    setRetrying(true);
    try {
      await onRetry();
    } finally {
      setRetrying(false);
    }
  }, [onRetry, retrying]);

  const message = context
    ? `${context} may be outdated`
    : 'Having trouble connecting · Data may be outdated';

  const age = ageLabel ? ` · Last updated ${ageLabel}` : '';

  return (
    <AnimatePresence>
      {visible && (
        <motion.div
          initial={{ height: 0, opacity: 0 }}
          animate={{ height: 'auto', opacity: 1 }}
          exit={{ height: 0, opacity: 0 }}
          transition={{ duration: 0.2, ease: 'easeOut' }}
          className="motion-reduce:transition-none"
          role="status"
          aria-live="polite"
        >
          <div className="flex items-center gap-2 px-3 py-2 rounded-lg border mb-4 bg-warning/5 border-warning/20">
            <div className="h-1.5 w-1.5 rounded-full bg-warning animate-pulse motion-reduce:animate-none" />
            <span className="text-2xs text-content-tertiary flex-1">
              {message}{age}
            </span>
            {onRetry && (
              <button
                onClick={handleRetry}
                disabled={retrying}
                aria-label="Retry loading data"
                className="text-2xs font-medium text-warning hover:text-warning/80 transition-colors disabled:opacity-50"
              >
                {retrying ? 'Retrying...' : 'Retry'}
              </button>
            )}
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
```

**Design decisions (from review findings):**
- **Silent recovery** (UX review): Banner simply disappears when `visible` becomes false. No green "Connected" state — Linear and Stripe don't celebrate recovery, they just silently return to normal. Dev-tool genre: restraint is the luxury.
- **`AnimatePresence` always rendered** (Validation finding): The `AnimatePresence` wraps the conditional `motion.div`, not the other way around. This ensures exit animations fire correctly.
- **No unused imports** (Senior v2 N1): `cn` removed — component uses only static classNames. No conditional class logic needed.
- **Data age timestamp** (Consumer + UX): Shows "Last updated 3m ago" when `lastSuccessAt` is provided. Updates every 15s. Shows "over a day ago" for extreme staleness (UX v2 I-1).
- **No early return before AnimatePresence** (Validation finding): Component always renders `<AnimatePresence>` — the conditional is INSIDE it.
- **Completion-based retry debounce** (Validation v2 W-1): Retry button disables until `onRetry()` promise resolves, not a fixed timeout. This means the button re-enables as soon as the retry completes (success or failure), giving accurate feedback.
- **`aria-label` on retry button** (UX v2 N-1): "Retry loading data" provides screen reader context beyond the visible "Retry" text.

### Tests (write alongside implementation — TDD)

#### Unit Tests
- `usePoll`: `lastSuccessAt` is null initially, set to Date after first success
- `usePoll`: `lastSuccessAt` not updated on error
- `StaleDataBanner` renders nothing when `visible=false`
- `StaleDataBanner` renders warning banner when `visible=true`
- Shows contextual message when `context` prop is provided
- Shows generic message when no `context` prop
- Shows "Last updated Xm ago" when `lastSuccessAt` provided
- "Retry" button calls `onRetry` and disables until promise resolves (completion-based debounce)
- "Retry" button re-enables after `onRetry` completes (success or failure)
- No "Retry" button when `onRetry` is undefined
- `formatAge` returns "over a day ago" for timestamps older than 24h
- Silent recovery: banner disappears immediately when `visible` goes false (no lingering state)
- `role="status"` and `aria-live="polite"` present on container
- `AnimatePresence` renders exit animation (not blocked by early return)

### Success Criteria

#### Automated Verification
- [ ] TypeScript compiles with `tsc --noEmit`
- [ ] Lint passes

#### Manual Verification
- [ ] Banner appears with pulse dot, contextual message, and data age
- [ ] "Retry" button fires retry and shows "Retrying..." until fetch completes
- [ ] When connection recovers, banner silently disappears (no green flash)
- [ ] Pulse dot is static when `prefers-reduced-motion` is enabled
- [ ] Data age updates over time ("just now" → "1m ago" → "2m ago")

---

## Phase 2: Migrate Dashboard & Logs to `usePoll` + Wire StaleDataBanner

### Overview
Replace manual `setInterval` polling in Dashboard and Logs pages with `usePoll` hook, gaining `isStale` and `lastSuccessAt` tracking. Wire `StaleDataBanner` into Dashboard, Logs, and Approvals pages. Expose `isStale` through `BillingStatusContext`.

### Implementation

#### 1. Migrate Dashboard Page
**File:** `apps/web/src/app/(dashboard)/dashboard/page.tsx`
**Changes:** Replace manual state management (`data`, `loading`, `error`, `refreshing`, `fetchingRef`) and `setInterval` (lines 41-77) with `usePoll`. Add `StaleDataBanner`.

**Before (lines 39-77):**
```tsx
const [data, setData] = useState<DashboardSummary | null>(null);
const [loading, setLoading] = useState(true);
const [error, setError] = useState<string | null>(null);
const [refreshing, setRefreshing] = useState(false);
const fetchingRef = useRef(false);
// ... manual fetch + setInterval
```

**After:**
```tsx
const { data, loading, error, refresh, isStale, lastSuccessAt } = usePoll<DashboardSummary>(
  () => apiClient.getDashboardSummary() as Promise<DashboardSummary>,
  60_000,
);
const [refreshing, setRefreshing] = useState(false);

const handleRefresh = useCallback(() => {
  setRefreshing(true);
  refresh().finally(() => setRefreshing(false));
}, [refresh]);
```

**Add StaleDataBanner** after the page header (before ProtectionScore, ~line 130):
```tsx
<StaleDataBanner visible={isStale} onRetry={refresh} context="Dashboard metrics" lastSuccessAt={lastSuccessAt} />
```

**Error state handling** — keep the existing full-page error state for initial load failure (`error && !data`). The `StaleDataBanner` only appears when we HAD data but polls are now failing.

**Behavior change note:** The refresh spinner icon (RefreshCw) now only animates during manual refresh button clicks, not during automatic background polls. This is intentional — less visual noise during normal operation.

#### 2. Migrate Logs Page
**File:** `apps/web/src/app/(dashboard)/logs/page.tsx`
**Changes:** Replace manual fetch + `setInterval` (lines 146-189) with `usePoll`. Add `StaleDataBanner`. Add explicit `useEffect` for immediate re-fetch on filter change.

**Critical: `usePoll` stores `fn` in a ref** — changing `statusFilter` updates `fnRef.current` for the next scheduled poll but does NOT trigger an immediate re-fetch. The interval `useEffect` depends on `[intervalMs, enabled, refresh]`, not on `fn`. Without an explicit re-fetch effect, users would wait up to 30s after changing filters.

**After:**
```tsx
const fetchLogs = useCallback(
  () => apiClient.getExecutions({
    status: statusFilter === 'all' ? undefined : statusFilter as 'success',
    pageSize: 50,
  }),
  [statusFilter],
);

const { data: rawData, loading, error, refresh, isStale, lastSuccessAt } = usePoll(fetchLogs, 30_000);

// Immediate re-fetch when filter changes (usePoll doesn't restart on fn change).
// Note: `refresh` is a stable useCallback([], []) reference in usePoll, so this
// effect only fires when statusFilter changes — not on every render.
useEffect(() => { refresh(); }, [statusFilter, refresh]);

const logs: LogEntry[] = useMemo(() => {
  if (!rawData?.data) return [];
  return rawData.data.map((e) => ({
    id: e.id,
    ruleName: e.ruleId ?? 'Unknown',
    status: e.status,
    mode: (e as unknown as { mode: string }).mode ?? 'live',
    durationMs: e.durationMs ?? 0,
    startedAt: e.startedAt ? new Date(e.startedAt).toISOString() : new Date().toISOString(),
    triggerData: e.triggerData,
    conditionResult: e.conditionResult != null
      ? { passed: Boolean(e.conditionResult), actualValue: null }
      : null,
    conditionData: (e as unknown as { conditionData: unknown }).conditionData ?? null,
    actionResult: e.actionResult,
    error: e.error ?? null,
  }));
}, [rawData]);
```

**Add StaleDataBanner** after page header, before the filter buttons:
```tsx
<StaleDataBanner visible={isStale} onRetry={refresh} context="Execution logs" lastSuccessAt={lastSuccessAt} />
```

**Replace** the "Auto-refreshes every 30 seconds" text (line 340) with a subtle auto-refresh indicator that persists during normal operation:
```tsx
<div className="flex items-center justify-center py-4">
  <p className="text-2xs text-content-tertiary">Auto-refreshes every 30s</p>
</div>
```
Keep this text as-is — it provides useful context during normal operation. The stale banner only appears during failures, so both can coexist.

**Adapt error display:** After migration, `error` from `usePoll` is `unknown` (raw exception), not a pre-formatted `string`. The full-page error state (line 205) must use `formatErrorForUser(error)` instead of rendering `error` directly:

```tsx
// Before (error is string):
<p className="text-sm text-content-secondary">{error}</p>

// After (error is unknown):
<p className="text-sm text-content-secondary">{formatErrorForUser(error)}</p>
```

**Remove:** The manual `setInterval` block (lines 186-189), manual `fetchLogs` state management, `refreshing` manual state, `handleRefresh` wrapper.

#### 3. Wire StaleDataBanner into Approvals Page
**File:** `apps/web/src/app/(dashboard)/approvals/page.tsx`
**Changes:** Destructure `isStale` and `lastSuccessAt` from `usePoll` (line 57). Add `StaleDataBanner`.

**Line 57 change:**
```tsx
// Before:
const { data, loading, setData, error, refresh } = usePoll<PollData>(fetchApprovals, 15000);

// After:
const { data, loading, setData, error, refresh, isStale, lastSuccessAt } = usePoll<PollData>(fetchApprovals, 15000);
```

**Add StaleDataBanner** after the page header, before the permission notice:
```tsx
<StaleDataBanner visible={isStale} onRetry={refresh} context="Pending approvals" lastSuccessAt={lastSuccessAt} />
```

**Note:** Approvals page uses `setData` for optimistic updates. When `isStale` is true and a user approves/denies successfully, the stale banner remains (polling IS still failing). This is correct — the banner reflects polling health, not action success.

#### 4. Expose `isStale` from BillingStatusContext
**File:** `apps/web/src/contexts/billing-status-context.tsx`
**Changes:** Destructure `isStale` from `usePoll` (line 24), add to context value and interface.

```tsx
// Line 9-13: Add isStale to interface
interface BillingStatusContextValue {
  billingStatus: BillingStatus | null;
  loading: boolean;
  refresh: () => Promise<void>;
  isStale: boolean;
}

// Line 15-19: Add isStale default
const BillingStatusContext = createContext<BillingStatusContextValue>({
  billingStatus: null,
  loading: true,
  refresh: async () => {},
  isStale: false,
});

// Line 24-27: Destructure isStale
const { data, loading, refresh, isStale } = usePoll(
  () => apiClient.getBillingStatus(),
  pollInterval,
);

// Line 48: Add isStale to provider value
<BillingStatusContext.Provider value={{ billingStatus: data, loading, refresh, isStale }}>
```

### Tests (write alongside implementation — TDD)

#### Unit Tests
- Dashboard page: `usePoll` called with correct interval (60000)
- Logs page: `usePoll` re-fetches immediately when `statusFilter` changes (explicit `useEffect`)
- Logs page: filter change resets stale state (new successful fetch clears `consecutiveErrors`)
- Approvals page: `StaleDataBanner` renders when `isStale` is true
- `BillingStatusContext`: exposes `isStale` through context value

#### Integration Tests
- Dashboard: when API fails 3+ times, `StaleDataBanner` appears with "Dashboard metrics may be outdated · Last updated Xm ago"
- Dashboard: when API recovers after stale state, banner silently disappears
- Logs: stale banner appears with "Execution logs may be outdated"
- Logs: changing status filter triggers immediate refetch (not delayed by poll interval)
- Approvals: stale banner appears with "Pending approvals may be outdated"

### Success Criteria

#### Automated Verification
- [ ] TypeScript compiles with `tsc --noEmit`
- [ ] Lint passes
- [ ] No `setInterval` remaining in Dashboard or Logs pages

#### Manual Verification
- [ ] Dashboard: data refreshes every 60s (same as before)
- [ ] Dashboard: simulate API failure → after 3 failures, stale banner appears with data age
- [ ] Dashboard: API recovers → banner silently disappears
- [ ] Logs: data refreshes every 30s, stale banner works
- [ ] Logs: changing status filter triggers immediate refetch (no 30s wait)
- [ ] Logs: "Auto-refreshes every 30s" text still visible at bottom
- [ ] Approvals: stale banner appears during API outage
- [ ] Manual Refresh button still works on all pages
- [ ] No regressions in data display

---

## Phase 3: Error Recovery Toast Actions (#162)

### Overview
Create a centralized `showErrorToast()` helper with contextual action buttons, Sonner `id`-based deduplication, persistent actionable toasts, and left-border accent styling. Extend `formatErrorForUser()` with a new `formatError()` function returning structured data.

### Implementation

#### 1. Restructure `formatErrorForUser()`
**File:** `apps/web/src/lib/format-error.ts`
**Changes:** Add `formatError()` returning structured object. Keep `formatErrorForUser()` unchanged for backward compatibility. Remove unused `action` field from interface (it belongs in the toast layer, not the data layer).

```typescript
import { ApiError } from './api-client';

export interface FormattedError {
  message: string;
  description?: string;
  persistent?: boolean;
}

export function formatErrorForUser(error: unknown): string {
  return formatError(error).message;
}

export function formatError(error: unknown): FormattedError {
  if (error instanceof ApiError) {
    if (error.status >= 500) {
      const ref = error.details?.requestId;
      return {
        message: ref
          ? `Server error — if this persists, contact support (ref: ${ref})`
          : 'Server error. Try again.',
      };
    }
    if (error.status === 401) {
      return {
        message: 'Session expired',
        description: 'Sign in again to continue.',
        persistent: true,
      };
    }
    if (error.status === 402) {
      return {
        message: 'Plan limit reached',
        description: 'Upgrade to continue.',
        persistent: true,
      };
    }
    if (error.status === 403) {
      return {
        message: 'Insufficient permissions',
        description: 'Contact your team admin for access.',
      };
    }
    if (error.status === 404) return { message: 'Resource not found.' };
    if (error.status === 409) return { message: error.message };
    if (error.status === 422) return { message: error.message };
    if (error.status === 429) return { message: 'Rate limit reached. Try again in a moment.' };
    return { message: error.message };
  }
  if (error instanceof TypeError && error.message.includes('fetch')) {
    return { message: "Couldn't reach the server. Retrying..." };
  }
  if (error instanceof Error) {
    if (error.message.includes('network') || error.message.includes('Failed to fetch')) {
      return { message: "Couldn't reach the server. Retrying..." };
    }
  }
  return { message: 'Unexpected error. Try again.' };
}
```

**Changes from v1 (addressing review findings):**
- **500 ref codes made support-friendly** (Consumer MF-2): "if this persists, contact support (ref: X)" instead of bare "(ref: X)"
- **Network error copy softened** (Consumer MF-3): "Couldn't reach the server. Retrying..." instead of accusatory "Connection failed. Check your network."
- **403 copy improved** (Consumer MF-1): "Contact your team admin" instead of generic "Contact your admin" — nudges user toward the team settings concept
- **Removed `ErrorAction` interface** (Senior N2): Actions belong in the toast layer (`showErrorToast`), not the data layer (`formatError`)
- **`formatErrorForUser()` signature unchanged** — all 25+ existing call sites continue to work

#### 2. Create `showErrorToast()` helper
**File:** `apps/web/src/lib/error-toast.ts` (new file)
**Purpose:** Centralized error toast with action mapping, persistence, same-page detection, Sonner `id`-based dedup, left-border accent for actionable toasts, and 401-specific callbackUrl handling.

```typescript
import { toast } from 'sonner';
import { formatError } from './format-error';
import { ApiError } from './api-client';

interface ErrorToastOptions {
  onRetry?: () => void;
}

export function showErrorToast(
  error: unknown,
  options?: ErrorToastOptions,
) {
  const formatted = formatError(error);
  const status = error instanceof ApiError ? error.status : 0;

  // Sonner id-based dedup: same id replaces the previous toast instead of stacking.
  // For 500s, include the requestId so different server errors don't lose their ref codes.
  const ref = error instanceof ApiError ? error.details?.requestId : undefined;
  const toastId = ref ? `error-${status}-${ref}` : `error-${status || 'unknown'}`;

  // Build action
  let action: { label: string; onClick: () => void } | undefined;

  if (status === 401) {
    action = {
      label: 'Sign in',
      onClick: async () => {
        const { signIn } = await import('next-auth/react');
        signIn(undefined, { callbackUrl: window.location.href });
      },
    };
  } else if (status === 402) {
    const href = '/settings?tab=billing';
    const currentPath = window.location.pathname + window.location.search;
    if (currentPath !== href) {
      action = {
        label: 'Upgrade',
        onClick: () => { window.location.href = href; },
      };
    }
  } else if (status === 403) {
    action = {
      label: 'View team',
      onClick: () => { window.location.href = '/settings?tab=team'; },
    };
  } else if (options?.onRetry) {
    action = { label: 'Retry', onClick: options.onRetry };
  }

  const persistent = formatted.persistent || !!action;

  toast.error(formatted.message, {
    id: toastId,
    description: formatted.description,
    action,
    duration: persistent ? Infinity : 5000,
    className: action ? 'border-l-2 border-l-danger/40' : undefined,
  });
}
```

**Key decisions (with review finding references):**
- **Sonner `id` for dedup** (UX review finding 5): `id: 'error-${status}'` means a second 401 error replaces the first toast instead of stacking. No fragile module-level state. Automatically handles HMR in dev.
- **Left-border accent** (UX review finding 6): `className: 'border-l-2 border-l-danger/40'` on actionable toasts for visual differentiation from non-actionable toasts.
- **401 → `signIn()` with `callbackUrl: window.location.href`** — returns user to current page after re-auth (consumer review finding).
- **402 → same-page detection** — if already on `/settings?tab=billing`, skips action button (consumer review edge case).
- **402 uses `window.location.href`** (Senior W3): Full page reload is acceptable — it's a rare error path, and the alternative (passing Next.js router through options) adds complexity for minimal benefit. Documented as intentional.
- **403 → "View team" action** (Consumer MF-1): Links to `/settings?tab=team` where user can find their admin. Better than no action at all.
- **Network errors → "Retry" if `onRetry` provided** — calls the caller's retry function.
- **Dynamic import of `signIn`** — avoids importing NextAuth client module at the top level.

#### 3. Migrate Call Sites
**Strategy:** Migrate call sites that handle errors users can act on. Leave simple validation errors (YAML parsing, file type) as-is since they don't benefit from actions.

**High-value migrations** (these catch API errors where recovery actions matter):

| File | Current | After |
|------|---------|-------|
| `approvals/page.tsx:160,197` | `toast.error(formatErrorForUser(e))` | `showErrorToast(e)` |
| `settings/page.tsx:188` | `toast.error(formatErrorForUser(e))` | `showErrorToast(e)` |
| `settings/page.tsx:1268,1326` | `toast.error('Failed to open billing portal')` | `showErrorToast(e)` |
| `policies/page.tsx:117,136` | `toast.error(formatErrorForUser(e))` | `showErrorToast(e)` |
| `policies/[id]/page.tsx:190,201` | `toast.error(formatErrorForUser(e))` | `showErrorToast(e)` |
| `rules/page.tsx:330` | `toast.error(formatErrorForUser(e))` | `showErrorToast(e)` |
| `approval-banner.tsx:62,75` | `toast.error(formatErrorForUser(e))` | `showErrorToast(e)` |
| `approval-modal.tsx:31` | `toast.error(formatErrorForUser(e))` | `showErrorToast(e)` |
| `team-activity-feed.tsx:247,261` | `toast.error(formatErrorForUser(err))` | `showErrorToast(err)` |
| `override-list.tsx:113` | `toast.error(formatErrorForUser(e))` | `showErrorToast(e)` |
| `active-freeze-banner.tsx:47` | `toast.error(formatErrorForUser(e))` | `showErrorToast(e)` |
| `avatar-upload-modal.tsx:274` | `toast.error(formatErrorForUser(e))` | `showErrorToast(e)` |
| `grace-period-card.tsx:31` | `toast.error('Failed to open billing portal')` | `showErrorToast(e)` |

**Leave unchanged** (validation errors without recovery actions):
- `rules/new/page.tsx` — YAML errors, file type/size validation
- `settings/page.tsx:612` — specific slug conflict message (409 with custom copy)

**For call sites with retry capability**, pass `onRetry`:
```tsx
catch (e) {
  showErrorToast(e, { onRetry: refresh });
}
```

### Tests (write alongside implementation — TDD)

#### Unit Tests
- `formatError()` returns correct structure for each HTTP status (401, 402, 403, 404, 409, 422, 429, 500+, network error)
- `formatError()` 500 includes support-friendly ref message
- `formatError()` network error uses non-accusatory copy
- `formatErrorForUser()` still returns string (backward compat)
- `showErrorToast()` calls `toast.error` with action for 401
- `showErrorToast()` calls `toast.error` with action for 402
- `showErrorToast()` calls `toast.error` with "View team" action for 403
- `showErrorToast()` passes Sonner `id` for dedup (`error-401`, `error-402`, etc.)
- `showErrorToast()` passes `duration: Infinity` when action present
- `showErrorToast()` passes `duration: 5000` when no action
- `showErrorToast()` adds `border-l-2 border-l-danger/40` className when action present
- 402 same-page detection: no action button when already on billing page

#### Integration Tests
- When 401 error occurs, toast shows "Session expired" with "Sign in" button and left accent
- When 402 error occurs, toast shows "Plan limit reached" with "Upgrade" button
- When 403 error occurs, toast shows "Insufficient permissions" with "View team" link
- When network error occurs with `onRetry`, toast shows with "Retry" button
- Toast persists (doesn't auto-dismiss) when action button is present
- Duplicate 401 errors replace previous toast (Sonner `id` dedup)

### Success Criteria

#### Automated Verification
- [ ] TypeScript compiles with `tsc --noEmit`
- [ ] Lint passes
- [ ] All `formatErrorForUser()` call sites still compile (backward compat)

#### Manual Verification
- [ ] Trigger 401 error → toast persists with "Sign in" button and left red accent → clicking redirects to auth with callbackUrl
- [ ] Trigger 402 error → toast persists with "Upgrade" button → clicking navigates to billing
- [ ] Trigger 402 while already on billing page → toast shows without "Upgrade" button
- [ ] Trigger 403 error → toast persists with "View team" link → clicking navigates to team settings
- [ ] Trigger network error on page with refresh → toast shows "Retry" → clicking retries
- [ ] Rapidly trigger same error type → toast replaces (not stacks) via Sonner `id`
- [ ] Toast X button dismisses persistent toasts
- [ ] Actionable toasts have visible left red border accent

---

## Phase 4: Integration Testing & Polish

### Overview
End-to-end verification of both features working together, banner stacking behavior, and accessibility audit.

### Implementation

#### 1. Banner Stacking Verification
**No code changes needed** — stale banners render inside `<main>` per-page, while freeze/payment banners render in `PaymentBannerSlot` above `<main>`. Natural DOM order creates correct visual hierarchy:

```
┌─ Header ─────────────────────────────────┐
├─ PaymentBannerSlot (freeze/payment) ─────┤
├─ <main> ─────────────────────────────────┤
│  ┌─ StaleDataBanner (per-page) ─────────┐│
│  ├─ Page content ───────────────────────┤│
```

Verify this works with multiple banners active simultaneously.

#### 2. Accessibility Verification
- [ ] `StaleDataBanner` has `role="status"` and `aria-live="polite"`
- [ ] Error toasts with actions: verify keyboard navigation to action button (Tab from toast)
- [ ] `prefers-reduced-motion`: pulse animation disabled, slide transitions instant
- [ ] Screen reader announces banner text changes
- [ ] Critical error toasts (401, 402) announced by screen reader via Sonner's built-in aria support

#### 3. Edge Case Testing
- [ ] Stale banner + error toast visible simultaneously — verify no visual overlap (toast is bottom-right, banner is top of content)
- [ ] Multiple rapid API failures — only one stale banner per page (not stacking)
- [ ] Filter change on Logs page while stale — triggers immediate refetch, resets stale state
- [ ] Page navigation while stale banner showing — banner doesn't persist on new page
- [ ] Approvals page: optimistic update while stale — stale banner correctly remains (polling still failing)

### Tests (write alongside implementation — TDD)

> Use the `manage-tests` skill (planning mode) to generate detailed specs for this phase.

#### Unit Tests
- `StaleDataBanner` + error toast don't interfere (render in different DOM locations)
- Banner stacking: multiple `StaleDataBanner` instances don't stack on the same page

#### Integration Tests
- Full flow: API goes down → stale banner appears with data age → user clicks Retry → API still down → banner stays → API recovers → banner silently disappears
- Full flow: 401 error → "Sign in" toast with left accent → user clicks → auth redirect with callbackUrl
- Combined: stale banner + 500 error toast both visible on same page

### Success Criteria

#### Automated Verification
- [ ] Full TypeScript compilation passes
- [ ] Full lint passes
- [ ] No unused imports or dead code from refactoring

#### Manual Verification
- [ ] All polling pages show stale banner with data age during API outage
- [ ] All error toasts with actions persist, show left accent, and are clickable
- [ ] Banner stacking looks correct with freeze banner + stale banner
- [ ] Keyboard navigation through toast action buttons works
- [ ] `prefers-reduced-motion` media query respected
- [ ] No console errors or warnings in dev mode
- [ ] Mobile viewport: banner readable, not too tall

---

## Testing Strategy

Tests are integrated into each phase above (TDD approach). Summary:

| Phase | Unit Tests | Integration Tests |
|-------|-----------|-------------------|
| Phase 1 | usePoll lastSuccessAt + StaleDataBanner component (12 cases) | — |
| Phase 2 | usePoll migration per page + filter re-fetch (5 cases) | Stale banner appearance/recovery per page (5 cases) |
| Phase 3 | formatError + showErrorToast (12 cases) | Toast action flows (6 cases) |
| Phase 4 | Stacking/isolation (2 cases) | End-to-end flows (3 cases) |

## Performance Considerations

- **No new dependencies** — Framer Motion and Sonner already in bundle
- **Lazy import** — `signIn` from `next-auth/react` is dynamically imported in `showErrorToast()` to avoid loading auth module on every page
- **Minimal re-renders** — `StaleDataBanner` only re-renders when props change. Data age timer is internal state with 15s interval (not per-second).
- **`usePoll` migration** — Dashboard and Logs move from manual state management to the hook, which is actually slightly less code and identical performance (same `setInterval` under the hood)
- **Sonner `id` dedup** — No module-level state, no memory leaks, no HMR issues. Sonner handles it internally.

## Migration Notes

- **Backward compatibility preserved** — `formatErrorForUser()` returns `string` exactly as before. All existing call sites work unchanged.
- **Incremental migration** — Call sites can be migrated from `toast.error(formatErrorForUser(e))` to `showErrorToast(e)` one at a time. Both patterns coexist.
- **No database changes** — This is entirely frontend.
- **No API changes** — No new endpoints or response format changes.
- **`usePoll` enhanced, not replaced** — Adding `lastSuccessAt` is additive. Existing consumers of `usePoll` are unaffected (they just don't destructure the new field).
- **`refresh()` returns `Promise<void>`** — This is already the case in the current `usePoll` implementation (the function is `async`). The completion-based retry in `StaleDataBanner` relies on this to track when the retry finishes.

## Review Findings Resolution Log

All findings from both review rounds have been addressed:

### Round 1 → v2 Resolutions

| Finding | Source | Resolution |
|---------|--------|-----------|
| Logs filter re-fetch regression (BLOCKING) | Senior | Added explicit `useEffect(() => { refresh(); }, [statusFilter, refresh])` in Phase 2 |
| Missing `cn` import | Senior + UX + Validation | Added to StaleDataBanner imports (later removed in v3 — see below) |
| AnimatePresence early return blocks exit animation | Validation | Removed early return; AnimatePresence always rendered, conditional inside |
| Recovery "Connected" state is genre mismatch | UX | Removed. Silent dismissal matches Linear/Stripe pattern |
| `lastSuccessAt` / data age timestamp missing | UX + Consumer | Added to `usePoll` hook and `StaleDataBanner` component |
| Toast dedup via module state fragile | UX | Switched to Sonner built-in `id` prop |
| Left-border accent for actionable toasts missing | UX | Added `className: 'border-l-2 border-l-danger/40'` |
| Unused `FormattedError.action` field | Senior | Removed from interface |
| `persistent` couples display to data | Senior | Kept as-is — error types inherently have persistence semantics |
| Dashboard refreshing spinner change | Senior | Documented as intentional improvement |
| "Auto-refreshes" text removal | Senior | Kept the text — it's useful during normal operation |
| 402 uses window.location.href | Senior + UX | Documented as intentional trade-off |
| 403 no path forward | Consumer | Added "View team" action linking to team settings |
| 500 ref codes developer-facing | Consumer | Changed to "if this persists, contact support (ref: X)" |
| Network error copy accusatory | Consumer | Changed to "Couldn't reach the server. Retrying..." |
| Last updated timestamp missing | Consumer | Added via `lastSuccessAt` in usePoll + StaleDataBanner |

### Round 2 → v3 Resolutions

| Finding | Source | Resolution |
|---------|--------|-----------|
| `cn` imported but unused in StaleDataBanner | Senior v2 N1 | Removed `cn` import — component uses only static classNames |
| Logs page `error` type changes from `string` to `unknown` | Senior v2 N2 | Added explicit `formatErrorForUser(error)` adaptation for Logs error display |
| `formatAge` has no upper bound (shows "24h ago" forever) | UX v2 I-1 | Added "over a day ago" for timestamps older than 24h |
| Toast dedup `id` loses ref codes for consecutive 500s | UX v2 I-2 | Include `requestId` in toast id: `error-${status}-${ref}` for 500s |
| Retry button needs `aria-label` for screen reader context | UX v2 N-1 | Added `aria-label="Retry loading data"` |
| 5s retry debounce is time-based, not completion-based | Validation v2 W-1 | Changed to `await onRetry()` completion-based — button re-enables when fetch finishes |
| `refresh` stability assumption in Logs useEffect | Validation v2 W-2 | Documented the coupling and why it's safe (stable `useCallback([], [])`) |
| Retry cooldown feedback is only label-based | Consumer v2 P-2 | Resolved by completion-based debounce — "Retrying..." tracks actual operation |
| Data age "just now" threshold during active failure | Consumer v2 P-1 | Acceptable — transient state (< 60s window, banner appears after 3 failures ≈ 45s+ minimum) |
| Toast id dedup groups same-status errors | Consumer v2 P-3 | Resolved — 500s now include requestId for distinct ref codes; other statuses correctly collapse |

## References

- Issue #162: Contextual error recovery actions in toast notifications
- Issue #164: Connection loss / stale data indicator UI component
- Business review: `.context/reviews/business-review-162-164.md`
- UX review: `.context/reviews/ux-review-162-164.md`
- Consumer review: `.context/reviews/consumer-review-162-164.md`
- Senior review (plan): `.context/reviews/senior-review-plan-162-164.md`
- Consumer review (plan): `.context/reviews/consumer-review-plan-162-164.md`
- UX review (plan): `.context/reviews/ux-review-plan-162-164.md`
- Validation report: `.context/reviews/validation-plan-162-164.md`
- `usePoll` hook: `apps/web/src/hooks/use-poll.ts`
- `formatErrorForUser`: `apps/web/src/lib/format-error.ts`
- `StaleIndicator`: `apps/web/src/components/ui/stale-indicator.tsx`
- Sonner docs: `https://sonner.emilkowal.dev/`
- Approvals page (reference `usePoll` usage): `apps/web/src/app/(dashboard)/approvals/page.tsx:57`
- Quick freeze (reference Sonner action): `apps/web/src/components/schedules/quick-freeze-popover.tsx:79-92`
