## AI Context Summary

- **Purpose**: Fix 8 frontend data integrity bugs — stale polling, raw localStorage, event listener leaks, interval overlaps, empty orgSlug, plus UX improvements for trust communication
- **Use When**: Implementing fixes for GitHub issue #562
- **Key Components**: recent-activity, integration-health-widget, analytics page, pr-health settings, cost-guard settings, health page, danger-tab, use-pr-health-findings hook
- **Critical Dependencies**: safeLocalStorage (lib/safe-storage.ts), usePollingInterval (hooks/use-polling-interval.ts), usePoll (hooks/use-poll.ts)
- **Common Patterns**: safeLocalStorage for all browser storage, usePollingInterval/usePoll for periodic fetching, useCallback + dependency arrays for effects
- **Related Files**: docs/context/quality-rules.md, docs/context/audit-baseline.md

# Frontend Data Integrity Fixes — Issue #562

## Skills To Be Used

- **manage-tests**: Use in Phase 4 for unit/integration tests on localStorage and polling behavior

## Overview

Fix 8 verified frontend bugs that cause data staleness, localStorage crashes, event listener leaks, and interval overlap. The original issue reported 9 findings — investigation confirms 8 remain (Cost Guard unit mismatch was already fixed in commit `026e3027`). All fixes use existing codebase infrastructure (`safeLocalStorage`, `usePollingInterval`, `usePoll`).

Additionally, the plan incorporates UX improvements from review feedback: polling refresh indicators, staleness communication, loading states for the danger tab, and corrected ARIA semantics.

## Current State Analysis

### Verified Findings (8 bugs still present):

| # | File | Line(s) | Issue |
|---|------|---------|-------|
| 1 | `components/dashboard/recent-activity.tsx` | 52-54 | Raw `localStorage.getItem/setItem` — crashes Safari private browsing |
| 2 | `hooks/use-pr-health-findings.ts` | 51-53, 169 | Raw `localStorage` in state initializer + setter |
| 3 | `components/dashboard/integration-health-widget.tsx` | 48-52 | No periodic polling — goes stale indefinitely |
| 4 | `app/(dashboard)/dashboard/analytics/page.tsx` | 90-93 | Manual `setInterval` — fires when tab hidden, no backoff |
| 5 | `app/(dashboard)/dashboard/pr-health/settings/page.tsx` | 221-230 | `useEffect` with no deps — re-registers listener every render |
| 6 | `app/(dashboard)/dashboard/cost-guard/settings/page.tsx` | 168-177 | Same pattern — no deps on keyboard handler effect |
| 7 | `app/(dashboard)/health/page.tsx` | 118-121 | `setInterval` recreated on every `lastChecked` change — overlap on rapid refresh |
| 8 | `components/settings/danger-tab.tsx` | 29 | Hardcoded `orgSlug = ''` — empty string fallback if API slow |

### Already Fixed (excluded from plan):

- **Cost Guard unit mismatch** (`percentUsed = alertCount / alertThreshold`) — fixed in commit `026e3027`. Current code properly shows alert count separately with clear "alerts triggered" labeling and no budget bar comparison.

### Key Discoveries:

- `safeLocalStorage` at `apps/web/src/lib/safe-storage.ts` provides memory fallback, SSR safety, and quota handling — drop-in replacement
- `usePollingInterval` at `apps/web/src/hooks/use-polling-interval.ts` handles tab visibility, exponential backoff, stale-return detection, and concurrent execution prevention. It calls `fn` immediately on mount when enabled.
- `usePoll` at `apps/web/src/hooks/use-poll.ts` wraps `usePollingInterval` with state management (data, loading, error, isStale, isWarning, lastSuccessAt)
- Integration health widget already has `FreshnessIndicator` wired to `lastSuccessAt` (line 108) — just needs polling to keep it alive
- PR Health page already uses `usePoll` correctly (line 74) — the `loadData` pattern is for non-analytics state
- `findingsHook.setFindingsData` IS wrapped in `useCallback([])` — it's stable (verified at `use-pr-health-findings.ts:174`)
- `handleSave` in both settings pages is NOT wrapped in `useCallback` — must be wrapped before adding to effect deps

## What We're NOT Doing

- Cost Guard budget visualization redesign (already fixed)
- Adding confidence rings or staleness banners (future enhancement)
- Refactoring the entire polling pattern across all pages (only fixing inconsistencies identified in #562)
- Changing polling intervals below 30s (network cost constraints)

## Implementation Approach

Fix in dependency order: storage first (no other code depends on it), then polling (builds on storage being safe), then event listeners (independent), then edge cases, then UX/accessibility polish. Each phase is independently shippable.

---

## Phase 1: Replace Raw localStorage with safeLocalStorage

### Overview
Fix 3 locations where raw `localStorage` calls bypass the `safeLocalStorage` wrapper, causing crashes in Safari private browsing and environments with restricted storage.

### Implementation:

#### 1. Recent Activity Widget
**File**: `apps/web/src/components/dashboard/recent-activity.tsx`
**Lines**: 52-54

**Current code:**
```typescript
useEffect(() => {
  const stored = localStorage.getItem(LAST_VISIT_KEY);
  if (stored) setLastVisit(Number(stored));
  localStorage.setItem(LAST_VISIT_KEY, String(Date.now()));
}, []);
```

**Change to:**
```typescript
import { safeLocalStorage } from '@/lib/safe-storage';

useEffect(() => {
  const stored = safeLocalStorage.getItem(LAST_VISIT_KEY);
  if (stored) setLastVisit(Number(stored));
  safeLocalStorage.setItem(LAST_VISIT_KEY, String(Date.now()));
}, []);
```

#### 2. PR Health Findings Hook — State Initializer
**File**: `apps/web/src/hooks/use-pr-health-findings.ts`
**Line**: 51-53

**Current code:**
```typescript
const [showSnoozed, setShowSnoozed] = useState(() => {
  if (typeof window !== 'undefined') return localStorage.getItem('tinyops-show-snoozed') === 'true';
  return false;
});
```

**Change to:**
```typescript
import { safeLocalStorage } from '@/lib/safe-storage';

const [showSnoozed, setShowSnoozed] = useState(() => {
  if (typeof window !== 'undefined') return safeLocalStorage.getItem('tinyops-show-snoozed') === 'true';
  return false;
});
```

#### 3. PR Health Findings Hook — Toggle Setter
**File**: `apps/web/src/hooks/use-pr-health-findings.ts`
**Line**: 169

**Current code:**
```typescript
const toggleSnoozed = useCallback(() => {
  setShowSnoozed((prev) => {
    const next = !prev;
    localStorage.setItem('tinyops-show-snoozed', String(next));
    return next;
  });
}, []);
```

**Change to:**
```typescript
const toggleSnoozed = useCallback(() => {
  setShowSnoozed((prev) => {
    const next = !prev;
    safeLocalStorage.setItem('tinyops-show-snoozed', String(next));
    return next;
  });
}, []);
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `safeLocalStorage.getItem` returns null gracefully when storage throws (already tested in existing test file)
- Verify `recent-activity.tsx` renders without error when `safeLocalStorage` returns null
- Verify `use-pr-health-findings.ts` initializes `showSnoozed` to `false` when storage unavailable

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/web build` passes (no import errors)
- [ ] `pnpm --filter @tinyops/web lint` passes
- [ ] TypeScript type-check passes

#### Manual Verification:
- [ ] Open dashboard in Safari private browsing — no crash, recent activity loads
- [ ] Toggle "show snoozed" in PR Health — persists on page reload in normal mode
- [ ] Toggle "show snoozed" in Safari private — works within session, no error
- [ ] "New since last visit" divider works in normal mode, gracefully absent in private mode

---

## Phase 2: Add Polling to Integration Health Widget

### Overview
Replace one-shot fetch + event listener pattern with `usePollingInterval` to keep integration health data fresh for users who leave the dashboard open. Add visual feedback during refresh so users know the system is actively checking.

### Implementation:

**File**: `apps/web/src/components/dashboard/integration-health-widget.tsx`

#### Step 1: Add isFetching state and make fetchData async

`usePollingInterval` tracks consecutive errors for backoff. The current `fetchData` returns `undefined` (promise chain, not awaited). Must convert to async and re-throw errors so the hook can track failures.

**Add new state declaration** after existing state declarations (after line 21):
```typescript
const [isFetching, setIsFetching] = useState(false);
```

**Then replace fetchData** (current code at lines 24-29):
```typescript
const fetchData = useCallback(() => {
  apiClient.getIntegrationHealthOverview()
    .then((result) => { setData(result); setError(false); setLastSuccessAt(new Date()); })
    .catch(() => { setError(true); })
    .finally(() => setRetrying(false));
}, []);
```

**Change to:**
```typescript
const fetchData = useCallback(async () => {
  setIsFetching(true);
  try {
    const result = await apiClient.getIntegrationHealthOverview();
    setData(result);
    setError(false);
    setLastSuccessAt(new Date());
  } catch (e) {
    setError(true);
    throw e; // Re-throw so usePollingInterval tracks consecutive errors for backoff
  } finally {
    setIsFetching(false);
    setRetrying(false);
  }
}, []);
```

#### Step 2: Replace one-shot fetch with usePollingInterval

**Current code (lines 48-52):**
```typescript
useEffect(() => {
  fetchData();
  window.addEventListener('tinyops:integrations-changed', fetchData);
  return () => window.removeEventListener('tinyops:integrations-changed', fetchData);
}, [fetchData]);
```

**Change to:**
```typescript
import { usePollingInterval } from '@/hooks/use-polling-interval';

// Poll every 30s — critical infrastructure status deserves faster refresh than
// aggregate stats (WebhookHealthWidget uses 60s for 7-day aggregates)
usePollingInterval(fetchData, 30_000, { lastSuccessAt });

// Still listen for manual integration changes (immediate refresh).
// usePollingInterval's fetchingRef guards against concurrent execution,
// so even if a manual event fires during a scheduled poll, they won't overlap.
useEffect(() => {
  window.addEventListener('tinyops:integrations-changed', fetchData);
  return () => window.removeEventListener('tinyops:integrations-changed', fetchData);
}, [fetchData]);
```

**Why 30s instead of 60s**: Integration health shows critical infrastructure connectivity (GitHub/GitLab tokens, Vercel hooks). A user who just reconnected an integration shouldn't wait 60s to see status update. WebhookHealthWidget's 60s interval is for historical aggregate stats — different use case.

**Double-fetch concern (addressed)**: The original code called `fetchData()` immediately inside the useEffect AND usePollingInterval also calls on mount. By removing the manual `fetchData()` call from the useEffect (keeping only the event listener), `usePollingInterval` handles the initial fetch. No double-call.

#### Step 3: Add visual fetching indicator

Add a subtle spin icon near the FreshnessIndicator during background polls:

```typescript
// In the widget's header area (near line 108)
<div className="flex items-center gap-1">
  <FreshnessIndicator lastUpdated={lastSuccessAt} />
  {isFetching && !isFirstLoad.current && (
    <RefreshCw className="h-2.5 w-2.5 text-content-quaternary animate-spin" />
  )}
</div>
```

This shows a spinning refresh icon during background polls (not on initial load where skeleton handles it). Users can see the system is actively checking.

### Tests (write alongside implementation — TDD):

#### Integration Tests:
- Widget calls `fetchData` on mount via usePollingInterval
- Widget calls `fetchData` again after 30s interval (mock timers)
- `FreshnessIndicator` receives updating `lastSuccessAt` timestamps
- `isFetching` is true during API call, false after
- Error in `fetchData` is re-thrown (usePollingInterval can track it)
- No double-fetch: event listener doesn't call fetchData immediately on mount

### Success Criteria:

#### Automated Verification:
- [ ] Build passes
- [ ] Lint passes
- [ ] No new eslint-disable comments

#### Manual Verification:
- [ ] Open dashboard, observe integration health widget
- [ ] Wait 30s+ — FreshnessIndicator timestamp updates, brief spin icon visible
- [ ] Hide tab for 2+ minutes, return — data refreshes immediately on return
- [ ] Disconnect network briefly — widget shows stale indicator after 3 failures
- [ ] Manually change integration — event listener triggers immediate refresh

---

## Phase 3: Replace Manual setInterval with usePollingInterval in Analytics

### Overview
Replace hand-rolled `setInterval` polling that fires when tab is hidden and lacks error backoff. Must also remove the separate initial fetch effect to prevent double-fetching (since `usePollingInterval` calls on mount).

### Implementation:

**File**: `apps/web/src/app/(dashboard)/dashboard/analytics/page.tsx`

#### Step 1: Remove the initial fetch effect (lines 79-82)

**Current code:**
```typescript
useEffect(() => {
  if (!isHydrated) return;
  fetchData(true);
}, [fetchData, isHydrated]);
```

**Remove this entirely.** `usePollingInterval` will handle the initial fetch.

#### Step 2: Replace setInterval with usePollingInterval (lines 90-93)

**Current code:**
```typescript
useEffect(() => {
  const interval = setInterval(() => fetchData(false), 60_000);
  return () => clearInterval(interval);
}, [fetchData]);
```

**Change to:**
```typescript
import { usePollingInterval } from '@/hooks/use-polling-interval';

usePollingInterval(
  () => fetchData(true),
  60_000,
  { enabled: isHydrated }
);
```

**Why `fetchData(true)` not `fetchData(false)`**: The `true` flag indicates "show loading state". Since `usePollingInterval` handles the initial fetch, the first call should show loading. Subsequent polls won't show loading because `fetchData` internally only sets `initialLoading` on first call (the `isInitial` parameter just controls whether to show the full skeleton vs subtle refresh indicator — both are needed for initial mount).

**Why remove lines 79-82**: `usePollingInterval` calls the function immediately on mount when `enabled` is true. If we kept the separate effect, both would fire on hydration → duplicate API call + potential race condition.

**Tab return behavior**: `usePollingInterval` automatically:
- Pauses polling when `document.visibilityState === 'hidden'`
- Immediately executes on tab return if away longer than 2x interval (120s)
- Dispatches `'poll-stale-return'` event if last success was >5min ago

### Tests (write alongside implementation — TDD):

#### Integration Tests:
- Polling does NOT fire when tab is hidden (mock `document.visibilityState`)
- Polling resumes when tab becomes visible
- No concurrent fetches (rapid timer + slow API — verified via fetchingRef)
- Only ONE API call on mount (no double-fetch)
- `enabled: false` prevents any calls before hydration

### Success Criteria:

#### Automated Verification:
- [ ] Build passes
- [ ] Lint passes
- [ ] No `setInterval` remaining in analytics page
- [ ] No separate initial fetch `useEffect` remaining

#### Manual Verification:
- [ ] Analytics page loads and shows data (single network call on mount)
- [ ] Hide tab for 5 minutes — Network tab shows no API calls during hidden period
- [ ] Return to tab — immediate refresh visible
- [ ] Data updates every 60s when tab is visible
- [ ] Verify only 1 API call on initial page load (not 2)

---

## Phase 4: Fix Keyboard Event Listener Leaks (2 locations)

### Overview
Fix `useEffect` blocks with no dependency array that re-register keyboard listeners on every render, causing accumulating handlers. Use a ref-based approach to avoid complex dependency chains with `loadSettings` and `retryFailed` (which are plain functions that would require cascading `useCallback` wrappers).

### Implementation:

#### Strategy: useRef for latest handler

Both settings pages have the same pattern: `handleSave` calls `loadSettings` and (in PR Health) `retryFailed`. These are plain functions that depend only on stable setters and `apiClient`. Rather than wrapping every function in the chain in `useCallback` (which creates a fragile dependency graph), use a ref to always call the latest `handleSave`:

#### 1. PR Health Settings
**File**: `apps/web/src/app/(dashboard)/dashboard/pr-health/settings/page.tsx`
**Lines**: 221-230

**Current code:**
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
}); // eslint-disable-line react-hooks/exhaustive-deps
```

**Change to:**
```typescript
const handleSaveRef = useRef(handleSave);
handleSaveRef.current = handleSave;
const hasChangesRef = useRef(hasChanges);
hasChangesRef.current = hasChanges;
const savingRef = useRef(saving);
savingRef.current = saving;

useEffect(() => {
  const handler = (e: KeyboardEvent) => {
    if ((e.metaKey || e.ctrlKey) && e.key === 's') {
      e.preventDefault();
      if (hasChangesRef.current && !savingRef.current) handleSaveRef.current();
    }
  };
  window.addEventListener('keydown', handler);
  return () => window.removeEventListener('keydown', handler);
}, []);
```

Remove `eslint-disable-line` comment.

**Why refs instead of useCallback**: 
- `handleSave` (line 131) calls `retryFailed` (line 183) and `loadSettings` (line 186)
- `retryFailed` (line 192) also calls `loadSettings` (line 209)
- `loadSettings` (line 84) depends only on stable setters + `apiClient`
- Wrapping ALL THREE in `useCallback` creates a fragile chain where changing any dep in any function cascades through the whole tree
- The ref approach registers the listener ONCE on mount (empty deps `[]`) and always calls the latest version via `.current`
- No stale closures, no accumulating listeners, no dependency management complexity

#### 2. Cost Guard Settings
**File**: `apps/web/src/app/(dashboard)/dashboard/cost-guard/settings/page.tsx`
**Lines**: 168-177

Apply the same ref pattern:

```typescript
const handleSaveRef = useRef(handleSave);
handleSaveRef.current = handleSave;
const hasChangesRef = useRef(hasChanges);
hasChangesRef.current = hasChanges;
const savingRef = useRef(saving);
savingRef.current = saving;

useEffect(() => {
  const handler = (e: KeyboardEvent) => {
    if ((e.metaKey || e.ctrlKey) && e.key === 's') {
      e.preventDefault();
      if (hasChangesRef.current && !savingRef.current) handleSaveRef.current();
    }
  };
  window.addEventListener('keydown', handler);
  return () => window.removeEventListener('keydown', handler);
}, []);
```

Remove `eslint-disable-line` comment.

**Why this is correct for both pages**:
- The handler is registered once (empty deps `[]`) — no listener accumulation
- Refs always point to the latest `handleSave`, `hasChanges`, and `saving` — no stale closures
- No need to wrap `handleSave`, `loadSettings`, or `retryFailed` in `useCallback`
- eslint-disable is no longer needed (deps are genuinely empty — the refs are always current)

### Tests (write alongside implementation — TDD):

#### Integration Tests:
- Cmd+S fires `handleSave` exactly once (not N times after N renders)
- Cmd+S does nothing when `hasChanges` is false
- Cmd+S does nothing when `saving` is true
- After 10 rapid re-renders, only ONE keydown listener is registered (empty deps = mount only)
- Ref always points to latest handleSave (verify by changing state and pressing Cmd+S)

### Success Criteria:

#### Automated Verification:
- [ ] Build passes
- [ ] Lint passes (no eslint-disable comments needed)
- [ ] No react-hooks/exhaustive-deps warnings in either file
- [ ] Effect has empty deps `[]` — no unnecessary re-runs

#### Manual Verification:
- [ ] PR Health settings: make changes → Cmd+S → saves once, one toast
- [ ] Cost Guard settings: make changes → Cmd+S → saves once, one toast
- [ ] Rapid typing (many re-renders) then Cmd+S → still only one save
- [ ] Verify in React DevTools: effect runs exactly ONCE (on mount only)
- [ ] Change a threshold → Cmd+S → correct threshold value saved (no stale closure)

---

## Phase 5: Fix setInterval Overlap on Health Page

### Overview
Fix interval that recreates on every `lastChecked` change, causing overlapping 1-second counters when user clicks "Refresh" rapidly. Use the single-effect atomic approach (reset + interval in one effect) to guarantee React's cleanup-before-setup ordering.

### Implementation:

**File**: `apps/web/src/app/(dashboard)/health/page.tsx`
**Lines**: 118-121

**Current code:**
```typescript
useEffect(() => {
  counterRef.current = setInterval(() => setSecondsAgo(s => s + 1), 1000);
  return () => { if (counterRef.current) clearInterval(counterRef.current); };
}, [lastChecked]);
```

**Change to:**
```typescript
useEffect(() => {
  setSecondsAgo(0);
  counterRef.current = setInterval(() => setSecondsAgo(s => s + 1), 1000);
  return () => {
    if (counterRef.current) {
      clearInterval(counterRef.current);
      counterRef.current = undefined;
    }
  };
}, [lastChecked]);
```

**Why keep them in ONE effect (not separate effects)**: React guarantees that the cleanup function runs before the new effect setup. By keeping reset + interval creation atomic in one effect:
1. Cleanup clears old interval AND nulls the ref
2. Setup resets counter to 0 AND creates fresh interval
3. No race condition possible — React enforces this order

Separating into two effects (`[lastChecked]` for reset, `[]` for interval) introduces a non-deterministic race: React does NOT guarantee execution order between different `useEffect` hooks — the interval might fire between the two effects.

**Why add `counterRef.current = undefined` in cleanup**: Optional but recommended defensive programming. While React guarantees the setup line immediately follows cleanup, nulling the ref ensures no stale interval ID exists if future code checks the ref during React's commit phase. Safe to omit, but prevents edge cases.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- Counter resets to 0 when `lastChecked` changes
- Only one interval active regardless of rapid `lastChecked` updates
- Counter increments by 1 each second
- Cleanup clears interval and nulls ref

### Success Criteria:

#### Automated Verification:
- [ ] Build passes
- [ ] Lint passes

#### Manual Verification:
- [ ] Health page: click Refresh 5 times rapidly → counter shows "0s ago" and increments at 1/sec (not 5/sec)
- [ ] Normal usage: counter counts up normally between refreshes
- [ ] No visual glitch during counter reset (snaps to 0, not "jitters")

---

## Phase 6: Stabilize PR Health Page loadData Pattern

### Overview
The `loadData` function is defined as a plain `async` function (line 149) called from three useEffects with eslint suppressions. Since `findingsHook.setFindingsData` is verified stable (`useCallback([], [])` at `use-pr-health-findings.ts:174`), wrapping `loadData` in `useCallback` is safe and won't cause infinite loops.

### Implementation:

**File**: `apps/web/src/app/(dashboard)/dashboard/pr-health/page.tsx`
**Lines**: 149-177 (loadData definition), 97-121 (three useEffects)

#### Step 1: Wrap loadData in useCallback

```typescript
const loadData = useCallback(async () => {
  try {
    const status = (await apiClient.getPrHealthStatus()) as PackStatus;
    setPackStatus(status);

    if (status.activated && status.repo) {
      const [score, findingsRes, snoozedRes] = await Promise.all([
        apiClient.getPrHealthScore(status.repo) as Promise<HealthScore>,
        apiClient.getPrHealthFindings(status.repo, { limit: FINDINGS_PAGE_SIZE, offset: 0 }),
        apiClient.getSnoozedFindings().catch(() => ({ data: [] as Finding[], total: 0 })),
      ]);
      setHealthScore(score);
      findingsHook.setFindingsData({
        findings: findingsRes.data,
        findingsTotal: findingsRes.total,
        snoozedFindings: snoozedRes.data as Finding[],
        snoozedTotal: snoozedRes.total,
      });
      setConnectionError(null);
    }
  } catch (e) {
    const msg = (e as Error).message ?? '';
    if (msg.includes('token expired') || msg.includes('401')) {
      setConnectionError('GitHub connection lost. Please reconnect in Integrations.');
    }
  } finally {
    setLoading(false);
  }
}, [findingsHook.setFindingsData]);
```

**Why `[findingsHook.setFindingsData]` is the only needed dep**:
- `apiClient` is a module-level singleton (stable)
- `setPackStatus`, `setHealthScore`, `setConnectionError`, `setLoading` are all useState setters (stable by React guarantee)
- `findingsHook.setFindingsData` is wrapped in `useCallback([])` — stable
- `FINDINGS_PAGE_SIZE` is a constant

Since all deps are stable, `loadData` itself is stable and won't trigger re-renders.

#### Step 2: Update the three useEffects

**Mount effect (line 99):**
```typescript
useEffect(() => { loadData(); }, [loadData]);
```
Remove eslint-disable at line 98.

**Event listener effect (lines 108-113):**
```typescript
useEffect(() => {
  const handler = () => { loadData(); };
  window.addEventListener('tinyops:integrations-changed', handler);
  return () => window.removeEventListener('tinyops:integrations-changed', handler);
}, [loadData]);
```
Remove eslint-disable at line 112.

**Conditional polling effect (lines 115-121):**
```typescript
useEffect(() => {
  if (packStatus?.monitoringStatus !== 'broken') return;
  const interval = setInterval(() => loadData(), 60_000);
  return () => clearInterval(interval);
}, [packStatus?.monitoringStatus, loadData]);
```
Remove eslint-disable at line 120.

**Safety verification**: Since `loadData` depends only on `findingsHook.setFindingsData` (which is `useCallback([])` — never changes), `loadData` reference is stable across renders. The three effects will NOT re-run unexpectedly.

### Tests (write alongside implementation — TDD):

#### Integration Tests:
- `loadData` reference is stable across re-renders (verify with React Testing Library + useRef comparison)
- Pack status polling only fires when `monitoringStatus === 'broken'`
- No infinite re-render loops when page loads
- Event listener only attached once on mount

### Success Criteria:

#### Automated Verification:
- [ ] Build passes
- [ ] Lint passes with zero `eslint-disable-next-line react-hooks/exhaustive-deps` in this file
- [ ] No infinite re-render loops (check React DevTools profiler)

#### Manual Verification:
- [ ] PR Health page loads normally (one API call)
- [ ] Switching repos triggers reload
- [ ] No excessive API calls in Network tab (stable poll frequency)
- [ ] Event listener fires correctly on integration changes

---

## Phase 7: Fix Empty orgSlug in Danger Tab

### Overview
`orgSlug` is hardcoded to empty string. If `orgProfile` API is slow, TransferOwnershipDialog receives empty slug. Fix by deriving from orgProfile and adding a loading skeleton that matches the existing admin-count loading pattern.

### Implementation:

**File**: `apps/web/src/components/settings/danger-tab.tsx`
**Lines**: 29-30, 94-106

#### Step 1: Replace hardcoded values

**Current code (line 29-30):**
```typescript
const orgSlug = '';
const orgName = 'your organization';
```

**Change to:**
```typescript
const orgSlug = orgProfile?.slug ?? '';
const orgName = orgProfile?.name ?? 'your organization';
```

#### Step 2: Add loading skeleton for Transfer button when orgProfile not yet loaded

The existing code already has a skeleton pattern for admin count loading (lines 94-96):
```typescript
{adminCount === null && !adminFetchError ? (
  <div className="w-32 h-8 rounded bg-bg-raised animate-pulse" />
) : (
  <Button ... />
)}
```

Extend this to also gate on `orgProfile`:

```typescript
{(adminCount === null && !adminFetchError) || !orgProfile ? (
  <div className="w-40 h-8 rounded bg-bg-raised animate-pulse" />
) : (
  <Button
    variant="danger"
    size="sm"
    onClick={() => setTransferOpen(true)}
    disabled={adminCount === 0 || adminFetchError}
    title={
      adminCount === 0
        ? 'Promote a team member to admin first'
        : adminFetchError
          ? 'Unable to load admins. Please refresh.'
          : undefined
    }
  >
    Transfer Ownership
  </Button>
)}
```

**Why skeleton instead of disabled button**: The existing danger-tab pattern uses skeletons for loading states (line 94-96). A disabled button with no explanation is confusing — users can't tell if it's a permission issue or loading. The skeleton communicates "loading" universally.

**Why NOT just adding `disabled={!orgProfile?.slug}`**: This would regress the existing UX which already has proper `title` tooltips and skeleton patterns. The skeleton approach is consistent with the existing admin-count loading pattern on the same page.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- Skeleton shown when `orgProfile` is null
- Button appears when both `orgProfile` and `adminCount` are loaded
- Dialog receives correct `orgSlug` from `orgProfile.slug`
- Button disabled state and tooltip preserved for admin-count = 0

### Success Criteria:

#### Automated Verification:
- [ ] Build passes
- [ ] Lint passes
- [ ] TypeScript passes (orgProfile nullable — uses optional chaining)

#### Manual Verification:
- [ ] Settings > Danger tab: skeleton visible briefly while org profile loads
- [ ] Once loaded: button enabled with correct tooltip behavior
- [ ] Slow network (DevTools throttling): skeleton stays until both org profile AND admin count load
- [ ] Transfer dialog shows correct org name/slug (not empty string)

---

## Phase 8: Accessibility and UX Polish

### Overview
Add ARIA semantics to dynamic status widgets and UX improvements for trust communication. Corrected from review feedback: only announce meaningful status changes (not every poll), use correct roles, and add visual transitions.

### Implementation:

#### 1. Integration Health Widget — Announce status changes only
**File**: `apps/web/src/components/dashboard/integration-health-widget.tsx`

Apply `aria-live` to the status text element specifically (not the entire card), so screen readers only announce when integration status actually changes:

```typescript
<p
  className="text-2xs text-content-secondary mt-0.5 truncate"
  aria-live="polite"
  aria-atomic="true"
>
  {data.overall === 'healthy'
    ? `${data.integrations.length} connected`
    : `${data.integrations.filter(i => i.status !== 'connected').length} need attention`}
</p>
```

This announces only when the status text changes (healthy → degraded), not on every 30s poll.

#### 2. Cost Guard Alert Count — Status announcements
**File**: `apps/web/src/app/(dashboard)/dashboard/cost-guard/page.tsx`

Add `role="status"` and `aria-live="polite"` to the alert count display (line 276-295):

```typescript
<div className="flex items-center gap-3" role="status" aria-live="polite" aria-atomic="true">
  {/* alert count dot + number + label */}
</div>
```

Screen readers will announce when alert count changes between polls.

#### 3. Health Page Counter — Remove incorrect role="timer"
**File**: `apps/web/src/app/(dashboard)/health/page.tsx`

Do NOT add `role="timer"` — this contradicts `aria-live="off"` semantics. Instead, add `aria-hidden="true"` to the counter (it's supplementary info, not critical for screen reader users — the actual health status matters):

```typescript
<span className="text-2xs text-content-tertiary tabular-nums" aria-hidden="true">
  {secondsAgo}s ago
</span>
```

The health STATUS (healthy/degraded/error) is the meaningful information for screen readers, not the seconds counter.

#### 4. Integration Health — Add aria-busy during fetch
**File**: `apps/web/src/components/dashboard/integration-health-widget.tsx`

Add `aria-busy` to the card during background refresh so assistive tech knows content is updating:

```typescript
<Card
  className={cn('p-4 cursor-pointer', pulse && 'freshness-pulse')}
  onClick={() => router.push('/integrations')}
  aria-busy={isFetching}
  aria-label="Integration health status"
>
```

### Tests (write alongside implementation — TDD):

#### Integration Tests:
- `aria-live="polite"` present on integration health status text
- `aria-live="polite"` present on Cost Guard alert count
- `aria-hidden="true"` on health page seconds counter
- `aria-busy` toggles with `isFetching` state
- NO `role="timer"` anywhere

### Success Criteria:

#### Automated Verification:
- [ ] Build passes
- [ ] Lint passes
- [ ] ARIA attributes render correctly (React Testing Library `getByRole`/`getByLabelText`)

#### Manual Verification:
- [ ] VoiceOver (macOS): integration health status announced ONLY when status changes (not every 30s)
- [ ] VoiceOver: Cost Guard alert count announced when value changes
- [ ] Health page seconds counter NOT announced by screen reader
- [ ] No excessive announcements during normal polling

---

## Testing Strategy

Tests are integrated into each phase above (TDD approach). Summary:

| Phase | Test Type | What's Verified |
|-------|-----------|-----------------|
| 1 | Unit | safeLocalStorage graceful fallback in restricted environments |
| 2 | Integration | Polling fires at interval, pauses on hidden, isFetching state, error propagation |
| 3 | Integration | Visibility API pauses/resumes polling, no double-fetch on mount |
| 4 | Integration | Keyboard event fires handler once after re-renders, useCallback stability |
| 5 | Unit | Counter reset on refresh, no interval overlap, cleanup correctness |
| 6 | Integration | loadData stability, no infinite loops, correct effect dependencies |
| 7 | Unit | Skeleton loading state, correct prop derivation from orgProfile |
| 8 | Integration | ARIA attributes render correctly, announcements on meaningful changes only |

## Performance Considerations

- **Integration health polling**: +2 req/min per active dashboard session (30s interval). Acceptable for critical infrastructure status monitoring.
- **Analytics visibility check**: Zero overhead — `usePollingInterval` already does this internally.
- **Event listener cleanup**: Removing leaked listeners reduces memory and CPU from accumulated handlers.
- **Interval deduplication**: Prevents multiple 1s timers from running simultaneously.
- **Tab-hidden optimization**: `usePollingInterval` saves bandwidth + battery when user isn't looking.
- **isFetching state**: One additional boolean state toggle per poll cycle — negligible.

## Quality Rules Compliance (REQUIRED)

| Rule | Relevant? | How Satisfied |
|------|-----------|---------------|
| QR-001: No sequential loop updates | No | No DB operations in this frontend-only fix |
| QR-002: All queries must have limits | No | No new queries added |
| QR-003: No raw parseInt | No | No parseInt usage |
| QR-004: Typed JSONB access | No | No JSONB operations |
| QR-005: Fail-closed fallbacks | Yes | safeLocalStorage (existing lib) already ensures memory fallback before storage write — Phase 1 adopts this safe pattern |
| QR-006: TTL-respecting dedup | No | No dedup logic |
| QR-007: Format validation | No | No new inputs |
| QR-008: Public endpoint guards | No | No endpoints |
| QR-009: Error-level logging | Yes | usePollingInterval logs errors internally via consecutive error tracking; fetchData re-throws for hook to track |
| QR-010: Bounded maps | No | No new Maps |
| QR-011: Side-effect ordering | Yes | safeLocalStorage (existing lib) writes memory THEN storage (correct order — Phase 1 adopts this) |
| QR-012: No hardcoded strings | Yes | Using existing constants (LAST_VISIT_KEY, etc.) |
| QR-013: Centralized config | No | No env vars |
| QR-014: Distinct state values | No | No new state machines |
| QR-015: Bulk-load before loops | No | No loops |

## ESLint Rules Compliance (REQUIRED)

| ESLint Rule | Maps To | Status |
|-------------|---------|--------|
| `tinyops/no-parseint-without-validation` | QR-003 | N/A — no parseInt in changes |
| `tinyops/no-unbounded-query` | QR-002 | N/A — no DB queries |
| `tinyops/no-await-in-loop` | QR-001/015 | N/A — no await-in-loop patterns added |
| `tinyops/no-new-map-without-bounded` | QR-005/010 | N/A — no new Maps |
| `no-restricted-syntax` (process.env) | QR-013 | N/A — no env access |
| `no-restricted-syntax` (empty catch) | QR-009 | N/A — no empty catch blocks |
| `react-hooks/exhaustive-deps` | — | **FIXED** — removing 5 eslint-disable comments: Phase 4 uses ref pattern with legitimate empty deps `[]`, Phase 6 uses verified-stable useCallback deps |

## Changelog

**Include entry:** Yes
**Reason:** Fixes user-visible bugs (stale data, Safari crashes) that affect product trust + adds screen reader support
**Category:** fix
**Draft title:** "Dashboard data reliability improvements"
**Draft summary:** "Fixed stale integration health data (now auto-refreshes every 30s), localStorage crashes in private browsing, keyboard shortcut issues in settings pages, and improved screen reader announcements for status changes."

## Migration Notes

No migrations needed. All changes are frontend-only with no data schema or API changes.

## References

- Original issue: GitHub #562
- Existing safe storage: `apps/web/src/lib/safe-storage.ts`
- Existing polling hook: `apps/web/src/hooks/use-polling-interval.ts`
- Existing poll wrapper: `apps/web/src/hooks/use-poll.ts`
- Cost Guard fix commit: `026e3027`
- Quality rules: `docs/context/quality-rules.md`
- Dev workflow: `docs/context/dev-workflow.md`
- `findingsHook.setFindingsData` stability verified: `use-pr-health-findings.ts:174` (`useCallback([])`)
