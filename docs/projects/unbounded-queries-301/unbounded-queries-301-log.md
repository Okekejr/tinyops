# Unbounded Queries #301 Implementation Log

## Session: 2026-05-05

### Starting Point
- Plan approved after 3 review loops + audit
- Branch: `fix/issue-301` (fresh from main)
- No prior implementation work

### Work Completed
- Phase 1: Created migration `0039_unbounded_query_indexes.sql` with 4 indexes
- Phase 1: Updated schema definitions in executions.ts, rules.ts, findings.ts
- Phase 2: analytics.service.ts — lean column select, queryInBatches helper, chunked IN clauses, policies limit, findRuleIdsByRepo limit
- Phase 2: usage-limit.processor.ts — paginated org fetch with ORDER BY + limit/offset
- Phase 2: pr-health-digest.service.ts — paginated rules query, findings limits with overflow COUNT(*), members limit, batched Promise.allSettled emails
- Phase 3: Created db-utils.ts with withQueryTimeout (Promise.race pattern)
- Phase 3: Wrapped analytics aggregation queries in 15s timeout with degraded fallback
- Phase 3: Added `degraded?: boolean` to DashboardSummary in shared types

### Files Created
- `packages/db/src/migrations/0039_unbounded_query_indexes.sql`
- `apps/api/src/common/db-utils.ts`

### Files Modified
- `packages/db/src/schema/executions.ts` — added idx_executions_org_rule_started
- `packages/db/src/schema/rules.ts` — added idx_rules_org_pack, idx_rules_pack_id
- `packages/db/src/schema/findings.ts` — added idx_findings_org_repo_status
- `apps/api/src/modules/analytics/analytics.service.ts` — lean select, batching, timeout, degraded flag
- `apps/api/src/modules/notifications/usage-limit.processor.ts` — paginated org fetch
- `apps/api/src/modules/pr-health/pr-health-digest.service.ts` — paginated rules, limits, batched emails
- `packages/shared/src/types/analytics.ts` — added degraded field

### Commits
- (none yet — awaiting user instruction)

### Decisions Made
- Batch size 200 (not 50): Reduces round-trips while staying within index optimizer sweet spot
- 15s timeout (not 10s): Accommodates cold connections on Railway
- Standard CREATE INDEX (not CONCURRENTLY): Compatible with Drizzle migration runner
- Combined Phases 2+3 in analytics service: The timeout wraps the batched queries naturally

### Verification
- TypeScript compilation passes for all modified files (0 new errors)
- 10 pre-existing TS errors in unrelated files (auth, schedules) — not introduced by this work

### Work Completed (continued)
- Phase 5: usage-limit.processor.ts — Redis DI, recordCheckTime, checkedAt email field
- Phase 5: notifications.controller.ts — Redis DI, GET usage-check-status endpoint
- Phase 5: pr-health.controller.ts — Redis DI, GET digest-status endpoint
- Phase 5: pr-health-digest.service.ts — Redis DI, digest-members-overflow flag
- Phase 4: dashboard/page.tsx — split into 3 independent usePoll calls, per-widget loading, degraded banner, cached zones, period/repo useEffect wiring

### Files Modified (continued)
- `apps/api/src/modules/notifications/usage-limit.processor.ts` — Redis DI, recordCheckTime, checkedAt
- `apps/api/src/modules/notifications/notifications.controller.ts` — Redis DI, usage-check-status endpoint
- `apps/api/src/modules/pr-health/pr-health.controller.ts` — Redis DI, digest-status endpoint
- `apps/api/src/modules/pr-health/pr-health-digest.service.ts` — Redis DI, overflow flag
- `apps/web/src/app/(dashboard)/dashboard/page.tsx` — independent polls, degraded state, userRefreshing
- `packages/shared/src/types/analytics.ts` — degraded field

### Verification
- TypeScript: 0 errors in web package, 0 new errors in API (10 pre-existing unrelated)
- Lint: No errors on dashboard page
- All changes are backwards-compatible (degraded is optional, new endpoints are additive)

### Commits
- (none yet — awaiting user instruction)

### Next Steps
- All 5 phases implemented
- Ready for commit + push when instructed
