## AI Context Summary

- **Purpose**: Fix 10 UX gaps — missing feedback, broken layouts, and stale states across the dashboard
- **Use When**: Implementing fixes for issue #445
- **Key Components**: Cost Guard page, Dashboard page, PR Health settings, Cost Guard settings, transfer-undo page, unsubscribe confirm page, notification-preferences component, use-notifications hook, organization-tab, StickyActionBar (new)
- **Critical Dependencies**: `useSidebar()` context, `apiClient.getPackNotificationPreferences()`, `use-notifications.ts` hook
- **Common Patterns**: Sidebar-aware positioning (deploy-safety reference), optimistic rollback with full state snapshot, polling cleanup with AbortController
- **Related Files**: `apps/web/src/app/(dashboard)/dashboard/deploy-safety/settings/page.tsx` (reference pattern)

# Fix UX Gaps: Missing Feedback, Broken Layouts, Stale States

## Skills To Be Used

- **manage-tests**: Use when implementing test files for Phase 4 (polling cleanup) and Phase 5 (optimistic rollback)

## Overview

Issue #445 identifies 10 UX bugs across the TinyOps dashboard that collectively erode user trust. These range from misleading data (hardcoded alert threshold), broken navigation flows (redirect loops, 404s), to visual glitches (save bars misaligned on sidebar collapse) and stale state (notification preferences never fetched).

The fixes are organized into 4 phases by priority:
- **Phase 1 (P0)**: Trust-critical one-line fixes — hardcoded threshold, loading logic, wrong redirect
- **Phase 2 (P1)**: Broken flows — auth-unaware CTA, notification prefs never fetched, incomplete optimistic rollback
- **Phase 3 (P2)**: Layout & polish — extract StickyActionBar component, sidebar-aware save bars
- **Phase 4 (P2)**: Reliability — polling cleanup, slug validation feedback

## Current State Analysis

### Key Discoveries:
- `apps/web/src/app/(dashboard)/dashboard/deploy-safety/settings/page.tsx:51,677` — already uses `useSidebar()` + `cn()` + `role="region"` + `aria-label` for sidebar-responsive save bar positioning. This is the proven pattern to replicate.
- `apps/web/src/lib/api-client.ts:537` — `getPackNotificationPreferences(packId)` exists but is never called from settings pages.
- `apps/web/src/hooks/use-notifications.ts:123-134` — `undoMarkAllRead()` already has the correct rollback pattern (restores both `notifications` and `unreadCount`). The `catch` block in `markAllRead` just needs to use the same logic.
- `apps/web/src/app/(dashboard)/dashboard/page.tsx:128` — `const loading = summaryLoading && analyticsLoading && heartbeatLoading` — AND logic means loading=false when ANY resolves.
- `apps/web/src/app/(dashboard)/dashboard/cost-guard/page.tsx:228` — `const alertThreshold = 10` is a magic number. Threshold data lives in rule `conditionConfig.value`, accessible via `apiClient.getPackRules(COST_GUARD_PACK_ID)`. The `PackAnalytics` type has no `alertThreshold` field.
- `apps/web/src/app/transfer-undo/page.tsx:287` — uses `router.push('/settings?tab=danger')` WITHOUT login redirect prefix. Bug confirmed. The success state at line 99 correctly checks session first.
- `apps/web/src/app/unsubscribe/[token]/confirm/page.tsx:369` — uses `/login?redirect=/app/settings/notifications` but the correct route is `/settings?tab=notifications`.
- `apps/web/src/components/dashboard/notification-preferences.tsx:48` — uses `useState(currentPreferences)` which only captures initial value on mount. Prop changes after mount do NOT propagate to internal state. Must conditionally render or use `key` prop to force remount.
- `apps/web/src/app/(auth)/login/_components/login-form.tsx:26` and `middleware.ts:31` — login reads `callbackUrl` param, NOT `redirect`. All redirect links must use `?callbackUrl=` with `encodeURIComponent` for nested query params.

## What We're NOT Doing

- Creating a route constants file (`lib/routes.ts`) — useful but scope creep for this issue
- Refactoring the entire polling infrastructure into a shared `usePollUntil` hook — we'll fix the specific leak
- Adding per-widget skeleton loading states — the `||` fix is sufficient for now; if one source is persistently slow we'll revisit
- Extracting `NotificationPreferences` into a self-fetching component — parent will fetch and pass props
- Migrating organization-tab's `sticky` save bar to `StickyActionBar` — it uses `sticky` (scroll-relative) not `fixed` (viewport-relative), a different positioning model. Candidate for adoption in a subsequent pass after this issue is resolved
- Adding Cmd+S keyboard shortcuts to PR Health / Cost Guard settings — deploy-safety and org-tab already have them; these pages can adopt in a follow-up once the StickyActionBar pattern is stable
- Fixing the 5+ pre-existing broken `?redirect=` links on the parent unsubscribe page (`/unsubscribe/[token]/page.tsx`) — they all use the wrong parameter name. File as a follow-up issue.

---

## Phase 1: Trust-Critical Fixes (P0)

### Overview
Three fixes that address the most damaging UX issues: misleading data, brief zero-flash on load, and a 404 redirect. All are near-trivial code changes with massive trust impact.

### Implementation:

#### 1.1 Fix Hardcoded Alert Threshold
**File**: `apps/web/src/app/(dashboard)/dashboard/cost-guard/page.tsx`
**Line**: ~228

The `alertThreshold` is hardcoded to `10`. The budget bar visualization uses this to calculate fill percentage, misleading users about their actual configured thresholds.

**Data source**: The threshold is stored per-rule in `rules.conditionConfig.value`. The API method `apiClient.getPackRules(COST_GUARD_PACK_ID)` returns rule objects with their configured thresholds. The default threshold for the Vercel Budget Alert rule is `50` (from `packages/shared/src/constants/cost-guard-pack.ts`). The settings page already fetches rules — the main page needs to do the same.

**Add state and fetch** (near other state declarations):
```typescript
const [configuredThreshold, setConfiguredThreshold] = useState<number | null>(null);
const [thresholdLoading, setThresholdLoading] = useState(true);

useEffect(() => {
  apiClient.getPackRules(COST_GUARD_PACK_ID)
    .then((rules) => {
      const budgetRule = (rules as Array<{ name: string; conditionConfig?: { value?: number } }>)
        .find(r => r.name === COST_GUARD_RULES.vercelBudgetAlert.name);
      if (budgetRule?.conditionConfig?.value) {
        setConfiguredThreshold(budgetRule.conditionConfig.value);
      }
    })
    .catch(() => {})
    .finally(() => setThresholdLoading(false));
}, []);
```

Note: Uses `COST_GUARD_RULES.vercelBudgetAlert.name` (from `@tinyops/shared`) instead of a hardcoded string literal, per QR-012.

**Replace the hardcoded line and the `percentUsed` calculation:**
```typescript
// Current:
const alertThreshold = 10;
const percentUsed = alertThreshold > 0 ? alertCount / alertThreshold : 0;

// Replace with:
const alertThreshold = configuredThreshold;
const percentUsed = alertThreshold !== null && alertThreshold > 0 ? alertCount / alertThreshold : 0;
```

The null check prevents a TypeScript error from comparing `null > 0`. When `alertThreshold` is null, `percentUsed` is 0 and the conditional render below shows the "not configured" state instead of the bar.

**Update the budget bar rendering** to handle loading, unconfigured, and configured states:
```tsx
{thresholdLoading ? (
  <Skeleton className="h-8 w-full" />
) : alertThreshold === null ? (
  <div className="text-xs text-content-tertiary">
    No budget threshold configured.{' '}
    <Link href="/dashboard/cost-guard/settings" className="text-accent hover:underline">
      Configure in settings
    </Link>
  </div>
) : (
  // existing budget bar JSX using alertThreshold (now guaranteed number)
)}
```

This ensures:
- **Loading**: Skeleton placeholder while rules fetch resolves (~200-500ms) — prevents flash of "not configured" for users who DO have a threshold
- **Not configured**: Clear guidance with link to settings when fetch completes with no threshold
- **Configured**: Budget bar renders with the user's actual threshold
- The hardcoded `10` fallback is eliminated entirely

#### 1.2 Fix Dashboard Loading Condition
**File**: `apps/web/src/app/(dashboard)/dashboard/page.tsx`
**Line**: ~128

**Current code:**
```typescript
const loading = summaryLoading && analyticsLoading && heartbeatLoading;
```

**Replace with:**
```typescript
const loading = summaryLoading || analyticsLoading || heartbeatLoading;
```

This ensures the loading skeleton stays visible until ALL three data sources have resolved. Users will never see zeros from partially-loaded state.

**Safeguard against indefinite loading**: The `usePoll` hook already has built-in error handling and will resolve `loading` to `false` on fetch failure. However, if one source (e.g., heartbeat) is slow on a degraded connection, the skeleton stays indefinitely. Since all three hooks use `usePoll` with a 60s interval and the initial fetch has a standard timeout (~10s via fetch defaults), this is acceptable — the user will see the skeleton for at most ~10s before the slowest source either resolves or errors. If we find this is a problem in practice, we can add per-widget skeletons in a follow-up.

#### 1.3 Fix Unsubscribe Confirm Redirect Path
**File**: `apps/web/src/app/unsubscribe/[token]/confirm/page.tsx`
**Line**: ~369

**Current code:**
```typescript
href="/login?redirect=/app/settings/notifications"
```

**Replace with:**
```typescript
href={`/login?callbackUrl=${encodeURIComponent('/settings?tab=notifications')}`}
```

Two bugs fixed:
1. The path `/app/settings/notifications` does not exist — the correct route is `/settings?tab=notifications`
2. The login page reads `callbackUrl` (not `redirect`) — see `login-form.tsx:26` and `middleware.ts:31`. Using `?redirect=` is silently ignored and users land on `/dashboard` after login.

The `encodeURIComponent` is needed because the nested `?tab=` would otherwise be parsed as a query parameter of the login page itself.

**Verification required during implementation**: Confirm that the settings page reads `?tab=notifications` from the URL and switches to the notifications tab on load.

**Note**: The parent unsubscribe page (`/unsubscribe/[token]/page.tsx`) has 5+ links using the incorrect `?redirect=` parameter. Those are pre-existing bugs outside the scope of this issue — file as a follow-up.

### Tests (write alongside implementation — TDD):

#### Manual Verification:
- [ ] Cost Guard dashboard shows threshold matching user's configured rules, not always "10"
- [ ] Main dashboard shows loading skeleton until ALL three data sources resolve (no brief zeros)
- [ ] Expired unsubscribe token → click "Go to settings" → login → lands on notifications tab (not 404)

### Success Criteria:

#### Automated Verification:
- [ ] TypeScript compiles without errors (`pnpm --filter @tinyops/web build`)
- [ ] No lint errors introduced

#### Manual Verification:
- [ ] Budget bar percentage reflects actual user threshold
- [ ] Dashboard never flashes "0" protection score during load
- [ ] Unsubscribe expired state link resolves to correct page after auth

---

## Phase 2: Broken Flow Fixes (P1)

### Overview
Three fixes that address broken user flows: auth-unaware routing, notification preferences that never load saved state, and an incomplete optimistic rollback.

### Implementation:

#### 2.1 Fix Transfer-Undo Auth-Unaware CTA
**File**: `apps/web/src/app/transfer-undo/page.tsx`
**Line**: ~287

**Verified**: Line 287 uses `router.push('/settings?tab=danger')` — it does NOT go through `/login?redirect=`. The bug is confirmed. The success state at line 99-101 correctly checks session first: authenticated users go directly, unauthenticated users see a "Sign in to manage your team" button that goes through login.

**The fix must be auth-aware** — don't blindly prefix with `/login?redirect=` because authenticated users would see an unnecessary login page.

**Current code:**
```typescript
onClick={() => router.push('/settings?tab=danger')}
```

**Replace with auth-aware routing** (matching the success state pattern):
```typescript
onClick={async () => {
  try {
    const session = await getSession();
    if (session) {
      router.push('/settings?tab=danger');
    } else {
      router.push(`/login?callbackUrl=${encodeURIComponent('/settings?tab=danger')}`);
    }
  } catch {
    router.push(`/login?callbackUrl=${encodeURIComponent('/settings?tab=danger')}`);
  }
}}
```

Key details:
- Uses `callbackUrl` (not `redirect`) — the login page reads `searchParams.get('callbackUrl')` at `login-form.tsx:26` and `middleware.ts:31`. Using `?redirect=` is silently ignored.
- `encodeURIComponent` prevents the nested `?tab=` from being parsed as a login page query param.
- `try/catch` handles the edge case where `getSession()` throws (network failure) — falls back to routing through login.
- Mirrors the page's own success-state logic at lines 99-101.

**Also fix line ~257** (rate-limited state) and **line ~203** (success state for unauthenticated users) which use the same broken `?redirect=` pattern. Replace all instances of `'/login?redirect=/settings?tab=danger'` with `` `/login?callbackUrl=${encodeURIComponent('/settings?tab=danger')}` `` in this file.

#### 2.2 Fetch Saved Notification Preferences
**Files**:
- `apps/web/src/app/(dashboard)/dashboard/pr-health/settings/page.tsx` (lines 206-220)
- `apps/web/src/app/(dashboard)/dashboard/cost-guard/settings/page.tsx` (lines 207-218)

Both pages pass hardcoded defaults to `<NotificationPreferences>`. The API endpoint `getPackNotificationPreferences(packId)` exists but is never called.

**Critical constraint**: The `NotificationPreferences` component uses `useState(currentPreferences)` on mount (line 48). React's `useState` only uses the initial value on first render — prop changes after mount will NOT propagate to internal state. We must conditionally render the component only after data is available, or it will silently show stale defaults.

**Add to each settings page** (near the top of the component, with other state/effects):

```typescript
const [notifPrefs, setNotifPrefs] = useState<{
  slackEnabled: boolean;
  slackChannel: string;
  emailEnabled: boolean;
  emailRecipients: string[];
  dashboardOnly: boolean;
  threshold: 'all' | 'warnings' | 'critical';
} | null>(null);
const [notifPrefsLoading, setNotifPrefsLoading] = useState(true);
const [notifPrefsError, setNotifPrefsError] = useState(false);

useEffect(() => {
  apiClient.getPackNotificationPreferences('pr-health') // or 'cost-guard'
    .then((prefs) => {
      if (prefs && Object.keys(prefs).length > 0) {
        setNotifPrefs(prefs as typeof notifPrefs);
      }
    })
    .catch(() => setNotifPrefsError(true))
    .finally(() => setNotifPrefsLoading(false));
}, []);
```

**Update the JSX** — conditionally render with a loading skeleton:

```tsx
{notifPrefsLoading ? (
  <div className="space-y-3 py-4">
    <Skeleton className="h-4 w-32" />
    <Skeleton className="h-10 w-full" />
    <Skeleton className="h-10 w-full" />
  </div>
) : (
  <>
    {notifPrefsError && (
      <p className="text-2xs text-content-tertiary mb-2">
        Could not load saved preferences. Showing defaults.
      </p>
    )}
    <NotificationPreferences
      key={notifPrefs ? 'loaded' : 'default'}
      packId="pr-health"
      currentPreferences={notifPrefs ?? {
        slackEnabled: false,
        slackChannel: '',
        emailEnabled: false,
        emailRecipients: [],
        dashboardOnly: true,
        threshold: 'warnings',
      }}
      onSave={async (prefs) => {
        await apiClient.updatePackNotificationPreferences('pr-health', prefs as unknown as Record<string, unknown>);
      }}
      readOnly={!canManagePacks}
    />
  </>
)}
```

Key details:
- **Skeleton while loading**: Prevents the flash-of-defaults problem (same class of bug as Phase 1.2)
- **`key` prop**: Forces React to remount the component with fresh `useState` if data arrives after initial render (belt-and-suspenders with the conditional render)
- **Error feedback**: Shows a subtle message if the fetch fails, so users know they're seeing defaults (not their saved config)
- **Conditional render**: The component only mounts after the fetch completes, ensuring `useState` captures the real data on first render

#### 2.3 Fix Incomplete Optimistic Rollback in markAllRead
**File**: `apps/web/src/hooks/use-notifications.ts`
**Lines**: 109-123

**Add import** (at top of file, alongside existing React imports):
```typescript
import { toast } from 'sonner';
```

The `catch` block restores `unreadCount` but NOT the notification items' `readAt` state, creating contradictory UI (badge says "5 unread" but all items appear read).

**Current catch block:**
```typescript
catch {
  setUnreadCount(prevCount);
}
```

**Replace with:**
```typescript
catch {
  setUnreadCount(prevCount);
  setNotifications((prev) =>
    prev.map((n) =>
      previouslyUnread.current.includes(n.id)
        ? { ...n, readAt: null }
        : n,
    ),
  );
  toast.error('Failed to mark notifications as read', {
    action: { label: 'Retry', onClick: () => markAllRead() },
  });
}
```

This mirrors the existing `undoMarkAllRead` logic (lines 123-134) which already correctly restores both states. The `previouslyUnread.current` ref is already populated before the optimistic update. The toast provides user feedback (the Stripe/Linear pattern) — without it, the silent state flip-back feels like a bug rather than a handled error.

**Edge case**: If the user individually clicks a notification during the optimistic window (between clicking "Mark all read" and the API failing), that notification would be rolled back too. This is acceptable — the window is typically <500ms, making user interaction during it extremely unlikely. If it becomes a real problem, we can filter `previouslyUnread.current` against individually-marked items, but that adds complexity for a near-impossible race.

### Tests (write alongside implementation — TDD):

#### Manual Verification:
- [ ] Transfer-undo error state "Go to Settings" button works for unauthenticated users (no redirect loop)
- [ ] PR Health settings → notification prefs show previously saved values (not always defaults)
- [ ] Cost Guard settings → notification prefs show previously saved values
- [ ] Mark all read → simulate network failure → badge count AND notification items both roll back consistently

### Success Criteria:

#### Automated Verification:
- [ ] TypeScript compiles without errors
- [ ] No lint errors introduced
- [ ] Existing tests pass

#### Manual Verification:
- [ ] Notification preferences persist across page loads
- [ ] No contradictory state on markAllRead failure
- [ ] Transfer-undo error state has working navigation

---

## Phase 3: Layout Fixes — Sidebar-Aware Save Bars (P2)

### Overview
Extract a shared `<StickyActionBar>` component and apply it to PR Health and Cost Guard settings, fixing the hardcoded `left-[240px]` that breaks when the sidebar is collapsed.

### Implementation:

#### 3.1 Create StickyActionBar Component
**File**: `apps/web/src/components/ui/sticky-action-bar.tsx` (new file)

```tsx
'use client';

import { AnimatePresence, motion } from 'framer-motion';
import { useSidebar } from '@/contexts/sidebar-context';
import { cn } from '@/lib/utils';

interface StickyActionBarProps {
  children: React.ReactNode;
  visible: boolean;
}

export function StickyActionBar({ children, visible }: StickyActionBarProps) {
  const { collapsed } = useSidebar();

  return (
    <AnimatePresence>
      {visible && (
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: 20 }}
          className={cn(
            'fixed bottom-0 right-0 border-t border-edge bg-surface-primary/95 backdrop-blur-sm px-6 py-4 flex items-center justify-between z-20',
            'transition-[left] duration-200 ease-in-out',
            collapsed ? 'lg:left-12' : 'lg:left-[240px]',
            'max-lg:left-0',
          )}
          role="region"
          aria-label="Unsaved changes"
        >
          {children}
        </motion.div>
      )}
    </AnimatePresence>
  );
}
```

Key design decisions:
- **`AnimatePresence` built-in**: The component self-manages enter/exit animations — consumers don't need to wrap it. The `visible` prop controls presence.
- **`transition-[left] duration-200`**: CSS transition ensures the bar glides smoothly when the sidebar collapses/expands (matches sidebar's own animation timing). Without this, the bar snaps while the sidebar animates.
- **`role="region"` + `aria-label`**: Accessibility attributes from the deploy-safety reference (lines 680-681). Screen readers announce the save bar as a distinct region.
- **`justify-between`**: Left-side label + right-side buttons pattern (matching deploy-safety). Consumers who need `justify-end` only can pass buttons as children without a left-side element.

This follows the proven pattern from `deploy-safety/settings/page.tsx:677` with all missing pieces filled in.

**Safety note**: All dashboard settings pages are wrapped in the `SidebarProvider` via the dashboard layout. The `useSidebar()` hook will always have context in these pages. If this component is ever used outside a SidebarProvider (unlikely given the architecture), it would crash — but that's the correct behavior (fail-fast, not fail-silent with wrong positioning).

#### 3.2 Apply to PR Health Settings
**File**: `apps/web/src/app/(dashboard)/dashboard/pr-health/settings/page.tsx`
**Line**: ~267

Replace the hardcoded save bar `<motion.div>` with `<StickyActionBar>`:

```tsx
import { StickyActionBar } from '@/components/ui/sticky-action-bar';

// Replace the existing motion.div save bar with:
<StickyActionBar visible={hasChanges}>
  <span className="text-sm text-warning font-medium" aria-live="polite">Unsaved changes</span>
  <div className="flex items-center gap-3">
    <Button variant="ghost" size="sm" onClick={handleReset}>
      Reset to Defaults
    </Button>
    <Button size="sm" onClick={handleSave} disabled={saving}>
      {saving ? 'Saving...' : 'Save Changes'}
    </Button>
  </div>
</StickyActionBar>
```

Notes:
- `text-warning font-medium` matches the deploy-safety reference (amber urgency color, not grey)
- `aria-live="polite"` ensures screen readers announce when unsaved changes appear
- `visible={hasChanges}` controls show/hide via the component's built-in `AnimatePresence`

#### 3.3 Apply to Cost Guard Settings
**File**: `apps/web/src/app/(dashboard)/dashboard/cost-guard/settings/page.tsx`
**Line**: ~261

Same replacement pattern as PR Health settings above.

#### 3.5 Add Bottom Padding to Prevent Content Occlusion
**Files**: Both PR Health and Cost Guard settings pages

The fixed-position save bar covers the bottom of the page content. Add `pb-24` (or equivalent ~6rem padding) to the main content container on each settings page so the last form field is never hidden behind the save bar, especially on mobile where the bar spans full width.

#### 3.4 Refactor Deploy Safety Settings (optional consistency win)
**File**: `apps/web/src/app/(dashboard)/dashboard/deploy-safety/settings/page.tsx`
**Line**: ~677

Replace deploy-safety's inline implementation with the shared component too, for consistency. This page already works correctly — this just centralizes the pattern.

**Note**: The shared `StickyActionBar` includes `transition-[left] duration-200` which the current deploy-safety bar does NOT have. After refactoring, deploy-safety's save bar will gain a smooth left-edge animation on sidebar toggle (previously it snapped). This is an improvement, not a regression, but should be visually QA'd.

### Tests (write alongside implementation — TDD):

#### Manual Verification:
- [ ] Collapse sidebar (Cmd+\) → navigate to PR Health settings → change a value → save bar appears aligned with content (no gap on left)
- [ ] Same test for Cost Guard settings
- [ ] Same test for Deploy Safety settings (regression check)
- [ ] Expand sidebar → save bar adjusts to match 240px sidebar width
- [ ] Mobile viewport → save bar spans full width

### Success Criteria:

#### Automated Verification:
- [ ] TypeScript compiles without errors
- [ ] No lint errors
- [ ] Component is properly exported and importable

#### Manual Verification:
- [ ] Save bar animates smoothly when sidebar toggles
- [ ] No visual overlap or gap in any sidebar state
- [ ] All three settings pages behave identically

---

## Phase 4: Reliability & Polish (P2)

### Overview
Fix the polling memory leak in PR Health and add slug validation feedback in organization settings.

### Implementation:

#### 4.1 Fix Polling Loop Cleanup on Unmount
**File**: `apps/web/src/app/(dashboard)/dashboard/pr-health/page.tsx`
**Lines**: 224-264

The `handleRefresh` function uses recursive `setTimeout(pollUntilDone, 2000)` without storing the timeout ID or checking a cancellation flag. If the user navigates away mid-scan, polling continues for up to 90 seconds.

**Add refs at the top of the component:**
```typescript
const pollTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
const pollCancelledRef = useRef(false);
```

**Add cleanup effect:**
```typescript
useEffect(() => {
  return () => {
    pollCancelledRef.current = true;
    if (pollTimeoutRef.current) {
      clearTimeout(pollTimeoutRef.current);
    }
  };
}, []);
```

**Modify handleRefresh polling loop:**
```typescript
const handleRefresh = async () => {
  if (!packStatus?.repo || refreshing) return;
  setRefreshing(true);
  setScanPartial(false);
  pollCancelledRef.current = false;
  let pollCount = 0;
  const MAX_POLLS = 45;

  try {
    await apiClient.startPrScan(packStatus.repo);

    const pollUntilDone = async () => {
      if (pollCancelledRef.current) return;
      pollCount++;

      try {
        const status = await apiClient.getPrScanStatus();
        if (pollCancelledRef.current) return;

        if (status.status === 'running' && pollCount < MAX_POLLS) {
          pollTimeoutRef.current = setTimeout(pollUntilDone, 2000);
          return;
        }

        // Fetch final results — guard state updates with cancellation check
        const [score, activeFindingsRes, snoozedRes] = await Promise.all([
          apiClient.getPrHealthScore(packStatus.repo!) as Promise<HealthScore>,
          apiClient.getPrHealthFindings(packStatus.repo!, { limit: FINDINGS_PAGE_SIZE, offset: 0 }),
          apiClient.getSnoozedFindings().catch(() => ({ data: [] as Finding[], total: 0 })),
        ]);

        // Guard: don't update state if component unmounted during the await
        if (pollCancelledRef.current) return;

        setHealthScore(score);
        setFindings(activeFindingsRes.data);
        // ... remaining state updates ...
      } catch {
        if (pollCancelledRef.current) return;
        if (pollCount < 3) {
          pollTimeoutRef.current = setTimeout(pollUntilDone, 2000);
          return;
        }
      }
      if (!pollCancelledRef.current) setRefreshing(false);
    };

    pollUntilDone();
  } catch {
    setRefreshing(false);
  }
};
```

Key changes:
- Store timeout IDs in `pollTimeoutRef` for cleanup
- Check `pollCancelledRef.current` before each iteration and after each await
- Clear timeout and set cancelled flag on unmount

**Add timeout feedback**: When `pollCount >= MAX_POLLS`, the scan timed out. Add a toast so the user knows:
```typescript
if (status.status === 'running' && pollCount >= MAX_POLLS) {
  setScanPartial(true);
  toast.info('Scan is taking longer than expected. Results may be incomplete.');
  // Fall through to setRefreshing(false) below
}
```

This prevents the confusing scenario where the spinner stops and the user sees old data with no explanation.

#### 4.2 Add Slug Validation Feedback
**File**: `apps/web/src/components/settings/organization-tab.tsx`
**Line**: ~103

The current validation at line 103 silently returns 'idle' for slugs under 3 characters. Users get no feedback about why their input isn't being validated.

**Update the existing helper text** to always mention the minimum (persistent guidance, not just on error):
```tsx
<p className="text-2xs text-content-tertiary">
  Lowercase letters, numbers, and hyphens. Minimum 3 characters.
</p>
```

**Add contextual feedback below the slug input** — use neutral color for incomplete input (not warning, since the user is still typing) and warning only for format violations:

```tsx
{slug !== initialSlug && slug.length > 0 && slug.length < 3 && (
  <p className="text-2xs text-content-tertiary mt-1">
    {3 - slug.length} more character{3 - slug.length > 1 ? 's' : ''} needed
  </p>
)}
{slug.length >= 3 && !/^[a-z0-9][a-z0-9-]*[a-z0-9]$/.test(slug) && slug !== initialSlug && (
  <p className="text-2xs text-warning mt-1">
    Must start and end with a letter or number
  </p>
)}
```

Design rationale:
- **Neutral (`text-content-tertiary`)** for character count — the user is mid-action, not in error. Warning color while typing punishes incomplete input.
- **Warning (`text-warning`)** reserved for format violations at 3+ chars — the user has met the minimum but the format is wrong, which is a real error.
- The permanent helper text "Minimum 3 characters" provides upfront guidance without dynamic messaging.
- The "available" / "taken" / "checking" states (already handled by the `slugStatus` state at 3+ chars) provide positive confirmation when valid.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- Polling cleanup: verify `clearTimeout` is called on unmount (mock timer test)
- Polling cancellation: verify no state updates after `pollCancelledRef.current = true`

#### Manual Verification:
- [ ] Start a PR scan → navigate away immediately → check network tab → no further `/scan-status` requests after navigation
- [ ] Start a scan → let it complete → no warnings in console about updating unmounted component
- [ ] Type "ab" in slug field → see "Minimum 3 characters (1 more needed)" message
- [ ] Type "a-" in slug field → see "Must start and end with a letter or number" message
- [ ] Type "abc" → validation message disappears, availability check triggers

### Success Criteria:

#### Automated Verification:
- [ ] TypeScript compiles without errors
- [ ] No lint errors
- [ ] Existing tests pass

#### Manual Verification:
- [ ] No leaked polls observed in network tab after navigation
- [ ] Slug validation provides clear, immediate feedback for all invalid states
- [ ] No React "update unmounted component" warnings in console

---

## Testing Strategy

Tests are integrated into each phase above. The primary testing approach for this issue is **manual verification** because:
- Most fixes are UI state/rendering changes that are best verified visually
- The polling cleanup can be unit-tested with timer mocks
- The optimistic rollback can be tested by simulating API failure

### Key Test Scenarios:
1. **Budget bar accuracy** — configure a threshold, verify the bar matches
2. **Dashboard load** — throttle network, verify no zero-flash
3. **Navigation flows** — expired unsubscribe → login → correct page
4. **Sidebar collapse** — toggle sidebar, verify save bar positioning
5. **Polling cleanup** — start scan, navigate away, verify cleanup
6. **markAllRead failure** — block API, verify consistent rollback

---

## Performance Considerations

- **Phase 2.2 (fetch notification prefs)**: Adds one API call per settings page load. This is acceptable — the endpoint is lightweight and the data is small.
- **Phase 4.1 (polling cleanup)**: Eliminates wasted requests (up to 45 × 2s = 90s of unnecessary polling after navigation). Net performance improvement.
- **Phase 3 (StickyActionBar)**: No performance impact — same rendering logic, just extracted.

---

## Quality Rules Compliance (REQUIRED)

| Rule | Relevant? | How Satisfied |
|------|-----------|---------------|
| QR-001: No sequential loop updates | No | No DB operations in this issue |
| QR-002: All queries must have limits | No | No new queries added |
| QR-003: No raw parseInt | No | No parseInt usage |
| QR-004: JSONB typed access | No | No JSONB columns accessed |
| QR-005: Rate limiting fail closed | No | No rate limiting changes |
| QR-009: Fire-and-forget logging | Yes | Phase 2.2 uses `.catch(() => {})` for notification pref fetch — this is acceptable because it falls back to hardcoded defaults (graceful degradation, not swallowed error). The fetch is non-critical UI enrichment. |
| QR-010: Loops/waits must have timeouts | Yes | Phase 4.1 — existing `MAX_POLLS = 45` provides timeout. We add cancellation on unmount but the timeout escape already exists. |
| QR-012: No hardcoded string literals | Yes | Phase 1.1 removes hardcoded `10`. Phase 1.3 fixes hardcoded wrong path. |
| QR-013: Centralized config | No | No process.env access |

---

## ESLint Rules Compliance (REQUIRED)

| ESLint Rule | Maps To | Impact on This PR |
|-------------|---------|-------------------|
| `tinyops/no-await-in-loop` | QR-001/QR-015 | N/A — no loops with await |
| `tinyops/no-unbounded-query` | QR-002 | N/A — no new DB queries |
| `tinyops/no-parseint-without-validation` | QR-003 | N/A — no parseInt |
| `tinyops/no-new-map-without-bounded` | QR-005/QR-010 | N/A — no new Maps |
| `no-restricted-syntax` (process.env) | QR-013 | N/A — no process.env |
| `no-restricted-syntax` (empty catch) | QR-009 | Phase 2.2 has `.catch(() => {})` — this is in the frontend (not `apps/api`), so the ESLint rule doesn't apply. If it did, we'd add a comment explaining the graceful degradation. |

---

## Changelog

**Include entry:** Yes
**Reason:** These are user-facing bug fixes that improve reliability and trust — users would have noticed the broken behavior.
**Category:** fix
**Draft title:** "Fix dashboard UX issues: broken layouts, stale states, and missing feedback"
**Draft summary:** "Resolved 10 UX gaps including misleading budget thresholds, save bars breaking on sidebar collapse, notification preferences not persisting, and broken redirect flows."

---

## Migration Notes

No database migrations required. All fixes are frontend-only.

---

## References

- Original issue: GitHub #445
- Reference pattern (sidebar-aware save bar): `apps/web/src/app/(dashboard)/dashboard/deploy-safety/settings/page.tsx:51,677`
- API endpoint for notification prefs: `apps/web/src/lib/api-client.ts:537-540`
- Existing undoMarkAllRead pattern: `apps/web/src/hooks/use-notifications.ts:123-134`
- Business Architect Review: P0 items = trust-critical, total scope ~2-3 days
- Consumer Advocate Review: Trust score 4/10 pre-fix, broken data accuracy + settings persistence
- UX Strategist Review: Linear/Vercel/Stripe patterns for save bars, loading, optimistic updates
