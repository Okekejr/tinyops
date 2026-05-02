## AI Context Summary

- **Purpose**: Enhance the existing Protection Score from simple pack-activation percentage to a 5-factor weighted algorithm with rich UI breakdown, contextual improvement suggestions, cold-start handling, and score change notifications
- **Use When**: Implementing issue #127 — Protection Score enhancement
- **Key Components**: `analytics.service.ts`, `protection-score.tsx`, `score-breakdown.tsx`, `health-score-gauge.tsx`, `DashboardSummary` type, new `score-factor-bar.tsx`, new `score-improvement-card.tsx`, new `sheet.tsx`
- **Critical Dependencies**: Existing `getDashboardSummary()` method, `PACK_REGISTRY`, `rules` table, `executions` table, `policies` table, `integrations` table
- **Common Patterns**: Framer Motion spring animations, GSAP counters/reveals, `usePoll` hook for data fetching, localStorage for client state, Tailwind design tokens (`bg-surface-secondary`, `border-edge`, `text-accent`, `glow-accent`)
- **Related Files**: `packages/shared/src/types/analytics.ts`, `packages/shared/src/constants/packs.ts`, `apps/web/src/hooks/use-poll.ts`, `apps/web/src/components/ui/progress.tsx`

# Protection Score Enhancement — Implementation Plan

## Skills To Be Used

- **manage-tests**: Use when implementing test files in Phases 1 and 5

## Overview

Enhance the existing Protection Score feature from a simple `activePacks / totalPacks * 100` formula into a 5-factor weighted scoring algorithm with a rich factor breakdown UI, contextual improvement suggestions, cold-start handling, score delta tracking, and a slide-over detail panel. The existing implementation provides ~80% of the foundation; this plan covers the algorithm upgrade, new UI components, and UX polish.

## Current State Analysis

### What Exists:
- **Backend** (`analytics.service.ts:337-341`): `protectionScore = Math.round((activePacks / totalPacks) * 100)` — simple percentage of 3 packs activated
- **Dashboard Card** (`protection-score.tsx`): `HealthScoreGauge` with GSAP counter, zone dots showing pack health status, "+X pts" links for inactive packs, "See breakdown" button, glow effect at score >= 80
- **Score Breakdown** (`score-breakdown.tsx`): Centered modal showing pack-level status (healthy/attention/critical/inactive) with activation links
- **Health Score Gauge** (`health-score-gauge.tsx`): SVG circle ring with `strokeDashoffset` animation, requestAnimationFrame counter, color thresholds (green >= 80, amber >= 50, red < 50)
- **Suggested Protections** (`suggested-protections.tsx`): Pack-level suggestions with localStorage-based dismissal (`tinyops:dismissed-suggestions`)
- **TrendDelta** (`trend-delta.tsx`): Reusable delta indicator with arrow, color, and format options
- **Progress Bar** (`progress.tsx`): Accessible progressbar with variants, sizes, and shimmer states
- **Type** (`DashboardSummary`): Returns `protectionScore: number`, `zones[]`, `activePacks`, `totalPacks`, `suggestedPacks[]`

### Key Constraints:
- Score is calculated fresh per request — no persistence or history
- Only 3 packs exist (`pr-health`, `cost-guard`, `deploy-safety`), each with 1-3 live rules
- Enforcement levels: `advisory | warn | block`
- Policy types: `pr | deploy | org`
- No slide-over/sheet component exists — only centered modals
- Animations use both Framer Motion and GSAP (GSAP for scroll-triggered, Framer for layout)
- localStorage keys follow `tinyops:` or `tinyops_` prefix patterns

### Key Discoveries:
- `getDashboardSummary()` already runs 4 parallel DB queries for execution data (`analytics.service.ts:181-244`) — the weighted algorithm can use this existing data
- Policies table has `evaluationCount`, `passCount`, `failCount`, `enforcementLevel`, `repos` (JSONB), `isActive` — all needed for factor calculation
- Rules table has `enabled`, `packId`, `runCount`, `lastStatus` — provides rule-level granularity
- `PACK_REGISTRY` in `packs.ts` defines `liveRuleCount` per pack — gives us total possible rules
- Policy creation route (`/policies/new`) already supports `?template=` query param for pre-filling
- `usePoll` hook refreshes every 60s — score updates will appear within one polling cycle

## What We're NOT Doing

- Building a score history dashboard or trend chart (future enhancement)
- Creating a separate API endpoint (enhancing existing `getDashboardSummary()`)
- Adding gamification badges, confetti, or achievement systems
- Building per-repo score views (org-wide only for now)
- Adding email/notification triggers for score changes
- Implementing A/B testing of scoring algorithms

## Feature Deconfliction: `improvements` vs `suggestedPacks`

The existing `suggestedPacks` feature (`SuggestedProtections` component) and the new `improvements` feature overlap in purpose — both suggest actions to improve protection. The deconfliction strategy:

- **`suggestedPacks`**: Continue to exist. These are pack-level suggestions shown at the bottom of the dashboard ("Enable PR Health"). They focus on pack activation for users who haven't activated all packs yet. They use the `tinyops:dismissed-suggestions` localStorage key.
- **`improvements`**: New score-level suggestions shown inside the slide-over panel and as top-2 compact rows on the dashboard card. These are more granular (specific rules, enforcement upgrades, policy types) and include point values. They use the `tinyops:${orgId}:dismissed-improvements` localStorage key.
- **No duplication**: The backend improvement generation logic (Phase 1, §3) will skip generating "activate pack X" improvements for packs that are already covered by `suggestedPacks`. Specifically: if a pack is not activated and appears in `suggestedPacks`, the improvements list will not duplicate it. Improvements focus on actions within already-activated packs (enable more rules, upgrade enforcement, diversify policy types).
- **Future**: Once the improvements feature is validated, consider deprecating `suggestedPacks` in favor of a unified improvement system.

## Implementation Approach

Phased, backend-first approach: build the algorithm and types first, then enhance the gauge, build the slide-over, add improvement cards, and finally handle cold-start and delta UX. Each phase produces testable, shippable increments.

---

## Phase 1: Backend — Weighted Scoring Algorithm

### Overview
Replace the simple pack-activation formula with a 5-factor weighted algorithm. Extend the `DashboardSummary` type with factor breakdown data and contextual improvement suggestions. Add `previousScore` tracking via localStorage (no DB migration needed for MVP).

### Implementation:

#### 1. Extend DashboardSummary Type
**File**: `packages/shared/src/types/analytics.ts`
**Changes**: Add `scoreFactors`, `improvements`, and `scoreMeta` to the `DashboardSummary` interface

```typescript
export interface ScoreFactor {
  id: 'activeRules' | 'repoCoverage' | 'enforcementStrength' | 'passRate' | 'policyDiversity';
  label: string;
  description: string;
  earned: number;
  max: number;
  detail: string;
}

export interface ScoreImprovement {
  id: string;
  points: number;
  title: string;
  description: string;
  actionHref: string;
  category: 'policy' | 'coverage' | 'enforcement' | 'diversity';
  dismissible: boolean;
}

export interface ScoreMeta {
  totalEvaluations: number;
  isWarmingUp: boolean;
  scoreLabel: 'Getting Started' | 'Building Coverage' | 'Well Protected' | 'Locked Down';
}
```

Add to `DashboardSummary`:
```typescript
export interface DashboardSummary {
  protectionScore: number;
  scoreFactors: ScoreFactor[];
  improvements: ScoreImprovement[];
  scoreMeta: ScoreMeta;
  zones: { /* existing */ }[];
  activePacks: number;
  totalPacks: number;
  suggestedPacks: { /* existing */ }[];
}
```

#### 2. Implement Weighted Scoring Algorithm
**File**: `apps/api/src/modules/analytics/analytics.service.ts`
**Changes**: Replace lines 337-341 with the new algorithm. Add private helper methods.

The algorithm computes 5 factors using data already available in `getDashboardSummary()`:

**Factor 1 — Active Rules (30 pts max):**
```
activeRuleCount = count of rules where enabled === true across all packs
totalPossibleRules = sum of pack.liveRuleCount for all packs in PACK_REGISTRY
earned = (activeRuleCount / totalPossibleRules) * 30
```
Uses `allPackRules` (already fetched at line 149) and `PACK_REGISTRY.liveRuleCount`. Named "Active Rules" because the formula counts rules, not policies — these are distinct entities in the schema.

**Factor 2 — Repo Coverage (25 pts max):**
```
// Extract protected repos from both rules and policies (independent entities)
ruleRepos = Set of unique repos extracted from allPackRules:
  - For each rule: check conditionConfig?.repo (string) and actionConfig?.repo (string)
  - Skip null/undefined values; only add non-empty strings
policyRepos = Set of unique repos from orgPolicies:
  - For each policy: policy.repos is a JSONB array of repo name strings (e.g. ["owner/repo1", "owner/repo2"])
  - Parse as string[], add each to the set
protectedRepos = union of ruleRepos and policyRepos

// totalRepos: use the union of all repos seen across rules + policies as the denominator
// Do NOT call IntegrationsService.listRepos() — it requires a GitHub API call per request
// and would add latency + rate limit risk to every dashboard load
totalRepos = protectedRepos.size  // self-referencing: if you have repos, you cover them
// This means repo coverage is effectively binary: 25 pts if any repos exist, 0 if none
// FUTURE: cache repo count from GitHub webhooks or nightly sync for true coverage %
earned = protectedRepos.size > 0 ? 25 : 0
```
**Rationale for simplified coverage**: The only way to get `totalRepos` is `IntegrationsService.listRepos()` which hits the GitHub API synchronously. This is too expensive for per-request scoring on a 60s poll. For MVP, this factor rewards having any repo coverage at all. A future enhancement can introduce a cached `repo_count` column on the integrations table populated by a nightly sync or webhook handler, enabling true percentage-based coverage.

**Factor 3 — Enforcement Strength (20 pts max):**
```
orgPolicies = all policies where orgId matches and isActive === true
enforcementWeights = { 'block': 1.0, 'warn': 0.5, 'advisory': 0.2 }
weightedSum = sum of enforcementWeights[policy.enforcementLevel] for each active policy
totalActivePolicies = orgPolicies.filter(p => p.isActive).length
earned = totalActivePolicies > 0 ? (weightedSum / totalActivePolicies) * 20 : 0
```
**Note**: Rules and policies are independent entities in the schema — there is no FK between them. This factor is computed entirely from the `policies` table, not by cross-referencing rules. The weighted approach rewards orgs that use stronger enforcement levels (`block` > `warn` > `advisory`). If no active policies exist, earned is 0.

**Factor 4 — Pass Rate (15 pts max):**
```
totalEvals = sum of all policies' evaluationCount
totalPasses = sum of all policies' passCount
passRate = totalEvals > 0 ? totalPasses / totalEvals : 0
target = 0.95
earned = min((passRate / target) * 15, 15)
```
Uses policies table counters (`evaluationCount`, `passCount`). **Cold-start rule**: When totalEvals < 10, exclude this factor and redistribute its 15 points proportionally across the other 4 factors using this formula:
```
remainingMax = 100 - 15  // = 85 (sum of other 4 factors' max points)
for each other factor:
  adjustedMax = factor.max + (15 * factor.max / remainingMax)
// Result: Active Rules 30→35.3, Repo Coverage 25→29.4, Enforcement 20→23.5, Diversity 10→11.8
// Total = 100 (preserved)
```
The `earned` values are recalculated against the adjusted maxes. The `ScoreFactor` objects returned to the frontend reflect the adjusted `max` values so the UI accurately shows what each factor contributes. The `passRate` factor is omitted from the `scoreFactors` array entirely during cold-start (return 4 factors, not 5).

**Factor 5 — Policy Diversity (10 pts max):**
```
usedTypes = Set of policy.type values from active policies (orgPolicies.filter(p => p.isActive))
KNOWN_POLICY_TYPES = ['pr', 'deploy', 'org'] as const  // defined as a shared constant
totalTypes = KNOWN_POLICY_TYPES.length  // currently 3, but derived, not hardcoded
earned = (usedTypes.size / totalTypes) * 10
```
Uses policies table `type` field. The `KNOWN_POLICY_TYPES` constant should be co-located with the scoring logic (in a `protection-score.constants.ts` file or inline in the calculator). If new policy types are added in the future, update this constant to include them.

**Final score**: `Math.round(sum of all earned values)`, clamped 0-100.

#### 3. Generate Contextual Improvement Suggestions
**File**: `apps/api/src/modules/analytics/analytics.service.ts`
**Changes**: Add suggestion generation logic after score calculation

For each factor below its max, generate specific suggestions:
- **Active Rules**: List which packs have un-activated rules (disabled rules within activated packs). E.g., "Enable Oversized PR Warning (+X pts)" with link to rule settings. **Do not** suggest activating entire packs here — that's handled by `suggestedPacks` (see Feature Deconfliction section above).
- **Repo Coverage**: Since MVP uses binary coverage (any repos vs none), only generate a suggestion if zero repos are covered. E.g., "Add a repo to your first policy (+25 pts)" with link to policy creation.
- **Enforcement Strength**: Suggest upgrading `advisory` policies to `warn` or `block`. E.g., "Upgrade 'Stale PR Check' policy to blocking mode (+X pts)" with link to policy edit page. Uses policies table, not rules (these are independent entities).
- **Pass Rate**: If pass rate is below target (0.95) and not in cold-start, suggest reviewing failing policies. E.g., "Review failing evaluations to improve pass rate (+X pts)" with link to analytics page.
- **Policy Diversity**: Suggest missing policy types from `KNOWN_POLICY_TYPES`. E.g., "Create a deploy policy (+X pts)" with link to `/policies/new?type=deploy`.

Each suggestion includes a calculated `points` value representing the score increase if the action is taken. Sort by points descending. Limit to top 5.

#### 4. Add Score Meta
Compute `scoreMeta` with:
- `totalEvaluations`: Sum of all policies' evaluationCount
- `isWarmingUp`: true when totalEvaluations < 10
- `scoreLabel`: Based on score ranges — 0-30: "Getting Started", 31-60: "Building Coverage", 61-85: "Well Protected", 86-100: "Locked Down"

**Score label reconciliation**: The existing `getScoreLabel()` in `apps/web/src/lib/pr-health.ts` returns "Good" (≥80), "Fair" (≥50), "Poor" (<50) and is used by `HealthScoreGauge`. The new `scoreMeta.scoreLabel` provides richer context labels. The `HealthScoreGauge` will continue to use its existing labels internally for the small text below the gauge ring. The new `scoreMeta.scoreLabel` will be used in the dashboard card context sentence and the slide-over panel header — these are complementary, not conflicting. No changes to `getScoreLabel()` are needed.

#### 5. Query Policies for Factor Data
**File**: `apps/api/src/modules/analytics/analytics.service.ts`
**Changes**:

**Step A — Add import**: Update line 2 to include `policies`:
```typescript
import { getDb, executions, rules, policies } from '@tinyops/db';
```
This is required because `policies` is currently not imported in this file (only `executions` and `rules` are).

**Step B — Add parallel query**: Add a new query to the existing `Promise.all` block at line 181:
```typescript
db.select().from(policies).where(eq(policies.orgId, orgId))
```
Destructure the result as `orgPolicies` alongside the existing 4 query results.

This provides `enforcementLevel`, `evaluationCount`, `passCount`, `failCount`, `repos` (JSONB array of repo strings), `type`, and `isActive` for all org policies. The `policies` table is exported from `packages/db/src/schema/index.ts` (line 10) so no additional DB package changes are needed.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
**File**: `apps/api/src/modules/analytics/protection-score.test.ts`

- `calculateProtectionScore()` with all factors at max → returns 100
- `calculateProtectionScore()` with no packs activated → returns 0
- `calculateProtectionScore()` with cold-start (< 10 evals) → redistributes pass rate weight
- `calculateProtectionScore()` with mixed enforcement levels (block/warn/advisory policies) → correct weighted enforcement factor
- `calculateProtectionScore()` with repos present → 25 pts coverage; with no repos → 0 pts coverage
- `generateImprovements()` returns suggestions sorted by points descending
- `generateImprovements()` only suggests actions for factors below max
- `generateImprovements()` limits to 5 suggestions
- `getScoreLabel()` returns correct label for each range boundary
- `isWarmingUp` is true when totalEvaluations < 10

#### Integration Tests:
- `getDashboardSummary()` returns valid `scoreFactors` array with 5 entries
- `getDashboardSummary()` returns `improvements` array
- `getDashboardSummary()` `scoreMeta` reflects actual evaluation state

### Success Criteria:

#### Automated Verification:
- [x] `pnpm --filter @tinyops/api test -- protection-score` passes
- [x] `pnpm --filter @tinyops/shared tsc --noEmit` passes (type changes compile)
- [x] `pnpm --filter @tinyops/web tsc --noEmit` passes (consuming code compiles)

#### Manual Verification:
- [ ] `GET /api/analytics/dashboard-summary` returns `scoreFactors` with 5 entries
- [ ] Score value differs from simple pack percentage when enforcement/coverage/diversity vary
- [ ] Cold-start state (`isWarmingUp: true`) appears with < 10 evaluations
- [ ] Improvements are relevant to actual org state

---

## Phase 2: Frontend — Gauge Enhancement & Score Delta

### Overview
Enhance the `HealthScoreGauge` SVG with a glow endpoint dot, gradient track, and ambient glow states. Add score delta tracking via localStorage with the `TrendDelta` component.

### Implementation:

#### 1. Enhance HealthScoreGauge
**File**: `apps/web/src/components/pr-health/health-score-gauge.tsx`
**Changes**: Add glow endpoint dot, SVG filter for glow, gradient defs, and `tabular-nums` font feature

Add after the existing `<motion.circle>` (line 70):
- SVG `<defs>` block with `<filter id="gauge-glow">` using `<feGaussianBlur stdDeviation="2">`
- SVG `<linearGradient>` defs for high/mid/low score colors
- A `<circle>` element positioned at the arc endpoint, with the glow filter applied
- Calculate endpoint position: `endX = cx + r * cos(angle)`, `endY = cy + r * sin(angle)` where `angle = (score / 100) * 2π - π/2`

Update the score text `<span>` (line 72) to add `tabular-nums` and `tracking-tight`.

Add `useReducedMotion()` from framer-motion — skip glow animation when reduced motion is preferred.

#### 2. Add Ambient Score Glow States
**File**: `apps/web/src/components/dashboard/protection-score.tsx`
**Changes**: Enhance the card's visual treatment based on score

- Score >= 90: Add `score-pulse` CSS animation class to a pseudo-element behind the gauge (a radial gradient with 4s breathing animation, `scale(0.97)` to `scale(1.03)`, opacity 0.3-0.5). Only when `prefers-reduced-motion: no-preference`.
- Score < 50: Add `bg-danger/[0.02]` tint to the card background for subconscious urgency.
- Existing: Score >= 80 already applies `glow-accent` (line 90).

Add the CSS keyframes to `globals.css`:
```css
@keyframes score-pulse {
  0%, 100% { opacity: 0.3; transform: scale(0.97); }
  50% { opacity: 0.5; transform: scale(1.03); }
}
```

#### 3. Score Delta Tracking
**File**: `apps/web/src/components/dashboard/protection-score.tsx`
**Changes**: Track previous score in localStorage, show delta with auto-fade

- On mount, read `tinyops:${orgId}:last-protection-score` from localStorage (org-scoped — see localStorage key strategy below)
- Compare with current score to calculate delta
- Render `TrendDelta` component next to score when delta !== 0, passing props:
  ```tsx
  <TrendDelta current={score} previous={lastScore} format="absolute" size="sm" />
  ```
  The existing `TrendDelta` component accepts `current` and `previous` as separate number props and computes the delta internally. Using `format="absolute"` shows "+8" instead of "+8%".
- Auto-fade the delta after 5 seconds using a `setTimeout` + state transition (set a `showDelta` state to `false`, wrap in `AnimatePresence` for fade-out)
- On each render with new data, update localStorage with current score

#### 4. Update ProtectionScore Props
**File**: `apps/web/src/components/dashboard/protection-score.tsx`
**Changes**: Accept new `scoreFactors`, `improvements`, and `scoreMeta` props from the enhanced API response

Update `ProtectionScoreProps` to include:
```typescript
interface ProtectionScoreProps {
  score: number;
  scoreFactors: ScoreFactor[];
  improvements: ScoreImprovement[];
  scoreMeta: ScoreMeta;
  zones: Zone[];
  totalPacks: number;
  activePacks: number;
  loading?: boolean;
  lastSuccessAt?: Date | null;
}
```

#### 5. Replace Zone Dots with Context Sentence
**File**: `apps/web/src/components/dashboard/protection-score.tsx`
**Changes**: Replace the zone dots section (lines 134-150) with a context sentence

Replace with:
```tsx
<p className="text-xs text-content-tertiary mt-0.5">
  {scoreMeta.scoreLabel} · {scoreFactors.length} factors measured
  {improvements.length > 0 && `. ${improvements.length} improvement${improvements.length > 1 ? 's' : ''} available.`}
</p>
```

#### 6. Show Top 2 Improvements on Dashboard Card
**File**: `apps/web/src/components/dashboard/protection-score.tsx`
**Changes**: Replace the generic "+X pts" inactive pack links (lines 154-165) with specific improvement callouts

Show `improvements.slice(0, 2)` as compact rows:
```tsx
{improvements.slice(0, 2).map((imp) => (
  <Link key={imp.id} href={imp.actionHref} className="...">
    <span className="text-xs font-mono font-semibold text-accent">+{imp.points} pts</span>
    <span className="text-xs text-content-secondary">{imp.title}</span>
  </Link>
))}
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `HealthScoreGauge` renders SVG glow filter and endpoint dot
- `HealthScoreGauge` applies correct gradient based on score threshold
- Score delta reads/writes localStorage correctly
- Score delta auto-fades after 5 seconds
- Context sentence reflects factor count and improvement count
- Ambient glow class applied at score >= 90
- Danger tint class applied at score < 50

### Success Criteria:

#### Automated Verification:
- [x] `pnpm --filter @tinyops/web tsc --noEmit` passes
- [ ] No console errors in browser

#### Manual Verification:
- [ ] Gauge has visible glow dot at arc endpoint
- [ ] Score >= 90 shows subtle breathing pulse behind gauge
- [ ] Score < 50 shows barely-perceptible amber tint on card
- [ ] On second visit, score delta appears briefly then fades
- [ ] Top 2 improvements shown with specific point values
- [ ] Context sentence reads naturally ("Well Protected. 5 factors measured. 2 improvements available.")

---

## Phase 3: Frontend — Slide-Over Panel & Factor Bars

### Overview
Create a reusable `Sheet` component (slide-over panel from the right), build `ScoreFactorBar` for segmented progress display, and refactor `ScoreBreakdown` from a centered modal to a slide-over panel with factor-by-factor breakdown.

### Implementation:

#### 1. Create Sheet Component
**File**: `apps/web/src/components/ui/sheet.tsx` (new file)
**Changes**: Build a reusable right slide-over panel

Pattern follows the existing `Dialog` component (`dialog.tsx`) but slides from the right:
- Props: `open`, `onClose`, `title`, `description`, `children`, `width` (default `max-w-md`)
- Backdrop: Same as dialog (`fixed inset-0`, black/50 overlay, fade in/out)
- Panel: `fixed inset-y-0 right-0`, translateX animation (100% to 0, 300ms ease-out)
- Focus trap: Tab cycling through focusable elements (reuse pattern from dialog.tsx)
- Escape key closes
- Scroll: `overflow-y-auto` on content area
- Body scroll lock when open (reuse pattern from dialog.tsx)
- `useReducedMotion()` check — skip animation when preferred
- Z-index: Use existing `var(--z-dialog)` and `var(--z-dialog-backdrop)` tokens

Animation:
```typescript
initial={{ x: '100%' }}
animate={{ x: 0 }}
exit={{ x: '100%' }}
transition={{ type: 'spring', stiffness: 300, damping: 30 }}
```

#### 2. Create ScoreFactorBar Component
**File**: `apps/web/src/components/dashboard/score-factor-bar.tsx` (new file)
**Changes**: Build a segmented progress bar for each scoring factor

Props:
```typescript
interface ScoreFactorBarProps {
  factor: ScoreFactor;
}
```

Layout:
- Label row: factor label (left) + `earned/max` value (right)
- Description: `text-xs text-content-tertiary` (the `detail` string from API)
- Progress bar: Reuse the existing `<Progress>` component (`progress.tsx`) with:
  - `value={factor.earned}` and `max={factor.max}`
  - Variant auto-selected: `success` when earned/max >= 0.8, `warning` when >= 0.5, `danger` when < 0.5, `default` when at max
  - `size="md"` for visibility
  - `showValue={false}` (we show the fraction in the label row)
- Accessibility: Progress component already has `role="progressbar"` and aria attributes

Entrance animation: Framer Motion `initial={{ opacity: 0, y: 4 }}`, staggered from parent.

#### 3. Refactor ScoreBreakdown to Slide-Over
**File**: `apps/web/src/components/dashboard/score-breakdown.tsx`
**Changes**: Complete rewrite — replace centered modal with Sheet-based slide-over

New props:
```typescript
interface ScoreBreakdownProps {
  open: boolean;
  onClose: () => void;
  score: number;
  scoreFactors: ScoreFactor[];
  improvements: ScoreImprovement[];
  scoreMeta: ScoreMeta;
  zones: Zone[];
  totalPacks: number;
  onDismissImprovement: (id: string) => void;
}
```

Layout (top to bottom inside the Sheet):
1. **Header**: "Protection Score Breakdown" title + close button
2. **Large Gauge**: `HealthScoreGauge` at `size="lg"` centered, with score label below
3. **Warming-up Banner** (conditional): When `scoreMeta.isWarmingUp`, show an info banner: "Your score is warming up. Some factors need more evaluation data to be accurate."
4. **Score Factors Section**: Heading "Score Factors" + `ScoreFactorBar` for each factor, rendered inside a `StaggerList` with `stagger.fast`
5. **Improvements Section**: Heading "Improve Your Score" + `ScoreImprovementCard` for each improvement (built in Phase 4)
6. **Footer**: "Copy summary" button (keep existing copy logic)

#### 4. Wire Up to Dashboard
**File**: `apps/web/src/app/(dashboard)/dashboard/page.tsx`
**Changes**: Pass new API response fields to ProtectionScore component

Step A — The `DashboardData` interface (line 51) uses `DashboardSummary` from `@tinyops/shared`. Since we're extending `DashboardSummary` with `scoreFactors`, `improvements`, and `scoreMeta` in Phase 1 Step 1, the `DashboardData.summary` type automatically includes the new fields. No type change needed in `page.tsx`.

Step B — Update the `ProtectionScore` JSX (lines 201-208) to pass the new props:
```tsx
<ProtectionScore
  score={summary?.protectionScore ?? 0}
  scoreFactors={summary?.scoreFactors ?? []}
  improvements={summary?.improvements ?? []}
  scoreMeta={summary?.scoreMeta ?? { totalEvaluations: 0, isWarmingUp: true, scoreLabel: 'Getting Started' }}
  zones={zones}
  totalPacks={summary?.totalPacks ?? 0}
  activePacks={summary?.activePacks ?? 0}
  loading={loading}
  lastSuccessAt={lastSuccessAt}
/>
```

Step C — Import the `ScoreFactor`, `ScoreImprovement`, and `ScoreMeta` types from `@tinyops/shared` in the dashboard page's import block (line 36).

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `Sheet` component renders when open, hidden when closed
- `Sheet` traps focus and closes on Escape
- `Sheet` slides in from right (check animation initial/animate values)
- `ScoreFactorBar` renders correct progress percentage
- `ScoreFactorBar` selects correct variant based on earned/max ratio
- `ScoreBreakdown` renders all 5 factor bars
- `ScoreBreakdown` shows warming-up banner when `scoreMeta.isWarmingUp` is true
- `ScoreBreakdown` hides warming-up banner when `scoreMeta.isWarmingUp` is false

### Success Criteria:

#### Automated Verification:
- [x] `pnpm --filter @tinyops/web tsc --noEmit` passes
- [ ] No hydration errors in browser console

#### Manual Verification:
- [ ] Clicking "See breakdown" opens a right slide-over panel (not a centered modal)
- [ ] Panel slides in smoothly from right with spring animation
- [ ] 5 factor bars render with correct proportions
- [ ] Factor labels are plain language ("Are your repos being watched?")
- [ ] Warming-up banner appears with fresh orgs (< 10 evaluations)
- [ ] Panel scrolls when content exceeds viewport height
- [ ] Escape key and backdrop click close the panel
- [ ] Focus returns to trigger button on close

---

## Phase 4: Frontend — Improvement Cards & Dismissal

### Overview
Build the `ScoreImprovementCard` component and integrate the dismissal mechanism that removes suggestions without penalizing the score.

### Implementation:

#### 1. Create ScoreImprovementCard Component
**File**: `apps/web/src/components/dashboard/score-improvement-card.tsx` (new file)

Props:
```typescript
interface ScoreImprovementCardProps {
  improvement: ScoreImprovement;
  onDismiss?: (id: string) => void;
}
```

Layout:
- Card: `rounded-xl border border-edge bg-surface-secondary p-4 transition-all`
- Hover: `hover:border-accent/20 hover:shadow-[var(--glow-accent)]`
- Point badge: `<span className="inline-flex items-center rounded-md bg-accent/[0.08] px-2 py-0.5 text-xs font-mono font-semibold text-accent">+{points} pts</span>`
- Title: `text-sm font-medium text-content-primary`
- Description: `text-xs text-content-secondary line-clamp-1`
- Actions row: "Create" ghost CTA (links to `actionHref`) + "Not relevant" dismiss button (if `dismissible`)
- No left-border accents — visual weight from point badge pill and hover glow

Entrance animation:
```typescript
<motion.div
  initial={{ opacity: 0, y: 6 }}
  animate={{ opacity: 1, y: 0 }}
  exit={{ opacity: 0, height: 0, marginBottom: 0, overflow: 'hidden' }}
  transition={{ duration: 0.2 }}
>
```

#### 2. Implement Dismissal with localStorage
**File**: `apps/web/src/components/dashboard/score-breakdown.tsx`
**Changes**: Add dismissal state management

- localStorage key: `tinyops:${orgId}:dismissed-improvements` (org-scoped)
- Pattern: Follows existing `suggested-protections.tsx` dismissal pattern (lines 18-32)
- On dismiss: Add improvement `id` to dismissed set, persist to localStorage
- Filter: Before rendering improvements, exclude any whose `id` is in the dismissed set
- `onDismissImprovement` callback updates parent state

#### 3. Integrate Cards into Slide-Over
**File**: `apps/web/src/components/dashboard/score-breakdown.tsx`
**Changes**: Render `ScoreImprovementCard` list in the improvements section

Wrap in `AnimatePresence` for smooth exit animations when cards are dismissed. Use `StaggerList` with `stagger.fast` for entrance.

#### 4. Pre-fill Policy Builder Links
Improvement `actionHref` values generated by the backend should point to:
- Pack activation: `/onboarding?pack={packId}` (existing route)
- Policy creation: `/policies/new?template={templateId}` (existing route with pre-fill support)
- Rule settings: `/rules/{ruleId}/settings` (existing route)
- Enforcement upgrade: `/policies/{policyId}` (edit existing policy)

These routes already exist and support query parameters.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `ScoreImprovementCard` renders point badge, title, description, and CTA
- `ScoreImprovementCard` hover applies glow class
- Dismiss button calls `onDismiss` with correct id
- Dismissed improvements persist to localStorage
- Dismissed improvements are filtered from display
- Exit animation runs on dismiss (AnimatePresence)

### Success Criteria:

#### Automated Verification:
- [x] `pnpm --filter @tinyops/web tsc --noEmit` passes
- [ ] No console errors

#### Manual Verification:
- [ ] Improvement cards show specific point values and descriptions
- [ ] "Create" CTA navigates to correct policy builder with pre-filled template
- [ ] "Not relevant" dismisses the card with smooth exit animation
- [ ] Dismissed cards stay dismissed after page refresh
- [ ] Cards have subtle glow on hover
- [ ] No left-border accents on cards

---

## Phase 5: Frontend — Cold-Start Experience & Score Change Notifications

### Overview
Handle the cold-start state for new users with < 10 evaluations, show first-visit intro banner, and add score change explanations.

### Implementation:

#### 1. Cold-Start State on Dashboard Card
**File**: `apps/web/src/components/dashboard/protection-score.tsx`
**Changes**: Conditional rendering when `scoreMeta.isWarmingUp` is true

When warming up, replace the context sentence with:
```tsx
<p className="text-xs text-content-tertiary mt-0.5">
  Your score is warming up. {scoreMeta.totalEvaluations} of 10 evaluations
  completed. Full scoring unlocks after more activity.
</p>
```

The gauge still renders (showing whatever score is computed from the 4 active factors), but with a subtle `opacity-80` treatment and a small "warming up" badge next to the score label.

#### 2. First-Visit Intro Banner
**File**: `apps/web/src/components/dashboard/protection-score.tsx`
**Changes**: Show a one-time intro banner above the score card

- localStorage key: `tinyops:${orgId}:score-intro-seen` (org-scoped)
- On first render when key is absent, show an inline banner:
  ```
  Your Protection Score starts at {score}. Here's how to improve it.
  ```
- Auto-dismiss after 10 seconds or on click
- On dismiss, set `tinyops:${orgId}:score-intro-seen` to `'true'` in localStorage
- Banner uses `motion.div` with slideUp animation and exit fade

#### 3. Score Change Explanations
**File**: `apps/web/src/components/dashboard/protection-score.tsx`
**Changes**: When score delta > 5 points in either direction, show an explanation

Track in localStorage: `tinyops:${orgId}:last-score-factors` (JSON with schema version)
```typescript
interface StoredFactorSnapshot {
  version: 1;  // increment on schema changes to invalidate stale snapshots
  factors: Record<string, number>;  // factorId → earned value
  timestamp: number;  // Date.now() when stored
}
```
On read: if `version` doesn't match the current version constant, discard the snapshot and treat as no previous data (skip change explanation gracefully). This prevents garbage explanations if factor IDs are renamed or weights change between deployments.

Compare current factors with last-stored factors to identify the biggest change:
- Find the factor with the largest absolute change in `earned` value
- Generate a human-readable explanation:
  - "Score increased because you enabled more rules" (activeRules factor increased)
  - "Score decreased because repo coverage changed" (repoCoverage decreased)
  - "Score improved with stronger enforcement levels" (enforcementStrength increased)
  - "Your pass rate improved" (passRate increased)
  - "Score increased with more policy types" (policyDiversity increased)

Show as a small toast-like banner below the score delta, auto-fading after 8 seconds.

#### 4. Score Framing
**File**: `apps/web/src/components/dashboard/protection-score.tsx` and `score-breakdown.tsx`
**Changes**: Use "opportunity" framing throughout

- Dashboard card: "You're using {score}% of available protections" instead of treating score as a grade
- Breakdown panel header: Show `scoreMeta.scoreLabel` as a contextual label (e.g., "Well Protected")
- Factor descriptions use encouraging language:
  - "Are all your repos being watched?" not "Repo Coverage: 25%"
  - "How strong are your enforcement levels?" not "Enforcement Level: 20%"
  - "Are your rules actually catching issues?" not "Pass Rate: 15%"

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- Warming-up state renders when `scoreMeta.isWarmingUp` is true
- Warming-up shows evaluation progress ("3 of 10")
- Intro banner appears on first visit (no localStorage key)
- Intro banner does not appear after dismissal (localStorage key set)
- Intro banner auto-dismisses after 10 seconds
- Score change explanation identifies correct factor
- Score change explanation auto-fades after 8 seconds
- Score labels render correctly at boundary values (0, 30, 31, 60, 61, 85, 86, 100)

### Success Criteria:

#### Automated Verification:
- [x] `pnpm --filter @tinyops/web tsc --noEmit` passes
- [ ] No console errors

#### Manual Verification:
- [ ] New org with 0 evaluations shows "warming up" state with progress
- [ ] First visit to dashboard shows intro banner that auto-dismisses
- [ ] Second visit does not show intro banner
- [ ] After enabling a new policy, score delta shows with explanation on next poll
- [ ] Score framing reads as "opportunity" not "grade"
- [ ] All text avoids gamification language (no "achievement", "level up", "badge")

---

## Phase 6: Accessibility & Animation Polish

### Overview
Ensure all new components meet accessibility standards and animation patterns respect `prefers-reduced-motion`. Polish entrance animations and stagger timing.

### Implementation:

#### 1. Accessibility Audit
- **Gauge** (`health-score-gauge.tsx`): Verify `role="meter"`, `aria-valuenow`, `aria-valuemin`, `aria-valuemax` are present (already implemented at `protection-score.tsx:100-104` — verify still correct after changes)
- **Factor bars** (`score-factor-bar.tsx`): Progress component already has `role="progressbar"` with aria attributes — verify each factor bar gets a descriptive `aria-label`
- **Improvement cards** (`score-improvement-card.tsx`): Ensure cards are keyboard-focusable links. "Create" and "Not relevant" buttons must have 44x44pt minimum touch targets on mobile
- **Sheet** (`sheet.tsx`): Focus trap, Escape close, `role="dialog"`, `aria-modal="true"`, `aria-labelledby` pointing to title
- **Score delta**: Wrap in `aria-live="polite"` region so screen readers announce changes

#### 2. Reduced Motion
- All Framer Motion animations: wrap in `useReducedMotion()` check
- GSAP animations: Already use `prefersReducedMotion()` check (line 11 of `gsap-animations.tsx`)
- CSS `score-pulse` animation: Add `@media (prefers-reduced-motion: reduce) { .score-pulse { animation: none; } }`
- Factor bar stagger: When reduced motion, render all bars at once without stagger

#### 3. Animation Polish
- Gauge sweep: 1.2s duration with spring easing `[0.22, 1.2, 0.36, 1]` (upgrade from current 0.8s easeOut)
- Factor bars: Stagger 80ms between items using `stagger.slow` (0.08)
- Improvement cards: Stagger 60ms using `stagger.default` (0.06)
- Score delta fade-out: 300ms opacity transition
- Sheet enter: Spring with stiffness 300, damping 30
- Intro banner: `presets.slideUp` entrance, `presets.fadeIn` exit

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- Sheet component has `role="dialog"` and `aria-modal="true"`
- Factor bars have descriptive `aria-label` values
- Improvement card buttons meet minimum size requirements
- Score delta is inside `aria-live="polite"` region

### Success Criteria:

#### Automated Verification:
- [x] `pnpm --filter @tinyops/web tsc --noEmit` passes

#### Manual Verification:
- [ ] Run a local Lighthouse accessibility audit (Chrome DevTools → Lighthouse → Accessibility) and verify score >= 90. (No CI integration exists — this is a manual check during development.)
- [ ] Tab through all interactive elements in the slide-over panel
- [ ] Screen reader (VoiceOver) announces score, factor breakdown, and improvements correctly
- [ ] With `prefers-reduced-motion: reduce`, all animations are instant (no sweep, no stagger, no pulse)
- [ ] Touch targets are comfortably tappable on mobile
- [ ] Animation timing feels polished and intentional, not jarring

---

## Testing Strategy

Tests are written alongside implementation using TDD, as specified in each phase above. The primary test file is:

- **Backend**: `apps/api/src/modules/analytics/protection-score.test.ts` — unit tests for the scoring algorithm, factor calculation, improvement generation, and cold-start handling
- **Frontend**: Component-level tests where patterns exist (the project has frontend test patterns in `apps/web/src/lib/`)

Use the `manage-tests` skill when implementing tests to ensure they follow established patterns (Vitest, `vi.mock()`, factory functions with override patterns).

## Performance Considerations

- **No additional API endpoints**: The enhanced score calculation happens inside the existing `getDashboardSummary()` method, adding one query (policies table) to the existing 4 parallel queries
- **Query efficiency**: The new policies query is a simple `SELECT * FROM policies WHERE org_id = ?` with an existing index (`idx_policies_org_id`)
- **No score persistence needed for MVP**: `previousScore` is tracked client-side via localStorage, avoiding DB writes on every poll cycle
- **Polling unchanged**: 60-second poll interval means score updates appear within one cycle — no real-time WebSocket needed
- **Bundle impact**: New components (`sheet.tsx`, `score-factor-bar.tsx`, `score-improvement-card.tsx`) are small and code-split with the dashboard page

## Migration Notes

- **Type extension is additive**: New fields (`scoreFactors`, `improvements`, `scoreMeta`) are added to `DashboardSummary` — no breaking changes to existing consumers
- **No DB migration**: All data needed for the 5-factor algorithm already exists in the `rules`, `executions`, `policies`, and `integrations` tables. `previousScore` is tracked via localStorage
- **Existing score behavior preserved**: Users who only see the simple gauge will still see a 0-100 score. The number will differ from the old formula (weighted vs simple percentage), but this is the intended behavior change
- **localStorage keys are new and org-scoped**: All new keys include `${orgId}` to prevent data bleeding between orgs for multi-org users:
  - `tinyops:${orgId}:last-protection-score` — previous score for delta calculation
  - `tinyops:${orgId}:last-score-factors` — previous factor earned values for change explanation
  - `tinyops:${orgId}:score-intro-seen` — first-visit intro banner dismissal
  - `tinyops:${orgId}:dismissed-improvements` — dismissed improvement card IDs
  - The `orgId` is available from the auth context (already used throughout the app). No migration from existing keys needed. The existing `tinyops:dismissed-suggestions` key (from `suggested-protections.tsx`) remains untouched
- **localStorage lifecycle**: No explicit cleanup is needed on logout because all keys are org-scoped (keyed by `orgId`). When a user switches orgs, the new org's keys are read (or created fresh). Stale data from other orgs is harmless — it's small (< 1KB per org) and self-correcting (overwritten on next visit to that org's dashboard). If a future cleanup is desired, all score-related keys can be identified by the `tinyops:*:last-protection-score` pattern

## References

- Original issue: #127
- Parent issue: #99 (Frictionless Onboarding)
- Business review: Cross-review consensus — re-scope from new feature to algorithm enhancement
- UX review: Slide-over panel design, gauge enhancement, improvement card patterns
- Consumer review: Cold-start handling, score change explanations, suggestion relevance
- Existing analytics service: `apps/api/src/modules/analytics/analytics.service.ts:146-376`
- Existing protection score component: `apps/web/src/components/dashboard/protection-score.tsx`
- Existing score breakdown: `apps/web/src/components/dashboard/score-breakdown.tsx`
- Existing gauge: `apps/web/src/components/pr-health/health-score-gauge.tsx`
- Existing progress bar: `apps/web/src/components/ui/progress.tsx`
- Existing trend delta: `apps/web/src/components/ui/trend-delta.tsx`
- Existing suggested protections: `apps/web/src/components/dashboard/suggested-protections.tsx`
- Pack registry: `packages/shared/src/constants/packs.ts`
- Dashboard summary type: `packages/shared/src/types/analytics.ts:45-64`
- Policies schema: `packages/db/src/schema/policies.ts`
- Policy creation route (with template pre-fill): `apps/web/src/app/(dashboard)/policies/new/page.tsx`
