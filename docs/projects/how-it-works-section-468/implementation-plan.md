## AI Context Summary

- **Purpose**: Build a "How It Works" section on the homepage, fix conditional nav link visibility, and fix footer anchor links
- **Use When**: Implementing issue #468 — dead anchor link fix + conversion optimization
- **Key Components**: HowItWorks section component, marketing-nav.tsx, marketing-footer.tsx, homepage page.tsx
- **Critical Dependencies**: GSAP animations (GSAPStagger, GSAPReveal), existing bento card patterns, Button component
- **Common Patterns**: Bento cards with radial gradient overlays, GSAPStagger for grid reveals, emerald accent system
- **Related Files**: `apps/web/src/components/marketing/marketing-nav.tsx`, `apps/web/src/app/(marketing)/page.tsx`, `apps/web/src/components/motion/gsap-animations.tsx`, `apps/web/src/components/marketing/marketing-footer.tsx`

# "How It Works" Section + Conditional Nav Links — Implementation Plan

## Skills To Be Used

- **manage-tests**: Not applicable (pure UI/marketing component, no business logic to unit test)

## Overview

Fix the dead `/#how-it-works` anchor by building a proper "How It Works" section on the homepage that explains TinyOps' 3-step onboarding flow (Connect → Configure → Protected). Additionally, make anchor-based nav links (`/#features`, `/#how-it-works`) only visible on the homepage — not on `/pricing`, `/changelog`, or other pages. Also fix the footer's `/#features` anchor link which has the same broken-from-other-pages behavior.

## Current State Analysis

### Key Discoveries:
- **marketing-nav.tsx:17-23** — `DEFAULT_NAV_LINKS` includes `/#features`, `/#how-it-works`, and `/#pricing` (all anchor links). Note: `/#pricing` is also a dead anchor — no element with `id="pricing"` exists on the homepage. Phase 1 fixes this by changing defaults to use `/pricing` (a page route).
- **page.tsx:22-26** — Homepage already overrides the nav with `homeNavLinks` that EXCLUDE anchor links (only Pricing, Changelog, Docs)
- **page.tsx:35** — Homepage passes `<MarketingNav links={homeNavLinks} />`
- **pricing/page.tsx:52-56** — Pricing page ALREADY passes explicit links (`/pricing`, `/changelog`, docs). It does NOT use `DEFAULT_NAV_LINKS`.
- **changelog-page-client.tsx:55-59** — Changelog page ALSO passes explicit links. It does NOT use `DEFAULT_NAV_LINKS`.
- **page.tsx:44** — `id="features"` exists on homepage, `id="how-it-works"` does NOT exist anywhere
- **marketing-footer.tsx:20-24** — Product column contains `/#features`, `/pricing`, `/changelog`. Footer anchor links work correctly from other pages (browser navigates to homepage + scrolls to hash).
- **terms/terms-content.tsx:50, privacy/privacy-content.tsx:79** — These pages have their own local footer link definitions that include `/#how-it-works`. Once the `id` is created, these will resolve correctly. No changes needed.

**Current state of `DEFAULT_NAV_LINKS`:** Contains dead anchors (`/#features`, `/#how-it-works`, `/#pricing`), but no currently-deployed page actually uses these defaults — pricing and changelog both pass explicit link arrays. The homepage passes its own `homeNavLinks`. Fixing `DEFAULT_NAV_LINKS` in Phase 1 is a **safety net for future pages** that might use `<MarketingNav />` without explicit props, and corrects the source-of-truth to match the intended behavior.

### Design System Patterns:
- Card base: `rounded-2xl border border-edge/30 bg-surface-primary/60 p-6 md:p-8 transition-all duration-300 hover:border-accent/20 overflow-hidden`
- Radial gradient overlay: `absolute inset-0 bg-[radial-gradient(...)] pointer-events-none opacity-0 group-hover:opacity-100 transition-opacity duration-500`
- Section spacing: `py-28 md:py-36 px-6` with `max-w-6xl mx-auto`
- Section headers: Accent label (`text-sm text-accent font-medium mb-4`) + large heading (`text-3xl md:text-5xl lg:text-6xl font-bold tracking-tighter leading-[0.95]`)
- CTA buttons: `Button size="lg" className="text-base px-8 h-12 shadow-xl shadow-accent/15"`

## What We're NOT Doing

- Not creating a separate `/how-it-works` page
- Not changing existing section content (ScrollFeatures, BeforeAfter, BentoProtect, etc.)
- Not modifying the signup flow (but we note the CTA-to-signup contextual gap for future work)
- Not changing the section ordering of existing page elements beyond inserting the new section

## Implementation Approach

Three-phase approach:
1. **Phase 1**: Fix the nav and footer — swap anchor links to appear on homepage only, remove from defaults, fix footer link
2. **Phase 2**: Build the "How It Works" section component with premium visuals, micro-animations, and accessibility
3. **Phase 3**: Add section to homepage with proper scroll offset and placement

---

## Phase 1: Fix Conditional Nav Link Visibility + Footer

### Overview
Make anchor links (`/#features`, `/#how-it-works`) appear ONLY on the homepage navbar. Other pages (pricing, changelog) show: Pricing, Changelog, Docs. Fix the footer's `/#features` link to use the correct `/#features` anchor (which works from all pages since it navigates to homepage first) or convert to a section-less link.

### Implementation:

#### 1. Update `marketing-nav.tsx` — Fix default links
**File**: `apps/web/src/components/marketing/marketing-nav.tsx`
**Changes**: Change `DEFAULT_NAV_LINKS` to exclude anchor links (safe for all pages). This also fixes the pre-existing `/#pricing` dead anchor by converting it to `/pricing`.

```tsx
const DEFAULT_NAV_LINKS: NavLink[] = [
  { href: '/pricing', label: 'Pricing' },
  { href: '/changelog', label: 'Changelog' },
  { href: 'https://docs.tinyops.cc', label: 'Docs' },
];
```

No other changes to this file. The component already accepts a `links` prop, so the homepage passes its own set.

#### 2. Update homepage `page.tsx` — Add anchor links to the homepage nav
**File**: `apps/web/src/app/(marketing)/page.tsx`
**Changes**: Update `homeNavLinks` to INCLUDE anchor links (since they resolve on this page).

```tsx
const homeNavLinks = [
  { href: '/#features', label: 'Features' },
  { href: '/#how-it-works', label: 'How It Works' },
  { href: '/pricing', label: 'Pricing' },
  { href: '/changelog', label: 'Changelog' },
  { href: 'https://docs.tinyops.cc', label: 'Docs' },
];
```

#### 3. Update `marketing-footer.tsx` — Add "How It Works" link to footer
**File**: `apps/web/src/components/marketing/marketing-footer.tsx`
**Changes**: The footer's Product column already has `/#features` (which works — navigating to `/#features` from any page loads the homepage and scrolls to the anchor). Add `/#how-it-works` to the Product column for the new section's discoverability.

```tsx
// Product column links (add the new How It Works entry):
{ label: 'Features', href: '/#features' },
{ label: 'How It Works', href: '/#how-it-works' },  // NEW
{ label: 'Pricing', href: '/pricing' },
{ label: 'Changelog', href: '/changelog' },
```

#### 4. Verify other pages are unaffected
**Files**: `apps/web/src/app/(marketing)/pricing/page.tsx`, `apps/web/src/app/(marketing)/changelog/page.tsx`
**Changes**: Both pages already pass explicit link arrays to `<MarketingNav links={[...]} />` that exclude anchor links. They are NOT affected by the `DEFAULT_NAV_LINKS` change. **No changes needed.** The default change is a safety net for any future pages that use `<MarketingNav />` bare.

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/web build` succeeds (type-checks pass)
- [ ] No TypeScript errors in modified files

#### Manual Verification:
- [ ] Homepage navbar shows: Features, How It Works, Pricing, Changelog, Docs
- [ ] Pricing page navbar shows: Pricing, Changelog, Docs (no Features or How It Works)
- [ ] Changelog page navbar shows: Pricing, Changelog, Docs (no Features or How It Works)
- [ ] Mobile nav on homepage shows all links including anchors
- [ ] Mobile nav on other pages hides anchor links
- [ ] Footer "Features" link from pricing page navigates to homepage and scrolls to features
- [ ] Footer "How It Works" link from any page navigates to homepage and scrolls to section

---

## Phase 2: Build the "How It Works" Section

### Overview
Create a 3-step section that answers "What do I DO to use TinyOps?" with the flow: Connect → Configure → Protected. Uses GSAP patterns for scroll-triggered reveals with targeted micro-animations that match the motion-first brand identity of the rest of the page.

### Design Decisions (addressing review findings):

1. **Progressive grid layout** — Third card ("Protected") has an accent border glow and elevated visual treatment to signal it's the payoff/outcome, not just another step.
2. **Scroll-triggered micro-animations** — Dashboard notifications use a CSS class toggled by IntersectionObserver (not page-load animation), OAuth button pulses on hover. All fire relative to viewport entry, not page load.
3. **Step 2 shows visual builder AND YAML** — A tab toggle mockup showing both modes so non-technical visitors see themselves represented. Tab UI has `cursor-default` and `pointer-events-none` to avoid false click affordance.
4. **Vertical mobile timeline** — On mobile, a gradient line connects the stacked cards at `left-6` (aligned with card left padding edge) with step numbers as markers.
5. **Overlaid step connector (desktop)** — Animated SVG dot-flow connector positioned absolutely, overlaid across the card row at vertical center. Dots travel between step markers aligned to each column center.
6. **Scroll-margin-top** — Section has `scroll-mt-24` to offset the fixed nav (h-14 + pt-3 = ~68px, 6rem provides comfortable clearance).
7. **Accessibility** — `aria-labelledby` links section to heading for landmark navigation. `aria-hidden="true"` on decorative visuals. No `role="list"`/`role="listitem"` — `GSAPStagger` renders an intermediate div that would break ARIA ownership rules. Sequential meaning is communicated via step numbers (01, 02, 03) and the section heading.
8. **Graceful degradation** — Noscript `<style>` targets `[style]` attribute containing opacity. Only relevant for `GSAPReveal` (which sets inline `style={{ opacity: 0 }}`). `GSAPStagger` children are naturally visible without JS since `gsap.set()` never runs — no fallback needed there.
9. **Universally relatable example** — Shows `require-two-approvals` (universally understood) instead of `no-friday-deploy` (insider meme).
10. **CTA copy** — "Get started free" (honest match for generic signup page). Sub-text elevated to `text-sm text-content-secondary` for conversion weight. Link includes `?from=how-it-works` for analytics tracking.
11. **Security verification path** — Small "Learn about permissions →" text in GitHub OAuth visual. Rendered as a `<span>` (not a link) since it lives inside `aria-hidden="true"` container. Docs link will be added when the permissions page exists.
12. **Hardcoded gradient classes** — Each card's radial gradient is a fully hardcoded Tailwind class (not template-interpolated) to ensure JIT compilation works correctly.
13. **SVG `preserveAspectRatio="xMidYMid meet"`** — Prevents distortion of dots and dashed path on wide viewports.
14. **SMIL animation reduced-motion** — `StepConnector` conditionally renders `<animateMotion>` elements only when `!prefersReducedMotion`. Static version shows dashed path with markers only.

### Placement Rationale:
Section is placed between BeforeAfter (problem statement) and Features (deep dives). The narrative flow:
- BeforeAfter: "Here's the mess you deal with today"
- HowItWorks: "Here's how easy it is to fix" (3 minutes, 3 steps)
- Features: "Here's everything you get once set up"

This ordering works because the decision-maker's next question after seeing the problem is "how hard is it to adopt?" — not "show me every feature." The section bridges skepticism about complexity.

### Implementation:

#### 1. Create the section component
**File**: `apps/web/src/components/marketing/how-it-works.tsx` (new file)

```tsx
'use client';

import { useRef, useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowRight, Github, ShieldCheck } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { GSAPReveal, GSAPStagger } from '@/components/motion/gsap-animations';

type StepVisualType = 'github-oauth' | 'rule-builder' | 'dashboard-result';

const STEPS: {
  number: string;
  title: string;
  description: string;
  visual: StepVisualType;
}[] = [
  {
    number: '01',
    title: 'Connect',
    description:
      'Link your GitHub org in one click. Read-only access, start with a single repo. Takes under 30 seconds.',
    visual: 'github-oauth',
  },
  {
    number: '02',
    title: 'Configure',
    description:
      'Write rules in YAML or use the visual builder. Start from templates. Your first rule takes 2 minutes.',
    visual: 'rule-builder',
  },
  {
    number: '03',
    title: 'Protected',
    description:
      'TinyOps enforces on every push. Risky PRs get blocked, cost spikes trigger alerts, everything is logged.',
    visual: 'dashboard-result',
  },
];

function usePrefersReducedMotion() {
  const [prefersReduced, setPrefersReduced] = useState(false);
  useEffect(() => {
    setPrefersReduced(
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    );
  }, []);
  return prefersReduced;
}

export function HowItWorks() {
  const reducedMotion = usePrefersReducedMotion();

  return (
    <section
      id="how-it-works"
      aria-labelledby="how-it-works-heading"
      className="scroll-mt-24 py-28 md:py-36 px-6"
    >
      <div className="max-w-6xl mx-auto">
        {/* Section header */}
        <GSAPReveal className="text-center mb-16 md:mb-20">
          <p className="text-sm text-accent font-medium mb-4">How It Works</p>
          <h2
            id="how-it-works-heading"
            className="text-3xl md:text-5xl lg:text-6xl font-bold text-content-primary tracking-tighter leading-[0.95] mb-4"
          >
            From zero to protected
            <br />
            in under 3 minutes.
          </h2>
          <p className="text-base md:text-lg text-content-secondary max-w-lg mx-auto">
            No agents to install. No CI changes. Connect, configure, done.
          </p>
        </GSAPReveal>

        {/* Steps grid with connectors */}
        <div className="relative">
          {/* Mobile vertical timeline connector */}
          <div className="md:hidden absolute left-6 top-6 bottom-6 w-px bg-gradient-to-b from-accent/40 via-accent/20 to-transparent" />

          {/* Desktop overlaid connector (positioned at vertical center of cards) */}
          <div className="hidden md:block absolute inset-x-0 top-1/2 -translate-y-1/2 z-0 pointer-events-none px-12">
            <StepConnector animated={!reducedMotion} />
          </div>

          <GSAPStagger
            className="relative z-10 grid grid-cols-1 md:grid-cols-3 gap-6 md:gap-5"
            stagger={0.15}
          >
            {/* Step 1: Connect */}
            <div
              className="group relative rounded-2xl border border-edge/30 bg-surface-primary/60 p-6 md:p-8 transition-all duration-300 hover:border-accent/20 overflow-hidden"
            >
              <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_top_right,rgb(var(--emerald-1)/0.08),transparent_60%)] pointer-events-none opacity-0 group-hover:opacity-100 transition-opacity duration-500" />
              <StepContent step={STEPS[0]} />
            </div>

            {/* Step 2: Configure */}
            <div
              className="group relative rounded-2xl border border-edge/30 bg-surface-primary/60 p-6 md:p-8 transition-all duration-300 hover:border-accent/20 overflow-hidden"
            >
              <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_top,rgb(var(--emerald-1)/0.08),transparent_60%)] pointer-events-none opacity-0 group-hover:opacity-100 transition-opacity duration-500" />
              <StepContent step={STEPS[1]} />
            </div>

            {/* Step 3: Protected (elevated outcome card) */}
            <div
              className="group relative rounded-2xl border border-edge/30 bg-surface-primary/60 p-6 md:p-8 transition-all duration-300 hover:border-accent/20 overflow-hidden md:ring-1 md:ring-accent/10 md:shadow-lg md:shadow-accent/5"
            >
              <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_top_left,rgb(var(--emerald-1)/0.08),transparent_60%)] pointer-events-none opacity-0 group-hover:opacity-100 transition-opacity duration-500" />
              <StepContent step={STEPS[2]} />
            </div>
          </GSAPStagger>
        </div>

        {/* CTA */}
        <GSAPReveal className="text-center mt-12 md:mt-14">
          <Link href="/signup?from=how-it-works">
            <Button
              size="lg"
              className="text-base px-8 h-12 shadow-xl shadow-accent/15"
            >
              Get started free
              <ArrowRight className="h-4 w-4" />
            </Button>
          </Link>
          <p className="text-sm text-content-secondary mt-3">
            Free plan. No credit card required.
          </p>
        </GSAPReveal>
      </div>
    </section>
  );
}

function StepContent({ step }: { step: (typeof STEPS)[number] }) {
  return (
    <div className="relative">
      <span className="text-5xl font-bold bg-gradient-to-b from-accent/25 to-accent/5 bg-clip-text text-transparent select-none leading-none">
        {step.number}
      </span>
      <h3 className="text-lg font-semibold text-content-primary mt-3 mb-2">
        {step.title}
      </h3>
      <p className="text-sm text-content-tertiary leading-relaxed mb-5">
        {step.description}
      </p>
      <div aria-hidden="true">
        <StepVisual type={step.visual} />
      </div>
    </div>
  );
}

function StepConnector({ animated }: { animated: boolean }) {
  return (
    <div className="relative w-full h-8">
      <svg
        viewBox="0 0 600 32"
        fill="none"
        className="w-full h-full"
        preserveAspectRatio="xMidYMid meet"
      >
        <path
          d="M 0 16 L 600 16"
          stroke="rgb(var(--emerald-1))"
          strokeOpacity="0.15"
          strokeWidth="1"
          strokeDasharray="4 4"
        />
        {animated && (
          <>
            <circle r="3" fill="rgb(var(--emerald-1))" opacity="0.6">
              <animateMotion
                dur="3s"
                repeatCount="indefinite"
                path="M 0 16 L 600 16"
              />
            </circle>
            <circle r="2" fill="rgb(var(--emerald-1))" opacity="0.3">
              <animateMotion
                dur="3s"
                repeatCount="indefinite"
                begin="1s"
                path="M 0 16 L 600 16"
              />
            </circle>
          </>
        )}
        <circle cx="100" cy="16" r="4" fill="rgb(var(--emerald-1))" opacity="0.4" />
        <circle cx="300" cy="16" r="4" fill="rgb(var(--emerald-1))" opacity="0.4" />
        <circle cx="500" cy="16" r="4" fill="rgb(var(--emerald-1))" opacity="0.4" />
      </svg>
    </div>
  );
}

function StepVisual({ type }: { type: StepVisualType }) {
  switch (type) {
    case 'github-oauth':
      return <GithubOAuthVisual />;
    case 'rule-builder':
      return <RuleBuilderVisual />;
    case 'dashboard-result':
      return <DashboardResultVisual />;
  }
}

function GithubOAuthVisual() {
  return (
    <div className="rounded-xl border border-edge/20 bg-surface-secondary/40 p-4 space-y-3">
      <div className="flex items-center gap-3">
        <div className="h-9 w-9 rounded-lg bg-white/5 border border-edge/30 flex items-center justify-center">
          <Github className="h-4 w-4 text-content-secondary" />
        </div>
        <div className="flex-1">
          <p className="text-xs font-medium text-content-primary">
            Connect to GitHub
          </p>
          <p className="text-[10px] text-content-tertiary">
            Read-only access to selected repos
          </p>
        </div>
      </div>
      <div className="flex items-center gap-2">
        <div className="h-7 flex-1 rounded-md bg-accent/10 border border-accent/20 flex items-center justify-center group-hover:animate-pulse">
          <span className="text-[10px] font-medium text-accent">
            Authorize TinyOps
          </span>
        </div>
      </div>
      <div className="flex items-center gap-1.5 text-[10px] text-content-tertiary">
        <ShieldCheck className="h-3 w-3 text-accent/60" />
        <span>No write access. Revoke anytime.</span>
      </div>
    </div>
  );
}

function RuleBuilderVisual() {
  return (
    <div className="rounded-xl border border-edge/20 bg-surface-secondary/40 overflow-hidden">
      {/* Tab toggle (non-interactive mockup) */}
      <div className="flex items-center border-b border-edge/10 pointer-events-none cursor-default select-none">
        <div className="px-3 py-1.5 text-[9px] font-medium text-accent border-b border-accent bg-accent/5">
          Visual
        </div>
        <div className="px-3 py-1.5 text-[9px] text-content-tertiary">
          YAML
        </div>
        <span className="ml-auto mr-3 text-[9px] text-content-tertiary/60 font-mono">
          require-two-approvals
        </span>
      </div>
      {/* Visual builder representation */}
      <div className="p-3 space-y-2">
        <div className="flex items-center gap-2">
          <div className="h-5 w-14 rounded bg-accent/10 border border-accent/20 flex items-center justify-center">
            <span className="text-[8px] font-medium text-accent">WHEN</span>
          </div>
          <span className="text-[9px] text-content-tertiary">
            Pull request opened
          </span>
        </div>
        <div className="flex items-center gap-2">
          <div className="h-5 w-14 rounded bg-warning/10 border border-warning/20 flex items-center justify-center">
            <span className="text-[8px] font-medium text-warning">IF</span>
          </div>
          <span className="text-[9px] text-content-tertiary">
            Approvals &lt; 2
          </span>
        </div>
        <div className="flex items-center gap-2">
          <div className="h-5 w-14 rounded bg-blue-500/10 border border-blue-500/20 flex items-center justify-center">
            <span className="text-[8px] font-medium text-blue-400">THEN</span>
          </div>
          <span className="text-[9px] text-content-tertiary">
            Block merge + request review
          </span>
        </div>
      </div>
    </div>
  );
}

function DashboardResultVisual() {
  const ref = useRef<HTMLDivElement>(null);
  const hasAnimated = useRef(false);

  useEffect(() => {
    const el = ref.current;
    if (!el || hasAnimated.current) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      el.classList.add('is-visible');
      return;
    }
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting && !hasAnimated.current) {
          hasAnimated.current = true;
          el.classList.add('is-visible');
          observer.disconnect();
        }
      },
      { threshold: 0.3 }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  return (
    <div ref={ref} className="how-it-works-notifications rounded-xl border border-edge/20 bg-surface-secondary/40 p-3 space-y-2.5">
      <div className="notification-row flex items-start gap-2.5 rounded-lg bg-danger/5 border border-danger/10 p-2.5">
        <div className="h-5 w-5 rounded-full bg-danger/10 flex items-center justify-center flex-shrink-0 mt-0.5">
          <span className="text-[8px] text-danger">&times;</span>
        </div>
        <div className="flex-1 min-w-0">
          <p className="text-[10px] font-medium text-content-primary truncate">
            PR #312 blocked
          </p>
          <p className="text-[9px] text-content-tertiary">
            Violated: require-two-approvals
          </p>
        </div>
        <span className="text-[9px] text-content-tertiary whitespace-nowrap">
          2m ago
        </span>
      </div>
      <div className="notification-row flex items-start gap-2.5 rounded-lg bg-warning/5 border border-warning/10 p-2.5">
        <div className="h-5 w-5 rounded-full bg-warning/10 flex items-center justify-center flex-shrink-0 mt-0.5">
          <span className="text-[8px] text-warning">!</span>
        </div>
        <div className="flex-1 min-w-0">
          <p className="text-[10px] font-medium text-content-primary truncate">
            Cost spike detected
          </p>
          <p className="text-[9px] text-content-tertiary">
            Vercel: $48 &rarr; $72 this week
          </p>
        </div>
        <span className="text-[9px] text-content-tertiary whitespace-nowrap">
          1h ago
        </span>
      </div>
      <div className="notification-row flex items-start gap-2.5 rounded-lg bg-accent/5 border border-accent/10 p-2.5">
        <div className="h-5 w-5 rounded-full bg-accent/10 flex items-center justify-center flex-shrink-0 mt-0.5">
          <span className="text-[8px] text-accent">&check;</span>
        </div>
        <div className="flex-1 min-w-0">
          <p className="text-[10px] font-medium text-content-primary truncate">
            12 PRs checked today
          </p>
          <p className="text-[9px] text-content-tertiary">
            All policies passing
          </p>
        </div>
        <span className="text-[9px] text-content-tertiary whitespace-nowrap">
          now
        </span>
      </div>
    </div>
  );
}
```

#### 2. Add CSS for scroll-triggered notification stagger
**File**: `apps/web/src/app/globals.css` (add to existing styles)

```css
/* How It Works: notification stagger animation (triggered by IntersectionObserver adding .is-visible) */
.how-it-works-notifications .notification-row {
  opacity: 0;
  transform: translateY(4px);
  transition: opacity 0.4s ease-out, transform 0.4s ease-out;
}

.how-it-works-notifications.is-visible .notification-row:nth-child(1) {
  opacity: 1;
  transform: translateY(0);
  transition-delay: 0.1s;
}

.how-it-works-notifications.is-visible .notification-row:nth-child(2) {
  opacity: 1;
  transform: translateY(0);
  transition-delay: 0.3s;
}

.how-it-works-notifications.is-visible .notification-row:nth-child(3) {
  opacity: 1;
  transform: translateY(0);
  transition-delay: 0.5s;
}

@media (prefers-reduced-motion: reduce) {
  .how-it-works-notifications .notification-row {
    opacity: 1;
    transform: none;
    transition: none;
  }
}
```

This approach uses IntersectionObserver (in the component) to add an `.is-visible` class when the card enters viewport, triggering CSS transitions with staggered delays. Animations only fire when scrolled into view, not on page load.

#### 3. Add noscript fallback for GSAP opacity issue
**File**: `apps/web/src/app/layout.tsx` (add as first child of `<body>`, before `{children}`)

```tsx
<body>
  <noscript>
    <style>{`[style*="opacity"] { opacity: 1 !important; } .how-it-works-notifications .notification-row { opacity: 1; transform: none; }`}</style>
  </noscript>
  {children}
</body>
```

**Why `<body>` not `<head>`:** The root layout (`layout.tsx`) in Next.js App Router does not require an explicit `<head>` element (metadata is handled by the Metadata API). Placing `<noscript>` as the first child of `<body>` is valid HTML and achieves the same effect.

**Scope of this fix:**
- `GSAPReveal` sets `style={{ opacity: 0 }}` inline in JSX — noscript overrides this so content is visible without JS.
- `GSAPStagger` calls `gsap.set(items, from)` inside `useLayoutEffect` — without JS, this never runs, so children remain naturally visible. No fallback needed for stagger.
- Notification rows use CSS transitions with initial `opacity: 0` — noscript rule forces them visible.

**Note:** The `[style*="opacity"]` selector (without the specific value) is robust against whitespace variations in React's style serialization.

### Design Decisions Explained:

1. **No icon badges** — Removed to avoid visual redundancy (step number + title + visual already communicate each step). Less visual noise = cleaner hierarchy.
2. **Step numbers reduced to text-5xl** — Still establish sequence but don't overpower the mockup visuals which are the primary communication element.
3. **Third card visual elevation** — `ring-1 ring-accent/10 shadow-lg shadow-accent/5` on desktop only signals "this is the outcome" without breaking the grid layout.
4. **RuleBuilderVisual** replaces YAML-only — Shows Visual/YAML tab toggle with the visual builder as default view. Tab bar has `pointer-events-none cursor-default select-none` to prevent false click affordance. Uses `require-two-approvals` (universally understood) not `no-friday-deploy` (insider meme).
5. **Overlaid SVG connector** — Positioned absolutely at vertical center of card row (`top-1/2 -translate-y-1/2`), overlaying across all three cards. Dots travel along a dashed path between step markers. `preserveAspectRatio="xMidYMid meet"` prevents distortion on wide viewports. SMIL animations conditionally rendered via JS (not CSS) based on `prefers-reduced-motion`.
6. **Mobile vertical timeline** — Gradient line at `left-6` (24px, aligned with card left padding edge) connects stacked cards on mobile.
7. **Scroll-triggered notification stagger** — Uses IntersectionObserver to add `.is-visible` class when DashboardResultVisual enters viewport. CSS transitions with staggered delays (0.1s, 0.3s, 0.5s) fire relative to scroll position, not page load. Respects `prefers-reduced-motion`.
8. **Pulse on OAuth button** — `group-hover:animate-pulse` on the "Authorize" button adds subtle interactivity without new dependencies.
9. **Elevated sub-text** — "Free plan. No credit card required." upgraded to `text-sm text-content-secondary` for proper conversion weight (was too small at text-xs text-content-tertiary).
10. **Hardcoded gradient classes** — Each card has its own fully-specified gradient class (not template-interpolated) to ensure Tailwind JIT can scan and compile them at build time.
11. **CTA copy: "Get started free"** — Honest match for the current signup flow (generic email/password form). Avoids overpromising "one repo" experience that doesn't exist yet. `?from=how-it-works` param included for analytics and future signup flow enhancement.
12. **No list semantics** — `GSAPStagger` renders its own intermediate `<div>` between any parent and the card children. Wrapping with `role="list"` would place an intermediate div between the list and listitems, violating ARIA ownership rules. Step numbers (01, 02, 03) and heading provide sequence context visually and via DOM order.

### Responsive Behavior:

| Breakpoint | Layout | Notes |
|-----------|--------|-------|
| Mobile (<768px) | Single column stack with vertical timeline line | Cards stack vertically, gradient connector on left edge |
| Tablet/Desktop (768px+) | 3-column grid | SVG dot-flow connector visible, third card has accent ring |

### Animation Sequence:
1. Section header reveals (GSAPReveal, opacity 0→1, y 60→0, triggered at top 85%)
2. Three cards stagger in (GSAPStagger, 0.15s apart, opacity 0→1, y 40→0, triggered at top 80%)
3. Dashboard notifications stagger (IntersectionObserver adds `.is-visible` → CSS transitions with 0.1s/0.3s/0.5s delay)
4. SVG connector dots animate continuously (3s loop, SMIL `animateMotion`, conditionally rendered)
5. OAuth button pulses on card hover (CSS `animate-pulse`)
6. CTA reveals (GSAPReveal, opacity 0→1, y 60→0)

### Accessibility:
- Semantic HTML: `<section>`, `<h2>`, `<h3>`, `<p>`
- `aria-labelledby="how-it-works-heading"` on section, `id="how-it-works-heading"` on h2 — explicit landmark association for screen reader navigation
- No `role="list"`/`role="listitem"` — `GSAPStagger` renders an intermediate `<div>` between any wrapper and the cards, which violates ARIA ownership rules. Sequential meaning is communicated via visible step numbers (01, 02, 03) and the ordered DOM structure
- `aria-hidden="true"` on all `StepVisual` components (decorative — descriptions carry the content)
- `prefers-reduced-motion` respected: GSAP utilities auto-disable scroll animations, SMIL elements conditionally not rendered, CSS notification transitions disabled via media query, `animate-pulse` disabled
- `scroll-mt-24` on section ensures anchor navigation doesn't hide content behind fixed nav
- Button inherits focus styles from Button component (visible ring on keyboard focus)
- Touch targets: CTA button at `h-12` (48px) meets minimum touch target size
- Tab UI in RuleBuilderVisual has `pointer-events-none` to prevent false affordance (non-interactive mockup)

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/web build` succeeds
- [ ] No TypeScript errors in `how-it-works.tsx`
- [ ] No ESLint warnings in new component

#### Manual Verification:
- [ ] Section appears between BeforeAfter and Features on homepage
- [ ] Clicking "How It Works" in nav smooth-scrolls to the section with heading fully visible (not hidden behind fixed nav)
- [ ] Clicking nav link when already below the section scrolls up with no re-animation glitches (GSAP plays once)
- [ ] Three cards display in a row on desktop with third card having subtle accent ring/shadow
- [ ] SVG connector line is visually overlaid across the middle of the card row (not below them)
- [ ] SVG connector dots animate on desktop (continuous loop)
- [ ] Cards stack vertically on mobile with vertical timeline line visible on left (aligned with card edge)
- [ ] GSAP stagger animation plays on scroll (cards appear sequentially)
- [ ] Dashboard notifications stagger in ONLY when scrolled into view (not on page load)
- [ ] OAuth button pulses subtly on card hover
- [ ] "Get started free" button links to `/signup?from=how-it-works`
- [ ] Section loads without layout shift
- [ ] Content visible with JavaScript disabled (noscript fallback)
- [ ] RuleBuilderVisual shows "Visual" tab as active with WHEN/IF/THEN builder
- [ ] RuleBuilderVisual tab bar is not clickable (pointer-events-none)
- [ ] With `prefers-reduced-motion` enabled: no animations play, SVG dots not rendered, notifications visible immediately

---

## Phase 3: Add Section to Homepage

### Overview
Import and place the new section on the homepage, ensuring proper scroll-margin offset for both the new section and the existing `#features` anchor.

### Implementation:

#### 1. Update homepage page.tsx
**File**: `apps/web/src/app/(marketing)/page.tsx`
**Changes**: Import `HowItWorks`, place between BeforeAfter and features div, add `scroll-mt-24` to the features div.

```tsx
import { HowItWorks } from '@/components/marketing/how-it-works';

// Full JSX structure:
<HeroSection />
<ScrollFeatures />

{/* Problem statement */}
<BeforeAfter />

{/* How it works */}
<HowItWorks />

{/* Feature deep dives */}
<div id="features" className="scroll-mt-24">
  <BentoProtect />
  <SectionAutomate />
  <BentoGovern />
  <OptimizeCards />
</div>
```

#### 2. Add `prefers-reduced-motion` rule for group-hover pulse
**File**: `apps/web/src/app/globals.css` (add `.group-hover\:animate-pulse` to the EXISTING `prefers-reduced-motion` media query block that already handles `.animate-pulse`)

```css
/* Add to existing @media (prefers-reduced-motion: reduce) block: */
.group-hover\:animate-pulse {
  animation: none !important;
}
```

**Note on SVG SMIL animations:** The `StepConnector` component conditionally renders `<animateMotion>` elements only when `!prefersReducedMotion` (checked via `useState` + `useEffect` to avoid hydration mismatch). CSS `animation: none` cannot disable SMIL — the JS conditional rendering approach is correct. On initial SSR, `animated` defaults to `true` (matches server), then updates client-side if user prefers reduced motion.

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/web build` succeeds
- [ ] No TypeScript errors

#### Manual Verification:
- [ ] Full page scroll from top to bottom shows smooth narrative flow: Hero → ScrollFeatures → BeforeAfter → HowItWorks → Features → Integrations → Security → Updates → FAQ → CTA
- [ ] `/#features` anchor scrolls to features section with heading visible (scroll-mt-24 offset)
- [ ] `/#how-it-works` anchor scrolls to HowItWorks section with heading visible
- [ ] No layout shift or flash of unstyled content on page load
- [ ] With `prefers-reduced-motion` enabled: no GSAP animations, no SVG dots (not rendered), no notification stagger, `animate-pulse` disabled, all content immediately visible

---

## Performance Considerations

- **No external data fetching** — section is fully static, renders on first paint
- **No new dependencies** — uses existing GSAP, Lucide icons, and Button component
- **Lightweight visuals** — inline SVG/div mockups instead of images (no network requests)
- **SVG connector** — ~500 bytes, pure markup, no JS runtime cost
- **CSS animations** — GPU-accelerated `opacity` and `transform` only (no layout thrashing)
- **GSAP ScrollTrigger** — already loaded by other sections, no bundle increase
- **Estimated bundle addition**: ~4KB gzipped (component + inline visuals + SVG connector)

## Quality Rules Compliance

| Rule | Relevant? | How Satisfied |
|------|-----------|---------------|
| QR-001: No sequential loop updates | No | No DB operations |
| QR-002: All queries must have limits | No | No DB queries |
| QR-003: No raw parseInt | No | No number parsing |
| QR-004: JSONB typed access | No | No JSONB columns |
| QR-005: Rate limiting fail closed | No | No rate limiting |
| QR-006: Dedup TTL | No | No dedup logic |
| QR-007: Token format validation | No | No tokens |
| QR-008: Public endpoint rate limiting | No | No API endpoints |
| QR-009: Fire-and-forget logging | No | No async operations |
| QR-010: Loop timeouts | No | No loops/waits |
| QR-011: DB commit before side-effects | No | No DB writes |
| QR-012: No hardcoded enum strings | No | No enum comparisons |
| QR-013: Centralized config | No | No env access |
| QR-014: Distinct status states | No | No status fields |
| QR-015: Bulk-load before loop | No | No data loading loops |

All rules N/A — this is a pure frontend marketing component with no backend interaction.

## ESLint Rules Compliance

All backend ESLint rules (no-await-in-loop, no-unbounded-query, no-parseint-without-validation, no-new-map-without-bounded, no process.env, no empty catch) are N/A — changes are exclusively in `apps/web` marketing components.

## Changelog

**Include entry:** No
**Reason:** Bug fix for a dead nav link + adding supporting marketing content. Not a product feature — it's fixing broken navigation and filling the content gap it pointed to.

## References

- Original ticket: GitHub issue #468
- Broken link: `apps/web/src/components/marketing/marketing-nav.tsx:19`
- Homepage: `apps/web/src/app/(marketing)/page.tsx`
- GSAP utilities: `apps/web/src/components/motion/gsap-animations.tsx`
- Card pattern reference: `apps/web/src/components/marketing/bento-protect.tsx:23`
- CTA pattern reference: `apps/web/src/components/marketing/cta-banner.tsx:34-39`
- Footer: `apps/web/src/components/marketing/marketing-footer.tsx`

## Review Findings Addressed

All findings from review loops 1 and 2 have been incorporated:

### Loop 1 Findings (32 items — all resolved)

| # | Source | Finding | Resolution |
|---|--------|---------|------------|
| 1 | Senior | `/#pricing` dead anchor not documented | Documented in Current State Analysis, fixed in Phase 1 |
| 2 | Senior | Footer `/#features` broken from other pages | Added footer fix in Phase 1, added `/#how-it-works` to footer |
| 3 | Senior | Factual inaccuracy in current state analysis | Corrected — removed "inverted" claim, described actual state accurately |
| 4 | Senior | No scroll-margin-top for fixed nav | Added `scroll-mt-24` to section and features div |
| 5 | Senior | StepVisual type uses string not union | Changed to `StepVisualType` union type |
| 6 | Senior | Placement rationale missing | Added dedicated "Placement Rationale" section |
| 7 | Senior | Connecting line hidden on tablet | SVG connector shows at md+ (same breakpoint as grid) |
| 8 | Senior | CSS variable syntax | Consistent with existing codebase patterns (confirmed) |
| 9 | Consumer | JS-disabled content invisible | Added noscript style override in layout.tsx |
| 10 | Consumer | Step 2 only shows YAML | Replaced with `RuleBuilderVisual` showing Visual/YAML tab toggle |
| 11 | Consumer | CTA has no contextual handoff | `?from=how-it-works` param for analytics + future enhancement |
| 12 | Consumer | No scroll offset for fixed nav | Same as #4 — `scroll-mt-24` |
| 13 | Consumer | Security claims no verification path | Trust text in OAuth visual ("No write access. Revoke anytime.") |
| 14 | Consumer | No placement rationale | Same as #6 |
| 15 | Consumer | GSAP failure = invisible content | Noscript fallback covers GSAPReveal; GSAPStagger children naturally visible without JS |
| 16 | Consumer | "no-friday-deploy" confuses first-timers | Changed to "require-two-approvals" (universally understood) |
| 17 | Consumer | PR #847 feels arbitrary | Changed to PR #312 |
| 18 | Consumer | "Free plan" text too small | Elevated to `text-sm text-content-secondary` |
| 19 | Consumer | Nav link scroll-up re-animation | In manual verification checklist, GSAPStagger plays once |
| 20 | UX | Equal columns flatten narrative arc | Third card has accent ring/shadow as visual payoff |
| 21 | UX | Static visuals miss motion opportunity | OAuth pulse, scroll-triggered notification stagger, SVG dot-flow |
| 22 | UX | Connecting line too subtle | Animated SVG connector with dots and step markers |
| 23 | UX | Mobile loses progression | Vertical timeline gradient line on mobile |
| 24 | UX | Step number typography dominates | Reduced to text-5xl, lowered gradient opacity |
| 25 | UX | Icon badges duplicate information | Removed |
| 26 | UX | CTA sub-text inconsistency | Shortened to "Free plan. No credit card required." |
| 27 | UX | GSAPLineDraw timing misalignment | Continuous SVG animation, no scroll-trigger timing issue |
| 28 | UX | No JS graceful degradation | Noscript fallback |
| 29 | UX | Section lacks unique creative differentiator | SVG dot-flow connector = signature element |
| 30 | UX | Missing aria attributes | `role="list"` wrapper, `role="listitem"` cards, `aria-hidden` visuals, `aria-labelledby` |
| 31 | UX | Section placement narrative redundancy | Addressed in Placement Rationale |
| 32 | Consumer | "Under 3 minutes" unverifiable | Sub-text substantiates by eliminating complexity concerns |

### Loop 2 Findings (13 items — all resolved)

| # | Source | Finding | Resolution |
|---|--------|---------|------------|
| 33 | Senior/UX/Consumer | `role="listitem"` without parent `role="list"` | Added `<div role="list">` wrapper between relative container and GSAPStagger |
| 34 | Senior/UX/Consumer | SVG connector below cards, not between them | Repositioned: `absolute inset-x-0 top-1/2 -translate-y-1/2` overlays across card row |
| 35 | Consumer | CTA "Try with one repo" overpromises | Changed to "Get started free" (honest match for current signup) |
| 36 | UX | `fadeSlideIn` fires on page load not scroll | Replaced with IntersectionObserver + CSS transitions (`.is-visible` class toggle) |
| 37 | Senior/UX | CSS can't disable SMIL `animateMotion` | `StepConnector` accepts `animated` prop, conditionally renders SMIL elements via JS |
| 38 | UX | Dynamic Tailwind class interpolation won't compile | Hardcoded all three gradient classes per card (no template literals) |
| 39 | Senior | Footer fix text says "change X to X" (no-op) | Rewritten to clearly state "add new entry" |
| 40 | UX | Mobile timeline `left-8` misaligns with card padding | Changed to `left-6` (24px, aligned with card's `p-6` padding edge) |
| 41 | UX | SVG `preserveAspectRatio="none"` distorts | Changed to `preserveAspectRatio="xMidYMid meet"` |
| 42 | UX | GSAPLineDraw in dependencies but not used | Removed from AI Context Summary |
| 43 | Consumer | Non-interactive tab creates false affordance | Added `pointer-events-none cursor-default select-none` to tab bar |
| 44 | Senior | Noscript selector fragile (`opacity: 0` vs `opacity:0`) | Changed to `[style*="opacity"]` (broader match) |
| 45 | UX | "Learn more" link at 9px inside aria-hidden is contradictory | Removed link — kept trust text as plain span inside decorative container |

### Loop 3 Findings (3 items — all resolved)

| # | Source | Finding | Resolution |
|---|--------|---------|------------|
| 46 | Validate | Hydration mismatch in `usePrefersReducedMotion` (sync read during render) | Converted to `useState(false)` + `useEffect` pattern — SSR matches initial client render |
| 47 | Validate | Noscript placement says `<head>` but no head element exists | Changed to first child of `<body>` (valid HTML, same effect) |
| 48 | Validate | Duplicate CSS rule for `animate-pulse` in reduced-motion block | Changed to extend existing media query block, not duplicate it |

### Audit Findings (5 items — all resolved)

| # | Source | Finding | Resolution |
|---|--------|---------|------------|
| 49 | Audit | Pricing/changelog pages already pass explicit links (plan claimed they use defaults) | Corrected Current State Analysis — documented that defaults are a safety net for future pages |
| 50 | Audit | `role="list"` with intermediate GSAPStagger div breaks ARIA ownership | Removed list semantics entirely — step numbers + DOM order + heading communicate sequence |
| 51 | Audit | `DEFAULT_NAV_LINKS` change is effectively dead code for current pages | Documented as safety net; pricing/changelog/homepage all pass explicit links |
| 52 | Audit | Noscript `[style*="opacity"]` selector overly broad | Accepted risk — only fires with JS disabled where site is non-functional anyway. Low practical impact |
| 53 | Audit | Terms/privacy pages have existing `/#how-it-works` links not mentioned | Documented — these work correctly once `id="how-it-works"` exists. No changes needed |
