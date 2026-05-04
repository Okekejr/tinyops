## AI Context Summary

- **Purpose**: Close false-positive issue #262, harden dry-run simulation with tests, fix frontend inconsistencies, add enforcement-aware badges, surface data confidence, add promotion guardrails, and support merged-PR testing
- **Use When**: Implementing any changes to the dry-run/simulation pipeline or policy promotion flow
- **Key Components**: enforcement.service.ts, simulation-panel.tsx, policies/[id]/page.tsx, policies/new/page.tsx, shadow-gate-report.tsx, github.provider.ts, policies.service.ts, base.provider.ts (ProviderContext type)
- **Critical Dependencies**: @tinyops/shared DryRunResult type, GitHub API (pulls endpoint), Vitest test infrastructure, ProviderContext type in base.provider.ts
- **Common Patterns**: Vitest + DB chain mock, Framer Motion stagger animations, slide-over panel with a11y, enforcement-level-aware messaging
- **Related Files**: `.context/issue-262-reviews.md`, `docs/projects/policy-simulation-ux/implementation-plan.md`

# Dry-Run Trust Hardening — Issue #262

## Skills To Be Used

- **manage-tests**: Phases 1, 2, 5 — unit tests for enforcement logic, frontend integration, promotion guardrail

## Overview

Issue #262 reports that `wouldHaveBlocked` logic is inverted. Three independent reviews (business, UX, consumer) unanimously found the **current code is correct** — the issue is a false positive. The `!== 'block'` operator was an intentional fix documented in the policy-simulation-ux implementation log.

However, the reviews uncovered real trust, UX, and reliability gaps in the dry-run pipeline that this plan addresses comprehensively. This is not a bug fix — it's a trust hardening pass.

## Current State Analysis

### What's Correct
- `enforcement.service.ts:429`: `wouldHaveBlocked: !passed && policy.enforcementLevel !== 'block'` — semantics: "this PR would be blocked if you promoted this policy to Require"
- `simulation-panel.tsx:73-74`: Advisory messaging correctly says "If this were Require, X PRs would have been blocked"
- `shadow-gate-report.tsx:136-137`: Shows "Would warn" / "All clear" per deploy result

### Key Discoveries
- **Zero test coverage for `dryRunPolicy()`** — `enforcement.service.test.ts` (1014 lines) covers `evaluatePoliciesForPR()` extensively but never tests the dry-run method
- **Frontend `wouldHaveBlockedCount` diverges from API** — `policies/[id]/page.tsx:244-246` manually counts `!e.passed` evaluations instead of using the API's `wouldHaveBlocked` field. It also only applies to `advisory` mode, missing `warn`
- **No `dataConfidence` in dry-run** — the field exists in `EvaluationResult` (line 35-39) and is populated in `evaluatePoliciesForPR()` (line 234), but `dryRunPolicy()` never computes it. Users have no way to know if condition data was unavailable during simulation
- **Post-creation dry-run is a flat list** — `policies/new/page.tsx:317-330` shows repo + PR number + badge but no `ConditionBreakdown`, unlike the full `SimulationPanel`
- **Only open PRs fetched** — `github.provider.ts:151` uses `state=open`. Fast-merging teams with 0 open PRs get empty simulation results
- **Stale Phase 6 docs** — `phase-6-enforcement-policies/implementation-plan.md` has an incorrect inline comment `// true if enforcement=block and failed` that caused this false bug report
- **No "all pass" skepticism** — 100% pass rate shows "All X PRs would pass this policy" with no hint that conditions might be too loose
- **Promotion has NO server-side guard** — `POST /:id/promote` (policies.service.ts:217-246) only checks `nextLevel !== null`. `checkReadyToPromote()` (line 422-432) is informational only — called in `findById()` to surface the `readyToPromote` boolean but NOT enforced in `promote()`. Any API caller can promote regardless of readiness.
- **Badge is not enforcement-aware** — both advisory and block failures show the same "would block" amber badge, but for block-level policies there should be no badge (or a distinct "blocks merge" red badge)
- **Existing promotion preview UI** — `policies/[id]/page.tsx:734-779` already has a promotion preview panel with badge transitions, eval stats, recent failure list, and "Promote now" / "Remind me later" buttons. Any promotion guardrail work must enhance this, not duplicate it.
- **`sha` field is always empty string** — `dryRunPolicy()` line 382 casts PR data as `{ head: { sha: string } }`, but the GitHub provider's `repo.pull_requests` handler (lines 169-182) returns enriched objects with no `head` field. `pr.head?.sha` always resolves to `undefined`, falling back to `''`.
- **`ProviderContext` lacks `state` field** — `base.provider.ts:3` defines `ProviderContext = { repo?; channel?; prNumber?; sha? }` with no `state` property. Adding a `state` param to dry-run requires extending this type first.
- **Inline return type diverges from shared type** — `enforcement.service.ts:354-365` uses an inline `Promise<{...}>` return type, while `packages/shared/src/types/policy.ts:64-76` defines `DryRunResult`. They are separate declarations that must be kept in sync.

## What We're NOT Doing

- Changing the `wouldHaveBlocked` backend logic (it's correct)
- Persisting simulation results server-side (would require new DB table, out of scope)
- Adding scheduled simulation digests (long-term feature)
- Adding contradiction detection between dry-run and real evaluations
- Redesigning the SimulationPanel layout (it's already solid)

## Implementation Approach

Seven phases, each independently testable and deployable:

1. **Tests + Comment** — Lock correct behavior, prevent regressions, document semantics
2. **Close Issue #262** — Comment on GitHub with evidence, close as not-a-bug
3. **Fix Frontend Inconsistency** — Align `wouldHaveBlockedCount` with API semantics
4. **Enforcement-Aware Badges** — Distinct badges for advisory vs warn vs block results
5. **Surface Data Confidence** — Add `dataConfidence` to dry-run, show in frontend
6. **Support Merged PR Testing** — Add `state` param to allow testing against recently merged PRs
7. **Promotion Guardrail + All-Pass Warning** — Require simulation before promoting to block, warn on 100% pass

---

## Phase 1: Unit Tests for `dryRunPolicy()` + Clarifying Comment

### Overview
Lock the correct `wouldHaveBlocked` semantics with comprehensive unit tests. Add a clarifying comment at line 429 to prevent future false bug reports. Clean up the stale Phase 6 doc comment.

### Implementation

#### 1. Add clarifying comment
**File**: `apps/api/src/modules/policies/enforcement.service.ts:429`
**Change**: Add inline comment explaining the semantics

```typescript
// "would have blocked" is hypothetical — true only for advisory/warn policies where
// promoting to block WOULD block this PR. Block-level failures are already blocked.
wouldHaveBlocked: !passed && policy.enforcementLevel !== 'block',
```

#### 2. Fix stale Phase 6 doc comment
**File**: `docs/projects/phase-6-enforcement-policies/implementation-plan.md`
**Change**: Update the incorrect inline comment on the `DryRunResult` interface

```typescript
wouldHaveBlocked: boolean;  // true if evaluation failed AND enforcement is advisory/warn (hypothetical block on promotion)
```

#### 3. Add `dryRunPolicy()` unit tests
**File**: `apps/api/src/modules/policies/enforcement.service.test.ts`
**Change**: Add a new `describe('dryRunPolicy')` block using existing test infrastructure (DB chain mock, `vi.fn()` mocks for `policiesService`, `integrationsService`, `conditionService`)

**Required mock additions**: The existing `createPoliciesService()` (line 97-105) does NOT include `findById`. Add:
```typescript
const mockFindById = vi.fn();
// In createPoliciesService():
findById: mockFindById,
```
Similarly, `createIntegrationsService()` (line 93-95) needs `listRepos` for the org-repos fallback path:
```typescript
// In createIntegrationsService():
listRepos: vi.fn().mockResolvedValue({ repos: [{ fullName: 'org/repo' }] }),
```

### Tests (TDD)

> Use the `manage-tests` skill (planning mode) for detailed specs.

#### Unit Tests

**`describe('dryRunPolicy')`** — add to `enforcement.service.test.ts`:

| Test | Setup | Assertion |
|------|-------|-----------|
| advisory + failed PR → `wouldHaveBlocked: true` | Mock policy with `enforcementLevel: 'advisory'`, condition evaluates to `passed: false` | `result.wouldHaveBlocked === true` |
| warn + failed PR → `wouldHaveBlocked: true` | Mock policy with `enforcementLevel: 'warn'`, condition evaluates to `passed: false` | `result.wouldHaveBlocked === true` |
| block + failed PR → `wouldHaveBlocked: false` | Mock policy with `enforcementLevel: 'block'`, condition evaluates to `passed: false` | `result.wouldHaveBlocked === false` |
| any level + passed PR → `wouldHaveBlocked: false` | Mock policy with `enforcementLevel: 'advisory'`, condition evaluates to `passed: true` | `result.wouldHaveBlocked === false` |
| summary.wouldHaveBlocked counts correctly | 3 results: 2 advisory failed, 1 passed | `summary.wouldHaveBlocked === 2` |
| respects deadline timeout | Mock `Date.now` to exceed 10s deadline mid-evaluation | `timeout === true`, partial results returned |
| clamps limit to 1-20 | Call with `limit: 50` | At most 20 PRs evaluated |
| graceful degradation on fetch failure | Mock `fetchData` to throw for one repo | Other repos still evaluated, no throw |
| empty repos falls back to org repos | Policy with `repos: []` | Calls `getOrgRepos()` |

### Success Criteria

#### Automated Verification
- [x] `pnpm --filter @tinyops/api test -- --run enforcement.service.test` passes with new tests
- [x] All 9 new `dryRunPolicy` tests pass
- [x] Existing 47 tests in the file still pass (no regressions)
- [x] `pnpm --filter @tinyops/api lint` passes

#### Manual Verification
- [x] Comment at line 429 accurately describes the semantics
- [x] Phase 6 doc comment updated

---

## Phase 2: Close Issue #262

### Overview
Comment on the GitHub issue with evidence, close as not-a-bug.

### Implementation

#### 1. Post comment on issue #262
**Command**: `gh issue comment 262 --body "..."`

**Comment body** (summarized):
- The current code (`!== 'block'`) is correct and intentional
- Link to `policy-simulation-ux-log.md:13` confirming the fix was already applied (changed FROM `=== 'block'` TO `!== 'block'`)
- Explain semantics: advisory/warn failures = `true` (hypothetical), block failures = `false` (already blocking)
- Note that the stale Phase 6 doc comment caused confusion
- Reference the new unit tests that lock this behavior

#### 2. Close the issue
**Command**: `gh issue close 262 --reason "not planned" --comment "Closing as not-a-bug..."`

### Success Criteria

#### Automated Verification
- [x] `gh issue view 262 --json state` shows `"state": "CLOSED"`

#### Manual Verification
- [x] Comment clearly explains why the code is correct
- [x] Linked evidence (log file, implementation plan) is accurate

---

## Phase 3: Fix Frontend `wouldHaveBlockedCount` Inconsistency

### Overview
The policy detail page manually computes `wouldHaveBlockedCount` by counting `!e.passed` evaluations, but only for advisory mode. This diverges from the API's `wouldHaveBlocked` field semantics (which applies to both advisory AND warn). Fix it to use a consistent definition and apply to both advisory and warn modes.

### Implementation

#### 1. Fix `wouldHaveBlockedCount` computation
**File**: `apps/web/src/app/(dashboard)/policies/[id]/page.tsx:232-246`

**Current** (lines 232, 244-246):
```typescript
const isObserveMode = policy?.enforcementLevel === 'advisory';

const wouldHaveBlockedCount = isObserveMode
  ? evaluations.filter((e) => e.status === 'evaluated' && !e.passed).length
  : 0;
```

**Change to** (rename variable to avoid semantic confusion — "observe mode" is misleading for `warn` level):
```typescript
const isSubBlockLevel = policy?.enforcementLevel === 'advisory' || policy?.enforcementLevel === 'warn';

const wouldHaveBlockedCount = isSubBlockLevel
  ? evaluations.filter((e) => e.status === 'evaluated' && !e.passed).length
  : 0;
```

**Also update** all references to `isObserveMode` in this file to use `isSubBlockLevel`. This includes:
- Line 232: variable declaration
- Line 244: `wouldHaveBlockedCount` guard
- Line 922: banner render condition
- The `EvaluationRow` component prop (line ~44): rename `isObserveMode` prop to `isSubBlockLevel` in both the function signature and all call sites (e.g., line ~979)

**Behavioral impact**: `EvaluationRow` uses `isObserveMode` to conditionally show "would block" styling (`wouldBlock = isObserveMode && !evaluation.passed && isNormal`). After this change, warn-level evaluations will also show "would block" styling — this is **intentionally correct** behavior since warn-level policies would indeed block if promoted to Require.

#### 2. Update observe mode banner text
**File**: `apps/web/src/app/(dashboard)/policies/[id]/page.tsx:922-928`

**Current** (line 925):
```tsx
In observe mode, <span className="font-medium text-warning">{wouldHaveBlockedCount}</span> of {summary.failed} failed checks would have blocked PRs at the Require level.
```

**Change to**:
```tsx
{policy?.enforcementLevel === 'advisory'
  ? <>In observe mode, <span className="font-medium text-warning">{wouldHaveBlockedCount}</span> of {summary.failed} failed checks would have blocked PRs at the Require level.</>
  : <>At warn level, <span className="font-medium text-warning">{wouldHaveBlockedCount}</span> of {summary.failed} failed checks would block PRs if promoted to Require.</>
}
```

### Tests (TDD)

#### Unit Tests
- Verify `isSubBlockLevel` is `true` for both `advisory` and `warn` enforcement levels, `false` for `block`
- Verify `wouldHaveBlockedCount` counts only `status === 'evaluated' && !passed` evaluations
- Verify banner renders correct text for advisory vs warn
- Verify all references to old `isObserveMode` are replaced with `isSubBlockLevel`

### Success Criteria

#### Automated Verification
- [x] `pnpm --filter @tinyops/web build` succeeds
- [x] `pnpm --filter @tinyops/web lint` passes
- [x] TypeScript compilation passes

#### Manual Verification
- [ ] Advisory policy detail page shows "In observe mode, X of Y..." banner
- [ ] Warn policy detail page shows "At warn level, X of Y..." banner
- [ ] Block policy detail page shows NO banner

---

## Phase 4: Enforcement-Aware Badges

### Overview
Currently all non-passing results show the same amber "would block" badge regardless of enforcement level. This creates confusion — block-level results shouldn't show a hypothetical badge. Add distinct badge variants:
- **Advisory/Warn + failed**: amber "would block" badge (hypothetical)
- **Block + failed**: red "blocks merge" badge (active enforcement)

### Implementation

#### 1. Update SimulationPanel `ResultRow`
**File**: `apps/web/src/components/policies/simulation-panel.tsx:131-173`

The `ResultRow` component needs access to `enforcementLevel`. Currently it only receives `result` and `defaultExpanded`.

**Change**: Add `enforcementLevel` prop to `ResultRow`

```typescript
function ResultRow({
  result,
  defaultExpanded,
  enforcementLevel,
}: {
  result: DryRunResult['results'][number];
  defaultExpanded: boolean;
  enforcementLevel: EnforcementLevel;
}) {
```

**Replace badge logic** (lines 158-162):

```tsx
{/* Current - remove */}
{result.wouldHaveBlocked && (
  <span className="text-2xs font-medium text-warning bg-warning/10 rounded-full px-1.5 py-0.5">
    would block
  </span>
)}
```

```tsx
{/* New - enforcement-aware, mutually exclusive (wouldHaveBlocked is false for block-level) */}
{/* Place badge trailing with ml-auto for clear visual hierarchy */}
<span className="ml-auto shrink-0">
  {!result.passed && enforcementLevel === 'block' && (
    <span className="text-2xs font-medium text-danger bg-danger/10 rounded-full px-1.5 py-0.5">
      would block merge
    </span>
  )}
  {result.wouldHaveBlocked && (
    <span className="text-2xs font-medium text-warning bg-warning/10 rounded-full px-1.5 py-0.5">
      would block
    </span>
  )}
</span>
```

**Note**: The two badges are mutually exclusive by logic — `wouldHaveBlocked` is `false` when `enforcementLevel === 'block'`. Only one badge ever renders per row. The block-level badge says "would block merge" (not "blocks merge") to stay consistent with the simulation context ("Safe mode — nothing is posted to GitHub").

**Pass `enforcementLevel` to `ResultRow`** wherever it's rendered in `SimulationPanel` (lines 447, 457):

```tsx
<ResultRow result={r} defaultExpanded={...} enforcementLevel={enforcementLevel} />
```

#### 2. Update post-creation dry-run results
**File**: `apps/web/src/app/(dashboard)/policies/new/page.tsx:317-330`

Add the same badge distinction. The enforcement level is available from `createdPolicy.enforcementLevel`.

**Replace** (lines 326-328):
```tsx
{r.wouldHaveBlocked && (
  <span className="text-2xs text-warning bg-warning/10 rounded-full px-1.5 py-0.5 shrink-0">would block</span>
)}
```

**With** (same mutually exclusive pattern, trailing position):
```tsx
<span className="ml-auto shrink-0">
  {!r.passed && createdPolicy.enforcementLevel === 'block' && (
    <span className="text-2xs text-danger bg-danger/10 rounded-full px-1.5 py-0.5">would block merge</span>
  )}
  {r.wouldHaveBlocked && (
    <span className="text-2xs text-warning bg-warning/10 rounded-full px-1.5 py-0.5">would block</span>
  )}
</span>
```

#### 3. Update SummaryCard block-level message
**File**: `apps/web/src/components/policies/simulation-panel.tsx:77-78`

**Current**:
```tsx
case 'block':
  return `${failed} PR${failed === 1 ? '' : 's'} would be blocked`;
```

**Change to** (keep hypothetical framing consistent with "Safe mode" panel header and badge text "would block merge"):
```tsx
case 'block':
  return `${failed} PR${failed === 1 ? '' : 's'} would be blocked at merge`;
```

#### 4. Add ConditionBreakdown to post-creation results
**File**: `apps/web/src/app/(dashboard)/policies/new/page.tsx:317-330`

**Step 1**: Export `ConditionBreakdown` from `simulation-panel.tsx` (currently a private function at line 37-54). Either add `export` to the function or extract to `apps/web/src/components/policies/condition-breakdown.tsx`.

**Step 2**: Extract a per-item component to hold expand state (React hooks cannot be called inside `.map()` loops). Then use it in the results list:

```tsx
function PostCreationResultRow({
  result,
  enforcementLevel,
}: {
  result: DryRunResult['results'][number];
  enforcementLevel: EnforcementLevel;
}) {
  const [expanded, setExpanded] = useState(false);

  return (
    <button
      type="button"
      onClick={() => !result.passed && setExpanded(!expanded)}
      className={cn(
        'w-full text-left flex flex-col rounded-lg border px-3 py-2 text-xs transition-colors',
        'focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-1',
        result.passed ? 'border-edge' : 'border-danger/30 hover:bg-danger/[0.02]',
      )}
    >
      <div className="flex items-center gap-2">
        {result.passed ? <Check className="h-3 w-3 text-success shrink-0" /> : <X className="h-3 w-3 text-danger shrink-0" />}
        <span className="text-content-primary truncate">{result.repo}</span>
        <span className="text-content-tertiary">#{result.prNumber}</span>
        <span className="ml-auto shrink-0">
          {!result.passed && enforcementLevel === 'block' && (
            <span className="text-2xs text-danger bg-danger/10 rounded-full px-1.5 py-0.5">would block merge</span>
          )}
          {result.wouldHaveBlocked && (
            <span className="text-2xs text-warning bg-warning/10 rounded-full px-1.5 py-0.5">would block</span>
          )}
        </span>
      </div>
      {expanded && !result.passed && (
        <ConditionBreakdown conditions={result.conditionResults} />
      )}
    </button>
  );
}
```

Usage in the results list:
```tsx
{dryRunResults.results.map((r, i) => (
  <PostCreationResultRow key={i} result={r} enforcementLevel={createdPolicy.enforcementLevel} />
))}
```

**Important**: `focus-visible:ring-2 focus-visible:ring-accent` ensures keyboard users see a focus indicator on these raw `<button>` elements. The design system `Button` component handles this automatically, but raw buttons need it explicitly.

**Step 3**: Add loading feedback to "Run again" button (currently bare `<button>` at line 338-344):
```tsx
<Button variant="ghost" size="sm" onClick={handleDryRun} disabled={dryRunning} loading={dryRunning}>
  Run again
</Button>
```

### Tests (TDD)

#### Unit Tests
- Advisory + failed: renders amber "would block" badge
- Warn + failed: renders amber "would block" badge
- Block + failed: renders red "would block merge" badge, NO amber badge
- Passed: no badge at any enforcement level

### Success Criteria

#### Automated Verification
- [x] `pnpm --filter @tinyops/web build` succeeds
- [x] `pnpm --filter @tinyops/web lint` passes

#### Manual Verification
- [ ] Advisory simulation: failing rows show amber "would block" badge
- [ ] Warn simulation: failing rows show amber "would block" badge
- [ ] Block simulation: failing rows show red "would block merge" badge
- [ ] Post-creation dry-run shows correct badges per enforcement level
- [ ] Post-creation dry-run shows expandable condition breakdown on failing rows

---

## Phase 5: Surface Data Confidence in Dry-Run

### Overview
The `dataConfidence` field (tracking which condition checks had available data) exists in `EvaluationResult` but is absent from `dryRunPolicy()`. Users can't tell if simulation results are unreliable because data fetches failed silently. Add confidence tracking to dry-run and surface it in the frontend.

### Implementation

#### 1. Compute `dataConfidence` in `dryRunPolicy()`
**File**: `apps/api/src/modules/policies/enforcement.service.ts:398-434`

**Add** tracking of failed fetches per-PR. The `catch` block at line 416-418 already sets null — record those failures.

**CRITICAL: `failedFetches` must be declared INSIDE the `for (const pr of allPrs)` loop (line 398), not outside it.** If declared outside, failures accumulate across PRs and PR #3's `dataConfidence.failed` would incorrectly include errors from PR #1 and #2.

```typescript
for (const pr of allPrs) {
  // ... existing code ...

  // Declare PER-PR — resets for each iteration
  const failedFetches: Array<{ key: string; error: string }> = [];

  // Inside the Promise.allSettled callback, replace the catch:
  } catch (err) {
    dataMap.set(key, null);
    failedFetches.push({ key, error: err instanceof Error ? err.message : 'Fetch failed' });
  }

  // ... then use failedFetches in the result push for THIS PR only
}
```

**Add** `dataConfidence` to each result:

```typescript
results.push({
  repo: pr.repo,
  prNumber: pr.number,
  prTitle: pr.title,
  sha: pr.sha,
  passed,
  conditionResults,
  wouldHaveBlocked: !passed && policy.enforcementLevel !== 'block',
  dataConfidence: {
    total: uniqueChecks.size,
    available: uniqueChecks.size - failedFetches.length,
    failed: failedFetches,
  },
});
```

#### 2. Update `DryRunResult` type
**File**: `packages/shared/src/types/policy.ts:64-76`

**Add** `dataConfidence` to the result item type:

```typescript
export interface DryRunResult {
  results: Array<{
    repo: string;
    prNumber: number;
    prTitle: string;
    sha: string;
    passed: boolean;
    conditionResults: ConditionEvalResult[];
    wouldHaveBlocked: boolean;
    dataConfidence?: {
      total: number;
      available: number;
      failed: Array<{ key: string; error: string }>;
    };
  }>;
  summary: { total: number; passed: number; failed: number; wouldHaveBlocked: number };
  timeout?: boolean;
}
```

#### 3. Update enforcement service return type — single source of truth
**File**: `apps/api/src/modules/policies/enforcement.service.ts:354-365`

The inline return type and the shared `DryRunResult` type are separate declarations. To prevent future divergence, refactor the service to import and use `DryRunResult` from `@tinyops/shared`:

```typescript
import type { DryRunResult } from '@tinyops/shared';

async dryRunPolicy(
  orgId: string,
  policyId: string,
  limit = 5,
): Promise<DryRunResult> {
```

Both the inline return type AND the shared `DryRunResult` interface must include `dataConfidence`. Using the shared type as the single source of truth ensures they stay in sync.

#### 4. Show confidence indicator in SimulationPanel
**File**: `apps/web/src/components/policies/simulation-panel.tsx`

**Accessibility requirement**: Do NOT use `title` attribute — it is invisible to keyboard users, screen readers in many configurations, and all mobile/touch users. Use the existing `InfoTooltip` component (already used in `shadow-gate-report.tsx:96`) or inline the failed check names.

**Show confidence in the expanded state only** (inside `ConditionBreakdown` section, not the collapsed row header) to keep rows scannable:

```tsx
{expanded && !result.passed && (
  <>
    {result.dataConfidence && result.dataConfidence.available < result.dataConfidence.total && (
      <div className="flex items-center gap-1 text-2xs text-warning/80 mb-1">
        <AlertTriangle className="h-3 w-3 shrink-0" aria-hidden="true" />
        <span>
          {result.dataConfidence.available}/{result.dataConfidence.total} checks had data available
        </span>
        <InfoTooltip text={`Unavailable: ${result.dataConfidence.failed.map(f => f.key).join(', ')}`} />
      </div>
    )}
    <ConditionBreakdown conditions={result.conditionResults} />
  </>
)}
```

**Add** a summary confidence indicator in `SummaryCard` when any result has incomplete data:

```tsx
{results.results.some(r => r.dataConfidence && r.dataConfidence.available < r.dataConfidence.total) && (
  <p className="text-2xs text-content-tertiary mt-1 flex items-center gap-1">
    <AlertTriangle className="h-3 w-3" aria-hidden="true" />
    Some condition data was unavailable. Expand failing rows for details.
  </p>
)}
```

### Tests (TDD)

#### Unit Tests (Backend)

| Test | Setup | Assertion |
|------|-------|-----------|
| All fetches succeed → full confidence | All `fetchData` calls resolve | `dataConfidence.available === dataConfidence.total`, `failed: []` |
| One fetch fails → partial confidence | One `fetchData` call rejects | `dataConfidence.available === total - 1`, `failed` has one entry |
| All fetches fail → zero confidence | All `fetchData` calls reject | `dataConfidence.available === 0` |

### Success Criteria

#### Automated Verification
- [x] `pnpm --filter @tinyops/shared build` succeeds (type change)
- [x] `pnpm --filter @tinyops/api test -- --run enforcement.service.test` passes
- [x] `pnpm --filter @tinyops/web build` succeeds
- [x] `pnpm --filter @tinyops/api lint` and `pnpm --filter @tinyops/web lint` pass

#### Manual Verification
- [ ] Simulate a policy where all data is available — no confidence warning shown
- [ ] Simulate a policy where a provider fetch fails — confidence warning appears in summary card
- [ ] Expanding a failing row shows confidence indicator with InfoTooltip listing unavailable checks
- [ ] InfoTooltip is keyboard-focusable and works on mobile tap

---

## Phase 6: Support Merged PR Testing

### Overview
The dry-run endpoint only fetches open PRs (`state=open`). Fast-merging teams with 0 open PRs get empty simulation results, making the feature useless for them. Add support for testing against recently merged PRs.

### Implementation

#### 0. Extend `ProviderContext` type (REQUIRED FIRST)
**File**: `apps/api/src/modules/integrations/base.provider.ts:3`

**Current**:
```typescript
export type ProviderContext = { repo?: string; channel?: string; prNumber?: number; sha?: string };
```

**Change to**:
```typescript
export type ProviderContext = { repo?: string; channel?: string; prNumber?: number; sha?: string; state?: 'open' | 'merged' };
```

Without this, TypeScript will reject `{ repo, state }` as a valid `ProviderContext`. This is a compilation blocker.

#### 1. Add `state` parameter to dry-run endpoint with Zod validation
**File**: `apps/api/src/modules/policies/policies.controller.ts`

**Current** Zod schema (lines 176-178):
```typescript
const { limit } = validate(z.object({
  limit: z.number().int().min(1).max(20).optional().default(10),
}), body);
```

**Change to** (add `state` to the existing Zod schema, do NOT destructure from `req.body` directly):
```typescript
const { limit, state } = validate(z.object({
  limit: z.number().int().min(1).max(20).optional().default(10),
  state: z.enum(['open', 'merged']).optional().default('open'),
}), body);
return this.enforcementService.dryRunPolicy(req.user.orgId, id, limit, state);
```

#### 2. Update `dryRunPolicy()` signature
**File**: `apps/api/src/modules/policies/enforcement.service.ts:350-366`

**Add** `state` parameter:

```typescript
async dryRunPolicy(
  orgId: string,
  policyId: string,
  limit = 5,
  state: 'open' | 'merged' = 'open',
): Promise<DryRunResult>
```

**Pass** `state` to `fetchData` only for the PR list fetch (line 381), NOT for condition data fetches (line 408-418):

```typescript
// PR list fetch — pass state
const prs = await this.integrationsService.fetchData(orgId, 'github', 'repo.pull_requests', { repo, state });

// Condition data fetches — do NOT pass state (these use prNumber/sha context, not PR list state)
const data = await withTimeout(
  this.integrationsService.fetchData(orgId, provider, check, { repo: pr.repo, prNumber: pr.number }),
  FETCH_TIMEOUT_MS,
);
```

#### 3. Update GitHub provider to accept `state`
**File**: `apps/api/src/modules/integrations/providers/github.provider.ts:149-184`

**Current** (line 151):
```typescript
const listPrs = await this.httpGet(`https://api.github.com/repos/${repo}/pulls?state=open&per_page=100`, h);
```

**Change** to use context state with `sort=updated&direction=desc` for merged PRs (gets recently-merged first, reducing wasted payload):
```typescript
const prState = context?.state === 'merged' ? 'closed' : 'open';
const sortParam = context?.state === 'merged' ? '&sort=updated&direction=desc' : '';
const listPrs = await this.httpGet(`https://api.github.com/repos/${repo}/pulls?state=${prState}&per_page=100${sortParam}`, h) as Array<Record<string, unknown>>;
// Filter merged if state=merged (GitHub API returns all closed PRs, not just merged)
const filtered = context?.state === 'merged'
  ? listPrs.filter((pr: Record<string, unknown>) => pr.merged_at !== null)
  : listPrs;
const nonDraft = filtered.filter((pr: Record<string, unknown>) => !pr.draft);
```

#### 4. Update API client
**File**: `apps/web/src/lib/api-client.ts`

**Update** `testEvaluatePolicy` to accept state:
```typescript
testEvaluatePolicy: (id: string, limit = 10, state: 'open' | 'merged' = 'open') =>
  request<DryRunResult>(`/api/policies/${id}/test-evaluate`, {
    method: 'POST',
    body: JSON.stringify({ limit, state }),
  }),
```

#### 5. Add accessible toggle in SimulationPanel
**File**: `apps/web/src/components/policies/simulation-panel.tsx`

Add an accessible segmented control with proper ARIA attributes. For a two-option group, native `<button>` Tab navigation is sufficient (both options are adjacent Tab stops). Arrow-key group cycling per WAI-ARIA radio group practices is optional for two items but would be ideal — consider using Radix `ToggleGroup` if available in the design system:

```tsx
<div
  className="flex items-center gap-1 rounded-lg bg-surface-secondary p-0.5"
  role="radiogroup"
  aria-label="PR state filter"
>
  <button
    role="radio"
    aria-checked={prState === 'open'}
    onClick={() => onStateChange('open')}
    className={cn(
      'text-2xs px-2 py-1 rounded-md transition-colors',
      prState === 'open' ? 'bg-surface-primary text-content-primary shadow-sm' : 'text-content-tertiary hover:text-content-secondary',
    )}
  >
    Open PRs
  </button>
  <button
    role="radio"
    aria-checked={prState === 'merged'}
    onClick={() => onStateChange('merged')}
    className={cn(
      'text-2xs px-2 py-1 rounded-md transition-colors',
      prState === 'merged' ? 'bg-surface-primary text-content-primary shadow-sm' : 'text-content-tertiary hover:text-content-secondary',
    )}
  >
    Recently merged
  </button>
</div>
```

**Loading state on toggle switch**: When the toggle is clicked, clear current results and trigger a new simulation. Add these props to `SimulationPanelProps`:

```typescript
// Consolidated new props (merge into existing SimulationPanelProps at line 14):
interface SimulationPanelProps {
  // ... existing props (open, onClose, enforcementLevel, repos, results, isRunning, etc.)
  prState: 'open' | 'merged';
  onPrStateChange: (state: 'open' | 'merged') => void;
  staleThresholdMs?: number;          // Phase 7 — default 15 * 60_000
  conditionsEditedSince?: number;     // Phase 7 — timestamp from parent's performSaveEdit
}
```

State management lives in the PARENT (`policies/[id]/page.tsx`), not the panel. Use a ref to prevent race conditions from rapid toggling:

```typescript
// In policies/[id]/page.tsx:
const [prState, setPrState] = useState<'open' | 'merged'>('open');
const currentRequestRef = useRef(0); // Prevents stale responses from old toggles

const handlePrStateChange = (newState: 'open' | 'merged') => {
  setPrState(newState);
  setDryRunResults(null); // Clear stale display immediately
  setDryRunning(true);

  const requestId = ++currentRequestRef.current;
  apiClient.testEvaluatePolicy(id, 10, newState)
    .then((result) => {
      // Only apply if this is still the most recent request
      if (currentRequestRef.current === requestId) {
        setDryRunResults(result);
      }
    })
    .catch(() => {
      // Panel shows inline error state
    })
    .finally(() => {
      if (currentRequestRef.current === requestId) {
        setDryRunning(false);
      }
    });
};
```

This prevents a race condition where rapid toggling between "Open" and "Merged" causes results from the wrong state to be displayed — only the most recent request's results are applied.

The SimulationPanel toggle calls `onPrStateChange` — it does not manage results or fetching internally. This keeps the data flow unidirectional and avoids undefined callback props.

**Scope indicator**: Show count after results arrive:
```tsx
{prState === 'merged' && results && (
  <p className="text-2xs text-content-tertiary">
    Testing against {results.summary.total} recently merged PRs
  </p>
)}
```

Wire the toggle through to the `handleDryRun` call in `policies/[id]/page.tsx`, passing the selected state to `apiClient.testEvaluatePolicy(id, 10, state)`.

#### 6. State-aware empty state
**File**: `apps/web/src/components/policies/simulation-panel.tsx` (empty state section, lines ~477-493)

When `prState === 'merged'` and results are empty, show a different message:
```tsx
{prState === 'merged' ? (
  <p className="text-xs text-content-tertiary py-4 text-center">
    No recently merged PRs found in these repos.
  </p>
) : (
  <>
    <p className="text-xs text-content-tertiary py-4 text-center">
      No open PRs found. Push a PR to one of these repos, then simulate again.
    </p>
    <button
      onClick={() => handleStateChange('merged')}
      className="text-xs text-accent hover:text-accent-muted transition-colors"
    >
      Try testing against recently merged PRs instead
    </button>
  </>
)}
```

This makes the merged-PR toggle discoverable from the empty state — the exact users who need it (fast-merging teams) will see the CTA.

### Tests (TDD)

#### Unit Tests (Backend)

| Test | Setup | Assertion |
|------|-------|-----------|
| Default state is 'open' | Call without state param | `fetchData` called with `state: undefined` or `'open'` |
| state='merged' passed to provider | Call with `state: 'merged'` | GitHub API called with `state=closed&sort=updated&direction=desc`, results filtered by `merged_at !== null` |
| Invalid state rejected by Zod | POST with `state: 'invalid'` | 400 validation error from Zod enum |
| `state` only passed to PR list fetch | Call with `state: 'merged'`, inspect condition data fetches | Condition `fetchData` calls use `{ repo, prNumber }` context, no `state` |

### Success Criteria

#### Automated Verification
- [x] `pnpm --filter @tinyops/api test -- --run enforcement.service.test` passes
- [x] `pnpm --filter @tinyops/web build` succeeds
- [x] API lint passes

#### Manual Verification
- [ ] SimulationPanel shows "Open PRs" / "Recently merged" toggle with `role="radiogroup"` and `aria-checked`
- [ ] Selecting "Recently merged" clears previous results, shows loading, then re-runs against merged PRs
- [ ] Teams with 0 open PRs can simulate against merged PRs
- [ ] Empty state for open PRs shows "Try testing against recently merged PRs instead" CTA
- [ ] Empty state for merged PRs shows "No recently merged PRs found" (no misleading "push a PR" text)
- [ ] Merged results show scope indicator: "Testing against X recently merged PRs"
- [ ] Toggle state resets when panel closes and reopens
- [ ] Screen reader announces toggle state changes correctly

---

## Phase 7: Promotion Guardrail + All-Pass Warning

### Overview
Two consumer-trust improvements:
1. When a user promotes a policy to `block` level, show a confirmation with simulation summary data
2. When simulation shows 100% pass rate, show a subtle warning that conditions might be too loose

### Implementation

#### 1. Add actionable "all pass" tip (not patronizing)
**File**: `apps/web/src/components/policies/simulation-panel.tsx` (SummaryCard, around line 112-113)

**Current** (line 113):
```tsx
<p className="text-xs text-content-primary">All {total} PRs would pass this policy</p>
```

**Change to** (factual, actionable, ties into Phase 6 merged-PR toggle — only show when sample size is meaningful):
```tsx
<p className="text-xs text-content-primary">All {total} PRs would pass this policy</p>
{total >= 5 && (
  <p className="text-2xs text-content-tertiary mt-1">
    Tip: run against recently merged PRs to validate with a broader sample.
  </p>
)}
```

This is actionable (points to the merged-PR toggle) rather than accusatory ("double-check your conditions"). Only appears with 5+ PRs to avoid noise during policy drafting with small samples.

#### 2. Enhance existing promotion preview (NOT a new dialog)
**File**: `apps/web/src/app/(dashboard)/policies/[id]/page.tsx:734-779`

An inline promotion preview panel ALREADY EXISTS at lines 734-779 with:
- Badge transitions showing level change (line 741-745)
- Evaluation stats and recent failure list (lines 747-766)
- "Promote now" / "Remind me later" / "Cancel" buttons (lines 768-778)

**DO NOT create a new `PromoteConfirmDialog`**. Instead, enhance the existing panel:

**Enhancement 1 — Simulation nudge (soft gate for ALL levels)**:

**Why not a hard gate**: `dryRunResults` is React state that resets to `null` on every page load (line 186: `useState<...| null>(null)`). Since there is no server-side persistence of simulation results, a hard gate (disabled button) would force users to re-simulate every time they navigate to the page — even if they've been observing the policy for months with excellent metrics. This creates unacceptable friction, especially for teams with 0 open PRs who would be permanently locked out of promotion.

Instead, use a **soft gate** for all levels: show a prominent warning with a "Simulate first" CTA, but allow the user to proceed. The server-side `checkReadyToPromote()` already validates 7 days + 10 evaluations — the simulation nudge is an additional trust signal, not a prerequisite.

```tsx
const nextLevel = policy.enforcementLevel === 'advisory' ? 'warn' : 'block';
const hasSimulated = dryRunResults !== null;

{/* Simulation nudge — advisory, not blocking */}
{!hasSimulated && (
  <div className="flex items-center gap-2 text-2xs text-content-tertiary mb-2">
    <AlertTriangle className="h-3 w-3 shrink-0" aria-hidden="true" />
    <span>
      {nextLevel === 'block'
        ? 'We recommend running a simulation before promoting to Require.'
        : 'You haven\'t run a simulation recently.'}
    </span>
    <button onClick={handleDryRun} className="text-accent hover:text-accent-muted transition-colors">
      Simulate first
    </button>
  </div>
)}

{/* Promote button — always enabled (soft gate, not hard) */}
<Button
  size="sm"
  variant={nextLevel === 'block' ? 'destructive' : 'default'}
  onClick={handlePromote}
  disabled={promoting}
  loading={promoting}
>
  {promoting ? 'Promoting...' : `Promote to ${nextLevel === 'block' ? 'Require' : 'Warn'}`}
</Button>
```

**Enhancement 2 — Use server-side stats from the policy object** (not the potentially-paginated client-side `evaluations` array):
```tsx
<p className="text-xs text-content-secondary mb-1">
  In the last {Math.floor(policy.promotionProgress?.daysSinceAdvisory ?? 0)} days, this policy evaluated{' '}
  {policy.evaluationCount ?? 0} PRs.
</p>
```

The `policy` object includes `evaluationCount`, `passCount`, `failCount` from the server — these are authoritative totals, not limited by client-side pagination.

**Enhancement 3 — Destructive styling for promote-to-block**:
```tsx
<Button
  size="sm"
  variant={nextLevel === 'block' ? 'destructive' : 'default'}
  onClick={handlePromote}
  disabled={promoting}
  loading={promoting}
>
  {promoting ? 'Promoting...' : `Promote to ${nextLevel === 'block' ? 'Require' : 'Warn'}`}
</Button>
```

**Enhancement 4 — Add `aria-describedby` for block-level warning**:
```tsx
{nextLevel === 'block' && (
  <p id="promote-block-warning" className="text-xs text-content-tertiary mt-2">
    PRs that fail this policy will be blocked from merging.
  </p>
)}
```
Link it: `aria-describedby={nextLevel === 'block' ? 'promote-block-warning' : undefined}` on the promote button.

For advisory-to-warn, add a brief description too:
```tsx
{nextLevel === 'warn' && (
  <p id="promote-warn-info" className="text-xs text-content-tertiary mt-2">
    Failing PRs will receive a warning comment.
  </p>
)}
```
And link: `aria-describedby={nextLevel === 'block' ? 'promote-block-warning' : 'promote-warn-info'}`.

**Post-promotion cleanup**: After `handlePromote` resolves successfully, explicitly dismiss the preview:
```typescript
// In handlePromote (after apiClient.promotePolicy succeeds):
setShowPromotionPreview(false);
```
The policy refresh would likely re-render and remove the panel anyway (since `readyToPromote` becomes false), but an explicit dismiss prevents a brief flash of stale preview state.

**Enhancement 5 — Focus and animation**: When `showPromotionPreview` transitions to `true`, programmatically focus the panel (or its first interactive element) so keyboard users know it appeared. Use a `ref` and `useEffect`:

```tsx
const promotionPanelRef = useRef<HTMLDivElement>(null);
useEffect(() => {
  if (showPromotionPreview) {
    promotionPanelRef.current?.focus();
  }
}, [showPromotionPreview]);
```

Add `tabIndex={-1}` to the `motion.div` so it can receive programmatic focus without appearing in tab order.

Also ensure `useReducedMotion()` is respected for animation:
```tsx
const reducedMotion = useReducedMotion();
<motion.div
  initial={reducedMotion ? { opacity: 1 } : { opacity: 0, y: -4 }}
  animate={{ opacity: 1, y: 0 }}
  transition={reducedMotion ? { duration: 0 } : undefined}
  ...
>
```

**Enhancement 6 — Trigger from PromotionProgress too**: The `PromotionProgress` component (`apps/web/src/components/policies/promotion-progress.tsx:105`) has its own "Simulate to verify your conditions" CTA with an `onSimulate` prop. Ensure that any future "Promote" CTA added to PromotionProgress (when criteria are met) calls the same `handlePromoteClick` from `policies/[id]/page.tsx` so that the simulation gate and enhanced preview are triggered consistently from all entry points.

#### 3. Context-aware stale threshold
**File**: `apps/web/src/components/policies/simulation-panel.tsx:321`

Do NOT reduce the threshold globally to 5 minutes — this would nag users who are just viewing results. Instead, make the threshold prop-driven:

**Add** `staleThresholdMs` prop to `SimulationPanel`:
```typescript
interface SimulationPanelProps {
  // ... existing props
  staleThresholdMs?: number; // default 15 * 60_000
}
```

**Update** line 321:
```typescript
const isStale = simulatedAt !== null && Date.now() - simulatedAt > (staleThresholdMs ?? 15 * 60_000);
```

Additionally, detect condition edits as a stale trigger (more useful than time alone). The `conditionsEditedSince` timestamp is tracked client-side in the parent component (`policies/[id]/page.tsx`). 

**IMPORTANT: Set this at EDIT time, not at SAVE time.** `performSaveEdit` (line ~360) already calls `setDryRunResults(null)` at line 383, which clears results entirely — so a stale indicator set at save time would never be visible (there are no results to show it on). Instead, set `conditionsEditedSince` when the user modifies conditions in the editor (e.g., in the condition change handlers that update `editConditions` state). This way the panel shows "Conditions changed since last simulation" while the user is still editing and the stale results are still visible.

```typescript
// In the condition editor's onChange handler (where editConditions state is updated):
const handleConditionChange = (newConditions: PolicyConditionGroup) => {
  setEditConditions(newConditions);
  setConditionsEditedSince(Date.now()); // Mark conditions as dirty
};
```

This does NOT require a new API field.

```typescript
// In policies/[id]/page.tsx:
const [conditionsEditedSince, setConditionsEditedSince] = useState<number | undefined>(undefined);
// In handleSaveConditions: setConditionsEditedSince(Date.now());

// In SimulationPanel:
const isStaleByEdit = conditionsEditedSince !== undefined
  && simulatedAt !== null
  && conditionsEditedSince > simulatedAt;
const isStale = isStaleByEdit || (simulatedAt !== null && Date.now() - simulatedAt > (staleThresholdMs ?? 15 * 60_000));
```

Show different stale messages:
- Edit-triggered: "Conditions changed since last simulation" (prominent)
- Time-triggered: "Results from X minutes ago" (subtle)

#### 4. Keyboard shortcut hint
**File**: `apps/web/src/app/(dashboard)/policies/[id]/page.tsx` (Simulate button, around line 525-528)

Add `<kbd>` hint for discoverability. The existing keyboard handler (line 209-211) already guards against input/textarea/select/contentEditable elements, so the `T` shortcut won't fire while typing:

```tsx
<Button ...>
  <Play className="h-3.5 w-3.5 mr-1.5" />
  Simulate
  <kbd className="ml-1.5 text-2xs text-content-tertiary bg-surface-secondary rounded px-1 py-0.5 font-mono">T</kbd>
</Button>
```

### Tests (TDD)

#### Unit Tests
- Enhanced promotion preview renders destructive button variant for warn → block
- Enhanced promotion preview renders default button variant for advisory → warn
- Promote button always ENABLED regardless of simulation state (soft gate for all levels)
- Promotion preview shows "We recommend running a simulation..." when `nextLevel === 'block'` and no simulation
- Promotion preview shows "You haven't run a simulation recently" when `nextLevel === 'warn'` and no simulation
- Promote button NOT disabled on fresh page load (no persistence regression)
- Promotion preview uses server-side `policy.evaluationCount` (not client-side array length)
- All-pass tip renders when `failed === 0 && total >= 5`
- All-pass tip does NOT render when `total < 5`
- Stale detection uses prop `staleThresholdMs` when provided
- Stale detection triggers on condition edit (`conditionsEditedSince > simulatedAt`)
- Stale detection shows different messages for edit-triggered vs time-triggered
- `conditionsEditedSince` set by parent on condition EDIT (not save), passed as prop
- Stale-by-edit indicator visible while user is still editing (before save clears results)

### Success Criteria

#### Automated Verification
- [x] `pnpm --filter @tinyops/web build` succeeds
- [x] `pnpm --filter @tinyops/web lint` passes

#### Manual Verification
- [ ] Simulate with 5+ PRs all passing → see "Tip: run against recently merged PRs..." hint
- [ ] Simulate with fewer than 5 PRs all passing → NO tip shown
- [ ] Click Promote on an advisory policy → existing promotion preview shows enhanced stats + simulation check
- [ ] Click Promote to Require → see destructive-style button + "will be blocked" warning with `aria-describedby`
- [ ] Promote button always enabled (soft gate — never locked out by missing simulation)
- [ ] Promotion preview shows "We recommend running a simulation..." for block promotion without simulation
- [ ] Promotion preview shows "You haven't run a simulation recently" for warn promotion without simulation
- [ ] Navigating away and back does NOT lock users out of promotion
- [ ] Cancel closes preview without promoting
- [ ] Confirm promotes and refreshes policy data
- [ ] Edit conditions after simulation → see "Conditions changed since last simulation" stale message
- [ ] Wait 15 min without editing → see subtle time-based stale message
- [ ] `<kbd>T</kbd>` hint visible next to Simulate button
- [ ] Promotion preview animation respects `prefers-reduced-motion`

---

## Testing Strategy

Tests are integrated into each phase above (TDD approach). Summary:

| Phase | Test Type | File | Coverage |
|-------|-----------|------|----------|
| 1 | Backend unit | `enforcement.service.test.ts` | 9 new tests for `dryRunPolicy()` (requires adding `mockFindById`, `mockListRepos` to test helpers) |
| 3 | Frontend type check | Build verification | `isSubBlockLevel` covers advisory + warn |
| 4 | Frontend visual | Manual | Badge variants per enforcement level, ConditionBreakdown in post-creation |
| 5 | Backend unit | `enforcement.service.test.ts` | 3 new tests for `dataConfidence` in dry-run |
| 5 | Frontend a11y | Manual | InfoTooltip keyboard-focusable, no `title` attributes |
| 6 | Backend unit | `enforcement.service.test.ts` | 4 new tests for `state` param + ProviderContext |
| 7 | Frontend visual | Manual | Enhanced promotion preview, all-pass tip, edit-aware stale |

## Performance Considerations

- **Phase 6 (merged PRs)**: GitHub API `state=closed` returns ALL closed PRs, not just merged. We filter by `merged_at !== null` client-side. Using `sort=updated&direction=desc` ensures recently-merged PRs come first, reducing wasted payload. The existing `per_page=100` and clamp limit (max 20 PRs evaluated) further mitigate this.
- **Phase 5 (dataConfidence)**: Adding one small object per result is negligible. No DB queries added.

## Known Limitations (Acknowledged, Not Addressed)

- **`sha` field is always empty string**: The GitHub provider's `repo.pull_requests` handler returns enriched objects without `head.sha`. The `dryRunPolicy` cast at line 382 resolves to `''`. This is pre-existing and not worsened by this plan (SHA is not displayed in any UI). A future provider enhancement could propagate `head.sha` from the detail fetch.
- **No server-side simulation persistence**: Results live in React state only. Navigating away loses them. A proper solution requires a new DB table (out of scope). The plan adds session-level improvements (clearing stale results, edit-aware staleness) but not persistence.
- **No partial-progress indicator**: During simulation, the UI shows generic rotating messages ("Fetching recent PRs...", "Evaluating conditions...", "Compiling results..."). There is no live "2 of 8 repos evaluated" counter. Adding this would require streaming progress from the backend (SSE or polling a progress endpoint), which is out of scope for this trust-hardening pass.
- **No skeleton screens during simulation loading**: The UX review recommended replacing the progress bar with skeleton screens. The existing indeterminate progress bar with rotating messages is functional but not premium. This is a polish item for a future pass.
- **No "Shadow Period Report Card"**: The UX review suggested a confidence summary showing what WOULD have happened over the full observation period when a policy reaches promotion readiness. This is a valuable trust feature but requires aggregating historical `wouldHaveBlocked` data across all evaluations — out of scope here.
- **No scheduled simulation digests**: Long-term feature tracked separately.
- **No contradiction detection**: Between dry-run and real evaluations. Long-term feature tracked separately.
- **No server-side promotion guard**: `POST /:id/promote` does not call `checkReadyToPromote()`. The plan adds a frontend-level soft gate for all promotion levels (advisory warning + "Simulate first" CTA). A hard gate was considered but rejected because `dryRunResults` is React state with no persistence — it resets to `null` on every page load, which would lock users out of promotion after any navigation. A server-side guard or server-side simulation persistence could be added in a future hardening pass.
- **Merged-PR sort is by `updated` not `merged_at`**: GitHub API's `sort=updated&direction=desc` orders by last update time, not merge time. PRs with post-merge activity (comments, labels) may float above more recently merged ones. For the `per_page=100` window this is unlikely to cause meaningful data loss.
- **`dataConfidence.failed` error strings not sanitized**: Provider error messages could contain internal paths or URLs. These are shown in an `InfoTooltip` on the frontend. A future pass should sanitize error strings before returning them in the API response.
- **Toggle state resets on panel close**: When the SimulationPanel closes and reopens, the PR state toggle resets to "Open PRs". Users working iteratively with merged PRs must re-select. Lifting toggle state to a parent context or persisting in sessionStorage would fix this but is out of scope.

## Migration Notes

- No database migrations required
- No breaking API changes — all new fields are optional
- `DryRunResult` type change (Phase 5) is backward-compatible (optional field added)
- `ProviderContext` type change (Phase 6) is backward-compatible (optional field added)
- `state` param (Phase 6) defaults to `'open'` — existing behavior unchanged
- Enforcement service refactored to import `DryRunResult` from shared (Phase 5) — reduces type divergence risk

## References

- Triple review findings: `.context/issue-262-reviews.md`
- ProviderContext type: `apps/api/src/modules/integrations/base.provider.ts:3`
- Policy simulation UX plan: `docs/projects/policy-simulation-ux/implementation-plan.md`
- Simulation UX fix log: `docs/projects/policy-simulation-ux/policy-simulation-ux-log.md`
- Phase 6 enforcement plan: `docs/projects/phase-6-enforcement-policies/implementation-plan.md`
- Enforcement service: `apps/api/src/modules/policies/enforcement.service.ts`
- Enforcement tests: `apps/api/src/modules/policies/enforcement.service.test.ts`
- SimulationPanel: `apps/web/src/components/policies/simulation-panel.tsx`
- Policy detail page: `apps/web/src/app/(dashboard)/policies/[id]/page.tsx`
- Policy creation page: `apps/web/src/app/(dashboard)/policies/new/page.tsx`
- Shadow gate report: `apps/web/src/components/deploy-safety/shadow-gate-report.tsx`
- GitHub provider: `apps/api/src/modules/integrations/providers/github.provider.ts`
- Shared types: `packages/shared/src/types/policy.ts`
- API client: `apps/web/src/lib/api-client.ts`
