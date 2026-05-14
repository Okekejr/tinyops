## AI Context Summary

- **Purpose**: Replace CustomizeRuleSheet inline error handling with showErrorToast, add "Upgrade" CTA for PLAN_LIMIT_EXCEEDED via direct Stripe checkout, add proactive limit visibility, and implement return-to-suggestions after upgrade
- **Use When**: Implementing issue #510 — CustomizeRuleSheet error toast integration
- **Key Components**: CustomizeRuleSheet, showErrorToast, error-toast.ts, format-error.ts, useUpgrade, usePostUpgradeReturn, BillingStatusContext, suggestions page
- **Critical Dependencies**: sonner toast system, ApiError with error codes, BillingStatusContext for plan data, useUpgrade for checkout flow, safeLocalStorage/safeSessionStorage for intent persistence
- **Common Patterns**: showErrorToast with onRetry/onUpgrade, UpgradeIntent for return-after-upgrade, useBillingStatus for usage data
- **Related Files**: `apps/web/src/components/suggestions/customize-rule-sheet.tsx`, `apps/web/src/lib/error-toast.ts`, `apps/web/src/lib/format-error.ts`, `apps/web/src/hooks/use-upgrade.ts`, `apps/web/src/hooks/use-post-upgrade-return.ts`

# CustomizeRuleSheet: Error Toast + Upgrade CTA Implementation Plan

## Skills To Be Used

- **manage-tests**: Use when implementing test files for Phase 1 and Phase 2

## Overview

The CustomizeRuleSheet is the only suggestion-related component that doesn't use `showErrorToast`. It shows a plain red `<p>` tag with the raw error message and no actionable CTA. This means free-tier users who hit plan limits get a dead-end with no upgrade path.

This plan addresses all findings from business, UX, consumer, senior, and validation reviews — nothing deferred.

## Current State Analysis

### Key Discoveries:
- **CustomizeRuleSheet** (`customize-rule-sheet.tsx:20,32`): `error` state declared at line 20; catches errors as `setError(err.message)` at line 32; displays inline `<p className="text-xs text-danger">{error}</p>` at lines 101-103
- **showErrorToast** (`error-toast.ts:56-81`): PLAN_LIMIT_EXCEEDED handler auto-fires `refreshOrgPlan()` and only offers "Refresh plan" CTA — no "Upgrade" button
- **error-toast.ts:82-90**: The 402 handler has an "Upgrade" button, but the code-based `PLAN_LIMIT_EXCEEDED` check (line 56) fires FIRST, so the 402 branch is unreachable for plan limit errors
- **Suggestions page** (`suggestions/page.tsx:70-74,110-118`): Reads `window.location.hash.slice(1)` on mount, stores in `scrollTargetRef`, then scrolls to element by `document.getElementById(scrollTargetRef.current)` when data loads. `highlighted` prop compares `scrollTargetRef.current === suggestion.id`
- **FullSuggestionCard** (`full-suggestion-card.tsx:59`): Sets `id={suggestion.id}` (raw UUID, no prefix)
- **useUpgrade** (`use-upgrade.ts:10-14`): UpgradeIntent supports actions: `'create-rule' | 'connect-repo' | 'add-integration' | 'add-member'` with `returnPath` and optional `context?: Record<string, string>`; `writeUpgradeIntent` (lines 16-23) handles storage via `safeLocalStorage`/`safeSessionStorage`
- **BillingStatusContext** (`billing-status-context.tsx:26-31`): Polls every 5 min, exposes `useBillingStatus()` with `billingStatus`, `loading`, `refresh()`, and `isStale`
- **PlanLimitBanner** (`plan-limit-banner.tsx:14,31`): Uses `limit > 0` guard before computing percentage; shows warning at 80% usage
- **CSS tokens**: `--warning` exists as a color variable. There is NO `text-warning-foreground` token — must use `text-content-secondary` for warning text
- **animate-shake**: Already exists in `globals.css:398-416` with `prefers-reduced-motion` fallback (uses outline instead of motion). Used in policies page.

## What We're NOT Doing

- Changing the Sheet component itself (stays open on error, preserves user work)
- Changing the backend PLAN_LIMIT_EXCEEDED throw logic
- Adding URL-serialized sheet state (too complex for the value — accepted limitation)
- Changing how the main suggestions page handles errors (already correct)
- Adding full UpgradePromptCard inside the sheet (overkill for this context)
- Making Phase 1 independently shippable without Phase 2 (a dismissed toast without in-sheet fallback creates a dead end)

## Implementation Approach

Three phases, shipped together as one PR (Phase 1 depends on Phase 2 for toast-dismissed recovery):
1. **Core fix**: Add `onUpgrade` callback to `showErrorToast`, wire CustomizeRuleSheet to use `showErrorToast` with direct Stripe checkout via `useUpgrade`
2. **Proactive visibility**: Add usage badge in the sheet with proper visual weight, accessibility, direct-to-Stripe upgrade button, and billing refresh on error
3. **Return-to-suggestions**: After upgrading, route user back to `/suggestions` with suggestion scrolled-to and highlighted via URL hash

---

## Phase 1: Core Error Toast Integration + Upgrade CTA

### Overview
Add an `onUpgrade` callback to `ErrorToastOptions` so components can pass a hook-powered upgrade handler. Replace CustomizeRuleSheet's inline error with showErrorToast, using `useUpgrade` for direct-to-Stripe checkout (single click). Keep auto-refresh in the fallback branch for existing callers that don't provide `onUpgrade`.

### Implementation:

#### 1. Add `onUpgrade` to ErrorToastOptions and use it in PLAN_LIMIT handler
**File**: `apps/web/src/lib/error-toast.ts`
**Changes**: Add optional `onUpgrade` callback. When `PLAN_LIMIT_EXCEEDED` fires with an `onUpgrade` callback, use it as the action. Otherwise preserve existing auto-refresh + "Refresh plan" behavior for backward compatibility with other callers.

```typescript
interface ErrorToastOptions {
  onRetry?: () => void;
  onUpgrade?: () => void;
}
```

Replace the PLAN_LIMIT_EXCEEDED handler (lines 56-81) with:
```typescript
} else if (code === 'PLAN_LIMIT_EXCEEDED') {
    if (options?.onUpgrade) {
      action = { label: 'Upgrade', onClick: options.onUpgrade };
    } else {
      // Backward-compatible: auto-refresh for callers without onUpgrade (e.g., suggestions page)
      apiClient.refreshOrgPlan()
        .then(() => {
          toast.success('Plan data refreshed. Please try your action again.', {
            id: 'plan-refreshed',
            duration: 5000,
          });
        })
        .catch((err) => {
          logger.error('Failed to auto-refresh org plan', { err });
        });
      action = {
        label: 'Upgrade',
        onClick: () => { window.location.href = '/settings?tab=billing'; },
      };
    }
```

**Rationale**:
- `onUpgrade` lets the calling component pass a hook-powered handler (e.g., `useUpgrade().upgrade(...)`) which goes directly to Stripe checkout — single click, not two clicks. Matches Linear/Vercel patterns.
- The `else` branch preserves existing auto-refresh behavior for all current callers (suggestions page `handleAccept`, rules page, etc.). Note: the CTA label changes from "Refresh plan" to "Upgrade" in the else branch — this is an intentional improvement (users need to upgrade, not just refresh stale data). Existing callers are not broken, just improved.
- `onRetry` is not consumed for PLAN_LIMIT errors (the `onUpgrade`/fallback branches both set `action` before the `onRetry` else-if at line 112). This is intentional: retrying a plan-limit error without upgrading is futile. For non-PLAN_LIMIT errors (network, generic), `onRetry` is used normally via the fallback chain.
- **Double-fire guard**: `handleSubmit` includes `if (loading) return;` at the top to prevent duplicate API calls if the toast's "Retry" button is clicked while a request is already in flight.

#### 2. Replace CustomizeRuleSheet inline error with showErrorToast + in-context feedback
**File**: `apps/web/src/components/suggestions/customize-rule-sheet.tsx`
**Changes**: Remove local `error` state. Import `showErrorToast`, `useUpgrade`, `useBillingStatus`, and `ApiError`. Call `showErrorToast` with `onRetry` and `onUpgrade`. Add button shake animation on error for in-context visual feedback. Add visually-hidden screen-reader announcement for errors.

New imports:
```typescript
import { useState } from 'react';
import { AlertTriangle, Lightbulb } from 'lucide-react';
import Link from 'next/link';
import { Sheet } from '@/components/ui/sheet';
import { apiClient, ApiError } from '@/lib/api-client';
import { showErrorToast } from '@/lib/error-toast';
import { useBillingStatus } from '@/contexts/billing-status-context';
import { useUpgrade } from '@/hooks/use-upgrade';
import type { AISuggestion } from '@tinyops/shared';
```

New state and hooks (replacing old `error` state):
```typescript
export function CustomizeRuleSheet({ suggestion, open, onClose, onAccepted }: Props) {
  const config = suggestion.suggestedRule;
  const [name, setName] = useState(config?.name ?? '');
  const [loading, setLoading] = useState(false);
  const [shakeError, setShakeError] = useState(false);
  const [srAnnouncement, setSrAnnouncement] = useState('');

  const { upgrade } = useUpgrade();
  const { billingStatus, refresh, isStale } = useBillingStatus();

  const rulesUsage = billingStatus?.usage?.rules;
  const nearLimit = rulesUsage && rulesUsage.limit > 0 && rulesUsage.used / rulesUsage.limit >= 0.8;
  const atLimit = rulesUsage && rulesUsage.limit > 0 && rulesUsage.used >= rulesUsage.limit;

  const handleUpgrade = () => {
    upgrade('pro', 'monthly', {
      action: 'create-rule',
      returnPath: `/suggestions#${suggestion.id}`,
    });
  };

  const handleSubmit = async () => {
    if (loading) return;
    setLoading(true);
    setSrAnnouncement('');
    try {
      const result = await apiClient.acceptSuggestion(suggestion.id);
      if ('ruleId' in result) {
        onAccepted(result.ruleId);
        onClose();
      }
    } catch (err) {
      setShakeError(true);
      setTimeout(() => setShakeError(false), 300);
      setSrAnnouncement('An error occurred. Check the notification for details.');

      showErrorToast(err, {
        onRetry: handleSubmit,
        onUpgrade: handleUpgrade,
      });

      if (err instanceof ApiError && err.code === 'PLAN_LIMIT_EXCEEDED' && isStale) {
        refresh();
      }
    } finally {
      setLoading(false);
    }
  };
  // ...
}
```

Visually-hidden screen-reader announcement (placed near the button):
```tsx
<span role="alert" className="sr-only">{srAnnouncement}</span>
```

Button JSX (with shake animation and at-limit disabled state):
```tsx
<button
  onClick={atLimit ? handleUpgrade : handleSubmit}
  disabled={loading || !name.trim()}
  aria-disabled={!!atLimit}
  aria-describedby={atLimit ? 'rule-limit-notice' : undefined}
  className={`rounded-lg bg-accent px-4 py-2 text-xs font-medium text-white hover:bg-accent/90 disabled:opacity-50 ${
    shakeError ? 'animate-shake' : ''
  }`}
>
  {loading ? 'Creating...' : atLimit ? 'Upgrade to create' : 'Create in observe mode'}
</button>
```

Remove the old inline error display entirely:
```tsx
// DELETE: {error && (<p className="text-xs text-danger">{error}</p>)}
```

**Key design decisions**:
- **Button at-limit behavior**: Instead of disabling the button (which creates a dead end), the button transforms into an "Upgrade to create" CTA that calls `handleUpgrade` directly. This gives at-limit users the single-click Stripe path from BOTH the badge AND the button — no dead end, consistent with the toast's upgrade action.
- **`disabled` only for `loading` and empty name**: The button is never disabled due to plan limits. `aria-disabled` is set for screen readers to indicate the action changed, but the button remains clickable.
- **`handleUpgrade` extracted**: Reused by both the button (when at-limit) and the toast's `onUpgrade` callback. Single source of truth for the upgrade intent.
- **`returnPath: '/suggestions#${suggestion.id}'`**: Uses the raw suggestion UUID as hash fragment (no prefix). This matches: (1) the existing hash reader at `page.tsx:71` which does `window.location.hash.slice(1)`, (2) `FullSuggestionCard` element `id={suggestion.id}`, and (3) the `highlighted` prop comparison `scrollTargetRef.current === suggestion.id`.
- **Shake timeout matches CSS duration**: 300ms timeout aligns with the `animation: shake 0.3s` in globals.css (already exists at line 398-416, including `prefers-reduced-motion` fallback).
- **`srAnnouncement` with `role="alert"`**: Bridges the spatial gap for screen-reader users between the button they pressed and the toast that appeared elsewhere. Cleared on next submit attempt to allow re-announcement.
- **`useUpgrade().upgrade()` handles intent storage**: Calls `writeUpgradeIntent` internally (typed, safeLocalStorage/safeSessionStorage). No manual JSON or raw storage access.

#### 3. No CSS changes needed
The `animate-shake` keyframe and class already exist in `apps/web/src/app/globals.css:398-416` with a `prefers-reduced-motion` media query fallback. Used by the policies page.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- **showErrorToast PLAN_LIMIT with onUpgrade**: Verify `action.label` is "Upgrade" and `action.onClick` calls the provided `onUpgrade` callback
- **showErrorToast PLAN_LIMIT without onUpgrade (backward compat)**: Verify `apiClient.refreshOrgPlan()` is still called AND `action.label` is "Upgrade" with billing navigation
- **CustomizeRuleSheet handleSubmit error**: Verify `showErrorToast` is called with both `onRetry` and `onUpgrade` callbacks
- **CustomizeRuleSheet handleSubmit success**: Verify `onAccepted` and `onClose` called
- **Button at-limit calls handleUpgrade**: When `atLimit` is true, clicking button calls `upgrade('pro', 'monthly', {...})`
- **Button not-at-limit calls handleSubmit**: When `atLimit` is false, clicking button fires API call
- **Shake state**: Verify `shakeError` set to true on error and reset after 300ms
- **SR announcement**: Verify `srAnnouncement` set on error and cleared on next submit

#### Integration Tests:
- **PLAN_LIMIT flow**: Simulate PLAN_LIMIT_EXCEEDED from acceptSuggestion → verify toast appears with "Upgrade" action → verify clicking calls `upgrade('pro', 'monthly', {...})`
- **Network error flow**: Simulate network error → verify toast with "Retry" action → clicking retry re-fires handleSubmit
- **Billing refresh on stale**: Simulate PLAN_LIMIT error with `isStale=true` → verify `refresh()` is called

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/web typecheck` passes
- [ ] `pnpm --filter @tinyops/web lint` passes
- [ ] All unit and integration tests passing

#### Manual Verification:
- [ ] Open CustomizeRuleSheet, disconnect network, click "Create in observe mode" — button shakes, toast appears with "Retry"
- [ ] With a free account at 5/5 rules, button shows "Upgrade to create" — clicking it redirects directly to Stripe checkout
- [ ] If submit is somehow triggered at 5/5 (stale billing data), toast shows "Rules limit reached — 5/5 used. Upgrade for more." with "Upgrade" button going to Stripe
- [ ] Sheet remains open with user's name edit preserved after any error
- [ ] No inline red error text appears (removed)
- [ ] Toast renders above the sheet (sonner z-index > dialog z-index)
- [ ] Screen reader announces "An error occurred. Check the notification for details." on error

---

## Phase 2: Proactive Limit Visibility in Sheet

### Overview
Show a usage badge in the CustomizeRuleSheet with proper visual weight, positioning, accessibility, and mobile handling. Badge is positioned immediately above the action buttons (the last thing the user sees before clicking "Create") so it cannot be missed. Badge includes a direct-to-Stripe "Upgrade" button (not a Link to billing) for consistency with the single-click upgrade path.

### Implementation:

#### 1. Add usage badge to CustomizeRuleSheet
**File**: `apps/web/src/components/suggestions/customize-rule-sheet.tsx`
**Changes**: Add usage badge above the action buttons (before the `border-t` footer), with icon, proper sizing, accessibility attributes, and direct-to-Stripe upgrade button.

Badge JSX (positioned directly above the button footer, AFTER the rule config sections):
```tsx
{nearLimit && rulesUsage && (
  <div
    id="rule-limit-notice"
    role="status"
    className={`flex items-center gap-2 flex-wrap rounded-lg px-4 py-2.5 text-sm ${
      atLimit
        ? 'bg-danger/5 border border-danger/20 text-danger'
        : 'bg-warning/5 border border-warning/20 text-content-secondary'
    }`}
  >
    <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
    <span className="flex-1">
      {rulesUsage.used}/{rulesUsage.limit} rules used.
      {!atLimit && ' Creating this rule will use 1 slot.'}
    </span>
    {atLimit && (
      <button
        type="button"
        onClick={handleUpgrade}
        className="ml-auto text-xs font-medium text-accent hover:underline"
        aria-label="Upgrade your plan to create more rules"
      >
        Upgrade
      </button>
    )}
  </div>
)}
```

**Key design decisions**:
- **`text-content-secondary`** for warning state (not `text-warning-foreground` which doesn't exist as a CSS token). This matches `PlanLimitBanner`'s approach.
- **`text-danger`** for at-limit state — clear severity escalation.
- **`<button>` with `onClick={handleUpgrade}`** instead of `<Link>` to `/settings?tab=billing`. This gives the at-limit badge the SAME single-click Stripe checkout path as the toast "Upgrade" button and the transformed submit button. All three upgrade touch-points use the same handler — no 2-click path anywhere.
- **`ml-auto`**: Pushes the Upgrade button to the right on wider screens; wraps naturally on narrow screens due to `flex-wrap`.
- **`id="rule-limit-notice"`**: Linked via `aria-describedby` from the submit button (when `atLimit`), making screen readers explain WHY the action changed.
- **`role="status"`**: Live region so screen readers announce when it appears.
- **`flex-wrap`**: Prevents squeeze on mobile viewports where sheet goes full-width.
- **`text-sm` + icon**: Matches `PlanLimitBanner` proportions for visual weight — not dismissible tiny text.
- **"Creating this rule will use 1 slot"**: Clarifies for first-timers that this action counts toward their limit.

#### 2. Handle billingStatus loading state
When `billingStatus` is null (still loading), `rulesUsage` is undefined, `nearLimit` and `atLimit` are both falsy. The button shows "Create in observe mode" and remains clickable. If the API is slow and billing data hasn't loaded when the user clicks:
- If they are at limit: the API returns PLAN_LIMIT_EXCEEDED, the toast fires, AND `refresh()` is called (Phase 1 catch block) which populates the badge for subsequent attempts. The badge then appears, and the button transforms to "Upgrade to create".
- If they are not at limit: success as normal.

This is acceptable — the badge is a proactive optimization, not a gate. The error flow (Phase 1) is the safety net.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- **Usage badge renders at 80%+**: `used=4, limit=5` → badge visible with warning styling
- **Usage badge renders at 100%**: `used=5, limit=5` → badge visible with danger styling + "Upgrade" button
- **Usage badge hidden below 80%**: `used=2, limit=5` → no badge
- **Usage badge hidden when limit is 0**: `used=0, limit=0` → no badge (unlimited plan guard)
- **Button text at limit**: `used=5, limit=5` → button says "Upgrade to create"
- **Button text not at limit**: `used=4, limit=5` → button says "Create in observe mode"
- **Badge Upgrade button calls handleUpgrade**: Clicking badge button calls `upgrade('pro', 'monthly', {...})`
- **aria-describedby links button to badge**: When at limit, button has `aria-describedby="rule-limit-notice"`
- **"Creating this rule will use 1 slot" copy**: Visible when near-limit but not at-limit
- **Badge uses text-content-secondary for warning**: Not text-warning-foreground

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/web typecheck` passes
- [ ] `pnpm --filter @tinyops/web lint` passes
- [ ] Unit tests for usage badge logic pass

#### Manual Verification:
- [ ] With 4/5 rules used: sheet shows "4/5 rules used. Creating this rule will use 1 slot." with AlertTriangle icon, positioned above action buttons
- [ ] With 5/5 rules used: sheet shows "5/5 rules used." in danger style + "Upgrade" button + submit button says "Upgrade to create"
- [ ] With 2/5 rules used: no badge shown, button says "Create in observe mode"
- [ ] Badge "Upgrade" button triggers direct Stripe checkout (same as submit button when at-limit)
- [ ] On mobile viewport (320px): badge wraps gracefully, Upgrade button on new line
- [ ] Screen reader: announces badge content via role="status", button has aria-describedby when at limit

---

## Phase 3: Return-to-Suggestions After Upgrade

### Overview
When a user upgrades from the PLAN_LIMIT_EXCEEDED context, `useUpgrade` handles the full return flow. The `returnPath` includes the suggestion ID as a URL hash fragment (`/suggestions#<uuid>`). After Stripe checkout, `usePostUpgradeReturn` routes back to this URL. The suggestions page's existing hash-reading logic (line 70-74) picks up the ID, stores it in `scrollTargetRef`, and the scroll-to effect (lines 110-118) scrolls to and highlights the original suggestion when data loads.

### Implementation:

#### 1. No changes needed in error-toast.ts or use-upgrade.ts
The `onUpgrade` callback from Phase 1 calls:
```typescript
upgrade('pro', 'monthly', {
  action: 'create-rule',
  returnPath: `/suggestions#${suggestion.id}`,
})
```

This flows through the existing infrastructure:
1. `useUpgrade().upgrade()` calls `writeUpgradeIntent({ action: 'create-rule', returnPath: '/suggestions#<uuid>' })` — stores in safeLocalStorage/safeSessionStorage with 2-hour expiry
2. Constructs Stripe success URL: `/settings?tab=billing&status=success&returnTo=%2Fsuggestions%23<uuid>`
3. Redirects to Stripe checkout
4. After payment, Stripe redirects to the success URL
5. `usePostUpgradeReturn` detects `status=success`, reads `returnTo` from search params: `searchParams.get('returnTo')` returns the decoded value `/suggestions#<uuid>` (URLSearchParams auto-decodes)
6. Validates path starts with `/` and not `//` (passes)
7. Calls `router.push('/suggestions#<uuid>')` — Next.js App Router preserves hash fragments in client-side navigation

#### 2. Existing suggestions page hash logic handles the scroll
**File**: `apps/web/src/app/(dashboard)/suggestions/page.tsx` — **no code changes needed**

The existing code at lines 70-74:
```typescript
useEffect(() => {
  const hash = window.location.hash.slice(1); // removes '#', yields raw UUID
  if (hash) scrollTargetRef.current = hash;
  safeLocalStorage.setItem('suggestions_last_visited', Date.now().toString());
}, []);
```

Then at lines 110-118:
```typescript
useEffect(() => {
  if (scrollTargetRef.current && data?.data.length) {
    const el = document.getElementById(scrollTargetRef.current);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      scrollTargetRef.current = null;
    }
  }
}, [data]);
```

This works because:
- Hash `#<uuid>` → `.slice(1)` → raw UUID → `scrollTargetRef.current = uuid`
- `FullSuggestionCard` renders `id={suggestion.id}` (raw UUID) — matches
- `highlighted={scrollTargetRef.current === suggestion.id}` — matches
- When `data` loads, `document.getElementById(uuid)` finds the card, scrolls to it
- `scrollTargetRef.current = null` clears after scroll (highlight is transient — one render cycle)

#### 3. Handle abandoned checkout
No code change needed. `UpgradeIntent` has a built-in 2-hour expiry. `usePostUpgradeReturn` only fires when `status=success` is in URL params (line 25 of `use-post-upgrade-return.ts`). Abandoned checkouts leave harmless expired intents.

#### 4. Handle pagination edge case
If the target suggestion is on page 2+ (not in the initial 20-item fetch), `document.getElementById` returns null and `scrollTargetRef.current` is never cleared. On subsequent data changes (e.g., if the user clicks "Load more"), the scroll-to effect re-fires and may find the element. This is acceptable graceful degradation — the suggestion is highlighted when it becomes visible. For the common case (first page), scroll works immediately.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- **Upgrade intent returnPath format**: Verify `upgrade()` is called with `returnPath: '/suggestions#<uuid>'` (raw UUID, no "suggestion-" prefix)
- **Existing hash reader**: Verify suggestions page reads `window.location.hash.slice(1)` and stores raw UUID in scrollTargetRef (existing test — no change needed)

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/web typecheck` passes
- [ ] `pnpm --filter @tinyops/web lint` passes

#### Manual Verification:
- [ ] Hit plan limit in CustomizeRuleSheet → click "Upgrade" (button or toast) → complete Stripe checkout → verify redirect back to `/suggestions#<uuid>` → suggestion is scrolled-to and highlighted
- [ ] Verify BillingStatusContext refreshes on page return (tab visibility change triggers refresh)
- [ ] Click "Customize and create" again after upgrade — rule creation succeeds
- [ ] Abandon checkout (close Stripe tab) → return to suggestions manually → no side effects
- [ ] If suggestion is on page 2: return to suggestions, click "Load more" — suggestion scrolls into view when loaded

---

## Design Decisions Log

| Decision | Rationale |
|----------|-----------|
| `onUpgrade` callback in ErrorToastOptions | `showErrorToast` is a utility function, not a React component — it cannot use hooks. Passing the upgrade handler from the component preserves hook semantics while keeping the utility flexible. |
| Direct Stripe checkout from all upgrade touch-points | Single click to upgrade everywhere (toast, badge button, submit button at-limit). No 2-click billing-page detour. Matches Linear/Vercel patterns. |
| Backward-compat: keep auto-refresh in else branch | Existing callers (suggestions page `handleAccept`, rules page) don't pass `onUpgrade`. They keep their current auto-refresh + "Upgrade" navigation behavior. No regression. |
| `onRetry` not consumed for PLAN_LIMIT | In the if/else chain, PLAN_LIMIT sets `action` before the `onRetry` else-if. Intentional: retrying without upgrading is futile. `onRetry` still fires for network/generic errors. Both are legitimately passed from the same catch block. |
| Phase 1 NOT independently shippable | Without Phase 2's in-sheet badge/button, dismissing the toast leaves zero recovery path. Both phases must ship together. |
| Badge positioned above action buttons | User reads top-to-bottom, invests time reviewing config. Badge is the last thing seen before the CTA — prevents wasted effort. |
| Button transforms at-limit (not disabled) | A disabled button with no actionable path is a dead end. Transforming it to "Upgrade to create" gives the user a clear next step. The button remains clickable — it just does something different. |
| Hash fragment = raw UUID (no prefix) | Matches existing infrastructure: `page.tsx:71` reads `hash.slice(1)`, `FullSuggestionCard` id is raw UUID, `highlighted` prop compares raw UUID. Adding a prefix would break all three. |
| `writeUpgradeIntent` reused via useUpgrade | Single source of truth. Uses `safeLocalStorage`/`safeSessionStorage`. Type-safe via `UpgradeIntent` interface. No raw JSON or manual storage access. |
| No new CSS needed | `animate-shake` already exists in globals.css:398-416 with `prefers-reduced-motion` fallback. |
| `text-content-secondary` for warning badge text | `text-warning-foreground` doesn't exist as a CSS token. `text-content-secondary` matches `PlanLimitBanner` pattern. |
| Success confirmation is toast-only | Existing behavior: sheet closes, parent fires "Rule created in observe mode" toast with "View" link. Adequate — no change. |
| Pagination edge case: graceful degradation | If suggestion is on page 2+, scroll-to retries on subsequent data fetches. Most users hit this flow from page 1. |

---

## Testing Strategy

Tests are integrated into each phase above (TDD approach). Summary:

- **Phase 1**: Unit tests for showErrorToast (onUpgrade callback, fallback backward compat), CustomizeRuleSheet error/success flows, button behavior at-limit vs not-at-limit, shake timing, SR announcement
- **Phase 2**: Unit tests for usage badge rendering (threshold, styling, limit > 0 guard, loading state, copy, accessibility, button handler)
- **Phase 3**: Unit test for returnPath format (raw UUID hash)

Use the `manage-tests` skill (planning mode) when specifying tests for each phase.

## Performance Considerations

- **No new API calls**: Phase 2 uses `useBillingStatus()` which is already polling every 5 min globally — no additional network requests
- **Conditional refresh**: `refresh()` only called when `isStale` is true AND a PLAN_LIMIT error occurs — not on every error
- **No module-level mutable state in error-toast.ts**: Removed the staleness variable; backward-compat branch still calls `refreshOrgPlan()` but this is existing behavior
- **useBillingStatus re-render cost**: Minimal. BillingStatusContext only updates on 5-min poll or visibility change. CustomizeRuleSheet is short-lived (mounted while user is customizing). At most 1 re-render per 5 minutes.
- **No new CSS/JS bundle additions**: animate-shake already exists; no new dependencies

## Quality Rules Compliance (REQUIRED)

| Rule | Relevant? | How Satisfied |
|------|-----------|---------------|
| QR-001: No sequential loop updates | No | No loops or DB operations in this frontend change |
| QR-002: All queries must have limits | No | No queries added |
| QR-003: No raw parseInt | No | No parseInt usage |
| QR-004: JSONB typed access | No | No JSONB access |
| QR-005: Rate limiting fail-closed | No | No rate limiting logic |
| QR-006: Dedup/idempotency TTL | No | No dedup mechanisms |
| QR-007: Token validation | No | No token handling |
| QR-008: Public endpoints rate limited | No | No endpoints added |
| QR-009: Fire-and-forget error logging | Yes | The backward-compat `refreshOrgPlan()` in error-toast's else branch has `.catch(err => logger.error(...))` — compliant. Component-side `refresh()` is hook-managed. |
| QR-010: Loops/waits must have timeouts | No | No loops or waits |
| QR-011: DB commit before side-effects | No | No DB operations |
| QR-012: No hardcoded enum strings | No | No enum comparisons added |
| QR-013: Centralized config | No | No env var access |
| QR-014: Distinct statuses | No | No status fields added |
| QR-015: Bulk-load before loop | No | No loops with data fetching |

## ESLint Rules Compliance (REQUIRED)

| ESLint Rule | Maps To | Status |
|-------------|---------|--------|
| `tinyops/no-parseint-without-validation` | QR-003 | N/A — no parseInt |
| `tinyops/no-unbounded-query` | QR-002 | N/A — no DB queries |
| `tinyops/no-await-in-loop` | QR-001/QR-015 | N/A — no await in loops |
| `tinyops/no-new-map-without-bounded` | QR-005/QR-010 | N/A — no Map usage |
| `no-restricted-syntax` (process.env) | QR-013 | N/A — no env access |
| `no-restricted-syntax` (empty catch) | QR-009 | N/A — no empty catch blocks in final implementation (Phase 3 uses existing page logic with no new catch) |

## Changelog

**Include entry:** No
**Reason:** This is an internal UX consistency fix that improves the upgrade funnel, but is not a new user-facing feature. The behavior change (better error messages + direct checkout) is incremental polish, not a changelog-worthy announcement.

## References

- Original ticket: GitHub issue #510
- Parent issue: GitHub issue #497
- Error toast system: `apps/web/src/lib/error-toast.ts`
- Format error codes: `apps/web/src/lib/format-error.ts`
- Suggestions page (gold standard): `apps/web/src/app/(dashboard)/suggestions/page.tsx`
- Upgrade hook: `apps/web/src/hooks/use-upgrade.ts`
- Post-upgrade return: `apps/web/src/hooks/use-post-upgrade-return.ts`
- Billing context: `apps/web/src/contexts/billing-status-context.tsx`
- Plan limit banner (pattern reference): `apps/web/src/components/dashboard/plan-limit-banner.tsx`
- Safe storage utilities: `apps/web/src/lib/safe-storage.ts`
- Shake animation: `apps/web/src/app/globals.css:398-416`
- FullSuggestionCard element ID: `apps/web/src/components/suggestions/full-suggestion-card.tsx:59`

## Follow-Up Items (Out of Scope)

These are pre-existing issues discovered during audit that should be tracked separately:

1. **`usePostUpgradeReturn` path validation**: Line 46 uses inline validation (`startsWith('/') && !startsWith('//')`) which is less thorough than the exported `isInternalPath()` function (also checks for backslash `\` and embedded `://`). Consider replacing with `isInternalPath(targetPath)` in a follow-up PR for defense-in-depth.

2. **Toast copy improvement**: The `formatError` handler for PLAN_LIMIT_EXCEEDED shows "Upgrade for more" but doesn't show what "more" means (next plan's limit). Adding `nextPlanLimit` to the backend error details would enable copy like "Pro gives you 25 rules."
