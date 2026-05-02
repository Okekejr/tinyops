# Policy Simulation UX Implementation Log

## Session: 2026-05-02

### Starting Point
- Branch: feature/issue-96 (from origin/main)
- Plan: docs/projects/policy-simulation-ux/implementation-plan.md
- All 5 phases unchecked — starting fresh
- Plan passed: senior review, consumer review, UX review, validation review, codebase audit — all zero findings

### Work Completed
- Phase 1: Backend Tune-Up — all 5 changes applied
  - Modified: `apps/api/src/modules/policies/enforcement.service.ts` — fixed `wouldHaveBlocked` (line 301: `=== 'block'` → `!== 'block'`), increased clamp max (line 249: 10 → 20)
  - Modified: `apps/api/src/modules/policies/policies.service.ts` — added `getPromotionProgress()` method, updated `findById()` to include `promotionProgress` in response
  - Modified: `packages/shared/src/types/policy.ts` — added `PromotionProgress` interface
  - Modified: `apps/web/src/lib/api-client.ts` — changed default limit from 5 to 10
- Verified: `@tinyops/shared` builds clean. API build has pre-existing errors in notification modules (unrelated).

### Issues Encountered
- API build has pre-existing TS errors in `suppression.service.ts`, `system-alert.listener.ts`, `unsubscribe.controller.ts` (missing `expiresAt` column, missing `@nestjs/event-emitter` module). Not related to our changes.

- Phase 2: SimulationPanel Component — created
  - Created: `apps/web/src/components/policies/simulation-panel.tsx` — 340 lines
  - Slide-over panel with backdrop, focus trap, body scroll lock, focus return
  - Summary card with segmented bar, enforcement-aware messaging, all-pass/all-fail states
  - Staggered result rows, ConditionBreakdown sub-component
  - Running state with rotating messages, error state, empty state, stale results banner
  - Full accessibility: aria-labelledby, focus trap, escape key, reduced motion

- Phase 3: PromotionProgress Component — created
  - Created: `apps/web/src/components/policies/promotion-progress.tsx` — 110 lines
  - Dual-axis progress (days + evaluations), animated bar, criteria checklist
  - Projection with guardrails (min sample, cap at 10+ weeks)
  - Simulate CTA button, explanation text

- Phase 4: Wire Into PolicyDetailPage — complete
  - Modified: `apps/web/src/app/(dashboard)/policies/[id]/page.tsx`
  - Added imports for SimulationPanel + PromotionProgress
  - Updated PolicyDetail type to include promotionProgress
  - Added showSimulation state, updated handleDryRun with guard + panel open
  - Updated keyboard shortcut: `t` toggles panel, added deps to useEffect
  - Added "Simulate" button to sticky header
  - Added PromotionProgress between stats and health banners
  - Added SimulationPanel after Tabs
  - Replaced old inline dry-run UI with simplified empty state
  - Updated handleSaveEdit: re-fetch fresh policy, clear results, toast with Simulate action
  - Updated handleToggle + handlePromote: re-fetch fresh policy instead of stale spread
  - Updated screen reader announcement

- Phase 5: Hardening — audit debt cleanup — complete
  - Modified: `apps/api/src/modules/policies/policies.controller.ts` — added Zod validation to test-evaluate endpoint
  - Modified: `apps/web/src/app/(dashboard)/policies/[id]/page.tsx` — replaced silent catch with reposFetchFailed state + warning
  - Modified: `apps/api/src/modules/policies/enforcement.service.ts` — fixed double type casts, increased getOrgRepos to 100, added withTimeout (3s cap per fetch)
  - Modified: `apps/api/src/modules/policies/policies.service.ts` — made findById orgId required
  - Modified: `apps/api/src/modules/policies/policies.service.test.ts` — updated test call sites for new signatures

### Decisions Made
- Used `as PolicyDetail` assertion for initial load `setPolicy()` since API response shape matches but TS can't infer `promotionProgress` from the generic `getPolicy` return type
- Kept eslint-disable on keyboard useEffect but added showSimulation + dryRunning to deps (startEditing/handleToggle still captured via closure — acceptable since they reference stable state)
- Progress component `indeterminate` prop requires passing `value={0}` to satisfy required prop

### Verification
- `@tinyops/shared` build: PASS
- `@tinyops/web` build: PASS
- `@tinyops/api` tests: 667 passed, 0 failed
- API build: pre-existing errors in notification modules (unrelated)

### Next Steps
- Implementation complete. All 5 phases done. Ready for manual testing in browser.
