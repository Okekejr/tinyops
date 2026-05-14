# PR Health Wall-Clock Timeout (#416) Implementation Log

## Session: 2026-05-12

### Work Completed
- Phase 1 & 2: Wall-clock timeout, shuffle, requeue, processor routing — all implemented
  - Modified: `apps/api/src/modules/pr-health/pr-health-digest.service.ts`
  - Rewritten: `apps/api/src/modules/pr-health/pr-health-digest.processor.ts`
- Phase 3: Tests written and passing (49 tests total across 3 files)
  - Modified: `apps/api/src/modules/pr-health/pr-health-digest.service.test.ts` (30 existing + 6 new = 36 tests)
  - Created: `apps/api/src/modules/pr-health/pr-health-digest.processor.test.ts` (6 tests)
  - Existing: `apps/api/src/modules/pr-health/pr-health-digest.scheduler.test.ts` (7 tests, no changes needed)

### Decisions Made
- Used `Date.now()` spy with call-counter approach for wall-clock timeout tests to simulate time progression
- Kept processor tests in a separate file since it's a distinct unit with different mocking requirements
- Added `inArray` to drizzle-orm mock (used by `notifyDigestSkipped` for admin role filtering)
- Added `notifications` table to @tinyops/db mock (used by `notifyDigestSkipped`)
- Reset `mockFailedOpsService.record` and `mockQueue.add` in `beforeEach` to prevent state leakage after `restoreAllMocks`

### Verification
- `pnpm --filter @tinyops/api exec vitest run src/modules/pr-health/pr-health-digest` → 49 tests pass
- `pnpm --filter @tinyops/api exec eslint src/modules/pr-health/pr-health-digest.service.test.ts src/modules/pr-health/pr-health-digest.processor.test.ts` → clean

### Next Steps
- All phases complete. Awaiting user instruction to commit and push.
