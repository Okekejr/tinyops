# Cross-Module Consistency Implementation Log

## Session: 2026-05-03

### Phase 1: Auth Guard Consistency + Frontend 403 Feedback — COMPLETE
- Modified: `analytics.controller.ts` — Added 4-guard class-level stack, removed 4 method-level guards
- Modified: `pr-health.controller.ts` — Upgraded to 4-guard stack
- Modified: `schedules.controller.ts` — Upgraded to 4-guard stack, added @Roles to 7 write methods
- Modified: `executions.controller.ts` — Upgraded to 4-guard stack (read-only, no @Roles needed)
- Modified: `packs.controller.ts` — Upgraded to 4-guard stack, added @Roles to 3 write methods
- Modified: `deploy-safety.controller.ts` — Consolidated to class-level 4-guard, removed 3 method-level @UseGuards
- Modified: `format-error.ts` — Enhanced FORBIDDEN handler with role extraction, updated 403 fallback

### Phase 2: Scan Failure Tracking — COMPLETE
- Modified: `org-scan.service.ts` — Added failedRepos array, else branch with return in inner catch, batch loop captures allSettled rejections, implicit partial detection with skippedCount
- Modified: `packages/shared/src/types/org-scan.ts` — Added ScanFailedRepo interface and failedRepos field
- Modified: `org-scan-reveal.tsx` — Added expandable failed repos section, all-fail error state, amber scanned indicator, retry button

### Phase 3: Notification Schema Alignment — COMPLETE
- Modified: `notification-preferences-schema.ts` — Renamed to packNotificationPreferencesSchema, added userNotificationPreferenceSchema and quietHoursSchema, deprecated alias
- Modified: `notifications.controller.ts` — Added Zod validation via validate() on PATCH endpoint

### Phase 4: Error Handling Standardization — COMPLETE
- Modified: `deploy-safety.controller.ts` — Added errorType to ci-status and deploy-status, changed bare catch to catch(error)
- Modified: `deploy-safety.service.ts` — Throw AppException for Vercel API failure, keep {success:false} for rate-limit
- Modified: `rollback-button.tsx` — Changed bare catch to catch(err), use err.message
- Modified: `api-client.ts` — Updated getCiStatus and getDeployStatus return types with errorType/error fields
- Modified: `deploy-safety/page.tsx` — Propagate errorType through data flow, update ciFetchFailed

### Phase 5: Date Formatting Consolidation — COMPLETE
- Created: `apps/web/src/lib/format-time.ts` — 6 format functions + toDate helper, invalid date guards
- Created: `apps/web/src/components/ui/time-ago.tsx` — Reusable component with tooltip + live-updating
- Modified: `format-relative-time.ts` — Re-export from format-time (deprecated)
- Replaced 13 local duplicates across: audit-event-row, approval-card, approval-banner, team-activity-feed, override-list, ops-pulse, rules/page, policy-card, policies/page, policies/[id]/page, audit-log/page, rules/[id]/page, confidence-meter
- Modified: `organization-tab.tsx` — formatFull/formatShort
- Modified: `protection-report.tsx` — formatFull
- Modified: `time-groups.ts` — Import formatGroupLabel
- Modified: `group-notifications.ts` — Import formatGroupLabel

### Verification
- grep confirmed only auth, billing, organizations retain 2-guard pattern
- grep confirmed 0 local formatRelativeTime/formatTimeAgo/getRelativeTime function definitions remain
- TypeScript compiles cleanly for both API and web projects
- Shared package rebuilt successfully

### Decisions Made
- Kept formatTimeAgoNullable thin wrappers in rules/[id]/page.tsx and confidence-meter.tsx (null-check + delegate to formatRelative) — these aren't duplicates of the formatting logic
- Used spread for failedRepos in return: `...(failedRepos.length > 0 ? { failedRepos } : {})` to avoid sending empty array
- group-notifications.ts getDateLabel function kept (it adds "This week" tier on top of formatGroupLabel)
