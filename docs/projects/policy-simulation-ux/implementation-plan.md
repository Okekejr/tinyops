## AI Context Summary

- **Purpose**: Elevate the existing policy dry-run feature from a hidden empty-state button into a persistent, premium simulation experience with a slide-over panel, per-condition violation details, advisory progress indicator, and test-fix-retest loop
- **Use When**: Implementing issue #96 — policy simulation UX improvements
- **Key Components**: PolicyDetailPage, SimulationPanel (new), PromotionProgress (new), enforcement.service.ts dryRunPolicy(), api-client testEvaluatePolicy()
- **Critical Dependencies**: Existing `dryRunPolicy()` method (enforcement.service.ts:225-316), `DryRunResult`/`ConditionEvalResult` types (policy.ts:56-75), existing motion presets and design tokens, `checkReadyToPromote()` logic (policies.service.ts:318-328)
- **Common Patterns**: Framer Motion AnimatePresence/stagger, motion presets (fadeIn, slideUp), CoverageBar animated progress, custom Dialog focus trap, bg-surface-secondary/30 panels, text-2xs for secondary info
- **Related Files**: `.context/business-review-96.md`, `.context/consumer-review-96.md`, `.context/ux-review-96.md`, `.context/audits/2026-05-02-policy-simulation-audit.md`

# Policy Simulation UX — Implementation Plan

## Skills To Be Used

- **manage-tests**: Use when implementing test files in Phase 1 (backend) and Phase 4 (component tests)

## Overview

Issue #96 asks for policy simulation against recent PRs and an advisory progress indicator. Three parallel reviews (business, UX, consumer) revealed that **~90% of the simulation backend already exists** — `dryRunPolicy()`, the `test-evaluate` endpoint, `DryRunResult` types, and basic frontend results display are all shipped.

The problem is UX: the simulation button is buried inside an `evaluations.length === 0` conditional (page.tsx:824) and disappears after the first real evaluation. Results show only pass/fail icons without the per-condition violation data the API already returns. There is no advisory progress indicator and no test-fix-retest loop.

This plan elevates the existing feature into a premium simulation experience: a persistent trigger in the header, a slide-over panel with streaming-style results and expandable violation details, an advisory progress indicator with dual-axis tracking, and CTAs that close the edit-retest loop.

## Current State Analysis

### What Exists
- **Backend `dryRunPolicy()`** (enforcement.service.ts:225-316): 10s timeout, clamped 1-10 PRs, fetches from targeted repos (or all org repos), evaluates conditions via `conditionService.evaluateGroup()`, returns full `conditionResults` per PR including `actualValue` and `message`
- **API endpoint** (policies.controller.ts:146-154): `POST /api/policies/:id/test-evaluate` with optional `{ limit }` body, defaults to `limit=5`
- **Frontend handler** (page.tsx:337-347): `handleDryRun()` calls `apiClient.testEvaluatePolicy(id)` with default limit=5
- **Results display** (page.tsx:841-868): Only inside `evaluations.length === 0` empty state. Shows pass/fail icon + repo + PR number per result. Does NOT show `conditionResults` details
- **Types** (policy.ts:56-75): `DryRunResult` and `ConditionEvalResult` with `condition`, `passed`, `actualValue`, `message` fields
- **Keyboard shortcut** (page.tsx:159): `t` key triggers `handleDryRun()`
- **Screen reader** (page.tsx:921-923): aria-live region announces results
- **Ready to promote**: Binary `readyToPromote` boolean (policies.service.ts:318-328). Requires 7+ days AND 10+ evaluations. No granular progress data surfaced.
- **Policy data already includes**: `advisoryStartedAt`, `evaluationCount`, `passCount`, `failCount`, `errorCount`
- **Bug in `wouldHaveBlocked`**: enforcement.service.ts:301 sets `wouldHaveBlocked: !passed && policy.enforcementLevel === 'block'`. For advisory/warn policies this is always `false`. The frontend cannot use this field for "would have blocked" messaging — it must be fixed in the backend.

### What's Missing (Confirmed by All 3 Reviews)
1. Simulation button only in empty state — disappears forever after first evaluation
2. No per-condition violation details in results UI (API returns them, frontend ignores)
3. No advisory progress indicator (only binary `readyToPromote` flag)
4. No test-fix-retest loop (no edit CTA from results, no re-run after edits, no stale warning)
5. No slide-over panel — results inline in empty state are accidental-feeling
6. Default limit too low (5 PRs in frontend, clamped to 10 in backend)
7. `wouldHaveBlocked` logic inverted for advisory/warn policies

## What We're NOT Doing

- **NOT rebuilding the simulation backend** — `dryRunPolicy()` is production-grade and works correctly (except the one-line `wouldHaveBlocked` fix)
- **NOT adding server-side persistence of simulation results** — React state is sufficient for V1
- **NOT adding WebSocket/SSE streaming** — simulated streaming (stagger animation after API response) for V1
- **NOT adding "test against all repos" fallback** — too risky for rate limits with large orgs
- **NOT adding a progress bar visualization for in-flight simulation** — the API returns all results at once; we stagger them visually on the frontend but don't have real per-PR progress from the server
- **NOT changing the promotion threshold logic** — keeping 7 days + 10 evaluations as-is
- **NOT persisting simulation history across sessions** — V1 limitation acknowledged; results are ephemeral in React state
- **NOT extracting the 927-line PolicyDetailPage into smaller components** — acknowledged as tech debt (22 useState vars) but component extraction is out of scope for this plan

## Implementation Approach

Five phases. Phase 1 (backend) is independently shippable. Phases 2 and 3 (components) are independently shippable as unused components. Phase 4 (integration) depends on Phases 2 and 3 being complete. Phase 5 (hardening) is independently shippable and addresses pre-existing tech debt surfaced by the codebase audit.

1. **Backend tune-up** — Fix `wouldHaveBlocked` bug, increase limits, expose promotion progress data
2. **SimulationPanel component** — Slide-over with backdrop, summary, streaming results, expandable violations, error state
3. **Advisory progress indicator** — Dual-axis progress (days + evaluations) with promotion criteria checklist
4. **Integration into PolicyDetailPage** — Wire everything together, remove old inline results, add trigger button to header, close the retest loop
5. **Hardening: audit debt** — Add Zod validation, fix silent error swallowing, improve type safety, increase repo fetch limit

---

## Phase 1: Backend Tune-Up

### Overview
Fix the `wouldHaveBlocked` logic bug, increase the PR limit from 10 to 20, change frontend default from 5 to 10, and add structured promotion progress data to the policy response.

### Implementation

#### 1. Fix `wouldHaveBlocked` logic
**File**: `apps/api/src/modules/policies/enforcement.service.ts`
**Line 301**: Fix inverted logic — this field should be true when a failing PR *would have been blocked* if the policy were at `block` level (i.e., for advisory and warn policies that fail).

```diff
- wouldHaveBlocked: !passed && policy.enforcementLevel === 'block',
+ wouldHaveBlocked: !passed && policy.enforcementLevel !== 'block',
```

Rationale: For `block`-level policies, failures already ARE blocked — there's nothing hypothetical. For `advisory` and `warn` policies, `wouldHaveBlocked` communicates "this would have been blocked if you promoted to Require."

#### 2. Increase dry-run limit
**File**: `apps/api/src/modules/policies/enforcement.service.ts`
**Line 249**: Change clamp max from 10 to 20

```diff
- const clampedLimit = Math.min(Math.max(limit, 1), 10);
+ const clampedLimit = Math.min(Math.max(limit, 1), 20);
```

#### 3. Add promotion progress to policy response
**File**: `apps/api/src/modules/policies/policies.service.ts`

Add a `getPromotionProgress()` method alongside `checkReadyToPromote()` that returns structured data instead of a boolean:

```typescript
private getPromotionProgress(policy: typeof policies.$inferSelect): {
  daysSinceAdvisory: number;
  daysRequired: number;
  evaluationCount: number;
  evaluationsRequired: number;
  readyToPromote: boolean;
} | null {
  if (policy.enforcementLevel === 'block') return null;
  if (!policy.advisoryStartedAt) return null;

  const daysSinceAdvisory = (Date.now() - new Date(policy.advisoryStartedAt).getTime()) / (1000 * 60 * 60 * 24);
  const evaluationCount = policy.evaluationCount ?? 0;

  return {
    daysSinceAdvisory: Math.floor(daysSinceAdvisory * 10) / 10,
    daysRequired: 7,
    evaluationCount,
    evaluationsRequired: 10,
    readyToPromote: daysSinceAdvisory >= 7 && evaluationCount >= 10,
  };
}
```

Update `findById()` to include `promotionProgress` in the response alongside `readyToPromote`.

#### 4. Add promotion progress type
**File**: `packages/shared/src/types/policy.ts`

```typescript
export interface PromotionProgress {
  daysSinceAdvisory: number;
  daysRequired: number;
  evaluationCount: number;
  evaluationsRequired: number;
  readyToPromote: boolean;
}
```

Update the frontend `PolicyDetail` type alias in page.tsx to include `promotionProgress`.

#### 5. Update frontend API client default
**File**: `apps/web/src/lib/api-client.ts`
**Line 368**: Change default limit from 5 to 10

```diff
- testEvaluatePolicy: (id: string, limit = 5) =>
+ testEvaluatePolicy: (id: string, limit = 10) =>
```

### Tests (TDD)

#### Unit Tests
- `enforcement.service.spec.ts`: Verify `dryRunPolicy()` accepts limit up to 20 and clamps above 20
- `enforcement.service.spec.ts`: Verify `wouldHaveBlocked` is `true` for failing PRs on advisory/warn policies and `false` for block policies
- `policies.service.spec.ts`: Verify `getPromotionProgress()` returns correct progress for:
  - Day 0 with 0 evaluations
  - Day 5 with 6 evaluations (both incomplete)
  - Day 8 with 5 evaluations (days met, evals not)
  - Day 3 with 12 evaluations (evals met, days not)
  - Day 10 with 15 evaluations (both met)
  - `enforcementLevel === 'block'` returns null
  - `enforcementLevel === 'warn'` with `advisoryStartedAt` returns progress (not null)
  - No `advisoryStartedAt` returns null

### Success Criteria

#### Automated Verification
- [ ] `pnpm --filter @tinyops/api test` passes
- [ ] `pnpm --filter @tinyops/shared build` passes (types compile)
- [ ] Linting passes

#### Manual Verification
- [ ] `POST /api/policies/:id/test-evaluate` with `{ limit: 15 }` evaluates up to 15 PRs
- [ ] `GET /api/policies/:id` response includes `promotionProgress` object when policy is advisory or warn
- [ ] Advisory policy dry-run: failing PRs have `wouldHaveBlocked: true`
- [ ] Block policy dry-run: failing PRs have `wouldHaveBlocked: false`

---

## Phase 2: SimulationPanel Component

### Overview
Create a new `SimulationPanel` slide-over component (420px, right edge) with a semi-transparent backdrop, simulation results with a summary card, staggered result rows, expandable per-condition violation details, and proper error/empty states.

### Implementation

#### 1. Create SimulationPanel component
**File**: `apps/web/src/components/policies/simulation-panel.tsx` (new)

**Structure:**
- Semi-transparent backdrop overlay: `fixed inset-0 bg-bg-overlay/30 z-[var(--z-dialog-backdrop)]` — lighter than Dialog's `/60` so page context stays visible. Clicking it closes the panel.
- Fixed-position panel: `fixed right-0 top-0 bottom-0 w-[420px] max-md:w-full max-md:border-l-0 max-md:inset-0 z-[var(--z-dialog)] bg-surface-primary border-l border-edge shadow-xl overflow-y-auto`
- AnimatePresence wrapper for enter/exit
- Escape key closes, backdrop click closes
- Focus trap matching Dialog component pattern (dialog.tsx:48-73)
- Body scroll prevention matching Dialog pattern (dialog.tsx:20-37)
- Focus return: store `document.activeElement` as `triggerRef` when opening, restore focus to it on close (WCAG 2.1 dialog requirement)

**Sections (top to bottom):**

a. **Header** — "Policy Simulation" title + close button (X)
  - `text-sm font-medium text-content-primary`
  - Persistent safety subtext below title: "Safe mode — nothing is posted to GitHub" in `text-2xs text-content-tertiary`. This is NOT a tooltip — it's always visible to build trust for first-time users.
  - Panel title element gets an `id` for `aria-labelledby` reference on the dialog container.

b. **Running state** (when `isRunning` is true) — Shown while API is in-flight
  - Rotating status messages that cycle every 2 seconds: "Fetching recent PRs...", "Evaluating conditions...", "Compiling results..." — cosmetic perceived-progress (API does all work in one call). Respects `prefers-reduced-motion` by showing only the first message statically.
  - Indeterminate progress bar using existing `Progress` component (progress.tsx) with `indeterminate` prop

c. **Error state** (when `!isRunning && !results`) — API call failed
  - AlertCircle icon in `text-warning`
  - "Simulation failed" heading
  - "This usually means your GitHub connection needs attention, or the targeted repos have rate limit issues." guidance text
  - "Try again" button (secondary, calls `onRerun`)
  - "Check integrations" link to `/integrations`
  - Do NOT rely solely on the toast — the panel must show an inline error state

d. **Summary card** (after results arrive) — Pass/fail counts with segmented bar and enforcement-aware messaging
  - Segmented bar: green segment (passed/total width) + red segment (failed/total width)
  - `h-2 rounded-full overflow-hidden flex` container
  - Inner divs with `bg-success` and `bg-danger` at proportional widths
  - Animated width using `motion.div` with `timing.enter`
  - Text below: "{passed} passed, {failed} failed"
  - **Enforcement-level-aware messaging** (uses the now-fixed `wouldHaveBlocked` data from Phase 1):
    - Advisory: "If this were Require, {wouldBlock} PRs would have been blocked"
    - Warn: "{failed} PRs would show a warning"
    - Block: "{failed} PRs would be blocked"
  - Timeout warning if `results.timeout`: "Simulation timed out — some repos may have many PRs. Showing partial results."
  - **All-pass state**: When every PR passes, show summary text: "All {total} PRs would pass this policy" with a subtle success tint (`bg-success/5 border-success/20`) on the summary card. Show the first 3 passing results expanded (not collapsed) so the user sees the check ran meaningfully.
  - **All-fail state**: When every PR fails, show: "Every recent PR would violate this policy. Review your conditions." with `bg-danger/5 border-danger/20` tint on the card.
  - **Visual completion signal**: On completion, briefly flash the summary card border with `glow-accent` animation (one pulse, 400ms) so sighted users notice the transition from running to complete. Respects `prefers-reduced-motion`.

e. **Results list** — Staggered reveal of per-PR results
  - Use variant-based stagger: parent `motion.div` with `staggerContainer.variants` (initial/animate), children with `staggerItem.variants`. This uses the existing variant propagation pattern from motion.tsx:79-92.
  - **Failing PRs first**, expanded by default with condition breakdown
  - **Passing PRs after** with threshold: if ≤3 passing, show inline expanded. If >3, show first 2 and collapse rest behind "+N more" toggle.
  - Each result row:
    - Pass/fail icon (Check/X with text-success/text-danger)
    - Repo name (`text-xs font-medium text-content-primary`)
    - PR number (`text-2xs text-content-tertiary`)
    - PR title (`text-2xs text-content-tertiary truncate`)
    - "would block" badge if `wouldHaveBlocked` is true (existing pattern from EvaluationRow line 88-92)
  - **Failing row expanded section**: per-condition breakdown via `ConditionBreakdown`

f. **Empty state** (results.length === 0) — No PRs found
  - Clock icon
  - "No recent PRs to test against"
  - If `repos.length > 0`: show targeted repo names as badges, "Push a PR to one of these repos, then simulate again."
  - If `repos.length === 0` (policy targets all repos): "No open PRs found across your repositories. Push a PR, then simulate again."

g. **Stale results banner** — shown when results exist and `simulatedAt` is older than 15 minutes
  - Subtle amber banner: `bg-warning/5 border-warning/20 rounded-lg px-3 py-2`
  - Text: "Results from {relativeTime}. Run again for current data." with inline "Run again" text button.
  - Track `simulatedAt` timestamp in component state, set when results arrive.

h. **Footer actions** (after results complete)
  - "Run again" button (secondary, calls onRerun). Disabled when `isRunning` is true.
  - "Adjust conditions" button (ghost, only shown when failures > 0, calls onEditConditions)
  - "Dismiss" button (ghost, calls onClose)

**Props interface:**
```typescript
interface SimulationPanelProps {
  open: boolean;
  onClose: () => void;
  policyId: string;
  policyName: string;
  enforcementLevel: EnforcementLevel;
  repos: string[];
  results: DryRunResult | null;
  isRunning: boolean;
  onRerun: () => void;
  onEditConditions: () => void;
}
```

**Motion design:**
- Backdrop: `initial={{ opacity: 0 }}` → `animate={{ opacity: 1 }}` with `timing.enter`
- Panel enter: `initial={{ x: '100%' }}` → `animate={{ x: 0 }}` with `timing.springGentle` (existing preset: `{ type: 'spring', bounce: 0.15, duration: 0.4 }`) for a more physical, premium feel
- Panel exit: `exit={{ x: '100%' }}` with `timing.exit`
- Results: variant-based `staggerContainer` + `staggerItem` from motion.tsx
- Summary card: `fadeIn` preset after results arrive
- Respect `useReducedMotion()` — set all transition durations to 0, skip stagger

**Accessibility:**
- `role="dialog"` + `aria-modal="true"` + `aria-labelledby="simulation-panel-title"` (points to header text element)
- Focus trap (reuse Dialog pattern from dialog.tsx:48-73)
- Focus return: store `document.activeElement` before opening, restore on close
- Escape key closes
- `aria-live="polite"` region for completion announcement
- All buttons keyboard-accessible with `min-h-[44px]` on mobile (`max-md:min-h-[44px]`)
- `prefers-reduced-motion` respected via `useReducedMotion`

#### 2. Create ConditionBreakdown sub-component
**File**: `apps/web/src/components/policies/simulation-panel.tsx` (inline, not a separate file)

Renders the per-condition detail for a failing PR. Defensive: guards against undefined/null `conditionResults`.

```tsx
function ConditionBreakdown({ conditions }: { conditions?: ConditionEvalResult[] }) {
  if (!conditions) return null;
  const failed = conditions.filter((c) => !c.passed);
  if (failed.length === 0) return null;

  return (
    <div className="mt-2 space-y-1 rounded-lg bg-surface-secondary/30 px-3 py-2">
      {failed.map((c, i) => (
        <div key={`${c.condition.provider}:${c.condition.check}:${i}`} className="flex items-center gap-2 text-2xs">
          <X className="h-3 w-3 text-danger shrink-0" />
          <span className="text-content-secondary">{c.condition.check}:</span>
          <span className="font-mono text-content-primary">{String(c.actualValue ?? 'N/A')}</span>
          <span className="text-content-tertiary">{c.message}</span>
        </div>
      ))}
    </div>
  );
}
```

The `message` field from `ConditionEvalResult` is produced by `conditionService.evaluateGroup()` and contains human-readable text like "Value 47 exceeds threshold 20" or "expected >= 2". The `condition.check` field (e.g., "pr.reviewers", "pr.files_changed") provides the label. Combined, they give: `pr.reviewers: 1 expected >= 2`.

Key: Uses `${c.condition.provider}:${c.condition.check}` as a stable key instead of array index. Guards against `null` actualValue with `?? 'N/A'`. Guards against undefined `conditions` prop.

### Tests (TDD)

#### Unit Tests
- SimulationPanel renders running state with rotating status messages
- SimulationPanel renders error state with retry button when `!isRunning && !results`
- SimulationPanel renders summary card with correct pass/fail counts
- Summary card shows enforcement-aware messaging (advisory/warn/block have different text)
- All-pass state: summary shows success tint, first 3 results expanded
- All-fail state: summary shows danger tint with "review conditions" messaging
- Failing PRs render expanded with condition breakdown
- Passing PRs: ≤3 shown inline, >3 collapsed with "+N more"
- Empty state renders "all repos" messaging when repos is empty array
- Empty state renders repo badges when repos has items
- "would block" badge shows for advisory/warn policies (not block)
- Timeout warning displays when `results.timeout` is true
- Stale results banner appears when simulatedAt > 15 minutes
- onClose fires on Escape key
- onClose fires on backdrop click
- onRerun fires on "Run again" click (disabled during isRunning)
- onEditConditions fires on "Adjust conditions" click
- ConditionBreakdown handles undefined conditionResults gracefully
- Focus returns to trigger element on close

### Success Criteria

#### Automated Verification
- [ ] `pnpm --filter @tinyops/web build` passes (component compiles)
- [ ] Component tests pass
- [ ] TypeScript strict mode passes

#### Manual Verification
- [ ] Panel slides in from right with spring animation, backdrop fades in
- [ ] Panel slides out on close/escape/backdrop click
- [ ] Running state shows rotating messages
- [ ] Error state shows inline retry + integrations link when API fails
- [ ] Results appear with stagger animation
- [ ] Failing PRs show expanded condition details
- [ ] Passing PRs: ≤3 inline, >3 collapsed
- [ ] Summary segmented bar proportions match pass/fail ratio
- [ ] All-pass shows success tint + expanded results
- [ ] All-fail shows danger tint + guidance
- [ ] Completion flash on summary card border
- [ ] Empty state shows correct messaging for targeted vs all repos
- [ ] Stale banner shows after 15 minutes
- [ ] Focus is trapped inside panel when open
- [ ] Focus returns to trigger on close
- [ ] Body scroll is prevented when panel is open
- [ ] Panel is full-width on mobile (below md breakpoint)
- [ ] Touch targets ≥44px on mobile

---

## Phase 3: Advisory Progress Indicator

### Overview
Create a `PromotionProgress` component that shows dual-axis progress toward promotion eligibility (days elapsed + evaluation count) with a criteria checklist, contextual explanation, and a CTA to simulate.

### Implementation

#### 1. Create PromotionProgress component
**File**: `apps/web/src/components/policies/promotion-progress.tsx` (new)

**Placement**: Below stat cards, above tabs on the policy detail page. Visible when `enforcementLevel !== 'block'` AND `!readyToPromote` AND `promotionProgress` exists (includes both advisory and warn policies — matching backend semantics).

**Layout:**

```
+--------------------------------------------------+
| Promotion progress           6 of 10 evaluations |
| [===========-----------]                         |
|                                                  |
| [v] 7+ days observing (12 days)                 |
| [~] 10+ evaluations (6 of 10)                   |
|                                                  |
| ~2 weeks at current pace                         |
| [Simulate to verify your conditions]             |
|                                                  |
| After enough observation, you can promote this   |
| policy to actively warn or block PRs.            |
+--------------------------------------------------+
```

**Props:**
```typescript
interface PromotionProgressProps {
  daysSinceAdvisory: number;
  daysRequired: number;
  evaluationCount: number;
  evaluationsRequired: number;
  onSimulate: () => void;
}
```

**Design details:**
- Container: `rounded-xl border border-edge bg-surface-secondary/30 p-4 mb-6`
- Progress bar: Use `motion.div` animated width like `CoverageBar` pattern — `h-2 rounded-full bg-accent` inside `bg-surface-secondary` track
- Progress is based on evaluations (the bottleneck for low-volume teams), capped at 100%
- Header row: "Promotion progress" left, "X of Y evaluations" right, both `text-xs`
- Criteria checklist: Two items with status dots
  - Met (green dot, `bg-success`): `text-content-tertiary` text
  - In progress (amber dot, `bg-warning`): `text-content-secondary font-medium` text
  - Not started (gray dot, `bg-content-tertiary/30`): `text-content-tertiary` text
  - Format: "7+ days observing ({actual} days)" and "10+ evaluations ({actual} of 10)"
- **Projection with guardrails**:
  - If `evaluationCount === 0`: Show "Waiting for first evaluation"
  - If `evaluationCount < 3` OR `daysSinceAdvisory < 2`: Show "Collecting data..." (not enough history for a meaningful projection)
  - Otherwise: Calculate `remainingEvals / evalsPerWeek * 7` and show "~X weeks at current pace" or "~X days at current pace"
  - Cap display at "10+ weeks" to avoid demoralizing numbers like "~35 weeks" for very low-volume teams
- **Simulate CTA**: Use `Button variant="secondary" size="sm"` with Play icon (matches header Simulate button for consistency), not a text link
- **Explanation text** at bottom: "After enough observation, you can promote this policy to actively warn or block PRs." in `text-2xs text-content-tertiary`. This helps first-time users understand what promotion means without requiring a separate tooltip or help link.
- Animation: `initial={{ opacity: 0, y: -4 }}` → `animate={{ opacity: 1, y: 0 }}` on mount
- Progress bar: `initial={{ width: 0 }}` → `animate={{ width: percentage }}` with `duration: 0.4, ease: 'easeOut'`
- Reduced motion: `useReducedMotion()` — set duration to 0

#### 2. Transition to promotion banner
When `readyToPromote` becomes true, the PromotionProgress component should not render (the existing promotion banner at page.tsx:591-609 handles that state). Use `AnimatePresence` in the parent to crossfade between PromotionProgress (exit) and the promotion banner (enter).

### Tests (TDD)

#### Unit Tests
- Renders with correct day count and evaluation count
- Progress bar width matches evaluation percentage
- Green dot shown for met criteria
- Amber dot shown for in-progress criteria
- Projection shows "Waiting for first evaluation" when evaluationCount is 0
- Projection shows "Collecting data..." when evaluationCount < 3 or daysSinceAdvisory < 2
- Projection calculates correctly for sufficient data (e.g., 5 evals in 7 days → ~0.71/day → need 5 more → ~7 days)
- Projection caps at "10+ weeks" for very slow rates
- onSimulate fires when Button CTA clicked
- Does not render when enforcementLevel is 'block'
- Does not render when readyToPromote is true
- Renders for both advisory AND warn enforcement levels
- Explanation text is visible

### Success Criteria

#### Automated Verification
- [ ] `pnpm --filter @tinyops/web build` passes
- [ ] Component tests pass

#### Manual Verification
- [ ] Progress bar animates on page load
- [ ] Criteria checklist shows correct green/amber states
- [ ] Projection text updates based on real evaluation rate
- [ ] Projection shows "Collecting data..." for very new policies
- [ ] Projection caps at reasonable numbers
- [ ] "Simulate" Button CTA opens the simulation panel
- [ ] Component disappears when promotion criteria are fully met
- [ ] Explanation text visible at bottom of card
- [ ] Reduced motion: no animation, instant render

---

## Phase 4: Wire Into PolicyDetailPage

### Overview
Integrate SimulationPanel and PromotionProgress into the policy detail page. Add the persistent "Simulate" button to the header. Remove the old inline dry-run UI from the empty state. Connect the edit-retest loop with a re-simulate prompt after edits. Guard keyboard shortcuts against duplicate calls and panel state conflicts.

### Implementation

#### 1. Add state for simulation panel
**File**: `apps/web/src/app/(dashboard)/policies/[id]/page.tsx`

Add new state:
```typescript
const [showSimulation, setShowSimulation] = useState(false);
```

#### 2. Update handleDryRun to open panel with guard
Replace the existing `handleDryRun` (page.tsx:337-347). Add guard against duplicate calls when already running:

```typescript
const handleDryRun = async () => {
  if (dryRunning) return;
  setShowSimulation(true);
  setDryRunning(true);
  setDryRunResults(null);
  try {
    const result = await apiClient.testEvaluatePolicy(id);
    setDryRunResults(result);
  } catch (e) {
    toast.error('Could not test this policy. Check your GitHub connection.');
  } finally {
    setDryRunning(false);
  }
};
```

The `if (dryRunning) return` guard prevents duplicate API calls from keyboard shortcut `t` being pressed while a simulation is in-flight.

#### 3. Update keyboard shortcut handler
**Location**: page.tsx:159

Update the `t` key handler to respect panel state:

```typescript
if (e.key === 't' && !e.metaKey && !e.ctrlKey && !e.shiftKey) {
  e.preventDefault();
  if (showSimulation && !dryRunning) {
    setShowSimulation(false);
  } else {
    handleDryRun();
  }
}
```

Behavior: `t` opens panel and runs simulation. If panel is already open and not running, `t` closes it (toggle). If panel is open and running, `t` is a no-op (the `dryRunning` guard in `handleDryRun` catches this).

Add `showSimulation` and `dryRunning` to the useEffect dependency list (page.tsx:168) and remove the eslint-disable comment to prevent stale closures.

#### 4. Add "Simulate" button to header
**Location**: page.tsx, inside the sticky header div (lines 407-436), between the policy identity section and the Active/Paused toggle.

```tsx
<div className="flex items-center gap-2 shrink-0">
  <Tooltip content="Test this policy against recent PRs (t)">
    <Button variant="secondary" size="sm" onClick={handleDryRun} disabled={dryRunning} loading={dryRunning}>
      <Play className="h-3.5 w-3.5" />
      Simulate
    </Button>
  </Tooltip>
  <button onClick={handleToggle} className={cn(/* existing toggle styles */)}>
    {policy.isActive ? 'Active' : 'Paused'}
  </button>
</div>
```

The Simulate button is shown for ALL enforcement levels (advisory, warn, block) and ALL states (active, paused). Simulation works on paused policies since `dryRunPolicy()` doesn't check `isActive` — it's a safe read-only operation.

#### 5. Add PromotionProgress between stats and banners
**Location**: page.tsx, after the stats grid (line 469) and before the health banners (line 471).

Use `enforcementLevel !== 'block'` (NOT `isObserveMode`) to match backend semantics — both advisory and warn policies can be promoted:

```tsx
{/* Advisory/Warn Progress Indicator */}
{policy.enforcementLevel !== 'block' && policy.isActive && !policy.readyToPromote && policy.promotionProgress && (
  <PromotionProgress
    daysSinceAdvisory={policy.promotionProgress.daysSinceAdvisory}
    daysRequired={policy.promotionProgress.daysRequired}
    evaluationCount={policy.promotionProgress.evaluationCount}
    evaluationsRequired={policy.promotionProgress.evaluationsRequired}
    onSimulate={handleDryRun}
  />
)}
```

#### 6. Add SimulationPanel to page
**Location**: page.tsx, after the Tabs component (line 918), before the sr-only div.

```tsx
<SimulationPanel
  open={showSimulation}
  onClose={() => setShowSimulation(false)}
  policyId={id}
  policyName={policy.name}
  enforcementLevel={policy.enforcementLevel}
  repos={repos}
  results={dryRunResults}
  isRunning={dryRunning}
  onRerun={handleDryRun}
  onEditConditions={() => {
    setShowSimulation(false);
    startEditing();
    setActiveTab('overview');
  }}
/>
```

Note on "Adjust conditions" context loss: the panel closes when entering edit mode. This is a deliberate V1 tradeoff — a minimized panel state would add significant complexity. To mitigate, the retest prompt (step 9 below) re-opens the panel after saving, completing the loop. The user sees failures → edits → saves → prompted to re-simulate → sees updated results.

#### 7. Remove old inline dry-run UI from empty state
**Location**: page.tsx:831-868

Replace the old dry-run button and results in the evaluations empty state:

```tsx
{evaluations.length === 0 ? (
  <div className="text-center py-12">
    <Clock className="h-8 w-8 text-content-tertiary mx-auto mb-3" />
    <p className="text-sm text-content-secondary">No checks yet</p>
    <p className="text-xs text-content-tertiary mt-1 mb-4">
      This policy will evaluate the next time a PR is pushed to {repoSummary}.
    </p>
    <Button variant="secondary" size="sm" onClick={handleDryRun} disabled={dryRunning} loading={dryRunning}>
      <Play className="h-3.5 w-3.5" />
      Simulate against recent PRs
    </Button>
  </div>
) : (
  evaluations.map((e) => (
    <EvaluationRow key={e.id} evaluation={e} isObserveMode={isObserveMode} />
  ))
)}
```

#### 8. Update screen reader announcement
Update the aria-live region (page.tsx:921-923):

```tsx
<div className="sr-only" aria-live="polite">
  {showSimulation && dryRunResults && `Simulation complete: ${dryRunResults.summary.passed} of ${dryRunResults.summary.total} passed`}
</div>
```

#### 9. Update PolicyDetail type
**Location**: page.tsx:37

```diff
- type PolicyDetail = Policy & { readyToPromote: boolean };
+ type PolicyDetail = Policy & { readyToPromote: boolean; promotionProgress: PromotionProgress | null };
```

Import `PromotionProgress` type from `@tinyops/shared`.

#### 10. Close the retest loop: clear results + prompt after edit save
**Location**: page.tsx, inside `handleSaveEdit`, inside the try block after `toast.success('Policy updated')` (line 323):

```typescript
setDryRunResults(null);
toast.success('Policy updated. Simulate again to verify your changes.', {
  duration: 8000,
  action: {
    label: 'Simulate',
    onClick: () => handleDryRun(),
  },
});
```

The `duration: 8000` gives users 8 seconds to read and click the action button (Sonner's default ~4s is too short for action toasts).

This replaces the plain `toast.success('Policy updated')`. The toast includes an action button that triggers simulation, closing the test-fix-retest loop. The user flow becomes: simulate → see failures → click "Adjust conditions" → edit → save → toast prompts "Simulate again to verify" → one-click re-simulation → see updated results.

#### 11. Re-fetch promotionProgress after save
**Location**: page.tsx, inside `handleSaveEdit`, inside the try block. Update the existing line that preserves stale readyToPromote:

```diff
- setPolicy({ ...updated, readyToPromote: policy.readyToPromote } as PolicyDetail);
+ const fresh = await apiClient.getPolicy(id);
+ setPolicy(fresh as PolicyDetail);
```

This re-fetches the full policy (including fresh `readyToPromote` and `promotionProgress`) instead of spreading stale values from the old policy state.

Apply the same re-fetch pattern in `handleToggle` and `handlePromote`:

**`handleToggle`** (page.tsx:252-267): Keep the optimistic flip for instant feedback, but replace the API response spread with a re-fetch:
```diff
  try {
    const updated = wasActive
      ? await apiClient.deactivatePolicy(id)
      : await apiClient.activatePolicy(id);
-   setPolicy({ ...updated, readyToPromote: policy.readyToPromote } as PolicyDetail);
-   setLastModified(updated.updatedAt);
+   const fresh = await apiClient.getPolicy(id);
+   setPolicy(fresh as PolicyDetail);
+   setLastModified(fresh.updatedAt);
  }
```

**`handlePromote`** (page.tsx:238-250): Same pattern:
```diff
    const updated = await apiClient.promotePolicy(id);
-   setPolicy({ ...updated, readyToPromote: false } as PolicyDetail);
-   setLastModified(updated.updatedAt);
+   const fresh = await apiClient.getPolicy(id);
+   setPolicy(fresh as PolicyDetail);
+   setLastModified(fresh.updatedAt);
```

Note: This adds one extra lightweight GET per toggle/promote action. The optimistic flip in `handleToggle` still provides instant visual feedback — the re-fetch overwrites with identical data (no flicker) while ensuring `promotionProgress` is fresh.

### Tests (TDD)

#### Unit Tests
- PolicyDetailPage renders "Simulate" button in header
- Simulate button is visible for all enforcement levels (advisory, warn, block)
- Simulate button is visible for paused policies
- Clicking "Simulate" opens SimulationPanel
- `t` key opens SimulationPanel when closed
- `t` key closes SimulationPanel when open and not running
- `t` key is no-op when simulation is running
- `handleDryRun` guards against duplicate calls when `dryRunning` is true
- PromotionProgress renders for advisory AND warn policies that aren't ready to promote
- PromotionProgress does NOT render for block-level policies
- PromotionProgress does NOT render when readyToPromote is true
- SimulationPanel "Adjust conditions" switches to Rules tab in edit mode
- Saving edits clears stale dryRunResults and shows toast with "Simulate" action
- Saving edits re-fetches fresh policy data (not stale readyToPromote)
- Empty state in Check History tab shows simulate button

#### Integration Tests
- Full flow: open panel → results load → view failures → click "Adjust conditions" → edit → save → toast shows "Simulate again" → click toast action → panel opens with new results
- Full flow: advisory policy → see progress indicator → simulate → see results in panel
- Full flow: promote policy → PromotionProgress disappears → promotion banner appears

### Success Criteria

#### Automated Verification
- [ ] `pnpm --filter @tinyops/web build` passes
- [ ] `pnpm --filter @tinyops/api build` passes
- [ ] All tests pass
- [ ] TypeScript strict mode passes
- [ ] ESLint passes

#### Manual Verification
- [ ] "Simulate" button visible in header for all policies (advisory, warn, block, active, paused)
- [ ] Clicking "Simulate" opens slide-over panel from right with backdrop
- [ ] Panel shows running state with rotating messages during API call
- [ ] Panel shows error state with retry when API fails
- [ ] Panel shows summary card with segmented bar and enforcement-aware messaging after results
- [ ] Failing PRs expanded with per-condition violation details
- [ ] Passing PRs: ≤3 inline, >3 collapsed
- [ ] All-pass state: success tint, first 3 expanded
- [ ] "Adjust conditions" closes panel, opens Rules tab in edit mode
- [ ] Saving edits shows toast with "Simulate" action button
- [ ] Clicking toast "Simulate" re-opens panel with fresh results
- [ ] "Run again" re-triggers simulation in panel
- [ ] Advisory AND warn progress indicator shows between stats and banners
- [ ] Progress indicator shows explanation text
- [ ] Projection has guardrails (collecting data, capped at 10+ weeks)
- [ ] Progress bar animates correctly
- [ ] Criteria checklist shows green/amber dots
- [ ] `t` key toggles simulation panel (open/close)
- [ ] `t` key does nothing when simulation is in-flight
- [ ] Escape key closes panel
- [ ] Backdrop click closes panel
- [ ] Focus returns to trigger button on close
- [ ] Panel is full-width on mobile (below md breakpoint)
- [ ] Touch targets ≥44px on mobile
- [ ] Reduced motion: all animations instant
- [ ] Re-fetch after save: promotionProgress updates without page reload

---

## Phase 5: Hardening — Audit Debt Cleanup

### Overview
Address 6 pre-existing issues surfaced by the codebase audit in the files this plan touches. These are not new bugs introduced by the plan — they are tech debt that should be fixed while we're already modifying these files. See `.context/audits/2026-05-02-policy-simulation-audit.md` for full audit report.

### Implementation

#### 1. Add Zod validation to test-evaluate request body
**File**: `apps/api/src/modules/policies/policies.controller.ts`
**Line 150**: The `test-evaluate` endpoint accepts `body: { limit?: number }` with no validation. A string, negative number, or object passes through silently — `Math.min/Math.max` clamping handles it but returns no validation error.

Add a Zod schema:

```typescript
import { z } from 'zod';

const testEvaluateSchema = z.object({
  limit: z.number().int().min(1).max(20).optional().default(10),
});

@Post(':id/test-evaluate')
async testEvaluate(
  @Req() req: AuthenticatedRequest,
  @Param('id') id: string,
  @Body() body: Record<string, unknown>,
) {
  const { limit } = testEvaluateSchema.parse(body);
  await this.policiesService.findById(id, req.user.orgId);
  return this.enforcementService.dryRunPolicy(req.user.orgId, id, limit);
}
```

This replaces the silent clamping in `dryRunPolicy()` (enforcement.service.ts:249) with proper validation at the controller level. Invalid input now returns a 400 with a clear error instead of silently clamping. Keep the clamp in `dryRunPolicy()` as a defense-in-depth safety net.

#### 2. Replace silent catch on getGitHubRepos with visible degradation
**File**: `apps/web/src/app/(dashboard)/policies/[id]/page.tsx`
**Line 203-205**: Empty `.catch(() => {})` silently swallows errors fetching the repo list. If this fails, `knownRepos` stays empty and the "not accessible" repo warnings (lines 715-720) never trigger.

Add state to track the failure and show visible degradation:

```typescript
const [reposFetchFailed, setReposFetchFailed] = useState(false);

// In the useEffect:
apiClient.getGitHubRepos({ perPage: 100 })
  .then((res) => setKnownRepos(res.repos.map((r) => r.fullName)))
  .catch(() => setReposFetchFailed(true));
```

In the Scope section of the Rules tab (around line 714), if `reposFetchFailed` is true and `repos.length > 0`, show a subtle warning:

```tsx
{reposFetchFailed && repos.length > 0 && (
  <p className="text-2xs text-content-tertiary mt-2">
    Could not verify repo access. Accessibility warnings may be missing.
  </p>
)}
```

#### 3. Fix double type casting in evaluation inserts
**File**: `apps/api/src/modules/policies/enforcement.service.ts`
**Lines 97, 123, 207**: Error/timeout/circuit-breaker evaluation rows use `conditionResults: [] as unknown as Record<string, unknown>` — a double cast that bypasses TypeScript.

Replace with properly typed empty arrays that match the JSONB column expectation:

```diff
- conditionResults: [] as unknown as Record<string, unknown>,
+ conditionResults: [] as ConditionEvalResult[],
```

If the Drizzle JSONB column type requires `Record<string, unknown>`, add a helper:

```typescript
function emptyConditionResults(): unknown {
  return [] satisfies ConditionEvalResult[];
}
```

This preserves the empty array behavior while removing the unsafe double cast.

#### 4. Increase getOrgRepos limit for "all repos" dry-runs
**File**: `apps/api/src/modules/policies/enforcement.service.ts`
**Line 320**: `getOrgRepos()` calls `listRepos(orgId, 'github', { perPage: 30 })` — only fetches the first 30 repos. Orgs with 50+ repos get incomplete dry-run coverage when a policy targets "all repos."

```diff
- const result = await this.integrationsService.listRepos(orgId, 'github', { perPage: 30 });
+ const result = await this.integrationsService.listRepos(orgId, 'github', { perPage: 100 });
```

Increase to 100. The dry-run already has a PR count limit and 10-second deadline, so fetching more repos doesn't risk runaway execution — it just means the PR scan covers more repos before hitting either limit.

#### 5. Make findById orgId parameter required
**File**: `apps/api/src/modules/policies/policies.service.ts`
**Line 82**: `findById(id: string, orgId?: string)` — the optional `orgId` creates IDOR risk if any caller forgets to pass it. Currently all controller call sites pass `orgId`, but the optional signature is a footgun.

```diff
- async findById(id: string, orgId?: string) {
-   const conditions = orgId
-     ? and(eq(policies.id, id), eq(policies.orgId, orgId))
-     : eq(policies.id, id);
+ async findById(id: string, orgId: string) {
+   const conditions = and(eq(policies.id, id), eq(policies.orgId, orgId));
```

Update all internal call sites that currently omit `orgId` to pass it explicitly. The `update()` method (line 120) calls `findById(id)` without orgId — this must be updated to receive `orgId` from the controller.

#### 6. Add per-fetch timeout to dryRunPolicy condition data fetching
**File**: `apps/api/src/modules/policies/enforcement.service.ts`
**Lines 283-291**: The `Promise.allSettled()` block that fetches condition data has no per-call timeout. A single slow GitHub API call can consume most of the 10-second deadline, causing the overall operation to exceed its target duration.

Add a per-fetch timeout wrapper:

```typescript
const FETCH_TIMEOUT_MS = 3000;

async function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  const timeout = new Promise<never>((_, reject) =>
    setTimeout(() => reject(new Error('Fetch timeout')), ms),
  );
  return Promise.race([promise, timeout]);
}

// Inside the Promise.allSettled block:
await Promise.allSettled([...uniqueChecks].map(async (key) => {
  const [provider, check] = key.split(':');
  try {
    const data = await withTimeout(
      this.integrationsService.fetchData(orgId, provider, check, { repo: pr.repo, prNumber: pr.number }),
      FETCH_TIMEOUT_MS,
    );
    dataMap.set(key, data);
  } catch {
    dataMap.set(key, null);
  }
}));
```

This caps any single `fetchData()` call at 3 seconds. Combined with the 10-second overall deadline, this ensures the dry-run completes in a predictable time window.

### Tests (TDD)

#### Unit Tests
- `policies.controller.spec.ts`: Verify test-evaluate rejects `{ limit: "abc" }` with 400
- `policies.controller.spec.ts`: Verify test-evaluate rejects `{ limit: -5 }` with 400
- `policies.controller.spec.ts`: Verify test-evaluate accepts `{ limit: 15 }` and passes it through
- `policies.controller.spec.ts`: Verify test-evaluate uses default 10 when limit omitted
- `enforcement.service.spec.ts`: Verify per-fetch timeout fires at 3 seconds
- `enforcement.service.spec.ts`: Verify `getOrgRepos()` requests up to 100 repos
- `policies.service.spec.ts`: Verify `findById()` requires orgId (TypeScript compiler enforces this)

### Success Criteria

#### Automated Verification
- [ ] `pnpm --filter @tinyops/api test` passes
- [ ] `pnpm --filter @tinyops/api build` passes
- [ ] `pnpm --filter @tinyops/web build` passes
- [ ] TypeScript strict mode passes (no `as unknown as` double casts remain in enforcement.service.ts)
- [ ] ESLint passes

#### Manual Verification
- [ ] `POST /api/policies/:id/test-evaluate` with `{ limit: "abc" }` returns 400 validation error
- [ ] `POST /api/policies/:id/test-evaluate` with no body uses limit=10
- [ ] Policy detail page shows "Could not verify repo access" when GitHub API is unreachable
- [ ] Dry-run on "all repos" policy for org with 50+ repos covers more than 30 repos
- [ ] Dry-run completes within 12 seconds even when GitHub API is slow

---

## Testing Strategy

Tests are integrated into each phase above (TDD). Summary:

- **Phase 1**: Backend unit tests for limit change, `wouldHaveBlocked` fix, and promotion progress
- **Phase 2**: Component tests for SimulationPanel rendering, states (running/error/empty/results/stale), interactions, accessibility
- **Phase 3**: Component tests for PromotionProgress rendering, projection guardrails, calculations
- **Phase 4**: Integration tests for the full wired-up flows including the retest loop
- **Phase 5**: Backend unit tests for Zod validation, fetch timeout, repo limit; frontend test for degraded repo fetch state

## Performance Considerations

- **No new API endpoints** — reuses existing `test-evaluate` and `getPolicy` endpoints
- **One additional API call per save** — `handleSaveEdit` now re-fetches the policy to get fresh `promotionProgress`. This is a single lightweight GET that was already being made on page load.
- **No new database queries** — promotion progress is calculated from existing policy fields
- **Panel render**: AnimatePresence ensures unmounted when closed (no hidden DOM overhead)
- **Stagger animation**: Only visual — all results are already in memory from the single API response
- **Progress bar**: GPU-compositable (transform/opacity only via framer-motion)
- **Backdrop**: Lightweight CSS overlay, no blur (unlike Dialog which uses backdrop-blur-sm)
- **Per-fetch timeout** (Phase 5): 3-second cap on individual `fetchData()` calls ensures dry-run completes predictably even when GitHub API is slow
- **Repo limit increase** (Phase 5): `getOrgRepos()` now fetches up to 100 repos (was 30). The dry-run's PR limit and 10-second deadline still cap total work — more repos just means better coverage before hitting those limits

## References

- Issue: #96
- Business review: `.context/business-review-96.md`
- Consumer review: `.context/consumer-review-96.md`
- UX review: `.context/ux-review-96.md`
- Existing dry-run backend: `apps/api/src/modules/policies/enforcement.service.ts:225-316`
- `wouldHaveBlocked` bug: `apps/api/src/modules/policies/enforcement.service.ts:301`
- Existing policy detail page: `apps/web/src/app/(dashboard)/policies/[id]/page.tsx`
- Motion presets: `apps/web/src/components/ui/motion.tsx`
- CoverageBar reference: `apps/web/src/components/policies/coverage-bar.tsx`
- Progress component: `apps/web/src/components/ui/progress.tsx`
- Dialog focus-trap pattern: `apps/web/src/components/ui/dialog.tsx:48-73`
- Dialog focus-return pattern: `apps/web/src/components/ui/dialog.tsx:20-37`
- Design tokens: `apps/web/tailwind.config.ts`, `apps/web/src/app/globals.css`
- Codebase audit: `.context/audits/2026-05-02-policy-simulation-audit.md`
- Zod validation pattern: `packages/shared/src/validation/policy-schema.ts`
- Condition service (fail-open behavior): `apps/api/src/modules/engine/condition.service.ts:32-42`
