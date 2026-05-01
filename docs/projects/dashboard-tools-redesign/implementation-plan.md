## AI Context Summary

- **Purpose**: Redesign the dashboard Tools section (Rules, Schedules, Activity, Approvals) to be premium, usable, and fully connected
- **Use When**: Implementing any changes to the Tools section pages for issue #38
- **Key Components**: Rules page, Schedules page, Logs/Activity page, Approvals page, Sidebar badges, StatBar, PageHeader, ScheduleTimeline, CommandPalette, OpsPulse
- **Critical Dependencies**: API client (api-client.ts), shared UI components (Badge, Table, Tabs, Tooltip, StatusPulse, MiniSparkline), usePoll hook, usePermissions hook, useCommandPalette hook
- **Common Patterns**: usePoll for data fetching, StaggerList/StaggerItem for animations, PageTransition for pages, CVA for variants, compound components, status dots (never border-l accents)
- **Related Files**: UX Review and Consumer Review findings in conversation context, `apps/web/src/app/(dashboard)/`, `apps/web/src/components/`

# Dashboard Tools Section Redesign - Implementation Plan

## Skills To Be Used

- **manage-tests**: Use when implementing test files in all phases to ensure tests follow established standards

## Overview

Redesign the four Tools section pages (All Rules, Schedules, Activity/Logs, Approvals) from "functional but disconnected" to "premium, connected, and instantly useful." This incorporates all 35 original findings from the UX and Consumer reviews, plus all findings from the senior engineer review, consumer review, UX review, and independent validation of the plan itself. Nothing is deferred except live streaming (requires backend WebSocket/SSE).

The strategy: build shared infrastructure first (StatBar, PageHeader, timeline, rule data hook, motion spec), then upgrade each page in order of impact, then add cross-cutting features (sidebar badges, command palette, Ops Pulse).

## Current State Analysis

### Key Discoveries

- **API surface is mostly sufficient**: `getRules()` returns names + `scheduleGuard`, `getApprovals(status)` supports history queries (paginated), `getExecutions()` has ruleId but not rule name, `getDashboardAnalytics()` has aggregate stats, `getHeartbeat()` returns pack-level events `{ events: [{ timestamp, type, packId }] }` (no rule names). One lightweight endpoint needed for sidebar badge counts.
- **Rich UI component library exists**: `StatCard`, `MiniSparkline`, `TrendDelta`, `StatusPulse`, `Tooltip`, `InfoTooltip`, `Table` (compound with sorting), `Tabs` (with animated indicator), `Badge` (with dot prop), `EmptyState`, `Skeleton`, `ContentReveal`, `CommandPalette` (hook + basic UI).
- **Tabs component API**: Props are `tabs: { id: string; label: string }[]`, `activeTab`, `onTabChange` (not `onChange`), `variant`, `size`, and required `children: ReactNode`. The `Tab` interface has no `count` prop. The component renders `children` inside `role="tabpanel"` divs. To maintain proper ARIA associations, render tab content as conditional `children` inside `<Tabs>` (matching existing patterns in `rules/[id]/page.tsx` and `policies/[id]/page.tsx`), NOT externally.
- **`getApprovals` client signature**: Currently `getApprovals(status?: string)` with no pagination params. The backend supports `?page=X&pageSize=Y` query params. The client method must be extended to `getApprovals(status?: string, opts?: { page?: number; pageSize?: number })` before Phase 5.
- **Banned pattern present**: `logs/page.tsx:293` uses `border-l-2 border-l-purple-500/30`. Must replace with background tint.
- **Logs show rule IDs**: `logs/page.tsx:166` maps `e.ruleId` to `ruleName`. Must resolve via rules list.
- **CSV export bug**: `logs/page.tsx:189` exports `logs` instead of `filtered`.
- **Approval history exists in DB**: `approvals` table has `status`, `resolvedAt`, `resolvedBy` fields. `getApprovals(status)` supports filtering by 'approved', 'denied', 'expired'. Response is paginated: `{ data, page, pageSize }`.
- **HeartbeatResponse shape**: Returns `{ events: HeartbeatEvent[] }` where each event has `{ timestamp, type, packId }`. Events are pack-level, NOT rule-level. No rule names or ruleIds in heartbeat.
- **No WebSocket/SSE endpoints**: Real-time features must use polling. `usePoll` hook handles stale detection after 3+ failures.
- **Suspense requirement**: Next.js App Router requires a `<Suspense>` boundary when using `useSearchParams()`. The rules page already does this (line 211-216). Logs and schedules pages do NOT.
- **Schedules child components are self-contained**: `BusinessHoursEditor` and `FreezeWindowList` fetch their own data and manage their own editing/saving state. Lifting data up would break their encapsulation.

### Existing Patterns to Preserve

- Rules page repo filtering with scrollable chip bar, gradient fades, keyboard navigation
- Approvals keyboard shortcuts (A/D/J/K) with progressive disclosure toast
- Optimistic updates with rollback on approvals
- Stale data banners on polled pages via `usePoll` + `StaleDataBanner`
- Shadow run visibility toggle on logs
- Delete confirmation with spring animation
- `PageTransition` wrapper on all pages
- `StaggerList`/`StaggerItem` for list animations

## What We're NOT Doing

- No database migrations
- No WebSocket/SSE implementation (polling is sufficient at current scale)
- No changes to the rule builder or rule detail page
- No changes to the audit log page
- No changes to authentication or permission models
- No changes to the main dashboard overview page

### One Lightweight Backend Addition

The sidebar needs a failing-rules count without fetching the full `getRules()` payload (which includes yamlSource, configs, etc.) every 60 seconds. We need one lightweight endpoint:

**`GET /api/rules/health-counts`** returning `{ failing: number; disabled: number; total: number }`

This is a simple DB query (`SELECT mode, lastStatus, COUNT(*) FROM rules WHERE orgId = ? GROUP BY mode, lastStatus`) with no new tables or migrations. Without this, the sidebar would fetch 50-200KB of full rule data every 60 seconds for every user on every page.

### Required API Client Changes

Before implementation begins, update `apps/web/src/lib/api-client.ts`:

1. **Add `getRuleHealthCounts`**: New method calling `GET /api/rules/health-counts`
2. **Extend `getApprovals` signature**: Add pagination options: `getApprovals(status?: string, opts?: { page?: number; pageSize?: number })` — the backend already supports these query params
3. **Note**: `setRuleMode(id, mode)` already exists at line 134. Bulk operations must use this (not `toggleRule`) to set an explicit target state.

## Shared Motion Spec

All new components use these named timing constants (matching `apps/web/src/components/ui/motion.tsx`):

| Animation | Duration | Easing | Use |
|-----------|----------|--------|-----|
| Entrance | 300ms | `[0.25, 0.46, 0.45, 0.94]` (ease-out) | Page sections, cards |
| Exit | 200ms | `[0.25, 0.46, 0.45, 0.94]` | Removing items |
| Expand/Collapse | 250ms | `[0.25, 0.46, 0.45, 0.94]` | Context preview, details |
| Float-in | spring `{ damping: 25, stiffness: 400 }` | spring | Floating action bars |
| Stagger offset | 60ms per item | - | Lists of items |
| Micro (hover/active) | 150ms | ease-out | Button states, sort indicators |

**All animations MUST respect `prefers-reduced-motion: reduce`** by using `useReducedMotion()` from framer-motion. When reduced motion is preferred, use opacity-only transitions (no position/scale changes).

## Focus Management Rules

All modals and overlays introduced in this plan follow these rules:

| Overlay Type | Focus Trap | Return Focus | Escape | Tab Behavior |
|-------------|-----------|-------------|--------|-------------|
| Modal (delete, batch confirm) | Yes | To trigger element | Closes modal | Cycles within modal |
| Popover (OpsPulse, QuickFreeze) | No | To trigger element | Closes popover | First interactive element on open, then natural flow |
| Floating action bar (bulk ops) | No (aria-live region) | N/A | Clears selection + hides bar | Reachable via Tab from page content |

## Error Handling Rules

Every async operation in this plan follows this pattern instead of `.catch(() => {})`:

```tsx
// WRONG:
apiClient.getSomething().catch(() => {});

// RIGHT:
apiClient.getSomething()
  .then(data => setData(data))
  .catch(() => setError(true));

// Render:
{error && <InlineError message="Could not load X" onRetry={() => { setError(false); refetch(); }} />}
```

Components that depend on data from other hooks (e.g., `useRuleNames`) degrade gracefully: show truncated IDs with a "Names unavailable" tooltip, not a broken page.

## Implementation Approach

**8 phases, ordered by dependency and impact:**

1. **Shared Components** - PageHeader, StatBar, ScheduleTimeline, useRulesData hook, motion spec
2. **Rules Page** - Stats, sorting, bulk ops, responsive grid, avatar resolution
3. **Activity/Logs Page** - Fix banned pattern, resolve names, stats, search, CSV fix, accessibility
4. **Schedules Page** - Visual timeline, current state indicator, header actions, timezone, affected rules
5. **Approvals Page** - Context preview, history tab, layout, empty state, batch ops
6. **Cross-Page Consistency** - Standardize headers, bidirectional links, onboarding tooltips
7. **Sidebar & Attention System** - Lightweight badges, Ops Pulse indicator
8. **Command Palette** - Add schedule/approval commands with confirmation

---

## Phase 1: Shared Components

### Overview
Build reusable components needed by multiple pages: `PageHeader` for consistent page titles, `StatBar` for summary stats, `ScheduleTimeline` for the weekly visual, and a `useRulesData` hook for resolving rule IDs to names and computing schedule-guard counts.

### Implementation

#### 1. PageHeader Component
**File**: `apps/web/src/components/ui/page-header.tsx` (new)

Enforces consistent header layout across all 4 tools pages (prevents drift from copy-paste).

```tsx
interface PageHeaderProps {
  title: string;
  subtitle?: string;
  actions?: React.ReactNode;
  className?: string;
}

export function PageHeader({ title, subtitle, actions, className }: PageHeaderProps) {
  return (
    <div className={cn("flex items-center justify-between mb-8", className)}>
      <div>
        <h2 className="text-xl font-semibold text-content-primary tracking-tight">{title}</h2>
        {subtitle && <p className="text-sm text-content-tertiary mt-1">{subtitle}</p>}
      </div>
      {actions && <div className="flex items-center gap-2">{actions}</div>}
    </div>
  );
}
```

#### 2. StatBar Component
**File**: `apps/web/src/components/ui/stat-bar.tsx` (new)

Reusable stats row used on Rules, Logs, and Approvals pages.

```tsx
interface Stat {
  label: string;
  value: number | string;
  variant?: 'default' | 'success' | 'warning' | 'danger';
}

interface StatBarProps {
  stats: Stat[];
  loading?: boolean;
  className?: string;
}
```

Design:
- Horizontal flex row with border dividers between stats
- `text-2xl font-semibold font-mono` for values
- `text-2xs uppercase tracking-wider text-content-tertiary` for labels
- Variant colors: danger stat value in `text-danger`, warning in `text-warning`
- **When a variant is applied, always show a status dot (2px circle) before the value** (color-only is not WCAG compliant; the dot provides a non-color signal)
- Loading state: `Skeleton` placeholders matching layout
- Wrapped in `rounded-xl border border-edge bg-surface-secondary/30 px-6 py-4`
- `aria-live="polite" aria-atomic="true"` so screen readers announce value changes on poll refresh
- Mount animation: `fadeIn` preset (300ms ease-out). Respects `useReducedMotion()`.

**Responsive behavior:**
- Desktop (>640px): `flex-row` with vertical `border-r border-edge` dividers, `pr-6` between stats
- Mobile (<640px): `flex-col` with horizontal `border-b border-edge` dividers, `pb-3 mb-3` between stats

**States:**
- Loading: Skeleton placeholders (3-4 skeleton bars)
- Empty: Don't render (parent should conditionally render StatBar only when data exists)
- Error: Not applicable (StatBar receives computed data, not raw API data; parent handles errors)

#### 3. ScheduleTimeline Component
**File**: `apps/web/src/components/schedules/schedule-timeline.tsx` (new)

Visual weekly timeline showing when rules are active/paused.

```tsx
interface ScheduleTimelineProps {
  businessHours: Record<string, { enabled: boolean; start: string; end: string }> | null;
  freezeWindows: FreezeWindow[];
  timezone: string;
  loading?: boolean;
}
```

**Desktop layout (>640px):**
- 7-column grid (Mon-Sun), each column is a 24h vertical bar
- Fixed height: 200px
- Green segments = business hours active (solid fill)
- Orange segments with diagonal CSS hatching = freeze windows (hatching is the non-color accessibility signal for protanopia/deuteranopia)
- Gray = rules paused (outside business hours)
- Vertical red line + dot = current time position. Updates every 60s via `setInterval`. No animation (just repositions).
- Day labels at top (`text-2xs font-medium text-content-tertiary`)
- Hour markers on the left (0, 6, 12, 18, 24)
- When segments overlap (freeze window during business hours): freeze layer renders on top with higher z-index

**Mobile layout (<640px):**
- Switch to a vertical list: one row per day showing "Mon: 9 AM - 5 PM" with colored status dot. No 7-column grid.
- Freeze windows shown as separate items: "Freeze: Deploy Freeze, Tue 2-4 PM" with orange dot.

**Touch interaction:** Tap on a segment opens a tooltip (positioned auto-flip via existing Tooltip component). Desktop uses hover.

**Keyboard interaction:** Each day column is focusable (`tabIndex={0}`). Focus shows a tooltip with the day's full schedule. Arrow keys navigate between days.

**States:**
- Loading: 7 skeleton bars (200px tall) with shimmer animation
- Empty (no business hours AND no freeze windows): Render a centered message "No schedule configured" with link to set up business hours
- Error (timezone API fails): Fall back to UTC, show `<InfoTooltip content="Timezone could not be loaded. Times shown in UTC." />`
- Partial data: Business hours only (no freeze windows) renders fine; freeze windows only (no business hours) renders fine

**Accessibility:**
- Each segment has `aria-label` describing the time range and type: "Monday, 9:00 AM to 5:00 PM: Business hours active"
- Container has `role="img"` with `aria-label="Weekly schedule overview"` for screen readers
- Color is never the sole indicator (green = solid fill, orange = hatched pattern, gray = no fill)

**Mount animation:** Columns stagger in (60ms offset per column, 300ms entrance). Respects `useReducedMotion()` (instant render, no stagger).

#### 4. useRulesData Hook
**File**: `apps/web/src/hooks/use-rules-data.ts` (new)

Broader hook that caches rule data including names AND scheduleGuard. Phase 4 needs scheduleGuard for affected-rule counts; Phase 3 needs names for log resolution.

```tsx
interface RuleData {
  name: string;
  id: string;
  scheduleGuard: unknown;
  mode: string;
  lastStatus: string | null;
}

interface UseRulesDataReturn {
  getName: (ruleId: string) => string;
  loading: boolean;
  error: boolean;
  ruleMap: Map<string, RuleData>;
  refetch: () => void;
}

function useRulesData(): UseRulesDataReturn
```

Implementation:
- Calls `apiClient.getRules()` on mount
- Builds `Map<string, RuleData>` from response
- `getName(id)` returns name or truncated ID (`id.slice(0,8)...`) as fallback when loading or on error
- **Cache is stored in a React context provider** (`RulesDataProvider`), NOT a module-level variable. The provider is added to `apps/web/src/app/(dashboard)/layout.tsx`, nested inside the existing `<Providers>` wrapper (after `CommandPaletteProvider` and `SidebarProvider`). It resets on logout/org-switch since the dashboard layout unmounts.
- Re-fetches on `window.focus` event with a 5-minute TTL (don't refetch if last fetch was <5 min ago)
- Exposes `refetch()` for manual invalidation (e.g., after creating/renaming a rule)
- Exposes `error: boolean` so consumers can show degraded state
- Exposes `loading: boolean` so consumers can show skeletons for name columns

**When `error` is true:**
- `getName()` returns truncated IDs as fallback
- Consumers should show a subtle indicator (e.g., "Rule names unavailable" tooltip on truncated IDs)
- No retry loop; user can trigger via `refetch()` or window focus

### Tests (write alongside implementation - TDD)

#### Unit Tests
- `PageHeader`: renders title, subtitle, actions; omits subtitle when not provided
- `StatBar`: renders correct number of stats, applies variant colors with mandatory status dots, shows skeleton when loading, handles empty stats array, has `aria-live="polite"`, stacks vertically at mobile breakpoint (className check)
- `ScheduleTimeline`: renders 7 day columns on desktop, positions business hours correctly, shows freeze window overlays with hatched pattern, positions current time marker, shows list view at mobile breakpoint, renders empty state when no config, handles overlapping segments (freeze on top)
- `useRulesData`: returns name for known ID, returns truncated ID for unknown, handles loading state, returns error=true on fetch failure, refetch() works, context resets on provider remount

### Success Criteria

#### Automated Verification
- [x] `pnpm --filter @tinyops/web tsc --noEmit` passes
- [x] `pnpm --filter @tinyops/web lint` passes
- [ ] Unit tests for PageHeader, StatBar, ScheduleTimeline, useRulesData pass

#### Manual Verification
- [ ] StatBar renders with correct layout at desktop and mobile widths
- [ ] StatBar status dots appear next to danger/warning/success values
- [ ] ScheduleTimeline shows correct day/time positioning
- [ ] ScheduleTimeline switches to list view on mobile
- [ ] ScheduleTimeline shows hatched pattern on freeze windows (visible to color-blind users)
- [ ] useRulesData resolves IDs in browser console

---

## Phase 2: Rules Page Upgrade

### Overview
Add summary stats, column sorting with URL persistence, bulk operations with undo/partial-failure handling, responsive grid, user avatar resolution, and table accessibility. Addresses findings #2, #7, #13 (rules side), #16, #19, #22, #33.

### Implementation

#### 1. Add Summary Stats Bar
**File**: `apps/web/src/app/(dashboard)/rules/page.tsx`

Insert `<StatBar>` between the header and search input. Compute stats from the `rules` array:

```tsx
const stats = useMemo(() => [
  { label: 'Total', value: rules.length },
  { label: 'Failing', value: rules.filter(r => r.lastStatus === 'failure').length, variant: 'danger' as const },
  { label: 'Disabled', value: rules.filter(r => r.mode === 'disabled').length },
  { label: 'Last run', value: (() => {
    const latest = rules.reduce((acc, r) => {
      if (!r.lastRunAt) return acc;
      return !acc || new Date(r.lastRunAt) > new Date(acc) ? r.lastRunAt : acc;
    }, null as string | null);
    return latest ? formatTimeAgo(latest) : 'Never';
  })() },
], [rules]);
```

Show only when `rules.length > 0` and not loading.

#### 2. Add Column Sorting (Persisted in URL)
**File**: `apps/web/src/app/(dashboard)/rules/page.tsx`

Add sort state initialized from URL params (so sort preference survives navigation and can be shared via URL):

```tsx
const [sortKey, setSortKey] = useState<'name' | 'lastRunAt' | 'lastStatus' | 'runCount'>(
  (searchParams.get('sort') as any) ?? 'name'
);
const [sortDir, setSortDir] = useState<'asc' | 'desc'>(
  (searchParams.get('dir') as any) ?? 'asc'
);

// Persist to URL on change:
const updateSort = (key: typeof sortKey) => {
  const newDir = sortKey === key && sortDir === 'asc' ? 'desc' : 'asc';
  setSortKey(key);
  setSortDir(newDir);
  const params = new URLSearchParams(window.location.search);
  params.set('sort', key);
  params.set('dir', newDir);
  window.history.replaceState({}, '', `?${params}`);
};
```

Replace the static header div with clickable sort headers. Add sort indicators (ChevronUp/ChevronDown, 150ms micro transition on direction change).

#### 3. Add Bulk Operations with Undo and Partial Failure
**File**: `apps/web/src/app/(dashboard)/rules/page.tsx`

Add selection state:

```tsx
const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
const isSelecting = selectedIds.size > 0;
```

Add checkbox to each rule row (left of the status dot).

**Keyboard interactions for bulk selection:**
- `Space` on a focused row toggles its selection
- `Escape` clears all selections and hides the action bar
- The floating action bar is an `aria-live="assertive"` region (not focus-trapped)
- Action bar is reachable via `Tab` from the last table row
- `Cmd/Ctrl+A` within the table selects all visible (filtered) rules

**Floating action bar** (fixed, bottom-6, centered):
- Actions: "Enable selected", "Disable selected", "Delete selected"
- Count display: "3 of 52 selected"
- X button to clear selection
- Entrance: spring animation `{ damping: 25, stiffness: 400 }`
- `pb-20` added to page content when bar is visible (prevent overlap with last items)
- On mobile (<640px): full-width bottom sheet with `safe-area-inset-bottom` respect

**Enable/Disable bulk action uses `Promise.allSettled`** (not `Promise.all`) and `setRuleMode` (not `toggleRule`, which is a toggle that would flip already-matching rules to the wrong state):

```tsx
const handleBulkToggle = async (newMode: 'live' | 'disabled') => {
  const ids = Array.from(selectedIds);
  const results = await Promise.allSettled(
    ids.map(id => apiClient.setRuleMode(id, newMode))
  );
  const succeeded = results.filter(r => r.status === 'fulfilled').length;
  const failed = results.filter(r => r.status === 'rejected').length;

  if (failed === 0) {
    toast.success(`${succeeded} rules ${newMode === 'disabled' ? 'disabled' : 'enabled'}`, {
      action: { label: 'Undo', onClick: () => handleBulkToggle(newMode === 'disabled' ? 'live' : 'disabled') },
      duration: 5000,
    });
  } else {
    toast.error(`${succeeded} succeeded, ${failed} failed. Check permissions.`);
  }
  setSelectedIds(new Set());
  fetchRules();
};
```

**Enable offers shadow mode as safer alternative:**

```tsx
// In the floating action bar, "Enable" is a dropdown:
// - "Enable in live mode"
// - "Enable in shadow mode" (lower-risk re-enablement)
```

**Delete bulk action** shows a confirmation modal listing affected rule names (not just a count). Uses existing spring-animated modal pattern.

#### 4. Responsive Grid Fix
**File**: `apps/web/src/app/(dashboard)/rules/page.tsx`

Desktop: `grid-cols-[minmax(200px,1fr)_100px_80px_100px_60px_44px]`
Tablet/Mobile (<768px): `grid-cols-[minmax(200px,1fr)_100px_80px_44px]` — hide "Last run" and "Runs" columns with `hidden md:block`.

#### 5. Resolve User Avatars
**File**: `apps/web/src/app/(dashboard)/rules/page.tsx`

Fetch team members on mount (same pattern as Approvals page):

```tsx
const [members, setMembers] = useState<Map<string, TeamMember>>(new Map());
useEffect(() => {
  apiClient.getTeamMembers()
    .then(m => { const map = new Map(); m.forEach(member => map.set(member.userId, member)); setMembers(map); })
    .catch(() => {}); // Non-critical; avatar falls back to initials
}, []);
```

Replace `<Avatar size="xs" name="?" />` with resolved name/avatar. Show "Last disabled: 3 days ago by @john" tooltip on disabled rules for recency context.

#### 6. Add Status Badge Link to Latest Log
**File**: `apps/web/src/app/(dashboard)/rules/page.tsx`

Make the status badge in each rule row a link to the logs page filtered by that rule:

```tsx
<Link href={`/logs?ruleId=${rule.id}`} onClick={(e) => e.stopPropagation()} className="flex justify-center">
  <Badge variant={statusColors[rule.lastStatus]}>{rule.lastStatus}</Badge>
</Link>
```

#### 7. Table Accessibility
Add `role="table"` to the outer container, `role="rowgroup"` to header and body, `role="row"` to each rule row, `role="columnheader"` to header cells, `role="cell"` to data cells.

### Tests (write alongside implementation - TDD)

#### Unit Tests
- Stats bar computes correct failing/disabled counts from mock rules
- Sorting: rules sort ascending/descending by name, lastRunAt, status, runCount; sort persists to URL
- Bulk selection: selecting rules shows action bar with correct count; `Promise.allSettled` handles partial failures; undo toast appears on success; Escape clears selection
- Responsive: hidden columns not rendered at small breakpoint (via className check)
- Shadow mode option appears in enable dropdown

### Success Criteria

#### Automated Verification
- [x] TypeScript compiles without errors
- [x] Linting passes
- [ ] Unit tests pass
- [x] `grep -r 'border-l-[0-9]' apps/web/src/` returns zero matches (global guard)

#### Manual Verification
- [ ] Stats bar shows correct counts matching actual rule states
- [ ] Clicking column headers sorts the list; sort direction indicator animates
- [ ] Sort preference survives page navigation and shows in URL
- [ ] Checkbox selection shows floating action bar; bulk disable works with undo toast
- [ ] Partial failure (e.g., one rule locked) shows mixed-result toast
- [ ] "Enable in shadow mode" option works for safer re-enablement
- [ ] On narrow viewport, "Last run" and "Runs" columns are hidden
- [ ] Avatar shows actual user info instead of "?"
- [ ] Clicking status badge navigates to filtered logs
- [ ] Screen reader announces table structure correctly
- [ ] Keyboard: Space selects, Escape clears, Tab reaches action bar

---

## Phase 3: Activity/Logs Page Upgrade

### Overview
Fix the banned border-l pattern, resolve rule names, add summary stats, add search, fix CSV export, add accessibility attributes. Addresses findings #1, #3, #5, #10, #13 (logs side), #20, #24, #25, #30.

### Implementation

#### 1. Fix Banned Pattern (border-l-2)
**File**: `apps/web/src/app/(dashboard)/logs/page.tsx` line 293

Replace:
```tsx
isShadow && 'border-l-2 border-l-purple-500/30',
```
With:
```tsx
isShadow && 'bg-purple-500/[0.03]',
```

#### 2. Add Suspense Boundary
**File**: `apps/web/src/app/(dashboard)/logs/page.tsx`

Phase 8 will add `useSearchParams()` to this page. Following the pattern from `rules/page.tsx` (lines 211-216), extract the page body into a separate component and wrap it:

```tsx
export default function LogsPage() {
  return (
    <Suspense fallback={null}>
      <LogsPageContent />
    </Suspense>
  );
}

function LogsPageContent() {
  // ... existing page code
}
```

Do this now to avoid a breaking change when Phase 8 adds URL param reading.

#### 3. Resolve Rule Names
**File**: `apps/web/src/app/(dashboard)/logs/page.tsx`

Use the `useRulesData` hook from Phase 1:

```tsx
const { getName, loading: namesLoading } = useRulesData();
```

Replace line 166:
```tsx
// BEFORE:
ruleName: e.ruleId ?? 'Unknown',
// AFTER:
ruleName: getName(e.ruleId ?? ''),
ruleId: e.ruleId ?? '',
```

Update the `LogEntry` interface to include `ruleId` as a separate field.

**Loading UX:** While `namesLoading` is true, the name column shows a `Skeleton` (not truncated IDs that flash-update). Set a fixed `min-w-[120px]` on the name cell to prevent layout shift when names resolve.

#### 4. Make Rule Names Linkable
In the log row, wrap the rule name in a Link:

```tsx
<Link href={`/rules/${log.ruleId}`} onClick={(e) => e.stopPropagation()}
  className="text-sm text-content-primary truncate hover:text-accent transition-colors">
  {namesLoading ? <Skeleton className="h-4 w-24" /> : log.ruleName}
</Link>
```

#### 5. Add Summary Stats Bar
Insert `<StatBar>` between the header and filters:

```tsx
const logStats = useMemo(() => [
  { label: 'Total', value: logs.length },
  { label: 'Passed', value: logs.filter(l => l.status === 'success').length, variant: 'success' as const },
  { label: 'Failed', value: logs.filter(l => l.status === 'failure').length, variant: 'danger' as const },
  { label: 'Skipped', value: logs.filter(l => l.status === 'skipped').length },
  { label: 'Timeout', value: logs.filter(l => l.status === 'timeout').length, variant: 'warning' as const },
  { label: 'Success rate', value: logs.length > 0
    ? `${Math.round((logs.filter(l => l.status === 'success').length / logs.length) * 100)}%`
    : '0%' },
], [logs]);
```

#### 6. Add Search Input
Add search state and input above the filter bar (same styling as Rules page). Update `filtered` to include search:

```tsx
const filtered = logs
  .filter((l) => showShadow || l.mode !== 'shadow')
  .filter((l) => statusFilter === 'all' || l.status === statusFilter)
  .filter((l) => !search || l.ruleName.toLowerCase().includes(search.toLowerCase()));
```

#### 7. Fix CSV Export Bug + Add Feedback
**File**: `apps/web/src/app/(dashboard)/logs/page.tsx` line 189

Replace `logs.map` with `filtered.map`. Disable the Export button while `namesLoading` is true (to prevent exporting truncated IDs). After export, show a toast:

```tsx
toast.success(`Exported ${filtered.length} entries to CSV`);
```

Also show filtered vs total in the subtitle:
```tsx
{filtered.length === logs.length ? `${logs.length} executions` : `${filtered.length} of ${logs.length} executions`}
```

#### 8. Accessibility: aria-expanded on Expand Buttons
Add `aria-expanded={isExpanded}` and `aria-label` to the expand/collapse button.

#### 9. Accessibility: Status Filters as RadioGroup
Wrap status filter buttons in `role="radiogroup" aria-label="Filter by status"`, with `role="radio"` and `aria-checked` on each button (matching Rules page pattern).

### Tests (write alongside implementation - TDD)

#### Unit Tests
- Shadow runs use `bg-purple-500/[0.03]` not `border-l-2`
- Rule names resolve from useRulesData hook; skeleton shows while loading
- Search filters logs by rule name
- CSV export uses filtered list; export button disabled while names loading
- Status filter buttons have `role="radio"` and `aria-checked`
- Expand buttons have `aria-expanded`

### Success Criteria

#### Automated Verification
- [x] TypeScript compiles
- [x] Linting passes
- [ ] Unit tests pass
- [x] `grep -r "border-l-[0-9]" apps/web/src/` returns zero matches in logs page

#### Manual Verification
- [ ] Shadow runs show subtle purple background tint, no left border
- [ ] Rule name column shows skeleton while loading, then resolves to names (no flash of IDs)
- [ ] Clicking a rule name in logs navigates to `/rules/{id}`
- [ ] Stats bar shows correct counts with success rate
- [ ] Search filters by rule name in real-time
- [ ] CSV export only includes filtered entries; toast confirms count
- [ ] Export button is disabled while names are loading
- [ ] Screen reader announces radio buttons correctly

---

## Phase 4: Schedules Page Upgrade

### Overview
Add visual weekly timeline, current state indicator, header quick actions, timezone clarity, affected rule count, and pre-freeze impact summary. Addresses findings #4, #8, #14, #18, #23.

### Implementation

#### 1. Add Suspense Boundary
**File**: `apps/web/src/app/(dashboard)/schedules/page.tsx`

Same as Phase 3.2: wrap content in `<Suspense>` for Phase 8's `useSearchParams()`.

#### 2. Add Current State Indicator with Error Handling
**File**: `apps/web/src/app/(dashboard)/schedules/page.tsx`

```tsx
const [currentState, setCurrentState] = useState<{
  isBusinessHours: boolean;
  freezeActive: boolean;
  freezeName?: string;
  freezeEndsAt?: string;
} | null>(null);
const [stateError, setStateError] = useState(false);

useEffect(() => {
  Promise.all([
    apiClient.getBusinessHoursStatus(),
    apiClient.getFreezeStatus(),
  ]).then(([bh, fs]) => {
    setCurrentState({
      isBusinessHours: bh.isBusinessHours,
      freezeActive: fs.frozen,
      freezeName: fs.activeWindow?.name,
      freezeEndsAt: fs.activeWindow?.endsAt,
    });
  }).catch(() => setStateError(true));
}, []);
```

Render a status banner with `StatusPulse`. When `stateError` is true, show "Could not check current status" with a retry button.

#### 3. Add Header Quick Actions with QuickFreeze Definition
**File**: `apps/web/src/app/(dashboard)/schedules/page.tsx`

Use the `PageHeader` component. Right side includes "Quick Freeze" and "New Window" buttons.

**QuickFreezePopover specification** (the existing component at `apps/web/src/components/schedules/quick-freeze-popover.tsx` already implements most of this, but ensure it includes):

- Duration presets: 30min, 1h, 2h, 4h, custom input
- Optional "Reason" text input (for audit trail)
- Pre-freeze impact summary: "This will pause X rules with freeze constraints" (computed from `useRulesData` by counting rules where `scheduleGuard?.excludeFreezeWindows` is truthy)
- "Freeze Now" confirmation button (this IS the confirmation step; no second confirmation needed since the popover is the deliberate action)
- While a freeze is active, the "Quick Freeze" button changes to "Thaw Freeze" with countdown
- On confirm: success toast with "Undo" action that calls `endFreezeWindowEarly`

Focus management: focus first interactive element (duration selector) on open. Escape closes. Return focus to trigger button.

#### 4. Add Visual Schedule Timeline
**File**: `apps/web/src/app/(dashboard)/schedules/page.tsx`

Insert the `ScheduleTimeline` component from Phase 1. The timeline reads from a **shared schedule context** rather than lifting data from child components (preserving `BusinessHoursEditor` and `FreezeWindowList` encapsulation):

```tsx
// Create a ScheduleDataContext that the page, timeline, and child components all use
const ScheduleDataContext = createContext<{
  businessHours: BusinessHoursSchedule | null;
  freezeWindows: FreezeWindow[];
  timezone: string;
  refresh: () => void;
}>({ businessHours: null, freezeWindows: [], timezone: 'UTC', refresh: () => {} });
```

The page fetches data once and provides it via context. `BusinessHoursEditor` and `FreezeWindowList` can optionally consume from context instead of fetching independently (or continue self-fetching; the timeline doesn't depend on them).

#### 5. Show Affected Rules Per Freeze Window
**File**: `apps/web/src/components/schedules/freeze-window-list.tsx`

Use `useRulesData` to get all rules and count those with `scheduleGuard?.excludeFreezeWindows`:

```tsx
const { ruleMap } = useRulesData();
const affectedCount = useMemo(() => {
  return Array.from(ruleMap.values()).filter(r => {
    const guard = r.scheduleGuard as Record<string, unknown> | null;
    return guard?.excludeFreezeWindows === true;
  }).length;
}, [ruleMap]);
```

Display as a badge: `<Badge variant="default">{affectedCount} rules affected</Badge>`. Clickable, navigating to `/rules?freezeAffected=true`.

#### 6. Timezone Clarity
Show timezone abbreviation next to all displayed times in the freeze window list:

```tsx
const tzAbbr = new Intl.DateTimeFormat('en', { timeZone: timezone, timeZoneName: 'short' })
  .formatToParts(new Date())
  .find(p => p.type === 'timeZoneName')?.value ?? timezone;
```

### Tests (write alongside implementation - TDD)

#### Unit Tests
- Current state indicator shows correct message for: business hours active, freeze active, outside hours, error state
- Schedule timeline renders via context data
- Affected rules count matches rules with scheduleGuard.excludeFreezeWindows
- Timezone abbreviation displays correctly
- QuickFreezePopover shows impact count

### Success Criteria

#### Automated Verification
- [x] TypeScript compiles
- [x] Linting passes
- [ ] Unit tests pass

#### Manual Verification
- [ ] Current state banner shows correct live status; shows error+retry on failure
- [ ] Quick Freeze popover shows impact summary, duration options, and reason field
- [ ] Quick Freeze button becomes "Thaw Freeze" when freeze is active
- [ ] Timeline accurately shows business hours and freeze windows
- [ ] Timeline shows hatched pattern on freeze windows (color-blind accessible)
- [ ] Timeline switches to list view on mobile
- [ ] Affected rule count is correct and clickable
- [ ] All times show timezone abbreviation

---

## Phase 5: Approvals Page Upgrade

### Overview
Add context preview with keyboard shortcut, history tab with pagination, widen layout, improve empty state, add batch operations with confirmation, and add expiration urgency indicators. Addresses findings #6, #12, #15, #17, #21, #26, #28.

### Implementation

#### 1. Widen Layout
Replace `max-w-2xl mx-auto` (line 305) with `max-w-3xl`.

#### 2. Add Expiration Urgency Indicators
**File**: `apps/web/src/components/approvals/approval-card.tsx`

Add a time-remaining badge to each approval card:

```tsx
const timeLeft = new Date(approval.expiresAt).getTime() - Date.now();
const urgency = timeLeft < 0 ? 'expired' : timeLeft < 600_000 ? 'critical' : timeLeft < 1_800_000 ? 'warning' : 'normal';

// Render near the expiration time:
{urgency === 'critical' && <Badge variant="danger" size="sm">Expires in {Math.ceil(timeLeft / 60000)}m</Badge>}
{urgency === 'warning' && <Badge variant="warning" size="sm">Expires in {Math.ceil(timeLeft / 60000)}m</Badge>}
{urgency === 'expired' && <Badge variant="danger" size="sm">Expired</Badge>}
```

When approving an expired request, handle the 409/404 error with a specific toast: "This approval expired. The rule was not executed."

#### 3. Add Pending/History Tabs
**File**: `apps/web/src/app/(dashboard)/approvals/page.tsx`

Use the existing `Tabs` component with its **actual API** (`onTabChange`, not `onChange`; no `count` prop on `Tab`). Render tab content externally based on `activeTab` state:

Render tab content as conditional `children` INSIDE the Tabs component (matching existing codebase patterns in `rules/[id]/page.tsx` and `policies/[id]/page.tsx`). This ensures proper ARIA `role="tabpanel"` and `aria-labelledby` associations:

```tsx
const [activeTab, setActiveTab] = useState<'pending' | 'history'>('pending');

<Tabs
  variant="underline"
  size="sm"
  tabs={[
    { id: 'pending', label: `Pending (${approvals.length})` },
    { id: 'history', label: 'History' },
  ]}
  activeTab={activeTab}
  onTabChange={(tab) => setActiveTab(tab as 'pending' | 'history')}
>
  {activeTab === 'pending' && ( /* existing pending approvals list */ )}
  {activeTab === 'history' && ( /* history list with pagination */ )}
</Tabs>
```

**History tab with pagination:**

```tsx
const [history, setHistory] = useState<ApprovalSummary[]>([]);
const [historyLoading, setHistoryLoading] = useState(false);
const [historyError, setHistoryError] = useState(false);
const [historyPage, setHistoryPage] = useState(1);
const [hasMoreHistory, setHasMoreHistory] = useState(false);

useEffect(() => {
  if (activeTab !== 'history') return;
  setHistoryLoading(true);
  setHistoryError(false);
  Promise.all([
    apiClient.getApprovals('approved', { page: historyPage, pageSize: 25 }),
    apiClient.getApprovals('denied', { page: historyPage, pageSize: 25 }),
    apiClient.getApprovals('expired', { page: historyPage, pageSize: 25 }),
  ]).then(([approved, denied, expired]) => {
    const all = [...approved.data, ...denied.data, ...expired.data]
      .sort((a, b) => new Date(b.resolvedAt ?? b.createdAt).getTime() - new Date(a.resolvedAt ?? a.createdAt).getTime());
    setHistory(prev => historyPage === 1 ? all : [...prev, ...all]);
    setHasMoreHistory(approved.data.length === 25 || denied.data.length === 25 || expired.data.length === 25);
  }).catch(() => setHistoryError(true))
  .finally(() => setHistoryLoading(false));
}, [activeTab, historyPage]);
```

History view shows: rule name, decision badge (Approved/Denied/Expired), resolver name, resolved timestamp. "Load more" button when `hasMoreHistory`. Error state with retry.

#### 4. Add Context Preview with Keyboard Support
**File**: `apps/web/src/components/approvals/approval-card.tsx`

Add a collapsible context section with human-readable action descriptions:

```tsx
// Translate actionType to readable string:
const actionDescription = {
  toggle_rule: `${approval.ruleSnapshot?.mode === 'disabled' ? 'Enable' : 'Disable'} the rule "${approval.ruleSnapshot?.name}"`,
  delete_rule: `Delete the rule "${approval.ruleSnapshot?.name}"`,
  // ... other action types
}[approval.actionType] ?? approval.actionType;

// Context section shows:
// - Human-readable action description
// - Requester name + relative timestamp ("Requested by @jane 12 minutes ago")
// - Requester notes (from approval.notes)
// - "View rule" link (opens /rules/{ruleId} in new tab)
```

**Keyboard shortcut:** Press `C` to toggle context on the focused approval card. Update the shortcut toast: "Shortcuts: J/K navigate, A approve, D deny, C context."

Expand/collapse animation: 250ms ease-in-out. Respects `useReducedMotion()`.

#### 5. Improve Empty State
When queue is empty on Pending tab: show "All caught up" with links to "View history" and "View activity."

#### 6. Batch Operations with Confirmation and Selection Pruning
When 3+ pending approvals: show "Select all" toggle. Selected items get a floating action bar.

**Selection state is pruned on poll refresh:**
```tsx
useEffect(() => {
  const currentIds = new Set(approvals.map(a => a.id));
  setSelectedApprovalIds(prev => {
    const pruned = new Set([...prev].filter(id => currentIds.has(id)));
    return pruned.size === prev.size ? prev : pruned;
  });
}, [approvals]);
```

**Batch Approve:** Uses `Promise.allSettled` with partial-failure toast (same pattern as Rules).

**Batch Deny requires confirmation:** Shows a modal listing each approval by rule name: "Deny these 5 approvals? The affected rules will not execute until re-requested." Buttons: "Deny all" (danger) / "Cancel".

**Keyboard:** Space toggles selection on focused card. When batch bar is visible, existing A/D shortcuts are disabled (to prevent ambiguity). The bar shows "Approve X" / "Deny X" buttons reachable via Tab.

#### 7. Delegation Tooltip
Add `InfoTooltip` near the header: "Approvals expire after the configured timeout. To prevent bottlenecks, consider adding multiple admins to your team."

### Tests (write alongside implementation - TDD)

#### Unit Tests
- Expiration badge shows correct urgency level for various timeLeft values
- History tab fetches paginated data, sorts by date, shows "load more"
- History error state shows retry button
- Tabs use `onTabChange` (not `onChange`); content renders externally
- Context preview toggles with C keyboard shortcut
- Batch selection prunes on poll refresh
- Batch deny shows confirmation modal listing rule names

### Success Criteria

#### Automated Verification
- [x] TypeScript compiles
- [x] Linting passes
- [ ] Unit tests pass

#### Manual Verification
- [ ] Layout is wider and matches other pages
- [ ] Expiration badges show correct urgency colors and countdowns
- [ ] Approving an expired request shows a clear error toast
- [ ] Pending/History tabs switch correctly using `onTabChange`
- [ ] History shows paginated resolved approvals with "load more"
- [ ] Context preview shows human-readable action description and notes
- [ ] Pressing C toggles context on focused card
- [ ] Empty state has useful next-step links
- [ ] Batch deny shows confirmation with rule names listed
- [ ] Selection clears when an approval is resolved by another admin during polling

---

## Phase 6: Cross-Page Consistency & Onboarding

### Overview
Standardize page headers using `PageHeader` component, add bidirectional links, add onboarding tooltips, and add a first-visit banner for new team members. Addresses findings #9, #13, #15.

### Implementation

#### 1. Standardize Page Headers Using PageHeader Component
**Files**: All four page files

Replace ad-hoc header divs with `<PageHeader>` from Phase 1. Specific changes:
- **Rules**: Already close to correct. Wrap in `<PageHeader title="Your rules" subtitle={...} actions={<Link...>} />`
- **Schedules**: Change `text-lg` to `text-xl` (handled by PageHeader). Pass Quick Freeze + New Window as actions.
- **Logs**: Already `text-xl`. Pass Refresh + Export as actions.
- **Approvals**: Change `text-lg` to `text-xl`. Pass Shortcuts button as action.

#### 2. Bidirectional Links
Verify the Rules -> Logs link (Phase 2.6) and Logs -> Rules link (Phase 3.4) are in place. No additional work.

#### 3. Onboarding Tooltips for Jargon
Use the existing `InfoTooltip` component. Add tooltips for:

- **Rules page**: "Shadow" mode badge, Schedule guard badge
- **Logs page**: "Shadow runs" toggle, "Skipped" status badge, convert "Simulated" title to `<Tooltip>`
- **Schedules page**: "Business hours" section title, "Freeze windows" section title
- **Approvals page**: Keep existing keyboard shortcuts toast

All tooltips use consistent voice: short, direct, no jargon-within-jargon. Format: "[Term] does [what]. [One sentence of context]."

#### 4. First-Visit Banner for New Team Members
**File**: `apps/web/src/app/(dashboard)/rules/page.tsx`

When the user has zero `createdBy` matches in the rules list (they didn't create any rules), and `localStorage.getItem('tinyops:tools-intro-seen')` is null, show a dismissible banner:

```tsx
<div className="rounded-xl border border-edge bg-surface-secondary/30 px-5 py-4 mb-6 flex items-start justify-between">
  <div>
    <p className="text-sm font-medium text-content-primary">Welcome to your team's rules</p>
    <p className="text-xs text-content-tertiary mt-1">
      Your team has {rules.length} active rules protecting {repoCount} repos.
      Browse them to understand your automation setup, or create your first rule.
    </p>
  </div>
  <button onClick={() => { localStorage.setItem('tinyops:tools-intro-seen', '1'); setShowIntro(false); }}
    className="text-content-tertiary hover:text-content-secondary">
    <X className="h-4 w-4" />
  </button>
</div>
```

#### 5. Consistent Naming: "Activity" vs "Execution Logs"
Standardize: sidebar label stays "Activity", page title becomes "Activity" (not "Execution Logs"), subtitle "Rule execution logs". All tooltips and command palette entries use "activity" consistently.

### Tests (write alongside implementation - TDD)

#### Unit Tests
- All four pages use `PageHeader` component
- InfoTooltips render with correct content text
- First-visit banner shows for users with no created rules, dismisses to localStorage
- Links between rules and logs resolve correctly

### Success Criteria

#### Automated Verification
- [x] TypeScript compiles
- [x] Linting passes
- [x] All pages use `PageHeader` component (grep verification)

#### Manual Verification
- [ ] All four pages have visually identical header layouts
- [ ] Hovering over jargon terms shows helpful tooltips in consistent voice
- [ ] First-visit banner appears for new team members and dismisses
- [ ] Links between Rules and Logs work in both directions
- [ ] Page title says "Activity" (not "Execution Logs")

---

## Phase 7: Sidebar & Attention System

### Overview
Add lightweight attention badges to sidebar items and build the Ops Pulse health indicator with "since last visit" summary. Addresses findings #11, #32.

### Implementation

#### 1. Sidebar Attention Badges (Lightweight)
**File**: `apps/web/src/components/dashboard/sidebar.tsx`

**Do NOT call `getRules()` in the sidebar polling loop.** Instead, use the new lightweight endpoint:

```tsx
// In the existing 60-second polling interval, add:
apiClient.getRuleHealthCounts().then(counts => {
  setFailingRulesCount(counts.failing);
}).catch(() => {});
```

This avoids fetching the full rule payload (50-200KB) every 60 seconds on every page.

**Badge display with acknowledgment (prevents alert fatigue):**
- "All Rules" sidebar item shows failing count in a red badge
- Clicking the sidebar item (navigating to /rules) acknowledges the badge: store `localStorage.setItem('tinyops:rules-badge-ack', Date.now().toString())`
- Badge only reappears when `failingRulesCount` changes from the acknowledged value
- "Activity" sidebar item shows a `StaleDot` (pulsing warning dot) when `failingRulesCount > 0`

**All sidebar polling (existing AND new) respects tab visibility.** Refactor the existing two polling calls (`getPendingApprovalCount`, `getPolicyAttentionCount`) plus the two new ones into a single unified poll function with `document.hidden` guard:

```tsx
useEffect(() => {
  const poll = () => {
    if (document.hidden) return; // Skip ALL polls when tab is backgrounded
    // Existing:
    apiClient.getPendingApprovalCount().then(r => setApprovalCount(r.count)).catch(() => {});
    apiClient.getPolicyAttentionCount().then(r => setAttentionCount(r.count)).catch(() => {});
    // New:
    apiClient.getRuleHealthCounts().then(counts => setFailingRulesCount(counts.failing)).catch(() => {});
  };
  poll(); // Initial fetch
  const interval = setInterval(poll, 60_000);
  const handleVisibility = () => { if (!document.hidden) poll(); };
  document.addEventListener('visibilitychange', handleVisibility);
  return () => { clearInterval(interval); document.removeEventListener('visibilitychange', handleVisibility); };
}, []);
```

#### 2. Ops Pulse Indicator with "Since Last Visit"
**File**: `apps/web/src/components/dashboard/ops-pulse.tsx` (new)

```tsx
export function OpsPulse({ className }: { className?: string })
```

**Data source:** Uses `getExecutions({ status: 'failure', pageSize: 5 })` instead of `getHeartbeat()`, since heartbeat returns pack-level events without rule names. Executions have `ruleId` which we resolve via `useRulesData`.

**Polling:** Every 60 seconds. Pauses when `document.hidden` is true.

**Health computation:**
```tsx
const failures = recentExecs.filter(e => {
  const age = Date.now() - new Date(e.startedAt).getTime();
  return age < 3_600_000; // Failures in last hour
}).length;
const health = failures >= 3 ? 'critical' : failures >= 1 ? 'attention' : 'healthy';
```

**"Since last visit" section in popover:**
- Store last-visit timestamp in `localStorage`: `tinyops:last-visit`
- On mount, read last visit and compute: "Since you were last here (2 days ago): X failures"
- Update last-visit timestamp on every page load

**Popover design:**
- Opens on click, closes on Escape or click-outside
- Focus management: focus first interactive element on open, return focus to trigger on close
- Shows last 5 failure events with resolved rule names and relative timestamps
- "View all" link to `/logs?status=failure`
- "Since last visit" summary at the top of the popover (if last visit was >1 hour ago)

**States:**
- Loading: `StatusPulse` shows `inactive` (gray, no pulse)
- Error: `StatusPulse` shows `inactive` with tooltip "Could not check system health"
- No failures: Green pulse, popover shows "All clear. No recent failures."

**Mount animation:** Fade in over 300ms. Respects `useReducedMotion()`.

Add to sidebar footer:
```tsx
<OpsPulse className="mb-2" />
```

### API Call Budget (Per Minute, All Pages)

| Call | Existing | New | Total |
|------|----------|-----|-------|
| `getPendingApprovalCount()` | 1/min | - | 1/min |
| `getPolicyAttentionCount()` | 1/min | - | 1/min |
| `getRuleHealthCounts()` | - | 1/min | 1/min |
| `getExecutions({ failure, pageSize:5 })` | - | 1/min | 1/min |
| **Total** | 2/min | 2/min | **4/min** |

All calls skip when tab is backgrounded. Total is 4 lightweight calls per minute, which is acceptable.

### Tests (write alongside implementation - TDD)

#### Unit Tests
- Sidebar shows danger badge when failing rules > 0
- Badge acknowledgment: navigating to /rules clears badge until count changes
- Polling skips when document.hidden is true
- OpsPulse computes health correctly from execution data
- OpsPulse popover shows "since last visit" summary
- OpsPulse popover shows "All clear" when no failures

### Success Criteria

#### Automated Verification
- [x] TypeScript compiles
- [x] Linting passes
- [ ] Unit tests pass

#### Manual Verification
- [ ] Sidebar shows red badge on "All Rules" when rules are failing
- [ ] Navigating to Rules page acknowledges the badge; it returns when a new failure occurs
- [ ] Sidebar badge does NOT appear if the same count was already acknowledged (no alert fatigue)
- [ ] Ops Pulse indicator pulses correct color based on system health
- [ ] Clicking Ops Pulse shows popover with last 5 failures (with resolved rule names)
- [ ] Popover shows "since last visit" summary when returning after absence
- [ ] Polling pauses when tab is backgrounded (check Network tab)

---

## Phase 8: Command Palette Enhancement

### Overview
Extend the existing command palette with schedule and approval commands, with confirmation for destructive actions. Addresses findings #29.

### Implementation

#### 1. Add Schedule Commands with Two-Step Confirmation
**File**: `apps/web/src/components/command-palette/command-palette.tsx`

Add required icon imports: `Snowflake`, `Activity` from lucide-react.

Add to the "Actions" group with **inline confirmation** (not instant execution):

```tsx
// Freeze commands use a two-step pattern:
// 1. User selects "Quick freeze (1 hour)"
// 2. Palette shows inline confirmation: "Freeze all time-constrained rules for 1 hour? [Enter to confirm / Esc to cancel]"
// 3. Second Enter executes

{
  icon: Snowflake,
  label: 'Quick freeze (1 hour)',
  action: () => {
    setConfirmAction({
      label: 'Freeze all time-constrained rules for 1 hour?',
      onConfirm: () => {
        close();
        apiClient.quickFreeze(60)
          .then(() => toast.success('Freeze activated for 1 hour', {
            action: { label: 'Undo', onClick: () => apiClient.endFreezeWindowEarly(/* latest */).then(() => toast.success('Freeze ended')) },
          }))
          .catch(e => showErrorToast(e));
      },
    });
  },
},
```

Add navigation commands:
```tsx
{ icon: ShieldCheck, label: 'View pending approvals', action: () => { router.push('/approvals'); close(); } },
{ icon: Activity, label: 'View recent failures', action: () => { router.push('/logs?status=failure'); close(); } },
```

**Debounce:** Disable the confirmed action for 1 second after execution to prevent double-trigger.

**Error handling:** Close palette first, then show persistent toast with outcome (success or specific error message from `showErrorToast`).

#### 2. Support URL Parameters for Pre-Filtering
**File**: `apps/web/src/app/(dashboard)/logs/page.tsx` (inside `LogsPageContent`, which has Suspense boundary from Phase 3.2)

Read initial filter from URL. **Avoid the async `getName` + `useState` initializer bug** by filtering by `ruleId` directly (not by resolved name) when initialized from URL:

```tsx
const searchParams = useSearchParams();
const initialStatus = searchParams.get('status') ?? 'all';
const initialRuleId = searchParams.get('ruleId') ?? '';

const [statusFilter, setStatusFilter] = useState(initialStatus);
const [ruleIdFilter, setRuleIdFilter] = useState(initialRuleId);

// Filter by ruleId directly when set from URL (avoids async name resolution issue):
const filtered = logs
  .filter(l => showShadow || l.mode !== 'shadow')
  .filter(l => statusFilter === 'all' || l.status === statusFilter)
  .filter(l => !ruleIdFilter || l.ruleId === ruleIdFilter)
  .filter(l => !search || l.ruleName.toLowerCase().includes(search.toLowerCase()));
```

**Prevent double-fetch on mount:** Use a ref to skip the first `statusFilter` change effect:

```tsx
const isInitialMount = useRef(true);
useEffect(() => {
  if (isInitialMount.current) { isInitialMount.current = false; return; }
  refresh();
}, [statusFilter, refresh]);
```

**File**: `apps/web/src/app/(dashboard)/schedules/page.tsx` (inside Suspense wrapper from Phase 4.1)

Read `newWindow` param to auto-open freeze window form:
```tsx
const searchParams = useSearchParams();
useEffect(() => {
  if (searchParams.get('newWindow') === 'true') setShowFreezeForm(true);
}, [searchParams]);
```

### Tests (write alongside implementation - TDD)

#### Unit Tests
- Command palette includes freeze commands with confirmation step
- Freeze command requires second Enter to execute (not instant)
- Logs page reads status filter from URL params without double-fetch
- Logs page filters by ruleId from URL (not by resolved name)
- Schedules page opens form when newWindow=true

### Success Criteria

#### Automated Verification
- [x] TypeScript compiles
- [x] Linting passes
- [ ] Unit tests pass

#### Manual Verification
- [ ] Cmd+K shows schedule and approval commands
- [ ] "Quick freeze (1 hour)" requires confirmation step (Enter twice)
- [ ] Confirmed freeze shows toast with "Undo" action
- [ ] "View recent failures" navigates to logs with failure filter
- [ ] Navigating to `/logs?status=failure` pre-filters to failures (no double-fetch flash)
- [ ] Navigating to `/logs?ruleId=xxx` filters to that specific rule
- [ ] Navigating to `/schedules?newWindow=true` opens the form

---

## Testing Strategy

Tests are **not** optional or a trailing follow-up. The preferred approach is **TDD**:
- Write tests alongside or before implementation, not after
- Each phase above includes its own test specifications
- A phase is not complete until its tests are written and passing
- Use the `manage-tests` skill (planning mode) when specifying tests for each phase

### Test Categories

| Phase | Unit Tests | Integration Tests | Manual Tests |
|-------|-----------|------------------|-------------|
| 1: Shared Components | PageHeader, StatBar, ScheduleTimeline, useRulesData | - | Visual verification at desktop+mobile |
| 2: Rules | Stats, sorting+URL, bulk+undo+partial, responsive | - | Full page interaction, keyboard |
| 3: Logs | Name resolution+skeleton, search, CSV, a11y | - | Shadow tint, navigation, export feedback |
| 4: Schedules | State indicator+error, timeline+context, timezone | - | Live state, mobile timeline, freeze impact |
| 5: Approvals | Expiration urgency, history+pagination, context+C key, batch+confirm | - | Full approval flow, keyboard |
| 6: Consistency | PageHeader usage, tooltips, first-visit banner | - | Cross-page visual check |
| 7: Sidebar | Badge+acknowledgment, Ops Pulse+since-last-visit | - | Live indicator, backgrounded tab |
| 8: Command Palette | Freeze confirmation, URL params, no-double-fetch | - | End-to-end command flow |

### Global Guard
All phases must pass: `grep -r 'border-l-[0-9]' apps/web/src/` returning zero matches.

## Performance Considerations

- **useRulesData hook**: Cached in React context (not module-level). Resets on logout/org-switch. Only one fetch per dashboard session with 5-minute TTL refresh on window focus.
- **Sidebar polling**: 4 lightweight calls per minute (2 existing + 2 new). All skip when tab is backgrounded. `getRuleHealthCounts` is a simple count query, not the full rule payload.
- **Approval history**: Paginated (25 per page per status). "Load more" button for older history.
- **ScheduleTimeline**: Pure CSS/SVG rendering. Only re-renders when schedule data changes.
- **Bulk operations**: Uses `Promise.allSettled` for partial failure handling. Undo available for 5 seconds after bulk toggle.
- **Name resolution loading UX**: Skeleton placeholders in name columns, not truncated-ID flash.

## Migration Notes

- One lightweight backend endpoint needed: `GET /api/rules/health-counts` (simple count query, no schema changes)
- All other changes are frontend-only
- No breaking API changes
- No database migrations

## Findings Cross-Reference

### Original Findings (35)

| # | Finding | Phase | Status |
|---|---------|-------|--------|
| 1 | Banned border-l-2 on shadow runs | Phase 3.1 | Planned |
| 2 | Rules: No summary stats | Phase 2.1 | Planned |
| 3 | Logs: No summary stats | Phase 3.5 | Planned |
| 4 | Schedules: No visual timeline | Phase 4.4 | Planned |
| 5 | Logs show rule IDs not names | Phase 3.3 | Planned |
| 6 | Approvals: No context for decisions | Phase 5.4 | Planned |
| 7 | Rules: No bulk operations | Phase 2.3 | Planned |
| 8 | Schedules: No current state indicator | Phase 4.2 | Planned |
| 9 | No onboarding tooltips | Phase 6.3 | Planned |
| 10 | Activity: No search | Phase 3.6 | Planned |
| 11 | No "Needs Attention" badges | Phase 7.1 | Planned |
| 12 | No approval history | Phase 5.3 | Planned |
| 13 | No Rule <-> Log bidirectional links | Phase 2.6 + Phase 3.4 | Planned |
| 14 | Schedules -> Rules invisible | Phase 4.5 | Planned |
| 15 | Inconsistent page headers | Phase 6.1 | Planned |
| 16 | Rules grid doesn't breathe | Phase 2.4 | Planned |
| 17 | Approvals max-w-2xl too narrow | Phase 5.1 | Planned |
| 18 | Schedules: No header quick actions | Phase 4.3 | Planned |
| 19 | Rules: No sorting | Phase 2.2 | Planned |
| 20 | CSV export uses unfiltered logs | Phase 3.7 | Planned |
| 21 | Approvals empty state | Phase 5.5 | Planned |
| 22 | Rules: Avatar shows "?" | Phase 2.5 | Planned |
| 23 | Schedules: Timezone clarity | Phase 4.6 | Planned |
| 24 | Logs: aria-expanded missing | Phase 3.8 | Planned |
| 25 | Logs: Status filters need radiogroup | Phase 3.9 | Planned |
| 26 | Schedules: No delegation | Phase 5.7 | Planned (tooltip) |
| 27 | Reusable StatBar component | Phase 1.2 | Planned |
| 28 | Approval batch operations | Phase 5.6 | Planned |
| 29 | Command palette integration | Phase 8 | Planned |
| 30 | Inline status sparklines | Phase 3.5 | Planned (success rate in stats) |
| 31 | Activity: Live streaming mode | N/A | Not planned (no backend WS/SSE) |
| 32 | Ops Pulse heartbeat indicator | Phase 7.2 | Planned |
| 33 | Rules table role accessibility | Phase 2.7 | Planned |
| 34 | Logs expand aria-expanded | Phase 3.8 | Planned |
| 35 | Logs status filters radiogroup | Phase 3.9 | Planned |

### Review Findings Addressed

| Review | Finding | Resolution |
|--------|---------|------------|
| Senior | Tabs API mismatch (`onChange`, `count`, `children`) | Phase 5.3: Uses `onTabChange`, count in label string, renders content externally |
| Senior | HeartbeatResponse is `{ events }` not array; no rule names | Phase 7.2: Uses `getExecutions` instead of `getHeartbeat` |
| Senior | Sidebar `getRules()` every 60s is expensive | Phase 7.1: Uses lightweight `getRuleHealthCounts` endpoint |
| Senior | `getExecutions` pageSize:1 gives wrong counts | Phase 7.2: Uses `getExecutions({ failure, pageSize: 5 })` with client-side age filter on actual results |
| Senior | Module-level cache stale across orgs | Phase 1.4: React context provider, not module-level cache |
| Senior | `useRuleNames` scope expansion needed for Phase 4 | Phase 1.4: Hook is `useRulesData` with broader `RuleData` type from the start |
| Senior | Tabs doesn't support per-tab content | Phase 5.3: Content rendered externally based on `activeTab` state |
| Consumer | No "5-minute health check" triage | Phase 7.2: Ops Pulse popover serves as triage hub |
| Consumer | Approval expiration urgency missing | Phase 5.2: Time-remaining badges with urgency colors |
| Consumer | New team member onboarding no entry point | Phase 6.4: First-visit banner on Rules page |
| Consumer | Bulk ops no undo/partial failure | Phase 2.3, 5.6: `Promise.allSettled` + undo toasts + confirmation modals |
| Consumer | Schedule timeline lacks workflow impact | Phase 4.3: QuickFreezePopover shows impact count |
| Consumer | Command palette freeze no confirmation | Phase 8.1: Two-step inline confirmation |
| Consumer | Cross-page data dependency loading/error | Phase 1.4: `useRulesData` returns loading/error; Phase 3.3: skeleton in name column |
| Consumer | Approval context insufficient | Phase 5.4: Human-readable action descriptions, notes, "View rule" link |
| Consumer | No "return path" since last visit | Phase 7.2: "Since last visit" summary in Ops Pulse popover |
| Consumer | Sidebar badges alert fatigue | Phase 7.1: Acknowledgment pattern; badge returns only on count change |
| Consumer | Context preview breaks keyboard flow | Phase 5.4: C key toggles context |
| Consumer | CSV export no feedback | Phase 3.7: Toast with count after export |
| Consumer | ScheduleTimeline color accessibility | Phase 1.3: Hatched pattern on freeze windows; aria-labels on segments |
| Consumer | QuickFreezePopover undefined | Phase 4.3: Full specification with impact, duration, reason, thaw toggle |
| Consumer | No safe re-enable path | Phase 2.3: "Enable in shadow mode" option in bulk enable dropdown |
| UX | ScheduleTimeline underspecified | Phase 1.3: Full specification with responsive, states, keyboard, touch, animation |
| UX | No animation timing specs | Shared Motion Spec section at top of plan |
| UX | Keyboard unspecified for bulk ops | Phase 2.3, 5.6: Space, Escape, Cmd+A, Tab to bar |
| UX | Loading/error/empty states inconsistent | Error Handling Rules section; each component specifies states |
| UX | No focus management for overlays | Focus Management Rules section at top of plan |
| UX | Responsive behavior partial | Each component specifies mobile/tablet/desktop behavior |
| UX | No prefers-reduced-motion | Shared Motion Spec: all animations respect `useReducedMotion()` |
| UX | Color-only status in StatBar | Phase 1.2: Mandatory status dot when variant applied |
| UX | Floating bar overlaps content | Phase 2.3: `pb-20` on content; full-width bottom sheet on mobile |
| UX | useRuleNames lacks error/stale | Phase 1.4: `error` boolean, `refetch()`, context-based cache |
| UX | OpsPulse unbounded polling | Phase 7: All polling pauses on `document.hidden` |
| UX | No PageHeader enforcement | Phase 1.1: `PageHeader` component; Phase 6.1 applies to all pages |
| UX | Command palette no error handling | Phase 8.1: Close first, then persistent toast with outcome |
| UX | Approval history unpaginated | Phase 5.3: Paginated with "Load more" |
| UX | Batch deny no confirmation | Phase 5.6: Confirmation modal listing rule names |
| UX | ARIA live for StatBar | Phase 1.2: `aria-live="polite" aria-atomic="true"` |
| UX | Sort not persisted | Phase 2.2: Persisted in URL searchParams |
| UX | No border-l grep guard | Success criteria in every phase + global guard |
| Validator | `useSearchParams` without Suspense | Phase 3.2, 4.1: Suspense boundaries added |
| Validator | Sidebar API explosion with full `getRules()` | Phase 7.1: Uses lightweight `getRuleHealthCounts` endpoint |
| Validator | Phase 3+8 async name in useState | Phase 8.2: Filters by `ruleId` directly, not resolved name |
| Validator | Module-level cache stale across orgs | Phase 1.4: React context provider |
| Validator | Approval history unpaginated | Phase 5.3: Paginated with "Load more" |
| Validator | Hook interface mismatch Phase 1 vs Phase 4 | Phase 1.4: `useRulesData` with `RuleData` type including scheduleGuard from the start |
| Validator | Stale selection on poll refresh | Phase 5.6: Selection pruned on poll update |
| Validator | CSV export during name loading | Phase 3.7: Export button disabled while namesLoading |
| Validator | HeartbeatResponse type mismatch | Phase 7.2: Uses `getExecutions` instead |
| Validator | Data fetching lift breaks encapsulation | Phase 4.4: Uses shared ScheduleDataContext instead of lifting |
| Validator | Double-fetch on status filter URL init | Phase 8.2: Skip initial mount effect with useRef flag |
| Validator | Naming inconsistency Activity vs Logs | Phase 6.5: Standardized to "Activity" |
| Validator | Promise.all partial failure | Phase 2.3, 5.6: `Promise.allSettled` throughout |
| Validator | Keyboard shortcut conflict risk | Phase 5.6: Batch mode disables A/D shortcuts; documented in Phase 6 |
| Senior (Loop 2) | `getApprovals` pagination signature mismatch | Required API Client Changes section + Phase 5.3 uses extended signature |
| Senior (Loop 2) | `toggleRule` vs `setRuleMode` for bulk ops | Phase 2.3: Changed to `apiClient.setRuleMode(id, newMode)` |
| Senior (Loop 2) | Tabs `children` ARIA regression from external rendering | Phase 5.3: Changed to conditional children inside `<Tabs>` (matching codebase pattern) |
| Validator (Loop 2) | `RulesDataProvider` position unspecified | Phase 1.4: Placed in `(dashboard)/layout.tsx` after existing providers |
| Validator (Loop 2) | Existing sidebar polls lack visibility guard | Phase 7.1: Unified poll function with `document.hidden` guard for ALL calls |

## References

- Original issue: #38
- Branch: `feature/issue-38-dashboard-tools`
- API client: `apps/web/src/lib/api-client.ts`
- Shared UI: `apps/web/src/components/ui/`
- Motion system: `apps/web/src/components/ui/motion.tsx`
- Tabs component: `apps/web/src/components/ui/tabs.tsx` (API: `onTabChange`, `tabs: { id, label }[]`, required `children`)
- Existing patterns: `apps/web/src/app/(dashboard)/dashboard/page.tsx`, `apps/web/src/components/dashboard/quick-stats-panel.tsx`
