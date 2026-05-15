## AI Context Summary

- **Purpose**: Reframe TinyOps positioning as "enforcement + intelligence layer" and restructure pricing page to lead with free tier
- **Use When**: Implementing issue #20 copy changes across landing page, pricing page, and metadata
- **Key Components**: hero-section, scroll-features, before-after, bento-protect, section-automate, bento-govern, optimize-cards, cta-banner, pricing page, pricing-data
- **Critical Dependencies**: AI features shipped (PR #495), brand guidelines, existing GSAP/Framer Motion animation infrastructure
- **Common Patterns**: GSAPReveal, GSAPStagger, ScrollFadeIn, Framer Motion variants, Tailwind CSS design tokens
- **Related Files**: apps/web/src/components/marketing/*, apps/web/src/app/(marketing)/pricing/page.tsx, apps/web/src/lib/pricing-data.ts, apps/web/src/app/layout.tsx, apps/web/src/app/(marketing)/waitlist/page.tsx, apps/docs/src/content/index.mdx

# Positioning Reframe + Pricing Page Implementation Plan

## Skills To Be Used

- **manage-tests**: Use in Phase 5 for visual regression and accessibility checks

## Overview

Reframe TinyOps from "workflow engine / automated guardrails" to "enforcement + intelligence layer for your dev stack" across all marketing surfaces. Restructure the pricing page to lead with the free tier using an inverted pyramid layout. No backend changes. No waitlist flow changes.

## Current State Analysis

### Landing Page (Current Copy):
- Hero: "Automated guardrails for your dev stack"
- Scroll Features heading: "Guardrails done right. And everything else too."
- Before/After heading: "From duct tape to declarative."
- Bento Protect label/heading: "Protect" / "Your code has a bodyguard now."
- Section Automate label/heading: "Automate" / "Rules that run themselves."
- Bento Govern heading: "Enforce standards without being the bad guy."
- Optimize Cards label/heading: "Optimize" / "Know what's working. Fix what isn't."
- CTA Banner: "Ready to ship without worry?"

### Pricing Page (Current Structure):
- Hero: "Simple pricing. Scale as you grow."
- 4-column equal grid (`lg:grid-cols-4`)
- Pro plan highlighted with `border-accent/40`, ring, shadow, `-mt-3` elevation, "Most Popular" badge
- Free tier: plain card, CTA links to `/waitlist`
- Feature comparison matrix: 4-column grid with 6 categories
- Trust stats: "256-bit AES-GCM" / "99.9% Uptime" / "0 Repo data stored"

### Key Discoveries:
- `pricing-data.ts:8` has `highlighted: boolean` field but it's NOT used in page.tsx (highlighting is hardcoded via `isPro` check at line 129)
- Free tier CTA at `pricing/page.tsx:202` links to `/waitlist` (keeping as-is per user instruction)
- Feature matrix uses `grid-cols-[1.5fr_repeat(4,1fr)]` at line 258 (must keep all 4 plan columns)
- `PLANS` array order (free, pro, team, business) maps to feature matrix column indices

## What We're NOT Doing

- Changing the waitlist flow or `/waitlist` page functionality (launching in 2 weeks)
- Modifying CTA link destinations (all remain as-is: `/waitlist`, `mailto:`, Stripe upgrade)
- Backend/API changes
- New dependencies or packages
- Changing the billing toggle logic or Stripe integration
- A/B testing infrastructure (future optimization)

## Implementation Approach

Three phases, all frontend copy/structure changes:
1. Landing page copy reframe (9 marketing components including InteractiveHero)
2. Pricing page structural restructure (free tier hero card + 3-column paid grid)
3. Metadata, SEO, and positioning consistency (homepage, root layout, waitlist, pricing, docs overview)

Each phase is independently deployable and testable.

---

## Phase 1: Landing Page Copy Reframe

### Overview
Update all marketing component copy from "guardrails/workflow" language to "enforcement + intelligence" positioning. Keep the hero concrete and developer-native per Business Review guidance.

### Implementation:

#### 0. InteractiveHero Audit
**File**: `apps/web/src/components/marketing/interactive-hero.tsx`
**Changes**: Audit and update section labels that conflict with new positioning

The InteractiveHero component is the first complex visual element users see (imported by `hero-section.tsx:5`). It contains sidebar section headers rendered via `showSection` logic (line 93-95: renders `{item.section}` when the previous item's section differs).

Current section grouping:
- `section: 'Protection'` on `pr-health` (line 35) — covers PR Health, Cost Guard, Deploy Safety
- `section: 'Enforcement'` on `policies` (line 38) — covers Policies, All Rules

**Important**: Do NOT rename "Protection" to "Enforcement" — this would create duplicate "Enforcement" headers since the `policies` item already uses `section: 'Enforcement'`.

Instead:
- Rename `section: 'Protection'` to `section: 'Monitoring'` on the `pr-health` item (line 35)
- Keep `section: 'Enforcement'` on `policies` (line 38) unchanged

This preserves the two-group sidebar structure (Monitoring: PR Health, Cost Guard, Deploy Safety | Enforcement: Policies, All Rules) and aligns with the positioning reframe without creating duplicate headers.

#### 1. Hero Section
**File**: `apps/web/src/components/marketing/hero-section.tsx`
**Changes**: Replace headline and subheading copy

Current (lines 19-21):
```
Automated guardrails for your dev stack
```

New headline:
```
The enforcement layer for your dev stack.
```

Current subheading (line 30):
```
Define rules in YAML. Connect GitHub, Vercel, Slack. TinyOps watches costs, PRs, and deploys while you ship.
```

New subheading:
```
Policies as code. AI-powered intelligence. TinyOps enforces standards, catches cost spikes, and blocks risky deploys before they hit production.
```

**Rationale**: The Business Review said avoid "layer" as literal headline, but the UX Review recommended it as the hero. The compromise: "The enforcement layer" is concrete enough because "enforcement" is an action verb nominalized, and "for your dev stack" grounds it immediately. The subheading provides the three concrete outcomes that the Consumer Review demanded.

#### 2. Scroll Features Section
**File**: `apps/web/src/components/marketing/scroll-features.tsx`
**Changes**: Replace section heading and all 6 feature descriptions

New heading (replacing lines 77-81):
```
Enforce. Detect. Govern. Observe.
All on autopilot.
```

Note: The heading verbs now map 1:1 to the section labels below (Enforce, Detect, Govern, Observe). This avoids the user scanning the heading and expecting a "Respond" section that doesn't exist.

New feature descriptions (replacing lines 20-57):

| Feature | New Description |
|---------|----------------|
| PR Health | Enforce merge standards. Block stale PRs, require reviews, catch risky Friday merges before they land. |
| Cost Guard | Enforce budget limits. Kill cost spikes the moment they breach your threshold. |
| Deploy Safety | Enforce deploy windows. Production pushes outside approved hours get blocked and your team gets notified. |
| Rule Engine | Define enforcement logic in YAML or the visual builder. No code required. |
| Policy Enforcement | Approval gates, coverage thresholds, and naming conventions enforced on every push. |
| Schedules | Context-aware enforcement. Rules respect freeze windows, incidents, and business hours automatically. |

#### 3. Before/After Section
**File**: `apps/web/src/components/marketing/before-after.tsx`
**Changes**: Replace section heading only

Current heading (lines 68-70):
```
From duct tape to declarative.
```

New heading:
```
From scripts nobody owns to enforcement that never sleeps.
```

Keep label "The difference" and all card content unchanged (the messy terminal vs clean YAML comparison still works perfectly with the new positioning).

#### 4. Bento Protect Section
**File**: `apps/web/src/components/marketing/bento-protect.tsx`
**Changes**: Replace label and heading

Current (lines 13-18):
- Label: "Protect"
- Heading: "Your code has a bodyguard now."

New:
- Label: "Enforce"
- Heading: "Standards that enforce themselves."

Keep all card descriptions unchanged (they already use enforcement language).

#### 5. Section Automate
**File**: `apps/web/src/components/marketing/section-automate.tsx`
**Changes**: Replace label, heading, and description paragraph

Current (lines 24-29):
- Label: "Automate"
- Heading: "Rules that run themselves."

New:
- Label: "Detect"
- Heading: "Rules that think, then act."

Current description (lines 34-36):
```
Define trigger, condition, action rules in YAML or with the visual builder. TinyOps handles the scheduling, the API calls, the retries, and the notifications.
```

New description:
```
AI-powered rule suggestions detect patterns in your stack and recommend enforcement policies. For example: "You have 3 repos without deploy protection. Add a Friday freeze?" Define rules in YAML or the visual builder. TinyOps handles scheduling, API calls, retries, and notifications.
```

Keep the feature checklist items unchanged (they're already concrete and accurate).

**Note on label parallelism**: All section labels are now imperative verbs: Enforce, Detect, Govern, Observe. This maintains grammatical parallel structure with the scroll-features heading "Enforce. Detect. Govern. Observe."

#### 6. Bento Govern Section
**File**: `apps/web/src/components/marketing/bento-govern.tsx`
**Changes**: Replace heading only

Current heading (lines 14-18):
```
Enforce standards without being the bad guy.
```

New heading:
```
Compliance as code. Not paperwork.
```

Keep label "Govern" and all card content unchanged.

#### 7. Optimize Cards Section
**File**: `apps/web/src/components/marketing/optimize-cards.tsx`
**Changes**: Replace label and heading

Current (lines 101-106):
- Label: "Optimize"
- Heading: "Know what's working. Fix what isn't."

New:
- Label: "Observe"
- Heading: "Every action. Logged and measured."
- Description (new `<p>` below heading): "Ready to prove your standards hold in every sprint retro, audit, or incident review."

This splits the heading from the benefit statement, maintaining visual rhythm with sibling sections (all headings stay 5-6 words) while preserving the benefit text in a description paragraph matching the structure used in Section Automate.

Keep all card content and visuals unchanged.

#### 8. CTA Banner
**File**: `apps/web/src/components/marketing/cta-banner.tsx`
**Changes**: Replace heading and subheading copy

Current heading (lines 24-27):
```
Ready to ship without worry?
```
(with TextGradient on "without worry?")

New heading:
```
Your stack. Your rules.
Always enforced.
```
Use `<br />` between "Your rules." and "Always enforced." for visual rhythm. Apply TextGradient to "Always enforced." (the portion after the break).

Current subheading (lines 29-31):
```
Set up your first automation in under 3 minutes. No credit card. No configuration headaches.
```

New subheading:
```
Set up your first enforcement rule in under 3 minutes. No configuration headaches.
```

Note: Remove "No credit card." from this subheading since it now appears on the pricing page's free tier card. Having it in both locations creates redundancy.

Keep CTA buttons unchanged ("Join Waitlist" → `/waitlist`, "Read the docs" → external).

### Tests (write alongside implementation):

#### Visual/Manual Verification:
- Run dev server (`pnpm --filter @tinyops/web dev`)
- Verify each section renders correctly with new copy
- Check no text overflow on mobile (375px), tablet (768px), desktop (1440px)
- Verify GSAP/Framer animations still trigger correctly
- Confirm no copy contains em-dashes
- Confirm TextGradient applies correctly to "Always enforced."

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/web build` succeeds (no type errors)
- [ ] `pnpm --filter @tinyops/web lint` passes
- [ ] No "guardrails" or "workflow engine" text remains in marketing components
- [ ] InteractiveHero section labels are "Monitoring" and "Enforcement" (no "Protection" remains)

#### Manual Verification:
- [ ] All 9 sections (including InteractiveHero) display correct new copy
- [ ] Responsive layout unbroken at 375px, 768px, 1440px
- [ ] All animations (GSAP reveals, Framer Motion stagger) fire correctly
- [ ] TextGradient on CTA heading "Always enforced." renders properly after `<br />`
- [ ] No em-dashes in any marketing copy
- [ ] Section labels are parallel verbs: Enforce, Detect, Govern, Observe
- [ ] AI/Intelligence section includes concrete example ("3 repos without deploy protection...")

---

## Phase 2: Pricing Page Restructure

### Overview
Restructure the pricing page to lead with the free tier as a prominent full-width hero card, followed by paid plans in a 3-column grid below. Add a platform status indicator. Update all plan descriptions. Enhance feature matrix with Free column visual thread.

### Implementation:

#### 1. Update Plan Descriptions
**File**: `apps/web/src/lib/pricing-data.ts`
**Changes**: Update `description` field for all 4 plans

| Plan | Current | New |
|------|---------|-----|
| Free | "For solo devs exploring automation." | "The full enforcement layer for solo developers." |
| Pro | "For developers who ship fast." | "For developers enforcing standards across repos." |
| Team | "For teams that need governance." | "For teams with shared policies and approval workflows." |
| Business | "For orgs with compliance needs." | "For organizations requiring SLA guarantees and dedicated support." |

Also update Free plan `highlights` array to preserve dynamic `PLAN_LIMITS` template literals:
```typescript
highlights: [
  `${PLAN_LIMITS.free.maxRules} active rules`,
  `${PLAN_LIMITS.free.maxExecutionsPerDay} executions/day`,
  `${PLAN_LIMITS.free.integrations} integrations`,
  'Community support',
],
```

**Important**: The existing code already uses `PLAN_LIMITS` template literals (e.g., `${PLAN_LIMITS.free.maxExecutionsPerDay} executions/day`). Never replace these with hardcoded strings. Current actual limits: `maxRules: 5`, `maxExecutionsPerDay: 100`, `integrations: 2`. The only change here is replacing "rules" with "active rules" for clarity. The concrete examples in the card description already demonstrate what rules can do, so the highlights stay minimal and factual.

#### 2. Restructure Pricing Page Layout
**File**: `apps/web/src/app/(marketing)/pricing/page.tsx`
**Changes**: Major structural refactor of the plan cards section

**2a. Update Hero Copy (lines 61-74)**

Current:
```
"Simple pricing. Scale as you grow."
"Start free. Every plan includes the visual rule builder, YAML editor, and all five integrations."
```

New:
```
"Start free. Scale when your team needs governance."
"Every plan includes all integrations, the visual rule builder, and full enforcement capabilities. Paid plans unlock higher limits and team features."
```

**2b. Add Platform Status Indicator (new, after hero subheading)**

Add a capability indicator between the subheading and the billing toggle. This uses a real statement about platform capabilities rather than a fabricated metric (which would violate brand anti-pattern: "Fabricated social proof or metrics"):

```tsx
<div className="flex items-center justify-center gap-2 mb-8">
  <div className="h-2 w-2 rounded-full bg-accent" />
  <span className="text-sm text-content-secondary font-mono">
    Works with GitHub, Vercel, and Slack
  </span>
</div>
```

This element gets its own `ScrollFadeIn` wrapper with `delay={0.05}` (between the hero heading's `ScrollFadeIn` and the billing toggle's `ScrollFadeIn delay={0.1}`), creating proper animation sequencing.

Note: The dot is static (no `animate-pulse`) because there is no live data backing it. A pulse animation would imply real-time activity, which is misleading for pre-signup visitors who have no account. A dynamic counter with a pulse dot can replace this when the analytics API endpoint exists (tracked in out-of-scope).

**2c. Free Tier Hero Card (new section, replaces free plan from the grid)**

Extract the free plan from the `PLANS.map()` loop and render it as a standalone full-width card above the paid grid:

```tsx
{/* Free Tier Hero Card */}
<ScrollFadeIn>
  <div className="relative rounded-2xl border border-accent/40 bg-gradient-to-br from-accent/[0.04] to-transparent ring-1 ring-accent/20 shadow-[0_0_80px_-12px_rgb(var(--emerald-3)/0.12)] p-5 sm:p-6 md:p-8 lg:p-10 mb-6">
    <div className="grid grid-cols-1 md:grid-cols-[1fr_auto] gap-6 md:gap-8 items-center">
      {/* Left: Copy + CTA */}
      <div>
        <div className="flex items-baseline gap-2 mb-3">
          <span className="text-5xl font-bold text-content-primary tracking-tight font-mono">$0</span>
          <span className="text-sm text-content-tertiary">forever</span>
        </div>
        <h3 className="text-xl font-semibold text-content-primary mb-2">Free</h3>
        <p className="text-sm text-content-secondary mb-2 max-w-md">
          {freePlan.description}
        </p>
        <p className="text-xs text-content-tertiary mb-4 max-w-md">
          Create rules like &ldquo;block deploys on Fridays&rdquo; or &ldquo;alert when Vercel bill tops $50&rdquo; in minutes.
        </p>
        <div className="flex flex-col gap-2">
          <Link href="/waitlist">
            <Button variant="primary" size="lg" className="text-base px-8 h-12 shadow-xl shadow-accent/15">
              Get started free
            </Button>
          </Link>
          <p className="text-xs text-content-secondary">No credit card required</p>
        </div>
      </div>
      
      {/* Right: Feature highlights grid (semantic list for accessibility) */}
      <ul className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-3" role="list">
        {freePlan.highlights.map((feature) => (
          <li key={feature} className="flex items-center gap-2 text-sm text-content-secondary">
            <Check className="h-3.5 w-3.5 text-accent shrink-0" aria-hidden="true" />
            <span>{feature}</span>
          </li>
        ))}
      </ul>
    </div>
  </div>
</ScrollFadeIn>
```

**Mobile responsive notes:**
- Padding scales: `p-5` (375px) → `sm:p-6` → `md:p-8` → `lg:p-10`
- Feature grid: `grid-cols-1` on mobile (375px), `sm:grid-cols-2` on 640px+
- On 375px, the card stacks: price/heading/description/CTA first, then feature list below
- Card won't exceed viewport height on mobile due to single-column stacking
- Uses semantic `<ul>` with `role="list"` and `aria-hidden="true"` on decorative check icons for screen reader compatibility

**2d. Paid Plans Grid (modify existing grid)**

Change from 4-column to 3-column grid, filtering out the free plan:
```tsx
{/* Paid Plans */}
<div className="grid grid-cols-1 md:grid-cols-3 gap-4 items-start">
  {PLANS.filter(plan => plan.id !== 'free').map((plan, i) => (
    <ScrollFadeIn key={plan.id} delay={i * 0.06}>
      {/* existing card structure, with modifications below */}
    </ScrollFadeIn>
  ))}
</div>
```

**2e. Adjust Pro card styling (remove elevation, keep hierarchy)**

Remove from Pro card styling:
- `lg:-mt-3 lg:pb-9` (the vertical lift)

Keep and strengthen:
- `border-accent/40` border
- `ring-1 ring-accent/20`
- Gradient background: `from-accent/[0.06] to-transparent`
- Glow shadow: increase from `shadow-[0_0_60px_-12px_...]` to `shadow-[0_0_80px_-12px_rgb(var(--emerald-3)/0.15)]` to compensate for lost elevation
- "Most Popular" badge: change from `absolute -top-3 left-1/2 -translate-x-1/2` to inline placement inside the card header (above the price), using `inline-flex items-center px-3 py-1 rounded-full text-xs font-medium bg-accent/10 text-accent border border-accent/20 mb-3`. This avoids the clipping issue that occurs when `-mt-3` is removed but the badge still uses `absolute -top-3`.

This ensures Pro retains 5 visual differentiators (border, ring, gradient, glow, badge) while removing only the vertical lift that conflicts with the new 3-column layout.

**2f. Update Trust Stats Copy (lines 230-242)**

Change middle stat label from "Uptime SLA" to "Uptime guarantee" (preserves the `{ value: '99.9%', label: '...' }` structure without forcing "enforcement" into a context where it reads awkwardly).

**2g. Feature Comparison Matrix**

Keep the 4-column structure (`grid-cols-[1.5fr_repeat(4,1fr)]`) unchanged. All 4 plans still appear in the comparison table for full transparency.

Add a subtle visual thread to the Free column to maintain the "Free is the recommended entry" hierarchy throughout the page:

1. **Move column highlight from Pro to Free**: Change the existing `idx === 1 && 'bg-accent/[0.02]'` condition (line 290) to `idx === 0 && 'bg-accent/[0.02]'`. This shifts the accent background from the Pro column to the Free column in data rows.

2. **Add "Start here" micro-label to Free column header**: Apply to the Free column header cell using this explicit layout:
```tsx
<div className="p-4 text-center flex flex-col items-center gap-0.5">
  {p.id === 'free' && (
    <span className="text-xs text-accent font-medium uppercase tracking-wide">Start here</span>
  )}
  <span className="text-sm font-semibold text-content-primary">{p.name}</span>
</div>
```
Note: Uses `text-xs` (12px) instead of `text-[10px]` to meet WCAG minimum legibility threshold. Other column header cells maintain vertical alignment via consistent padding.

**2h. Keep FAQ and Enterprise CTA unchanged**

No changes needed to FAQ accordion or enterprise banner.

### Animation Specifications:

**Choreography order (scroll-triggered, sequential as user scrolls):**
1. Hero heading + subheading: existing `ScrollFadeIn` (delay 0)
2. Platform status indicator: `ScrollFadeIn delay={0.05}`
3. Billing toggle: existing `ScrollFadeIn delay={0.1}`
4. Free tier hero card: `ScrollFadeIn` (triggers on its own viewport entry, delay 0)
5. Paid plan grid: `ScrollFadeIn delay={0.15}` (slight offset so free settles first)
6. Individual paid cards: stagger with `delay={i * 0.06}` within their container

Since the free hero card and paid grid are vertically separated, scroll position provides natural sequencing. The explicit delays ensure that if both are visible simultaneously (large viewports), the free card animates first.

**Free tier hero card:**
- `ScrollFadeIn` wrapper (consistent with rest of page)
- The emerald glow is CSS-only (`shadow-[0_0_80px...]`), no JS animation needed
- The `$0` renders as static text (no counter animation). Animating from $19 to $0 would confuse users who haven't seen the Pro price yet, since the free card appears above paid plans.

**Paid plan cards:**
- Keep existing `ScrollFadeIn` with stagger delay
- Pro retains accent border/ring/glow treatment (see 2e above)

**Platform status indicator:**
- Static accent-colored dot (no animation — no live data to imply)
- No GSAP needed for this element

### Tests (write alongside implementation):

#### Visual/Manual Verification:
- Free tier card renders full-width above paid plans
- Paid plans render in 3-column grid (not 4)
- Feature comparison matrix still shows all 4 plans correctly, Free column has subtle accent background
- "No credit card required" appears as subtle `text-xs text-content-secondary` below CTA button (not a badge row)
- Platform status indicator renders with static accent dot and "Works with GitHub, Vercel, and Slack" text
- Billing toggle still works (annual/monthly prices update on paid cards only)
- Pro card retains "Most Popular" badge (inline, not absolute-positioned) without vertical lift
- Pro card glow is visually distinct from other paid cards
- Mobile (375px): free card stacks single-column, feature grid goes 1-col, padding scales down
- Mobile (375px): first paid card is partially visible below free card (not pushed entirely off-screen)
- CTA buttons link to correct destinations (free→/waitlist, business→mailto, others→upgrade)
- Free tier highlights show correct dynamic values from PLAN_LIMITS (100 executions/day, 2 integrations, 5 rules)
- Free tier description includes concrete rule examples

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/web build` succeeds
- [ ] `pnpm --filter @tinyops/web lint` passes
- [ ] No TypeScript errors from structural changes
- [ ] Free tier highlights use `PLAN_LIMITS` template literals (not hardcoded numbers)

#### Manual Verification:
- [ ] Free tier card is visually prominent (full-width, emerald glow)
- [ ] Paid plans in 3-column grid below, Pro retains "Most Popular" (inline badge)
- [ ] Responsive: 375px (single-col, compact padding), 768px (free 1-col, paid 3-col), 1440px (free 2-col internal, paid 3-col)
- [ ] Billing toggle updates only paid plan prices (free always shows $0)
- [ ] All CTA buttons function correctly
- [ ] Feature comparison matrix scrollable on mobile, all 4 columns present, Free column subtly highlighted
- [ ] "No credit card required" is subtle text, not a badge/row
- [ ] Platform status indicator renders with static accent dot and "Works with GitHub, Vercel, and Slack"
- [ ] Animation choreography: free card settles before paid cards appear on large viewports

---

## Phase 3: Metadata and SEO

### Overview
Update page metadata to reflect new positioning.

### Implementation:

#### 1. Homepage Metadata
**File**: `apps/web/src/app/(marketing)/page.tsx`
**Changes**: Update title and description (lines 18-21)

Current:
```typescript
title: 'TinyOps — DevOps governance for engineering teams'
description: 'Deployment rules, cost guards, approval workflows, and policies for GitHub-connected repos.'
```

New:
```typescript
title: 'TinyOps — Enforcement + intelligence layer for your dev stack'
description: 'Policies as code. AI-powered rule suggestions. TinyOps enforces standards, catches cost spikes, and blocks risky deploys before they hit production.'
```

#### 2. Root Layout Metadata
**File**: `apps/web/src/app/layout.tsx`
**Changes**: Update all 3 instances of "Automated guardrails for your dev stack" in root metadata (lines 13, 17, 24)

Replace all instances with:
```typescript
'TinyOps — Enforcement + intelligence layer for your dev stack'
```

#### 3. Waitlist Page Metadata
**File**: `apps/web/src/app/(marketing)/waitlist/page.tsx`
**Changes**: Update all 3 instances of "Automated guardrails for your dev stack" in waitlist metadata (lines 9, 14, 23)

Replace all instances with:
```typescript
'Enforcement + intelligence layer for your dev stack. Join the waitlist for early access.'
```

#### 4. Pricing Page Metadata
**File**: `apps/web/src/app/(marketing)/pricing/page.tsx`
**Note**: This file is a `'use client'` component and CANNOT export metadata (only server components can). Pricing page metadata must be defined in a separate `metadata.ts` or in a parent layout. If no pricing metadata exists in a parent layout, create a new file:

**File**: `apps/web/src/app/(marketing)/pricing/metadata.ts` (or add to parent layout if one exists)
```typescript
import { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Pricing — TinyOps',
  description: 'Start free with the full enforcement layer. Upgrade when your team needs governance, approval workflows, and higher execution limits.',
};
```

If the marketing layout already handles pricing metadata, update there instead.

#### 5. Docs Overview
**File**: `apps/docs/src/content/index.mdx`
**Changes**: Update line 10 from "Build automated guardrails for your dev stack with TinyOps." to:

```
Build enforcement rules for your dev stack with TinyOps. Policies as code, AI-powered suggestions, and always-on protection for your repos, deploys, and costs.
```

This satisfies issue #20 acceptance criterion: "Docs overview updated to match new positioning."

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/web build` succeeds
- [ ] `pnpm --filter @tinyops/docs build` succeeds (if docs build exists)
- [ ] No TypeScript errors
- [ ] Grep for "Automated guardrails" across entire `apps/web/` returns zero results
- [ ] Grep for "workflow engine" across entire `apps/web/` returns zero results

#### Manual Verification:
- [ ] Browser tab shows updated title on homepage
- [ ] Browser tab shows updated title on pricing page
- [ ] View page source confirms all meta descriptions updated
- [ ] Waitlist page metadata reflects new positioning
- [ ] Docs overview page shows updated positioning copy

---

## Testing Strategy

Tests are integrated into each phase above. Since this is a pure copy + layout change with no logic changes:

- **No unit tests needed** (no new functions, no logic changes)
- **No integration tests needed** (no API changes)
- **Build verification** is the primary automated check (TypeScript compilation catches broken imports/props)
- **Visual verification** is the primary quality gate (run dev server, check each section)

### Accessibility Checks:
- All existing semantic HTML structure preserved (h1, h2, h3 hierarchy)
- No new interactive elements without keyboard support
- Color contrast maintained (emerald accent on dark meets AA 4.5:1+)
- `prefers-reduced-motion` respected: existing animation infrastructure handles all scroll-triggered reveals; platform status dot is static (no animation needed)
- Free tier feature highlights use semantic `<ul>` with `role="list"` and `aria-hidden="true"` on decorative check icons
- All Check icons are decorative (adjacent text provides the content)

---

## Quality Rules Compliance

| Rule | Relevant? | How Satisfied |
|------|-----------|---------------|
| QR-001: No sequential loop updates | No | No DB queries in this work |
| QR-002: All queries must have limits | No | No DB queries |
| QR-003: No raw parseInt | No | No number parsing |
| QR-004: JSONB typed access | No | No JSONB access |
| QR-005: Rate limiting fail closed | No | No rate limiting |
| QR-006-015 | No | Pure frontend copy/layout changes |

This work is entirely frontend copy and CSS changes with zero backend surface area.

## ESLint Rules Compliance

| ESLint Rule | Relevant? | Notes |
|-------------|-----------|-------|
| tinyops/no-parseint-without-validation | No | No parseInt usage |
| tinyops/no-unbounded-query | No | No DB queries |
| tinyops/no-await-in-loop | No | No async loops |
| tinyops/no-new-map-without-bounded | No | No Map usage |
| no-restricted-syntax (process.env) | No | No env access |
| no-restricted-syntax (empty catch) | No | No catch handlers |

---

## Changelog

**Include entry:** Yes
**Reason:** User-facing positioning reframe and pricing page redesign are visible to all visitors
**Category:** improvement
**Draft title:** "Positioning reframe: enforcement + intelligence layer"
**Draft summary:** "Reframed marketing positioning from 'automated guardrails' to 'enforcement + intelligence layer' and restructured pricing page to lead with the free tier."

---

## Out of Scope (Create Issues If Needed)

- A/B testing hero copy variants
- Dynamic enforcement counter with real analytics data (needs analytics API endpoint; current implementation uses capability statement instead)
- Mobile-optimized feature comparison (current horizontal scroll works, improvement can be separate)
- Social proof / testimonials on pricing page
- Free tier upgrade path UX (what happens when limits are hit)
- Kinetic typography for scroll-features heading (nice-to-have animation enhancement)
- Moving billing toggle below free hero card (both positions have trade-offs; current conventional position is acceptable)

---

## References

- Issue: #20
- AI features: PR #495 (merged, issue #22 closed)
- Business Review: 8.5/10 INVEST, high-ROI low-risk
- Consumer Review: Conditional YES, resolved blockers (AI shipped, waitlist intentional)
- UX Review: Inverted pyramid layout, Linear/Vercel/Railway inspiration
- Brand guidelines: No em-dashes, no trust badge rows, no left-border accents, premium design language
