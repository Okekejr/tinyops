## AI Context Summary

- **Purpose**: Add runtime validation and typed access for two JSONB columns (policy conditions and ruleSnapshot) that currently use unsafe type casts
- **Use When**: Implementing issue #306 — unsafe type casts for ruleSnapshot and policy conditions
- **Key Components**: enforcement.service.ts, approvals.service.ts, policy-health.ts, approval-card.tsx, approvals/page.tsx, policy-schema.ts, shared types, policy-evaluations schema, policies schema
- **Critical Dependencies**: Existing `policyConditionGroupSchema` in packages/shared, existing `validate()` helper in apps/api/src/common/validate.ts, existing health monitoring system, Drizzle `.$type<T>()` pattern (used in organizations.ts, billing-events.ts, data-exports.ts)
- **Common Patterns**: Zod safeParse with graceful fallback, Drizzle `.$type<T>()` for JSONB columns (compile-time), `incrementErrorCount()` for error tracking
- **Related Files**: `docs/context/quality-rules.md` (QR-004, QR-014), `packages/shared/src/validation/policy-schema.ts`, `packages/db/src/schema/approvals.ts`, `packages/db/src/schema/policies.ts`, `packages/db/src/schema/policy-evaluations.ts`

# JSONB Type Safety: ruleSnapshot and Policy Conditions (#306)

## Skills To Be Used

- **manage-tests**: Use when implementing test files in Phases 2, 3, and 5

## Overview

Two JSONB columns are accessed throughout the codebase via unsafe `as any` or `as unknown as T` casts without runtime validation. This creates fragile code that hides data corruption and produces unhelpful runtime errors.

**Policy conditions** (`enforcement.service.ts`) — 3 unsafe casts at lines 86, 177, 357 (with downstream usage at line 389 in the dry-run loop). If conditions are malformed, the code crashes deep in evaluation logic.

**ruleSnapshot** (`approvals.service.ts`) — 11 `as any` casts in the backend (lines 167, 179, 276, 381, 413, 421, 470, 604, 645, 701, 763) plus 1 in the frontend (`approvals/page.tsx:790`). Every access to `.name` requires `(existing.ruleSnapshot as any).name`. Refactoring won't produce type errors.

**Critical consumer finding**: The naive fix of "pass by default on parse error" creates invisible safety net failures. If `condition_parse_error` returns `passed: true` without incrementing `errorCount` AND without being counted in the circuit breaker, the health monitor shows "Healthy" while the policy is dead. Teams unknowingly merge unsafe PRs.

## Current State Analysis

### Key Discoveries:

- **Zod schema already exists**: `policyConditionGroupSchema` at `packages/shared/src/validation/policy-schema.ts:16-21` — already validates conditions on create/update. Just not used at evaluation time.
- **`validate()` helper exists**: `apps/api/src/common/validate.ts:5-27` — throws `AppException` with field-level errors. Not suitable here (we need graceful fallback, not HTTP error).
- **Error tracking works**: `incrementErrorCount()` in `policies.service.ts:248-256` increments a separate counter. Health UI at `apps/web/src/lib/policy-health.ts:66` shows "erroring" when error rate > 5%.
- **Circuit breaker gap**: The circuit breaker at `enforcement.service.ts:639` only counts `policyEvaluations.passed = false`. Validation errors are inserted with `passed: true` (fail-open), so they **won't trigger the circuit breaker**. This must be fixed.
- **RuleSnapshot shape is known**: Created at `approvals.service.ts:61-65` with `{ name, mode, yamlSource }`. `executionError` added dynamically on failure (line 167). The `executionError` field is only populated after an execution failure — it's not part of the initial snapshot creation.
- **Frontend already handles nullable snapshot**: `approval-card.tsx:23` types it as `{ name: string; mode?: string } | null`. `ApprovalSummary` at `packages/shared/src/types/approval.ts:9` includes `yamlSource`.
- **EvaluationStatus type**: `packages/shared/src/types/policy.ts:5` — currently `'evaluated' | 'error' | 'timeout' | 'circuit_breaker_skip'`. Needs `'validation_error'`.
- **DB status column**: `policy_evaluations.status` is `varchar(20)` with default `'evaluated'`. The longest existing value is `'circuit_breaker_skip'` (19 chars). New `'validation_error'` is 16 chars — fits safely.
- **Drizzle `.$type<T>()` confirmed working on columns**: Already used in `organizations.ts:32`, `billing-events.ts:12`, `data-exports.ts:27`. This is compile-time only — provides TypeScript type inference but no runtime validation.
- **Disjoint counter invariant**: `evaluationCount` only increments via `updateStats()` (successful evaluations). `errorCount` only increments via `incrementErrorCount()` (fail-open events that skip updateStats). This invariant is documented in `policy-health.ts:61-63`.
- **No circular imports**: `packages/db` imports types from `packages/shared`, but `packages/shared` never imports from `packages/db`. Safe to add type import.

## What We're NOT Doing

- No new database tables (no new columns needed — varchar(20) accommodates new status)
- No Drizzle SQL migrations (all changes are application-level type annotations)
- No new API endpoints (validation errors surface through existing health/evaluation infrastructure)
- No separate "Data Health Dashboard" page (validation errors surface through existing policy health UI)
- No email/Slack notification for validation errors (health monitoring triggers "needs attention" state in dashboard)
- Not typing `conditionResults` JSONB column in this PR (it's always written by our code, not user-supplied JSONB — the `[] as unknown as ConditionEvalResult[]` cast for empty arrays is acceptable since we control the input. The existing unsafe pattern is only for the empty-array edge case in error paths.)

## Implementation Approach

The fix has five layers:
1. **Backend schemas & types** — Define `RuleSnapshot` Zod schema, export typed interface, type both JSONB columns in Drizzle schema (compile-time)
2. **Enforcement validation** — Replace unsafe casts with `safeParse`, increment errorCount on failure, use `'validation_error'` status, update circuit breaker to count validation errors
3. **Approvals type safety** — Remove all 11 `as any` casts in backend + 1 in frontend using typed column
4. **Frontend visibility** — Distinct health state for validation errors, actionable error UX in evaluation rows and approval cards
5. **Tests** — Validate malformed data handling, round-trip safety, circuit breaker, UI states

### Design Decisions:

- **Fail-open with tracking**: Validation errors pass the policy check (don't block PRs) but increment `errorCount` AND count toward the circuit breaker. This means persistent data corruption eventually pauses the policy.
- **Dry-run is strict**: Since dry-run is user-initiated, we throw a clear error with recovery guidance rather than silently passing.
- **Two-layer type safety**: Drizzle `.$type<T>()` provides compile-time safety (TypeScript catches wrong property access). Zod `safeParse` provides runtime safety (catches corrupted DB data). Both are needed because Drizzle typing is compile-time only.
- **Approval cards: guidance, not blocking**: Show "Rule data missing" badge with tooltip guidance, but don't disable Approve/Deny buttons (blocking the approval flow is worse than incomplete context — the reviewer can check the rule directly).

---

## Phase 1: Shared Types & Schemas

### Overview
Define the `RuleSnapshot` interface and Zod schema in the shared package. Update the `EvaluationStatus` type to include `'validation_error'`. Type all three JSONB columns in Drizzle schemas. These are the foundational types that all other phases depend on.

### Implementation:

#### 1. RuleSnapshot Schema
**File**: `packages/shared/src/validation/rule-snapshot-schema.ts` (NEW)
**Changes**: Create Zod schema for RuleSnapshot validation

```typescript
import { z } from 'zod';

export const ruleSnapshotSchema = z.object({
  name: z.string().min(1),
  mode: z.string().optional(),
  yamlSource: z.string().optional(),
  // executionError is only populated after an approval execution failure (approvals.service.ts:167).
  // It is NOT part of the initial snapshot created at approval request time.
  executionError: z.string().optional(),
});

export type RuleSnapshot = z.infer<typeof ruleSnapshotSchema>;
```

#### 2. Update EvaluationStatus Type
**File**: `packages/shared/src/types/policy.ts:5`
**Changes**: Add `'validation_error'` to the union type

```typescript
export type EvaluationStatus = 'evaluated' | 'error' | 'timeout' | 'circuit_breaker_skip' | 'validation_error';
```

#### 3. Update ApprovalSummary Type
**File**: `packages/shared/src/types/approval.ts`
**Changes**: Replace inline type with imported RuleSnapshot

```typescript
import type { RuleSnapshot } from '../validation/rule-snapshot-schema';

export interface ApprovalSummary {
  id: string;
  orgId: string;
  ruleId: string;
  requestedBy: string;
  actionType: string;
  status: 'pending' | 'approved' | 'denied' | 'expired' | 'cancelled' | 'approved_execution_failed' | 'retrying';
  notes?: string | null;
  ruleSnapshot?: RuleSnapshot | null;
  expiresAt: string;
  createdAt: string;
  resolvedAt?: string | null;
  resolvedBy?: string | null;
  retryCount?: number;
  lastRetryAt?: string | null;
  lastError?: string | null;
}
```

#### 4. Export from Shared Package
**File**: `packages/shared/src/index.ts`
**Changes**: Add exports for new schema and type

```typescript
export { ruleSnapshotSchema, type RuleSnapshot } from './validation/rule-snapshot-schema';
```

#### 5. Type Drizzle JSONB Columns (Compile-Time Only)
These annotations provide TypeScript inference but no runtime validation. Runtime safety comes from Zod in Phase 2.

**File**: `packages/db/src/schema/approvals.ts:21`
```typescript
import type { RuleSnapshot } from '@tinyops/shared';

// Change:
ruleSnapshot: jsonb('rule_snapshot'),
// To:
ruleSnapshot: jsonb('rule_snapshot').$type<RuleSnapshot | null>(),
```

**File**: `packages/db/src/schema/policies.ts:28`
```typescript
import type { PolicyConditionGroup } from '@tinyops/shared';

// Change:
conditions: jsonb('conditions').notNull(),
// To:
conditions: jsonb('conditions').$type<PolicyConditionGroup>().notNull(),
```

**File**: `packages/db/src/schema/policy-evaluations.ts:31`
```typescript
import type { ConditionEvalResult } from '@tinyops/shared';

// Change:
conditionResults: jsonb('condition_results').notNull(),
// To:
conditionResults: jsonb('condition_results').$type<ConditionEvalResult[]>().notNull(),
```

#### 6. Backward Compatibility Check
Existing `ruleSnapshot` values in the DB follow the shape `{ name, mode, yamlSource }` (created at `approvals.service.ts:61-65`). All fields except `name` are optional in our schema, so existing records will validate correctly.

**Pre-deployment verification** (run before deploying):
```sql
SELECT id FROM approvals WHERE rule_snapshot IS NOT NULL AND rule_snapshot->>'name' IS NULL;
```
If any results: backfill `name` from the linked rule before deploying.

### Tests (write alongside implementation -- TDD):

#### Unit Tests:
- `ruleSnapshotSchema`: Verify valid snapshots pass, malformed objects fail, missing `name` fails, extra fields are stripped, null rejected, string rejected, empty object rejected

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/shared build` passes
- [ ] `pnpm --filter @tinyops/db build` passes
- [ ] TypeScript compilation succeeds across monorepo (`pnpm build`)
- [ ] Schema tests pass

#### Manual Verification:
- [ ] Importing `RuleSnapshot` from `@tinyops/shared` works in consuming packages
- [ ] No circular import warnings

---

## Phase 2: Enforcement Service Validation

### Overview
Replace the 3 unsafe casts in `enforcement.service.ts` with Zod `safeParse`. On validation failure: log error at ERROR level, increment `errorCount`, record evaluation with `status: 'validation_error'` and `statusPosted: 'skipped'`, and still pass (fail-open) — but now the health system AND circuit breaker detect it.

### Implementation:

#### 1. Add Safe Parse Helper
**File**: `apps/api/src/modules/policies/enforcement.service.ts`
**Changes**: Add a private method for safe condition parsing with error-level logging

```typescript
import { policyConditionGroupSchema } from '@tinyops/shared';
import type { PolicyConditionGroup } from '@tinyops/shared';

private parseConditions(
  policy: { id: string; slug: string; conditions: unknown },
  orgId: string,
): PolicyConditionGroup | null {
  const result = policyConditionGroupSchema.safeParse(policy.conditions);
  if (result.success) return result.data;

  log.error(
    { policyId: policy.id, policySlug: policy.slug, orgId, errors: result.error.issues },
    'Policy condition validation failed — data corruption detected',
  );
  return null;
}
```

#### 2. Replace Cast at Line 86 (Data Collection Loop)
**File**: `apps/api/src/modules/policies/enforcement.service.ts:84-90`
**Changes**: Use `parseConditions` (which logs on failure), skip invalid policies

```typescript
const uniqueChecks = new Set<string>();
for (const policy of matchingPolicies) {
  const conditions = this.parseConditions(policy, orgId);
  if (!conditions) continue;
  for (const c of conditions.conditions) {
    uniqueChecks.add(`${c.provider}:${c.check}`);
  }
}
```

Note: `parseConditions` already logs at ERROR level, so skipping here is safe — the error is recorded. The evaluation loop below will also call `parseConditions` per-policy to track the validation_error.

#### 3. Replace Cast at Line 177 (Evaluation Loop)
**File**: `apps/api/src/modules/policies/enforcement.service.ts:176-181`
**Changes**: Validate per-policy, record `validation_error` evaluation, increment errorCount

```typescript
const conditions = this.parseConditions(policy, orgId);
if (!conditions) {
  const db = getDb();
  await db.insert(policyEvaluations).values({
    orgId,
    policyId: policy.id,
    repo,
    prNumber,
    sha,
    passed: true,
    status: 'validation_error',
    enforcementLevel: policy.enforcementLevel as EnforcementLevel,
    conditionResults: [],
    statusPosted: 'skipped',
    errorMessage: 'Policy condition validation failed — edit and re-save the policy to fix',
    durationMs: Date.now() - evalStart,
  });
  await this.policiesService.incrementErrorCount(policy.id);
  await this.postFailOpenStatus(orgId, repo, sha, policy.slug, policy.id);
  return;
}
const { passed, results: conditionResults } = this.conditionService.evaluateGroup(
  conditions,
  dataMap,
);
```

Key changes from the naive approach:
- `statusPosted: 'skipped'` (not `'success'`) — prevents contradictory green checkmark + "Config error" in the UI
- Error message includes recovery guidance ("edit and re-save the policy")
- `conditionResults: []` — typed column means no cast needed (Phase 1 typed it)

#### 4. Replace Cast at Line 357 (Dry Run)
**File**: `apps/api/src/modules/policies/enforcement.service.ts:357`
**Changes**: Validate conditions before dry run. Throw descriptive error for user-initiated operations.

```typescript
const conditions = this.parseConditions(policy, orgId);
if (!conditions) {
  throw new AppException({
    code: 'VALIDATION_FAILED',
    message: `Policy "${policy.name}" has malformed conditions. Edit and re-save the policy to fix.`,
    status: HttpStatus.UNPROCESSABLE_ENTITY,
    details: { policyId: policy.id, recoveryUrl: `/policies/${policy.id}` },
  });
}
```

Design note: Dry-run is user-initiated (admin clicks "Dry Run"), so we throw a clear error rather than silently passing. The `recoveryUrl` enables the frontend error-toast to show a "Fix policy" action button.

#### 5. Update Circuit Breaker to Count Validation Errors
**File**: `apps/api/src/modules/policies/enforcement.service.ts:632-654`
**Changes**: Include `status = 'validation_error'` in the failed count so persistent data corruption eventually triggers the circuit breaker

```typescript
private async checkAndTripCircuitBreaker(policyId: string) {
  const db = getDb();
  const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000);

  const recentEvals = await db
    .select({
      total: sql<number>`count(*)`,
      failed: sql<number>`count(*) filter (where ${policyEvaluations.passed} = false OR ${policyEvaluations.status} = 'validation_error')`,
    })
    .from(policyEvaluations)
    .where(
      and(
        eq(policyEvaluations.policyId, policyId),
        gte(policyEvaluations.evaluatedAt, oneHourAgo),
      ),
    );

  const { total, failed } = recentEvals[0] ?? { total: 0, failed: 0 };
  if (total >= CIRCUIT_BREAKER_MIN_EVALS && failed / total > CIRCUIT_BREAKER_THRESHOLD) {
    await this.policiesService.tripCircuitBreaker(policyId);
    log.warn({ policyId, failed, total }, 'Circuit breaker tripped for policy');
  }
}
```

Also: call `checkAndTripCircuitBreaker` after recording a validation_error evaluation. Update the validation_error handling block in the evaluation loop (Phase 2, Step 3 code above) to include the circuit breaker call. The full sequence after inserting the eval row becomes:

```typescript
  // IMPORTANT: Include this comment in the actual source file.
  // Preserve disjoint invariant: validation_error increments errorCount only (not evaluationCount).
  // This ensures policy-health.ts error rate math remains correct (see policy-health.ts:61-63).
  await this.policiesService.incrementErrorCount(policy.id);
  await this.checkAndTripCircuitBreaker(policy.id);
  await this.postFailOpenStatus(orgId, repo, sha, policy.slug, policy.id);
  return;
```

This is inserted inside the `if (!conditions)` block at lines ~267-269 of the updated enforcement.service.ts (replacing the original lines 176-181). The `checkAndTripCircuitBreaker` call uses the updated SQL from Step 5 above, which now counts validation_error status toward the circuit breaker threshold. The code comment documenting the disjoint invariant MUST be included in the actual source file (not just this plan) so future maintainers understand why `updateStats` is intentionally not called here.

### Tests (write alongside implementation -- TDD):

#### Unit Tests:
- `parseConditions()`: Returns parsed data on valid input, returns null and logs on malformed input (null, string, missing logic, empty conditions)
- Evaluation with malformed conditions: Verify `incrementErrorCount` is called, `checkAndTripCircuitBreaker` is called, evaluation record has `status: 'validation_error'`, `passed: true`, `statusPosted: 'skipped'`
- Evaluation with one valid + one invalid policy: Valid policy evaluates normally, invalid records validation_error
- Dry run with malformed conditions: Throws `AppException` with `UNPROCESSABLE_ENTITY` status and recovery URL
- Circuit breaker: Trips when validation_error count exceeds 80% threshold

#### Integration Tests:
- Full evaluation flow with malformed conditions: Policy inserted with `{ broken: true }` as conditions → verify evaluation record, errorCount, circuit breaker check

### Success Criteria:

#### Automated Verification:
- [ ] Zero `as unknown as PolicyConditionGroup` casts remain in enforcement.service.ts
- [ ] All enforcement.service.test.ts tests pass
- [ ] TypeScript compilation passes
- [ ] Lint passes

#### Manual Verification:
- [ ] Policy with valid conditions evaluates normally (no regression)
- [ ] Policy with malformed conditions records validation_error and shows "erroring" health state
- [ ] Circuit breaker trips after repeated validation errors (>80% in 5+ evals within 1 hour)
- [ ] Dry-run on malformed policy shows clear error with "Fix policy" action in toast

---

## Phase 3: Approvals Service Type Safety

### Overview
Remove all 11 `as any` casts in `approvals.service.ts` and 1 in `approvals/page.tsx` (12 total) by leveraging the typed Drizzle column from Phase 1. Add defensive null coalescing for spread operations.

### Implementation:

#### 1. Remove All 11 Backend `as any` Casts
**File**: `apps/api/src/modules/approvals/approvals.service.ts`

**Line 167** — Spreading executionError into snapshot (special case: requires null-safe spread with required fields):
```typescript
// Before:
ruleSnapshot: { ...(existing.ruleSnapshot as any), executionError },

// After:
ruleSnapshot: existing.ruleSnapshot
  ? { ...existing.ruleSnapshot, executionError }
  : { name: '', executionError },
```

Note: `existing.ruleSnapshot` could be `null` at runtime (e.g., very old approval records). With the typed column (`RuleSnapshot | null`), we cannot spread `null` directly or use `?? {}` — TypeScript requires the result to satisfy `RuleSnapshot` (which has required field `name: string`). The ternary ensures: if snapshot exists, spread it + add executionError; if null, create a minimal valid object with empty name + executionError. This satisfies the type checker while preserving existing behavior.

**Line 179** — Getting rule name:
```typescript
// Before:
const ruleName = (existing.ruleSnapshot as any)?.name ?? 'a rule';

// After:
const ruleName = existing.ruleSnapshot?.name ?? 'a rule';
```

**Line 276** — Denied rule name:
```typescript
// Before:
const deniedRuleName = (locked.ruleSnapshot as any)?.name ?? 'a rule';

// After:
const deniedRuleName = locked.ruleSnapshot?.name ?? 'a rule';
```

**Line 381** — Retry rule name:
```typescript
// Before:
const ruleName = (claimed.ruleSnapshot as any)?.name ?? 'Unknown rule';

// After:
const ruleName = claimed.ruleSnapshot?.name ?? 'Unknown rule';
```

**Lines 413, 421, 470** — Audit resource name in retry:
```typescript
// Before:
resourceName: (claimed.ruleSnapshot as any)?.name ?? null,

// After:
resourceName: claimed.ruleSnapshot?.name ?? null,
```

**Line 604** — Expiry cron rule name:
```typescript
// Before:
const ruleName = (approval.ruleSnapshot as any)?.name ?? 'a rule';

// After:
const ruleName = approval.ruleSnapshot?.name ?? 'a rule';
```

**Line 645** — Expiry digest names:
```typescript
// Before:
const names = orgApprovals.map((a) => (a.ruleSnapshot as any)?.name ?? 'a rule');

// After:
const names = orgApprovals.map((a) => a.ruleSnapshot?.name ?? 'a rule');
```

**Line 701** — Expiry reminder rule name:
```typescript
// Before:
const ruleName = (approval.ruleSnapshot as any)?.name ?? 'a rule';

// After:
const ruleName = approval.ruleSnapshot?.name ?? 'a rule';
```

**Line 763** — Cancel rule name:
```typescript
// Before:
const ruleName = (cancelled.ruleSnapshot as any)?.name ?? null;

// After:
const ruleName = cancelled.ruleSnapshot?.name ?? null;
```

#### 2. Remove Frontend `as any` Cast
**File**: `apps/web/src/app/(dashboard)/approvals/page.tsx:790`

```typescript
// Before:
{item.lastError ?? (item.ruleSnapshot as any)?.executionError ?? 'Action could not be completed'}

// After:
{item.lastError ?? item.ruleSnapshot?.executionError ?? 'Action could not be completed'}
```

#### 3. Update Test Factory
**File**: `apps/api/src/test/factories/approval.factory.ts`
**Changes**: Add type annotation for documentation

```typescript
import type { RuleSnapshot } from '@tinyops/shared';

export function buildApproval(overrides: Record<string, unknown> = {}) {
  return {
    id: 'approval-1',
    orgId: 'org-1',
    ruleId: 'rule-1',
    requestedBy: 'user-requester',
    actionType: 'enable_production_rule',
    status: 'pending',
    notes: null,
    ruleSnapshot: { name: 'Test Rule', mode: 'shadow', yamlSource: '' } satisfies RuleSnapshot,
    expiresAt: new Date(Date.now() + 72 * 60 * 60 * 1000),
    createdAt: new Date(),
    resolvedAt: null,
    resolvedBy: null,
    executedAt: null,
    retryCount: 0,
    lastRetryAt: null,
    lastError: null,
    ...overrides,
  };
}
```

### Tests (write alongside implementation -- TDD):

#### Unit Tests:
- Existing `approvals.service.test.ts` tests continue to pass (regression)
- Add test: approval with `ruleSnapshot: null` — verify fallback to 'a rule' in notifications, and spread at line 167 produces `{ executionError: '...' }` without crash
- Add test: approval with valid typed snapshot — verify direct `.name` access works

### Success Criteria:

#### Automated Verification:
- [ ] Zero `as any` casts related to ruleSnapshot in approvals.service.ts: `grep -n "as any" apps/api/src/modules/approvals/approvals.service.ts` returns 0 results
- [ ] Zero `as any` casts related to ruleSnapshot in approvals/page.tsx
- [ ] All approvals.service.test.ts tests pass
- [ ] TypeScript compilation passes without errors
- [ ] `pnpm lint` passes

#### Manual Verification:
- [ ] Approve an approval request — notification shows rule name
- [ ] Deny an approval request — notification shows rule name  
- [ ] Retry a failed execution — audit log shows rule name

---

## Phase 4: Frontend Visibility

### Overview
Surface validation errors distinctly in the UI. Users need to: (1) discover the problem, (2) understand what it means, (3) know how to fix it. The health system already detects errors via `errorCount`, but we add distinct UX for validation-specific issues.

### Implementation:

#### 1. Add Status Label Helper
**File**: `apps/web/src/lib/evaluation-status.ts` (NEW)
**Changes**: Create a helper that maps internal status to user-facing labels and icons

```typescript
import type { EvaluationStatus } from '@tinyops/shared';

export function getStatusDisplay(status: EvaluationStatus) {
  switch (status) {
    case 'evaluated':
      return { label: 'Evaluated', variant: 'default' as const };
    case 'error':
      return { label: 'Check failed', variant: 'danger' as const };
    case 'timeout':
      return { label: 'Timed out', variant: 'warning' as const };
    case 'circuit_breaker_skip':
      return { label: 'Auto-paused', variant: 'warning' as const };
    case 'validation_error':
      return { label: 'Validation failed', variant: 'danger' as const };
    default:
      return { label: status, variant: 'default' as const };
  }
}
```

#### 2. Update EvaluationRow in Policy Detail Page
**File**: `apps/web/src/app/(dashboard)/policies/[id]/page.tsx`
**Changes**: Add `'validation_error'` handling throughout EvaluationRow component

**Step 2a — Add to `isError` flag (line 47-49):**
The EvaluationRow uses `isError` to control panel expansion and badge rendering. `validation_error` must be included:

```typescript
// Before:
const isError = evaluation.status === 'error' || evaluation.status === 'timeout';

// After:
const isError = evaluation.status === 'error' || evaluation.status === 'timeout' || evaluation.status === 'validation_error';
```

This ensures: (1) error details panel expands on click, (2) the error message is visible, (3) suggested action appears.

**Step 2b — Add to status icon switch (around line 55-60):**
```typescript
case 'validation_error':
  return <AlertCircle className="h-3.5 w-3.5 text-danger" />;
```

Use `AlertCircle` (not `AlertTriangle`) with `text-danger` color to visually distinguish validation errors from timeout/integration warnings which use `text-warning`.

**Step 2c — Add to status label display:**
```typescript
case 'validation_error':
  return 'Validation failed';
```

**Step 2d — Add to suggested action text (around line 154-160):**
```typescript
{evaluation.status === 'validation_error'
  ? 'Policy conditions are misconfigured or corrupted. Edit the policy and re-save to fix. If this persists, contact support.'
  : evaluation.status === 'timeout'
    ? 'This policy took too long to evaluate. Check your integration connections.'
    : 'Check your GitHub connection on the Integrations page.'}
```

**Step 2e — Update `statusPosted` badge rendering (around line 125-130):**
Currently, the badge only renders when `isNormal`. Update to also render for error/validation states:

```typescript
{/* Status posted badge — show for all statuses */}
{evaluation.statusPosted === 'skipped' && (
  <Badge variant="warning" size="sm">skipped</Badge>
)}
{evaluation.statusPosted === 'success' && !isError && (
  <Badge variant="success" size="sm">posted</Badge>
)}
{isError && evaluation.status !== 'validation_error' && (
  <Badge variant="warning" size="sm">auto-passed</Badge>
)}
```

**Step 2f — Add Tooltip import if not already present:**
Ensure `AlertCircle` is imported from lucide-react alongside other icons used in EvaluationRow.

#### 3. Update Health Tooltip
**File**: `apps/web/src/lib/policy-health.ts:73`
**Changes**: Keep existing tooltip content (it already mentions auto-pause threshold), but append guidance about checking evaluation history for root cause.

```typescript
// Current (keep as-is, only append the guidance):
tooltip: `${errorCount} evaluation errors out of ${totalAttempts} attempts. Checks auto-skip to avoid blocking PRs. At >80% failure in 1 hour, checks auto-pause for 30 min. Check evaluation history for details.`,
```

Note: The current tooltip is already informative. We only append "Check evaluation history for details." to guide users toward the EvaluationRow detail view where they can see whether errors are validation-related or integration-related.

#### 4. Approval Card — Data Integrity Indicator
**File**: `apps/web/src/components/approvals/approval-card.tsx`
**Changes**: Show "Rule data missing" badge when ruleSnapshot is null/unnamed. Place it near the rule name (where users look), with a tooltip providing guidance.

**Step 4a — Add Tooltip import:**
```typescript
import { Tooltip } from '@/components/ui/tooltip';
```

**Step 4b — Add badge after rule name (around line 114-115):**
```typescript
{!approval.ruleSnapshot?.name && (
  <Tooltip content="Rule snapshot data is incomplete. This may be due to data corruption. You can still approve or deny — check the linked rule for full context.">
    <Badge variant="warning" size="sm">
      Rule data missing
    </Badge>
  </Tooltip>
)}
```

Note: We do NOT disable Approve/Deny buttons. Blocking the approval flow is worse than incomplete context — the reviewer can navigate to the linked rule for full details. The badge communicates the issue without creating friction.

#### 5. Approvals Page — Distinguish Error Types in History
**File**: `apps/web/src/app/(dashboard)/approvals/page.tsx`
**Changes**: Show clearer fallback when ruleSnapshot is null vs execution error

```typescript
// Replace the error display at line 790:
{item.lastError
  ?? item.ruleSnapshot?.executionError
  ?? (!item.ruleSnapshot ? 'Rule context was unavailable during execution' : 'Action could not be completed')}
```

#### 6. Verify All EvaluationStatus Renders
**Action**: Grep for all places `EvaluationStatus` or status string literals are rendered in the frontend. Ensure each handles `'validation_error'`:

```bash
grep -rn "evaluation.*status\|EvaluationStatus\|'evaluated'\|'error'\|'timeout'" apps/web/src --include="*.ts*"
```

Update any status switch/map that doesn't handle the new value.

#### 7. Dry-Run Error Recovery
**File**: `apps/web/src/lib/error-toast.ts`
**Changes**: The existing error-toast system will display the backend error message. The `recoveryUrl` field in the AppException details (set in Phase 2) will be picked up by `enrichWithRecovery()` to show an action button that navigates to the policy edit page.

Verify this works by checking `error-toast.ts` handles `details.recoveryUrl` — it already does at line 42-62. The `recoveryLabelFromPath()` function (lines 9-14) maps URL patterns to labels.

**Step 7a — Update `recoveryLabelFromPath` to handle policy URLs:**
If the function doesn't already map `/policies/` to a clear label, add:

```typescript
if (path.startsWith('/policies/')) return 'Fix policy';
```

This ensures the dry-run error toast shows "Fix policy" (not generic "View details") as the action button label.

### Tests (write alongside implementation -- TDD):

#### Unit Tests:
- `getStatusDisplay()`: Returns correct label/variant for each status including 'validation_error'
- `computeHealth()`: Policy with errorCount > 0 and totalAttempts >= 5 and error rate > 5% returns 'erroring'
- ApprovalCard: null ruleSnapshot shows "Rule data missing" badge

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/web build` passes (no TypeScript errors)
- [ ] No `as any` casts related to ruleSnapshot remain in frontend code
- [ ] All frontend renders handle 'validation_error' status (grep verification: no unhandled switch cases)
- [ ] `AlertCircle` import added to EvaluationRow
- [ ] `Tooltip` import added to approval-card.tsx
- [ ] Lint passes

#### Manual Verification:
- [ ] Policy with validation errors shows "erroring" health state with tooltip ending in "Check evaluation history for details."
- [ ] Policy detail page shows "Validation failed" with `AlertCircle` danger icon for validation_error evaluations
- [ ] Clicking a validation_error row expands the error detail panel (isError includes validation_error)
- [ ] Expanded detail shows error message + suggested action: "Edit the policy and re-save to fix"
- [ ] Evaluation detail shows "skipped" badge (not "success" checkmark) for validation_error rows
- [ ] Approval card with null snapshot shows "Rule data missing" badge with tooltip
- [ ] Tooltip says "You can still approve or deny — check the linked rule for full context"
- [ ] Approval history shows "Rule context was unavailable during execution" for null-snapshot failures
- [ ] Dry-run on malformed policy shows persistent error toast with "Fix policy" action button

---

## Phase 5: Comprehensive Tests

### Overview
Add integration tests verifying the full flow: malformed data in DB -> validation detects it -> error is tracked -> circuit breaker considers it -> health system surfaces it. Also add round-trip JSONB tests and regression tests.

### Implementation:

#### 1. Enforcement Service — Validation Error Tests
**File**: `apps/api/src/modules/policies/enforcement.service.test.ts`

```typescript
describe('condition validation', () => {
  it('should record validation_error when policy conditions are null', async () => {
    queryResults = [
      [{ id: 'p1', slug: 'test', conditions: null, enforcementLevel: 'advisory', isActive: true }],
    ];
    const result = await service.evaluatePoliciesForPR(orgId, repo, prNumber, sha);
    expect(mockIncrementErrorCount).toHaveBeenCalledWith('p1');
  });

  it('should record validation_error when policy conditions are a string', async () => {
    queryResults = [
      [{ id: 'p1', slug: 'test', conditions: 'not valid', enforcementLevel: 'advisory', isActive: true }],
    ];
    const result = await service.evaluatePoliciesForPR(orgId, repo, prNumber, sha);
    expect(mockIncrementErrorCount).toHaveBeenCalledWith('p1');
  });

  it('should record validation_error when conditions missing logic field', async () => {
    queryResults = [
      [{ id: 'p1', slug: 'test', conditions: { conditions: [{ provider: 'github', check: 'x', operator: 'gt' }] }, enforcementLevel: 'advisory', isActive: true }],
    ];
    const result = await service.evaluatePoliciesForPR(orgId, repo, prNumber, sha);
    expect(mockIncrementErrorCount).toHaveBeenCalledWith('p1');
  });

  it('should still evaluate valid policies when one has malformed conditions', async () => {
    // Setup: two policies — one valid, one malformed
    queryResults = [
      [
        { id: 'p1', slug: 'valid', conditions: { logic: 'and', conditions: [{ provider: 'github', check: 'approvals', operator: 'gte', value: 2 }] }, enforcementLevel: 'advisory', isActive: true },
        { id: 'p2', slug: 'broken', conditions: { broken: true }, enforcementLevel: 'advisory', isActive: true },
      ],
      // ... data fetch mocks, evaluation mocks
    ];
    // Verify: p1 evaluates normally, p2 records validation_error
  });

  it('should call checkAndTripCircuitBreaker after validation_error', async () => {
    queryResults = [
      [{ id: 'p1', slug: 'test', conditions: null, enforcementLevel: 'advisory', isActive: true }],
    ];
    await service.evaluatePoliciesForPR(orgId, repo, prNumber, sha);
    expect(mockCheckAndTripCircuitBreaker).toHaveBeenCalledWith('p1');
  });

  it('should throw descriptive error on dry-run with malformed conditions', async () => {
    queryResults = [
      [{ id: 'p1', name: 'Bad Policy', conditions: null, repos: [] }],
    ];
    await expect(service.dryRunPolicy(orgId, 'p1')).rejects.toThrow(AppException);
  });

  it('should include recoveryUrl in dry-run validation error', async () => {
    queryResults = [
      [{ id: 'p1', name: 'Bad Policy', conditions: { broken: true }, repos: [] }],
    ];
    try {
      await service.dryRunPolicy(orgId, 'p1');
    } catch (err) {
      expect(err.details.recoveryUrl).toBe('/policies/p1');
    }
  });
});
```

#### 2. Circuit Breaker — Validation Error Counting
**File**: `apps/api/src/modules/policies/enforcement.service.test.ts`

```typescript
describe('circuit breaker with validation errors', () => {
  it('should count validation_error evaluations toward circuit breaker threshold', async () => {
    // Setup: 5 recent evals, 5 with status='validation_error' (100% failure)
    queryResults = [
      [{ total: 5, failed: 5 }], // checkAndTripCircuitBreaker query result
    ];
    await service['checkAndTripCircuitBreaker']('p1');
    expect(mockTripCircuitBreaker).toHaveBeenCalledWith('p1');
  });

  it('should not trip circuit breaker below threshold', async () => {
    // Setup: 10 recent evals, 3 with validation_error (30% < 80%)
    queryResults = [
      [{ total: 10, failed: 3 }],
    ];
    await service['checkAndTripCircuitBreaker']('p1');
    expect(mockTripCircuitBreaker).not.toHaveBeenCalled();
  });
});
```

#### 3. Approvals Service — Null & Typed Snapshot Tests
**File**: `apps/api/src/modules/approvals/approvals.service.test.ts`

```typescript
describe('ruleSnapshot type safety', () => {
  it('should handle null ruleSnapshot gracefully in approve flow', async () => {
    const approval = buildApproval({ ruleSnapshot: null });
    queryResults = [
      [approval],
      [approval],
    ];
    await service.approve(approval.id, 'user-approver');
    expect(mockNotify).toHaveBeenCalledWith(expect.objectContaining({
      title: expect.stringContaining('a rule'),
    }));
  });

  it('should handle null ruleSnapshot when adding executionError', async () => {
    const approval = buildApproval({ ruleSnapshot: null });
    queryResults = [
      [approval],
      [approval],
      // executeApprovedAction fails
      new Error('Execution failed'),
    ];
    // Should not throw — ternary produces { name: '', executionError } when snapshot is null
    await expect(service.approve(approval.id, 'user-approver')).resolves.not.toThrow();
  });

  it('should access ruleSnapshot.name directly without cast', async () => {
    const approval = buildApproval({ ruleSnapshot: { name: 'Deploy Rule', mode: 'live', yamlSource: '' } });
    queryResults = [[approval], [approval]];
    await service.deny(approval.id, 'user-denier', 'Not ready');
    expect(mockNotify).toHaveBeenCalledWith(expect.objectContaining({
      title: expect.stringContaining('Deploy Rule'),
    }));
  });
});
```

#### 4. Schema Validation Tests
**File**: `packages/shared/src/validation/rule-snapshot-schema.test.ts` (NEW)

```typescript
import { describe, it, expect } from 'vitest';
import { ruleSnapshotSchema } from './rule-snapshot-schema';

describe('ruleSnapshotSchema', () => {
  it('validates a complete snapshot', () => {
    const result = ruleSnapshotSchema.safeParse({
      name: 'Deploy Rule',
      mode: 'live',
      yamlSource: 'steps:\n  - check: true',
    });
    expect(result.success).toBe(true);
  });

  it('validates a minimal snapshot (name only)', () => {
    const result = ruleSnapshotSchema.safeParse({ name: 'Test' });
    expect(result.success).toBe(true);
  });

  it('validates snapshot with executionError', () => {
    const result = ruleSnapshotSchema.safeParse({
      name: 'Rule',
      executionError: 'Something went wrong',
    });
    expect(result.success).toBe(true);
  });

  it('rejects missing name', () => {
    const result = ruleSnapshotSchema.safeParse({ mode: 'live' });
    expect(result.success).toBe(false);
  });

  it('rejects empty name', () => {
    const result = ruleSnapshotSchema.safeParse({ name: '' });
    expect(result.success).toBe(false);
  });

  it('rejects null', () => {
    const result = ruleSnapshotSchema.safeParse(null);
    expect(result.success).toBe(false);
  });

  it('rejects string input', () => {
    const result = ruleSnapshotSchema.safeParse('corrupted');
    expect(result.success).toBe(false);
  });

  it('rejects empty object', () => {
    const result = ruleSnapshotSchema.safeParse({});
    expect(result.success).toBe(false);
  });

  it('strips unknown fields', () => {
    const result = ruleSnapshotSchema.safeParse({
      name: 'Rule',
      unknownField: 'stripped',
    });
    expect(result.success).toBe(true);
    expect(result.data).not.toHaveProperty('unknownField');
  });
});
```

#### 5. Policy Condition Schema Tests
**File**: `packages/shared/src/validation/policy-schema.test.ts` (add to existing or create)

```typescript
import { describe, it, expect } from 'vitest';
import { policyConditionGroupSchema } from './policy-schema';

describe('policyConditionGroupSchema at evaluation time', () => {
  it('validates well-formed conditions', () => {
    const result = policyConditionGroupSchema.safeParse({
      logic: 'and',
      conditions: [
        { provider: 'github', check: 'approvals', operator: 'gte', value: 2 },
      ],
    });
    expect(result.success).toBe(true);
  });

  it('rejects missing logic field', () => {
    const result = policyConditionGroupSchema.safeParse({
      conditions: [{ provider: 'github', check: 'approvals', operator: 'gte', value: 2 }],
    });
    expect(result.success).toBe(false);
  });

  it('rejects null', () => {
    const result = policyConditionGroupSchema.safeParse(null);
    expect(result.success).toBe(false);
  });

  it('rejects undefined', () => {
    const result = policyConditionGroupSchema.safeParse(undefined);
    expect(result.success).toBe(false);
  });

  it('rejects string input', () => {
    const result = policyConditionGroupSchema.safeParse('not valid');
    expect(result.success).toBe(false);
  });

  it('rejects number input', () => {
    const result = policyConditionGroupSchema.safeParse(42);
    expect(result.success).toBe(false);
  });

  it('rejects empty conditions array', () => {
    const result = policyConditionGroupSchema.safeParse({
      logic: 'and',
      conditions: [],
    });
    expect(result.success).toBe(false);
  });

  it('rejects invalid operator', () => {
    const result = policyConditionGroupSchema.safeParse({
      logic: 'and',
      conditions: [{ provider: 'github', check: 'x', operator: 'invalid' }],
    });
    expect(result.success).toBe(false);
  });

  it('rejects object that looks nothing like conditions', () => {
    const result = policyConditionGroupSchema.safeParse({ broken: true });
    expect(result.success).toBe(false);
  });
});
```

#### 6. Health Computation Tests
**File**: `apps/web/src/lib/policy-health.test.ts` (add or create)

```typescript
import { describe, it, expect } from 'vitest';
import { computeHealth } from './policy-health';

describe('computeHealth with validation errors', () => {
  it('returns erroring when error rate exceeds 5%', () => {
    const policy = {
      isActive: true,
      evaluationCount: 10,
      errorCount: 2, // 2/(10+2) = 16.7% > 5%
      passCount: 8,
      failCount: 2,
      circuitBreakerTrippedAt: null,
      circuitBreakerTripCount: 0,
    };
    const health = computeHealth(policy as any);
    expect(health.level).toBe('erroring');
    expect(health.tooltip).toContain('configuration issue');
  });

  it('returns healthy when error rate below 5%', () => {
    const policy = {
      isActive: true,
      evaluationCount: 100,
      errorCount: 1, // 1/101 = 0.99% < 5%
      passCount: 90,
      failCount: 10,
      circuitBreakerTrippedAt: null,
      circuitBreakerTripCount: 0,
      lastEvaluatedAt: new Date().toISOString(),
    };
    const health = computeHealth(policy as any);
    expect(health.level).not.toBe('erroring');
  });
});
```

### Success Criteria:

#### Automated Verification:
- [ ] All new tests pass: `pnpm test`
- [ ] Existing tests still pass (no regressions)
- [ ] Test coverage for: null conditions, string conditions, missing logic, null ruleSnapshot, spread safety, circuit breaker counting

#### Manual Verification:
- [ ] N/A — all verification is automated in this phase

---

## Testing Strategy

Tests are integrated into each phase above (TDD approach). Summary:

| Phase | Test Type | What's Tested |
|-------|-----------|---------------|
| 1 | Unit | ruleSnapshotSchema validation (valid/invalid/edge cases) |
| 2 | Unit + Integration | Enforcement with malformed conditions, error tracking, circuit breaker, dry-run |
| 3 | Unit | Typed ruleSnapshot access, null spread safety, fallback behavior |
| 4 | Unit | Health computation, status display helper |
| 5 | All | Comprehensive round-trip, edge cases, schema edge cases, regressions |

## Performance Considerations

- `safeParse` is called once per policy per evaluation (~microseconds). No measurable impact on evaluation latency.
- No additional DB queries introduced — error tracking uses existing `incrementErrorCount()`.
- Circuit breaker query already runs after evaluations — adding `OR status = 'validation_error'` to the filter is negligible.
- Data collection loop validates once per policy. Evaluation loop validates again per policy. Two cheap validations per policy is acceptable given the safety benefit and code clarity.

## Quality Rules Compliance (REQUIRED)

| Rule | Relevant? | How Satisfied |
|------|-----------|---------------|
| QR-001: No sequential loop updates | No | No batch updates introduced |
| QR-002: All queries must have limits | No | No new unbounded queries |
| QR-003: No raw parseInt | No | No parseInt usage |
| QR-004: JSONB columns must have typed access | **Yes** | All three JSONB columns get Drizzle `.$type<T>()` (compile-time). Policy conditions also get Zod `safeParse` (runtime). Approach: enforcement.service uses Zod validation at evaluation point (full runtime safety). approvals.service uses Drizzle type annotation + optional chaining (compile-time safety sufficient since we control all writes to ruleSnapshot). |
| QR-005: Rate limiting must fail closed | No | No rate limiting changes |
| QR-006: Dedup/idempotency must respect TTL | No | No dedup changes |
| QR-007: Token validation must check format | No | No token changes |
| QR-008: Public endpoints must have rate limiting | No | No new endpoints |
| QR-009: Fire-and-forget must have error-level logging | Yes | `log.error()` used for validation failures (per QR-009 standard) |
| QR-010: Loops/waits must have timeouts | No | No new loops |
| QR-011: DB commit must not precede fallible side-effects | Yes | Validation happens before DB write. Circuit breaker check happens after eval insert (acceptable: if CB check fails, the eval is already recorded — no inconsistency). |
| QR-012: No hardcoded string literals for enum-like values | Yes | `'validation_error'` is added to `EvaluationStatus` type union. All comparisons use the typed value. Frontend uses `getStatusDisplay()` helper. |
| QR-013: Use centralized config | No | No new env vars |
| QR-014: Never conflate distinct states | **Yes** | `'validation_error'` is DISTINCT from `'error'` (runtime exception) and `'timeout'`. Each has different: (1) root cause, (2) UI label, (3) suggested action, (4) icon/color. The health system uses shared `errorCount` for threshold detection (acceptable — both error types indicate the policy isn't working), but the UI distinguishes them via evaluation status in the detail view. |
| QR-015: Bulk-load before loop | No | No N+1 patterns introduced |

## Migration Notes

- **No database migrations required.** The `policy_evaluations.status` column is `varchar(20)` — the new `'validation_error'` value (16 chars) fits. Current longest: `'circuit_breaker_skip'` (19 chars).
- **No breaking changes.** Drizzle `.$type<T>()` is compile-time only; it doesn't alter the database schema.
- **Backwards compatible.** Frontend gracefully handles unknown evaluation statuses via the `default` case in `getStatusDisplay()`. Existing evaluations are unaffected.
- **Pre-deployment check.** Run `SELECT id FROM approvals WHERE rule_snapshot IS NOT NULL AND rule_snapshot->>'name' IS NULL;` to verify no orphaned records. If found, backfill before deploying.
- **Disjoint counter invariant.** `evaluationCount` and `errorCount` must remain disjoint (never both incremented for the same evaluation). This invariant is preserved: validation_error path calls only `incrementErrorCount`, never `updateStats`. Document this in a code comment at the call site.

## References

- Original issue: GitHub #306
- Quality rule: `docs/context/quality-rules.md` (QR-004, QR-014)
- Existing Zod schema: `packages/shared/src/validation/policy-schema.ts:16-21`
- Existing validate helper: `apps/api/src/common/validate.ts:5-27`
- Health computation: `apps/web/src/lib/policy-health.ts:64-74`
- Circuit breaker: `apps/api/src/modules/policies/enforcement.service.ts:632-654`
- Drizzle `.$type<T>()` precedent: `packages/db/src/schema/organizations.ts:32`, `billing-events.ts:12`, `data-exports.ts:27`
- Error toast recovery: `apps/web/src/lib/error-toast.ts:42-62`
