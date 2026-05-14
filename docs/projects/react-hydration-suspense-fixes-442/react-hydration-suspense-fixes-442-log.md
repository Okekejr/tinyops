# React Hydration & Suspense Fixes Implementation Log

## Session: 2026-05-13

### Work Completed
- Phase 1: Stabilized ExpiryCountdown timer with onExpire ref, recursive setTimeout, adaptive ticking, visibility change handler, and seconds display in final minute
- Phase 2: Replaced hardcoded SVG gradient ID with `useId()` in HealthSparkline, added `useReducedMotion()` for animation control
- Phase 3: Removed `window.innerWidth` hydration mismatch in CoverageRibbon (CSS-first `min-w-[44px] md:min-w-[8px]`) and GapEventCard (server-safe default + `useLayoutEffect` for mobile collapse)
- Phase 4: Added `<Suspense fallback={null}>` wrappers to RuleDetailPage and ApprovalsPage for `useSearchParams()` deopt prevention
- Phase 5: Fixed AnimatePresence exit bypass in TeamInvitePrompt and UpgradeBanner — moved conditional inside, added design system timing tokens and asymmetric exit
- Phase 6: Moved module-level `prefersReducedMotion` into RepoSwitcher component using `useReducedMotion()` hook + `useMemo` for transition

### Files Modified
- `apps/web/src/app/transfer-undo/expiry-countdown.tsx` — full rewrite
- `apps/web/src/components/pr-health/health-sparkline.tsx` — full rewrite
- `apps/web/src/components/policies/coverage-ribbon.tsx` — removed window.innerWidth, added CSS classes
- `apps/web/src/components/policies/gap-event-card.tsx` — server-safe useState + useLayoutEffect
- `apps/web/src/app/(dashboard)/rules/[id]/page.tsx` — Suspense wrapper
- `apps/web/src/app/(dashboard)/approvals/page.tsx` — Suspense wrapper
- `apps/web/src/components/pr-health/team-invite-prompt.tsx` — full rewrite
- `apps/web/src/components/pr-health/upgrade-banner.tsx` — full rewrite
- `apps/web/src/components/pr-health/repo-switcher.tsx` — moved prefersReducedMotion to hook

### Verification
- TypeScript compiles with zero errors in all modified files
- Pre-existing errors in unrelated files (operations-health-panel, condition-result-row, etc.) are unchanged

### Decisions Made
- Used `fallback={null}` for Suspense boundaries because both pages have internal loading states
- Used recursive setTimeout instead of setInterval for adaptive tick frequency in ExpiryCountdown
- Used useLayoutEffect (not useEffect) in GapEventCard to prevent visible flash on mobile
- Used design system `timing.enter`/`timing.exit` tokens for AnimatePresence components
- Asymmetric exit direction (y: -4 upward) matching `presets.fadeIn` pattern

### Next Steps
- Changelog entry needed
- Ready for commit when user requests
