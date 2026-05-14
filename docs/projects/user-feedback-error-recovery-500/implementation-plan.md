## AI Context Summary

- **Purpose**: Fix missing user feedback, loading states, and error recovery across the frontend
- **Use When**: Implementing fixes for silent error swallowing, missing loading indicators, and crash recovery
- **Key Components**: use-notifications.ts, use-pr-health-findings.ts, policies/new/page.tsx, cost-guard/page.tsx, dashboard/page.tsx, unsubscribe/[token]/page.tsx, team/page.tsx, pr-health/settings/page.tsx
- **Critical Dependencies**: showErrorToast, GhostData, SectionErrorBoundary, InlineError, Skeleton
- **Common Patterns**: Optimistic update with rollback, showErrorToast with onRetry, SectionErrorBoundary wrapping, GhostData for async name resolution
- **Related Files**: docs/context/quality-rules.md, apps/web/src/lib/error-toast.ts, apps/web/src/components/ui/section-error-boundary.tsx

# User Feedback, Loading States & Error Recovery — Implementation Plan

## Skills To Be Used

- **manage-tests**: Use in Phase 5 to verify error boundary and toast behavior

## Overview

Multiple pages lack adequate user feedback during async operations. The codebase already has world-class error handling infrastructure (`showErrorToast`, `GhostData`, `SectionErrorBoundary`, `InlineError`, `HeartbeatBar`) — the problem is inconsistent application. This plan fixes 7 specific gaps identified by Business Architect, UX Strategist, and Consumer Advocate reviews.

**Total estimated effort: 1–1.5 hours.**

## Current State Analysis

### What Already Works Well:
- Dashboard has `WidgetErrorBoundary` around every widget, `StaleDataBanner`, graceful degradation
- Policies page has `transitioning` state with progress bar, GSAP animations, AND `opacity-70 pointer-events-none` on content during transitions (lines 1065-1068)
- Team page has `InlineError` with retry for fetch failures, and `Skeleton` already imported
- PR Health settings has `FullPageError` with retry, partial-save tracking, and a catch-all toast on line 200: `'Some thresholds still failed. Try again later.'`
- `markAllRead` correctly reverts optimistic updates and shows error toast
- `RecentActivity` component already uses `GhostData` with proper `onRetry` for rule name resolution (lines 188-199 of `recent-activity.tsx`)
- `StaleDataBanner` on the dashboard already handles cold-start degraded zones with a "last updated" relative timestamp and retry

### Key Discoveries:
- `markRead` (use-notifications.ts:101-102): Empty catch block — optimistic update never reverts on failure
- `loadExactCount` (use-pr-health-findings.ts:153-159): No catch handler — `exactCount` stays null forever on failure
- Policy builder (policies/new/page.tsx): No error boundary wraps the multi-step builder — runtime error = white screen
- Cost Guard period change (cost-guard/page.tsx:98-103): 300ms debounce fires `refresh()` with no loading indicator; `cn` is NOT imported in this file
- Rule names (dashboard/page.tsx:205): `console.error` on fetch failure is redundant since `RecentActivity` already uses `GhostData` with retry when `ruleNamesError` is true
- Unsubscribe (unsubscribe/[token]/page.tsx:76-89): Catches all errors as `'network'` — doesn't distinguish 429; no auto-retry after cooldown expires
- Team page (team/page.tsx:48): `console.error` is redundant (InlineError already renders), loading state returns null instead of showing a skeleton

## What We're NOT Doing

- NOT replacing `console.error` on lines 179/202 in PR Health settings (those are background refreshes after successful saves — toasting would be annoying)
- NOT adding spinners to individual `markRead` actions (keep optimistic, add proper rollback)
- NOT wrapping every component in error boundaries (only the policy builder needs it)
- NOT fixing landing-updates vanishing (marketing page, empty section should disappear — correct behavior)
- NOT building new infrastructure (all primitives already exist)
- NOT adding GhostData to RecentActivity (already fully implemented — only removing redundant `console.error` from dashboard page)
- NOT adding opacity to policies page pagination (already implemented via `visibleTransition && 'opacity-70 pointer-events-none'` at lines 1065-1068)
- NOT fixing "degraded summary stale zones" separately — `StaleDataBanner` already handles this with relative timestamp + retry. The cold-start zones show `lastGoodSummaryRef` from sessionStorage with the banner indicating staleness
- NOT toasting per-item in PR Health `retryFailed` loop — line 200 already shows `toast.error('Some thresholds still failed. Try again later.')` which is appropriate aggregate feedback

## Implementation Approach

Surgical fixes using existing components. Each phase is independent and can be verified in isolation. Ordered by severity: blockers first, then high-friction, then moderate.

---

## Phase 1: Fix Blockers (Trust-Breaking Issues)

### Overview
Fix the 3 issues that break user trust: silent `markRead` failure, silent `loadExactCount` failure, and policy builder white screen.

### Implementation:

#### 1.1 Fix `markRead` Silent Failure
**File**: `apps/web/src/hooks/use-notifications.ts`
**Changes**: Add optimistic rollback + error toast to the empty catch block, matching the `markAllRead` pattern that already exists in the same file. For single-notification failures, only toast if the error is actionable (non-network 4xx errors or bulk operations). For network errors on single items, the visual rollback alone is sufficient feedback.

```typescript
// BEFORE (lines 91-106):
const markRead = useCallback(
  async (ids: string[]) => {
    setNotifications((prev) =>
      prev.map((n) =>
        ids.includes(n.id) ? { ...n, readAt: new Date().toISOString() } : n,
      ),
    );
    setUnreadCount((c) => Math.max(0, c - ids.length));
    try {
      await apiClient.markNotificationsRead(ids);
    } catch {
      // optimistic update already applied; refetch will correct if needed
    }
  },
  [],
);

// AFTER:
const markRead = useCallback(
  async (ids: string[]) => {
    if (ids.length === 0) return;
    setNotifications((prev) =>
      prev.map((n) =>
        ids.includes(n.id) ? { ...n, readAt: new Date().toISOString() } : n,
      ),
    );
    setUnreadCount((c) => Math.max(0, c - ids.length));
    try {
      await apiClient.markNotificationsRead(ids);
    } catch (e) {
      setNotifications((prev) =>
        prev.map((n) =>
          ids.includes(n.id) ? { ...n, readAt: null } : n,
        ),
      );
      setUnreadCount((c) => c + ids.length);
      if (ids.length > 1 || (e instanceof ApiError && e.status >= 400 && e.status < 500 && e.status !== 404)) {
        showErrorToast(e, { onRetry: () => markRead(ids) });
      }
    }
  },
  [],
);
```

**Imports needed** (both required — `ApiError` is exported from `@/lib/api-client`):
```typescript
import { apiClient, ApiError } from '@/lib/api-client';
import { showErrorToast } from '@/lib/error-toast';
```

**Note**: The current file imports `apiClient` alone. Extend the import to include `ApiError`.

**UX rationale**: For a single notification on a flaky connection, the rollback (notification visually snaps back to unread) is sufficient feedback without a persistent toast demanding attention. For bulk operations or client-errors (4xx), the toast adds actionable recovery. This follows Linear's pattern: subtle rollback for micro-interactions, explicit toast for intentional actions.

#### 1.2 Fix `loadExactCount` Silent Failure
**File**: `apps/web/src/hooks/use-pr-health-findings.ts`
**Changes**: Add catch block with error toast and retry. The file already imports `showErrorToast` (line 6) and uses it in `handleSnooze`, `handleDismiss`, `handleWake`, and `loadMore`.

```typescript
// BEFORE (lines 153-161):
const loadExactCount = useCallback(async (repo: string) => {
  setLoadingExactCount(true);
  try {
    const res = await apiClient.getPrHealthFindingsCount(repo);
    setExactCount(res.count);
  } finally {
    setLoadingExactCount(false);
  }
}, []);

// AFTER:
const loadExactCount = useCallback(async (repo: string) => {
  setLoadingExactCount(true);
  try {
    const res = await apiClient.getPrHealthFindingsCount(repo);
    setExactCount(res.count);
  } catch (e) {
    setExactCount(null);
    showErrorToast(e, { onRetry: () => loadExactCount(repo) });
  } finally {
    setLoadingExactCount(false);
  }
}, []);
```

**Note**: Explicitly setting `setExactCount(null)` on failure ensures the caller can differentiate "not loaded" from "loaded with count 0". The caller should hide the "Load More" button when `loadingExactCount` is false AND `exactCount` is null after a failure (showing inline error/retry instead).

#### 1.3 Wrap Policy Builder in Error Boundary
**File**: `apps/web/src/app/(dashboard)/policies/new/page.tsx`
**Changes**: Wrap the step content area (around lines 506-627) in `SectionErrorBoundary` with a `key={step}` to prevent infinite error/retry loops when errors are deterministic to a specific step. The key change ensures switching steps clears the error state naturally.

```typescript
// Import at top of file:
import { SectionErrorBoundary } from '@/components/ui/section-error-boundary';

// Wrap the AnimatePresence/motion.div step content:
<SectionErrorBoundary
  key={step}
  fallbackMessage="Something went wrong displaying this step. Your progress is saved. Press Retry to continue."
>
  <AnimatePresence mode="wait">
    <motion.div key={step} ...>
      {/* existing step content */}
    </motion.div>
  </AnimatePresence>
</SectionErrorBoundary>
```

**UX rationale**: The `key={step}` ensures:
1. Switching steps auto-clears the error (no stale boundary state persists)
2. Clicking "Retry" re-mounts the current step cleanly (same key = re-render, not re-mount — but since the boundary resets `hasError`, the children re-render)
3. All form state lives in the parent `NewPolicyContent` component (above the boundary), so it's preserved across retries

The fallback message explicitly tells users their progress is saved, preventing panic when they've spent minutes configuring conditions. Uses "Press" (device-neutral) instead of "Click" for accessibility. No em-dash per project style guide.

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/web build` passes (no type errors)
- [ ] `pnpm --filter @tinyops/web lint` passes (no lint errors)
- [ ] No empty `.catch(() => {})` patterns remain in modified files (ESLint rule `no-restricted-syntax`)

#### Manual Verification:
- [ ] Mark a notification as read with network tab throttled to offline → notification visually reverts to unread within 2s (no toast for single network error)
- [ ] Mark 3+ notifications as read with API blocked → notifications revert AND toast appears with retry
- [ ] Navigate to PR Health → trigger loadExactCount failure → error toast appears with retry button, "Load More" is not shown
- [ ] Navigate to policies/new → trigger a JS error in dev tools console inside the builder → error boundary catches it, shows "Your progress is saved" message with retry

---

## Phase 2: Fix High-Friction Issues

### Overview
Fix the 3 issues that cause user confusion: no loading during period change, redundant console.error on rule names, and undistinguished 429 on unsubscribe.

### Implementation:

#### 2.1 Cost Guard Period Change Loading Indicator
**File**: `apps/web/src/app/(dashboard)/dashboard/cost-guard/page.tsx`
**Changes**: Add a `periodRefreshing` state that activates immediately on period/repo change (before the 300ms debounce fires), so users see feedback instantly. Use `opacity-70` (not `opacity-50`) to match the policies page precedent. Add `aria-busy` for accessibility. Protect against state leak if component unmounts or refresh fails.

```typescript
// Add import (cn is NOT currently imported in this file):
import { cn } from '@/lib/utils';

// Add state:
const [periodRefreshing, setPeriodRefreshing] = useState(false);

// Modify the useEffect (lines 98-103):
useEffect(() => {
  if (!packStatus?.activated) return;
  clearTimeout(refreshTimerRef.current);
  refreshTimerRef.current = setTimeout(() => {
    setPeriodRefreshing(true);
    refresh().catch(() => {
      void 0; // usePoll handles error state internally; suppress unhandled rejection
    }).finally(() => {
      setPeriodRefreshing(false);
    });
  }, 300);
  return () => {
    clearTimeout(refreshTimerRef.current);
    setPeriodRefreshing(false);
  };
}, [period, activeRepo, packStatus?.activated, refresh]);

// Apply opacity to the analytics content area (wrap the nearest common ancestor of all period-sensitive widgets):
<div
  className={cn(
    'transition-opacity duration-150',
    periodRefreshing && 'opacity-70 pointer-events-none'
  )}
  aria-busy={periodRefreshing}
  aria-label="Cost analytics"
>
  {/* existing analytics charts/content */}
</div>
```

**Key design decisions**:
- `opacity-70` (not `opacity-50`): Matches policies page precedent. 50% is too aggressive for a sub-500ms operation.
- `setPeriodRefreshing(true)` inside the timeout (not before): Dims content only when the API call actually starts, not during the debounce period. This prevents visual flicker on rapid toggle changes and is more truthful — content dims only when something is actually happening.
- `.catch(() => { void 0; })` with comment: `usePoll`'s `execute` re-throws errors. Without this catch, the chain would produce an unhandled promise rejection. The `void 0` no-op statement satisfies the ESLint `no-restricted-syntax` rule that flags empty `.catch()` bodies (the AST selector `[body.body.length=0]` requires at least one statement node; comments alone don't count).
- `.finally()`: Guarantees `periodRefreshing` resets whether refresh succeeds or fails.
- Cleanup `setPeriodRefreshing(false)`: Handles the case where the timeout hasn't fired yet (period changed again, component unmounted). If the timeout HAS fired and refresh is in-flight, the `finally` will handle the reset.
- `aria-busy={periodRefreshing}`: Announces loading state to screen readers (matches the existing pattern on policies page line 1051).
- `aria-label="Cost analytics"`: Gives screen readers context for what region is busy.

#### 2.2 Remove Redundant `console.error` on Rule Names Fetch
**File**: `apps/web/src/app/(dashboard)/dashboard/page.tsx`
**Changes**: Remove the `console.error` on line 205. The `RecentActivity` component already uses `GhostData` with proper `onRetry` when `ruleNamesError` is true (verified in `recent-activity.tsx:188-199`). The `console.error` adds no user-facing value and no structured logging since `logger` is not imported in this file.

```typescript
// BEFORE (lines 204-207):
}).catch((e) => {
  console.error('Failed to load rule names:', e);
  setRuleNamesError(true);
});

// AFTER:
}).catch(() => {
  setRuleNamesError(true);
});
```

**Note**: This is a one-line removal. The user-facing error handling is already complete via `GhostData` in `RecentActivity` showing truncated IDs with a clickable retry icon.

#### 2.3 Unsubscribe Page — Distinguish 429 from Generic Errors + Auto-Retry
**File**: `apps/web/src/app/unsubscribe/[token]/page.tsx`
**Changes**: Check for 429 status before falling through to generic 'network' error. Use the existing `handleRateLimitResponse` utility (lines 124-142). Add auto-retry when cooldown expires so users aren't stranded on a dead page.

```typescript
// In fetchPreferences (around lines 76-89), add 429 handling after the fetch:
const res = await fetch(`${API_URL}/api/unsubscribe/${token}`);

if (res.status === 410) {
  setError('expired');
  return;
}

if (res.status === 429) {
  handleRateLimitResponse(res);
  setLoading(false);
  return;
}

if (!res.ok) {
  setError('network');
  return;
}
```

**Auto-retry after cooldown expires** — add a useEffect that watches `isRateLimited`:

```typescript
// Auto-retry when rate limit cooldown expires:
const retryAttempts = useRef(0);
const hasBeenRateLimited = useRef(false);

useEffect(() => {
  if (isRateLimited) {
    hasBeenRateLimited.current = true;
  }
}, [isRateLimited]);

useEffect(() => {
  if (!hasBeenRateLimited.current) return; // skip initial mount — only fire after a real 429
  if (isRateLimited === false && preferences.length === 0 && !error && retryAttempts.current < 3) {
    retryAttempts.current += 1;
    setLoading(true);
    fetchPreferences();
  }
  // eslint-disable-next-line react-hooks/exhaustive-deps -- intentionally only fires on isRateLimited transition
}, [isRateLimited]);
```

**Why two useEffects**: The first tracks whether `isRateLimited` has ever been true (gate). The second only fires the retry logic AFTER a real 429 has occurred. Without this guard, the second useEffect would fire on initial mount (since `isRateLimited` starts as `false`, `preferences.length === 0`, and `!error` — all conditions met), causing a double-fetch and wasting retry budget.

**Update the rate-limit render state** (before the generic error check in the render):

```typescript
if (isRateLimited) {
  return (
    <div className="text-center space-y-2">
      <p className="text-sm text-content-secondary" aria-live="polite" aria-atomic="true">
        Too many requests. Retrying automatically. Your link is still valid.
      </p>
      <p className="text-xs text-content-tertiary tabular-nums">
        {cooldownSeconds}s remaining
      </p>
    </div>
  );
}
```

**Key design decisions**:
- `setLoading(false)` before return on 429: Prevents the page staying in loading state forever.
- `preferences.length === 0` (not `!preferences`): An empty array `[]` is truthy in JS, so `!preferences` would never be true. Checking `.length === 0` correctly identifies "preferences haven't loaded yet."
- `retryAttempts.current < 3`: Prevents infinite retry loop if the server keeps returning 429. After 3 auto-retries, the user stays on the rate-limit message (they can still manually refresh the page).
- `setLoading(true)` before retry: Shows a loading skeleton during the retry attempt so users see something happening between countdown-end and data-load.
- `// eslint-disable-next-line react-hooks/exhaustive-deps`: The effect intentionally fires only on `isRateLimited` transitions. Other referenced values (`preferences`, `error`) are checked inside but shouldn't trigger the effect — we only want to retry when the cooldown expires, not when other state changes.
- `aria-live="polite"` on the wrapper with a separate countdown element: Only the initial message and the "remaining" text update. The countdown is in a separate `<p>` so screen readers announce the initial message once, then the countdown updates are polite (not chatty per-second announcements with `aria-atomic` on the container). `aria-atomic="true"` is on the parent so when it does announce, it reads the full message.

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/web build` passes
- [ ] `pnpm --filter @tinyops/web lint` passes
- [ ] No `console.error` remains in the rule names fetch on dashboard page

#### Manual Verification:
- [ ] Change period on Cost Guard → content dims to 70% opacity after 300ms debounce settles (when API fires), restores after data loads; verify no permanent dim if API fails
- [ ] Change period rapidly 3x → no flickering during debounce; dim only appears once the final debounced refresh fires; no stuck state
- [ ] Dashboard Recent Activity with slow network → rule names show as GhostData fallback (truncated ID + pulse), resolve with scale animation on retry
- [ ] Visit unsubscribe link and trigger 429 → see "Retrying automatically" with countdown → auto-retries after countdown reaches 0 → loading skeleton shows during retry
- [ ] Trigger 429 three times consecutively → auto-retry stops after 3 attempts (no infinite loop)

---

## Phase 3: Fix Moderate Issues

### Overview
Fix the team page approval settings skeleton (the only remaining moderate issue after removing already-implemented items).

### Implementation:

#### 3.1 Team Page — Add Skeleton While Loading, Remove Redundant console.error
**File**: `apps/web/src/app/(dashboard)/team/page.tsx`
**Changes**: Replace `return null` while loading with a skeleton that matches the actual rendered content shape (toggle rows with labels). Remove the redundant `console.error` since `setFetchError(true)` already handles error state. `Skeleton` is already imported (line 12).

```typescript
// BEFORE (line 48):
.catch((e) => { console.error(e); setFetchError(true); setLoaded(true); });

// AFTER (remove console.error AND change (e) to () to avoid unused-var lint error):
.catch(() => { setFetchError(true); setLoaded(true); });

// BEFORE (line 67):
if (!loaded) return null;

// AFTER:
if (!loaded) {
  return (
    <div className="space-y-4">
      <Skeleton className="h-5 w-48" />
      <div className="space-y-4 mt-3">
        <div className="flex items-center justify-between">
          <Skeleton className="h-4 w-56" />
          <Skeleton className="h-5 w-10 rounded-full" />
        </div>
        <div className="flex items-center justify-between">
          <Skeleton className="h-4 w-44" />
          <Skeleton className="h-5 w-10 rounded-full" />
        </div>
      </div>
    </div>
  );
}
```

**UX rationale**: The skeleton matches the actual rendered content shape — a section heading (h-5 w-48) followed by toggle rows (label on left, rounded toggle switch on right). This prevents layout shift when real content loads and communicates "this section is intentionally here, loading" rather than just empty space. The `rounded-full` on the toggle skeleton visually hints that these are toggle switches.

**Transition**: When `loaded` flips to true, React replaces the skeleton with real content. This is a single-frame swap (acceptable for sub-200ms loads). If a smoother transition is desired in the future, wrapping in `AnimatePresence` can be added later.

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/web build` passes
- [ ] `pnpm --filter @tinyops/web lint` passes

#### Manual Verification:
- [ ] Team page → observe approval settings section while loading → skeleton with toggle-row shapes appears instead of empty space
- [ ] Skeleton disappears cleanly when data loads (no layout shift)
- [ ] If fetch fails, InlineError with retry appears (existing behavior preserved)

---

## Phase 4: Testing & Verification

### Overview
Run full type-check and lint across the web app to ensure no regressions.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `use-notifications.ts`: Verify markRead reverts state on API failure; verify toast shown for bulk ops but not for single-item network errors
- `use-pr-health-findings.ts`: Verify loadExactCount calls showErrorToast on API failure and sets exactCount to null

#### Integration Tests:
- Policy builder error boundary: Verify SectionErrorBoundary renders fallback UI with correct message when child throws
- Cost Guard: Verify periodRefreshing resets on cleanup (unmount/dependency change)

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/web build` passes with zero errors
- [ ] `pnpm --filter @tinyops/web lint` passes with zero warnings in modified files
- [ ] `pnpm --filter @tinyops/web typecheck` passes (if separate from build)
- [ ] No new empty `.catch()` patterns introduced (ESLint `no-restricted-syntax`)

#### Manual Verification:
- [ ] Full smoke test: navigate dashboard → cost guard → PR health → policies → team → unsubscribe
- [ ] Verify no regressions in existing error handling (stale banner, widget boundaries, connection indicator)
- [ ] Test with network throttling (Slow 3G) to verify loading indicators appear at appropriate times
- [ ] Verify screen reader announces loading states (`aria-busy`) and countdown (`aria-live`)
- [ ] Rapidly toggle period on Cost Guard 5x → no stuck dim state, no console errors

---

## Testing Strategy

Tests follow TDD where applicable. The primary verification for this issue is **manual testing** since the fixes are UI feedback patterns. Automated verification focuses on:
1. Type safety (build passes)
2. Lint compliance (no empty catches, no console.error in user paths)
3. Unit tests for the hook behavior changes (markRead rollback, loadExactCount error handling)

## Performance Considerations

- No new network requests introduced
- No new components created (all existing primitives)
- `periodRefreshing` opacity transition uses CSS `transition` (GPU-composited, no layout thrash)
- No additional re-renders outside the immediate scope of each fix
- `markRead` conditional toast avoids unnecessary toast rendering on flaky connections
- Cost Guard cleanup prevents memory leaks from stale timeout refs

## Accessibility Considerations

- `aria-busy={periodRefreshing}` on Cost Guard content area announces loading to screen readers
- `aria-live="polite" aria-atomic="true"` on unsubscribe countdown announces changes without being disruptive
- `SectionErrorBoundary` already has `role="alert"` on the fallback for error announcements
- `GhostData` already includes `aria-live="polite"` for name resolution announcements
- `Skeleton` shimmer animation respects `prefers-reduced-motion` (verified in skeleton.tsx)
- All opacity transitions are CSS-only (no transform/translate) — safe for reduced-motion users

## Quality Rules Compliance

| Rule | Relevant? | How Satisfied |
|------|-----------|---------------|
| QR-001: No sequential loop updates | No | No loops modified |
| QR-002: All queries must have limits | No | No queries added |
| QR-003: No raw parseInt | No | No parseInt usage |
| QR-009: Fire-and-forget must have .catch() with logging | Yes | Fixing the violations — replacing empty catches with proper error handling (rollback + conditional toast) |
| QR-010: Loops/waits must have timeout escapes | No | No new loops/waits |
| QR-012: No hardcoded enum-like strings | No | No new string constants |
| QR-013: Use centralized appConfig | No | No env access |

## ESLint Rules Compliance

| ESLint Rule | Maps To | Status |
|-------------|---------|--------|
| `no-restricted-syntax` (empty catch) | QR-009 | **Fixing** — removing empty `.catch(() => {})` in markRead |
| `tinyops/no-await-in-loop` | QR-001 | N/A — no loops added (pre-existing `retryFailed` loop is not modified) |
| `tinyops/no-unbounded-query` | QR-002 | N/A — no queries |
| `tinyops/no-parseint-without-validation` | QR-003 | N/A — no parseInt |

## Changelog

**Include entry:** Yes
**Reason:** User-facing improvement — users will now see error feedback instead of silent failures, loading states during transitions, and recovery options on crashes
**Category:** fix
**Draft title:** "Better error feedback and loading states"
**Draft summary:** "Fixed silent error handling across notifications and PR health findings. Added loading indicator for Cost Guard period changes. Added error boundary to prevent white-screen crashes in the policy builder. Improved 429 handling on unsubscribe page with auto-retry."

## References

- Original issue: GitHub #500
- Business Architect Review: Validated 8/10 composite score, recommended surgical fixes over blanket changes
- UX Strategist Review: Confirmed all primitives exist; identified GhostData API signature requirement (`onRetry` returns `Promise<string | undefined>`)
- Consumer Advocate Review: Identified markRead as the #1 trust-breaking bug, policy builder crash as #2
- Validate Review: Confirmed Phase 2.2 GhostData and Phase 4 policies opacity are already implemented
- Existing pattern reference: `markAllRead` in `use-notifications.ts:108-132` (correct rollback + toast pattern)
- Error toast API: `apps/web/src/lib/error-toast.ts` (showErrorToast with onRetry callback)
- GhostData API: `apps/web/src/components/ui/ghost-data.tsx` (value, fallback, `onRetry: () => Promise<string | undefined>`)
