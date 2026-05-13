# Concurrency & Reliability Fixes (Issue #429) Implementation Log

## Session: 2026-05-13

### Starting State
- Branch: `fix/issue-434` (plan already merged here)
- Plan: fully reviewed (3 loops + audit), implementation-ready
- Phases: 1-5 all unchecked

### Work Completed

**Phase 1: TOCTOU Race Fix (backend)**
- Modified: `apps/api/src/modules/engine/executor.service.ts` — rewrote `checkRulePlanCompliance` to use raw SQL `FOR UPDATE` inside the transaction, moved disable UPDATE + notification inside the same TX, notification via `setImmediate()` after TX returns
- Modified: `apps/api/src/modules/notifications/notifications.service.ts` — added optional `metadata` field to `NotifyParams`

**Phase 2: Redis Startup Failure + Scheduler Health Signal (backend)**
- Modified: `apps/api/src/main.ts` — fail-fast with `process.exit(1)` on Redis connection failure, `lazyConnect: true` + explicit `await redis.connect()`, pass redis instance to scheduler
- Modified: `apps/api/src/modules/scheduler/scheduler.service.ts` — added `EventEmitter2` constructor injection, `setQueue(queue, redis)` signature, IORedis `close`/`ready` event listeners, `isQueueConnected()` method, emits `infra.scheduler.disconnected`/`recovered`
- Modified: `apps/api/src/modules/system/system-health.service.ts` — added `schedulerConnected` boolean, `lastReconciliation` state, `@OnEvent` handlers for `infra.scheduler.*` and `billing.reconciliation.completed`, `broadcastSchedulerAlert()` method, `getSchedulerConnected()` and `getReconciliationStatus()` getters
- Modified: `apps/api/src/modules/system/system-health.controller.ts` — added `ExecutionsService` injection, `schedulerConnected` in ops health response, reliability + reconciliation in combined health response
- Modified: `apps/api/src/modules/system/system.module.ts` — added `ExecutionsModule` import
- Modified: `apps/api/src/modules/notifications/system-alert.listener.ts` — added `scheduler-disconnected` and `rule-schedule-missed` to title/recovery maps

**Phase 3: Idempotency TTL Fix (backend)**
- Modified: `apps/api/src/modules/executions/executions.service.ts` — added 24h TTL window to `findByIdempotencyKey`, added `getReliabilityStats()` method
- Modified: `apps/api/src/modules/webhooks/webhook.service.ts` — updated duplicate response to include `dedup_window_hours` and `hint`

**Phase 4: Billing Reconciliation Deadline (backend)**
- Modified: `apps/api/src/common/queue-config.ts` — added `TIMEOUTS.BILLING_RECONCILIATION_MS = 120_000`
- Modified: `apps/api/src/modules/billing/billing-reconciliation.cron.ts` — added deadline guard, `EventEmitter2` injection, `billing.reconciliation.completed` event emission

**Phase 5: Cross-Cutting Observability UX (frontend)**
- Modified: `packages/shared/src/types/system-health.ts` — added `schedulerConnected: boolean` to `OpsHealthWithWorkerResponse`
- Modified: `apps/web/src/contexts/operations-health-context.tsx` — exposed `schedulerConnected` in context data
- Modified: `apps/web/src/components/dashboard/degradation-banner.tsx` — per-source dismiss model, scheduler disconnect handling (non-dismissible), role-differentiated messaging
- Modified: `apps/web/src/components/dashboard/ops-health-strip.tsx` — excluded `schedulerConnected` from indicator iteration
- Modified: `apps/web/src/app/(dashboard)/schedules/page.tsx` — added `SchedulerStatusCards` component with disconnect/recovery states
- Modified: `apps/web/src/app/(dashboard)/health/page.tsx` — added reliability card above service grid, updated interface for new data

### Commits
- (none yet — waiting for user instruction)

### Decisions Made
- Used raw SQL `FOR UPDATE` (matching `deletion-purge.processor.ts:132` pattern) instead of Drizzle `.for('update')` which isn't available
- `EventEmitter2` for cross-module communication instead of direct injection (SystemModule doesn't import SchedulerModule)
- `broadcastSchedulerAlert` emits synchronous events per-org via EventEmitter2 (no await in loop — emit is synchronous)
- `schedulerConnected` boolean in shared type for frontend consumption (simpler than inferring from event history)
- Reliability card placed ABOVE the 6-card service grid (avoids 7th card orphan in 3-col layout)

### Issues Encountered
- `metadata` field not on `NotifyParams` → added as `Record<string, unknown>` optional field
- `schedulerConnected` in shared type caused `ops-health-strip.tsx` to break (iterates `Object.values`) → excluded from destructuring
- Pre-existing type errors: `p-limit` module not found in 3 files (unrelated to our work)

### Next Steps
- Remaining Phase 5 items (OpsPulse reliability warning, delayed badge, stale threshold update) — can be added as polish
- Run tests (when user instructs)
- Commit and push (when user instructs)
