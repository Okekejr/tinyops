## AI Context Summary

- **Purpose**: Fix silent error swallowing in approval execution and enforcement services -- surface failures to users with honest, actionable feedback
- **Use When**: Implementing issue #202 fixes across backend services, shared types, and frontend components
- **Key Components**: approvals.service.ts, enforcement.service.ts, condition.service.ts, approvals page, policy detail page, api-client.ts, shared types
- **Critical Dependencies**: Existing notification service, Sonner toast library, Framer Motion, Badge component, computeHealth()
- **Common Patterns**: AppException, structured Pino logging, NotifyParams, EvaluationRow, historyDecisionBadge, showErrorToast
- **Related Files**: `.context/review-business-202.md`, `.context/review-ux-202.md`, `.context/review-consumer-202.md`

# Fix Silent Error Swallowing -- Implementation Plan

**Issue**: [#202](https://github.com/Okekejr/tinyops/issues/202)

## Skills To Be Used

- **manage-tests**: Use when implementing tests in Phases 1-4

## Overview

Multiple critical error paths silently suppress failures, leaving users with no feedback when operations fail. This fix addresses three findings across the approval and enforcement services, plus all user-facing gaps identified in the business, UX, and consumer reviews.

The core principle: **honest reporting over clean-looking dashboards**. "I don't know" is more trustworthy than false "all good."

## Current State Analysis

### Finding 1: Approval Execution Error Discarded
- **File**: `apps/api/src/modules/approvals/approvals.service.ts:143-145`
- **What**: `catch { finalStatus = 'approved_execution_failed'; }` -- error object discarded, no logging
- **Impact**: Users approve actions that silently fail. Notification says "Approved" even when execution failed. No retry path in UI.

### Finding 2: Enforcement Data Fetch Failures Hidden
- **File**: `apps/api/src/modules/policies/enforcement.service.ts:77-79`
- **What**: `fetchData()` failure → `dataMap.set(key, null)` → condition evaluates with `null` → `passed: true` with message "Data unavailable, skipped"
- **File**: `apps/api/src/modules/engine/condition.service.ts:32-42`
- **What**: Null data is treated as a pass. AND logic continues, OR logic short-circuits to pass.
- **Impact**: Policy evaluations report "All checks passing" on commit status even when data was simply unavailable. False confidence.

### Finding 3: evaluateAll Returns Empty on Total Failure
- **File**: `apps/api/src/modules/policies/enforcement.service.ts:232-234`
- **What**: If all policies throw, `results` array is empty. Returned as `[]`. Caller interprets as "no policies matched."
- **Impact**: No commit status posted. Looks like TinyOps isn't installed. No difference between "no policies apply" and "everything broke."

### Frontend Gaps Discovered
- `historyDecisionBadge()` (`approvals/page.tsx:392-397`) -- no case for `approved_execution_failed`, renders raw string
- History tab (`page.tsx:133-136`) -- only fetches `approved`, `denied`, `expired` -- excludes execution failures
- No `retryExecution` method in `api-client.ts` -- backend endpoint exists, zero frontend wiring
- Notification after approval (`service.ts:165-187`) -- always sends "Approved" regardless of execution failure
- `EvaluationRow` (`policies/[id]/page.tsx:51-115`) -- no indicator for conditions that evaluated with null/missing data
- `formatDescription()` (`enforcement.service.ts:362`) -- returns "All checks passing" even when some conditions had null data

## What We're NOT Doing

- Full condition evaluator audit for every operator's null handling (scope creep risk per business review)
- New database columns or migrations -- all changes use existing JSONB fields and in-memory types
- Enforcement log timeline page (deferred -- would need new API endpoint and page)
- Auto-retry mechanism for failed approval executions
- Data source health monitoring dashboard

## Implementation Approach

Four phases, each self-contained and independently shippable:

1. **Phase 1** (Backend) -- Fix the three silent catch blocks + add structured error context
2. **Phase 2** (Types + API) -- Extend shared types, add `dataConfidence` to evaluation results, wire retry API client
3. **Phase 3** (Frontend -- Approvals) -- Execution failure badge, retry button, fixed notifications, history tab
4. **Phase 4** (Frontend -- Policies) -- Data confidence indicator on evaluations, degraded commit status descriptions

---

## Phase 1: Backend -- Stop Swallowing Errors

### Overview
Fix all three silent catch blocks. Add structured error logging, capture error details in audit trails, and change condition evaluation to mark null data as `inconclusive` instead of `passed`.

### Implementation

#### 1. Log approval execution error and capture error message
**File**: `apps/api/src/modules/approvals/approvals.service.ts`
**Lines**: 143-145

Replace the empty catch block:

```typescript
// BEFORE (line 143-145):
catch {
  finalStatus = 'approved_execution_failed';
}

// AFTER:
catch (err) {
  finalStatus = 'approved_execution_failed';
  log.error(
    { err, approvalId, orgId: existing.orgId, ruleId: existing.ruleId, actionType: existing.actionType },
    'Approval execution failed',
  );
  executionError = err instanceof Error ? err.message : String(err);
}
```

Add `let executionError: string | undefined;` alongside `finalStatus` (line 134).

Include `executionError` in the audit metadata (line 161):
```typescript
metadata: { actionType: existing.actionType, ruleId: existing.ruleId, executionStatus: finalStatus, executionError },
```

Also store the `executionError` on the approval record itself via the `ruleSnapshot` JSONB field (avoids a migration -- reuses existing JSONB column):
```typescript
const [updated] = await db
  .update(approvals)
  .set({
    status: finalStatus,
    resolvedAt: new Date(),
    resolvedBy: responderId,
    executedAt,
    ...(executionError && {
      ruleSnapshot: { ...(existing.ruleSnapshot as any), executionError },
    }),
  })
  .where(eq(approvals.id, approvalId))
  .returning();
```

This makes `executionError` available in `listByOrg` responses without a JOIN or schema change. The frontend reads it via `(approval.ruleSnapshot as any)?.executionError`.

#### 2. Change notification on execution failure
**File**: `apps/api/src/modules/approvals/approvals.service.ts`
**Lines**: 164-187

After the audit write, branch notification based on `finalStatus`:

```typescript
if (finalStatus === 'approved_execution_failed') {
  this.notificationsService.notify({
    orgId: existing.orgId,
    category: 'approvals',
    title: `Action failed: ${ruleName}`,
    body: `Your request was approved. The triggered action failed: ${executionError ?? 'Unknown error.'}`,
    actionUrl: `${FRONTEND_URL}/approvals?tab=history&status=approved_execution_failed`,
    resourceType: 'approval',
    resourceId: approvalId,
    severity: 'danger',
    recipients: [{ userId: existing.requestedBy, email: '', role: 'requester' }],
    emailTemplateId: 'approval-request',
    emailSubject: `Action failed: ${ruleName}`,
    emailData: {
      requesterName: 'Your team',
      ruleName,
      repoName: '',
      triggerEvent: 'Action Failed',
      requestedAt: new Date().toLocaleString('en-US'),
      expiryHours: 0,
      approvalId,
      appUrl: FRONTEND_URL,
    },
  }).catch((error) => log.warn({ error: String(error) }, 'Failed to send execution failure notification'));
} else if (finalStatus === 'approved') {
  // existing success notification (lines 165-187, unchanged)
} else {
  log.warn({ finalStatus, approvalId }, 'Unexpected approval status after execution');
}
```

**Language consistency**: Use "Action failed" everywhere (badge, toast, notification title, email subject). Never "Execution Failed" -- that is developer jargon.

#### 3. Mark null data conditions as `inconclusive` instead of `passed`
**File**: `apps/api/src/modules/engine/condition.service.ts`
**Lines**: 32-42

```typescript
// BEFORE:
if (data === undefined || data === null) {
  const result: ConditionEvalResult = {
    condition,
    passed: true,
    actualValue: null,
    message: 'Data unavailable, skipped',
  };

// AFTER:
if (data === undefined || data === null) {
  const result: ConditionEvalResult = {
    condition,
    passed: true,  // fail-open: don't block PRs when data is unavailable
    actualValue: null,
    message: 'Data unavailable, skipped',
    dataUnavailable: true,
  };
```

The `passed: true` stays (fail-open design is intentional -- we don't block PRs because a data source is down). The new `dataUnavailable` flag lets the frontend distinguish "actually passed" from "passed because we couldn't check."

#### 4. Track data fetch errors in enforcement service
**File**: `apps/api/src/modules/policies/enforcement.service.ts`
**Lines**: 71-83

Add a `dataFetchErrors` array alongside `dataMap`:

```typescript
const dataMap = new Map<string, unknown>();
const dataFetchErrors: Array<{ key: string; error: string }> = [];

const fetchPromises = [...uniqueChecks].map(async (key) => {
  const [provider, check] = key.split(':');
  try {
    const data = await this.integrationsService.fetchData(orgId, provider, check, { repo, prNumber });
    dataMap.set(key, data);
  } catch (err) {
    log.warn({ check: key, orgId, err }, 'Failed to fetch data');
    dataMap.set(key, null);
    dataFetchErrors.push({ key, error: err instanceof Error ? err.message : String(err) });
  }
});
```

Pass `dataFetchErrors` into the per-policy evaluation result (Phase 2 wires this into the type).

#### 5. Add atomic guard to retryExecution
**File**: `apps/api/src/modules/approvals/approvals.service.ts`
**Lines**: 264-287

The current `retryExecution` has a race condition: two concurrent retries can both read `approved_execution_failed` and both attempt execution. Fix with an atomic check-and-claim UPDATE:

```typescript
async retryExecution(approvalId: string, orgId: string, actorId: string) {
  const db = getDb();

  // Atomic claim: only one concurrent retry can succeed
  const [claimed] = await db
    .update(approvals)
    .set({ status: 'processing' })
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

  try {
    await this.executeApprovedAction(claimed);
    const [updated] = await db
      .update(approvals)
      .set({ status: 'approved', executedAt: new Date() })
      .where(eq(approvals.id, approvalId))
      .returning();
    return updated;
  } catch (error) {
    // Revert to failed state so user can retry again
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

#### 6. Distinguish empty results from total failure
**File**: `apps/api/src/modules/policies/enforcement.service.ts`
**Lines**: 232-234

After `Promise.allSettled(evaluationPromises)`, check if we had matching policies but zero results. **Important**: Do NOT post an additional generic `TinyOps` commit status. The existing per-policy catch blocks already post `TinyOps/{slug}` fail-open statuses for each failed policy. Adding a generic status would create contradictory N+1 checks (per-policy says "success", aggregate says "error"). Instead, log the total failure server-side for observability:

```typescript
await Promise.allSettled(evaluationPromises);

if (results.length === 0 && matchingPolicies.length > 0) {
  log.error(
    { orgId, repo, prNumber, sha, policyCount: matchingPolicies.length },
    'All policy evaluations failed, no results returned',
  );
}

return results;
```

The per-policy `postFailOpenStatus()` calls (line 228) already post commit statuses for each failed policy, so the developer will see `TinyOps/{slug}: Skipped, passed to keep PR unblocked` for each one. The server-side log enables alerting and debugging without confusing the GitHub commit status UI.

#### 7. Include data source availability in commit status description
**File**: `apps/api/src/modules/policies/enforcement.service.ts`
**Method**: `formatDescription()`

When all conditions passed but some had `dataUnavailable`:

```typescript
private formatDescription(
  _slug: string,
  level: EnforcementLevel,
  passed: boolean,
  results: ConditionEvalResult[],
): string {
  const unavailableCount = results.filter((r) => r.dataUnavailable).length;
  const allUnavailable = unavailableCount === results.length && results.length > 0;

  if (allUnavailable) {
    return this.truncateDescription('Could not evaluate, all data sources unavailable');
  }

  if (passed && unavailableCount > 0) {
    return this.truncateDescription(
      `Passing (${unavailableCount} check${unavailableCount > 1 ? 's' : ''} skipped, data unavailable)`,
    );
  }

  if (passed) return 'All checks passing';
  // ... rest unchanged
}
```

**Key**: When ALL conditions had unavailable data, do not report "Passing". Report "Could not evaluate" instead. A policy that "passes" with zero real data is meaningless and creates false confidence.

**OR-logic note**: In OR groups, a `dataUnavailable` condition short-circuits the entire group to pass (line 40 of condition.service.ts). The policy passes BECAUSE of the skip, not despite it. The `dataUnavailable` flag on the condition result makes this visible to the frontend. The commit status description "Passing (1 check skipped)" is honest about the skip. For OR-logic, consider a future improvement to evaluate remaining conditions even when one is null, but that is out of scope for this fix (would change fail-open semantics).

### Tests (write alongside implementation -- TDD)

> Use the `manage-tests` skill (planning mode) to generate detailed specs for this phase.

#### Unit Tests
- **approvals.service.ts**: Verify `approve()` logs error with structured context (approvalId, orgId, ruleId) when execution fails
- **approvals.service.ts**: Verify `approve()` sends `severity: 'danger'` notification with error message when execution fails
- **approvals.service.ts**: Verify `approve()` sends `severity: 'success'` notification when execution succeeds (no regression)
- **approvals.service.ts**: Verify audit metadata includes `executionError` field when execution fails
- **condition.service.ts**: Verify `evaluateGroup()` returns `dataUnavailable: true` on conditions with null data
- **condition.service.ts**: Verify `evaluateGroup()` still returns `passed: true` for null data (fail-open preserved)
- **enforcement.service.ts**: Verify `evaluatePoliciesForPR()` collects `dataFetchErrors` when fetches fail
- **enforcement.service.ts**: Verify total failure (all policies throw) logs error with policyCount, orgId, repo, prNumber, sha
- **enforcement.service.ts**: Verify `formatDescription()` includes "data unavailable" count when some conditions have `dataUnavailable`
- **enforcement.service.ts**: Verify `formatDescription()` returns "Could not evaluate" when ALL conditions have `dataUnavailable`

- **approvals.service.ts**: Verify `retryExecution()` uses atomic UPDATE WHERE status = 'approved_execution_failed' (prevents double-execution)
- **approvals.service.ts**: Verify `retryExecution()` reverts to `approved_execution_failed` if retry fails
- **approvals.service.ts**: Verify concurrent retries -- second call gets "not found or already being retried" error

#### Integration Tests
- End-to-end: Approval with simulated execution failure → verify audit log, notification content, and returned status

### Success Criteria

#### Automated Verification
- [ ] All new unit tests pass
- [ ] Existing tests still pass (no regressions in fail-open behavior)
- [ ] TypeScript compiles cleanly
- [ ] Linting passes

#### Manual Verification
- [ ] Trigger an approval where `executeApprovedAction` throws → verify log output includes error details
- [ ] Verify notification received says "Action failed" not "Approved"
- [ ] Trigger policy evaluation with a data source that returns error → verify commit status says "Passing (1 check skipped)"
- [ ] Trigger evaluation where all policies fail → verify server logs contain "All policy evaluations failed" with policyCount
- [ ] Trigger evaluation where ALL conditions have unavailable data → verify commit status says "Could not evaluate"

---

## Phase 2: Shared Types + API Client

### Overview
Extend `ConditionEvalResult` with `dataUnavailable` flag, extend `EvaluationResult` with `dataConfidence`, and add the `retryExecution` method to the frontend API client.

### Implementation

#### 1. Extend ConditionEvalResult
**File**: `packages/shared/src/types/policy.ts`
**Lines**: 56-61

```typescript
export interface ConditionEvalResult {
  condition: ConditionConfig;
  passed: boolean;
  actualValue: unknown;
  message: string;
  dataUnavailable?: boolean;  // NEW: true when data source was unreachable
}
```

#### 2. Extend internal EvaluationResult
**File**: `apps/api/src/modules/policies/enforcement.service.ts`
**Lines**: 24-32

```typescript
interface EvaluationResult {
  policyId: string;
  policySlug: string;
  passed: boolean;
  enforcementLevel: EnforcementLevel;
  statusPosted: string;
  conditionResults: ConditionEvalResult[];
  violationMessage?: string;
  dataConfidence?: {           // NEW
    total: number;
    available: number;
    failed: Array<{ key: string; error: string }>;
  };
}
```

#### 3. Populate dataConfidence in evaluation flow
**File**: `apps/api/src/modules/policies/enforcement.service.ts`
**Lines**: 192-201 (the result construction)

After `conditionResults` is computed, calculate data confidence for this policy:

```typescript
const policyChecks = conditions.conditions.map((c) => `${c.provider}:${c.check}`);
const failedForPolicy = dataFetchErrors.filter((e) => policyChecks.includes(e.key));

const result: EvaluationResult = {
  policyId: policy.id,
  policySlug: policy.slug,
  passed,
  enforcementLevel,
  statusPosted: statusState,
  conditionResults,
  violationMessage,
  dataConfidence: {
    total: policyChecks.length,
    available: policyChecks.length - failedForPolicy.length,
    failed: failedForPolicy,
  },
};
```

#### 4. Add retryExecution to API client
**File**: `apps/web/src/lib/api-client.ts`
**After line ~525** (after the existing approval methods)

```typescript
retryApprovalExecution: (id: string) =>
  request<ApprovalSummary>(`/api/approvals/${id}/retry`, {
    method: 'POST',
  }),
```

#### 5. Fix approveRequest return type
**File**: `apps/web/src/lib/api-client.ts`
**Lines**: 512-515

The current `approveRequest` returns `request<unknown>`. Phase 3 needs to check `result.status` on the response. Change the generic:

```typescript
// BEFORE:
approveRequest: (id: string, comment?: string) =>
  request<unknown>(`/api/approvals/${id}/approve`, { ... }),

// AFTER:
approveRequest: (id: string, comment?: string) =>
  request<ApprovalSummary>(`/api/approvals/${id}/approve`, { ... }),
```

This makes `result.status` type-safe. `ApprovalSummary` is already imported in the file (used by `getApprovals`).

### Tests

#### Unit Tests
- **Type check**: Verify `ConditionEvalResult` accepts `dataUnavailable?: boolean` (compile-time)
- **enforcement.service.ts**: Verify `dataConfidence` is populated on EvaluationResult when data fetches fail
- **enforcement.service.ts**: Verify `dataConfidence.failed` only includes errors relevant to the specific policy's conditions

### Success Criteria

#### Automated Verification
- [ ] TypeScript compiles cleanly across all packages (shared, api, web)
- [ ] Existing tests pass
- [ ] New type fields are optional (backward compatible)

#### Manual Verification
- [ ] `retryApprovalExecution` client method calls the correct endpoint

---

## Phase 3: Frontend -- Approval Execution Failure UX

### Overview
Surface `approved_execution_failed` status in the UI with an amber warning badge, add retry button, fix history tab to include failed executions, and handle the execution failure response in the approve action.

### Implementation

**Required imports** (add to the top of `apps/web/src/app/(dashboard)/approvals/page.tsx`):
```typescript
import { useSearchParams } from 'next/navigation';  // for query param filtering
import { formatError } from '@/lib/format-error';     // for toast.promise error callback
```

The page already has `'use client'` at line 1, so `useSearchParams` works without a Suspense boundary. `ApprovalSummary` is already imported from `@tinyops/shared` at line 24.

#### 1. Fix historyDecisionBadge
**File**: `apps/web/src/app/(dashboard)/approvals/page.tsx`
**Lines**: 392-397

Use "Action failed" consistently (matches notification title, toast, and email subject):

```typescript
const historyDecisionBadge = (status: string) => {
  if (status === 'approved') return <Badge variant="success">Approved</Badge>;
  if (status === 'approved_execution_failed')
    return <Badge variant="warning">Action failed</Badge>;
  if (status === 'denied') return <Badge variant="danger">Denied</Badge>;
  if (status === 'expired') return <Badge variant="default">Expired</Badge>;
  return <Badge variant="default">{status}</Badge>;
};
```

#### 2. Support query param filtering on the approvals page
**File**: `apps/web/src/app/(dashboard)/approvals/page.tsx`

Read `tab` and `status` from URL search params so notification deep-links work (`/approvals?tab=history&status=approved_execution_failed`):

```typescript
const searchParams = useSearchParams();
const initialTab = searchParams.get('tab') === 'history' ? 'history' : 'pending';
const statusFilter = searchParams.get('status');

// Use initialTab as the default for activeTab state:
const [activeTab, setActiveTab] = useState<'pending' | 'history'>(initialTab);
```

When `statusFilter` is present and active tab is history, filter the displayed history items:

```typescript
const filteredHistory = statusFilter
  ? history.filter((a) => a.status === statusFilter)
  : history;
```

Render `filteredHistory` instead of `history` in the history tab JSX. Add a "Clear filter" link when filtering is active:

```tsx
{statusFilter && (
  <div className="flex items-center gap-2 mb-3 text-xs text-content-secondary">
    <span>Showing: {statusFilter.replace(/_/g, ' ')}</span>
    <button
      className="text-accent underline"
      onClick={() => router.replace('/approvals?tab=history')}
    >
      Clear filter
    </button>
  </div>
)}
```

#### 3. Include `approved_execution_failed` in history fetch
**File**: `apps/web/src/app/(dashboard)/approvals/page.tsx`
**Lines**: 133-147

Add a fourth fetch to the `Promise.all`:

```typescript
Promise.all([
  apiClient.getApprovals('approved', { page: historyPage, pageSize: 25 }),
  apiClient.getApprovals('denied', { page: historyPage, pageSize: 25 }),
  apiClient.getApprovals('expired', { page: historyPage, pageSize: 25 }),
  apiClient.getApprovals('approved_execution_failed', { page: historyPage, pageSize: 25 }),
]).then(([approved, denied, expired, executionFailed]) => {
  const all = [
    ...(approved.data ?? []),
    ...(denied.data ?? []),
    ...(expired.data ?? []),
    ...(executionFailed.data ?? []),
  ].sort((a, b) => {
    const bDate = new Date(b.resolvedAt ?? b.createdAt ?? 0).getTime();
    const aDate = new Date(a.resolvedAt ?? a.createdAt ?? 0).getTime();
    return bDate - aDate;
  });
  setHistory((prev) => historyPage === 1 ? all : [...prev, ...all]);
  setHasMoreHistory(
    approved.data.length === 25 || denied.data.length === 25 ||
    expired.data.length === 25 || executionFailed.data.length === 25,
  );
});
```

#### 4. Add retry button with loading state to history rows
**File**: `apps/web/src/app/(dashboard)/approvals/page.tsx`

Add a `retryingId` state at the top of the component:

```typescript
const [retryingId, setRetryingId] = useState<string | null>(null);
```

In the history rendering section, add a retry button for failed execution rows with loading/disabled state to prevent double-clicks (the backend atomic guard protects against race conditions, but the frontend should prevent them too):

```tsx
{approval.status === 'approved_execution_failed' && (
  <Button
    variant="ghost"
    size="sm"
    disabled={retryingId === approval.id}
    aria-label={`Retry action for ${(approval.ruleSnapshot as any)?.name ?? 'this rule'}`}
    onClick={async (e) => {
      e.stopPropagation();
      setRetryingId(approval.id);
      try {
        await apiClient.retryApprovalExecution(approval.id);
        toast.success('Action retried successfully');
        // Update local state in-place to preserve scroll position.
        // Use functional updater to avoid stale closure issues.
        // Note: if the history useEffect re-fires (e.g., pagination change),
        // it will fetch fresh data from the server which already has the updated status.
        setHistory((prev) => prev.map((a) =>
          a.id === approval.id ? { ...a, status: 'approved' } : a
        ));
      } catch (err) {
        showErrorToast(err);
      } finally {
        setRetryingId(null);
      }
    }}
  >
    {retryingId === approval.id ? 'Retrying...' : 'Retry'}
  </Button>
)}
```

Also show a truncated error reason on history rows with `approved_execution_failed`. The error is stored on `ruleSnapshot.executionError` (written in Phase 1):

```tsx
{approval.status === 'approved_execution_failed' && (
  <p className="text-2xs text-warning/80 font-mono truncate mt-0.5">
    {(approval.ruleSnapshot as any)?.executionError ?? 'Action could not be completed'}
  </p>
)}
```

This works because `listByOrg` already returns `ruleSnapshot` (it's a column on the approvals table). No JOIN or schema change needed.

#### 5. Handle execution failure in single-approve (optimistic UI)
**File**: `apps/web/src/app/(dashboard)/approvals/page.tsx`
**Lines**: 207-251 (the optimistic approve flow)

The current optimistic flow removes the card from the pending queue before the API call returns. If the API returns `approved_execution_failed`, the card is gone but the result is a failure. The user sees a success toast for a failed execution.

After the `await apiClient.approveRequest(removed.id)` call, check the response status. Use a **persistent toast with an inline Retry action button** (not a 10-second auto-dismiss):

```typescript
const result = await apiClient.approveRequest(removed.id, comment);
if (result.status === 'approved_execution_failed') {
  toast.warning('Approved, but the action failed', {
    description: result.ruleSnapshot?.name
      ? `"${result.ruleSnapshot.name}" was approved but the triggered action could not complete.`
      : 'The action could not be completed.',
    duration: Infinity,
    action: {
      label: 'Retry',
      onClick: () => {
        toast.promise(apiClient.retryApprovalExecution(removed.id), {
          loading: 'Retrying action...',
          success: 'Action retried successfully',
          error: (err) => formatError(err).message,
        });
      },
    },
  });
} else {
  toast.success(`Approved: ${result.ruleSnapshot?.name ?? 'request'}`);
}
```

**Why persistent + action button**: The user just took an action that partially failed. A 10-second auto-dismiss means they may miss it entirely. The inline Retry button lets them act immediately without navigating to the history tab.

#### 6. Handle execution failure in batch approve
**File**: `apps/web/src/app/(dashboard)/approvals/page.tsx`
**Lines**: 158-174 (the `handleBatchApprove` function)

The current batch approve uses `Promise.allSettled` and counts `fulfilled` as success. But a response with `status: 'approved_execution_failed'` is a fulfilled promise. Users see "5 approved" when some executions actually failed.

After the `Promise.allSettled`, inspect fulfilled results for execution failures:

```typescript
const results = await Promise.allSettled(ids.map((id) => apiClient.approveRequest(id)));
const fulfilled = results.filter((r): r is PromiseFulfilledResult<ApprovalSummary> => r.status === 'fulfilled');
const rejected = results.filter((r) => r.status === 'rejected');
const executionFailed = fulfilled.filter((r) => r.value.status === 'approved_execution_failed');
const succeeded = fulfilled.length - executionFailed.length;

if (executionFailed.length > 0) {
  toast.warning(
    `${succeeded} approved, ${executionFailed.length} action${executionFailed.length > 1 ? 's' : ''} failed`,
    {
      duration: Infinity,
      action: {
        label: 'View failed',
        onClick: () => setActiveTab('history'),
      },
    },
  );
} else if (rejected.length > 0) {
  toast.error(`${succeeded} approved, ${rejected.length} failed`);
} else {
  toast.success(`${succeeded} approved`);
}
```

#### 7. Handle execution failure in approval-banner.tsx
**File**: `apps/web/src/components/approvals/approval-banner.tsx`
**Lines**: 55-65

The approval banner (shown inline on rule detail pages) also calls `apiClient.approveRequest()` and shows a success toast without checking the response status. Apply the same pattern:

```typescript
const result = await apiClient.approveRequest(approval.id);
if (result.status === 'approved_execution_failed') {
  toast.warning('Approved, but the action failed', {
    description: 'The triggered action could not complete.',
    duration: Infinity,
    action: {
      label: 'Retry',
      onClick: () => {
        toast.promise(
          apiClient.retryApprovalExecution(approval.id).then(() => onResolved?.()),
          {
            loading: 'Retrying action...',
            success: 'Action retried successfully',
            error: (err) => formatError(err).message,
          },
        );
      },
    },
  });
} else {
  toast.success(`Approved: ${(approval.ruleSnapshot as any)?.name ?? 'request'}`);
  onResolved?.();
}
```

**Note**: No contradictory description text ("retry from the Approvals page") since the inline Retry button is right there. After successful retry, call `onResolved?.()` to trigger the parent component to refresh the rule detail page.

### Tests

#### Unit Tests
- **historyDecisionBadge**: Returns `<Badge variant="warning">Action failed</Badge>` for `approved_execution_failed`
- **historyDecisionBadge**: Returns `<Badge variant="success">Approved</Badge>` for `approved` (no regression)
- **Retry button**: Shows "Retrying..." and is disabled during API call
- **Retry button**: Re-enables after API call completes (success or error)

#### Integration Tests
- History page renders execution-failed approvals with amber badge, error reason, and retry button
- Retry button calls correct API endpoint and updates item in-place on success (preserves scroll position)
- Single-approve with execution failure shows persistent warning toast with Retry action using `toast.promise` loading state
- Batch approve with mixed results shows correct count ("3 approved, 2 actions failed") with "View failed" action
- Approval banner shows warning toast on execution failure, calls `onResolved` after successful retry
- History tab respects `?tab=history&status=approved_execution_failed` query params for notification deep-links
- Clear filter link removes status filter from URL

### Success Criteria

#### Automated Verification
- [ ] TypeScript compiles cleanly
- [ ] Linting passes
- [ ] Component tests pass

#### Manual Verification
- [ ] Navigate to Approvals -> History tab -> see "Action failed" badge in amber for failed executions
- [ ] See truncated error reason below the badge on failed rows
- [ ] Click Retry on a failed execution -> button shows "Retrying..." -> verify toast shows success/error
- [ ] Double-click Retry -> second click is ignored (button disabled during retry)
- [ ] Approve an action that would fail execution -> verify persistent warning toast with Retry button (not auto-dismiss)
- [ ] Click Retry in toast -> see "Retrying action..." loading toast -> resolves to success/error
- [ ] Batch approve with some execution failures -> verify toast shows "X approved, Y actions failed" with "View failed" button
- [ ] Click "View failed" in batch toast -> switches to history tab
- [ ] Approve from rule detail page (approval banner) -> verify same warning toast on failure (no "retry from Approvals page" text)
- [ ] After successful retry from banner toast -> rule detail page refreshes (onResolved called)
- [ ] Click notification for a failed execution -> lands on `/approvals?tab=history&status=approved_execution_failed` -> see only failed items
- [ ] Click "Clear filter" -> shows all history items
- [ ] Retry from history row -> item updates in-place (badge changes, scroll position preserved)
- [ ] Verify normal approvals still show green "Approved" badge and success toast

---

## Phase 4: Frontend -- Policy Data Confidence Indicator

### Overview
Surface data source availability on policy evaluation rows. Show which conditions evaluated with missing data. Update the `EvaluationRow` component to display a "partial data" indicator.

### Implementation

#### 1. Add dataUnavailable indicator to EvaluationRow
**File**: `apps/web/src/app/(dashboard)/policies/[id]/page.tsx`
**Function**: `EvaluationRow()` (lines 51-115)

After the existing status classification (line 53-55), add data confidence detection:

```typescript
const hasUnavailableData = evaluation.conditionResults?.some(
  (r) => r.dataUnavailable,
);
const unavailableCount = evaluation.conditionResults?.filter(
  (r) => r.dataUnavailable,
).length ?? 0;
const totalConditions = evaluation.conditionResults?.length ?? 0;
```

Add an amber pill badge in the badge area (after the existing error/skipped badges, around line 88-94). Use an icon alongside text (never color alone per WCAG), add `title` for hover context, and `aria-label` for screen readers:

```tsx
{hasUnavailableData && isNormal && (
  <span
    className="text-2xs font-medium text-warning bg-warning/10 rounded-full px-1.5 py-0.5 inline-flex items-center gap-1"
    title={`${unavailableCount} check${unavailableCount > 1 ? 's' : ''} could not verify data and were auto-passed. If this persists, check your connections on the Integrations page.`}
    aria-label={`${unavailableCount} of ${totalConditions} checks skipped due to unavailable data`}
  >
    <AlertTriangle className="h-2.5 w-2.5" aria-hidden="true" />
    {unavailableCount} of {totalConditions} skipped
  </span>
)}
```

**Accessibility**: The `AlertTriangle` icon provides a non-color visual indicator. The `title` gives hover context with an actionable next step. The `aria-label` makes it screen-reader accessible. Copy uses "X of Y skipped" (natural English) instead of "X/Y data unavailable" (developer shorthand).

**Import note**: Add `AlertTriangle` and `CheckCircle` to the lucide-react imports at the top of the file. The current imports only include `AlertCircle` -- both new icons are needed for the data confidence indicators.

#### 2. Show data confidence on the violation/evaluation detail page
**File**: Where condition results are rendered in detail (the clickable evaluation row navigates to `/violations/{evaluation.id}`)

If a violation detail page exists, add per-condition data source status dots:
- Green dot: data fetched OK
- Amber dot + "Data unavailable" label: condition evaluated with null data

If no violation detail page exists yet, this is a new section within whatever renders `conditionResults`. Each condition row uses proper icons (not 6px color-only dots, which fail WCAG and are below touch targets). Use the same icon pattern already established in `EvaluationRow`:

```tsx
<div className="flex items-center gap-2">
  {cr.dataUnavailable ? (
    <AlertTriangle className="h-3.5 w-3.5 text-warning shrink-0" aria-hidden="true" />
  ) : (
    <CheckCircle className="h-3.5 w-3.5 text-success shrink-0" aria-hidden="true" />
  )}
  <span className="text-xs">{cr.condition.check}</span>
  {cr.dataUnavailable && (
    <span className="text-2xs text-warning">data unavailable</span>
  )}
  <span className="sr-only">
    {cr.dataUnavailable ? 'Data unavailable, auto-passed' : 'Data verified'}
  </span>
</div>
```

**Accessibility**: Icons are 14px (3.5 x 4 = visible), paired with text labels, and include sr-only screen reader text. No reliance on color alone.

#### 3. Update policy health computation for total failure awareness
**File**: `apps/web/src/lib/policy-health.ts`

No change needed -- the existing `computeHealth()` already handles error rates and circuit breaker states. The new commit status for total failure (`state: 'error'`) will be reflected via the policy's error count, which already feeds into the "erroring" health state.

### Tests

#### Unit Tests
- **EvaluationRow**: Renders "X of Y skipped" pill with AlertTriangle icon when `conditionResults` contain `dataUnavailable: true`
- **EvaluationRow**: Does NOT render data unavailable pill when all data was available
- **EvaluationRow**: Handles missing `conditionResults` gracefully (no crash)
- **EvaluationRow**: Pill has `aria-label` and `title` attributes
- **Condition detail**: Renders `AlertTriangle` icon for unavailable conditions, `CheckCircle` for available
- **Condition detail**: Includes sr-only text for screen readers

### Success Criteria

#### Automated Verification
- [ ] TypeScript compiles cleanly
- [ ] Linting passes
- [ ] Component tests pass
- [ ] No color-only indicators (all status conveyed via icon + text + color)

#### Manual Verification
- [ ] Navigate to policy detail → evaluation list → see "X of Y skipped" pill with warning icon on evaluations where data fetches failed
- [ ] Hover over the pill → tooltip explains what happened and suggests checking integration settings
- [ ] Click into evaluation detail → see per-condition AlertTriangle/CheckCircle icons with text labels
- [ ] Evaluations with all data available show no extra badges (no visual noise)
- [ ] After total enforcement failure, policy list page shows "erroring" health status via existing `computeHealth()`
- [ ] Screen reader announces "X of Y checks skipped due to unavailable data" on the pill

---

## Testing Strategy

Tests are **not** optional. TDD approach: write tests alongside or before implementation.

- **Phase 1**: Unit tests for error logging, notification branching, condition null handling, data fetch error collection, and total failure commit status
- **Phase 2**: Type compilation checks and dataConfidence population tests
- **Phase 3**: Component tests for badge rendering and retry button behavior
- **Phase 4**: Component tests for data unavailable indicator rendering

Use the `manage-tests` skill (planning mode) when specifying tests for each phase.

## Performance Considerations

- **Phase 1**: Adding `dataFetchErrors` array is negligible -- max ~10 entries per evaluation
- **Phase 3**: Fourth `getApprovals` call in history tab adds one API request -- acceptable, could be merged server-side later if needed
- **Phase 4**: `conditionResults.filter()` on each EvaluationRow is O(n) where n = condition count per policy (typically 2-5). Negligible.

## Migration Notes

- **No database migrations required.** All new fields (`dataUnavailable` on `ConditionEvalResult`, `dataConfidence` on `EvaluationResult`) are stored in existing JSONB columns (`conditionResults`, or returned in-memory only).
- Old evaluation records without `dataUnavailable` field will simply not show the indicator -- safe backward compatibility via optional fields.
- The `approved_execution_failed` status already exists in the DB schema and type definitions. No schema change needed.

## References

- Original issue: [#202](https://github.com/Okekejr/tinyops/issues/202)
- Business review: `.context/review-business-202.md`
- UX review: `.context/review-ux-202.md`
- Consumer review: `.context/review-consumer-202.md`
- Approvals service: `apps/api/src/modules/approvals/approvals.service.ts`
- Enforcement service: `apps/api/src/modules/policies/enforcement.service.ts`
- Condition service: `apps/api/src/modules/engine/condition.service.ts`
- Approvals page: `apps/web/src/app/(dashboard)/approvals/page.tsx`
- Policy detail page: `apps/web/src/app/(dashboard)/policies/[id]/page.tsx`
- Shared types: `packages/shared/src/types/policy.ts`, `packages/shared/src/types/approval.ts`
- API client: `apps/web/src/lib/api-client.ts`
- Policy health: `apps/web/src/lib/policy-health.ts`
