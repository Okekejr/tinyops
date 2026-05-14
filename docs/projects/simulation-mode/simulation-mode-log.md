# Simulation Mode Implementation Log

## Session: 2026-04-26

### Phase 1: Explainability + Shadow Mode Foundation -- COMPLETE
- Schema: rules.mode, rules.shadowSuccessCount, executions.mode, executions.conditionData
- Migration 0002 with backfill
- Both execution paths (ExecutorService + worker-main.ts) have shadow gates
- All enabled references migrated to mode (dual-write for Step A)
- New POST /api/rules/:id/state endpoint
- Enhanced test endpoint with conditionDetail/actionDetail
- Badge shadow variant, RuleStateControl component
- Rule detail/list pages updated for mode

### Phase 2: Shadow Dashboard + Confidence Meter -- COMPLETE

**Backend:**
- Section 1: Added shadowEvaluationCount to rules schema + migration 0003
- Updated ExecutorService: increments shadowEvaluationCount on every shadow execution (both condition-pass and condition-skip)
- Updated worker-main.ts: same shadow evaluation counting
- Updated RulesService.setMode(): resets both counters on shadow entry
- Section 2: GET /api/rules/:id/confidence endpoint (plan-tier thresholds: free=10, pro=5, team=3)
- Section 3: ExecutionsService.getShadowStats() query
- Section 4: GET /api/rules/:id/shadow-log endpoint
- Added ExecutionsModule import to RulesModule for DI

**Frontend:**
- Section 5: ConfidenceMeter component (80px gauge, purple stroke, pulsing track at zero, stalled nudge, ARIA progressbar, Go Live button)
- Section 6: SimulationSummary panel (responsive 4-col stat grid + confidence meter)
- Section 7: Rule detail page integration (confidence fetch with 30s auto-refresh, fade-in)
- Section 8: Shadow execution styling in logs (Eye icon, purple badge, border accent, "Would have executed" detail)
- Section 9: ShadowEmptyState component (pulsing Eye icon, quota note)
- Section 10: Shadow discovery banner (new rules with runCount=0, dismissible via localStorage)
- API client: getRuleConfidence and getShadowLog methods

### Verification
- `pnpm build` passes (4/4 tasks, 0 errors)

### Files Created
- `packages/db/src/migrations/0003_whole_timeslip.sql`
- `apps/web/src/components/rules/confidence-meter.tsx`
- `apps/web/src/components/rules/simulation-summary.tsx`
- `apps/web/src/components/rules/shadow-empty-state.tsx`

### Files Modified
- `packages/db/src/schema/rules.ts` -- shadowEvaluationCount
- `apps/api/src/modules/engine/executor.service.ts` -- eval counter increments
- `apps/api/src/worker-main.ts` -- eval counter increments
- `apps/api/src/modules/rules/rules.service.ts` -- reset eval count
- `apps/api/src/modules/rules/rules.controller.ts` -- confidence + shadow-log endpoints
- `apps/api/src/modules/rules/rules.module.ts` -- ExecutionsModule import
- `apps/api/src/modules/executions/executions.service.ts` -- getShadowStats
- `apps/web/src/lib/api-client.ts` -- getRuleConfidence, getShadowLog
- `apps/web/src/app/(dashboard)/rules/[id]/page.tsx` -- shadow panel, confidence, banner, execution styling

### Next Steps
- Commit Phases 1+2 (waiting for user go-ahead)
- Phase 3: Historical replay (future, deferred)
