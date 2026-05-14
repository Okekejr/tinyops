# Lifecycle Emails Implementation Log

## Session: 2026-05-14

### Work Completed
- Phase 1: Database Schema & Shared Constants
  - Created: `packages/db/src/schema/lifecycle-emails.ts`
  - Modified: `packages/db/src/schema/index.ts` (export)
  - Modified: `packages/shared/src/constants/notification-categories.ts` (ONBOARDING category)
  - Modified: `apps/api/src/modules/notifications/constants.ts` (default preference)
  - Modified: `apps/api/src/common/queue-config.ts` (LIFECYCLE_EMAILS queue)
  - Modified: `apps/api/src/common/app-config.ts` (internalApiSecret getter)
  - Created: `apps/api/src/modules/lifecycle/lifecycle.constants.ts`
  - Generated migration: `packages/db/src/migrations/0049_aromatic_george_stacy.sql`

- Phase 2: User State Derivation Service
  - Created: `apps/api/src/modules/lifecycle/lifecycle-state.service.ts`

- Phase 3: Email Pipeline Extension (Resend Tags)
  - Modified: `packages/email/src/client.ts` (tags in SendEmailOptions, SendTemplateEmailOptions, passthrough)
  - Modified: `apps/api/src/modules/notifications/email-queue.service.ts` (tags in EmailJobData)
  - Modified: `apps/api/src/modules/notifications/email.processor.ts` (pass tags to sendTemplateEmail)
  - Modified: `apps/api/src/modules/resend-webhook/resend-webhook.service.ts` (lifecycle engagement tracking)

- Phase 4: Lifecycle Processor & Send Service
  - Created: `apps/api/src/modules/lifecycle/lifecycle-email.processor.ts`
  - Created: `apps/api/src/modules/lifecycle/lifecycle-email.service.ts`

- Phase 5: Scheduling Service & Sequence Lifecycle
  - Created: `apps/api/src/modules/lifecycle/lifecycle-scheduler.service.ts`
  - Created: `apps/api/src/modules/lifecycle/lifecycle-orphan.scheduler.ts`
  - Created: `apps/api/src/modules/lifecycle/lifecycle.controller.ts`
  - Modified: `apps/web/src/lib/auth.ts` (lifecycle trigger in jwt callback for both auth flows)

- Phase 6: Email Templates
  - Modified: `packages/email/src/templates/welcome.tsx` (enhanced per UX review)
  - Created: `packages/email/src/templates/lifecycle-activation.tsx`
  - Created: `packages/email/src/templates/lifecycle-value-demo.tsx`
  - Created: `packages/email/src/templates/lifecycle-case-study.tsx`
  - Created: `packages/email/src/templates/lifecycle-upgrade-offer.tsx`
  - Modified: `packages/email/src/index.ts` (template imports, exports, registry)

- Phase 7: Stripe Promo Codes
  - Created: `apps/api/src/modules/lifecycle/lifecycle-promo.service.ts`

- Phase 8: Middleware Fix & Module Wiring
  - Modified: `apps/web/src/middleware.ts` (preserve query params in callbackUrl)
  - Created: `apps/api/src/modules/lifecycle/lifecycle-event.listener.ts`
  - Created: `apps/api/src/modules/lifecycle/lifecycle.module.ts`
  - Modified: `apps/api/src/app.module.ts` (register LifecycleModule)
  - Modified: `apps/api/src/modules/notifications/notifications.service.ts` (EventEmitter2 + emit)
  - Modified: `apps/api/src/modules/account/account.service.ts` (EventEmitter2 + emit)

### Verification
- TypeScript compiles clean across: @tinyops/db, @tinyops/shared, @tinyops/email, @tinyops/api, @tinyops/web
- Lint passes on: @tinyops/db, @tinyops/shared
- Migration SQL generated correctly with unique constraint and indexes

### Decisions Made
- Used `isNewGitHubUser` flag in jwt callback rather than modifying the `!existingUser` condition directly
- Welcome template enhanced in-place (keeps `'welcome'` registry key) per plan spec
- API lint has pre-existing ESM config issue (not caused by lifecycle changes)

### Next Steps
- Run existing test suites to verify no regressions
- Apply migration to local DB (requires DATABASE_URL)
- No commit/push until user explicitly says so
