# Fix Rollback Silent Catch — Implementation Log

## Session: 2026-05-02

### Phase 1: Backend Core Fix — COMPLETE
- Modified: `apps/api/src/modules/pr-health/pr-health.service.ts`
  - Added imports: `organizations`, `isNotNull`, `EventEmitter2`, `AuditWriterService`, `logger`
  - Added `actorId` and `details` fields to `switchStateMap` type
  - Injected `EventEmitter2` and `AuditWriterService` into constructor
  - Threaded `actorId` through `startSwitch` → `executeSwitch`
  - Propagated `err.errorDetails` into `state.details` in outer `.catch()`
  - Updated `getSwitchState()` to return `details`
  - Fixed the bug: replaced empty catch block with structured logging, `system.degraded` event, repo names in error, `details.rollbackFailed` flag
- Modified: `apps/api/src/modules/pr-health/pr-health.module.ts` — Added `EventEmitterModule`
- Modified: `apps/api/src/modules/pr-health/pr-health.controller.ts` — Passed `req.user.userId`
- Modified: `packages/shared/src/types/pr-health.ts` — Added `details` to `SwitchStatusResponse`

### Phase 2: DB Schema + Persistence — COMPLETE
- Modified: `packages/db/src/schema/organizations.ts` — Added 4 columns
- Created: `packages/db/src/migrations/0025_next_rocket_raccoon.sql`
- Added: `markMonitoringDegraded()` and `clearMonitoringDegraded()` private methods
- Wired: `markMonitoringDegraded` called in rollback catch, `clearMonitoringDegraded` called in `activatePack`

### Phase 3: API Surface — COMPLETE
- Updated: `getPackStatus()` returns `monitoringStatus`, `degradedAt`, `degradedReason`, `recoveryAttempts`
- Added: `getDegradedOrgs()` internal-only method (no public endpoint)
- Modified: `apps/web/src/lib/pr-health.ts` — Extended `PackStatus` type

### Phase 4: Frontend Recovery UX — COMPLETE
- Created: `apps/web/src/components/pr-health/monitoring-degraded-banner.tsx` (tiered dismiss, recovery progress)
- Modified: `apps/web/src/components/pr-health/repo-switch-confirm.tsx` — `onNavigateToRecovery` prop, structured `rollbackFailure` detection
- Modified: `apps/web/src/components/pr-health/repo-switcher.tsx` — `monitoringBroken` + `onNavigateToRecovery` props, `danger-pulse` health dot, recovery popover with escape hatch
- Modified: `apps/web/src/app/(dashboard)/dashboard/pr-health/page.tsx` — Banner, recovery success banner, degraded polling, stale data indicator, new props to RepoSwitcher
- Modified: `apps/web/src/app/(dashboard)/pr-health/onboarding/page.tsx` — Recovery-aware language via `?recover=true`
- Modified: `apps/web/tailwind.config.ts` — `dangerPulse` keyframe + `danger-pulse` animation
- Removed: local `formatRelativeTime` duplicate, imported from `@/lib/format-relative-time`

### Phase 5: Dashboard + Stale Data — COMPLETE
- Modified: `apps/web/src/components/dashboard/attention-banner.tsx` — Icon swap (AlertCircle for critical, AlertTriangle for attention), danger styling for critical zones

### Phase 6: Notifications — COMPLETE
- Modified: `apps/api/src/modules/notifications/system-alert.listener.ts` — PR Health-specific severity + title
- Modified: `apps/api/src/modules/notifications/notification-trigger.processor.ts` — `system_alert` handler
- Modified: `apps/api/src/modules/notifications/recipient-resolver.ts` — `system_alerts` category
- Added: Audit trail write with real `actorId` in rollback catch block

### Phase 7: Auto-Recovery Cron — COMPLETE
- Created: `apps/api/src/modules/pr-health/pr-health-recovery.processor.ts`
- Created: `apps/api/src/modules/pr-health/pr-health-recovery.scheduler.ts`
- Added: `attemptAutoRecovery()` method with race-condition guard, max retries, `system.recovered` event, escalation
- Updated: `pr-health.module.ts` — registered BullMQ queue, processor, scheduler

### Verification
- TypeScript compiles: YES (0 new errors; only pre-existing @tinyops/email)
- Tests: 659 passed, 0 regressions (2 pre-existing failures from @tinyops/email)
- Migration: `0025_next_rocket_raccoon.sql` generated correctly

### All 7 Phases Complete
