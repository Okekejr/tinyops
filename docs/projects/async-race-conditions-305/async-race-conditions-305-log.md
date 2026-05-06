# Async Race Conditions #305 Implementation Log

## Session: 2026-05-05

### Work Completed
- Phase 1: Added SLOT_TIMEOUT (15s), HARD_SCAN_TIMEOUT (90s), ZOMBIE_CLEANUP_MS (180s) to org-scan.service.ts
- Phase 1: Added scanStartTimes Map, cancelledScans Set, cleanup interval with proper onModuleDestroy
- Phase 1: Zombie detection in getScanState() with immediate cleanup
- Phase 1: cancelScan() method with force-cancel for zombie scans
- Phase 1: Secondary cancellation check after slot acquisition
- Phase 2: Added suppressionKey to reconnected notification (integration-restored:...)
- Phase 2: Fixed all log.warn → log.error in fire-and-forget catches (integrations.service.ts, rules.service.ts, scheduler-retry.processor.ts)
- Phase 3: setMode() now returns { ...updated, warnings } with SCHEDULER_DEGRADED on failure
- Phase 3: update() now returns { ...updated, warnings } with same pattern
- Phase 3: All three controller endpoints (setState, toggle, update) destructure and forward warnings
- Phase 4: API client types updated for warnings in setRuleMode, toggleRule, updateRule responses
- Phase 4: Added cancelOrgScan() to API client
- Phase 4: applyModeChange shows warning toast on scheduler failure, success toast on happy path
- Phase 4: Rules list page shows "Schedule paused" and "Registering" badges
- Phase 4: RuleRow interface updated with schedulerStatus field
- Phase 4: Cancel scan endpoint added to integrations controller
- Phase 4: use-pr-scan-polling hook updated with cancelling state and backend cancel call
- Phase 5: auditBrokenRules() method added with ne import
- Phase 5: onModuleInit/onModuleDestroy with timer cleanup

### Files Modified
- `apps/api/src/modules/integrations/org-scan.service.ts` — Phase 1 + 4 (scan hardening, cancel)
- `apps/api/src/modules/integrations/integrations.service.ts` — Phase 2 (suppression key, log levels)
- `apps/api/src/modules/integrations/integrations.controller.ts` — Phase 4 (cancel endpoint)
- `apps/api/src/modules/rules/rules.service.ts` — Phase 3 + 5 (warnings, audit)
- `apps/api/src/modules/rules/rules.controller.ts` — Phase 3 (warnings in responses)
- `apps/api/src/modules/rules/scheduler-retry.processor.ts` — Phase 2 (log level fix)
- `apps/web/src/lib/api-client.ts` — Phase 4 (types, cancelOrgScan)
- `apps/web/src/app/(dashboard)/rules/[id]/page.tsx` — Phase 4 (warning toast)
- `apps/web/src/app/(dashboard)/rules/page.tsx` — Phase 4 (scheduler status badges)
- `apps/web/src/hooks/use-pr-scan-polling.ts` — Phase 4 (cancelling state)

### Verification
- Backend TypeScript: CLEAN (no errors in our files)
- Frontend TypeScript: CLEAN (no new errors from our changes)
- All pre-existing errors are unrelated (auth module, billing, schedules)

### Decisions Made
- Used the existing suppression service (SET NX) instead of a custom Redis lock — redundant complexity
- Kept DB-first ordering in setMode/update with saga/compensation pattern (warnings + retry + notification)
- Used Badge components for list page indicators (not bare icons) for mobile accessibility
- Cancel flow continues polling (doesn't immediately stop) — waits for backend to confirm

### Next Steps
- No more implementation needed — all 5 phases complete
- Ready for user review and commit
