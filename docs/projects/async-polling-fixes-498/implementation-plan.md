## AI Context Summary

- **Purpose**: Fix all async flow bugs (polling leaks, timer cleanup, race conditions) and add per-widget data freshness UX using the existing connection infrastructure
- **Use When**: Implementing fixes for issue #498 — async polling lifecycle management
- **Key Components**: usePollingInterval, usePoll, useActivityFeed, usePrScanPolling, ConnectionStatusProvider (existing), ConnectionBanner (existing), DataFreshness (new), HeartbeatBar (new), policies/page, pr-health/page, deploy-safety/settings, webhook-listening-indicator, rules/page, payment-recovery-panel
- **Critical Dependencies**: Framer Motion (animations), Sonner (toasts), existing ConnectionStatusProvider/ConnectionWiring infrastructure, usePollingInterval/usePoll hooks
- **Common Patterns**: cancelledRef after await, useRef for timer cleanup, chained setTimeout for adaptive intervals, useConnectionStatus() for global state, toast ID replacement
- **Related Files**: `.context/reviews/issue-498-business-review.md`, `.context/reviews/issue-498-ux-review.md`, `.context/reviews/issue-498-consumer-review.md`

# Async Polling Fixes & Connection UX — Issue #498

## Skills To Be Used

- **manage-tests**: Use when implementing test files for hooks and components (Phases 1-5)

## Overview

Multiple async flow issues across the dashboard where polling intervals, timers, and concurrent operations are not properly managed. This causes memory leaks in long-running sessions, stale API calls after unmount, race conditions in bulk actions, and zero user feedback when data becomes stale.

The fix is two-pronged:
1. **Mechanical fixes** (Phases 1-3): Clean up lifecycle bugs in existing hooks and components
2. **UX layer** (Phases 4-5): Add HeartbeatBar and DataFreshness components that integrate with the EXISTING `ConnectionStatusProvider` and `ConnectionBanner`

## Current State Analysis

### Existing Connection Infrastructure (Already Deployed)
- `apps/web/src/components/providers/connection-status-provider.tsx` — Global context tracking `'connected' | 'degraded' | 'disconnected'` with debounced transitions (10s show, 5s hide), consecutive failure counting (3 = degraded, 5 = disconnected), and `recordSuccess`/`recordFailure`/`retry` methods.
- `apps/web/src/components/providers/connection-wiring.tsx` — Hooks the API client's `setConnectionListener` to the ConnectionStatusProvider, so every API call automatically reports success/failure.
- `apps/web/src/components/dashboard/connection-banner.tsx` — Shows for BOTH `degraded` ("Reconnecting...") and `disconnected` ("Connection interrupted.") states. Supports dismiss, retry, and "Refresh page" after 3 failed retries. Uses Framer Motion with reduced-motion support.
- `apps/web/src/components/dashboard/loading-bar.tsx` — 2px ambient progress bar for navigation transitions (not fetch activity).
- `apps/web/src/app/(dashboard)/layout.tsx` — Already wraps all dashboard pages with ConnectionStatusProvider + ConnectionBanner + ConnectionWiring + LoadingBar.

### Existing Polling Infrastructure (Sound)
- `apps/web/src/hooks/use-polling-interval.ts` — Core polling with exponential backoff, visibility pause, staggered reconnection. Well-implemented.
- `apps/web/src/hooks/use-poll.ts` — Wraps `usePollingInterval`, tracks `isStale`, `isWarning`, `lastSuccessAt`. Good state tracking, but NO component renders these states.

### Key Discoveries
- `use-polling-interval.ts:43` — Already skips execution when `document.visibilityState === 'hidden'` but does NOT do an immediate fetch on tab return
- `use-poll.ts:33-38` — Already sets `isStale=true` after 3 errors and `isWarning=true` after 1 error, but NO component renders these states
- `use-activity-feed.ts:112` — Uses raw `setInterval` instead of `usePollingInterval`, bypassing all backoff/visibility logic
- `use-activity-feed.ts:69` — Empty catch: `catch { // Silent — polling failure is not user-facing }`
- `policies/page.tsx:490-547` — `handleBulkAction` has no guard against concurrent invocations beyond `setBulkActionInFlight(true)` which is async state
- `pr-health/page.tsx:112` — `setInterval(() => loadData(), 60_000)` for monitoring "broken" status is independent of `usePollingInterval`
- `pr-health/page.tsx:121` — `setTimeout(() => setRecoverySuccess(false), 5000)` has no cleanup ref
- `webhook-listening-indicator.tsx:83-96` — Uses `setInterval` with fixed interval from `getPollInterval()`, but interval should adapt as tier changes (3s → 5s → 8s). `setInterval` never recalculates.
- `rules/page.tsx:408` — 30s interval cleanup is correct but `fetchRules` callback identity changes frequently
- `payment-recovery-panel.tsx:55-64` — Flag-based effect coordination between `pendingRetryCheck` and `billingStatus` is fragile under React batching
- `deploy-safety/settings/page.tsx:259` — `autoDismissTimer.current` set without clearing previous on rapid clicks
- `use-pr-scan-polling.ts:112-117` — Visibility handler's `.then()` callback does NOT check `cancelledRef.current` before calling `setPhase`/`setProgress`
- `usePollingInterval` is consumed by `usePoll`, `useNotifications`, and (after Phase 1) `useActivityFeed` — interface changes are safe because `lastSuccessAt` is optional and inert when omitted

## What We're NOT Doing

- No WebSocket migration (polling is appropriate for this update frequency)
- No new global state management library (extending existing ConnectionStatusProvider)
- No multi-tab leader election via BroadcastChannel (deferred to separate issue — valuable but independent)
- No server-side changes — all fixes are client-side lifecycle management
- No redesign of the `usePrScanPolling` hook structure (complex but correct for its use case)
- No "pause background updates" settings toggle (deferred — valuable but separate UX/settings scope). HeartbeatBar is positioned to become a future pause/resume control point when this feature ships.
- No request deduplication at the API client layer (deferred — optimization, not correctness fix)
- NOT creating a new ConnectionProvider — the existing `ConnectionStatusProvider` already does this correctly with debounced transitions

## Implementation Approach

Five phases, ordered by user impact:
1. **Data correctness** — Fix race conditions that corrupt visible state
2. **Resource discipline** — Fix polling leaks and timer cleanup
3. **Enhanced shared hooks** — Add tab-return fetch with dedup guard, migrate activity feed
4. **HeartbeatBar + DataFreshness** — New UX components integrated with existing ConnectionStatusProvider
5. **Integration & Polish** — Wire DataFreshness into pages, toast dedup, accessibility, edge cases

---

## Phase 1: Data Correctness Fixes

### Overview
Fix the bugs that cause user-visible incorrect state: bulk action race condition (with visible processing UX), payment recovery flag coordination, and activity feed silent failures.

### Implementation:

#### 1. Bulk Action Race Guard + Visible Processing State — `policies/page.tsx`
**File**: `apps/web/src/app/(dashboard)/policies/page.tsx`
**Changes**: Add ref-based guard to `handleBulkAction`. Add mounted ref. Show visible "Processing..." state in the floating action bar while bulk action is in flight.

```tsx
// Add near line 94 (with other refs):
const bulkActionInFlightRef = useRef(false);
const mountedRef = useRef(true);

// Add cleanup effect:
useEffect(() => {
  mountedRef.current = true;
  return () => { mountedRef.current = false; };
}, []);

// Replace handleBulkAction (line 490-548):
const handleBulkAction = useCallback(async (action: 'activate' | 'deactivate') => {
  if (bulkActionInFlightRef.current) return;
  bulkActionInFlightRef.current = true;
  setBulkActionInFlight(true);

  const ids = [...selectedIds];
  const newIsActive = action === 'activate';
  const previousStates = new Map(
    policies.filter((p) => ids.includes(p.id)).map((p) => [p.id, p.isActive]),
  );

  // Optimistic update
  setPolicies((prev) =>
    prev.map((p) => ids.includes(p.id) ? { ...p, isActive: newIsActive } : p),
  );

  try {
    const result = await apiClient.bulkPolicyAction(ids, action);
    if (!mountedRef.current) return;

    if (result.failed > 0 && result.errors) {
      const failedIds = new Set(result.errors.map(e => e.policyId));
      setPolicies((prev) =>
        prev.map((p) =>
          failedIds.has(p.id) ? { ...p, isActive: previousStates.get(p.id) ?? p.isActive } : p,
        ),
      );
      setSelectedIds(failedIds);
      setFailedPolicyIds(failedIds);
      toast.error(`${result.failed} policies could not be ${action}d`, {
        action: { label: 'Retry Failed', onClick: () => handleBulkAction(action) },
        duration: 8000,
      });
    } else {
      setSelectedIds(new Set());
      setFailedPolicyIds(new Set());
      toast.success(`${result.succeeded} policies ${action}d`, {
        action: {
          label: 'Undo',
          onClick: async () => {
            const inverseAction = action === 'activate' ? 'deactivate' : 'activate';
            try {
              await apiClient.bulkPolicyAction(ids, inverseAction);
              toast.success(`Undo complete. ${ids.length} policies ${inverseAction}d.`);
              if (mountedRef.current) refreshListRef.current();
            } catch {
              toast.error('Undo failed. Please refresh and check policy states.');
            }
          },
        },
        duration: 10000,
      });
    }

    // Always reconcile with server truth after bulk action
    refreshListRef.current();
  } catch {
    if (!mountedRef.current) return;
    setPolicies((prev) =>
      prev.map((p) => {
        const orig = previousStates.get(p.id);
        return orig !== undefined ? { ...p, isActive: orig } : p;
      }),
    );
    setSelectedIds(new Set(ids));
    toast.error(`Failed to ${action} policies`);
  } finally {
    bulkActionInFlightRef.current = false;
    setBulkActionInFlight(false);
  }
}, [selectedIds, policies]);
```

**Floating action bar UX**: In the JSX where the floating action bar renders, when `bulkActionInFlight` is true, show:
```tsx
{bulkActionInFlight ? (
  <div className="flex items-center gap-2 text-sm text-content-secondary">
    <Loader2 className="h-3.5 w-3.5 animate-spin" />
    <span>Processing {selectedIds.size} policies...</span>
  </div>
) : (
  // existing activate/deactivate/delete buttons
)}
```

#### 2. Payment Recovery — Direct Response Evaluation
**File**: `apps/web/src/components/billing/payment-recovery-panel.tsx`
**Changes**: Remove `pendingRetryCheck` state and its effect. Use a `retryAttemptedRef` flag evaluated in a single effect watching `billingStatus`. Add a 10s timeout fallback.

```tsx
// Remove: const [pendingRetryCheck, setPendingRetryCheck] = useState(false);
// Remove: the useEffect that watches [pendingRetryCheck, billingStatus] (lines 55-64)

// Add:
const retryAttemptedRef = useRef(false);

// Replace handleRetryPayment (line 66-77):
const handleRetryPayment = async () => {
  setLoading(true);
  setError(null);
  retryAttemptedRef.current = true;
  try {
    await apiClient.syncBillingWithStripe();
    await refresh();
    // Don't setLoading(false) — let the billingStatus effect handle it
  } catch {
    retryAttemptedRef.current = false;
    setError('Retry failed. Please update your payment method.');
    setLoading(false);
  }
};

// Add effect that evaluates result after billingStatus updates:
useEffect(() => {
  if (!retryAttemptedRef.current || !billingStatus) return;
  retryAttemptedRef.current = false;
  setLoading(false);
  if (billingStatus.paymentStatus === 'active') {
    setSuccess(true);
  } else {
    setError('Payment still failing. Please update your card via the billing portal.');
  }
}, [billingStatus]);

// Add timeout fallback (prevents indefinite loading if billingStatus never updates):
useEffect(() => {
  if (!loading) return;
  const timer = setTimeout(() => {
    if (retryAttemptedRef.current) {
      retryAttemptedRef.current = false;
      setLoading(false);
      if (billingStatus?.paymentStatus !== 'active') {
        setError('Payment still failing. Please update your card via the billing portal.');
      }
    }
  }, 10_000);
  return () => clearTimeout(timer);
}, [loading, billingStatus]);
```

#### 3. Activity Feed — Circuit Breaker with Actual Stop
**File**: `apps/web/src/hooks/use-activity-feed.ts`
**Changes**: Add consecutive error tracking with a `paused` state that ACTUALLY stops polling (sets enabled to false). Expose `isStale` and `lastSuccessAt` for DataFreshness integration.

```tsx
// Add state after line 32:
const [isStale, setIsStale] = useState(false);
const [lastSuccessAt, setLastSuccessAt] = useState<Date | null>(null);
const [paused, setPaused] = useState(false);
const consecutiveErrorsRef = useRef(0);

// Replace pollForNew (line 57-71):
const pollForNew = useCallback(async () => {
  if (!latestTimestampRef.current) return;
  if (document.hidden) return;
  try {
    const res = await apiClient.getTeamActivity({ pageSize: 50, filter });
    consecutiveErrorsRef.current = 0;
    setIsStale(false);
    setLastSuccessAt(new Date());
    const newOnes = res.data.filter(
      (e) => e.createdAt && new Date(e.createdAt) > new Date(latestTimestampRef.current!),
    );
    if (newOnes.length > 0) {
      setPendingEvents(newOnes);
    }
  } catch {
    consecutiveErrorsRef.current++;
    if (consecutiveErrorsRef.current >= 5) {
      setIsStale(true);
      setPaused(true);
      setError('Activity feed paused — connection issue');
    }
    throw new Error('poll failed');
  }
}, [filter]);

// Replace the raw setInterval effect (lines 110-114):
// Use usePollingInterval with enabled controlled by `paused` state
// Phase 1: pass only `enabled`. Phase 3 adds `lastSuccessAt` to the interface,
// at which point update this call to also pass `lastSuccessAt`.
// Note: when `enabled` flips to true (after fetchInitial completes), usePollingInterval
// fires execute() immediately. This causes one extra pollForNew() right after initial load.
// This is acceptable — pollForNew filters by latestTimestampRef and returns 0 new items
// if nothing changed. The alternative (skip first execute) would require a new option.
usePollingInterval(pollForNew, pollInterval, {
  enabled: !loading && !paused,
});

// Update refresh to reset error/pause state:
const refresh = useCallback(() => {
  setPendingEvents([]);
  consecutiveErrorsRef.current = 0;
  setError(null);
  setIsStale(false);
  setPaused(false);
  fetchInitial();
}, [fetchInitial]);

// Add auto-recovery: listen for global connection recovery
useEffect(() => {
  const handler = () => {
    if (paused) {
      consecutiveErrorsRef.current = 0;
      setError(null);
      setIsStale(false);
      setPaused(false);
    }
  };
  window.addEventListener('connection-retry', handler);
  return () => window.removeEventListener('connection-retry', handler);
}, [paused]);

// Update UseActivityFeedReturn interface to include new fields:
// Add: isStale: boolean; lastSuccessAt: Date | null;
// (refresh already exists in the interface)

// Add to return:
return { ...existing, isStale, lastSuccessAt, refresh };
```

**Note**: Import `usePollingInterval` at the top. Remove the raw `setInterval` effect entirely.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `handleBulkAction`: second call returns immediately when `bulkActionInFlightRef.current` is true
- `handleBulkAction`: state updates skipped when `mountedRef.current` is false after unmount
- `handleBulkAction`: `refreshListRef.current()` called after every completion (success or partial failure)
- `useActivityFeed` circuit breaker: verify `paused` becomes true and polling stops after 5 errors
- `useActivityFeed` auto-recovery: verify `connection-retry` event resets paused state
- `useActivityFeed` refresh: verify resets all error/stale/paused state
- Payment recovery: `retryAttemptedRef` flag prevents effect from firing on unrelated billingStatus changes
- Payment recovery: 10s timeout fallback sets error state if billingStatus never confirms

#### Integration Tests:
- Bulk action rapid-fire: simulate two actions in quick succession, verify only first executes
- Activity feed degradation: mock 5 API failures, verify `paused=true` and polling stops completely

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/web lint` passes
- [ ] `pnpm --filter @tinyops/web type-check` passes
- [ ] All Phase 1 unit/integration tests pass

#### Manual Verification:
- [ ] Policies: rapidly clicking bulk action twice only processes once
- [ ] Policies: floating action bar shows "Processing N policies..." with spinner during in-flight
- [ ] Policies: navigating away during bulk action doesn't corrupt state on return
- [ ] Activity feed: killing API for 3 min shows "paused" error AND polling actually stops (verified in Network tab)
- [ ] Activity feed: triggering global retry (via ConnectionBanner) auto-recovers the paused feed
- [ ] Payment recovery: clicking "Retry" shows loading until billingStatus confirms, or times out at 10s

---

## Phase 2: Polling Lifecycle Cleanup

### Overview
Fix timer/interval leaks in PR Health, Deploy Safety, Rules page, Webhook Indicator, and PR Scan Polling. Key pattern: chained `setTimeout` for adaptive intervals, refs for timer cleanup, `cancelledRef` checks after every await.

### Implementation:

#### 1. PR Health Page — Timer Cleanup
**File**: `apps/web/src/app/(dashboard)/dashboard/pr-health/page.tsx`
**Changes**: Store all ad-hoc timeouts in refs with cleanup.

```tsx
// Add refs:
const recoveryTimerRef = useRef<ReturnType<typeof setTimeout>>();
const switchedRepoTimerRef = useRef<ReturnType<typeof setTimeout>>();
const mountedRef = useRef(true);

// Mounted tracking + cleanup:
useEffect(() => {
  mountedRef.current = true;
  return () => {
    mountedRef.current = false;
    clearTimeout(recoveryTimerRef.current);
    clearTimeout(switchedRepoTimerRef.current);
  };
}, []);

// Fix recovery success timeout (line 121):
useEffect(() => {
  if (prevMonitoringStatusRef.current === 'broken' && packStatus?.monitoringStatus === 'active') {
    setRecoverySuccess(true);
    clearTimeout(recoveryTimerRef.current);
    recoveryTimerRef.current = setTimeout(() => {
      if (mountedRef.current) setRecoverySuccess(false);
    }, 5000);
  }
  prevMonitoringStatusRef.current = packStatus?.monitoringStatus;
}, [packStatus?.monitoringStatus]);

// Fix switchedRepo timeout (line 190):
setSwitchedRepo(newStatus.repo);
clearTimeout(switchedRepoTimerRef.current);
switchedRepoTimerRef.current = setTimeout(() => {
  if (mountedRef.current) setSwitchedRepo(null);
}, 4000);
```

#### 2. Deploy Safety Settings — Timer Cleanup on Rapid Clicks
**File**: `apps/web/src/app/(dashboard)/dashboard/deploy-safety/settings/page.tsx`
**Changes**: Clear existing `autoDismissTimer` before setting a new one.

```tsx
// In handleTestEndpoint (line 258-259), clear before setting:
if (result.healthy) {
  clearTimeout(autoDismissTimer.current);
  autoDismissTimer.current = setTimeout(() => setTestResult(null), 10_000);
}
```

#### 3. Webhook Listening Indicator — Adaptive Interval via Chained setTimeout
**File**: `apps/web/src/components/rules/webhook-listening-indicator.tsx`
**Changes**: Replace `setInterval` with chained `setTimeout` so interval duration adapts as tier changes. Fix stale tier closure via ref.

```tsx
// Add tier ref near other refs:
const tierRef = useRef<PollTier>('listening');

// Replace startPolling (lines 83-96):
function startPolling() {
  if (intervalRef.current) clearTimeout(intervalRef.current as unknown as ReturnType<typeof setTimeout>);
  intervalRef.current = null;

  const scheduleNext = () => {
    if (!mountedRef.current) return;
    intervalRef.current = setTimeout(() => {
      if (!mountedRef.current) return;
      pollCountRef.current++;
      const newTier = deriveTier(pollCountRef.current);
      if (newTier !== tierRef.current) {
        tierRef.current = newTier;
        setTier(newTier);
      }
      if (newTier === 'timeout') {
        intervalRef.current = null;
        return;
      }
      poll();
      scheduleNext();
    }, getPollInterval()) as unknown as ReturnType<typeof setInterval>;
  };
  scheduleNext();
}

// Update intervalRef type to handle both setTimeout and setInterval:
const intervalRef = useRef<ReturnType<typeof setTimeout> | null>(null);

// Fix cleanup in mount effect (line 102-104):
return () => {
  if (intervalRef.current) clearTimeout(intervalRef.current);
};

// Fix visibility handler — read tierRef instead of tier state:
useEffect(() => {
  const handler = async () => {
    if (document.hidden) {
      if (intervalRef.current) {
        clearTimeout(intervalRef.current);
        intervalRef.current = null;
      }
    } else if (!received && tierRef.current !== 'timeout') {
      setChecking(true);
      const found = await poll();
      if (mountedRef.current) {
        setChecking(false);
        if (!found && !intervalRef.current) {
          startPolling();
        }
      }
    }
  };
  document.addEventListener('visibilitychange', handler);
  return () => document.removeEventListener('visibilitychange', handler);
// eslint-disable-next-line react-hooks/exhaustive-deps
}, [received]);

// Fix tier effect — use clearTimeout:
useEffect(() => {
  if (tier === 'timeout' && intervalRef.current) {
    clearTimeout(intervalRef.current);
    intervalRef.current = null;
  }
}, [tier]);
```

#### 4. Rules Page — Stabilize fetchRules Reference
**File**: `apps/web/src/app/(dashboard)/rules/page.tsx`
**Changes**: Use a ref for `fetchRules` to prevent interval effect churn.

```tsx
// Add ref:
const fetchRulesRef = useRef(fetchRules);
useEffect(() => { fetchRulesRef.current = fetchRules; }, [fetchRules]);

// Replace retrying interval effect (lines 405-410):
useEffect(() => {
  if (!hasRetryingRules) return;
  const interval = setInterval(() => fetchRulesRef.current(), 30_000);
  return () => clearInterval(interval);
}, [hasRetryingRules]);
```

#### 5. PR Scan Polling — cancelledRef check + TTL enhancement
**File**: `apps/web/src/hooks/use-pr-scan-polling.ts`
**Changes**: Add `cancelledRef.current` check in visibility handler's `.then()` callback. Add TTL expiry check (enhancement, not bug fix — the existing elapsed-time check already prevents the worst case, TTL adds server-authoritative validation). Store `ttlExpiresAt` in a ref for fresh reads inside the handler.

```tsx
// Add ref for TTL (near other refs):
const ttlExpiresAtRef = useRef<string | null>(null);

// Update wherever setTtlExpiresAt is called, also update ref:
if (s.ttlExpiresAt) { setTtlExpiresAt(s.ttlExpiresAt); ttlExpiresAtRef.current = s.ttlExpiresAt; }

// Fix visibility handler .then() callback (line 112-117):
apiClient.getPrScanStatus().then((s) => {
  if (cancelledRef.current) return;  // <-- ADD THIS CHECK
  if (s.status !== 'not_found') {
    setPhase(s.phase);
    if (s.progress) setProgress(s.progress);
  }
}).catch((e) => { console.error(e); });

// Add TTL check at the top of the visibility handler (before elapsed check):
const handler = () => {
  if (document.visibilityState === 'visible' && runningRef.current) {
    // Server-authoritative TTL check
    const ttl = ttlExpiresAtRef.current;
    if (ttl && new Date(ttl).getTime() < Date.now()) {
      setError('Scan expired while this tab was inactive. Start a new scan.');
      setRunning(false);
      return;
    }
    // Existing elapsed-time timeout check follows...
    const elapsed = Date.now() - startTimeRef.current;
    // ... rest of handler unchanged
  }
};
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- PR Health: `recoveryTimerRef` cleared on unmount — no state update after unmount
- PR Health: multiple monitoring status changes don't accumulate intervals
- Deploy Safety: rapid `handleTestEndpoint` calls only leave one active timer
- Webhook indicator: `startPolling()` uses setTimeout chain — verify interval adapts (3s → 5s → 8s)
- Webhook indicator: visibility handler reads `tierRef.current` not stale state
- Webhook indicator: unmount clears timeout (no orphaned timers)
- Rules page: 30s interval uses ref-based fetchRules (doesn't recreate on identity change)
- PR scan: visibility handler's `.then()` returns early when `cancelledRef.current` is true
- PR scan: visibility handler returns early when TTL is expired (via `ttlExpiresAtRef`)

#### Integration Tests:
- Webhook indicator mount/unmount cycle: mount, unmount after 500ms, verify no poll calls after unmount

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/web lint` passes
- [ ] `pnpm --filter @tinyops/web type-check` passes
- [ ] All Phase 2 unit tests pass

#### Manual Verification:
- [ ] PR Health: navigate away and back 10 times rapidly — no increasing network requests in DevTools
- [ ] Deploy Safety: click "Test Endpoint" 5 times in 2 seconds — only one auto-dismiss fires after 10s
- [ ] Webhook indicator: verify in Network tab that poll interval actually slows (3s → 5s → 8s) as count increases
- [ ] Webhook indicator: toggle tab visibility 5 times — no duplicate polling
- [ ] Rules page with retrying rule: leave open 5 min — only one interval visible, no accumulation

---

## Phase 3: Enhanced Shared Hooks

### Overview
Upgrade `usePollingInterval` with tab-return immediate fetch (with dedup guard), add `isFetching` and event dispatching to `usePoll`. Migrate `useActivityFeed` to use the shared hook.

### Implementation:

#### 1. Enhanced `usePollingInterval` — Tab Return with Dedup Guard
**File**: `apps/web/src/hooks/use-polling-interval.ts`
**Changes**: Add visibility change listener that triggers immediate execution when data is stale, with a `fetchingRef` to prevent double-fetch from concurrent timer + visibility handler.

```tsx
'use client';

import { useEffect, useRef } from 'react';

interface UsePollingIntervalOptions {
  enabled?: boolean;
  onConnectionRetry?: boolean;
  lastSuccessAt?: Date | null;
}

export function usePollingInterval(
  fn: () => Promise<void>,
  intervalMs: number,
  options: UsePollingIntervalOptions = {},
) {
  const { enabled = true, onConnectionRetry = true, lastSuccessAt } = options;
  const fnRef = useRef(fn);
  fnRef.current = fn;
  const consecutiveErrorsRef = useRef(0);
  const lastSuccessAtRef = useRef(lastSuccessAt);
  lastSuccessAtRef.current = lastSuccessAt;
  const fetchingRef = useRef(false);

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
      if (fetchingRef.current) return;
      fetchingRef.current = true;
      try {
        await fnRef.current();
        consecutiveErrorsRef.current = 0;
      } catch {
        consecutiveErrorsRef.current += 1;
      } finally {
        fetchingRef.current = false;
      }
    };

    const schedule = () => {
      timer = setTimeout(async () => {
        if (cancelled) return;
        if (document.visibilityState === 'hidden') {
          if (!cancelled) schedule();
          return;
        }
        await execute();
        if (!cancelled) schedule();
      }, getInterval());
    };

    const handleVisibility = () => {
      if (cancelled) return;
      if (document.visibilityState !== 'visible') return;
      const last = lastSuccessAtRef.current;
      if (!last) return;
      const timeSinceSuccess = Date.now() - last.getTime();
      if (timeSinceSuccess > intervalMs * 2) {
        void execute();
      }
    };

    document.addEventListener('visibilitychange', handleVisibility);
    void execute().then(() => { if (!cancelled) schedule(); }).catch(() => { if (!cancelled) schedule(); });
    return () => {
      cancelled = true;
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [enabled, intervalMs]);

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

**Backward compatibility**: `lastSuccessAt` defaults to `undefined`. When undefined, `lastSuccessAtRef.current` is null/undefined, so the tab-return logic is inert. Existing consumers of `usePollingInterval` (`usePoll`, `useNotifications`) are unaffected until they opt in. The return type remains `void` (no breaking change).

**Behavior note**: `usePollingInterval` calls `execute()` immediately on effect run (then schedules subsequent polls). When the activity feed's `enabled` flips from `false` to `true` (after initial load completes), the effect re-runs and polls immediately. This is intentional — it replaces the old `setInterval` behavior with a faster first-poll (no waiting one full interval).

#### 2. Enhanced `usePoll` — Connection Reporting + lastSuccessAt Passthrough
**File**: `apps/web/src/hooks/use-poll.ts`
**Changes**: Pass `lastSuccessAt` to `usePollingInterval` for tab-return logic. Add `isFetching` state and event dispatching for HeartbeatBar. Connection status reporting is handled by existing `ConnectionWiring` (no direct calls needed).

```tsx
'use client';

import { useCallback, useRef, useState } from 'react';
import { usePollingInterval } from '@/hooks/use-polling-interval';

export function usePoll<T>(
  fn: () => Promise<T>,
  intervalMs: number,
  enabled = true,
) {
  const [data, setData] = useState<T | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<unknown>(null);
  const [isStale, setIsStale] = useState(false);
  const [isWarning, setIsWarning] = useState(false);
  const [isFetching, setIsFetching] = useState(false);
  const [lastSuccessAt, setLastSuccessAt] = useState<Date | null>(null);
  const consecutiveErrorsRef = useRef(0);
  const fnRef = useRef(fn);
  fnRef.current = fn;

  // NOTE: usePoll does NOT directly call recordSuccess/recordFailure on ConnectionStatusProvider.
  // ConnectionWiring already reports success/failure for ALL API calls through the api-client layer.
  // Adding direct reporting here would DOUBLE-COUNT failures, causing degraded/disconnected
  // thresholds to fire at 50% of intended failure count (2 actual failures = 4 counted > threshold 3).
  // The existing ConnectionWiring handles connection status; usePoll handles per-widget UI state only.

  const execute = useCallback(async () => {
    setIsFetching(true);
    try {
      const result = await fnRef.current();
      setData(result);
      setError(null);
      setIsStale(false);
      setIsWarning(false);
      setLastSuccessAt(new Date());
      consecutiveErrorsRef.current = 0;
    } catch (e) {
      setError(e);
      consecutiveErrorsRef.current += 1;
      if (consecutiveErrorsRef.current >= 3) {
        setIsStale(true);
        setIsWarning(false);
      } else if (consecutiveErrorsRef.current >= 1) {
        setIsWarning(true);
      }
      throw e;
    } finally {
      setLoading(false);
      setIsFetching(false);
    }
  }, []);

  usePollingInterval(execute, intervalMs, { enabled, lastSuccessAt });

  return {
    data,
    loading,
    error,
    refresh: execute,
    setData,
    isStale,
    isWarning,
    isFetching,
    lastSuccessAt,
  };
}
```

**Note on connection status reporting**: `usePoll` does NOT directly report to `ConnectionStatusProvider`. The existing `ConnectionWiring` component (already in the dashboard layout) hooks into the API client's `setConnectionListener` and reports success/failure for every API call — including those made by `usePoll` consumers. Adding direct `recordSuccess`/`recordFailure` calls in `usePoll` would double-count failures and cause the degraded threshold (3) to fire after only 2 actual failures. `usePoll` tracks its own `consecutiveErrorsRef` purely for per-widget `isStale`/`isWarning` UI state.

**Note on double error counting (usePollingInterval vs usePoll)**: Both hooks track consecutive errors independently. `usePollingInterval`'s counter controls exponential backoff timing. `usePoll`'s counter controls `isStale`/`isWarning` UI state. These serve different purposes and don't interfere.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `usePollingInterval`: `fetchingRef` prevents concurrent execute calls (simulate visibility + timer overlap)
- `usePollingInterval`: immediate execute fires on visibility change when `lastSuccessAt` is > 2x interval ago
- `usePollingInterval`: NO execute on visibility change when data is fresh (< 2x interval)
- `usePollingInterval`: visibility listener cleaned up on unmount
- `usePoll`: does NOT directly call `recordSuccess`/`recordFailure` (ConnectionWiring handles this)
- `usePoll`: passes `lastSuccessAt` to `usePollingInterval` options
- `usePoll`: `isFetching` transitions true/false around each execute cycle
- Backward compat: `usePollingInterval` with no `lastSuccessAt` option behaves identically to previous version

#### Integration Tests:
- Tab return: mock `document.visibilityState`, set `lastSuccessAt` to 3 min ago, fire visibilitychange → verify execute called once (not twice)
- `usePoll` + `ConnectionWiring`: verify connection status transitions to degraded after 3 consecutive API failures (handled by ConnectionWiring, not usePoll directly)

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/web type-check` passes
- [ ] `pnpm --filter @tinyops/web lint` passes
- [ ] All Phase 3 unit tests pass
- [ ] Grep confirms `usePollingInterval` only imported by `usePoll`, `useNotifications`, and `useActivityFeed`

#### Manual Verification:
- [ ] Leave any dashboard tab hidden for 5+ minutes, return — data refreshes immediately (one request in Network tab, not two)
- [ ] Activity feed: kill API, wait 3 min, verify polling actually stops (no requests in Network tab)
- [ ] Activity feed: trigger global retry (ConnectionBanner "Retry") — feed recovers automatically
- [ ] All existing polling behavior unchanged (PR Health, Policies enforcement health poll as before)

---

## Phase 4: HeartbeatBar + DataFreshness Components

### Overview
Create two new UX components that integrate with the EXISTING `ConnectionStatusProvider`. HeartbeatBar provides ambient fetch-activity awareness. DataFreshness provides per-widget staleness visibility with contextual messaging.

### Implementation:

#### 1. HeartbeatBar Component
**File**: `apps/web/src/components/ui/heartbeat-bar.tsx` (new)
**Changes**: 2px ambient bar showing fetch activity and connection state. Uses gradient per UX review spec. Implements fill (200ms) + hold (400ms minimum) + fade (500ms) cycle.

```tsx
'use client';

import { useState, useEffect, useRef } from 'react';
import { useReducedMotion } from 'framer-motion';
import { useConnectionStatus } from '@/components/providers/connection-status-provider';
import { cn } from '@/lib/utils';

export function HeartbeatBar() {
  const { status } = useConnectionStatus();
  const reducedMotion = useReducedMotion();
  const [fetchActive, setFetchActive] = useState(false);
  const fetchCountRef = useRef(0);
  const holdTimerRef = useRef<ReturnType<typeof setTimeout>>();
  const [showBar, setShowBar] = useState(false);

  // Listen for fetch activity via custom events dispatched by usePoll
  useEffect(() => {
    const handleStart = () => {
      fetchCountRef.current++;
      setFetchActive(true);
      setShowBar(true);
      clearTimeout(holdTimerRef.current);
    };
    const handleEnd = () => {
      fetchCountRef.current--;
      if (fetchCountRef.current <= 0) {
        fetchCountRef.current = 0;
        setFetchActive(false);
        // Hold for minimum 400ms after last fetch ends, then fade
        holdTimerRef.current = setTimeout(() => setShowBar(false), 400);
      }
    };
    window.addEventListener('poll-fetch-start', handleStart);
    window.addEventListener('poll-fetch-end', handleEnd);
    return () => {
      window.removeEventListener('poll-fetch-start', handleStart);
      window.removeEventListener('poll-fetch-end', handleEnd);
      clearTimeout(holdTimerRef.current);
    };
  }, []);

  // Determine visual state
  const state = fetchActive || showBar
    ? 'fetching'
    : status === 'degraded' ? 'degraded'
    : status === 'disconnected' ? 'disconnected'
    : 'idle';

  return (
    <div
      className="h-[2px] w-full relative overflow-hidden"
      role="status"
      aria-label={
        state === 'fetching' ? 'Refreshing data' :
        state === 'degraded' ? 'Connection unstable' :
        state === 'disconnected' ? 'Connection lost' :
        'Connected'
      }
    >
      <div
        className={cn(
          'absolute inset-0 h-full origin-left',
          reducedMotion
            ? 'transition-opacity duration-200 scale-x-100'
            : 'transition-[transform,opacity] duration-200 ease-out',
          !reducedMotion && state === 'idle' && 'opacity-0 scale-x-0',
          !reducedMotion && state === 'fetching' && 'opacity-100 scale-x-100',
          !reducedMotion && state === 'degraded' && 'opacity-100 scale-x-[0.4]',
          !reducedMotion && state === 'disconnected' && 'opacity-100 scale-x-100',
          reducedMotion && state === 'idle' && 'opacity-0',
          reducedMotion && state !== 'idle' && 'opacity-100',
        )}
        style={{
          background: state === 'disconnected'
            ? 'rgb(var(--danger-base))'
            : state === 'degraded'
              ? 'rgb(var(--warning-base))'
              : 'linear-gradient(90deg, transparent, rgb(var(--accent-base)), transparent)',
          ...(state === 'idle' && !reducedMotion ? { transition: 'opacity 500ms ease-out, transform 500ms ease-out' } : {}),
        }}
      />
      {state === 'degraded' && !reducedMotion && (
        <div
          className="absolute inset-0 h-full origin-left scale-x-[0.4] animate-[heartbeat-pulse_3s_ease-in-out_infinite]"
          style={{ background: 'rgb(var(--warning-base))' }}
        />
      )}
    </div>
  );
}
```

#### 2. Dispatch Fetch Events from usePoll
**File**: `apps/web/src/hooks/use-poll.ts`
**Changes**: Dispatch `poll-fetch-start` and `poll-fetch-end` custom events for HeartbeatBar.

**Design boundary**: HeartbeatBar intentionally only reflects background polling activity (via `usePoll`), NOT user-initiated operations like bulk actions or manual saves. User-initiated operations have their own dedicated UX (floating action bar spinner, button loading states). The HeartbeatBar communicates "the system is alive and maintaining freshness" — mixing in user-triggered requests would muddy this semantic.

```tsx
// In execute callback, add dispatches:
const execute = useCallback(async () => {
  setIsFetching(true);
  window.dispatchEvent(new Event('poll-fetch-start'));
  try {
    // ... existing logic
  } finally {
    setLoading(false);
    setIsFetching(false);
    window.dispatchEvent(new Event('poll-fetch-end'));
  }
}, []);
```

#### 3. HeartbeatBar Keyframes (Tailwind config)
**File**: `apps/web/tailwind.config.ts`
**Changes**: Add heartbeat-pulse keyframe with asymmetric rhythm.

```ts
// Add to theme.extend.keyframes:
'heartbeat-pulse': {
  '0%, 70%, 100%': { opacity: '1' },
  '35%': { opacity: '0.4' },
},

// Add to theme.extend.animation:
'heartbeat-pulse': 'heartbeat-pulse 3s ease-in-out infinite',
```

#### 4. DataFreshness Component
**File**: `apps/web/src/components/ui/data-freshness.tsx` (new)
**Changes**: Per-widget staleness indicator with contextual messaging, `isFetching` awareness, screen-reader-friendly timestamps, and connection-aware behavior.

```tsx
'use client';

import { useState, useEffect, useMemo } from 'react';
import { useReducedMotion } from 'framer-motion';
import { RefreshCw, Loader2 } from 'lucide-react';
import { useConnectionStatus } from '@/components/providers/connection-status-provider';
import { cn } from '@/lib/utils';

interface DataFreshnessProps {
  lastSuccessAt: Date | null;
  isStale: boolean;
  isWarning: boolean;
  isFetching?: boolean;
  onRetry?: () => void;
  className?: string;
}

export function DataFreshness({ lastSuccessAt, isStale, isWarning, isFetching, onRetry, className }: DataFreshnessProps) {
  const reducedMotion = useReducedMotion();
  const { status: globalStatus } = useConnectionStatus();
  const [relativeTime, setRelativeTime] = useState('');

  useEffect(() => {
    if (!lastSuccessAt) return;
    const update = () => {
      const diffMs = Date.now() - lastSuccessAt.getTime();
      if (diffMs < 60_000) { setRelativeTime('just now'); return; }
      const mins = Math.floor(diffMs / 60_000);
      if (mins < 60) { setRelativeTime(`${mins}m ago`); return; }
      const hours = Math.floor(mins / 60);
      setRelativeTime(`${hours}h ago`);
    };
    update();
    // Faster updates when stale (10s) for responsiveness, 30s otherwise
    const interval = setInterval(update, isStale ? 10_000 : 30_000);
    return () => clearInterval(interval);
  }, [lastSuccessAt, isStale]);

  // Full-word timestamp for screen readers
  const ariaTime = useMemo(() => {
    if (!lastSuccessAt) return 'unknown';
    const diffMs = Date.now() - lastSuccessAt.getTime();
    if (diffMs < 60_000) return 'less than a minute ago';
    const mins = Math.floor(diffMs / 60_000);
    if (mins === 1) return 'one minute ago';
    if (mins < 60) return `${mins} minutes ago`;
    const hours = Math.floor(mins / 60);
    if (hours === 1) return 'one hour ago';
    return `${hours} hours ago`;
  }, [lastSuccessAt]);

  // Suppress when ConnectionBanner is already showing the global problem.
  // DataFreshness is for per-widget staleness when the global connection is fine.
  if (globalStatus === 'disconnected' || globalStatus === 'degraded') return null;

  // Only show when stale or warning (per-widget issue while globally connected)
  if (!isStale && !isWarning) return null;

  // Contextual messaging (not raw timestamps)
  const message = isStale
    ? `Connection issue — last refreshed ${relativeTime}`
    : `Data may be outdated — last refreshed ${relativeTime}`;

  return (
    <div
      className={cn(
        'flex items-center gap-1.5 text-xs transition-opacity transition-colors',
        reducedMotion ? 'duration-0' : 'duration-300',
        isStale ? 'text-warning' : 'text-content-tertiary',
        className,
      )}
      role="status"
      aria-live="polite"
      aria-label={`Data last updated ${ariaTime}${isStale ? '. Connection may be lost.' : ''}`}
    >
      <span>{message}</span>
      {isFetching && isStale ? (
        <span className="inline-flex items-center gap-0.5 text-content-tertiary">
          <Loader2 className="h-2.5 w-2.5 animate-spin" />
          <span>Refreshing...</span>
        </span>
      ) : onRetry ? (
        <button
          onClick={onRetry}
          className="inline-flex items-center gap-0.5 text-accent hover:text-accent/80 transition-colors"
          aria-label="Refresh data now"
        >
          <RefreshCw className="h-2.5 w-2.5" />
          <span>Refresh</span>
        </button>
      ) : null}
    </div>
  );
}
```

#### 5. Wire HeartbeatBar into Dashboard Layout
**File**: `apps/web/src/app/(dashboard)/layout.tsx`
**Changes**: Add HeartbeatBar after existing LoadingBar. Do NOT replace or duplicate ConnectionBanner — it already exists.

```tsx
// Add import:
import { HeartbeatBar } from '@/components/ui/heartbeat-bar';

// Add after LoadingBar:
<LoadingBar />
<HeartbeatBar />
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- HeartbeatBar: renders with `opacity-0` when `status === 'connected'` and no fetches
- HeartbeatBar: shows gradient fill when `poll-fetch-start` event fires
- HeartbeatBar: holds for 400ms minimum after fetch completes before fading
- HeartbeatBar: shows amber pulse when `status === 'degraded'`
- HeartbeatBar: shows full red when `status === 'disconnected'`
- HeartbeatBar: `aria-label` matches current state
- HeartbeatBar: `aria-label` provides accessible name for screen readers (no `title` tooltip — rely on behavior being self-evident)
- HeartbeatBar: no layout shift (element is always 2px, uses transform not width)
- DataFreshness: hidden when `!isStale && !isWarning` (only shows for per-widget staleness)
- DataFreshness: hidden when `globalStatus === 'disconnected'` or `'degraded'` (ConnectionBanner handles global)
- DataFreshness: shows contextual message when stale (not raw timestamp)
- DataFreshness: shows "Refreshing..." when `isFetching && isStale`
- DataFreshness: shows "Refresh" button (not "Retry") when `onRetry` provided
- DataFreshness: `aria-label` uses full-word timestamps ("three minutes ago" not "3m")
- DataFreshness: suppresses rendering when `globalStatus === 'disconnected'` (ConnectionBanner handles global)
- DataFreshness: 10s update interval when stale, 30s when just warning
- DataFreshness: reduced motion disables transition animations

#### Integration Tests:
- HeartbeatBar + usePoll: trigger usePoll execute, verify `poll-fetch-start`/`poll-fetch-end` events
- DataFreshness + ConnectionStatusProvider: simulate 5 failures → verify DataFreshness shows

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/web type-check` passes
- [ ] `pnpm --filter @tinyops/web lint` passes
- [ ] `pnpm --filter @tinyops/web build` succeeds
- [ ] All Phase 4 unit tests pass
- [ ] DataFreshness uses `text-xs` (12px) for readable actionable content (not `text-2xs` which is 10px)

#### Manual Verification:
- [ ] HeartbeatBar: briefly fills with gradient during background fetches (visible for 600ms+ total)
- [ ] HeartbeatBar: amber asymmetric pulse when API is degraded
- [ ] HeartbeatBar: static red when API is disconnected
- [ ] HeartbeatBar: respects `prefers-reduced-motion` (opacity only)
- [ ] HeartbeatBar: no native tooltip on hover (intentional — `aria-label` covers accessibility)
- [ ] HeartbeatBar: no 2px layout shift (always present in DOM)
- [ ] DataFreshness: shows contextual "Connection issue — last refreshed Xm ago" message
- [ ] DataFreshness: shows "Refreshing..." when actively retrying in stale state
- [ ] DataFreshness: suppressed when ConnectionBanner is visible (global outage handled by banner, no redundant per-widget messages)
- [ ] Existing ConnectionBanner behavior unchanged (shows "Reconnecting..." for degraded, "Connection interrupted." for disconnected)

---

## Phase 5: Integration & Polish

### Overview
Wire DataFreshness into key pages, add toast dedup, add `aria-busy` on data containers, and handle all remaining edge cases.

### Implementation:

#### 1. DataFreshness on PR Health Page
**File**: `apps/web/src/app/(dashboard)/dashboard/pr-health/page.tsx`
**Changes**: Destructure `isStale`, `isWarning`, `isFetching`, `lastSuccessAt` from `usePoll` and wire DataFreshness.

```tsx
import { DataFreshness } from '@/components/ui/data-freshness';

// Destructure from usePoll (line 86-90):
const { data: packAnalytics, refresh: refreshAnalytics, isStale: analyticsStale, isWarning: analyticsWarning, isFetching: analyticsFetching, lastSuccessAt: analyticsLastSuccess } = usePoll<PackAnalytics>(
  () => apiClient.getPackAnalytics(PR_HEALTH_PACK_ID, period, repoArg),
  60_000,
  packStatus?.activated ?? false,
);

// Add near health score display:
<DataFreshness
  lastSuccessAt={analyticsLastSuccess}
  isStale={analyticsStale}
  isWarning={analyticsWarning}
  isFetching={analyticsFetching}
  onRetry={refreshAnalytics}
/>

// Add aria-busy on data container:
<section aria-busy={analyticsFetching}>
  {/* health score and findings content */}
</section>
```

#### 2. DataFreshness on Policies Page
**File**: `apps/web/src/app/(dashboard)/policies/page.tsx`
**Changes**: Destructure from enforcement health `usePoll` and wire DataFreshness.

```tsx
import { DataFreshness } from '@/components/ui/data-freshness';

// Update usePoll destructure (line 357-360):
const { data: enforcementHealth, isStale: healthStale, isWarning: healthWarning, isFetching: healthFetching, lastSuccessAt: healthLastSuccess, refresh: refreshHealth } = usePoll<EnforcementHealthResponse>(
  () => apiClient.getEnforcementHealth(),
  60_000,
);

// Add near enforcement health section:
<DataFreshness
  lastSuccessAt={healthLastSuccess}
  isStale={healthStale}
  isWarning={healthWarning}
  isFetching={healthFetching}
  onRetry={refreshHealth}
/>
```

#### 3. DataFreshness on Activity Feed
**File**: Consumer component of `useActivityFeed`
**Changes**: Wire new `isStale` and `lastSuccessAt` from the updated hook.

```tsx
import { DataFreshness } from '@/components/ui/data-freshness';

const { events, isStale, lastSuccessAt, refresh, error, ... } = useActivityFeed();

// Add indicator:
<DataFreshness
  lastSuccessAt={lastSuccessAt}
  isStale={isStale}
  isWarning={false}
  onRetry={refresh}
/>

// When error is set (circuit breaker tripped), show alongside DataFreshness:
{error && (
  <div className="text-xs text-warning flex items-center gap-2">
    <span>{error}</span>
    <button onClick={refresh} className="text-accent hover:underline">Resume</button>
  </div>
)}
```

#### 4. Toast Dedup for Deploy Safety Events
**File**: `apps/web/src/app/(dashboard)/dashboard/deploy-safety/settings/page.tsx`
**Changes**: Use toast IDs so rapid events replace rather than stack.

```tsx
// All deploy-related toasts use IDs:
toast.success('Deploy monitoring updated', { id: 'deploy-safety-config' });
toast.error('Failed to load settings...', { id: 'deploy-safety-load-error', ... });
toast.error(`Failed to save ${failures.length} rule toggle(s)...`, { id: 'deploy-safety-toggle-error' });
toast.warning('Some settings may not have saved correctly', { id: 'deploy-safety-save-warning', ... });
```

#### 5. Stale Tab-Return Visual Feedback
**File**: `apps/web/src/components/ui/heartbeat-bar.tsx`
**Changes**: When returning from severely stale state (5+ minutes), hold the HeartbeatBar visible with a shimmer for the duration of the fetch.

```tsx
// Add to HeartbeatBar: listen for stale-return event
useEffect(() => {
  const handler = () => {
    setShowBar(true);
    clearTimeout(holdTimerRef.current);
    // Hold until fetch completes — the poll-fetch-end event will trigger fade
  };
  window.addEventListener('poll-stale-return', handler);
  return () => window.removeEventListener('poll-stale-return', handler);
}, []);
```

**File**: `apps/web/src/hooks/use-polling-interval.ts`
**Changes**: Dispatch `poll-stale-return` event when tab returns after 5+ minutes.

```tsx
// In handleVisibility, when very stale:
const handleVisibility = () => {
  if (cancelled) return;
  if (document.visibilityState !== 'visible') return;
  const last = lastSuccessAtRef.current;
  if (!last) return;
  const timeSinceSuccess = Date.now() - last.getTime();
  if (timeSinceSuccess > 5 * 60_000) {
    window.dispatchEvent(new Event('poll-stale-return'));
  }
  if (timeSinceSuccess > intervalMs * 2) {
    void execute();
  }
};
```

#### 6. ConnectionBanner Enhancement — Spring Physics + Asymmetric Timing
**File**: `apps/web/src/components/dashboard/connection-banner.tsx`
**Changes**: Update animation transitions for premium feel. Extend recovery toast hold.

```tsx
// Update motion transitions (replace existing transition prop):
<motion.div
  initial={shouldReduceMotion ? { opacity: 1 } : { height: 0, opacity: 0 }}
  animate={{ height: 36, opacity: 1 }}
  exit={shouldReduceMotion ? { opacity: 0 } : { height: 0, opacity: 0 }}
  transition={shouldReduceMotion
    ? { duration: 0 }
    : {
        height: { type: 'spring', stiffness: 400, damping: 30 },
        opacity: { duration: 0.15 },
      }
  }
  // ... rest unchanged
/>

// Update recovery toast duration (line 24):
if (duration > 30_000) {
  toast.success('Reconnected. Data is current.', { duration: 3500 });
}
```

**Note on focus management**: Do NOT add `autoFocus` to any button in the banner. The existing `aria-live="polite"` handles screen reader announcement. Users discover the retry button via natural tab order.

#### 7. Accessibility: aria-busy on Data Containers
Apply `aria-busy` pattern on all pages using `usePoll`:

```tsx
// Pattern for all data containers:
<section aria-busy={isFetching} aria-live="polite">
  {/* data content */}
</section>
```

Apply to: PR Health score section, Policies list, Activity feed list.

#### 8. Sleep/Wake Edge Case
The tab-return logic from Phase 3 handles this correctly. When a laptop sleeps and wakes, `visibilitychange` fires. If `lastSuccessAt` is > 2x interval, immediate fetch triggers. If > 5 minutes, `poll-stale-return` event makes HeartbeatBar hold visible during the catch-up fetch. The `fetchingRef` guard prevents double-fetch.

#### 9. Rapid Navigation Edge Case
All `usePoll` consumers benefit from `usePollingInterval`'s `cancelled` flag set on cleanup. The `fetchIdRef` pattern in policies page guards against stale responses. The `mountedRef` from Phase 1 guards state updates after unmount. No additional work needed.

#### 10. Tab-Return Does Not Blow Away Unsaved Work
The tab-return fetch only refreshes background-polled data (analytics, enforcement health, activity feed). It does NOT refresh the main policy list (which uses manual `fetchInitial` triggered by filter/page changes) or any active editor state. Modals remain open because they live in component state, not in polled data.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- DataFreshness on PR Health: renders when `analyticsStale` is true
- DataFreshness on Policies: renders when `healthStale` is true
- Toast dedup: verify all deploy safety toasts use consistent IDs
- `poll-stale-return` event dispatched when tab returns after 5+ minutes
- HeartbeatBar holds visible when `poll-stale-return` fires (doesn't fade until fetch ends)
- `aria-busy` present on data containers during fetch
- ConnectionBanner uses spring transition for entrance

#### Integration Tests:
- Full flow: simulate 5+ poll errors → verify HeartbeatBar red + ConnectionBanner visible + DataFreshness on all pages
- Recovery: go offline → online → verify ConnectionBanner shows "Reconnected" toast for 3.5s
- Stale tab return: hide tab 6 min, return → verify HeartbeatBar holds visible during fetch

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/web type-check` passes
- [ ] `pnpm --filter @tinyops/web lint` passes
- [ ] `pnpm --filter @tinyops/web build` succeeds
- [ ] All Phase 5 unit tests pass
- [ ] All prior phase tests still pass
- [ ] `aria-busy` present in PR Health, Policies, Activity feed (grep verification)

#### Manual Verification:
- [ ] PR Health: DataFreshness shows contextual stale message after API disconnection
- [ ] Policies: DataFreshness shows on enforcement health stale
- [ ] Activity feed: shows "paused" state with "Resume" button
- [ ] Activity feed: auto-recovers when ConnectionBanner "Retry" is clicked
- [ ] Deploy Safety: rapid "Test Endpoint" clicks produce only one toast (replacement via ID)
- [ ] Full offline simulation (DevTools): HeartbeatBar red, ConnectionBanner visible, DataFreshness on all widgets
- [ ] Sleep/wake: close laptop 5 min, open → HeartbeatBar holds during catch-up fetch, data refreshes
- [ ] Reduced motion: all animations opacity-only or instant
- [ ] Screen reader (VoiceOver): DataFreshness announces "Data last updated three minutes ago. Connection may be lost."
- [ ] Screen reader: ConnectionBanner announced on appear (aria-live="polite")
- [ ] No layout shift: HeartbeatBar always 2px, ConnectionBanner uses height animation
- [ ] Tab return after editing policy (modal open): modal stays open, background data refreshes behind it
- [ ] Existing ConnectionBanner behavior unchanged (dismiss, retry, persistent after 3 retries)

---

## Testing Strategy

Tests are integrated into each phase above using TDD. Each phase includes:
- Unit tests for individual functions/hooks
- Integration tests for connected behavior
- Manual verification for UX correctness

Key testing patterns:
- Use `@testing-library/react` `renderHook` for hook tests
- Use `vi.useFakeTimers()` for timer-based logic
- Mock `document.visibilityState` for visibility tests
- Mock `navigator.onLine` for online/offline tests
- Use `act()` around state updates in hook tests
- Mock custom events (`poll-fetch-start`, `poll-fetch-end`, `poll-stale-return`, `connection-retry`)

---

## Performance Considerations

- **HeartbeatBar**: All animations use `transform` and `opacity` only (GPU-composited, no layout/paint). Degraded state uses `scaleX(0.4)` not `w-[40%]` to stay on compositor thread.
- **DataFreshness**: 10s/30s interval for relative time updates — minimal overhead. Contextual messaging computed from simple Date math.
- **Custom Events**: `poll-fetch-start`/`poll-fetch-end` are lightweight DOM events dispatched synchronously. No serialization cost.
- **Tab-return fetch**: Deduplicated by `fetchingRef` guard — impossible to double-fetch.
- **No new network requests**: All changes optimize existing polling, never add new endpoints.
- **HeartbeatBar always in DOM**: 2px element with `opacity-0` doesn't trigger paint when hidden.

---

## Quality Rules Compliance

| Rule | Relevant? | How Satisfied |
|------|-----------|---------------|
| QR-001: No sequential loop updates | No | No DB operations |
| QR-002: All queries must have limits | No | No new queries |
| QR-003: No raw parseInt | No | No parseInt usage |
| QR-004: JSONB typed access | No | No JSONB access |
| QR-005: Rate limiting fail closed | No | Client-side only |
| QR-006: Dedup TTL checks | No | No dedup logic |
| QR-007: Token format validation | No | No token handling |
| QR-008: Public endpoint protection | No | No endpoints |
| QR-009: Fire-and-forget error logging | Yes | Activity feed's empty catch replaced with error tracking + rethrow. All new catch blocks set error state. |
| QR-010: Timeout guards | Yes | PR scan adds TTL ref check. usePollingInterval caps backoff at 60s. Payment recovery has 10s fallback timeout. |
| QR-011: Transaction ordering | No | No transactions |
| QR-012: Enum/constant usage | Yes | Uses existing `'connected' | 'degraded' | 'disconnected'` from ConnectionStatusProvider |
| QR-013: Centralized config | No | No env vars accessed |
| QR-014: State conflation | Yes | Payment recovery eliminates flag-based coordination. Bulk action uses ref guard. Activity feed separates `paused` from `isStale`. |
| QR-015: N+1 queries | No | No new queries |

---

## ESLint Rules Compliance

| ESLint Rule | Maps To | Impact |
|-------------|---------|--------|
| `tinyops/no-parseint-without-validation` | QR-003 | No parseInt in changes |
| `tinyops/no-unbounded-query` | QR-002 | No DB queries |
| `tinyops/no-await-in-loop` | QR-001 | No await-in-loop |
| `tinyops/no-new-map-without-bounded` | QR-005 | Existing Maps in bulk action are ephemeral local scope (GC'd on function exit) |
| `no-restricted-syntax` (process.env) | QR-013 | No process.env access |
| `no-restricted-syntax` (empty catch) | QR-009 | **Removes** the empty catch in useActivityFeed. All new catch blocks either rethrow or set error state. |

---

## Changelog

**Include entry:** Yes
**Reason:** Fixes user-visible reliability issues and adds visible connection state UX
**Category:** fix
**Draft title:** "Dashboard reliability & connection awareness"
**Draft summary:** "Your dashboard now stays fast even after hours of use. Bulk policy actions are more reliable. A new status bar shows when your data is refreshing — and tells you immediately if there's a connection issue."

---

## Migration Notes

No database migrations. No API changes. Purely client-side.

**Additive hook changes (non-breaking):**
- `useActivityFeed` now returns `isStale: boolean` and `lastSuccessAt: Date | null` (new fields, additive)
- `usePoll` now returns `isFetching: boolean` (new field, additive)
- `usePollingInterval` accepts optional `lastSuccessAt` in options (inert when not provided)

**Existing infrastructure unchanged:**
- `ConnectionStatusProvider` — no changes to context shape or thresholds
- `ConnectionBanner` — only animation timing updated (spring entrance, longer recovery toast)
- `ConnectionWiring` — no changes
- `LoadingBar` — no changes (HeartbeatBar is separate, positioned after it)

---

## References

- Original issue: GitHub #498
- Business review: `.context/reviews/issue-498-business-review.md`
- UX review: `.context/reviews/issue-498-ux-review.md`
- Consumer review: `.context/reviews/issue-498-consumer-review.md`
- Round 1 reviews: `.context/reviews/issue-498-plan-senior-review-r1.md`, `*-consumer-review-r1.md`, `*-ux-review-r1.md`, `*-validation-r1.md`
- Core hook: `apps/web/src/hooks/use-polling-interval.ts`
- Core hook: `apps/web/src/hooks/use-poll.ts`
- Existing connection infra: `apps/web/src/components/providers/connection-status-provider.tsx`
- Existing connection banner: `apps/web/src/components/dashboard/connection-banner.tsx`
- Existing connection wiring: `apps/web/src/components/providers/connection-wiring.tsx`
- Similar pattern (correct): `apps/web/src/components/rules/webhook-listening-indicator.tsx` (tiered polling with timeout)
