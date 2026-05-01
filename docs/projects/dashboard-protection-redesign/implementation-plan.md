## AI Context Summary

- **Purpose**: Redesign the dashboard home and all three protection section pages (PR Health, Cost Guard, Deploy Safety) from metadata displays into data-rich, actionable monitoring dashboards
- **Use When**: Implementing Phase 5 of the visual redesign (issue #38) on branch `feature/issue-38-phase-5-dashboard-protection`
- **Key Components**: Dashboard home page, ProtectionZone cards, ProtectionScore, QuickStatsPanel, Cost Guard page, Deploy Safety page, PR Health page, TeamActivityFeed, new shared visualization components
- **Critical Dependencies**: Existing API endpoints (`/api/analytics/dashboard`, `/api/analytics/dashboard-summary`, `/api/executions`), Recharts, GSAP, Framer Motion, design tokens in globals.css
- **Common Patterns**: Recharts AreaChart (ExecutionChart), SVG gauge (HealthScoreGauge), Framer Motion stagger animations, skeleton loading, StaggerList/StaggerItem, polling via usePoll hook
- **Related Files**: `.context/reviews/phase-5-dashboard-protection-review.md`, `.context/brand-identity.md`, `apps/web/src/app/(dashboard)/dashboard/page.tsx`
- **Review Lineage**: Round 1 reviews (senior, consumer, UX, validation) at `.context/reviews/*-round1.md` — all findings addressed in this revision

# Phase 5: Dashboard Home & Protection Section Redesign — Implementation Plan

## Skills To Be Used

- **manage-tests**: Use when implementing test files (Phases 0–8)

## Overview

The dashboard home works but lacks trend data. PR Health is the most complete page. **Cost Guard and Deploy Safety are empty shells after activation** — they show pack metadata (Status: Active, Rules: 2) but zero monitoring data. This redesign transforms all three protection pages into data-rich dashboards and enriches the home page with trends, a period toggle, and ambient visualizations.

All 18 findings from the UX + Consumer review are addressed, plus all findings from the Round 1 senior, consumer, UX, and validation reviews. Nothing is deferred.

### Review Findings Addressed

This revision resolves every finding from the Round 1 review cycle:

| ID | Source | Severity | Finding | Resolution |
|----|--------|----------|---------|------------|
| S-B1 | Senior | BLOCKING | N+1 query amplification in getDashboardSummary | Phase 0a: batched single-query approach |
| S-B2 | Senior | BLOCKING | Failure count not filtered by pack ruleIds | Phase 0b: add `inArray(executions.ruleId, ruleIds)` |
| S-B3 | Senior | BLOCKING | Health status ordering inverted (attention before critical) | Phase 0b: reorder to check critical first |
| S-W4 | Senior | BLOCKING (upgraded) | Cost Guard dollar amounts have no data source | Phase 0c: reframe around execution metrics, not dollar amounts |
| S-W1 | Senior | HIGH | PeriodToggle already exists with incompatible type | Phase 1h: extend existing component, don't create new |
| S-W2 | Senior | HIGH | 24h period type propagation across shared package | Phase 2d: explicit type changes in shared types, service, controller, frontend formatDate |
| S-W3 | Senior | MEDIUM | Multiple usePoll hooks waterfall re-renders | Phase 3a: unified fetcher with Promise.all |
| S-W5 | Senior | HIGH | Client-side timezone fragility for Safe to Deploy | Phase 5b: server-side computation via existing endpoints |
| S-W6 | Senior | MEDIUM | Notification preferences coupled with approvalSettings | Phase 7b: dedicated `notificationPreferences` JSONB column with migration |
| S-W7 | Senior | MEDIUM | Cross-repo batch scores endpoint unbounded | Phase 8c: limit to max 5 repos in query |
| S-W8 | Senior | MEDIUM | Report page contradicts itself (server-rendered + useEffect) | Phase 8a: client component with explicit Print button |
| S-N1 | Senior | NIT | getFreezeStatus() dependency verified | Phase 5k: noted as verified |
| S-N2 | Senior | NIT | Heartbeat poll 30s too aggressive for decoration | Phase 3a: increased to 120s |
| S-N3 | Senior | NIT | Savings estimate formula misleading | Phase 4i: show only after 10+ alerts, make multiplier configurable, show calculation |
| S-N4 | Senior | NIT | Touch target audit deferred to Phase 8 | Phase 1: enforced from Phase 1 via shared IconButton wrapper |
| S-N5 | Senior | NIT | DeployTimeline/RiskHeatmap directory inconsistency | Phase 1e/1f: moved to `components/deploy-safety/` |
| V-FN1 | Validation | HIGH | lastExecution query also lacks pack filtering | Phase 0b: add ruleId filter to lastExecution query |
| V-FN2 | Validation | HIGH | getDashboardSummary return type is `unknown` | Phase 2e: add proper TypeScript typing |
| C-B1 | Consumer | BLOCKING | "Waiting for data" state with no verification/timeline | Phase 4h/5h: integration health check, expected timeline, manual test button, progress checklist, email notification |
| C-B2 | Consumer | HIGH (downgraded) | Freeze windows not configurable | Phase 5k: link to existing freeze/business hours settings from Deploy Safety page |
| C-HF1 | Consumer | MEDIUM | Estimated Savings uses opaque calculation | Phase 4i: transparent formula, configurable multiplier, minimum threshold |
| C-HF2 | Consumer | LOW | Heartbeat animation may confuse | Phase 3d: hover label "Live protection activity", tooltip explaining blips |
| C-HF3 | Consumer | LOW | Cross-repo no guidance on adding repos | Phase 8c: show CTA when single repo |
| C-HF4 | Consumer | LOW | Notification preferences disconnected channel handling | Phase 7b: show connection status per channel, "Connect" CTA |
| C-HF5 | Consumer | LOW | Coming Soon rules signal incompleteness | Phase 4j/5i: "Roadmap" framing with count badge, timeline hints, notify-me |
| C-G1 | Consumer | LOW | No data source transparency | Phase 3/4/5: "Data from: X, synced Ym ago" indicator per widget |
| C-G2 | Consumer | LOW | No actionable CTAs on warning states | Phases 4/5/6: every warning/critical state gets action button |
| C-G3 | Consumer | LOW | No score calculation explanation | Phase 3e: "How is this calculated?" expandable |
| C-G4 | Consumer | LOW | Period toggle state not persisted | Phase 1h: persist in localStorage + URL searchParam |
| C-G5 | Consumer | LOW | No mobile consideration | Phase 1: responsive breakpoints enforced, per-phase mobile specs |
| C-G6 | Consumer | LOW | No status-change indicator | Phase 3b: "Changed to Warning 2h ago" on zone cards |
| C-G7 | Consumer | LOW | No drill-down from dashboard home | Phase 3b: hover card on zone cards showing top issues |
| C-G8 | Consumer | LOW | Report export is developer-centric | Phase 8a: primary copy-to-clipboard, secondary download, tertiary print |
| C-G9 | Consumer | LOW | Plan limit awareness too late | Phase 8d: check limits before activation in discovery state |
| C-G10 | Consumer | LOW | No educational tooltips for jargon | Phase 1: InfoTooltip component, used across all phases |
| C-MF1 | Consumer | LOW | Error states for failed API calls | Phase 1: WidgetErrorBoundary component, per-widget error isolation |
| C-MF2 | Consumer | LOW | Stale data indicator | Phase 3: data freshness indicator per widget |
| C-MF3 | Consumer | LOW | Loading state for period toggle switch | Phase 3a: opacity flash on affected content |
| U-C1 | UX | HIGH | No responsive/mobile design specification | Phase 1: responsive breakpoints + per-phase mobile specs |
| U-C2 | UX | HIGH | Touch targets below 44x44pt | Phase 1: IconButton wrapper enforcing minimum |
| U-C3 | UX | HIGH | Accessibility gaps in visualization components | Phase 1: aria-labels, roles, keyboard nav, color-not-sole-indicator for every viz component |
| U-S4 | UX | MEDIUM | Animation choreography underspecified | Phase 1: animation timing CSS custom properties |
| U-S5 | UX | LOW | Cost Guard layout may feel sparse | Phase 4a: consolidated layout, merge status into BudgetBar |
| U-S6 | UX | MEDIUM | Safe to Deploy banner needs hero visual treatment | Phase 5b: hero styling distinct from utility banners |
| U-S7 | UX | LOW | Period toggle cognitive distance | Phase 3a: cause-and-effect opacity flash on data change |
| U-S8 | UX | LOW | Heartbeat overlay visual noise | Phase 3d: dedicated strip instead of overlay |
| U-S9 | UX | MEDIUM | Loading-to-content transition standard | Phase 1: shared ContentReveal component |
| U-S10 | UX | LOW | PeriodToggle visual distinction | Phase 1h: font-mono data-centric styling |
| U-N11 | UX | LOW | Keyboard shortcuts for packs | Phase 8: register CMD+K commands |
| U-N12 | UX | LOW | Data freshness per widget | Phase 3: "Xm ago" per card |
| U-N13 | UX | LOW | Progressive disclosure in heatmap | Phase 5e: summary sentence above grid |
| U-N14 | UX | LOW | Empty state personality at high scores | Phase 3e: emerald glow at 90+ |
| U-N15 | UX | LOW | Shareable status card | Phase 8b: styled SVG card for Slack preview |

**Round 2 Findings (all addressed in this revision):**

| ID | Source | Severity | Finding | Resolution |
|----|--------|----------|---------|------------|
| S2-W1 | Senior R2 | WARNING | allLastExecutions GROUP BY invalid SQL | Phase 0a: use DISTINCT ON pattern instead |
| S2-W2 | Senior R2 | WARNING | DashboardSummary type not in shared package | Phase 0d: explicit move to shared package |
| S2-W3 | Senior R2 | WARNING | triggerManualExecution endpoint doesn't exist | Phase 4h: full endpoint spec added (POST /api/packs/:packId/test-execution) |
| S2-W4 | Senior R2 | WARNING | Period toggle debounce not implemented | Phase 3a: debouncedRefresh with useEffect on period change |
| S2-N1 | Senior R2 | NIT | PeriodToggle layoutId collision | Phase 1h: scoped layoutId per instance |
| S2-N2 | Senior R2 | NIT | content-visibility browser support | Phase 1f: noted as progressive enhancement |
| S2-N3 | Senior R2 | NIT | Notification prefs last-writer-wins | Acknowledged as known limitation at current scale |
| S2-N4 | Senior R2 | NIT | No mobile ambient signal during loading | Skeleton shimmer serves as loading indicator |
| S2-N5 | Senior R2 | NIT | Deploy safety status in AnalyticsController | Pragmatic placement at current scale |
| C2-MF1 | Consumer R2 | MF | Manual test button failure guidance | Phase 4h: failure reason + suggested action + retry button + 30s rate limit |
| C2-MF2 | Consumer R2 | MF | Threshold slider lacks undo | Phase 4g: 5-second undo window in success toast |
| C2-MF3 | Consumer R2 | MF | "Deploy anyway (record reason)" flow unspecified | Phase 5b: inline form → store in event log → confirmation |
| C2-MF4 | Consumer R2 | MF | "Set a reminder" delivery unspecified | Phase 5b: inline time picker → notification channel → confirmation |
| C2-MF5 | Consumer R2 | MF | Protection Pulse NLG quality | Phase 7a: explicit template patterns defined |
| C2-P1 | Consumer R2 | Polish | Notify toggle no confirmation | Phase 4h: inline email confirmation |
| C2-P2 | Consumer R2 | Polish | Zone card mobile drill-down conflict | Phase 3b: dedicated "(i)" button on mobile |
| C2-P3 | Consumer R2 | Polish | No feedback link | Phase 8: "Report an issue" link in pack page footers |
| C2-P4 | Consumer R2 | Polish | Roadmap notify delivery | Phase 8: email confirmation + feature-flag subscription |
| U2-SF1 | UX R2 | Should-Fix | RiskHeatmap 168-cell tab sequence | Phase 1f: roving tabindex with role="grid" and arrow keys |
| U2-SF2 | UX R2 | Should-Fix | ContentReveal skeleton dimension matching | Phase 1: RULE + min-height wrapper approach |
| U2-SF3 | UX R2 | Should-Fix | PeriodToggle URL/localStorage not bi-directional | Phase 1h: bi-directional sync specified |
| U2-SF4 | UX R2 | Should-Fix | Heartbeat strip no empty state | Phase 3d: static emerald flatline with label |
| U2-SF5 | UX R2 | Should-Fix | "All quiet" condition vs three-state logic | Phase 3g: aligned with Phase 8e three-state conditions |
| U2-SF6 | UX R2 | Should-Fix | Deploy Safety status endpoint no error resilience | Phase 5b: degraded fallback, never 500, { degraded: true } flag |
| U2-NTH7 | UX R2 | Nice-to-Have | Zone card stagger animation | Phase 3b: StaggerList with 60ms delay |
| U2-NTH8 | UX R2 | Nice-to-Have | Opacity flash timing | Phase 3a: opacity 0.7 (not 0.5), restore on data arrival |
| U2-NTH9 | UX R2 | Nice-to-Have | Safe to Deploy "last verified" timestamp | Phase 5b: "Verified {relativeTime}" in banner |
| U2-ARIA | UX R2 | Minor | aria-live announcements for period change | Phase 1h: visually-hidden aria-live="polite" region |
| V2-FN1 | Validation R2 | LOW | Deployment ordering for period type | Noted — monorepo deploys together |
| V2-FN2 | Validation R2 | MEDIUM | usePoll doesn't re-fetch on period change | Phase 3a: debouncedRefresh on period change |
| V2-FN3 | Validation R2 | LOW | updateRuleThreshold is PR Health-specific | Phase 4g: verify during impl, add generic endpoint if needed |
| V2-FN4 | Validation R2 | LOW | No heartbeat endpoint caching | Noted — 60s poll makes this unlikely to be a problem |

## Current State Analysis

### Key Discoveries:

- **Dashboard home** (`apps/web/src/app/(dashboard)/dashboard/page.tsx:1-211`): Well-structured 12-column grid with ProtectionScore (8 cols), QuickStatsPanel (4 cols), 3 ProtectionZone cards, TeamActivityFeed, PendingActions, RecentActivity. Polls every 60s via `usePoll`.
- **Cost Guard page** (`apps/web/src/app/(dashboard)/dashboard/cost-guard/page.tsx:121-187`): Activated state shows 4 static cards (Status, Rules, Alerts This Month: 0, Threshold: $50). No charts, no history, no actionable data.
- **Deploy Safety page** (`apps/web/src/app/(dashboard)/dashboard/deploy-safety/page.tsx:121-161`): Activated state shows 3 static cards (Status, Rules, Deploys Watched: 0). Even less than Cost Guard.
- **PR Health page** (`apps/web/src/app/(dashboard)/dashboard/pr-health/page.tsx:196-358`): Has gauge, stat cards, alerts list, sparkline, rule activity. Missing trend deltas and historical data.
- **API**: `getDashboardAnalytics(period)` already returns `trend: TrendPoint[]` and `overview: ExecutionOverview` with previous-period comparison. `getDashboardSummary()` returns zones with healthStatus but no trend/delta data.
- **No dedicated cost or deploy data endpoints exist** — trend data comes from the generic executions table filtered by packId/ruleId.
- **Existing visualization components**: `ExecutionChartInner` (Recharts AreaChart), `HealthSparkline` (SVG), `HealthScoreGauge` (SVG circle), `PeriodToggle` already exists at `components/dashboard/period-toggle.tsx` with type `'7d' | '30d'`.
- **Design tokens**: Full emerald color system with glow effects (`glow-accent`, `glow-animated`), surface layering (base/secondary/raised/elevated), Geist Sans/Mono fonts.
- **Existing server-side time APIs**: `getTimezone()`, `getBusinessHoursStatus()`, `getBusinessHours()`, `upsertBusinessHours()`, `getFreezeWindows()`, `createFreezeWindow()`, `updateFreezeWindow()`, `deleteFreezeWindow()`, `quickFreeze()`, `getFreezeStatus()` — all already in `api-client.ts`.

### Pre-existing Bugs (Must Fix in Phase 0):

1. **`getDashboardSummary` failure count is NOT filtered by pack ruleIds** (lines 177-186 of `analytics.service.ts`): The `recentFailures` query filters by `orgId` and `status = 'failure'` but does NOT include `inArray(executions.ruleId, ruleIds)`. Every pack zone gets the same org-wide failure count. A single failing Cost Guard rule causes PR Health and Deploy Safety zones to also show "attention."
2. **Health status ordering is inverted** (lines 190-196): `failCount >= 3` is checked before `failCount >= 10`. Since 10 >= 3, the `critical` branch is unreachable. Any pack with 15+ failures shows as "attention," not "critical."
3. **`lastExecution` query also lacks pack filtering** (lines 198-207): Fetches the last execution for the entire org, not for the specific pack. `lastActivity` timestamp may be wrong per-pack.
4. **`getDashboardSummary` return type is `unknown`** in the API client (line 291 of `api-client.ts`): No type safety for the dashboard summary response on the frontend.
5. **No monetary data exists in the database**: The `executions` table has no `amount`, `spend`, or `cost` field. Cost Guard cannot display actual dollar amounts — it must use execution metrics (check counts, alert counts, threshold proximity) as proxies.

## What We're NOT Doing

- No new database tables — one additive column migration for notification preferences (Phase 7b), but no new tables
- No changes to authentication, billing, or team management
- No new npm dependencies — Recharts, GSAP, Framer Motion already installed
- No marketing page changes
- No changes to the onboarding flow or pack activation flow
- No changes to the sidebar navigation structure

## Implementation Approach

**Bug-fix first, then bottom-up**: Fix pre-existing bugs in `getDashboardSummary` (Phase 0), then build shared visualization + accessibility + responsive components (Phase 1), then enrich the API (Phase 2), then rebuild each page from the most critical gaps outward (Phases 3-7), and finish with cross-cutting features (Phase 8).

Each phase is independently testable. Phase 0 is critical-path bugfixes. Phases 1-2 are foundations. Phases 3-7 are page-level and can be parallelized. Phase 8 ties everything together.

---

## Phase 0: Critical Bugfixes in Existing Code

### Overview
Fix pre-existing bugs in `getDashboardSummary()` that would propagate incorrect data into all new features. These must be fixed before any new enrichment is built on top.

### Implementation:

#### 0a. Batch per-pack queries into single SQL operations
**File**: `apps/api/src/modules/analytics/analytics.service.ts`
**Problem**: The current implementation runs 2 queries per pack inside a `Promise.all(packs.map(...))` loop (failure count + last execution). Adding trend data per pack (Phase 2) would make it 3 queries × 3 packs = 9 queries per summary call, polled every 60s by every connected client.

**Fix**: Replace the N+1 pattern with batched queries:
```typescript
// Instead of querying per-pack in a loop:
// 1. Fetch ALL recent failures in one query, grouped by ruleId
const allRecentFailures = await db.select({
  ruleId: executions.ruleId,
  count: sql<number>`count(*)::int`,
}).from(executions)
  .where(and(
    eq(executions.orgId, orgId),
    eq(executions.status, 'failure'),
    gte(executions.startedAt, now24hAgo),
  ))
  .groupBy(executions.ruleId);

// 2. Fetch ALL last executions in one query using DISTINCT ON (not GROUP BY — selecting status requires it)
const allLastExecutions = await db
  .selectDistinctOn([executions.ruleId], {
    ruleId: executions.ruleId,
    startedAt: executions.startedAt,
    status: executions.status,
  })
  .from(executions)
  .where(eq(executions.orgId, orgId))
  .orderBy(executions.ruleId, desc(executions.startedAt));

// 3. In the pack loop, filter the pre-fetched results by ruleIds (in-memory, O(1) via Map)
```

This reduces 6+ queries to 2 queries total regardless of pack count. When Phase 2 adds trend data, it adds 1 more batched query (3 total), not 3 × N.

#### 0b. Fix failure count query to filter by pack ruleIds
**File**: `apps/api/src/modules/analytics/analytics.service.ts` (lines 177-186)
**Problem**: `recentFailures` query lacks `inArray(executions.ruleId, ruleIds)` — every pack gets the same org-wide failure count.

**Fix**: With the batched approach from 0a, filter the pre-fetched `allRecentFailures` by the pack's `ruleIds`:
```typescript
const packFailCount = allRecentFailures
  .filter(f => ruleIdSet.has(f.ruleId))
  .reduce((sum, f) => sum + f.count, 0);
```

Also fix the **`lastExecution` query** (lines 198-207): it fetches the org's most recent execution, not the pack's. With batched data:
```typescript
const packLastExecution = allLastExecutions
  .filter(e => ruleIdSet.has(e.ruleId))
  .sort((a, b) => new Date(b.startedAt).getTime() - new Date(a.startedAt).getTime())[0];
```

#### 0c. Fix health status ordering (critical before attention)
**File**: `apps/api/src/modules/analytics/analytics.service.ts` (lines 190-196)
**Problem**: `failCount >= 3` is checked before `failCount >= 10`. The `critical` branch is unreachable.

**Fix**: Reverse the order:
```typescript
if (failCount >= 10) {
  healthStatus = 'critical';
} else if (disabledCount > 0 || failCount >= 3) {
  healthStatus = 'attention';
} else {
  healthStatus = 'healthy';
}
```

#### 0d. Move DashboardSummary type to shared package and type the API client
**Step 1 — Move the type**:
**File**: `packages/shared/src/types/analytics.ts`
**Changes**: Move the `DashboardSummary` interface (currently at line 11 of `apps/api/src/modules/analytics/analytics.service.ts`) into the shared package alongside `DashboardAnalytics`, `ExecutionOverview`, `TrendPoint`, and `UsageSummary`. Export it from the package barrel.

**Step 2 — Update the API service import**:
**File**: `apps/api/src/modules/analytics/analytics.service.ts`
**Changes**: Remove the local `DashboardSummary` interface definition. Import from `@tinyops/shared` instead.

**Step 3 — Type the API client**:
**File**: `apps/web/src/lib/api-client.ts` (line 291)
**Problem**: `getDashboardSummary()` returns `Promise<unknown>` — no frontend type safety.
**Fix**: Import `DashboardSummary` from `@tinyops/shared` and type the return:
```typescript
getDashboardSummary(): Promise<DashboardSummary> {
  return this.request<DashboardSummary>('/analytics/dashboard-summary');
}
```

### Tests:

#### Unit Tests:
- `analytics.service.spec.ts`: Test that failure counts are filtered per-pack (pack A with 5 failures, pack B with 0 — pack B should show 0, not 5)
- `analytics.service.spec.ts`: Test that health status returns `critical` when failCount >= 10
- `analytics.service.spec.ts`: Test that `lastExecution` returns the correct per-pack timestamp
- `analytics.service.spec.ts`: Test that batched queries return correct results for 1, 2, and 3 packs

### Success Criteria:

#### Automated Verification:
- [x] All existing analytics tests still pass
- [ ] New bugfix tests pass
- [x] TypeScript compilation passes for both API and web packages

#### Manual Verification:
- [x] Dashboard summary shows different failure counts per pack (not all identical)
- [x] A pack with 15+ failures shows `critical` status, not `attention`
- [x] Each pack's `lastActivity` reflects its own most recent execution, not the org's

---

## Phase 1: Shared Foundations — Components, Accessibility, Responsive, Animation

### Overview
Build reusable visualization components, establish responsive breakpoints, define animation timing tokens, enforce touch target minimums, and create accessibility primitives. These are the building blocks for ALL subsequent phases.

### Cross-Cutting Foundations (apply to ALL components in this phase and beyond):

#### 1-RESPONSIVE. Responsive Breakpoints (enforced across all phases)
Every layout that uses `lg:grid-cols-*` MUST define mobile defaults. All components must be tested at 375px, 768px, and 1280px.

```
sm: 640px   — 2-column stat cards, stack timelines vertically
md: 768px   — sidebar visible, 2-column content areas
lg: 1024px  — full layout (8+4 cols), all cards visible
xl: 1280px  — maximum content width, generous spacing
```

Mobile-first rule: `grid-cols-1 lg:grid-cols-[8fr_4fr]` — never write `lg:` without a mobile default.

#### 1-ANIMATION. Animation Timing Tokens
**File**: `apps/web/src/app/globals.css`
**Add** to the `:root` section:

```css
--transition-micro: 150ms ease-out;       /* hovers, focus */
--transition-state: 200ms ease-in-out;    /* toggles, selection */
--transition-reveal: 300ms ease-out;      /* cards appearing */
--transition-chart: 400ms ease-out;       /* data visualization entry */
--transition-emphasis: 500ms ease-in-out; /* toast entrance, banner */
--spring-bounce: cubic-bezier(0.34, 1.56, 0.64, 1); /* subtle overshoot */
```

All components in this phase and beyond MUST use these tokens instead of inline timing values.

#### 1-TOUCH. Touch Target Minimum (44x44pt)
**File**: `apps/web/src/components/ui/icon-button.tsx` (NEW)
A wrapper around `Button` that enforces minimum tap target:

```tsx
Props:
  icon: React.ReactNode
  label: string            // required — used for aria-label and tooltip
  ...ButtonProps           // pass through size, variant, etc.
```

Implementation: Applies `min-h-[44px] min-w-[44px] flex items-center justify-center` regardless of visual icon size. This component MUST be used for all icon-only buttons across all phases (settings gear, refresh, notification bell). Existing `size="sm"` icon buttons in Cost Guard and Deploy Safety headers must be migrated.

#### 1-A11Y. Accessibility Primitives
All visualization components MUST include:
- `aria-label` describing the data in text form
- `role` attribute (e.g., `img` for charts, `progressbar` for bars, `table` for grids)
- Color MUST NOT be the sole indicator — add pattern, icon, or text alongside color
- Keyboard navigation for interactive elements (focus, Enter/Space to activate)
- `prefers-reduced-motion` check for ALL animations (not just StatusPulse/Heartbeat)
- Focus indicators: `focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-surface-base`

#### 1-ERROR. Widget Error Boundary
**File**: `apps/web/src/components/ui/widget-error-boundary.tsx` (NEW)
A card-level error boundary that catches render errors in individual widgets without crashing the whole page:

```tsx
Props:
  fallback?: React.ReactNode  // custom fallback, defaults to below
  onRetry?: () => void
```

Default fallback:
```tsx
<div className="rounded-xl border border-edge bg-surface-secondary p-4 text-center">
  <p className="text-sm text-content-tertiary">Unable to load this section.</p>
  <button onClick={onRetry} className="text-xs text-accent mt-2">Retry</button>
</div>
```

Every widget section in Phases 3-8 must be wrapped in this boundary.

#### 1-CONTENT-REVEAL. Loading-to-Content Transition
**File**: `apps/web/src/components/ui/content-reveal.tsx` (NEW)
Shared component for transitioning from skeleton to content without layout shift:

```tsx
Props:
  loading: boolean
  skeleton: React.ReactNode
  children: React.ReactNode
```

Implementation:
```tsx
<AnimatePresence mode="wait">
  {loading ? (
    <motion.div key="skeleton" exit={{ opacity: 0 }} transition={{ duration: 0.15 }}>
      {skeleton}
    </motion.div>
  ) : (
    <motion.div
      key="content"
      initial={{ opacity: 0, y: 4 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.2, ease: 'easeOut' }}
    >
      {children}
    </motion.div>
  )}
</AnimatePresence>
```

Respects `prefers-reduced-motion`: skip the y-translate, use instant opacity swap.

**RULE: Skeleton dimension matching**: Skeleton components passed to ContentReveal MUST render at the same height as the real content. Use fixed heights (`h-[Npx]`) or `min-height` on the wrapper to prevent layout shift (CLS). For variable-height content (e.g., alert lists), use the "expected average" height for the skeleton. Wrapper approach:
```tsx
<div className="min-h-[var(--skeleton-height)]">
  <ContentReveal loading={loading} skeleton={<StatCardSkeleton />}>
    {children}
  </ContentReveal>
</div>
```

#### 1-TOOLTIP. InfoTooltip — Educational Tooltip
**File**: `apps/web/src/components/ui/info-tooltip.tsx` (NEW)
A small `(?)` icon with hover/focus tooltip for explaining monitoring jargon:

```tsx
Props:
  text: string           // plain-language explanation
  side?: 'top' | 'bottom' | 'left' | 'right'
```

Usage: `<InfoTooltip text="Automated checks that ran against your code or infrastructure" />` next to labels like "Executions", "Risk Level", "Findings".

### Implementation:

#### 1a. MiniSparkline — compact trend indicator for cards
**File**: `apps/web/src/components/ui/mini-sparkline.tsx` (NEW)
**Purpose**: A tiny inline sparkline (80x24px default) for use inside stat cards and zone cards. Simpler than HealthSparkline — no labels, no delta, just the line.

```
Props:
  data: number[]           // array of values (7-30 points)
  color?: string           // CSS color, defaults to accent
  width?: number           // default 80
  height?: number          // default 24
  showDot?: boolean        // show endpoint dot, default true
```

Pattern: SVG path with bezier interpolation (same curve algorithm as `HealthSparkline` at `components/pr-health/health-sparkline.tsx:20-40`). No Recharts — pure SVG for performance in repeated card contexts.

**Accessibility**: `<svg role="img" aria-label="Trend over {data.length} points. Current: {data[data.length-1]}. {trendDirection}.">` where trendDirection is "Rising", "Falling", or "Stable" computed from first vs last data points.

**Reduced motion**: When `prefers-reduced-motion`, render static line without the endpoint dot pulse animation.

#### 1b. TrendDelta — "+12% ▲" or "-5% ▼" badge
**File**: `apps/web/src/components/ui/trend-delta.tsx` (NEW)
**Purpose**: Compact trend indicator showing percentage change with directional arrow and color.

```
Props:
  current: number
  previous: number
  format?: 'percent' | 'absolute' | 'duration'  // default 'percent'
  inverted?: boolean       // true = lower is better (e.g., avg PR age)
  size?: 'sm' | 'md'      // default 'sm'
```

Colors: positive = `text-success`, negative = `text-danger`, flat = `text-content-tertiary`. When `inverted`, flip the color logic.

#### 1c. BudgetBar — horizontal progress bar with threshold markers
**File**: `apps/web/src/components/ui/budget-bar.tsx` (NEW)
**Purpose**: Shows progress toward a threshold with color zones. NOTE: This displays execution/alert counts against configured thresholds, NOT dollar amounts (no monetary data exists in the DB).

```
Props:
  current: number
  limit: number
  label?: string           // e.g., "Monthly Alert Threshold"
  unit?: string            // e.g., "alerts" (NOT "USD")
  warningThreshold?: number // default 0.8 (80%)
  dangerThreshold?: number  // default 1.0 (100%)
  showAmount?: boolean     // show "8 / 10 alerts" text
  statusLabel?: string     // inline status sentence, e.g., "On track" or "Approaching limit"
```

Visual: Horizontal bar with 3 color zones (green → amber at 80% → red at 100%). Animated width via Framer Motion (uses `--transition-chart` token). Current value marker with tooltip. Full width on mobile.

**Accessibility**: `<div role="progressbar" aria-valuenow={current} aria-valuemin={0} aria-valuemax={limit} aria-label="{label}: {current} of {limit} {unit}. {percentUsed}% used.">`. Color is NOT the sole indicator — a text label is always visible on/beside the bar showing the zone name ("On track" / "Watch" / "Over limit").

**Reduced motion**: When `prefers-reduced-motion`, show final width instantly (no animation).

#### 1d. StatusPulse — animated status dot
**File**: `apps/web/src/components/ui/status-pulse.tsx` (NEW)
**Purpose**: A pulsing dot indicating live monitoring, replacing static status dots.

```
Props:
  status: 'active' | 'warning' | 'critical' | 'inactive'
  size?: 'sm' | 'md'      // default 'sm'
  label?: string           // optional text next to dot
```

Animation: CSS `box-shadow` pulse (same pattern as Blaze's `.status-dot.active` — 2.5s ease-in-out infinite). Respects `prefers-reduced-motion`.

#### 1e. DeployTimeline — vertical timeline for deploy events
**File**: `apps/web/src/components/deploy-safety/deploy-timeline.tsx` (NEW — note: `deploy-safety/` directory, not `dashboard/`, since this is deploy-specific)
**Purpose**: Vertical timeline showing recent deploys with status, risk indicators, and metadata.

```
Props:
  events: DeployEvent[]    // from API
  loading?: boolean
  emptyMessage?: string
```

```
interface DeployEvent {
  id: string
  ruleId: string
  ruleName: string
  status: 'success' | 'failure' | 'warning'
  triggeredAt: string
  detail: string           // e.g., "Push to main by @user"
  riskLevel?: 'low' | 'medium' | 'high'
  riskReason?: string      // e.g., "Friday 6pm deploy"
}
```

Pattern: Follow `TeamActivityFeed` timeline pattern (vertical line with colored dots). Add risk badge and expand/collapse for details.

**Accessibility**: Expand/collapse uses `<button>` with `aria-expanded` state. Each timeline item has `aria-label` with status + time. Risk badges include text alongside color (e.g., "High risk" text, not just red dot).

**Keyboard**: Focus moves vertically through timeline items. Enter/Space expands details. Escape collapses.

**Mobile**: On `sm` breakpoint, remove inline risk badges — show them in the expanded detail section instead. Timeline still renders vertically (single column).

#### 1f. RiskHeatmap — day/hour grid showing deploy patterns
**File**: `apps/web/src/components/deploy-safety/risk-heatmap.tsx` (NEW — `deploy-safety/` directory, consistent with 1e)
**Purpose**: 7x24 grid (days of week × hours) showing when deploys happen, colored by risk.

```
Props:
  data: HeatmapCell[]      // from API
  loading?: boolean
  summary?: string         // e.g., "Most deploys happen Tuesday 2-4pm. Highest risk: Friday after 5pm."
```

```
interface HeatmapCell {
  day: number              // 0-6 (Sun-Sat)
  hour: number             // 0-23
  count: number
  riskLevel: 'low' | 'medium' | 'high' | 'none'
}
```

Visual: CSS grid with 7 rows × 24 cols. Cells colored by risk intensity (transparent → emerald → amber → red). Tooltip on hover/focus showing exact count. Inspired by GitHub contribution graph.

**Progressive disclosure**: Above the grid, show a one-line summary sentence (the `summary` prop): "Most deploys happen Tuesday 2-4pm. Highest risk: Friday after 5pm." The grid is confirmatory visual evidence, not the primary communication. Summary is computed client-side from the data.

**Accessibility** — uses `role="grid"` with roving tabindex (NOT `role="table"` with 168 tabIndex={0} — that creates an impractical 168-Tab-press sequence):
```tsx
<div role="grid" aria-label="Deploy risk by day and hour">
  {days.map((day, dayIdx) => (
    <div role="row" key={day}>
      {hours.map((hour, hourIdx) => (
        <div
          role="gridcell"
          tabIndex={dayIdx === focusedCell.day && hourIdx === focusedCell.hour ? 0 : -1}
          onKeyDown={(e) => {
            if (e.key === 'ArrowRight') moveFocus(dayIdx, hourIdx + 1);
            if (e.key === 'ArrowLeft') moveFocus(dayIdx, hourIdx - 1);
            if (e.key === 'ArrowDown') moveFocus(dayIdx + 1, hourIdx);
            if (e.key === 'ArrowUp') moveFocus(dayIdx - 1, hourIdx);
          }}
          aria-label={`${dayName} ${hour}:00 — ${count} deploys, ${riskLevel} risk`}
        />
      ))}
    </div>
  ))}
</div>
```
This makes the grid traversable in 7+24 key presses (arrow keys) instead of 168 Tab presses. Only the active cell has `tabIndex={0}`; all others have `tabIndex={-1}`.

Color is NOT the sole indicator — high-risk cells get a hatched SVG pattern overlay in addition to color. Tooltip appears on focus as well as hover.

**Mobile**: On viewports < 768px, replace the 168-cell grid with a **compact summary list**:
```
High risk: Friday 5-8pm (12 deploys)
Medium risk: Thursday 4-6pm (8 deploys)
Low risk: Monday-Wednesday 9am-5pm (avg 3/day)
```
This uses `content-visibility: auto` for below-fold rendering performance on desktop (progressive enhancement — ~75% browser support as of 2025, no Firefox. Content renders eagerly without it, so no functional impact).

#### 1g. ProtectionHeartbeat — ambient EKG visualization
**File**: `apps/web/src/components/dashboard/protection-heartbeat.tsx` (NEW)
**Purpose**: Subtle animated SVG line showing real-time protection activity behind the score card.

```
Props:
  events: HeartbeatEvent[] // recent check events
  loading?: boolean
```

```
interface HeartbeatEvent {
  timestamp: string
  type: 'success' | 'warning' | 'failure'
}
```

Implementation: SVG `<path>` that scrolls left-to-right. Green blips for successful checks, amber spikes for warnings, red spikes for failures. GSAP for smooth path animation. Under `prefers-reduced-motion`: show a static green StatusPulse instead.

#### 1h. PeriodToggle — extend existing time range selector
**File**: `apps/web/src/components/dashboard/period-toggle.tsx` (EXISTING — extend, do NOT create a new file)
**Purpose**: Extend the existing PeriodToggle (currently `'7d' | '30d'`) to support `'24h'`.

**Current state**: The component exists at `components/dashboard/period-toggle.tsx` with type `'7d' | '30d'`. It's imported by the analytics page.

**Changes**:
1. Extend the type to `'24h' | '7d' | '30d'`
2. Add visual styling: use `font-mono` for period values (24h, 7d, 30d) to visually distinguish this data-filter control from navigation tabs
3. Add animated selection indicator via Framer Motion `layoutId` (spring animation using `--transition-state` token). Use a **scoped layoutId** per instance (e.g., `layoutId={`period-indicator-${id}`}`) to prevent cross-page animation artifacts when multiple PeriodToggle instances exist on different pages.
4. **Persist selection (bi-directional sync)**: Store selected period in `localStorage` key `tinyops-period` AND sync to URL search param `?period=7d` for shareability. **Bi-directional**: On mount, if URL param exists, read it AND write it to localStorage (it becomes the new "last used" value). If no URL param, read from localStorage, then default to `'7d'`. On every period change, update BOTH URL (`router.replace()`, not `push` — avoids polluting browser history) AND localStorage simultaneously.
5. Ensure no horizontal overflow at 375px viewport (use compact `px-2.5 py-1 text-xs` sizing)
6. Add `aria-label="Time range"` and `aria-controls` pointing to the content region ID it affects
7. Add a visually-hidden `aria-live="polite"` announcement region that announces "Data updated for {period} period" when the data finishes loading after a period change. This completes the feedback loop for screen reader users (since `aria-controls` only indicates WHERE controlled content is, not WHEN it changed).

```tsx
// Compact pill with monospace values (data selection, not navigation)
<div className="flex items-center gap-0.5 rounded-full bg-surface-secondary p-0.5 border border-edge/50">
  {periods.map(p => (
    <button
      key={p}
      className={cn(
        "relative px-2.5 py-1 text-xs font-mono rounded-full transition-[color] duration-[var(--transition-state)]",
        value === p ? "text-content-primary" : "text-content-tertiary hover:text-content-secondary"
      )}
      aria-pressed={value === p}
    >
      {value === p && (
        <motion.div layoutId="period-indicator" className="absolute inset-0 rounded-full bg-surface-elevated border border-edge" />
      )}
      <span className="relative">{p}</span>
    </button>
  ))}
</div>
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `mini-sparkline.test.tsx`: Renders SVG path from data array, handles empty array, handles single point, verifies `aria-label` with trend direction
- `trend-delta.test.tsx`: Correct arrow direction, correct color logic, inverted mode, zero change
- `budget-bar.test.tsx`: Width calculation, color thresholds, overflow handling (>100%), verifies `role="progressbar"` and `aria-valuenow`, verifies text label visible alongside color
- `status-pulse.test.tsx`: Correct CSS class per status, label rendering
- `period-toggle.test.tsx`: Calls onChange with correct value, visual selection state, persists to localStorage, reads from URL param, 375px no overflow
- `icon-button.test.tsx`: Enforces min 44x44px dimensions, passes through aria-label
- `widget-error-boundary.test.tsx`: Catches child render errors, shows retry button, renders fallback
- `content-reveal.test.tsx`: Shows skeleton when loading, transitions to content, respects reduced motion
- `info-tooltip.test.tsx`: Renders tooltip text on hover/focus, screen reader accessible
- `risk-heatmap.test.tsx`: Renders table role, cell aria-labels, shows summary sentence, mobile list view at narrow viewport
- `deploy-timeline.test.tsx`: Renders events, keyboard expand/collapse with aria-expanded, risk text alongside color

### Success Criteria:

#### Automated Verification:
- [x] All component files exist and export correctly
- [x] TypeScript compilation passes (`pnpm --filter @tinyops/web typecheck`)
- [ ] Unit tests pass
- [x] Components render without errors in isolation
- [x] All interactive elements have `aria-label` or accessible name
- [x] No `color-only` indicators (every colored element has text/pattern supplement)

#### Manual Verification:
- [ ] MiniSparkline renders smooth curves at 80x24px
- [ ] TrendDelta shows correct colors and arrows
- [ ] BudgetBar animates smoothly and shows correct color zones + text labels
- [ ] StatusPulse animates with breathing glow
- [ ] PeriodToggle selection slides smoothly, persists across page loads
- [ ] All components respect `prefers-reduced-motion`
- [ ] All icon buttons have 44x44pt minimum tap target (verify with browser inspector)
- [ ] RiskHeatmap shows summary list on mobile (< 768px), full grid on desktop
- [ ] DeployTimeline expand/collapse works via keyboard (Tab → Enter)
- [ ] Focus indicators are visible on dark background for all interactive elements
- [ ] Animation timing tokens are consistent across all components

---

## Phase 2: API Enhancements — Richer Dashboard Data

### Overview
Extend the existing API to return pack-specific trend data, execution history by pack, and heartbeat events. No new tables — all data comes from existing `executions`, `rules`, and `findings` tables.

### Implementation:

#### 2a. Extend DashboardSummary with per-zone trend data
**File**: `apps/api/src/modules/analytics/analytics.service.ts`
**Changes**: Modify `getDashboardSummary()` to include trend data per zone.

Add to each zone object:
```typescript
// In DashboardSummary.zones[]
trendData: number[]           // 7 data points (daily execution success rate or score)
currentMetric: number | null  // primary KPI value (score, spend amount, deploy count)
previousMetric: number | null // same KPI from previous period (for delta)
checksToday: number           // executions today for this pack
issuesCaught: number          // failures in last 24h
```

Query pattern: For each pack, query `executions` table grouped by day for the last 7 days, filtered by ruleIds belonging to that pack. This reuses the pattern from `getTrend()` at line 114.

**File**: `packages/shared/src/types/analytics.ts`
**Changes**: Add `ZoneTrend` interface and update `DashboardSummary` zone type.

```typescript
export interface ZoneTrend {
  trendData: number[];
  currentMetric: number | null;
  previousMetric: number | null;
  checksToday: number;
  issuesCaught: number;
}
```

#### 2b. Add pack-specific analytics endpoint
**File**: `apps/api/src/modules/analytics/analytics.controller.ts`
**Changes**: Add new endpoint.

```
GET /api/analytics/pack/:packId?period=7d|30d
```

Response:
```typescript
interface PackAnalytics {
  packId: string;
  period: '7d' | '30d';
  trend: TrendPoint[];           // daily execution data
  totalExecutions: number;
  previousTotalExecutions: number;
  successRate: number;
  previousSuccessRate: number;
  lastCheckedAt: string | null;
  recentEvents: PackEvent[];     // last 10 executions with details
}

interface PackEvent {
  id: string;
  ruleId: string;
  ruleName: string;
  status: 'success' | 'failure' | 'skipped' | 'timeout';
  detail: string;
  triggeredAt: string;
  durationMs: number;
}
```

Implementation: Query `executions` joined with `rules` where `rules.packId = :packId` and `rules.orgId = :orgId`. Group by day for trend. Fetch last 10 for recentEvents.

#### 2c. Add heartbeat events endpoint
**File**: `apps/api/src/modules/analytics/analytics.controller.ts`
**Changes**: Add endpoint for real-time heartbeat data.

```
GET /api/analytics/heartbeat?limit=50
```

Response:
```typescript
interface HeartbeatResponse {
  events: {
    timestamp: string;
    type: 'success' | 'warning' | 'failure';
    packId: string;
  }[];
}
```

Implementation: Query last 50 executions across all packs for this org, ordered by `startedAt DESC`. Map `status` → type (`success` → success, `failure` → failure, `skipped`/`timeout` → warning).

#### 2d. Add '24h' period support to dashboard analytics
**File**: `packages/shared/src/types/analytics.ts`
**Changes**: Update the `DashboardAnalytics.period` type from `'7d' | '30d'` to `'24h' | '7d' | '30d'`. Update `TrendPoint.date` documentation to note it may contain an ISO datetime (not just a date) when period is `'24h'`.

**File**: `apps/api/src/modules/analytics/analytics.service.ts`
**Changes**: Extend `getDashboard()` to accept `'24h'` period. For 24h, use `date_trunc('hour', ...)` instead of `date_trunc('day', ...)` in `getTrend()`. Return 24 hourly data points.

**File**: `apps/api/src/modules/analytics/analytics.controller.ts`
**Changes**: Update `VALID_PERIODS` from `['7d', '30d'] as const` to `['24h', '7d', '30d'] as const`.

**File**: `apps/web/src/components/dashboard/execution-chart-inner.tsx`
**Changes**: Update `formatDate()` function (line 15) to handle hourly timestamps. Currently it appends `T00:00:00` to date strings — for 24h period, the string is already a full ISO datetime. Detect format: if string includes `T`, parse directly; otherwise append `T00:00:00`. Display as `"2pm"` / `"14:00"` for hourly, `"Mon"` / `"Jan 5"` for daily.

#### 2e. Extend apiClient with new methods and fix typing
**File**: `apps/web/src/lib/api-client.ts`
**Changes**:
1. Fix `getDashboardSummary()` return type from `Promise<unknown>` to `Promise<DashboardSummary>` (Phase 0d fix applied here)
2. Add new methods:

```typescript
getPackAnalytics(packId: string, period?: '24h' | '7d' | '30d'): Promise<PackAnalytics>
getHeartbeat(limit?: number): Promise<HeartbeatResponse>
```

3. Update `getDashboardAnalytics()` parameter type to accept `'24h' | '7d' | '30d'` (was `'7d' | '30d'`)

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `analytics.service.spec.ts`: Test `getDashboardSummary` returns zone trends, test pack analytics query, test heartbeat query, test 24h period grouping by hour

#### Integration Tests:
- Pack analytics endpoint returns correct data shape for each pack
- Heartbeat endpoint returns last N events in correct order
- Dashboard summary zones include trend arrays

### Success Criteria:

#### Automated Verification:
- [x] TypeScript compilation passes for shared types
- [x] API tests pass
- [x] All new endpoints respond with correct shapes

#### Manual Verification:
- [x] `GET /api/analytics/dashboard-summary` returns zones with trendData arrays
- [x] `GET /api/analytics/pack/pr-health?period=7d` returns trend and events
- [x] `GET /api/analytics/heartbeat` returns recent execution events
- [x] `GET /api/analytics/dashboard?period=24h` returns hourly trend data

---

## Phase 3: Dashboard Home Page Redesign

### Overview
Enrich the dashboard home with period toggle, trend-aware zone cards, dynamic quick stats, heartbeat visualization, and protection-category activity feed enhancements.

### Implementation:

#### 3a. Add period toggle and unified data fetching
**File**: `apps/web/src/app/(dashboard)/dashboard/page.tsx`
**Changes**:
- Read initial period from URL search param, then localStorage, then default to `'7d'`
- Add state: `const [period, setPeriod] = useState<'24h' | '7d' | '30d'>(initialPeriod)`
- **Unified fetcher** (avoids waterfall re-renders from multiple independent usePoll hooks):
```typescript
const { data, loading, error } = usePoll(async () => {
  const [summary, analytics, heartbeat] = await Promise.all([
    apiClient.getDashboardSummary(),
    apiClient.getDashboardAnalytics(period),
    apiClient.getHeartbeat(50),
  ]);
  return { summary, analytics, heartbeat };
}, 60_000); // single 60s poll for all data (heartbeat was 30s but it's ambient decoration — 60s is sufficient)
```
- Insert `<PeriodToggle>` in the header row next to `<WelcomeBanner>`. Make it sticky on scroll (within the dashboard header).
- **Immediate re-fetch on period change with debounce**: The `usePoll` hook uses `fnRef.current` which only picks up the new period on the next 60s poll cycle. To make the toggle feel responsive, call `refresh()` manually when period changes, debounced by 300ms (via `useDebouncedCallback` or inline `setTimeout` with cleanup):
```typescript
const debouncedRefresh = useMemo(() => {
  let timer: NodeJS.Timeout;
  return () => { clearTimeout(timer); timer = setTimeout(() => refresh(), 300); };
}, [refresh]);

useEffect(() => { debouncedRefresh(); }, [period]);
```
- **Cause-and-effect animation**: When period changes, apply `opacity: 0.7` (not 0.5 — keeps content readable) via `--transition-micro` (150ms) to all data-dependent widgets. Restore to `opacity: 1` when new data renders (not on a fixed timer — the opacity reduction naturally matches actual wait time). This visually connects the toggle action to the data update.
- Wrap each widget section in `<WidgetErrorBoundary>` so a single failing section doesn't crash the page.

Layout change — new header structure:
```tsx
<div className="col-span-full flex items-center justify-between sticky top-0 z-10 bg-surface-base/80 backdrop-blur-sm py-2 -mx-1 px-1">
  <WelcomeBanner variant="grid" />
  <PeriodToggle value={period} onChange={setPeriod} />
</div>
```

**Mobile**: On `sm`, `WelcomeBanner` collapses to just the greeting (no subtitle). `PeriodToggle` stays visible.

#### 3b. Enrich ProtectionZone cards with trends, drill-down, and status change indicator
**File**: `apps/web/src/components/dashboard/protection-zone.tsx`
**Changes**:
- Add props: `trendData?: number[]`, `currentMetric?: number | null`, `previousMetric?: number | null`, `checksToday?: number`, `issuesCaught?: number`, `statusChangedAt?: string | null`, `topIssues?: { title: string; severity: string }[]`
- Add `MiniSparkline` showing 7-day trend in the card body
- Add `TrendDelta` showing metric change next to status badge
- Add severity count: `{issuesCaught} issues` badge (amber if > 0)
- Add `StatusPulse` replacing the static colored dot
- **Stagger animation**: Zone cards use existing `StaggerList/StaggerItem` with 60ms delay between items for a "water flowing" reveal effect
- Add "Last check: Xm ago" with `<InfoTooltip text="Time since the most recent automated check ran for this protection zone" />`
- **Status change indicator**: If `statusChangedAt` is provided, show "Changed to {status} {relativeTime}" (e.g., "Changed to Warning 2h ago")
- **Hover drill-down**: On hover (desktop) or tap (mobile), show a tooltip/popover with `topIssues` — the top 2-3 issues inline, saving the user a navigation round-trip:
  ```
  PR Health: 2 warnings
  • Stale PR in repo-X (3 days)
  • Missing tests in repo-Y
  ```
- **Data freshness**: Show "Synced Xm ago" timestamp per card
- Primary metric display per pack type:
  - PR Health: health score (from currentMetric)
  - Cost Guard: alert count or "All clear" (NOT dollar amounts — no monetary data in DB)
  - Deploy Safety: deploy count this period

Update the loading skeleton to match new card height.

**Mobile**: Cards stack to single column. On mobile, the drill-down is triggered by a dedicated "(i)" info button within the card (NOT the card tap itself — card tap navigates to the full pack page). This prevents the modal-trap pattern where users see a preview but can't get to the full view.

#### 3c. Upgrade QuickStatsPanel with dynamic data
**File**: `apps/web/src/components/dashboard/quick-stats-panel.tsx`
**Changes**:
- Replace static "Active Rules" / "Active Packs" / "Protection Zones" with:
  1. **Checks today**: `{analytics.overview.totalExecutions}` with MiniSparkline from trend data
  2. **Issues caught**: count of failures across all packs with TrendDelta vs previous period
  3. **Success rate**: `{analytics.overview.successRate}%` with TrendDelta
  4. **Last check**: relative time with StatusPulse
- Add new props: `analytics?: DashboardAnalytics`, `loading?: boolean`
- Use Geist Mono for metric values (already available)

#### 3d. Add ProtectionHeartbeat as dedicated strip (NOT overlay)
**File**: `apps/web/src/app/(dashboard)/dashboard/page.tsx`
**Changes**:
- Add a dedicated heartbeat strip between the header and the score/stats row (NOT overlaid behind content — avoids z-index conflicts and text readability issues):
```tsx
<div className="col-span-full h-12 relative overflow-hidden rounded-lg border border-edge/50 bg-surface-secondary/50">
  <ProtectionHeartbeat events={data?.heartbeat?.events ?? []} loading={loading} />
</div>
```
- Pass heartbeat events from the unified data fetcher
- This creates a clear "monitoring is active" signal strip
- On hover, show label: "Live protection activity" with `<InfoTooltip text="Green blips = successful checks. Amber = warnings caught. Red = failures detected." />`
- Can be hidden gracefully on mobile without disrupting layout (hide with `hidden md:block`)

**Empty state**: When `events.length === 0 && loading === false` (newly activated org with zero executions), show a single static emerald flatline with subtle label: "Monitoring active. Activity will appear here." This communicates the system exists but hasn't fired yet, rather than showing an empty broken-looking container.

**Mobile**: Hidden on `sm` breakpoint. The `StatusPulse` on zone cards provides sufficient "alive" signal on mobile.

#### 3e. Enhance ProtectionScore with delta indicator and score explanation
**File**: `apps/web/src/components/dashboard/protection-score.tsx`
**Changes**:
- Add props: `previousScore?: number`
- Display `TrendDelta` next to the score percentage
- Increase visual weight: use `text-3xl` for the score number (was implied by gauge size)
- Add subtitle: "X of Y packs active" beneath the score
- Increase emerald glow intensity when score >= 80 (add `shadow-[0_0_40px_rgba(16,185,129,0.2)]`)
- **Score >= 90 personality**: gentle emerald glow animation pulse (2.5s ease-in-out infinite via CSS) making the healthy state visually satisfying
- **"How is this calculated?" expandable**: Add a collapsible section beneath the score:
  ```
  How is this calculated?
  Based on: active pack coverage (2/3 packs), rule pass rate (94%), monitoring freshness (all checks < 1hr old).
  ```
  Uses `<details>/<summary>` for accessibility. Text dynamically computed from summary data.

#### 3f. Add protection-category icons in TeamActivityFeed
**File**: `apps/web/src/components/dashboard/team-activity-feed.tsx`
**Changes**:
- Import pack-specific icons: `ShieldCheck` (PR Health), `TrendingUp` (Cost Guard), `Rocket` (Deploy Safety)
- In the event rendering, detect pack-related events by checking `event.metadata?.packId` or `event.resourceType`
- Replace the generic colored dot with a pack-specific icon for protection events
- Use the zone's accent color (success for healthy, warning for attention, danger for critical)
- Add filter chips: "PR Health", "Cost Guard", "Deploy Safety" alongside existing filters in `ActivityFilterChips`

#### 3g. Handle "all quiet" extended period state
**File**: `apps/web/src/app/(dashboard)/dashboard/page.tsx`
**Changes**:
- After the zone cards section, show the "All quiet" banner ONLY when all three conditions are met (aligned with Phase 8e three-state logic):
  1. All zones are `healthy`, AND
  2. `analytics.overview.totalExecutions > 0` for the CURRENT period, AND
  3. `failures === 0` for the current period

Do NOT show when `totalExecutions === 0` for the current period — that's the "no data this period" state (Phase 8e), which should show "No activity in the last {period}. Try a longer range." instead. This prevents the banner from flashing on/off during period switches:
  ```tsx
  <div className="col-span-full rounded-xl border border-success/20 bg-success/5 p-4 text-center">
    <ShieldCheck className="h-5 w-5 text-success mx-auto mb-2" />
    <p className="text-sm text-content-secondary">
      All quiet. {analytics.overview.totalExecutions} checks ran in the last {period}, 0 issues.
      Your codebase is well-protected.
    </p>
  </div>
  ```
- This provides visual personality beyond plain text — the success icon makes the healthy state feel like an achievement, not just absence of problems.

#### 3h. Handle unified integration failure banner
**File**: `apps/web/src/app/(dashboard)/dashboard/page.tsx`
**Changes**:
- After AttentionBanner, check integration health via `apiClient.checkIntegrationHealth('github')` (already exists)
- If GitHub is disconnected and multiple packs depend on it, show a single unified banner:
  ```
  "GitHub integration disconnected. PR Health and Deploy Safety are paused. Reconnect to resume monitoring."
  ```
- Use the existing connection-banner pattern from `components/dashboard/connection-banner.tsx`

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `protection-zone.test.tsx`: Renders sparkline, trend delta, severity count, status pulse, status change indicator, hover drill-down, data freshness
- `quick-stats-panel.test.tsx`: Renders dynamic metrics, handles loading state, InfoTooltip on jargon labels
- `protection-score.test.tsx`: Shows delta indicator, glow at >= 80, score explanation expandable, glow animation at >= 90
- `dashboard-page.test.tsx`: Unified fetcher returns all 3 data sources, WidgetErrorBoundary isolates failures, period toggle persists to localStorage/URL

### Success Criteria:

#### Automated Verification:
- [x] TypeScript compilation passes
- [x] Unit tests pass
- [x] No new ESLint warnings

#### Manual Verification:
- [x] Period toggle switches between 24h/7d/30d and data updates
- [x] Period toggle persists selection across page loads (localStorage + URL)
- [x] Opacity flash visible on data widgets when period changes
- [x] Zone cards show sparklines, trend deltas, and data freshness timestamps
- [ ] Zone card hover/tap shows top issues drill-down
- [x] Quick Stats shows live execution metrics with InfoTooltips on jargon
- [x] Heartbeat strip is visible on desktop, hidden on mobile
- [x] "All quiet" banner shows with success icon when all zones healthy
- [ ] Integration failure banner appears when GitHub disconnected
- [ ] Score explanation expandable works (details/summary)
- [x] If one widget API fails, other widgets still render (error boundary test)
- [x] Dashboard renders properly at 375px (mobile), 768px (tablet), 1280px (desktop)

---

## Phase 4: Cost Guard Dashboard Rebuild

### Overview
Transform Cost Guard from a 4-card metadata display into a full monitoring dashboard with execution trends, alert tracking, threshold visualization, and inline threshold editing. This is the #1 consumer gap.

**IMPORTANT DATA CONSTRAINT**: The `executions` table has NO monetary fields (no `amount`, `spend`, or `cost` column). Cost Guard monitors cost-related rules (e.g., "alert if Vercel spend exceeds threshold") via execution success/failure — it does NOT ingest actual billing data. All visualizations use **execution metrics** (check counts, alert counts, success rates, threshold proximity) as the data source. Dollar amounts shown are from rule configuration thresholds (e.g., "$50 threshold"), NOT from actual billing API data.

### Implementation:

#### 4a. Rewrite activated dashboard layout
**File**: `apps/web/src/app/(dashboard)/dashboard/cost-guard/page.tsx`
**Changes**: Complete rewrite of the activated state (lines 121-187). Keep the discovery/inactive state as-is. Wrap each section in `<WidgetErrorBoundary>`.

New layout (consolidated to avoid sparse feeling with minimal data):
```
Header: "Cost Guard" + subtitle + period toggle + settings IconButton (44x44pt)
Row 1: [Alert Threshold Bar with inline status sentence (8 cols)] [Alert Summary + Savings Card (4 cols)]
Row 2: [Execution Trend Chart (8 cols)] [Alert History or tabbed "Trend | Alerts" if <3 alerts (4 cols)]
Row 3: [Rule Status Cards (full width, responsive grid)]
Row 4: [Integration Status + Plan Limit Banner (full width, if applicable)]
```

**Mobile layout** (`grid-cols-1`): All sections stack vertically. Alert Threshold Bar is full width. Stat cards become 2-column grid.

**Data source transparency**: Show "Data from: Cost Guard rule checks. Last synced {Xm ago}." in the page subtitle area.

#### 4b. Add status summary (integrated into BudgetBar, not a separate banner)
**Merged into the BudgetBar component** (no separate status banner — reduces sparse vertical stretching):

The `BudgetBar`'s `statusLabel` prop carries the summary sentence:
```tsx
<BudgetBar
  current={alertsThisPeriod}
  limit={alertThreshold}
  label="Cost Alerts This Period"
  unit="alerts"
  showAmount
  statusLabel={
    percentUsed < 50 ? 'All clear — no cost alerts.' :
    percentUsed < 80 ? 'Some cost alerts detected. Review below.' :
    'Approaching your alert threshold.'
  }
/>
```

Data source: `alertsThisPeriod` = count of failed executions for Cost Guard rules this period (from `packAnalytics`). `alertThreshold` = the pack's rule config (`conditionConfig.value`). These are **execution/alert counts**, not dollar amounts. The threshold value is the configured alert trigger count.

If the user's rule is configured with a dollar threshold (e.g., "alert when Vercel spend exceeds $50"), display: "Rule threshold: $50. {alertCount} alerts triggered this period." The dollar amount comes from the RULE CONFIGURATION, not from billing data.

#### 4c. BudgetBar usage (merged with 4b above)
The BudgetBar is the primary hero element of the Cost Guard page, placed in Row 1 (8 cols on desktop, full width on mobile). Its usage is defined in 4b above. The bar visualizes alert count against configured threshold, not dollar amounts.

#### 4d. Add cost trend chart
Use Recharts `AreaChart` following the `ExecutionChartInner` pattern:
```tsx
<CostTrendChart data={packAnalytics.trend} period={period} loading={analyticsLoading} />
```

**File**: `apps/web/src/components/cost-guard/cost-trend-chart.tsx` (NEW)
- Dynamically imported (SSR: false) like ExecutionChart
- Shows execution count trend (proxy for cost check frequency)
- Success line (green) = within budget, Failure line (red) = threshold exceeded
- Custom tooltip with formatted dates and dollar amounts

#### 4e. Add alert history timeline
**File**: `apps/web/src/components/cost-guard/alert-history.tsx` (NEW)
- List of recent pack events from `packAnalytics.recentEvents`
- Each event shows: rule name, status icon, detail, relative time
- Empty state: "No alerts this period. Cost Guard is watching."
- Follow the `RecentActivity` grouping pattern

#### 4f. Add rule status cards
Show each Cost Guard rule with its current state:
```tsx
{Object.entries(COST_GUARD_RULES).map(([key, rule]) => (
  <RuleStatusCard
    key={key}
    name={rule.name}
    status={rule.status}
    lastRun={...}
    threshold={...}
    comingSoon={rule.status === 'coming_soon'}
  />
))}
```

**File**: `apps/web/src/components/cost-guard/rule-status-card.tsx` (NEW)
- Shows rule name, status badge, last execution time, threshold value
- "Coming soon" rules show dimmed with no interaction

#### 4g. Inline threshold editing with undo
In the BudgetBar area, make the threshold value clickable:
- Click → popover with `ThresholdSlider` (already exists at `components/pr-health/threshold-slider.tsx`)
- Popover shows the current value prominently: "Current threshold: 10 alerts"
- Save calls a generic rule threshold endpoint (note: `updateRuleThreshold` currently routes to `/api/pr-health/rules/...` — verify it works for Cost Guard rules during implementation. If not, add a generic `PUT /api/rules/:ruleId/threshold` endpoint)
- **Undo support**: Success toast includes "Threshold updated to 5. Previous: 10. [Undo]" with a 5-second undo window. Clicking Undo calls the same endpoint with the previous value. After 5s, the undo option disappears.
- Cancel: close popover, no change

#### 4h. "Waiting for data" state — comprehensive onboarding-within-onboarding
Between activation and first execution data:
```tsx
if (packAnalytics && packAnalytics.totalExecutions === 0) {
  return (
    <WaitingForDataState
      packName="Cost Guard"
      integrationStatus={integrationHealth}
      expectedTimeline="Cost Guard checks run on each push or on a schedule. First data typically arrives within a few minutes of your next code push."
      manualTestAction={() => apiClient.triggerManualExecution(packId)}
      settingsLink="/dashboard/cost-guard/settings"
      notifyOnData={true}
    />
  );
}
```

**File**: `apps/web/src/components/dashboard/waiting-for-data.tsx` (NEW)
- Shared component for all three packs
- **Integration health verification**: Shows "GitHub connected (verified 2m ago) ✓" or "GitHub disconnected — reconnect to get data" with link to integrations page. Uses existing `apiClient.checkIntegrationHealth()`.
- **Expected timeline**: Clear, specific text per pack (not vague "a few minutes after your next billing cycle update")
- **Progress checklist**: Visual steps showing what's done and what's pending:
  ```
  ✓ Pack activated
  ✓ Integration connected (GitHub, verified 2m ago)
  ○ Waiting for first check to run...
  ○ Data processed and displayed
  ```
- **Manual test button**: "Run a test check now" button that triggers `apiClient.triggerManualExecution(packId)` for immediate feedback. Shows loading state while executing, then success/failure result. **On failure**: show the failure reason (from execution result `detail` field), a specific suggested action ("Check that your GitHub integration has the correct repository permissions" or "Verify your rule configuration includes valid repositories"), and a "Try again" button (not terminal). Rate-limit: disable button for 30s after each click with countdown "Run again in {N}s".

**New endpoint specification for `triggerManualExecution`**:
```
POST /api/packs/:packId/test-execution
```
**File**: `apps/api/src/modules/packs/packs.controller.ts`
**Implementation**: Runs one execution of the first active rule in the pack. Returns:
```typescript
interface TestExecutionResult {
  executionId: string;
  status: 'success' | 'failure' | 'skipped' | 'timeout';
  detail: string;          // human-readable result description
  durationMs: number;
  suggestedAction?: string; // only present on failure
}
```
Uses existing `executionService.execute()` with `mode: 'manual'`. Rate-limited to 1 request per 30 seconds per org/pack combination (429 if exceeded).

**File**: `apps/web/src/lib/api-client.ts`
**Changes**: Add method:
```typescript
triggerManualExecution(packId: string): Promise<TestExecutionResult> {
  return this.request<TestExecutionResult>(`/packs/${packId}/test-execution`, { method: 'POST' });
}
```
- **Email notification toggle**: "Notify me when data arrives" checkbox that stores preference via notification preferences API. On toggle, show inline confirmation: "We'll email you at {user@email.com} when first data arrives." (shows the specific email for transparency)
- **Preview of what's coming**: A dimmed/ghosted version of the full dashboard layout with clearly placeholder values ("---" or "..." NOT realistic numbers) and a visible overlay: "Preview of your dashboard. Real data will appear here." Visual treatment: `opacity-30 blur-[1px] pointer-events-none` with an overlaid label card. This ensures users never confuse the preview with real data.
- Shows animated StatusPulse + message + suggestion CTA
- Spinner animation with "Monitoring..." text

#### 4i. "Alerts caught" card (replaces misleading "Savings estimate")
**Only shown when `alertCount >= 10`** (insufficient data below this threshold to be credible).

When shown, display the transparent calculation:
```tsx
<div className="rounded-xl border border-success/20 bg-success/5 p-5">
  <p className="text-2xs font-medium uppercase tracking-wider text-success mb-2">
    Alerts Caught <InfoTooltip text="Number of cost-related issues detected by your active rules" />
  </p>
  <p className="text-2xl font-mono font-semibold text-content-primary">
    {alertCount}
  </p>
  <p className="text-xs text-content-tertiary mt-1">
    {alertCount} alerts × est. {minutesSavedPerAlert}min saved = ~{totalMinutes} min saved
  </p>
  {showSavingsEstimate && (
    <p className="text-xs text-content-tertiary">
      At <button className="text-accent underline" onClick={openSavingsSettings}>${hourlyRate}/hr</button>, that's ~${estimatedSavings}
    </p>
  )}
</div>
```

Changes from original:
- **Only shown after 10+ alerts** — below that, just show alert count in the stat cards without a savings claim
- **Transparent formula**: Shows "X alerts × Ymin saved = Z min saved" so user can verify
- **Configurable hourly rate**: The "$50/hr" default is editable via a link to settings. Stored in org preferences.
- **Opt-in savings estimate**: Dollar savings are a secondary line, not the headline. Alert count is the primary metric.

#### 4j. Reframe "Coming Soon" as "Roadmap" in discovery state
**File**: `apps/web/src/app/(dashboard)/dashboard/cost-guard/page.tsx`
**Changes**: In the inactive/discovery view, filter out rules with `status === 'coming_soon'` from the main list. Show them in a collapsed "Roadmap" section at the bottom:
- Count badge: "Roadmap (3 upcoming rules)"
- Brief timeline hints per rule: "Q3 2026" or "Coming soon"
- "Notify me when available" button per rule (stores preference in notification settings)
- Section is expanded by default on first visit, then remembers collapsed state in localStorage
- Framing: "Planned additions" not "Coming Soon" — intentional, not apologetic

#### 4k. Plan-limit awareness (check BEFORE activation, not just after)
**In the activated state** — if the user's plan limits affect Cost Guard coverage:
```tsx
{billingStatus?.usage?.rules.used >= billingStatus?.usage?.rules.limit && (
  <UpgradeBanner
    message="You've reached your rule limit. Some Cost Guard checks may be paused."
    ctaText="Upgrade plan"
  />
)}
```

**In the discovery/inactive state** — check limits BEFORE activation:
```tsx
{billingStatus?.usage?.rules.remaining < pack.requiredRules && (
  <div className="rounded-lg border border-warning/20 bg-warning/5 px-4 py-3">
    <p className="text-sm text-content-secondary">
      This pack requires {pack.requiredRules} rules. You have {billingStatus.usage.rules.remaining} remaining on the {billingStatus.usage.plan} plan.
    </p>
    <button className="text-xs text-accent mt-1">Upgrade to activate</button>
  </div>
)}
```
This prevents the worst consumer experience: activating something and immediately being told it's paused.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `cost-trend-chart.test.tsx`: Renders with data, handles empty, shows correct colors
- `alert-history.test.tsx`: Renders events, shows empty state, groups by time
- `rule-status-card.test.tsx`: Shows status badge, handles coming-soon
- `waiting-for-data.test.tsx`: Renders message and CTA

### Success Criteria:

#### Automated Verification:
- [x] TypeScript compilation passes
- [x] Unit tests pass
- [x] Cost Guard page renders without errors in all states

#### Manual Verification:
- [x] Budget bar shows correct fill and color zones
- [x] Cost trend chart displays execution data
- [ ] Inline threshold editing works (click → slider → save → toast)
- [x] Alert history shows recent events with correct status icons
- [x] "Waiting for data" state shows for newly activated packs
- [x] Coming-soon rules moved to roadmap section
- [ ] Plan limit banner appears when limits reached

---

## Phase 5: Deploy Safety Dashboard Rebuild

### Overview
Transform Deploy Safety from a 3-card metadata display into a monitoring dashboard with deploy timeline, risk heatmap, safety check results, and the signature "Safe to Deploy" banner. This is the #2 consumer gap.

### Implementation:

#### 5a. Rewrite activated dashboard layout
**File**: `apps/web/src/app/(dashboard)/dashboard/deploy-safety/page.tsx`
**Changes**: Complete rewrite of the activated state (lines 121-161). Keep discovery state as-is. Wrap each section in `<WidgetErrorBoundary>`.

New layout structure:
```
Header: "Deploy Safety" + subtitle + period toggle + settings IconButton (44x44pt)
Safe to Deploy Banner: [full width — HERO element, visually distinct from all other banners]
Row 1: [Stat Cards — 2 cols on mobile, 4 cols on lg: Deploys This Period, Success Rate, Avg Risk, Last Deploy]
Row 2: [Deploy Timeline (grid-cols-1 lg:grid-cols-[8fr_4fr]) (8 cols)] [Risk Heatmap (4 cols)]
Row 3: [Safety Check Results (8 cols)] [Rule Status Cards (4 cols)]
Row 4: [Configure Work Hours & Freeze Windows link + Integration Status (full width)]
```

**Mobile layout** (`grid-cols-1`): All sections stack vertically. Stat cards become 2-column grid. Risk heatmap shows summary list (not 168-cell grid).

**Data source transparency**: Show "Data from: Deploy Safety rule checks via GitHub webhooks. Last synced {Xm ago}."

#### 5b. "Safe to Deploy" banner — the HERO feature (server-side computation)
**File**: `apps/web/src/components/deploy-safety/safe-to-deploy.tsx` (NEW)

The single highest-value feature. A clear, prominent banner answering "Is it safe to deploy right now?"

```
Props:
  safetyStatus: 'safe' | 'caution' | 'warning'
  reasons: string[]        // e.g., ["Friday evening (org timezone: US/Eastern)", "2 failed checks in last hour"]
  lastDeployAt: string | null
  lastDeployStatus: string | null
  timezone: string         // org timezone for display
  actions: SafetyAction[]  // actionable next steps
```

```
interface SafetyAction {
  label: string            // e.g., "Deploy anyway (record reason)", "Set a reminder for Monday 9am"
  onClick: () => void
  variant: 'primary' | 'secondary'
}
```

States — each visually DISTINCT from utility banners (hero treatment, not bordered-div):
- **safe** (green):
  ```tsx
  <div className="relative overflow-hidden rounded-2xl border border-success/30 bg-gradient-to-r from-success/5 to-transparent p-6">
    <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_left,rgba(16,185,129,0.08),transparent)]" />
    <div className="relative flex items-center gap-4">
      <div className="h-12 w-12 rounded-full bg-success/10 flex items-center justify-center">
        <ShieldCheck className="h-6 w-6 text-success" />
      </div>
      <div>
        <p className="text-lg font-semibold text-content-primary">Safe to deploy</p>
        <p className="text-sm text-content-secondary">All checks passing. Verified {relativeTime}. Last deploy: 2h ago, successful.</p>
      </div>
    </div>
  </div>
  ```
- **caution** (amber): Same hero structure with amber gradients, `AlertTriangle` icon, `rounded-2xl p-6`
- **warning** (red): Same hero structure with red gradients, `XCircle` icon, `rounded-2xl p-6`

Key visual distinctions from utility banners:
- `rounded-2xl` (not `rounded-xl`) — larger radius = hero status
- `p-6` (not `p-4`) — more breathing room
- Radial gradient background (depth, not flat)
- Icon in circular badge (visual weight, not inline)
- `text-lg font-semibold` primary message (larger than any other banner)
- NO left-border accent (that's the utility banner pattern)

**Actionable CTAs on every state** (each with fully specified downstream flow):
- **safe**: Confirmation message only — no action button needed (the answer IS the action)
- **caution**: 
  - "Deploy anyway (record reason)" button → opens inline form (NOT modal — stays in context):
    1. Text input: "Why are you deploying now?" (1-2 sentences, required)
    2. "Confirm" button + "Cancel" link
    3. On confirm: stores reason in the execution/event log via `POST /api/analytics/deploy-override` with `{ reason: string, timezone: string, safetyStatus: string }`. Reason appears in the deploy timeline for audit.
    4. Banner updates to: "Override recorded. Deploy logged with reason." and returns to default state after 5 minutes.
  - "Set a reminder" button → opens inline time picker:
    1. Default to next business day 9am (computed from org business hours)
    2. "Confirm" button
    3. Reminder delivered via the user's configured notification channel (from Phase 7b notification preferences). If no channel configured, show: "Enable email or Slack notifications in Settings to receive reminders outside the dashboard." with link.
    4. Confirmation: "Reminder set for Monday 9am. You'll be notified via {channel}."
    5. On the dashboard home, show "Scheduled reminder: Deploy check Mon 9am" indicator
- **warning**: "View failing checks" button (scrolls to safety checks section) + "Notify me when clear" button (one-click subscribe to status-change notification via Phase 7b preferences)

**"Why?" link**: Shows the factors contributing to the status:
```
Based on: Monday 10am US/Eastern (within work hours), 0 failures in last 2h, no freeze active.
```

**CRITICAL: Server-side computation** (NOT client-side):
The safety status is computed by the API, not the browser. Client-side `new Date()` uses the browser's timezone, which could differ from the org's configured timezone. A developer in UTC+0 viewing at 3pm local time would get "safe" even if the org operates in US/Eastern where it's 11pm.

Add new API endpoint:
```
GET /api/analytics/deploy-safety-status
```

**File**: `apps/api/src/modules/analytics/analytics.controller.ts`
Response:
```typescript
interface DeploySafetyStatus {
  status: 'safe' | 'caution' | 'warning';
  reasons: string[];
  timezone: string;         // org's configured timezone
  businessHoursActive: boolean;
  freezeActive: boolean;
  recentFailureCount: number;
  lastDeployAt: string | null;
  lastDeployStatus: string | null;
}
```

Implementation: Uses existing `getBusinessHoursStatus()`, `getFreezeStatus()`, and recent execution data. All time comparisons use the org's `timezone` setting from the org profile. The client receives the computed status and displays it — no client-side time logic.

**Error resilience**: If any sub-query fails (business hours, freeze status, recent failures), the endpoint MUST still return a valid `DeploySafetyStatus` shape:
- Return `status: 'caution'` with `reasons: ["Unable to verify all safety conditions. Some checks unavailable."]`
- Include `degraded: true` flag so the frontend shows a subtle "Some checks unavailable" indicator
- **Never return a 500** — always return a valid response. The user should never see a broken Safety banner.

**Polling**: The Deploy Safety page uses a unified fetcher (same `usePoll` + `Promise.all` pattern as Phase 3a) with 60s polling. Safety status endpoint included in the unified fetch.

#### 5c. Add deploy stat cards with trends
Four stat cards using the existing `StatCard` pattern from PR Health:

1. **Deploys This Period**: count from `packAnalytics.totalExecutions` + `TrendDelta`
2. **Success Rate**: percentage + `TrendDelta` vs previous period
3. **Avg Risk Level**: computed from execution data + color indicator
4. **Last Deploy**: relative time + status badge + `StatusPulse`

Each card includes a `MiniSparkline` showing 7-day trend.

#### 5d. Deploy timeline component usage
Use `DeployTimeline` from Phase 1:
```tsx
<DeployTimeline
  events={packAnalytics.recentEvents.map(e => ({
    id: e.id,
    ruleId: e.ruleId,
    ruleName: e.ruleName,
    status: e.status === 'success' ? 'success' : e.status === 'failure' ? 'failure' : 'warning',
    triggeredAt: e.triggeredAt,
    detail: e.detail,
    riskLevel: computeRiskLevel(e),
    riskReason: computeRiskReason(e),
  }))}
  loading={analyticsLoading}
/>
```

#### 5e. Risk heatmap component usage
Use `RiskHeatmap` from Phase 1:
- Data source: Aggregate execution timestamps into day/hour buckets
- Compute risk level based on: time of day (after hours = medium), day of week (Friday PM = high), execution status

Client-side computation from `packAnalytics.trend` and `packAnalytics.recentEvents`.

#### 5f. Safety check results
**File**: `apps/web/src/components/deploy-safety/safety-checks.tsx` (NEW)

Shows which safety checks passed/failed on the most recent deploy:
```
Props:
  checks: SafetyCheck[]
  loading?: boolean
```

```
interface SafetyCheck {
  name: string             // e.g., "Deploy Notification Sent"
  status: 'passed' | 'failed' | 'skipped'
  detail: string
  ruleId: string
}
```

Visual: Checklist with green checkmarks / red X marks. Each item clickable to expand details.

#### 5g. Rule status cards (same pattern as Cost Guard)
Show each Deploy Safety rule with status, last execution, coming-soon dimming.

#### 5h. "Waiting for data" state
Same `WaitingForDataState` component from Phase 4 with Deploy Safety-specific content:
```tsx
<WaitingForDataState
  packName="Deploy Safety"
  integrationStatus={integrationHealth}
  expectedTimeline="Deploy Safety monitors pushes to your main branch via GitHub webhooks. First data arrives after your next push to main."
  manualTestAction={() => apiClient.triggerManualExecution(packId)}
  settingsLink="/integrations"
  notifyOnData={true}
/>
```
Includes all the same consumer-friendly features: integration health verification, progress checklist, manual test button, email notification, and ghosted preview of the full dashboard layout.

#### 5i. Reframe "Coming Soon" as "Roadmap" in discovery view
Same pattern as Cost Guard Phase 4j — move coming-soon rules to a collapsed "Roadmap" section with count badge, timeline hints, and "Notify me when available" buttons.

#### 5j. Deploy frequency sparkline in stat row
Add a `MiniSparkline` beneath the "Deploys This Period" stat card showing daily deploy frequency.

#### 5k. Friday/weekend deploy detection + freeze window discoverability
The SafeToDeployBanner uses the server-side computed status (Phase 5b) which already accounts for:
- Friday after 4pm (org timezone): "Caution: Friday evening deploy"
- Saturday/Sunday: "Weekend deploy detected"
- During freeze window: "Deploy freeze active until {endTime}"

All time computations use the org's configured timezone (from existing `getTimezone()` API). The banner displays the timezone being used: "Based on your org time ({timezone})."

**Freeze window / business hours discoverability**: In Row 4 of the layout, add a prominent link:
```tsx
<div className="rounded-lg border border-edge bg-surface-secondary p-3 flex items-center justify-between">
  <div>
    <p className="text-sm text-content-primary">Work Hours & Freeze Windows</p>
    <p className="text-xs text-content-tertiary">
      {businessHoursActive ? 'Currently within work hours' : 'Outside work hours'}.
      {freezeActive ? ` Freeze active until ${freezeEndTime}.` : ' No freeze active.'}
    </p>
  </div>
  <Link href="/dashboard/schedules" className="text-xs text-accent">Configure</Link>
</div>
```

This links to the existing freeze windows / business hours configuration (APIs already exist: `getFreezeWindows()`, `getBusinessHours()`, `upsertBusinessHours()`, etc.). The consumer review flagged that these settings weren't discoverable from the Deploy Safety page — this makes them prominent.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `safe-to-deploy.test.tsx`: Renders correct status banner for all 3 states, shows reasons, shows timezone, hero styling distinct from utility banners, action buttons present per state, "Why?" link shows factors
- `safety-checks.test.tsx`: Renders checklist, handles all check statuses, keyboard accessible
- `deploy-safety-status.spec.ts` (API): Returns correct status based on business hours, freeze windows, recent failures — all using org timezone (not server local time)

### Success Criteria:

#### Automated Verification:
- [x] TypeScript compilation passes
- [x] Unit tests pass
- [x] Deploy Safety page renders without errors in all states
- [x] Deploy safety status API returns correct status using org timezone

#### Manual Verification:
- [x] "Safe to Deploy" banner is visually DISTINCT from utility banners (hero treatment)
- [x] Banner shows correct status based on server-computed conditions
- [ ] Action buttons work (Deploy anyway, Set reminder, View failing checks)
- [x] "Why?" link shows contributing factors with timezone
- [x] Deploy timeline shows recent events with risk indicators
- [x] Risk heatmap shows summary sentence above grid, mobile shows list view
- [x] Stat cards show trends with sparklines
- [x] "Waiting for data" state shows integration verification + progress checklist + manual test
- [x] Freeze window / business hours settings link is visible and navigates correctly
- [x] Page renders properly at 375px, 768px, 1280px

---

## Phase 6: PR Health Page Enhancements

### Overview
PR Health is already the most complete page. Enhance it with trend context on stat cards, historical sparkline data, and better empty/loading states.

### Implementation:

#### 6a. Add trend deltas to stat cards
**File**: `apps/web/src/app/(dashboard)/dashboard/pr-health/page.tsx`
**Changes**: Update the stat cards section (lines 282-298):

```tsx
<StatCard
  label="Open PRs"
  value={healthScore.totalPrs}
  delta={previousScore ? healthScore.totalPrs - previousScore.totalPrs : undefined}
  inverted  // fewer PRs is better
/>
<StatCard
  label="Issues"
  value={healthScore.issues}
  delta={previousScore ? healthScore.issues - previousScore.issues : undefined}
  inverted
/>
<StatCard
  label="Avg Age"
  value={avgAge}
  delta={previousAvgAge ? avgAge - previousAvgAge : undefined}
  inverted
  unit="d"
/>
```

Update `StatCard` component to accept `delta`, `inverted`, and `unit` props. Add `TrendDelta` display beneath the value.

#### 6b. Add period toggle to PR Health header
Add `PeriodToggle` next to the refresh/settings buttons. Use it to fetch `packAnalytics` for PR Health pack.

#### 6c. Enrich health sparkline with historical data
**File**: `apps/web/src/app/(dashboard)/dashboard/pr-health/page.tsx`
**Changes**: Currently `HealthSparkline` receives only `[healthScore.score]` (single point). Instead, derive a 7-day score history from `packAnalytics.trend`:
```tsx
const scoreHistory = packAnalytics?.trend.map(point =>
  point.total > 0 ? Math.round((point.success / point.total) * 100) : null
).filter(Boolean) ?? [healthScore.score];
```

#### 6d. Add "compared to last period" context
Beneath the health gauge:
```tsx
{previousScore && (
  <p className="text-xs text-content-tertiary mt-1">
    <TrendDelta current={healthScore.score} previous={previousScore.score} />
    {' '}from last {period}
  </p>
)}
```

#### 6e. Cross-repo comparison hint (with guidance for single-repo users)
If user has multiple repos connected (detected via `apiClient.getGitHubRepos()`), show:
```tsx
<p className="text-xs text-content-tertiary">
  Monitoring {currentRepo}. <button className="text-accent">Switch repo</button> to compare health across projects.
</p>
```

**If user has only 1 repo**, show a CTA to help them unlock the feature:
```tsx
<p className="text-xs text-content-tertiary">
  Monitoring {currentRepo}. <Link href="/integrations" className="text-accent">Connect another repo</Link> to compare health across projects.
</p>
```

This uses the existing `RepoSwitcher` component for multi-repo users and provides a discovery path for single-repo users.

#### 6f. Actionable CTAs on PR Health warnings
When stale PRs, large PRs, or other issues are detected, each alert card includes an action button:
- Stale PRs: "View on GitHub" link (external, opens PR in new tab)
- Large PRs: "View on GitHub" link
- Missing tests: "View on GitHub" link
- Each alert item includes the repo + PR number for context

This addresses the consumer review finding that problems are shown without solutions.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `stat-card.test.tsx`: Renders delta, handles inverted logic, handles undefined delta

### Success Criteria:

#### Automated Verification:
- [x] TypeScript compilation passes
- [x] Unit tests pass

#### Manual Verification:
- [x] Stat cards show "+2 this week" / "-1 this week" deltas
- [x] Health sparkline shows multi-day trend (not single point)
- [x] Period toggle changes data range
- [x] Cross-repo hint appears when multiple repos available

---

## Phase 7: Protection Pulse & Notification Preferences

### Overview
Add the daily summary digest (Protection Pulse) and per-pack notification preference controls.

### Implementation:

#### 7a. Protection Pulse — daily summary section
**File**: `apps/web/src/components/dashboard/protection-pulse.tsx` (NEW)

A collapsible summary card on the dashboard home, below the zone cards:
```
Props:
  analytics: DashboardAnalytics
  zones: DashboardSummary['zones']
  period: string
```

Content:
```
Today: 24 checks ran across 3 packs. 2 warnings in PR Health (stale PRs detected).
Cost Guard is quiet. Deploy Safety caught a late Friday push.
```

Logic: Generate natural language from analytics data using explicit template patterns:
- **Zero activity**: Don't show the pulse (or show "All quiet today. No activity yet.")
- **Single notable event**: "{PackName} caught a {event description} on {project}. All other packs are clear."
- **Multiple events**: "{Count} checks across {N} packs. {Most notable event}. {Second notable if severity >= warning}."
- **All healthy with activity**: "All clear. {Count} checks ran today across {N} packs, 0 issues."
- **Max 3 sentences. Never more.** If nothing notable (0 warnings, 0 failures), collapse to single line.
- Template selection priority: failures > warnings > notable events (Friday deploy, threshold approach) > healthy summary
- Avoid robotic phrasing: use varied openers ("Today:", "This morning:", "Over the last 24h:") based on time-of-day

Visual: Bordered card with a subtle emerald left accent. Collapsible via chevron. Remembers collapsed state in localStorage.

#### 7b. Notification preferences per pack
**File**: `apps/web/src/components/dashboard/notification-preferences.tsx` (NEW)

Accessible from each pack's settings page (add a new section):

```
Props:
  packId: string
  currentPreferences: NotificationPrefs
  onSave: (prefs: NotificationPrefs) => void
```

```
interface NotificationPrefs {
  slackEnabled: boolean
  slackChannel: string
  emailEnabled: boolean
  emailRecipients: string[]
  dashboardOnly: boolean
  threshold: 'all' | 'warnings' | 'critical'  // minimum severity to notify
}
```

UI: Toggle rows for each channel (Slack, Email, Dashboard only) with a severity dropdown. Same card layout as the rule config cards in settings pages.

**Note**: This requires a new API endpoint and a dedicated column (NOT piggy-backing on `approvalSettings`).

**File**: `apps/api/src/modules/packs/packs.controller.ts`
```
GET /api/packs/:packId/notification-preferences
PUT /api/packs/:packId/notification-preferences
```

Storage: Add a dedicated `notification_preferences` JSONB column to the `organizations` table. This avoids coupling with the unrelated `approvalSettings` column (which could have schema validation elsewhere).

**File**: `packages/db/src/schema/organizations.ts`
**Changes**: Add column:
```typescript
notificationPreferences: jsonb('notification_preferences').$type<Record<string, NotificationPrefs>>().default({})
```

**Migration required**: Generate via `drizzle-kit generate` → apply via `db:migrate`. This is a simple additive column with a default value — no data migration needed.

**Channel connection status handling**: Each notification channel toggle shows its integration status:
- **Slack connected**: Toggle enabled, shows channel name
- **Slack disconnected**: Toggle disabled, shows "Connect Slack" CTA linking to `/integrations`
- **Slack connected but broken** (token expired): Shows "Reconnect Slack" with warning icon
- **Email**: Always available (no external integration needed)
- **Dashboard only**: Always available

Save confirmation: Toast notification "Notification preferences saved" on successful PUT.

#### 7c. Add notification preferences to each pack settings page
**Files**:
- `apps/web/src/app/(dashboard)/dashboard/pr-health/settings/page.tsx`
- `apps/web/src/app/(dashboard)/dashboard/cost-guard/settings/page.tsx`
- `apps/web/src/app/(dashboard)/dashboard/deploy-safety/settings/page.tsx`

Add a "Notifications" section above the "Deactivate" danger zone in each settings page, using the shared `NotificationPreferences` component.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `protection-pulse.test.tsx`: Generates correct summary text, handles zero events, handles single pack
- `notification-preferences.test.tsx`: Renders toggles, calls onSave with correct shape

### Success Criteria:

#### Automated Verification:
- [x] TypeScript compilation passes
- [x] Unit tests pass
- [x] API endpoint tests pass

#### Manual Verification:
- [x] Protection Pulse shows accurate daily summary
- [x] Notification preferences save and persist across page loads
- [x] Each pack settings page shows notification section
- [x] Toggle changes are reflected immediately

---

## Phase 8: Exportable Report & Cross-Pack Features

### Overview
Add the ability to export/share a protection report, cross-repo PR comparison, and final polish on edge cases.

### Implementation:

#### 8a. Exportable protection report (consumer-friendly, NOT auto-print)
**File**: `apps/web/src/components/dashboard/protection-report.tsx` (NEW)

Button on dashboard home (next to period toggle): "Export Report"

Click → opens a dropdown with three options (priority order):
1. **"Copy summary to clipboard"** (primary action) — plain text formatted for Slack/email
2. **"Download report"** — opens `/dashboard/report` in new tab with print-friendly CSS. User clicks a visible "Print / Save as PDF" button (NOT auto-triggered `window.print()`)
3. **"Share as image"** — generates a styled SVG/PNG card (see 8b)

```
Props:
  summary: DashboardSummary
  analytics: DashboardAnalytics
```

Report contents:
- Organization name + date range
- Overall protection score + trend
- Per-pack status summary (score, metrics, trend)
- Top findings/alerts from each pack
- Activity summary (total checks, success rate)

**File**: `apps/web/src/app/(dashboard)/dashboard/report/page.tsx` (NEW)
- **Client component** (needs interactivity for the Print button and data fetching)
- Print-friendly CSS (`@media print` styles)
- Explicit "Print / Save as PDF" button in the header (no auto-triggering `window.print()` — that's disruptive and may not work on company-locked laptops)
- Also shows a "Copy as text" button for users who prefer plain text

#### 8b. "Share status" quick action + styled card
**Copy summary**: Add a "Copy summary" button in the dashboard header:
```tsx
const summary = `TinyOps Protection Report — ${new Date().toLocaleDateString()}
Score: ${data.protectionScore}/100
PR Health: ${prZone.healthStatus} (${prZone.ruleCount} rules)
Cost Guard: ${costZone.healthStatus} (${costZone.ruleCount} rules)
Deploy Safety: ${deployZone.healthStatus} (${deployZone.ruleCount} rules)
Checks today: ${analytics.overview.totalExecutions}
Success rate: ${analytics.overview.successRate}%`;
```
Copy to clipboard with toast confirmation.

**Styled status card**: Generate a styled SVG card (using the brand's emerald/dark color palette and the score gauge visual) that looks good when pasted into Slack/Teams. Render client-side as an SVG, then convert to PNG blob for clipboard. This is more shareable than raw text and feels premium.

#### 8c. Cross-repo PR comparison
**File**: `apps/web/src/components/pr-health/cross-repo-comparison.tsx` (NEW)

Accessible from PR Health page via a "Compare repos" button (only shown if user has 2+ repos):

```
Props:
  currentRepo: string
  currentScore: number
  onClose: () => void
```

Implementation:
- Fetch GitHub repos via `apiClient.getGitHubRepos()`
- For the top 5 repos by update time, show a comparison card:
  ```
  repo/name    Score: 82  ▲ +5  [Switch to this repo]
  repo/other   Score: 71  ▼ -3  [Switch to this repo]
  ```
- "Switch" uses the existing `RepoSwitcher` flow

**Note**: This requires fetching PR health scores for multiple repos. Currently the score endpoint takes a single repo. We'll add a batch endpoint:

**File**: `apps/api/src/modules/pr-health/pr-health.controller.ts`
```
GET /api/pr-health/scores?repos=owner/repo1,owner/repo2
```

Returns array of `{ repo: string; score: number | null; scannedAt: string | null }`. Returns `null` score for repos not yet scanned.

**LIMIT**: Maximum 5 repos in a single request. If the query parameter contains more than 5, return 400 with error message "Maximum 5 repos per request." This prevents unbounded GitHub API calls for users with many repos. The frontend selects the 5 most recently updated repos.

#### 8d. Free plan limit awareness on pack pages (check BEFORE activation too)
Add a shared component for plan-limit context:
**File**: `apps/web/src/components/dashboard/plan-limit-banner.tsx` (NEW)

```
Props:
  usage: UsageSummary
  packId: string
  context: 'activated' | 'discovery'   // different messaging per context
```

**In activated state** — shows when rules or executions are near the limit:
```tsx
{usage.rules.used >= usage.rules.limit * 0.8 && (
  <div className="rounded-lg border border-warning/20 bg-warning/5 px-4 py-3">
    <p className="text-sm text-content-secondary">
      You're using {usage.rules.used} of {usage.rules.limit} rules on the {usage.plan} plan.
      Some checks may be limited.
    </p>
    <button className="text-xs text-accent mt-1">Upgrade plan</button>
  </div>
)}
```

**In discovery/inactive state** — check limits BEFORE activation (also defined in Phase 4k):
```tsx
{usage.rules.remaining < pack.requiredRules && (
  <div className="rounded-lg border border-warning/20 bg-warning/5 px-4 py-3">
    <p className="text-sm text-content-secondary">
      This pack requires {pack.requiredRules} rules. You have {usage.rules.remaining} remaining on the {usage.plan} plan.
    </p>
    <button className="text-xs text-accent mt-1">Upgrade to activate</button>
  </div>
)}
```

Add to all three pack pages in both activated and discovery states.

#### 8e-extra-feedback. "Report an issue" feedback link on every pack page
Add a subtle "Something wrong? Report an issue" link in the footer of each pack page (PR Health, Cost Guard, Deploy Safety). Links to GitHub issue template or support email. This closes the trust loop — users encountering confusion have an obvious way to report it.

#### 8e-extra-roadmap-notify. Roadmap "Notify me when available" delivery
When a user clicks "Notify me when available" on a roadmap rule, show confirmation: "We'll email you at {email} when this rule is available." Store as a feature-flag subscription in notification preferences (keyed by rule ID). On feature launch, query subscriptions and send email notification.

#### 8e-extra-keyboard. Register keyboard shortcuts for pack navigation
Register CMD+K command palette commands for quick pack access:
- "Is it safe to deploy?" → navigates to Deploy Safety with Safe to Deploy banner focused
- "Cost Guard status" → navigates to Cost Guard
- "PR health score" → navigates to PR Health
- "Export protection report" → triggers report export

Uses the existing command palette infrastructure.

#### 8e. "No data yet" vs "All clear" vs "No data this period" text clarity
Update all pack pages to distinguish between THREE states:
- **No data ever** (`totalExecutions === 0` across ALL periods): Show `WaitingForDataState` component (Phase 4h/5h) with full onboarding experience
- **No data this period** (`totalExecutions > 0` for all-time but `0` for selected period): "No activity in the last {period}. Try selecting a longer time range." with a suggestion to switch period.
- **All clear** (`totalExecutions > 0 && failures === 0`): "No alerts. All checks passing." with success icon (ShieldCheck)

Pattern: Check `packAnalytics.totalExecutions === 0` vs `packAnalytics.totalExecutions > 0 && failures === 0` vs `totalExecutionsAllTime > 0 && periodExecutions === 0`.

#### 8f. Touch target size audit
Ensure all icon-only buttons (settings gear, refresh, notification bell) meet 44x44pt minimum:
- Current: `h-3.5 w-3.5` icons in `size="sm"` buttons (h-8 = 32px — below minimum)
- Fix: Increase to `size="md"` or add padding to ensure 44x44 tap target
- Files: PR Health, Cost Guard, Deploy Safety headers, ProtectionZone settings button

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `protection-report.test.tsx`: Renders all sections, handles missing data
- `plan-limit-banner.test.tsx`: Shows at 80% threshold, hidden below threshold
- `cross-repo-comparison.test.tsx`: Renders repo list, handles single repo

### Success Criteria:

#### Automated Verification:
- [x] TypeScript compilation passes
- [x] Unit tests pass
- [x] All pages render without errors

#### Manual Verification:
- [x] Export report opens print-friendly page
- [x] "Copy summary" copies formatted text to clipboard
- [ ] Cross-repo comparison shows scores for multiple repos
- [x] Plan limit banners appear at 80% usage
- [x] "No data yet" vs "All clear" text is correct in each context
- [x] All icon buttons have 44x44pt touch targets on mobile

---

## Testing Strategy

Tests are **not** optional or a trailing follow-up. The preferred approach is **TDD**:
- Write tests alongside or before implementation, not after
- Each phase above includes its own test specifications
- A phase is not complete until its tests are written and passing
- Use the `manage-tests` skill (planning mode) when specifying tests for each phase

### Test Coverage Priorities:
1. **Visualization components** (Phase 1): Render tests for all props combinations
2. **API endpoints** (Phase 2): Response shape validation, edge cases (empty data, single pack)
3. **Page-level integration** (Phases 3-8): Loading → data → empty state transitions

---

## Performance Considerations

- **Unified fetcher**: Dashboard home uses a single `usePoll` with `Promise.all` for 3 endpoints (summary, analytics, heartbeat) — avoids waterfall re-renders from independent polls
- **Batched SQL queries**: Phase 0a replaces N+1 per-pack queries with 2-3 batched queries regardless of pack count
- **Dynamic imports**: All Recharts components use `next/dynamic` with SSR disabled (existing pattern)
- **Heartbeat animation**: Uses GSAP with `will-change: transform` for GPU-accelerated animation. Fallback to static dot under reduced motion. Polls at 60s (not 30s — it's ambient decoration, not critical data)
- **MiniSparkline**: Pure SVG (no Recharts) to avoid overhead when rendered 3x in zone cards
- **Period toggle**: Debounce API call by 300ms to avoid double-firing on rapid clicks
- **Pack analytics caching**: API should cache pack analytics for 30s to avoid re-computing on every period switch
- **RiskHeatmap**: Uses `content-visibility: auto` for below-fold rendering performance on desktop
- **Mobile performance**: Heatmap renders summary list (not 168-cell grid) on mobile. Heartbeat strip hidden on mobile. Reduced animations under `prefers-reduced-motion`.

---

## Migration Notes

- **One database migration required**: Add `notification_preferences` JSONB column to `organizations` table (Phase 7b). Generated via `drizzle-kit generate`, applied via `db:migrate`. Additive column with default `{}` — no data migration needed.
- **No new tables**: All data comes from existing `executions`, `rules`, and `findings` tables
- **API backwards compatibility**: New fields added to `DashboardSummary` zones are optional — existing consumers continue to work
- **New API endpoints**: All new endpoints (`/pack/:packId`, `/heartbeat`, `/pack/:packId/notification-preferences`, `/pr-health/scores`, `/analytics/deploy-safety-status`) are additive
- **Bugfix impact**: Phase 0 fixes to `getDashboardSummary` will change health status values for existing users (fixing incorrect data). This is a correctness fix, not a breaking change.

---

## References

- UX + Consumer Review: `.context/reviews/phase-5-dashboard-protection-review.md`
- Brand Identity: `.context/brand-identity.md`
- Dashboard home: `apps/web/src/app/(dashboard)/dashboard/page.tsx`
- Analytics service: `apps/api/src/modules/analytics/analytics.service.ts`
- Analytics controller: `apps/api/src/modules/analytics/analytics.controller.ts`
- Execution chart pattern: `apps/web/src/components/dashboard/execution-chart-inner.tsx`
- Health sparkline pattern: `apps/web/src/components/pr-health/health-sparkline.tsx`
- Health gauge pattern: `apps/web/src/components/pr-health/health-score-gauge.tsx`
- PR Health page: `apps/web/src/app/(dashboard)/dashboard/pr-health/page.tsx`
- Cost Guard page: `apps/web/src/app/(dashboard)/dashboard/cost-guard/page.tsx`
- Deploy Safety page: `apps/web/src/app/(dashboard)/dashboard/deploy-safety/page.tsx`
- Pack constants: `packages/shared/src/constants/cost-guard-pack.ts`, `deploy-safety-pack.ts`
- API client: `apps/web/src/lib/api-client.ts`
- Design tokens: `apps/web/src/app/globals.css`
- Tailwind config: `apps/web/tailwind.config.ts`
