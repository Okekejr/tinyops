# PR Health Async Progress Implementation Log

## Session: 2026-04-29

### Work Completed — All 7 Phases DONE

**Phase 1: Shared Types**
- Created: `packages/shared/src/types/pr-health.ts` — Finding, ScanResult, SwitchPhase, PrScanPhase, all *StatusResponse types
- Modified: `packages/shared/src/index.ts` — added pr-health export
- Modified: backend service + digest + slack + test — imports from shared
- Modified: `apps/web/src/lib/pr-health.ts` — re-exports from shared
- Modified: onboarding page — `score ?? 0` for null-safe score

**Phase 2: Backend Async Switch-Repo**
- `startSwitch()` — fire-and-forget, deduplication, cooldown enforcement
- `executeSwitch()` — private, phase updates (validating → deactivating → activating → scanning → complete/failed)
- `getSwitchState()` / `getCooldownState()` — poll + cooldown getters
- Removed silent `{ score: 100 }` fabrication → `score: null` with `partial: true`
- TTL cleanup with running-state guard + tracked timers
- Cooldown deleted on failure

**Phase 3: Backend Async Scan**
- `startScan()` — fire-and-forget with progress callback
- `executeScan()` — private core with `onProgress` callback, 90s timeout, partial tracking
- `scanRepository()` — public wrapper routing through `startScan()` (dedup-safe)
- `getScanState()` — poll getter
- `upsertFindings` preserved in all paths

**Phase 4: Frontend API Client**
- 5 new typed methods: `startPrSwitch`, `getPrSwitchStatus`, `getPrSwitchCooldown`, `startPrScan`, `getPrScanStatus`
- Old `switchRepo` + `scanRepository` removed, all 4 callers migrated

**Phase 5: Frontend Switch-Repo Rebuild**
- `repo-switch-confirm.tsx` — full rebuild: fire-and-poll, server-driven phases, real progress, cancel/close/continue, stall detection, adaptive timeout, accessibility
- `repo-switcher.tsx` — cooldown check + countdown, resume-on-return, escape key un-trapped

**Phase 6: Frontend Scan Component Rebuild**
- Created: `apps/web/src/hooks/use-pr-scan-polling.ts` — shared polling hook
- `pack-scan-reveal.tsx` — full rebuild: async for pr-health, legacy sync for other packs, real progress, "Continue in background", stall/timeout, scan purpose microcopy
- `scan-reveal.tsx` — full rebuild: uses shared hook, real progress, partial results
- `page.tsx` — `handleRefresh()` migrated to fire-and-poll with max retries, scan-in-progress banner

**Phase 7: Accessibility & Polish**
- All built into Phases 5-6: `role="progressbar"` + `aria-valuetext`, `aria-live`, `role="alert"`, `useReducedMotion`, springs 300/22, consistent error cards

### Type-Check Results
- `@tinyops/shared`: PASS (0 errors)
- `@tinyops/api`: PASS (0 errors)
- `@tinyops/web`: PASS (0 errors)

### Files Changed (17 total)
- Created: `packages/shared/src/types/pr-health.ts`
- Created: `apps/web/src/hooks/use-pr-scan-polling.ts`
- Modified: `packages/shared/src/index.ts`
- Modified: `apps/api/src/modules/pr-health/pr-health.service.ts` (major rewrite)
- Modified: `apps/api/src/modules/pr-health/pr-health.controller.ts` (new endpoints + Zod)
- Modified: `apps/api/src/modules/pr-health/pr-health-digest.service.ts`
- Modified: `apps/api/src/modules/pr-health/pr-health-slack.service.ts`
- Modified: `apps/api/src/modules/pr-health/pr-health.service.test.ts`
- Modified: `apps/web/src/lib/api-client.ts`
- Modified: `apps/web/src/lib/pr-health.ts`
- Modified: `apps/web/src/components/pr-health/repo-switch-confirm.tsx` (full rebuild)
- Modified: `apps/web/src/components/pr-health/repo-switcher.tsx` (cooldown + resume)
- Modified: `apps/web/src/components/pr-health/scan-reveal.tsx` (full rebuild)
- Modified: `apps/web/src/components/onboarding/pack-scan-reveal.tsx` (full rebuild)
- Modified: `apps/web/src/app/(dashboard)/dashboard/pr-health/page.tsx` (async refresh + banner)
- Modified: `apps/web/src/app/(dashboard)/pr-health/onboarding/page.tsx` (score null-safe)
- Modified: `docs/projects/pr-health-async-progress/implementation-plan.md` (checkboxes)

### Commits
- (awaiting user instruction to commit)

### Key Verifications Completed
- No remaining `apiClient.scanRepository()` or `apiClient.switchRepo()` calls
- No synthetic `setProgress(p + 2)` intervals
- No cycling `setStatusIdx` timers
- `score: 100` only on 0-PR empty result (correct behavior), never on error
- All progress bars have `aria-valuetext` with phase context
- All error states use `role="alert"`
- `useReducedMotion()` in all rebuilt components
