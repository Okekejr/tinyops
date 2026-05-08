# Unbounded Queries #336 Implementation Log

## Session: 2026-05-07

### Work Completed

- Phase 1: Export processor batching & manifest truncation
  - Added `inArray` import, batch constants (`EXPORT_BATCH_SIZE=10_000`, `EXPORT_TEAM_LIMIT=10_000`, `EXPORT_INTEGRATIONS_LIMIT=1_000`), and `TruncationInfo` interface
  - Refactored all 6 collectors (rules, team, integrations, approvals, policies, freezeWindows) with limits and truncation detection
  - `collectApprovals` uses batched `inArray` (1000 IDs per batch) instead of unbounded nested SELECT
  - Updated manifest generation to include `complete` and `truncations` fields
  - Updated README generation to append "Data Limitations" section when truncations exist
  - Updated orchestration loop to collect truncations from all collectors

- Phase 2: Cron job limiting & health score refactor
  - Fixed `sendExpiryReminders`: added `.orderBy(approvals.expiresAt).limit(500)`, log.warn when limit hit, `Promise.allSettled` batching (SEND_BATCH_SIZE = 10)
  - Refactored `getHealthScore`: SQL GROUP BY for rule counts, COUNT(DISTINCT) for totalPrs, preserved weighted formula (`stale*3 + oversized*2 + missingTests*2`), lastSeen filtered by `status='active'`
  - `getDegradedOrgs`: added `.orderBy(organizations.prHealthDegradedAt).limit(500)`

- Phase 3: Remaining service query limits
  - `findByOrgAndRepo`: added `.limit(500)` (POLICY_CEILING) with log.warn when hit
  - `getActiveFindings`: changed to accept `options?: { limit?, offset? }`, returns `{ data, total }`
  - `getSnoozedFindings`: changed to accept `options?: { limit?, offset? }`, returns `{ data, total }`
  - Updated PR Health controller to accept `limit`/`offset` query params with bounds clamping
  - `findByOrg` (freeze windows): added `.orderBy(desc(freezeWindows.createdAt)).limit(this.MAX_WINDOWS_PER_ORG)`
  - `getPackRules`: added `.orderBy(desc(rules.createdAt)).limit(100)`

- Phase 4: Frontend pagination & export truncation warning
  - Updated `api-client.ts`: `getPrHealthFindings` and `getSnoozedFindings` accept `{ limit?, offset? }` and return `{ data, total }`
  - PR Health page: added FINDINGS_PAGE_SIZE=25, pagination state, "Load more" button, "Showing X of Y" count, pagination reset on scan refresh
  - Export card: extended 'ready' state type with `truncated?` and `truncations?`, added truncation warning banner

### Files Modified
- `apps/api/src/modules/export/export.processor.ts`
- `apps/api/src/modules/approvals/approvals.service.ts`
- `apps/api/src/modules/pr-health/pr-health.service.ts`
- `apps/api/src/modules/pr-health/pr-health.controller.ts`
- `apps/api/src/modules/policies/policies.service.ts`
- `apps/api/src/modules/schedules/freeze-window.service.ts`
- `apps/api/src/modules/schedules/freeze-window.service.test.ts`
- `apps/api/src/modules/packs/packs.service.ts`
- `apps/web/src/lib/api-client.ts`
- `apps/web/src/app/(dashboard)/dashboard/pr-health/page.tsx`
- `apps/web/src/components/settings/export-card.tsx`

### Verification Results
- TypeScript: compiles clean (both API and web)
- Linting: 4/4 tasks successful (all warnings are pre-existing)
- Tests: 81 test files passed, 1563 tests passed, 0 failures

### Decisions Made
- Used high ceiling (500) for `findByOrgAndRepo` with logged warning instead of hard pagination — safety-critical enforcement path must not silently skip policies
- Used SQL GROUP BY + COUNT(DISTINCT) for health score instead of limiting row fetches — limiting would produce incorrect scores
- Used batched `inArray` for approval responses (1000 IDs per batch) to avoid SQL parameter limits
- Simplified `collectRules` to single query + truncation check (removed dead-code batching loop from audit finding)
- Replaced `ExportFile` type reference with inline type (audit finding: type doesn't exist)
- Added `status='active'` filter to lastSeen query (audit finding: was missing)

### Next Steps
- Post-implementation reviews (per dev-workflow.md Phase 6): senior-review, consumer-review, audit-codebase
- Commit and push when user instructs
