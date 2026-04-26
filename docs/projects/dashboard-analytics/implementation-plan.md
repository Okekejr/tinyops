## AI Context Summary

- **Purpose**: Add dashboard analytics page (Phase 1) with execution stats, cost savings banner, trend chart, and usage/limits bars
- **Use When**: Implementing issue #15 — dashboard analytics feature
- **Key Components**: AnalyticsModule (API), analytics page (web), shared analytics types, Recharts chart, usage progress bars
- **Critical Dependencies**: Existing `executions` table with status/durationMs/startedAt, `PLAN_LIMITS` constants, Drizzle ORM aggregations, BillingService.getUsage()
- **Common Patterns**: NestJS module + service + controller, Next.js `'use client'` page with `apiClient`, Framer Motion `PageTransition`/`StaggerList`, Tailwind design tokens
- **Related Files**: `packages/db/src/schema/executions.ts`, `apps/api/src/modules/executions/`, `apps/web/src/app/(dashboard)/logs/page.tsx`, `packages/shared/src/constants/limits.ts`

# Dashboard Analytics Implementation Plan (Phase 1)

**Issue**: #15 — Dashboard analytics: rule execution insights and cost savings

## Skills To Be Used

- **manage-tests**: Use when implementing test files in Phase 1 and Phase 2

## Overview

Build a dashboard analytics page that becomes the default landing page after login. Phase 1 delivers three sections: hero stat cards (executions, success rate, avg duration, time saved), a cost savings banner, and a split panel with an execution trend chart + usage/limits progress bars.

No new database tables are needed — all data is derived from existing `executions`, `rules`, `integrations`, and `organizations` tables via aggregation queries.

## Current State Analysis

### Key Discoveries

- **Execution data exists** but has no aggregation endpoints — `ExecutionsService` (`apps/api/src/modules/executions/executions.service.ts:70-105`) only has `findByOrgId()` with pagination/filtering, no `COUNT`/`AVG`/`SUM` queries
- **Usage endpoint is incomplete** — `BillingService.getUsage()` (`apps/api/src/modules/billing/billing.service.ts:75-95`) hardcodes `executionsPerDay.used = 0` and `integrations.used = 0`
- **No chart library** — `apps/web/package.json` has no visualization dependency; Recharts will be added
- **Post-login redirect** — both login flows redirect to `/rules` (`apps/web/src/app/login/page.tsx:34,45`); needs to change to `/dashboard`
- **Sidebar nav** — `apps/web/src/components/dashboard/sidebar.tsx:17-22` has 4 items; Dashboard needs to be inserted first
- **Header titles** — `apps/web/src/components/dashboard/header.tsx:5-11` maps pathnames to titles; needs `/dashboard` entry
- **Composite index exists** — `idx_executions_org_started` on `(orgId, startedAt)` supports time-windowed analytics queries efficiently
- **Design system** — dark theme with `surface-secondary` (24,24,27) cards, teal accent `#34c5a6`, Geist Mono for numbers, Framer Motion for animations

## What We're NOT Doing

- **Phase 2 features**: Per-rule stats table with sparkline charts
- **Phase 3 features**: Integration health cards (provider latency/error rates)
- **New database tables**: All aggregations computed from existing tables
- **Materialized views or caching layer**: Client-side caching via React state + 60s polling is sufficient at current scale
- **Configurable "minutes saved per execution"**: Default to 5 minutes; configurability deferred

## Implementation Approach

Four steps, each independently shippable (note: these are implementation steps within issue #15 Phase 1, not to be confused with the issue-level phases):

1. **API layer** — New `AnalyticsModule` with aggregation queries
2. **Shared types** — Analytics response types in `@tinyops/shared`
3. **Frontend page** — Dashboard page with all widgets
4. **Navigation wiring** — Sidebar, header, login redirect updates

---

## Step 1: Shared Types & API Analytics Module

### Overview

Add analytics types to the shared package and create a new NestJS `AnalyticsModule` with a single `GET /api/analytics/dashboard` endpoint that returns all dashboard data in one request.

### Implementation

#### 1. Analytics Types

**File**: `packages/shared/src/types/analytics.ts` (new)

```typescript
export interface DashboardAnalytics {
  period: '7d' | '30d';
  overview: ExecutionOverview;
  trend: TrendPoint[];
  usage: UsageSummary;
}

export interface ExecutionOverview {
  totalExecutions: number;
  previousTotal: number;
  successRate: number;
  previousSuccessRate: number;
  avgDurationMs: number;
  previousAvgDurationMs: number;
  estimatedTimeSavedMin: number;
  previousTimeSavedMin: number;
}

export interface TrendPoint {
  date: string; // YYYY-MM-DD
  total: number;
  success: number;
  failure: number;
}

export interface UsageSummary {
  plan: 'free' | 'pro' | 'team' | 'business';
  rules: { used: number; limit: number };
  executionsToday: { used: number; limit: number };
  integrations: { used: number; limit: number };
}
```

**File**: `packages/shared/src/index.ts`
**Changes**: Add `export * from './types/analytics';`

#### 2. Analytics Service

**File**: `apps/api/src/modules/analytics/analytics.service.ts` (new)

Core method: `getDashboard(orgId: string, period: '7d' | '30d'): Promise<DashboardAnalytics>`

Three aggregation queries run in parallel via `Promise.all`:

1. **Overview stats** — Two queries (current period + previous period for trend comparison):
   ```sql
   SELECT
     count(*)::int AS total,
     count(*) FILTER (WHERE status = 'success')::int AS success_count,
     COALESCE(avg(duration_ms), 0)::int AS avg_duration_ms
   FROM executions
   WHERE org_id = $1 AND started_at >= $2
   ```
   Note: `COALESCE` is required because `avg()` returns `null` when there are no rows.

2. **Daily trend** — Group by date for the chart:
   ```sql
   SELECT
     date_trunc('day', started_at)::date AS date,
     count(*)::int AS total,
     count(*) FILTER (WHERE status = 'success')::int AS success,
     count(*) FILTER (WHERE status = 'failure')::int AS failure
   FROM executions
   WHERE org_id = $1 AND started_at >= $2
   GROUP BY 1 ORDER BY 1
   ```

3. **Usage** — Delegate to `BillingService.getUsage(orgId)` to avoid duplicating usage computation logic. Inject `BillingService` into `AnalyticsService` via the module system. This ensures rules/executions/integrations counts stay consistent between the billing and analytics endpoints.

Derive calculated fields:
- `successRate = success_count / total * 100` (handle zero division)
- `estimatedTimeSavedMin = success_count * 5` (5 min default per saved execution)
- Previous period values calculated from the offset window (e.g., 7d period → previous 7d is days -14 to -7)

#### 3. Analytics Controller

**File**: `apps/api/src/modules/analytics/analytics.controller.ts` (new)

```
GET /api/analytics/dashboard?period=7d
```

- Guards: `JwtGuard`, `OrgGuard`
- Query param: `period` (default `'7d'`, validate to `'7d' | '30d'`)
- Returns: `DashboardAnalytics`

#### 4. Analytics Module

**File**: `apps/api/src/modules/analytics/analytics.module.ts` (new)

NestJS module that imports `BillingModule` (to access `BillingService`) and exports `AnalyticsService`.

**File**: `apps/api/src/app.module.ts`
**Changes**: Add `AnalyticsModule` to imports array (after `BillingModule`, line 22).

#### 5. Fix BillingService Usage Counts

**File**: `apps/api/src/modules/billing/billing.service.ts`

**Import changes** (line 3-4): Add `executions` and `integrations` to the `@tinyops/db` import, and add `gte` to the `drizzle-orm` import:
```typescript
import { getDb, organizations, rules, executions, integrations } from '@tinyops/db';
import { eq, sql, and, desc, gte } from 'drizzle-orm';
```

**Changes**: Lines 89-95 — replace hardcoded `0` values with real counts:

```typescript
// executionsPerDay: use date_trunc in PostgreSQL to avoid server timezone issues
const [{ execToday }] = await db
  .select({ execToday: sql<number>`count(*)::int` })
  .from(executions)
  .where(and(
    eq(executions.orgId, orgId),
    gte(executions.startedAt, sql`date_trunc('day', now())`)
  ));

// integrations: count connected integrations
const [{ intCount }] = await db
  .select({ intCount: sql<number>`count(*)::int` })
  .from(integrations)
  .where(eq(integrations.orgId, orgId));
```

Note: `date_trunc('day', now())` computes midnight in the database timezone (UTC), avoiding fragile `new Date().setHours(0,0,0,0)` which depends on server local time.

### Tests (write alongside implementation — TDD)

#### Unit Tests

**File**: `apps/api/src/modules/analytics/analytics.service.test.ts`

- **getDashboard with executions**: Mock DB to return sample aggregation data. Verify response shape matches `DashboardAnalytics`, success rate is calculated correctly, time saved = success_count × 5
- **getDashboard with zero executions**: Verify graceful handling — 0% success rate, 0 avg duration, empty trend array
- **getDashboard period windowing**: Verify 7d queries use 7-day window, 30d uses 30-day window, previous period offsets correctly
- **Usage counts**: Verify rules/executions/integrations counts are populated from real queries

#### Integration Tests

- **GET /api/analytics/dashboard**: Verify endpoint returns 200 with valid `DashboardAnalytics` shape
- **GET /api/analytics/dashboard without auth**: Verify 401
- **GET /api/analytics/dashboard?period=invalid**: Verify validation rejects bad values

### Success Criteria

#### Automated Verification
- [x] `pnpm test` passes for analytics service tests
- [x] `pnpm typecheck` passes across all packages
- [x] `GET /api/analytics/dashboard` returns correct shape with test data

#### Manual Verification
- [ ] Hit endpoint with curl/Postman and verify real aggregation data
- [ ] Verify previous-period comparison values make sense

---

## Step 2: Frontend Dashboard Page

### Overview

Create the dashboard page at `/dashboard` with four sections: hero stat cards, cost savings banner, execution trend area chart, and usage progress bars. Install Recharts for charting.

### Implementation

#### 1. Install Recharts

**Directory**: `apps/web/`

```bash
pnpm add recharts
```

#### 2. API Client Method

**File**: `apps/web/src/lib/api-client.ts`
**Changes**: Add method after line 56:

```typescript
getDashboardAnalytics: (period: '7d' | '30d' = '7d') =>
  request<DashboardAnalytics>(`/api/analytics/dashboard?period=${period}`),
```

Import `DashboardAnalytics` from `@tinyops/shared`.

#### 3. Stat Card Component

**File**: `apps/web/src/components/dashboard/stat-card.tsx` (new)

Props: `{ label: string; value: string; previousValue?: number; currentValue?: number; suffix?: string; loading?: boolean }`

Design:
- `bg-surface-secondary border border-edge rounded-xl p-5`
- Label: `text-xs text-content-tertiary uppercase tracking-wider`
- Value: `text-2xl font-semibold font-mono text-content-primary` (Geist Mono)
- Trend badge: `↑ X%` in `text-accent` or `↓ X%` in `text-danger`, with `TrendingUp`/`TrendingDown` icons from Lucide
- Loading state: `<Skeleton>` matching value dimensions
- Entry animation: Framer Motion `initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }}` with stagger via parent index

#### 4. Cost Savings Banner Component

**File**: `apps/web/src/components/dashboard/savings-banner.tsx` (new)

Props: `{ timeSavedMin: number; executionCount: number; loading?: boolean }`

Design:
- Full-width card with gradient left border: `border-l-2` with CSS gradient (teal → emerald)
- `bg-surface-secondary border border-edge rounded-xl p-6`
- Large number: `text-3xl font-bold font-mono text-accent` showing hours (timeSavedMin / 60, 1 decimal)
- Subtitle: `text-sm text-content-tertiary` — "Based on {executionCount} successful executions × 5 min avg"
- Animated counter: Use `useEffect` + `requestAnimationFrame` to count up from 0, respecting `prefers-reduced-motion`
- `Clock` icon from Lucide

#### 5. Execution Trend Chart Component

**File**: `apps/web/src/components/dashboard/execution-chart.tsx` (new)

Props: `{ data: TrendPoint[]; loading?: boolean }`

Design:
- Lazy-loaded via `next/dynamic` with `{ ssr: false }` to keep Recharts (~200KB) out of the initial bundle for non-dashboard pages
- Recharts `AreaChart` with `ResponsiveContainer`
- Area fill: linear gradient from `rgba(52, 211, 153, 0.15)` to transparent
- Stroke: `#34c5a6` (accent)
- Custom tooltip: dark card with `bg-surface-elevated border border-edge rounded-lg p-3`
- X-axis: date labels (`MMM dd` format), `text-content-tertiary`
- Y-axis: hidden (clean look), grid lines at `border-edge` opacity
- Loading state: Skeleton rectangle matching chart dimensions

#### 6. Usage Progress Component

**File**: `apps/web/src/components/dashboard/usage-bars.tsx` (new)

Props: `{ usage: UsageSummary; loading?: boolean }`

Design:
- Three progress bars (Rules, Executions Today, Integrations)
- Each bar: label + count display + progress bar + limit
- Bar colors: accent teal when < 70%, `warning` yellow at 70-90%, `danger` red at > 90%
- Unlimited (-1 limit): show "Unlimited" text, no bar, accent text
- At-limit state: subtle pulse animation on the bar + `Badge variant="warning"` with "Upgrade" linking to `/pricing`
- Bar element: `role="progressbar"` with `aria-valuenow`, `aria-valuemin="0"`, `aria-valuemax`
- Loading state: Skeleton bars
- Entry animation: width grows from 0 with spring easing (400ms, damping 0.7)

#### 7. Period Toggle Component

**File**: `apps/web/src/components/dashboard/period-toggle.tsx` (new)

Props: `{ value: '7d' | '30d'; onChange: (v: '7d' | '30d') => void }`

Design:
- Pill toggle: two buttons (`7 days`, `30 days`) in a `bg-surface-secondary rounded-lg p-0.5` container
- Active pill: `bg-surface-tertiary rounded-md` with `layoutId` spring animation (like sidebar active indicator)
- `text-xs font-medium`

#### 8. Dashboard Page

**File**: `apps/web/src/app/(dashboard)/dashboard/page.tsx` (new)

Structure:
```
<PageTransition>
  {/* Header row: title + period toggle */}
  <div className="flex items-center justify-between mb-8">
    <div>
      <h2>Dashboard</h2>
      <p>Your automation performance at a glance</p>
    </div>
    <PeriodToggle />
  </div>

  {/* Hero stats row — 4 cards */}
  <StaggerList className="grid grid-cols-4 gap-4 mb-6">
    <StaggerItem><StatCard label="Executions" ... /></StaggerItem>
    <StaggerItem><StatCard label="Success Rate" ... /></StaggerItem>
    <StaggerItem><StatCard label="Avg Duration" ... /></StaggerItem>
    <StaggerItem><StatCard label="Time Saved" ... /></StaggerItem>
  </StaggerList>

  {/* Cost savings banner */}
  <SavingsBanner ... className="mb-6" />

  {/* Chart + Usage split */}
  <div className="grid grid-cols-[1fr_320px] gap-4">
    <ExecutionChart ... />
    <UsageBars ... />
  </div>
</PageTransition>
```

State management:
- `period` state: `'7d' | '30d'`, default `'7d'`
- `data` state: `DashboardAnalytics | null`
- `loading` state: boolean
- `error` state: `string | null`
- Fetch on mount + period change via `useEffect`
- Auto-refresh: 60s `setInterval` (clear on unmount, skip if a request is already in-flight to prevent pile-up)

Empty state (no executions):
- Show stat cards with zeros
- Savings banner hidden or shows "Start creating rules to see your savings"
- Chart shows empty state message + CTA to `/rules/new`
- Usage bars still show (always relevant)

Error state (API call fails):
- Show a centered error card with `AlertTriangle` icon, message "Failed to load analytics", and a "Retry" button calling `fetchData()`
- Use the same `.catch(() => setError('...'))` pattern as the logs page, but display an explicit error UI instead of silently showing zeros (which is indistinguishable from "no executions")

### Tests (write alongside implementation — TDD)

#### Unit Tests

- **StatCard**: Renders value, label, trend indicator direction/color, loading skeleton
- **SavingsBanner**: Renders hours calculation (minutes ÷ 60), execution count text
- **UsageBars**: Renders correct bar widths, color thresholds (< 70%, 70-90%, > 90%), unlimited text for -1 limits, ARIA attributes
- **PeriodToggle**: Calls onChange with correct value on click

#### Integration Tests

- **Dashboard page**: Mock API response, verify all sections render with correct data
- **Empty state**: Mock empty API response, verify empty state messaging
- **Error state**: Mock API rejection, verify error card renders with retry button
- **Period switching**: Verify re-fetch triggers on toggle

### Success Criteria

#### Automated Verification
- [x] `pnpm build` succeeds in `apps/web`
- [x] `pnpm typecheck` passes
- [ ] Component tests pass

#### Manual Verification
- [ ] Dashboard loads with real data from API
- [ ] Stat cards show correct numbers with trend arrows
- [ ] Savings banner counter animates on load
- [ ] Chart renders with hover tooltips
- [ ] Usage bars show correct colors at different thresholds
- [ ] Period toggle switches between 7d/30d and re-fetches
- [ ] 60s auto-refresh updates data
- [ ] Empty state displays correctly with no execution data
- [ ] `prefers-reduced-motion` disables counter animation and chart entrance
- [ ] Responsive: page doesn't break at narrow widths (chart + usage stack vertically)

---

## Step 3: Navigation & Redirect Wiring

### Overview

Wire the dashboard into the app navigation: add sidebar link, update header title map, and change post-login redirect from `/rules` to `/dashboard`.

### Implementation

#### 1. Sidebar Navigation

**File**: `apps/web/src/components/dashboard/sidebar.tsx`
**Changes**: Lines 17-22 — insert Dashboard as first nav item:

```typescript
const navItems = [
  { label: 'Dashboard', href: '/dashboard', icon: LayoutDashboard },
  { label: 'Rules', href: '/rules', icon: Zap },
  { label: 'Logs', href: '/logs', icon: ScrollText },
  { label: 'Integrations', href: '/integrations', icon: Plug },
  { label: 'Settings', href: '/settings', icon: Settings },
];
```

Add `LayoutDashboard` to Lucide imports (line 7).

#### 2. Header Title

**File**: `apps/web/src/components/dashboard/header.tsx`
**Changes**: Line 6 — add entry to titles map:

```typescript
'/dashboard': 'Dashboard',
```

#### 3. Login Redirect

**File**: `apps/web/src/app/login/page.tsx`
**Changes**:
- Line 34: Change `window.location.href = '/rules'` → `window.location.href = '/dashboard'`
- Line 45: Change `callbackUrl: '/rules'` → `callbackUrl: '/dashboard'`

#### 4. Signup Redirect

Signup redirects to `/onboarding` (not `/rules`), so no change needed for `apps/web/src/app/signup/page.tsx:42,53`.

#### 5. Onboarding Exit Redirect

**File**: `apps/web/src/app/(dashboard)/onboarding/page.tsx`
**Changes**: Line 278 — change `window.location.href = '/rules'` → `window.location.href = '/dashboard'`

This is the final step in the new-user flow: signup → onboarding → dashboard. Without this change, new users who complete onboarding would land on `/rules` instead of `/dashboard`.

#### 6. Onboarding "Skip Setup" Link

**File**: `apps/web/src/app/(dashboard)/onboarding/page.tsx`
**Changes**: Line 250 — change `<Link href="/rules">` → `<Link href="/dashboard">` for the "Skip setup" link. Users who skip onboarding should also land on `/dashboard`.

### Tests (write alongside implementation — TDD)

#### Unit Tests

- **Sidebar**: Verify Dashboard link renders first, active state works on `/dashboard` path
- **Header**: Verify `/dashboard` maps to "Dashboard" title

### Success Criteria

#### Automated Verification
- [x] `pnpm build` succeeds
- [x] `pnpm typecheck` passes

#### Manual Verification
- [ ] After login (email), user lands on `/dashboard`
- [ ] After login (GitHub), user lands on `/dashboard`
- [ ] After signup → onboarding completion, user lands on `/dashboard`
- [ ] Dashboard appears as first item in sidebar
- [ ] Active state indicator works on sidebar Dashboard item
- [ ] Header shows "Dashboard" title on `/dashboard` route
- [ ] All other sidebar links still work correctly

---

## Step 4: Polish & Accessibility

### Overview

Final pass for accessibility, responsive design, and reduced-motion support.

### Implementation

#### 1. Accessibility Audit

- All progress bars have `role="progressbar"`, `aria-valuenow`, `aria-valuemin`, `aria-valuemax`, `aria-label`
- Chart has `<table>` fallback for screen readers (Recharts `<AccessibilityLayer>` or hidden data table)
- Trend indicators have `aria-label` (e.g., "Up 12% from previous period")
- All interactive elements keyboard-navigable (period toggle, upgrade CTA)

#### 2. Reduced Motion

Wrap all animations in `prefers-reduced-motion` check:
```typescript
const prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
```

Affected: counter animation (savings banner), stat card stagger entrance, chart area draw, progress bar width animation.

#### 3. Responsive Breakpoints

- `grid-cols-4` → `grid-cols-2` on `md:` breakpoint for stat cards, `grid-cols-1` on `sm:`
- Chart + usage split: `grid-cols-[1fr_320px]` → `grid-cols-1` stacked on `lg:` breakpoint
- Usage bars full-width below the chart on mobile

### Tests (write alongside implementation — TDD)

Step 4 is primarily a manual verification pass. No new unit tests, but the following should be verified:

- **ARIA attributes**: Manually verify progress bars have correct `role`, `aria-valuenow`, `aria-valuemax`
- **Reduced motion**: Test with `prefers-reduced-motion: reduce` media query override in browser devtools
- **Responsive**: Test at 375px, 480px, 768px, 1024px, 1440px widths

### Success Criteria

#### Automated Verification
- [x] `pnpm build` succeeds
- [x] `pnpm typecheck` passes

#### Manual Verification
- [ ] Screen reader (VoiceOver) can navigate all dashboard elements
- [ ] Keyboard-only navigation works for all interactive elements
- [ ] With `prefers-reduced-motion: reduce`, no animations play
- [ ] Dashboard is usable at 768px, 480px, 375px widths
- [ ] No horizontal scrollbar at any breakpoint

---

## Testing Strategy

Tests follow TDD — written alongside or before implementation in each phase. Each phase includes its own test specs above.

Summary:
- **Step 1**: Analytics service unit tests (aggregation logic, zero-data handling, period windowing, null coalescing) + controller integration tests (auth, validation)
- **Step 2**: Component unit tests (stat card, savings banner, usage bars, period toggle) + page integration tests (data rendering, empty state, error state)
- **Step 3**: Navigation unit tests (sidebar, header)
- **Step 4**: Accessibility manual checklist + responsive breakpoint verification

## Performance Considerations

- **Single API call**: Dashboard fetches all data in one `GET /api/analytics/dashboard` request — no waterfall
- **Parallel DB queries**: `Promise.all` for overview + trend + usage queries (~3 queries)
- **Index coverage**: `idx_executions_org_started` covers time-windowed queries; no full table scans
- **Recharts lazy load**: Use `next/dynamic` with `{ ssr: false }` for the chart component — Recharts adds ~200KB and is only needed on the dashboard page
- **60s polling**: Less aggressive than logs page (30s) since analytics are less time-sensitive

## Migration Notes

- No database migrations needed — all queries use existing tables and indexes
- `BillingService.getUsage()` fix (replacing hardcoded zeros) may affect existing usage display in settings if it exists — verify

## References

- Original issue: GitHub issue #15
- Execution schema: `packages/db/src/schema/executions.ts`
- Plan limits: `packages/shared/src/constants/limits.ts`
- Existing dashboard patterns: `apps/web/src/app/(dashboard)/logs/page.tsx`
- UI components: `apps/web/src/components/ui/{button,badge,skeleton,motion}.tsx`
- API client: `apps/web/src/lib/api-client.ts`
- Sidebar nav: `apps/web/src/components/dashboard/sidebar.tsx`
- Login redirect: `apps/web/src/app/login/page.tsx:34,45`
