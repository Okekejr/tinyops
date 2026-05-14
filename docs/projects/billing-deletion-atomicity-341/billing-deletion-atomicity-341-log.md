# Billing & Deletion Atomicity Implementation Log

## Session: 2026-05-07

### Starting Point
- No prior implementation work — starting fresh from the approved plan
- Plan has been through 3 review iterations + audit with all findings fixed
- Branch: `feature/issue-341`

### Work Completed

#### Phase 1: Billing Downgrade Transaction
- Modified: `apps/api/src/modules/billing/billing.service.ts`
  - Wrapped plan downgrade + rule disabling in `db.transaction()`
  - Active rules query moved inside transaction for snapshot consistency
  - Billing event logging and notifications remain outside transaction
  - Added subscription.id to logBillingEvent call

#### Phase 2: Org Deletion Reordering
- Modified: `apps/api/src/modules/organizations/organizations.service.ts`
  - Reordered: DB commit FIRST (wrapped in transaction), then Stripe cancel
  - Added compensation: revert DB on Stripe failure, FATAL log on double-failure
  - Emails sent via `.catch()` (non-blocking)
- Modified: `apps/api/src/modules/billing/billing.service.ts`
  - Added `cancelSubscriptionIdempotent()` — checks status before cancel, handles already-cancelled/missing
- Modified: `apps/api/src/modules/deletion/deletion-purge.processor.ts`
  - Added `sql` import
  - `purgeOrganization` now uses `db.transaction()` with `FOR UPDATE` lock
  - Re-checks `deletion_status` after acquiring lock to prevent race

#### Phase 3: Execution-Time Safety Net
- Modified: `apps/api/src/modules/engine/executor.service.ts`
  - Added imports: `RULE_MODES`, `organizations`, `and`, `asc`, `inArray`
  - Added `orgPlanCache` (Map with 30s TTL) and `getOrgPlanCached()`
  - Added `checkRulePlanCompliance()` — counts active rules, checks against plan limit
  - Auto-disables excess rules and notifies author (with null-guard)
  - Inserted compliance check between disabled-check and execution-limit-check

#### Phase 4: Org-Level Deletion Guard
- Created: `apps/api/src/modules/auth/guards/org-deletion-status.guard.ts`
  - Caches org deletion status (30s TTL)
  - Blocks POST/PUT/PATCH/DELETE with `ORG_PENDING_DELETION` code
  - Respects `@Public()` (via `IS_PUBLIC_KEY`) and `@SkipOrgDeletionCheck()`
- Created: `apps/api/src/modules/auth/decorators/skip-org-deletion-check.decorator.ts`
- Modified: `apps/api/src/app.module.ts` — registered as 3rd global guard (after JWT + DeletionStatus)
- Modified: `apps/api/src/modules/organizations/organizations.controller.ts`
  - Added `@SkipOrgDeletionCheck()` to cancel-deletion endpoint

#### Phase 5: Concurrent Webhook Protection
- Modified: `apps/api/src/modules/billing/stripe-webhook.service.ts`
  - Added `@InjectQueue('stripe-webhooks')` to constructor
  - Refactored: extracted `processEvent()` (public), `processEventWithDedup()` (private), `extractOrgId()` (private)
  - `handleEvent` now routes through queue when `WEBHOOK_QUEUE_ENABLED=true`
  - Queue-add failures fall back to synchronous inline processing
- Created: `apps/api/src/modules/billing/stripe-webhook.processor.ts`
  - `concurrency: 5`, Redis SETNX per-org lock (30s TTL)
  - Lock failure throws → BullMQ retries with exponential backoff
- Modified: `apps/api/src/modules/billing/billing.module.ts`
  - Registered `stripe-webhooks` queue and StripeWebhookProcessor
- Modified: `apps/api/src/common/app-config.ts`
  - Added `webhookQueueEnabled` getter

#### Phase 6: Frontend — Rules Downgrade Visibility
- Modified: `apps/web/src/app/(dashboard)/rules/page.tsx`
  - Added `disabledByDowngrade?: boolean` to `RuleRow` interface
  - Added `PauseCircle` import from lucide-react
  - Added amber "Paused (plan limit)" badge for downgrade-disabled rules
  - Differentiated opacity: user-disabled = 50%, downgrade-disabled = 70% + warning bg tint
  - Added `?filter=downgraded` query param support to pre-filter rules list

#### Phase 7: Frontend — Deletion Flow Enhancements
- Modified: `apps/web/src/components/settings/delete-organization-modal.tsx`
  - Added 4th step: `'processing'` between confirm and success
  - Added `processingStatus` and `retryCount` state
  - Extracted `performDeletion()` from `handleDelete()`
  - Added `handleRetry()` with retry counter
  - Processing step shows spinner (loading) or error with retry + close (failed)
  - After 2 retries, shows "contact support" escalation
- Modified: `apps/web/src/lib/error-toast.ts`
  - Added `ORG_PENDING_DELETION` 403 handler with "Cancel deletion" action
- Created: `apps/web/src/contexts/org-deletion-context.tsx`
  - Context provider for org deletion blocker state
- Created: `apps/web/src/components/org-deletion-blocker-alert.tsx`
  - Non-dismissible alert component for org pending deletion

#### Phase 8: Rule Re-Prioritization (Service Layer)
- Modified: `apps/api/src/modules/rules/rules.service.ts`
  - Added imports: `organizations`, `inArray`, `not`, `RULE_MODES`
  - Added `prioritizeForDowngrade()` — batched restore/disable by mode group (QR-001 compliant)
  - Added `restoreDowngradedRules()` — bulk restore all downgraded rules
- Modified: `apps/api/src/modules/rules/rules.controller.ts`
  - Added `POST /rules/prioritize` and `POST /rules/restore-downgraded`

#### Phase 9: Billing Events Endpoint
- Already existed at `GET /billing/events` with cursor pagination — no changes needed

#### Phase 10: Admin Reconciliation
- Modified: `apps/api/src/modules/billing/billing.service.ts`
  - Added `getReconciliationMismatches()` with 60s total timeout + 100ms per-org throttle
  - Added `resolveReconciliationMismatch()` with notification and billing event logging
- Created: `apps/api/src/modules/billing/billing-reconciliation.cron.ts`
  - Daily 3AM cron job — calls `getReconciliationMismatches()` and logs results
- Modified: `apps/api/src/modules/billing/billing.module.ts`
  - Registered BillingReconciliationCron
- Modified: `apps/api/src/modules/billing/billing.controller.ts`
  - Added `GET /admin/reconciliation/mismatches` and `POST /admin/reconciliation/resolve` (owner-only)

### Decisions Made
- Used `RULE_MODES.SHADOW` as fallback for null `previousMode` (no OBSERVE mode exists in codebase)
- Used owner-level role guard for admin reconciliation (no SuperAdminGuard exists)
- Billing events endpoint already existed — no duplication needed
- Used React Context (not zustand) for org deletion blocker — matches existing codebase pattern
- Used `(error.code as string)` cast for ORG_PENDING_DELETION check since it's not in ErrorCode enum
- Used "danger" button variant instead of "destructive" (latter doesn't exist in design system)

### Issues Encountered
- `RULE_MODES.OBSERVE` doesn't exist → used `RULE_MODES.SHADOW` as safe default
- Duplicate method names in billing controller → renamed admin endpoints
- Button component lacks `asChild` prop → used plain Link instead
- `ORG_PENDING_DELETION` not in ErrorCode enum → used string cast for comparison
- Pre-existing TS errors in enforcement-gap and policies/new files — unrelated, not fixed

### TypeScript Verification
- `pnpm --filter @tinyops/api exec tsc --noEmit` — clean (no errors in modified files)
- `pnpm --filter @tinyops/web exec tsc --noEmit` — clean (no errors in modified files)
- Pre-existing errors only in: enforcement-gap, policies/gaps, policies/new

### Next Steps
- Write unit tests for phases 1-5
- Frontend components for phases 6 (DowngradeSyncBanner, RestoreRulesModal) and 8 (RulePrioritizationSheet) — deferred to separate session as they're UX polish
- Integration tests
