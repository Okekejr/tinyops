## AI Context Summary

- **Purpose**: Add a transitional "session complete" empty state to the suggestions page that shows session stats before settling into the default healthy state
- **Use When**: Implementing issue #508 — celebratory empty state with session stats
- **Key Components**: suggestions/page.tsx, new session-complete-state.tsx component
- **Critical Dependencies**: Framer Motion, existing AnimatePresence flow, sidebar badge polling
- **Common Patterns**: useReducedMotion, spring animations, optimistic state updates, exitActionsRef
- **Related Files**: apps/web/src/app/(dashboard)/suggestions/page.tsx, apps/web/src/components/onboarding/onboarding-scan-flow.tsx (all-clear pattern)

# Suggestions: Session Complete State — Implementation Plan

## Skills To Be Used

- **manage-tests**: Use in Phase 3 for component unit tests

## Overview

When a user processes all suggestions on the `/suggestions` page in a single visit (via accept, dismiss, or snooze), show a transitional state displaying session stats before auto-fading to the permanent "Your setup looks healthy" empty state. The tone adapts based on whether rules were created or all suggestions were dismissed/snoozed.

## Current State Analysis

### Key Discoveries:

- **Empty state** (`page.tsx:446-454`): Plain `rounded-xl border` card with Lightbulb icon and two lines of text. No animation, no CTA.
- **AnimatePresence** (`page.tsx:457`): Uses `mode="popLayout"` for suggestion card list. Cards have distinct exit animations per action type (accepted=scale up, dismissed=slide left, snoozed=slide down). Exit duration is 200ms (`full-suggestion-card.tsx:64`).
- **Action handlers** track exits via `exitActionsRef.current.set(id, 'accepted'|'dismissed'|'snoozed')` — we can piggyback on this to count session actions.
- **Undo mechanism** (`page.tsx:238-263`): Dismiss/snooze have 7-second undo toasts that re-splice items back into state. Accept is pessimistic (no undo).
- **Sidebar badge** (`sidebar.tsx:169-171`): Polls `getSuggestionCount()` every 60s + on visibility change. Listens for `tinyops:integrations-changed` events. Uses `setSuggestionCount(r.count)`.
- **Reduced motion** (`full-suggestion-card.tsx:44`): Uses `useReducedMotion()` from Framer Motion. Established pattern.
- **Onboarding all-clear** (`onboarding-scan-flow.tsx:458-509`): ShieldCheck icon with spring animation (`stiffness: 400, damping: 20`), `bg-success/10 rounded-2xl` container, success color.
- **Data shape** (`page.tsx:108`): `usePoll` returns `{ data, setData, loading }`. `data.activeCount` is the global active count across all sources.
- **activeCount caveat**: When a source filter is active, `data.data.length === 0` may be true while unfiltered suggestions still exist. `activeCount` reflects the global count but is decremented client-side during optimistic removals. When a filter is active, we cannot rely on `activeCount === 0` alone since it reflects the user's local mutations on filtered data.

## What We're NOT Doing

- No changes to the dashboard `AISuggestionsWidget` (scope is /suggestions page only)
- No server-side session tracking or persistence
- No localStorage/sessionStorage for session counts
- No confetti, particles, sound effects, or gamification
- No "Great job!" or patronizing copy
- No counting animations on stat numbers
- No changes to existing suggestion card exit animations
- No new API endpoints
- No database changes
- No `filter: blur()` CSS animations (not GPU-composited; using transform+opacity instead)

## Implementation Approach

Pure frontend enhancement. Track session action counts in a `useRef`, detect the "just cleared" transition with a debounced trigger (to let exit animations finish), render a new `SessionCompleteState` component with auto-dismiss timer and progress bar, then crossfade to the existing healthy state. Handle undo rollback by watching for data re-appearing during the transition window. Stabilize all callbacks with `useCallback` to prevent timer instability.

**Detection condition**: `data.data.length === 0 && !data.hasMore && page === 1 && sourceFilter === undefined && hasSessionActions()`. This ensures:
1. No suggestions on the current page
2. No more pages of suggestions
3. We are on page 1 (prevents false trigger when page 2 is cleared but page 1 still has data — `usePoll` doesn't re-fetch immediately on page change)
4. No source filter is active (prevents false trigger when only filtered suggestions are cleared)
5. The user actually performed actions this session

---

## Phase 1: Session Action Tracking

### Overview
Add a ref-based counter to the suggestions page that tracks accepted/dismissed/snoozed counts per page mount. Increment in ALL removal paths (success, 404, 409). Decrement on undo.

### Implementation:

#### 1. Session counter ref and constants
**File**: `apps/web/src/app/(dashboard)/suggestions/page.tsx`
**Changes**: Add ref and named constants

```tsx
// After existing refs (line ~42)
const sessionActionsRef = useRef({ accepted: 0, dismissed: 0, snoozed: 0 });

// Named constants for timer durations (top of file, after imports)
const SESSION_COMPLETE_DELAY_MS = 300;
const SESSION_COMPLETE_DURATION_MS = 8000;
const SESSION_COMPLETE_DURATION_REDUCED_MS = 5000;
```

#### 2. Increment in handleAccept — ALL removal paths
**File**: `apps/web/src/app/(dashboard)/suggestions/page.tsx`
**Changes**: Increment counter in success AND 404/409 branches

In `handleAccept` try block (after `setData` at ~line 156):
```tsx
sessionActionsRef.current.accepted++;
```

In `handleAccept` 404 catch branch (after `setData` at ~line 177):
```tsx
sessionActionsRef.current.accepted++;
```

In `handleAccept` 409 catch branch (after `setData` at ~line 192):
```tsx
sessionActionsRef.current.accepted++;
```

#### 3. Increment in handleCustomizeAccepted
**File**: `apps/web/src/app/(dashboard)/suggestions/page.tsx`
**Changes**: After removal in `handleCustomizeAccepted` (~line 373)

```tsx
sessionActionsRef.current.accepted++;
```

#### 4. Increment in handleDismiss
**File**: `apps/web/src/app/(dashboard)/suggestions/page.tsx`
**Changes**: After optimistic removal (~line 223, after `setData`)

```tsx
sessionActionsRef.current.dismissed++;
```

#### 5. Increment in handleSnooze
**File**: `apps/web/src/app/(dashboard)/suggestions/page.tsx`
**Changes**: After optimistic removal (~line 296, after `setData`)

```tsx
sessionActionsRef.current.snoozed++;
```

#### 6. Undo decrements
**File**: `apps/web/src/app/(dashboard)/suggestions/page.tsx`
**Changes**: Decrement in undo callbacks

In `handleDismiss` undo onClick (~line 241):
```tsx
sessionActionsRef.current.dismissed--;
```

In `handleSnooze` undo onClick (~line 317):
```tsx
sessionActionsRef.current.snoozed--;
```

#### 7. Rollback decrements (network failure)
**File**: `apps/web/src/app/(dashboard)/suggestions/page.tsx`
**Changes**: Decrement when dismiss/snooze API fails and item is rolled back

In `handleDismiss` catch block (where `removedItem` is re-spliced, ~line 270):
```tsx
sessionActionsRef.current.dismissed--;
```

In `handleSnooze` catch block (where `removedItem` is re-spliced, ~line 346):
```tsx
sessionActionsRef.current.snoozed--;
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- Session counter increments correctly for each action type
- Counter increments on 404/409 accept branches (item is gone either way)
- Undo decrements the correct counter
- Network failure rollback decrements the correct counter
- Counters reset on component remount

### Success Criteria:

#### Automated Verification:
- [ ] TypeScript compiles without errors
- [ ] Linting passes (no eslint-disable needed)
- [ ] No runtime errors when processing suggestions

#### Manual Verification:
- [ ] Console.log confirms counters increment on accept/dismiss/snooze
- [ ] Console.log confirms increment on 404/409 accept errors
- [ ] Undo correctly decrements the counter
- [ ] Network failure rollback decrements the counter
- [ ] Navigating away and back resets counters to 0

---

## Phase 2: SessionCompleteState Component

### Overview
Create the new transitional component with tone-adaptive copy, GPU-composited animations (transform+opacity only), auto-dismiss timer with progress bar, visible dismiss affordance, and proper accessibility.

### Implementation:

#### 1. New component file
**File**: `apps/web/src/components/suggestions/session-complete-state.tsx`
**Changes**: Create new file

```tsx
'use client';

import { useEffect, useRef, useCallback } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import { ShieldCheck, CheckCircle2, X } from 'lucide-react';
import Link from 'next/link';

const AUTO_DISMISS_MS = 8000;
const AUTO_DISMISS_REDUCED_MS = 5000;

interface SessionCompleteStateProps {
  accepted: number;
  dismissed: number;
  snoozed: number;
  onDismiss: () => void;
}

export function SessionCompleteState({
  accepted,
  dismissed,
  snoozed,
  onDismiss,
}: SessionCompleteStateProps) {
  const reducedMotion = useReducedMotion();
  const onDismissRef = useRef(onDismiss);
  onDismissRef.current = onDismiss;
  const timerRef = useRef<ReturnType<typeof setTimeout>>();
  const pausedAtRef = useRef<number | null>(null);
  const remainingRef = useRef(reducedMotion ? AUTO_DISMISS_REDUCED_MS : AUTO_DISMISS_MS);
  const startedAtRef = useRef(Date.now());

  const dismiss = useCallback(() => {
    onDismissRef.current();
  }, []);

  // Auto-dismiss timer with visibility pause
  useEffect(() => {
    const duration = reducedMotion ? AUTO_DISMISS_REDUCED_MS : AUTO_DISMISS_MS;
    remainingRef.current = duration;
    startedAtRef.current = Date.now();

    timerRef.current = setTimeout(dismiss, duration);

    const handleVisibility = () => {
      if (document.hidden) {
        // Pause: calculate remaining time
        if (timerRef.current) clearTimeout(timerRef.current);
        const elapsed = Date.now() - startedAtRef.current;
        remainingRef.current = Math.max(0, remainingRef.current - elapsed);
        pausedAtRef.current = Date.now();
      } else {
        // Resume: restart timer with remaining time
        pausedAtRef.current = null;
        startedAtRef.current = Date.now();
        timerRef.current = setTimeout(dismiss, remainingRef.current);
      }
    };

    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [dismiss, reducedMotion]);

  // Keyboard dismiss (Escape) — only if no dialog/sheet is open
  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        const hasOpenDialog = document.querySelector('[role="dialog"][data-state="open"], [data-radix-dialog-overlay]');
        if (!hasOpenDialog) dismiss();
      }
    };
    document.addEventListener('keydown', handleKey);
    return () => document.removeEventListener('keydown', handleKey);
  }, [dismiss]);

  // Tone: positive if any rules created, neutral if all dismissed/snoozed
  const isPositive = accepted > 0;
  const heading = isPositive ? 'All caught up' : 'All reviewed';
  const subtitle = isPositive
    ? 'Your new rules are observing in the background.'
    : 'We’ll surface new suggestions as we spot them.';
  const Icon = isPositive ? ShieldCheck : CheckCircle2;
  const iconColorClass = isPositive ? 'text-success' : 'text-content-secondary';
  const iconBgClass = isPositive ? 'bg-success/10' : 'bg-surface-tertiary';

  // Build stats line (only non-zero counts, numbers in tabular-nums for scannability)
  const parts: string[] = [];
  if (accepted > 0) parts.push(`${accepted} ${accepted === 1 ? 'rule' : 'rules'} created`);
  if (dismissed > 0) parts.push(`${dismissed} dismissed`);
  if (snoozed > 0) parts.push(`${snoozed} snoozed`);
  const statsLine = parts.join(', ');

  const ariaLabel = `All suggestions reviewed: ${statsLine}`;
  const duration = reducedMotion ? AUTO_DISMISS_REDUCED_MS : AUTO_DISMISS_MS;

  return (
    <motion.div
      role="status"
      aria-label={ariaLabel}
      aria-description="Dismisses automatically. Press Escape to dismiss now."
      initial={reducedMotion ? { opacity: 1 } : { opacity: 0, scale: 0.98 }}
      animate={{ opacity: 1, scale: 1 }}
      exit={reducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.98 }}
      transition={{ duration: reducedMotion ? 0 : 0.25 }}
      className="relative rounded-xl border border-edge bg-surface-secondary/50 p-6 sm:p-8 text-center overflow-hidden"
    >
      {/* Dismiss button (top-right) */}
      <button
        onClick={dismiss}
        className="absolute top-3 right-3 p-1.5 rounded-lg text-content-tertiary hover:text-content-secondary hover:bg-surface-tertiary/50 transition-colors z-20"
        aria-label="Dismiss"
      >
        <X className="h-3.5 w-3.5" />
      </button>

      {/* Ambient glow (positive tone only) */}
      {isPositive && (
        <motion.div
          className="absolute inset-0 pointer-events-none"
          initial={{ opacity: 0 }}
          animate={{ opacity: [0.08, 0.14, 0.08] }}
          transition={{ duration: 3, repeat: Infinity, ease: 'easeInOut' }}
          style={{
            background: 'radial-gradient(circle at 50% 40%, rgb(var(--emerald-3) / 0.15) 0%, transparent 70%)',
          }}
        />
      )}

      {/* Icon with layoutId for shared-layout morph to healthy state */}
      <motion.div
        layoutId="empty-state-icon"
        className={`flex h-14 w-14 items-center justify-center rounded-2xl ${iconBgClass} mx-auto mb-4 relative z-10`}
        initial={reducedMotion ? undefined : { scale: 0.8 }}
        animate={{ scale: 1 }}
        transition={reducedMotion ? { duration: 0 } : { type: 'spring', stiffness: 400, damping: 20 }}
      >
        <Icon className={`h-6 w-6 ${iconColorClass}`} />
      </motion.div>

      {/* Heading */}
      <motion.p
        className="text-sm font-semibold text-content-primary mb-1 relative z-10"
        initial={reducedMotion ? undefined : { opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={reducedMotion ? { duration: 0 } : { duration: 0.2, delay: 0.08, ease: 'easeOut' }}
      >
        {heading}
      </motion.p>

      {/* Stats line */}
      <motion.p
        className="text-xs text-content-secondary mb-3 relative z-10 tabular-nums"
        initial={reducedMotion ? undefined : { opacity: 0, y: 6 }}
        animate={{ opacity: 1, y: 0 }}
        transition={reducedMotion ? { duration: 0 } : { duration: 0.2, delay: 0.16, ease: 'easeOut' }}
      >
        {statsLine}
      </motion.p>

      {/* Subtitle */}
      <motion.p
        className="text-xs text-content-tertiary relative z-10"
        initial={reducedMotion ? undefined : { opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={reducedMotion ? { duration: 0 } : { duration: 0.2, delay: 0.24 }}
      >
        {subtitle}
      </motion.p>

      {/* CTA — only if rules were created */}
      {accepted > 0 && (
        <motion.div
          className="mt-4 relative z-10"
          initial={reducedMotion ? undefined : { opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={reducedMotion ? { duration: 0 } : { duration: 0.2, delay: 0.3 }}
        >
          <Link
            href="/rules"
            className="inline-block py-2 text-xs font-medium text-accent hover:text-accent/80 transition-colors"
          >
            View created rules
          </Link>
        </motion.div>
      )}

      {/* Progress bar — communicates transience */}
      {!reducedMotion ? (
        <motion.div
          className="absolute bottom-0 left-0 h-0.5 bg-content-tertiary/40 rounded-full origin-left"
          aria-hidden="true"
          initial={{ scaleX: 1 }}
          animate={{ scaleX: 0 }}
          transition={{ duration: duration / 1000, ease: 'linear' }}
        />
      ) : (
        <p className="text-2xs text-content-tertiary mt-3 relative z-10">
          Dismisses automatically
        </p>
      )}
    </motion.div>
  );
}
```

### Design Decisions (updated from review findings):

| Decision | Choice | Why |
|----------|--------|-----|
| Animation | `scale(0.98) + opacity` entrance/exit | GPU-composited (transform+opacity only). `filter: blur()` triggers paint layer — not performant. Matches existing codebase patterns. |
| Tone split | ShieldCheck (green) / CheckCircle2 (gray) | Celebrating dismissals feels patronizing; neutral acknowledges completion without false positivity |
| Neutral heading | "All reviewed" (not "Inbox clear") | "Inbox" imports email mental model; "reviewed" validates that dismissing IS a useful action |
| Auto-dismiss | 8s (5s reduced motion) | Scaled up from 6s per review feedback — users with multiple stats need more time to parse and decide on CTA. Visibility-paused so tab-away doesn't waste the window. |
| Dismiss affordance | Explicit X button (top-right) + Escape key | Full-card click-to-dismiss removed to prevent competition with CTA link. Small X button is a clear, intentional affordance. |
| Progress bar | `scaleX: 1 → 0` at bottom of card (40% opacity) | Communicates that this state is temporary. Uses transform (GPU-composited). `bg-content-tertiary/40` ensures visibility across light/dark themes. Reduced-motion users get a static "Dismisses automatically" text instead. |
| Timer stability | `onDismissRef` pattern | Prevents timer reset on parent re-render (60s poll updates data, which re-renders parent, which would recreate inline onDismiss). |
| Tab visibility | Pause timer when `document.hidden` | Prevents users from missing the feature if they tab away during the window. |
| Glow | Subtle breathing pulse (0.08→0.14→0.08) | Adds life without gamification. 3s cycle is slow enough to be subconscious. |
| Spring stiffness | `400` (not 300) | Matches onboarding all-clear precedent exactly for product-wide consistency. |
| Stagger timing | 0.08s, 0.16s, 0.24s, 0.3s delays | Total entrance under 550ms. Previous 0.15-0.5s range exceeded the 500ms perceptual threshold. |
| Subtitle | Tone-specific copy | Positive: "Your new rules are observing in the background." Neutral: "We'll surface new suggestions as we spot them." Both tell the user what to EXPECT next. |
| CTA tap target | `inline-block py-2` on link | Ensures 44px minimum touch target on mobile without changing visual appearance. |
| Responsive padding | `p-6 sm:p-8` | 24px on mobile, 32px on desktop. Avoids cramped interior on 375px viewports. |
| aria-label | "All suggestions reviewed: ..." | Describes the outcome (user-facing), not internal state name ("Session complete"). |
| aria-description | "Dismisses automatically. Press Escape to dismiss now." | Informs screen reader users about the ephemeral nature without requiring visual cues. |
| No tabIndex={0} | Removed | Container is not interactive (no full-card click). The X button and Link are independently focusable. Avoids focus trap ambiguity. |
| No aria-live | Removed (redundant with `role="status"`) | `role="status"` implicitly sets `aria-live="polite"`. Both together is noise. |
| layoutId on icon | `"empty-state-icon"` | Enables shared-layout morph between session-complete icon and healthy-state icon for perceptual continuity. |
| containerRef | Removed | Was declared but never read. No use case identified. |

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- Renders positive tone (ShieldCheck, "All caught up") when accepted > 0
- Renders neutral tone (CheckCircle2, "All reviewed") when accepted === 0
- Shows only non-zero stat counts in the stats line
- Shows "View created rules" link only when accepted > 0
- Calls onDismiss after ~8 seconds (not earlier due to timer stability)
- Calls onDismiss on Escape key press (when no dialog is open)
- Does NOT call onDismiss on Escape when a dialog/sheet is open
- Calls onDismiss on X button click
- Does NOT call onDismiss on card body click (removed full-card dismiss)
- Renders correct aria-label with outcome-based summary
- Renders aria-description about auto-dismiss behavior
- Progress bar has `aria-hidden="true"` (decorative)
- Progress bar animates from scaleX 1 to 0 (non-reduced-motion)
- Reduced-motion: shows "Dismisses automatically" text instead of progress bar
- Timer pauses when document is hidden, resumes when visible
- Link has adequate touch target (`py-2`)
- Responsive padding: `p-6` on mobile, `p-8` on desktop (sm: breakpoint)

### Success Criteria:

#### Automated Verification:
- [ ] TypeScript compiles without errors
- [ ] Component renders without crashing in isolation
- [ ] All unit tests pass
- [ ] No ESLint warnings (no exhaustive-deps issues)

#### Manual Verification:
- [ ] Positive tone: green icon, breathing glow, "All caught up", tone-specific subtitle
- [ ] Neutral tone: gray icon, no glow, "All reviewed", neutral subtitle
- [ ] Animation: scale+opacity entrance (no blur), icon spring, staggered text all under 550ms
- [ ] Auto-dismiss fires after ~8 seconds
- [ ] X button dismisses immediately
- [ ] Escape dismisses immediately
- [ ] Card body click does NOT dismiss (only X and Escape)
- [ ] Progress bar depletes visually from left to right
- [ ] Tab away pauses timer; tab back resumes from where it left off
- [ ] Reduced motion: no scale/spring animations, no progress bar, static display for 5s
- [ ] CTA link navigates to /rules, has adequate tap area on mobile
- [ ] Screen reader announces "All suggestions reviewed: X rules created, Y dismissed"
- [ ] Responsive: adequate padding on 375px viewport

---

## Phase 3: Integration into Suggestions Page

### Overview
Wire the session tracking and the new component into the page render logic. Handle the state machine with a debounced trigger to avoid racing with exit animations. Single combined detection effect. Stable `onDismiss` via `useCallback`. Sidebar badge sync with explicit cleanup.

### Implementation:

#### 1. Imports
**File**: `apps/web/src/app/(dashboard)/suggestions/page.tsx`
**Changes**: Add new imports

```tsx
import { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
// ... existing imports ...
import { SessionCompleteState } from '@/components/suggestions/session-complete-state';
```

Note: `motion` is added to the existing `framer-motion` import (which currently only imports `AnimatePresence`).

#### 2. State and stable callback
**File**: `apps/web/src/app/(dashboard)/suggestions/page.tsx`
**Changes**: Add state and a stable onDismiss

```tsx
// After sessionActionsRef
const [showSessionComplete, setShowSessionComplete] = useState(false);
const sessionCompleteDelayRef = useRef<ReturnType<typeof setTimeout>>();

// Stable callback for SessionCompleteState (prevents timer reset on parent re-render)
const handleSessionDismiss = useCallback(() => setShowSessionComplete(false), []);
```

#### 3. Combined detection effect (single effect, debounced)
**File**: `apps/web/src/app/(dashboard)/suggestions/page.tsx`
**Changes**: One effect handles both show and hide logic

```tsx
// Detect "just cleared all" OR "suggestions reappeared" (undo/poll)
useEffect(() => {
  if (!data) return;

  const isEmpty = data.data.length === 0 && !data.hasMore && page === 1;
  const isUnfiltered = sourceFilter === undefined;
  const { accepted, dismissed, snoozed } = sessionActionsRef.current;
  const hasActions = accepted + dismissed + snoozed > 0;

  if (isEmpty && isUnfiltered && hasActions && !showSessionComplete) {
    // Debounce by 300ms to let exit animation of last card complete (200ms + buffer)
    sessionCompleteDelayRef.current = setTimeout(() => {
      setShowSessionComplete(true);
      window.dispatchEvent(new Event('tinyops:suggestions-cleared'));
    }, 300);
  } else if (showSessionComplete && (!isEmpty || !isUnfiltered)) {
    // Suggestions reappeared (undo, poll, or filter changed) — hide immediately
    if (sessionCompleteDelayRef.current) clearTimeout(sessionCompleteDelayRef.current);
    setShowSessionComplete(false);
  }

  return () => {
    if (sessionCompleteDelayRef.current) clearTimeout(sessionCompleteDelayRef.current);
  };
}, [data, showSessionComplete, sourceFilter, page]);
```

**Why this works correctly:**
- `page === 1` prevents false trigger when user clears page 2 but page 1 still has suggestions (`usePoll` doesn't re-fetch immediately on page change — only at next 60s interval)
- `sourceFilter === undefined` prevents false trigger when only filtered suggestions are cleared
- `!data.hasMore` ensures no additional pages of suggestions exist
- 300ms debounce lets the last card's exit animation (200ms) finish before session-complete enters
- Single effect combines show/hide logic (no duplicate re-renders per poll)
- `sessionActionsRef` is read synchronously — refs don't need to be in deps (stable reference)
- The `!showSessionComplete` guard prevents re-triggering after the state is already showing
- `page` in the dep array ensures the effect re-evaluates after the auto-decrement from page 2 → 1

#### 4. Render logic (AnimatePresence wrapping both states)
**File**: `apps/web/src/app/(dashboard)/suggestions/page.tsx`
**Changes**: Replace existing empty state block (lines 446-454) with AnimatePresence-wrapped dual state

```tsx
{data && data.data.length === 0 && (
  <AnimatePresence mode="wait" initial={false}>
    {showSessionComplete ? (
      <SessionCompleteState
        key="session-complete"
        accepted={sessionActionsRef.current.accepted}
        dismissed={sessionActionsRef.current.dismissed}
        snoozed={sessionActionsRef.current.snoozed}
        onDismiss={handleSessionDismiss}
      />
    ) : (
      <motion.div
        key="healthy"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        transition={{ duration: 0.3 }}
        className="rounded-xl border border-edge bg-surface-secondary/50 p-6 sm:p-8 text-center"
      >
        <motion.div layoutId="empty-state-icon" className="mx-auto mb-3 flex h-8 w-8 items-center justify-center rounded-2xl">
          <Lightbulb className="h-8 w-8 text-content-tertiary" />
        </motion.div>
        <p className="text-sm font-medium text-content-primary mb-1">Your setup looks healthy</p>
        <p className="text-xs text-content-secondary">
          We check periodically and will notify you if we spot something.
        </p>
      </motion.div>
    )}
  </AnimatePresence>
)}
```

**Key decisions:**
- Outer conditional uses `data.data.length === 0` only (not `!data.hasMore`) — matches current behavior. The `!data.hasMore` check is only in the detection effect. If `hasMore` is stale/wrong, the healthy state still renders (graceful degradation).
- `mode="wait"` ensures exit completes before entrance begins (no overlapping animations)
- `initial={false}` prevents the healthy state from animating on first mount (when user arrives to empty page)
- `layoutId="empty-state-icon"` on both states enables Framer Motion shared-layout morph between ShieldCheck/CheckCircle2 and Lightbulb. Both containers include `rounded-2xl` for smooth border-radius interpolation during the morph.
- `exit={{ opacity: 0 }}` on healthy state ensures clean exit if suggestions reappear
- Both states use `p-6 sm:p-8` for responsive padding consistency
- `handleSessionDismiss` is a stable `useCallback` reference — no timer instability

**Why inner AnimatePresence exit animations work:**
The outer conditional `{data && data.data.length === 0}` remains `true` during the session-complete → healthy transition (data is still empty). The `AnimatePresence mode="wait"` manages the crossfade. If undo restores data, the outer conditional becomes `false` and the entire block unmounts. The detection effect has already set `showSessionComplete(false)` in this case, so the AnimatePresence has already transitioned to the healthy state or is mid-transition. Since the healthy state has `exit={{ opacity: 0 }}`, even if it unmounts mid-animation, the visual is a simple fade-out which is acceptable (no jarring cut).

#### 5. Sidebar badge sync
**File**: `apps/web/src/components/dashboard/sidebar.tsx`
**Changes**: Add event listener for the new event

In the `useEffect` at line ~174 (inside the poll setup), add to event listeners:

```tsx
// Existing:
window.addEventListener('tinyops:integrations-changed', poll);
// Add:
window.addEventListener('tinyops:suggestions-cleared', poll);

// In cleanup (line ~179):
// Existing:
window.removeEventListener('tinyops:integrations-changed', poll);
// Add:
window.removeEventListener('tinyops:suggestions-cleared', poll);
```

Full updated cleanup line:
```tsx
return () => {
  clearInterval(interval);
  document.removeEventListener('visibilitychange', handleVisibility);
  window.removeEventListener('tinyops:integrations-changed', poll);
  window.removeEventListener('tinyops:suggestions-cleared', poll);
};
```

### Edge Cases Handled:

| Edge Case | How Handled |
|-----------|-------------|
| Undo restores suggestion during session-complete | Combined effect detects `data.data.length > 0`, sets `showSessionComplete(false)`. AnimatePresence mode="wait" handles the visual transition. |
| Undo AFTER session-complete already faded to healthy | Outer conditional `data.data.length === 0` becomes false, healthy state unmounts with exit animation (opacity fade). Cards re-render via the existing `AnimatePresence mode="popLayout"`. |
| New suggestions arrive from poll | Same as undo — combined effect hides session-complete. |
| Source filter active (e.g., "GitHub" only) | Detection requires `sourceFilter === undefined`. If a filter is active, session-complete NEVER triggers regardless of data length. This prevents false celebration when only filtered suggestions are cleared. |
| User on page 2, last item removed | Detection requires `page === 1`. Auto-decrement (page 2→1) changes `page` state, which is in the effect's dep array. Effect re-evaluates — but `usePoll` doesn't re-fetch immediately (only at next 60s interval). With stale page-2 data still in `data`, the `page === 1` guard prevents false trigger. Once poll fetches page 1, effect correctly evaluates whether suggestions remain. |
| Page refresh | `sessionActionsRef` resets to `{0, 0, 0}` on mount. `hasActions` is false. User sees default healthy state. |
| Two browser tabs | Independent — each tab has its own component-level ref. No conflict. |
| CustomizeRuleSheet accept | `handleCustomizeAccepted` increments `accepted` counter and removes from state. Same flow triggers session-complete after sheet closes. |
| CustomizeSheet close + session-complete animation collision | The 300ms debounce delay naturally waits for the sheet close animation to complete before showing session-complete. |
| Slow network accept (>5s pessimistic) | The accept handler is pessimistic — the card stays visible during the API call (showing "accepting" spinner). After success, card exits (200ms), then 300ms debounce, then session-complete enters. The celebration is immediate after the card exits, not delayed from the user's click. This is acceptable. |
| Network failure on dismiss (rollback) | The catch block decrements `sessionActionsRef.current.dismissed--` and re-splices the item. If session-complete was triggered by the debounce (300ms race), the combined effect detects `data.data.length > 0` and hides it immediately. The 300ms debounce makes this race unlikely but handled. |
| Rapid dismiss of last 2 items | Both are optimistically removed in quick succession. After the second removal, `data.data.length === 0`. 300ms debounce starts. If undo fires within 300ms, the debounce is cleared and session-complete never shows. If undo fires after 300ms, the combined effect hides session-complete. |
| Tab-away during session-complete | Timer pauses via `visibilitychange` listener in the component. User sees full remaining duration when they return. |
| Client-side navigation away and back | Component unmounts (timer cleaned up). On return, `sessionActionsRef` is reset (new mount). User sees healthy state. |
| aria-live double announcement | Only one `role="status"` element exists at a time (AnimatePresence mode="wait" ensures sequential, not parallel). The healthy state has no role="status", so only one announcement fires. |
| Escape pressed while dialog/sheet is open | Escape handler checks for open `[role="dialog"]` elements before firing dismiss. If any dialog is open, Escape is consumed by the dialog (native behavior), not by session-complete. |
| `hasMore` stale/incorrect from server | Outer render conditional only checks `data.data.length === 0`. The `!data.hasMore` guard is only in the detection effect. Even if `hasMore` is wrong, the healthy state still renders (no blank area). |

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- Session-complete shows when `data.length === 0 && !hasMore && page === 1 && sourceFilter === undefined && sessionActions > 0`
- Session-complete does NOT show when sourceFilter is set (even if data is empty)
- Session-complete does NOT show when `hasMore` is true
- Session-complete does NOT show when `page > 1` (prevents false trigger on paginated clearing)
- Session-complete does NOT show when sessionActions are all 0
- Session-complete hides when data reappears (undo/new suggestions)
- Session-complete hides when sourceFilter changes to non-undefined
- 300ms debounce delays the trigger (clear before 300ms prevents trigger)
- `tinyops:suggestions-cleared` event dispatches when session-complete activates
- `handleSessionDismiss` is stable (same reference across renders)

#### Integration Tests:
- Full flow: accept last suggestion → 300ms delay → session-complete appears → 8s → healthy state
- Full flow: dismiss last suggestion → undo within 300ms → session-complete never appears
- Full flow: dismiss last suggestion → undo after 1s → session-complete hides, suggestion reappears
- Sidebar badge disappears when `tinyops:suggestions-cleared` fires
- With source filter active: clearing all filtered suggestions does NOT trigger session-complete
- layoutId morph: icon transitions smoothly between session-complete and healthy state

### Success Criteria:

#### Automated Verification:
- [ ] TypeScript compiles without errors (`pnpm --filter @tinyops/web build`)
- [ ] Linting passes (`pnpm --filter @tinyops/web lint`) — no exhaustive-deps warnings
- [ ] No console errors during the full flow

#### Manual Verification:
- [ ] Accept all suggestions (unfiltered) → 300ms pause → "All caught up" appears with green icon, glow, progress bar
- [ ] Dismiss all suggestions (unfiltered) → "All reviewed" with gray icon, no glow
- [ ] Mix of accept+dismiss → positive tone (since accepted > 0)
- [ ] Session-complete auto-fades to healthy state after ~8 seconds
- [ ] Progress bar visually depletes during the 8-second window
- [ ] X button dismisses immediately
- [ ] Press Escape during session-complete → immediate transition to healthy state
- [ ] Card body click does NOT dismiss
- [ ] Undo within 300ms debounce → session-complete never appears
- [ ] Undo after session-complete is showing → suggestion reappears, session-complete hides
- [ ] "View created rules" link works and navigates to /rules
- [ ] Sidebar badge disappears when suggestions reach zero
- [ ] With source filter active → clearing filtered suggestions does NOT trigger session-complete
- [ ] Remove filter → if truly empty, session-complete triggers
- [ ] Reduced motion: no scale/spring/progress-bar, static display for 5 seconds
- [ ] Screen reader announces "All suggestions reviewed: X rules created, Y dismissed"
- [ ] Tab away during session-complete → return → timer resumes from remaining time
- [ ] Icon morphs smoothly between session-complete and healthy state (layoutId)
- [ ] On mobile (375px): padding, tap targets, and layout are adequate
- [ ] No exit animation lost on undo (outer conditional unmount triggers exit={{ opacity: 0 }})

---

## Testing Strategy

Tests are integrated into each phase above. The preferred approach is TDD:
- Phase 1: Counter logic (increment/decrement correctness)
- Phase 2: Component unit tests (renders, accessibility, timer, interactions, progress bar)
- Phase 3: Integration tests covering the full state machine and edge cases

Use the `manage-tests` skill when implementing test files.

## Performance Considerations

- **No performance impact**: Pure client-side state tracking (useRef — no re-renders for counter increments)
- **No additional API calls**: Session detection uses existing `data` from `usePoll`
- **Sidebar sync**: Single event dispatch triggers existing poll function — no new endpoint
- **Animation budget**: All animations use GPU-composited properties only (transform: scale, opacity). No `filter: blur()`. Total entrance sequence ~550ms. Progress bar uses `scaleX` (transform, composited). Well within 60fps budget.
- **Memory**: One additional ref (3 numbers), one boolean state, one timeout ref. Negligible.
- **Single combined effect**: Detection and hide logic in one `useEffect` — avoids duplicate re-renders per poll cycle.
- **Stable callbacks**: `handleSessionDismiss` wrapped in `useCallback` with `[]` deps. `onDismissRef` pattern inside component prevents timer recreation.
- **300ms debounce**: Prevents rapid state flicker between list→empty→session-complete during fast interactions.

## Quality Rules Compliance (REQUIRED)

| Rule | Relevant? | How Satisfied |
|------|-----------|---------------|
| QR-001: No sequential loop updates | No | No DB operations in this feature |
| QR-002: All queries must have limits | No | No new queries |
| QR-003: No raw parseInt | No | No parsing |
| QR-004: JSONB typed access | No | No JSONB access |
| QR-005: Rate limiting fail closed | No | No rate limiting |
| QR-006: Dedup TTL check | No | No deduplication |
| QR-007: Token format validation | No | No tokens |
| QR-008: Public endpoint rate limiting | No | No new endpoints |
| QR-009: Fire-and-forget error logging | No | No fire-and-forget operations |
| QR-010: Loops/waits must have timeouts | Yes | Auto-dismiss timer has cleanup in useEffect return. Debounce timeout has cleanup. Visibility listener has cleanup. No infinite loops. |
| QR-011: DB commit before fallible side-effects | No | No DB operations |
| QR-012: No hardcoded string literals for enums | No | No enum-like values in business logic (event name `tinyops:suggestions-cleared` is a one-off custom event, not a status enum) |
| QR-013: Centralized config | No | No env vars. Timer constants are module-level named constants. |
| QR-014: Distinct states | Yes | Session-complete vs. healthy are distinct render paths with AnimatePresence mode="wait" managing transitions. Each has unique key, unique visual treatment, and clear boundaries. |
| QR-015: Bulk-load before loop | No | No loops with data fetching |

## ESLint Rules Compliance (REQUIRED)

| ESLint Rule | Maps To | Status |
|-------------|---------|--------|
| `tinyops/no-parseint-without-validation` | QR-003 | N/A — no parseInt usage |
| `tinyops/no-unbounded-query` | QR-002 | N/A — no DB queries |
| `tinyops/no-await-in-loop` | QR-001/QR-015 | N/A — no await in loops |
| `tinyops/no-new-map-without-bounded` | QR-005/QR-010 | N/A — no new Map() (using existing refs) |
| `no-restricted-syntax` (process.env) | QR-013 | N/A — no env access |
| `no-restricted-syntax` (empty catch) | QR-009 | N/A — no catch handlers |

**React hooks exhaustive-deps**: All effects have correct dependency arrays. `sessionActionsRef` is a stable ref and does not need to be in deps. `handleSessionDismiss` and `dismiss` are wrapped in `useCallback` with stable deps. No `eslint-disable` comments needed.

## Changelog

**Include entry:** Yes
**Reason:** User-facing UX enhancement — visible improvement to the suggestions workflow
**Category:** improvement
**Draft title:** "Session summary after clearing suggestions"
**Draft summary:** "After processing all suggestions, a transitional state now shows what you accomplished before settling into the healthy state."

## Migration Notes

None. Pure frontend feature. No database changes, no API changes, no schema changes.

## References

- Original ticket: GitHub issue #508
- Deferred from: GitHub issue #497
- Similar implementation: `apps/web/src/components/onboarding/onboarding-scan-flow.tsx:458-509` (all-clear pattern)
- Sidebar event pattern: `apps/web/src/components/dashboard/sidebar.tsx:178` (existing `tinyops:integrations-changed` event)
- Exit animations: `apps/web/src/components/suggestions/full-suggestion-card.tsx:46-55`
- Reduced motion pattern: `apps/web/src/components/suggestions/full-suggestion-card.tsx:44`

## Review Findings Addressed

All findings from the initial review cycle have been incorporated:

| Finding | Source | Resolution |
|---------|--------|------------|
| Stale onDismiss timer resets on parent re-render | Senior Review (Blocker) | `onDismissRef` pattern + `useCallback` on parent's `handleSessionDismiss` |
| activeCount unreliable with source filter | Validate Review (Blocker) | Detection uses `sourceFilter === undefined` + `!data.hasMore` instead of activeCount |
| Counter not incremented in 404/409 accept branches | Senior Review (High) | Increment in ALL removal paths (success, 404, 409) |
| Inner AnimatePresence loses exit on outer unmount | Senior Review (High) | Both states have explicit `exit` animations; mode="wait" manages crossfade; outer unmount triggers opacity fade |
| Exit animation race (session-complete enters before card finishes) | UX Review (High) | 300ms debounce delay > card exit duration (200ms) |
| filter: blur() not GPU-composited | UX/Senior Review (High) | Replaced with `scale(0.98) + opacity` (transform+opacity are composited) |
| Click-to-dismiss competes with CTA | Consumer Review (High) | Removed full-card click. Added explicit X button (top-right). |
| Timer too short for multi-stat display | Consumer Review (High) | Increased to 8s (5s reduced). Reviewed ergonomics of reading multiple stats. |
| No progress indicator for auto-dismiss | UX/Consumer Review (Medium) | Added progress bar (scaleX 1→0, transform-composited) |
| Timer not paused on tab visibility | Consumer Review (Medium) | visibilitychange listener pauses/resumes timer |
| Stagger delays too long (>500ms threshold) | UX Review (Medium) | Tightened to 0.08s/0.16s/0.24s/0.3s (total <550ms) |
| aria-live redundant with role="status" | UX Review (Medium) | Removed aria-live, kept role="status" |
| tabIndex={0} creates focus trap | UX Review (Medium) | Removed tabIndex. X button and Link are focusable. |
| Two detection effects should be one | UX Review (Medium) | Single combined useEffect with both branches |
| Spring stiffness mismatch (300 vs 400) | UX Review (Medium) | Updated to 400 (matches onboarding precedent) |
| "Inbox clear" is dismissive / jargon-y | Consumer/UX Review (Medium) | Changed to "All reviewed" — validates dismissing as useful work |
| "Monitoring continues in background" is vague | Consumer Review (Medium) | Tone-specific: "Your new rules are observing" / "We'll surface new suggestions as we spot them" |
| Mobile responsive (padding, tap targets) | Consumer/UX Review (Medium) | `p-6 sm:p-8` responsive padding, `py-2` on link for 44px tap target |
| Sidebar cleanup line not explicit | Senior Review (Medium) | Full cleanup line documented with all removeEventListener calls |
| Network failure rollback not decrementing counter | Senior Review (Medium) | Decrement in catch blocks where item is re-spliced |
| Missing hover affordance on dismiss | UX Review (Low) | X button has hover styles (`hover:text-content-secondary hover:bg-surface-tertiary/50`) |
| aria-label uses internal concept "Session complete" | Consumer Review (Low) | Changed to "All suggestions reviewed: ..." (outcome-based) |
| aria-description for auto-dismiss | UX Review (Low) | Added: "Dismisses automatically. Press Escape to dismiss now." |
| containerRef unused | Senior Review (Nit) | Removed |
| Magic numbers for timer | Senior Review (Nit) | Named constants: `AUTO_DISMISS_MS`, `SESSION_COMPLETE_DELAY_MS` |
| CustomizeSheet close + animation collision | Consumer Review (Edge) | 300ms debounce naturally handles this |
| Gradient could pulse subtly | UX Review (Polish) | Breathing animation (0.08→0.14→0.08, 3s cycle) |
| Number font weight for scannability | UX Review (Polish) | `tabular-nums` class on stats line |
| layoutId for icon morph | UX Review (Polish) | Added on both session-complete and healthy state icons |
| Responsive padding on mobile | UX Review (Low) | `p-6 sm:p-8` |
| Link tap target below 44px | UX Review (Low) | `inline-block py-2` on CTA link |
| Post-transition CTA persistence | Consumer Review (Missing flow) | Acknowledged as out-of-scope per "What We're NOT Doing" — the /rules page is always accessible via sidebar. Adding lingering CTAs to the permanent healthy state is a separate enhancement. |
| Double screen reader announcement | Consumer Review (Missing flow) | mode="wait" ensures sequential states. Healthy state has no role="status" — only one announcement. |
| Outer conditional too restrictive with `!data.hasMore` | Senior Review Iter 2 (Medium) | Moved `!data.hasMore` check to detection effect only. Outer render conditional remains `data.data.length === 0` (matches current behavior, graceful degradation). |
| Reduced-motion users get no visual transience cue | Consumer Review Iter 2 (Moderate) | Added static "Dismisses automatically" text for reduced-motion users as alternative to progress bar. |
| Progress bar contrast too low (20% opacity) | Consumer/UX Review Iter 2 (Polish) | Bumped to `bg-content-tertiary/40` for visibility across themes. |
| Escape key global scope conflicts with modals | Consumer Review Iter 2 (Moderate) | Added `document.querySelector('[role="dialog"]')` guard — Escape only fires when no dialog/sheet is open. |
| layoutId radius interpolation jump | Validate Review Iter 2 (Low) | Added `rounded-2xl` to healthy state icon container — both layoutId targets now share the same border-radius for smooth morph. |
| Progress bar missing aria-hidden | UX Review Iter 2 (Low) | Added `aria-hidden="true"` — progress bar is decorative, not semantic. |
| SSR guard on document usage | Validate Review Iter 2 (Low) | Component is `'use client'` and only mounts client-side (inside conditional requiring client-side data). `document` is guaranteed available. Pattern matches other codebase client components. |
| Cumulative counter on mid-session poll reappearance | UX Review Iter 2 (Low) | By design — session = page mount lifetime. Counters accumulate within a single visit. Documented as intentional. |
| No persistent CTA on healthy state after auto-dismiss | Consumer Review Iter 3 (Low) | Intentional out-of-scope. /rules is always accessible via sidebar navigation. Adding persistent CTAs to the healthy state is a separate enhancement if needed. |
| Icon container size difference in layoutId morph (14x14 → 8x8) | UX Review Iter 3 (Polish) | Intentional visual hierarchy. Session-complete icon is more prominent. Framer Motion interpolates size and border-radius smoothly between the two states. |
| Paginated false trigger (page 2 cleared, page 1 has data) | Audit (Medium Risk) | Added `page === 1` to detection condition + `page` to dep array. `usePoll` doesn't re-fetch immediately on page change, so without this guard, stale page-2 empty data could falsely trigger session-complete. |
