## AI Context Summary

- **Purpose**: Redesign privacy policy and terms of service pages with premium UX, accurate content reflecting actual data collection, and full GDPR/CCPA compliance
- **Use When**: Implementing the legal pages redesign on branch `feature/issue-38-privacy-policy-pages`
- **Key Components**: LegalLayout, LegalSidebar, LegalSection, LegalHeading, ReadingProgress, SummaryCard, BackToTop, LegalNav
- **Critical Dependencies**: Existing design tokens (tailwind.config.ts, globals.css), GSAP animation system (gsap-animations.tsx), Lucide icons, Geist fonts
- **Common Patterns**: GSAPReveal for scroll animations, CVA for component variants, IntersectionObserver for scroll-spy, existing marketing page layout patterns
- **Related Files**: `.context/ux-review-privacy-policy.md`, `.context/consumer-review-privacy-policy.md`, `apps/web/src/app/(marketing)/privacy/page.tsx`, `apps/web/src/app/(marketing)/terms/page.tsx`

# Privacy Policy & Terms of Service Pages — Implementation Plan

**Issue:** #38 (Brand identity and full UI/UX redesign)
**Branch:** `feature/issue-38-privacy-policy-pages`
**Date:** 2026-05-01

## Skills To Be Used

- **manage-tests**: Use in Phase 6 for component unit tests and accessibility tests

## Overview

Complete redesign of the Privacy Policy and Terms of Service pages, transforming them from minimal single-column text into premium, navigable legal documents with accurate content reflecting TinyOps's actual data collection practices. This plan addresses every finding from both the UX Strategist review and the Consumer Advocate review — nothing is deferred.

## Current State Analysis

### Existing Pages
- **Privacy Policy** (`apps/web/src/app/(marketing)/privacy/page.tsx`, 90 lines): Single-column centered text, `max-w-2xl`, no navigation, no TOC, no animations, no navbar/footer. 7 sections covering basics.
- **Terms of Service** (`apps/web/src/app/(marketing)/terms/page.tsx`, 96 lines): Same minimal layout. 8 numbered sections covering basics.

### Key Discoveries
- **No marketing layout.tsx** — each marketing page embeds its own nav/footer inline (`(marketing)/page.tsx:449-472` for nav, `359-399` for footer)
- **GSAP animation system** already exists at `components/motion/gsap-animations.tsx` with `GSAPReveal`, `GSAPStagger`, `GSAPCounter`, `GSAPGradientReveal`, `GSAPLineDraw` — all with `prefers-reduced-motion` support
- **Design tokens** fully defined in `tailwind.config.ts` (lines 12-136) and `globals.css` (lines 18-151) — semantic colors, typography scales, spacing, shadows, border radius all available
- **No scroll-spy, TOC, or reading progress components** exist yet
- **Privacy policy is factually incomplete** — does not disclose: PR metadata/author names stored in `findings` table (`packages/db/src/schema/findings.ts:20-23`), webhook source IPs (`webhook-deliveries.ts:24`), Vercel billing data read by provider (`vercel.provider.ts:36-42`), write actions (PR comments, commit statuses, Vercel redeploy/rollback), data retention periods (30d free/90d paid), email open/click tracking via Resend, Stripe as payment processor
- **"Read-only" claim is incorrect** — GitHub provider at `github.provider.ts:254-300` has write actions: `pr_comment`, `create_issue`, `add_label`, `set_commit_status`. Vercel provider at `vercel.provider.ts:73-100` has `redeploy` and `rollback`.
- **No GDPR/CCPA rights sections**, no governing law clause, no IP/termination clauses, no DPA mention

### Design System Tokens Available
```
Backgrounds:  bg-bg-base, bg-bg-surface, bg-bg-raised, bg-bg-elevated
Borders:      border-line-subtle, border-line-DEFAULT, border-line-strong
Text:         text-text-primary, text-text-secondary, text-text-tertiary
Accent:       text-accent, bg-accent-subtle, accent-hover, accent-muted
Shadows:      shadow-card, shadow-sm, shadow-md, shadow-glow-accent
Radius:       rounded (6px), rounded-sm (4px), rounded-md (8px), rounded-lg (12px)
Typography:   text-heading, text-title, text-subheading, text-body, text-body-sm, text-caption
Spacing:      --space-page-x, --space-section (48px), --space-card-padding (24px)
Easing:       --ease-out, --ease-in-out, --ease-enter, --ease-spring-bounce
Duration:     --duration-micro (150ms), --duration-card (200ms), --duration-page (250ms)
```

## What We're NOT Doing

- **Not creating a dedicated Security/Trust page** — that's a separate feature. We'll add the content to the privacy policy and link to it.
- **Not implementing self-service data deletion/export** — those are separate engineering features. We'll document the current process (email) honestly.
- **Not building a cookie consent banner** — TinyOps uses only a single session cookie (no tracking), so a banner is not legally required. The policy discloses the cookie.
- **Not extracting the marketing nav/footer into shared components** — that's a broader refactor. We'll embed them consistently in the legal pages matching the existing pattern.
- **Not adding integration connection-time permission disclosures** — the consumer review identified that users connecting integrations see no privacy/permission summary at connection time. This is a product flow change (in-app UX at `/integrations`), not a policy page change. Should be tracked as a separate issue.

---

## Implementation Approach

**7 phases**, each self-contained and testable:

1. **Shared Legal Components** — Build the reusable component library (layout, sidebar, TOC, progress bar, etc.)
2. **Privacy Policy Content** — Complete rewrite with accurate data disclosures, GDPR/CCPA rights, all missing sections
3. **Terms of Service Content** — Complete rewrite with governing law, IP, termination, all missing clauses
4. **Navigation & Footer Integration** — Add marketing nav and footer to both pages, cross-document navigation
5. **Animations & Interactivity** — GSAP section reveals, scroll-spy, reading progress, hover-reveal anchors
6. **Mobile & Responsive** — Floating TOC, back-to-top FAB, collapsible sections, responsive breakpoints
7. **Accessibility, SEO & Polish** — WCAG 2.1 AA audit, structured data, metadata, print styles, final QA

---

## Phase 1: Shared Legal Components

### Overview
Build the reusable component library that both pages will share. These components handle layout, navigation, and interactive elements.

### Architectural Decision: Server/Client Component Boundary

The page files (`privacy/page.tsx`, `terms/page.tsx`) MUST remain Server Components to export `metadata` (Next.js App Router requirement). Interactive features (scroll-spy, reading progress, GSAP animations) require Client Components using React hooks.

**Solution:** The page files are Server Components that export `metadata` and render `<LegalPageClient>`, a `'use client'` component that owns all interactive state. Structure:

```tsx
// privacy/page.tsx (Server Component)
export const metadata: Metadata = { ... };
export default function PrivacyPage() {
  return <PrivacyContent />;  // Client Component
}

// privacy/privacy-content.tsx ('use client')
'use client';
export function PrivacyContent() {
  const activeSection = useScrollSpy(sectionIds);
  return <LegalLayout activeSection={activeSection}>...</LegalLayout>;
}
```

This pattern keeps metadata server-rendered for SEO while enabling client-side interactivity.

### Implementation

#### 1.1 LegalLayout Component
**File:** `apps/web/src/components/legal/legal-layout.tsx` (`'use client'`)
**Purpose:** Two-column layout wrapper with sidebar TOC and main content area.

```tsx
// Props:
interface LegalLayoutProps {
  title: string;
  lastUpdated: string;
  effectiveDate: string;
  sections: { id: string; title: string }[];
  summaryItems: string[];
  crossLink: { href: string; label: string };
  children: React.ReactNode;
}

// Layout structure:
// - Desktop (lg+): 240px sticky sidebar + max-w-[680px] main content
// - Tablet (md-lg): Floating TOC button (bottom-right) + full-width content
// - Mobile (<md): Inline collapsible TOC + full-width content
// - Reading progress bar at top (all breakpoints)
// - Manages scroll-spy state via IntersectionObserver
// - Passes activeSection to sidebar via context or prop
```

Key implementation details:
- Uses CSS Grid: `grid-cols-1 lg:grid-cols-[240px_1fr]`
- Sidebar sticky: `lg:sticky lg:top-28 lg:self-start lg:max-h-[calc(100vh-7rem)] lg:overflow-y-auto scrollbar-hide`
- Sidebar overflow indicator: apply `mask-fade-y` (already in globals.css) at the bottom when TOC overflows to indicate more content below
- Main content: `max-w-[680px]` for optimal legal text line length (65-75 chars)
- Background: `bg-bg-base`
- Page padding: `pt-28 pb-24 px-[var(--space-page-x)]`
- **Semantic class names for print targeting**: All components include a semantic `className` alongside Tailwind utilities. Layout uses `className="legal-layout"`, sidebar uses `className="legal-sidebar"`, main content area uses `className="legal-content"`. These enable the print stylesheet selectors.
- **Effective date display**: Beneath the page title, render both dates: `Last updated: {lastUpdated} · Effective: {effectiveDate}` in `text-caption text-text-tertiary` with a `Calendar` icon (Lucide, 14px) prefix

#### 1.2 LegalSidebar Component
**File:** `apps/web/src/components/legal/legal-sidebar.tsx`
**Purpose:** Sticky sidebar with quick summary, TOC with scroll-spy, and cross-document links.

```tsx
interface LegalSidebarProps {
  sections: { id: string; title: string }[];
  activeSection: string;
  summaryItems: string[];
  crossLink: { href: string; label: string };
}
```

Key implementation details:
- Quick summary card at top: `bg-bg-surface rounded-md p-4 shadow-card` with `Shield` icon (Lucide) in accent color
- TOC section: numbered list with section anchors
- Active item indicator: 4px x 4px rounded-full dot in accent color, positioned 8px to the left of the active item text (NOT border-l — per brand rules). Dot smoothly translates to the active item position with `transition-transform duration-[var(--duration-card)]`.
- TOC item opacity transitions: inactive `opacity-50`, hover `opacity-70`, active `opacity-100` with `text-accent font-medium`. This provides smoother visual hierarchy than binary color switching.
- Transition: `transition-all duration-[var(--duration-micro)]`
- Cross-link card at bottom: subtle card linking to the other legal page
- **Subsection handling**: For sections with many subsections (e.g., Privacy Section 1 "What We Collect" has 15 sub-items), show a collapsible sub-list in the TOC when that section is active. Sub-items render indented at `pl-3` with `text-caption`. Collapsed by default; expands when the parent section becomes active via scroll-spy.
- Hidden below `lg` breakpoint

#### 1.2a Extend GSAPReveal Props (prerequisite)
**File:** `apps/web/src/components/motion/gsap-animations.tsx`
**Purpose:** The existing `GSAPReveal` hardcodes `duration: 0.8`, `ease: 'power3.out'`, and ScrollTrigger `start: 'top 85%'` internally. Legal pages need subtler animation (shorter duration, less y-offset). Extend `GSAPRevealProps` with optional overrides that default to current values for backwards compatibility.

**Changes to `GSAPRevealProps` interface (line 15-21):**
Add optional props: `duration?: number` (default `0.8`), `ease?: string` (default `'power3.out'`), `scrollStart?: string` (default `'top 85%'`). Wire these into the `gsap.fromTo` call and `ScrollTrigger` config. All existing usages (marketing pages) continue to use hardcoded defaults via the default values.

#### 1.3 LegalSection Component
**File:** `apps/web/src/components/legal/legal-section.tsx`
**Purpose:** Wrapper for each legal section with ID anchor, scroll-margin, GSAP reveal, and active-section highlighting.

```tsx
interface LegalSectionProps {
  id: string;
  number?: string;  // e.g., "1", "2.1"
  title: string;
  isActive?: boolean;  // from scroll-spy, drives smart section highlighting
  children: React.ReactNode;
}
```

Key implementation details:
- Sets `id={id}` and `scroll-margin-top: 7rem` for anchor navigation offset
- Wraps content in `GSAPReveal` with extended props: `from={{ opacity: 0, y: 24 }}`, `duration={0.6}`, `scrollStart="top 85%"`. Uses `once: true` on ScrollTrigger so triggers self-destruct after firing (reduces active listener count).
- **Smart section highlighting**: When `isActive` is true, applies `shadow-[inset_3px_0_0_0_rgb(var(--accent-base)/0.08)]` with `transition-shadow duration-[var(--duration-card)]`. This provides a subtle spatial anchor for the reader beyond the sidebar indicator.
- Section heading rendered via `LegalHeading`
- Section spacing: `space-y-4` internal, sections separated by `py-8 border-b border-line-subtle last:border-b-0`
- Includes semantic `className="legal-section"` for print style targeting

#### 1.4 LegalHeading Component
**File:** `apps/web/src/components/legal/legal-heading.tsx`
**Purpose:** Section heading with hover-reveal anchor link.

```tsx
interface LegalHeadingProps {
  id: string;
  number?: string;
  level: 2 | 3;
  children: React.ReactNode;
}
```

Key implementation details:
- Renders H2 or H3 with `group` class for hover state
- Section number rendered in `font-mono text-caption text-accent/60` before the title
- Anchor link icon (Lucide `Link2`) appears on hover: `opacity-0 group-hover:opacity-50 transition-opacity duration-[var(--duration-micro)]`
- Click handler: copies `tinyops.cc/{page}#{id}` to clipboard. Uses inline visual feedback (swap `Link2` icon to `Check` icon for 2s) matching the existing `CopyButton` pattern at `components/ui/copy-button.tsx`. No toast library needed — Sonner `Toaster` is only in dashboard layout and adding it to marketing routes is unnecessary for a single icon swap.
- `aria-label="Copy link to {section title}"` on the anchor button for screen reader accessibility
- H2: `text-title font-semibold text-text-primary`
- H3: `text-subheading font-medium text-text-primary`

#### 1.5 ReadingProgress Component
**File:** `apps/web/src/components/legal/reading-progress.tsx`
**Purpose:** 2px gradient progress bar fixed at top of viewport.

```tsx
// No props — reads scroll position internally
```

Key implementation details:
- Fixed positioning: `fixed top-0 left-0 right-0 z-[51] h-[2px]` (must be above navbar which is `z-50`, but below dropdowns/dialogs at `z-[var(--z-dropdown)]` = 50+)
- Background gradient: `from-accent/0 via-accent to-accent/60`
- Width driven by `(scrollY / (documentHeight - viewportHeight)) * 100`
- Uses `requestAnimationFrame`-throttled scroll listener
- **Completion pulse**: When width reaches 100%, trigger a single `animate-pulse-subtle` animation (already in tailwind.config.ts) with `animation-iteration-count: 1`, then static
- Respects `prefers-reduced-motion`: renders statically at 0% if reduced motion preferred; no pulse animation
- Includes semantic `className="reading-progress"` for print style targeting
- ARIA: `role="progressbar" aria-valuenow={percentage} aria-valuemin={0} aria-valuemax={100} aria-label="Reading progress"`

#### 1.6 SummaryCard Component
**File:** `apps/web/src/components/legal/summary-card.tsx`
**Purpose:** Quick-summary "at a glance" card at the top of legal content.

```tsx
interface SummaryCardProps {
  icon: LucideIcon;
  title: string;
  items: string[];
  disclaimer: string;
}
```

Key implementation details:
- Container: `bg-bg-surface rounded-lg p-6 shadow-card`
- Top accent: `bg-gradient-to-r from-accent/20 via-accent/40 to-accent/20 h-[1px]` rendered as first child
- Icon: passed as prop (e.g., `Shield` for privacy, `FileText` for terms), rendered in accent color `text-accent w-5 h-5`
- Items rendered as `ul` with `list-disc` and `text-body-sm text-text-secondary`
- Disclaimer: `text-caption text-text-tertiary italic mt-4`

#### 1.7 BackToTop Component
**File:** `apps/web/src/components/legal/back-to-top.tsx`
**Purpose:** Floating action button for mobile, appears after scrolling 300px.

```tsx
// No props — manages own visibility state
```

Key implementation details:
- Position: `fixed bottom-6 right-6 z-[var(--z-sticky)]`
- Style: `bg-bg-raised/90 backdrop-blur-sm shadow-card rounded-full p-3`
- Icon: `ChevronUp` from Lucide, `w-5 h-5 text-text-secondary`
- Visibility: fades in/out with `transition-opacity duration-[var(--duration-card)]`
- Click: `window.scrollTo({ top: 0, behavior: 'smooth' })`
- Only renders on `lg:hidden` (desktop has sidebar TOC)
- Respects `prefers-reduced-motion` for scroll behavior

#### 1.7a Inline Link Styling for Legal Content
**Scope:** Applied within all `LegalSection` components via a parent class.

All `<a>` tags within legal content sections use: `text-accent underline decoration-accent/40 hover:decoration-accent underline-offset-2 transition-colors duration-[var(--duration-micro)]`. Email links (`mailto:`) should not append the URL in print styles (redundant). Add to print styles: `a[href^="mailto:"]::after { content: none; }`.

#### 1.8 LegalNav Component
**File:** `apps/web/src/components/legal/legal-nav.tsx`
**Purpose:** Mini navigation bar between legal documents, rendered above the footer.

```tsx
// No props — renders static links
```

Key implementation details:
- Centered flex row: `flex items-center justify-center gap-4 py-6 text-body-sm text-text-tertiary`
- Links: Privacy Policy | Terms of Service | hello@tinyops.cc
- Separator: `text-line-subtle` pipe character
- Active page shown without link styling (just text)
- Border top: `border-t border-line-subtle`

#### 1.9 useScrollSpy Hook
**File:** `apps/web/src/hooks/use-scroll-spy.ts`
**Purpose:** Custom hook that tracks which section is currently visible.

```tsx
function useScrollSpy(sectionIds: string[], options?: { threshold?: number; rootMargin?: string }): string
```

Key implementation details:
- Creates a single `IntersectionObserver` for all section IDs
- Threshold: `0.3` (section active when 30% visible)
- Root margin: `-96px 0px 0px 0px` (accounts for fixed nav height)
- Returns the `id` of the currently active section
- Updates URL hash silently via `history.replaceState` (no scroll jump)
- **Mount guard for deep links**: On initial mount, checks if `window.location.hash` is already set. If so, scrolls to that section and delays enabling hash updates for 500ms (or until first user scroll event), preventing the observer from overwriting the deep-link hash before the browser finishes scrolling.
- Cleans up observer on unmount

#### 1.10 useCopyToClipboard Hook
**File:** `apps/web/src/hooks/use-copy-to-clipboard.ts`
**Purpose:** Clipboard utility extracted from the existing `CopyButton` pattern (`components/ui/copy-button.tsx`).

```tsx
function useCopyToClipboard(): { copy: (text: string) => Promise<void>; copied: boolean }
```

Key implementation details:
- Extracts clipboard logic from existing `CopyButton` component at `components/ui/copy-button.tsx` which already implements `navigator.clipboard.writeText` with a 2-second feedback state
- Adds `try/catch` with fallback to `document.execCommand('copy')` for browsers where `navigator.clipboard` is unavailable (non-HTTPS localhost, user-denied permission)
- Sets `copied` to `true` for 2 seconds, then resets
- Used by `LegalHeading` for section link copying
- After extracting, refactor `CopyButton` to also use this shared hook (keeps DRY)

### Tests (write alongside implementation — TDD)

#### Unit Tests
- `legal-layout.test.tsx`: Renders two-column layout on desktop, single column on mobile. Passes sections to sidebar. Renders children.
- `legal-sidebar.test.tsx`: Renders all TOC items. Highlights active section. Renders summary items. Renders cross-link.
- `legal-section.test.tsx`: Sets correct id attribute. Applies scroll-margin. Renders title and children.
- `legal-heading.test.tsx`: Renders correct heading level (h2/h3). Shows anchor icon on hover. Renders section number.
- `reading-progress.test.tsx`: Renders with width 0% at top. Hidden when reduced motion preferred.
- `back-to-top.test.tsx`: Hidden by default. Appears after scroll threshold. Scrolls to top on click.
- `use-scroll-spy.test.ts`: Returns correct active section ID. Updates on scroll.

### Success Criteria

#### Automated Verification
- [ ] All component files created and TypeScript compiles (`pnpm --filter @tinyops/web build`)
- [ ] Unit tests pass
- [ ] No lint errors

#### Manual Verification
- [ ] Two-column layout renders correctly at 1280px+ viewport
- [ ] Sidebar is sticky and doesn't scroll with content
- [ ] Summary card renders with shield icon and accent gradient top
- [ ] Section headings show link icon on hover

---

## Phase 2: Privacy Policy Content Rewrite

### Overview
Complete rewrite of the privacy policy with accurate data disclosures based on the actual codebase, GDPR/CCPA rights sections, and all content gaps identified in the consumer review.

### Implementation

#### 2.1 Privacy Policy Page
**File:** `apps/web/src/app/(marketing)/privacy/page.tsx`
**Changes:** Full rewrite. Replace entire file content.

**Metadata:**
```tsx
export const metadata: Metadata = {
  title: 'Privacy Policy - TinyOps',
  description: 'How TinyOps collects, stores, and protects your data. AES-256 encryption, no tracking cookies, no data selling.',
  alternates: { canonical: 'https://tinyops.cc/privacy' },
  openGraph: {
    title: 'Privacy Policy - TinyOps',
    description: 'How TinyOps handles your data with transparency and security.',
    type: 'article',
  },
};
```

**Summary Card content:**
- Icon: `Shield`
- Items:
  1. "We collect only what's needed to operate TinyOps"
  2. "All credentials encrypted with AES-256-GCM"
  3. "No tracking cookies, no ads, no data selling"
  4. "Request data access or deletion anytime at hello@tinyops.cc"
- Disclaimer: "This summary is not legally binding. Read the full policy below for complete details."

**Sections (17 total):**

**Section 1: "What We Collect"**
Subsections covering every data category from the codebase audit:

1.1 Account Information
- Email, display name, avatar URL (from `users` table: `packages/db/src/schema/users.ts:5-8`)
- GitHub user ID, email bounce status (`users.ts:9-11`)

1.2 Organization Data
- Organization name, slug, timezone (`organizations.ts:6-7,18`)
- Team member roster and roles (`organizations.ts:27-38`)
- Team invitation emails, invitation tokens, and their status/expiration (`team-invitations.ts:12-20`). Expired invitations are retained for audit purposes.

1.3 Integration Credentials
- API keys and tokens for GitHub, Vercel, Slack, Supabase, Email (`integrations.ts:11-12`)
- Encrypted at rest with AES-256-GCM
- Integration configuration (non-secret settings like default repository selection) stored alongside encrypted credentials (`integrations.ts:13`)
- **Clarify**: credentials are stored to execute rules on your behalf; we never access your repos outside of configured rule execution

1.4 GitHub Data
- Repository metadata: name, owner, private status, default branch (`github.provider.ts:76-85`)
- PR metadata: number, title, author, draft status, additions/deletions, labels, review status, file list (`github.provider.ts:168-226`)
- Workflow run statuses (`github.provider.ts:195-198`)
- **Write actions disclosed**: "When you configure rule actions, TinyOps can: post PR comments, create issues, add labels, and set commit statuses. These write actions only fire when explicitly configured by you in a rule." (`github.provider.ts:254-300`)

1.5 Vercel Data
- Month-to-date spend, projected spend (`vercel.provider.ts:36-42`)
- Deployment status and domain (`vercel.provider.ts:44-52`)
- Bandwidth usage, serverless invocation counts (`vercel.provider.ts:54-62`)
- **Write actions disclosed**: "When configured, TinyOps can trigger redeployments or rollbacks." (`vercel.provider.ts:73-100`)

1.6 Slack Data
- Channel member counts (`slack.provider.ts:35-45`)
- **Write actions disclosed**: "When configured, TinyOps can send messages to channels, send direct messages, and upload files." (`slack.provider.ts:56-82`)

1.7 Supabase Data
- Table row counts, auth user counts (`supabase.provider.ts:25-43`)

1.8 Rule Execution Data
- Trigger data, condition evaluations, action results, errors, duration (`executions.ts:28-35`)
- Rule configurations: YAML source, parsed rule, trigger/condition/action configs (`rules.ts:23-34`)
- Webhook and HMAC secrets associated with rules (encrypted, `rules.ts:35-36`)
- Shadow mode evaluation statistics (`rules.ts:43`)
- Creator and last updater identity (`rules.ts:44-45`)

1.9 PR Health Findings
- Repository name, PR number, PR title, author name, severity, detail, URL (`findings.ts:20-28`)

1.10 Webhook Delivery Data
- HTTP request headers, request body, source IP address, request ID (`webhook-deliveries.ts:21-25`)

1.11 Policy Evaluation Data
- Repository name, PR number, commit SHA, pass/fail status, enforcement level (`policy-evaluations.ts:25-30`)
- Condition evaluation results, violation messages, error messages (`policy-evaluations.ts:31-34`)
- Override decisions: who overrode, reason, expiry (`policy-evaluations.ts:35-36`)

1.12 Approval Workflow Data
- Approval requests: requester identity, action type, rule configuration snapshot, notes, expiration (`approvals.ts:16-24`)
- Approval responses: responder identity, decision, comment, timestamp (`approvals.ts:43-47`)

1.13 Notification Data
- Notification category, title, body, action URL, severity, reason (`notifications.ts:15-22`)
- Read status and timestamp (`notifications.ts:23`)
- Email delivery metadata: sent timestamp, message ID (`notifications.ts:24-25`)

1.14 Audit Event Data
- Actor identity (who performed the action), action type (`audit-events.ts:12-15`)
- Resource affected: type, ID, name (`audit-events.ts:16-18`)
- Additional context metadata (`audit-events.ts:19`)
- Retention: account lifetime. All administrative actions are logged for security purposes.

1.15 Usage Analytics
- Page views and performance metrics via Vercel Speed Insights
- No personally identifiable information collected by analytics

**Section 2: "How We Store Your Data"**
- PostgreSQL on Railway (state region when known, or "US-based infrastructure")
- Redis for job queue processing (BullMQ)
- Tenant isolation: every API request scoped to your organization
- Encryption at rest: AES-256-GCM for credentials
- Encryption in transit: all connections use TLS/HTTPS
- Password hashing: bcrypt with cost factor 12
- Sessions: JWT-based via NextAuth, 24-hour expiration, HTTP-only secure cookie

**Section 3: "Data Retention"**
- Execution logs: 30 days (free plan), 90 days (paid plans)
- Findings, audit events, rules: retained for account lifetime
- Webhook delivery data: retained for account lifetime
- Account data after deletion: removed within 30 days; backups may retain data for up to 90 days
- Email engagement data (opens/clicks from Resend): retained for delivery analytics

**Section 4: "How We Use Your Data"**
- To execute rules you configure
- To display dashboards and analytics within TinyOps
- To send notifications (email, in-app) based on your preferences
- To process payments via Stripe
- To monitor system health and prevent abuse
- We do NOT use your data for advertising, training AI models, or any purpose beyond operating TinyOps

**Section 5: "Third-Party Services (Subprocessors)"**
Table format:

| Service | Purpose | Data Shared |
|---------|---------|-------------|
| Railway | Database hosting | All application data |
| Vercel | Frontend hosting, analytics | Page views, performance metrics |
| Resend | Email delivery | Recipient email addresses, email content |
| Stripe | Payment processing | Billing email, payment method, subscription data |
| GitHub | OAuth authentication | OAuth tokens (as part of auth flow) |
| Redis / BullMQ | Job queue processing | Rule execution payloads (transient) |

"We do not sell your data. We do not share your data with any parties beyond those listed above."

Subprocessor changes: we will notify users via email at least 30 days before adding new subprocessors. Enterprise customers with DPAs may negotiate custom subprocessor notification and objection rights.

**Section 6: "Cookies"**
- Single session cookie (NextAuth), HTTP-only, secure, SameSite=Lax
- Expires when JWT token expires (24 hours)
- No tracking cookies, advertising cookies, or third-party cookie services
- Vercel Speed Insights uses no cookies

**Section 7: "Your Rights"**
GDPR rights (for EU/EEA users):
- Right to access your personal data
- Right to rectification of inaccurate data
- Right to erasure ("right to be forgotten")
- Right to restrict processing
- Right to data portability
- Right to object to processing
- Right to not be subject to automated decision-making (note: TinyOps rules are configured by you; automated actions only fire when you set them up)
- Right to lodge a complaint with your local supervisory authority

CCPA rights (for California residents):
- Right to know what personal information we collect
- Right to delete personal information
- Right to opt-out of sale of personal information (we do not sell personal information)
- Right to non-discrimination for exercising privacy rights
- Authorized agents: you may designate an authorized agent to make requests on your behalf. We require written authorization from the account holder and will verify the agent's identity.
- Verification: to protect your privacy, we verify your identity before processing data access or deletion requests by confirming your email address and account ownership.

**User controls you already have:**
- Notification preferences: per-category email/in-app opt-out, quiet hours with timezone settings (configurable in dashboard Settings)
- Integration management: connect or disconnect any integration at any time
- Rule management: create, edit, disable, or delete any rule

Exercise any right by emailing hello@tinyops.cc. We will respond within 30 days (GDPR) or 45 days (CCPA).

**Section 8: "Legal Basis for Processing (GDPR)"**
- Contract performance: processing necessary to provide TinyOps services
- Legitimate interest: system monitoring, fraud prevention, service improvement
- Consent: marketing communications (where applicable)

**Section 9: "International Data Transfers"**
- TinyOps infrastructure is hosted in the United States
- For EU/EEA users: transfers are conducted under Standard Contractual Clauses (SCCs)
- Contact hello@tinyops.cc for a copy of applicable data transfer mechanisms

**Section 10: "Security Practices"**
- AES-256-GCM encryption for credentials at rest
- TLS encryption for all data in transit
- bcrypt password hashing (cost factor 12)
- Tenant isolation at the database query level
- JWT sessions with 24-hour expiration
- Audit logging of all administrative actions
- Automated email suppression for bounced/complained addresses
- We conduct periodic security assessments of our infrastructure and will pursue third-party penetration testing as the platform matures
- Security breach notification: we will notify affected users within 72 hours of confirming a breach
- Compliance posture: our security practices are aligned with SOC2 trust service criteria; we are working toward formal certification
- Responsible disclosure: security researchers can report vulnerabilities to security@tinyops.cc. We commit to acknowledging reports within 48 hours and providing remediation timelines. We will not pursue legal action against good-faith security research.
- Service status: check our status page for current service availability (link to status page when available, or note "contact hello@tinyops.cc for service status inquiries")

**Section 11: "Data Processing Agreement (DPA)"**
- Enterprise customers requiring a DPA: contact hello@tinyops.cc
- We will work with your legal team to execute appropriate data processing terms
- Enterprise audit rights: enterprise customers may request reasonable audit rights as part of a DPA to verify our compliance with data processing obligations

**Section 12: "What Happens When You Disconnect an Integration"**
- TinyOps immediately stops collecting new data from that integration
- Previously collected execution logs, findings, and webhook deliveries remain in your account until you request deletion or they expire per retention policy
- Integration credentials are permanently deleted upon disconnection

**Section 13: "Children's Privacy"**
- TinyOps is not directed at children under 13
- We do not knowingly collect personal information from children under 13

**Section 14: "Automated Decision-Making"**
- TinyOps rules engine executes automated actions based on rules YOU configure
- You maintain full control: you define triggers, conditions, and actions
- You can disable, modify, or delete any rule at any time
- Approval workflows allow human review before automated actions execute

**Section 15: "Changes to This Policy"**
- Material changes communicated via email at least 30 days before taking effect
- Non-material changes posted with updated "Last updated" date
- A "What Changed" summary displayed at the top of the page when the policy is updated
- Previous versions: we maintain an archive of previous policy versions. View previous versions on our GitHub repository or request them via hello@tinyops.cc.

**Section 16: "Privacy FAQ"**
Frequently asked questions in expandable accordion format:
- "Can TinyOps read my source code?" — No. TinyOps accesses PR metadata (file names, line counts, labels) but does not read or store the contents of your source files.
- "What if I revoke my GitHub token?" — TinyOps immediately loses access. Rules using that integration will fail gracefully. Previously collected metadata remains until you request deletion.
- "Who at TinyOps can see my data?" — Access to production data is restricted to authorized engineers for operational purposes only. All access is logged. We do not review customer data unless required for support or legal compliance.
- "What happens if TinyOps has a security breach?" — We will notify affected users within 72 hours, disclose the scope of the breach, and provide remediation steps.
- "Can I export all my data?" — Yes. Contact hello@tinyops.cc to request a data export. We provide data in JSON format within 30 days.

**Section 17: "Contact"**
- Privacy inquiries: hello@tinyops.cc
- Data Protection: we have not designated a Data Protection Officer as it is not required given our organization size under GDPR Article 37. Privacy inquiries are handled directly by our team.
- Mailing address (if available, or note "contact via email")
- Response time: within 30 days

### Tests (write alongside implementation — TDD)

#### Unit Tests
- Privacy page renders all 16 sections
- Metadata is correct (title, description, canonical URL, OG tags)
- All section IDs are unique and match the TOC
- Summary card renders with correct content
- Cross-link to Terms of Service renders

### Success Criteria

#### Automated Verification
- [ ] Page compiles without TypeScript errors
- [ ] All sections render with correct IDs
- [ ] Unit tests pass

#### Manual Verification
- [ ] Every data type collected by TinyOps is disclosed
- [ ] Write actions for each integration are clearly described
- [ ] GDPR rights are enumerated
- [ ] CCPA rights are enumerated
- [ ] Subprocessor table includes Stripe and Redis
- [ ] Data retention periods match code (30d free, 90d paid)
- [ ] "Read-only" language is corrected throughout
- [ ] Page is readable and well-formatted at 1280px viewport

---

## Phase 3: Terms of Service Content Rewrite

### Overview
Complete rewrite of the Terms of Service with all missing clauses identified in the consumer review: governing law, IP, termination, dispute resolution, refunds, force majeure, and more.

### Implementation

#### 3.1 Terms of Service Page
**File:** `apps/web/src/app/(marketing)/terms/page.tsx`
**Changes:** Full rewrite. Replace entire file content.

**Metadata:**
```tsx
export const metadata: Metadata = {
  title: 'Terms of Service - TinyOps',
  description: 'Terms governing your use of TinyOps, the policy enforcement platform for engineering teams.',
  alternates: { canonical: 'https://tinyops.cc/terms' },
  openGraph: {
    title: 'Terms of Service - TinyOps',
    description: 'Legal terms for using TinyOps.',
    type: 'article',
  },
};
```

**Summary Card content:**
- Icon: `FileText`
- Items:
  1. "TinyOps is currently in beta with evolving features"
  2. "You own your data and rule configurations"
  3. "You're responsible for testing rules before production use"
  4. "You can delete your account and data at any time"
- Disclaimer: "This summary is not legally binding. Read the full terms below for complete details."

**Sections (16 total):**

**Section 1: "Service Description"**
- TinyOps is a policy enforcement platform for engineering teams
- Trigger-condition-action rules across connected services (GitHub, Vercel, Supabase, Slack, Email)
- Rules can monitor, enforce policies, and send notifications
- Rules can take write actions (PR comments, commit statuses, redeployments) ONLY when explicitly configured by the user

**Section 2: "Beta Status and Service Level"**
- TinyOps is currently in beta
- No uptime SLA during beta
- Features may change significantly, be added, or removed
- Data retention policies may change with notice
- Use in production environments is at your own risk
- We will provide reasonable notice before discontinuing the service

**Section 3: "Account Registration and Security"**
- You must provide accurate registration information
- You are responsible for maintaining account credential security
- You must notify us promptly of any unauthorized access
- One account per person; sharing accounts is not permitted
- We may suspend accounts with suspected unauthorized access

**Section 4: "Authentication and Integration Access"**
- GitHub OAuth: TinyOps requests repository access scope
- Token-based integrations: you provide API tokens with scopes you control
- TinyOps accesses your connected services only to execute rules you configure
- Write actions (PR comments, issues, labels, commit statuses, redeployments) only fire when you explicitly configure them in a rule
- You can disconnect any integration at any time

**Section 5: "Acceptable Use"**
- Use only for lawful purposes
- Do not: violate laws, send spam, access other users' data, interfere with service operation, reverse engineer the service, use for competitive analysis, exceed published rate limits, bypass security measures
- Do not configure rules that would violate third-party terms of service (e.g., GitHub's ToS)

**Section 6: "Data Handling and Security"**
- All credentials encrypted at rest (AES-256-GCM)
- Tenant isolation on every API request
- See Privacy Policy for full data practices
- You are responsible for the data you connect to TinyOps

**Section 7: "Intellectual Property"**
- TinyOps platform: owned by TinyOps (software, design, branding, documentation)
- Your data: you retain all rights to your data, rule configurations, and execution results
- Rule configurations: you own them; we claim no rights to your rules
- Feedback: if you provide feedback or suggestions, we may use them without obligation
- No license is granted beyond what's necessary to provide the service

**Section 8: "Payment and Billing"**
- Free tier available with published limits
- Paid plans billed monthly or annually via Stripe
- Prices may change with 30 days notice
- Failed payments: we will retry and notify you; continued failure may result in plan downgrade
- No refunds for partial billing periods unless required by law
- Plan limits: exceeding limits may result in throttling or upgrade prompts, not silent failure

**Section 9: "Limitation of Liability"**
- Service provided "as is" without warranties
- Not liable for damages from use or inability to use the service
- Not liable for actions taken by rules you configure
- Not liable for third-party service outages (GitHub, Vercel, etc.)
- Maximum liability limited to fees paid in the 12 months preceding the claim
- You are responsible for testing rules before deploying to production

**Section 10: "Indemnification"**
- You agree to indemnify TinyOps against claims arising from your use of the service, your rule configurations, or your violation of these terms

**Section 11: "Account Termination"**
- By you: you may delete your account at any time (contact hello@tinyops.cc or use self-service when available); data deleted per Privacy Policy retention schedule
- By TinyOps: we may terminate or suspend your account for: violation of these terms, non-payment, extended inactivity (12+ months), legal requirement, or service discontinuation
- Notice: we will provide reasonable notice before termination except in cases of severe violations or legal requirement
- Effect of termination: access ceases immediately; data deleted per retention schedule; you may request data export before termination takes effect

**Section 12: "Service Modifications"**
- We may modify the service at any time
- Material changes communicated via email or in-app notification at least 30 days in advance
- Continued use after changes constitutes acceptance
- If you disagree with changes, you may terminate your account

**Section 13: "Third-Party Services"**
- TinyOps integrates with third-party services (GitHub, Vercel, Supabase, Slack)
- We are not responsible for third-party service availability, changes, or terms
- Third-party services are subject to their own terms and privacy policies
- If a third-party API changes, affected TinyOps features may be temporarily unavailable

**Section 14: "Dispute Resolution"**
- Governing law: State of Delaware, United States
- Disputes resolved through good-faith negotiation first (30-day period)
- If negotiation fails: binding arbitration under AAA Commercial Arbitration Rules
- Small claims court: either party may bring claims in small claims court
- Class action waiver: disputes resolved individually, not as class actions
- Venue for any court proceedings: federal or state courts in Delaware

**Section 15: "General Provisions"**
- Entire agreement: these Terms plus the Privacy Policy constitute the complete agreement
- Severability: if any provision is unenforceable, the remainder stays in effect
- Waiver: failure to enforce a provision does not waive our right to enforce it later
- Assignment: we may assign our rights; you may not assign without consent
- Force majeure: neither party liable for delays due to events beyond reasonable control
- Notices: via email to your registered address or to hello@tinyops.cc

**Section 16: "Contact"**
- Questions: hello@tinyops.cc
- Response time: within 30 days

### Tests (write alongside implementation — TDD)

#### Unit Tests
- Terms page renders all 16 sections
- Metadata is correct
- All section IDs are unique and match the TOC
- Summary card renders with correct content
- Cross-link to Privacy Policy renders

### Success Criteria

#### Automated Verification
- [ ] Page compiles without TypeScript errors
- [ ] All sections render with correct IDs
- [ ] Unit tests pass

#### Manual Verification
- [ ] Governing law clause present (Delaware)
- [ ] IP clause clearly states user owns their data
- [ ] Termination conditions are enumerated
- [ ] Payment/billing terms cover failed payments and refunds
- [ ] Write actions are accurately described (not "read-only")
- [ ] Force majeure and severability clauses present

---

## Phase 4: Navigation & Footer Integration

### Overview
Add the marketing navbar and footer to both legal pages, plus the cross-document mini navigation bar.

### Implementation

#### 4.1 Add Marketing Navbar to Legal Pages
**Files:** `apps/web/src/app/(marketing)/privacy/page.tsx`, `apps/web/src/app/(marketing)/terms/page.tsx`

Both pages currently render without any navigation. We need to add the marketing navbar consistent with the landing page pattern.

Since the existing pattern embeds nav directly in each page (`(marketing)/page.tsx:449-472`), we'll follow the same approach:
- Copy the navbar pattern from the landing page
- Modify nav links to include: Features (link to landing `/#features`), Pricing (`/pricing`), Docs (`https://docs.tinyops.cc`)
- Include Login/Signup buttons
- Include mobile hamburger menu
- Add scroll-triggered blur/backdrop effect

#### 4.2 Add Marketing Footer to Legal Pages
**Files:** Same as above.

Copy footer pattern from landing page (`(marketing)/page.tsx:359-399`):
- Logo with `size="sm"`
- Two-column footer links (Product: Features, Pricing, Docs; Company: Terms, Privacy)
- Status badge, GitHub link, copyright

#### 4.3 Add LegalNav Between Content and Footer
**Files:** Same as above.

Render the `<LegalNav />` component between the main legal content and the footer. Shows: Privacy Policy | Terms of Service | hello@tinyops.cc

### Tests (write alongside implementation — TDD)

#### Unit Tests
- Both pages render a navigation bar
- Both pages render a footer
- Both pages render the legal mini-nav
- Nav links point to correct destinations

### Success Criteria

#### Automated Verification
- [ ] Pages compile
- [ ] Tests pass

#### Manual Verification
- [ ] Navbar renders at top of both pages with blur effect on scroll
- [ ] Mobile hamburger menu works on both pages
- [ ] Footer renders at bottom of both pages
- [ ] LegalNav shows correct active state (current page not linked)
- [ ] Login/Signup buttons visible in navbar

---

## Phase 5: Animations & Interactivity

### Overview
Add GSAP section reveals, scroll-spy highlighting, reading progress bar, and hover-reveal section anchors.

### Implementation

#### 5.1 Wire Up Scroll Spy
**Files:** `apps/web/src/app/(marketing)/privacy/page.tsx`, `terms/page.tsx`

- Import and use `useScrollSpy` hook with all section IDs
- Pass `activeSection` to `LegalLayout` which passes to `LegalSidebar`
- URL hash updates silently as user scrolls

#### 5.2 Wire Up Reading Progress
**File:** `apps/web/src/components/legal/legal-layout.tsx`

- Render `<ReadingProgress />` as first child, positioned above navbar
- Progress bar spans full viewport width
- Gradient fills from left to right based on scroll position

#### 5.3 GSAP Section Reveals
Already handled by `LegalSection` wrapping content in `GSAPReveal` with extended props (see Phase 1.2a). Verify that:
- Each section fades in as user scrolls to it
- Params: `from={{ opacity: 0, y: 24 }}`, `duration={0.6}`, `scrollStart="top 85%"` (using the new extended GSAPReveal props)
- `once: true` on ScrollTrigger so triggers self-destruct after firing
- Stagger within sections: summary card bullets at `0.08s` each
- `prefers-reduced-motion`: elements render immediately without animation

#### 5.4 Smooth Scroll on TOC Click
**File:** `apps/web/src/components/legal/legal-sidebar.tsx`

- TOC item click: `document.getElementById(id)?.scrollIntoView({ behavior: 'smooth' })`
- Scroll behavior respects `prefers-reduced-motion` (uses `auto` instead of `smooth`)

#### 5.5 Section Anchor Copy
Already handled by `LegalHeading`. Verify:
- Hover reveals `Link2` icon
- Click copies URL to clipboard via `useCopyToClipboard` hook
- Icon swaps to `Check` for 2 seconds (matching existing `CopyButton` pattern), then reverts

#### 5.6 Smooth Page Transition Between Legal Pages
**File:** Handled by Next.js App Router page transitions. No additional work needed — the existing Framer Motion page transition in the root layout applies.

### Tests (write alongside implementation — TDD)

#### Unit Tests
- `useScrollSpy` returns correct section ID based on scroll position
- Reading progress renders at 0% width initially
- Section anchor copy calls clipboard API with correct URL

### Success Criteria

#### Automated Verification
- [ ] Tests pass
- [ ] No TypeScript errors

#### Manual Verification
- [ ] Scrolling through page updates sidebar active indicator smoothly
- [ ] Reading progress bar fills from left to right during scroll
- [ ] Each section fades in as it enters viewport
- [ ] Clicking TOC item scrolls smoothly to section
- [ ] Hovering section heading shows link icon
- [ ] Clicking link icon copies URL and shows check icon for 2s
- [ ] With `prefers-reduced-motion`: all animations disabled, elements render immediately

---

## Phase 6: Mobile & Responsive

### Overview
Add mobile-specific patterns: floating TOC button for tablet, inline collapsible TOC for mobile, back-to-top FAB, and collapsible long sections.

### Implementation

#### 6.1 Mobile Inline TOC
**File:** `apps/web/src/components/legal/legal-layout.tsx`

For viewports below `lg` (< 1024px):
- Render a collapsible TOC section below the page title
- Default state: collapsed (shows "Table of Contents" with chevron)
- Expanded state: shows numbered section list
- Style: `bg-bg-surface rounded-lg p-4` with `ChevronDown` icon that rotates on expand
- Animation: use CSS `grid-template-rows: 0fr / 1fr` transition with `transition-[grid-template-rows] duration-300 ease-in-out` for the collapsible height. This avoids adding Framer Motion `AnimatePresence` for a simple expand/collapse (lighter, no height measurement needed, consistent with CSS-first approach). The existing marketing pages use Framer Motion for nav and GSAP for scroll; this CSS approach avoids mixing another animation system for this micro-interaction.

#### 6.2 Tablet Floating TOC Button
**File:** `apps/web/src/components/legal/legal-layout.tsx`

For viewports `md` to `lg` (768-1023px):
- Floating pill button at bottom-right: "Contents" with `List` icon
- Click opens a slide-up overlay panel with full TOC
- Panel: `fixed bottom-0 left-0 right-0 bg-bg-elevated rounded-t-xl p-6 shadow-lg z-[var(--z-dialog)]`
- Backdrop: `fixed inset-0 bg-bg-overlay/50 z-[var(--z-dialog-backdrop)]`
- Close on backdrop click, Escape key, or selecting a section
- Include a "Back to top" link at the top of the panel so tablet users can scroll-reset without a separate FAB (BackToTop is hidden on md-lg to avoid position conflict)

#### 6.3 Back-to-Top FAB
Already implemented in Phase 1 (`BackToTop` component). Wire it up in `LegalLayout`:
- Render below `md` breakpoint only (below `md`, no floating TOC to conflict with)
- On `md` to `lg` viewports: hide BackToTop since the floating TOC button occupies `bottom-6 right-6`
- Appears after 300px scroll
- Positioned `fixed bottom-6 right-6`

#### 6.4 Responsive Typography & Spacing
**File:** `apps/web/src/components/legal/legal-layout.tsx` and page files

- Page title: `text-title md:text-heading` (1.125rem on mobile, 1.5rem on desktop — legal pages should feel authoritative but not loud; `text-display` at 2.75rem is too large for dense legal content)
- Section spacing: `space-y-6 lg:space-y-8`
- Page padding: `px-4 sm:px-6 lg:px-8`
- Content max-width: `max-w-full lg:max-w-[680px]`
- Summary card on mobile: `-mx-4 sm:-mx-6 rounded-none sm:rounded-none md:rounded-lg md:mx-0` to bleed edge-to-edge below `md` breakpoint, creating visual weight and hierarchy. Above `md`, card sits within normal padding with rounded corners.

#### 6.5 Mobile Section Collapsing
**File:** `apps/web/src/components/legal/legal-section.tsx`

For extra-long sections on mobile (< `md`):
- If section content exceeds 3 paragraphs, collapse after the third
- Show "Read more" link in `text-accent text-body-sm`
- Click expands full content with height animation
- Once expanded, stays expanded (no re-collapse)
- Desktop: always fully expanded

### Tests (write alongside implementation — TDD)

#### Unit Tests
- Mobile TOC renders below `lg` breakpoint
- Back-to-top button hidden above `lg` breakpoint
- Collapsible sections expand on "Read more" click

### Success Criteria

#### Automated Verification
- [ ] Tests pass
- [ ] No TypeScript errors

#### Manual Verification
- [ ] At 375px: inline collapsible TOC works, back-to-top appears, long sections collapse
- [ ] At 768px: floating TOC button appears, slide-up panel works, back-to-top works
- [ ] At 1024px+: sidebar renders, no floating TOC, no back-to-top
- [ ] No horizontal scrolling at any viewport
- [ ] Touch targets are at least 44x44px on mobile
- [ ] Text is readable without zooming at 375px

---

## Phase 7: Accessibility, SEO & Polish

### Overview
Final pass: WCAG 2.1 AA compliance, structured data, print styles, and polish.

### Implementation

#### 7.0 Error Boundary for Legal Client Components
**File:** `apps/web/src/app/(marketing)/privacy/privacy-content.tsx`, `terms/terms-content.tsx`

Wrap each page's `'use client'` content component in a React Error Boundary (reuse `WidgetErrorBoundary` from `components/ui/widget-error-boundary.tsx` or create a `LegalErrorBoundary`). The fallback strategy:
- The legal text content is passed as `children` to `LegalLayout`, which is rendered inside the error boundary. If the error occurs in hooks/effects (scroll-spy, progress bar, clipboard), the boundary catches it and re-renders `children` in a plain `<article>` wrapper with no interactive chrome.
- If the error occurs during content render itself, the fallback shows a simple "Unable to load page. Please refresh." message with a link to `mailto:hello@tinyops.cc`. This is unlikely since content is static JSX, but covered for completeness.
- Legal pages must always be readable. This ensures `IntersectionObserver` or `navigator.clipboard` failures don't white-screen the page.

#### 7.1 Accessibility Audit & Fixes
**Files:** All legal components

Checklist:
- [ ] **Color contrast**: Body text (text-text-secondary on bg-bg-base) verified at 4.5:1+. Headings (text-text-primary on bg-bg-base) verified at 4.5:1+. Accent text (text-accent on bg-bg-base) verified at 4.5:1+.
- [ ] **Focus indicators**: All interactive elements (TOC links, anchor links, back-to-top, nav links) use `shadow-ring` (2px accent ring) on `focus-visible`
- [ ] **Keyboard navigation**: Tab through all interactive elements in logical order. Escape closes mobile TOC overlay. Enter/Space activates buttons and links.
- [ ] **ARIA labels**: `<nav aria-label="Table of Contents">` for sidebar. `<nav aria-label="Legal page navigation">` for LegalNav. `role="progressbar" aria-valuenow={percentage} aria-label="Reading progress"` for progress bar. `aria-current="true"` on active TOC item.
- [ ] **Semantic HTML**: `<article>` wraps content. `<section>` for each legal section. `<h1>` page title, `<h2>` sections, `<h3>` subsections — no skipped levels.
- [ ] **Skip navigation**: Add `<a href="#content" class="sr-only focus:not-sr-only ...">Skip to content</a>` at top
- [ ] **Reduced motion**: All GSAP and Framer Motion animations gated on `prefers-reduced-motion`. `scroll-behavior: auto` when reduced motion preferred.
- [ ] **Text spacing**: No `overflow: hidden` on text containers (allows user CSS overrides)
- [ ] **Target size**: All interactive targets 44x44px minimum on touch devices

#### 7.2 Structured Data
**Files:** `apps/web/src/app/(marketing)/privacy/page.tsx`, `terms/page.tsx`

Add JSON-LD structured data in metadata:
```tsx
// In the page component, add a <script> tag:
<script
  type="application/ld+json"
  dangerouslySetInnerHTML={{
    __html: JSON.stringify({
      '@context': 'https://schema.org',
      '@type': 'WebPage',
      name: 'Privacy Policy',
      url: 'https://tinyops.cc/privacy',
      lastReviewed: '2026-05-01',
      publisher: {
        '@type': 'Organization',
        name: 'TinyOps',
        url: 'https://tinyops.cc',
      },
    }),
  }}
/>
```

#### 7.3 Print Styles
**File:** `apps/web/src/app/globals.css`

Add print media query:
```css
@media print {
  /* Hide interactive elements */
  .legal-sidebar,
  .reading-progress,
  .back-to-top,
  .legal-nav,
  nav,
  footer { display: none !important; }

  /* Full-width single column */
  .legal-content { max-width: 100% !important; margin: 0 !important; }

  /* Ensure text is black on white for printing */
  body { background: white !important; color: black !important; }
  h1, h2, h3 { color: black !important; }

  /* Show link URLs (except mailto which is redundant when printed) */
  a[href]::after { content: ' (' attr(href) ')'; font-size: 0.8em; }
  a[href^="mailto:"]::after { content: none; }

  /* Hide hover-reveal anchor icons on headings */
  .legal-section [aria-label^="Copy link"] { display: none !important; }
}
```

#### 7.4 Polish Items
- Verify section anchor URLs work when shared (e.g., `tinyops.cc/privacy#data-retention` scrolls to the correct section on page load)
- Verify `<title>` tags render correctly in browser tabs
- Verify OG tags render correct previews (test with social media debug tools)
- Verify favicon renders on legal pages
- Verify reading progress bar doesn't overlap with navbar
- Verify all email links (`mailto:hello@tinyops.cc`) open email client
- Cross-browser check: Chrome, Firefox, Safari

### Tests (write alongside implementation — TDD)

#### Unit Tests
- Structured data renders valid JSON-LD
- Skip navigation link exists and points to `#content`
- ARIA attributes present on key elements (progress bar, TOC nav, active items)

#### Integration Tests
- Page loads with hash URL and scrolls to correct section
- Tab navigation reaches all interactive elements in order

### Success Criteria

#### Automated Verification
- [ ] All tests pass
- [ ] `pnpm --filter @tinyops/web build` succeeds
- [ ] No lint errors

#### Manual Verification
- [ ] Lighthouse Accessibility score >=95
- [ ] Screen reader (VoiceOver) can navigate the page logically
- [ ] All interactive elements reachable via keyboard
- [ ] Focus ring visible on all interactive elements
- [ ] `tinyops.cc/privacy#your-rights` scrolls to correct section on fresh page load
- [ ] Print preview shows clean single-column layout
- [ ] OG preview renders correctly
- [ ] All cross-browser checks pass (Chrome, Firefox, Safari)

---

## Testing Strategy

Tests are integrated into each phase above following TDD. Summary:

**Unit tests** (per phase): Component rendering, prop handling, hook behavior, accessibility attributes
**Integration tests** (Phase 7): Page load with hash navigation, keyboard navigation flow
**Manual tests** (per phase): Visual verification at multiple viewports, animation behavior, accessibility audit

All test files located at:
```
apps/web/src/components/legal/__tests__/
apps/web/src/hooks/__tests__/
apps/web/src/app/(marketing)/privacy/__tests__/
apps/web/src/app/(marketing)/terms/__tests__/
```

## Performance Considerations

- **No heavy assets**: Legal pages are text-only. No images except inline SVG icons from Lucide.
- **GSAP tree-shaking**: Only `ScrollTrigger` plugin imported (already in use on marketing pages, no bundle size increase).
- **Single IntersectionObserver**: `useScrollSpy` uses one observer for all sections, not one per section.
- **Scroll listener throttling**: Reading progress uses `requestAnimationFrame` to throttle scroll events.
- **No layout shift**: Summary card and TOC render immediately (no lazy loading of above-fold content).
- **CSS-only where possible**: TOC hover states, focus rings, and mobile TOC collapse use CSS transitions (not JS animations).
- **ScrollTrigger count**: Each `LegalSection` creates one ScrollTrigger instance (~16 per page). All use `once: true` to self-destruct after firing, reducing active listeners as the user scrolls. 16 instances is well within GSAP's documented performance envelope. If mobile jank is observed during testing, batch sections into groups of 4 using `GSAPStagger` on parent containers.

## References

- UX Strategist Review: `.context/ux-review-privacy-policy.md`
- Consumer Advocate Review: `.context/consumer-review-privacy-policy.md`
- GitHub Issue: #38 (Brand identity and full UI/UX redesign)
- Existing Privacy Policy: `apps/web/src/app/(marketing)/privacy/page.tsx`
- Existing Terms: `apps/web/src/app/(marketing)/terms/page.tsx`
- Design Tokens: `apps/web/tailwind.config.ts`, `apps/web/src/app/globals.css`
- GSAP Animations: `apps/web/src/components/motion/gsap-animations.tsx`
- Database Schemas: `packages/db/src/schema/` (users, organizations, integrations, executions, findings, webhook-deliveries, audit-events, notifications)
- GitHub Provider: `apps/api/src/modules/integrations/providers/github.provider.ts`
- Vercel Provider: `apps/api/src/modules/integrations/providers/vercel.provider.ts`
- Slack Provider: `apps/api/src/modules/integrations/providers/slack.provider.ts`
- Supabase Provider: `apps/api/src/modules/integrations/providers/supabase.provider.ts`
