## AI Context Summary

- **Purpose**: Fix stale data after integration connect/disconnect, remove fake health data, fix wrong cancel endpoint, and add premium UX transitions
- **Use When**: Implementing issue #444 — stale data revalidation and health dashboard truthfulness
- **Key Components**: observability-dashboard, health-detail, notification-health-widget, integration-health-widget, health-transition-history, use-pr-scan-polling, connected-card, mini-sparkline, integrations/page
- **Critical Dependencies**: `tinyops:integrations-changed` custom event pattern, apiClient methods, Framer Motion, existing animation presets in motion.tsx
- **Common Patterns**: Event listener in useEffect with cleanup, stale-while-revalidate caching, visibility-based polling, AnimatePresence mode="wait"
- **Related Files**: `apps/web/src/components/dashboard/sidebar.tsx` (reference event pattern), `apps/web/src/components/ui/motion.tsx` (animation presets), `apps/web/src/lib/api-client.ts` (API methods)

# Stale Data Revalidation & Health Dashboard Truthfulness — Implementation Plan

## Skills To Be Used

- **manage-tests**: Use when implementing test specs for Phase 1 and Phase 2

## Overview

Issue #444 is a trust-critical bug cluster: several health-monitoring components show stale, fake, or misleading data after integration state changes. The fix addresses 3 blockers (fake data + wrong endpoint), 4 high-friction bugs (missing revalidation), and 8 UX polish items (premium transitions and states). All work is included — nothing deferred.

## Current State Analysis

### Key Discoveries:

- **Canonical event pattern exists** (`sidebar.tsx:170-171`): `window.addEventListener('tinyops:integrations-changed', poll)` with cleanup in useEffect return. 8+ components already use this pattern correctly.
- **ObservabilityDashboard** (`observability-dashboard.tsx:103-109`): Polls every 60s with visibility check but does NOT listen to `tinyops:integrations-changed`.
- **Fake sparkline data** (`integrations/page.tsx:271-290`): `Math.sin(seed + i * 0.7) * 15 + Math.cos(i * 1.3) * 5` generates deterministic sinusoidal curves. `eventsPerDay: 120 + seed * 3` is also fabricated.
- **MOCK_EVENTS** (`health-detail.tsx:31-37`): 5 hardcoded events with static relative timestamps.
- **Dead time range selector** (`health-detail.tsx:40`): `timeRange` state set by UI but never consumed by any API call.
- **Wrong cancel endpoint** (`use-pr-scan-polling.ts:270`): Calls `apiClient.cancelOrgScan()` (hits `/api/integrations/github/scan-cancel`) instead of `apiClient.forceCancelScan()` (hits `/api/pr-health/force-cancel-scan`).
- **No health events API exists**: Only `getIntegrationHealthTimeline()` and `getHealthTransitions()` — no endpoint for webhook/event-level data.
- **NotificationHealthWidget** (`notification-health-widget.tsx:28-39`): Empty dependency array `[]`, fetches once, never refreshes, silently swallows errors.
- **IntegrationHealthWidget** (`integration-health-widget.tsx:16-20`): Same pattern — fetches once on mount, never refreshes.
- **HealthTransitionHistory** (`health-transition-history.tsx:16-23`): Fetches on mount and `provider` prop change only.
- **MiniSparkline** (`mini-sparkline.tsx`): Renders cubic-bezier SVG paths, supports `data`, `color`, `width`, `height`, `showDot` props.
- **ConnectedCard** (`connected-card.tsx:177-186`): Already handles null healthData with "Health data unavailable" fallback text.
- **Existing sparkline animation** in `pr-health/health-sparkline.tsx:59-69`: Uses `strokeDasharray`/`strokeDashoffset` for draw-in animation.
- **Animation system**: Framer Motion with `presets.dashboard` (blur-in), `timing.micro/standard/enter/exit`, `StaggerList/StaggerItem`, `AnimatePresence mode="wait"`. GSAP for marketing pages. All respect `prefers-reduced-motion`.

## What We're NOT Doing

- Building a new health events API endpoint (no backend work — the endpoint doesn't exist)
- Adding WebSocket/SSE real-time streaming (out of scope for this bug fix)
- Modifying the polling interval (60s is acceptable when combined with event-driven updates)
- Changing the `tinyops:integrations-changed` event dispatch logic (already works correctly)
- Adding backend health history aggregation for sparklines (requires API work tracked separately)

## Implementation Approach

Three phases executed sequentially: P0 fixes data correctness/safety, P1 fixes staleness, P2 adds premium UX. Each phase is independently shippable but all are included in this PR.

---

## Phase 1: Data Correctness & Safety (P0 Blockers)

### Overview
Fix the three blockers: wrong cancel endpoint, fake sparkline data, and mock events. After this phase, no component displays fabricated data and the cancel action targets the correct scan.

### Implementation:

#### 1.1 Fix PR Scan Cancel Endpoint
**File**: `apps/web/src/hooks/use-pr-scan-polling.ts`
**Line**: 270

Replace `cancelOrgScan()` with `forceCancelScan()`. The return type changes from `{ cancelled, forced }` to `{ cancelled, wasRunning }`, so update the destructuring.

```typescript
// Before (line 270):
apiClient.cancelOrgScan().then(({ cancelled }) => {

// After:
apiClient.forceCancelScan().then(({ cancelled }) => {
```

The rest of the logic remains unchanged — `cancelled` boolean is used identically in both response shapes.

#### 1.2 Remove Fake Sparkline Data
**File**: `apps/web/src/app/(dashboard)/integrations/page.tsx`
**Lines**: 271-290

Replace the entire `healthData` useMemo with one that returns `null` for all integrations. The `ConnectedCard` already handles `null` gracefully at line 180 with "Health data unavailable" fallback.

```typescript
// Before (lines 271-290): Math.sin/Math.cos generation

// After:
const healthData = useMemo(() => {
  const data: Record<string, { points: number[]; eventsPerDay: number } | null> = {};
  for (const [id] of Object.entries(healthStatus)) {
    data[id] = null;
  }
  return data;
}, [healthStatus]);
```

#### 1.3 Update ConnectedCard Empty State Text
**File**: `apps/web/src/components/integrations/connected-card.tsx`
**Line**: 183

Replace generic "Health data unavailable" with an honest, specific message:

```typescript
// Before:
<p className="text-2xs text-content-tertiary leading-8">Health data unavailable</p>

// After:
<p className="text-2xs text-content-tertiary leading-8">Health trend data coming soon</p>
```

Note: Uses "coming soon" rather than "available after 24h" because the backend health history API doesn't exist yet (see "What We're NOT Doing"). The sparkline will remain in this state until that API is built in a future PR. "Coming soon" is honest without implying automatic appearance.

#### 1.4 Remove MOCK_EVENTS and Dead Time Range
**File**: `apps/web/src/components/integrations/health-detail.tsx`

**Step A**: Delete the `MOCK_EVENTS` constant (lines 31-37) and the `HealthEvent` interface (lines 17-23). Note: `HealthDetailProps` at lines 25-29 must NOT be deleted — it's the component's props type.

**Step B**: Delete the `timeRange` state (line 40) and the time range selector UI (lines 133-147).

**Step C**: Delete the "Recent Events" section that renders MOCK_EVENTS (lines 201-220). Do NOT insert a new `<HealthTransitionHistory>` — it already exists at line 223 of this file and will remain in place. Removing the mock events section above it is all that's needed.

**Important**: `HealthTransitionHistory` is already rendered at line 223 with the correct `provider` prop. The only action here is deletion of fake data — no insertion required.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `use-pr-scan-polling`: Verify cancel callback calls `forceCancelScan` not `cancelOrgScan`
- `integrations/page`: Verify `healthData` returns null for all providers (no Math.sin generation)
- `health-detail`: Verify no MOCK_EVENTS rendered, no time range selector present

#### Integration Tests:
- Cancel flow: mock `forceCancelScan` response, verify UI transitions to cancelling state
- Health detail modal: verify `HealthTransitionHistory` renders with real provider prop

### Success Criteria:

#### Automated Verification:
- [x] `pnpm --filter @tinyops/web build` passes (no type errors from return type change)
- [x] `pnpm --filter @tinyops/web lint` passes
- [x] No references to `cancelOrgScan` in `use-pr-scan-polling.ts`
- [x] No references to `MOCK_EVENTS` in `health-detail.tsx`
- [x] No `Math.sin` or `Math.cos` in `integrations/page.tsx`

#### Manual Verification:
- [ ] Integration cards show "Health trend data coming soon" instead of fake sparklines
- [ ] Health detail modal shows real transition history, no "Sample data" badge
- [ ] Health detail modal has no 24h/7d/30d selector
- [ ] PR scan cancel button works (verify network tab shows `/api/pr-health/force-cancel-scan`)

---

## Phase 2: Revalidation & Freshness (P1 High Friction)

### Overview
Wire `tinyops:integrations-changed` event listener into all stale components. Add polling to notification health widget. After this phase, all health-related components react immediately to connect/disconnect events.

### Implementation:

#### 2.1 Wire Event Listener to ObservabilityDashboard
**File**: `apps/web/src/components/integrations/observability-dashboard.tsx`
**After line 109** (after the existing polling useEffect)

Add a new useEffect that listens for integration state changes and immediately refetches:

```typescript
useEffect(() => {
  const handler = () => {
    localStorage.removeItem(CACHE_KEY);
    fetchData();
  };
  window.addEventListener('tinyops:integrations-changed', handler);
  return () => window.removeEventListener('tinyops:integrations-changed', handler);
}, [CACHE_KEY, fetchData]);
```

Pattern matches `sidebar.tsx:170-171`.

#### 2.2 Wire Event Listener to HealthTransitionHistory
**File**: `apps/web/src/components/integrations/health-transition-history.tsx`
**After line 23** (after the existing fetch useEffect)

```typescript
useEffect(() => {
  const handler = () => {
    apiClient.getHealthTransitions(provider, 10)
      .then(setTransitions)
      .catch(() => setError(true));
  };
  window.addEventListener('tinyops:integrations-changed', handler);
  return () => window.removeEventListener('tinyops:integrations-changed', handler);
}, [provider]);
```

#### 2.3 Add Polling + Event Listener to NotificationHealthWidget
**File**: `apps/web/src/components/notifications/notification-health-widget.tsx`
**Replace lines 28-39** (the single-fetch useEffect)

Add new state variables:
```typescript
const [lastUpdated, setLastUpdated] = useState<number | null>(null);
const [fetchError, setFetchError] = useState(false);
const [isRevalidating, setIsRevalidating] = useState(false);
const initialLoadDone = useRef(false);
```

Replace the useEffect:
```typescript
useEffect(() => {
  const fetchHealth = () => {
    if (initialLoadDone.current) setIsRevalidating(true);
    Promise.all([
      apiClient.getProcessorHealth(),
      apiClient.getDeliveryHealthHistory().catch(() => null),
    ])
      .then(([h, history]) => {
        setHealth(h);
        if (history) setIncidents(history);
        setLastUpdated(Date.now());
        setFetchError(false);
        initialLoadDone.current = true;
      })
      .catch(() => { setFetchError(true); })
      .finally(() => { setLoading(false); setIsRevalidating(false); });
  };

  fetchHealth();
  const interval = setInterval(() => {
    if (document.visibilityState === 'visible') fetchHealth();
  }, 60_000);
  const handleVisibility = () => { if (!document.hidden) fetchHealth(); };
  document.addEventListener('visibilitychange', handleVisibility);
  window.addEventListener('tinyops:integrations-changed', fetchHealth);
  return () => {
    clearInterval(interval);
    document.removeEventListener('visibilitychange', handleVisibility);
    window.removeEventListener('tinyops:integrations-changed', fetchHealth);
  };
}, []);
```

Note: Uses a `useRef` (`initialLoadDone`) instead of reading `loading` state inside the closure. This avoids the stale closure problem — `loading` would be captured at mount time and never update inside the `fetchHealth` function. The ref is mutable and always reflects the current value.

Add `import { useRef } from 'react'` and `import { formatRelativeFromEpoch } from '@/lib/format-time'` at the top.

Add freshness indicator in the render (at bottom of widget):
```typescript
{lastUpdated && (
  <p className="text-2xs text-content-quaternary mt-2">
    Updated {formatRelativeFromEpoch(lastUpdated) ?? 'just now'}
  </p>
)}
{fetchError && !loading && (
  <p className="text-2xs text-content-tertiary mt-2">
    Unable to refresh. Showing last known status.{' '}
    <button onClick={() => fetchHealthRef.current?.()} className="text-accent hover:text-accent-muted transition-colors">
      Retry
    </button>
  </p>
)}
```

Note: Use `formatRelativeFromEpoch` (not `formatRelative`) because `lastUpdated` is `Date.now()` which returns a number. `formatRelative` expects `string | Date` and would display "—" for numeric input. `formatRelativeFromEpoch` at `format-time.ts:10` correctly handles `number | null`.

Import: `import { formatRelativeFromEpoch } from '@/lib/format-time'`

For the retry button, store a ref to fetchHealth so it's accessible in the render:
```typescript
const fetchHealthRef = useRef<(() => void) | null>(null);
// Inside the useEffect, after defining fetchHealth:
fetchHealthRef.current = fetchHealth;
```

#### 2.4 Wire Event Listener to IntegrationHealthWidget (Main Dashboard)
**File**: `apps/web/src/components/dashboard/integration-health-widget.tsx`
**Replace lines 16-20** (the single-fetch useEffect)

```typescript
useEffect(() => {
  const fetchData = () => {
    apiClient.getIntegrationHealthOverview()
      .then(setData)
      .catch((err) => { console.error('IntegrationHealthWidget refresh failed', err); });
  };
  fetchData();
  window.addEventListener('tinyops:integrations-changed', fetchData);
  return () => window.removeEventListener('tinyops:integrations-changed', fetchData);
}, []);
```

Note: Replaces the previous `.catch(() => { void 0; })` empty handler (QR-009 violation) with `console.error` for visibility. This widget shows last-known data on failure, so no UI error state is needed, but errors must not be silently swallowed.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- ObservabilityDashboard: Mock `addEventListener`, dispatch `tinyops:integrations-changed`, verify `fetchData` called and localStorage cleared
- NotificationHealthWidget: Verify polling starts, verify event listener triggers refetch, verify error state renders
- IntegrationHealthWidget: Verify event listener triggers refetch

#### Integration Tests:
- Full disconnect flow: dispatch `tinyops:integrations-changed` → verify ObservabilityDashboard, HealthTransitionHistory, NotificationHealthWidget, and IntegrationHealthWidget all refetch

### Success Criteria:

#### Automated Verification:
- [x] `pnpm --filter @tinyops/web build` passes
- [x] `pnpm --filter @tinyops/web lint` passes
- [x] All 4 components contain `addEventListener('tinyops:integrations-changed'`
- [x] NotificationHealthWidget has `setInterval` with 60_000

#### Manual Verification:
- [ ] Disconnect integration → ObservabilityDashboard updates immediately (not after 60s)
- [ ] Disconnect integration → HealthTransitionHistory in modal updates if open
- [ ] NotificationHealthWidget shows "Updated Xm ago" timestamp
- [ ] NotificationHealthWidget shows error message when API unreachable
- [ ] Main dashboard IntegrationHealthWidget updates after connect/disconnect
- [ ] All widgets update when tab regains focus (visibility change)

---

## Phase 3: Premium UX Polish (P2)

### Overview
Add premium transitions, loading states, animations, and visual cues that make the health dashboard feel like a $100M product. Follows the TinyOps brand direction: GSAP/Framer Motion, gradient glows, not consumer/gamified.

### Implementation:

#### 3.1 Sparkline Empty State with Shape-Matched Skeleton
**File**: `apps/web/src/components/integrations/connected-card.tsx`
**Lines**: 177-186

Replace the three states (loading/data/empty) with premium versions:

```typescript
<div className="mb-3 h-8" title="Health trend">
  {healthLoading ? (
    <svg width={120} height={32} className="w-full animate-pulse opacity-30" aria-hidden>
      <path
        d="M0,16 Q15,12 30,16 T60,14 T90,18 T120,16"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeDasharray="4 4"
        className="text-content-tertiary"
      />
    </svg>
  ) : healthData?.points ? (
    <MiniSparkline points={healthData.points} />
  ) : (
    <div className="h-8 flex items-center gap-2">
      <div className="flex-1 h-px border-t border-dashed border-content-tertiary/20" />
      <span className="text-[10px] text-content-tertiary whitespace-nowrap">Awaiting data</span>
    </div>
  )}
</div>
```

Note: Uses `animate-pulse` (opacity-based) instead of `animate-shimmer` (background-position-based). `animate-shimmer` animates CSS `background-position` which has no effect on SVG elements. `animate-pulse` works on any element type including SVG.

#### 3.2 Sparkline Gradient Fill + Draw-In Animation
**File**: `apps/web/src/components/integrations/connected-card.tsx`
**Lines**: 37-59 (inline `MiniSparkline` function)

**Important**: `ConnectedCard` defines its own inline `MiniSparkline` at line 37 (takes `points` prop). This is NOT the shared `ui/mini-sparkline.tsx` component (which takes `data` prop). All sparkline modifications target this inline component.

Replace the inline `MiniSparkline` function with an enhanced version that includes gradient fill and draw-in animation:

```typescript
// Add useId to the existing react import (line 3): import { useState, useRef, useEffect, useId } from 'react';
// Add motion and useReducedMotion to framer-motion import (already imported at line 4)
import { motion, useReducedMotion } from 'framer-motion'; // merge with existing import

function MiniSparkline({ points, className }: { points: number[]; className?: string }) {
  const id = useId();
  const prefersReducedMotion = useReducedMotion();
  if (points.length < 2) return null;
  const max = Math.max(...points);
  const min = Math.min(...points);
  const range = max - min || 1;
  const h = 32;
  const w = 120;
  const step = w / (points.length - 1);

  const path = points
    .map((v, i) => {
      const x = i * step;
      const y = h - ((v - min) / range) * (h - 4) - 2;
      return `${i === 0 ? 'M' : 'L'}${x},${y}`;
    })
    .join(' ');

  const areaPath = `${path} L${w},${h} L0,${h} Z`;

  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} className={cn('text-accent', className)}>
      <defs>
        <linearGradient id={`spark-fill-${id}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="currentColor" stopOpacity="0.12" />
          <stop offset="100%" stopColor="currentColor" stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={areaPath} fill={`url(#spark-fill-${id})`} />
      <motion.path
        d={path}
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
        initial={prefersReducedMotion ? false : { pathLength: 0 }}
        animate={{ pathLength: 1 }}
        transition={{ duration: 0.8, ease: [0.25, 0.46, 0.45, 0.94] }}
      />
    </svg>
  );
}
```

This consolidates the previous Phase 3.2 (gradient fill) and Phase 3.10 (draw-in animation) into a single change targeting the correct inline component. The `useReducedMotion()` hook disables the draw-in animation when the user prefers reduced motion.

#### 3.3 Status Dot Color Transitions
**File**: `apps/web/src/components/ui/status-pulse.tsx`

Add `transition-colors duration-300` to the dot element's className so state changes morph smoothly instead of snapping:

```typescript
// Add to the inner dot className:
'transition-colors duration-300'
```

#### 3.4 Disconnect Flow Animations (Card Fan)
**File**: `apps/web/src/app/(dashboard)/integrations/page.tsx`

**Context**: The connected cards use a flex-based overlapping "card fan" layout (lines 436-474). Each card is already wrapped in `<StaggerItem>` (a `motion.div` with stagger variants). `useReducedMotion` and `AnimatePresence` are already imported at line 5 (`import { motion, AnimatePresence, useReducedMotion } from 'framer-motion'`).

**Approach**: Replace `StaggerItem` wrappers with plain `motion.div` that combines the existing fan styling with AnimatePresence exit animation. `StaggerItem` only accepts `children`, `className`, `style` — it doesn't forward `exit`/`layout` props, so we bypass it entirely.

```typescript
// No new imports needed — AnimatePresence and useReducedMotion already imported at line 5

const prefersReducedMotion = useReducedMotion(); // already in component scope

// Wrap the flex container's children:
<div className="relative flex items-start justify-center py-4">
  <AnimatePresence mode="popLayout">
    {connectedProviders.map((provider, i) => {
      const total = connectedProviders.length;
      const rotations = [-3, 2, -1.5, 3, -2.5];
      const offsets = [0, 20, -10, 30, -20];
      const rotation = total === 1 ? 0 : (rotations[i % rotations.length] ?? 0);
      const xOffset = total === 1 ? 0 : (offsets[i % offsets.length] ?? 0);
      return (
        <motion.div
          key={provider.id}
          layout={!prefersReducedMotion}
          exit={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.95, filter: 'blur(4px)' }}
          transition={{ duration: 0.25, ease: [0.25, 0.46, 0.45, 0.94] }}
          className={cn(
            'w-full max-w-sm transition-all duration-300 hover:!rotate-0 hover:!translate-x-0 hover:z-30 hover:scale-[1.02]',
            total > 1 && i > 0 && '-ml-8 md:-ml-12',
          )}
          style={{
            transform: `rotate(${rotation}deg) translateX(${xOffset}px)`,
            zIndex: 10 + i,
          } as React.CSSProperties}
        >
          <ConnectedCard ... />
        </motion.div>
      );
    })}
  </AnimatePresence>
</div>
```

**Key change**: This replaces `StaggerItem` with a plain `motion.div` that combines the stagger styling (className, style, zIndex) with AnimatePresence exit animation. The `StaggerItem` component doesn't support `exit` props, so we bypass it. The stagger-in animation is sacrificed in favor of the exit animation — acceptable since initial page load already has the dashboard stagger from the parent `StaggerList`.

When reduced motion is preferred: `layout={false}`, exit uses opacity-only (no scale/blur).

#### 3.5 Uptime Number Counter Animation
**File**: `apps/web/src/components/integrations/observability-dashboard.tsx`

**Required imports** (line 4 currently only imports `motion` from framer-motion):
```typescript
// Replace line 4:
import { motion } from 'framer-motion';
// With:
import { motion, AnimatePresence } from 'framer-motion';

// Add new import for timing presets:
import { timing } from '@/components/ui/motion';
```

These imports are needed for both Phase 3.5 (counter animation) and Phase 3.6 (revalidation sweep).

Wrap the uptime percentage display (lines 189-196) with `AnimatePresence` keyed to the value. Replace the existing `<motion.span>`:

```typescript
<AnimatePresence mode="wait">
  <motion.span
    key={data.uptimePercent30d.toFixed(1)}
    initial={{ opacity: 0, y: -6 }}
    animate={{ opacity: 1, y: 0 }}
    exit={{ opacity: 0, y: 6 }}
    transition={timing.micro}
    className="text-2xl font-semibold text-content-primary tabular-nums"
  >
    {data.uptimePercent30d.toFixed(1)}%
  </motion.span>
</AnimatePresence>
```

#### 3.6 Stale-While-Revalidate Visual Cue
**File**: `apps/web/src/components/integrations/observability-dashboard.tsx`

Add a thin gradient sweep at the top of the dashboard section when `isRevalidating` is true:

```typescript
{isRevalidating && (
  <div className="absolute inset-x-0 top-0 h-0.5 overflow-hidden rounded-t-xl">
    <motion.div
      className="h-full w-full bg-gradient-to-r from-transparent via-accent/40 to-transparent"
      animate={{ x: ['-100%', '100%'] }}
      transition={{ duration: 1.5, repeat: Infinity, ease: 'linear' }}
    />
  </div>
)}
```

Note: Uses `h-0.5` (2px) instead of `h-px` (1px) for visibility on high-DPI displays. The parent container needs `relative` positioning — add `relative` to the outermost wrapper `<div>` that wraps the observability dashboard content (the `<div className="space-y-4">` container at line 165 of observability-dashboard.tsx should become `<div className="relative space-y-4">`).

Imports for `motion`, `AnimatePresence`, and `timing` are already added in Phase 3.5.

#### 3.7 NotificationHealthWidget Revalidation Border Pulse
**File**: `apps/web/src/components/notifications/notification-health-widget.tsx`

The `isRevalidating` state and `initialLoadDone` ref were already added in Phase 2.3. Apply a border color transition using `cn()`:

```typescript
// In the container div className (replace the existing static className):
className={cn(
  "rounded-xl border bg-surface-secondary p-4 space-y-3 transition-colors duration-300",
  isRevalidating ? "border-accent/30" : "border-edge"
)}
```

No additional state needed — `isRevalidating` is set in Phase 2.3's `fetchHealth` function via the `initialLoadDone` ref pattern (avoids stale closure).

#### 3.8 Health Transition Timeline Stagger Animation
**File**: `apps/web/src/components/integrations/health-transition-history.tsx`

Import and use `StaggerList`/`StaggerItem` from `motion.tsx` for the transitions list:

```typescript
import { StaggerList, StaggerItem } from '@/components/ui/motion';

// Replace the <div className="space-y-3"> with:
<StaggerList className="space-y-3">
  {transitions.map((t) => (
    <StaggerItem key={t.id}>
      {/* existing transition row JSX */}
    </StaggerItem>
  ))}
</StaggerList>
```

#### 3.9 Health Detail Modal Keyboard Dismissal
**File**: `apps/web/src/components/integrations/health-detail.tsx`

Add Escape key handler to the modal. Use a ref for `onClose` to avoid re-registering the event listener on every render (the parent passes an inline arrow `() => setHealthProvider(null)` which creates a new reference each render):

```typescript
const onCloseRef = useRef(onClose);
useEffect(() => { onCloseRef.current = onClose; });

useEffect(() => {
  const handleEscape = (e: KeyboardEvent) => {
    if (e.key === 'Escape') onCloseRef.current();
  };
  document.addEventListener('keydown', handleEscape);
  return () => document.removeEventListener('keydown', handleEscape);
}, []);
```

**Why ref**: The parent (`integrations/page.tsx`) passes `onClose={() => setHealthProvider(null)}` — an inline arrow that creates a new function identity each render. If we used `[onClose]` deps, the listener would unregister/re-register every render cycle. The ref pattern gives stable registration with always-fresh callback access.

Add `useRef` to the existing React import (line 1 of health-detail.tsx).

#### 3.10 (Consolidated into 3.2)

The sparkline draw-in animation is now part of Phase 3.2 (inline `MiniSparkline` in `connected-card.tsx`). No separate change to `apps/web/src/components/ui/mini-sparkline.tsx` is needed — that shared component is not used by the integration cards.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- ConnectedCard inline MiniSparkline: Verify gradient `<defs>` element renders, verify `motion.path` has `pathLength` props
- ConnectedCard: Verify skeleton SVG renders during loading, dashed line renders for empty state
- StatusPulse: Verify `transition-colors` class is present
- Integrations page: Verify `AnimatePresence` wraps card grid, verify `useReducedMotion` is called

#### Visual Regression (Manual):
- All animations respect `prefers-reduced-motion` (no motion when disabled — verify card grid, sparkline draw-in, and uptime counter all degrade gracefully)
- Card disconnect exit animation is smooth (no layout jank)
- Sparkline gradient fill is subtle (not overwhelming)

### Success Criteria:

#### Automated Verification:
- [x] `pnpm --filter @tinyops/web build` passes
- [x] `pnpm --filter @tinyops/web lint` passes
- [x] ConnectedCard inline MiniSparkline includes `linearGradient` in output
- [x] ConnectedCard inline MiniSparkline uses `motion.path` with `pathLength`
- [x] StatusPulse has `transition-colors` in className
- [x] ConnectedCard renders SVG skeleton during loading state
- [x] Health detail modal responds to Escape key
- [x] Integrations page imports and calls `useReducedMotion()`

#### Manual Verification:
- [ ] Disconnect integration → card animates out with blur + scale-down
- [ ] New integration card animates in with blur-in
- [ ] Sparkline draws in from left to right on first render
- [ ] Sparkline has subtle gradient fill beneath the line
- [ ] Status dots morph colors smoothly (300ms) on state change
- [ ] Uptime percentage slides when value changes between polls
- [ ] Thin gradient sweep (2px) visible during background revalidation
- [ ] NotificationHealthWidget border pulses accent during refetch
- [ ] Health transition timeline items stagger in
- [ ] Escape key closes health detail modal
- [ ] With OS reduced motion enabled: card grid uses opacity-only fade, sparkline draw-in skipped, uptime counter still works (opacity-only)

---

## Testing Strategy

Tests are integrated into each phase above. The preferred approach is TDD — write tests alongside or before implementation.

**Test file locations:**
- `apps/web/src/hooks/__tests__/use-pr-scan-polling.test.ts` (cancel endpoint)
- `apps/web/src/components/integrations/__tests__/observability-dashboard.test.tsx` (event listener)
- `apps/web/src/components/notifications/__tests__/notification-health-widget.test.tsx` (polling + events + revalidation state)
- `apps/web/src/components/integrations/__tests__/connected-card.test.tsx` (inline sparkline gradient, draw-in animation, skeleton states)

**Testing approach:**
- Mock `apiClient` methods with vi.fn()
- Mock `window.addEventListener` to verify event subscriptions
- Use `fireEvent` to dispatch `tinyops:integrations-changed` CustomEvent
- Use `vi.useFakeTimers()` to test polling intervals
- Verify DOM output for animation-related props (pathLength, transition-colors, etc.)

---

## Performance Considerations

- **Event listeners**: Each component adds one `tinyops:integrations-changed` listener. This event fires only on user-initiated connect/disconnect actions (rare), so no performance concern.
- **Polling**: NotificationHealthWidget adds 60s polling with visibility check — only fires when tab is active. Matches existing pattern in ObservabilityDashboard.
- **Animations**: All use Framer Motion's `layout` and `AnimatePresence` which use `will-change: transform` and GPU-accelerated properties. The gradient sweep uses `translate` (composited).
- **Sparkline gradient**: One additional `<path>` element per sparkline — negligible DOM impact.
- **Motion safety**: All animations wrapped in `motion-safe:` or checked via `useReducedMotion()` — zero animation cost for users with reduced motion preference.

---

## Quality Rules Compliance

| Rule | Relevant? | How Satisfied |
|------|-----------|---------------|
| QR-001: No sequential loop updates | No | No DB operations in this PR |
| QR-002: All queries must have limits | No | No new queries — existing `getHealthTransitions(provider, 10)` already has limit |
| QR-003: No raw parseInt | No | No parseInt usage |
| QR-004: JSONB typed access | No | No JSONB changes |
| QR-005: Rate limiting fail closed | No | No rate limiting changes |
| QR-006: Dedup/idempotency TTL | No | No dedup logic |
| QR-007: Token validation format | No | No auth changes |
| QR-008: Public endpoint rate limiting | No | No new endpoints |
| QR-009: Fire-and-forget error logging | Yes | NotificationHealthWidget replaces `.catch(() => void 0)` with `setFetchError(true)` — errors now surface to UI |
| QR-010: Loops/waits must have timeouts | Yes | Polling uses `setInterval` with cleanup in useEffect return — guaranteed cleanup on unmount |
| QR-011: DB commit before fallible | No | No DB changes |
| QR-012: No hardcoded string literals | Yes | Event name `'tinyops:integrations-changed'` is already used as a string constant across 8+ components — consistent with existing pattern |
| QR-013: Centralized config | No | No env vars used |
| QR-014: No conflated states | Yes | NotificationHealthWidget now distinguishes `loading` (initial), `isRevalidating` (background refresh), and `fetchError` as separate states |
| QR-015: Bulk-load before loop | No | No loops over data |

---

## ESLint Rules Compliance

| ESLint Rule | Maps To | Status |
|-------------|---------|--------|
| `tinyops/no-parseint-without-validation` | QR-003 | No parseInt in changes |
| `tinyops/no-unbounded-query` | QR-002 | No new queries |
| `tinyops/no-await-in-loop` | QR-001/QR-015 | No await-in-loop patterns |
| `tinyops/no-new-map-without-bounded` | QR-005/QR-010 | No new Maps |
| `no-restricted-syntax` (process.env) | QR-013 | No process.env access |
| `no-restricted-syntax` (empty catch) | QR-009 | Removing `.catch(() => void 0)` in NotificationHealthWidget — replacing with error state |

**No exceptions**: `integration-health-widget.tsx` replaces the previous `.catch(() => { void 0; })` with `console.error(...)` (Phase 2.4). All empty catch handlers are eliminated in this PR.

---

## Changelog

**Include entry:** Yes
**Reason:** Fixes user-facing data accuracy bugs (fake sparklines, stale health), fixes a safety issue (wrong cancel endpoint), and adds polish. Users would have noticed all of these.
**Category:** fix
**Draft title:** "Fix stale health data and remove synthetic sparklines"
**Draft summary:** "Integration health dashboard now updates instantly on connect/disconnect, fake sparkline data replaced with honest empty states, and PR scan cancel fixed to target the correct endpoint."

---

## Migration Notes

No migrations required. All changes are frontend-only. No database schema changes, no API changes, no configuration changes.

---

## References

- Original ticket: GitHub Issue #444
- Canonical event pattern: `apps/web/src/components/dashboard/sidebar.tsx:170-171`
- Existing sparkline animation: `apps/web/src/components/pr-health/health-sparkline.tsx:59-69`
- Motion presets: `apps/web/src/components/ui/motion.tsx`
- API client methods: `apps/web/src/lib/api-client.ts:363-364` (cancelOrgScan), `511-512` (forceCancelScan)
- Business Review findings: Trust destruction from fake data, wrong cancel endpoint safety
- UX Review findings: Premium transitions, Vercel/Linear/Datadog patterns
- Consumer Review findings: Trust recovery requires honest empty states, 3 blockers rated
