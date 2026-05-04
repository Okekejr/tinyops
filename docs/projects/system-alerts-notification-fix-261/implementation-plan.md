## AI Context Summary

- **Purpose**: Fix missing `system_alerts` category in notification preferences, quiet hours exemptions, and all frontend surfaces
- **Use When**: Implementing issue #261 — system_alerts category gap across backend constants, frontend settings, unsubscribe page, notification filters, and keyboard shortcuts
- **Key Components**: notification constants, notification settings tab, unsubscribe page (labels + query param feedback), notifications page, notification center, keyboard shortcuts hook, notification service test
- **Critical Dependencies**: `DEFAULT_PREFERENCES` in constants.ts is the single source of truth for category validation across the entire notification system
- **Common Patterns**: Category lists are duplicated across 6 files (1 backend, 5 frontend) — all must be updated in sync
- **Related Files**: `apps/api/src/modules/notifications/constants.ts`, `apps/web/src/components/settings/notifications-tab.tsx`, `apps/web/src/app/unsubscribe/[token]/page.tsx`, `apps/web/src/app/(dashboard)/notifications/page.tsx`, `apps/web/src/components/notifications/notification-center.tsx`, `apps/web/src/hooks/use-notification-shortcuts.ts`, `apps/api/src/modules/notifications/notifications.service.test.ts`, `packages/email/src/components/layout.tsx` (reference only)

# Fix system_alerts Notification Category (Issue #261)

## Skills To Be Used

- **manage-tests**: Use in Phase 1 for updating notification service test assertions

## Overview

The `system_alerts` notification category is actively used by the system alert pipeline (`notification-trigger.processor.ts:178`, `recipient-resolver.ts:98`, `system-alert.listener.ts:29-60`) but was never added to `DEFAULT_PREFERENCES` or `QUIET_HOURS_EXEMPT_CATEGORIES` in `constants.ts`. This causes three user-facing breakages:

1. Users cannot control system_alerts preferences (category invisible in settings)
2. Email unsubscribe/frequency links return `unknown_category` errors
3. Critical infrastructure alerts are delayed by quiet hours instead of bypassing them

## Current State Analysis

### Key Discoveries:

- `constants.ts:1` — `MANDATORY_CATEGORIES = ['billing']` (system_alerts not mandatory)
- `constants.ts:3` — `QUIET_HOURS_EXEMPT_CATEGORIES = ['billing', 'security', 'rule_alerts']` (system_alerts missing)
- `constants.ts:5-19` — `DEFAULT_PREFERENCES` has 10 categories, system_alerts absent
- `notification-trigger.processor.ts:178` — sends notifications with `category: 'system_alerts'`
- `recipient-resolver.ts:98` — has a `case 'system_alerts':` returning owner + admins
- `unsubscribe.controller.ts:105` — validates `category in DEFAULT_PREFERENCES`, rejects system_alerts
- `notifications.controller.ts:144,173` — validates `Object.hasOwn(DEFAULT_PREFERENCES, category)`, rejects system_alerts
- `notifications.service.ts:333` — `getAllPreferences()` iterates `Object.entries(DEFAULT_PREFERENCES)`, skips system_alerts
- `notifications.service.ts:470` — `computeQuietHoursDelay()` checks `QUIET_HOURS_EXEMPT_CATEGORIES`, delays system_alerts
- `notifications.service.test.ts:258` — asserts `result.length toBe(10)`
- Category labels are duplicated across 5 frontend files (all missing system_alerts):
  - `notifications-tab.tsx:21-32` (CATEGORY_LABELS) and `:46-57` (CATEGORY_DESCRIPTIONS)
  - `unsubscribe/[token]/page.tsx:19-30` (CATEGORY_LABELS)
  - `(dashboard)/notifications/page.tsx:31-43` (CATEGORIES filter array)
  - `notification-center.tsx:20-32` (CATEGORY_FILTERS)
  - `use-notification-shortcuts.ts:8-19` (CATEGORY_LABELS for toast messages)
- Quiet hours exempt badge list hardcoded at `notifications-tab.tsx:593-606` (3 categories)
- Frontend quiet hours state also hardcodes exceptions at `notifications-tab.tsx:103,148`

## What We're NOT Doing

- **Category grouping into Critical/Operations/Informational tiers** — UX improvement suggested in reviews but out of scope for this bug fix. Can be tracked as a separate enhancement.
- **Smart silence indicators (moon/lightning bolt icons)** — UX enhancement, not part of this bug fix.
- **Making system_alerts mandatory** — System alerts should be controllable by users. The quiet hours exemption ensures timely delivery; users can still choose frequency. `MANDATORY_CATEGORIES` stays as `['billing']`.
- **Dynamic exempt list from API** — Would prevent frontend/backend desync but is a separate architectural improvement. Currently the frontend exceptions arrays (lines 103, 148 in `notifications-tab.tsx`) and the backend `QUIET_HOURS_EXEMPT_CATEGORIES` must be kept in sync manually on deploy.
- **Refactoring the duplicated category lists** — 6 files have independent category lists. Consolidating is desirable but orthogonal to this fix.
- **Wiring `frequencyOptions` through email templates** — The Layout component (`packages/email/src/components/layout.tsx:108-127`) supports rendering "Immediate / Daily / Never" footer quick-links, but NO email template currently passes `frequencyOptions` through to Layout. This is a pre-existing gap affecting ALL categories, not specific to system_alerts. Should be tracked as a separate issue.
- **Making system alert email CTA dynamic** — Currently `system-alert.tsx` hardcodes "View PR Health" CTA and the `/dashboard/pr-health` action URL. This is correct today since only PR Health triggers system alerts, but should be made dynamic when additional alert types are added.
- **Adding descriptions to the unsubscribe page** — The unsubscribe page shows category labels but no descriptions for any category. This is a pre-existing gap across all categories.
- **Mobile filter bar overflow improvements** — Adding a 12th filter tab worsens existing horizontal scroll on mobile. Both the notifications page (flex-wrap) and notification center (overflow-x-auto) handle this architecturally, but gradient fade indicators or a mobile dropdown collapse would improve discoverability. Separate enhancement.

## Implementation Approach

Two-phase fix touching 8 files. All changes are additive (adding an entry to existing lists/maps). No migrations, no API changes, no breaking changes. Deploy backend and frontend together to avoid any window of desync.

**Label consistency rule:** Use `"System Alerts"` as the full label everywhere except in the notification center dropdown where all labels use short forms (e.g., "Team", "Cost", "Deploys") — there use `"System"` to match the existing pattern.

---

## Phase 1: Add system_alerts to All Category Lists

### Overview
Add the `system_alerts` category to every location where notification categories are defined or displayed, fix the quiet hours exemption, and update the test assertion.

### Implementation:

#### 1. Backend Constants
**File**: `apps/api/src/modules/notifications/constants.ts`
**Changes**: Add system_alerts to `QUIET_HOURS_EXEMPT_CATEGORIES` and `DEFAULT_PREFERENCES`

```typescript
// Line 3: Add 'system_alerts' to the array
export const QUIET_HOURS_EXEMPT_CATEGORIES = ['billing', 'security', 'rule_alerts', 'system_alerts'];

// Lines 5-19: Add system_alerts entry to DEFAULT_PREFERENCES after security (line 9).
// Placement matters: getAllPreferences() iterates Object.entries() and the API returns
// categories in this order. Grouping system_alerts near security reflects its criticality.
  security: { emailEnabled: true, emailFrequency: 'immediate' },
  system_alerts: { emailEnabled: true, emailFrequency: 'immediate' },
  billing: { emailEnabled: true, emailFrequency: 'immediate' },
```

**Verified compatible (no changes needed):** `digest.processor.ts` imports `DEFAULT_PREFERENCES` (line 16) and uses it at line 181 for frequency fallback, but `DIGEST_CATEGORIES` (lines 20-25) is a hardcoded allowlist of `['pr_health', 'rule_alerts', 'policy_violations', 'integration_issues']`. System alerts will never appear in digest queries regardless of `DEFAULT_PREFERENCES` — no duplicate email risk.

This single change fixes:
- `unsubscribe.controller.ts:105` — category validation now passes
- `notifications.controller.ts:144,173` — mark-read and update-preference now accept system_alerts
- `notifications.service.ts:333` — `getAllPreferences()` now includes system_alerts
- `notifications.service.ts:470` — `computeQuietHoursDelay()` now returns undefined (no delay) for system_alerts

#### 2. Notification Settings Tab — Labels & Descriptions
**File**: `apps/web/src/components/settings/notifications-tab.tsx`
**Changes**: Add system_alerts to `CATEGORY_LABELS` (line 21-32), `CATEGORY_DESCRIPTIONS` (line 46-57), and `NEEDS_DESCRIPTION` set (line 59)

```typescript
// CATEGORY_LABELS — add after team_updates (line 31):
  team_updates: 'Team updates',
  system_alerts: 'System alerts',

// CATEGORY_DESCRIPTIONS — add after team_updates (line 56):
  team_updates: 'Team member changes and activity',
  system_alerts: 'Infrastructure health, monitoring failures, and service degradation',

// NEEDS_DESCRIPTION — add system_alerts:
const NEEDS_DESCRIPTION = new Set(['pr_health', 'cost_guard', 'deploy_safety', 'policy_violations', 'system_alerts']);
```

#### 3. Notification Settings Tab — Quiet Hours Exempt Badges & Indicators
**File**: `apps/web/src/components/settings/notifications-tab.tsx`
**Changes**:
- Add system_alerts badge to the DND exempt list (lines 593-606)
- Update the hardcoded exceptions arrays (lines 103, 148)
- Add `title` attribute to the Lock icon on exempt badges for accessibility
- Add inline "(bypasses DND)" annotation on DND-exempt non-mandatory rows in the preferences table

**Note:** The `exceptions` arrays at lines 103 and 148 are frontend-only display state — they are never sent to the backend API (the `saveQuietHours` function only sends `enabled`, `start`, `end`, `timezone`). The actual exemption logic lives solely in `QUIET_HOURS_EXEMPT_CATEGORIES` in `constants.ts`. Both must be kept in sync on deploy.

```typescript
// Line 103 — initial state exceptions array:
    exceptions: ['billing', 'security', 'rule_alerts', 'system_alerts'],

// Line 148 — loaded state exceptions:
    exceptions: ['billing', 'security', 'rule_alerts', 'system_alerts'],

// Lines 593-597 — add 4th badge to the exempt categories list:
    {[
      { id: 'billing', label: 'Billing' },
      { id: 'security', label: 'Security' },
      { id: 'rule_alerts', label: 'Rule alerts' },
      { id: 'system_alerts', label: 'System alerts' },
    ].map((cat) => (

// On each exempt badge's Lock icon, add title for accessibility:
    <Lock className="w-2 h-2 ml-1 inline" title="Always delivers during quiet hours" />
```

**DND-exempt indicator on preference rows:** Add a file-level constant to DRY up the exempt list used for UI annotations (this is separate from the backend constant but must be kept in sync):

```tsx
// Near the top of the file, after NEEDS_DESCRIPTION:
const DND_EXEMPT_NONMANDATORY = new Set(['security', 'rule_alerts', 'system_alerts']);
```

Note: `billing` is omitted because it is mandatory — mandatory rows already show "Always" and a Lock icon, making a DND annotation redundant.

**Mandatory Lock icons:** Add `title` to the existing Lock icon on mandatory rows for tooltip parity with the DND badges (desktop line 332, mobile line 388):

```tsx
{pref.mandatory && <Lock className="w-3 h-3 text-content-tertiary" title="Required — cannot be disabled" />}
```

**Desktop rows (lines 318-370):** After the mandatory Lock icon (line 332), add:

```tsx
{DND_EXEMPT_NONMANDATORY.has(pref.category) && !pref.mandatory && (
  <span className="text-2xs text-content-tertiary/60 ml-1.5">(bypasses DND)</span>
)}
```

**Mobile accordion (lines 375-434):** Add the same annotation inside the accordion button (after the Lock icon for mandatory, line 388):

```tsx
{DND_EXEMPT_NONMANDATORY.has(pref.category) && !pref.mandatory && (
  <span className="text-2xs text-content-tertiary/60">(bypasses DND)</span>
)}
```

This ensures both desktop and mobile users get at-a-glance understanding that system_alerts (and other exempt categories) bypass quiet hours.

#### 4. Unsubscribe Page — Labels, Toast Fix, Accessibility & Toaster
**File**: `apps/web/src/app/unsubscribe/[token]/page.tsx`
**Changes**:
- Add system_alerts to `CATEGORY_LABELS` (lines 19-30)
- Fix pre-existing bug: re-enable toast at line 78 uses raw `category` string (e.g., `system_alerts`) instead of the human-readable label
- Add missing disable toast for symmetry (currently only re-enable gets feedback)
- Add `role="switch"`, `aria-checked`, and `aria-label` to toggle buttons (line 213) for screen reader accessibility
- **CRITICAL: Add `<Toaster>` component** — The `<Toaster>` from sonner is only rendered inside `apps/web/src/app/(dashboard)/layout.tsx:48`. The unsubscribe page lives outside the dashboard layout at `/unsubscribe/[token]`, so ALL `toast()` calls on this page (existing AND new) are silent no-ops. Add `<Toaster>` to the page component:

```typescript
import { Toaster, toast } from 'sonner';

// Inside the returned JSX, at the end (before closing </div>):
<Toaster theme="dark" position="top-center" toastOptions={{
  className: 'bg-surface-secondary border-edge text-content-primary text-sm',
}} />
```

This matches the theme/style from the dashboard layout `Toaster` at `(dashboard)/layout.tsx:48-54`.

```typescript
// Add after team_updates (line 29):
  team_updates: 'Team updates',
  system_alerts: 'System alerts',

// Replace the existing single toast at lines 77-79 entirely with a conditional:
// Toast duration rule: toggle actions = 3s (quick user-initiated confirmations),
// redirect feedback (Phase 2) = 4s/6s (user returning from email click, needs more reading time).
  if (currentEnabled) {
    toast.success(`${CATEGORY_LABELS[category] ?? category} emails turned off`, { duration: 3000 });
  } else {
    toast.success(`${CATEGORY_LABELS[category] ?? category} emails re-enabled`, { duration: 3000 });
  }

// Line 213 — add accessibility attributes to toggle button:
  <button
    role="switch"
    aria-checked={pref.emailEnabled}
    aria-label={`Toggle ${CATEGORY_LABELS[pref.category] ?? pref.category} email notifications`}
    disabled={pref.mandatory || saving[pref.category] === 'saving'}
    onClick={() => toggleCategory(pref.category, pref.emailEnabled)}
    // ... existing className ...
  >
```

#### 5. Notifications Page — Filter Array
**File**: `apps/web/src/app/(dashboard)/notifications/page.tsx`
**Changes**: Add system_alerts to `CATEGORIES` filter array (lines 31-43). Insert after `security` (line 38) to cluster critical infrastructure categories together (`Security`, `System Alerts`, `Deploy Safety`).

```typescript
// Insert after security (line 38):
  { id: 'security', label: 'Security' },
  { id: 'system_alerts', label: 'System Alerts' },
  { id: 'deploy_safety', label: 'Deploy Safety' },
```

#### 6. Notification Center — Filter Array
**File**: `apps/web/src/components/notifications/notification-center.tsx`
**Changes**: Add system_alerts to `CATEGORY_FILTERS` array (lines 20-32). Insert after `security` (line 26) to match the notifications page grouping. Use abbreviated `"System"` label consistent with other short labels in this dropdown (`"Team"`, `"Cost"`, `"Deploys"`).

```typescript
// Insert after security (line 26):
  { id: 'security', label: 'Security' },
  { id: 'system_alerts', label: 'System' },
  { id: 'pr_health', label: 'PR Health' },
```

#### 7. Keyboard Shortcuts Hook — Labels
**File**: `apps/web/src/hooks/use-notification-shortcuts.ts`
**Changes**: Add system_alerts to `CATEGORY_LABELS` (lines 8-19). Use full label `"System Alerts"` for toast clarity (toast message reads "X System Alerts notifications marked as read").

```typescript
// Add after cost_guard (line 18):
  cost_guard: 'Cost Guard',
  system_alerts: 'System Alerts',
```

#### 8. Service Test — Assertion Update
**File**: `apps/api/src/modules/notifications/notifications.service.test.ts`
**Changes**: Update category count assertion (line 258)

```typescript
// Line 258: Change from 10 to 11. Remove the hardcoded count comment (goes stale on next category addition).
      expect(result.length).toBe(11);
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- **notifications.service.test.ts**: Update `getAllPreferences` assertion from `toBe(10)` to `toBe(11)` (line 258)
- **notifications.service.test.ts**: Verify `system_alerts` appears in `getAllPreferences` result with correct defaults:
  ```typescript
  expect(result.find((p) => p.category === 'system_alerts')).toEqual({
    category: 'system_alerts',
    emailEnabled: true,
    emailFrequency: 'immediate',
    mandatory: false,
  });
  ```
- **notifications.service.test.ts**: Verify `system_alerts` is exempt from quiet hours delay. Note: `computeQuietHoursDelay` is a `private` method, so test indirectly via `notify()`. Set up quiet hours as active for the user, then call `notify()` with `category: 'system_alerts'` and verify the email job is queued with zero delay (no `opts.delay`). This matches the existing test pattern for verifying quiet hours behavior through the public API:
  ```typescript
  it('does not delay system_alerts during quiet hours (exempt)', async () => {
    // Set up quiet hours as active for the recipient
    queryResults['notificationPreferences'] = [
      { category: '_quiet_hours', emailEnabled: true, emailFrequency: JSON.stringify({ enabled: true, start: '21', end: '8', timezone: 'UTC' }) },
    ];
    await service.notify({ /* ... system_alerts notification data ... */ });
    // Verify email job was queued without delay
    expect(mockEmailQueue.add).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      expect.not.objectContaining({ delay: expect.any(Number) }),
    );
  });
  ```

#### Integration Tests:
- Verify unsubscribe frequency change for system_alerts category returns success (not `unknown_category` error)
- Verify mark-category-read for system_alerts returns 200 (not 400)
- Verify update-preference for system_alerts returns 200 (not 400)

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/api test` passes (updated assertion: 11 categories)
- [ ] `pnpm --filter @tinyops/web build` succeeds (no TypeScript errors)
- [ ] `pnpm --filter @tinyops/api build` succeeds
- [ ] New test: `notify()` with `category: 'system_alerts'` queues email without delay during active quiet hours
- [ ] New test: `getAllPreferences` includes `system_alerts` with correct defaults

#### Manual Verification:
- [ ] Settings > Notifications shows "System alerts" row with description "Infrastructure health, monitoring failures, and service degradation"
- [ ] System alerts row has "(bypasses DND)" annotation next to the label (desktop AND mobile accordion)
- [ ] System alerts row shows frequency dropdown (not "Always" — it's not mandatory)
- [ ] DND section shows 4 exempt badges: Billing, Security, Rule alerts, System alerts — each with Lock icon tooltip "Always delivers during quiet hours"
- [ ] Notifications page filter bar includes "System Alerts" filter tab (positioned after Security)
- [ ] Notification center dropdown includes "System" filter (positioned after Security)
- [ ] Unsubscribe page (via email link) shows "System alerts" category with toggle
- [ ] Email frequency links for system_alerts redirect successfully (no `unknown_category` error)
- [ ] Keyboard shortcut Shift+R on system_alerts category shows toast "Marked all System Alerts as read"

---

## Phase 2: Unsubscribe Page — Query Parameter Feedback

### Overview
The backend's `unsubscribe.controller.ts` redirects to the unsubscribe page with query parameters after frequency changes (e.g., `?updated=system_alerts`, `?error=unknown_category`, `?error=invalid_frequency`, `?error=mandatory`). The frontend currently ignores these completely — users get no success or error feedback after clicking frequency-change links in emails. This phase adds query param handling.

### Implementation:

#### 1. Add Query Param Handling to Unsubscribe Page
**File**: `apps/web/src/app/unsubscribe/[token]/page.tsx`
**Changes**: Import `useSearchParams`, read `?updated` and `?error` params, show toast/banner feedback.

```typescript
// Add imports:
import { useParams, useSearchParams, useRouter } from 'next/navigation';
import { useState, useEffect, useCallback, useRef, Suspense } from 'react';

// Inside the component, after the existing useParams:
const searchParams = useSearchParams();
const router = useRouter();

// Extract param values so the effect depends on stable strings, not the searchParams object:
const updatedParam = searchParams.get('updated');
const errorParam = searchParams.get('error');

// Guard against double-fire in React Strict Mode and duplicate toasts on re-render:
const hasShownFeedback = useRef(false);

useEffect(() => {
  if (hasShownFeedback.current) return;
  if (!updatedParam && !errorParam) return;
  hasShownFeedback.current = true;

  if (updatedParam) {
    const label = CATEGORY_LABELS[updatedParam] ?? updatedParam;
    toast.success(`${label} preference updated`, { duration: 4000 });
  }
  if (errorParam === 'unknown_category') {
    toast.error('This notification category could not be found. Manage your preferences below.', { duration: 6000 });
  } else if (errorParam === 'invalid_frequency') {
    toast.error('Invalid frequency option. Choose a preference below.', { duration: 6000 });
  } else if (errorParam === 'mandatory') {
    toast.error('This category cannot be changed — it is required for account security.', { duration: 6000 });
  } else if (errorParam) {
    toast.error('Something went wrong. You can manage your preferences below.', { duration: 6000 });
  }

  // Strip query params from URL so refresh doesn't re-show toast and bookmarks stay clean:
  router.replace(`/unsubscribe/${token}`, { scroll: false });
}, [updatedParam, errorParam, router, token]);
```

**Note**: Since `useSearchParams()` requires a Suspense boundary in Next.js App Router, wrap the page export:

```typescript
// Update the default export to wrap in Suspense:
function UnsubscribePageInner() {
  // ... existing component body ...
}

export default function UnsubscribePage() {
  return (
    <Suspense fallback={
      <div className="min-h-screen bg-surface-primary flex flex-col items-center justify-center">
        <Loader2 className="w-5 h-5 animate-spin text-content-tertiary" />
        <p className="mt-2 text-sm text-content-tertiary">Loading your preferences...</p>
      </div>
    }>
      <UnsubscribePageInner />
    </Suspense>
  );
}
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- Verify toast.success is called when `?updated=system_alerts` is present
- Verify toast.error is called with appropriate message for each error type
- Verify no toast when no query params are present

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/web build` succeeds
- [ ] TypeScript type check passes

#### Manual Verification:
- [ ] Visiting `/unsubscribe/{token}?updated=system_alerts` shows success toast "System alerts preference updated" (4s duration)
- [ ] After toast, URL is cleaned to `/unsubscribe/{token}` (query params stripped)
- [ ] Refreshing after URL cleanup does NOT re-show the toast
- [ ] Visiting `/unsubscribe/{token}?error=unknown_category` shows error toast (6s duration)
- [ ] Visiting `/unsubscribe/{token}?error=mandatory` shows error toast about required category
- [ ] Visiting `/unsubscribe/{token}?error=some_future_value` shows generic fallback error toast
- [ ] Visiting `/unsubscribe/{token}` with no params shows no toast (no regression)
- [ ] Toggling a category OFF shows toast "X emails turned off"
- [ ] Toggling a category ON shows toast "X emails re-enabled" (with human-readable label, not raw ID)
- [ ] In React dev mode (Strict Mode), toasts fire only once, not twice

---

## Testing Strategy

Tests are written alongside implementation (TDD).

**Phase 1:**
- Updating the existing `getAllPreferences` count assertion (10 → 11)
- Adding a new assertion for system_alerts defaults in `getAllPreferences`
- Adding a new test for `computeQuietHoursDelay` exemption

**Phase 2:**
- Verifying toast behavior when unsubscribe page receives `?updated=` and `?error=` query params
- Verifying no toast fires with no query params (regression check)

Use the `manage-tests` skill (planning mode) when implementing test specs.

## Behavioral Notes

**60-second read-in-app delay:** System alert emails still get a 60-second delay before dispatch (the "read-in-app window" from `notifyRecipient()` line 191-196). This is because `system_alerts` is NOT in `MANDATORY_CATEGORIES` — only `billing` gets zero delay. This matches the behavior of `security`, `rule_alerts`, `cost_guard`, and `deploy_safety`. The delay lets users read the in-app notification first and avoid a redundant email. This is intentional — making system_alerts truly instant would require adding it to `MANDATORY_CATEGORIES`, which would prevent users from ever disabling it (contradicting Bug #1's fix).

## Performance Considerations

None. Adding one entry to three small constant arrays/objects has zero performance impact. No new queries, no new API calls, no new rendering paths.

## Migration Notes

No database migration needed. `DEFAULT_PREFERENCES` is a runtime-only fallback map. When a user has no stored preference for `system_alerts`, the system returns the default (`emailEnabled: true, emailFrequency: 'immediate'`). Existing users will see the new category appear in their preferences on next page load. Existing system_alert notifications already in the database are unaffected.

## File Change Summary

| File | Change | Lines Affected |
|------|--------|---------------|
| `apps/api/src/modules/notifications/constants.ts` | Add system_alerts to `QUIET_HOURS_EXEMPT_CATEGORIES` and `DEFAULT_PREFERENCES` (after security) | 3, 9-10 |
| `apps/web/src/components/settings/notifications-tab.tsx` | Add to `CATEGORY_LABELS`, `CATEGORY_DESCRIPTIONS`, `NEEDS_DESCRIPTION`, exempt badges with aria, exceptions arrays, DND-exempt annotation on pref rows (desktop + mobile), new `DND_EXEMPT_NONMANDATORY` const, `title` on mandatory Lock icons | 31, 56, 59, 103, 148, 332, 388, 593-606 |
| `apps/web/src/app/unsubscribe/[token]/page.tsx` | Add to `CATEGORY_LABELS`, **add `<Toaster>` from sonner** (toasts were silent no-ops without it), fix raw category in toast (line 78), add disable toast, add toggle `role="switch"` + `aria-checked` + `aria-label`, add `useSearchParams`/`useRouter` + Suspense + ref guard for query param feedback with URL cleanup + fallback error handling | 4, 19-30, 62-84, 213, new JSX, new effect, export refactor |
| `apps/web/src/app/(dashboard)/notifications/page.tsx` | Add to `CATEGORIES` filter array after security | 38-39 |
| `apps/web/src/components/notifications/notification-center.tsx` | Add to `CATEGORY_FILTERS` after security | 26-27 |
| `apps/web/src/hooks/use-notification-shortcuts.ts` | Add to `CATEGORY_LABELS` with full label "System Alerts" | 18-19 |
| `apps/api/src/modules/notifications/notifications.service.test.ts` | Update count assertion (10→11, remove stale comment), add system_alerts default assertion, add quiet hours exemption test | 258, new tests |

## References

- Original issue: GitHub #261
- Backend entry point: `apps/api/src/modules/notifications/notification-trigger.processor.ts:178`
- Recipient resolution: `apps/api/src/modules/notifications/recipient-resolver.ts:98`
- System alert listener: `apps/api/src/modules/notifications/system-alert.listener.ts:13-61`
- Email template: `packages/email/src/templates/system-alert.tsx`
- Quiet hours computation: `apps/api/src/modules/notifications/notifications.service.ts:465-517`
- Preference iteration: `apps/api/src/modules/notifications/notifications.service.ts:333`
- Category validation (unsubscribe): `apps/api/src/modules/notifications/unsubscribe.controller.ts:105`
- Category validation (controller): `apps/api/src/modules/notifications/notifications.controller.ts:144,173`
