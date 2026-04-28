# Onboarding Persistence & Plain Language Implementation Log

## Session: 2026-04-28

### Starting State
- Branch: `feature/onboarding-persistence-and-plain-language`
- Plan reviewed and approved (iteration 2, zero findings across all 4 reviews)
- All phases unchecked — starting fresh implementation

### Work Completed

#### Phase 1: Persistence Utility Module (DONE)
- Created: `apps/web/src/lib/onboarding-persistence.ts`
  - `saveOnboardingProgress()`, `loadOnboardingProgress()`, `clearOnboardingProgress()`
  - 72h TTL, version 1, orgId namespace, terminal step exclusion
  - Shape validation on both read and write
  - All localStorage ops wrapped in try/catch
- Created: `apps/web/src/lib/onboarding-persistence.test.ts`
  - 19 tests, all passing
  - Covers: save, load, clear, TTL expiry, version mismatch, orgId filtering, corrupted JSON, shape validation, QuotaExceededError, missing localStorage

#### Phase 4: Terminology Constants + Label Changes (DONE)
- Created: `packages/shared/src/constants/terminology.ts` — TERMINOLOGY constant
- Modified: `packages/shared/src/index.ts` — added terminology export
- Modified 12 files with label changes:
  - `enforcement-picker.tsx`: "Enforcement Level" → "When a PR fails", aria-label → "PR failure response"
  - `enforcement-badge.tsx`: aria-label → "Policy response: {label}"
  - `policies/new/page.tsx`: step desc → "What happens when a PR fails?"
  - `policies/[id]/page.tsx`: stat → "Checks run", tab → "Check history", empty → "No checks yet"
  - `rule-state-control.tsx`: "Shadow" → "Watch"
  - `shadow-empty-state.tsx`: heading + body text, added naming convention comment
  - `simulation-summary.tsx`: "Shadow Mode" → "Watch Mode", "Shadow Runs" → "Watch Runs", "Evaluations" → "Checks"
  - `confidence-meter.tsx`: status text + aria-label
  - `time-constraints-editor.tsx`: "Schedule Constraints" → "Timing rules"
  - `rules/page.tsx`: badge "Shadow" → "Watch"
  - `rules/[id]/page.tsx`: header, tip, execution badge, modal title + text

### Issues Encountered
- Confidence meter had Unicode curly quotes (U+2018/2019) introduced by the edit tool — fixed with sed
- Vitest tests needed localStorage mock (no jsdom env available) — used Map-based mock at module scope

### Decisions Made
- Used per-file localStorage mock instead of global jsdom (no jsdom in deps)
- Kept scan cache TTL at 24h separate from 72h onboarding progress TTL

### Verification
- TypeScript: clean across both @tinyops/shared and @tinyops/web
- Tests: 126 passing (25 web + 101 shared), 0 failures

#### Phase 2: Resume Banner + Page Integration (DONE)
- Created: `apps/web/src/components/onboarding/resume-banner.tsx`
  - Inline banner with pack name, step info, completedSummary
  - "Continue {packName}" CTA + "Start fresh" with explanatory subtitle
  - AnimatePresence exit animation, useReducedMotion, role="status"
  - Responsive p-3 sm:p-4, mb-8 spacing
- Created: `apps/web/src/components/onboarding/progress-saved-indicator.tsx`
  - Transient "Progress saved" text, 1.5s visibility, aria-live="polite"
- Modified: `apps/web/src/app/(dashboard)/onboarding/page.tsx`
  - Added useSession for orgId, loadOnboardingProgress/clearOnboardingProgress
  - URL param (?pack=) takes precedence over saved progress
  - Already-activated pack check via apiClient.listPacks()
  - StorageEvent listener for multi-tab sync (deletions only)
  - "Skip setup" converted from Link to button with clearOnboardingProgress
  - Resume banner wrapped in own AnimatePresence (picker view is outside main one)
  - Sub-flows receive initialState + isResuming props
- Modified props for: pack-onboarding.tsx, onboarding-scan-flow.tsx, custom-rule-onboarding.tsx
  - Added initialState? and isResuming? to interfaces (Phase 3 implements the logic)

#### Phase 3: Sub-Flow Persistence (DONE)
- Modified: `apps/web/src/components/onboarding/pack-onboarding.tsx`
  - Hydrates step/repo/threshold/channel from initialState on mount
  - Saves progress on forward step advance (highWaterStep watermark)
  - Debounced config saves (500ms via useRef/setTimeout)
  - Saves immediately on integration connect
  - Backward-regression logic: if initialState step > 1 but health check fails, regress to step 1 with yellow alert
  - beforeunload handler during activation
  - ProgressSavedIndicator near progress bar
  - clearOnboardingProgress on successful activation
  - Resume progress bar animation (0% → saved% over 600ms)
- Modified: `apps/web/src/components/onboarding/onboarding-scan-flow.tsx`
  - SCAN_CACHE_TTL: 5min → 24h
  - clearOnboardingProgress on success step
  - initialState prop accepted (interface ready for future hydration)
- Modified: `apps/web/src/components/onboarding/custom-rule-onboarding.tsx`
  - Hydrates step/provider/template/repo from initialState
  - Saves progress on forward step 2 (only persist when past step 1)
  - "Skip setup" converted from Link to button + clearOnboardingProgress
  - clearOnboardingProgress on successful rule creation
  - ProgressSavedIndicator near progress bar

#### Phase 5: Transition Hints for Renamed Terms (DONE)
- Created: `apps/web/src/components/ui/transition-hint.tsx`
  - Shows "(previously: X)" for 30 days after first encounter
  - localStorage-backed with firstSeen timestamp
  - All ops wrapped in try/catch, graceful fallback
- Applied hints to 4 locations:
  - `enforcement-picker.tsx`: "(previously: Enforcement Level)" below heading
  - `rule-state-control.tsx`: "(previously: Shadow)" below toggle
  - `time-constraints-editor.tsx`: "(previously: Schedule Constraints)" inline with heading
  - `policies/[id]/page.tsx`: "(previously: Evaluations)" above tabs when Check history tab active

### Next Steps
- Phase 6: End-to-end verification (manual testing)
- No commits made — awaiting user instruction
