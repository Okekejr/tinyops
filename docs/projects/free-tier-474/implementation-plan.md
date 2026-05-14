## AI Context Summary

- **Purpose**: Implement the complete free tier — card-free signup, limit enforcement, upgrade prompts, trial option, and conversion analytics
- **Use When**: Building or modifying free tier behavior, upgrade flows, or plan limit enforcement
- **Key Components**: Billing service, signup flow, repo/rule enforcement, upgrade prompt UI, analytics tracking
- **Critical Dependencies**: Stripe (trial periods), existing PLAN_LIMITS, organizations schema, billing status context
- **Common Patterns**: Plan limit enforcement (throw PLAN_LIMIT_EXCEEDED), inline contextual cards, Stripe checkout with return URLs
- **Related Files**: packages/shared/src/constants/limits.ts, apps/api/src/modules/billing/, apps/web/src/hooks/use-upgrade.ts

# Free Tier: Limits, Stripe Checkout (No Card), and Upgrade Prompts

**Issue:** #474  
**Parent:** #451 (Launch distribution strategy)

## Skills To Be Used

- **manage-tests**: Use in Phases 1, 2, 3, 5 for unit and integration test specs

## Overview

Implement the complete free tier experience: card-free signup that bypasses Stripe, enforce limits at friction points with contextual upgrade prompts, offer a 14-day Pro trial as conversion accelerator, and track all upgrade funnel events for optimization.

The codebase already has ~70% of the infrastructure (PLAN_LIMITS, rule enforcement, upgrade modals, Stripe webhooks). This plan fills the gaps: card-free signup flow, repo limit UX, inline prompts replacing modals, trial periods, post-upgrade continuity, and analytics.

## Current State Analysis

### What Already Exists:

- **Plan limits defined** — `packages/shared/src/constants/limits.ts` has `free: { maxRules: 5, maxProtectedRepos: 1, integrations: 2 }`
- **Rule enforcement** — `apps/api/src/modules/rules/rules.service.ts` → `enforceRuleLimit()` throws `PLAN_LIMIT_EXCEEDED`
- **Repo enforcement** — `apps/api/src/modules/pr-health/pr-health.service.ts:962-981` → `enforceProtectedRepoLimit()` already checks `maxProtectedRepos`
- **Integration enforcement** — `apps/api/src/modules/integrations/integrations.service.ts:817-836` → `enforceIntegrationLimit()`
- **Org defaults to free** — `packages/db/src/schema/organizations.ts:11` → `plan` field defaults to `'free'`
- **Signup bypasses billing** — `apps/web/src/lib/auth.ts:94-108` creates org without any Stripe call
- **Existing upgrade UI** — `upgrade-modal.tsx`, `plan-limit-error.tsx`, `plan-limit-banner.tsx`
- **Checkout hook** — `apps/web/src/hooks/use-upgrade.ts` calls `apiClient.createCheckoutSession(priceId)`
- **Billing context** — `apps/web/src/contexts/billing-status-context.tsx` polls billing status
- **Checkout success URL** — Currently hardcoded to `/settings?tab=billing&status=success`
- **No analytics system** — No PostHog, Mixpanel, or event tracking exists

### Key Discoveries:

- Signup already creates orgs on free plan without Stripe (`auth.ts:94-108`)
- No `stripeSubscriptionId` is set for free orgs — this is fine, no Stripe record needed
- The `?plan=pro` URL parameter on signup is stored in localStorage (`tinyops_selected_plan`) but never enforced
- Repo limit: `executeSwitch()` calls `deactivatePack()` BEFORE `activatePack()`, so free users switching repos will never hit the limit (they go from 1→0→1). The limit only fires on FIRST activation when the user already has a repo via another pack.
- `getBillingStatus()` already handles free users correctly (skips Stripe call when no `stripeSubscriptionId`, returns full response) — no changes needed there
- The `plan-limit-banner.tsx` already shows at 80% usage — it just needs wiring to more locations
- Checkout success/cancel URLs don't preserve the user's original intent
- The existing `logBillingEvent` method signature is: `logBillingEvent(orgId, eventType, description, stripeEventId?, metadata?)` — NOT `recordBillingEvent`

## What We're NOT Doing

- No changes to the 4-tier plan structure (free/pro/team/business)
- No changes to existing limit values (5 rules, 1 repo, 2 integrations for free)
- No implementation of "Community Slack support" auto-join (tracked separately)
- No changes to existing paid checkout flow — only free signup and trial addition
- No self-hosted analytics platform — lightweight custom event tracking only
- No lifecycle email campaigns (day-2, limit-approaching, trial-ending emails) — tracked as a follow-up to this issue

## Implementation Approach

**Strategy:** Work from the backend out. First ensure the data model and enforcement are solid, then build the frontend experience layer-by-layer: proactive warnings → limit enforcement UX → upgrade prompts → trial option → analytics.

**Key decisions:**
1. Free users do NOT get a Stripe subscription record — their `plan: 'free'` in the org table is sufficient
2. Analytics will be a lightweight custom implementation (DB-backed events table) — no third-party dependency
3. Trial periods use Stripe's native `trial_period_days` with `payment_method_collection: 'if_required'` (no card at trial start)
4. Upgrade prompts are inline contextual cards, not modals (Linear pattern)
5. Post-upgrade return uses URL query params (primary) + localStorage with TTL (fallback) — not sessionStorage (lost on mobile backgrounding/new tabs)
6. `getNextTier()` helper lives in `packages/shared/src/constants/limits.ts` alongside PLAN_LIMITS (shared across all services)

---

## Phase 1: Free Signup Flow & Subscription Record

### Overview
Ensure the free signup flow works end-to-end without any Stripe interaction, and that free users have a valid, queryable subscription state.

### Implementation:

#### 1. Validate Free Signup Path (Confirm No Blockers)
**File:** `apps/web/src/lib/auth.ts`
**Changes:** Verify that `findOrCreateOrgForUser()` at line 94-108 creates the org with correct defaults. No changes needed — the org already defaults to `plan: 'free'`, `paymentStatus: 'active'`.

**Verification:** The organization record after signup should have:
- `plan = 'free'`
- `paymentStatus = 'active'`
- `stripeCustomerId = null`
- `stripeSubscriptionId = null`

#### 2. Remove `?plan=` Parameter From Free Signup
**File:** `apps/web/src/app/(auth)/signup/_components/signup-form.tsx`
**Changes:** Remove the logic that stores `tinyops_selected_plan` in localStorage (line ~54-56). If a user arrives at signup from the pricing page with `?plan=pro`, they should complete signup on free first, then be prompted to upgrade post-onboarding (not during signup).

```typescript
// REMOVE: localStorage.setItem('tinyops_selected_plan', plan);
// The free flow should never redirect to checkout during signup.
```

#### 3. Post-Signup Plan Upgrade Prompt (Deferred Checkout)
**File:** `apps/web/src/app/(dashboard)/onboarding/page.tsx`
**Changes:** After onboarding completes, if the user arrived with `?plan=pro|team` (stored in URL search params, not localStorage), show a one-time upgrade suggestion on the dashboard. This is NOT a gate — it's a suggestion.

**New file:** `apps/web/src/components/billing/post-signup-upgrade-card.tsx`

```typescript
interface PostSignupUpgradeCardProps {
  suggestedPlan: 'pro' | 'team' | 'business';
  onDismiss: () => void;
  onUpgrade: () => void;
}

export function PostSignupUpgradeCard({ suggestedPlan, onDismiss, onUpgrade }: PostSignupUpgradeCardProps) {
  return (
    <motion.div
      initial={{ opacity: 0, y: -4 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -4 }}
      transition={{ duration: 0.3, delay: 0.5 }}
      className="mb-6 p-4 rounded-lg bg-gradient-to-r from-indigo-500/5 to-purple-500/5 border border-indigo-500/10"
    >
      <div className="flex items-start justify-between">
        <div>
          <p className="text-sm font-medium">Unlock more with {suggestedPlan}</p>
          <p className="text-xs text-muted-foreground mt-1">
            You were checking out {suggestedPlan}. Ready to unlock faster checks, more repos, and all integrations?
          </p>
        </div>
        <button onClick={onDismiss} className="text-muted-foreground hover:text-foreground p-1">
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
      <div className="mt-3 flex items-center gap-3">
        <button onClick={onUpgrade} className="btn-primary btn-sm">
          Upgrade to {suggestedPlan}
        </button>
        <button onClick={onDismiss} className="text-xs text-muted-foreground hover:text-foreground min-h-[44px] px-2">
          Maybe later
        </button>
      </div>
    </motion.div>
  );
}
```

**Visual spec:**
- Top-of-dashboard banner (not a floating card), max-width inherited from dashboard layout
- Subtle gradient mesh background (`from-indigo-500/5 to-purple-500/5`) — feels like a gift, not a sales pitch
- Fades in 300ms after dashboard content loads (0.5s delay prevents competing with initial render)
- Reuses `UpgradePromptCard` patterns: same gradient direction, same Framer Motion, same touch targets
- Dismissible via X or "Maybe later" (both have 44px minimum touch target)

This card appears once on the dashboard after first login if `?plan=` was in the signup URL. It's dismissible and stored in localStorage (`tinyops_post_signup_upgrade_shown: true`) so it never reappears — even across sessions or mobile backgrounding.

#### 4. Billing Status Endpoint — Verify Only (No Changes Needed)
**File:** `apps/api/src/modules/billing/billing.service.ts`
**Status:** ALREADY WORKS. `getBillingStatus()` at lines 210-338 already handles free users correctly — it skips Stripe API calls when `org.stripeSubscriptionId` is null, and returns a full response with `hasStripeCustomer: false`, `hasActiveSubscription: false`. No code changes needed here.

**Verification only:** Confirm the response includes all fields the frontend expects:
- `plan`, `usage`, `hasStripeCustomer: false`, `hasActiveSubscription: false`
- Add `trialEligible: true` to the response for free users who have never trialed (needed by Phase 5 trial CTAs):

```typescript
// Add to the response object in getBillingStatus():
trialEligible: org.plan === 'free' ? !(await this.hasOrgUsedTrial(orgId)) : false,
trialEndsAt: org.trialEndsAt ?? null,
```

#### 5. Upfront Limit Communication During Onboarding
**File:** `apps/web/src/app/(dashboard)/onboarding/page.tsx`
**Changes:** After completing any onboarding flow, before redirecting to dashboard, show a brief "Your Free Plan" summary so users know their allocation upfront (not just when they hit a wall):

**New file:** `apps/web/src/components/billing/free-plan-summary.tsx`

```typescript
interface FreePlanSummaryProps {
  onContinue: () => void;
}

export function FreePlanSummary({ onContinue }: FreePlanSummaryProps) {
  return (
    <div className="max-w-md mx-auto text-center space-y-4">
      <h2 className="text-lg font-medium">Your Free plan is ready</h2>
      <p className="text-sm text-muted-foreground">
        You have everything you need to protect your most important repo.
      </p>
      <div className="grid grid-cols-3 gap-3 text-center">
        <div className="p-3 rounded-lg bg-muted/50">
          <div className="text-xl font-semibold">5</div>
          <div className="text-xs text-muted-foreground">rules</div>
        </div>
        <div className="p-3 rounded-lg bg-muted/50">
          <div className="text-xl font-semibold">1</div>
          <div className="text-xs text-muted-foreground">protected repo</div>
        </div>
        <div className="p-3 rounded-lg bg-muted/50">
          <div className="text-xl font-semibold">2</div>
          <div className="text-xs text-muted-foreground">integrations</div>
        </div>
      </div>
      <p className="text-xs text-muted-foreground">
        Rules check every 15 minutes. Upgrade anytime for faster checks and more repos.
      </p>
      <button onClick={onContinue} className="btn-primary w-full">
        Go to dashboard
      </button>
    </div>
  );
}
```

This screen appears once after onboarding completion (before dashboard redirect). It frames limits as generous, not restrictive. Stored in localStorage (`tinyops_free_summary_shown: true`) so it never repeats — even if the user backgrounds the app on mobile and sessionStorage is cleared.

#### 6. First Rule "Next Check" Countdown
**File:** `apps/web/src/components/rules/rule-detail-header.tsx` (or equivalent)
**Changes:** After rule creation on free plan, show when the first check will run:

```typescript
{plan === 'free' && rule.lastExecutedAt === null && (
  <div className="text-xs text-muted-foreground flex items-center gap-1.5">
    <Clock className="h-3 w-3" />
    <span>First check in ~{minutesUntilNextPoll} min</span>
    <span className="text-border">·</span>
    <span>Pro checks every 5 min</span>
  </div>
)}
```

This prevents the "is it broken?" moment when free users create their first rule and see nothing happen for 15 minutes.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `findOrCreateOrgForUser()`: org created with `plan: 'free'`, `paymentStatus: 'active'`, no Stripe IDs
- `getBillingStatus()`: returns valid response including `trialEligible: true` for new free org
- `PostSignupUpgradeCard`: renders with correct plan, dismisses correctly, only shows once
- `FreePlanSummary`: renders all three resource cards (5 rules, 1 repo, 2 integrations)
- First-check countdown: calculates correct minutes, hidden after first execution

#### Integration Tests:
- Full signup flow (credentials): creates org, redirects to onboarding, no Stripe calls made
- Full signup flow (GitHub OAuth): same verification
- Billing status endpoint returns 200 for free org with `trialEligible: true`
- Existing `signup-form.test.ts` plan selection test: update to reflect removed localStorage behavior

### Success Criteria:

#### Automated Verification:
- [ ] Tests written and passing
- [ ] Linting passes
- [ ] Type checking passes
- [ ] No Stripe API calls during free signup (verify with Stripe test mode logs)
- [ ] Existing signup form test updated (previously tested localStorage plan storage)

#### Manual Verification:
- [ ] Sign up with email → land on onboarding → no payment prompt
- [ ] Sign up with GitHub → same flow
- [ ] After onboarding: "Your Free plan is ready" summary appears (5 rules, 1 repo, 2 integrations)
- [ ] Click "Go to dashboard" → lands on dashboard, summary never reappears
- [ ] `/api/billing/status` returns valid JSON with `trialEligible: true` for new free user
- [ ] Settings > Billing tab shows "Free" plan with usage meters, no errors
- [ ] After first rule creation: "First check in ~X min · Pro checks every 5 min" shown
- [ ] After first execution: countdown disappears

---

## Phase 2: Repo Limit Enforcement UX

### Overview
The backend enforces `maxProtectedRepos` in `activatePack()`, but the repo-SWITCH flow calls `deactivatePack()` first (dropping count to 0), so free users switching repos never hit the limit. The limit only fires on FIRST activation when a user already has an active repo via another mechanism. This phase adds a pre-flight client-side check and the shared `UpgradePromptCard` component for use across all friction points.

**Key insight:** For free users (1 repo limit), the repo limit manifests as: "you can only have 1 repo monitored at a time." The switch flow already respects this by deactivating first. The upgrade prompt for repos should appear when the user WANTS to monitor multiple repos SIMULTANEOUSLY — not during a switch.

### Implementation:

#### 1. Add `getNextTier` to Shared Package
**File:** `packages/shared/src/constants/limits.ts`
**Changes:** Add shared helper used by all services:

```typescript
export function getNextTier(plan: PlanType): PlanType {
  const tiers: PlanType[] = ['free', 'pro', 'team', 'business'];
  const idx = tiers.indexOf(plan);
  return tiers[Math.min(idx + 1, tiers.length - 1)];
}
```

#### 2. Improve Error Response for Repo Limit
**File:** `apps/api/src/modules/pr-health/pr-health.service.ts`
**Changes:** Import `getNextTier` from shared and enhance error details in `enforceProtectedRepoLimit()`:

```typescript
import { getNextTier, PLAN_LIMITS } from '@tinyops/shared';

// In enforceProtectedRepoLimit():
throw new AppException({
  code: 'PLAN_LIMIT_EXCEEDED',
  message: `Your plan allows ${limit} protected repo${limit === 1 ? '' : 's'}. Upgrade for more.`,
  status: HttpStatus.FORBIDDEN,
  details: {
    resource: 'protectedRepos',
    currentCount: count,
    limit,
    nextTier: getNextTier(orgPlan),
    nextTierLimit: PLAN_LIMITS[getNextTier(orgPlan)].maxProtectedRepos,
  },
});
```

#### 3. Frontend Pre-Flight Repo Prompt
**File:** `apps/web/src/components/pr-health/repo-switcher.tsx`
**Changes:** The upgrade prompt for repos shows in the repo switcher UI as informational (communicating that free plan = 1 repo at a time, upgrade for simultaneous multi-repo monitoring). This is NOT an error handler — it's proactive messaging.

Around line 425 where the plan limit message already shows:

```typescript
{plan === 'free' && (
  <div className="text-xs text-muted-foreground px-3 py-2 border-t border-border">
    <span>Free plan: 1 repo at a time. </span>
    <button
      onClick={() => router.push('/settings?tab=billing')}
      className="text-indigo-400 hover:text-indigo-300 transition-colors"
    >
      Upgrade for multi-repo monitoring
    </button>
  </div>
)}
```

For the actual `POST /api/pr-health/activate` error (first activation only), show the full upgrade card inline in the PR Health setup page.

#### 4. Create Shared Upgrade Prompt Card Component
**New file:** `apps/web/src/components/billing/upgrade-prompt-card.tsx`

This is the reusable inline contextual card used at ALL friction points:

```typescript
interface UpgradePromptCardProps {
  resource: 'rules' | 'repos' | 'integrations' | 'team';
  currentUsage: number;
  limit: number;
  nextTier: string;
  nextTierLimit: number | -1;
  trialAvailable?: boolean;
  onUpgrade: () => void;
  onStartTrial?: () => void;
  onDismiss: () => void;
  reassurance?: string;
  socialProof?: string;
}
```

**UX spec:**
- Inline card (NOT modal) — appears where the blocked action would render
- **Animation:** Use Framer Motion (already in project), NOT CSS max-height. Entrance: `initial={{ opacity: 0, height: 0, y: -8 }}` → `animate={{ opacity: 1, height: 'auto', y: 0 }}` with `transition={{ duration: 0.3, ease: [0.25, 0.46, 0.45, 0.94] }}`. Respects `prefers-reduced-motion` via Framer's `useReducedMotion()` hook (instant state change when reduced motion preferred).
- Brand gradient border: `dark:from-indigo-500/50 dark:to-purple-500/50` (50% opacity in dark mode for WCAG 3:1 contrast; 20% in light mode). Computed: indigo-500 at 50% on zinc-900 = ~3.2:1, meeting the 3:1 minimum for non-text UI components. Light mode: 20% on white = sufficient contrast.
- Dark mode: `bg-zinc-900/90 border-zinc-700/60`
- Icon: `Zap` (lightning bolt — avoids conflict with existing `Sparkles` usage for changelog)
- Title: benefit-focused ("Multi-repo monitoring" / "More rules" / "All integrations")
- Body: "Free plans include {limit}. Upgrade to Pro for {nextTierLimit}."
- **Social proof line** (optional): "Pro teams typically monitor 4-8 repos" / "Most teams outgrow 5 rules within a week."
- **CTA hierarchy:** Primary = "Upgrade to Pro" (direct checkout via `useUpgrade`, NOT navigation to pricing page). Secondary = "Try Pro free for 14 days" (trial CTA, if available). Tertiary = "Compare all plans →" (text link to pricing page).
- **Loading state:** On CTA click, button immediately shows spinner + "Opening checkout..." text. Card becomes `pointer-events-none` on other controls. Uses internal `isRedirecting` state.
- **Error state:** If checkout creation fails, show inline error on the card itself ("Could not connect. Try again.") with retry button. Card does NOT dismiss on error.
- Dismiss: "Not now" text button (min-h-[44px] min-w-[44px] padding for mobile touch targets). Shows micro-confirmation: "Got it. You can upgrade anytime from Settings."
- Reassurance line: "Your existing {resource} continue working normally."
- **Shimmer hover effect** on primary CTA: CSS keyframe animation (not transition) triggered by hover — `@keyframes shimmer { from { transform: translateX(-100%); } to { transform: translateX(100%); } }` with `animation: shimmer 0.6s ease forwards` on `:hover::after`.

**Accessibility spec:**
- Container: `role="region"` + `aria-label="Plan limit reached — upgrade options"` + `tabIndex={-1}`
- On mount: `ref.focus()` moves focus to card container. Store `document.activeElement` before mount for return focus.
- `onKeyDown`: Escape key triggers `onDismiss` and returns focus to previous element
- Usage indicator: `aria-label={\`${currentUsage} of ${limit} ${resource} used\`}`
- All buttons: proper `aria-label` when text is ambiguous
- `aria-live="polite"` wrapper announces card appearance to screen readers
- `prefers-reduced-motion`: all animations disabled (instant opacity change only)

#### 5. Dismissal Frequency Control
**New file:** `apps/web/src/hooks/use-upgrade-prompt.ts`

```typescript
interface UseUpgradePromptOptions {
  resource: string;
  promptType: 'soft' | 'hard';
  cooldownDays?: number;   // default: 7 for soft, 0 for hard
}

function useUpgradePrompt(options: UseUpgradePromptOptions) {
  // Returns: { shouldShow, dismiss, recordImpression }
  // 
  // CRITICAL DISTINCTION:
  // - 'hard' prompts (at actual limit): ALWAYS show. The user cannot perform
  //   the action, so they MUST see feedback. Dismissal only hides the expanded
  //   card — a compact one-liner remains: "Limit reached. [Upgrade]"
  // - 'soft' prompts (proactive warnings, 80% banners): respect cooldown.
  //   Uses localStorage with timestamps:
  //   - Max 1 show per session (sessionStorage counter)
  //   - Max 1 show per 7 days after dismissal (localStorage timestamp)
  //   - After cooldown expires: sidebar usage pill changes from muted to amber
  //     (user finds upgrade on their terms, no repeat prompt popup)
}
```

**Key behavior:** Hard limit enforcement NEVER suppresses feedback. If user dismissed the card yesterday and hits the same limit today, they see a compact notice: "You've reached your rule limit. [Upgrade] [Compare plans]" — one line, always visible when at 100% usage. The full expanded card with social proof/trial CTA respects the cooldown.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `getNextTier()` in shared package: correctly maps free→pro, pro→team, team→business, business→business
- `enforceProtectedRepoLimit()`: enriched error details include `nextTier` and `nextTierLimit`
- `UpgradePromptCard`: renders all variants (rules, repos, integrations), fires callbacks correctly
- `UpgradePromptCard`: loading state shows on CTA click, card becomes non-interactive
- `UpgradePromptCard`: error state renders inline (not toast), retry button works
- `UpgradePromptCard`: keyboard Escape triggers onDismiss, focus returns to previous element
- `UpgradePromptCard`: aria-live announces card appearance
- `useUpgradePrompt`: 'hard' type always shows (never suppressed), 'soft' respects cooldown
- `useUpgradePrompt`: compact one-liner shows after hard prompt dismissed (not full suppression)

#### Integration Tests:
- `POST /api/pr-health/activate` with free plan and existing active repo → returns 403 with structured details
- Note: `POST /api/pr-health/switch-repo` does NOT trigger limit (deactivates first) — verify this in test
- Repo switcher shows "1 repo at a time" messaging with upgrade link for free users
- `UpgradePromptCard` accessible: focus management, screen reader announcements

### Success Criteria:

#### Automated Verification:
- [ ] Tests written and passing
- [ ] Linting passes
- [ ] Type checking passes
- [ ] `UpgradePromptCard` renders in all states: default, loading, error, dismissed
- [ ] Accessibility: all ARIA attributes present, keyboard navigation works
- [ ] Dark mode contrast: gradient border at 40% opacity meets 3:1 minimum

#### Manual Verification:
- [ ] Free user repo switcher shows "1 repo at a time. Upgrade for multi-repo" text
- [ ] Free user attempting first activation when already active → sees inline upgrade card
- [ ] Card loading state: CTA shows spinner + "Opening checkout..." on click
- [ ] Card error state: shows inline retry message (not toast)
- [ ] Card is dismissible via "Not now" button or Escape key
- [ ] After dismiss: compact "Limit reached. [Upgrade]" one-liner remains visible
- [ ] "Upgrade to Pro" button triggers direct checkout (not pricing page navigation)
- [ ] Dark mode renders correctly with visible gradient borders
- [ ] VoiceOver announces card appearance and options

---

## Phase 3: Rule Limit Upgrade Prompt (Inline)

### Overview
Replace the existing modal-based upgrade prompt for rules with an inline contextual card, and add proactive warnings before hitting the wall.

### Implementation:

#### 1. Proactive Warning at 80% (4/5 Rules)
**File:** `apps/web/src/components/dashboard/plan-limit-banner.tsx`
**Changes:** This component already shows at 80% usage. Ensure it's rendered in the rules list page header (not just in pack discovery).

**File:** `apps/web/src/app/(dashboard)/rules/page.tsx` (or rules layout)
**Changes:** Add `<PlanLimitBanner>` at the top of the rules list when usage >= 80%:

```typescript
{rulesCount >= Math.ceil(maxRules * 0.8) && (
  <PlanLimitBanner
    context="activated"
    currentCount={rulesCount}
    limit={maxRules}
  />
)}
```

#### 2. Rule Creation Gate — Inline Card
**File:** `apps/web/src/app/(dashboard)/rules/new/page.tsx` (or rule creation form)
**Changes:** Before rendering the rule creation form, check if at limit:

```typescript
if (rulesCount >= maxRules) {
  return (
    <UpgradePromptCard
      resource="rules"
      currentUsage={rulesCount}
      limit={maxRules}
      nextTier="pro"
      nextTierLimit={PLAN_LIMITS.pro.maxRules}
      trialAvailable={!hasUsedTrial}
      onUpgrade={() => upgrade('pro', 'monthly')}
      onStartTrial={() => startTrial()}
      onDismiss={() => router.back()}
      reassurance="Your existing 5 rules continue running normally."
    />
  );
}
```

#### 3. Deprecate Modal-Based Upgrade Prompt
**File:** `apps/web/src/components/pr-health/upgrade-modal.tsx`
**Changes:** Keep the file but add a deprecation comment. Replace usages with `UpgradePromptCard` incrementally. The modal is still used in PR Health context — replace it there too with the inline card.

#### 4. Usage Indicator in Rules Page Header
**File:** `apps/web/src/app/(dashboard)/rules/page.tsx`
**Changes:** Add a color-coded usage pill next to the page title:

```typescript
<div className="flex items-center gap-2">
  <h1>Rules</h1>
  {maxRules !== -1 && (
    <span
      role="status"
      aria-label={`${rulesCount} of ${maxRules} rules used`}
      className={cn(
        "text-xs px-2 py-0.5 rounded-full",
        rulesCount < Math.ceil(maxRules * 0.6) && "text-muted-foreground bg-muted",
        rulesCount >= Math.ceil(maxRules * 0.6) && rulesCount < maxRules && "text-amber-600 dark:text-amber-400 bg-amber-500/10",
        rulesCount >= maxRules && "text-red-600 dark:text-red-400 bg-red-500/10",
      )}
    >
      {rulesCount}/{maxRules}{rulesCount >= maxRules ? ' (limit reached)' : ''}
    </span>
  )}
</div>
```

**Color tiers:** Default/muted at 0-59%, amber at 60-99%, red at 100%. At 100%, appends "(limit reached)" with inline upgrade link. Screen readers announce the full context via `role="status"` + `aria-label`.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- Rule creation page: shows `UpgradePromptCard` when at limit, shows form when below limit
- Usage pill: renders correct count, hidden for unlimited plans
- `PlanLimitBanner`: renders in rules context at 80% threshold

#### Integration Tests:
- Create 5 rules on free plan → attempt 6th → see inline card (not modal)
- Dismiss card → navigate away → return → card doesn't reappear (session)

### Success Criteria:

#### Automated Verification:
- [ ] Tests written and passing
- [ ] Linting passes
- [ ] Type checking passes
- [ ] No remaining references to upgrade-modal in rule creation flow

#### Manual Verification:
- [ ] Free user with 4 rules sees amber "4/5" banner
- [ ] Free user with 5 rules sees inline upgrade card on rule creation page
- [ ] Card shows "Try Pro free for 14 days" option
- [ ] Existing rules page shows "3/5" pill in header
- [ ] Unlimited plan users never see pill or banner

---

## Phase 4: Post-Upgrade Continuity (Return Flow)

### Overview
When a user hits a limit, clicks upgrade, completes Stripe checkout, they should return to the exact action they were attempting — not a generic billing page.

### Implementation:

#### 1. Preserve Intent Before Checkout (Dual Strategy)
**File:** `apps/web/src/hooks/use-upgrade.ts`
**Changes:** Use URL query params (primary, survives new tabs/mobile) + localStorage with 30-min TTL (fallback for richer context):

```typescript
export function useUpgrade() {
  const upgrade = async (plan: string, period: string, returnIntent?: UpgradeIntent) => {
    if (returnIntent) {
      // localStorage with TTL — survives mobile backgrounding, cross-tab
      localStorage.setItem('tinyops_upgrade_intent', JSON.stringify({
        ...returnIntent,
        expiresAt: Date.now() + 30 * 60 * 1000, // 30 min TTL
      }));
    }
    // Pass returnPath in the success URL query params (primary mechanism)
    const successUrl = returnIntent
      ? `/settings?tab=billing&status=success&returnTo=${encodeURIComponent(returnIntent.returnPath)}`
      : undefined;
    const { url } = await apiClient.createCheckoutSession(priceId, { successUrl });
    window.location.href = url;
  };
}

interface UpgradeIntent {
  action: 'create-rule' | 'connect-repo' | 'add-integration' | 'add-member';
  returnPath: string;
  context?: Record<string, string>;
}
```

#### 2. Pass Dynamic Success URL to Checkout (With Strict Validation)
**File:** `apps/api/src/modules/billing/billing.service.ts`
**Changes:** Accept an optional `successUrl` parameter with strict open-redirect prevention:

```typescript
async createCheckoutSession(orgId: string, priceId: string, options?: { successUrl?: string }) {
  // ...existing logic...
  const resolvedSuccessUrl = options?.successUrl
    ? `${appConfig.frontendUrl}${options.successUrl}`
    : `${appConfig.frontendUrl}/settings?tab=billing&status=success`;

  const session = await this.stripe.checkout.sessions.create({
    // ...existing params...
    success_url: resolvedSuccessUrl,
    cancel_url: `${appConfig.frontendUrl}/settings?tab=billing&status=cancelled`,
  });
}
```

**File:** `apps/api/src/modules/billing/billing.controller.ts`
**Changes:** Accept `successUrl` with strict validation preventing open redirect:

```typescript
// Whitelist of allowed return path prefixes
const ALLOWED_RETURN_PREFIXES = ['/settings', '/rules', '/pr-health', '/integrations', '/dashboard'];

const checkoutSchema = z.object({
  priceId: z.string().min(1),
  successUrl: z.string()
    .max(200)
    .regex(/^\/[a-zA-Z0-9\-_/?&=%]+$/, 'Invalid URL format')
    .refine(
      (url) => !url.startsWith('//') && !url.includes('://') && !url.includes('\\'),
      'URL must be a safe relative path'
    )
    .refine(
      (url) => ALLOWED_RETURN_PREFIXES.some(prefix => url.startsWith(prefix)),
      'URL must match an allowed application path'
    )
    .optional(),
  withTrial: z.boolean().optional(),
});
```

**Security:** This prevents open redirects via:
1. Regex: only allows `[a-zA-Z0-9\-_/?&=%]` after the leading `/`
2. Rejects `//`, `://`, and `\` (protocol-relative and escape sequences)
3. Whitelist: must start with one of the known app route prefixes

#### 3. Handle Return After Upgrade
**New file:** `apps/web/src/hooks/use-post-upgrade-return.ts`

```typescript
export function usePostUpgradeReturn() {
  const router = useRouter();

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('status') !== 'success') return;

    // Primary: URL param (survives all scenarios)
    const returnTo = params.get('returnTo');

    // Fallback: localStorage with TTL check
    let intent: UpgradeIntent | null = null;
    const raw = localStorage.getItem('tinyops_upgrade_intent');
    if (raw) {
      localStorage.removeItem('tinyops_upgrade_intent');
      const parsed = JSON.parse(raw);
      if (parsed.expiresAt > Date.now()) {
        intent = parsed;
      }
    }

    const targetPath = returnTo || intent?.returnPath;
    if (!targetPath) return;

    // Navigate immediately — show success state on the destination page
    router.push(targetPath);
  }, []);
}
```

**No setTimeout:** Navigation happens immediately. Success feedback is shown on the destination page via a `justUpgraded` context flag (see below).

**Webhook latency handling:** On `?status=success`, the billing status context immediately triggers a `refresh()` call (existing method). Until the webhook arrives and updates the plan (can take 1-30s), the context treats the user as upgraded optimistically (15s grace window). If the billing status still shows `free` after 15s of polling (every 2s), show: "Your upgrade is being processed — this usually takes a few seconds." This prevents the jarring experience of seeing "Pro unlocked" followed by a limit enforcement card because the webhook hasn't arrived yet.

#### 4. Post-Upgrade Celebration on Destination Page
**File:** `apps/web/src/contexts/upgrade-context.tsx` (new)

```typescript
'use client';
import { useSearchParams } from 'next/navigation';

const UpgradeContext = createContext<{ justUpgraded: boolean; clearUpgraded: () => void }>({
  justUpgraded: false,
  clearUpgraded: () => {},
});

export function UpgradeProvider({ children }: { children: React.ReactNode }) {
  const searchParams = useSearchParams(); // Next.js hook — SSR safe
  const [justUpgraded, setJustUpgraded] = useState(false);

  useEffect(() => {
    if (searchParams.get('status') === 'success') {
      setJustUpgraded(true);
      setTimeout(() => setJustUpgraded(false), 5000);
    }
  }, [searchParams]);

  return (
    <UpgradeContext.Provider value={{ justUpgraded, clearUpgraded: () => setJustUpgraded(false) }}>
      {children}
    </UpgradeContext.Provider>
  );
}
```

**Note:** Uses Next.js `useSearchParams()` instead of raw `window.location.search` to avoid SSR hydration mismatches and stay consistent with App Router patterns.

On destination pages (e.g., rule creation), check `justUpgraded` and show a branded micro-celebration:
```typescript
{justUpgraded && (
  <motion.div
    initial={{ opacity: 0, scale: 0.98 }}
    animate={{ opacity: 1, scale: 1 }}
    exit={{ opacity: 0 }}
    transition={{ duration: 0.4, ease: [0.25, 0.46, 0.45, 0.94] }}
    className="flex items-center gap-2 text-sm mb-3"
  >
    <motion.div
      initial={{ scale: 0.8, opacity: 0 }}
      animate={{ scale: 1, opacity: 1 }}
      transition={{ delay: 0.1, duration: 0.3 }}
    >
      <Zap className="h-4 w-4 text-indigo-400" />
    </motion.div>
    <span className="text-indigo-400 font-medium">Pro unlocked.</span>
    <span className="text-muted-foreground">Let's pick up where you left off.</span>
  </motion.div>
)}
```

**Design rationale:** The celebration is more than plain text (Zap icon with scale entrance, slight container scale-up) but less than confetti/fireworks (dev tool genre). The icon pulse creates a moment of delight without being distracting. Auto-clears after 5 seconds. Respects `useReducedMotion` (instant opacity only).

#### 5. Wire Up Intent in Upgrade Prompt Card
**File:** `apps/web/src/components/billing/upgrade-prompt-card.tsx`
**Changes:** The `onUpgrade` callback in each usage site passes the return intent:

```typescript
// In rule creation page:
onUpgrade={() => upgrade('pro', 'monthly', {
  action: 'create-rule',
  returnPath: '/rules/new',
})}

// In repo switcher:
onUpgrade={() => upgrade('pro', 'monthly', {
  action: 'connect-repo',
  returnPath: '/pr-health?action=switch',
})}
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `useUpgrade`: stores intent in localStorage with TTL, constructs successUrl with returnTo param
- `usePostUpgradeReturn`: reads `returnTo` from URL params (primary), falls back to localStorage, clears storage, triggers navigation
- `usePostUpgradeReturn`: expired localStorage intent (>30 min) is ignored
- `createCheckoutSession`: uses custom successUrl when provided
- Security: rejects `//evil.com` (protocol-relative), `\evil.com` (backslash), URLs with `://`
- Security: rejects paths not matching allowed prefixes (`/admin`, `/api`, etc.)
- Security: accepts valid paths (`/rules/new`, `/settings?tab=billing&status=success&returnTo=%2Frules%2Fnew`)
- `UpgradeProvider`: sets `justUpgraded` on success status, auto-clears after 5s

#### Integration Tests:
- Full flow: hit rule limit → click upgrade → mock Stripe return with `?returnTo=/rules/new` → verify redirect
- Cancel flow: no intent consumed, user stays on billing page
- Missing intent (no returnTo, no localStorage): stays on billing tab (graceful fallback)
- Cross-tab: intent encoded in URL survives new tab (primary mechanism)
- Expired localStorage: falls through to URL param or billing tab

### Success Criteria:

#### Automated Verification:
- [ ] Tests written and passing
- [ ] Linting passes
- [ ] successUrl: regex validation (`/^\/[a-zA-Z0-9\-_/?&=%]+$/`), rejects `//`, `\`, `://`
- [ ] successUrl: whitelist check against allowed path prefixes
- [ ] No open redirect vulnerability (verified via security unit tests)
- [ ] localStorage intent expires after 30 minutes (TTL check test)

#### Manual Verification:
- [ ] Hit rule limit → upgrade → Stripe → return → land on rule creation page with "Pro unlocked" message
- [ ] Hit repo limit → upgrade → Stripe → return → land on repo switcher
- [ ] Cancel checkout → return to billing settings (not the action page)
- [ ] Open checkout in new tab → complete → still redirects correctly (URL param mechanism)
- [ ] Wait 31 minutes with checkout open → complete → falls back to billing tab (localStorage expired)
- [ ] Post-upgrade celebration message appears then fades after 5s

---

## Phase 5: 14-Day Pro Trial

### Overview
Offer a free 14-day Pro trial at upgrade prompts. Uses Stripe's native `trial_period_days` with `payment_method_collection: 'if_required'` so NO credit card is needed to start. Dramatically increases conversion vs hard paywall (Linear/Notion pattern).

**Critical decision:** Trial does NOT require a credit card. Users click "Try Pro free" → Stripe checkout with $0 → trial starts. Before trial ends, we prompt them to add a payment method. If no card is on file at expiry, the subscription cancels and org downgrades to free.

### Implementation:

#### 1. Add Trial Support to Checkout (Race-Condition Safe)
**File:** `apps/api/src/modules/billing/billing.service.ts`
**Changes:** Add `withTrial` option with Redis lock to prevent double-trial race condition:

```typescript
async createCheckoutSession(
  orgId: string, 
  priceId: string, 
  options?: { successUrl?: string; withTrial?: boolean }
) {
  let trialDays: number | undefined;

  if (options?.withTrial) {
    // Acquire Redis lock to prevent TOCTOU race on concurrent "Start Trial" clicks
    if (this.redis) {
      const lockKey = `trial:start:${orgId}`;
      const acquired = await this.redis.set(lockKey, '1', 'EX', 30, 'NX');
      if (!acquired) {
        throw new AppException({
          code: 'TRIAL_ALREADY_STARTING',
          message: 'Please wait a moment before trying again.',
          status: HttpStatus.CONFLICT,
        });
      }
    } else {
      this.logger.warn(`Redis unavailable — trial lock skipped for org ${orgId}, relying on DB check`);
    }

    const hasUsedTrial = await this.hasOrgUsedTrial(orgId);
    if (!hasUsedTrial) {
      trialDays = 14;
    }
  }

  const session = await this.stripe.checkout.sessions.create({
    // ...existing params...
    payment_method_collection: trialDays ? 'if_required' : 'always',
    subscription_data: {
      metadata: { orgId },
      ...(trialDays ? { trial_period_days: trialDays } : {}),
    },
    success_url: resolvedSuccessUrl,
    cancel_url: `${appConfig.frontendUrl}/settings?tab=billing&status=cancelled`,
  });

  return { url: session.url };
}

private async hasOrgUsedTrial(orgId: string): Promise<boolean> {
  const db = getDb();
  const events = await db
    .select({ id: billingEvents.id })
    .from(billingEvents)
    .where(
      and(
        eq(billingEvents.orgId, orgId),
        eq(billingEvents.eventType, 'trial_started'),
      )
    )
    .limit(1);
  return events.length > 0;
}
```

**Race condition prevention:** Redis `SETNX` with 30s TTL ensures only one concurrent trial-start request per org can pass the eligibility check. On checkout session creation failure, explicitly release the lock (`this.redis.del(lockKey)` in catch block) so the user can retry immediately. On success, the lock auto-expires after 30s — the Stripe session itself is the real guard (the `trial_started` billing event, written on webhook, prevents future trials permanently).

#### 2. Track Trial Start (Correct Method Name)
**File:** `apps/api/src/modules/billing/billing.service.ts`
**Changes:** In `handleCheckoutCompleted()`, detect trial and record using the EXISTING `logBillingEvent` method:

```typescript
if (subscription.trial_end) {
  await this.logBillingEvent(
    orgId,
    'trial_started',
    `Pro trial started, ends ${new Date(subscription.trial_end * 1000).toISOString()}`,
    event.id,
    { plan: newPlan, trialEnd: new Date(subscription.trial_end * 1000).toISOString() }
  );

  // Update org with trial end date (source of truth remains Stripe, this is cache)
  const db = getDb();
  await db.update(organizations)
    .set({ trialEndsAt: new Date(subscription.trial_end * 1000) })
    .where(eq(organizations.id, orgId));
}
```

#### 3. Add Trial State to Organizations Schema
**File:** `packages/db/src/schema/organizations.ts`
**Changes:** Add `trialEndsAt` column (cache of Stripe state, updated via webhooks):

```typescript
trialEndsAt: timestamp('trial_ends_at'),
```

**Migration file:** `packages/db/src/migrations/XXXX_add_trial_ends_at.sql`

```sql
ALTER TABLE organizations ADD COLUMN trial_ends_at TIMESTAMP;
```

**Note:** Stripe is the source of truth for trial state. This column is a performance cache updated in BOTH `handleCheckoutCompleted` AND `handleSubscriptionUpdated` webhooks. If extended/modified in Stripe dashboard, the webhook fires and updates the local column.

#### 4. Trial Expiry & Downgrade Flow
**File:** `apps/api/src/modules/billing/billing.service.ts`
**Changes:** Handle trial expiry in existing webhook handlers:

```typescript
// In handleSubscriptionUpdated():
// When trial ends and subscription becomes active (card charged successfully):
if (previousStatus === 'trialing' && subscription.status === 'active') {
  await this.logBillingEvent(orgId, 'trial_converted', 'Trial converted to paid subscription', event.id);
}

// In handleSubscriptionDeleted():
// When trial ends with no card on file — Stripe cancels the subscription:
// The existing handler already downgrades org to 'free'. Add trial-specific logging:
if (subscription.trial_end && subscription.status === 'canceled') {
  await this.logBillingEvent(orgId, 'trial_expired', 'Trial expired without payment method', event.id);
  // trialEndsAt stays set (historical record), plan goes to 'free'
}
```

**What happens to resources over the free limit after trial ends (Grandfathering Policy):**
- Rules over limit (e.g., rule #6-#50): Auto-paused by existing `checkRulePlanCompliance()` in executor.service.ts. They remain visible and editable but don't execute. Each paused rule shows a badge: "Paused — over plan limit." User can reactivate by upgrading or deleting excess rules.
- Repos: Only the most recently active repo remains monitored. Others retain their data/history but monitoring stops. No data is deleted.
- Integrations: Existing connections remain connected. Can't create new ones over limit. Premium integrations stay connected but stop processing.

**No data is deleted. Ever.** Downgrade pauses, never destroys. User sees a "trial ended" state in the billing tab with a clear path to subscribe. One-click reactivation on upgrade (existing `rule-restoration-card.tsx` handles this).

**Frontend messaging for paused resources:**
```typescript
// On each paused rule card:
{rule.isPausedByPlan && (
  <div className="text-xs text-amber-500 flex items-center gap-1">
    <PauseCircle className="h-3 w-3" />
    <span>Paused — over plan limit</span>
    <Link href="/settings?tab=billing" className="text-indigo-400 ml-1">Upgrade</Link>
  </div>
)}
```

#### 5. Trial Badge in UI (Urgency Progression)
**File:** `apps/web/src/components/settings/billing-tab.tsx`
**Changes:** When org has active trial, show remaining days with progressive urgency:

```typescript
{trialEndsAt && new Date(trialEndsAt) > new Date() && (() => {
  const daysRemaining = Math.ceil((new Date(trialEndsAt).getTime() - Date.now()) / 86400000);
  return (
    <div className={cn(
      "text-sm",
      daysRemaining > 7 && "text-muted-foreground",
      daysRemaining <= 7 && daysRemaining > 3 && "text-amber-500",
      daysRemaining <= 3 && "text-amber-500 font-medium",
    )}>
      {daysRemaining <= 3 && <span className="inline-block w-1.5 h-1.5 rounded-full bg-amber-500 animate-pulse mr-1.5" />}
      Pro trial · {daysRemaining} day{daysRemaining !== 1 ? 's' : ''} remaining
      {daysRemaining <= 3 && (
        <button onClick={openCheckout} className="ml-2 text-indigo-400 hover:text-indigo-300">
          Add payment method
        </button>
      )}
    </div>
  );
})()}
```

**Urgency tiers:**
- 8-14 days: muted text in billing tab only (informational)
- 4-7 days: amber text in billing tab
- 1-3 days: amber text + pulse dot + "Add payment method" CTA in billing tab AND a non-dismissible inline banner on the rules page header:

```typescript
// In rules page header, when trial ends in <= 3 days:
{trialDaysRemaining !== null && trialDaysRemaining <= 3 && (
  <div className="text-xs text-amber-500 flex items-center gap-1.5 py-1">
    <span className="inline-block w-1.5 h-1.5 rounded-full bg-amber-500 animate-pulse" />
    Pro trial ends in {trialDaysRemaining} day{trialDaysRemaining !== 1 ? 's' : ''}.
    <Link href="/settings?tab=billing" className="text-indigo-400 hover:text-indigo-300">
      Add payment method
    </Link>
    to keep your rules running.
  </div>
)}
```

This surfaces the trial-ending warning at the user's point of work (where they'll see it), not just in Settings (where they may not visit for days).

#### 6. Trial Ended State
**File:** `apps/web/src/components/settings/billing-tab.tsx`
**Changes:** When trial has ended and plan is free, show what happened:

```typescript
{trialEndsAt && new Date(trialEndsAt) <= new Date() && plan === 'free' && (
  <div className="p-3 rounded-lg bg-muted/50 border border-border text-sm">
    <p className="font-medium">Your Pro trial ended</p>
    <p className="text-muted-foreground mt-1">
      Your rules and data are still here. Subscribe to Pro to reactivate paused rules
      and unlock all features.
    </p>
    <button onClick={openCheckout} className="mt-2 btn-primary btn-sm">
      Subscribe to Pro — ${PLAN_PRICING.pro}/mo
    </button>
  </div>
)}
```

#### 7. Trial CTA in Upgrade Prompt Card
**File:** `apps/web/src/components/billing/upgrade-prompt-card.tsx`
**Changes:** When `trialAvailable` prop is true, show secondary CTA with clear no-card messaging:

```typescript
{trialAvailable && (
  <button
    onClick={onStartTrial}
    className="text-sm text-indigo-400 hover:text-indigo-300 transition-colors min-h-[44px] px-4"
  >
    Try Pro free for 14 days — no card needed
  </button>
)}
```

#### 8. Trial Eligibility in Billing Status
**File:** `apps/api/src/modules/billing/billing.service.ts`
**Changes:** Include `trialEligible` in billing status response (added to the existing response building):

```typescript
// Inside getBillingStatus(), add to the return object:
trialEligible: org.plan === 'free' ? !(await this.hasOrgUsedTrial(orgId)) : false,
trialEndsAt: org.trialEndsAt ?? null,
```

#### 9. Frontend Trial Hook
**File:** `apps/web/src/hooks/use-upgrade.ts`
**Changes:** Add `startTrial` function:

```typescript
const startTrial = async (returnIntent?: UpgradeIntent) => {
  if (returnIntent) {
    localStorage.setItem('tinyops_upgrade_intent', JSON.stringify({
      ...returnIntent,
      expiresAt: Date.now() + 30 * 60 * 1000,
    }));
  }
  const priceId = getPriceId('pro', 'monthly');
  const successUrl = returnIntent
    ? `/settings?tab=billing&status=success&returnTo=${encodeURIComponent(returnIntent.returnPath)}`
    : undefined;
  const { url } = await apiClient.createCheckoutSession(priceId, { withTrial: true, successUrl });
  window.location.href = url;
};
```

#### 10. API Client Update
**File:** `apps/web/src/lib/api-client.ts`
**Changes:** Update `createCheckoutSession` to accept options:

```typescript
createCheckoutSession: (priceId: string, options?: { withTrial?: boolean; successUrl?: string }) =>
  request<{ url: string }>('/api/billing/checkout', {
    method: 'POST',
    body: JSON.stringify({ priceId, ...options }),
  }),
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `createCheckoutSession` with `withTrial: true`: includes `trial_period_days: 14` and `payment_method_collection: 'if_required'`
- `createCheckoutSession` with `withTrial: true` but trial already used: no trial period, `payment_method_collection: 'always'`
- `createCheckoutSession` with concurrent requests: second request gets TRIAL_ALREADY_STARTING error
- `hasOrgUsedTrial`: returns true when `trial_started` event exists, false otherwise
- `handleCheckoutCompleted`: calls `logBillingEvent` with correct args when subscription has `trial_end`
- `handleSubscriptionDeleted`: downgrades to free and logs `trial_expired` when trial cancels
- Trial badge: shows correct urgency tier at 14, 7, 3, 1 days
- Trial ended state: renders subscribe CTA when trial expired

#### Integration Tests:
- Start trial → checkout → webhook → org has `trialEndsAt` set, `plan: 'pro'`
- Attempt second trial → 409 TRIAL_ALREADY_STARTING (within lock window) or no `trial_period_days` (after lock expires)
- Billing status returns `trialEligible: false` after trial used
- Trial expiry webhook → org downgraded to free, trial_expired event logged
- Trial conversion webhook → trial_converted event logged

### Success Criteria:

#### Automated Verification:
- [ ] Tests written and passing
- [ ] Migration applies cleanly
- [ ] Linting passes
- [ ] Type checking passes
- [ ] Redis lock correctly prevents concurrent trial starts

#### Manual Verification:
- [ ] Click "Try Pro free for 14 days — no card needed" → Stripe checkout shows $0, NO card form
- [ ] After trial start: billing tab shows "Pro trial · 14 days remaining"
- [ ] At 3 days remaining: pulse dot + "Add payment method" CTA appears
- [ ] After trial used: upgrade prompts no longer show trial option
- [ ] Trial expiry with no card → org goes to free, paused rules visible, "Subscribe" CTA shown
- [ ] Trial expiry with card → seamless conversion to paid, no interruption

---

## Phase 6: Conversion Analytics

### Overview
Build lightweight event tracking for upgrade funnel optimization. No third-party dependency — custom DB-backed events with a simple client-side API.

### Implementation:

#### 1. Define Analytics Event Types
**File:** `packages/shared/src/types/analytics-events.ts` (new)

```typescript
export type UpgradeEventType =
  | 'upgrade_prompt_viewed'
  | 'upgrade_prompt_dismissed'
  | 'upgrade_prompt_clicked'
  | 'trial_prompt_clicked'
  | 'checkout_started'
  | 'checkout_completed'
  | 'checkout_cancelled'
  | 'trial_started'
  | 'trial_converted'
  | 'trial_expired';

export interface UpgradeEvent {
  type: UpgradeEventType;
  resource: 'rules' | 'repos' | 'integrations' | 'team';
  location: string;
  plan: string;
  metadata?: Record<string, string>;
}
```

#### 2. Analytics Events Table
**Migration file:** `packages/db/src/migrations/XXXX_upgrade_analytics_events.sql`

```sql
CREATE TABLE upgrade_analytics (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  event_type VARCHAR(50) NOT NULL,
  resource VARCHAR(30),
  location VARCHAR(100),
  plan VARCHAR(20),
  metadata JSONB DEFAULT '{}',
  created_at TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_upgrade_analytics_org_created 
  ON upgrade_analytics(org_id, created_at DESC);
CREATE INDEX idx_upgrade_analytics_type_created 
  ON upgrade_analytics(event_type, created_at DESC);
```

**Note:** `user_id` uses `ON DELETE SET NULL` (keep analytics data for reporting even after user deletion, but clear the association). `org_id` uses `ON DELETE CASCADE` (analytics for deleted orgs have no value).

#### 3. Schema Definition
**New file:** `packages/db/src/schema/upgrade-analytics.ts`

```typescript
import { pgTable, uuid, varchar, jsonb, timestamp, index } from 'drizzle-orm/pg-core';

export const upgradeAnalytics = pgTable('upgrade_analytics', {
  id: uuid('id').primaryKey().defaultRandom(),
  orgId: uuid('org_id').notNull(),
  userId: uuid('user_id'),
  eventType: varchar('event_type', { length: 50 }).notNull(),
  resource: varchar('resource', { length: 30 }),
  location: varchar('location', { length: 100 }),
  plan: varchar('plan', { length: 20 }),
  metadata: jsonb('metadata').default({}),
  createdAt: timestamp('created_at').notNull().defaultNow(),
}, (table) => ({
  orgCreatedIdx: index('idx_upgrade_analytics_org_created').on(table.orgId, table.createdAt),
  typeCreatedIdx: index('idx_upgrade_analytics_type_created').on(table.eventType, table.createdAt),
}));
```

#### 4. Analytics API Endpoints (With Validation & Rate Limiting)
**File:** `apps/api/src/modules/billing/billing.controller.ts`
**Changes:** Add event tracking endpoints (single + batch) with explicit Zod validation and custom rate-limit guard:

```typescript
const upgradeEventSchema = z.object({
  type: z.enum([
    'upgrade_prompt_viewed', 'upgrade_prompt_dismissed', 'upgrade_prompt_clicked',
    'trial_prompt_clicked', 'checkout_started', 'checkout_completed',
    'checkout_cancelled', 'trial_started', 'trial_converted', 'trial_expired',
  ]),
  resource: z.enum(['rules', 'repos', 'integrations', 'team']),
  location: z.string().max(100),
  plan: z.string().max(20),
  metadata: z.record(z.string().max(200)).optional(),
});

const upgradeEventBatchSchema = z.array(upgradeEventSchema).min(1).max(20);

// Single event endpoint
@Post('analytics/event')
@UseGuards(JwtGuard, OrgGuard, RolesGuard, AnalyticsThrottleGuard)
@Roles('owner', 'admin', 'member')
async trackEvent(
  @Req() req: AuthenticatedRequest,
  @Body() body: unknown,
) {
  const event = validate(upgradeEventSchema, body);
  await this.billingService.trackUpgradeEvent(req.user.orgId, req.user.userId, event);
  return {};
}

// Batch endpoint (fetch with keepalive — accepts array of events)
@Post('analytics/events')
@UseGuards(JwtGuard, OrgGuard, RolesGuard, AnalyticsThrottleGuard)
@Roles('owner', 'admin', 'member')
async trackEvents(
  @Req() req: AuthenticatedRequest,
  @Body() body: unknown,
) {
  const events = validate(upgradeEventBatchSchema, body);
  await this.billingService.trackUpgradeEvents(req.user.orgId, req.user.userId, events);
  return {};
}
```

**New file:** `apps/api/src/modules/billing/guards/analytics-throttle.guard.ts`

```typescript
// Follows existing custom guard pattern (like IntegrationsPublicThrottleGuard, SlugCheckThrottleGuard)
// Uses Redis INCR with 60s TTL, falls back to BoundedMap if Redis unavailable (QR-005: fail closed)
import { BoundedMap } from '../../../common/bounded-map';
import { AppException } from '../../../common/app-exception';
import { ErrorCode } from '@tinyops/shared';

const MAX_HITS = 60;
const WINDOW_S = 60;

@Injectable()
export class AnalyticsThrottleGuard implements CanActivate {
  private readonly fallbackMap = new BoundedMap<string, { count: number; resetAt: number }>({
    maxSize: 500,
    ttlMs: Math.ceil(WINDOW_S * 1000 * 1.5),
    mode: 'count',
    name: 'analytics-throttle-fallback',
  });

  constructor(@Inject('REDIS') private readonly redis: IORedis | null) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const orgId = req.user.orgId;

    if (this.redis) {
      const key = `analytics:throttle:${orgId}`;
      const count = await this.redis.incr(key);
      if (count === 1) await this.redis.expire(key, WINDOW_S);
      if (count > MAX_HITS) {
        throw new AppException({
          code: ErrorCode.RATE_LIMITED,
          message: 'Too many analytics requests.',
          status: HttpStatus.TOO_MANY_REQUESTS,
          details: { orgId, limit: MAX_HITS, window: `${WINDOW_S}s` },
          recoverable: true,
          recoveryHint: `Org "${orgId}" exceeded ${MAX_HITS} analytics events per ${WINDOW_S}s.`,
        });
      }
    } else {
      this.checkFallback(orgId);
    }

    return true;
  }

  private checkFallback(orgId: string): void {
    const now = Date.now();
    const entry = this.fallbackMap.get(orgId);

    if (!entry || now > entry.resetAt) {
      this.fallbackMap.set(orgId, { count: 1, resetAt: now + WINDOW_S * 1000 });
      return;
    }

    if (entry.count >= MAX_HITS) {
      throw new AppException({
        code: ErrorCode.RATE_LIMITED,
        message: 'Too many analytics requests.',
        status: HttpStatus.TOO_MANY_REQUESTS,
        details: { orgId, limit: MAX_HITS, window: `${WINDOW_S}s`, source: 'fallback' },
        recoverable: true,
        recoveryHint: `Org "${orgId}" exceeded ${MAX_HITS} analytics events per ${WINDOW_S}s (in-memory fallback).`,
      });
    }

    entry.count++;
    this.fallbackMap.set(orgId, entry);
  }
}
```

**Rate limiting:** 60 events/minute per org via custom Redis-backed guard (consistent with existing codebase pattern — this project does NOT use `@nestjs/throttler`). When Redis is unavailable, BoundedMap provides in-memory fallback that still enforces rate limits (fail closed per QR-005). BoundedMap uses `maxSize: 500` with 90s TTL for automatic cleanup.

#### 5. Analytics Service Methods (Single + Batch)
**File:** `apps/api/src/modules/billing/billing.service.ts`
**Changes:** Add tracking methods for single and batch events:

```typescript
async trackUpgradeEvent(orgId: string, userId: string, event: UpgradeEvent) {
  const db = getDb();
  await db.insert(upgradeAnalytics).values({
    orgId,
    userId,
    eventType: event.type,
    resource: event.resource,
    location: event.location,
    plan: event.plan,
    metadata: event.metadata ?? {},
  });
}

async trackUpgradeEvents(orgId: string, userId: string, events: UpgradeEvent[]) {
  const db = getDb();
  await db.insert(upgradeAnalytics).values(
    events.map((event) => ({
      orgId,
      userId,
      eventType: event.type,
      resource: event.resource,
      location: event.location,
      plan: event.plan,
      metadata: event.metadata ?? {},
    })),
  );
}
```

The batch method uses a single INSERT with multiple value rows (no sequential loop — QR-001 compliant).

#### 6. Frontend Analytics Hook (fetch keepalive + Batching)
**New file:** `apps/web/src/hooks/use-upgrade-analytics.ts`

```typescript
import { useRef, useCallback, useEffect } from 'react';

const BATCH_INTERVAL_MS = 2000;
const BATCH_ENDPOINT = '/api/billing/analytics/events';   // Batch endpoint (array)
const SINGLE_ENDPOINT = '/api/billing/analytics/event';   // Single event fallback

export function useUpgradeAnalytics() {
  const batchRef = useRef<UpgradeEvent[]>([]);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const flush = useCallback(() => {
    if (batchRef.current.length === 0) return;
    const events = [...batchRef.current];
    batchRef.current = [];

    // Use fetch with keepalive: true (survives page unload like sendBeacon,
    // but CAN send Authorization headers — sendBeacon cannot, which would
    // cause 401 failures against JwtGuard-protected endpoints)
    fetch(BATCH_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(events),
      keepalive: true, // survives page navigation (similar to sendBeacon)
    }).catch((err) => console.error('[analytics] batch send failed:', err.message));
  }, []);

  const track = useCallback((event: UpgradeEvent) => {
    batchRef.current.push(event);
    if (!timerRef.current) {
      timerRef.current = setTimeout(() => {
        timerRef.current = null;
        flush();
      }, BATCH_INTERVAL_MS);
    }
  }, [flush]);

  // Flush on unmount
  useEffect(() => () => flush(), [flush]);

  return { track };
}
```

**Design decisions:**
- `fetch` with `keepalive: true` → batch endpoint (`/events`, accepts array): survives page navigation like sendBeacon, but can include Authorization headers (required by JwtGuard — sendBeacon cannot set custom headers, causing 401 failures)
- Single endpoint (`/event`) exists as a server-side contract for future non-hook callers
- 2-second batch window: reduces network requests by ~80%
- Flush on component unmount ensures no events lost during SPA navigation
- No empty `.catch(() => {})` — all error paths log explicitly (QR-009 compliant)

#### 7. Wire Analytics Into Upgrade Prompt Card
**File:** `apps/web/src/components/billing/upgrade-prompt-card.tsx`
**Changes:** Track impressions and interactions (with correct dependency handling):

```typescript
const { track } = useUpgradeAnalytics();
const hasTrackedRef = useRef(false);

// Track impression once on mount (ref prevents double-fire in StrictMode)
useEffect(() => {
  if (hasTrackedRef.current) return;
  hasTrackedRef.current = true;
  track({
    type: 'upgrade_prompt_viewed',
    resource,
    location: window.location.pathname,
    plan: nextTier,
  });
}, [track, resource, nextTier]);

const handleUpgrade = () => {
  track({ type: 'upgrade_prompt_clicked', resource, location: window.location.pathname, plan: nextTier });
  onUpgrade();
};

const handleDismiss = () => {
  track({ type: 'upgrade_prompt_dismissed', resource, location: window.location.pathname, plan: nextTier });
  onDismiss();
};
```

**Note:** Uses `useRef` to prevent double-tracking in React StrictMode (dev double-mount). Dependencies are fully listed to satisfy exhaustive-deps lint rule.

#### 8. Analytics Dashboard (Per-Org + Platform Admin)
**File:** `apps/api/src/modules/billing/billing.controller.ts`
**Changes:** Add funnel endpoint with proper Zod validation (QR-003 compliant):

```typescript
const funnelQuerySchema = z.object({
  days: z.coerce.number().int().min(1).max(365).default(30),
});

@Get('analytics/funnel')
@UseGuards(JwtGuard, OrgGuard, RolesGuard)
@Roles('owner')
async getFunnel(@Req() req: AuthenticatedRequest, @Query() query: unknown) {
  const { days } = validate(funnelQuerySchema, query);
  return this.billingService.getUpgradeFunnel(req.user.orgId, days);
}
```

**File:** `apps/api/src/modules/billing/billing.service.ts`
**Changes:**

```typescript
async getUpgradeFunnel(orgId: string, days: number) {
  const db = getDb();
  const since = new Date(Date.now() - days * 86400000);
  
  const events = await db
    .select({
      eventType: upgradeAnalytics.eventType,
      count: sql<number>`count(*)::int`,
    })
    .from(upgradeAnalytics)
    .where(
      and(
        eq(upgradeAnalytics.orgId, orgId),
        gte(upgradeAnalytics.createdAt, since),
      )
    )
    .groupBy(upgradeAnalytics.eventType)
    .limit(20);

  return { period: days, events };
}
```

**Note on platform-wide analytics:** This per-org endpoint lets org owners see their own upgrade prompt interactions. For platform-wide conversion funnel (all orgs aggregated), a separate admin endpoint protected by super-admin role/API key should be added as a fast-follow. The schema supports it (just remove the orgId filter), but exposing it requires an admin auth mechanism outside this issue's scope.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `trackUpgradeEvent`: inserts correct record into DB
- `getUpgradeFunnel`: returns grouped counts, respects date range, has limit
- `useUpgradeAnalytics`: calls API without blocking (fire-and-forget)

#### Integration Tests:
- `POST /api/billing/analytics/event` with valid body → 201
- `POST /api/billing/analytics/event` with invalid body → 400
- `GET /api/billing/analytics/funnel` → returns aggregated data
- Rate limiting: endpoint allows reasonable volume (not abusable)

### Success Criteria:

#### Automated Verification:
- [ ] Tests written and passing
- [ ] Migration applies cleanly
- [ ] Linting passes (no unbounded queries — QR-002 satisfied with `.limit(20)`)
- [ ] Type checking passes
- [ ] Analytics endpoint has rate limiting (QR-008)

#### Manual Verification:
- [ ] View upgrade prompt → event recorded in DB
- [ ] Click upgrade → event recorded
- [ ] Dismiss → event recorded
- [ ] Funnel endpoint returns meaningful data after several interactions

---

## Phase 7: Integration Tier Classification

### Overview
Clarify which integrations are "basic" (available on free) vs "premium" (require paid plan). Surface this clearly in the UI.

### Implementation:

#### 1. Define Integration Tiers
**File:** `packages/shared/src/constants/limits.ts`
**Changes:** Add integration classification:

```typescript
export const INTEGRATION_TIERS = {
  basic: ['github', 'slack-notifications'],
  premium: ['pagerduty', 'datadog', 'custom-webhook', 'jira', 'linear'],
} as const;

export type IntegrationTier = 'basic' | 'premium';

export function getIntegrationTier(provider: string): IntegrationTier {
  return INTEGRATION_TIERS.basic.includes(provider as any) ? 'basic' : 'premium';
}
```

#### 2. Enforce Integration Tier on Free Plan
**File:** `apps/api/src/modules/integrations/integrations.service.ts`
**Changes:** In `connect()` (around line 87), add tier check before count check:

```typescript
import { getIntegrationTier, INTEGRATION_TIERS } from '@tinyops/shared';

// Before existing enforceIntegrationLimit():
if (orgPlan === 'free' && getIntegrationTier(providerName) === 'premium') {
  throw new AppException({
    code: 'PLAN_LIMIT_EXCEEDED',
    message: `${providerName} requires a Pro plan or higher.`,
    status: HttpStatus.FORBIDDEN,
    details: {
      resource: 'integrations',
      reason: 'premium_integration',
      provider: providerName,
      availableOn: ['pro', 'team', 'business'],
    },
  });
}
```

#### 3. Show Tier Badges & Disable Premium Integrations for Free Users
**File:** `apps/web/src/components/integrations/` (integration cards/list)
**Changes:** For free users, premium integrations show a "Pro" badge AND the "Connect" button is disabled (greyed out with tooltip). Users should NOT be able to enter configuration only to be rejected at submission.

```typescript
const isPremiumLocked = plan === 'free' && getIntegrationTier(provider) === 'premium';

<div className={cn("relative", isPremiumLocked && "opacity-75")}>
  {isPremiumLocked && (
    <span className="absolute top-2 right-2 text-[10px] font-medium bg-indigo-500/10 text-indigo-400 px-1.5 py-0.5 rounded">
      Pro
    </span>
  )}
  {/* ... integration card content ... */}
  <button
    disabled={isPremiumLocked}
    onClick={isPremiumLocked ? undefined : handleConnect}
    title={isPremiumLocked ? 'Requires Pro plan or higher' : undefined}
    className={cn(
      "btn-sm",
      isPremiumLocked ? "opacity-50 cursor-not-allowed" : "btn-primary"
    )}
  >
    {isPremiumLocked ? 'Requires Pro' : 'Connect'}
  </button>
  {isPremiumLocked && (
    <p className="text-xs text-muted-foreground mt-1">
      <Link href="/settings?tab=billing" className="text-indigo-400 hover:text-indigo-300">
        Upgrade to Pro
      </Link>
      {' '}to connect {providerDisplayName}
    </p>
  )}
</div>
```

**Key UX decision:** Disable the button entirely (not just badge-and-reject). Prevent the "rejection after effort" pattern. Users immediately see what's available vs what requires an upgrade.

#### 4. Update Pricing Page Feature Matrix
**File:** `apps/web/src/lib/pricing-data.ts`
**Changes:** In the features array, clarify integrations:

```typescript
{
  name: 'Integrations',
  free: '2 basic (GitHub, Slack)',
  pro: '10 (all providers)',
  team: 'Unlimited',
  business: 'Unlimited + custom',
}
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `getIntegrationTier()`: correctly classifies all known providers
- Integration connect with free plan + premium provider → throws PLAN_LIMIT_EXCEEDED
- Integration connect with free plan + basic provider → proceeds normally
- Integration connect with pro plan + premium provider → proceeds normally

#### Integration Tests:
- `POST /api/integrations/pagerduty/connect` on free plan → 403 with `premium_integration` reason
- `POST /api/integrations/github/connect` on free plan → proceeds (if under count limit)

### Success Criteria:

#### Automated Verification:
- [ ] Tests written and passing
- [ ] Linting passes
- [ ] Type checking passes

#### Manual Verification:
- [ ] Free user sees "Pro" badge on PagerDuty, Datadog, etc.
- [ ] Free user clicking premium integration → sees upgrade prompt (not generic error)
- [ ] Pro user sees no badges, can connect all integrations
- [ ] Pricing page clearly shows "2 basic (GitHub, Slack)" for free tier

---

## Phase 8: Persistent Upgrade Indicator & Polish

### Overview
After a user dismisses an upgrade prompt, they need a way to find upgrade info again without hitting the wall. Add a subtle persistent indicator and final UX polish.

### Implementation:

#### 1. Sidebar Upgrade Indicator
**File:** `apps/web/src/components/layout/sidebar.tsx` (or equivalent nav component)
**Changes:** For free plan users, add a subtle upgrade link at the bottom of the sidebar:

```typescript
{plan === 'free' && (
  <Link
    href="/settings?tab=billing"
    className="flex items-center gap-2 px-3 py-1.5 text-xs text-muted-foreground hover:text-foreground transition-colors rounded-md hover:bg-muted/50"
  >
    <Zap className="h-3 w-3" />
    <span>Upgrade</span>
  </Link>
)}
```

**UX notes:**
- Uses `Zap` icon (NOT `Sparkles` — `Sparkles` is already used for the changelog/what's new link in sidebar)
- Positioned at the very bottom of the sidebar, below all nav items
- Muted by default (not attention-grabbing)
- No badge count or pulsing — just a static, findable link
- Only shows for `plan === 'free'`

#### 2. Usage Indicators in Resource Page Headers (NOT Dashboard)
**Design decision:** For a developer tool audience, showing usage meters on the home dashboard feels restrictive and communicates "you're being limited." Instead, show usage only in the relevant resource page headers (rules page, integrations page, PR Health page). The dashboard focuses on operational health, not plan limitations.

**File:** `apps/web/src/app/(dashboard)/rules/page.tsx` — usage pill (already defined in Phase 3.4)
**File:** `apps/web/src/app/(dashboard)/integrations/page.tsx` — similar pill:

```typescript
{plan !== 'business' && plan !== 'team' && (
  <span
    role="status"
    aria-label={`${integrationCount} of ${maxIntegrations} integrations used`}
    className={cn(
      "text-xs px-2 py-0.5 rounded-full",
      integrationCount < maxIntegrations && "text-muted-foreground bg-muted",
      integrationCount >= maxIntegrations && "text-red-600 dark:text-red-400 bg-red-500/10",
    )}
  >
    {integrationCount}/{maxIntegrations}
  </span>
)}
```

**Why not on the dashboard:** Developer tools shouldn't remind users of their limitations on the home screen. Linear, Vercel, and Stripe all keep usage indicators scoped to the relevant section.

#### 3. Upgrade Prompt Animation (Framer Motion + Reduced Motion)
**File:** `apps/web/src/components/billing/upgrade-prompt-card.tsx`
**Changes:** Use Framer Motion (already in the project, used by sidebar and existing modals) for GPU-accelerated entrance. Respects `prefers-reduced-motion`:

```typescript
import { motion, AnimatePresence, useReducedMotion } from 'framer-motion';

const shouldReduceMotion = useReducedMotion();

<AnimatePresence>
  {isVisible && (
    <motion.div
      initial={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, height: 0, y: -8 }}
      animate={shouldReduceMotion ? { opacity: 1 } : { opacity: 1, height: 'auto', y: 0 }}
      exit={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, height: 0 }}
      transition={{ duration: shouldReduceMotion ? 0 : 0.3, ease: [0.25, 0.46, 0.45, 0.94] }}
    >
      {/* card content */}
    </motion.div>
  )}
</AnimatePresence>
```

**Why Framer Motion over CSS max-height:** `max-height` transitions are janky (no GPU acceleration, can't transition `auto`). Framer Motion's `height: 'auto'` works correctly, uses `transform` under the hood, and provides `useReducedMotion()` for accessibility. Also consistent with existing project animations.

#### 4. CTA Shimmer Effect (Keyframe, Not Transition)
**File:** `apps/web/src/components/billing/upgrade-prompt-card.tsx` or shared CSS
**Changes:** CSS keyframe animation triggered on hover (plays once per hover, not looping):

```css
.shimmer-btn {
  position: relative;
  overflow: hidden;
}
.shimmer-btn::after {
  content: '';
  position: absolute;
  inset: 0;
  background: linear-gradient(
    110deg,
    transparent 25%,
    rgba(255, 255, 255, 0.1) 50%,
    transparent 75%
  );
  transform: translateX(-100%);
}
.shimmer-btn:hover::after {
  animation: shimmer 0.6s ease forwards;
}
@keyframes shimmer {
  from { transform: translateX(-100%); }
  to { transform: translateX(100%); }
}

/* Respect reduced motion */
@media (prefers-reduced-motion: reduce) {
  .shimmer-btn:hover::after {
    animation: none;
  }
}
```

**Fix vs original:** Changed from `transition` to `@keyframes animation`. Transitions require the transform to reset on hover-out before it can replay on next hover, causing flicker. Keyframes play cleanly once per hover event.

#### 5. Logged-In Pricing Page Enhancement
**File:** `apps/web/src/app/(marketing)/pricing/page.tsx`
**Changes:** When a logged-in free user visits the pricing page, show their usage context, highlight their current plan, and surface limits they've hit:

```typescript
{isAuthenticated && plan === 'free' && (
  <div className="mb-8 p-4 rounded-lg bg-muted/50 border border-border">
    <div className="flex items-center justify-between">
      <div>
        <p className="text-sm font-medium">You're on the Free plan</p>
        <p className="text-xs text-muted-foreground mt-0.5">
          Using {rulesCount}/5 rules · {repoCount}/1 repo · {integrationCount}/2 integrations
        </p>
        {(rulesCount >= 5 || repoCount >= 1) && (
          <p className="text-xs text-amber-500 mt-1">
            You've reached {rulesCount >= 5 ? 'your rule limit' : 'your repo limit'}
          </p>
        )}
      </div>
      <button onClick={() => upgrade('pro', 'monthly')} className="btn-primary btn-sm">
        Upgrade to Pro
      </button>
    </div>
  </div>
)}
```

Also add a "Your plan" badge on the Free column and a "Recommended" badge on Pro if at any limit. The Free column header gets:
```typescript
{isAuthenticated && plan === 'free' && (
  <span className="text-[10px] font-medium bg-muted text-muted-foreground px-1.5 py-0.5 rounded">
    Your plan
  </span>
)}
```

#### 6. Downgrade/Cancel Reassurance
**File:** `apps/web/src/components/settings/billing-tab.tsx`
**Changes:** For paid users, show a subtle reassurance that they can cancel anytime. For users who just upgraded (within 24h), show that they can cancel for a full refund:

```typescript
{plan !== 'free' && (
  <p className="text-xs text-muted-foreground">
    {isWithin24Hours(subscriptionStartedAt) 
      ? 'Changed your mind? Cancel within 24 hours for a full refund.' 
      : 'You can downgrade or cancel anytime from this page.'}
  </p>
)}
```

This addresses the consumer concern about accidental upgrades having no undo path.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- Sidebar upgrade link: renders for free with `Zap` icon, hidden for paid plans
- Usage pills on resource pages: correct count, color tiers, hidden for unlimited plans
- Animation: Framer Motion component transitions correctly, disabled when `prefers-reduced-motion`
- Shimmer: keyframe animation respects reduced motion
- Pricing page: shows "Your plan" badge and usage for logged-in free users
- Cancel reassurance: shows 24h refund message when within window

#### Integration Tests:
- Resource pages (rules, integrations) render usage pills for free user
- Pricing page shows usage context and upgrade button for logged-in free user
- Sidebar upgrade link navigates to billing settings
- Post-upgrade celebration shows on destination page when `justUpgraded` is true

### Success Criteria:

#### Automated Verification:
- [ ] Tests written and passing
- [ ] Linting passes
- [ ] Type checking passes
- [ ] No layout shift from Framer Motion animation (uses `height: 'auto'`)
- [ ] `prefers-reduced-motion` properly disables all animations
- [ ] WCAG AA contrast met on gradient borders in dark mode (verified)
- [ ] Touch targets >= 44px on all interactive elements

#### Manual Verification:
- [ ] Sidebar shows subtle "Upgrade" link with Zap icon for free users
- [ ] Rules page shows color-coded usage pill (green/amber/red)
- [ ] Upgrade card slides in smoothly (300ms Framer Motion)
- [ ] CTA button has shimmer on hover (single play per hover)
- [ ] Dark mode: gradient borders visible (40% opacity verified)
- [ ] Pricing page shows current usage + "Upgrade to Pro" button for logged-in free user
- [ ] Pricing page highlights Free column with "Your plan" badge
- [ ] Keyboard: Escape dismisses upgrade card, focus returns to previous element
- [ ] Screen reader: card announces via aria-live, usage pills have aria-labels
- [ ] Mobile: "Not now" button has adequate touch target

---

## Testing Strategy

Tests are integrated into each phase above using TDD. Summary of test coverage:

| Phase | Unit Tests | Integration Tests |
|-------|-----------|-------------------|
| 1. Free Signup | Auth flow, billing status | End-to-end signup without Stripe |
| 2. Repo Limit UX | Error enrichment, component rendering | API error response, frontend handling |
| 3. Rule Limit Prompt | Page gating, usage display | Full limit → prompt flow |
| 4. Post-Upgrade Return | Intent storage, navigation | Full checkout → return flow |
| 5. Trial | Checkout params, eligibility | Trial start → webhook → DB state |
| 6. Analytics | Event insertion, aggregation | API endpoints, rate limiting |
| 7. Integration Tiers | Classification, enforcement | Connect endpoint tier gating |
| 8. Polish | Component rendering, animations | Dashboard/sidebar rendering |

## Performance Considerations

- **Analytics: fetch + keepalive + 2s batching:** Events are batched in memory for 2 seconds, then sent via `fetch` with `keepalive: true` (survives page unload like sendBeacon, but can include Authorization headers required by JwtGuard). Reduces network requests by ~80% compared to per-event POST.
- **No additional API calls on page load:** Usage data comes from existing billing status context (already polled every 300s). `trialEligible` is included in the same response.
- **DB indexes on analytics table:** `(org_id, created_at)` and `(event_type, created_at)` for efficient funnel queries
- **Upgrade intent: URL params + localStorage:** Zero network overhead. URL params are the primary mechanism (no extra storage APIs). localStorage with 30-min TTL is fallback only.
- **Trial eligibility:** Single `.limit(1)` query on `billingEvents` — cached in billing status response, no per-render query
- **Redis lock for trial start:** 30s TTL `SETNX` — single Redis round-trip, auto-expires. When Redis is null, gracefully degrades to DB-only `hasOrgUsedTrial` check (idempotent, acceptable race window)
- **Framer Motion animations:** GPU-accelerated `transform` and `opacity` only. No layout-triggering properties animated.

## Quality Rules Compliance (REQUIRED)

| Rule | Relevant? | How Satisfied |
|------|-----------|---------------|
| QR-001: No sequential loop updates | No | No batch operations in this feature |
| QR-002: All queries must have limits | Yes | `getUpgradeFunnel` uses `.limit(20)`, `hasOrgUsedTrial` uses `.limit(1)` |
| QR-003: No raw parseInt | Yes | Using `z.coerce.number().int().min(1).max(365).default(30)` for `days` param via Zod schema validation |
| QR-004: JSONB columns must have typed access | Yes | `metadata` field validated as `z.record(z.string().max(200))` in endpoint, typed as `Record<string, string>` in schema |
| QR-005: Rate limiting must fail closed | Yes | Analytics endpoint: custom `AnalyticsThrottleGuard` (Redis INCR, 60/min per org) — returns 429 when exceeded. BoundedMap in-memory fallback when Redis is null (fail closed, same pattern as `IntegrationsPublicThrottleGuard`). Trial start: Redis SETNX lock rejects concurrent requests with 409; when Redis null, logs warning and relies on DB `hasOrgUsedTrial` check (idempotent) |
| QR-006: Dedup/idempotency | Yes | Trial start uses Redis SETNX lock to prevent duplicate trial activations. Analytics events are append-only, duplicates acceptable |
| QR-007: Token validation | No | No new token handling |
| QR-008: Public endpoints must have rate limiting | Yes | All new endpoints are authenticated (behind JwtGuard). Analytics endpoint additionally has custom `AnalyticsThrottleGuard` (60/min per org, Redis-backed). No new public endpoints |
| QR-009: Fire-and-forget must have error logging | Yes | Frontend: `console.error('[analytics] event send failed:', err.message)` in fetch fallback. Server: uses existing NestJS logger. No empty `.catch(() => {})` |
| QR-010: Loops/waits must have timeouts | Yes | Redis SETNX lock has 30s TTL (auto-expires). No other loops or waits introduced |
| QR-011: DB commit must not precede fallible side-effects | No | No side-effects after DB writes in this feature |
| QR-012: No hardcoded string literals for enum-like values | Yes | Event types validated via Zod enum (`z.enum([...])`), resources via `z.enum(['rules', 'repos', 'integrations', 'team'])`. TypeScript union types in shared package |
| QR-013: Use centralized config | Yes | No `process.env` direct access; uses `appConfig.frontendUrl`. Stripe keys via existing config module |
| QR-014: Never conflate distinct states | Yes | Trial state is a separate `trialEndsAt` column, not overloaded on `plan`. Plan remains 'pro' during trial, billing events track lifecycle separately |
| QR-015: Bulk-load before loop | No | No loops with DB access |

## ESLint Rules Compliance (REQUIRED)

| ESLint Rule | Maps To | Status |
|-------------|---------|--------|
| `tinyops/no-parseint-without-validation` | QR-003 | Zod schema `z.coerce.number().int().min(1).max(365).default(30)` for funnel `days` param. No `parseInt` or raw `Number()` anywhere |
| `tinyops/no-unbounded-query` | QR-002 | All new queries have `.limit()`: funnel `.limit(20)`, trial check `.limit(1)` |
| `tinyops/no-await-in-loop` | QR-001 | No await-in-loop patterns in any new code |
| `tinyops/no-new-map-without-bounded` | QR-005 | `AnalyticsThrottleGuard` uses `BoundedMap` (not raw `Map`) — follows same pattern as `IntegrationsPublicThrottleGuard` |
| `no-restricted-syntax` (process.env) | QR-013 | All config via `appConfig` — no `process.env` access |
| `no-restricted-syntax` (empty catch) | QR-009 | Frontend catch has `console.error(...)`. Server uses `this.logger.error(...)`. No empty catches |

## Changelog

**Include entry:** Yes  
**Reason:** Major user-facing feature — free tier with card-free signup and trial option  
**Category:** feature  
**Draft title:** "Free tier with 14-day Pro trial"  
**Draft summary:** "Sign up and start using TinyOps instantly — no credit card required. Hit a limit? Try Pro free for 14 days."

## Migration Notes

Two migrations needed (run in order via `drizzle-kit generate` then `db:migrate`):

1. `XXXX_add_trial_ends_at.sql` — adds `trial_ends_at` column to organizations
2. `XXXX_upgrade_analytics_events.sql` — creates `upgrade_analytics` table with indexes

Both are additive (no destructive changes). Safe to apply with existing data — `trial_ends_at` defaults to NULL, analytics table starts empty.

## References

- Original ticket: GitHub issue #474
- Parent initiative: GitHub issue #451 (Launch distribution strategy)
- Existing billing service: `apps/api/src/modules/billing/billing.service.ts`
- Plan limits: `packages/shared/src/constants/limits.ts`
- Auth/signup flow: `apps/web/src/lib/auth.ts:47-109`
- Repo enforcement: `apps/api/src/modules/pr-health/pr-health.service.ts:962-981`
- Rule enforcement: `apps/api/src/modules/rules/rules.service.ts`
- Integration enforcement: `apps/api/src/modules/integrations/integrations.service.ts:817-836`
- Stripe checkout: `apps/api/src/modules/billing/billing.service.ts:90-123`
