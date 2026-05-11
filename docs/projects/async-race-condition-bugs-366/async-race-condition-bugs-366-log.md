# Async Race Condition Bugs #366 Implementation Log

## Session: 2026-05-11

### Work Completed
- Phase 1: Wrapped `restoreDowngradedRules` and `reEnableDowngradeDisabledRules` in `db.transaction()`, added structured logging and notification dispatch with Redis-cached restore results
- Phase 2: Replaced check-then-act upsert in `business-hours.service.ts` with atomic `.onConflictDoUpdate()`
- Phase 3: Added try/catch error boundary to `handleRuleExecutionCompleted`, added delivery log inserts, added `processTestTrigger` method
- Phase 4: Fixed `forceCheckHealth` to preserve previous health state before cache invalidation, added health transition log inserts
- Phase 5: Created `notification-delivery-log` and `integration-health-transitions` DB schemas, generated migration `0045_lowly_turbo.sql`
- Phase 6: Added API endpoints for delivery log, test trigger, and health transitions
- Phase 7: Added rule restoration toast in billing status context
- Phase 8: Added save confirmation with auto-fade in business hours editor
- Phase 9: Added delivery log component, last fired display, and test trigger button in notifications tab
- Phase 10: Added health check result feedback toasts and health transition history component

### Files Created
- `packages/db/src/schema/notification-delivery-log.ts`
- `packages/db/src/schema/integration-health-transitions.ts`
- `packages/db/src/migrations/0045_lowly_turbo.sql`
- `apps/web/src/components/notifications/delivery-log.tsx`
- `apps/web/src/components/integrations/health-transition-history.tsx`

### Files Modified
- `apps/api/src/modules/rules/rules.service.ts` — transaction wrap + logging
- `apps/api/src/modules/rules/rules.controller.ts` — updated return type
- `apps/api/src/modules/billing/billing.service.ts` — transaction wrap + Redis caching + notification
- `apps/api/src/modules/schedules/business-hours.service.ts` — atomic upsert
- `apps/api/src/modules/notifications/notification-trigger.processor.ts` — error boundary + delivery log + test trigger
- `apps/api/src/modules/notifications/notifications.controller.ts` — delivery log + test trigger endpoints
- `apps/api/src/modules/integrations/integrations.service.ts` — forceCheckHealth fix + transition logging
- `apps/api/src/modules/integrations/integrations.controller.ts` — health transitions endpoint
- `packages/db/src/schema/index.ts` — exported new schemas
- `apps/web/src/lib/api-client.ts` — added new API methods + types
- `apps/web/src/contexts/billing-status-context.tsx` — restoration toast
- `apps/web/src/components/schedules/business-hours-editor.tsx` — save confirmation
- `apps/web/src/components/settings/notifications-tab.tsx` — delivery log + last fired + test button
- `apps/web/src/components/integrations/health-detail.tsx` — transition history
- `apps/web/src/app/(dashboard)/integrations/page.tsx` — check now feedback toasts

### Test Fixes
- `apps/api/src/modules/schedules/business-hours.service.test.ts` — added `onConflictDoUpdate` to mock chain, updated expectations for atomic upsert
- `apps/api/src/modules/billing/billing.service.test.ts` — re-initialized mocks in beforeEach after clearAllMocks
- `apps/api/src/modules/billing/billing.service.reconciliation.test.ts` — same mock fix
- `apps/api/src/modules/integrations/integrations.service.test.ts` — added `catch` to proxy, added transition log query results, updated transition test assertions

### Decisions Made
- Used module-level `logger` (not `this.logger`) in rules.service.ts to match existing pattern
- Used `useState`/`useEffect` for frontend data fetching (project doesn't use React Query)
- Used `void Promise.resolve().then(...)` pattern for fire-and-forget notifications (matches existing codebase pattern)
- Added `.catch()` on health transition log inserts (non-critical, shouldn't block health check response)

### Issues Encountered
- `vi.clearAllMocks()` in Vitest clears `mockResolvedValue` implementations → fixed by re-setting mocks in `beforeEach`
- Mock chain proxy had `then` getter but no `catch` getter → added `catch` handler to proxy
- Transition log insert consumed query results not accounted for in test setup → added empty result arrays

### Test Results
- 81 test files passed
- 1599 tests passed
- 0 failures

### Next Steps
- Awaiting user instruction to commit and push
- DB migration needs to be applied to development database before frontend testing
