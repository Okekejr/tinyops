# Unbounded Queries & Performance Fixes Implementation Log

## Session: 2026-05-11

### Work Starting
- Implementing all 6 phases from the approved plan
- Branch: feature/issue-387

### Work Completed

#### Phase 1: Cleanup Processor OOM Fix
- Modified: `apps/api/src/modules/system/failed-operations-cleanup.processor.ts`
- Replaced unbounded `.returning()` DELETE with batched raw SQL deletion + 30s timeout
- Uses `db.execute(sql`...`)` with `result.rowCount` pattern (cast via `as unknown as { rowCount: number }`)

#### Phase 2: Analytics Batching Removal + Policy Cap Removal
- Modified: `apps/api/src/modules/analytics/analytics.service.ts`
- Removed `queryInBatches` function and `RULE_BATCH_SIZE`/`POLICY_LIMIT` constants
- Replaced with `queryRuleStats` helper + `SAFE_INARRAY_LIMIT = 10_000` guard with parallel chunking
- Removed `.limit(POLICY_LIMIT)` from orgPolicies query so all policies are used for score

#### Phase 3: Webhook Deliveries Limit Cap
- Modified: `apps/api/src/modules/webhooks/webhook-deliveries.service.ts`
- Added `MAX_DELIVERIES_LIMIT = 500` and `Math.min()` cap on `findByRuleId`

#### Phase 4: PR Health Digest — Bounded Counts
- Modified: `apps/api/src/modules/pr-health/pr-health-digest.service.ts`
  - Removed COUNT(*) overflow query, uses `isApproximate` flag with "500+" messaging
  - Added `overflowText`, `dashboardLink`, `showDashboardLink` to email template data
- Modified: `apps/api/src/modules/pr-health/pr-health.controller.ts`
  - Added `GET findings/count` endpoint for on-demand exact count
- Created: `apps/web/src/components/ui/bounded-count.tsx`
  - Reusable component with Tooltip for overflow indication
- Modified: `apps/web/src/app/(dashboard)/dashboard/pr-health/page.tsx`
  - Integrated BoundedCount, "Load exact count" button, updated "Show more" text
- Modified: `apps/web/src/lib/api-client.ts`
  - Added `getPrHealthFindingsCount` method

#### Phase 5: Export Processor — Approval Responses Limit
- Modified: `apps/api/src/modules/export/export.processor.ts`
  - Added `EXPORT_RESPONSES_LIMIT = 10_000`
  - Responses loop now breaks early with `.limit(remaining)` per batch
  - Reports `responseTruncated` through existing truncation mechanism
- Modified: `apps/web/src/components/settings/export-card.tsx`
  - Updated truncation heading to positive framing
  - Per-section text handles unknown totals gracefully
  - Added "Contact support" mailto CTA for full extraction

#### Phase 6: Frontend UX Enhancements
- Modified: `apps/web/src/app/(dashboard)/dashboard/analytics/page.tsx`
  - Conditional progress bar (800ms delay) — no flash for fast responses
  - Opacity gating tied to `showProgress` flag
  - Degradation banner when `data.degraded === true`
- Modified: `packages/shared/src/types/analytics.ts`
  - Added `degraded?: boolean` to `DashboardAnalytics` interface
- Modified: `apps/web/src/components/dashboard/webhook-health-widget.tsx`
  - TimeoutSkeleton wrapper for slow-load messaging
  - "Updated X ago" freshness indicator replacing static "Last 7 days" text
- Modified: `apps/web/src/components/dashboard/protection-score.tsx`
  - Added `SYSTEM_CHANGE_KEY` and `SYSTEM_EXPLANATION` constants
  - Recalibration useEffect with 7-day time-box and >5 point threshold

### Commits
- (pending user instruction)

### Decisions Made
- Used `(result as unknown as { rowCount: number }).rowCount` pattern for cleanup processor (matches codebase convention in webhook-deliveries.service.ts and executions.service.ts)
- Did NOT add `degraded` flag to `getDashboard` method since it doesn't use `withQueryTimeout` — the type is future-proof and the frontend handles it gracefully
- Placed `GET findings/count` endpoint before `findings/snoozed` to avoid route conflicts

### Issues Encountered
- Pre-existing TS errors in API app (unrelated modules: auth guards, integrations, notifications, executions using non-existent shared exports) — not introduced by this work
- `result.rowCount` type error in cleanup processor — fixed with `as unknown` cast matching existing codebase pattern

### Next Steps
- All 6 phases implemented
- TypeScript compiles cleanly for modified files
- Awaiting user instruction to commit/push
