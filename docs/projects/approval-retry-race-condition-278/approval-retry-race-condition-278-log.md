# Approval Retry Race Condition Implementation Log

## Session: 2026-05-04

### Starting Point
- Branch: `feature/issue-278`
- Plan fully reviewed and audited (3 review loops, codebase audit)
- All findings addressed in plan
- Beginning implementation from Phase 1

### Work Completed
- Phase 1: Schema & Types — COMPLETE
  - Modified: `packages/db/src/schema/approvals.ts` (widened status to varchar(50), added retryCount, lastRetryAt, lastError)
  - Created: `packages/db/src/migrations/0033_approval_retry_columns.sql` (hand-written, includes partial index)
  - Modified: `packages/shared/src/types/approval.ts` (added 'retrying' status, new fields)
  - Modified: `apps/web/src/lib/api-client.ts` (typed getApproval return as ApprovalSummary)
  - All packages compile successfully (db, shared, web)

### Commits
- (none yet — will commit at user's request)

### Decisions Made
- Used hand-written SQL migration (not drizzle-kit generate) because: (a) the auto-generated file bundled unrelated table creates, (b) partial index requires raw SQL
- Drizzle snapshot already tracks the schema state from auto-generation; the hand-written SQL is the actual migration to apply

### Issues Encountered
- `drizzle-kit generate` bundled our changes with pre-existing data_exports/ownership_transfers table creation. Deleted generated file and wrote clean hand-written migration instead.
- Pre-existing build errors in API (`@aws-sdk/lib-storage`, `archiver` types) — unrelated to our changes.

- Phase 2: Backend Fix — COMPLETE
  - Created: `apps/api/src/modules/approvals/classify-retry-error.ts` (error classification utility)
  - Modified: `apps/api/src/modules/approvals/approvals.service.ts` (retryExecution rewrite, stale cron, getFailedForRule, lastError in approve(), idempotency comment)
  - Modified: `apps/api/src/modules/approvals/approvals.controller.ts` (new GET for-rule/:ruleId/failed endpoint)
  - Modified: `apps/api/src/test/factories/approval.factory.ts` (added retryCount, lastRetryAt, lastError defaults)
  - 48/53 tests pass (5 failures are all in retryExecution block — expected, will fix in Phase 4)

- Phase 3: Frontend — COMPLETE
  - Created: `apps/web/src/components/approvals/retry-button.tsx` (shared RetryButton atom)
  - Created: `apps/web/src/components/approvals/approval-retry-banner.tsx` (new dedicated retry component with polling, a11y, shake animation)
  - Modified: `apps/web/src/components/approvals/approval-banner.tsx` (removed toast-based retry)
  - Modified: `apps/web/src/app/(dashboard)/approvals/page.tsx` (history tab uses RetryButton, 409 handling, retry count display, lastError display)
  - Modified: `apps/web/src/app/(dashboard)/rules/[id]/page.tsx` (added failedApproval state, ApprovalRetryBanner mounting, fetch on load + onResolved)
  - Modified: `apps/web/src/lib/api-client.ts` (added getFailedApprovalForRule method)
  - TypeScript compiles with zero errors

- Phase 4: Tests — COMPLETE
  - Modified: `apps/api/src/modules/approvals/approvals.service.test.ts` (replaced 5 old retryExecution tests with 8 new comprehensive tests)
  - Created: `apps/api/src/modules/approvals/classify-retry-error.test.ts` (8 error classification tests)
  - All 65 tests pass (57 service + 8 classification)

### Next Steps
- All 4 phases complete — ready for commit when user approves
