## AI Context Summary

- **Purpose**: Batch cleanup of dead code, stale TODOs, honeypot false positives, raw localStorage calls, and minor code quality issues
- **Use When**: Implementing issue #504 fixes
- **Key Components**: waitlist-form.tsx, waitlist/route.ts, policies/page.tsx, safe-storage.ts, pr-health/page.tsx, use-upgrade-analytics.ts, billing-tab.tsx
- **Critical Dependencies**: safeLocalStorage utility, logger utility, Zod schema in waitlist route
- **Common Patterns**: safeLocalStorage wrapper, centralized logger, eslint-disable with explanatory comments
- **Related Files**: docs/context/quality-rules.md, docs/context/audit-baseline.md

# Issue #504: Cleanup — Dead Code, Stale TODOs, and Code Quality Fixes

## Skills To Be Used

- **manage-tests**: Use in Phase 1 for honeypot rename verification tests

## Overview

Batch cleanup addressing 7 items from a frontend audit. Three reviews (business, UX, consumer) identified that item #8 (honeypot false positive) is an active conversion bug silently blocking real signups, not merely tech debt. Items #3 and #6 from the original issue are invalid (working as designed) and will be closed.

## Current State Analysis

### Key Discoveries:

- **Honeypot field** (`waitlist-form.tsx:236`): Named `company_url`, which password managers (1Password, Bitwarden, Chrome autofill) recognize and fill automatically. When filled, API returns `{ success: true, count: 0 }` — user sees success but is never actually registered.
- **API handler** (`app/api/waitlist/route.ts:58-60`): Checks `if (honeypot)` — any truthy value triggers silent rejection. Returns `count: 0` which differs from real signups (real count, e.g., 247), leaking detection info.
- **Migration banner** (`policies/page.tsx:601-612`): TODO deadline is 2026-06-03 (20 days from today). Shows confusing "Bulk actions improved" toast to new users who never had the bug.
- **Raw localStorage** across 16 occurrences in 8 files despite `safeLocalStorage` utility existing at `lib/safe-storage.ts`.
- **Logger utility** exists at `lib/logger.ts` with `logger.error(message, context?)` API.
- **eslint-disable** lines in pr-health page suppress `react-hooks/exhaustive-deps` for valid reasons (mount-once effects, event listeners).

## What We're NOT Doing

- Item #3 (unsubscribe scoped view): Working as designed — scoped view is correct UX per Linear/Resend patterns
- Item #6 (cost-guard localStorage): Line reference is wrong; `usePeriod` hook already uses `safeLocalStorage`
- Adding full preference management to unsubscribe page (separate feature if desired)
- Rewriting the attribution system (just expanding the existing pattern)

## Implementation Approach

Seven phases ordered by user impact. Each is small, independent, and testable. The honeypot fix (Phase 1) ships as the highest priority since it's actively losing signups.

---

## Phase 1: Honeypot False Positive Fix (URGENT — Conversion Bug)

### Overview
Rename the honeypot field to prevent password manager autofill, add protective attributes, fix the API to return the real count (indistinguishable from success), rotate the storage key to unstick previously-blocked users, and add a delayed recovery link with programmatic honeypot clearing.

### Implementation:

#### 1. Rename honeypot field (client)
**File**: `apps/web/src/components/marketing/waitlist-form.tsx`
**Changes**: Rename field, add password-manager-ignore attributes

Replace line 234-237:
```tsx
// CURRENT:
<div className="absolute opacity-0 h-0 overflow-hidden" aria-hidden="true">
  <input type="text" name="company_url" tabIndex={-1} autoComplete="off" />
</div>

// NEW:
<div className="absolute opacity-0 h-0 overflow-hidden pointer-events-none" aria-hidden="true">
  <input
    ref={honeypotRef}
    type="text"
    name="fax_number"
    tabIndex={-1}
    autoComplete="off"
    data-1p-ignore
    data-lpignore="true"
  />
</div>
```

Key changes:
- `ref={honeypotRef}` — ref for programmatic clearing on retry (see step 5)
- `name="fax_number"` — obsolete field no password manager targets
- `autoComplete="off"` — standards-compliant; the real protection is the field name + vendor attributes
- `data-1p-ignore` — 1Password official ignore attribute
- `data-lpignore="true"` — LastPass official ignore attribute
- `pointer-events-none` — prevents accidental clicks

Note: We use the standard `autoComplete="off"` instead of the non-standard `"nope"` hack. While Chrome sometimes ignores `"off"`, it respects the vendor-specific `data-1p-ignore`/`data-lpignore` attributes AND the field name `fax_number` which is not in any modern autofill dictionary. The combination provides defense in depth without relying on undocumented browser behavior that could change. Dashlane and Apple Keychain have no ignore attributes, but they also don't target fields named `fax_number`.

#### 2. Update honeypot query selector
**File**: `apps/web/src/components/marketing/waitlist-form.tsx`
**Changes**: Update the querySelector on line 122

```tsx
// CURRENT:
const honeypotField = (e.target as HTMLFormElement).querySelector<HTMLInputElement>('[name="company_url"]');

// NEW:
const honeypotField = (e.target as HTMLFormElement).querySelector<HTMLInputElement>('[name="fax_number"]');
```

#### 3. Update Zod schema field name
**File**: `apps/web/src/app/api/waitlist/route.ts`
**Changes**: No schema change needed — the field is sent as `honeypot` in the JSON body, not by its HTML name. The Zod schema already has `honeypot: z.string().optional()`. No change required here.

#### 4. Fix honeypot response to return real count
**File**: `apps/web/src/app/api/waitlist/route.ts`
**Changes**: Replace line 58-60

```typescript
// CURRENT:
if (honeypot) {
  return NextResponse.json({ success: true, count: 0 });
}

// NEW:
if (honeypot) {
  const db = getDb();
  const [{ value: totalCount }] = await db.select({ value: count() }).from(waitlist);
  return NextResponse.json({ success: true, count: totalCount });
}
```

Why return the real count instead of a random number:
- The count is already public via `/api/waitlist/count`, so it reveals nothing new
- A random count (100-300) would cause the social proof counter on the page to visibly DROP if the real count exceeds 300, because `setSignupCount(data.count)` on line 148 updates the displayed number
- This makes the honeypot response byte-for-byte indistinguishable from a real success response
- The extra SELECT COUNT is low-cost and prevents both the detection signal AND the UX regression

#### 5. Add "Still waiting?" recovery link with honeypot field clearing
**File**: `apps/web/src/components/marketing/waitlist-form.tsx`
**Changes**:

**5a. Add a ref to the honeypot input (in the form JSX, step 1 above):**
```tsx
<input
  ref={honeypotRef}
  type="text"
  name="fax_number"
  tabIndex={-1}
  autoComplete="off"
  data-1p-ignore
  data-lpignore="true"
/>
```

**5b. Declare the ref at component top:**
```tsx
const honeypotRef = useRef<HTMLInputElement>(null);
```

**5c. Add the recovery link AFTER the share buttons (after line 225, before the closing `</div>` of `successRef` at line 226). Show for BOTH returning and non-returning users — returning users who were previously false-positive blocked are the primary audience. Visual order: success text → share buttons → retry link → email fallback:**

```tsx
<p className="text-sm text-content-tertiary mb-6">
  {isReturning
    ? "We'll email you when TinyOps launches. Thanks for your patience."
    : "We'll send you an invite when we launch (targeting the coming weeks). Check your inbox for a confirmation. (Check spam if you don't see it.)"}
</p>

<button
  type="button"
  className="text-xs text-content-tertiary/70 hover:text-content-secondary underline underline-offset-2 mb-4 transition-colors"
  style={{ opacity: showRetryLink ? 1 : 0, transition: 'opacity 0.3s ease' }}
  onClick={() => {
    if (honeypotRef.current) honeypotRef.current.value = '';
    safeLocalStorage.removeItem(STORAGE_KEY);
    setFormState('idle');
  }}
>
  {isReturning ? "Never received a confirmation? Try signing up again" : "Still waiting? Try again"}
</button>
```

**5d. Add delayed visibility state (show after 8s to avoid premature anxiety):**
```tsx
const [showRetryLink, setShowRetryLink] = useState(false);

useEffect(() => {
  if (formState === 'success') {
    const timer = setTimeout(() => setShowRetryLink(true), 8000);
    return () => clearTimeout(timer);
  }
  setShowRetryLink(false);
}, [formState]);
```

**5e. Add a fallback contact line:**
```tsx
{showRetryLink && (
  <p className="text-xs text-content-tertiary/50 mt-1">
    Or email <a href="mailto:hello@tinyops.cc" className="underline">hello@tinyops.cc</a> to join directly.
  </p>
)}
```

**Note on email fallback**: `hello@tinyops.cc` is the project's primary contact address (already used in rate-limit error messages on line 40 of the API route). It is actively monitored. The fallback is a realistic escape hatch, not cosmetic.

**Note on re-submission by legitimate users**: When a previously-signed-up user re-submits after the STORAGE_KEY rotation, the API's `onConflictDoNothing` prevents duplicates and `inserted.length === 0` skips the confirmation email. The success copy "Check your inbox for a confirmation" refers to the original confirmation — the user already has it. This is a one-time edge case for a small cohort immediately after deploy and does not warrant copy changes.
```

**5f. Rotate the STORAGE_KEY to force previously-blocked users back to the form:**

```tsx
// CURRENT:
const STORAGE_KEY = 'tinyops-waitlist-signed-up';

// NEW:
const STORAGE_KEY = 'tinyops-waitlist-v2';
```

This is critical: users who were false-positive blocked by the old `company_url` honeypot have `'tinyops-waitlist-signed-up'` set in their localStorage. On their next visit, the old key check would show "You're already on the list!" with no way to re-submit. By changing the key, ALL returning users are treated as new visitors and can sign up fresh. Users who genuinely signed up will simply re-submit (the API's `onConflictDoNothing` ensures no duplicates) and receive a valid confirmation.

Key design decisions:
- **Programmatic honeypot clearing**: `honeypotRef.current.value = ''` ensures the password manager's autofilled value is wiped before the form re-renders. This prevents the infinite retry loop.
- **8-second delay**: Matches Linear's "still waiting?" pattern — lets confidence build before showing doubt. Uses CSS opacity transition for smooth appearance.
- **Shown to returning users too**: Users who were false-positive blocked before this fix are stuck in "You're already on the list!" state. The STORAGE_KEY rotation fixes most cases, but the retry link catches edge cases where the new key was set in the same session.
- **Uses `safeLocalStorage`** (not raw `localStorage.removeItem`) — consistent with Phase 3.
- **Email fallback**: Final escape hatch for edge cases where the field rename doesn't prevent autofill.
- **Reverse animation on retry**: When the user clicks "Try again", animate the transition. Implementation:
  ```tsx
  // In the onClick handler, BEFORE setFormState('idle'):
  if (!reducedMotion && successRef.current && formRef.current) {
    await gsap.to(successRef.current, { opacity: 0, y: -10, duration: 0.2 });
    formRef.current.style.display = '';
    formRef.current.style.opacity = '0';
    setFormState('idle');
    gsap.to(formRef.current, { opacity: 1, y: 0, duration: 0.3, delay: 0.05 });
  } else {
    setFormState('idle');
  }
  ```
  This uses the existing `successRef`, `formRef`, and `reducedMotion` variables already in the component. Make the onClick handler `async` to await the fadeout.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- Waitlist API route: verify honeypot rejection returns `success: true` with real DB count (not zero)
- Waitlist API route: verify empty honeypot proceeds to DB insert and sends confirmation email
- Waitlist API route: verify honeypot response is indistinguishable from real success (same shape)

#### Integration Tests:
- Form submission with filled honeypot: verify success UI shows with accurate count
- "Try again" button: verify form resets, localStorage flag is cleared, AND honeypot field value is cleared
- Returning user (STORAGE_KEY rotation): verify old key `'tinyops-waitlist-signed-up'` is NOT checked; form shows for all returning visitors

### Success Criteria:

#### Automated Verification:
- [ ] TypeScript compiles without errors
- [ ] No `company_url` references remain in source code: `grep -r "company_url" apps/ --include="*.tsx" --include="*.ts"` returns zero
- [ ] No `tinyops-waitlist-signed-up` references remain (old key removed)
- [ ] API route tests pass (honeypot returns real count, real submissions work)

#### Manual Verification:
- [ ] Submit waitlist form normally — confirmation email received, social proof count accurate
- [ ] Fill honeypot manually — see success with same count as displayed (indistinguishable)
- [ ] "Still waiting?" link appears after 8 seconds, fades in smoothly
- [ ] Click "Try again" — form resets, honeypot field is empty, re-submission succeeds
- [ ] Return to page with old `tinyops-waitlist-signed-up` in localStorage — see fresh form (key rotated)
- [ ] 1Password/Bitwarden do NOT autofill the `fax_number` field
- [ ] Email fallback (hello@tinyops.cc) link appears below retry button

---

## Phase 2: Remove Migration Banner (20-Day Deadline)

### Overview
Remove the stale TODO code that shows a one-time "Bulk actions improved" toast. Replace with the standard success toast.

### Implementation:

#### 1. Remove migration toast logic
**File**: `apps/web/src/app/(dashboard)/policies/page.tsx`
**Changes**: Replace lines 601-612

```typescript
// CURRENT:
// TODO: remove after 2026-06-03
if (typeof window !== 'undefined' && !localStorage.getItem('bulk-delete-fix-shown')) {
  localStorage.setItem('bulk-delete-fix-shown', '1');
  toast.success(`${result.succeeded} policies permanently deleted`, {
    description: 'Bulk actions have been improved. Previous permission issues have been resolved.',
    duration: 6000,
  });
} else {
  toast.success(`${result.succeeded} policies permanently deleted`, {
    duration: 5000,
  });
}

// NEW:
toast.success(`${result.succeeded} policies permanently deleted`, {
  duration: 5000,
});
```

### Tests (write alongside implementation — TDD):

#### Manual Verification:
- Bulk delete policies — single clean toast appears, no migration messaging

### Success Criteria:

#### Automated Verification:
- [ ] No reference to `bulk-delete-fix-shown` remains in codebase
- [ ] TypeScript compiles without errors

#### Manual Verification:
- [ ] Bulk delete shows clean success toast without "improved" messaging

---

## Phase 3: Migrate Raw localStorage to safeLocalStorage

### Overview
Replace raw `localStorage` calls in the 8 files identified in the audit (issue #504 scope). Additional files with raw localStorage (hooks, contexts, other components) exist but are out of scope for this issue — they should be tracked in a separate follow-up issue if not already covered by #309 or #344.

This prevents crashes on mobile Safari, incognito mode, and quota-exceeded scenarios for the highest-traffic dashboard pages.

### Implementation:

#### 1. policies/page.tsx (lines 601-612 area — AFTER Phase 2 removal)
**File**: `apps/web/src/app/(dashboard)/policies/page.tsx`
**Changes**: Any remaining localStorage calls in this file should use safeLocalStorage. After Phase 2, the `bulk-delete-fix-shown` calls are gone. Check for any other raw calls.

#### 2. policies/gaps/page.tsx (lines 51, 112)
**File**: `apps/web/src/app/(dashboard)/policies/gaps/page.tsx`
**Changes**:
```typescript
// Add import at top:
import { safeLocalStorage } from '@/lib/safe-storage';

// Replace:
localStorage.getItem('tinyops:gaps-tooltip-dismissed')
// With:
safeLocalStorage.getItem('tinyops:gaps-tooltip-dismissed')

// Replace:
localStorage.setItem('tinyops:gaps-tooltip-dismissed', 'true')
// With:
safeLocalStorage.setItem('tinyops:gaps-tooltip-dismissed', 'true')
```
Note: The actual value stored is `'true'` (not `'1'`). Preserve the exact value.

#### 3. rules/[id]/page.tsx (lines 394, 852)
**File**: `apps/web/src/app/(dashboard)/rules/[id]/page.tsx`
**Changes**: Same pattern — import safeLocalStorage, replace raw calls for `shadow-banner-${ruleId}`.

#### 4. rules/page.tsx (lines 298, 434, 743, 767)
**File**: `apps/web/src/app/(dashboard)/rules/page.tsx`
**Changes**: Replace 4 raw localStorage calls:
- `'tinyops_rules_migration_v1'` (read + write)
- `'tinyops:tools-intro-seen'` (read + write)

**CRITICAL SSR NOTE for line 296-298**: The `useState` initializer has a `typeof window === 'undefined'` guard that defaults to `true` (banner hidden on server). This guard MUST be preserved:
```typescript
// CORRECT migration (preserve SSR guard):
const [dismissedMigrationBanner, setDismissedMigrationBanner] = useState(() => {
  if (typeof window === 'undefined') return true;
  return safeLocalStorage.getItem('tinyops_rules_migration_v1') === '1';
});
```
Without this guard, `safeLocalStorage.getItem` returns `null` during SSR (window undefined), making the expression `false`, which shows the banner during SSR but hides it on hydration — causing a React hydration mismatch flash.

#### 5. approvals/page.tsx (lines 172, 175)
**File**: `apps/web/src/app/(dashboard)/approvals/page.tsx`
**Changes**: Replace `'tinyops:approvals-shortcuts-seen'` (read + write)

#### 6. notifications/page.tsx (lines 94, 291)
**File**: `apps/web/src/app/(dashboard)/notifications/page.tsx`
**Changes**: Replace `'tinyops:notification-shortcuts-seen'` (read + write)

#### 7. onboarding/page.tsx (lines 72, 74, 90)
**File**: `apps/web/src/app/(dashboard)/onboarding/page.tsx`
**Changes**: Replace:
- `'tinyops_free_summary_shown'` (read + write)
- `'tinyops_onboarding_progress'` (read)

#### 8. waitlist-form.tsx (lines 45, 54, 151)
**File**: `apps/web/src/components/marketing/waitlist-form.tsx`
**Changes**:

Add import at top:
```typescript
import { safeLocalStorage } from '@/lib/safe-storage';
```

Replace all raw localStorage calls:
```typescript
// CURRENT (line 151):
try { localStorage.setItem(STORAGE_KEY, 'true'); } catch { /* localStorage unavailable */ }

// NEW:
safeLocalStorage.setItem(STORAGE_KEY, 'true');
```

Also update line 45 and 54 (the initial `localStorage.getItem` reads at component mount) to use `safeLocalStorage.getItem`.

**Import coordination note**: Phase 4 also modifies this file and uses `safeLocalStorage`. Phase 3 adds the initial import; Phase 4 uses the same import without modification. Implement in order: Phase 3 first, Phase 4 second.

### Tests (write alongside implementation — TDD):

#### Automated:
- Grep for raw `localStorage\.` in dashboard files — should return zero matches (excluding test files and node_modules)

### Success Criteria:

#### Automated Verification:
- [ ] Verify zero raw localStorage in scoped files: `grep -l "localStorage\." apps/web/src/app/\(dashboard\)/policies/page.tsx apps/web/src/app/\(dashboard\)/policies/gaps/page.tsx apps/web/src/app/\(dashboard\)/rules/page.tsx apps/web/src/app/\(dashboard\)/rules/\[id\]/page.tsx apps/web/src/app/\(dashboard\)/approvals/page.tsx apps/web/src/app/\(dashboard\)/notifications/page.tsx apps/web/src/app/\(dashboard\)/onboarding/page.tsx apps/web/src/components/marketing/waitlist-form.tsx` returns zero results
- [ ] TypeScript compiles without errors
- [ ] No new imports are broken
- [ ] Create a follow-up issue (or verify #309/#344 covers it) for remaining raw localStorage in hooks/contexts/other components

#### Manual Verification:
- [ ] Open pages in incognito mode — no crashes
- [ ] Dismiss a tooltip, refresh — still dismissed (localStorage working)

---

## Phase 4: Expand Attribution Tracking

### Overview
Expand `getSource()` to capture full UTM parameters (source, medium, campaign) and persist first-touch attribution in localStorage (survives tab close, browser restart). Keep the existing code pattern, don't remove it.

Why localStorage over sessionStorage: Engineers commonly open links from emails/Slack in new tabs, close tabs and return later via browser history, or navigate between homepage and waitlist. sessionStorage dies on tab close and is per-tab, losing attribution in all these common scenarios. localStorage with `safeLocalStorage` gives us reliable first-touch persistence. This is intentional first-touch attribution — the first UTM-tagged visit wins, subsequent visits don't overwrite.

### Implementation:

#### 1. Expand getSource to getAttribution
**File**: `apps/web/src/components/marketing/waitlist-form.tsx`
**Changes**: Replace lines 101-105

```typescript
// CURRENT:
const getSource = () => {
  if (typeof window === 'undefined') return undefined;
  const params = new URLSearchParams(window.location.search);
  return params.get('ref') || params.get('utm_source') || 'waitlist-page';
};

// NEW:
const getAttribution = () => {
  if (typeof window === 'undefined') return { source: 'direct' };
  const params = new URLSearchParams(window.location.search);

  // First-touch: if we already captured attribution, use it
  const stored = safeLocalStorage.getItem('tinyops_attribution');
  if (stored) {
    try { return JSON.parse(stored); } catch { /* fall through */ }
  }

  const attribution = {
    source: params.get('utm_source') || params.get('ref') || 'waitlist-page',
    medium: params.get('utm_medium') || undefined,
    campaign: params.get('utm_campaign') || undefined,
  };

  // Only persist when we have real UTM data (not the default fallback)
  if (params.get('utm_source') || params.get('ref')) {
    safeLocalStorage.setItem('tinyops_attribution', JSON.stringify(attribution));
  }

  return attribution;
};
```

#### 2. Update form submission to send attribution
**File**: `apps/web/src/components/marketing/waitlist-form.tsx`
**Changes**: Update the fetch body (line 126-130)

```typescript
// CURRENT:
body: JSON.stringify({
  email: email.trim(),
  source: getSource(),
  honeypot: honeypotField?.value || '',
}),

// NEW:
body: JSON.stringify({
  email: email.trim(),
  source: getAttribution().source,
  honeypot: honeypotField?.value || '',
}),
```

Note: We keep sending just `source` to the API for now (backward compatible). The full attribution object is stored in localStorage for future use when the API is extended.

#### 3. Import coordination with Phase 3
**File**: `apps/web/src/components/marketing/waitlist-form.tsx`

Phase 3 already adds `import { safeLocalStorage } from '@/lib/safe-storage'` to this file. Phase 4 uses the same import — no additional import needed. Both phases modify this file so they must be applied in order (Phase 3 first).

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `getAttribution()` with no params returns `{ source: 'waitlist-page' }`
- `getAttribution()` with `?utm_source=twitter&utm_medium=social` returns correct attribution
- Attribution persists in localStorage across calls (first-touch wins)
- Second call with different params returns the FIRST captured attribution (first-touch semantics)

### Success Criteria:

#### Automated Verification:
- [ ] TypeScript compiles
- [ ] Form still submits correctly

#### Manual Verification:
- [ ] Visit `/waitlist?utm_source=twitter&utm_medium=social` — localStorage contains attribution
- [ ] Close tab, re-open `/waitlist` — attribution persists (first-touch)
- [ ] Plain `/waitlist` visit without prior attribution — source defaults to `'waitlist-page'`
- [ ] Visit with `?utm_source=twitter`, then visit with `?utm_source=linkedin` — first one wins
- [ ] Verify privacy policy at `/privacy` mentions referral source collection (flag to product if missing — no code change needed here)

---

## Phase 5: Add Explanatory Comments to eslint-disable

### Overview
Add brief comments explaining WHY each eslint-disable exists in the PR Health page.

### Implementation:

#### 1. Add explanatory comments
**File**: `apps/web/src/app/(dashboard)/dashboard/pr-health/page.tsx`
**Changes**: Add comments before each eslint-disable

**Line ~97-98 (mount-once effect):**
```typescript
// loadData reference changes on each render — only call on mount
// eslint-disable-next-line react-hooks/exhaustive-deps
useEffect(() => { loadData(); }, []);
```

**Line ~110-111 (event listener effect — comment goes above closing of useEffect):**
```typescript
  return () => window.removeEventListener('tinyops:integrations-changed', handler);
// Listener attached once on mount; loadData is stable via closure
// eslint-disable-next-line react-hooks/exhaustive-deps
}, []);
```

**Line ~117-118 (conditional polling — comment goes above closing of useEffect):**
```typescript
  return () => clearInterval(interval);
// Re-poll only when monitoringStatus changes; loadData is stable
// eslint-disable-next-line react-hooks/exhaustive-deps
}, [packStatus?.monitoringStatus]);
```

**Line ~142 (URL action handling effect):**
```typescript
  router.replace(`${window.location.pathname}${qs ? `?${qs}` : ''}`, { scroll: false });
// Only re-run when search params change or pack activates; other deps are stable refs
// eslint-disable-next-line react-hooks/exhaustive-deps
}, [searchParams, packStatus?.activated]);
```

Note: The explanatory comment MUST be placed directly above the `eslint-disable-next-line` directive, never between the directive and the code it applies to. The `eslint-disable-next-line` must remain on the line immediately before the dependency array.

### Tests (write alongside implementation — TDD):

None needed — comments only.

### Success Criteria:

#### Automated Verification:
- [ ] Lint passes (no new warnings introduced)
- [ ] File still compiles

---

## Phase 6: Replace console.error with Logger

### Overview
Replace the direct `console.error` call in use-upgrade-analytics.ts with the centralized logger.

### Implementation:

#### 1. Import logger and replace call
**File**: `apps/web/src/hooks/use-upgrade-analytics.ts`
**Changes**:

```typescript
// Add import:
import { logger } from '@/lib/logger';

// Replace line 23:
// CURRENT:
.catch((err) => console.error('[analytics] batch send failed:', err.message));

// NEW:
.catch((err) => logger.error('Analytics batch send failed', { error: err.message }));
```

### Tests (write alongside implementation — TDD):

None needed — logging change only, behavior identical.

### Success Criteria:

#### Automated Verification:
- [ ] TypeScript compiles
- [ ] No `console.error` remains in this file

---

## Phase 7: Normalize stripeConfigured Check

### Overview
Change the defensive `!== false` to explicit `=== true` for consistency with the rest of the codebase (e.g., `pricing/page.tsx:30` already uses `=== true`).

### Implementation:

#### 1. Normalize the check
**File**: `apps/web/src/components/settings/billing-tab.tsx`
**Changes**: Replace line 158

```typescript
// CURRENT:
const stripeConfigured = (billingStatus as Record<string, unknown>).stripeConfigured !== false;

// NEW:
const stripeConfigured = (billingStatus as Record<string, unknown>).stripeConfigured === true;
```

**Safety analysis**: The API type definition (`api-client.ts`) defines `stripeConfigured: boolean` (not optional). The API always returns an explicit `true` or `false`. The `Record<string, unknown>` cast on line 158 is the existing escape hatch for the type narrowing — the underlying API contract guarantees the field is present. During loading states, `billingStatus` is null/undefined and this line isn't reached (the component early-returns with a loading skeleton).

This change is safe because:
1. The API always returns `stripeConfigured` as a boolean (never omits it)
2. The billing tab renders a loading state before `billingStatus` is available (early returns at lines 124 and 133)
3. The `pricing/page.tsx:30` uses `=== true` for the same check (proven pattern, though pricing uses optional chaining)

**Fail-mode note for future maintainers**: This changes the fail-mode from "show upgrade UI if unclear" (`!== false`) to "hide upgrade UI if unclear" (`=== true`). This is the correct conservative behavior — don't show upgrade buttons unless we're certain billing is configured. However, if the loading guard above is ever weakened or removed, this line would hide upgrade buttons during loading. The loading guard is the critical precondition.

### Tests (write alongside implementation — TDD):

None needed — the behavioral difference only manifests if `stripeConfigured` is undefined, which the API never returns and the loading guard prevents.

### Success Criteria:

#### Automated Verification:
- [ ] TypeScript compiles
- [ ] Billing tab renders correctly in dev

#### Manual Verification:
- [ ] Billing tab shows upgrade buttons when Stripe is configured
- [ ] No flash of missing UI during loading transition

---

## Testing Strategy

Tests are integrated into Phase 1 (the only phase with meaningful behavioral change). Phases 2-7 are refactoring/cleanup with no behavioral change — verification is via TypeScript compilation and grep assertions.

For Phase 1 specifically:
- API route test: honeypot returns real DB count (indistinguishable from success)
- API route test: empty honeypot proceeds normally with email send
- Form component: "Try again" button resets state AND clears honeypot field via ref
- Form component: retry link appears after 8s delay
- Form component: STORAGE_KEY rotation (old key `'tinyops-waitlist-signed-up'` is ignored)
- Form component: retry link visible for both returning and new-submission states

---

## Performance Considerations

- `safeLocalStorage` adds negligible overhead (one try/catch wrapper per call)
- `getAttribution()` reads localStorage once per form render (first-touch cached after first UTM visit)
- Honeypot response adds one `SELECT COUNT(*)` query — negligible cost, same query already runs for legitimate signups
- The 8-second setTimeout for the retry link is a single timer with proper cleanup

---

## Quality Rules Compliance (REQUIRED)

| Rule | Relevant? | How Satisfied |
|------|-----------|---------------|
| QR-001: No sequential loop updates | No | No DB updates in this change |
| QR-002: All queries must have limits | Yes | New `SELECT COUNT(*)` in honeypot path is an aggregate (returns single row), no limit needed |
| QR-003: No raw parseInt | No | No parseInt usage |
| QR-004: JSONB typed access | No | No JSONB access |
| QR-005: Rate limiting fails closed | No | Existing rate limiting unchanged |
| QR-006: Dedup respects TTL | No | No dedup mechanism |
| QR-007: Token validation format | No | No token handling |
| QR-008: Public endpoints rate limited | No | Waitlist route already has IP rate limiting (line 38) |
| QR-009: Fire-and-forget has error logging | Yes | Phase 6 fixes this — replaces console.error with logger.error |
| QR-010: Loops/waits have timeouts | No | No loops or waits |
| QR-011: DB commit before fallible side-effect | No | No DB transactions in this change |
| QR-012: No hardcoded enum strings | No | No enum comparisons |
| QR-013: Centralized config | No | No process.env access |
| QR-014: Distinct states for distinct conditions | No | No status fields |
| QR-015: Bulk-load before loop | No | No loops over IDs |

---

## ESLint Rules Compliance (REQUIRED)

| ESLint Rule | Maps To | Impact on This PR |
|-------------|---------|-------------------|
| `tinyops/no-parseint-without-validation` | QR-003 | N/A — no parseInt |
| `tinyops/no-unbounded-query` | QR-002 | N/A — new query is `SELECT COUNT(*)` aggregate (always returns single row, no limit needed) |
| `tinyops/no-await-in-loop` | QR-001/QR-015 | N/A — no await-in-loop |
| `tinyops/no-new-map-without-bounded` | QR-005/QR-010 | N/A — no new Map() |
| `no-restricted-syntax` (process.env) | QR-013 | N/A — no process.env |
| `no-restricted-syntax` (empty catch) | QR-009 | N/A — safeLocalStorage has intentional empty catches (existing accepted pattern) |

---

## Changelog

**Include entry:** Yes
**Reason:** The honeypot fix (Phase 1) directly impacts user signups — a user-visible fix. The localStorage resilience (Phase 3) prevents crashes on mobile/incognito.
**Category:** fix
**Draft title:** "Waitlist signup reliability improvements"
**Draft summary:** "Fixed an issue where password managers could interfere with waitlist signups, and improved storage resilience across all dashboard pages."

---

## Items to Close as Invalid

After implementation, update issue #504 to note:
- **Item #3** (unsubscribe scoped view): Working as designed. Scoped view matches Linear/Resend best practice — users clicking per-category unsubscribe see only that category. Full management requires authentication (correct architecture).
- **Item #6** (cost-guard localStorage): Line 69 does not contain localStorage. The `usePeriod` hook used by cost-guard already uses `safeLocalStorage`. The broader localStorage concern is addressed in Phase 3.

---

## References

- Original issue: #504
- Consumer review finding: honeypot affects 5-15% of engineering signups
- UX research: Linear, Vercel, Resend unsubscribe patterns
- Business review: items #3 and #6 are invalid
- safeLocalStorage utility: `apps/web/src/lib/safe-storage.ts`
- Logger utility: `apps/web/src/lib/logger.ts`
- Waitlist API route: `apps/web/src/app/api/waitlist/route.ts`
