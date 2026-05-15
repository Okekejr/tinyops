# Async Polling Fixes #498 Implementation Log

## Session: 2026-05-14

### Work Completed
- Phase 1: Data Correctness Fixes
  - Section 1: Bulk action race guard (`policies/page.tsx`) — added `bulkActionInFlightRef`, `mountedRef`, undo with error handling
  - Section 2: Payment recovery (`payment-recovery-panel.tsx`) — replaced `pendingRetryCheck` state with `retryAttemptedRef` + billingStatus effect + 10s timeout
  - Section 3: Activity feed circuit breaker (`use-activity-feed.ts`) — migrated to `usePollingInterval`, added `paused`/`isStale`/`lastSuccessAt`, auto-recovery via `connection-retry` event

- Phase 2: Polling Lifecycle Cleanup
  - Section 1: PR Health timers (`pr-health/page.tsx`) — `recoveryTimerRef`, `switchedRepoTimerRef`, `mountedRef` with cleanup
  - Section 2: Deploy Safety timer (`deploy-safety/settings/page.tsx`) — `clearTimeout` before setting new timer
  - Section 3: Webhook indicator (`webhook-listening-indicator.tsx`) — replaced `setInterval` with chained `setTimeout`, added `tierRef`
  - Section 4: Rules page (`rules/page.tsx`) — `fetchRulesRef` pattern to prevent interval churn
  - Section 5: PR Scan polling (`use-pr-scan-polling.ts`) — `cancelledRef` check in `.then()`, TTL expiry check via `ttlExpiresAtRef`

- Phase 3: Enhanced Shared Hooks
  - Section 1: `usePollingInterval` rewrite — added `lastSuccessAt` option, `fetchingRef` dedup guard, visibility handler for tab-return
  - Section 2: `usePoll` enhancement — added `isFetching` state, event dispatching (`poll-fetch-start`/`poll-fetch-end`), `lastSuccessAt` passthrough

- Phase 4: HeartbeatBar + DataFreshness Components
  - Section 1: Created `heartbeat-bar.tsx` — 2px ambient bar with fetch activity, connection status, gradient, pulse animation
  - Section 2: Added event dispatching to `usePoll`
  - Section 3: Added `heartbeat-pulse` keyframe to tailwind config
  - Section 4: Created `data-freshness.tsx` — per-widget staleness indicator with contextual messaging, accessibility
  - Section 5: Wired HeartbeatBar into dashboard layout

- Phase 5: Integration & Polish
  - Section 1: DataFreshness on PR Health page with `aria-busy`
  - Section 2: DataFreshness on Policies page
  - Section 3: DataFreshness on Activity Feed
  - Section 4: Toast dedup for Deploy Safety
  - Section 5: Stale tab-return (`poll-stale-return` event) with HeartbeatBar hold
  - Section 6: ConnectionBanner spring physics + recovery toast 3.5s

### Decisions Made
- Used `section` (not `div`) for aria-busy container on PR Health to be semantically correct
- DataFreshness placed above policy card grid (not inside) for visibility
- Kept `animate-[heartbeat-pulse_3s_ease-in-out_infinite]` inline reference instead of tailwind class since the animation is only used in one place within a conditional

### Verification
- TypeScript: No new errors (all pre-existing from suggestions/operations-health modules)
- Lint: No new warnings (all pre-existing from profile-tab, transfer-ownership, etc.)

### Next Steps
- Write changelog entry
- Do NOT commit or push without explicit user instruction
