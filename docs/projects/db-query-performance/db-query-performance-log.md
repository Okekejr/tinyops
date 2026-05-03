# DB Query Performance Implementation Log

## Session: 2026-05-03

### Work Completed
- Phase 1: Added compound index `idx_notifications_user_org_email_sent` on `(userId, orgId, emailSentAt)` to notifications schema
- Phase 1: Added compound index `idx_executions_org_status_started` on `(orgId, status, startedAt)` to executions schema
- Phase 1: Generated migration `0029_exotic_dracula.sql` via `drizzle-kit generate`
- Phase 1: Edited migration SQL to use `CREATE INDEX CONCURRENTLY IF NOT EXISTS` for zero-downtime index creation
- Phase 1: Type check passes on `@tinyops/db` package (no errors)
- Phase 1: Confirmed no new errors introduced in `@tinyops/api` (pre-existing errors only)

### Files Modified
- `packages/db/src/schema/notifications.ts` — added index
- `packages/db/src/schema/executions.ts` — added index

### Files Created
- `packages/db/src/migrations/0029_exotic_dracula.sql` — migration (auto-generated, edited for CONCURRENTLY)

### Decisions Made
- Used `CREATE INDEX CONCURRENTLY IF NOT EXISTS` to avoid table locks in production
- Did NOT apply the migration to a database (no DATABASE_URL available in this workspace) — migration is ready to apply

### Issues Encountered
- Pre-existing type errors in the API package (evalStatus, @nestjs/schedule, etc.) — unrelated to our changes, confirmed by grep

---

## Phase 2 Work Completed

### Digest Processor Changes (`digest.processor.ts`)
- Added `DIGEST_FETCH_LIMIT` constant (240) and `.limit()` to the unbounded query
- Added conditional overflow count query (only fires when fetched count hits limit)
- Added `overflowTotal` to email template data
- Added Redis failure counter with nested try/catch safety
- Failure notification fires at day 2, then repeats every 7 days
- Uses correct `notify()` signature with `resourceType`, `resourceId`, `role`
- Uses `appConfig.frontendUrl` (not `this.frontendUrl`)

### Email Template (`daily-digest.tsx`)
- Added `overflowTotal` to `DailyDigestProps`
- Added overflow banner before CTA button

### API Endpoints
- `GET /api/notifications/digest-status` — returns `lastSentAt`, `nextScheduledHour`, `hasDigestPreference`
- `POST /api/notifications/mark-category-read` — marks all unread in a category as read
- Both use `req.user.userId` (not `req.user.id`)

### Service Methods (`notifications.service.ts`)
- `getDigestStatus()` — parallel query for `_digest_sent` marker + digest preference check
- `markCategoryRead()` — uses `(result as unknown as { rowCount: number }).rowCount` for type safety

### API Client (`api-client.ts`)
- Added `markCategoryRead` and `getDigestStatus` methods

### Frontend UI
- Settings tab: digest status display with loading skeleton, 3 states (delivered/scheduled/not configured)
- Notifications page: replaced hardcoded "Next digest: tomorrow at 9:00 AM" with dynamic data

### Files Modified
- `apps/api/src/modules/notifications/digest.processor.ts`
- `apps/api/src/modules/notifications/notifications.controller.ts`
- `apps/api/src/modules/notifications/notifications.service.ts`
- `apps/web/src/lib/api-client.ts`
- `apps/web/src/components/settings/notifications-tab.tsx`
- `apps/web/src/app/(dashboard)/notifications/page.tsx`
- `packages/email/src/templates/daily-digest.tsx`

---

## Phase 3 Work Completed
- `webhook-deliveries.service.ts`: Added `getLastReceivedAtBatch` with `selectDistinctOn` + `inArray` import
- `rules.service.ts`: Added `findAllIdsByOrg` (unpaginated ID lookup for ownership check)
- `rules.controller.ts`: Added `POST deliveries/batch` with UUID validation, ownership filtering
- `api-client.ts`: Added `getRuleDeliveriesBatch` with AbortSignal support
- `webhook-delivery-cache.ts`: New sessionStorage cache utility (60s TTL, versioned)
- `rules/page.tsx`: Replaced N+1 with `fetchDeliveries` batch call, added delivery states (loading/failed), stagger-ready dot rendering, retry banner

## Phase 4 Work Completed
- `analytics/page.tsx`: Rewrote state management — `initialLoading`/`updating` replace binary `loading`, `dataRef`+`abortRef` prevent infinite loop, `justRefreshed` heartbeat pulse (data-change gated)
- `stat-card.tsx`: Added `justRefreshed` prop + `data-pulse` CSS class
- `timeout-skeleton.tsx`: Full rewrite — 3-stage (loading/slow/timeout), rotating messages, `onRetry` callback, `suggestionAction` button
- `globals.css`: Added `progress-slide` and `dataPulse` keyframes with `prefers-reduced-motion` overrides

## Phase 5 Work Completed
- `use-notification-shortcuts.ts`: New hook — j/k/r/Shift+R/Enter/n/p with `stopImmediatePropagation`, pathname guard, refs for stable deps
- `notifications/page.tsx`: Added `focusedIndex`, `showShortcuts`, `shortcutsSeen` (SSR-safe), unread cap (999+), category mark-as-read button, shortcut panel in header

## Phase 6 Work Completed
- `loading-patterns.ts`: New file — 3-tier loading taxonomy documentation
- `rules/page.tsx`: Added `aria-busy` on rowgroup, `aria-live` for delivery status
- `notifications/page.tsx`: Added `role="feed"`, `aria-busy`, `aria-live` for unread count
- `analytics/page.tsx`: Already has `aria-busy` from Phase 4

### All Files Modified/Created
**Modified (13 files):**
- `packages/db/src/schema/notifications.ts`
- `packages/db/src/schema/executions.ts`
- `packages/email/src/templates/daily-digest.tsx`
- `apps/api/src/modules/notifications/digest.processor.ts`
- `apps/api/src/modules/notifications/notifications.controller.ts`
- `apps/api/src/modules/notifications/notifications.service.ts`
- `apps/api/src/modules/rules/rules.controller.ts`
- `apps/api/src/modules/rules/rules.service.ts`
- `apps/api/src/modules/webhooks/webhook-deliveries.service.ts`
- `apps/web/src/lib/api-client.ts`
- `apps/web/src/components/settings/notifications-tab.tsx`
- `apps/web/src/components/dashboard/stat-card.tsx`
- `apps/web/src/components/ui/timeout-skeleton.tsx`
- `apps/web/src/app/globals.css`
- `apps/web/src/app/(dashboard)/rules/page.tsx`
- `apps/web/src/app/(dashboard)/dashboard/analytics/page.tsx`
- `apps/web/src/app/(dashboard)/notifications/page.tsx`

**Created (4 files):**
- `packages/db/src/migrations/0029_exotic_dracula.sql`
- `apps/web/src/lib/webhook-delivery-cache.ts`
- `apps/web/src/lib/loading-patterns.ts`
- `apps/web/src/hooks/use-notification-shortcuts.ts`

### Next Steps
- All 6 phases implemented. Ready for commit when instructed.
