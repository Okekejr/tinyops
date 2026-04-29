# Org Scan Async Progress Implementation Log

## Session: 2026-04-28

### Work Completed

- **Phase 1 (Shared Types)**: Added `ScanPhase` and `ScanStatusResponse` types to `@tinyops/shared`
  - Modified: `packages/shared/src/types/org-scan.ts`
  - Barrel export auto-available via existing `index.ts:19`

- **Phase 2 (Backend)**: Refactored `OrgScanService` to fire-and-forget pattern
  - Modified: `apps/api/src/modules/integrations/org-scan.service.ts`
    - Replaced `progressMap` with `scanStateMap` (full lifecycle tracking)
    - Replaced `inProgress: Map<Promise>` with `inProgress: Set<string>`
    - Renamed `scanOrg()` → `startScan()` (returns immediately)
    - Renamed `getProgress()` → `getScanState()` (returns `ScanStatusResponse`)
    - Added phase transitions: connecting → discovering → scanning → analyzing → complete/failed
    - Added `recentRepos` rolling buffer (max 20)
    - 60s TTL cleanup instead of immediate delete
  - Modified: `apps/api/src/modules/integrations/integrations.controller.ts`
    - Updated to call `startScan` and `getScanState`

- **Phase 3 (Frontend)**: Complete rewrite of scan flow
  - Modified: `apps/web/src/lib/api-client.ts`
    - `scanOrg` → `startScan`, `getScanProgress` → `pollScanState`
    - Added `ScanStatusResponse` import
  - Modified: `apps/web/src/components/onboarding/org-scan-reveal.tsx`
    - Removed blocking `await scanOrg()` call
    - Removed timer-based `STATUS_MESSAGES` rotation
    - Added poll-only flow with phase-derived messages
    - Progress capped at 90% with analyzing-phase opacity pulse
    - Phase strip (Connect / Discover / Scan / Analyze) with gap-3 spacing
    - Zero-findings "All clear" acknowledgment (2s before advancing)
    - Inline error state for mid-scan failures (preserves progress context)
    - Stall detection (15s, scanning phase only) with Dismiss/Retry
    - "Continue without scanning" after 8s (replaces bare "Cancel")
    - Page refresh recovery (polls existing state before starting new scan)
    - Constellation uses real repo names from `recentRepos`
    - Accessibility: `aria-current="step"`, `aria-live="polite"`, `aria-hidden` on constellation
  - Created: `apps/web/src/components/onboarding/scan-message.ts`
    - Extracted `getScanMessage()` for testability

- **Phase 4 (Tests)**: 24 tests, all passing
  - Created: `apps/api/src/modules/integrations/org-scan.service.test.ts` (16 tests)
  - Created: `apps/web/src/components/onboarding/org-scan-reveal.test.ts` (8 tests)

### Decisions Made
- Extracted `getScanMessage` to separate `scan-message.ts` file because the component imports path-aliased dependencies (`@/components/ui/button`) that don't resolve in Vitest without the full Next.js config
- Changed stall "Wait" button to "Dismiss" per Round 2 UX review recommendation
- `PHASE_ORDER` and `PHASE_LABELS` extracted to module scope per Round 2 senior review nit

### Build Verification
- `pnpm --filter @tinyops/shared build` — clean
- `pnpm --filter @tinyops/api build` — clean
- `pnpm --filter @tinyops/web build` — clean
- `pnpm --filter @tinyops/api test -- --run org-scan.service.test` — 16/16 pass
- `pnpm --filter @tinyops/web test -- --run org-scan-reveal.test` — 8/8 pass
- Zero stale references to `apiClient.scanOrg` or `apiClient.getScanProgress`
