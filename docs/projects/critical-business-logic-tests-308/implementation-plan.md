## AI Context Summary

- **Purpose**: Add comprehensive test coverage for critical business logic (org deletion, approval crons, notification consistency) and fix user-facing bugs discovered during review
- **Use When**: Implementing issue #308 — test coverage gaps in deletion workflows, approval cron jobs, and notification error handling
- **Key Components**: OrganizationsService tests, ApprovalsService cron tests, NotificationsService integration tests, DeletionPurgeProcessor tests, frontend UX fixes for deletion/approval/notification flows
- **Critical Dependencies**: Vitest, existing db-mock utilities, factory functions, billing service mocks, email queue mocks
- **Common Patterns**: Fire-and-forget with `.catch()`, atomic WHERE guards, chainable DB mocks, vi.useFakeTimers()
- **Related Files**: `apps/api/src/modules/organizations/organizations.service.ts`, `apps/api/src/modules/approvals/approvals.service.ts`, `apps/api/src/modules/notifications/notifications.service.ts`, `apps/api/src/modules/deletion/deletion-purge.processor.ts`

---

# Critical Business Logic Tests & Fixes — Implementation Plan (#308)

## Skills To Be Used

- **manage-tests**: Use in all phases to ensure tests follow established patterns (TDD approach throughout)

## Overview

Issue #308 identifies zero test coverage on three revenue-critical subsystems: org deletion (Stripe cancellation, bulk email, audit), approval cron jobs (expiry, reminders, stale recovery), and inconsistent notification error handling. The three reviews (Business, UX, Consumer) additionally identified 2 blockers, 4 high-friction issues, and multiple UX improvements that must ship alongside the tests.

This plan addresses everything: tests, backend fixes, and frontend UX enhancements. Nothing deferred.

## Current State Analysis

### Key Discoveries:

- **Org test file broken**: `organizations.service.test.ts` instantiates the service without injecting `BillingService`, `EmailQueueService`, or `AuditWriterService` — deletion methods are literally uncallable (line 89)
- **Stripe cancellation unprotected**: `initiateOrgDeletion` line 191 calls `billingService.cancelSubscription()` with no try-catch. If Stripe throws, user gets 500 with no recovery
- **Transaction boundary missing**: Stripe cancellation (line 191) precedes DB write (line 196). If DB fails after Stripe succeeds, subscription is cancelled but org remains active — violates QR-011
- **`recoverStaleRetries` zero tests**: Lines 786-811, runs every 5 minutes, overwrites `lastError` with generic "timed out" message even when original error was a permissions/auth issue
- **Notification bypass**: Org deletion uses `emailQueue.queueEmailBulk()` directly (lines 248, 313), skipping NotificationsService — no in-app notification, no preferences, no quiet hours
- **Single expiry reminder**: Only one reminder at 12h before (suppression key blocks follow-up). No final warning at 2h
- **Max retries terminal**: After 3 failed retries, approval is permanently stuck with no escape hatch
- **Toast-only resubscription hint**: 8-second toast after cancelling deletion is the only reminder to resubscribe

### Existing Test Infrastructure:
- `createDbMock()` — chainable DB mock with sequential result queuing (`apps/api/src/test/fixtures/db-mock.ts`)
- `buildOrganization()` — factory with sensible defaults (`apps/api/src/test/factories/organization.factory.ts`)
- `expectAppException()` — domain-specific assertion matcher
- Billing tests demonstrate Stripe mock pattern (`billing.service.test.ts`)
- Approval tests demonstrate `vi.useFakeTimers()` pattern (lines 575-667 in test file)

## What We're NOT Doing

- Rewriting the notification architecture (the fire-and-forget pattern is architecturally sound)
- Adding real-time WebSocket notifications (polling is sufficient for now)
- Building a data export feature (mentioned as a trust signal but not in scope for #308)
- Changing the 30-day grace period duration
- Adding one-click approve/deny in emails via signed URLs (requires new auth endpoint — separate issue)
- Notification Provenance trail (nice-to-have, not blocking)

## Implementation Approach

**TDD throughout**: Write failing tests first, then fix the code to make them pass. This ensures every fix is verified.

**Priority order**: Blockers (Stripe failure, max-retry escape) → Backend tests → High-friction fixes → Frontend UX enhancements → Polish.

---

## Phase 1: Fix Organization Service Test Infrastructure + Stripe Failure Blocker

### Overview
Fix the broken test instantiation, add proper mock injection, and resolve the Stripe-failure blocker that leaves users billed for deleted orgs.

### Implementation:

#### 1. Fix test mock injection
**File**: `apps/api/src/modules/organizations/organizations.service.test.ts`
**Changes**: Inject mock dependencies for BillingService, EmailQueueService, AuditWriterService

```typescript
// Add before service instantiation (after existing mock setup ~line 70)
const mockBillingService = {
  cancelSubscription: vi.fn().mockResolvedValue(undefined),
};
const mockEmailQueue = {
  queueEmailBulk: vi.fn().mockResolvedValue(undefined),
};
const mockAuditWriter = {
  write: vi.fn().mockResolvedValue(undefined),
};

// Fix line 89 instantiation
service = new mod.OrganizationsService(
  mockBillingService as never,
  mockEmailQueue as never,
  mockAuditWriter as never,
);
```

#### 2. Fix Stripe failure handling in initiateOrgDeletion (BLOCKER)
**File**: `apps/api/src/modules/organizations/organizations.service.ts`
**Changes**: Wrap Stripe cancellation in try-catch. Reorder so DB write happens first (mark pending), then cancel Stripe. If Stripe fails, revert DB status and throw user-friendly error.

```typescript
// Current (broken) order at line 191:
// 1. Cancel Stripe ← can throw, no catch
// 2. Update org DB status
// 3. Insert deletion request
// 4. Send emails

// Fixed order:
// 1. BEGIN TRANSACTION:
//      a. Update org DB status to 'pending_deletion'
//      b. Insert deletion request record
//    COMMIT (atomic — both succeed or neither does)
// 2. Try: Cancel Stripe subscription
//    Catch:
//      Try: Revert org status + delete deletion request (in transaction), throw user-friendly error
//      Catch (double-failure): Log at CRITICAL, enqueue reconciliation task,
//        return: "Something went wrong. Our team has been notified and will resolve this within 24 hours."
// 3. Send emails (fire-and-forget, don't block on failure)
```

**Why transaction is required**: The current code runs the org status update and deletion request insert as SEPARATE queries (not transactional). If we reorder and the deletion request insert fails after the status update, the org is stuck in 'pending_deletion' with no deletion request record. Wrapping in `db.transaction()` prevents this partial state.

```typescript
// Implementation pattern:
await db.transaction(async (tx) => {
  await tx.update(organizations).set({
    deletionStatus: 'pending_deletion',
    deletionRequestedAt: now,
    deletionScheduledFor: deletesAt,
    deletionRequestedBy: userId,
    deletionReason: reasons?.slug ?? null,
    deletionReasonDetail: reasons?.detail ?? null,
  }).where(eq(organizations.id, orgId));

  await tx.insert(deletionRequests).values({
    entityId: orgId,
    entityType: 'organization',
    status: 'pending',
    scheduledFor: deletesAt,
    requestedBy: userId,
  });
});

// AFTER transaction commits, attempt Stripe cancellation:
try {
  await this.billingService.cancelSubscription(orgId);
} catch (stripeError) {
  // Compensate: revert the DB state
  try {
    await db.transaction(async (tx) => {
      await tx.update(organizations).set({ deletionStatus: 'active', ... }).where(eq(organizations.id, orgId));
      await tx.delete(deletionRequests).where(and(eq(deletionRequests.entityId, orgId), eq(deletionRequests.status, 'pending')));
    });
    throw new AppException({ code: 'STRIPE_FAILURE', message: '...user-facing error...' });
  } catch (revertError) {
    log.fatal({ orgId, userId, stripeError, revertError }, 'Double failure in org deletion');
    // Enqueue reconciliation job
    throw new AppException({ code: 'INTERNAL', message: '...24h resolution message...' });
  }
}
```

The reorder satisfies QR-011 (side-effect before commit → now commit first, side-effect second with compensation).

**Purge processor safety**: The deletion-purge processor queries `deletionScheduledFor <= now` — since `deletesAt` is 30 days in the future, the processor will NOT act on this org during the brief window between DB commit and Stripe cancellation. The 30-day grace period is the safety net.

**Double-failure handling**: If Stripe cancel fails AND the DB revert also fails, the org would be stuck in 'pending_deletion' with an active subscription. To prevent this:
- Log at CRITICAL (fatal) level with all context (orgId, userId, Stripe error, revert error)
- Enqueue a `reconciliation` job that an ops cron picks up within 1 hour
- Return a user-facing message: "We couldn't complete this action. Our team has been automatically notified and will resolve this within 24 hours. No changes have been made to your subscription."

**User-facing error copy for Stripe failure (single failure, revert succeeds)**:
"We couldn't cancel your subscription right now. Your organization has NOT been deleted. Please try again in a few minutes, or contact support if this continues."

#### 3. Add org-deletion-complete email to purge processor
**File**: `apps/api/src/modules/deletion/deletion-purge.processor.ts`
**Changes**: In `purgeOrganization()` (line 72-87), send confirmation email to org owner before deleting the org record (similar to how `purgeUser()` at line 89 already sends 'account-deletion-complete').

```typescript
// After marking deletion request 'completed' but before deleting org:
await this.emailQueue.queueEmail({
  to: owner.email,
  templateId: 'org-deletion-complete',
  data: { orgName: org.name, ownerName: owner.name },
});
```

#### 4. Create org-deletion-complete email template + register it
**File**: `packages/email/src/templates/org-deletion-complete.tsx` (NEW)
**Changes**: New template confirming permanent deletion. Include: org name, deletion date, what was removed (rule count, member count etc.), support contact.

**Email copy**:
- Subject: "Your organization [orgName] has been permanently deleted"
- Body: "Hi [ownerName], [orgName] was permanently deleted on [date] as scheduled. [ruleCount] rules, [memberCount] members, and all associated data have been removed. This action cannot be undone. If you need to recover data, contact support within 14 days at [supportEmail]."

**File**: `packages/email/src/index.ts` (or template registry file)
**Changes**: Register 'org-deletion-complete' in the template registry so `emailQueue.queueEmail({ templateId: 'org-deletion-complete' })` resolves correctly. Without this registration, the purge processor's email call will silently fail or throw.

### Tests (write alongside implementation — TDD):

#### Unit Tests — Organization Deletion:
- `initiateOrgDeletion` — happy path: org found, not pending, DB transaction commits, Stripe cancels, emails queued, audit logged
- `initiateOrgDeletion` — org not found: throws 404
- `initiateOrgDeletion` — already pending: throws 409 CONFLICT
- `initiateOrgDeletion` — Stripe throws: DB transaction reverted (org status back to 'active', deletion request deleted), clear error returned
- `initiateOrgDeletion` — Stripe throws AND revert fails (double-failure): logs at CRITICAL, returns 24h resolution message
- `initiateOrgDeletion` — DB transaction fails (insert step): neither org status nor deletion request persists (atomic rollback)
- `initiateOrgDeletion` — email queue fails: deletion still succeeds (fire-and-forget)
- `cancelOrgDeletion` — happy path: status reverted, emails sent, audit logged
- `cancelOrgDeletion` — org not pending: throws 409
- `cancelOrgDeletion` — org not found: throws 404
- `getOrgStats` — returns all counts correctly
- `getDeletionStatus` — returns status for pending org
- `getDeletionStatus` — returns non-pending status for active org

#### Unit Tests — Deletion Purge Processor:
- `purgeOrganization` — happy path: deletes audit events, marks request completed, sends email, deletes org
- `purgeOrganization` — owner email fails: org still deleted (fire-and-forget)
- `purgeUser` — prevents deletion if user owns orgs
- `process` — finds and purges all expired entities

### Success Criteria:

#### Automated Verification:
- [ ] All new org deletion tests pass (`vitest run organizations.service.test`)
- [ ] All new purge processor tests pass
- [ ] Type checking passes (`tsc --noEmit`)
- [ ] Linting passes

#### Manual Verification:
- [ ] Initiate org deletion with Stripe sandbox → subscription cancelled, status updates
- [ ] Simulate Stripe failure (invalid key) → clear error shown, org remains active
- [ ] After 30-day purge → owner receives org-deletion-complete email

---

## Phase 2: Approval Cron Tests + Stale Retry Fix

### Overview
Add comprehensive test coverage for `recoverStaleRetries`, fix the generic "timed out" error message overwrite, and add the final 2h expiry reminder.

### Implementation:

#### 1. Add recoverStaleRetries tests
**File**: `apps/api/src/modules/approvals/approvals.service.test.ts`
**Changes**: New describe block for `recoverStaleRetries` cron method

```typescript
describe('recoverStaleRetries', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-05-06T12:00:00Z'));
  });
  afterEach(() => { vi.useRealTimers(); });

  // Test cases below
});
```

#### 2. Fix stale retry error message preservation (HIGH FRICTION)
**File**: `apps/api/src/modules/approvals/approvals.service.ts`
**Changes**: At line ~803, preserve existing `lastError` instead of overwriting with generic message.

```typescript
// Current (line ~803, inside batch .set()):
// lastError: 'The retry timed out. You can try again.'

// Fixed (must use SQL COALESCE since this is a batch UPDATE — no per-row JS access):
// lastError: sql`COALESCE(${approvals.lastError}, 'The retry timed out. You can try again.')`
```

**Implementation note**: This is a batch `db.update().set().where()` — it sets the same value for ALL matched rows. Cannot use JS-level `approval.lastError` (no per-row object available). The `sql` template with `COALESCE` is the correct pattern — already used on line 795 for `retryCount: sql\`${approvals.retryCount} + 1\``.

This ensures if the real error was "Permission denied" or "Rate limit exceeded", the user sees that — not a generic timeout message.

#### 3. Add final 2h expiry reminder (HIGH FRICTION)
**File**: `apps/api/src/modules/approvals/approvals.service.ts`
**Changes**: In `sendExpiryReminders()` (line 669), add a second notification tier for approvals expiring within 2 hours, using a distinct suppression key. **Critical**: The 12h reminder must exclude approvals already in the 2h window to prevent duplicate notifications.

```typescript
// Fix existing 12h reminder to exclude <2h approvals (prevents double-notification):
const standardReminders = pendingApprovals.filter(a => {
  const hoursLeft = (new Date(a.expiresAt).getTime() - now.getTime()) / 3_600_000;
  return hoursLeft > 2 && hoursLeft <= 12; // Only 2-12h range
});

// After the existing 12h reminder logic (line ~727):
// Add 2h final reminder with distinct suppression key
const criticalApprovals = pendingApprovals.filter(a => {
  const hoursLeft = (new Date(a.expiresAt).getTime() - now.getTime()) / 3_600_000;
  return hoursLeft <= 2 && hoursLeft > 0; // Only <2h, not already expired
});

for (const approval of criticalApprovals) {
  this.notificationsService.notify({
    // ... same structure but:
    severity: 'critical',
    suppressionKey: `expiry-reminder-final:${approval.id}`,
    suppressionWindowMs: 2 * 60 * 60 * 1000, // 2h window
  }).catch((error) => log.error({ error, approvalId: approval.id }, 'Failed to send final expiry reminder'));
}
```

**Why the range guard matters**: Without `hoursLeft > 2` on the 12h filter, an approval first seen by the cron at <2h remaining would receive BOTH the 12h reminder AND the 2h critical reminder simultaneously. The range guard ensures mutual exclusivity.

Note: Uses `log.error` per QR-009 (fire-and-forget must log at ERROR level).

#### 4. Add retry count to user-facing notification
**File**: `apps/api/src/modules/approvals/approvals.service.ts`
**Changes**: In the retry failure notification (line ~475), include retry count remaining in the notification body.

```typescript
// In the failure notification data:
body: `Execution failed (attempt ${claimed.retryCount + 1} of ${ApprovalsService.MAX_RETRIES}). ${classifiedError}`,
```

#### 5. Surface retry count in frontend
**File**: `apps/web/src/components/approvals/approval-retry-banner.tsx`
**Changes**: Display "Attempt X of 3" in the retry banner alongside the error message. Already has `approval.retryCount` in scope.

### Tests (write alongside implementation — TDD):

#### Unit Tests — recoverStaleRetries:
- Transitions stale `retrying` approvals to `approved_execution_failed`
- Does nothing when no approvals are stale (returns 0)
- Uses `RETRY_STALE_MINUTES` (15min) threshold correctly
- Increments `retryCount` by 1
- Preserves existing `lastError` (does not overwrite with "timed out" when real error exists)
- Sets "timed out" message only when no prior error exists
- Logs warning with count and IDs of recovered approvals
- Handles empty result set gracefully

#### Unit Tests — sendExpiryReminders (enhanced):
- Sends 12h reminder ONLY for approvals expiring in 2-12 hours (range guard)
- Sends 2h critical reminder ONLY for approvals expiring in <2 hours (mutually exclusive)
- Does NOT send both reminders for the same approval (mutual exclusivity verified)
- 2h reminder uses distinct suppression key (`expiry-reminder-final:`)
- 2h reminder has severity 'critical'
- Expired approvals (hoursLeft <= 0) receive neither reminder
- Uses `log.error` in catch handler (QR-009 compliance)

#### Unit Tests — retryExecution notification:
- Notification body includes attempt count ("attempt 2 of 3")
- Max retries notification includes all attempts used

### Success Criteria:

#### Automated Verification:
- [ ] All `recoverStaleRetries` tests pass
- [ ] Enhanced `sendExpiryReminders` tests pass
- [ ] Retry notification tests pass
- [ ] No regressions in existing approval tests

#### Manual Verification:
- [ ] Approval retry banner shows "Attempt X of 3 — [error]"
- [ ] Approval nearing 2h expiry triggers critical reminder
- [ ] Stale retry recovery preserves original error message

---

## Phase 3: Max Retries Escape Hatch (BLOCKER)

### Overview
After 3 failed retries, the approval is permanently stuck. Add a "force enable" option for owners and improve the terminal state messaging.

### Implementation:

#### 1. Add forceExecute method to ApprovalsService
**File**: `apps/api/src/modules/approvals/approvals.service.ts`
**Changes**: New method that allows an owner to bypass the retry mechanism and directly execute the approved action, resetting the retry counter.

```typescript
async forceExecute(approvalId: string, orgId: string, userId: string): Promise<void> {
  // 1. Find approval — must be approved_execution_failed AND retryCount >= MAX_RETRIES
  // 2. Verify userId has 'owner' role in the org
  // 3. Atomic lock: UPDATE status='retrying', lastRetryAt=now()
  //    WHERE status='approved_execution_failed' AND retryCount >= MAX_RETRIES
  //    (same Drizzle pattern as retryExecution line 359-379 but inverted retryCount guard)
  // 4. Execute action (same as retryExecution)
  // 5. On success: status='approved', executedAt=now
  //    DO NOT reset retryCount — it's audit history. Keep the count showing total attempts.
  // 6. On failure: status='approved_execution_failed', increment retryCount
  //    (allows further force attempts — frontend hides button after 5 total)
  // 7. Audit log: 'approval.force_executed', metadata: { attempt: retryCount + 1, forced: true }
}
```

**Why NOT reset retryCount**: The `retryCount` field serves as an audit trail (recorded in audit logs with `metadata.attempt`). Resetting it would create a mismatch where audit says "attempt 3" but DB shows retryCount=0. Instead, keep incrementing — the force-execute is just another attempt with elevated privileges.

**Critical: Set `lastRetryAt = new Date()` in the atomic lock** — this prevents `recoverStaleRetries` from interfering. The stale cron only recovers approvals where `lastRetryAt < 15 minutes ago`. Setting `lastRetryAt` to now gives the force-execute a full 15-minute window before the cron would touch it.

**Cron interference prevention**: The existing `recoverStaleRetries` has NO retryCount guard — it picks up ANY approval with `status='retrying'` that's stale (>15 min). If force-execute takes >15 minutes (slow external API), the cron would reset it. This is acceptable behavior (same as regular retries — if execution stalls for 15min, something is wrong). The cron acts as a safety net for all stuck 'retrying' states regardless of how they got there.

#### 2. Add forceExecute controller endpoint
**File**: `apps/api/src/modules/approvals/approvals.controller.ts`
**Changes**: New endpoint `POST /api/approvals/:id/force-execute` with owner-only role guard.

#### 3. Add frontend force-execute with inline confirmation (two-step)
**File**: `apps/web/src/components/approvals/approval-retry-banner.tsx`
**Changes**: When `retryCount >= MAX_RETRIES`, show a text link (not a primary button) for owners and a "Request Force Enable" option for non-owners.

**For owners — two-step inline expansion**:
```typescript
// Step 1 (collapsed): Text link "Force enable this rule →"
// Step 2 (on click, expand inline): Show context panel:
//   "This will execute: [rule name] → [action description]"
//   "Last failure: [lastError message]"
//   "This action was already approved. Forcing it bypasses the retry limit."
//   [Confirm Force Enable (destructive button)] [Cancel (ghost button)]
//
// Loading state: Button shows spinner + "Executing..." while in progress
// Success: Inline success message "Rule enabled successfully" + auto-collapse after 3s
// Failure: Inline error "Still failing: [new error]. Check integration settings." + remain expanded

// After 5 total attempts (3 auto + 2 force), change to:
//   "This action keeps failing. Please fix the underlying issue before trying again."
//   [Integration Settings] (no more force button)
```

**For non-owners — request path**:
```typescript
// When !isOwner && retryCount >= MAX_RETRIES:
// Show: "Max retries reached."
// [Request Force Enable] button (secondary style)
// On click: sends notification to org owner with one-click approve deep link
// After sending: "Request sent to [ownerName]. They can force-enable from their dashboard."
```

#### 4. Add force-execute request endpoint for non-owners
**File**: `apps/api/src/modules/approvals/approvals.controller.ts`
**Changes**: New endpoint `POST /api/approvals/:id/request-force-execute` that sends a notification to org owners.

```typescript
// Validates: approval exists, is at max retries, requester is org member (not owner)
// Action: sends notification to all org owners with:
//   title: "{requesterName} requested force-enable for: {ruleName}"
//   body: "This rule failed {retryCount} times. Last error: {lastError}"
//   actionUrl: `/approvals/${approvalId}` (deep link for owner)
//   category: 'approvals', severity: 'high'
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `forceExecute` — happy path: owner forces execution, action succeeds, status='approved', retryCount NOT reset (preserved for audit)
- `forceExecute` — action fails: status stays `approved_execution_failed`, retryCount incremented (can try again)
- `forceExecute` — non-owner: throws 403 FORBIDDEN
- `forceExecute` — approval not at max retries (retryCount < 3): throws 409 (use normal retry instead)
- `forceExecute` — approval not found: throws 404
- `forceExecute` — concurrent force attempt: atomic lock prevents double-execution (only one `.returning()` row)
- `forceExecute` — after 5 total attempts (3 auto + 2 force): still succeeds at API level (frontend hides button)
- `forceExecute` — sets lastRetryAt to now (prevents stale cron interference within 15min window)
- `forceExecute` — audit log includes `{ forced: true, attempt: retryCount + 1 }`
- `requestForceExecute` — non-owner: sends notification to all org owners
- `requestForceExecute` — owner calling: throws 400 (owners should use forceExecute directly)
- `requestForceExecute` — approval not at max retries: throws 409

#### Component Tests:
- Retry banner shows text link "Force enable this rule →" for owners at max retries
- Clicking text link expands inline confirmation panel with rule context
- Confirm button shows loading state during execution
- Success: shows "Rule enabled successfully" message, collapses after 3s
- Failure: shows error message, remains expanded
- After 5 total attempts: force button hidden, shows "fix underlying issue" message
- Non-owner sees "Request Force Enable" button instead
- After request sent: shows "Request sent to [ownerName]" confirmation

### Success Criteria:

#### Automated Verification:
- [ ] All `forceExecute` tests pass
- [ ] All `requestForceExecute` tests pass
- [ ] Controller endpoint responds correctly to role checks
- [ ] Type checking passes

#### Manual Verification:
- [ ] After 3 failures, "Force enable this rule →" link appears for owners
- [ ] Clicking link expands inline showing rule name, last error, and confirm button
- [ ] Non-owner sees "Request Force Enable" → sends notification to owner
- [ ] Successful force-execute shows inline success, transitions approval to 'approved' state
- [ ] After 5 total attempts, force option disappears with guidance to fix integration

---

## Phase 4: Notification Consistency & Error Handling Tests

### Overview
Route org-deletion notifications through NotificationsService, fix the fire-and-forget logging level (QR-009), and add integration tests for cross-module notification behavior.

### Implementation:

#### 1. Route org deletion through NotificationsService
**File**: `apps/api/src/modules/organizations/organizations.service.ts`
**Changes**: Replace direct `emailQueue.queueEmailBulk()` calls with `notificationsService.notify()` using a new 'org_lifecycle' category.

```typescript
// Line 248 — replace direct email queue with:
this.notificationsService.notify({
  orgId,
  category: 'org_lifecycle',
  severity: 'critical',
  title: 'Organization scheduled for deletion',
  body: `${ownerName} scheduled "${orgName}" for deletion...`,
  recipients: members.map(m => ({ userId: m.userId, email: m.email, role: 'member' })),
  emailTemplateId: 'org-deletion-initiated',
  emailData: { orgName, ownerName, deletesAt, ... },
}).catch((error) => log.error({ error, orgId }, 'Failed to send deletion notification'));
```

#### 2. Add 'org_lifecycle' to notification constants (ALL THREE arrays)
**File**: `apps/api/src/modules/notifications/constants.ts`
**Changes**: Add 'org_lifecycle' to `MANDATORY_CATEGORIES`, `QUIET_HOURS_EXEMPT_CATEGORIES`, AND `DEFAULT_PREFERENCES`.

```typescript
export const MANDATORY_CATEGORIES = ['billing', 'ownership_transfer', 'org_lifecycle'];
export const QUIET_HOURS_EXEMPT_CATEGORIES = ['billing', 'security', 'rule_alerts', 'system_alerts', 'ownership_transfer', 'policy_violations', 'org_lifecycle'];

// In DEFAULT_PREFERENCES (add new entry):
export const DEFAULT_PREFERENCES = {
  // ... existing 13 categories ...
  org_lifecycle: { emailEnabled: true, emailFrequency: 'immediate' },
};
```

**Why all three**: If 'org_lifecycle' is in MANDATORY_CATEGORIES but not in DEFAULT_PREFERENCES, the NotificationsService preference lookup may return undefined for users who haven't explicitly set preferences, potentially causing emails to be skipped.

**Deployment requirement**: Steps 1 and 2 of Phase 4 MUST ship in the same release. While Step 1 alone won't break (NotificationsService has a defensive fallback: `DEFAULT_PREFERENCES[category] ?? { emailEnabled: true, emailFrequency: 'immediate' }`), shipping them separately means 'org_lifecycle' wouldn't be MANDATORY during the gap — allowing users to disable it via the preferences API. Ship together for clean behavior.

#### 3. Fix fire-and-forget logging level (QR-009)
**File**: `apps/api/src/modules/approvals/approvals.service.ts`
**Changes**: Change all 10 `.catch((error) => log.warn(...))` to `.catch((error) => log.error(...))` per QR-009.

#### 4. Add notification error handling integration tests
**File**: `apps/api/src/modules/notifications/notifications.service.test.ts` (or new integration test file)
**Changes**: Test that notification failures in fire-and-forget context do not crash the calling service.

#### 5. Update DeletionStatusGuard error message for non-owners (with actionable contact)
**File**: `apps/api/src/modules/auth/guards/deletion-status.guard.ts`
**Changes**: At line ~60 where it throws `ForbiddenException`, include role-aware message with actionable next step.

```typescript
// Current: generic "Cancel deletion in Settings" message for everyone
// Fixed: Role-aware message with actionable path

// Query org owner name for the error message:
const owner = await db.select({ name: users.name })
  .from(users)
  .innerJoin(orgMembers, eq(orgMembers.userId, users.id))
  .where(and(eq(orgMembers.orgId, orgId), eq(orgMembers.role, 'owner')))
  .limit(1);

const ownerName = owner[0]?.name || 'the organization owner';

const message = isOwner
  ? 'Your organization is pending deletion. Cancel in Settings > Danger Zone.'
  : `This organization is pending deletion. Contact ${ownerName} to cancel, or wait for them to resolve it.`;

// Response includes additional metadata for the frontend:
// { statusCode: 403, code: 'ACCOUNT_PENDING_DELETION', message, meta: { isOwner, ownerName } }
```

**Frontend handling**: The deletion-banner component uses `meta.ownerName` to display a specific name, making it actionable ("Contact Sarah to cancel") rather than generic ("Contact the organization owner").

### Tests (write alongside implementation — TDD):

#### Unit Tests — Notification consistency:
- Org deletion sends notification through NotificationsService (creates in-app record)
- Org deletion notification respects 'org_lifecycle' as mandatory (emailEnabled always true)
- Org cancellation sends notification through NotificationsService
- Notification failure during deletion does not block the deletion flow
- Notification failure during approval does not crash the cron job

#### Integration Tests — Cross-module:
- Approval cron `expirePendingApprovals` + NotificationsService: notification failure is caught, expiry still processes
- Org deletion + NotificationsService: in-app notification created for all team members
- DeletionStatusGuard: non-owner gets role-appropriate error message

### Success Criteria:

#### Automated Verification:
- [ ] Notification integration tests pass
- [ ] No `log.warn` remains in fire-and-forget catch handlers (all upgraded to `log.error`)
- [ ] DeletionStatusGuard tests pass with role-based messages

#### Manual Verification:
- [ ] After initiating org deletion, in-app notification appears for team members
- [ ] Non-owner team member sees "Contact the organization owner" message when trying to write

---

## Phase 5: Frontend UX Enhancements — Deletion Flow

### Overview
Implement the UX improvements identified by the strategist and consumer reviews: persistent resubscription reminder, progress bar color gradient, improved deletion-pending card.

### Implementation:

#### 1. Persistent subscription reactivation reminder (HIGH FRICTION)
**File**: `apps/web/src/components/settings/deletion-pending-card.tsx`
**Changes**: After successful cancellation, instead of only showing an 8-second toast, render a persistent reminder in TWO locations:

**Location 1 — Global dismissible banner** (most visible):
**File**: `apps/web/src/components/layout/subscription-restoration-banner.tsx` (NEW)
```typescript
// Shows when: org was recently pending deletion AND plan === 'free'
// Position: between global header and page content (all pages)
// Displays: "Your subscription was cancelled during deletion. Reactivate to keep Pro features."
// CTA: "Reactivate Subscription" → billing portal
// Dismissal: localStorage flag with 7-day TTL (avoids extra API call per page load)
// Disappears permanently when: plan !== 'free' (user resubscribed)
```

**Location 2 — Billing tab card** (permanent until resolved):
**File**: `apps/web/src/components/settings/subscription-restoration-card.tsx` (NEW)
```typescript
// Shows when: plan === 'free' AND org.deletionCancelledAt exists within last 30 days
// Displays: "Your subscription was cancelled during the deletion process. Reactivate to restore your Pro plan."
// CTA: "Reactivate Subscription" → billing portal
// NOT dismissible — only disappears when user resubscribes (plan !== 'free')
```

This dual placement ensures the user sees the reminder regardless of which pages they visit.

#### 2. Progress bar color gradient with text escalation
**File**: `apps/web/src/components/settings/deletion-pending-card.tsx`
**Changes**: Progress bar transitions from warning to danger as deadline approaches. **Color is never the sole urgency signal** — text escalates alongside it for accessibility (colorblind-safe).

```typescript
// Color calculation based on days remaining:
const progressColor = daysRemaining <= 3
  ? 'bg-red-500'        // Final 3 days — danger
  : daysRemaining <= 10
    ? 'bg-amber-500'    // Middle period — warning
    : 'bg-amber-400/80'; // Early period — calm warning

// Text escalation (always visible, not color-dependent):
const statusText = daysRemaining <= 3
  ? `Final ${daysRemaining} day${daysRemaining === 1 ? '' : 's'}. After ${formatDate(deletesAt)}, this cannot be undone.`
  : daysRemaining <= 10
    ? `Deletes in ${daysRemaining} days. Cancel to keep your organization.`
    : `Scheduled for deletion in ${daysRemaining} days.`;

// Text styling escalates too:
// daysRemaining <= 3: text-destructive font-medium
// daysRemaining <= 10: text-warning
// else: text-content-secondary
```

**Accessibility**: Progress bar has `aria-label="Organization deletion progress: ${daysRemaining} days remaining out of 30"`. The text label communicates urgency independently of color — colorblind users get the same urgency signal through language escalation ("Scheduled for deletion" → "Cancel to keep" → "Cannot be undone").

#### 3. Final 72-hour urgency escalation
**File**: `apps/web/src/components/settings/deletion-pending-card.tsx`
**Changes**: In the last 3 days, promote the "Cancel Deletion" button from ghost/secondary to primary/danger variant with updated copy.

```typescript
// When daysRemaining <= 3:
// - Card border: border-red-500/20
// - "Cancel Deletion" button variant changes to 'destructive' (red, solid)
// - Copy changes to: "Final {daysRemaining} days. After {date}, this cannot be undone."
```

#### 4. Input validation feedback in type-to-confirm
**File**: `apps/web/src/components/settings/delete-organization-modal.tsx`
**Changes**: Provide visual feedback on the input field as user types/pastes the org slug. Uses full-string validation (works with paste, autocomplete, and keyboard input equally).

```typescript
// Input border state based on value vs. expected slug:
// - Empty: border-edge (neutral)
// - Partial match (value is a prefix of slug): border-amber-400/40 (in progress)
// - Partial mismatch (value is NOT a prefix of slug): border-red-400/40 + subtle shake animation (150ms)
// - Full match: border-emerald-500 + submit button enables

// Implementation: use controlled input with onChange (handles paste/autocomplete natively)
const isPrefix = expectedSlug.startsWith(inputValue);
const isMatch = inputValue === expectedSlug;
const borderClass = !inputValue ? 'border-edge'
  : isMatch ? 'border-emerald-500'
  : isPrefix ? 'border-amber-400/40'
  : 'border-red-400/40';

// On submit attempt with wrong value: shake animation (translateX ±4px, 150ms)
// Uses CSS animation-iteration-count: 2 (not infinite)
// Respects prefers-reduced-motion (no shake, just red border)
```

**Why not per-character highlight**: Paste events, autocomplete, and password managers all insert the full string at once — character-by-character animations become meaningless and potentially glitchy. Full-string validation works regardless of input method.

#### 5. Fix deletion banner for non-owners
**File**: `apps/web/src/components/layout/deletion-banner.tsx`
**Changes**: Already shows different message for non-owners ("Contact the owner"). Verify this aligns with the backend guard message update from Phase 4.

### Tests (write alongside implementation — TDD):

#### Component Tests:
- Deletion-pending-card renders danger state when daysRemaining <= 3
- Deletion-pending-card renders warning state when daysRemaining > 3
- Deletion-pending-card text escalates: "Scheduled" → "Cancel to keep" → "Cannot be undone"
- Progress bar color matches expected tier based on days remaining
- Progress bar has correct aria-label with days remaining
- Subscription-restoration-banner renders on all pages when plan is 'free' and recently cancelled
- Subscription-restoration-banner dismissible via localStorage (7-day TTL)
- Subscription-restoration-card (billing tab) renders when plan is 'free' and was recently cancelled
- Subscription-restoration-card (billing tab) hidden when plan is 'pro'
- Delete modal: empty input → neutral border
- Delete modal: partial prefix → amber border
- Delete modal: non-prefix mismatch → red border
- Delete modal: full match → green border + submit enabled
- Delete modal: paste full slug → immediately shows green border (not character-by-character)
- Delete modal: submit with wrong value → shake animation
- Delete modal: submit button disabled until full slug match

### Success Criteria:

#### Automated Verification:
- [ ] Component tests pass
- [ ] Type checking passes
- [ ] No lint errors

#### Manual Verification:
- [ ] Delete org → cancel deletion → persistent subscription reminder shows on billing tab AND global banner
- [ ] Deletion pending card shows red styling + "Cannot be undone" text in final 3 days
- [ ] Type-to-confirm input border turns green on full slug match (paste works immediately)
- [ ] Non-owner banner shows "Contact [ownerName] to cancel"

---

## Phase 6: Frontend UX Enhancements — Approval Expiry

### Overview
Implement three-phase urgency model on approval cards and enhanced ExpiryRing behavior.

### Implementation:

#### 1. Three-phase urgency on approval cards (proportional to approval window)
**File**: `apps/web/src/components/approvals/approval-card.tsx`
**Changes**: Replace existing urgency calculation with a proportional model that preserves current behavior for standard approvals while scaling for longer windows.

**Current thresholds (being replaced)**: `<10min = critical`, `<30min = warning`, `>30min = normal`

**New proportional model**: Thresholds scale with the approval's total expiry window. For a standard 24h approval, urgency should activate in the final hours — not 12+ hours early.

```typescript
// Calculate proportional urgency based on total approval window:
const totalWindowMs = new Date(approval.expiresAt).getTime() - new Date(approval.createdAt).getTime();
const timeLeftMs = new Date(approval.expiresAt).getTime() - Date.now();

// Defensive: prevent division by zero or negative windows (bad data, clock skew)
const fractionRemaining = totalWindowMs > 0 ? timeLeftMs / totalWindowMs : 0;

// Urgency tiers (proportional):
// Calm (>25% remaining): No background treatment, default ExpiryRing
// Attentive (8-25% remaining): bg-amber-50/50 dark:bg-amber-950/10, amber ExpiryRing
// Critical (<8% remaining OR <2h, whichever comes first): bg-red-50/50 dark:bg-red-950/10, red ExpiryRing

const urgencyTier = isExpired ? 'expired'
  : (fractionRemaining < 0.08 || timeLeftMs < 2 * 60 * 60 * 1000) ? 'critical'
  : fractionRemaining < 0.25 ? 'attentive'
  : 'calm';
```

**Edge case handling**:
- `totalWindowMs === 0` (createdAt === expiresAt): `fractionRemaining` defaults to 0, which is `< 0.08` → correctly shows 'critical'
- `totalWindowMs < 0` (createdAt > expiresAt, bad data): `fractionRemaining` defaults to 0 → correctly shows 'critical'
- `timeLeftMs < 0` but `isExpired` prop is stale: `fractionRemaining` is negative → `< 0.08` → shows 'critical' (safe visual state until parent re-renders with `isExpired=true`)

**IMPORTANT — String value rename**: This change renames urgency values from `'warning'→'attentive'` and `'normal'→'calm'`. The following locations in `approval-card.tsx` must be updated simultaneously:
- Line 103: `urgency === 'critical'` → unchanged
- Line 106: `urgency === 'warning'` → `urgency === 'attentive'`
- Line 128: `urgency === 'critical'` → unchanged
- Line 131: `urgency === 'warning'` → `urgency === 'attentive'`
- Line 134: `urgency === 'expired'` → unchanged
- Line 137: `urgency === 'normal'` → `urgency === 'calm'`

**ExpiryRing is NOT affected** — it receives `approval.expiresAt` directly and calculates its own internal progress, not using the `urgency` variable.

**Result for common approval windows**:
- 24h approval: attentive at 6h remaining, critical at ~2h remaining
- 48h approval: attentive at 12h remaining, critical at ~4h (capped at 2h absolute)
- 4h approval: attentive at 1h remaining, critical at ~20min remaining

This preserves the "urgency in the final stretch" behavior users expect while adding the intermediate tier.

**Accessibility**: Urgency is NEVER communicated by color alone. Each tier adds text alongside the tint:
- Calm: "{time} remaining" (default text)
- Attentive: "{time} remaining" (amber text-warning color)
- Critical: "Expiring soon — {time} remaining" (red text-destructive + `aria-label="urgent: expiring in {time}"`)

**No pulsing border**: Static `ring-1 ring-red-500/30` for critical tier. No infinite animation. For the transition-to-critical moment, a one-time 300ms scale-in on the urgency badge, disabled under `prefers-reduced-motion`.

#### 2. Enhanced time display
**File**: `apps/web/src/components/approvals/approval-card.tsx`
**Changes**: For approvals with >2h remaining, show absolute time alongside relative ("11h remaining — expires at 3:00 PM").

#### 3. ExpiryRing update frequency
**File**: `apps/web/src/components/approvals/expiry-ring.tsx`
**Changes**: Already updates every 60s normally and 10s when <1h. Add: update every 1s when <5 minutes (for smooth final depletion visual).

```typescript
// Line where interval is set:
const interval = minutesLeft < 5 ? 1000 : minutesLeft < 60 ? 10_000 : 60_000;
```

#### 4. Approval expired transition
**File**: `apps/web/src/components/approvals/approval-card.tsx`
**Changes**: When an approval transitions from pending to expired while visible, animate the transition: fade opacity to 60%, collapse action buttons, show "Expired" badge.

### Tests (write alongside implementation — TDD):

#### Component Tests:
- ApprovalCard renders calm tier (no background) when >25% time remaining
- ApprovalCard renders attentive tier (amber tint) when 8-25% time remaining
- ApprovalCard renders critical tier (red ring, no animation) when <8% OR <2h remaining
- Critical tier uses absolute 2h cap regardless of total window (24h approval at 1.5h = critical)
- Edge case: createdAt === expiresAt (totalWindowMs=0) → renders 'critical' (defensive guard)
- Edge case: createdAt > expiresAt (bad data) → renders 'critical' (defensive guard)
- Edge case: very short window (10min approval at 9min remaining) → renders 'critical' (2h absolute cap triggers correctly)
- ExpiryRing updates every 1s when <5 minutes
- ApprovalCard shows absolute time ("expires at X:XX PM") for >2h remaining
- Critical tier text says "Expiring soon — {time} remaining" (not just time alone)
- Critical tier has `aria-label="urgent: expiring in {time}"`
- No pulsing animation exists on any tier
- `prefers-reduced-motion`: no entrance animation on urgency badge
- All 7 urgency-conditional renders use new string values ('calm', 'attentive') not old ('normal', 'warning')

### Success Criteria:

#### Automated Verification:
- [ ] Component tests pass
- [ ] No type errors
- [ ] Accessibility: all urgency states have aria-label descriptions
- [ ] No `animation: infinite` in any urgency-related CSS

#### Manual Verification:
- [ ] 24h approval at 18h remaining: calm (no tint)
- [ ] 24h approval at 5h remaining: attentive (amber tint)
- [ ] 24h approval at 1.5h remaining: critical (red ring, "Expiring soon" text)
- [ ] ExpiryRing smoothly depletes in final minutes
- [ ] Absolute time shown is correct for user's timezone

---

## Phase 7: Frontend UX Enhancements — Notification Reliability

### Overview
Improve notification center error handling for fetch-on-open architecture, add urgency indicators to the bell badge, and enhance empty states.

**Architecture note**: NotificationCenter fetches data when `isOpen` toggles (event-driven), NOT via continuous polling. All error/health patterns must align with this fetch-on-open model.

### Implementation:

#### 1. Fetch-on-open error state with stale data indicator
**File**: `apps/web/src/components/notifications/notification-center.tsx`
**Changes**: Track fetch failures and last successful fetch time. When fetch fails on panel open, show inline error. After 2 consecutive open-fail cycles, show a persistent stale-data dot on the bell icon.

```typescript
const [lastFetchFailed, setLastFetchFailed] = useState(false);
const [lastSuccessAt, setLastSuccessAt] = useState<Date | null>(null);
const [consecutiveOpenFailures, setConsecutiveOpenFailures] = useState(0);

// In the isOpen useEffect:
useEffect(() => {
  if (isOpen) {
    fetchNotifications({ limit: 60 })
      .then(() => {
        setLastFetchFailed(false);
        setLastSuccessAt(new Date());
        setConsecutiveOpenFailures(0);
      })
      .catch(() => {
        setLastFetchFailed(true);
        setConsecutiveOpenFailures(prev => prev + 1);
      });
    // ... digest status fetch unchanged
  }
}, [isOpen, fetchNotifications]);

// Render inside panel (when lastFetchFailed):
// <div className="border-t px-3 py-2 text-xs text-content-tertiary bg-warning/5">
//   Couldn't load notifications.
//   {lastSuccessAt && ` Last updated ${formatRelative(lastSuccessAt)}.`}
//   <button onClick={() => fetchNotifications({ limit: 60 })}>Retry</button>
// </div>

// Bell icon (when consecutiveOpenFailures >= 2):
// Show a small amber dot indicator on the bell (stale data signal)
```

#### 2. Notification bell urgency indicator (static, not pulsing)
**File**: `apps/web/src/components/notifications/notification-center.tsx` (bell section)
**Changes**: When there's an unread notification with severity 'critical' and category 'approvals', show a red badge ring (static, not animated) to indicate urgent unread items. Respects `prefers-reduced-motion`.

```typescript
// When hasUrgent (critical approval notification unread):
// Badge gets: ring-2 ring-red-500/60 (static red ring around the count badge)
// One-time entrance animation on badge appearance: scale(0.8) → scale(1) over 200ms
// @media (prefers-reduced-motion: reduce) — no entrance animation, static badge only
```

#### 3. Empty state enhancement
**File**: `apps/web/src/components/notifications/notification-center.tsx`
**Changes**: In the "All caught up" empty state, add a secondary line: "Notifications are delivered when you open this panel." (accurate to architecture — NOT "real-time" which implies WebSocket).

#### 4. Notification click-through destinations
**File**: `apps/web/src/components/notifications/notification-item.tsx`
**Changes**: Every notification type must navigate somewhere when clicked. Define destinations:

```typescript
const NOTIFICATION_DESTINATIONS: Record<string, (notification) => string> = {
  'org_lifecycle': (n) => n.metadata?.isOwner ? '/settings?tab=danger-zone' : '/settings?tab=organization',
  'approvals': (n) => `/approvals/${n.metadata?.approvalId}`,
  'billing': () => '/settings?tab=billing',
  'rule_alerts': (n) => `/rules/${n.metadata?.ruleId}`,
  // ... all categories must have a destination
};
```

### Tests (write alongside implementation — TDD):

#### Component Tests:
- NotificationCenter shows error state when fetch fails on panel open
- NotificationCenter clears error state after successful re-fetch
- NotificationCenter shows "Last updated X ago" when previous success exists
- Bell shows stale-data amber dot after 2 consecutive open-fail cycles
- Bell shows static red ring when critical approval notification exists
- Bell red ring has no animation when `prefers-reduced-motion` is active
- Empty state displays "delivered when you open this panel" message
- Notification items navigate to correct destinations on click

### Success Criteria:

#### Automated Verification:
- [ ] Component tests pass
- [ ] No type errors
- [ ] Accessibility: reduced-motion media query tested

#### Manual Verification:
- [ ] Kill API → open notification panel → shows "Couldn't load notifications" with Retry button
- [ ] Open panel again (2nd failure) → bell gets amber dot
- [ ] Restore API → open panel → error clears, amber dot disappears
- [ ] Critical approval notification → bell badge has red ring (no pulse/animation)
- [ ] Click notification → navigates to correct page

---

## Phase 8: Resolve "A team member" in notifications + Suppression Window Fix

### Overview
Fix notification personalization (replace "A team member" with actual names) and adjust expiry digest suppression window to prevent near-duplicate emails.

### Implementation:

#### 1. Resolve actual names in approval notifications
**File**: `apps/api/src/modules/approvals/approvals.service.ts`
**Changes**: In notification calls that reference the requester/approver, resolve their name and include it.

**For single-notification methods** (approve, requestApproval — one user per call):
```typescript
// In the approve() method notification (line ~204):
const approverName = await this.resolveUserName(userId);
// Use in notification body: "${approverName} approved your request"

// In requestApproval() notification (line ~76):
const requesterName = await this.resolveUserName(requestedBy);
// Use in notification body: "${requesterName} requested approval for..."
```

**For cron/batch methods** (sendExpiryReminders, recoverStaleRetries — multiple users per call, QR-015 compliance):
```typescript
// Bulk-load ALL user names before the loop:
const userIds = pendingApprovals.map(a => a.requestedBy);
const userNames = await this.resolveUserNames(userIds); // single query
// Then inside loop: userNames.get(approval.requestedBy) ?? 'A team member'
```

**Helper methods**:
```typescript
// Single-user resolution (for non-batch contexts):
private async resolveUserName(userId: string): Promise<string> {
  const [user] = await db.select({ name: users.name, email: users.email })
    .from(users).where(eq(users.id, userId)).limit(1);
  return user?.name || user?.email || 'A team member';
}

// Batch resolution (for cron/loop contexts — QR-015 compliant):
private async resolveUserNames(userIds: string[]): Promise<Map<string, string>> {
  if (userIds.length === 0) return new Map();
  const resolved = await db.select({ id: users.id, name: users.name, email: users.email })
    .from(users).where(inArray(users.id, [...new Set(userIds)]));
  return new Map(resolved.map(u => [u.id, u.name || u.email || 'A team member']));
}
```

**Fallback resolution chain**: name → email → "A team member". Using email as secondary fallback gives audit trail value when names are missing.

#### 2. Increase expiry digest suppression window
**File**: `apps/api/src/modules/approvals/approvals.service.ts`
**Changes**: Change approver expiry digest suppression from 1 hour to 4 hours to prevent near-simultaneous duplicate emails.

```typescript
// Line ~656 (suppressionKey for digest):
// Current: suppressionKey: `approver-expiry-digest:${orgId}:${now.toISOString().slice(0, 13)}`
// This creates a 1h window based on ISO hour

// Fixed: Use explicit 4h window
suppressionKey: `approver-expiry-digest:${orgId}`,
suppressionWindowMs: 4 * 60 * 60 * 1000,
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `resolveUserName` — returns name when user found with name
- `resolveUserName` — returns email when user found without name (fallback chain)
- `resolveUserName` — returns "A team member" when user not found at all
- `resolveUserNames` (batch) — returns Map with all resolved names in single query
- `resolveUserNames` (batch) — deduplicates input userIds
- `resolveUserNames` (batch) — handles empty array gracefully (returns empty Map)
- Approval request notification includes requester's actual name
- Approval response notification includes approver's actual name
- Cron batch context uses `resolveUserNames` (single query, not N queries)
- Expiry digest uses 4h suppression window (test via suppressionKey/window params)

### Success Criteria:

#### Automated Verification:
- [ ] Name resolution tests pass
- [ ] Suppression window test passes
- [ ] No N+1 queries introduced (verify name resolution is single query, not in loop — QR-015)

#### Manual Verification:
- [ ] Request approval → approver notification shows requester name, not "A team member"
- [ ] Two approvals expire 30 min apart → single digest email (not two)

---

## Testing Strategy

Tests are integrated into each phase above (TDD approach). Summary of all test files:

| File | Phase | Coverage Added |
|------|-------|---------------|
| `organizations.service.test.ts` | 1 | 13 new tests (deletion with transaction + double-failure + cancellation + stats + status) |
| `deletion-purge.processor.test.ts` (NEW) | 1 | 4 tests (org purge + user purge + batch process) |
| `approvals.service.test.ts` | 2, 3 | 8 new tests (stale recovery) + 7 tests (expiry reminders with mutual exclusivity) + 10 tests (forceExecute + requestForceExecute) |
| `notifications.service.test.ts` | 4 | 5 integration tests (cross-module error handling) |
| `deletion-status.guard.test.ts` (NEW or existing) | 4 | 2 tests (role-based error messages with owner name) |
| Frontend component tests — deletion flow | 5 | 17 tests (progress bar tiers, text escalation, restoration banner, deletion modal validation) |
| Frontend component tests — approval urgency | 6 | 14 tests (proportional urgency, edge cases, string rename, accessibility, no-animation) |
| Frontend component tests — notifications | 7 | 8 tests (fetch-on-open error, stale indicator, bell urgency, click-through) |

**Total new tests: ~79**

---

## Performance Considerations

- **Name resolution (Phase 8)**: Single-notification methods use `resolveUserName()` (1 query per call). Cron/batch methods use `resolveUserNames()` with `inArray` (1 query per batch regardless of size). QR-015 compliant — no N+1 queries in loops.
- **Suppression window change**: Longer window (4h vs 1h) means fewer Redis lookups per cycle
- **ExpiryRing 1s updates**: Only activates for approvals <5min remaining. At most 1-2 approvals in this state at any time. Uses `requestAnimationFrame` for smooth visual depletion (avoids setInterval drift). No performance concern.
- **Notification routing change (Phase 4)**: Going through NotificationsService adds preference lookup + suppression check per recipient. For org deletion (typically <20 members), this is negligible.
- **Proportional urgency calculation (Phase 6)**: Computed on render from `createdAt` and `expiresAt` — two Date operations and one division. Negligible compared to existing `timeLeft` calculation.
- **Subscription-restoration banner (Phase 5)**: Dismissal stored in localStorage (no API call). Visibility check is a simple plan === 'free' comparison from already-fetched org data.

---

## Quality Rules Compliance

| Rule | Relevant? | How Satisfied |
|------|-----------|---------------|
| QR-001: No sequential loop updates | Yes | Phase 8 resolves names in bulk before loop; Phase 2 stale recovery uses batch UPDATE with inArray |
| QR-002: All queries must have limits | Yes | All new queries include `.limit()` — resolveUserName uses `.limit(1)`, cron queries paginate |
| QR-003: No raw parseInt | No | No parseInt usage in this plan |
| QR-004: JSONB typed access | No | No JSONB column access in this plan |
| QR-005: Rate limiting fail closed | No | No new rate limiting in this plan |
| QR-006: Dedup/idempotency TTL | Yes | Suppression window change (Phase 8) uses explicit `suppressionWindowMs` not just key-based dedup |
| QR-007: Token format validation | No | No token validation in this plan |
| QR-008: Public endpoints rate limited | No | No new public endpoints |
| QR-009: Fire-and-forget ERROR logging | Yes | Phase 4 upgrades all `.catch(log.warn)` to `.catch(log.error)` across approvals service |
| QR-010: Loops must have timeouts | No | No new polling loops added |
| QR-011: DB commit before side-effect | Yes | Phase 1 reorders initiateOrgDeletion: DB write first, then Stripe cancellation with compensation |
| QR-012: No hardcoded string literals | Yes | New 'org_lifecycle' category added to constants file, not hardcoded in service |
| QR-013: Centralized config | No | No new env vars needed |
| QR-014: Distinct states | No | No new status fields conflated |
| QR-015: Bulk-load before loop | Yes | Phase 8 uses bulk user name resolution for cron batches |

---

## Migration Notes

- **New email template**: `org-deletion-complete.tsx` — created AND registered in template registry (Phase 1, step 4)
- **New API endpoints**: `POST /api/approvals/:id/force-execute` (owner-only) + `POST /api/approvals/:id/request-force-execute` (non-owner) — backward compatible (additive)
- **Notification category**: 'org_lifecycle' added to MANDATORY_CATEGORIES, QUIET_HOURS_EXEMPT_CATEGORIES, AND DEFAULT_PREFERENCES — existing users get default preferences (emailEnabled: true, emailFrequency: 'immediate')
- **Urgency threshold change**: Approval card urgency thresholds change from absolute (10min/30min) to proportional (8%/25% of total window, capped at 2h absolute for critical). This is a behavioral change — users see urgency earlier for long-lived approvals.
- **No database migrations required** — all changes are code-level

---

## References

- Original issue: GitHub #308
- Business review: Stripe failure risk, transaction boundary violation
- UX review: Three-phase urgency, character-match confirmation, progress gradient
- Consumer review: 2 blockers (Stripe 500, max-retry terminal), 4 high-friction issues
- Quality rules: `docs/context/quality-rules.md`
- Audit baseline: `docs/context/audit-baseline.md`
- Dev workflow: `docs/context/dev-workflow.md`
- Similar test patterns: `apps/api/src/modules/billing/billing.service.test.ts`
