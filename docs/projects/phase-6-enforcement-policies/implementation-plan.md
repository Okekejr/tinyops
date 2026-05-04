## AI Context Summary

- **Purpose**: Complete redesign of the dashboard Enforcement/Policies section with premium UX, consumer-grade usability, and all review findings implemented
- **Use When**: Implementing issue #38 Phase 6 on branch `feature/issue-38-phase-6-enforcement-policies`
- **Key Components**: Policies list page, policy detail page, create policy wizard, policy builder components, policy-health utility, enforcement-badge, API routes, command palette
- **Critical Dependencies**: Existing policy CRUD API, policy-health.ts computation, enforcement-badge.tsx, design system tokens (emerald accent, Geist fonts), GSAP + Framer Motion, Recharts
- **Common Patterns**: Card-based layouts, GSAP scroll reveals, Framer Motion page transitions, stat cards with trend deltas, skeleton loading, toast notifications (Sonner), command palette commands
- **Related Files**: `apps/web/src/app/(dashboard)/policies/`, `apps/web/src/components/policy-builder/`, `apps/web/src/lib/policy-health.ts`, `apps/api/src/modules/policies/`, `packages/shared/src/types/policy.ts`

# Phase 6: Enforcement Policies Redesign

## Skills To Be Used

- **manage-tests**: Use when implementing test files for new API endpoints (Phases 2, 7) and component logic (Phase 8)

## Overview

Redesign the entire Enforcement/Policies dashboard section to transform it from a functional-but-developer-centric interface into a premium, consumer-grade experience. This incorporates all findings from the UX Strategist review (11 items) and Consumer Advocate review (22 items), covering visual design, usability, accessibility, and missing features.

The existing system is functionally complete (CRUD, health computation, circuit breakers, templates, evaluations). This redesign focuses on how the system communicates and how users experience it.

## Current State Analysis

### What Exists:
- **Policies list page** (`policies/page.tsx`, 393 lines): Table-style listing with health dots, compliance bars, 5 filters, 4 stat counters
- **Create policy wizard** (`policies/new/page.tsx`, 455 lines): 4-step wizard (Type > Conditions > Enforcement > Name+Scope)
- **Policy detail page** (`policies/[id]/page.tsx`, 614 lines): 4 tabs (Overview, Check History, Overrides, Settings)
- **Policy builder components**: PolicyTypePicker, ClauseBuilder, EnforcementPicker, ScopePicker
- **Utilities**: policy-health.ts (health computation with 5 levels), enforcement-badge.tsx
- **API**: Full CRUD + evaluations, templates, attention count, circuit breaker reset, promote, overrides
- **Sidebar**: Enforcement > Policies with attention badge (60s polling)

### Key Discoveries:
- Policy list uses a 5-column grid layout (`grid-cols-[1fr_80px_80px_100px_40px]`) at `policies/page.tsx:272`
- ClauseBuilder has abbreviated labels (`PR files`, `Lines changed`) at `clause-builder.tsx:24-37` but lacks descriptions, examples, and tooltips for first-time users
- PolicyTypePicker shows 2 disabled "Coming soon" types at `policy-type-picker.tsx:7-11`
- Circuit breaker UI uses jargon "circuit breaker" at `policies/[id]/page.tsx:359` (badge text)
- No dry-run/test endpoint exists in the API
- No policy duplication endpoint exists
- No inline policy edit flow exists (detail page is read-only for conditions)
- No WebSocket/SSE for live evaluation updates
- ScopePicker defaults to "All repositories" mode at `scope-picker.tsx:12` and requires manual `owner/repo` typing (no repo picker from GitHub integration)
- Command palette has 2 policy commands (`nav-policies`, `quick-policies`) at `command-palette.tsx:44-91`
- StatCard has built-in trend display (TrendingUp/Down icons at `stat-card.tsx:46-62`); standalone `TrendDelta` component also available at `trend-delta.tsx`
- BudgetBar supports `warningThreshold`/`dangerThreshold` with ARIA progressbar at `budget-bar.tsx:24-31`
- MiniSparkline renders SVG with cubic Bezier curves and auto-detects trend at `mini-sparkline.tsx:4-18`
- `useGlobalShortcuts` hook at `use-global-shortcuts.ts` uses a `g + key` chord pattern for global shortcuts; it does NOT support page-scoped single-key shortcuts — page-specific shortcuts need inline `useEffect` key listeners
- `EnforcementBadge` only accepts `level` and `className` props (no size variant)

## What We're NOT Doing

- Database schema migrations (all new features use existing tables or frontend-only state)
- New authentication/authorization flows
- Changes to the GitHub webhook handler or evaluation engine
- Real WebSocket/SSE infrastructure (constellation uses polling; pulse reflects "recently evaluated" not true real-time)
- Changes to the marketing site
- Changes to other dashboard sections (PR Health, Cost Guard, Deploy Safety)
- Policy versioning or rollback (out of scope for Phase 6)
- Export/import policies
- Policy priority/ordering (policies are independent; no conflict resolution between overlapping policies)

## User Outcome Goals

These are the consumer-facing success targets that all phases must serve:
- **Time to first value:** A first-timer can create a policy from a template and see dry-run results in under 2 minutes
- **5-second scan:** A returning user can answer "am I protected? what needs attention?" from the list page in 5 seconds
- **Zero jargon:** No user-facing text uses internal terminology (circuit breaker, advisory, evaluation, etc.) without plain-English mapping

## Implementation Approach

Eight phases, ordered by dependency chain and user impact:

1. **Foundation** (shared components, utilities, renamed terminology)
2. **API additions** (dry-run, duplicate, bulk actions endpoints)
3. **Policies list page** (posture header, card grid, empty state, search, pagination)
4. **Policy detail page** (restructured layout, improved banners, observe-mode indicators)
5. **Create policy wizard** (humanized builder, visual delight, post-creation flow)
6. **Advanced features** (template gallery, diff view, heat map, promotion preview)
7. **Keyboard and command palette** (policy-specific shortcuts and commands)
8. **Accessibility and polish** (ARIA, focus management, reduced-motion, touch targets)

Each phase is independently deployable and testable.

---

## Phase 1: Foundation — Shared Components, Utilities, and Terminology

### Overview
Build reusable components and utilities that later phases depend on. Rename "Circuit Breaker" to "Auto-paused" throughout. Create the condition syntax highlighter and plain-English policy preview generator.

### Implementation:

#### 1.1 Rename "Circuit Breaker" to "Auto-paused"
**Files to modify:**
- `apps/web/src/lib/policy-health.ts` — HealthLevel type at line 3, circuit-breaker return block at lines 31-47, `needsAttention()` at line 129
- `apps/web/src/app/(dashboard)/policies/[id]/page.tsx` — banner section at lines 332-401, badge at line 359
- `apps/web/src/app/(dashboard)/policies/page.tsx` — `isCircuitBreaker` at line 41, HealthIndicator at lines 50-56, conditional styling at line 274

**Changes:**
- In `policy-health.ts`: Change health level from `'circuit-breaker'` to `'auto-paused'` in the `HealthLevel` type (line 3) and `computeHealth()` return values (lines 31-47). Update `label` from `"Paused (${tripCount}x)"` to `"Auto-paused"`. Update `tooltip` from circuit breaker language to: `"Automatically paused after repeated errors. Check your integration connection."`. Update `needsAttention()` at line 129 to check for `'auto-paused'` instead of `'circuit-breaker'`.
- In detail page: Replace all "circuit breaker" text. Banner title stays "Checks temporarily paused". Replace badge text at line 359 from "circuit breaker" to "auto-paused". Replace description from technical language to: `"Automatically paused after {errorCount} errors to protect your PRs. This usually means your GitHub connection needs attention."` with link to `/integrations`. Actions: "Check connection" (link) + "Resume checks" (reset button).
- In list page: Replace `isCircuitBreaker` variable name at line 41 to `isAutoPaused`, update conditional styling at line 274.

**Impact on shared types:** The API `EvaluationStatus` type keeps `circuit_breaker_skip` as-is (it's a database value). The database column `circuitBreakerTrippedAt` is unchanged. Only user-facing UI labels change. The frontend maps `circuit_breaker_skip` to display text "auto-paused" in evaluation rows.

#### 1.2 Condition Syntax Highlighter Component
**New file:** `apps/web/src/components/policies/condition-syntax.tsx`

```tsx
// Renders policy conditions with syntax highlighting
// Field names: text-content-primary (white), Geist Mono
// Operators (>, <, =, contains): text-accent (emerald), Geist Mono
// Values (string | number | boolean | undefined): text-warning (amber), Geist Mono
// Logic keywords (IF, AND, OR): text-content-secondary, uppercase
// Supports compact (single-line) and expanded (multi-line) modes
interface ConditionSyntaxProps {
  conditions: PolicyConditionGroup;
  mode?: 'compact' | 'expanded';
  className?: string;
}
```

**Value type handling:** The `PolicyConditionGroup` conditions have `value?: string | number | boolean`. The component must handle all types: numbers render as-is, booleans render as "yes"/"no", undefined values (for `is_empty`/`is_not_empty` operators) are not displayed.

**Accessibility:** Add `aria-label` on the container with the plain-English equivalent from `generatePolicyPreview()`. Screen readers announce the semantic meaning; the highlighted syntax is a visual enhancement only.

Uses `CHECK_LABELS` from `policy-labels.ts` (Phase 1.3) to map internal field names to human-readable labels. In compact mode, renders as a single truncated line for policy cards. In expanded mode, renders multi-line with indentation for detail pages.

#### 1.3 Human-Readable Check Labels Map
**New file:** `apps/web/src/lib/policy-labels.ts`

```tsx
// Single source of truth for check labels, descriptions, and examples.
// The ClauseBuilder's existing CHECKS array (clause-builder.tsx:24-37) should be refactored
// to consume CHECK_LABELS for its dropdown labels, eliminating duplication.
// Maps internal field names to human-readable labels, descriptions, and examples
export const CHECK_LABELS: Record<string, {
  label: string;
  description: string;
  example: string;
}> = {
  'pr.files': {
    label: 'Files changed in PR',
    description: 'The list of files modified in the pull request',
    example: 'e.g. checks if PR modifies sensitive files like .env or Dockerfile',
  },
  'pr.labels': {
    label: 'PR labels',
    description: 'Labels applied to the pull request',
    example: 'e.g. requires a "reviewed" or "ready" label before merge',
  },
  'pr.review_status': {
    label: 'Review status',
    description: 'Whether the PR has been reviewed and approved',
    example: 'e.g. requires at least one approving review',
  },
  'pr.lines_changed': {
    label: 'Lines of code changed',
    description: 'Total number of lines added and removed',
    example: 'e.g. flags PRs that change more than 500 lines',
  },
  'pr.age': {
    label: 'PR age (days)',
    description: 'How long the PR has been open in days',
    example: 'e.g. warns when a PR has been open for more than 3 days',
  },
  'repo.open_prs': {
    label: 'Open PR count',
    description: 'Number of open pull requests in the repository',
    example: 'e.g. alerts when a repo has more than 10 open PRs',
  },
  'billing.mtd': {
    label: 'Month-to-date spend',
    description: 'Current billing amount for the month so far',
    example: 'e.g. warns when Vercel spend exceeds $500 this month',
  },
  'billing.projected': {
    label: 'Projected monthly spend',
    description: 'Estimated total spend by end of month based on current usage',
    example: 'e.g. alerts when projected spend will exceed budget',
  },
};

// Maps operator keys to human-readable symbols and labels
export const OPERATOR_LABELS: Record<string, { symbol: string; label: string }> = {
  'gt': { symbol: '>', label: 'greater than' },
  'lt': { symbol: '<', label: 'less than' },
  'eq': { symbol: '=', label: 'equals' },
  'gte': { symbol: '>=', label: 'at least' },
  'lte': { symbol: '<=', label: 'at most' },
  'contains': { symbol: 'contains', label: 'contains' },
  'not_contains': { symbol: 'not contains', label: 'does not contain' },
  'matches': { symbol: 'matches', label: 'matches pattern' },
  'any_match': { symbol: 'any match', label: 'any match' },
  'none_match': { symbol: 'none match', label: 'no match' },
  'is_empty': { symbol: 'is empty', label: 'is empty' },
  'is_not_empty': { symbol: 'is not empty', label: 'is not empty' },
};
```

#### 1.4 Plain-English Policy Preview Generator
**New file:** `apps/web/src/lib/policy-preview.ts`

```tsx
// Generates a human-readable sentence describing what a policy does
// Input: policy type, conditions, enforcement level, repos
// Output: "This policy will check every PR to acme/api and acme/web.
//          If a PR changes more than 500 lines and has no reviews,
//          it will be blocked from merging."
export function generatePolicyPreview(config: {
  type: string;
  conditions: { logic: string; conditions: Clause[] };
  enforcementLevel: string;
  repos: string[];
}): string;
```

Uses `CHECK_LABELS` and `OPERATOR_LABELS` to build the sentence. Handles AND/OR logic, multiple conditions, all/specific repos, and all enforcement levels.

#### 1.5 Policy Card Component (Reusable)
**New file:** `apps/web/src/components/policies/policy-card.tsx`

```tsx
// Reusable policy card for list view, empty state mockups, and template previews
interface PolicyCardProps {
  policy: Policy;
  health: HealthState;
  onClick?: () => void;
  onToggle?: () => void;
  onDelete?: () => void;
  onDuplicate?: () => void;
  selected?: boolean;    // For bulk selection
  showActions?: boolean;
  compact?: boolean;     // For template previews
}
```

Layout:
- Row 1: Health dot + Policy name + EnforcementBadge + Actions menu (...)
- Row 2: Type badge + repo count + created date (text-content-tertiary, text-2xs)
- Row 3: Condition preview via `ConditionSyntax` compact mode (Geist Mono)
- Row 4: Compliance mini-bar + check count + "Last: 2h ago" recency

Styling: `bg-surface-secondary/30 border border-edge rounded-xl p-4 hover:bg-interactive-hover transition-colors duration-150`

**No left-border accent** — health state is communicated through the health dot color and label text, not colored borders (which feel generic).

**ARIA semantics:** Use `role="listitem"` (NOT `role="article"`). Parent grid wraps in `role="list" aria-label="Policies"`. The card itself uses a `<button>` or `<a>` as the primary click target for free keyboard support. `aria-label` includes: `${policy.name}, ${healthLabel}, enforcement: ${enforcementLabel}, compliance: ${passRate}%`.

**Responsive:** Internal layout adapts — Row 3 (condition preview) is hidden on mobile (`hidden md:block`). Row 4 compliance bar collapses to just the percentage number on mobile.

Actions menu (visible on hover, always accessible via keyboard):
- View details (Eye icon)
- Duplicate (Copy icon)
- Pause/Activate (Pause/Play icon)
- Delete (Trash2 icon, text-danger)

#### 1.6 Coverage Bar Component
**New file:** `apps/web/src/components/policies/coverage-bar.tsx`

Extends the existing `BudgetBar` pattern but specifically for repo protection coverage. Shows `{protected} of {total} repos protected` with a progress bar. Uses `bg-accent` fill for the protected portion.

#### 1.7 GitHub Connection Banner Component
**New file:** `apps/web/src/components/policies/connection-banner.tsx`

Displays a warning banner when GitHub integration is disconnected or erroring. Shown across all policy pages. Checks integration status via existing API. Banner text: "GitHub connection lost. Policies are paused until reconnected." with [Reconnect] link to `/integrations`.

### Tests (TDD):

#### Unit Tests:
- `policy-labels.ts`: Verify all checks in ClauseBuilder have corresponding labels
- `policy-preview.ts`: Test sentence generation for all condition types, logic operators, enforcement levels, and repo scopes (all vs specific)
- `policy-health.ts`: Verify renamed health levels (auto-paused instead of circuit-breaker)
- `condition-syntax.tsx`: Snapshot tests for compact and expanded modes

### Success Criteria:

#### Automated Verification:
- [x] `pnpm --filter @tinyops/web typecheck` passes
- [ ] All new utility functions have unit tests
- [x] No references to "circuit breaker" remain in user-facing UI text (grep verification)

#### Manual Verification:
- [ ] ConditionSyntax renders with correct colors in both modes
- [ ] Plain-English preview generates readable sentences for all condition types
- [ ] PolicyCard renders with all layout rows and hover actions

---

## Phase 2: API Additions — Dry-Run, Duplicate, Bulk Actions

### Overview
Add the backend endpoints required for new features: policy dry-run testing, policy duplication, and bulk enable/disable/delete.

### Implementation:

#### 2.1 Dry-Run / Test Evaluation Endpoint
**New route:** `POST /api/policies/:id/test-evaluate`

**File:** `apps/api/src/modules/policies/policies.controller.ts` (add new method)

```
Request: { limit?: number }  // default 5, max 10
Response: {
  results: Array<{
    repo: string;
    prNumber: number;
    prTitle: string;
    sha: string;
    passed: boolean;
    conditionResults: ConditionEvalResult[];
    wouldHaveBlocked: boolean;  // true if evaluation failed AND enforcement is advisory/warn (hypothetical block on promotion)
  }>;
  summary: {
    total: number;
    passed: number;
    failed: number;
    wouldHaveBlocked: number;
  };
}
```

**Architecture — Two-step evaluation (critical):**
The existing `IntegrationsService.fetchData()` operates per-check for a single PR context (given a `prNumber`). There is no method to "list recent PRs." The dry-run requires a different approach:

1. Fetch policy by ID (org-scoped)
2. **Step 1 — Enumerate PRs:** Use the GitHub provider's REST API directly (`GET /repos/{owner}/{repo}/pulls?state=open&sort=updated&per_page={limit}`) for each targeted repo. Collect up to `limit` most recent open PRs across all repos.
3. **Step 2 — Evaluate each PR:** For each PR, reuse `EnforcementService.evaluatePolicy()` (or factor out a shared `evaluatePolicyDryRun()` method from it) with a `dryRun: true` flag that skips: database writes (no PolicyEvaluation records), GitHub commit status posting, and circuit breaker updates. This reuses the existing `dataMap` construction and `ConditionService.evaluateGroup()` orchestration — do NOT call `ConditionService.evaluateGroup()` directly, as building the `dataMap` requires provider orchestration.
4. Return results with `wouldHaveBlocked: true` for any PR that would have been blocked at current enforcement level
5. Timeout: 10s total. If exceeded, return partial results with `timeout: true` flag and an explanation

**Frontend dry-run result display states (three states):**
- **Success:** Show results as designed
- **Partial (timeout):** Show available results with amber banner: "Test timed out. Showing {n} of {limit} results. This usually means GitHub is responding slowly."
- **Failure:** Show error state with retry button: "Could not test this policy. Check your GitHub connection." Link to `/integrations`.
- **No PRs found:** "No recent PRs found in the targeted repos. Push a PR to one of your targeted repos, then come back and test."

**Dry-run result interaction:**
- Each result row is expandable (click to reveal condition-by-condition breakdown showing which passed/failed)
- Each row has a link icon that opens the PR on GitHub in a new tab
- "Run again" button at the bottom of the results list

#### 2.2 Policy Duplication Endpoint
**New route:** `POST /api/policies/:id/duplicate`

**File:** `apps/api/src/modules/policies/policies.controller.ts` (add new method)

```
Request: { name?: string }  // Optional override, defaults to "Copy of {original.name}"
Response: Policy  // The new policy object
```

**Logic:**
1. Fetch source policy by ID
2. Create new policy with: same type, conditions, message, repos, enforcement level set to `advisory`
3. Name: provided name or `"Copy of {source.name}"` (truncated to 64 chars)
4. Stats reset: all counts to 0, no evaluations copied
5. `isActive: false` (start paused so user can review before activating)
6. Validate against plan limits (maxPolicies). On limit reached, return 403 with `{ error: 'plan_limit', current: N, max: M }`. Frontend shows inline error: "You've reached your plan's policy limit ({current}/{max}). Upgrade to create more or delete existing policies." with link to billing.
7. Audit event: `policy.duplicated`

#### 2.3 Bulk Actions Endpoint
**New route:** `POST /api/policies/bulk-action`

**File:** `apps/api/src/modules/policies/policies.controller.ts` (add new method)

```
Request: {
  policyIds: string[];  // max 50
  action: 'activate' | 'deactivate' | 'delete';
}
Response: {
  succeeded: number;
  failed: number;
  errors?: Array<{ policyId: string; error: string }>;
}
```

**Logic:**
1. Validate all IDs belong to the org
2. For `delete`: perform manual role checking inside the handler body using `req.user.role` (NestJS `@Roles` decorator applies to the entire route and cannot be conditional per action field). Return 403 if user role is not `owner` or `admin` and action is `delete`.
3. Process sequentially (not in parallel) to avoid race conditions
4. Return partial success (don't fail all if one fails)
5. Audit events: one per policy action

**Frontend partial failure handling:** When some actions fail, show a persistent toast (not auto-dismiss): "{succeeded} policies {action}ed. {failed} failed." with a "Show details" link that expands to list the failed policy names and error reasons. The bulk selection persists after partial failure so the user can retry the failed items.

#### 2.4 API Client Updates
**File:** `apps/web/src/lib/api-client.ts`

Add methods:
```typescript
testEvaluatePolicy(id: string, limit?: number): Promise<DryRunResult>
duplicatePolicy(id: string, name?: string): Promise<Policy>
bulkPolicyAction(policyIds: string[], action: BulkAction): Promise<BulkActionResult>
```

#### 2.5 Shared Type Updates
**File:** `packages/shared/src/types/policy.ts`

Add:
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
  }>;
  summary: { total: number; passed: number; failed: number; wouldHaveBlocked: number };
  timeout?: boolean;
}

export type BulkAction = 'activate' | 'deactivate' | 'delete';

export interface BulkActionResult {
  succeeded: number;
  failed: number;
  errors?: Array<{ policyId: string; error: string }>;
}
```

### Tests (TDD):

#### Unit Tests:
- Dry-run endpoint: returns results without writing evaluations, respects limit, handles timeout
- Duplicate endpoint: copies all fields, resets stats, respects plan limits, generates unique name
- Bulk action: processes all items, returns partial success, validates org ownership, enforces role for delete

#### Integration Tests:
- Dry-run against a policy with real condition evaluation logic
- Duplicate a policy and verify the clone is independent
- Bulk activate 3 policies, verify all 3 are active

### Success Criteria:

#### Automated Verification:
- [ ] All new endpoints have passing tests
- [x] API type definitions match between shared types and API response
- [x] `pnpm --filter @tinyops/api typecheck` passes (excluding pre-existing email/svix errors)

#### Manual Verification:
- [ ] Dry-run returns results for a real policy with connected GitHub repos
- [ ] Duplicate creates an independent copy in paused state
- [ ] Bulk actions work for activate, deactivate, and delete

---

## Phase 3: Policies List Page — Posture Header, Card Grid, Search, Pagination

### Overview
Complete redesign of the policies list page. Replace flat stat counters with an enforcement posture header. Replace table rows with card grid. Add search, pagination, rich empty state, bulk selection, and activity indicator.

### Implementation:

#### 3.1 Enforcement Posture Header
**File:** `apps/web/src/app/(dashboard)/policies/page.tsx` (replace lines 158-176, preserving the conditional guard at line 157: `{!loading && policies.length > 0 && (`)

Replace the 4 stat counters with a rich posture section:

**Row 1 — Hero metrics (3-column grid on desktop, stacked 1-col on mobile):**
- **Compliance rate** (HERO metric): `text-3xl font-bold` — the single most important number, answering "how healthy is my system?". Uses `MiniSparkline` showing 7-day trend. Tooltip: "Compliance rate shows what percentage of checked PRs passed all conditions."
- **Active policies**: Count + StatusPulse dot, `text-xl font-semibold` (supporting metric)
- **Need Action**: Count with accent glow pulse when > 0. Clickable — sets filter to 'attention'. Glow spec: `animate={{ boxShadow: ["0 0 0 0 rgba(16,185,129,0)", "0 0 12px 4px rgba(16,185,129,0.15)", "0 0 0 0 rgba(16,185,129,0)"] }}` with `transition={{ duration: 3, repeat: Infinity, ease: "easeInOut" }}`. Under `prefers-reduced-motion`: static `boxShadow: "0 0 8px 2px rgba(16,185,129,0.1)"`, no animation.

**Row 2 — Coverage bar:**
- "Enforcement coverage: {protected} of {total} repos covered by active policies"
- Uses the new `CoverageBar` component
- Protected count = unique repos across all active policies (note: "covered" not "protected" — observe-mode policies provide monitoring, not blocking)
- Total count = all repos from GitHub integration
- Tooltip on the bar: "Repos with at least one active policy targeting them. Enforcement level varies per policy."

**Row 3 — Activity indicator + Filter tabs:**
- Left: "Last check: 2m ago" (relative time from most recent evaluation across all policies, updates via 60s polling)
- Right: Filter tabs (existing filters, restyled as pill tabs)

**URL state for filters/search:** Persist filter and search in URL query params (`?filter=attention&q=acme`). Use `useSearchParams` from Next.js. This enables: sharing filtered views via URL, browser back/forward working with filters, bookmarking filtered states.

**Data source:** Compute from existing policy data in `getPolicies()` response. Compliance rate = sum(passCount) / sum(evaluationCount) across all policies. Note: `StatCard`'s built-in trend display (TrendingUp/Down icons) is sufficient for the supporting metrics — no standalone `TrendDelta` needed alongside `StatCard`. For the hero compliance rate, use a custom display (not `StatCard`) with `MiniSparkline`.

**Skeleton loading spec for posture header:** 3 skeleton stat blocks (`Skeleton className="h-[72px] rounded-xl"`) in a 3-col grid + 1 skeleton bar (`Skeleton className="h-3 rounded-full w-full"`) below. Match the actual content dimensions to prevent layout shift.

#### 3.2 Policy Card Grid
**File:** `apps/web/src/app/(dashboard)/policies/page.tsx` (replace lines 258-311)

Replace the table with a card grid using the `PolicyCard` component from Phase 1:

```
<div role="list" aria-label="Policies" className="grid grid-cols-1 gap-3">
  <AnimatePresence mode="popLayout">
    {filtered.map((policy, index) => (
      <motion.div key={policy.id} layout
        initial={{ opacity: 0, y: 4 }}
        animate={{ opacity: 1, y: 0, transition: { delay: index * 0.03, duration: 0.2 } }}
        exit={{ opacity: 0, scale: 0.98, transition: { duration: 0.15, ease: "easeIn" } }}
        transition={{ layout: { duration: 0.2, ease: "easeInOut" } }}>
        <PolicyCard
          policy={policy}
          health={healthMap.get(policy.id)}
          selected={selectedIds.has(policy.id)}
          onClick={() => router.push(`/policies/${policy.id}`)}
          onToggle={() => handleToggle(policy)}
          onDelete={() => setDeleteTarget(policy)}
          onDuplicate={() => handleDuplicate(policy)}
        />
      </motion.div>
    ))}
  </AnimatePresence>
</div>
```

Retain `mode="popLayout"` on `AnimatePresence` (matching existing pattern) for smooth layout transitions during deletions and bulk operations.

**Skeleton loading spec for card grid:** 3-5 skeleton cards (`Skeleton className="h-[120px] rounded-xl"`) matching the 4-row card structure. Stagger entrance when real data arrives (already handled by the `delay: index * 0.03` animation).

#### 3.3 Rich Empty State
**File:** `apps/web/src/app/(dashboard)/policies/page.tsx` (replace lines 226-249)

New empty state with GitHub integration guard:

**If GitHub is NOT connected** (check integration status via existing API):
- Show `ConnectionBanner` prominently at top
- Heading: "Connect GitHub to get started"
- Description: "Policies check your pull requests against your team's rules. Connect your GitHub account to start creating policies."
- Single CTA: "Connect GitHub" linking to `/integrations`
- Do NOT show template quick-starts (they would fail without GitHub)

**If GitHub IS connected** (normal empty state):
1. **Embedded policy mockup**: A Tailwind-built mini `PolicyCard` showing a sample policy ("Require reviews for large PRs") with green healthy dot, "Require" badge, 94% compliance bar. Built as a static component, not real data. Entry animation: `initial={{ opacity: 0, scale: 0.96 }} animate={{ opacity: 1, scale: 1 }} transition={{ duration: 0.4, delay: 0.1 }}`.
2. **Heading**: "Enforce standards across your repos"
3. **Description**: "Policies automatically check PRs against your team's rules. Block risky merges, require reviews, cap costs."
4. **Primary CTA**: "Create your first policy" button (primary variant, gradient per brand identity)
5. **Template quick-starts**: 4 template buttons in a 2x2 grid, each showing template name. Clicking navigates to `/policies/new?template={id}`.

**New file:** `apps/web/src/components/policies/policy-mockup.tsx` — Static Tailwind-built policy card for empty states and template previews.

#### 3.4 Search and Pagination
**File:** `apps/web/src/app/(dashboard)/policies/page.tsx`

**Search:**
- Add search input above the card grid (after filter tabs)
- Filters policies client-side by name, description, or repo names
- Debounced 200ms on desktop, 300ms on mobile (detect via `matchMedia('(pointer: coarse)')`)
- Search icon + clear button (X icon, visible when query non-empty)
- Placeholder: "Search policies by name or repo..."

**Search no-results state** (distinct from "no policies" empty state):
- Icon: Search with slash-through
- Text: "No policies match '{query}'"
- Suggestion: "Try a different search term or clear filters"
- "Clear search" button that resets query and filter
- This state renders when `filtered.length === 0 && (query || filter !== 'all')` — never confuse with the first-time empty state

**Pagination:**
- Show 20 policies per page
- Simple "Previous / Page X of Y / Next" navigation at bottom
- Maintain scroll position on filter/search changes
- Virtual scrolling not needed (policies capped at plan limits, typically < 100)
- When bulk action bar is visible (fixed bottom on mobile), add `pb-16` padding to pagination to prevent overlap

#### 3.5 Bulk Selection
**File:** `apps/web/src/app/(dashboard)/policies/page.tsx`

**State additions:**
- `selectedIds: Set<string>` — tracked policy IDs
- `bulkMode: boolean` — toggles selection checkboxes

**UI:**
- Checkbox appears on each PolicyCard when bulkMode is active
- "Select all" checkbox in header with **indeterminate state**: when 0 selected = unchecked, when all selected = checked, when some selected = `indeterminate` with `aria-checked="mixed"`. Screen reader: "Select all, 3 of 12 selected."
- Bulk action bar slides up from bottom (full-width fixed on mobile) when selection > 0:
  - "{count} selected" label
  - "Activate" button — executes immediately, then shows toast with 5-second undo: "{count} policies activated. Undo (5s)". **Undo mechanism:** Before executing, snapshot each policy's `isActive` state. On undo, call `bulkPolicyAction()` with the inverse action ONLY for policies whose state actually changed (i.e., skip policies that were already active before the bulk activate). This prevents incorrectly deactivating policies that were already active.
  - "Pause" button — same pattern: snapshot original states, execute, undo only reverts actually-changed policies
  - "Delete" button (danger) — **requires confirmation modal**: "Permanently delete {count} policies? This cannot be undone. Policies: [list first 5 names]..." If user role is not `owner`/`admin`, this button is hidden (not disabled).
  - "Cancel" button — clears selection
- Uses `apiClient.bulkPolicyAction()` from Phase 2

#### 3.6 Undo for Policy Deletion
**File:** `apps/web/src/app/(dashboard)/policies/page.tsx`

**Confirmation modal text:** "Delete '{policy.name}'? This removes the policy and all its check history. Active policies will stop evaluating immediately."

**Undo via client-side cache** (NOT duplication — a deleted policy cannot be duplicated):
1. Show confirmation modal with the text above
2. Before calling delete API, cache the full policy object in component state (`deletedPolicyCache`)
3. After deletion succeeds, show Sonner toast: "Policy deleted" with "Restore copy" button (NOT "Undo" — because stats/history cannot be restored)
4. If user clicks "Restore copy": call `apiClient.createPolicy()` with the cached policy's fields (type, conditions, enforcement, repos, message, name prefixed with "Restored: "). `isActive: false`. Toast: "Copy restored in paused state. Previous check history was not restored."
5. If restore fails (e.g., plan limit reached): toast error "Could not restore. Policy limit reached ({current}/{max})."
6. Toast auto-dismisses after 8 seconds

#### 3.7 Policy Duplication Handler
**File:** `apps/web/src/app/(dashboard)/policies/page.tsx`

Add `handleDuplicate(policy)`:
1. Call `apiClient.duplicatePolicy(policy.id)`
2. On success: add new policy to local state. Toast: "Policy duplicated. The copy starts inactive in observe mode. Activate it when ready."
3. On plan limit error (403): Show inline toast: "You've reached your plan's policy limit ({current}/{max}). Upgrade or delete existing policies to make room." with link to billing.
4. On other error: generic error toast

#### 3.8 GSAP Page Entrance
**File:** `apps/web/src/app/(dashboard)/policies/page.tsx`

Wrap the posture header and card grid in `GSAPReveal` / `GSAPStagger` for scroll-triggered entrance animation.

**Animation specs:**
- `GSAPReveal` on posture header: `duration={0.6}` `ease="power2.out"` `y={24}` `triggerStart="top 85%"`
- `GSAPStagger` on card grid: `stagger={0.06}` `duration={0.4}` `y={16}` `ease="power2.out"`
- Posture header reveals first, cards stagger in after a 0.2s delay
- All respect `prefers-reduced-motion` (GSAPReveal already handles this)

### Tests (TDD):

#### Unit Tests:
- Search filtering: matches on name, description, repo names
- Pagination: correct page slicing, boundary conditions
- Bulk selection: select all, deselect, partial selection state
- Coverage calculation: unique repo count across policies

### Success Criteria:

#### Automated Verification:
- [x] `pnpm --filter @tinyops/web typecheck` passes
- [ ] Search filtering tests pass
- [ ] Pagination logic tests pass

#### Manual Verification:
- [ ] Posture header shows compliance rate, trend, coverage bar
- [ ] "Need Action" card glows when attention count > 0
- [ ] Policy cards render with all 4 rows (name, meta, conditions, compliance)
- [ ] Empty state shows mockup card and template quick-starts
- [ ] Search filters in real-time with debounce
- [ ] Bulk selection enables action bar
- [ ] Deletion shows undo toast
- [ ] GSAP reveals play on scroll (disabled with reduced-motion)

---

## Phase 4: Policy Detail Page — Restructured Layout and Improved Banners

### Overview
Restructure the detail page with a sticky identity header, always-visible stats, and improved health banners. Add "would have blocked" indicators for observe mode. Rename circuit breaker UI.

### Implementation:

#### 4.1 Sticky Identity Header
**File:** `apps/web/src/app/(dashboard)/policies/[id]/page.tsx` (restructure lines 254-281)

Replace the current header with a sticky section that stays visible on scroll:

**Important:** Check `apps/web/src/app/(dashboard)/layout.tsx` for the dashboard nav height. Use `top-[var(--nav-height)]` or the appropriate pixel offset — NOT `top-0` which would overlap with the main nav.

```
<div className="sticky top-[var(--nav-height,0px)] z-10 bg-surface-primary/80 backdrop-blur-md border-b border-edge pb-4">
  <div className="flex items-center gap-2 mb-1">
    <Link href="/policies"><ArrowLeft /></Link>
    <h1 className="text-lg font-semibold">{policy.name}</h1>
    <EnforcementBadge level={policy.enforcementLevel} />
  </div>
  <p className="text-2xs text-content-tertiary">
    {policyTypeLabel} policy · {repoSummary} · Created {relativeTime}
  </p>
</div>
```

**Responsive:** On mobile (< 768px), make the header non-sticky or collapse it to a single line (name + badge) on scroll-down, show on scroll-up (use `IntersectionObserver` pattern). This preserves vertical space for the Check History list.

**Skeleton loading spec for detail page:** Skeleton header (`Skeleton className="h-10 w-1/2 rounded-lg"`) + 4 skeleton stat cards (`Skeleton className="h-[64px] rounded-xl"` in 4-col grid) + skeleton tab content area (`Skeleton className="h-[200px] rounded-xl"`).

#### 4.2 Always-Visible Stats
**File:** `apps/web/src/app/(dashboard)/policies/[id]/page.tsx` (restructure lines 283-327)

Move stats OUT of the tab area. They render between the sticky header and the tab bar, always visible:

4-column grid (2x2 on mobile) using `StatCard` component:
- **Compliance**: `{passRate}%` with suffix "pass rate". StatCard's built-in trend display handles direction.
- **Checks**: `{evaluationCount}` with "last 7d" suffix
- **Repos**: `{repos.length || 'All'}` with "covered" suffix
- **Error rate**: `{errorRate}%` with suffix "errors". StatCard inverted (lower is better).

**Trend data:** The Policy API returns cumulative counts only (no period-over-period breakdown). Compute approximate trends client-side: use the loaded evaluations list timestamps to split into "last 7 days" vs "prior 7 days" counts. This gives directional accuracy. If fewer than 2 weeks of data, hide trend arrows. Do NOT use the standalone `TrendDelta` component alongside `StatCard` (redundant — `StatCard` has built-in trend display).

The error rate card is clickable when errors > 0 (navigates to Check History tab).

#### 4.3 Improved Health Banners
**File:** `apps/web/src/app/(dashboard)/policies/[id]/page.tsx` (modify lines 329-469)

Banners render between stats and tabs. Changes:

**Auto-paused banner** (was circuit-breaker):
- Title: "Checks temporarily paused"
- Badge: "auto-paused" (not "circuit breaker")
- Description: "Automatically paused after {errorCount} errors to protect your PRs. This usually means your GitHub connection needs attention."
- Actions: "Check connection" (link to /integrations) + "Resume checks" (reset button)
- Remove the cooldown progress bar (confusing). Replace with simple text: "Will auto-retry in {remainingMin} minutes, or resume manually."

**Awaiting banner:**
- Keep as-is, text is already user-friendly

**Erroring banner — add recovery guidance:**
- For error rate: Add "Common causes: GitHub token expired, repository permissions changed, or API rate limits." with link to integrations.
- For high failure rate: Add "Review the failing checks below to understand why PRs aren't passing."

#### 4.4 Observe Mode "Would Have Blocked" Indicators
**File:** `apps/web/src/app/(dashboard)/policies/[id]/page.tsx` (modify Check History tab, lines 533-580)

When policy enforcement is `advisory`:
- Add a summary line above evaluation list: "In observe mode, {wouldHaveBlockedCount} of {totalFailed} failed checks would have blocked PRs at the Require level."
- On each failed evaluation row, add a small amber badge: "would block" to indicate what would happen if promoted

**New field computation:** `wouldHaveBlocked` = evaluation failed AND enforcement is advisory. This is computed client-side from existing data (evaluations already have `passed: boolean`).

#### 4.5 Default Tab and Label Change
**File:** `apps/web/src/app/(dashboard)/policies/[id]/page.tsx` (modify line 134 and tab definitions)

Keep the tab ID as `'overview'` (preserving URL compatibility and existing references), but change the visible label to "Rules" (covers conditions + message + scope). Restructure the tab content with clear sub-section headings: "Conditions", "Violation message", "Scope".

Default `activeTab` stays `'overview'` (now labeled "Rules") — this is what users want to see first: what the policy does.

Tab order: Rules | Check history | Overrides | Settings

If query param `?tab=overview` is present, it still works (ID unchanged). Add URL param support: read `?tab=` on mount to set initial tab.

#### 4.6 Empty States for All Tabs
**File:** `apps/web/src/app/(dashboard)/policies/[id]/page.tsx`

**Check History empty** (already partially exists at lines 556-575, improve it):
- Icon: Clock
- Text: "No checks yet"
- Description: "This policy will evaluate the next time a PR is pushed to {repoSummary}."
- CTA: "Test against recent PRs" button (calls dry-run from Phase 2)

**Overrides empty:**
- Icon: ShieldOff
- Text: "No overrides requested"
- Description: "When a team member needs to bypass this policy for a specific PR, their override request will appear here."

#### 4.7 Concurrent Edit Warning
**File:** `apps/web/src/app/(dashboard)/policies/[id]/page.tsx`

Add a `lastModified` timestamp check. When user opens the detail page, store `policy.updatedAt`. Before any mutation (toggle, promote, delete), re-fetch the policy and compare `updatedAt`. If changed, show a confirmation dialog (NOT just a toast):
- "This policy was modified by another user since you opened it."
- "Last modified: {relative time}"
- Two options: "Refresh (discard my changes)" and "Save anyway (overwrite)"
- This prevents data loss when the user has already started making changes

Also show "Last edited by {userName}" and relative timestamp in the sticky header subtitle for team visibility.

**Self-staleness prevention:** After a successful mutation by the current user, update the local `lastModified` reference to the `updatedAt` value returned by the API response. This prevents the concurrent edit warning from triggering on the user's own changes (e.g., rapidly toggling active/paused twice).

#### 4.8 Deleted Repo Warning
**File:** `apps/web/src/app/(dashboard)/policies/[id]/page.tsx`

In the Conditions tab scope section, cross-reference the policy's repos with the org's known repos (from GitHub integration). If any repo no longer exists or is inaccessible, show a warning badge: "1 repo no longer accessible" with the specific repo name in amber text.

### Tests (TDD):

#### Unit Tests:
- "Would have blocked" count computation
- Relative time formatting
- Concurrent edit detection logic
- Deleted repo detection logic

### Success Criteria:

#### Automated Verification:
- [x] `pnpm --filter @tinyops/web typecheck` passes
- [ ] All unit tests pass

#### Manual Verification:
- [ ] Sticky header stays visible on scroll with blur backdrop
- [ ] Stats are always visible above tabs
- [ ] Auto-paused banner shows human-friendly text with integration link
- [ ] Observe mode shows "would block" badges on failed evaluations
- [ ] "Test against recent PRs" button triggers dry-run and shows results
- [ ] Empty states show on all tabs with appropriate messaging
- [ ] Concurrent edit warning shows when policy is modified by another user

---

## Phase 5: Create Policy Wizard — Humanized Builder and Visual Delight

### Overview
Transform the create wizard from a functional form into a premium, consumer-friendly experience. Humanize the condition builder, add visual delight, improve the type picker, and add post-creation flow with dry-run.

### Implementation:

#### 5.1 Humanized Condition Builder
**File:** `apps/web/src/components/policy-builder/clause-builder.tsx` (modify lines 24-37, 140-182)

**Replace field name dropdowns with human labels:**
- Instead of showing `pr.files` in the check dropdown, show "Files changed in PR" (from `CHECK_LABELS` map in Phase 1)
- Add `(i)` tooltip button next to each check dropdown. On hover/click, shows: description + example from `CHECK_LABELS`
- Tooltip implementation: Use existing `Tooltip` component, positioned to the right of the dropdown

**Improve operator display:**
- Show human-readable operator labels: "greater than" instead of "gt", "contains" instead of "contains" (already readable, but "gt"/"lt" need translation)
- Use `OPERATOR_LABELS` from Phase 1

**Add value hints:**
- Below the value input, show contextual help: "Enter a number" for numeric checks, "Enter a pattern" for matches, etc.
- Use the existing `VALUE_HINTS` map, enhanced with examples

#### 5.2 Improved Policy Type Picker
**File:** `apps/web/src/components/policy-builder/policy-type-picker.tsx` (rewrite)

**Changes:**
- Remove the 2 disabled "Coming soon" types from the main selection grid
- Show only PR Policy as a full-width card with icon, title, description, and checkmark when selected
- Below the card, add a subtle "More policy types coming" text line: "Interested in deploy gates or org-wide rules? Let us know." with a feedback link (e.g., mailto or GitHub issue). This gives users agency instead of a dead end.
- Template section: Show template cards that look like mini `PolicyCard` components (using the static mockup from Phase 1), not just text names

**Template pre-fill explanation:** When a user arrives at the wizard via `/policies/new?template={id}`, show a banner at the top of step 1: "Pre-filled from template: {template.name}. Scope: {all repos / N repos}, Enforcement: {Observe/Warn/Require}." with a "Clear and start blank" link. Enumerating what was pre-filled prevents surprise on later steps.

#### 5.3 Enforcement Level Progression Visualization
**File:** `apps/web/src/components/policy-builder/enforcement-picker.tsx` (modify lines 36-75)

**Add visual progression:**
- Above the 3 options, show a horizontal flow: `Observe → Warn → Require` with connecting arrows
- Each step shows an icon and label
- The currently selected step is highlighted with emerald accent
- Below the flow, add text: "You can change the enforcement level anytime after creation."
- Keep the "Recommended" badge on Observe
- Each level card MUST retain its plain-English description (the existing ones are good: "Watch only. See what would be flagged without affecting merges." for Observe). Ensure these descriptions are always visible, not hidden behind tooltips. A first-timer choosing Observe needs to understand: "Yes, the policy IS active, it just watches instead of blocking."
- Map "advisory" to "Observe" everywhere. The word "advisory" must never appear in user-facing UI. Grep verification in success criteria.

#### 5.4 Improved Scope Picker with GitHub Repo Selector
**File:** `apps/web/src/components/policy-builder/scope-picker.tsx` (rewrite)

**Default behavior:**
- For blank (non-template) policy creation: default to `'specific'` mode with guidance: "We recommend starting with one or two repos to see how your policy works before expanding."
- For template-based creation where template targets all repos (`repos: []`): keep mode as `'all'` (respect the template's intent)
- Add a "Apply to all repos" link that switches to all-repos mode

**Replace manual `owner/repo` typing with a GitHub repo picker:**
- Fetch available repos from the connected GitHub integration via existing `useGitHubRepos` hook (already exists at `apps/web/src/hooks/use-github-repos.ts`)
- Show a searchable multi-select dropdown listing all connected repos
- Users can type to filter, click to select/deselect
- Selected repos appear as removable pill tags below the dropdown (keep existing pill pattern)
- Fallback: if repo fetch fails or returns empty, show the manual `owner/repo` input as a fallback with the format hint

**Repo existence validation at creation time:** When creating the policy, the API should validate that all specified repos are accessible via the connected GitHub integration. Return a warning (not error) for inaccessible repos: "Warning: {repo} could not be verified. The policy will attempt to evaluate but may error." This prevents silently targeting nonexistent repos.

#### 5.5 Live Policy Preview on Final Step
**File:** `apps/web/src/app/(dashboard)/policies/new/page.tsx` (modify step 4 section)

On step 4 (Name + Scope), show a live preview below the form:

**Section title:** "Preview"
**Contents:**
1. A `PolicyCard` component (compact mode) showing how the policy will appear in the list
2. A plain-English preview sentence from `generatePolicyPreview()` (Phase 1)
3. Text: "After creation, you can test this policy against recent PRs."

#### 5.6 GSAP Step Transitions
**File:** `apps/web/src/app/(dashboard)/policies/new/page.tsx`

Replace the current step rendering with animated transitions:
- Step change triggers a `blur(8px) → blur(0)` + `opacity(0) → opacity(1)` + `y(8) → y(0)` animation
- Use Framer Motion `AnimatePresence` with `mode="wait"` for step transitions
- Duration: 300ms, ease-out
- Respect `useReducedMotion` — if reduced motion preferred, use opacity-only fade (150ms)

#### 5.7 Keyboard Shortcut Hints
**File:** `apps/web/src/app/(dashboard)/policies/new/page.tsx` (modify footer area)

Show keyboard hints in the bottom-right of the wizard:
- "Enter — Next step" (when not on final step)
- "Cmd+Enter — Create policy" (on final step)
- Use `text-2xs text-content-tertiary` with `kbd` styling

#### 5.8 Post-Creation Confirmation Flow
**File:** `apps/web/src/app/(dashboard)/policies/new/page.tsx` (add step 5)

After successful creation, instead of immediately redirecting to the policies list:

**Show a confirmation step (step 5):**

**Step indicator handling:** The existing `steps` array (lines 19-24 in new/page.tsx) defines 4 steps for the progress UI. On step 5, HIDE the step progress bar entirely (the confirmation is a result screen, not a wizard step). Show a clean screen with no back navigation.

**Browser back handling:** On successful creation (entering step 5), call `router.replace('/policies/new?created={policyId}')` to replace the browser history entry. This ensures browser Back goes to the policies list (or wherever they came from), NOT back into a stale wizard that could re-submit.

1. **Checkmark animation:** SVG path draw-on animation: `strokeDasharray` + `strokeDashoffset` from full-length to 0 over 400ms with `ease: "power2.out"`, followed by circle fill-in at `opacity 0 → 1` over 200ms. Spring scale on the container: `stiffness: 300, damping: 20`. Under `prefers-reduced-motion`: instant show without animation.
2. Heading: "Policy created"
3. Plain-English preview of what the policy does (from `generatePolicyPreview()`)
4. "Your policy is live and will evaluate on the next PR to {repos}."
5. Four CTAs:
   - "Test against recent PRs" (primary, gradient per brand) — calls dry-run endpoint, shows results inline. **Loading state:** Button shows spinner + "Testing..." text, disabled during the API call (up to 10s). Prevent double-invocation.
   - "View policy" (secondary) — navigates to detail page
   - "Edit this policy" (ghost) — navigates to detail page Settings tab (for users who realize they made a mistake)
   - "Create another" (ghost) — resets wizard

**Dry-run results display (inline on confirmation step):**
- Shows results in a compact list: repo/PR#, passed/failed badge, "would block" indicator
- Each result row is expandable (click to reveal condition-by-condition breakdown)
- Each row has a GitHub link icon (opens PR in new tab)
- Summary: "{passed} of {total} recent PRs would pass this policy"
- "Run again" button at the bottom
- If no recent PRs found: "No recent PRs found in the targeted repos. Push a PR to one of your targeted repos, then come back and test."
- If timeout: show partial results with amber banner (see Phase 2.1 error states)
- If failure: show error with retry button and link to integrations

### Tests (TDD):

#### Unit Tests:
- Human label mapping covers all check types
- Policy preview generation for all condition/enforcement combinations
- Scope default behavior

### Success Criteria:

#### Automated Verification:
- [x] `pnpm --filter @tinyops/web typecheck` passes
- [ ] All unit tests pass

#### Manual Verification:
- [ ] Condition builder shows human-readable labels with tooltips
- [ ] Type picker shows only PR Policy with template cards below
- [ ] Enforcement picker shows Observe → Warn → Require flow
- [ ] Scope defaults to specific repos with guidance text
- [ ] Step 4 shows live policy preview (card + plain-English sentence)
- [ ] Step transitions have blur-in animation (or fade if reduced motion)
- [ ] Post-creation confirmation shows with dry-run option
- [ ] Dry-run results display correctly inline
- [ ] Keyboard shortcuts (Enter, Cmd+Enter) work at each step

---

## Phase 6: Advanced Features — Template Gallery, Diff View, Heat Map, Promotion Preview

### Overview
Build the advanced features from the UX review opportunities: template gallery, policy diff view, enforcement heat map, and promotion impact preview.

### Implementation:

#### 6.1 Policy Template Gallery
**New file:** `apps/web/src/app/(dashboard)/policies/templates/page.tsx`

A dedicated browsable page accessible from:
- The empty state template buttons
- A "Browse templates" link in the policy list header
- The command palette

**Layout:**
- Header: "Policy Templates" with subtitle "Start from a proven pattern"
- Category filter tabs: All | PR Hygiene | Cost Control | Security
- Template cards in a 2-column grid, each showing:
  - Template name and description
  - Mini condition preview (ConditionSyntax compact mode)
  - Enforcement level badge
  - "Use template" button — navigates to `/policies/new?template={id}` with pre-filled fields
  - Required integrations badges (GitHub, Vercel)

**Navigation (definitive):** Templates is a separate page at `/policies/templates` (NOT a filter tab — templates are a different content type, not a filter on policies). Access points:
- "Browse templates" link button in the policies list page header (next to "Create Policy")
- Empty state template quick-starts (navigate to `/policies/new?template={id}`)
- Command palette: "Browse policy templates" navigates to `/policies/templates`
- Filter tabs remain policy-only: `All | Active | Needs Attention`

**Skeleton loading:** 4-6 skeleton cards in 2-col grid (`Skeleton className="h-[180px] rounded-xl"`). Grid spec: `grid grid-cols-1 md:grid-cols-2 gap-4`, card min-height 180px, internal spacing `p-5 gap-3`.

**Responsive:** 1-col on mobile, 2-col on desktop.

#### 6.2 Policy Diff View (Edit Mode)
**New file:** `apps/web/src/components/policies/policy-diff.tsx`

When editing a policy (via the Settings tab or a future edit flow), show a side-by-side diff:

```
┌─ Before ──────────────────┬─ After ───────────────────┐
│ IF pr.lines_changed > 500 │ IF pr.lines_changed > 300 │  ← changed (highlighted)
│ AND pr.review_status = no │ AND pr.review_status = no │  ← unchanged
│                           │ AND pr.age > 5            │  ← added (green)
│ Enforcement: Observe      │ Enforcement: Warn         │  ← changed (highlighted)
│ Repos: All                │ Repos: All                │
└───────────────────────────┴───────────────────────────┘
```

Uses `ConditionSyntax` expanded mode on both sides. Changed lines get `bg-warning/10` highlight. Added lines get `bg-accent/10`. Removed lines get `bg-danger/10` with strikethrough.

**Responsive:** On viewports < 768px, switch to a unified diff view (single column with +/- indicators on the left margin, like GitHub's mobile diff) instead of side-by-side.

This component is used when:
- User clicks "Edit" on a policy and makes changes (shows diff before saving)
- Policy is promoted (shows enforcement level change)

#### 6.2b Policy Edit Flow (Plan Gap — must be built)
**File:** `apps/web/src/app/(dashboard)/policies/[id]/page.tsx` (add to Settings tab or Rules tab)

The detail page currently shows conditions in read-only `ConditionDisplay`. An explicit edit flow is needed:

1. Add "Edit conditions" button on the Rules tab (emerald ghost button)
2. Clicking it transforms the conditions section into an inline `ClauseBuilder` (same component as the wizard) pre-populated with current conditions
3. User makes changes, sees a live diff preview (using `PolicyDiff` from above)
4. "Save changes" button shows the diff confirmation dialog: "Here's what will change:" with before/after
5. On save, calls `apiClient.updatePolicy()` and refreshes the page
6. "Cancel" button discards changes and returns to read-only view
7. Also allow inline editing of: enforcement level (EnforcementPicker), violation message (textarea), and scope (ScopePicker)

**Tab placement (explicit):** ALL editable fields live on the "Rules" tab (conditions, enforcement level, violation message, scope). The "Settings" tab remains for dangerous/destructive actions only (delete policy, notification preferences). This keeps the edit experience unified — one "Edit" button unlocks all fields on one tab.

This addresses the Plan Gap identified in the consumer review — without this, users cannot edit what they created.

#### 6.3 Enforcement Heat Map
**New file:** `apps/web/src/components/policies/enforcement-heatmap.tsx`

A visual grid showing repo-by-policy coverage:
- Rows: repositories (from GitHub integration)
- Columns: active policies
- Cells: colored by enforcement level:
  - Empty (no coverage): `bg-surface-secondary` with dashed border
  - Observe: `bg-accent/8`
  - Warn: `bg-accent/25`
  - Require: `bg-accent/50`
- Hover on cell shows tooltip: "{policy name} covers {repo name} at {level} level"
- **Legend** below the grid showing color key for each enforcement level

**Placement (definitive):** Accessible via a segmented control toggle at the top of the policies list page: `List view | Coverage map`. URL state: `?view=list` (default) or `?view=coverage`. The command palette's "coverage-map" command navigates to `/policies?view=coverage`.

**Interaction with filter tabs and search:** When "Coverage map" is active, the filter tabs and search bar are HIDDEN (they apply to the list view only — the coverage map is a per-repo visualization, not filterable by policy health). The segmented control sits ABOVE where the filter bar would be, making the hierarchy clear.

**Virtualization:** If `repos.length * policies.length > 200` cells, use `react-window` for row virtualization with a fixed/sticky header row (policy names) and fixed/sticky first column (repo names). If below threshold, render all cells directly.

**ARIA grid pattern:** `role="grid"` on the container, `role="row"` on each row, `role="gridcell"` on each cell. Arrow keys navigate between cells. Enter/Space on a cell shows the tooltip. Each cell has `aria-label="{policy name} covers {repo name} at {enforcement level}"`.

**Responsive:** On mobile, horizontal scroll with sticky repo names column. The grid scales down but retains readability.

**Data:** Computed client-side from the policies list (each policy has a repos array). For repos targeting "all", every repo gets a cell.

**Filtering for large grids:** Add a "Show uncovered only" toggle that filters to repos with zero or partial policy coverage. Add a sort option: "Sort by: Name | Coverage (least first)". This prevents cognitive overload when orgs have 30+ repos and 15+ policies.

This is the "aha moment" — users instantly see which repos lack coverage and which policies overlap.

#### 6.4 Promotion Impact Preview
**File:** `apps/web/src/app/(dashboard)/policies/[id]/page.tsx` (modify promotion flow)

When user clicks "Promote to Warn" or "Promote to Require":

Instead of immediately promoting, show a confirmation dialog with:
1. Current level → New level (visual)
2. "In the last 7 days, this policy evaluated {count} PRs."
3. "Of those, {failCount} failed. At the new level, these PRs would have been {warnedAbout/blocked}."
4. List of the most recent 5 failed evaluations with repo/PR# for context
5. Three action buttons:
   - "Promote now" (primary) — immediately promotes
   - "Remind me later" (secondary) — dismisses dialog, shows a subtle badge on the promotion banner ("Promotion pending review") so the user remembers to come back. No backend scheduling needed — this is a UI-only dismissal.
   - "Cancel" (ghost) — closes dialog without action

**Data:** Uses existing `getPolicyEvaluations()` filtered to failures in the last 7 days.

### Tests (TDD):

#### Unit Tests:
- Heat map cell computation from policy data
- Diff generation for condition changes
- Promotion impact summary computation

### Success Criteria:

#### Automated Verification:
- [x] `pnpm --filter @tinyops/web typecheck` passes

#### Manual Verification:
- [ ] Template gallery page renders with categories and filterable templates
- [ ] Template selection pre-fills the create wizard correctly
- [ ] Diff view highlights changes, additions, and removals
- [ ] Heat map shows all repos and policies with correct color coding
- [ ] Promotion preview shows impact summary and recent failures
- [ ] Promotion only proceeds after user confirms

---

## Phase 7: Keyboard and Command Palette — Policy-Specific Shortcuts

### Overview
Add keyboard shortcuts for policy management and integrate policy actions into the command palette.

### Implementation:

#### 7.1 Command Palette Policy Commands
**File:** `apps/web/src/components/command-palette/command-palette.tsx` (extend commands array)

Add new commands:
- `create-policy`: "Create new policy" (group: Actions) → navigates to `/policies/new`
- `browse-templates`: "Browse policy templates" (group: Actions) → navigates to `/policies/templates`
- `view-attention`: "View policies needing attention" (group: Quick Access) → navigates to `/policies?filter=attention`
- `coverage-map`: "View enforcement coverage map" (group: Quick Access) → navigates to `/policies?view=coverage`

#### 7.2 Policy List Page Keyboard Shortcuts
**File:** `apps/web/src/app/(dashboard)/policies/page.tsx`

Use an inline `useEffect` with `addEventListener('keydown', ...)` and cleanup on unmount — NOT `useGlobalShortcuts` (which uses a `g + key` chord pattern for global shortcuts and does not support page-scoped single-key shortcuts).

Guard: skip if `event.target` is an `INPUT`, `TEXTAREA`, `SELECT`, or has `contentEditable`.

Shortcuts:
- `n`: Create new policy (navigate to /policies/new)
- `/`: Focus search input
- `Escape`: Priority order — first clears bulk selection (if any), then on second press clears search. Matches the "most recent action first" pattern from Linear/Notion.
- `?`: Opens keyboard shortcuts help modal (Phase 7.4)

#### 7.3 Policy Detail Page Keyboard Shortcuts
**File:** `apps/web/src/app/(dashboard)/policies/[id]/page.tsx`

Same inline `useEffect` pattern with same input guard.

- `Shift+E`: Navigate to edit mode (Rules tab edit) — modifier to prevent accidental activation during page scanning
- `Shift+D`: Toggle active/paused — modifier since destructive. Toast with 5s undo.
- `t`: Run dry-run test
- `1-4`: Switch tabs (1=Rules, 2=Check History, 3=Overrides, 4=Settings)
- `?`: Opens keyboard shortcuts help modal (Phase 7.4)

#### 7.4 Keyboard Shortcuts Help Panel
**File:** `apps/web/src/components/policies/keyboard-help.tsx` (new)

- `?` shortcut opens a modal listing all available shortcuts in context (Linear pattern)
- Alternatively, register a "Keyboard shortcuts" command in the command palette
- The modal shows shortcuts grouped by page (List page / Detail page / Wizard)

### Tests (TDD):

#### Unit Tests:
- Command palette: new commands are registered and filterable
- Keyboard shortcuts: only fire when appropriate (not during text input)

### Success Criteria:

#### Automated Verification:
- [x] `pnpm --filter @tinyops/web typecheck` passes

#### Manual Verification:
- [ ] Cmd+K shows new policy commands, executing them navigates correctly
- [ ] `n` on policies page opens create wizard
- [ ] `/` focuses search
- [ ] Number keys switch tabs on detail page
- [ ] Shortcuts don't interfere with text input in search or forms

---

## Phase 8: Accessibility and Polish — ARIA, Focus, Motion, Touch

### Overview
Final pass for accessibility compliance, reduced-motion support, touch targets, and visual polish across all Phase 1-7 work.

### Implementation:

#### 8.1 ARIA Labels on Policy Cards
**File:** `apps/web/src/components/policies/policy-card.tsx`

ARIA semantics are defined in Phase 1.5 (PolicyCard component): `role="listitem"` within a `role="list"` container, with `<button>` or `<a>` as the primary click target. `aria-label` includes policy name, health status, enforcement level, and compliance percentage. No `role="article"` (that's for independent content like blog posts).

#### 8.2 Focus Indicators
**Files:** All new components from Phases 1-7

Ensure all interactive elements have visible focus indicators:
- `focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-surface-primary`
- Applied to: PolicyCard, filter tabs, action menu items, bulk selection checkboxes, search input, template cards, heat map cells

#### 8.3 prefers-reduced-motion
**Files:** All components using animation

Audit all animations and ensure they respect reduced motion:
- GSAP reveals: Already handled by GSAPReveal component
- Framer Motion: Use `useReducedMotion()` hook, skip or simplify animations
- Glow pulse on "Need Action" card: Disable pulse, show static glow
- Policy card hover effects: Keep color change, skip any transform
- Step transitions in wizard: Replace blur-in with instant switch
- Constellation (Phase 8.6): Replace with static status dots

#### 8.4 Touch Targets
**Files:** All interactive elements

Ensure minimum 44x44pt touch targets:
- Action menu buttons: `min-h-[44px] min-w-[44px]`
- Filter tab buttons: Already meet size (padded buttons)
- Search input: Already meets size
- Bulk checkboxes: Wrap in `label` with `min-h-[44px]` padding
- Template "Use" buttons: Already meets size

#### 8.5 Screen Reader Announcements
**Files:** Policy list, detail page

- Use `aria-live="polite"` region for:
  - Filter changes: "Showing {count} policies"
  - Bulk action results: "{count} policies activated"
  - Dry-run results: "Test complete: {passed} of {total} passed"
  - Policy state changes: "Policy paused" / "Policy activated"
- Toast notifications already use Sonner which supports `aria-live`

#### 8.6 Policy Pulse Constellation
**New file:** `apps/web/src/components/policies/policy-constellation.tsx`

The "unique touch" from the UX review. A subtle visualization in the posture header:

- Each active policy = a small dot (6px) in a subtle 2D arrangement (not a flat line — slight vertical variance within a 20px band, with horizontal spacing of 12px per dot). This creates a constellation feel rather than a simple status bar.
- Dot color matches health state (emerald = healthy, amber = attention, red = auto-paused)
- When a policy was recently evaluated (within the last 60s polling interval), the corresponding dot pulses. **Pulse animation spec:** Scale: `1 → 1.3 → 1`. Opacity: `0.6 → 1 → 0.8`. Duration: 600ms. Easing: `ease: "power2.out"` for scale-up, `ease: "power1.inOut"` for return. Multiple dots can pulse simultaneously (evaluations are independent).
- **Important limitation:** This reflects "recently evaluated" based on 60s polling, not true real-time. A new evaluation may take up to 60 seconds to trigger a pulse. This is acceptable.

**Data source:** Reuses the existing 60s polling that the sidebar already does. For evaluation recency, compare each policy's most recent evaluation timestamp against the current time.

**Implementation:** SVG with GSAP-animated circles. Under `prefers-reduced-motion`, show static colored dots without pulse animation.

**Placement:** Right side of the posture header, next to the activity indicator.

#### 8.7 Connection Banner Integration
**File:** `apps/web/src/app/(dashboard)/policies/page.tsx` and `policies/[id]/page.tsx`

Add the `ConnectionBanner` component (from Phase 1) at the top of both pages. It checks GitHub integration health via existing API and shows a warning when disconnected. The [Reconnect] link deep-links to the GitHub integration section on the integrations page (`/integrations?highlight=github`) rather than just `/integrations`, so the user knows exactly what to do.

**GitHub scope insufficiency:** If the connection is active but the token lacks required scopes (e.g., only public repos authorized), show an amber (not red) banner: "Your GitHub connection may not have access to all repositories. Re-authorize to grant full repo access." This prevents silent dry-run failures on private repos.

#### 8.8 Notification Preferences Link
**File:** `apps/web/src/app/(dashboard)/policies/[id]/page.tsx` (Settings tab)

Add a "Notification preferences" section to the Settings tab:
- Link to `/settings?tab=notifications` for global notification settings
- Text: "Get notified when this policy catches a violation or encounters errors."
- This links to the existing notification preferences, not a new per-policy system (keep it simple)

### Tests (TDD):

#### Unit Tests:
- ARIA labels contain all required information
- Reduced motion hook correctly disables animations
- Touch target sizing validation

### Success Criteria:

#### Automated Verification:
- [x] `pnpm --filter @tinyops/web typecheck` passes
- [x] `grep -r "circuit.breaker" apps/web/src/ --include="*.tsx" --include="*.ts"` returns 0 UI-facing matches (6 internal references only: constant names, API paths, database enum values)

#### Manual Verification:
- [ ] Tab through entire policies list page — all elements reachable, focus visible
- [ ] Screen reader announces policy card details correctly
- [ ] With `prefers-reduced-motion: reduce`, no animations play
- [ ] All buttons/controls meet 44x44pt minimum on mobile viewport
- [ ] Policy constellation shows colored dots matching health states
- [ ] Constellation dots pulse when evaluations are recent
- [ ] Connection banner shows when GitHub is disconnected
- [ ] Notification link works from Settings tab

---

## Testing Strategy

Tests are integrated into each phase above (TDD approach). Summary:

**Unit tests** (Vitest):
- Phase 1: policy-labels, policy-preview, condition-syntax, renamed health levels
- Phase 2: API endpoints (dry-run, duplicate, bulk actions)
- Phase 3: search filtering, pagination, coverage calculation
- Phase 4: would-have-blocked computation, concurrent edit detection
- Phase 5: human label coverage, preview generation
- Phase 6: heat map computation, diff generation, promotion impact
- Phase 7: command registration, keyboard shortcut behavior
- Phase 8: ARIA labels, reduced-motion behavior

**Integration tests** (Vitest + API):
- Phase 2: Dry-run with real condition evaluation, duplicate independence, bulk action results

**Manual tests** (each phase):
- Visual verification of all new components
- Animation behavior with and without reduced-motion
- Keyboard navigation through all flows
- Mobile viewport (375px) touch target verification and layout check
- Tablet viewport (768px) layout check

**User outcome tests** (end-to-end, after all phases):
- [ ] A first-timer can create a policy from a template and see dry-run results in under 2 minutes
- [ ] A returning user can answer "am I protected? what needs attention?" from the list page in 5 seconds
- [ ] No user-facing text contains: "circuit breaker", "advisory" (as a noun), "evaluation" (use "check" instead), "posture" (internal name only)
- [ ] `grep -rn "circuit.breaker\|\"advisory\"\|\"evaluation\"" apps/web/src/ --include="*.tsx" | grep -v "// \|/\*\|type \|interface \|EvaluationStatus\|advisoryStartedAt\|enforcementLevel.*advisory"` returns 0 matches in user-facing text
- [ ] All empty states (policies list, check history, overrides, templates, search no-results) show guidance and a clear next action
- [ ] All new pages/components render correctly at 375px, 768px, and 1280px viewports

## Responsive Design Specifications

Every component must work on mobile (375px), tablet (768px), and desktop (1280px+). Key breakpoints:

| Component | Desktop (1280px+) | Tablet (768-1279px) | Mobile (< 768px) |
|-----------|-------------------|---------------------|-------------------|
| Posture header metrics | 3-col grid | 3-col grid | 1-col stacked |
| Policy cards | Full layout (4 rows) | Full layout | Rows 3 (conditions) hidden; Row 4 shows % only |
| Detail sticky header | Sticky with full subtitle | Sticky | Non-sticky OR collapse on scroll-down |
| Detail stats | 4-col grid | 2x2 grid | 2x2 grid |
| Template gallery | 2-col grid | 2-col grid | 1-col |
| Heat map | Full grid | Horizontal scroll | Horizontal scroll, sticky repo column |
| Diff view | Side-by-side | Side-by-side | Unified (single-col with +/- indicators) |
| Bulk action bar | Inline in header | Inline | Full-width fixed bottom |
| Wizard keyboard hints | Visible | Visible | Hidden (no physical keyboard) |
| Coverage bar | Full width | Full width | Full width |

## Performance Considerations

- **Policies list:** Client-side search and filtering is fine for < 100 policies (plan limits). No server-side search needed.
- **Dry-run:** Limited to 5 PRs max, with 10s timeout. Uses existing GitHub data fetch pipeline.
- **Constellation:** Pure SVG + GSAP, no DOM manipulation beyond circle transforms. Minimal performance impact.
- **Heat map:** Computed client-side from policy data already in memory. Uses `react-window` row virtualization when cell count exceeds 200 (e.g., 20 policies x 10+ repos). Fixed/sticky header and first column.
- **GSAP animations:** All use `transform` and `opacity` only (GPU-composited). No layout thrashing.
- **Polling:** Reuses existing 60s sidebar polling for attention count. No new polling intervals added.

## New Dependencies

- `react-window` + `@types/react-window`: Required for heat map virtualization (Phase 6.3). Add to `apps/web/package.json`.

## Migration Notes

- The `circuit-breaker` health level rename is a frontend-only change. The database column `circuitBreakerTrippedAt` and API field names remain unchanged. Only user-facing labels change.
- Existing policies are unaffected. The redesign changes how data is displayed, not stored.
- No Drizzle migrations needed (all changes are frontend + new API routes using existing tables).
- The new API endpoints (dry-run, duplicate, bulk) are additive — no existing endpoints change.

## References

- UX Strategist Review: Conducted at start of this conversation
- Consumer Advocate Review: Conducted at start of this conversation
- Brand Identity: `.context/brand-identity.md`
- Existing policies page: `apps/web/src/app/(dashboard)/policies/page.tsx`
- Create wizard: `apps/web/src/app/(dashboard)/policies/new/page.tsx`
- Detail page: `apps/web/src/app/(dashboard)/policies/[id]/page.tsx`
- Policy builder components: `apps/web/src/components/policy-builder/`
- API routes: `apps/api/src/modules/policies/`
- Policy health: `apps/web/src/lib/policy-health.ts`
- Design tokens: `apps/web/src/app/globals.css`
- Command palette: `apps/web/src/components/command-palette/command-palette.tsx`
