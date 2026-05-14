# Silent Error Feedback Implementation Log

## Session: 2026-05-13

### Work Completed
- Phase 1: Created GhostData component and useSilentFetch hook (new primitives)
  - Created: `apps/web/src/components/ui/ghost-data.tsx`
  - Created: `apps/web/src/hooks/use-silent-fetch.ts`
- Phase 2: Wired InlineError into billing usage check, notification digest, and schedules staleness
  - Modified: `apps/web/src/components/settings/billing-tab.tsx` — added usageCheckError/usageRetrying states, InlineError compact with toast.success
  - Modified: `apps/web/src/app/(dashboard)/notifications/page.tsx` — added InlineError outside exclusive branches, removed old duplicate in empty state
  - Modified: `apps/web/src/app/(dashboard)/schedules/page.tsx` — added StaleDataBanner with lastStateRefreshAt, forceStaleCheck timer, retry with showErrorToast + toast.success
- Phase 3: Added GhostData for rule names in dashboard and team members in approvals
  - Modified: `apps/web/src/app/(dashboard)/dashboard/page.tsx` — added ruleNamesError state, pass retry returning Map to RecentActivity
  - Modified: `apps/web/src/components/dashboard/recent-activity.tsx` — updated interface, added GhostData for rule name fallback + InlineError banner
  - Modified: `apps/web/src/app/(dashboard)/approvals/page.tsx` — added membersError/membersRetrying/retryMembers, Tier 1 InlineError for pending, GhostData for history
- Phase 4: Added sidebar org profile retry with auto-retry on navigation
  - Modified: `apps/web/src/components/dashboard/sidebar.tsx` — added orgLoadFailed, fetchOrgProfile callback, auto-retry on nav, text-based retry button
- Phase 5: Replaced manual fetch with useSilentFetch in marketing components
  - Modified: `apps/web/src/components/marketing/changelog-pill.tsx` — replaced useEffect with useSilentFetch
  - Modified: `apps/web/src/components/marketing/landing-updates.tsx` — replaced useEffect with useSilentFetch (status-aware, retryDelay: 1500)
- Phase 6: Build verification passed — all imports correct, no TypeScript errors

### Commits
- None yet (user requested no commits)

### Decisions Made
- Kept existing retry patterns in schedules (InlineError with setStateError(true)) and added StaleDataBanner alongside for staleness awareness
- Used `useCallback` for fetchOrgProfile in sidebar to avoid re-render loops with useEffect dependency
- Wrapped sidebar avatar + retry button in a flex-col div to maintain layout when retry shows
- Removed old inline retry text in notifications empty state to avoid duplicate error UI (new InlineError covers all states)

### Issues Encountered
- None — plan was comprehensive and matched the codebase state

### Next Steps
- Run reviews (senior, consumer, audit)
- Manual QA verification
- Commit when user approves
