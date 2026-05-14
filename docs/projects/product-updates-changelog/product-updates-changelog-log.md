# Product Updates Changelog Implementation Log

## Session: 2026-05-04

### Work Completed
- Phase 1: MDX Infrastructure + Public Changelog (all 10 sub-tasks)
  - Installed dependencies: gray-matter, remark, remark-html, rehype-sanitize, server-only
  - Created `apps/web/content/updates/` with 5 seed entries (all verified against real features)
  - Created `apps/web/src/lib/changelog-types.ts` (shared types for client/server)
  - Created `apps/web/src/lib/changelog.ts` (server-only data library with Zod validation, `import 'server-only'`)
  - Created `apps/web/src/components/changelog/category-badge.tsx` (cva variants per category)
  - Created `apps/web/src/components/changelog/category-filter.tsx` (ARIA tablist, Cmd+K, URL state)
  - Created `apps/web/src/components/changelog/changelog-entry.tsx` (timeline dots, hash scroll highlight)
  - Created `apps/web/src/components/changelog/changelog-timeline.tsx` (monthly grouping, load more)
  - Created `apps/web/src/components/changelog/changelog-page-client.tsx` (full client component with nav/footer)
  - Created `apps/web/src/app/(marketing)/changelog/page.tsx` (server component, force-static)
  - Created `apps/web/src/app/(marketing)/changelog/rss.xml/route.ts` (RSS 2.0, force-static)
  - Added GSAPScrollProgress to `gsap-animations.tsx` (vertical scroll-progress with scrub)
  - Added "Changelog" to marketing footer links

### Files Created
- `apps/web/content/updates/2026-04-27-shadow-mode-rules.md`
- `apps/web/content/updates/2026-04-20-deploy-safety-health-checks.md`
- `apps/web/content/updates/2026-04-15-freeze-windows.md`
- `apps/web/content/updates/2026-04-08-slack-notifications.md`
- `apps/web/content/updates/2026-04-01-cost-guard-alerts.md`
- `apps/web/src/lib/changelog-types.ts`
- `apps/web/src/lib/changelog.ts`
- `apps/web/src/components/changelog/category-badge.tsx`
- `apps/web/src/components/changelog/category-filter.tsx`
- `apps/web/src/components/changelog/changelog-entry.tsx`
- `apps/web/src/components/changelog/changelog-timeline.tsx`
- `apps/web/src/components/changelog/changelog-page-client.tsx`
- `apps/web/src/app/(marketing)/changelog/page.tsx`
- `apps/web/src/app/(marketing)/changelog/rss.xml/route.ts`

### Files Modified
- `apps/web/package.json` (new dependencies)
- `apps/web/src/components/motion/gsap-animations.tsx` (added GSAPScrollProgress)
- `apps/web/src/app/(marketing)/page.tsx` (added Changelog to footer links)
- `pnpm-lock.yaml` (lockfile update)

### Issues Encountered
- gray-matter parses YAML dates as JS Date objects, not strings. Zod validation failed. Fixed by converting Date objects to ISO strings before validation.
- GSAPScrollProgress needed optional children prop (timeline line has no child content). Fixed in component definition.
- Pre-existing type error in protection-score.tsx (shared package needed rebuild). Not caused by changelog changes.

### Decisions Made
- Used `remark-html` with `{ sanitize: true }` instead of separate `rehype-sanitize` pipeline step. Same effect, simpler API.
- Duplicated Nav/Footer inline in changelog-page-client.tsx per plan (Phase 1 isolation). Extraction tracked as Phase 3 prerequisite.
- Used `useSearchParams` for client-side filtering instead of server-side filtering (plan specified both; client-side is simpler with force-static).

### Verification
- `pnpm --filter @tinyops/web build`: PASSED (static generation works, /changelog and /changelog/rss.xml both generated)
- `pnpm --filter @tinyops/web lint`: PASSED (0 errors)
- TypeScript compilation: PASSED

---

- Phase 2: Dashboard Integration (all 6 sub-tasks)
  - Created `apps/web/src/app/api/changelog/latest/route.ts` (static route handler, returns latest entry JSON)
  - Created `apps/web/src/hooks/use-changelog-status.ts` (localStorage-based unread tracking)
  - Created `apps/web/src/components/dashboard/announcement-banner.tsx` (Sparkles icon, feature link, dismiss, ARIA role="status")
  - Integrated AnnouncementBanner into dashboard/page.tsx (between sticky header and ScopeBadge)
  - Added "What's New" link with Sparkles icon + unread dot to sidebar footer (both expanded and collapsed states)

### Phase 2 Files Created
- `apps/web/src/app/api/changelog/latest/route.ts`
- `apps/web/src/hooks/use-changelog-status.ts`
- `apps/web/src/components/dashboard/announcement-banner.tsx`

### Phase 2 Files Modified
- `apps/web/src/app/(dashboard)/dashboard/page.tsx` (added AnnouncementBanner import and placement)
- `apps/web/src/components/dashboard/sidebar.tsx` (added Sparkles import, useChangelogStatus, What's New link in footer)

### Phase 2 Issues Encountered
- ESLint custom rule `no-restricted-syntax` blocks empty `.catch(() => {})`. Codebase convention is `.catch(() => void 0)` with `// intentional:` comment.

### Phase 2 Verification
- `pnpm --filter @tinyops/web build`: PASSED (3 static routes: /api/changelog/latest, /changelog, /changelog/rss.xml)
- `pnpm --filter @tinyops/web lint`: PASSED (0 errors)
- TypeScript compilation: PASSED

---

- Phase 3: Landing Page Section (all 6 sub-tasks)
  - Extracted Nav into `apps/web/src/components/marketing/marketing-nav.tsx` (shared, with active state detection)
  - Extracted Footer into `apps/web/src/components/marketing/marketing-footer.tsx` (shared, includes Changelog link)
  - Refactored `(marketing)/page.tsx` to use shared MarketingNav + MarketingFooter (removed ~150 lines of inline nav/footer code)
  - Updated `changelog-page-client.tsx` to use shared MarketingNav + MarketingFooter (removed duplicated nav/footer)
  - Created `apps/web/src/app/api/changelog/highlighted/route.ts` (static, returns top 3 highlighted entries)
  - Created `apps/web/src/components/marketing/landing-updates.tsx` (bento grid, skeleton loading, 60-day auto-hide)
  - Integrated LandingUpdates between SecuritySection and HowItWorks in marketing page
  - Added "Changelog" to navLinks on marketing page

### Phase 3 Files Created
- `apps/web/src/components/marketing/marketing-nav.tsx`
- `apps/web/src/components/marketing/marketing-footer.tsx`
- `apps/web/src/components/marketing/landing-updates.tsx`
- `apps/web/src/app/api/changelog/highlighted/route.ts`

### Phase 3 Files Modified
- `apps/web/src/app/(marketing)/page.tsx` (replaced inline nav/footer with shared components, added LandingUpdates, added Changelog to navLinks)
- `apps/web/src/components/changelog/changelog-page-client.tsx` (replaced inline nav/footer with shared components, simplified significantly)

### Phase 3 Verification
- `pnpm --filter @tinyops/web build`: PASSED (4 static routes: /api/changelog/highlighted, /api/changelog/latest, /changelog, /changelog/rss.xml)
- Zero errors, zero type errors

---

- Phase 4: Communication Layer (all 6 sub-tasks)
  - Created `packages/email/src/templates/product-update.tsx` (email template with Layout, DataCard, CtaButton)
  - Registered template in `packages/email/src/index.ts` (import, export, type, templates record)
  - Added `product_updates` category to `apps/api/src/modules/notifications/constants.ts` (DEFAULT_PREFERENCES)
  - Added `product_updates` category to `apps/web/src/app/(dashboard)/notifications/page.tsx` (CATEGORIES array)
  - Created `apps/web/src/components/dashboard/feature-callout.tsx` (inline announcement, localStorage dismissal, 30-day TTL)
  - Integrated FeatureCallout into Rules page (shadow mode)
  - Integrated FeatureCallout into Deploy Safety page (health checks)
  - Integrated FeatureCallout into Schedules page (freeze windows)

### Phase 4 Files Created
- `packages/email/src/templates/product-update.tsx`
- `apps/web/src/components/dashboard/feature-callout.tsx`

### Phase 4 Files Modified
- `packages/email/src/index.ts` (registered ProductUpdate template)
- `apps/api/src/modules/notifications/constants.ts` (added product_updates to DEFAULT_PREFERENCES)
- `apps/web/src/app/(dashboard)/notifications/page.tsx` (added product_updates to CATEGORIES)
- `apps/web/src/app/(dashboard)/rules/page.tsx` (added FeatureCallout for shadow mode)
- `apps/web/src/app/(dashboard)/dashboard/deploy-safety/page.tsx` (added FeatureCallout for health checks)
- `apps/web/src/app/(dashboard)/schedules/page.tsx` (added FeatureCallout for freeze windows)

### Phase 4 Verification
- `pnpm --filter @tinyops/email build`: PASSED
- `pnpm --filter @tinyops/shared build`: PASSED
- `pnpm --filter @tinyops/web build`: PASSED (0 errors, 0 type errors)

### Implementation Complete
All 4 phases implemented. Nothing committed or pushed.
