# Fix Dead Footer Links #463 — Implementation Log

## Session: 2026-05-13

### Work Completed
- Phase 1-5: Implemented all phases in a single pass (one file change)
- Modified: `apps/web/src/components/marketing/marketing-footer.tsx`

### Changes Made
- Removed dead Blog link (`/blog` → 404)
- Removed dead Discord link (`#` → no-op)
- Removed duplicate "Getting Started" link (same URL as Documentation)
- Dissolved "Connect" column, moved social links to bottom bar as icons
- Renamed "Resources" → "Developers"
- Restructured to 3 columns: Product | Developers | Company (3/3/3 balanced)
- Added "About" link to Company column (links to homepage)
- Added "Features" link to Product column (links to `/#features`)
- Added ArrowUpRight icon on external links for visual differentiation
- Added `inline-block`/`inline-flex` for hover translate-x to work
- Used `transition-[color,transform] duration-200` (scoped, consistent with site)
- Made social icons proper touch targets (h-9 w-9 = 36px)
- Added `aria-hidden` on decorative icons, `sr-only` on icon links
- Wrapped social in `<nav aria-label="Social links">`
- Made copyright year dynamic (`new Date().getFullYear()`)
- Status indicator kept as non-interactive display (not a link)

### Verification
- TypeScript: No errors in marketing-footer.tsx (1 pre-existing error in unrelated route.ts)
- Dead links: Zero `href: '#'` or `/blog` in the file
- Build: Pre-existing error in `notify-interest/route.ts` blocks full build (not our code)

### Decisions Made
- Used "Features" label (not "How it Works") because nav has a broken `/#how-it-works` anchor — avoids confusion
- Status indicator is NOT a link (linking to /changelog would mislead users expecting uptime data)
- Both social icons at h-4 w-4 (not h-3.5 for X) for consistent optical weight at muted gray
- gap-1.5 between external link text and ArrowUpRight icon
- gap-2 between social icon buttons

### Issues Encountered
- Pre-existing build error: `notifyInterest` not exported from `@tinyops/db` — unrelated to our change
- Nav has a dead `/#how-it-works` anchor (no `id="how-it-works"` on homepage) — separate issue to create

### Next Steps
- Create GitHub issue for nav's dead `/#how-it-works` anchor
- Commit and push when instructed
- Create PR to main
