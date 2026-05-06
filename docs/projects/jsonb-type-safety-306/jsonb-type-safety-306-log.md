# JSONB Type Safety (#306) Implementation Log

## Session: 2026-05-06

### Starting Point
- Plan reviewed and approved through 2 review loops + audit
- Branch: feature/issue-306 (fresh from main)

### Work Completed

#### Phase 1: Shared Types & Schemas
- Created: `packages/shared/src/validation/rule-snapshot-schema.ts`
- Modified: `packages/shared/src/types/policy.ts` — added `'validation_error'` to EvaluationStatus
- Modified: `packages/shared/src/types/approval.ts` — replaced inline type with RuleSnapshot
- Modified: `packages/shared/src/index.ts` — exported new schema and type
- Modified: `packages/db/src/schema/approvals.ts` — `.$type<RuleSnapshot | null>()`
- Modified: `packages/db/src/schema/policies.ts` — `.$type<PolicyConditionGroup>()`
- Modified: `packages/db/src/schema/policy-evaluations.ts` — `.$type<ConditionEvalResult[]>()`

#### Phase 2: Enforcement Service Validation
- Modified: `apps/api/src/modules/policies/enforcement.service.ts`
  - Added `parseConditions()` private method
  - Replaced 3 unsafe casts with safeParse
  - Added validation_error evaluation recording + errorCount + circuit breaker
  - Updated circuit breaker SQL to count validation_error
  - Dry-run throws AppException with recoveryUrl

#### Phase 3: Approvals Service Type Safety
- Modified: `apps/api/src/modules/approvals/approvals.service.ts` — removed all 11 `as any` casts
- Modified: `apps/web/src/app/(dashboard)/approvals/page.tsx` — removed 1 frontend cast
- Modified: `apps/api/src/modules/policies/policies.service.ts` — removed 3 unnecessary condition casts

#### Phase 4: Frontend Visibility
- Created: `apps/web/src/lib/evaluation-status.ts` — status display helper
- Modified: `apps/web/src/app/(dashboard)/policies/[id]/page.tsx` — EvaluationRow handles validation_error
- Modified: `apps/web/src/lib/policy-health.ts` — appended guidance to erroring tooltip
- Modified: `apps/web/src/components/approvals/approval-card.tsx` — "Rule data missing" badge
- Modified: `apps/web/src/lib/error-toast.ts` — "Fix policy" label for /policies/ URLs
- Modified: `apps/web/src/components/policies/evaluation-timeline.tsx` — validation_error tick color + label

#### Phase 5: Tests
- Created: `packages/shared/src/validation/rule-snapshot-schema.test.ts` (8 tests)
- Created: `packages/shared/src/validation/policy-schema.test.ts` (8 tests)

### Verification
- `pnpm --filter @tinyops/shared build` ✓
- `pnpm --filter @tinyops/db build` ✓
- `pnpm --filter @tinyops/api build` ✓
- `pnpm --filter @tinyops/web build` ✓
- Shared tests: 291 passed (18 files)
- API tests: 1354 passed (69 files)
- Lint: 0 errors (1 pre-existing warning)

### Decisions Made
- Used ternary at line 167 (not `?? {}`) to satisfy RuleSnapshot type requirement
- Removed exposed `as Record<string, unknown>` casts in policies.service.ts
- Updated evaluation-timeline.tsx (found during EvaluationStatus grep audit)
- Added "Fix policy" to recoveryLabelFromPath for dry-run error recovery UX

### Implementation Complete
All 5 phases implemented. Ready for commit + PR when instructed.
