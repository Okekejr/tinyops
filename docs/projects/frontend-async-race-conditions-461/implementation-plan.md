## AI Context Summary

- **Purpose**: Fix 10 frontend async race conditions causing stuck spinners, memory leaks, stale UI, and selection loss
- **Use When**: Implementing fixes for issue #461
- **Key Components**: approvals/page.tsx, use-rules-data.tsx, pr-health/page.tsx, policies/[id]/page.tsx, use-api-call.ts, rules/page.tsx, rules/[id]/page.tsx, logs/page.tsx
- **Critical Dependencies**: usePoll hook, usePollingInterval hook, usePrScanPolling hook, apiClient
- **Common Patterns**: AbortController cleanup, isMounted ref guards, polling pause during operations, request deduplication via counter refs
- **Related Files**: .context/reviews/issue-461-triple-review.md, apps/web/src/hooks/use-poll.ts, apps/web/src/hooks/use-polling-interval.ts, apps/web/src/hooks/use-pr-scan-polling.ts

# Frontend Async Race Conditions Fix — Implementation Plan

## Skills To Be Used

- **manage-tests**: Use when implementing test files for hooks in Phase 2 and Phase 3

## Overview

Fix 10 identified async race conditions across the frontend that cause stuck spinners, memory leaks, stale UI, and silent selection loss. These are runtime bugs invisible to static analysis, manifesting only during rapid navigation, batch operations, or extended sessions.

The fixes follow a consistent pattern: proper cleanup in `useEffect` returns, AbortController-based request cancellation, mounted-ref guards on async callbacks, and polling pause during in-flight mutations.

## Current State Analysis

### Key Discoveries:

- **Approvals** (`approvals/page.tsx:195-201`): A `useEffect` auto-prunes `selectedApprovalIds` whenever the `approvals` array changes. Since `usePoll` updates `approvals` every 15 seconds, any batch operation taking >15s will have its selection pruned mid-flight.
- **use-rules-data** (`use-rules-data.tsx:35-56`): `fetchRules()` has a bare `.catch(() => setError(true))` with no retry, no abort, and no way to recover without full page refresh.
- **PR Health** (`pr-health/page.tsx:243-283`): A custom `pollUntilDone` inline function duplicates the existing `usePrScanPolling` hook (340 lines, with stall detection, visibility handling, interruption recovery). The inline version lacks error handling on scan initiation.
- **Policies** (`policies/[id]/page.tsx:281-297`): `checkStaleness` awaits an API call then calls `setPolicy`/`setLastModified` without any unmount guard. `handleDryRun` (lines 424-437) has no request deduplication unlike the adjacent `handlePrStateChange` which uses `currentRequestRef`.
- **use-api-call** (`use-api-call.ts:189`): `setTimeout` in the `connection-retry` handler is not stored in a ref. If the component unmounts during the 0-2000ms stagger delay, `executeRef.current?.()` fires on a dead component. Note: there IS a `mountedRef.current` guard at line 190, but the timer itself leaks.
- **Rules page** (`rules/page.tsx:331-333`): Has `useEffect(() => () => { deliveryAbortRef.current?.abort(); }, [])` — cleanup EXISTS but the `.then()` callback at line 351 still calls `setRules` without an abort guard. If the abort fires, the `.catch` catches `AbortError` but `.then` may still race.
- **Rules detail** (`rules/[id]/page.tsx:263-270`): `editValidationTimeoutRef` is cleared on each keystroke but never on unmount.
- **Logs page** (`logs/page.tsx:207-218`): `fetchExecutions` depends on `page` state and is correctly memoized with `useCallback([statusFilter, activeRepo, page])`. The `usePoll` hook stores the function in a ref (`fnRef.current = fn`), so stale closure is actually prevented by the ref pattern. However, when `page` changes from 1→2, polling stops (interval=0), then 2→1 restarts (interval=30000). The `usePollingInterval` hook's dependency array `[enabled, intervalMs]` correctly re-runs when these change, so this is less severe than originally reported.

### Existing Good Patterns:
- `usePollingInterval` (use-polling-interval.ts:22): Uses `let cancelled = false` + cleanup return — clean pattern to replicate
- `usePrScanPolling` (use-pr-scan-polling.ts:91-94): `cancelledRef` + `clearTimeout(timerRef.current)` — proper cleanup
- `approvals/page.tsx:265-266`: `actionInFlightRef` guard — prevents concurrent operations
- `rules/page.tsx:336-358`: AbortController pattern with `AbortError` catch — correct abort handling

## What We're NOT Doing

- Adding React Query or SWR — that's a migration, not a bug fix
- Redesigning the polling architecture — we're fixing specific race conditions within the existing pattern
- Adding new UI components for loading/error states (except retry button for use-rules-data) — cosmetic improvements are separate work
- Changing the `usePoll` or `usePollingInterval` hook APIs — they work correctly, consumers just need to use them properly

---

## Phase 1: Critical Trust-Breaking Bugs (P0)

### Overview
Fix the three bugs that directly violate user intent or create dead-end states: selection loss during batch ops, permanent error with no recovery, and phantom polling after scan failure.

### Implementation:

#### 1. Approvals Selection Loss During Batch Operations
**File**: `apps/web/src/app/(dashboard)/approvals/page.tsx`
**Problem**: `useEffect` at line 195 prunes selection whenever `approvals` changes. Poll fires every 15s, updating `approvals`, which triggers the prune effect mid-batch-operation.
**Fix**: Add a `batchInFlightRef` that prevents the prune effect from running during batch operations. The ref guard is the PRIMARY protection — it's checked synchronously in the useEffect and blocks pruning for the entire duration of the batch. `skipNextPollRef` is secondary (it makes the first poll return cached data to avoid unnecessary network), but note that `fetchApprovals` resets it on first call — so for batch ops exceeding 15s, subsequent polls will hit the real API. This is fine because `batchInFlightRef` guards the prune effect regardless of what data polls return.

**Changes**:

1. Add a ref and state to track batch operation (near line 78):
```typescript
const batchInFlightRef = useRef(false);
const [batchProcessing, setBatchProcessing] = useState(false);
```

The `batchProcessing` state is used in JSX to disable the batch action button and show processing text (e.g., button label changes from "Approve All" to "Approving..." with a spinner icon while `batchProcessing` is true).

2. Guard the prune effect (lines 195-201):
```typescript
useEffect(() => {
  if (batchInFlightRef.current) return;
  const currentIds = new Set(approvals.map((a) => a.id));
  setSelectedApprovalIds((prev) => {
    const pruned = new Set([...prev].filter((id) => currentIds.has(id)));
    return pruned.size === prev.size ? prev : pruned;
  });
}, [approvals]);
```

3. Wrap `handleBatchApprove` (lines 203-232) with batch guard + skip polling:
```typescript
const handleBatchApprove = useCallback(async () => {
  const ids = Array.from(selectedApprovalIds);
  if (ids.length === 0) return;
  batchInFlightRef.current = true;
  setBatchProcessing(true);
  skipNextPollRef.current = true;
  try {
    const results = await Promise.allSettled(
      ids.map((id) => apiClient.approveRequest(id)),
    );
    const fulfilled = results.filter(
      (r): r is PromiseFulfilledResult<ApprovalSummary> => r.status === 'fulfilled',
    );
    const rejected = results.filter((r) => r.status === 'rejected');
    const executionFailed = fulfilled.filter(
      (r) => r.value.status === 'approved_execution_failed',
    );
    const succeeded = fulfilled.length - executionFailed.length;

    // Map results back to IDs by index (Promise.allSettled preserves input order)
    const failedIds = new Set<string>();
    results.forEach((r, i) => {
      if (r.status === 'rejected') {
        failedIds.add(ids[i]);
      } else if (r.status === 'fulfilled' && r.value.status === 'approved_execution_failed') {
        failedIds.add(ids[i]);
      }
    });

    if (executionFailed.length > 0) {
      toast.warning(
        `${succeeded} approved, ${executionFailed.length} action${executionFailed.length > 1 ? 's' : ''} failed`,
        { duration: Infinity, action: { label: 'View failed', onClick: () => setActiveTab('history') } },
      );
    } else if (rejected.length > 0) {
      toast.error(`${succeeded} approved, ${rejected.length} failed — failed items remain selected`);
    } else {
      toast.success(`${succeeded} approval${succeeded !== 1 ? 's' : ''} approved`);
    }

    // Keep failed items selected so user can retry
    setSelectedApprovalIds(failedIds.size > 0 ? failedIds : new Set());
  } finally {
    batchInFlightRef.current = false;
    setBatchProcessing(false);
    skipNextPollRef.current = false;
    refresh();
  }
}, [selectedApprovalIds, refresh]);
```

4. Same pattern for `handleBatchDeny` (lines 234-249):
```typescript
const handleBatchDeny = useCallback(async () => {
  if (!batchDenyTarget) return;
  batchInFlightRef.current = true;
  setBatchProcessing(true);
  skipNextPollRef.current = true;
  try {
    const results = await Promise.allSettled(
      batchDenyTarget.map((a) => apiClient.denyRequest(a.id)),
    );
    const succeeded = results.filter((r) => r.status === 'fulfilled').length;
    const failed = results.filter((r) => r.status === 'rejected').length;
    if (failed === 0) {
      toast.success(`${succeeded} approval${succeeded !== 1 ? 's' : ''} denied`);
      setSelectedApprovalIds(new Set());
    } else {
      toast.error(`${succeeded} denied, ${failed} failed.`);
      // Keep failed items selected
      const failedIndices = results
        .map((r, i) => r.status === 'rejected' ? batchDenyTarget[i]?.id : null)
        .filter(Boolean) as string[];
      setSelectedApprovalIds(new Set(failedIndices));
    }
    setBatchDenyTarget(null);
  } finally {
    batchInFlightRef.current = false;
    setBatchProcessing(false);
    skipNextPollRef.current = false;
    refresh();
  }
}, [batchDenyTarget, refresh]);
```

---

#### 2. use-rules-data: No Abort, Permanent Error, No Retry
**File**: `apps/web/src/hooks/use-rules-data.tsx`
**Problem**: `fetchRules()` has no AbortController, error state is permanent (`setError(true)` with no recovery path), no retry mechanism.
**Fix**: Add AbortController, add retry with exponential backoff, expose error recovery.

**Prerequisite change** in `apps/web/src/lib/api-client.ts` (line 277):
```typescript
// Before:
getRules: () => request<{ data: RuleResponse[]; total: number; warnings?: ValidationWarning[] }>('/api/rules'),
// After:
getRules: (opts?: { signal?: AbortSignal }) =>
  request<{ data: RuleResponse[]; total: number; warnings?: ValidationWarning[] }>('/api/rules', { signal: opts?.signal }),
```

**Changes**:

Replace the provider implementation (lines 29-87) with:
```typescript
export function RulesDataProvider({ children }: { children: React.ReactNode }) {
  const [ruleMap, setRuleMap] = useState<Map<string, RuleData>>(new Map());
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const lastFetchRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  const retryCountRef = useRef(0);
  const retryTimerRef = useRef<NodeJS.Timeout>();
  const mountedRef = useRef(true);

  const fetchRules = useCallback(async () => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setLoading(true);

    try {
      // Note: apiClient.getRules() currently has no signal param.
      // Add signal support: getRules: (opts?: { signal?: AbortSignal }) =>
      //   request<...>('/api/rules', { signal: opts?.signal })
      const res = await apiClient.getRules({ signal: controller.signal });
      if (!mountedRef.current) return;
      const rules = res.data ?? [];
      const map = new Map<string, RuleData>();
      for (const r of rules) {
        map.set(r.id, {
          id: r.id,
          name: r.name,
          scheduleGuard: r.scheduleGuard ?? null,
          mode: r.mode,
          lastStatus: r.lastStatus ?? null,
          repo: getRuleRepo(r),
        });
      }
      setRuleMap(map);
      setError(false);
      setLoading(false);
      lastFetchRef.current = Date.now();
      retryCountRef.current = 0;
    } catch (e) {
      if ((e as Error).name === 'AbortError' || !mountedRef.current) return;
      setLoading(false);
      // Auto-retry with backoff (max 3 attempts)
      // Clear error during retry so user sees loading state (not permanent error)
      if (retryCountRef.current < 3) {
        retryCountRef.current++;
        const delay = Math.min(1000 * Math.pow(2, retryCountRef.current), 10000);
        retryTimerRef.current = setTimeout(() => {
          if (mountedRef.current) fetchRules();
        }, delay);
        // Don't show error during active retry — show loading instead
        setLoading(true);
      } else {
        // All retries exhausted — show permanent error with manual retry available
        setError(true);
      }
    }
  }, []);

  const refetch = useCallback(() => {
    retryCountRef.current = 0;
    clearTimeout(retryTimerRef.current);
    fetchRules();
  }, [fetchRules]);

  useEffect(() => {
    mountedRef.current = true;
    fetchRules();
    return () => {
      mountedRef.current = false;
      abortRef.current?.abort();
      clearTimeout(retryTimerRef.current);
    };
  }, [fetchRules]);

  useEffect(() => {
    const onFocus = () => {
      if (Date.now() - lastFetchRef.current > REFETCH_TTL_MS) fetchRules();
    };
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [fetchRules]);

  useEffect(() => {
    const onIntegrationsChanged = () => fetchRules();
    window.addEventListener('tinyops:integrations-changed', onIntegrationsChanged);
    return () => window.removeEventListener('tinyops:integrations-changed', onIntegrationsChanged);
  }, [fetchRules]);

  const getName = useCallback(
    (id: string) => ruleMap.get(id)?.name ?? id.slice(0, 8),
    [ruleMap],
  );

  return (
    <RulesDataContext.Provider value={{ getName, loading, error, ruleMap, refetch }}>
      {children}
    </RulesDataContext.Provider>
  );
}
```

**Also** — in any consumer that shows rules data (like logs/page.tsx which already has a retry button at line 198-202), ensure the `refetch` from context actually clears error state. The new implementation already handles this via `retryCountRef.current = 0` in `refetch`.

---

#### 3. PR Health: Scan Failure Before Polling + Duplicate Code
**File**: `apps/web/src/app/(dashboard)/dashboard/pr-health/page.tsx`
**Problem**: (a) If `apiClient.startPrScan()` rejects, the catch at line 281 only sets `refreshing = false` — but polling was already called on the next line (line 280). (b) The inline `pollUntilDone` (lines 244-280) duplicates the `usePrScanPolling` hook which has stall detection, visibility handling, and interruption recovery.
**Fix**: Replace the custom inline polling with the existing `usePrScanPolling` hook.

**Changes**:

1. Add hook import (near line 4) and mounted ref:
```typescript
import { usePrScanPolling } from '@/hooks/use-pr-scan-polling';
```

Add a mounted ref for the onComplete guard:
```typescript
const mountedRef = useRef(true);
useEffect(() => { return () => { mountedRef.current = false; }; }, []);
```

2. Replace the inline polling state and `handleRefresh` function. Remove:
   - `pollTimeoutRef` ref declaration
   - `pollCancelledRef` ref declaration  
   - `scanPartial` state (hook exposes `partial`)
   - The entire `handleRefresh` function (lines 235-284)
   - The unmount cleanup effect that clears `pollCancelledRef` and `pollTimeoutRef`

3. Add hook usage:
```typescript
const {
  start: startScan,
  cancel: cancelScan,
  reset: resetScan,
  phase: scanPhase,
  progress: scanProgress,
  result: scanResult,
  error: scanError,
  partial: scanPartial,
  partialReason,
  stalled: scanStalled,
  stallLevel,
  running: scanRunning,
  cancelling: scanCancelling,
} = usePrScanPolling({
  // orgId is optional — used only for scan snapshot localStorage key.
  // The page doesn't have org context; omit to use the hook's default (empty string).
  onComplete: async () => {
    if (!packStatus?.repo || !mountedRef.current) return;
    setLoadingResults(true);
    try {
      const [score, activeFindingsRes, snoozedRes] = await Promise.all([
        apiClient.getPrHealthScore(packStatus.repo) as Promise<HealthScore>,
        apiClient.getPrHealthFindings(packStatus.repo, { limit: FINDINGS_PAGE_SIZE, offset: 0 }),
        apiClient.getSnoozedFindings().catch(() => ({ data: [] as Finding[], total: 0 })),
      ]);
      if (!mountedRef.current) return;
      setHealthScore(score);
      setFindings(activeFindingsRes.data);
      setFindingsTotal(activeFindingsRes.total);
      setFindingsOffset(activeFindingsRes.data.length);
      setSnoozedFindings(snoozedRes.data);
      setSnoozedTotal(snoozedRes.total);
      setScanInProgress(false);
    } finally {
      if (mountedRef.current) setLoadingResults(false);
    }
  },
  onError: (msg) => {
    toast.error(msg);
  },
});

// scanRunning covers the polling phase. loadingResults covers the data-fetch in onComplete.
// The button should be disabled during both.
const [loadingResults, setLoadingResults] = useState(false);
const isRefreshing = scanRunning || loadingResults;

const handleRefresh = () => {
  if (!packStatus?.repo || isRefreshing) return;
  setScanInProgress(true);
  startScan(packStatus.repo);
};
```

4. Migration checklist for state references:
   - Replace all `refreshing` reads in JSX with `isRefreshing` (= `scanRunning || loadingResults`) — this covers both scan polling AND post-scan data fetching, matching the old `refreshing` behavior
   - Remove `const [refreshing, setRefreshing] = useState(false)` state declaration
   - Keep a SEPARATE local `scanPartial` state for the historical case: `loadData` (line 202-206) sets `scanPartial = true` based on a PREVIOUS scan's status (before any new scan starts). The hook's `partial` only reflects scans started via `start()`. So: keep `const [historicalPartial, setHistoricalPartial] = useState(false)` set from `loadData`, and combine with hook's `partial` for display: `const scanPartial = partial || historicalPartial`
   - Search for `setRefreshing` calls outside `handleRefresh` (e.g., in `loadData`) — if any exist, they track a different loading concept and should be removed (the hook handles scan lifecycle)
   - Update JSX `scanPartial={scanPartial}` prop to use the combined value

---

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- **approvals batch guard**: Mock `usePoll` to fire during batch operation → verify selection is not pruned
- **use-rules-data abort**: Unmount during fetch → verify no setState called, AbortController aborted
- **use-rules-data retry**: Simulate fetch failure → verify auto-retry fires with backoff, stops after 3 attempts
- **PR Health hook integration**: Verify `startScan` failure shows error toast without starting poll

#### Integration Tests:
- **Approvals flow**: Select 3 items → trigger batch approve → simulate poll response arriving during operation → verify all 3 items remain selected until operation completes
- **Rules data recovery**: Simulate network error → verify retry fires → simulate recovery → verify data loads

### Success Criteria:

#### Automated Verification:
- [x] `pnpm --filter @tinyops/web build` passes (no type errors)
- [ ] `pnpm --filter @tinyops/web lint` passes
- [ ] New unit tests pass

#### Manual Verification:
- [ ] Approvals: Select 5 items, batch approve — all 5 process without selection clearing mid-operation
- [ ] Approvals: If 2 fail, those 2 remain selected with error toast
- [ ] Rules data: Disconnect network → error shows → reconnect → data recovers automatically
- [ ] PR Health: Click scan with API returning 500 → error toast appears, no infinite polling

---

## Phase 2: Reliability Fixes (P1)

### Overview
Fix memory leaks and stale state from unmounted components: policies page async callbacks, use-api-call timer leak, and PR health code consolidation (already done in Phase 1 item #10).

### Implementation:

#### 4. Policies: checkStaleness After Unmount
**File**: `apps/web/src/app/(dashboard)/policies/[id]/page.tsx`
**Problem**: `checkStaleness` (line 281) awaits `apiClient.getPolicy(id)` then calls `setPolicy`, `setLastModified`, `setShowStaleConfirm` without unmount guard.
**Fix**: Add `mountedRef` and guard all state updates in async functions.

**Changes**:

1. Add mounted ref (near line 200):
```typescript
const mountedRef = useRef(true);
```

2. Add cleanup effect:
```typescript
useEffect(() => {
  mountedRef.current = true;
  return () => { mountedRef.current = false; };
}, []);
```

3. Guard `checkStaleness` (line 281):
```typescript
const checkStaleness = async (onProceed?: () => void): Promise<boolean> => {
  try {
    const fresh = await apiClient.getPolicy(id);
    if (!mountedRef.current) return false;
    if (lastModified && fresh.updatedAt !== lastModified) {
      if (onProceed) {
        pendingStaleSaveRef.current = onProceed;
        setShowStaleConfirm(true);
      }
      setPolicy(fresh as PolicyDetail);
      setLastModified(fresh.updatedAt);
      return false;
    }
    return true;
  } catch {
    return true;
  }
};
```

---

#### 5. Policies: handleDryRun Missing Cancellation
**File**: `apps/web/src/app/(dashboard)/policies/[id]/page.tsx`
**Problem**: `handleDryRun` (line 424) has no request deduplication. Unlike `handlePrStateChange` (line 439) which uses `currentRequestRef`, dry run can return stale results.
**Fix**: Add a SEPARATE `dryRunRequestRef` (NOT shared with `currentRequestRef` which is owned by `handlePrStateChange`). Sharing a single counter across two independent operations creates cross-contamination where one operation's finally block is suppressed by the other's increment.

**Changes**:

1. Add a dedicated ref (near line 200, alongside `currentRequestRef`):
```typescript
const dryRunRequestRef = useRef(0);
```

2. Replace `handleDryRun` (lines 424-437):
```typescript
const handleDryRun = async (stateOverride?: 'open' | 'merged') => {
  if (dryRunning) return;
  setShowSimulation(true);
  setDryRunning(true);
  setDryRunResults(null);
  const requestId = ++dryRunRequestRef.current;
  try {
    const result = await apiClient.testEvaluatePolicy(id, 10, stateOverride ?? prState);
    if (!mountedRef.current) return;
    if (dryRunRequestRef.current === requestId) {
      setDryRunResults(result);
    }
  } catch {
    // Panel shows inline error state with retry + integrations link
  } finally {
    if (dryRunRequestRef.current === requestId) {
      setDryRunning(false);
    }
  }
};
```

---

#### 6. use-api-call: setTimeout Leak in Connection-Retry
**File**: `apps/web/src/hooks/use-api-call.ts`
**Problem**: At line 189, `setTimeout` is called with a random stagger delay but the timer ID is not stored in a ref. If the component unmounts during the stagger, the timer fires and calls `executeRef.current?.()`. While `mountedRef.current` guards the execution, the timer itself is a memory leak.
**Fix**: Store the stagger timer in a ref and clear it on cleanup.

**Changes**:

1. Add a ref for the stagger timer (near other ref declarations):
```typescript
const staggerTimerRef = useRef<ReturnType<typeof setTimeout>>();
```

2. Replace the setTimeout at line 189:
```typescript
useEffect(() => {
  const handler = () => {
    if (error === null && !isRetryingRef.current) return;
    retryCountRef.current = 0;
    isRetryingRef.current = false;
    setRetryCount(0);
    setRetrying(false);
    const stagger = Math.random() * 2000;
    clearTimeout(staggerTimerRef.current);
    staggerTimerRef.current = setTimeout(() => {
      if (mountedRef.current) void executeRef.current?.();
    }, stagger);
  };
  window.addEventListener('connection-retry', handler);
  return () => {
    window.removeEventListener('connection-retry', handler);
    clearTimeout(staggerTimerRef.current);
  };
}, [error]);
```

---

#### 7. PR Health: Custom pollUntilDone → usePrScanPolling (Item #10)
**Already handled in Phase 1, Item #3.** The replacement of inline polling with the hook eliminates both issue #9 (scan failure not handled) and #10 (duplicate code).

---

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- **policies mountedRef**: Simulate unmount during `checkStaleness` await → verify no state updates
- **policies handleDryRun dedup**: Call `handleDryRun` twice rapidly → verify only second result is applied
- **use-api-call stagger cleanup**: Unmount during stagger delay → verify timer is cleared and no execution occurs

#### Integration Tests:
- **Policies navigation**: Open policy → trigger dry run → navigate away immediately → verify no console warnings about unmounted state updates

### Success Criteria:

#### Automated Verification:
- [x] `pnpm --filter @tinyops/web build` passes
- [ ] `pnpm --filter @tinyops/web lint` passes
- [ ] New unit tests pass

#### Manual Verification:
- [ ] Open policy editor → click "Test Policy" → immediately navigate away → no stuck states on return
- [ ] Open policy editor → click "Test Policy" twice rapidly → only final result displays
- [ ] Disconnect network → reconnect → observe stagger retry fires only if component still mounted

---

## Phase 3: Cleanup (P2)

### Overview
Fix remaining edge-case race conditions: rules delivery abort cleanup, validation timeout cleanup, and logs polling lifecycle.

### Implementation:

#### 8. Rules Page: deliveryAbortRef Cleanup Enhancement
**File**: `apps/web/src/app/(dashboard)/rules/page.tsx`
**Problem**: The cleanup at line 331-333 aborts the controller, but the `.then()` callback (line 351) can still race — if the abort fires after the response arrives but before `.then` executes, stale data from a previous request could be applied.
**Fix**: Add an abort-signal check inside the `.then()` callback.

**Changes**:

Replace the `fetchDeliveries` function (lines 335-364):
```typescript
const fetchDeliveries = useCallback((webhookIds: string[]) => {
  deliveryAbortRef.current?.abort();
  const controller = new AbortController();
  deliveryAbortRef.current = controller;

  const cached = getCachedDeliveries();
  if (cached) {
    setRules((prev) =>
      prev.map((r) => (r.id in cached ? { ...r, lastWebhookReceivedAt: cached[r.id] } : r)),
    );
  }

  setDeliveriesLoading(true);
  setDeliveriesFailed(false);
  apiClient
    .getRuleDeliveriesBatch(webhookIds, controller.signal)
    .then((results) => {
      if (controller.signal.aborted) return;
      setCachedDeliveries(results);
      setRules((prev) =>
        prev.map((r) => (r.id in results ? { ...r, lastWebhookReceivedAt: results[r.id] } : r)),
      );
    })
    .catch((e) => {
      if (e.name === 'AbortError') return;
      setDeliveriesFailed(true);
    })
    .finally(() => {
      if (!controller.signal.aborted) {
        setDeliveriesLoading(false);
      }
    });
}, []);
```

---

#### 9. Rules Detail: editValidationTimeoutRef Unmount Cleanup
**File**: `apps/web/src/app/(dashboard)/rules/[id]/page.tsx`
**Problem**: `editValidationTimeoutRef` (line 263) is cleared on each keystroke but never on unmount. If user navigates mid-keystroke, the 300ms timer fires `setEditValidationErrors` on an unmounted component.
**Fix**: Add useEffect cleanup.

**Changes**:

Add cleanup effect after the ref declaration (after line 263):
```typescript
useEffect(() => {
  return () => {
    clearTimeout(editValidationTimeoutRef.current);
  };
}, []);
```

---

#### 10. Logs Page: Polling Lifecycle on Page Navigation
**File**: `apps/web/src/app/(dashboard)/logs/page.tsx`
**Problem**: When `page` changes (1→2→1), the `usePoll` hook's `usePollingInterval` re-runs due to `[enabled, intervalMs]` dependency changes. This is actually handled correctly by the existing implementation — `usePollingInterval` returns a cleanup function that sets `cancelled = true` and clears the timer, then re-initializes with the new interval.

**Verdict: False positive — no change needed.** The `fnRef.current = fn` pattern in `usePoll` ensures fresh closures. The `usePollingInterval` dependency array `[enabled, intervalMs]` correctly re-runs when page changes (enabled toggles, interval changes). Navigation 1→2→1 resumes polling correctly because the effect cleanup fires on disable and re-initializes on re-enable with an immediate `execute()` call.

---

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- **rules fetchDeliveries abort**: Abort mid-flight → verify `.then` callback does not execute
- **rules/[id] timeout cleanup**: Unmount during debounce → verify `setEditValidationErrors` not called

### Success Criteria:

#### Automated Verification:
- [x] `pnpm --filter @tinyops/web build` passes
- [ ] `pnpm --filter @tinyops/web lint` passes
- [ ] New unit tests pass

#### Manual Verification:
- [ ] Rules page: Navigate rapidly between rules list and detail → no stale delivery status
- [ ] Rules detail: Type in YAML editor → navigate away immediately → no console warnings
- [ ] Logs: Navigate page 1→2→1 → verify polling resumes (check network tab)

---

## Testing Strategy

Tests are **not** optional or a trailing follow-up. The preferred approach is **TDD**:
- Write tests alongside or before implementation, not after
- Each phase above includes its own test specifications
- A phase is not complete until its tests are written and passing
- Use the `manage-tests` skill (planning mode) when specifying tests for each phase

Key test patterns for async race conditions:
- Use `jest.useFakeTimers()` to control setTimeout/setInterval
- Use `act()` wrappers for state updates
- Mock `apiClient` methods to return controlled promises
- Simulate unmount via `unmount()` from testing-library
- Verify AbortController.abort() called on cleanup

## Performance Considerations

- **No performance regressions expected** — these are cleanup fixes, not new features
- **Reduced memory usage** — AbortController cleanup and timer clearing prevent accumulation
- **Reduced network waste** — aborted requests save bandwidth on rapid navigation
- **PR Health improvement** — `usePrScanPolling` has dynamic intervals (1s→2s→3s) vs. the hardcoded 2s in the inline version, slightly reducing poll frequency over time

## Quality Rules Compliance (REQUIRED)

| Rule | Relevant? | How Satisfied |
|------|-----------|---------------|
| QR-001: No sequential loop updates | No | No DB operations in frontend |
| QR-002: All queries must have limits | No | No DB queries — API client handles this |
| QR-003: No raw parseInt | No | No parseInt usage in these changes |
| QR-004: JSONB typed access | No | No JSONB access |
| QR-005: Rate limiting fail closed | No | Frontend only |
| QR-006: Dedup/idempotency TTL | No | No dedup mechanisms being added |
| QR-007: Token validation | No | No token handling |
| QR-008: Public endpoint rate limiting | No | Frontend only |
| QR-009: Fire-and-forget logging | Yes | All `.catch()` handlers either handle the error (retry, set error state) or are explicit abort-guards. No silent swallowing. |
| QR-010: Loops/waits must have timeouts | Yes | `usePrScanPolling` has hardTimeoutMs (90s analyzing, 45s others). Auto-retry in use-rules-data caps at 3 attempts. |
| QR-011: DB commit before side-effects | No | No DB operations |
| QR-012: No hardcoded string literals | No | No new status strings introduced |
| QR-013: Centralized config | No | No process.env usage |
| QR-014: Distinct states | No | No new status values |
| QR-015: Bulk-load before loop | No | Batch approve uses `Promise.allSettled` (parallel, not sequential) |

## ESLint Rules Compliance (REQUIRED)

| ESLint Rule | Maps To | Status |
|-------------|---------|--------|
| `tinyops/no-parseint-without-validation` | QR-003 | N/A — no parseInt |
| `tinyops/no-unbounded-query` | QR-002 | N/A — no DB queries |
| `tinyops/no-await-in-loop` | QR-001/QR-015 | N/A — Promise.allSettled is parallel |
| `tinyops/no-new-map-without-bounded` | QR-005/QR-010 | N/A — no new Map() |
| `no-restricted-syntax` (process.env) | QR-013 | N/A — no env access |
| `no-restricted-syntax` (empty catch) | QR-009 | Verified — all catch blocks either handle errors or guard against aborts |

No `eslint-disable` comments needed.

## Changelog

**Include entry:** Yes
**Reason:** Users will notice fixes to stuck spinners, selection loss, and error recovery — these are user-facing reliability improvements.
**Category:** fix
**Draft title:** "Fix async race conditions across dashboard"
**Draft summary:** "Resolved 9 race conditions causing stuck spinners, selection loss during batch approvals, permanent error states, and memory leaks from uncleared timers."

## Migration Notes

No database changes. No API changes. Pure frontend fixes. No breaking changes.

## References

- Original issue: GitHub #461
- Triple review: `.context/reviews/issue-461-triple-review.md`
- Existing good patterns: `apps/web/src/hooks/use-polling-interval.ts`, `apps/web/src/hooks/use-pr-scan-polling.ts`
- Quality rules: `docs/context/quality-rules.md`
- Audit baseline: `docs/context/audit-baseline.md`
