## AI Context Summary

- **Purpose**: Fix type safety violations in frontend, add proper loading/error states, and improve micro-interactions on affected pages
- **Use When**: Implementing issue #464 — type safety violations and unsafe casts in frontend
- **Key Components**: pricing page, unsubscribe page, use-rules-data hook, policies/new page, logs page, api-client types, freeze-window components
- **Critical Dependencies**: `@tinyops/shared` Rule types, `api-client.ts` getBillingStatus type, framer-motion, billing-status-context
- **Common Patterns**: Type union state machines, AnimatePresence exit animations, Suspense boundaries, proper loading guards, shimmer loading states
- **Related Files**: `docs/context/quality-rules.md`, `packages/shared/src/types/rule.ts`, `apps/web/src/contexts/billing-status-context.tsx`

---

# [#464] Type Safety Violations and Unsafe Type Casts — Implementation Plan

## Skills To Be Used

- **manage-tests**: Use in Phase 5 for unit tests on type guards and hook behavior

---

## Overview

Multiple frontend files bypass TypeScript safety with `as any`, `as unknown as T`, or unchecked type narrowing. Three reviews (Business, UX, Consumer) plus validation identified that the pricing page has a potential revenue bug, the unsubscribe page silently fails on rate limits, the rules hook and logs page use unnecessary casts against already-typed data, and freeze-window components duplicate the same anti-pattern. This plan fixes all violations AND adds the UX improvements recommended by the reviews.

---

## Current State Analysis

### Key Discoveries:

1. **Pricing page** (`apps/web/src/app/(marketing)/pricing/page.tsx:23-24`): Backend returns `stripeConfigured: boolean` (billing.service.ts:331) but the api-client type omits it. Line 23 also casts `currentPlan` as `PlanType | null` unsafely. Line 184 uses `as Exclude<PlanType, 'free'>`.

2. **Unsubscribe page** (`apps/web/src/app/unsubscribe/[token]/page.tsx:158,174,188,197`): State typed as `Record<string, 'saving' | 'saved' | 'error'>` but uses `undefined as any` to clear keys. On rate limit (429), per-item state resets to undefined with no per-toggle feedback — only a distant page-level banner.

3. **Rules data hook** (`apps/web/src/hooks/use-rules-data.tsx:43-46`): `RuleResponse` from `@tinyops/shared` already includes `scheduleGuard: ScheduleGuard | null`, `mode: RuleMode`, `lastStatus: RuleStatus | null`. The casts are completely unnecessary.

4. **Logs page** (`apps/web/src/app/(dashboard)/logs/page.tsx:233`): Same `as unknown as { mode: string }` pattern as the rules hook — accessing a field already on the type.

5. **Freeze-window components** (`quick-freeze-popover.tsx:67`, `freeze-window-form.tsx:67`): Same `as unknown as` pattern on `scheduleGuard` when accessing rules data directly from `apiClient.getRules()`.

6. **Policies/new page** (`apps/web/src/app/(dashboard)/policies/new/page.tsx`): No sessionStorage usage (false positive in ticket). Real issues: missing Suspense boundary for `useSearchParams()`, no template-not-found feedback, logic bug at line 182 (dead-code ternary), and template banner misleadingly mentions enforcement level.

---

## What We're NOT Doing

- Refactoring the entire billing flow or adding new billing endpoints
- Rewriting the unsubscribe page layout or email preference system
- Adding full test coverage for the rules data provider (tracked in #448)
- Fixing the `getRuleRepo` utility's internal casts (defensively written, correct boundary code)
- Adding reduced-motion support to existing animations not touched by this PR (tracked in #442)
- Adding "Unsubscribe all" confirmation/undo flow (create issue — out of scope for type-safety PR)
- Adding stagger animation to preference list initial render (polish, out of scope)
- Adding keyboard shortcut for "Create another" in policies step 5 (polish, out of scope)

---

## Implementation Approach

Five phases ordered by priority (revenue risk first, then user trust, then dashboard fidelity, then polish, then verification). Each phase is independently testable and deployable.

---

## Phase 1: Pricing Page — Type Safety + Loading Guard + Error Fallback

### Overview
Fix the `stripeConfigured` and `currentPlan` type gaps, replace disabled-state loading with a shimmer pattern, handle billing error fallback, and handle the "Stripe not configured" edge case with actionable copy.

### Implementation:

#### 1. Add missing fields to API client type
**File**: `apps/web/src/lib/api-client.ts`
**Changes**: Add `stripeConfigured` and `billingInterval` to `getBillingStatus` response type. Also update `plan` field type to use `PlanType` for downstream type safety.

```typescript
// After line 438 (hasActiveSubscription), add:
stripeConfigured: boolean;
billingInterval: 'month' | 'year' | null;
```

Note: `billingInterval` is included because the backend returns it (billing.service.ts:332) and other consumers (billing settings tab) already access it via casts. Adding it now prevents future violations.

#### 2. Remove all unsafe casts on pricing page
**File**: `apps/web/src/app/(marketing)/pricing/page.tsx`
**Changes**: Fix lines 23, 24, and 184

```typescript
// Line 23 — Before:
const currentPlan = (billingStatus?.plan ?? null) as PlanType | null;
// After (plan field is string, narrow via includes check):
const VALID_PLANS: PlanType[] = ['free', 'pro', 'team', 'business']; // must match PlanType union
const currentPlan: PlanType | null = billingStatus?.plan && VALID_PLANS.includes(billingStatus.plan as PlanType)
  ? (billingStatus.plan as PlanType)
  : null;

// Line 24 — Before:
const stripeConfigured = billingStatus ? (billingStatus as Record<string, unknown>).stripeConfigured !== false : false;
// After:
const stripeConfigured = billingStatus?.stripeConfigured === true;

// Line 184 — Before:
handleUpgrade(plan.id as Exclude<PlanType, 'free'>);
// After (guard already ensures plan.id !== 'free' via surrounding conditional):
if (plan.id !== 'free') handleUpgrade(plan.id);
```

#### 3. Replace loading guard with shimmer pattern (not disabled gray)
**File**: `apps/web/src/app/(marketing)/pricing/page.tsx`
**Changes**: Don't disable buttons during billing load — show shimmer on text instead. Let the click handler guard against premature interaction.

Rationale: Disabled buttons look permanently unavailable. Stripe renders CTAs immediately and guards at click time. This approach makes the page feel instant while preventing incorrect actions.

```typescript
const { billingStatus, loading: billingLoading, isStale } = useBillingStatus();

// CTA button rendering:
// - Show default plan.cta labels immediately (page feels instant)
// - When billingLoading AND user is authenticated, show shimmer on CTA text
// - Only swap to "Current Plan" / "Upgrade" AFTER billing resolves
// - Click handler checks billingLoading: if still loading, show toast "Loading your plan info..."

const billingResolved = billingStatus !== null && !billingLoading;

// Determine CTA state:
const isCurrent = billingResolved && currentPlan === plan.id;
const isUpgrade = billingResolved && currentPlan
  ? tierOrder.indexOf(plan.id) > tierOrder.indexOf(currentPlan)
  : false;

// CTA rendering:
{billingLoading && billingStatus === null ? (
  // Shimmer placeholder — button at full opacity, text replaced with pulse bar
  // aria-busy + aria-label for screen reader users who can't see the shimmer
  <Button className="w-full pointer-events-none" aria-busy="true" aria-label="Loading plan information">
    <div className="h-2 w-16 rounded bg-content-tertiary/30 animate-pulse" aria-hidden="true" />
  </Button>
) : (
  // Normal CTA rendering with resolved billing state
  <Button disabled={ctaDisabled} onClick={handleCTAClick}>
    {ctaLabel}
  </Button>
)}
```

#### 4. Handle billing error fallback — keep existing behavior for null billing
**File**: `apps/web/src/app/(marketing)/pricing/page.tsx`
**Changes**: The pricing page is in the `(marketing)` route group which has NO `SessionProvider`. `OptionalBillingProvider` always fetches billing status for all visitors — both unauthenticated (401 → null) and authenticated with server errors (500 → null) resolve to `billingStatus: null, loading: false`. There is no way to distinguish these states without adding a provider or modifying the billing context.

**Decision: Accept the existing fallback behavior.** When `billingStatus` is null after loading:
- All CTAs show their default labels (plan.cta from PLANS config — "Get Started", "Start Free", etc.)
- Clicking any CTA routes to `/signup` (existing behavior for unknown users)
- This is acceptable because: (1) authenticated users with server errors are rare, (2) /signup already redirects authenticated users to /dashboard, (3) adding `SessionProvider` would add a network request to every marketing page visit for all visitors

The shimmer pattern (Step 3) already handles the loading period. Once loading completes with null, the page shows default CTAs — this is the same behavior as today minus the unsafe cast.

```typescript
const handleCTAClick = (planId: string) => {
  if (billingLoading) {
    toast.info('Loading your plan info...');
    return;
  }
  // Existing flow handles null billingStatus correctly:
  // - stripeConfigured will be false (line 24 fix)
  // - currentPlan will be null (line 23 fix)
  // - CTAs route to /signup which redirects authenticated users to /dashboard
  // ...existing upgrade/signup logic...
};
```

Note: The `billingLoading` toast guard IS the meaningful improvement here — it prevents clicking during the ~200ms window before billing resolves. After that, the existing routing logic handles all cases correctly.

#### 5. Handle "Stripe not configured" with actionable copy
**File**: `apps/web/src/app/(marketing)/pricing/page.tsx`
**Changes**: Show a single informational banner ABOVE the plan cards grid (not per-card) with clear next steps.

```typescript
{billingStatus && !stripeConfigured && (
  <div className="rounded-lg border border-amber-500/20 bg-amber-500/5 px-4 py-3 mb-6 flex items-center gap-3">
    <Info className="h-4 w-4 text-amber-500 shrink-0" />
    <p className="text-xs text-content-secondary">
      Billing is being set up for your organization. Upgrades will be available shortly.{' '}
      <a href="mailto:hello@tinyops.cc" className="text-accent hover:underline">Contact us</a> if you need help.
    </p>
  </div>
)}

// CTA buttons for paid plans: pointer-events-none opacity-60 (not full disabled gray)
```

#### 6. Add `prefers-reduced-motion` + ARIA to FAQ AnimatePresence
**File**: `apps/web/src/app/(marketing)/pricing/page.tsx`
**Changes**: Import `useReducedMotion`, gate FAQ height animation. Also add `aria-controls`/`id` relationship to FAQ accordion (missing per ARIA Authoring Practices).

```typescript
const prefersReducedMotion = useReducedMotion();

// FAQ trigger button:
<button
  id={`faq-trigger-${i}`}
  aria-expanded={openFaq === i}
  aria-controls={`faq-panel-${i}`}
  onClick={() => setOpenFaq(openFaq === i ? null : i)}
>

// FAQ content panel:
<AnimatePresence>
  {openFaq === i && (
    <motion.div
      id={`faq-panel-${i}`}
      role="region"
      aria-labelledby={`faq-trigger-${i}`}
      initial={{ height: 0, opacity: 0 }}
      animate={{ height: 'auto', opacity: 1 }}
      exit={{ height: 0, opacity: 0 }}
      transition={{ duration: prefersReducedMotion ? 0 : 0.25 }}
    >
```

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/web tsc --noEmit` passes with no errors
- [ ] No `as Record<string, unknown>` cast remains in pricing page
- [ ] No `as PlanType | null` cast remains in pricing page
- [ ] `stripeConfigured` field exists in api-client getBillingStatus type

#### Manual Verification:
- [ ] Pricing page: renders immediately with default CTAs, shimmer shows briefly, resolves to correct state
- [ ] Pricing page: click during loading shows "Loading your plan info..." toast
- [ ] Pricing page: billing error routes authenticated user to /billing on CTA click
- [ ] Pricing page: `stripeConfigured === false` shows banner with contact link above cards
- [ ] Pricing page: FAQ accordion has proper aria-controls/id, respects reduced-motion
- [ ] No flash of wrong button state on page load

---

## Phase 2: Unsubscribe Page — Type Safety + Per-Toggle Feedback + Micro-Interactions

### Overview
Replace `undefined as any` with proper state machine, add per-toggle rate-limit visual indicator (icon-only, no duplicate text), auto-clear error states, and polish transitions with spring physics and exit animations.

### Implementation:

#### 1. Fix saving state type
**File**: `apps/web/src/app/unsubscribe/[token]/page.tsx`
**Changes**: Update state type and all 4 `undefined as any` sites

```typescript
// Before (line 33):
const [saving, setSaving] = useState<Record<string, 'saving' | 'saved' | 'error'>>({});

// After:
const [saving, setSaving] = useState<Record<string, 'saving' | 'saved' | 'error' | 'rate_limited'>>({});

// Replace all 4 instances of:
//   setSaving((s) => ({ ...s, [key]: undefined as any }))
// With:
//   setSaving((s) => { const { [key]: _, ...rest } = s; return rest; })
```

#### 2. Add per-toggle rate-limit state
**File**: `apps/web/src/app/unsubscribe/[token]/page.tsx`
**Changes**: On 429 response, set per-category state to `'rate_limited'` instead of clearing

```typescript
// In toggleCategory (around line 156-159):
if (res.status === 429) {
  handleRateLimitResponse(res);
  setSaving((s) => ({ ...s, [category]: 'rate_limited' }));
  return;
}

// In unsubscribeAll (around line 186-189):
if (res.status === 429) {
  handleRateLimitResponse(res);
  setSaving((s) => ({ ...s, _all: 'rate_limited' }));
  return;
}
```

#### 3. Render per-toggle rate-limit indicator (icon only — no duplicate text)
**File**: `apps/web/src/app/unsubscribe/[token]/page.tsx`
**Changes**: Show a Clock icon next to the toggle when rate-limited. The page-level banner already communicates the countdown and explanation — per-toggle just marks WHICH toggle was affected.

Rationale: Showing countdown text in two places (page banner + per-toggle) creates redundant info and cognitive overhead per UX review. Icon-only per-toggle + detailed page banner = best of both.

```typescript
// In the toggle status area (where spinner/checkmark renders):
{saving[pref.category] === 'rate_limited' && (
  <Clock className="w-3.5 h-3.5 text-amber-500" aria-hidden="true" />
)}
```

No `aria-live` on the per-toggle indicator — the page-level banner (which already has `role="alert" aria-live="assertive"`) handles screen reader announcement. This avoids dual-announcement of the same event.

Note: The toggle also gets a visual `opacity-50` treatment via the existing `isRateLimited` disabled styling, so the Clock icon supplements rather than carries the full communication.

#### 4. Auto-clear error state after 5 seconds
**File**: `apps/web/src/app/unsubscribe/[token]/page.tsx`
**Changes**: In the catch block of `toggleCategory`, add timeout to clear error (same pattern as 'saved' auto-clear). This prevents stale error indicators from lingering.

```typescript
// In toggleCategory catch block:
setSaving((s) => ({ ...s, [category]: 'error' }));
setTimeout(() => {
  setSaving((s) => { const { [category]: _, ...rest } = s; return rest; });
}, 5000);
```

#### 5. Add AnimatePresence for saved/error exit animations
**File**: `apps/web/src/app/unsubscribe/[token]/page.tsx`
**Changes**: Import `AnimatePresence` from framer-motion, wrap saved/error indicators. Use 0.25s exit duration for consistency with FAQ accordion and other product animations.

```typescript
import { motion, AnimatePresence, useReducedMotion } from 'framer-motion';

const prefersReducedMotion = useReducedMotion();

// Wrap the success indicator:
<AnimatePresence>
  {saving[pref.category] === 'saved' && (
    <motion.p
      initial={{ opacity: 0, y: -4 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -4 }}
      transition={{ duration: prefersReducedMotion ? 0 : 0.25 }}
      className="text-2xs text-emerald-400 mt-1 flex items-center gap-1"
    >
      <Check className="w-3 h-3" />
      {pref.emailEnabled ? 'Re-enabled' : 'Disabled'}
    </motion.p>
  )}
</AnimatePresence>

// Same pattern for error indicator:
<AnimatePresence>
  {saving[pref.category] === 'error' && (
    <motion.p
      initial={{ opacity: 0, y: -4 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -4 }}
      transition={{ duration: prefersReducedMotion ? 0 : 0.25 }}
      className="text-2xs text-red-400 mt-1"
    >
      Couldn&apos;t update. Try again.
    </motion.p>
  )}
</AnimatePresence>
```

#### 6. Spring-physics toggle animation with CSS fallback
**File**: `apps/web/src/app/unsubscribe/[token]/page.tsx`
**Changes**: Replace CSS `transition-transform` on toggle thumb with framer-motion spring. Keep Tailwind translate class as CSS fallback in case framer-motion JS fails to load (defensive UX).

Spring params tuned for visible overshoot: stiffness 380, damping 26, mass 1.0 (~120ms settle, 1-2px bounce — matches Linear/iOS toggle feel).

```typescript
<motion.span
  className={cn(
    "pointer-events-none inline-block h-5 w-5 rounded-full bg-white shadow mt-0.5",
    pref.emailEnabled ? 'translate-x-[18px]' : 'translate-x-0.5'
  )}
  animate={{ x: pref.emailEnabled ? 18 : 2 }}
  transition={prefersReducedMotion
    ? { duration: 0 }
    : { type: 'spring', stiffness: 380, damping: 26, mass: 1.0 }
  }
/>
```

#### 7. Row highlight on successful save (fast in, slow out)
**File**: `apps/web/src/app/unsubscribe/[token]/page.tsx`
**Changes**: Add subtle background color transition. Timing: 0.15s to reach highlight (quick flash), 0.6s to fade back (gentle out). This matches Notion's inline-save pattern.

```typescript
<motion.div
  animate={{
    backgroundColor: saving[pref.category] === 'saved'
      ? 'rgba(16, 185, 129, 0.04)'
      : 'transparent',
  }}
  transition={{
    duration: saving[pref.category] === 'saved'
      ? (prefersReducedMotion ? 0 : 0.15)
      : (prefersReducedMotion ? 0 : 0.6),
    ease: 'easeOut',
  }}
  className="flex items-center justify-between p-4 rounded-lg border border-edge bg-surface-secondary"
>
```

#### 8. Make full preference row tappable (mobile touch targets)
**File**: `apps/web/src/app/unsubscribe/[token]/page.tsx`
**Changes**: The toggle button is 24x40px — below WCAG 2.5.5's 44x44px minimum. Since this page is frequently accessed from mobile email clients, make the entire row clickable. Keep the `<button role="switch">` for semantics, but expand the touch surface.

Important: Add `e.stopPropagation()` on the inner toggle button to prevent double-firing when clicking the switch directly.

```typescript
// Parent row — clickable:
<motion.div
  onClick={(e) => {
    // Don't fire if user clicked the toggle button itself (it handles its own click)
    if ((e.target as HTMLElement).closest('button')) return;
    if (!pref.mandatory && !isRateLimited && saving[pref.category] !== 'saving') {
      toggleCategory(pref.category, pref.emailEnabled);
    }
  }}
  className="... cursor-pointer min-h-[44px]"
  role="presentation"
>

// Inner toggle button — stops propagation:
<button
  role="switch"
  onClick={(e) => {
    e.stopPropagation();
    toggleCategory(pref.category, pref.emailEnabled);
  }}
  ...
>
```

This prevents double-firing: clicking the toggle fires only the button handler; clicking anywhere else on the row fires the row handler.

#### 9. Clear rate_limited state when cooldown expires
**File**: `apps/web/src/app/unsubscribe/[token]/page.tsx`
**Changes**: When `isRateLimited` flips to false (cooldown ends), clear any `'rate_limited'` entries. The toggle's `disabled` prop already prevents new toggles during cooldown, so no race condition exists.

```typescript
useEffect(() => {
  if (!isRateLimited) {
    setSaving((s) => {
      const next = { ...s };
      for (const key of Object.keys(next)) {
        if (next[key] === 'rate_limited') delete next[key];
      }
      return next;
    });
  }
}, [isRateLimited]);
```

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/web tsc --noEmit` passes
- [ ] Zero instances of `undefined as any` in the file
- [ ] Zero instances of `as any` in the file
- [ ] `grep -r "as any" apps/web/src/app/unsubscribe/` returns nothing

#### Manual Verification:
- [ ] Toggle a preference: spring animation on thumb (visible overshoot), row highlights briefly, checkmark fades in then out
- [ ] Trigger rate limit: Clock icon appears on affected toggle, page-level banner shows countdown
- [ ] After cooldown expires: Clock icon disappears from affected toggles
- [ ] Trigger error: error message appears, auto-clears after 5 seconds with fade-out
- [ ] Full row is clickable on mobile (not just toggle switch)
- [ ] With `prefers-reduced-motion: reduce`: no spring/fade, instant state changes, CSS fallback handles position
- [ ] Screen reader: page-level banner announces rate limit (per-toggle icon is aria-hidden)

---

## Phase 3: Rules Data Hook + Logs + Freeze Components — Remove Unnecessary Casts + Error Propagation

### Overview
Remove all `as unknown as` casts from rules hook, logs page, and freeze-window components. Properly type `RuleData`. Add error state indicators to consuming components with appropriate patterns per component context.

### Implementation:

#### 1. Update RuleData interface with proper types
**File**: `apps/web/src/hooks/use-rules-data.tsx`
**Changes**: Import shared types, replace loose types

```typescript
import { type ScheduleGuard, type RuleMode, type RuleStatus } from '@tinyops/shared';

export interface RuleData {
  name: string;
  id: string;
  scheduleGuard: ScheduleGuard | null;
  mode: RuleMode;
  lastStatus: RuleStatus | null;
  repo: string | null;
}
```

#### 2. Remove all `as unknown as` casts in fetchRules
**File**: `apps/web/src/hooks/use-rules-data.tsx`
**Changes**: Direct property access (lines 43-46)

```typescript
// Before:
scheduleGuard: (r as unknown as { scheduleGuard: unknown }).scheduleGuard ?? null,
mode: (r as unknown as { mode: string }).mode ?? 'live',
lastStatus: (r as unknown as { lastStatus: string | null }).lastStatus ?? null,
repo: getRuleRepo(r as unknown as { conditionConfig?: unknown; actionConfig?: unknown }),

// After:
scheduleGuard: r.scheduleGuard ?? null,
mode: r.mode ?? 'live',
lastStatus: r.lastStatus ?? null,
repo: getRuleRepo(r),
```

#### 3. Update getRuleRepo signature to accept RuleResponse
**File**: `apps/web/src/lib/rule-utils.ts`
**Changes**: Accept the actual type instead of a loose object

```typescript
import { type RuleResponse } from '@tinyops/shared';

export function getRuleRepo(rule: Pick<RuleResponse, 'conditionConfig' | 'actionConfig'>): string | null {
  const cc = rule.conditionConfig as Record<string, unknown> | null;
  const ac = rule.actionConfig as Record<string, unknown> | undefined;
  const repo = cc?.repo ?? ac?.repo;
  return typeof repo === 'string' ? repo : null;
}
```

Internal casts remain because `ConditionConfig.repo` is a nested dynamic field — this is correct boundary-defense code in a utility function.

#### 4. Fix FreezeWindowList consumer cast
**File**: `apps/web/src/components/schedules/freeze-window-list.tsx`
**Changes**: Remove `as Record<string, unknown> | null` cast (scheduleGuard is now properly typed as `ScheduleGuard | null`)

```typescript
// Before:
const guard = r.scheduleGuard as Record<string, unknown> | null;
return guard?.excludeFreezeWindows === true;

// After:
return r.scheduleGuard?.excludeFreezeWindows === true;
```

#### 5. Fix quick-freeze-popover and freeze-window-form casts
**File**: `apps/web/src/components/schedules/quick-freeze-popover.tsx` (line 67)
**File**: `apps/web/src/components/schedules/freeze-window-form.tsx` (line 67)
**Changes**: Same pattern — these files access `apiClient.getRules()` directly (not via the hook). Since `getRules()` returns `{ data: RuleResponse[] }` and `RuleResponse` already has `scheduleGuard: ScheduleGuard | null`, remove the casts.

```typescript
// Before:
(r as unknown as { scheduleGuard: Record<string, unknown> | null }).scheduleGuard
// After:
r.scheduleGuard
```

#### 6. Fix Logs page `mode` and `conditionData` casts
**File**: `apps/web/src/app/(dashboard)/logs/page.tsx` (lines 233, 238)
**Changes**: Remove `as unknown as` casts for both `mode` and `conditionData` — the `Execution` type from `@tinyops/shared` already defines both fields.

```typescript
// Line 233 — Before:
mode: (e as unknown as { mode: string }).mode ?? 'live',
// After:
mode: e.mode ?? 'live',

// Line 238 — Before:
conditionData: (e as unknown as { conditionData: unknown }).conditionData ?? null,
// After:
conditionData: e.conditionData ?? null,
```

Verify that the `Execution` type includes `mode: ExecutionMode` and `conditionData?: unknown`. Both are confirmed present in `packages/shared/src/types/execution.ts`.

#### 7. Add error indicator to OpsPulse (inline button, not tooltip)
**File**: `apps/web/src/components/dashboard/ops-pulse.tsx`
**Changes**: Destructure `error` and `refetch` from hook. Show persistent inline button (discoverable on mobile, not hidden in tooltip).

```typescript
const { getName, error: rulesError, refetch } = useRulesData();

// At top of failures list in popover:
{rulesError && (
  <button
    onClick={refetch}
    className="flex items-center gap-1.5 text-2xs text-amber-500 mb-2 hover:underline"
  >
    <AlertTriangle className="h-3 w-3" />
    Rule names unavailable. Tap to retry.
  </button>
)}
```

#### 8. Add error indicator to Logs page (column header, not standalone banner)
**File**: `apps/web/src/app/(dashboard)/logs/page.tsx`
**Changes**: Integrate error state into the "Rule" column header — avoids compounding with existing `StaleDataBanner`. Include retry debounce (3s disable after click) with proper cleanup to prevent hammering a down API or leaking timers on unmount.

```typescript
const { getName, error: rulesError, refetch } = useRulesData();
const [retrying, setRetrying] = useState(false);
const retryTimerRef = useRef<NodeJS.Timeout>();

const handleRetry = () => {
  setRetrying(true);
  refetch();
  retryTimerRef.current = setTimeout(() => setRetrying(false), 3000);
};

// Cleanup on unmount to prevent leaked timer:
useEffect(() => () => clearTimeout(retryTimerRef.current), []);

// In the column header area:
<span className="text-xs text-content-tertiary">
  Rule
  {rulesError && (
    <button
      onClick={handleRetry}
      disabled={retrying}
      className="ml-1.5 text-amber-500 hover:underline disabled:opacity-50"
    >
      (names unavailable — retry)
    </button>
  )}
</span>
```

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/web tsc --noEmit` passes
- [ ] Zero `as unknown as` in `use-rules-data.tsx`
- [ ] Zero `as unknown as` in `freeze-window-list.tsx`, `quick-freeze-popover.tsx`, `freeze-window-form.tsx` for scheduleGuard
- [ ] Zero `as unknown as` in `logs/page.tsx` for mode and conditionData access
- [ ] `RuleData.scheduleGuard` typed as `ScheduleGuard | null` (not `unknown`)

#### Manual Verification:
- [ ] Rules dashboard displays all rule data correctly (names, modes, statuses)
- [ ] OpsPulse shows rule names in failure popover
- [ ] Simulate API error: OpsPulse shows "Rule names unavailable. Tap to retry." button
- [ ] Simulate API error: Logs page shows "(names unavailable — retry)" in column header
- [ ] Retry button in Logs disables for 3s after click (debounce)
- [ ] FreezeWindowList correctly counts rules with `excludeFreezeWindows`
- [ ] Quick-freeze-popover and freeze-window-form render without casts

---

## Phase 4: Policies/New Page — Suspense + Template UX + Logic Bug Fix

### Overview
Add Suspense boundary, handle template-not-found with persistent inline banner (not ephemeral toast), fix the enforcement label dead-code and misleading banner copy, and show a brief skeleton when template is loading from URL param.

### Implementation:

#### 1. Add Suspense boundary
**File**: `apps/web/src/app/(dashboard)/policies/new/page.tsx`
**Changes**: Wrap the page content in Suspense (required for `useSearchParams()` in App Router). Include step indicator in skeleton to prevent layout shift.

```typescript
import { Suspense } from 'react';

export default function NewPolicyPage() {
  return (
    <Suspense fallback={<NewPolicySkeleton />}>
      <NewPolicyContent />
    </Suspense>
  );
}

function NewPolicyContent() {
  // ... existing page logic (renamed from default export)
}

function NewPolicySkeleton() {
  return (
    <div className="max-w-2xl mx-auto py-8 px-4">
      <div className="h-8 w-48 rounded-lg bg-surface-tertiary animate-pulse mb-6" />
      <div className="h-4 w-64 rounded bg-surface-tertiary animate-pulse mb-4" />
      {/* Step indicator skeleton to match actual layout */}
      <div className="flex items-center gap-2 mb-8">
        {[1, 2, 3, 4].map((i) => (
          <div key={i} className="flex items-center gap-2">
            <div className="h-8 w-8 rounded-full bg-surface-tertiary animate-pulse" />
            <div className="h-3 w-12 rounded bg-surface-tertiary animate-pulse hidden sm:block" />
            {i < 4 && <div className="h-px w-8 bg-surface-tertiary" />}
          </div>
        ))}
      </div>
      <div className="h-64 w-full rounded-xl bg-surface-tertiary animate-pulse" />
    </div>
  );
}
```

#### 2. Handle template-not-found with persistent inline banner
**File**: `apps/web/src/app/(dashboard)/policies/new/page.tsx`
**Changes**: Replace toast with dismissible inline notice (persistent, not ephemeral). Uses the same visual pattern as `templateBanner` but with warning styling. Toasts are for transient confirmations; explanatory state goes inline.

```typescript
const [templateMissing, setTemplateMissing] = useState(false);

useEffect(() => {
  const templateIdParam = searchParams.get('template');
  if (!templateIdParam || templates.length === 0) return;
  const t = templates.find((tp) => tp.id === templateIdParam);
  if (t) {
    handleSelectTemplate(t);
  } else {
    setTemplateMissing(true);
    router.replace('/policies/new', { scroll: false });
  }
}, [searchParams, templates]);

// In the UI (above step indicator, dismissible with forward path):
{templateMissing && (
  <div className="rounded-lg border border-amber-500/20 bg-amber-500/5 px-4 py-3 mb-4 flex items-center justify-between">
    <p className="text-xs text-content-secondary">
      The linked template wasn&apos;t found.{' '}
      <button
        onClick={() => { setTemplateMissing(false); setStep(1); }}
        className="text-accent hover:underline"
      >
        Browse templates
      </button>{' '}
      or build from scratch.
    </p>
    <button onClick={() => setTemplateMissing(false)} className="text-content-tertiary hover:text-content-primary ml-3">
      <X className="h-3.5 w-3.5" />
    </button>
  </div>
)}
```

The "Browse templates" link gives the user a forward path — clicking it scrolls to step 1's template picker section rather than leaving them stranded after dismissal.

#### 3. Fix enforcement label dead-code AND misleading banner copy
**File**: `apps/web/src/app/(dashboard)/policies/new/page.tsx`
**Changes**: Fix line 182 dead-code ternary. Also fix the banner text — templates don't pre-fill enforcement, so the banner shouldn't mention it. Currently it says "Enforcement: Observe" which misleads the user into thinking enforcement is decided.

```typescript
// Before (lines 182-183):
const enfLabel = ENFORCEMENT_LABELS[template.conditions.conditions.length > 0 ? 'advisory' : 'advisory'] ?? 'Observe';
setTemplateBanner(`Pre-filled from template: ${template.name}. Scope: ${scopeLabel}, Enforcement: ${enfLabel}.`);

// After:
setTemplateBanner(`Pre-filled from "${template.name}". Review conditions, then choose enforcement on the next step.`);
```

This accurately describes what happened (template pre-filled conditions) and what to do next (choose enforcement). The dead-code `enfLabel` variable is removed entirely.

#### 4. Template loading skeleton when URL param present
**File**: `apps/web/src/app/(dashboard)/policies/new/page.tsx`
**Changes**: Show brief loading state while templates fetch if `?template=` is in URL. Include step indicator to prevent layout shift.

```typescript
const templateIdParam = searchParams.get('template');
const waitingForTemplate = templateIdParam && templates.length === 0 && !templateError;

if (waitingForTemplate) {
  return (
    <PageTransition>
      <div className="max-w-2xl mx-auto">
        <div className="flex items-center gap-3 mb-8">
          <div className="h-8 w-8 rounded-lg bg-surface-tertiary animate-pulse" />
          <div className="space-y-1.5">
            <div className="h-5 w-32 rounded bg-surface-tertiary animate-pulse" />
            <div className="h-3 w-48 rounded bg-surface-tertiary animate-pulse" />
          </div>
        </div>
        {/* Step indicator skeleton */}
        <div className="flex items-center gap-2 mb-8">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="flex items-center gap-2">
              <div className="h-8 w-8 rounded-full bg-surface-tertiary animate-pulse" />
              {i < 4 && <div className="h-px w-8 bg-surface-tertiary" />}
            </div>
          ))}
        </div>
        <div className="h-64 w-full rounded-xl bg-surface-tertiary animate-pulse" />
      </div>
    </PageTransition>
  );
}
```

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/web tsc --noEmit` passes
- [ ] Suspense boundary wraps `useSearchParams()` usage
- [ ] No dead-code conditional on line 182
- [ ] No `enfLabel` variable referencing dead conditional

#### Manual Verification:
- [ ] Navigate to `/policies/new` directly: wizard renders at step 1 normally
- [ ] Navigate to `/policies/new?template=valid-id`: template pre-fills, banner says "Review conditions, then choose enforcement"
- [ ] Navigate to `/policies/new?template=nonexistent`: persistent dismissible warning appears, dismisses on X click
- [ ] No hydration warnings in console
- [ ] Template loading shows skeleton with step indicator (no layout shift when content loads)

---

## Phase 5: Verification & Cleanup

### Overview
Run type checker across full project, ensure no regressions, verify all `as any` / `as unknown as` are eliminated from target files.

### Implementation:

#### 1. Full TypeScript check
```bash
pnpm --filter @tinyops/web tsc --noEmit
```

#### 2. Grep for remaining violations in ALL target files
```bash
grep -n "as any\|as unknown as\|as Record<string, unknown>" \
  apps/web/src/app/unsubscribe/[token]/page.tsx \
  apps/web/src/hooks/use-rules-data.tsx \
  apps/web/src/app/\(dashboard\)/policies/new/page.tsx \
  apps/web/src/app/\(marketing\)/pricing/page.tsx \
  apps/web/src/app/\(dashboard\)/logs/page.tsx \
  apps/web/src/components/schedules/freeze-window-list.tsx \
  apps/web/src/components/schedules/quick-freeze-popover.tsx \
  apps/web/src/components/schedules/freeze-window-form.tsx
```

Expected: zero results in all files except `rule-utils.ts` (defensive internal casts).

#### 3. Lint check
```bash
pnpm --filter @tinyops/web lint
```

### Tests (write alongside implementation — TDD):

> Use the `manage-tests` skill (planning mode) to generate detailed specs.

#### Unit Tests:
- `getRuleRepo`: correctly extracts repo from conditionConfig/actionConfig, returns null for missing/invalid

#### Integration Tests:
- Billing status context: verify `stripeConfigured` is accessible without casts
- Rules data hook: verify proper typing flows through to consumers

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/web tsc --noEmit` — zero errors
- [ ] `pnpm --filter @tinyops/web lint` — zero new warnings
- [ ] grep for `as any` in target files — zero results
- [ ] grep for `as unknown as` in target files — zero results
- [ ] grep for `as Record<string, unknown>` in target files — zero results (except rule-utils.ts)

#### Manual Verification:
- [ ] Full app starts without console errors
- [ ] Navigate to each affected page, verify no runtime errors
- [ ] Check browser console for React hydration warnings — none

---

## Testing Strategy

Tests are integrated into each phase above. The preferred approach is TDD:
- Phase 1-4: Type safety is verified by the TypeScript compiler itself (`tsc --noEmit`)
- Phase 3: The `getRuleRepo` utility gets a focused unit test
- Phase 5: Full regression verification via type checker + lint + manual walkthrough

---

## Performance Considerations

- **No new network requests**: All fixes use existing data that's already fetched
- **Framer-motion**: Already loaded in affected files. `AnimatePresence` adds ~0 bundle size (it's part of the same package)
- **Spring animations**: GPU-accelerated transforms only (no layout thrash)
- **Suspense boundary**: Adds one React boundary node — negligible overhead
- **`useReducedMotion` hook**: Skips animation calculations entirely for users who prefer it
- **Shimmer pattern on pricing CTAs**: Lighter than skeleton components, uses CSS `animate-pulse` (GPU-composited)
- **Retry debounce**: Prevents users from hammering a failing API endpoint

---

## Quality Rules Compliance

| Rule | Relevant? | How Satisfied |
|------|-----------|---------------|
| QR-001: No sequential loop updates | No | No DB operations in this PR |
| QR-002: All queries must have limits | No | No new queries |
| QR-003: No raw parseInt | No | No parseInt usage added |
| QR-004: JSONB typed access | Yes | Phase 3 removes `as unknown as` casts; `conditionConfig`/`actionConfig` access in `getRuleRepo` retains defensive casting (utility function, not business logic) |
| QR-005: Rate limiting fail-closed | No | No rate-limit implementation changes |
| QR-009: Fire-and-forget logging | No | No new async operations without error handling |
| QR-012: No hardcoded enum strings | Yes | Phase 3 uses imported `RuleMode` and `RuleStatus` types from `@tinyops/shared`. Phase 1 uses `includes()` check against valid PlanType values. |
| QR-013: Centralized config | No | No env var access |
| QR-014: Distinct states | Yes | Phase 2 adds explicit `'rate_limited'` state instead of conflating it with "cleared" (undefined) |

---

## ESLint Rules Compliance

| ESLint Rule | Relevant? | Status |
|-------------|-----------|--------|
| `tinyops/no-parseint-without-validation` | No | No parseInt in frontend changes |
| `tinyops/no-unbounded-query` | No | No DB queries |
| `tinyops/no-await-in-loop` | No | No loops with await |
| `tinyops/no-new-map-without-bounded` | No | Existing Map in rules hook is bounded by API response size |
| `no-restricted-syntax` (process.env) | No | No env access |
| `no-restricted-syntax` (empty catch) | No | No empty catch blocks added |

---

## Changelog

**Include entry:** No
**Reason:** Internal type safety refactoring and micro-interaction polish. No new user-facing features. The loading guards prevent subtle edge-case bugs but aren't a "feature" users would notice in the changelog.

---

## Migration Notes

No database migrations. No API changes. No breaking changes. The `getBillingStatus` type update is additive (adding a field the backend already returns). All changes are frontend-only.

---

## Out-of-Scope Items (Create Issues If Not Already Tracked)

| Item | Tracked By |
|------|-----------|
| Full reduced-motion support across all pages | #442 |
| Frontend test coverage gaps | #448 |
| Comprehensive error state design system | #443 |
| Rules controller pagination/guards | #293 |
| Unsubscribe-all confirmation/undo flow | Create new issue |
| Stagger animation on preference list initial render | Create new issue |
| Keyboard shortcut (N) for "Create another" in policies step 5 | Create new issue |

---

## References

- Original ticket: GitHub issue #464
- Related hydration issue: #442
- Related frontend consistency: #447
- Shared types: `packages/shared/src/types/rule.ts`
- Billing service: `apps/api/src/modules/billing/billing.service.ts:321-339`
- Quality rules: `docs/context/quality-rules.md`
