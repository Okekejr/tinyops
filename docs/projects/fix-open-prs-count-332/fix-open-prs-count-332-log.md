# Fix `repo.open_prs` Count Implementation Log

## Session: 2026-05-08

### Work Completed
- Phase 1: Fixed core bug — replaced `per_page=1` + `data.length` with Search API `total_count`
  - Modified: `apps/api/src/modules/integrations/providers/github.provider.ts`
  - Modified: `apps/api/src/modules/integrations/providers/github.provider.test.ts` (4 new tests)
- Phase 2: Live Value Preview in Condition Editor
  - Created: `apps/api/src/common/guards/preview-check-throttle.guard.ts`
  - Modified: `apps/api/src/modules/integrations/integrations.controller.ts` (added preview-check endpoint)
  - Modified: `apps/api/src/modules/integrations/integrations.module.ts` (registered guard)
  - Modified: `apps/web/src/lib/api-client.ts` (added previewCheck method)
  - Modified: `apps/web/src/components/rule-builder/condition-editor.tsx` (live value badge + helpers)
- Phase 3: Evaluation History
  - Modified: `apps/api/src/modules/executions/executions.service.ts` (added findByRule method)
  - Modified: `apps/api/src/modules/rules/rules.controller.ts` (added GET :id/evaluations endpoint)
  - Modified: `apps/web/src/lib/api-client.ts` (added getRuleEvaluations)
  - Created: `apps/web/src/components/rules/evaluation-history.tsx`
  - Modified: `apps/web/src/app/(dashboard)/rules/[id]/page.tsx` (integrated EvaluationHistory)
- Phase 4: Rule Health Indicators
  - Created: `apps/web/src/components/rules/rule-health-indicator.tsx`
  - Modified: `apps/web/src/app/(dashboard)/rules/[id]/page.tsx` (added RuleHealthIndicator)
- Phase 5: Post-Fix Grace Period
  - Modified: `apps/api/src/modules/engine/executor.service.ts` (StoredRule.createdAt, SuppressionService, grace period logic, outerConditionData/outerActionResult, enriched event payload)
  - Modified: `apps/api/src/common/app-config.ts` (added openPrsFixDeployedAt)
  - Modified: `apps/api/src/modules/notifications/notifications.module.ts` (exported SuppressionService)
- Phase 6: Rich Alert Notifications
  - Modified: `apps/api/src/modules/notifications/notification-trigger.processor.ts` (OnEvent handler, buildRuleNotificationBody, suppression)

### Commits
- (none yet — waiting for user instruction)

### Decisions Made
- Phase 6: Used direct DB query (`getDb().select({name}).from(rules)`) instead of RulesService to avoid circular module dependency (NotificationsModule ← RulesModule)
- Phase 5: Used `as unknown as Record<string, unknown>` for ActionResult cast (TypeScript strict check requires intermediate cast)

### Issues Encountered
- Test for `repo.open_prs` URL encoding: `encodeURIComponent` encodes the repo value but not the `repo:` prefix (it's part of the query string structure, not a parameter value). Fixed assertion.
- TypeScript error on `actionResult as Record<string, unknown>` — ActionResult type has no index signature. Fixed with double cast.

### Verification
- TypeScript: Both `@tinyops/api` and `@tinyops/web` compile with zero errors
- Tests: All 1570 tests pass (81 test files), including 4 new tests for the fixed `repo.open_prs` check
- No regressions in existing test suite

### Next Steps
- Awaiting user instruction to commit
