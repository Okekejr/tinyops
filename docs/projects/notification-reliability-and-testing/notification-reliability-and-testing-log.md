# Notification Reliability & Testing Implementation Log

## Session: 2026-05-01

### Starting Point
- Branch: `feature/issue-187-188`
- Latest main merged (PR #193 — suppression fail-closed + tests)
- Plan at `implementation-plan.md` — 13 phases, 1855 lines
- Phase 2 partially done (suppression fix shipped in PR #193)
- Starting with Phase 1: Digest Processor Performance Fix

### Work Completed
- Phase 1: Digest Processor Performance Fix
  - Created: `apps/api/src/modules/notifications/digest-scheduler.ts` — cron job registration with stale cleanup
  - Modified: `apps/api/src/modules/notifications/notifications.module.ts` — registered DigestScheduler
  - Modified: `apps/api/src/modules/notifications/digest.processor.ts` — full rewrite:
    - Batch-fetch user preferences (N+1 → 1 query per user)
    - Cursor-based org pagination (100 per batch)
    - Redis cursor persistence between runs (starvation prevention)
    - 4-minute job timeout
    - `getDateStringInTimezone()` replaces `getStartOfDayInTimezone()` (returns string, avoids timezone bug)
    - Metrics return (orgsProcessed, digestsSent, durationMs)
    - Imported `DEFAULT_PREFERENCES` from constants for fallback
  - Modified: `packages/db/src/schema/notifications.ts`:
    - `createdAt` now `.notNull()`
    - Replaced `idx_notifications_user_org_cat` with `idx_notifications_user_org_cat_created` (4-column)
    - Added `idx_notifications_org_cat_resource_created` (for Phase 9 escalation)
  - Created: `packages/db/src/migrations/0021_kind_union_jack.sql` — migration with backfill
  - Created: `apps/api/src/modules/notifications/digest-scheduler.test.ts` — 3 tests
  - Created: `apps/api/src/modules/notifications/digest.processor.test.ts` — 7 tests

### Test Results
- All 27 notification tests pass (14 suppression + 3 email-queue + 3 scheduler + 7 processor)
- Type checking passes for our files (pre-existing team controller errors from PR #193 unrelated)

### Decisions Made
- Restructured Drizzle query chain: `.where()` before `.orderBy().limit()` instead of after `.limit()` — Drizzle's builder pattern requires `.where()` on the base query, not after terminal methods
- Removed spurious `organizations.notification_preferences` column addition from generated migration (schema drift, not our change)
- Used `getDateStringInTimezone()` returning `string` instead of `Date` — avoids the timezone comparison bug entirely by comparing formatted date strings

### Issues Encountered
- Generated migration included an unexpected `organizations.notification_preferences` column → removed it (existing schema drift)
- Mock chain didn't support `.limit()` returning a chainable → added `.then()` thenable support to mock

- Phase 2: Suppression Enhancements (finishing remaining work)
  - Installed: `@nestjs/event-emitter` package
  - Modified: `apps/api/src/app.module.ts` — added `EventEmitterModule.forRoot()`
  - Modified: `apps/api/src/modules/notifications/suppression.service.ts`:
    - Injected `EventEmitter2` as second constructor param
    - Added `emitDegradedOnce()` method with 60s throttle
    - Emits `system.degraded` event when Redis unavailable or throws
  - Created: `apps/api/src/modules/notifications/system-alert.listener.ts` — listens for `system.degraded` and `system.recovered` events, queues admin alerts via notification-triggers queue
  - Modified: `apps/api/src/modules/notifications/notifications.module.ts` — registered `SystemAlertListener`
  - Modified: `apps/api/src/modules/notifications/suppression.service.test.ts`:
    - Updated all 14 existing tests to pass mock EventEmitter2
    - Added 4 new tests: degraded event on null Redis, degraded event on Redis error, event throttling, no event when Redis works

### Test Results
- All 31 notification tests pass (18 suppression + 3 email-queue + 3 scheduler + 7 processor)
- Type checking passes for all our files
- Escalation index (`idx_notifications_org_cat_resource_created`) already in Phase 1 migration

- Phase 3: Payment Failure Processor Fixes
  - Modified: `packages/shared/src/constants/limits.ts` — added `PLAN_PRICING` constant (free: 0, pro: 19, team: 49, business: 99)
  - Modified: `apps/api/src/modules/notifications/payment-failure.processor.ts`:
    - Replaced hardcoded `'$19'` with `PLAN_PRICING[org.plan]` lookup
    - Changed import from `PLAN_LIMITS` to `PLAN_PRICING`
  - Created: `apps/api/src/modules/notifications/payment-failure.processor.test.ts` — 10 tests:
    - day3/day7/day12 severity mapping
    - Skip on active payment, skip on missing org, skip on missing email
    - Pro plan ($19), team plan ($49), unknown plan ($19 fallback)
    - Owner name in email data

### Test Results
- All 41 notification tests pass (5 files: 18 suppression + 3 email-queue + 3 scheduler + 7 digest + 10 payment-failure)

- Phase 4: Core Service Test Coverage
  - Created: `apps/api/src/modules/notifications/notifications.service.test.ts` — 22 tests:
    - notify(): suppression call, suppression skip, no suppression without key, multi-recipient continuation
    - getEffectivePreference(): mandatory override, DB override, default fallback, unknown category fallback
    - updatePreference(): skip mandatory, update existing, insert new
    - getAllPreferences(): default merge (10 categories), DB overrides, _quiet_hours filtering, mandatory always-on
    - markRead(): empty array noop, update readAt
    - markAllRead(): bulk update
    - getUnreadCount(): count from DB, zero fallback
    - getOrCreateUnsubscribeToken(): existing return, new creation
  - email-queue.service.test.ts: already exists (3 tests from PR #193)

### Test Results
- All 63 notification tests pass (6 files: 18 suppression + 22 service + 3 email-queue + 3 scheduler + 7 digest + 10 payment-failure)

- Phase 5: Processor Test Coverage
  - Created: `apps/api/src/modules/notifications/email.processor.test.ts` — 10 tests:
    - Send + update notification on success
    - Skip bounced emails, delay on rate limit, rate key expiry
    - Skip on EMAIL_ENABLED=false, no retry on 4xx, retry on 429, retry on 5xx
    - No rate limiting without Redis, no update when notificationId is null
  - Created: `apps/api/src/modules/notifications/notification-trigger.processor.test.ts` — 8 tests:
    - Route rule_failure, warn on unknown type
    - Correct category + suppression key, ruleCreatorId context
    - Danger severity on circuit breaker, warning otherwise
    - Error message truncation (200 chars), email template data
  - digest.processor.test.ts: already exists (7 tests from Phase 1)

### Test Results
- All 81 notification tests pass (8 files)

- Phase 6: Recipient Resolver and Webhook Test Coverage
  - Created: `apps/api/src/modules/notifications/recipient-resolver.test.ts` — 11 tests:
    - Empty array on missing org/owner
    - Owner only for pr_health, unknown categories
    - Owner + admins for billing, security, approvals, team_updates, cost_guard, deploy_safety, policy_violations
    - Rule creator inclusion (different from owner), no duplicate when creator IS owner
    - Integrator inclusion for integration_issues
    - Owner excluded from admin results
  - Created: `apps/api/src/modules/resend-webhook/resend-webhook.service.test.ts` — 12 tests:
    - verifySignature: valid signature, missing secret
    - handleEvent: routing (bounced, complained, opened, unknown), always returns received
    - handleBounced: sets emailBouncedAt + reason, array to field, skips null recipient
    - handleComplained: marks user + disables non-mandatory prefs, preserves billing, skips missing user

### Test Results
- All 104 tests pass (10 files across notifications + resend-webhook modules)
- ALL notification module files (7) + resend-webhook (1) now have test coverage

- Phase 7: Recipient Targeting and Correctness Fixes
  - Modified: `apps/api/src/modules/notifications/recipient-resolver.ts` — PR Health now returns owner + admins (not owner only)
  - Modified: `apps/api/src/modules/notifications/constants.ts` — `team_updates` default changed from `immediate` to `daily_digest`
  - Modified: `apps/api/src/modules/notifications/notifications.controller.ts` — test notification uses `notification-test` template (was `welcome`)
  - Created: `packages/email/src/templates/notification-test.tsx` — dedicated test notification email template
  - Modified: `packages/email/src/index.ts` — registered `NotificationTest` template + export
  - Modified: `packages/db/src/schema/unsubscribe-tokens.ts` — added `expiresAt` timestamp column
  - Modified: `apps/api/src/modules/notifications/notifications.service.ts`:
    - Added `or`, `gte` imports
    - `getOrCreateUnsubscribeToken()` now sets 365-day expiry on creation and checks expiry on lookup
  - Created: `packages/db/src/migrations/0022_lonely_lilandra.sql` — token expiry column + team_updates backfill for existing users
  - Updated: `recipient-resolver.test.ts` — pr_health test now expects owner + admins
  - Item 3 (timezone fix): already done in Phase 1 (`getDateStringInTimezone`)
  - Item 5 (inAppEnabled): leave as-is per plan

### Test Results
- All 104 tests pass (10 files)
- Type checking passes after `@tinyops/db` rebuild

- Phase 8a: Notification Center v2 (Frontend-Only)
  - Created: `apps/web/src/lib/group-notifications.ts` — shared utilities:
    - `groupNotifications()` — groups by resourceType:resourceId within 1-hour window
    - `getDateLabel()` — returns Today/Yesterday/This week/date for date separators
    - `groupByDate()` — groups GroupedNotifications into date-labeled sections
  - Modified: `apps/web/src/hooks/use-notifications.ts`:
    - Exported `Notification` interface
    - Added `resourceId` to interface
    - Ensured `resourceId` is always present in mapped items
  - Modified: `apps/web/src/components/notifications/notification-center.tsx` — full rewrite:
    - Notification grouping with count badges, expandable sub-items
    - Date separators (Today, Yesterday, This week)
    - Expanded category filters (5 → 11 categories, scrollable)
    - Suppression transparency ("x{count} in last hour" on grouped items)
    - Enhanced empty state with animated check, next digest time, configure link
    - One-time upgrade banner with localStorage dismissal
    - Over-fetch 60 items for consistent grouping
  - Modified: `apps/web/src/app/(dashboard)/notifications/page.tsx` — full rewrite:
    - Same grouping + date separators as dropdown
    - Expand all / Collapse all controls
    - Full category filter list (11 categories)
    - Enhanced empty state

### Test Results
- All 104 backend tests pass
- Frontend TypeScript compiles cleanly

- Phase 8b: Settings Enhancements
  - Modified: `apps/api/src/modules/notifications/email-queue.service.ts` — added `options?: { delay?: number }` parameter with conditional spread
  - Modified: `apps/api/src/modules/notifications/constants.ts` — added `QUIET_HOURS_EXEMPT_CATEGORIES`
  - Modified: `apps/api/src/modules/notifications/notifications.service.ts`:
    - Added `computeQuietHoursDelay()` — reads `_quiet_hours` preference, computes delay ms
    - `notifyRecipient()` now passes quiet hours delay to `queueEmail()`
    - Added `or`, `gte` imports for token expiry (Phase 7)
  - Modified: `apps/web/src/components/settings/notifications-tab.tsx`:
    - Added `CATEGORY_DESCRIPTIONS` with tooltip on each category (info icon + hover)
    - Added `HOUR_OPTIONS` for quiet hours dropdowns
    - Added `QuietHoursSection` component:
      - Toggle, start/end hour dropdowns, exception checkboxes
      - All categories available as exceptions, billing locked on
      - AnimatePresence reveal
    - Added quiet hours state management in parent
  - Modified: `apps/web/src/app/unsubscribe/[token]/page.tsx`:
    - Added re-subscribe toast confirmation when toggling back ON

### Test Results
- All 104 backend tests pass (10 files)
- Frontend TypeScript compiles cleanly

- Phase 8c: Email Intelligence
  - Modified: `apps/api/src/modules/notifications/email.processor.ts`:
    - Added readAt check after bounce check — skips email if notification already read in-app
  - Modified: `apps/api/src/modules/notifications/notifications.service.ts`:
    - `notifyRecipient()` now computes effective delay: `Math.max(quietHoursDelay, readInAppDelay)` — mandatory categories get zero delay
    - Insert now includes `reason: recipient.reason`
  - Modified: `apps/api/src/modules/notifications/recipient-resolver.ts`:
    - Added `reason?: string` to `NotificationRecipient` interface
    - All recipients now include reason: 'org owner', 'org admin', 'rule creator', 'integration owner'
  - Modified: `packages/db/src/schema/notifications.ts` — added `reason` varchar(255) column
  - Created: `packages/db/src/migrations/0023_strong_the_twelve.sql` — reason column migration
  - Modified: `packages/email/src/templates/daily-digest.tsx` — full redesign:
    - Summary bar (count per section, inline with `|` separators)
    - Severity dots using Unicode bullet characters with color
    - Row/Column layout per item with dot + text
    - Overflow deep links to `/notifications?category={category}`
    - Footer note about digest frequency
  - Modified: `apps/web/src/hooks/use-notifications.ts`:
    - Split polling: 15s for unread count, 30s for full list
    - Visibility-gated polling (only polls when tab visible)
    - Immediate poll on tab focus return
  - Updated: `recipient-resolver.test.ts` — assertions now include `reason` field

### Test Results
- All 104 backend tests pass (10 files)
- Frontend TypeScript compiles cleanly

- Phase 8d: Polish
  - Modified: `apps/web/src/hooks/use-notifications.ts`:
    - Added `emailSentAt` and `reason` to Notification interface
    - API response mapper includes new fields
  - Modified: `apps/web/src/app/(dashboard)/notifications/page.tsx`:
    - Added Mail/MailX icons import
    - Full-page items now show:
      - Mail icon with tooltip ("Email sent at X:XX PM") when emailSentAt is set
      - MailX icon with tooltip ("Email skipped (read in-app)") when read but no email sent
      - Reason label in italic ("via org owner", "via rule creator") when reason is set
    - Icons and reason show ONLY on full page, NOT in dropdown (per plan)

### Test Results
- All 104 backend tests pass
- Frontend TypeScript compiles cleanly

### Decisions Made
- Delivery status and reason labels are full-page only — dropdown space is too compact for additional metadata

### Post-Review Fixes
- **CR-3 BLOCKER**: Moved `quietHours` useState before conditional returns in notifications-tab.tsx
- **CR-2 HIGH**: Added `ne(notifications.category, '_digest_sent')` filter to `getNotifications()` — internal markers no longer appear in user-facing queries
- **CR-1 HIGH**: Added `expiresAt` check to `UnsubscribeController.resolveToken()` — expired tokens are now rejected
- **CR-5 MEDIUM**: Removed unused `FULL_POLL_INTERVAL` constant
- **CR-7 MEDIUM**: Fixed pagination limit from 60 to 20 on full page (matching page size display)
- **CR-8 MEDIUM**: Digest scheduler now only removes `daily-digest` named jobs, not all repeatable jobs

### Next Steps
- Phases 1-8d COMPLETE. Remaining: Phase 9 (Advanced UX), Phase 10 (Observability), Phase 11 (Optimizations)
- These are lower-priority phases — all P0/P1 reliability fixes, test coverage, and core UX improvements are shipped
