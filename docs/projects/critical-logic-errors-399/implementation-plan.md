## AI Context Summary

- **Purpose**: Fix four critical logic bugs in billing dunning, account deletion, deploy-safety validation, and GDPR data purge — with full UX/consumer improvements
- **Use When**: Implementing issue #399 fixes across backend and frontend
- **Key Components**: dunning-verification.cron.ts, account.service.ts, deploy-safety.service.ts, deploy-safety-schema.ts, deletion-purge.processor.ts, delete-account-modal.tsx, notification-preferences.tsx, deploy-safety settings page
- **Critical Dependencies**: BullMQ, Drizzle ORM transactions (raw SQL for FOR UPDATE), Zod validation, NotificationsService, EmailQueueService, IORedis
- **Common Patterns**: Transaction wrapping via `tx.execute(sql\`...\`)` (purgeOrganization pattern), input normalization, status state machines, `toast.success()` from sonner
- **Related Files**: docs/context/quality-rules.md, packages/shared/src/constants/deletion-status.ts, packages/shared/src/validation/deploy-safety-schema.ts

# Issue #399: Critical Logic Errors — Implementation Plan

## Skills To Be Used

- **manage-tests**: Phases 1-4 (unit tests for each bug fix, integration tests for deletion flow)

## Overview

Four distinct logic bugs prevent intended user flows from working correctly. Each has direct business impact (revenue loss, GDPR liability, blocked users, broken features). This plan fixes all four bugs with full UX improvements incorporating findings from Business Architect, UX Strategist, and Consumer Advocate reviews.

## Current State Analysis

### Bug 1: Dunning Cron Drops Overdue Reminders
**File**: `apps/api/src/modules/billing/dunning-verification.cron.ts:63`

The verification cron runs every 6 hours to ensure all past-due orgs have their dunning email jobs in BullMQ. Line 63: `if (daysSinceFailure >= delay) continue;` skips emails whose scheduled day has already passed. If BullMQ loses a job (Redis restart, eviction) and the cron runs after the scheduled day, the email is permanently lost.

**Impact**: Day-3 and day-7 reminders silently vanish. Dunning emails recover 20-40% of failed payments — lost reminders = lost revenue.

### Bug 2: Account Deletion Resend Requires Wrong Status
**File**: `apps/api/src/modules/account/account.service.ts:317`

`resendDeletionEmail()` checks `user.deletionStatus !== 'pending_deletion'`, but `pending_deletion` is only set AFTER the user clicks the confirmation link. Between request and confirm, status remains `active`. Additionally, the frontend (`delete-account-modal.tsx:84`) calls `apiClient.requestAccountDeletion()` for resends instead of `apiClient.resendDeletionEmail()`.

**Impact**: Users who lose the initial email are permanently stuck — cannot resend, cannot proceed.

### Bug 3: YAML Pattern Blocks Slack Channels
**File**: `packages/shared/src/validation/deploy-safety-schema.ts:3`

`YAML_UNSAFE_PATTERN = /[\n"#]|:\s/` rejects `#` in all string fields. But Slack channels universally start with `#`. The system's own default is `'#deploys'` (deploy-safety.service.ts fallback). Users cannot configure what the system itself uses.

**Impact**: First-touch failure for deploy-safety configuration. Product appears broken.

### Bug 4: purgeUser Lacks Transaction Boundary
**File**: `apps/api/src/modules/deletion/deletion-purge.processor.ts:137-176`

`purgeUser` updates `deletionRequests.status = 'completed'` (line 149) BEFORE deleting the user (line 164). If the delete fails, the request is marked complete but data persists. Unlike `purgeOrganization` (which uses `db.transaction()` with raw SQL `FOR UPDATE`), `purgeUser` has no transaction wrapper.

**Impact**: GDPR Article 17 violation. Failed purges are never retried. Regulatory fine risk (4% annual revenue).

### Key Discoveries:
- `purgeOrganization` (lines 105-134) uses `tx.execute(sql\`SELECT ... FOR UPDATE LIMIT 1\`)` — NOT Drizzle's `.for()` method. `purgeUser` must use the same raw SQL pattern.
- Payment failure processor calculates `retryDate` from current time (line 88-91), making late-sent emails show incorrect future dates
- Frontend `handleResend` (modal line 84) calls `requestAccountDeletion()` not `resendDeletionEmail()` — separate frontend bug
- `resendDeletionEmail` method is confirmed MISSING from `apps/web/src/lib/api-client.ts` — must be added
- Test at `deploy-safety.service.test.ts:193` asserts the broken behavior (rejecting `#deploys`) — must be updated
- `deletionRequests.status` currently only has `'pending' | 'completed' | 'cancelled'` — no failed state
- `showSuccessToast` does NOT exist in the codebase — use `toast.success()` from `sonner` (52 files already use it)
- `notification-preferences.tsx` has NO text input for Slack channel — it only shows a toggle with sublabel
- Slack channel input currently lives in `pack-onboarding.tsx` (lines 479-490), NOT in deploy-safety settings page
- `BillingService` already injects Redis via `@Inject('REDIS') private readonly redis: IORedis | null` (line 69)
- `DunningVerificationCron` does NOT inject Redis — only the queue. Must add Redis injection.
- Queue registration for `deletion-purge` is in `apps/api/src/modules/deletion/deletion.module.ts` (line 9)
- `dunning-verification.cron.test.ts` does NOT exist — must be CREATED as a new file
- `cancelAccountDeletion` already exists in `api-client.ts:144` — can reuse for cancel from awaiting card
- `paymentFailedAt` IS reset to null in `handlePaymentSucceeded()` (confirmed in billing.service.ts) — timeline resets correctly
- Slack API `chat.postMessage` accepts channels with or without `#` prefix, and also accepts channel IDs. The stored value should be without `#`; display adds it back.
- `account-deletion-complete` email template only uses data passed in `data` object (email, requestDate, appUrl) — no user lookup after deletion

## What We're NOT Doing

- No new database tables or migrations (only adding a status value to existing varchar column)
- No email template redesigns (existing templates handle the content)
- No Slack API integration for channel verification (future enhancement)
- No admin dashboard for deletion monitoring (future enhancement)
- No changes to the billing reconciliation cron (separate system)
- No changes to org deletion flow (already correct with transactions)

## Implementation Approach

Fix in priority order (GDPR risk → revenue → UX → usability), with each phase being independently shippable:

1. **Phase 1** (P0): Fix purgeUser transaction boundary + add failed status + user notification ✅
2. **Phase 2** (P1): Fix dunning cron logic + deduplication guard + late-email urgency ✅
3. **Phase 3** (P2): Fix YAML pattern + normalize Slack channel input + add channel input field ✅
4. **Phase 4** (P3): Fix deletion resend status check + frontend endpoint + awaiting state UX ✅

Each phase includes backend fix, test updates, and any necessary frontend changes.

---

## Phase 1: Fix purgeUser Transaction Boundary (GDPR)

### Overview
Wrap `purgeUser` in a transaction using raw SQL `FOR UPDATE` (matching `purgeOrganization` pattern exactly), fix operation ordering within the transaction, add `'failed'` status for deletion requests, throw on errors to trigger BullMQ retry, and send a user-facing email when purge fails after max retries.

### Implementation:

#### 1. Add 'failed' status constant
**File**: `packages/shared/src/constants/deletion-status.ts`
**Changes**: Add `DELETION_REQUEST_STATUS` constant and export it. All code in this plan MUST reference these constants instead of raw strings (per QR-012).

```typescript
export const DELETION_REQUEST_STATUS = {
  PENDING: 'pending',
  COMPLETED: 'completed',
  CANCELLED: 'cancelled',
  FAILED: 'failed',
} as const;

export type DeletionRequestStatus = (typeof DELETION_REQUEST_STATUS)[keyof typeof DELETION_REQUEST_STATUS];
```

#### 2. Fix purgeUser with transaction boundary (raw SQL FOR UPDATE)
**File**: `apps/api/src/modules/deletion/deletion-purge.processor.ts`
**Changes**: Replace the current `purgeUser` method (lines 137-177). Use `tx.execute(sql\`...\`)` for the FOR UPDATE lock — matching the established pattern in `purgeOrganization` (lines 110-112). Order operations: lock → delete user → mark completed (within same transaction — ordering is for readability/convention consistency; atomicity is guaranteed by the transaction regardless of order).

Update the imports at the top of the file (lines 1-4):
```typescript
import { Processor, WorkerHost, OnWorkerEvent } from '@nestjs/bullmq';
import { Job } from 'bullmq';
import { getDb, organizations, users, failedAuditEvents, deletionRequests, ownershipTransfers, dataExports } from '@tinyops/db';
import { eq, and, lte, sql, inArray, or } from 'drizzle-orm';
```
Import `DELETION_REQUEST_STATUS` from shared constants:
```typescript
import { DELETION_REQUEST_STATUS } from '@tinyops/shared';
```

Replace lines 137-177 with:

```typescript
private async purgeUser(user: { id: string; email: string; deletionRequestedAt: Date | null }) {
  const db = getDb();

  const ownedOrgs = await db
    .select({ id: organizations.id })
    .from(organizations)
    .where(eq(organizations.ownerId, user.id))
    .limit(1);

  if (ownedOrgs.length > 0) {
    throw new Error(`Cannot purge user ${user.id}: still owns org(s)`);
  }

  // Clean up FK references that would block user deletion
  // (ownership_transfers and data_exports reference users without ON DELETE CASCADE)
  await db.delete(ownershipTransfers).where(
    or(eq(ownershipTransfers.fromUserId, user.id), eq(ownershipTransfers.toUserId, user.id)),
  );
  await db.delete(dataExports).where(eq(dataExports.requestedBy, user.id));

  const userEmail = user.email;
  const requestDate = user.deletionRequestedAt
    ? new Date(user.deletionRequestedAt).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })
    : 'Unknown';

  await db.transaction(async (tx) => {
    const [locked] = await tx.execute(
      sql`SELECT id FROM deletion_requests WHERE entity_id = ${user.id} AND entity_type = 'user' AND status = ${DELETION_REQUEST_STATUS.PENDING} FOR UPDATE LIMIT 1`,
    );

    if (!locked) {
      log.info({ userId: user.id }, 'No pending deletion request for user — skipping purge');
      return;
    }

    await tx.delete(users).where(eq(users.id, user.id));

    await tx.update(deletionRequests).set({
      status: DELETION_REQUEST_STATUS.COMPLETED,
      completedAt: new Date(),
    }).where(and(
      eq(deletionRequests.entityId, user.id),
      eq(deletionRequests.entityType, 'user'),
      eq(deletionRequests.status, DELETION_REQUEST_STATUS.PENDING),
    ));
  });

  try {
    await this.emailQueue.queueEmail({
      to: userEmail,
      subject: 'Your TinyOps account has been deleted',
      templateId: 'account-deletion-complete',
      data: { email: userEmail, requestDate, appUrl: appConfig.frontendUrl },
      notificationId: null,
    });
  } catch (emailErr) {
    log.error({ err: emailErr, userId: user.id }, 'Deletion confirmation email failed — user IS deleted');
  }
}
```

**Key differences from previous version:**
- Uses `tx.execute(sql\`...\`)` for FOR UPDATE (matches purgeOrganization exactly)
- `.limit(1)` on ownedOrgs query (fixes QR-002 violation)
- Checks lock result before proceeding (idempotency guard for retries)
- Uses `DELETION_REQUEST_STATUS` constants (fixes QR-012)
- Uses `log.error` not `log.warn` for email failures (fixes QR-009)
- Email template only uses passed data (email, requestDate, appUrl) — no user lookup post-deletion

#### 3. Make processor throw on errors to enable BullMQ retry
**File**: `apps/api/src/modules/deletion/deletion-purge.processor.ts`
**Changes**: After the processing loop (after line 101), throw if errors exist so BullMQ retries the job. Note: retries re-process the entire batch, but idempotency guards (the `FOR UPDATE` + status check) ensure already-completed items are no-ops.

After `log.info(results, 'Deletion purge completed');` add:

```typescript
if (results.errors.length > 0) {
  const summary = results.errors.map(e => `${e.type}:${e.id}`).join(', ');
  throw new Error(`Purge incomplete: ${results.errors.length} failure(s) [${summary}]`);
}
```

#### 4. Configure BullMQ retry for deletion-purge queue
**File**: `apps/api/src/modules/deletion/deletion.module.ts` (line 9)
**Changes**: Add retry configuration with exponential backoff to the existing queue registration.

```typescript
BullModule.registerQueue({
  name: 'deletion-purge',
  defaultJobOptions: {
    attempts: 5,
    backoff: { type: 'exponential', delay: 3600000 },
    removeOnComplete: { count: 50 },
    removeOnFail: { count: 100 },
  },
})
```

#### 5. Handle final retry exhaustion — notify user and mark failed
**File**: `apps/api/src/modules/deletion/deletion-purge.processor.ts`
**Changes**: Add an `@OnWorkerEvent('failed')` handler. When all retries are exhausted (`job.attemptsMade >= job.opts.attempts`), mark deletion requests as `'failed'` and send a notification email to the user explaining the delay.

```typescript
@OnWorkerEvent('failed')
async onFailed(job: Job | undefined, error: Error, prev: string) {
  if (!job) return;
  const maxAttempts = job.opts.attempts ?? 5;
  if (job.attemptsMade >= maxAttempts) {
    log.error(
      { error: error.message, attemptsMade: job.attemptsMade },
      'Deletion purge exhausted all retries — manual intervention required',
    );

    // Scope to entities that failed in THIS job's last run (parsed from error message)
    const failedEntityIds = this.parseFailedEntityIds(error.message);
    if (failedEntityIds.length === 0) return;

    const db = getDb();
    const pendingRequests = await db
      .select({ id: deletionRequests.id, entityId: deletionRequests.entityId, entityType: deletionRequests.entityType })
      .from(deletionRequests)
      .where(and(
        eq(deletionRequests.status, DELETION_REQUEST_STATUS.PENDING),
        inArray(deletionRequests.entityId, failedEntityIds),
      ))
      .limit(100);

    if (pendingRequests.length > 0) {
      await db.update(deletionRequests).set({
        status: DELETION_REQUEST_STATUS.FAILED,
      }).where(
        inArray(deletionRequests.id, pendingRequests.map(r => r.id)),
      );
    }
  }
}

private parseFailedEntityIds(errorMessage: string): string[] {
  // Error format from step 3: "Purge incomplete: 2 failure(s) [user:abc123, org:def456]"
  const match = errorMessage.match(/\[([^\]]+)\]/);
  if (!match) return [];
  return match[1].split(',').map(s => s.trim().split(':')[1]).filter(Boolean);
}
```

#### 6. Send user-facing email on purge failure after max retries
**File**: `apps/api/src/modules/deletion/deletion-purge.processor.ts`
**Changes**: Within the `onFailed` handler above, after marking requests as failed, queue a "deletion-delayed" email to affected users. Use the existing `system-alert` template with appropriate messaging.

Add after the status update in step 5:

```typescript
for (const req of pendingRequests.filter(r => r.entityType === 'user')) {
  const [user] = await db.select({ email: users.email }).from(users).where(eq(users.id, req.entityId)).limit(1);
  if (user?.email) {
    await this.emailQueue.queueEmail({
      to: user.email,
      subject: 'Update on your account deletion request',
      templateId: 'system-alert',
      data: {
        title: 'Your deletion request needs more time',
        body: 'We encountered an issue processing your account deletion. Our team has been automatically notified and will resolve this shortly. Your data will be fully removed — no action is needed from you.',
        appUrl: appConfig.frontendUrl,
      },
      notificationId: null,
    }).catch(err => log.error({ err, userId: req.entityId }, 'Failed to send deletion delay email'));
  }
}
```

### Tests (write alongside implementation — TDD):

**File to CREATE**: `apps/api/src/modules/deletion/deletion-purge.processor.test.ts`

#### Unit Tests:
- `purgeUser`: Verify raw SQL `FOR UPDATE` lock is called on `deletion_requests` table
- `purgeUser`: Verify `db.delete(users)` is called within the transaction
- `purgeUser`: Verify `deletionRequests.status` set to `DELETION_REQUEST_STATUS.COMPLETED` within transaction
- `purgeUser`: Verify if `db.delete(users)` throws, entire transaction rolls back (status remains `PENDING`)
- `purgeUser`: Verify email is sent OUTSIDE transaction (fire-and-forget after commit)
- `purgeUser`: Verify email failure logged at ERROR level (QR-009)
- `purgeUser`: Verify `.limit(1)` on ownedOrgs query (QR-002)
- `purgeUser`: Verify lock-miss returns early (idempotency for retries)
- `process()`: Verify job throws when `results.errors.length > 0` (triggers BullMQ retry)
- `onFailed`: Verify status marked as `FAILED` after max retries
- `onFailed`: Verify user email sent on final failure

#### Integration Tests:
- Full purge flow: user with valid request → deleted → status completed → email queued
- Partial failure: user deletion fails (FK constraint) → status remains pending → job throws → retryable
- Retry idempotency: already-completed user purge → lock-miss → no-op

### Success Criteria:

#### Automated Verification:
- [ ] `purgeUser` wrapped in `db.transaction()` with raw SQL FOR UPDATE (matching purgeOrganization)
- [ ] `DELETION_REQUEST_STATUS` constants used throughout (no raw strings)
- [ ] `.limit(1)` on ownedOrgs query
- [ ] `log.error` for email failures (not `log.warn`)
- [ ] Processor throws on errors (enables BullMQ retry)
- [ ] `onFailed` marks requests as `'failed'` after max retries
- [ ] User notification email queued on final failure
- [ ] All existing tests pass
- [ ] New test file created and passing
- [ ] TypeScript compiles without errors

#### Manual Verification:
- [ ] Simulated purge failure leaves deletionRequests in `'pending'` state (transaction rolled back)
- [ ] BullMQ retries the job on failure with exponential backoff (hourly, 5 attempts)
- [ ] After max retries, status is `'failed'` and user receives delay notification email
- [ ] Successful purge still sends confirmation email
- [ ] Re-running processor after success is a no-op (idempotency via lock-miss)

---

## Phase 2: Fix Dunning Cron Logic (Revenue)

### Overview
Invert the skip logic so overdue reminders are enqueued immediately (`delay: 0`) instead of being skipped. Add a deduplication guard using Redis sent-tracking with an in-memory fallback (QR-005 compliance). Pass urgency context to late emails so users understand their timeline position.

### Implementation:

#### 1. Inject Redis into DunningVerificationCron
**File**: `apps/api/src/modules/billing/dunning-verification.cron.ts`
**Changes**: Add `@Inject('REDIS')` to the constructor (matching the pattern in `billing.service.ts:69`). Do NOT access Redis through `Queue.client` (undocumented, version-fragile).

```typescript
import { Inject } from '@nestjs/common';
import IORedis from 'ioredis';

@Injectable()
export class DunningVerificationCron {
  private sweepInProgress = false;
  private readonly sentThisSweep = new Set<string>();

  constructor(
    @InjectQueue('payment-failure-emails') private readonly paymentFailureQueue: Queue,
    @Inject('REDIS') private readonly redis: IORedis | null,
  ) {}
```

Also add the in-memory `sentThisSweep` Set that tracks sent combinations within a single cron execution (QR-005: in-memory fallback when Redis is unavailable).

#### 2. Fix the skip logic inversion
**File**: `apps/api/src/modules/billing/dunning-verification.cron.ts`
**Changes**: Replace the inner for-loop (lines 62-80). The current code skips emails whose day has passed. It should ONLY skip emails whose day hasn't arrived yet. For overdue emails, enqueue with `delay: 0`.

Replace lines 62-80 with:

```typescript
for (const { type, delay } of emailTypes) {
  if (daysSinceFailure < delay) continue;

  const jobId = `${org.id}-${type}`;
  const existingJob = await this.paymentFailureQueue.getJob(jobId).catch(() => null);
  if (existingJob) continue;

  const sentKey = `dunning:sent:${org.id}:${type}`;

  if (this.sentThisSweep.has(sentKey)) continue;

  if (this.redis) {
    try {
      const alreadySent = await this.redis.get(sentKey);
      if (alreadySent) continue;
    } catch {
      // Redis unavailable — fall through to in-memory guard (QR-005)
    }
  }

  const remainingDelay = Math.max(0, (delay - daysSinceFailure) * 86400000);
  const isOverdue = daysSinceFailure > delay + 0.5;
  try {
    await this.paymentFailureQueue.add(
      type,
      {
        orgId: org.id,
        emailType: type,
        isOverdue,
        daysSinceFailure: Math.floor(daysSinceFailure),
        daysRemaining: Math.max(0, 14 - Math.floor(daysSinceFailure)),
      },
      { delay: remainingDelay, removeOnComplete: { count: 10 }, removeOnFail: { count: 5 }, jobId },
    );
    this.sentThisSweep.add(sentKey);
    reEnqueued++;
  } catch (err) {
    log.error({ error: String(err), orgId: org.id, emailType: type }, 'Dunning verification: failed to re-enqueue');
  }
}
```

Clear the in-memory set inside the `finally` block (ensures cleanup even on error):
```typescript
} finally {
  this.sentThisSweep.clear();
  this.sweepInProgress = false;
}
```
This replaces the existing `finally { this.sweepInProgress = false; }` block at line 88-90.

**Key changes:**
- `daysSinceFailure < delay` → `continue` (skip not-yet-due). Overdue emails get `remainingDelay = 0` (fires immediately).
- In-memory `sentThisSweep` Set provides dedup within a single sweep even when Redis is down (QR-005 compliance).
- Redis check uses directly injected `this.redis` (not `Queue.client`).
- Passes `daysSinceFailure` and `daysRemaining` to processor for urgency-aware email content.

#### 3. Update PaymentFailureJobData interface and processor
**File**: `apps/api/src/modules/notifications/payment-failure.processor.ts`
**Changes**: Add `export` keyword to the interface (currently not exported) and add the new fields. Then use them for content and sent-tracking.

Update interface (add `export` keyword — required for type-safe usage in the cron file):
```typescript
export interface PaymentFailureJobData {
  orgId: string;
  emailType: 'day3' | 'day7' | 'day12';
  isOverdue?: boolean;
  daysSinceFailure?: number;
  daysRemaining?: number;
}
```

After the `NotificationsService.notify()` call, add sent-tracking:

```typescript
if (this.redis) {
  try {
    await this.redis.set(`dunning:sent:${job.data.orgId}:${job.data.emailType}`, '1', 'EX', 30 * 86400);
  } catch (err) {
    log.error({ err, orgId: job.data.orgId }, 'Failed to set dunning sent key — dedup may fail next sweep');
  }
}
```

Note: Inject `@Inject('REDIS') private readonly redis: IORedis | null` in the processor constructor.

#### 4. Handle late-email content with urgency context
**File**: `apps/api/src/modules/notifications/payment-failure.processor.ts`
**Changes**: When `job.data.isOverdue` is true, adjust the email content. Pass `daysSinceFailure` and `daysRemaining` to the template so users understand urgency.

In the email data construction (around lines 88-95):

```typescript
const isOverdue = job.data.isOverdue ?? false;
const daysRemaining = job.data.daysRemaining ?? (14 - (job.data.daysSinceFailure ?? 0));
const retryDate = isOverdue ? undefined : new Date(Date.now() + 4 * 86400000).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });

// Include urgency context in email data:
emailData: {
  ...existingData,
  retryDate,
  daysSinceFailure: job.data.daysSinceFailure,
  daysRemaining: Math.max(0, daysRemaining),
  isOverdue,
}
```

#### 5. Clear sent-tracking on payment recovery
**File**: `apps/api/src/modules/billing/billing.service.ts`
**Changes**: In `handlePaymentSucceeded()`, after resetting org status (around line 631, after the DB update completes), clear all dunning sent keys for that org. Use `this.redis` (already injected at line 69).

After the org status update:

```typescript
if (this.redis) {
  try {
    await this.redis.del(
      `dunning:sent:${orgId}:day3`,
      `dunning:sent:${orgId}:day7`,
      `dunning:sent:${orgId}:day12`,
    );
  } catch {
    // Non-critical cleanup — next failure cycle starts fresh regardless
  }
}
```

Note: `paymentFailedAt` is already reset to `null` in `handlePaymentSucceeded()`, so the frontend timeline resets correctly on recovery + re-failure.

#### 6. Update billing module to provide Redis to DunningVerificationCron
**File**: `apps/api/src/modules/billing/billing.module.ts`
**Changes**: Ensure `'REDIS'` provider is available in the billing module's imports/providers (it likely already is since `BillingService` uses it, but verify during implementation).

### Tests (write alongside implementation — TDD):

**File to CREATE**: `apps/api/src/modules/billing/dunning-verification.cron.test.ts`

#### Unit Tests:
- `verify()`: When `daysSinceFailure = 5` and `delay = 3`, job IS enqueued with `delay: 0` (was previously skipped)
- `verify()`: When `daysSinceFailure = 1` and `delay = 3`, job is NOT enqueued (not yet due)
- `verify()`: When Redis sent key exists for `day3`, that type is skipped (dedup guard)
- `verify()`: When Redis is unavailable (null), in-memory Set still prevents duplicates within same sweep
- `verify()`: Overdue job has `delay: 0` (fires immediately)
- `verify()`: Job data includes `isOverdue: true`, `daysSinceFailure`, `daysRemaining` when sent late
- `verify()`: `sentThisSweep` is cleared at end of sweep
- Processor: Sets Redis sent key after successful delivery
- Processor: Late emails omit inaccurate `retryDate` and include urgency data
- Processor: `log.error` on Redis sent-key failure (QR-009)

#### Integration Tests:
- Full dunning flow: payment fails → day-3 email missed (BullMQ lost job) → cron re-enqueues with delay:0 → email sent with urgency context
- Recovery flow: payment succeeds → sent keys cleared → new failure starts fresh
- Redis-down scenario: cron still operates with in-memory dedup, no duplicate within same sweep

### Success Criteria:

#### Automated Verification:
- [ ] Logic inverted: `daysSinceFailure < delay` → continue (skip not-yet-due)
- [ ] Overdue emails enqueued with `delay: 0`
- [ ] Redis sent-tracking via `@Inject('REDIS')` (not Queue.client)
- [ ] In-memory `sentThisSweep` Set prevents duplicates when Redis is down (QR-005)
- [ ] `PaymentFailureJobData` interface updated with `isOverdue?`, `daysSinceFailure?`, `daysRemaining?`
- [ ] Sent keys cleared on payment recovery using `this.redis`
- [ ] `isOverdue` + urgency data passed to processor for content adjustment
- [ ] Late emails omit `retryDate`, include `daysRemaining`
- [ ] New test file created and all tests passing
- [ ] TypeScript compiles without errors

#### Manual Verification:
- [ ] Simulate: org past_due for 5 days, no day3 job exists → cron creates it with delay:0
- [ ] Verify email content for overdue sends shows urgency ("X days until downgrade") not impossible future dates
- [ ] Verify payment recovery clears tracking so future failures get fresh emails
- [ ] Verify Redis-down scenario: emails still send, no infinite duplicates within same cron run

---

## Phase 3: Fix YAML Pattern for Slack Channels (UX)

### Overview
Instead of globally removing `#` from the unsafe pattern (which protects against YAML injection in other fields), normalize Slack channel input by stripping the `#` prefix before validation. Add a Slack-specific validation pattern that includes dots (valid in Slack). Add the missing Slack channel input field to the deploy-safety settings page. Update the `notification-preferences.tsx` sublabel display for consistency.

### Implementation:

#### 1. Add normalizeSlackChannel utility
**File**: `packages/shared/src/validation/deploy-safety-schema.ts`
**Changes**: Add a normalization function and Slack-specific pattern. Keep `YAML_UNSAFE_PATTERN` unchanged for other fields. Include dots in the pattern (Slack allows `team.ops` as a channel name).

```typescript
export const SLACK_CHANNEL_PATTERN = /^[a-z0-9][a-z0-9._-]{0,78}$/;

export function normalizeSlackChannel(value: string): string {
  return value.replace(/^#+/, '').toLowerCase().trim();
}
```

Note: `replace(/^#+/, '')` strips ALL leading `#` characters (handles `##deploys` edge case). After strip + lowercase + trim, the result is validated against `SLACK_CHANNEL_PATTERN`.

#### 2. Apply normalization in service before validation
**File**: `apps/api/src/modules/deploy-safety/deploy-safety.service.ts`
**Changes**: In `updatePackConfig()`, normalize slackChannel BEFORE the YAML pattern check. Skip YAML check for slackChannel (use Slack-specific validation instead). Import `normalizeSlackChannel` and `SLACK_CHANNEL_PATTERN` from shared.

Replace the validation loop (lines 112-122) with:

```typescript
for (const [key, value] of Object.entries(config)) {
  if (typeof value !== 'string') continue;

  if (key === 'slackChannel') {
    const normalized = normalizeSlackChannel(value);
    if (!SLACK_CHANNEL_PATTERN.test(normalized)) {
      throw new AppException({
        code: 'VALIDATION_FAILED',
        message: 'Slack channel names can only contain lowercase letters, numbers, hyphens, underscores, and dots (e.g. deploys, ops-alerts, team.notifications)',
        status: HttpStatus.BAD_REQUEST,
      });
    }
    (config as Record<string, unknown>)[key] = normalized;
    continue;
  }

  if (['deployBranch', 'vercelProject'].includes(key)) {
    if (YAML_UNSAFE_PATTERN.test(value)) {
      throw new AppException({
        code: 'VALIDATION_FAILED',
        message: `${key} contains invalid characters (newlines, quotes, or YAML special characters are not allowed)`,
        status: HttpStatus.BAD_REQUEST,
      });
    }
  }
}
```

Note: Error message is user-friendly with examples (addresses consumer review finding about developer-facing errors).

#### 3. Update default fallback to store without prefix
**File**: `apps/api/src/modules/deploy-safety/deploy-safety.service.ts`
**Changes**: Update the `'#deploys'` fallback to `'deploys'` (stored normalized). The Slack API accepts both formats; we standardize on no-prefix for storage.

Find the fallback (around line 78) and change:
```typescript
const channel = packConfig.slackChannel ?? 'deploys';
```

When constructing Slack message payloads elsewhere in the service or health-check processor, the channel name is passed directly (Slack API resolves it with or without `#`).

#### 4. Add Slack channel input to deploy-safety settings page
**File**: `apps/web/src/app/(dashboard)/dashboard/deploy-safety/settings/page.tsx`
**Changes**: Add a new "Notification Channel" section between the Vercel Project section (ends at line 558) and the Notifications section (starts at line 560). This is where the Slack channel input field lives. Import `normalizeSlackChannel` and `SLACK_CHANNEL_PATTERN` from `@tinyops/shared`.

Insert after line 558 (after `</div>` closing the Vercel Project section), before the Notifications `<div>`:

```tsx
{/* Slack Notification Channel */}
<div className="border-t border-edge pt-6">
  <div className="flex items-start justify-between gap-8">
    <div>
      <h3 className="text-sm font-medium text-content-primary">Notification channel</h3>
      <p className="text-2xs text-content-tertiary mt-1">
        Slack channel for deploy alerts and health check notifications.
      </p>
    </div>
    <div className="flex flex-col gap-1.5">
      <div
        className={cn(
          'flex items-center rounded-md border bg-bg-base w-full max-w-64',
          fieldErrors.slackChannel ? 'border-danger' : 'border-edge',
          !canManagePacks && 'opacity-60',
        )}
      >
        <span className="pl-3 text-content-tertiary select-none text-sm" aria-hidden="true">#</span>
        <input
          type="text"
          value={config.slackChannel?.replace(/^#+/, '') ?? ''}
          onChange={(e) => updateField('slackChannel', e.target.value.replace(/^#+/, ''))}
          onBlur={(e) => validateSlackChannel(e.target.value)}
          disabled={!canManagePacks}
          placeholder="deploys"
          aria-label="Slack channel name (# prefix added automatically)"
          aria-invalid={!!fieldErrors.slackChannel}
          aria-describedby={fieldErrors.slackChannel ? 'channel-error' : 'channel-hint'}
          className="flex-1 bg-transparent px-2 py-2 text-sm text-content-primary placeholder:text-content-placeholder outline-none"
        />
      </div>
      {fieldErrors.slackChannel && (
        <p id="channel-error" className="text-2xs text-danger">{fieldErrors.slackChannel}</p>
      )}
      <p id="channel-hint" className="text-2xs text-content-tertiary">
        We'll add the # automatically when posting to Slack.
      </p>
    </div>
  </div>
</div>
```

#### 5. Add inline validation function for Slack channel
**File**: `apps/web/src/app/(dashboard)/dashboard/deploy-safety/settings/page.tsx`
**Changes**: Add a `validateSlackChannel` function alongside the existing `validateStringField` (line 92). Update `validateStringField` to short-circuit for slackChannel.

```typescript
const validateSlackChannel = (value: string) => {
  if (!value) {
    setFieldErrors(prev => { const { slackChannel: _, ...rest } = prev; return rest; });
    return;
  }
  const normalized = normalizeSlackChannel(value);
  if (!SLACK_CHANNEL_PATTERN.test(normalized)) {
    setFieldErrors(prev => ({
      ...prev,
      slackChannel: 'Channel names can only contain lowercase letters, numbers, hyphens, underscores, and dots',
    }));
  } else {
    setFieldErrors(prev => { const { slackChannel: _, ...rest } = prev; return rest; });
  }
};

// Update existing validateStringField to skip slackChannel:
const validateStringField = (field: string, value: string) => {
  if (field === 'slackChannel') return validateSlackChannel(value);
  if (value && YAML_UNSAFE_PATTERN.test(value)) {
    setFieldErrors(prev => ({ ...prev, [field]: 'Cannot contain newlines, quotes, or # characters' }));
  } else if (value && value.length > 255) {
    setFieldErrors(prev => ({ ...prev, [field]: 'Must be 255 characters or fewer' }));
  } else {
    setFieldErrors(prev => { const { [field]: _, ...rest } = prev; return rest; });
  }
};
```

#### 6. Update notification-preferences sublabel for display consistency
**File**: `apps/web/src/components/dashboard/notification-preferences.tsx`
**Changes**: The Slack toggle sublabel (line 116) shows `prefs.slackChannel || 'Enabled'`. For display consistency with the adornment pattern, always show with `#` prefix. This ensures the same channel displays identically whether the stored value has `#` or not.

Replace line 116:
```typescript
// Before:
sublabel={prefs.slackEnabled ? prefs.slackChannel || 'Enabled' : 'Disabled'}
// After:
sublabel={prefs.slackEnabled ? (prefs.slackChannel ? `#${prefs.slackChannel.replace(/^#+/, '')}` : 'Enabled') : 'Disabled'}
```

Note: This component does NOT need a text input for the channel — the channel is configured in the deploy-safety settings page (step 4 above) or during onboarding (`pack-onboarding.tsx:479-490`). The notification-preferences component is display/toggle only.

#### 7. Update pack-onboarding channel input
**File**: `apps/web/src/components/onboarding/pack-onboarding.tsx`
**Changes**: The existing channel input (lines 479-490) uses a plain text input with placeholder `#alerts`. Update to use the adornment pattern and normalize on change:

```tsx
<div className="flex items-center rounded-lg border border-edge bg-surface-primary">
  <span className="pl-3 text-content-tertiary select-none text-sm" aria-hidden="true">#</span>
  <input
    type="text"
    value={channel.replace(/^#+/, '')}
    onChange={(e) => setChannel(e.target.value.replace(/^#+/, ''))}
    placeholder="alerts"
    aria-label="Slack channel name (# prefix added automatically)"
    className="flex-1 bg-transparent px-2 py-2 h-9 text-sm text-content-primary placeholder:text-content-tertiary focus:outline-none"
  />
</div>
```

#### 8. Update tests
**File**: `apps/api/src/modules/deploy-safety/deploy-safety.service.test.ts`
**Changes**: Update the test at line 193 that asserts `#deploys` should be rejected. It should now expect success (normalized to `deploys`). Add new tests for normalization and the Slack-specific pattern.

```typescript
it('normalizes Slack channel by stripping # prefix', async () => {
  const result = await service.updatePackConfig(orgId, { slackChannel: '#ops-alerts' });
  expect(result.slackChannel).toBe('ops-alerts');
});

it('normalizes Slack channel with multiple # prefixes', async () => {
  const result = await service.updatePackConfig(orgId, { slackChannel: '##deploys' });
  expect(result.slackChannel).toBe('deploys');
});

it('accepts Slack channels with dots', async () => {
  const result = await service.updatePackConfig(orgId, { slackChannel: 'team.ops' });
  expect(result.slackChannel).toBe('team.ops');
});

it('rejects invalid Slack channel characters', async () => {
  await expect(service.updatePackConfig(orgId, { slackChannel: 'has spaces' }))
    .rejects.toThrow('Slack channel names can only contain');
});

it('still rejects # in deployBranch', async () => {
  await expect(service.updatePackConfig(orgId, { deployBranch: '#main' }))
    .rejects.toThrow('contains invalid characters');
});

it('still rejects # in vercelProject', async () => {
  await expect(service.updatePackConfig(orgId, { vercelProject: '#my-project' }))
    .rejects.toThrow('contains invalid characters');
});
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `normalizeSlackChannel('#deploys')` → `'deploys'`
- `normalizeSlackChannel('deploys')` → `'deploys'` (no-op)
- `normalizeSlackChannel('#OPS-Alerts')` → `'ops-alerts'` (lowercase)
- `normalizeSlackChannel('##channel')` → `'channel'` (multiple hashes)
- `normalizeSlackChannel('# spaced')` → `'spaced'` (trim after strip)
- `SLACK_CHANNEL_PATTERN` accepts: `deploys`, `ops-alerts`, `team_notifications`, `team.ops`, `a`
- `SLACK_CHANNEL_PATTERN` rejects: `has spaces`, `UPPER`, `#prefixed`, empty string, 80+ chars, `-start-with-dash`
- `updatePackConfig`: `#ops` normalized to `ops` and saved
- `updatePackConfig`: `deployBranch` with `#` still rejected (YAML pattern still applies)
- `updatePackConfig`: `vercelProject` with `#` still rejected

#### Integration Tests:
- Save config with `slackChannel: '#deploys'` → stored as `'deploys'` → retrieved as `'deploys'`
- Existing configs with `#` prefix are read correctly (backward compat — normalization only on write)

### Success Criteria:

#### Automated Verification:
- [ ] `normalizeSlackChannel` strips leading `#`(s), lowercases, and trims
- [ ] `SLACK_CHANNEL_PATTERN` validates Slack naming rules (includes dots)
- [ ] Service normalizes before storing
- [ ] `YAML_UNSAFE_PATTERN` still protects `deployBranch` and `vercelProject`
- [ ] New Slack channel input exists in deploy-safety settings page with `#` adornment
- [ ] Input has `aria-label` for accessibility
- [ ] `validateStringField` short-circuits for slackChannel
- [ ] Notification-preferences sublabel displays with `#` prefix consistently
- [ ] Onboarding input updated with adornment pattern
- [ ] Updated tests pass (previously-failing `#deploys` now succeeds)
- [ ] TypeScript compiles without errors

#### Manual Verification:
- [ ] Type `#deploys` in settings → accepted, stored as `deploys`, displayed with `#` prefix adornment
- [ ] Type `team.ops` → accepted (dots are valid)
- [ ] Type `my channel` → shows inline error with helpful examples
- [ ] Existing configs with `#` still work on read (no migration needed)
- [ ] Deploy notifications still go to correct Slack channel
- [ ] Notification preferences sublabel shows `#deploys` regardless of stored format
- [ ] Screen reader announces "Slack channel name (# prefix added automatically)"

---

## Phase 4: Fix Account Deletion Resend (Usability)

### Overview
Fix the status check in `resendDeletionEmail` to check for token existence instead of `pending_deletion` status. Fix the frontend to call the correct API endpoint. Add proper UX feedback with `toast.success()` from sonner. Add loading state for resend. Persist "awaiting confirmation" state via API response (not ephemeral callbacks). Add cancel option to the awaiting card. Update `AccountDeletionStatus` interface.

### Implementation:

#### 1. Fix status check in resendDeletionEmail
**File**: `apps/api/src/modules/account/account.service.ts`
**Changes**: Replace the `pending_deletion` status check (lines 317-331) with a check for token existence. The user should be able to resend if they have a deletion token, regardless of deletion status.

Replace lines 317-331 with:

```typescript
if (!user) {
  throw new AppException({
    code: 'VALIDATION_FAILED',
    message: 'User not found.',
    status: HttpStatus.BAD_REQUEST,
  });
}

if (!user.deletionConfirmToken) {
  throw new AppException({
    code: 'VALIDATION_FAILED',
    message: 'No active deletion request. Please start a new deletion request from Settings.',
    status: HttpStatus.BAD_REQUEST,
  });
}

// Token exists — generate fresh token regardless of expiry state.
// User already initiated deletion; expired token just means the link timed out.
```

This allows resend when:
- Status is `active` + token exists (between request and confirm) — **the bug case**
- Status is `pending_deletion` + token exists (after confirm, edge case)
- Token is expired — still generates a fresh one (user shouldn't need to "re-request")

Remove the separate expired-token check (old lines 325-331). The method already generates a new token unconditionally on lines 333-335.

#### 2. Update AccountDeletionStatus interface
**File**: `apps/api/src/modules/account/account.service.ts`
**Changes**: Add `hasActiveToken` and `tokenExpiresAt` to the `AccountDeletionStatus` interface (lines 11-23) and the `getAccountDeletionStatus()` return value.

Update interface:
```typescript
interface AccountDeletionStatus {
  isPendingDeletion: boolean;
  scheduledAt: string | null;
  deletesAt: string | null;
  canDelete: boolean;
  blockingOrgs: Array<{ id: string; name: string; memberCount: number; ownerSince: string; hasAdmins: boolean }>;
  hasActiveToken: boolean;
  tokenExpiresAt: string | null;
}
```

In `getAccountDeletionStatus()`, add to the return object:
```typescript
hasActiveToken: !!user.deletionConfirmToken && (
  !user.deletionConfirmTokenExpiresAt || user.deletionConfirmTokenExpiresAt > new Date()
),
tokenExpiresAt: user.deletionConfirmTokenExpiresAt?.toISOString() ?? null,
```

#### 3. Add resendDeletionEmail to API client (CONFIRMED MISSING)
**File**: `apps/web/src/lib/api-client.ts`
**Changes**: Add `resendDeletionEmail` method. Use the existing `request<T>()` function pattern (not `this.fetch()` — the api-client uses a functional pattern, not a class).

Add near the other account deletion methods (around line 145):
```typescript
resendDeletionEmail: () =>
  request<{ sentAt: string; expiresAt: string }>('/api/auth/account/resend-deletion-email', {
    method: 'POST',
  }),
```

Also update the return type of `getAccountDeletionStatus` to include the new fields:
```typescript
getAccountDeletionStatus: () =>
  request<{
    isPendingDeletion: boolean;
    scheduledAt: string | null;
    deletesAt: string | null;
    canDelete: boolean;
    blockingOrgs: Array<{ id: string; name: string; memberCount: number; ownerSince: string; hasAdmins: boolean }>;
    hasActiveToken: boolean;
    tokenExpiresAt: string | null;
  }>('/api/auth/account/deletion-status'),
```

#### 4. Fix frontend to call correct endpoint with loading state
**File**: `apps/web/src/components/settings/delete-account-modal.tsx`
**Changes**: Replace `apiClient.requestAccountDeletion()` in `handleResend` (line 84) with the correct resend endpoint. Add loading state. Use `toast.success()` from sonner (not `showSuccessToast` which does not exist). Import `toast` from `sonner`.

Add state:
```typescript
const [isResending, setIsResending] = useState(false);
```

Replace lines 81-90 with:
```typescript
const handleResend = async () => {
  if (resendCooldown > 0 || isResending) return;
  setIsResending(true);
  try {
    await apiClient.resendDeletionEmail();
    setResendCooldown(60);
    setResendCount((c) => c + 1);
    toast.success(`Confirmation email resent to ${maskEmail(userEmail)}`);
  } catch (err) {
    showErrorToast(err);
  } finally {
    setIsResending(false);
  }
};
```

Update the resend button in the JSX to show loading state:
```tsx
<button onClick={handleResend} disabled={resendCooldown > 0 || isResending} className="...">
  {isResending ? 'Sending...' : resendCooldown > 0 ? `Resend in ${resendCooldown}s` : 'Resend email'}
</button>
```

#### 5. Detect existing pending token on modal open
**File**: `apps/web/src/components/settings/delete-account-modal.tsx`
**Changes**: When the modal opens, check if `hasActiveToken` is true from the deletion status. If so, skip directly to the "email" step. This prevents users from re-triggering the deletion request when they already have a pending token.

Add a prop for the parent to pass deletion status:
```typescript
interface DeleteAccountModalProps {
  open: boolean;
  onClose: () => void;
  onStatusChange: () => void; // triggers re-fetch of deletion status in parent (replaces old onEmailSent)
  userEmail: string;
  hasActiveToken?: boolean;
}
```

Add effect:
```typescript
useEffect(() => {
  if (open && hasActiveToken) {
    setStep('email');
    setSentEmail(maskEmail(userEmail));
  }
}, [open, hasActiveToken]);
```

#### 6. Add "Awaiting Confirmation" card in settings danger zone (API-driven)
**File**: `apps/web/src/components/settings/danger-tab.tsx`
**Changes**: Query the deletion status from the API on mount. If `hasActiveToken === true` and `isPendingDeletion === false`, show a persistent "Check your email" card. The source of truth is the API response (survives page refresh), not an ephemeral callback.

Note: `danger-tab.tsx` already fetches account status on line 34 using the `useApiCall` hook:
```typescript
const { data: accountStatus, setData: setAccountStatus, retry: retryAccountStatus } = useApiCall(() => apiClient.getAccountDeletionStatus());
```

The existing `accountStatus` data will include the new `hasActiveToken` and `tokenExpiresAt` fields once the API is updated. Use `retryAccountStatus()` to re-fetch after mutations. Add:

```tsx
const [cardResending, setCardResending] = useState(false);
const [cardResendCooldown, setCardResendCooldown] = useState(0);

const handleResendFromCard = async () => {
  if (cardResendCooldown > 0 || cardResending) return;
  setCardResending(true);
  try {
    await apiClient.resendDeletionEmail();
    setCardResendCooldown(60);
    toast.success('Confirmation email resent');
    await retryAccountStatus();
  } catch (err) {
    showErrorToast(err);
  } finally {
    setCardResending(false);
  }
};

const handleCancelDeletion = async () => {
  try {
    await apiClient.cancelAccountDeletion();
    await retryAccountStatus();
    toast.success('Deletion request cancelled');
  } catch (err) {
    showErrorToast(err);
  }
};

// Countdown timer for resend cooldown
useEffect(() => {
  if (cardResendCooldown <= 0) return;
  const timer = setTimeout(() => setCardResendCooldown(c => c - 1), 1000);
  return () => clearTimeout(timer);
}, [cardResendCooldown]);

// --- In the JSX: ---
{accountStatus?.hasActiveToken && !accountStatus?.isPendingDeletion && (
  <div className="rounded-lg border border-warning/30 bg-warning/5 p-4">
    <p className="text-sm font-medium text-content-primary">Confirm your deletion request</p>
    <p className="mt-1 text-xs text-content-secondary">
      We sent a confirmation link to your email. Click it to start the 30-day grace period.
    </p>
    <div className="mt-3 flex items-center gap-3">
      <button
        onClick={handleResendFromCard}
        disabled={cardResendCooldown > 0 || cardResending}
        className="text-xs text-accent hover:text-accent-muted transition-colors disabled:opacity-50"
      >
        {cardResending ? 'Sending...' : cardResendCooldown > 0 ? `Resend in ${cardResendCooldown}s` : 'Resend confirmation email'}
      </button>
      <span className="text-content-quaternary">|</span>
      <button
        onClick={handleCancelDeletion}
        className="text-xs text-content-tertiary hover:text-danger transition-colors"
      >
        Cancel request
      </button>
    </div>
    {accountStatus.tokenExpiresAt && (
      <p className="mt-2 text-2xs text-content-tertiary">
        Link expires {new Date(accountStatus.tokenExpiresAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}
      </p>
    )}
  </div>
)}
```

The "Cancel request" button calls `apiClient.cancelAccountDeletion()` (already exists at `api-client.ts:144`) which clears the token and resets state.

#### 7. Callback triggers re-fetch, not card display
The card is driven entirely by `hasActiveToken` from the API (survives page refresh). The modal's `onStatusChange` callback (renamed from `onEmailSent`) triggers `retryAccountStatus()` in the parent to immediately refresh the API data, which then causes the card to appear. The callback does NOT directly control card visibility — it just tells the parent "something changed, re-fetch."

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `resendDeletionEmail`: Succeeds when `deletionStatus === 'active'` AND `deletionConfirmToken` exists
- `resendDeletionEmail`: Succeeds when token is expired (generates new token — no throw)
- `resendDeletionEmail`: Fails when no token exists at all (clear error message)
- `resendDeletionEmail`: Returns `sentAt` and `expiresAt` timestamps
- `getAccountDeletionStatus`: Returns `hasActiveToken: true` when token exists and not expired
- `getAccountDeletionStatus`: Returns `hasActiveToken: false` when token is expired
- `getAccountDeletionStatus`: Returns `hasActiveToken: false` when no token exists

#### Integration Tests:
- Full flow: request deletion → token set → close modal → reopen settings → see "awaiting" card → click resend → new email sent → toast confirms with masked email
- Expired token: request → wait 24h (mock time) → resend → fresh token generated → email sent
- Cancel from card: click "Cancel request" → token cleared → card disappears → deletion status back to normal
- Page refresh persistence: request deletion → refresh page → card still shows (API-driven)

### Success Criteria:

#### Automated Verification:
- [ ] Status check uses token existence, not `deletionStatus`
- [ ] Expired tokens trigger regeneration, not errors
- [ ] Frontend calls `apiClient.resendDeletionEmail()` not `requestAccountDeletion()`
- [ ] `resendDeletionEmail` method added to api-client.ts (functional pattern)
- [ ] `AccountDeletionStatus` interface includes `hasActiveToken` and `tokenExpiresAt`
- [ ] `toast.success()` from sonner used (not `showSuccessToast`)
- [ ] Loading state (`isResending`) prevents double-clicks
- [ ] Toast includes masked email address
- [ ] Modal detects existing token on open and skips to email step
- [ ] Danger zone card driven by API response (survives refresh)
- [ ] Cancel button on awaiting card calls `cancelAccountDeletion`
- [ ] Token expiry shown on card
- [ ] All existing tests pass
- [ ] New resend tests pass
- [ ] TypeScript compiles without errors

#### Manual Verification:
- [ ] Request deletion → close modal → Settings shows "Confirm your deletion request" card
- [ ] Click "Resend" → button shows "Sending..." → toast confirms with masked email → cooldown starts
- [ ] Click "Cancel request" → card disappears → can start fresh deletion later
- [ ] Refresh page → card still shows (not ephemeral)
- [ ] Reopen modal → skips to email step (doesn't re-show consequences)
- [ ] Wait for token expiry → resend still works (regenerates silently)
- [ ] Rate limiting still applies (5 attempts/hour per IP)
- [ ] Screen reader navigates card correctly

---

## Testing Strategy

Tests are written alongside implementation (TDD approach). Each phase has its own unit and integration test specifications above.

**Test files to CREATE (new):**
- `apps/api/src/modules/deletion/deletion-purge.processor.test.ts` (Phase 1)
- `apps/api/src/modules/billing/dunning-verification.cron.test.ts` (Phase 2)

**Test files to MODIFY (existing):**
- `apps/api/src/modules/notifications/payment-failure.processor.test.ts` (Phase 2)
- `apps/api/src/modules/deploy-safety/deploy-safety.service.test.ts` (Phase 3)
- `packages/shared/src/validation/deploy-safety-schema.test.ts` (Phase 3)
- `apps/api/src/modules/account/account.service.test.ts` (Phase 4)

**Running tests:**
```bash
pnpm --filter @tinyops/api test -- --testPathPattern="deletion-purge|dunning-verification|deploy-safety|account.service|payment-failure"
```

## Performance Considerations

- **Phase 1**: Transaction adds minimal overhead (~2ms for row lock). `FOR UPDATE` prevents concurrent purge of same user. Retry re-processes entire batch but idempotency guards ensure no-ops for completed items.
- **Phase 2**: Redis `GET` for sent-tracking adds 1 RTT per email type per org per sweep. With 100 orgs x 3 types = 300 Redis GETs max per sweep — negligible. In-memory Set adds zero latency.
- **Phase 3**: `normalizeSlackChannel()` is O(1) string operation. No performance concern.
- **Phase 4**: Adding `hasActiveToken` to status response requires no additional DB query (already fetches user row with token fields).

## Quality Rules Compliance (REQUIRED)

| Rule | Relevant? | How Satisfied |
|------|-----------|---------------|
| QR-001: No sequential loop updates | Yes (Phase 1 purge loop) | Each user is purged individually (necessary for isolation/transaction safety). Loop is bounded by `.limit(100)`. |
| QR-002: All queries must have limits | Yes | All existing queries have `.limit(100)`. Phase 1 adds `.limit(1)` to ownedOrgs check. |
| QR-003: No raw parseInt | No | No parseInt usage in these changes. |
| QR-004: JSONB columns typed access | No | No JSONB access in these changes. |
| QR-005: Rate limiting fails closed | Yes (Phase 2) | In-memory `sentThisSweep` Set provides dedup within a single sweep even when Redis is unavailable. Between sweeps, a duplicate is acceptable (once per 6 hours worst case). BullMQ health check already prevents sweep when queue is down. |
| QR-006: Dedup/idempotency TTL | Yes (Phase 2) | Sent-tracking key uses `'EX', 30 * 86400` (30-day TTL). Key is cleared on payment recovery. TTL ensures stale entries are cleaned. |
| QR-007: Token validation format check | Yes (Phase 4) | Existing token validation unchanged — already uses SHA256 hash comparison. |
| QR-008: Public endpoints rate limited | No | No new public endpoints added. Existing `AccountDeletionThrottleGuard` (5/hour per IP) still applies. |
| QR-009: Fire-and-forget error logging | Yes (Phase 1, 2) | Email sends after purge use `.catch()` with `log.error` (not warn). Redis tracking failures logged at error level. |
| QR-010: Loops/waits with timeouts | No | No new polling/waiting patterns. |
| QR-011: DB commit before fallible side-effects | Yes (Phase 1) | Fixed: email is sent AFTER transaction commits (outside `db.transaction()` block). |
| QR-012: No hardcoded string literals | Yes | All status references use `DELETION_REQUEST_STATUS.PENDING`, `.COMPLETED`, `.FAILED` constants from shared. |
| QR-013: Centralized config | No | Using existing `appConfig` references. |
| QR-014: Don't conflate distinct states | Yes (Phase 1) | Adding `'failed'` status distinct from `'completed'` for purge failures. |
| QR-015: Bulk-load before loop | Yes (Phase 1) | Purge loop processes individually by necessity (each needs its own transaction). Pre-fetched users list is already bulk-loaded with `.limit(100)`. |

## Migration Notes

- **No schema migrations required**: `deletionRequests.status` is a `varchar(20)` — adding `'failed'` as a value requires no DDL change.
- **No data migration required for Slack channels**: Existing configs with `#` prefix will work on read. Normalization only runs on save. On next config update, the value will be normalized. The sublabel display adds `#` prefix for visual consistency regardless of stored format.
- **Backward compatibility**: All changes are additive. No breaking API contract changes. `hasActiveToken` is a new field in the response (additive).
- **Rollback plan**: Each phase is independent. If any phase causes issues, revert that phase's commits without affecting others.

## References

- Original issue: GitHub #399
- Quality rules: `docs/context/quality-rules.md`
- Transaction pattern reference: `deletion-purge.processor.ts:105-134` (purgeOrganization uses `tx.execute(sql\`...\`)`)
- Deploy safety schema: `packages/shared/src/validation/deploy-safety-schema.ts`
- Deletion status constants: `packages/shared/src/constants/deletion-status.ts`
- Frontend modal: `apps/web/src/components/settings/delete-account-modal.tsx`
- Payment failure processor: `apps/api/src/modules/notifications/payment-failure.processor.ts`
- Billing service (payment flow): `apps/api/src/modules/billing/billing.service.ts:538-670`
- Redis injection pattern: `apps/api/src/modules/billing/billing.service.ts:69`
- Queue registration: `apps/api/src/modules/deletion/deletion.module.ts:9`
- Slack channel onboarding input: `apps/web/src/components/onboarding/pack-onboarding.tsx:479-490`
- API client (functional pattern): `apps/web/src/lib/api-client.ts`
- Cancel deletion endpoint: `apps/web/src/lib/api-client.ts:144-146`
- Toast pattern: `toast.success()` from `sonner` (used in 52+ files)
