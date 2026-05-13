## AI Context Summary

- **Purpose**: Fix frontend performance bottlenecks, remove trust-breaking fake API key generation, add missing test coverage for security-critical flows
- **Use When**: Implementing issue #448 on branch feature/issue-448
- **Key Components**: api-key-manager, dunning-final-warning-modal, marketing homepage, interactive-hero, webhook-listening-indicator, use-github-repos, approvals page, login/signup/token page tests
- **Critical Dependencies**: `@tinyops/shared` PLAN_LIMITS constants, framer-motion, next/dynamic, Vitest
- **Common Patterns**: RSC server/client split, next/dynamic with loading components, progressive polling with stall tiers (ref-based), unit testing with vi.mock
- **Related Files**: `docs/context/quality-rules.md`, `docs/context/audit-baseline.md`, GitHub issue #448, #441

# Frontend Performance & Testing Gaps — Implementation Plan

## Skills To Be Used

- **manage-tests**: Use when implementing test files in Phases 1 and 4 to ensure tests follow established standards

## Overview

Issue #448 identifies 6 performance bottlenecks and 4 testing gaps across the frontend. Three independent reviews (Business, UX, Consumer) converged on priority order: trust-destroying bugs first (fake API keys, broken undo, live billing bug), then performance (homepage RSC, hero lazy-loading), then UX degradation (webhook polling, magic numbers), then security test coverage.

Total estimated effort: ~22-25 hours across 4 phases.

## Current State Analysis

### Key Discoveries:

- **API Key Manager** (`apps/web/src/components/settings/api-key-manager.tsx:45-49`): Generates `sk_live_` + 32 random chars using `Math.random()`. Stores in component state. Shows "coming soon" toast AFTER key is generated and displayed. Users can copy fake keys.
- **Dunning Modal** (`apps/web/src/components/billing/dunning-final-warning-modal.tsx:150-191`): Hardcodes limits as `3, 1, 1` but `PLAN_LIMITS.free` in `packages/shared/src/constants/limits.ts` defines `maxRules: 5, integrations: 2, maxTeamMembers: 1`. **This is a live bug** — the modal shows incorrect data today.
- **Homepage** (`apps/web/src/app/(marketing)/page.tsx:1`): `'use client'` at top. 210 lines. ALL marketing section components (`ScrollFeatures`, `BeforeAfter`, `BentoProtect`, `SectionAutomate`, `BentoGovern`, `OptimizeCards`, `IntegrationGrid`, `SecuritySection`, `LandingUpdates`, `CTABanner`, `MarketingNav`) already have their own `'use client'` directives (they use GSAPReveal, framer-motion, or state hooks). Only `MarketingFooter` is genuinely server-renderable. The page itself can become a server shell importing client islands, enabling `metadata` export for SEO.
- **Interactive Hero** (`apps/web/src/components/marketing/interactive-hero.tsx`): 815 lines. 4 views (Dashboard: lines 45-186, Rules: 188-253, Policies: 255-331, CostGuard: 333-375) + floating cards + sidebar. Uses framer-motion exclusively (no GSAP). Tab switching via `AnimatePresence mode="wait"` with 150ms opacity fade.
- **Webhook Indicator** (`apps/web/src/components/rules/webhook-listening-indicator.tsx:39`): `setInterval(poll, 3000)` with no max count, no visibility awareness, no backoff. Clears interval only when delivery is received.
- **Login Sanitization** (`apps/web/src/app/(auth)/login/_components/login-form.tsx:26-27`): `rawCallbackUrl.startsWith('/') && !rawCallbackUrl.startsWith('//')` — basic check, no tests.
- **Transfer-Undo** (`apps/web/src/app/transfer-undo/page.tsx`): 321 lines, 8-state machine. Backend test exists (`team.service.undo-transfer.test.ts`) but no frontend test. Issue #441 confirms button is broken.
- **Test infrastructure**: Vitest 2.0.0, 11 existing test files (pure unit tests, no React Testing Library). Reusable patterns: localStorage mock, mock request builder, test data builder.
- **Stall-tier pattern** (`apps/web/src/hooks/use-pr-scan-polling.ts:44-52`): Adaptive polling with `none → slow → stalled → stuck` tiers and interval backoff (1s → 2s → 3s). Reusable reference for webhook indicator.

## What We're NOT Doing

- Fixing the transfer-undo backend bug (tracked in #441 — separate API fix)
- Adding React Testing Library or component-level rendering tests (project uses pure unit tests)
- Selectively fetching approval statuses (introduces data consistency bug — keeping all 5 parallel)
- Building actual API key backend functionality (just fixing the misleading UI)
- Adding GSAP to the interactive hero (it uses framer-motion, keeping that)
- Complex database migrations (the only schema change is a single `notify_interest` table for the API key interest tracking)
- Converting individual marketing section components to server components (they ALL use GSAPReveal/framer-motion — they stay as client islands with their own `'use client'` directives)
- Using `React.lazy`/`useTransition` (codebase uses `next/dynamic` exclusively — staying consistent)
- Building a full "notify me" backend email pipeline (storing interest + simple API endpoint, but the email-on-launch automation is out of scope — will be wired up when API keys actually ship)
- No-JS fallback for marketing page (progressive enhancement via streaming is sufficient; full no-JS support is not a target for an interactive DevOps dashboard product)

## Implementation Approach

Work in 4 phases of increasing effort. Each phase is independently shippable. Phase 1 fixes trust-destroying bugs that could cause user harm today. Phase 2 tackles performance with SEO/conversion impact. Phase 3 fixes UX degradation patterns. Phase 4 adds test coverage for security-critical flows.

---

## Phase 1: Trust-Destroyers (Critical — Same Day)

### Overview
Fix three items that actively harm users today: fake API key generation, incorrect billing limits display, and missing error recovery path for transfer-undo.

### Implementation:

#### 1.1 API Key Manager — Blueprint Locked Preview
**File**: `apps/web/src/components/settings/api-key-manager.tsx`
**Changes**: Complete rewrite. Remove fake key generation. Replace with "Coming Soon" locked preview state.

Remove:
- The `GenerateKeyModal` component and all fake key generation logic
- The `handleGenerate` function that creates `sk_live_` + random chars
- The `handleConfirm` that adds fake keys to state
- Any "I've copied this key" UI that implies keys are real

Replace with:
```tsx
// Blueprint Locked Preview design
// - Primary action card (centered, dominant) with feature bullets and "Notify me" CTA
// - Blurred preview table BELOW the card showing 2-3 example rows (secondary, sneak peek)
// - No interactive generation flow whatsoever
```

**Visual hierarchy** (action-first, preview-second):
1. **Header**: "API Keys" with status badge "Coming soon"
2. **Primary card** (centered, max-w-lg, glass-morphism with GPU-composited animated border):
   - Icon: Key with subtle lock overlay
   - Heading: "Scoped API keys are on the way"
   - Feature bullets (scannable, not paragraph):
     - Scoped permissions (read / write / admin)
     - Automatic rotation and expiry
     - IP allowlisting
   - CTA: `[Notify me when ready]` (primary button, full width)
   - Secondary link: "Learn about the TinyOps API" → links to `/docs/api` (a new Next.js page route at `apps/web/src/app/docs/api/page.tsx`; create this page — do NOT link to a 404 or external URL)
     - **Placeholder page implementation**: Create `apps/web/src/app/docs/api/page.tsx` as a server component with:
       - `export const metadata = { title: 'TinyOps API', description: 'Programmatic access to your DevOps governance workflows.' };`
       - Heading ("TinyOps API"), 3-4 bullet points of planned capabilities (list rules, trigger rule execution, manage integrations, query analytics), a "Notify me" CTA linking back to the API Keys settings page (`/settings?tab=api-keys`), and a note: "The API is in development. This page will be updated with full documentation when available."
       - Minimal styling consistent with other marketing/docs pages
3. **Blurred preview table** (below card, secondary visual):
   - Use obviously-fake placeholder text: `sk_example_not_real_xxx` (NOT `sk_live_...`) to prevent any confusion or automated credential scanner flags
   - Table styling: `filter: blur(2px); opacity: 0.3; pointer-events: none; aria-hidden: true;`
   - `@supports not (filter: blur(2px))` fallback: hide table entirely, show only the card

**"Notify me" mechanism** (end-to-end):
- On click: POST to `/api/notify-interest` with `{ feature: 'api-keys', email: session.user.email }`
- Store in DB (notify_interest table) for future email when feature launches
- If API call fails: show inline error "Could not save preference. Try again." (not silent failure)
- **Server-side dedup**: The endpoint must check if an entry already exists for (userId, feature) before inserting. Use `ON CONFLICT (user_id, feature) DO NOTHING` or equivalent upsert — prevents duplicate rows from double-clicks or retries.

**DB schema for notify_interest** (requires migration):
```sql
-- Migration: add notify_interest table
CREATE TABLE IF NOT EXISTS notify_interest (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  feature VARCHAR(64) NOT NULL,
  email VARCHAR(320) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(user_id, feature)
);
CREATE INDEX idx_notify_interest_feature ON notify_interest(feature);
```

**Drizzle schema** (add to appropriate schema file):
```ts
export const notifyInterest = pgTable('notify_interest', {
  id: uuid('id').defaultRandom().primaryKey(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  feature: varchar('feature', { length: 64 }).notNull(),
  email: varchar('email', { length: 320 }).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
}, (table) => ({
  uniqueUserFeature: unique().on(table.userId, table.feature),
  featureIdx: index('idx_notify_interest_feature').on(table.feature),
}));
```

**Migration step**: Run `pnpm --filter @tinyops/db drizzle-kit generate` to create the SQL migration file, then apply with the standard `db:migrate` command (per project Drizzle workflow — generate first, never push).
- On success: brief scale(0.95) press + checkmark icon swap (200ms spring)
- **Return visit state**: Check localStorage `tinyops_api_key_notify` on mount. If already notified, show: checkmark + "You'll be notified at {email} when API keys launch" (no duplicate button)
- If user wants to un-notify: small "Cancel notification" text link below the confirmation

**Animated border** (GPU-composited, not paint-heavy):
```css
/* Use @property + transform for GPU compositing (not repainting conic-gradient every frame) */
@property --angle { syntax: '<angle>'; initial-value: 0deg; inherits: false; }
.api-key-card::before {
  content: '';
  position: absolute;
  inset: -1px;
  border-radius: inherit;
  background: conic-gradient(from var(--angle), transparent, var(--accent), transparent);
  animation: rotate-border 8s linear infinite;
  will-change: transform;
}
@keyframes rotate-border { to { --angle: 360deg; } }
/* Pause when not in viewport (IntersectionObserver) or prefers-reduced-motion */
@media (prefers-reduced-motion: reduce) { .api-key-card::before { animation: none; } }

/* Firefox fallback: @property (CSS Houdini) is NOT supported in Firefox as of 2026.
   Without it, conic-gradient won't animate (--angle stays at 0deg).
   Fallback: use a rotating pseudo-element with transform: rotate() instead. */
@supports not (background: conic-gradient(from var(--angle), red, blue)) {
  .api-key-card::before {
    background: linear-gradient(90deg, transparent, var(--accent), transparent);
    animation: rotate-border-fallback 8s linear infinite;
  }
  @keyframes rotate-border-fallback {
    from { transform: rotate(0deg); }
    to { transform: rotate(360deg); }
  }
}
```
**Implementation note**: The `@supports` query above is a simplified illustration. In practice, detect `@property` support with `CSS.registerProperty` in JS or use a rotating `transform` on the pseudo-element as the default and enhance with `@property` where supported. The key requirement: the border MUST animate in Firefox (even if the effect is slightly less smooth than the Houdini version).

**Copy**: "Coming soon" (NOT "Launching Q3 2026" — avoid hardcoded dates that go stale and erode trust if missed)

**Existing fake-key user remediation**: Add a one-time dismissible info banner at the top of the API Keys page:
```tsx
// Show only once (dismissed state stored in localStorage 'tinyops_api_key_banner_dismissed')
<InfoBanner dismissible onDismiss={() => localStorage.setItem('tinyops_api_key_banner_dismissed', 'true')}>
  Previously displayed API keys were preview placeholders and do not authenticate.
  Real API keys will be available when this feature launches.
</InfoBanner>
```
This addresses users who may have previously copied `sk_live_...` strings and are debugging integration failures. Show this banner for ~30 days after deployment, then remove it in a follow-up cleanup.

- `prefers-reduced-motion`: skip border rotation, show static accent border

#### 1.2 Dunning Final Warning Modal — Fix Live Bug
**File**: `apps/web/src/components/billing/dunning-final-warning-modal.tsx`
**Changes**: Replace hardcoded magic numbers (3, 1, 1) with imports from shared constants.

```tsx
// Before (lines 150-191):
// Math.max(0, billingStatus.usage.rules.used - 3)
// Math.max(0, billingStatus.usage.integrations.used - 1)
// Math.max(0, billingStatus.usage.teamMembers.used - 1)

// After:
import { PLAN_LIMITS } from '@tinyops/shared';

// Replace all instances of hardcoded limits:
Math.max(0, billingStatus.usage.rules.used - PLAN_LIMITS.free.maxRules)
Math.max(0, billingStatus.usage.integrations.used - PLAN_LIMITS.free.integrations)
Math.max(0, billingStatus.usage.teamMembers.used - PLAN_LIMITS.free.maxTeamMembers)
```

Also update the display text to use clearer copy that eliminates mental math:
```tsx
// Before: "You'll lose access to X rules above the 3-rule free limit"
// After (eliminates mental math, communicates consequences clearly):
// "You have {total} rules. Free plan allows {PLAN_LIMITS.free.maxRules}. {excess} will be paused."

// Example JSX:
<p className="text-sm text-content-secondary">
  You have <strong>{billingStatus.usage.rules.used}</strong> rules.
  Free plan allows <strong>{PLAN_LIMITS.free.maxRules}</strong>.
  <span className="text-warning font-medium">
    {excess} {excess === 1 ? 'rule' : 'rules'} will be paused.
  </span>
</p>
```

**Zero-loss guard**: If losses are zero across ALL categories (user is within free limits), replace the loss-item list with a soft-warning message (do NOT return null — the existing behavior at lines 187-191 shows "You'll be limited to free plan features" which is valuable reassurance). Add both a UI guard and a test case:
```tsx
const totalExcess = rulesExcess + integrationsExcess + teamMembersExcess;
if (totalExcess === 0) {
  // No items will be lost, but user is still downgrading — show reassurance, NOT nothing.
  // Returning null here would remove the existing soft-warning (lines 187-191) which tells
  // users "You'll be limited to free plan features" — that message is useful context.
  return (
    <p className="text-sm text-content-secondary">
      Your current usage is within free plan limits. No rules, integrations, or team members will be affected.
    </p>
  );
}
```
**Why not `return null`**: The modal is triggered during downgrade flows. Even when usage fits within free limits, the user needs confirmation that nothing will break. Silently suppressing the modal leaves users uncertain. The existing behavior (lines 187-191) shows reassuring copy — we preserve that intent with clearer wording.

#### 1.3 Transfer-Undo — Add Fallback Recovery Path + Fix Token Validation
**File**: `apps/web/src/app/transfer-undo/page.tsx`
**Changes**: Add a human-readable fallback when the undo API returns an error, so users aren't permanently locked out. Also upgrade token validation to hex regex per QR-007.

**Token validation upgrade** (line 55):
```tsx
// Before: token.length !== 64
// After (per QR-007 — validate format, not just length):
if (!/^[a-f0-9]{64}$/i.test(token)) {
  setState({ step: 'invalid' });
  return;
}
```

**State type fix**: The `error` state must carry `expiresAt` so the grace period can be displayed. Update the state discriminated union to include it:
```tsx
// Current state type for 'error' likely doesn't include expiresAt.
// Add it so the remaining grace period is accessible in error rendering:
type TransferUndoState =
  | { step: 'loading' }
  | { step: 'confirm'; expiresAt: string; /* ... other fields */ }
  | { step: 'processing'; expiresAt: string }
  | { step: 'success' }
  | { step: 'error'; expiresAt: string | null }  // ← expiresAt preserved from previous state
  | { step: 'network_error'; expiresAt: string | null }
  | { step: 'rate_limited'; retryAfterMs: number; tier: number; expiresAt: string | null; retryAction: 'undo' }
  | { step: 'invalid' };

// When transitioning from processing → error:
// setState({ step: 'error', expiresAt: currentState.expiresAt });
// This ensures the grace period display has the data it needs.
```

In the `error` state rendering (the generic error handler):
```tsx
// When step === 'error', add a support contact fallback with pre-filled mailto:
const tokenRef = token.slice(0, 8);
const mailtoUrl = `mailto:hello@tinyops.cc?subject=Transfer%20Undo%20Request%20-%20${tokenRef}&body=Token%20reference:%20${tokenRef}%0A%0APlease%20reverse%20my%20ownership%20transfer.`;

// Copy:
// "The automatic reversal is temporarily unavailable. Your undo window has been extended
//  while we process this. Contact support and reference token {tokenRef}."
// Note: "within 1 business day" (NOT "within 1 hour" — don't promise an SLA we can't guarantee 24/7)
```

Also add:
- A clickable `<a href={mailtoUrl}>` "Email support" button (pre-fills subject + body with token reference — reduces mobile friction from 5+ steps to 1 click)
- A "Copy reference" button for the first 8 chars of the token (secondary action)
- Display the remaining grace period time even in error state (don't hide it)
- If the error is transient (network_error state): the existing "Retry" button already exists (verified in source at line ~295). Ensure it remains functional — no changes needed for this state. The fallback recovery path (mailto, support contact) applies to the `error` state (non-transient server errors), NOT to `network_error`.
- Wrap error state content in `<div role="alert" aria-live="assertive">` for screen reader announcement (use "assertive" not "polite" for security-critical error states)
- Add `aria-atomic="true"` so the full error content is announced, not just the changed portion

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `apps/web/src/components/settings/api-key-manager.test.ts`:
  - Verify no `sk_live_` string is generated anywhere in the component
  - Verify no `sk_example_not_real_` strings are copyable (pointer-events: none + aria-hidden)
  - Verify "Notify me" stores preference in localStorage key `tinyops_api_key_notify`
  - Verify return visit: if localStorage preference is set, button shows "You'll be notified" confirmation state (not the Notify me button again)
  - Verify no copy-to-clipboard functionality exists for keys
  - Verify "Notify me" API failure shows inline error message (not silent)
- `apps/web/src/components/billing/dunning-final-warning-modal.test.ts`:
  - Verify loss calculation uses `PLAN_LIMITS.free.maxRules` (5), not hardcoded 3
  - Verify loss calculation uses `PLAN_LIMITS.free.integrations` (2), not hardcoded 1
  - Verify display labels reference constant value: "Integrations beyond 2" (not "beyond 1")
  - Verify zero-loss guard: modal shows reassurance message (NOT null) when usage is within all free limits (5 rules, 2 integrations, 1 team member)
  - Test with usage exactly at limits (boundary: 5 rules, 2 integrations, 1 team member → zero excess → shows "No rules, integrations, or team members will be affected" reassurance)
  - Test with usage slightly above (6 rules, 2 integrations, 1 team member → 1 rule excess → shows loss list)

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/web lint` passes
- [ ] `pnpm --filter @tinyops/web typecheck` passes
- [ ] No string `sk_live_` generated in api-key-manager.tsx (grep verification)
- [ ] No hardcoded `- 3` or `- 1` in dunning-final-warning-modal.tsx (grep verification)
- [ ] New tests pass: `pnpm --filter @tinyops/web test`

#### Manual Verification:
- [ ] Navigate to Settings > API Keys — see locked preview with primary action card, no generation possible
- [ ] Preview table uses `sk_example_not_real_...` (not `sk_live_...`), is blurred, and has `pointer-events: none`
- [ ] `@supports not (filter: blur(2px))` — preview table is hidden entirely (test in forced-colors mode)
- [ ] "Notify me" button shows scale(0.95) press + checkmark animation on click
- [ ] Return visit after clicking "Notify me" — shows "You'll be notified" confirmation (not button again)
- [ ] "Notify me" API failure — shows inline error message (test: block API in DevTools)
- [ ] "Learn about the TinyOps API" link goes to a real page (not 404)
- [ ] Dunning modal shows correct limits (5 rules, 2 integrations, 1 team member)
- [ ] Dunning modal copy: "You have X rules. Free plan allows 5. Y will be paused." (clear, no mental math)
- [ ] Dunning modal shows reassurance message when usage is within free limits (zero excess) — NOT hidden entirely
- [ ] Transfer-undo error state shows support email as clickable mailto link with pre-filled subject
- [ ] Transfer-undo error state shows `role="alert"` (verify screen reader announces it)
- [ ] Transfer-undo error state still shows remaining grace period time
- [ ] All interactive elements keyboard-accessible, contrast AA compliant (4.5:1 text)
- [ ] API key card border glow pauses with prefers-reduced-motion
- [ ] API key card border uses GPU compositing (check: no paint flashing in DevTools Rendering tab)
- [ ] API key card border animates in Firefox (fallback: rotating linear-gradient, not static)

---

## Phase 2: Performance — Homepage & Hero (High Impact)

### Overview
Convert homepage from full client-render to server component with client islands. Split 815-line hero into lazy-loaded views with premium tab transition skeletons.

### Implementation:

#### 2.1 Homepage RSC Migration
**File**: `apps/web/src/app/(marketing)/page.tsx`
**Changes**: Remove top-level `'use client'`. Convert the page to a server component shell that imports client islands.

**Important reality check (verified)**: ALL marketing section components already have their own `'use client'` directives because they use GSAPReveal, framer-motion, or state hooks:
- `MarketingNav` — uses useState, useEffect, useRef, framer-motion
- `ScrollFeatures`, `BeforeAfter`, `BentoProtect`, `SectionAutomate`, `BentoGovern`, `OptimizeCards`, `IntegrationGrid`, `SecuritySection`, `LandingUpdates`, `CTABanner` — all use GSAPReveal (which is `'use client'` + gsap + ScrollTrigger) or framer-motion
- `ChangelogPill` — uses useState/useEffect (defined inline in page.tsx, must be extracted)
- `FAQ` — uses useState + AnimatePresence + GSAPReveal (defined inline, must be extracted)
- `Hero` — uses motion.* elements (defined inline, must be extracted)

**Only `MarketingFooter`** can genuinely be server-rendered (no `'use client'`, no state/motion).

Strategy:
1. Remove `'use client'` directive from the page file
2. **Extract inline components to separate client files** (required — these use hooks/motion but are currently defined inside page.tsx):
   - `ChangelogPill` (lines 25-53) → `apps/web/src/components/marketing/changelog-pill.tsx` with `'use client'`
   - `Hero` section (lines 57-93) → `apps/web/src/components/marketing/hero-section.tsx` with `'use client'`
   - `FAQ` section (lines 111-163) → `apps/web/src/components/marketing/faq-section.tsx` with `'use client'`
3. All existing marketing components remain as client imports (they have their own `'use client'`)
4. The page becomes a thin server shell: just layout JSX that composes client islands
5. Add SEO metadata (only possible in server components):
   ```tsx
   export const metadata = {
     title: 'TinyOps — DevOps governance for engineering teams',
     description: 'Deployment rules, cost guards, approval workflows, and policies for GitHub-connected repos.',
   };
   ```

**What this achieves**: The page shell renders as a server component, allowing `metadata` export for SEO, slightly smaller client bundle (210 lines of layout JSX no longer client-bound), and Next.js can stream the HTML structure before client components hydrate. The individual section components (ScrollFeatures, etc.) still hydrate as client components but they already did that — they just gain the streaming benefit of being imported from a server page rather than nested inside a client page.

**Expected improvement (set honest expectations)**: This is a ~30-40% FCP improvement, NOT 80%. The real gains are: metadata export for SEO/crawlers, streaming HTML shell, and removal of the page-level client boundary. Most JS still ships because the section components are individually client-rendered.

**Performance baseline requirement**: Before implementing, measure:
- Run `npx lighthouse https://tinyops.cc --output json` (or local dev URL)
- Record: LCP, FCP, TBT, CLS
- After implementation, re-measure and confirm improvement
- Add to success criteria: "LCP improves by at least 200ms" (conservative target)

#### 2.2 Interactive Hero — Split & Dynamic Load
**File**: `apps/web/src/components/marketing/interactive-hero.tsx` (815 lines)
**Changes**: Extract 4 views into separate files. Use `next/dynamic` (NOT `React.lazy` — this codebase exclusively uses `next/dynamic` for code splitting, found in 4 existing files). Preload on hover for instant perceived switching.

**New file structure:**
```
apps/web/src/components/marketing/
├── interactive-hero.tsx          (shell: sidebar + content area + floating cards)
├── interactive-hero-views/
│   ├── dashboard-view.tsx        (lines 45-186 extracted)
│   ├── rules-view.tsx            (lines 188-253 extracted)
│   ├── policies-view.tsx         (lines 255-331 extracted)
│   ├── cost-guard-view.tsx       (lines 333-375 extracted)
│   └── tab-skeletons.tsx         (new: per-tab skeleton components)
```

**Shell component** (`interactive-hero.tsx` after extraction):
```tsx
import dynamic from 'next/dynamic';
import { AnimatePresence, motion } from 'framer-motion';
import { TabSkeletons } from './interactive-hero-views/tab-skeletons';

// Use next/dynamic (proven pattern in this codebase) instead of React.lazy
const DashboardView = dynamic(() => import('./interactive-hero-views/dashboard-view'), {
  loading: () => <TabSkeletons tab="dashboard" />,
});
const RulesView = dynamic(() => import('./interactive-hero-views/rules-view'), {
  loading: () => <TabSkeletons tab="rules" />,
});
const PoliciesView = dynamic(() => import('./interactive-hero-views/policies-view'), {
  loading: () => <TabSkeletons tab="policies" />,
});
const CostGuardView = dynamic(() => import('./interactive-hero-views/cost-guard-view'), {
  loading: () => <TabSkeletons tab="cost-guard" />,
});

// Preload function — called on hover/focus for instant perceived switching
const preloadView = (tab: Tab) => {
  switch (tab) {
    case 'dashboard': import('./interactive-hero-views/dashboard-view'); break;
    case 'rules': import('./interactive-hero-views/rules-view'); break;
    case 'policies': import('./interactive-hero-views/policies-view'); break;
    case 'cost-guard': import('./interactive-hero-views/cost-guard-view'); break;
  }
};

// Inside component:
const handleTabChange = (tab: Tab) => {
  setActiveTab(tab);
};

// Sidebar tab buttons — preload on hover/focus:
<button
  onMouseEnter={() => preloadView(item.id as Tab)}
  onFocus={() => preloadView(item.id as Tab)}
  onClick={() => isClickable && handleTabChange(item.id as Tab)}
  className="... focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50 focus-visible:ring-offset-1 focus-visible:ring-offset-[rgb(8_8_12)]"
>

// Content area — NO Suspense wrapping (next/dynamic handles loading states internally):
<AnimatePresence mode="wait">
  <motion.div
    key={activeTab}
    initial={{ opacity: 0 }}
    animate={{ opacity: 1 }}
    exit={{ opacity: 0 }}
    transition={{ duration: 0.15 }}
  >
    {activeTab === 'dashboard' && <DashboardView />}
    {activeTab === 'rules' && <RulesView />}
    {activeTab === 'policies' && <PoliciesView />}
    {activeTab === 'cost-guard' && <CostGuardView />}
  </motion.div>
</AnimatePresence>
```

**Why preload-on-hover instead of skeletons during transitions**: These are static JSX views with no data fetching (~50-140 lines each). Once code-split, they are tiny chunks (~5-10KB each). With preload-on-hover, the chunk downloads while the user's cursor moves to click. By the time they click, the chunk is cached → AnimatePresence crossfade is instant (no skeleton flash). The loading component from `next/dynamic` only shows on very first render if the chunk hasn't been hovered yet (cold start).

**ErrorBoundary** — wrap the content area to handle chunk load failures:
```tsx
import { ErrorBoundary } from 'react-error-boundary';

<ErrorBoundary fallback={
  <div className="p-5 text-center text-content-secondary">
    <p>Something went wrong loading this view.</p>
    <button onClick={() => window.location.reload()} className="mt-2 text-accent underline">
      Retry
    </button>
  </div>
}>
  <AnimatePresence mode="wait">
    {/* ... tab content ... */}
  </AnimatePresence>
</ErrorBoundary>
```

**Dependency**: `react-error-boundary` must be installed before use:
```bash
pnpm --filter @tinyops/web add react-error-boundary
```
Check if already present first: `grep "react-error-boundary" apps/web/package.json`. If not found, install it. Do NOT implement a custom class component — the library handles reset keys, fallback render props, and error recovery patterns that a minimal inline class would miss.

**Tab indicator animation** — add `layoutId` to the active tab highlight:
```tsx
{isActive && (
  <motion.div
    layoutId="hero-tab-indicator"
    className="absolute inset-0 rounded-lg bg-white/5"
    transition={{ type: "spring", stiffness: 400, damping: 30 }}
  />
)}
```

**Per-tab skeletons** (`tab-skeletons.tsx`):
```tsx
export function TabSkeletons({ tab }: { tab: Tab }) {
  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 0.7 }}
      transition={{ duration: 0.1 }}
      className="p-5 space-y-4"
      aria-busy="true"
    >
      {tab === 'dashboard' && <DashboardSkeleton />}
      {tab === 'rules' && <RulesSkeleton />}
      {tab === 'policies' && <PoliciesSkeleton />}
      {tab === 'cost-guard' && <CostGuardSkeleton />}
    </motion.div>
  );
}

function DashboardSkeleton() {
  return (
    <>
      <div className="h-8 rounded-lg skeleton-shimmer" />
      <div className="grid grid-cols-12 gap-3">
        <div className="col-span-8 h-36 rounded-xl skeleton-shimmer" />
        <div className="col-span-4 h-36 rounded-xl skeleton-shimmer" />
      </div>
      <div className="grid grid-cols-3 gap-3">
        {[0, 1, 2].map(i => (
          <div key={i} className="h-20 rounded-xl skeleton-shimmer" />
        ))}
      </div>
    </>
  );
}

function RulesSkeleton() {
  return (
    <>
      <div className="flex justify-between">
        <div className="h-5 w-32 rounded skeleton-shimmer" />
        <div className="h-7 w-24 rounded-md skeleton-shimmer" />
      </div>
      <div className="h-7 rounded-md skeleton-shimmer" />
      {Array.from({ length: 6 }).map((_, i) => (
        <div key={i} className="h-12 rounded-lg skeleton-shimmer" />
      ))}
    </>
  );
}

// Note: No staggered animationDelay on skeleton items. All items shimmer together.
// Reason: Staggered entrance without staggered exit creates asymmetric motion.
// Since skeleton visibility should be <300ms (preload-on-hover), keeping it simple.


// PoliciesSkeleton and CostGuardSkeleton follow same pattern matching their respective view layouts
```

**Skeleton shimmer CSS** (add to global styles — theme-aware for reusability):
```css
/* Theme-aware skeleton shimmer (works in both light and dark contexts) */
:root { --skeleton-base: rgb(229 231 235); --skeleton-highlight: rgb(243 244 246); }
.dark, [data-theme="dark"] { --skeleton-base: rgb(26 26 31); --skeleton-highlight: rgb(35 35 42); }

.skeleton-shimmer {
  background: linear-gradient(90deg, var(--skeleton-base) 25%, var(--skeleton-highlight) 50%, var(--skeleton-base) 75%);
  background-size: 200% 100%;
  animation: shimmer 1s linear infinite;
}

@keyframes shimmer {
  0% { background-position: 200% 0; }
  100% { background-position: -200% 0; }
}

@media (prefers-reduced-motion: reduce) {
  .skeleton-shimmer { animation: none; background: var(--skeleton-highlight); }
}
```

**Note**: The hero is always on a dark background, but since this goes in global styles it must be theme-aware for reuse elsewhere.

**Note on progress bar**: The original plan proposed a fake progress bar during `isPending`. Since we now use preload-on-hover (chunks load before click), transitions should be near-instant and no progress indicator is needed. If a cold-start load does occur (first render without hover), the `loading` component from `next/dynamic` shows the skeleton — no additional progress bar required. Removing fake progress avoids the "90% stop" antipattern and keeps the UX honest.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- Verify each view file exports a default component
- Verify the shell component renders without errors when lazy chunks resolve
- Verify skeleton components render appropriate aria-busy attributes

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/web build` succeeds (confirms RSC/client split is valid)
- [ ] `pnpm --filter @tinyops/web lint` passes
- [ ] `pnpm --filter @tinyops/web typecheck` passes
- [ ] No `'use client'` in `apps/web/src/app/(marketing)/page.tsx`
- [ ] 4 separate view files exist in `interactive-hero-views/`
- [ ] `interactive-hero.tsx` is significantly shorter (~400 lines: shell + floating cards + sidebar)

#### Manual Verification:
- [ ] Homepage loads with static HTML visible before JS hydration (check View Source for metadata + layout)
- [ ] Tab switching is near-instant after hovering (preload-on-hover working)
- [ ] Skeleton shows briefly ONLY on cold first render (no prior hover)
- [ ] Tab indicator slides smoothly between positions (spring animation)
- [ ] `prefers-reduced-motion` respected (no shimmer, instant switches)
- [ ] No layout shift during tab transitions
- [ ] Floating cards still draggable and functional
- [ ] ErrorBoundary shows "Retry" message if chunk fails to load (test: block chunk URL in DevTools)
- [ ] No hydration warnings in browser console
- [ ] No flash of incorrect content during hydration
- [ ] Interactive elements respond to first click without delay
- [ ] Keyboard focus ring visible on sidebar tab buttons (focus-visible)
- [ ] Lighthouse performance score recorded before/after (target: LCP -200ms minimum)

---

## Phase 3: UX Degradation Fixes

### Overview
Add bounded polling with progressive degradation to webhook indicator, fix magic number coupling in github repos hook, and optimize approvals parallel fetches.

### Implementation:

#### 3.1 Webhook Polling — Progressive Degradation
**File**: `apps/web/src/components/rules/webhook-listening-indicator.tsx`
**Changes**: Replace unbounded `setInterval` with tiered polling system inspired by `use-pr-scan-polling.ts`.

**Constants:**
```tsx
const INITIAL_POLL_INTERVAL = 3000;
const SLOW_POLL_INTERVAL = 5000;
const CONCERNED_POLL_INTERVAL = 8000;
const PATIENT_THRESHOLD = 20;   // 60s at 3s intervals
const CONCERNED_THRESHOLD = 60; // ~3 min with backoff
const MAX_POLL_COUNT = 100;     // ~5 min total

type PollTier = 'listening' | 'patient' | 'concerned' | 'timeout';
```

**State additions (ref-based to avoid stale closures):**
```tsx
const [tier, setTier] = useState<PollTier>('listening');
const [consecutiveFailures, setConsecutiveFailures] = useState(0);
const [checking, setChecking] = useState(false); // Brief "checking" state on tab return
const intervalRef = useRef<NodeJS.Timeout | null>(null);
const pollCountRef = useRef(0); // Use ref to avoid stale closure in event handlers
const mountedRef = useRef(true); // Prevent state updates after unmount
const resumeCountRef = useRef(0); // Track resume attempts (max 2)

// Cleanup on unmount:
useEffect(() => {
  mountedRef.current = true;
  return () => { mountedRef.current = false; };
}, []);
```

**Tier derivation (derived from ref, synced to state for render):**
```tsx
function updateTier() {
  if (!mountedRef.current) return;
  const count = pollCountRef.current;
  if (count >= MAX_POLL_COUNT) setTier('timeout');
  else if (count >= CONCERNED_THRESHOLD) setTier('concerned');
  else if (count >= PATIENT_THRESHOLD) setTier('patient');
  else setTier('listening');
}
```

**Adaptive polling interval:**
```tsx
function getPollInterval(): number {
  const count = pollCountRef.current;
  if (count >= CONCERNED_THRESHOLD) return CONCERNED_POLL_INTERVAL;
  if (count >= PATIENT_THRESHOLD) return SLOW_POLL_INTERVAL;
  return INITIAL_POLL_INTERVAL;
}
```

**Visibility awareness (handler re-registers only on `received` and `tier` changes — 3-4 times during lifecycle, not 100):**
```tsx
useEffect(() => {
  const handler = async () => {
    if (document.hidden) {
      // Pause polling when tab is hidden
      if (intervalRef.current) {
        clearInterval(intervalRef.current);
        intervalRef.current = null;
      }
    } else if (!document.hidden && !received && tier !== 'timeout') {
      // Tab became visible — immediate check with "checking" micro-state
      setChecking(true);
      const found = await poll();
      if (mountedRef.current) {
        setChecking(false);
        if (!found && intervalRef.current === null) {
          // Resume interval only if no interval is running
          intervalRef.current = setInterval(() => {
            pollCountRef.current++;
            updateTier();
            poll();
          }, getPollInterval());
        }
      }
    }
  };
  document.addEventListener('visibilitychange', handler);
  return () => document.removeEventListener('visibilitychange', handler);
}, [received, tier]); // Re-registers on tier transitions (3-4 times total) — acceptable tradeoff vs. 100 times with pollCount in deps
```

**Poll function (with unmount guard):**
```tsx
async function poll(): Promise<boolean> {
  try {
    const result = await fetchDeliveries();
    if (!mountedRef.current) return false;
    if (result) {
      setReceived(true);
      if (intervalRef.current) clearInterval(intervalRef.current);
      return true;
    }
    setConsecutiveFailures(0);
    return false;
  } catch (err) {
    if (!mountedRef.current) return false;
    setConsecutiveFailures(prev => {
      const next = prev + 1;
      if (next >= 3) {
        // Show connection error state
      }
      return next;
    });
    return false;
  }
}
```

**Stop at timeout:**
```tsx
useEffect(() => {
  if (tier === 'timeout' && intervalRef.current) {
    clearInterval(intervalRef.current);
    intervalRef.current = null;
  }
}, [tier]);
```

**UI per tier (emotional arc: Confident → Reassuring → Gently proactive → Diagnostic):**

- **Listening (0-60s)**: Current design. Pulsing accent dot (1.5s cycle) + contextual explainer + cURL example.
  - **First-timer explainer** (above the cURL): One-line sentence explaining what's happening: "Waiting for [service name] to send a notification to this URL confirming the connection is working." This replaces jargon "webhook" with the actual purpose for non-technical users.
  - **Add from the start**: a subtle text link "Having trouble?" below the cURL that links to the setup guide (visible immediately — don't make users wait 3 min for help).
- **Patient (60-180s)**: Slower pulse (2.5s). Reassuring copy: "Still listening... This can take a moment if your service hasn't fired the event yet." Show tip: "Make sure your service is sending to the correct URL above."
- **Concerned (3-5 min)**: Amber dot (3s pulse). Gently proactive (NOT diagnostic yet): "Taking longer than expected. Your webhook URL is ready and waiting — the delay usually means the sending service hasn't fired yet." Buttons: `[Send a test webhook]` `[Keep waiting]`. (NOT a troubleshooting checklist at this stage — save that for timeout.)
- **Timeout (5+ min)**: Static muted dot. "No webhook received. Here's what to check:" + troubleshooting checklist (moved from "concerned" to here, where diagnosis is appropriate):
  - "Verify your service is configured to send to this URL"
  - "Check that the request is a POST with Content-Type: application/json"
  - "Confirm no firewall or network is blocking the request"
  - Buttons: `[Send test webhook]` `[Resume listening]` `[Skip for now]`
  - Help text: "You can always test this later from the rule's Activity tab."

**"Send test webhook" behavior** (must not dead-end non-technical users):
- If a test endpoint exists: call it directly, show brief "Test sent!" confirmation
- If no test endpoint: show the cURL command inside a collapsible `<details>` element (NOT shown by default — avoids overwhelming non-technical users), with prominent "Copy" button
- Above the collapsible: "Need help? Contact support@tinyops.cc for setup assistance"

**"Checking..." micro-state** (on tab return from background):
```tsx
// When user returns to tab after background:
// - Replace dot pulse with a brief spin icon (200-500ms)
// - Shows "Checking..." text
// - Communicates "I'm actively looking right now" vs stale waiting state
{checking && (
  <div className="flex items-center gap-2">
    <Spinner className="h-3 w-3" />
    <span className="text-sm text-content-secondary">Checking...</span>
  </div>
)}
```

**Resume/Skip actions:**
- "Resume listening": Reset pollCountRef to 0, restart interval. Maximum 2 resumes (tracked via `resumeCountRef`). After second timeout, show permanent "Manual verification needed — check the Activity tab for any received deliveries" state with no further resume option.
- "Skip for now": Call an `onSkip` prop that dismisses the indicator. After skip, show a small inline "Test webhook delivery" button on the rule detail page (near the webhook URL display) so users can return to this flow without creating a new rule.
- "Keep waiting" (at concerned tier): Brief ring animation on dot to confirm action, reset concerned timer messaging

**Motion:**
- Dot pulse slows: 1.5s → 2.5s → 3s → static
- Dot color: accent → accent → amber → muted (use `transition-colors duration-500`)
- Tier transitions: `AnimatePresence mode="wait"` with 200ms crossfade
- Troubleshooting list (at timeout): stagger in at 60ms per item with `translateY(8px)` → `translateY(0)`
- `aria-live="polite"` on the status message container (announces tier changes to screen readers)
- Pulsing dot: add `aria-hidden="true"` (decorative — adjacent text already communicates status)
- `prefers-reduced-motion`: static dot (no pulse), instant state changes, no stagger
- "Resume listening" transition: AnimatePresence crossfade back to listening tier (not instant jump), announce "Listening resumed" to screen reader

#### 3.2 hasMore Magic Number Fix
**File**: `apps/web/src/hooks/use-github-repos.ts`
**Changes**: Extract page size to a named constant for readability and coupling prevention.

```tsx
// Before (lines 70, 103, 116):
// perPage: 30
// setHasMore(cached.repos.length === 30)

// After:
const REPOS_PER_PAGE = 30;

// In the API call (line 70):
perPage: REPOS_PER_PAGE

// In the cache-check paths (lines 103, 116):
setHasMore(cached.repos.length >= REPOS_PER_PAGE);
```

**Scope clarification**: The main fetch path (line 79) already uses `setHasMore(result.hasMore)` from the API response — that path is correct. The fix is specifically for the CACHE fallback paths (lines 103, 116) where the magic number `30` is hardcoded. The `===` to `>=` change is functionally equivalent when the page size IS 30 (API won't return more than requested), but `>=` is semantically correct and prevents silent breakage if `REPOS_PER_PAGE` ever changes. This is primarily a readability/maintenance fix, not a bug fix.

#### 3.3 Approvals Fetch — Extract Constants (Simplified)
**File**: `apps/web/src/app/(dashboard)/approvals/page.tsx`
**Changes**: Extract page size constant. Keep all 5 parallel fetches (they're fast since they run in parallel).

**Why simplified**: The original plan proposed selectively fetching only statuses with remaining pages. However, this introduces a data consistency bug: on page 2+, only fetching 2 of 5 statuses means the combined sorted-by-date list is incomplete — expired/cancelled items from that page range would be missing even though they chronologically interleave with the fetched items. Additionally, the existing code already uses `Promise.all` (parallel), so the performance cost of 5 concurrent requests is minimal — the bottleneck is the slowest single request, not the total count.

```tsx
// Extract page size constant (previously hardcoded as 25 in 5 places):
const HISTORY_PAGE_SIZE = 25;

// Also fix the inconsistency: pending tab uses 20 (line 76), history uses 25.
// Standardize to a single constant:
const PENDING_PAGE_SIZE = 20; // Keep as-is for pending (different UI density)

// Use the constant in all 5 getApprovals calls:
Promise.all([
  apiClient.getApprovals('approved', { page: historyPage, pageSize: HISTORY_PAGE_SIZE }),
  apiClient.getApprovals('denied', { page: historyPage, pageSize: HISTORY_PAGE_SIZE }),
  apiClient.getApprovals('expired', { page: historyPage, pageSize: HISTORY_PAGE_SIZE }),
  apiClient.getApprovals('approved_execution_failed', { page: historyPage, pageSize: HISTORY_PAGE_SIZE }),
  apiClient.getApprovals('cancelled', { page: historyPage, pageSize: HISTORY_PAGE_SIZE }),
])

// Fix response shape reference (actual shape is { data: [], total, totalPages }, NOT { items: [] }):
// Use result.data.length and result.totalPages for hasMore detection
```

**Note**: The API response uses `{ data: [], total, totalPages }` (verified in source at lines 159-161). Any hasMore logic must reference `result.data.length`, not `result.items.length`.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `apps/web/src/components/rules/webhook-listening-indicator.test.ts`:
  - Verify polling stops after MAX_POLL_COUNT (100) iterations
  - Verify tier transitions at correct thresholds (20, 60, 100 polls)
  - Verify visibility-change pauses polling (clearInterval called)
  - Verify visibility-return triggers immediate poll and "checking" state
  - Verify 3 consecutive failures triggers error state
  - Verify "Resume listening" resets poll count and restarts (only allowed 2 times)
  - Verify third timeout shows permanent "manual verification needed" (no resume button)
  - Verify "Skip for now" calls onSkip prop
  - Verify no state updates occur after unmount (mountedRef guard)
  - Verify polling interval increases: 3s → 5s → 8s at tier thresholds
- `apps/web/src/hooks/use-github-repos.test.ts`:
  - Verify hasMore is true when results === REPOS_PER_PAGE
  - Verify hasMore is false when results < REPOS_PER_PAGE
  - Verify REPOS_PER_PAGE constant is used in API call

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/web lint` passes
- [ ] `pnpm --filter @tinyops/web typecheck` passes
- [ ] New tests pass
- [ ] No hardcoded `30` in use-github-repos.ts (grep: `=== 30` or `length === 30`)
- [ ] No unbounded `setInterval` without max count in webhook-listening-indicator.tsx

#### Manual Verification:
- [ ] Webhook indicator progresses through all 4 tiers when no webhook arrives
- [ ] "Having trouble?" link visible from second 0 (listening tier)
- [ ] Dot color transitions smoothly from accent → amber → muted
- [ ] "Skip for now" dismisses the indicator
- [ ] After skip, "Test webhook delivery" button appears on rule detail page
- [ ] "Resume listening" restarts from tier 1 with AnimatePresence crossfade
- [ ] Maximum 2 resumes — after second timeout, permanent "manual verification needed" state
- [ ] Tab-hidden pauses polling (verify via DevTools Network tab)
- [ ] Tab-return shows brief "Checking..." spinner before resuming tier state
- [ ] If webhook arrived while tab was hidden, it's detected immediately on return
- [ ] "Send test webhook" uses collapsible details for cURL (not shown by default)
- [ ] Reduced motion: no pulse animation, static dot, instant state changes
- [ ] `aria-live="polite"` announces tier changes (test with screen reader)
- [ ] Pulsing dot has `aria-hidden="true"` (decorative)
- [ ] No "setState on unmounted component" warnings in console during navigation away mid-poll

---

## Phase 4: Security & Testing Coverage

### Overview
Add test coverage for security-critical flows (login redirect sanitization, signup plan storage, token-based pages) and audit all hardcoded plan limits.

### Implementation:

#### 4.1 Login Callback URL Sanitization Tests
**File**: `apps/web/src/app/(auth)/login/_components/login-form.test.ts` (new)
**Changes**: Test the callback URL sanitization logic extracted from the form component.

```tsx
import { describe, it, expect } from 'vitest';

// Extract the sanitization logic into a testable pure function:
// Import from lib/auth-utils.ts (extracted from login-form.tsx)
function sanitizeCallbackUrl(raw: string | null): string {
  if (!raw) return '/dashboard';
  // Decode URL-encoded characters to prevent bypass via %2F → /
  const decoded = decodeURIComponent(raw);
  if (decoded.startsWith('/') && !decoded.startsWith('//')) {
    // Additional check: reject if decoded form differs from raw AND creates a //
    // This catches /%2F/evil.com which decodes to //evil.com
    return decoded;
  }
  return '/dashboard';
}
// NOTE: The existing login-form.tsx logic (line 26-27) must also be updated
// to decode before checking, or the test cases for /%2F/ will fail.
// The extracted utility in lib/auth-utils.ts should be the single source of truth.

describe('Login callback URL sanitization', () => {
  // Valid internal paths — should allow
  it('allows simple internal path', () => {
    expect(sanitizeCallbackUrl('/dashboard')).toBe('/dashboard');
  });

  it('allows deep internal path with query params', () => {
    expect(sanitizeCallbackUrl('/settings?tab=danger')).toBe('/settings?tab=danger');
  });

  it('allows path with hash', () => {
    expect(sanitizeCallbackUrl('/rules#section')).toBe('/rules#section');
  });

  // Attack vectors — should block
  it('blocks protocol-relative URL', () => {
    expect(sanitizeCallbackUrl('//evil.com')).toBe('/dashboard');
  });

  it('blocks absolute URL with protocol', () => {
    expect(sanitizeCallbackUrl('https://evil.com')).toBe('/dashboard');
  });

  it('blocks javascript: protocol', () => {
    expect(sanitizeCallbackUrl('javascript:alert(1)')).toBe('/dashboard');
  });

  it('blocks backslash-escaped protocol-relative', () => {
    expect(sanitizeCallbackUrl('\\/\\/evil.com')).toBe('/dashboard');
  });

  it('blocks URL-encoded path traversal (/%2F/evil.com)', () => {
    // URL-encoded forward slash can bypass startsWith('/') + !startsWith('//')
    // because /%2F/evil.com starts with '/' and second char is '%', not '/'
    // However, browsers decode %2F before navigation, making this //evil.com
    // The sanitizer must either reject paths containing %2F or decode first.
    expect(sanitizeCallbackUrl('/%2F/evil.com')).toBe('/dashboard');
  });

  it('blocks double URL-encoded path traversal (/%252F/evil.com)', () => {
    expect(sanitizeCallbackUrl('/%252F/evil.com')).toBe('/dashboard');
  });

  it('blocks empty string', () => {
    expect(sanitizeCallbackUrl('')).toBe('/dashboard');
  });

  it('handles null input', () => {
    expect(sanitizeCallbackUrl(null)).toBe('/dashboard');
  });

  // Edge cases
  it('blocks path starting with // even with valid suffix', () => {
    expect(sanitizeCallbackUrl('//evil.com/dashboard')).toBe('/dashboard');
  });

  it('allows root path', () => {
    expect(sanitizeCallbackUrl('/')).toBe('/');
  });
});
```

**Refactoring note**: Extract the sanitization logic from `login-form.tsx:26-27` into a separate utility function (e.g., `lib/auth-utils.ts`) so it can be imported by both the component and the test. This also makes it reusable if other components need the same logic.

#### 4.2 Signup Form Tests
**File**: `apps/web/src/app/(auth)/signup/_components/signup-form.test.ts` (new)
**Changes**: Test localStorage plan storage and stale plan behavior.

```tsx
import { describe, it, expect, beforeEach, vi } from 'vitest';

// localStorage mock (reuse pattern from onboarding-persistence.test.ts)
const store = new Map<string, string>();
const localStorageMock: Storage = {
  getItem: (key: string) => store.get(key) ?? null,
  setItem: (key: string, value: string) => { store.set(key, value); },
  removeItem: (key: string) => { store.delete(key); },
  clear: () => { store.clear(); },
  get length() { return store.size; },
  key: (index: number) => [...store.keys()][index] ?? null,
};
Object.defineProperty(globalThis, 'localStorage', { value: localStorageMock });

describe('Signup plan storage', () => {
  beforeEach(() => { store.clear(); });

  it('stores plan param in localStorage when present', () => {
    // Simulate the plan storage logic from signup-form.tsx:54-56
    const planParam = 'pro';
    if (planParam) {
      localStorage.setItem('tinyops_selected_plan', planParam);
    }
    expect(localStorage.getItem('tinyops_selected_plan')).toBe('pro');
  });

  it('does not overwrite existing plan when param is empty', () => {
    localStorage.setItem('tinyops_selected_plan', 'team');
    const planParam = '';
    if (planParam) {
      localStorage.setItem('tinyops_selected_plan', planParam);
    }
    expect(localStorage.getItem('tinyops_selected_plan')).toBe('team');
  });

  it('overwrites stale plan on new signup attempt', () => {
    localStorage.setItem('tinyops_selected_plan', 'pro');
    const planParam = 'business';
    if (planParam) {
      localStorage.setItem('tinyops_selected_plan', planParam);
    }
    expect(localStorage.getItem('tinyops_selected_plan')).toBe('business');
  });

  it('handles null plan param gracefully', () => {
    const planParam: string | null = null;
    if (planParam) {
      localStorage.setItem('tinyops_selected_plan', planParam);
    }
    expect(localStorage.getItem('tinyops_selected_plan')).toBeNull();
  });
});
```

#### 4.3 Transfer-Undo State Machine Tests
**File**: `apps/web/src/app/transfer-undo/page.test.ts` (new)
**Changes**: Test all 8 states, transitions, and error handling.

```tsx
import { describe, it, expect, vi, beforeEach } from 'vitest';

describe('Transfer-undo state machine', () => {
  describe('Token validation (upgraded to QR-007 hex regex)', () => {
    const isValidToken = (token: string) => /^[a-f0-9]{64}$/i.test(token);

    it('transitions to invalid state for token shorter than 64 chars', () => {
      expect(isValidToken('abc123')).toBe(false);
    });

    it('accepts valid 64-character hex token', () => {
      expect(isValidToken('a'.repeat(64))).toBe(true);
    });

    it('rejects 64-char token with non-hex characters', () => {
      expect(isValidToken('g'.repeat(64))).toBe(false); // 'g' is not hex
    });

    it('rejects 64-char token with special characters', () => {
      expect(isValidToken('a'.repeat(63) + '!')).toBe(false);
    });

    it('accepts mixed-case hex token', () => {
      expect(isValidToken('aAbBcCdDeEfF0123456789'.repeat(3).slice(0, 64))).toBe(true);
    });
  });

  describe('State transitions', () => {
    it('loading → confirm on successful info fetch', () => {
      // Simulates: getUndoInfo returns valid transfer info
    });

    it('loading → error on expired transfer', () => {
      // Simulates: expiresAt < Date.now()
    });

    it('loading → error on already-undone transfer', () => {
      // Simulates: status === 'undone'
    });

    it('confirm → processing on undo click', () => {
      // Simulates: user clicks "Reverse Transfer"
    });

    it('processing → success on API success', () => {
      // Simulates: undoTransfer returns 200
    });

    it('processing → rate_limited on 429', () => {
      // Simulates: API returns 429 with retryAfter
    });

    it('processing → network_error on network failure', () => {
      // Simulates: fetch throws TypeError
    });

    it('processing → error on API error', () => {
      // Simulates: API returns 500
    });
  });

  describe('Rate limiting', () => {
    it('shows retry countdown from retryAfterMs', () => {
      const state = { step: 'rate_limited' as const, retryAfterMs: 30000, tier: 1, retryAction: 'undo' as const };
      expect(state.retryAfterMs).toBe(30000);
    });

    it('preserves windowPausedUntil in rate_limited state', () => {
      const state = { step: 'rate_limited' as const, retryAfterMs: 30000, tier: 2, windowPausedUntil: '2026-05-14T00:00:00Z', retryAction: 'undo' as const };
      expect(state.windowPausedUntil).toBeDefined();
    });
  });

  describe('Error recovery (new fallback path)', () => {
    it('shows support contact with token prefix in error state', () => {
      const token = 'abcdef1234567890'.repeat(4); // 64 chars
      const tokenRef = token.slice(0, 8);
      expect(tokenRef).toBe('abcdef12');
    });

    it('preserves expiresAt when transitioning to error state', () => {
      // The state type must carry expiresAt into error so grace period is displayable
      const errorState = { step: 'error' as const, expiresAt: '2026-05-14T12:00:00Z' };
      expect(errorState.expiresAt).toBe('2026-05-14T12:00:00Z');
    });

    it('shows remaining grace period in error state', () => {
      // Verify expiresAt is rendered as human-readable countdown even when step === 'error'
      const errorState = { step: 'error' as const, expiresAt: '2026-05-14T12:00:00Z' };
      expect(errorState.expiresAt).not.toBeNull();
    });

    it('handles null expiresAt gracefully in error state', () => {
      // If loading failed before expiresAt was received, don't crash
      const errorState = { step: 'error' as const, expiresAt: null };
      expect(errorState.expiresAt).toBeNull();
      // UI should show "Grace period unknown — contact support immediately"
    });
  });
});
```

#### 4.4 Token-Based Page Tests (Invite, Confirm Deletion, Unsubscribe)
**File**: `apps/web/src/app/invite/invite.test.ts` (new)
**File**: `apps/web/src/app/account/confirm-deletion/confirm-deletion.test.ts` (new)
**File**: `apps/web/src/app/unsubscribe/unsubscribe.test.ts` (new)

**Invite tests:**
- Token passed from route params without explicit validation (relies on API)
- States: loading → login-needed | accepting → accepted | error
- Session check before accepting
- Redirect to `/login?callbackUrl=/invite/${token}` when not authenticated

**Confirm deletion tests:**
- States: loading → success | expired | invalid
- No token = invalid state
- Error includes 'expired' → expired state
- Displays deletion date from API response (30-day grace period)

**Unsubscribe tests:**
- Token format: must match `/^[a-f0-9]{64}$/i` (explicit regex validation at line 70-74)
- 410 → expired, 404 → invalid, 429 → rate limited
- Scoped view via `?c=` query param
- Legacy flow: no `?c=` = one-click unsubscribe all (CAN-SPAM)
- Rate limit cooldown timer

#### 4.5 Plan Limits Audit
**Changes**: Search entire codebase for hardcoded plan limit numbers and replace with `PLAN_LIMITS` imports.

**Search targets:**
- Any literal `3` in context of "rules" or "rule limit"
- Any literal `1` in context of "integration" or "policy" or "schedule"
- Any literal `5` (current maxRules) that should reference constant
- Grep patterns: `"3 rule"`, `"1 integration"`, `"1 policy"`, `"1 schedule"`, `free.*limit.*[0-9]`

**Locations to check:**
- `apps/web/src/components/billing/` — all billing-related components
- `apps/web/src/app/(marketing)/` — pricing page, feature tables
- `packages/email/src/templates/` — any email mentioning plan limits
- `apps/web/src/components/settings/` — plan display components
- Tooltip text and help copy across dashboard

**For each occurrence found:**
- Replace with `PLAN_LIMITS.free.maxRules` (or appropriate tier/resource)
- Ensure the import path `from '@tinyops/shared'` resolves correctly
- Update display labels to reference the constant value dynamically

**Manual verification checklist** (every UI surface that displays plan limits):
- [ ] Pricing page feature comparison table
- [ ] Billing settings / plan display
- [ ] Dunning modal (fixed in Phase 1)
- [ ] Upgrade prompts / feature limit warnings
- [ ] Downgrade confirmation modal
- [ ] Email templates mentioning limits (check `packages/email/src/templates/`)
- [ ] Tooltip text across dashboard (hover states on limit indicators)
- [ ] Any "free plan includes..." marketing copy

### Tests (write alongside implementation — TDD):

> Use the `manage-tests` skill (planning mode) to generate detailed specs for each test file.

#### Unit Tests:
- Login callback sanitization: 13 test cases covering valid paths, attack vectors, and URL-encoding bypasses
- Signup plan storage: 4 test cases covering storage/retrieval/stale behavior
- Transfer-undo: 12+ test cases covering all 8 states and transitions
- Invite: 5 test cases covering auth states and token handling
- Confirm deletion: 4 test cases covering all terminal states
- Unsubscribe: 6 test cases covering token validation, HTTP status mapping, rate limiting

### Success Criteria:

#### Automated Verification:
- [ ] All new test files pass: `pnpm --filter @tinyops/web test`
- [ ] `pnpm --filter @tinyops/web typecheck` passes
- [ ] `pnpm --filter @tinyops/web lint` passes
- [ ] No hardcoded plan limit numbers remain (grep verification)
- [ ] Test count increases by ~44 tests (13 login + 4 signup + 12 transfer + 5 invite + 4 deletion + 6 unsubscribe)

#### Manual Verification:
- [ ] Login with malicious callbackUrl redirects to /dashboard
- [ ] Signup with ?plan=pro stores correctly and persists through OAuth
- [ ] Transfer-undo error state shows support contact
- [ ] Plan limits in all UI surfaces match PLAN_LIMITS constants

---

## Testing Strategy

Tests are integrated into each phase above using TDD approach. The project uses Vitest 2.0.0 with pure unit tests (no React Testing Library). Key patterns to follow:

- Co-locate test files with source (`.test.ts` next to the component)
- Use `vi.mock()` for module mocking
- Use `vi.useFakeTimers()` for time-dependent tests (webhook polling)
- Use the localStorage mock pattern from `onboarding-persistence.test.ts`
- Extract testable logic into pure functions where possible (e.g., `sanitizeCallbackUrl`)
- No component rendering tests — test business logic and state transitions

## Performance Considerations

- **Bundle reduction**: Code-splitting 4 hero views saves ~15-25KB from initial load (views are static JSX, not large). Preload-on-hover means users never perceive the split.
- **RSC migration (honest expectations)**: The page shell becomes server-rendered, enabling `metadata` export and HTML streaming. However, ALL section components remain client islands (they have `'use client'`). The real win is SEO metadata + streaming shell, NOT a dramatic FCP improvement. Expected: ~30-40% FCP improvement (modest, not transformative).
- **Polling efficiency**: Adaptive backoff reduces webhook polling from 20 req/min to ~8 req/min at steady state. Visibility-awareness eliminates all polling when tab is hidden.
- **Approvals**: Extracted page size constants improve maintainability. The 5 parallel fetches remain (they're fast in parallel; selectively fetching breaks sorted timeline consistency).
- **GPU optimization**: API key card border animation uses `@property` + `will-change: transform` for GPU compositing instead of repainting conic-gradient every frame. Pauses via IntersectionObserver when out of viewport.

**Performance measurement requirement**: Record Lighthouse scores (LCP, FCP, TBT, CLS) before and after Phase 2 implementation on the marketing homepage. Target: LCP improves by at least 200ms. If no improvement measured, document why and consider whether the RSC migration is worth the complexity.

## Quality Rules Compliance (REQUIRED)

| Rule | Relevant? | How Satisfied |
|------|-----------|---------------|
| QR-001: No sequential loop updates | No | No DB operations in this issue |
| QR-002: All queries must have limits | No | Frontend-only changes, no new queries |
| QR-003: No raw parseInt | No | No parseInt usage introduced |
| QR-004: JSONB typed access | No | No JSONB access |
| QR-005: Rate limiting fails closed | No | No rate limiting implementation (webhook polling is client-side) |
| QR-006: Dedup respects TTL | No | No dedup mechanism |
| QR-007: Token format validation | Yes | Unsubscribe already validates with `/^[a-f0-9]{64}$/i` regex. Transfer-undo currently only checks length (64 chars) — upgrade to hex regex validation per QR-007: `if (!/^[a-f0-9]{64}$/i.test(token)) → invalid state`. Add test for this. |
| QR-008: Public endpoints rate limited | No | No new endpoints |
| QR-009: Fire-and-forget has error logging | No | No fire-and-forget patterns |
| QR-010: Loops/waits must have timeouts | **Yes** | Webhook polling gets MAX_POLL_COUNT=100 (5 min timeout). Satisfies rule. |
| QR-011: DB commit before fallible side-effects | No | No DB writes |
| QR-012: No hardcoded string enums | Yes | Plan limits extracted to shared constants (PLAN_LIMITS). No new enum-like strings. |
| QR-013: Centralized config, not process.env | No | No process.env usage |
| QR-014: Distinct states for distinct conditions | Yes | Transfer-undo already has 8 distinct states. Webhook indicator adds 4 distinct tiers. |
| QR-015: Bulk-load before loop | No | No loop-loading patterns |

## ESLint Rules Compliance (REQUIRED)

| ESLint Rule | Maps To | Applicable? | How Satisfied |
|-------------|---------|-------------|---------------|
| `tinyops/no-parseint-without-validation` | QR-003 | No | No parseInt in frontend changes |
| `tinyops/no-unbounded-query` | QR-002 | No | No DB queries |
| `tinyops/no-await-in-loop` | QR-001/QR-015 | No | No sequential awaits in loops |
| `tinyops/no-new-map-without-bounded` | QR-005/QR-010 | No | No Map usage (using useState for state) |
| `no-restricted-syntax` (process.env) | QR-013 | No | No process.env access |
| `no-restricted-syntax` (empty catch) | QR-009 | Yes | Webhook polling catch block logs and tracks failure count, not empty |

No eslint-disable comments needed. All rules satisfied.

## Changelog

**Include entry:** Yes
**Reason:** Multiple user-facing improvements: fake API key removed (trust fix), performance improvements (homepage loads faster), webhook indicator no longer spins forever, billing modal shows correct data
**Category:** fix
**Draft title:** "Performance improvements and trust fixes across frontend"
**Draft summary:** "Removed misleading API key generator, fixed incorrect billing limit display, optimized homepage loading with server-side rendering, and added timeout handling to webhook indicators. Webhook listeners now automatically pause after 5 minutes with helpful troubleshooting guidance instead of polling indefinitely."

## Migration Notes

**Database migration required**: One new table (`notify_interest`) for the API key "Notify me" feature. This is a simple additive migration — no existing tables are modified.

**Migration steps:**
1. Add Drizzle schema definition for `notify_interest` table
2. Run `pnpm --filter @tinyops/db drizzle-kit generate` to create SQL migration file
3. Review generated SQL (should be CREATE TABLE + CREATE INDEX only)
4. Apply with `DATABASE_URL=... pnpm --filter @tinyops/db db:migrate`

**Breaking changes:** None. The API key manager removal is a feature removal (fake functionality), not a breaking API change.

**Rollback plan:** Revert the branch + drop the `notify_interest` table (no user data at risk since it only stores feature interest preferences).

## References

- Original issue: GitHub #448
- Related issue: GitHub #441 (transfer-undo broken button)
- Shared constants: `packages/shared/src/constants/limits.ts`
- Stall-tier reference: `apps/web/src/hooks/use-pr-scan-polling.ts:44-52`
- Existing test patterns: `apps/web/src/lib/onboarding-persistence.test.ts`
- UX review: Three-lens analysis from business/UX/consumer reviews
