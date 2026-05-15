## AI Context Summary

- **Purpose**: Add a celebratory session summary transition state to the suggestions page after all items are processed
- **Use When**: Implementing issue #508 — suggestions empty state with session stats
- **Key Components**: SuggestionsPage, SessionSummary (new), EmptyState, AnimatePresence, motion presets
- **Critical Dependencies**: Framer Motion, existing suggestion handlers (accept/dismiss/snooze), useReducedMotion
- **Common Patterns**: AnimatePresence mode="wait", useRef session counters, auto-dismiss timers, staggered animations
- **Related Files**: `apps/web/src/app/(dashboard)/suggestions/page.tsx`, `apps/web/src/components/ui/motion.tsx`, `apps/web/src/components/ui/empty-state.tsx`

# Suggestions: Session Summary Empty State

## Skills To Be Used

- **manage-tests**: Use in Phase 3 for component test specifications

## Overview

After a user processes all active suggestions (via accept, dismiss, or snooze), show a transitional "All caught up" state displaying session statistics before settling into the default healthy state. This reinforces the habit loop by acknowledging the user's work and proving the AI suggestions are actionable.

Zero backend changes. Purely client-side session state tracked via refs.

## Current State Analysis

The suggestions page (`apps/web/src/app/(dashboard)/suggestions/page.tsx`) currently:
- Renders suggestions in an `AnimatePresence mode="popLayout"` list
- Shows a static empty state when `data.data.length === 0`: lightbulb icon + "Your setup looks healthy"
- Tracks per-item actions via `actionsInProgressRef` (Map)
- Handles accept (pessimistic), dismiss (optimistic), and snooze (optimistic) with undo support
- Uses `recentlyRemovedRef` to prevent flicker during undo window
- Auto-decrements page when last item on a page is removed

### Key Discoveries:
- Approvals page has an "All caught up" precedent using the `EmptyState` component (`approvals/page.tsx:678`)
- `AnimatePresence mode="wait"` is used throughout the codebase for sequential state transitions (`copy-button.tsx:40`, `save-button.tsx:35`, `confirm-deletion/content.tsx:65`)
- Auto-dismiss timers follow a consistent pattern: `setTimeout` + cleanup in `useEffect` return (`approvals/page.tsx:448`)
- The `useReducedMotion` hook from Framer Motion is already used in the codebase for accessibility (`shadow-empty-state.tsx`)
- Session-tracking via `useRef` counters is an established pattern (`heartbeat-bar.tsx:12`, `approvals/page.tsx:82`)

## What We're NOT Doing

- No backend changes or new API endpoints
- No localStorage persistence for session stats (session = tab lifetime)
- No confetti, particles, sound effects, or gamification
- No emoji in the UI
- No streak counters or persistent badges
- No "great job!" or celebratory copy
- No left-border accents on cards
- No new shared components (this is page-specific inline logic)

## Implementation Approach

Single-phase implementation touching only the suggestions page file. The work is:
1. Add session counter refs that increment/decrement with each action
2. Add a derived `showSessionSummary` state
3. Replace the simple empty state conditional with an `AnimatePresence mode="wait"` block that transitions between session summary and healthy state
4. Wire auto-dismiss timer with cleanup

---

## Phase 1: Session Counter Refs

### Overview
Add refs to track how many suggestions were created, dismissed, and snoozed during the current session. Decrement on undo to keep stats accurate.

### Implementation:

#### 1. Add session stats ref and dismissed flag
**File**: `apps/web/src/app/(dashboard)/suggestions/page.tsx`
**Location**: After the existing ref declarations (line ~39)

```tsx
const sessionStatsRef = useRef({ created: 0, dismissed: 0, snoozed: 0, gone: 0 });
const summaryDismissedRef = useRef(false);
```

The `gone` counter tracks items removed via 404/409 (already handled elsewhere). The `summaryDismissedRef` prevents the session summary from re-triggering after the user dismisses it or the 8s timer fires.

#### 2. Increment in handleAccept
**File**: `apps/web/src/app/(dashboard)/suggestions/page.tsx`
**Location**: Inside the try block of `handleAccept`, after `setData` removes the item (line ~156)

```tsx
sessionStatsRef.current.created++;
```

In the 404/409 catch paths of `handleAccept` (lines ~176, ~190), where the card is removed as "gone":
```tsx
sessionStatsRef.current.gone++;
```

Also increment in `handleCustomizeAccepted` (line ~373):
```tsx
sessionStatsRef.current.created++;
```

#### 3. Increment in handleDismiss
**File**: `apps/web/src/app/(dashboard)/suggestions/page.tsx`
**Location**: After the optimistic `setData` call in `handleDismiss` (line ~234)

```tsx
sessionStatsRef.current.dismissed++;
```

**Decrement on undo** — inside the undo `onClick` callback (line ~242), before `apiClient.restoreSuggestion`:
```tsx
sessionStatsRef.current.dismissed--;
```

**Re-increment on failed restore** — inside the `restoreSuggestion.catch` block (line ~252), where the card is removed again after the restore API fails:
```tsx
sessionStatsRef.current.dismissed++;
```

**Decrement on rollback** — inside the catch block that restores the item on server error (line ~270):
```tsx
sessionStatsRef.current.dismissed--;
```

#### 4. Increment in handleSnooze
**File**: `apps/web/src/app/(dashboard)/suggestions/page.tsx`
**Location**: After the optimistic `setData` call in `handleSnooze` (line ~307)

```tsx
sessionStatsRef.current.snoozed++;
```

**Decrement on undo** — inside the undo `onClick` callback (line ~318), before `apiClient.restoreSuggestion`:
```tsx
sessionStatsRef.current.snoozed--;
```

**Re-increment on failed restore** — inside the `restoreSuggestion.catch` block (line ~328), where the card is removed again after the restore API fails:
```tsx
sessionStatsRef.current.snoozed++;
```

**Decrement on rollback** — inside the catch block that restores the item on server error (line ~346):
```tsx
sessionStatsRef.current.snoozed--;
```

### Success Criteria:

#### Automated Verification:
- [ ] TypeScript compiles without errors (`pnpm --filter @tinyops/web typecheck`)
- [ ] ESLint passes (`pnpm --filter @tinyops/web lint`)

#### Manual Verification:
- [ ] Accept a suggestion → `sessionStatsRef.current.created` is 1
- [ ] Dismiss with undo → counter increments then decrements back

---

## Phase 2: Session Summary UI Component

### Overview
Add the two-phase empty state: session summary (Phase 1 visual) that auto-transitions to the existing healthy state (Phase 2 visual). Only shows when session total >= 2 and `activeCount === 0`.

### Implementation:

#### 1. Add imports
**File**: `apps/web/src/app/(dashboard)/suggestions/page.tsx`
**Location**: Import section (top of file)

Extend the existing Lucide import (line 6) to include `CheckCircle`:
```tsx
import { CheckCircle, Lightbulb, RotateCw } from 'lucide-react';
```

Extend the existing framer-motion import (line 4) to add `motion` and `useReducedMotion`:
```tsx
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
```

Add `Link` from Next.js (after the other next imports):
```tsx
import Link from 'next/link';
```

The `PageTransition` import from `@/components/ui/motion` (line 14) stays unchanged — it's a wrapper component, not a re-export of AnimatePresence.

#### 2. Add state and timer logic
**File**: `apps/web/src/app/(dashboard)/suggestions/page.tsx`
**Location**: After `sessionStatsRef` declaration

```tsx
const [showSessionSummary, setShowSessionSummary] = useState(false);
const [sessionStats, setSessionStats] = useState({ created: 0, dismissed: 0, snoozed: 0 });
const summaryTimerRef = useRef<ReturnType<typeof setTimeout>>();
const prefersReducedMotion = useReducedMotion();
```

Note: `summaryDismissedRef` is declared in Phase 1 alongside `sessionStatsRef`. It prevents the useEffect from re-triggering the summary after dismissal (fixes potential infinite loop).

#### 3. Derive session summary visibility
**File**: `apps/web/src/app/(dashboard)/suggestions/page.tsx`
**Location**: After the `useEffect` that auto-decrements page (line ~135)

```tsx
useEffect(() => {
  const stats = sessionStatsRef.current;
  const sessionTotal = stats.created + stats.dismissed + stats.snoozed + stats.gone;
  const listEmpty = data !== null && data.data.length === 0 && !data.hasMore;

  if (listEmpty && sessionTotal >= 2 && !summaryDismissedRef.current && !showSessionSummary) {
    setSessionStats({ created: stats.created, dismissed: stats.dismissed, snoozed: stats.snoozed });
    setShowSessionSummary(true);
    summaryTimerRef.current = setTimeout(() => {
      summaryDismissedRef.current = true;
      setShowSessionSummary(false);
    }, 8000);
  } else if (!listEmpty && showSessionSummary) {
    // Undo restored a card — hide summary without marking as dismissed
    setShowSessionSummary(false);
    summaryDismissedRef.current = false;
    if (summaryTimerRef.current) clearTimeout(summaryTimerRef.current);
  }
}, [data, showSessionSummary]);

useEffect(() => {
  return () => {
    if (summaryTimerRef.current) clearTimeout(summaryTimerRef.current);
  };
}, []);
```

**Key design decisions:**
- `summaryDismissedRef.current` prevents the infinite re-trigger loop: once the summary is dismissed (timer or manual), it never re-shows unless a card is restored via undo (which resets the flag).
- `stats.gone` contributes to `sessionTotal` so items removed via 404/409 count toward the ≥ 2 threshold.
- When undo restores a card (`!listEmpty && showSessionSummary`), the flag resets so the summary can re-appear when the user clears the restored item.

#### 4. Replace empty state rendering
**File**: `apps/web/src/app/(dashboard)/suggestions/page.tsx`
**Location**: Replace the existing empty state block (lines 446-454)

Replace:
```tsx
{data && data.data.length === 0 && (
  <div className="rounded-xl border border-edge bg-surface-secondary/50 p-8 text-center">
    <Lightbulb className="h-8 w-8 text-content-tertiary mx-auto mb-3" />
    <p className="text-sm font-medium text-content-primary mb-1">Your setup looks healthy</p>
    <p className="text-xs text-content-secondary">
      We check periodically and will notify you if we spot something.
    </p>
  </div>
)}
```

With (note: `!data.hasMore` is a defensive guard — in practice `data.data.length === 0 && hasMore: true` shouldn't happen from the API, but it prevents showing a false "all caught up" if the API ever returns an empty first page with more data):
```tsx
{data && data.data.length === 0 && !data.hasMore && (
  <AnimatePresence mode="wait">
    {showSessionSummary ? (
      <motion.div
        key="session-summary"
        initial={prefersReducedMotion ? false : { opacity: 0, y: 8, filter: 'blur(8px)' }}
        animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }}
        exit={prefersReducedMotion ? undefined : { opacity: 0, y: -4, filter: 'blur(4px)' }}
        transition={{ duration: prefersReducedMotion ? 0 : 0.4, ease: [0.25, 0.46, 0.45, 0.94] }}
        className="rounded-xl border border-success/20 bg-success/5 p-8 text-center"
      >
        <motion.div
          initial={prefersReducedMotion ? false : { opacity: 0, scale: 0.95 }}
          animate={{ opacity: 1, scale: 1 }}
          transition={{ duration: prefersReducedMotion ? 0 : 0.3, delay: 0.1 }}
        >
          <CheckCircle className="h-8 w-8 text-success mx-auto mb-3" />
        </motion.div>
        <p className="text-sm font-semibold text-content-primary mb-4">All caught up</p>
        <motion.div
          initial={prefersReducedMotion ? false : { opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: prefersReducedMotion ? 0 : 0.25, delay: 0.15 }}
          className="flex items-center justify-center gap-6 mb-4"
        >
          {sessionStats.created > 0 && (
            <div className="flex flex-col items-center">
              <span className="text-2xl font-semibold text-content-primary">{sessionStats.created}</span>
              <span className="text-xs text-content-secondary">rules created</span>
            </div>
          )}
          {sessionStats.snoozed > 0 && (
            <div className="flex flex-col items-center">
              <span className="text-2xl font-semibold text-content-primary">{sessionStats.snoozed}</span>
              <span className="text-xs text-content-secondary">snoozed (will return)</span>
            </div>
          )}
          {sessionStats.dismissed > 0 && (
            <div className="flex flex-col items-center">
              <span className="text-2xl font-semibold text-content-primary">{sessionStats.dismissed}</span>
              <span className="text-xs text-content-secondary">dismissed</span>
            </div>
          )}
        </motion.div>
        <div className="flex items-center justify-center gap-4 mt-1">
          {sessionStats.created > 0 && (
            <Link
              href="/rules"
              className="rounded-lg px-3 py-1.5 text-xs font-medium text-accent hover:bg-accent/10 transition-colors"
            >
              View rules &rarr;
            </Link>
          )}
          <button
            onClick={() => {
              summaryDismissedRef.current = true;
              setShowSessionSummary(false);
              if (summaryTimerRef.current) clearTimeout(summaryTimerRef.current);
            }}
            className="rounded-lg px-3 py-1.5 text-xs font-medium text-content-tertiary hover:text-content-secondary transition-colors"
          >
            Dismiss
          </button>
        </div>
      </motion.div>
    ) : (
      <motion.div
        key="healthy-state"
        initial={prefersReducedMotion ? false : { opacity: 0, y: 8, filter: 'blur(8px)' }}
        animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }}
        exit={prefersReducedMotion ? undefined : { opacity: 0, y: -4 }}
        transition={{ duration: prefersReducedMotion ? 0 : 0.4, ease: [0.25, 0.46, 0.45, 0.94] }}
        className="rounded-xl border border-edge bg-surface-secondary/50 p-8 text-center"
      >
        <Lightbulb className="h-8 w-8 text-content-tertiary mx-auto mb-3" />
        <p className="text-sm font-medium text-content-primary mb-1">Your setup looks healthy</p>
        <p className="text-xs text-content-secondary">
          We check periodically and will notify you if we spot something.
        </p>
      </motion.div>
    )}
  </AnimatePresence>
)}
```

#### 5. Screen reader announcement
The parent `<div>` already has `aria-live="polite"` and `aria-relevant="removals additions"` (line 456). The text content change ("All caught up" → "Your setup looks healthy") will be announced automatically. Add a visually-hidden summary for screen readers:

Inside the session summary `motion.div`, after the stats row (before the action buttons):
```tsx
<span className="sr-only">
  All caught up.{' '}
  {[
    sessionStats.created > 0 && `${sessionStats.created} rules created`,
    sessionStats.snoozed > 0 && `${sessionStats.snoozed} snoozed`,
    sessionStats.dismissed > 0 && `${sessionStats.dismissed} dismissed`,
  ].filter(Boolean).join(', ')}{' '}
  this session.
</span>
```

This only announces non-zero categories, avoiding verbose output like "0 rules created, 0 snoozed, 2 dismissed."

### Success Criteria:

#### Automated Verification:
- [ ] TypeScript compiles (`pnpm --filter @tinyops/web typecheck`)
- [ ] ESLint passes (`pnpm --filter @tinyops/web lint`)
- [ ] Build succeeds (`pnpm --filter @tinyops/web build`)

#### Manual Verification:
- [ ] Process 2+ suggestions → session summary appears with correct stats
- [ ] Process only 1 suggestion → goes directly to healthy state (no summary)
- [ ] Stats only show categories with count > 0
- [ ] "Dismiss" button hides summary immediately, transitions to healthy state
- [ ] Auto-dismisses after ~8 seconds if left alone
- [ ] After auto-dismiss, summary does NOT reappear (no infinite loop)
- [ ] After manual dismiss, summary does NOT reappear
- [ ] "View rules" link appears only when rules were created, navigates to /rules, has higher visual weight than dismiss
- [ ] Snoozed stat shows "(will return)" label hint
- [ ] Undo a dismiss while summary is showing → summary disappears, card re-appears
- [ ] After undo + re-processing items to zero → summary shows again (flag was reset)
- [ ] 404/409 removals count toward the ≥ 2 threshold
- [ ] Reduced motion: no animations, states appear instantly
- [ ] Dark mode: summary card border (`border-success/20`) is visible
- [ ] Page loads with 0 suggestions → shows healthy state directly (no summary)
- [ ] Paginated results (hasMore: true) → no summary even if current page is empty
- [ ] Screen reader announces only non-zero stat categories

---

## Phase 3: Tests

### Overview
Add component tests verifying session counter behavior and summary visibility logic.

### Tests (write alongside implementation -- TDD):

> Use the `manage-tests` skill (planning mode) to generate detailed specs for this phase.

#### Unit Tests:
**File**: `apps/web/src/app/(dashboard)/suggestions/__tests__/session-summary.test.tsx`

- **Session counter increments**: Mock accept/dismiss/snooze actions, verify ref counts
- **Gone counter increments on 404/409**: Verify items removed via error paths count toward threshold
- **Threshold behavior**: Verify summary shows only when total >= 2 (including gone items)
- **Undo decrements**: Simulate undo, verify counter decrements
- **Auto-dismiss timing**: Use fake timers, verify transition after 8000ms and no re-trigger
- **No re-trigger after dismiss**: After 8s timer fires, verify summary does NOT reappear (summaryDismissedRef prevents loop)
- **Manual dismiss**: Click "Dismiss", verify immediate transition and no re-trigger
- **Undo resets dismissed flag**: Undo restores card → dismiss flag clears → re-process → summary shows again
- **Failed restore re-increments counter**: Undo fires → counter decrements → restoreSuggestion fails → card removed again → counter re-increments
- **Stats accuracy**: Process mixed actions, verify displayed numbers match
- **Conditional links**: "View rules" appears only when created > 0
- **Snoozed label**: Shows "(will return)" hint text
- **Reduced motion**: Verify no animation props when `useReducedMotion` returns true
- **hasMore guard**: Verify summary doesn't show when paginated results exist
- **Screen reader text**: Only announces non-zero categories
- **Dark mode border**: Verify `border-success/20` class is present for visibility

#### Integration Tests:
- **Full flow**: Render page → dismiss 2 items → verify summary appears → verify auto-transition to healthy state

### Success Criteria:

#### Automated Verification:
- [ ] All tests pass (`pnpm --filter @tinyops/web test`)
- [ ] No test warnings or act() errors

#### Manual Verification:
- [ ] Tests cover all edge cases from consumer review

---

## Testing Strategy

Tests are written alongside implementation (TDD approach). The session summary logic is testable because:
- Counter logic is in refs (can be verified via rendered output)
- Visibility is derived from data state (can be controlled via mock API responses)
- Timer behavior can be tested with `vi.useFakeTimers()`
- Reduced motion can be mocked via `useReducedMotion` mock

## Performance Considerations

- **No performance impact**: Session stats are refs (no re-renders on increment). The `showSessionSummary` state only triggers renders when the list is already empty (no card rendering overhead).
- **Timer cleanup**: All timers cleaned up in useEffect return to prevent memory leaks.
- **Animation performance**: Uses `transform` and `opacity` (GPU-accelerated). `filter: blur()` is composited. No layout-triggering properties.

## Quality Rules Compliance

| Rule | Relevant? | How Satisfied |
|------|-----------|---------------|
| QR-001: No sequential loop updates | No | No DB operations |
| QR-002: All queries must have limits | No | No new queries |
| QR-003: No raw parseInt | No | No parsing |
| QR-004: JSONB typed access | No | No JSONB access |
| QR-005: Rate limiting fail-closed | No | No rate limiting |
| QR-006: Dedup TTL | No | No dedup |
| QR-007: Token format validation | No | No tokens |
| QR-008: Public endpoint rate limiting | No | No endpoints |
| QR-009: Fire-and-forget logging | No | No fire-and-forget |
| QR-010: Loops must have timeouts | No | Timer is bounded (8s setTimeout, not a loop) |
| QR-011: DB before side-effects | No | No DB operations |
| QR-012: No hardcoded enum strings | No | No status comparisons |
| QR-013: Centralized config | No | No env vars |
| QR-014: Distinct states | Yes | Session summary vs healthy state are distinct states with clear transition logic |
| QR-015: Bulk-load before loop | No | No loops with queries |

## ESLint Rules Compliance

All ESLint rules are N/A — this is a frontend-only change with no backend code, no DB queries, no process.env access, no parseInt, no await-in-loop, and no unbounded Maps.

## Changelog

**Include entry:** Yes
**Reason:** User-facing UX improvement — users will see a new transitional state after processing suggestions
**Category:** improvement
**Draft title:** "Session summary after processing suggestions"
**Draft summary:** "After processing all suggestions, a brief summary shows how many rules were created, snoozed, or dismissed before transitioning to the healthy state."

## References

- Original issue: GitHub #508
- Deferred from: GitHub #497
- Approvals "All caught up" precedent: `apps/web/src/app/(dashboard)/approvals/page.tsx:678`
- AnimatePresence mode="wait" pattern: `apps/web/src/components/ui/copy-button.tsx:40`
- Auto-dismiss timer pattern: `apps/web/src/app/(dashboard)/approvals/page.tsx:448`
- Motion presets: `apps/web/src/components/ui/motion.tsx`
- EmptyState component: `apps/web/src/components/ui/empty-state.tsx`
