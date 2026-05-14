## AI Context Summary

- **Purpose**: Fix race conditions where DB commits precede fallible side-effects in billing downgrade and org deletion flows, causing inconsistent states
- **Use When**: Implementing issue #341 (QR-011 violation) — billing atomicity, org deletion ordering, execution-time safety nets, and frontend state communication
- **Key Components**: BillingService, OrganizationsService, ExecutorService, DeletionPurgeProcessor, DeletionStatusGuard, Rules UI, Billing UI, Admin Reconciliation
- **Critical Dependencies**: Drizzle ORM transactions, Stripe API, BullMQ queues, existing notification system, PLAN_LIMITS constants
- **Common Patterns**: DB transactions, idempotent operations, state machines, pending states, guard decorators, escalating banners
- **Related Files**: `billing.service.ts`, `organizations.service.ts`, `executor.service.ts`, `deletion-purge.processor.ts`, `deletion-status.guard.ts`, `rules/page.tsx`, `payment-failure-banner.tsx`, `delete-organization-modal.tsx`

# Billing & Deletion Atomicity — Implementation Plan (Issue #341)

## Skills To Be Used

- **manage-tests**: Use when implementing test files for Phases 1-4

## Overview

Two critical flows commit database state before performing side-effects that can fail, creating inconsistent states:

1. **Billing downgrade** (`handleSubscriptionDeleted`): Downgrades org plan to 'free', THEN disables excess rules in a loop. If rule-disabling fails partway, org is on free plan but retains premium rules.
2. **Org deletion** (`initiateOrgDeletion`): Calls Stripe cancellation, THEN updates DB. If Stripe succeeds but DB fails, subscription is cancelled but org remains active.

This plan fixes both race conditions AND adds defense-in-depth: execution-time safety nets, frontend state communication, admin visibility, and user-facing recovery flows.

## Current State Analysis

### Key Discoveries:

- `handleSubscriptionDeleted` (billing.service.ts:323-386): DB update on lines 339-344 commits plan to 'free' BEFORE rule-disabling loop (lines 356-378). No transaction wrapper.
- Rule disabling groups by mode and does batch updates per group (lines 368-377) — partially compliant with QR-001 but the overall operation is not atomic with the plan change.
- `initiateOrgDeletion` (organizations.service.ts:177-261): Stripe cancellation at line 191 happens BEFORE DB update at line 196. If Stripe succeeds and DB fails, subscription is orphaned.
- `cancelSubscription` (billing.service.ts:388-397): No error handling, no idempotency check — just calls `stripe.subscriptions.cancel()`.
- `DeletionStatusGuard` (deletion-status.guard.ts:20-66): Only checks USER `deletionStatus`, not ORG `deletionStatus`. Team members can modify a pending-deletion org freely.
- `executor.service.ts:58-59`: Already checks if rule is disabled and returns early. Execution limit check at line 61-65. No plan-limit check for rules that exceed free plan quota.
- `purgeOrganization` (deletion-purge.processor.ts:72-87): No locking — vulnerable to race with concurrent `cancelOrgDeletion`.
- Reconciliation script exists (`reconcile-payment-status.ts`) but is CLI-only, no admin UI.
- Frontend rules page (rules/page.tsx:833): Disabled rules shown at `opacity-50` with gray dot — no distinction between user-disabled and system-disabled (downgrade).
- `disabledByDowngrade` column exists on rules table but is NOT surfaced in the frontend.
- `previousMode` column exists on rules table — re-enablement logic already works in `reEnableDowngradeDisabledRules` (billing.service.ts:502-532).

## What We're NOT Doing

- Migrating to an event-sourcing architecture
- Adding WebSocket/SSE real-time updates (polling is sufficient for these operations)
- Building a full admin dashboard (just the reconciliation panel)
- Changing the 30-day grace period duration
- Adding Stripe subscription restoration on deletion cancellation (Stripe doesn't support "un-cancel" after immediate cancel with `invoice_now: true`)

## Implementation Approach

**Strategy**: Fix backend atomicity first (prevents 90% of issues), then layer execution-time safety nets, then add frontend communication for edge cases and admin visibility.

**Ordering principle**: Each phase is independently shippable and adds incremental safety.

---

## Phase 1: Backend Atomicity — Billing Downgrade Transaction

### Overview
Wrap the plan downgrade AND rule disabling in a single database transaction. If any step fails, the entire operation rolls back.

### Implementation:

#### 1. Transactional handleSubscriptionDeleted
**File**: `apps/api/src/modules/billing/billing.service.ts`
**Changes**: Wrap lines 339-378 in a Drizzle transaction. Move rule-disabling inside the same transaction as the plan downgrade.

```typescript
async handleSubscriptionDeleted(subscription: Stripe.Subscription) {
  const stripe = getStripe();
  const db = getDb();

  // Verify the subscription is actually deleted (existing safety guard — returns early if not)
  const isDeleted = await this.verifySubscriptionDeleted(subscription.id);
  if (!isDeleted) return;

  // Use existing stripeCustomerId lookup pattern
  const customerId = subscription.customer as string;
  const [org] = await db
    .select()
    .from(organizations)
    .where(eq(organizations.stripeCustomerId, customerId))
    .limit(1);
  if (!org) return;

  // Atomic: plan downgrade + rule disabling in single transaction
  const disabledCount = await db.transaction(async (tx) => {
    // 1. Downgrade org plan
    await tx
      .update(organizations)
      .set({
        plan: 'free',
        paymentStatus: 'unpaid',
        stripeSubscriptionId: null,
        updatedAt: new Date(),
      })
      .where(eq(organizations.id, org.id));

    // 2. Fetch non-disabled rules within transaction
    const activeRules = await tx
      .select()
      .from(rules)
      .where(
        and(
          eq(rules.orgId, org.id),
          sql`${rules.mode} != ${RULE_MODES.DISABLED}`,
        ),
      )
      .orderBy(desc(rules.createdAt))
      .limit(500);

    // 3. Disable excess rules
    const maxRules = PLAN_LIMITS.free.maxRules;
    const excessRules = activeRules.slice(maxRules);

    if (excessRules.length > 0) {
      const modeGroups = new Map<string, typeof excessRules>();
      for (const rule of excessRules) {
        const group = modeGroups.get(rule.mode) ?? [];
        group.push(rule);
        modeGroups.set(rule.mode, group);
      }

      for (const [mode, group] of modeGroups) {
        const ids = group.map((r) => r.id);
        await tx
          .update(rules)
          .set({
            previousMode: mode,
            mode: RULE_MODES.DISABLED,
            enabled: false,
            disabledByDowngrade: true,
            updatedAt: new Date(),
          })
          .where(inArray(rules.id, ids));
      }
    }

    return excessRules.length;
  });

  // Non-transactional: logging and notifications (fire-and-forget safe)
  await this.logBillingEvent(
    org.id,
    'subscription.deleted',
    'Subscription deleted. Plan downgraded to free.',
    subscription.id,
  );

  if (org.deletionStatus === 'pending_deletion') {
    log.info({ orgId: org.id }, 'Skipping downgrade notification — org is pending deletion');
  } else if (disabledCount > 0) {
    await this.sendDowngradeNotification(org, disabledCount);
  }
}
```

**Key changes**:
- Plan downgrade and rule disabling are now atomic — if rule disabling fails, plan change rolls back
- Billing event logging and notifications remain outside transaction (non-critical, idempotent)
- Active rules query moved inside transaction for snapshot consistency

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `handleSubscriptionDeleted`: Verify plan downgrade + rule disabling are atomic (mock transaction rollback on rule update failure → org plan remains unchanged)
- `handleSubscriptionDeleted`: Verify excess rules are disabled with correct `previousMode`, `disabledByDowngrade` flags
- `handleSubscriptionDeleted`: Verify notification is skipped when org is pending_deletion
- `handleSubscriptionDeleted`: Verify no rules disabled when count <= maxRules

#### Integration Tests:
- Webhook `customer.subscription.deleted` → org plan changed to free AND excess rules disabled in single DB state
- Simulate rule-disable failure mid-transaction → verify org plan NOT changed to free (rollback)

### Success Criteria:

#### Automated Verification:
- [ ] Unit tests pass for transactional behavior
- [ ] Integration test confirms rollback on partial failure
- [x] TypeScript compiles without errors
- [ ] Existing billing tests still pass

#### Manual Verification:
- [ ] Cancel a subscription in Stripe test mode → verify org downgraded AND rules disabled atomically
- [ ] Simulate DB failure during rule update → verify org plan remains unchanged

---

## Phase 2: Backend Atomicity — Org Deletion Reordering

### Overview
Reorder `initiateOrgDeletion` to commit DB state first (mark as `pending_deletion`), then cancel Stripe subscription. If Stripe fails, the org is in a recoverable "pending_deletion" state. Add idempotent Stripe cancellation.

### Implementation:

#### 1. Reorder initiateOrgDeletion
**File**: `apps/api/src/modules/organizations/organizations.service.ts`
**Changes**: DB commit first, then Stripe. Add compensation on Stripe failure.

```typescript
async initiateOrgDeletion(
  orgId: string,
  userId: string,
  reasons?: { slug: string; detail?: string },
): Promise<{ deletesAt: string }> {
  const db = getDb();

  const [org] = await db
    .select()
    .from(organizations)
    .where(eq(organizations.id, orgId))
    .limit(1);

  if (!org) {
    throw new AppException({
      code: ErrorCode.NOT_FOUND,
      message: 'Organization not found.',
      status: HttpStatus.NOT_FOUND,
    });
  }

  if (org.deletionStatus === 'pending_deletion') {
    throw new AppException({
      code: ErrorCode.CONFLICT,
      message: 'Organization is already pending deletion.',
      status: HttpStatus.CONFLICT,
    });
  }

  const deletesAt = new Date();
  deletesAt.setDate(deletesAt.getDate() + 30);

  // Step 1: DB commit FIRST — mark as pending_deletion (atomic: org update + deletion request)
  await db.transaction(async (tx) => {
    await tx
      .update(organizations)
      .set({
        deletionStatus: 'pending_deletion',
        deletionRequestedAt: new Date(),
        deletionScheduledFor: deletesAt,
        deletionRequestedBy: userId,
        deletionReason: reasons?.slug ?? null,
        deletionReasonDetail: reasons?.detail ?? null,
        updatedAt: new Date(),
      })
      .where(eq(organizations.id, orgId));

    await tx.insert(deletionRequests).values({
      entityType: 'organization',
      entityId: orgId,
      entityName: org.name,
      requestedBy: userId,
      status: 'pending',
      scheduledFor: deletesAt,
      reason: reasons?.slug,
      reasonDetail: reasons?.detail,
    });
  });

  // Step 2: Cancel Stripe subscription (idempotent)
  try {
    await this.billingService.cancelSubscriptionIdempotent(orgId);
  } catch (error) {
    // Stripe failure: revert DB state with escalation on double-failure
    log.error({ orgId, error }, 'Stripe cancellation failed during org deletion — reverting');
    try {
      await db
        .update(organizations)
        .set({
          deletionStatus: 'active',
          deletionRequestedAt: null,
          deletionScheduledFor: null,
          deletionRequestedBy: null,
          deletionReason: null,
          deletionReasonDetail: null,
          updatedAt: new Date(),
        })
        .where(eq(organizations.id, orgId));

      await db
        .update(deletionRequests)
        .set({ status: 'failed', cancelledAt: new Date() })
        .where(
          and(
            eq(deletionRequests.entityType, 'organization'),
            eq(deletionRequests.entityId, orgId),
            eq(deletionRequests.status, 'pending'),
          ),
        );
    } catch (revertError) {
      // Double failure: Stripe failed AND DB revert failed — critical alert
      log.fatal(
        { orgId, stripeError: error, revertError },
        'CRITICAL: Stripe cancellation AND DB revert both failed — org in inconsistent state',
      );
      await this.notificationsService.notify({
        orgId,
        category: 'system-alert',
        title: 'Critical: Organization in inconsistent state',
        body: `Organization ${org.name} failed both Stripe cancellation and DB revert during deletion. Manual intervention required.`,
        actionUrl: `/admin/orgs/${orgId}`,
        resourceType: 'organization',
        resourceId: orgId,
        severity: 'danger',
        recipients: [{ userId: org.ownerId, email: '', role: 'owner' }],
      }).catch(() => {});
    }

    throw new AppException({
      code: ErrorCode.SERVICE_UNAVAILABLE,
      message: 'Unable to cancel subscription. Please try again.',
      status: HttpStatus.SERVICE_UNAVAILABLE,
      recoverable: true,
      recoveryHint: 'Try again in a few moments. If the problem persists, contact support.',
    });
  }

  // Step 3: Notifications (non-critical)
  const db2 = getDb();
  const memberUsers = await db2
    .select({ userId: orgMembers.userId, email: users.email, name: users.name })
    .from(orgMembers)
    .innerJoin(users, eq(users.id, orgMembers.userId))
    .where(eq(orgMembers.orgId, orgId))
    .limit(200);

  await this.notificationsService.notify({
    orgId,
    category: 'org-lifecycle',
    title: 'Organization scheduled for deletion',
    body: `This organization will be permanently deleted on ${deletesAt.toLocaleDateString()}. All data will be removed.`,
    actionUrl: '/settings/danger-zone',
    resourceType: 'organization',
    resourceId: orgId,
    severity: 'danger',
    recipients: memberUsers.map((m) => ({ userId: m.userId, email: m.email ?? '', role: 'member' })),
  }).catch((err) => log.error({ err }, 'Failed to notify members of org deletion'));

  await this.auditWriter.write({
    orgId,
    actorId: userId,
    action: 'org.deletion_initiated',
    resourceType: 'organization',
    resourceId: orgId,
    resourceName: org.name,
    metadata: { scheduledFor: deletesAt.toISOString() },
  });

  return { deletesAt: deletesAt.toISOString() };
}
```

#### 2. Idempotent Stripe Cancellation
**File**: `apps/api/src/modules/billing/billing.service.ts`
**Changes**: Add `cancelSubscriptionIdempotent` method that checks subscription status before and handles already-cancelled state.

```typescript
async cancelSubscriptionIdempotent(orgId: string): Promise<void> {
  const stripe = getStripe();
  const db = getDb();

  const [org] = await db
    .select()
    .from(organizations)
    .where(eq(organizations.id, orgId))
    .limit(1);

  if (!org?.stripeSubscriptionId) return;

  try {
    const subscription = await stripe.subscriptions.retrieve(
      org.stripeSubscriptionId,
    );

    // Already cancelled — nothing to do
    if (
      subscription.status === 'canceled' ||
      subscription.status === 'incomplete_expired'
    ) {
      return;
    }

    await stripe.subscriptions.cancel(org.stripeSubscriptionId, {
      invoice_now: true,
    });
  } catch (error: unknown) {
    if (
      error instanceof Stripe.errors.StripeError &&
      error.code === 'resource_missing'
    ) {
      // Subscription already deleted in Stripe — idempotent success
      return;
    }
    throw error;
  }
}
```

#### 3. Add FOR UPDATE lock in purgeOrganization
**File**: `apps/api/src/modules/deletion/deletion-purge.processor.ts`
**Changes**: Use `FOR UPDATE` to prevent race between purge and cancel-deletion.

```typescript
private async purgeOrganization(org: { id: string }) {
  const db = getDb();

  await db.transaction(async (tx) => {
    // Lock the org row — prevents concurrent cancel-deletion
    const [locked] = await tx.execute(
      sql`SELECT * FROM organizations WHERE id = ${org.id} FOR UPDATE LIMIT 1`,
    );

    // Re-check status after acquiring lock
    if (!locked || locked.deletionStatus !== 'pending_deletion') {
      log.info({ orgId: org.id }, 'Org no longer pending deletion — skipping purge');
      return;
    }

    await tx
      .delete(failedAuditEvents)
      .where(eq(failedAuditEvents.orgId, org.id));

    await tx
      .update(deletionRequests)
      .set({ status: 'completed', completedAt: new Date() })
      .where(
        and(
          eq(deletionRequests.entityType, 'organization'),
          eq(deletionRequests.entityId, org.id),
          eq(deletionRequests.status, 'pending'),
        ),
      );

    await tx
      .delete(organizations)
      .where(eq(organizations.id, org.id));
  });
}
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `initiateOrgDeletion`: Verify DB is marked `pending_deletion` before Stripe call
- `initiateOrgDeletion`: Verify revert on Stripe failure (org status returns to `active`)
- `cancelSubscriptionIdempotent`: Verify no-op when subscription already cancelled
- `cancelSubscriptionIdempotent`: Verify no-op when `resource_missing` error
- `purgeOrganization`: Verify skips purge when org status changed during lock acquisition

#### Integration Tests:
- Initiate deletion → mock Stripe failure → verify org NOT marked pending_deletion
- Initiate deletion → mock Stripe already cancelled → verify success (idempotent)
- Race condition: concurrent cancel-deletion and purge → verify no data loss

### Success Criteria:

#### Automated Verification:
- [ ] Unit tests pass for reordered flow
- [ ] Integration tests confirm compensation logic
- [x] TypeScript compiles without errors
- [ ] Existing org deletion tests still pass

#### Manual Verification:
- [ ] Delete org in test env → verify DB marked before Stripe call
- [ ] Simulate Stripe timeout → verify org reverts to active
- [ ] Cancel deletion at same moment as purge schedule → verify no race

---

## Phase 3: Execution-Time Safety Net

### Overview
Add a plan-limit check at rule execution time. If a rule would exceed the org's plan limits (due to partial downgrade failure or any other inconsistency), skip execution, mark the rule as disabled, and notify the user. This is defense-in-depth.

### Implementation:

#### 1. Plan-limit check in executor
**File**: `apps/api/src/modules/engine/executor.service.ts`
**Changes**: Add `checkRulePlanCompliance` after the disabled check (line 59) and before execution limit check (line 61).

**Required import additions** (line 13-14 of executor.service.ts):
- Add `organizations` to the `@tinyops/db` import
- Add `and, asc, inArray` to the `drizzle-orm` import (alongside existing `eq, sql`)
- Add `RULE_MODES` to the `@tinyops/shared` import (alongside existing `PLAN_LIMITS, PlanType`)

```typescript
async executeRule(rule: RuleWithOrg): Promise<ExecutionResult> {
  const db = getDb();

  // Existing: check if rule is disabled
  const freshRule = await this.rulesService.findById(rule.id);
  if (!freshRule || freshRule.mode === RULE_MODES.DISABLED) {
    return { skipped: true, reason: 'rule_disabled' };
  }

  // NEW: check if rule exceeds plan limits (safety net for partial downgrade)
  const planCompliant = await this.checkRulePlanCompliance(freshRule);
  if (!planCompliant) {
    return { skipped: true, reason: 'plan_limit_exceeded' };
  }

  // Existing: check execution limit
  const withinLimit = await this.checkExecutionLimit(freshRule.orgId);
  if (!withinLimit) {
    return { skipped: true, reason: 'execution_limit_reached' };
  }

  // ... rest of execution logic
}

// Per-org plan cache to avoid 2 extra DB queries on every execution
private orgPlanCache = new Map<string, { plan: PlanType; fetchedAt: number }>();
private static readonly PLAN_CACHE_TTL = 30_000;

private async getOrgPlanCached(orgId: string): Promise<PlanType | null> {
  const cached = this.orgPlanCache.get(orgId);
  if (cached && Date.now() - cached.fetchedAt < ExecutorService.PLAN_CACHE_TTL) {
    return cached.plan;
  }

  const db = getDb();
  const [org] = await db
    .select({ plan: organizations.plan })
    .from(organizations)
    .where(eq(organizations.id, orgId))
    .limit(1);

  if (!org) return null;

  const plan = (org.plan ?? 'free') as PlanType;
  this.orgPlanCache.set(orgId, { plan, fetchedAt: Date.now() });
  return plan;
}

private async checkRulePlanCompliance(
  rule: { id: string; orgId: string; mode: string; name: string },
): Promise<boolean> {
  const db = getDb();

  const plan = await this.getOrgPlanCached(rule.orgId);
  if (!plan) return false;

  const maxRules = PLAN_LIMITS[plan].maxRules;

  if (maxRules === -1) return true; // unlimited

  // Count active (non-disabled) rules for this org
  const [{ count }] = await db
    .select({ count: sql<number>`count(*)` })
    .from(rules)
    .where(
      and(
        eq(rules.orgId, rule.orgId),
        sql`${rules.mode} != ${RULE_MODES.DISABLED}`,
      ),
    );

  if (count <= maxRules) return true;

  // This org has more active rules than their plan allows
  // Check if THIS rule is within the allowed set (oldest N rules are kept)
  const allowedRules = await db
    .select({ id: rules.id })
    .from(rules)
    .where(
      and(
        eq(rules.orgId, rule.orgId),
        sql`${rules.mode} != ${RULE_MODES.DISABLED}`,
      ),
    )
    .orderBy(asc(rules.createdAt))
    .limit(maxRules);

  const isAllowed = allowedRules.some((r) => r.id === rule.id);

  if (!isAllowed) {
    // Auto-disable this rule and notify
    const [fullRule] = await db
      .select({ createdBy: rules.createdBy })
      .from(rules)
      .where(eq(rules.id, rule.id))
      .limit(1);

    await db
      .update(rules)
      .set({
        previousMode: rule.mode,
        mode: RULE_MODES.DISABLED,
        enabled: false,
        disabledByDowngrade: true,
        updatedAt: new Date(),
      })
      .where(eq(rules.id, rule.id));

    log.warn(
      { ruleId: rule.id, orgId: rule.orgId, plan },
      'Rule exceeded plan limit at execution time — auto-disabled',
    );

    await this.notificationsService.notify({
      orgId: rule.orgId,
      category: 'billing',
      title: `Rule paused: ${rule.name}`,
      body: `This rule was paused because your organization exceeded its plan limit (${maxRules} active rules on ${plan}).`,
      actionUrl: `/rules/${rule.id}`,
      resourceType: 'rule',
      resourceId: rule.id,
      severity: 'warning',
      recipients: fullRule?.createdBy
        ? [{ userId: fullRule.createdBy, email: '', role: 'author' }]
        : [],
    }).catch((err) => log.error({ err }, 'Failed to notify rule author of plan-limit disable'));

    return false;
  }

  return true;
}
```

#### 2. Add notification type for rule authors
**File**: `apps/api/src/modules/notifications/notification.types.ts` (or equivalent)
**Changes**: Add `'rule-disabled-plan-limit'` notification type with template.

**Notification content specification:**
- **Title**: "Rule paused: {ruleName}"
- **Body**: "This rule was paused because your organization exceeded its plan limit ({limit} active rules on {plan}). Upgrade to reactivate."
- **Action link**: `/rules/{ruleId}`
- **Batching**: When multiple rules are disabled for the same author, send ONE notification per author: "N of your rules were paused because the organization exceeded its plan limit. [View paused rules →]" — grouped by `createdBy`, calling `notify()` once per author with a summary body.

#### 3. Individual rule author notifications on bulk downgrade
**File**: `apps/api/src/modules/billing/billing.service.ts`
**Changes**: After the transaction in `handleSubscriptionDeleted`, notify each affected rule's author.

```typescript
// After transaction completes, notify rule authors (batched per author)
if (disabledCount > 0) {
  const disabledRules = await db
    .select({ id: rules.id, name: rules.name, createdBy: rules.createdBy })
    .from(rules)
    .where(
      and(
        eq(rules.orgId, org.id),
        eq(rules.disabledByDowngrade, true),
      ),
    )
    .limit(500);

  // Group by author — send ONE notification per author, not per rule
  const rulesByAuthor = new Map<string, typeof disabledRules>();
  for (const rule of disabledRules.filter((r) => r.createdBy)) {
    const existing = rulesByAuthor.get(rule.createdBy!) ?? [];
    existing.push(rule);
    rulesByAuthor.set(rule.createdBy!, existing);
  }

  for (const [authorId, authorRules] of rulesByAuthor) {
    const ruleNames = authorRules.slice(0, 3).map((r) => r.name).join(', ');
    const suffix = authorRules.length > 3 ? ` and ${authorRules.length - 3} more` : '';

    await this.notificationsService.notify({
      orgId: org.id,
      category: 'billing',
      title: `${authorRules.length} of your rules were paused`,
      body: `Rules paused due to plan downgrade: ${ruleNames}${suffix}. Upgrade to reactivate.`,
      actionUrl: '/rules?filter=downgraded',
      resourceType: 'organization',
      resourceId: org.id,
      severity: 'warning',
      recipients: [{ userId: authorId, email: '', role: 'author' }],
    }).catch((err) => log.error({ err, authorId }, 'Failed to notify rule author of downgrade'));
  }
}
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `checkRulePlanCompliance`: Returns true when rule count within plan limit
- `checkRulePlanCompliance`: Returns false and auto-disables when rule exceeds plan limit
- `checkRulePlanCompliance`: Returns true for unlimited plans (maxRules === -1)
- `checkRulePlanCompliance`: Correctly identifies "oldest N" as allowed set
- Rule author notification: Verify individual notifications sent per disabled rule

#### Integration Tests:
- Create org with free plan + 8 active rules → execute rule #6 → verify auto-disabled
- Create org with pro plan + 8 active rules → execute rule #6 → verify executes normally

### Success Criteria:

#### Automated Verification:
- [ ] Unit tests pass for plan compliance check
- [ ] Integration tests confirm auto-disable behavior
- [x] TypeScript compiles
- [ ] No regression in existing execution tests

#### Manual Verification:
- [ ] Manually set an org to free plan with excess rules → trigger rule → verify it's auto-disabled and author notified

---

## Phase 4: Org-Level Deletion Guard

### Overview
Add a guard that checks org `deletionStatus` (not just user deletion status). Block write operations for ALL team members when org is `pending_deletion`, with a clear error message.

### Implementation:

#### 1. Create OrgDeletionStatusGuard
**File**: `apps/api/src/modules/auth/guards/org-deletion-status.guard.ts` (NEW)

```typescript
import {
  CanActivate,
  ExecutionContext,
  Injectable,
  ForbiddenException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { getDb } from '@tinyops/db';
import { organizations } from '@tinyops/db/schema';
import { eq } from 'drizzle-orm';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator';

@Injectable()
export class OrgDeletionStatusGuard implements CanActivate {
  private static readonly CACHE_TTL = 30_000;
  private cache = new Map<string, { status: string; fetchedAt: number }>();

  constructor(private reflector: Reflector) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;

    const skipCheck = this.reflector.getAllAndOverride<boolean>(
      'skipOrgDeletionCheck',
      [context.getHandler(), context.getClass()],
    );
    if (skipCheck) return true;

    const request = context.switchToHttp().getRequest();
    const orgId = request.user?.orgId;
    if (!orgId) return true;

    const method = request.method?.toUpperCase();
    if (method === 'GET') return true;

    // Check cache
    const cached = this.cache.get(orgId);
    if (cached && Date.now() - cached.fetchedAt < OrgDeletionStatusGuard.CACHE_TTL) {
      if (cached.status === 'pending_deletion') {
        throw new ForbiddenException({
          code: 'ORG_PENDING_DELETION',
          message:
            'This organization is scheduled for deletion. No changes can be saved. Contact the owner to cancel deletion.',
        });
      }
      return true;
    }

    // Query DB
    const db = getDb();
    const [org] = await db
      .select({ deletionStatus: organizations.deletionStatus })
      .from(organizations)
      .where(eq(organizations.id, orgId))
      .limit(1);

    const status = org?.deletionStatus ?? 'active';
    this.cache.set(orgId, { status, fetchedAt: Date.now() });

    if (status === 'pending_deletion') {
      throw new ForbiddenException({
        code: 'ORG_PENDING_DELETION',
        message:
          'This organization is scheduled for deletion. No changes can be saved. Contact the owner to cancel deletion.',
      });
    }

    return true;
  }
}
```

#### 2. Create @SkipOrgDeletionCheck decorator
**File**: `apps/api/src/modules/auth/decorators/skip-org-deletion-check.decorator.ts` (NEW)

```typescript
import { SetMetadata } from '@nestjs/common';

export const SkipOrgDeletionCheck = () =>
  SetMetadata('skipOrgDeletionCheck', true);
```

#### 3. Register guard globally
**File**: `apps/api/src/app.module.ts`
**Changes**: Add `OrgDeletionStatusGuard` as a global guard (after existing `DeletionStatusGuard`).

#### 4. Exempt cancel-deletion endpoint
**File**: `apps/api/src/modules/organizations/organizations.controller.ts`
**Changes**: Add `@SkipOrgDeletionCheck()` to `cancelDeletion` endpoint. It already has `@SkipDeletionCheck()` (user-level) — BOTH decorators are required since the guard execution order is: JwtGuard → DeletionStatusGuard → OrgDeletionStatusGuard.

#### 5. Frontend global error handler for ORG_PENDING_DELETION
**File**: `apps/web/src/lib/api-client.ts` (or existing API error interceptor)
**Changes**: Catch the `ORG_PENDING_DELETION` error code from 403 responses and display a persistent page-level alert (not a toast — toasts disappear but the condition persists).

```typescript
// In the API client error interceptor
if (error.response?.status === 403 && error.response?.data?.code === 'ORG_PENDING_DELETION') {
  useOrgDeletionBlockerStore.getState().show(error.response.data.message);
  return Promise.reject(error);
}
```

**File**: `apps/web/src/components/org-deletion-blocker-alert.tsx` (NEW)

```tsx
'use client';

import { useOrgDeletionBlockerStore } from '@/stores/org-deletion-blocker';
import { AlertTriangle } from 'lucide-react';
import { useOrgRole } from '@/hooks/use-org-role';
import { Button } from '@/components/ui/button';
import Link from 'next/link';

export function OrgDeletionBlockerAlert() {
  const { visible, message } = useOrgDeletionBlockerStore();
  const { role } = useOrgRole();

  if (!visible) return null;

  return (
    <div
      className="border-b border-destructive/20 bg-destructive/[0.04] px-4 py-3"
      role="alert"
    >
      <div className="flex items-center gap-3">
        <AlertTriangle className="h-4 w-4 text-destructive shrink-0" />
        <p className="text-sm text-content-primary flex-1">{message}</p>
        {role === 'owner' && (
          <Button variant="ghost" size="sm" asChild>
            <Link href="/settings/danger-zone">Cancel deletion</Link>
          </Button>
        )}
      </div>
    </div>
  );
}
```

This alert renders in the main layout and is non-dismissible — it only disappears when the org's deletion is cancelled. Clearing mechanism: the API interceptor also watches for successful non-GET responses (status 2xx) and clears the blocker store on success, since a successful write implies the guard is no longer blocking. Additionally, while the alert is visible, poll the org status every 60 seconds to detect owner-initiated cancellation.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- Guard allows GET requests regardless of deletion status
- Guard blocks POST/PUT/PATCH/DELETE when org is `pending_deletion`
- Guard allows all methods when org is `active`
- Guard respects `@SkipOrgDeletionCheck()` decorator
- Guard respects `@Public()` decorator
- Cache expires after TTL

#### Integration Tests:
- Mark org as pending_deletion → POST to rules endpoint → expect 403 with `ORG_PENDING_DELETION`
- Mark org as pending_deletion → GET rules → expect 200
- Mark org as pending_deletion → POST cancel-deletion → expect 200 (exempted)

### Success Criteria:

#### Automated Verification:
- [ ] Unit tests pass
- [ ] Integration tests confirm blocking behavior
- [x] TypeScript compiles
- [ ] Cancel-deletion endpoint still works while pending

#### Manual Verification:
- [ ] As non-owner team member, try to create a rule while org is pending deletion → verify blocked with clear message
- [ ] As owner, cancel deletion → verify guard allows subsequent writes

---

## Phase 5: Concurrent Webhook Protection

### Overview
Prevent race conditions when multiple Stripe webhooks arrive simultaneously for the same org (e.g., `subscription.deleted` + `invoice.payment_failed`). Process webhooks sequentially per org using BullMQ.

### Implementation:

#### 1. Add per-org webhook queue
**File**: `apps/api/src/modules/billing/stripe-webhook.service.ts`
**Changes**: Instead of processing webhooks inline, queue them per org for sequential processing.

```typescript
async handleEvent(event: Stripe.Event): Promise<{ received: true }> {
  const orgId = this.extractOrgId(event);

  if (orgId) {
    // Queue for sequential per-org processing
    // Dedup handled by BullMQ's jobId + processor-level Redis check
    try {
      await this.webhookQueue.add(
        `stripe-webhook:${orgId}`,
        { event, orgId },
        {
          jobId: event.id, // BullMQ dedup by event ID (rejects duplicate adds)
          attempts: 3,
          backoff: { type: 'exponential', delay: 1000 },
        },
      );
    } catch (queueErr) {
      // Queue unavailable — fall back to synchronous processing
      log.warn({ eventId: event.id, queueErr }, 'Queue add failed — processing inline');
      await this.processEvent(event);
    }
  } else {
    // No org context — process inline with existing dedup
    const isDuplicate = await this.tryMarkProcessed(event.id);
    if (isDuplicate) return { received: true };
    await this.processEvent(event);
  }

  return { received: true };
}
```

**Dedup strategy**: For queued events, BullMQ's `jobId: event.id` prevents the same event from being added twice. The existing `tryMarkProcessed` Redis dedup is only used for the inline (non-queued) path. This avoids the conflict where retried jobs would be blocked by a stale dedup key.

#### 2. Add webhook processor with per-org Redis locking
**File**: `apps/api/src/modules/billing/stripe-webhook.processor.ts` (NEW)

```typescript
import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Job } from 'bullmq';
import { InjectRedis } from '@nestjs-modules/ioredis';
import Redis from 'ioredis';
import { StripeWebhookService } from './stripe-webhook.service';
import { log } from '@/lib/logger';

@Processor('stripe-webhooks', { concurrency: 5 })
export class StripeWebhookProcessor extends WorkerHost {
  constructor(
    private stripeWebhookService: StripeWebhookService,
    @InjectRedis() private redis: Redis,
  ) {
    super();
  }

  async process(job: Job<{ event: Stripe.Event; orgId: string }>): Promise<void> {
    const { event, orgId } = job.data;
    const lockKey = `stripe-webhook:lock:${orgId}`;
    const lockTtl = 30_000;

    // Acquire per-org lock — ensures sequential processing per org
    const acquired = await this.redis.set(lockKey, job.id!, 'PX', lockTtl, 'NX');
    if (!acquired) {
      // Another job for this org is in progress — retry after delay
      throw new Error(`Org ${orgId} webhook lock held — will retry`);
    }

    try {
      await this.stripeWebhookService.processEvent(event);
    } finally {
      await this.redis.del(lockKey);
    }
  }
}
```

This achieves per-org sequential processing without BullMQ Pro. The Redis `SETNX` lock ensures at most 1 webhook per org processes at a time, while allowing 5 different orgs to process concurrently across worker slots. If the lock is held, BullMQ's built-in retry (3 attempts, exponential backoff) will retry the job after the current org's webhook completes.

#### 3. Extract processEvent method
**File**: `apps/api/src/modules/billing/stripe-webhook.service.ts`
**Changes**: Extract the switch-case handler routing into a `processEvent` method (refactor, no logic change).

#### 4. Register BullMQ queue
**File**: `apps/api/src/modules/billing/billing.module.ts`
**Changes**: Register `stripe-webhooks` queue.

**Deployment note**: During the transition from synchronous webhook processing to the queue-based approach, both code paths must coexist briefly. The migration strategy:
1. Deploy the new queue + processor alongside the existing synchronous handler
2. Add a feature flag (`WEBHOOK_QUEUE_ENABLED`) to route events to the queue vs inline processing
3. Enable the flag after verifying the queue is processing correctly in production
4. Remove the synchronous path in a follow-up deploy

This ensures zero downtime and safe rollback if the queue encounters issues.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- Verify webhook events are queued with correct jobId (event.id)
- Verify duplicate events are rejected by BullMQ dedup
- Verify `extractOrgId` handles all event types

#### Integration Tests:
- Send `subscription.deleted` and `invoice.payment_failed` simultaneously for same org → verify sequential processing (no race on plan/paymentStatus columns)

### Success Criteria:

#### Automated Verification:
- [ ] Unit tests pass
- [ ] Integration test confirms sequential per-org processing
- [x] TypeScript compiles
- [ ] Existing webhook dedup still works (Redis + BullMQ layered)

#### Manual Verification:
- [ ] Fire two webhooks for same org in rapid succession → verify no DB constraint violations or inconsistent state

---

## Phase 6: Frontend — Rules Downgrade Visibility

### Overview
Surface the `disabledByDowngrade` flag on the rules page. Show amber "Paused (plan limit)" badges, a sync banner when inconsistencies exist, and a "Restore all" flow post-upgrade.

### Implementation:

#### 1. Rules list — downgrade badge and filter support
**File**: `apps/web/src/app/(dashboard)/rules/page.tsx`
**Changes**: Add visual distinction for rules where `disabledByDowngrade === true`. Also add support for the `?filter=downgraded` query parameter to pre-filter the rules list showing only downgrade-disabled rules (used by the DowngradeSyncBanner link).

```tsx
// At the top of the component, read the filter param:
const searchParams = useSearchParams();
const activeFilter = searchParams.get('filter');

// In the filtered rules logic:
const filteredRules = useMemo(() => {
  let result = rules;
  if (activeFilter === 'downgraded') {
    result = result.filter((r) => r.disabledByDowngrade);
  }
  // ... existing filter logic
  return result;
}, [rules, activeFilter]);
```

After line 852 (mode indicator dot), add:

```tsx
{rule.disabledByDowngrade && (
  <span className="inline-flex items-center gap-1 rounded-full bg-warning/10 px-2 py-0.5 text-xs font-medium text-warning">
    <PauseCircle className="h-3 w-3" />
    Paused (plan limit)
  </span>
)}
```

Update the opacity treatment (line 833) to use a different style for downgrade-disabled:

```tsx
className={cn(
  rule.mode === 'disabled' && !rule.disabledByDowngrade && 'opacity-50',
  rule.disabledByDowngrade && 'opacity-70 bg-warning/[0.02]',
)}
```

#### 2. Create useOrg and useOrgRole hooks
**File**: `apps/web/src/hooks/use-org.ts` (NEW)
**File**: `apps/web/src/hooks/use-org-role.ts` (NEW)
**Changes**: Thin wrappers around existing `useSession()` and `useApiCall()` patterns. `useOrg()` returns `{ org, owner }` by fetching the current org with an owner JOIN. `useOrgRole()` returns `{ role }` derived from session membership data. These consolidate repeated patterns across the new components.

#### 3. DowngradeSyncBanner component
**File**: `apps/web/src/components/billing/downgrade-sync-banner.tsx` (NEW)

```tsx
'use client';

import { AlertTriangle } from 'lucide-react';
import Link from 'next/link';
import { useOrg } from '@/hooks/use-org';
import { useRules } from '@/hooks/use-rules';
import { PLAN_LIMITS } from '@tinyops/shared';

export function DowngradeSyncBanner() {
  const { org } = useOrg();
  const { rules } = useRules();

  if (!org || org.plan !== 'free') return null;

  const downgradedCount = rules?.filter((r) => r.disabledByDowngrade).length ?? 0;
  const limit = PLAN_LIMITS.free.maxRules;

  if (downgradedCount === 0) return null;

  return (
    <div className="border-b border-warning/15 bg-warning/[0.04] px-4 py-3">
      <div className="flex items-center gap-3">
        <AlertTriangle className="h-4 w-4 text-warning shrink-0" />
        <p className="text-sm text-content-secondary">
          {downgradedCount} rule{downgradedCount > 1 ? 's were' : ' was'} paused
          because your plan now supports {limit} active rules.
        </p>
        <Link
          href="/rules?filter=downgraded"
          className="text-sm font-medium text-warning hover:underline shrink-0"
        >
          {downgradedCount > limit ? 'Choose which to keep' : 'View paused rules'}
        </Link>
      </div>
    </div>
  );
}
```

#### 3. Rule detail page — downgrade context card
**File**: `apps/web/src/app/(dashboard)/rules/[id]/page.tsx` (or relevant detail component)
**Changes**: Show contextual card when viewing a downgrade-disabled rule.

```tsx
{rule.disabledByDowngrade && (
  <div className="rounded-lg border border-warning/20 bg-warning/[0.03] p-4">
    <div className="flex items-start gap-3">
      <PauseCircle className="h-5 w-5 text-warning mt-0.5" />
      <div className="space-y-1">
        <p className="text-sm font-medium text-content-primary">
          This rule was paused because your plan was downgraded to Free.
        </p>
        <p className="text-sm text-content-secondary">
          Free plans support up to {PLAN_LIMITS.free.maxRules} active rules.
          {rule.previousMode && (
            <> When you upgrade, this rule will return to {rule.previousMode} mode automatically.</>
          )}
        </p>
        <div className="flex gap-2 pt-2">
          <Button variant="primary" size="sm" asChild>
            <Link href="/settings/billing">Upgrade to reactivate</Link>
          </Button>
          <Button variant="ghost" size="sm" asChild>
            <Link href="/settings/billing#limits">View plan limits</Link>
          </Button>
        </div>
      </div>
    </div>
  </div>
)}
```

#### 4. Restore-all flow post-upgrade
**File**: `apps/web/src/components/billing/restore-rules-modal.tsx` (NEW)

Show this modal after a successful upgrade when there are rules with `disabledByDowngrade === true`.

```tsx
'use client';

import { useEffect, useState } from 'react';
import { Modal } from '@/components/ui/modal';
import { Button } from '@/components/ui/button';
import { CheckCircle2, RotateCcw } from 'lucide-react';

interface Props {
  downgradedRules: Array<{ id: string; name: string; previousMode: string }>;
  onRestore: () => Promise<void>;
  onDismiss: () => void;
  onOpenPrioritization: () => void;
  plan: string;
  currentActive: number;
  limit: number;
}

export function RestoreRulesModal({ downgradedRules, onRestore, onDismiss, onOpenPrioritization, plan, currentActive, limit }: Props) {
  const [restoring, setRestoring] = useState(false);
  const slotsAvailable = limit - currentActive;
  const canRestoreAll = downgradedRules.length <= slotsAvailable;

  if (downgradedRules.length === 0) return null;

  return (
    <Modal open onClose={onDismiss} title="Restore paused rules?">
      <div className="space-y-4">
        <p className="text-sm text-content-secondary">
          You have {downgradedRules.length} rule{downgradedRules.length > 1 ? 's' : ''} that{' '}
          {downgradedRules.length > 1 ? 'were' : 'was'} paused during your Free plan period.
          Your {plan} plan supports {limit} active rules ({currentActive} currently active,
          {slotsAvailable} slot{slotsAvailable !== 1 ? 's' : ''} available).
        </p>
        <ul className="space-y-2 max-h-48 overflow-y-auto">
          {downgradedRules.map((rule) => (
            <li key={rule.id} className="flex items-center gap-2 text-sm">
              <RotateCcw className="h-3.5 w-3.5 text-content-tertiary" />
              <span>{rule.name}</span>
              <span className="text-content-tertiary">→ {rule.previousMode}</span>
            </li>
          ))}
        </ul>
        <div className="flex gap-2 justify-end">
          <Button variant="ghost" onClick={onDismiss}>
            Not now
          </Button>
          <Button
            variant="primary"
            loading={restoring}
            onClick={async () => {
              if (canRestoreAll) {
                setRestoring(true);
                await onRestore();
                setRestoring(false);
              } else {
                onDismiss();
                onOpenPrioritization();
              }
            }}
          >
            <CheckCircle2 className="h-4 w-4" />
            {canRestoreAll ? 'Restore all' : 'Choose which to restore'}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
```

#### 5. API endpoint for bulk restore
**File**: `apps/api/src/modules/rules/rules.controller.ts`
**Changes**: Add `POST /rules/restore-downgraded` endpoint that calls `billingService.reEnableDowngradeDisabledRules`.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- DowngradeSyncBanner: Renders when plan=free and activeCount > limit
- DowngradeSyncBanner: Does not render when plan=pro or when within limits
- RestoreRulesModal: Displays all downgraded rules with previous modes
- RestoreRulesModal: Calls onRestore when button clicked

#### Integration Tests:
- `POST /rules/restore-downgraded` → verify all `disabledByDowngrade` rules restored to `previousMode`

### Success Criteria:

#### Automated Verification:
- [ ] Component tests pass
- [ ] API endpoint test passes
- [x] TypeScript compiles
- [ ] No visual regression in existing rules page

#### Manual Verification:
- [ ] Downgrade an org → verify amber badges appear on disabled rules
- [ ] View a downgrade-disabled rule detail → verify context card with upgrade CTA
- [ ] Upgrade org → verify RestoreRulesModal appears with correct rule list
- [ ] Click "Restore all" → verify rules return to previous modes
- [ ] Navigate to `/rules?filter=downgraded` → verify only downgrade-disabled rules shown

#### Accessibility:
- [ ] Amber badge `text-warning` on `bg-warning/10` passes WCAG 4.5:1 contrast ratio for 12px text
- [ ] All warning/destructive background tints verified in dark mode (at 4% opacity on dark surface)
- [ ] RulePrioritizationSheet traps focus when open, returns focus to trigger on close
- [ ] RulePrioritizationSheet checkboxes navigable via Tab, toggleable via Space
- [ ] `prefers-reduced-motion: reduce` skips animations in the restore modal

---

## Phase 7: Frontend — Deletion Flow Enhancements

### Overview
Add "processing" step to deletion modal, org-level banner for team members, and redesigned deletion-cancellation recovery flow.

### Implementation:

#### 1. Processing step in deletion modal
**File**: `apps/web/src/components/settings/delete-organization-modal.tsx`
**Changes**: Add a 4th step "processing" between "confirm" and "success". Uses an honest single loading state since the API call is a single request (not streaming progress).

```tsx
type Step = 'consequences' | 'confirm' | 'processing' | 'success';

// In the processing step:
{step === 'processing' && (
  <div className="space-y-4 py-6">
    <div className="flex items-center gap-3">
      {status === 'loading' && <Loader2 className="h-5 w-5 text-accent animate-spin" />}
      {status === 'failed' && <XCircle className="h-5 w-5 text-destructive" />}
      <p className="text-sm text-content-primary">
        {status === 'loading' && 'Scheduling deletion...'}
        {status === 'failed' && 'Something went wrong'}
      </p>
    </div>
    {status === 'failed' && (
      <div className="space-y-3 pl-8">
        <p className="text-sm text-content-secondary">
          We couldn't complete the deletion request. Your organization was not modified.
        </p>
        <div className="flex gap-2">
          <Button variant="destructive" size="sm" onClick={handleRetry}>
            Try again
          </Button>
          <Button variant="ghost" size="sm" onClick={onClose}>
            Close
          </Button>
        </div>
        {retryCount >= 2 && (
          <p className="text-xs text-content-tertiary">
            If this persists, <a href="/support" className="underline">contact support</a>.
          </p>
        )}
      </div>
    )}
  </div>
)}
```

**Behavior**: After user confirms deletion:
1. Set step to 'processing', status to 'loading'
2. Call API (single request)
3. On success: advance to 'success' step
4. On failure: show error with retry button and "Close" (safe, org was not modified). After 2 retries, show "contact support" escalation.

#### 2. Org-level pending deletion banner
**File**: `apps/web/src/components/settings/org-deletion-banner.tsx` (NEW)

A persistent banner shown to ALL team members (not just owner) when org is pending deletion.

```tsx
'use client';

import { AlertTriangle, Clock } from 'lucide-react';
import { useOrg } from '@/hooks/use-org';
import { useOrgRole } from '@/hooks/use-org-role';
import { formatDistanceToNow } from 'date-fns';
import { Button } from '@/components/ui/button';
import Link from 'next/link';

export function OrgDeletionBanner() {
  const { org, owner } = useOrg(); // useOrg hook resolves owner name via JOIN
  const { role } = useOrgRole();

  if (!org || org.deletionStatus !== 'pending_deletion') return null;

  const deletesAt = org.deletionScheduledFor
    ? new Date(org.deletionScheduledFor)
    : null;

  const daysRemaining = deletesAt
    ? Math.max(0, Math.ceil((deletesAt.getTime() - Date.now()) / 86_400_000))
    : null;

  const isUrgent = daysRemaining !== null && daysRemaining <= 7;
  const isCritical = daysRemaining !== null && daysRemaining <= 1;

  const borderColor = isUrgent ? 'border-destructive/30' : 'border-warning/20';
  const bgColor = isUrgent ? 'bg-destructive/[0.04]' : 'bg-warning/[0.04]';
  const iconColor = isUrgent ? 'text-destructive' : 'text-warning';

  return (
    <div
      className={`border-b ${borderColor} ${bgColor} px-4 py-3`}
      role="alert"
      aria-live="assertive"
    >
      <div className="flex items-center gap-3">
        <Clock className={`h-4 w-4 ${iconColor} shrink-0`} />
        <div className="flex-1">
          <p className="text-sm text-content-primary">
            This organization is scheduled for permanent deletion
            {daysRemaining !== null && (
              <> — <strong>{isCritical ? 'less than 24 hours' : `${daysRemaining} days`}</strong> remaining</>
            )}.
            Existing data is preserved until then, but no new changes can be saved.
          </p>
        </div>
        {role === 'owner' ? (
          <Button variant="ghost" size="sm" asChild>
            <Link href="/settings/danger-zone">Cancel deletion</Link>
          </Button>
        ) : (
          <span className="text-xs text-content-tertiary shrink-0">
            Contact {owner?.name ?? 'the owner'} to cancel.
          </span>
        )}
      </div>
    </div>
  );
}
```

#### 3. Redesigned deletion-cancellation recovery
**File**: `apps/web/src/components/settings/deletion-pending-card.tsx`
**Changes**: After successful cancellation, show a persistent recovery banner instead of a toast.

```tsx
{showRecoveryBanner && (
  <div className="rounded-lg border border-success/20 bg-success/[0.04] p-4">
    <div className="flex items-start gap-3">
      <CheckCircle2 className="h-5 w-5 text-success mt-0.5" />
      <div className="space-y-2">
        <p className="text-sm font-medium">Organization restored</p>
        <p className="text-sm text-content-secondary">
          Your organization is no longer scheduled for deletion. Your subscription
          was cancelled as part of the deletion process and cannot be automatically restored.
          Reactivate to regain full access and restore paused rules.
        </p>
        <Button variant="primary" size="sm" asChild>
          <Link href="/settings/billing">Reactivate subscription</Link>
        </Button>
      </div>
    </div>
  </div>
)}

{/* Note: The deletion "consequences" step (1st step) must include this prominent warning: */}
{/* "Your subscription will be immediately cancelled and cannot be automatically restored.
    If you cancel the deletion later, you will need to resubscribe separately." */}
{/* This sets expectations BEFORE the user commits to deletion. */}
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- Processing step renders loading spinner during API call
- Deletion modal shows error with retry button on API failure
- After 2 retries, "contact support" escalation link appears
- OrgDeletionBanner renders for all roles when org is pending_deletion
- OrgDeletionBanner shows "Cancel deletion" link only for owners, owner name for non-owners
- OrgDeletionBanner uses warning style for 7+ days, destructive for <7 days
- Recovery banner appears after successful cancellation
- OrgDeletionBlockerAlert renders on ORG_PENDING_DELETION 403

#### Integration Tests:
- Full deletion flow: consequences → confirm → processing → success (E2E)
- Deletion flow with API failure: consequences → confirm → processing (error) → retry → success
- Team member POST while org pending → verify OrgDeletionBlockerAlert appears

### Success Criteria:

#### Automated Verification:
- [ ] Component tests pass
- [x] TypeScript compiles
- [ ] No visual regression

#### Manual Verification:
- [ ] Delete org → verify processing step with honest loading state
- [ ] Simulate API failure → verify retry button and "close safely" explanation
- [ ] As team member, view dashboard while org is pending deletion → verify banner with owner name and days remaining
- [ ] As team member, try to save → verify persistent inline alert (not toast) appears
- [ ] Cancel deletion → verify recovery banner with reactivation CTA (not a toast)
- [ ] Consequences step includes "subscription cannot be auto-restored" warning

#### Accessibility:
- [ ] OrgDeletionBanner `aria-live="assertive"` announces to screen readers
- [ ] Processing step loading spinner respects `prefers-reduced-motion`
- [ ] Deletion modal maintains focus trap during processing
- [ ] "Contact support" link meets 4.5:1 contrast ratio

---

## Phase 8: Frontend — Rule Re-Prioritization Sheet

### Overview
After the automatic downgrade disables excess rules (Phase 1), let users rearrange which rules are active within their plan limit. The automatic disabling (newest first) is the default, but users can swap which rules are active/paused at any time via this sheet. This is post-downgrade user agency, not pre-downgrade choice (since Phase 1 executes atomically via webhook before the user logs in).

### Implementation:

#### 1. RulePrioritizationSheet component
**File**: `apps/web/src/components/billing/rule-prioritization-sheet.tsx` (NEW)

A slide-over panel accessible from the rules page when `disabledByDowngrade` rules exist. Users can swap which rules are active within their plan limit — deactivating one active rule and reactivating a paused one. Entry point: "Rearrange active rules" link shown on the rules page header when downgrade-disabled rules exist.

```tsx
'use client';

import { useState } from 'react';
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { PLAN_LIMITS } from '@tinyops/shared';

interface Rule {
  id: string;
  name: string;
  mode: string;
  triggerType: string;
}

interface Props {
  open: boolean;
  onClose: () => void;
  rules: Rule[];
  plan: string;
  onSave: (keepIds: string[]) => Promise<void>;
}

export function RulePrioritizationSheet({ open, onClose, rules, plan, onSave }: Props) {
  const limit = PLAN_LIMITS[plan as keyof typeof PLAN_LIMITS]?.maxRules ?? 5;
  const [selected, setSelected] = useState<Set<string>>(
    new Set(rules.filter((r) => r.mode !== 'disabled').slice(0, limit).map((r) => r.id)),
  );
  const [saving, setSaving] = useState(false);

  const toggle = (id: string) => {
    const next = new Set(selected);
    if (next.has(id)) {
      next.delete(id);
    } else if (next.size < limit) {
      next.add(id);
    }
    setSelected(next);
  };

  const pausedCount = rules.length - selected.size;

  return (
    <Sheet open={open} onOpenChange={onClose}>
      <SheetContent side="right" className="w-full sm:w-[420px]">
        <SheetHeader>
          <SheetTitle>Rearrange active rules</SheetTitle>
        </SheetHeader>
        <div className="space-y-4 mt-4">
          <p className="text-sm text-content-secondary">
            Your {plan} plan supports up to {limit} active rules.
            Select which rules to keep active (up to {limit}).
          </p>
          <div className="space-y-2 max-h-[60vh] overflow-y-auto">
            {rules.map((rule) => (
              <label
                key={rule.id}
                className={cn(
                  'flex items-center gap-3 rounded-lg border p-3 cursor-pointer transition-colors',
                  selected.has(rule.id)
                    ? 'border-accent/30 bg-accent/[0.04]'
                    : 'border-edge bg-surface-secondary/30',
                )}
              >
                <Checkbox
                  checked={selected.has(rule.id)}
                  onCheckedChange={() => toggle(rule.id)}
                  disabled={!selected.has(rule.id) && selected.size >= limit}
                />
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-medium truncate">{rule.name}</p>
                  <p className="text-xs text-content-tertiary capitalize">
                    {rule.triggerType.replace('_', ' ')}
                  </p>
                </div>
              </label>
            ))}
          </div>
          <div className="flex items-center justify-between pt-2 border-t border-edge">
            <span className="text-sm text-content-secondary">
              {selected.size} of {limit} selected
            </span>
            <Button
              variant="primary"
              disabled={selected.size === 0 || selected.size > limit}
              loading={saving}
              onClick={async () => {
                setSaving(true);
                await onSave(Array.from(selected));
                setSaving(false);
                onClose();
              }}
            >
              Keep {selected.size} active, pause {pausedCount}
            </Button>
          </div>
        </div>
      </SheetContent>
    </Sheet>
  );
}
```

#### 2. API endpoint for user-chosen rule prioritization
**File**: `apps/api/src/modules/rules/rules.controller.ts`
**Changes**: Add `POST /rules/prioritize` endpoint.

```typescript
@Post('prioritize')
@UseGuards(JwtGuard, RoleFreshnessGuard, OrgGuard, RolesGuard)
@Roles('owner', 'admin')
async prioritizeRules(
  @Body() body: { keepIds: string[] },
  @Req() req: AuthenticatedRequest,
) {
  return this.rulesService.prioritizeForDowngrade(req.user.orgId, body.keepIds);
}
```

#### 3. Service method for prioritization
**File**: `apps/api/src/modules/rules/rules.service.ts`
**Changes**: Add `prioritizeForDowngrade` method.

```typescript
async prioritizeForDowngrade(orgId: string, keepIds: string[]): Promise<void> {
  const db = getDb();
  const [org] = await db
    .select({ plan: organizations.plan })
    .from(organizations)
    .where(eq(organizations.id, orgId))
    .limit(1);

  const plan = (org?.plan ?? 'free') as PlanType;
  const limit = PLAN_LIMITS[plan].maxRules;

  if (keepIds.length > limit) {
    throw new AppException({
      code: ErrorCode.VALIDATION_FAILED,
      message: `Cannot keep more than ${limit} rules on the ${plan} plan.`,
      status: HttpStatus.BAD_REQUEST,
    });
  }

  if (keepIds.length === 0) {
    throw new AppException({
      code: ErrorCode.VALIDATION_FAILED,
      message: 'Must keep at least 1 rule active.',
      status: HttpStatus.BAD_REQUEST,
    });
  }

  await db.transaction(async (tx) => {
    // 1. Re-enable rules IN keepIds that were previously downgrade-disabled (swap in)
    // Batch by previousMode to satisfy QR-001 (no sequential per-rule updates)
    const rulesToRestore = await tx
      .select()
      .from(rules)
      .where(
        and(
          eq(rules.orgId, orgId),
          eq(rules.disabledByDowngrade, true),
          inArray(rules.id, keepIds),
        ),
      )
      .limit(500);

    const restoreGroups = new Map<string, string[]>();
    for (const rule of rulesToRestore) {
      const targetMode = rule.previousMode ?? RULE_MODES.OBSERVE;
      const group = restoreGroups.get(targetMode) ?? [];
      group.push(rule.id);
      restoreGroups.set(targetMode, group);
    }

    for (const [targetMode, ids] of restoreGroups) {
      await tx
        .update(rules)
        .set({
          mode: targetMode,
          enabled: true,
          disabledByDowngrade: false,
          previousMode: null,
          updatedAt: new Date(),
        })
        .where(inArray(rules.id, ids));
    }

    // 2. Disable active rules NOT in keepIds (swap out)
    const activeRules = await tx
      .select()
      .from(rules)
      .where(
        and(
          eq(rules.orgId, orgId),
          sql`${rules.mode} != ${RULE_MODES.DISABLED}`,
          not(inArray(rules.id, keepIds)),
        ),
      )
      .limit(500);

    if (activeRules.length > 0) {
      const modeGroups = new Map<string, typeof activeRules>();
      for (const rule of activeRules) {
        const group = modeGroups.get(rule.mode) ?? [];
        group.push(rule);
        modeGroups.set(rule.mode, group);
      }

      for (const [mode, group] of modeGroups) {
        const ids = group.map((r) => r.id);
        await tx
          .update(rules)
          .set({
            previousMode: mode,
            mode: RULE_MODES.DISABLED,
            enabled: false,
            disabledByDowngrade: true,
            updatedAt: new Date(),
          })
          .where(inArray(rules.id, ids));
      }
    }
  });
}
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- RulePrioritizationSheet: Cannot select more than limit
- RulePrioritizationSheet: Save button disabled when selection count is 0 or > limit
- RulePrioritizationSheet: Allows selecting fewer than limit (flexible, not exact)
- RulePrioritizationSheet: Shows confirmation toast after save
- `prioritizeForDowngrade`: Disables rules NOT in keepIds
- `prioritizeForDowngrade`: Throws when keepIds > limit
- `prioritizeForDowngrade`: Sets `disabledByDowngrade` and `previousMode` correctly
- `prioritizeForDowngrade`: Restores previously paused rules that are now in keepIds

#### Integration Tests:
- `POST /rules/prioritize` with valid keepIds → verify correct rules disabled and selected ones active
- `POST /rules/prioritize` with too many keepIds → verify 400 error

### Success Criteria:

#### Automated Verification:
- [ ] Component tests pass
- [ ] API tests pass
- [x] TypeScript compiles

#### Manual Verification:
- [ ] After downgrade, visit rules page → verify "Rearrange active rules" link in header
- [ ] Open sheet → select rules to keep → verify remaining are disabled with `disabledByDowngrade`
- [ ] Verify sheet allows selecting 1 to limit (flexible, not exact match)
- [ ] After save → verify toast confirmation "Rules updated. N rules paused, M active."
- [ ] Verify sheet is accessible (Tab navigation, Space toggle, focus trap)

#### Accessibility:
- [ ] Sheet responsive at mobile widths (w-full sm:w-[420px])
- [ ] Checkbox labels have adequate touch targets (min 44px height via wrapper)
- [ ] Focus trapped within sheet, returned on close

---

## Phase 9: Frontend — Billing Activity Timeline

### Overview
Add a "Billing activity" section in Settings > Billing showing plan changes, payment failures, and subscription events with dates and context.

### Implementation:

#### 1. API endpoint for billing events
**File**: `apps/api/src/modules/billing/billing.controller.ts`
**Changes**: Add `GET /billing/events` endpoint.

```typescript
@Get('events')
@UseGuards(JwtGuard, RoleFreshnessGuard, OrgGuard, RolesGuard)
@Roles('owner', 'admin', 'billing')
async getBillingEvents(
  @Req() req: AuthenticatedRequest,
  @Query('limit') limit?: string,
  @Query('offset') offset?: string,
) {
  return this.billingService.getBillingEvents(
    req.user.orgId,
    Math.min(Number(limit) || 20, 50),
    Number(offset) || 0,
  );
}
```

#### 2. Service method (ALREADY EXISTS)
**File**: `apps/api/src/modules/billing/billing.service.ts` (line 875)
**Note**: `getBillingEvents(orgId, cursor?)` already exists with cursor-based pagination. The controller endpoint above should adapt to use the existing cursor pattern:

```typescript
@Get('events')
@UseGuards(JwtGuard, RoleFreshnessGuard, OrgGuard, RolesGuard)
@Roles('owner', 'admin', 'billing')
async getBillingEvents(
  @Req() req: AuthenticatedRequest,
  @Query('cursor') cursor?: string,
) {
  return this.billingService.getBillingEvents(
    req.user.orgId,
    cursor ? Number(cursor) : undefined,
  );
}
```

#### 3. BillingActivityTimeline component
**File**: `apps/web/src/components/billing/billing-activity-timeline.tsx` (NEW)

```tsx
'use client';

import { useBillingEvents } from '@/hooks/use-billing-events';
import { formatDistanceToNow } from 'date-fns';
import {
  CreditCard,
  ArrowDownCircle,
  ArrowUpCircle,
  XCircle,
  CheckCircle2,
} from 'lucide-react';

const EVENT_ICONS: Record<string, React.ElementType> = {
  'subscription.deleted': ArrowDownCircle,
  'subscription.created': ArrowUpCircle,
  'payment.failed': XCircle,
  'payment.succeeded': CheckCircle2,
};

export function BillingActivityTimeline() {
  const { events, isLoading } = useBillingEvents();

  if (isLoading) {
    return (
      <div className="space-y-1">
        <h3 className="text-sm font-medium text-content-primary mb-3">Billing activity</h3>
        <div className="space-y-3">
          {[1, 2, 3].map((i) => (
            <div key={i} className="flex gap-3 py-2 animate-pulse">
              <div className="h-4 w-4 rounded-full bg-surface-secondary" />
              <div className="space-y-1.5 flex-1">
                <div className="h-3.5 w-3/4 rounded bg-surface-secondary" />
                <div className="h-3 w-1/4 rounded bg-surface-secondary" />
              </div>
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (!events?.length) {
    return (
      <div className="space-y-1">
        <h3 className="text-sm font-medium text-content-primary mb-3">Billing activity</h3>
        <p className="text-sm text-content-tertiary">
          Plan changes, payments, and subscription events will appear here.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-1">
      <h3 className="text-sm font-medium text-content-primary mb-3">
        Billing activity
      </h3>
      <div className="space-y-0">
        {events.map((event, i) => {
          const Icon = EVENT_ICONS[event.eventType] ?? CreditCard;
          return (
            <div key={event.id} className="flex gap-3 py-2">
              <div className="flex flex-col items-center">
                <Icon className="h-4 w-4 text-content-tertiary shrink-0 mt-0.5" />
                {i < events.length - 1 && (
                  <div className="w-px flex-1 bg-edge mt-1" />
                )}
              </div>
              <div className="flex-1 min-w-0 pb-2">
                <p className="text-sm text-content-primary">{event.description}</p>
                <p className="text-xs text-content-tertiary">
                  {formatDistanceToNow(new Date(event.createdAt), { addSuffix: true })}
                </p>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
```

#### 4. Add to billing settings page
**File**: `apps/web/src/app/(dashboard)/settings/billing/page.tsx` (or relevant layout)
**Changes**: Add `<BillingActivityTimeline />` at the bottom of the billing settings page.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- BillingActivityTimeline renders events with correct icons
- BillingActivityTimeline handles empty state (no render)
- API returns events sorted by createdAt desc with limit

#### Integration Tests:
- `GET /billing/events` returns correct events for org with pagination

### Success Criteria:

#### Automated Verification:
- [ ] Component tests pass
- [ ] API endpoint test passes
- [x] TypeScript compiles

#### Manual Verification:
- [ ] Navigate to billing settings → verify timeline shows recent events
- [ ] Trigger a billing event → verify it appears in timeline

---

## Phase 10: Admin Reconciliation Panel

### Overview
Surface the existing reconciliation logic as a UI panel for admin/support users, showing Stripe vs DB mismatches with one-click resolution.

### Implementation:

#### 1. API endpoint for reconciliation status
**File**: `apps/api/src/modules/billing/billing.controller.ts`
**Changes**: Add admin-only endpoints.

```typescript
@Get('admin/reconciliation')
@UseGuards(JwtGuard, SuperAdminGuard)
async getReconciliationStatus() {
  return this.billingService.getReconciliationMismatches();
}

@Post('admin/reconciliation/resolve')
@UseGuards(JwtGuard, SuperAdminGuard)
async resolveReconciliation(@Body() body: { orgId: string; action: string }) {
  return this.billingService.resolveReconciliationMismatch(body.orgId, body.action);
}
```

#### 2. Service methods
**File**: `apps/api/src/modules/billing/billing.service.ts`
**Changes**: Add reconciliation query methods (extract logic from the CLI script).

```typescript
async getReconciliationMismatches() {
  const db = getDb();
  const stripe = getStripe();

  const orgsWithSubs = await db
    .select({
      id: organizations.id,
      name: organizations.name,
      plan: organizations.plan,
      paymentStatus: organizations.paymentStatus,
      stripeSubscriptionId: organizations.stripeSubscriptionId,
    })
    .from(organizations)
    .where(isNotNull(organizations.stripeSubscriptionId))
    .limit(200);

  const mismatches: Array<{
    orgId: string;
    orgName: string;
    dbStatus: string;
    stripeStatus: string;
    action: string;
    detectedAt: string;
  }> = [];

  const throttle = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const startTime = Date.now();
  const MAX_DURATION_MS = 60_000; // QR-010: total timeout for Stripe loop

  for (const org of orgsWithSubs) {
    if (Date.now() - startTime > MAX_DURATION_MS) {
      log.warn({ checked: orgsWithSubs.indexOf(org), total: orgsWithSubs.length }, 'Reconciliation loop timed out — partial results');
      break;
    }
    await throttle(100); // Rate limit: max 10 req/s to stay well under Stripe's 100 req/s limit
    try {
      const sub = await stripe.subscriptions.retrieve(org.stripeSubscriptionId!);
      const dbStatus = org.paymentStatus ?? 'active';

      if (sub.status === 'past_due' && dbStatus === 'active') {
        mismatches.push({
          orgId: org.id,
          orgName: org.name,
          dbStatus,
          stripeStatus: sub.status,
          action: 'set_past_due',
          detectedAt: new Date().toISOString(),
        });
      } else if (
        (sub.status === 'unpaid' || sub.status === 'canceled') &&
        dbStatus === 'active'
      ) {
        mismatches.push({
          orgId: org.id,
          orgName: org.name,
          dbStatus,
          stripeStatus: sub.status,
          action: 'set_unpaid',
          detectedAt: new Date().toISOString(),
        });
      }
    } catch (err) {
      log.warn({ orgId: org.id, err }, 'Failed to check Stripe status for reconciliation');
    }
  }

  return { mismatches, checkedAt: new Date().toISOString(), total: orgsWithSubs.length };
}

async resolveReconciliationMismatch(orgId: string, action: string) {
  const db = getDb();

  if (action === 'set_past_due') {
    await db
      .update(organizations)
      .set({
        paymentStatus: 'past_due',
        paymentFailedAt: new Date(),
        paymentFailAttempts: 1,
        updatedAt: new Date(),
      })
      .where(eq(organizations.id, orgId));
  } else if (action === 'set_unpaid') {
    await db
      .update(organizations)
      .set({
        paymentStatus: 'unpaid',
        updatedAt: new Date(),
      })
      .where(eq(organizations.id, orgId));
  }

  // Notify org owner of the reconciliation fix
  const [org] = await db
    .select({ ownerId: organizations.ownerId, name: organizations.name })
    .from(organizations)
    .where(eq(organizations.id, orgId))
    .limit(1);

  if (org) {
    await this.notificationsService.notify({
      orgId,
      category: 'billing',
      title: 'Billing status corrected',
      body: `We detected and corrected a billing status discrepancy for ${org.name}. Your account now shows the correct status.`,
      actionUrl: '/settings/billing',
      resourceType: 'organization',
      resourceId: orgId,
      severity: 'info',
      recipients: [{ userId: org.ownerId, email: '', role: 'owner' }],
    }).catch((err) => log.error({ err }, 'Failed to notify owner of reconciliation fix'));

    await this.logBillingEvent(
      orgId,
      'reconciliation.resolved',
      `Billing status reconciled: ${action}`,
    );
  }

  return { resolved: true };
}

async notifyReconciliationMismatches(mismatches: Array<{ orgId: string; orgName: string; dbStatus: string; stripeStatus: string }>) {
  const summary = mismatches.slice(0, 5).map((m) => `${m.orgName}: DB=${m.dbStatus}, Stripe=${m.stripeStatus}`).join('\n');

  // Notify the first mismatch org's owner as a representative alert
  // In production, route to a dedicated admin notification channel
  await this.notificationsService.notify({
    orgId: mismatches[0].orgId,
    category: 'system-alert',
    title: `Billing reconciliation: ${mismatches.length} mismatch${mismatches.length > 1 ? 'es' : ''} detected`,
    body: summary,
    actionUrl: '/admin/reconciliation',
    resourceType: 'system',
    resourceId: 'reconciliation',
    severity: 'warning',
    recipients: [], // Admin-only: routed via system notification channel config
  });
}
```

#### 3. Daily reconciliation cron job
**File**: `apps/api/src/modules/billing/billing-reconciliation.cron.ts` (NEW)

```typescript
import { Injectable } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { BillingService } from './billing.service';
import { log } from '@/lib/logger';

@Injectable()
export class BillingReconciliationCron {
  constructor(private billingService: BillingService) {}

  @Cron(CronExpression.EVERY_DAY_AT_3AM)
  async reconcile() {
    log.info('Running daily billing reconciliation');
    const result = await this.billingService.getReconciliationMismatches();

    if (result.mismatches.length > 0) {
      log.warn(
        { count: result.mismatches.length, mismatches: result.mismatches },
        'Billing reconciliation found mismatches',
      );

      // Notify admins via billing service (which has NotificationsService injected)
      await this.billingService.notifyReconciliationMismatches(result.mismatches)
        .catch((err) => log.error({ err }, 'Failed to notify admins of reconciliation mismatches'));
    } else {
      log.info('Billing reconciliation: all healthy');
    }
  }
}
```

#### 4. Enhanced audit trail for deletion pipeline
**File**: `apps/api/src/modules/organizations/organizations.service.ts`
**Changes**: Log each sub-operation as a distinct audit event.

In `initiateOrgDeletion`, after each step succeeds:
```typescript
await this.auditWriter.write({
  orgId, actorId: userId,
  action: 'org.deletion.db_marked',
  resourceType: 'organization', resourceId: orgId, resourceName: org.name,
  metadata: { scheduledFor: deletesAt.toISOString() },
});

// After Stripe cancellation:
await this.auditWriter.write({
  orgId, actorId: userId,
  action: 'org.deletion.stripe_cancelled',
  resourceType: 'organization', resourceId: orgId, resourceName: org.name,
  metadata: null,
});

// After notifications:
await this.auditWriter.write({
  orgId, actorId: userId,
  action: 'org.deletion.team_notified',
  resourceType: 'organization', resourceId: orgId, resourceName: org.name,
  metadata: { memberCount: memberUsers.length },
});
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `getReconciliationMismatches`: Detects past_due mismatch
- `getReconciliationMismatches`: Detects unpaid/canceled mismatch
- `getReconciliationMismatches`: Skips healthy orgs
- `resolveReconciliationMismatch`: Updates correct fields for each action
- Cron job triggers reconciliation

#### Integration Tests:
- `GET /billing/admin/reconciliation` returns mismatches for test data
- `POST /billing/admin/reconciliation/resolve` fixes mismatch

### Success Criteria:

#### Automated Verification:
- [ ] Unit tests pass
- [ ] Integration tests pass
- [x] TypeScript compiles
- [ ] Cron registers correctly

#### Manual Verification:
- [ ] Create intentional mismatch in test env → verify reconciliation detects it
- [ ] Use resolve endpoint → verify mismatch cleared
- [ ] Check daily cron fires and logs results

---

## Testing Strategy

Tests are integrated into each phase above using TDD. Summary:

| Phase | Unit Tests | Integration Tests |
|-------|-----------|-------------------|
| 1 - Billing Transaction | 4 | 2 |
| 2 - Deletion Reorder | 5 | 3 |
| 3 - Execution Safety Net | 5 | 2 |
| 4 - Org Deletion Guard | 6 | 3 |
| 5 - Webhook Queue | 3 | 1 |
| 6 - Rules Downgrade UI | 5 | 1 |
| 7 - Deletion Flow UI | 6 | 2 |
| 8 - Rule Prioritization | 5 | 2 |
| 9 - Billing Timeline | 3 | 1 |
| 10 - Admin Reconciliation | 5 | 2 |
| **Total** | **47** | **19** |

## Performance Considerations

- **Phase 1**: Transaction wraps 2-3 queries that were already sequential — negligible overhead
- **Phase 3**: `checkRulePlanCompliance` uses a per-org plan cache (30s TTL, implemented in `getOrgPlanCached`) to avoid extra DB queries on hot path. Only runs full rule-count check when org plan is 'free' (unlimited plans short-circuit)
- **Phase 5**: BullMQ introduces ~10ms latency for webhook processing. Per-org Redis lock (`SETNX` with 30s TTL) adds negligible overhead. Lock contention causes BullMQ retry (exponential backoff) — acceptable since webhook ordering matters more than speed. Feature-flagged deployment allows rollback. Queue-add failure gracefully falls back to inline processing.
- **Phase 10**: Reconciliation hits Stripe API for each org with a subscription. Rate-limited with 100ms throttle per request (implemented in `getReconciliationMismatches`). Runs at 3 AM UTC to avoid peak traffic.

## Quality Rules Compliance (REQUIRED)

| Rule | Relevant? | How Satisfied |
|------|-----------|---------------|
| QR-001: No sequential loop updates | Yes | Phase 1: Rule disabling uses `inArray()` batch per mode group. Phase 3: Single update per rule (only on inconsistency — not a loop). Phase 8: Both restore and disable paths grouped by mode, batch updated via `inArray()`. |
| QR-002: All queries must have limits | Yes | All new queries include `.limit()` — Phase 1: limit(500), Phase 3: limit(maxRules), Phase 9: limit(50), Phase 10: limit(200) |
| QR-003: No raw parseInt | Yes | Phase 9: Uses `Number(limit) \|\| 20` with `Math.min()` cap, not raw parseInt |
| QR-004: JSONB columns must have typed access | No | No new JSONB column access |
| QR-005: Rate limiting must fail closed | No | No new rate limiting logic |
| QR-006: Dedup/idempotency must respect TTL | Yes | Phase 5: BullMQ jobId dedup uses event.id (permanent, inherent). Existing Redis dedup unchanged. |
| QR-007: Token validation format check | No | No new token handling |
| QR-008: Public endpoints must have rate limiting | No | No new public endpoints (webhook endpoint already exists) |
| QR-009: Fire-and-forget must have error logging | Yes | Phase 3: notification `.catch((err) => log.error(...))`. Phase 2: notification failures caught and logged. |
| QR-010: Loops/waits must have timeouts | Yes | Phase 5: Processor lock has 30s TTL. Phase 10: Stripe reconciliation loop has 60s total timeout (`MAX_DURATION_MS`) — breaks with partial results if exceeded. |
| QR-011: DB commit must not precede fallible side-effects | Yes | **This is the rule being fixed.** Phase 1: transaction wraps both. Phase 2: DB first with compensation. |
| QR-012: No hardcoded string literals | Yes | All modes use `RULE_MODES.DISABLED` constant. Plan types use `PlanType`. Status strings use schema-defined values. |
| QR-013: Use centralized config | No | No new env access — all existing config patterns |
| QR-014: Never conflate distinct states | Yes | Phase 2: Separate `'pending_deletion'` vs `'active'` status. Phase 4: Distinct error code `'ORG_PENDING_DELETION'` vs `'ACCOUNT_PENDING_DELETION'`. |
| QR-015: Bulk-load before loop | Yes | Phase 1: All rules loaded before grouping/updating. Phase 3: Allowed rules loaded in one query. Phase 10: All orgs loaded before Stripe loop. |

## Deployment Ordering

While each phase is independently shippable, some phases have deployment dependencies:
- **Phase 1 MUST precede Phases 6 and 8** in production: Phases 6/8 display `disabledByDowngrade` badges and the re-prioritization sheet. Without Phase 1 setting the flag atomically, these frontend components would never render.
- **Phase 4 MUST be deployed alongside Phase 7** (or Phase 7 after Phase 4): The `OrgDeletionBlockerAlert` component (Phase 7) catches the 403 error from the guard (Phase 4). Without the frontend handler, users see a generic error.
- **Phase 5** uses a feature flag (`WEBHOOK_QUEUE_ENABLED`) for safe rollout — can deploy independently.

## Migration Notes

- **No new database migrations required** — all columns used (`disabledByDowngrade`, `previousMode`, `deletionStatus`, `deletionScheduledFor`) already exist in schema
- **New BullMQ queue**: `stripe-webhooks` — requires registration in billing module (feature-flagged rollout)
- **New cron job**: `BillingReconciliationCron` — runs daily at 3 AM UTC
- **Backward compatible**: All changes are additive to existing behavior. The transaction wrapper makes the existing non-atomic flow atomic. The guard is additive. No breaking API changes.

## References

- Original issue: GitHub #341
- Quality rules: `docs/context/quality-rules.md`
- Audit baseline: `docs/context/audit-baseline.md`
- Dev workflow: `docs/context/dev-workflow.md`
- Related issues: #298 (N+1 billing updates), #300 (Stripe dedup TTL), #304 (silent failures)
- Similar patterns: `deletion-status.guard.ts` (user-level guard pattern to replicate for org-level)
