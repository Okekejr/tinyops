## AI Context Summary

- **Purpose**: Fix 8 React/Next.js pattern violations causing hydration mismatches, client-side rendering bailouts, SVG visual collisions, interval thrash, and bypassed exit animations
- **Use When**: Implementing issue #442 fixes across the TinyOps frontend
- **Key Components**: ExpiryCountdown, HealthSparkline, CoverageRibbon, GapEventCard, RuleDetailPage, ApprovalsPage, TeamInvitePrompt, UpgradeBanner, RepoSwitcher
- **Critical Dependencies**: React 18 `useId()`, Framer Motion `useReducedMotion()`, Next.js `<Suspense>`
- **Common Patterns**: Callback ref stabilization, CSS-first responsive, Suspense boundary wrapping, AnimatePresence conditional structure
- **Related Files**: `docs/context/quality-rules.md`, `docs/context/audit-baseline.md`

# React Hydration, Suspense & Animation Fixes — Implementation Plan

## Skills To Be Used

- **manage-tests**: Use when implementing verification tests for Phase 1 (countdown reliability) and Phase 2 (sparkline uniqueness)

## Overview

Fix 8 frontend bugs found during the 2026-05-13 deep audit. These are correctness fixes — no feature changes, no business logic changes. Each fix applies a well-known React/Next.js pattern to resolve hydration mismatches, rendering bailouts, visual collisions, interval thrash, and bypassed exit animations.

Priority order (from business/consumer/UX reviews):
1. **ExpiryCountdown** — functional correctness in security flow
2. **HealthSparkline** — data visualization trustworthiness
3. **CoverageRibbon + GapEventCard** — mobile hydration mismatches
4. **RuleDetailPage + ApprovalsPage** — missing Suspense boundaries
5. **TeamInvitePrompt + UpgradeBanner** — exit animation bypass
6. **RepoSwitcher** — module-level prefersReducedMotion

## Current State Analysis

### Key Discoveries:
- `expiry-countdown.tsx:37` — `onExpire` in useEffect deps causes interval teardown/recreation on every parent re-render. The `expiredRef` guard exists but interval thrash means the timer may drift or never reach zero.
- `health-sparkline.tsx:53` — Hardcoded `id="sparkline-fill"` means all sparklines on a page share one gradient definition (SVG IDs are document-global).
- `coverage-ribbon.tsx:74` — `typeof window !== 'undefined' && window.innerWidth < 768` read during render. Server returns `false` (no window), client returns `true` on mobile. Hydration mismatch.
- `gap-event-card.tsx:45` — Same pattern in `useState` initializer. Server-side `typeof window !== 'undefined'` is `false`, so the fallback path executes differently than client.
- `rules/[id]/page.tsx:190` — `useSearchParams()` called at top level of default export. The rules LIST page (`rules/page.tsx:259`) correctly wraps in Suspense, but the detail page does not.
- `approvals/page.tsx:52` — `useSearchParams()` at top level. Has a `loading.tsx` file but no Suspense boundary in the page component itself.
- `team-invite-prompt.tsx:47` — `if (!visible) return null` before `<AnimatePresence>`. Exit animation defined at line 56 but never executes.
- `upgrade-banner.tsx:40` — Same pattern: `if (!visible || !repo) return null` before AnimatePresence.
- `repo-switcher.tsx:26-28` — `prefersReducedMotion` computed at module level. Evaluates once on import. Not reactive, and causes hydration mismatch on SSR (window undefined).

### Patterns to follow (from codebase):
- `rules/page.tsx:259` — Correct Suspense wrapper pattern: `<Suspense fallback={null}><PageContent /></Suspense>`
- `repo-switcher.tsx:322-443` — Correct AnimatePresence pattern (conditional inside `<AnimatePresence>{open && <motion.div>}</AnimatePresence>`)
- `coverage-ribbon.tsx:64` — Correctly uses `useReducedMotion()` hook inside component

## What We're NOT Doing

- No new features or UI changes (exception: ExpiryCountdown adds seconds display in final minute — justified as correctness improvement for a security-sensitive flow where second-level precision prevents user confusion)
- No design system modifications
- No backend changes
- No database migrations
- No new dependencies (all hooks/patterns already available)
- No refactoring beyond the minimum required to fix each bug
- No staggered sparkline draw-on animation (nice-to-have, out of scope for bug fix)

---

## Phase 1: ExpiryCountdown — Stabilize Timer Callback

### Overview
Fix interval thrash caused by `onExpire` in useEffect dependency array. The parent passes an inline arrow function, creating a new reference every render, which tears down and recreates the interval.

### Implementation:

#### 1. Stabilize onExpire with a ref
**File**: `apps/web/src/app/transfer-undo/expiry-countdown.tsx`
**Changes**: Store `onExpire` in a ref, remove from effect deps

```tsx
// Current (line 37):
}, [expiresAtMs, onExpire]);

// Fix: Add onExpire ref, remove from deps
const onExpireRef = useRef(onExpire);
onExpireRef.current = onExpire;

// In the effect, call onExpireRef.current() instead of onExpire()
// Remove onExpire from the dependency array
```

**Full corrected file:**

```tsx
'use client';

import { useState, useEffect, useRef } from 'react';

interface ExpiryCountdownProps {
  expiresAt: string;
  onExpire: () => void;
}

export function ExpiryCountdown({ expiresAt, onExpire }: ExpiryCountdownProps) {
  const expiresAtMs = new Date(expiresAt).getTime();
  const expiredRef = useRef(false);
  const onExpireRef = useRef(onExpire);
  onExpireRef.current = onExpire;

  const [remaining, setRemaining] = useState(() => Math.max(0, expiresAtMs - Date.now()));

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;

    function recalculate() {
      const left = Math.max(0, expiresAtMs - Date.now());
      setRemaining(left);
      if (left === 0 && !expiredRef.current) {
        expiredRef.current = true;
        onExpireRef.current();
        return;
      }
      // Adaptive tick: 1s when < 5 min, 60s otherwise. Re-evaluated every tick.
      const nextTick = left <= 5 * 60_000 ? 1_000 : 60_000;
      timer = setTimeout(recalculate, nextTick);
    }

    // Fire immediately on mount to catch already-expired timers
    recalculate();

    function handleVisibility() {
      if (document.visibilityState === 'visible') {
        clearTimeout(timer);
        recalculate();
      }
    }
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [expiresAtMs]);

  if (remaining <= 0) {
    return <span className="text-content-secondary font-medium">Expired</span>;
  }

  const totalMinutes = Math.ceil(remaining / 60_000);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;

  if (hours >= 4) {
    return <span className="text-content-secondary font-medium">Available for 24 hours from the transfer</span>;
  }

  // Show seconds in the final minute for urgency in this security-sensitive flow
  if (remaining < 60_000) {
    const seconds = Math.ceil(remaining / 1000);
    return (
      <span className="text-content-secondary font-medium">
        Expires in {seconds}s
      </span>
    );
  }

  const display = hours > 0 ? `${hours}h ${minutes}m` : `${minutes}m`;

  return (
    <span className="text-content-secondary font-medium">
      Expires in {display}
    </span>
  );
}
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `ExpiryCountdown` fires `onExpire` exactly once when timer reaches zero (advance fake timers to expiry)
- `ExpiryCountdown` continues counting down without restart when parent re-renders with a new `onExpire` reference mid-countdown (test observable behavior: re-render component with new prop, advance timers, verify countdown did not restart from beginning)
- `ExpiryCountdown` handles visibility change (dispatch `visibilitychange` event) and recalculates correctly
- `ExpiryCountdown` shows "Expired" immediately when `expiresAt` is in the past
- `ExpiryCountdown` shows seconds display (e.g., "30s") when remaining time is under 1 minute
- `ExpiryCountdown` ticks every second when under 5 minutes remaining (verify display updates each second)

### Success Criteria:

#### Automated Verification:
- [ ] TypeScript compiles without errors
- [ ] No ESLint warnings on the file
- [ ] Component renders without hydration warnings

#### Manual Verification:
- [ ] Navigate to transfer-undo page, verify countdown ticks reliably
- [ ] Trigger parent re-renders (e.g., by interacting with other state on the page) — confirm timer does not reset or stall
- [ ] Let countdown reach zero — verify `onExpire` fires exactly once
- [ ] Put tab in background, return after 1+ minute — verify time jumps correctly
- [ ] With < 5 minutes remaining, verify countdown updates every second (responsive in final minutes)
- [ ] With < 1 minute remaining, verify seconds display (e.g., "Expires in 42s")
- [ ] Open page when `expiresAt` is already past — verify "Expired" shows immediately and `onExpire` fires on mount

---

## Phase 2: HealthSparkline — Unique SVG Gradient IDs

### Overview
Replace hardcoded `id="sparkline-fill"` with `useId()` so each sparkline instance has its own gradient definition.

### Implementation:

#### 1. Use React 18 useId() for gradient ID
**File**: `apps/web/src/components/pr-health/health-sparkline.tsx`
**Changes**: Import `useId`, generate unique ID, reference in gradient and fill path

```tsx
// Add to imports:
import { useId } from 'react';

// Inside component, BEFORE the early return (Rules of Hooks — hooks cannot be conditional):
const gradientId = useId();

// Replace line 53:
// <linearGradient id="sparkline-fill" ...>
// With:
// <linearGradient id={gradientId} ...>

// Replace line 58:
// <path d={fillD} fill="url(#sparkline-fill)" />
// With:
// <path d={fillD} fill={`url(#${gradientId})`} />
```

**Full corrected file:**

```tsx
'use client';

import { useId } from 'react';
import { motion, useReducedMotion } from 'framer-motion';

interface HealthSparklineProps {
  data: number[];
  currentValue: number;
  delta: number;
  height?: number;
}

export function HealthSparkline({ data, currentValue, delta, height = 80 }: HealthSparklineProps) {
  const gradientId = useId();
  const prefersReducedMotion = useReducedMotion();

  if (data.length < 2) {
    return (
      <div className="flex items-center justify-center text-xs text-content-tertiary" style={{ height }}>
        Not enough data yet
      </div>
    );
  }

  const width = 280;
  const padding = 4;
  const chartWidth = width - padding * 2;
  const chartHeight = height - padding * 2;

  const min = Math.min(...data) - 5;
  const max = Math.max(...data) + 5;
  const range = max - min || 1;

  const points = data.map((v, i) => ({
    x: padding + (i / (data.length - 1)) * chartWidth,
    y: padding + chartHeight - ((v - min) / range) * chartHeight,
  }));

  const pathD = points
    .map((p, i) => {
      if (i === 0) return `M ${p.x} ${p.y}`;
      const prev = points[i - 1];
      const cpx1 = prev.x + (p.x - prev.x) / 3;
      const cpx2 = prev.x + (2 * (p.x - prev.x)) / 3;
      return `C ${cpx1} ${prev.y}, ${cpx2} ${p.y}, ${p.x} ${p.y}`;
    })
    .join(' ');

  const fillD = `${pathD} L ${points[points.length - 1].x} ${padding + chartHeight} L ${points[0].x} ${padding + chartHeight} Z`;

  const totalLength = 500;

  return (
    <div>
      <svg viewBox={`0 0 ${width} ${height}`} className="w-full" style={{ height }}>
        <defs>
          <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="rgb(var(--accent))" stopOpacity="0.15" />
            <stop offset="100%" stopColor="rgb(var(--accent))" stopOpacity="0" />
          </linearGradient>
        </defs>
        <path d={fillD} fill={`url(#${gradientId})`} />
        <motion.path
          d={pathD}
          fill="none"
          stroke="rgb(var(--accent))"
          strokeWidth={1.5}
          strokeLinecap="round"
          strokeDasharray={totalLength}
          initial={{ strokeDashoffset: prefersReducedMotion ? 0 : totalLength }}
          animate={{ strokeDashoffset: 0 }}
          transition={prefersReducedMotion ? { duration: 0 } : { duration: 0.6, ease: 'easeOut' }}
        />
      </svg>
      <div className="flex items-baseline gap-2 mt-1">
        <span className="text-lg font-semibold font-mono text-content-primary">{currentValue}</span>
        <span className={`text-xs ${delta >= 0 ? 'text-success' : 'text-danger'}`}>
          {delta >= 0 ? '▲' : '▼'} {Math.abs(delta)} from start
        </span>
      </div>
    </div>
  );
}
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- Rendering 5 `HealthSparkline` instances produces 5 unique gradient IDs in the DOM
- Each `<path>` fill attribute references its own gradient ID, not a shared one

### Success Criteria:

#### Automated Verification:
- [ ] TypeScript compiles without errors
- [ ] No ESLint warnings

#### Manual Verification:
- [ ] Open PR Health dashboard with multiple repos/metrics showing sparklines
- [ ] Visually verify each sparkline has its own distinct gradient fill
- [ ] Inspect DOM — confirm no duplicate `id` attributes across sparkline SVGs

---

## Phase 3: CoverageRibbon + GapEventCard — CSS-First Responsive

### Overview
Remove `window.innerWidth` reads during render that cause hydration mismatches on mobile. Replace with CSS-based responsive sizing (ribbon) and a safe server-matching default (card).

### Implementation:

#### 1. CoverageRibbon — Replace window.innerWidth with CSS
**File**: `apps/web/src/components/policies/coverage-ribbon.tsx`
**Changes**: Remove JS-based min-width calculation at line 74, use CSS responsive classes instead. **Delete the `minWidth` property from the style object entirely.**

Note: Tailwind uses default breakpoints (`sm: 640px`, `md: 768px`). The original code uses 768px as the breakpoint, so we use `md:` for the desktop size.

```tsx
// Current (lines 74-75):
const minWidth = typeof window !== 'undefined' && window.innerWidth < 768 ? 44 : 8;
const actualWidth = Math.max(widthPercent, minWidth / 10);

// Fix: Remove both lines. Replace with:
const actualWidth = Math.max(widthPercent, 0.8); // 0.8% minimum for visibility
```

The style block (line 93-98) becomes — **explicitly remove `minWidth` property**:
```tsx
style={{
  left: `${startPercent}%`,
  width: `${actualWidth}%`,
  background: `radial-gradient(circle at var(--glow-x, 50%) var(--glow-y, 50%), hsl(var(--status-warning) / 0.15), transparent 60%)`,
}}
```

Add Tailwind class for responsive min-width (mobile-first: 44px default, 8px on md+):
```tsx
className={cn(
  'absolute top-0 h-full cursor-pointer min-w-[44px] md:min-w-[8px]',
  // ... rest of existing classes unchanged
)}
```

**Why `min-w-[44px] md:min-w-[8px]`**: Tailwind is mobile-first. The base `min-w-[44px]` applies to all viewports, then `md:min-w-[8px]` overrides at 768px+ (matching the original 768px threshold). This is cleaner than using `max-md:` and avoids the redundant `sm:min-w-[8px]` class.

**Important**: The inline `style` attribute has higher specificity than Tailwind utility classes. The `minWidth` property MUST be removed from the style object, otherwise the CSS classes are dead code.

#### 2. GapEventCard — Safe useState initializer
**File**: `apps/web/src/components/policies/gap-event-card.tsx`
**Changes**: Remove `window.innerWidth` from useState initializer. Use a server-safe default, adjust in `useLayoutEffect` for mobile (fires before paint, prevents flash of expanded content).

```tsx
// Current (lines 43-47):
const [expanded, setExpanded] = useState(() => {
  if (defaultExpanded !== undefined) return defaultExpanded;
  if (typeof window !== 'undefined' && window.innerWidth < 768) return false;
  return gap.affectedPRs.length <= 3;
});

// Fix: Server-safe default (matches both SSR and client initial render)
const [expanded, setExpanded] = useState(() => {
  if (defaultExpanded !== undefined) return defaultExpanded;
  return gap.affectedPRs.length <= 3;
});

// Use useLayoutEffect to collapse on mobile BEFORE paint (no visible flash)
// eslint-disable-next-line react-hooks/exhaustive-deps -- intentionally mount-only: adjusts for mobile viewport after hydration
useLayoutEffect(() => {
  if (defaultExpanded !== undefined) return;
  if (window.innerWidth < 768 && gap.affectedPRs.length > 3) {
    setExpanded(false);
  }
}, []);
```

**Why `useLayoutEffect` over `useEffect`:** `useEffect` fires after paint, which means on mobile the user would briefly see the card expanded (matching server render) then collapse — a visible layout shift. `useLayoutEffect` fires synchronously before the browser paints, preventing any visual flicker. Since this is a `'use client'` component, `useLayoutEffect` is safe.

Also update imports:
```tsx
import { useState, useLayoutEffect } from 'react';
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `CoverageRibbon` renders without hydration warnings (mock SSR environment)
- `GapEventCard` with > 3 PRs defaults to expanded on desktop, collapses on mobile after mount

### Success Criteria:

#### Automated Verification:
- [ ] TypeScript compiles without errors
- [ ] No hydration mismatch warnings in browser console (mobile viewport)
- [ ] Zero CLS reported by Lighthouse on policy pages (mobile)

#### Manual Verification:
- [ ] Open policy page on mobile viewport (375px) — no layout shift visible
- [ ] Ribbon segments are tappable on mobile (44px touch target via CSS)
- [ ] Ribbon segments are compact on desktop (8px minimum via `md:min-w-[8px]`)
- [ ] GapEventCard with > 3 PRs starts collapsed on ALL viewports (server default: `gap.affectedPRs.length <= 3` = false)
- [ ] GapEventCard with <= 3 PRs starts expanded on all viewports (no flash, no collapse)
- [ ] No visible flash of expanded-then-collapsed content on mobile (useLayoutEffect fires before paint)

---

## Phase 4: RuleDetailPage + ApprovalsPage — Suspense Boundaries

### Overview
Wrap `useSearchParams()` usage in Suspense boundaries. Without this, Next.js App Router deopts the entire page to client-side rendering (no SSR, flash of empty content).

### Implementation:

#### 1. Rules Detail Page — Extract content into inner component
**File**: `apps/web/src/app/(dashboard)/rules/[id]/page.tsx`
**Changes**: Rename current default export to `RuleDetailContent`, create new default export that wraps in Suspense with `fallback={null}`

**Why `fallback={null}`:** The rules detail page already has its own internal loading state (shows "Loading rule..." with a PageTransition wrapper). Adding a visible Suspense skeleton on top would create a double-loading experience: Suspense skeleton flashes, then immediately replaced by the internal loading state, then content. The `rules/page.tsx:259` uses the exact same pattern (`<Suspense fallback={null}>`) for the same reason. The Suspense boundary here is solely to prevent the Next.js client-side rendering deopt from `useSearchParams`, not to provide a visible loading fallback.

```tsx
// Add Suspense to imports (line 1 area):
import { Suspense } from 'react';

// At line 187, change:
// export default function RuleDetailPage() {
// To:
function RuleDetailContent() {

// Add new default export above or below:
export default function RuleDetailPage() {
  return (
    <Suspense fallback={null}>
      <RuleDetailContent />
    </Suspense>
  );
}
```

#### 2. Approvals Page — Same pattern
**File**: `apps/web/src/app/(dashboard)/approvals/page.tsx`
**Changes**: Rename current default export to `ApprovalsContent`, create new default export that wraps in Suspense with `fallback={null}`

**Why `fallback={null}` here too:** The approvals directory already has `loading.tsx` which provides the route-level loading skeleton. The inline Suspense boundary's job is just to prevent the `useSearchParams` deopt. Using `fallback={null}` avoids: (a) duplicating the `loading.tsx` skeleton, (b) creating an inconsistent skeleton experience between route-level and client-navigation loading, and (c) a flash-of-skeleton on fast connections.

```tsx
// Add Suspense to imports:
import { Suspense } from 'react';

// Change:
// export default function ApprovalsPage() {
// To:
function ApprovalsContent() {

// Add new default export:
export default function ApprovalsPage() {
  return (
    <Suspense fallback={null}>
      <ApprovalsContent />
    </Suspense>
  );
}
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- Both pages render without "useSearchParams must be wrapped in Suspense" warning
- `useSearchParams` correctly reads query parameters after hydration

### Success Criteria:

#### Automated Verification:
- [ ] TypeScript compiles without errors
- [ ] No console warnings about missing Suspense boundaries
- [ ] `next build` succeeds without useSearchParams bailout warnings

#### Manual Verification:
- [ ] Navigate to rules/[id] — page renders via internal loading state (no blank flash)
- [ ] Navigate to approvals — page renders via route-level `loading.tsx` skeleton (no blank flash)
- [ ] Deep-link with query params (e.g., `?tab=history`) still works correctly after hydration
- [ ] Navigate to rule detail, hit Back immediately during load — verify no console errors, no leaked network requests, no orphaned toast notifications from the abandoned page
- [ ] Approvals polling stops cleanly when navigating away mid-load

---

## Phase 5: TeamInvitePrompt + UpgradeBanner — Fix AnimatePresence Exit

### Overview
Both components return `null` before AnimatePresence renders, preventing exit animations. Fix by moving the conditional INSIDE AnimatePresence.

### Implementation:

#### 1. TeamInvitePrompt — Restructure conditional
**File**: `apps/web/src/components/pr-health/team-invite-prompt.tsx`
**Changes**: Remove `if (!visible) return null` gate. Move conditional inside AnimatePresence. Use design system timing tokens from `@/components/ui/motion` and asymmetric exit direction (exit upward `y: -4` matching `presets.fadeIn`).

```tsx
// Add import:
import { timing } from '@/components/ui/motion';

// Remove line 47:
// if (!visible) return null;

// Change the return to:
return (
  <AnimatePresence>
    {visible && (
      <motion.div
        key="team-invite-prompt"
        initial={{ opacity: 0, y: 6 }}
        animate={{ opacity: 1, y: 0 }}
        exit={{ opacity: 0, y: -4, transition: timing.exit }}
        transition={timing.enter}
        className="rounded-xl border border-edge bg-surface-secondary/50 p-5"
      >
        {/* existing content unchanged */}
      </motion.div>
    )}
  </AnimatePresence>
);
```

**Why asymmetric exit:** The design system's `presets.fadeIn` uses `exit: { opacity: 0, y: -4 }` — elements exit upward (being "sent away") rather than sliding back down to their origin. This matches the `timing.exit` curve `[0.4, 0, 1, 1]` (200ms) for exit and `timing.enter` curve `[0, 0, 0.2, 1]` (300ms) for enter.

#### 2. UpgradeBanner — Same restructure
**File**: `apps/web/src/components/pr-health/upgrade-banner.tsx`
**Changes**: Remove `if (!visible || !repo) return null` gate. Move conditional inside AnimatePresence. Use design system timing tokens and asymmetric exit.

```tsx
// Add import:
import { timing } from '@/components/ui/motion';

// Remove line 40:
// if (!visible || !repo) return null;

// Compute repoName safely (handle null repo):
const repoName = repo?.split('/').pop() ?? repo ?? '';

// Change the return to:
return (
  <AnimatePresence>
    {visible && repo && (
      <motion.div
        key="upgrade-banner"
        initial={{ opacity: 0, y: 6 }}
        animate={{ opacity: 1, y: 0 }}
        exit={{ opacity: 0, y: -4, transition: timing.exit }}
        transition={timing.enter}
        className="rounded-xl border border-accent/10 bg-gradient-to-r from-accent/5 to-transparent p-5"
      >
        {/* existing content unchanged */}
      </motion.div>
    )}
  </AnimatePresence>
);
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `TeamInvitePrompt` exit animation fires when `visible` becomes false (assert motion.div stays in DOM briefly with exit styles)
- `UpgradeBanner` exit animation fires on dismiss click

### Success Criteria:

#### Automated Verification:
- [ ] TypeScript compiles without errors
- [ ] No ESLint warnings

#### Manual Verification:
- [ ] Trigger team invite prompt visibility (activate conditions) — verify smooth entry animation (slides up, 300ms)
- [ ] Dismiss team invite prompt — verify smooth exit animation (fades up/out, 200ms). Must NOT pop/disappear instantly
- [ ] Trigger upgrade banner visibility — verify smooth entry animation
- [ ] Dismiss upgrade banner — verify smooth exit animation (fades up/out, 200ms)
- [ ] After dismiss, element is fully removed from DOM (not just invisible)
- [ ] Navigate away from PR Health page during banner animation — verify no console errors or orphaned animations

---

## Phase 6: RepoSwitcher — Reactive Reduced Motion

### Overview
Replace module-level `prefersReducedMotion` constant with Framer Motion's `useReducedMotion()` hook inside the component. This makes it reactive (responds to OS preference changes) and SSR-safe.

### Implementation:

#### 1. Move prefersReducedMotion inside component
**File**: `apps/web/src/components/pr-health/repo-switcher.tsx`
**Changes**: Remove module-level constant (lines 26-32), use `useReducedMotion()` hook inside component, derive `transition` inside component

```tsx
// Remove lines 26-32:
// const prefersReducedMotion = ...
// const transition = prefersReducedMotion ? ... : ...;

// Add useReducedMotion to the framer-motion import (line 4):
import { motion, AnimatePresence, useReducedMotion } from 'framer-motion';

// Add useMemo to the React import (line 1):
import { useState, useRef, useEffect, useCallback, useMemo } from 'react';

// Inside the RepoSwitcher component function (after line 43):
const prefersReducedMotion = useReducedMotion();
const transition = useMemo(
  () => prefersReducedMotion ? { duration: 0 } : { duration: 0.15, ease: 'easeOut' as const },
  [prefersReducedMotion],
);
```

**Why `useMemo`:** The original module-level constant was a stable reference. Moving it inside the component would create a new object on every render. While functionally harmless, wrapping in `useMemo` keyed on `prefersReducedMotion` maintains referential stability and is consistent with performance-conscious patterns.

Also update line 252 where `prefersReducedMotion` is referenced for the health dot pulse — this will now correctly use the hook value.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `RepoSwitcher` renders without hydration warnings (no window access at module level)
- Animation transitions respect reduced motion preference when toggled

### Success Criteria:

#### Automated Verification:
- [ ] TypeScript compiles without errors
- [ ] No hydration mismatch from module-level window access
- [ ] No ESLint warnings

#### Manual Verification:
- [ ] Open repo switcher, toggle OS reduced motion preference — verify animations stop/start immediately
- [ ] Verify popover still opens/closes smoothly with normal motion preference
- [ ] Verify health dot pulse animation respects reduced motion reactively

---

## Testing Strategy

Tests are integrated into each phase above. The preferred approach is TDD — write tests before or alongside implementation. Key test focus areas:

1. **Phase 1 (highest priority)**: Timer reliability tests — verify `onExpire` fires exactly once, interval is not thrashed by parent re-renders
2. **Phase 2**: DOM uniqueness — verify multiple sparklines produce unique gradient IDs
3. **Phases 3-6**: Hydration safety — verify no console warnings in SSR simulation

All tests use the existing test infrastructure (`vitest` + `@testing-library/react`).

## Performance Considerations

- **No performance regressions**: All fixes use lightweight patterns (refs, CSS, hooks)
- **Improved performance**: Suspense boundaries enable partial prerendering — shell renders from server, interactive parts hydrate client-side
- **Reduced re-renders**: Removing `onExpire` from effect deps eliminates unnecessary interval teardown/recreation cycles
- **CSS-first responsive**: Removes layout-triggering JS calculations from render path

## Quality Rules Compliance (REQUIRED)

| Rule | Relevant? | How Satisfied |
|------|-----------|---------------|
| QR-001: No sequential loop updates | No | No DB operations in this PR |
| QR-002: All queries must have limits | No | No DB queries in this PR |
| QR-003: No raw parseInt | No | No parseInt changes (existing parseInt in repo-switcher line 228 is already guarded by fallback `\|\| '0'`) |
| QR-004: JSONB typed access | No | No JSONB access |
| QR-005: Rate limiting fail closed | No | No rate limiting |
| QR-006: Dedup TTL | No | No dedup mechanisms |
| QR-007: Token format validation | No | No token validation |
| QR-008: Public endpoint rate limiting | No | No endpoints |
| QR-009: Fire-and-forget logging | No | No fire-and-forget promises |
| QR-010: Loops must have timeouts | No | Existing interval in ExpiryCountdown already has cleanup (clearInterval) |
| QR-011: DB commit before side-effects | No | No DB operations |
| QR-012: No hardcoded enum strings | No | No enum-like values changed |
| QR-013: Centralized config | No | No env vars accessed |
| QR-014: Distinct states | No | No status fields |
| QR-015: Bulk-load before loop | No | No loops with fetches |

## ESLint Rules Compliance (REQUIRED)

| ESLint Rule | Maps To | Impact |
|-------------|---------|--------|
| `tinyops/no-parseint-without-validation` | QR-003 | N/A — no parseInt changes |
| `tinyops/no-unbounded-query` | QR-002 | N/A — no queries |
| `tinyops/no-await-in-loop` | QR-001/QR-015 | N/A — no async loops |
| `tinyops/no-new-map-without-bounded` | QR-005/QR-010 | N/A — no Map creation |
| `no-restricted-syntax` (process.env) | QR-013 | N/A — no env access |
| `no-restricted-syntax` (empty catch) | QR-009 | N/A — no empty catches added |

All changes are frontend-only (`apps/web/src/`). Backend ESLint rules do not apply.

## Changelog

**Include entry:** Yes
**Reason:** Multiple user-visible bugs fixed — layout shifts on mobile, broken sparkline colors, stuck countdown timer, janky dismiss animations. Developers/users would have noticed these.
**Category:** fix
**Draft title:** "Fix React hydration mismatches, SVG collisions, and animation bugs"
**Draft summary:** "Resolved 8 frontend issues: stabilized transfer-undo countdown timer, fixed sparkline gradient collisions, eliminated mobile layout shifts on policy pages, added missing Suspense boundaries, and restored dismiss animations on banners."

## Migration Notes

No migrations required. All changes are client-side React component fixes.

## References

- Original issue: GitHub #442
- Rules page Suspense pattern: `apps/web/src/app/(dashboard)/rules/page.tsx:257-262`
- Correct AnimatePresence pattern: `apps/web/src/components/pr-health/repo-switcher.tsx:322-443`
- Correct useReducedMotion usage: `apps/web/src/components/policies/coverage-ribbon.tsx:64`
- React 18 useId docs: https://react.dev/reference/react/useId
- Next.js useSearchParams Suspense requirement: https://nextjs.org/docs/app/api-reference/functions/use-search-params
