# AI Rule Suggestions Implementation Log

## Session: 2026-05-14

### Starting Point
- Plan fully reviewed and approved (3 iterations of 4 reviews each, all clean)
- Audit passed: no conflicts with existing schema, queues, PLAN_LIMITS, or UI
- Branch: `feature/issue-482`
- Starting with Phase 1: Foundation (DB + API + types)

### Work Completed

#### Phase 1: Foundation (complete)
- Created: `packages/db/src/schema/suggestions.ts` — main table with typed JSONB, indexes, dedup unique
- Created: `packages/db/src/schema/scan-snapshots.ts` — historical comparison snapshots
- Modified: `packages/db/src/schema/index.ts` — exports both new tables
- Created: `packages/shared/src/types/suggestions.ts` — all shared types
- Created: `packages/shared/src/constants/suggestions.ts` — limits, categories, weights
- Modified: `packages/shared/src/constants/limits.ts` — added maxActiveSuggestions, scanFrequency, aiDescriptions
- Modified: `packages/shared/src/index.ts` — exports new types and constants
- Modified: `apps/api/src/common/queue-config.ts` — SUGGESTIONS_SCAN queue, cron patterns, timeouts, batch sizes
- Created: `apps/api/src/modules/suggestions/suggestions.service.ts` — full CRUD + lifecycle
- Created: `apps/api/src/modules/suggestions/suggestions.controller.ts` — all REST endpoints with Zod
- Created: `apps/api/src/modules/suggestions/suggestions.module.ts` — NestJS module
- Modified: `apps/api/src/app.module.ts` — registered SuggestionsModule
- Generated: `packages/db/src/migrations/0049_chemical_squadron_supreme.sql`

#### Phase 2: Heuristic Engine (complete)
- Created: `apps/api/src/modules/suggestions/analyzers/confidence.ts` — confidence formula
- Created: `apps/api/src/modules/suggestions/analyzers/types.ts` — shared analyzer types
- Created: `apps/api/src/modules/suggestions/analyzers/github.analyzer.ts` — stale PRs, merge w/o review, large PRs, CI failures
- Created: `apps/api/src/modules/suggestions/analyzers/vercel.analyzer.ts` — cost spike, projected overage, deploy failures
- Created: `apps/api/src/modules/suggestions/analyzers/supabase.analyzer.ts` — auth user growth
- Created: `apps/api/src/modules/suggestions/scan-snapshot.service.ts` — record/retrieve/cleanup
- Created: `apps/api/src/modules/suggestions/suggestions-scan.service.ts` — scan orchestrator with Redis lock

#### Phase 3: Dashboard UI (complete)
- Modified: `apps/web/src/lib/api-client.ts` — added all suggestion API methods
- Created: `apps/web/src/components/suggestions/confidence-badge.tsx` — tier-based badge with tooltip
- Created: `apps/web/src/components/suggestions/compact-suggestion-card.tsx` — dashboard card with quick accept
- Created: `apps/web/src/components/dashboard/ai-suggestions-widget.tsx` — dashboard widget (replaces SuggestedProtections)
- Modified: `apps/web/src/app/(dashboard)/dashboard/page.tsx` — swapped SuggestedProtections for AISuggestionsWidget
- Modified: `apps/web/src/components/dashboard/sidebar.tsx` — added Suggestions nav item with Lightbulb + count badge
- Modified: `apps/web/src/hooks/use-global-shortcuts.ts` — added `u: '/suggestions'` route

#### Phase 4: /suggestions Page (partial — core page done)
- Created: `apps/web/src/components/suggestions/full-suggestion-card.tsx` — full card with expand, snooze, customize
- Created: `apps/web/src/app/(dashboard)/suggestions/page.tsx` — filterable/sortable page with pagination

#### Phase 6: Periodic Scanning (complete)
- Created: `apps/api/src/modules/suggestions/suggestions-scan.processor.ts` — BullMQ processor with named job dispatch
- Created: `apps/api/src/modules/suggestions/suggestions-scan.scheduler.ts` — repeating jobs + batch org enqueue

### Decisions Made
- Used `getDb()` pattern matching existing services
- Plan lookup from organizations table (not JWT)
- Used `AppException` with structured options matching codebase pattern
- `req.user.userId` (not `req.user.id`) per JwtPayload type
- scan-snapshots value typed as `Record<string, unknown> | number | string` (not `unknown`)
- Widget uses `apiClient` (not `api`) — matching existing export name
- Sidebar badge uses `bg-accent` (not `bg-warning`) to distinguish from approval/policy badges
- Suggestions nav item placed below Home, above Protection section

### Issues Encountered
- Wrong import path `../../common/exceptions/app.exception` → `../../common/app-exception`
- Static `db` import → `getDb` from `@tinyops/db`
- `req.user.id`/`req.user.plan` → `req.user.userId`, plan from DB
- Widget exported name `api` → `apiClient`
- All resolved cleanly via type-check passes

### Next Steps
- Phase 4 remaining: Customize Sheet (rule creation slide-over)
- Phase 5: Integration scan UX (post-connect scan trigger, progress toast)
- Phase 7: AI enhancement (Claude API descriptions — Pro+ only)
- Phase 8: Collaborative intelligence (similar teams)
- Phase 9: Polish (notifications, team collaboration, edge cases)
- Write unit/integration tests for completed phases
