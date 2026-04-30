## AI Context Summary

- **Purpose**: Complete dashboard redesign with bento grid layout, cinematic onboarding transition, sidebar enhancements, page transitions, and critical usability fixes
- **Use When**: Implementing Phase 4 of issue #38 (dashboard redesign)
- **Key Components**: Dashboard page, protection-score, protection-zone, sidebar, header, dashboard-reveal, command-palette, pending-actions-card, quick-stats-panel, welcome-banner, loading-bar, attention-banner
- **Critical Dependencies**: Framer Motion, GSAP, existing design token system (globals.css), usePoll hook, apiClient, DashboardSummary type
- **Common Patterns**: CVA variants, design tokens via CSS variables, Framer Motion layoutId, GSAP ScrollTrigger, usePoll for data fetching
- **Related Files**: `.context/phase-4-dashboard-reviews.md`, `.context/brand-identity.md`

# Phase 4: Dashboard Redesign Implementation Plan

## Skills To Be Used

- **manage-tests**: Use when implementing test files for dashboard components (Phase 5)

## Overview

Transform the TinyOps dashboard from a single-column stacked layout into a premium bento-grid command center. This plan covers five phases: layout foundation, onboarding-to-dashboard transition, sidebar enhancement, page transitions with polish, and the interaction layer (command palette, keyboard shortcuts). Every critical and high-priority finding from both the UX Strategist and Consumer Advocate reviews is addressed inline. Nothing is deferred.

## Current State Analysis

### Dashboard Page (`apps/web/src/app/(dashboard)/dashboard/page.tsx`, 148 lines)
- Single-column vertical stack: ProtectionScore → ProtectionZones (StaggerList) → TeamActivityFeed → RecentActivity → SuggestedProtections
- Data fetched via `usePoll(() => apiClient.getDashboardSummary(), 60_000)`
- Returns: `{ protectionScore, zones[], activePacks, totalPacks, suggestedPacks[] }`
- Has error state (FullPageError), empty state (EmptyDashboard), and stale data banner
- No bento grid, no responsive breakpoints, no quick stats, no pending actions

### Protection Score (`apps/web/src/components/dashboard/protection-score.tsx`, 75 lines)
- Centered HealthScoreGauge with zone status badges below
- Score is vanity metric: `(activePacks / totalPacks) * 100` (from analytics.service.ts)
- No trend data, no actionable improvement suggestions
- No conditional glow or visual treatment based on score value

### Protection Zones (`apps/web/src/components/dashboard/protection-zone.tsx`, 144 lines)
- Cards with health status icon/text, rule count, last activity, recent event
- Health statuses: healthy, attention, critical, inactive
- Inactive shows dashed border + "Activate" CTA
- No left accent bar, no status-based glow, no deep-link from recentEvent

### Sidebar (`apps/web/src/components/dashboard/sidebar.tsx`, 269 lines)
- Fixed 240px, z-30, not collapsible
- Active state uses `motion layoutId="sidebar-active"` with bg-surface-secondary
- Section titles are plain `<p>` elements
- Badges for approval count and policy attention count (polled every 60s)
- No accent bar on active item, no section dividers, no collapse toggle

### Layout (`apps/web/src/app/(dashboard)/layout.tsx`, 37 lines)
- `<Providers>` → Sidebar + `pl-[240px]` content area
- Header (sticky h-14), ConnectionBanner, PaymentBannerSlot, DowngradeModal, children
- No responsive handling for sidebar width

### Onboarding Completion
- PackOnboarding: `clearOnboardingProgress()` then `router.push(packDashboardRoutes[packId] ?? '/dashboard')` (line 247)
- QuickStartFlow: `router.push('/dashboard')` (line 403)
- ScanFlow: `onComplete={() => router.push('/dashboard')}` (page.tsx line 254)
- SkipSetup: `clearOnboardingProgress()` then `router.push('/dashboard')` (line 187)
- No cinematic transition, no sessionStorage flag, no welcome state

### Motion System
- `motion.tsx`: PageTransition (350ms), StaggerList/StaggerItem, timing presets (micro/standard/enter/exit/spring)
- `gsap-animations.tsx`: GSAPReveal, GSAPParallax, GSAPStagger, GSAPCounter, GSAPGradientReveal, GSAPLineDraw
- No dashboard-specific transition presets

### Key Discoveries
- `UsageBars` component exists at `components/dashboard/usage-bars.tsx` but is NOT rendered on the dashboard page
- `ConnectionBanner` only detects offline status, not disconnected integrations
- Recent Activity displays `exec.status === 'success' ? 'Rule executed' : \`Rule ${exec.status}\`` with zero context (no rule name, no resource)
- No `scoreDelta` or historical data returned by `getDashboardSummary()` API
- Keyboard shortcuts exist ONLY in approvals flow (`use-approval-shortcuts.ts`)
- No command palette anywhere in the codebase
- `Kbd` component exists at `components/ui/kbd.tsx` for rendering keyboard keys

## What We're NOT Doing

- Backend API changes (no new endpoints, no schema changes). All data shaping happens on the frontend using existing API responses
- New database migrations
- Changing the onboarding flow itself (only the exit transition)
- Full mobile app experience (responsive web only)
- Export/share/PDF features
- Team lead vs IC view differentiation (requires backend role data)
- "My Items" ownership filtering (requires backend assignment system)

---

## Implementation Approach

Five sequential phases, each independently shippable:

1. **Phase 1: Layout + Grid Foundation** — Restructure dashboard page into 12-column bento grid with all card redesigns and critical consumer fixes (attention banner, first-scan state, enhanced activity entries)
2. **Phase 2: Onboarding → Dashboard Transition** — Cinematic handoff from onboarding completion to dashboard with welcome banner and first-visit context
3. **Phase 3: Sidebar Enhancement** — Collapsible sidebar, accent bar, section dividers, responsive mobile toggle
4. **Phase 4: Page Transitions + Polish** — Faster blur-in transitions, shimmer loading bar, GSAP score counter, status glows, contextual tooltips
5. **Phase 5: Interaction Layer** — Command palette (Cmd+K), global keyboard shortcuts, score breakdown drilldown

---

## Phase 1: Layout + Grid Foundation

### Overview
Restructure the dashboard from a single-column stack into a 12-column bento grid. Redesign all dashboard cards. Address all 4 critical consumer findings and key high-priority issues.

### Implementation:

#### 1. New Design Tokens
**File**: `apps/web/src/app/globals.css`
**Changes**: Add dashboard-specific tokens after existing spacing tokens

```css
/* Dashboard tokens */
--space-dashboard-gap: 16px;
--space-dashboard-section: 24px;

/* Status glow tokens */
--glow-healthy: 0 0 20px rgb(var(--emerald-3) / 0.1);
--glow-attention: 0 0 20px rgb(var(--amber-3) / 0.1);
--glow-critical: 0 0 20px rgb(var(--red-3) / 0.15);

/* Dashboard transition durations */
--duration-page: 250ms;
--duration-card: 200ms;
--duration-micro: 150ms;
```

#### 2. Dashboard Grid Layout Component
**File**: `apps/web/src/components/dashboard/dashboard-grid.tsx` (NEW)
**Changes**: Responsive 12-column bento grid wrapper

```tsx
// Responsive grid component using CSS Grid
// Desktop (>=1280px): 12-column grid
// Tablet (1024-1279px): 8-column grid
// Mobile (<1024px): single column stack
// Gap: var(--space-dashboard-gap) = 16px
// Children use col-span-* classes for positioning
```

Grid layout specification:
```
Row 1: [Protection Score Hero — col-span-8] [Quick Stats — col-span-4]
Row 2: [PR Health — col-span-4] [Cost Guard — col-span-4] [Deploy Safety — col-span-4]
Row 3: [Activity Feed — col-span-8] [Pending Actions — col-span-4]
Row 4: [Suggestions — col-span-12] (conditional)
```

Responsive collapse:
- `>= 1280px`: Full 12-col bento
- `1024-1279px`: Score full-width, Quick Stats below, zones 2+1, activity/pending stack
- `< 1024px`: Single column, all cards full-width

#### 3. Protection Score Hero Card Redesign
**File**: `apps/web/src/components/dashboard/protection-score.tsx`
**Changes**: Transform from centered gauge to wide hero card (col-span-8)

Current structure (line 46-75): centered gauge with zone badges below.

New structure:
- Left section: HealthScoreGauge at `size="md"`, left-aligned
- Right section: "Protection Score" heading, trend indicator (derive from zone health counts), zone status dots inline
- Bottom: "View Analytics" link to `/dashboard/analytics`
- Conditional glow: `glow-accent` class when score >= 80
- Single-pack reframing: When `activePacks === 1`, show the active pack's health as primary metric ("PR Health: Healthy") with score as secondary context and tooltip explaining "Score increases as you enable more protection packs"
- Score improvement hint: Clickable `Link` reading "Improve by: enabling Cost Guard (+33 pts)" that navigates to `/dashboard/onboarding?pack=cost-guard` (or the relevant pack activation route). Each inactive pack gets its own actionable link. When no packs are inactive, the hint is hidden.

Props additions:
```typescript
interface ProtectionScoreProps {
  score: number;
  zones: Zone[];
  totalPacks: number;
  activePacks: number;
  loading?: boolean;
  // No new props needed — derive everything from existing data
}
```

#### 4. Quick Stats Panel
**File**: `apps/web/src/components/dashboard/quick-stats-panel.tsx` (NEW)
**Changes**: Compact stats card for col-span-4 right of score

Displays 3 metrics stacked vertically with dividers:
- **Active Rules**: Count from zones' ruleCount sum
- **Active Packs**: `activePacks` / `totalPacks`
- **Protection Zones**: Count of zones with non-inactive status

Each stat: label in `text-xs text-content-secondary`, value in `text-lg font-mono font-semibold`, all using existing `Card` variant="default".

Data source: Derived entirely from existing `DashboardSummary` response (zones array has ruleCount per zone, activePacks/totalPacks are top-level).

#### 5. Attention Required Banner
**File**: `apps/web/src/components/dashboard/attention-banner.tsx` (NEW)
**Changes**: Critical consumer finding #3 — consolidated action banner

Renders ONLY when there are items needing attention:
- Zones with `healthStatus === 'attention'` or `healthStatus === 'critical'`
- Pending approval count (from sidebar's existing sessionStorage cache)

Format: Single-line, non-expandable banner. Warning icon + "{N} items need your attention" + a subtle "Jump to first" arrow button that smooth-scrolls to the first attention/critical zone card or pending actions card. No expandable detail — the zone cards and pending actions card directly below already show the specifics, so expanding the banner would duplicate visible information.

Styling: `bg-status-warning-subtle border border-status-warning/30 rounded-xl p-4` with amber accent. Placed at top of dashboard grid, col-span-12, before the score row. Only rendered when attention items > 0 (absence = everything OK).

Data source: `zones` from DashboardSummary + approval count from sessionStorage (already cached by sidebar polling).

#### 6. First Scan In-Progress State
**File**: `apps/web/src/components/dashboard/first-scan-state.tsx` (NEW)
**Changes**: Critical consumer finding #1 — show scan progress after onboarding

Detects first-scan state: `activePacks > 0` AND all zone `lastActivity === null`.

Renders in place of the standard zone cards row:
- "Running your first scan..." in mono font
- Per-zone progress indicators (animated shimmer bar per zone)
- "Results usually appear within 2-3 minutes"
- Auto-refreshes via existing `usePoll` (60s interval catches completion)

**Timeout/failure handling:**
- Track scan start time in component state (set on mount).
- After 5 minutes with no data: Replace shimmer with "Taking longer than expected. Your scan is still running — we'll update this page automatically." with a "Check integration status" link to `/settings/integrations`.
- If any zone has `healthStatus === 'critical'` while others have `lastActivity === null`: Show an error variant for that zone: "Scan couldn't complete for {zoneName}. [Retry] [View details]" where Retry re-triggers a poll and View details links to the zone's page.
- After 10 minutes with no data and no error states: Show "Something may have gone wrong. [Check integration status] or [Contact support]".

Styling: Uses existing `animate-shimmer` class and `Skeleton` component patterns. Emerald accent on the progress indicators.

#### 7. Protection Zone Card Enhancements
**File**: `apps/web/src/components/dashboard/protection-zone.tsx`
**Changes**: Add health-conditional accent bar, status glow, clickable deep links

Modifications to existing card (lines 89-143):
- Add 3px left border using health status color: `border-l-[3px]` with `border-l-status-success` / `border-l-status-warning` / `border-l-status-danger`
- Add hover glow: `hover:shadow-[var(--glow-healthy)]` (or attention/critical variant)
- Make `recentEvent` text a clickable `Link` to the zone's dashboard page (e.g., `/dashboard/pr-health`) instead of plain text
- Entire card clickable via wrapping in `Link` component; settings gear gets `onClick={e => e.stopPropagation()}` to remain independent
- Integration health indicator: Add a small dot next to the zone label — green if zone is fetching data normally, amber dot with tooltip if the zone's lastActivity is stale. Staleness threshold: **72 hours** (not 24h, to avoid false positives on weekends or low-activity repos). Tooltip text: "No activity in 3+ days — verify integration is connected" (descriptive, not prescriptive — avoids implying something is definitely broken). The dot links to `/settings/integrations` on click for easy verification.

#### 8. Enhanced Recent Activity Entries
**File**: `apps/web/src/components/dashboard/recent-activity.tsx`
**Changes**: Critical consumer finding #2 — add context to "Rule executed" entries

Current (line 105): `exec.status === 'success' ? 'Rule executed' : \`Rule ${exec.status}\``

**Data issue**: The `Execution` type from `@tinyops/shared` has `ruleId` (UUID), NOT `ruleName`. We must resolve rule names client-side.

**Approach**: On dashboard page mount, fetch rules via `apiClient.getRules()` and build a `Map<string, string>` of `ruleId → ruleName`. Pass this map to the activity feed as a `ruleNames` prop. This request is made once per page load (not per poll cycle) and cached in component state.

```tsx
// In dashboard/page.tsx, alongside the existing usePoll:
const [ruleNames, setRuleNames] = useState<Map<string, string>>(new Map());
useEffect(() => {
  apiClient.getRules().then(rules => {
    setRuleNames(new Map(rules.map(r => [r.id, r.name])));
  });
}, []);

// In recent-activity.tsx:
const label = ruleNames.get(exec.ruleId)
  ? `${ruleNames.get(exec.ruleId)} ${exec.status === 'success' ? 'passed' : exec.status}`
  : `Rule ${exec.status}`;
```

**Date group headers**: Group activity entries by relative date. Insert separator headers between groups:
- "Today" — entries from current calendar day
- "Yesterday" — entries from previous calendar day
- "This Week" — entries from the current week (excluding today/yesterday)
- "Earlier" — everything else

Each header: `<div className="text-[11px] font-medium text-content-tertiary uppercase tracking-wider px-3 pt-4 pb-1">Today</div>`

Track last visit timestamp in localStorage key `tinyops_last_dashboard_visit`. On mount, read the stored timestamp, then update it to `Date.now()`. If a stored timestamp exists, show a subtle divider after the last entry that occurred before it: `<div className="flex items-center gap-2 px-3 py-2"><div className="flex-1 h-px bg-accent/20" /><span className="text-[10px] text-accent/60 font-mono">New since last visit</span><div className="flex-1 h-px bg-accent/20" /></div>`

**Empty state for activity feed**: When there are zero execution entries, render inside the card: a centered `Activity` icon (from lucide-react) at 20px in `text-content-tertiary`, with text "No activity yet. Events will appear here as your rules run." in `text-sm text-content-secondary`. This replaces the feed list, not the entire card.

#### 9. Dashboard Page Restructure
**File**: `apps/web/src/app/(dashboard)/dashboard/page.tsx`
**Changes**: Replace single-column layout with bento grid using new components

New page structure:
```tsx
<PageTransition>
  {/* Attention banner — only when items need action */}
  <AttentionBanner zones={data.zones} />

  <DashboardGrid>
    {/* Row 1: Score + Quick Stats */}
    <div className="col-span-12 lg:col-span-8">
      <ProtectionScore ... />
    </div>
    <div className="col-span-12 lg:col-span-4">
      <QuickStatsPanel ... />
    </div>

    {/* Row 2: Protection Zones (or first-scan state) */}
    {isFirstScan ? (
      <div className="col-span-12">
        <FirstScanState zones={data.zones} />
      </div>
    ) : (
      data.zones.map(zone => (
        <div key={zone.packId} className="col-span-12 md:col-span-4">
          <ProtectionZone ... />
        </div>
      ))
    )}

    {/* Row 3: Activity + Pending Actions */}
    <div className="col-span-12 lg:col-span-8">
      <TeamActivityFeed ... />
    </div>
    <div className="col-span-12 lg:col-span-4">
      <PendingActionsCard />
    </div>

    {/* Row 4: Suggestions (conditional) */}
    {data.suggestedPacks?.length > 0 && (
      <div className="col-span-12">
        <SuggestedProtections ... />
      </div>
    )}
  </DashboardGrid>
</PageTransition>
```

Remove the existing header section (Analytics + Refresh buttons) from the page body. Move Analytics link to score hero card. Move Refresh into the header component or keep as a subtle icon button in the score card.

**EmptyDashboard compatibility**: The existing `isEmpty` branch (line 70-76: `activePacks === 0` → renders `<EmptyDashboard />`) remains unchanged and takes priority over the bento grid. When `activePacks === 0`, the page renders the full-page `EmptyDashboard` component (pack selection cards) — the bento grid is never mounted. This is intentional: users with zero packs need the activation flow, not an empty grid. The `DashboardReveal` wrapper (Phase 2) wraps BOTH branches so the cinematic transition plays regardless of which path renders. The welcome banner for "skip" path users is rendered inside the `EmptyDashboard` branch as a banner above the pack selection cards, not inside the bento grid.

**Zone count flexibility**: The zone cards row uses CSS Grid auto-fill, not hardcoded 3 columns. If more than 3 packs are available in the future, additional zone cards wrap naturally into a second row. Grid definition: `grid-template-columns: repeat(auto-fill, minmax(280px, 1fr))` with a max of `col-span-4` per card on 12-column layouts.

#### 10. Pending Actions Card
**File**: `apps/web/src/components/dashboard/pending-actions-card.tsx` (NEW)
**Changes**: Approval queue preview for col-span-4

Displays max 3 pending approvals with:
- Requester name, rule name, time since request
- Compact approve/deny action buttons
- "View all ({count})" link to `/approvals`
- Empty state: Checkmark icon + "All clear. No pending approvals."

Data source: Call `apiClient.getApprovals('pending')` on mount (the method signature accepts an optional `status?: string` parameter). Slice the result client-side: `data.data.slice(0, 3)`. Total count for the "View all" link: `data.data.length`. Uses existing `ApprovalSummary` type from `@tinyops/shared`.

**Loading state**: On mount before data arrives, render 3 skeleton rows matching the approval item layout height (each ~48px): a shimmer bar for the requester name, a shorter shimmer for the rule name, and two small shimmer rectangles for the action buttons. Uses existing `Skeleton` component patterns.

**Error state**: If `getApprovals` fails, render a compact error inside the card: `AlertTriangle` icon + "Couldn't load approvals" + a "Retry" text button that re-triggers the fetch. No full-page error — this is one card in a larger grid.

Styling: `Card variant="default"` with consistent padding. Badge count syncs conceptually with sidebar badge (both poll independently — acceptable because both update frequently).

#### 11. Usage Warning Integration
**File**: `apps/web/src/app/(dashboard)/dashboard/page.tsx`
**Changes**: High-priority consumer finding #7 — surface UsageBars on dashboard

Import and render `UsageBars` component (already exists at `components/dashboard/usage-bars.tsx`) at the bottom of the dashboard grid, col-span-12, but ONLY when any resource is >80% of its limit.

Data source: Use `useBillingStatus()` from the existing `BillingStatusProvider` context. Check `usage.rules.used / usage.rules.limit`, `usage.executionsToday.used / usage.executionsToday.limit`, `usage.integrations.used / usage.integrations.limit`. Render UsageBars only if any ratio > 0.8.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `DashboardGrid`: Renders correct number of columns at each breakpoint (mock window width)
- `DashboardGrid`: Zone cards wrap to second row when >3 zones present
- `AttentionBanner`: Renders when zones have attention/critical status, hidden when all healthy
- `AttentionBanner`: "Jump to first" scrolls to the first attention element
- `FirstScanState`: Renders when `activePacks > 0` and all `lastActivity === null`
- `FirstScanState`: Shows timeout message after 5 minutes with no data
- `FirstScanState`: Shows error variant when a zone is critical during scan
- `FirstScanState`: Shows "something went wrong" after 10 minutes
- `QuickStatsPanel`: Correctly derives rule count, active pack count from zones
- `PendingActionsCard`: Renders approval items, shows empty state when none
- `PendingActionsCard`: Shows skeleton loading state before data arrives
- `PendingActionsCard`: Shows error state with retry button on fetch failure
- `ProtectionScore`: Shows improvement hint as clickable link to pack activation
- `ProtectionScore`: Shows single-pack reframing when activePacks === 1
- `RecentActivity`: Resolves rule names via ruleNames map prop
- `RecentActivity`: Falls back to generic label when ruleId not in map
- `RecentActivity`: Renders date group headers (Today, Yesterday, This Week, Earlier)
- `RecentActivity`: Shows "New since last visit" divider when lastVisit timestamp exists
- `RecentActivity`: Renders empty state when no executions exist
- `ProtectionZone`: Shows stale indicator dot after 72h of no activity
- `ProtectionZone`: Stale dot tooltip says "No activity in 3+ days"

#### Integration Tests:
- Dashboard page renders bento grid with all sections
- Dashboard page renders EmptyDashboard (not grid) when activePacks === 0
- Usage warning appears when limits >80%
- Attention banner shows correct count of items needing attention
- Rule names map is fetched once on mount and passed to activity feed

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/web build` succeeds
- [ ] `pnpm --filter @tinyops/web lint` passes
- [ ] Type checking passes
- [ ] All new component unit tests pass

#### Manual Verification:
- [ ] Dashboard displays 12-column bento grid on desktop (>=1280px)
- [ ] Grid collapses to single column on mobile (<1024px)
- [ ] Tablet (1024-1279px) shows appropriate intermediate layout
- [ ] Protection Score hero card shows gauge left, text right, improvement hint
- [ ] Single-pack users see pack health as primary, not punitive score
- [ ] Zone cards have colored left accent bars matching health status
- [ ] Zone cards glow on hover based on health status
- [ ] Attention banner appears when zones are attention/critical
- [ ] Attention banner is absent when everything is healthy
- [ ] First-scan state shows progress indicators when activePacks > 0 but no lastActivity
- [ ] Recent Activity entries show rule name resolved from ruleId (not generic "Rule executed")
- [ ] Recent Activity shows date group headers (Today, Yesterday, This Week, Earlier)
- [ ] Recent Activity shows "New since last visit" divider on return visits
- [ ] Recent Activity shows empty state message when no executions exist
- [ ] Pending Actions card shows up to 3 approvals with actions
- [ ] Pending Actions card shows skeleton loader before data arrives
- [ ] Pending Actions card shows error state with retry on fetch failure
- [ ] Usage warning appears when any resource >80% of limit
- [ ] Quick Stats panel shows derived metrics from dashboard data
- [ ] Score improvement hint is a clickable link that navigates to pack activation
- [ ] First-scan state shows timeout message after 5 minutes
- [ ] First-scan state shows error variant if a zone scan fails
- [ ] Dashboard renders EmptyDashboard (not bento grid) when activePacks === 0
- [ ] Zone cards grid wraps naturally if more than 3 zones exist
- [ ] Stale integration dot appears after 72h of no activity (not 24h)
- [ ] Stale dot tooltip says "No activity in 3+ days" and links to integrations settings
- [ ] Attention banner is a single line with "Jump to first" (no expandable detail)

---

## Phase 2: Onboarding → Dashboard Transition

### Overview
Create a cinematic handoff from onboarding completion to the dashboard. Add welcome banner for first-time users and contextual messages for quick-start users.

### Implementation:

#### 1. Session Flag on Onboarding Completion
**Files**:
- `apps/web/src/components/onboarding/pack-onboarding.tsx` (line 240)
- `apps/web/src/components/onboarding/quick-start-flow.tsx` (line 403)
- `apps/web/src/app/(dashboard)/onboarding/page.tsx` (lines 187, 254)

**Changes**: Before each `router.push('/dashboard')` call, set a sessionStorage flag:

```tsx
sessionStorage.setItem('tinyops_just_onboarded', 'true');
```

Add this line in:
- `pack-onboarding.tsx` line 240 (before `router.push`)
- `quick-start-flow.tsx` line 403 (in the onClick handler)
- `page.tsx` line 187 (handleSkipSetup, before `router.push`)
- `page.tsx` line 254 (onComplete for ScanFlow)

Also set the onboarding path for contextual messaging:
```tsx
sessionStorage.setItem('tinyops_onboarding_path', 'pack' | 'quick-start' | 'scan' | 'skip');
```

#### 2. Dashboard Reveal Component
**File**: `apps/web/src/components/dashboard/dashboard-reveal.tsx` (NEW)
**Changes**: Wraps dashboard page to play cinematic transition on first visit

State machine: `'initializing' | 'revealing' | 'ready'`

On mount:
1. Check `sessionStorage.getItem('tinyops_just_onboarded')`
2. If `'true'`: Start cinematic sequence
3. If not: Render children immediately (returning user path)

Cinematic sequence (total ~2s):
- **Phase A "Initializing" (600ms)**:
  - Full-screen overlay with `bg-surface-primary` and dot-grid background
  - Emerald ambient glow intensifies (opacity 0.05 → 0.15)
  - TinyOps `LogoMark` (hex-bolt) centered above the text, `w-8 h-8`, with a slow pulse animation (`animate-pulse` at 2s period, opacity 0.6 → 1.0) to signal intentional loading
  - Below the logo: "Initializing protection..." in `font-mono text-sm text-content-secondary`
  - Three dots pulse in sequence using CSS animation
  - Framer Motion: `opacity: 0 → 1, y: 8 → 0` over 200ms

- **Phase B "Reveal" (800ms)**:
  - Overlay fades out: `opacity: 1 → 0` over 400ms
  - Dashboard content enters with stagger:
    - Protection Score: `opacity: 0, y: 12, filter: blur(6px)` → clear, 500ms, ease `[0.16, 1, 0.3, 1]`
    - Zone cards: stagger at 60ms intervals
    - Activity feed: enters last, 100ms after zones
  - Remove sessionStorage flag: `sessionStorage.removeItem('tinyops_just_onboarded')`
  - Set state to `'ready'`

Respects `prefers-reduced-motion`: Skip to `'ready'` immediately, render children without animation.

```tsx
// Integration in dashboard page
<DashboardReveal>
  <DashboardGrid>
    {/* ...existing grid content... */}
  </DashboardGrid>
</DashboardReveal>
```

#### 3. Welcome Banner
**File**: `apps/web/src/components/dashboard/welcome-banner.tsx` (NEW)
**Changes**: First-visit context message, dismissible

Renders when `sessionStorage.getItem('tinyops_just_onboarded')` was just consumed (track via component state, not storage — the reveal component sets a `justOnboarded` prop).

Content varies by onboarding path (from `tinyops_onboarding_path`):
- **pack**: "Your protection is now active. We are monitoring your repositories."
- **quick-start**: "Quick start activated default policies on {repoCount} repos. You can customize these anytime from Settings."
- **scan**: "Organization scan complete. Your findings are ready for review."
- **skip**: Not rendered in the bento grid (see below).

**Skip path interaction with EmptyDashboard**: When the user skips onboarding, `activePacks === 0`, so the page renders the `EmptyDashboard` component (pack selection flow), not the bento grid. The welcome banner for skip users is therefore rendered INSIDE the `EmptyDashboard` branch — a compact banner above the pack selection cards reading "Welcome to TinyOps. Pick a protection pack below to get started." with no "x" dismiss (it disappears naturally once they activate a pack and the page switches to the bento grid). The `DashboardReveal` wrapper wraps both the `EmptyDashboard` and bento grid branches so the cinematic transition plays for skip users too.

Styling: Single-line banner below the header, `bg-accent-subtle border border-accent/20 rounded-xl px-4 py-3`. Dismissible via "x" button (except skip path variant). Uses `AnimatePresence` for exit animation (slide up + fade, 200ms).

Does NOT persist across page reloads (sessionStorage is cleared by reveal component).

#### 4. Quick-Start Context Card
**File**: `apps/web/src/components/dashboard/quick-start-context.tsx` (NEW)
**Changes**: High-priority consumer finding #13 — explain sparse dashboard for quick-start users

Only renders when:
- `tinyops_onboarding_path === 'quick-start'`
- `activePacks <= 1`
- User hasn't dismissed it (localStorage key `tinyops_quickstart_dismissed`)

Content: Compact card explaining what quick-start configured and what the user can do next. Max 3 bullet points. "Dismiss" link persists to localStorage.

Placed in the dashboard grid at col-span-12 after the attention banner (if present), before the score row.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `DashboardReveal`: Plays cinematic sequence when sessionStorage flag is set
- `DashboardReveal`: Renders children immediately when no flag
- `DashboardReveal`: Skips animation when `prefers-reduced-motion` is active
- `WelcomeBanner`: Renders correct message per onboarding path
- `WelcomeBanner`: Dismisses on click and exits with animation
- `QuickStartContext`: Renders only for quick-start + sparse dashboard
- `QuickStartContext`: Persists dismissal to localStorage

#### Integration Tests:
- Full flow: Set sessionStorage flag → mount dashboard → verify cinematic plays → verify flag cleared
- Welcome banner appears after reveal completes, not during

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/web build` succeeds
- [ ] All new component unit tests pass
- [ ] Type checking passes

#### Manual Verification:
- [ ] After completing onboarding (any path), cinematic transition plays
- [ ] "Initializing protection..." screen shows LogoMark (hex-bolt) with pulse animation above text
- [ ] Initializing screen displays for ~600ms before reveal
- [ ] Dashboard content staggers in with blur-in effect
- [ ] Welcome banner shows correct message for pack, quick-start, and scan paths
- [ ] Skip-path users see welcome banner inside EmptyDashboard (not bento grid)
- [ ] Skip-path welcome banner has no dismiss button (disappears when user activates a pack)
- [ ] DashboardReveal wraps both EmptyDashboard and bento grid branches
- [ ] Welcome banner dismisses with smooth animation (pack/quick-start/scan paths)
- [ ] Returning users (no sessionStorage flag) see instant dashboard load
- [ ] Quick-start users see context card explaining their sparse dashboard
- [ ] Reduced motion: No animation plays, content renders immediately
- [ ] Page reload after onboarding does NOT replay the cinematic (flag was cleared)

---

## Phase 3: Sidebar Enhancement

### Overview
Make the sidebar collapsible, add visual enhancements (accent bar, section dividers), and make the dashboard responsive for mobile.

### Implementation:

#### 1. Sidebar Context Provider
**File**: `apps/web/src/contexts/sidebar-context.tsx` (NEW)
**Changes**: Shared state for sidebar collapsed/expanded

```tsx
interface SidebarContextValue {
  collapsed: boolean;
  setCollapsed: (collapsed: boolean) => void;
  toggle: () => void;
}
```

Persists preference to `localStorage` key `tinyops_sidebar_collapsed`.
Default: expanded (false).

#### 2. Sidebar Collapse Functionality
**File**: `apps/web/src/components/dashboard/sidebar.tsx`
**Changes**: Collapsible to 48px icon-only mode

Modifications:
- Consume `useSidebar()` context for collapsed state
- Width transition: `transition-[width] duration-200 ease-[var(--ease-in-out)]`
- Expanded: `w-[240px]` (current)
- Collapsed: `w-12` (48px)
- When collapsed:
  - Hide all text labels, section titles, badges text
  - Show only icons centered in 48px width
  - Org header: Show only LogoMark (no name, no BETA badge)
  - Nav items: Icon only with `Tooltip` on hover showing label
  - Footer: Show only avatar initial, no username/plan
  - Approval/policy badges: Show as small dots on the icon instead
- Toggle button at bottom of nav area (above footer):
  - `ChevronLeft` when expanded, `ChevronRight` when collapsed
  - `text-content-tertiary hover:text-content-secondary`

#### 3. Sidebar Visual Enhancements
**File**: `apps/web/src/components/dashboard/sidebar.tsx`
**Changes**: Accent bar, section dividers

Section dividers — replace plain `<p>` section titles (line 196-199):
```tsx
<div className="flex items-center gap-2 px-3 pt-5 pb-1.5">
  <span className="text-[11px] font-medium text-content-tertiary uppercase tracking-wider">
    {section.title}
  </span>
  <div className="flex-1 h-px bg-edge/30" />
</div>
```

Active state accent bar — add alongside existing `layoutId="sidebar-active"` (lines 215-221):
```tsx
{isActive(item) && (
  <>
    <motion.div
      layoutId="sidebar-active"
      className="absolute inset-0 rounded-lg bg-interactive-selected"
      transition={{ type: 'spring', bounce: 0.15, duration: 0.4 }}
    />
    <motion.div
      layoutId="sidebar-accent"
      className="absolute left-0 top-2 bottom-2 w-[3px] rounded-full bg-accent"
      transition={{ type: 'spring', bounce: 0.15, duration: 0.4 }}
    />
  </>
)}
```

#### 4. Layout Responsive Updates
**File**: `apps/web/src/app/(dashboard)/layout.tsx`
**Changes**: Dynamic padding based on sidebar state, mobile support

Wrap layout in `SidebarProvider`. Content area padding becomes dynamic:
```tsx
<div className={cn(
  'transition-[padding-left] duration-200',
  collapsed ? 'pl-12' : 'pl-[240px]',
  'max-lg:pl-0' // Mobile: no padding, sidebar hidden
)}>
```

#### 5. Mobile Sidebar Toggle
**File**: `apps/web/src/components/dashboard/sidebar.tsx`
**Changes**: Hidden on mobile, toggle via hamburger in header

On screens `< 1024px`:
- Sidebar has `max-lg:hidden` by default
- When toggled open: `max-lg:fixed max-lg:inset-0 max-lg:z-40` with backdrop overlay
- Backdrop: `bg-black/50` with click-to-close
- Sidebar slides in from left: `transform translate-x-[-100%] → translate-x-0` (200ms)

#### 6. Header Mobile Toggle Button
**File**: `apps/web/src/components/dashboard/header.tsx`
**Changes**: Add hamburger icon on mobile

Add a `Menu` icon button on the left side of the header, visible only on `< 1024px`:
```tsx
<button
  className="lg:hidden p-2 text-content-secondary hover:text-content-primary"
  onClick={() => toggleSidebar()}
  aria-label="Toggle navigation"
>
  <Menu className="w-5 h-5" />
</button>
```

#### 7. Keyboard Shortcut for Collapse
**File**: `apps/web/src/components/dashboard/sidebar.tsx`
**Changes**: `Cmd+\` (Mac) / `Ctrl+\` (Windows) toggles sidebar

Add `useEffect` with keydown listener:
```tsx
useEffect(() => {
  const handler = (e: KeyboardEvent) => {
    if ((e.metaKey || e.ctrlKey) && e.key === '\\') {
      e.preventDefault();
      toggle();
    }
  };
  window.addEventListener('keydown', handler);
  return () => window.removeEventListener('keydown', handler);
}, [toggle]);
```

#### 8. Sidebar Navigation Additions
**File**: `apps/web/src/components/dashboard/sidebar.tsx`
**Changes**: High-priority consumer finding #9 — add Team and Billing nav items

Add to Settings section:
```tsx
{ label: 'Team', href: '/settings/team', icon: Users }
```

Make the plan label in the footer clickable:
```tsx
<Link href="/settings/billing" className="text-xs text-content-tertiary hover:text-content-secondary">
  {billingStatus?.plan ?? 'Free'} plan
</Link>
```

Note: If `/settings/team` and `/settings/billing` pages don't exist, do NOT create placeholder pages (they erode consumer confidence). Instead, link directly to the existing settings page with the relevant section visible — e.g., `/settings?tab=team` and `/settings?tab=billing` (using query params to scroll/switch to the appropriate section). If the settings page doesn't support tab routing, add query-param-based scroll-to-section logic to the existing settings page.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `SidebarProvider`: Persists collapsed state to localStorage
- `Sidebar`: Renders icon-only mode when collapsed
- `Sidebar`: Shows tooltips on nav items when collapsed
- `Sidebar`: Section dividers render with label + line
- `Sidebar`: Active item shows accent bar via layoutId
- `Sidebar`: Cmd+\ toggles collapsed state

#### Integration Tests:
- Layout content area padding updates when sidebar collapses
- Mobile hamburger toggle shows/hides sidebar overlay
- Sidebar collapse persists across page navigation

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/web build` succeeds
- [ ] All new component unit tests pass
- [ ] Type checking passes

#### Manual Verification:
- [ ] Sidebar collapses to 48px icon-only mode
- [ ] Tooltips appear on hover in collapsed mode
- [ ] Content area smoothly expands/contracts with sidebar
- [ ] `Cmd+\` toggles sidebar collapse
- [ ] Sidebar preference persists across page reloads
- [ ] Section dividers show label + horizontal line
- [ ] Active nav item has emerald left accent bar that animates between items
- [ ] Mobile (<1024px): Sidebar hidden, hamburger in header
- [ ] Mobile: Tapping hamburger slides sidebar in with backdrop
- [ ] Mobile: Tapping backdrop or nav item closes sidebar
- [ ] Team and Billing links exist in sidebar settings section
- [ ] Plan label in footer links to billing

---

## Phase 4: Page Transitions + Polish

### Overview
Faster, more refined page transitions. Add shimmer loading bar, GSAP score counter, status glow effects, contextual tooltips for first-visit users.

### Implementation:

#### 1. Dashboard Transition Presets
**File**: `apps/web/src/components/ui/motion.tsx`
**Changes**: Add dashboard-specific animation presets

```tsx
// Add to presets object:
dashboard: {
  initial: { opacity: 0, y: 6, filter: 'blur(3px)' },
  animate: { opacity: 1, y: 0, filter: 'blur(0px)' },
  exit: { opacity: 0, y: -4 },
  transition: { duration: 0.25, ease: [0.25, 0.46, 0.45, 0.94] },
},
dashboardReverse: {
  initial: { opacity: 0, y: -6, filter: 'blur(3px)' },
  animate: { opacity: 1, y: 0, filter: 'blur(0px)' },
  exit: { opacity: 0, y: 4 },
  transition: { duration: 0.25, ease: [0.25, 0.46, 0.45, 0.94] },
},
```

#### 2. Update PageTransition Duration
**File**: `apps/web/src/components/ui/motion.tsx`
**Changes**: Reduce default page transition from 350ms to 250ms

Update the `page` preset (line 37-43) transition duration from 0.35 to 0.25.

#### 3. Shimmer Loading Bar
**File**: `apps/web/src/components/dashboard/loading-bar.tsx` (NEW)
**Changes**: Thin emerald progress bar at top of content area

- 2px height, full width at top of main content area (inside layout, above children)
- Emerald gradient: `linear-gradient(90deg, transparent, var(--accent-base), transparent)`
- Animates width from 0% → 80% with ease-out, jumps to 100% on complete
- Only appears after 150ms delay (prevents flash on fast navigations)
- Controlled via a `useNavigation` hook that detects route changes

Implementation:
```tsx
// Hook into Next.js router events
// Show bar on route change start (after 150ms delay)
// Hide bar on route change complete
// Animation: width 0→80% over 500ms, then 80→100% instant on complete
```

Place in `apps/web/src/app/(dashboard)/layout.tsx` after the header.

#### 4. GSAP Score Counter Animation
**File**: `apps/web/src/components/dashboard/protection-score.tsx`
**Changes**: Animate score number from 0 to actual value on mount

Use existing `GSAPCounter` component from `@/components/motion/gsap-animations`:
```tsx
<GSAPCounter
  target={score}
  duration={1.5}
  className="text-4xl font-mono font-bold text-accent"
/>
```

Only trigger on initial mount (not on polling updates). Use a ref to track if first render has occurred.

#### 5. Status Glow Effects on Zone Cards
**File**: `apps/web/src/components/dashboard/protection-zone.tsx`
**Changes**: Add hover glow effect using new CSS tokens

```tsx
const glowClass = {
  healthy: 'hover:shadow-[var(--glow-healthy)]',
  attention: 'hover:shadow-[var(--glow-attention)]',
  critical: 'hover:shadow-[var(--glow-critical)]',
  inactive: '',
}[healthStatus];
```

Apply to the card wrapper alongside existing styles.

#### 6. Contextual Tooltips for First Visit
**File**: `apps/web/src/components/dashboard/contextual-tooltips.tsx` (NEW)
**Changes**: High-priority consumer finding #12 — explain dashboard elements on first visit

Uses a `tinyops_tooltip_dismissed_{key}` localStorage pattern. On dashboard visits where a tooltip has not been dismissed:
- Protection Score: Info icon (ℹ) with popover "Your score reflects how much of your available protection is active. Enable more packs to increase it." + a "Got it" link at the bottom of the popover.
- Zone health statuses: Info icon on the status badge with popover "Healthy = no failures in 24h. Attention = some failures. Critical = 10+ failures." + "Got it" link.
- Each tooltip shown via existing `Tooltip` component from `@/components/ui/tooltip`

**Dismissal model**: Each info icon persists until the user explicitly clicks "Got it" inside its popover, which sets `localStorage.setItem('tinyops_tooltip_dismissed_score', 'true')` (or `_zone_status`, etc.). This respects user readiness — no arbitrary visit counter. Users who never engage with the icons see them indefinitely (unobtrusive since they're small ℹ icons). Tooltip content on hover of status badges remains available permanently regardless of dismissal state.

#### 7. Header Title Animation
**File**: `apps/web/src/components/dashboard/header.tsx`
**Changes**: Smooth title transition between pages

Wrap the title text in `AnimatePresence` + `motion.span`:
```tsx
<AnimatePresence mode="wait">
  <motion.span
    key={title}
    initial={{ opacity: 0, y: -4 }}
    animate={{ opacity: 1, y: 0 }}
    exit={{ opacity: 0, y: 4 }}
    transition={{ duration: 0.15 }}
  >
    {title}
  </motion.span>
</AnimatePresence>
```

#### 8. Last Refreshed Timestamp
**File**: `apps/web/src/components/dashboard/protection-score.tsx`
**Changes**: Low-priority consumer finding #19 — show when data was last refreshed

Add a subtle timestamp below the score card:
```tsx
{lastSuccessAt && (
  <span className="text-xs text-content-tertiary font-mono">
    Updated {formatRelativeTime(lastSuccessAt)}
  </span>
)}
```

Pass `lastSuccessAt` as a new prop from the dashboard page (already available from `usePoll` return value).

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `LoadingBar`: Shows after 150ms delay, hides on complete
- `ContextualTooltips`: Shows info icons until user clicks "Got it"
- `ContextualTooltips`: Persists dismissal per tooltip key in localStorage
- `ContextualTooltips`: Does not show dismissed tooltip on revisit
- `ProtectionScore`: GSAP counter animates only on first mount

#### Integration Tests:
- Page transitions use 250ms blur-in
- Shimmer bar appears during route changes

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/web build` succeeds
- [ ] All tests pass
- [ ] Type checking passes

#### Manual Verification:
- [ ] Page transitions are 250ms with subtle blur-in effect
- [ ] Shimmer loading bar appears during navigation (only after 150ms delay)
- [ ] Protection Score animates from 0 to actual value on first load
- [ ] Zone cards glow on hover in their health status color
- [ ] First-visit users see info icons next to Protection Score and zone statuses
- [ ] Info icons persist until user explicitly clicks "Got it" in the popover
- [ ] Dismissed tooltips do not reappear on subsequent visits
- [ ] Header title animates smoothly between page navigations
- [ ] "Updated X ago" timestamp shows below protection score

---

## Phase 5: Interaction Layer

### Overview
Add command palette (Cmd+K), global keyboard shortcuts, and score breakdown drilldown. This completes the dashboard interaction model.

### Implementation:

#### 1. Command Palette Component
**File**: `apps/web/src/components/command-palette/command-palette.tsx` (NEW)
**Changes**: High-priority consumer finding #11 — global search and navigation

Structure:
- `CommandPalette`: Main overlay component
- `CommandInput`: Search input with mono font
- `CommandGroup`: Categorized result groups
- `CommandItem`: Individual result row

Styling:
- Centered overlay, `max-w-[640px] w-full`
- `glass` background with `border border-edge/40 rounded-2xl`
- Backdrop: `bg-black/50` with click-to-close
- Animation: `scale: 0.95, opacity: 0 → scale: 1, opacity: 1` (spring, 200ms)
- Input: `text-lg font-mono` with no border, just bottom separator

Commands organized in groups:
- **Navigation**: "Go to Dashboard", "Go to PR Health", "Go to Cost Guard", "Go to Deploy Safety", "Go to Policies", "Go to Rules", "Go to Schedules", "Go to Approvals", "Go to Audit Log", "Go to Analytics", "Go to Integrations", "Go to Settings"
- **Actions**: "Create new rule" (navigates to `/rules?action=create`, which opens the rule creation form on the Rules page), "Refresh dashboard" (triggers `usePoll` manual refresh, shows brief toast "Dashboard refreshed"), "Toggle sidebar" (calls `toggle()` from sidebar context)
- **Quick Access**: "View pending approvals", "View active policies"

**Error handling for actions**: If "Refresh dashboard" is triggered while offline (detectable via `navigator.onLine`), show a toast: "You're offline — dashboard will refresh when you reconnect." If a navigation command routes to a page that returns an error, the target page's own error handling (FullPageError) handles it — the command palette's responsibility ends at calling `router.push`.

Search: Client-side fuzzy match on command labels. No external dependency — simple `includes` + score by match position.

Keyboard navigation:
- `ArrowUp/ArrowDown`: Navigate results
- `Enter`: Execute selected command
- `Escape`: Close palette
- Type to filter

#### 2. Command Palette Global Hook
**File**: `apps/web/src/hooks/use-command-palette.ts` (NEW)
**Changes**: Global keyboard listener for Cmd+K

```tsx
// Registers Cmd+K / Ctrl+K globally
// Prevents default browser behavior
// Returns { isOpen, open, close, toggle }
// Skips when input/textarea/contentEditable is focused
```

#### 3. Command Palette Integration
**File**: `apps/web/src/app/(dashboard)/layout.tsx`
**Changes**: Mount command palette in layout

```tsx
<CommandPalette />
```

Add after `<Toaster />` so it renders above everything.

#### 4. Global Keyboard Shortcuts
**File**: `apps/web/src/hooks/use-global-shortcuts.ts` (NEW)
**Changes**: Dashboard-wide keyboard shortcuts

Shortcuts:
- `Cmd+K` / `Ctrl+K`: Open command palette (handled by use-command-palette)
- `Cmd+\` / `Ctrl+\`: Toggle sidebar (handled in sidebar)
- `?`: Show keyboard shortcut help dialog (when not in input)
- `R`: Refresh dashboard data (triggers manual `usePoll` refresh, shows brief toast "Dashboard refreshed"; only active on the dashboard page, not globally)
- `G then H`: Go to Dashboard (home)
- `G then P`: Go to PR Health
- `G then C`: Go to Cost Guard
- `G then D`: Go to Deploy Safety
- `G then R`: Go to Rules
- `G then A`: Go to Approvals
- `G then L`: Go to Audit Log
- `G then S`: Go to Settings

Implementation: Two-key sequence detection with 500ms timeout. Ignores when focused in input/textarea.

#### 5. Shortcut Help Dialog
**File**: `apps/web/src/components/dashboard/shortcut-help.tsx` (NEW)
**Changes**: Modal showing all keyboard shortcuts

Triggered by `?` key. Uses existing `Dialog` component. This is the single canonical behavior for `?` — no separate sidebar hint animation.

Layout: Two-column grid of shortcut groups (Navigation, Actions, Sidebar). Each shortcut shows key combo using `Kbd` component + description. The Navigation section shows all G-key sequences with their destinations. The dialog is persistent until the user closes it (Escape or close button).

Styling: `Dialog` size="md", grouped sections with `text-xs text-content-tertiary` headers.

#### 6. Shortcut Hints in Sidebar
**File**: `apps/web/src/components/dashboard/sidebar.tsx`
**Changes**: Show shortcut badges in collapsed tooltip and expanded label

Shortcut hints are shown as subtle `Kbd` badges inline with nav item labels (when sidebar is expanded) or inside the tooltip (when sidebar is collapsed). These are always visible — not time-limited. They render as `text-[10px] text-content-quaternary font-mono` inline after the nav label, only on desktop (`hidden lg:inline`).

- Dashboard: `G H` shown after "Dashboard" label
- PR Health: `G P` shown after "PR Health" label
- etc.

Uses existing `Kbd` component. No animation, no auto-hide — these are persistent affordances that teach keyboard navigation through exposure.

#### 7. Score Breakdown Drilldown
**File**: `apps/web/src/components/dashboard/score-breakdown.tsx` (NEW)
**Changes**: Clickable Protection Score opens breakdown popover

When user clicks the Protection Score number or a "See breakdown" link:
- Shows a dialog with score composition
- Header: "Protection Score Breakdown" with current score displayed large
- Formula transparency line: `text-xs text-content-tertiary` reading "Your score reflects the breadth of your protection — it measures how many available packs are active and healthy." This builds trust even when the number is low.
- Factors table: Active packs contribution, health status per zone, failure counts. Each row shows current value and status icon.
- Inactive packs: Each listed as a clickable row: "Enable Cost Guard → +33 pts" linking to `/dashboard/onboarding?pack=cost-guard` (consistent with the score hero hint links). These are actionable — users can navigate directly from the breakdown.
- Loading state: While zone data is being derived, show a compact skeleton (3 rows of shimmer bars matching the factor table layout).

Footer of dialog: A "Copy summary" button (`Copy` icon + text) that copies a plain-text summary to clipboard for sharing in Slack/standups. Format: `"TinyOps Protection: {score}% — PR Health: {status}, Cost Guard: {status}, Deploy Safety: {status}"`. On click, button text briefly changes to "Copied!" (1.5s) via state toggle, using `navigator.clipboard.writeText()`.

Uses existing `Dialog` component, size="sm". Data derived from existing `DashboardSummary` (zones array has all needed info).

#### 8. Header Cmd+K Hint
**File**: `apps/web/src/components/dashboard/header.tsx`
**Changes**: Add search/command palette trigger in header

Add to the right side of the header:
```tsx
<button
  onClick={openCommandPalette}
  className="flex items-center gap-2 px-3 py-1.5 rounded-lg bg-surface-secondary border border-edge/30 text-content-tertiary hover:text-content-secondary transition-colors"
>
  <Search className="w-3.5 h-3.5" />
  <span className="text-xs">Search</span>
  <div className="flex gap-0.5">
    <Kbd>⌘</Kbd>
    <Kbd>K</Kbd>
  </div>
</button>
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `CommandPalette`: Opens on Cmd+K, closes on Escape
- `CommandPalette`: Filters commands by search input
- `CommandPalette`: Keyboard navigation (up/down/enter)
- `CommandPalette`: Executes navigation commands (router.push called)
- `CommandPalette`: "Create new rule" navigates to `/rules?action=create`
- `CommandPalette`: "Refresh dashboard" triggers poll refresh and shows toast
- `CommandPalette`: "Refresh dashboard" shows offline toast when navigator.onLine is false
- `useGlobalShortcuts`: Two-key sequence detection with timeout
- `useGlobalShortcuts`: `R` key triggers dashboard refresh
- `ShortcutHelp`: Renders all shortcut groups including R for refresh
- `ShortcutHelp`: Opens on `?` and closes on Escape
- `ScoreBreakdown`: Shows correct factor values from zone data
- `ScoreBreakdown`: Shows formula transparency explanation text
- `ScoreBreakdown`: Inactive pack rows are clickable links to activation
- `ScoreBreakdown`: "Copy summary" copies plain-text to clipboard
- `ScoreBreakdown`: Shows skeleton loading state while deriving data
- `Sidebar`: Shortcut hint badges render inline with nav labels

#### Integration Tests:
- Cmd+K opens palette, type "PR" filters to PR Health, Enter navigates
- `?` key opens shortcut help dialog (no separate sidebar animation)
- `G then H` navigates to dashboard home
- `R` key refreshes dashboard data and shows toast
- Score breakdown "Copy summary" produces correct plain-text format

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/web build` succeeds
- [ ] All tests pass
- [ ] Type checking passes

#### Manual Verification:
- [ ] `Cmd+K` opens command palette overlay with glass effect
- [ ] Typing filters commands in real-time
- [ ] Arrow keys navigate results, Enter executes
- [ ] Escape closes palette
- [ ] All navigation commands route to correct pages
- [ ] "Create new rule" navigates to /rules?action=create
- [ ] "Refresh dashboard" triggers data refresh with toast confirmation
- [ ] "Refresh dashboard" shows offline message when disconnected
- [ ] `?` key opens shortcut help dialog (persistent until closed)
- [ ] `R` key refreshes dashboard data with toast confirmation
- [ ] `G then H` navigates to dashboard (and other G-sequences work)
- [ ] Shortcuts don't fire when typing in form inputs
- [ ] Sidebar shows shortcut hints as persistent inline badges (not time-limited)
- [ ] Clicking Protection Score opens breakdown dialog
- [ ] Breakdown shows formula transparency explanation
- [ ] Breakdown shows per-zone contribution and improvement suggestions
- [ ] Inactive pack rows in breakdown are clickable links to activation
- [ ] "Copy summary" button copies plain-text summary to clipboard
- [ ] "Copy summary" button shows "Copied!" confirmation briefly
- [ ] Breakdown shows skeleton loader while data is being derived
- [ ] Header shows Cmd+K search trigger button
- [ ] Command palette search trigger in header opens the palette
- [ ] Team/Billing sidebar links go to settings page sections (not placeholder pages)

---

## Performance Considerations

- **GSAP Counter**: Only runs once on initial mount, not on polling updates. Uses `useRef` to track first render.
- **Framer Motion layout animations**: The sidebar `layoutId` animations are lightweight. The new accent bar adds one more `layoutId` — acceptable.
- **Command palette**: Rendered but hidden (display: none equivalent via AnimatePresence). No performance cost when closed. Command list is static (no API calls).
- **Polling unchanged**: Dashboard still polls at 60s intervals via existing `usePoll`. No additional API calls introduced except `getApprovals({ limit: 3 })` for the pending actions card (lightweight, cached).
- **CSS glow effects**: Use `box-shadow` which is GPU-composited. No paint cost on hover.
- **Sidebar collapse transition**: Uses CSS `transition-[width]` which is GPU-friendly. Content area padding transitions simultaneously. Both sidebar and content area use `will-change: width` and `will-change: padding-left` respectively to ensure compound animations (sidebar toggle during page transition) compose on the GPU without layout thrashing.
- **Loading bar**: CSS animation only, no JS paint loop.

## Migration Notes

- No database migrations required.
- No API endpoint changes required.
- All new localStorage keys are namespaced with `tinyops_` prefix.
- SessionStorage flags are ephemeral and self-cleaning.
- Sidebar collapsed state defaults to expanded — zero disruption for existing users.
- All new components are additive — no existing component removal, only enhancement.

## References

- Review synthesis: `.context/phase-4-dashboard-reviews.md`
- Brand identity: `.context/brand-identity.md`
- Design tokens: `apps/web/src/app/globals.css`
- Motion system: `apps/web/src/components/ui/motion.tsx`, `apps/web/src/components/motion/gsap-animations.tsx`
- Dashboard page: `apps/web/src/app/(dashboard)/dashboard/page.tsx`
- Sidebar: `apps/web/src/components/dashboard/sidebar.tsx`
- Layout: `apps/web/src/app/(dashboard)/layout.tsx`
- Onboarding completion: `apps/web/src/components/onboarding/pack-onboarding.tsx:247`, `apps/web/src/components/onboarding/quick-start-flow.tsx:403`
- API client: `apps/web/src/lib/api-client.ts:291` (getDashboardSummary)
- Backend analytics: `apps/api/src/modules/analytics/analytics.service.ts:141`
