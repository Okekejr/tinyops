# Unbounded Queries Performance Fix — Implementation Log

## Session: 2026-05-12

### Work Completed
- Phase 1: System health endpoint parallelized (Promise.all), digest MAX_ITERATIONS=200 cap, per-org 60s timeout with Redis tracking, invitation cursor-based pagination (PAGE_SIZE=100, MAX_INVITATIONS=5000)
- Phase 2: Worker startup paginated (BATCH_SIZE=500 cursor), freeze windows `.limit(100)`
- Phase 3: GitHub provider 30s per-request timeout, recovery processor 5-min wall-clock timeout, org-scoped `.limit()` caps on billing, rules, integrations, account services
- Phase 4: Worker heartbeat (30s interval, 120s TTL), health endpoint reads heartbeat, WorkerLiveness type in shared, OpsHealthStrip destructures `worker` before Object.values
- Phase 5: ObservabilityDashboard SWR pattern (localStorage cache, revalidating indicator), HealthDetail error/retry state, DegradationBanner worker-aware, operations-health-context exposes worker liveness
- Phase 6: DigestDelayedCard component, ConnectedCard sync stall detection (>15s warning)
- Phase 7: BackgroundTaskTray component, BackgroundTasksProvider context, wired into dashboard layout

### Decisions Made
- Fixed `base.provider.ts` httpGet type: added explicit `number` annotation to `timeoutMs` param (frozen Object.freeze inferred literal `10000`)
- Added `del` to redis mock in digest test, and fixed invitation-reminder test mock to use thenable chain pattern instead of resolving on `where`

### Issues Encountered
- `Object.freeze` config caused TypeScript literal type narrowing on httpGet parameter → fixed with explicit `: number` annotation
- Invitation-reminder test mock resolved on `where()` but new cursor pagination chains `where → orderBy → limit` → fixed mock to use `.then` pattern

### Build & Test Results
- `@tinyops/shared`: builds clean
- `@tinyops/api`: builds clean (only pre-existing schema errors for unmigrated columns: `prHealthLastRecoveryAt`, `schedulerLastVerifiedAt`)
- `web`: builds clean, all pages compile
- Tests: 2055/2055 pass, 105 test files

### Next Steps
- Ready for commit when user says so (do NOT commit/push without explicit instruction)
