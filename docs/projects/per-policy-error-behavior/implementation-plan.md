## AI Context Summary

- **Purpose**: Add per-policy error behavior setting (fail-open vs fail-closed) so teams can choose what happens when policy evaluation fails
- **Use When**: Implementing issue #317, modifying enforcement error handling, or adding error behavior UI
- **Key Components**: policies schema, enforcement.service.ts catch block, error-behavior-picker component, policy-schema validation, email template
- **Critical Dependencies**: Existing circuit breaker, policyOverrides system, postCommitStatus helper, EnforcementPicker pattern
- **Common Patterns**: Drizzle schema + migration, Zod validation enum, radio card picker component, enforcement service status posting
- **Related Files**: enforcement.service.ts:295-323, policies.ts:28, policy-schema.ts:14, overrides.service.ts, enforcement-picker.tsx

# Per-Policy Error Behavior Implementation Plan

**Issue**: #317 — Per-policy error behavior preference (fail-open vs fail-closed)
**Branch**: `feature/issue-317`

## Skills To Be Used

- **manage-tests**: Use when implementing test files in Phase 1 and Phase 2

## Overview

Currently all policies fail-open on error (auto-pass). This feature adds a per-policy `errorBehavior` setting with three modes:
- **`auto_pass`** (default) — Current behavior. PRs continue unblocked.
- **`require_manual`** — Post `pending` status. A team member must manually approve via the existing override system.
- **`block`** — Post `failure` status. PR is blocked until the policy evaluates successfully.

Safety rails ensure `block` mode cannot permanently freeze an org: the circuit breaker always wins, and a "clear stuck PRs" action allows recovery.

## Current State Analysis

### Key Discoveries:
- **Catch block** at `enforcement.service.ts:295-323` always sets `passed: true` and posts `state: 'success'`
- **Circuit breaker** (`enforcement.service.ts:682-715`) auto-pauses at 80% failure rate (5+ evals in 1 hour), 30-min cooldown
- **Override system** (`overrides.service.ts:16-74`) creates pending override, requires different user to approve, 24-hour expiry, posts GitHub status on approval
- **EnforcementPicker** (`enforcement-picker.tsx`) uses radio card grid with icon + label + description — pattern to follow
- **Policy schema** (`policy-schema.ts:14`) uses `z.enum(['advisory', 'warn', 'block'])` for enforcement — same pattern for error behavior
- **Email template** (`policy-evaluation-error.tsx:65`) explicitly says "Configurable fail-closed enforcement is coming soon" — must update
- **Shared types** (`policy.ts:4`) defines `EnforcementLevel` type — add `ErrorBehavior` alongside it
- **Policy creation** (`policies.service.ts:64-80`) uses explicit field assignment in `.values()` — must add `errorBehavior` field explicitly
- **Policy update** (`policies.service.ts:193-211`) uses `...input` spread — new field flows through automatically
- **postCommitStatus** (`enforcement.service.ts:616-633`) is a `private` method — need a public wrapper for external callers
- **OverridesService** is NOT injected into `EnforcementService` — must add as constructor dependency
- **Override `requestedBy`** is nullable UUID — use `null` for system-initiated overrides (bypasses self-approval check)
- **Override approval context**: posts on `TinyOps/override` — must ALSO post on `TinyOps/${slug}` to clear the original pending/failure status
- **Self-approval check** in `overrides.service.ts:93` blocks owner from approving their own override — system-initiated overrides must use `requestedBy: null` to bypass
- **Policy detail tabs**: overview, evaluations, overrides, settings (no "health" tab exists)

## What We're NOT Doing

- Plan-gating error behavior modes to paid tiers (deferred — evaluate after adoption data)

---

## Implementation Approach

**Phase 1** delivers the core feature with safety rails: DB column, enforcement logic, UI picker with progressive disclosure, API validation, email update, circuit breaker precedence, clear-stuck-PRs with frontend surface, and recovery guidance.

**Phase 2** delivers operational polish: org-level emergency bypass banner, `require_manual` auto-timeout, policy list badges/filter, simulation preview, and notification batching.

Both phases ship in one PR.

---

## Phase 1: Core Feature + Safety Rails

### Overview
Add the `error_behavior` column, update the enforcement catch block to respect it, build the UI picker with proper accessibility and progressive disclosure, ensure the circuit breaker always takes precedence over `block` mode, and provide recovery paths.

---

### 1.1 Database Schema

**File**: `packages/db/src/schema/policies.ts`
**Changes**: Add `errorBehavior` column after `enforcementLevel` (line 28)

```typescript
errorBehavior: varchar('error_behavior', { length: 20 }).notNull().default('auto_pass'),
```

**Migration**: Generate with `drizzle-kit generate`, then apply with `db:migrate`.

---

### 1.2 Shared Types & Validation

**File**: `packages/shared/src/types/policy.ts`
**Changes**: Add `ErrorBehavior` type (after line 4) and `errorBehavior` field to `Policy` interface

```typescript
export type ErrorBehavior = 'auto_pass' | 'require_manual' | 'block';
```

Add to `Policy` interface (after `enforcementLevel`):
```typescript
errorBehavior: ErrorBehavior;
```

Ensure `ErrorBehavior` is exported from `packages/shared/src/index.ts` (already re-exports all from `./types/policy`).

**File**: `packages/shared/src/validation/policy-schema.ts`
**Changes**: Add enum and field to both create/update schemas

```typescript
export const errorBehaviorEnum = z.enum(['auto_pass', 'require_manual', 'block']);
```

Add to `createPolicySchema` (after `enforcementLevel`):
```typescript
errorBehavior: errorBehaviorEnum.default('auto_pass'),
```

Add to `updatePolicySchema` (after `enforcementLevel`):
```typescript
errorBehavior: errorBehaviorEnum.optional(),
```

---

### 1.3 Backend: Dependency Injection Setup

**File**: `apps/api/src/modules/policies/enforcement.service.ts`
**Changes**: Add `OverridesService` as a constructor dependency.

Add to constructor parameters:
```typescript
private readonly overridesService: OverridesService,
```

Add imports at top:
```typescript
import { OverridesService } from './overrides.service';
import { desc, inArray } from 'drizzle-orm';
```

Update the drizzle-orm import (line 6) to include `desc` and `inArray`:
```typescript
import { eq, and, gte, sql, desc, inArray } from 'drizzle-orm';
```

Verify no circular dependency: `OverridesService` depends on `IntegrationsService` (not `EnforcementService`), so injection is safe. Confirmed in `policies.module.ts` that `OverridesService` is already in providers and exports.

**File**: `apps/api/src/modules/policies/policies.module.ts`
**Changes**: Ensure `OverridesService` is listed in providers and available for injection into `EnforcementService` (already confirmed present).

---

### 1.4 Backend: Enforcement Service Error Handling

**File**: `apps/api/src/modules/policies/enforcement.service.ts`
**Changes**: Replace the catch block (lines 295-323) with mode-aware logic

The new catch block:

```typescript
} catch (err) {
  log.error({ policySlug: policy.slug, err }, 'Policy evaluation error');
  const errorBehavior = policy.errorBehavior ?? 'auto_pass';
  const enforcementLevel = policy.enforcementLevel as EnforcementLevel;

  // Circuit breaker always wins — prevent indefinite blocking
  let circuitOpen = false;
  try {
    circuitOpen = await this.checkCircuitBreaker(policy);
  } catch (cbErr) {
    log.error({ err: cbErr, policyId: policy.id }, 'Circuit breaker check failed in error handler');
  }

  // Determine effective behavior (circuit breaker downgrades block → require_manual)
  const effectiveBehavior = (errorBehavior === 'block' && circuitOpen)
    ? 'require_manual'
    : errorBehavior;

  const passed = effectiveBehavior === 'auto_pass';
  const statusPosted = this.determineErrorStatusState(effectiveBehavior);

  let evaluationId: string | undefined;
  try {
    const db = getDb();
    const [inserted] = await db.insert(policyEvaluations).values({
      orgId,
      policyId: policy.id,
      repo,
      prNumber,
      sha,
      passed,
      status: 'error',
      enforcementLevel,
      conditionResults: [] as unknown as ConditionEvalResult[],
      statusPosted,
      errorMessage: err instanceof Error ? err.message : String(err),
      durationMs: Date.now() - evalStart,
    }).returning({ id: policyEvaluations.id });
    evaluationId = inserted?.id;
  } catch (insertErr) {
    log.error({ err: insertErr }, 'Failed to insert error eval row');
  }

  failureErrors.set(policy.id, err instanceof Error ? err.message : String(err));

  try {
    await this.policiesService.incrementErrorCount(policy.id);
    await this.postErrorBehaviorStatus(
      orgId, repo, sha, policy.slug, policy.id, effectiveBehavior,
    );

    // For require_manual: create an override request so a team member can approve
    if (effectiveBehavior === 'require_manual' && evaluationId) {
      await this.createErrorOverrideRequest(orgId, policy.id, evaluationId, repo, prNumber, sha, err);
    }
  } catch (postErr) {
    log.error({ err: postErr, policyId: policy.id }, 'Failed to post error status');
  }
}
```

**New helper method** — `determineErrorStatusState`:

Since the validation guard (1.7) guarantees `block` error behavior is only set when enforcement is `block`, no need for enforcement-level branching. This avoids dead code and QR-014 violations:

```typescript
private determineErrorStatusState(behavior: ErrorBehavior): 'failure' | 'pending' | 'success' {
  switch (behavior) {
    case 'block':
      return 'failure';
    case 'require_manual':
      return 'pending';
    case 'auto_pass':
      return 'success';
  }
}
```

**New helper method** — `postErrorBehaviorStatus` (replaces `postFailOpenStatus` for error cases):

GitHub status descriptions include actionable guidance — not just what happened, but what to do. Uses `determineErrorStatusState` as single source of truth for state mapping:

```typescript
private readonly ERROR_DESCRIPTIONS: Record<'failure' | 'pending' | 'success', string> = {
  failure: 'Check failed — PR blocked. Ask an admin to clear at TinyOps.',
  pending: 'Check failed — awaiting team approval. Approve at TinyOps.',
  success: 'Auto-passed — could not evaluate (admin notified). PR is NOT blocked.',
};

private async postErrorBehaviorStatus(
  orgId: string,
  repo: string,
  sha: string,
  slug: string,
  policyId: string,
  behavior: ErrorBehavior,
) {
  const state = this.determineErrorStatusState(behavior);
  const description = this.ERROR_DESCRIPTIONS[state];
  // Link to overrides tab for require_manual (where approve action lives),
  // evaluations tab for block/auto_pass
  const tab = behavior === 'require_manual' ? 'overrides' : 'evaluations';

  await this.postCommitStatus(orgId, repo, sha, {
    state,
    context: `TinyOps/${slug}`,
    description,
    target_url: `${appConfig.frontendUrl}/policies/${policyId}?tab=${tab}`,
  });
}
```

**New helper method** — `createErrorOverrideRequest`:

Uses `requestedBy: null` for system-initiated overrides. The `requestedBy` column is nullable (confirmed in schema). This bypasses the self-approval check in `OverridesService.approve()` (line 93: `existing.requestedBy === approvedBy` — when `requestedBy` is null, this comparison is always false, allowing any admin to approve).

**Prerequisite**: Update the `requestOverride` method signature in `overrides.service.ts` (line 23) to accept `requestedBy: string | null`:
```typescript
async requestOverride(input: {
  orgId: string;
  policyId: string;
  evaluationId: string;
  repo: string;
  prNumber: number;
  sha: string;
  requestedBy: string | null;  // null = system-initiated
  requestReason: string;
}) {
```

The method accepts the evaluation ID directly (from the `.returning()` result of the DB insert above it) to avoid a re-query race condition. After creating the override, it emits a notification event so org admins are alerted.

```typescript
private async createErrorOverrideRequest(
  orgId: string,
  policyId: string,
  evaluationId: string,
  repo: string,
  prNumber: number,
  sha: string,
  err: unknown,
) {
  try {
    await this.overridesService.requestOverride({
      orgId,
      policyId,
      evaluationId,
      repo,
      prNumber,
      sha,
      requestedBy: null,
      requestReason: `Automatic: policy could not run check — ${err instanceof Error ? err.message : String(err)}`,
    });

    // Notify org admins that a system-initiated override needs approval
    this.eventEmitter.emit('notification.send', {
      orgId,
      type: 'override_approval_needed',
      metadata: { policyId, repo, prNumber, systemInitiated: true },
    });
  } catch (overrideErr) {
    log.error({ err: overrideErr, policyId }, 'Failed to create error override request');
  }
}
```

**Update `Override` TypeScript interface** in `packages/shared/src/types/policy.ts` (or wherever the override type is defined) to allow nullable `requestedBy`:
```typescript
requestedBy: string | null;
```

**Update override list UI** (`apps/web/src/components/policies/override-list.tsx`):
When `requestedBy` is null, display "System (auto-created)" with a distinct treatment:
```tsx
{override.requestedBy
  ? <UserAvatar userId={override.requestedBy} />
  : <span className="inline-flex items-center gap-1 text-2xs text-content-tertiary">
      <ShieldAlert className="h-3 w-3" /> System (evaluation error)
    </span>
}
```

**Modify `OverridesService.approve()`** — update the self-approval check to allow system-initiated overrides:

**File**: `apps/api/src/modules/policies/overrides.service.ts`
**Changes**: At line 93, update the self-approval check:

```typescript
// Allow approval of system-initiated overrides (requestedBy is null)
if (existing.requestedBy && existing.requestedBy === approvedBy) {
  throw new AppException({ code: 'FORBIDDEN', message: 'Cannot approve your own override request', status: HttpStatus.FORBIDDEN });
}
```

**Modify `OverridesService.approve()`** — additionally post status on the policy-slug context (not just `TinyOps/override`):

After the existing `set_commit_status` call (line 130-135), add a second status post using the policy slug to clear the original pending/failure status:

```typescript
// Also clear the policy-specific status (override posts on TinyOps/override,
// but the original error was posted on TinyOps/${slug})
const [policy] = await db
  .select({ slug: policies.slug })
  .from(policies)
  .where(eq(policies.id, updated.policyId))
  .limit(1);

if (policy) {
  await this.integrationsService.executeAction(orgId, 'github', 'set_commit_status', {
    sha: updated.sha,
    state: 'success',
    context: `TinyOps/${policy.slug}`,
    description: 'Override approved — error cleared.',
  }, { repo: updated.repo });
}
```

**New public method** — `clearErrorStatuses` (exposes status clearing for the controller):

```typescript
async clearErrorStatuses(
  orgId: string,
  repo: string,
  sha: string,
  slug: string,
) {
  await this.postCommitStatus(orgId, repo, sha, {
    state: 'success',
    context: `TinyOps/${slug}`,
    description: 'Error cleared — manually unblocked by admin.',
  });
}
```

**Timeout handler update** (`enforcement.service.ts:133-159`):

The timeout handler (lines 133-159) also represents a policy evaluation failure — it must respect `errorBehavior` identically to the catch block. Update the timeout block to use the same mode-aware logic:

```typescript
if (Date.now() > deadline) {
  const errorBehavior = policy.errorBehavior ?? 'auto_pass';
  let circuitOpen = false;
  try {
    circuitOpen = await this.checkCircuitBreaker(policy);
  } catch {
    // Default to non-circuit-breaker behavior if check fails
  }
  const effectiveBehavior = (errorBehavior === 'block' && circuitOpen)
    ? 'require_manual'
    : errorBehavior;
  const passed = effectiveBehavior === 'auto_pass';
  const statusPosted = this.determineErrorStatusState(effectiveBehavior);

  let timeoutEvalId: string | undefined;
  try {
    const db = getDb();
    const [inserted] = await db.insert(policyEvaluations).values({
      orgId,
      policyId: policy.id,
      repo,
      prNumber,
      sha,
      passed,
      status: 'timeout',
      enforcementLevel: policy.enforcementLevel as EnforcementLevel,
      conditionResults: [] as unknown as ConditionEvalResult[],
      statusPosted,
      errorMessage: `Evaluation timed out after ${EVALUATION_TIMEOUT_MS}ms`,
      durationMs: Date.now() - evalStart,
    }).returning({ id: policyEvaluations.id });
    timeoutEvalId = inserted?.id;
  } catch (insertErr) {
    log.error({ err: insertErr }, 'Failed to insert timeout eval row');
  }
  failureErrors.set(policy.id, `Evaluation timed out after ${EVALUATION_TIMEOUT_MS}ms`);
  try {
    await this.policiesService.incrementErrorCount(policy.id);
    await this.postErrorBehaviorStatus(orgId, repo, sha, policy.slug, policy.id, effectiveBehavior);
    if (effectiveBehavior === 'require_manual' && timeoutEvalId) {
      await this.createErrorOverrideRequest(orgId, policy.id, timeoutEvalId, repo, prNumber, sha,
        new Error(`Evaluation timed out after ${EVALUATION_TIMEOUT_MS}ms`));
    }
  } catch (postErr) {
    log.error({ err: postErr, policyId: policy.id }, 'Failed to post timeout status');
  }
  return;
}
```

**Deprecation note**: The existing `postFailOpenStatus` and `postTimeoutStatus` methods remain for backward compatibility during transition but are no longer called from the catch/timeout blocks. Remove in a future cleanup PR. (Note: the existing methods use `?tab=health` which is a dead link — the new `postErrorBehaviorStatus` correctly uses `?tab=evaluations` or `?tab=overrides`.)

---

### 1.5 Backend: Circuit Breaker Precedence

**File**: `apps/api/src/modules/policies/enforcement.service.ts`
**Changes**: Update the circuit breaker skip block (lines 163-184) to respect error behavior

When circuit breaker is active and error behavior is `block`, post `pending` instead of `success`, and explain the safety override to users:

```typescript
if (circuitOpen) {
  const errorBehavior = policy.errorBehavior ?? 'auto_pass';
  const effectiveStatus = errorBehavior === 'block' ? 'pending' : 'success';
  const passed = effectiveStatus === 'success';

  let cbEvalId: string | undefined;
  try {
    const db = getDb();
    const [inserted] = await db.insert(policyEvaluations).values({
      orgId,
      policyId: policy.id,
      repo,
      prNumber,
      sha,
      passed,
      status: 'circuit_breaker_skip',
      enforcementLevel: policy.enforcementLevel as EnforcementLevel,
      conditionResults: [] as unknown as ConditionEvalResult[],
      statusPosted: effectiveStatus,
      durationMs: 0,
      errorMessage: errorBehavior === 'block'
        ? 'Circuit breaker active — downgraded from block to pending (safety override)'
        : 'Skipped — circuit breaker is active',
    }).returning({ id: policyEvaluations.id });
    cbEvalId = inserted?.id;
  } catch (insertErr) {
    log.error({ err: insertErr }, 'Failed to insert circuit breaker skip eval row');
  }
  circuitBreakerSkips.add(policy.id);

  if (errorBehavior === 'block') {
    await this.postCommitStatus(orgId, repo, sha, {
      state: 'pending',
      context: `TinyOps/${policy.slug}`,
      description: 'Safety override — errors persisted, awaiting team approval instead of blocking.',
      target_url: `${appConfig.frontendUrl}/policies/${policy.id}?tab=evaluations`,
    });
    // Also create an override request so someone can approve/unblock
    if (cbEvalId) {
      await this.createErrorOverrideRequest(
        orgId, policy.id, cbEvalId, repo, prNumber, sha,
        new Error('Circuit breaker active — downgraded from block to pending'),
      );
    }
    return;
  } else {
    return this.postCircuitBreakerStatus(orgId, repo, sha, policy.slug, policy.id, policy.enforcementLevel);
  }
}
```

---

### 1.6 Backend: Clear Stuck PRs

**File**: `apps/api/src/modules/policies/enforcement.service.ts`
**Changes**: Add a public method that handles the full clear flow. This keeps the logic in `EnforcementService` (which owns `postCommitStatus`) rather than passing it as a parameter to `PoliciesService`.

```typescript
async clearErrorBlockedEvaluations(
  policyId: string,
  orgId: string,
  slug: string,
  clearedByUserId: string,
): Promise<{ cleared: number }> {
  const db = getDb();

  const stuckEvals = await db
    .select({
      id: policyEvaluations.id,
      repo: policyEvaluations.repo,
      sha: policyEvaluations.sha,
      prNumber: policyEvaluations.prNumber,
    })
    .from(policyEvaluations)
    .where(and(
      eq(policyEvaluations.policyId, policyId),
      eq(policyEvaluations.orgId, orgId),
      eq(policyEvaluations.status, 'error'),
      inArray(policyEvaluations.statusPosted, ['failure', 'pending']),
    ))
    .limit(50);

  if (stuckEvals.length === 0) return { cleared: 0 };

  // Deduplicate on (repo, sha) to avoid redundant GitHub API calls
  const postedKeys = new Set<string>();
  const clearedIds: string[] = [];
  for (const stuck of stuckEvals) {
    const key = `${stuck.repo}:${stuck.sha}`;
    try {
      if (!postedKeys.has(key)) {
        await this.postCommitStatus(orgId, stuck.repo, stuck.sha, {
          state: 'success',
          context: `TinyOps/${slug}`,
          description: 'Error cleared — manually unblocked by admin.',
        });
        postedKeys.add(key);
      }
      clearedIds.push(stuck.id);
    } catch (err) {
      log.error({ err, evalId: stuck.id }, 'Failed to clear error status for evaluation');
    }
  }

  // Only update evaluations where GitHub status was successfully cleared
  if (clearedIds.length > 0) {
    await db
      .update(policyEvaluations)
      .set({
        statusPosted: 'success',
        overrideBy: clearedByUserId,
        overrideReason: 'Admin cleared error blocks',
      })
      .where(inArray(policyEvaluations.id, clearedIds));
  }

  return { cleared: clearedIds.length };
}
```

**File**: `apps/api/src/modules/policies/policies.controller.ts`
**Changes**: Add endpoint to clear stuck PRs. The controller calls `enforcementService` directly (already injected at line 36).

```typescript
@Post(':id/clear-error-blocks')
@Roles('owner', 'admin')
@Audit({ action: 'policy.error_blocks_cleared', resourceType: 'policy' })
async clearErrorBlocks(@Req() req: AuthenticatedRequest, @Param('id') id: string) {
  const policy = await this.policiesService.findById(id, req.user.orgId);
  return this.enforcementService.clearErrorBlockedEvaluations(
    id, req.user.orgId, policy.slug, req.user.userId,
  );
}
```

---

### 1.7 Backend: Validation Guard

**File**: `apps/api/src/modules/policies/policies.service.ts`
**Changes**: In both `create` and `update`, validate that `block` error behavior is only allowed when `enforcementLevel` is `block` (Require). Use user-facing language in error messages.

Add validation in `create` (after the condition provider validation block, before dedup check):
```typescript
if (input.errorBehavior === 'block' && input.enforcementLevel !== 'block') {
  throw new AppException({
    code: 'VALIDATION_FAILED',
    message: '"Stop all merges" on error is only available when enforcement is set to "Require." Change enforcement first, or choose a different error behavior.',
    status: HttpStatus.BAD_REQUEST,
  });
}
```

Add validation in `update` (after line 184, before the DB update):
```typescript
const effectiveEnforcement = input.enforcementLevel ?? existing.enforcementLevel;
const effectiveErrorBehavior = input.errorBehavior ?? existing.errorBehavior ?? 'auto_pass';
if (effectiveErrorBehavior === 'block' && effectiveEnforcement !== 'block') {
  throw new AppException({
    code: 'VALIDATION_FAILED',
    message: '"Stop all merges" on error is only available when enforcement is set to "Require." Change enforcement first, or choose a different error behavior.',
    status: HttpStatus.BAD_REQUEST,
  });
}
```

**Add explicit field in `create`** (the `create` method uses explicit field assignment, not spread):

In `policies.service.ts` at line 72 (inside the `.values({...})` call), add:
```typescript
errorBehavior: input.errorBehavior ?? 'auto_pass',
```

---

### 1.8 Backend: Notification Deduplication

**File**: `apps/api/src/modules/policies/enforcement.service.ts`
**Changes**: The existing batch notification at lines 358-375 fires for all failed policies after `Promise.allSettled`. To avoid duplicate notifications, do NOT add a separate per-error notification. Instead, enhance the existing batch notification payload to include `errorBehavior` and `severity`:

In the existing post-batch notification section (around line 358-375), add error behavior context to the payload when the failure was an error (not a policy violation):

```typescript
// In the existing notification enqueueing section, add:
errorBehavior: failureErrors.has(policyId) ? (policy.errorBehavior ?? 'auto_pass') : undefined,
severity: failureErrors.has(policyId) && (policy.errorBehavior === 'block') ? 'danger' : 'warning',
policyId: policy.id,
```

This avoids duplicate notifications entirely by enriching the existing flow rather than adding a parallel one.

**File**: `apps/api/src/modules/notifications/notification.service.ts`
**Changes**: Update the notification consumer/sender to thread the new payload fields (`errorBehavior`, `policyId`) through to the email template. In the `sendPolicyEvaluationError` handler (or equivalent dispatch):

```typescript
// Pass new fields to email template render:
const templateProps = {
  ...existingProps,
  errorBehavior: payload.errorBehavior ?? 'auto_pass',
  policyId: payload.policyId,
};
```

This ensures the email template (updated in 1.12) receives the `errorBehavior` and `policyId` props it now expects.

---

### 1.9 Frontend: Error Behavior Picker Component

**File**: `apps/web/src/components/policy-builder/error-behavior-picker.tsx` (new)
**Changes**: Create vertical stacked radio card picker with proper ARIA, keyboard navigation, progressive disclosure, reduced motion support, risk-gradient visual differentiation, and accessible tooltips.

```tsx
'use client';

import { useState, useRef, useCallback, useEffect } from 'react';
import { ShieldCheck, UserCheck, ShieldAlert, AlertTriangle, Info } from 'lucide-react';
import { cn } from '@/lib/utils';
import { motion, AnimatePresence, useReducedMotion } from 'framer-motion';
import { Tooltip } from '@/components/ui/tooltip';
import type { ErrorBehavior } from '@tinyops/shared';

const OPTIONS = [
  {
    value: 'auto_pass' as const,
    label: 'Keep PRs moving',
    description: 'Auto-pass. PRs continue while the issue is resolved. You\'ll be notified of the error.',
    icon: ShieldCheck,
    tint: undefined,
  },
  {
    value: 'require_manual' as const,
    label: 'Wait for team review',
    description: 'Post a "pending" status. A team member must manually approve the PR to unblock it.',
    icon: UserCheck,
    tint: 'warning' as const,
  },
  {
    value: 'block' as const,
    label: 'Stop all merges',
    description: 'Post a "failure" status. The PR cannot merge until the policy evaluates successfully.',
    icon: ShieldAlert,
    tint: 'danger' as const,
    warning: 'During outages, ALL PRs to affected repos will be blocked until the issue is resolved. The circuit breaker auto-downgrades to "Wait for team review" after sustained failures (~30 min).',
  },
] as const;

interface ErrorBehaviorPickerProps {
  value: ErrorBehavior;
  onChange: (value: ErrorBehavior) => void;
  enforcementLevel?: string;
  isInitialCreation?: boolean;
  policySlug?: string;
}

export function ErrorBehaviorPicker({ value, onChange, enforcementLevel, isInitialCreation, policySlug }: ErrorBehaviorPickerProps) {
  const [confirmingBlock, setConfirmingBlock] = useState(false);
  const prefersReducedMotion = useReducedMotion();
  const groupRef = useRef<HTMLDivElement>(null);
  const cancelButtonRef = useRef<HTMLButtonElement>(null);

  // Focus the cancel button (safe default) when confirmation appears
  useEffect(() => {
    if (confirmingBlock) cancelButtonRef.current?.focus();
  }, [confirmingBlock]);

  // Show all options but disable block when enforcement is not Require
  const blockDisabled = enforcementLevel !== 'block';

  const handleSelect = (newValue: ErrorBehavior) => {
    if (newValue === 'block' && value !== 'block') {
      setConfirmingBlock(true);
      return;
    }
    setConfirmingBlock(false);
    onChange(newValue);
  };

  const confirmBlock = () => {
    setConfirmingBlock(false);
    onChange('block');
  };

  const cancelBlock = () => {
    setConfirmingBlock(false);
  };

  // Filter options for keyboard navigation (skip disabled block)
  const navigableOptions = OPTIONS.filter(o => o.value !== 'block' || !blockDisabled);

  // ARIA radio group keyboard navigation (roving tabindex)
  // Keyboard selection bypasses confirmation — only mouse click triggers it.
  // This follows WAI-ARIA radio pattern where arrow keys directly select.
  const handleKeyDown = useCallback((e: React.KeyboardEvent) => {
    const options = navigableOptions.map(o => o.value);
    const currentIndex = options.indexOf(value);
    let nextIndex = currentIndex;

    if (e.key === 'ArrowDown' || e.key === 'ArrowRight') {
      e.preventDefault();
      nextIndex = (currentIndex + 1) % options.length;
    } else if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') {
      e.preventDefault();
      nextIndex = (currentIndex - 1 + options.length) % options.length;
    }

    if (nextIndex !== currentIndex) {
      // Keyboard nav selects directly (no confirmation dialog)
      setConfirmingBlock(false);
      onChange(options[nextIndex]);
      const buttons = groupRef.current?.querySelectorAll('[role="radio"]:not([aria-disabled="true"])');
      (buttons?.[nextIndex] as HTMLElement)?.focus();
    }
  }, [value, navigableOptions, onChange]);

  return (
    <div className="mt-6">
      <div className="flex items-center gap-2 mb-1.5">
        <p className="text-xs font-medium text-content-secondary">
          If TinyOps can't run this check
        </p>
        <Tooltip content="Causes: GitHub API outage, expired token, network timeout, or TinyOps disruption" side="top">
          <Info className="h-3.5 w-3.5 text-content-tertiary" aria-hidden="true" />
        </Tooltip>
      </div>
      <p className="text-2xs text-content-tertiary mb-3">
        Controls what happens when TinyOps itself has a problem evaluating this policy. This is rare — most policies evaluate successfully 99%+ of the time.
      </p>

      {/* Contextual nudge: only on initial creation when enforcement is Require */}
      {isInitialCreation && enforcementLevel === 'block' && value === 'auto_pass' && (
        <motion.div
          initial={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, y: -4 }}
          animate={prefersReducedMotion ? { opacity: 1 } : { opacity: 1, y: 0 }}
          transition={{ duration: 0.3, delay: 0.4 }}
          className="mb-3 rounded-lg border border-accent/20 bg-accent/5 px-3 py-2 text-2xs text-content-secondary"
        >
          Since this policy blocks merges, consider &quot;Wait for team review&quot; so errors don&apos;t silently pass.
        </motion.div>
      )}

      <div
        ref={groupRef}
        className="flex flex-col gap-2"
        role="radiogroup"
        aria-label="Error behavior when policy evaluation fails"
        onKeyDown={handleKeyDown}
      >
        {OPTIONS.map((option, index) => {
          const active = value === option.value;
          const disabled = option.value === 'block' && blockDisabled;
          const Icon = option.icon;

          return (
            <button
              key={option.value}
              role="radio"
              type="button"
              aria-checked={active}
              aria-disabled={disabled || undefined}
              aria-describedby={option.warning ? `warning-${option.value}` : disabled ? `disabled-${option.value}` : undefined}
              tabIndex={active ? 0 : -1}
              onClick={() => !disabled && handleSelect(option.value)}
              className={cn(
                'relative flex items-start gap-3 rounded-xl border p-3.5 text-left transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50 focus-visible:ring-offset-1',
                disabled && 'opacity-50 cursor-not-allowed',
                active
                  ? 'border-accent bg-accent/5'
                  : 'border-edge hover:border-edge-secondary hover:bg-surface-secondary/30',
                confirmingBlock && option.value === 'block' && 'border-warning bg-warning/5',
              )}
            >
              <div className={cn(
                'flex items-center justify-center h-6 w-6 rounded-lg shrink-0',
                active ? 'bg-accent/10' : option.tint === 'warning' ? 'bg-warning/5' : option.tint === 'danger' ? 'bg-danger/5' : 'bg-surface-secondary',
              )}>
                <Icon className={cn('h-3.5 w-3.5', active ? 'text-accent' : option.tint === 'warning' ? 'text-warning/70' : option.tint === 'danger' ? 'text-danger/70' : 'text-content-tertiary')} />
              </div>
              <div className="flex-1 min-w-0">
                <span className={cn('text-sm font-medium block', active ? 'text-content-primary' : 'text-content-secondary')}>
                  {option.label}
                  {option.value === 'auto_pass' && (
                    <span className="ml-1.5 text-2xs font-normal text-content-tertiary">(default)</span>
                  )}
                </span>
                <span className="text-2xs text-content-tertiary leading-relaxed mt-0.5 block">
                  {option.description}
                </span>
                {option.warning && !disabled && (
                  <span id={`warning-${option.value}`} className="flex items-start gap-1.5 mt-2 text-2xs text-warning leading-relaxed">
                    <AlertTriangle className="h-3 w-3 mt-0.5 shrink-0" />
                    {option.warning}
                  </span>
                )}
                {disabled && (
                  <span id={`disabled-${option.value}`} className="mt-1.5 text-2xs text-content-tertiary block">
                    Only available when enforcement is set to &quot;Require&quot;
                  </span>
                )}
              </div>
              {active && (
                <div className="absolute top-3.5 right-3.5 h-4 w-4 rounded-full bg-accent flex items-center justify-center">
                  <svg className="h-2.5 w-2.5 text-surface-primary" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={3}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
                  </svg>
                </div>
              )}
            </button>
          );
        })}
      </div>

      {/* Block confirmation — inline alertdialog with focus management */}
      <AnimatePresence>
        {confirmingBlock && (
          <motion.div
            initial={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, height: 0 }}
            animate={prefersReducedMotion ? { opacity: 1 } : { opacity: 1, height: 'auto' }}
            exit={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, height: 0 }}
            transition={{ type: 'spring', stiffness: 300, damping: 24 }}
            className="overflow-hidden"
          >
            <div
              role="alertdialog"
              aria-labelledby="block-confirm-title"
              aria-describedby="block-confirm-desc"
              className="mt-3 rounded-lg border border-warning/20 bg-warning/5 p-3"
            >
              <p id="block-confirm-title" className="sr-only">Confirm strict error behavior</p>
              <p id="block-confirm-desc" className="text-2xs text-content-secondary mb-2.5">
                This will block <strong>all PRs</strong> to affected repos during outages. The circuit breaker will auto-downgrade to &quot;Wait for team review&quot; after sustained failures (~30 min).
              </p>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={confirmBlock}
                  className="rounded-md bg-warning/10 border border-warning/30 px-3 py-1.5 text-2xs font-medium text-warning hover:bg-warning/20 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-warning/50 focus-visible:ring-offset-1"
                >
                  Confirm: stop all merges on error
                </button>
                <button
                  ref={cancelButtonRef}
                  type="button"
                  onClick={cancelBlock}
                  className="rounded-md px-3 py-1.5 text-2xs font-medium text-content-tertiary hover:text-content-secondary transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50 focus-visible:ring-offset-1"
                >
                  Cancel
                </button>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Static consequence preview — shows actual slug when available */}
      {value !== 'auto_pass' && (
        <div className="mt-3 rounded-lg border border-edge bg-surface-secondary/30 p-3">
          <p className="text-2xs font-medium text-content-secondary mb-1">What this means on GitHub:</p>
          <div className="flex items-center gap-2 text-2xs text-content-tertiary">
            <span className={cn(
              'inline-block h-2 w-2 rounded-full',
              value === 'block' ? 'bg-danger' : 'bg-warning',
            )} />
            <span className="font-mono">
              TinyOps/{policySlug || 'your-policy'} — {value === 'block'
                ? 'Check failed — PR blocked. Ask an admin to clear at TinyOps.'
                : 'Check failed — awaiting team approval. Approve at TinyOps.'}
            </span>
          </div>
        </div>
      )}
    </div>
  );
}
```

---

### 1.10 Frontend: Integrate into Policy Creation Wizard

**File**: `apps/web/src/app/(dashboard)/policies/new/page.tsx`
**Changes**:

1. Add state variable (after `enforcementLevel` state at line 99):
```typescript
const [errorBehavior, setErrorBehavior] = useState<'auto_pass' | 'require_manual' | 'block'>('auto_pass');
```

2. Add import for `ErrorBehaviorPicker`

3. Use progressive disclosure — show picker when enforcement is not advisory, otherwise show a hint:
```tsx
{enforcementLevel === 'advisory' ? (
  <p className="mt-6 text-2xs text-content-tertiary">
    Error behavior settings are available when enforcement is Warn or Require.
  </p>
) : (
  <motion.div
    initial={prefersReducedMotion ? false : { opacity: 0, height: 0 }}
    animate={{ opacity: 1, height: 'auto' }}
    exit={{ opacity: 0, height: 0 }}
    transition={{ type: 'spring', stiffness: 300, damping: 24 }}
  >
      <ErrorBehaviorPicker
        value={errorBehavior}
        onChange={setErrorBehavior}
        enforcementLevel={enforcementLevel}
        isInitialCreation={true}
        policySlug={name ? name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '') : undefined}
      />
  </motion.div>
)}
```

4. Include in create payload (in `handleCreate`, inside the payload object):
```typescript
errorBehavior: enforcementLevel !== 'advisory' ? errorBehavior : 'auto_pass',
```

5. Reset error behavior when enforcement changes:
```typescript
const handleEnforcementChange = (level: string) => {
  setEnforcementLevel(level);
  if (level === 'advisory') setErrorBehavior('auto_pass');
  if (level !== 'block' && errorBehavior === 'block') {
    setErrorBehavior('auto_pass');
  }
};
```

---

### 1.11 Frontend: Integrate into Policy Detail/Edit Page

**File**: `apps/web/src/app/(dashboard)/policies/[id]/page.tsx`
**Changes**:

1. Add edit state (after `editEnforcement` at line 208):
```typescript
const [editErrorBehavior, setEditErrorBehavior] = useState<'auto_pass' | 'require_manual' | 'block'>('auto_pass');
```

2. Populate in `startEditing` (after `setEditEnforcement`):
```typescript
setEditErrorBehavior(policy.errorBehavior ?? 'auto_pass');
```

3. Add to edit mode UI (after the EnforcementPicker in the Rules tab edit section):
```tsx
<AnimatePresence>
  {editEnforcement !== 'advisory' && (
    <motion.div
      initial={{ opacity: 0, height: 0 }}
      animate={{ opacity: 1, height: 'auto' }}
      exit={{ opacity: 0, height: 0 }}
      transition={{ type: 'spring', stiffness: 300, damping: 24 }}
    >
      <ErrorBehaviorPicker
        value={editErrorBehavior}
        onChange={handleErrorBehaviorChange}
        enforcementLevel={editEnforcement}
        isInitialCreation={false}
        policySlug={policy.slug}
      />
    </motion.div>
  )}
</AnimatePresence>
```

4. Include in save payload (in `performSaveEdit`) and auto-clear stuck PRs on downgrade:
```typescript
errorBehavior: editEnforcement !== 'advisory' ? editErrorBehavior : 'auto_pass',
```

After the save succeeds, if error behavior was downgraded from `block` and there are stuck PRs, auto-clear them:
```typescript
// After successful save:
const previousBehavior = policy.errorBehavior ?? 'auto_pass';
const newBehavior = editEnforcement !== 'advisory' ? editErrorBehavior : 'auto_pass';
if (previousBehavior === 'block' && newBehavior !== 'block' && errorBlockedCount > 0) {
  try {
    const result = await apiClient.clearErrorBlocks(policy.id);
    if (result.cleared > 0) {
      toast.success(`Unblocked ${result.cleared} PR${result.cleared > 1 ? 's' : ''} that were error-blocked`);
      setErrorBlockedCount(0);
    }
  } catch {
    toast.info('Policy saved. Clear blocked PRs manually from the evaluations tab.');
  }
}
```

5. Handle enforcement downgrade with notification:
```typescript
const handleEditEnforcementChange = (level: string) => {
  const previousEnforcement = editEnforcement;
  setEditEnforcement(level);
  if (level !== 'block' && editErrorBehavior === 'block') {
    setEditErrorBehavior('auto_pass');
    toast.info('Error behavior changed to "Keep PRs moving." "Stop all merges" is only available at Require level.');
  }
};
```

6. **Always** show current error behavior in the read-only Rules tab (even when default):
```tsx
<div className="mt-4">
  <p className="text-2xs font-medium text-content-tertiary mb-1">On evaluation error</p>
  <div className="flex items-center gap-2 text-sm text-content-secondary">
    {policy.errorBehavior === 'block' && <ShieldAlert className="h-4 w-4 text-danger" />}
    {policy.errorBehavior === 'require_manual' && <UserCheck className="h-4 w-4 text-warning" />}
    {(!policy.errorBehavior || policy.errorBehavior === 'auto_pass') && <ShieldCheck className="h-4 w-4 text-content-tertiary" />}
    <span>
      {policy.errorBehavior === 'block' ? 'Stop all merges' :
       policy.errorBehavior === 'require_manual' ? 'Wait for team review' :
       'Keep PRs moving (default)'}
    </span>
  </div>
</div>
```

7. **Clear stuck PRs button** — show on the evaluations tab when there are active error-blocked evaluations.

First, add a lightweight count endpoint (Phase 1 scope — needed to populate the button):

**File**: `apps/api/src/modules/policies/policies.controller.ts`
```typescript
@Get(':id/error-blocked-count')
async getErrorBlockedCount(@Req() req: AuthenticatedRequest, @Param('id') id: string) {
  await this.policiesService.findById(id, req.user.orgId);
  return this.policiesService.getPolicyErrorBlockedCount(id, req.user.orgId);
}
```

**File**: `apps/api/src/modules/policies/policies.service.ts`
```typescript
async getPolicyErrorBlockedCount(policyId: string, orgId: string) {
  const db = getDb();
  const [result] = await db
    .select({ count: sql<number>`count(*)` })
    .from(policyEvaluations)
    .where(and(
      eq(policyEvaluations.policyId, policyId),
      eq(policyEvaluations.orgId, orgId),
      eq(policyEvaluations.status, 'error'),
      inArray(policyEvaluations.statusPosted, ['failure', 'pending']),
    ))
    .limit(1);
  return { count: result?.count ?? 0 };
}
```

**File**: `apps/web/src/lib/api-client.ts` (add alongside `clearErrorBlocks`):
```typescript
getErrorBlockedCount: (policyId: string) =>
  request<{ count: number }>(`/api/policies/${policyId}/error-blocked-count`),
```

Frontend UI:
```tsx
{/* Show for both block AND require_manual when there are stuck evals */}
{(policy.errorBehavior === 'block' || policy.errorBehavior === 'require_manual') && errorBlockedCount > 0 && (
  <div className="mb-4 rounded-lg border border-warning/20 bg-warning/5 p-3 flex items-center justify-between">
    <div>
      <span className="text-sm text-content-secondary block">
        {errorBlockedCount} PR{errorBlockedCount > 1 ? 's' : ''} {policy.errorBehavior === 'block' ? 'blocked' : 'awaiting approval'} due to evaluation errors
      </span>
      {!isAdmin && (
        <span className="text-2xs text-content-tertiary mt-0.5 block">
          An admin on your team can approve or clear these.
        </span>
      )}
    </div>
    {isAdmin && (
      <div className="flex items-center gap-2">
        {showClearConfirm && (
          <span className="text-2xs text-content-tertiary">These PRs were not evaluated.</span>
        )}
        <button
          onClick={handleClearErrorBlocks}
          disabled={clearingBlocks}
          className="rounded-md bg-warning/10 border border-warning/30 px-3 py-1.5 text-2xs font-medium text-warning hover:bg-warning/20 transition-colors disabled:opacity-50"
        >
          {clearingBlocks ? 'Clearing...' : showClearConfirm ? 'Confirm clear' : 'Clear all'}
        </button>
        {showClearConfirm && (
          <button onClick={() => setShowClearConfirm(false)} className="text-2xs text-content-tertiary hover:text-content-secondary">
            Cancel
          </button>
        )}
      </div>
    )}
  </div>
)}
```

With handler and data fetch:
```typescript
const [clearingBlocks, setClearingBlocks] = useState(false);
const [errorBlockedCount, setErrorBlockedCount] = useState(0);

// Fetch count on mount (for block or require_manual policies)
useEffect(() => {
  if (policy?.errorBehavior === 'block' || policy?.errorBehavior === 'require_manual') {
    apiClient.getErrorBlockedCount(policy.id).then(r => setErrorBlockedCount(r.count));
  }
}, [policy?.id, policy?.errorBehavior]);

const [showClearConfirm, setShowClearConfirm] = useState(false);

const handleClearErrorBlocks = async () => {
  if (!showClearConfirm) {
    setShowClearConfirm(true);
    return;
  }
  setClearingBlocks(true);
  setShowClearConfirm(false);
  try {
    const result = await apiClient.clearErrorBlocks(policy.id);
    toast.success(`Unblocked ${result.cleared} PR${result.cleared > 1 ? 's' : ''}`);
    setErrorBlockedCount(0);
  } catch (e) {
    showErrorToast(e);
  } finally {
    setClearingBlocks(false);
  }
};
```

8. **Downgrade confirmation** — when changing error behavior FROM block to another value and there are stuck PRs (uses inline confirmation, not `window.confirm`):
```typescript
const [showDowngradeConfirm, setShowDowngradeConfirm] = useState(false);
const [pendingDowngradeValue, setPendingDowngradeValue] = useState<ErrorBehavior | null>(null);

const handleErrorBehaviorChange = (newValue: ErrorBehavior) => {
  if (editErrorBehavior === 'block' && newValue !== 'block' && errorBlockedCount > 0) {
    setPendingDowngradeValue(newValue);
    setShowDowngradeConfirm(true);
    return;
  }
  setEditErrorBehavior(newValue);
};

const confirmDowngrade = () => {
  if (pendingDowngradeValue) setEditErrorBehavior(pendingDowngradeValue);
  setShowDowngradeConfirm(false);
  setPendingDowngradeValue(null);
};

const cancelDowngrade = () => {
  setShowDowngradeConfirm(false);
  setPendingDowngradeValue(null);
};
```

Inline UI below the picker in edit mode:
```tsx
<AnimatePresence>
  {showDowngradeConfirm && (
    <motion.div
      initial={{ opacity: 0, height: 0 }}
      animate={{ opacity: 1, height: 'auto' }}
      exit={{ opacity: 0, height: 0 }}
      role="alertdialog"
      aria-labelledby="downgrade-title"
      aria-describedby="downgrade-desc"
      className="mt-3 rounded-lg border border-accent/20 bg-accent/5 p-3"
    >
      <p id="downgrade-title" className="sr-only">Confirm error behavior change</p>
      <p id="downgrade-desc" className="text-2xs text-content-secondary mb-2.5">
        {errorBlockedCount} PR{errorBlockedCount > 1 ? 's are' : ' is'} currently blocked.
        After saving, you can clear these blocks from the evaluations tab.
      </p>
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={confirmDowngrade}
          className="rounded-md bg-accent/10 border border-accent/30 px-3 py-1.5 text-2xs font-medium text-accent hover:bg-accent/20 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50 focus-visible:ring-offset-1"
        >
          Continue
        </button>
        <button
          type="button"
          onClick={cancelDowngrade}
          className="rounded-md px-3 py-1.5 text-2xs font-medium text-content-tertiary hover:text-content-secondary transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50 focus-visible:ring-offset-1"
        >
          Keep current setting
        </button>
      </div>
    </motion.div>
  )}
</AnimatePresence>
```

---

### 1.12 Email Template Update

**File**: `packages/email/src/templates/policy-evaluation-error.tsx`
**Changes**:

1. Add `errorBehavior` and `policyId` props to interface:
```typescript
errorBehavior?: 'auto_pass' | 'require_manual' | 'block';
policyId?: string;
```

2. Replace the static InfoRow "Status" value (lines 55-59):
```tsx
<InfoRow
  label="Status"
  value={
    errorBehavior === 'block'
      ? 'PR is blocked until policy evaluates successfully'
      : errorBehavior === 'require_manual'
        ? 'PR is awaiting manual team approval'
        : 'Auto-passed to keep PR unblocked'
  }
  last
/>
```

3. Replace the caption text (lines 64-66):
```tsx
<Text style={text.caption}>
  {errorBehavior === 'block'
    ? 'This policy is configured to block PRs when evaluation fails. To unblock: go to TinyOps → Overrides tab → approve the pending request. Or ask an admin to clear blocked PRs.'
    : errorBehavior === 'require_manual'
      ? 'This policy requires manual approval when evaluation fails. Go to TinyOps → Overrides tab to approve the pending request.'
      : 'This policy auto-passes during errors to keep PRs unblocked. You can change this in policy settings.'}
</Text>
```

4. Update the CTA to link to the specific policy with behavior-appropriate tab and label:
```tsx
<CtaButton href={policyId
  ? `${appUrl}/policies/${policyId}?tab=${errorBehavior === 'require_manual' ? 'overrides' : 'evaluations'}`
  : `${appUrl}/policies`
}>
  {errorBehavior === 'require_manual' ? 'Approve or deny' : errorBehavior === 'block' ? 'Clear error blocks' : 'View policy'}
</CtaButton>
```

5. Update PreviewProps (line 75) with default and add comment for QA:
```typescript
errorBehavior: 'auto_pass', // Test all three: 'auto_pass', 'require_manual', 'block'
policyId: 'abc-123',
```

---

### 1.13 Frontend: API Client Method

**File**: `apps/web/src/lib/api-client.ts`
**Changes**: Add the `clearErrorBlocks` method:

```typescript
clearErrorBlocks: (policyId: string) =>
  request<{ cleared: number }>(`/api/policies/${policyId}/clear-error-blocks`, { method: 'POST' }),
```

---

### Tests (write alongside implementation — TDD):

#### Unit Tests:

**File**: `apps/api/src/modules/policies/enforcement.service.test.ts`

- `determineErrorStatusState`: verify correct mapping for each behavior
- Catch block with `auto_pass`: verify `passed: true`, status posted `success` (existing behavior)
- Catch block with `require_manual`: verify `passed: false`, status posted `pending`, override created
- Catch block with `block`: verify `passed: false`, status posted `failure`
- Circuit breaker + `block`: verify downgrade to `pending` (not `failure`)
- Circuit breaker + `auto_pass`: verify existing behavior unchanged
- `createErrorOverrideRequest`: verify it queries org owner and creates override with valid UUID
- `postErrorBehaviorStatus`: verify GitHub status descriptions include actionable text
- `clearErrorStatuses`: verify it posts `success` status

**File**: `apps/api/src/modules/policies/policies.service.test.ts`

- Create with `errorBehavior: 'block'` + `enforcementLevel: 'advisory'`: expect validation error with user-facing message
- Create with `errorBehavior: 'block'` + `enforcementLevel: 'block'`: expect success
- Create verifies `errorBehavior` is explicitly inserted (not just spread)
- Update enforcement from `block` to `warn` with existing `errorBehavior: 'block'`: expect validation error
- `clearErrorBlockedStatuses`: verify partial failures don't corrupt state (only successful clears are marked)

**File**: `apps/web/src/components/policy-builder/error-behavior-picker.test.tsx`

- Renders all available options based on enforcement level
- Hides "block" option when enforcement is not "block"
- Arrow key navigation moves selection and focus (directly selects, no confirmation)
- Arrow key into "block" does NOT trigger confirmation dialog
- Click on "block" DOES trigger confirmation dialog
- Tab only lands on selected option (roving tabindex)
- Block confirmation has `role="alertdialog"` and auto-focuses confirm button
- `prefers-reduced-motion` disables spring animations
- Warning text has proper `aria-describedby` linkage
- Consequence preview shows actual slug when provided, "your-policy" as fallback
- Focus ring visible on keyboard navigation (`focus-visible` classes)
- Confirm/cancel buttons have focus-visible ring styling

#### Integration Tests:

- Full evaluation flow with `block` error behavior: trigger error → verify GitHub gets `failure` status
- Full evaluation flow with `require_manual`: trigger error → verify override created + GitHub gets `pending`
- Clear stuck PRs endpoint: verify only successfully-cleared evals are marked
- Validation guard: block error behavior rejected for non-block enforcement

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm typecheck` passes across all packages
- [ ] `pnpm lint` passes
- [ ] Unit tests for new enforcement behavior pass
- [ ] Migration generates cleanly with `drizzle-kit generate`
- [ ] Accessibility: axe-core scan of ErrorBehaviorPicker has zero violations

#### Manual Verification:
- [ ] Create policy with each error behavior — verify correct GitHub status on simulated error
- [ ] Confirm `block` is shown as disabled (with explanation) when enforcement is not "Require"
- [ ] Confirm block confirmation dialog appears and cancels correctly
- [ ] Confirm circuit breaker override works (downgrade from block → pending)
- [ ] Verify email template renders correctly for each behavior with correct CTA link and label
- [ ] Verify override list shows "System (evaluation error)" for null-requestedBy overrides
- [ ] Verify timeout handler respects error behavior (not just catch block)
- [ ] Verify "Clear all" button shows confirmation step before proceeding
- [ ] Verify keyboard navigation through picker with arrow keys
- [ ] Verify error behavior always visible in read-only detail view
- [ ] Verify "Clear blocked PRs" button appears, shows loading, and confirms count
- [ ] Verify enforcement downgrade resets error behavior with toast notification
- [ ] Verify downgrade confirmation appears when stuck PRs exist (inline, not window.confirm)
- [ ] Verify downgrading from "block" auto-clears stuck PRs after save
- [ ] Verify circuit breaker + block creates override request (not orphaned pending status)
- [ ] Test with screen reader: verify radio group announcements, alertdialog focus, and warning descriptions

---

## Phase 2: Operational Polish

### Overview
Add org-level visibility, automatic timeout for `require_manual`, policy list indicators, and notification improvements.

---

### 2.1 Org-Level Emergency Bypass Banner

**File**: `apps/web/src/app/(dashboard)/layout.tsx` or dashboard page
**Changes**: Query for policies currently blocking PRs due to errors and show a red banner.

Add a new API endpoint. **Important**: This route MUST be declared above `@Get(':id')` (line 114) in the controller to avoid the parameterized route capturing the literal string `error-blocked-count` as an ID. Follow the existing pattern where `@Get('summary')`, `@Get('error-trend')`, etc. are declared before `@Get(':id')`.

**File**: `apps/api/src/modules/policies/policies.controller.ts`
```typescript
@Get('error-blocked-count')
async getOrgErrorBlockedCount(@Req() req: AuthenticatedRequest) {
  return this.policiesService.getOrgErrorBlockedCount(req.user.orgId);
}
```

**File**: `apps/api/src/modules/policies/policies.service.ts`
```typescript
async getOrgErrorBlockedCount(orgId: string) {
  const db = getDb();
  const thirtyMinAgo = new Date(Date.now() - 30 * 60 * 1000);

  const [result] = await db
    .select({ count: sql<number>`count(*)` })
    .from(policyEvaluations)
    .where(and(
      eq(policyEvaluations.orgId, orgId),
      eq(policyEvaluations.status, 'error'),
      inArray(policyEvaluations.statusPosted, ['failure', 'pending']),
      gte(policyEvaluations.evaluatedAt, thirtyMinAgo),
    ))
    .limit(1);

  return { blockedCount: result?.count ?? 0 };
}
```

**Frontend**: Banner component that polls this endpoint and shows when `blockedCount > 0`:
```tsx
{blockedCount > 0 && (
  <div className="bg-danger/10 border-b border-danger/20 px-4 py-2 text-sm text-danger flex items-center justify-between">
    <span>{blockedCount} PR{blockedCount > 1 ? 's' : ''} blocked by evaluation errors</span>
    <Link href="/policies?filter=attention" className="text-2xs font-medium underline">
      Review policies
    </Link>
  </div>
)}
```

---

### 2.2 `require_manual` Auto-Timeout

**File**: `apps/api/src/modules/policies/overrides.service.ts`
**Changes**: Add `lte` to the drizzle-orm import, and add a scheduled job that finds expired `require_manual` overrides and auto-passes them.

Add `lte` to import:
```typescript
import { eq, and, desc, lte } from 'drizzle-orm';
```

Add to cron scheduler or a new cron job:

```typescript
// Run every 30 minutes
async expireManualOverrides() {
  const db = getDb();
  const fourHoursAgo = new Date(Date.now() - 4 * 60 * 60 * 1000);

  const expired = await db
    .select()
    .from(policyOverrides)
    .where(and(
      eq(policyOverrides.status, 'pending'),
      lte(policyOverrides.createdAt, fourHoursAgo),
    ))
    .limit(50);

  for (const override of expired) {
    await db
      .update(policyOverrides)
      .set({ status: 'approved', approvedBy: null, approvalReason: 'Auto-approved: no response within 4 hours', resolvedAt: new Date() })
      .where(eq(policyOverrides.id, override.id));

    // Post success status on override context
    await this.integrationsService.executeAction(override.orgId, 'github', 'set_commit_status', {
      sha: override.sha,
      state: 'success',
      context: 'TinyOps/override',
      description: 'Auto-approved: awaiting review timed out after 4 hours',
    }, { repo: override.repo });

    // Also clear the policy-specific status (same dual-post pattern as manual approval in 1.4)
    const [policy] = await db
      .select({ slug: policies.slug })
      .from(policies)
      .where(eq(policies.id, override.policyId))
      .limit(1);

    if (policy) {
      await this.integrationsService.executeAction(override.orgId, 'github', 'set_commit_status', {
        sha: override.sha,
        state: 'success',
        context: `TinyOps/${policy.slug}`,
        description: 'Auto-approved: awaiting review timed out after 4 hours',
      }, { repo: override.repo });
    }
  }
}
```

---

### 2.3 Policy List Filter/Badge

**File**: `apps/web/src/app/(dashboard)/policies/page.tsx`
**Changes**: Add filter option for "Error behavior: Block" and show a badge on policy cards.

**File**: `apps/api/src/modules/policies/policies.service.ts`
**Changes**: Add `filter === 'error_blocking'` condition in `findAll`:

```typescript
if (options.filter === 'error_blocking') {
  conditions.push(eq(policies.isActive, true));
  conditions.push(eq(policies.errorBehavior, 'block'));
}
```

**Frontend badge** on policy card (for any non-default error behavior):
```tsx
{policy.errorBehavior === 'block' && (
  <span className="rounded-full bg-danger/10 px-2 py-0.5 text-2xs font-medium text-danger">
    Strict
  </span>
)}
{policy.errorBehavior === 'require_manual' && (
  <span className="rounded-full bg-warning/10 px-2 py-0.5 text-2xs font-medium text-warning">
    Manual review
  </span>
)}
```

---

### 2.4 Simulate Error in Simulation Panel

**File**: `apps/web/src/components/policies/simulation-panel.tsx`
**Changes**: Add a static section showing what would happen on evaluation error:

```tsx
<div className="border-t border-edge mt-4 pt-4">
  <p className="text-xs font-medium text-content-secondary mb-2">What if TinyOps can't run this check?</p>
  <div className="flex items-center gap-2 text-2xs text-content-tertiary">
    <span className={cn(
      'inline-block h-2 w-2 rounded-full',
      errorBehavior === 'block' ? 'bg-danger' : errorBehavior === 'require_manual' ? 'bg-warning' : 'bg-success',
    )} />
    <span>
      {errorBehavior === 'auto_pass' && 'PRs would continue unblocked. Admin gets notified.'}
      {errorBehavior === 'require_manual' && 'PRs would wait for manual team approval.'}
      {errorBehavior === 'block' && 'PRs would be blocked until the policy can evaluate.'}
    </span>
  </div>
</div>
```

---

### 2.5 Notification Batching for `require_manual`

**File**: `apps/api/src/modules/notifications/notification.service.ts`
**Changes**: Add suppression logic — if more than 5 `require_manual` notifications exist for the same policy in 1 hour, batch into a single summary notification.

```typescript
private async shouldSuppressErrorNotification(orgId: string, policyId: string): Promise<boolean> {
  const db = getDb();
  const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000);

  const [result] = await db
    .select({ count: sql<number>`count(*)` })
    .from(notifications)
    .where(and(
      eq(notifications.orgId, orgId),
      eq(notifications.type, 'policy_evaluation_error'),
      sql`${notifications.metadata}->>'policyId' = ${policyId}`,
      gte(notifications.createdAt, oneHourAgo),
    ))
    .limit(1);

  return (result?.count ?? 0) >= 5;
}
```

---

### 2.6 Policy Detail: Error Impact Count

**File**: `apps/web/src/app/(dashboard)/policies/[id]/page.tsx`
**Changes**: On the evaluations tab, show count of PRs currently blocked/pending due to errors.

API endpoint addition:
```typescript
@Get(':id/error-impact')
async getErrorImpact(@Req() req: AuthenticatedRequest, @Param('id') id: string) {
  await this.policiesService.findById(id, req.user.orgId);
  return this.policiesService.getErrorImpact(id);
}
```

Service method:
```typescript
async getErrorImpact(policyId: string) {
  const db = getDb();
  const thirtyMinAgo = new Date(Date.now() - 30 * 60 * 1000);

  const [result] = await db
    .select({
      blocked: sql<number>`count(*) filter (where ${policyEvaluations.statusPosted} = 'failure')`,
      pending: sql<number>`count(*) filter (where ${policyEvaluations.statusPosted} = 'pending')`,
    })
    .from(policyEvaluations)
    .where(and(
      eq(policyEvaluations.policyId, policyId),
      eq(policyEvaluations.status, 'error'),
      gte(policyEvaluations.evaluatedAt, thirtyMinAgo),
    ))
    .limit(1);

  return { blocked: result?.blocked ?? 0, pending: result?.pending ?? 0 };
}
```

---

### Tests (Phase 2):

#### Unit Tests:
- `expireManualOverrides`: verify auto-approval after 4 hours
- `getErrorBlockedCount`: verify correct count with various evaluation states
- `shouldSuppressErrorNotification`: verify threshold logic
- `getErrorImpact`: verify blocked/pending counts

#### Integration Tests:
- Emergency banner appears when PRs are error-blocked
- Banner disappears after clearing
- Timeout cron auto-approves and posts success status

### Success Criteria:

#### Automated Verification:
- [ ] All Phase 2 unit tests pass
- [ ] `pnpm typecheck` passes
- [ ] `pnpm lint` passes

#### Manual Verification:
- [ ] Emergency banner appears on dashboard when policies block PRs
- [ ] Policy list shows "Strict" / "Manual review" badges for non-default policies
- [ ] Filter by error_blocking works
- [ ] Simulation panel shows error behavior explanation
- [ ] Auto-timeout fires after 4 hours (test with reduced timeout in dev)
- [ ] Policy list badges help admin identify strict policies during outages

---

## Performance Considerations

- **clearErrorBlockedStatuses**: Limited to 50 evaluations per call to prevent unbounded queries (QR-002)
- **getErrorBlockedCount**: Uses 30-minute window to avoid scanning full history
- **expireManualOverrides**: Processes max 50 per run, runs every 30 minutes
- **Partial failure handling in clear-error-blocks**: Only updates evals where GitHub post succeeded (QR-011 compliant)
- **Circuit breaker check** is already cached per-evaluation — no additional DB hit
- **No N+1 in clear-error-blocks**: Fetches all stuck evals first (QR-015), updates with `inArray` (QR-001)

## Quality Rules Compliance (REQUIRED)

| Rule | Relevant? | How Satisfied |
|------|-----------|---------------|
| QR-001: No sequential loop updates | Yes | `clearErrorBlockedStatuses` uses `inArray` batch update for the final DB write. The GitHub status loop is unavoidable (external API per-SHA) but tracked individually for partial failure |
| QR-002: All queries must have limits | Yes | All new queries have `.limit()` (50 for stuck evals, 1 for counts, 1 for org owner) |
| QR-003: No raw parseInt | No | No integer parsing in this feature |
| QR-004: JSONB typed access | No | No JSONB columns accessed |
| QR-005: Rate limiting fails closed | N/A | Not a rate-limiting feature |
| QR-006: Dedup/idempotency TTL | N/A | Override unique constraint handles dedup |
| QR-007: Token validation | N/A | No tokens involved |
| QR-008: Public endpoints rate limited | N/A | No new public endpoints |
| QR-009: Fire-and-forget error logging | Yes | All `.catch()` handlers use `log.error` (not warn). `createErrorOverrideRequest` logs at error level |
| QR-010: Loops must have timeouts | Yes | `expireManualOverrides` processes max 50 per run, GitHub status loop bounded by `.limit(50)` on query |
| QR-011: DB commit before fallible side-effects | Yes | `clearErrorBlockedStatuses`: reads evals, posts GitHub (fallible), only marks successfully-posted evals in DB. No premature commits |
| QR-012: No hardcoded string literals | Yes | Uses `ErrorBehavior` type and `errorBehaviorEnum` Zod enum. Status strings in `determineErrorStatusState` are in a centralized switch |
| QR-013: Centralized config | Yes | No new env vars needed — uses existing `appConfig.frontendUrl` |
| QR-014: Distinct states | Yes | `error` status + `statusPosted` field distinguishes auto_pass/require_manual/block outcomes clearly |
| QR-015: Bulk-load before loop | Yes | `clearErrorBlockedStatuses` fetches all stuck evals first, then iterates |

## Migration Notes

- **Existing policies**: Migration adds `error_behavior` with default `'auto_pass'` — zero behavior change
- **No data backfill needed**: Default handles all existing rows
- **Rollback**: Drop the column — reverts to hardcoded fail-open behavior in the catch block
- **Migration workflow**: `pnpm --filter @tinyops/db drizzle-kit generate` then `DATABASE_URL=... pnpm --filter @tinyops/db db:migrate`
- **Existing `postFailOpenStatus` method**: Kept for backward compatibility but no longer called from catch block. Remove in future cleanup

## References

- Original issue: #317
- Parent issue: #304 (silent failures)
- Enforcement service catch block: `apps/api/src/modules/policies/enforcement.service.ts:295-323`
- Override system: `apps/api/src/modules/policies/overrides.service.ts:16-74`
- EnforcementPicker pattern: `apps/web/src/components/policy-builder/enforcement-picker.tsx`
- Policy schema: `packages/db/src/schema/policies.ts`
- Validation schemas: `packages/shared/src/validation/policy-schema.ts`
- Email template: `packages/email/src/templates/policy-evaluation-error.tsx`
- Circuit breaker: `apps/api/src/modules/policies/enforcement.service.ts:682-715`
- Plan limits: `packages/shared/src/constants/limits.ts`
