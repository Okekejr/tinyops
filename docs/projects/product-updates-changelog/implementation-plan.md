## AI Context Summary

- **Purpose**: Build a product updates/changelog system with public changelog page, dashboard announcement banner, landing page section, and communication layer
- **Use When**: Implementing any phase of issue #174 (product updates feed)
- **Key Components**: ChangelogTimeline, ChangelogEntry, CategoryBadge, CategoryFilter, AnnouncementBanner, LandingUpdates, changelog-update email template
- **Critical Dependencies**: Next.js 14.2 static generation, GSAP scroll animations, Framer Motion, existing email system (Resend + React Email), localStorage patterns
- **Common Patterns**: GSAPStagger/GSAPReveal/GSAPLineDraw for animations, bento grid layout (BentoProtect pattern), pill badges (Badge component), localStorage dismissal (rules-badge-ack pattern), email templates (daily-digest pattern)
- **Related Files**: `.context/business-review-174.md`, `.context/consumer-review-174.md`, `.context/ux-review-174.md`, `apps/web/src/components/motion/gsap-animations.tsx`, `apps/web/src/components/marketing/bento-protect.tsx`

# Product Updates Feed — Implementation Plan

**Issue**: [#174](https://github.com/Okekejr/tinyops/issues/174)
**Branch**: `feature/issue-174`

## Skills To Be Used

- **manage-tests**: Use when implementing test files in Phase 1 and Phase 2

## Overview

Build a product updates system that serves three audiences: prospects evaluating TinyOps (public changelog + landing page), active users discovering new features (dashboard banner + sidebar link), and users who don't log in regularly (email notifications + in-context announcements).

Three parallel reviews (business, consumer, UX) shaped this plan. The original issue was overscoped — this plan cuts the dashboard updates feed card entirely, limits the banner to the overview page only, and adds a communication layer (email + in-context announcements) that the original issue missed.

## Current State Analysis

### What Exists
- **No MDX infrastructure**: No `content/` directory, no `@next/mdx`, `contentlayer`, or `velite` in dependencies (`apps/web/package.json`)
- **No RSS/feed generation**: Nothing in the codebase
- **Marketing page**: `apps/web/src/app/(marketing)/page.tsx` — section ordering: Hero → Stats → BeforeAfter → BentoProtect(§01) → SectionAutomate(§02) → BentoGovern(§03) → OptimizeCards(§04) → IntegrationGrid → SecuritySection → HowItWorks → Pricing → FAQ → CTABanner → Footer
- **Dashboard layout**: `apps/web/src/app/(dashboard)/layout.tsx` — banner stack: Header → LoadingBar → ConnectionBanner → PaymentBannerSlot → DowngradeModal → main content
- **Dashboard overview**: `apps/web/src/app/(dashboard)/dashboard/page.tsx` — 15+ widgets, WelcomeBanner renders inside the page (not layout), positioned in sticky header row at line 172
- **Sidebar**: `apps/web/src/components/dashboard/sidebar.tsx` — 5 sections (Home, Protection, Enforcement, Tools, Settings), footer area has OpsPulse + Docs + Sign out (lines 369-443)
- **GSAP animations**: `apps/web/src/components/motion/gsap-animations.tsx` — GSAPReveal, GSAPStagger, GSAPLineDraw all available
- **Bento grid pattern**: `apps/web/src/components/marketing/bento-protect.tsx` — `grid-cols-1 md:grid-cols-2 gap-4`, row-span-2 for hero card, `rounded-2xl border border-edge bg-surface-secondary/20 p-6` card style
- **Badge component**: `apps/web/src/components/ui/badge.tsx` — pill-shaped with variants (default, accent, success, warning, danger, info)
- **localStorage patterns**: `tinyops:rules-badge-ack` dismissal pattern in sidebar.tsx:114-117, `tinyops-period` in dashboard page.tsx:40-46
- **Email system**: `packages/email/` — React Email + Resend, 25 templates, reusable components (layout, alert-box, cta-button, data-card, etc.), sent via NestJS notifications module
- **Notification categories**: 11 existing category IDs in notifications page: approvals, rule_alerts, pr_health, billing, team_updates, security, system_alerts, deploy_safety, integration_issues, policy_violations, cost_guard (plus an "all" filter option)
- **Marketing route group**: `apps/web/src/app/(marketing)/` — no layout.tsx (falls back to root layout), contains page.tsx, docs/, pricing/, privacy/, terms/

### Key Discoveries
- The marketing page has no `(marketing)/layout.tsx` — the `/changelog` page needs its own layout or reuses the marketing page's nav/footer pattern inline
- WelcomeBanner is rendered **inside** the dashboard page component (not in the layout), so AnnouncementBanner must also go in the page component to appear in the correct position
- The sidebar footer area has a clear pattern: `<div className="border-t border-edge px-2 py-3 space-y-1">` containing OpsPulse, Docs link, Sign out — "What's New" slots naturally before Docs
- Section numbering on the landing page currently goes §01-§04, then sections without numbers (IntegrationGrid, SecuritySection, HowItWorks). The "What's New" section should follow this unnumbered pattern since it sits after SecuritySection
- No `(marketing)/changelog/` route exists yet — needs to be created

## What We're NOT Doing

- **Dashboard updates feed card** — cut per consumer review. Dashboard is for operations, not marketing. The sidebar "What's New" link is sufficient in-app discovery.
- **Admin UI** — deferred post-PMF. Updates authored as MDX files committed to the repo.
- **Database migration** — staying with MDX. No `updates` table, no API endpoints for CRUD.
- **7-day auto-expiry on banners** — replaced with permanent dismissal per entry ID.
- **Banner on every dashboard page** — limited to dashboard overview only.
- **Unread count badge on sidebar** — simplified to a dot indicator only.
- **UpdatesFeed dashboard card** — issue #174 lists this as an acceptance criterion (AC5: "UpdatesFeed card on dashboard overview showing 3 most recent updates"). Cut per consumer review — the dashboard has 15+ widgets and is for operations, not marketing. The sidebar "What's New" link + announcement banner provide equivalent discovery with less cognitive load. This deviation needs issue-author approval.
- **Banner on every dashboard page** — issue says "via the layout, not per-page." Limited to overview only per consumer review (users on sub-pages are working — don't interrupt). This deviation needs issue-author approval.
- **Shared UpdateCard component** — issue lists a single shared component used across all surfaces. The plan creates surface-specific components (ChangelogEntry, AnnouncementBanner, LandingUpdates cards) because each surface has fundamentally different layouts (timeline entry vs single-line banner vs bento card). A forced shared component would be an artificial abstraction.
- **RSS URL** — issue specifies `/changelog/feed.xml`; plan uses `/changelog/rss.xml` (more descriptive, same function).
- **Per-user relevance filtering** — at 5 seed entries and low update volume (1-2/month), showing all updates to all users is acceptable. When update volume grows (20+ entries, 5+ packs), add a `relatedPacks: string[]` field to frontmatter and filter banner/email by the user's active packs. This is not needed at MVP scale.

## Implementation Approach

**4 phases, each independently shippable:**

1. **MDX Infrastructure + Public Changelog** — content pipeline, `/changelog` page with timeline, category filtering, RSS feed. This is the foundation everything else depends on.
2. **Dashboard Integration** — AnnouncementBanner on overview page, sidebar "What's New" link with unread dot.
3. **Landing Page Section** — "What's New" bento grid between SecuritySection and HowItWorks.
4. **Communication Layer** — Email notifications for major updates, in-context feature announcements, changelog subscribe button.

**Phase ordering rationale**: The consumer review argued email (Phase 4) should come before landing page (Phase 3) since email reaches users who don't log in. The current ordering prioritizes shipping speed: Phases 1-3 are frontend-only (one team can ship alone), while Phase 4 requires API + backend changes (notification service, email sending, rate limiting, idempotency table). Each phase is independently shippable — if Phase 4 is delayed, Phases 1-3 still deliver value (SEO, prospect trust signal, in-app discovery).

---

## Phase 1: MDX Infrastructure + Public Changelog

### Overview
Set up the content pipeline (MDX files with frontmatter), build the shared changelog components, create the public `/changelog` page with Linear-inspired timeline layout, and generate an RSS feed at build time.

### Implementation

#### 1. Install MDX Dependencies
**File**: `apps/web/package.json`
**Changes**: Add MDX parsing dependencies

```bash
pnpm --filter @tinyops/web add gray-matter remark remark-html rehype-sanitize server-only
```

We use `gray-matter` for frontmatter parsing, `remark` + `remark-html` for markdown-to-HTML conversion, and `rehype-sanitize` for defense-in-depth XSS prevention (strips `<script>`, event handlers, and `javascript:` URLs from rendered HTML even though content is developer-authored). The `server-only` package prevents accidental client-side imports of the filesystem-dependent changelog library. This is lighter than `@next/mdx` or `contentlayer` since we don't need full MDX component rendering — changelog entries are simple markdown with frontmatter metadata.

#### 2. Content Directory + Seed Entries
**Directory**: `apps/web/content/updates/`
**Changes**: Create directory and 5 seed changelog entries

Each entry follows this frontmatter schema:

```yaml
---
title: "Shadow mode for rules"
slug: shadow-mode-rules
date: 2026-04-27
category: feature        # feature | improvement | fix | integration | security
summary: "Test rules safely before going live. See what would happen without taking action."
highlight: true          # true = eligible for landing page showcase
featureUrl: /rules       # deep link to the actual feature (REQUIRED)
image: null              # optional: path to screenshot in public/updates/
---

Optional extended markdown body for the /changelog page detail view.
Supports **bold**, `code`, and [links](https://example.com).
```

Create 5 seed entries covering existing shipped features:
- `2026-04-27-shadow-mode-rules.md` (feature, highlight: true)
- `2026-04-20-deploy-safety-health-checks.md` (feature, highlight: true)
- `2026-04-15-freeze-windows.md` (feature, highlight: true)
- `2026-04-08-slack-notifications.md` (integration)
- `2026-04-01-cost-guard-alerts.md` (improvement)

#### 2a. Changelog Authoring Scaffolding
**File**: `apps/web/scripts/new-changelog-entry.ts`
**Changes**: CLI script to scaffold a new changelog entry

```bash
pnpm --filter @tinyops/web changelog:new
```

Prompts for: title, category (select from list), summary, featureUrl, highlight (y/n). Generates a dated `.md` file in `content/updates/` with pre-filled frontmatter. This reduces the "remember to write MDX" problem from memory-dependent to process-embedded.

Additionally, add a PR template checkbox in `.github/pull_request_template.md`:
```markdown
- [ ] Changelog entry added (if this PR ships a user-facing feature)
```

#### 3. Changelog Data Library

**Types file**: `apps/web/src/lib/changelog-types.ts`
**Changes**: Shared types importable from both server and client components

```typescript
export interface ChangelogEntry {
  // (full interface defined below)
}
```

**Data file**: `apps/web/src/lib/changelog.ts`
**Changes**: Create utilities to read, parse, and filter MDX entries. This file uses Node.js `fs` to read content files and MUST include `import 'server-only'` at the top to prevent accidental client-side imports (which would cause a build failure). Types are re-exported from `changelog-types.ts` so client components can import them without pulling in `fs`.

```typescript
import 'server-only';
// ... fs reads, gray-matter, remark, rehype-sanitize

export interface ChangelogEntry {
  slug: string;
  title: string;
  date: string;           // ISO date string
  category: 'feature' | 'improvement' | 'fix' | 'integration' | 'security';
  summary: string;
  highlight: boolean;
  featureUrl: string;
  image: string | null;
  body: string;           // rendered HTML from markdown
}

// getAllEntries() — reads content/updates/*.md, parses frontmatter, returns sorted desc by date
// getLatestEntry() — returns most recent entry
// getHighlightedEntries(limit: number) — returns entries where highlight: true
// getEntriesByCategory(category: string) — filtered list
// groupByMonth(entries: ChangelogEntry[]) — groups into { month: string; entries: ChangelogEntry[] }[]
```

Uses `gray-matter` for frontmatter parsing, `remark` + `remark-html` for body rendering, piped through `rehype-sanitize` to strip any raw HTML/script tags from the markdown body (defense-in-depth — content is developer-authored but sanitization prevents accidental or malicious HTML injection). All functions are server-side only (used in `generateStaticParams` and page server components).

**Frontmatter validation**: Each parsed entry is validated with a Zod schema (already a dependency — `apps/web/package.json`). The schema enforces required fields (`title`, `slug`, `date`, `category`, `summary`, `featureUrl`) and correct types. If validation fails, `getAllEntries()` logs a build warning with the filename and skips the malformed entry. This prevents broken links and undefined fields from reaching production.

```typescript
const changelogEntrySchema = z.object({
  title: z.string().min(1),
  slug: z.string().min(1),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  category: z.enum(['feature', 'improvement', 'fix', 'integration', 'security']),
  summary: z.string().min(1),
  highlight: z.boolean().default(false),
  featureUrl: z.string().startsWith('/'),
  image: z.string().nullable().default(null),
});
```

#### 4. CategoryBadge Component
**File**: `apps/web/src/components/changelog/category-badge.tsx`
**Changes**: New shared component used across all surfaces

Pill-shaped badges with background tint per the UX review spec:

| Category    | Style                                          |
|-------------|------------------------------------------------|
| Feature     | `bg-accent/10 text-accent`                     |
| Improvement | `bg-blue-500/10 text-blue-400`                 |
| Fix         | `bg-content-tertiary/10 text-content-tertiary` |
| Integration | `bg-purple-500/10 text-purple-400`             |
| Security    | `bg-amber-500/10 text-amber-400`               |

Size: `text-2xs font-medium px-2 py-0.5 rounded-md`. No icons — the color is the signal. Uses `cva` for variant mapping (same pattern as existing Badge component at `apps/web/src/components/ui/badge.tsx`).

#### 5. CategoryFilter Component
**File**: `apps/web/src/components/changelog/category-filter.tsx`
**Changes**: Sticky filter bar with category pills

- Pills: All | Features | Improvements | Fixes | Integrations | Security
- Active pill: `bg-surface-tertiary text-content-primary border border-edge` (matches notifications page filter pattern)
- Updates URL query param: `/changelog?category=features`
- Uses `useSearchParams` and `useRouter` for URL state
- Framer Motion `layout` prop for smooth reflow when filtering (200ms spring). Non-matching entries animate to `opacity: 0.3, scale: 0.98` over 150ms, then exit via AnimatePresence `exit={{ opacity: 0, height: 0 }}` over 200ms. Matching entries reflow with layout animation (200ms spring).
- Includes a search input with `ring-2 ring-accent/30` focus style and a `Cmd+K` hint badge (right-aligned, `text-2xs text-content-tertiary border border-edge rounded px-1`). Pressing Cmd+K focuses the search input.
- **Accessibility**: Container uses `role="tablist"`, each pill uses `role="tab"` with `aria-selected={isActive}`. Keyboard navigation: arrow keys move between pills (roving tabindex pattern).

#### 6. ChangelogEntry Component
**File**: `apps/web/src/components/changelog/changelog-entry.tsx`
**Changes**: Single timeline entry component

Layout per UX review:
```
[Timeline dot]  [CategoryBadge]  [Date — "May 2, 2026"]
                [Title — bold, text-lg, tracking-tight]
                [Summary — 2-3 lines, text-content-secondary]
                [featureUrl link — "Try it →" in accent]
```

- Timeline dot: 8px emerald with `ring-4 ring-accent/10` for highlights, 6px `bg-content-tertiary/40` for minor entries
- Date: `text-2xs text-content-tertiary font-mono`
- Title: `text-lg font-bold tracking-tight text-content-primary`
- Summary: `text-sm text-content-secondary leading-relaxed`
- Feature link: `text-sm text-accent hover:underline` — "Try it →" linking to `featureUrl`
- ID attribute: `id={slug}` for anchor linking from banner/emails
- Scroll-to highlight: `scroll-mt-24` and transient `bg-accent/5` ring when targeted via URL hash

Mobile: timeline dot becomes 4px inline before title, date moves above title.

#### 7. ChangelogTimeline Component
**File**: `apps/web/src/components/changelog/changelog-timeline.tsx`
**Changes**: Full timeline wrapper with monthly grouping

Layout:
```
Container: max-w-4xl mx-auto
Left column: w-[120px] — date + dot (hidden on mobile)
Right column: flex-1 — entry content
Timeline line: absolute, left-[59px], w-[1px], bg-edge/30
```

- Monthly headers: `text-xs font-medium text-content-tertiary uppercase tracking-wider` (e.g., "MAY 2026")
- **Timeline line animation** (signature interaction): The existing `GSAPLineDraw` component uses a horizontal clip-path reveal (`inset(0 100% 0 0)` → `inset(0 0% 0 0)`) which is left-to-right and fires once. The timeline needs a **vertical scroll-progress animation** that grows `scaleY` from 0 to 1 as the user scrolls through the timeline. Create a new `GSAPScrollProgress` component in `apps/web/src/components/motion/gsap-animations.tsx` using `ScrollTrigger` with `scrub: true`, animating `scaleY` with `transformOrigin: 'top'` based on scroll position within the timeline container. This is NOT a one-shot reveal — it tracks scroll progress continuously. Gate behind `prefersReducedMotion()` (show full line immediately when reduced motion is preferred).
- GSAPStagger on entries with 80ms delay
- "Load more" button at bottom (not page numbers). Initial load: 10 entries. Each click loads 10 more. Button text shows remaining count: "Load 10 more (23 remaining)". New entries animate in with GSAPStagger.
- `role="feed"` and `aria-labelledby` on month headers for accessibility

#### 8. Public /changelog Page — Server/Client Split

The `/changelog` page requires both server-side data loading (reading MDX files) and client-side interactivity (filtering, animations, URL state). This demands a two-component architecture:

**Server component** — `apps/web/src/app/(marketing)/changelog/page.tsx`
- Reads all entries via `getAllEntries()` at build time
- Passes entries as props to the client component
- Handles `generateMetadata()` for SEO: title "Changelog | TinyOps", description "Product updates, improvements, and fixes"
- `export const dynamic = 'force-static'` for full static generation

**Client component** — `apps/web/src/components/changelog/changelog-page-client.tsx`
- Receives `entries: ChangelogEntry[]` as props from the server component
- Handles all interactivity: CategoryFilter (useSearchParams, useRouter), Framer Motion layout animations, hash-based scroll-to, "Load more" pagination
- Renders: hero area, filter bar, ChangelogTimeline

Structure:
```
[Marketing nav — duplicated inline for Phase 1 (see sub-task 8a)]

[Hero area]
  "What we've been shipping"
  "Product updates, improvements, and fixes"
  [RSS icon button — copies URL to clipboard, icon transitions to Checkmark for 2s on click]

[CategoryFilter — sticky on scroll]

[ChangelogTimeline with grouped entries]

[Marketing footer — duplicated inline for Phase 1 (see sub-task 8a)]
```

#### 8a. Nav/Footer Reuse (Tracked Sub-Task)

The marketing page (`(marketing)/page.tsx`) defines Nav and Footer inline (~150 lines combined). For Phase 1 MVP, **duplicate** the Nav and Footer into the changelog page to isolate risk. Do NOT refactor the marketing page during this phase.

**Prerequisite for Phase 3**: Before Phase 3 ships, extract Nav and Footer into shared components:
- `apps/web/src/components/marketing/marketing-nav.tsx`
- `apps/web/src/components/marketing/marketing-footer.tsx`

This extraction MUST happen before Phase 3 because Phase 3 adds "Changelog" to `navLinks` — if the changelog page still uses a duplicated Nav, it will be missing the new link (a self-referential inconsistency). The extraction is a tracked blocker for Phase 3, not an optional follow-up.

Success criteria: marketing page and changelog page both render correctly after extraction (visual regression check).

#### 9. RSS Feed
**File**: `apps/web/src/app/(marketing)/changelog/rss.xml/route.ts`
**Changes**: Route handler generating RSS 2.0 XML

- Next.js Route Handler returning XML with `Content-Type: application/rss+xml`
- Reads all entries via `getAllEntries()`
- Standard RSS 2.0: `<channel>` with `<title>TinyOps Changelog</title>`, `<item>` per entry with `<pubDate>`, `<category>`, `<description>` (summary), `<link>` to `/changelog#slug`
- Static: `export const dynamic = 'force-static'`

#### 10. Footer Links Update
**File**: `apps/web/src/app/(marketing)/page.tsx`
**Changes**: Add "Changelog" to footer links

```typescript
const footerLinks = {
  Product: [
    { label: 'Features', href: '#features' },
    { label: 'Pricing', href: '#pricing' },
    { label: 'How It Works', href: '#how-it-works' },
    { label: 'Changelog', href: '/changelog' },        // NEW
    { label: 'Documentation', href: 'https://docs.tinyops.cc' },
  ],
  // ...
};
```

### Tests (write alongside implementation — TDD)

#### Unit Tests
- **changelog.ts**: `getAllEntries()` returns entries sorted by date desc, `getHighlightedEntries()` filters correctly, `groupByMonth()` groups entries into correct months, frontmatter parsing handles missing optional fields (`image: null`)
- **CategoryBadge**: Renders correct styles for each category variant
- **CategoryFilter**: Updates URL params on click, shows active state for current filter

#### Integration Tests
- **`/changelog` page**: Renders timeline with seed entries, monthly grouping headers appear, category filter works, RSS link is present
- **RSS route**: Returns valid XML with correct Content-Type header, contains all entries

### Success Criteria

#### Automated Verification
- [ ] `pnpm --filter @tinyops/web build` succeeds (static generation works)
- [ ] `pnpm --filter @tinyops/web lint` passes
- [ ] TypeScript compilation passes with no errors
- [ ] Tests pass for changelog lib and components

#### Manual Verification
- [ ] `/changelog` page renders with 5 seed entries in timeline layout
- [ ] Monthly grouping headers display correctly
- [ ] Category filtering works (URL updates, entries filter)
- [ ] Timeline line draws on scroll (GSAPLineDraw animation)
- [ ] Entries stagger in on scroll (GSAPStagger)
- [ ] RSS feed accessible at `/changelog/rss.xml` with valid XML
- [ ] Hash links scroll to correct entry (e.g., `/changelog#shadow-mode-rules`)
- [ ] Mobile layout: timeline dot inline, date above title
- [ ] "Try it" link on each entry navigates to correct feature page

---

## Phase 2: Dashboard Integration

### Overview
Add an AnnouncementBanner to the dashboard overview page (only) that highlights the latest unread changelog entry, and add a "What's New" link in the sidebar footer with an unread dot indicator.

### Implementation

#### 1. AnnouncementBanner Component
**File**: `apps/web/src/components/dashboard/announcement-banner.tsx`
**Changes**: New component for the dashboard overview

Design per UX review:
```
[Sparkles icon — 16px, accent]  "New: Deploy Safety now supports Vercel preview environments"  [Try it →]  [See changelog]  [X dismiss]
```

- Single-line, never wraps: `line-clamp-1` on mobile
- Background: `bg-accent/5 border border-accent/15 rounded-xl p-3`
- `role="status"` (polite announcement, does not interrupt screen readers), `aria-label="Product announcement"`
- Left: `Sparkles` icon (lucide) in accent color
- Center: entry title truncated
- Right actions: "Try it →" link to `featureUrl` (primary action, accent color), "See changelog" link to `/changelog#slug` (hidden on mobile: `hidden md:inline-flex`), dismiss X button with `aria-label="Dismiss announcement"`
- **Banner links to the feature first** (consumer review requirement), changelog second
- Dismiss: AnimatePresence exit `{{ opacity: 0, height: 0 }}` over 200ms
- localStorage key: `tinyops:banner-dismissed-at` — stores ISO timestamp of when the user last dismissed a banner. Since only the MOST RECENT entry ever shows, a single timestamp is sufficient: if the latest entry's date is older than the dismissed-at timestamp, the banner stays hidden. No array needed — avoids unbounded growth.
- Only shows the MOST RECENT entry whose date is newer than the dismissed-at timestamp
- Only renders if latest entry is < 30 days old (prevents stale announcements)
- **Known limitation**: Dismissal state is localStorage-only. Users on multiple devices or who clear browser data may see the banner again. Server-side sync via notification preferences is a follow-up improvement, not MVP scope.
- **Error handling**: If the fetch to `/api/changelog/latest` fails (network error, 404, malformed JSON), the component renders nothing (returns `null`). No error UI — the banner is non-critical and should degrade silently. Wrap the fetch in try/catch with an empty catch.

**Data source**: The dashboard page (`page.tsx`) is a `'use client'` component, so server-side functions like `getLatestEntry()` (which reads the filesystem) cannot be called directly. Use an API route handler:

Create `apps/web/src/app/api/changelog/latest/route.ts` — a static route handler (`export const dynamic = 'force-static'`) that reads the latest entry at build time and returns it as JSON. The `AnnouncementBanner` client component fetches from `/api/changelog/latest` on mount using `useEffect` + `fetch`. This adds one lightweight cached request on dashboard load.

Note: The dashboard layout (`apps/web/src/app/(dashboard)/layout.tsx`) IS a server component that wraps the client page via `{children}`. An alternative approach would be placing the banner in the layout. However, this would show the banner on ALL dashboard sub-pages, violating the "overview only" requirement. Placing it in the page component is correct — it just needs the API route pattern for data.

#### 2. Integrate Banner into Dashboard Overview
**File**: `apps/web/src/app/(dashboard)/dashboard/page.tsx`
**Changes**: Add AnnouncementBanner between the sticky header and ScopeBadge

Position: after the closing `</div>` of the sticky header row (the one containing `PeriodToggle`), before `<ScopeBadge />`. Do NOT render the banner when the dashboard is in the empty state (`isEmpty` check — when no packs are active, the page returns `<EmptyDashboard />` early).

```tsx
// After the sticky header </div>, before <ScopeBadge />
{!isEmpty && <AnnouncementBanner />}
<ScopeBadge />
```

The banner only shows on this page (`/dashboard`), not on sub-pages like `/dashboard/pr-health` — this is automatic since the component is placed in this page, not in the layout.

#### 3. Sidebar "What's New" Link
**File**: `apps/web/src/components/dashboard/sidebar.tsx`
**Changes**: Add "What's New" link in sidebar footer area, before Docs link

Position: in the sidebar footer area (the `<div className="border-t border-edge px-2 py-3 space-y-1">` block), before the Docs link. Add a new nav item:

```tsx
// Sparkles icon import at top
import { Sparkles } from 'lucide-react';

// In expanded footer (before Docs link, ~line 424):
<Link
  href="/changelog"
  className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-xs text-content-tertiary hover:text-content-secondary transition-colors relative"
>
  <Sparkles className="h-3.5 w-3.5" />
  What's New
  {hasUnread && (
    <span className="absolute top-1.5 left-6 h-1.5 w-1.5 rounded-full bg-accent" />
  )}
</Link>
```

Unread tracking: `hasUnread` is determined by comparing `localStorage.getItem('tinyops:changelog-last-seen')` timestamp against the latest entry date. When user navigates to `/changelog`, update the timestamp.

Collapsed sidebar: show just Sparkles icon with tooltip "What's New" and a tiny emerald dot if unread (same pattern as the collapsed Approvals badge — `absolute -top-0.5 -right-0.5 h-2 w-2 rounded-full bg-accent z-10`).

#### 4. Changelog Read Tracking Hook
**File**: `apps/web/src/hooks/use-changelog-status.ts`
**Changes**: New hook for unread state management

```typescript
export function useChangelogStatus(latestEntryDate: string | null) {
  // Reads localStorage 'tinyops:changelog-last-seen'
  // Compares against latestEntryDate
  // Returns { hasUnread: boolean, markAsSeen: () => void }
  // markAsSeen() updates localStorage timestamp to now
}
```

Used in: Sidebar (for dot indicator), AnnouncementBanner (for checking dismissal).

#### 5. Mark Seen on Changelog Visit
**File**: `apps/web/src/app/(marketing)/changelog/page.tsx`
**Changes**: Add client-side effect to mark changelog as seen

Add a small client component `ChangelogSeenTracker` that runs on mount:
```typescript
useEffect(() => {
  localStorage.setItem('tinyops:changelog-last-seen', new Date().toISOString());
}, []);
```

### Tests (write alongside implementation — TDD)

#### Unit Tests
- **AnnouncementBanner**: Renders latest entry title, dismiss button works, doesn't render if dismissed, doesn't render if entry > 30 days old, "Try it" links to featureUrl
- **useChangelogStatus**: Returns hasUnread=true when latest entry is newer than last seen, returns false when seen, markAsSeen updates localStorage

#### Integration Tests
- **Dashboard page with banner**: Banner appears above ScopeBadge, dismissal persists across page navigations, banner doesn't appear on non-overview dashboard pages

### Success Criteria

#### Automated Verification
- [ ] `pnpm --filter @tinyops/web build` succeeds
- [ ] `pnpm --filter @tinyops/web lint` passes
- [ ] TypeScript compilation passes
- [ ] Tests pass for AnnouncementBanner and useChangelogStatus

#### Manual Verification
- [ ] Banner appears on `/dashboard` with latest changelog entry
- [ ] Banner does NOT appear on `/dashboard/pr-health` or other sub-pages
- [ ] "Try it" link navigates to the feature page
- [ ] "See changelog" link navigates to `/changelog#slug`
- [ ] Dismiss button removes banner with smooth animation
- [ ] Dismissed banner stays dismissed on page refresh
- [ ] New entry (newer than dismissed) shows banner again
- [ ] Sidebar shows "What's New" link with emerald dot when unread
- [ ] Visiting `/changelog` clears the unread dot
- [ ] Collapsed sidebar shows Sparkles icon with dot indicator

---

## Phase 3: Landing Page Section

### Overview
Add a "What's New" bento grid section to the marketing landing page, showing the 3 most recent highlighted feature entries with embedded product mockups.

### Implementation

#### 1. LandingUpdates Component
**File**: `apps/web/src/components/marketing/landing-updates.tsx`
**Changes**: New marketing section component

Layout per UX review — bento grid (1 hero + 2 standard):
```
[Section header]
  Section label: "WHAT'S NEW" in accent uppercase tracking-wider
  Heading: "We ship every week"
  Subtitle: "The latest features and improvements to TinyOps"

[3-column bento grid]
  [Card 1 — hero, md:row-span-2]  [Card 2 — standard]
                                    [Card 3 — standard]

[Footer link]
  "View full changelog →" — accent text link to /changelog
```

**Card design** (marketing style, NOT the same as changelog entries):
```
[Card]
  [Gradient illustration area — top 60%]
    bg-gradient-to-br from-accent/5 to-transparent
    Optional: embedded Tailwind mockup or code snippet preview
  [CategoryBadge — absolute, top-right]
  [Title — text-lg font-bold tracking-tight]
  [Summary — text-sm text-content-secondary, 2 lines max, line-clamp-2]
  [Date — text-2xs text-content-tertiary font-mono]
```

Card styles: `border border-edge/30 rounded-2xl bg-surface-secondary/50 backdrop-blur-sm`. Hover: `border-edge/60` + `hover:-translate-y-1 transition-all duration-200`.

Hero card (Card 1): `md:row-span-2`, radial gradient glow from accent color, larger typography.

Entire card is wrapped in a `<Link href="/changelog#{slug}">`. Active/press state: `scale-[0.98]` over 100ms. Card uses `group` class for coordinated hover effects on child elements.

**Content rules**:
- Only shows entries where `highlight: true` AND `category === 'feature' || category === 'integration'`
- Maximum 3 entries
- If the most recent qualifying entry is older than 60 days, the entire section is hidden (returns `null`)

**Animation**: `GSAPStagger` with 120ms delay, cards slide up from `y: 40` with `opacity: 0`.

#### 2. Integrate into Landing Page
**File**: `apps/web/src/app/(marketing)/page.tsx`
**Changes**: Add LandingUpdates between SecuritySection and HowItWorks

```tsx
// After line 499 (<SecuritySection />)
<LandingUpdates />
// Line 500 (<HowItWorks />)
```

Import at top: `import { LandingUpdates } from '@/components/marketing/landing-updates';`

**Data loading**: The marketing page (`(marketing)/page.tsx`) is a `'use client'` component, so server-side filesystem reads are not possible inline. The data comes from the same static API route created in Phase 2:

Create `apps/web/src/app/api/changelog/highlighted/route.ts` — a static route handler (`export const dynamic = 'force-static'`) that calls `getHighlightedEntries(3)` at build time and returns JSON. `LandingUpdates` fetches `/api/changelog/highlighted` on mount, renders a skeleton (3 placeholder cards with `animate-shimmer`) until data arrives, then fades in the real cards.

Since the route is statically generated, the fetch resolves from the CDN cache — no layout shift in production (CLS = 0). In development, the skeleton flash is brief. The skeleton uses the same bento grid layout so the page dimensions don't shift.

**Error/empty handling**: If the fetch fails or returns an empty array (0 qualifying entries), the component returns `null` (hides the section entirely). No error UI — the section is non-critical marketing content. Wrap the fetch in try/catch; on error, set entries to empty array which triggers the null return.

#### 3. Landing Nav Links Update
**File**: `apps/web/src/app/(marketing)/page.tsx`
**Changes**: Add "Changelog" to the floating nav

```typescript
const navLinks = [
  { href: '#features', label: 'Features' },
  { href: '#how-it-works', label: 'How It Works' },
  { href: '#pricing', label: 'Pricing' },
  { href: '/changelog', label: 'Changelog' },   // NEW — replaces or supplements Docs
  { href: 'https://docs.tinyops.cc', label: 'Docs' },
];
```

### Tests (write alongside implementation — TDD)

#### Unit Tests
- **LandingUpdates**: Renders 3 cards when given 3 highlighted entries, hides entirely when entries are empty or older than 60 days, hero card has row-span-2, links point to `/changelog#slug`

#### Integration Tests
- **Landing page**: LandingUpdates section appears between SecuritySection and HowItWorks when highlighted entries exist, section is absent when no qualifying entries

### Success Criteria

#### Automated Verification
- [ ] `pnpm --filter @tinyops/web build` succeeds
- [ ] `pnpm --filter @tinyops/web lint` passes
- [ ] TypeScript compilation passes
- [ ] Tests pass for LandingUpdates component

#### Manual Verification
- [ ] Landing page shows "What's New" section with 3 bento cards
- [ ] Hero card is visually larger (row-span-2) with gradient glow
- [ ] Cards show category badge, title, summary, date
- [ ] Cards link to `/changelog#slug`
- [ ] "View full changelog" link works
- [ ] GSAPStagger animation on scroll
- [ ] Cards have hover lift effect
- [ ] Section hidden if seed entries' dates are edited to be > 60 days old
- [ ] "Changelog" link in nav bar works
- [ ] Mobile layout: cards stack vertically

---

## Phase 4: Communication Layer

### Overview
Add email notifications for major product updates and in-context feature announcements on relevant dashboard pages. This addresses the consumer review's biggest gap: reaching users who don't log in regularly.

### Implementation

#### 1. Product Update Email Template
**File**: `packages/email/src/templates/product-update.tsx`
**Changes**: New email template for feature announcements

Design: Single-purpose, concise email (not a newsletter):
```
[Layout header with logo]

[One-line intro — "We shipped something new"]

[Feature card]
  [CategoryBadge]
  [Title — bold]
  [Summary — 2-3 sentences]

[CTA Button — "Try it now" linking to featureUrl]

[Secondary link — "View all updates" linking to /changelog]

[Footer with unsubscribe]
```

Props interface:
```typescript
interface ProductUpdateProps {
  firstName: string;
  title: string;
  summary: string;
  category: string;
  featureUrl: string;
  changelogUrl: string;
  unsubscribeUrl: string;
}
```

Uses existing email components: Layout, CtaButton, DataCard. Follows the daily-digest template pattern for styling.

Add `product_updates` to the email category system for unsubscribe handling.

#### 2. Product Updates Notification Category
**File**: `packages/shared/src/types/notifications.ts` (or equivalent shared types)
**Changes**: Add `product_updates` to the notification categories enum

**File**: `apps/web/src/app/(dashboard)/notifications/page.tsx`
**Changes**: Add `product_updates` to the categories array (line 32-45)

**File**: `apps/api/src/modules/notifications/` (notification preferences)
**Changes**: Add `product_updates` as a category in notification preferences, default: enabled

#### 3. Send Update Email Utility
**File**: `apps/api/src/modules/notifications/product-update.service.ts`
**Changes**: New service for sending product update emails

```typescript
// Reads the specified changelog entry by slug
// Queries all users with product_updates notifications enabled
// Sends one email per user with the feature details
// Rate limit: max 1 product update email per 14 days per user
// Idempotency: tracks sent slugs in a `sent_product_updates` table (slug + sent_at) to prevent double-sends
```

**Trigger mechanism**: A CLI command run manually by the developer after merging a new changelog entry:

```bash
pnpm --filter @tinyops/api send-update --slug=shadow-mode-rules
```

This command:
1. Reads the entry from the content directory by slug
2. Checks the `sent_product_updates` table for idempotency — if slug already sent, exits with a warning
3. Queries all users with `product_updates` enabled in notification preferences
4. Sends emails in batches (50 per batch, 100ms delay between batches)
5. Records the slug + timestamp in `sent_product_updates` for idempotency
6. Requires the `ADMIN_API_KEY` env var for authorization

This avoids the complexity of webhook-triggered automation while being more reliable than an unsecured API endpoint. The developer is already creating the MDX file and merging the PR — running one CLI command is minimal additional friction.

**Auth approach**: The existing API uses JWT + role-based guards exclusively — there is no API key pattern. Rather than introducing `ADMIN_API_KEY` (a new auth mechanism), the CLI command should authenticate via the existing JWT system. The command uses `ADMIN_JWT_SECRET` to sign a short-lived token with admin role, which is validated by the existing `JwtGuard` + `RolesGuard`. This avoids inventing a new auth mechanism.

**Abuse protections**:
- Global daily cap: max 1 `send-update` invocation per 24 hours (tracked in `sent_product_updates` table alongside slug tracking)
- Confirmation prompt: If recipient count > 50, display "This will send to N users. Confirm? [y/N]" before proceeding
- Audit logging: Log every invocation (slug, recipient count, timestamp) to the application logger (appears in Railway logs)
- Idempotency: slug-level dedup prevents re-sending the same entry

#### 4. In-Context Feature Announcements
**File**: `apps/web/src/components/dashboard/feature-callout.tsx`
**Changes**: New inline announcement component for feature pages

Design: Subtle callout that appears at the top of a feature page when that feature has a recent changelog entry:

```
[Sparkles icon — 12px, accent]  "New: Shadow mode lets you test rules safely."  [Try it →]  [×]
```

- Smaller than AnnouncementBanner — inline with page content, not a banner
- `bg-accent/5 border border-accent/10 rounded-lg px-3 py-2 text-xs`
- Dismissible per feature per user: `tinyops:feature-callout-{slug}` in localStorage
- Only shows if the related changelog entry is < 30 days old
- Links to the specific feature/setting on the current page (not to changelog)

Usage: Each pack page (PR Health, Cost Guard, Deploy Safety) can optionally include:
```tsx
<FeatureCallout
  slug="shadow-mode-rules"
  title="Shadow mode lets you test rules safely."
  actionLabel="Enable it"
  actionHref="/rules?tab=shadow"
/>
```

This is opt-in per page — developers add the callout when shipping a feature that has a changelog entry. It's not automatic (would require mapping entries to pages, which is over-engineering for now).

#### 5. Changelog Subscribe Button
**File**: `apps/web/src/components/changelog/changelog-subscribe.tsx`
**Changes**: Add Subscribe button to the /changelog hero area (alongside RSS icon)

A popover with an email input field (same emerald gradient button style as primary CTAs). On submit, stores the email via a new API endpoint `POST /api/changelog/subscribe` that adds the email to a `changelog_subscribers` table. This powers the product update emails for anonymous visitors (non-logged-in prospects) alongside the existing notification preferences for logged-in users.

The subscribe endpoint (`POST /api/changelog/subscribe`) requires: email format validation (Zod), rate limiting (max 5 requests per IP per hour to prevent spam signups), and a honeypot field for bot prevention.

The button renders in the /changelog hero area next to the RSS icon:
```
[Subscribe button — popover with email input]  [RSS icon — clipboard copy]
```

This ships in Phase 4 (not Phase 1) because it requires the email backend to be functional.

**File update**: `apps/web/src/components/changelog/changelog-page-client.tsx`
**Changes**: Add `<ChangelogSubscribe />` to the hero area

#### 6. Feature Callout Integration Points
**Files**: Feature pages that have recent changelog entries
**Changes**: Add `<FeatureCallout>` components to relevant pages

For the 5 seed entries, add callouts to:
- Rules page (`/rules`) — shadow mode callout
- Deploy Safety page (`/dashboard/deploy-safety`) — Vercel preview environments callout
- Schedules page (`/schedules`) — freeze windows callout

### Tests (write alongside implementation — TDD)

#### Unit Tests
- **product-update email template**: Renders with all required props, CTA links to featureUrl, unsubscribe link present
- **FeatureCallout**: Renders title and action link, dismiss works, doesn't render if dismissed, doesn't render if entry > 30 days old

#### Integration Tests
- **Email sending**: product-update.service sends email to opted-in users, respects rate limit, skips users with product_updates disabled

### Success Criteria

#### Automated Verification
- [ ] `pnpm --filter @tinyops/email build` succeeds
- [ ] `pnpm --filter @tinyops/web build` succeeds
- [ ] `pnpm --filter @tinyops/web lint` passes
- [ ] TypeScript compilation passes
- [ ] Tests pass for email template and FeatureCallout

#### Manual Verification
- [ ] Product update email renders correctly in email preview (`pnpm --filter @tinyops/email dev`)
- [ ] Email contains feature title, summary, CTA to feature, and changelog link
- [ ] Unsubscribe link works
- [ ] FeatureCallout appears on Rules page for shadow mode
- [ ] FeatureCallout is dismissible and stays dismissed
- [ ] FeatureCallout hidden after 30 days

---

## Testing Strategy

Tests are integrated into each phase above (TDD approach). Summary:

| Phase | Unit Tests | Integration Tests |
|-------|-----------|-------------------|
| Phase 1 | changelog.ts, CategoryBadge, CategoryFilter | /changelog page, RSS route |
| Phase 2 | AnnouncementBanner, useChangelogStatus | Dashboard with banner |
| Phase 3 | LandingUpdates | Landing page section |
| Phase 4 | product-update template, FeatureCallout | Email sending service |

## Performance Considerations

- **Static generation**: All changelog pages are statically generated at build time. No runtime MDX parsing.
- **RSS feed**: Generated at build time as a static route. No server-side computation per request.
- **Landing page entries**: Fetched from a cached API route (`max-age=3600`). The marketing page doesn't re-read MDX files on every visit.
- **localStorage reads**: All dismissal/seen checks are synchronous reads from localStorage — no API calls for banner/dot state.
- **Email sending**: Batch operation with rate limiting. Not triggered per-page-load.
- **Image optimization**: Any changelog images stored in `public/updates/` use Next.js Image component for automatic optimization.

## Migration Notes

- **Phases 1-3**: No database migration required. All data is in MDX files and localStorage.
- **Phase 4 requires a migration**: The `sent_product_updates` table (idempotency tracking for email sends) and `changelog_subscribers` table (public email subscriptions) require new schema files in `packages/db/src/schema/` and a Drizzle migration (`drizzle-kit generate` then `db:migrate`). This is the ONLY phase with a database dependency.
- If migrating changelog entries to database later (post-PMF), the `ChangelogEntry` interface stays the same — only the data source changes from file reads to API calls.
- localStorage keys use the `tinyops:` prefix consistently with existing patterns.
- **Static regeneration**: All changelog pages and API routes use `force-static`. New entries require a rebuild/redeploy to appear. This is consistent with the deploy-on-merge workflow.

## Brand Compliance Checklist

- [ ] No left-border accents on cards (using dots, badges, background tints)
- [ ] No em-dashes in seed entry copy (break into sentences)
- [ ] Logo component used in shared nav/footer (not plain text)
- [ ] GSAP animations for scroll reveals (GSAPStagger, GSAPLineDraw, GSAPReveal)
- [ ] Bento grid for landing page (1 hero + 2 standard, not uniform)
- [ ] Category badges as pill-shaped with background tint (not bordered chips)
- [ ] No consumer gamification (emerald dots, not "NEW!" badges)
- [ ] Floating pill navbar reused on /changelog page
- [ ] All animations respect `prefers-reduced-motion` (already built into GSAPReveal/GSAPStagger/GSAPLineDraw via `prefersReducedMotion()` checks — new `GSAPScrollProgress` component must also include this gate; Framer Motion animations use `useReducedMotion()` hook)

## References

- Original issue: [#174](https://github.com/Okekejr/tinyops/issues/174)
- Business review: `.context/business-review-174.md`
- Consumer review: `.context/consumer-review-174.md`
- UX strategy review: `.context/ux-review-174.md`
- GSAP animations: `apps/web/src/components/motion/gsap-animations.tsx`
- Bento grid pattern: `apps/web/src/components/marketing/bento-protect.tsx`
- Badge component: `apps/web/src/components/ui/badge.tsx`
- Dashboard page: `apps/web/src/app/(dashboard)/dashboard/page.tsx`
- Sidebar: `apps/web/src/components/dashboard/sidebar.tsx`
- Email templates: `packages/email/src/templates/`
- Email layout: `packages/email/src/components/layout.tsx`
- Marketing page: `apps/web/src/app/(marketing)/page.tsx`
