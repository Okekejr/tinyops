# Database Connection Pool Resilience Implementation Log

## Session: 2026-05-04

### Work Completed

**Phase 1: Pool Configuration + Health Probes**
- Modified: `packages/db/src/index.ts` — added POOL_CONFIG (max:10, idle_timeout:20, connect_timeout:10), query tracking functions, getPoolStats
- Modified: `packages/shared/src/types/system-health.ts` — added optional `database`, `pool` fields to SystemHealthResponse, added PoolHealth interface
- Modified: `apps/api/src/health.controller.ts` — added DB probe with 3s timeout, 5s cache, proper cleanup
- Modified: `apps/api/src/modules/system/system-health.controller.ts` — added checkDatabase(), pool stats in response

**Phase 2: Database Operation Retry Wrapper**
- Created: `apps/api/src/common/utils/db-retry.ts` — isTransientDbError(), withDbRetry(), withTrackedDbRetry()

**Phase 3: Error Classification + Frontend Auto-Retry**
- Modified: `apps/api/src/common/exception-filter.ts` — transient DB errors → 503 SERVICE_UNAVAILABLE with logger.warn
- Modified: `packages/shared/src/constants/error-actions.ts` — SERVICE_UNAVAILABLE: 'retry' → 'auto_retry'
- Modified: `apps/web/src/hooks/use-api-call.ts` — full rewrite with auto-retry, abort controller, idempotent flag, shared toast, cancel action, staggered connection-retry
- Modified: `apps/web/src/hooks/use-poll.ts` — added connection-retry event listener with stagger
- Modified: `apps/web/src/components/providers/connection-status-provider.tsx` — retry() dispatches connection-retry event
- Modified: `apps/web/src/lib/format-error.ts` — updated SERVICE_UNAVAILABLE message

**Phase 4: Observability + Admin Health Display**
- Created: `apps/web/src/components/dashboard/degradation-hint.tsx` — proactive degradation indicator

### Build Verification
- `@tinyops/shared` builds clean ✓
- `@tinyops/db` builds clean ✓
- `@tinyops/api` — our files clean, pre-existing errors in unrelated modules (storage.service.ts, export.processor.ts)
- `@tinyops/web` — our files clean, pre-existing errors in unrelated modules (env.ts, changelog.ts)

### Decisions Made
- Omitted `max_lifetime` from POOL_CONFIG entirely (not set to null) to preserve postgres.js default jitter function
- `idempotent` defaults to `false` in useApiCall for safety — call sites must opt in
- Used shared toast ID (`auto-retry-global`) to prevent toast spam from multiple hooks

### Next Steps
- Ready for user review and commit instruction
