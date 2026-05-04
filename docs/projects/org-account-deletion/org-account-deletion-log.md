# Org & Account Deletion Implementation Log

## Session: 2026-05-04

### Phase 1: Schema Migration — COMPLETE
- Modified 8 schema files, created deletion-requests table, whereActive helper
- Generated migration 0031_dizzy_firebrand.sql

### Phase 2: Transfer Ownership UI + Email Templates — COMPLETE
- Rewrote danger-tab.tsx with functional Transfer Ownership
- Created 5 email templates + registered in index

### Phase 3: Organization Deletion — COMPLETE
- Backend: 4 new endpoints (stats, deletion-status, delete, cancel-deletion)
- Frontend: DeleteOrganizationModal, DeletionPendingCard, DeletionBanner, danger-tab wired up

### Phase 4: Account Deletion — COMPLETE
- Backend: AccountService + AccountController (4 endpoints), JwtGuard as APP_GUARD, DeletionStatusGuard, @Public() on 9 endpoint groups
- Frontend: DeleteAccountModal, AccountDeletionPendingCard, confirm-deletion page, danger-tab wired up

### Phase 5: Hard Purge Worker — COMPLETE

**Work Completed:**
- Created `apps/api/src/modules/deletion/deletion-purge.processor.ts`:
  - Extends WorkerHost with `@Processor('deletion-purge', { concurrency: 1, lockDuration: 300_000 })`
  - Finds expired orgs (`pending_deletion` + `scheduledFor <= now`)
  - `purgeOrganization()`: cleans failedAuditEvents, marks deletion_requests completed, hard-deletes org row (cascades handle rest)
  - Finds expired users (`pending_deletion` + `scheduledFor <= now`)
  - `purgeUser()`: safety check for owned orgs (throws if still owner), marks deletion_requests completed, hard-deletes user row (SET NULL FKs handle references), queues completion email
  - Error isolation: each org/user in try/catch, errors collected in results
  - Full structured logging with pino
- Created `apps/api/src/modules/deletion/deletion-purge.scheduler.ts`:
  - OnModuleInit registers repeatable job: `0 4 * * *` (daily 4 AM UTC)
  - Cleans up old repeatable jobs before re-registering
  - Retains 30 completed / 60 failed jobs
- Created `apps/api/src/modules/deletion/deletion.module.ts`:
  - Imports BullModule.registerQueue('deletion-purge') + NotificationsModule
  - Provides DeletionPurgeProcessor + DeletionPurgeScheduler
- Updated `apps/api/src/app.module.ts`: added DeletionModule

**Builds verified:** API builds clean (zero new TS errors), lint has 0 errors (1 pre-existing warning)

---

## Implementation Summary (All 5 Phases Complete)

### Files Created (17 new files)
**Backend:**
- `apps/api/src/modules/account/account.service.ts`
- `apps/api/src/modules/account/account.controller.ts`
- `apps/api/src/modules/account/account.module.ts`
- `apps/api/src/modules/auth/decorators/public.decorator.ts`
- `apps/api/src/modules/auth/decorators/skip-deletion-check.decorator.ts`
- `apps/api/src/modules/auth/guards/deletion-status.guard.ts`
- `apps/api/src/modules/deletion/deletion-purge.processor.ts`
- `apps/api/src/modules/deletion/deletion-purge.scheduler.ts`
- `apps/api/src/modules/deletion/deletion.module.ts`

**Frontend:**
- `apps/web/src/components/settings/delete-organization-modal.tsx`
- `apps/web/src/components/settings/delete-account-modal.tsx`
- `apps/web/src/components/settings/deletion-pending-card.tsx`
- `apps/web/src/components/settings/account-deletion-pending-card.tsx`
- `apps/web/src/components/layout/deletion-banner.tsx`
- `apps/web/src/app/account/confirm-deletion/page.tsx`

**Shared:**
- `packages/db/src/schema/deletion-requests.ts`
- `packages/db/src/helpers/soft-delete.ts`

**Email:**
- `packages/email/src/templates/org-deletion-initiated.tsx`
- `packages/email/src/templates/org-deletion-cancelled.tsx`
- `packages/email/src/templates/account-deletion-confirm.tsx`
- `packages/email/src/templates/account-deletion-complete.tsx`
- `packages/email/src/templates/ownership-transferred.tsx`

### Files Modified (20 files)
- `packages/db/src/schema/organizations.ts` — 6 new columns
- `packages/db/src/schema/users.ts` — 5 new columns
- `packages/db/src/schema/audit-events.ts` — nullable actorId + SET NULL
- `packages/db/src/schema/approvals.ts` — nullable requestedBy/responderId + SET NULL
- `packages/db/src/schema/team-invitations.ts` — nullable invitedBy + SET NULL
- `packages/db/src/schema/policy-overrides.ts` — nullable requestedBy + SET NULL on both FKs
- `packages/db/src/schema/freeze-windows.ts` — SET NULL on createdBy
- `packages/db/src/schema/rules.ts` — SET NULL on createdBy/updatedBy
- `packages/db/src/schema/index.ts` — added deletionRequests export
- `packages/db/src/index.ts` — added whereActive export
- `packages/email/src/index.ts` — registered 5 templates
- `apps/api/src/app.module.ts` — APP_GUARD + AccountModule + DeletionModule
- `apps/api/src/modules/auth/guards/jwt.guard.ts` — @Public() support
- `apps/api/src/modules/organizations/organizations.service.ts` — 4 new methods
- `apps/api/src/modules/organizations/organizations.controller.ts` — 4 new endpoints
- `apps/api/src/modules/organizations/organizations.module.ts` — new imports
- `apps/api/src/modules/billing/billing.service.ts` — cancelSubscription + email suppression
- `apps/api/src/health.controller.ts` + 6 other controllers — @Public() decorator
- `apps/web/src/components/settings/danger-tab.tsx` — full rewrite
- `apps/web/src/components/ui/motion.tsx` — stepForward preset
- `apps/web/src/lib/api-client.ts` — 8 new methods
- `apps/web/src/app/(dashboard)/layout.tsx` — DeletionBanner
- `apps/web/src/app/globals.css` — deletion-pulse animation
