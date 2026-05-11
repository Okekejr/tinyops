## AI Context Summary

- **Purpose**: Fix critical bug where policy conditions silently pass when provider data is unavailable; add configurable fail behavior, retry with visibility, auto-recovery, migration UX, and plain-language notifications
- **Use When**: Implementing issue #362 — policy fail-closed behavior
- **Key Components**: ConditionService, EnforcementService, PolicyConditionGroup schema, ClauseBuilder UI, ConditionResultRow, NotificationTriggerProcessor, OverridesService, ViolationsController
- **Critical Dependencies**: IntegrationsService (data fetching), existing override system (overrides.service.ts), BullMQ notification queue, ConditionService.evaluateGroup(), policyConditionGroupSchema
- **Common Patterns**: Radio group (enforcement-picker), evaluation result display (simulation-panel), notification suppression, circuit breaker, override workflow
- **Related Files**: `apps/api/src/modules/engine/condition.service.ts`, `apps/api/src/modules/policies/enforcement.service.ts`, `packages/shared/src/types/policy.ts`, `apps/web/src/components/policy-builder/clause-builder.tsx`, `apps/api/src/modules/notifications/notification-trigger.processor.ts`

# Policy Fail-Closed Fix (#362) Implementation Plan

## Skills To Be Used

- **manage-tests**: Use when implementing test files in Phases 1, 2, 3, 4, and 5

## Overview

Policy conditions auto-pass (`passed: true`) when provider data is `undefined`/`null`. This silently bypasses security-critical deploy gates during provider outages. The fix:

1. Defaults new policies to fail-closed
2. Adds configurable `dataUnavailableBehavior` per condition group
3. Distinguishes "provider down" from "data not configured"
4. Implements data-fetch retry with visibility (shows attempt count)
5. Adds auto-recovery (clears block when retry succeeds)
6. Surfaces migration banner + "Harden all" bulk action for existing policies
7. Fixes GitHub commit status links to point to violation page (actionable)
8. Uses plain-language notifications (no code identifiers)
9. Adds explanation tooltip for first-time users
10. Warns about advisory + fail_closed contradiction
11. Implements retry button with full loading/success/failure UX
12. Deduplicates notifications by provider outage (not per-policy)

## Current State Analysis

### Key Discoveries:

- **The bug** (`condition.service.ts:32-43`): When `data === undefined || data === null`, the condition sets `passed: true` and `dataUnavailable: true`. For OR groups, this immediately passes the entire group (line 42)
- **EnforcementService** (`enforcement.service.ts:98-115`): Fetches data WITHOUT timeout in the main path (only dry-run uses 3s `withTimeout`). On generic fetch failure, stores `null` in dataMap — triggering the auto-pass bug. Phase 2 adds `withTimeout` to the main fetch path as an intentional improvement.
- **ProviderCheckUnavailableError** (`enforcement.service.ts:106-108`): Already distinguishes "check not available for this provider" from generic fetch failure — sets `{ skipped: true }` instead of `null`. This is the "data not configured" case
- **Data confidence tracking** (`enforcement.service.ts:257-273`): Already tracks `dataConfidence: { total, available, failed }` per evaluation
- **Override system** (`overrides.service.ts`): Full request/approve/deny flow with 24h expiry, audit logging, GitHub status posting, self-approval rejection
- **Notification suppression** (`notification-trigger.processor.ts`): Redis-backed with configurable window via `suppressionKey` + `suppressionWindowMs`
- **Circuit breaker** (`enforcement.service.ts:682-715`): 80% error threshold, 30min cooldown
- **Commit status target_url** (`enforcement.service.ts:242-244`): Currently links to `/violations/${evaluation.id}` for normal evals — but timeout/circuit-breaker/fail-open cases link to `/policies/${policyId}?tab=health` (lines 717-754)
- **ConditionResultRow** (`condition-result-row.tsx`): Already exists with data-unavailable rendering (AlertTriangle, warning colors)
- **Policy evaluation retry** (`policy-evaluation.processor.ts`): 3 attempts with exponential backoff at webhook level — but NO retry at data-fetch level

### What Already Exists and We'll Enhance:
- Override request/approve/deny workflow (add auto-recovery context)
- ConditionResultRow component (add retry metadata display)
- Notification trigger processor (add data-unavailable handler with plain language)
- Data confidence tracking (expose in condition result messages)
- Commit status posting (fix target_url for data-unavailable blocks)

## What We're NOT Doing

- Rebuilding the override system (it already works — we enhance it)
- Adding provider health monitoring as a standalone service (future enhancement)
- Changing the circuit breaker mechanism
- Adding per-condition fail behavior (per GROUP only — help text explains limitation)
- Building a provider health dashboard page
- Changing `ProviderCheckUnavailableError` handling (that's for checks that don't exist)
- Email notifications for critical all-unavailable scenario (in-app + existing email system sufficient)
- Replacing the existing `POST :id/retry-evaluation` endpoint (webhook-delivery-level retry) — that serves automated recovery. The new `POST :id/evaluations/:evalId/retry` is for user-initiated retry from the violation page. Both coexist.
- Updating `PolicyTemplate` static definitions with `dataUnavailableBehavior` — templates pre-fill conditions, and the service-layer default (`fail_closed`) applies to all new policies regardless of template origin

## Implementation Approach

5 phases, ordered by criticality and dependency:

1. **Schema + Core Fix** — Add field, fix evaluateGroup(), distinguish provider-down from data-not-configured
2. **Retry Logic + Notifications** — Fetch retry with visibility, plain-language notifications, dedup by provider
3. **Frontend Configuration** — Radio group in ClauseBuilder, tooltip, advisory conflict warning, migration banner
4. **Runtime UX** — Enhanced violation page, retry button with feedback loop, auto-recovery, commit status fix
5. **Migration & Bulk Actions** — "Harden all" bulk action, proactive notification to existing policy owners

---

## Phase 1: Schema & Core Fix (Backend)

### Overview
Add `DataUnavailableBehavior` type and field to `PolicyConditionGroup`, update Zod validation, fix `evaluateGroup()` to respect the setting. Distinguish "provider down" (fetch error) from "data not configured" (ProviderCheckUnavailableError). New policies default to `fail_closed`, existing policies use `fail_open` fallback.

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

Also update `ConditionEvalResult` to include retry metadata:

```typescript
export interface ConditionEvalResult {
  condition: ConditionConfig;
  passed: boolean;
  actualValue: unknown;
  message: string;
  dataUnavailable?: boolean;
  // Two distinct "skip" scenarios:
  // 1. skipped=true + dataUnavailable=true: User chose 'skip' behavior and provider was down
  // 2. dataNotConfigured=true + dataUnavailable=true: Check doesn't exist for this repo (always skipped)
  // Downstream: use dataNotConfigured to distinguish "nothing wrong" from "provider issue"
  skipped?: boolean;
  retryAttempts?: number;
  dataNotConfigured?: boolean;
}
```

Export the type from the package index.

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

Export `dataUnavailableBehaviorEnum` from the package index.

#### 3. Core Fix — ConditionService

**PREREQUISITE**: Section 2 (Validation Schema) MUST be applied first. The `parseConditions()` helper in `enforcement.service.ts:672` uses `policyConditionGroupSchema.safeParse()`, which strips unknown fields. Without the schema update, `dataUnavailableBehavior` will be silently removed from parsed conditions and the `?? 'fail_open'` fallback will always trigger.

**File**: `apps/api/src/modules/engine/condition.service.ts`
**Changes**: Modify `evaluateGroup()` lines 33-44 to respect `dataUnavailableBehavior`. Also handle the "data not configured" case differently.

Replace lines 32-43:
```typescript
if (data === undefined || data === null) {
  // Determine behavior: existing policies without the field use 'fail_open' for backward compat.
  const behavior = group.dataUnavailableBehavior ?? 'fail_open';

  if (behavior === 'skip') {
    // Note: `passed: true` here means "does not affect group outcome" (vacuously true for AND logic).
    // The `dataUnavailable: true` flag distinguishes this from a genuine pass. Downstream consumers
    // (UI, formatDescription, dataConfidence) MUST check `dataUnavailable` before treating as a real pass.
    // The `skipped` field provides an additional explicit signal for UI rendering.
    const result: ConditionEvalResult = {
      condition,
      passed: true,
      actualValue: null,
      message: 'Data unavailable — condition skipped per policy settings',
      dataUnavailable: true,
      skipped: true,
    };
    results.push(result);
    // Skip does NOT short-circuit OR groups — only truly passing conditions do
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
  // For OR logic with fail_closed: continue checking other conditions (maybe another passes)
  continue;
}

// Handle "data not configured" (provider returned { skipped: true })
// This is distinct from "provider down" — the check simply doesn't exist for this repo
if (typeof data === 'object' && data !== null && 'skipped' in data && (data as Record<string, unknown>).skipped === true) {
  const result: ConditionEvalResult = {
    condition,
    passed: true,
    actualValue: null,
    message: `${condition.check} not configured for this repo — condition skipped`,
    dataUnavailable: true,
    dataNotConfigured: true,
  };
  results.push(result);
  // "Not configured" always skips — this is NOT a provider outage
  continue;
}

// INSERT AFTER the for-loop's closing brace (line 67), BEFORE the `return { passed: groupPassed, results }` (line 69):
// Handle "all conditions skipped" edge case:
// If ALL conditions were skipped (dataUnavailable + skip behavior), the group has no real signal.
// AND logic: vacuously true (all conditions "passed" via skip) — groupPassed remains true.
//   This is intentional: skip means "don't let this block." If the user wants blocking, they use fail_closed.
// OR logic: no condition explicitly passed — groupPassed remains its initial value (false).
//   This is correct: OR means "at least one must pass." If none could run, none passed.
// Surface this in the result message so the UI can render it:
const allSkipped = results.length > 0 && results.every((r) => r.dataUnavailable && r.skipped);
if (allSkipped) {
  // Append a synthetic message result (does not change groupPassed, which is already correct)
  results.push({
    condition: group.conditions[0], // representative
    passed: groupPassed,
    actualValue: null,
    message: groupPassed
      ? 'All conditions were skipped — no providers were reachable. Group passed vacuously (AND logic).'
      : 'All conditions were skipped — no providers were reachable. Group failed (OR logic requires at least one pass).',
    dataUnavailable: true,
    skipped: true,
  });
}
```

#### 4. Policy Creation Default
**File**: `apps/api/src/modules/policies/policies.controller.ts` (or `policies.service.ts` — wherever the create handler applies validated input)
**Changes**: Set `dataUnavailableBehavior: 'fail_closed'` for new policies if not explicitly provided

```typescript
const conditions = {
  ...validatedInput.conditions,
  dataUnavailableBehavior: validatedInput.conditions.dataUnavailableBehavior ?? 'fail_closed',
};
```

#### 5. Database Migration
No DDL change needed — `conditions` is a JSONB column (`packages/db/src/schema/policies.ts:29`). The new field is a new key in the JSON object. Existing rows without the field use `?? 'fail_open'` fallback.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- **ConditionService.evaluateGroup()**: `fail_closed` + AND group + null data → `groupPassed = false`
- **ConditionService.evaluateGroup()**: `fail_closed` + OR group + null data → continues checking (doesn't auto-fail group)
- **ConditionService.evaluateGroup()**: `skip` + AND group + null data → condition skipped, group continues
- **ConditionService.evaluateGroup()**: `skip` + OR group + null data → does NOT short-circuit as pass
- **ConditionService.evaluateGroup()**: `fail_open` + AND group + null data → `passed: true`, continues
- **ConditionService.evaluateGroup()**: `fail_open` + OR group + null data → `groupPassed = true`, breaks
- **ConditionService.evaluateGroup()**: No field (backward compat) → same as `fail_open`
- **ConditionService.evaluateGroup()**: Mixed data (some null, some valid) in AND mode
- **ConditionService.evaluateGroup()**: Mixed data (some null, some valid) in OR mode
- **ConditionService.evaluateGroup()**: `{ skipped: true }` data always skips regardless of behavior setting
- **ConditionService.evaluateGroup()**: `dataNotConfigured: true` flag set on skipped results
- **ConditionService.evaluateGroup()**: `skip` + AND group + ALL conditions null → group passes vacuously (all skipped)
- **ConditionService.evaluateGroup()**: `skip` + OR group + ALL conditions null → group fails (no explicit pass)

#### Integration Tests:
- **Policy creation endpoint**: New policy without explicit behavior gets `fail_closed`
- **Policy creation endpoint**: New policy with explicit `fail_open` preserves it
- **Policy update endpoint**: `dataUnavailableBehavior` persists through update
- **Schema validation**: Rejects invalid behavior values (e.g., 'invalid'), accepts valid enum values

### Success Criteria:

#### Automated Verification:
- [ ] All existing condition.service tests still pass
- [ ] 11 new unit tests for behavior x logic x data-state combinations pass
- [ ] Policy CRUD integration tests pass with new field
- [ ] TypeScript compilation passes with new types
- [ ] Zod validation rejects invalid behavior values

#### Manual Verification:
- [ ] Create a new policy via API → confirm `fail_closed` in stored JSON
- [ ] Existing policies without the field still evaluate with old behavior

---

## Phase 2: Retry Logic & Notifications (Backend)

### Overview
Add fetch-level retry with exponential backoff in EnforcementService. Include retry attempt count in condition results. Emit plain-language notifications deduplicated by provider outage (not per-policy). Handle advisory + fail_closed contradiction at evaluation time.

### Implementation:

#### 1. Data Fetch Retry with Visibility
**File**: `apps/api/src/modules/policies/enforcement.service.ts`
**Changes**: Replace lines 100-115 with retry-aware fetch logic

```typescript
const FETCH_RETRY_DELAYS_MS = [0, 1_000, 2_000]; // 3 attempts: immediate + 2 retries

const fetchPromises = [...uniqueChecks].map(async (key) => {
  const [provider, check] = key.split(':');
  let lastError: Error | undefined;

  for (let attempt = 0; attempt < FETCH_RETRY_DELAYS_MS.length; attempt++) {
    if (attempt > 0) {
      await new Promise((r) => setTimeout(r, FETCH_RETRY_DELAYS_MS[attempt]));
    }

    try {
      const data = await withTimeout(
        this.integrationsService.fetchData(orgId, provider, check, { repo, prNumber }),
        FETCH_TIMEOUT_MS,
      );
      dataMap.set(key, data);
      return; // Success
    } catch (err) {
      if (err instanceof ProviderCheckUnavailableError) {
        // Config error — check doesn't exist for this provider. No retry.
        log.warn({ check, provider }, 'Skipping unavailable check in policy evaluation');
        dataMap.set(key, { skipped: true });
        return;
      }
      lastError = err instanceof Error ? err : new Error(String(err));
    }
  }

  // All retries exhausted
  log.warn(
    { check: key, orgId, attempts: FETCH_RETRY_DELAYS_MS.length, error: lastError?.message },
    'Failed to fetch data after retries',
  );
  dataMap.set(key, null);
  dataFetchErrors.push({
    key,
    error: lastError?.message ?? 'Unknown error',
    attempts: FETCH_RETRY_DELAYS_MS.length,
  });
});
```

Update the `dataFetchErrors` type to include attempt count:
```typescript
const dataFetchErrors: Array<{ key: string; error: string; attempts?: number }> = [];
```

#### 2. Include Retry Count in Condition Results
**File**: `apps/api/src/modules/engine/condition.service.ts`
**Changes**: Accept retry metadata and include in results

Update `evaluateGroup` signature to accept optional fetch metadata:
```typescript
evaluateGroup(
  group: PolicyConditionGroup,
  dataMap: Map<string, unknown>,
  fetchMetadata?: Map<string, { attempts: number; error: string }>,
): { passed: boolean; results: ConditionEvalResult[] }
```

**Note on `dryRunPolicy`**: The dry-run path (`enforcement.service.ts:456`) also calls `evaluateGroup()`. Since `fetchMetadata` is optional, dry-run works correctly without it — the `dataUnavailableBehavior` field is read from the `PolicyConditionGroup` (returned by `parseConditions()`), so fail-closed behavior applies in dry-run. The `retryAttempts` field will be `undefined` in dry-run results, which is acceptable since dry-run uses single-attempt fetches. No change needed to `dryRunPolicy` for correctness.

In the data-unavailable branch, include retry info in message:
```typescript
const retryInfo = fetchMetadata?.get(key);
const attempts = retryInfo?.attempts ?? 1;

// In message:
message: passed
  ? `Data unavailable after ${attempts} attempt${attempts > 1 ? 's' : ''} — allowed per policy settings`
  : `Data unavailable after ${attempts} attempt${attempts > 1 ? 's' : ''} — blocked per policy settings (${condition.provider} unreachable)`,
retryAttempts: attempts,
```

Update the caller in `enforcement.service.ts` to build and pass fetchMetadata:
```typescript
const fetchMetadata = new Map<string, { attempts: number; error: string }>();
for (const err of dataFetchErrors) {
  fetchMetadata.set(err.key, { attempts: err.attempts ?? 1, error: err.error });
}

const { passed, results: conditionResults } = this.conditionService.evaluateGroup(
  conditions,
  dataMap,
  fetchMetadata,
);
```

#### 3. Plain-Language Notification with Provider-Level Dedup
**File**: `apps/api/src/modules/notifications/notification-trigger.processor.ts`
**Changes**: Add handler for `data_unavailable_warning` trigger type

**Prerequisite — Register `data_availability` category**: Add entries to `CATEGORY_LABELS` and `DEFAULT_PREFERENCES` in `apps/api/src/modules/notifications/constants.ts`:
```typescript
// In CATEGORY_LABELS (Record<string, string>):
data_availability: 'Data Availability',

// In DEFAULT_PREFERENCES (Record<string, { emailEnabled: boolean; emailFrequency: string }>):
data_availability: { emailEnabled: true, emailFrequency: 'immediate' },
```
Also update the recipient resolver routing to include this category. In `recipient-resolver.ts`, add `'data_availability'` as a fall-through case alongside the existing `'policy_violations'` case in the `switch (category)` statement:
```typescript
// In the switch (category) block of resolve() — add data_availability alongside existing cases:
case 'cost_guard':
case 'deploy_safety':
case 'policy_violations':
case 'data_availability':
  return [ownerRecipient, ...(await adminsWithReason())];
```

Add new trigger interface:
```typescript
interface DataUnavailableWarningTrigger {
  type: 'data_unavailable_warning';
  orgId: string;
  policyId: string;
  policyName: string;
  repo: string;
  prNumber: number;
  sha: string;
  behavior: string;
  affectedProviders: string[];
  unavailableChecks: string[];
  passed: boolean;
  enforcementLevel: string;
  retryAttempts: number;
}
```

Add to `TriggerData` union type and add case handler:

```typescript
case 'data_unavailable_warning':
  await this.handleDataUnavailableWarning(data as DataUnavailableWarningTrigger);
  break;
```

Handler:
```typescript
private async handleDataUnavailableWarning(data: DataUnavailableWarningTrigger): Promise<void> {
  const frontendUrl = appConfig.frontendUrl;
  const providerNames = data.affectedProviders.join(' and ');

  // Plain language — no code identifiers
  const title = data.passed
    ? `Deploy allowed despite ${providerNames} being unreachable`
    : `Deploy blocked — ${providerNames} unreachable`;

  const behaviorExplanation = data.behavior === 'fail_open'
    ? 'allowed through'
    : data.behavior === 'fail_closed'
      ? 'blocked'
      : 'skipped';

  const body = data.passed
    ? `${providerNames} was unreachable during evaluation of policy "${data.policyName}" on ${data.repo}#${data.prNumber} (tried ${data.retryAttempts} times). Because this policy's "If provider data is unavailable" setting is set to "Allow deploy," the deploy was ${behaviorExplanation}. To block deploys when providers are unreachable, edit this policy and change the setting to "Block deploy."`
    : `${providerNames} was unreachable during evaluation of policy "${data.policyName}" on ${data.repo}#${data.prNumber} (tried ${data.retryAttempts} times). The deploy was blocked because this policy's "If provider data is unavailable" setting is "Block deploy." You can retry the evaluation or request an override.`;

  const severity = data.passed ? 'info' : 'warning';
  const isCritical = data.unavailableChecks.length > 2;

  await this.notificationsService.notify({
    orgId: data.orgId,
    category: 'data_availability',
    title,
    body,
    actionUrl: `${frontendUrl}/policies/${data.policyId}`,
    resourceType: 'policy',
    resourceId: data.policyId,
    severity: isCritical ? 'danger' : severity,
    recipients: await this.recipientResolver.resolve(data.orgId, 'data_availability'),
    // Uses the existing 'system-alert' email template (generic title + body layout).
    // A dedicated template can be added later for richer formatting but is not required for MVP.
    emailTemplateId: 'system-alert',
    emailSubject: title,
    emailData: {
      policyName: data.policyName,
      providers: providerNames,
      repo: data.repo,
      prNumber: data.prNumber,
      behavior: behaviorExplanation,
      retryAttempts: data.retryAttempts,
      passed: data.passed,
      appUrl: frontendUrl,
    },
    // Deduplicate by PROVIDER, not per-policy — prevents flood during provider outage
    suppressionKey: `data-unavail:${data.orgId}:${data.affectedProviders.sort().join(',')}`,
    suppressionWindowMs: 60 * 60 * 1000,
  });

  logger.info(
    { policyId: data.policyId, orgId: data.orgId, providers: data.affectedProviders },
    'Data unavailable warning notification processed',
  );
}
```

#### 4. Emit Warning from EnforcementService
**File**: `apps/api/src/modules/policies/enforcement.service.ts`
**Changes**: After evaluation (around line 238), emit notification when data unavailable

**Note on PR author notification**: The PR author (blocked developer) is already notified via the existing `policy_violation` notification flow — whenever `passed: false` and `enforcementLevel !== 'advisory'`, the standard violation notification fires and reaches the PR author. The `data_unavailable_warning` notification is a _supplementary_ alert to org admins so they can take action (harden policies, check provider health). The PR author also sees the GitHub commit status failure and can click through to the violation page with retry button.

```typescript
const unavailableResults = conditionResults.filter((r) => r.dataUnavailable && !r.dataNotConfigured);
if (unavailableResults.length > 0) {
  const behavior = conditions.dataUnavailableBehavior ?? 'fail_open';
  const affectedProviders = [...new Set(unavailableResults.map((r) => r.condition.provider))];
  const retryAttempts = Math.max(...unavailableResults.map((r) => r.retryAttempts ?? 1));

  this.triggerQueue
    .add('data-unavailable-warning', {
      type: 'data_unavailable_warning',
      orgId,
      policyId: policy.id,
      policyName: policy.name,
      repo,
      prNumber,
      sha,
      behavior,
      affectedProviders,
      unavailableChecks: unavailableResults.map((r) => `${r.condition.provider}:${r.condition.check}`),
      passed,
      enforcementLevel,
      retryAttempts,
    }, {
      attempts: 2,
      removeOnComplete: { count: 50 },
      // TWO-LAYER DEDUP:
      // Layer 1 (BullMQ jobId): prevents duplicate queue entries for the same provider+SHA combo.
      //   Multiple policies failing due to the same provider outage → only one job queued per SHA.
      // Layer 2 (suppressionKey in handler): prevents spam during sustained outages across multiple PRs.
      //   Same org + same provider = max one notification per hour regardless of how many PRs are affected.
      jobId: `data-unavail:${affectedProviders.sort().join(',')}:${sha}`,
    })
    .catch((queueErr) => log.warn({ err: queueErr }, 'Failed to enqueue data-unavailable warning'));
}
```

#### 5. Advisory + Fail-Closed Handling
In `enforcement.service.ts`, after evaluateGroup when `enforcementLevel === 'advisory'` and data was unavailable with `fail_closed`:

The evaluation should still record `passed: false` in the condition results (correct behavior), but the commit status should still be `success` (advisory never blocks). The existing `determineStatusState()` already handles this correctly — advisory always returns `success`. No code change needed here, but we enhance the `formatDescription`:

```typescript
// In formatDescription(), add handling for advisory + fail_closed + data unavailable:
if (!passed && unavailableCount > 0 && level === 'advisory') {
  return this.truncateDescription(
    `Observing: ${unavailableCount} check${unavailableCount > 1 ? 's' : ''} blocked (data unavailable) — no action taken in Observe mode`,
  );
}
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- **Retry logic**: Mock fetchData to fail twice then succeed → verify data stored after 3rd attempt
- **Retry logic**: Mock fetchData to fail all 3 times → verify null stored with error + attempt count
- **Retry logic**: `ProviderCheckUnavailableError` → no retry, immediate `{ skipped: true }`
- **Retry timing**: Verify delays between attempts match FETCH_RETRY_DELAYS_MS
- **Notification emission**: Verify queue.add() called with plain-language body (no code identifiers)
- **Notification dedup**: Verify suppressionKey is provider-based, not policy-based
- **Advisory + fail_closed**: Verify status is still 'success' but conditionResults show passed: false
- **fetchMetadata passing**: Verify retryAttempts appears in ConditionEvalResult

#### Integration Tests:
- **End-to-end fail_closed**: Create policy, mock provider failure, verify deploy blocked
- **End-to-end notification**: Trigger data-unavailable event, verify notification in DB
- **Suppression**: Trigger 3 policies with same provider failing → verify only 1 notification

### Success Criteria:

#### Automated Verification:
- [ ] Retry tests pass (success after N failures, exhaustion after max)
- [ ] Notification queue receives events with plain-language bodies
- [ ] Suppression key is provider-based (same org + same provider = one notification)
- [ ] TypeScript compilation passes
- [ ] Existing evaluation tests still pass

#### Manual Verification:
- [ ] Disconnect mock provider, trigger eval → verify 3 retry attempts in logs
- [ ] Notification body contains "GitHub was unreachable" not "dataUnavailableBehavior"
- [ ] Rapid-fire evals with same provider down → only one notification per hour

---

## Phase 3: Frontend Configuration UI

### Overview
Add radio group to ClauseBuilder for `dataUnavailableBehavior`. Include InfoTooltip explaining the concept. Show advisory + fail_closed conflict warning. Add migration banner on edit page for legacy policies.

### Implementation:

#### 1. Data Unavailability Behavior Picker
**File**: `apps/web/src/components/policy-builder/clause-builder.tsx`
**Changes**: Add props and radio group section after conditions, before "Add condition" button

Add to props:
```typescript
interface ClauseBuilderProps {
  logic: 'and' | 'or';
  conditions: Clause[];
  onLogicChange: (logic: 'and' | 'or') => void;
  onConditionsChange: (conditions: Clause[]) => void;
  dataUnavailableBehavior: 'fail_closed' | 'skip' | 'fail_open';
  onDataUnavailableBehaviorChange: (value: 'fail_closed' | 'skip' | 'fail_open') => void;
  enforcementLevel?: 'advisory' | 'warn' | 'block';
  isEditMode?: boolean;
  forceExpanded?: boolean; // When true, overrides progressive disclosure (used for deep-link highlight)
}
```

Add imports (note: `framer-motion` is NOT currently imported in clause-builder.tsx — this is a new dependency for this component; it IS in the project's package.json):
```typescript
import { motion, AnimatePresence, useReducedMotion } from 'framer-motion';
import { ShieldAlert, ShieldOff, SkipForward, AlertTriangle } from 'lucide-react';
import { Tooltip } from '@/components/ui/tooltip';
// useRef is already imported in clause-builder.tsx (line 3)
```

Add the following to the **component body** (top-level, alongside existing hooks — NOT inside JSX):

```tsx
const prefersReducedMotion = useReducedMotion();

const BEHAVIOR_OPTIONS = [
  {
    value: 'fail_closed' as const,
    label: 'Block deploy',
    description: 'Treat as failing when provider data is unavailable',
    icon: ShieldAlert,
    recommended: true,
  },
  {
    value: 'skip' as const,
    label: 'Skip this check',
    description: 'Ignore the unavailable check — other conditions still decide the outcome. If all checks are skipped in an OR group, the group fails.',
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

// Hooks (declare at component body top, alongside existing useRef/useState hooks):
const behaviorRefs = useRef<Record<string, HTMLButtonElement | null>>({});

// Progressive disclosure: when default (fail_closed) is selected on edit pages,
// collapse to a single-line summary. Always expanded on creation (user must see it once).
// forceExpanded overrides (used for deep-link highlight from violation page).
const [behaviorExpanded, setBehaviorExpanded] = useState(
  forceExpanded || !isEditMode || dataUnavailableBehavior !== 'fail_closed'
);

// --- JSX (place this in the return block, after the "Add condition" button area): ---

// Collapsed view (only shown in edit mode when fail_closed is selected):
{!behaviorExpanded && isEditMode && (
  <button
    type="button"
    aria-expanded={false}
    aria-controls="behavior-picker-panel"
    onClick={() => setBehaviorExpanded(true)}
    className="mt-6 w-full flex items-center gap-2 rounded-lg border border-edge px-4 py-2.5 text-left hover:bg-surface-secondary/50 transition-colors focus-visible:ring-2 focus-visible:ring-accent/30 focus-visible:border-accent/40"
  >
    <ShieldAlert className="h-3.5 w-3.5 text-content-tertiary" />
    <span className="text-xs text-content-secondary flex-1">
      If provider data is unavailable: <strong className="text-content-primary">Block deploy</strong>
    </span>
    <span className="text-2xs text-accent">Change</span>
  </button>
)}

// Expanded view (always on creation page, togglable on edit):
{behaviorExpanded && (
<motion.div
  id="behavior-picker-panel"
  animate={{
    borderColor: dataUnavailableBehavior === 'fail_open'
      ? 'hsl(var(--warning))'
      : 'hsl(var(--edge))',
  }}
  transition={prefersReducedMotion ? { duration: 0 } : { duration: 0.15 }}
  className="mt-6 rounded-lg border p-4 bg-surface-secondary/50"
>
  <div className="flex items-center gap-1.5 mb-3">
    <p className="text-xs font-medium text-content-secondary">
      If provider data is unavailable
    </p>
    <Tooltip
      content="Sometimes TinyOps cannot reach GitHub, Vercel, or other services during a check (e.g., during an outage or network issue). This is rare — provider outages typically last minutes — but matters for security-critical pipelines. This controls whether deploys are blocked, skipped, or allowed when that happens."
      side="right"
    >
      <span className="text-content-tertiary hover:text-content-secondary cursor-help" role="img" aria-label="More information about data unavailability">
        <Info className="h-3.5 w-3.5" />
      </span>
    </Tooltip>
  </div>

  {logic === 'or' && dataUnavailableBehavior === 'skip' && (
    <p className="text-2xs text-content-tertiary mb-2">
      Only conditions that can be evaluated will determine the result.
    </p>
  )}

  <div
    role="radiogroup"
    aria-label="Data unavailability behavior"
    className="space-y-2"
    onKeyDown={(e) => {
      const options = BEHAVIOR_OPTIONS.map((o) => o.value);
      const idx = options.indexOf(dataUnavailableBehavior);
      let nextIdx = idx;
      if (e.key === 'ArrowDown' || e.key === 'ArrowRight') {
        e.preventDefault();
        nextIdx = (idx + 1) % options.length;
      }
      if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') {
        e.preventDefault();
        nextIdx = (idx - 1 + options.length) % options.length;
      }
      if (nextIdx !== idx) {
        onDataUnavailableBehaviorChange(options[nextIdx]);
        requestAnimationFrame(() => behaviorRefs.current[options[nextIdx]]?.focus());
      }
    }}
  >
    {BEHAVIOR_OPTIONS.map((option) => {
      const Icon = option.icon;
      const isSelected = dataUnavailableBehavior === option.value;
      return (
        <button
          key={option.value}
          ref={(el) => { behaviorRefs.current[option.value] = el; }}
          type="button"
          role="radio"
          aria-checked={isSelected}
          tabIndex={isSelected ? 0 : -1}
          onClick={() => onDataUnavailableBehaviorChange(option.value)}
          className={cn(
            'w-full flex items-start gap-3 rounded-lg border px-3 py-2.5 text-left transition-all',
            isSelected
              ? option.warning
                ? 'bg-warning/5 border-warning/40'
                : 'bg-accent/5 border-accent/40'
              : 'border-edge hover:border-edge-secondary',
          )}
        >
          <Icon className={cn(
            'h-4 w-4 mt-0.5 shrink-0',
            isSelected
              ? option.warning ? 'text-warning' : 'text-accent'
              : 'text-content-tertiary',
          )} />
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2">
              <span className="text-sm font-medium text-content-primary">
                {option.label}
              </span>
              {option.recommended && (
                <span className="text-2xs bg-accent/10 text-accent rounded-full px-1.5 py-0.5">
                  recommended
                </span>
              )}
              {option.warning && (
                <span className="text-2xs bg-warning/10 text-warning rounded-full px-1.5 py-0.5">
                  higher risk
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

  <div>
    <AnimatePresence>
      {dataUnavailableBehavior === 'fail_open' && (
        <motion.p
          initial={prefersReducedMotion ? false : { opacity: 0, height: 0 }}
          animate={{ opacity: 1, height: 'auto' }}
          exit={{ opacity: 0, height: prefersReducedMotion ? 'auto' : 0 }}
          transition={prefersReducedMotion ? { duration: 0 } : { duration: 0.15 }}
          className="mt-2 text-xs text-warning flex items-center gap-1.5 overflow-hidden"
        >
          <AlertTriangle className="h-3 w-3 shrink-0" />
          Deploys will proceed even when safety checks cannot be verified
        </motion.p>
      )}
    </AnimatePresence>
  </div>

  {/* Inline preview: shows what happens in each scenario */}
  <p className="mt-2 text-2xs text-content-tertiary italic" aria-live="polite" aria-atomic="true">
    {dataUnavailableBehavior === 'fail_closed' && 'If a provider went down right now, deploys would be blocked until it recovers.'}
    {dataUnavailableBehavior === 'skip' && 'If a provider went down right now, that check would be ignored and other conditions would still apply.'}
    {dataUnavailableBehavior === 'fail_open' && 'If a provider went down right now, deploys would proceed without this safety check.'}
  </p>

  {/* Advisory + fail_closed conflict warning */}
  {enforcementLevel === 'advisory' && dataUnavailableBehavior === 'fail_closed' && (
    <p className="mt-2 text-xs text-content-tertiary flex items-center gap-1.5">
      <Info className="h-3 w-3 shrink-0" />
      Since this policy is in Observe mode, deploys will not actually be blocked. This setting takes effect when you promote to Warn or Require.
    </p>
  )}

  {/* Note for edit pages: changes are forward-looking only */}
  {isEditMode && (
    <p className="mt-2 text-2xs text-content-tertiary">
      Changes apply to future evaluations only. To unblock a currently-blocked PR, use the retry button on the violation page.
    </p>
  )}

  <p className="mt-3 text-2xs text-content-tertiary">
    This setting applies to all conditions in this group. For different behavior per provider, split into separate policies.
  </p>
</motion.div>
)}
```

#### 2. Policy Creation Page — Wire State
**File**: `apps/web/src/app/(dashboard)/policies/new/page.tsx`
**Changes**: Add state, pass to ClauseBuilder, include in API payload

```typescript
// Add state (after existing state declarations):
const [dataUnavailableBehavior, setDataUnavailableBehavior] = useState<'fail_closed' | 'skip' | 'fail_open'>('fail_closed');

// Pass to ClauseBuilder (step === 2):
<ClauseBuilder
  logic={logic}
  conditions={conditions}
  onLogicChange={setLogic}
  onConditionsChange={setConditions}
  dataUnavailableBehavior={dataUnavailableBehavior}
  onDataUnavailableBehaviorChange={setDataUnavailableBehavior}
  enforcementLevel={enforcementLevel}
/>

// Include in create payload (in handleCreate):
conditions: {
  logic,
  conditions: conditions.filter((c) => c.provider && c.check && c.operator)
    .map((c) => ({
      provider: c.provider, check: c.check, operator: c.operator,
      ...(c.value ? { value: isNaN(Number(c.value)) ? c.value : Number(c.value) } : {}),
    })),
  dataUnavailableBehavior,
},

// In handleSelectTemplate, set default:
setDataUnavailableBehavior(template.conditions?.dataUnavailableBehavior ?? 'fail_closed');

// In clearTemplate:
setDataUnavailableBehavior('fail_closed');
```

#### 3. Policy Edit Page — Migration Banner
**File**: `apps/web/src/app/(dashboard)/policies/[id]/page.tsx`
**Changes**: Initialize from existing policy, show migration banner for legacy policies

```typescript
// Initialize state from loaded policy:
const [dataUnavailableBehavior, setDataUnavailableBehavior] = useState<'fail_closed' | 'skip' | 'fail_open'>(
  policy.conditions.dataUnavailableBehavior ?? 'fail_open'
);

// Handle ?highlight=dataUnavailableBehavior query param (deep-link from violation page):
const searchParams = useSearchParams();
const highlightBehavior = searchParams.get('highlight') === 'dataUnavailableBehavior';
const behaviorSectionRef = useRef<HTMLDivElement>(null);

useEffect(() => {
  if (highlightBehavior && behaviorSectionRef.current) {
    // forceExpanded prop handles expansion; this effect handles scroll + highlight
    behaviorSectionRef.current.scrollIntoView({ behavior: 'smooth', block: 'center' });
    behaviorSectionRef.current.classList.add('ring-2', 'ring-accent/50');
    setTimeout(() => behaviorSectionRef.current?.classList.remove('ring-2', 'ring-accent/50'), 2000);
  }
}, [highlightBehavior]);

// Pass isEditMode to ClauseBuilder on the edit page.
// Wrap in a div for the highlight ref (ClauseBuilder is not wrapped with forwardRef):
<div ref={behaviorSectionRef}>
  <ClauseBuilder
    logic={logic}
    conditions={conditions}
    onLogicChange={setLogic}
    onConditionsChange={setConditions}
    dataUnavailableBehavior={dataUnavailableBehavior}
    onDataUnavailableBehaviorChange={setDataUnavailableBehavior}
    enforcementLevel={enforcementLevel}
    isEditMode
    forceExpanded={highlightBehavior}
  />
</div>

// Migration banner state:
const [migrationBannerDismissed, setMigrationBannerDismissed] = useState(false);

// Migration banner (show when policy has no explicit setting and not dismissed):
{!policy.conditions.dataUnavailableBehavior && !migrationBannerDismissed && (
  <div className="rounded-lg bg-warning/5 border border-warning/20 px-4 py-3 flex items-start gap-3 mb-4">
    <AlertTriangle className="h-4 w-4 text-warning shrink-0 mt-0.5" />
    <div className="flex-1">
      <p className="text-xs font-medium text-content-primary">
        This policy allows deploys when provider data is unavailable
      </p>
      <p className="text-2xs text-content-tertiary mt-1">
        We recommend switching to "Block deploy" for stronger safety. When a provider like GitHub is unreachable, this policy currently allows deploys to proceed unchecked.
      </p>
      <Button
        variant="secondary"
        size="sm"
        onClick={() => {
          // Update LOCAL state only — avoids overwriting other unsaved edits.
          // The change will persist when the user saves the form normally.
          setDataUnavailableBehavior('fail_closed');
          setMigrationBannerDismissed(true);
          toast.success('Behavior set to "Block deploy" — save the policy to apply');
        }}
        className="mt-2"
      >
        Switch to Block deploy
      </Button>
      <button
        onClick={() => setMigrationBannerDismissed(true)}
        className="mt-2 ml-3 text-xs text-content-tertiary hover:text-content-secondary transition-colors"
        aria-label="Dismiss migration banner and keep allowing deploys when data is unavailable"
      >
        Keep allowing deploys when unavailable
      </button>
    </div>
  </div>
)}
```

#### 4. Shared Type Export for Frontend
**File**: `packages/shared/src/index.ts` (or wherever types are exported)
**Changes**: Export `DataUnavailableBehavior` and `dataUnavailableBehaviorEnum`

#### 5. Frontend Notification Preferences Label
**File**: `apps/web/src/app/(dashboard)/settings/notifications-tab.tsx`
**Changes**: Add `data_availability` to `CATEGORY_LABELS` and `CATEGORY_DESCRIPTIONS` maps so the settings UI renders a human-readable label:
```typescript
// In CATEGORY_LABELS:
data_availability: 'Data Availability',

// In CATEGORY_DESCRIPTIONS:
data_availability: 'Warnings when providers are unreachable during policy evaluation',
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- **ClauseBuilder**: Renders 3 radio options with correct labels
- **ClauseBuilder**: Calls `onDataUnavailableBehaviorChange` on click
- **ClauseBuilder**: Shows "higher risk" badge when `fail_open` selected
- **ClauseBuilder**: Shows advisory conflict note when `enforcementLevel === 'advisory'` + `fail_closed`
- **ClauseBuilder**: Shows tooltip on info icon
- **ClauseBuilder**: Shows OR-logic help text when `logic === 'or'` + `skip`
- **New policy page**: State defaults to `fail_closed`
- **Edit policy page**: Shows migration banner when `dataUnavailableBehavior` absent

#### Integration Tests:
- **Create flow**: Complete wizard → verify payload includes `dataUnavailableBehavior`
- **Edit flow**: Load legacy policy → verify banner shown, click "Switch" → verify state updates

### Success Criteria:

#### Automated Verification:
- [ ] Component renders without errors
- [ ] TypeScript compilation passes
- [ ] All aria attributes present (role="radiogroup", aria-checked, aria-label)
- [ ] Props correctly typed
- [ ] No console warnings

#### Manual Verification:
- [ ] Radio group visible below conditions in builder (step 2)
- [ ] Tooltip shows explanation on hover/focus of info icon
- [ ] Border animation on "Allow deploy" selection (respects reduced-motion)
- [ ] "Recommended" badge on "Block deploy"
- [ ] Advisory conflict note appears/disappears as enforcement level changes
- [ ] Migration banner on edit page for policies without the field
- [ ] "Switch to Block deploy" updates the radio selection
- [ ] Mobile responsive — cards stack properly at 375px

---

## Phase 4: Runtime UX & Override Enhancement

### Overview
Fix commit status target_url for data-unavailable blocks. Add retry button with full feedback loop (loading/success/failure). Implement auto-recovery (clear block when retry succeeds). Enhance override modal with data-unavailability context.

### Implementation:

#### 1. Fix Commit Status target_url for Data-Unavailable Blocks
**File**: `apps/api/src/modules/policies/enforcement.service.ts`
**Changes**: When evaluation fails due to data unavailability (not due to actual policy violation), link to the violation page (actionable) not the health page (informational)

The current code at line 242-244 already links normal evaluations to `/violations/${evaluation.id}`. The issue is that the `postFailOpenStatus()`, `postTimeoutStatus()`, and `postCircuitBreakerStatus()` methods link to `/policies/${policyId}?tab=health`.

For the new data-unavailable-block case (a normal evaluation where `passed: false` due to `fail_closed`), the code at line 242-244 will already produce the correct URL (`/violations/${evaluation.id}`). No change needed for this path — it uses the standard evaluation flow.

However, update `formatDescription` to include clearer messaging:
```typescript
// After the allUnavailable check (line 520):
if (allUnavailable && !passed) {
  return this.truncateDescription(
    'Blocked: provider unreachable — click Details to retry or override',
  );
}

if (!passed && unavailableCount > 0) {
  return this.truncateDescription(
    `Blocked: ${unavailableCount} check${unavailableCount > 1 ? 's' : ''} unreachable — click Details to retry`,
  );
}
```

#### 2. Retry Evaluation Endpoint
**File**: `apps/api/src/modules/policies/policies.controller.ts`
**Changes**: Add `POST /policies/:id/evaluations/:evalId/retry`

**Relationship to existing retry endpoint**: The existing `POST :id/retry-evaluation` operates at the webhook-delivery level (re-queues the entire BullMQ job via `evalQueueService.retryEvaluation(deliveryId)`). This new endpoint is user-initiated and operates at the evaluation level — it synchronously re-evaluates a specific PR/SHA and returns the result immediately for the retry-button UX. Both endpoints ultimately call `evaluatePoliciesForPR()` but serve different purposes (automated recovery vs. user-triggered retry).

**Rate limiting**: This endpoint triggers GitHub API calls, integration fetches, and DB writes. Must be throttled to prevent abuse during sustained outages (user clicking retry repeatedly). Apply per-PR/SHA rate limit of max 1 retry per 30 seconds (scoped to `${orgId}:${repo}:${prNumber}:${sha}`, not per-policy — since the endpoint re-evaluates ALL policies for the PR, per-policy scoping would allow circumvention).

**Note on scope**: This endpoint re-evaluates ALL policies for the PR (not just the one being retried), because if a provider recovers, all policies benefit. The frontend communicates this clearly (see Phase 4 Section 4). The response includes `otherPoliciesStillBlocking` so the UI can inform the user if other policies still block the PR.

```typescript
@Post(':id/evaluations/:evalId/retry')
@Roles('owner', 'admin', 'member')
async retryEvaluation(
  @Param('id') policyId: string,
  @Param('evalId') evaluationId: string,
  @Req() req: AuthenticatedRequest,
) {
  const orgId = req.user.orgId;

  // findEvaluation first — we need repo+prNumber+sha for the rate limit key
  const evaluation = await this.policiesService.findEvaluation(evaluationId, orgId);
  if (!evaluation) {
    throw new AppException({
      code: 'NOT_FOUND',
      message: 'Evaluation not found',
      status: 404,
      recoverable: false,
    });
  }

  // Rate limit: max 1 retry per PR/SHA per 30s (scoped to PR, NOT per-policy).
  // The retry endpoint re-evaluates ALL policies for this PR, so scoping per-policy
  // would let users bypass the limit by targeting different policies for the same PR.
  const rateLimitKey = `eval-retry:${orgId}:${evaluation.repo}:${evaluation.prNumber}:${evaluation.sha}`;
  if (!this.checkRateLimit(rateLimitKey, 30_000)) {
    throw new AppException({
      code: 'RATE_LIMITED',
      message: 'Please wait 30 seconds between retry attempts',
      status: 429,
      recoverable: true,
    });
  }

  // Re-evaluate all policies for the same PR/SHA
  const batch = await this.enforcementService.evaluatePoliciesForPR(
    orgId,
    evaluation.repo,
    evaluation.prNumber,
    evaluation.sha,
  );

  const policyResult = batch.results.find((r) => r.policyId === policyId);
  const otherBlockers = batch.results.filter(
    (r) => r.policyId !== policyId && !r.passed && r.enforcementLevel === 'block',
  );

  return {
    success: true,
    passed: policyResult?.passed ?? null,
    conditionResults: policyResult?.conditionResults ?? [],
    previouslyBlocked: !evaluation.passed,
    nowPassed: policyResult?.passed ?? false,
    autoRecovered: !evaluation.passed && (policyResult?.passed ?? false),
    otherPoliciesStillBlocking: otherBlockers.length,
    otherBlockingPolicies: otherBlockers.map((r) => r.policySlug),
  };
}

// Add to the controller class properties:
// NOTE: In-memory Map is acceptable here because retry rate-limiting is best-effort UX throttling,
// not a security boundary. In multi-instance deployments, worst case is 2x retry rate (one per instance).
// For a stricter approach, use the existing Redis-based PolicyWebhookService.checkRateLimit() pattern.
private readonly retryTimestamps = new Map<string, number>();
```

**New method in PoliciesService** (`apps/api/src/modules/policies/policies.service.ts`):
```typescript
async findEvaluation(evaluationId: string, orgId: string) {
  const db = getDb();
  const [evaluation] = await db
    .select({
      id: policyEvaluations.id,
      policyId: policyEvaluations.policyId,
      repo: policyEvaluations.repo,
      prNumber: policyEvaluations.prNumber,
      sha: policyEvaluations.sha,
      passed: policyEvaluations.passed,
      conditionResults: policyEvaluations.conditionResults,
    })
    .from(policyEvaluations)
    .innerJoin(policies, eq(policies.id, policyEvaluations.policyId))
    .where(and(
      eq(policyEvaluations.id, evaluationId),
      eq(policies.orgId, orgId),
    ))
    .limit(1);

  return evaluation ?? null;
}
```

**Cleanup**: Evict stale entries on each access to prevent unbounded memory growth:
```typescript
// Add this private method to the controller class:
private checkRateLimit(key: string, windowMs: number): boolean {
  // Evict expired entries on every access (cheap — Map.forEach is O(n) but n is bounded
  // by concurrent active retries across the org, typically <100)
  const now = Date.now();
  for (const [k, ts] of this.retryTimestamps) {
    if (now - ts > windowMs) {
      this.retryTimestamps.delete(k);
    }
  }

  const lastRetry = this.retryTimestamps.get(key);
  if (lastRetry && now - lastRetry < windowMs) {
    return false; // rate limited
  }
  this.retryTimestamps.set(key, now);
  return true; // allowed
}
```

The `checkRateLimit` call is already inlined in the retry endpoint above (line 1067).

#### 3. Auto-Recovery Logic

**Required imports for `enforcement.service.ts`**: Add `desc` to the `drizzle-orm` import and `policyOverrides` to the `@tinyops/db` import:
```typescript
import { eq, and, gte, sql, desc } from 'drizzle-orm';
import { getDb, policyEvaluations, policyOverrides } from '@tinyops/db';
```

In the retry endpoint above, if `autoRecovered: true` (was blocked, now passes), the EnforcementService already updates the GitHub commit status to `success` as part of the normal evaluation flow. The frontend uses this flag to show a success message.

Additionally, update the `evaluatePoliciesForPR` method to detect recovery: if a previous evaluation for the same policy+PR+SHA was `passed: false` with `dataUnavailable` conditions, and the new evaluation passes, emit a recovery notification:

**File**: `apps/api/src/modules/policies/enforcement.service.ts`
**Changes**: After inserting evaluation result (line 238), check for auto-recovery

```typescript
// After evaluation insert, check if this is a recovery from data-unavailability block.
// Filter by same SHA (not just same PR) and verify previous block had dataUnavailable conditions.
if (passed && evaluation) {
  const db = getDb();
  const [previousBlock] = await db
    .select({ id: policyEvaluations.id, conditionResults: policyEvaluations.conditionResults })
    .from(policyEvaluations)
    .where(and(
      eq(policyEvaluations.policyId, policy.id),
      eq(policyEvaluations.repo, repo),
      eq(policyEvaluations.prNumber, prNumber),
      eq(policyEvaluations.sha, sha),
      eq(policyEvaluations.passed, false),
    ))
    .orderBy(desc(policyEvaluations.evaluatedAt))
    .limit(1);

  // Only log as auto-recovery if the previous block had data-unavailable conditions
  // AND no override was already approved for this SHA (avoid double-posting success status)
  const hadUnavailableData = previousBlock && (previousBlock.conditionResults as ConditionEvalResult[])?.some(
    (r) => r.dataUnavailable,
  );
  if (hadUnavailableData) {
    // Check if an override was already approved (avoid conflict)
    const [existingOverride] = await db
      .select({ id: policyOverrides.id })
      .from(policyOverrides)
      .where(and(
        eq(policyOverrides.evaluationId, previousBlock.id),
        eq(policyOverrides.status, 'approved'),
      ))
      .limit(1);

    if (!existingOverride) {
      log.info(
        { policyId: policy.id, repo, prNumber, sha },
        'Auto-recovery: evaluation now passes after previous data-unavailability block',
      );
    }
    // If override exists, the success status was already posted by the override flow.
    // The new evaluation's success status is still posted (idempotent on GitHub) but we skip the log.
  }
}
```

#### 4. Violation Detail Page — Data Unavailability Explanation + Retry Button
**File**: `apps/web/src/app/violations/[id]/page.tsx`

**Note on page location**: The violation page is accessible from GitHub commit status links. Verify that the retry button only renders for authenticated sessions (the page may show a sign-in prompt for unauthenticated users). The retry endpoint returns 401 for unauthenticated requests, and the button should be conditionally rendered based on session state.

**Required additions**: Add `import { useRouter } from 'next/navigation'` and declare `const router = useRouter()` in the component body (needed for `router.refresh()` after successful retry).

**IMPORTANT — Remove stale copy**: The existing violation page (line ~321-325) has a banner that reads "All data sources were unavailable. This check auto-passed to keep your PR unblocked." This is now incorrect for fail-closed policies where `passed: false`. Replace that entire block with the new data-unavailability banner below, which handles both passed and blocked states correctly. The new banner renders conditionally based on `unavailableConditions.length > 0` (not just `allUnavailable`), covering partial and total unavailability.

**Changes**: Add a prominent explanation banner distinguishing "data unavailable" from "policy violation", then add retry button with loading → success/failure → page update

**4a. Update ViolationData interface** in `apps/web/src/app/violations/[id]/page.tsx`:

Update the `conditionResults` type in the `ViolationData` interface (line ~23-29) to include the new fields:
```typescript
conditionResults: Array<{
  condition: { provider: string; check: string; operator: string; value?: unknown };
  passed: boolean;
  actualValue: unknown;
  message: string;
  dataUnavailable?: boolean;
  dataNotConfigured?: boolean;
  retryAttempts?: number;
  skipped?: boolean;
}>;
```

**4b. Data-unavailability explanation banner + retry button**:

```tsx
// Data-unavailability explanation card — the #1 piece of information for a blocked developer.
// This MUST be visually distinct from a normal policy failure.
const unavailableConditions = evaluation.conditionResults.filter((r) => r.dataUnavailable && !r.dataNotConfigured);
const allUnavailable = unavailableConditions.length === evaluation.conditionResults.length;
const affectedProviders = [...new Set(unavailableConditions.map((r) => r.condition.provider))];

{unavailableConditions.length > 0 && (
  <div className="rounded-lg border border-warning/30 bg-warning/5 p-4 mb-4">
    <div className="flex items-start gap-3">
      <AlertTriangle className="h-5 w-5 text-warning shrink-0 mt-0.5" />
      <div className="flex-1">
        <h3 className="text-sm font-medium text-content-primary">
          {allUnavailable
            ? 'Your code was not evaluated — all providers unreachable'
            : `${unavailableConditions.length} check${unavailableConditions.length > 1 ? 's' : ''} could not run`}
        </h3>
        <p className="text-xs text-content-secondary mt-1">
          {affectedProviders.join(' and ')} was unreachable during evaluation
          {unavailableConditions[0]?.retryAttempts && unavailableConditions[0].retryAttempts > 1
            ? ` (tried ${unavailableConditions[0].retryAttempts} times)`
            : ''}.
          {!evaluation.passed
            ? ' This deploy was blocked because your policy is set to "Block deploy" when data is unavailable — not because your code failed a check.'
            : ' The condition was skipped per your policy settings.'}
        </p>
        <p className="text-2xs text-content-tertiary mt-1">
          This is usually caused by a temporary provider outage. Try again in a few minutes.
        </p>
        <a
          href={`/policies/${evaluation.policyId}?highlight=dataUnavailableBehavior`}
          className="text-2xs text-accent hover:text-accent-muted mt-1.5 inline-block"
        >
          Change this policy&apos;s unavailability behavior
        </a>
      </div>
    </div>
  </div>
)}
```

Add the retry button and state below the banner:

```tsx
const [retrying, setRetrying] = useState(false);
const [retryResult, setRetryResult] = useState<'success' | 'still_blocked' | null>(null);
const [cooldownSeconds, setCooldownSeconds] = useState(0);
const cooldownRef = useRef<NodeJS.Timeout | null>(null);

// Cleanup timer on unmount
useEffect(() => {
  return () => { if (cooldownRef.current) clearInterval(cooldownRef.current); };
}, []);

const handleRetryEvaluation = async () => {
  setRetrying(true);
  setRetryResult(null);
  try {
    // New API client method (add to api-client.ts):
    // retryPolicyEvaluation: (policyId: string, evalId: string) =>
    //   request<RetryResult>(`/api/policies/${policyId}/evaluations/${evalId}/retry`, { method: 'POST' })
    // Note: distinct from existing retryEvaluation(id) which hits POST /api/policies/:id/retry-evaluation
    const result = await apiClient.retryPolicyEvaluation(policyId, evaluationId);
    if (result.nowPassed) {
      setRetryResult('success');
      if (result.otherPoliciesStillBlocking > 0) {
        toast.success('This policy now passes!', {
          description: `However, ${result.otherPoliciesStillBlocking} other ${result.otherPoliciesStillBlocking === 1 ? 'policy' : 'policies'} still ${result.otherPoliciesStillBlocking === 1 ? 'blocks' : 'block'} this PR (${result.otherBlockingPolicies.join(', ')}).`,
        });
      } else {
        toast.success('Re-evaluation passed! The PR check has been updated.', {
          description: 'The provider is back online and all conditions passed.',
        });
      }
      // Refresh evaluation data after short delay for page state update
      setTimeout(() => router.refresh(), 2000);
    } else {
      setRetryResult('still_blocked');
      toast.warning('Still blocked — provider still unreachable', {
        description: 'You can try again in 30 seconds or request an override.',
      });
    }
  } catch (err) {
    if ((err as ApiError)?.status === 429) {
      toast.warning('Please wait 30 seconds between retry attempts');
      setCooldownSeconds(30);
      if (cooldownRef.current) clearInterval(cooldownRef.current);
      cooldownRef.current = setInterval(() => {
        setCooldownSeconds((s) => {
          if (s <= 1) { if (cooldownRef.current) clearInterval(cooldownRef.current); return 0; }
          return s - 1;
        });
      }, 1000);
    } else {
      toast.error('Retry failed — try again in a few minutes or request an override');
    }
  } finally {
    setRetrying(false);
  }
};

// Button rendering:
<div aria-live="polite" aria-atomic="true">
  <Button
    variant="secondary"
    size="sm"
    onClick={handleRetryEvaluation}
    disabled={retrying || retryResult === 'success' || cooldownSeconds > 0}
    loading={retrying}
  >
    {retrying
      ? 'Re-running checks...'
      : retryResult === 'success'
        ? 'Passed!'
        : cooldownSeconds > 0
          ? `Retry available in ${cooldownSeconds}s`
          : 'Re-run all checks'}
  </Button>
</div>
<p className="text-2xs text-content-tertiary mt-1">
  Re-checks all policies for this PR to see if providers have recovered.
</p>
```

#### 5. Override Modal Enhancement for Data-Unavailability
**File**: `apps/web/src/app/violations/[id]/page.tsx` (the override request form is inline in this page — state vars `showOverrideForm`, `overrideReason` at lines 85-89)
**Changes**: When blocked by data unavailability, add context and pre-fill reason

```tsx
const hasUnavailableData = evaluation.conditionResults?.some((r) => r.dataUnavailable);

// In the override request section:
{hasUnavailableData && (
  <div className="rounded-md bg-surface-secondary/80 border border-edge p-3 mb-3">
    <p className="text-xs text-content-secondary">
      This deploy was blocked because provider data was unavailable, not because a condition actually failed.
      If you're confident the deploy is safe, you can override this block.
    </p>
  </div>
)}

// Pre-fill reason:
const defaultReason = hasUnavailableData
  ? 'Provider outage — deploying despite unavailable safety check data'
  : '';
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- **Retry endpoint**: Returns correct shape (success, passed, autoRecovered fields)
- **Retry endpoint**: 404 for non-existent evaluation
- **Retry endpoint**: Org-scoped (can't retry another org's evaluation)
- **formatDescription**: Correct message for data-unavailable block
- **formatDescription**: Correct message for data-unavailable pass (advisory mode)

#### Integration Tests:
- **Retry flow**: Create blocked eval, mock provider recovery, retry → verify passes
- **Retry flow**: Create blocked eval, provider still down, retry → verify still blocked response
- **Auto-recovery**: Verify commit status updated to success when retry passes
- **Override modal**: Data-unavailable context shown, reason pre-filled

### Success Criteria:

#### Automated Verification:
- [ ] Retry endpoint returns correct response shapes
- [ ] Auto-recovery detection works
- [ ] TypeScript compilation passes
- [ ] API client method typed correctly

#### Manual Verification:
- [ ] Click "Retry evaluation" → loading spinner → success toast (if provider recovers)
- [ ] Click "Retry evaluation" → loading spinner → warning toast (if still down)
- [ ] After successful retry, page refreshes showing passing status
- [ ] Commit status on GitHub shows "success" after recovery
- [ ] Override modal shows data-unavailability context
- [ ] Override reason pre-filled with appropriate message
- [ ] GitHub PR check "Details" link goes to violation page (not health page)

---

## Phase 5: Migration & Bulk Actions

### Overview
Add "Harden all policies" bulk action for existing policies that lack `dataUnavailableBehavior`. Add in-app notification to org admins about the new setting. Show a policies list filter for un-hardened policies.

### Implementation:

#### 1. Bulk "Harden All" Endpoint
**File**: `apps/api/src/modules/policies/policies.controller.ts`
**Changes**: Add `POST /policies/bulk/harden` endpoint

```typescript
// IMPORTANT: Place ABOVE @Post(':id/...') routes to avoid NestJS wildcard capture.
@Post('bulk/harden')
@Roles('owner', 'admin')
async hardenAllPolicies(@Req() req: AuthenticatedRequest) {
  const orgId = req.user.orgId;
  return this.policiesService.hardenAllPolicies(orgId);
}
```

**New method in PoliciesService** (`apps/api/src/modules/policies/policies.service.ts`):

**Required imports**: `import { eq, and, sql, inArray } from 'drizzle-orm'` and `import { getDb, policies } from '@tinyops/db'` (some may already be imported — add `inArray` if missing).

```typescript
async hardenAllPolicies(orgId: string) {
  const db = getDb();

  // Find policies without explicit dataUnavailableBehavior
  const unhardened = await db
    .select({ id: policies.id, conditions: policies.conditions })
    .from(policies)
    .where(and(
      eq(policies.orgId, orgId),
      eq(policies.isActive, true),
    ))
    .limit(200);

  const toUpdate = unhardened.filter((p) => {
    // Defensive: guard against malformed JSONB (null, non-object, missing conditions array).
    // Production data should always be valid (validated on write), but bulk operations
    // must not crash on a single malformed row.
    if (p.conditions == null || typeof p.conditions !== 'object' || Array.isArray(p.conditions)) return false;
    const cond = p.conditions as Record<string, unknown>;
    if (!Array.isArray(cond.conditions)) return false;
    return !(cond as PolicyConditionGroup).dataUnavailableBehavior;
  });

  if (toUpdate.length === 0) {
    return { updated: 0, message: 'All policies already have explicit data unavailability behavior' };
  }

  // Batch update — QR-001 compliant
  const ids = toUpdate.map((p) => p.id);
  await db
    .update(policies)
    .set({
      conditions: sql`jsonb_set(${policies.conditions}, '{dataUnavailableBehavior}', '"fail_closed"')`,
      updatedAt: new Date(),
    })
    .where(inArray(policies.id, ids));

  return { updated: toUpdate.length, message: `${toUpdate.length} policies updated to "Block deploy" behavior` };
}
```

#### 2. Unhardened Policy Count Endpoint
**File**: `apps/api/src/modules/policies/policies.controller.ts`
**Changes**: Add `GET /policies/unhardened-count`

```typescript
// IMPORTANT: This route MUST be placed ABOVE @Get(':id') in the controller (e.g., after
// @Get('stale-checks')). NestJS matches routes top-down; ':id' would capture 'unhardened-count'.
// The policies controller already has class-level guards (JwtGuard, RoleFreshnessGuard,
// OrgGuard, RolesGuard). New endpoints inherit these automatically.
@Get('unhardened-count')
async getUnhardenedCount(@Req() req: AuthenticatedRequest) {
  const orgId = req.user.orgId;
  const db = getDb();
  const all = await db
    .select({ conditions: policies.conditions })
    .from(policies)
    .where(and(
      eq(policies.orgId, orgId),
      eq(policies.isActive, true),
    ))
    .limit(200);

  const count = all.filter((p) => {
    if (p.conditions == null || typeof p.conditions !== 'object' || Array.isArray(p.conditions)) return false;
    const cond = p.conditions as Record<string, unknown>;
    if (!Array.isArray(cond.conditions)) return false;
    return !(cond as PolicyConditionGroup).dataUnavailableBehavior;
  }).length;

  // Count recent evaluations with data-unavailability (last 30 days)
  const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
  const [outageRow] = await db
    .select({ count: sql<number>`count(*)` })
    .from(policyEvaluations)
    .innerJoin(policies, eq(policies.id, policyEvaluations.policyId))
    .where(and(
      eq(policies.orgId, orgId),
      gte(policyEvaluations.evaluatedAt, thirtyDaysAgo),
      sql`${policyEvaluations.conditionResults}::jsonb @> '[{"dataUnavailable": true}]'`,
    ))
    .limit(1);

  return { count, recentOutageCount: outageRow?.count ?? 0 };
}
```

#### 3. Migration Banner on Policies List Page
**File**: `apps/web/src/app/(dashboard)/policies/page.tsx`
**Changes**: Show banner when unhardened policies exist

```tsx
const [unhardenedCount, setUnhardenedCount] = useState<number | null>(null);
const [recentOutageCount, setRecentOutageCount] = useState(0);
const [hardening, setHardening] = useState(false);

useEffect(() => {
  apiClient.getUnhardenedPolicyCount()
    .then((r) => {
      setUnhardenedCount(r.count);
      setRecentOutageCount(r.recentOutageCount ?? 0);
    })
    .catch(() => setUnhardenedCount(0));
}, []);

const [showHardenConfirm, setShowHardenConfirm] = useState(false);

const handleHardenAll = async () => {
  setHardening(true);
  try {
    const result = await apiClient.hardenAllPolicies();
    toast.success(`${result.updated} policies updated to "Block deploy" behavior`);
    setUnhardenedCount(0);
    setShowHardenConfirm(false);
  } catch {
    toast.error('Failed to update policies');
  } finally {
    setHardening(false);
  }
};

// Confirmation modal (uses ConfirmationModal from @/components/ui/confirmation-modal):
<ConfirmationModal
  open={showHardenConfirm}
  variant="warning"
  title="Harden all policies"
  description={`This will update ${unhardenedCount} ${unhardenedCount === 1 ? 'policy' : 'policies'} to block deploys when provider data is unavailable. This takes effect on the next evaluation — existing blocked PRs are not affected. You can revert individual policies from their edit page.`}
  confirmLabel="Harden all"
  confirmingLabel="Hardening..."
  onConfirm={handleHardenAll}
  onCancel={() => setShowHardenConfirm(false)}
  confirming={hardening}
/>

// Render banner:
{unhardenedCount !== null && unhardenedCount > 0 && (
  <div role="status" className="rounded-lg bg-warning/5 border border-warning/20 px-4 py-3 flex items-center gap-3 mb-6">
    <ShieldAlert className="h-5 w-5 text-warning shrink-0" />
    <div className="flex-1">
      <p className="text-sm font-medium text-content-primary">
        {unhardenedCount} {unhardenedCount === 1 ? 'policy allows' : 'policies allow'} deploys when provider data is unavailable
      </p>
      <p className="text-xs text-content-tertiary mt-0.5">
        When a provider like GitHub is unreachable, these policies let deploys through unchecked.
        {recentOutageCount > 0
          ? ` Provider outages affected ${recentOutageCount} evaluation${recentOutageCount > 1 ? 's' : ''} in the last 30 days.`
          : ' No outages recorded yet — we recommend hardening proactively.'}
      </p>
    </div>
    <Button
      variant="secondary"
      size="sm"
      onClick={() => setShowHardenConfirm(true)}
    >
      Harden all
    </Button>
  </div>
)}
```

#### 4. One-Time In-App Notification to Admins
**File**: `apps/api/src/modules/policies/policies.module.ts` (or a migration script)
**Changes**: On first deploy after this feature ships, emit a one-time notification to org admins who have policies without the field

This is best done as a one-time job. Add to the policy evaluation queue service's startup or as a scheduled job:

```typescript
// In a one-time migration job (run once on deploy):
async emitMigrationNotifications() {
  const db = getDb();
  const orgs = await db
    .selectDistinct({ orgId: policies.orgId })
    .from(policies)
    .where(eq(policies.isActive, true))
    .limit(500);

  for (const { orgId } of orgs) {
    const unhardened = await db
      .select({ id: policies.id })
      .from(policies)
      .where(and(
        eq(policies.orgId, orgId),
        eq(policies.isActive, true),
      ))
      .limit(100);

    const count = unhardened.filter(/* ... check for missing field */).length;
    if (count === 0) continue;

    await this.triggerQueue.add('system-alert', {
      type: 'system_alert',
      orgId,
      title: 'New: configurable fail behavior for policies',
      body: `You can now control what happens when a provider is unreachable during policy checks. ${count} of your policies use the default (allow deploy). Visit Policies to review your settings.`,
      severity: 'warning',
    }, {
      attempts: 1,
      removeOnComplete: { count: 10 },
      jobId: `migration-362:${orgId}`,
    });
  }
}
```

Mark this as a one-time operation using a feature flag or DB marker to prevent re-running.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- **Harden endpoint**: Updates all policies without explicit behavior to `fail_closed`
- **Harden endpoint**: Returns count of updated policies
- **Harden endpoint**: No-op when all policies already hardened
- **Harden endpoint**: Admin-only (role guard)
- **Unhardened count**: Returns correct count filtering by missing field

#### Integration Tests:
- **Bulk harden**: Create 3 policies (1 with behavior, 2 without) → harden → verify 2 updated
- **Migration notification**: Verify one-time notification emitted per org

### Success Criteria:

#### Automated Verification:
- [ ] Harden endpoint updates correct policies
- [ ] Count endpoint returns accurate number
- [ ] Role guard prevents non-admin access
- [ ] Migration job is idempotent (jobId dedup)
- [ ] No QR-001 violation (batch update, not loop)
- [ ] Query has `.limit(200)` (QR-002)

#### Manual Verification:
- [ ] Banner appears on policies list when unhardened policies exist
- [ ] "Harden all" button updates and banner disappears
- [ ] Toast confirms number of updated policies
- [ ] One-time notification appears for org admins
- [ ] After hardening, no banner on reload

---

## Testing Strategy

Tests are written alongside each phase (TDD approach):

| Phase | Unit Tests | Integration Tests | Focus |
|-------|-----------|-------------------|-------|
| 1 | 11 cases for evaluateGroup() behaviors | Policy CRUD with new field | Correctness of fail behavior + backward compat |
| 2 | Retry logic, notification content, dedup | E2E with mocked provider failure | Retry timing, plain-language messages, suppression |
| 3 | Component rendering, accessibility, tooltips | Creation/edit flow with new field | UI correctness, a11y, conflict warnings |
| 4 | Retry endpoint, auto-recovery, status format | Override flow with data-unavailable context | User flows, feedback loops |
| 5 | Bulk harden, count, role guards | Migration notification, batch update | Admin operations, idempotency |

## Performance Considerations

- **Retry adds latency**: Worst-case 12s per check (3 attempts x 3s timeout + 1s + 2s inter-retry delays = 0+3+1+3+2+3). Fetches are parallelized via `Promise.allSettled`, so total wall-clock time for the slowest check is 12s. **CRITICAL: Move the `EVALUATION_TIMEOUT_MS` deadline AFTER the fetch phase.** The current code sets `const deadline = Date.now() + EVALUATION_TIMEOUT_MS` at line 82 (start of function). If the retry window exceeds 5s, the per-policy loop at line 133 (`if (Date.now() > deadline)`) will immediately time out ALL policies — contradicting fail-closed. Fix: move the deadline assignment to after `await Promise.allSettled(fetchPromises)` (after line 117):
  ```typescript
  await Promise.allSettled(fetchPromises);
  const deadline = Date.now() + EVALUATION_TIMEOUT_MS; // MOVED: deadline starts AFTER fetch phase
  ```
  This ensures the 5s timeout applies only to the evaluation loop, not the fetch+retry window. The evaluation webhook already has 3-retry at a higher level. **Intentional hardening**: adding `withTimeout` to the main fetch path (previously only in dry-run) means previously-succeeding fetches that took >3s will now timeout — this is an intentional improvement to bound fetch latency.
- **Notification dedup**: Provider-based suppression key prevents flooding during sustained outages. BullMQ `jobId` dedup prevents duplicate queue entries per SHA.
- **No DDL migration**: JSONB column absorbs the new field. Bulk harden uses `jsonb_set` (single UPDATE, not per-row).
- **Frontend bundle**: Radio group is ~60 lines of JSX. Framer Motion is new to ClauseBuilder but already in project deps and tree-shaken. Tooltip component already exists.
- **Retry endpoint**: Re-evaluates all policies for the PR (not just one). This is intentional — if one provider recovered, all policies benefit. Cost is same as a normal webhook evaluation.

## Quality Rules Compliance (REQUIRED)

| Rule | Relevant? | How Satisfied |
|------|-----------|---------------|
| QR-001: No sequential loop updates | Yes | Bulk harden uses single `db.update().where(inArray())`. Retry loop is per-check (parallelized). Migration notification loops orgs but is one-time, not in hot path. |
| QR-002: All queries must have limits | Yes | Unhardened count query has `.limit(200)`. Bulk harden query has `.limit(200)`. Recovery check has `.limit(1)`. |
| QR-003: No raw parseInt | No | No numeric parsing added |
| QR-004: JSONB typed access | Yes | `PolicyConditionGroup` type already applied to `conditions` column. New field included in type. `jsonb_set` for bulk update uses explicit path. |
| QR-005: Rate limiting must fail closed | Yes | This fix IS the fail-closed implementation for policy evaluation |
| QR-006: Dedup/idempotency TTL | Yes | Notification suppression: 1hr window. BullMQ jobId for queue-level dedup. Migration uses jobId per-org. |
| QR-007: Token validation format | No | No token handling |
| QR-008: Public endpoints rate limited | No | All new endpoints use AuthGuard + OrgGuard. Harden uses RoleGuard. |
| QR-009: Fire-and-forget error logging | Yes | `triggerQueue.add().catch(err => log.warn(...))` pattern used for all queue operations |
| QR-010: Loops must have timeouts | Yes | Retry loop bounded to 3 attempts. Each attempt has 3s timeout via `withTimeout()`. |
| QR-011: DB commit before fallible side-effects | Yes | Evaluation result inserted BEFORE notification queued (existing pattern preserved). Recovery check is read-only. |
| QR-012: No hardcoded string literals for enums | Yes | `DataUnavailableBehavior` type + Zod enum for validation. Behavior compared via typed variable. |
| QR-013: Centralized config | Yes | Retry delays as module-scope const. No `process.env` usage. |
| QR-014: Don't conflate distinct states | Yes | `dataUnavailable: true` + `dataNotConfigured: true` are distinct flags. "Provider down" and "check not configured" have separate code paths and user-facing messages. |
| QR-015: Bulk-load before loop | Yes | Migration job loads all policies per org before checking, not per-policy queries in a loop. |

## Migration Notes

- **No DDL migration** — `conditions` is JSONB, new field is a new key in the object
- **Backward compatibility**: Existing policies without `dataUnavailableBehavior` use `?? 'fail_open'` fallback (preserves current behavior)
- **New policy default**: `fail_closed` set at creation time in the service layer
- **Bulk harden path**: Admin can upgrade all legacy policies with one click
- **Proactive notification**: One-time alert to org admins about the improvement
- **Rollback path**: Revert code changes — existing policies continue working (field is optional, fallback handles absence)

## References

- Original issue: [#362](https://github.com/Okekejr/tinyops/issues/362)
- Condition service (bug): `apps/api/src/modules/engine/condition.service.ts:32-43`
- Enforcement service: `apps/api/src/modules/policies/enforcement.service.ts`
- Override system: `apps/api/src/modules/policies/overrides.service.ts`
- Policy schema (types): `packages/shared/src/types/policy.ts`
- Policy schema (validation): `packages/shared/src/validation/policy-schema.ts`
- DB schema: `packages/db/src/schema/policies.ts`
- ClauseBuilder: `apps/web/src/components/policy-builder/clause-builder.tsx`
- Enforcement picker (pattern): `apps/web/src/components/policy-builder/enforcement-picker.tsx`
- ConditionResultRow: `apps/web/src/components/policies/condition-result-row.tsx`
- Notification processor: `apps/api/src/modules/notifications/notification-trigger.processor.ts`
- Policy evaluation processor (retry): `apps/api/src/modules/policies/policy-evaluation.processor.ts`
- UX design spec: `docs/projects/policy-fail-closed-362/ux-design-spec.md`
