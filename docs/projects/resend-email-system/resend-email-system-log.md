# Resend Email System Implementation Log

## Session: 2026-04-30

### Work Completed
- Phase 1: Email Package Foundation — complete
  - Created `packages/email/` with package.json, tsconfig.json
  - Built design tokens (`src/components/styles.ts`) — dark-first colors, Inter+Geist Mono typography, spacing system
  - Built 10 shared components: Layout, CtaButton, DataCard, InfoRow, AlertBox, StatusIndicator, MetricRow, MetricDisplay, CodeBlock, Divider
  - Built Resend client (`src/client.ts`) — sendEmail, sendTemplateEmail, EMAIL_ENABLED toggle, List-Unsubscribe headers
  - Built template registry and barrel exports (`src/index.ts`)
  - `pnpm --filter @tinyops/email typecheck` passes
  - `pnpm --filter @tinyops/email build` passes

### Files Created
- `packages/email/package.json`
- `packages/email/tsconfig.json`
- `packages/email/src/index.ts`
- `packages/email/src/client.ts`
- `packages/email/src/components/styles.ts`
- `packages/email/src/components/layout.tsx`
- `packages/email/src/components/cta-button.tsx`
- `packages/email/src/components/data-card.tsx`
- `packages/email/src/components/info-row.tsx`
- `packages/email/src/components/alert-box.tsx`
- `packages/email/src/components/status-indicator.tsx`
- `packages/email/src/components/metric-row.tsx`
- `packages/email/src/components/metric-display.tsx`
- `packages/email/src/components/code-block.tsx`
- `packages/email/src/components/divider.tsx`

### Decisions Made
- Used `Record<string, TemplateEntry>` for template registry instead of `as const` — avoids `never` type issue when registry is empty. Will tighten to union type in Phase 3 when templates are added.
- Used `@react-email/render` v1.x (not v2.x) — the render function signature is more stable
- Kept backward compat for `EMAIL_API_KEY` in client.ts (reads both `RESEND_API_KEY` and `EMAIL_API_KEY`)
- Rebased onto latest main (dashboard redesign PR #178 merged) — no conflicts, header.tsx references updated in plan

### Issues Encountered
- Empty `templates = {} as const` caused `keyof typeof templates = never` which broke TypeScript in client.ts → Fixed by using explicit `Record<string, TemplateEntry>` type
- Initial plan had `@react-email/render: "^2.0.4"` but npm registry only has v1.x → Used `^1.0.4`
- Duplicate `headers` spread in sendEmail when idempotencyKey was present → Simplified to single `sendOptions` object

---

- Phase 2: Database Schema — complete
  - Created `notification_preferences` table — 12 columns, unique index on (userId, orgId, category), quiet hours columns included
  - Created `notifications` table — 14 columns, 3 indexes for efficient querying (user+org+read, user+org+category, user+created)
  - Created `unsubscribe_tokens` table — unique indexes on both token and (userId, orgId) to prevent race conditions
  - Added `emailBouncedAt` and `emailSuppressionReason` columns to users table for bounce tracking
  - Exported all new tables from `packages/db/src/schema/index.ts`
  - Generated migration `0019_third_ulik.sql` — verified SQL contains all tables, FKs, indexes
  - `pnpm --filter @tinyops/db build` passes

### Files Created
- `packages/db/src/schema/notification-preferences.ts`
- `packages/db/src/schema/notifications.ts`
- `packages/db/src/schema/unsubscribe-tokens.ts`
- `packages/db/src/migrations/0019_third_ulik.sql`

### Files Modified
- `packages/db/src/schema/users.ts` — added emailBouncedAt, emailSuppressionReason
- `packages/db/src/schema/index.ts` — added 3 new table exports

---

- Phase 3: P0 Email Templates — complete
  - Built 5 templates with PreviewProps, all following dark-first design system:
    1. `welcome.tsx` — setup steps, DataCard (workspace/plan/members), numbered onboarding steps, preferences mention in footer
    2. `team-invitation.tsx` — inviter context, role, expiry date, accept CTA. unsubscribeUrl=null for non-users
    3. `approval-request.tsx` — StatusIndicator (amber), DataCard (rule/repo/trigger/time), optional notes AlertBox, expiry caption
    4. `payment-failed.tsx` — 3 severity tiers in single component: first (reassuring), retry (amber warning), final (red danger with team/rule impact)
    5. `plan-change.tsx` — upgrade/downgrade direction, features gained/lost, billing amount
  - All templates registered in `index.ts` template registry
  - `pnpm --filter @tinyops/email typecheck` passes
  - `pnpm --filter @tinyops/email build` passes

### Files Created
- `packages/email/src/templates/welcome.tsx`
- `packages/email/src/templates/team-invitation.tsx`
- `packages/email/src/templates/approval-request.tsx`
- `packages/email/src/templates/payment-failed.tsx`
- `packages/email/src/templates/plan-change.tsx`

### Files Modified
- `packages/email/src/index.ts` — added template imports, exports, and registry entries

---

- Phase 4: Notification Service & Email Queue — complete
  - Built `SuppressionService` — atomic Redis SET NX EX for dedup, graceful fallback when Redis unavailable
  - Built `RecipientResolver` — role-based routing per category (billing→owner+admins, approvals→owner+admins, rule_alerts→creator+admins, etc.)
  - Built `EmailQueueService` — BullMQ queue wrapper with 3 retries, exponential backoff (2s/4s/8s), dead letter retention (1000 failed jobs)
  - Built `EmailProcessor` — @Processor inside NestJS with concurrency 3, bounce check before send, rate limiting via Redis counter (cap 8/sec), permanent vs transient failure classification
  - Built `NotificationsService` — central notify() entry point with preference checks, suppression, in-app insert, email queueing, unsubscribe token generation with race condition handling
  - Built `DigestProcessor` — hourly timezone-aware processor with "not yet sent today" dedup, 20-item cap per category, _digest_sent tracking
  - Built `daily-digest.tsx` template — sectioned digest with overflow counts
  - Built `NotificationsController` — 6 REST endpoints (list, unread-count, mark-read, mark-all-read, preferences, update-preference) with full guard stack
  - Built `NotificationsModule` — registers 3 BullMQ queues (email-delivery, digest, notification-triggers), exports NotificationsService + RecipientResolver + EmailQueueService
  - Added `BullModule.forRoot()` with Redis config to `AppModule`
  - Added `@tinyops/email: "workspace:*"` to API package.json
  - All 3 packages build cleanly: `@tinyops/email`, `@tinyops/db`, `@tinyops/api`

### Files Created
- `apps/api/src/modules/notifications/suppression.service.ts`
- `apps/api/src/modules/notifications/recipient-resolver.ts`
- `apps/api/src/modules/notifications/email-queue.service.ts`
- `apps/api/src/modules/notifications/email.processor.ts`
- `apps/api/src/modules/notifications/notifications.service.ts`
- `apps/api/src/modules/notifications/digest.processor.ts`
- `apps/api/src/modules/notifications/notifications.controller.ts`
- `apps/api/src/modules/notifications/notifications.module.ts`
- `packages/email/src/templates/daily-digest.tsx`

### Files Modified
- `apps/api/src/app.module.ts` — added BullModule.forRoot() + NotificationsModule import
- `apps/api/package.json` — added @tinyops/email workspace dependency
- `packages/email/src/index.ts` — added DailyDigest template to registry

### Decisions Made
- BullModule.forRoot() parses REDIS_URL to extract host/port/password rather than passing URL directly (NestJS BullMQ needs structured connection options)
- DigestProcessor uses a `_digest_sent` notification record as a "sent today" marker instead of a separate tracking table
- EmailProcessor uses dynamic import for @tinyops/email (`await import(...)`) to avoid circular dependency at module load time
- NotificationsService accepts eventual consistency (DB insert + queue are not transactional) per plan design

---

- Phase 5: Unsubscribe & Preference Management — complete
  - Built `UnsubscribeController` — 4 public endpoints (GET preferences by token, POST unsubscribe category, POST unsubscribe all, POST re-subscribe). No auth required. Registered in NotificationsModule.
  - Built unsubscribe frontend page (`/unsubscribe/[token]`) — dark branding, toggle cards per category, locked mandatory categories with "Always on" explanation, "Unsubscribe from all" button, inline save feedback (spinner/checkmark/error), branded error page for invalid tokens, mobile-first stacked layout
  - Built `NotificationsTab` component — separate component from the 1478-line settings page. Desktop table + mobile cards. Auto-save on each change. Frequency dropdowns (Immediate/Daily digest/Off). Test notification button with 10s cooldown, loading/success/error states.
  - Added Notifications tab to Settings page (7th tab with Bell icon, between Billing and API)
  - Added 7 API client methods: getNotifications, getUnreadNotificationCount, markNotificationsRead, markAllNotificationsRead, getNotificationPreferences, updateNotificationPreference, sendTestNotification
  - Added POST /api/notifications/test endpoint for test notifications
  - All backend packages build cleanly (email, db, api)
  - Frontend TypeScript compiles with no errors from our files (pre-existing web build failure from dashboard redesign PR unrelated to our changes)

### Files Created
- `apps/api/src/modules/notifications/unsubscribe.controller.ts`
- `apps/web/src/app/unsubscribe/[token]/page.tsx`
- `apps/web/src/components/settings/notifications-tab.tsx`

### Files Modified
- `apps/api/src/modules/notifications/notifications.module.ts` — added UnsubscribeController
- `apps/api/src/modules/notifications/notifications.controller.ts` — added POST /test endpoint
- `apps/web/src/lib/api-client.ts` — added 7 notification API methods
- `apps/web/src/app/(dashboard)/settings/page.tsx` — added Bell import, notifications tab to tabs array, NotificationsTab rendering

### Issues Encountered
- Web build fails with pre-existing `class-variance-authority` MODULE_NOT_FOUND error from dashboard redesign PR #178. Not caused by our changes. Our TS compiles cleanly.

---

- Phase 6: Consolidate Existing Email Code & Connect Services — complete
  - Updated `.env.example` with RESEND_API_KEY, RESEND_WEBHOOK_SECRET, EMAIL_ENABLED, EMAIL_FROM
  - Updated `EmailProvider` to use RESEND_API_KEY (with EMAIL_API_KEY fallback), display name in from address
  - Removed standalone `sendEmail()` from team.service.ts, injected NotificationsService, replaced invitation and resend email calls with `notify()`
  - Replaced `sendPaymentFailureEmail` and `sendDowngradeEmail` in billing.service.ts with `notify()` calls using payment-failed and plan-change templates. Removed `EmailProvider` import. Injected NotificationsService + RecipientResolver.
  - Built `PaymentFailureProcessor` — @Processor for Day 3/7/12 delayed jobs, uses templates with severity tiers
  - Added approval notifications to approvals.service.ts — notify on request (to all approvers), approve (to requester), deny (to requester with reason)
  - Updated modules: TeamModule, BillingModule, ApprovalsModule all import NotificationsModule
  - Removed old worker calls from worker-main.ts: `createPrHealthDigestWorker()` and `createPaymentFailureEmailWorker()` removed, SIGTERM cleanup updated
  - Registered `PaymentFailureProcessor` and `payment-failure-emails` queue in NotificationsModule
  - All packages build cleanly

### Files Created
- `apps/api/src/modules/notifications/payment-failure.processor.ts`

### Files Modified
- `apps/api/.env.example` — added Resend env vars
- `apps/api/src/modules/integrations/providers/email.provider.ts` — RESEND_API_KEY with fallback, display name
- `apps/api/src/modules/team/team.service.ts` — removed sendEmail, inject NotificationsService, use notify()
- `apps/api/src/modules/team/team.module.ts` — import NotificationsModule
- `apps/api/src/modules/billing/billing.service.ts` — replaced email helpers with notify(), inject deps
- `apps/api/src/modules/billing/billing.module.ts` — import NotificationsModule
- `apps/api/src/modules/approvals/approvals.service.ts` — inject NotificationsService + RecipientResolver, add notifications on request/approve/deny
- `apps/api/src/modules/approvals/approvals.module.ts` — import NotificationsModule
- `apps/api/src/modules/notifications/notifications.module.ts` — register PaymentFailureProcessor + queue
- `apps/api/src/worker-main.ts` — removed digest and payment-failure worker startup, updated SIGTERM cleanup

---

- Phase 7: P1 & P2 Templates — complete
  - Built 8 templates (3 P1 + 5 P2):
    - P1: `pr-health-digest.tsx` (MetricRow with color-coded health score, AlertBox for issues, repo list with status dots), `approval-response.tsx` (approved/denied with execution status), `usage-limit.tsx` (MetricRow with percentage, upgrade CTA)
    - P2: `rule-alert.tsx` (CodeBlock for error, circuit breaker AlertBox), `integration-issue.tsx` (provider reconnection CTA), `cost-guard-alert.tsx` (MetricRow with spend/limit/percentage), `deploy-safety-alert.tsx` (DataCard with deployer/service/env/SHA, risk AlertBox), `policy-violation.tsx` (enforcement level, CodeBlock for violation details)
  - All 14 templates registered in index.ts
  - Built `NotificationTriggerProcessor` — @Processor for `notification-triggers` queue, handles rule failure notifications from worker-main.ts across the process boundary, includes suppression key
  - All packages build cleanly

### Files Created
- `packages/email/src/templates/pr-health-digest.tsx`
- `packages/email/src/templates/approval-response.tsx`
- `packages/email/src/templates/usage-limit.tsx`
- `packages/email/src/templates/rule-alert.tsx`
- `packages/email/src/templates/integration-issue.tsx`
- `packages/email/src/templates/cost-guard-alert.tsx`
- `packages/email/src/templates/deploy-safety-alert.tsx`
- `packages/email/src/templates/policy-violation.tsx`
- `apps/api/src/modules/notifications/notification-trigger.processor.ts`

### Files Modified
- `packages/email/src/index.ts` — 8 new template imports, exports, and registry entries (14 total)
- `apps/api/src/modules/notifications/notifications.module.ts` — registered NotificationTriggerProcessor

### Issues Encountered
- `CtaButton` children type error with `Reconnect {providerName}` — JSX interpolation created string[] instead of string. Fixed with template literal `{${'`'}Reconnect ${providerName}${'`'}}`

---

- Phase 8: In-App Notification Center — complete
  - Built `useNotifications` hook — polling (30s + window focus refetch), optimistic mark-read, mark-all-read with undo support, error handling
  - Built `NotificationCenter` component — bell icon with spring-animated badge, dropdown (320px, desktop-only), category filter tabs (All/Approvals/Alerts/Team/Billing), staggered item entrance, click-to-navigate with optimistic read, skeleton loading, error retry, empty states (new user vs returning), keyboard Escape to close, outside-click dismiss. Mobile: navigates to /notifications page instead of dropdown.
  - Built `/notifications` full page — paginated (20/page), all 10 category filters, unread-only toggle, loading/error/empty states, Previous/Next pagination
  - Added `<NotificationCenter />` to dashboard header between command palette and TimeAwarenessIndicator
  - Added `/notifications` to header title map
  - Mark-all-read uses toast with 5-second undo (sonner)
  - All packages build cleanly, no TS errors from our files

### Files Created
- `apps/web/src/hooks/use-notifications.ts`
- `apps/web/src/components/notifications/notification-center.tsx`
- `apps/web/src/app/(dashboard)/notifications/page.tsx`

### Files Modified
- `apps/web/src/components/dashboard/header.tsx` — import NotificationCenter, add to header, add title map entry

---

- Phase 9: Additional Email Types, Missing Flows & UX Completeness — complete
  - Built 2 new templates: `invitation-reminder.tsx` (expiry warning with AlertBox), `integration-restored.tsx` (success StatusIndicator, closes the loop). Total: 16 templates.
  - Added setup confirmation notification in `integrations.service.ts` — in-app "GitHub connected" after successful connect()
  - Added member-joined notification in `team.service.ts` — in-app "{user} joined {org}" after acceptInvitation()
  - Updated IntegrationsModule to import NotificationsModule
  - Resolved security category: demoted from mandatory to normal (default=on). AuthModule has circular dependency risk with NotificationsModule. Password-changed notification deferred to v2.
  - Verified deep-link auth redirect: login page already handles callbackUrl. No code changes needed.
  - All packages build cleanly

### Files Created
- `packages/email/src/templates/invitation-reminder.tsx`
- `packages/email/src/templates/integration-restored.tsx`

### Files Modified
- `packages/email/src/index.ts` — 2 new template imports, exports, registry entries (16 total)
- `apps/api/src/modules/integrations/integrations.service.ts` — injected NotificationsService, added setup confirmation
- `apps/api/src/modules/integrations/integrations.module.ts` — import NotificationsModule
- `apps/api/src/modules/team/team.service.ts` — added member-joined notification
- `apps/api/src/modules/notifications/notifications.service.ts` — removed 'security' from MANDATORY_CATEGORIES

### Next Steps
---

- Phase 10: Complete Resend Configuration & Deployment — code complete
  - Built Resend webhook module: controller (Svix signature verification via rawBody), service (bounce/complaint/delivery/failure event handling), module registered in AppModule
  - Bounce handler: marks user emailBouncedAt + emailSuppressionReason='bounced'
  - Complaint handler: marks user as complained + disables email on all non-mandatory preference categories (auto-unsubscribe for domain reputation protection)
  - Installed svix dependency
  - .env.example already updated in Phase 6
  - All 3 backend packages build cleanly (email, db, api)

### Files Created
- `apps/api/src/modules/resend-webhook/resend-webhook.controller.ts`
- `apps/api/src/modules/resend-webhook/resend-webhook.service.ts`
- `apps/api/src/modules/resend-webhook/resend-webhook.module.ts`

### Files Modified
- `apps/api/src/app.module.ts` — added ResendWebhookModule import
- `apps/api/package.json` — added svix dependency

### What's Left (Requires User Action)
All code is written and builds. The following deployment steps need the user's Resend credentials:

1. **Resend API Key**: User needs to create a "Sending access" key on resend.com/api-keys scoped to tinyops.cc domain → set as `RESEND_API_KEY` on Railway
2. **Resend Webhook**: After API is deployed, register webhook via Resend API/dashboard pointing to `https://api.tinyops.cc/webhooks/resend` → save the signing_secret as `RESEND_WEBHOOK_SECRET` on Railway
3. **Railway env vars**: Set `RESEND_API_KEY`, `RESEND_WEBHOOK_SECRET`, `EMAIL_ENABLED=true`, `EMAIL_FROM=TinyOps <noreply@tinyops.cc>`
4. **Database migration**: Apply migration 0019 to Railway PostgreSQL
5. **DNS check**: Verify DMARC record exists on GoDaddy for tinyops.cc
6. **Vercel check**: Verify /unsubscribe/[token] route resolves on tinyops.cc
7. **End-to-end test**: Send test emails, verify rendering + deliverability

## Implementation Complete

### Summary of Everything Built (Phases 1-10)

**packages/email/** (new package — 16 templates):
- Design system: dark-first tokens, 11 shared components (Layout with real hex-bolt logo, CtaButton, DataCard, InfoRow, AlertBox, StatusIndicator, MetricRow, MetricDisplay, CodeBlock, Divider, EmailLogo)
- Resend SDK client: sendEmail, sendTemplateEmail, EMAIL_ENABLED toggle, List-Unsubscribe headers
- Templates: welcome, team-invitation, approval-request, payment-failed (3 tiers), plan-change, daily-digest, pr-health-digest, approval-response, usage-limit, rule-alert, integration-issue, cost-guard-alert, deploy-safety-alert, policy-violation, invitation-reminder, integration-restored

**packages/db/** (3 new tables + 2 new columns):
- notification_preferences, notifications, unsubscribe_tokens
- emailBouncedAt + emailSuppressionReason on users table
- Migration 0019 generated

**apps/api/** (NotificationsModule — 12 new files):
- NotificationsService (central notify() with preference checks, suppression, routing)
- RecipientResolver (role-based per-category routing)
- SuppressionService (atomic Redis SET NX EX)
- EmailQueueService + EmailProcessor (BullMQ with retry/rate-limiting)
- DigestProcessor (timezone-aware hourly digest)
- PaymentFailureProcessor (Day 3/7/12 with templates)
- NotificationTriggerProcessor (bridges worker-main.ts process boundary)
- NotificationsController (6 REST endpoints + test notification)
- UnsubscribeController (4 public endpoints, no auth)
- ResendWebhookModule (Svix verification, bounce/complaint handling)

**apps/web/** (3 new pages/components + 7 API methods):
- NotificationCenter (bell icon, dropdown, category filters, motion design)
- /notifications full page (paginated, all categories)
- /unsubscribe/[token] public page (mobile-first, branded error state)
- NotificationsTab in Settings (auto-save, test notification button)
- 7 new API client methods

**Services modified:**
- team.service.ts — notify() for invitations, member-joined
- billing.service.ts — notify() for payment failures, downgrades
- approvals.service.ts — notify() for request/approve/deny
- integrations.service.ts — setup confirmation notification
- worker-main.ts — removed old digest/payment workers
- email.provider.ts — RESEND_API_KEY with fallback
- app.module.ts — BullModule.forRoot(), NotificationsModule, ResendWebhookModule
