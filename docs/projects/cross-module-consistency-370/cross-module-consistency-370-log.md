# Cross-Module Consistency (#370) Implementation Log

## Session: 2026-05-11

### Work Completed

**Phase 1: Security/Audit Gaps**
- Added `@Roles('owner', 'admin')` to `PoliciesController.duplicate`
- Added `@Audit` to `PoliciesController.pauseAll`, `resumeAll`, `retryEvaluation`, `retryPolicyEvaluation`
- Modified: `apps/api/src/modules/policies/policies.controller.ts`

**Phase 2: Shared Constants + Hardcoded String Replacement**
- Created shared constants: `enforcement-levels.ts`, `execution-status.ts`, `approval-status.ts`, `webhook-delivery-status.ts`, `deletion-status.ts`
- Moved `notification-categories.ts` from API-local to shared package
- Replaced ~50+ hardcoded enum strings across 9 service files
- Modified: `rules.service.ts`, `policies.service.ts`, `enforcement.service.ts`, `executions.service.ts`, `worker-main.ts`, `executor.service.ts`, `deploy-safety.service.ts`, `integrations.service.ts`, `webhook.service.ts`

**Phase 3: Error/Response Inconsistencies**
- Replaced `ForbiddenException` with `AppException` in `deletion-status.guard.ts` and `org-deletion-status.guard.ts`
- Added `ACCOUNT_PENDING_DELETION` and `ORG_PENDING_DELETION` to ErrorCode and error-actions
- Added frontend error handling in `format-error.ts` and `error-toast.ts`
- Changed `policy-webhook.service.ts` `generateSecret` to return `null` instead of `''`

**Phase 4: JSONB Type Annotations**
- Added `.$type<T>()` to 13 JSONB columns across 7 schema files
- Files: `rules.ts`, `policies.ts`, `freeze-windows.ts`, `business-hours.ts`, `organizations.ts`, `integrations.ts`, `pack-settings.ts`

**Phase 5: Validation Gaps**
- Replaced manual validation in `auth.controller.ts` with `validate(updateProfileSchema, body)`
- Simplified `updateProfileSchema` (removed `.refine()`, controller handles cross-field logic)

**Phase 6: Dead Code Removal**
- Removed: `createBatch` (rules.service), `getMatchingPolicyCount` (enforcement.service), `shouldAlert`/`scanRepository` (pr-health.service), `bustSessionCache`/`bustInvalidationCache` (revocation-store.service), `validateExportKey` (storage.service)
- Deleted: 3 worker factory files (`log-retention.worker.ts`, `stale-execution-cleanup.worker.ts`, `rule-executor.worker.ts`)
- Removed unused shared exports: `WEBHOOK_EVENTS`, `avatarPresignSchema`, `confirmAvatarSchema`
- Wired `cleanupOldSessions` to BullMQ cron (new scheduler + processor)

**Phase 7: Prevention Mechanisms**
- Created: `apps/api/src/test/architecture/decorator-coverage.test.ts` — reflection-based CI test for @Audit/@Roles on all mutating endpoints
- Created: `scripts/lint-hardcoded-strings.sh` — CI lint for raw enum strings in service files
- Created: `knip.json` — dead code detection configuration
- Added npm scripts: `lint:dead-code`, `lint:hardcoded-strings`

**Phase 8: Test Updates**
- Fixed `error-codes.test.ts` count (14 → 16)
- Fixed `auth-schema.test.ts` (removed refine test, updated expectations)
- Fixed `rules.service.test.ts` (removed createBatch describe block)
- Fixed `policy-webhook.service.test.ts` ('' → null assertion)
- Fixed `auth.controller.test.ts` (validation error format: field-level details)
- Fixed architectural test (added pre-existing exception sets for ~91 endpoints)

### Test Results
- API tests: 1644/1645 passing (1 pre-existing timing failure in condition.service.test.ts, unrelated to #370)
- Shared package tests: all passing
- TypeScript: compiles cleanly (only pre-existing type errors unrelated to this work)
- Lint script: passes

### Decisions Made
- Typed API-local notification arrays as `string[]` (not `NotificationCategory[]`) because DB values come as strings and `.includes()` doesn't narrow properly
- Used `Record<string, string>` for CATEGORY_LABELS (not `Record<NotificationCategory, string>`) for indexability
- Used named export for webhook-delivery-status to avoid type collision with existing types/webhook-delivery.ts
- Scoped execution status lint patterns to only worker-main.ts/executions.service.ts/executor.service.ts to avoid false positives on scan/reconciliation status fields
- Added `// lint:allow-literal` on enforcement.service.ts line 164 for policy evaluation timeout status string
- Used `ne()` helper in worker-main.ts for Drizzle SQL comparison instead of raw sql template

### Issues Encountered
- WebhookDeliveryStatus type already existed in types/ → used named export without re-exporting type
- NotificationCategory strict typing broke `.includes()` on string values → typed arrays as string[]
- `fail()` not available in vitest → replaced with `expect(missing).toEqual([])`
- Architectural test found 91 pre-existing gaps → added as exception sets (tracked separately in #370 follow-up)
- Lint script `status: 'running'` pattern too broad → scoped to execution-specific files only

### Commits
- None yet (per user constraint: never commit without explicit instruction)

### Next Steps
- Ready for post-implementation reviews (senior-review, consumer-review, audit-codebase)
- No database migrations needed (all TypeScript-only changes)
- No new endpoints created (only session cleanup cron job)
- User to instruct when to commit/push
