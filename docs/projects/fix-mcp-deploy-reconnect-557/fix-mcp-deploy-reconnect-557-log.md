# Fix MCP Deploy Reconnect (#557) Implementation Log

## Session: 2026-05-19

### Work Starting
- Implementing 5-phase plan for issue #557
- Branch: fix/issue-557
- Implementation order adjusted: Phase 5 step 4 first (ConditionService), then Phases 1-5

### Decisions Made
- Building `evaluateWithDetails()` and `compareWithDetails()` first since Phase 2 depends on them
- Will use the exact billing.service.ts pattern for disconnect mode grouping

### Work Completed
- Phase 5 step 4: Added `evaluateWithDetails()` and `compareWithDetails()` to ConditionService (non-breaking)
- Phase 5 step 4: Extended `ConditionResult` interface with `matchedItems?: string[]` in shared package
- Phase 1: Disconnect now saves `previousMode` using select-then-group pattern (matches billing.service.ts)
- Phase 1: Reconnect now restores rules to original mode via `isNotNull(rules.previousMode)` filter
- Phase 1: Added AuditWriterService injection + audit event on reconnect
- Phase 1: Added `userId` param to `connect()` (passed from controller as `req.user.userId`)
- Phase 1: Added `isReconnect: true` to reconnect response
- Phase 1: Updated disconnect modal copy to explain auto-restoration
- Phase 2: Imported EngineModule into McpModule
- Phase 2: Injected ConditionService into McpService
- Phase 2: Replaced `evaluateCondition` call with `conditionService.evaluateWithDetails()`
- Phase 2: Added `conditionDetail` with `matchedItems` to test result response
- Phase 2: Deleted private `evaluateCondition` method
- Phase 3: Injected Redis into DeployHealthCheckProcessor
- Phase 3: Added `writeHealthResult()` method writing to Redis after healthy/unhealthy results
- Phase 3: Added 24h TTL, `.catch()` with error-level logging
- Phase 3: Added 10-minute staleness guard in `getHealthCheckStatus()`
- Phase 4: Removed BudgetBar, replaced with alert count + severity dot + threshold context
- Phase 4: Added 0-alert success state, "View triggered alerts" link, removed `percentUsed`
- Phase 5 step 1: Added reconnect toast in ConnectionWizard with mode counts (enforcing/monitoring)
- Phase 5 step 5 (disconnect copy): Updated modal text

### Verification
- TypeScript: apps/api ✓ (0 errors), apps/web ✓ (0 errors)
- ESLint: 0 errors across all modified files (pre-existing warnings in other files only)

### Files Modified
- `packages/shared/src/types/execution.ts` — added matchedItems to ConditionResult
- `apps/api/src/modules/engine/condition.service.ts` — evaluateWithDetails + compareWithDetails
- `apps/api/src/modules/integrations/integrations.service.ts` — mode preservation on disconnect/reconnect
- `apps/api/src/modules/integrations/integrations.controller.ts` — pass userId to connect()
- `apps/api/src/modules/mcp/mcp.module.ts` — import EngineModule
- `apps/api/src/modules/mcp/mcp.service.ts` — delegate to ConditionService, delete evaluateCondition
- `apps/api/src/modules/deploy-safety/deploy-health-check.processor.ts` — Redis write
- `apps/api/src/modules/deploy-safety/deploy-safety.service.ts` — staleness guard
- `apps/web/src/app/(dashboard)/dashboard/cost-guard/page.tsx` — correct unit display
- `apps/web/src/app/(dashboard)/integrations/page.tsx` — disconnect modal copy
- `apps/web/src/components/integrations/connection-wizard.tsx` — reconnect toast

### Next Steps
- Phase 5 steps 2-3 (health check freshness timestamp + matched items display) are frontend UX polish
- These require reading the deploy-safety and rules page components which are large
- Changelog entry to be generated
