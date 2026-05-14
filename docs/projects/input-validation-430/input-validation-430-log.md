# Input Validation #430 Implementation Log

## Session: 2026-05-12

### Work Completed
- Phase 1: NaN Comparison Guard (BLOCKER) — all 12 steps complete
  - Added `typeMismatch` field to `ConditionResult` and `ConditionEvalResult` types
  - Rewrote `compare()` with NaN guard in both `condition.service.ts` and `worker-main.ts`
  - Added `detectTypeMismatch()` diagnostic method (only runs on cold path)
  - Updated `evaluate()` and `evaluateGroup()` to propagate typeMismatch
  - Enriched conditionData in worker-main skipped execution path
  - Created `apps/web/src/lib/type-guards.ts` (hasTypeMismatch, hasUnresolvedVars)
  - Updated evaluation-history.tsx: distinct "Type error" label + amber callout
  - Updated condition-result-row.tsx: AlertCircle branch for typeMismatch
  - Updated logs/page.tsx: "type error" badge + typeMismatch panel in expanded detail

- Phase 2: Unresolved Template Placeholders — all 5 steps complete
  - Rewrote `ActionService.resolveTemplates()` with functional approach (local array)
  - Returns `{ resolved, unresolvedVars }` — no instance state race
  - Updated all call sites: executor.service.ts, rules.controller.ts, worker-main.ts
  - Unresolved templates now show `[unavailable]` instead of raw `{{...}}`
  - Frontend surfaces unresolvedVars in both evaluation-history and logs page

- Phase 3: Invalid Date to DB — all steps complete
  - Added `isNaN(parsed.getTime())` validation in account.controller.ts
  - Returns 400 with AppException including recoveryHint

- Phase 4: Negative Pagination Limits — complete
  - Added `Math.max(..., 1)` for limit and `Math.max(..., 0)` for offset
  - Preserved existing offset upper bound (200)

- Phase 5: parseInt Regex — Null for Unknown — all 5 steps complete
  - Changed regex parsing to return `null` instead of `0` when no match
  - Updated return type to `number | null`
  - Updated both frontend interfaces (digest-status-card, notifications-tab)
  - Updated rendering: null→"Sent", 0→"Empty", N→"N items"

### Tests Updated
- `condition.service.test.ts`: +9 new NaN guard/typeMismatch tests (91 total pass)
- `action.service.test.ts`: All 9 tests updated for new return shape + 2 new tests (11 total pass)
- `rules.controller.test.ts`: Mock updated for new resolveTemplates shape (24 total pass)

### Verification
- TypeScript: `@tinyops/shared`, `@tinyops/api`, `@tinyops/web` all compile clean
- Tests: 2181 tests pass across 112 test files
- ESLint: No new errors (only pre-existing warnings from other tracked issues)

### Decisions Made
- Used `log.warn()` (module-level logger) in executor.service.ts, not `this.logger` (doesn't exist on class)

### Next Steps
- Await user instruction to commit and push
- Generate changelog entry after commit
