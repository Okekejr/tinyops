## AI Context Summary

- **Purpose**: Unify frontend error handling, loading states, time formatting, staleness indicators, and eliminate code duplication across the TinyOps dashboard
- **Use When**: Implementing consistency fixes for issue #502
- **Key Components**: error-toast.ts, format-time.ts, skeleton.tsx, stale-indicator.tsx, suggestions/page.tsx, notifications, legal pages, PageSkeleton composable
- **Critical Dependencies**: showErrorToast, usePoll, TimeoutSkeleton, GhostData, StaleDataBanner, EmptyState
- **Common Patterns**: Optimistic update with rollback, progressive skeleton loading, stale-while-revalidate
- **Related Files**: docs/context/quality-rules.md, apps/web/src/lib/loading-patterns.ts

# Frontend Pattern Unification — Issue #502

## Skills To Be Used

- **manage-tests**: Use when implementing test files for shared utilities (Phase 1, 2)

## Overview

The TinyOps frontend has mature primitives (`showErrorToast`, `TimeoutSkeleton`, `usePoll`, `StaleDataBanner`, `GhostData`, `EmptyState`) but inconsistent adoption. Some pages (Approvals) demonstrate gold-standard patterns while others (Suggestions) have zero error handling. This plan unifies all pages to the same standard, extracts duplicated utilities, creates a composable `PageSkeleton` system, and ensures every user-facing state transition provides appropriate feedback.

## Current State Analysis

### Key Discoveries:

- **Gold standard exists**: `apps/web/src/app/(dashboard)/approvals/page.tsx` — optimistic updates, rollback, retry toast, stale banner, keyboard shortcuts
- **Sophisticated error system**: `apps/web/src/lib/error-toast.ts:22-127` — status-aware recovery actions, dedup by request ID
- **Loading taxonomy documented**: `apps/web/src/lib/loading-patterns.ts:1-19` — 3-tier documentation guide (Silent/Inline/Structural) — comment-only file with no executable code, serves as developer reference
- **Broken Suggestions page**: `apps/web/src/app/(dashboard)/suggestions/page.tsx:44-57` — optimistic removal with zero error handling, no rollback, no stale indication
- **Time formatter duplication**: 5 nearly-identical `formatTimeRemaining` functions in `approval-card.tsx:45`, `approval-banner.tsx:31`, `schedules/page.tsx:32`, `override-list.tsx`, `export-card.tsx`
- **`formatAge` duplication**: Named function in `stale-indicator.tsx:6` (duplicates `formatRelative` from `format-time.ts`); inline time-diff logic in `freshness-indicator.tsx` (same calculation, not a named function)
- **Notifications URL state missing**: `notifications/page.tsx:69-71` — category, unreadOnly, currentPage are `useState` only, not synced to URL
- **markRead error swallowed**: `use-notifications.ts:103` — empty catch vs `markAllRead` which has full rollback + toast
- **Legal nav duplication**: ~40 lines of identical navbar code in `privacy-content.tsx:150-190` and `terms-content.tsx:121-161`
- **16 loading.tsx files**: All use `TimeoutSkeleton` wrapper but each reimplements skeleton layout from scratch
- **Deprecated stale components**: `stale-banner.tsx` (zero imports, safe to delete) and `stale-dot.tsx` (actively used in `sidebar.tsx` at lines 350, 370, 389 — must migrate before deletion)

## What We're NOT Doing

- Backend changes (this is frontend-only)
- Adding new features or pages
- Changing the polling infrastructure (`usePoll`, `usePollingInterval` are well-architected)
- Redesigning page layouts (only standardizing loading/error/feedback states)
- Touching the `ConnectionStatusProvider` or `HeartbeatBar` (already excellent)

## Issue #502 Timer/Polling Clarification

Issue #502 references "Timer/Polling Inconsistency" across pages. Investigation reveals:

1. **Period toggle URL sync**: Already consistent — all 5 consumers (dashboard, pr-health, deploy-safety, cost-guard, analytics) share the `usePeriod` hook which syncs to `useSearchParams`. No fix needed.

2. **Timer cleanup patterns**: The codebase uses three patterns that are each contextually appropriate:
   - **`useEffect` cleanup return** for intervals/polling (settings modals, policy-webhook-activity) — correct for mount/unmount lifecycle
   - **`useRef` + manual clear** for debounce/throttle (notifications-tab quiet hours save) — correct for user-input-driven timers
   - **Fire-and-forget `setTimeout`** for short UI feedback (<5s: copy confirmation, status flash) — acceptable because unmount-during-timer is negligible for sub-5s durations and the worst case is a no-op setState on unmounted component (React ignores this)

   **No standardization needed** — the "inconsistency" is actually correct contextual usage. Forcing all timers into one pattern would be over-engineering.

3. **`formatErrorForUser` vs `showErrorToast` relationship**: `showErrorToast` (error-toast.ts:26) internally calls `formatError()` which produces a structured `FormattedError` with message, description, recoveryUrl, and persistent flag. `formatErrorForUser` (format-error.ts:96) is a convenience wrapper that returns just the message string — used for inline text display (InlineError, form field errors). These serve different purposes:
   - `showErrorToast(err)` → toast notification with recovery actions (for async operations)
   - `formatErrorForUser(err)` → plain string for inline display (for form validation, widget errors)
   
   Both are correct. The issue's observation that "Policies pages use `formatErrorForUser`, other pages don't" is explained by policies using inline error display patterns. No migration needed — Phase 4's decision rule already covers this.

## Implementation Approach

**Strategy**: Work in phases ordered by user impact. Start with the bug fix (Suggestions), then extract utilities (low-risk mechanical changes), then create the PageSkeleton composable, then sweep through all pages to standardize patterns.

Each phase is independently shippable and testable.

---

## Phase 1: Critical Bug Fix — Suggestions Page

### Overview
Fix the data integrity bug where optimistic mutations have no rollback. Add error handling, stale data indication, double-click guards, and an error state for initial load failure.

### Implementation:

#### 1. Fix mutation handlers with rollback and loading feedback
**File**: `apps/web/src/app/(dashboard)/suggestions/page.tsx`
**Changes**: Add error handling with rollback to `handleAccept`, `handleDismiss`, `handleSnooze`. Add `actionInFlight` guard to prevent double-clicks. Expose the in-flight set as state so `FullSuggestionCard` can show a loading/disabled state on action buttons while the mutation is processing.

```typescript
// Expose actionInFlight IDs to the UI for button loading states
const [loadingIds, setLoadingIds] = useState<Set<string>>(new Set());
```

Pass `isLoading={loadingIds.has(suggestion.id)}` to each `FullSuggestionCard`.

**File**: `apps/web/src/components/suggestions/full-suggestion-card.tsx`
**Changes**: Add `isLoading?: boolean` prop to the component interface. When true:
- Disable action buttons with `pointer-events-none opacity-50`
- Show a subtle spinner (Loader2 icon, `h-3 w-3 animate-spin`) on the triggered action button
- Add `aria-disabled="true"` for accessibility

```typescript
// Before (line 44-47):
const handleAccept = useCallback(async (id: string) => {
  setData(data ? { ...data, data: data.data.filter(...), ... } : null);
  await apiClient.acceptSuggestion(id);
}, [data, setData]);

// After:
const actionInFlight = useRef<Set<string>>(new Set());

const handleAccept = useCallback(async (id: string) => {
  if (actionInFlight.current.has(id)) return;
  actionInFlight.current.add(id);
  const previous = data;
  setData(data ? { ...data, data: data.data.filter((s) => s.id !== id), activeCount: data.activeCount - 1, total: data.total - 1 } : null);
  try {
    await apiClient.acceptSuggestion(id);
    toast.success('Suggestion accepted', {
      id: 'suggestion-action',
      action: {
        label: 'Undo',
        onClick: () => {
          setData(previous);
          refresh();
        },
      },
      duration: 5000,
    });
  } catch (err) {
    setData(previous);
    showErrorToast(err, { onRetry: () => handleAccept(id) });
  } finally {
    actionInFlight.current.delete(id);
  }
}, [data, setData]);
```

Apply same pattern to `handleDismiss` and `handleSnooze`. Each success toast includes a 5-second undo window that restores the local state and triggers a `refresh()` to re-sync with the server. The card reappears immediately from the cached `previous` state while the refetch confirms server truth.

**Note on toast ID**: Using `id: 'suggestion-action'` deduplicates — rapid sequential actions replace the previous toast rather than stacking.

#### 2. Add error state for initial load failure
**File**: `apps/web/src/app/(dashboard)/suggestions/page.tsx`
**Changes**: Consume `error` from `usePoll`, render `InlineError` with retry instead of infinite spinner.

```typescript
// Use error state from usePoll
const { data, setData, loading, error, refresh, isStale, lastSuccessAt } = usePoll(fetchSuggestions, 60_000);

// Replace spinner-only loading (line 125-129) with error-aware rendering:
{loading && !data && !error && (
  <TimeoutSkeleton>
    <SuggestionsLoadingSkeleton />
  </TimeoutSkeleton>
)}

{error && !data && (
  <InlineError
    message="Couldn't load suggestions"
    detail="Check your connection and try again. If this persists, your integrations may need reconnecting."
    onRetry={refresh}
    recoveryUrl="/integrations"
    recoveryLabel="Check integrations"
  />
)}
```

#### 3. Add StaleDataBanner
**File**: `apps/web/src/app/(dashboard)/suggestions/page.tsx`
**Changes**: Add stale data indication when polling fails.

```typescript
const { data, setData, loading, error, refresh, isStale, lastSuccessAt } = usePoll(fetchSuggestions, 60_000);

// Below filters, above content:
<StaleDataBanner visible={isStale} onRetry={refresh} context="Suggestions" lastSuccessAt={lastSuccessAt} />
```

#### 4. Address `handleCustomizeAccepted` (line 65-70)
**File**: `apps/web/src/app/(dashboard)/suggestions/page.tsx`
**Changes**: This handler also removes a suggestion optimistically. However, it is only called after the `CustomizeRuleSheet` successfully creates a rule on the server — so the API call has already succeeded when `onAccepted` fires. No rollback needed here (the sheet manages its own error state). Add a brief comment documenting this: the removal is safe because the sheet only calls `onAccepted` after confirmed server success.

#### 5. Replace ad-hoc empty state with context-aware EmptyState
**File**: `apps/web/src/app/(dashboard)/suggestions/page.tsx`
**Changes**: Replace inline empty state (lines 131-139) with shared `EmptyState`. Make it context-aware:

- **If user has active integrations AND zero suggestions**: Show "Your setup looks healthy" with description "We check periodically and will notify you if we spot something."
- **If user has NO integrations connected**: Show "Connect an integration to start receiving suggestions" with action button `{ label: 'Connect integration', onClick: () => router.push('/integrations') }`.

Check integration status via existing data or a lightweight API call. The `EmptyState` component already supports `action` and `secondaryAction` props.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `suggestions/page.test.tsx`: Verify rollback restores previous data on API failure
- `suggestions/page.test.tsx`: Verify double-click guard prevents duplicate mutations
- `suggestions/page.test.tsx`: Verify error state renders InlineError on fetch failure
- `suggestions/page.test.tsx`: Verify success toast fires on successful mutation

### Success Criteria:

#### Automated Verification:
- [ ] Tests written and passing
- [ ] TypeScript compilation passes
- [ ] ESLint passes (no empty catch blocks per QR-009)

#### Manual Verification:
- [ ] Accept suggestion → API fails → card re-appears with error toast
- [ ] Rapid double-click → only one API call fires
- [ ] Network disconnect → StaleDataBanner appears
- [ ] Initial load failure → InlineError with retry button shown (not infinite spinner)

---

## Phase 2: Utility Extraction — Shared Functions

### Overview
Extract duplicated formatTimeRemaining, formatAge, and email validation into shared utilities. Mechanical refactor with zero behavior change.

### Implementation:

#### 1. Add `formatTimeRemaining` to format-time.ts
**File**: `apps/web/src/lib/format-time.ts`
**Changes**: Add a flexible `formatTimeRemaining` function that supports both prefix ("Expires in") and suffix ("remaining") modes.

```typescript
export type TimeRemainingFormat = 'prefix' | 'suffix' | 'bare';

export function formatTimeRemaining(
  expiresAt: string | Date | undefined,
  format: TimeRemainingFormat = 'suffix',
): string {
  if (!expiresAt) return 'No expiry set';
  const d = toDate(expiresAt);
  if (isNaN(d.getTime())) return 'Unknown';
  const diff = d.getTime() - Date.now();
  if (diff <= 0) return 'Expired';
  const hours = Math.floor(diff / HOUR);
  const mins = Math.floor((diff % HOUR) / MINUTE);

  let timeStr: string;
  if (hours >= 24) {
    const days = Math.floor(hours / 24);
    timeStr = `${days}d ${hours % 24}h`;
  } else if (hours > 0) {
    timeStr = `${hours}h ${mins}m`;
  } else {
    timeStr = `${mins}m`;
  }

  if (format === 'prefix') return `Expires in ${timeStr}`;
  if (format === 'bare') return timeStr;
  return `${timeStr} remaining`;
}
```

#### 2. Remove duplicate `formatTimeRemaining` from all 5 files
**Files** (all confirmed to contain local `formatTimeRemaining` implementations):
- `apps/web/src/components/approvals/approval-card.tsx:45-52` → import with `format: 'suffix'` (default)
- `apps/web/src/components/approvals/approval-banner.tsx:31-38` → import with `format: 'prefix'`
- `apps/web/src/app/(dashboard)/schedules/page.tsx:32-41` → import with `format: 'prefix'`
- `apps/web/src/components/policies/override-list.tsx` → import with `format: 'suffix'`
- `apps/web/src/components/settings/export-card.tsx` → import with `format: 'bare'` (raw time string without prefix/suffix)

#### 3. Remove `formatAge` and inline time-diff duplicates
**Files**:
- `apps/web/src/components/ui/stale-indicator.tsx:6-14` → delete the named `formatAge` function, import `formatRelative` from `@/lib/format-time`
- `apps/web/src/components/ui/freshness-indicator.tsx` → refactor inline time-diff logic (computing `diffMin`, producing "Just now", "Xm ago", "Xh ago") to use `formatRelative` from `@/lib/format-time` instead. Note: this file does NOT have a named `formatAge` function — the logic is inline within the component's state update interval.

`formatRelative` produces identical output ("just now", "5m ago", "2h ago") with the improvement of returning "3d ago" instead of "over a day ago" for >24h. This is a minor UX improvement (more precise).

#### 4. Extract `validateEmail` utility
**File**: `apps/web/src/lib/validators.ts` (new file)
**Changes**: Create shared email validation.

```typescript
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function validateEmail(email: string): boolean {
  return EMAIL_REGEX.test(email.trim());
}

export function getEmailError(email: string): string | null {
  if (!email.trim()) return 'Email is required';
  if (!validateEmail(email)) return 'Enter a valid email address';
  return null;
}
```

Update all files that duplicate this regex (search for `@[^\s@]+@` pattern and replace with import).

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `lib/format-time.test.ts`: Test `formatTimeRemaining` — expired, minutes, hours, days, both formats
- `lib/validators.test.ts`: Test `validateEmail` — valid emails, invalid emails, edge cases

### Success Criteria:

#### Automated Verification:
- [ ] Tests written and passing
- [ ] No duplicate `formatTimeRemaining` functions in codebase (grep confirms)
- [ ] No duplicate `formatAge` functions in codebase
- [ ] TypeScript compilation passes
- [ ] All existing tests still pass

#### Manual Verification:
- [ ] Approval cards still show "2h remaining"
- [ ] Approval banner still shows "Expires in 2h"
- [ ] Schedules page still shows correct time remaining
- [ ] Stale indicators still show correct age

---

## Phase 3: PageSkeleton Composable System

### Overview
Create a composable `PageSkeleton` system that standardizes loading states across all pages. Includes stagger animation (capped at 280ms total) with reduced-motion support. Delay defaults to 0 for Tier 3 structural loads (`loading.tsx`) and 150ms for inline re-fetches.

### Implementation:

#### 1. Create PageSkeleton composable
**File**: `apps/web/src/components/ui/page-skeleton.tsx` (new file)

```typescript
'use client';

import { useState, useEffect } from 'react';
import { cn } from '@/lib/utils';
import { Skeleton } from '@/components/ui/skeleton';
import { TimeoutSkeleton } from '@/components/ui/timeout-skeleton';

// Static Tailwind class map — prevents dynamic class purging at build time
const gridColsMap: Record<number, string> = {
  1: 'grid-cols-1',
  2: 'grid-cols-2 md:grid-cols-2',
  3: 'grid-cols-1 md:grid-cols-3',
  4: 'grid-cols-2 md:grid-cols-4',
  5: 'grid-cols-2 md:grid-cols-5',
  6: 'grid-cols-3 md:grid-cols-6',
};

interface PageSkeletonProps {
  children: React.ReactNode;
  delay?: number; // ms before showing (default 0 for loading.tsx, 150 for inline re-fetches)
  timeoutMs?: number;
  onRetry?: () => void;
}

function Header({ className }: { className?: string }) {
  return (
    <div className={cn('flex items-center justify-between mb-8 animate-fade-stagger', className)}
         style={{ animationDelay: '0ms' }}>
      <Skeleton className="h-7 w-36" />
      <Skeleton className="h-9 w-32 rounded-lg" />
    </div>
  );
}

function MetricGrid({ cols = 4, className }: { cols?: number; className?: string }) {
  return (
    <div className={cn('grid gap-4 mb-6', gridColsMap[cols] ?? 'grid-cols-4', className)}>
      {Array.from({ length: cols }).map((_, i) => (
        <div key={i} className="rounded-xl border border-edge p-4 space-y-2 animate-fade-stagger"
             style={{ animationDelay: `${Math.min((i + 1) * 40, 200)}ms` }}>
          <Skeleton className="h-3 w-16" />
          <Skeleton className="h-6 w-20" />
        </div>
      ))}
    </div>
  );
}

function List({ rows = 5, className }: { rows?: number; className?: string }) {
  return (
    <div className={cn('space-y-2', className)}>
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i}
             className="flex items-center gap-4 p-4 rounded-xl border border-edge animate-fade-stagger"
             style={{ animationDelay: `${Math.min(80 + i * 40, 280)}ms` }}>
          <Skeleton className="h-4 w-40" />
          <Skeleton className="h-4 w-20" />
          <Skeleton className="h-4 w-24 ml-auto" />
        </div>
      ))}
    </div>
  );
}

function Cards({ cols = 3, rows = 2, className }: { cols?: number; rows?: number; className?: string }) {
  return (
    <div className={cn('grid gap-3', gridColsMap[cols] ?? 'grid-cols-3', className)}>
      {Array.from({ length: cols * rows }).map((_, i) => (
        <div key={i}
             className="rounded-xl border border-edge p-5 space-y-3 animate-fade-stagger"
             style={{ animationDelay: `${Math.min(80 + i * 40, 280)}ms` }}>
          <div className="flex items-center gap-3">
            <Skeleton className="h-8 w-8 rounded-full" />
            <Skeleton className="h-4 w-32" />
          </div>
          <Skeleton className="h-4 w-3/4" />
          <Skeleton className="h-8 w-20 rounded-lg" />
        </div>
      ))}
    </div>
  );
}

function Chart({ className }: { className?: string }) {
  return (
    <div className={cn('rounded-xl border border-edge p-4 animate-fade-stagger', className)}
         style={{ animationDelay: '120ms' }}>
      <Skeleton className="h-3 w-24 mb-4" />
      <Skeleton className="h-48 w-full rounded-lg" />
    </div>
  );
}

export function PageSkeleton({ children, delay = 0, timeoutMs, onRetry }: PageSkeletonProps) {
  const [visible, setVisible] = useState(delay === 0);

  useEffect(() => {
    if (delay === 0) return;
    const timer = setTimeout(() => setVisible(true), delay);
    return () => clearTimeout(timer);
  }, [delay]);

  if (!visible) return null;

  return (
    <TimeoutSkeleton timeoutMs={timeoutMs} onRetry={onRetry}>
      {children}
    </TimeoutSkeleton>
  );
}

PageSkeleton.Header = Header;
PageSkeleton.MetricGrid = MetricGrid;
PageSkeleton.List = List;
PageSkeleton.Cards = Cards;
PageSkeleton.Chart = Chart;
```

**Design decisions:**
- **`delay` defaults to 0** for `loading.tsx` files (Tier 3 structural loads) — show skeleton immediately. Use `delay={150}` only for inline re-fetches where content is already visible.
- **Static Tailwind class map** (`gridColsMap`) prevents dynamic class purging at build time.
- **Responsive grid** — includes `md:` breakpoints so mobile doesn't render 4 tiny columns.
- **Stagger cap** — `Math.min(i * 40, 280)` ensures lists of any length complete their entrance within ~280ms, preventing the "dripping in" effect on long lists.

#### 2. Add CSS animation for stagger fade-in
**File**: `apps/web/src/app/globals.css`
**Changes**: Add `animate-fade-stagger` keyframe with reduced-motion override.

```css
@keyframes fade-stagger {
  from { opacity: 0; transform: translateY(2px); }
  to { opacity: 1; transform: translateY(0); }
}

.animate-fade-stagger {
  opacity: 0;
  animation: fade-stagger 200ms ease-out forwards;
}

@media (prefers-reduced-motion: reduce) {
  .animate-fade-stagger {
    opacity: 1;
    animation: none;
  }
}
```

**Note**: No `animate-fade-in` class is used — the stagger items handle their own reveal. The `PageSkeleton` wrapper renders children directly without an additional fade wrapper.

**Alternative**: If the project's convention is to define all animations in `tailwind.config.ts` (alongside existing `fadeIn`, `slideUp`, `scaleIn`), register `fade-stagger` there instead of raw CSS. This provides IDE autocomplete and keeps animation definitions co-located. Check `tailwind.config.ts` keyframes section during implementation and follow whichever pattern the majority uses.

#### 3. Migrate loading.tsx files to use PageSkeleton
**Files**: All 16 loading.tsx files (15 under `(dashboard)/` + 1 under `app/violations/[id]/`).

All `loading.tsx` files are Next.js Suspense boundaries (Tier 3 structural loads) so they use `delay={0}` (the default) — skeletons show immediately.

**Example — list page** (`policies/loading.tsx`):
```typescript
import { PageSkeleton } from '@/components/ui/page-skeleton';

export default function PoliciesLoading() {
  return (
    <PageSkeleton>
      <PageSkeleton.Header />
      <PageSkeleton.List rows={5} />
    </PageSkeleton>
  );
}
```

**Example — card page** (`approvals/loading.tsx`):
```typescript
import { PageSkeleton } from '@/components/ui/page-skeleton';

export default function ApprovalsLoading() {
  return (
    <PageSkeleton>
      <PageSkeleton.Header />
      <PageSkeleton.Cards cols={1} rows={4} />
    </PageSkeleton>
  );
}
```

**Example — detail page** (`rules/[id]/loading.tsx`, `policies/[id]/loading.tsx`, `violations/[id]/loading.tsx`):
```typescript
import { PageSkeleton } from '@/components/ui/page-skeleton';
import { Skeleton } from '@/components/ui/skeleton';

export default function RuleDetailLoading() {
  return (
    <PageSkeleton>
      <PageSkeleton.Header />
      <div className="space-y-4">
        <Skeleton className="h-4 w-3/4" />
        <Skeleton className="h-4 w-1/2" />
        <Skeleton className="h-32 w-full rounded-lg" />
      </div>
    </PageSkeleton>
  );
}
```

Detail pages use a mix of `PageSkeleton` sub-components and raw `Skeleton` elements to match their unique content layout.

**Distinction from navigation transitions**: The existing `LoadingBar` (NProgress-style top bar) handles route-to-route navigation feedback. `PageSkeleton` is for the content area when cached data is unavailable. These two systems do not conflict — `LoadingBar` fires immediately on navigation click while `PageSkeleton` fills the content viewport during the Suspense wait.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `components/ui/page-skeleton.test.tsx`: Verify configurable delay (0 = immediate render, 150 = deferred)
- `components/ui/page-skeleton.test.tsx`: Verify stagger animation delays are applied with cap (max 280ms)
- `components/ui/page-skeleton.test.tsx`: Verify TimeoutSkeleton wrapper stages (loading → slow → timeout)

### Success Criteria:

#### Automated Verification:
- [ ] Tests written and passing
- [ ] TypeScript compilation passes
- [ ] All loading.tsx files use PageSkeleton composable

#### Manual Verification:
- [ ] Navigate between pages — skeletons appear immediately with stagger animation
- [ ] Stagger animation completes within ~280ms regardless of list length
- [ ] Slow loads show progressive timeout stages (slow → timeout → retry)
- [ ] Skeleton layouts roughly match loaded content (no major layout shift)
- [ ] Mobile: grids collapse to fewer columns (responsive breakpoints work)
- [ ] `prefers-reduced-motion: reduce` — skeletons appear instantly (no stagger animation)

---

## Phase 4: Error Handling Standardization

### Overview
Audit and fix all `console.error`-only paths and bare `toast.error()` calls. Every user-facing failure must produce visible feedback.

### Implementation:

#### 1. Fix dashboard partial load failure
**File**: `apps/web/src/app/(dashboard)/dashboard/page.tsx`
**Changes**: Line 205 — replace `console.error` with user-visible inline error. The `ruleNamesError` state already exists; ensure it triggers `InlineError` with retry in the Recent Activity widget (verify this is wired up).

#### 2. Fix PR Health onboarding silent failure
**File**: `apps/web/src/app/(dashboard)/pr-health/onboarding/page.tsx`
**Changes**: Line 56 — replace `.catch((e) => { console.error(e); })` with error state + `showErrorToast`.

#### 3. Fix PR scan polling silent errors
**File**: `apps/web/src/hooks/use-pr-scan-polling.ts`
**Changes**: Lines 125, 286, 330 — replace `console.error` calls with appropriate user feedback:
- Line 125 (poll fetch failure): emit stale event (already handled by connection status)
- Line 286 (cancel failure): `showErrorToast(err, { onRetry: () => cancelScan() })`
- Line 330 (checkOnce failure): `showErrorToast(err)`

#### 4. Standardize `toast.error()` → `showErrorToast()`
**Audit all ~30 occurrences of bare `toast.error()`**. For each:
- If it's a simple success/info message (`toast.success`, `toast.info`): leave as-is
- If it's `toast.error("message")`: replace with `showErrorToast(new Error("message"))` or keep if the error is a simple string with no recovery action needed

**Key files to update** (from research):
- `apps/web/src/components/approvals/approval-card.tsx` — mix of both patterns
- `apps/web/src/components/approvals/approval-banner.tsx` — has bare toast.error
- `apps/web/src/components/settings/policy-webhook-config.tsx:69,85,98` — 3x `toast.error("message")` for secret operations → `showErrorToast(err)` (has error object in catch)
- `apps/web/src/components/settings/export-history.tsx:63` — bare toast.error → `showErrorToast(err)`
- `apps/web/src/components/settings/export-card.tsx:111,182,213,227` — 4x bare toast.error → `showErrorToast(err)` (all inside catch blocks with error object)
- `apps/web/src/components/settings/organization-tab.tsx:184` — keep as `toast.error()` (user-friendly slug conflict message, no error object)
- `apps/web/src/components/settings/policy-webhook-activity.tsx:101` — `showErrorToast(err)` (has error object)
- `apps/web/src/components/settings/notifications-tab.tsx:157,316,363,365,385` — evaluate per instance:
  - Line 157: keep (user-friendly message, no retry meaningful)
  - Line 316: `showErrorToast(err)` (has error object)
  - Lines 363,365: keep (rate-limit / retry messages with countdown)
  - Line 385: keep (server-provided message string)
- `apps/web/src/components/settings/transfer-ownership-dialog.tsx:116,121` — keep both (user-friendly conflict messages, no error object)
- `apps/web/src/components/settings/avatar-upload-modal.tsx:187` — already uses `formatErrorForUser(e)` for inline display; acceptable as-is

**Note**: `use-notifications.ts:128` (`markAllRead`) already has a retry action in its toast.error call — this does NOT need upgrading to `showErrorToast`.

**Decision rule**: Use `showErrorToast(err)` when you have the actual error object (gives recovery actions). Use `toast.error("message")` only for user-friendly messages where no recovery URL or retry is possible. Use `formatErrorForUser(err)` for inline text display in components (InlineError, form fields).

#### 5. Fix Notifications `markRead` error handling
**File**: `apps/web/src/hooks/use-notifications.ts`
**Changes**: Line 100-105 — add rollback matching `markAllRead` pattern.

```typescript
// Use refs to capture latest state without recreating the callback on every render
const notificationsRef = useRef(notifications);
notificationsRef.current = notifications;
const unreadCountRef = useRef(unreadCount);
unreadCountRef.current = unreadCount;

const markRead = useCallback(
  async (ids: string[]) => {
    const prevNotifications = notificationsRef.current;
    const prevCount = unreadCountRef.current;
    // Optimistic update
    setNotifications((prev) =>
      prev.map((n) => ids.includes(n.id) ? { ...n, readAt: new Date().toISOString() } : n),
    );
    setUnreadCount((c) => Math.max(0, c - ids.length));
    try {
      await apiClient.markNotificationsRead(ids);
    } catch (err) {
      // Rollback
      setNotifications(prevNotifications);
      setUnreadCount(prevCount);
      showErrorToast(err, { onRetry: () => markRead(ids) });
    }
  },
  [], // Stable callback — uses refs for latest state
);
```

This preserves the empty dependency array (no re-render churn) while enabling correct rollback via refs.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `hooks/use-notifications.test.ts`: Verify `markRead` rollback on failure
- `hooks/use-notifications.test.ts`: Verify error toast fires on `markRead` failure

### Success Criteria:

#### Automated Verification:
- [ ] Zero `console.error` without accompanying user feedback in dashboard pages (grep audit)
- [ ] Tests written and passing
- [ ] ESLint passes (no empty catch per QR-009)

#### Manual Verification:
- [ ] Dashboard → simulate rule names fetch failure → inline error with retry appears (not UUIDs)
- [ ] Notifications → mark single as read → API fail → notification reappears as unread + toast
- [ ] PR Health → cancel scan fails → error toast with retry

---

## Phase 5: Staleness Indicator Consolidation

### Overview
Eliminate deprecated `StaleBanner` and `StaleDot`. Ensure all polling pages use `StaleDataBanner`. Add `StaleDataBanner` to pages missing it.

### Implementation:

#### 1. Migrate consumers and delete deprecated components

**Step 1a — Migrate `StaleDot` consumers in sidebar:**
**File**: `apps/web/src/components/dashboard/sidebar.tsx`
`StaleDot` is actively used at lines 350, 370, 389. Replace with `FreshnessIndicator` (compact mode) or a simple styled dot that uses the connection status context for its color state.

**Step 1b — Delete `stale-banner.tsx`** (zero imports — safe to delete immediately):
- `apps/web/src/components/ui/stale-banner.tsx`

**Step 1c — Delete `stale-dot.tsx`** (only after Step 1a completes):
- `apps/web/src/components/ui/stale-dot.tsx`

**Verify**: After deletion, grep for any remaining imports to confirm clean removal.

#### 2. Add StaleDataBanner to all polling pages
**Pages that actually use `usePoll`** (verified via grep — only add to those that lack `StaleDataBanner`):

- `suggestions/page.tsx` — Phase 1 already handles this
- `dashboard/page.tsx` (main) — uses `usePoll`
- `pr-health/page.tsx` — uses `usePoll`
- `deploy-safety/page.tsx` — uses `usePoll`
- `cost-guard/page.tsx` — uses `usePoll`
- `logs/page.tsx` (audit log) — uses `usePoll`
- `approvals/page.tsx` — verify if already has it (gold standard)
- `rules/[id]/page.tsx` — uses `usePoll` for single rule detail
- `policies/page.tsx` — verify polling mechanism
- `health/infrastructure/page.tsx` — uses `usePoll`

**Pages excluded** (do NOT use `usePoll`):
- `rules/page.tsx` — server component, no client polling
- `schedules/page.tsx` — no polling
- `notifications/page.tsx` — uses `useNotifications` (wraps `usePollingInterval`); add `isStale` to hook's return if missing
- `dashboard/analytics/page.tsx` — no polling

Pattern for each `usePoll` page:
```typescript
const { data, loading, isStale, lastSuccessAt, refresh } = usePoll(fetchFn, interval);

// Below header, above content:
<StaleDataBanner visible={isStale} onRetry={refresh} context="Page Name" lastSuccessAt={lastSuccessAt} />
```

**StaleDataBanner messaging during mutations**: When the user has been actively performing actions and staleness occurs, pass a context like `"Your changes were saved. Background refresh paused"` to differentiate from idle viewing staleness.

#### 3. Remove `formatAge` from stale-indicator.tsx
**File**: `apps/web/src/components/ui/stale-indicator.tsx`
**Changes**: Delete local `formatAge` function (lines 6-14), import `formatRelative` from `@/lib/format-time`.

```typescript
import { formatRelative } from '@/lib/format-time';

// In StaleDataBanner, replace:
//   setAgeLabel(formatAge(lastSuccessAt));
// With:
//   setAgeLabel(formatRelative(lastSuccessAt));
```

#### 4. Refactor freshness-indicator.tsx inline time logic
**File**: `apps/web/src/components/ui/freshness-indicator.tsx`
**Changes**: This file does NOT have a named `formatAge` function. It has inline time-diff logic computing `diffMin` and producing labels like "Just now", "Xm ago", "Xh ago". Replace that inline logic with `formatRelative` from `@/lib/format-time`:

```typescript
import { formatRelative } from '@/lib/format-time';

// Replace the inline diffMs/diffMin calculation and conditional label logic with:
const label = lastUpdated ? formatRelative(lastUpdated) : 'Just now';
```

#### 5. Improve StaleDataBanner accessibility
**File**: `apps/web/src/components/ui/stale-indicator.tsx`
**Changes**:
- Add `focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-warning/40` to the retry button.
- After a successful retry, announce "Data refreshed" via the existing `aria-live` region.

#### 6. Suppress per-action error toasts when globally offline
**File**: `apps/web/src/components/providers/connection-status-provider.tsx`
**Changes**: Export a module-level getter that `error-toast.ts` (a non-React utility) can call:

```typescript
// Add to connection-status-provider.tsx:
let _currentStatus: 'connected' | 'degraded' | 'disconnected' = 'connected';

export function getConnectionStatus() {
  return _currentStatus;
}

// Inside the provider's state update logic, keep this in sync:
// _currentStatus = newStatus;
```

**File**: `apps/web/src/lib/error-toast.ts`
**Changes**: Import and check before showing toast:

```typescript
import { getConnectionStatus } from '@/components/providers/connection-status-provider';

export function showErrorToast(error: unknown, options?: ErrorToastOptions) {
  // Suppress individual error toasts when globally offline — ConnectionBanner handles it
  if (getConnectionStatus() === 'disconnected') return;

  // ... existing logic
}
```

This avoids React context limitations (error-toast.ts is not a hook) and avoids non-standard window globals.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- Verify `StaleDataBanner` renders correctly with `formatRelative`-based age labels
- Verify retry button has focus ring styles
- Verify error toasts are suppressed when connection status is disconnected

### Success Criteria:

#### Automated Verification:
- [ ] `stale-banner.tsx` and `stale-dot.tsx` deleted
- [ ] Zero imports of deleted files (grep confirms)
- [ ] No `formatAge` function defined anywhere (consolidated into format-time.ts)
- [ ] TypeScript compilation passes
- [ ] Sidebar migrated from `StaleDot` to alternative

#### Manual Verification:
- [ ] Disconnect network on any polling page → StaleDataBanner appears with "Last updated Xm ago"
- [ ] Click Retry → banner dismisses on successful refetch
- [ ] Tab to Retry button → focus ring visible
- [ ] Offline + click action → no error toast (ConnectionBanner handles it)

---

## Phase 6: Success Feedback & Mutation Guards

### Overview
Add success confirmations for state-changing actions (policy toggles, rule toggles). Ensure all optimistic mutations across the app have rollback.

### Implementation:

#### 1. Add success toast to policy toggle
**File**: `apps/web/src/app/(dashboard)/policies/page.tsx` (or policies component handling toggle)
**Changes**: After successful toggle, fire `toast.success('Policy activated')` or `toast.success('Policy paused')`.

#### 2. Add success toast to rule enable/disable
**File**: `apps/web/src/app/(dashboard)/rules/page.tsx` (or rules component)
**Changes**: `toast.success('Rule enabled')` / `toast.success('Rule disabled')`.

#### 3. Audit all optimistic mutations for rollback
**Checklist of pages with optimistic updates** — verify each has rollback:
- Approvals: approve/reject/undo ✓ (already has rollback)
- Suggestions: accept/dismiss/snooze → Fixed in Phase 1
- Notifications: markRead → Fixed in Phase 4
- Notifications: markAllRead ✓ (already has rollback)
- Rules: toggle mode → verify rollback exists
- Policies: toggle active → verify rollback exists
- Schedules: activate/deactivate → verify rollback exists

For any missing rollback, add the pattern:
```typescript
const previous = currentState;
// optimistic update
try {
  await apiCall();
  toast.success('Action completed');
} catch (err) {
  setCurrentState(previous);
  showErrorToast(err, { onRetry: () => retryAction() });
}
```

#### 4. Standardize success toast format with frequency-awareness
All success toasts should follow the pattern: `"{Noun} {past-participle}"`:
- "Rule enabled" / "Rule disabled"
- "Policy activated" / "Policy paused"
- "Suggestion accepted" / "Suggestion dismissed"
- "Approval submitted" / "Approval rejected"

**Toast frequency rules** (prevents toast fatigue during batch operations):
- **High-stakes actions** (approve deployment, activate policy, enable rule): ALWAYS show success toast.
- **Medium-stakes actions with undo** (accept suggestion, dismiss suggestion): Show toast WITH undo action (the toast serves as the undo affordance, not just confirmation). Use a stable `id` per action type to prevent stacking: `toast.success(msg, { id: 'suggestion-action' })`.
- **Low-stakes/batch actions** (mark notification read): Do NOT show success toast — the optimistic UI removal IS the confirmation. Only show error toast on failure.

Audit all existing `toast.success()` calls, normalize phrasing, and apply frequency rules.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- Policy toggle: success toast fires on successful API call
- Rule toggle: rollback occurs on API failure

### Success Criteria:

#### Automated Verification:
- [ ] Every `setData` or `setState` optimistic update is paired with a try/catch rollback
- [ ] Tests pass

#### Manual Verification:
- [ ] Toggle policy on → "Policy activated" toast
- [ ] Toggle policy off with network error → policy reverts to previous state + error toast

---

## Phase 7: Notifications URL State Sync

### Overview
Sync Notifications page filter/pagination state to URL so links are shareable.

### Implementation:

#### 1. Add URL state sync to Notifications page
**File**: `apps/web/src/app/(dashboard)/notifications/page.tsx`
**Changes**: Replace `useState` for `category`, `unreadOnly`, and `currentPage` with URL-synced state using `useSearchParams`.

```typescript
'use client';
import { useSearchParams, useRouter } from 'next/navigation';

// Replace lines 69-71:
const searchParams = useSearchParams();
const router = useRouter();

const category = searchParams.get('category') ?? 'all';
const unreadOnly = searchParams.get('unread') === 'true';
// NaN-safe page parsing: || 1 catches NaN from non-numeric strings, Math.max prevents 0/negative
const currentPage = Math.max(1, Number(searchParams.get('page') ?? '1') || 1);

// Category changes use push (creates history entry — user can "go back" to previous filter)
// Pagination changes use replace (user doesn't expect page numbers in back-button history)
function updateParam(key: string, value: string | null, addHistory = false) {
  const params = new URLSearchParams(searchParams.toString());
  if (value === null || value === '' || (key === 'page' && value === '1') || (key === 'unread' && value === 'false') || (key === 'category' && value === 'all')) {
    params.delete(key);
  } else {
    params.set(key, value);
  }
  const url = `?${params.toString()}`;
  if (addHistory) {
    router.push(url, { scroll: false });
  } else {
    router.replace(url, { scroll: false });
  }
}

// Usage:
// Category filter → addHistory: true (back button returns to previous category)
// updateParam('category', 'approvals', true);
// Pagination → addHistory: false (back button skips page numbers)
// updateParam('page', String(nextPage));
```

Update filter handlers to pass `addHistory: true` for category/unread changes, and `false` for pagination.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `notifications/page.test.tsx`: Verify URL params update when filters change
- `notifications/page.test.tsx`: Verify initial state reads from URL params

### Success Criteria:

#### Automated Verification:
- [ ] Tests pass
- [ ] TypeScript passes

#### Manual Verification:
- [ ] Filter to "unread" → URL shows `?unread=true`
- [ ] Navigate to page 3 → URL shows `?page=3`
- [ ] Share URL with params → recipient sees same filtered view
- [ ] Refresh page → filters preserved

---

## Phase 8: Legal Page Navigation Extraction

### Overview
Extract the duplicated navbar from privacy-content.tsx and terms-content.tsx into a shared `LegalPageShell` component.

### Implementation:

#### 1. Create shared LegalPageShell
**File**: `apps/web/src/components/marketing/legal-page-shell.tsx` (new file — placed in `marketing/` to match the route group convention, since legal pages live under `app/(marketing)/`)
**Changes**: Extract the common navbar (scroll state, mobile menu, hamburger, focus trap) and footer from both pages.

```typescript
interface LegalPageShellProps {
  children: React.ReactNode;
}

export function LegalPageShell({ children }: LegalPageShellProps) {
  // Extract: scrolled state tracking
  // Extract: navbar with Logo, nav links, waitlist button, mobile hamburger
  // Extract: mobile menu with focus trap
  // Extract: footer

  return (
    <>
      <nav>...</nav>
      <main>{children}</main>
      <footer>...</footer>
    </>
  );
}
```

#### 2. Update privacy-content.tsx
**File**: `apps/web/src/app/(marketing)/privacy/privacy-content.tsx`
**Changes**: Remove lines 150-190 (navbar) and footer section. Wrap in `LegalPageShell`.

#### 3. Update terms-content.tsx
**File**: `apps/web/src/app/(marketing)/terms/terms-content.tsx`
**Changes**: Remove lines 121-161 (navbar) and footer section. Wrap in `LegalPageShell`.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `components/marketing/legal-page-shell.test.tsx`: Verify navbar scroll behavior
- `components/marketing/legal-page-shell.test.tsx`: Verify mobile menu opens/closes

### Success Criteria:

#### Automated Verification:
- [x] No duplicated navbar code between privacy and terms pages
- [x] TypeScript passes
- [ ] Tests pass

#### Manual Verification:
- [ ] Privacy page renders correctly with shared shell
- [ ] Terms page renders correctly with shared shell
- [ ] Mobile menu works on both pages
- [ ] Scroll-triggered navbar transition works

---

## Phase 9: Content Reveal Animation & Polish

### Overview
Apply the GhostData reveal pattern (fade + 2px translateY) universally when content loads, standardize empty states, and final polish pass.

### Implementation:

#### 1. Use existing `ContentReveal` component — extend if needed
**File**: `apps/web/src/components/ui/content-reveal.tsx` (ALREADY EXISTS)

The existing `ContentReveal` has this interface:
```typescript
interface ContentRevealProps {
  loading: boolean;
  skeleton: React.ReactNode;
  children: React.ReactNode;
}
```

It already handles skeleton-to-content transitions using `AnimatePresence` and `useReducedMotion`. This is exactly what we need — no new component required.

**Additionally**, create a shared motion presets file to ensure consistent animation timing across `GhostData`, `ContentReveal`, and any future animated components:

**File**: `apps/web/src/lib/motion-presets.ts` (new file)
```typescript
// Two reveal tiers to match existing behavior:
// - "subtle" for inline/cell data reveals (GhostData pattern): small movement, fast
// - "structural" for section/page content reveals (ContentReveal pattern): more movement
export const revealSubtle = {
  hidden: { opacity: 0, y: 2 },
  visible: { opacity: 1, y: 0, transition: { duration: 0.25, ease: 'easeOut' } },
};

export const revealStructural = {
  hidden: { opacity: 0, y: 4 },
  visible: { opacity: 1, y: 0, transition: { duration: 0.2, ease: 'easeOut' } },
};

export const staggerContainer = {
  visible: { transition: { staggerChildren: 0.04 } },
};
```

Update `GhostData` to use `revealSubtle` (matches its current `y: 2`) and `ContentReveal` to use `revealStructural` (matches its current `y: 4`). This preserves existing behavior while centralizing constants.

**Fallback for reduced-motion**: The existing `ContentReveal` already uses `useReducedMotion` — content is always visible with `opacity: 1` by default and only animated when motion is allowed. No invisible-by-default risk.

#### 2. Apply ContentReveal to pages that transition from skeleton to content
Where pages currently snap from skeleton to data, wrap the data content in the existing `ContentReveal` component (passing `loading` and `skeleton` props). Key pages:
- Dashboard widgets
- Rules list
- Policies list
- Approvals cards

This is subtle enhancement — do NOT wrap everything (avoid animation fatigue). Only use on primary content areas after skeleton resolves. The existing `ContentReveal` already handles `useReducedMotion` so no additional a11y work needed here.

#### 3. Empty state audit
Verify all pages use the shared `EmptyState` component:
- Rules empty → should use `EmptyState`
- Policies empty → should use `EmptyState`
- Suggestions empty → Fixed in Phase 1 (context-aware)
- Approvals empty → check
- Schedules empty → check

**Exception — do NOT migrate**: `notifications/page.tsx` has a contextually-rich empty state with spring animation, digest status info, and "Configure notifications" link. This is intentionally custom and should not be replaced with the generic `EmptyState`.

Replace any other ad-hoc empty states with the `EmptyState` component.

#### 4. Success toast format audit and accessibility
Grep all `toast.success()` calls. Normalize to "{Noun} {past-participle}" format:
- "Changes saved" → keep
- "Copied!" → "Link copied"
- "Deleted successfully" → "Rule deleted"
- etc.

#### 5. Verify existing Toast configuration and enhance ARIA
**File**: `apps/web/src/app/(dashboard)/layout.tsx`
**Changes**: The Toaster already has `visibleToasts={3}` and `closeButton` configured (lines 73-74). No changes needed for those. For ARIA accessibility, Sonner uses `aria-live="polite"` globally which is acceptable for a devtool dashboard (error toasts have visual prominence via red styling). If stronger a11y is desired later, wrap critical error toasts in a custom component with `role="alert"` (which implies `aria-live="assertive"`).

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `lib/motion-presets.test.ts`: Verify exported variants match expected values
- Snapshot tests for empty states using EmptyState component

### Success Criteria:

#### Automated Verification:
- [x] TypeScript passes
- [x] All empty states use EmptyState component (grep audit)
- [ ] Tests pass

#### Manual Verification:
- [ ] Content fades in smoothly after skeleton (no snap)
- [ ] Empty states are visually consistent across pages
- [x] Success toasts use consistent phrasing
- [ ] `prefers-reduced-motion` respected (no animation)

---

## Testing Strategy

Tests are integrated into each phase above (TDD approach). Summary:

| Phase | Test Type | Coverage |
|-------|-----------|----------|
| 1 | Unit | Suggestions rollback, double-click guard, error state |
| 2 | Unit | formatTimeRemaining, validateEmail |
| 3 | Unit | PageSkeleton delay, stagger, timeout |
| 4 | Unit | Notifications markRead rollback |
| 5 | Unit | StaleDataBanner age formatting |
| 6 | Unit | Policy/rule toggle success + rollback |
| 7 | Unit | Notifications URL state sync |
| 8 | Unit | LegalPageShell navbar behavior |
| 9 | Unit | ContentReveal, EmptyState consistency |

## Performance Considerations

- **Skeleton delay strategy**: `delay=0` for `loading.tsx` Suspense boundaries (show immediately for structural loads). `delay=150` only for inline re-fetches where content is already visible. This avoids the triple-flash problem (blank → skeleton → content) for medium-speed loads (200-500ms).
- **Stagger animation with cap**: Uses CSS `animation-delay` (GPU-composited). `Math.min(i * 40, 280)` caps total stagger at ~280ms regardless of list length, preventing "dripping in" on long lists.
- **ContentReveal**: Uses existing `content-reveal.tsx` with `useReducedMotion` — already in bundle, respects motion preferences. Content is visible by default (`opacity: 1`); animation only adds polish when motion is allowed.
- **formatTimeRemaining**: Shared utility means single parse path, no duplicate computations.
- **StaleDataBanner timer**: 15s interval for age label updates — minimal CPU impact.
- **Toast deduplication**: Using stable `id` per action type prevents toast stacking during rapid sequential actions.

## Quality Rules Compliance (REQUIRED)

| Rule | Relevant? | How Satisfied |
|------|-----------|---------------|
| QR-001: No sequential loop updates | No | Frontend-only changes, no DB operations |
| QR-002: All queries must have limits | No | No new queries |
| QR-003: No raw parseInt | Yes | Notifications page uses `Math.max(1, Number(searchParams.get('page') ?? '1') \|\| 1)` — the `\|\| 1` catches NaN from non-numeric strings (e.g., `?page=abc`), and `Math.max(1, ...)` prevents zero/negative values |
| QR-009: Fire-and-forget must have error logging | Yes | Phase 4 eliminates all empty catch blocks and console.error-only paths |
| QR-010: Loops/waits must have timeouts | No | No new polling loops (using existing `usePoll` which already has timeouts) |
| QR-012: No hardcoded string literals | Yes | Toast messages are user-facing strings, not enum-like values — acceptable as literal strings |
| QR-013: Use centralized config | No | No environment variable access |

## ESLint Rules Compliance (REQUIRED)

| ESLint Rule | Maps To | Status |
|-------------|---------|--------|
| `no-restricted-syntax` (empty catch) | QR-009 | Phase 4 removes all empty catch blocks |

No other backend ESLint rules apply (frontend-only changes).

## Changelog

**Include entry:** Yes
**Reason:** User-facing improvement — consistent error feedback, loading states, and stale data indicators across all dashboard pages
**Category:** improvement
**Draft title:** "Unified dashboard feedback patterns"
**Draft summary:** "Standardized error handling, loading skeletons, and staleness indicators across all pages for a consistent, predictable experience."

## Migration Notes

No data migration needed. This is purely frontend UI consistency work. All changes are backward-compatible — no API contract changes.

## Known Limitations

- **Rapid multi-item mutations (Phase 1)**: If a user accepts item A, then accepts item B before A's API response, and A fails, the rollback restores state that still includes A but not B. This is the same limitation as the Approvals "gold standard" and is acceptable — the `actionInFlight` guard prevents duplicate actions on the SAME item, and cross-item races are rare in practice. A proper fix would use a `useRef` for the data snapshot (same pattern as Phase 4's `markRead`) or a full undo queue. Follow-up enhancement if needed.

## Issue #502 Checklist Coverage

All items from the issue checklist, with disposition:

| Item | Status | Where |
|------|--------|-------|
| Dashboard console.error invisible in prod | Fixed | Phase 4, section 1 |
| Suggestions page: zero error handling | Fixed | Phase 1 |
| Notifications hook: empty catch | Fixed | Phase 4, section 5 |
| Approvals: gold standard (acknowledged) | N/A | Reference pattern |
| Settings: mix of error patterns | Fixed | Phase 4, section 4 (explicit file list) |
| Policies formatErrorForUser asymmetry | Clarified | "Timer/Polling Clarification" section — both patterns correct for their context |
| Rules/Policies/Notifications/Suggestions loading | Fixed | Phase 3 (PageSkeleton) |
| No shared loading component | Fixed | Phase 3 (PageSkeleton composable) |
| Timer cleanup: useEffect vs refs vs mix | Clarified | "Timer/Polling Clarification" — contextually correct, not a real inconsistency |
| Period toggle URL sync | Already fixed | `usePeriod` hook already syncs all 5 consumers |
| Three duplicate time formatters | Fixed | Phase 2, section 1 (actually 5 found) |
| Legal page nav duplication | Fixed | Phase 8 |
| Email validation duplication | Fixed | Phase 2, section 4 |

## References

- Original issue: GitHub #502
- Gold standard: `apps/web/src/app/(dashboard)/approvals/page.tsx`
- Error system: `apps/web/src/lib/error-toast.ts`
- Loading taxonomy (docs only): `apps/web/src/lib/loading-patterns.ts`
- Time utilities: `apps/web/src/lib/format-time.ts`
- Reveal animation: `apps/web/src/components/ui/ghost-data.tsx`
- Content reveal: `apps/web/src/components/ui/content-reveal.tsx`
- Stale indicator: `apps/web/src/components/ui/stale-indicator.tsx`
- Empty state: `apps/web/src/components/ui/empty-state.tsx`
- Sidebar (StaleDot consumer): `apps/web/src/components/dashboard/sidebar.tsx`
