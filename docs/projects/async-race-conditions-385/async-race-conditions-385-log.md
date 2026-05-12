# Async Race Conditions #385 Implementation Log

## Session: 2026-05-11

### Work Completed

- **Phase 0**: Schema, shared types, and migration
  - Added `schedulerLastVerifiedAt` to rules schema
  - Added `prHealthLastRecoveryAt` to organizations schema
  - Added `SECURITY_ALERT` and `SEND_SECURITY_ALERT`/`SEND_DIGEST_EMAIL` to shared constants
  - Generated migration `0046_married_stark_industries.sql`

- **Phase 1**: Security alert silent failure fix (Bug #7)
  - Rewrote `security-alert.service.ts` to inject `NotificationsService` and `FailedOperationsService`
  - Moved `markAlerted` to after delivery confirmation
  - Added `failedOps.record()` on total failure + secondary in-app notification
  - Added `security_alert` category to `OperationGroupCard` labels/descriptions

- **Phase 2**: Rules scheduler status frontend hardening (Bug #1)
  - Updated `scheduler-retry.processor.ts` to emit `rule_recovered` notification and set `schedulerLastVerifiedAt`
  - Updated `rules.service.ts` to set `schedulerLastVerifiedAt` on successful registration
  - Updated rules page badge text to "Schedule failed" with tooltip

- **Phase 3**: PR-Health switch race condition fix (Bug #2)
  - Updated `startSwitch` to return `targetRepo` from Redis state on dedup path
  - Added stale-completion validation in frontend poll callback (3-stale threshold)

- **Phase 4**: PR-Health recovery counter fix (Bug #3)
  - Rewrote `attemptAutoRecovery` with atomic SQL increments, post-attempt counter update
  - Added `prHealthLastRecoveryAt` to `getDegradedOrgs` and `getPackStatus` queries
  - Updated `monitoring-degraded-banner.tsx` with `lastRecoveryAt` prop and relative timestamp
  - Updated `PackStatus` interface and page props

- **Phase 5**: Org scan semaphore fix (Bug #4) + interval guard (Bug #5)
  - Added `slotAcquired` boolean — `releaseSlot()` only called if slot was acquired
  - Wrapped cleanup interval callback body in try-catch
  - Added partial scan indicator to `health-score-gauge.tsx` with accessible markup

- **Phase 6**: Digest email per-member tracking (Bug #6)
  - Injected `FailedOperationsService` into `PrHealthDigestService`
  - Replaced `sentCount` with `successfulMembers`/`failedMembers` arrays
  - Only marks findings as alerted if at least one email succeeds
  - Records failures to `failedOperations` + sends in-app notification for failed recipients
  - Writes three-state delivery log (`sent`/`partial`/`failed`)
  - Updated `digest-status` endpoint to include `lastDeliveryStatus`
  - Updated `delivery-log.tsx` with amber dot for partial status + tooltip

### Test Fixes
- Added `notificationDeliveryLog` mock to `pr-health-digest.service.test.ts` and `pr-health.controller.test.ts`
- Added `FAILED_OP_CATEGORIES`/`FAILED_OP_OPERATIONS` to shared mock
- Added `FailedOperationsService` mock to digest service constructor
- Updated `startSwitch` dedup test expectation to include `targetRepo`
- Added `lastRecoveryAt` to `getPackStatus` mock in service test
- Updated digest-status test to expect `lastDeliveryStatus`

### Verification
- TypeScript: 0 errors (API + Web)
- Tests: 109/109 passing (PR-health module), 12/12 (recovery processor), 29/29 (digest)
- Pre-existing failures: 7 in `deletion-status.guard.test.ts` (unrelated `DELETION_STATUS` import)
