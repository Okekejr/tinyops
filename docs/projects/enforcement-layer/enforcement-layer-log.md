# Enforcement Layer Implementation Log

## Session: 2026-04-27

### Phase 1: Backend Foundation — Complete

**Files Created:**
- `packages/shared/src/types/policy.ts` — Policy, PolicyEvaluation, ConditionEvalResult, PolicyTemplate types
- `packages/shared/src/constants/policy-templates.ts` — 6 templates
- `packages/db/src/schema/policies.ts` — policies table with unique slug constraint
- `packages/db/src/schema/policy-evaluations.ts` — evaluation audit log with composite indexes
- `packages/db/src/migrations/0007_classy_red_skull.sql` — migration for both tables
- `apps/api/src/modules/policies/policies.service.ts` — full CRUD with plan limits
- `apps/api/src/modules/policies/enforcement.service.ts` — synchronous evaluation engine
- `apps/api/src/modules/policies/policy-webhook.controller.ts` — GitHub webhook handler
- `apps/api/src/modules/policies/policies.controller.ts` — REST API
- `apps/api/src/modules/policies/policies.module.ts` — NestJS module

**Files Modified:**
- `apps/api/src/modules/integrations/base.provider.ts` — ProviderContext + sha
- `apps/api/src/modules/integrations/providers/github.provider.ts` — set_commit_status action
- `apps/api/src/modules/integrations/integrations.service.ts` — widened executeAction context
- `apps/api/src/modules/engine/condition.service.ts` — evaluateGroup() method
- `packages/shared/src/index.ts` — export policy types + templates
- `packages/shared/src/constants/limits.ts` — maxPolicies per plan
- `packages/db/src/schema/index.ts` — export new tables
- `apps/api/src/app.module.ts` — import PoliciesModule

### Phase 2: Policy Creation UI — Complete

**Files Created:**
- `apps/web/src/components/ui/enforcement-badge.tsx` — Observe/Warn/Require labels
- `apps/web/src/components/policy-builder/policy-type-picker.tsx` — type cards + templates
- `apps/web/src/components/policy-builder/clause-builder.tsx` — AND/OR condition builder
- `apps/web/src/components/policy-builder/enforcement-picker.tsx` — 3 radio cards
- `apps/web/src/components/policy-builder/scope-picker.tsx` — all/specific repos
- `apps/web/src/app/(dashboard)/policies/page.tsx` — policy list with stats, filters
- `apps/web/src/app/(dashboard)/policies/new/page.tsx` — 4-step creation wizard
- `apps/web/src/app/(dashboard)/policies/[id]/page.tsx` — detail with tabs + promotion

**Files Modified:**
- `apps/web/src/components/dashboard/sidebar.tsx` — Enforcement section
- `apps/web/src/lib/api-client.ts` — 14 policy + 1 violation API methods

### Phase 3: Violation UX & Advisory Mode — Complete

**Files Created:**
- `apps/api/src/modules/policies/violations.controller.ts` — public GET endpoint (no auth)
- `apps/web/src/app/violations/[id]/page.tsx` — public violation detail page

Key features:
- Public page with semantic HTML, heading hierarchy, ARIA labels
- Single-column responsive layout (640px max, mobile-first)
- "What was checked" / "What happened" / "How to fix" sections
- Color-paired status with icons (not color-only)
- 44px minimum touch targets
- Protection language throughout
- Pending status on synchronize events (new push)

**Files Modified:**
- `apps/api/src/modules/policies/policy-webhook.controller.ts` — pending status posting for synchronize
- `apps/api/src/modules/policies/policies.module.ts` — registered ViolationsController

### Phase 4: Override & Safety — Complete

**Files Created:**
- `packages/db/src/schema/policy-overrides.ts` — overrides table with status tracking
- `packages/db/src/migrations/0008_lucky_unicorn.sql` — migration for overrides table
- `apps/api/src/modules/policies/overrides.service.ts` — request/approve/deny/list
- `apps/api/src/modules/policies/overrides.controller.ts` — REST endpoints

Key features:
- Override request with reason, 4-hour expiry
- Approve posts success commit status
- Deny leaves status unchanged
- Circuit breaker logic in enforcement.service (80% failure threshold, 30min cooldown)
- Fail-open in enforcement.service (all errors → success status)
- Pause/resume all endpoints on policies controller

**Files Modified:**
- `packages/db/src/schema/index.ts` — export policyOverrides
- `apps/api/src/modules/policies/policies.module.ts` — registered OverridesController + OverridesService

### Verification — All Phases
- `pnpm --filter @tinyops/shared build` — PASS
- `pnpm --filter @tinyops/db build` — PASS
- `pnpm --filter api build` — PASS
- `pnpm --filter web build` — PASS
- `pnpm --filter api lint` — PASS (no new warnings)
- `pnpm --filter web lint` — PASS (only pre-existing warning)

### Total Files
- **Created**: 22 files
- **Modified**: 12 files
- **Migrations**: 2 (0007, 0008)
- **Packages touched**: 4 (@tinyops/shared, @tinyops/db, @tinyops/api, web)
