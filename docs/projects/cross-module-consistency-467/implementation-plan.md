## AI Context Summary

- **Purpose**: Unify divergent error handling, polling, and storage patterns across the frontend into consistent, trustworthy utilities
- **Use When**: Implementing cross-module consistency fixes for issue #467
- **Key Components**: `safeStorage` utility, `usePoll` adoption, `<InlineError>` standardization, settings save echo pattern, QR-009 logging compliance, freshness indicators
- **Critical Dependencies**: Existing `usePoll` hook, existing `InlineError` component, existing `showErrorToast` utility, deploy-safety settings save pattern
- **Common Patterns**: Try-catch with fallback, server-echo verification, polling with staleness tracking, inline error with retry
- **Related Files**: `apps/web/src/hooks/use-poll.ts`, `apps/web/src/components/ui/inline-error.tsx`, `apps/web/src/lib/error-toast.ts`

# Cross-Module Consistency: Error Handling, Polling, and Storage Patterns

**Issue**: #467
**Priority**: High (trust infrastructure for a monitoring product)
**Estimated effort**: 2-3 days

## Skills To Be Used

- **manage-tests**: Use in Phases 1, 4, 5, and 6 for unit tests on `safeStorage`, `usePollingInterval`, `logger`, and `FreshnessIndicator`

## Overview

Frontend modules handle error display, polling, and localStorage access with divergent patterns. This creates unpredictable behavior for users and maintenance burden for developers. A DevOps monitoring tool must communicate its own health as reliably as it monitors others'.

This plan establishes four canonical patterns, migrates all existing divergent implementations, and adds freshness signals so users always know whether they're looking at current data.

## Current State Analysis

### Key Discoveries:

- **`usePoll` hook already exists** (`apps/web/src/hooks/use-poll.ts:1-104`) with exponential backoff, `isStale`/`isWarning` states, and `lastSuccessAt` tracking — but `use-notifications.ts` doesn't use it
- **`InlineError` component exists** (`apps/web/src/components/ui/inline-error.tsx:1-74`) with compact/expanded modes and retry — but dashboard widgets don't consistently use it
- **`WidgetErrorBoundary` exists** (`apps/web/src/components/ui/widget-error-boundary.tsx:1-49`) — catches render crashes but not async data fetch failures
- **Deploy-safety settings** (`apps/web/src/app/(dashboard)/dashboard/deploy-safety/settings/page.tsx:200-248`) has server-echo verification — PR Health and Cost Guard don't
- **Multiple localStorage wrappers exist** (`scan-snapshot.ts`, `onboarding-persistence.ts`, `webhook-delivery-cache.ts`) — each reimplements try-catch in isolation. No shared utility.
- **`use-notifications.ts` lines 149-186** runs two separate `setInterval` loops with identical cleanup patterns instead of using `usePoll`
- **QR-009 violations**: `error-toast.ts:60`, `team/page.tsx:154-161`, `use-notifications.ts:61-63,179-181` all swallow errors without error-level logging

### Patterns to Standardize:

| Concern | Good Pattern (exists) | Bad Pattern (to fix) |
|---------|----------------------|---------------------|
| Widget data fetch failure | `integration-health-widget.tsx` (sets error state + retry) | `webhook-health-widget` (relies only on `usePoll.error`) |
| Polling | `usePoll` hook with staleness tracking | Manual `setInterval` in `use-notifications.ts` |
| localStorage access | `protection-score.tsx` (try-catch + silent fallback) | `dashboard/page.tsx:72`, `analytics/page.tsx:37` (no try-catch) |
| Settings save | Deploy-safety (atomic + server-echo) | PR Health, Cost Guard (sequential, no echo) |
| Fire-and-forget | Never existed properly | Empty `.catch(() => {})` everywhere |

## What We're NOT Doing

- **Backend changes** — This is frontend-only consistency work
- **New API endpoints** — We use existing response shapes for server-echo
- **Redesigning the settings UI** — Layout stays the same; we add confirmation feedback
- **Adding `usePoll` to non-polling pages** — Only converting existing manual polling
- **Full error boundary overhaul** — `WidgetErrorBoundary` stays for render crashes; we fix async fetch errors

## Implementation Approach

Build shared utilities first (bottom-up), then migrate consumers. Each phase is independently shippable but the full set is required for consistency.

---

## Phase 1: `safeStorage` Utility

### Overview
Extract localStorage/sessionStorage access into a shared utility that wraps all operations in try-catch with in-memory fallback. Users never see storage errors — features degrade gracefully to session-only.

### Implementation:

#### 1. Create `safeStorage` utility
**File**: `apps/web/src/lib/safe-storage.ts` (new)
**Changes**: Create shared utility

```typescript
const memoryFallback = new Map<string, string>();

function createSafeStorage(getStorage: () => Storage) {
  let available: boolean | null = null;

  function checkAvailable(): boolean {
    if (available !== null) return available;
    try {
      const storage = getStorage();
      const key = '__tinyops_test__';
      storage.setItem(key, '1');
      storage.removeItem(key);
      available = true;
    } catch {
      available = false;
    }
    return available;
  }

  return {
    getItem(key: string): string | null {
      if (checkAvailable()) {
        try { return getStorage().getItem(key); }
        catch { /* fall through to memory */ }
      }
      return memoryFallback.get(key) ?? null;
    },

    setItem(key: string, value: string): void {
      memoryFallback.set(key, value);
      if (checkAvailable()) {
        try { getStorage().setItem(key, value); }
        catch {
          // Quota exceeded — mark unavailable so future writes skip
          available = false;
        }
      }
    },

    removeItem(key: string): void {
      memoryFallback.delete(key);
      if (checkAvailable()) {
        try { getStorage().removeItem(key); }
        catch { /* noop */ }
      }
    },
  };
}

export const safeLocalStorage = createSafeStorage(() => localStorage);
export const safeSessionStorage = createSafeStorage(() => sessionStorage);
```

**Performance note**: `checkAvailable()` probes storage once per page lifecycle and caches the result. If `setItem` throws `QuotaExceededError`, it flips `available = false` so subsequent calls go directly to the in-memory fallback without retrying storage.

#### 2. Migrate dashboard page
**File**: `apps/web/src/app/(dashboard)/dashboard/page.tsx`
**Changes**: Replace raw `localStorage.setItem` at line 72 with `safeLocalStorage.setItem`. Replace raw `localStorage.getItem` in `useState` initializer with `safeLocalStorage.getItem`.

#### 3. Migrate analytics page
**File**: `apps/web/src/app/(dashboard)/dashboard/analytics/page.tsx`
**Changes**: Replace raw `localStorage.getItem` at line 31-32 with `safeLocalStorage.getItem`.

#### 4. Migrate protection-score (simplify)
**File**: `apps/web/src/components/dashboard/protection-score.tsx`
**Changes**: Replace inline try-catch blocks at lines 79-83, 86-106, 154-161 with `safeLocalStorage.getItem`/`safeLocalStorage.setItem` calls. Remove verbose try-catch wrappers — the utility handles it.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `apps/web/src/lib/__tests__/safe-storage.test.ts`:
  - `safeLocalStorage.setItem` stores and retrieves values
  - Returns `null` for missing keys
  - Falls back to memory when `localStorage` throws (mock `localStorage.setItem` to throw `QuotaExceededError`)
  - Falls back to memory when `localStorage` is unavailable (mock `window.localStorage` getter to throw)
  - `removeItem` removes from both real storage and fallback
  - Memory fallback persists across get/set within same session

### Success Criteria:

#### Automated Verification:
- [ ] `safe-storage.test.ts` passes (6+ test cases)
- [ ] TypeScript compiles without errors
- [ ] No raw `localStorage.setItem`/`getItem` calls remain in `dashboard/page.tsx`, `analytics/page.tsx`, or `protection-score.tsx`

#### Manual Verification:
- [ ] Open dashboard in Safari Private Browsing — period selector works for the session
- [ ] Fill localStorage quota (devtools) — period change still works for current session
- [ ] Normal browsing — period persists across page reloads

---

## Phase 2: Settings Save with Server-Echo Verification

### Overview
Apply the deploy-safety atomic save pattern to PR Health and Cost Guard settings. After save, compare sent values against server response to confirm persistence. Add `useNavigationGuard` where missing.

### Implementation:

#### 1. Refactor PR Health settings save
**File**: `apps/web/src/app/(dashboard)/dashboard/pr-health/settings/page.tsx`
**Changes**: Replace sequential save (lines 111-135) with batch save + server-echo pattern:

```typescript
const handleSave = async () => {
  setSaving(true);
  try {
    const toSave = ruleStates.filter(
      (r) => r.status === 'live' && r.ruleId && r.threshold !== null && r.threshold !== r.defaultThreshold,
    );

    const results = await Promise.allSettled(
      toSave.map((rule) => apiClient.updateRuleThreshold(rule.ruleId!, rule.threshold!))
    );

    const failures = results.filter((r) => r.status === 'rejected');

    if (failures.length > 0 && failures.length < toSave.length) {
      toast.warning(`${toSave.length - failures.length} threshold(s) saved, ${failures.length} failed. Reloading...`);
      try { await loadSettings(); } catch { /* best-effort */ }
    } else if (failures.length === toSave.length) {
      showErrorToast(failures[0].reason, { onRetry: handleSave });
    } else {
      // Server-echo: reload to verify
      await loadSettings();
      setHasChanges(false);
      toast.success('Thresholds saved', { description: `${toSave.length} rule${toSave.length !== 1 ? 's' : ''} verified` });
    }
  } catch (e) {
    showErrorToast(e, { onRetry: handleSave });
  } finally {
    setSaving(false);
  }
};
```

Also add `useNavigationGuard` import and usage if not already present:
```typescript
import { useNavigationGuard } from '@/hooks/use-navigation-guard';
// Inside component:
useNavigationGuard(hasChanges && !saving);
```

#### 2. Refactor Cost Guard settings save
**File**: `apps/web/src/app/(dashboard)/dashboard/cost-guard/settings/page.tsx`
**Changes**: Same pattern as PR Health — replace sequential loop with `Promise.allSettled`, add server-echo verification via reload, add `useNavigationGuard` if missing.

#### 3. Add Cmd+S keyboard shortcut to PR Health settings
**File**: `apps/web/src/app/(dashboard)/dashboard/pr-health/settings/page.tsx`
**Changes**: Add keyboard shortcut matching deploy-safety pattern:

```typescript
useEffect(() => {
  const handler = (e: KeyboardEvent) => {
    if ((e.metaKey || e.ctrlKey) && e.key === 's') {
      e.preventDefault();
      if (hasChanges && !saving) handleSave();
    }
  };
  window.addEventListener('keydown', handler);
  return () => window.removeEventListener('keydown', handler);
}, [hasChanges, saving, handleSave]);
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- PR Health save: verify `Promise.allSettled` is used (not sequential await in loop)
- Partial failure shows warning toast
- Full success triggers reload (server-echo) and shows success toast
- Navigation guard blocks when `hasChanges` is true

### Success Criteria:

#### Automated Verification:
- [ ] TypeScript compiles without errors
- [ ] No `for...of` + `await` pattern in PR Health or Cost Guard save handlers
- [ ] `useNavigationGuard` is called in both settings pages

#### Manual Verification:
- [ ] PR Health: save thresholds → see "Thresholds saved, X rules verified" toast
- [ ] PR Health: navigate away with unsaved changes → see confirmation dialog
- [ ] PR Health: Cmd+S saves settings
- [ ] Cost Guard: same verification as PR Health
- [ ] Partial failure (disconnect mid-save): warning toast with count of saved/failed

---

## Phase 3: Widget Error States with Inline Retry

### Overview
Standardize how dashboard widgets communicate data fetch failures. Use existing `InlineError` (compact mode) inside widget bounds. Never show empty/blank widgets without explanation.

**State machine for every widget:**
1. **First load** (`data === null && !error`): Show existing skeleton/`TimeoutSkeleton` — this is already handled by each widget and stays unchanged.
2. **Error on first load** (`data === null && error`): Show `WidgetDataError` (full height, centered — uses `InlineError` non-compact mode).
3. **Loaded successfully** (`data !== null && !error`): Render normal widget content.
4. **Error on subsequent refresh** (`data !== null && error && isStale`): Show `WidgetDataError` compact mode overlaid at the bottom of the widget (preserving last-known data with reduced opacity).
5. **Retrying** (`retrying === true`): Show "Retrying..." state via `InlineError` built-in retrying prop.

This means users always see *something* — either a skeleton (loading), data (success), or an explanation with a retry button (error).

### Implementation:

#### 1. Create `WidgetDataError` wrapper component
**File**: `apps/web/src/components/dashboard/widget-data-error.tsx` (new)
**Changes**: Thin wrapper around `InlineError` compact mode with widget-specific defaults:

```typescript
'use client';

import { InlineError } from '@/components/ui/inline-error';

interface WidgetDataErrorProps {
  label: string;
  onRetry?: () => void;
  retrying?: boolean;
}

export function WidgetDataError({ label, onRetry, retrying }: WidgetDataErrorProps) {
  return (
    <InlineError
      message={`Couldn't load ${label}`}
      onRetry={onRetry}
      retrying={retrying}
      compact
    />
  );
}
```

**Note on retry consistency**: Both `WidgetDataError` (for async fetch failures) and `WidgetErrorBoundary` (for render crashes) now use `InlineError` as the underlying component. Update `WidgetErrorBoundary`'s fallback render to also use `InlineError` compact mode:

```typescript
// In widget-error-boundary.tsx, replace the inline fallback:
if (this.state.hasError) {
  if (this.props.fallback) return this.props.fallback;
  return (
    <InlineError
      message="Something went wrong in this section"
      onRetry={this.handleRetry}
      compact
    />
  );
}
```

#### 2. Standardize integration-health-widget
**File**: `apps/web/src/components/dashboard/integration-health-widget.tsx`
**Changes**: Replace custom error UI with `WidgetDataError`. Remove `console.error` (logging will be handled by the apiClient layer per Phase 5). Keep the existing error state logic but render via the shared component:

```typescript
if (error) {
  return <WidgetDataError label="integration health" onRetry={refresh} retrying={loading} />;
}
```

**Retry UX flow**: When user clicks Retry, `retrying` becomes `true` (shows "Retrying..." with spinner icon via `InlineError`). On success, `error` clears and normal widget content renders. On re-failure, error state persists with "Retry" button restored. The existing loading/skeleton state is ONLY for first load (when `data === null && !error`); retry uses the compact inline indicator so the widget dimensions don't shift.

#### 3. Ensure webhook-health-widget shows error state
**File**: `apps/web/src/components/dashboard/webhook-health-widget.tsx`
**Changes**: This widget uses `usePoll` which exposes `error` and `isStale`. Add error rendering:

```typescript
if (error && isStale) {
  return <WidgetDataError label="webhook health" onRetry={refresh} retrying={loading} />;
}
```

#### 4. Standardize other dashboard widgets
Audit and apply `WidgetDataError` to any other dashboard widget that fetches data independently. Candidates found in research:
- `evaluation-health-widget.tsx`
- Any widget using manual fetch without error rendering

#### 5. Team page supplementary data
**File**: `apps/web/src/app/(dashboard)/team/page.tsx`
**Changes**: Replace `catch(() => void 0)` at lines 154-161 with state-tracked error + `InlineError` compact rendering:

```typescript
const [invitationsError, setInvitationsError] = useState(false);
const [statsError, setStatsError] = useState(false);

// In fetch logic:
apiClient.getInvitations()
  .then(setInvitations)
  .catch(() => { setInvitationsError(true); });

apiClient.getTeamStats()
  .then(setStats)
  .catch(() => { setStatsError(true); });

// In render (where invitations section appears):
{invitationsError && (
  <InlineError
    message="Couldn't load invitations"
    onRetry={() => { setInvitationsError(false); /* re-fetch */ }}
    compact
  />
)}
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `WidgetDataError` renders label text and retry button
- `WidgetDataError` calls `onRetry` when retry clicked
- Shows "Retrying..." state when `retrying=true`

### Success Criteria:

#### Automated Verification:
- [ ] TypeScript compiles without errors
- [ ] No `catch(() => void 0)` without error state tracking in team page
- [ ] All dashboard widgets with data fetching have error state rendering

#### Manual Verification:
- [ ] Disconnect network → dashboard widgets show "Couldn't load [name] • Retry"
- [ ] Click Retry → widget refetches and recovers
- [ ] Team page with API error → shows inline "Couldn't load invitations" within section
- [ ] No blank/empty widgets without explanation on the dashboard

---

## Phase 4: Polling Consolidation in `use-notifications.ts`

### Overview
Replace the two manual `setInterval` patterns in `use-notifications.ts` with the existing `usePoll` hook. This gains exponential backoff, staleness tracking, and `connection-retry` event handling for free.

### Implementation:

#### 1. Extract shared scheduling primitive from `usePoll`
**File**: `apps/web/src/hooks/use-polling-interval.ts` (new)
**Changes**: Extract the scheduling/backoff logic from `usePoll` into a standalone hook that both `usePoll` and `use-notifications` can use. This prevents two independent backoff implementations from drifting:

```typescript
'use client';

import { useEffect, useRef } from 'react';

interface UsePollingIntervalOptions {
  enabled?: boolean;
  onConnectionRetry?: boolean;
}

export function usePollingInterval(
  fn: () => Promise<void>,
  intervalMs: number,
  options: UsePollingIntervalOptions = {},
) {
  const { enabled = true, onConnectionRetry = true } = options;
  const fnRef = useRef(fn);
  fnRef.current = fn;
  const consecutiveErrorsRef = useRef(0);

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;

    const getInterval = () => {
      const errors = consecutiveErrorsRef.current;
      if (errors < 3) return intervalMs;
      return Math.min(intervalMs * Math.pow(2, errors - 2), 60_000);
    };

    const execute = async () => {
      try {
        await fnRef.current();
        consecutiveErrorsRef.current = 0;
      } catch {
        consecutiveErrorsRef.current += 1;
      }
    };

    const schedule = () => {
      timer = setTimeout(async () => {
        if (cancelled) return;
        if (document.visibilityState === 'hidden') {
          // Skip tick when tab is backgrounded, reschedule at normal interval
          if (!cancelled) schedule();
          return;
        }
        await execute();
        if (!cancelled) schedule();
      }, getInterval());
    };

    void execute().then(() => { if (!cancelled) schedule(); });
    return () => { cancelled = true; clearTimeout(timer); };
  }, [enabled, intervalMs]);

  // Listen for connection-retry events (dispatched by connection-status-provider)
  useEffect(() => {
    if (!enabled || !onConnectionRetry) return;
    let active = true;
    let staggerTimer: ReturnType<typeof setTimeout>;

    const handler = () => {
      const stagger = Math.random() * 2000;
      staggerTimer = setTimeout(() => {
        if (active) void fnRef.current();
      }, stagger);
    };

    window.addEventListener('connection-retry', handler);
    return () => {
      active = false;
      clearTimeout(staggerTimer);
      window.removeEventListener('connection-retry', handler);
    };
  }, [enabled, onConnectionRetry]);
}
```

#### 2. Refactor `usePoll` to use `usePollingInterval` internally
**File**: `apps/web/src/hooks/use-poll.ts`
**Changes**: Refactor `usePoll` to delegate its scheduling to `usePollingInterval`, keeping only the state management (data, error, isStale, lastSuccessAt) in `usePoll` itself. This ensures a single scheduling implementation.

**CRITICAL**: `usePoll` has 24 consumers across the codebase (9 pages, 10 components, 3 contexts, 2 hooks). The refactored `usePoll` must maintain its exact return type signature `{ data, loading, error, refresh, setData, isStale, isWarning, lastSuccessAt }` and all behavioral characteristics (immediate first call, exponential backoff, connection-retry handling). The internal delegation to `usePollingInterval` is an implementation detail invisible to consumers. Verify all existing `usePoll` consumers still compile and function after the refactor.

#### 3. Refactor notification polling
**File**: `apps/web/src/hooks/use-notifications.ts`
**Changes**: Replace lines 149-160 (manual `setInterval`) and lines 172-186 (second `setInterval`) with `usePollingInterval`:

```typescript
import { usePollingInterval } from '@/hooks/use-polling-interval';

// Replace lines 149-160 (unread count polling):
usePollingInterval(fetchUnreadCount, UNREAD_POLL_INTERVAL);

// Replace lines 172-186 (delivery health polling):
usePollingInterval(async () => {
  try {
    const stats = await apiClient.getDeliveryStats();
    setDeliveryHealth(
      stats.sendRate !== null && stats.sendRate < DELIVERY_DEGRADED_THRESHOLD_PERCENT ? 'degraded' : 'healthy'
    );
  } catch (err) {
    logger.error('Delivery health check failed', { err });
  }
}, DELIVERY_HEALTH_POLL_INTERVAL_MS);
```

#### 4. Remove visibility-change duplicate and fold into shared hook
**File**: `apps/web/src/hooks/use-notifications.ts`
**Changes**: Remove the separate visibility change handler at lines 162-170. The new `usePollingInterval` handles backgrounded tabs by skipping ticks when `document.visibilityState === 'hidden'` and naturally resuming when the tab becomes visible (the next scheduled tick fires and finds the tab active).

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `apps/web/src/hooks/__tests__/use-polling-interval.test.ts`:
  - Calls function immediately on mount
  - Schedules next call after interval
  - Applies exponential backoff after 3 consecutive errors (caps at 60s)
  - Cleanup cancels pending timers
  - Respects `enabled` flag
  - Skips tick when `document.visibilityState === 'hidden'`
  - Fires immediately on `connection-retry` event (with random stagger < 2s)
  - `usePoll` continues to work correctly after refactor (existing tests still pass)

### Success Criteria:

#### Automated Verification:
- [ ] TypeScript compiles without errors
- [ ] No raw `setInterval` calls in `use-notifications.ts`
- [ ] `usePollingInterval` exists as standalone hook and is tested
- [ ] `usePoll` refactored to use `usePollingInterval` — all existing `usePoll` consumers unaffected
- [ ] Single scheduling implementation (no duplicated backoff logic)

#### Manual Verification:
- [ ] Notification badge updates every 15 seconds
- [ ] Delivery health checks every 60 seconds
- [ ] After network disconnect: polling backs off (no rapid retries)
- [ ] After reconnect: `connection-retry` event triggers immediate refresh
- [ ] Background tab: no polling ticks fire (verify via console logs)
- [ ] Return to foreground: next scheduled tick fires immediately

---

## Phase 5: QR-009 Compliance — Error-Level Logging on Fire-and-Forget

### Overview
Every `.catch(() => {})` or `.catch(() => void 0)` must log at error level. This is a QR-009 requirement and an ESLint rule that catches empty catch handlers.

### Implementation:

#### 1. Create logger utility for frontend
**File**: `apps/web/src/lib/logger.ts` (new, if not exists — check first)
**Changes**: Minimal structured logger that sends to console.error in dev and could be wired to an observability service later:

```typescript
export const logger = {
  error(message: string, context?: Record<string, unknown>) {
    console.error(`[TinyOps] ${message}`, context ?? '');
  },
  warn(message: string, context?: Record<string, unknown>) {
    console.warn(`[TinyOps] ${message}`, context ?? '');
  },
};
```

#### 2. Fix `error-toast.ts` fire-and-forget
**File**: `apps/web/src/lib/error-toast.ts`
**Changes**: At line 60, the `.catch(() => {})` on `apiClient.refreshOrgPlan()` already shows a fallback toast. But if the catch is truly empty elsewhere, add logging. Based on research, the current code at line 60 already has a `.catch()` that shows a warning toast — this is compliant. Verify and add `logger.error` to any truly empty catch.

#### 3. Fix `team/page.tsx` catch handlers
**File**: `apps/web/src/app/(dashboard)/team/page.tsx`
**Changes**: Lines 154-161 — the `catch(() => void 0)` blocks are being replaced with error state tracking in Phase 3. Ensure the catch also logs:

```typescript
.catch((err) => {
  setInvitationsError(true);
  logger.error('Failed to load invitations', { err });
});
```

#### 4. Fix `use-notifications.ts` silent catches
**File**: `apps/web/src/hooks/use-notifications.ts`
**Changes**: Lines 61-63 (fetchUnreadCount catch) and 179-181 (delivery health catch) — add error-level logging:

```typescript
} catch (err) {
  logger.error('Unread count poll failed', { err });
}
```

```typescript
} catch (err) {
  logger.error('Delivery health check failed', { err });
}
```

#### 5. Fix `unsubscribe/confirm` page
**File**: `apps/web/src/app/unsubscribe/[token]/confirm/page.tsx`
**Changes**: Line 88 — the `.catch(() => ({}))` for JSON parse. This is a response body parse fallback. Add logging:

```typescript
const body = await res.json().catch((err) => {
  logger.error('Failed to parse unsubscribe response', { err, status: res.status });
  return {};
});
```

#### 6. Fix `reset-password` page
**File**: `apps/web/src/app/(auth)/reset-password/page.tsx`
**Changes**: Line 147 — same pattern as unsubscribe. Add logging:

```typescript
const data = await res.json().catch((err) => {
  logger.error('Failed to parse reset-password response', { err, status: res.status });
  return {};
});
```

#### 7. Fix ALL remaining `catch(() => void 0)` occurrences across the codebase

The following files also have empty catch handlers that must be updated to log at error level. For each, add `logger.error` with a context-appropriate message. These are all non-critical supplementary data fetches, but QR-009 still requires error-level logging:

| File | Occurrences | Context |
|------|-------------|---------|
| `apps/web/src/app/(dashboard)/rules/page.tsx:418` | 1 | Team member avatars |
| `apps/web/src/app/(dashboard)/rules/[id]/page.tsx:335,679` | 2 | Rule detail supplementary data |
| `apps/web/src/app/(dashboard)/dashboard/cost-guard/page.tsx:95` | 1 | Cost guard config check |
| `apps/web/src/components/policies/webhook-security-banner.tsx:23` | 1 | Advisory banner |
| `apps/web/src/components/notifications/notification-audit-trail.tsx:63` | 1 | Audit trail data |
| `apps/web/src/components/notifications/notification-center.tsx:97,149` | 2 | Feature discovery, digest status |
| `apps/web/src/components/notifications/delivery-confidence.tsx:74` | 1 | Delivery stats |
| `apps/web/src/components/settings/policy-webhook-activity.tsx:143` | 1 | Webhook activity |
| `apps/web/src/components/settings/billing-tab.tsx:78` | 1 | Billing supplementary data |
| `apps/web/src/components/settings/policy-webhook-config.tsx:50` | 1 | Recent deliveries |
| `apps/web/src/components/integrations/health-detail.tsx:75` | 1 | Health detail data |
| `apps/web/src/components/dashboard/ops-pulse.tsx:86` | 1 | Ops pulse gauge |
| `apps/web/src/components/dashboard/announcement-banner.tsx:34` | 1 | Announcements |
| `apps/web/src/components/dashboard/sidebar.tsx:155,159,206` | 3 | Sidebar unread counts and status |
| `apps/web/src/components/marketing/changelog-pill.tsx:15` | 1 | Changelog pill |

**Pattern for each**: Replace `.catch(() => void 0)` with:
```typescript
.catch((err) => { logger.error('Failed to load [context]', { err }); });
```

For files where the catch already has an `// intentional:` comment (e.g., "intentional: sidebar unread dot is non-critical"), preserve the comment but add logging. The existing ESLint rule (`no-restricted-syntax` in `apps/web/.eslintrc.json`) currently accepts catches that have comment bodies — our change adds logging to these, which satisfies both QR-009 and the lint rule:
```typescript
.catch((err) => {
  // intentional: sidebar unread dot is non-critical, page works without it
  logger.error('Failed to load sidebar unread count', { err });
});
```

**Note on ESLint compliance**: The frontend ESLint rule (`no-restricted-syntax`) targets `ArrowFunctionExpression[body.type='BlockStatement'][body.body.length=0]` — meaning truly empty catch bodies. Our change adds a `logger.error` call, making the body non-empty, so all modified files will pass lint without needing `eslint-disable` comments.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `logger.error` calls `console.error` with `[TinyOps]` prefix
- `logger.warn` calls `console.warn` with `[TinyOps]` prefix
- Context object is passed through

### Success Criteria:

#### Automated Verification:
- [ ] TypeScript compiles without errors
- [ ] `grep -r "catch(() => {})" apps/web/src/` returns zero results (or only in test files)
- [ ] `grep -r "catch(() => void 0)" apps/web/src/` returns zero results (all occurrences across all files eliminated)
- [ ] ESLint empty-catch rule passes on all 16 modified files
- [ ] `logger.test.ts` passes

#### Manual Verification:
- [ ] Open devtools → Console → trigger an API error → see `[TinyOps]` prefixed error log
- [ ] No silent failures — every catch has either a toast, error state, or console.error
- [ ] Sidebar, notification center, rules pages: API errors produce `[TinyOps]` log entries
- [ ] Non-critical fetches still don't show user-facing toasts (logging only)

---

## Phase 6: Freshness Indicators

### Overview
Add "Last updated X ago" signals to polling-driven data and a subtle freshness pulse animation when widgets successfully refresh. This builds trust — users can see the dashboard is alive.

### Implementation:

#### 1. Create `FreshnessIndicator` component
**File**: `apps/web/src/components/ui/freshness-indicator.tsx` (new)
**Changes**: Small timestamp display that shows relative time since last update:

```typescript
'use client';

import { useEffect, useState } from 'react';
import { cn } from '@/lib/utils';

interface FreshnessIndicatorProps {
  lastUpdated: Date | null;
  staleAfterMs?: number;
  className?: string;
}

export function FreshnessIndicator({ lastUpdated, staleAfterMs = 5 * 60_000, className }: FreshnessIndicatorProps) {
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(timer);
  }, []);

  if (!lastUpdated) return null;

  const diffMs = now.getTime() - lastUpdated.getTime();
  const diffMin = Math.floor(diffMs / 60_000);

  let label: string;
  const stale = diffMs > staleAfterMs;

  if (diffMin < 1) {
    label = 'Just now';
  } else if (diffMin < 60) {
    label = `${diffMin}m ago`;
  } else {
    label = `${Math.floor(diffMin / 60)}h ago`;
  }

  return (
    <span
      className={cn(
        'text-[11px] tabular-nums',
        stale ? 'text-warning' : 'text-content-quaternary',
        className,
      )}
      title={lastUpdated.toLocaleTimeString()}
    >
      {stale
        ? <span className="inline-block h-1.5 w-1.5 rounded-full bg-warning/60 mr-1 align-middle" />
        : <span className="inline-block h-1.5 w-1.5 rounded-full bg-success/60 mr-1 align-middle animate-pulse" />
      }
      {label}
    </span>
  );
}
```

#### 2. Create freshness pulse CSS
**File**: `apps/web/src/app/globals.css` (append)
**Changes**: Add keyframes for the freshness pulse. Uses `opacity` on a pseudo-element for smooth GPU-composited animation (avoids Safari `box-shadow` jank):

```css
.freshness-pulse {
  position: relative;
}

.freshness-pulse::after {
  content: '';
  position: absolute;
  inset: 0;
  border-radius: inherit;
  border: 1.5px solid hsl(var(--accent) / 0.3);
  opacity: 0;
  pointer-events: none;
  animation: freshness-pulse-fade 0.6s ease-out forwards;
}

@keyframes freshness-pulse-fade {
  0% { opacity: 1; }
  100% { opacity: 0; }
}
```

**Why pseudo-element over `box-shadow`**: Safari inconsistently composites `box-shadow` animations, causing frame drops. `opacity` on an absolutely-positioned element is always GPU-accelerated.

**Accessibility**: Add `.freshness-pulse::after` and `.widget-content-stale` to the existing `@media (prefers-reduced-motion: reduce)` block in `globals.css`:
```css
@media (prefers-reduced-motion: reduce) {
  /* ... existing entries ... */
  .freshness-pulse::after {
    animation: none;
  }
}
```
The `widget-content-stale` class uses `transition` (not animation), which is acceptable under reduced-motion preferences, but add `transition: none` there too for full compliance.

#### 3. Add stale content desaturation utility class
**File**: `apps/web/src/app/globals.css` (append)
**Changes**: Add utility class for stale widget content — reduces opacity to signal "this data may be outdated" without requiring the user to read the timestamp:

```css
.widget-content-stale {
  opacity: 0.6;
  transition: opacity 0.3s ease;
}
```

Usage in widgets: wrap content area with `className={cn('...', isStale && 'widget-content-stale')}`. The `FreshnessIndicator` remains at full opacity (it's the signal *about* staleness).

#### 4. Add freshness to webhook-health-widget
**File**: `apps/web/src/components/dashboard/webhook-health-widget.tsx`
**Changes**: Since this widget uses `usePoll`, it already has `lastSuccessAt`. Add `FreshnessIndicator` to the widget header and apply `freshness-pulse` class on refresh:

```typescript
import { FreshnessIndicator } from '@/components/ui/freshness-indicator';

// In header/title area:
<FreshnessIndicator lastUpdated={lastSuccessAt} />

// On the widget card wrapper, add pulse on data change (skip initial load):
const [pulse, setPulse] = useState(false);
const isFirstLoad = useRef(true);
useEffect(() => {
  if (lastSuccessAt) {
    if (isFirstLoad.current) {
      isFirstLoad.current = false;
      return;
    }
    setPulse(true);
    const t = setTimeout(() => setPulse(false), 600);
    return () => clearTimeout(t);
  }
}, [lastSuccessAt]);

<div className={cn('...existing classes', pulse && 'freshness-pulse')}>
```

#### 4. Add freshness to integration-health-widget
**File**: `apps/web/src/components/dashboard/integration-health-widget.tsx`
**Changes**: Track `lastSuccessAt` manually (this widget uses manual fetch, not `usePoll`). Add `FreshnessIndicator` in widget header.

#### 5. Add freshness to notification badge area
**File**: Where the notification bell icon renders (likely in a layout or header component)
**Changes**: Add subtle "checking..." indicator when `isStale` is true on notification count. Expose `lastSuccessAt` from `useNotifications` (add to the return value in Phase 4).

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `FreshnessIndicator` shows "Just now" for < 1 minute
- Shows "Xm ago" for 1-59 minutes
- Shows "Xh ago" for 60+ minutes
- Shows warning dot when `diffMs > staleAfterMs` (default 5 minutes)
- Shows green dot when fresh (within `staleAfterMs`)
- Respects custom `staleAfterMs` prop (e.g., 2 minutes for webhook widget)
- Returns null when `lastUpdated` is null
- Pulse animation skips initial load (only on subsequent refreshes)

### Success Criteria:

#### Automated Verification:
- [ ] TypeScript compiles without errors
- [ ] `FreshnessIndicator` tests pass
- [ ] CSS keyframes compile correctly (no build errors)

#### Manual Verification:
- [ ] Dashboard widgets show "Just now" / "Xm ago" timestamps
- [ ] After 5+ minutes without refresh: warning-colored dot appears
- [ ] On successful refresh: subtle pulse on widget card border
- [ ] Freshness timestamp updates every 30 seconds (not every second — no jank)

---

## Testing Strategy

Tests are integrated into each phase above (TDD). Summary:

| Phase | Test File | Coverage |
|-------|-----------|----------|
| 1 | `apps/web/src/lib/__tests__/safe-storage.test.ts` | Storage operations, fallback, quota handling, cached availability check |
| 2 | Manual verification (settings save is UI interaction) | Server-echo, navigation guard, keyboard shortcut |
| 3 | `apps/web/src/components/dashboard/__tests__/widget-data-error.test.ts` | Render, retry, retrying state |
| 4 | `apps/web/src/hooks/__tests__/use-polling-interval.test.ts` | Scheduling, backoff, cleanup, visibility pause, connection-retry |
| 5 | `apps/web/src/lib/__tests__/logger.test.ts` | Prefix formatting, context passing |
| 6 | `apps/web/src/components/ui/__tests__/freshness-indicator.test.ts` | Relative time, stale threshold, custom staleAfterMs, skip initial pulse |

---

## Performance Considerations

- **`safeStorage` availability check**: Probed once per page lifecycle, result cached — zero overhead on subsequent calls
- **`safeStorage` memory fallback**: Uses a single `Map` — negligible memory for the ~5 keys we store
- **`FreshnessIndicator` re-render**: Uses 30-second interval, not per-second — no meaningful CPU cost
- **`usePollingInterval` background tab**: Skips ticks when tab is hidden — no wasted network requests or CPU when user isn't looking
- **`Promise.allSettled` in settings save**: Parallel saves instead of sequential — faster for users
- **Polling backoff**: Single shared implementation via `usePollingInterval` — prevents thundering herd on API errors
- **CSS animation**: Uses `opacity` on pseudo-element (GPU-composited) — no layout thrash, smooth on Safari
- **Freshness pulse skip on initial load**: `isFirstLoad` ref prevents unnecessary animation class toggle on mount

---

## Quality Rules Compliance (REQUIRED)

| Rule | Relevant? | How Satisfied |
|------|-----------|---------------|
| QR-001: No sequential loop updates | Yes | Phase 2 replaces `for...of await` in PR Health/Cost Guard with `Promise.allSettled` |
| QR-002: All queries must have limits | No | N/A — no new queries |
| QR-003: No raw parseInt | No | N/A — no parseInt usage |
| QR-005: Rate limiting must fail closed | No | N/A — frontend only |
| QR-009: Fire-and-forget must have error-level logging | Yes | Phase 5 adds `logger.error` to all empty catch blocks |
| QR-010: Loops/waits must have timeouts | Yes | Phase 4 polling uses exponential backoff with 60s cap from `usePoll` pattern |
| QR-012: No hardcoded string literals | No | N/A — no new enum-like values |
| QR-013: Use centralized config | No | N/A — no `process.env` access |

---

## ESLint Rules Compliance (REQUIRED)

| ESLint Rule | Maps To | Impact on This Plan |
|-------------|---------|---------------------|
| `no-restricted-syntax` (empty catch) | QR-009 | Phase 5 eliminates all empty `.catch(() => {})` — plan fully compliant |
| `tinyops/no-await-in-loop` | QR-001 | Phase 2 replaces sequential await loops with `Promise.allSettled` |

No `eslint-disable` comments needed.

---

## Changelog

**Include entry:** Yes
**Reason:** User-visible improvement — consistent error states, save confirmations, and freshness indicators across the dashboard
**Category:** improvement
**Draft title:** "Consistent error handling and freshness indicators across dashboard"
**Draft summary:** "Dashboard widgets now show clear error states with retry buttons, settings pages confirm saves with server verification, and polling data displays freshness timestamps."

---

## Migration Notes

No database changes. No API changes. All changes are frontend-only and backwards-compatible. If any phase is reverted, other phases continue to work independently.

---

## References

- Issue: #467
- Good pattern (polling): `apps/web/src/hooks/use-poll.ts`
- Good pattern (inline error): `apps/web/src/components/ui/inline-error.tsx`
- Good pattern (settings save): `apps/web/src/app/(dashboard)/dashboard/deploy-safety/settings/page.tsx:200-248`
- Good pattern (localStorage): `apps/web/src/components/dashboard/protection-score.tsx:79-161`
- Quality rules: `docs/context/quality-rules.md`
- Dev workflow: `docs/context/dev-workflow.md`
