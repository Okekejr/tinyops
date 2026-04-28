# Delete Confirmation & Onboarding Implementation Log

## Session: 2026-04-28

### Work Completed

#### Phase 1: Shared ConfirmationModal & Delete Fixes (COMPLETE)
- Created: `apps/web/src/components/ui/confirmation-modal.tsx`
- Modified: `apps/web/src/app/(dashboard)/policies/page.tsx`
- Modified: `apps/web/src/components/schedules/freeze-window-list.tsx`

#### Phase 2: Org Scan API Endpoint (COMPLETE)
- Modified: `packages/shared/src/types/integration.ts` — defaultBranch? on GitHubRepo
- Created: `packages/shared/src/types/org-scan.ts` — scan types
- Modified: `packages/shared/src/index.ts` — export org-scan types
- Modified: `apps/api/src/modules/integrations/providers/github.provider.ts` — defaultBranch mapping
- Modified: `apps/api/src/modules/integrations/base.provider.ts` — HttpError class
- Modified: `apps/api/src/modules/policies/policies.service.ts` — async generateSlug with uniqueness
- Created: `apps/api/src/modules/integrations/org-scan.service.ts` — scan service
- Modified: `apps/api/src/modules/integrations/integrations.controller.ts` — scan endpoint
- Modified: `apps/api/src/modules/integrations/integrations.module.ts` — register OrgScanService
- Modified: `apps/web/src/lib/api-client.ts` — scanOrg method

#### Phase 3 + 4: Scan UI, Suggestion Checklist, Apply & Celebration (COMPLETE)
- Created: `apps/web/src/components/onboarding/org-scan-reveal.tsx`
  - Calibrated fake progress (reaches 85% in ~34s, jumps to 100% on response)
  - Progressive finding reveal with 400ms stagger (reduced-motion aware)
  - Expandable finding cards with GitHub links
  - Summary stat cards (not pipe separators)
  - Partial results warning banner
  - Zero repos state (distinct from zero findings)
  - Error states: token expired, 403, rate limit, generic
  - Permissions note: "We don't modify anything"
  - AbortController for cancellation
  - Cancel button during scan
- Created: `apps/web/src/components/onboarding/suggestion-checklist.tsx`
  - Grouped by category (branch-protection, code-review, testing, pr-quality)
  - Inline reason on each card (not hidden)
  - "Watch-only" badge (not "Advisory")
  - Plan-limit awareness: warning + disabled Apply when over quota
  - Expandable repo list ("+N more" clickable on both mobile/desktop)
  - Select all / deselect all
  - Dynamic CTA: "Apply N policies in watch-only mode"
  - Partial failure state: succeeded items shown as green, failed as red with retry
  - Keyboard accessible checkboxes with role="checkbox"
  - Intro copy explaining what a policy is
  - Advisory mode explanation below checklist
- Created: `apps/web/src/components/onboarding/onboarding-scan-flow.tsx`
  - Full orchestrator with steps: loading → connect → scan → suggestions → applying → success
  - GitHub connection gate (checks health on mount, shows loading state)
  - Inline GitHub connect flow (reuses PackOnboarding pattern)
  - Plan-limit-aware bulk creation with:
    - Local mutable state to avoid stale closure
    - Per-item progress counter
    - Idempotency via appliedSuggestionIds Set
    - Plan-limit short-circuit
    - Partial failure recovery with retry
  - beforeunload navigation guard during applying
  - Celebration screen with staggered animation (400ms total)
  - "What happens next" items with icons
  - Dashboard redirect + "explore policies" link
  - Progress bar matching PackOnboarding pattern
- Modified: `apps/web/src/components/onboarding/problem-picker.tsx`
  - Added onSelectScan prop
  - Role-aware scan card (disabled for member/contributor, "Admin only" badge)
  - "Recommended" badge for admins
  - Two-section layout: Recommended (scan) + "Or choose a setup" (packs)
- Modified: `apps/web/src/app/(dashboard)/onboarding/page.tsx`
  - Added 'scan' view type
  - handleSelectScan handler
  - OnboardingScanFlow in AnimatePresence block
  - Passed onSelectScan to ProblemPicker

### Decisions Made
- Phase 3 and Phase 4 were implemented together since the OnboardingScanFlow orchestrator naturally contains both the UI and the apply logic
- Removed 'warning' variant from ConfirmationModal (Button doesn't support it)
- Used manual Promise-based semaphore for concurrency (p-limit ESM issues)
- HttpError class is backward-compatible
- generateSlug has 20-retry + timestamp fallback

### Verification
- `pnpm --filter @tinyops/shared build` — passes
- `pnpm --filter @tinyops/api build` — passes
- `pnpm --filter @tinyops/web build` — passes (all phases)

### Summary
All 4 phases implemented:
- 3 new files in shared types
- 3 new files in API
- 3 new frontend components
- 5 modified existing files
- All builds pass clean
