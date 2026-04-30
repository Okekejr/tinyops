## AI Context Summary

- **Purpose**: Visual redesign of TinyOps landing page — from generic template to visually stunning, feature-complete marketing site that showcases every product capability
- **Use When**: Implementing the landing page visual overhaul for Issue #38 Phase 2
- **Key Components**: Landing page (marketing/page.tsx), GSAP scroll animations, SVG illustrations, bento grid layouts, product UI mockups, integration logo grid, feature showcase sections
- **Critical Dependencies**: GSAP + ScrollTrigger (new), Framer Motion (existing), Tailwind CSS, design tokens (globals.css), all 16 product features
- **Common Patterns**: Bento grid layouts, gradient glow effects, numbered sections, split layout with code/UI previews, real brand SVG logos, GSAP scroll-linked animations
- **Related Files**: `apps/web/src/app/(marketing)/page.tsx`, `apps/web/src/app/globals.css`, `apps/web/tailwind.config.ts`, `docs/inspiration/` (v90-v98 + existing)

# Landing Page Visual Redesign — Implementation Plan

## Overview

The current landing page is functional but visually lifeless — uniform card grids, generic Lucide icons, features described but never shown, no scroll animations beyond opacity fades, and most product features not even mentioned. The user's feedback: *"generic AI slop — boring, tasteless, no interesting animations."*

This plan transforms the landing page into a visually exceptional marketing site that:
1. Uses GSAP for cinematic scroll-triggered animations (parallax, reveals, gradient transitions)
2. Shows the product working through embedded UI mockups with gradient glow effects
3. Showcases ALL 16 product features across themed bento-grid sections
4. Uses real brand SVGs for integrations, not Lucide approximations
5. Creates custom SVG line-art illustrations for feature cards
6. Establishes proper visual hierarchy with distinct button treatments

### Inspiration References
| Image | Pattern to Adopt |
|-------|-----------------|
| v90 (feature-grid-custom-icons) | Custom illustrated icons per feature, not generic Lucide |
| v91 (security-section-geometric-art) | Geometric technical illustration + compliance badge cards |
| v92 (twingate-purple-glow) | Accent-color gradient GLOW radiating around product UI mockup |
| v93 (bento-customer-stories) | Bento grid with color accents, mixed card sizes, dynamic layout |
| v94 (twingate-code-testimonial-split) | Split: testimonial + tabbed code editor with real code |
| v95 (product-screenshot-feature-cards) | Actual product screenshots embedded inside feature cards |
| v96 (respan-line-art-feature-cards) | Custom line-art abstract illustrations, numbered sections with visual flow |
| v97 (respan-integration-logo-grid) | Massive real brand logo grid (40+ logos) |
| v98 (vercel-bento-mixed-content) | Bento grid with mixed content — mockups, tags, illustrations, varied card sizes |

## What We're NOT Doing

- Removing existing functional work (mobile nav, skip-to-content, accessibility, auth pages)
- Adding consumer-app gamification (confetti, achievement badges)
- Using stock photography or generic illustrations
- Building interactive demos (scope creep — screenshots and mockups suffice)

## New Page Structure

```
Nav (keep existing — glass, scroll-aware, mobile slide-in)
│
├── Hero — Product UI mockup with emerald gradient glow, GSAP parallax
├── Social Proof — Animated counter stats + trust badges
│
├── §01 Protect — Bento grid: PR Health + Cost Guard + Deploy Safety
├── §02 Automate — Split layout: Rule Builder UI + YAML code tabs
├── §03 Govern — Bento grid: Policies + Approvals + Audit Trail
├── §04 Optimize — Feature cards with line-art: Analytics + Schedules + Logs
│
├── Integrations — Full brand logo grid (Respan-style)
├── Security & Trust — Geometric illustration + compliance badges
├── How It Works — 3-step visual flow with GSAP reveal
├── Pricing (keep existing structure, enhance visually)
├── FAQ (keep existing grouped 2-column)
├── CTA Banner — Full-width gradient with final call to action
│
└── Footer (keep existing)
```

## Implementation Approach

7 phases. Each builds on the previous and is independently deployable. The page is broken into isolated section components — each phase replaces or adds specific sections.

**Estimated total: ~30-35 hours**

---

## Phase 1: GSAP Infrastructure + Animation Utilities + Button Visual Hierarchy

### Overview
Install GSAP, create reusable scroll animation hooks/components, add new CSS utilities for glow effects and gradients, and fix button hierarchy so primary/secondary/ghost are visually distinct.

### Implementation:

#### 1.1 Install GSAP + ScrollTrigger
**Command**: `pnpm --filter @tinyops/web add gsap`

GSAP's free tier covers all our needs (ScrollTrigger is included in the core package since GSAP 3.12). No separate `@gsap/react` needed — we'll use `useGSAP` pattern manually with `useLayoutEffect` + cleanup.

#### 1.2 Create GSAP Utilities
**New file**: `apps/web/src/components/motion/gsap-animations.tsx`

Reusable GSAP scroll-triggered animation components:

```tsx
'use client';

import { useRef, useLayoutEffect } from 'react';
import { gsap } from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';

gsap.registerPlugin(ScrollTrigger);

interface GSAPRevealProps {
  children: React.ReactNode;
  className?: string;
  from?: gsap.TweenVars;
  to?: gsap.TweenVars;
  trigger?: ScrollTrigger.Vars;
  delay?: number;
}

export function GSAPReveal({
  children,
  className,
  from = { opacity: 0, y: 60 },
  to = { opacity: 1, y: 0 },
  delay = 0,
}: GSAPRevealProps) {
  const ref = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const el = ref.current;
    if (!el) return;

    const tween = gsap.fromTo(el, from, {
      ...to,
      duration: 0.8,
      delay,
      ease: 'power3.out',
      scrollTrigger: {
        trigger: el,
        start: 'top 85%',
        toggleActions: 'play none none none',
      },
    });

    return () => { tween.scrollTrigger?.kill(); tween.kill(); };
  }, []);

  return <div ref={ref} className={className} style={{ opacity: 0 }}>{children}</div>;
}

export function GSAPParallax({
  children,
  className,
  speed = 0.3,
}: {
  children: React.ReactNode;
  className?: string;
  speed?: number;
}) {
  const ref = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const el = ref.current;
    if (!el) return;

    const tween = gsap.to(el, {
      y: () => -ScrollTrigger.maxScroll(window) * speed * 0.1,
      ease: 'none',
      scrollTrigger: {
        trigger: el,
        start: 'top bottom',
        end: 'bottom top',
        scrub: true,
      },
    });

    return () => { tween.scrollTrigger?.kill(); tween.kill(); };
  }, []);

  return <div ref={ref} className={className}>{children}</div>;
}

export function GSAPStagger({
  children,
  className,
  selector = ':scope > *',
  stagger = 0.1,
}: {
  children: React.ReactNode;
  className?: string;
  selector?: string;
  stagger?: number;
}) {
  const ref = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const el = ref.current;
    if (!el) return;

    const items = el.querySelectorAll(selector);
    gsap.set(items, { opacity: 0, y: 40 });

    const tween = gsap.to(items, {
      opacity: 1,
      y: 0,
      duration: 0.6,
      stagger,
      ease: 'power3.out',
      scrollTrigger: {
        trigger: el,
        start: 'top 80%',
        toggleActions: 'play none none none',
      },
    });

    return () => { tween.scrollTrigger?.kill(); tween.kill(); };
  }, []);

  return <div ref={ref} className={className}>{children}</div>;
}

export function GSAPCounter({
  target,
  duration = 2,
  suffix = '',
  prefix = '',
  className,
}: {
  target: number;
  duration?: number;
  suffix?: string;
  prefix?: string;
  className?: string;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  const counterRef = useRef({ value: 0 });

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;

    const tween = gsap.to(counterRef.current, {
      value: target,
      duration,
      ease: 'power2.out',
      scrollTrigger: {
        trigger: el,
        start: 'top 85%',
        toggleActions: 'play none none none',
      },
      onUpdate: () => {
        el.textContent = `${prefix}${Math.round(counterRef.current.value).toLocaleString()}${suffix}`;
      },
    });

    return () => { tween.scrollTrigger?.kill(); tween.kill(); };
  }, []);

  return <span ref={ref} className={className}>0</span>;
}

export function GSAPGradientReveal({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const el = ref.current;
    if (!el) return;

    gsap.set(el, { '--glow-opacity': 0 });
    const tween = gsap.to(el, {
      '--glow-opacity': 1,
      duration: 1.2,
      ease: 'power2.inOut',
      scrollTrigger: {
        trigger: el,
        start: 'top 75%',
        toggleActions: 'play none none none',
      },
    });

    return () => { tween.scrollTrigger?.kill(); tween.kill(); };
  }, []);

  return <div ref={ref} className={className}>{children}</div>;
}
```

#### 1.3 Add CSS Utilities for Glow + Visual Effects
**File**: `apps/web/src/app/globals.css`

Add these utilities after the existing custom classes:

```css
/* Accent glow — used on product UI mockups (like Twingate's purple glow) */
.glow-accent {
  box-shadow:
    0 0 20px rgb(var(--accent) / 0.15),
    0 0 60px rgb(var(--accent) / 0.1),
    0 0 120px rgb(var(--accent) / 0.05);
}

.glow-accent-intense {
  box-shadow:
    0 0 30px rgb(var(--accent) / 0.25),
    0 0 80px rgb(var(--accent) / 0.15),
    0 0 160px rgb(var(--accent) / 0.08);
  border-color: rgb(var(--accent) / 0.4);
}

/* Animated glow (controlled by GSAP --glow-opacity) */
.glow-animated {
  box-shadow:
    0 0 calc(20px * var(--glow-opacity, 0)) rgb(var(--accent) / calc(0.2 * var(--glow-opacity, 0))),
    0 0 calc(60px * var(--glow-opacity, 0)) rgb(var(--accent) / calc(0.12 * var(--glow-opacity, 0))),
    0 0 calc(120px * var(--glow-opacity, 0)) rgb(var(--accent) / calc(0.06 * var(--glow-opacity, 0)));
  border-color: rgb(var(--accent) / calc(0.4 * var(--glow-opacity, 0)));
}

/* Dot grid background pattern */
.bg-dot-grid {
  background-image: radial-gradient(circle, rgb(var(--gray-6)) 1px, transparent 1px);
  background-size: 24px 24px;
}

/* Cross-hatch grid for technical sections */
.bg-cross-grid {
  background-image:
    linear-gradient(rgb(var(--gray-4) / 0.3) 1px, transparent 1px),
    linear-gradient(90deg, rgb(var(--gray-4) / 0.3) 1px, transparent 1px);
  background-size: 40px 40px;
}

/* Gradient fade mask — top/bottom edge fade */
.mask-fade-y {
  mask-image: linear-gradient(to bottom, transparent, black 10%, black 90%, transparent);
}

/* Section number styling */
.section-number {
  font-family: var(--font-geist-mono);
  font-size: 0.6875rem;
  letter-spacing: 0.05em;
  color: rgb(var(--accent) / 0.5);
}
```

#### 1.4 Fix Button Visual Hierarchy
**File**: `apps/web/src/app/(marketing)/page.tsx` (nav section)

The nav currently uses `<Button variant="ghost" size="sm">Log In</Button>` and `<Button size="sm">Get Started</Button>` which look too similar. Fix:

- **"Log In"**: Use plain text link styling (no button wrapper) — `text-sm text-content-secondary hover:text-content-primary transition-colors`
- **"Get Started"**: Keep as `<Button size="sm">` primary — this is the only button-shaped element in the nav
- **Hero CTA**: Primary button stays, secondary "See how it works" is already a text link (good)
- **Pricing CTAs**: Highlighted plan gets `<Button>` (primary), others get `<Button variant="secondary">` — already correct

### Tests:

#### Automated:
- [ ] `pnpm --filter @tinyops/web build` succeeds after GSAP install
- [ ] `pnpm --filter @tinyops/web typecheck` passes
- [ ] GSAPReveal, GSAPParallax, GSAPStagger, GSAPCounter components export without error

#### Manual:
- [ ] GSAP ScrollTrigger initializes without console errors
- [ ] Animations fire on scroll (test GSAPReveal on any section)
- [ ] `prefers-reduced-motion` disables all GSAP animations
- [ ] Nav button hierarchy: "Log In" is a text link, "Get Started" is a solid button

---

## Phase 2: Hero Reimagination — Product UI Mockup with Glow

### Overview
Replace the YAML code block hero with a product UI mockup (dashboard screenshot in a device frame) surrounded by an emerald gradient glow that animates in via GSAP. The hero becomes the visual centerpiece of the page — like Twingate's purple-glowing product preview (v92).

### Implementation:

#### 2.1 Hero Layout Restructure
**File**: `apps/web/src/app/(marketing)/page.tsx` (Hero function)

New hero structure:
```
┌─────────────────────────────────────────┐
│  Badge: "Now in beta"                    │
│                                          │
│  "Automated guardrails                   │
│   for your dev stack"                    │
│                                          │
│  Subtitle + why sentence                 │
│                                          │
│  [Get Started Free →]  See how it works ↓│
│                                          │
│  ┌──────────────────────────────────┐    │
│  │    ╔══════════════════════════╗   │    │
│  │    ║   Dashboard Screenshot    ║   │    │
│  │    ║   with emerald glow      ║   │    │
│  │    ╚══════════════════════════╝   │    │
│  │  (floating notification cards)    │    │
│  └──────────────────────────────────┘    │
│                                          │
│  Animated counter stats                  │
└─────────────────────────────────────────┘
```

#### 2.2 Dashboard Mockup Component
**New file**: `apps/web/src/components/marketing/hero-mockup.tsx`

A device frame containing a static representation of the TinyOps dashboard. Built with Tailwind — NOT a screenshot image (so it renders crisp on all resolutions and can be animated).

```tsx
'use client';

export function HeroMockup() {
  return (
    <div className="relative">
      {/* Glow layer — behind the mockup */}
      <div className="absolute -inset-4 rounded-2xl glow-animated opacity-0" 
           style={{ '--glow-opacity': 0 } as React.CSSProperties} />
      
      {/* Device frame */}
      <div className="relative rounded-xl border border-accent/30 bg-surface-secondary overflow-hidden shadow-2xl">
        {/* Browser chrome */}
        <div className="flex items-center gap-1.5 px-4 py-2.5 bg-surface-primary/80 border-b border-edge">
          <div className="h-2.5 w-2.5 rounded-full bg-danger/40" />
          <div className="h-2.5 w-2.5 rounded-full bg-warning/40" />
          <div className="h-2.5 w-2.5 rounded-full bg-success/40" />
          <div className="ml-3 flex-1 h-6 rounded bg-surface-secondary/60 max-w-xs flex items-center px-2">
            <span className="text-2xs text-content-tertiary font-mono">app.tinyops.dev/dashboard</span>
          </div>
        </div>
        
        {/* Dashboard content mockup */}
        <div className="p-4 space-y-3">
          {/* Sidebar + main layout mock */}
          <div className="flex gap-3">
            {/* Mini sidebar */}
            <div className="w-32 shrink-0 space-y-1.5 hidden sm:block">
              {['Dashboard', 'PR Health', 'Cost Guard', 'Rules', 'Policies', 'Analytics'].map((item, i) => (
                <div key={item} className={cn(
                  "h-6 rounded px-2 flex items-center text-2xs",
                  i === 0 ? "bg-accent/10 text-accent" : "text-content-tertiary"
                )}>
                  {item}
                </div>
              ))}
            </div>
            
            {/* Main content */}
            <div className="flex-1 space-y-3">
              {/* Protection score */}
              <div className="flex items-center gap-3">
                <div className="h-14 w-14 rounded-full border-2 border-accent flex items-center justify-center">
                  <span className="text-sm font-bold text-accent">92</span>
                </div>
                <div>
                  <p className="text-xs font-medium text-content-primary">Protection Score</p>
                  <p className="text-2xs text-content-tertiary">3 zones active</p>
                </div>
              </div>
              
              {/* Mini cards row */}
              <div className="grid grid-cols-3 gap-2">
                <div className="rounded-lg bg-surface-primary/50 border border-edge p-2">
                  <p className="text-2xs text-content-tertiary">PR Health</p>
                  <p className="text-xs font-semibold text-success">Healthy</p>
                </div>
                <div className="rounded-lg bg-surface-primary/50 border border-edge p-2">
                  <p className="text-2xs text-content-tertiary">Cost Guard</p>
                  <p className="text-xs font-semibold text-accent">$42 MTD</p>
                </div>
                <div className="rounded-lg bg-surface-primary/50 border border-edge p-2">
                  <p className="text-2xs text-content-tertiary">Deploys</p>
                  <p className="text-xs font-semibold text-content-primary">3 today</p>
                </div>
              </div>
              
              {/* Activity feed mock */}
              <div className="space-y-1.5">
                {[
                  { icon: '✓', text: 'pr-without-tests fired on PR #42', time: '2m', color: 'text-accent' },
                  { icon: '✓', text: 'vercel-cost-guard checked — $42 OK', time: '1h', color: 'text-accent' },
                  { icon: '!', text: 'stale-pr-reminder sent to #eng', time: '3h', color: 'text-warning' },
                ].map((item, i) => (
                  <div key={i} className="flex items-center gap-2 text-2xs">
                    <span className={item.color}>{item.icon}</span>
                    <span className="text-content-secondary flex-1 truncate">{item.text}</span>
                    <span className="text-content-tertiary">{item.time}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      </div>
      
      {/* Floating notification cards (like Twingate's approach) */}
      <div className="absolute -right-4 top-8 sm:-right-8 animate-float-slow">
        <div className="rounded-lg border border-accent/20 bg-surface-primary/95 backdrop-blur-sm px-3 py-2 shadow-lg">
          <p className="text-2xs text-accent font-medium">Rule fired</p>
          <p className="text-[10px] text-content-tertiary">Slack message sent to #alerts</p>
        </div>
      </div>
      
      <div className="absolute -left-4 bottom-12 sm:-left-8 animate-float-delayed">
        <div className="rounded-lg border border-edge bg-surface-primary/95 backdrop-blur-sm px-3 py-2 shadow-lg">
          <p className="text-2xs text-success font-medium">All checks passing</p>
          <p className="text-[10px] text-content-tertiary">5/5 protection zones active</p>
        </div>
      </div>
    </div>
  );
}
```

#### 2.3 Animated Counter Stats (Replace ProductMetrics)
Replace the static "5 / 3 / YAML" bar with GSAP-animated counters:

```tsx
function HeroStats() {
  return (
    <section className="py-16 px-6 border-t border-edge/50">
      <div className="max-w-3xl mx-auto grid grid-cols-2 md:grid-cols-4 gap-8 text-center">
        <div>
          <GSAPCounter target={5} className="text-3xl font-bold text-content-primary tabular-nums" />
          <p className="text-xs text-content-tertiary mt-1">Integrations</p>
        </div>
        <div>
          <GSAPCounter target={3} className="text-3xl font-bold text-content-primary tabular-nums" />
          <p className="text-xs text-content-tertiary mt-1">Trigger types</p>
        </div>
        <div>
          <GSAPCounter target={6} className="text-3xl font-bold text-content-primary tabular-nums" />
          <p className="text-xs text-content-tertiary mt-1">Protection packs</p>
        </div>
        <div>
          <GSAPCounter target={100} suffix="%" className="text-3xl font-bold text-content-primary tabular-nums" />
          <p className="text-xs text-content-tertiary mt-1">Declarative</p>
        </div>
      </div>
    </section>
  );
}
```

#### 2.4 GSAP Hero Animation Orchestration
Wire up GSAP to animate the hero elements on page load:
- Badge fades in (0s)
- Headline reveals word by word (keep existing RevealHeading, 0.2s)
- Subtitle fades up (0.5s)
- CTA buttons fade up (0.7s)
- Dashboard mockup scales up from 0.95 with glow fade-in (0.9s)
- Floating notification cards slide in from sides (1.2s staggered)

#### 2.5 Add Float Animations to globals.css
```css
@keyframes float-slow {
  0%, 100% { transform: translateY(0px); }
  50% { transform: translateY(-8px); }
}
@keyframes float-delayed {
  0%, 100% { transform: translateY(0px); }
  50% { transform: translateY(-6px); }
}
.animate-float-slow { animation: float-slow 4s ease-in-out infinite; }
.animate-float-delayed { animation: float-delayed 4s ease-in-out 1s infinite; }
```

### Tests:

#### Automated:
- [ ] Build passes
- [ ] HeroMockup component renders without error

#### Manual:
- [ ] Dashboard mockup shows sidebar, protection score, status cards, activity feed
- [ ] Emerald glow animates in smoothly on scroll/page load
- [ ] Floating cards subtly bob up and down
- [ ] Counter stats animate from 0 to target on scroll into view
- [ ] Looks exceptional on desktop (1280px+) and gracefully simplifies on mobile

---

## Phase 3: Feature Showcase §01 — Protect (Bento Grid)

### Overview
First numbered feature section. Shows PR Health, Cost Guard, and Deploy Safety as a bento grid with embedded product UI mockups — not generic cards with Lucide icons. Inspired by v93 (bento customer stories), v95 (product screenshots in cards), v98 (Vercel mixed bento).

### Implementation:

#### 3.1 Bento Grid Layout
**New component**: `apps/web/src/components/marketing/bento-protect.tsx`

```
┌──────────────────────────────────────────────┐
│  §01 Protect                                  │
│  "Your code has a bodyguard now"              │
│                                               │
│  ┌─────────────────┐ ┌────────────────────┐  │
│  │   PR Health      │ │   Cost Guard       │  │
│  │   [UI mockup:    │ │   [UI mockup:      │  │
│  │    health score  │ │    budget card      │  │
│  │    gauge + alert │ │    + threshold]     │  │
│  │    cards]        │ │                     │  │
│  │                  │ ├────────────────────┤  │
│  │   2x tall        │ │   Deploy Safety    │  │
│  │                  │ │   [UI mockup:      │  │
│  │                  │ │    deploy notif     │  │
│  │                  │ │    + Slack card]    │  │
│  └─────────────────┘ └────────────────────┘  │
└──────────────────────────────────────────────┘
```

Grid: `grid-cols-1 md:grid-cols-2`, PR Health card spans full height on left (`md:row-span-2`), Cost Guard and Deploy Safety stack on right.

Each card contains:
- Section label (e.g., "PR Health")
- One-line description
- An embedded mini UI mockup showing the actual product interface (protection score gauge, budget threshold, deploy notification)
- Accent-color top border on hover
- GSAP stagger animation on scroll

#### 3.2 Product UI Mockup Components
Create small, self-contained mockup components for each:

**`apps/web/src/components/marketing/mockups/pr-health-mockup.tsx`**
Shows: circular health score (92%), 3 stat badges (Open PRs: 4, Issues: 1, Avg Age: 2d), one alert card ("Stale PR detected: #38 open for 7 days")

**`apps/web/src/components/marketing/mockups/cost-guard-mockup.tsx`**
Shows: budget card ($42/$50 MTD), progress bar at 84%, status badge "Active"

**`apps/web/src/components/marketing/mockups/deploy-safety-mockup.tsx`**
Shows: deploy notification card ("main branch pushed — 3 files changed"), Slack notification preview, "Friday deploy" warning badge

All mockups use the same design tokens, rendered with Tailwind — not images. They look like real product UI but are decorative.

### Tests:
#### Manual:
- [ ] Bento grid displays correctly on desktop (2-col) and mobile (stacked)
- [ ] PR Health card is visually taller than the two right cards
- [ ] Each mockup looks like real product UI, not placeholder boxes
- [ ] GSAP stagger animates cards in sequence on scroll

---

## Phase 4: Feature Showcase §02 — Automate (Split Layout + Code Tabs)

### Overview
Second numbered section. Shows the Rules Engine and Rule Builder as a split layout — left side has description + testimonial quote, right side has a tabbed interface showing YAML / Visual Builder / Execution Log. Inspired by v94 (Twingate code + testimonial split).

### Implementation:

#### 4.1 Split Layout Structure
```
┌────────────────────────────────────────────────┐
│  §02 Automate                                   │
│                                                  │
│  ┌──────────────────┐ ┌──────────────────────┐  │
│  │  "Rules that      │ │  [Visual/YAML/Log]   │  │
│  │   run themselves" │ │  ┌─────────────────┐  │  │
│  │                   │ │  │  Tabbed code     │  │  │
│  │  Description of   │ │  │  editor showing  │  │  │
│  │  trigger→cond→    │ │  │  real YAML with  │  │  │
│  │  action pattern   │ │  │  syntax color    │  │  │
│  │                   │ │  │  highlighting    │  │  │
│  │  Features:        │ │  └─────────────────┘  │  │
│  │  • Visual builder │ │                        │  │
│  │  • Shadow mode    │ │  [Deploy with Cmd+K]   │  │
│  │  • Time controls  │ │                        │  │
│  └──────────────────┘ └──────────────────────┘  │
└────────────────────────────────────────────────┘
```

Left panel: headline, description, bullet features (Visual builder, Shadow/live modes, YAML or no-code, Time constraints, Template library).

Right panel: tabbed code block with 3 tabs — "YAML" (existing example rule), "Visual" (mockup of the flow builder cards), "Execution" (mockup of a log entry). Active tab has accent underline.

The right panel has a subtle emerald glow on the border (like v92).

#### 4.2 Rule Example Tabs Component
**New file**: `apps/web/src/components/marketing/rule-tabs.tsx`

Reuses existing `exampleRules` data but presents it in a more visual way with proper syntax highlighting on YAML keys. The "Visual" tab shows the When → If → Then flow cards. The "Execution" tab shows a mock log entry with trigger/condition/action results.

### Tests:
#### Manual:
- [ ] Split layout: text left, code right on desktop; stacked on mobile
- [ ] Tab switching is smooth with accent underline indicator
- [ ] YAML has proper syntax coloring (accent on keys, warning on strings)
- [ ] Glow effect visible on the code panel border

---

## Phase 5: Feature Showcase §03 — Govern (Bento Grid)

### Overview
Third numbered section. Shows Policies, Approvals, and Audit Trail as a bento grid. Inspired by v93 and v98.

### Implementation:

#### 5.1 Bento Grid Layout
```
┌───────────────────────────────────────────────┐
│  §03 Govern                                    │
│  "Enforce standards without being the bad guy" │
│                                                │
│  ┌───────────────────────┐ ┌────────────────┐ │
│  │  Policies              │ │  Approvals     │ │
│  │  [GitHub PR status     │ │  [Approval     │ │
│  │   check mockup with    │ │   queue card   │ │
│  │   TinyOps check mark]  │ │   with Y/N]    │ │
│  ├───────────────────────┤ │                  │ │
│  │  Audit Trail           │ │  Keyboard-      │ │
│  │  [Timeline of org     │ │  first:          │ │
│  │   actions with icons]  │ │  Y to approve   │ │
│  └───────────────────────┘ └────────────────┘ │
└───────────────────────────────────────────────┘
```

Policies card (top-left): Mock of a GitHub PR status check showing "TinyOps / min-test-coverage — All checks passing ✓"
Approvals card (right, tall): Approval queue with one pending request, keyboard shortcut hints (Y/N)
Audit Trail card (bottom-left): Timeline view with 3 entries showing different action types

### Tests:
#### Manual:
- [ ] Bento layout renders correctly on all breakpoints
- [ ] Mockups look authentic (GitHub status check, approval cards, audit timeline)
- [ ] GSAP stagger animation on scroll

---

## Phase 6: Feature Showcase §04 — Optimize + Integrations + Security

### Overview
Fourth numbered section (Analytics, Schedules, Logs) + full-width Integrations logo grid + Security/Trust section. Three distinct visual treatments in one phase.

### Implementation:

#### 6.1 §04 Optimize — Line-Art Feature Cards
Inspired by v96 (Respan line-art). Three cards with custom CSS/SVG line-art illustrations:

```
┌──────────────────────────────────────────┐
│  §04 Optimize                             │
│  "Know what's working. Fix what isn't."   │
│                                           │
│  ┌──────────┐ ┌──────────┐ ┌──────────┐  │
│  │ [line-   │ │ [line-   │ │ [line-   │  │
│  │  art:    │ │  art:    │ │  art:    │  │
│  │  chart]  │ │  clock]  │ │  logs]   │  │
│  │          │ │          │ │          │  │
│  │ Analytics│ │ Schedules│ │ Exec Logs│  │
│  │ Track    │ │ Business │ │ Debug    │  │
│  │ success  │ │ hours &  │ │ every    │  │
│  │ rates &  │ │ freeze   │ │ rule     │  │
│  │ ROI      │ │ windows  │ │ run      │  │
│  └──────────┘ └──────────┘ └──────────┘  │
└──────────────────────────────────────────┘
```

Each card has a CSS-drawn line-art illustration at the top (using borders, pseudo-elements, and accent-colored dots — similar to the Respan inspiration). Not Lucide icons.

#### 6.2 Integrations Logo Grid
**New file**: `apps/web/src/components/marketing/integration-grid.tsx`

Full-width grid of real brand SVG logos (inspired by v97). Not just the 5 current integrations — include the "coming soon" ones too, plus the broader ecosystem tools TinyOps works alongside:

Row 1 (connected): GitHub (octocmark SVG), Vercel (triangle), Supabase, Slack, Gmail/Email
Row 2 (coming soon): PagerDuty, Linear, Datadog, Jira, Discord, Terraform
Row 3 (ecosystem): VS Code, Railway, Neon, Planetscale, Resend, Render

Store brand SVGs in `apps/web/public/logos/` — source from official brand asset pages or SimpleIcons.

The active integrations are full opacity. Coming soon are 40% opacity. TinyOps logo sits in the center (like Respan in v97).

GSAP animates the grid: rows stagger in, a highlight sweep travels across the active integrations.

#### 6.3 Security & Trust Section
Inspired by v91 (geometric illustration + compliance badges).

```
┌────────────────────────────────────────────────┐
│  ┌────────────────┐  ┌──────────────────────┐  │
│  │  "Security-     │  │  [Geometric SVG      │  │
│  │   first by      │  │   illustration:      │  │
│  │   design"       │  │   shield with         │  │
│  │                 │  │   concentric circles  │  │
│  │  Description    │  │   and lock icon]      │  │
│  │  about AES-256, │  │                       │  │
│  │  tenant         │  │  ┌─────┐ ┌─────┐     │  │
│  │  isolation,     │  │  │AES  │ │Tenant│     │  │
│  │  read-only      │  │  │256  │ │Isol. │     │  │
│  │  access         │  │  ├─────┤ ├─────┤     │  │
│  │                 │  │  │Read │ │JWT   │     │  │
│  │                 │  │  │Only │ │Auth  │     │  │
│  │                 │  │  └─────┘ └─────┘     │  │
│  └────────────────┘  └──────────────────────┘  │
└────────────────────────────────────────────────┘
```

Left: "Security" section label, bold headline, description text.
Right: CSS/SVG geometric illustration (concentric circles, dotted lines, shield shape) + 4 badge cards (AES-256-GCM, Tenant Isolation, Read-Only Access, JWT Sessions) in a 2x2 grid.

The geometric illustration is built with CSS (borders, border-radius, gradients) — not an image. It uses the cross-grid background pattern.

### Tests:
#### Manual:
- [ ] Line-art illustrations render on feature cards (not blank boxes)
- [ ] Integration grid shows real logos at correct opacity levels
- [ ] Security section has geometric illustration + 4 badge cards
- [ ] All sections animate via GSAP on scroll
- [ ] Mobile layout stacks correctly

---

## Phase 7: CTA Banner + How It Works GSAP Upgrade + Final Polish

### Overview
Add a full-width gradient CTA banner before the footer, upgrade the How It Works section with GSAP-animated step reveals, and do a final polish pass on spacing, typography, and animation timing across the entire page.

### Implementation:

#### 7.1 Full-Width CTA Banner
```
┌────────────────────────────────────────────────┐
│  bg: emerald radial gradient + dot grid         │
│                                                  │
│  "Ready to protect your dev stack?"              │
│  "Set up your first automation in 3 minutes."    │
│                                                  │
│  [Get Started Free →]    [View Documentation]    │
│                                                  │
└────────────────────────────────────────────────┘
```

Full-width section with `bg-[radial-gradient(ellipse_at_center,rgb(var(--accent)/0.12),transparent_70%)]` overlaid with the dot-grid pattern. Bold headline, subtitle, two CTAs (primary button + secondary text link).

#### 7.2 How It Works GSAP Upgrade
Replace the current static 3-step section with GSAP-animated step reveals:
- Steps appear one at a time as user scrolls
- Each step slides in from the left with a fade
- The connecting line draws itself progressively (GSAP drawSVG-like effect using clip-path)
- Step numbers pulse with accent glow when they appear

#### 7.3 Remove Old Sections
Remove from the page:
- `Problem` section (replaced by the 4 numbered feature sections which better communicate the value)
- `ProductMetrics` bar (replaced by animated counter stats in hero)
- `ExampleRules` section (absorbed into §02 Automate's tabbed code panel)

#### 7.4 Final Animation Timing Pass
Review and adjust all GSAP `start` trigger positions and delays so the full page scrolls as a cohesive cinematic experience:
- Hero: immediate on load (0-1.5s)
- Stats: scroll-triggered counter animation
- Each section (§01-§04): staggered reveal as user reaches it
- Integrations: row-by-row stagger
- Security: split reveal (text left, illustration right)
- How It Works: step-by-step sequential
- CTA: gradient glow fade-in
- Pricing + FAQ: keep existing Framer Motion (lighter sections don't need GSAP)

#### 7.5 Typography and Spacing Pass
- Section headlines: `text-4xl md:text-5xl font-bold tracking-tight`
- Section labels: `.section-number` + section name in `text-sm text-accent uppercase tracking-wider`
- Card text: proper hierarchy (title `text-base font-semibold`, description `text-sm text-content-tertiary`)
- Section spacing: `py-24 md:py-32` for generous breathing room
- Max widths: hero `max-w-5xl`, features `max-w-6xl`, integrations full-width with padding

### Tests:

#### Automated:
- [ ] `pnpm --filter @tinyops/web build` succeeds
- [ ] `pnpm --filter @tinyops/web typecheck` passes

#### Manual:
- [ ] Full page scroll is smooth and cinematic — no jank
- [ ] CTA banner gradient glow is visible and impactful
- [ ] How It Works steps animate sequentially on scroll
- [ ] No removed section content is missing — everything is covered in new sections
- [ ] Mobile: all sections stack cleanly, animations are simplified
- [ ] `prefers-reduced-motion`: all GSAP animations disabled, content shows immediately
- [ ] Page feels like a $100M product, not a template

---

## Page Section Order (Final)

```
1. Nav (glass, scroll-aware, mobile slide-in) — keep
2. Hero (product mockup + glow + headline + CTAs)
3. Counter Stats (GSAP animated numbers)
4. §01 Protect (bento: PR Health + Cost Guard + Deploy Safety)
5. §02 Automate (split: description + tabbed code/UI)
6. §03 Govern (bento: Policies + Approvals + Audit Trail)
7. §04 Optimize (line-art cards: Analytics + Schedules + Logs)
8. Integrations (full brand logo grid)
9. Security & Trust (geometric illustration + badges)
10. How It Works (GSAP 3-step animated flow)
11. Pricing (keep existing, enhanced visually)
12. FAQ (keep existing grouped 2-column)
13. CTA Banner (gradient + final call to action)
14. Footer — keep
```

## New Files Created

| File | Purpose |
|------|---------|
| `apps/web/src/components/motion/gsap-animations.tsx` | GSAPReveal, GSAPParallax, GSAPStagger, GSAPCounter, GSAPGradientReveal |
| `apps/web/src/components/marketing/hero-mockup.tsx` | Dashboard UI mockup with glow for hero |
| `apps/web/src/components/marketing/bento-protect.tsx` | §01 Protect bento grid |
| `apps/web/src/components/marketing/mockups/pr-health-mockup.tsx` | PR Health UI mockup |
| `apps/web/src/components/marketing/mockups/cost-guard-mockup.tsx` | Cost Guard UI mockup |
| `apps/web/src/components/marketing/mockups/deploy-safety-mockup.tsx` | Deploy Safety UI mockup |
| `apps/web/src/components/marketing/rule-tabs.tsx` | §02 Automate tabbed code/UI panel |
| `apps/web/src/components/marketing/bento-govern.tsx` | §03 Govern bento grid |
| `apps/web/src/components/marketing/mockups/policies-mockup.tsx` | GitHub PR status check mockup |
| `apps/web/src/components/marketing/mockups/approvals-mockup.tsx` | Approval queue mockup |
| `apps/web/src/components/marketing/mockups/audit-mockup.tsx` | Audit timeline mockup |
| `apps/web/src/components/marketing/optimize-cards.tsx` | §04 Optimize line-art cards |
| `apps/web/src/components/marketing/integration-grid.tsx` | Full brand logo grid |
| `apps/web/src/components/marketing/security-section.tsx` | Security illustration + badges |
| `apps/web/src/components/marketing/cta-banner.tsx` | Full-width gradient CTA |
| `apps/web/public/logos/*.svg` | Brand SVG logos (GitHub, Vercel, Supabase, Slack, etc.) |

## Files Modified

| File | Changes |
|------|---------|
| `apps/web/src/app/(marketing)/page.tsx` | Complete section restructure, import new components |
| `apps/web/src/app/globals.css` | Glow utilities, grid patterns, float animations |
| `apps/web/package.json` | Add `gsap` dependency |

## Performance Considerations

- GSAP is ~30KB gzipped — acceptable for a marketing page
- All mockup components are Tailwind-rendered (no images to load except brand SVGs)
- Brand SVGs are tiny (<2KB each) and can be inlined
- GSAP ScrollTrigger uses efficient requestAnimationFrame — no layout thrashing
- `prefers-reduced-motion` disables all GSAP animations completely
- Float animations use `transform` only (GPU-accelerated, no repaints)
- Consider lazy-loading below-fold sections with `dynamic(() => import(...))` if bundle grows

## References

- Inspiration images: `docs/inspiration/general/`, `docs/inspiration/landing-pages/`, `docs/inspiration/components/`
- Current landing: `apps/web/src/app/(marketing)/page.tsx`
- Design tokens: `apps/web/src/app/globals.css`
- Button component: `apps/web/src/components/ui/button.tsx`
- Motion components: `apps/web/src/components/motion/`
- Product features: All 16 dashboard pages in `apps/web/src/app/(dashboard)/`
- User feedback: `.claude/projects/-Users-okekejr-conductor-tinyops/memory/feedback_visual_design_standards.md`
