# Centralize Queue Config Implementation Log

## Session: 2026-05-12

### Work Completed
- Phase 1: Created `apps/api/src/common/queue-config.ts` (20 queue names, cron patterns, timeouts, batch sizes, job retention, durations, retention)
- Phase 1: Created `apps/api/src/common/queue-config.test.ts` (24 tests, all passing)
- Phase 2: Migrated ~60 source files — replaced all hardcoded queue names, cron patterns, timeouts, batch sizes, job retention values, and retention periods with centralized imports
- Phase 2: Migrated heartbeat.beat() calls to use QUEUE_NAMES constants
- Phase 3: Created `apps/api/src/common/timeout-warning.ts` utility
- Phase 3: Created `apps/api/src/common/timeout-warning.test.ts` (6 tests, all passing)
- Phase 3: Integrated checkTimeoutWarning into 4 critical processors (cleanup, pr-health-digest, digest, org-scan)
- Phase 4: Updated 4 test files to import from queue-config instead of hardcoding values
- Created operator runbook at `docs/runbooks/queue-config-overrides.md`

### Commits
- (none yet — awaiting user instruction)

### Decisions Made
- No barrel file at `apps/api/src/common/index.ts` — consumers import directly from `./queue-config`
- heartbeat.beat() calls also migrated to use QUEUE_NAMES (they use queue names as identifiers)
- Pre-existing test failures (52 tests) are from missing `@tinyops/shared` exports (`TIME_MS`, `FAILED_OPERATION_STATUS`) — unrelated to our changes
- All 379 tests in affected modules pass

### Issues Encountered
- Pre-existing TypeScript errors in `@tinyops/shared` exports (TIME_MS, FAILED_OPERATION_STATUS, etc.) — not caused by our changes
- Linter auto-modified some files during git stash/pop — all our changes survived intact

### Verification Results
- `npx vitest run src/common/ src/modules/pr-health/ src/modules/notifications/digest.processor.test.ts src/modules/notifications/notifications.service.test.ts src/modules/integrations/org-scan.service.test.ts` — 21 test files, 379 tests, all passing
- No type errors in any of our new/modified files
- grep confirms zero remaining hardcoded queue names in source files (outside config and tests)
- grep confirms zero remaining hardcoded cron patterns in source files

### Next Steps
- Implementation complete — ready for commit when user instructs
