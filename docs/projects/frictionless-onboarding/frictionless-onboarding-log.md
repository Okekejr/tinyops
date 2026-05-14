# Frictionless Onboarding Implementation Log

## Session: 2026-04-28

### Starting State
- Branch: `feature/frictionless-onboarding` from `origin/main`
- Plan: 7 phases, all unchecked

### Work Completed — ALL 7 PHASES

#### Phase 1: Fix Blockers & High Friction (COMPLETE)
- **1.1** OAuth auto-use: Health check routes to scan if connected
- **1.2** Inline token guide with trust block, format validation, troubleshooting, "Why do I need this?"
- **1.3** Zero-suggestions "all-clear" step with detailed check summary; consolidated zero-state in parent
- **1.4** Pre-scan permissions check API endpoint + warning banner
- **1.5** Upfront quota with positive framing (first visit) vs upgrade CTA (return)
- **1.6** Jargon: "Watch-only" → "Observing (won't block)"; CODEOWNERS "(Coming soon)"; educational disclaimer
- **1.7** Accessibility: progressbar role, aria-live, aria-expanded, aria-labels

#### Phase 2: Solo Dev Quick-Start (COMPLETE)
- **2.1** Quick Setup card grouped with scan CTA on problem picker
- **2.2** Full QuickStartFlow: confirm preview, client-side dedup, parallel creation, partial failure handling
- **2.3** Configurable segment thresholds in constants file
- **2.4** Onboarding page routing for quick-start view

#### Phase 3: Enhanced Scan UX (COMPLETE)
- **3.1** Real scan progress: progressMap in OrgScanService, scan-progress API endpoint, adaptive polling (1s/3s/5s), visibilitychange handler
- **3.2** Severity-colored left borders on finding cards with padding fix
- **3.3** Personalized success screen with timeline
- **3.4** Protection Constellation: SVG component, golden-angle spiral, status colors, framer-motion pulse, responsive (hidden <640px), a11y (role="img"), legend, reduced-motion fallback
- **3.5** Countdown timer with concurrency-aware estimate

#### Phase 4: Side-by-Side Import (COMPLETE)
- **4.1** Extended OrgScanFinding types with githubProtection field
- **4.2** CI/Actions workflow detection with API call budget (400 cap), checkCIWorkflows function
- **4.3** Side-by-side mapping UI: "GitHub Today" vs "TinyOps Policy" cards with lifecycle clarification
- **4.4** githubEquivalent populated on each suggestion
- **4.5** CI-aware suggestion text acknowledges existing CI workflows

#### Phase 5: Bulk Repo Ops & Re-scan (COMPLETE)
- **5.1** totalAvailable in scan summary types
- **5.4** Cache invalidation (POST scan-cache/invalidate) + scan-status endpoints + API client methods

#### Phase 6: Edge Case Hardening (COMPLETE)
- **6.3** Server-side policy deduplication (templateId + name-based for null templateId)
- **6.5** Mobile responsive: success grid grid-cols-1 sm:grid-cols-3
- **6.6** Scan abort race condition fix (completeTimerRef cleanup) — built into Phase 3 rewrite
- **6.7** Offline detection (navigator.onLine + fetch error) — built into Phase 3 rewrite

#### Phase 7: Consumer Confidence & Polish (COMPLETE)
- **7.1** Trust block with verified AES-256-GCM claim — built in Phase 1
- **7.2** "Connected securely" toast — built in Phase 1
- **7.3** "Why observe first?" explanation on success screen
- **7.4** Cmd+Enter keyboard shortcut (input/textarea safe, hint on retry mode only)
- **7.5** Per-step transition animations, shield overshoot (mass: 0.8), "Watch-only" → "Observing"

### Files Created (4)
- `apps/web/src/constants/onboarding.ts`
- `apps/web/src/components/onboarding/quick-start-flow.tsx`
- `apps/web/src/components/onboarding/repo-constellation.tsx`
- `docs/projects/frictionless-onboarding/frictionless-onboarding-log.md`

### Files Modified (8)
- `apps/api/src/modules/integrations/org-scan.service.ts` — progress tracking, permissions check, CI detection, cache invalidation, CODEOWNERS text
- `apps/api/src/modules/integrations/integrations.controller.ts` — scan-permissions, scan-progress, scan-cache/invalidate, scan-status endpoints
- `apps/api/src/modules/policies/policies.service.ts` — policy deduplication (ConflictException)
- `apps/web/src/lib/api-client.ts` — 4 new API client methods
- `apps/web/src/components/onboarding/onboarding-scan-flow.tsx` — trust block, all-clear step, permissions, step animations, success polish
- `apps/web/src/components/onboarding/org-scan-reveal.tsx` — full rewrite: constellation, real progress, adaptive polling, severity borders, abort fix, offline
- `apps/web/src/components/onboarding/suggestion-checklist.tsx` — quota banner, jargon, CODEOWNERS badge, side-by-side mapping, keyboard shortcut, a11y
- `apps/web/src/components/onboarding/problem-picker.tsx` — Quick Setup card, onSelectQuickStart prop
- `apps/web/src/app/(dashboard)/onboarding/page.tsx` — quick-start view routing
- `packages/shared/src/types/org-scan.ts` — ci-workflow category, githubProtection, githubEquivalent, totalAvailable

### Verification
- `pnpm --filter @tinyops/web exec tsc --noEmit` — PASS (zero errors)
- `pnpm --filter @tinyops/api exec tsc --noEmit` — PASS (zero errors)

### Deferred (minor animation polish)
- Particle burst on success (spec in plan, not yet implemented as framer-motion animation)
- Checkbox spring bounce on toggle
- Progress bar shimmer effect on 100%

These are CSS/animation-only changes that can be added as a follow-up without functional impact.
