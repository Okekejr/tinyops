# Error Recovery & Connection Indicator Implementation Log

## Session: 2026-04-29

### Work Completed

**Phase 1: Enhance `usePoll` + Upgrade StaleDataBanner**
- Modified: `apps/web/src/hooks/use-poll.ts` — Added `lastSuccessAt` state tracking
- Modified: `apps/web/src/components/ui/stale-indicator.tsx` — Complete rewrite to `StaleDataBanner` with context, data age, retry, silent recovery, a11y

**Phase 2: Migrate Dashboard & Logs + Wire StaleDataBanner**
- Modified: `apps/web/src/app/(dashboard)/dashboard/page.tsx` — Migrated from manual setInterval to usePoll, added StaleDataBanner
- Modified: `apps/web/src/app/(dashboard)/logs/page.tsx` — Migrated from manual setInterval to usePoll, added StaleDataBanner, added filter-change re-fetch effect
- Modified: `apps/web/src/app/(dashboard)/approvals/page.tsx` — Destructured isStale/lastSuccessAt, added StaleDataBanner
- Modified: `apps/web/src/contexts/billing-status-context.tsx` — Exposed isStale through context

**Phase 3: Error Recovery Toast Actions**
- Modified: `apps/web/src/lib/format-error.ts` — Added `formatError()` returning structured object, improved error copy
- Created: `apps/web/src/lib/error-toast.ts` — New `showErrorToast()` with action mapping, Sonner id dedup, left accent
- Migrated 17 files from `toast.error(formatErrorForUser(e))` to `showErrorToast(e)`

**Phase 4: Integration verification**
- TypeScript compilation: zero new errors (pre-existing only)
- Lint: zero errors on all new/modified core files

### Decisions Made
- Used completion-based retry debounce (await onRetry) instead of 5s timeout — more accurate feedback
- Silent recovery (no green "Connected" state) — matches Linear/Stripe dev-tool genre
- Migrated ALL toast.error(formatErrorForUser()) call sites (17 files), not just the 13 listed in the plan — consistent pattern everywhere
- Kept "Auto-refreshes every 30s" text on Logs page — useful during normal operation

### Issues Encountered
- None — implementation matched the plan closely

### Next Steps
- Ready for user review and testing
- No commits made (per user instruction to never commit without explicit request)
