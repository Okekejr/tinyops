# Security Violations & Overrides Implementation Log

## Session: 2026-04-27

### Work Completed

**Phase 1: Backend Security Fixes** — COMPLETE
- Modified: `apps/api/src/modules/policies/violations.controller.ts` — 4-guard stack + orgId on evaluation + policy queries
- Modified: `apps/api/src/modules/policies/overrides.controller.ts` — Full 4-guard stack, @Roles on approve/deny, orgId everywhere
- Modified: `apps/api/src/modules/policies/overrides.service.ts` — Full rewrite: ownership validation, pre-check self-approval, atomic UPDATE, orgId on all queries, deny param renamed, Logger for corruption warning
- Modified: `packages/db/src/schema/policy-overrides.ts` — Partial unique index (evaluationId, orgId) WHERE status='pending'
- Modified: `apps/api/src/modules/policies/enforcement.service.ts` — Policy name + passed in target_url params
- Modified: `apps/api/src/modules/policies/policies.service.ts` — orgId added to getEvaluations
- Modified: `apps/api/src/modules/policies/policies.controller.ts` — Pass orgId to getEvaluations

**Phase 2: Frontend Security + Override Wiring** — COMPLETE
- Modified: `apps/web/src/lib/api-client.ts` — ApiError class, 4 override methods, stale comment removed
- Modified: `apps/web/src/app/login/page.tsx` — callbackUrl from searchParams
- Modified: `apps/web/src/app/violations/[id]/page.tsx` — Full rewrite: auth, error states, skeleton, real override, validation

**Phase 3: Override Approval UI** — COMPLETE
- Created: `apps/web/src/components/policies/override-list.tsx` — Full component with loading/error/empty/data states, inline confirmation, role gating, expiry handling, accessibility
- Modified: `apps/web/src/app/(dashboard)/policies/[id]/page.tsx` — Added Overrides tab with OverrideList
- Modified: `apps/web/src/app/violations/[id]/page.tsx` — Self-approval warning for admin users

**Phase 4: Polish & Hardening** — COMPLETE
- Guard audit: 3 controllers without guards (health, policy-webhook, webhook) — all intentionally public
- Modified: `apps/api/src/modules/auth/guards/org.guard.ts` — Documentation comment on limitation
- Modified: `apps/api/src/modules/auth/guards/role-freshness.guard.ts` — Documentation comment on GET skip
- Design tokens: violations page already uses semantic tokens (done in Phase 2 rewrite)
- Note: DTO validation and expired session handling are Phase 4 stretch items

### Decisions Made
- Used semantic design tokens in violations page from the start (Phase 2) instead of deferring to Phase 4
- Added Overrides as a Tabs tab rather than a standalone section for consistency with existing page structure
- Button variant 'default' doesn't exist — used 'primary' for approve confirmation
- Guard audit found 3 intentionally public controllers — documented

### Verification
- `pnpm --filter @tinyops/api exec tsc --noEmit` — clean
- `pnpm --filter @tinyops/db exec tsc --noEmit` — clean
- `pnpm --filter @tinyops/web exec tsc --noEmit` — clean

### Remaining Items (stretch)
- DB migration for partial unique index (drizzle-kit generate + db:migrate)
- DTO validation for override request body (Phase 4 item 3)
- Expired session handling on violations page (Phase 4 item 7)
- GitHub PR comments on override resolution (Phase 3 item 4)
