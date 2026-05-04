# Org Scan TTL Fix (#254) Implementation Log

## Session: 2026-05-04

### Work Completed
- Phase 1: Backend TTL fix + heartbeat + phase-aware fallback
  - 1a: Increased scan state TTL 120s → 300s
  - 1b: Increased result cache TTL 300s → 600s, updated all 3 `expiresAt` calculations
  - 1c: Updated RedisStateStore TTL invariant comment
  - 1d: Added unconditional heartbeat in discovery loop
  - 1e: Added forced progress flush before analyzing phase
  - 1f: Changed `inProgress` from `Set<string>` to `Map<string, {phase, progress}>`, added `updateScanState()` helper
  - 1g: Added `inProgress` Map fallback in `getScanState()` with phase-aware response
- Phase 2: Frontend resilience — snapshot + escalation + hard timeout
  - 2a: Added `orgId` and `resuming` props to `OrgScanReveal`
  - 2b: Save/restore org scan snapshots during polling, guarded on `orgId`
  - 2c: Made snapshot freshness configurable per type (prScan: 150s, orgScan: 360s)
  - 2d: Added 3-strike `not_found` escalation, snapshot recovery, 5-min hard timeout
  - 2e: Reset reconnecting state in visibilitychange handler
  - 2f: Added return-path recovery in onboarding-scan-flow (session-dependent effect)
- Phase 3: Frontend UX improvements — banners + messaging + motion
  - 3a: Single-slot priority-based banner system
  - 3b: Phase-aware navigate-away banner with 30s delay
  - 3c: Motion-polished reconnecting banner with actionable guidance
  - 3d: Adaptive stall threshold (30s for >30 repos), plain-language messaging
  - 3e: `getProgressMessage()` helper, time estimate hidden during slow/reconnecting
  - 3f: Constellation breathing animation during reconnecting (respects reduced motion)
- Phase 4: Test updates + new coverage
  - 4a: Updated existing TTL test to validate 600s result cache
  - 4b: Added TTL boundary test (300s state expires, 600s cache expires)
  - 4c: Added inProgress fallback test with phase awareness
  - 4d: Added heartbeat verification test (scan >120s completes with 300s TTL)
  - 4e: Added concurrent scan guard test for Map

### Files Modified
- `apps/api/src/modules/integrations/org-scan.service.ts` — TTLs, heartbeats, inProgress Map, updateScanState helper
- `apps/api/src/common/redis-state-store.ts` — Updated TTL invariant comment
- `apps/api/src/modules/integrations/org-scan.service.test.ts` — Updated + 4 new tests (20 total)
- `apps/web/src/components/onboarding/org-scan-reveal.tsx` — Snapshot persistence, escalation, banners, motion
- `apps/web/src/components/onboarding/onboarding-scan-flow.tsx` — Return-path recovery, pass orgId/resuming
- `apps/web/src/components/onboarding/repo-constellation.tsx` — Reconnecting breathing animation
- `apps/web/src/lib/scan-snapshot.ts` — Per-type freshness, startTime field

### Verification
- API typecheck: ✅ passes
- Web typecheck: ✅ passes
- API tests: ✅ 20/20 pass

### Decisions Made
- Defined `ActiveScanPhase` locally in org-scan.service.ts rather than exporting from shared types (internal implementation detail)
- Used `as ActiveScanPhase` cast in `updateScanState` since the method accepts `OrgScanState` which uses the full `ScanPhase` union, but the Map only stores active phases
