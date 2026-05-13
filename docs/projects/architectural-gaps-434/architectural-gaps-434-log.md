# Architectural Gaps #434 Implementation Log

## Session: 2026-05-12

### Starting
- Implementing all 3 phases of the plan for issue #434
- Plan reviewed and approved through 2 rounds of senior/consumer/UX/validation reviews + audit
- All 9 findings to be addressed

### Work Completed

#### Phase 1: Safety + Correctness (P0)
- 1.1: Added config validation (`validateRequiredConfig`, `getConfigValidation`, `isEmailConfigured`) to `app-config.ts`
- 1.1: Added bootstrap validation calls in `main.ts` and `worker-main.ts`
- 1.1: Added billing 503 guard in `billing.controller.ts` (createCheckout + createPortal)
- 1.2: Added `purgeExpiredWebhookDeliveries()` recursive helper in `worker-main.ts` (avoids ESLint await-in-loop)
- 1.3: Rewrote SIGTERM handler with 8s deadline timeout and `connection.quit()`

#### Phase 2: Operational Integrity (P1)
- 2.1: Reordered schedule guard to evaluate BEFORE execution row insert in `worker-main.ts`
- 2.2: Added flap-window-aware fallback deletion in `redis-state-store.ts` (30s stability window)
- 2.3: Replaced hardcoded `600_000` with `TIMEOUTS.DIGEST_PROCESSING_TTL_MS` in `pr-health-digest.service.ts`
- 2.4: Converted `cancelledScans`/`cancelledSwitches` to BoundedMap in `pr-health.service.ts`
- 2.4: Added cache names `PR_HEALTH_CANCELLED_SCANS`/`PR_HEALTH_CANCELLED_SWITCHES` to `cache-names.ts`
- 2.4: Removed manual cleanup loops from `cleanupZombies()` (BoundedMap TTL handles it)
- 2.4: Changed `.clear()` calls to `.destroy()` to match BoundedMap API

#### Phase 3: Code Hygiene + Observability (P2)
- 3.1: Moved `getHealthTransitions` and `getHealthTimeline` from controller to service layer
- 3.1: Removed unused `getDb`/drizzle imports from `integrations.controller.ts`
- 3.2: Added `COMPOSITE_KEY_SEP = '||'` constant in `enforcement.service.ts`
- 3.2: Replaced all 5 colon-separator sites with `||` separator + `indexOf` splitting
- 3.3: Added `GET /api/system/health/config` endpoint in `system-health.controller.ts`

### Verification
- TypeScript: 6 errors (all pre-existing, confirmed same count on base commit)
- ESLint: 0 errors, 258 warnings (down from 260 baseline — 2 warnings resolved by BoundedMap conversion)

### Commits
- (pending user instruction — no commits or pushes made)

### Decisions Made
- Used `.destroy()` instead of `.clear()` for BoundedMap cleanup — BoundedMap doesn't expose a `clear()` method
- Found and fixed a 5th colon-separator site at line 343 not listed in the plan (same `policyChecks` pattern)
- Used `lt` import already present in integrations.service.ts (just added to the import list)

### Issues Encountered
- BoundedMap lacks a `clear()` method — fixed by using `destroy()` which also unregisters from the cache registry
- Composite key separator change needed in `condition.service.ts` too (line 31 used `:` for dataMap lookup)
- Tests needed updating: `condition.service.test.ts` (dataMap keys), `enforcement.service.test.ts` (dataConfidence assertion), `billing.controller.test.ts` (mock appConfig.isStripeConfigured)
- Shared package `dist/` was stale — needed `pnpm --filter @tinyops/shared build` to rebuild types
- Pre-existing BillingModule circular dependency prevents local server startup (exists on main too)

## Session: 2026-05-13

### Work Completed
- Fixed `condition.service.ts` line 31: composite key lookup now uses `||` separator
- Updated test assertions for composite key separator change
- Added `appConfig` mock to `billing.controller.test.ts` for 503 guard tests
- Rebuilt shared package types (dist was stale)
- Generated changelog entry at `apps/web/content/updates/2026-05-12-backend-reliability-hardening.md`

### Verification
- TypeScript: 0 errors (after shared rebuild)
- ESLint: 0 errors, 258 warnings (pre-existing, down from 260 baseline)
- Tests: 2171/2171 pass across 112 test files
- No DB migration needed (no schema changes)

### Next Steps
- Await user instruction to commit
