## AI Context Summary

- **Purpose**: Eliminate silent error swallowing across 9 dashboard/settings components by implementing a tiered error feedback system (critical banners, ghost-state inline fallbacks, silent retries)
- **Use When**: Implementing issue #462 fixes across frontend components
- **Key Components**: GhostData (new), useSilentFetch (new), InlineError (existing), StaleDataBanner (existing), dashboard page, approvals page, schedules page, billing tab, sidebar, notifications page, changelog-pill, landing-updates
- **Critical Dependencies**: Framer Motion, InlineError component, StaleDataBanner component, apiClient, logger
- **Common Patterns**: InlineError compact with retry, GhostData for enrichment fallbacks, useSilentFetch for non-critical data
- **Related Files**: `.context/issue-462-reviews.md`, `docs/context/quality-rules.md`

# Silent Error Feedback — Implementation Plan

**Issue**: [#462](https://github.com/Okekejr/tinyops/issues/462)

## Skills To Be Used

- **manage-tests**: Use when implementing tests in Phase 5

## Overview

Multiple dashboard and settings components catch API errors silently (console.log only or empty catch), leaving users with broken/stale UI and no way to know something failed. This plan implements a **tiered error feedback system** based on data criticality:

- **Tier 1a (Deployment-Critical)**: `InlineError` banner using `status-danger` palette (red glow) + retry — for data affecting deployment safety decisions (freeze windows, approval identities when pending)
- **Tier 1b (Operational-Important)**: `InlineError` banner using `warning` palette (amber) + retry — for operational data that doesn't directly gate deployments (billing usage, digest status)
- **Tier 2 (Supplementary)**: New `GhostData` component — monospace ghost chip with hover-retry for enrichment data (rule names, team members in history)
- **Tier 3 (Non-critical)**: New `useSilentFetch` hook — single background retry with graceful degradation for marketing data

## Current State Analysis

### Key Discoveries:

- `InlineError` (compact mode) already exists at `apps/web/src/components/ui/inline-error.tsx` — used in 14+ components
- `StaleDataBanner` at `apps/web/src/components/ui/stale-indicator.tsx` — pulsing dot + age label + retry
- `WidgetDataError` at `apps/web/src/components/dashboard/widget-data-error.tsx` — thin wrapper around `InlineError`
- Schedules page already uses `InlineError` for status fetch errors (`page.tsx:252-269`) — the freeze window REFRESH catch at line 266 just re-sets `stateError(true)` which IS handled. The issue description's line reference is misleading.
- Notifications page already shows digest error in empty state (`page.tsx:390-402`) — but ONLY in empty state
- Dashboard's `RecentActivity` shows "Rule executed" / "Rule {status}" when `ruleNames` map is empty (`recent-activity.tsx:160-164`) — no indication of fetch failure
- Approvals page renders cards without requester names silently (`page.tsx:125`)
- Sidebar falls back to 'TinyOps' name and no avatar (`sidebar.tsx:176,186`)
- Billing tab skips the "last verified" line entirely when `usageCheckStatus` is null (`billing-tab.tsx:72,79`)

### Existing infrastructure we'll reuse:
- `InlineError` with `compact` prop — warning banner with retry link
- `StaleDataBanner` — for stale data indication with age tracking
- `AnimatePresence` / `motion.div` from Framer Motion
- Design tokens: `warning/5`, `warning/10`, `warning/20`, `content-tertiary`, `accent`

## What We're NOT Doing

- **profile-tab.tsx session sync** — Intentionally fire-and-forget. Save already succeeded, user got success toast, session resyncs on navigation. Adding error UI would confuse users.
- **Full error boundary system** — Existing `WidgetErrorBoundary` handles render crashes. This plan is about API fetch failures, not render exceptions.
- **Global error bus or monitoring integration** — Out of scope. Errors are already logged via `logger.error` or `console.error`; monitoring integration is a separate concern.
- **Auto-retry with exponential backoff for Tier 1 InlineError banners** — The existing `InlineError` pattern uses manual retry. For explicit error banners, SRE/DevOps users prefer to know when retries happen rather than having the system retry silently in the background. However, the `StaleDataBanner` for schedules does NOT have auto-retry — it relies on the user to click Retry. This is acceptable because: (a) the banner only appears after 5 minutes, (b) the user is informed data may be stale, (c) automatic background refreshes of deployment-critical data without user awareness could be equally dangerous (user sees "refreshed 0s ago" but doesn't know the content changed).
- **Dev-mode error inspector overlay** — Deferred as nice-to-have polish. The core value is user-facing feedback, not developer diagnostics.

## Implementation Approach

**Strategy**: Build the two new primitives first (Phase 1), then wire them into affected components in priority order — critical operational data first (Phase 2), then supplementary enrichment data (Phase 3), then operational awareness (Phase 4), then marketing resilience (Phase 5).

---

## Phase 1: Create New Primitives

### Overview
Create the `GhostData` component for Tier 2 errors and the `useSilentFetch` hook for Tier 3 errors. These are the building blocks for all subsequent phases.

### Implementation:

#### 1. GhostData Component
**File**: `apps/web/src/components/ui/ghost-data.tsx` (new)
**Purpose**: Inline component that shows enrichment data when available, or a subtle ghost fallback with click-to-retry when the enrichment fetch failed.

```tsx
'use client';

import { useState, useCallback, useEffect } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { RefreshCw } from 'lucide-react';
import { cn } from '@/lib/utils';

interface GhostDataProps {
  value: string | undefined;
  fallback: string;
  onRetry?: () => Promise<string | undefined>;
  className?: string;
}

export function GhostData({ value, fallback, onRetry, className }: GhostDataProps) {
  const [retrying, setRetrying] = useState(false);
  const [localValue, setLocalValue] = useState<string | undefined>(undefined);

  const display = localValue ?? value;

  // Clear localValue when parent provides a real value (e.g., global retry succeeded)
  useEffect(() => {
    if (value) setLocalValue(undefined);
  }, [value]);

  const handleRetry = useCallback(async () => {
    if (!onRetry || retrying) return;
    setRetrying(true);
    try {
      const result = await onRetry();
      if (result) setLocalValue(result);
    } finally {
      setRetrying(false);
    }
  }, [onRetry, retrying]);

  if (display) {
    return (
      <AnimatePresence mode="wait">
        <motion.span
          key="value"
          initial={{ opacity: 0, y: 2 }}
          animate={{ opacity: 1, y: 0, scale: [1, 1.02, 1] }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.25, ease: 'easeOut' }}
          className={cn('motion-reduce:transition-none', className)}
        >
          {display}
        </motion.span>
      </AnimatePresence>
    );
  }

  return (
    <AnimatePresence mode="wait">
      <motion.span
        key="ghost"
        exit={{ opacity: 0 }}
        transition={{ duration: 0.15 }}
        role={onRetry ? 'button' : undefined}
        tabIndex={onRetry ? 0 : undefined}
        onClick={onRetry ? handleRetry : undefined}
        onKeyDown={(e) => { if ((e.key === 'Enter' || e.key === ' ') && onRetry) { e.preventDefault(); handleRetry(); } }}
        aria-label={onRetry ? `${fallback}. Click to retry.` : fallback}
        aria-live="polite"
        aria-atomic="true"
        className={cn(
          'inline-flex items-center gap-1 rounded-sm px-1.5 py-0.5',
          'bg-surface-tertiary/60 text-content-tertiary font-mono text-2xs',
          onRetry && 'cursor-pointer hover:bg-surface-tertiary hover:text-content-secondary transition-colors group',
          retrying && 'animate-pulse motion-reduce:animate-none',
          className,
        )}
      >
        {retrying ? '...' : fallback}
        {onRetry && !retrying && (
          <RefreshCw className="h-2.5 w-2.5 opacity-0 group-hover:opacity-100 transition-opacity motion-reduce:opacity-100" />
        )}
      </motion.span>
    </AnimatePresence>
  );
}
```

**Design rationale**: Ghost chip with monospace font signals "this is a raw identifier" without needing explanation. The `bg-surface-tertiary/60` background and `rounded-sm` creates a minimal pill that reads as "placeholder data" rather than styled text. The `RefreshCw` icon appears on hover to communicate retry affordance without cluttering the default view. Inspired by Linear's issue-ID display pattern.

**Accessibility**: Both `Enter` and `Space` keys trigger retry (WCAG button pattern). `aria-live="polite"` announces content changes to screen readers. `motion-reduce:animate-none` respects reduced-motion preferences.

#### 2. useSilentFetch Hook
**File**: `apps/web/src/hooks/use-silent-fetch.ts` (new)
**Purpose**: Fetches data silently with a single background retry. No user-facing errors. For Tier 3 non-critical data only.

```tsx
'use client';

import { useState, useEffect, useRef } from 'react';

interface UseSilentFetchOptions {
  retryDelay?: number;
  maxRetries?: number;
}

type SilentFetchStatus = 'loading' | 'success' | 'failed';

interface UseSilentFetchResult<T> {
  data: T | null;
  status: SilentFetchStatus;
}

export function useSilentFetch<T>(
  fetcher: () => Promise<T | null>,
  options: UseSilentFetchOptions = {},
): UseSilentFetchResult<T> {
  const { retryDelay = 3000, maxRetries = 1 } = options;
  const [data, setData] = useState<T | null>(null);
  const [status, setStatus] = useState<SilentFetchStatus>('loading');
  const retriesRef = useRef(0);
  const fetcherRef = useRef(fetcher);
  fetcherRef.current = fetcher;

  useEffect(() => {
    let cancelled = false;

    const attempt = async () => {
      try {
        const result = await fetcherRef.current();
        if (!cancelled) {
          setData(result);
          setStatus('success');
        }
      } catch {
        if (!cancelled && retriesRef.current < maxRetries) {
          retriesRef.current++;
          setTimeout(() => { if (!cancelled) attempt(); }, retryDelay);
        } else if (!cancelled) {
          setStatus('failed');
        }
      }
    };

    attempt();
    return () => { cancelled = true; };
  }, [retryDelay, maxRetries]);

  return { data, status };
}
```

**API design note**: The hook returns `{ data, status }` where `status` is `'loading' | 'success' | 'failed'`. This allows consumers to distinguish between loading (show skeleton), success with null data (hide section intentionally), and failure (graceful degradation). Components that treat loading and failure identically (like `ChangelogPill`) can simply check `data`:

```tsx
const { data } = useSilentFetch(...);
if (!data) return null; // covers both loading and failure
```

Components that need the distinction (like `LandingUpdates`) can use `status`:

```tsx
const { data, status } = useSilentFetch(...);
if (status === 'loading') return <Skeleton />;
if (!data) return null; // failed or empty response
```

**Constraint**: The hook does NOT re-fetch when the fetcher identity changes (fetcher is stored in a ref). This is intentional for static marketing fetchers. Do not use with dynamic fetchers that depend on changing state.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- **GhostData**: Renders `value` when provided (with scale micro-interaction); renders ghost chip with monospace fallback when value is undefined; calls `onRetry` on click; calls `onRetry` on Space key (WCAG); shows "..." while retrying with pulse animation; updates display after successful retry; clears `localValue` when parent `value` prop becomes defined; hover reveals RefreshCw icon; respects `prefers-reduced-motion`
- **useSilentFetch**: Returns `{ data: null, status: 'loading' }` initially; returns `{ data, status: 'success' }` on success; retries once after delay on failure; returns `{ data: null, status: 'failed' }` after max retries; cancels on unmount; does not re-fetch when fetcher identity changes (ref-based)

### Success Criteria:

#### Automated Verification:
- [x] `apps/web/src/components/ui/ghost-data.tsx` exists and exports `GhostData`
- [x] `apps/web/src/hooks/use-silent-fetch.ts` exists and exports `useSilentFetch`
- [x] TypeScript compiles without errors
- [x] ESLint passes

#### Manual Verification:
- [ ] GhostData renders as monospace ghost chip (`bg-surface-tertiary/60 rounded-sm`) when value is undefined
- [ ] Hovering ghost chip reveals RefreshCw icon
- [ ] Clicking ghost chip triggers retry (shows "..." with pulse)
- [ ] Pressing Space key on focused ghost chip triggers retry (WCAG)
- [ ] Successful retry cross-fades to real value with subtle scale pop
- [ ] `prefers-reduced-motion` disables animations

---

## Phase 2: Critical Operational Data (Tier 1)

### Overview
Fix the three highest-severity items where silent errors lead to dangerous operational decisions: billing usage check, freeze window staleness awareness, and notification digest visibility.

### Implementation:

#### 1. Billing Usage Check
**File**: `apps/web/src/components/settings/billing-tab.tsx`
**Change**: Add error state and show `InlineError` compact when usage check fails.

**Current code (lines 72-80):**
```tsx
const [usageCheckStatus, setUsageCheckStatus] = useState<{ lastCheckedAt: string | null } | null>(null);
// ...
useEffect(() => {
  apiClient.getUsageCheckStatus()
    .then(setUsageCheckStatus)
    .catch((err) => { logger.error('Failed to load billing data', { err }); });
}, []);
```

**New code:**
```tsx
const [usageCheckStatus, setUsageCheckStatus] = useState<{ lastCheckedAt: string | null } | null>(null);
const [usageCheckError, setUsageCheckError] = useState(false);
// ...
useEffect(() => {
  apiClient.getUsageCheckStatus()
    .then((data) => { setUsageCheckStatus(data); setUsageCheckError(false); })
    .catch((err) => { logger.error('Failed to load billing data', { err }); setUsageCheckError(true); });
}, []);
```

Then where the usage check status is rendered (around line 215-223 where `usageCheckStatus` is checked), add an error fallback with a `retrying` state to prevent rapid re-clicking:

```tsx
const [usageRetrying, setUsageRetrying] = useState(false);

// ...

{usageCheckError && (
  <InlineError
    compact
    message="Couldn't verify current usage status"
    retrying={usageRetrying}
    onRetry={() => {
      setUsageRetrying(true);
      apiClient.getUsageCheckStatus()
        .then((data) => { setUsageCheckStatus(data); setUsageCheckError(false); toast.success('Usage status verified'); })
        .catch(() => setUsageCheckError(true))
        .finally(() => setUsageRetrying(false));
    }}
    className="mt-3"
  />
)}
```

**Retry cooldown**: The `retrying` prop disables the retry button while the request is in flight. The `InlineError` component already shows "Retrying..." and disables the button when `retrying={true}`. This prevents rapid re-clicking on flaky networks. The same pattern is used for all Tier 1 retry handlers throughout this plan.

**Recovery confirmation**: For all Tier 1 errors, when a retry succeeds, show a brief success toast confirming recovery: `toast.success('Usage status verified')`. This gives users confidence their retry worked, especially if they've scrolled past the banner. Pattern:
```tsx
.then((data) => {
  setUsageCheckStatus(data);
  setUsageCheckError(false);
  toast.success('Usage status verified');
})
```

Apply the same pattern to all Tier 1 retry success paths:
- Billing: `toast.success('Usage status verified')`
- Schedules StaleDataBanner: `toast.success('Schedule data refreshed')`
- Notifications digest: `toast.success('Digest status loaded')`
- Approvals (pending tab): `toast.success('Team directory loaded')`

#### 2. Notification Digest Status (Visible Regardless of Notification Count)
**File**: `apps/web/src/app/(dashboard)/notifications/page.tsx`
**Change**: Show digest error UI even when notifications exist (currently only shows in empty state at line 390).

The existing error UI (lines 390-402) is nested inside an `allCaughtUp` conditional branch. We need to also render it in the main notifications view.

Find the digest status card area in the non-empty notifications view and add:

```tsx
{!digestStatus && digestStatusError && (
  <div className="mb-4">
    <InlineError
      compact
      message="Couldn't check digest delivery status"
      onRetry={() => {
        setDigestStatusError(false);
        apiClient.getDigestStatus().then(setDigestStatus).catch(() => setDigestStatusError(true));
      }}
    />
  </div>
)}
```

**Exact placement**: Insert this block immediately before the conditional at line ~367 (`{!loading && !error && notifications.length === 0 && (`). This ensures it renders in BOTH the empty state AND the data state — it sits outside the exclusive rendering branches (loading/error/empty/data) so it's visible whenever digest status failed regardless of notification count.

**Deduplication**: The existing inline retry text at lines 390-402 (inside the empty-state `allCaughtUp` branch) shows the same error. Since the new `InlineError` block now covers this case (it renders in all states including empty), **remove the old inline retry text** at lines 390-402 to avoid duplicate error UI. The new `InlineError` compact variant is visually superior and consistent with the rest of the error system.

#### 3. Schedules Freeze Window — Staleness Awareness Enhancement
**File**: `apps/web/src/app/(dashboard)/schedules/page.tsx`
**Change**: The schedules page already handles the initial status fetch error correctly via `InlineError` (lines 252-268). However, the issue mentions the freeze window REFRESH path. Looking at the code, the retry in line 254-266 correctly re-sets `stateError(true)` on failure and the `InlineError` is already shown.

The real gap is: after a successful initial load, if the user has been on the page for a while, the data becomes stale with no indication. Add a `StaleDataBanner` for the schedule state:

```tsx
const [lastStateRefreshAt, setLastStateRefreshAt] = useState<Date | null>(null);

// In the initial useEffect, after successful state fetch:
setLastStateRefreshAt(new Date());

// In the retry handler, after successful retry:
setLastStateRefreshAt(new Date());
```

Then below the `SchedulerStatusCards` component:

```tsx
{currentState && !stateError && (
  <StaleDataBanner
    visible={!!lastStateRefreshAt && Date.now() - lastStateRefreshAt.getTime() > 5 * 60 * 1000}
    context="Schedule status"
    lastSuccessAt={lastStateRefreshAt}
    onRetry={async () => {
      try {
        const [bh, fs] = await Promise.all([
          apiClient.getBusinessHoursStatus(),
          apiClient.getFreezeStatus(),
        ]);
        setCurrentState({
          isBusinessHours: bh.isBusinessHours,
          freezeActive: fs.frozen,
          freezeName: fs.activeWindow?.name,
          freezeEndsAt: fs.activeWindow?.endsAt,
        });
        setLastStateRefreshAt(new Date());
      } catch (e) {
        showErrorToast(e);
      }
    }}
  />
)}
```

**Important**: The `StaleDataBanner` interface declares `onRetry?: () => void`. Since the handler is async, TypeScript will accept it (async functions returning Promise<void> are assignable to `() => void`). The internal `handleRetry` already `await`s the handler and wraps in try/finally, so our try/catch inside the handler ensures errors show a toast rather than being swallowed by StaleDataBanner's internal error boundary.

**Staleness visibility bootstrap**: The `StaleDataBanner`'s internal 15-second interval only starts when `visible` is true. To trigger the initial visibility check, add a timer that forces a re-render at the 5-minute mark:

```tsx
const [, forceStaleCheck] = useState(0);

useEffect(() => {
  if (!lastStateRefreshAt || stateError) return;
  const timer = setTimeout(() => forceStaleCheck((t) => t + 1), 5 * 60 * 1000);
  return () => clearTimeout(timer);
}, [lastStateRefreshAt, stateError]);
```

This forces a re-render at precisely 5 minutes so the `StaleDataBanner` `visible` prop evaluates to `true`. The unused-looking state setter is a standard React "force re-render" idiom — the destructured `[,]` skips the value to avoid lint warnings.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- **billing-tab**: usageCheckError state renders InlineError compact; retry clears error on success; retry re-shows error on second failure
- **notifications**: digestStatusError renders InlineError even when notifications exist

#### Manual Verification:
- Billing tab: simulate API failure → see "Couldn't verify current usage status" with retry
- Notifications: simulate digest failure with notifications present → see banner
- Schedules: wait 5+ minutes on page → StaleDataBanner appears

### Success Criteria:

#### Automated Verification:
- [x] TypeScript compiles without errors
- [x] ESLint passes (no empty catches introduced)
- [x] `InlineError` import added to billing-tab.tsx

#### Manual Verification:
- [ ] Billing tab shows error banner when usage check fails
- [ ] Billing tab retry clears error on success
- [ ] Notifications page shows digest error banner regardless of notification count
- [ ] Schedules page shows stale data banner after 5 minutes

---

## Phase 3: Supplementary Enrichment Data (Tier 2)

### Overview
Wire `GhostData` into the dashboard rule names and approvals team member names — where enrichment data failed but the core functionality still works.

### Implementation:

#### 1. Dashboard Rule Names
**File**: `apps/web/src/app/(dashboard)/dashboard/page.tsx`
**Change**: Track `ruleNamesError` state, pass it to `RecentActivity`, and use `GhostData` in the activity feed.

**In dashboard/page.tsx:**

```tsx
const [ruleNames, setRuleNames] = useState<Map<string, string>>(new Map());
const [ruleNamesError, setRuleNamesError] = useState(false);

useEffect(() => {
  apiClient.getRules().then((res) => {
    setRuleNames(new Map(res.data.map((r) => [r.id, r.name])));
    setRuleNamesError(false);
  }).catch((e) => {
    console.error('Failed to load rule names:', e);
    setRuleNamesError(true);
  });
}, []);
```

Pass the error state and a retry function that **returns the new Map** (avoids stale closure reads) to `RecentActivity`:

```tsx
<RecentActivity
  ruleNames={ruleNames}
  ruleNamesError={ruleNamesError}
  onRetryRuleNames={async () => {
    const res = await apiClient.getRules();
    const map = new Map(res.data.map((r) => [r.id, r.name]));
    setRuleNames(map);
    setRuleNamesError(false);
    return map;
  }}
/>
```

**File**: `apps/web/src/components/dashboard/recent-activity.tsx`
**Change**: Update props interface and use `GhostData` for rule name display.

Update interface (note: `onRetryRuleNames` returns the fresh Map to avoid stale closures):
```tsx
interface RecentActivityProps {
  ruleNames?: Map<string, string>;
  ruleNamesError?: boolean;
  onRetryRuleNames?: () => Promise<Map<string, string>>;
}
```

Update the label rendering (currently lines 159-164):

```tsx
// Before:
const name = ruleNames?.get(exec.ruleId);
const label = name
  ? `${name} ${exec.status === 'success' ? 'passed' : exec.status}`
  : exec.status === 'success'
    ? 'Rule executed'
    : `Rule ${exec.status}`;
```

Replace with a component-based approach. Add a new inline element for the link text:

```tsx
const name = ruleNames?.get(exec.ruleId);
const statusText = exec.status === 'success' ? 'passed' : exec.status;

// In the JSX where {label} is rendered:
{name ? (
  <span>{name} {statusText}</span>
) : ruleNamesError ? (
  <span className="inline-flex items-center gap-1">
    <GhostData
      value={undefined}
      fallback={`Rule #${exec.ruleId.slice(0, 4)}`}
      onRetry={async () => {
        const map = await onRetryRuleNames?.();
        return map?.get(exec.ruleId);
      }}
    />
    {' '}{statusText}
  </span>
) : (
  <span>{exec.status === 'success' ? 'Rule executed' : `Rule ${exec.status}`}</span>
)}
```

Also add an `InlineError` compact banner at the top of the activity list when `ruleNamesError` is true:

```tsx
{ruleNamesError && (
  <InlineError
    compact
    message="Rule names couldn't be loaded — showing IDs"
    onRetry={() => onRetryRuleNames?.()}
    className="mb-3"
  />
)}
```

#### 2. Approvals Team Member Names (Tier 1 for Pending Tab — Security-Critical)
**File**: `apps/web/src/app/(dashboard)/approvals/page.tsx`
**Change**: Track `membersError` state. For pending approvals, this is a **security-sensitive workflow** — users should NOT approve deployments from unidentified requesters. Show a prominent Tier 1 `InlineError` warning with retry, and add a confirmation gate on the Approve button when requester identity is unresolved.

```tsx
const [members, setMembers] = useState<Map<string, string>>(new Map());
const [membersError, setMembersError] = useState(false);

useEffect(() => {
  apiClient.getTeamMembers()
    .then((res) => {
      const map = new Map<string, string>();
      res.data.forEach((member) => map.set(member.userId, member.name ?? member.email));
      setMembers(map);
      setMembersError(false);
    })
    .catch((e) => { console.error(e); setMembersError(true); });
}, []);

const [membersRetrying, setMembersRetrying] = useState(false);

const retryMembers = useCallback(async () => {
  setMembersRetrying(true);
  try {
    const res = await apiClient.getTeamMembers();
    const map = new Map<string, string>();
    res.data.forEach((member) => map.set(member.userId, member.name ?? member.email));
    setMembers(map);
    setMembersError(false);
    toast.success('Team directory loaded');
    return map;
  } catch (e) {
    setMembersError(true);
    showErrorToast(e);
    return undefined;
  } finally {
    setMembersRetrying(false);
  }
}, []);
```

Above the **pending** approvals list (Tier 1 treatment — security):
```tsx
{membersError && (
  <InlineError
    compact
    message="Cannot verify who requested these approvals. Retry loading team directory before approving."
    onRetry={async () => { await retryMembers(); }}
    retrying={membersRetrying}
    className="mb-4"
  />
)}
```

**Confirmation gate on Approve button when requester is unknown**: When `membersError` is true and the user clicks Approve on a pending card, show a confirmation dialog: "Requester identity could not be verified. Are you sure you want to approve this request?" This prevents blind approval of unverified requests.

```tsx
// In the approval action handler:
const handleApprove = (approval: Approval) => {
  if (membersError && !members.get(approval.requestedBy)) {
    // Show confirmation dialog before proceeding
    setConfirmUnverifiedApproval(approval.id);
    return;
  }
  // ... proceed with normal approval flow
};
```

For the **history** tab (past approvals, no action taken), use Tier 2 GhostData since no security decision is at stake:
```tsx
<GhostData
  value={members.get(approval.requestedBy)}
  fallback={`User ${approval.requestedBy.slice(0, 4)}`}
  onRetry={membersError ? async () => {
    const map = await retryMembers();
    return map.get(approval.requestedBy);
  } : undefined}
/>
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- **RecentActivity**: Shows GhostData fallback when ruleNamesError is true; shows InlineError banner when error; retry clears error state
- **Approvals**: Shows InlineError when membersError is true; GhostData shows truncated ID as fallback; retry refreshes member map

### Success Criteria:

#### Automated Verification:
- [x] TypeScript compiles without errors
- [x] `GhostData` imported in both files
- [x] `InlineError` imported in recent-activity.tsx and approvals/page.tsx

#### Manual Verification:
- [ ] Dashboard: simulated rule names failure → shows "Rule names couldn't be loaded" banner + truncated IDs with dotted underline
- [ ] Dashboard: clicking a ghost ID triggers retry → cross-fades to real name on success
- [ ] Approvals: simulated members failure → shows "Team directory unavailable" banner + truncated user IDs
- [ ] Approvals: clicking a ghost name retries → shows real name after success

---

## Phase 4: Operational Awareness (Tier 2)

### Overview
Fix sidebar org profile and enhance the notification digest status visibility. These are moderate-friction items that erode trust but don't block workflows.

### Implementation:

#### 1. Sidebar Org Profile
**File**: `apps/web/src/components/dashboard/sidebar.tsx`
**Change**: Add silent retry on next navigation event. If still failed after retry, show a small warning icon on the avatar area that retries on click.

```tsx
const [orgAvatarUrl, setOrgAvatarUrl] = useState<string | null>(null);
const [orgName, setOrgName] = useState('TinyOps');
const [avatarError, setAvatarError] = useState(false);
const [orgLoadFailed, setOrgLoadFailed] = useState(false);

const fetchOrgProfile = useCallback(() => {
  apiClient.getOrgProfile()
    .then((org) => {
      const displayUrl = org?.avatarUrl || org?.githubAvatarUrl;
      if (displayUrl) setOrgAvatarUrl(displayUrl);
      if (org?.name) setOrgName(org.name);
      setOrgLoadFailed(false);
    })
    .catch((e) => { console.error(e); setOrgLoadFailed(true); });
}, []);

useEffect(() => { fetchOrgProfile(); }, [fetchOrgProfile]);
```

Add a retry on route change using `usePathname`:
```tsx
const pathname = usePathname();
const hasAutoRetriedOnNavRef = useRef(false);

useEffect(() => {
  if (orgLoadFailed && !hasAutoRetriedOnNavRef.current) {
    hasAutoRetriedOnNavRef.current = true;
    fetchOrgProfile();
  }
}, [pathname, orgLoadFailed, fetchOrgProfile]);
```

In the avatar render area, if `orgLoadFailed` and still no avatar, show a text-based retry link below the avatar that meets minimum touch target sizes (28px height):
```tsx
{orgLoadFailed && !orgAvatarUrl && (
  <button
    onClick={fetchOrgProfile}
    className="mt-1 flex items-center gap-1 text-2xs text-warning hover:text-warning/80 transition-colors rounded px-1.5 py-1 min-h-[28px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/40"
    aria-label="Retry loading organization profile"
  >
    <RefreshCw className="h-3 w-3" />
    <span>Retry</span>
  </button>
)}
```

**Accessibility**: Uses `h-3 w-3` icon (12px, minimum readable in the design system) with explicit "Retry" text label. The `min-h-[28px]` ensures the touch target meets desktop minimum (and the text+padding naturally expand the clickable area). Focus ring uses the standard `ring-accent/40` pattern.

#### 2. Notification Digest Status — Already Handled in Phase 2
The digest status fix was implemented in Phase 2 (showing error regardless of notification count). No additional work needed here.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- **sidebar**: orgLoadFailed state renders retry button on avatar; route change triggers automatic retry; successful retry clears orgLoadFailed

### Success Criteria:

#### Automated Verification:
- [x] TypeScript compiles without errors
- [x] No new lint warnings

#### Manual Verification:
- [ ] Sidebar: simulated org fetch failure → small retry icon appears on avatar
- [ ] Sidebar: navigating to another page triggers auto-retry
- [ ] Sidebar: clicking retry icon loads org data

---

## Phase 5: Marketing Resilience (Tier 3)

### Overview
Replace raw `fetch().catch()` in marketing components with `useSilentFetch` for automatic background retry. Keep the existing graceful degradation behavior (hide section on failure) but add one silent retry before giving up.

### Implementation:

#### 1. Changelog Pill
**File**: `apps/web/src/components/marketing/changelog-pill.tsx`
**Change**: Replace manual useEffect fetch with `useSilentFetch`.

**Current code:**
```tsx
const [entry, setEntry] = useState<{ title: string; slug: string } | null>(null);

useEffect(() => {
  fetch('/api/changelog/latest')
    .then((res) => res.json())
    .then((data) => { if (data?.title) setEntry(data); })
    .catch((err) => { logger.error('Failed to load changelog', { err }); });
}, []);
```

**New code:**
```tsx
import { useSilentFetch } from '@/hooks/use-silent-fetch';

export function ChangelogPill() {
  const { data: entry } = useSilentFetch<{ title: string; slug: string }>(async () => {
    const res = await fetch('/api/changelog/latest');
    const data = await res.json();
    return data?.title ? data : null;
  });

  if (!entry) return null;
  // ... rest unchanged
}
```

For `ChangelogPill`, we only need `data` (renders nothing during both loading and failure), so destructure just `{ data: entry }`.

#### 2. Landing Updates
**File**: `apps/web/src/components/marketing/landing-updates.tsx`
**Change**: Replace manual useEffect with `useSilentFetch`, preserving the 60-day age check logic.

**Current code (lines 30-51):**
```tsx
const [entries, setEntries] = useState<EntryMeta[] | null>(null);

useEffect(() => {
  fetch('/api/changelog/highlighted')
    .then((r) => r.json())
    .then((data: EntryMeta[]) => {
      if (!Array.isArray(data) || data.length === 0) { setEntries([]); return; }
      const newest = new Date(data[0].date + 'T00:00:00');
      const age = (Date.now() - newest.getTime()) / (1000 * 60 * 60 * 24);
      if (age > 60) { setEntries([]); return; }
      setEntries(data);
    })
    .catch(() => setEntries([]));
}, []);
```

**New code** — uses `useSilentFetch` with `status` field to distinguish loading from failure:

```tsx
import { useSilentFetch } from '@/hooks/use-silent-fetch';

export function LandingUpdates() {
  const { data: entries, status } = useSilentFetch<EntryMeta[]>(async () => {
    const res = await fetch('/api/changelog/highlighted');
    const data: EntryMeta[] = await res.json();
    if (!Array.isArray(data) || data.length === 0) return null;
    const newest = new Date(data[0].date + 'T00:00:00');
    const age = (Date.now() - newest.getTime()) / (1000 * 60 * 60 * 24);
    if (age > 60) return null;
    return data;
  });

  // Loading state: show skeleton
  if (status === 'loading') {
    return (
      <section className="py-24 md:py-32 px-6">
        <div className="max-w-6xl mx-auto">
          <div className="mb-12">
            <div className="h-3 w-24 rounded bg-edge/30 mb-4 animate-shimmer" />
            <div className="h-8 w-64 rounded bg-edge/30 animate-shimmer" />
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <SkeletonCard hero />
            <SkeletonCard />
            <SkeletonCard />
          </div>
        </div>
      </section>
    );
  }

  // Failed or empty: hide section
  if (!entries || entries.length === 0) return null;

  // ... rest unchanged
}
```

This uses the `status` field from `useSilentFetch` to show skeleton only during loading, then cleanly hides on failure or empty data. Use a faster retry for marketing pages:

```tsx
const { data: entries, status } = useSilentFetch<EntryMeta[]>(fetcher, { retryDelay: 1500 });
```

With `retryDelay: 1500`, skeleton shows for at most ~3s (initial attempt + 1.5s + retry). This prevents the awkward "loading skeleton that vanishes" from feeling too long on a marketing page.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- **useSilentFetch** (extended): Verifies `status` transitions: loading → success OR loading → failed; respects custom `retryDelay`
- **ChangelogPill**: Renders null when `data` is null; renders pill when data available
- **LandingUpdates**: Shows skeleton when `status === 'loading'`; hides when `status === 'failed'` or data is null; shows entries on success; uses `retryDelay: 1500` for faster marketing page resolution

### Success Criteria:

#### Automated Verification:
- [x] TypeScript compiles without errors
- [x] `useSilentFetch` imported in changelog-pill.tsx
- [x] No lint errors (silent catch is intentional for Tier 3)

#### Manual Verification:
- [ ] Changelog pill: simulated failure → retries once silently → still renders nothing (no error UI visible)
- [ ] Landing updates: simulated failure → skeleton shows briefly → section hides after ~3s retry
- [ ] Both: on success after first failure → data renders normally

---

## Phase 6: Import Cleanup & Verification

### Overview
Remove any unused imports introduced by the changes, ensure consistent import paths, verify all InlineError/GhostData imports are correct, and do a full build verification.

### Implementation:

#### 1. Add InlineError import to files that need it
Files that need `InlineError` added to imports:
- `billing-tab.tsx` — add `import { InlineError } from '@/components/ui/inline-error';`
- `notifications/page.tsx` — verify already imported (it's used in existing code paths)
- `recent-activity.tsx` — add `import { InlineError } from '@/components/ui/inline-error';`

#### 1b. Add `toast` import to files using recovery confirmations
Files that need `import { toast } from 'sonner'` added:
- `billing-tab.tsx` — for `toast.success('Usage status verified')`
- `approvals/page.tsx` — for `toast.success('Team directory loaded')`
- `notifications/page.tsx` — verify already imported (check existing toast usage)
- `schedules/page.tsx` — for `toast.success('Schedule data refreshed')` (also add `import { showErrorToast } from '@/lib/error-toast'` for StaleDataBanner retry failure)

Files that need `GhostData` added to imports:
- `recent-activity.tsx` — add `import { GhostData } from '@/components/ui/ghost-data';`
- `approvals/page.tsx` — add `import { GhostData } from '@/components/ui/ghost-data';`

Files that need `StaleDataBanner` import:
- `schedules/page.tsx` — add `import { StaleDataBanner } from '@/components/ui/stale-indicator';`

#### 2. Add RefreshCw import to sidebar
- `sidebar.tsx` — add `RefreshCw` to the lucide-react import

#### 3. Full Build Verification
Run `pnpm --filter @tinyops/web build` to verify no TypeScript errors.

### Success Criteria:

#### Automated Verification:
- [x] `pnpm --filter @tinyops/web build` passes without errors
- [x] `pnpm --filter @tinyops/web lint` passes
- [x] No unused import warnings

---

## Testing Strategy

Tests are integrated into each phase above. The preferred approach is TDD — write tests alongside implementation. Key test areas:

1. **GhostData component tests**: Render states, retry interaction, keyboard accessibility
2. **useSilentFetch hook tests**: Success/failure/retry/unmount-cancel scenarios
3. **Integration points**: Verify InlineError renders in billing-tab, notifications, and approvals when error states are triggered

Use the `manage-tests` skill for detailed test specifications when implementing.

## Performance Considerations

- **GhostData**: Minimal overhead — single state variable, no timers unless retry is triggered
- **useSilentFetch**: Single `setTimeout` for retry (3s), auto-cancelled on unmount
- **StaleDataBanner on schedules**: Uses 15s interval for age label update (already exists in the component) — only active when visible
- **No additional API calls on happy path** — all changes only add retry behavior on failure, not additional requests on success

## Quality Rules Compliance (REQUIRED)

| Rule | Relevant? | How Satisfied |
|------|-----------|---------------|
| QR-001: No sequential loop updates | No | No DB updates involved — frontend only |
| QR-002: All queries must have limits | No | No new backend queries — uses existing API calls |
| QR-003: No raw parseInt | No | No parseInt usage |
| QR-004: JSONB typed access | No | No JSONB columns accessed |
| QR-005: Rate limiting fail closed | No | No rate limiting logic |
| QR-006: Dedup/idempotency TTL | No | No dedup logic |
| QR-007: Token format validation | No | No token handling |
| QR-008: Public endpoint rate limiting | No | No new endpoints |
| QR-009: Fire-and-forget error logging | Yes | All catches either log at error level or set error state for UI display. No silent swallowing. Marketing Tier 3 catches are intentional graceful degradation with a single retry. |
| QR-010: Loops/waits must have timeouts | Yes | useSilentFetch has maxRetries=1, no infinite loops. StaleDataBanner's setInterval is managed by React lifecycle. |
| QR-011: DB commit before fallible side-effects | No | No DB writes |
| QR-012: No hardcoded enum strings | No | No enum-like strings introduced |
| QR-013: Centralized config | No | No env vars accessed |
| QR-014: Distinct states | Yes | Error states are distinct booleans (e.g., `ruleNamesError`, `membersError`, `usageCheckError`) — not conflated with "no data" |
| QR-015: Bulk-load before loop | No | No loops with DB fetches |

## ESLint Rules Compliance (REQUIRED)

| ESLint Rule | Maps To | Status |
|-------------|---------|--------|
| `tinyops/no-parseint-without-validation` | QR-003 | N/A — no parseInt usage |
| `tinyops/no-unbounded-query` | QR-002 | N/A — no DB queries |
| `tinyops/no-await-in-loop` | QR-001/QR-015 | N/A — no await in loops |
| `tinyops/no-new-map-without-bounded` | QR-005/QR-010 | N/A — Maps are for display lookup only (bounded by API response) |
| `no-restricted-syntax` (process.env) | QR-013 | N/A — no process.env access |
| `no-restricted-syntax` (empty catch) | QR-009 | **Landing-updates**: The `catch(() => { ... })` in the retry pattern sets state (`setEntries([])`), so it's not empty. **useSilentFetch**: The catch triggers retry logic, not empty. All compliant. |

## Changelog

**Include entry:** Yes
**Reason:** This is a meaningful improvement to existing UX — users will now see feedback when data fails to load, rather than stale/broken UI
**Category:** improvement
**Draft title:** "Better error feedback across dashboard"
**Draft summary:** "Dashboard, approvals, billing, and schedules now show clear error indicators with retry options instead of silently failing."

## Migration Notes

No migrations needed. This is purely frontend UI changes.

## References

- Original ticket: [#462](https://github.com/Okekejr/tinyops/issues/462)
- Reviews: `.context/issue-462-reviews.md`
- Existing InlineError: `apps/web/src/components/ui/inline-error.tsx`
- Existing StaleDataBanner: `apps/web/src/components/ui/stale-indicator.tsx`
- Existing GhostData inspiration: Linear's issue ID fallback pattern
