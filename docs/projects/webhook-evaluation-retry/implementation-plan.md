## AI Context Summary

- **Purpose**: Fix silent policy evaluation failures by adding BullMQ retry, webhook delivery status tracking, admin alerting, GitHub commit status, re-evaluation capability, and full monitoring UI
- **Use When**: Implementing issue #213 — webhook evaluation retry and observability
- **Key Components**: PolicyEvaluationQueueService, PolicyEvaluationProcessor, EnforcementService, PolicyWebhookController, webhook delivery schema, notifications wiring, dashboard widgets, webhook activity UI
- **Critical Dependencies**: BullMQ (already in stack), Redis (already configured), notification-triggers queue, system.degraded event pattern
- **Common Patterns**: EmailQueueService/EmailProcessor pattern, SystemAlertListener event pattern, NotificationTriggerProcessor routing, ProtectionHeartbeat visualization
- **Related Files**: `apps/api/src/modules/policies/policy-webhook.controller.ts`, `apps/api/src/modules/policies/enforcement.service.ts`, `apps/api/src/modules/notifications/email-queue.service.ts`, `packages/db/src/schema/policy-webhook-deliveries.ts`, `apps/web/src/components/settings/policy-webhook-activity.tsx`

# Webhook Evaluation Retry & Observability Implementation Plan

## Skills To Be Used

- **manage-tests**: Use when implementing test files for each phase to ensure tests follow established standards

## Overview

When background policy evaluation fails after receiving a valid webhook, the error is caught at `policy-webhook.controller.ts:304-308` and only logged. No retry, no webhook delivery status update, no admin notification, no GitHub commit status. PRs can merge without enforcement and admins have zero visibility.

This plan implements the complete fix across backend queue infrastructure, database schema, notification wiring, GitHub commit status improvements, and frontend monitoring UI. Every finding from the business, UX, and consumer reviews is addressed.

## Current State Analysis

### The Bug

```typescript
// policy-webhook.controller.ts:304-308
this.enforcementService
  .evaluatePoliciesForPR(orgId, repo, prNumber, sha)
  .catch((err) => {
    log.error({ err }, 'Background evaluation failed');
  });

return { ok: true, processed: true };  // Returns immediately
```

### Key Discoveries

- **BullMQ already proven in production**: `EmailQueueService` uses `attempts: 3`, `backoff: { type: 'exponential', delay: 2000 }` — copy this exact pattern (`email-queue.service.ts:23-28`)
- **Notification trigger system exists**: `NotificationTriggerProcessor` routes `rule_failure` and `system_alert` types. Add `policy_evaluation_failed` type (`notification-trigger.processor.ts:38-50`)
- **`system.degraded` event pattern exists**: `SystemAlertListener` handles degradation events and queues admin alerts (`system-alert.listener.ts:13-41`)
- **Webhook delivery status is a plain varchar(20)**: Currently uses `accepted`, `rejected`, `rate_limited`, `duplicate`. Adding new values requires no migration — just new string values (`policy-webhook-deliveries.ts:19`)
- **Enforcement service already posts commit statuses**: `postFailOpenStatus` at line 588 posts `state: 'success'` for errors — semantically wrong. The infrastructure for posting statuses exists
- **Policy evaluations table already tracks error status**: `status` column has values `evaluated`, `timeout`, `circuit_breaker_skip`, `error` (`policy-evaluations.ts`)
- **Policies module has no queue imports**: `policies.module.ts` imports only `IntegrationsModule` and `EngineModule` — needs `BullModule.registerQueue`
- **No re-evaluation endpoint exists**: No existing code for manually re-triggering evaluation on a PR

## What We're NOT Doing

- **Changing the fail-open philosophy**: Per-policy errors still fail-open (post `success` status). Only top-level/infrastructure failures post `error` status.
- **Building a dedicated monitoring page**: Evaluation health surfaces through existing dashboard widgets and webhook activity log.
- **Adding Slack/webhook alert channels**: Only email and in-app notifications (Slack is "coming soon" across the board).
- **Changing the circuit breaker logic**: The per-policy circuit breaker at `enforcement.service.ts:546-568` stays as-is.

## Implementation Approach

Copy the proven `EmailQueueService` + `EmailProcessor` pattern. The webhook controller queues a job instead of firing-and-forget. The processor runs the evaluation with retry. On final failure, it updates webhook delivery status, posts GitHub commit status, emits a `system.degraded` event, and triggers admin notification. The frontend extends the existing webhook activity log to show evaluation lifecycle and retry timeline.

---

## Phase 1: Database Schema & Shared Types

### Overview
Add evaluation tracking columns to the webhook delivery table and extend shared types so both backend and frontend can work with the new data.

### Implementation

#### 1. Extend Webhook Delivery Schema
**File**: `packages/db/src/schema/policy-webhook-deliveries.ts`
**Changes**: Add 7 new columns for evaluation lifecycle tracking

**Important**: Add `text` to the existing imports from `drizzle-orm/pg-core` (currently missing).

```typescript
// Update import line to include `text`:
import { pgTable, uuid, varchar, jsonb, timestamp, integer, index, text } from 'drizzle-orm/pg-core';

// Add after existing columns (after signatureValid, before receivedAt):
evalStatus: varchar('eval_status', { length: 30 }),
evalAttempts: integer('eval_attempts'),
evalMaxAttempts: integer('eval_max_attempts'),
evalLastError: text('eval_last_error'),
evalCompletedAt: timestamp('eval_completed_at', { withTimezone: true }),
evalNextRetryAt: timestamp('eval_next_retry_at', { withTimezone: true }),
evalRetryHistory: jsonb('eval_retry_history'),
commitStatusPosted: varchar('commit_status_posted', { length: 20 }),
```

**Also in organizations schema** (`packages/db/src/schema/organizations.ts`), add the alert config column in this same migration:

```typescript
policyAlertConfig: jsonb('policy_alert_config').$type<{
  failureThreshold: number;
  commitStatusOnFailure: boolean;
  escalationThreshold: number;
}>(),
```

Add new index:
```typescript
index('idx_policy_webhook_deliveries_eval_status').on(table.orgId, table.evalStatus),
```

#### 2. Register ScheduleModule in AppModule
**File**: `apps/api/src/app.module.ts`
**Changes**: Add `ScheduleModule.forRoot()` to imports. This is required for the stale job detection `@Cron` decorator to fire. Without it, `@Cron` silently does nothing.

```typescript
import { ScheduleModule } from '@nestjs/schedule';

@Module({
  imports: [
    ScheduleModule.forRoot(),  // Required for @Cron in stale detection
    // ... existing imports (BullModule.forRoot, EventEmitterModule, etc.)
  ],
})
```

**Dependency**: Verify `@nestjs/schedule` is in `apps/api/package.json`. If not: `pnpm --filter @tinyops/api add @nestjs/schedule`.

#### 3. Generate Drizzle Migration
**Command**: `pnpm --filter @tinyops/db drizzle-kit generate`
**Then**: Read `DATABASE_URL` from `apps/api/.env.local`, run `pnpm --filter @tinyops/db db:migrate`

#### 3. Update Shared Types
**File**: `packages/shared/src/types/policy-webhook.ts`
**Changes**: Extend `PolicyWebhookDelivery` interface and add new types

```typescript
export interface PolicyWebhookDelivery {
  // ... existing fields ...
  evalStatus: 'pending' | 'evaluating' | 'evaluated' | 'evaluation_failed' | 'retrying' | null;
  evalAttempts: number | null;
  evalMaxAttempts: number | null;
  evalLastError: string | null;
  evalCompletedAt: string | null;
  evalNextRetryAt: string | null;
  evalRetryHistory: EvaluationAttempt[] | null;
  commitStatusPosted: string | null;
}

export interface EvaluationAttempt {
  attempt: number;
  startedAt: string;
  completedAt: string | null;
  durationMs: number | null;
  status: 'success' | 'failed' | 'active';
  error: string | null;
  backoffMs: number | null;
}

export interface PolicyWebhookDeliveryStats {
  // ... existing fields ...
  evalSuccessRate: number;
  evalFailedCount: number;
}
```

**Also extend shared analytics types** (`packages/shared/src/types/analytics.ts`):

```typescript
// Extend HeartbeatEvent.type union to include eval_failure:
export interface HeartbeatEvent {
  // ... existing fields ...
  type: 'success' | 'warning' | 'failure' | 'eval_failure';
}

// Extend DashboardSummary to include eval metrics:
export interface DashboardSummary {
  // ... existing fields ...
  evalFailureCount: number;
  evalHealth: number;
  evalTotal: number;
}
```

### Tests (write alongside implementation -- TDD)

#### Unit Tests
- Schema migration: Verify new columns exist and accept expected values
- Shared types: Verify TypeScript compilation with new interface fields

#### Integration Tests
- Insert a webhook delivery with all new eval fields populated
- Query deliveries filtering by `evalStatus`
- Verify null defaults for existing rows after migration

### Success Criteria

#### Automated Verification
- [x] `pnpm --filter @tinyops/db drizzle-kit generate` produces a clean migration SQL file
- [ ] Migration applies without errors on the database
- [x] TypeScript compilation passes across all packages (`pnpm build`)
- [x] Existing webhook delivery queries still work (no breaking changes)

#### Manual Verification
- [ ] Existing delivery rows have `null` for all new columns
- [ ] New delivery can be inserted with eval fields populated

---

## Phase 2: BullMQ Queue Service & Processor

### Overview
Create the policy evaluation queue infrastructure by copying the email queue pattern. Replace the fire-and-forget call in the webhook controller with a queued job.

### Implementation

#### 1. Create PolicyEvaluationQueueService
**File**: `apps/api/src/modules/policies/policy-evaluation-queue.service.ts` (new file)
**Pattern**: Copy `email-queue.service.ts` structure

```typescript
import { Injectable } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { logger } from '../../common/logger';

export interface PolicyEvaluationJobData {
  orgId: string;
  repo: string;
  prNumber: number;
  sha: string;
  deliveryId: string;       // Links back to webhook delivery row
  webhookDeliveryDbId: string; // DB primary key for status updates
}

@Injectable()
export class PolicyEvaluationQueueService {
  constructor(
    @InjectQueue('policy-evaluations') private readonly evalQueue: Queue,
  ) {}

  async queueEvaluation(params: PolicyEvaluationJobData): Promise<boolean> {
    try {
      // Use a deterministic jobId based on orgId+repo+prNumber+sha to prevent
      // duplicate evaluations when GitHub sends concurrent webhooks for the same PR.
      // BullMQ will reject the second add() with the same jobId, which is the
      // desired behavior — only one evaluation runs per PR+SHA combination.
      const jobId = `eval:${params.orgId}:${params.repo}:${params.prNumber}:${params.sha}`;
      await this.evalQueue.add('evaluate', params, {
        jobId,
        attempts: 3,
        backoff: { type: 'exponential', delay: 2000 },
        removeOnComplete: { count: 500 },
        removeOnFail: { count: 1000 },
      });
      return true;
    } catch (error) {
      logger.warn(
        { error: String(error), orgId: params.orgId, repo: params.repo },
        'Failed to queue policy evaluation',
      );
      return false;
    }
  }
}
```

#### 2. Create PolicyEvaluationProcessor
**File**: `apps/api/src/modules/policies/policy-evaluation.processor.ts` (new file)
**Pattern**: Copy `email.processor.ts` structure with enforcement-specific logic

```typescript
import { Processor, WorkerHost } from '@nestjs/bullmq';
import { InjectQueue } from '@nestjs/bullmq';
import { Job, Queue } from 'bullmq';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { EnforcementService } from './enforcement.service';
import { PolicyWebhookService } from './policy-webhook.service';
import { logger } from '../../common/logger';
import type { PolicyEvaluationJobData } from './policy-evaluation-queue.service';
import type { EvaluationAttempt } from '@tinyops/shared';

const log = logger.child({ service: 'PolicyEvaluationProcessor' });

@Processor('policy-evaluations', { concurrency: 5 })
export class PolicyEvaluationProcessor extends WorkerHost {
  constructor(
    private readonly enforcementService: EnforcementService,
    private readonly webhookService: PolicyWebhookService,
    private readonly eventEmitter: EventEmitter2,
    @InjectQueue('notification-triggers') private readonly triggerQueue: Queue,
  ) {
    super();
  }

  async process(job: Job<PolicyEvaluationJobData>): Promise<void> {
    const { orgId, repo, prNumber, sha, webhookDeliveryDbId } = job.data;
    const attemptNumber = job.attemptsMade + 1;
    const maxAttempts = job.opts.attempts ?? 3;
    const attemptStart = new Date();

    log.info(
      { orgId, repo, prNumber, sha: sha.slice(0, 7), attempt: attemptNumber, maxAttempts },
      'Processing policy evaluation job',
    );

    // Update delivery status to evaluating/retrying (via webhookService — single DB access path)
    const evalStatus = attemptNumber === 1 ? 'evaluating' : 'retrying';
    await this.webhookService.updateDeliveryEvalStatus(webhookDeliveryDbId, {
      evalStatus,
      evalAttempts: attemptNumber,
      evalMaxAttempts: maxAttempts,
    });

    try {
      const results = await this.enforcementService.evaluatePoliciesForPR(orgId, repo, prNumber, sha);

      // CRITICAL: evaluatePoliciesForPR uses Promise.allSettled internally and
      // NEVER throws. Per-policy errors are caught at enforcement.service.ts:221-244
      // and fail-open (posting 'success' status). If ALL policies error out, the
      // function returns an empty results[] array — not an exception.
      //
      // We must detect this "silent total failure" and treat it as a retryable error.
      // Without this check, the processor would mark the delivery as 'evaluated'
      // when zero policies were actually evaluated — the root bug persists.
      const matchingPolicies = await this.enforcementService.getMatchingPolicyCount(orgId, repo);
      if (results.length === 0 && matchingPolicies > 0) {
        throw new Error(
          `All ${matchingPolicies} policy evaluations failed (returned 0 results). ` +
          `This indicates a systemic failure (GitHub API down, auth issue, etc).`
        );
      }

      // Record successful attempt in retry history
      const attemptRecord: EvaluationAttempt = {
        attempt: attemptNumber,
        startedAt: attemptStart.toISOString(),
        completedAt: new Date().toISOString(),
        durationMs: Date.now() - attemptStart.getTime(),
        status: 'success',
        error: null,
        backoffMs: null,
      };

      await this.webhookService.updateDeliveryEvalStatus(webhookDeliveryDbId, {
        evalStatus: 'evaluated',
        evalAttempts: attemptNumber,
        evalMaxAttempts: maxAttempts,
        evalCompletedAt: new Date(),
        evalLastError: null,
        commitStatusPosted: 'posted',
      }, attemptRecord);

      log.info(
        { orgId, repo, prNumber, resultCount: results.length, attempt: attemptNumber },
        'Policy evaluation completed',
      );
    } catch (error) {
      const err = error as Error;
      const isLastAttempt = attemptNumber >= maxAttempts;
      const nextBackoff = isLastAttempt ? null : Math.pow(2, attemptNumber) * 2000;

      // Record failed attempt
      const attemptRecord: EvaluationAttempt = {
        attempt: attemptNumber,
        startedAt: attemptStart.toISOString(),
        completedAt: new Date().toISOString(),
        durationMs: Date.now() - attemptStart.getTime(),
        status: 'failed',
        error: err.message,
        backoffMs: nextBackoff,
      };

      if (isLastAttempt) {
        // All retries exhausted
        await this.handleRetriesExhausted(job.data, err, attemptRecord);
      } else {
        // Update status for retry (via webhookService)
        await this.webhookService.updateDeliveryEvalStatus(webhookDeliveryDbId, {
          evalStatus: 'retrying',
          evalAttempts: attemptNumber,
          evalMaxAttempts: maxAttempts,
          evalLastError: err.message,
          evalNextRetryAt: nextBackoff ? new Date(Date.now() + nextBackoff) : null,
        }, attemptRecord);
      }

      log.warn(
        { orgId, repo, prNumber, error: err.message, attempt: attemptNumber, isLastAttempt },
        'Policy evaluation attempt failed',
      );

      throw error; // Re-throw to trigger BullMQ retry
    }
  }

  private async handleRetriesExhausted(
    data: PolicyEvaluationJobData,
    error: Error,
    lastAttempt: EvaluationAttempt,
  ): Promise<void> {
    const { orgId, repo, prNumber, sha, webhookDeliveryDbId } = data;

    // 1. Update delivery status to evaluation_failed (via webhookService)
    await this.webhookService.updateDeliveryEvalStatus(webhookDeliveryDbId, {
      evalStatus: 'evaluation_failed',
      evalCompletedAt: new Date(),
      evalLastError: error.message,
      commitStatusPosted: 'error',
    }, lastAttempt);

    // 2. Post error commit status on GitHub for each matching policy
    //    (respects org alert config — commitStatusOnFailure defaults to true)
    const alertConfig = await this.webhookService.getAlertConfig(orgId);
    if (alertConfig.commitStatusOnFailure) {
      await this.enforcementService.postEvaluationFailedStatuses(orgId, repo, sha);
    }

    // 3. Queue notification directly via notification-triggers queue
    //    (single notification path — no system.degraded to avoid duplicate alerts)
    //    Uses `integration_issues` category (not `policy_violations`) so
    //    admins who suppress per-PR violation noise still see infrastructure failures.
    //    Suppression: per-PR key + org-level key to batch during outages.
    await this.triggerQueue.add('policy-eval-failed', {
      type: 'policy_evaluation_failed',
      orgId,
      repo,
      prNumber,
      sha,
      errorMessage: error.message,
      retryAttempts: 3,
    }, {
      attempts: 1,
      removeOnComplete: { count: 10 },
      removeOnFail: { count: 10 },
    }).catch((err) => {
      log.warn({ err }, 'Failed to queue evaluation failure notification');
    });

    log.error(
      { orgId, repo, prNumber, sha: sha.slice(0, 7), error: error.message },
      'Policy evaluation retries exhausted — PR may merge without enforcement',
    );
  }
}
// Note: All DB updates go through webhookService.updateDeliveryEvalStatus()
// (single data access path — no direct getDb() calls in the processor).
```
```

#### 3. Update Webhook Controller
**File**: `apps/api/src/modules/policies/policy-webhook.controller.ts`
**Changes**: Replace fire-and-forget with queue, update delivery logging to capture DB ID

Replace lines 285-310:

```typescript
// Log delivery and capture the DB row ID (returns null on DB failure)
const deliveryRow = await this.webhookService.logDelivery({
  orgId,
  status: 'accepted',
  statusCode: 200,
  event,
  action,
  repo,
  prNumber,
  deliveryId,
  signatureValid,
  requestBodySize: bodySize,
  sourceIp,
  evalStatus: 'pending',
  evalMaxAttempts: 3,
});

// Guard: if delivery logging failed, continue without eval tracking
// (preserves existing behavior — the webhook response is not blocked)
if (!deliveryRow) {
  log.warn({ orgId, repo, prNumber }, 'Delivery log failed — evaluation will proceed without tracking');
}

// IMPORTANT: Post pending statuses BEFORE queuing evaluation, not after.
// This preserves the current instant visual feedback on GitHub PRs (~100ms).
// Without this, there's a latency gap between webhook receipt and pending status
// where GitHub shows "no check" instead of "pending check".
if (action === 'synchronize') {
  this.postPendingStatuses(orgId, repo, sha)
    .catch((error) => log.warn({ error: String(error), orgId, repo, sha }, 'Failed to post pending statuses'));
}

// Queue evaluation instead of fire-and-forget
const queued = await this.evalQueueService.queueEvaluation({
  orgId,
  repo,
  prNumber,
  sha,
  deliveryId: deliveryId ?? '',
  webhookDeliveryDbId: deliveryRow?.id ?? '',
});

if (!queued) {
  // Queue failed — update delivery status and throw 503 so GitHub retries the webhook
  if (deliveryRow) {
    await this.webhookService.updateDeliveryEvalStatus(deliveryRow.id, { evalStatus: 'queue_failed' });
  }
  log.error({ orgId, repo, prNumber }, 'Failed to queue policy evaluation - Redis may be unavailable');
  throw new ServiceUnavailableException('Evaluation queue unavailable');
  // Note: Import ServiceUnavailableException from @nestjs/common.
  // This returns HTTP 503, which tells GitHub to retry the webhook delivery.
}

return { ok: true, processed: true };
```

#### 4. Update PolicyWebhookService.logDelivery to Return Row
**File**: `apps/api/src/modules/policies/policy-webhook.service.ts`
**Changes**: Return the inserted row from `logDelivery`, add `updateDeliveryEvalStatus` method

The `logDelivery` method currently returns `void` and swallows errors. Change it to return the inserted row or `null` on failure:

```typescript
async logDelivery(delivery: DeliveryInput): Promise<{ id: string } | null> {
  try {
    const db = getDb();
    const [row] = await db.insert(policyWebhookDeliveries)
      .values({ /* ...delivery fields including new eval fields... */ })
      .returning({ id: policyWebhookDeliveries.id });
    return row;
  } catch (error) {
    logger.warn({ error: String(error) }, 'Failed to log webhook delivery');
    return null;  // Caller must handle null — see controller guard
  }
}

// Centralized eval status update — used by both controller and processor
// (single DB access path to avoid data inconsistency)
async updateDeliveryEvalStatus(
  deliveryId: string,
  fields: Partial<{
    evalStatus: string;
    evalAttempts: number;
    evalMaxAttempts: number;
    evalLastError: string | null;
    evalCompletedAt: Date;
    evalNextRetryAt: Date | null;
    commitStatusPosted: string | null;
  }>,
  attemptRecord?: EvaluationAttempt,
): Promise<void> {
  if (!deliveryId) return;  // Guard: empty ID means delivery logging failed
  try {
    const db = getDb();
    const updateData: Record<string, unknown> = { ...fields };
    if (attemptRecord) {
      // Atomic JSONB append using a single UPDATE expression.
      // This is safe for concurrent updates because PostgreSQL's UPDATE is row-locked:
      // the COALESCE reads the current value at UPDATE time (not at SELECT time),
      // so concurrent appends are serialized by the row-level lock automatically.
      // No explicit FOR UPDATE needed since we're doing UPDATE (not SELECT-then-UPDATE).
      updateData.evalRetryHistory = sql`
        COALESCE(${policyWebhookDeliveries.evalRetryHistory}, '[]'::jsonb) || ${JSON.stringify(attemptRecord)}::jsonb
      `;
    }
    await db.update(policyWebhookDeliveries)
      .set(updateData)
      .where(eq(policyWebhookDeliveries.id, deliveryId));
  } catch (err) {
    logger.warn({ err, deliveryId }, 'Failed to update delivery eval status');
  }
}

// Alert config accessor (used by processor to check commitStatusOnFailure)
async getAlertConfig(orgId: string): Promise<{
  failureThreshold: number;
  commitStatusOnFailure: boolean;
  escalationThreshold: number;
}> {
  const db = getDb();
  const [row] = await db.select({ config: organizations.policyAlertConfig })
    .from(organizations).where(eq(organizations.id, orgId)).limit(1);
  return row?.config ?? { failureThreshold: 3, commitStatusOnFailure: true, escalationThreshold: 5 };
}
```

**Note**: `updateDeliveryEvalStatus` requires `import { sql } from 'drizzle-orm'` in the service file.

#### 5. Update Policies Module
**File**: `apps/api/src/modules/policies/policies.module.ts`
**Changes**: Register BullMQ queue, add new providers

```typescript
import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
// ... existing imports ...
import { PolicyEvaluationQueueService } from './policy-evaluation-queue.service';
import { PolicyEvaluationProcessor } from './policy-evaluation.processor';

@Module({
  imports: [
    IntegrationsModule,
    EngineModule,
    // Register both queues directly in PoliciesModule (not importing NotificationsModule
    // to avoid circular dependency risk — the event-based pattern was designed for this).
    BullModule.registerQueue(
      { name: 'policy-evaluations' },
      { name: 'notification-triggers' },  // for processor to queue failure notifications
    ),
  ],
  controllers: [PoliciesController, PolicyWebhookController, PolicyWebhookSettingsController, ViolationsController, OverridesController],
  providers: [
    PoliciesService,
    EnforcementService,
    OverridesService,
    PolicyWebhookService,
    PolicyEvaluationQueueService,
    PolicyEvaluationProcessor,
  ],
  exports: [PoliciesService, EnforcementService, OverridesService, PolicyWebhookService, PolicyEvaluationQueueService],
})
export class PoliciesModule {}
```

#### 6. Inject Queue Service into Controller
**File**: `apps/api/src/modules/policies/policy-webhook.controller.ts`
**Changes**: Add `PolicyEvaluationQueueService` to constructor injection

```typescript
// Preserve existing injections (including IntegrationsService used by postPendingStatuses)
constructor(
  private readonly webhookService: PolicyWebhookService,
  private readonly enforcementService: EnforcementService,
  private readonly policiesService: PoliciesService,
  private readonly integrationsService: IntegrationsService,  // existing
  private readonly evalQueueService: PolicyEvaluationQueueService,  // new
) {}
```

### Tests (write alongside implementation -- TDD)

#### Unit Tests
- `PolicyEvaluationQueueService`:
  - Returns `true` when job is queued successfully
  - Returns `false` when queue.add throws (Redis down)
  - Job options include `attempts: 3`, `backoff: exponential`
- `PolicyEvaluationProcessor`:
  - Calls `evaluatePoliciesForPR` with correct params
  - Updates delivery status to `evaluating` on attempt 1
  - Updates delivery status to `retrying` on attempt 2+
  - Updates delivery status to `evaluated` on success
  - On final failure: updates to `evaluation_failed`, emits `system.degraded`, posts error statuses
  - Throws error on transient failure (to trigger retry)
  - Records attempt in retry history JSONB

#### Integration Tests
- Webhook controller: POST valid webhook -> job appears in queue -> returns `{ ok: true }`
- Webhook controller: POST when Redis is down -> returns `{ ok: false, error: 'Evaluation queue unavailable' }`
- Full flow: webhook -> queue -> processor -> delivery status updated to `evaluated`

### Success Criteria

#### Automated Verification
- [x] `pnpm build` compiles with no errors
- [x] `pnpm lint` passes
- [ ] Unit tests pass for queue service and processor
- [ ] Integration test: POST to webhook endpoint queues a job

#### Manual Verification
- [ ] Send test webhook via `POST /api/webhooks/github/:orgId` — verify delivery logged with `evalStatus: 'pending'`
- [ ] Verify BullMQ job appears in Redis (`bull:policy-evaluations:*`)
- [ ] Verify evaluation runs and delivery updates to `evalStatus: 'evaluated'`
- [ ] Kill GitHub API mid-evaluation — verify retry happens and delivery shows `retrying`

---

## Phase 3: GitHub Commit Status on Evaluation Failure

### Overview
When all retry attempts are exhausted, post a `state: 'error'` commit status on GitHub so PR authors see that evaluation failed. Add a new method to EnforcementService distinct from `postFailOpenStatus`.

### Implementation

#### 1. Add `postEvaluationFailedStatuses` to EnforcementService
**File**: `apps/api/src/modules/policies/enforcement.service.ts`
**Changes**: New public method that posts error status for each matching policy

```typescript
// Add a lightweight helper for the processor to check if policies matched
// (without re-running evaluation). This is needed because evaluatePoliciesForPR
// uses Promise.allSettled and never throws — the processor must detect
// "all policies matched but all errored" by comparing results.length to policy count.
async getMatchingPolicyCount(orgId: string, repo: string): Promise<number> {
  const policies = await this.policiesService.findByOrgAndRepo(orgId, repo);
  return policies.length;
}

// Also update the existing postFailOpenStatus description (enforcement.service.ts:592)
// from: 'Skipped — passed to keep your PR unblocked (policy has errors, contact your TinyOps admin)'
// to:   'Skipped — passed to keep your PR unblocked (policy has errors). Click Details for info.'
// This makes the message actionable for solo admins who ARE the admin.

async postEvaluationFailedStatuses(orgId: string, repo: string, sha: string): Promise<void> {
  const matchingPolicies = await this.policiesService.findByOrgAndRepo(orgId, repo);
  for (const policy of matchingPolicies) {
    await this.postCommitStatus(orgId, repo, sha, {
      state: 'error',
      context: `TinyOps/${policy.slug}`,
      description: 'Policy check failed after 3 retries. Click Details for next steps.',
      target_url: `${this.frontendUrl}/policies/${policy.id}`,
    }).catch((err) => {
      log.warn({ err, policySlug: policy.slug }, 'Failed to post evaluation-failed commit status');
    });
  }
}
```

#### 2. Update Commit Status Description During Retry
**File**: `apps/api/src/modules/policies/policy-evaluation.processor.ts`
**Changes**: When retrying, post a `pending` status with retry count in description

In the processor's `process` method, before calling `evaluatePoliciesForPR`, post a pending status if this is a retry:

```typescript
if (attemptNumber > 1) {
  await this.enforcementService.postRetryPendingStatuses(
    orgId, repo, sha, attemptNumber, maxAttempts,
  );
}
```

#### 3. Add `postRetryPendingStatuses` to EnforcementService
**File**: `apps/api/src/modules/policies/enforcement.service.ts`

```typescript
async postRetryPendingStatuses(
  orgId: string, repo: string, sha: string,
  attempt: number, maxAttempts: number,
): Promise<void> {
  const matchingPolicies = await this.policiesService.findByOrgAndRepo(orgId, repo);
  for (const policy of matchingPolicies) {
    await this.postCommitStatus(orgId, repo, sha, {
      state: 'pending',
      context: `TinyOps/${policy.slug}`,
      description: `Evaluating (retry ${attempt}/${maxAttempts})...`,
      target_url: `${this.frontendUrl}/policies/${policy.id}`,
    }).catch(() => {});
  }
}
```

### Tests (write alongside implementation -- TDD)

#### Unit Tests
- `postEvaluationFailedStatuses`: Posts `state: 'error'` for each matching policy
- `postRetryPendingStatuses`: Posts `state: 'pending'` with correct retry count in description
- Error in one status post doesn't prevent others (catch per policy)

#### Integration Tests
- Full retry exhaustion flow: verify GitHub API receives `state: 'error'` commit status
- Retry attempt: verify GitHub API receives `state: 'pending'` with "retry 2/3" description

### Success Criteria

#### Automated Verification
- [ ] Unit tests pass for new enforcement methods
- [x] TypeScript compilation passes

#### Manual Verification
- [ ] Trigger an evaluation failure on a real PR — verify `error` status appears on GitHub PR
- [ ] Verify PR shows: "TinyOps/policy-slug — Policy evaluation failed after 3 retries — contact your TinyOps admin"
- [ ] Verify retry attempt shows "Evaluating (retry 2/3)..." as pending status

---

## Phase 4: Admin Notification Wiring

### Overview
Wire evaluation failures into the existing notification system so admins get alerted. Use a single notification path via the `notification-triggers` queue (the processor queues directly — no `system.degraded` event, to avoid duplicate notifications). Add a dedicated email template. Route through the `integration_issues` category (infrastructure failure, not per-PR violation) so admins who suppress `policy_violations` noise still see the alert.

### Implementation

#### 1. SystemAlertListener — No Changes Needed
The processor queues notifications directly to the `notification-triggers` queue. We do NOT emit `system.degraded` events for evaluation failures — this avoids duplicate notifications (the system.degraded path would create a second notification via `system_alerts` category with a different suppression key).

#### 2. Add Evaluation Failure Notification Trigger Type
**File**: `apps/api/src/modules/notifications/notification-trigger.processor.ts`
**Changes**: Add `policy_evaluation_failed` case to the switch statement

```typescript
interface PolicyEvaluationFailedTrigger {
  type: 'policy_evaluation_failed';
  orgId: string;
  repo: string;
  prNumber: number;
  sha: string;
  errorMessage: string;
  retryAttempts: number;
}

type TriggerData = RuleFailureTrigger | SystemAlertTrigger | PolicyEvaluationFailedTrigger;
```

Add case:
```typescript
case 'policy_evaluation_failed':
  await this.handlePolicyEvaluationFailure(data as PolicyEvaluationFailedTrigger);
  break;
```

Add handler:
```typescript
private async handlePolicyEvaluationFailure(data: PolicyEvaluationFailedTrigger): Promise<void> {
  const frontendUrl = process.env.FRONTEND_URL ?? 'https://tinyops.cc';

  await this.notificationsService.notify({
    orgId: data.orgId,
    // Use integration_issues (not policy_violations) — this is an infrastructure failure,
    // not a per-PR policy violation. Admins who suppress policy_violations noise
    // still need to see "your system is broken" alerts.
    category: 'integration_issues',
    title: `Policy check failed: ${data.repo}#${data.prNumber}`,
    body: `Policy check failed after ${data.retryAttempts} retries. Error: ${data.errorMessage.slice(0, 200)}. This PR may merge without enforcement.`,
    // Deep-link to webhook activity with eval-failed filter pre-applied
    actionUrl: `${frontendUrl}/settings?tab=webhooks&filter=evaluation_failed`,
    resourceType: 'policy_evaluation',
    resourceId: `${data.repo}#${data.prNumber}`,
    severity: 'danger',
    recipients: await this.recipientResolver.resolve(data.orgId, 'integration_issues'),
    emailTemplateId: 'policy-evaluation-failed',
    emailSubject: `Policy check failed: ${data.repo}#${data.prNumber}`,
    emailData: {
      repo: data.repo,
      prNumber: data.prNumber,
      sha: data.sha.slice(0, 7),
      errorMessage: data.errorMessage,
      retryAttempts: data.retryAttempts,
      appUrl: frontendUrl,
    },
    // Two suppression keys: per-PR (1h) and org-level (15min) to batch during outages
    suppressionKey: `eval-failure:${data.orgId}:${data.repo}:${data.prNumber}`,
    suppressionWindowMs: 3_600_000,
  });
}
```

**Org-level batching during outages**: If 10+ evaluation failures fire within 15 minutes for the same org, the per-PR suppression keys are different so each fires. To prevent inbox flooding, add an org-level suppression check before notifying:

```typescript
// In handlePolicyEvaluationFailure, before notificationsService.notify:
const orgSuppressionKey = `eval-failure-org:${data.orgId}`;
const suppressed = await this.notificationsService.isSuppressed(orgSuppressionKey, 900_000); // 15min
if (suppressed) {
  logger.info({ orgId: data.orgId }, 'Org-level eval failure suppressed - batching');
  return;
}
// Set the org-level suppression key AFTER sending the first notification
// so subsequent failures within the 15-min window are batched, not duplicated.
// (Place this call after the notificationsService.notify() below)
// await this.notificationsService.setSuppression(orgSuppressionKey, 900_000);
```

#### 3. Create Email Template
**File**: `packages/email/src/templates/policy-evaluation-failed.tsx` (new file)
**Pattern**: Copy `policy-violation.tsx` structure

Template shows:
- Severity: danger banner
- Repo and PR number
- Error message
- Retry attempt count
- "This PR may merge without policy enforcement" warning
- CTA button linking to policies page

#### 4. Notification Queue Wiring (already done in Phase 2)
The processor's `handleRetriesExhausted` already queues `policy_evaluation_failed` to the `notification-triggers` queue (see Phase 2 processor code). The queue injection (`@InjectQueue('notification-triggers')`) and `BullModule.registerQueue({ name: 'notification-triggers' })` are already specified in the Phase 2 module setup. No additional wiring needed here.

### Tests (write alongside implementation -- TDD)

#### Unit Tests
- `SystemAlertListener`: `policy-evaluation-failed` type produces `danger` severity and correct title
- `NotificationTriggerProcessor`: `policy_evaluation_failed` type routes to handler, creates notification with correct category/severity
- Email template: Renders without errors with all props

#### Integration Tests
- Emit `system.degraded` event with `type: 'policy-evaluation-failed'` — verify notification created for org admins
- Verify email is queued with `policy-evaluation-failed` template

### Success Criteria

#### Automated Verification
- [ ] All unit tests pass
- [ ] Email template renders (test with email preview)
- [ ] TypeScript compilation passes

#### Manual Verification
- [ ] Trigger evaluation failure — verify in-app notification appears for org admin
- [ ] Verify notification has `severity: danger` and correct title/body
- [ ] Verify email is sent (or queued for digest) with correct template

---

## Phase 5: Re-Evaluate Open PRs Endpoint

### Overview
Add an API endpoint and enforcement service method to manually re-trigger evaluation for a specific PR or all open PRs affected by a policy. This completes the admin recovery journey.

### Implementation

#### 1. Add Re-Evaluate Endpoint
**File**: `apps/api/src/modules/policies/policy-webhook-settings.controller.ts`
**Changes**: Add `POST /api/policy-webhooks/re-evaluate` endpoint

```typescript
// Inject PolicyEvaluationQueueService into PolicyWebhookSettingsController's constructor:
// constructor(
//   private readonly webhookService: PolicyWebhookService,
//   private readonly evalQueueService: PolicyEvaluationQueueService,  // add this
// ) {}
//
// Class-level guards already apply (JwtGuard, RoleFreshnessGuard, OrgGuard, RolesGuard)
// so per-method @UseGuards is not needed — just @Roles.
@Post('re-evaluate')
@Roles('owner', 'admin')
async reEvaluate(
  @Req() req: AuthenticatedRequest,
  @Body() body: { repo?: string; prNumber?: number },
) {
  const orgId = req.user.orgId;  // matches existing pattern (not req.org.id)
  // If repo+prNumber provided, re-evaluate that specific PR
  // Otherwise, re-evaluate all recently-failed evaluations
  const count = await this.evalQueueService.queueReEvaluation(orgId, body.repo, body.prNumber);
  return { ok: true, queued: count };
}
```

#### 2. Add `queueReEvaluation` to Queue Service
**File**: `apps/api/src/modules/policies/policy-evaluation-queue.service.ts`
**Changes**: Add method to find failed evaluations and re-queue them

```typescript
// Note: This method requires adding these imports to the queue service file:
// import { getDb, policyWebhookDeliveries } from '@tinyops/db';
// import { eq, and } from 'drizzle-orm';
async queueReEvaluation(orgId: string, repo?: string, prNumber?: number): Promise<number> {
  const db = getDb();
  // Find recent deliveries with evalStatus = 'evaluation_failed'
  // For each, queue a new evaluation job
  // Return count of queued jobs
}
```

#### 3. Add Frontend API Client Method
**File**: `apps/web/src/lib/api-client.ts`
**Changes**: Add `reEvaluatePolicies` method

```typescript
reEvaluatePolicies: (repo?: string, prNumber?: number) =>
  request<{ ok: boolean; queued: number }>(
    '/api/policy-webhooks/re-evaluate',
    { method: 'POST', body: JSON.stringify({ repo, prNumber }) },
  ),
```

### Tests (write alongside implementation -- TDD)

#### Unit Tests
- `queueReEvaluation`: Finds failed deliveries and queues jobs for each
- `queueReEvaluation`: Returns 0 when no failed evaluations exist
- `queueReEvaluation`: Filters by repo/prNumber when provided

#### Integration Tests
- POST `/api/policy-webhooks/re-evaluate` with admin role — returns queued count
- POST with member role — returns 403
- POST with specific repo+prNumber — queues only that evaluation

### Success Criteria

#### Automated Verification
- [ ] Unit tests pass
- [ ] Endpoint requires `owner` or `admin` role
- [ ] TypeScript compilation passes

#### Manual Verification
- [ ] Trigger evaluation failure, then call re-evaluate — verify new job appears in queue
- [ ] Verify re-evaluated PR gets updated commit status

---

## Phase 6: Webhook Delivery Stats & Enforcement Gap API

### Overview
Extend the delivery stats endpoint to include evaluation success rate, failed count, and an enforcement gap report (PRs that merged during evaluation outages).

### Implementation

#### 1. Update `getDeliveryStats` in PolicyWebhookService
**File**: `apps/api/src/modules/policies/policy-webhook.service.ts`
**Changes**: Add eval metrics to stats query

```typescript
// In getDeliveryStats, add:
const evalStats = await db
  .select({
    evalTotal: sql<number>`count(*) filter (where ${policyWebhookDeliveries.evalStatus} is not null)`,
    evalSucceeded: sql<number>`count(*) filter (where ${policyWebhookDeliveries.evalStatus} = 'evaluated')`,
    evalFailed: sql<number>`count(*) filter (where ${policyWebhookDeliveries.evalStatus} = 'evaluation_failed')`,
  })
  .from(policyWebhookDeliveries)
  .where(/* orgId + date range */);
```

#### 2. Add Enforcement Gap Endpoint
**File**: `apps/api/src/modules/policies/policy-webhook-settings.controller.ts`
**Changes**: Add `GET /api/policy-webhooks/enforcement-gaps` endpoint

```typescript
// Class-level guards apply — just @Roles needed
@Get('enforcement-gaps')
@Roles('owner', 'admin')
async getEnforcementGaps(@Req() req: AuthenticatedRequest) {
  const orgId = req.user.orgId;
  // Query deliveries where evalStatus = 'evaluation_failed'
  // Cross-reference with repos to show which PRs were affected
  // Return: { gaps: Array<{ repo, prNumber, failedAt, retryAttempts, lastError }> }
}
```

#### 3. Add Shared Types
**File**: `packages/shared/src/types/policy-webhook.ts`

```typescript
export interface EnforcementGap {
  deliveryId: string;
  repo: string;
  prNumber: number;
  failedAt: string;
  retryAttempts: number;
  lastError: string;
  evalStatus: string;
}
```

#### 4. Add Frontend API Client Methods
**File**: `apps/web/src/lib/api-client.ts`

```typescript
getEnforcementGaps: () =>
  request<{ gaps: EnforcementGap[] }>('/api/policy-webhooks/enforcement-gaps'),
```

### Tests (write alongside implementation -- TDD)

#### Unit Tests
- `getDeliveryStats`: Returns correct eval success rate and failed count
- Enforcement gaps query: Returns failed deliveries with correct fields

#### Integration Tests
- GET `/api/policy-webhooks/deliveries/stats` includes `evalSuccessRate` and `evalFailedCount`
- GET `/api/policy-webhooks/enforcement-gaps` returns only `evaluation_failed` deliveries

### Success Criteria

#### Automated Verification
- [ ] Unit tests pass
- [ ] API returns correct stats shape
- [ ] TypeScript compilation passes

#### Manual Verification
- [ ] Stats endpoint shows non-zero `evalFailedCount` after triggering failure
- [ ] Enforcement gaps endpoint shows affected PRs

---

## Phase 7: Webhook Activity Log UI Enhancement

### Overview
Enhance the webhook delivery log with two-phase status indicators, retry timeline stepper, evaluation status filter, and an "Eval Health" KPI card.

### Implementation

#### 1. Extend Status Config Map
**File**: `apps/web/src/components/settings/policy-webhook-activity.tsx`
**Changes**: Add new eval status colors and labels to `statusConfig`

Add evaluation status display:
```typescript
const EVAL_STATUS_CONFIG: Record<string, { label: string; variant: BadgeVariant; animate?: boolean }> = {
  pending: { label: 'Queued', variant: 'default' },
  evaluating: { label: 'Checking', variant: 'accent', animate: true },
  retrying: { label: 'Retrying', variant: 'warning', animate: true },
  evaluated: { label: 'Checked', variant: 'success' },
  evaluation_failed: { label: 'Check Failed', variant: 'danger' },
  queue_failed: { label: 'Queue Failed', variant: 'danger' },
};
```

#### 2. Add Two-Phase Status Indicator
**File**: `apps/web/src/components/settings/policy-webhook-activity.tsx`
**Changes**: Replace single status dot with two-segment indicator

```tsx
// Receipt dot (green if accepted) → Check dot (colored by evalStatus)
// Accessible: aria-label for screen readers, Tooltip component for sighted users
// (using the existing Tooltip component from shadcn/ui, not just browser-native title)
<Tooltip content={`Receipt: ${delivery.status} · Check: ${EVAL_STATUS_CONFIG[delivery.evalStatus ?? '']?.label ?? 'n/a'}`}>
<div
  className="flex items-center gap-1 cursor-help"
  aria-label={`Receipt: ${delivery.status}, Check: ${delivery.evalStatus ?? 'n/a'}`}
>
  <div className={cn('h-2 w-2 rounded-full', receiptColor)} />
  <div className="h-px w-2 bg-edge" />
  {delivery.evalStatus ? (
    // Use CSS animation (motion-safe:animate-pulse) matching StatusPulse pattern
    // instead of Framer Motion keyframes — more performant, respects prefers-reduced-motion
    <div className={cn(
      'h-2 w-2 rounded-full',
      evalColor,
      isActive && 'motion-safe:animate-pulse',
    )} />
  ) : (
    <div className="h-2 w-2 rounded-full bg-surface-tertiary" />
  )}
</div>
</Tooltip>
```

The `Tooltip` component ensures sighted users see an explanatory popup on hover with both phase labels, not just a browser-native `title` attribute. The `cursor-help` class signals interactivity. **Note**: The `Tooltip` renders as `<span className="relative group/tooltip inline-flex">` -- ensure the inner indicator `div` uses `inline-flex items-center` to avoid flex nesting layout issues.

#### 3. Add Retry Timeline Stepper to Expanded Row
**File**: `apps/web/src/components/settings/policy-webhook-activity.tsx`
**Changes**: New section in expanded row showing attempt history

```tsx
{delivery.evalRetryHistory && delivery.evalRetryHistory.length > 0 && (
  <div className="mt-3 pt-3 border-t border-edge/50">
    <p className="text-caption text-content-tertiary mb-2">Check Timeline</p>
    {/* Responsive: horizontal on desktop, vertical on mobile */}
    <div className="flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-0" role="list" aria-label="Check attempt timeline">
      {delivery.evalRetryHistory.map((attempt, i) => (
        <div key={i} className="flex sm:flex-row flex-row items-center gap-2 sm:gap-0" role="listitem">
          <div className="flex flex-col items-center">
            <div className={cn(
              'h-6 w-6 rounded-full flex items-center justify-center',
              attempt.status === 'failed' ? 'bg-danger/10 text-danger' : 'bg-success/10 text-success',
            )}>
              {attempt.status === 'failed' ? <X className="h-3 w-3" /> : <Check className="h-3 w-3" />}
            </div>
            <span className="text-2xs text-content-tertiary mt-1">
              {attempt.durationMs ? `${attempt.durationMs}ms` : '...'}
            </span>
          </div>
          {/* Mobile: show text inline. Desktop: show connecting line */}
          <span className="text-2xs text-content-tertiary sm:hidden">
            Attempt {attempt.attempt}: {attempt.status}{attempt.error ? ` - ${attempt.error}` : ''}
          </span>
          {i < delivery.evalRetryHistory.length - 1 && (
            <div className="hidden sm:block h-px w-8 bg-edge mx-1 relative">
              <span className="absolute -top-4 left-1/2 -translate-x-1/2 text-2xs text-content-tertiary whitespace-nowrap">
                {attempt.backoffMs ? `${(attempt.backoffMs / 1000).toFixed(0)}s` : ''}
              </span>
            </div>
          )}
        </div>
      ))}
    </div>
    {delivery.evalLastError && (
      <div className="mt-2 rounded-lg bg-danger/5 border border-danger/20 px-3 py-2">
        <p className="text-caption text-danger">{delivery.evalLastError}</p>
      </div>
    )}
  </div>
)}
```

#### 4. Add "Eval Failed" to Filter Dropdown
**File**: `apps/web/src/components/settings/policy-webhook-activity.tsx`
**Changes**: Add `evaluation_failed` option to the status filter

```typescript
// Separate receipt-level and check-level filters with visual grouping
const STATUS_FILTERS = [
  { value: 'all', label: 'All' },
  // Receipt status group
  { value: 'accepted', label: 'Accepted', group: 'Receipt' },
  { value: 'rejected', label: 'Rejected', group: 'Receipt' },
  { value: 'rate_limited', label: 'Rate Limited', group: 'Receipt' },
  { value: 'duplicate', label: 'Duplicate', group: 'Receipt' },
  // Check status group (visually separated with an <optgroup> or divider)
  { value: 'evaluation_failed', label: 'Check Failed', group: 'Check' },
];

// Render with <optgroup> for clear visual separation:
// <select>
//   <option value="all">All</option>
//   <optgroup label="Receipt">
//     <option value="accepted">Accepted</option>
//     ...
//   </optgroup>
//   <optgroup label="Check">
//     <option value="evaluation_failed">Check Failed</option>
//   </optgroup>
// </select>
```

**Important**: The "Check Failed" filter MUST be server-side. The current client-side filter (`deliveries.filter(d => d.status === statusFilter)`) only operates on the loaded page (20 items). Eval failures are rare events buried among hundreds of accepted deliveries — client-side filtering would show zero results. Pass `evalStatus` as a query parameter to `getPolicyWebhookDeliveries` and filter in the backend SQL query.

#### 5. Add "Check Health" KPI Card (conditional)
**File**: `apps/web/src/components/settings/policy-webhook-activity.tsx`
**Changes**: Show a 5th KPI card only when there are evaluation failures (avoids breaking the 4-card grid layout during normal operation -- the card conditionally replaces "Avg Time" during incidents). Reuse the existing `KpiCard` component pattern (matching `rounded-xl`, `border-edge`, `bg-surface-secondary/30`, `text-2xs font-medium uppercase tracking-wider` label style). Since `KpiCard` is currently a local function inside `policy-webhook-activity.tsx` (not a shared component), first extract it to `apps/web/src/components/ui/kpi-card.tsx` so both the webhook activity page and the `EvaluationHealthWidget` can import it. Add `valueColor?: string`, `subtitle?: string`, and `tooltip?: string` props during extraction.

```tsx
{/* Conditionally show Check Health when failures exist, replacing Avg Time */}
{stats.evalFailedCount > 0 ? (
  <KpiCard
    label="CHECK HEALTH"
    value={`${stats.evalSuccessRate}%`}
    valueColor={stats.evalSuccessRate >= 99 ? 'text-success' : stats.evalSuccessRate >= 95 ? 'text-warning' : 'text-danger'}
    subtitle={`${stats.evalFailedCount} failed`}
    tooltip="Percentage of deliveries that were successfully checked against your policies. Below 99% means some PRs may not have been checked."
  />
) : (
  <KpiCard label="AVG TIME" value={`${stats.avgResponseMs}ms`} />
)}
```

#### 6. Add REJECT_HELP Entry for Evaluation Failure
**File**: `apps/web/src/components/settings/policy-webhook-activity.tsx`
**Changes**: Add help text entry

```typescript
const REJECT_HELP: Record<string, string> = {
  // ... existing entries ...
  evaluation_failed: 'Policy check failed after 3 retries. This usually means your GitHub integration needs attention. Check your GitHub connection and verify repository permissions.',
  queue_failed: 'Could not queue the policy check. This usually means Redis is temporarily unavailable. The check will be attempted on the next webhook.',
};
```

#### 7. Add Manual Retry Button in Expanded Row
**File**: `apps/web/src/components/settings/policy-webhook-activity.tsx`
**Changes**: Show "Retry" button for `evaluation_failed` deliveries

```tsx
{delivery.evalStatus === 'evaluation_failed' && (
  <Button
    variant="secondary"
    size="sm"
    onClick={() => handleRetry(delivery.repo, delivery.prNumber)}
    disabled={retryState !== 'idle'}
  >
    {retryState === 'retrying' ? <Loader2 className="h-3 w-3 animate-spin mr-1" /> : null}
    {retryState === 'retrying' ? 'Retrying...' : retryState === 'done' ? 'Queued' : 'Re-check'}
  </Button>
)}
```

Full retry interaction cycle:
1. Click "Re-check" -> button shows spinner + "Retrying..."
2. API responds -> `toast.success("Re-check queued. You'll see status updates in a few seconds.")`
3. Button shows "Queued" (green check) for 3 seconds, then returns to "Re-check"
4. Delivery row optimistically updates `evalStatus` to `'pending'` immediately
5. Next poll cycle (10s) picks up the real status from backend

Where `handleRetry` calls `apiClient.reEvaluatePolicies(repo, prNumber)` and uses `useState` for the `retryState: 'idle' | 'retrying' | 'done'` cycle.

### Tests (write alongside implementation -- TDD)

#### Unit Tests
- `EVAL_STATUS_CONFIG`: All eval statuses have valid badge variants
- Filter logic: `evaluation_failed` filter shows only eval-failed deliveries
- Retry timeline renders correctly for 1, 2, 3 attempts

#### Integration Tests
- Component renders delivery with `evalStatus: 'retrying'` and shows animated badge
- Component renders retry timeline with 3 attempts
- Manual retry button calls API and updates UI

### Success Criteria

#### Automated Verification
- [ ] TypeScript compilation passes
- [ ] Component renders without errors with new data shape
- [ ] Lint passes

#### Manual Verification
- [ ] Delivery log shows two-phase status indicator
- [ ] Expanding a retried delivery shows the timeline stepper with attempt details
- [ ] "Eval Failed" filter works correctly
- [ ] "Eval Health" KPI card shows correct percentage
- [ ] Manual Retry button triggers re-evaluation and updates delivery status

---

## Phase 8: Dashboard Integration

### Overview
Surface evaluation health on the main dashboard through ProtectionHeartbeat enhancement, AttentionBanner integration, and a conditional evaluation health widget.

### Implementation

#### 1. Extend ProtectionHeartbeat with Eval Failure Spikes
**File**: `apps/web/src/components/dashboard/protection-heartbeat.tsx`
**Changes**: Add `eval_failure` event type with distinct purple color

```typescript
const TYPE_COLORS = {
  success: 'rgb(var(--emerald-3))',
  warning: 'rgb(var(--amber-3))',
  failure: 'rgb(var(--red-3))',
  eval_failure: 'rgb(var(--purple-3))',  // distinct from policy failure
} as const;
```

Spike height for `eval_failure`: 14px (same as failure — high visibility).

**Important**: The `HeartbeatEvent` type is defined in TWO locations that both need updating:
1. **Shared types**: `packages/shared/src/types/analytics.ts` — extend `HeartbeatResponse.events[].type` union (already specified in Phase 1 shared types section)
2. **Local component type**: `apps/web/src/components/dashboard/protection-heartbeat.tsx` (lines 7-10) — the component defines its own local `HeartbeatEvent` interface with `type: 'success' | 'warning' | 'failure'`. Add `'eval_failure'` to this local union as well.
3. **Backend**: Update the dashboard service that generates heartbeat data to emit `eval_failure` events when evaluation retries exhaust.

#### 2. Extend Dashboard Summary API
**File**: Backend endpoint that provides dashboard summary data
**Changes**: Include `evalFailureCount` in the summary response

```typescript
// In the dashboard summary response:
evalFailureCount: number;  // Count of evaluation failures in the period
evalHealth: number;        // Percentage of successful evaluations
```

#### 3. AttentionBanner Integration
**File**: `apps/web/src/app/(dashboard)/dashboard/page.tsx`
**Changes**: The `AttentionBanner` component only accepts `zones: Zone[]` as props. To include eval failures, either extend its props or add eval failure data as a synthetic Zone entry.

Preferred approach — add eval failures as a synthetic zone before passing to AttentionBanner:

```tsx
// Compose zones array including eval failures as a synthetic Zone entry.
// The Zone interface requires `category: PackCategory` — use a sentinel value
// and extend the PackCategory type to include 'policy_checks', OR extend
// the Zone interface to make `category` optional.
//
// Preferred: extend PackCategory in packages/shared/src/types/packs.ts:
//   export type PackCategory = 'pr_health' | 'cost_guard' | 'deploy_safety' | 'policy_checks';
//
// Then construct the synthetic zone:
const allZones: Zone[] = [
  ...zones,
  ...(summary.evalFailureCount > 0 ? [{
    id: 'eval-failures',
    category: 'policy_checks' as PackCategory,
    label: 'Policy Checks',
    healthStatus: 'critical' as const,
    activated: true,
    ruleCount: 0,
    reason: `${summary.evalFailureCount} check${summary.evalFailureCount > 1 ? 's' : ''} failed`,
  }] : []),
];

<AttentionBanner zones={allZones} />
```

This requires a small `PackCategory` type extension but avoids modifying the `AttentionBanner` component API.

#### 4. Conditional Evaluation Health Widget
**File**: `apps/web/src/components/dashboard/evaluation-health-widget.tsx` (new file)
**Changes**: Widget that only appears when there are evaluation issues

```tsx
interface EvaluationHealthWidgetProps {
  evalHealth: number;
  evalFailures: number;
  evalTotal: number;
  loading?: boolean;
}

export function EvaluationHealthWidget({ evalHealth, evalFailures, evalTotal, loading }: EvaluationHealthWidgetProps) {
  // Guard: hide when no failures, guard null/undefined from API
  if (!loading && (!evalFailures || evalFailures === 0)) return null;

  // Loading skeleton matching widget dimensions
  if (loading) {
    return (
      <div className="col-span-full">
        <div className="rounded-xl border border-edge bg-surface p-4 h-24 animate-pulse bg-surface-secondary/50" />
      </div>
    );
  }

  return (
    // Full-width since this is an incident alert widget — visibility matters
    <div className="col-span-full">
      <WidgetErrorBoundary>
        <div className="rounded-xl border border-edge bg-surface p-4">
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-body-sm font-medium">Check Pipeline</h3>
            <StatusPulse status={evalHealth < 95 ? 'critical' : 'warning'} size="sm" />
          </div>
          <div className="flex items-baseline gap-2">
            <span className="text-heading-lg font-mono tabular-nums">
              {evalTotal - evalFailures}
            </span>
            <span className="text-caption text-content-tertiary">checked</span>
            <span className="text-body-sm text-danger font-mono">{evalFailures} failed</span>
          </div>
          <StatBar stats={[
            { label: 'Success', value: `${evalHealth}%`, variant: evalHealth >= 99 ? 'success' : 'warning' },
            { label: 'Failed', value: String(evalFailures), variant: 'danger' },
          ]} />
          {/* Action link to resolve — avoids dead-end */}
          <div className="mt-3 flex gap-2">
            <Link href="/settings?tab=webhooks&filter=evaluation_failed" className="text-caption text-accent-text hover:underline">
              View failures
            </Link>
          </div>
        </div>
      </WidgetErrorBoundary>
    </div>
  );
}
```

#### 5. Wire Widget into Dashboard Page
**File**: `apps/web/src/app/(dashboard)/dashboard/page.tsx`
**Changes**: Add widget after ProtectionZone cards

```tsx
{summary.evalFailureCount > 0 && (
  <EvaluationHealthWidget
    evalHealth={summary.evalHealth}
    evalFailures={summary.evalFailureCount}
    evalTotal={summary.evalTotal}
  />
)}
```

### Tests (write alongside implementation -- TDD)

#### Unit Tests
- `ProtectionHeartbeat`: Renders purple spike for `eval_failure` events
- `EvaluationHealthWidget`: Returns null when `evalFailures === 0`
- `EvaluationHealthWidget`: Renders with correct metrics when failures exist

#### Integration Tests
- Dashboard page: Widget appears when eval failures > 0
- Dashboard page: Widget hidden when all evaluations succeed

### Success Criteria

#### Automated Verification
- [ ] TypeScript compilation passes
- [ ] Component tests pass
- [ ] Lint passes

#### Manual Verification
- [ ] ProtectionHeartbeat shows purple spikes for evaluation failures
- [ ] AttentionBanner count includes evaluation failures
- [ ] Evaluation health widget appears only when there are issues
- [ ] Widget shows correct metrics and status pulse

---

## Phase 9: Notification Tab Alert Configuration

### Overview
Add a drill-down configuration panel for policy evaluation failure alerting in the existing Notifications tab. Includes threshold configuration, GitHub commit status toggle, and escalation settings.

### Implementation

#### 1. Add Evaluation Alert Config Section
**File**: `apps/web/src/components/settings/notifications-tab.tsx`
**Changes**: Add expandable configuration panel for `policy_violations` category

When the user clicks on the "Policy violations" row, show an inline expansion:

```tsx
<AnimatePresence>
  {expandedCategory === 'policy_violations' && (
    <motion.div
      initial={{ height: 0, opacity: 0 }}
      animate={{ height: 'auto', opacity: 1 }}
      exit={{ height: 0, opacity: 0 }}
      className="overflow-hidden"
    >
      <div className="rounded-lg border border-edge/50 bg-surface-secondary/50 p-4 mt-2 space-y-4">
        {/* Threshold — with contextual helper text */}
        <div>
          <label className="text-caption text-content-secondary">
            Alert after consecutive failures
          </label>
          <select value={threshold} onChange={(e) => saveThreshold(Number(e.target.value))}
            className="mt-1 rounded-md border border-edge bg-surface px-2 py-1 text-body-sm">
            {[1, 2, 3, 5, 10].map(n => <option key={n} value={n}>{n}</option>)}
          </select>
          <p className="text-2xs text-content-tertiary mt-1">
            Higher values suppress isolated failures. Lower values catch problems faster.
          </p>
        </div>

        {/* GitHub Commit Status Toggle — uses same inline toggle pattern as QuietHoursSection */}
        <div className="flex items-center justify-between">
          <div>
            <p className="text-body-sm">Post GitHub status on check failure</p>
            <p className="text-caption text-content-tertiary">
              Shows an error status on PRs when policy checks cannot complete. Prevents merges when branch protection requires this check.
            </p>
          </div>
          {/* Reuse the same inline toggle button pattern from QuietHoursSection */}
          <button
            type="button"
            onClick={toggleCommitStatus}
            className={cn(
              'relative inline-flex h-5 w-9 items-center rounded-full transition-colors',
              commitStatusEnabled ? 'bg-accent' : 'bg-surface-tertiary',
            )}
            aria-label="Toggle GitHub commit status on check failure"
          >
            <span className={cn(
              'inline-block h-3.5 w-3.5 rounded-full bg-white transition-transform',
              commitStatusEnabled ? 'translate-x-4' : 'translate-x-0.5',
            )} />
          </button>
        </div>

        {/* Escalation — with contextual helper text */}
        <div>
          <label className="text-caption text-content-secondary">
            Escalate to all admins after
          </label>
          <select value={escalation} onChange={(e) => saveEscalation(Number(e.target.value))}
            className="mt-1 rounded-md border border-edge bg-surface px-2 py-1 text-body-sm">
            {[3, 5, 10, 20].map(n => <option key={n} value={n}>{n}</option>)}
          </select>
          <p className="text-2xs text-content-tertiary mt-1">
            consecutive failures. All org admins are notified when failures exceed this count, even if they've disabled check alerts.
          </p>
        </div>
      </div>
    </motion.div>
  )}
</AnimatePresence>
```

#### 2. Add Backend Settings Endpoints
**File**: `apps/api/src/modules/policies/policy-webhook-settings.controller.ts`
**Changes**: Add endpoints for saving/loading alert configuration (class-level guards apply)

```typescript
@Get('alert-config')
@Roles('owner', 'admin')
async getAlertConfig(@Req() req: AuthenticatedRequest) {
  return this.webhookService.getAlertConfig(req.user.orgId);
}

@Put('alert-config')
@Roles('owner', 'admin')
async updateAlertConfig(
  @Req() req: AuthenticatedRequest,
  @Body() body: {
    failureThreshold?: number;
    commitStatusOnFailure?: boolean;
    escalationThreshold?: number;
  },
) {
  await this.webhookService.updateAlertConfig(req.user.orgId, body);
  return { ok: true };
}
```

#### 3. Store Alert Config
Already added to `organizations` schema in Phase 1 migration (`policyAlertConfig` JSONB column).

**Defaults** (applied when column is null — see `webhookService.getAlertConfig()`):
```typescript
{ failureThreshold: 3, commitStatusOnFailure: true, escalationThreshold: 5 }
```

**Critical**: `commitStatusOnFailure` defaults to `true` (not `false`). The whole point of this fix is closing the silent gap for PR authors. Admins who want to suppress commit statuses must opt out. This satisfies the key invariant: "There should never be a PR where TinyOps accepted the webhook but posted zero commit statuses."

#### 4. Wire Config into Processor
**File**: `apps/api/src/modules/policies/policy-evaluation.processor.ts`
**Changes**: Read alert config before deciding whether to post commit status or escalate

```typescript
// In handleRetriesExhausted:
const alertConfig = await this.getAlertConfig(orgId);
if (alertConfig.commitStatusOnFailure) {
  await this.enforcementService.postEvaluationFailedStatuses(orgId, repo, sha);
}
```

### Tests (write alongside implementation -- TDD)

#### Unit Tests
- Alert config defaults applied when no config exists
- `commitStatusOnFailure: false` prevents error status posting
- Threshold logic: notification only fires after N consecutive failures

#### Integration Tests
- GET/PUT `/api/policy-webhooks/alert-config` round-trips correctly
- Config changes reflect in processor behavior

### Success Criteria

#### Automated Verification
- [ ] TypeScript compilation passes
- [ ] Unit tests pass
- [ ] Lint passes

#### Manual Verification
- [ ] Notification tab shows expandable config for policy violations
- [ ] Toggle commit status on failure — verify behavior changes
- [ ] Save threshold — verify only fires after N failures

---

## Phase 10: Policy Detail Page Enhancements

### Overview
Add "Re-evaluate" button, differentiate "last success" vs "last attempt" on policy cards, and surface evaluation failure info on the policy detail page.

### Implementation

#### 1. Add Re-Evaluate Button to Policy Detail Header
**File**: `apps/web/src/app/(dashboard)/policies/[id]/page.tsx`
**Changes**: Add button in the sticky header action bar

```tsx
<Button
  variant="secondary"
  size="sm"
  onClick={handleReEvaluate}
  disabled={reEvaluating}
>
  {reEvaluating ? <Loader2 className="h-3 w-3 animate-spin mr-1" /> : <RefreshCw className="h-3 w-3 mr-1" />}
  Re-evaluate
</Button>
```

Where `handleReEvaluate`:
1. Shows confirmation dialog for bulk re-check: "This will re-run policy checks on open PRs and post new commit statuses. Continue?"
2. Calls `apiClient.reEvaluatePolicies()`
3. Shows `toast.success("Re-check queued for N PRs. Status updates will appear shortly.")`
4. Triggers a data refresh (or accelerates polling interval for 30s)
5. On success from the re-check: shows `toast.success("Re-check complete. All policies passed for [repo]#[prNumber]. Commit status updated.")`

#### 2. Differentiate Last Success vs Last Attempt on Policy Cards
**File**: `apps/web/src/app/(dashboard)/policies/[id]/page.tsx` and policy list page
**Changes**: Show "Last success: 3h ago" + inline "3 errors since" when there are recent errors

In the stat cards section:
```tsx
// Replace "Last: 3h ago" with:
<div className="flex items-center gap-2">
  <span className="text-caption text-content-tertiary">
    Last success: {formatRelative(policy.lastSuccessfulEvalAt)}
  </span>
  {policy.recentErrorCount > 0 && (
    <Badge variant="danger" size="sm">{policy.recentErrorCount} errors since</Badge>
  )}
</div>
```

#### 3. Add Backend Support for Last Success Timestamp
**File**: `apps/api/src/modules/policies/policies.service.ts`
**Changes**: Query `policyEvaluations` for the most recent `status: 'evaluated'` + `passed: true` row

```typescript
async getLastSuccessfulEval(policyId: string): Promise<Date | null> {
  const db = getDb();
  const [row] = await db
    .select({ evaluatedAt: policyEvaluations.evaluatedAt })
    .from(policyEvaluations)
    .where(and(
      eq(policyEvaluations.policyId, policyId),
      eq(policyEvaluations.status, 'evaluated'),
    ))
    .orderBy(desc(policyEvaluations.evaluatedAt))
    .limit(1);
  return row?.evaluatedAt ?? null;
}
```

Include this in the policy detail API response.

#### 4. Show Evaluation Failure Banner on Policy Page
**File**: `apps/web/src/app/(dashboard)/policies/[id]/page.tsx`
**Changes**: When recent evaluations have failed, show a warning banner below the header

```tsx
{policy.recentEvalFailures > 0 && !dismissedBanner && (
  <div className="rounded-lg bg-danger/5 border border-danger/20 px-4 py-3 flex items-center justify-between">
    <div className="flex items-center gap-2">
      <AlertCircle className="h-4 w-4 text-danger" />
      <p className="text-body-sm text-danger">
        {policy.recentEvalFailures} check{policy.recentEvalFailures > 1 ? 's' : ''} failed in the last 24 hours.
        Some PRs may have merged without enforcement.
      </p>
    </div>
    <div className="flex items-center gap-2">
      <Button variant="secondary" size="sm" onClick={handleReEvaluate}>
        Re-check
      </Button>
      <button onClick={() => setDismissedBanner(true)} className="text-content-tertiary hover:text-content-secondary" aria-label="Dismiss">
        <X className="h-4 w-4" />
      </button>
    </div>
  </div>
)}

{/* Recovery confirmation: show success banner after re-check completes */}
{reCheckCompleted && (
  <div className="rounded-lg bg-success/5 border border-success/20 px-4 py-3 flex items-center gap-2">
    <Check className="h-4 w-4 text-success" />
    <p className="text-body-sm text-success">
      Re-check complete. All policies passed. Commit statuses updated.
    </p>
  </div>
)}
```

### Tests (write alongside implementation -- TDD)

#### Unit Tests
- `getLastSuccessfulEval`: Returns correct timestamp for policies with mixed results
- `getLastSuccessfulEval`: Returns null for policies with no successful evals

#### Integration Tests
- Policy detail page: Re-evaluate button triggers API call
- Policy detail page: Failure banner shows when recent failures exist
- Policy card: Shows differentiated last success vs last attempt

### Success Criteria

#### Automated Verification
- [ ] TypeScript compilation passes
- [ ] Unit tests pass
- [ ] Lint passes

#### Manual Verification
- [ ] Policy detail header shows "Re-evaluate" button
- [ ] Clicking button shows toast and triggers evaluation
- [ ] Policy stat shows "Last success: X ago" separately from "Last: Y ago"
- [ ] Failure banner appears when recent evaluation failures exist
- [ ] Banner "Re-evaluate" button works

---

## Testing Strategy

Tests are not optional or a trailing follow-up. The preferred approach is TDD:
- Write tests alongside or before implementation, not after
- Each phase above includes its own test specifications
- A phase is not complete until its tests are written and passing
- Use the `manage-tests` skill (planning mode) when specifying tests for each phase

### Test Categories

**Unit Tests** (majority):
- Queue service: job options, error handling, return values
- Processor: status transitions, retry history, final failure handling
- Enforcement service: new commit status methods
- Notification wiring: trigger routing, template rendering
- Frontend components: render states, interactions, filtering

**Integration Tests** (some):
- Full webhook -> queue -> evaluation -> delivery status update flow
- Notification delivery on evaluation failure
- Re-evaluate endpoint -> queue -> evaluation
- Dashboard data includes eval metrics

### Key Invariant to Verify
For every `pull_request` webhook that TinyOps accepts, there must be exactly one of:
- A commit status showing evaluation results (pass/fail/warn)
- A commit status showing evaluation error (with link to admin)
- A commit status showing the PR is being retried (pending)

There should never be a PR where TinyOps accepted the webhook but posted zero commit statuses.

## Stale Job Detection

Add a periodic health check (run every 5 minutes via a NestJS `@Cron` or `setInterval` in the module's `onModuleInit`) that queries for webhook deliveries with `evalStatus IN ('evaluating', 'retrying')` and `receivedAt` older than 2 minutes (well beyond the ~14s retry window). For any found:
1. Update `evalStatus` to `'evaluation_failed'` with `evalLastError: 'Stale: evaluation timed out'`
2. Post `state: 'error'` commit status (if `commitStatusOnFailure` is enabled)
3. Queue a notification trigger

This handles the edge case where Redis goes down mid-processing, leaving the PR with a perpetual "pending" check.

```typescript
// Uses @Cron from @nestjs/schedule. Verify ScheduleModule.forRoot() is registered
// in app.module.ts. If not present, use setInterval in the service's onModuleInit instead.
// In PolicyEvaluationQueueService or a dedicated health-check service:
@Cron('*/5 * * * *')
async detectStaleEvaluations(): Promise<void> {
  const db = getDb();
  const twoMinutesAgo = new Date(Date.now() - 2 * 60 * 1000);
  const stale = await db
    .select({ id: policyWebhookDeliveries.id, orgId: policyWebhookDeliveries.orgId,
              repo: policyWebhookDeliveries.repo, prNumber: policyWebhookDeliveries.prNumber })
    .from(policyWebhookDeliveries)
    .where(and(
      inArray(policyWebhookDeliveries.evalStatus, ['evaluating', 'retrying']),
      lt(policyWebhookDeliveries.receivedAt, twoMinutesAgo),
    ))
    .limit(50);
  // For each: update status, post error commit status, queue notification
}
```

## Performance Considerations

- **Queue concurrency**: Set to 5 (moderate — evaluation involves GitHub API calls with 3s timeout). Can tune later.
- **Exponential backoff**: 2s, 4s, 8s — total retry window ~14s. Acceptable for governance checks.
- **JSONB append for retry history**: Uses `COALESCE + ||` inside an `UPDATE` statement. PostgreSQL UPDATE acquires a row-level lock, so concurrent appends are serialized automatically. No explicit `FOR UPDATE` needed. Efficient for small arrays (max 3 entries).
- **Index on `evalStatus`**: Added to support efficient filtering of failed evaluations in the delivery log.
- **Polling**: Frontend already polls every 10s for new deliveries. For active evaluations (evaluating/retrying), consider 5s polling for the specific delivery to show real-time retry progress.
- **Webhook response latency**: The controller now awaits `logDelivery` (DB write ~5-10ms) + `queueEvaluation` (Redis write ~5-10ms) before returning. Total added latency: ~10-20ms. Well within GitHub's 30s webhook timeout. Monitor P99 latency post-deployment.
- **PR-level deduplication**: The `jobId` on BullMQ prevents duplicate evaluations for the same PR+SHA. BullMQ rejects duplicate jobIds immediately (no Redis round-trip for the dedup check since it's handled at the queue level).
- **evaluatePoliciesForPR never throws**: The enforcement service catches all per-policy errors and fails-open. The processor detects total failure by comparing `results.length === 0` against `getMatchingPolicyCount() > 0`. This costs one extra lightweight DB query on failure (negligible — failures are rare).

## Migration Notes

- **Schema migration**: New columns are all nullable with no default — safe for existing rows.
- **No data backfill needed**: Existing deliveries will have `evalStatus: null`, which the frontend treats as "legacy delivery before eval tracking."
- **Rollback**: Drop the new columns. Queue jobs will fail gracefully (no delivery to update), but evaluations continue via the old fire-and-forget path. Not recommended — just fix forward.
- **Feature flag not needed**: The queue replaces fire-and-forget atomically. Either the old code runs or the new code runs. No gradual rollout needed.

## References

- Original issue: GitHub Issue #213
- Email queue pattern: `apps/api/src/modules/notifications/email-queue.service.ts`
- Email processor pattern: `apps/api/src/modules/notifications/email.processor.ts`
- System alert listener: `apps/api/src/modules/notifications/system-alert.listener.ts`
- Notification trigger processor: `apps/api/src/modules/notifications/notification-trigger.processor.ts`
- Webhook controller (the bug): `apps/api/src/modules/policies/policy-webhook.controller.ts:304-308`
- Enforcement service: `apps/api/src/modules/policies/enforcement.service.ts`
- Webhook delivery schema: `packages/db/src/schema/policy-webhook-deliveries.ts`
- Policy evaluations schema: `packages/db/src/schema/policy-evaluations.ts`
- Shared types: `packages/shared/src/types/policy-webhook.ts`
- Webhook activity UI: `apps/web/src/components/settings/policy-webhook-activity.tsx`
- Dashboard page: `apps/web/src/app/(dashboard)/dashboard/page.tsx`
- Notifications tab: `apps/web/src/components/settings/notifications-tab.tsx`
- Policy detail page: `apps/web/src/app/(dashboard)/policies/[id]/page.tsx`
- Business review: Issue #213 review (P0, 3-4 day build)
- Consumer review: 2 blockers, 6 high/medium findings
- UX review: 5 screens designed, 3-phase delivery
