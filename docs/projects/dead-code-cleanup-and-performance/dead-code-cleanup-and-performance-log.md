# Dead Code Cleanup and Performance Improvements — Implementation Log

## Session: 2026-04-29

### Starting State
- Branch: `feature/dead-code-cleanup-and-performance` (clean, based on latest `origin/main`)
- Plan: `docs/projects/dead-code-cleanup-and-performance/implementation-plan.md`

### Work Completed

#### Phase 0: Baseline Measurement & Safety Setup
- Added `@vercel/speed-insights` to `apps/web/package.json` dependencies
- Added `<SpeedInsights />` to `apps/web/src/app/layout.tsx`
- Created `.context/baselines/` with: bundle-before.txt, build-time-before.txt, dep counts
- Baselines: First Load JS shared = 87.7 kB, build time = 30.7s, largest route `/rules/[id]` = 309 kB

#### Phase 1: Dependency Cleanup & Next.js Config Hardening
- Removed `"crypto": "^1.0.1"` from `apps/api/package.json`
- Moved `@types/js-yaml` from dependencies to devDependencies in `apps/web/package.json`
- Added `@next/bundle-analyzer` to web devDependencies
- Updated `apps/web/next.config.js`: remotePatterns, optimizePackageImports, bundleAnalyzer
- Fixed sidebar `<img>` → `next/image` `<Image>`

#### Phase 2: Dead Code Removal
- Removed unused npm deps: `browser-image-compression`, `date-fns-tz` from web
- Removed 5 unused component files: avatar-stack, yaml-editor, webhook-empty-states, activation-success, plan-limit-banner
- Removed 3 unused Tailwind animations: fade-in, slide-up, slide-down (keyframes and animation classes)
- All shared package exports verified used (30/30)
- All CSS utility classes verified used (glass, text-balance, scrollbar-hide, animate-shimmer)
- localStorage inventory completed (15 unique keys across 29 files)
- Verified all removals with: git blame (no recent changes), open PR check, full grep

#### Phase 3: Turbo Build Optimization
- Updated `turbo.json` with `inputs` filtering on build, lint, test, db:generate
- Added `.env*` to build inputs

#### Phase 4: Route-Level Loading Skeletons
- Created `TimeoutSkeleton` wrapper component (10s timeout with retry)
- Created 16 `loading.tsx` files covering all major routes:
  - Dashboard, Rules, Policies, Approvals, Logs, Audit Log, Settings, Integrations, Schedules
  - Detail pages: rules/[id], policies/[id], pr-health, cost-guard, deploy-safety, analytics
  - External entry: violations/[id] (GitHub users land here)

### Verification Results
- `pnpm install` — success
- `tsc --noEmit` (web + api) — passes
- `pnpm --filter @tinyops/web build` — success (87.7 kB shared, all routes OK)
- `pnpm --filter @tinyops/api build` — success

### Files Modified
- `apps/api/package.json` — removed crypto
- `apps/web/package.json` — removed browser-image-compression, date-fns-tz; moved @types/js-yaml; added bundle-analyzer, speed-insights
- `apps/web/next.config.js` — full rewrite with optimizations
- `apps/web/src/app/layout.tsx` — added SpeedInsights
- `apps/web/src/components/dashboard/sidebar.tsx` — img → Image
- `apps/web/tailwind.config.ts` — removed unused animations
- `turbo.json` — added inputs filtering

### Files Created
- `apps/web/src/components/ui/timeout-skeleton.tsx`
- 16 `loading.tsx` files (see Phase 4 above)

### Files Deleted
- `apps/web/src/components/ui/avatar-stack.tsx`
- `apps/web/src/components/rule-builder/yaml-editor.tsx`
- `apps/web/src/components/rules/webhook-empty-states.tsx`
- `apps/web/src/components/onboarding/activation-success.tsx`
- `apps/web/src/components/onboarding/plan-limit-banner.tsx`

### Commits
- (none yet — waiting for explicit user instruction)

### Decisions Made
- Combined Phases 0, 1, 3 since they're independent config-level changes
- `date-fns-tz` in web was unused despite being in the plan's N+1 section (confirmed by grep)
- Commented-out code blocks in 9 files are documentation, not dead code — left intact
- `postgres` and `rxjs` in API are transitive deps (drizzle-orm, NestJS) — kept
- API endpoint `POST /api/approvals/:id/retry` has no web client consumer — noted but not removed (may be needed for future retry UI)

### Next Steps
- Phase 5: SWR adoption + data fetching optimization
- Phase 6: API performance (N+1 fixes, slim endpoints)
- Phase 7: Bundle optimization (LazyMotion, dynamic imports)
- Phase 8: Final measurement + regression checklist
