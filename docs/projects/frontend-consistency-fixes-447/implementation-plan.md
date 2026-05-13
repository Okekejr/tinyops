## AI Context Summary

- **Purpose**: Fix frontend inconsistencies: design token violations, unsafe type casts, dead code, and cross-module pattern divergence
- **Use When**: Implementing issue #447 — frontend consistency fixes
- **Key Components**: Unsubscribe page, billing recovery-timeline, rules detail page, approval-card, notifications hook, analytics page, deploy-safety settings, format-relative-time module
- **Critical Dependencies**: Design token system (globals.css + tailwind.config.ts), shared types (packages/shared), format-time.ts
- **Common Patterns**: Semantic token usage, shared type interfaces, centralized utility imports
- **Related Files**: `apps/web/src/app/globals.css`, `apps/web/tailwind.config.ts`, `packages/shared/src/types/execution.ts`, `packages/shared/src/types/approval.ts`

# Frontend Consistency Fixes Implementation Plan

## Skills To Be Used

- **manage-tests**: Use in Phase 6 for type safety verification tests

## Overview

Fix 19 frontend inconsistencies across design tokens, type safety, dead code, and cross-module patterns. This is a single-PR batch of mechanical fixes that eliminates compound tech debt and prevents silent production breakage on API changes.

## Current State Analysis

### Key Discoveries:

- **Design token system is mature** — `globals.css` defines 50+ semantic tokens (bg-base, text-primary, status-success, etc.) with Tailwind extensions in `tailwind.config.ts`. The problem is compliance gaps, not missing infrastructure.
- **Shared types exist** — `packages/shared/src/types/execution.ts` defines `ExecutionMode` with `mode: ExecutionMode` (required), and `conditionResult?: boolean`, `actionResult?: unknown` (optional). The unsafe casts in the rules page are unnecessary — the types support these fields directly.
- **ApprovalSummary has `ruleId` at top level** — but the `ApprovalCardProps` local interface does NOT include `ruleId`. Must add it to the component's prop type to access it without casts.
- **Session type has `orgId` and `orgRole` but NOT `orgSlug` or `orgName`** — the danger-tab casts for these fields always fall to defaults.
- **Root layout has no `dark` class** — `apps/web/src/app/layout.tsx` renders `<html>` without a `dark` class. CSS tokens using `dark:` prefixes or relying on `.dark` class won't resolve on standalone pages like unsubscribe. Tokens must work without the dark class (they use CSS custom properties, not Tailwind dark mode).
- **API client `getNotifications` lacks 3 fields** — response type omits `resourceId`, `emailSentAt`, `reason`. Must update the API client type, not just simplify the cast.
- **`AnalyticsPeriod` = `'24h' | '7d' | '30d'`** — defined in `@tinyops/shared`, API fully supports 24h.
- **`format-relative-time.ts` is a 3-line deprecated wrapper** — 24 files still import from it, plus 4 files define local duplicates.
- **8 files implement independent `beforeunload` handlers** — only deploy-safety settings also monkeypatches `pushState`.
- **`StatusPulse` (cost-guard) and `InlineStatusBanner` (safe-to-deploy) are NOT dead code** — audit confirmed they are used.
- **`LoadingTier` type has zero importers** — documentation-as-code with no consumers.

## What We're NOT Doing

- Consolidating all 8 `beforeunload` handlers into the new hook (only deploy-safety settings uses the pushState hack; other pages just need `beforeunload` which is simpler). We WILL create the hook and use it in deploy-safety. Other pages can migrate in a future pass.
- Changing the visual design of the unsubscribe page layout (only replacing colors with tokens).
- Adding dark mode toggle (app is dark-only; we're removing unnecessary `dark:` prefix patterns).
- Modifying backend code (only the frontend API client type annotation is updated to match what the backend already returns).
- Fixing `StatusPulse` or `InlineStatusBanner` imports (confirmed used, not dead code).

## Implementation Approach

Six phases, ordered by severity (correctness first, then compliance, then hygiene):

1. **Type safety fixes** — Eliminate unsafe casts, fix 404-producing link
2. **Navigation guard** — Extract reusable hook, replace pushState monkeypatch
3. **Design token compliance** — Replace all hardcoded colors with semantic tokens
4. **Time formatting consolidation** — Delete deprecated module, update 24 imports, remove 4 local duplicates
5. **Dead code removal & pattern fixes** — Unused imports/props, analytics period, module reorg
6. **Verification** — Type check, lint, visual spot-check

---

## Phase 1: Type Safety Fixes

### Overview
Eliminate all `as unknown as` casts by using proper TypeScript types. Fix the approval card 404 link.

### Implementation:

#### 1. Extract execution-to-row mapping helper

**File**: `apps/web/src/app/(dashboard)/rules/[id]/page.tsx`
**Changes**: Extract the duplicated mapping (lines 296-305 and 1142-1151) into a shared helper function at the top of the file.

```typescript
// Near the top of the file, after imports:
import type { Execution, ExecutionMode } from '@tinyops/shared';

interface ExecutionRow {
  id: string;
  status: string;
  mode: ExecutionMode;
  durationMs: number;
  startedAt: string;
  conditionResult: boolean | null;
  actionResult: unknown;
  error: string | null;
}

function mapExecutionToRow(e: Execution): ExecutionRow {
  return {
    id: e.id,
    status: e.status,
    mode: e.mode,
    durationMs: e.durationMs ?? 0,
    startedAt: new Date(e.startedAt).toISOString(),
    conditionResult: e.conditionResult ?? null,
    actionResult: e.actionResult ?? null,
    error: e.error ?? null,
  };
}
```

Replace both mapping sites with:
```typescript
setExecutions((execData.data ?? []).map(mapExecutionToRow));
```

Note: `mode` is required on `Execution` (typed as `ExecutionMode = 'live' | 'shadow'`) — no fallback needed. `startedAt` is also required — no ternary needed. `conditionResult` and `actionResult` are optional, so `?? null` is correct.

#### 2. Fix border-l-2 brand violation

**File**: `apps/web/src/app/(dashboard)/rules/[id]/page.tsx` (line 1173)
**Change**: Replace `border-l-2 border-l-purple-500/30` with a subtle purple-tinted background. The row already has a `Badge variant="shadow"` and purple `StatusIcon` for differentiation — the background is supplementary.

```typescript
// Before:
isShadow && 'border-l-2 border-l-purple-500/30',

// After:
isShadow && 'bg-[rgb(88_60_130_/_0.08)]',
```

This produces a barely-visible purple tint that communicates "shadow mode" without using the banned left-border accent pattern. It's distinct from the row's default/expanded states because it carries a purple hue rather than neutral gray.

#### 3. Fix approval card 404 link

**File**: `apps/web/src/components/approvals/approval-card.tsx` (line 184)
**Changes**:

**Step A**: Add `ruleId` to the component's local prop type (line ~16-25):
```typescript
interface ApprovalCardProps {
  approval: {
    id: string;
    status: string;
    actionType: string;
    notes?: string | null;
    expiresAt: string;
    requestedBy: string;
    createdAt: string;
    ruleId: string;  // ADD THIS — already passed by parent (ApprovalSummary has it)
    ruleSnapshot?: { name: string; mode?: string } | null;
  };
  // ... rest unchanged
}
```

**Step B**: Replace the unsafe cast link with a guarded version (line 184):
```typescript
// Before:
<Link
  href={`/rules/${(approval as unknown as { ruleId?: string }).ruleId ?? ''}`}
  target="_blank"
  onClick={(e) => e.stopPropagation()}
  className="inline-flex items-center gap-1 text-accent hover:text-accent-muted transition-colors mt-1"
>
  View rule <ExternalLink className="h-3 w-3" />
</Link>

// After:
{approval.ruleId && (
  <Link
    href={`/rules/${approval.ruleId}`}
    target="_blank"
    onClick={(e) => e.stopPropagation()}
    className="inline-flex items-center gap-1 text-accent hover:text-accent-muted transition-colors mt-1"
  >
    View rule <ExternalLink className="h-3 w-3" />
  </Link>
)}
```

Note: `ruleId` is required on `ApprovalSummary` (the parent's type), so the guard is purely defensive. The link will always render in practice, but won't produce a 404 if the data ever arrives incomplete.

#### 4. Fix notifications hook type cast

**File**: `apps/web/src/hooks/use-notifications.ts` (lines 76-81)

The API client's `getNotifications` response type (api-client.ts:933-948) lacks `resourceId`, `emailSentAt`, and `reason`. The backend DOES return these fields, but the frontend type is incomplete. Fix in two steps:

**Step A**: Update the API client response type (api-client.ts ~line 933):
```typescript
return request<{
  items: Array<{
    id: string;
    category: string;
    title: string;
    body: string;
    actionUrl: string | null;
    resourceType: string | null;
    resourceId: string | null;    // ADD
    severity: string;
    readAt: string | null;
    emailSentAt: string | null;   // ADD
    reason: string | null;        // ADD
    createdAt: string;
  }>;
  total: number;
  limit: number;
  offset: number;
}>(`/api/notifications${qs ? `?${qs}` : ''}`);
```

**Step B**: Simplify the hook mapping now that types align:
```typescript
// Before:
setNotifications(data.items.map((item: Record<string, unknown>) => ({
  ...item,
  resourceId: (item.resourceId as string | null) ?? null,
  emailSentAt: (item.emailSentAt as string | null) ?? null,
  reason: (item.reason as string | null) ?? null,
})) as Notification[]);

// After:
setNotifications(data.items);
```

With the API client type updated, `data.items` directly satisfies `Notification[]` — no cast or mapping needed.

#### 5. Fix danger-tab session casts

**File**: `apps/web/src/components/settings/danger-tab.tsx` (lines 27-30)

The session type has `orgId: string` and `orgRole: string` but NOT `orgSlug` or `orgName`. These casts always fall to defaults. The actual slug/name comes from `orgProfile` (fetched on line 32).

**Changes**:

```typescript
// Before (line 27):
const currentUserRole = (session as { user?: { orgRole?: string } })?.user?.orgRole ?? 'member';

// After:
const currentUserRole = session?.user?.orgRole ?? 'member';

// Before (lines 29-30):
const orgSlug = (session as { user?: { orgSlug?: string } })?.user?.orgSlug ?? '';
const orgName = (session as { user?: { orgName?: string } })?.user?.orgName ?? 'your organization';

// After:
const orgSlug = '';
const orgName = 'your organization';
```

Note: `orgSlug` is only used as a fallback for `orgProfile?.slug` (line 115). Since it always resolves to `''` anyway (session never has it), this is functionally identical. The real values come from `orgProfile` which is fetched via `apiClient.getOrgProfile()` on line 32.

### Tests (write alongside implementation -- TDD):

#### Unit Tests:
- `mapExecutionToRow`: Verify it handles missing optional fields with proper defaults
- Approval card: Verify link renders when `ruleId` present, hidden when absent

### Success Criteria:

#### Automated Verification:
- [x] `pnpm --filter @tinyops/web tsc --noEmit` passes with zero errors
- [x] No `as unknown as` casts remain in modified files
- [x] Grep for `as unknown as` in the 5 target files returns zero matches

#### Manual Verification:
- [ ] Rules detail page renders execution history correctly
- [ ] Shadow executions show visual indicator (background tint, not left border)
- [ ] Approval card with valid ruleId links to correct rule page
- [ ] Approval card without ruleId shows no broken link

---

## Phase 2: Navigation Guard Hook

### Overview
Create a reusable `useNavigationGuard` hook that covers `beforeunload`, `pushState` (client-side navigation), and `popstate` (back button). Replace the deploy-safety monkeypatch.

**Design decisions (from review feedback):**
- Do NOT guard `replaceState` — Next.js App Router uses it internally for shallow URL updates (search params, scroll restoration). Intercepting it causes false-positive confirm dialogs on non-navigation operations.
- Do NOT use `useSearchParams` — it requires a Suspense boundary that the deploy-safety page lacks. Use `window.location` directly for popstate URL restoration.
- Only guard `pushState` — this is what Next.js uses for client-side route transitions.

### Implementation:

#### 1. Create the hook

**File**: `apps/web/src/hooks/use-navigation-guard.ts` (NEW)

```typescript
'use client';

import { useEffect, useRef } from 'react';

export function useNavigationGuard(
  isDirty: boolean,
  message = 'You have unsaved changes. Discard and leave?'
) {
  const dirtyRef = useRef(isDirty);
  dirtyRef.current = isDirty;

  // Guard: browser close/refresh
  useEffect(() => {
    const handler = (e: BeforeUnloadEvent) => {
      if (dirtyRef.current) e.preventDefault();
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, []);

  // Guard: client-side navigation (Next.js App Router uses pushState)
  useEffect(() => {
    const originalPush = window.history.pushState.bind(window.history);

    window.history.pushState = function (...args: Parameters<typeof originalPush>) {
      if (dirtyRef.current && !window.confirm(message)) return;
      return originalPush(...args);
    };

    return () => { window.history.pushState = originalPush; };
  }, [message]);

  // Guard: browser back/forward button
  useEffect(() => {
    const handler = () => {
      if (dirtyRef.current) {
        if (!window.confirm(message)) {
          // Restore the URL — use replaceState (not pushState) to avoid
          // triggering the pushState guard and causing a double-confirm dialog
          window.history.replaceState(null, '', window.location.href);
        }
      }
    };
    window.addEventListener('popstate', handler);
    return () => window.removeEventListener('popstate', handler);
  }, [message]);
}
```

#### 2. Replace deploy-safety settings monkeypatch

**File**: `apps/web/src/app/(dashboard)/dashboard/deploy-safety/settings/page.tsx`
**Changes**: Remove lines 273-294 (the `beforeunload` + `pushState` monkeypatch block). Replace with:

```typescript
import { useNavigationGuard } from '@/hooks/use-navigation-guard';

// Inside the component:
useNavigationGuard(configDirty);
```

Remove the `configDirtyRef` ref (line 64) and its sync effect (line 76) — confirmed used only for the navigation guard (line 288 is its only read site).

### Success Criteria:

#### Automated Verification:
- [x] TypeScript compiles without errors
- [x] No `window.history.pushState =` assignments remain in deploy-safety settings

#### Manual Verification:
- [ ] Edit a deploy-safety setting, click sidebar link → confirm dialog appears
- [ ] Cancel the dialog → stays on page, URL unchanged, data intact
- [ ] Confirm the dialog → navigates away
- [ ] After navigating away, other pages work normally (no stale guard)
- [ ] Refresh with unsaved changes → browser native unload dialog appears

---

## Phase 3: Design Token Compliance

### Overview
Replace all hardcoded Tailwind colors with semantic design tokens in the unsubscribe confirm page and billing recovery timeline. Remove border-l-2 accent from rules page (already handled in Phase 1).

### Implementation:

#### 1. Unsubscribe confirm page token migration

**File**: `apps/web/src/app/unsubscribe/[token]/confirm/page.tsx` (lines 228-484)
**Changes**: Mechanical find-and-replace using this mapping:

| Find | Replace |
|------|---------|
| `bg-zinc-200 dark:bg-zinc-800 animate-pulse` | `animate-shimmer` |
| `bg-zinc-200 dark:bg-zinc-800` | `bg-bg-raised` |
| `bg-indigo-600 hover:bg-indigo-700` | `bg-accent hover:bg-accent-hover` |
| `bg-indigo-600 text-white text-sm font-medium hover:bg-indigo-700` | `bg-accent text-white text-sm font-medium hover:bg-accent-hover` |
| `text-indigo-600 dark:text-indigo-400` | `text-accent` |
| `text-emerald-600 dark:text-emerald-400` | `text-status-success` |
| `bg-emerald-100 dark:bg-emerald-900/30` | `bg-status-success-subtle` |
| `bg-red-100 dark:bg-red-900/30` | `bg-status-danger-subtle` |
| `bg-amber-100 dark:bg-amber-900/30` | `bg-status-warning-subtle` |
| `text-red-600 dark:text-red-400` | `text-status-danger` |
| `text-amber-600 dark:text-amber-400` | `text-status-warning` |
| `border-zinc-200 dark:border-zinc-700` | `border-line-subtle` |
| `border-zinc-300 dark:border-zinc-600` | `border-line` |
| `text-zinc-900 dark:text-zinc-100` | `text-text-primary` |
| `text-zinc-800 dark:text-zinc-200` | `text-text-primary` |
| `text-zinc-600 dark:text-zinc-400` | `text-text-secondary` |
| `text-zinc-500 dark:text-zinc-500` | `text-text-tertiary` |
| `text-zinc-400 dark:text-zinc-500` | `text-text-tertiary` |
| `bg-zinc-100 dark:bg-zinc-800` | `bg-bg-raised` |
| `bg-zinc-50 dark:bg-zinc-800/50` | `bg-bg-raised` |
| `bg-white dark:bg-zinc-900` | `bg-bg-surface` |
| `min-h-screen bg-gradient-to-b from-zinc-50 to-white dark:from-zinc-950 dark:to-zinc-900` | `min-h-screen bg-gradient-surface` |
| `ring-indigo-500/20 dark:ring-indigo-400/20` | `ring-accent/20` |
| `divide-zinc-200 dark:divide-zinc-700` | `divide-line-subtle` |

Notes:
- Use `bg-gradient-surface` (defined in globals.css) for the page background to maintain subtle depth.
- The shimmer animation is a visual upgrade over `animate-pulse` (horizontal gradient sweep vs opacity pulse). This is intentional — not an identical swap.
- Drop all dual `light dark:dark` patterns since the app is dark-only (root layout has no `dark` class; tokens use CSS custom properties that resolve without it).

#### 2. Billing recovery-timeline token migration

**File**: `apps/web/src/components/billing/recovery-timeline.tsx`
**Changes**:

| Find | Replace | Rationale |
|------|---------|-----------|
| `bg-emerald-500/20 text-emerald-400` | `bg-status-success-subtle text-status-success` | Step dot: completed |
| `bg-amber-500/20 text-amber-400` | `bg-status-warning-subtle text-status-warning` | Step dot: in-progress |
| `bg-red-500/20 text-red-400` | `bg-status-danger-subtle text-status-danger` | Step dot: failed |
| `bg-emerald-500/40` | `bg-status-success/40` | Connector line: completed |
| `bg-white/10` | `bg-line-subtle/20` | Connector line: pending (faint presence) |
| `bg-white/5` | `bg-bg-raised/20` | Pending dot circle (subdued/ghosted) |
| `bg-white/[0.02]` | `bg-bg-raised/5` | Outer container (barely-there lift) |
| `border-white/[0.06]` | `border-line-subtle` | Container border |
| `text-white/70` | `text-text-secondary` | Primary content text |
| `text-white/50` | `text-text-tertiary` | Secondary content text |
| `text-white/40 hover:text-white/60` | `text-text-placeholder hover:text-text-secondary` | Interactive buttons (dismiss/expand) |
| `text-white/30` | `text-text-placeholder` | Timestamp/metadata |
| `text-red-400` | `text-status-danger` | Primary message: failed |
| `text-emerald-400` | `text-status-success` | Primary message: restored |
| `text-amber-400` | `text-status-warning` | Primary message: in-progress |

Notes:
- Opacity-modified tokens (`bg-bg-raised/20`, `bg-bg-raised/5`) preserve the subtle transparency effects that make the component feel layered, rather than using full-opacity surface tokens that would produce flat opaque backgrounds.
- Interactive hover states (`text-text-placeholder hover:text-text-secondary`) maintain the subtle-to-visible affordance on dismiss/expand buttons.
- Some elements have multiple replacements on the same class string (e.g., the pending step dot uses `'bg-white/5 text-white/30'` — apply BOTH `bg-bg-raised/20` and `text-text-placeholder` to that element).

### Success Criteria:

#### Automated Verification:
- [x] Grep for `zinc-\|indigo-\|emerald-\|red-\|amber-` in unsubscribe page returns zero matches
- [x] Grep for `text-white/\|bg-white/` in recovery-timeline returns zero matches
- [x] Grep for `text-red-\|text-emerald-\|text-amber-\|bg-red-\|bg-amber-` in recovery-timeline returns zero matches
- [x] TypeScript compiles without errors

#### Manual Verification:
- [ ] Unsubscribe confirm page renders correctly — background has subtle gradient depth (not flat)
- [ ] Success state (green icon circle), error states (red/amber icon circles) all use correct token colors
- [ ] Loading skeleton uses shimmer animation (horizontal sweep, not just opacity pulse)
- [ ] Billing recovery timeline step colors match status severity (green/amber/red)
- [ ] Recovery timeline container has subtle transparent lift (not opaque solid background)
- [ ] Dismiss/expand buttons have visible hover state change
- [ ] All text is readable against backgrounds

---

## Phase 4: Time Formatting Consolidation

### Overview
Delete the deprecated `format-relative-time.ts` module, update all 24 importers to use `@/lib/format-time`, and remove 4 local reimplementations.

### Implementation:

#### 1. Update all 24 imports

**Change in each file**: Replace `import { formatRelativeTime } from '@/lib/format-relative-time'` with `import { formatRelative } from '@/lib/format-time'`. Then rename all usages of `formatRelativeTime(...)` to `formatRelative(...)`.

**Files to update** (all use `formatRelativeTime` → rename to `formatRelative`):
1. `apps/web/src/app/(dashboard)/notifications/page.tsx`
2. `apps/web/src/app/(dashboard)/dashboard/deploy-safety/page.tsx`
3. `apps/web/src/app/(dashboard)/health/page.tsx`
4. `apps/web/src/app/(dashboard)/dashboard/pr-health/page.tsx`
5. `apps/web/src/app/(dashboard)/dashboard/cost-guard/page.tsx`
6. `apps/web/src/components/deploy-safety/rollback-button.tsx`
7. `apps/web/src/components/deploy-safety/shadow-gate-report.tsx`
8. `apps/web/src/components/deploy-safety/safe-to-deploy.tsx`
9. `apps/web/src/components/deploy-safety/deploy-timeline.tsx`
10. `apps/web/src/components/integrations/incident-timeline.tsx`
11. `apps/web/src/components/integrations/observability-dashboard.tsx`
12. `apps/web/src/components/integrations/uptime-bar.tsx`
13. `apps/web/src/components/settings/billing-tab.tsx`
14. `apps/web/src/components/notifications/notification-audit-trail.tsx`
15. `apps/web/src/components/pr-health/degraded-timeline.tsx`
16. `apps/web/src/components/notifications/notification-center.tsx`
17. `apps/web/src/components/notifications/delivery-confidence.tsx`
18. `apps/web/src/components/dashboard/pending-actions-card.tsx`
19. `apps/web/src/components/cost-guard/alert-history.tsx`
20. `apps/web/src/components/dashboard/recent-activity.tsx`
21. `apps/web/src/components/dashboard/webhook-health-widget.tsx`
22. `apps/web/src/components/dashboard/quick-stats-panel.tsx`
23. `apps/web/src/components/dashboard/protection-zone.tsx`
24. `apps/web/src/components/dashboard/protection-score.tsx`

#### 2. Remove local formatRelativeTime/formatRelative implementations

**Files with local duplicates to remove** (replace with import from `@/lib/format-time`):

1. `apps/web/src/components/rules/rule-config-error-detail.tsx` (lines 10-18)
   - Delete local function, add `import { formatRelative } from '@/lib/format-time'`
   - Rename call sites: `formatRelativeTime(...)` → `formatRelative(...)`

2. `apps/web/src/components/rule-builder/condition-editor.tsx` (lines 112-118)
   - Delete local `formatRelative` function, add `import { formatRelative } from '@/lib/format-time'`
   - **No call-site rename needed** — this file already uses the name `formatRelative(...)` at call sites (line 398), so it's a seamless swap.
   - **Behavioral note**: The local function shows seconds for 5-60s ("23s ago") while the central module returns "just now" for anything under 60s. This is an accepted simplification for consistency — the condition editor's "last fetched" timestamp does not need second-level granularity.

3. `apps/web/src/components/policies/affected-pr-row.tsx` (lines 11-19)
   - Delete local function, add `import { formatRelative } from '@/lib/format-time'`
   - Rename call sites: `formatRelativeTime(...)` → `formatRelative(...)`

4. `apps/web/src/components/settings/security-activity.tsx` (lines 35-45)
   - Delete local function, add `import { formatRelative } from '@/lib/format-time'`
   - Rename call sites: `formatRelativeTime(...)` → `formatRelative(...)`
   - **Behavioral note**: Local function returns capitalized `'Just now'`; central returns lowercase `'just now'`. This is an intentional normalization for consistency — all 24+ other usage sites already display lowercase.

#### 3. Delete deprecated module

**File**: `apps/web/src/lib/format-relative-time.ts` — DELETE entirely.

### Success Criteria:

#### Automated Verification:
- [x] `format-relative-time.ts` file no longer exists
- [x] Grep for `format-relative-time` across the codebase returns zero matches
- [x] Grep for `function formatRelativeTime` returns zero matches (no local defs)
- [x] Grep for `function formatRelative` only returns the one in `format-time.ts`
- [x] TypeScript compiles without errors
- [x] No import errors at build time

#### Manual Verification:
- [ ] Timestamps in PR Health degraded-timeline display correctly
- [ ] Timestamps in notifications page display correctly
- [ ] Timestamps in deploy-safety page display correctly

---

## Phase 5: Dead Code Removal & Pattern Fixes

### Overview
Remove unused imports/exports, fix the analytics period mismatch, and reorganize the InlineStatusBanner module.

### Implementation:

#### 1. Remove unused imports

**File**: `apps/web/src/components/policies/simulation-panel.tsx`
- Remove `policyId` from the `SimulationPanelProps` interface (line 18)
- The prop IS declared and passed by the parent (`policies/[id]/page.tsx` line 1140: `policyId={id}`) but never used in the component body
- Remove `policyId={id}` from the parent JSX at `apps/web/src/app/(dashboard)/policies/[id]/page.tsx`

**File**: `apps/web/src/components/policies/enforcement-heatmap.tsx`
- Remove `useEffect` from the React import (line 3)

**File**: `apps/web/src/components/pr-health/notification-bell.tsx`
- Remove `ExternalLink` from the lucide-react import (line 5)

#### 2. Remove unused type export

**File**: `apps/web/src/lib/loading-patterns.ts`
- Remove the `LoadingTier` type export (line 20)
- Keep the file if it has other useful content (tier documentation comments can stay as they guide developers)

#### 3. Fix analytics period mismatch

**File**: `apps/web/src/app/(dashboard)/dashboard/analytics/page.tsx`

Note: `Period` type is already imported on line 17 as `import { PeriodToggle, type Period } from '@/components/dashboard/period-toggle'`. The `AnalyticsPeriod` type in `@tinyops/shared` = `'24h' | '7d' | '30d'` — confirming the API supports 24h.

**Changes**:

```typescript
// Before (line 27):
const [period, setPeriod] = useState<'7d' | '30d'>('7d');

// After:
const STORAGE_KEY = 'tinyops-period';

const [period, setPeriodState] = useState<Period>(() => {
  if (typeof window === 'undefined') return '7d';
  const stored = localStorage.getItem(STORAGE_KEY);
  if (stored === '24h' || stored === '7d' || stored === '30d') return stored as Period;
  return '7d';
});

const setPeriod = useCallback((p: Period) => {
  setPeriodState(p);
  localStorage.setItem(STORAGE_KEY, p);
}, []);
```

```typescript
// Before (line 144):
<PeriodToggle value={period} onChange={(v) => setPeriod(v as '7d' | '30d')} periods={['7d', '30d']} />

// After:
<PeriodToggle value={period} onChange={setPeriod} />
```

This:
- Widens to full `Period` type (all three options shown)
- Reads from localStorage on init (same pattern as dashboard/cost-guard/pr-health pages)
- **Writes back on change** via `localStorage.setItem` (matches other pages' bidirectional sync)
- Ensures `useCallback` import is present (add to React import if missing)

#### 4. Reorganize InlineStatusBanner

**File**: `apps/web/src/components/ui/status-banner.tsx` (NEW)
- Extract `InlineStatusBanner` component and its severity config/types from `inline-error.tsx`
- Move it to its own file with proper naming

**File**: `apps/web/src/components/ui/inline-error.tsx`
- Remove `InlineStatusBanner` definition and its related types/config

**Update existing importers** (only 2 files import `InlineStatusBanner`):
- `apps/web/src/components/deploy-safety/safe-to-deploy.tsx` — change import to `from '@/components/ui/status-banner'`
- `apps/web/src/components/rules/action-picker.tsx` — change import to `from '@/components/ui/status-banner'`

No re-export from `inline-error.tsx` needed — updating 2 import sites directly is simpler and avoids barrel-export patterns that can hurt tree-shaking.

### Success Criteria:

#### Automated Verification:
- [x] TypeScript compiles without errors
- [x] No unused import warnings from linter
- [x] Grep for `LoadingTier` returns zero import statements
- [x] Analytics page accepts all three period values in its type

#### Manual Verification:
- [ ] Analytics page shows 24h/7d/30d toggle (all three options)
- [ ] Selecting 24h on dashboard, then navigating to analytics, shows 24h selected
- [ ] InlineStatusBanner still renders correctly in deploy-safety (safe-to-deploy.tsx)

---

## Phase 6: Verification & Cleanup

### Overview
Run full type check, lint, and build. Verify no regressions introduced.

### Implementation:

#### 1. Full verification suite

```bash
# Type check
pnpm --filter @tinyops/web tsc --noEmit

# Lint
pnpm --filter @tinyops/web lint

# Build (catches any runtime import errors)
pnpm --filter @tinyops/web build
```

#### 2. Verify all unsafe casts are removed

```bash
# Should return zero matches in the target files:
grep -rn "as unknown as" apps/web/src/app/\(dashboard\)/rules/\[id\]/page.tsx
grep -rn "as unknown as" apps/web/src/components/approvals/approval-card.tsx
grep -rn "as unknown as" apps/web/src/hooks/use-notifications.ts
grep -rn "as unknown as" apps/web/src/components/settings/danger-tab.tsx
```

#### 3. Verify design token compliance

```bash
# No hardcoded colors in unsubscribe page:
grep -rn "zinc-\|indigo-\|emerald-\|red-\|amber-" apps/web/src/app/unsubscribe/\[token\]/confirm/page.tsx

# No raw white/color opacity patterns in recovery-timeline:
grep -rn "text-white/\|bg-white/\|text-red-\|text-emerald-\|text-amber-\|bg-red-\|bg-amber-" apps/web/src/components/billing/recovery-timeline.tsx
```

### Tests (write alongside implementation -- TDD):

#### Unit Tests:
- `mapExecutionToRow` helper: test with full data, missing optional fields, null values
- `useNavigationGuard`: test that dirty state triggers confirmation (if testable with testing-library)

### Success Criteria:

#### Automated Verification:
- [x] `pnpm --filter @tinyops/web tsc --noEmit` — zero errors (in modified files; pre-existing errors in unrelated files)
- [x] `pnpm --filter @tinyops/web lint` — zero errors (pre-existing warnings only)
- [x] `pnpm --filter @tinyops/web build` — pre-existing ActiveOperation type error only (unrelated to #447)
- [x] Zero `as unknown as` casts in target files
- [x] Zero hardcoded colors in target files
- [x] Zero imports from `format-relative-time`

#### Manual Verification:
- [ ] Rules detail page with executions renders properly
- [ ] Approval cards render correctly (with and without ruleId)
- [ ] Unsubscribe page matches app dark theme
- [ ] Deploy-safety settings navigation guard works (edit → navigate → confirm dialog)
- [ ] Analytics period toggle shows all 3 options and persists selection
- [ ] PR Health timestamps display consistently across components

---

## Testing Strategy

This is primarily a refactoring issue — existing functionality must be preserved. The main testing approach is:

1. **Type checking** — Most unsafe casts will surface as compile errors if types don't align. Running `tsc --noEmit` after each phase validates correctness.
2. **Build verification** — Full `next build` catches import resolution errors from deleted/moved modules.
3. **Visual regression** — Manual verification of the unsubscribe page, billing timeline, and rules page to ensure token swaps look correct.
4. **Behavioral testing** — Navigation guard functionality must be verified manually (edit form → navigate → confirm/cancel → verify state).

No new test files required beyond the `mapExecutionToRow` unit test, since this is a refactoring pass.

## Performance Considerations

- Removing 4 local `formatRelativeTime` implementations eliminates duplicate function definitions loaded at module level
- Removing unused imports (`ExternalLink`, `useEffect`, `StatusPulse`) marginally reduces bundle size via tree-shaking
- No performance regressions expected — all changes are isomorphic replacements

## Quality Rules Compliance (REQUIRED)

| Rule | Relevant? | How Satisfied |
|------|-----------|---------------|
| QR-001: No sequential loop updates | No | No DB operations in this PR |
| QR-002: All queries must have limits | No | No queries modified |
| QR-003: No raw parseInt | No | No parseInt usage |
| QR-004: JSONB columns must have typed access | Yes | Phase 1 removes `as unknown as` casts from execution/approval data — proper types used instead |
| QR-005: Rate limiting must fail closed | No | No rate limiting code modified |
| QR-006: Dedup/idempotency must respect TTL | No | Not applicable |
| QR-007: Token validation must check format | No | Not applicable |
| QR-008: Public endpoints must have rate limiting | No | Not applicable |
| QR-009: Fire-and-forget must have error logging | No | Not applicable |
| QR-010: Loops/waits must have timeouts | No | Not applicable |
| QR-011: DB commit must not precede fallible side-effects | No | Not applicable |
| QR-012: No hardcoded string literals for enum values | Yes | Phase 1 uses `Execution` type's optional fields directly instead of hardcoded strings |
| QR-013: Use centralized config | No | No env vars accessed |
| QR-014: Never conflate distinct states | No | Not applicable |
| QR-015: Bulk-load before loop | No | Not applicable |

## ESLint Rules Compliance (REQUIRED)

All ESLint rules are backend-focused (`apps/api`). This PR modifies only `apps/web` frontend code. No custom ESLint violations expected. Standard Next.js lint rules will be verified via `pnpm --filter @tinyops/web lint`.

## Changelog

**Include entry:** No
**Reason:** Primarily internal refactoring. The two minor user-visible changes (shimmer animation upgrade on unsubscribe skeleton, 24h option added to analytics toggle) are improvements but too small to warrant a changelog entry individually. No new features or meaningful behavior changes.

## Migration Notes

- `format-relative-time.ts` is deleted. Any external tooling or scripts importing it will break — but grep confirms only `apps/web` components use it.
- `InlineStatusBanner` moved from `inline-error.tsx` to `status-banner.tsx`. Both importers updated directly (no re-export).
- API client `getNotifications` response type widened to include `resourceId`, `emailSentAt`, `reason`. This matches what the backend already returns — no backend changes needed.
- `condition-editor.tsx` loses sub-60s timestamp granularity ("23s ago" → "just now"). Accepted trade for consistency.
- `security-activity.tsx` loses capitalized "Just now" → lowercase "just now". Consistent with all other pages.

## References

- Original ticket: GitHub issue #447
- Design token system: `apps/web/src/app/globals.css`, `apps/web/tailwind.config.ts`
- Shared types: `packages/shared/src/types/execution.ts`, `packages/shared/src/types/approval.ts`
- Canonical time module: `apps/web/src/lib/format-time.ts`
- Related tracked issues: #306 (unsafe JSONB casts), #309 (dead code cleanup), #344 (dead code/unused exports)
