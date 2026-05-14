# Free Tier Implementation Log

## Session: 2026-05-13

### Starting State
- Branch: feature/issue-474
- Plan reviewed and audited — all findings resolved
- Starting Phase 1: Free Signup Flow & Subscription Record

### Work Completed

#### Phase 1: Free Signup Flow (Backend + Components)
- Removed `localStorage.setItem('tinyops_selected_plan', ...)` from signup-form.tsx
- Added `trialEndsAt` column to organizations schema
- Added `trialEligible` + `trialEndsAt` to getBillingStatus response
- Created `post-signup-upgrade-card.tsx` component
- Created `free-plan-summary.tsx` component

#### Phase 2: Repo Limit Enforcement UX
- Added `getNextTier()`, `INTEGRATION_TIERS`, `getIntegrationTier()` to shared/constants/limits.ts
- Enhanced `enforceProtectedRepoLimit()` error details with nextTier/nextTierLimit
- Created `upgrade-prompt-card.tsx` — full reusable inline upgrade card with accessibility, Framer Motion, loading/error states, trial CTA
- Created `use-upgrade-prompt.ts` hook — soft/hard dismissal frequency control
- Added `enforceIntegrationTier()` to integrations.service — blocks free users from premium integrations

#### Phase 4: Post-Upgrade Continuity
- Rewrote `use-upgrade.ts` — added UpgradeIntent interface, startTrial(), returnPath localStorage with TTL
- Created `use-post-upgrade-return.ts` — reads returnTo from URL + localStorage fallback
- Updated `api-client.ts` createCheckoutSession to accept options (withTrial, successUrl)
- Added open-redirect prevention in billing.controller (regex + prefix whitelist)

#### Phase 5: 14-Day Pro Trial (Backend)
- Added Redis SETNX trial lock (prevents race condition on concurrent trial starts)
- Added `hasOrgUsedTrial()` private method (queries billing_events for 'trial_started')
- Updated `handleCheckoutCompleted` to detect trial and log 'trial_started' event
- Updated `handleSubscriptionUpdated` to sync trialEndsAt and detect trial→active
- Updated `handleSubscriptionDeleted` to log 'trial_expired' for trial cancellation

#### Phase 6: Conversion Analytics (Backend + Hooks)
- Created `packages/shared/src/types/analytics-events.ts` — UpgradeEvent type
- Created `packages/db/src/schema/upgrade-analytics.ts` — new table with indexes
- Added trackUpgradeEvent, trackUpgradeEvents, getUpgradeFunnel to billing.service
- Added POST analytics/event, POST analytics/events, GET analytics/funnel endpoints
- Created `apps/api/src/modules/billing/guards/analytics-throttle.guard.ts` — 60/min per org, Redis + BoundedMap fallback
- Created `use-upgrade-analytics.ts` hook — batches events for 2s, sends via fetch with keepalive
- Wired analytics tracking into UpgradePromptCard (viewed/clicked/dismissed events)

---

## Session: 2026-05-14

### Starting State
- Resuming from test failure fixes
- 4 billing.service.test failures (subscriptions.retrieve mock missing from beforeEach reset)
- 5 handleSubscriptionDeleted failures (mock status='active' caused verifySubscriptionDeleted to skip)

### Work Completed

#### Test Fixes
- Added `mockStripe.subscriptions.retrieve.mockResolvedValue(...)` to beforeEach in billing.service.test.ts
- Set status to 'canceled' (matching what verifySubscriptionDeleted expects)
- All 51 billing service tests pass

#### Phase 3: Rule Limit Wiring (Frontend)
- Added `useBillingStatus` to rules/page.tsx — provides maxRules + rulesUsed
- Added usage pill in rules page header (color-coded: muted <60%, amber 60-99%, red 100%)
- Added plan limit warning banner at 80%+ usage on rules page
- Disabled "New Rule" button when at limit
- Added gate in rules/new/page.tsx — shows UpgradePromptCard instead of form when at limit

#### Phase 4: Post-Upgrade Continuity (Frontend Wiring)
- Created `contexts/upgrade-context.tsx` — UpgradeProvider with justUpgraded state (auto-clears 5s)
- Added UpgradeProvider to dashboard providers.tsx (wrapped in Suspense for useSearchParams)
- Wired `usePostUpgradeReturn()` into billing-tab.tsx

#### Phase 5: Trial Badge (Frontend)
- Added TrialBadge component to billing-tab.tsx (urgency progression: muted >7d, amber 4-7d, pulse+bold ≤3d)
- Added `trialEligible` and `trialEndsAt` to api-client.ts getBillingStatus type

#### Database Migration
- Generated migration 0049_romantic_sue_storm.sql via drizzle-kit generate
  - CREATE TABLE upgrade_analytics (9 columns, 2 indexes, 2 FKs)
  - ALTER TABLE organizations ADD COLUMN trial_ends_at

### Decisions Made
- Used `status: 'canceled'` in mock (not 'active') because verifySubscriptionDeleted checks Stripe before processing deletion
- Added TrialBadge as separate component (avoids IIFE-in-JSX type narrowing issues)
- Wrapped UpgradeProvider in Suspense since useSearchParams requires it in App Router

### Issues Encountered
- `subscriptions.retrieve` mock was defined in initial mockStripe but vi.clearAllMocks() reset it — needed explicit re-set in beforeEach
- verifySubscriptionDeleted returns false when status='active', causing handleSubscriptionDeleted to skip all logic
- JSX IIFE return type narrowing doesn't work for React.ReactNode — extracted to named component

### Commits
- (none yet — awaiting user instruction)

### Next Steps
- Wire `FreePlanSummary` into onboarding page (Phase 1.5)
- Wire `PostSignupUpgradeCard` into dashboard (Phase 1.3)
- Add repo switcher "1 repo at a time" messaging (Phase 2.3)
- Add first-rule countdown (Phase 1.6)
- Trial ended state in billing tab (Phase 5.6)
- Generate changelog entry (Phase 8)
- Apply migration to database
