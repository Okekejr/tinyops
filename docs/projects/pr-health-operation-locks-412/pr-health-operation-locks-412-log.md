# PR Health Operation Locks #412 — Implementation Log

## Session: 2026-05-12

### Work Completed
- **Phase 1: Backend Core Fix** — Complete
  - Added `PR_HEALTH_SWITCH_LOCK` and `PR_HEALTH_SCAN_LOCK` to `cache-names.ts`
  - Replaced `Set<string>` with `BoundedMap<string, number>` (10-min TTL, maxSize 500)
  - Added `cancelledScans`/`cancelledSwitches` Maps with timestamp-based cleanup
  - Increased RedisStateStore TTLs: 120s → 660s (exceeds 10-min BoundedMap TTL)
  - Added zombie cleanup interval (60s, observability only)
  - Updated `SwitchState`/`ScanState` interfaces: added `startedAt`, `abandonedAt`, `abandonReason`, `actorId`
  - Updated `startSwitch`: stores timestamps, returns enriched "already in progress" response, guards `.then()`/`.catch()` against abandoned race
  - Updated `startScan`: accepts `actorId`, same timestamp/race-guard treatment
  - Added `forceCancelScan` and `forceCancelSwitch` methods with audit trail
  - Added TTL-expiry detection in `getScanState`/`getSwitchState` (marks abandoned, emits events)
  - Added cancellation checks in `executeSwitch` (at each phase transition) and `executeScan` (in batch loop)
  - Modified: `apps/api/src/modules/pr-health/pr-health.service.ts`
  - Modified: `apps/api/src/common/cache-names.ts`

- **Phase 2: Shared Types** — Complete
  - Added `'abandoned'` to status unions in `PrScanStatusResponse` and `SwitchStatusResponse`
  - Added `startedAt`, `ttlExpiresAt`, `abandonedAt`, `abandonReason` fields
  - Modified: `packages/shared/src/types/pr-health.ts`

- **Phase 3: API Layer** — Complete
  - Added `POST force-cancel-scan` and `POST force-cancel-switch` endpoints
  - Both use `RoleFreshnessGuard` (any org member can cancel)
  - Updated scan endpoint to pass `req.user.userId` as actorId
  - Modified: `apps/api/src/modules/pr-health/pr-health.controller.ts`

- **Phase 4: Frontend UX** — Complete
  - Added `forceCancelScan`/`forceCancelSwitch` to API client
  - Updated `usePrScanPolling` hook: handles `abandoned` status, exposes `startedAt`/`ttlExpiresAt`/`wasAbandoned`/`abandonReason`/`actorId`, added `reset()`/`resetStallTimer()`
  - Created `OperationStuckWarning` component (two-stage confirm, responsive, accessible, reduced-motion aware)
  - Created `useAutoRecoveryToast` hook (fires on page mount if operation was abandoned)
  - Updated PR Health page: richer scan-in-progress banner with elapsed time + TTL countdown + stall detection + stuck warning
  - Updated `repo-switch-confirm`: force-cancel button with rollback advice when stalled, handles `abandoned` status in polling
  - Modified: `apps/web/src/lib/api-client.ts`
  - Modified: `apps/web/src/hooks/use-pr-scan-polling.ts`
  - Created: `apps/web/src/components/pr-health/operation-stuck-warning.tsx`
  - Created: `apps/web/src/hooks/use-auto-recovery-toast.ts`
  - Modified: `apps/web/src/app/(dashboard)/dashboard/pr-health/page.tsx`
  - Modified: `apps/web/src/components/pr-health/repo-switch-confirm.tsx`

### Commits
_(none yet — waiting for user instruction)_

### Decisions Made
- Used `CONFLICT` error code (not `CANCELLED`) for cancellation — it's the valid ErrorCode that maps to the situation
- Button variant `danger` (not `destructive`) — matching the project's Button component API
- Stall detection threshold on page: 15s (same as polling hook) to stay consistent
- `SwitchCancelButton` defined as local function component in repo-switch-confirm (not a separate file) since it's only used there

### Issues Encountered
- `'destructive'` is not a valid Button variant in this project → fixed to `'danger'`
- `'CANCELLED'` is not a valid ErrorCode → fixed to `'CONFLICT'`

### Next Steps
- ~~Phase 5: Observability (structured logging additions)~~ — Done
- ~~Run full test suite~~ — Done (23/23 pass; 4 pre-existing digest failures from #416)
- User to review and request commit when ready

## Session: 2026-05-12 (continued)

### Work Completed
- Fixed 2 test failures: updated assertions to use `toMatchObject` + check `startedAt` field
- Fixed audit/review findings:
  - Added `@UseGuards(RolesGuard)` + `@Roles('owner', 'admin')` to force-cancel endpoints (security fix)
  - Removed duplicate `@Audit` decorators from controller (service-level audit has richer metadata)
  - Added `.catch(() => {})` to fire-and-forget progress updates (QR-009 compliance)
- Verified: `cancelledScans`/`cancelledSwitches` Maps ARE cleaned up in `cleanupZombies()` every 60s (review P0 was false positive)
- TypeScript: zero errors across api + web + shared
- Tests: 23/23 pass for pr-health.service.test.ts
- Digest test failures (4): confirmed pre-existing from #416 merge

### Decisions Made
- Chose `@Roles('owner', 'admin')` for force-cancel (not any member) — consistent with all other mutating endpoints
- Removed controller-level `@Audit` rather than service-level — service audit includes operation metadata (scanId, state at cancellation time)
- Used empty `.catch(() => {})` for progress flushes — these are best-effort, a single missed tick is harmless

### Issues Encountered
- API server can't start locally without DB/Redis connections — code correctness verified via types + unit tests instead

### Next Steps
- User to test locally (with Railway DB/Redis) using QA checklist
- User to request commit when ready
