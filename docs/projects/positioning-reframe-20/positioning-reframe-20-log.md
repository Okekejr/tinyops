# Positioning Reframe Implementation Log

## Session: 2026-05-14

### Work Completed

- Phase 1: Landing page copy reframe (all 9 components)
  - Modified: `apps/web/src/components/marketing/interactive-hero.tsx` (Protection → Monitoring)
  - Modified: `apps/web/src/components/marketing/hero-section.tsx` (new headline + subheading)
  - Modified: `apps/web/src/components/marketing/scroll-features.tsx` (heading + all 6 descriptions)
  - Modified: `apps/web/src/components/marketing/before-after.tsx` (heading)
  - Modified: `apps/web/src/components/marketing/bento-protect.tsx` (label + heading)
  - Modified: `apps/web/src/components/marketing/section-automate.tsx` (label + heading + description)
  - Modified: `apps/web/src/components/marketing/bento-govern.tsx` (heading)
  - Modified: `apps/web/src/components/marketing/optimize-cards.tsx` (label + heading + new description)
  - Modified: `apps/web/src/components/marketing/cta-banner.tsx` (heading + subheading)

- Phase 2: Pricing page restructure
  - Modified: `apps/web/src/lib/pricing-data.ts` (all 4 plan descriptions, free highlights)
  - Modified: `apps/web/src/app/(marketing)/pricing/page.tsx` (free tier hero card, 3-col paid grid, platform status indicator, inline Pro badge, feature matrix highlight shift, trust stats)
  - Created: `apps/web/src/app/(marketing)/pricing/providers.tsx` (extracted client provider)
  - Modified: `apps/web/src/app/(marketing)/pricing/layout.tsx` (server component with metadata)

- Phase 3: Metadata and SEO
  - Modified: `apps/web/src/app/(marketing)/page.tsx` (homepage metadata)
  - Modified: `apps/web/src/app/layout.tsx` (root layout metadata — title, OG, twitter)
  - Modified: `apps/web/src/app/(marketing)/waitlist/page.tsx` (waitlist metadata)
  - Modified: `apps/web/src/components/marketing/waitlist-hero.tsx` (hero heading)
  - Modified: `apps/web/src/components/marketing/waitlist-form.tsx` (share text)
  - Modified: `apps/docs/src/content/index.mdx` (docs overview)

### Verification
- `pnpm --filter @tinyops/web build` — passes
- `pnpm --filter @tinyops/web lint` — passes (only pre-existing warnings)
- Zero "guardrails" references remain in `apps/web/src/`
- Zero "workflow engine" references in `apps/web/src/`
- InteractiveHero sections: "Monitoring" + "Enforcement" (no "Protection")

### Decisions Made
- Pricing layout refactored to server component (metadata export requires it) with client provider extracted to `providers.tsx`
- Waitlist hero/form copy updated to match new positioning (not touching flow/functionality)
- Em-dash in waitlist-form share text replaced with regular dash to comply with brand rules

### Next Steps
- Pending user instruction to commit
- Changelog entry to be generated
