## AI Context Summary

- **Purpose**: Fix dead footer links and restructure marketing footer to premium dev-tool standard
- **Use When**: Implementing issue #463 — dead links and missing routes in marketing footer
- **Key Components**: `marketing-footer.tsx`, footer link structure, social icons, hover interactions
- **Critical Dependencies**: lucide-react icons, tailwind design tokens, existing marketing routes
- **Common Patterns**: Footer link object restructure, icon-based social links, CSS micro-interactions
- **Related Files**: `apps/web/src/components/marketing/marketing-footer.tsx`, `apps/web/tailwind.config.ts`

# Fix Dead Links & Restructure Marketing Footer

## Skills To Be Used

- **manage-tests**: Use in Phase 3 for visual regression and link validation tests

## Overview

The marketing footer has two dead links (Blog → 404, Discord → `#`) that erode trust for a product selling operational reliability. This plan removes dead links, restructures the footer from 4 columns to 3 columns, moves social links to the bottom bar as icons (matching Vercel/PlanetScale patterns), adds premium hover micro-interactions, and ensures every link resolves to a real page.

## Current State Analysis

**File:** `apps/web/src/components/marketing/marketing-footer.tsx`

### Current footer structure (4 columns + logo):
- **Product**: Pricing (`/pricing` ✓), Changelog (`/changelog` ✓), Documentation (external ✓)
- **Resources**: Getting Started (external ✓ — duplicate of Documentation), API Reference (external ✓), Rule Templates (external ✓)
- **Company**: Blog (`/blog` ✗ 404), Terms of Service (`/terms` ✓), Privacy Policy (`/privacy` ✓)
- **Connect**: GitHub (external ✓), X/Twitter (external ✓), Discord (`#` ✗ dead)

### Key Discoveries:
- No `/blog` route exists anywhere in `apps/web/src/app/(marketing)/` — confirmed via file search
- No Discord server URL exists in the codebase — the `#` is a placeholder that was never filled
- "Getting Started" and "Documentation" both point to `https://docs.tinyops.cc` — redundant
- GitHub icon already imported (`lucide-react` v0.400.0) and used in bottom bar
- Bottom bar already has a GitHub icon link — the "Connect" column's GitHub text link is redundant
- Tailwind config has `content-tertiary`, `content-secondary`, `content-primary`, `accent`, `edge` tokens
- No Twitter/X icon in lucide-react v0.400.0 — will need a custom SVG or use the generic `Twitter` icon name

### Additional Discovery (from review loop):
- Nav (`marketing-nav.tsx:19`) links to `/#how-it-works` but NO `id="how-it-works"` exists on the homepage — this is a pre-existing dead anchor in the nav (separate issue)
- Homepage only has `id="features"` (confirmed at `page.tsx:44`)
- Footer must use label "Features" (not "How it Works") to avoid confusion with the nav's broken `/#how-it-works` anchor

## What We're NOT Doing

- Creating a `/blog` page or placeholder (no content exists; link will be added back when blog launches)
- Setting up a Discord server (out of scope for a bug fix)
- Redesigning the full footer layout/spacing (the grid, gradient accent, and spacing are already premium)
- Adding newsletter/email capture (separate feature, not in scope)
- Changing the Logo component or description text
- Fixing the nav's dead `/#how-it-works` link (pre-existing bug, will create separate issue)

## Implementation Approach

Single-phase implementation touching one file (`marketing-footer.tsx`). The changes are:
1. Restructure `footerLinks` to 3 columns: Product | Developers | Company
2. Remove dead links (Blog, Discord) and redundant link (Getting Started)
3. Move social links (GitHub, X) to the bottom bar as icons with proper touch targets
4. Add hover micro-interaction (`translate-x-0.5`) to all footer text links (with `inline-block` for transform support)
5. Keep status indicator as non-interactive display (no link until a real status page exists)
6. Add visual indicator for external links (ArrowUpRight icon)
7. Add "About" link to Company column for visual balance and trust signal

---

## Phase 1: Restructure Footer Links Object

### Overview
Remove dead/redundant links and reorganize into 3 focused columns following dev-tool industry conventions.

### Implementation:

#### 1. Update `footerLinks` object
**File**: `apps/web/src/components/marketing/marketing-footer.tsx`
**Changes**: Replace 4-column structure with 3-column structure

```typescript
interface FooterLink {
  label: string;
  href: string;
  external?: boolean;
}

const footerLinks: Record<string, FooterLink[]> = {
  Product: [
    { label: 'Pricing', href: '/pricing' },
    { label: 'Changelog', href: '/changelog' },
    { label: 'Features', href: '/#features' },
  ],
  Developers: [
    { label: 'Documentation', href: 'https://docs.tinyops.cc', external: true },
    { label: 'API Reference', href: 'https://docs.tinyops.cc/api', external: true },
    { label: 'Rule Templates', href: 'https://docs.tinyops.cc/templates', external: true },
  ],
  Company: [
    { label: 'About', href: '/' },
    { label: 'Terms of Service', href: '/terms' },
    { label: 'Privacy Policy', href: '/privacy' },
  ],
};
```

**Rationale per removal:**
- `Blog` → 404, no page exists — removed (add back when blog launches)
- `Discord` → `#` dead anchor — removed (add back with real invite URL)
- `Getting Started` → duplicate of `Documentation` (same URL) — removed
- `Connect` column → dissolved; social links move to bottom bar as icons

**Additions:**
- `Features` → links to `/#features` anchor on homepage (confirmed `id="features"` exists at `page.tsx:44`). Labeled "Features" (not "How it Works") to avoid confusion with nav's separate `/#how-it-works` anchor.
- `About` → links to `/` (homepage serves as the about page for now). Fills the Company column to 3 items for visual balance with other columns (3/3/3 pattern).

### Link Validation:
All remaining links verified to resolve:
| Link | Destination | Status |
|------|------------|--------|
| `/pricing` | `apps/web/src/app/(marketing)/pricing/page.tsx` | ✓ |
| `/changelog` | `apps/web/src/app/(marketing)/changelog/page.tsx` | ✓ |
| `/#features` | Homepage `<div id="features">` at `page.tsx:44` | ✓ |
| `/` | Homepage (`apps/web/src/app/(marketing)/page.tsx`) | ✓ |
| `https://docs.tinyops.cc` | External docs site | ✓ |
| `https://docs.tinyops.cc/api` | External docs API section | ✓ |
| `https://docs.tinyops.cc/templates` | External docs templates | ✓ |
| `/terms` | `apps/web/src/app/(marketing)/terms/page.tsx` | ✓ |
| `/privacy` | `apps/web/src/app/(marketing)/privacy/page.tsx` | ✓ |

---

## Phase 2: Move Social Links to Bottom Bar as Icons

### Overview
Replace the text-based "Connect" column with icon-based social links in the bottom bar, matching Vercel/PlanetScale footer patterns.

### Implementation:

#### 1. Add X/Twitter SVG icon
**File**: `apps/web/src/components/marketing/marketing-footer.tsx`
**Changes**: Add a custom X icon component (lucide-react v0.400.0 doesn't export a reliable X/Twitter icon)

```tsx
function XIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" className={className} aria-hidden="true">
      <path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z" />
    </svg>
  );
}
```

#### 2. Update bottom bar to include social icons
**File**: `apps/web/src/components/marketing/marketing-footer.tsx`
**Changes**: Replace single GitHub icon with a row of social icons (GitHub + X)

```tsx
{/* Bottom bar */}
<div className="flex flex-col md:flex-row items-center justify-between gap-4 pt-8 border-t border-edge/15">
  <div className="flex items-center gap-5 text-2xs text-content-tertiary">
    <span>&copy; {new Date().getFullYear()} TinyOps</span>
    <div className="flex items-center gap-1.5">
      <span className="flex h-1.5 w-1.5 rounded-full bg-accent" />
      <span>All systems operational</span>
    </div>
  </div>
  <nav aria-label="Social links" className="flex items-center gap-2">
    <a
      href="https://github.com/Okekejr/tinyops"
      target="_blank"
      rel="noopener noreferrer"
      className="flex items-center justify-center h-9 w-9 rounded-md text-content-tertiary hover:text-content-secondary hover:bg-surface-secondary/50 transition-colors"
    >
      <Github className="h-4 w-4" aria-hidden="true" />
      <span className="sr-only">GitHub</span>
    </a>
    <a
      href="https://x.com/tinyopscc"
      target="_blank"
      rel="noopener noreferrer"
      className="flex items-center justify-center h-9 w-9 rounded-md text-content-tertiary hover:text-content-secondary hover:bg-surface-secondary/50 transition-colors"
    >
      <XIcon className="h-4 w-4" />
      <span className="sr-only">X (Twitter)</span>
    </a>
  </nav>
</div>
```

**Key decisions:**
- Status indicator remains non-interactive (no link). Linking "All systems operational" to `/changelog` would mislead users into expecting uptime data — TinyOps sells operational reliability, so faking a status link undermines brand trust. Will add a real status page link when BetterStack/Instatus is configured.
- Copyright year uses `new Date().getFullYear()` to avoid annual staleness
- Social icons wrapped in `<nav aria-label="Social links">` for screen reader landmark
- Icon links have `h-9 w-9` container (36px) for proper touch targets (meets WCAG 2.5.5 minimum)
- Both icons now `h-4 w-4` for consistent optical weight (X icon was previously `h-3.5` but rendered at same size looks balanced when both are muted gray)
- `aria-hidden="true"` on decorative icons alongside `sr-only` text labels
- Subtle background hover (`hover:bg-surface-secondary/50`) on icon buttons for clear interaction affordance

---

## Phase 3: Add Premium Hover Micro-Interaction

### Overview
Add a subtle rightward translate on hover to footer links (Linear-style), making the footer feel alive and premium.

### Implementation:

#### 1. Update link className in the map renderer
**File**: `apps/web/src/components/marketing/marketing-footer.tsx`
**Changes**: Add `inline-block hover:translate-x-0.5 transition-[color,transform] duration-200` to footer link items

```tsx
// Internal links:
<Link
  href={link.href}
  className="inline-block text-xs text-content-tertiary hover:text-content-secondary hover:translate-x-0.5 transition-[color,transform] duration-200"
>
  {link.label}
</Link>

// External links:
<a
  href={link.href}
  target="_blank"
  rel="noopener noreferrer"
  className="inline-flex items-center gap-1.5 text-xs text-content-tertiary hover:text-content-secondary hover:translate-x-0.5 transition-[color,transform] duration-200"
>
  {link.label}
  <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
</a>
```

**Notes:**
- `inline-block` (internal) / `inline-flex` (external) required — CSS `transform` does not apply to inline elements
- `transition-[color,transform]` scopes the transition to only the two animated properties (avoids `transition-all` side effects)
- `duration-200` matches the site's light interaction pattern (FAQ toggle, card hover) — `duration-300` is for larger surfaces
- `translate-x-0.5` = 2px rightward shift — barely perceptible but creates directional movement
- External links use `inline-flex` to center the ArrowUpRight icon vertically with text

---

## Phase 4: Update Grid Layout for 3 Columns

### Overview
Adjust the CSS grid from 6-column to 5-column with an intermediate tablet breakpoint for smooth responsive behavior.

### Implementation:

#### 1. Update grid classes
**File**: `apps/web/src/components/marketing/marketing-footer.tsx`
**Changes**: Change grid to `grid-cols-2 sm:grid-cols-3 md:grid-cols-5` with responsive logo span

```tsx
<div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-8 md:gap-6 mb-14">
  {/* Logo + description */}
  <div className="col-span-2 sm:col-span-3 md:col-span-2">
    ...
  </div>
  {/* 3 link columns */}
</div>
```

**Rationale:**
- Mobile (`< 640px`): 2-column grid — link columns stack naturally in pairs
- Tablet (`640-767px`): 3-column grid — the 3 link columns sit side by side below the full-width logo
- Desktop (`768px+`): 5-column grid — logo spans 2, each link column gets 1 column
- The logo div uses `col-span-2 sm:col-span-3 md:col-span-2` to span full width on small/tablet, then 2 columns on desktop

---

## Phase 5: Differentiate Internal vs External Links

### Overview
External links open in a new tab with proper security attributes and a visual indicator (ArrowUpRight icon). Internal links use Next.js `<Link>`. This makes the footer feel considered rather than template-like, and sets clear user expectations about navigation behavior.

### Implementation:

#### 1. Import ArrowUpRight icon
**File**: `apps/web/src/components/marketing/marketing-footer.tsx`
**Changes**: Add `ArrowUpRight` to the lucide-react import

```typescript
import { Github, ArrowUpRight } from 'lucide-react';
```

#### 2. Update renderer to visually differentiate external links
**File**: `apps/web/src/components/marketing/marketing-footer.tsx`
**Changes**: External links get `<ArrowUpRight>` icon and `target="_blank"`; internal links use `<Link>`

```tsx
{links.map((link) => (
  <li key={link.label}>
    {link.external ? (
      <a
        href={link.href}
        target="_blank"
        rel="noopener noreferrer"
        className="inline-flex items-center gap-1.5 text-xs text-content-tertiary hover:text-content-secondary hover:translate-x-0.5 transition-[color,transform] duration-200"
      >
        {link.label}
        <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
      </a>
    ) : (
      <Link
        href={link.href}
        className="inline-block text-xs text-content-tertiary hover:text-content-secondary hover:translate-x-0.5 transition-[color,transform] duration-200"
      >
        {link.label}
      </Link>
    )}
  </li>
))}
```

**Rationale:**
- External links use `inline-flex` (not `inline-block`) to align the arrow icon
- `ArrowUpRight` at `h-3 w-3` (12px) is subtle but visible — industry standard signal for "leaves site"
- Internal links use `inline-block` (needed for `translate-x` transform to work on inline elements)
- `aria-hidden="true"` on the arrow since it's decorative (the link text is the accessible name)
- Type safety: `FooterLink` interface with `external?: boolean` means we use `link.external` directly (no `'external' in link` check needed)

---

## Complete Final File

The final `marketing-footer.tsx` after all phases (addresses all review findings):

```tsx
import Link from 'next/link';
import { Github, ArrowUpRight } from 'lucide-react';
import { Logo } from '@/components/brand/logo';

function XIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" className={className} aria-hidden="true">
      <path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z" />
    </svg>
  );
}

interface FooterLink {
  label: string;
  href: string;
  external?: boolean;
}

const footerLinks: Record<string, FooterLink[]> = {
  Product: [
    { label: 'Pricing', href: '/pricing' },
    { label: 'Changelog', href: '/changelog' },
    { label: 'Features', href: '/#features' },
  ],
  Developers: [
    { label: 'Documentation', href: 'https://docs.tinyops.cc', external: true },
    { label: 'API Reference', href: 'https://docs.tinyops.cc/api', external: true },
    { label: 'Rule Templates', href: 'https://docs.tinyops.cc/templates', external: true },
  ],
  Company: [
    { label: 'About', href: '/' },
    { label: 'Terms of Service', href: '/terms' },
    { label: 'Privacy Policy', href: '/privacy' },
  ],
};

export function MarketingFooter() {
  return (
    <footer className="relative border-t border-edge/20">
      {/* Gradient bar accent */}
      <div className="absolute top-0 left-0 right-0 h-px bg-gradient-to-r from-transparent via-accent/50 to-transparent" />

      <div className="max-w-6xl mx-auto px-6 py-16 md:py-20">
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-8 md:gap-6 mb-14">
          {/* Logo + description */}
          <div className="col-span-2 sm:col-span-3 md:col-span-2">
            <Logo size="sm" className="mb-4" />
            <p className="text-xs text-content-tertiary max-w-[240px] leading-relaxed">
              Policy enforcement and automation for engineering teams.
            </p>
          </div>

          {/* Link columns */}
          {Object.entries(footerLinks).map(([title, links]) => (
            <div key={title}>
              <h4 className="text-xs font-semibold text-content-primary mb-4 tracking-wide">
                {title}
              </h4>
              <ul className="space-y-2.5">
                {links.map((link) => (
                  <li key={link.label}>
                    {link.external ? (
                      <a
                        href={link.href}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 text-xs text-content-tertiary hover:text-content-secondary hover:translate-x-0.5 transition-[color,transform] duration-200"
                      >
                        {link.label}
                        <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
                      </a>
                    ) : (
                      <Link
                        href={link.href}
                        className="inline-block text-xs text-content-tertiary hover:text-content-secondary hover:translate-x-0.5 transition-[color,transform] duration-200"
                      >
                        {link.label}
                      </Link>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>

        {/* Bottom bar */}
        <div className="flex flex-col md:flex-row items-center justify-between gap-4 pt-8 border-t border-edge/15">
          <div className="flex items-center gap-5 text-2xs text-content-tertiary">
            <span>&copy; {new Date().getFullYear()} TinyOps</span>
            <div className="flex items-center gap-1.5">
              <span className="flex h-1.5 w-1.5 rounded-full bg-accent" />
              <span>All systems operational</span>
            </div>
          </div>
          <nav aria-label="Social links" className="flex items-center gap-2">
            <a
              href="https://github.com/Okekejr/tinyops"
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center justify-center h-9 w-9 rounded-md text-content-tertiary hover:text-content-secondary hover:bg-surface-secondary/50 transition-colors"
            >
              <Github className="h-4 w-4" aria-hidden="true" />
              <span className="sr-only">GitHub</span>
            </a>
            <a
              href="https://x.com/tinyopscc"
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center justify-center h-9 w-9 rounded-md text-content-tertiary hover:text-content-secondary hover:bg-surface-secondary/50 transition-colors"
            >
              <XIcon className="h-4 w-4" />
              <span className="sr-only">X (Twitter)</span>
            </a>
          </nav>
        </div>
      </div>
    </footer>
  );
}
```

---

## Tests (write alongside implementation — TDD):

### Unit Tests:

Since this is a presentational component with no business logic, tests focus on:

1. **Link validation test**: Verify all rendered links have valid `href` values (no `#`, no paths without corresponding routes)
2. **External link attributes**: Verify all external links have `target="_blank"` and `rel="noopener noreferrer"`
3. **Accessibility**: Verify all icon-only links have `sr-only` text labels
4. **Render test**: Component renders without errors

### Integration Tests:

1. **Route resolution**: Visit each internal link path (`/pricing`, `/changelog`, `/terms`, `/privacy`) and verify they don't 404
2. **Anchor link**: Verify `/#features` scrolls to the correct section on the homepage

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/web build` completes without errors
- [ ] `pnpm --filter @tinyops/web lint` passes
- [ ] TypeScript type checking passes
- [ ] No `href="#"` or `/blog` strings exist in the footer file

#### Manual Verification:
- [ ] Footer renders 3 link columns (Product, Developers, Company) on desktop — all 3/3/3 balanced
- [ ] Footer stacks properly at tablet (3 link cols below full-width logo)
- [ ] Footer collapses to 2-column grid on mobile
- [ ] All footer links navigate to real pages (no 404s)
- [ ] External links open in new tabs and show ArrowUpRight icon
- [ ] Hover on links shows subtle rightward shift + color change (animation works, not stuck)
- [ ] Social icons (GitHub, X) appear in bottom bar with proper touch targets (~36px)
- [ ] Social icons have hover color + background transition
- [ ] Status indicator ("All systems operational") is non-interactive display (not a link)
- [ ] Copyright year is dynamic (shows current year)
- [ ] Logo renders correctly
- [ ] Gradient accent line visible at top of footer
- [ ] "Features" link scrolls to features section when on homepage

---

## Performance Considerations

- No new dependencies added (X icon is inline SVG, ArrowUpRight is from existing lucide-react)
- `transition-[color,transform]` is scoped to only animated properties — no unintended repaints
- Removing one column reduces DOM nodes slightly
- No layout shift — footer height remains similar
- `new Date().getFullYear()` is a trivial runtime call, no SSR/hydration mismatch risk since it returns the same value on server and client within the same year

---

## Quality Rules Compliance (REQUIRED)

| Rule | Relevant? | How Satisfied |
|------|-----------|---------------|
| QR-001: No sequential loop updates | No | No DB operations |
| QR-002: All queries must have limits | No | No queries |
| QR-003: No raw parseInt | No | No parsing |
| QR-004: JSONB typed access | No | No JSONB |
| QR-005: Rate limiting fail closed | No | No rate limiting |
| QR-006: Dedup respects TTL | No | No dedup |
| QR-007: Token format validation | No | No tokens |
| QR-008: Public endpoint rate limiting | No | No endpoints |
| QR-009: Fire-and-forget error logging | No | No async operations |
| QR-010: Loops/waits must timeout | No | No loops |
| QR-011: Side-effects after commit | No | No DB operations |
| QR-012: No hardcoded enum strings | No | No business logic enums |
| QR-013: Centralized config | No | No env vars |
| QR-014: Distinct status values | No | No status fields |
| QR-015: Bulk-load before loop | No | No data loading |

This is a purely presentational frontend component change. No quality rules are applicable.

---

## ESLint Rules Compliance (REQUIRED)

No backend code is touched. Frontend linting (`next lint`) will catch any JSX/accessibility issues. The implementation uses standard React patterns and will pass lint.

---

## Changelog

**Include entry:** No
**Reason:** This is a minor bug fix (removing broken links) and footer restructure. It's a cosmetic/trust fix, not a user-facing feature or meaningful UX improvement that warrants a changelog card. Users won't notice "links were removed" — they'll just stop hitting 404s.

---

## Related Issues to Create

- **Nav dead anchor `/#how-it-works`**: The marketing nav (`marketing-nav.tsx:19`) links to `/#how-it-works` but no `id="how-it-works"` exists on the homepage. This is a pre-existing bug discovered during this review. Create a new GitHub issue to either add the anchor ID to the homepage or update the nav link.

## References

- Original issue: GitHub #463
- Footer file: `apps/web/src/components/marketing/marketing-footer.tsx`
- Nav file (for context): `apps/web/src/components/marketing/marketing-nav.tsx`
- Tailwind config: `apps/web/tailwind.config.ts`
- Homepage anchor verified: `apps/web/src/app/(marketing)/page.tsx:44` (`id="features"`)
- Valid routes confirmed: `/`, `/pricing`, `/changelog`, `/terms`, `/privacy`
- Design inspiration: Linear, Vercel, PlanetScale footer patterns (from UX review)
- Brand guide: Logo component at `apps/web/src/components/brand/logo.tsx`
