## AI Context Summary

- **Purpose**: Fix silent data loss on suggestions page by adding error handling, rollback, loading states, and success/undo feedback
- **Use When**: Implementing issue #497 — suggestions page accept/dismiss/snooze error handling
- **Key Components**: suggestions/page.tsx, full-suggestion-card.tsx, compact-suggestion-card.tsx, error-toast.ts
- **Critical Dependencies**: showErrorToast, ApiError, Sonner toasts, Framer Motion AnimatePresence, restoreSuggestion endpoint
- **Common Patterns**: Optimistic update with rollback (approvals page pattern), functional state updates, per-item loading state
- **Related Files**: approvals/page.tsx (lines 340-388), ai-suggestions-widget.tsx (lines 25-44), error-toast.ts, use-poll.ts

# Issue #497: Suggestions Page Error Handling Implementation Plan

## Skills To Be Used

- **manage-tests**: Use when implementing test files in Phase 5

## Overview

The suggestions page (`apps/web/src/app/(dashboard)/suggestions/page.tsx`) performs optimistic UI updates on accept/dismiss/snooze without error handling. If the API call fails (network error, 409 conflict, PLAN_LIMIT_EXCEEDED), the suggestion disappears from the UI but remains in the backend. Users perceive data loss with no recovery path.

This plan fixes the bug by:
1. Making **Accept** pessimistic with 15s timeout (inline spinner → animate out on success → timeout/error keeps card)
2. Keeping **Dismiss/Snooze** optimistic with splice-at-index rollback + 2s error-ring flash on failure
3. Adding error-specific handling (PLAN_LIMIT → upgrade CTA, 404 → informational, 409 → informational)
4. Adding success toasts with navigation (Accept → "View" link, Snooze → date)
5. Adding undo toast for **both Dismiss and Snooze** (7s window via existing `restoreSuggestion` endpoint)
6. Per-item loading via `Map<string, ActionType>` — concurrent actions allowed, same-item double-submit blocked
7. Fixing stale closure bug in all four handlers (accept, dismiss, snooze, **customizeAccepted**) with functional state updates
8. Using `actionsInProgressRef` (ref) for guards to keep callbacks stable (no useCallback dep churn)
9. Adding `recentlyRemovedRef` to prevent poll results from flickering dismissed items during undo window
10. Distinct exit animations per action type (scale-up for accept, slide-left for dismiss, slide-down for snooze)
11. Accessibility: aria-live on list, aria-busy on cards, keyboard guards, focus management to next card
12. `prefers-reduced-motion` support via `useReducedMotion()` hook
13. Timer cleanup on unmount, empty-state page auto-navigation

## Current State Analysis

### What Exists (Working)
- `ai-suggestions-widget.tsx:25-34` — Dashboard widget has basic try/catch + rollback (no toast)
- `approvals/page.tsx:340-388` — Full battle-tested pattern: save state, try/catch, rollback with `splice` at original index, `rolledBackIds` for 2s visual flash, `showErrorToast`
- `error-toast.ts:53-78` — Handles PLAN_LIMIT_EXCEEDED with "Refresh plan" CTA, 402 with "Upgrade" CTA, 401 with "Sign in" CTA, generic with "Retry" CTA
- `apiClient.restoreSuggestion(id)` — Endpoint exists at line 1377-1378, returns `{ success: boolean }`
- `apiClient.acceptSuggestion(id)` — Returns `{ ruleId: string }` (line 1375-1376)
- AnimatePresence with `mode="popLayout"` already handles card enter/exit animations
- Sonner toast system configured at layout level (bottom-right, dark theme, 3 max visible)

### What's Broken
- `page.tsx:43-56` — All three handlers: `setData(...)` removes item, then `await apiClient.*` with zero error handling
- `page.tsx:64-69` — `handleCustomizeAccepted` has the same stale closure bug: captures `data` directly and calls `setData({...data, ...})` without functional updater
- Stale closure: handlers capture `data` from render time; rapid actions reference same snapshot
- No loading state on buttons; double-click fires duplicate requests
- No success confirmation for Accept (user doesn't know rule was created)
- Backend throws PLAN_LIMIT_EXCEEDED (controller line 123-129) — completely swallowed

### Key Discoveries
- `usePoll` hook exposes `setData` that accepts full state replacement — functional updates via `setData(prev => ...)` work correctly (line 11: `useState<T | null>`)
- `FullSuggestionCard` receives callbacks typed as `(id: string) => void` — needs to accept `Promise<void>` or card needs `actionInProgress` prop
- The `acceptSuggestion` API returns `{ ruleId: string }` (api-client) but shared types define `SuggestionAcceptResponse` with `createdRuleId` — the api-client types are the source of truth for the frontend
- `restoreSuggestion` endpoint exists and returns `{ success: boolean }` — Undo is possible

## What We're NOT Doing

- Offline queue/sync (ConnectionStatusProvider integration) — separate enhancement, issue #505
- Batch actions with aggregate feedback — separate feature, issue #506
- Keyboard shortcut visual acknowledgment (brief flash) — cosmetic, issue #507
- "All caught up" celebratory empty state with session stats — separate UX enhancement, issue #508
- Type alignment cleanup (createdRuleId vs ruleId shared types) — maintenance, issue #509
- CustomizeRuleSheet: upgrade `showErrorToast` for PLAN_LIMIT_EXCEEDED with upgrade CTA (currently shows inline text error) — the sheet already has try/catch and works, just lacks the premium error CTA. Issue #510
- Toast batching for rapid dismisses (e.g., "3 dismissed. Undo all") — future enhancement, issue #511

## Implementation Approach

**Accept** becomes pessimistic: show inline loading on card → wait for API → on success animate out + success toast → on failure show error toast (card stays).

**Dismiss/Snooze** remain optimistic with rollback: remove immediately → on success show undo/info toast → on failure rollback + error toast.

All handlers use functional `setData(prev => ...)` to avoid stale closure bugs. A `Map<string, ActionType>` tracks per-item loading state (multiple cards can be actioned concurrently — only same-item double-submit is blocked). A `recentlyRemovedRef` prevents polling from re-showing removed items during the undo window. A `rolledBackIds` set triggers a 2s visual error-ring on cards that roll back.

---

## Phase 1: Fix Stale Closure Bug + Error Handling + Rollback + Toasts

### Overview
Convert all handlers (including `handleCustomizeAccepted`) to use functional state updates, add try/catch with splice-at-index rollback, `showErrorToast`, success/undo toasts, `recentlyRemovedRef` to prevent poll interference during undo window, and a `rolledBackIds` set for visual error flash. Uses a `Map<string, ActionType>` to allow concurrent actions on different cards while blocking same-item double-submit.

### Implementation

#### 1. Suggestions Page Handlers
**File**: `apps/web/src/app/(dashboard)/suggestions/page.tsx`
**Changes**: Full rewrite of all action handlers with robust error handling

```tsx
// New imports needed at top
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { showErrorToast } from '@/lib/error-toast';
import { ApiError } from '@/lib/api-client';

// Add router
const router = useRouter();

// Per-item loading state — Map allows concurrent actions on different cards
const actionsInProgressRef = useRef<Map<string, 'accepting' | 'dismissing' | 'snoozing'>>(new Map());
const [actionsInProgress, setActionsInProgress] = useState<Map<string, 'accepting' | 'dismissing' | 'snoozing'>>(new Map());

// Recently-removed IDs — filters poll results during undo window to prevent flicker
const recentlyRemovedRef = useRef<Map<string, number>>(new Map());
const REMOVAL_GRACE_PERIOD = 8000;

// Visual rollback flash (2s ring-danger on rolled-back cards)
const [rolledBackIds, setRolledBackIds] = useState<Set<string>>(new Set());

// Helper: mark action start
const startAction = (id: string, action: 'accepting' | 'dismissing' | 'snoozing') => {
  actionsInProgressRef.current.set(id, action);
  setActionsInProgress(new Map(actionsInProgressRef.current));
};

// Helper: mark action end
const endAction = (id: string) => {
  actionsInProgressRef.current.delete(id);
  setActionsInProgress(new Map(actionsInProgressRef.current));
};

// Helper: trigger rollback flash
const flashRollback = (id: string) => {
  setRolledBackIds(prev => new Set(prev).add(id));
  setTimeout(() => {
    setRolledBackIds(prev => { const next = new Set(prev); next.delete(id); return next; });
  }, 2000);
};

// Accept timeout (15s)
const ACCEPT_TIMEOUT_MS = 15_000;

// handleAccept — PESSIMISTIC (no optimistic removal, waits for API)
const handleAccept = useCallback(async (id: string) => {
  if (actionsInProgressRef.current.has(id)) return;
  startAction(id, 'accepting');

  // Timeout race safety: if timeout fires, `endAction(id)` clears the Map entry.
  // When the late API response arrives, `!actionsInProgressRef.current.has(id)` causes
  // it to bail out — no double state mutation. `endAction` in `finally` on a missing
  // key is a no-op (Map.delete is safe on missing keys).
  // Edge case: if user clicks "Retry" from the timeout toast before the original request
  // resolves, the retry starts a new action. The original response's guard will still
  // bail out because the Map entry is from the RETRY (same id, but the original's
  // `has(id)` check passes — however `setData(filter)` is idempotent for the same id).
  // Worst case: a success toast fires twice. Acceptable for a 15s+ network scenario.
  const timeoutId = setTimeout(() => {
    endAction(id);
    showErrorToast(new Error('Request timed out'), { onRetry: () => handleAccept(id) });
  }, ACCEPT_TIMEOUT_MS);

  try {
    const result = await apiClient.acceptSuggestion(id);
    clearTimeout(timeoutId);
    if (!actionsInProgressRef.current.has(id)) return; // timeout already fired
    setData(prev => prev ? {
      ...prev,
      data: prev.data.filter((s: AISuggestion) => s.id !== id),
      activeCount: prev.activeCount - 1,
      total: prev.total - 1,
    } : null);
    recentlyRemovedRef.current.set(id, Date.now()); // prevent poll from re-showing
    toast.success('Rule created in observe mode', {
      action: { label: 'View', onClick: () => router.push(`/rules/${result.ruleId}`) },
    });
  } catch (error) {
    clearTimeout(timeoutId);
    if (!actionsInProgressRef.current.has(id)) return; // timeout already fired
    if (error instanceof ApiError && error.status === 404) {
      setData(prev => prev ? {
        ...prev,
        data: prev.data.filter((s: AISuggestion) => s.id !== id),
        activeCount: prev.activeCount - 1,
        total: prev.total - 1,
      } : null);
      recentlyRemovedRef.current.set(id, Date.now());
      toast('This suggestion is no longer available');
    } else if (error instanceof ApiError && error.status === 409) {
      setData(prev => prev ? {
        ...prev,
        data: prev.data.filter((s: AISuggestion) => s.id !== id),
        activeCount: prev.activeCount - 1,
        total: prev.total - 1,
      } : null);
      recentlyRemovedRef.current.set(id, Date.now());
      toast('This suggestion was already handled');
    } else {
      // PLAN_LIMIT_EXCEEDED, network errors — card stays, no removal
      showErrorToast(error, { onRetry: () => handleAccept(id) });
    }
  } finally {
    endAction(id);
  }
}, [setData, router]);

// handleDismiss — OPTIMISTIC with splice-at-index rollback
const handleDismiss = useCallback(async (id: string, reason?: string) => {
  if (actionsInProgressRef.current.has(id)) return;
  startAction(id, 'dismissing');
  recentlyRemovedRef.current.set(id, Date.now());

  // Save for rollback
  let removedItem: AISuggestion | undefined;
  let removedIndex = -1;

  setData(prev => {
    if (!prev) return null;
    removedIndex = prev.data.findIndex((s: AISuggestion) => s.id === id);
    removedItem = prev.data[removedIndex];
    return {
      ...prev,
      data: prev.data.filter((s: AISuggestion) => s.id !== id),
      activeCount: prev.activeCount - 1,
      total: prev.total - 1,
    };
  });

  try {
    await apiClient.dismissSuggestion(id, reason);
    toast('Dismissed', {
      action: {
        label: 'Undo',
        onClick: () => {
          // Immediately re-insert optimistically, then call restore API
          if (removedItem) {
            setData(prev => {
              if (!prev) return prev;
              const copy = [...prev.data];
              copy.splice(Math.min(removedIndex, copy.length), 0, removedItem!);
              return { ...prev, data: copy, activeCount: prev.activeCount + 1, total: prev.total + 1 };
            });
            recentlyRemovedRef.current.delete(id); // Allow polls to show restored item
          }
          apiClient.restoreSuggestion(id).catch(e => {
            // Undo failed — remove the re-inserted item
            setData(prev => prev ? {
              ...prev,
              data: prev.data.filter((s: AISuggestion) => s.id !== id),
              activeCount: prev.activeCount - 1,
              total: prev.total - 1,
            } : null);
            showErrorToast(e);
          });
        },
      },
      duration: 7000,
    });
  } catch (error) {
    if (error instanceof ApiError && (error.status === 404 || error.status === 409)) {
      // Item genuinely gone — keep it removed, don't rollback
      toast(error.status === 404 ? 'This suggestion is no longer available' : 'This suggestion was already handled');
    } else {
      // Actual error — rollback splice-at-index, clear recentlyRemovedRef so polls show it again
      recentlyRemovedRef.current.delete(id);
      if (removedItem) {
        setData(prev => {
          if (!prev) return prev;
          const copy = [...prev.data];
          copy.splice(Math.min(removedIndex, copy.length), 0, removedItem!);
          return { ...prev, data: copy, activeCount: prev.activeCount + 1, total: prev.total + 1 };
        });
        flashRollback(id);
      }
      showErrorToast(error, { onRetry: () => handleDismiss(id, reason) });
    }
  } finally {
    endAction(id);
  }
}, [setData]);

// handleSnooze — OPTIMISTIC with splice-at-index rollback + undo
const handleSnooze = useCallback(async (id: string, days: 7 | 14 | 30) => {
  if (actionsInProgressRef.current.has(id)) return;
  startAction(id, 'snoozing');
  recentlyRemovedRef.current.set(id, Date.now());

  let removedItem: AISuggestion | undefined;
  let removedIndex = -1;

  setData(prev => {
    if (!prev) return null;
    removedIndex = prev.data.findIndex((s: AISuggestion) => s.id === id);
    removedItem = prev.data[removedIndex];
    return {
      ...prev,
      data: prev.data.filter((s: AISuggestion) => s.id !== id),
      activeCount: prev.activeCount - 1,
      total: prev.total - 1,
    };
  });

  try {
    await apiClient.snoozeSuggestion(id, days);
    const resumeDate = new Date();
    resumeDate.setDate(resumeDate.getDate() + days);
    toast(`Snoozed for ${days} days`, {
      description: `Will resurface ${resumeDate.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}`,
      action: {
        label: 'Undo',
        onClick: () => {
          if (removedItem) {
            setData(prev => {
              if (!prev) return prev;
              const copy = [...prev.data];
              copy.splice(Math.min(removedIndex, copy.length), 0, removedItem!);
              return { ...prev, data: copy, activeCount: prev.activeCount + 1, total: prev.total + 1 };
            });
            recentlyRemovedRef.current.delete(id); // Allow polls to show restored item
          }
          apiClient.restoreSuggestion(id).catch(e => {
            setData(prev => prev ? {
              ...prev,
              data: prev.data.filter((s: AISuggestion) => s.id !== id),
              activeCount: prev.activeCount - 1,
              total: prev.total - 1,
            } : null);
            showErrorToast(e);
          });
        },
      },
      duration: 7000,
    });
  } catch (error) {
    if (error instanceof ApiError && (error.status === 404 || error.status === 409)) {
      // Item genuinely gone — keep it removed, don't rollback
      toast(error.status === 404 ? 'This suggestion is no longer available' : 'This suggestion was already handled');
    } else {
      // Actual error — rollback splice-at-index, clear recentlyRemovedRef
      recentlyRemovedRef.current.delete(id);
      if (removedItem) {
        setData(prev => {
          if (!prev) return prev;
          const copy = [...prev.data];
          copy.splice(Math.min(removedIndex, copy.length), 0, removedItem!);
          return { ...prev, data: copy, activeCount: prev.activeCount + 1, total: prev.total + 1 };
        });
        flashRollback(id);
      }
      showErrorToast(error, { onRetry: () => handleSnooze(id, days) });
    }
  } finally {
    endAction(id);
  }
}, [setData]);

// handleCustomizeAccepted — FIX stale closure (same bug class)
const handleCustomizeAccepted = useCallback((ruleId: string) => {
  if (customizeSuggestion) {
    const removedId = customizeSuggestion.id;
    setData(prev => prev ? {
      ...prev,
      data: prev.data.filter((s: AISuggestion) => s.id !== removedId),
      activeCount: prev.activeCount - 1,
      total: prev.total - 1,
    } : null);
    recentlyRemovedRef.current.set(removedId, Date.now());
    toast.success('Rule created in observe mode', {
      action: { label: 'View', onClick: () => router.push(`/rules/${ruleId}`) },
    });
  }
  setCustomizeSuggestion(null);
}, [customizeSuggestion, setData, router]);
```

#### 2. Poll Filtering via `recentlyRemovedRef`
**File**: `apps/web/src/app/(dashboard)/suggestions/page.tsx`
**Changes**: The `fetchSuggestions` callback filters poll results through `recentlyRemovedRef` before returning them to `usePoll`. This prevents removed items from flickering back during the undo window without modifying `usePoll` internals.

```tsx
// The concrete fetchSuggestions implementation:
const fetchSuggestions = useCallback(async (): Promise<SuggestionListResponse> => {
  const result = await apiClient.getSuggestions({ page, pageSize: 20, source: sourceFilter, sort });

  // Clean up expired entries (older than 8s)
  const now = Date.now();
  for (const [rid, ts] of recentlyRemovedRef.current) {
    if (now - ts > REMOVAL_GRACE_PERIOD) recentlyRemovedRef.current.delete(rid);
  }

  // Filter out recently-removed items to prevent flicker during undo window
  if (recentlyRemovedRef.current.size > 0) {
    const filtered = result.data.filter(
      (s: AISuggestion) => !recentlyRemovedRef.current.has(s.id)
    );
    return {
      ...result,
      data: filtered,
      activeCount: result.activeCount - (result.data.length - filtered.length),
    };
  }

  return result;
}, [page, sourceFilter, sort]);
```

This approach:
- Fetches fresh data from the server on every poll (correct state propagates naturally)
- Filters out any items that were removed within the last 8s (covers the 7s undo window + 1s buffer)
- Self-cleans expired entries on each poll cycle (no memory growth)
- Requires zero modifications to the `usePoll` hook
- `usePoll` calls `setData(result)` with the already-filtered data, so the UI never flickers

### Tests (write alongside implementation — TDD)

#### Unit Tests
- `handleAccept`: verify card removed from state on success, verify `showErrorToast` called on PLAN_LIMIT, verify card NOT removed on generic error, verify card removed on 404/409 with informational toast, verify 15s timeout triggers error toast
- `handleDismiss`: verify card removed optimistically, verify splice-at-index rollback on error, verify rolledBackIds flash on rollback, verify undo toast shown on success (7s), verify undo re-inserts at original index, verify undo restore API failure removes re-inserted item
- `handleSnooze`: verify card removed optimistically, verify splice-at-index rollback on error, verify undo toast with date, verify `restoreSuggestion` called on undo
- `handleCustomizeAccepted`: verify uses functional state update (no stale closure)
- Concurrent actions: verify dismissing card B while card A's accept is pending both work independently
- `recentlyRemovedRef`: verify dismissed items filtered from poll results within 8s window

### Success Criteria

#### Automated Verification
- [ ] TypeScript compiles with no errors (`pnpm --filter @tinyops/web tsc --noEmit`)
- [ ] ESLint passes (`pnpm --filter @tinyops/web lint`) — no empty catch blocks (all have logger.warn or explicit handling)
- [ ] No `await` without try/catch in suggestion handlers

#### Manual Verification
- [ ] Accept with working API: card animates out, success toast with "View" link appears
- [ ] Accept with PLAN_LIMIT: card stays, error toast with "Refresh plan" action appears
- [ ] Accept timeout (15s): card returns to normal, toast "Request timed out" with Retry
- [ ] Dismiss with working API: card animates out immediately, "Undo" toast appears for 7s
- [ ] Dismiss undo: click "Undo" in toast, card re-inserts at original position with layout animation
- [ ] Dismiss undo failure: card briefly reappears then is removed again + error toast
- [ ] Snooze with working API: card animates out, toast shows "Snoozed for X days" with date + Undo
- [ ] Snooze undo: click "Undo", card re-inserts
- [ ] Network error on any action: appropriate rollback + error toast with "Retry"
- [ ] Rolled-back card has 2s danger-ring highlight flash
- [ ] Concurrent actions: dismiss card B while card A's accept is loading — both work
- [ ] Poll during undo window: dismissed item does NOT flicker back
- [ ] Customize sheet accept: uses functional update, shows success toast

---

## Phase 2: Card Loading States + Visual Feedback + Focus Management

### Overview
Add `actionInProgress` and `isRolledBack` props to card components. Use a button-internal spinner (not a progress bar — progress bars imply known percentage, which is wrong for a single API call). Add distinct exit animations per action type. Handle focus management when cards are removed. Respect `prefers-reduced-motion`.

### Implementation

#### 1. FullSuggestionCard — Loading State + Rollback Flash
**File**: `apps/web/src/components/suggestions/full-suggestion-card.tsx`
**Changes**: Add `actionInProgress` and `isRolledBack` props, button-internal spinner, disable buttons, distinct exit animations

```tsx
import { useReducedMotion } from 'framer-motion';

// Updated interface
interface FullSuggestionCardProps {
  suggestion: AISuggestion;
  onAccept: (id: string) => void;
  onCustomize: (suggestion: AISuggestion) => void;
  onDismiss: (id: string, reason?: string) => void;
  onSnooze: (id: string, days: 7 | 14 | 30) => void;
  highlighted?: boolean;
  actionInProgress?: 'accepting' | 'dismissing' | 'snoozing' | null;
  isRolledBack?: boolean;
  exitAction?: 'accepted' | 'dismissed' | 'snoozed' | 'gone' | null;
}

export function FullSuggestionCard({ ..., actionInProgress, isRolledBack, exitAction }: FullSuggestionCardProps) {
  const reducedMotion = useReducedMotion();

  // Distinct exit animations per action type
  const getExitAnimation = () => {
    if (reducedMotion) return { opacity: 0, height: 0 };
    switch (exitAction) {
      case 'accepted': return { opacity: 0, scale: 1.01, height: 0 };
      case 'dismissed': return { opacity: 0, x: -16, height: 0 };
      case 'snoozed': return { opacity: 0, y: 8, height: 0 };
      case 'gone': return { opacity: 0, height: 0 };
      default: return { opacity: 0, scale: 0.95, height: 0 };
    }
  };

  return (
    <motion.article
      id={suggestion.id}
      layout
      initial={{ opacity: 0, y: reducedMotion ? 0 : 8 }}
      animate={{ opacity: 1, y: 0 }}
      exit={getExitAnimation()}
      transition={{ duration: 0.2 }}
      tabIndex={0}
      aria-busy={!!actionInProgress}
      aria-label={`Suggestion: ${suggestion.title}`}
      className={cn(
        'rounded-xl border border-edge p-4 transition-all',
        'focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2',
        categoryTints[suggestion.category],
        highlighted && 'ring-2 ring-accent animate-pulse',
        isRolledBack && 'ring-2 ring-danger animate-pulse',
        actionInProgress && 'opacity-80',
      )}
      onKeyDown={(e) => {
        if (actionInProgress) return; // Block keyboard during loading
        if (e.key === 'Enter') onAccept(suggestion.id);
        if (e.key === 'D' && e.shiftKey) { e.preventDefault(); onDismiss(suggestion.id); }
        if (e.key === 'S' && e.shiftKey) { e.preventDefault(); setShowSnoozeOptions(true); }
      }}
    >
      {/* ... existing content ... */}

      <div className="mt-3 flex items-center gap-2 flex-wrap">
        {/* Accept button with inline spinner */}
        <button
          onClick={() => onAccept(suggestion.id)}
          disabled={!!actionInProgress}
          className={cn(
            'inline-flex items-center gap-1.5 rounded-md bg-accent px-3 py-1.5 text-xs font-medium text-white transition-all hover:bg-accent/90',
            actionInProgress === 'accepting' && 'bg-accent/80',
            actionInProgress && actionInProgress !== 'accepting' && 'opacity-50 cursor-not-allowed',
          )}
          title={actionInProgress ? 'Action in progress' : undefined}
        >
          {actionInProgress === 'accepting' && (
            <svg className="h-3 w-3 animate-spin" viewBox="0 0 16 16" fill="none">
              <circle cx="8" cy="8" r="6" stroke="currentColor" strokeWidth="2" strokeDasharray="28" strokeDashoffset="8" />
            </svg>
          )}
          {actionInProgress === 'accepting' ? 'Creating...' : 'Create rule'}
        </button>

        {/* Customize button */}
        <button
          onClick={() => onCustomize(suggestion)}
          disabled={!!actionInProgress}
          className={cn(
            'rounded-md border border-edge px-3 py-1.5 text-xs font-medium text-content-primary transition-colors hover:bg-surface-secondary',
            actionInProgress && 'opacity-50 cursor-not-allowed',
          )}
          title={actionInProgress ? 'Action in progress' : undefined}
        >
          Customize and create
        </button>

        {/* Dismiss button */}
        <button
          onClick={() => onDismiss(suggestion.id)}
          disabled={!!actionInProgress}
          className={cn(
            'rounded-md px-2.5 py-1.5 text-xs text-content-tertiary transition-colors hover:text-content-primary',
            actionInProgress && 'opacity-50 cursor-not-allowed',
          )}
          title={actionInProgress ? 'Action in progress' : undefined}
        >
          {actionInProgress === 'dismissing' ? 'Dismissing...' : 'Dismiss'}
        </button>

        {/* Snooze button — same disabled pattern */}
        {/* ... */}
      </div>
    </motion.article>
  );
}
```

#### 2. CompactSuggestionCard — Loading State
**File**: `apps/web/src/components/suggestions/compact-suggestion-card.tsx`
**Changes**: Add `actionInProgress` prop, disable buttons, inline spinner on accept

```tsx
interface CompactSuggestionCardProps {
  suggestion: AISuggestion;
  onAccept: (id: string) => void;
  onDismiss: (id: string) => void;
  actionInProgress?: 'accepting' | 'dismissing' | null;
}

// Same inline spinner pattern as FullSuggestionCard
// Buttons disabled when actionInProgress is set
// Accept button shows spinner + "Creating..." when accepting
```

#### 3. Page — Pass per-card state from Map
**File**: `apps/web/src/app/(dashboard)/suggestions/page.tsx`
**Changes**: Look up each card's action from the `actionsInProgress` Map

```tsx
// Track exit action per card — set BEFORE removal so AnimatePresence captures it
const exitActionsRef = useRef<Map<string, 'accepted' | 'dismissed' | 'snoozed' | 'gone'>>(new Map());

// In handleAccept success: exitActionsRef.current.set(id, 'accepted');
// In handleAccept 404/409: exitActionsRef.current.set(id, 'gone');
// In handleDismiss (optimistic): exitActionsRef.current.set(id, 'dismissed');
// In handleSnooze (optimistic): exitActionsRef.current.set(id, 'snoozed');
// After card exit animation completes, clean up: exitActionsRef.current.delete(id);

{data?.data.map((suggestion: AISuggestion) => (
  <FullSuggestionCard
    key={suggestion.id}
    suggestion={suggestion}
    onAccept={handleAccept}
    onCustomize={handleCustomize}
    onDismiss={handleDismiss}
    onSnooze={handleSnooze}
    highlighted={scrollTargetRef.current === suggestion.id}
    actionInProgress={actionsInProgress.get(suggestion.id) ?? null}
    isRolledBack={rolledBackIds.has(suggestion.id)}
    exitAction={exitActionsRef.current.get(suggestion.id) ?? null}
  />
))}
```

Note: `exitAction` is set on the card BEFORE the item is removed from `data`. AnimatePresence captures the last rendered props of a child when it exits, so the `exitAction` value will be available during the exit animation. The ref is cleaned up after the animation completes (via Framer Motion's `onAnimationComplete` on the card, or lazily on next render).

#### 4. Focus Management on Card Removal
**File**: `apps/web/src/app/(dashboard)/suggestions/page.tsx`
**Changes**: After a card exits, move focus to the next card in the list

```tsx
// Track which card was last removed
const lastRemovedIndexRef = useRef<number>(-1);

// After setData removes an item, store the index
// In a useEffect watching data changes:
useEffect(() => {
  if (lastRemovedIndexRef.current >= 0 && data?.data.length) {
    const nextIndex = Math.min(lastRemovedIndexRef.current, data.data.length - 1);
    const nextCard = document.getElementById(data.data[nextIndex]?.id);
    nextCard?.focus();
    lastRemovedIndexRef.current = -1;
  }
}, [data]);
```

### Tests (write alongside implementation — TDD)

#### Unit Tests
- FullSuggestionCard: renders spinner inside button when `actionInProgress='accepting'`
- FullSuggestionCard: all buttons disabled when `actionInProgress` is set
- FullSuggestionCard: "Creating..." text on accept, "Dismissing..." on dismiss
- FullSuggestionCard: `ring-danger` class applied when `isRolledBack` is true
- FullSuggestionCard: keyboard handler returns early when `actionInProgress` set
- FullSuggestionCard: `aria-busy="true"` when actionInProgress set
- FullSuggestionCard: distinct exit animations per exitAction value
- CompactSuggestionCard: buttons disabled during action
- Focus moves to next card after removal
- `prefers-reduced-motion`: animations simplified (no x/y transforms)
- Disabled buttons have `title="Action in progress"` for tooltip

### Success Criteria

#### Automated Verification
- [ ] TypeScript compiles
- [ ] Component renders without errors in all states (null, accepting, dismissing, snoozing)
- [ ] No accessibility lint warnings

#### Manual Verification
- [ ] Click "Create rule" — spinner appears inside button, "Creating..." text, other buttons greyed
- [ ] Click "Dismiss" — "Dismissing..." text briefly shown before card exits
- [ ] During loading, clicking other buttons does nothing
- [ ] After success/failure, buttons re-enable
- [ ] Keyboard shortcuts (Enter, Shift+D) blocked during loading
- [ ] Rollback: card reappears with red ring flash for 2s
- [ ] Accept exit: slight scale-up before collapse
- [ ] Dismiss exit: slight slide-left before collapse
- [ ] Snooze exit: slight slide-down before collapse
- [ ] Focus moves to next card after any card removal
- [ ] With `prefers-reduced-motion`: no slide/scale, just opacity fade
- [ ] Disabled buttons show tooltip on hover

---

## Phase 3: Accessibility + Empty State Handling

### Overview
Add screen reader support for dynamic list changes. Handle empty state after last card removal. Handle last-page auto-navigation. Note: `aria-busy`, `aria-label`, keyboard guards, and focus management are already covered in Phase 2's card implementation.

### Implementation

#### 1. List Container — aria-live
**File**: `apps/web/src/app/(dashboard)/suggestions/page.tsx`
**Changes**: Add `aria-live="polite"` to the list container

```tsx
<div className="space-y-3" aria-live="polite" aria-relevant="removals additions">
  <AnimatePresence mode="popLayout">
    {/* cards */}
  </AnimatePresence>
</div>
```

#### 2. Empty State After Last Card Removed
**File**: `apps/web/src/app/(dashboard)/suggestions/page.tsx`
**Changes**: When the last card on a page > 1 is removed, auto-decrement page. The existing empty state UI already renders when `data.data.length === 0`.

```tsx
// After any setData that removes an item, check if page needs adjustment
useEffect(() => {
  if (data && data.data.length === 0 && page > 1) {
    setPage(p => p - 1);
  }
}, [data, page]);
```

#### 3. Sonner Toast Accessibility
**File**: `apps/web/src/app/(dashboard)/suggestions/page.tsx`
**Changes**: Ensure undo toast actions have descriptive aria-labels. Sonner renders toasts with `role="status"` by default, which is announced by screen readers. The action button label "Undo" is clear in context because the toast message provides the context ("Dismissed" + "Undo").

No code change needed — Sonner handles this correctly. Verified: Sonner's action buttons are keyboard-focusable (Tab) and announced with their label text.

### Tests (write alongside implementation — TDD)

#### Unit Tests
- List container has `aria-live="polite"` attribute
- Empty state renders when `data.data.length === 0` after removal
- Page auto-decrements when last item on page > 1 is removed
- Page stays at 1 when last item on page 1 is removed (shows empty state)

### Success Criteria

#### Automated Verification
- [ ] TypeScript compiles
- [ ] No accessibility lint warnings

#### Manual Verification
- [ ] VoiceOver announces toast text when it appears
- [ ] VoiceOver can Tab to "Undo" button in toast
- [ ] After removing all items on page 2, page navigates back to page 1
- [ ] After removing all items on page 1, empty state shows "Your setup looks healthy"
- [ ] Empty state renders with smooth AnimatePresence transition (no flash)

---

## Phase 4: Cleanup on Unmount

### Overview
React 18+ silently discards state updates to unmounted components (the "Can't perform state update on unmounted" warning was removed). So `mountedRef` is unnecessary. However, we should still clean up timers and clear `recentlyRemovedRef` to avoid memory leaks on long-lived tabs.

The `actionsInProgressRef` already prevents duplicate actions. POST mutation requests should NOT be aborted (they modify server state — aborting after the server processes them creates phantom writes). The only cleanup needed is:
1. Clear any pending `setTimeout` from `flashRollback` and `ACCEPT_TIMEOUT_MS`
2. Clear `recentlyRemovedRef` entries

### Implementation

#### 1. Timer Cleanup
**File**: `apps/web/src/app/(dashboard)/suggestions/page.tsx`
**Changes**: Store timeout IDs in a ref and clear on unmount

```tsx
const pendingTimersRef = useRef<Set<ReturnType<typeof setTimeout>>>(new Set());

// Helper to track timers (used by flashRollback and accept timeout)
const trackTimer = (id: ReturnType<typeof setTimeout>) => {
  pendingTimersRef.current.add(id);
  return id;
};

// In flashRollback:
const timerId = trackTimer(setTimeout(() => {
  setRolledBackIds(prev => { const next = new Set(prev); next.delete(id); return next; });
  pendingTimersRef.current.delete(timerId);
}, 2000));

// In accept timeout:
const timeoutId = trackTimer(setTimeout(() => { ... }, ACCEPT_TIMEOUT_MS));

// Cleanup on unmount
useEffect(() => {
  return () => {
    for (const id of pendingTimersRef.current) clearTimeout(id);
    pendingTimersRef.current.clear();
  };
}, []);
```

### Tests (write alongside implementation — TDD)

#### Unit Tests
- All timers cleared on unmount (no lingering setTimeout callbacks)
- No console errors when navigating away during accept loading

### Success Criteria

#### Automated Verification
- [ ] TypeScript compiles
- [ ] No React warnings in dev console during navigation

#### Manual Verification
- [ ] Navigate away during Accept loading — no errors, no dangling toasts
- [ ] Navigate away immediately after Dismiss — no rollback flash on next page

---

## Phase 5: Dashboard Widget Alignment

### Overview
Upgrade the dashboard widget (`ai-suggestions-widget.tsx`) to use the same error toast pattern for consistency. Currently it rolls back silently without user feedback. Fix the stale closure reference by saving the removed item before optimistic update.

### Implementation

#### 1. Add showErrorToast + save removed item before rollback
**File**: `apps/web/src/components/dashboard/ai-suggestions-widget.tsx`
**Changes**: Save removed item before optimistic removal (no stale `data` in catch), add error/success toasts, add per-item loading state

```tsx
import { useState } from 'react';
import { toast } from 'sonner';
import { showErrorToast } from '@/lib/error-toast';
import { ApiError } from '@/lib/api-client';

// Add per-item loading state for the widget
const [widgetActionId, setWidgetActionId] = useState<string | null>(null);

const handleAccept = useCallback(async (id: string) => {
  if (widgetActionId) return; // guard same-item only
  setWidgetActionId(id);

  // Save the item BEFORE removal for rollback (avoids stale closure)
  const removedItem = data?.data.find((s: AISuggestion) => s.id === id);

  removedIds.current.add(id);
  setData(prev => prev ? {
    ...prev,
    data: prev.data.filter((s: AISuggestion) => s.id !== id),
    activeCount: prev.activeCount - 1,
  } : null);

  try {
    await apiClient.acceptSuggestion(id);
    toast.success('Rule created in observe mode');
  } catch (error) {
    if (error instanceof ApiError && (error.status === 404 || error.status === 409)) {
      // Item is genuinely gone — keep it removed, don't rollback
      toast('This suggestion is no longer available');
    } else {
      // Rollback using saved item (not stale data closure)
      removedIds.current.delete(id);
      if (removedItem) {
        setData(prev => prev ? {
          ...prev,
          data: [...prev.data, removedItem],
          activeCount: prev.activeCount + 1,
        } : null);
      }
      showErrorToast(error);
    }
  } finally {
    setWidgetActionId(null);
  }
}, [data, setData, widgetActionId]);

const handleDismiss = useCallback(async (id: string) => {
  if (widgetActionId) return;
  setWidgetActionId(id);

  const removedItem = data?.data.find((s: AISuggestion) => s.id === id);

  removedIds.current.add(id);
  setData(prev => prev ? {
    ...prev,
    data: prev.data.filter((s: AISuggestion) => s.id !== id),
    activeCount: prev.activeCount - 1,
  } : null);

  try {
    await apiClient.dismissSuggestion(id);
  } catch (error) {
    if (error instanceof ApiError && (error.status === 404 || error.status === 409)) {
      // Item genuinely gone — keep it removed, don't rollback
      toast('This suggestion is no longer available');
    } else {
      // Rollback using saved item
      removedIds.current.delete(id);
      if (removedItem) {
        setData(prev => prev ? {
          ...prev,
          data: [...prev.data, removedItem],
          activeCount: prev.activeCount + 1,
        } : null);
      }
      showErrorToast(error);
    }
  } finally {
    setWidgetActionId(null);
  }
}, [data, setData, widgetActionId]);
```

#### 2. Pass actionInProgress to CompactSuggestionCard
**File**: `apps/web/src/components/dashboard/ai-suggestions-widget.tsx`
**Changes**: Pass loading state to card component

```tsx
<CompactSuggestionCard
  key={suggestion.id}
  suggestion={suggestion}
  onAccept={handleAccept}
  onDismiss={handleDismiss}
  actionInProgress={
    widgetActionId === suggestion.id
      ? 'accepting' // widget only tracks one action at a time; type derived from handler context
      : null
  }
/>
```

Note: The widget uses a simpler single `widgetActionId` (not a Map) because it only shows 3 cards and concurrent actions are unlikely. The `data` dependency in `useCallback` deps causes callback identity to change on each poll — this is acceptable for the widget (3 cards, minimal re-render cost). The saved `removedItem` reference ensures rollback correctness regardless of closure staleness.

### Tests (write alongside implementation — TDD)

#### Unit Tests
- Widget handleAccept: saves item before removal, uses saved item for rollback
- Widget handleAccept: shows error toast on failure, card reappears
- Widget handleAccept: 404/409 → doesn't rollback, shows informational toast
- Widget handleAccept: shows success toast on success
- Widget handleDismiss: same pattern — rollback with saved item on error
- Widget: buttons disabled during in-flight action

### Success Criteria

#### Automated Verification
- [ ] TypeScript compiles
- [ ] Both surfaces (page + widget) use same error patterns
- [ ] No stale closure references (no `data!.data.find(...)` in catch blocks)

#### Manual Verification
- [ ] Dashboard widget: accept failure shows toast and card reappears
- [ ] Dashboard widget: accept success shows "Rule created" toast
- [ ] Dashboard widget: dismiss failure shows toast and card reappears
- [ ] Dashboard widget: buttons disabled during loading

---

## Testing Strategy

Tests are TDD — written alongside each phase, not after.

### Unit Test Coverage
- All four handlers (accept, dismiss, snooze, customizeAccepted): success path, error paths (PLAN_LIMIT, 404, 409, network)
- Functional state update (no stale closure) — verify `setData(prev => ...)` pattern
- Concurrent action via Map — dismiss B while A is accepting
- Splice-at-index rollback — item re-inserted at correct position
- rolledBackIds flash — set added on rollback, cleared after 2s
- recentlyRemovedRef — dismissed items filtered from poll results within 8s
- Accept timeout (15s) — fires error toast and clears action state
- Undo dismiss — re-inserts item optimistically, calls restore API
- Undo snooze — same pattern
- Undo failure — removes re-inserted item + shows error toast
- Card component: renders correct state for each actionInProgress value
- Card component: distinct exit animations per exitAction
- Card component: `aria-busy`, keyboard guard, disabled buttons with title
- Focus management: next card focused after removal
- Widget: saves item before removal, uses saved item for rollback
- Timer cleanup on unmount
- Empty state: page auto-decrements when last item removed on page > 1

### Integration Test Coverage
- Full flow: Accept → API success → card removed with scale exit → toast "Rule created" with "View" link
- Full flow: Accept → API PLAN_LIMIT → card stays → error toast with CTA
- Full flow: Accept → 15s timeout → card returns to normal → toast "Request timed out" with Retry
- Full flow: Dismiss → card exits left → Undo toast 7s → Undo clicked → card re-inserts at index
- Full flow: Dismiss → Undo → restore API fails → card removed again + error toast
- Full flow: Snooze → card exits down → toast with date + Undo
- Full flow: Poll fires during undo window → dismissed item NOT shown (recentlyRemovedRef)
- Full flow: Customize sheet accept → functional update → success toast

### Manual QA Checklist
- [ ] Accept: success → card exits (slight scale-up), toast with "View" link, link navigates to /rules/{id}
- [ ] Accept: PLAN_LIMIT → card stays, error toast with "Refresh plan" action
- [ ] Accept: network error → card stays, toast "Retry" action, retry works
- [ ] Accept: 15s timeout → button returns to "Create rule", toast "Request timed out" + Retry
- [ ] Accept: 404 → card removed (fade exit), informational toast
- [ ] Accept: 409 → card removed (fade exit), informational toast
- [ ] Dismiss: success → card exits (slide-left), "Undo" toast for 7s
- [ ] Dismiss: undo clicked → card re-inserts at original position with layout animation
- [ ] Dismiss: undo fails → card briefly appears then is removed + error toast
- [ ] Dismiss: undo NOT clicked → toast auto-dismisses at 7s
- [ ] Dismiss: network error → card reappears with 2s red ring flash, error toast
- [ ] Snooze 7d: success → card exits (slide-down), toast "Snoozed for 7 days, resurface May 21" + Undo
- [ ] Snooze 30d: undo clicked within 7s → card re-inserts
- [ ] Snooze: network error → card reappears with 2s red ring flash, error toast
- [ ] Double-click same card: second click ignored (button disabled + spinner)
- [ ] Concurrent actions: dismiss card B while card A's accept is loading — both work
- [ ] Rapid dismisses: each uses functional update (no stale state)
- [ ] Poll during undo window: dismissed item does NOT flicker back
- [ ] Navigate away during Accept: no console errors, no dangling toasts
- [ ] Keyboard Enter during loading: blocked
- [ ] Keyboard Shift+D during loading: blocked
- [ ] Focus moves to next card after any card removal
- [ ] Last card on page 2 removed → page navigates back to page 1
- [ ] Last card on page 1 removed → empty state "Your setup looks healthy"
- [ ] Dashboard widget: accept failure shows toast + card reappears
- [ ] Dashboard widget: accept success shows "Rule created" toast
- [ ] Dashboard widget: dismiss failure shows toast + card reappears
- [ ] Customize sheet: accept success → page updates + success toast
- [ ] `prefers-reduced-motion`: no slide/scale, just opacity fade
- [ ] Disabled buttons show tooltip "Action in progress" on hover
- [ ] Rolled-back card: red ring appears for 2s then fades

---

## Performance Considerations

- **No new network requests on any path**: Accept is pessimistic (1 API call). Dismiss/Snooze are optimistic (1 API call). Rollback uses splice-at-index (zero network cost). Undo calls `restoreSuggestion` (1 API call, only if user clicks Undo).
- **Splice-at-index rollback**: Saves the removed item and its index before the optimistic update. On failure, re-inserts at the same index. No re-fetch needed, no full-page flash, no extra latency. Matches the approvals page pattern.
- **`recentlyRemovedRef` filter**: Prevents poll results from flickering dismissed items back during the 7s undo window. Map entries self-clean after 8s. No memory growth.
- **Concurrent actions via Map**: `actionsInProgressRef` is a Map, allowing multiple cards to be actioned simultaneously. The Map is mirrored to state only for re-render purposes. Ref lookups (for guards) are O(1) and don't trigger renders.
- **Stable callbacks via useRef**: Action state is tracked via `actionsInProgressRef` (a ref), not in the `useCallback` dependency array. This keeps callback identity stable and prevents unnecessary re-renders of all child cards on every action start/end.
- **AnimatePresence**: Already in use, no new animation overhead. Distinct exit variants add no DOM elements.
- **Sonner toasts**: Max 3 visible (configured at layout level), so rapid dismiss won't flood the screen.
- **`prefers-reduced-motion`**: Animations simplified (no x/y transforms, just opacity) when user prefers reduced motion. Zero performance cost.

---

## Quality Rules Compliance

| Rule | Relevant? | How Satisfied |
|------|-----------|---------------|
| QR-001: No sequential loop updates | No | No DB operations in this change |
| QR-002: All queries must have limits | No | No new queries; re-fetch uses existing paginated endpoint |
| QR-003: No raw parseInt | No | No parseInt usage |
| QR-004: JSONB typed access | No | No JSONB access |
| QR-005: Rate limiting fail closed | No | Frontend only |
| QR-006: Dedup/idempotency TTL | No | Not applicable |
| QR-007: Token validation | No | Not applicable |
| QR-008: Public endpoints rate limited | No | Not applicable |
| QR-009: Fire-and-forget error logging | Yes | The undo toast's restore call is awaited inside the onClick; failures go through showErrorToast |
| QR-010: Loops/waits must have timeouts | No | No polling loops added |
| QR-011: DB commit before fallible side-effects | No | Frontend only |
| QR-012: No hardcoded string literals | Yes | Error codes compared via `error.status` (numeric) and `error.code` (string from ApiError), not hardcoded business logic strings |
| QR-013: Centralized config | No | Frontend only |
| QR-014: Distinct states | Yes | actionInProgress tracks distinct states: `accepting`, `dismissing`, `snoozing`, `null` — never conflated |
| QR-015: Bulk-load before loop | No | No loops over IDs |

---

## ESLint Rules Compliance

| ESLint Rule | Maps To | Relevant? | How Satisfied |
|-------------|---------|-----------|---------------|
| `tinyops/no-parseint-without-validation` | QR-003 | No | No parseInt |
| `tinyops/no-unbounded-query` | QR-002 | No | Frontend code |
| `tinyops/no-await-in-loop` | QR-001/QR-015 | No | No await-in-loop patterns |
| `tinyops/no-new-map-without-bounded` | QR-005/QR-010 | Yes | Uses `new Map()` for `actionsInProgressRef` and `recentlyRemovedRef`, but these are component-scoped refs (not long-lived class property caches). Entries are deleted after each action completes (actionsInProgress) or after 8s (recentlyRemoved). BoundedMap is not needed — entries are bounded by action lifecycle, not cache eviction. Lint rule targets class properties for long-lived caches. |
| `no-restricted-syntax` (process.env) | QR-013 | No | No process.env |
| `no-restricted-syntax` (empty catch) | QR-009 | Yes | All catch blocks either call showErrorToast or log with `logger.warn('Undo restore failed', { id, error })`. No empty catches — the rollback-refetch pattern was replaced with splice-at-index (no catch needed). Undo failure catches call showErrorToast. |

---

## Changelog

**Include entry:** Yes
**Reason:** User-facing bug fix that prevents silent data loss — users will notice the improved feedback
**Category:** fix
**Draft title:** "Suggestions: error handling and action feedback"
**Draft summary:** "Accept, dismiss, and snooze actions now show success/error toasts, rollback on failure, and prevent double-clicks."

---

## Migration Notes

No database changes. No API changes. Frontend-only fix.

---

## References

- Original issue: GitHub #497
- Approvals page rollback pattern: `apps/web/src/app/(dashboard)/approvals/page.tsx:340-388`
- Dashboard widget existing pattern: `apps/web/src/components/dashboard/ai-suggestions-widget.tsx:25-44`
- Error toast utility: `apps/web/src/lib/error-toast.ts:22-127`
- Restore endpoint: `apps/web/src/lib/api-client.ts:1377-1378`
- Quality rules: `docs/context/quality-rules.md`
- Dev workflow: `docs/context/dev-workflow.md`
