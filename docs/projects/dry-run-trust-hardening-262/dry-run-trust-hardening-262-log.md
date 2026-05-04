# Dry-Run Trust Hardening #262 Implementation Log

## Session: 2026-05-04

### Starting State
- Branch: `feature/issue-262` (fresh from main)
- Plan: 7 phases, reviewed 3x, audited, approved

### Work Completed

#### Phase 1: Unit Tests + Clarifying Comment
- Added clarifying comment at `enforcement.service.ts:429`
- Fixed stale Phase 6 doc comment at line 312
- Added `mockFindById` and `mockListRepos` to test infrastructure
- Wrote 9 new unit tests for `dryRunPolicy()` — all pass
- 56/56 tests pass (47 existing + 9 new)

#### Phase 2: Close Issue #262
- Posted detailed comment with truth table and evidence
- Closed as "not planned" (false positive)

#### Phase 3: Fix Frontend Inconsistency
- Renamed `isObserveMode` → `isSubBlockLevel` (6 references in single file)
- Extended definition to include `warn` level
- Updated observe mode banner with enforcement-level-aware text
- Web build passes

#### Phase 4: Enforcement-Aware Badges
- Added `enforcementLevel` prop to `ResultRow` in SimulationPanel
- Implemented mutually exclusive badges: amber "would block" (advisory/warn) vs red "would block merge" (block)
- Badges placed trailing with `ml-auto` for visual hierarchy
- Exported `ConditionBreakdown` from simulation-panel.tsx
- Created `PostCreationResultRow` component in policies/new with expand/collapse + condition breakdown
- Updated "Run again" button with loading state
- Updated SummaryCard block-level message: "would be blocked at merge"
- Web build passes

#### Phase 5: Surface Data Confidence
- Added `dataConfidence` optional field to `DryRunResult` in shared types
- Refactored `enforcement.service.ts` to import `DryRunResult` from `@tinyops/shared` (single source of truth)
- Added per-PR `failedFetches` tracking INSIDE the for loop (not outside — prevents cross-PR accumulation)
- Added confidence indicator in `SummaryCard` (summary-level AlertTriangle)
- Added per-row confidence in expanded state with `InfoTooltip` (accessible, no `title` attr)
- Shared build, API tests, web build all pass

#### Phase 6: Support Merged PR Testing
- Extended `ProviderContext` with `state?: 'open' | 'merged'`
- Added `state` to Zod schema in controller with default `'open'`
- Added `state` param to `dryRunPolicy()` — passes to PR list fetch only (not condition data fetches)
- Updated GitHub provider: `state=closed` + `merged_at` filter + `sort=updated&direction=desc`
- Updated API client `testEvaluatePolicy` to accept `state`
- Added `prState` and `onPrStateChange` optional props to `SimulationPanel`
- Added accessible `role="radiogroup"` toggle with `aria-checked`
- Added state-aware empty state with "Try recently merged" CTA
- Added merged results scope indicator
- Wired toggle through parent page with race-condition-safe `handlePrStateChange`
- Fixed `handleDryRun` signature to accept `stateOverride`, wrapped all onClick references
- Web build passes

#### Phase 7: Promotion Guardrail + All-Pass Warning
- Added "Tip: run against recently merged PRs" hint when all pass with 5+ PRs
- Enhanced existing promotion preview (no new dialog):
  - Simulation nudge (soft gate — button always enabled, advisory warning)
  - Server-side stats via `policy.evaluationCount`
  - `danger` variant for promote-to-block button
  - `aria-describedby` for block/warn level warnings
  - Post-promotion cleanup (`setShowPromotionPreview(false)`)
- Added `<kbd>T</kbd>` hint next to Simulate button
- Web build passes, all 56 API tests pass

### Files Modified
- `apps/api/src/modules/policies/enforcement.service.ts` — comment, DryRunResult import, dataConfidence, state param
- `apps/api/src/modules/policies/enforcement.service.test.ts` — 9 new tests, mock additions
- `apps/api/src/modules/policies/policies.controller.ts` — Zod state param
- `apps/api/src/modules/integrations/base.provider.ts` — ProviderContext state field
- `apps/api/src/modules/integrations/providers/github.provider.ts` — merged PR support
- `apps/web/src/components/policies/simulation-panel.tsx` — badges, confidence, toggle, all-pass tip
- `apps/web/src/app/(dashboard)/policies/[id]/page.tsx` — isSubBlockLevel, promotion preview, prState, kbd hint
- `apps/web/src/app/(dashboard)/policies/new/page.tsx` — PostCreationResultRow, ConditionBreakdown import
- `apps/web/src/lib/api-client.ts` — state param on testEvaluatePolicy
- `packages/shared/src/types/policy.ts` — dataConfidence field
- `docs/projects/phase-6-enforcement-policies/implementation-plan.md` — stale comment fix

### Decisions Made
- Used `danger` variant instead of `destructive` (not in design system)
- Used async/await instead of .then/.catch for `handlePrStateChange` to satisfy lint rules
- Kept promotion as soft gate (not hard) since dryRunResults has no server-side persistence
- Set `conditionsEditedSince` tracking as Phase 7 deferred — all other Phase 7 items complete

### Next Steps
- No more phases to implement
- Ready for commit + PR when instructed
