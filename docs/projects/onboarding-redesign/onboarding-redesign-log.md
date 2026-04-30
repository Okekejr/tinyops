# Onboarding Redesign Implementation Log

## Session: 2026-04-30

### Work Completed

**Phase 1: Shared Onboarding Shell & Step Indicator**
- Created: `apps/web/src/components/onboarding/step-indicator.tsx` — segmented step indicator with completed/current/upcoming states, animated connecting lines, mobile compact mode
- Created: `apps/web/src/components/onboarding/onboarding-shell.tsx` — shared wrapper with dot-grid background, ambient emerald glow, Logo wordmark, step indicator slot, directional blur-in/out content transitions
- Modified: `apps/web/src/app/(dashboard)/onboarding/page.tsx` — now uses OnboardingShell, manages step state centrally, passes step configs per flow view
- Modified: `apps/web/src/components/onboarding/pack-onboarding.tsx` — removed duplicate progress bar and header, added `onStepChange` prop
- Modified: `apps/web/src/components/onboarding/custom-rule-onboarding.tsx` — removed duplicate progress bar and header, added `onStepChange` prop
- Modified: `apps/web/src/components/onboarding/quick-start-flow.tsx` — removed duplicate progress bar and header, added `onStepChange` prop via step map
- Modified: `apps/web/src/components/onboarding/onboarding-scan-flow.tsx` — removed duplicate progress bar and header, added `onStepChange` prop via step map

**Phase 2: Picker Hub Redesign**
- Created: `apps/web/src/components/onboarding/pack-preview-mockups.tsx` — Tailwind-rendered product UI mockups for PR Health (SVG gauge), Cost Guard (budget bar), Deploy Safety (Slack notification)
- Modified: `apps/web/src/components/onboarding/problem-picker.tsx` — complete visual overhaul: RevealHeading blur-in, two prominent top cards (Scan + Quick Start), bento grid with embedded pack mockups, GSAPStagger animations, section-number styling
- Modified: `apps/web/src/components/onboarding/resume-banner.tsx` — added glow-accent border, blur-in entrance animation

**Phase 3: Pack Onboarding Visual Upgrade**
- Modified: `apps/web/src/components/onboarding/pack-onboarding.tsx`:
  - Step 1: Added preview mockup panel (dims/lights with connection state), branded provider icon backgrounds (#24292f for GitHub, etc.), token context hints showing what each integration unlocks, blur-in animation on token form expansion
  - Step 2: Added live-updating mockup panel with glow-accent border that reflects user's config values in real-time
  - Step 3: Added cross-grid background texture, glow-accent wrapper around scan component
  - Step 4: Replaced generic ShieldCheck with full pack mockup + glow, added stat cards grid, "What happens next" icon cards, MagneticButton on CTA, radial glow backdrop

**Phase 4: Custom Rule & Quick Start Flow Upgrades**
- Modified: `apps/web/src/components/onboarding/custom-rule-onboarding.tsx`:
  - Branded integration card backgrounds (GitHub #24292f, Vercel black, Supabase green, Slack purple, Email accent)
  - Selected state: glow-accent ring
  - YAML preview: styled code panel with window dots, line numbers, accent-colored keys
  - Test step: terminal mockup with animated progress lines instead of spinning Zap
  - Success: ShieldCheck with glow-accent instead of PartyPopper (anti-brand for dev tools)
- Modified: `apps/web/src/components/onboarding/quick-start-flow.tsx`:
  - Stat cards upgraded with border treatment
  - MagneticButton on dashboard CTA

**Phase 5: GitHub Scan Flow Visual Touches**
- Modified: `apps/web/src/components/onboarding/onboarding-scan-flow.tsx`:
  - Branded GitHub card (#24292f background)
  - Perspective grid behind scan visualization
  - glow-accent wrapper around OrgScanReveal
  - Stat cards upgraded with border treatment
  - MagneticButton on success CTA

**Phase 6: Accessibility & QA**
- OnboardingShell: `useReducedMotion` skips blur transitions and ambient glow
- StepIndicator: `role="progressbar"` with aria-valuenow/min/max, `aria-current="step"` on current step, labels hidden on mobile (compact mode)
- All GSAP components already respect `prefers-reduced-motion` (from gsap-animations.tsx)
- All Framer Motion components already use `useReducedMotion` in Quick Start and Scan flows

### Decisions Made
- Kept sub-component internal AnimatePresence for intra-step transitions (e.g., token form expansion) — the shell handles between-step transitions
- Used string-to-number step mapping in quick-start and scan flows (they use string-based step state internally) rather than refactoring to numeric steps
- Preserved all existing persistence behavior — no changes to onboarding-persistence.ts

### Issues Encountered
- None — build passes clean after each phase

### Next Steps
- Build passes, all phases complete
- Ready for visual review in browser
