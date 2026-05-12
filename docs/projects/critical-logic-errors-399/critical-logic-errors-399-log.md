# Critical Logic Errors #399 Implementation Log

## Session: 2026-05-12

### Work Completed

**Phase 1: Fix purgeUser Transaction Boundary (GDPR)**
- Added `DELETION_REQUEST_STATUS` constant to `packages/shared/src/constants/deletion-status.ts`
- Rewrote `purgeUser` in `deletion-purge.processor.ts` with transaction + FOR UPDATE lock
- Added FK cleanup (ownershipTransfers, dataExports) before user deletion
- Added throw-on-error to enable BullMQ retry
- Added `@OnWorkerEvent('failed')` handler for max retry exhaustion
- Configured exponential backoff in `deletion.module.ts`
- Updated all existing tests to match new behavior

**Phase 2: Fix Dunning Cron Logic (Revenue)**
- Injected Redis into `DunningVerificationCron` via `@Inject('REDIS')`
- Inverted skip logic: `daysSinceFailure < delay` (skip not-yet-due)
- Added in-memory `sentThisSweep` Set for QR-005 compliance
- Added Redis sent-tracking in `PaymentFailureProcessor`
- Added urgency context fields (isOverdue, daysSinceFailure, daysRemaining)
- Clear dunning sent keys on payment recovery in `billing.service.ts`

**Phase 3: Fix YAML Pattern for Slack Channels (UX)**
- Added `normalizeSlackChannel()` and `SLACK_CHANNEL_PATTERN` to shared
- Updated validation loop to normalize slackChannel before YAML check
- Changed default from `'#deploys'` to `'deploys'`
- Added Slack channel input with # adornment to deploy-safety settings page
- Updated `notification-preferences.tsx` sublabel display
- Updated `pack-onboarding.tsx` channel input with adornment pattern
- Fixed all 51 deploy-safety service tests (updated assertions)

**Phase 4: Fix Account Deletion Resend (Usability)**
- Fixed status check: now checks `!user.deletionConfirmToken` instead of `deletionStatus !== 'pending_deletion'`
- Added `hasActiveToken` and `tokenExpiresAt` to `AccountDeletionStatus` interface
- Added `resendDeletionEmail` method to frontend API client
- Fixed modal to call correct endpoint with loading state + toast
- Added `AwaitingConfirmationCard` component to danger-tab (API-driven, survives refresh)
- Updated modal props: `onEmailSent` → `onStatusChange`, added `userEmail`, `hasActiveToken`

### Files Modified
- `packages/shared/src/constants/deletion-status.ts` — added DELETION_REQUEST_STATUS
- `packages/shared/src/validation/deploy-safety-schema.ts` — added normalizeSlackChannel, SLACK_CHANNEL_PATTERN
- `apps/api/src/modules/deletion/deletion-purge.processor.ts` — rewrote purgeUser + added onFailed
- `apps/api/src/modules/deletion/deletion.module.ts` — added retry config
- `apps/api/src/modules/billing/dunning-verification.cron.ts` — inverted logic + Redis dedup
- `apps/api/src/modules/notifications/payment-failure.processor.ts` — sent-tracking + urgency
- `apps/api/src/modules/billing/billing.service.ts` — clear dunning keys on recovery
- `apps/api/src/modules/deploy-safety/deploy-safety.service.ts` — normalization + validation
- `apps/api/src/modules/account/account.service.ts` — fixed resend check + new fields
- `apps/web/src/app/(dashboard)/dashboard/deploy-safety/settings/page.tsx` — Slack input
- `apps/web/src/components/dashboard/notification-preferences.tsx` — sublabel fix
- `apps/web/src/components/onboarding/pack-onboarding.tsx` — adornment pattern
- `apps/web/src/components/settings/delete-account-modal.tsx` — correct endpoint + UX
- `apps/web/src/components/settings/danger-tab.tsx` — awaiting card
- `apps/web/src/lib/api-client.ts` — resendDeletionEmail + type update

### Tests Modified
- `apps/api/src/modules/deploy-safety/deploy-safety.service.test.ts` — updated assertions
- `apps/api/src/modules/deletion/deletion-purge.processor.test.ts` — updated for new flow

### Post-Review Fixes (from senior-review + audit + consumer-review)

**Fix 1: purgeUser FK deletes moved inside transaction**
- Moved `ownershipTransfers` and `dataExports` deletes inside the transaction (after FOR UPDATE lock)
- Added `purged` boolean return value to distinguish "purged" from "skipped"
- Email only sent when purge actually occurred
- Caller now checks return value before incrementing `usersDeleted`

**Fix 2: cancelAccountDeletion now handles awaiting-confirmation state**
- Added `deletionConfirmToken` to the select in `cancelAccountDeletion`
- Changed guard from `!== 'pending_deletion'` to `!== 'pending_deletion' && !user.deletionConfirmToken`
- Users with active token (status='active') can now cancel via the AwaitingConfirmationCard

**Fix 3: normalizeSlackChannel trim-first ordering**
- Changed from `value.replace(/^#+/, '').toLowerCase().trim()` to `value.trim().replace(/^#+/, '').toLowerCase()`
- Handles edge case: ` #deploys` (space before hash)

**Fix 4: pack-onboarding default channel without #**
- Changed default from `'#alerts'` to `'alerts'` (consistent with storage format)

### Verification
- TypeScript compiles: shared ✅, api ✅, web ✅
- Web build: Next.js ✅ (all routes compiled)
- Full test suite: 2048/2048 ✅ (104 test files)

### Commits
- (none — awaiting user instruction)

### Next Steps
- User review and commit when ready
