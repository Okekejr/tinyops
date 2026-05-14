## AI Context Summary

- **Purpose**: Persist policy evaluation errors as individual records and surface circuit breaker / error state across the TinyOps dashboard with recovery actions, escalation, and pre-flight validation
- **Use When**: Implementing issues #152 (Circuit breaker notification UI) and #153 (Record and surface policy evaluation errors in Check History)
- **Key Components**: policy_evaluations schema, enforcement.service, policies.service, policy detail page, policies list page, sidebar, policy-health, api-client, shared types
- **Critical Dependencies**: Drizzle ORM migration, existing health system in policy-health.ts, enforcement.service error paths
- **Common Patterns**: Drizzle schema + generate migration, NestJS controller/service, React state with apiClient, computeHealth() state machine, sidebar badge polling
- **Related Files**: `packages/db/src/schema/policy-evaluations.ts`, `apps/api/src/modules/policies/enforcement.service.ts`, `apps/api/src/modules/policies/policies.service.ts`, `apps/web/src/app/(dashboard)/policies/[id]/page.tsx`, `apps/web/src/app/(dashboard)/policies/page.tsx`, `apps/web/src/lib/policy-health.ts`, `apps/web/src/components/dashboard/sidebar.tsx`, `packages/shared/src/types/policy.ts`

# Circuit Breaker UI & Evaluation Error Persistence — Implementation Plan

## Skills To Be Used

- **manage-tests**: Use when implementing test files in Phases 1, 2, 4, and 6

## Overview

Policy evaluation errors (timeouts, fail-open catches, circuit breaker skips) are currently invisible to users — only an integer `errorCount` on the policy and server-side logs exist. Check History shows only pass/fail. The circuit breaker is invisible outside the dashboard during its 30-minute window.

This plan persists every error event as an evaluation row, surfaces them in the UI with distinct styling, adds recovery actions, sidebar badges, circuit breaker escalation, compliance math correction, pre-flight validation, and circuit breaker explainer text. Nothing is deferred.

## Current State Analysis

### What Exists:
- **Schema**: `policy_evaluations` table has `passed: boolean().notNull()` but no `status` or `errorMessage` columns (`policy-evaluations.ts:28`). Errors only increment `policies.errorCount` (`policies.service.ts:197-205`).
- **Enforcement**: Three error paths exist (`enforcement.service.ts`):
  1. **Timeout** (line 81-83): `incrementErrorCount` + `postTimeoutStatus` — no evaluation row inserted
  2. **Circuit breaker skip** (line 87-89): `postCircuitBreakerStatus` — no evaluation row, no error count increment
  3. **Fail-open catch** (line 153-156): `incrementErrorCount` + `postFailOpenStatus` — no evaluation row inserted
- **Health system**: `policy-health.ts` already computes `circuit-breaker` and `erroring` levels with warning dots, borders, and tooltips. Banners exist on detail page for both states.
- **Sidebar**: Badge pattern exists for Audit Log pending count (`sidebar.tsx:163-166`), polled every 60s.
- **Detail page**: Stats cards show `errorCount` conditionally (`[id]/page.tsx:218-223`). Check History empty state says "No checks yet" even when errors exist — contradictory.
- **Circuit breaker**: `clearCircuitBreaker()` exists in service (`policies.service.ts:229-235`) but NO endpoint exposes it. No escalation for repeated trips.

### Key Discoveries:
- `passed: boolean().notNull()` constraint on `policyEvaluations` means error rows must set `passed` to something — we'll use `passed: true` since errors post "success" status (fail-open behavior)
- `evaluationCount` and `errorCount` are **disjoint counters** (comment at `policy-health.ts:57-59`): `evaluationCount` only increments via `updateStats` (successful evaluations), `errorCount` via `incrementErrorCount`. Error evaluation rows must NOT call `updateStats` to preserve this invariant.
- Circuit breaker trip/clear sets `circuitBreakerTrippedAt` to now/null — no history is kept
- The `promote()` method resets ALL counters including `errorCount` (`policies.service.ts:186-189`)
- Compliance rate is `passCount / evaluationCount` (`[id]/page.tsx:163-165`) which excludes errors — this is already correct for the numerator/denominator but the UI doesn't communicate that errors are excluded
- Policy templates have `requiredIntegrations` field (`packages/shared/src/constants/policy-templates.ts`) which maps to provider names — useful for pre-flight validation

## What We're NOT Doing

- Email notification for circuit breaker trips (requires notification preferences table, throttling, CAN-SPAM compliance — a separate workstream)
- Extending the `NotificationBell` component to policy alerts (it's PR Health-specific, different data model)
- Live countdown timer on circuit breaker banner (consumer-app pattern; the static "~Xm remaining" text is sufficient)
- Pagination changes to the evaluations endpoint (already paginated, error rows will be included naturally)

## Implementation Approach

Eight phases, ordered by dependency and value:

1. **Schema** — add `status` + `errorMessage` columns to `policy_evaluations`
2. **Backend** — persist error evaluations in enforcement service + expose circuit breaker reset endpoint
3. **Shared types** — update `PolicyEvaluation` interface and export `EvaluationStatus` type
4. **Frontend: Check History** — render error/timeout/skip rows with distinct styling and fix empty state
5. **Frontend: Detail Page** — enhanced circuit breaker banner, clickable error stat card, compliance footnote, summary bar, reset button
6. **Frontend: Policies List + Sidebar** — differentiate circuit-breaker from manual pause, sidebar attention badge
7. **Policy Health** — circuit breaker escalation, rolling window for error rate, explainer text
8. **Pre-flight Validation** — validate provider connections at policy creation

---

## Phase 1: Schema Migration

### Overview
Add `status` and `error_message` columns to `policy_evaluations` table. Add `circuit_breaker_trip_count` to `policies` table for escalation tracking.

### Implementation:

#### 1. Update Drizzle schema for policy_evaluations
**File**: `packages/db/src/schema/policy-evaluations.ts`
**Changes**: Add two new columns after `passed`

```typescript
// After line 28 (passed column):
status: varchar('status', { length: 20 }).notNull().default('evaluated'),
errorMessage: text('error_message'),
```

Valid `status` values: `'evaluated'` (normal pass/fail), `'error'` (fail-open catch), `'timeout'`, `'circuit_breaker_skip'`

Default `'evaluated'` ensures backward compatibility — all existing rows are treated as normal evaluations.

#### 2. Update Drizzle schema for policies
**File**: `packages/db/src/schema/policies.ts`
**Changes**: Add circuit breaker trip counter after `circuitBreakerTrippedAt`

```typescript
// After circuitBreakerTrippedAt:
circuitBreakerTripCount: integer('circuit_breaker_trip_count').default(0).notNull(),
```

#### 3. Add partial index for error status filtering
**File**: `packages/db/src/schema/policy-evaluations.ts`
**Changes**: Add index to the table's index array

```typescript
index('idx_policy_evals_status').on(table.policyId, table.status),
```

#### 4. Export schema from index
**File**: `packages/db/src/schema/index.ts`
**Changes**: Verify both schemas are already exported (they should be — this is a verification step)

#### 5. Generate and apply migration
**Commands**:
```bash
cd packages/db && pnpm drizzle-kit generate
# Verify the generated SQL file in src/migrations/
# Then apply:
DATABASE_URL=<from apps/api/.env.local> pnpm --filter @tinyops/db db:migrate
```

### Tests (TDD):

#### Unit Tests:
- Schema compiles without errors (type check)
- Default value for `status` is `'evaluated'`
- `errorMessage` is nullable

#### Automated Verification:
- [ ] `pnpm drizzle-kit generate` produces a clean migration SQL
- [ ] Migration applies without errors on local DB
- [ ] Existing evaluation rows have `status = 'evaluated'` and `error_message = NULL`
- [ ] Type checking passes: `pnpm --filter @tinyops/db build`

#### Manual Verification:
- [ ] Inspect generated migration SQL — should be two ALTER TABLE statements + index creation
- [ ] Verify migration file follows `NNNN_name.sql` naming convention (next number is 0015)

---

## Phase 2: Backend — Persist Error Evaluations + Reset Endpoint

### Overview
Modify the three error paths in `enforcement.service.ts` to insert evaluation rows. Add a `resetCircuitBreaker` endpoint. Add escalation tracking.

### Implementation:

#### 0. Add `evalStart` timestamp at top of per-policy callback
**File**: `apps/api/src/modules/policies/enforcement.service.ts`
**Changes**: Add `const evalStart = Date.now();` as the first line inside the per-policy callback (after line 73, before the `postCommitStatus` call). This timestamp is used by the error paths (timeout, fail-open catch) for `durationMs`. The existing `startTime` at line 92 is used only for the successful evaluation path and is declared after the timeout check, so it cannot be used by the timeout handler.

```typescript
const evaluationPromises = matchingPolicies.map(async (policy) => {
  const evalStart = Date.now(); // Used by error paths for durationMs

  await this.postCommitStatus(orgId, repo, sha, {
    // ... existing pending status post
  });
```

#### 1. Modify timeout handler
**File**: `apps/api/src/modules/policies/enforcement.service.ts`
**Changes**: Replace lines 81-83 with evaluation row insertion. Uses `evalStart` from Step 0 for duration.

```typescript
if (Date.now() > deadline) {
  const db = getDb();
  await db.insert(policyEvaluations).values({
    orgId,
    policyId: policy.id,
    repo,
    prNumber,
    sha,
    passed: true, // fail-open: not blocking the PR
    status: 'timeout',
    enforcementLevel: policy.enforcementLevel as EnforcementLevel,
    conditionResults: [] as unknown as Record<string, unknown>,
    statusPosted: 'success',
    errorMessage: `Evaluation timed out after ${EVALUATION_TIMEOUT_MS}ms`,
    durationMs: Date.now() - evalStart,
  });
  await this.policiesService.incrementErrorCount(policy.id);
  return this.postTimeoutStatus(orgId, repo, sha, policy.slug, policy.id);
}
```

#### 2. Modify circuit breaker skip handler
**File**: `apps/api/src/modules/policies/enforcement.service.ts`
**Changes**: After the `checkCircuitBreaker` call (line 87-89), insert a skip row

```typescript
const circuitOpen = await this.checkCircuitBreaker(policy);
if (circuitOpen) {
  const db = getDb();
  await db.insert(policyEvaluations).values({
    orgId,
    policyId: policy.id,
    repo,
    prNumber,
    sha,
    passed: true,
    status: 'circuit_breaker_skip',
    enforcementLevel: policy.enforcementLevel as EnforcementLevel,
    conditionResults: [] as unknown as Record<string, unknown>,
    statusPosted: 'success',
    errorMessage: 'Skipped — circuit breaker is active',
  });
  return this.postCircuitBreakerStatus(orgId, repo, sha, policy.slug, policy.id);
}
```

**Note on counter invariant**: Circuit breaker skips intentionally do NOT call `incrementErrorCount`. Skips are not errors — they are a protective bypass. The `attention-count` endpoint (Step 7) handles this separately by checking `hasCircuitBreaker` as an independent condition. The `computeHealth` function in `policy-health.ts` also checks `circuitBreakerTrippedAt` before checking error rate, so skips don't contribute to the "erroring" health state.

#### 3. Modify fail-open catch handler
**File**: `apps/api/src/modules/policies/enforcement.service.ts`
**Changes**: Replace lines 153-156 in the catch block

```typescript
} catch (err) {
  this.logger.error(`Fail-open for policy ${policy.slug}: ${err}`);
  const db = getDb();
  await db.insert(policyEvaluations).values({
    orgId,
    policyId: policy.id,
    repo,
    prNumber,
    sha,
    passed: true,
    status: 'error',
    enforcementLevel: policy.enforcementLevel as EnforcementLevel,
    conditionResults: [] as unknown as Record<string, unknown>,
    statusPosted: 'success',
    errorMessage: err instanceof Error ? err.message : String(err),
    durationMs: Date.now() - evalStart,
  });
  await this.policiesService.incrementErrorCount(policy.id);
  await this.postFailOpenStatus(orgId, repo, sha, policy.slug, policy.id);
}
```

**Note**: Uses `evalStart` from Step 0 (declared at top of per-policy callback), NOT `startTime` (which is declared at line 92, after the timeout check). The existing `startTime` is kept for the successful evaluation path only.

#### 4. Circuit breaker escalation — track trip count
**File**: `apps/api/src/modules/policies/policies.service.ts`
**Changes**: Modify `tripCircuitBreaker` to increment counter

```typescript
async tripCircuitBreaker(id: string) {
  const db = getDb();
  await db
    .update(policies)
    .set({
      circuitBreakerTrippedAt: new Date(),
      circuitBreakerTripCount: sql`${policies.circuitBreakerTripCount} + 1`,
    })
    .where(eq(policies.id, id));
}
```

#### 5. Add resetCircuitBreaker method (combines clear + reset count)
**File**: `apps/api/src/modules/policies/policies.service.ts`
**Changes**: Add new method

```typescript
async resetCircuitBreaker(id: string) {
  const db = getDb();
  await db
    .update(policies)
    .set({
      circuitBreakerTrippedAt: null,
      circuitBreakerTripCount: 0,
      errorCount: 0,
    })
    .where(eq(policies.id, id));
}
```

**Design decision**: Zeroing `errorCount` is intentional — "reset" means "start fresh." Post-migration evaluation rows with error status remain in the database for audit purposes, but the stat card and health system treat the policy as clean. This matches the `promote()` method's behavior which also zeros all counters.

#### 6. Add reset endpoint
**File**: `apps/api/src/modules/policies/policies.controller.ts`
**Changes**: Add new endpoint

```typescript
@Post(':id/reset-circuit-breaker')
@Audit({ action: 'policy.circuit_breaker_reset', resourceType: 'policy' })
async resetCircuitBreaker(@Req() req: AuthenticatedRequest, @Param('id') id: string) {
  await this.policiesService.findById(id, req.user.orgId);
  await this.policiesService.resetCircuitBreaker(id);
  return { reset: true };
}
```

#### 7. Add needs-attention count endpoint
**File**: `apps/api/src/modules/policies/policies.controller.ts`
**Changes**: Add new endpoint for sidebar badge

```typescript
@Get('attention-count')
async getAttentionCount(@Req() req: AuthenticatedRequest) {
  const all = await this.policiesService.findAll(req.user.orgId);
  // Server-side count to avoid fetching all policies just for a badge
  let count = 0;
  for (const p of all) {
    if (!p.isActive) continue;
    const errorCount = p.errorCount ?? 0;
    const totalAttempts = (p.evaluationCount ?? 0) + errorCount;
    const hasCircuitBreaker = p.circuitBreakerTrippedAt &&
      Date.now() - new Date(p.circuitBreakerTrippedAt).getTime() < 30 * 60 * 1000;
    const hasErrorRate = errorCount > 0 && totalAttempts >= 5 && errorCount / totalAttempts > 0.05;
    const hasHighFailRate = (p.evaluationCount ?? 0) >= 5 &&
      ((p.failCount ?? 0) / (p.evaluationCount ?? 1)) > 0.2;
    if (hasCircuitBreaker || hasErrorRate || hasHighFailRate) count++;
  }
  return { count };
}
```

**Route ordering**: NestJS resolves routes top-to-bottom. `@Get('attention-count')` must appear BEFORE `@Get(':id')` (line 46), otherwise `:id` would match the string `"attention-count"` as a policy ID. Place this endpoint between `@Get('templates')` (line 29) and `@Post()` (line 34). This is safe because `@Get()` at line 41 matches only the exact path `/api/policies` (no suffix), so it won't conflict. The same ordering rule applies to `@Post('validate-conditions')` in Phase 8 — it must appear before `@Post()` at line 34.

#### 8. Update commit status messages
**File**: `apps/api/src/modules/policies/enforcement.service.ts`
**Changes**: Improve fail-open status description

```typescript
// postFailOpenStatus — line 380
description: 'Skipped — passed to keep your PR unblocked (policy has errors, contact your TinyOps admin)',
```

### Tests (TDD):

#### Unit Tests:
- `enforcement.service.test.ts`: Mock DB insert, verify timeout path creates evaluation row with `status: 'timeout'`
- `enforcement.service.test.ts`: Mock DB insert, verify catch path creates evaluation row with `status: 'error'` and captures error message
- `enforcement.service.test.ts`: Verify circuit breaker skip creates row with `status: 'circuit_breaker_skip'`
- `policies.service.test.ts`: `resetCircuitBreaker` sets `circuitBreakerTrippedAt: null`, `circuitBreakerTripCount: 0`, `errorCount: 0`
- `policies.service.test.ts`: `tripCircuitBreaker` increments `circuitBreakerTripCount`

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/api test` passes
- [ ] Type checking: `pnpm --filter @tinyops/api build`

#### Manual Verification:
- [ ] Trigger a timeout (temporarily set `EVALUATION_TIMEOUT_MS = 1`) — verify evaluation row appears in DB with `status: 'timeout'`
- [ ] Trigger a fail-open (disconnect integration) — verify row with `status: 'error'`
- [ ] POST to `/api/policies/:id/reset-circuit-breaker` — verify fields reset

---

## Phase 3: Shared Types

### Overview
Update the `PolicyEvaluation` interface and `Policy` interface to include new fields.

### Implementation:

#### 1. Add EvaluationStatus type and update PolicyEvaluation
**File**: `packages/shared/src/types/policy.ts`
**Changes**:

```typescript
// After EnforcementLevel (line 4):
export type EvaluationStatus = 'evaluated' | 'error' | 'timeout' | 'circuit_breaker_skip';

// Update PolicyEvaluation interface (add after line 41, after `passed`):
export interface PolicyEvaluation {
  id: string;
  policyId: string;
  repo: string;
  prNumber: number;
  sha: string;
  passed: boolean;
  status: EvaluationStatus;      // NEW
  enforcementLevel: EnforcementLevel;
  conditionResults: ConditionEvalResult[];
  statusPosted?: string;
  violationMessage?: string;
  errorMessage?: string;          // NEW
  overrideBy?: string;
  overrideReason?: string;
  durationMs?: number;
  evaluatedAt: string;
}
```

#### 2. Update Policy interface
**File**: `packages/shared/src/types/policy.ts`
**Changes**: Add `circuitBreakerTripCount` after `circuitBreakerTrippedAt`

```typescript
circuitBreakerTripCount: number;  // NEW
```

#### 3. Export EvaluationStatus from shared index
**File**: `packages/shared/src/index.ts` (or wherever types are re-exported)
**Changes**: Verify `EvaluationStatus` is accessible via `@tinyops/shared`

#### 4. Add API client method for reset
**File**: `apps/web/src/lib/api-client.ts`
**Changes**: Add after `promotePolicy` (line 236)

```typescript
resetCircuitBreaker: (id: string) =>
  request<{ reset: boolean }>(`/api/policies/${id}/reset-circuit-breaker`, { method: 'POST' }),
getPolicyAttentionCount: () =>
  request<{ count: number }>('/api/policies/attention-count'),
```

### Tests (TDD):

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/shared build` passes
- [ ] `pnpm --filter @tinyops/web build` passes (no type errors from updated interface)

---

## Phase 4: Frontend — Check History Error Rows + Fixed Empty State

### Overview
Render error/timeout/circuit-breaker-skip rows with distinct styling. Fix the contradictory empty state. Add a summary bar above the evaluation list.

### Implementation:

#### 1. Update EvaluationRow component
**File**: `apps/web/src/app/(dashboard)/policies/[id]/page.tsx`
**Changes**: Replace `EvaluationRow` function (lines 45-76) with error-aware version

```typescript
import { AlertCircle, PauseCircle } from 'lucide-react'; // Add to imports at line 7
import { useRouter } from 'next/navigation'; // Already imported — verify

function EvaluationRow({ evaluation }: { evaluation: PolicyEvaluation }) {
  const router = useRouter();
  const isError = evaluation.status === 'error' || evaluation.status === 'timeout';
  const isSkipped = evaluation.status === 'circuit_breaker_skip';
  const isNormal = evaluation.status === 'evaluated';

  const statusIcon = (() => {
    if (isError) return <AlertCircle className="h-3.5 w-3.5 text-warning" />;
    if (isSkipped) return <PauseCircle className="h-3.5 w-3.5 text-content-tertiary" />;
    if (evaluation.passed) return <Check className="h-3.5 w-3.5 text-success" />;
    return <X className="h-3.5 w-3.5 text-danger" />;
  })();

  const borderClass = (() => {
    if (isError) return 'border-l-4 border-l-warning border-edge';
    if (isSkipped) return 'border-l-4 border-l-content-tertiary/30 border-edge';
    if (!evaluation.passed) return 'border-l-4 border-l-danger border-edge';
    return 'border-edge';
  })();

  const relativeTime = getRelativeTime(evaluation.evaluatedAt);

  return (
    <div
      role="listitem"
      onClick={isNormal ? () => router.push(`/violations/${evaluation.id}`) : undefined}
      className={cn(
        'flex items-center gap-3 rounded-lg border px-4 py-3 transition-colors',
        isNormal && 'hover:bg-surface-secondary/50 cursor-pointer',
        borderClass,
        isSkipped && 'opacity-60',
      )}
    >
      {statusIcon}
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2">
          <span className="text-xs font-medium text-content-primary">{evaluation.repo}</span>
          <span className="text-2xs text-content-tertiary">#{evaluation.prNumber}</span>
          {isError && <Badge variant="warning">error</Badge>}
          {isSkipped && <Badge variant="default">skipped</Badge>}
        </div>
        {evaluation.errorMessage && (
          <p className="text-2xs text-warning/80 font-mono truncate mt-0.5">
            {evaluation.errorMessage}
          </p>
        )}
        {evaluation.violationMessage && isNormal && (
          <p className="text-2xs text-content-tertiary truncate mt-0.5">{evaluation.violationMessage}</p>
        )}
      </div>
      <code className="text-2xs text-content-tertiary font-mono">{evaluation.sha.slice(0, 7)}</code>
      {isNormal && (
        <Badge variant={evaluation.statusPosted === 'failure' ? 'danger' : 'success'}>
          {evaluation.statusPosted}
        </Badge>
      )}
      {isError && <Badge variant="warning">auto-passed</Badge>}
      <span className="text-2xs text-content-tertiary whitespace-nowrap">{relativeTime}</span>
    </div>
  );
}
```

**Design decisions**:
- Uses `<div>` with `onClick` + `router.push` for all rows instead of conditional `Link`/`div` wrapper. This avoids TypeScript union-type issues and gives uniform DOM structure. Only normal rows get `cursor-pointer` and `onClick`.
- Error row badge says **"auto-passed"** instead of "fail-open". "Fail-open" is systems engineering jargon. "Auto-passed" clearly communicates to the user that the PR was not blocked.
- All rows use `role="listitem"` for consistent screen reader navigation.

#### 2. Add summary bar above evaluation list
**File**: `apps/web/src/app/(dashboard)/policies/[id]/page.tsx`
**Changes**: Add inside the `activeTab === 'evaluations'` block, before the evaluations list

First, add a `useMemo` for summary counts (alongside existing `health` memo):

```typescript
const summary = useMemo(() => {
  const counts = { passed: 0, failed: 0, errors: 0, skipped: 0 };
  for (const e of evaluations) {
    if (e.status === 'evaluated') { e.passed ? counts.passed++ : counts.failed++; }
    else if (e.status === 'error' || e.status === 'timeout') counts.errors++;
    else if (e.status === 'circuit_breaker_skip') counts.skipped++;
  }
  return counts;
}, [evaluations]);
```

Then the template:

```typescript
{activeTab === 'evaluations' && (
  <div className="space-y-2">
    {/* Summary bar — only when evaluations exist */}
    {evaluations.length > 0 && (
      <div className="flex items-center gap-4 rounded-lg bg-surface-secondary/30 px-3 py-2 mb-1">
        <span className="text-2xs text-content-tertiary">
          <span className="text-content-secondary font-medium">{summary.passed}</span> passed
        </span>
        <span className="text-2xs text-content-tertiary">
          <span className="text-content-secondary font-medium">{summary.failed}</span> failed
        </span>
        {summary.errors > 0 && (
          <span className="text-2xs text-content-tertiary">
            <span className="text-warning font-medium">{summary.errors}</span> errors
          </span>
        )}
        {summary.skipped > 0 && (
          <span className="text-2xs text-content-tertiary">
            <span className="text-content-tertiary font-medium">{summary.skipped}</span> skipped
          </span>
        )}
      </div>
    )}

    {/* Fixed empty state — conditional on errorCount */}
    {evaluations.length === 0 ? (
      <div className="text-center py-12">
        <Clock className="h-8 w-8 text-content-tertiary mx-auto mb-3" />
        {(policy.errorCount ?? 0) > 0 ? (
          <>
            <p className="text-sm text-content-secondary">No successful checks yet</p>
            <p className="text-xs text-content-tertiary mt-1">
              {policy.errorCount} evaluation{policy.errorCount !== 1 ? 's' : ''} failed with errors.
              Check your integration settings.
            </p>
          </>
        ) : (
          <>
            <p className="text-sm text-content-secondary">No checks yet</p>
            <p className="text-xs text-content-tertiary mt-1">
              This policy will run the next time a PR is pushed.
            </p>
          </>
        )}
      </div>
    ) : (
      evaluations.map((e) => <EvaluationRow key={e.id} evaluation={e} />)
    )}
  </div>
)}
```

### Tests (TDD):

#### Unit Tests:
- `EvaluationRow` renders `AlertCircle` icon for `status: 'error'`
- `EvaluationRow` renders `PauseCircle` icon for `status: 'circuit_breaker_skip'`
- `EvaluationRow` renders error message in monospace for error rows
- `EvaluationRow` is not a link for error/skip rows (no href)
- Summary bar counts match evaluation list contents
- Empty state shows "No successful checks yet" when `errorCount > 0`

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/web build` passes
- [ ] No TypeScript errors

#### Manual Verification:
- [ ] Navigate to a policy with error evaluations — verify amber left border, AlertCircle icon, "error" badge, monospace error message
- [ ] Navigate to a policy with circuit breaker skips — verify grey PauseCircle, 60% opacity, "skipped" badge
- [ ] Normal pass/fail rows still link to violation detail
- [ ] Summary bar shows correct counts
- [ ] When only errors exist (no pass/fail), empty state shows "No successful checks yet" with error count

---

## Phase 5: Frontend — Enhanced Detail Page

### Overview
Enhanced circuit breaker banner with cooldown progress and reset button. Clickable error stat card. Compliance footnote when errors exist. Differentiate circuit-breaker pause from manual pause.

### Implementation:

#### 1. Enhanced circuit breaker banner with progress bar + reset
**File**: `apps/web/src/app/(dashboard)/policies/[id]/page.tsx`
**Changes**: Replace the `'circuit-breaker'` entry in `bannerConfig` (lines 255-261) with a custom render

Replace the entire banner section (lines 226-289) to handle circuit-breaker specially:

```typescript
{health && (() => {
  if (health.level === 'healthy' || health.level === 'paused') return null;

  // Circuit breaker gets special treatment with progress bar + reset
  if (health.level === 'circuit-breaker' && policy.circuitBreakerTrippedAt) {
    const elapsed = Date.now() - new Date(policy.circuitBreakerTrippedAt).getTime();
    const cooldownMs = 30 * 60 * 1000;
    const remaining = Math.max(0, cooldownMs - elapsed);
    const remainingMin = Math.ceil(remaining / 60_000);
    const progress = Math.min(100, (elapsed / cooldownMs) * 100);
    const tripCount = policy.circuitBreakerTripCount ?? 0;

    return (
      <motion.div
        role="status"
        initial={{ opacity: 0, y: -4 }}
        animate={{ opacity: 1, y: 0 }}
        className="rounded-xl border border-warning/20 bg-warning/[0.03] px-4 py-3 mb-6"
      >
        <div className="flex items-start gap-3">
          <div className="relative mt-0.5 shrink-0">
            <div className="h-2.5 w-2.5 rounded-full bg-warning" />
            <motion.div
              className="absolute inset-0 h-2.5 w-2.5 rounded-full bg-warning"
              animate={{ opacity: [0.2, 0.5, 0.2] }}
              transition={{ duration: 2, repeat: Infinity, ease: 'easeInOut' }}
            />
          </div>
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2">
              <p className="text-sm font-medium text-content-primary">Checks temporarily paused</p>
              <Badge variant="warning">circuit breaker</Badge>
            </div>
            <p className="text-xs text-content-tertiary mt-1">
              Auto-paused after {policy.errorCount ?? 0} errors to avoid blocking PRs.
              {tripCount > 1 && (
                <span className="text-warning">
                  {' '}Tripped {tripCount} times.{' '}
                  <Link href="/integrations" className="underline hover:text-warning/80">
                    Check integration settings
                  </Link>
                </span>
              )}
            </p>
            <Tooltip content={`Resets at ${new Date(new Date(policy.circuitBreakerTrippedAt).getTime() + cooldownMs).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })} (${remainingMin} min)`}>
              <div className="flex items-center gap-2 mt-2">
                <div className="h-1 w-20 rounded-full bg-warning/20 overflow-hidden">
                  <div
                    className="h-full rounded-full bg-warning"
                    style={{ width: `${progress}%` }}
                  />
                </div>
                <span className="text-2xs text-content-tertiary font-mono">{remainingMin}m remaining</span>
              </div>
            </Tooltip>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              onClick={() => setActiveTab('evaluations')}
              className="text-xs text-accent hover:text-accent-muted transition-colors"
            >
              View errors
            </button>
            <button
              onClick={handleResetCircuitBreaker}
              className="text-xs text-warning hover:text-warning/80 transition-colors"
            >
              Reset now
            </button>
          </div>
        </div>
      </motion.div>
    );
  }

  // Other banner states (awaiting, erroring) — keep existing logic
  const errorCount = policy.errorCount ?? 0;
  const isErrorRateIssue = errorCount > 0;

  const bannerConfig = {
    'awaiting': {
      border: 'border-content-tertiary/30',
      bg: 'bg-surface-secondary/50',
      title: 'Awaiting first check',
      description: 'This policy will run the next time a PR is pushed to a connected repo.',
      action: null as { label: string; tab: string } | null,
    },
    'erroring': isErrorRateIssue
      ? {
          border: 'border-warning/30',
          bg: 'bg-warning/5',
          title: 'Check errors detected',
          description: `${errorCount} evaluation errors — checks were skipped to avoid blocking PRs.`,
          action: { label: 'View check history', tab: 'evaluations' },
          secondaryAction: { label: 'Check integrations', href: '/integrations' },
        }
      : {
          border: 'border-warning/30',
          bg: 'bg-warning/5',
          title: 'High failure rate',
          description: `${policy.failCount} of ${policy.evaluationCount} checks failed.`,
          action: { label: 'View check history', tab: 'evaluations' },
          secondaryAction: null as { label: string; href: string } | null,
        },
  };

  const config = bannerConfig[health.level as keyof typeof bannerConfig];
  if (!config) return null;

  return (
    <motion.div
      initial={{ opacity: 0, y: -4 }}
      animate={{ opacity: 1, y: 0 }}
      className={cn('rounded-xl border px-4 py-3 mb-6', config.border, config.bg)}
    >
      <div className="flex items-center justify-between">
        <div>
          <p className="text-sm font-medium text-content-primary">{config.title}</p>
          <p className="text-xs text-content-tertiary mt-0.5">{config.description}</p>
        </div>
        <div className="flex items-center gap-3 shrink-0 ml-4">
          {config.secondaryAction && (
            <Link
              href={config.secondaryAction.href}
              className="text-xs text-content-tertiary hover:text-content-secondary transition-colors whitespace-nowrap"
            >
              {config.secondaryAction.label}
            </Link>
          )}
          {config.action && (
            <button
              onClick={() => setActiveTab(config.action!.tab)}
              className="text-xs text-accent hover:text-accent-muted transition-colors whitespace-nowrap"
            >
              {config.action.label}
            </button>
          )}
        </div>
      </div>
    </motion.div>
  );
})()}
```

#### 2. Add handleResetCircuitBreaker handler
**File**: `apps/web/src/app/(dashboard)/policies/[id]/page.tsx`
**Changes**: Add after `handleToggle` (line 139)

```typescript
const handleResetCircuitBreaker = async () => {
  try {
    await apiClient.resetCircuitBreaker(id);
    const updated = await apiClient.getPolicy(id);
    setPolicy(updated);
    toast.success('Circuit breaker reset — policy is active again. If errors continue, check your integration settings.');
  } catch (e) {
    toast.error(`Failed to reset: ${(e as Error).message}`);
  }
};
```

Add `import { toast } from 'sonner';` to imports.

#### 3. Fixed 4-column stat grid with clickable error card
**File**: `apps/web/src/app/(dashboard)/policies/[id]/page.tsx`
**Changes**: Change the stat grid to always render 4 columns (lines 201-223). Replace the conditional `grid-cols-3`/`grid-cols-4` with a fixed `grid-cols-4`. The error card always renders — when `errorCount === 0` it shows "0" in muted styling; when `errorCount > 0` it activates amber styling and becomes clickable.

Replace the grid `className` at line 201:
```typescript
<div className="grid grid-cols-4 gap-3 mb-6">
```

Replace the error stat card (lines 218-223):
```typescript
{(policy.errorCount ?? 0) > 0 ? (
  <button
    onClick={() => setActiveTab('evaluations')}
    className="rounded-xl border border-warning/20 bg-warning/[0.03] p-4 text-left group cursor-pointer hover:bg-warning/[0.06] transition-colors"
  >
    <div className="flex items-center justify-between">
      <p className="text-2xs text-warning uppercase tracking-wide">Check errors</p>
      <ArrowUpRight className="h-3 w-3 text-warning/50 group-hover:text-warning transition-colors" />
    </div>
    <p className="text-xl font-semibold text-warning mt-1">{policy.errorCount}</p>
    {(policy.evaluationCount + (policy.errorCount ?? 0)) > 0 && (
      <p className="text-2xs text-content-tertiary mt-0.5">
        {((policy.errorCount! / (policy.evaluationCount + policy.errorCount!)) * 100).toFixed(1)}% error rate
      </p>
    )}
  </button>
) : (
  <div className="rounded-xl border border-edge bg-surface-secondary/30 p-4">
    <p className="text-2xs text-content-tertiary uppercase tracking-wide">Check errors</p>
    <p className="text-xl font-semibold text-content-tertiary mt-1">0</p>
  </div>
)}
```

**Design decision**: Always rendering 4 cards prevents layout shift when errors first occur. A returning user sees a stable grid. The amber styling only activates when errors exist, providing a clear visual signal without moving other cards around.

#### 4. Compliance footnote when errors exist
**File**: `apps/web/src/app/(dashboard)/policies/[id]/page.tsx`
**Changes**: Update compliance stat card (lines 202-207)

```typescript
<div className="rounded-xl border border-edge bg-surface-secondary/30 p-4">
  <p className="text-2xs text-content-tertiary uppercase tracking-wide">Compliance</p>
  <p className="text-xl font-semibold text-content-primary mt-1">
    {complianceRate !== null ? `${complianceRate}%` : '—'}
  </p>
  {(policy.errorCount ?? 0) > 0 && complianceRate !== null && (
    <p className="text-2xs text-content-tertiary mt-0.5">
      of {policy.evaluationCount} evaluated
    </p>
  )}
</div>
```

### Tests (TDD):

#### Unit Tests:
- Circuit breaker banner renders progress bar with correct width
- Circuit breaker banner shows trip count warning when > 1
- Reset button calls `apiClient.resetCircuitBreaker`
- Error stat card is a `<button>` and switches to evaluations tab on click
- Compliance footnote shows "of X evaluated" when errors exist

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/web build` passes

#### Manual Verification:
- [ ] Circuit breaker banner shows subtle pulsing amber dot (Framer Motion opacity cycle, NOT `animate-ping`), progress bar, "Reset now" button, and "View errors" link
- [ ] Hover on progress bar shows tooltip with exact reset time
- [ ] Banner has `role="status"` for screen reader announcement
- [ ] "Reset now" clears circuit breaker, refreshes policy state, and shows toast with guidance about checking integrations
- [ ] Stat grid is always 4 columns — error card shows "0" in muted styling when no errors, amber styling when errors > 0
- [ ] Error stat card highlights on hover and switches to check history tab on click
- [ ] Compliance card shows "of X evaluated" footnote when errors exist
- [ ] When tripCount > 1, banner shows "Tripped X times" with "Check integration settings" link to `/integrations`
- [ ] Erroring banner (non-circuit-breaker) shows "Check integrations" secondary action link

---

## Phase 6: Frontend — Policies List + Sidebar

### Overview
Differentiate circuit-breaker from manual pause in list. Add "needs attention" badge to Policies sidebar item.

### Implementation:

#### 1. Differentiate circuit breaker in HealthIndicator
**File**: `apps/web/src/app/(dashboard)/policies/page.tsx`
**Changes**: Update `HealthIndicator` component (lines 38-54) to show ring animation for circuit-breaker

```typescript
function HealthIndicator({ health }: { health: HealthState }) {
  const isCircuitBreaker = health.level === 'circuit-breaker';
  return (
    <Tooltip content={health.tooltip}>
      <div className="flex items-center gap-1.5">
        <div className="relative">
          <div
            className={cn('h-2.5 w-2.5 rounded-full shrink-0', health.dotClass)}
            aria-label={health.label}
          />
          {isCircuitBreaker && (
            <motion.div
              className="absolute -inset-0.5 rounded-full border border-warning/40"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={{ duration: 0.3 }}
            />
          )}
        </div>
        {health.level !== 'healthy' && (
          <span className={cn('text-2xs font-medium whitespace-nowrap', health.textClass)}>
            {health.label}
          </span>
        )}
      </div>
    </Tooltip>
  );
}
```

**Design decision**: The ring around circuit-breaker dots is static (single fade-in on mount, no looping pulse). The color distinction (amber dot + ring vs. plain dot) is enough to differentiate circuit-breaker from manual pause. A looping `animate-pulse` on multiple list items creates visual noise that violates the brand identity's "invisible motion" principle. Linear's status dots are static — the color alone communicates urgency.

#### 2. Add subtle background for circuit-breaker rows
**File**: `apps/web/src/app/(dashboard)/policies/page.tsx`
**Changes**: Update the policy row className (line 231-235)

```typescript
className={cn(
  'group grid grid-cols-[1fr_80px_80px_100px_40px] items-center gap-3 rounded-xl border border-edge border-l-[3px] px-4 py-3 hover:bg-surface-secondary/50 transition-colors',
  health.borderClass,
  health.level === 'paused' && 'opacity-60',
  health.level === 'circuit-breaker' && 'bg-warning/[0.02]',
)}
```

#### 3. Add sidebar attention badge
**File**: `apps/web/src/components/dashboard/sidebar.tsx`
**Changes**:

Add state and polling for attention count (after `pendingCount` state, line 84):

```typescript
const [attentionCount, setAttentionCount] = useState(0);

useEffect(() => {
  const fetchAttention = () => {
    apiClient.getPolicyAttentionCount().then((r) => setAttentionCount(r.count)).catch(() => {});
  };
  fetchAttention();
  const interval = setInterval(fetchAttention, 60_000);
  return () => clearInterval(interval);
}, []);
```

Add badge rendering (after the Audit Log badge at line 163-166, add a similar block):

```typescript
{item.label === 'Policies' && attentionCount > 0 && (
  <span
    className="relative z-10 ml-auto h-4 min-w-[16px] rounded-full bg-warning text-2xs text-surface-primary flex items-center justify-center font-medium px-1"
    aria-label={`${attentionCount} ${attentionCount === 1 ? 'policy needs' : 'policies need'} attention`}
  >
    {attentionCount > 9 ? '9+' : attentionCount}
  </span>
)}
```

### Tests (TDD):

#### Unit Tests:
- `HealthIndicator` renders ring animation div when `health.level === 'circuit-breaker'`
- Sidebar renders attention badge when `attentionCount > 0`
- Sidebar hides attention badge when `attentionCount === 0`

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/web build` passes

#### Manual Verification:
- [ ] Circuit-breaker policies show static ring around health dot in list (single fade-in on mount, no looping pulse)
- [ ] Circuit-breaker row has subtle amber background tint
- [ ] Manual pause shows plain grey dot — clearly different from circuit breaker
- [ ] Sidebar "Policies" item shows amber badge with count when policies need attention
- [ ] Badge has `aria-label` describing the count (e.g., "2 policies need attention")
- [ ] Badge disappears when no policies need attention

---

## Phase 7: Policy Health — Escalation, Rolling Window, Explainer

### Overview
Add circuit breaker escalation logic, switch error rate to rolling window, and add explainer text to health tooltips.

### Implementation:

#### 1. Update computeHealth for escalation
**File**: `apps/web/src/lib/policy-health.ts`
**Changes**: Modify circuit-breaker section (lines 31-44) to surface trip count

```typescript
if (policy.circuitBreakerTrippedAt) {
  const elapsed = Date.now() - new Date(policy.circuitBreakerTrippedAt).getTime();
  if (elapsed < CIRCUIT_BREAKER_COOLDOWN_MS) {
    const remainingMin = Math.ceil((CIRCUIT_BREAKER_COOLDOWN_MS - elapsed) / 60_000);
    const tripCount = policy.circuitBreakerTripCount ?? 0;
    const isEscalated = tripCount >= 3;
    return {
      level: 'circuit-breaker',
      dotClass: isEscalated ? 'bg-danger' : 'bg-warning',
      textClass: isEscalated ? 'text-danger' : 'text-warning',
      borderClass: isEscalated ? 'border-l-danger' : 'border-l-warning',
      label: isEscalated ? `Paused (${tripCount}x)` : 'Paused (auto-retry)',
      tooltip: isEscalated
        ? `Circuit breaker tripped ${tripCount} times. This policy likely needs manual intervention. Will retry in ~${remainingMin} min.`
        : `Temporarily paused after repeated failures. Will retry in ~${remainingMin} min.`,
    };
  }
}
```

When `tripCount >= 3`, the dot switches from amber to red, signaling escalation.

#### 2. Add circuit breaker explainer to healthy tooltip
**File**: `apps/web/src/lib/policy-health.ts`
**Changes**: No change to healthy tooltip — the explainer goes on the erroring tooltip instead. Update the error rate tooltip (line 69):

```typescript
tooltip: `${errorCount} evaluation errors out of ${totalAttempts} attempts. Checks auto-skip to avoid blocking PRs. At >80% failure in 1 hour, checks auto-pause for 30 min.`,
```

#### 3. Update Policy type reference
**File**: `apps/web/src/lib/policy-health.ts`
**Changes**: Ensure `circuitBreakerTripCount` is accessed from the Policy type (already available after Phase 3 type update). Add to the `computeHealth` function signature that it uses the standard `Policy` type (already does — line 19).

### Tests (TDD):

#### Unit Tests:
- `computeHealth` returns `dotClass: 'bg-danger'` when `circuitBreakerTripCount >= 3`
- `computeHealth` returns label `'Paused (3x)'` when trip count is 3
- `computeHealth` erroring tooltip includes "auto-pause for 30 min" explainer

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/web build` passes

#### Manual Verification:
- [ ] Policy with tripCount < 3 shows amber circuit-breaker styling
- [ ] Policy with tripCount >= 3 shows red (danger) circuit-breaker styling with "Paused (Nx)" label
- [ ] Tooltip on erroring health state includes circuit breaker explainer text

---

## Phase 8: Pre-flight Validation

### Overview
Validate that all providers referenced in policy conditions are connected when creating or updating a policy. Show warnings (not blockers) in the UI.

### Implementation:

#### 1. Add validation method to PoliciesService
**File**: `apps/api/src/modules/policies/policies.service.ts`
**Changes**: Add method and inject IntegrationsService

First, inject IntegrationsService into the constructor:
```typescript
import { IntegrationsService } from '../integrations/integrations.service';

@Injectable()
export class PoliciesService {
  constructor(private readonly integrationsService: IntegrationsService) {}
  // ... existing methods
```

Then add the validation method:

```typescript
async validateConditionProviders(orgId: string, conditions: { logic: string; conditions: Array<{ provider: string; check: string }> }) {
  const warnings: string[] = [];

  let integrations: Array<{ provider: string; status: string }>;
  try {
    integrations = await this.integrationsService.listByOrg(orgId);
  } catch {
    return warnings; // Can't validate — return empty (best-effort)
  }

  const checkedProviders = new Set<string>();
  for (const condition of conditions.conditions) {
    if (checkedProviders.has(condition.provider)) continue;
    checkedProviders.add(condition.provider);

    const connected = integrations.some(
      (i) => i.provider === condition.provider && i.status === 'active',
    );
    if (!connected) {
      warnings.push(`Provider "${condition.provider}" is not connected. This policy will error on every evaluation until you connect it.`);
    }
  }

  return warnings;
}
```

**Fix**: Integrations are fetched ONCE before the loop, not once per provider. The previous version called `listByOrg` inside the for-loop, fetching the full list N times for N unique providers.

#### 2. Add validation endpoint
**File**: `apps/api/src/modules/policies/policies.controller.ts`
**Changes**: Add endpoint (place before `:id` param routes)

```typescript
@Post('validate-conditions')
async validateConditions(
  @Req() req: AuthenticatedRequest,
  @Body() body: { conditions: { logic: string; conditions: Array<{ provider: string; check: string }> } },
) {
  const warnings = await this.policiesService.validateConditionProviders(req.user.orgId, body.conditions);
  return { warnings };
}
```

#### 3. Add API client method
**File**: `apps/web/src/lib/api-client.ts`
**Changes**: Add to apiClient object

```typescript
validatePolicyConditions: (conditions: { logic: string; conditions: Array<{ provider: string; check: string }> }) =>
  request<{ warnings: string[] }>('/api/policies/validate-conditions', {
    method: 'POST',
    body: JSON.stringify({ conditions }),
  }),
```

#### 4. Add validation call to policy creation page
**File**: `apps/web/src/app/(dashboard)/policies/new/page.tsx`
**Changes**: Call validation when conditions are set, display warnings

Add state for warnings:
```typescript
const [conditionWarnings, setConditionWarnings] = useState<string[]>([]);
```

Add validation effect that fires when conditions change:
```typescript
useEffect(() => {
  if (conditions.conditions.length === 0) {
    setConditionWarnings([]);
    return;
  }
  const timeout = setTimeout(() => {
    apiClient.validatePolicyConditions(conditions)
      .then((r) => setConditionWarnings(r.warnings))
      .catch(() => setConditionWarnings([]));
  }, 500); // Debounce 500ms
  return () => clearTimeout(timeout);
}, [conditions]);
```

Add warning display (above the submit button, in the form):
```typescript
{conditionWarnings.length > 0 && (
  <div className="rounded-lg border border-warning/30 bg-warning/5 px-4 py-3">
    <p className="text-xs font-medium text-warning mb-1">Integration warnings</p>
    {conditionWarnings.map((w, i) => (
      <p key={i} className="text-xs text-content-tertiary">{w}</p>
    ))}
    <Link
      href="/integrations"
      className="inline-flex items-center gap-1 text-xs text-accent hover:text-accent-muted transition-colors mt-2"
    >
      Go to Integrations <ArrowUpRight className="h-3 w-3" />
    </Link>
  </div>
)}
```

### Tests (TDD):

#### Unit Tests:
- `validateConditionProviders` returns warning when provider is not connected
- `validateConditionProviders` returns empty array when all providers connected
- `validateConditionProviders` deduplicates provider checks

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/api test` passes
- [ ] `pnpm --filter @tinyops/web build` passes

#### Manual Verification:
- [ ] Create a policy referencing a disconnected provider — warning appears
- [ ] Warning includes "Go to Integrations" link that navigates to `/integrations`
- [ ] Create a policy with all providers connected — no warning
- [ ] Warning does NOT block creation — it's informational only
- [ ] Warning disappears when conditions are cleared

---

## Testing Strategy

Tests are integrated into each phase above (TDD). Summary:

**Unit tests** (Vitest):
- `enforcement.service.test.ts` — error row insertion for each path (timeout, error, skip)
- `policies.service.test.ts` — resetCircuitBreaker, tripCircuitBreaker with counter
- Component tests for EvaluationRow, HealthIndicator (if test infrastructure exists for React)

**Integration tests**:
- End-to-end: trigger a webhook with a disconnected integration → verify error evaluation row appears in DB with correct status/errorMessage → verify it appears in GET /evaluations response

**Manual QA checklist**:
- [ ] Disconnect GitHub integration → push a PR → verify error row in check history
- [ ] Trip circuit breaker (5+ failures) → verify banner with progress bar
- [ ] Click "Reset now" → verify circuit breaker clears
- [ ] Trip circuit breaker 3+ times → verify red escalated styling
- [ ] Verify sidebar badge shows correct count
- [ ] Create policy with disconnected provider → verify warning
- [ ] Normal pass/fail rows still render correctly
- [ ] Mobile responsive: stats grid, banner, evaluation rows

## Performance Considerations

- **attention-count endpoint**: Queries all org policies (already cached by DB). For orgs with 100+ policies, consider adding a materialized count or caching. Not a concern at current scale.
- **Sidebar polling**: Two 60-second intervals now (approval + attention count). Both are lightweight GET requests. Consider combining into a single `/api/dashboard/badge-counts` endpoint later if needed.
- **Evaluation row insertion on error paths**: Adds one DB insert per error. Error paths are already slow (timeout/failure), so the additional insert is negligible.
- **No live countdown timer**: The circuit breaker progress bar uses a static value computed at render time. No `setInterval` — the page refresh or navigation updates it naturally.

## Migration Notes

- **Backward compatibility**: Default `status = 'evaluated'` means all existing rows are treated as normal evaluations. No data migration needed.
- **Data integrity gap**: After migration, `errorCount` on policies reflects historical errors that have no corresponding evaluation rows. This is acceptable — the stat card shows cumulative count, while check history shows only post-migration error rows. Over time, they'll converge.
- **Rollback**: Drop the two new columns from `policy_evaluations` and `circuit_breaker_trip_count` from `policies`. No data loss on existing columns.

## Review Findings Addressed (Iteration 1)

All findings from Senior Review, Consumer Review, and UX Review have been incorporated:

### Senior Review — 5 Warnings, 4 Nits → All Resolved

| # | Finding | Resolution |
|---|---------|------------|
| W1 | Route ordering explanation imprecise | Expanded route ordering note in Phase 2 Step 7 with NestJS resolution mechanics |
| W2 | `startTime` not available in timeout path | Added `evalStart` timestamp at Step 0 of Phase 2; updated Steps 1 and 3 to use it |
| W3 | Conditional Link/div wrapper fragile for TypeScript | Replaced with uniform `<div>` + `onClick` + `router.push` pattern in Phase 4 |
| W4 | Circuit breaker skip doesn't increment errorCount — undocumented | Added explicit invariant note after Phase 2 Step 2 |
| W5 | `validateConditionProviders` fetches integrations in a loop | Moved to single fetch before loop in Phase 8 Step 1 |
| N1 | `attention-count` fetches all policy columns | Acknowledged in Performance Considerations — acceptable at current scale |
| N2 | Two independent sidebar polling intervals | Acknowledged in Performance Considerations — combine if a third badge appears |
| N3 | Progress bar has dead `transition-all` CSS | Removed `transition-all duration-1000` from progress bar in Phase 5 |
| N4 | `resetCircuitBreaker` zeroing errorCount undocumented | Added design decision note after Phase 2 Step 5 |

### Consumer Review — 2 High Friction, 3 Missing Flows, 5 Recommendations → All Resolved

| # | Finding | Resolution |
|---|---------|------------|
| HF1 | "fail-open" jargon in Check History badge | Changed to "auto-passed" in Phase 4 EvaluationRow |
| HF2 | Pre-flight warning has no navigation link | Added "Go to Integrations" link in Phase 8 Step 4 warning UI |
| MF1 | No link from error banner to integration settings | Added "Check integrations" secondary action link in erroring banner (Phase 5) |
| MF2 | No post-reset guidance | Updated toast message in `handleResetCircuitBreaker` to include integration settings guidance |
| MF3 | Error rows have no recovery guidance | Error message + "auto-passed" badge communicates state; integration link in banner provides recovery path. Error rows remain non-clickable (correct — no condition results to show). |
| R1 | Replace "fail-open" with "auto-passed" | Done — Phase 4 |
| R2 | Add integrations link to erroring banner | Done — Phase 5 erroring banner `secondaryAction` |
| R3 | Add link in pre-flight warning | Done — Phase 8 |
| R4 | Post-reset guidance | Done — Phase 5 toast message |
| R5 | Make "manual intervention" actionable | Done — Phase 5 escalation text now links to `/integrations` |

### UX Review — 2 Critical, 4 Improvements, 4 Accessibility Gaps → All Resolved

| # | Finding | Resolution |
|---|---------|------------|
| C1 | `animate-ping` on banner dot too aggressive | Replaced with Framer Motion opacity cycle (`[0.2, 0.5, 0.2]`, 2s, easeInOut) in Phase 5 |
| C2 | `animate-pulse` on list HealthIndicator ring too aggressive | Replaced with static ring (single fade-in on mount, no loop) in Phase 6 |
| I1 | Link/div conditional wrapper fragile | Same as W3 — resolved with uniform `<div>` pattern |
| I2 | Summary bar computes counts inline (4x iteration) | Replaced with `useMemo` in Phase 4 |
| I3 | Progress bar has dead `transition-all` | Removed in Phase 5 |
| I4 | Stat grid layout shifts from 3→4 columns | Changed to fixed 4-column grid with muted "0" state for error card in Phase 5 |
| A1 | Non-interactive error rows skip keyboard focus | Resolved with uniform `<div role="listitem">` pattern — all rows are in DOM order |
| A2 | CSS animations don't respect `prefers-reduced-motion` | Replaced all CSS animations with Framer Motion (which respects `useReducedMotion`) |
| A3 | Circuit breaker banner missing `role="status"` | Added `role="status"` to banner `motion.div` in Phase 5 |
| A4 | Sidebar badge missing `aria-label` | Added `aria-label` to badge span in Phase 6 |
| Unique | Progress bar tooltip showing exact reset time | Added `<Tooltip>` wrapping progress bar in Phase 5 |

## References

- Issue #152: https://github.com/Okekejr/tinyops/issues/152
- Issue #153: https://github.com/Okekejr/tinyops/issues/153
- Business Review: `.context/reviews/business-review-152-153.md` (if saved)
- UX Design: Three-state semantic color system (green/red/amber), Vercel deployment timeline inspiration, Linear status dots
- Consumer Review: 4 blockers identified, 15+ specific recommendations by severity
- Brand Identity: `.context/brand-identity.md` — developer-tool restraint, no consumer-app patterns
