## AI Context Summary

- **Purpose**: Redesign the onboarding flow with the same premium visual language established in the landing page redesign
- **Use When**: Implementing the onboarding visual overhaul (Issue #38 Phase 3)
- **Key Components**: Onboarding page, ProblemPicker, PackOnboarding, CustomRuleOnboarding, QuickStartFlow, OnboardingScanFlow, ResumeBanner
- **Critical Dependencies**: GSAP animation components, brand Logo/LogoMark, design tokens in globals.css, existing onboarding persistence layer
- **Common Patterns**: Bento grids with embedded mockups, GSAP scroll/entrance animations, gradient glows, blur-in reveals, accent step indicators
- **Related Files**: `.context/brand-identity.md`, `docs/projects/landing-visual-redesign/implementation-plan.md`

# Onboarding Flow Visual Redesign — Implementation Plan

**Issue**: #38 Phase 3
**Branch**: `feature/issue-38-onboarding-redesign`
**Estimated effort**: ~20–24 hours across 6 phases

## Skills To Be Used

- **manage-tests**: Use in Phase 6 for verifying animation accessibility and component rendering

## Overview

The onboarding flow is the first experience after signup. The landing page and auth pages now use premium visual patterns (GSAP animations, gradient glows, embedded product mockups, bento grids). The onboarding still uses generic cards, basic Lucide icons, and plain forms. This creates a jarring quality drop at the most critical conversion moment.

This plan transforms every onboarding screen to match the established visual language while preserving all existing functionality (progress saving, resume, skip, token validation, role-based access, scan caching).

## Current State Analysis

### What exists:
- **5 views**: Picker hub, Pack Onboarding (4 steps), Custom Rule (3 steps), GitHub Scan (4 steps), Quick Start (3 steps)
- **Persistence**: localStorage with 72-hour TTL, version-keyed, org-scoped (`apps/web/src/lib/onboarding-persistence.ts`)
- **Resume**: Banner with progress meta, validates pack still exists and isn't already activated
- **Accessibility**: `useReducedMotion` in Quick Start and Scan flows, `aria-live` regions, `role="progressbar"`
- **Visual state**: Plain cards with Lucide icons, thin accent progress bar, basic form inputs, centered text success screens

### Key Discoveries:
- All onboarding components share the same visual skeleton: progress bar → header → AnimatePresence content → footer nav. This is a shared layout opportunity.
- The picker (`problem-picker.tsx:88–206`) is a vertical list of buttons. No visual hierarchy differentiating the paths.
- Pack onboarding step 4 ("Activate") and all success screens use the same `ShieldCheck` icon in a rounded-2xl box. No product preview of what was just set up.
- The `org-scan-reveal.tsx` (525 lines) and `pack-scan-reveal.tsx` (326 lines) already have sophisticated animation (pulsing progress, staggered findings, constellation viz). These need lighter visual touches, not rewrites.
- Token input screens in all flows are identical: label + input + button. No preview of what the integration unlocks.
- The `before-after.tsx` pattern from the landing page (terminal mockup with blur-in toggle) would be perfect for showing "before TinyOps" vs "after" in the picker.

## What We're NOT Doing

- Changing onboarding business logic, API calls, or data flow
- Modifying persistence layer (onboarding-persistence.ts) or its tests
- Adding new onboarding paths or removing existing ones
- Changing the scan components' core behavior (org-scan-reveal, pack-scan-reveal, repo-constellation, suggestion-checklist)
- Rewriting the PR Health onboarding at `/dashboard/pr-health/onboarding` (separate scope)
- Adding database changes or new API endpoints
- Building a YAML live editor or visual rule builder (that's a separate feature)

## Implementation Approach

**Strategy**: Work outside-in. Start with the shared layout shell and step indicator that wraps every flow, then redesign the picker hub (the first thing users see), then upgrade each flow's visual treatment from most impactful to least.

**Animation philosophy**: Use GSAP for entrance orchestrations (the first time content appears on a step). Use Framer Motion for interactive state changes (connecting, expanding, toggling). Respect `prefers-reduced-motion` everywhere.

**Mockup approach**: Build small Tailwind-rendered UI previews (like `hero-mockup.tsx` and `bento-protect.tsx`) rather than screenshots. These render at any size and animate.

---

## Phase 1: Shared Onboarding Shell & Step Indicator

### Overview
Extract the repeated layout (background, logo header, progress indicator, navigation) into a shared shell component. Replace the thin progress bar with a richer segmented step indicator.

### Implementation:

#### 1. Onboarding Shell Component
**File**: `apps/web/src/components/onboarding/onboarding-shell.tsx` (new)
**Purpose**: Wraps every onboarding view with consistent visual treatment.

```
Structure:
- Fixed fullscreen overlay with bg-surface-primary
- Subtle bg-dot-grid background pattern (opacity-[0.03])
- Centered content container (max-w-lg, responsive padding)
- Top bar: Logo wordmark (left) + skip button (right)
- Segmented step indicator (below header)
- Content slot (children)
- Bottom navigation slot (back/continue)
- Ambient glow at bottom (breathing gradient, optional)
```

**Visual treatment:**
- Background: `bg-surface-primary` with `bg-dot-grid opacity-[0.03]` for subtle texture
- Ambient bottom glow: `radial-gradient` with emerald at 5% opacity, positioned at bottom center, 8s breathe animation
- Logo uses `Logo` component (size="sm") not just `LogoMark`
- Skip button: `text-2xs text-content-tertiary hover:text-content-secondary` (demoted from accent)

#### 2. Segmented Step Indicator
**File**: `apps/web/src/components/onboarding/step-indicator.tsx` (new)
**Purpose**: Replace thin progress bar with labeled step segments.

```
Structure:
- Horizontal flex row of step segments
- Each segment: number circle + label text + connecting line
- States: completed (accent fill + check), current (accent ring + pulse), upcoming (gray)
- Connecting lines between steps animate fill as user progresses
- Reduced motion: no pulse, instant state changes
```

**Visual treatment:**
- Completed step: `bg-accent text-surface-primary` circle with Check icon, accent line
- Current step: `border-2 border-accent text-accent` with subtle scale pulse (1 → 1.05 → 1, 2s infinite)
- Upcoming: `border border-edge text-content-tertiary`
- Step labels: `text-2xs text-content-tertiary` (current: `text-accent font-medium`)
- Connecting line: `h-px flex-1` with `bg-accent` (completed) or `bg-edge` (upcoming), animated width transition
- Mobile: hide labels, show only circles + lines (compact mode)

#### 3. Update Onboarding Page
**File**: `apps/web/src/app/(dashboard)/onboarding/page.tsx`
**Changes**: Wrap all views with `OnboardingShell`. Remove duplicated header/nav from each sub-component.

- Picker view: shell with no step indicator (it's the hub)
- Pack view: shell with 4-step indicator (Connect → Configure → Scan → Activate)
- Custom rule: shell with 3-step indicator (Integration → Template → Test)
- Scan flow: shell with 4-step indicator (Connect → Scan → Review → Done)
- Quick start: shell with 3-step indicator (Connect → Confirm → Done)

Each sub-component loses its own progress bar, header, and step counter. The shell manages it.

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/web build` passes
- [ ] `pnpm --filter @tinyops/web typecheck` passes
- [ ] All existing onboarding functionality works (progress saving, resume, skip)

#### Manual Verification:
- [ ] Every onboarding path shows the segmented step indicator
- [ ] Step indicator animates between states
- [ ] Dot grid background visible behind content
- [ ] Logo wordmark displays correctly at all sizes
- [ ] Mobile: step labels hidden, circles compact
- [ ] Reduced motion: no pulse animation on current step

---

## Phase 2: Picker Hub Redesign — Premium Showcase

### Overview
Transform the picker from a flat button list into a visually rich gateway. The GitHub Scan and Quick Start options get prominent treatment. Pack options use mini bento cards with embedded product UI mockups showing what each pack protects.

### Implementation:

#### 1. Onboarding Pack Preview Mockups
**File**: `apps/web/src/components/onboarding/pack-preview-mockups.tsx` (new)
**Purpose**: Small Tailwind-rendered product UI previews for each pack, reusable in picker and activation screens.

**Three mockups:**

**PR Health mockup** (~80px tall):
- Mini PR status card: repo name, "3 files changed", health gauge (SVG arc, emerald), "2 issues found" badge
- Similar to `bento-protect.tsx` PR Health card but smaller
- Accent glow-accent border

**Cost Guard mockup** (~80px tall):
- Mini budget bar: "$42 / $50 budget" with progress fill, amber threshold line
- "Alert: 84% of limit" badge with amber indicator
- Similar to bento-protect Cost Guard card

**Deploy Safety mockup** (~80px tall):
- Mini deploy card: "Deploy #428 — production" with Friday/after-hours warning icon
- Slack notification preview: "#deploys: Late deploy detected"
- Similar to bento-protect Deploy Safety card

All mockups use: `rounded-lg border border-edge bg-surface-secondary/30`, Geist Mono for data, semantic status colors.

#### 2. Redesigned Problem Picker
**File**: `apps/web/src/components/onboarding/problem-picker.tsx`
**Changes**: Complete visual overhaul while keeping the same props and callbacks.

**New layout:**
```
Welcome heading (RevealHeading: "Set up your first guardrail")
Subtitle: "Choose how you want to get started."

┌─ Top row: Two prominent cards side by side ──────────┐
│ [Scan GitHub]          │ [Quick Setup]               │
│ Accent border glow     │ Secondary card               │
│ Animated radar icon    │ Lightning bolt icon          │
│ "Recommended" badge    │ "~30 seconds" badge          │
│ Admin-only dimmed      │ Always available              │
└────────────────────────┴─────────────────────────────┘

"Or pick a protection pack" label (section-number style)

┌─ Bento grid: 3 pack cards ──────────────────────────┐
│ [PR Health - tall]     │ [Cost Guard]                │
│  Embedded mockup       │  Embedded mockup             │
│  md:row-span-2         │                              │
│                        ├─────────────────────────────┤
│                        │ [Deploy Safety]              │
│                        │  Embedded mockup             │
└────────────────────────┴─────────────────────────────┘

"Or build a custom rule →" text link
```

**Card visual treatment:**
- Top cards: `rounded-2xl border p-5 transition-all`
  - Scan: `border-accent/30 bg-accent/[0.03] hover:bg-accent/[0.06] glow-accent` (when canScan)
  - Quick Start: `border-edge hover:border-accent/20 bg-surface-secondary/20`
- Bento pack cards: Same as landing page bento patterns
  - `rounded-2xl border border-edge bg-surface-secondary/20 hover:border-accent/20 hover:bg-surface-secondary/30 transition-all`
  - Each contains: colored dot indicator + pack name, description, rule count badge, embedded mockup
  - Activated packs: `border-success/30 bg-success/5` with green check badge
- All cards animate in with `GSAPStagger` (stagger: 0.1)

**Heading animation:**
- Use `RevealHeading` for "Set up your first guardrail" (word-by-word blur-in)

**Resume banner:**
- Keep existing `ResumeBanner` but add `glow-accent` border when visible
- Animate entrance with blur-in: `filter: blur(6px)` → `blur(0px)`

#### 3. Updated Resume Banner
**File**: `apps/web/src/components/onboarding/resume-banner.tsx`
**Changes**: Add accent glow border and blur-in animation.

### Success Criteria:

#### Automated Verification:
- [ ] Build passes
- [ ] Type checking passes
- [ ] Pack selection callbacks fire correctly (onSelectPack, onSelectScan, etc.)

#### Manual Verification:
- [ ] Picker shows bento grid layout with 3 pack mockups
- [ ] Top cards for Scan and Quick Start are visually prominent
- [ ] Pack mockups render correctly at different sizes
- [ ] Activated packs show green treatment
- [ ] Admin-only scan card dims for non-admin users
- [ ] RevealHeading animates word-by-word on first visit
- [ ] GSAPStagger animates cards sequentially
- [ ] Mobile: single column stack, mockups scale proportionally
- [ ] Reduced motion: no blur-in, instant reveal

---

## Phase 3: Pack Onboarding Visual Upgrade

### Overview
Upgrade the 4-step Pack Onboarding flow. The key improvement: each step previews the product UI that's being configured, so users see the value of what they're setting up.

### Implementation:

#### 1. Integration Connection Cards with Preview
**File**: `apps/web/src/components/onboarding/pack-onboarding.tsx`
**Changes**: Redesign Step 1 (Connect) and Step 2 (Configure) with side-by-side mockup previews.

**Step 1 — Connect integrations:**
- Layout change: On desktop, split into left (connection form) and right (live preview mockup)
- Left: Integration cards with current connect/status behavior
- Right: The pack's preview mockup (from Phase 2 `pack-preview-mockups.tsx`) in a dimmed/desaturated state
- As each integration connects, the corresponding part of the mockup lights up (transition from `opacity-30 grayscale` to `opacity-100 grayscale-0`)
- This creates a visual payoff: "connect GitHub → see the PR health mockup come alive"
- Mobile: stacked layout, mockup below connection cards
- Entrance: GSAPReveal on the mockup container, blur-in on form elements

**Token input enhancement:**
- Add subtle context below each token field showing what it unlocks
- GitHub: "Enables PR monitoring and branch protection checks"
- Vercel: "Enables deployment tracking and cost alerts"
- Slack: "Enables real-time notifications to your channels"
- Styling: `text-2xs text-content-tertiary italic`

**Step 2 — Configure:**
- Keep existing form fields (repo picker, threshold, channel)
- Add a live-updating mockup panel showing the configuration being applied
- PR Health: Health gauge mockup with the selected repo name
- Cost Guard: Budget bar mockup with the threshold value filling the bar
- Deploy Safety: Slack notification mockup with the channel name
- The mockup updates in real-time as the user types (react to state changes)

**Step 3 — Scan:**
- Keep existing `PackScanReveal` component (already has good animations)
- Wrap in a container with subtle `bg-cross-grid opacity-[0.02]` background
- Add `glow-accent` to the progress bar container

**Step 4 — Activate (success):**
- Replace generic ShieldCheck icon with the full-color pack mockup
- Add animated stat counters (GSAPCounter or Framer Motion spring):
  - Rules active: animated number
  - Repository name
  - Mode: "Observing" badge
- "What happens next" section: use icon cards instead of plain list items
  - Each item: `rounded-lg border border-edge bg-surface-secondary/20 p-3 flex items-center gap-3`
- Primary CTA: `MagneticButton` wrapping the "Go to Dashboard" button (desktop only)
- Background: subtle radial glow behind the success content

### Success Criteria:

#### Automated Verification:
- [ ] Build passes
- [ ] Progress saving still works at every step
- [ ] Connection state persists correctly

#### Manual Verification:
- [ ] Mockup preview dims/lights up as integrations connect
- [ ] Configure step shows live-updating mockup with user's values
- [ ] Scan step has subtle background enhancement
- [ ] Activate screen shows colored mockup instead of generic icon
- [ ] MagneticButton works on hero CTA (desktop)
- [ ] All 3 packs (PR Health, Cost Guard, Deploy Safety) have correct mockups
- [ ] Mobile layout stacks correctly
- [ ] Reduced motion: no mockup lighting animation, instant state

---

## Phase 4: Custom Rule & Quick Start Flow Upgrades

### Overview
Apply the same visual treatment to the Custom Rule (3-step) and Quick Start (3-step) flows.

### Implementation:

#### 1. Custom Rule Onboarding Upgrade
**File**: `apps/web/src/components/onboarding/custom-rule-onboarding.tsx`
**Changes**:

**Step 1 — Select Integration:**
- Replace the uniform button grid with styled integration cards using actual brand colors:
  - GitHub: `bg-[#24292f]` icon container (matching the auth button)
  - Vercel: `bg-black` with Triangle icon
  - Supabase: `bg-[#3ECF8E]/10` with green accent
  - Slack: `bg-[#4A154B]/10` with purple accent
  - Email: `bg-accent/10` with accent
- Add a subtle "What this unlocks" preview text below each card
- Selected state: accent border + `glow-accent` ring
- Connection form: slide-in with blur animation (existing `motion.div` enhanced with filter blur)
- Entrance: GSAPStagger on the integration cards

**Step 2 — Select Template:**
- Template cards: add a small syntax-highlighted YAML preview snippet (2–3 lines) directly in the card
- Selected card: glow-accent border treatment
- YAML preview panel: styled like the landing page's RuleTabs component:
  - Title bar with file name, colored window dots, copy hint
  - Syntax highlighting: accent for keys, #febc2e for strings, content-tertiary for comments
  - `glow-accent` border on the panel
- Entrance: stagger on template cards

**Step 3 — Test & Create:**
- Idle state: Play button inside a `glow-accent` circle with subtle breathe animation
- Creating/Testing: Replace spinning Zap with a mini terminal mockup showing progress lines appearing one by one (like the landing page execution log mockup)
- Success: Full-color mockup of the created rule in the dashboard, animated entrance (spring scale + blur-in)
- Error: Keep existing error states, add `border-l-2 border-danger` accent line

#### 2. Quick Start Flow Upgrade
**File**: `apps/web/src/components/onboarding/quick-start-flow.tsx`
**Changes**:

**Connect step:**
- Add a "What you'll get" preview panel above the token input:
  - 3 small cards showing the 3 quick-start policies with icons and one-line descriptions
  - Cards are dimmed (`opacity-50 grayscale`) and light up after connection
- GitHub connection card: use `bg-[#24292f]` icon container
- Security info box: add shield geometric illustration (concentric circles like security-section.tsx)

**Confirm step:**
- Policy cards: upgrade from plain `bg-surface-secondary/50 p-3` to styled cards with:
  - Left accent border (accent color)
  - Small icon per policy type
  - "Observe mode" badge with eye icon
- Add a visual showing the repos these policies will watch:
  - If ≤5 repos: list them with small repo icons
  - If >5: show count with "across N repositories" text
- Entrance: GSAPStagger on the policy cards

**Success step:**
- Replace plain stats grid with animated counters (spring number animation)
- "What happens next" section: styled icon cards (same as Pack Onboarding Phase 3)
- Add a subtle confetti-free celebration: the accent glow brightens momentarily then settles (GSAPGradientReveal on a container)
- Primary CTA: MagneticButton wrapper

### Success Criteria:

#### Automated Verification:
- [ ] Build passes
- [ ] Custom rule creation flow works end-to-end
- [ ] Quick start policy creation works
- [ ] Progress saving works in custom rule flow

#### Manual Verification:
- [ ] Integration cards show branded colors
- [ ] Template YAML preview uses syntax highlighting
- [ ] Test step shows terminal mockup during creation
- [ ] Quick start preview panel lights up after GitHub connection
- [ ] Policy cards have accent borders and observe badges
- [ ] Success screens use animated counters
- [ ] MagneticButton on CTAs
- [ ] Mobile layouts stack correctly

---

## Phase 5: GitHub Scan Flow Visual Touches

### Overview
The scan flow (`onboarding-scan-flow.tsx`) already has the most sophisticated animations in onboarding (OrgScanReveal with constellation visualization, staggered findings, pulsing progress). This phase adds visual polish without rewriting the core behavior.

### Implementation:

#### 1. Scan Flow Visual Enhancements
**File**: `apps/web/src/components/onboarding/onboarding-scan-flow.tsx`
**Changes**:

**Connect step:**
- GitHub card: `bg-[#24292f]` branded icon container
- Security info box: add subtle geometric illustration (concentric rings around Lock icon, like security-section.tsx)
- Token input area: add `bg-cross-grid opacity-[0.02]` background texture
- Troubleshooting and "Why do I need this?" expandable sections: style with blur-in animation

**Scan step:**
- Add a subtle perspective grid behind the OrgScanReveal component: `bg-perspective-grid opacity-[0.02]`
- Wrap the constellation in a container with `glow-accent` that intensifies as scan progresses (use inline style `--glow-opacity` controlled by scan progress percentage)

**Suggestions step:**
- The SuggestionChecklist is already well-styled (288 lines with category groups, status indicators, keyboard shortcuts)
- Add: section header with section-number styling ("Review scan findings")
- Add: subtle GSAPStagger entrance on the suggestion groups

**All-clear step:**
- Replace plain check icon with the concentric-circles geometric illustration (from security-section.tsx pattern) in success green variant
- Add animated counter: "N repos scanned, all clear"

**Success step:**
- Same treatment as Pack Onboarding success: animated stat counters, icon cards for "what happens next", MagneticButton on CTA, radial glow behind content

#### 2. Suggestion Checklist Visual Touch
**File**: `apps/web/src/components/onboarding/suggestion-checklist.tsx`
**Changes**: Minor visual enhancements only.

- Category headers: add small colored dot before label (accent for branch protection, blue for code review, amber for testing, purple for PR quality)
- Entrance animation: wrap in `GSAPStagger` with stagger: 0.06
- Apply button: upgrade to primary gradient button treatment

### Success Criteria:

#### Automated Verification:
- [ ] Build passes
- [ ] Scan flow works end-to-end (connect → scan → suggestions → apply → success)
- [ ] Scan caching still works (24h TTL)

#### Manual Verification:
- [ ] GitHub branded icon on connect step
- [ ] Geometric illustration in security info box
- [ ] Perspective grid visible behind scan visualization
- [ ] Glow intensifies during scan progress
- [ ] Suggestion categories have colored dots
- [ ] All-clear screen uses geometric illustration
- [ ] Success screen has animated counters and MagneticButton

---

## Phase 6: Animation Orchestration, Accessibility & QA

### Overview
Final pass to ensure animations are coordinated across step transitions, all states are handled, accessibility is complete, and the build is clean.

### Implementation:

#### 1. Step Transition Animation Orchestration
**File**: `apps/web/src/components/onboarding/onboarding-shell.tsx`
**Changes**:

- Step transitions: coordinate the step indicator animation with content AnimatePresence
- Forward navigation: content exits left with blur, new content enters from right with blur-in
- Backward navigation: content exits right with blur, new content enters from left with blur-in
- Transition timing: 0.3s with `[0.16, 1, 0.3, 1]` easing (matching before-after.tsx pattern)
- Blur amount: `filter: blur(4px)` on exit, `blur(0px)` on enter

#### 2. Accessibility Pass
**Files**: All onboarding components

Ensure across all components:
- [ ] `role="progressbar"` with `aria-valuenow`, `aria-valuemin`, `aria-valuemax` on step indicator
- [ ] `aria-current="step"` on the current step in the step indicator
- [ ] `aria-live="polite"` on dynamic content regions (status messages, connection results)
- [ ] `useReducedMotion()` check in every component that uses GSAP or complex Framer Motion
- [ ] Reduced motion fallback: instant state changes, no blur filters, no glow breathing
- [ ] Focus management: auto-focus first interactive element on step change
- [ ] All custom buttons accessible via keyboard (Enter/Space)
- [ ] Color contrast: accent on dark background meets WCAG AA (4.5:1)

#### 3. Mobile Responsive Pass
**Files**: All onboarding components

- Step indicator: compact mode (circles only, no labels) below `md` breakpoint
- Bento grid in picker: single column on mobile
- Pack onboarding: preview mockup below form on mobile, not beside it
- Touch targets: minimum 44x44px for all interactive elements
- No horizontal scroll at any viewport width

#### 4. Edge Case QA
- [ ] Resume banner after browser restart still shows
- [ ] Pack already activated: picker shows green state, step indicator reflects
- [ ] Token rejected: error state displays correctly with new visual treatment
- [ ] Network error during scan: error state renders with retry
- [ ] Skip setup from any step: redirects to dashboard, clears progress
- [ ] `?pack=pr-health` URL param: skips picker, goes directly to pack flow

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `step-indicator.tsx`: renders correct number of steps, marks current/completed/upcoming correctly, handles 0-step edge case
- `onboarding-shell.tsx`: renders children, shows/hides step indicator, passes navigation callbacks

#### Manual Verification:
- [ ] Complete each onboarding path end-to-end with new visuals
- [ ] Test all 5 entry paths (scan, quick start, 3 packs)
- [ ] Test resume from saved progress
- [ ] Test on mobile viewport (375px width)
- [ ] Test with `prefers-reduced-motion: reduce`
- [ ] Test with keyboard-only navigation
- [ ] Lighthouse accessibility score > 90

---

## Testing Strategy

Tests are integrated into each phase above. The primary testing approach is:

- **Automated**: TypeScript type checking + build verification after each phase (the main regression gate)
- **Manual**: Visual verification of each onboarding path, animation behavior, responsive layout, and accessibility
- **Unit tests**: Only for the new shared components (OnboardingShell, StepIndicator) since the existing onboarding components already have test coverage via `onboarding-persistence.test.ts`

## Performance Considerations

- GSAP animations use `will-change: transform, opacity` for GPU compositing
- Mockup components are lightweight Tailwind divs (no images, no external resources)
- `GSAPStagger` and `GSAPReveal` clean up ScrollTrigger instances on unmount
- Breathing glow uses CSS animation (GPU-composited) not JS interval
- Dynamic imports not needed: all components are part of the same onboarding page bundle
- Reduced motion users skip all animation calculations

## Migration Notes

- No database changes
- No API changes
- No new dependencies (GSAP and Framer Motion already installed)
- The shared shell extracts common layout from existing components — no behavioral change
- Existing localStorage persistence format is unchanged
- The step indicator replaces the thin progress bar — same data (step/total), different rendering

## References

- Brand identity: `.context/brand-identity.md`
- Landing page plan: `docs/projects/landing-visual-redesign/implementation-plan.md`
- Auth/landing plan: `docs/projects/auth-landing-redesign/implementation-plan.md`
- GSAP components: `apps/web/src/components/motion/gsap-animations.tsx`
- Design tokens: `apps/web/src/app/globals.css`
- Pack registry: `packages/shared/src/constants/packs.ts`
- Onboarding persistence: `apps/web/src/lib/onboarding-persistence.ts`
