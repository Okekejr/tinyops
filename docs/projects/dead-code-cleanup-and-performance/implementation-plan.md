## AI Context Summary

- **Purpose**: Systematic dead code removal, dependency cleanup, and performance optimization across the TinyOps monorepo with zero regressions
- **Use When**: Implementing any phase of issue #92 — dead code cleanup and performance improvements
- **Key Components**: `next.config.js`, `package.json` (all 4), `turbo.json`, sidebar, `usePoll`, route skeletons, API list endpoints, BullMQ workers, shared barrel exports
- **Critical Dependencies**: All 29 routes must remain reachable, `/violations/[id]` is externally linked from GitHub, onboarding localStorage state must be preserved
- **Common Patterns**: `usePoll` for data fetching, framer-motion for animations, `apiClient` direct fetch, `'use client'` on all pages
- **Related Files**: `.context/reviews/issue-92-business-review.md`, `.context/reviews/issue-92-ux-review.md`, `.context/reviews/issue-92-consumer-review.md`

# Dead Code Cleanup and Performance Improvements — Implementation Plan

**Issue**: #92
**Branch**: `feature/dead-code-cleanup-and-performance`

## Skills To Be Used

- **manage-tests**: Use in Phases 2, 4, 5, 6 to generate test specs for changed modules
- **senior-review**: Review each PR before merge
- **simplify**: Run after Phase 2 (dead code removal) to check for consolidation opportunities
- **run-tests**: Run after every phase to verify zero regressions
- **audit-codebase**: Run before Phase 1 to generate baseline metrics

## Overview

This plan addresses every finding from three parallel reviews (Business Architect, UX Strategist, Consumer Advocate) of issue #92. It is organized into 8 phases, each producing one atomic, revertable PR. The plan covers:

1. Baseline measurement and route inventory (safety foundation)
2. Dependency cleanup and config hardening (quick wins)
3. Dead code removal across all packages
4. Route-level loading skeletons (highest UX impact)
5. Data fetching optimization (SWR, sidebar consolidation, usePoll fix)
6. API performance (N+1 queries, payload reduction, BullMQ tuning)
7. Bundle optimization (framer-motion LazyMotion, dynamic imports, server components)
8. Build/dev improvements and changelog

## Current State Analysis

### Key Discoveries

- **Codebase size**: ~46K LOC across 175 frontend files, 123 API files, 2 shared packages
- **All 29 page routes use `'use client'`** — server components are completely unused (`apps/web/src/app/`)
- **Zero `loading.tsx` files exist** — navigation shows blank white flash
- **`next.config.js` is minimal** — no `optimizePackageImports`, no `images.remotePatterns`, no bundle analysis (`apps/web/next.config.js`)
- **`crypto` npm package** in `apps/api/package.json` is unnecessary — all imports use Node's built-in `crypto`
- **`@types/js-yaml` is in `dependencies`** instead of `devDependencies` in `apps/web/package.json`
- **framer-motion imported in 93/175 files** — largest bundle contributor, full library loaded
- **Only 3 dynamic imports exist** — CodeEditor (×2) and ChartInner (`apps/web/src/components/dashboard/execution-chart.tsx`)
- **Sidebar makes 3 separate API calls** per mount — approval count, policy attention count, org profile (`apps/web/src/components/dashboard/sidebar.tsx:89-119`)
- **`usePoll` re-renders on every tick** — no shallow comparison of data (`apps/web/src/hooks/use-poll.ts`)
- **Two duplicate template systems** — `apps/web/src/lib/templates.ts` (YAML-based, 8 templates) and `apps/web/src/lib/rule-templates.ts` (form-state, 6 templates) with overlapping entries
- **N+1 queries AND logic bug in `getDashboardSummary()`** — loops through packs with per-pack queries; `ruleIds` variable is computed but never used in WHERE clauses, so `recentFailures` and `lastExecution` queries return org-wide data instead of pack-specific data (`apps/api/src/modules/analytics/analytics.service.ts:141-200`)
- **`getAttentionCount()` loads ALL policies** to count attention items (`apps/api/src/modules/policies/policies.controller.ts:34-50`)
- **`policies.findAll()` has no pagination** — unlike `rules.findByOrg()` which paginates, policies returns every policy for an org with no limit (`apps/api/src/modules/policies/policies.service.ts:68-75`)
- **`turbo.json` has no `inputs` filtering** — rebuilds on any file change
- **API client has ~118 methods, zero caching** — every navigation re-fetches from scratch (`apps/web/src/lib/api-client.ts`, 508 lines)
- **Health endpoint already exists** at `apps/api/src/health.controller.ts` — reports `rss`, `heap`, `uptime`, `version`, `timestamp`
- **BullMQ concurrency at 10** with proper graceful shutdown, stale cleanup every 5 min, log retention at 30/90 days by plan tier
- **`bcryptjs`, `drizzle-orm`, `jsonwebtoken` ARE used in `apps/web`** — imported in `apps/web/src/lib/auth.ts` for server-side NextAuth credential validation. `jsonwebtoken` uses a dynamic `import()` at line 214, which static grep would miss. These are NOT removal candidates.

### Route Inventory (29 routes — all must be preserved)

**Dashboard group** (`apps/web/src/app/(dashboard)/`):
- `/dashboard` — Main dashboard
- `/dashboard/analytics` — Analytics
- `/dashboard/cost-guard` + `/dashboard/cost-guard/settings` — Cost guard zone
- `/dashboard/deploy-safety` + `/dashboard/deploy-safety/settings` — Deploy safety zone
- `/dashboard/pr-health` + `/dashboard/pr-health/settings` — PR health zone
- `/rules` + `/rules/new` + `/rules/[id]` — Rules CRUD
- `/policies` + `/policies/new` + `/policies/[id]` — Policies CRUD
- `/approvals` — Approval queue
- `/logs` — Execution logs
- `/audit-log` — Audit trail
- `/schedules` — Freeze windows & business hours
- `/integrations` — Provider connections
- `/settings` — Organization settings
- `/onboarding` — Multi-step onboarding flow
- `/pr-health/onboarding` — PR health pack onboarding

**Auth & marketing** (`apps/web/src/app/`):
- `/login`, `/signup` — Authentication
- `/invite/[token]` — Team invitation acceptance
- `/violations/[id]` — **EXTERNAL**: Linked from GitHub commit statuses, non-TinyOps users land here
- `/` (marketing), `/pricing`, `/docs` — Public pages

**Zero routes may be removed. Any route change requires a 301 redirect.**

## What We're NOT Doing

- No rewrite of the data fetching layer beyond SWR adoption
- No migration away from framer-motion — only optimizing how it's loaded
- No database schema changes or migrations
- No new features — this is strictly cleanup and optimization
- No changes to authentication or authorization flows
- No changes to the marketing pages (`/`, `/pricing`, `/docs`)

---

## Phase 0: Baseline Measurement & Safety Setup

### Overview
Establish measurable baselines before any changes. This is the foundation that validates every subsequent phase.

### Implementation

#### 1. Record baseline metrics
Run these commands from the monorepo root and save output to `.context/baselines/`:

```bash
# Bundle analysis
pnpm --filter @tinyops/web exec next build 2>&1 | tee .context/baselines/bundle-before.txt

# Build time
time pnpm --filter @tinyops/web build 2>&1 | tee .context/baselines/build-time-before.txt

# Dependency count
jq '.dependencies | length' apps/web/package.json > .context/baselines/dep-count-web.txt
jq '.dependencies | length' apps/api/package.json > .context/baselines/dep-count-api.txt

# TypeScript compilation
pnpm --filter @tinyops/web exec tsc --noEmit 2>&1 | tee .context/baselines/tsc-web-before.txt
pnpm --filter @tinyops/api exec tsc --noEmit 2>&1 | tee .context/baselines/tsc-api-before.txt
```

#### 2. Lighthouse baseline
Run Lighthouse on the deployed preview URL for these pages and save results:
- `/dashboard` (most complex page)
- `/rules` (list view)
- `/policies/[id]` (detail view)
- `/violations/[id]` (external entry point)

Save: LCP, FID, CLS, TTI, Total JS transferred.

#### 3. Web vitals monitoring setup
**File**: `apps/web/src/app/layout.tsx`

Add web vitals reporting to capture real-user metrics:

```tsx
import { SpeedInsights } from '@vercel/speed-insights/next';

// Add inside <body> at the end:
<SpeedInsights />
```

**File**: `apps/web/package.json` — Add `@vercel/speed-insights` to dependencies.

### Success Criteria

#### Automated Verification:
- [ ] `.context/baselines/bundle-before.txt` exists with route-by-route JS sizes
- [ ] `.context/baselines/build-time-before.txt` exists
- [ ] TypeScript compilation passes with zero errors

#### Manual Verification:
- [ ] Lighthouse scores recorded for 4 key pages
- [ ] Baseline document committed for future comparison

---

## Phase 1: Dependency Cleanup & Next.js Config Hardening

### Overview
Quick wins with immediate measurable impact. Remove unnecessary dependencies, fix misplaced ones, and add missing Next.js optimizations. Estimated time: 30 minutes.

### Implementation

#### 1. Remove `crypto` npm package
**File**: `apps/api/package.json`
**Change**: Remove `"crypto": "^1.0.1"` from `dependencies`

All crypto usage in the API imports Node's built-in `crypto` module. The npm `crypto` package is a deprecated polyfill that adds unnecessary weight.

**Verification**: `grep -r "require('crypto')\|from 'crypto'" apps/api/src/` — confirm all imports resolve to Node built-in.

#### 2. Fix `@types/js-yaml` placement
**File**: `apps/web/package.json`
**Change**: Move `"@types/js-yaml": "^4.0.0"` from `dependencies` to `devDependencies`

Type definitions should never be in production dependencies.

#### 3. Add `optimizePackageImports`
**File**: `apps/web/next.config.js`
**Change**: Add experimental optimization for barrel-heavy packages

```js
/** @type {import('next').NextConfig} */
const nextConfig = {
  transpilePackages: ['@tinyops/shared', '@tinyops/db'],
  experimental: {
    optimizePackageImports: [
      'lucide-react',
      'recharts',
      'date-fns-tz',
      'cron-parser',
      'framer-motion',
    ],
  },
};

module.exports = nextConfig;
```

**Why each package**:
- `lucide-react` — 1000+ icon exports, barrel file causes 200-800ms import delays
- `recharts` — Large charting lib, only `AreaChart` + `XAxis` + `YAxis` + `Tooltip` + `Area` used
- `date-fns-tz` — Utility library with many re-exports
- `cron-parser` — Used in schedules, has barrel exports
- `framer-motion` — 93 files import it, barrel exports are expensive

#### 4. Add `images.remotePatterns`
**File**: `apps/web/next.config.js`
**Change**: Enable `next/image` optimization for remote avatar URLs

```js
const nextConfig = {
  transpilePackages: ['@tinyops/shared', '@tinyops/db'],
  images: {
    remotePatterns: [
      { protocol: 'https', hostname: 'avatars.githubusercontent.com' },
      { protocol: 'https', hostname: '*.r2.cloudflarestorage.com' },
    ],
  },
  experimental: {
    optimizePackageImports: [
      'lucide-react',
      'recharts',
      'date-fns-tz',
      'cron-parser',
      'framer-motion',
    ],
  },
};
```

#### 5. Fix sidebar raw `<img>` to use `next/image`
**File**: `apps/web/src/components/dashboard/sidebar.tsx`
**Change**: Replace `<img>` tag(s) for org avatar with `next/image` `<Image>` component.

The `Avatar` component at `apps/web/src/components/ui/avatar.tsx` already uses `next/image` correctly. The sidebar has a separate raw `<img>` implementation for the org avatar that bypasses optimization.

#### 6. Add `@next/bundle-analyzer` for ongoing monitoring
**File**: `apps/web/package.json` — Add `"@next/bundle-analyzer": "^14.2.0"` to devDependencies (match the Next.js major version)
**File**: `apps/web/next.config.js` — Add conditional analyzer wrapping:

```js
const withBundleAnalyzer = require('@next/bundle-analyzer')({
  enabled: process.env.ANALYZE === 'true',
});

module.exports = withBundleAnalyzer(nextConfig);
```

### Tests (write alongside implementation — TDD)

#### Verification Commands:
```bash
# Ensure no runtime crypto import breaks
cd apps/api && pnpm build

# Ensure Next.js builds with new config
cd apps/web && pnpm build

# Compare bundle size
cd apps/web && ANALYZE=true pnpm build  # opens bundle visualizer

# TypeScript still compiles
cd apps/web && npx tsc --noEmit
cd apps/api && npx tsc --noEmit
```

### Success Criteria

#### Automated Verification:
- [ ] `pnpm build` succeeds in all packages
- [ ] `tsc --noEmit` passes in `apps/web` and `apps/api`
- [ ] `crypto` no longer appears in `apps/api/package.json` dependencies
- [ ] `@types/js-yaml` is in `devDependencies` not `dependencies` in `apps/web/package.json`
- [ ] `next.config.js` contains `optimizePackageImports` and `images.remotePatterns`
- [ ] Bundle size decreased (compare `next build` output to baseline)

#### Manual Verification:
- [ ] `ANALYZE=true pnpm build` shows reduced chunk sizes for lucide-react and framer-motion
- [ ] Avatar images load correctly throughout the app (sidebar org avatar, team member rows, activity feed)
- [ ] No visual regressions on any page

---

## Phase 2: Dead Code Removal

### Overview
Systematic sweep to remove unused components, exports, dependencies, CSS, and commented-out code blocks across the entire monorepo. Every removal is verified by grep across all packages before deletion.

### Implementation

#### 1. Remove unused npm dependencies

**Safety check for each**: `grep -r "from '<package>'\|require('<package>')" apps/ packages/` must return zero results.

**Known safe dependencies (DO NOT remove)**:
- `apps/web/bcryptjs` — imported in `apps/web/src/lib/auth.ts:4` for NextAuth credential validation
- `apps/web/drizzle-orm` — imported in `apps/web/src/lib/auth.ts:6` for server-side DB queries
- `apps/web/jsonwebtoken` — dynamically imported in `apps/web/src/lib/auth.ts:214` for JWT signing in NextAuth session callback. **Warning**: static grep (`grep -r "from 'jsonwebtoken'"`) will NOT find this because it uses `import('jsonwebtoken')`. Always check for dynamic imports with `grep -r "import('jsonwebtoken')\|import(\"jsonwebtoken\")"` as well.

**Candidates to investigate** (run grep including dynamic imports to confirm):
- Run both static and dynamic import grep for every candidate: `grep -rE "from ['\"]<pkg>['\"]|import\(['\"]<pkg>['\"]" apps/ packages/`

#### 2. Remove unused component files

**Safety protocol per file**:
1. `grep -r "from.*/<component-name>" apps/web/src/` — zero results = safe to remove
2. Check `git log --since="30 days ago" -- <file>` — if recent, verify no open PRs reference it
3. `gh pr list --state open --search "<component-name>"` — check open PRs

**Candidate scan approach**: For each file in `apps/web/src/components/`, check if its exports are imported anywhere. Focus on files with zero importers.

#### 3. Remove unused shared package exports

**File**: `packages/shared/src/index.ts`
**Safety**: For each export, grep both `apps/web/src/` AND `apps/api/src/`. Only remove if neither consumer imports it.

**Known duplications to resolve**:
- `packages/shared/src/types/` — check for type exports never imported by either app

#### 4. Consolidate template files

**File**: `apps/web/src/lib/templates.ts` (166 lines, YAML-based, 8 templates) — imported in 1 file: `custom-rule-onboarding.tsx`
**File**: `apps/web/src/lib/rule-templates.ts` (119 lines, form-state, 6 templates) — imported in 2 files: `rules/new/page.tsx`, `template-picker.tsx`

**Action**:
1. Check where each is imported:
   - `templates.ts` — only used in `custom-rule-onboarding.tsx` for onboarding YAML preview
   - `rule-templates.ts` — used in rule creation template picker
2. If `templates.ts` is only used in one file, inline it or merge the needed templates into `rule-templates.ts`
3. Remove overlapping templates (`vercel-cost-spike` ≈ `vercel-cost-guard`, `deploy-notification` appears in both)

**CRITICAL SAFETY**: Before any template removal or renaming, grep all onboarding flow components (`apps/web/src/components/onboarding/`) for template ID references. Any template ID referenced by the onboarding flow is frozen — do not rename or remove it. The onboarding "select pack" step uses template previews; broken template IDs would show empty YAML previews to new users during their first experience. Add a test verifying each onboarding pack has resolvable template previews.

#### 4b. Guard localStorage keys during dead code removal

Before removing ANY utility file, check for localStorage/sessionStorage usage:
1. `grep -r "localStorage\|sessionStorage" apps/web/src/` — document all known storage keys
2. Known critical keys: `tinyops-onboarding-state` (onboarding progress persistence), any sidebar/settings preferences
3. Any file that reads or writes localStorage is HIGH RISK for removal — verify its storage keys are still being read by the replacement code
4. The `apps/web/src/lib/onboarding-persistence.ts` file and its localStorage keys are especially critical — the "Resume where you left off" banner depends on these keys being readable

#### 5. Remove commented-out code blocks (> 5 lines)

**Scan**: `grep -rn "^[[:space:]]*//.*$" apps/ packages/ --include="*.ts" --include="*.tsx"` — review blocks of 5+ consecutive comment lines that look like dead code (not documentation).

#### 6. Remove unused CSS/Tailwind classes

**File**: `apps/web/src/app/globals.css`
**Check**: The `glass` utility class — verify it's used somewhere. The `text-balance` utility — verify it's used. The `scrollbar-hide` utility — verify it's used.

**File**: `apps/web/tailwind.config.ts`
**Check**: The `2xs` font size — verify it's referenced. Custom animations — verify each is used.

#### 7. Remove unused API service methods

For each module in `apps/api/src/modules/`, check:
1. Every public method on the service — is it called by the controller?
2. Every controller endpoint — is it called by `apps/web/src/lib/api-client.ts`?
3. Any guards or middleware registered but not applied to routes?

### Tests (write alongside implementation — TDD)

#### After each removal batch:
```bash
# Full build
pnpm build

# TypeScript compilation
cd apps/web && npx tsc --noEmit
cd apps/api && npx tsc --noEmit

# Run test suites
pnpm test

# Verify no broken imports
cd apps/web && pnpm dev  # smoke test
```

### Success Criteria

#### Automated Verification:
- [ ] `pnpm build` succeeds in all packages
- [ ] `tsc --noEmit` passes everywhere
- [ ] `pnpm test` — all tests pass
- [ ] Zero unused npm dependencies (verified by grep)
- [ ] Zero commented-out code blocks > 5 lines

#### Manual Verification:
- [ ] All 29 routes load correctly
- [ ] Template picker in rule creation shows correct templates
- [ ] Onboarding pack previews render YAML templates correctly (not blank)
- [ ] No missing components on any page
- [ ] **IMMEDIATE after any code removal**: Verify `/violations/[id]` with a known violation ID in an unauthenticated browser session. Confirm: renders without login, shows policy name, shows pass/fail status, shows PR details. This is the FIRST manual check.
- [ ] Verify onboarding resume: start onboarding → close tab → return → "Resume where you left off" banner appears
- [ ] Verify localStorage-dependent features beyond onboarding: dismiss upgrade banner → navigate away → return (banner stays dismissed); dismiss notification bell prompt → return (stays dismissed); repo-switcher selection persists across navigation
- [ ] Run `grep -r "localStorage\|sessionStorage" apps/web/src/` before AND after removal — the set of storage key strings must not shrink (no key should become orphaned or unreadable)
- [ ] Run the 12-flow regression checklist (see Phase 8)

---

## Phase 3: Turbo Build & TypeScript Optimization

### Overview
Optimize the build pipeline: add input filtering to turbo tasks, verify TypeScript compilation performance, and improve dev server startup.

### Implementation

#### 1. Add `inputs` filtering to turbo tasks
**File**: `turbo.json`

```json
{
  "$schema": "https://turbo.build/schema.json",
  "globalDependencies": [".env"],
  "tasks": {
    "build": {
      "dependsOn": ["^build"],
      "inputs": ["src/**", "package.json", "tsconfig.json", "next.config.*", ".env*"],
      "outputs": ["dist/**", ".next/**"]
    },
    "dev": {
      "cache": false,
      "persistent": true
    },
    "lint": {
      "inputs": ["src/**", "package.json", ".eslintrc.*", "eslint.config.*"]
    },
    "test": {
      "dependsOn": ["^build"],
      "inputs": ["src/**", "package.json", "tsconfig.json", "vitest.config.*"]
    },
    "db:migrate": {
      "cache": false
    },
    "db:generate": {
      "dependsOn": ["^build"],
      "inputs": ["src/**", "drizzle.config.*"]
    }
  }
}
```

**Why**: Without `inputs`, turbo rebuilds packages when README, docs, or config files change. With filtering, only source code changes trigger rebuilds.

#### 2. TypeScript compilation audit
**Action**: Run `tsc --noEmit --extendedDiagnostics` in each package to identify slow types.

```bash
cd apps/web && npx tsc --noEmit --extendedDiagnostics 2>&1 | tail -20
cd apps/api && npx tsc --noEmit --extendedDiagnostics 2>&1 | tail -20
cd packages/shared && npx tsc --noEmit --extendedDiagnostics 2>&1 | tail -20
```

Review output for:
- Files with high type-checking time (> 500ms)
- Complex conditional types or deep generics
- Circular type references

#### 3. Dev server startup optimization
**Action**: Profile `pnpm dev` in `apps/web`:
- Check if any imports at the top of `layout.tsx` or `(dashboard)/layout.tsx` pull in heavy modules unnecessarily
- Verify `transpilePackages` isn't slowing HMR
- Check if `apps/web/src/lib/` files import heavy dependencies at module scope that could be lazy

### Success Criteria

#### Automated Verification:
- [ ] `turbo.json` has `inputs` on `build`, `lint`, `test`, and `db:generate` tasks
- [ ] `pnpm build` still succeeds (turbo cache works correctly with new inputs)
- [ ] Turbo cache hits on second build with no source changes

#### Manual Verification:
- [ ] `time pnpm build` is faster than baseline (compare to Phase 0 measurement)
- [ ] `pnpm dev` starts without regressions

---

## Phase 4: Route-Level Loading Skeletons

### Overview
Add `loading.tsx` files to all major route groups. This is the **#1 highest-impact perceived performance improvement** — eliminates the blank white flash during navigation. Skeletons must shape-match the actual page layout exactly.

### Implementation

#### Skeleton Design Principles
1. Shape-match the actual rendered page exactly — same heights, widths, positions, gap values. Each skeleton MUST use the same Tailwind class composition as the real page layout (padding, margins, flex/grid structure)
2. Use existing `animate-shimmer` class from `globals.css`
3. Show 4-6 skeleton rows for list views
4. **Transition mechanism**: Next.js `loading.tsx` uses React Suspense — the skeleton unmounts when the page component mounts. There is NO built-in crossfade. Pages should continue using the existing `PageTransition` wrapper (`apps/web/src/components/ui/motion.tsx`) which provides a 350ms fade+translate entrance animation. The skeleton appears instantly; the page content animates in via `PageTransition`.
5. Respect `prefers-reduced-motion` (already handled — shimmer disabled)
6. Add `aria-busy="true"` on skeleton container for screen readers
7. **Timeout protection**: If the skeleton has been visible for > 10 seconds without content rendering, show a "Taking longer than usual — check your connection" message with a Retry button. Build a `TimeoutSkeleton` wrapper component that all `loading.tsx` files use:

```tsx
// apps/web/src/components/ui/timeout-skeleton.tsx
'use client';
import { useEffect, useState } from 'react';

export function TimeoutSkeleton({ children, timeoutMs = 10_000 }: { children: React.ReactNode; timeoutMs?: number }) {
  const [timedOut, setTimedOut] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => setTimedOut(true), timeoutMs);
    return () => clearTimeout(timer);
  }, [timeoutMs]);

  if (timedOut) {
    return (
      <div className="flex flex-col items-center justify-center py-16 text-content-secondary" aria-busy="false">
        <p className="text-sm mb-3">Taking longer than usual — check your connection</p>
        <button onClick={() => { window.location.reload(); }} className="text-sm text-accent hover:text-accent-muted transition-colors">
          Retry
        </button>
        {/* Uses full reload as last resort since loading.tsx is outside the page component tree
            and has no access to SWR cache or route-level state. router.refresh() is not available
            in Suspense fallback context. */}
      </div>
    );
  }

  return <div aria-busy="true">{children}</div>;
}
```

#### 1. Dashboard loading skeleton
**File** (new): `apps/web/src/app/(dashboard)/dashboard/loading.tsx`

Must match: protection score card, zone cards (3), stat cards, recent activity section.

```tsx
import { Skeleton } from '@/components/ui/skeleton';
import { TimeoutSkeleton } from '@/components/ui/timeout-skeleton';

export default function DashboardLoading() {
  return (
    <TimeoutSkeleton>
      <div className="animate-in fade-in duration-200">
        {/* Header row: title + refresh button */}
        <div className="flex items-center justify-between mb-8">
          <div>
            <Skeleton className="h-7 w-36 mb-2" />
            <Skeleton className="h-4 w-56" />
          </div>
          <Skeleton className="h-9 w-24 rounded-lg" />
        </div>
        {/* Protection score card */}
        <Skeleton className="h-32 w-full rounded-xl mb-6" />
        {/* Zone cards (3) */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-6">
          {Array.from({ length: 3 }).map((_, i) => (
            <Skeleton key={i} className="h-28 w-full rounded-xl" />
          ))}
        </div>
        {/* Stat cards row */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-6">
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className="h-20 w-full rounded-xl" />
          ))}
        </div>
        {/* Recent activity */}
        <Skeleton className="h-5 w-32 mb-3" />
        <div className="space-y-2">
          {Array.from({ length: 5 }).map((_, i) => (
            <Skeleton key={i} className="h-12 w-full rounded-lg" />
          ))}
        </div>
      </div>
    </TimeoutSkeleton>
  );
}
```

#### 2. Rules list loading skeleton
**File** (new): `apps/web/src/app/(dashboard)/rules/loading.tsx`

Must match: header with "Create Rule" button, rule rows with toggle, name, badge, timestamp.

```tsx
import { Skeleton } from '@/components/ui/skeleton';
import { TimeoutSkeleton } from '@/components/ui/timeout-skeleton';

export default function RulesLoading() {
  return (
    <TimeoutSkeleton>
      <div className="animate-in fade-in duration-200">
        <div className="flex items-center justify-between mb-8">
          <Skeleton className="h-7 w-32" />
          <Skeleton className="h-9 w-28 rounded-lg" />
        </div>
        <div className="space-y-2">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="flex items-center gap-4 p-4 rounded-xl border border-edge">
              <Skeleton className="h-4 w-4 rounded" />
              <Skeleton className="h-4 w-48" />
              <Skeleton className="h-5 w-16 rounded-full ml-auto" />
              <Skeleton className="h-4 w-20" />
            </div>
          ))}
        </div>
      </div>
    </TimeoutSkeleton>
  );
}
```

#### 3. Policies list loading skeleton
**File** (new): `apps/web/src/app/(dashboard)/policies/loading.tsx`

Must match: header with "Create Policy" button, policy rows with enforcement badge, name, status.

```tsx
import { Skeleton } from '@/components/ui/skeleton';
import { TimeoutSkeleton } from '@/components/ui/timeout-skeleton';

export default function PoliciesLoading() {
  return (
    <TimeoutSkeleton>
      <div className="animate-in fade-in duration-200">
        <div className="flex items-center justify-between mb-8">
          <Skeleton className="h-7 w-32" />
          <Skeleton className="h-9 w-32 rounded-lg" />
        </div>
        <div className="space-y-2">
          {Array.from({ length: 5 }).map((_, i) => (
            <div key={i} className="flex items-center gap-4 p-4 rounded-xl border border-edge">
              <Skeleton className="h-5 w-20 rounded-full" />
              <Skeleton className="h-4 w-44" />
              <Skeleton className="h-4 w-24 ml-auto" />
              <Skeleton className="h-5 w-16 rounded-full" />
            </div>
          ))}
        </div>
      </div>
    </TimeoutSkeleton>
  );
}
```

#### 4. Approvals loading skeleton
**File** (new): `apps/web/src/app/(dashboard)/approvals/loading.tsx`

Must match: approval cards with keyboard shortcut bar.

```tsx
import { Skeleton } from '@/components/ui/skeleton';
import { TimeoutSkeleton } from '@/components/ui/timeout-skeleton';

export default function ApprovalsLoading() {
  return (
    <TimeoutSkeleton>
      <div className="animate-in fade-in duration-200">
        <div className="flex items-center justify-between mb-8">
          <Skeleton className="h-7 w-36" />
          <Skeleton className="h-6 w-48 rounded-lg" /> {/* shortcut bar */}
        </div>
        <div className="space-y-3">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="p-5 rounded-xl border border-edge space-y-3">
              <div className="flex items-center gap-3">
                <Skeleton className="h-8 w-8 rounded-full" />
                <Skeleton className="h-4 w-40" />
                <Skeleton className="h-5 w-16 rounded-full ml-auto" />
              </div>
              <Skeleton className="h-4 w-3/4" />
              <div className="flex gap-2">
                <Skeleton className="h-8 w-20 rounded-lg" />
                <Skeleton className="h-8 w-20 rounded-lg" />
              </div>
            </div>
          ))}
        </div>
      </div>
    </TimeoutSkeleton>
  );
}
```

#### 5. Logs loading skeleton
**File** (new): `apps/web/src/app/(dashboard)/logs/loading.tsx`

Must match: filter bar, log table rows with status, rule name, timestamp.

#### 6. Audit log loading skeleton
**File** (new): `apps/web/src/app/(dashboard)/audit-log/loading.tsx`

Must match: filter chips, audit event rows with actor, action, timestamp.

#### 7. Settings loading skeleton
**File** (new): `apps/web/src/app/(dashboard)/settings/loading.tsx`

Must match: tab bar, form fields in profile tab.

#### 8. Integrations loading skeleton
**File** (new): `apps/web/src/app/(dashboard)/integrations/loading.tsx`

Must match: provider cards grid.

#### 9. Schedules loading skeleton
**File** (new): `apps/web/src/app/(dashboard)/schedules/loading.tsx`

Must match: business hours and freeze window sections.

#### 10. External entry point skeleton
**File** (new): `apps/web/src/app/violations/[id]/loading.tsx` — violation detail for GitHub users

This is the MOST important skeleton for first impressions — non-TinyOps users from GitHub land here. Must match: violation header (policy name, pass/fail badge), PR details, condition list.

```tsx
import { Skeleton } from '@/components/ui/skeleton';
import { TimeoutSkeleton } from '@/components/ui/timeout-skeleton';

export default function ViolationLoading() {
  return (
    <TimeoutSkeleton>
      <div className="animate-in fade-in duration-200 max-w-3xl mx-auto py-12 px-6">
        <div className="flex items-center gap-3 mb-6">
          <Skeleton className="h-8 w-8 rounded-full" />
          <Skeleton className="h-7 w-56" />
          <Skeleton className="h-6 w-16 rounded-full ml-auto" />
        </div>
        <Skeleton className="h-4 w-3/4 mb-8" />
        <div className="space-y-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className="h-16 w-full rounded-xl" />
          ))}
        </div>
      </div>
    </TimeoutSkeleton>
  );
}
```

#### 11. Detail page loading skeletons
**Files** (new):
- `apps/web/src/app/(dashboard)/rules/[id]/loading.tsx` — rule detail with tabs
- `apps/web/src/app/(dashboard)/policies/[id]/loading.tsx` — policy detail
- `apps/web/src/app/(dashboard)/dashboard/pr-health/loading.tsx` — PR health zone
- `apps/web/src/app/(dashboard)/dashboard/cost-guard/loading.tsx` — Cost guard zone
- `apps/web/src/app/(dashboard)/dashboard/deploy-safety/loading.tsx` — Deploy safety zone
- `apps/web/src/app/(dashboard)/dashboard/analytics/loading.tsx` — Analytics

#### 11. Expand skeleton component library
**File**: `apps/web/src/components/ui/skeleton.tsx`

Add page-specific skeleton variants:

```tsx
export function RuleRowSkeleton() { /* matches rule list row layout */ }
export function StatCardSkeleton() { /* matches stat card layout */ }
export function ActivityItemSkeleton() { /* matches activity feed row */ }
export function PolicyRowSkeleton() { /* matches policy list row */ }
export function ApprovalCardSkeleton() { /* matches approval card */ }
```

### Tests

#### Unit Tests:
- Each skeleton renders without errors
- Skeletons have `aria-busy="true"` attribute

### Success Criteria

#### Automated Verification:
- [ ] All `loading.tsx` files exist for listed routes
- [ ] `pnpm build` succeeds
- [ ] `tsc --noEmit` passes

#### Manual Verification:
- [ ] Navigate between every route in sidebar — skeleton appears instantly, no blank flash
- [ ] Skeleton shapes match actual page content (visual comparison)
- [ ] `prefers-reduced-motion: reduce` disables shimmer animation
- [ ] Screen reader announces loading state via `aria-busy`

---

## Phase 5: Data Fetching Optimization

### Overview
Introduce SWR for client-side data caching, consolidate sidebar API calls, fix `usePoll` re-render inefficiency, and add optimistic updates. This is the **#2 highest-impact perceived performance improvement** — back-navigation shows cached data instantly.

### Implementation

#### 1. Install SWR
**File**: `apps/web/package.json` — Add `"swr": "^2.2.0"` to dependencies (pin to v2 stable — SWR v2 had breaking API changes from v1; the hooks below use v2 API surface: `useSWR`, `mutate`, `SWRConfig`, `keepPreviousData`)

#### 2. Create SWR-based data hooks
Replace raw `apiClient` calls in pages with SWR hooks:

**File** (new): `apps/web/src/hooks/use-rules.ts`
```tsx
import useSWR from 'swr';
import { apiClient } from '@/lib/api-client';

export function useRules() {
  const { data, error, isLoading, mutate } = useSWR(
    'rules',
    () => apiClient.getRules(),
    { revalidateOnFocus: false, dedupingInterval: 5000, keepPreviousData: true }
  );
  return { rules: data?.data ?? [], total: data?.total ?? 0, isLoading, error, mutate };
}
```

**File** (new): `apps/web/src/hooks/use-policies.ts` — Same pattern for policies
**File** (new): `apps/web/src/hooks/use-approvals.ts` — Same pattern for approvals
**File** (new): `apps/web/src/hooks/use-executions.ts` — Same pattern for execution logs
**File** (new): `apps/web/src/hooks/use-audit-log.ts` — Same pattern for audit events
**File** (new): `apps/web/src/hooks/use-dashboard.ts` — Same pattern for dashboard summary

Then update each page to use the new hook instead of direct `apiClient` calls + `useState` + `useEffect`.

**SWR/usePoll coexistence strategy**: Pages that need periodic live refresh (Dashboard, Rules list, Approvals) should use SWR with `refreshInterval` to replace `usePoll` behavior. Pages that only need data on mount (Settings, Integrations) use SWR without `refreshInterval`. Explicitly:
- **Dashboard**: `useSWR('dashboard', ..., { refreshInterval: 60_000 })` — replaces current 60s `usePoll`
- **Rules list**: `useSWR('rules', ..., { refreshInterval: 30_000 })` — maintains live data
- **Approvals**: `useSWR('approvals', ..., { refreshInterval: 30_000 })` — maintains live badge accuracy. **Keyboard-aware refresh guard**: When `document.activeElement` is within the approval list (user is navigating with j/k/a/d), pause `refreshInterval` to prevent the list from reordering under the user. Show a "New items available — press R to refresh" chip instead. Resume normal refresh when focus leaves the list.
- **Policies, Logs, Audit log, Settings, Integrations**: `useSWR(key, ..., {})` — no refresh interval, cache-only
- **Schedules components**: `apps/web/src/components/schedules/active-freeze-banner.tsx` and `time-awareness-indicator.tsx` use `usePoll` — migrate to SWR with `refreshInterval: 60_000`
- **Billing status context**: `apps/web/src/contexts/billing-status-context.tsx` uses `usePoll` — migrate to SWR. **Note**: This context may live outside the `(dashboard)/layout.tsx` where `SWRConfig` is placed. Verify the provider hierarchy. If needed, wrap the billing context's SWR hook with its own inline config rather than relying on the global provider.
- **`usePoll`**: After ALL consumers are migrated (6 total: dashboard pages + schedules components + billing context), deprecate `usePoll` — add a `@deprecated Use SWR with refreshInterval instead` JSDoc comment. Do NOT delete it yet.

**Stale data integration**: The existing `StaleDataBanner` component must continue to work with the same semantics as `usePoll`: it shows after 3 consecutive errors (not on the first transient failure), and displays "Last updated X ago" using a `lastSuccessAt` timestamp. SWR's raw `error` state fires on the FIRST failure, which would be too noisy.

Build a thin `useSWRWithStale` wrapper that tracks consecutive error count and last success:

```tsx
// apps/web/src/hooks/use-swr-with-stale.ts
import useSWR, { SWRConfiguration } from 'swr';
import { useRef, useCallback } from 'react';

export function useSWRWithStale<T>(key: string, fetcher: () => Promise<T>, config?: SWRConfiguration) {
  const consecutiveErrors = useRef(0);
  const lastSuccessAt = useRef<Date | null>(null);

  const wrappedFetcher = useCallback(async () => {
    try {
      const result = await fetcher();
      consecutiveErrors.current = 0;
      lastSuccessAt.current = new Date();
      return result;
    } catch (e) {
      consecutiveErrors.current += 1;
      throw e;
    }
  }, [fetcher]);

  const swr = useSWR(key, wrappedFetcher, config);

  return {
    ...swr,
    isStale: consecutiveErrors.current >= 3,
    lastSuccessAt: lastSuccessAt.current,
    consecutiveErrors: consecutiveErrors.current,
  };
}
```

Use `useSWRWithStale` instead of raw `useSWR` for all hooks that currently use `usePoll`. The `isStale` and `lastSuccessAt` fields feed directly into the existing `StaleDataBanner` props, maintaining identical UX. Add an integration test: disconnect network → wait for 3 refresh cycles → verify stale banner appears with "Last updated X ago" overlaid on cached data.

**Stagger animation on cache hit**: When data comes from SWR cache, render the list WITHOUT stagger animation. Only use `StaggerList` for fresh data fetches. Detection approach: SWR's `isLoading` is `true` only on the initial fetch when no cache exists. Use a ref to track if data was available on first render:

```tsx
const { data, isLoading } = useRules();
const wasCacheHit = useRef(data !== undefined);
// If data was available on first render → cache hit → skip stagger
// If data was undefined initially → fresh fetch → use stagger
```

This prevents the paradox of cached navigation feeling slower than fresh navigation, and avoids the false positive of suppressing stagger on a fresh fetch that just resolved quickly (since fresh fetches always start with `data === undefined`).

#### 3. Consolidate sidebar API calls
**File**: `apps/web/src/components/dashboard/sidebar.tsx`

**Current**: 3 separate `useEffect` hooks calling `apiClient.getPendingApprovalCount()`, `apiClient.getPolicyAttentionCount()`, `apiClient.getOrgProfile()` independently (lines 89-119).

**Change**: Create a single `useSidebarData` hook or a combined SWR call:

```tsx
// Option: Single combined SWR with parallel fetches + partial-failure resilience
const { data: sidebarData } = useSWR('sidebar-counts', async () => {
  const [approvals, attention, org] = await Promise.all([
    apiClient.getPendingApprovalCount().catch(() => ({ count: 0 })),
    apiClient.getPolicyAttentionCount().catch(() => ({ count: 0 })),
    apiClient.getOrgProfile().catch(() => null),
  ]);
  return { pendingCount: approvals.count, attentionCount: attention.count, org };
}, { refreshInterval: 60_000, revalidateOnFocus: false });
```

**Partial-failure resilience**: Each sub-call has a `.catch()` fallback so one API failure doesn't zero out all badge counts. The current 3-separate-effects pattern is resilient to partial failures; the combined SWR approach must maintain this.

This eliminates 3 separate re-render cycles on every page mount and reduces to 1 SWR entry with automatic deduplication.

**Alternatively** (API-side, can be done in Phase 6): Create a `/api/sidebar-counts` endpoint that returns all three values in one response.

#### 4. Fix `usePoll` shallow comparison (deprecated — migrate to SWR)
**File**: `apps/web/src/hooks/use-poll.ts`

**Current** (line ~25): `setData(result)` always updates state, causing re-render even when data hasn't changed.

**Primary approach**: Migrate all `usePoll` consumers to SWR hooks with `refreshInterval` (see section 2 above). SWR handles deduplication natively and does not re-render when data is structurally identical.

**Fallback fix** (for any `usePoll` consumers that cannot be migrated in this phase): Install `fast-deep-equal` (~3KB) and use it instead of `JSON.stringify`:

```tsx
import equal from 'fast-deep-equal';

setData((prev) => {
  if (prev !== null && equal(prev, result)) return prev;
  return result;
});
```

**Why not JSON.stringify**: `JSON.stringify` fails for objects with non-deterministic key ordering, Date objects (which serialize to strings losing type), and `undefined` values (silently dropped). For poll payloads containing timestamps, the comparison would ALWAYS return false, defeating the purpose. `fast-deep-equal` is purpose-built for structural comparison and handles all edge cases.

**Add `@deprecated` to `usePoll`**: Mark the hook with `@deprecated Use SWR with refreshInterval instead` JSDoc. This signals intent without breaking existing code.

#### 5. Add optimistic updates for common actions
**File**: `apps/web/src/app/(dashboard)/rules/page.tsx` (or the new `use-rules.ts` hook)

Pattern for rule toggle:
```tsx
async function handleToggle(ruleId: string) {
  // Optimistic update via SWR mutate
  mutate(
    (current) => ({
      ...current,
      data: current.data.map(r =>
        r.id === ruleId ? { ...r, mode: r.mode === 'active' ? 'paused' : 'active' } : r
      ),
    }),
    { revalidate: false }
  );

  try {
    await apiClient.toggleRule(ruleId);
    mutate(); // revalidate from server
  } catch (e) {
    mutate(); // revert to server state
    showErrorToast(formatErrorForUser(e));
  }
}
```

Apply optimistic updates to:
- Rule toggle (enable/disable) — optimistic is safe; consequence of false positive is a rule running one extra time
- Approval approve/deny — optimistic is safe; approvals are logged and reversible
- Policy activate/deactivate — **USE CAUTIOUS OPTIMISM**: Show a brief "Activating..." state for 200ms then confirm, rather than instant toggle. Consequence of a false positive is missed policy enforcement on PRs. The error toast must include the policy name: "Failed to activate 'No Unreviewed Merges' — tap to retry"

**Optimistic update error recovery UX**:
- Error toast MUST include the entity name: "Failed to pause 'Cost Spike Monitor' — tap to retry"
- After visual revert, apply a brief 600ms background flash (`bg-danger/10` → transparent) on the affected row so the user notices the state changed back, even if they were scanning other items
- Toast MUST appear BEFORE or simultaneously with the visual revert

**Optimistic update race condition protection**: Add a debounce on toggle actions (300ms). If a user rapidly toggles twice before the first API call returns, only the final state is sent. This prevents intermediate state confusion from out-of-order `mutate()` revalidation responses.

**Sidebar badge invalidation after mutations**: After any mutation on the approvals page (approve/deny), trigger `mutate('sidebar-counts')` to immediately refresh the sidebar badge. Same for policy activation changes that affect the attention count. Without this, sidebar badges can show stale counts for up to 60 seconds.

**Focus management after card removal**: When an approval card is removed via optimistic update, move focus to the next card in the list (or previous if last item). If ALL cards are removed (empty state), focus the empty-state heading or "No pending approvals" message element. The approvals page uses keyboard shortcuts (j/k/a/d) — focus must never be lost to `document.body`.

#### 6. SWR provider setup
**File**: `apps/web/src/app/(dashboard)/layout.tsx`

Wrap the dashboard layout with SWR config provider. Position INSIDE `SessionProvider` (SWR fetchers need the auth token from `next-auth`):

```tsx
import { SWRConfig } from 'swr';
import { showErrorToast, formatErrorForUser } from '@/lib/errors';

export default function DashboardLayout({ children }) {
  return (
    <SWRConfig value={{
      revalidateOnFocus: false,
      dedupingInterval: 5000,
      errorRetryCount: 3,
      onError: (error) => {
        showErrorToast(formatErrorForUser(error));
      },
    }}>
      {/* existing layout */}
    </SWRConfig>
  );
}
```

**Why `onError`**: Without a global error handler, when all 3 retries fail, the error is only available in the hook's `error` field. If a page doesn't check `error`, the user sees a blank area with no feedback. The global `onError` ensures the existing toast pattern fires for all SWR failures, maintaining the error recovery safety net.

#### 7. Enable scroll position restoration

**Note**: `experimental.scrollRestoration` is a Pages Router concept and does NOT apply to the Next.js 14 App Router used by this project. The App Router relies on the browser's native `history.scrollRestoration` for back/forward navigation.

In practice, the browser's native scroll restoration works correctly when:
1. The page content renders at the same height as before (which SWR's `keepPreviousData` ensures)
2. The navigation is a popstate event (browser back/forward)

**Verification step**: After SWR is implemented, test: navigate to Rules list → scroll down → click a rule → press Back. If the Rules list appears at the previous scroll position, no custom hook is needed.

**Fallback** (only if native restoration fails): Implement a scroll-save hook that captures position on the `visibilitychange` event (not on effect cleanup, which fires AFTER navigation resets scroll):

```tsx
// apps/web/src/hooks/use-scroll-restoration.ts
'use client';
import { useEffect, useRef } from 'react';
import { usePathname } from 'next/navigation';

const scrollPositions = new Map<string, number>();

export function useScrollRestoration() {
  const pathname = usePathname();
  const currentPath = useRef(pathname);
  currentPath.current = pathname;

  useEffect(() => {
    // Restore on mount
    const saved = scrollPositions.get(pathname);
    if (saved !== undefined) {
      requestAnimationFrame(() => window.scrollTo(0, saved));
    }

    // Save on visibilitychange (fires BEFORE navigation resets scroll)
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        scrollPositions.set(currentPath.current, window.scrollY);
      }
    };
    // Also save on beforeunload for hard navigations
    const handleBeforeUnload = () => {
      scrollPositions.set(currentPath.current, window.scrollY);
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => {
      // Save current position before unmounting
      scrollPositions.set(pathname, window.scrollY);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('beforeunload', handleBeforeUnload);
    };
  }, [pathname]);
}
```

This hook saves scroll position on three triggers: effect cleanup (component unmount during client-side navigation), `visibilitychange` (tab switch), and `beforeunload` (hard navigation). The `requestAnimationFrame` on restore ensures the DOM has rendered before scrolling.

#### 8. Verify sidebar Link prefetch behavior
Verify that sidebar `<Link>` components have `prefetch` enabled (default behavior in Next.js). Consider adding `onMouseEnter` prefetch triggers for routes not in the viewport to further reduce perceived navigation time. This is a small win with zero downside.

### Tests (write alongside implementation — TDD)

#### Unit Tests:
- `useRules` returns cached data on remount
- `usePoll` does not trigger re-render when data is identical
- Optimistic toggle reverts on API error

#### Integration Tests:
- Navigate Rules → Rule Detail → Back — rules list shows instantly from cache
- Toggle a rule — UI updates immediately, then server confirms

### Success Criteria

#### Automated Verification:
- [ ] `pnpm build` succeeds
- [ ] `tsc --noEmit` passes
- [ ] `pnpm test` passes
- [ ] SWR is installed and imported correctly
- [ ] `usePoll` has shallow comparison logic

#### Manual Verification:
- [ ] Navigate Dashboard → Rules → back to Dashboard — Dashboard appears instantly from cache
- [ ] Sidebar loads without 3 visible sequential loading flickers
- [ ] Toggle a rule on/off — UI updates instantly (< 50ms perceived)
- [ ] Approve an approval — card updates/removes instantly
- [ ] Network tab shows deduplicated requests (not 3 sidebar calls per page)

---

## Phase 6: API Performance

### Overview
Fix N+1 queries, reduce response payload sizes, add a combined sidebar endpoint, tune BullMQ, and profile memory usage. Addresses all items the business review flagged including those at current scale.

### Implementation

#### 1. Fix N+1 in `getDashboardSummary()`
**File**: `apps/api/src/modules/analytics/analytics.service.ts` (lines 141-200)

**Current**: Loops through packs, running per-pack queries for rules, recent failures, and last execution. **ALSO has a logic bug**: the `ruleIds` variable computed at line 175 is never used in any WHERE clause — the `recentFailures` (lines 177-186) and `lastExecution` (lines 198-207) queries filter by `orgId` globally, NOT by pack-specific rule IDs. This means every pack's health status is based on org-wide failures/executions, not pack-specific ones.

**Change**: Fix both the N+1 AND the logic bug simultaneously:
1. Single query: Get all rules with their pack association for the org
2. Single query: Get recent failures grouped by `ruleId` (use `GROUP BY ruleId` or window function), filtered to only rules in the relevant packs
3. Single query: Get latest execution per rule (window function `ROW_NUMBER() OVER (PARTITION BY ruleId ORDER BY createdAt DESC)`)

Then compute pack summaries in-memory from the batch results, correctly filtering failures/executions by each pack's rule IDs.

**Also fix `healthStatus` priority bug** (lines 190-196): The current code checks `failCount >= 3` for "attention" BEFORE checking `failCount >= 10` for "critical", so "critical" is unreachable — it always matches "attention" first. Fix the order: check `failCount >= 10` (critical) first, then `failCount >= 3` (attention).

#### 2. Fix `getAttentionCount()` loading all policies
**File**: `apps/api/src/modules/policies/policies.controller.ts` (lines 34-50)

**Current**: `findAll(orgId)` loads every policy, then filters client-side for attention criteria.

**Change**: Add a `countAttention(orgId)` method to `policies.service.ts` that uses a SQL `COUNT` with `WHERE` conditions matching the attention criteria (e.g., `mode = 'shadow' AND evaluationCount > threshold`). Return just the count, not all policies.

#### 3. Slim down list endpoint payloads (additive — do NOT modify existing endpoints)

**CRITICAL**: All slim endpoints must be NEW endpoints (e.g., `GET /rules?fields=slim` or `GET /rules/list`) rather than modifications to existing endpoints. The existing full-payload endpoints must continue to work unchanged. This protects in-flight user sessions during deployment — an old frontend hitting a new API with modified response shapes would break. Deprecation of old endpoints can happen in a future release once all clients have been updated.

**File**: `apps/api/src/modules/rules/rules.service.ts`

**Current**: `findByOrg()` returns full `Rule` objects including `yamlSource`, `triggerConfig`, `conditionConfig`, `actionConfig`.

**Change**: Add a NEW `findByOrgSlim(orgId)` method that selects only list-view columns:
```sql
SELECT id, name, mode, triggerType, lastStatus, lastRunAt, runCount, packId, createdAt, updatedAt
FROM rules WHERE orgId = ?
```

Add a new controller endpoint: `GET /rules/list` that calls `findByOrgSlim()`. The existing `GET /rules` endpoint remains untouched.

Apply same pattern to:
- `policies.service.ts` — Add `findAllSlim()` for list view. **Also add pagination** to `policies.findAll()` — unlike `rules.findByOrg()` which paginates, `policies.findAll()` currently returns every policy for an org with no limit (`apps/api/src/modules/policies/policies.service.ts:68-75`). Add `limit`/`offset` parameters.
- `executions.service.ts` — `findByOrgId()` should join rule names server-side (see section 5)

Then update the frontend `apiClient` to call the new slim endpoints for list views, while keeping the old full-payload methods for detail views.

#### 4. Create combined sidebar endpoint
**File** (new): `apps/api/src/modules/analytics/analytics.controller.ts` — Add endpoint

```typescript
@Get('sidebar-counts')
async getSidebarCounts(@Req() req: AuthenticatedRequest) {
  const [pending, attention] = await Promise.all([
    this.approvalsService.countPending(req.user.orgId),
    this.policiesService.countAttention(req.user.orgId),
  ]);
  return { pendingApprovals: pending, policyAttention: attention };
}
```

**File**: `apps/web/src/lib/api-client.ts` — Add `getSidebarCounts()` method
**File**: `apps/web/src/components/dashboard/sidebar.tsx` — Use single endpoint (or the SWR approach from Phase 5)

#### 5. Optimize execution log joins
**File**: `apps/api/src/modules/executions/executions.service.ts`

**Change**: When fetching executions for the log page, LEFT JOIN the rules table to include rule name in the response. This eliminates client-side rule lookups:

```typescript
const results = await db
  .select({
    ...executions,
    ruleName: rules.name,
  })
  .from(executions)
  .leftJoin(rules, eq(executions.ruleId, rules.id))
  .where(eq(executions.orgId, orgId))
  .orderBy(desc(executions.createdAt))
  .limit(limit)
  .offset(offset);
```

#### 6. BullMQ optimization
**File**: `apps/api/src/worker-main.ts`

**Current state** (verified by research): Concurrency 10, rate limiter at 100/min, stale cleanup every 5 min, log retention at 30/90 days. This is well-configured.

**Improvements**:
1. Add `removeOnComplete` and `removeOnFail` options to job scheduling to prevent Redis memory growth:
   ```typescript
   await queue.add('execute-rule', payload, {
     removeOnComplete: { age: 3600 },  // remove completed jobs after 1 hour
     removeOnFail: { age: 86400 },     // remove failed jobs after 1 day
   });
   ```
2. Add a periodic Redis memory check in the cleanup worker — log a warning if Redis usage exceeds a threshold.
3. Verify the stale execution cleanup worker (`stale-execution-cleanup.worker.ts`) correctly handles edge cases where a job is still running but slow (not truly stale).

#### 7. Memory profiling (extend existing health endpoint)

**The `/health` endpoint already exists** at `apps/api/src/health.controller.ts`. It currently reports `status`, `timestamp`, `version`, `uptime`, and `memory` stats (`rss`, `heapUsed`, `heapTotal`).

**Action**: Review the existing endpoint. If it already includes all needed fields (it does), no code changes are needed. Document the existing endpoint's URL and response shape for the monitoring section. If additional fields are needed (e.g., Redis memory usage, queue depth), extend the existing controller rather than creating a new one.

#### 8. Rate limiter efficiency check
**File**: `apps/api/src/main.ts` (or wherever `express-rate-limit` is configured)

**Check**: Verify rate limiter uses in-memory store (default) not Redis lookup per request. At current scale, in-memory is fine. Document the current configuration for future reference.

### Tests (write alongside implementation — TDD)

#### Unit Tests:
- `getDashboardSummary()` makes ≤ 3 total DB queries regardless of pack count
- `countAttention()` returns correct count without loading all policies
- `findByOrgSlim()` returns only list-view fields
- `getSidebarCounts()` returns combined counts

#### Integration Tests:
- Rules list endpoint returns slim payload (no yamlSource)
- Execution log includes rule names in response
- Health endpoint returns memory stats

### Success Criteria

#### Automated Verification:
- [ ] `pnpm build` succeeds
- [ ] `pnpm test` passes
- [ ] `tsc --noEmit` passes
- [ ] `/health` endpoint returns 200 with memory stats

#### Manual Verification:
- [ ] Rules list page loads noticeably faster (measure response time before/after)
- [ ] Dashboard summary loads without sequential delays
- [ ] Sidebar counts update correctly via combined endpoint
- [ ] Execution log shows rule names without client-side lookup flash
- [ ] BullMQ jobs in Redis are cleaned up after completion (check with Redis CLI)
- [ ] Rate limiter is not doing expensive lookups per request

---

## Phase 7: Bundle Optimization

### Overview
Optimize framer-motion loading with LazyMotion, add dynamic imports for remaining heavy components, and investigate server components for read-only pages. Targets 30-50KB bundle reduction.

### Implementation

#### 1. framer-motion LazyMotion setup

**Step 1: Audit framer-motion feature usage** — Before choosing `domAnimation` vs `domMax`, audit all 93 files for advanced feature usage:
```bash
grep -rn "layout\|layoutId\|drag\|dragConstraints\|useMotionValue\|useTransform" apps/web/src/ --include="*.tsx" --include="*.ts"
```
- `domAnimation` (~15KB) supports: `animate`, `exit`, `AnimatePresence`, basic transitions. Does NOT support: `layout`, `layoutId`, `drag`, `useMotionValue`, `useTransform`.
- `domMax` (~30KB) supports everything including layout animations and drag.
- If ANY component uses `layout`, `layoutId`, or `drag`, those will **silently fail** with `domAnimation`. The sidebar uses `layoutId="sidebar-active"` for the active nav indicator, which means `domAnimation` would break it.
- **Decision**: If `layout`/`layoutId` are found (likely), use `domMax`. If only basic animations, use `domAnimation`. Create a custom feature bundle if only `layout` is needed but not `drag`.

**Step 2: Set up LazyMotion WITHOUT `strict` mode**

**File** (new): `apps/web/src/lib/framer-features.ts`
```tsx
// Import domMax if layout/layoutId are used (see audit above), otherwise domAnimation
import { domMax } from 'framer-motion';
export default domMax;
```

**File** (new or modify): `apps/web/src/components/ui/motion-provider.tsx`
```tsx
'use client';
import { LazyMotion } from 'framer-motion';

const loadFeatures = () => import('@/lib/framer-features').then(mod => mod.default);

export function MotionProvider({ children }: { children: React.ReactNode }) {
  return <LazyMotion features={loadFeatures}>{children}</LazyMotion>;
}
```

**CRITICAL**: Do NOT use `strict` prop initially. The `strict` prop throws a runtime error if any descendant uses `motion.*` instead of `m.*`. Since 93 files currently use `motion.*` and migration is incremental, enabling `strict` from day one would break every unmigrated page. Migration phases:
1. Add `LazyMotion` WITHOUT `strict` (this phase)
2. Migrate shared motion utilities in `apps/web/src/components/ui/motion.tsx` (this phase)
3. Migrate remaining files page-by-page (can be a follow-up)
4. Enable `strict` ONLY after ALL 93 files are migrated (follow-up)

**File**: `apps/web/src/app/(dashboard)/layout.tsx` — Wrap with `MotionProvider`

**Step 3: Migrate priority files from `motion.*` to `m.*`**

Priority files (highest animation usage):
- `apps/web/src/components/ui/motion.tsx` — the shared motion wrapper (exports `PageTransition`, `StaggerList`, `StaggerItem`). **CAUTION**: This component is used by marketing pages (e.g., `/docs` uses `ScrollFadeIn`/`ScrollStaggerList`) which are OUTSIDE the `(dashboard)` layout where `MotionProvider` lives. Do NOT migrate this file to `m.*` until a `MotionProvider` also wraps the marketing layout, or until all non-dashboard consumers are restructured. Only migrate components that are exclusively used within the `(dashboard)` layout tree.
- `apps/web/src/components/dashboard/sidebar.tsx`
- `apps/web/src/components/dashboard/protection-zone.tsx`
- `apps/web/src/components/approvals/approval-card.tsx`

**After each file migration**: Verify `prefers-reduced-motion: reduce` still works. Toggle the OS accessibility setting, verify no animation plays. This is a 30-second check per component — do NOT defer accessibility verification to Phase 8.

**Note**: `AnimatePresence` and `useReducedMotion` work with both `motion.*` and `m.*`. No change needed for those imports.

#### 2. Dynamic import remaining heavy components

**File**: `apps/web/src/app/(dashboard)/dashboard/analytics/page.tsx` (or wherever recharts is used beyond the already-lazy ExecutionChart)
```tsx
const AnalyticsChart = dynamic(
  () => import('@/components/dashboard/analytics-chart').then(m => ({ default: m.AnalyticsChart })),
  { ssr: false, loading: () => <Skeleton className="h-64 w-full rounded-xl" /> }
);
```

**File**: `apps/web/src/components/settings/avatar-upload-modal.tsx`
```tsx
const ReactEasyCrop = dynamic(
  () => import('react-easy-crop').then(m => ({ default: m.default })),
  { ssr: false, loading: () => <Skeleton className="h-64 w-64 rounded-xl" /> }
);
```

**File**: `apps/web/src/app/(dashboard)/rules/[id]/page.tsx` — Dynamic import tab-specific components:
```tsx
const WebhookDeliveryLog = dynamic(
  () => import('@/components/rules/webhook-delivery-log').then(m => ({ default: m.WebhookDeliveryLog })),
  { loading: () => <Skeleton className="h-64 w-full rounded-xl" /> }
);
const WebhookPayloadExplorer = dynamic(
  () => import('@/components/rules/webhook-payload-explorer').then(m => ({ default: m.WebhookPayloadExplorer })),
  { loading: () => <Skeleton className="h-64 w-full rounded-xl" /> }
);
const SimulationSummary = dynamic(
  () => import('@/components/rules/simulation-summary').then(m => ({ default: m.SimulationSummary })),
  { loading: () => <Skeleton className="h-32 w-full rounded-xl" /> }
);
```

#### 3. Server components investigation

**Research task**: Identify pages that could be converted from `'use client'` to server components.

**Requires restructuring** (NOT immediately convertible):
- `apps/web/src/app/(marketing)/docs/page.tsx` — imports `ScrollFadeIn`, `ScrollStaggerList`, `ScrollStaggerItem` from `@/components/motion/scroll-fade-in` which is a `'use client'` component using framer-motion. To convert: either (a) remove the scroll animation wrappers and use static rendering, or (b) create a server component shell that passes children to the client animation wrappers via composition. Option (a) is simpler and appropriate for a docs page that prioritizes content over animation.

**Candidates requiring investigation** (may use hooks):
- `apps/web/src/app/(dashboard)/audit-log/page.tsx` — displays a table, filters could be client
- `apps/web/src/app/(dashboard)/logs/page.tsx` — displays execution log table
- `apps/web/src/app/(marketing)/pricing/page.tsx` — mostly static

**Approach**: For each candidate:
1. Check if it uses hooks (`useState`, `useEffect`, `useRouter`, etc.)
2. Check if it uses browser APIs (`window`, `document`, `localStorage`)
3. If yes to either, it must stay `'use client'` OR be split into a server wrapper with client islands

**Realistic assessment**: Most dashboard pages use `useEffect` for data fetching and `useState` for UI state. Converting them requires extracting the interactive parts into child client components. This is high effort with moderate TTFB improvement. **Prioritize the marketing pages** (static content, no auth required) and **the audit log** (could be server-rendered with client filter components).

#### 4. Font loading verification
**File**: `apps/web/src/app/layout.tsx`

Verify in browser DevTools:
1. Open Network tab, filter by Font
2. Check that Geist fonts have `font-display: swap` in the CSS
3. Verify fonts are preloaded (`<link rel="preload">` in HTML head)
4. The `geist` package uses `next/font` internally which handles this — just verify it works

### Tests

#### Verification:
```bash
# Build and compare bundle
cd apps/web && ANALYZE=true pnpm build
# Compare framer-motion chunk size to Phase 0 baseline
```

### Success Criteria

#### Automated Verification:
- [ ] `pnpm build` succeeds
- [ ] `tsc --noEmit` passes
- [ ] framer-motion chunk is smaller in bundle analysis than baseline
- [ ] Dynamic imports create separate chunks for heavy components

#### Manual Verification:
- [ ] All animations still work correctly
- [ ] **Accessibility in-phase check**: Toggle OS `prefers-reduced-motion: reduce` → verify NO animations play on any migrated component (sidebar, protection-zone, approval-card, shared motion wrapper). Do NOT defer this to Phase 8.
- [ ] Sidebar active nav indicator (`layoutId="sidebar-active"`) still animates correctly (verifies domMax or correct feature bundle)
- [ ] Rule detail page tabs load smoothly with skeleton placeholders
- [ ] Avatar upload modal crop tool loads correctly
- [ ] `/docs` page works correctly after restructuring (either server component shell or animation removal)
- [ ] Verify `animate-in` Tailwind class respects `prefers-reduced-motion: reduce` — if it does NOT, add it to the media query in `globals.css` alongside `animate-shimmer`. A 200ms opacity fade is generally acceptable under WCAG, but strict compliance requires disabling all non-essential motion.
- [ ] Font loading shows no FOIT (flash of invisible text)
- [ ] Bundle size decreased by measurable amount (target: 30-50KB)

---

## Phase 8: Measurement, Changelog & Communication

### Overview
Record final metrics, compare to baselines, create changelog entry, and verify all user journeys.

### Implementation

#### 1. Record final metrics (run from monorepo root)
```bash
# Bundle analysis
pnpm --filter @tinyops/web exec next build 2>&1 | tee .context/baselines/bundle-after.txt

# Build time
time pnpm --filter @tinyops/web build 2>&1 | tee .context/baselines/build-time-after.txt

# TypeScript compilation
pnpm --filter @tinyops/web exec tsc --noEmit 2>&1 | tee .context/baselines/tsc-web-after.txt
pnpm --filter @tinyops/api exec tsc --noEmit 2>&1 | tee .context/baselines/tsc-api-after.txt
```

#### 2. Run Lighthouse on same pages as Phase 0
Compare LCP, FID, CLS, TTI, Total JS transferred against baselines.

**Target thresholds** (from UX review):
| Metric | Target |
|--------|--------|
| Initial page load (LCP) | < 2.0s |
| Route navigation (perceived) | < 200ms (skeleton appears instantly) |
| Rule toggle / approval action | < 50ms (optimistic) |
| Total JS transferred (initial) | Reduced by ≥ 15% from baseline |
| Build time | Reduced or equal to baseline |

#### 3. Create comparison report
**File** (new): `.context/baselines/comparison-report.md`

Document before/after for:
- Bundle size per route (from `next build` output)
- Total JS transferred
- Build time
- Dependency count
- Lighthouse scores

#### 4. Changelog entry
When performance improvements are confirmed, add a changelog entry written in **user-outcome language** (not developer-speak):

```markdown
### Faster Everywhere
- Pages now load instantly when navigating — no more blank flashes
- Rules and policies lists respond immediately to toggles and actions
- Back-navigation shows your data instantly (no re-loading)
- Dashboard loads faster with fewer API calls

No action needed on your part. Everything works the same, just faster.
```

#### 5. Full regression test — 12-flow checklist

Run every flow manually on the preview deployment:

- [ ] **GitHub → TinyOps**: Click commit status link → lands on `/violations/[id]` → sees policy name, conditions, pass/fail, PR details
- [ ] **New user signup**: Sign up → redirected to onboarding → pick problem → select pack → see scan → activate pack → land on dashboard with protection zones showing
- [ ] **Onboarding resume**: Start onboarding → close tab → return → see "Resume where you left off" banner → resume works
- [ ] **Policy creation (full)**: Navigate to Policies → Create Policy → walk all 4 steps → see auto-generated name → create → redirected to policy detail
- [ ] **Policy lifecycle**: View policy list → filter by "Needs Attention" → click policy → toggle active/inactive → delete with confirmation
- [ ] **Rule creation + test**: Create rule → test run → see execution → view webhook URL → copy URL → test webhook delivery
- [ ] **Approval flow**: See badge count in sidebar → navigate to Approvals → use keyboard (j/k/a/d) → approve → see optimistic update → confirm toast
- [ ] **Settings save**: Edit profile name → see "Unsaved changes" bar → Cmd+S → see "Saved" confirmation → see undo toast action
- [ ] **Integration connect**: Go to Integrations → Connect GitHub → enter token → see "Validating..." → see success checkmark → health indicator turns green
- [ ] **Error recovery**: Disconnect internet → navigate → see stale data banner → reconnect → hit Retry → data refreshes
- [ ] **Deep link integrity**: Hit each route directly: `/dashboard`, `/policies`, `/rules`, `/schedules`, `/approvals`, `/audit-log`, `/settings`, `/integrations`, `/violations/[id]`
- [ ] **Dashboard refresh**: Load dashboard → see protection score → click Refresh → see spinner → data updates without full page reload

#### 6. Accessibility regression check
- [ ] `useReducedMotion` — all animations disabled with `prefers-reduced-motion: reduce`
- [ ] `aria-live` regions — toasts still announce to screen readers
- [ ] `role="alert"` — error boundaries still announce
- [ ] Keyboard shortcuts — j/k/a/d still work in approvals
- [ ] Focus management — no focus traps or lost focus after state changes

### Success Criteria

#### Automated Verification:
- [ ] All tests pass (`pnpm test`)
- [ ] TypeScript compiles (`tsc --noEmit`)
- [ ] Build succeeds (`pnpm build`)
- [ ] Bundle size decreased from baseline

#### Manual Verification:
- [ ] All 12 regression flows pass
- [ ] All accessibility checks pass
- [ ] Lighthouse scores improved or maintained
- [ ] Comparison report documents measurable improvements

---

## Rollback Plan

Each phase produces one atomic PR. If a regression is discovered:

1. **Identify which PR introduced the regression** — each PR touches a distinct area
2. **Revert the specific PR** — `git revert <merge-commit>`
3. **Deploy the revert** — Vercel auto-deploys on push to main

**Critical path for emergency revert**:
- If `/violations/[id]` breaks → revert Phase 2 (dead code) immediately
- If onboarding breaks → revert Phase 2 (dead code) immediately
- If sidebar badges disappear → revert Phase 5 (data fetching) or Phase 6 (API)
- If pages show blank white → revert Phase 4 (loading skeletons) — unlikely since skeletons only add behavior

**API contract safety**: Phase 6 introduces new slim endpoints alongside existing full endpoints. The existing endpoints are never modified. This means:
- Old frontend code (from Vercel's immutable deploy) always works against the new API
- A git revert of the frontend does not require reverting the API
- A git revert of the API does not break the old frontend (it just falls back to full payloads)
- The new slim endpoints can be deprecated in a future release once all clients are updated

**In-flight session protection**: Users who have the app open during deployment will continue to use the old frontend via Vercel's immutable deploy. Their next SWR revalidation will hit the new API. Since old endpoints are preserved, this will work without error. The new slim endpoints are only called by new frontend code.

**Time to revert**: < 5 minutes (single `git revert` + Vercel auto-deploy)

---

## Performance Monitoring (Ongoing)

After all phases ship:

1. **Vercel Speed Insights** — monitors real-user LCP, FID, CLS automatically (added in Phase 0). **Note**: On the free Vercel plan, Speed Insights has limited data points. Verify the plan includes sufficient quota. If on free tier, supplement with a self-hosted alternative (e.g., reporting web-vitals to the existing `/health` endpoint).
2. **`/health` endpoint** — monitor Railway memory usage (added in Phase 6)
3. **Bundle size** — run `ANALYZE=true pnpm build` monthly; alert if total JS exceeds 500KB
4. **Build time** — monitor in Vercel dashboard; alert if exceeds 2 minutes

### Re-evaluation Triggers
- Bundle exceeds 500KB initial JS
- Build times exceed 2 minutes
- Railway memory exceeds 512MB baseline
- Team size grows beyond 3 engineers
- Lighthouse LCP exceeds 2.5s on any key page

---

## Phase Dependency Map

```
Phase 0 (Baseline) ──────────────────────────────────────→ Phase 8 (Measurement)
    │                                                           ↑
    ├→ Phase 1 (Dependencies + Config) ─────────────────────────┤
    │                                                           │
    ├→ Phase 2 (Dead Code Removal) ─────────────────────────────┤
    │                                                           │
    ├→ Phase 3 (Build/Turbo Optimization) ──────────────────────┤
    │                                                           │
    ├→ Phase 4 (Loading Skeletons) ─────────────────────────────┤
    │                                                           │
    ├→ Phase 5 (SWR + Data Fetching) ──────────────────────────┤
    │       │                                                   │
    │       └→ Phase 6 (API Performance) ──────────────────────┤
    │                                                           │
    └→ Phase 7 (Bundle: LazyMotion + Dynamic Imports) ─────────┘
```

**Phases 1-4 are independent** and can be worked in parallel. (Soft note: Phase 4 skeletons shape-match the rendered page. If Phase 2 removes components that change a page's layout, skeletons built before Phase 2 may need minor adjustments. This is a minor rework risk, not a hard dependency.)
**Phase 5 before Phase 6** — SWR adoption informs which API changes matter most.
**Phase 7 is independent** but benefits from Phase 1's `optimizePackageImports`.
**Phase 8 must be last** — requires all other phases complete.

---

## References

- Issue: #92 (Dead code cleanup and performance improvements)
- Business Review: `.context/reviews/issue-92-business-review.md`
- UX Review: `.context/reviews/issue-92-ux-review.md`
- Consumer Review: `.context/reviews/issue-92-consumer-review.md`
- Next.js config: `apps/web/next.config.js`
- Turbo config: `turbo.json`
- Sidebar (3 API calls): `apps/web/src/components/dashboard/sidebar.tsx:89-119`
- usePoll (re-render issue): `apps/web/src/hooks/use-poll.ts`
- Templates duplication: `apps/web/src/lib/templates.ts` + `apps/web/src/lib/rule-templates.ts`
- N+1 analytics: `apps/api/src/modules/analytics/analytics.service.ts:141-200`
- N+1 attention count: `apps/api/src/modules/policies/policies.controller.ts:34-50`
- API client: `apps/web/src/lib/api-client.ts` (508 lines, ~118 methods)
- BullMQ worker: `apps/api/src/worker-main.ts` (420 lines)
- Shared barrel: `packages/shared/src/index.ts` (30 exports)
- Route inventory: 29 page routes (see Current State Analysis)
