## AI Context Summary

- **Purpose**: Add a global repo context switcher to the dashboard header that filters all pages to a selected repository
- **Use When**: Implementing any part of the global repo context feature (issue #191)
- **Key Components**: RepoContextProvider, GlobalRepoSwitcher, header integration, API repo filtering, command palette integration, per-page adoption
- **Critical Dependencies**: useGitHubRepos hook, existing RepoSwitcher/RepoSwitchConfirm in PR Health, rules page chip bar, analytics service, executions service
- **Common Patterns**: React Context at layout level (follows SidebarProvider/BillingStatusProvider), URL search params sync, localStorage persistence, optional API query params
- **Related Files**: `apps/web/src/app/(dashboard)/layout.tsx`, `apps/web/src/components/dashboard/header.tsx`, `apps/web/src/components/pr-health/repo-switcher.tsx`, `apps/web/src/hooks/use-github-repos.ts`, `apps/api/src/modules/analytics/analytics.service.ts`, `apps/api/src/modules/executions/executions.service.ts`

# Global Repo Context Switcher Implementation Plan

## Skills To Be Used

- **manage-tests**: Use when implementing test files for the RepoContextProvider, GlobalRepoSwitcher, and API endpoint changes

## Overview

Add a centralized repo switcher to the dashboard header that sets active repo context for the entire app. When a user selects a repo, every page (Dashboard, PR Health, Cost Guard, Deploy Safety, Rules, Logs, Analytics) filters to that repo. "All repositories" is the default (current behavior). The switcher persists selection in URL (`?repo=`) and localStorage, integrates with the command palette, and handles edge cases (zero repos, stale repos, mobile, plan gating).

This addresses fragmented repo context today: PR Health has its own switcher, rules has a chip bar, logs and analytics have no repo filtering at all.

## Current State Analysis

### Key Discoveries

- **Dashboard layout** (`apps/web/src/app/(dashboard)/layout.tsx`): Provider nesting is Providers > CommandPaletteProvider > RulesDataProvider > SidebarProvider. The new RepoContextProvider slots in between CommandPaletteProvider and RulesDataProvider.
- **Header** (`apps/web/src/components/dashboard/header.tsx:39-85`): Left section has mobile menu + animated page title. Right section has search/Cmd+K + NotificationCenter + TimeAwarenessIndicator. The page title is redundant (every page has its own `<PageHeader>` in the content area), so it will be removed and replaced with the repo switcher.
- **PR Health RepoSwitcher** (`apps/web/src/components/pr-health/repo-switcher.tsx`): NOT a simple filter. It triggers server-side operations via `apiClient.startPrSwitch()` (deactivate old repo, activate new, scan PRs). Has cooldown enforcement, scan progress polling, billing messaging ("Free plan: 1 repo at a time"), and Cmd+Shift+R keyboard shortcut. **Cannot be replaced** by a simple context filter.
- **RepoSwitchConfirm** (`apps/web/src/components/pr-health/repo-switch-confirm.tsx`): Multi-phase server operation with adaptive polling (1s/2s/3s), stall detection (15s), hard timeouts (45s/90s), partial scan handling. This is PR Health domain logic that stays.
- **Rules chip bar** (`apps/web/src/app/(dashboard)/rules/page.tsx:238-264`): Uses `searchParams.get('repo')` and `window.history.replaceState` for the `?repo=` URL param. Client-side filtering only (`getRuleRepo()` extracts from conditionConfig/actionConfig). Already uses `?repo=` param.
- **useGitHubRepos hook** (`apps/web/src/hooks/use-github-repos.ts`): Full-featured with pagination, debounced search, 5-min cache, recent repos (localStorage `tinyops:recent-repos`, max 5), error classification. Returns `repos`, `recentRepos`, `selectRepo`, `search`, `setSearch`, `loadMore`, `hasMore`. Perfect data layer for the global switcher.
- **Executions table** (`packages/db/src/schema/executions.ts`): Has `ruleId` FK but NO `repo` column. Repo filtering requires JOIN through rules table to `conditionConfig->>'repo'` or `actionConfig->>'repo'`.
- **Analytics service** (`apps/api/src/modules/analytics/analytics.service.ts`): All methods filter by `orgId` only. `getOverviewStats()`, `getTrend()`, `getDashboardSummary()`, `getPackAnalytics()`, `getHeartbeat()` all need optional repo filtering via rule ID pre-filtering.
- **Executions service** (`apps/api/src/modules/executions/executions.service.ts:74-110`): `findByOrgId()` accepts `ruleId`, `status`, `mode`, `page`, `pageSize` but no `repo`. Adding `repo` requires a subquery to find matching rule IDs first.
- **Command palette** (`apps/web/src/components/command-palette/command-palette.tsx:58-194`): 4 groups (Navigation, Actions, Quick Access, Settings). Commands are a static array. Adding "Switch Repository" commands means injecting dynamic entries.
- **Plan limits** (`packages/shared/src/constants/limits.ts`): `maxProtectedRepos: 1` on free plan. The global switcher shows all connected repos (read-only filtering) regardless of plan. PR Health's operational switching remains plan-gated separately.
- **Sidebar context** (`apps/web/src/contexts/sidebar-context.tsx`): Clean pattern to follow. localStorage + state + keyboard shortcut + provider/hook exports.

## Architecture Decision: Two-Tier Repo Context

The core design conflict is that the global switcher is a **view filter** (lightweight, controls what data is shown) while PR Health's repo switching is an **operational state change** (heavyweight, triggers server-side deactivation/activation/scanning).

**Decision:** The global RepoContextProvider manages a `filterRepo` (which repo to show data for). PR Health's `activeMonitoringRepo` is a separate concept read from the PR Health status endpoint. They often align but are independent:

| Scenario | Global filter | PR Health active repo | What PR Health shows |
|----------|--------------|----------------------|---------------------|
| Default | null ("All") | `my-org/api` (from server) | `my-org/api` data |
| User filters to `my-org/api` | `my-org/api` | `my-org/api` | `my-org/api` data (match) |
| User filters to `my-org/web` | `my-org/web` | `my-org/api` | Mismatch banner: "PR Health is monitoring `api`. Switch?" |

The mismatch banner is a soft nudge, not a blocker. The user can trigger a PR Health switch (which goes through the existing RepoSwitchConfirm flow) or ignore it.

## What We're NOT Doing

- Replacing PR Health's operational RepoSwitcher/RepoSwitchConfirm (kept as-is, fed by global context)
- Adding `Cmd+R` keyboard shortcut (browser refresh conflict)
- Multi-repo comparison mode (future, but context API supports `string | null` cleanly)
- Restructuring URL routes (staying with `?repo=` query param, not path segments)
- Adding a repo column to the executions database table (too expensive; filtering via rule JOIN is sufficient)

## Implementation Approach

Single-pass implementation across 7 phases, each independently testable. No deferred work.

**Dependency chain:** Phase 1 (context) > Phase 2 (API) can start in parallel with Phase 3 (switcher UI). Phase 4 (header integration) needs Phase 1+3. Phase 5 (page adoption) needs Phase 1+2. Phase 6 (command palette) needs Phase 1. Phase 7 (migration/cleanup) needs all prior phases.

---

## Phase 1: RepoContextProvider

### Overview
Create the React context that holds the global repo selection, syncs it to URL params and localStorage, and validates stale selections.

### Implementation

#### 1. RepoContextProvider
**File**: `apps/web/src/contexts/repo-context.tsx` (new)
**Changes**: Create provider with URL sync, localStorage persistence, stale repo validation

```tsx
'use client';

import { createContext, useContext, useState, useEffect, useCallback, type ReactNode } from 'react';
import { useSearchParams, useRouter, usePathname } from 'next/navigation';

interface RepoContextValue {
  activeRepo: string | null;           // null = "All repositories"
  setRepo: (repo: string | null) => void;
  isRepoScoped: boolean;               // convenience: activeRepo !== null
  isValidating: boolean;               // true while checking if stored repo still exists
  repos: GitHubRepo[];                 // all connected repos (single source, from useGitHubRepos)
  recentRepos: GitHubRepo[];           // recent repos (max 5, from localStorage)
  isLoadingRepos: boolean;             // true while fetching repos list
}

const STORAGE_KEY = 'tinyops:active-repo';

// Pages that are org-wide and should not show repo filtering
const ORG_WIDE_PATHS = ['/settings', '/schedules', '/team', '/integrations', '/approvals', '/audit-log', '/notifications'];
```

**Key behaviors:**
- **Primary source of truth: localStorage.** URL `?repo=` is for shareability, not persistence. Next.js client-side navigation (`router.push('/logs')`) strips query params, so the URL cannot be the authoritative source across page navigations. On mount: read URL param first (for shared links), fall back to localStorage, fall back to null.
- When user explicitly interacts with switcher: update both localStorage and the current page's URL param.
- When navigating via shared URL with `?repo=`: use it for that view AND update localStorage (shared links represent intent).
- **Stale repo validation (race-condition safe):** The provider must NOT validate until `useGitHubRepos` has finished loading (`isLoading === false`). On mount, set `isValidating: true`. Once repos load, check if the stored repo exists in the list. If not found AND repos loaded successfully (not empty due to error), show a differentiated toast: "This repo is no longer connected" (if repos loaded but repo missing) vs. "Could not verify repo access" (if fetch failed). Fall back to null. If repos are still loading, keep the stored value and defer validation.
- **URL param additive writes:** All URL mutations in the provider (and across all dashboard pages) MUST use additive `URLSearchParams` manipulation. Read existing params, modify `repo`, write back. Never use `router.replace('?repo=X')` which would clobber other params like `?period=`, `?status=`, `?sort=`.
- **Cross-tab sync:** Listen for `storage` events on `tinyops:active-repo`. When another tab changes the repo, call `setActiveRepo(newValue)` to update React state (which triggers downstream `useEffect` chains in each page for data refetch, not just a context update). Show a subtle inline indicator on the switcher trigger (a brief pulse) rather than a toast — toasts are too noisy for power users with many tabs. Rate-limit cross-tab syncs to max once per 10 seconds.
- **SSR/hydration safety:** Read localStorage synchronously in the `useState` initializer (same pattern as `SidebarProvider` at sidebar-context.tsx:24-26) to avoid a flash of "All repositories" before the stored value is applied. Use `typeof window !== 'undefined'` guard.
- **Suspense boundary:** `useSearchParams()` in Next.js App Router requires a Suspense boundary. Since the `RepoProvider` lives in the layout, either wrap the provider in `<Suspense fallback={null}>` in the layout, or extract the search-params reading into a separate client component that passes the value down as a prop. The latter avoids Suspense at the layout level. Recommended pattern:
  ```tsx
  // In layout.tsx:
  <RepoProvider>  {/* Does NOT call useSearchParams directly */}
    ...
  </RepoProvider>

  // RepoProvider reads initial URL repo from a child component:
  // <RepoUrlSync /> component inside the provider reads useSearchParams
  // and calls setRepo on mount, wrapped in its own Suspense boundary
  ```
- **Shared repo data source:** The `RepoProvider` should call `useGitHubRepos()` internally and expose `repos`, `recentRepos`, `isLoadingRepos` on the context value. This creates a single data source for both the `GlobalRepoSwitcher` and the `CommandPalette`, avoiding duplicate API calls and divergent cache states. The switcher and palette both read from `useRepoContext()` instead of calling `useGitHubRepos()` independently.
- On org-wide pages: context still holds the value but pages ignore it. Show an inline notice: "This page shows org-wide data" when a repo filter is active (see Phase 5).

#### 2. Integrate into dashboard layout
**File**: `apps/web/src/app/(dashboard)/layout.tsx`
**Changes**: Add RepoProvider between CommandPaletteProvider and RulesDataProvider

```tsx
import { RepoProvider } from '@/contexts/repo-context';

// Provider nesting becomes:
// Providers > CommandPaletteProvider > RepoProvider > RulesDataProvider > SidebarProvider
```

RepoProvider must be inside CommandPaletteProvider (so the command palette can read repo context) and outside RulesDataProvider (so rules data can optionally be scoped).

### Tests (write alongside implementation):

#### Unit Tests:
- **RepoContextProvider**: initializes with null when no URL param or localStorage
- **RepoContextProvider**: reads `?repo=` URL param on mount
- **RepoContextProvider**: falls back to localStorage when no URL param
- **RepoContextProvider**: URL param takes priority over localStorage
- **setRepo(repo)**: updates URL param (additive, preserving other params) and localStorage
- **setRepo(null)**: removes `?repo=` URL param and localStorage, preserves other params
- **isRepoScoped**: true when activeRepo is set, false when null
- **Stale repo (race-safe)**: does NOT validate while `isLoading === true` from useGitHubRepos
- **Stale repo (loaded)**: falls back to null with differentiated toast ("no longer connected" vs "could not verify")
- **Stale repo (error)**: keeps stored value if repos fetch failed (does not falsely clear)
- **Cross-tab sync**: storage event on `tinyops:active-repo` updates React state (triggers data refetch chain), rate-limited to once per 10s
- **Additive URL writes**: setting repo preserves existing `?period=`, `?status=`, `?sort=` params
- **SSR safety**: initial state reads localStorage synchronously in useState initializer (no hydration flash)
- **Shared repos**: context exposes `repos`, `recentRepos`, `isLoadingRepos` from single useGitHubRepos instance

#### Integration Tests:
- Provider renders children and makes context available via `useRepoContext()`
- URL changes propagate to context value
- Context changes propagate to URL additively (other params preserved)
- Shared URL with `?repo=` loads in context for recipient

### Success Criteria

#### Automated Verification:
- [x] `useRepoContext()` returns correct shape with activeRepo, setRepo, isRepoScoped
- [x] TypeScript compiles with no errors
- [ ] Unit tests pass

#### Manual Verification:
- [ ] Setting `?repo=my-org/app` in URL bar shows that value in context
- [ ] Refreshing page preserves repo selection (from localStorage)
- [ ] Clearing localStorage and removing URL param defaults to "All repositories"
- [ ] Navigating between pages via sidebar preserves repo selection (localStorage-backed)
- [ ] Setting a deleted repo in localStorage shows differentiated toast on next load
- [ ] Opening two tabs, switching repo in one, updates context in the other tab
- [ ] Setting `?repo=X&period=7d` and then changing repo preserves `?period=7d`

---

## Phase 2: API-Side Repo Filtering

### Overview
Add optional `repo` query parameter to executions, analytics, and heartbeat API endpoints. Filter executions by JOINing through the rules table to match `conditionConfig->>'repo'` or `actionConfig->>'repo'`.

### Implementation

#### 1. Helper: get rule IDs by repo
**File**: `apps/api/src/modules/rules/rules.service.ts`
**Changes**: Add `findRuleIdsByRepo(orgId, repo)` method

```typescript
async findRuleIdsByRepo(orgId: string, repo: string): Promise<string[]> {
  const db = getDb();
  const allRules = await db
    .select({ id: rules.id, conditionConfig: rules.conditionConfig, actionConfig: rules.actionConfig })
    .from(rules)
    .where(eq(rules.orgId, orgId));

  return allRules
    .filter((r) => {
      const cc = r.conditionConfig as Record<string, unknown> | null;
      const ac = r.actionConfig as Record<string, unknown>;
      return (cc && cc.repo === repo) || ac.repo === repo;
    })
    .map((r) => r.id);
}
```

Note: This does a full-table scan of the org's rules then filters in JS. For the typical org (5-50 rules), this is instant. If scale becomes an issue, add a generated column or index on `conditionConfig->>'repo'`.

**Important: Module dependency.** `ExecutionsModule` does NOT import `RulesModule`, and importing it would create a circular dependency (RulesModule already imports ExecutionsModule). Therefore, do NOT inject `RulesService` into `ExecutionsService`. Instead, inline the repo-to-ruleId lookup directly in `ExecutionsService` using the DB (the `rules` table from `@tinyops/db`). The same approach applies to `AnalyticsService`, which already imports and queries the `rules` table directly (line 2 of analytics.service.ts).

**SQL-level filtering (preferred over JS):** Instead of loading all rules into JS and filtering, use a Drizzle subquery with `sql` tagged template:
```typescript
// Inside ExecutionsService or AnalyticsService:
import { rules } from '@tinyops/db';

async function findRuleIdsByRepo(orgId: string, repo: string): Promise<string[]> {
  const db = getDb();
  const matched = await db
    .select({ id: rules.id })
    .from(rules)
    .where(and(
      eq(rules.orgId, orgId),
      sql`(${rules.conditionConfig}->>'repo' = ${repo} OR ${rules.actionConfig}->>'repo' = ${repo})`,
    ));
  return matched.map((r) => r.id);
}
```

This is a single SQL query with JSONB operators, no JS filtering, no RulesService dependency. Define this as a private method in each service that needs it (ExecutionsService, AnalyticsService), or extract to a shared utility in `packages/db/src/queries/rule-repo.ts`.

#### 2. Executions endpoint
**File**: `apps/api/src/modules/executions/executions.controller.ts`
**Changes**: Accept optional `repo` query param

```typescript
@Get()
async list(
  @Req() req: AuthenticatedRequest,
  @Query('ruleId') ruleId?: string,
  @Query('status') status?: string,
  @Query('repo') repo?: string,      // NEW
  @Query('page') page?: string,
  @Query('pageSize') pageSize?: string,
) {
  return this.executionsService.findByOrgId(req.user.orgId, {
    ruleId,
    status,
    repo,                              // NEW
    page: page ? parseInt(page, 10) : undefined,
    pageSize: pageSize ? parseInt(pageSize, 10) : undefined,
  });
}
```

**File**: `apps/api/src/modules/executions/executions.service.ts`
**Changes**: Add `repo` to `findByOrgId` options, use inline rule ID pre-filtering (no RulesService dependency)

```typescript
async findByOrgId(
  orgId: string,
  options: { ruleId?: string; status?: string; mode?: string; repo?: string; page?: number; pageSize?: number } = {},
) {
  // If repo is provided, find matching rule IDs first (inline, no RulesService needed)
  if (options.repo && !options.ruleId) {
    const ruleIds = await this.findRuleIdsByRepo(orgId, options.repo);
    if (ruleIds.length === 0) {
      return { data: [], total: 0, page: options.page ?? 1, pageSize: options.pageSize ?? 20, totalPages: 0 };
    }
    conditions.push(inArray(executions.ruleId, ruleIds));
  }
  // ... rest of existing logic (conditions array is already defined above this block)
}

// Private method — uses DB directly, no RulesService injection needed
private async findRuleIdsByRepo(orgId: string, repo: string): Promise<string[]> {
  const db = getDb();
  const matched = await db
    .select({ id: rules.id })
    .from(rules)
    .where(and(
      eq(rules.orgId, orgId),
      sql`(${rules.conditionConfig}->>'repo' = ${repo} OR ${rules.actionConfig}->>'repo' = ${repo})`,
    ));
  return matched.map((r) => r.id);
}
```

#### 3. Analytics endpoints
**File**: `apps/api/src/modules/analytics/analytics.controller.ts`
**Changes**: Accept optional `repo` query param on `getDashboard`, `getDashboardSummary`, `getPackAnalytics`, `getHeartbeat`

```typescript
@Get('dashboard')
async getDashboard(
  @Req() req: AuthenticatedRequest,
  @Query('period') period: string = '7d',
  @Query('repo') repo?: string,        // NEW
) {
  return this.analyticsService.getDashboard(req.user.orgId, period as Period, repo);
}
```

**File**: `apps/api/src/modules/analytics/analytics.service.ts`
**Changes**: Thread `repo` through all analytics methods

AnalyticsService already imports the `rules` table directly from `@tinyops/db` (line 2), so it can inline the same `findRuleIdsByRepo` private method without needing RulesService.

For `getDashboard(orgId, period, repo?)`: If `repo` is provided, call `this.findRuleIdsByRepo(orgId, repo)` to get matching rule IDs. Pass these to `getOverviewStats()` and `getTrend()`.
For `getOverviewStats(orgId, from, to?, ruleIds?)`: **Add optional `ruleIds` parameter** (currently only accepts `orgId, from, to`). When provided, add `inArray(executions.ruleId, ruleIds)` to the conditions array. Both the current-period and previous-period calls must receive the same `ruleIds`.
For `getTrend()`: Already accepts optional `ruleIds` at line 95 of analytics.service.ts. No signature change needed, just pass the pre-filtered IDs.
For `getDashboardSummary(orgId, repo?)`: Filter `allPackRules` result to only rules matching repo (using the same JSONB `->>'repo'` check) before building the zones map.
For `getPackAnalytics(orgId, packId, period, repo?)`: Filter `packRules` to only those matching repo before extracting rule IDs and computing stats.
For `getHeartbeat(orgId, limit, repo?)`: Filter `allPackRules` to only those matching repo before building the ruleIds array.

#### 4. API client updates
**File**: `apps/web/src/lib/api-client.ts`
**Changes**: Add optional `repo` param to affected methods

```typescript
getDashboardAnalytics: (period: AnalyticsPeriod = '7d', repo?: string) => {
  const params = new URLSearchParams({ period });
  if (repo) params.set('repo', repo);
  return request<DashboardAnalytics>(`/api/analytics/dashboard?${params}`);
},

getDashboardSummary: (repo?: string) => {
  const params = repo ? `?repo=${encodeURIComponent(repo)}` : '';
  return request<DashboardSummary>(`/api/analytics/dashboard-summary${params}`);
},

getPackAnalytics: (packId: string, period: AnalyticsPeriod = '7d', repo?: string) => {
  const params = new URLSearchParams({ period });
  if (repo) params.set('repo', repo);
  return request<PackAnalytics>(`/api/analytics/pack/${packId}?${params}`);
},

getHeartbeat: (limit = 50, repo?: string) => {
  const params = new URLSearchParams({ limit: String(limit) });
  if (repo) params.set('repo', repo);
  return request<HeartbeatResponse>(`/api/analytics/heartbeat?${params}`);
},

getExecutions: (filters?: ExecutionFilters & { repo?: string }) => {
  const params = new URLSearchParams();
  if (filters?.ruleId) params.set('ruleId', filters.ruleId);
  if (filters?.status) params.set('status', filters.status);
  if (filters?.repo) params.set('repo', filters.repo);
  if (filters?.page) params.set('page', String(filters.page));
  if (filters?.pageSize) params.set('pageSize', String(filters.pageSize));
  return request<PaginatedResponse<Execution>>(`/api/executions?${params}`);
},
```

### Tests (write alongside implementation):

#### Unit Tests:
- **findRuleIdsByRepo**: returns correct rule IDs for a given repo
- **findRuleIdsByRepo**: returns empty array when no rules match
- **findByOrgId with repo**: filters executions to rules matching repo
- **findByOrgId without repo**: returns all executions (backward compatible)
- **getDashboard with repo**: scopes stats and trend to repo's rules
- **getDashboardSummary with repo**: only includes pack rules targeting the repo
- **getPackAnalytics with repo**: filters pack rules by repo before computing stats
- **getHeartbeat with repo**: only returns events for repo's rules

#### Integration Tests:
- `GET /api/executions?repo=my-org/app` returns only executions for rules targeting that repo
- `GET /api/analytics/dashboard?period=7d&repo=my-org/app` returns scoped analytics
- `GET /api/analytics/dashboard-summary?repo=my-org/app` returns scoped zones
- All endpoints without `?repo` return full data (backward compatible)

### Success Criteria

#### Automated Verification:
- [x] All API tests pass
- [x] TypeScript compiles with no errors
- [x] Existing tests still pass (backward compatibility)

#### Manual Verification:
- [ ] `curl /api/executions?repo=my-org/app` returns filtered results
- [ ] `curl /api/executions` returns all results (unchanged)
- [ ] Analytics numbers match when filtered vs. manual count

---

## Phase 3: GlobalRepoSwitcher Component

### Overview
Build the dropdown switcher component with search, sections (Recent/All), health badges, keyboard navigation, and all edge states (zero repos, loading, stale repo).

### Implementation

#### 1. GlobalRepoSwitcher component
**File**: `apps/web/src/components/dashboard/global-repo-switcher.tsx` (new)
**Changes**: Full dropdown component

**Trigger anatomy:**
```
[FolderGit2 icon] my-org/ frontend-app [ChevronDown]
```
- Org name in `text-content-tertiary`, repo name in `text-content-primary font-medium`
- Bordered capsule: `rounded-lg px-2.5 py-1.5 border border-edge/40 hover:border-edge`
- When "All repos": show `All repositories` in `text-content-secondary`
- When repo-scoped: accent tint `bg-accent/5 border-accent/20`
- Truncate long names with `max-w-[200px] truncate` + full name in tooltip

**Dropdown anatomy:**
```
Width: 320px, max-height: 380px
Background: bg-surface-secondary border border-edge shadow-xl rounded-xl glass
```
- Auto-focused search input at top
- "All repositories" option with total count badge
- "RECENT" section (from useGitHubRepos recentRepos, max 5)
- "ALL REPOSITORIES" section with full list
- Current selection marked with accent dot
- "Manage repos" link at bottom (navigates to /integrations)
- Keyboard navigation: Arrow keys, Enter, Escape

**Edge states:**
- **Zero repos connected:** Trigger shows "Connect a repo" (dimmed), dropdown shows empty state with link to /integrations
- **Loading:** Trigger shows skeleton, dropdown shows shimmer rows
- **Single repo:** Dropdown shows that repo + "All repositories". Switcher still useful for toggling between scoped and aggregate views
- **Stale repo in URL/localStorage:** RepoContextProvider handles this (falls back to null, shows toast)
- **Very long repo names:** Truncate with ellipsis at 200px, show full name in tooltip

**Mobile (below `sm:` breakpoint):**
- Trigger truncates to repo short name only (no org prefix)
- Touch targets minimum 44x44pt
- **Bottom-sheet pattern (not top-anchored dropdown):** On mobile, the dropdown becomes a half-sheet sliding up from the bottom with a rounded top, backdrop overlay, and drag handle. This follows the Linear/GitHub mobile pattern and gives more thumb-reachable touch area:
  ```
  fixed bottom-0 inset-x-0 max-h-[70vh] rounded-t-2xl
  ```
  With a dark backdrop (`bg-black/50`). The search input remains auto-focused. Dismiss via swipe-down, backdrop tap, or Escape.
- **Swipe-to-dismiss implementation:** Use framer-motion's `drag="y"` with `dragConstraints={{ top: 0 }}`, `dragElastic={0.2}`, and an `onDragEnd` handler that closes if `offset.y > 100 && velocity.y > 500`. This gives momentum-aware dismissal with spring-back on partial swipes. ~10 lines of code.
- **Body scroll lock (iOS-safe):** Do NOT use raw `document.body.style.overflow = 'hidden'` which causes a scroll-to-top flicker on iOS Safari. Use the `position: fixed` + `top: -scrollY` pattern (as used by Radix Dialog): save current scrollY, set body to `position: fixed; top: -${scrollY}px; width: 100%`, restore on close. Or use a battle-tested library like `body-scroll-lock`.
- **Z-index:** Desktop dropdown uses `z-[var(--z-dropdown)]` (50) to render above LoadingBar/ConnectionBanner/PaymentBannerSlot below the header. Mobile bottom-sheet uses `z-[var(--z-dialog)]` (110) with backdrop.

**First-encounter discovery (multi-signal, not just a tooltip):**
- **Intro shimmer:** On first render when user has 2+ repos and has never interacted with the switcher, play a brief traveling gradient highlight across the trigger capsule (2s duration, once). This draws the eye without requiring conscious dismissal. Use `will-change: transform` and `translateX`-based animation (not `background-position`) on a pseudo-element for GPU compositing — avoids jank on the sticky header layer.
- **Pulsing chevron dot:** For the first session, show a small pulsing accent dot on the chevron (similar to a notification badge) that disappears after the user opens the switcher once.
- **Dashboard empty-state hint:** On dashboard pages that would benefit from scoping, show a banner: "You're viewing all repos. Select one to focus." Shown until first repo selection.
- Track interaction in localStorage `tinyops:repo-switcher-seen`. Auto-dismiss the shimmer after 2s. Dot persists until first open. Banner persists until first repo selection.
- If user later goes from 1 to 2+ repos (adds a second repo), re-trigger the shimmer once more.

**Keyboard shortcut discoverability:**
Show a subtle kbd hint in the dropdown footer: `⌘⇧R to open` next to the "Manage repos" link. This matches how the header search button shows `⌘K`.

**"Manage repos" link:** Navigate to `/integrations` (the integrations page where GitHub connection is managed). A `?highlight=github` param would require changes to the integrations page to handle scrolling/highlighting, which is out of scope. The direct link is sufficient.

#### 2. Repo health micro-badges + activity timestamps (in dropdown)
Each repo item in the dropdown shows:
- **Health dot** (tiny colored circle): Green (healthy), Amber (attention), Red (critical), Gray (no rules). Derived from `getDashboardSummary()` zone data — no new API call.
- **Last activity timestamp** (subtle, below repo name): "2 min ago", "3 days ago", etc. Derived from heartbeat data. Helps users choose between repos based on recency.
- **Dimmed org prefix**: When all repos share the same org, dim the org prefix in dropdown items (same `text-content-tertiary` treatment) and bold only the repo name. If repos span multiple orgs, show full names.

```
[green dot] my-org/ frontend-app          2 min ago
[amber dot] my-org/ api-server            3 hours ago
[gray  dot] my-org/ mobile-app            14 days ago (dimmed)
```

**Health data source:** `getDashboardSummary()` is only called by the Dashboard page, so the data is not available when the dropdown opens from other pages (e.g., `/rules`). Options:
- **(Recommended) Fetch on dropdown open with caching:** When the dropdown opens, fire a lightweight fetch of `getDashboardSummary()` (cached for 5 min in a module-level variable or the RepoProvider). This is one small API call on dropdown open, not on every page load. While loading, show a neutral gray shimmer pill (4px) in place of each health dot.
- Alternative: Only show health dots after dashboard data is loaded (graceful degradation with gray dots on first visit). Less ideal because power users who live on the Rules page would never see health dots.

**Loading state for health dots:** Show a subtle shimmer pill (4px wide, neutral color) while data is loading, matching the existing skeleton pattern.

**Empty state differentiation for zero repos:** Distinguish between "no integration connected" (show "Connect GitHub" CTA) and "integration connected but 0 repos found" (show "No repos found. Check your GitHub permissions or add repos to your organization.").

### Tests (write alongside implementation):

#### Unit Tests:
- Renders "All repositories" when activeRepo is null
- Renders org/repo format when activeRepo is set
- Shows accent tint when repo-scoped
- Dropdown opens on click with search auto-focused
- Search filters repos by name (fuzzy)
- Arrow keys navigate dropdown items
- Enter selects highlighted item
- Escape closes dropdown
- "All repositories" option calls setRepo(null)
- Repo selection calls setRepo(fullName)
- Zero repos shows empty state with integration link
- Long repo name truncates with tooltip

#### Integration Tests:
- Component renders inside Header and reads from RepoContext
- Selecting a repo updates URL and localStorage
- First-encounter tooltip shows for new users, dismisses permanently

### Success Criteria

#### Automated Verification:
- [x] Component renders without errors
- [x] TypeScript compiles
- [ ] Unit tests pass
- [x] Accessibility: aria-expanded, aria-haspopup, role="listbox", aria-selected

#### Manual Verification:
- [ ] Dropdown opens smoothly with spring animation
- [ ] Search filters repos instantly
- [ ] Keyboard navigation works (arrows, enter, escape)
- [ ] Mobile layout works (truncated trigger, full-width dropdown)
- [ ] First-encounter tooltip appears once, then never again

---

## Phase 4: Header Integration + Transition Animation

### Overview
Mount the GlobalRepoSwitcher in the header between the page title and the right-side controls. Add a scope indicator strip and content transition animation when repo changes.

### Implementation

#### 1. Header update
**File**: `apps/web/src/components/dashboard/header.tsx`
**Changes**: Add GlobalRepoSwitcher after page title, add scope indicator strip

**Remove the page title from the header.** Every page already has its own `<PageHeader>` inside the content area, so the header title is redundant. The repo switcher becomes the primary left-side element:

```tsx
// Header left section becomes:
<div className="flex items-center gap-2">
  <button /* mobile menu (lg:hidden) */ />
  <GlobalRepoSwitcher />
</div>
```

Layout becomes:
```
Left:  [MobileMenu] [RepoSwitcher]
Right: [Search/⌘K] [Notifications] [TimeAwareness]
```

This is cleaner — the header has one job on the left side (repo scope) and utilities on the right. Remove the `titles` lookup table, `getTitle()` function, and the `AnimatePresence` + `motion.h1` block from `header.tsx`.

**Scope indicator strip:** When a specific repo is active (not "All"), render a thin 2px gradient line below the header:
```tsx
{isRepoScoped && (
  <motion.div
    initial={{ scaleX: 0 }}
    animate={{ scaleX: 1 }}
    exit={{ scaleX: 0 }}
    transition={{ duration: 0.3, ease: 'easeOut' }}
    className="absolute bottom-0 left-0 right-0 h-0.5 bg-gradient-to-r from-transparent via-accent/40 to-transparent"
  />
)}
```

#### 2. Content transition animation (optimistic, non-destructive)
**File**: `apps/web/src/app/(dashboard)/layout.tsx`
**Changes**: Add a transition overlay on `<main>` only (NOT on DashboardContent which wraps Header, LoadingBar, ConnectionBanner, etc.)

**Critical:** Do NOT use key-based AnimatePresence on DashboardContent or its children. That would unmount/remount the Header, LoadingBar, ConnectionBanner, DowngradeModal, and the entire page component on every repo switch, destroying local state (scroll position, open modals, form inputs, tab selections).

Instead, use a **non-destructive opacity overlay** approach:
1. The switcher trigger updates **immediately** (optimistic) when the user selects a repo.
2. A semi-transparent overlay (opacity 0.15, accent-tinted pulse) fades over the `<main>` content area for ~300ms.
3. Individual pages detect the `activeRepo` change via `useEffect` deps and trigger their own data refetch.
4. As new data arrives, the page updates in-place (no unmount/remount). The overlay fades out.
5. Only show skeleton shimmer when a page has NO cached data for the new repo (first-time load).

```tsx
// In layout.tsx, wrap only <main>:
<main className="px-8 py-8 relative">
  <RepoTransitionOverlay />
  {children}
</main>
```

`RepoTransitionOverlay` is a small component that watches `activeRepo` changes and renders a brief pulse overlay:
```tsx
function RepoTransitionOverlay() {
  const { activeRepo } = useRepoContext();
  const [show, setShow] = useState(false);
  const prevRepo = useRef(activeRepo);

  useEffect(() => {
    if (prevRepo.current !== activeRepo) {
      setShow(true);
      prevRepo.current = activeRepo;
      const timer = setTimeout(() => setShow(false), 300);
      return () => clearTimeout(timer);
    }
  }, [activeRepo]);

  if (!show) return null;
  return (
    <motion.div
      initial={{ opacity: 0.15 }}
      animate={{ opacity: 0 }}
      transition={{ duration: 0.3 }}
      className="absolute inset-0 z-10 bg-accent/5 pointer-events-none rounded-xl"
    />
  );
}
```

Respect `prefers-reduced-motion`: skip the overlay animation entirely if reduced motion is preferred.

#### 3. Trigger glow pulse on switch
After a repo switch completes, the switcher trigger briefly pulses with a glow ring:
```tsx
// 0.6s ring animation using accent color
boxShadow: '0 0 0 3px rgba(var(--accent-base), 0.15)' → '0 0 0 0 rgba(var(--accent-base), 0)'
```

### Tests (write alongside implementation):

#### Unit Tests:
- Header renders GlobalRepoSwitcher between title and search
- Scope indicator strip appears when isRepoScoped is true
- Scope indicator strip hidden when "All repos" active
- Content transition triggers when activeRepo changes

### Success Criteria

#### Automated Verification:
- [x] Header renders correctly with switcher
- [x] TypeScript compiles
- [x] No layout shift when switcher appears/disappears

#### Manual Verification:
- [ ] Switching repos shows smooth overlay pulse on page content (no full unmount/remount)
- [ ] Scope indicator gradient strip appears/disappears smoothly
- [ ] Trigger glow pulse visible on switch
- [ ] Desktop dropdown renders above LoadingBar/ConnectionBanner (z-index correct)
- [ ] Mobile layout is correct (no overflow, proper truncation)
- [ ] Reduced motion preference is respected (overlay skipped)

---

## Phase 5: Per-Page Adoption

### Overview
Wire every dashboard page to read from `useRepoContext()` and pass the repo to API calls. Handle the "All repos" semantics per page and add repo-scoped empty states.

### Per-Page Semantics

| Page | "All repos" behavior | Repo-scoped behavior |
|------|---------------------|---------------------|
| Dashboard overview | Aggregate across all repos (current) | Filter zones, score, heartbeat to repo |
| PR Health | Show currently monitored repo (unchanged) | If filter matches active repo: normal. If mismatch: show banner |
| Cost Guard | Aggregate (current) | Filter pack rules + analytics to repo |
| Deploy Safety | Aggregate (current) | Filter pack rules + analytics to repo |
| Analytics | Aggregate (current) | Scope all metrics to repo |
| Rules list | Show all rules (current) | Pre-filter to repo, hide chip bar |
| Execution logs | Show all logs (current) | Filter to executions from repo's rules |
| Settings | Org-wide (no change) | N/A — ignores context |
| Schedules | Org-wide (no change) | N/A — ignores context |
| Integrations | Org-wide (no change) | N/A — ignores context |
| Approvals | Org-wide (no change) | N/A — ignores context |
| Policies | Show all policies (current) | Filter to policies where `repos` includes active repo, plus org-wide policies (`repos: []`) |
| Audit Log | Org-wide (no change) | N/A — ignores context |

### Immediate Refetch on Repo Change (usePoll fix)

**Critical:** Several dashboard pages use `usePoll()` for data fetching. The `usePoll` hook stores the fetch function in a ref (`fnRef.current = fn`) and only re-triggers on interval ticks or `enabled`/`intervalMs` changes. Changing `activeRepo` updates the function ref but does NOT trigger an immediate refetch. Users would see stale data from the previous repo until the next poll cycle (up to 60 seconds).

**Fix:** On every page that uses `usePoll`, add a `useEffect` that calls `refresh()` imperatively when `activeRepo` changes:

```tsx
const { activeRepo } = useRepoContext();
const { data, refresh } = usePoll(fetchFn, 30_000);

// Immediate refetch when repo changes
const prevRepo = useRef(activeRepo);
useEffect(() => {
  if (prevRepo.current !== activeRepo) {
    prevRepo.current = activeRepo;
    refresh();
  }
}, [activeRepo, refresh]);
```

**Which pages need which pattern:**

| Page | Data fetching | Fix |
|------|--------------|-----|
| Dashboard overview | `usePoll` | `useEffect` + imperative `refresh()` on activeRepo change |
| Execution logs | `usePoll` | `useEffect` + imperative `refresh()` on activeRepo change |
| Cost Guard | `usePoll` + `useEffect` period debounce | `useEffect` + imperative `refresh()` on activeRepo change (same as Dashboard) |
| Deploy Safety | `usePoll` + `useEffect` period debounce | `useEffect` + imperative `refresh()` on activeRepo change (same as Dashboard) |
| PR Health | `usePoll` | `useEffect` + imperative `refresh()` on activeRepo change |
| Analytics | **Plain `useCallback` + `useEffect` + `setInterval`** (NOT usePoll) | Add `activeRepo` to `fetchData`'s `useCallback` dependency array (`[period]` becomes `[period, activeRepo]`). The existing `useEffect(() => fetchData(true), [fetchData])` will auto-retrigger. No imperative refresh needed. |
| Rules | Client-side filtering (no API refetch needed) | Just re-filter the already-loaded rules array |
| Policies | Client-side filtering | Same as Rules |

**Critical rule:** Every fetch function passed to `usePoll` or `useCallback` that references `activeRepo` MUST include it in its dependency array. ESLint's `react-hooks/exhaustive-deps` rule will catch missing deps, but explicitly verify during implementation.

**Debounce rapid switching:** If a user rapidly clicks between repos, each click fires `refresh()` on every mounted page. Add a 150ms debounce on the repo-change-triggered refresh to coalesce rapid switches into a single API call per page:

```tsx
const debounceRef = useRef<NodeJS.Timeout>();
useEffect(() => {
  if (prevRepo.current !== activeRepo) {
    prevRepo.current = activeRepo;
    clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => refresh(), 150);
  }
  return () => clearTimeout(debounceRef.current);
}, [activeRepo, refresh]);
```

### Scope Badge on Page Content

When a repo is scoped, add a persistent scope chip near each page's content header (below the sticky header, inside the page content area). This follows the Datadog pattern:

```
[PageHeader: "Dashboard"]                    [Filtered: my-org/frontend-app  ×]
```

The `×` button calls `setRepo(null)` to clear the filter. This provides:
1. In-content confirmation that data is filtered (not just the header indicator)
2. A direct affordance to clear the scope without scrolling to the header
3. Clear communication on org-wide pages: instead of the scope chip, show "Showing org-wide data — repo filter does not apply to this page"

Implement as a shared `<ScopeBadge />` component used by all filterable pages. On org-wide pages (Settings, Schedules, Integrations, Approvals, Audit Log), render a dimmed notice instead.

### Analytics Chart Labels

When repo-scoped, chart titles and stat labels should include the active filter. For example:
- "Executions (7d)" becomes "Executions — my-org/frontend-app (7d)"
- Or add a subtitle line: "Showing: my-org/frontend-app"

This confirms to the user that the chart data reflects their filter, not aggregate data.

### Empty State CTAs

When repo-scoped and a page/zone has no data, empty states should include a contextual CTA, not just a description:
- "No Cost Guard activity for **my-org/frontend-app**. [Create a cost rule for this repo →]" (links to `/rules/new` with repo pre-filled)
- "No execution logs for **my-org/frontend-app**. [View all repos →]" (calls `setRepo(null)`)

### Prerequisite: Refactor all `router.replace` calls to additive URLSearchParams

**Do this BEFORE wiring `?repo=` into any page.** Four pages currently use destructive `router.replace('?period=${p}')` which will silently strip `?repo=` from the URL when a user toggles the period dropdown:

| File | Line | Current | Fix |
|------|------|---------|-----|
| `dashboard/page.tsx` | 65 | `router.replace(\`?period=${p}\`)` | Use additive `URLSearchParams` |
| `cost-guard/page.tsx` | 62 | `router.replace(\`?period=${p}\`)` | Use additive `URLSearchParams` |
| `deploy-safety/page.tsx` | 158 | `router.replace(\`?period=${p}\`)` | Use additive `URLSearchParams` |
| `pr-health/page.tsx` | 61 | `router.replace(\`?period=${p}\`)` | Use additive `URLSearchParams` |

**Fix pattern** (reference: `audit-log/page.tsx` already uses this correctly):
```tsx
function setPeriod(p: string) {
  const params = new URLSearchParams(window.location.search);
  params.set('period', p);
  router.replace(`?${params}`, { scroll: false });
}
```

This preserves `?repo=` and any other existing params. Add unit tests verifying both params coexist: `?period=7d&repo=my-org/app` stays intact after toggling period.

### Implementation

#### 1. Dashboard overview page
**File**: `apps/web/src/app/(dashboard)/dashboard/page.tsx`
**Changes**: Read `activeRepo` from context, pass to API calls

```tsx
const { activeRepo } = useRepoContext();

// Pass repo to all data-fetching calls:
apiClient.getDashboardSummary(activeRepo ?? undefined)
apiClient.getDashboardAnalytics(period, activeRepo ?? undefined)
apiClient.getHeartbeat(50, activeRepo ?? undefined)
```

Add repo to the dependency array of fetch effects so data refetches on repo change.

When repo-scoped and a zone has no data, show: "No [zone] activity for **my-org/frontend-app**"

#### 2. PR Health page
**File**: `apps/web/src/app/(dashboard)/dashboard/pr-health/page.tsx`
**Changes**: Read `activeRepo` from context, show mismatch banner

PR Health already knows its `activeMonitoringRepo` from `getPrHealthStatus()`. Compare with `activeRepo`:

```tsx
const { activeRepo } = useRepoContext();
const activeMonitoringRepo = status?.repo; // from server

const isMismatch = activeRepo && activeMonitoringRepo && activeRepo !== activeMonitoringRepo;
```

When mismatched, show an inline banner above the PR Health content:
```
"PR Health is monitoring [activeMonitoringRepo]. Switch to match your filter?"
[Switch to {activeRepo}] [Dismiss]
```

Clicking "Switch" triggers the existing `startPrSwitch(activeRepo)` flow through RepoSwitchConfirm.

Also pass `activeRepo` to `getPackAnalytics()` call so the trend/stats reflect the filtered repo.

#### 3. Cost Guard page
**File**: `apps/web/src/app/(dashboard)/dashboard/cost-guard/page.tsx`
**Changes**: Read `activeRepo`, pass to `getPackStatus()` and `getPackAnalytics()`

```tsx
const { activeRepo } = useRepoContext();

apiClient.getPackAnalytics(COST_GUARD_PACK_ID, period, activeRepo ?? undefined)
```

#### 4. Deploy Safety page
**File**: `apps/web/src/app/(dashboard)/dashboard/deploy-safety/page.tsx`
**Changes**: Same pattern as Cost Guard

```tsx
const { activeRepo } = useRepoContext();

apiClient.getPackAnalytics(DEPLOY_SAFETY_PACK_ID, period, activeRepo ?? undefined)
```

#### 5. Analytics page
**File**: `apps/web/src/app/(dashboard)/dashboard/analytics/page.tsx`
**Changes**: Read `activeRepo`, pass to `getDashboardAnalytics()`

```tsx
const { activeRepo } = useRepoContext();

apiClient.getDashboardAnalytics(period, activeRepo ?? undefined)
```

#### 6. Rules page
**File**: `apps/web/src/app/(dashboard)/rules/page.tsx`
**Changes**: Read `activeRepo` from global context, use it as the repo filter source

**Key change:** The rules page currently manages its own `?repo=` URL param via `searchParams.get('repo')` and `window.history.replaceState`. This creates a conflict with the global context which also uses `?repo=`.

**Resolution:** The global context OWNS `?repo=`. The rules page:
- Reads `activeRepo` from `useRepoContext()` instead of `searchParams.get('repo')`
- When global repo is set: chip bar is hidden (already filtered globally), the page pre-filters rules to that repo
- When global repo is null ("All"): chip bar appears as it does today, but uses `setRepo()` from context instead of local `window.history.replaceState`

```tsx
const { activeRepo, setRepo } = useRepoContext();

// Replace local repoFilter state with global context:
const repoFilter = activeRepo;

// Chip bar visibility:
{!activeRepo && repoGroups.length > 1 && (
  <div className="chip-bar">...</div>
)}

// Chip click handler:
onClick={() => setRepo(repo === activeRepo ? null : repo)}
```

This eliminates the dual-control confusion: when a global repo is set, the chip bar disappears. When "All repos" is active, the chip bar appears and clicking a chip sets the global context (which updates the URL and persists).

#### 7. Policies page
**File**: `apps/web/src/app/(dashboard)/policies/page.tsx`
**Changes**: Read `activeRepo`, filter policies to those targeting the selected repo

The Policies page has a `repos: string[]` field on every policy. When repo-scoped, filter to policies where `repos` includes the active repo OR `repos` is empty (org-wide policies that apply everywhere):

```tsx
const { activeRepo } = useRepoContext();

const filtered = policies.filter((p) => {
  if (!activeRepo) return true; // "All repos" — show everything
  return p.repos.length === 0 || p.repos.includes(activeRepo);
});
```

This is client-side filtering (policies are already fetched). The coverage bar should also recalculate based on the filtered view.

#### 8. Execution logs page
**File**: `apps/web/src/app/(dashboard)/logs/page.tsx`
**Changes**: Read `activeRepo`, pass to `getExecutions()`

```tsx
const { activeRepo } = useRepoContext();

const fetchExecutions = useCallback(
  () => apiClient.getExecutions({
    status: statusFilter === 'all' ? undefined : statusFilter as 'success',
    repo: activeRepo ?? undefined,    // NEW
    pageSize: 50,
  }),
  [statusFilter, activeRepo],         // Add activeRepo to deps
);
```

Also add a "Repo" column to the log table when in "All repos" mode:
```tsx
// Grid template:
const gridCols = activeRepo
  ? 'grid-cols-[1fr_auto_auto_auto_32px]'           // current
  : 'grid-cols-[1fr_auto_auto_auto_auto_32px]';     // + repo column

// In the header row, add:
{!activeRepo && <span>Repo</span>}

// In each log row, add:
{!activeRepo && <span className="text-xs text-content-tertiary truncate max-w-[140px]">{getRuleRepo(log)}</span>}
```

**Note on getRuleRepo for logs:** The rules page's `getRuleRepo` operates on `RuleRow` objects with pre-extracted `conditionRepo`/`actionRepo` fields. Log entries don't have these fields — they only have `ruleId`. To show the repo for a log entry, cross-reference via `useRulesData()` (already used in the logs page for rule names at line 172). Extend the `RulesDataProvider` to also store each rule's repo, or resolve it at render time:

```tsx
const { ruleMap } = useRulesData();

function getLogRepo(log: LogEntry): string | null {
  const rule = ruleMap.get(log.ruleId);
  if (!rule) return null;
  // ruleMap entries need conditionConfig/actionConfig or pre-extracted repo
  return rule.repo ?? null;
}
```

This requires extending `RuleData` in `use-rules-data.tsx` to include `repo: string | null` (extracted from conditionConfig/actionConfig when rules are fetched).

### Tests (write alongside implementation):

#### Unit Tests:
- Dashboard page passes repo to API calls when scoped
- Dashboard page passes undefined when "All repos"
- Dashboard page triggers immediate refresh (not waiting for poll) when activeRepo changes
- PR Health shows mismatch banner when global filter differs from monitoring repo
- PR Health hides mismatch banner when they match
- Cost Guard and Deploy Safety pass repo to getPackAnalytics when scoped
- Analytics page passes repo to getDashboardAnalytics when scoped
- Rules page hides chip bar when global repo is set
- Rules page shows chip bar when "All repos" active
- Policies page filters to policies containing active repo in their `repos` array
- Policies page shows org-wide policies (repos=[]) regardless of filter
- Logs page includes repo param in API call when scoped
- Logs page shows repo column when "All repos" active, resolves repo via ruleMap
- Logs page triggers immediate refresh when activeRepo changes
- ScopeBadge renders with repo name and clear button when scoped
- ScopeBadge renders org-wide notice on Settings/Schedules/Integrations pages
- Empty states include contextual CTA (create rule, view all repos)

#### Integration Tests:
- Switching global repo triggers immediate data refetch on each page (no 60s wait)
- Empty states show correct messaging with repo name and action link
- Scope badge clear button resets to "All repos"
- Org-wide pages show "org-wide data" notice when repo filter is active

### Success Criteria

#### Automated Verification:
- [x] All pages compile without errors
- [ ] Unit tests pass for each page
- [x] No regressions in existing functionality

#### Manual Verification:
- [ ] Dashboard: switching repo filters zones and metrics immediately (no 60s wait)
- [ ] PR Health: mismatch banner appears when filter differs from monitored repo
- [ ] Cost Guard: analytics scoped to repo
- [ ] Deploy Safety: analytics scoped to repo
- [ ] Analytics: all charts and stats scoped to repo, chart labels reflect filter
- [ ] Rules: chip bar hidden when repo-scoped, visible when "All"
- [ ] Policies: filtered to policies targeting selected repo + org-wide policies
- [ ] Logs: filtered to repo's rules, repo column visible in "All" mode
- [ ] Each page refetches data immediately when repo changes (no stale data flash)
- [ ] Empty states show repo name and contextual CTA (create rule / view all)
- [ ] Scope badge visible on each filterable page with clear (×) button
- [ ] Org-wide pages (Settings, Schedules, etc.) show "org-wide data" notice when repo filter is active
- [ ] Toggling period dropdown on Dashboard, Cost Guard, Deploy Safety, PR Health preserves ?repo= param
- [ ] Rapid repo switching (3 clicks in 500ms) results in only 1 API call per page (debounce working)
- [ ] Analytics page refetches immediately when repo changes (useCallback deps correct)

---

## Phase 6: Command Palette + Keyboard Shortcut

### Overview
Add "Switch Repository" commands to the command palette and register `Cmd+Shift+R` as a dedicated shortcut to open the switcher dropdown.

### Implementation

#### 1. Command palette integration
**File**: `apps/web/src/components/command-palette/command-palette.tsx`
**Changes**: Add dynamic "Repository" command group

The commands array currently uses static entries. Add a new group "Repository" with dynamic entries from the repo list.

**First, update the `Command` interface** to include the new group:
```tsx
interface Command {
  id: string;
  label: string;
  icon: typeof LayoutDashboard;
  group: 'Navigation' | 'Repository' | 'Actions' | 'Quick Access' | 'Settings';  // ADD 'Repository'
  action: () => void;
}
```

**Then add dynamic repo commands (capped to avoid overwhelming the palette):**

```tsx
// At the top of CommandPalette component:
// Read repos from context (single data source, no duplicate API calls)
const { activeRepo, setRepo, repos, recentRepos } = useRepoContext();

// Cap to 5 recent repos by default. Only show full list when query matches repo patterns.
const isRepoQuery = query.includes('/') || query.toLowerCase().startsWith('switch');
const displayRepos = isRepoQuery ? repos : recentRepos.slice(0, 5);

const repoCommands: Command[] = [
  {
    id: 'repo-all',
    label: activeRepo ? 'Switch to: All repositories' : 'All repositories (active)',
    icon: FolderGit2,
    group: 'Repository',
    action: () => { setRepo(null); close(); },
  },
  ...displayRepos.map((repo) => ({
    id: `repo-${repo.fullName}`,
    label: repo.fullName === activeRepo
      ? `${repo.fullName} (active)`
      : `Switch to: ${repo.fullName}`,
    icon: FolderGit2,
    group: 'Repository',
    action: () => { setRepo(repo.fullName); close(); },
  })),
  // If showing capped list and there are more repos, add a "See all" action
  // Uses Cmd+Shift+R shortcut to open the GlobalRepoSwitcher (avoids cross-component imperative bridge)
  ...(!isRepoQuery && repos.length > 5 ? [{
    id: 'repo-see-all',
    label: `See all ${repos.length} repositories... (⌘⇧R)`,
    icon: FolderGit2,
    group: 'Repository' as const,
    action: () => {
      close();
      // Dispatch the same keyboard event that GlobalRepoSwitcher listens for
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'R', metaKey: true, shiftKey: true }));
    },
  }] : []),
];

// Merge into commands:
const allCommands = [...commands, ...repoCommands];

// Add 'Repository' to groups:
const groups = ['Navigation', 'Repository', 'Actions', 'Quick Access', 'Settings'] as const;
```

Mark the currently active repo with "(active)" suffix. The capping prevents the palette from being overwhelmed by 30+ repo entries — full search is available by typing a `/` or "switch".

#### 2. Keyboard shortcut: Cmd+Shift+R
**File**: `apps/web/src/components/dashboard/global-repo-switcher.tsx`
**Changes**: Register Cmd+Shift+R to open the switcher dropdown

```tsx
useEffect(() => {
  const handler = (e: KeyboardEvent) => {
    if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key === 'R') {
      e.preventDefault();
      setOpen(true);
    }
  };
  window.addEventListener('keydown', handler);
  return () => window.removeEventListener('keydown', handler);
}, []);
```

This reuses the same shortcut as the existing PR Health RepoSwitcher. **Remove the PR Health RepoSwitcher's Cmd+Shift+R handler in this same phase** (not Phase 7) to avoid a collision window where both handlers fire simultaneously. Update `apps/web/src/components/pr-health/repo-switcher.tsx` lines 111-121 to remove the keyboard event listener for Cmd+Shift+R.

#### 3. Shortcut help update
**File**: `apps/web/src/hooks/use-global-shortcuts.ts` or the ShortcutHelp component
**Changes**: Add `⌘⇧R Switch repository` to the shortcuts help modal

### Tests (write alongside implementation):

#### Unit Tests:
- Command palette includes "Switch to: All repositories" command
- Command palette includes dynamic repo commands
- Searching "switch repo" in palette filters to repo commands
- Selecting a repo command calls setRepo() and closes palette
- Cmd+Shift+R opens the switcher dropdown

### Success Criteria

#### Automated Verification:
- [x] Command palette renders repo commands
- [x] TypeScript compiles
- [ ] Tests pass

#### Manual Verification:
- [ ] Cmd+K then typing repo name shows matching repos
- [ ] Selecting a repo from palette switches context globally
- [ ] Cmd+Shift+R opens the switcher dropdown directly
- [ ] Active repo shows checkmark or "(active)" in palette

---

## Phase 7: Migration and Cleanup

### Overview
Remove redundant per-page repo selectors, update PR Health to read from global context, clean up the `?repo=` URL param ownership, and handle plan/pricing interaction.

### Implementation

#### 1. PR Health RepoSwitcher integration
**File**: `apps/web/src/components/pr-health/repo-switcher.tsx`
**Changes**: Read default from global context, remove Cmd+Shift+R shortcut

The PR Health RepoSwitcher stays (it handles operational switching with cooldowns, confirmation, scan progress). But now:
- On mount, if `activeRepo` from context differs from `currentRepo` prop and both are non-null, pre-select the global repo in the picker
- Cmd+Shift+R keyboard handler already removed in Phase 6
- Keep the cooldown, billing messaging, and all operational logic unchanged

```tsx
const { activeRepo } = useRepoContext();

// When popover opens, if global context has a repo and it differs from current:
useEffect(() => {
  if (activeRepo && activeRepo !== currentRepo) {
    setSelectedRepo(activeRepo);
  }
}, [activeRepo, currentRepo]);
```

#### 2. Rules page chip bar cleanup
**File**: `apps/web/src/app/(dashboard)/rules/page.tsx`
**Changes**: Already handled in Phase 5. Verify:
- `repoFilter` reads from `useRepoContext()` instead of local `searchParams.get('repo')`
- `updateRepoFilter()` uses `setRepo()` instead of `window.history.replaceState`
- Chip bar hidden when `activeRepo` is set
- Remove the local `repoFilter` state variable and `updateRepoFilter` function

#### 3. Plan/pricing interaction
**File**: `apps/web/src/components/dashboard/global-repo-switcher.tsx`
**Changes**: Add plan-aware messaging in the dropdown

The global switcher is a **view filter** and works on all plans. It doesn't trigger operational changes. However, add contextual messaging:
- Free plan with 1 protected repo: show a subtle badge next to the protected repo: "Protected" with a shield icon. Other repos show dimmed with "Not protected" and a link to upgrade.
- This reuses the `maxProtectedRepos` from `PLAN_LIMITS` and the billing status from `useBillingStatus()`.

#### 4. Remove duplicated URL param writes
Audit all pages for direct `?repo=` URL manipulation:
- `apps/web/src/app/(dashboard)/rules/page.tsx`: Replace `window.history.replaceState` calls for `?repo=` with `setRepo()` from context (done in Phase 5)
- Verify no other pages write `?repo=` directly

#### 5. Shared utility: getRuleRepo + RulesDataProvider extension
**File**: `apps/web/src/lib/rule-utils.ts` (new or add to existing utils)
**Changes**: Extract repo from rule conditionConfig/actionConfig

```typescript
export function getRuleRepo(rule: { conditionConfig?: unknown; actionConfig?: unknown }): string | null {
  const cc = rule.conditionConfig as Record<string, unknown> | null;
  const ac = rule.actionConfig as Record<string, unknown>;
  const repo = cc?.repo ?? ac?.repo;
  return typeof repo === 'string' ? repo : null;
}
```

This is already implemented inline in the rules page (lines 78-79). Extract it for use in the rules page.

**For the logs page repo column:** Log entries have `ruleId` but NOT `conditionConfig`/`actionConfig`. The logs page already uses `useRulesData()` for rule names. Extend `RuleData` in `use-rules-data.tsx` to include `repo: string | null`:

```typescript
interface RuleData {
  name: string;
  id: string;
  scheduleGuard: unknown;
  mode: string;
  lastStatus: string | null;
  repo: string | null;            // NEW: extracted from conditionConfig/actionConfig
}
```

Populate `repo` when rules are fetched using `getRuleRepo()`. Then the logs page resolves repo via `ruleMap.get(log.ruleId)?.repo`.

**Implementation detail for `use-rules-data.tsx`:** In the `fetchRules` callback, the API response (`apiClient.getRules()`) returns `Rule` objects that include `conditionConfig` and `actionConfig` fields (confirmed: the `Rule` type in `@tinyops/shared` includes these JSONB fields, and the `/api/rules` endpoint returns the full rule object from Drizzle `select()`). Extract repo during mapping:

```tsx
const mapped = rules.map((r) => ({
  name: r.name,
  id: r.id,
  scheduleGuard: r.scheduleGuard,
  mode: r.mode,
  lastStatus: r.lastStatus,
  repo: getRuleRepo(r),  // NEW: extract from conditionConfig/actionConfig
}));
```

Add a unit test verifying `getRuleRepo` returns the correct repo from actual API response shapes (test both conditionConfig.repo and actionConfig.repo variants).

### Tests (write alongside implementation):

#### Unit Tests:
- PR Health RepoSwitcher pre-selects global repo on open
- PR Health RepoSwitcher no longer handles Cmd+Shift+R
- Rules page chip bar hidden when global repo is set
- getRuleRepo extracts repo from conditionConfig
- getRuleRepo extracts repo from actionConfig when conditionConfig has none
- getRuleRepo returns null when no repo in either config

#### Integration Tests:
- Full flow: select repo globally → navigate through Dashboard, Rules, Policies, Logs, Analytics → all show filtered data
- Deselect repo ("All") → all pages show unfiltered data
- Share URL with `?repo=` → recipient sees filtered view
- Recipient without access to shared repo sees differentiated toast and falls back to "All"
- PR Health mismatch banner appears when filter differs from monitored repo
- PR Health switch flow still works (cooldown, confirmation, progress)
- Scope badge × button on any page clears the global filter

### Success Criteria

#### Automated Verification:
- [x] All tests pass
- [x] TypeScript compiles across entire web app
- [x] No duplicate `?repo=` URL param writes
- [ ] Linting passes

#### Manual Verification:
- [ ] Full user journey: connect 3 repos → select one → verify Dashboard, PR Health, Cost Guard, Deploy Safety, Analytics, Rules, Policies, Logs all filter correctly → share URL → verify recipient sees same view
- [ ] PR Health: switch monitoring repo via the mismatch banner → cooldown and scan flow works
- [ ] Rules: chip bar appears in "All" mode, disappears when repo-scoped
- [ ] Policies: filters to policies targeting selected repo + org-wide policies
- [ ] Logs: repo column appears in "All" mode, hidden when repo-scoped
- [ ] Mobile: switcher truncates, bottom-sheet dropdown slides up, touch targets 44pt
- [ ] First-encounter: shimmer plays on trigger, pulsing dot on chevron, dashboard hint banner
- [ ] Stale repo: set localStorage to deleted repo → differentiated toast → falls back to "All"
- [ ] Zero repos: switcher shows "Connect a repo" → links to integrations
- [ ] Plan messaging: free plan shows "Protected" badge on active repo
- [ ] Scope badge: visible on every filterable page, × clears filter
- [ ] Org-wide pages: show "org-wide data" notice when repo filter is active
- [ ] Cross-tab: switch repo in Tab A, Tab B updates with subtle toast
- [ ] URL params: toggling period/status/sort preserves ?repo= and vice versa
- [ ] Kbd hint: dropdown footer shows ⌘⇧R
- [ ] Header shows [RepoSwitcher] on left, no page title (removed — pages have their own headers)

---

## Testing Strategy

Tests are integrated into each phase above (TDD approach). Summary of test layers:

**Unit tests (per phase):**
- Phase 1: RepoContextProvider state management, URL sync, localStorage persistence
- Phase 2: API service methods with repo filtering, backward compatibility
- Phase 3: GlobalRepoSwitcher UI states, keyboard navigation, edge cases
- Phase 5: Per-page API call wiring, conditional rendering
- Phase 6: Command palette dynamic commands
- Phase 7: Migration correctness, shared utilities

**Integration tests:**
- End-to-end repo switching flow across pages
- URL sharing between users
- PR Health mismatch detection and switch flow
- API backward compatibility (no `?repo` param = all data)

## Performance Considerations

- **Rule ID pre-filtering**: The `findRuleIdsByRepo()` approach uses a SQL-level `conditionConfig->>'repo'` / `actionConfig->>'repo'` filter. For typical orgs (5-50 rules), this is <1ms. For 500+ rules, consider adding a GIN index on the JSONB columns. Not needed at current scale.
- **API calls on repo switch**: Each page refetches data immediately when the repo changes (via `useEffect` watching `activeRepo` that calls `refresh()`). The optimistic overlay (300ms accent pulse on `<main>`) masks perceived latency. Pages that use `usePoll()` get an imperative `refresh()` call rather than waiting for the next poll cycle.
- **Dropdown virtualization**: For orgs with 30+ repos, the dropdown list should be virtualized (react-window or similar). The initial implementation uses a simple scrollable list with `max-h-[380px]`. Add virtualization as a follow-up if performance degrades with large repo counts.
- **useGitHubRepos single instance**: The `RepoProvider` calls `useGitHubRepos()` once and exposes repos on the context. Both the GlobalRepoSwitcher and CommandPalette read from `useRepoContext()` (not independent `useGitHubRepos()` calls), avoiding duplicate API calls and cache divergence. The hook's 5-min cache still applies.

## Migration Notes

- **Backward compatibility**: All API changes are additive (optional `?repo` param). No breaking changes.
- **URL param conflict**: The rules page's local `?repo=` param is absorbed by the global context. Users with bookmarked rules URLs including `?repo=` will see those URLs work correctly (the global context reads the param on mount).
- **Additive URL param writes**: All `router.replace` and `router.push` calls across the dashboard must use additive URLSearchParams manipulation (read existing params, modify target param, write back). Audit pages that use `router.replace('?period=${p}')` (e.g., dashboard overview, analytics) — these must be refactored to preserve `?repo=` and other params.
- **localStorage migration**: The existing `tinyops:recent-repos` key (used by useGitHubRepos) is preserved. The new `tinyops:active-repo` key coexists without conflict.
- **PR Health localStorage**: The existing `tinyops:last-repo-switch` and `tinyops:repo-switch-count` keys are preserved for analytics tracking.

## References

- Original issue: GitHub #191
- Business review: `.context/business-review-191.md`
- UX review: `.context/ux-review-191.md`
- Consumer review: `.context/consumer-review-191.md`
- Existing repo switcher plan: `docs/projects/repo-switcher/implementation-plan.md`
- Similar implementation (SidebarProvider): `apps/web/src/contexts/sidebar-context.tsx`
- useGitHubRepos hook: `apps/web/src/hooks/use-github-repos.ts`
- PR Health RepoSwitcher: `apps/web/src/components/pr-health/repo-switcher.tsx`
- Executions schema: `packages/db/src/schema/executions.ts`
- Analytics service: `apps/api/src/modules/analytics/analytics.service.ts`
