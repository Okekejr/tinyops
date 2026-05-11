# Issue #368 Query Performance Implementation Log

## Session: 2026-05-11

### Starting Point
- Plan fully reviewed and approved through 2 review loops + audit
- Branch: feature/issue-365
- All phases implemented in a single PR

### Work Completed

**Phase 1: Security — Strip Leaked Secrets from API Responses**
- `team.service.ts`: All invitation queries use explicit column projections (tokens stripped from listInvitations)
- `session.service.ts`: Stripped IP from `listActive`, added admin-only `getSessionWithIp`
- `notifications.service.ts`: Excluded emailSentAt/emailMessageId from client responses
- `organizations.service.ts`: Added `ORG_SAFE_COLUMNS` (excludes policyWebhookSecret, stripeCustomerId), added `findByIdFull` for internal callers

**Phase 2: Bounded Caches**
- `executor.service.ts`: `orgPlanCache` bounded to MAX_CACHE_SIZE=1000 with Map insertion-order eviction
- `role-freshness.guard.ts`: `membershipCache` bounded to MAX_MEMBERSHIP_CACHE_SIZE=5000

**Phase 3: Digest Processor Limits**
- `digest.processor.ts`: Member batching (cursor-based, MEMBER_BATCH_SIZE=200), notification limit (MAX_DIGEST_NOTIFICATIONS=200) with count for overflow
- `recipient-resolver.ts`: `.limit(100)` on getAdmins

**Phase 4: Server-Side Pagination for Team**
- `team.service.ts`: `listMembers` rewritten with pagination, search, role filter, CASE ordering
- `team.controller.ts`: Query params + paginationSchema validation, new `/members/stats` endpoint
- `team.service.ts`: Added `getMemberStats` method

**Phase 5: Parallel Org Stats**
- `organizations.service.ts`: `getOrgStats` parallelized with `Promise.allSettled` (5 sequential COUNTs → parallel)
- `security-alert.service.ts`: Parallel email sends with per-email `.catch()`

**Phase 6: Execution Limits**
- `executions.service.ts`: `findByRule` capped at `Math.min(limit, 100)`
- `executions.service.ts`: `complete()` merged two queries into single UPDATE with CASE WHEN

**Phase 7: Column Projections**
- `billing.service.ts`: `ORG_BILLING_COLUMNS` constant applied to all 7 org queries
- `payment-failure.processor.ts`: Explicit column projection for org
- `integrations.service.ts`: Replaced SELECT * with COUNT query
- `deletion-purge.processor.ts`: Explicit projections for org + user (only IDs + needed fields)
- `export.service.ts`: Added `previewCountCache` with 60s TTL, 200 max, batch eviction

**Phase 8: Notification Column Projection**
- `notifications.service.ts`: Client response excludes internal-only fields

**Phase 9: Remaining Query Bounds**
- `policies.service.ts`: `.limit(1000)` on coverageRows
- `enforcement-gap.service.ts`: `.limit(1000)` on deliveries + retroChecks
- `rules.service.ts`: `select({ id })` + `.limit(200)` on activatePack; `select({ id, triggerType, triggerConfig })` + `.limit(200)` on deactivatePack
- `freeze-window.service.ts`: Column projection + `.limit(100)` on active windows; COUNT query for row counting
- `security-alert.service.ts`: `.limit(200)` on members query

**Phase 10: Worker Optimization**
- `log-retention.worker.ts`: Complete rewrite — cursor-based org iteration + subquery batch DELETE pattern

**Phase 11: Frontend Pagination Wiring**
- `team/page.tsx`: Server-side pagination, useDebouncedValue, stale-while-loading, Pagination component
- `logs/page.tsx`: Page state, pagination wiring, conditional poll interval, "new activity" banner
- `notification-center.tsx`: Limit reduced from 60 → 20
- `evaluation-history.tsx`: hasMore/loadingMore state, cursor-based "Load older" button
- `alert-history.tsx`: MAX_VISIBLE=10 cap + "View all" link to /logs?status=failure
- `member-filter.tsx`: Added isSearching prop, Loader2 spinner, desktop auto-focus guard
- Created `hooks/use-debounced-value.ts`
- `api-client.ts`: Updated getTeamMembers (paginated response), added getTeamStats, updated getRuleEvaluations (3rd arg: before cursor)
- Fixed callers in approvals/page.tsx, audit-log/page.tsx, rules/page.tsx to use `.data` from paginated response

**Phase 12: Export Preview Caching**
- Backend cache from Phase 7 handles this (previewCountCache in export.service.ts)
- No frontend changes needed — existing skeleton states work with faster backend responses

### Decisions Made
- `freeze-window.service.ts`: Removed `timezone` from column projection (column doesn't exist on schema)
- `billing.service.ts`: Added `deletionStatus` to ORG_BILLING_COLUMNS (needed downstream in subscription cancellation)
- `deletion-purge.processor.ts`: Added `email` and `deletionRequestedAt` to user projection (needed for purge confirmation emails)
- Used Map insertion-order eviction (O(1)) rather than LRU libraries for bounded caches

### Issues Encountered
- `team.service.ts` existingUser projection missing `name` → needed for audit logging → added
- `freeze-window.service.ts` tried to select non-existent `timezone` column → removed
- `billing.service.ts` missing `deletionStatus` in projection → added
- `deletion-purge.processor.ts` projection too narrow for email-sending logic → expanded
- Callers of `getTeamMembers` in approvals, audit-log, and rules pages still expected plain array → updated to use `.data`

### TypeScript Status
- Backend: All new code compiles clean (only pre-existing TS2305 errors from unmerged branches)
- Frontend: All new code compiles clean (same pre-existing TS2305/TS2307 exclusions)

### Next Steps
- Ready for commit when user instructs
- All 12 phases complete, no remaining work
