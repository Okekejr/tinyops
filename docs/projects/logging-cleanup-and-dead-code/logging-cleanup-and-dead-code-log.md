# Error Handling, Logging & Validation Standardization — Implementation Log

## Session: 2026-04-29

### Work Completed

**Phase 1: Security + Quick Fixes**
- Sanitized GlobalExceptionFilter — no longer leaks Error.message, returns requestId for correlation
- Updated existing test to match new sanitized behavior (5/5 tests pass)
- Fixed execution endpoint to throw NotFoundException instead of returning null
- Fixed requestBodySize nullable mismatch (number → number | null)
- Removed unused WebhookDeliveryFilters interface
- Removed dead 'test' from ExecutionMode
- Removed redundant catch/re-throw in org-scan.service.ts
- Added sanitizeExecutionError helper to worker-main.ts with compound pattern matching

**Phase 2: Frontend Error UX**
- Created format-error.ts with formatErrorForUser utility (covers 401-429, 500+requestId, TypeError, network errors)
- Created sanitize-execution-error.ts for frontend-side historical error sanitization
- Created error.tsx dashboard error boundary with correct design tokens and focus management
- Created not-found.tsx dashboard 404 page with correct design tokens
- Created stale-indicator.tsx with warning design token
- Rewrote usePoll with error/isStale tracking
- Replaced toast.error((e as Error).message) across 17+ files (Pattern A, B, C, D)
- Added optimistic toggle with rollback on policies list page + policy detail page
- Added error toast to rule mode change (applyModeChange)
- Added error toast to rule deletion (handleDelete)
- Added error state for initial load failure on policies list page
- Removed normalizeError from settings/page.tsx, replaced with formatErrorForUser

**Phase 3: Hygiene Cleanup — Logging Standardization**
- Replaced console.warn in billing.service.ts with Pino child logger
- Replaced console.error in rule-executor.worker.ts with Pino child logger
- Replaced console.log/error in stale-execution-cleanup.worker.ts with Pino child logger
- Replaced NestJS Logger in enforcement.service.ts with Pino child logger (12 calls converted to structured logging)
- Replaced NestJS Logger in overrides.service.ts with Pino child logger
- Replaced NestJS Logger in policy-webhook.controller.ts with Pino child logger

**Phase 4: Validation Standardization**
- Created override-schema.ts with Zod schema (replaces manual validation in overrides controller)
- Created team-schema.ts with sendInvitationSchema and changeMemberRoleSchema
- Exported new schemas from packages/shared/src/index.ts
- Refactored overrides.controller.ts to use Zod via validate() (aggregates all errors at once)
- Added Zod setModeSchema to rules controller setState
- Fixed unsafe as string casts in rules controller test() method with runtime validation
- Added Zod validation to team controller (sendInvitation + changeRole)
- Added aria-describedby, aria-invalid, role="alert" to invite-modal.tsx
- Added role="alert" to rules/new error banner

### Verification
- `pnpm --filter @tinyops/shared build` — PASS
- `pnpm --filter @tinyops/api build` — PASS
- `pnpm --filter @tinyops/web build` — PASS
- All 300 API tests pass (25 test files)
- Zero console.* in production API code (excluding scripts)
- Zero NestJS Logger instances in API code

### Files Created
- `apps/web/src/lib/format-error.ts`
- `apps/web/src/lib/sanitize-execution-error.ts`
- `apps/web/src/app/(dashboard)/error.tsx`
- `apps/web/src/app/(dashboard)/not-found.tsx`
- `apps/web/src/components/ui/stale-indicator.tsx`
- `packages/shared/src/validation/override-schema.ts`
- `packages/shared/src/validation/team-schema.ts`

### Files Modified
- `apps/api/src/common/exception-filter.ts`
- `apps/api/src/common/exception-filter.test.ts`
- `apps/api/src/modules/executions/executions.controller.ts`
- `apps/api/src/modules/integrations/org-scan.service.ts`
- `apps/api/src/worker-main.ts`
- `apps/api/src/modules/billing/billing.service.ts`
- `apps/api/src/workers/rule-executor.worker.ts`
- `apps/api/src/workers/stale-execution-cleanup.worker.ts`
- `apps/api/src/modules/policies/enforcement.service.ts`
- `apps/api/src/modules/policies/overrides.service.ts`
- `apps/api/src/modules/policies/policy-webhook.controller.ts`
- `apps/api/src/modules/policies/overrides.controller.ts`
- `apps/api/src/modules/rules/rules.controller.ts`
- `apps/api/src/modules/team/team.controller.ts`
- `packages/shared/src/types/webhook-delivery.ts`
- `packages/shared/src/types/execution.ts`
- `packages/shared/src/index.ts`
- `apps/web/src/hooks/use-poll.ts`
- `apps/web/src/app/(dashboard)/settings/page.tsx`
- `apps/web/src/app/(dashboard)/policies/page.tsx`
- `apps/web/src/app/(dashboard)/policies/[id]/page.tsx`
- `apps/web/src/app/(dashboard)/rules/page.tsx`
- `apps/web/src/app/(dashboard)/rules/[id]/page.tsx`
- `apps/web/src/app/(dashboard)/rules/new/page.tsx`
- `apps/web/src/app/(dashboard)/integrations/page.tsx`
- `apps/web/src/app/violations/[id]/page.tsx`
- `apps/web/src/components/policies/override-list.tsx`
- `apps/web/src/components/approvals/approval-banner.tsx`
- `apps/web/src/components/approvals/approval-modal.tsx`
- `apps/web/src/components/dashboard/team-activity-feed.tsx`
- `apps/web/src/components/team/invite-modal.tsx`
- `apps/web/src/components/schedules/quick-freeze-popover.tsx`
- `apps/web/src/components/schedules/freeze-window-list.tsx`
- `apps/web/src/components/schedules/business-hours-editor.tsx`
- `apps/web/src/components/schedules/active-freeze-banner.tsx`
- `apps/web/src/components/schedules/freeze-window-form.tsx`
