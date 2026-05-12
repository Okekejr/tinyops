## AI Context Summary

- **Purpose**: Fix 7 async race conditions and resource leaks across rules, pr-health, integrations, and auth modules — with full UX hardening so fixes are visible and actionable to users
- **Use When**: Implementing issue #385 fixes
- **Key Components**: rules.service.ts, pr-health.service.ts, pr-health-digest.service.ts, org-scan.service.ts, security-alert.service.ts, operation-group-card.tsx, delivery-log.tsx, repo-switch-confirm.tsx, monitoring-degraded-banner.tsx
- **Critical Dependencies**: BullMQ email queue, Redis state stores, notifications service, failed-operations system, scheduler-retry.processor.ts
- **Common Patterns**: failedOperations.record(), NotificationsService.notify(), BullMQ triggerQueue.add(), RedisStateStore
- **Related Files**: docs/context/quality-rules.md, packages/db/src/schema/failed-operations.ts, packages/db/src/schema/notifications.ts, packages/shared/src/constants/operations-health.ts

---

# Async Race Conditions & Resource Leaks — Implementation Plan (Issue #385)

## Skills To Be Used

- **manage-tests**: Use during all phases for TDD-style test specifications

## Overview

Fix 7 async/race condition bugs that cause incorrect state, resource leaks, and silent failures across three modules. Each backend fix is paired with frontend UX hardening based on Business, UX, and Consumer Advocate reviews — ensuring users can see accurate system state, receive notifications when things fail, and manually recover.

## Current State Analysis

### Key Discoveries:
- Bug 1 (`rules.service.ts:317-323`): `updateSchedulerStatus()` IS called and persists to DB. The `scheduler_registration_failed` notification is already emitted by `scheduler-retry.processor.ts:38-44` when retries exhaust. The `rule_recovered` trigger is already handled by `notification-trigger.processor.ts`. The remaining gap: no `schedulerLastVerifiedAt` timestamp, and frontend list page shows "Schedule paused" badge but the mode pill still shows green "Live."
- Bug 2 (`pr-health.service.ts:128-180`): When `switchInProgress.has(orgId)` returns true (line 129), the function returns `{ status: 'running' }` without `targetRepo`. Frontend polls Redis where old "completed" state may persist within its 120s TTL.
- Bug 3 (`pr-health.service.ts:744-746`): Counter increments BEFORE `activatePack()`. If it fails, counter is already incremented. With MAX=3, only 2 real attempts happen.
- Bug 4 (`org-scan.service.ts:363-489`): `waitForSlot()` rejects at line 365, execution returns early, but `releaseSlot()` at line 489 in `finally` still fires — decrementing `semaphore.active` below 0.
- Bug 5 (`org-scan.service.ts:117-131`): `startCleanupInterval()` called in constructor. The interval callback may throw; wrapping the callback body in try-catch prevents unhandled exceptions from killing the process.
- Bug 6 (`pr-health-digest.service.ts:267-288`): `sentCount++` only fires on successful sends. But `lastAlertedAt` update fires for ALL findings in that org/repo if `sentCount > 0` — so 3 failed recipients' findings are marked "alerted" and won't appear in the next digest.
- Bug 7 (`security-alert.service.ts:135-156`): Each `.catch()` swallows errors. `Promise.all` always resolves. `markAlerted()` called at line 41 BEFORE `sendSecurityAlert()`. Alert is permanently lost if all emails fail.

### Existing Infrastructure Available:
- `failedOperations` table + `FailedOperationsService.record()` — already handles email failures; is `@Global()` module (no import needed)
- `NotificationsService.notify()` — creates in-app notification + queues email via BullMQ (3 retries, exponential backoff). Requires `NotificationRecipient` with `userId`, `email`, `role` fields.
- `scheduler-retry.processor.ts` — already emits `scheduler_registration_failed` notification via BullMQ `triggerQueue.add()` when retries exhaust
- `notification-trigger.processor.ts` — already handles `rule_recovered` and `scheduler_registration_failed` trigger types
- `OperationsHealthPanel` + `OperationGroupCard` — displays failed operations by category
- `DeliveryLog` — shows sent/failed with green/red dots
- `MonitoringDegradedBanner` — shows recovery attempts
- Shared types: `FailedOpCategory`, `FailedOpOperation` in `packages/shared/src/constants/operations-health.ts`

## What We're NOT Doing

- Creating a new `security_alert_deliveries` table (reuse existing `notificationDeliveryLog` + `failedOperations`)
- Building a full "System Health" dashboard (existing `OperationsHealthPanel` is sufficient)
- Adding webhook/SMS fallback channels for security alerts (email retry via BullMQ is enough)
- Rewriting the semaphore system (simple boolean guard is sufficient)
- Changing the 20-hour digest cycle timing (fix the per-member tracking instead)
- Wrapping `setInterval()` in try-catch (it never throws; guard the callback body instead)

## Implementation Approach

**Phase 0 (Schema + Types)** runs first — all schema columns, shared type updates, and Drizzle migration are done upfront so subsequent phases have correct types available. Then work in priority order (highest-impact bugs first).

---

## Phase 0: Schema, Shared Types, and Migration

### Overview
Add all new schema columns, update shared types, and generate Drizzle migration before any service code changes. This ensures TypeScript types are correct throughout all subsequent phases.

### Implementation:

#### 1. Add `schedulerLastVerifiedAt` to rules schema
**File**: `packages/db/src/schema/rules.ts`
```typescript
schedulerLastVerifiedAt: timestamp('scheduler_last_verified_at', { withTimezone: true }),
```

#### 2. Add `prHealthLastRecoveryAt` to organizations schema
**File**: `packages/db/src/schema/organizations.ts`
```typescript
prHealthLastRecoveryAt: timestamp('pr_health_last_recovery_at', { withTimezone: true }),
```

#### 3. Add `schedulerLastVerifiedAt` to shared `Rule` type
**File**: `packages/shared/src/types/rule.ts`
```typescript
// Add after line 27 (lastScheduledAt):
schedulerLastVerifiedAt: string | null;
```

#### 4. Add `security_alert` and `send_security_alert` to shared operations constants
**File**: `packages/shared/src/constants/operations-health.ts`
```typescript
export const FAILED_OP_CATEGORIES = {
  COMMIT_STATUS: 'commit_status',
  PR_COMMENT: 'pr_comment',
  EMAIL_NOTIFICATION: 'email_notification',
  EXECUTION_NOTIFICATION: 'execution_notification',
  RECOVERY: 'recovery',
  SECURITY_ALERT: 'security_alert',  // ADD
} as const;

export const FAILED_OP_OPERATIONS = {
  SET_COMMIT_STATUS: 'set_commit_status',
  SET_PENDING_STATUS: 'set_pending_status',
  PR_COMMENT: 'pr_comment',
  SEND_ALERT_EMAIL: 'send_alert_email',
  LIMIT_REACHED: 'limit_reached',
  AUTO_RECOVERY: 'auto_recovery',
  SEND_SECURITY_ALERT: 'send_security_alert',  // ADD
  SEND_DIGEST_EMAIL: 'send_digest_email',  // ADD
} as const;
```

#### 5. Generate Drizzle migration
```bash
cd packages/db && pnpm drizzle-kit generate
```

#### 6. Apply migration
```bash
DATABASE_URL=<from apps/api/.env.local> pnpm --filter @tinyops/db db:migrate
```

### Success Criteria:
- [ ] Migration SQL generated and applies cleanly
- [ ] `pnpm typecheck` passes across all packages
- [ ] No breaking changes to existing queries

---

## Phase 1: Security Alert Silent Failure (Bug #7) — CRITICAL

### Overview
Security alerts bypass the notification system entirely. Route them through `NotificationsService.notify()` for in-app persistence + BullMQ email retry. Only mark cooldown after confirmed delivery. Add a secondary admin notification when delivery totally fails.

### Implementation:

#### 1. Inject dependencies into SecurityAlertService
**File**: `apps/api/src/modules/auth/security-alert.service.ts`
**Changes**: Add `NotificationsService` and `FailedOperationsService` to constructor. `NotificationsModule` is already imported in `auth.module.ts` (line 18). `FailedOperationsModule` is `@Global()` so no import needed.

```typescript
import { NotificationsService } from '../notifications/notifications.service';
import { FailedOperationsService } from '../system/failed-operations.service';
import { FAILED_OP_CATEGORIES, FAILED_OP_OPERATIONS } from '@tinyops/shared';

constructor(
  @Inject('REDIS') private readonly redis: IORedis | null,
  private readonly notificationsService: NotificationsService,
  private readonly failedOpsService: FailedOperationsService,
) {}
```

#### 2. Rewrite `sendSecurityAlert` to use notification system
**File**: `apps/api/src/modules/auth/security-alert.service.ts`
**Changes**: Replace direct `sendTemplateEmail` calls with `NotificationsService.notify()`. Return delivery success boolean. Include full `NotificationRecipient` objects with `userId`, `email`, and `role`.

```typescript
private async sendSecurityAlert(
  orgId: string,
  notifyRoles: ('owner' | 'admin')[],
  data: { eventSummary: string; count: number; metadata: Record<string, unknown> },
): Promise<boolean> {
  const db = getDb();
  const [org] = await db.select({ name: organizations.name })
    .from(organizations).where(eq(organizations.id, orgId)).limit(1);
  if (!org) return false;

  const members = await db.select({ userId: orgMembers.userId, email: users.email, role: orgMembers.role })
    .from(orgMembers)
    .innerJoin(users, eq(users.id, orgMembers.userId))
    .where(eq(orgMembers.orgId, orgId))
    .limit(200);

  const recipients = members
    .filter(m => notifyRoles.includes(m.role as 'owner' | 'admin') && m.email)
    .map(m => ({ userId: m.userId, email: m.email!, role: m.role }));

  if (recipients.length === 0) return false;

  const appUrl = appConfig.frontendUrl;
  const now = new Date();
  const windowStart = new Date(now.getTime() - 3600_000);

  const result = await this.notificationsService.notify({
    orgId,
    category: 'security',
    title: `Security alert: ${data.eventSummary}`,
    body: `${data.count} ${data.eventSummary} detected on ${org.name} in the last hour.`,
    actionUrl: `/audit-log?resourceType=auth&from=${windowStart.toISOString()}&to=${now.toISOString()}`,
    resourceType: 'security_alert',
    resourceId: `sa-${orgId}-${Date.now()}`,
    severity: 'danger',
    recipients,
    emailTemplateId: 'security-alert',
    emailSubject: `Security alert: ${data.eventSummary} on ${org.name}`,
    emailData: {
      orgName: org.name,
      eventSummary: data.eventSummary,
      eventCount: data.count,
      timeWindow: 'in the last hour',
      ip: data.metadata.ip ? String(data.metadata.ip) : null,
      auditLogUrl: `${appUrl}/audit-log?resourceType=auth&from=${windowStart.toISOString()}&to=${now.toISOString()}`,
      sessionsUrl: `${appUrl}/settings?tab=security`,
      appUrl,
    },
    suppressionKey: `security-alert-${orgId}`,
    suppressionWindowMs: 4 * 3600_000,
  });

  if (result.sent === 0 && result.failed > 0) {
    await this.failedOpsService.record({
      orgId,
      category: FAILED_OP_CATEGORIES.SECURITY_ALERT,
      operation: FAILED_OP_OPERATIONS.SEND_SECURITY_ALERT,
      severity: 'critical',
      title: `Security alert delivery failed: ${data.eventSummary}`,
      detail: `All ${result.failed} email(s) failed to deliver. Alert is visible in the notification center. View the audit log to see the triggering event.`,
      context: { eventSummary: data.eventSummary, count: data.count, metadata: data.metadata, auditLogUrl: `/audit-log?resourceType=auth&from=${windowStart.toISOString()}&to=${now.toISOString()}` },
      retryable: 'yes',
    });

    // Send a secondary in-app notification specifically about delivery failure
    await this.notificationsService.notify({
      orgId,
      category: 'system_alerts',
      title: 'Security alert email could not be delivered',
      body: `A security alert ("${data.eventSummary}") was detected but email delivery to your team failed. The alert is in your notification center, but team members may not see it unless they log in.`,
      actionUrl: `/audit-log?resourceType=auth&from=${windowStart.toISOString()}&to=${now.toISOString()}`,
      resourceType: 'security_alert',
      resourceId: `sa-delivery-fail-${orgId}-${Date.now()}`,
      severity: 'danger',
      recipients,
    });

    return false;
  }

  alertLogger.info({ orgId, sent: result.sent, failed: result.failed }, 'Security alert dispatched');
  return true;
}
```

#### 3. Move `markAlerted` to after successful delivery
**File**: `apps/api/src/modules/auth/security-alert.service.ts`
**Changes**: In `onTokenRejected` (line 40-43), only call `markAlerted` after confirmed delivery.

```typescript
// Replace lines 41-43:
const delivered = await this.sendSecurityAlert(orgId, config.notifyRoles, {
  eventSummary: 'failed authentication attempts',
  count,
  metadata,
});
if (delivered) {
  this.markAlerted(orgId);
}
```

#### 4. Add `security_alert` category to frontend OperationGroupCard
**File**: `apps/web/src/components/dashboard/operation-group-card.tsx`
**Changes**: Add category labels and descriptions with actionable copy.

```typescript
const CATEGORY_LABELS: Record<string, string> = {
  commit_status: 'Commit Status Failed',
  pr_comment: 'PR Comment Failed',
  email_notification: 'Email Delivery Issues',
  execution_notification: 'Notification Failed',
  recovery: 'Recovery Blocked',
  security_alert: 'Security Alert Delivery Failed',
};

const CATEGORY_DESCRIPTIONS: Record<string, string> = {
  commit_status: 'GitHub check status could not be posted to the PR.',
  pr_comment: 'A policy comment could not be posted to the PR.',
  email_notification: 'Alert emails failed to deliver to recipients.',
  execution_notification: 'Execution limit notification could not be sent.',
  recovery: 'Auto-recovery failed. Manual action may be required.',
  security_alert: 'A security alert email could not reach recipients. The alert is still in your notification center.',
};

// Per-category retry button tooltips (shown on hover over "Retry All"):
const RETRY_TOOLTIPS: Record<string, string> = {
  commit_status: 'Retries posting the commit status to GitHub',
  pr_comment: 'Retries posting the comment to the PR',
  email_notification: 'Retries sending the failed emails',
  execution_notification: 'Retries sending the notification',
  recovery: 'Retries the auto-recovery process',
  security_alert: 'Re-sends the security alert email to your admins',
};
```

Import `Tooltip` from `@/components/ui/tooltip` and add to the Retry All button:
```tsx
import { Tooltip } from '@/components/ui/tooltip';

<Tooltip content={RETRY_TOOLTIPS[group.category] ?? 'Retry these operations'}>
  <Button ... onClick={handleRetryAll}>Retry All</Button>
</Tooltip>
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `security-alert.service.spec.ts`:
  - When all emails succeed → `markAlerted` IS called, no failed operation recorded
  - When all emails fail → `markAlerted` NOT called, failed operation recorded with `severity: 'critical'`, secondary delivery-failure notification sent
  - When some emails succeed → `markAlerted` IS called (partial success), no failed op
  - Alert persists in-app (notifications table) regardless of email outcome
  - Cooldown not entered on total failure
  - `suppressionKey` is set to `security-alert-${orgId}` with 4-hour window
  - Recipients include `userId`, `email`, and `role` fields

#### Integration Tests:
- Trigger `onTokenRejected` 5 times → verify notification row exists in DB
- Simulate email service down → verify `failedOperations` row created with `category: 'security_alert'`
- Verify `OperationsHealthPanel` can render the `security_alert` category

### Success Criteria:

#### Automated Verification:
- [ ] Tests written and passing
- [ ] `pnpm lint` passes
- [ ] `pnpm typecheck` passes
- [ ] Security alerts appear in notifications table when triggered

#### Manual Verification:
- [ ] Trigger security alert → verify it appears in notification center bell icon
- [ ] Simulate email failure → verify alert still visible in-app AND delivery-failure notification appears
- [ ] Verify `OperationsHealthPanel` shows "Security Alert Delivery Failed" card with "Re-sends the email alert" tooltip on Retry button

---

## Phase 2: Rules Scheduler Status (Bug #1) — Frontend Hardening

### Overview
The backend fix already exists: `scheduler-retry.processor.ts` emits `scheduler_registration_failed` notification when retries exhaust, and emits `rule_recovered` when retry succeeds (line 27). The remaining work: add `schedulerLastVerifiedAt` update on success, and ensure the frontend list page existing "Schedule paused" badge is retained with proper semantics.

### Implementation:

#### 1. Emit `rule_recovered` notification on successful retry
**File**: `apps/api/src/modules/rules/scheduler-retry.processor.ts`
**Changes**: After successful registration (line 27), add trigger queue entry. Note: `RulesService` does NOT have `EventEmitter2` — use BullMQ `triggerQueue.add()` which is already injected.

```typescript
// After line 27 (log.info), add:
await this.triggerQueue.add('rule-recovered', {
  type: 'rule_recovered',
  orgId,
  ruleId,
  ruleName: ruleName ?? 'a rule',
  previousStatus: 'registration_failed',
}, { attempts: 1, removeOnComplete: { count: 10 }, removeOnFail: { count: 10 } })
  .catch((err) => log.error({ err, ruleId }, 'Failed to queue rule recovery notification'));
```

#### 2. Update `schedulerLastVerifiedAt` on successful registration
**File**: `apps/api/src/modules/rules/scheduler-retry.processor.ts`
**Changes**: In the success path (line 26), also update the timestamp.

```typescript
// Replace line 26:
await db.update(rules).set({
  schedulerStatus: 'registered',
  schedulerLastVerifiedAt: new Date(),
}).where(eq(rules.id, ruleId));
```

**File**: `apps/api/src/modules/rules/rules.service.ts`
**Changes**: In `setMode` success path (after line 315, successful registerRule), merge the `schedulerLastVerifiedAt` update into the existing `updateSchedulerStatus('registered')` call rather than issuing a separate query:

```typescript
// Replace the updateSchedulerStatus('registered') call with a combined write:
await db.update(rules).set({
  schedulerStatus: 'registered',
  schedulerLastVerifiedAt: new Date(),
}).where(eq(rules.id, updated.id));
```

And in `retrySchedulerRegistration` (line 544, successful registration) — likewise merge into a single DB write:
```typescript
// Replace line 544 (combines status update + timestamp in one query):
const db = getDb();
await db.update(rules).set({
  schedulerStatus: 'registered',
  schedulerLastVerifiedAt: new Date(),
}).where(eq(rules.id, ruleId));
```

#### 3. Frontend: Update badge text to "Schedule failed" with tooltip
**File**: `apps/web/src/app/(dashboard)/rules/page.tsx`
**Changes**: The existing badge uses `variant="danger"` with AlertTriangle icon. Update text from "Schedule paused" to "Schedule failed" (clearer — "paused" implies intentional, could be confused with plan-limit pausing). Add a Tooltip wrapping for retry guidance. Import `Tooltip` from `@/components/ui/tooltip`.

```tsx
import { Tooltip } from '@/components/ui/tooltip';

{rule.triggerType === 'schedule' && rule.schedulerStatus === 'registration_failed' && (
  <Tooltip content="This rule's schedule could not be registered. Open the rule to retry.">
    <Badge variant="danger" className="gap-1 text-2xs">
      <AlertTriangle className="h-3 w-3" />
      Schedule failed
    </Badge>
  </Tooltip>
)}
```

#### 4. Frontend: Rules detail — show "last verified" only when recovering
**File**: `apps/web/src/app/(dashboard)/rules/[id]/page.tsx`
**Changes**: Only show verification timestamp when scheduler is in `pending_registration` state (recovering). When healthy, omit it — users don't need reassurance when things work. This avoids "3 days ago" causing unnecessary anxiety.

```tsx
{rule.schedulerStatus === 'pending_registration' && rule.schedulerLastVerifiedAt && (
  <span className="text-2xs text-content-tertiary">
    Last registered {formatRelative(rule.schedulerLastVerifiedAt)}
  </span>
)}
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `scheduler-retry.processor.spec.ts`:
  - Successful retry → updates `schedulerLastVerifiedAt` + emits `rule_recovered` trigger with `previousStatus: 'registration_failed'`
  - Failed retry at max attempts → emits `scheduler_registration_failed` trigger (already exists)
- `rules.service.spec.ts`:
  - `setMode` with scheduler success → updates `schedulerLastVerifiedAt`
  - `retrySchedulerRegistration` success → updates `schedulerLastVerifiedAt`

#### Frontend Tests:
- Rules list renders existing `variant="danger"` badge with "Schedule failed" when `schedulerStatus === 'registration_failed'`
- Badge has tooltip with retry instruction
- Detail page shows "Last registered X ago" only when `schedulerStatus === 'pending_registration'`
- Detail page does NOT show timestamp when scheduler is healthy

### Success Criteria:

#### Automated Verification:
- [ ] Tests passing
- [ ] Typecheck passes with new `schedulerLastVerifiedAt` field in shared type
- [ ] BullMQ trigger queue correctly receives `rule_recovered` event

#### Manual Verification:
- [ ] Rules list shows `danger` badge with tooltip when scheduler fails
- [ ] Detail page shows existing red banner with retry button
- [ ] Notification center shows alert when scheduler registration exhausts retries
- [ ] Notification shows "Rule X is now running" when retry succeeds

---

## Phase 3: PR-Health Switch Race Condition (Bug #2)

### Overview
When `startSwitch` returns early because switch is in-progress, the frontend polls stale "completed" state from Redis (120s TTL). Fix: return `targetRepo` in the early-return response so frontend can validate. The explicit `delete()` before `set()` is redundant (SETEX overwrites atomically) so we skip it.

### Implementation:

#### 1. Update `startSwitch` return type and include `targetRepo`
**File**: `apps/api/src/modules/pr-health/pr-health.service.ts`
**Changes**: Update the method signature to include optional `targetRepo`, then return it in the early-return path.

```typescript
// Update method signature (line 128):
async startSwitch(orgId: string, newRepo: string, plan: PlanType, actorId: string): Promise<{ switchId: string; status: 'running'; targetRepo?: string }> {

// Early return with targetRepo:
if (this.switchInProgress.has(orgId)) {
  const current = await this.switchState.get(orgId);
  return { switchId: orgId, status: 'running', targetRepo: current?.targetRepo };
}
```

Also update the corresponding controller return type. If a shared `SwitchStatusResponse` type exists in `packages/shared/src/types/`, add `targetRepo?: string` to it. If no shared type exists (controller uses inline typing), update the controller's response annotation directly.

#### 2. Frontend: Validate targetRepo before accepting "completed"
**File**: `apps/web/src/components/pr-health/repo-switch-confirm.tsx`
**Changes**: In the polling callback (line 141), check that completed state matches the requested repo. Add a stale-completion counter to surface feedback after repeated stale reads.

```typescript
// Add ref at component top:
const staleCompletionCountRef = useRef(0);

// In poll callback, insert BEFORE the existing s.status === 'completed' block:
if (s.status === 'completed') {
  // Validate this completion is for OUR switch, not stale state.
  // `newRepo` is a stable prop for the lifetime of this component instance.
  if (s.targetRepo && s.targetRepo !== newRepo) {
    staleCompletionCountRef.current++;
    if (staleCompletionCountRef.current >= 3) {
      setStalled(true);
      // User sees "Taking longer than expected..." via existing stall UI (line 356-371)
    }
    timer = setTimeout(poll, 2000);
    return;
  }
  // ... existing completion logic follows unchanged (partial check, setUiPhase, onConfirm)
  if (s.result?.partial) {
    setScanPartial(true);
    setScanPartialReason(s.result.partialReason ?? null);
  }
  setUiPhase('complete');
  await new Promise((r) => setTimeout(r, shouldReduceMotion ? 100 : 600));
  onConfirmRef.current();
  return;
}
```

#### 3. Show "switch already in progress" with persistent UI state
**File**: `apps/web/src/components/pr-health/repo-switch-confirm.tsx`
**Changes**: If `startSwitch` returns `status: 'running'` with a different `targetRepo`, show toast AND set persistent running state. Use `toast.info` (not warning — the system is working correctly, just busy). Truncate repo name to just the repo portion for mobile viewports.

```typescript
// In handleSwitch:
const result = await apiClient.startPrSwitch(selectedRepo);
if (result.targetRepo && result.targetRepo !== selectedRepo) {
  toast.info('A switch is already in progress', {
    description: `Currently switching to ${result.targetRepo.split('/')[1] ?? result.targetRepo}. Please wait.`,
  });
  setUiPhase('running');  // Shows persistent "in progress" state
  startPolling();  // Start polling for the existing switch to complete
  return;
}
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `pr-health.service.spec.ts`:
  - Concurrent `startSwitch` with same org returns current `targetRepo` from Redis state
  - After switch completes, new switch for different repo writes fresh state (SETEX overwrites)

#### Frontend Tests:
- Polling ignores "completed" state when `targetRepo` doesn't match requested repo
- After 3 stale completions, stall UI activates ("Taking longer than expected...")
- Shows info toast when switch is already in progress for different repo
- Switch button disabled when another switch is in progress

### Success Criteria:

#### Automated Verification:
- [ ] Tests passing
- [ ] No stale "completed" accepted for wrong repo

#### Manual Verification:
- [ ] Start a switch → verify it completes correctly
- [ ] Start second switch immediately → see "already in progress" message + persistent state
- [ ] Complete switch → start new switch → no false "completed" flash

---

## Phase 4: PR-Health Recovery Counter (Bug #3)

### Overview
Move counter increment AFTER `activatePack()` attempt resolves. Use atomic SQL increment to prevent concurrent race conditions. Update banner text to show accurate timing. Note: `prHealthRecoveryAttempts` counts total attempts (both success and failure) — this preserves existing semantics and matches the MAX_RECOVERY_ATTEMPTS guard check. The counter is reset to 0 when monitoring is manually re-activated or when degraded state is cleared.

### Implementation:

#### 1. Move counter increment to after attempt, using atomic SQL
**File**: `apps/api/src/modules/pr-health/pr-health.service.ts`
**Changes**: Remove early increment at line 744-746. In both success and failure paths, use `sql` template for atomic increment.

```typescript
// Remove lines 744-746 entirely.
// Replace the try/catch block:

try {
  await this.activatePack(orgId, targetRepo, org.plan as PlanType);

  // Increment on SUCCESS using atomic SQL — prevents concurrent read races
  try {
    await db.update(organizations).set({
      prHealthRecoveryAttempts: sql`pr_health_recovery_attempts + 1`,
      prHealthLastRecoveryAt: new Date(),
    }).where(eq(organizations.id, orgId));
  } catch (dbErr) {
    logger.error({ orgId, err: String(dbErr) }, 'Failed to increment recovery counter after success');
  }

  logger.info({ orgId, targetRepo }, 'Auto-recovery succeeded — monitoring restored');
  this.eventEmitter.emit('system.recovered', { orgId });
  return { recovered: true };
} catch (err) {
  // Increment on FAILURE using atomic SQL — wrapped in try-catch so DB errors
  // don't mask the original activation failure
  let actualCount = org.prHealthRecoveryAttempts + 1;
  try {
    await db.update(organizations).set({
      prHealthRecoveryAttempts: sql`pr_health_recovery_attempts + 1`,
      prHealthLastRecoveryAt: new Date(),
    }).where(eq(organizations.id, orgId));

    // Re-read the count to check exhaustion accurately
    const [updated] = await db.select({ attempts: organizations.prHealthRecoveryAttempts })
      .from(organizations).where(eq(organizations.id, orgId)).limit(1);
    actualCount = updated?.attempts ?? actualCount;
  } catch (dbErr) {
    logger.error({ orgId, err: String(dbErr) }, 'Failed to increment recovery counter after failure');
  }

  logger.warn(
    { orgId, targetRepo, err: String(err), attempt: actualCount },
    'Auto-recovery attempt failed',
  );

  if (actualCount >= PrHealthService.MAX_RECOVERY_ATTEMPTS) {
    this.eventEmitter.emit('system.degraded', {
      orgId,
      type: 'pr-health-recovery-exhausted',
      message: `Auto-recovery exhausted after ${actualCount} attempts. Manual intervention required for repo ${targetRepo}.`,
    });
  }

  return { recovered: false, reason: `activation_failed: ${(err as Error).message}` };
}
```

#### 2. Add `prHealthLastRecoveryAt` to `getDegradedOrgs` query
**File**: `apps/api/src/modules/pr-health/pr-health.service.ts`
**Changes**: In `getDegradedOrgs()` select (line 773+), add the new column.

```typescript
// Add to the select object:
lastRecoveryAt: organizations.prHealthLastRecoveryAt,
```

#### 3. Frontend: Add `lastRecoveryAt` prop and show in banner
**File**: `apps/web/src/components/pr-health/monitoring-degraded-banner.tsx`
**Changes**: Add prop to interface, show relative timestamp.

```typescript
// Add to props interface:
interface MonitoringDegradedBannerProps {
  // ... existing props ...
  lastRecoveryAt?: string | null;
}

// In the component body, update the recovery attempts text:
{recoveryAttempts > 0 && (
  <p className="text-xs text-content-tertiary mt-1">
    Recovery attempted {recoveryAttempts} of {maxRecoveryAttempts} times
    {lastRecoveryAt && <> · Last attempt {formatRelative(lastRecoveryAt)}</>}
  </p>
)}

// Update exhausted text to be actionable (avoid specific time promises):
{recoveryAttempts >= maxRecoveryAttempts && (
  <p className="text-xs text-content-tertiary mt-1">
    We tried {recoveryAttempts} times to restore monitoring but could not reconnect.
    You can restore it manually from this page — it only takes a moment.
  </p>
)}
```

#### 4. Pass `lastRecoveryAt` from parent component
Ensure the parent component that renders `MonitoringDegradedBanner` passes the new prop from the API response.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `pr-health.service.spec.ts`:
  - `attemptAutoRecovery` with successful activation → atomic increment, counter = 1
  - `attemptAutoRecovery` with failed activation → atomic increment, counter = 1
  - Two sequential failed attempts → counter is 2 (not 3)
  - Third failed attempt → exhaustion event emitted at count=3
  - `prHealthLastRecoveryAt` updated on each attempt
  - If counter increment DB write fails on success path → recovery still returns true, error logged

#### Frontend Tests:
- Banner shows "Recovery attempted 2 of 3 times · Last attempt 5 min ago"
- Exhausted text shows actionable message with manual restore option

### Success Criteria:

#### Automated Verification:
- [ ] Tests passing
- [ ] Counter accurately reflects real attempts (atomic SQL prevents races)
- [ ] TypeScript compiles with new prop

#### Manual Verification:
- [ ] After failed recovery, banner shows correct attempt count + timestamp
- [ ] After 3 real failures, exhaustion event fires correctly
- [ ] Banner text is non-technical and actionable

---

## Phase 5: Org Scan Semaphore Fix (Bug #4) + Interval Guard (Bug #5)

### Overview
Track whether slot was actually acquired before releasing. Wrap cleanup interval callback body in try-catch to prevent unhandled exceptions. Add partial scan indicator with accessible markup and repo list.

### Implementation:

#### 1. Track slot acquisition with boolean
**File**: `apps/api/src/modules/integrations/org-scan.service.ts`
**Changes**: In `scanRepo` function (line 338-491), restructure try/finally to only release if acquired.

```typescript
const scanRepo = async (repo: GitHubRepo) => {
  // ... early returns for timeout/cancelled (lines 339-349) ...

  let slotAcquired = false;
  try {
    await waitForSlot();
    slotAcquired = true;
  } catch {
    partial = true;
    partialReason = `Some repositories could not be scanned in time. ${reposScanned} of ${allRepos.length} completed successfully.`;
    return;
  }

  try {
    // ... existing scan logic (lines 370-487) ...
  } finally {
    if (slotAcquired) {
      releaseSlot();
    }
  }
};
```

#### 2. Guard cleanup interval callback body
**File**: `apps/api/src/modules/integrations/org-scan.service.ts`
**Changes**: Wrap the interval callback body in try-catch (the callback can throw from Map iteration if state is corrupted). Note: `setInterval()` itself never throws — we guard the CALLBACK, not the setup.

```typescript
private startCleanupInterval(): void {
  this.cleanupIntervalHandle = setInterval(() => {
    try {
      const now = Date.now();
      for (const [orgId, startedAt] of this.scanStartTimes) {
        if (now - startedAt > OrgScanService.ZOMBIE_CLEANUP_MS) {
          this.inProgress.delete(orgId);
          this.scanStartTimes.delete(orgId);
          log.error({ orgId, elapsed: now - startedAt }, 'Cleaned up zombie scan entry');
        }
      }
    } catch (err) {
      log.error({ err: String(err) }, 'Cleanup interval encountered an error');
    }
  }, 60_000);
}
```

#### 3. Frontend: Show partial scan indicator with accessible markup and repo list
**File**: `apps/web/src/components/pr-health/health-score-gauge.tsx`
**Changes**: When scan result has `partial: true`, show an accessible indicator below the gauge with expandable repo list. Import `AlertTriangle` from `lucide-react`, `Button` from `@/components/ui/button`, and `Tooltip` from `@/components/ui/tooltip`.

```tsx
{scanPartial && (
  <div
    role="status"
    aria-live="polite"
    aria-label="Partial scan result"
    className="flex items-center gap-1.5 text-xs text-warning"
  >
    <AlertTriangle className="h-3 w-3" aria-hidden="true" />
    <span>Based on {scannedCount}/{totalCount} repos</span>
    <Button size="sm" variant="ghost" className="h-6 px-2 text-xs" onClick={handleRescan}>
      Rescan
    </Button>
    {skippedRepos.length > 0 && (
      <Tooltip content={`Could not scan: ${skippedRepos.join(', ')}`}>
        <span className="text-2xs text-content-tertiary cursor-help underline decoration-dotted">
          which?
        </span>
      </Tooltip>
    )}
  </div>
)}
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `org-scan.service.spec.ts`:
  - When `waitForSlot` rejects (timeout), `releaseSlot` is NOT called → semaphore stays at 0
  - When `waitForSlot` resolves and scan completes, `releaseSlot` IS called → semaphore returns to 0
  - When `waitForSlot` resolves and scan throws, `releaseSlot` IS called → semaphore returns to 0
  - Cleanup interval callback error is caught and logged, does not crash process
  - `onModuleDestroy` clears interval handle

### Success Criteria:

#### Automated Verification:
- [ ] Tests passing — semaphore never goes negative
- [ ] Typecheck passes

#### Manual Verification:
- [ ] Under load with 5+ concurrent scans, semaphore remains >= 0
- [ ] Partial scan shows indicator with accessible `role="status"` and repo tooltip
- [ ] Rescan button uses `size="sm"` (valid Button size)
- [ ] Screen reader announces partial scan status

---

## Phase 6: Digest Email Per-Member Tracking (Bug #6)

### Overview
Track delivery status per-member. Only mark findings as "alerted" for the whole org if at least one send succeeds (pragmatic approach). Record failures to `failedOperations` for visibility and manual retry. Write delivery log with three-state status (sent/partial/failed). Create in-app notification for failed recipients.

### Implementation:

#### 1. Inject `FailedOperationsService` into `PrHealthDigestService`
**File**: `apps/api/src/modules/pr-health/pr-health-digest.service.ts`
**Changes**: Add constructor injection. Module is `@Global()` so no import needed.

```typescript
constructor(
  private readonly notificationsService: NotificationsService,
  @Inject('REDIS') private readonly redis: IORedis | null,
  private readonly failedOpsService: FailedOperationsService,  // ADD
) {}
```

#### 2. Track per-member delivery and record failures
**File**: `apps/api/src/modules/pr-health/pr-health-digest.service.ts`
**Changes**: Replace sentCount logic (lines 221-288).

```typescript
const successfulMembers: string[] = [];
const failedMembers: Array<{ userId: string; email: string; role: string }> = [];

for (let i = 0; i < eligibleMembers.length; i += EMAIL_BATCH_SIZE) {
  const batch = eligibleMembers.slice(i, i + EMAIL_BATCH_SIZE);
  const results = await Promise.allSettled(
    batch.map(async (member, batchIdx) => {
      // ... existing unsubscribe token + email logic ...
      await sendTemplateEmail({ /* ... */ });
      return { userId: member.userId, idx: batchIdx };
    }),
  );

  for (let j = 0; j < results.length; j++) {
    const result = results[j];
    if (result.status === 'fulfilled') {
      successfulMembers.push(batch[j].userId);
    } else {
      failedMembers.push({ userId: batch[j].userId, email: batch[j].email ?? '', role: batch[j].role });
    }
  }

  const failures = results.filter((r) => r.status === 'rejected');
  if (failures.length > 0) {
    logger.error({ orgId, failureCount: failures.length, batchIndex: i }, 'Some digest emails failed in batch');
  }
}

// Only mark findings alerted if at least one email succeeded
if (successfulMembers.length > 0) {
  await db
    .update(findings)
    .set({ lastAlertedAt: new Date() })
    .where(
      and(
        eq(findings.orgId, orgId),
        eq(findings.repo, repo),
        eq(findings.status, 'active'),
      ),
    );
}

// Record failures for Operations Health visibility + manual retry
if (failedMembers.length > 0) {
  await this.failedOpsService.record({
    orgId,
    category: FAILED_OP_CATEGORIES.EMAIL_NOTIFICATION,
    operation: FAILED_OP_OPERATIONS.SEND_DIGEST_EMAIL,
    severity: 'warning',
    title: `Digest delivery failed for ${failedMembers.length} member(s)`,
    detail: `Failed to deliver PR health digest to ${failedMembers.length} of ${eligibleMembers.length} members.`,
    context: { repo, failedMemberIds: failedMembers.map(m => m.userId) },
    retryable: 'yes',
  });

  // Notify failed recipients in-app so they know they missed a digest
  await this.notificationsService.notify({
    orgId,
    category: 'pr_health',
    title: 'Your PR health digest could not be delivered',
    body: `Your email digest for ${repo} could not be delivered. View your findings in the dashboard.`,
    actionUrl: '/pr-health',
    resourceType: 'pr_health_digest',
    resourceId: `digest-fail-${orgId}-${Date.now()}`,
    severity: 'warning',
    recipients: failedMembers.map(m => ({ userId: m.userId, email: m.email, role: m.role })),
  });
}
```

#### 3. Write delivery log with three-state status
**File**: `apps/api/src/modules/pr-health/pr-health-digest.service.ts`
**Changes**: Write to `notificationDeliveryLog` with `sent`, `partial`, or `failed` status.

```typescript
import { notificationDeliveryLog } from '@tinyops/db';

// After the tracking logic:
const deliveryStatus = failedMembers.length === 0
  ? 'sent'
  : successfulMembers.length > 0
    ? 'partial'
    : 'failed';

await db.insert(notificationDeliveryLog).values({
  orgId,
  triggerType: 'pr_health_digest',
  category: 'pr_health',
  title: subject,
  resourceType: 'pr_health_digest',
  resourceId: `digest-${orgId}-${Date.now()}`,
  status: deliveryStatus,
  errorMessage: failedMembers.length > 0
    ? `${failedMembers.length} of ${eligibleMembers.length} emails failed`
    : null,
  recipientCount: successfulMembers.length,  // Counts successfully delivered recipients only
});
```

#### 4. Frontend: Show three-state delivery status in DeliveryLog
**File**: `apps/web/src/components/notifications/delivery-log.tsx`
**Changes**: Add amber dot for `partial` status with tooltip explaining what it means. Import `Tooltip` from `@/components/ui/tooltip`. Only wrap in `Tooltip` when content exists (status is not `'sent'`) to avoid passing `undefined` to `content` prop.

```tsx
import { Tooltip } from '@/components/ui/tooltip';

// Helper to conditionally wrap with Tooltip:
const statusDot = (
  <span
    className={cn(
      'w-2 h-2 rounded-full shrink-0',
      entry.status === 'sent' ? 'bg-success'
        : entry.status === 'partial' ? 'bg-warning'
        : 'bg-danger',
    )}
    aria-label={`Status: ${entry.status}`}
  />
);

{entry.status === 'sent' ? statusDot : (
  <Tooltip content={
    entry.status === 'partial'
      ? 'Delivered to some recipients, but not all.'
      : entry.errorMessage ?? 'Delivery failed'
  }>
    {statusDot}
  </Tooltip>
)}
```

#### 5. Add `lastDeliveryStatus` to digest status API response
**File**: `apps/api/src/modules/notifications/notifications.controller.ts` (or wherever `GET /api/notifications/digest-status` is handled)
**Changes**: Query the most recent `notificationDeliveryLog` entry for `triggerType: 'pr_health_digest'` and include its `status` in the response.

```typescript
// Add to digest-status response:
const [lastDelivery] = await db.select({ status: notificationDeliveryLog.status })
  .from(notificationDeliveryLog)
  .where(and(eq(notificationDeliveryLog.orgId, orgId), eq(notificationDeliveryLog.triggerType, 'pr_health_digest')))
  .orderBy(desc(notificationDeliveryLog.createdAt))
  .limit(1);

// Include in response: lastDeliveryStatus: lastDelivery?.status ?? null
```

#### 6. Frontend: Show warning in DigestStatusCard when delivery failed
**File**: `apps/web/src/components/settings/digest-status-card.tsx`
**Changes**: Consume new `lastDeliveryStatus` field from API. Show warning using existing opacity pattern.

```tsx
// Derive from API response:
const lastDeliveryFailed = data?.lastDeliveryStatus === 'partial' || data?.lastDeliveryStatus === 'failed';

{lastDeliveryFailed && (
  <div className="flex items-center gap-2 px-3 py-2 rounded-lg bg-warning/[0.06] border border-warning/20 text-xs text-warning mt-3">
    <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
    <span>Last digest could not be delivered to all recipients. Check notification preferences or contact your admin.</span>
  </div>
)}
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `pr-health-digest.service.spec.ts`:
  - 10 members, 3 emails fail → `lastAlertedAt` still updated, failed op recorded, in-app notification for failed members, delivery log status = `'partial'`
  - 10 members, ALL emails fail → `lastAlertedAt` NOT updated, failed op recorded, delivery log status = `'failed'`
  - 10 members, all succeed → `lastAlertedAt` updated, no failed op, delivery log status = `'sent'`
  - `FailedOperationsService` injected via constructor

### Success Criteria:

#### Automated Verification:
- [ ] Tests passing
- [ ] Delivery log accurately reflects three-state status
- [ ] TypeScript compiles (shared types include `send_digest_email` operation)

#### Manual Verification:
- [ ] DigestStatusCard shows warning using `bg-warning/[0.06]` opacity pattern
- [ ] DeliveryLog shows amber dot for partial with tooltip "Delivered to some recipients, but not all."
- [ ] Failed recipients receive in-app notification linking to /pr-health
- [ ] OperationsHealthPanel shows "Email Delivery Issues" card for failed digests

---

## Testing Strategy

Tests are integrated into each phase above (TDD approach). Summary:

| Phase | Module | Test Type | Key Assertions |
|-------|--------|-----------|----------------|
| 0 | schema/types | Build | Typecheck passes, migration applies |
| 1 | security-alert.service | Unit + Integration | Alerts persist in-app, cooldown only on delivery, delivery-failure notification |
| 2 | scheduler-retry.processor | Unit | rule_recovered emitted with previousStatus, timestamp updated |
| 3 | pr-health.service | Unit | targetRepo returned, stale state ignored |
| 4 | pr-health.service | Unit | Atomic counter, accurate after N attempts |
| 5 | org-scan.service | Unit | Semaphore >= 0 in all paths, callback errors caught |
| 6 | pr-health-digest.service | Unit | Per-member tracking, three-state delivery log, in-app notification for failures |

## Performance Considerations

- **Phase 1**: Adding `NotificationsService.notify()` adds 1-2 DB writes per alert (vs 0 before). Acceptable — security alerts fire at most once per 4-hour window. Suppression key prevents duplicate notifications.
- **Phase 3**: Reading `switchState.get()` in the early-return adds one Redis call. Negligible.
- **Phase 4**: Atomic SQL increment avoids read-modify-write race. Re-reading count after failure adds one small SELECT.
- **Phase 5**: No performance change — same code paths, just conditional release.
- **Phase 6**: Per-member tracking adds one `failedOperations` insert + one notification dispatch for failed members. No loop queries.
- **Phase 0**: New columns are nullable — no backfill, no table locks.
- **Cognitive load**: The `OperationsHealthPanel` already sorts groups by severity (critical first). Adding `security_alert` as a new category does not increase visual noise unless there are actual failures — cards only appear when there are open `failedOperations` records.

## Quality Rules Compliance (REQUIRED)

| Rule | Relevant? | How Satisfied |
|------|-----------|---------------|
| QR-001: No sequential loop updates | Yes | Phase 6 uses batch `allSettled` not sequential updates. Findings update is single WHERE clause. |
| QR-002: All queries must have limits | Yes | Existing `.limit(200)` on members query preserved. Phase 4 re-read uses `.limit(1)`. |
| QR-003: No raw parseInt | No | N/A — no parseInt in these changes. |
| QR-004: JSONB typed access | No | N/A — no new JSONB access. |
| QR-005: Rate limiting fail-closed | No | N/A — no new rate limiting. |
| QR-006: Dedup/TTL respect | Yes | Phase 1: uses `suppressionKey` with 4-hour window via SuppressionService. Cooldown only set AFTER delivery. |
| QR-007: Token format validation | No | N/A |
| QR-008: Public endpoints rate limited | No | N/A — no new public endpoints. |
| QR-009: Fire-and-forget error logging | Yes | Phase 1 removes fire-and-forget email. All email goes through BullMQ with retry + error-level logging. Phase 5 wraps callback body in try-catch with error logging. |
| QR-010: Loops must have timeouts | Yes | Phase 5: semaphore already has 15s timeout. No new loops without timeouts. |
| QR-011: DB commit before side-effects | Yes | Phase 1: persists notification to DB BEFORE email dispatch (via BullMQ queue). Phase 4: counter increment AFTER activation attempt resolves. |
| QR-012: No hardcoded string literals | Yes | Using `FAILED_OP_CATEGORIES.SECURITY_ALERT` and `FAILED_OP_OPERATIONS.SEND_SECURITY_ALERT` from shared constants. |
| QR-013: Centralized config | Yes | Using `appConfig.frontendUrl`, not hardcoded. |
| QR-014: Distinct states | Yes | Phase 3: "already running" returns `targetRepo`. Phase 6: delivery log uses three distinct states (sent/partial/failed). |
| QR-015: Bulk-load before loop | Yes | Phase 6: single findings update via WHERE clause, not per-member loop. |

## Migration Notes

- **New columns** (`schedulerLastVerifiedAt`, `prHealthLastRecoveryAt`) are nullable — existing rows unaffected.
- **No data backfill** required — columns populate on next scheduler registration or recovery attempt.
- **Backward compatible** — frontend gracefully handles missing timestamps (conditional render).
- **DI changes**: `SecurityAlertService` adds `NotificationsService` (already available via imported module) + `FailedOperationsService` (global). `PrHealthDigestService` adds `FailedOperationsService` (global).
- **Shared type changes**: `Rule` interface adds `schedulerLastVerifiedAt`. `FAILED_OP_CATEGORIES` adds `SECURITY_ALERT`. `FAILED_OP_OPERATIONS` adds `SEND_SECURITY_ALERT` and `SEND_DIGEST_EMAIL`. These are additive — no breaking changes.
- **Phase ordering**: Phase 0 MUST run first to ensure types exist. Remaining phases can run in any order.

## References

- Original ticket: GitHub issue #385
- Quality rules: `docs/context/quality-rules.md`
- Audit baseline: `docs/context/audit-baseline.md`
- Scheduler retry processor: `apps/api/src/modules/rules/scheduler-retry.processor.ts`
- Notification trigger processor: `apps/api/src/modules/notifications/notification-trigger.processor.ts`
- Notification system: `apps/api/src/modules/notifications/notifications.service.ts`
- Failed operations constants: `packages/shared/src/constants/operations-health.ts`
- Failed operations module: `apps/api/src/modules/system/failed-operations.module.ts` (is `@Global()`)
