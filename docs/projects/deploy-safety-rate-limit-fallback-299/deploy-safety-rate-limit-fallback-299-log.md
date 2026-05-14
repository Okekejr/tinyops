# Deploy-Safety Rate-Limit Fallback Implementation Log

## Session: 2026-05-05

### Work Completed
- Phase 1: Replaced fail-open catch block with in-memory fallback in `deploy-safety.service.ts`
  - Added EventEmitter2 injection (7th constructor parameter)
  - Added `checkRollbackRateLimit()` with Redis path + fallback path
  - Added `checkFallback()` with timestamp-based rate limiting per org
  - Added hysteresis recovery (60s of successful Redis before exiting fallback)
  - Added throttled logging (once per 60s)
  - Added `system.degraded` / `system.recovered` event emission
  - Added FIFO eviction at 1000 entries
  - Added dual-write (record timestamp on Redis success for mid-cooldown resilience)
  - Added inner try-catch for `pttl` (prevents TTL failure from bypassing rate limit)
  - Added `retryAfterSeconds` and `code: 'ROLLBACK_COOLDOWN'` to response
  - Added `rateLimitMode` to audit log metadata
- Phase 2: Rewrote tests — 51 tests pass (16 new/rewritten for fallback behavior)
  - Removed fail-open test validating the vulnerability
  - Added tests: fallback enforcement, cooldown expiry, PTTL response, TTL failure, hysteresis, events, throttling, eviction, dual-write
- Phase 3: Updated quality rules and audit baseline
  - QR-005 updated to "fail closed (with fallback)" reflecting the in-memory pattern
  - #299 moved to "Fixed" in audit baseline

### Files Modified
- `apps/api/src/modules/deploy-safety/deploy-safety.service.ts` — core fix
- `apps/api/src/modules/deploy-safety/deploy-safety.service.test.ts` — 16 new/rewritten tests
- `docs/context/quality-rules.md` — QR-005 updated
- `docs/context/audit-baseline.md` — #299 marked resolved

### Files Created
- `docs/projects/deploy-safety-rate-limit-fallback-299/implementation-plan.md`
- `docs/projects/deploy-safety-rate-limit-fallback-299/deploy-safety-rate-limit-fallback-299-log.md`

### Verification
- All 89 deploy-safety tests pass (3 test files)
- All 1330 tests pass across the full API (68 test files)
- Lint: 0 errors (1 pre-existing warning in unrelated file)
- TypeScript: 1 pre-existing error in rules.controller.ts (unrelated, exists on main)

### Decisions Made
- Used `.pttl()` instead of `.ttl()` for consistency with codebase convention (millisecond precision)
- No `OnModuleDestroy` / cleanup interval — bounded by FIFO eviction, not worth lifecycle complexity
- No module-level changes needed — EventEmitter2 is globally registered in app.module.ts

### Next Steps
- Ready for commit and PR (awaiting user instruction)
