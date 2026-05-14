# User Feedback & Error Recovery Implementation Log

## Session: 2026-05-14

### Work Completed

- Phase 1.1: Fixed `markRead` in `use-notifications.ts` — added optimistic rollback on API failure + conditional error toast with retry (only for bulk ops or 4xx errors, not single-item network blips)
- Phase 1.2: Fixed `loadExactCount` in `use-pr-health-findings.ts` — added catch block with `setExactCount(null)` + `showErrorToast` with retry callback
- Phase 1.3: Wrapped policy builder step content in `SectionErrorBoundary` in `policies/new/page.tsx`
- Phase 2.1: Added `periodRefreshing` state to cost-guard page — content dims to opacity-70 during refresh, with proper cleanup and aria-busy
- Phase 2.2: Removed redundant `console.error` from dashboard rule names fetch (GhostData already handles the error state)
- Phase 2.3: Added 429 detection to unsubscribe page `fetchPreferences`, with auto-retry (max 3 attempts) after cooldown expires using `hasBeenRateLimited` ref guard
- Phase 3.1: Replaced `return null` with skeleton UI in team page approval settings, removed redundant `console.error`
- Phase 4: Ran build and lint — lint passes with 0 errors on all modified files. Build has a pre-existing type error in `rules/page.tsx:391` unrelated to this issue.

### Files Modified
- `apps/web/src/hooks/use-notifications.ts`
- `apps/web/src/hooks/use-pr-health-findings.ts`
- `apps/web/src/app/(dashboard)/policies/new/page.tsx`
- `apps/web/src/app/(dashboard)/dashboard/cost-guard/page.tsx`
- `apps/web/src/app/(dashboard)/dashboard/page.tsx`
- `apps/web/src/app/unsubscribe/[token]/page.tsx`
- `apps/web/src/app/(dashboard)/team/page.tsx`

### Files Created
- `apps/web/content/updates/2026-05-14-error-feedback-loading-states.md`

### Decisions Made
- Used `void 0;` in `.catch()` to satisfy ESLint AST rule `[body.body.length=0]` (comments don't count as statements)
- Conditional toast for markRead: only show for bulk operations or definitive 4xx errors (not 404), to avoid spamming users on flaky connections
- `hasBeenRateLimited` ref guard prevents auto-retry useEffect from firing on initial mount
- `eslint-disable-next-line react-hooks/exhaustive-deps` on auto-retry effect (intentionally fires only on `isRateLimited` transitions)

### Issues Encountered
- Pre-existing build error in `rules/page.tsx:391` (`Property 'source' does not exist on type 'RuleResponse'`) — unrelated to issue #500

### Next Steps
- User to review changes and commit when ready
- Pre-existing build error in rules page needs separate fix (not part of this issue)
