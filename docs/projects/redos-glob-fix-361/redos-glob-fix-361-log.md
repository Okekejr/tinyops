# ReDoS Glob Fix Implementation Log

## Session: 2026-05-11

### Work Completed
- Phase 1: Backend Security Fix — complete
  - Installed picomatch@^4 in packages/shared and apps/web
  - Created: `packages/shared/src/constants/glob.ts` (createGlobMatcher, validateGlobSyntax, isGlobOperator, normalizeGlobPattern)
  - Modified: `packages/shared/src/index.ts` (added glob export)
  - Modified: `apps/api/src/modules/engine/condition.service.ts` (replaced vulnerable globMatch with picomatch, hoisted matcher for array operators)
  - Modified: `packages/shared/src/validation/rule-schema.ts` (added .refine() for glob operator value validation)
  - Modified: `packages/shared/src/validation/policy-schema.ts` (added same .refine())
  - Modified: `apps/api/src/modules/rules/rule-validator.service.ts` (added validateGlobPattern method)

- Phase 2: Migration Audit — complete
  - Created: `scripts/audit-glob-patterns.ts`

- Phase 3: Frontend Validation & UX — complete
  - Created: `apps/web/src/lib/glob-utils.ts` (validatePattern, getPatternExamples)
  - Created: `apps/web/src/components/ui/pattern-input.tsx` (PatternInput composing Input)
  - Modified: `apps/web/src/components/rule-builder/condition-editor.tsx` (PatternInput for glob operators in col-span-full wrapper)
  - Modified: `apps/web/src/components/policy-builder/clause-builder.tsx` (PatternInput below flex row for glob operators)

- Phase 4: Comprehensive Test Suite — complete
  - Created: `packages/shared/src/constants/glob.test.ts` (30 tests)
  - Modified: `apps/api/src/modules/engine/condition.service.test.ts` (added 19 new tests for ReDoS, matchBase, array operators)
  - Modified: `apps/api/src/modules/rules/rule-validator.service.test.ts` (added 7 glob validation tests)
  - Modified: `packages/shared/src/validation/rule-schema.test.ts` (added 5 condition schema glob tests)
  - Modified: `packages/shared/src/validation/policy-schema.test.ts` (added 4 policy condition schema glob tests)
  - Created: `apps/web/src/lib/glob-utils.test.ts` (11 tests)

### Test Results
- Shared package: 330/330 passed (39 new tests added)
- API condition.service: 46/46 passed (19 new tests)
- API rule-validator: 21/21 passed (7 new tests)
- Web glob-utils: 11/11 passed (all new)
- All existing tests continue to pass — zero regressions

### Decisions Made
- Fixed picomatch Matcher type incompatibility in glob-utils.ts by wrapping with `(v: string) => matcher(v)` instead of passing Matcher directly to .filter()
- Pre-existing type error in policy-webhook.service.ts (responseRetryAfter) confirmed unrelated to our changes

### Issues Encountered
- picomatch's `Matcher` type has extra parameters that conflict with Array.filter's predicate type → wrapped with simple arrow function
- API had 1 pre-existing type error unrelated to this work

### Next Steps
- Ready for commit when user approves
- Migration audit script can be run against production DB pre-deploy
- Manual UI verification pending (dev server test)
