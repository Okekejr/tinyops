## AI Context Summary

- **Purpose**: Fix critical bug where policy conditions silently pass when provider data is unavailable, add configurable fail behavior, retry logic, and emergency override UX
- **Use When**: Implementing issue #362 — policy fail-closed behavior
- **Key Components**: ConditionService, EnforcementService, PolicyConditionGroup schema, ClauseBuilder UI, evaluation result display, NotificationsService
- **Critical Dependencies**: IntegrationsService (data fetching), existing override system (overrides.service.ts), BullMQ notification queue, ConditionService.evaluateGroup()
- **Common Patterns**: Radio group (enforcement-picker), evaluation result display (simulation-panel), notification suppression, circuit breaker
- **Related Files**: `apps/api/src/modules/engine/condition.service.ts`, `apps/api/src/modules/policies/enforcement.service.ts`, `packages/shared/src/types/policy.ts`, `apps/web/src/components/policy-builder/clause-builder.tsx`

# Policy Fail-Closed Fix (#362) Implementation Plan

## Skills To Be Used

- **manage-tests**: Use when implementing test files in Phases 1, 2, and 3

## Overview

Policy conditions auto-pass (`passed: true`) when provider data is `undefined`/`null`. This silently bypasses security-critical deploy gates during provider outages. The fix defaults new policies to fail-closed, adds configurable `dataUnavailableBehavior` per condition group, implements retry logic before marking data unavailable, and surfaces clear UX for configuration and runtime visibility.

## Current State Analysis

### Key Discoveries:

- **The bug** (`condition.service.ts:32-43`): When `data === undefined || data === null`, the condition sets `passed: true` and `dataUnavailable: true`. For OR groups, this immediately passes the entire group
- **EnforcementService** (`enforcement.service.ts:98-115`): Fetches data with 3s timeout per check. On generic fetch failure, stores `null` in dataMap — which triggers the auto-pass bug in ConditionService
- **Existing retry** (`enforcement.service.ts:761-794`): `postRetryPendingStatuses()` and `postEvaluationFailedStatuses()` already exist — called from a webhook retry handler. The retry infrastructure exists at the webhook level but NOT at the data-fetch level
- **Override system** (`overrides.service.ts`): Full request/approve/deny flow already exists with `requestOverride()`, `approve()`, `deny()`. Uses `PolicyOverrides` table with pending/approved/denied status, expiry, audit logging, and GitHub commit status posting
- **Data confidence tracking** (`enforcement.service.ts:257-273`): Already tracks `dataConfidence: { total, available, failed }` per evaluation — the infrastructure for surfacing unavailable data exists
- **Circuit breaker** (`enforcement.service.ts:682-715`): Existing pattern for handling sustained failures (80% error rate trips breaker for 30min cooldown)
- **Notification suppression** (`notifications.service.ts`): Redis-backed suppression with configurable window, already used for execution limits and billing alerts

### Existing Override System Already Handles:
- Admin-only override requests with approval workflow
- GitHub commit status updates on approval/denial
- Self-approval rejection
- Expiry (24h default)
- Audit logging (requestedBy, approvedBy, reason)

This means we do NOT need to build a new "deploy anyway" system — we enhance the existing override flow to handle data-unavailability scenarios.

## What We're NOT Doing

- Rebuilding the override system (it already works)
- Adding provider health monitoring as a standalone service (out of scope — use existing fetch error tracking)
- Changing how the circuit breaker works (it already handles sustained failures)
- Adding per-condition fail behavior (only per condition GROUP to keep UX simple)
- Building a provider health dashboard page (future enhancement)
- Changing the existing `ProviderCheckUnavailableError` handling (that's for checks that don't exist, not provider outages)

## Implementation Approach

The fix is 4 phases, ordered by criticality:

1. **Schema + Core Fix** — Add the field, change the default, fix `evaluateGroup()`
2. **Retry Logic + Notifications** — Add fetch retry in EnforcementService, emit warnings
3. **Frontend Configuration** — Radio group in ClauseBuilder for `dataUnavailableBehavior`
4. **Runtime UX** — Surface data-unavailability state in evaluation results and enhance override flow

---

## Phase 1: Schema & Core Fix (Backend)

### Overview
Add `dataUnavailableBehavior` to `PolicyConditionGroup`, update validation, fix `evaluateGroup()` to respect the setting. New policies default to `fail_closed`, existing policies implicitly use `fail_open` (backward-compatible via absence of field).

### Implementation:

#### 1. Shared Types
**File**: `packages/shared/src/types/policy.ts`
**Changes**: Add `DataUnavailableBehavior` type and field to `PolicyConditionGroup`

```typescript
export type DataUnavailableBehavior = 'fail_closed' | 'skip' | 'fail_open';

export interface PolicyConditionGroup {
  logic: 'and' | 'or';
  conditions: ConditionConfig[];
  dataUnavailableBehavior?: DataUnavailableBehavior;
}
```

#### 2. Validation Schema
**File**: `packages/shared/src/validation/policy-schema.ts`
**Changes**: Add `dataUnavailableBehavior` to `policyConditionGroupSchema`

```typescript
export const dataUnavailableBehaviorEnum = z.enum(['fail_closed', 'skip', 'fail_open']);

export const policyConditionGroupSchema = z.object({
  logic: z.enum(['and', 'or']),
  conditions: z
    .array(policyConditionSchema)
    .min(1, 'At least one condition is required').max(50, 'Maximum 50 conditions per group'),
  dataUnavailableBehavior: dataUnavailableBehaviorEnum.optional(),
});
```

#### 3. Core Fix — ConditionService
**File**: `apps/api/src/modules/engine/condition.service.ts`
**Changes**: Modify `evaluateGroup()` lines 32-43 to respect `dataUnavailableBehavior`

Replace the current auto-pass block:
```typescript
if (data === undefined || data === null) {
  // Determine behavior: existing policies without the field use 'fail_open' for backward compat.
  // New policies default to 'fail_closed' (set at creation time in the schema).
  const behavior = group.dataUnavailableBehavior ?? 'fail_open';

  if (behavior === 'skip') {
    const result: ConditionEvalResult = {
      condition,
      passed: true,
      actualValue: null,
      message: 'Data unavailable — condition skipped per policy settings',
      dataUnavailable: true,
    };
    results.push(result);
    // Skip does not short-circuit OR groups — only truly passing conditions do
    continue;
  }

  const passed = behavior === 'fail_open';
  const result: ConditionEvalResult = {
    condition,
    passed,
    actualValue: null,
    message: passed
      ? 'Data unavailable — allowed per policy settings'
      : `Data unavailable — blocked per policy settings (${condition.provider} unreachable)`,
    dataUnavailable: true,
  };
  results.push(result);

  if (behavior === 'fail_open') {
    if (group.logic === 'or') { groupPassed = true; break; }
    continue;
  }

  // fail_closed: treat as failure
  if (group.logic === 'and') {
    groupPassed = false;
    break;
  }
  // For OR logic with fail_closed: continue checking other conditions
  continue;
}
```

#### 4. Policy Creation Default
**File**: `apps/api/src/modules/policies/policies.service.ts` (or wherever `createPolicySchema` is consumed)
**Changes**: When creating a new policy, set `dataUnavailableBehavior: 'fail_closed'` if not explicitly provided

In the create endpoint handler:
```typescript
const conditions = {
  ...validatedInput.conditions,
  dataUnavailableBehavior: validatedInput.conditions.dataUnavailableBehavior ?? 'fail_closed',
};
```

#### 5. Database Migration
**File**: `packages/db/drizzle/XXXX_add_data_unavailable_behavior.sql`

No DDL change needed — `conditions` is a JSONB column that already stores the `PolicyConditionGroup` object. The new field is simply a new key in the JSON. Existing rows without the field will use the `?? 'fail_open'` fallback in the code.

Verify: the `conditions` column in `policies` table is `jsonb` typed (confirmed at `packages/db/src/schema/policies.ts:29`).

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- **ConditionService.evaluateGroup()**: Test all 3 behaviors with null data in AND groups
- **ConditionService.evaluateGroup()**: Test all 3 behaviors with null data in OR groups
- **ConditionService.evaluateGroup()**: Test backward compat (no field = fail_open)
- **ConditionService.evaluateGroup()**: Test mixed data (some available, some null) in both logic modes

#### Integration Tests:
- **Policy creation endpoint**: Verify new policies get `fail_closed` default
- **Policy update endpoint**: Verify `dataUnavailableBehavior` persists through update
- **Schema validation**: Verify invalid values rejected, optional field accepted

### Success Criteria:

#### Automated Verification:
- [ ] All existing condition.service tests still pass (no regression)
- [ ] New unit tests for all 3 behaviors x 2 logic modes = 6 test cases pass
- [ ] Policy creation/update integration tests pass
- [ ] TypeScript compilation passes with new types
- [ ] Zod validation rejects invalid behavior values

#### Manual Verification:
- [ ] Create a new policy — confirm `fail_closed` in stored JSON
- [ ] Existing policies without the field still evaluate with old behavior (auto-pass)

---

## Phase 2: Retry Logic & Notifications (Backend)

### Overview
Add retry with exponential backoff at the data-fetch level in EnforcementService before marking data as null. Emit warning notifications when data is unavailable and a policy blocks/passes due to it.

### Implementation:

#### 1. Data Fetch Retry in EnforcementService
**File**: `apps/api/src/modules/policies/enforcement.service.ts`
**Changes**: Wrap data fetching (lines 100-115) with retry logic

```typescript
const RETRY_DELAYS_MS = [0, 2_000, 4_000]; // immediate + 2 retries with backoff
const FETCH_TIMEOUT_MS = 3_000;

// Replace the existing fetchPromises logic:
const fetchPromises = [...uniqueChecks].map(async (key) => {
  const [provider, check] = key.split(':');

  for (let attempt = 0; attempt < RETRY_DELAYS_MS.length; attempt++) {
    if (attempt > 0) {
      await new Promise((r) => setTimeout(r, RETRY_DELAYS_MS[attempt]));
    }

    try {
      const data = await withTimeout(
        this.integrationsService.fetchData(orgId, provider, check, { repo, prNumber }),
        FETCH_TIMEOUT_MS,
      );
      dataMap.set(key, data);
      return; // Success — exit retry loop
    } catch (err) {
      if (err instanceof ProviderCheckUnavailableError) {
        log.warn({ check, provider }, 'Skipping unavailable check in policy evaluation');
        dataMap.set(key, { skipped: true });
        return; // Config error — no point retrying
      }

      if (attempt === RETRY_DELAYS_MS.length - 1) {
        // Final attempt failed
        log.warn({ check: key, orgId, err, attempts: attempt + 1 }, 'Failed to fetch data after retries');
        dataMap.set(key, null);
        dataFetchErrors.push({ key, error: err instanceof Error ? err.message : String(err) });
      }
    }
  }
});
```

Note: The total time for 3 attempts is: 0 + 2s + 4s + (3 x 3s timeout) = 15s max per check. This fits within the existing 5s evaluation deadline only if we run fetches BEFORE the deadline starts, which is already the case (`await Promise.allSettled(fetchPromises)` runs before the per-policy evaluation loop).

However, the overall webhook handler already has retry at a higher level. To avoid blocking too long, cap retries at 2 (3 total attempts) with shorter delays: 0ms, 1000ms, 2000ms. Total worst-case per check: 9s (3 attempts x 3s timeout). Since fetches are parallelized, this is acceptable.

**Revised delays**: `const RETRY_DELAYS_MS = [0, 1_000, 2_000];`

#### 2. Emit Notification on Data-Unavailable Block
**File**: `apps/api/src/modules/policies/enforcement.service.ts`
**Changes**: After evaluation, if any condition has `dataUnavailable: true` AND the evaluation was affected (blocked or silently passed), emit a notification

Add after the evaluation result is inserted (around line 238):

```typescript
const unavailableResults = conditionResults.filter((r) => r.dataUnavailable);
if (unavailableResults.length > 0) {
  const behavior = conditions.dataUnavailableBehavior ?? 'fail_open';
  const affectedProviders = [...new Set(unavailableResults.map((r) => r.condition.provider))];

  this.triggerQueue
    .add('data-unavailable-warning', {
      type: 'data_unavailable_warning',
      orgId,
      policyId: policy.id,
      policyName: policy.name,
      policySlug: policy.slug,
      repo,
      prNumber,
      sha,
      behavior,
      affectedProviders,
      unavailableChecks: unavailableResults.map((r) => `${r.condition.provider}:${r.condition.check}`),
      passed,
      enforcementLevel,
    }, {
      attempts: 1,
      removeOnComplete: { count: 50 },
      jobId: `data-unavail:${policy.id}:${sha}`,
    })
    .catch((queueErr) => log.warn({ err: queueErr }, 'Failed to enqueue data-unavailable warning'));
}
```

#### 3. Notification Handler for Data-Unavailable Warnings
**File**: `apps/api/src/modules/notifications/notification-triggers.processor.ts` (or wherever BullMQ jobs are consumed)
**Changes**: Handle the `data_unavailable_warning` job type

```typescript
case 'data_unavailable_warning': {
  const { orgId, policyName, behavior, affectedProviders, passed, enforcementLevel, repo, prNumber } = job.data;

  const title = passed
    ? `Policy "${policyName}" passed with unavailable data`
    : `Policy "${policyName}" blocked — provider data unavailable`;

  const providerList = affectedProviders.join(', ');
  const body = passed
    ? `${providerList} was unreachable. The policy passed because dataUnavailableBehavior is set to "${behavior}". Consider switching to fail_closed for stronger safety.`
    : `${providerList} was unreachable during evaluation of ${repo}#${prNumber}. The deploy was blocked per your policy settings. Use the override system if you need to proceed.`;

  await this.notificationsService.notify({
    orgId,
    category: 'policy',
    title,
    body,
    actionUrl: `/policies/${job.data.policyId}`,
    resourceType: 'policy',
    resourceId: job.data.policyId,
    severity: passed ? 'warning' : 'info',
    recipients: await this.recipientResolver.resolve(orgId, 'policy'),
    suppressionKey: `data-unavail:${job.data.policyId}`,
    suppressionWindowMs: 60 * 60 * 1000, // 1 hour suppression
  });
  break;
}
```

#### 4. Escalation for All-Unavailable Scenario
In the same notification handler, add escalation if ALL conditions in a policy had unavailable data:

```typescript
if (job.data.unavailableChecks.length === conditions.conditions.length) {
  // Escalate: entire policy could not be evaluated
  await this.notificationsService.notify({
    orgId,
    category: 'policy',
    title: `CRITICAL: Policy "${policyName}" cannot be evaluated — all providers unreachable`,
    body: `None of the ${job.data.unavailableChecks.length} conditions could be evaluated due to provider failures. This may indicate a systemic outage.`,
    actionUrl: `/policies/${job.data.policyId}?tab=health`,
    resourceType: 'policy',
    resourceId: job.data.policyId,
    severity: 'danger',
    recipients: await this.recipientResolver.resolve(orgId, 'policy'),
    suppressionKey: `data-unavail-critical:${job.data.policyId}`,
    suppressionWindowMs: 30 * 60 * 1000, // 30 min for critical
  });
}
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- **Retry logic**: Mock IntegrationsService to fail N times then succeed — verify retry count and backoff delays
- **Retry exhaustion**: Mock all attempts failing — verify null stored in dataMap
- **ProviderCheckUnavailableError**: Verify no retry on config errors
- **Notification emission**: Verify queue.add() called with correct payload when data unavailable

#### Integration Tests:
- **End-to-end with fail_closed**: Create policy, mock provider failure, verify deploy blocked
- **Notification suppression**: Trigger multiple unavailability events, verify only one notification per hour

### Success Criteria:

#### Automated Verification:
- [ ] Retry tests pass (success after N failures)
- [ ] Notification queue receives correct events
- [ ] Suppression window prevents duplicate notifications
- [ ] Total fetch time stays under 15s worst-case (parallelized)
- [ ] Existing evaluation tests still pass

#### Manual Verification:
- [ ] Disconnect a mock provider, trigger evaluation — verify retry attempts in logs
- [ ] Verify notification appears in the notifications panel
- [ ] Verify suppression (rapid-fire evaluations don't flood notifications)

---

## Phase 3: Frontend Configuration UI

### Overview
Add a radio group to ClauseBuilder for `dataUnavailableBehavior`. Follow the pattern from enforcement-picker.tsx. Show recommended badge on "Block deploy" and a warning animation when selecting "Allow deploy".

### Implementation:

#### 1. ClauseBuilder Radio Group
**File**: `apps/web/src/components/policy-builder/clause-builder.tsx`
**Changes**: Add a "Data unavailability behavior" section after the conditions list, before the "Add condition" button area

```tsx
import { motion, useReducedMotion } from 'framer-motion';
import { ShieldAlert, ShieldOff, SkipForward, AlertTriangle } from 'lucide-react';

// Add to component props:
interface ClauseBuilderProps {
  // ...existing props
  dataUnavailableBehavior: 'fail_closed' | 'skip' | 'fail_open';
  onDataUnavailableBehaviorChange: (value: 'fail_closed' | 'skip' | 'fail_open') => void;
}

// Inside the component, after the conditions list:
const prefersReducedMotion = useReducedMotion();

const behaviorOptions = [
  {
    value: 'fail_closed' as const,
    label: 'Block deploy',
    description: 'Treat as not passing when provider data is unavailable',
    icon: ShieldAlert,
    recommended: true,
  },
  {
    value: 'skip' as const,
    label: 'Skip condition',
    description: 'Ignore this condition, evaluate the rest normally',
    icon: SkipForward,
    recommended: false,
  },
  {
    value: 'fail_open' as const,
    label: 'Allow deploy',
    description: 'Conditions pass even without data',
    icon: ShieldOff,
    recommended: false,
    warning: true,
  },
];

// JSX section:
<motion.div
  animate={{
    borderColor: dataUnavailableBehavior === 'fail_open' ? 'var(--warning)' : 'var(--edge)',
  }}
  transition={prefersReducedMotion ? { duration: 0 } : { duration: 0.15 }}
  className="mt-4 rounded-lg border p-4 bg-surface-secondary/50"
>
  <p className="text-xs font-medium text-content-secondary uppercase tracking-wide mb-3">
    If provider data is unavailable
  </p>
  <div role="radiogroup" aria-label="Data unavailability behavior" className="space-y-2">
    {behaviorOptions.map((option) => {
      const Icon = option.icon;
      const isSelected = dataUnavailableBehavior === option.value;
      return (
        <button
          key={option.value}
          type="button"
          role="radio"
          aria-checked={isSelected}
          onClick={() => onDataUnavailableBehaviorChange(option.value)}
          className={`w-full flex items-start gap-3 rounded-lg border px-3 py-2.5 text-left transition-all ${
            isSelected
              ? option.warning
                ? 'bg-warning/5 border-warning/40'
                : 'bg-accent/5 border-accent/40'
              : 'border-edge hover:border-edge-secondary'
          }`}
        >
          <Icon className={`h-4 w-4 mt-0.5 shrink-0 ${
            isSelected
              ? option.warning ? 'text-warning' : 'text-accent'
              : 'text-content-tertiary'
          }`} />
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2">
              <span className="text-sm font-medium text-content-primary">
                {option.label}
              </span>
              {option.recommended && (
                <span className="text-2xs bg-success/10 text-success rounded-full px-1.5 py-0.5">
                  recommended
                </span>
              )}
              {option.warning && isSelected && (
                <span className="text-2xs bg-warning/10 text-warning rounded-full px-1.5 py-0.5">
                  less safe
                </span>
              )}
            </div>
            <p className="text-xs text-content-tertiary mt-0.5">
              {option.description}
            </p>
          </div>
        </button>
      );
    })}
  </div>
  {dataUnavailableBehavior === 'fail_open' && (
    <p className="mt-2 text-xs text-warning flex items-center gap-1.5">
      <AlertTriangle className="h-3 w-3 shrink-0" />
      Deploys will proceed even when safety checks cannot be verified
    </p>
  )}
</motion.div>
```

#### 2. Policy Creation Page State
**File**: `apps/web/src/app/(dashboard)/policies/new/page.tsx`
**Changes**: Add state for the new field, wire it to ClauseBuilder, include in API payload

```typescript
const [dataUnavailableBehavior, setDataUnavailableBehavior] = useState<'fail_closed' | 'skip' | 'fail_open'>('fail_closed');

// Pass to ClauseBuilder:
<ClauseBuilder
  // ...existing props
  dataUnavailableBehavior={dataUnavailableBehavior}
  onDataUnavailableBehaviorChange={setDataUnavailableBehavior}
/>

// Include in create payload:
conditions: {
  logic,
  conditions: conditions.filter(c => c.provider && c.check && c.operator),
  dataUnavailableBehavior,
}
```

#### 3. Policy Edit Page
**File**: `apps/web/src/app/(dashboard)/policies/[id]/page.tsx`
**Changes**: Initialize `dataUnavailableBehavior` from existing policy data, show migration warning for fail_open

```typescript
const [dataUnavailableBehavior, setDataUnavailableBehavior] = useState<'fail_closed' | 'skip' | 'fail_open'>(
  policy.conditions.dataUnavailableBehavior ?? 'fail_open'
);

// If value is fail_open (legacy default), show inline warning:
{dataUnavailableBehavior === 'fail_open' && !policy.conditions.dataUnavailableBehavior && (
  <div className="mt-2 rounded-lg bg-warning/5 border border-warning/20 px-3 py-2 flex items-start gap-2">
    <AlertTriangle className="h-4 w-4 text-warning shrink-0 mt-0.5" />
    <p className="text-xs text-content-secondary">
      This policy uses the legacy default (allow deploy when data is unavailable).
      We recommend switching to <strong>Block deploy</strong> for stronger safety.
    </p>
  </div>
)}
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- **ClauseBuilder**: Renders radio group with 3 options
- **ClauseBuilder**: Calls onDataUnavailableBehaviorChange on click
- **ClauseBuilder**: Shows warning text when fail_open selected
- **ClauseBuilder**: Correct aria attributes on radiogroup

#### Integration Tests:
- **Policy creation flow**: Create policy with fail_closed, verify payload sent correctly
- **Policy edit flow**: Load existing policy, verify pre-selection matches stored value

### Success Criteria:

#### Automated Verification:
- [ ] Component renders without errors
- [ ] TypeScript compilation passes
- [ ] All aria attributes present (role, aria-checked, aria-label)
- [ ] New props typed correctly

#### Manual Verification:
- [ ] Radio group visible below conditions in policy builder
- [ ] Selection persists through page navigation (step 2 → step 3 → back to step 2)
- [ ] Border animation plays when selecting "Allow deploy" (not on reduced-motion)
- [ ] "Recommended" badge visible on "Block deploy"
- [ ] Legacy warning banner shows on policies without the field set
- [ ] Mobile responsive — radio buttons stack properly at 375px

---

## Phase 4: Runtime UX & Enhanced Override Flow

### Overview
Surface data-unavailability clearly in evaluation results UI, enhance the existing override flow to handle "blocked due to unavailable data" scenarios with a prominent "Override & deploy" path, and add retry capability.

### Implementation:

#### 1. Evaluation Result — Data Unavailable Indicator
**File**: `apps/web/src/components/policies/condition-result-row.tsx` (new component, extracted for reuse)
**Changes**: Create a shared component for rendering individual condition results with data-unavailable state

```tsx
import { Check, X, AlertTriangle } from 'lucide-react';
import type { ConditionEvalResult } from '@tinyops/shared';

interface ConditionResultRowProps {
  result: ConditionEvalResult;
}

export function ConditionResultRow({ result }: ConditionResultRowProps) {
  if (result.dataUnavailable) {
    return (
      <div className="flex items-start gap-2 rounded-md bg-warning/5 px-3 py-2">
        <AlertTriangle className="h-3.5 w-3.5 text-warning shrink-0 mt-0.5" aria-label="Data unavailable" />
        <div className="min-w-0">
          <p className="text-xs text-content-primary">
            {result.condition.provider}:{result.condition.check}
            <span className="ml-2 text-content-tertiary">data unavailable</span>
          </p>
          <p className="text-2xs text-content-tertiary mt-0.5">
            {result.message}
          </p>
        </div>
      </div>
    );
  }

  const Icon = result.passed ? Check : X;
  const iconColor = result.passed ? 'text-success' : 'text-danger';

  return (
    <div className="flex items-start gap-2 px-3 py-1.5">
      <Icon className={`h-3.5 w-3.5 ${iconColor} shrink-0 mt-0.5`} aria-label={result.passed ? 'Passed' : 'Failed'} />
      <div className="min-w-0">
        <p className="text-xs text-content-primary">
          {result.condition.check}
          <span className="ml-2 font-mono text-2xs text-content-tertiary">
            {result.actualValue !== null ? String(result.actualValue) : '—'}
          </span>
        </p>
        {!result.passed && (
          <p className="text-2xs text-content-tertiary mt-0.5">{result.message}</p>
        )}
      </div>
    </div>
  );
}
```

#### 2. Violation Detail Page — Data Unavailable Banner
**File**: `apps/web/src/app/(dashboard)/violations/[id]/page.tsx` (or equivalent evaluation detail view)
**Changes**: When evaluation has `dataUnavailable` conditions, show a prominent banner with retry + override actions

```tsx
const unavailableConditions = evaluation.conditionResults.filter(r => r.dataUnavailable);
const allUnavailable = unavailableConditions.length === evaluation.conditionResults.length;

{unavailableConditions.length > 0 && (
  <div className="rounded-lg border border-warning/30 bg-warning/5 p-4">
    <div className="flex items-start gap-3">
      <AlertTriangle className="h-5 w-5 text-warning shrink-0" />
      <div className="flex-1">
        <h3 className="text-sm font-medium text-content-primary">
          {allUnavailable
            ? 'All provider data was unavailable'
            : `${unavailableConditions.length} condition${unavailableConditions.length > 1 ? 's' : ''} could not be evaluated`}
        </h3>
        <p className="text-xs text-content-secondary mt-1">
          {unavailableConditions.map(r => r.condition.provider).filter((v, i, a) => a.indexOf(v) === i).join(', ')} 
          {' '}was unreachable during evaluation.
          {!evaluation.passed && ' The deploy was blocked per your policy settings.'}
        </p>
        {!evaluation.passed && (
          <div className="flex items-center gap-2 mt-3">
            <Button
              variant="secondary"
              size="sm"
              onClick={handleRetryEvaluation}
              disabled={retrying}
            >
              {retrying ? 'Retrying...' : 'Retry evaluation'}
            </Button>
            {canOverride && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setShowOverrideModal(true)}
              >
                Override & deploy
              </Button>
            )}
          </div>
        )}
      </div>
    </div>
  </div>
)}
```

#### 3. Retry Evaluation Endpoint
**File**: `apps/api/src/modules/policies/policies.controller.ts`
**Changes**: Add a `POST /policies/:id/evaluations/:evalId/retry` endpoint

```typescript
@Post(':id/evaluations/:evalId/retry')
@UseGuards(AuthGuard, OrgGuard)
async retryEvaluation(
  @Param('id') policyId: string,
  @Param('evalId') evaluationId: string,
  @CurrentOrg() orgId: string,
) {
  const evaluation = await this.policiesService.findEvaluation(evaluationId, orgId);
  if (!evaluation) throw new AppException({ code: 'NOT_FOUND', message: 'Evaluation not found', status: 404 });

  // Re-trigger evaluation for the same PR
  const result = await this.enforcementService.evaluatePoliciesForPR(
    orgId,
    evaluation.repo,
    evaluation.prNumber,
    evaluation.sha,
  );

  const policyResult = result.results.find(r => r.policyId === policyId);
  return policyResult ?? { retried: true, message: 'Re-evaluation triggered' };
}
```

#### 4. Override Flow Enhancement
**File**: `apps/web/src/components/policies/override-request-modal.tsx` (enhance existing)
**Changes**: When the evaluation was blocked due to data unavailability, pre-populate context in the override reason and show a contextual prompt

The existing `OverrideList` component already handles the full approve/deny workflow. The enhancement is:

```tsx
// In the override request modal, add context when data-unavailable:
const hasUnavailableData = evaluation.conditionResults.some(r => r.dataUnavailable);

{hasUnavailableData && (
  <div className="rounded-md bg-surface-secondary p-3 mb-3">
    <p className="text-xs text-content-secondary">
      This deploy was blocked because provider data was unavailable.
      If you're confident the deploy is safe, you can override this block.
      The override will be logged for audit purposes.
    </p>
  </div>
)}

// Pre-fill reason suggestion:
const defaultReason = hasUnavailableData
  ? 'Provider outage — deploying despite unavailable safety check data'
  : '';
```

#### 5. Toast Notification on Blocked Evaluation (Frontend)
**File**: `apps/web/src/app/(dashboard)/policies/[id]/page.tsx` (or PR detail page)
**Changes**: When receiving a real-time evaluation update that was blocked due to data unavailability, show a toast

```tsx
import { toast } from 'sonner';

// In the evaluation polling/websocket handler:
if (!evaluation.passed && evaluation.conditionResults.some(r => r.dataUnavailable)) {
  const providers = [...new Set(
    evaluation.conditionResults
      .filter(r => r.dataUnavailable)
      .map(r => r.condition.provider)
  )];

  toast.warning(`Policy blocked — ${providers.join(', ')} unreachable`, {
    description: `Condition data unavailable for "${policyName}". Deploy blocked per policy settings.`,
    action: {
      label: 'View details',
      onClick: () => router.push(`/violations/${evaluation.id}`),
    },
  });
}
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- **ConditionResultRow**: Renders data-unavailable state with warning icon
- **ConditionResultRow**: Renders passed/failed states correctly
- **Override modal**: Shows data-unavailable context when relevant
- **Retry endpoint**: Returns re-evaluation result

#### Integration Tests:
- **Retry flow**: Mock a previously-failed evaluation, call retry, verify new evaluation created
- **Override with data-unavailable context**: Request override, verify audit entry includes context

### Success Criteria:

#### Automated Verification:
- [ ] ConditionResultRow renders all 3 states (pass, fail, data-unavailable)
- [ ] Retry endpoint creates new evaluation record
- [ ] Override modal pre-fills reason for data-unavailable blocks
- [ ] TypeScript compilation passes

#### Manual Verification:
- [ ] Data-unavailable banner shows on violation detail page
- [ ] "Retry evaluation" re-evaluates and updates the UI
- [ ] "Override & deploy" opens the existing override modal with context
- [ ] Toast notification appears when evaluation blocked by unavailable data
- [ ] Override shows in audit log with reason

---

## Testing Strategy

Tests are written alongside each phase (TDD approach):

| Phase | Unit Tests | Integration Tests | Focus |
|-------|-----------|-------------------|-------|
| 1 | 6+ cases for evaluateGroup() behavior | Policy CRUD with new field | Correctness of fail behavior |
| 2 | Retry logic, notification emission | End-to-end with mocked provider failure | Retry timing, notification suppression |
| 3 | Component rendering, accessibility | Full creation/edit flow | UI correctness, a11y |
| 4 | Result row rendering, retry endpoint | Override flow with data-unavailable context | User flows |

## Performance Considerations

- **Retry adds latency**: Worst-case 9s (3 attempts x 3s timeout) per check. But fetches are parallelized across all checks, so total added time is ~6s (2 retry rounds). This is acceptable since the evaluation webhook already has a 3-retry mechanism at the top level.
- **Notification volume**: 1hr suppression window prevents flooding during prolonged outages. BullMQ deduplication via `jobId` prevents duplicate queue entries for the same policy+SHA.
- **No DB migration**: The JSONB column absorbs the new field without DDL changes — zero migration risk.
- **Frontend bundle**: New radio group is ~30 lines of JSX, negligible impact. Framer Motion already imported.

## Quality Rules Compliance (REQUIRED)

| Rule | Relevant? | How Satisfied |
|------|-----------|---------------|
| QR-001: No sequential loop updates | Yes | Retry loop is per-check (parallelized via Promise.allSettled), not sequential DB updates |
| QR-002: All queries must have limits | No | No new list queries introduced |
| QR-003: No raw parseInt | No | No numeric parsing added |
| QR-004: JSONB typed access | Yes | `PolicyConditionGroup` type already applied to `conditions` column — new field included in type |
| QR-005: Rate limiting must fail closed | Yes | This fix IS the fail-closed implementation for policy evaluation |
| QR-006: Dedup/idempotency TTL | Yes | Notification suppression uses 1hr window, BullMQ jobId for dedup |
| QR-007: Token validation format | No | No token handling |
| QR-008: Public endpoints rate limited | No | Retry endpoint is authenticated (AuthGuard + OrgGuard) |
| QR-009: Fire-and-forget error logging | Yes | `triggerQueue.add().catch(err => log.warn(...))` pattern used for all queue operations |
| QR-010: Loops must have timeouts | Yes | Retry loop has max 3 attempts (bounded), each with 3s timeout |
| QR-011: DB commit before fallible side-effects | Yes | Evaluation result inserted BEFORE notification is queued (existing pattern preserved) |
| QR-012: No hardcoded string literals for enums | Yes | Using `DataUnavailableBehavior` type enum, Zod enum for validation |
| QR-013: Centralized config | Yes | Retry delays as const at module scope, not scattered |
| QR-014: Don't conflate distinct states | Yes | `dataUnavailable: true` is a distinct flag, not overloading `passed` semantics. The fix separates "passed because conditions met" from "passed because data missing" |
| QR-015: Bulk-load before loop | No | No bulk-loading patterns introduced |

## Migration Notes

- **No DDL migration required** — `conditions` is JSONB, the new field is simply a new key
- **Backward compatibility**: Existing policies without `dataUnavailableBehavior` field use `?? 'fail_open'` fallback (preserves current behavior)
- **New policy default**: `fail_closed` applied at creation time in the service layer
- **No data backfill needed**: The fallback handles missing field gracefully
- **Rollback path**: Revert code changes — existing policies continue working since they won't have the field

## References

- Original issue: [#362](https://github.com/Okekejr/tinyops/issues/362)
- Condition service: `apps/api/src/modules/engine/condition.service.ts:32-43`
- Enforcement service: `apps/api/src/modules/policies/enforcement.service.ts`
- Override system: `apps/api/src/modules/policies/overrides.service.ts`
- Policy schema: `packages/shared/src/types/policy.ts`
- Validation: `packages/shared/src/validation/policy-schema.ts`
- DB schema: `packages/db/src/schema/policies.ts`
- ClauseBuilder: `apps/web/src/components/policy-builder/clause-builder.tsx`
- Enforcement picker (pattern): `apps/web/src/components/policy-builder/enforcement-picker.tsx`
- Simulation panel (result display pattern): `apps/web/src/components/policies/simulation-panel.tsx`
- Design inspiration: Datadog "no data" handling (5-option dropdown), PagerDuty catch-all rules, Linear progressive disclosure
