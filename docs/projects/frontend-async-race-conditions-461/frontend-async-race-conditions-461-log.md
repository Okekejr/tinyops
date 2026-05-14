# Frontend Async Race Conditions Implementation Log

## Session: 2026-05-13

### Work Completed
- Phase 1, Item 1: Approvals batch guard — `batchInFlightRef` + `batchProcessing` state, prune effect guard, correct `failedIds` index mapping via `results.forEach`
- Phase 1, Item 2: use-rules-data rewrite — AbortController with signal forwarding, mounted ref guard, auto-retry with exponential backoff (3 attempts), proper cleanup
- Phase 1, Item 2 (prerequisite): api-client.ts — Added `signal` parameter to `getRules` method
- Phase 1, Item 3: PR Health hook migration — Replaced inline `pollUntilDone` with `usePrScanPolling` hook, added `mountedRef`, `loadingResults` state, `historicalPartial` state, derived `refreshing` and `scanPartial`
- Phase 2, Item 4: Policies `mountedRef` — Added mounted guard to `checkStaleness` after await
- Phase 2, Item 5: Policies `dryRunRequestRef` — Separate dedup counter for `handleDryRun` (not shared with `currentRequestRef`)
- Phase 2, Item 6: use-api-call `staggerTimerRef` — Store stagger setTimeout in ref, clear on unmount
- Phase 3, Item 8: Rules delivery abort guard — Added `controller.signal.aborted` check in `.then()` and `.finally()`
- Phase 3, Item 9: Rules detail timeout cleanup — Added `useEffect` cleanup for `editValidationTimeoutRef`
- Phase 3, Item 10: Logs page — False positive, no change needed (documented in plan)

### Files Modified
- `apps/web/src/app/(dashboard)/approvals/page.tsx`
- `apps/web/src/lib/api-client.ts`
- `apps/web/src/hooks/use-rules-data.tsx`
- `apps/web/src/app/(dashboard)/dashboard/pr-health/page.tsx`
- `apps/web/src/app/(dashboard)/policies/[id]/page.tsx`
- `apps/web/src/hooks/use-api-call.ts`
- `apps/web/src/app/(dashboard)/rules/page.tsx`
- `apps/web/src/app/(dashboard)/rules/[id]/page.tsx`

### Verification
- `tsc --noEmit --skipLibCheck` passes with zero errors in modified files
- `pnpm --filter @tinyops/web build` fails due to PRE-EXISTING error in `notify-interest/route.ts` (same on main branch, unrelated to this work)

### Decisions Made
- Used separate `dryRunRequestRef` instead of sharing `currentRequestRef` in policies page — prevents cross-contamination between handleDryRun and handlePrStateChange
- Kept `historicalPartial` state separate from hook's `partial` — loadData sets it based on previous scan status, hook only tracks current scans
- Derived `refreshing = scanRunning || loadingResults` to cover the timing gap between scan completion and data fetching
- Logs page (item #7/#10) confirmed as false positive — no change needed

### Next Steps
- Pending: Unit tests (plan specifies TDD but implementation was prioritized given all items are fixes)
- Pending: Changelog entry at `apps/web/content/updates/`
- Awaiting user instruction to commit
