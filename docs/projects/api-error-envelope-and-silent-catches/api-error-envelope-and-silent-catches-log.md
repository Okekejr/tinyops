# API Error Envelope and Silent Catches — Implementation Log

## Session: 2026-04-29

### Work Completed

**Phase 1: Shared Error Contract**
- Created `packages/shared/src/constants/error-codes.ts` — 11 error codes
- Created `packages/shared/src/types/api-error.ts` — `ApiErrorResponse` interface
- Created `packages/shared/src/constants/error-actions.ts` — `ERROR_ACTION_MAP` code-to-UX mapping
- Updated `packages/shared/src/index.ts` — 3 new exports
- Created tests: `error-codes.test.ts`, `error-actions.test.ts`

**Phase 2: Backend GlobalExceptionFilter + Error Code Backfill**
- Created `apps/api/src/common/app-exception.ts` — `AppException` class extending `HttpException`
- Rewrote `apps/api/src/common/exception-filter.ts` — requestId on ALL errors, code field, recoverable field, STATUS_TO_CODE fallback
- Updated `apps/api/src/common/validate.ts` — uses `AppException` with `VALIDATION_FAILED` code
- Migrated ~160 NestJS exception throws across ~32 backend source files to `AppException`
- Updated 6 test files to assert `AppException` instead of old NestJS exception classes
- Created `app-exception.test.ts`, `validate.test.ts`

**Phase 3: Frontend ApiError + formatErrorForUser Upgrade**
- Updated `apps/web/src/lib/api-client.ts` — `ApiError` class with `code`, `requestId`, `recoverable`; `details` widened to `Record<string, unknown>`
- Rewrote `apps/web/src/lib/format-error.ts` — code-based branching with status fallback
- Created `apps/web/src/lib/error-actions.ts` — `getErrorAction`, `isRecoverable`
- Created `apps/web/src/lib/handle-session-expired.ts` — redirect guard with dedup
- Created `apps/web/src/lib/handle-rate-limit.ts` — per-key circuit breaker
- Added `capitalize` to `apps/web/src/lib/utils.ts`
- Created tests: `format-error.test.ts`, `error-actions.test.ts`; updated `api-error.test.ts`

**Phase 4: 7 New UI Components**
- Created `apps/web/src/components/ui/inline-error.tsx` — section-level error with retry
- Created `apps/web/src/components/ui/full-page-error.tsx` — page-level error with focus management, click-to-copy requestId
- Created `apps/web/src/components/ui/stale-banner.tsx` — cached data indicator with retry
- Created `apps/web/src/components/ui/stale-dot.tsx` — tiny amber pulsing indicator
- Created `apps/web/src/components/ui/plan-limit-error.tsx` — upgrade CTA with progress bar, compact variant, isMaxPlan
- Created `apps/web/src/components/dashboard/connection-banner.tsx` — offline indicator with dismiss
- Created `apps/web/src/hooks/use-failure-tracker.ts` — consecutive failure counter
- Updated `apps/web/src/app/(dashboard)/layout.tsx` — ConnectionBanner integration, Toaster duration config
- Fixed type narrowing in `policies/new/page.tsx` for `details` type widening

**Phase 5: Fix All 53 .catch() Handlers**
- Tier A (8 page-critical): deploy-safety, cost-guard, cost-guard/settings, integrations, rules/[id], policies/[id], dashboard, audit-log
- Tier B (12 section-critical): recent-activity, sidebar org profile, rules deliveries, audit-log failed events, integrations health, repo-switcher (2), audit-health-card, schedules, approvals
- Tier C (10 enhancement): sidebar badges with StaleDot + sessionStorage, audit-log team filter, policies/new templates, settings approval, avatar-upload, time-constraints, analytics, quick-freeze
- Tier F (12 fire-and-forget): all empty catches now have console.error
- Zero empty `.catch(() => {})` bodies remaining in codebase

### Decisions Made
- Used sessionStorage (not localStorage) for sidebar badge persistence — scoped to tab, cleared on close
- Hardcoded integrations error message instead of formatErrorForUser — consumer review required context-specific reassurance
- Split rules/[id] Promise.all into 3 independent fetches — isolates failures, prevents cascading
- Deploy-safety/cost-guard render order: loading → error → not-activated → activated — prevents misleading "not activated" CTA on fetch failure

### Test Results
- shared: 134 tests passed (8 files)
- api: 315 tests passed (27 files)
- web: 62 tests passed (5 files)
- TypeScript: zero errors across all packages
- Empty catches: zero remaining

### Next Steps
- Ready for commit and PR when user approves
