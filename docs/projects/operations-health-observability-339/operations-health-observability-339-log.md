# Operations Health Observability Implementation Log

## Session: 2026-05-07

### Work Completed

#### Phase 1: Structured Error Logging & Recovery Fix
- Modified: `apps/api/src/modules/policies/overrides.service.ts` (3 empty catches → structured logging)
- Modified: `apps/api/src/modules/policies/policy-webhook.controller.ts` (empty catch → log.warn)
- Modified: `apps/api/src/modules/notifications/system-alert.listener.ts` (Promise.allSettled inspection)
- Modified: `apps/api/src/modules/engine/executor.service.ts` (empty catch → log.error)
- Modified: `apps/api/src/modules/pr-health/pr-health-recovery.processor.ts` (per-org try/catch)

#### Phase 2: Failed Operations Persistence Layer
- Created: `packages/shared/src/constants/operations-health.ts`
- Created: `packages/shared/src/types/operations-health.ts`
- Modified: `packages/shared/src/index.ts` (added exports)
- Created: `packages/db/src/schema/failed-operations.ts`
- Modified: `packages/db/src/schema/index.ts` (added export)
- Created: `apps/api/src/modules/system/failed-operations.service.ts`
- Created: `apps/api/src/modules/system/failed-operations.module.ts` (@Global for DI)
- Modified: `apps/api/src/app.module.ts` (added FailedOperationsModule)
- Modified: `apps/api/src/modules/integrations/integrations.service.ts` (getIntegrationHealth, recordIntegrationSuccess)
- Wired `failedOperationsService.record()` into all 5 error handlers
- Generated migration: `packages/db/src/migrations/0042_awesome_sister_grimm.sql`

#### Phase 3: Operations Health API
- Created: `apps/api/src/modules/system/operations-health.controller.ts`
- Created: `apps/api/src/modules/system/operations-retry.service.ts`
- Created: `apps/api/src/modules/system/failed-operations-cleanup.scheduler.ts`
- Created: `apps/api/src/modules/system/failed-operations-cleanup.processor.ts`
- Modified: `apps/api/src/modules/system/system.module.ts` (full wiring)

#### Phase 4: Operations Health UI
- Created: `apps/web/src/contexts/operations-health-context.tsx`
- Created: `apps/web/src/components/dashboard/operations-health-dot.tsx`
- Created: `apps/web/src/components/dashboard/operations-health-panel.tsx`
- Created: `apps/web/src/components/dashboard/operation-group-card.tsx`
- Created: `apps/web/src/components/dashboard/degradation-banner.tsx`
- Modified: `apps/web/src/app/(dashboard)/layout.tsx` (OperationsHealthProvider, DegradationBanner)
- Modified: `apps/web/src/components/dashboard/sidebar.tsx` (OperationsHealthDot)
- Modified: `apps/web/src/lib/api-client.ts` (4 new endpoints)

### Decisions Made
- Used @Global() FailedOperationsModule pattern (like AuditModule) to avoid circular dependency: SystemModule imports PoliciesModule, so PoliciesModule can't import SystemModule
- `executeAction` in IntegrationsService now records `integration:health:{orgId}:{provider}` in Redis on success (fire-and-forget, non-blocking)
- Schema imports use `@tinyops/db` (barrel export), not `@tinyops/db/schema` (no subpath export configured)
- OperationsHealthDot placed between org header and nav sections in sidebar (separate from OpsPulse which tracks rule execution failures)

### Verification
- `pnpm --filter @tinyops/api build` — PASS
- `pnpm --filter @tinyops/api lint` — PASS
- `pnpm --filter @tinyops/web exec tsc --noEmit` — PASS
- `pnpm --filter @tinyops/web lint` — PASS (only pre-existing warnings)
- `pnpm --filter @tinyops/db build` — PASS
- `pnpm --filter @tinyops/db db:generate` — PASS (migration 0042)

### Pending
- DB migration not applied (needs DATABASE_URL)
- No tests written yet
- No commit made (awaiting user instruction)
