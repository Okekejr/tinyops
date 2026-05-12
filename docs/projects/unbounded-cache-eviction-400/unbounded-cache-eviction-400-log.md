# Unbounded Cache Eviction Implementation Log

## Session: 2026-05-12

### Work Completed
- Phase 1: BoundedMap Utility — COMPLETE
  - Created: `apps/api/src/common/cache-names.ts`
  - Created: `apps/api/src/common/cache-registry.ts`
  - Created: `apps/api/src/common/bounded-map.ts`
  - Created: `apps/api/src/common/bounded-map.test.ts` (27 tests)

- Phase 6: RoleFreshnessGuard Migration — COMPLETE
  - Modified: `apps/api/src/modules/auth/guards/role-freshness.guard.ts`
  - Removed evictOldest function, replaced Map with BoundedMap
  - All 22 existing tests pass unchanged

- Phase 2: Migrate Primary 5 Unbounded Caches — COMPLETE
  - Modified: `apps/api/src/modules/auth/guards/deletion-status.guard.ts` (BoundedMap, cap 10,000)
  - Modified: `apps/api/src/modules/auth/guards/org-deletion-status.guard.ts` (BoundedMap, cap 5,000)
  - Modified: `apps/api/src/modules/schedules/business-hours.service.ts` (BoundedMap, cap 500, fail-closed)
  - Modified: `apps/api/src/modules/policies/enforcement-gap.service.ts` (BoundedMap bytes mode, 50MB)
  - Modified: `apps/api/src/modules/auth/security-alert.service.ts` (Redis primary for cooldown, BoundedMap fallback)
  - Critical: isInCooldown/markAlerted now async with await at call site

- Phase 7: Standardize Additional Caches — COMPLETE
  - Modified: `apps/api/src/common/guards/simple-throttle.guard.ts` (BoundedMap, cap 500, ttl 60s)
  - Modified: `apps/api/src/common/guards/unsubscribe-throttle.guard.ts` (BoundedMap, cap 1,000, ttl 60s)
  - Modified: `apps/api/src/common/guards/integrations-public-throttle.guard.ts` (BoundedMap, cap 500, ttl 60s)
  - Modified: `apps/api/src/common/guards/account-deletion-throttle.guard.ts` (BoundedMap, cap 500, ttl 1hr)
  - Modified: `apps/api/src/common/guards/preview-check-throttle.guard.ts` (BoundedMap, cap 500, ttl 60s)
  - Modified: `apps/api/src/common/guards/resend-webhook-throttle.guard.ts` (BoundedMap, cap 500, ttl 60s)
  - Modified: `apps/api/src/common/guards/transfer-undo-throttle.guard.ts` (BoundedMap, cap 500, ttl 1hr + cooldowns)
  - Modified: `apps/api/src/modules/auth/auth.controller.ts` (BoundedMap, cap 500, ttl 15min)
  - Modified: `apps/api/src/modules/billing/stripe-webhook.service.ts` (dedupMap: BoundedMap cap 10,000, ttl 24hr; orgCache: BoundedMap cap 500, ttl 60s)
  - Modified: `apps/api/src/modules/export/export.service.ts` (previewCountCache: BoundedMap cap 200, ttl 60s)
  - Modified: `apps/api/src/modules/integrations/integrations.service.ts` (healthFallback: BoundedMap cap 500, ttl 24hr; inFlightChecks: BoundedMap cap 500, ttl 60s)
  - Removed all cleanup intervals and manual eviction from above files
  - Removed onModuleDestroy from guards that no longer need it

- Phase 3: Memory Pressure Detection — COMPLETE
  - Created: `apps/api/src/common/memory-pressure.service.ts`
  - Created: `apps/api/src/common/process-meta.ts`
  - Created: `apps/api/src/common/memory-pressure.service.test.ts` (10 tests)
  - Added `containerMemoryLimitMb` getter to `apps/api/src/common/app-config.ts`
  - Registered MemoryPressureService in `apps/api/src/app.module.ts`
  - Modified: `apps/api/src/worker-main.ts` — added worker memory monitor, extracted `cleanupStaleExecutions()`, runs cleanup on boot

- Phase 4: Cache Pre-Warming — COMPLETE
  - Modified: `apps/api/src/modules/auth/guards/deletion-status.guard.ts` — added OnModuleInit, warms 100 most recently updated users
  - Modified: `apps/api/src/modules/schedules/business-hours.service.ts` — added OnModuleInit, warms all enabled schedules (up to 500)

- Phase 5: Observability & Health Enhancements — COMPLETE
  - Modified: `apps/api/src/modules/system/system-health.controller.ts` — `GET /api/system/cache-stats` endpoint
  - Modified: `apps/api/src/modules/system/system-health.service.ts` — Service Continuity entry (restartCount > 0), restart HealthEvent, made addEvent public, exposes startedAt
  - Modified: `apps/api/src/modules/auth/security-alert.service.ts` — OnModuleInit restart warning when Redis unavailable
  - Modified: `packages/shared/src/types/enforcement-health.ts` — added `startedAt?: string` to SystemHealthDetailResponse
  - Modified: `apps/web/src/components/dashboard/system-health-panel.tsx` — 7-day stability sparkline (SVG bars, accessible, with tooltips)

### Test Results
- Full suite: 106 files, 2,084 tests, ALL PASSING
- New tests: bounded-map.test.ts (27), memory-pressure.service.test.ts (10)
- Frontend build: passes cleanly
- TypeScript (API): no new errors introduced (pre-existing errors in pr-health/rules/webhooks unrelated to this work)

### Decisions Made
- Kept BoundedMap TTL check AND manual resetAt check in throttle guards: BoundedMap TTL is a safety net, but the guards' existing `now > entry.resetAt` logic is what resets the counter for a new window (keeping identical behavior)
- Removed `OnModuleDestroy` from all migrated guards since BoundedMap handles cleanup internally
- transfer-undo alertCooldowns: switched from timestamp comparison to BoundedMap `has()` since TTL handles expiry
- auth.controller.ts test: removed onModuleDestroy test (no longer applicable)
- integrations.service healthFallback: 24hr TTL (eviction safety net) with manual freshness check for stale-vs-fresh distinction — entries need to survive past freshness window for transition detection (healthy→unhealthy)
- deletion-status warmCache: uses `desc(users.updatedAt)` since `lastActiveAt` doesn't exist on users table
- stripe-webhook orgCache: simplified value to `string | null` (removed expiresAt wrapper since BoundedMap handles TTL)
- export previewCountCache: simplified value to `{ result: any }` (removed cachedAt since BoundedMap TTL handles expiry)

### Issues Encountered
- auth.controller.ts tests failed: `MAX_FALLBACK_ENTRIES is not defined` and `onModuleDestroy is not a function` → Fixed by removing leftover reference to the constant and removing the obsolete test
- integrations.service.test.ts: 3 tests failed after migration because BoundedMap TTL was set to match HEALTH_CACHE_TTL_MS (10min), causing entries to expire before transition detection could use them → Fixed by using 24hr TTL on healthFallback (eviction safety net only) while keeping manual freshness check

### Post-Review Fixes (Session 2)
- **C3 fix**: All 8 throttle guards' BoundedMap TTL set to `WINDOW * 1.5` to prevent premature entry expiry before the guard's own `resetAt` check fires
  - `simple-throttle.guard.ts`, `unsubscribe-throttle.guard.ts`, `account-deletion-throttle.guard.ts`
  - `integrations-public-throttle.guard.ts`, `preview-check-throttle.guard.ts`, `resend-webhook-throttle.guard.ts`
  - `transfer-undo-throttle.guard.ts`, `auth.controller.ts`
- **H2 fix**: `security-alert.service.ts` `incrementFallbackCounter` now calls `set()` after mutation to refresh BoundedMap createdAt
- **H5 fix**: `process-meta.ts` wraps both `incr` and `expire` inside the Promise.race timeout scope
- **Audit fix**: Added `.limit(500)` to org query in `security-alert.service.ts` onModuleInit
- **Consumer gap fix**: `business-hours.service.ts` now emits `system.degraded` event on fail-closed, injecting EventEmitter2
- Added test for fail-closed event emission in `business-hours.service.test.ts`

### Test Results (Post-Fix)
- Full suite: 106 files, 2,085 tests, ALL PASSING

### All Phases Complete
No remaining work items. Implementation covers all 7 phases from the plan plus post-review hardening.
