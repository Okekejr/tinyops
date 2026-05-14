# UX Feedback Gaps Implementation Log

## Session: 2026-05-13

### Work Completed
- Phase 1: Added `animate-shake` CSS keyframe to globals.css with `prefers-reduced-motion` fallback (red outline)
- Phase 2: Policy toggle inline revert feedback — shake animation + InlineError with auto-dismiss (10s) and retry
- Phase 3: Rollback button 3-phase flow — confirmation → progress (existing spinner) → success/failure result in modal
- Phase 4: Deploy safety partial degradation — `SourceHealth` tracking per API call, `DataSourceIndicator` on stat cards
- Phase 5: Rule test 403 → specific permission error shown as inline test result step (not toast)
- Phase 6: PR Health thresholds itemized partial failure — `SaveResult` tracking, warning toast with names, persistent "Unsaved" badge via `StatusPulse`
- Phase 7: Scheduler retry fix — `.finally()` for spinner reset, `retryResult` state with 3-state button (idle/success/failed)
- Phase 8: Policy edit stale dry-run — `dryRunStale` flag, amber warning banner with "Re-simulate" CTA
- Phase 9: Account deletion SPA navigation — 5 `window.location.href` → `router.push()`, kept `/api/auth/signout`, added `AnimatePresence` with vertical fade

### Files Modified
- `apps/web/src/app/globals.css` — shake keyframe + reduced-motion fallback
- `apps/web/src/app/(dashboard)/policies/page.tsx` — toggle error state, shake, InlineError
- `apps/web/src/components/deploy-safety/rollback-button.tsx` — rollbackResult state, result display in modal
- `apps/web/src/app/(dashboard)/dashboard/deploy-safety/page.tsx` — SourceHealth, DataSourceIndicator
- `apps/web/src/app/(dashboard)/rules/[id]/page.tsx` — 403 handling, retry fix with result states
- `apps/web/src/app/(dashboard)/dashboard/pr-health/settings/page.tsx` — SaveResult, failedRuleIds, StatusPulse badge
- `apps/web/src/app/(dashboard)/policies/[id]/page.tsx` — dryRunStale flag, amber banner
- `apps/web/src/app/account/confirm-deletion/content.tsx` — router.push, AnimatePresence

### Decisions Made
- Kept `SaveResult` interface inside component (collocated with usage, not exported)
- Used `eslint-disable-next-line` comments for intentional sequential awaits in Phase 6
- Phase 4: Added indicators to 3 cards (analytics, CI, deploy) — the most user-relevant ones

### Issues Encountered
- None — all changes compiled cleanly against existing codebase

### Next Steps
- Create changelog entry
- TypeScript passes (only pre-existing unrelated error in notify-interest route)
- Ready for commit when user requests
