## AI Context Summary

- **Purpose**: Eliminate silent backend failures by adding notifications, commit status updates, health indicators, and self-service recovery for scheduler errors, execution timeouts, stale policy evaluations, and approval retries
- **Use When**: Implementing issue #281 — silent failure surfacing across rules, executions, policies, and approvals
- **Key Components**: rules.service.ts, worker-main.ts, policy-evaluation-queue.service.ts, approvals.service.ts, notifications.service.ts, ops-health-strip (new), stale-checks-list (new)
- **Critical Dependencies**: NotificationsService, EnforcementService.postEvaluationFailedStatuses, BullMQ queues (notification-triggers), SystemHealthContext, usePoll hook
- **Common Patterns**: notification-trigger queue jobs (data carries all context — no DB lookups in processor), suppression keys with Redis TTL (fail-open on Redis failure), StatusPulse component, usePoll polling, WidgetErrorBoundary
- **Related Files**: apps/api/src/modules/notifications/constants.ts, apps/web/src/contexts/system-health-context.tsx, packages/db/src/schema/rules.ts, apps/api/src/worker-main.ts

# Silent Failure Notifications Implementation Plan

## Skills To Be Used

- **manage-tests**: Use when implementing test files for each phase (TDD — tests written alongside implementation)

## Overview

Multiple backend subsystems swallow errors silently, causing users to think features are broken with no feedback. This plan eliminates all four silent failure classes identified in issue #281 by:

1. Posting GitHub commit statuses when policy evaluations go stale (unblocking stuck PRs)
2. Notifying users when executions timeout (with escalation for repeated failures)
3. Surfacing scheduler registration failures (with self-service retry)
4. Notifying requesters when approval retries succeed

Additionally, a frontend "Ops Health Strip" provides at-a-glance system health visibility on the dashboard.

## Current State Analysis

### Key Discoveries:
- `rules.service.ts:55-57` — Empty catch block on scheduler registration in `create()`. Same pattern in `update()` (line 165-167), `setMode()` (line 266-268), and `activatePack()` (line 411-413)
- `worker-main.ts:359-384` — Stale execution cleanup is INLINE in the worker (not via ExecutionsService). Uses raw DB queries, not NestJS services. The `stale-execution-cleanup.worker.ts` file is dead code (never imported).
- `worker-main.ts:315-343` — Execution completion (success/failure) and rule `lastStatus` update happen here via raw DB queries. Worker has access to Redis connection and can create BullMQ Queues directly.
- `policy-evaluation-queue.service.ts:98-132` — `detectStaleEvaluations()` marks deliveries as failed but does NOT post commit status or notify. Compare to `handleRetriesExhausted` (policy-evaluation.processor.ts:113-152) which does BOTH
- `approvals.service.ts:300-338` — `retryExecution()` succeeds silently. The `approve()` method has the exact notification pattern to model after. Rule name is available via `(claimed.ruleSnapshot as any)?.name`
- `RulesService.findById(id)` takes ONE parameter (no org check). `findByIdAndOrg(id, orgId)` is the two-parameter version
- `NotificationTriggerProcessor` has only 2 dependencies: `NotificationsService` and `RecipientResolver`. Existing handlers get all data from job payload (rule names included in job data, no DB lookups)
- `RulesModule` does NOT register any BullMQ queues. `PoliciesModule` registers: `policy-evaluations`, `notification-triggers`, `policy-webhook-retention`
- Notification infrastructure is production-ready: BullMQ queues, RecipientResolver, suppression with Redis TTL (fail-open when Redis unavailable — uses in-memory fallback), quiet hours with exemptions, 13 categories defined
- `QUIET_HOURS_EXEMPT_CATEGORIES`: billing, security, rule_alerts, system_alerts, ownership_transfer — does NOT include `integration_issues` or `policy_violations`
- Frontend: `StatusPulse` supports active/warning/critical/inactive. Dashboard uses `usePoll` (30s for health, 60s for webhooks). `SystemHealthContext` provides global health state. Existing `dangerPulse` keyframe in tailwind config does expanding box-shadow ring
- System health controller lives at `apps/api/src/modules/system/system-health.controller.ts` (authenticated, uses JWT + Org guards)

## What We're NOT Doing

- Building a full "Operations Console" or separate health page (ship the Ops Health Strip first, iterate later)
- Adding email templates for new notification types (reuse existing templates; new templates are a follow-up)
- GitHub App manifest changes (commit status posting already works via existing GitHub integration)
- Changing the BullMQ queue architecture (additive changes only)
- UI for configuring timeout thresholds per-rule (use sensible defaults now)

## Implementation Approach

Ship in priority order (P0→P3), but structure as 6 phases that can be developed in parallel where dependencies allow. Each phase is independently testable and deployable.

---

## Phase 1: Database Migration — `schedulerStatus` and `lastScheduledAt`

### Overview
Add two columns to the rules table to track scheduler registration state and enable "never ran" detection.

### Implementation:

#### 1. Schema Update
**File**: `packages/db/src/schema/rules.ts`
**Changes**: Add `schedulerStatus` and `lastScheduledAt` columns

```typescript
// Add after the existing 'lastStatus' column:
schedulerStatus: varchar('scheduler_status', { length: 30 }).default('registered').notNull(),
lastScheduledAt: timestamp('last_scheduled_at', { withTimezone: true }),
```

Values for `schedulerStatus`: `'registered'` | `'pending_registration'` | `'registration_failed'`

Default is `'registered'` because all existing rules that survived a server restart are already registered.

#### 2. Add Index for Ops Health Queries
**File**: `packages/db/src/schema/rules.ts`
**Changes**: Add partial index for scheduler status lookups (polled every 60s by all dashboard sessions)

```typescript
index('idx_rules_org_scheduler_status')
  .on(table.orgId, table.schedulerStatus)
  .where(sql`scheduler_status = 'registration_failed'`),
```

#### 3. Generate Migration
**Command**: `pnpm --filter @tinyops/db drizzle-kit generate`

This creates a SQL migration file. Verify it contains:
```sql
ALTER TABLE "rules" ADD COLUMN "scheduler_status" varchar(30) NOT NULL DEFAULT 'registered';
ALTER TABLE "rules" ADD COLUMN "last_scheduled_at" timestamp with time zone;
CREATE INDEX "idx_rules_org_scheduler_status" ON "rules" ("org_id", "scheduler_status") WHERE scheduler_status = 'registration_failed';
```

#### 3. Shared Types Update
**File**: `packages/shared/src/types/rule.ts`
**Changes**: Add `schedulerStatus` to the Rule type

```typescript
export type SchedulerStatus = 'registered' | 'pending_registration' | 'registration_failed';

// Add to Rule interface:
schedulerStatus: SchedulerStatus;
lastScheduledAt: string | null;
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- Schema migration: verify columns exist after migration with correct types and defaults
- Type export: verify `SchedulerStatus` type is importable from shared package

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/db drizzle-kit generate` produces migration file
- [ ] Migration applies cleanly: `DATABASE_URL=... pnpm --filter @tinyops/db db:migrate`
- [ ] TypeScript compilation passes across all packages
- [ ] Existing rule queries still work (default value ensures backward compat)

#### Manual Verification:
- [ ] Query rules table — all existing rules have `scheduler_status = 'registered'`

---

## Phase 2: P0 — Stale Policy Evaluations (Commit Status + Notify + Auto-Recovery)

### Overview
The most critical fix. Stuck PRs on GitHub block entire engineering teams. `detectStaleEvaluations` must post commit status updates and attempt auto-recovery before giving up.

### Implementation:

#### 1. Add SHA to Stale Detection Query
**File**: `apps/api/src/modules/policies/policy-evaluation-queue.service.ts`
**Changes**: Modify `detectStaleEvaluations` to join with `policyEvaluations` table to get the SHA, and add auto-recovery + notification logic

```typescript
@Cron('*/5 * * * *')
async detectStaleEvaluations(): Promise<void> {
  const db = getDb();
  const twoMinutesAgo = new Date(Date.now() - 2 * 60 * 1000);
  const stale = await db
    .select({
      id: policyWebhookDeliveries.id,
      orgId: policyWebhookDeliveries.orgId,
      repo: policyWebhookDeliveries.repo,
      prNumber: policyWebhookDeliveries.prNumber,
      deliveryId: policyWebhookDeliveries.deliveryId,
    })
    .from(policyWebhookDeliveries)
    .where(
      and(
        inArray(policyWebhookDeliveries.evalStatus, ['evaluating', 'retrying']),
        lt(policyWebhookDeliveries.receivedAt, twoMinutesAgo),
      ),
    )
    .limit(50);

  if (stale.length === 0) return;

  logger.warn({ count: stale.length }, 'Found stale evaluations — attempting recovery');

  // Group by org for batched notifications
  const byOrg = new Map<string, typeof stale>();
  for (const d of stale) {
    const list = byOrg.get(d.orgId) ?? [];
    list.push(d);
    byOrg.set(d.orgId, list);
  }

  for (const [orgId, deliveries] of byOrg) {
    let recovered = 0;
    let failed = 0;

    for (const d of deliveries) {
      try {
        // Attempt auto-recovery: re-queue once before marking failed
        const requeued = await this.attemptRequeue(d);
        if (requeued) {
          recovered++;
          continue;
        }

        // Mark as failed
        await db
          .update(policyWebhookDeliveries)
          .set({
            evalStatus: 'evaluation_failed',
            evalLastError: 'Stale: evaluation timed out',
            evalCompletedAt: new Date(),
          })
          .where(eq(policyWebhookDeliveries.id, d.id));

        // Post commit status to unblock the PR
        if (d.repo && d.prNumber) {
          const sha = await this.getLatestShaForPr(orgId, d.repo, d.prNumber);
          if (sha) {
            const alertConfig = await this.webhookService.getAlertConfig(orgId);
            if (alertConfig.commitStatusOnFailure) {
              await this.enforcementService.postEvaluationFailedStatuses(orgId, d.repo, sha)
                .catch((err) => logger.warn({ err, repo: d.repo }, 'Failed to post stale eval commit status'));
            }
          }
        }

        failed++;
      } catch (err) {
        logger.warn({ err, deliveryId: d.id }, 'Failed to process stale delivery');
        failed++;
      }
    }

    // Send batched notification per org
    if (failed > 0) {
      await this.triggerQueue.add('policy-eval-stale', {
        type: 'policy_evaluation_stale',
        orgId,
        failedCount: failed,
        recoveredCount: recovered,
        repos: [...new Set(deliveries.filter(d => d.repo).map(d => d.repo!))],
      }, {
        attempts: 1,
        removeOnComplete: { count: 10 },
        removeOnFail: { count: 10 },
      }).catch((err) => logger.warn({ err }, 'Failed to queue stale eval notification'));
    }

    if (recovered > 0) {
      logger.info({ orgId, recovered }, 'Auto-recovered stale evaluations');
    }
  }
}
```

#### 2. Add Helper Methods
**File**: `apps/api/src/modules/policies/policy-evaluation-queue.service.ts`
**Changes**: Add `attemptRequeue` and `getLatestShaForPr` private methods

```typescript
private async attemptRequeue(delivery: { id: string; orgId: string; repo: string | null; prNumber: number | null; deliveryId: string | null }): Promise<boolean> {
  if (!delivery.repo || !delivery.prNumber) return false;

  const sha = await this.getLatestShaForPr(delivery.orgId, delivery.repo, delivery.prNumber);
  if (!sha) return false;

  // Reset status to allow re-queue
  const db = getDb();
  await db
    .update(policyWebhookDeliveries)
    .set({ evalStatus: 'pending', evalLastError: null })
    .where(eq(policyWebhookDeliveries.id, delivery.id));

  return this.queueEvaluation({
    orgId: delivery.orgId,
    repo: delivery.repo,
    prNumber: delivery.prNumber,
    sha,
    deliveryId: delivery.deliveryId ?? '',
    webhookDeliveryDbId: delivery.id,
  });
}

private async getLatestShaForPr(orgId: string, repo: string, prNumber: number): Promise<string | null> {
  const db = getDb();
  const [latest] = await db
    .select({ sha: policyEvaluations.sha })
    .from(policyEvaluations)
    .where(
      and(
        eq(policyEvaluations.orgId, orgId),
        eq(policyEvaluations.repo, repo),
        eq(policyEvaluations.prNumber, prNumber),
      ),
    )
    .orderBy(desc(policyEvaluations.evaluatedAt))
    .limit(1);
  return latest?.sha ?? null;
}
```

#### 3. Add Stale Evaluation Notification Trigger Handler
**File**: `apps/api/src/modules/notifications/notification-trigger.processor.ts`
**Changes**: Add handler for `policy_evaluation_stale` trigger type. All data comes from the job payload (no DB lookups in the processor — matches existing pattern).

```typescript
// Add to the trigger type discriminated union and switch statement:
case 'policy_evaluation_stale': {
  const { orgId, failedCount, recoveredCount, repos } = data;
  const recipients = await this.recipientResolver.resolve(orgId, 'integration_issues');
  const repoList = repos.slice(0, 3).join(', ') + (repos.length > 3 ? ` +${repos.length - 3} more` : '');

  await this.notificationsService.notify({
    orgId,
    category: 'integration_issues',
    title: `${failedCount} policy check${failedCount > 1 ? 's' : ''} timed out`,
    body: `Pull requests on ${repoList} are waiting for policy checks that got stuck. ${recoveredCount > 0 ? `${recoveredCount} auto-recovered. ` : ''}Merging is blocked until checks pass or are re-run.`,
    actionUrl: `${appConfig.frontendUrl}/settings?tab=security&filter=evaluation_failed`,
    resourceType: 'policy_evaluation',
    resourceId: `stale-batch-${Date.now()}`,
    severity: 'warning',
    recipients,
    suppressionKey: `stale-eval-batch:${orgId}`,
    suppressionWindowMs: 30 * 60 * 1000, // 30 min initial, then 2h, then 6h (exponential)
  });
  break;
}
```

**Suppression escalation**: The suppression service uses a fixed window today. For exponential backoff on repeated incidents, increment a counter in the suppression key. If `stale-eval-batch:${orgId}:count` > 2, use 2h window. If > 4, use 6h window. This prevents alert fatigue during systemic outages (e.g., GitHub API down).

#### 4. Add `policy_violations` to Quiet Hours Exemptions
**File**: `apps/api/src/modules/notifications/constants.ts`
**Changes**: Add only `policy_violations` (active enforcement decisions). Do NOT exempt `integration_issues` — stale evaluations are not emergencies on the level of billing/security. The stale eval notification already has a 30-min suppression window and users will see it when they next open the app.

```typescript
export const QUIET_HOURS_EXEMPT_CATEGORIES = [
  'billing',
  'security',
  'rule_alerts',
  'system_alerts',
  'ownership_transfer',
  'policy_violations',    // Active enforcement decisions need immediate attention
];
```

Also update the default email frequency for `integration_issues` to `'immediate'` (current default is `'daily_digest'` which contradicts the urgency of stuck PRs during waking hours):

```typescript
// In DEFAULT_PREFERENCES:
integration_issues: { emailEnabled: true, emailFrequency: 'immediate' },
```

#### 5. Inject EnforcementService and PolicyWebhookService into PolicyEvaluationQueueService
**File**: `apps/api/src/modules/policies/policy-evaluation-queue.service.ts`
**Changes**: Expand constructor from 1 dependency to 4

The current constructor only has `@InjectQueue('policy-evaluations')`. Add the additional services which are already registered as providers in `PoliciesModule`:

```typescript
constructor(
  private readonly webhookService: PolicyWebhookService,
  private readonly enforcementService: EnforcementService,
  @InjectQueue('policy-evaluations') private readonly evalQueue: Queue,
  @InjectQueue('notification-triggers') private readonly triggerQueue: Queue,
) {}
```

No module changes needed — `PolicyWebhookService`, `EnforcementService`, and both queues are already provided/registered in `PoliciesModule`.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `detectStaleEvaluations` with stale records: verify auto-recovery attempt, fallback to marking failed
- `detectStaleEvaluations` with stale records: verify commit status posted when alert config allows
- `detectStaleEvaluations` with stale records: verify notification queued with correct suppression key
- `detectStaleEvaluations` with no stale records: verify early return, no side effects
- `attemptRequeue` success: verify delivery status reset and queueEvaluation called
- `attemptRequeue` failure (no SHA): verify returns false without throwing
- Batched notification: verify one notification per org even with multiple stale deliveries

#### Integration Tests:
- Full stale detection flow: create stale delivery → run cron → verify commit status posted + notification sent
- Auto-recovery flow: create stale delivery → run cron → verify re-queued → verify NOT marked as failed

### Success Criteria:

#### Automated Verification:
- [ ] All unit tests pass
- [ ] Integration tests pass
- [ ] TypeScript compilation passes
- [ ] No lint errors

#### Manual Verification:
- [ ] Create a policy evaluation that gets stuck → verify GitHub commit status changes from "pending" to "error"
- [ ] Verify notification appears in notification center with category `integration_issues`
- [ ] Verify suppression: second stale detection within 30 min does NOT produce duplicate notification
- [ ] Verify notification bypasses quiet hours (send during configured quiet hours)

---

## Phase 3: P1 — Execution Timeout Notifications (With Escalation)

### Overview
Notify users when their rules time out. Escalate severity after repeated failures. Add recovery notifications when rules succeed again. All changes target `worker-main.ts` (where the actual cleanup and execution completion live) and use raw BullMQ Queue instances (not NestJS DI).

### Implementation:

#### 1. Modify Stale Cleanup in `worker-main.ts` to Return Affected Rows and Dispatch Notifications
**File**: `apps/api/src/worker-main.ts` (lines 359-384)
**Changes**: The inline cleanup query currently uses a simple UPDATE. Modify to use `.returning()` and dispatch notifications.

```typescript
// In the cleanup worker handler (lines 359-384), replace the existing logic:

// Create notification-triggers queue (once, near line 38 after `const rulesQueue = new Queue('rules', { connection })`)
// NOTE: `connection` is the IORedis instance at module scope (line 34). cleanupQueue is created later at line 386.
const notificationTriggersQueue = new Queue('notification-triggers', { connection });

// In the cleanup worker job processor:
async () => {
  const staleThreshold = new Date(Date.now() - 5 * 60 * 1000);
  // NOTE: Add `inArray` to the drizzle-orm import at top of file (line 6):
  // import { eq, and, isNull, lt, sql, inArray, gte, desc } from 'drizzle-orm';

  // First, find stale execution IDs (capped at 100 to prevent unbounded updates)
  const staleIds = await db
    .select({ id: executions.id })
    .from(executions)
    .where(
      and(
        eq(executions.status, 'running'),
        lt(executions.startedAt, staleThreshold),
        isNull(executions.completedAt),
      ),
    )
    .limit(100);

  if (staleIds.length === 0) return;

  // Then update and return affected rows
  const affected = await db
    .update(executions)
    .set({
      status: 'timeout',
      completedAt: new Date(),
      error: 'This rule took too long to complete. The external service may have been slow or unresponsive.',
    })
    .where(inArray(executions.id, staleIds.map(r => r.id)))
    .returning({ id: executions.id, orgId: executions.orgId, ruleId: executions.ruleId });

  if (affected.length === 0) return;
  log.info({ count: affected.length }, 'Marked stale executions as timeout');

  // Get rule names for notifications (batch query, not per-rule)
  const ruleIds = [...new Set(affected.map(e => e.ruleId))];
  const ruleRows = await db.select({ id: rules.id, name: rules.name })
    .from(rules).where(inArray(rules.id, ruleIds));
  const ruleNameMap = new Map(ruleRows.map(r => [r.id, r.name]));

  // Group by org+rule for batched notifications
  const byOrgRule = new Map<string, { orgId: string; ruleId: string; ruleName: string; count: number }>();
  for (const exec of affected) {
    const key = `${exec.orgId}:${exec.ruleId}`;
    const existing = byOrgRule.get(key);
    if (existing) { existing.count++; }
    else { byOrgRule.set(key, { orgId: exec.orgId, ruleId: exec.ruleId, ruleName: ruleNameMap.get(exec.ruleId) ?? 'Unknown rule', count: 1 }); }
  }

  // Dispatch one notification trigger per org+rule (processor handles escalation)
  for (const [, { orgId, ruleId, ruleName, count }] of byOrgRule) {
    await notificationTriggersQueue.add('execution-timeout', {
      type: 'execution_timeout',
      orgId,
      ruleId,
      ruleName, // Include in payload — processor does NOT do DB lookups
      timeoutCount: count,
    }, {
      attempts: 1,
      removeOnComplete: { count: 50 },
      removeOnFail: { count: 10 },
    }).catch((err) => log.warn({ err, ruleId }, 'Failed to queue timeout notification'));
  }
}
```

**NOTE**: The `stale-execution-cleanup.worker.ts` file is dead code (never imported). Do NOT modify it. All changes go in `worker-main.ts`.

#### 2. Add Timeout Notification Trigger Handler
**File**: `apps/api/src/modules/notifications/notification-trigger.processor.ts`
**Changes**: Add `execution_timeout` handler. All data comes from job payload (no new service dependencies needed). Escalation uses a count query via a lightweight helper.

```typescript
case 'execution_timeout': {
  const { orgId, ruleId, ruleName, timeoutCount } = data;

  // Count recent timeouts for escalation (query is cheap — single indexed count)
  // This is the ONE query the processor makes; acceptable because escalation logic
  // needs real-time data that can't be passed in the job payload
  const recentTimeouts = await this.countRecentTimeouts(ruleId);
  const isEscalated = recentTimeouts >= 3;

  const recipients = await this.recipientResolver.resolve(orgId, 'rule_alerts', { ruleId });

  await this.notificationsService.notify({
    orgId,
    category: 'rule_alerts',
    title: isEscalated
      ? `Rule "${ruleName}" keeps timing out`
      : `Rule "${ruleName}" timed out`,
    body: isEscalated
      ? `This rule has timed out ${recentTimeouts} times in the last 24 hours. This usually happens when a connected service (like GitHub or Slack) is slow or rejecting requests. Try: check if your integration is still connected in Settings, or run the rule manually to see detailed logs.`
      : `The action didn't complete within 5 minutes. This can happen when external services are slow. The rule will run again at its next scheduled time. If this keeps happening, check your connected services in Settings.`,
    actionUrl: `${appConfig.frontendUrl}/rules/${ruleId}?tab=activity`,
    resourceType: 'rule',
    resourceId: ruleId,
    severity: isEscalated ? 'danger' : 'warning',
    recipients,
    suppressionKey: `execution-timeout:${ruleId}`,
    suppressionWindowMs: isEscalated ? 6 * 60 * 60 * 1000 : 60 * 60 * 1000,
  });
  break;
}
```

Add the `countRecentTimeouts` private method directly on the processor (avoids adding ExecutionsService as a dependency).

**Required imports** (add to top of `notification-trigger.processor.ts` — precedent: `digest.processor.ts` and `usage-limit.processor.ts` in same module both use `getDb` with schema):
```typescript
import { getDb } from '@tinyops/db';
import { executions, rules } from '@tinyops/db/schema';
import { eq, and, gte, sql } from 'drizzle-orm';
```

```typescript
private async countRecentTimeouts(ruleId: string): Promise<number> {
  const db = getDb();
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
  const [result] = await db
    .select({ count: sql<number>`count(*)` })
    .from(executions)
    .where(
      and(
        eq(executions.ruleId, ruleId),
        eq(executions.status, 'timeout'),
        gte(executions.completedAt, since),
      ),
    );
  return Number(result?.count ?? 0);
}
```

#### 3. Fix Misleading Error Text
**File**: `apps/web/src/lib/sanitize-execution-error.ts`
**Changes**: Update timeout message to be accurate and actionable

```typescript
// Replace:
if (raw.includes('timed out') || raw.includes('timeout'))
  return 'Operation timed out. The rule will retry on the next schedule.';

// With:
if (raw.includes('timed out') || raw.includes('timeout'))
  return 'This rule took too long to complete. It will run again at its next scheduled time. If this keeps happening, check that your connected services are responding normally.';
```

#### 4. Add Recovery Notification in `worker-main.ts`
**File**: `apps/api/src/worker-main.ts` (after line ~328, where rule `lastStatus` is updated to 'success')
**Changes**: Before updating lastStatus, check the previous value and dispatch recovery notification if transitioning from timeout/failure to success.

```typescript
// The worker already has access to `rule` (fetched at start of execution)
// and `rule.lastStatus` reflects the state before this execution.
// After the execution succeeds (line ~315-328):

if (rule.lastStatus === 'timeout' || rule.lastStatus === 'failure') {
  await notificationTriggersQueue.add('rule-recovered', {
    type: 'rule_recovered',
    orgId: rule.orgId,
    ruleId: rule.id,
    ruleName: rule.name,
    previousStatus: rule.lastStatus,
  }, {
    attempts: 1,
    removeOnComplete: { count: 10 },
    removeOnFail: { count: 10 },
  }).catch(() => {}); // Fire-and-forget
}

// Then update lastStatus to 'success' (existing code)
```

#### 5. Add Recovery Notification Handler
**File**: `apps/api/src/modules/notifications/notification-trigger.processor.ts`

```typescript
case 'rule_recovered': {
  const { orgId, ruleId, ruleName, previousStatus } = data;
  const recipients = await this.recipientResolver.resolve(orgId, 'rule_alerts', { ruleId });

  await this.notificationsService.notify({
    orgId,
    category: 'rule_alerts',
    title: `Rule "${ruleName}" is working again`,
    body: `Previously ${previousStatus === 'timeout' ? 'timing out' : 'failing'}, this rule has now completed successfully.`,
    actionUrl: `${appConfig.frontendUrl}/rules/${ruleId}`,
    resourceType: 'rule',
    resourceId: ruleId,
    severity: 'success',
    recipients,
    suppressionKey: `rule-recovery:${ruleId}`,
    suppressionWindowMs: 6 * 60 * 60 * 1000,
  });
  break;
}
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- Cleanup worker (worker-main.ts): verify `.returning()` query returns affected rows with id, orgId, ruleId
- Cleanup worker: verify error message updated to user-friendly text
- Cleanup worker: verify notification trigger queued per unique org+rule combination (batching)
- Cleanup worker: verify 5 timeouts for same rule = 1 notification trigger, not 5
- Cleanup worker: verify `.limit(100)` prevents unbounded returns
- Trigger handler `countRecentTimeouts`: verify counts only within 24h window
- Trigger handler: verify escalation kicks in at 3+ timeouts in 24h (danger severity)
- Trigger handler: verify non-escalated message uses plain language (no jargon)
- Trigger handler: verify suppression key includes ruleId
- Recovery notification (worker-main.ts): verify only fires when `rule.lastStatus` was timeout/failure
- Recovery notification: verify 6-hour suppression window
- Recovery handler: verify severity is 'success'
- Frontend: sanitize-execution-error returns updated text for timeout

#### Integration Tests:
- Full timeout flow: create running execution older than threshold → run cleanup → verify notification job queued
- Escalation flow: create 3 timeouts in 24h → verify danger severity in notification
- Recovery flow: rule had lastStatus='timeout' → executes successfully → verify recovery notification queued

### Success Criteria:

#### Automated Verification:
- [ ] All unit tests pass
- [ ] Integration tests pass
- [ ] Lint + type check pass
- [ ] Frontend error text test updated in `sanitize-execution-error.test.ts`

#### Manual Verification:
- [ ] Create a rule that times out → verify warning notification appears
- [ ] Cause 3+ timeouts → verify escalated danger notification with actionable troubleshooting guidance
- [ ] After timeouts, manually trigger successful run → verify "working again" notification
- [ ] Verify sanitized error text in execution detail view shows new message
- [ ] Verify timeout notification links to `/rules/:id?tab=logs` (correct page)

---

## Phase 4: P2 — Scheduler Registration Failures (Log + Retry + Notify + UI)

### Overview
Replace empty catch blocks with proper error handling: log, retry with backoff via BullMQ delayed jobs (not setTimeout), track status, notify if unresolved after 5 minutes, and surface to the user.

### Implementation:

#### 1. Register BullMQ Queue in RulesModule
**File**: `apps/api/src/modules/rules/rules.module.ts`
**Changes**: Import BullModule and register `notification-triggers` queue

```typescript
import { BullModule } from '@nestjs/bullmq';

@Module({
  imports: [
    BullModule.registerQueue({ name: 'notification-triggers' }),
    SchedulerModule, OrganizationsModule, IntegrationsModule, EngineModule, ExecutionsModule, forwardRef(() => WebhookModule),
  ],
  // ...
})
```

Inject the queue into `RulesService`:
```typescript
constructor(
  private readonly scheduler: SchedulerService,
  private readonly parser: RuleParserService,
  // ... existing deps
  @InjectQueue('notification-triggers') private readonly triggerQueue: Queue,
) {}
```

#### 2. Replace Empty Catch Blocks in Rules Service
**File**: `apps/api/src/modules/rules/rules.service.ts`
**Changes**: Add error handling, status tracking, and retry logic to scheduler catch blocks in `create()`, `update()`, `setMode()`, and `activatePack()`

For the `create()` method (lines 55-57):
```typescript
// Replace empty catch with:
try {
  await this.scheduler.registerRule({ id: rule.id, trigger: parsed.trigger });
} catch (error) {
  this.logger.error({ error, ruleId: rule.id }, 'Failed to register rule with scheduler');
  await this.updateSchedulerStatus(rule.id, 'registration_failed');
  await this.scheduleRetryRegistration(rule.id, rule.orgId, parsed.trigger, rule.name);
}
```

Apply same pattern to `update()` (line 165-167), `setMode()` (line 266-268), and `activatePack()` (line 411-413). For `update`/`setMode`, the rule name is available from the fetched `existing` object.

Note: `delete()` and `deactivatePack()` catch blocks remain best-effort (orphaned jobs are harmless since the rule is deleted/deactivated).

#### 3. Add Scheduler Status Update Method
**File**: `apps/api/src/modules/rules/rules.service.ts`

```typescript
private async updateSchedulerStatus(ruleId: string, status: SchedulerStatus): Promise<void> {
  const db = getDb();
  await db
    .update(rules)
    .set({ schedulerStatus: status })
    .where(eq(rules.id, ruleId));
}
```

#### 4. Add Retry with Backoff via BullMQ Delayed Jobs
**File**: `apps/api/src/modules/rules/rules.service.ts`
**Changes**: Use BullMQ delayed jobs on the dedicated `scheduler-retries` queue (not `notification-triggers` — keeps concerns separated). Gives persistence, cleanup, observability, and no memory leak on hot restart.

```typescript
constructor(
  private readonly scheduler: SchedulerService,
  private readonly parser: RuleParserService,
  // ... existing deps
  @InjectQueue('notification-triggers') private readonly triggerQueue: Queue,
  @InjectQueue('scheduler-retries') private readonly retryQueue: Queue,
) {}

private async scheduleRetryRegistration(
  ruleId: string,
  orgId: string,
  trigger: { type: string; cron?: string; interval?: string },
  ruleName: string,
): Promise<void> {
  await this.retryQueue.add('scheduler-retry', {
    ruleId,
    orgId,
    trigger,
    ruleName,
    attempt: 1,
    maxAttempts: 2,
  }, {
    delay: 10_000, // 10s before first retry
    attempts: 1,
    removeOnComplete: { count: 20 },
    removeOnFail: { count: 10 },
  }).catch((err) => this.logger.warn({ err, ruleId }, 'Failed to queue scheduler retry'));
}
```

#### 5. Add Dedicated Scheduler Retry Processor in RulesModule
**File**: `apps/api/src/modules/rules/scheduler-retry.processor.ts` (NEW)
**Changes**: Create a dedicated processor for scheduler retries. This keeps module boundaries clean — `NotificationTriggerProcessor` only handles notification dispatch, never retry logic.

```typescript
import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Job, Queue } from 'bullmq';
import { InjectQueue } from '@nestjs/bullmq';
import { SchedulerService } from '../scheduler/scheduler.service';
import { getDb } from '@tinyops/db';
import { rules } from '@tinyops/db/schema';
import { eq } from 'drizzle-orm';
import { logger } from '../../common/logger';

const log = logger.child({ service: 'SchedulerRetryProcessor' });

@Processor('scheduler-retries')
export class SchedulerRetryProcessor extends WorkerHost {
  constructor(
    private readonly scheduler: SchedulerService,
    @InjectQueue('scheduler-retries') private readonly retryQueue: Queue,
    @InjectQueue('notification-triggers') private readonly triggerQueue: Queue,
  ) { super(); }

  async process(job: Job): Promise<void> {
    const { ruleId, orgId, trigger, attempt, maxAttempts, ruleName } = job.data;

    try {
      await this.scheduler.registerRule({ id: ruleId, trigger });
      const db = getDb();
      await db.update(rules).set({ schedulerStatus: 'registered' }).where(eq(rules.id, ruleId));
      log.info({ ruleId, attempt }, 'Scheduler registration recovered on retry');
    } catch {
      if (attempt < maxAttempts) {
        const delay = Math.pow(2, attempt) * 10_000;
        await this.retryQueue.add('scheduler-retry', {
          ...job.data,
          attempt: attempt + 1,
        }, { delay, attempts: 1, removeOnComplete: { count: 20 }, removeOnFail: { count: 10 } });
      } else {
        // Retries exhausted — queue user notification with 5-min delay
        await this.triggerQueue.add('scheduler-registration-failed', {
          type: 'scheduler_registration_failed',
          orgId,
          ruleId,
          ruleName: ruleName ?? 'a rule',
        }, { delay: 5 * 60 * 1000, attempts: 1, removeOnComplete: { count: 10 }, removeOnFail: { count: 10 } });
      }
    }
  }
}
```

**Module wiring** in `apps/api/src/modules/rules/rules.module.ts`:
```typescript
imports: [
  BullModule.registerQueue(
    { name: 'notification-triggers' },
    { name: 'scheduler-retries' },  // New queue for retry jobs
  ),
  SchedulerModule, OrganizationsModule, IntegrationsModule, EngineModule, ExecutionsModule, forwardRef(() => WebhookModule),
],
providers: [RulesService, RuleParserService, RuleValidatorService, SchedulerRetryProcessor],
```

This avoids any cross-module coupling: `NotificationsModule` does NOT need `SchedulerModule`.

#### 6. (Consolidated into step 2 above)
The `ruleName` parameter is passed in step 2's catch block directly. The `scheduleRetryRegistration` method signature already includes it (step 4).

#### 7. Add Retry Scheduler Endpoint
**File**: `apps/api/src/modules/rules/rules.controller.ts`
**Changes**: Add POST endpoint for manual scheduler retry

```typescript
@Post(':id/retry-scheduler')
async retryScheduler(
  @Param('id') id: string,
  @Req() req: AuthenticatedRequest,
) {
  const rule = await this.rulesService.retrySchedulerRegistration(id, req.org.id);
  return rule;
}
```

**File**: `apps/api/src/modules/rules/rules.service.ts`

```typescript
async retrySchedulerRegistration(ruleId: string, orgId: string) {
  const rule = await this.findByIdAndOrg(ruleId, orgId);
  if (!rule) throw new AppException({ code: 'NOT_FOUND', message: 'Rule not found', status: 404 });

  const parsed = this.parser.parseOne(rule.yamlSource);
  await this.updateSchedulerStatus(ruleId, 'pending_registration');

  try {
    await this.scheduler.registerRule({ id: ruleId, trigger: parsed.trigger });
    await this.updateSchedulerStatus(ruleId, 'registered');
    return { ...rule, schedulerStatus: 'registered' };
  } catch (error) {
    await this.updateSchedulerStatus(ruleId, 'registration_failed');
    throw new AppException({
      code: 'VALIDATION_FAILED',
      message: 'Scheduler registration failed. The scheduler service may be unavailable.',
      status: 503,
    });
  }
}
```

#### 8. Return Warnings in Create/Update API Response
**File**: `apps/api/src/modules/rules/rules.service.ts`
**Changes**: Modify create/update to return warnings array

```typescript
// In create() - track scheduler failure:
let schedulerFailed = false;
try {
  await this.scheduler.registerRule({ id: rule.id, trigger: parsed.trigger });
} catch (error) {
  schedulerFailed = true;
  this.logger.error({ error, ruleId: rule.id }, 'Failed to register rule with scheduler');
  await this.updateSchedulerStatus(rule.id, 'registration_failed');
  await this.scheduleRetryRegistration(rule.id, rule.orgId, parsed.trigger, rule.name);
}

const warnings: Array<{ code: string; message: string }> = [];
if (schedulerFailed) {
  warnings.push({
    code: 'SCHEDULER_DEGRADED',
    message: 'Rule saved but scheduling is temporarily unavailable. It will activate automatically when scheduling recovers. This usually resolves within a few minutes.',
  });
}
return { ...rule, warnings };
```

#### 9. Add Scheduler Registration Failed Notification Handler
**File**: `apps/api/src/modules/notifications/notification-trigger.processor.ts`

```typescript
case 'scheduler_registration_failed': {
  const { orgId, ruleId, ruleName } = data;

  // Check if still failed (may have recovered via retry before this delayed job fires)
  const db = getDb();
  const [rule] = await db.select({ schedulerStatus: rules.schedulerStatus }).from(rules).where(eq(rules.id, ruleId)).limit(1);
  if (!rule || rule.schedulerStatus === 'registered') break;

  const recipients = await this.recipientResolver.resolve(orgId, 'rule_alerts', { ruleId });

  await this.notificationsService.notify({
    orgId,
    category: 'rule_alerts',
    title: `Rule "${ruleName}" could not be scheduled`,
    body: 'This rule was saved but could not be registered with the scheduler. It won\'t fire until scheduling recovers. You can retry from the rule page, or it will auto-recover on the next service restart.',
    actionUrl: `${appConfig.frontendUrl}/rules/${ruleId}`,
    resourceType: 'rule',
    resourceId: ruleId,
    severity: 'warning',
    recipients,
    suppressionKey: `scheduler-fail:${ruleId}`,
    suppressionWindowMs: 60 * 60 * 1000,
  });
  break;
}
```

#### 10. Update `lastScheduledAt` on Execution
**File**: `apps/api/src/worker-main.ts`
**Changes**: When a scheduled/poll rule execution starts, update the rule's `lastScheduledAt`

```typescript
// At the start of execution (after fetching the rule, before running condition/action):
if (rule.triggerType === 'schedule' || rule.triggerType === 'poll') {
  await db.update(rules).set({ lastScheduledAt: new Date() }).where(eq(rules.id, rule.id));
}
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `create()`: verify schedulerStatus set to 'registration_failed' on error
- `create()`: verify retry logic triggered (mock setTimeout)
- `create()`: verify warnings array returned when scheduler fails
- `retrySchedulerRegistration`: verify status transitions pending → registered on success
- `retrySchedulerRegistration`: verify status transitions pending → registration_failed on failure
- Notification handler: verify notification NOT sent if rule has recovered (status = 'registered')
- Notification handler: verify 5-minute delay on the trigger job

#### Integration Tests:
- Full flow: simulate scheduler failure → verify rule created with status 'registration_failed' → call retry endpoint → verify status = 'registered'
- Notification flow: simulate persistent failure → wait 5 min → verify notification sent

### Success Criteria:

#### Automated Verification:
- [ ] All unit tests pass
- [ ] Integration tests pass
- [ ] Lint + type check pass
- [ ] No empty catch blocks remain for scheduler operations (except delete/deactivate which are best-effort cleanup)

#### Manual Verification:
- [ ] Disconnect Redis → create a rule → verify warning toast shown
- [ ] Call retry-scheduler endpoint → verify status changes in rule response
- [ ] Wait 5 minutes after persistent failure → verify notification appears
- [ ] Reconnect Redis → retry → verify status = 'registered'

---

## Phase 5: P3 — Approval Retry Success Notification

### Overview
The simplest fix. After `retryExecution` succeeds, notify the original requester using the same pattern as `approve()`. Rule name comes from the approval's `ruleSnapshot` field (already stored on the record — no extra DB query needed).

### Implementation:

#### 1. Fix Concurrent Retry Race Condition and Add Notification
**File**: `apps/api/src/modules/approvals/approvals.service.ts`
**Changes**: Fix the atomic claim (current code is a no-op identity update) and add notification after success

```typescript
async retryExecution(approvalId: string, orgId: string, actorId: string) {
  const db = getDb();

  // Fix: transition to 'retrying' status (prevents concurrent retries)
  const [claimed] = await db
    .update(approvals)
    .set({ status: 'retrying' })
    .where(
      and(
        eq(approvals.id, approvalId),
        eq(approvals.orgId, orgId),
        eq(approvals.status, 'approved_execution_failed'),
      ),
    )
    .returning();

  if (!claimed) {
    throw new AppException({
      code: 'VALIDATION_FAILED',
      message: 'Approval not found or already being retried',
      status: HttpStatus.BAD_REQUEST,
    });
  }

  const ruleName = (claimed.ruleSnapshot as any)?.name ?? 'Unknown rule';

  try {
    await this.executeApprovedAction(claimed);
    const [updated] = await db
      .update(approvals)
      .set({ status: 'approved', executedAt: new Date() })
      .where(eq(approvals.id, approvalId))
      .returning();

    // Notify the original requester that retry succeeded
    this.notificationsService.notify({
      orgId,
      category: 'approvals',
      title: `Action completed: ${ruleName}`,
      body: 'A previous failure was retried and succeeded. Your rule is now active.',
      actionUrl: `${appConfig.frontendUrl}/approvals/${approvalId}`,
      resourceType: 'approval',
      resourceId: approvalId,
      severity: 'success',
      recipients: [{ userId: claimed.requestedBy, email: '', role: 'requester' }],
      emailTemplateId: 'approval-response',
      emailSubject: `Action completed: ${ruleName}`,
      emailData: {
        status: 'approved',
        ruleName,
        responderName: 'A team member', // TODO: resolve actorId to display name in follow-up
        respondedAt: new Date().toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' }),
        executionStatus: 'retried_success',
        approvalId,
        appUrl: appConfig.frontendUrl,
      },
      suppressionKey: `approval-retry-success:${approvalId}`,
      suppressionWindowMs: 60 * 60 * 1000,
    }).catch((error) => log.warn({ error: String(error) }, 'Failed to send retry success notification'));

    return updated;
  } catch (error) {
    // Revert to failed state on retry failure
    await db
      .update(approvals)
      .set({ status: 'approved_execution_failed' })
      .where(eq(approvals.id, approvalId));

    throw new AppException({
      code: 'VALIDATION_FAILED',
      message: `Retry failed: ${(error as Error).message}`,
      status: HttpStatus.BAD_REQUEST,
    });
  }
}
```

**Note**: The `'retrying'` status value needs to be added to the approval status enum/type. This also fixes the pre-existing race condition where two concurrent retries could both succeed in claiming.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `retryExecution` success: verify `notificationsService.notify` called with correct params
- `retryExecution` success: verify severity is 'success'
- `retryExecution` success: verify recipient is the original `requestedBy` user
- `retryExecution` success: verify suppression key includes approvalId
- `retryExecution` failure: verify notification NOT sent (throws before reaching notification)
- Notification error: verify retry still returns updated approval (notification failure doesn't break flow)

#### Integration Tests:
- Full flow: create approval in `approved_execution_failed` state → retry → verify notification sent to requester

### Success Criteria:

#### Automated Verification:
- [ ] All unit tests pass
- [ ] Integration test passes
- [ ] TypeScript compiles
- [ ] Lint passes

#### Manual Verification:
- [ ] Retry a failed approval → verify success notification appears in requester's notification center
- [ ] Verify notification has correct category (`approvals`) and severity (`success`)
- [ ] Verify email sent with `approval-response` template

---

## Phase 6: Frontend — Ops Health Strip + Rule Health Indicators + Stale Checks + Retry UX

### Overview
Add a dashboard-level health overview, per-rule status indicators, stale policy checks list, and complete interaction states (loading, error, success, recovery feedback) for all new UI. This phase is the frontend complement to Phases 2-4.

### Implementation:

#### 1. Add Ops Health API Endpoint
**File**: `apps/api/src/modules/system/system-health.controller.ts` (existing authenticated health controller)
**Changes**: Add `GET /api/system/health/ops` endpoint alongside the existing system health endpoint

```typescript
@Get('health/ops')
async getOpsHealth(@Req() req: AuthenticatedRequest) {
  return this.getOpsHealthData(req.org.id);
}
```

**Method** (add to the system health controller or a dedicated service):

```typescript
private async getOpsHealthData(orgId: string): Promise<OpsHealthResponse> {
  const db = getDb();

  // Scheduler health: count rules with registration failures
  const [schedulerHealth] = await db
    .select({
      total: sql<number>`count(*)`,
      failed: sql<number>`count(*) filter (where ${rules.schedulerStatus} = 'registration_failed')`,
    })
    .from(rules)
    .where(and(eq(rules.orgId, orgId), ne(rules.mode, 'disabled')));

  // Execution health: count timeouts in last 24h
  const [execHealth] = await db
    .select({ timeouts: sql<number>`count(*)` })
    .from(executions)
    .where(
      and(
        eq(executions.orgId, orgId),
        eq(executions.status, 'timeout'),
        gte(executions.completedAt, new Date(Date.now() - 24 * 60 * 60 * 1000)),
      ),
    );

  // Policy health: count stale evaluations
  const [policyHealth] = await db
    .select({ stale: sql<number>`count(*)` })
    .from(policyWebhookDeliveries)
    .where(
      and(
        eq(policyWebhookDeliveries.orgId, orgId),
        inArray(policyWebhookDeliveries.evalStatus, ['evaluating', 'retrying']),
        lt(policyWebhookDeliveries.receivedAt, new Date(Date.now() - 2 * 60 * 1000)),
      ),
    );

  // Approval health: count pending retries (include transient 'retrying' status)
  const [approvalHealth] = await db
    .select({ pendingRetries: sql<number>`count(*)` })
    .from(approvals)
    .where(
      and(
        eq(approvals.orgId, orgId),
        inArray(approvals.status, ['approved_execution_failed', 'retrying']),
      ),
    );

  // Handle "not configured" state for first-time users (no active rules)
  if (schedulerHealth.total === 0) {
    return {
      scheduler: { status: 'healthy', metric: 'No rules yet', attentionCount: 0 },
      executions: { status: 'healthy', metric: 'No activity', attentionCount: 0 },
      policies: { status: policyHealth.stale > 0 ? 'failing' : 'healthy', metric: `${policyHealth.stale} stale`, attentionCount: policyHealth.stale },
      approvals: { status: approvalHealth.pendingRetries > 0 ? 'degraded' : 'healthy', metric: `${approvalHealth.pendingRetries} pending`, attentionCount: approvalHealth.pendingRetries },
    };
  }

  return {
    scheduler: {
      status: schedulerHealth.failed > 0 ? 'failing' : 'healthy',
      metric: `${schedulerHealth.total - schedulerHealth.failed}/${schedulerHealth.total} registered`,
      attentionCount: schedulerHealth.failed,
    },
    executions: {
      status: execHealth.timeouts > 5 ? 'failing' : execHealth.timeouts > 0 ? 'degraded' : 'healthy',
      metric: `${execHealth.timeouts} timeout${execHealth.timeouts !== 1 ? 's' : ''} (24h)`,
      attentionCount: execHealth.timeouts,
    },
    policies: {
      status: policyHealth.stale > 0 ? 'failing' : 'healthy',
      metric: `${policyHealth.stale} stale`,
      attentionCount: policyHealth.stale,
    },
    approvals: {
      status: approvalHealth.pendingRetries > 0 ? 'degraded' : 'healthy',
      metric: `${approvalHealth.pendingRetries} pending retr${approvalHealth.pendingRetries !== 1 ? 'ies' : 'y'}`,
      attentionCount: approvalHealth.pendingRetries,
    },
  };
}
```

#### 2. Add Shared Types
**File**: `packages/shared/src/types/system-health.ts`
**Changes**: Add OpsHealth types

```typescript
export type OpsHealthStatus = 'healthy' | 'degraded' | 'failing';

export interface OpsHealthIndicator {
  status: OpsHealthStatus;
  metric: string;
  attentionCount: number;
}

export interface OpsHealthResponse {
  scheduler: OpsHealthIndicator;
  executions: OpsHealthIndicator;
  policies: OpsHealthIndicator;
  approvals: OpsHealthIndicator;
}
```

#### 3. Create Ops Health Strip Component
**File**: `apps/web/src/components/dashboard/ops-health-strip.tsx`

Design decisions addressing review findings:
- Always renders container space (avoids layout shift / CLS when issues appear)
- Shows collapsed "All systems operational" when healthy (builds spatial memory for first-timers)
- Error state when API fails (never silently disappears)
- `aria-live` only on a state-change summary element (not the whole container — avoids announcing every 60s poll)
- Uses `border-edge` always as base, layers danger variant on top
- Adds `AlertTriangle` icon for failing states (not color-only)
- `hover:-translate-y-px` for premium feel
- Links only to pages that support the filter params (verified)

```tsx
'use client';

import { useRef } from 'react';
import { usePoll } from '@/hooks/use-poll';
import { StatusPulse } from '@/components/ui/status-pulse';
import { AlertTriangle } from 'lucide-react';
import Link from 'next/link';
import { apiClient } from '@/lib/api-client';
import type { OpsHealthResponse, OpsHealthStatus } from '@tinyops/shared';

function statusToPulse(status: OpsHealthStatus) {
  if (status === 'failing') return 'critical';
  if (status === 'degraded') return 'warning';
  return 'active';
}

const indicators = [
  { key: 'scheduler', label: 'Scheduler', href: '/rules?filter=scheduler_failed' },
  { key: 'executions', label: 'Executions', href: '/rules?filter=timeout' },
  { key: 'policies', label: 'Policies', href: '/settings?tab=security&filter=evaluation_failed' },
  { key: 'approvals', label: 'Approvals', href: '/approvals?tab=history&status=approved_execution_failed' },
] as const;

export function OpsHealthStrip() {
  const { data, loading, error, refresh } = usePoll<OpsHealthResponse>(
    () => apiClient.getOpsHealth(),
    60_000,
  );
  const prevStatusRef = useRef<string>('healthy');

  // Loading skeleton
  if (loading && !data) {
    return (
      <div className="col-span-full grid grid-cols-2 md:grid-cols-4 gap-[var(--space-dashboard-gap)]">
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className="h-16 rounded-xl border border-edge bg-surface-secondary animate-pulse" />
        ))}
      </div>
    );
  }

  // Error state — never silently disappear
  if (error && !data) {
    return (
      <div className="col-span-full rounded-xl border border-edge bg-surface-secondary p-4 flex items-center justify-between">
        <span className="text-xs text-tertiary">Health status unavailable</span>
        <button onClick={refresh} className="text-xs text-accent hover:underline">Retry</button>
      </div>
    );
  }

  if (!data) return null;

  const hasIssues = Object.values(data).some(d => d.status !== 'healthy');
  const currentStatus = hasIssues ? 'issues' : 'healthy';

  // Track status changes for aria-live (only announce on transition, not every poll)
  const statusChanged = prevStatusRef.current !== currentStatus;
  prevStatusRef.current = currentStatus;

  // Collapsed healthy state — builds spatial memory so users know where to look
  if (!hasIssues) {
    return (
      <div className="col-span-full rounded-xl border border-edge bg-surface-secondary px-4 py-2 flex items-center gap-2">
        <StatusPulse status="active" size="sm" />
        <span className="text-xs text-tertiary">All systems operational</span>
      </div>
    );
  }

  return (
    <div className="col-span-full">
      {/* Always-rendered live region — text only updates on state transitions (avoids per-poll announcements) */}
      <div role="status" aria-live="polite" aria-atomic="true" className="sr-only">
        {statusChanged
          ? (hasIssues
            ? `System health changed: ${Object.entries(data).filter(([, v]) => v.status !== 'healthy').map(([k, v]) => `${k}: ${v.metric}`).join(', ')}`
            : 'All systems operational')
          : '' /* Empty when no change — screen readers ignore empty live regions */}
      </div>

      <div className="grid grid-cols-1 xs:grid-cols-2 md:grid-cols-4 gap-[var(--space-dashboard-gap)]">
        {indicators.map(({ key, label, href }) => {
          const indicator = data[key as keyof OpsHealthResponse];
          const isFailing = indicator.status === 'failing';
          const isDegraded = indicator.status === 'degraded';
          return (
            <Link
              key={key}
              href={href}
              className={`
                rounded-xl border border-edge p-4 transition-all duration-300 min-w-0
                ${isFailing ? 'bg-danger/[0.03] border-danger/20' : isDegraded ? 'bg-warning/[0.03] border-warning/20' : 'bg-surface-secondary'}
                hover:border-accent/30 hover:-translate-y-px
                focus-visible:ring-2 focus-visible:ring-accent/50 focus-visible:outline-none
              `}
              aria-label={`${label}: ${indicator.metric}. ${indicator.attentionCount > 0 ? `${indicator.attentionCount} need attention.` : 'All healthy.'} Click to view details.`}
            >
              <div className="flex items-center gap-2">
                <StatusPulse status={statusToPulse(indicator.status)} size="sm" />
                <span className="text-xs font-medium text-tertiary">{label}</span>
                {isFailing && <AlertTriangle className="h-3 w-3 text-danger" />}
              </div>
              <p className="mt-1 text-sm font-medium text-primary truncate">{indicator.metric}</p>
            </Link>
          );
        })}
      </div>
    </div>
  );
}
```

#### 4. Add Ops Health Strip to Dashboard Page
**File**: `apps/web/src/app/(dashboard)/dashboard/page.tsx`
**Changes**: Insert `OpsHealthStrip` between the `AttentionBanner`/`QuickStartContext` and the heartbeat strip. This creates clear top-down priority: alerts → ops health → heartbeat → widgets.

```tsx
import { OpsHealthStrip } from '@/components/dashboard/ops-health-strip';

// In the DashboardGrid, after announcement/scope/stale banners, before heartbeat:
<OpsHealthStrip />
```

**Note on EvaluationHealthWidget**: The existing `EvaluationHealthWidget` shows historical eval failure rate (success/failure ratio). The new Ops Health Strip "Policies" indicator shows only currently-stuck evaluations. These are complementary, not redundant — keep both but document the distinction in a code comment.

#### 5. Add StatusPulse Critical Glow Variant
**File**: `apps/web/src/components/ui/status-pulse.tsx`
**Changes**: Reuse the existing `dangerPulse` keyframe from tailwind config (don't create a duplicate animation). Add `will-change: box-shadow` for GPU compositing when multiple pulses are visible.

```tsx
// For the critical variant, replace standard animate-pulse with the existing dangerPulse:
const pulseClass = status === 'critical'
  ? 'motion-safe:animate-danger-pulse will-change-[box-shadow]'
  : 'motion-safe:animate-pulse';
```

Reduced-motion fallback: when `prefers-reduced-motion` is active, show a static red dot with no animation. The `motion-safe:` prefix already handles this (animation is removed). The text label and `AlertTriangle` icon (in the parent OpsHealthStrip) provide redundant severity context.

#### 6. Add Scheduler Status to Rule List
**File**: `apps/web/src/app/(dashboard)/rules/page.tsx`
**Changes**: Show warning indicator for rules with `schedulerStatus === 'registration_failed'`

In the rule row component, next to the existing mode indicator dot:
```tsx
{rule.schedulerStatus === 'registration_failed' && (
  <span className="inline-flex items-center gap-1 text-xs text-warning">
    <StatusPulse status="warning" size="sm" />
    <span className="hidden md:inline">Schedule not active</span>
  </span>
)}
```

#### 7. Add "Retry Scheduling" Banner to Rule Detail
**File**: `apps/web/src/app/(dashboard)/rules/[id]/page.tsx` (or relevant detail component)
**Changes**: Show contextual banner based on `schedulerStatus`. Handle all three states: `registration_failed`, `pending_registration`, and transition feedback.

```tsx
// Only render after rule data is loaded (guard against flash)
{rule && rule.schedulerStatus !== 'registered' && (
  <div className={`rounded-lg border p-4 flex items-center justify-between ${
    rule.schedulerStatus === 'pending_registration'
      ? 'border-accent/20 bg-accent/[0.03]'
      : 'border-warning/20 bg-warning/[0.03]'
  }`}>
    <div>
      <p className="text-sm font-medium text-primary">
        {rule.schedulerStatus === 'pending_registration'
          ? 'Schedule registration in progress…'
          : 'Schedule not active'}
      </p>
      <p className="text-xs text-secondary mt-0.5">
        {rule.schedulerStatus === 'pending_registration'
          ? 'Retrying automatically. This usually takes a few seconds.'
          : 'This rule was saved but could not be scheduled. It won\'t fire until scheduling recovers. This usually resolves within a few minutes.'}
      </p>
    </div>
    {rule.schedulerStatus === 'registration_failed' && (
      <Button
        size="sm"
        variant="outline"
        onClick={handleRetryScheduler}
        disabled={retrying}
      >
        {retrying ? 'Retrying…' : 'Retry'}
      </Button>
    )}
    {rule.schedulerStatus === 'pending_registration' && (
      <Loader2 className="h-4 w-4 animate-spin text-accent" />
    )}
  </div>
)}
```

**Retry handler with full feedback:**
```tsx
const [retrying, setRetrying] = useState(false);

async function handleRetryScheduler() {
  setRetrying(true);
  try {
    await apiClient.retryScheduler(rule.id);
    toast.success('Schedule activated — rule will fire at its next scheduled time');
    // Refresh rule data to update banner state
    mutateRule();
  } catch {
    toast.error('Scheduler still unavailable. Try again later or contact support.');
  } finally {
    setRetrying(false);
  }
}
```

#### 8. Add Stale Policy Checks List
**File**: `apps/web/src/components/policies/stale-checks-list.tsx`

**Placement**: Render in the `DashboardGrid` after `EvaluationHealthWidget` (contextually related). Also render on the policies/webhooks settings page for when users are directed there by notifications.

Design decisions addressing review findings:
- Loading skeleton matching `WebhookHealthWidget` pattern
- Per-item loading/disabled state for Re-evaluate button
- Optimistic row removal on success, inline error on failure
- `section` with `aria-labelledby` for screen reader landmarks
- `role="list"` / `role="listitem"` for proper semantics
- Responsive: stacks on mobile with icon-only button
- Successful re-evaluation posts a passing commit status (handled by the backend `retryEvaluation` endpoint)

```tsx
'use client';

import { useState } from 'react';
import { usePoll } from '@/hooks/use-poll';
import { StatusPulse } from '@/components/ui/status-pulse';
import { Button } from '@/components/ui/button';
import { RefreshCw } from 'lucide-react';
import { apiClient } from '@/lib/api-client';
import { formatDistanceToNow } from 'date-fns';
import { toast } from 'sonner';

interface StaleCheck {
  id: string;
  repo: string;
  prNumber: number;
  policyName: string;
  pendingSince: string;
}

export function StaleChecksList() {
  const { data, loading, error, refresh } = usePoll<StaleCheck[]>(
    () => apiClient.getStaleChecks(),
    120_000,
  );
  const [retrying, setRetrying] = useState<Set<string>>(new Set());
  const [dismissed, setDismissed] = useState<Set<string>>(new Set());

  // Loading skeleton
  if (loading && !data) {
    return (
      <div className="col-span-full rounded-xl border border-edge bg-surface-secondary p-5">
        <div className="h-4 w-40 bg-surface-tertiary animate-pulse rounded mb-3" />
        <div className="space-y-3">
          {[1, 2].map(i => <div key={i} className="h-10 bg-surface-tertiary animate-pulse rounded" />)}
        </div>
      </div>
    );
  }

  // Error state — mirrors OpsHealthStrip pattern
  if (error && !data) {
    return (
      <div className="col-span-full rounded-xl border border-edge bg-surface-secondary p-4 flex items-center justify-between">
        <span className="text-xs text-tertiary">Could not load pending checks</span>
        <button onClick={refresh} className="text-xs text-accent hover:underline">Retry</button>
      </div>
    );
  }

  const visibleChecks = (data ?? []).filter(c => !dismissed.has(c.id));
  if (visibleChecks.length === 0) return null;

  async function handleReEvaluate(checkId: string) {
    setRetrying(prev => new Set(prev).add(checkId));
    try {
      await apiClient.retryEvaluation(checkId);
      // Optimistic removal with brief success feedback
      setDismissed(prev => new Set(prev).add(checkId));
      toast.success('Re-evaluation queued — GitHub status will update shortly');
    } catch {
      toast.error('Could not re-evaluate. Check your GitHub integration connection.');
    } finally {
      setRetrying(prev => { const s = new Set(prev); s.delete(checkId); return s; });
    }
  }

  return (
    <section className="col-span-full rounded-xl border border-edge bg-surface-secondary p-5" aria-labelledby="stale-checks-heading">
      <div className="flex items-center justify-between mb-3">
        <h3 id="stale-checks-heading" className="text-sm font-medium text-primary flex items-center gap-2">
          <StatusPulse status="critical" size="sm" />
          Pending Policy Checks
          <span className="text-xs bg-danger/10 text-danger px-1.5 py-0.5 rounded-full">{visibleChecks.length}</span>
        </h3>
      </div>
      <div role="list" className="space-y-2">
        {visibleChecks.map((check) => (
          <div key={check.id} role="listitem" className="flex flex-col sm:flex-row sm:items-center justify-between py-2 border-b border-edge last:border-0 gap-2">
            <div className="flex-1 min-w-0">
              <p className="text-sm text-primary truncate">
                {check.repo}#{check.prNumber}
              </p>
              <p className="text-xs text-tertiary">{check.policyName}</p>
            </div>
            <div className="flex items-center gap-3">
              <span className={`text-xs ${isPastThreshold(check.pendingSince) ? 'text-warning' : 'text-tertiary'}`}>
                {formatDistanceToNow(new Date(check.pendingSince), { addSuffix: true })}
              </span>
              {/* Full button on desktop, icon-only on mobile */}
              <Button
                size="xs"
                variant="outline"
                onClick={() => handleReEvaluate(check.id)}
                disabled={retrying.has(check.id)}
                aria-label={`Re-evaluate policy check for ${check.repo}#${check.prNumber}`}
              >
                <RefreshCw className={`h-3 w-3 sm:mr-1 ${retrying.has(check.id) ? 'animate-spin' : ''}`} />
                <span className="hidden sm:inline">
                  {retrying.has(check.id) ? 'Retrying…' : 'Re-evaluate'}
                </span>
              </Button>
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

function isPastThreshold(dateStr: string): boolean {
  return Date.now() - new Date(dateStr).getTime() > 60 * 60 * 1000;
}
```

#### 9. Add Stale Checks API Endpoints
**File**: `apps/api/src/modules/policies/policies.controller.ts`

```typescript
@Get('stale-checks')
async getStaleChecks(@Req() req: AuthenticatedRequest) {
  return this.policyEvalQueueService.getStaleChecks(req.org.id);
}

@Post(':id/retry-evaluation')
async retryEvaluation(
  @Param('id') id: string,
  @Req() req: AuthenticatedRequest,
) {
  return this.policyEvalQueueService.retryEvaluation(id, req.org.id);
}
```

**File**: `apps/api/src/modules/policies/policy-evaluation-queue.service.ts`
**Changes**: Add `getStaleChecks` and `retryEvaluation` methods

```typescript
async getStaleChecks(orgId: string): Promise<StaleCheck[]> {
  const db = getDb();
  const twoMinutesAgo = new Date(Date.now() - 2 * 60 * 1000);
  // Join with policyEvaluations to get policy name for display
  const results = await db
    .select({
      id: policyWebhookDeliveries.id,
      repo: policyWebhookDeliveries.repo,
      prNumber: policyWebhookDeliveries.prNumber,
      pendingSince: policyWebhookDeliveries.receivedAt,
    })
    .from(policyWebhookDeliveries)
    .where(
      and(
        eq(policyWebhookDeliveries.orgId, orgId),
        inArray(policyWebhookDeliveries.evalStatus, ['evaluating', 'retrying']),
        lt(policyWebhookDeliveries.receivedAt, twoMinutesAgo),
      ),
    )
    .limit(20);

  // Get policy names for the affected repos (batch lookup)
  const repos = [...new Set(results.filter(r => r.repo).map(r => r.repo!))];
  const policyNames = repos.length > 0
    ? await this.policiesService.findByOrgAndRepos(orgId, repos)
    : [];
  const nameMap = new Map(policyNames.map(p => [p.repo, p.name]));

  return results.map(r => ({
    ...r,
    policyName: nameMap.get(r.repo ?? '') ?? 'Policy check',
  }));
}

async retryEvaluation(deliveryId: string, orgId: string): Promise<{ queued: boolean }> {
  const db = getDb();
  const [delivery] = await db.select().from(policyWebhookDeliveries)
    .where(and(eq(policyWebhookDeliveries.id, deliveryId), eq(policyWebhookDeliveries.orgId, orgId)))
    .limit(1);

  if (!delivery || !delivery.repo || !delivery.prNumber) {
    throw new AppException({ code: 'NOT_FOUND', message: 'Delivery not found', status: 404 });
  }

  // Use existing queueReEvaluation pattern (gets latest SHA, re-queues)
  const queued = await this.queueReEvaluation(orgId, delivery.repo, delivery.prNumber);
  return { queued: queued > 0 };
}
```

**Important**: The `queueReEvaluation` method already handles posting a passing commit status on successful evaluation (via the normal evaluation pipeline's success path in `policy-evaluation.processor.ts`). No extra commit status call needed here — the re-evaluation will naturally post success/failure status when it completes.

#### 10. Add API Client Methods
**File**: `apps/web/src/lib/api-client.ts`
**Changes**: Add methods for new endpoints

```typescript
getOpsHealth: () => fetchApi<OpsHealthResponse>('/api/system/health/ops'),
getStaleChecks: () => fetchApi<StaleCheck[]>('/api/policies/stale-checks'),
retryEvaluation: (id: string) => fetchApi(`/api/policies/${id}/retry-evaluation`, { method: 'POST' }),
retryScheduler: (ruleId: string) => fetchApi(`/api/rules/${ruleId}/retry-scheduler`, { method: 'POST' }),
```

#### 11. Add Filter Support for Linked Pages
**File**: `apps/web/src/app/(dashboard)/rules/page.tsx`
**Changes**: Parse `filter` query param to support `?filter=scheduler_failed` and `?filter=timeout` links from the Ops Health Strip

```typescript
// In the rules page, read searchParams and apply filter to the API query:
const filter = searchParams.get('filter');
// Pass to API: /api/rules?schedulerStatus=registration_failed (for scheduler_failed)
// Pass to API: /api/rules?lastStatus=timeout (for timeout)
```

Without this, the Ops Health Strip links lead to unfiltered pages (confusing). Keep the implementation minimal — just pass the filter param to the existing list API.

**File**: `apps/web/src/app/(dashboard)/settings/page.tsx` (or the security tab component)
**Changes**: Parse `filter` query param to support `?tab=security&filter=evaluation_failed` links from stale-eval notifications and Ops Health Strip

```typescript
// In the security tab content, read searchParams:
const filter = searchParams.get('filter');
// If filter === 'evaluation_failed', auto-scroll to the webhook deliveries section
// and pre-filter to show only failed evaluations
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `getOpsHealth`: verify correct status thresholds (0 = healthy, 1-5 = degraded, >5 = failing for executions)
- `getOpsHealth`: verify "not configured" state when org has 0 active rules
- `getOpsHealth`: verify metrics strings are grammatically correct (singular/plural)
- `getOpsHealth`: verify includes both 'approved_execution_failed' and 'retrying' in approval count
- `getStaleChecks`: verify returns only stale evaluations for the requesting org
- `getStaleChecks`: verify returns real policy names (not hardcoded)
- `retryEvaluation`: verify re-queues the evaluation and returns success
- OpsHealthStrip: verify renders collapsed "All systems operational" bar when all healthy
- OpsHealthStrip: verify renders indicators with AlertTriangle icon when issues exist
- OpsHealthStrip: verify renders error state with retry button when API fails
- OpsHealthStrip: verify aria-live only updates text on state transition (not every poll)
- StaleChecksList: verify renders nothing when no stale checks
- StaleChecksList: verify renders error state when API fails
- StaleChecksList: verify Re-evaluate button shows spinner during retry and is disabled
- StaleChecksList: verify optimistic row removal on success
- Rule list: verify scheduler status indicator shows for failed rules
- Rule detail: verify shows pending_registration state with spinner (not retry button)

#### Integration Tests:
- Full health endpoint: create various failure states → verify ops health response reflects them
- Retry evaluation: create stale check → call retry → verify re-queued

### Success Criteria:

#### Automated Verification:
- [ ] All unit tests pass
- [ ] Integration tests pass
- [ ] Lint + type check pass
- [ ] Component renders without errors in test env

#### Manual Verification:
- [ ] Dashboard shows Ops Health Strip only when issues exist
- [ ] Each indicator links to the correct filtered view
- [ ] Stale checks list appears on policies/dashboard page
- [ ] Re-evaluate button works and refreshes the list
- [ ] Retry Scheduling button on rule detail page works
- [ ] Scheduler status warning shows on rules list
- [ ] Critical StatusPulse has breathing glow animation
- [ ] Mobile layout: 2x2 grid for ops health strip
- [ ] Screen reader announces health state changes (aria-live)
- [ ] Keyboard navigation works for all interactive elements

---

## Testing Strategy

Tests are integrated into each phase above (TDD approach). Summary:

| Phase | Unit Tests | Integration Tests | Key Assertions |
|-------|-----------|------------------|----------------|
| 1 | Schema validation | Migration applies | Columns exist with correct types/defaults |
| 2 | 7 unit tests | 2 integration tests | Commit status posted, notification sent, auto-recovery works |
| 3 | 9 unit tests | 3 integration tests | Timeout notification, escalation at 3+, recovery notification |
| 4 | 7 unit tests | 2 integration tests | Status tracking, retry endpoint, delayed notification |
| 5 | 6 unit tests | 1 integration test | Requester notified on retry success |
| 6 | 8 unit tests | 2 integration tests | Health endpoint, UI renders correctly, retry actions work |

## Performance Considerations

- **Ops Health endpoint**: Runs 4 count queries. The `idx_rules_org_scheduler_status` partial index (Phase 1) ensures the scheduler count is fast. Monitor response time; add indexes for execution timeout counts if needed.
- **Stale detection cron**: Already batched to 50 per run. Auto-recovery adds one extra query per stale delivery (SHA lookup). Acceptable at 50 max per cycle. Error boundary ensures one failure doesn't block processing of remaining deliveries.
- **Stale cleanup worker**: `.returning()` with `.limit(100)` prevents unbounded row returns on large backlogs. Rule name batch query uses `inArray` (single query for all affected rules, not N+1).
- **Frontend polling**: Ops Health at 60s, Stale Checks at 120s. Both are lightweight count queries. No performance concern.
- **Notification suppression**: Uses Redis SET with NX+EX. O(1) per check. Fail-open behavior (in-memory fallback) means a Redis outage may allow duplicate notifications but never drops them. Acceptable trade-off for reliability.
- **Scheduler retry**: Uses BullMQ delayed jobs (not setTimeout). No memory leak risk. Persisted in Redis, survives restarts. If server restarts before retry fires, the boot flow re-registers all rules anyway.
- **StatusPulse animation**: `will-change: box-shadow` on critical variant hints GPU compositing when multiple instances are visible. Uses existing `dangerPulse` keyframe (no new animations).
- **OpsHealthStrip aria-live**: Only announces on state transitions (not every 60s poll). Uses `useRef` to compare previous vs current status.

## Migration Notes

- **Backward compatibility**: `schedulerStatus` defaults to `'registered'` — all existing rules are unaffected
- **No data migration needed**: Existing rules that are registered will correctly show as `'registered'`
- **Rolling deploy safe**: New notification handlers are additive. Old code simply won't trigger them. New code with old DB schema uses the default value.
- **Rollback**: Drop the two new columns and the index. No data dependencies.
- **Approval status enum**: Adding `'retrying'` to the approval status type. Backward compatible — existing code only checks for `approved`, `rejected`, `pending`, `expired`, `approved_execution_failed`. The new value only appears transiently during retry.
- **worker-main.ts changes**: The `notificationTriggersQueue` instance is created once at worker startup (alongside existing `rulesQueue` and `cleanupQueue`). No module wiring changes needed — it's a raw BullMQ Queue, not NestJS DI.

## References

- Original ticket: GitHub issue #281
- Worker architecture: `apps/api/src/worker-main.ts` (stale cleanup at lines 359-384, execution completion at lines 315-343)
- Notification trigger pattern: `apps/api/src/modules/policies/policy-evaluation.processor.ts:113-152` (handleRetriesExhausted — the model for stale eval fix)
- Approval notification pattern: `apps/api/src/modules/approvals/approvals.service.ts:199-221` (approve method — the model for retry notification)
- Commit status posting: `apps/api/src/modules/policies/enforcement.service.ts:688-700` (postEvaluationFailedStatuses)
- System health controller: `apps/api/src/modules/system/system-health.controller.ts` (where ops health endpoint goes)
- Frontend health pattern: `apps/web/src/components/dashboard/webhook-health-widget.tsx`
- Suppression pattern: `apps/api/src/modules/notifications/suppression.service.ts` (fail-open with in-memory fallback)
- Quiet hours exemptions: `apps/api/src/modules/notifications/constants.ts`
- Queue registrations: `apps/api/src/modules/policies/policies.module.ts` (has `notification-triggers` queue)
- Dead code: `apps/api/src/workers/stale-execution-cleanup.worker.ts` (never imported — do NOT modify)
