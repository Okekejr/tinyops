## AI Context Summary

- **Purpose**: Implement policy health indicators in the dashboard and improve GitHub commit status messages for clarity and trust
- **Use When**: Implementing issues #149 (health indicators) and #154 (commit status messages)
- **Key Components**: StatusDot, enforcement.service.ts, condition.service.ts, policies.service.ts, policy list page, policy detail page
- **Critical Dependencies**: Existing policy stats fields (evaluationCount, passCount, failCount, lastEvaluatedAt, circuitBreakerTrippedAt), GitHub commit status API (140 char limit)
- **Common Patterns**: Badge component variants, motion.div banner pattern, border-accent health accents, Drizzle schema + migration workflow
- **Related Files**: .context/reviews-149-154.md, .context/brand-identity.md

# Policy Health Indicators & Commit Status Messages

**Issues:** #149, #154
**Branch:** `feature/policy-health-indicators-and-commit-status`
**Reviews:** Business, UX, Consumer, Senior, Validation reviews completed (see `.context/reviews-149-154.md`)

## Skills To Be Used

- **manage-tests**: Use in Phases 1 and 2 for unit testing enforcement service changes and health computation logic

## Overview

Two complementary improvements to how TinyOps communicates policy health:

1. **Commit status messages (#154)** — Rewrite the messages developers see on GitHub PRs from cryptic internal syntax ("Check failed: pr.lines_changed is 842, expected lt 500") to human-readable descriptions ("PR size is 842 (limit: 500)"). Also fix fail-open messages that erode trust ("passed by default" -> "skipped") and add missing `target_url` links.

2. **Policy health indicators (#149)** — Replace the misleading 2px StatusDot (shows green for never-evaluated policies) with a differentiated health system that distinguishes healthy, awaiting first check, erroring, circuit breaker active, and paused states. Add health banners, health-aware stats, and "needs attention" filter.

## Current State Analysis

### Key Discoveries

- **StatusDot logic** (`apps/web/src/app/(dashboard)/policies/page.tsx:36-44`): 2x2px (8px) dot, shows green when `evaluationCount === 0` (misleading), only distinguishes paused/danger/warning/success
- **formatDescription** (`apps/api/src/modules/policies/enforcement.service.ts:167-189`): Passes through raw condition messages like "Check failed: pr.lines_changed is 842, expected lt 500"
- **condition.service.ts:46-47**: Message format is `"Check failed: {check} is ${JSON.stringify(actualValue)}, expected {operator} {value}"` — uses internal operator names (`lt`, `gt`) and JSON.stringify for the actual value
- **Missing target_url**: `postTimeoutStatus` (line 278), `postCircuitBreakerStatus` (line 286), `postFailOpenStatus` (line 294) all omit `target_url`
- **Fail-open invisible to admins**: `postFailOpenStatus` doesn't call `updateStats()`, so errors don't show in dashboard stats
- **No errorCount field**: Schema has evaluationCount/passCount/failCount but no errorCount for fail-open events
- **No Tooltip component** exists in the codebase
- **Brand constraints**: No pulse/glow effects, Linear/Vercel restraint, static indicators only
- **GitHub API limit**: Commit status description max 140 characters (already enforced with `.slice(0, 140)`)
- **Import needed**: `enforcement.service.ts` line 4 imports `EnforcementLevel, ConditionEvalResult, PolicyConditionGroup` from `@tinyops/shared` — `ConditionConfig` is NOT imported yet and will be needed for `humanizeConditionFailure`
- **Circuit breaker lazy clear**: Backend only clears `circuitBreakerTrippedAt` when the next evaluation runs (`checkCircuitBreaker` on line 243). Frontend must check timestamp age, not just truthiness.

### ConditionEvalResult Structure

```typescript
interface ConditionEvalResult {
  condition: ConditionConfig;  // { provider, check, operator, value }
  passed: boolean;
  actualValue: unknown;
  message: string;             // "Check failed: pr.lines_changed is 842, expected lt 500"
}
```

### Available Operators (all 12 must be handled)

`gt | lt | eq | gte | lte | contains | not_contains | matches | none_match | any_match | is_empty | is_not_empty`

## What We're NOT Doing

- Configurable health thresholds (hardcoded is fine for now)
- Health notification system (email/Slack alerts on state change)
- Health dashboard (separate page)
- Trend indicators (improving/worsening arrows) — noted as future P3
- Circuit breaker trip count escalation messaging
- PR comments for fail-open scenarios (existing `warn` comment pattern is sufficient)

---

## Phase 1: Commit Status Messages (Backend)

### Overview
Rewrite all commit status descriptions to be human-readable and trustworthy. Add missing `target_url` links to fail-open statuses. Add `errorCount` tracking with reset on promote. Post `pending` state before evaluation. Extract `frontendUrl` to a class-level getter.

### Implementation

#### 1.1 Add `errorCount` to schema + shared types

**File**: `packages/db/src/schema/policies.ts`
**Changes**: Add `errorCount` column after `failCount`

```typescript
// After line 36 (failCount)
errorCount: integer('error_count').default(0).notNull(),
```

Note: Uses `.notNull()` to keep the type clean (`number` not `number | null`). Default 0 means existing rows are safe.

**File**: `packages/shared/src/types/policy.ts`
**Changes**: Add `errorCount` to Policy interface

```typescript
// After failCount (line 28)
errorCount: number;
```

**Migration**: Run `pnpm --filter @tinyops/db db:generate` to produce SQL, then apply with `DATABASE_URL=... pnpm --filter @tinyops/db db:migrate`.

#### 1.2 Add `ConditionConfig` import and `humanizeConditionFailure` to enforcement service

**File**: `apps/api/src/modules/policies/enforcement.service.ts`
**Changes**:

First, update the import on line 4 to add `ConditionConfig`:

```typescript
import type { EnforcementLevel, ConditionEvalResult, PolicyConditionGroup, ConditionConfig } from '@tinyops/shared';
```

Then add a class-level getter for `frontendUrl` (avoids 4 duplicate declarations):

```typescript
private get frontendUrl(): string {
  return process.env.FRONTEND_URL ?? 'http://localhost:3000';
}
```

Then add three new private methods after `formatDescription`:

```typescript
private humanizeCheckName(check: string): string {
  const names: Record<string, string> = {
    'pr.lines_changed': 'PR size',
    'pr.files': 'Files changed',
    'pr.age': 'PR age (days)',
    'pr.labels': 'Labels',
    'pr.review_status': 'Review status',
    'pr.reviewers': 'Reviewers',
    'pr.title': 'PR title',
    'pr.body': 'PR description',
    'repo.open_prs': 'Open PRs',
    'repo.open_issues': 'Open issues',
    'billing.mtd': 'Monthly spend',
    'billing.projected': 'Projected spend',
  };
  return names[check] ?? check.replace(/[._]/g, ' ');
}

private formatValue(value: unknown): string {
  if (value === null || value === undefined) return 'none';
  if (Array.isArray(value)) return value.length > 3 ? `${value.length} items` : value.join(', ');
  return String(value);
}

private humanizeConditionFailure(condition: ConditionConfig, actualValue: unknown): string {
  const checkName = this.humanizeCheckName(condition.check);
  const actual = this.formatValue(actualValue);
  const expected = this.formatValue(condition.value);

  switch (condition.operator) {
    case 'gt':
      return `${checkName} is ${actual} (must be > ${expected})`;
    case 'lt':
      return `${checkName} is ${actual} (limit: ${expected})`;
    case 'gte':
      return `${checkName} is ${actual} (must be >= ${expected})`;
    case 'lte':
      return `${checkName} is ${actual} (max: ${expected})`;
    case 'eq':
      return `${checkName} is ${actual} (expected: ${expected})`;
    case 'contains':
      return `${checkName} missing "${expected}"`;
    case 'not_contains':
      return `${checkName} contains "${expected}"`;
    case 'matches':
      return `${checkName} doesn't match pattern "${expected}"`;
    case 'any_match':
      return `No match for "${expected}" in ${checkName}`;
    case 'none_match':
      return `${checkName} matches "${expected}" (not allowed)`;
    case 'is_empty':
      return `${checkName} is not empty`;
    case 'is_not_empty':
      return `${checkName} is empty`;
    default:
      return `${checkName}: condition not met`;
  }
}
```

Note: All 12 operators from the `Operator` type are now handled, including `matches` (glob pattern match).

#### 1.3 Rewrite `formatDescription`

**File**: `apps/api/src/modules/policies/enforcement.service.ts`
**Changes**: Replace the existing `formatDescription` method (lines 167-189)

```typescript
private formatDescription(
  slug: string,
  level: EnforcementLevel,
  passed: boolean,
  results: ConditionEvalResult[],
): string {
  if (passed) return 'All checks passing';

  const failedResult = results.find((r) => !r.passed);
  if (!failedResult) return 'Policy conditions not met';

  const humanMessage = this.humanizeConditionFailure(
    failedResult.condition,
    failedResult.actualValue,
  );

  switch (level) {
    case 'advisory':
      return `Observing: ${humanMessage}`.slice(0, 140);
    case 'warn':
      return `Warning: ${humanMessage}`.slice(0, 140);
    case 'block':
      return humanMessage.slice(0, 140);
    default:
      return humanMessage.slice(0, 140);
  }
}
```

Note: Pass case keeps "All checks passing" (unchanged from current behavior). This avoids ambiguity with OR groups where short-circuit evaluation may only return 1 result despite multiple conditions existing.

#### 1.4 Rewrite fail-open status methods + add `target_url`

**File**: `apps/api/src/modules/policies/enforcement.service.ts`
**Changes**: Replace `postTimeoutStatus`, `postCircuitBreakerStatus`, `postFailOpenStatus`. Update signatures to accept `policyId` for specific `target_url`.

```typescript
private async postTimeoutStatus(orgId: string, repo: string, sha: string, slug: string, policyId: string) {
  await this.postCommitStatus(orgId, repo, sha, {
    state: 'success',
    context: `TinyOps/${slug}`,
    description: 'Timed out — skipped to keep your PR unblocked',
    target_url: `${this.frontendUrl}/policies/${policyId}`,
  });
}

private async postCircuitBreakerStatus(orgId: string, repo: string, sha: string, slug: string, policyId: string) {
  await this.postCommitStatus(orgId, repo, sha, {
    state: 'success',
    context: `TinyOps/${slug}`,
    description: 'Temporarily paused — will retry automatically in 30 min',
    target_url: `${this.frontendUrl}/policies/${policyId}`,
  });
}

private async postFailOpenStatus(orgId: string, repo: string, sha: string, slug: string, policyId: string) {
  await this.postCommitStatus(orgId, repo, sha, {
    state: 'success',
    context: `TinyOps/${slug}`,
    description: 'Skipped — passed to keep your PR unblocked',
    target_url: `${this.frontendUrl}/policies/${policyId}`,
  });
}
```

Character counts: "Timed out — skipped to keep your PR unblocked" = 47, "Temporarily paused — will retry automatically in 30 min" = 55, "Skipped — passed to keep your PR unblocked" = 43. All well under 140.

Update callers in `evaluatePoliciesForPR` to pass `policy.id`:
- `this.postTimeoutStatus(orgId, repo, sha, policy.slug, policy.id)`
- `this.postCircuitBreakerStatus(orgId, repo, sha, policy.slug, policy.id)`
- `this.postFailOpenStatus(orgId, repo, sha, policy.slug, policy.id)`

Also update the existing `target_url` for successful evaluations (~line 112) to use the getter:

```typescript
const targetUrl = evaluation
  ? `${this.frontendUrl}/violations/${evaluation.id}?policy=${encodeURIComponent(policy.name)}&passed=${evaluation.passed}`
  : undefined;
```

#### 1.5 Track fail-open events with `errorCount` + reset on promote

**File**: `apps/api/src/modules/policies/policies.service.ts`
**Changes**: Add `incrementErrorCount` method after `updateStats`:

```typescript
async incrementErrorCount(id: string) {
  const db = getDb();
  await db
    .update(policies)
    .set({
      errorCount: sql`${policies.errorCount} + 1`,
    })
    .where(eq(policies.id, id));
}
```

Also update both the `promote()` method AND the `update()` method to reset `errorCount` wherever they already reset `evaluationCount`, `passCount`, `failCount` to 0:

```typescript
// In promote() (~line 185) — add errorCount: 0 alongside the existing resets
evaluationCount: 0,
passCount: 0,
failCount: 0,
errorCount: 0,  // <-- add this
```

```typescript
// In update() (~line 128, inside the resetAdvisory block) — same addition
evaluationCount: 0,
passCount: 0,
failCount: 0,
errorCount: 0,  // <-- add this
```

Both methods reset stats when enforcement level changes. Without resetting `errorCount` in `update()`, a policy that had 5 errors and then gets its enforcement level changed would show `errorCount: 5` with `evaluationCount: 0`, producing a rate of `5 / (0 + 5) = 100%` — immediately triggering the "erroring" state for no valid reason.

**File**: `apps/api/src/modules/policies/enforcement.service.ts`
**Changes**: Call `incrementErrorCount` in fail-open paths:

In the timeout check (~line 71):
```typescript
if (Date.now() > deadline) {
  await this.policiesService.incrementErrorCount(policy.id);
  return this.postTimeoutStatus(orgId, repo, sha, policy.slug, policy.id);
}
```

In the catch block (~line 143) — note the 5th argument changes from `String(err)` to `policy.id` (the old `error` parameter was unused in the method body and is now replaced by `policyId`):
```typescript
} catch (err) {
  this.logger.error(`Fail-open for policy ${policy.slug}: ${err}`);
  await this.policiesService.incrementErrorCount(policy.id);
  await this.postFailOpenStatus(orgId, repo, sha, policy.slug, policy.id);
}
```

(Circuit breaker doesn't increment errorCount — it's already tracked via `circuitBreakerTrippedAt`.)

#### 1.6 Post `pending` state before evaluation

**File**: `apps/api/src/modules/policies/enforcement.service.ts`
**Changes**: Add pending status post at the start of each policy evaluation, inside the `evaluationPromises` map (~line 69), before the timeout check:

```typescript
await this.postCommitStatus(orgId, repo, sha, {
  state: 'pending',
  context: `TinyOps/${policy.slug}`,
  description: 'Evaluating...',
  target_url: `${this.frontendUrl}/policies/${policy.id}`,
});
```

Note on orphaned pending statuses: If the evaluation crashes after posting `pending` but before posting a final status, GitHub will show a permanent "Evaluating..." state. This is a known limitation of the GitHub Status API — there is no timeout/cleanup mechanism. In practice, this is rare because `Promise.allSettled` catches errors and the catch block always posts a final status. The only scenario is a process crash, which would leave all in-flight statuses orphaned regardless of this change.

### Tests (write alongside implementation -- TDD)

> Use the `manage-tests` skill (planning mode) to generate detailed specs for this phase.

#### Unit Tests

- **humanizeConditionFailure**: Test all 12 operators (including `matches`) produce correct human-readable output. Test with various check names (mapped and unmapped). Test with null/undefined/array values.
- **formatDescription**: Test pass case returns "All checks passing". Test fail case for each enforcement level (advisory/warn/block). Test 140-char truncation with ellipsis. Test with missing failedResult.
- **humanizeCheckName**: Test all mapped names. Test unmapped names use dot/underscore replacement.
- **formatValue**: Test null, undefined, string, number, small array, large array.
- **incrementErrorCount**: Verify atomic increment.

#### Integration Tests

- **postTimeoutStatus**: Verify description text, `target_url` points to `/policies/${policyId}`, state is 'success'.
- **postCircuitBreakerStatus**: Verify description text, `target_url` points to `/policies/${policyId}`.
- **postFailOpenStatus**: Verify description text, `target_url` presence, errorCount incremented.
- **pending state**: Verify pending status posted before evaluation begins.
- **promote resets errorCount**: Verify errorCount goes to 0 alongside other stats.

### Success Criteria

#### Automated Verification
- [ ] `pnpm --filter @tinyops/db db:generate` produces clean migration for `errorCount`
- [ ] All existing tests pass after changes
- [ ] New unit tests for all 12 operators in humanize methods pass
- [ ] TypeScript compilation succeeds (`pnpm tsc --noEmit`) — including `ConditionConfig` import

#### Manual Verification
- [ ] Create a PR that violates a policy with `pr.lines_changed lt 500` — GitHub shows "PR size is 842 (limit: 500)" not "Check failed: pr.lines_changed is 842, expected lt 500"
- [ ] Force a timeout — GitHub shows "Timed out — skipped to keep your PR unblocked" with a clickable Details link to `/policies/{id}`
- [ ] Success case shows "All checks passing"
- [ ] All commit status descriptions are under 140 characters
- [ ] After promoting a policy, errorCount resets to 0

---

## Phase 2: Policy Health Indicators (Frontend)

### Overview
Replace the 2px StatusDot with a differentiated health indicator system using 10px dots + text labels. Add left-border accents on list rows (with transparent border on healthy rows to prevent layout shift). Merge health summary into stats grid. Add "needs attention" filter with count badge and empty state. Add health banner on detail page with actionable links. Memoize health computations.

### Implementation

#### 2.1 Create shared `computeHealth` utility

**File**: `apps/web/src/lib/policy-health.ts` (new file)
**Changes**: Extract health computation into a shared utility used by both list and detail pages

```typescript
import type { Policy } from '@tinyops/shared';

export type HealthLevel = 'healthy' | 'awaiting' | 'erroring' | 'circuit-breaker' | 'paused';

export interface HealthState {
  level: HealthLevel;
  dotClass: string;
  textClass: string;
  borderClass: string;
  label: string;
  tooltip: string;
}

const STALE_THRESHOLD_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
const CIRCUIT_BREAKER_COOLDOWN_MS = 30 * 60 * 1000; // 30 min — must match backend constant
const MIN_EVALS_FOR_FAIL_RATE = 5;
const ERROR_RATE_THRESHOLD = 0.05; // 5% error rate triggers "erroring" state

export function computeHealth(policy: Policy): HealthState {
  if (!policy.isActive) {
    return {
      level: 'paused',
      dotClass: 'bg-content-tertiary',
      textClass: 'text-content-tertiary',
      borderClass: 'border-l-transparent',
      label: 'Paused',
      tooltip: 'Policy is paused — not running on new PRs',
    };
  }

  // Check circuit breaker with time validation — backend clears lazily,
  // so a stale timestamp (>30min) should be treated as cleared on the frontend.
  if (policy.circuitBreakerTrippedAt) {
    const elapsed = Date.now() - new Date(policy.circuitBreakerTrippedAt).getTime();
    if (elapsed < CIRCUIT_BREAKER_COOLDOWN_MS) {
      const remainingMin = Math.ceil((CIRCUIT_BREAKER_COOLDOWN_MS - elapsed) / 60_000);
      return {
        level: 'circuit-breaker',
        dotClass: 'bg-warning',
        textClass: 'text-warning',
        borderClass: 'border-l-warning',
        label: 'Paused (auto-retry)',
        tooltip: `Temporarily paused after repeated failures. Will retry in ~${remainingMin} min.`,
      };
    }
  }

  if (policy.evaluationCount === 0) {
    return {
      level: 'awaiting',
      dotClass: 'bg-content-tertiary',
      textClass: 'text-content-tertiary',
      borderClass: 'border-l-transparent',
      label: 'Awaiting first check',
      tooltip: 'This policy will run the next time a PR is pushed to a connected repo.',
    };
  }

  // Error rate check — uses rate, not absolute count, to avoid permanent "erroring"
  // state after a single historical error. Resets on promote/update.
  // Invariant: evaluationCount and errorCount are disjoint — evaluationCount only
  // increments via updateStats (successful evaluations), errorCount only increments
  // via incrementErrorCount (fail-open events that skip updateStats).
  const errorCount = policy.errorCount ?? 0;
  const totalAttempts = policy.evaluationCount + errorCount;
  if (errorCount > 0 && totalAttempts >= MIN_EVALS_FOR_FAIL_RATE && errorCount / totalAttempts > ERROR_RATE_THRESHOLD) {
    return {
      level: 'erroring',
      dotClass: 'bg-warning',
      textClass: 'text-warning',
      borderClass: 'border-l-warning',
      label: 'Check errors',
      tooltip: `${errorCount} evaluation errors out of ${totalAttempts} attempts — checks skipped to avoid blocking PRs.`,
    };
  }

  const failRate = policy.failCount / policy.evaluationCount;

  // Only trigger fail-rate warnings after minimum evaluations to avoid premature noise
  if (policy.evaluationCount >= MIN_EVALS_FOR_FAIL_RATE) {
    if (policy.enforcementLevel === 'block' && failRate > 0.3) {
      return {
        level: 'erroring',
        dotClass: 'bg-danger',
        textClass: 'text-danger',
        borderClass: 'border-l-danger',
        label: `${Math.round(failRate * 100)}% failing`,
        tooltip: `${policy.failCount} of ${policy.evaluationCount} checks failed. This policy is actively blocking PRs.`,
      };
    }

    if (failRate > 0.2) {
      return {
        level: 'erroring',
        dotClass: 'bg-warning',
        textClass: 'text-warning',
        borderClass: 'border-l-warning',
        label: `${Math.round(failRate * 100)}% failing`,
        tooltip: `${policy.failCount} of ${policy.evaluationCount} checks failed.`,
      };
    }
  }

  const isStale = policy.lastEvaluatedAt &&
    Date.now() - new Date(policy.lastEvaluatedAt).getTime() > STALE_THRESHOLD_MS;

  if (isStale) {
    return {
      level: 'awaiting',
      dotClass: 'bg-content-tertiary',
      textClass: 'text-content-tertiary',
      borderClass: 'border-l-transparent',
      label: 'Stale',
      tooltip: 'No evaluations in the last 7 days.',
    };
  }

  const passRate = Math.round((policy.passCount / policy.evaluationCount) * 100);
  return {
    level: 'healthy',
    dotClass: 'bg-success',
    textClass: 'text-success',
    borderClass: 'border-l-transparent',
    label: 'Healthy',
    tooltip: `${passRate}% pass rate (${policy.evaluationCount} checks)`,
  };
}

export function needsAttention(health: HealthState): boolean {
  return health.level === 'erroring' || health.level === 'circuit-breaker';
}
```

Key design decisions:
- **Error rate, not absolute count**: `errorCount / totalAttempts > 0.05` prevents a single historical error from permanently marking a policy as "erroring". A policy with 1 error and 100 evals (1%) shows healthy.
- **Minimum eval threshold**: Fail-rate checks require >= 5 evaluations to avoid premature warnings (e.g., 1 of 3 = 33%).
- **Circuit breaker time check**: Frontend validates timestamp age (< 30 min) to handle the backend's lazy-clear behavior. Also shows remaining time in tooltip.
- **All borderClass values use `border-l-*`**: Healthy/paused/awaiting use `border-l-transparent` to prevent layout shift (all rows have the same 3px left border width).
- **Healthy label is "Healthy"**: Always populated — UI controls visibility.

#### 2.2 Create Tooltip component (accessible from the start)

**File**: `apps/web/src/components/ui/tooltip.tsx` (new file)
**Changes**: CSS-only tooltip with keyboard + hover + focus support and `aria-describedby`

```tsx
'use client';

import { useId } from 'react';
import { cn } from '@/lib/utils';

interface TooltipProps {
  content: string;
  children: React.ReactNode;
  className?: string;
}

export function Tooltip({ content, children, className }: TooltipProps) {
  const id = useId();

  return (
    <span className={cn('relative group/tooltip inline-flex', className)} tabIndex={0}>
      <span aria-describedby={id}>{children}</span>
      <span
        id={id}
        role="tooltip"
        className="pointer-events-none absolute left-1/2 -translate-x-1/2 top-full mt-2
          rounded-lg bg-surface-elevated border border-edge px-2.5 py-1.5 text-2xs text-content-secondary
          opacity-0 group-hover/tooltip:opacity-100 group-focus-within/tooltip:opacity-100 transition-opacity duration-150
          max-w-[220px] whitespace-normal z-50 shadow-lg"
      >
        {content}
      </span>
    </span>
  );
}
```

Key design decisions:
- **`useId()` for unique IDs**: Prevents duplicate `aria-describedby` collisions when multiple tooltips exist with similar content.
- **`tabIndex={0}`**: Makes the tooltip trigger keyboard-focusable so Tab navigation reveals tooltip content.
- **`group-focus-within/tooltip:opacity-100`**: Tooltip shows on both hover AND keyboard focus.
- **`top-full mt-2`**: Positions below the trigger (not above) to avoid clipping at the top of the viewport for first list items.
- **`max-w-[220px] whitespace-normal`**: Long tooltip text (like circuit breaker messages, ~80 chars) wraps instead of overflowing.
- **`aria-describedby`**: Built into the initial component, not deferred to Phase 3.

#### 2.3 Replace StatusDot with HealthIndicator on policy list page

**File**: `apps/web/src/app/(dashboard)/policies/page.tsx`
**Changes**: Replace `StatusDot` component (lines 36-44) with `HealthIndicator`. Add memoized health map.

Add imports:
```tsx
import { useMemo } from 'react';
import { computeHealth, needsAttention, type HealthState } from '@/lib/policy-health';
import { Tooltip } from '@/components/ui/tooltip';
```

Add memoized health map after `filtered` computation:
```tsx
const healthMap = useMemo(
  () => new Map(policies.map((p) => [p.id, computeHealth(p)])),
  [policies],
);
```

Replace `StatusDot` with `HealthIndicator`:

```tsx
function HealthIndicator({ health }: { health: HealthState }) {
  return (
    <Tooltip content={health.tooltip}>
      <div className="flex items-center gap-1.5">
        <div
          className={cn('h-2.5 w-2.5 rounded-full shrink-0', health.dotClass)}
          aria-label={health.label}
        />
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

Replace `<StatusDot policy={policy} />` with `<HealthIndicator health={healthMap.get(policy.id)!} />` in the list row (line 201).

Delete the old `StatusDot` function (lines 36-44).

Note: `HealthIndicator` takes pre-computed `HealthState` from the memoized map. Healthy policies show the 10px dot only (label hidden). Non-healthy policies show dot + text label. All states have populated `label` and `aria-label` for screen reader accessibility.

#### 2.4 Add left-border health accent on list rows (no layout shift)

**File**: `apps/web/src/app/(dashboard)/policies/page.tsx`
**Changes**: Modify the list row className (~line 198) to include health-based left border

All rows get `border-l-[3px]` — healthy/paused/awaiting use `border-l-transparent` to prevent layout shift when scrolling between health states.

```tsx
{filtered.map((policy, index) => {
  const health = healthMap.get(policy.id)!;
  return (
    <motion.div
      key={policy.id}
      role="listitem"
      layout
      initial={{ opacity: 0, y: 4 }}
      animate={{ opacity: 1, y: 0, transition: { delay: index * 0.03, duration: 0.2 } }}
      exit={{ opacity: 0, scale: 0.98 }}
      className={cn(
        'group grid grid-cols-[1fr_80px_80px_100px_40px] items-center gap-3 rounded-xl border border-l-[3px] px-4 py-3 hover:bg-surface-secondary/50 transition-colors',
        health.borderClass,
        health.level === 'paused' && 'opacity-60',
        'border-edge',
      )}
    >
```

Note: Every row has `border-l-[3px]`. The `health.borderClass` value is either `border-l-warning`, `border-l-danger`, or `border-l-transparent` — all produce the same 3px left border width, preventing visual jumps when scrolling.

#### 2.5 Update ComplianceBar for zero-evaluation case

**File**: `apps/web/src/app/(dashboard)/policies/page.tsx`
**Changes**: Update `ComplianceBar` component (lines 20-34) to show "Awaiting" instead of "No data"

```tsx
function ComplianceBar({ pass, total }: { pass: number; total: number }) {
  if (total === 0) return <span className="text-2xs text-content-tertiary">Awaiting</span>;
  // ... rest unchanged
}
```

#### 2.6 Replace stats grid with health-aware stats (merge summary into grid)

**File**: `apps/web/src/app/(dashboard)/policies/page.tsx`
**Changes**: Replace the separate health summary row + old stats grid with a single health-aware stats grid. This eliminates the visual clutter of 3 stacked horizontal bands (stats → summary → filters).

Replace the stats computation:
```typescript
const attentionCount = policies.filter((p) => needsAttention(healthMap.get(p.id)!)).length;

const stats = {
  total: policies.length,
  active: policies.filter((p) => p.isActive).length,
  attention: attentionCount,
  repos: new Set(policies.flatMap((p) => p.repos.length > 0 ? p.repos : ['all'])).size,
};
```

Render with conditional styling for the "Attention" card:
```tsx
{!loading && policies.length > 0 && (
  <div className="grid grid-cols-4 gap-3 mb-6">
    {[
      { label: 'Total', value: stats.total },
      { label: 'Active', value: stats.active },
      { label: 'Attention', value: stats.attention, highlight: stats.attention > 0 },
      { label: 'Repos', value: stats.repos },
    ].map((s) => (
      <div key={s.label} className="rounded-xl border border-edge bg-surface-secondary/30 p-4">
        <p className="text-2xs text-content-tertiary uppercase tracking-wide">{s.label}</p>
        <p className={cn(
          'text-xl font-semibold mt-1',
          s.highlight ? 'text-warning' : 'text-content-primary',
        )}>
          {s.value}
        </p>
      </div>
    ))}
  </div>
)}
```

Note: No separate summary row. The "Attention" stat card replaces both the old "Warnings" card and the proposed summary row, keeping information density high without stacking 3 horizontal bands.

#### 2.7 Add "Needs attention" filter with count badge and empty state

**File**: `apps/web/src/app/(dashboard)/policies/page.tsx`
**Changes**: Extend `FilterType`, add filter with count, and add empty state

```typescript
type FilterType = 'all' | 'attention' | 'pr' | 'active' | 'advisory';
```

Add to the filter buttons array (with count badge):
```tsx
{ key: 'attention', label: `Needs attention${attentionCount > 0 ? ` (${attentionCount})` : ''}` },
```

Update the `filtered` computation:
```typescript
const filtered = policies.filter((p) => {
  if (filter === 'attention') return needsAttention(healthMap.get(p.id)!);
  if (filter === 'pr') return p.type === 'pr';
  if (filter === 'active') return p.isActive;
  if (filter === 'advisory') return p.enforcementLevel === 'advisory';
  return true;
});
```

Add empty state for the attention filter (after the existing empty state block for `policies.length === 0`):
```tsx
{!loading && filtered.length === 0 && filter === 'attention' && (
  <div className="text-center py-12">
    <p className="text-sm text-content-secondary">All clear</p>
    <p className="text-xs text-content-tertiary mt-1">No policies need attention right now.</p>
  </div>
)}
```

#### 2.8 Add health banner on policy detail page (actionable, no jargon)

**File**: `apps/web/src/app/(dashboard)/policies/[id]/page.tsx`
**Changes**: Add health banner between the stats grid and the promote banner. Import and use `computeHealth`. Banner includes actionable links and suppresses promote banner when health needs attention.

```tsx
import { useMemo } from 'react';
import { computeHealth, needsAttention } from '@/lib/policy-health';
```

Add a memoized health computation near the top of the component (after `policy` state is available):
```tsx
const health = useMemo(() => policy ? computeHealth(policy) : null, [policy]);
```

Add after the stats grid `</div>` (~line 215), before the `readyToPromote` banner:

```tsx
{health && (() => {
  if (health.level === 'healthy' || health.level === 'paused') return null;

  const bannerConfig = {
    'awaiting': {
      border: 'border-content-tertiary/30',
      bg: 'bg-surface-secondary/50',
      title: 'Awaiting first check',
      description: 'This policy will run the next time a PR is pushed to a connected repo.',
      action: null,
    },
    'erroring': {
      border: 'border-warning/30',
      bg: 'bg-warning/5',
      title: 'Check errors detected',
      description: `${policy.errorCount ?? 0} evaluation errors — checks were skipped to avoid blocking PRs.`,
      action: { label: 'View check history', tab: 'evaluations' },
    },
    'circuit-breaker': {
      border: 'border-warning/30',
      bg: 'bg-warning/5',
      title: 'Temporarily paused',
      description: 'Checks are paused after repeated failures. Will retry automatically.',
      action: { label: 'View check history', tab: 'evaluations' },
    },
  } as const;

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
        {config.action && (
          <button
            onClick={() => setActiveTab(config.action.tab)}
            className="text-xs text-accent hover:text-accent-muted transition-colors whitespace-nowrap ml-4"
          >
            {config.action.label}
          </button>
        )}
      </div>
    </motion.div>
  );
})()}
```

Suppress the "Ready to promote" banner when health needs attention (uses memoized `health`):
```tsx
{policy.readyToPromote && health && !needsAttention(health) && (
  // ... existing promote banner
)}
```

Key design decisions:
- **"Temporarily paused" not "Circuit breaker active"**: Avoids engineering jargon. Consumer review flagged that non-technical leads won't know what a circuit breaker is.
- **Actionable "View check history" button**: Switches to the evaluations tab. Consumer review flagged that the old banner text was informational-only with no way to investigate.
- **Suppress promote banner during health issues**: UX review flagged that health + promote banners could stack. A policy with errors shouldn't be promoted anyway.

#### 2.9 Update stats cards on policy detail page

**File**: `apps/web/src/app/(dashboard)/policies/[id]/page.tsx`
**Changes**: Add error count stat card when `errorCount > 0`. Label it "Check errors" (consistent with health indicator label).

```tsx
<div className={cn('grid gap-3 mb-6', (policy.errorCount ?? 0) > 0 ? 'grid-cols-4' : 'grid-cols-3')}>
  {/* existing 3 cards */}
  {(policy.errorCount ?? 0) > 0 && (
    <div className="rounded-xl border border-warning/20 bg-warning/5 p-4">
      <p className="text-2xs text-warning uppercase tracking-wide">Check errors</p>
      <p className="text-xl font-semibold text-warning mt-1">{policy.errorCount}</p>
    </div>
  )}
</div>
```

### Tests (write alongside implementation -- TDD)

> Use the `manage-tests` skill (planning mode) to generate detailed specs for this phase.

#### Unit Tests

- **computeHealth**: Test all states:
  - Paused: `isActive: false` → paused
  - Circuit breaker active: `circuitBreakerTrippedAt` < 30 min ago → circuit-breaker with remaining time
  - Circuit breaker stale: `circuitBreakerTrippedAt` > 30 min ago → treated as cleared (falls through)
  - Awaiting: `evaluationCount === 0` → awaiting
  - Erroring (error rate): `errorCount / totalAttempts > 0.05` with >= 5 total attempts → erroring
  - Erroring (error rate below threshold): 1 error in 100 evals → healthy (not erroring)
  - Erroring (high fail rate block): `failRate > 0.3` + block + >= 5 evals → danger
  - Erroring (high fail rate non-block): `failRate > 0.2` + >= 5 evals → warning
  - Premature fail rate: 1 of 3 evals failed → healthy (below min eval threshold)
  - Stale: `lastEvaluatedAt` > 7 days → stale
  - Healthy: normal pass rate → healthy with pass rate in tooltip
  - Verify all `borderClass` values use `border-l-*` format
- **needsAttention**: Test returns true for erroring and circuit-breaker, false for all others.
- **Tooltip component**: Render test — tooltip text present in DOM, correct ARIA role, `useId` produces unique IDs, `aria-describedby` links correctly, shows on focus.
- **HealthIndicator**: Healthy shows dot only (label hidden). Non-healthy shows dot + label.

#### Integration Tests

- **Policy list page**: Mock API response with policies in different health states. Verify HealthIndicator renders correct labels. Verify left-border classes applied (including transparent for healthy). Verify memoized healthMap used. Verify summary count in stats grid.
- **"Needs attention" filter**: Verify filtering shows only erroring/circuit-breaker policies. Verify count badge shows in filter button. Verify "All clear" empty state when no policies need attention.
- **Policy detail page**: Verify health banner renders for non-healthy policies with actionable button. Verify promote banner suppressed when health needs attention. Verify "Check errors" stat card shows when errorCount > 0.

### Success Criteria

#### Automated Verification
- [ ] TypeScript compilation succeeds
- [ ] All unit tests for computeHealth pass (including edge cases: stale circuit breaker, low eval count, error rate threshold)
- [ ] Linting passes

#### Manual Verification
- [ ] Policy list: healthy policy shows green 10px dot, no label text
- [ ] Policy list: never-evaluated policy shows gray dot with "Awaiting first check"
- [ ] Policy list: high fail-rate policy (>= 5 evals) shows warning/danger dot with "X% failing" label
- [ ] Policy list: low eval count policy (< 5 evals, 1 failure) shows healthy (no premature warning)
- [ ] Policy list: circuit breaker policy shows yellow dot with "Paused (auto-retry)" and remaining time in tooltip
- [ ] Policy list: paused policy shows gray dot at 60% opacity
- [ ] Policy list: left-border accent appears for warning/danger states, transparent for healthy (no layout shift)
- [ ] Policy list: stats grid shows "Attention" card with warning-colored count
- [ ] Policy list: "Needs attention (N)" filter works with count badge
- [ ] Policy list: "Needs attention" filter shows "All clear" when no policies need attention
- [ ] Policy detail: health banner appears for non-healthy policies with "View check history" button
- [ ] Policy detail: "View check history" button switches to evaluations tab
- [ ] Policy detail: promote banner suppressed when health needs attention
- [ ] Policy detail: "Check errors" stat card appears when errorCount > 0
- [ ] Tooltip appears on hover AND keyboard focus
- [ ] Tooltip wraps correctly for long text (circuit breaker message)
- [ ] ComplianceBar shows "Awaiting" instead of "No data" for 0-evaluation policies
- [ ] Colors are accessible — text labels accompany color dots for non-green states

---

## Phase 3: Polish & Edge Cases

### Overview
Handle truncation edge cases and verify commit status character limits across all operators.

### Implementation

#### 3.1 Add ellipsis for truncated commit status descriptions

**File**: `apps/api/src/modules/policies/enforcement.service.ts`
**Changes**: Update `formatDescription` truncation to add ellipsis when message is cut

```typescript
// Replace .slice(0, 140) with a helper that adds ellipsis
private truncateDescription(msg: string): string {
  if (msg.length <= 140) return msg;
  return msg.slice(0, 137) + '...';
}
```

Update all `.slice(0, 140)` calls in `formatDescription` to use `this.truncateDescription(msg)`.

#### 3.2 Verify all commit status descriptions fit 140 chars

Verify each message variant:
- `"All checks passing"` = 18 chars
- `"Observing: PR size is 842 (limit: 500)"` = 39 chars
- `"Warning: PR size is 842 (limit: 500)"` = 37 chars
- `"PR size is 842 (limit: 500)"` = 28 chars
- `"Timed out — skipped to keep your PR unblocked"` = 47 chars
- `"Temporarily paused — will retry automatically in 30 min"` = 55 chars
- `"Skipped — passed to keep your PR unblocked"` = 43 chars

All under 140. The humanized messages for long check names could exceed 140, but the `truncateDescription` helper handles truncation with ellipsis.

### Tests (write alongside implementation -- TDD)

#### Unit Tests

- **truncateDescription**: Verify messages <= 140 chars returned as-is. Verify messages > 140 chars truncated to 137 + "...".
- **Commit status char limit**: Parameterized test with all 12 operator types and long check names ensuring output <= 140 chars and truncated messages end with "...".

### Success Criteria

#### Automated Verification
- [ ] All tests pass
- [ ] TypeScript compilation succeeds
- [ ] Linting passes

#### Manual Verification
- [ ] No commit status description exceeds 140 characters in any test scenario
- [ ] Truncated messages end with "..." not mid-word

---

## Testing Strategy

Tests are TDD — written alongside or before implementation in each phase above.

**Phase 1 (Backend):**
- Unit tests for `humanizeConditionFailure` (all 12 operators), `formatDescription`, `humanizeCheckName`, `formatValue`, `truncateDescription`
- Integration tests for fail-open status methods (verify description, target_url, errorCount)
- Test `pending` state posting
- Test errorCount reset on promote

**Phase 2 (Frontend):**
- Unit tests for `computeHealth` covering all states including edge cases (stale circuit breaker, premature fail rate, error rate threshold)
- Unit tests for `needsAttention` helper
- Component tests for `HealthIndicator`, `Tooltip` (accessibility: focus, aria-describedby, useId uniqueness)
- Integration tests for list page rendering with various health states, filter behavior, empty state

**Phase 3 (Polish):**
- Character limit tests for all commit status message variants
- Truncation ellipsis tests

## Performance Considerations

- `computeHealth` is pure and cheap — memoized via `useMemo` into a `Map<string, HealthState>` once per policy list render, consumed by list rows, stats, and filters
- `errorCount` increment is a single atomic SQL update, same pattern as existing `updateStats`
- `pending` status post adds one additional GitHub API call per policy per evaluation — acceptable since evaluation already makes 1-2 API calls

## Migration Notes

- **Database migration**: Adding `error_count` column with `.default(0).notNull()`. Non-breaking — existing rows get 0.
- **Shared types**: Adding `errorCount: number` to `Policy` interface. Frontend uses `policy.errorCount ?? 0` for backward compat during rollout window.
- **No data backfill needed**: errorCount starts at 0 for all policies. Historical errors are not retroactively counted — this is forward-looking.
- **errorCount resets on promote**: Added to the same `promote()` method that already resets evaluationCount/passCount/failCount.

## Known Limitations

- **GitHub Status API green checkmark for fail-open**: All fail-open scenarios post `state: 'success'` which shows a green checkmark on GitHub. This is a known limitation of the GitHub Status API — there is no "skipped" or "neutral" state. The description text clarifies the actual situation. A future improvement could post a PR comment for fail-open scenarios (similar to the existing `warn` comment pattern) but this is out of scope.
- **Orphaned pending statuses**: If the evaluation process crashes after posting `pending` but before posting a final status, GitHub will show a permanent "Evaluating..." state. In practice, `Promise.allSettled` and the catch block handle all normal failure cases, so this only happens on hard process crashes.

## References

- Issues: #149 (health indicators), #154 (commit status messages)
- Reviews: `.context/reviews-149-154.md`
- Brand guidelines: `.context/brand-identity.md`
- Current enforcement: `apps/api/src/modules/policies/enforcement.service.ts`
- Current policy list: `apps/web/src/app/(dashboard)/policies/page.tsx`
- Current policy detail: `apps/web/src/app/(dashboard)/policies/[id]/page.tsx`
- Condition service: `apps/api/src/modules/engine/condition.service.ts`
- DB schema: `packages/db/src/schema/policies.ts`
- Shared types: `packages/shared/src/types/policy.ts`
