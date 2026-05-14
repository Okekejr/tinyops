# Documentation Site Implementation Log

## Session: 2026-04-30

### Work Completed
- Phase 1+2: Scaffold + Theme complete
  - Created: `apps/docs/` workspace with all config files
  - Created: package.json, next.config.mjs, tsconfig.json, globals.css, layout.tsx, page.tsx, mdx-components.tsx
  - Created: Logo component ported from web app with cn utility
  - Created: All 30 placeholder MDX content files across 5 sections
  - Created: All 5 _meta.ts sidebar navigation files
  - Created: not-found.tsx for 404 handling

### Decisions Made
- **Nextra 4.5.1** (not 4.6.1) — 4.6.x has a Zod 4 schema validation bug where `LayoutPropsSchema.safeParse(themeConfig)` fails because `children` is destructured out before validation but the schema requires it as non-optional. 4.5.1 works correctly.
- **Next.js 16** (not 14) — Nextra 4.x uses Tailwind v4 internally and React Compiler. Next.js 14 is incompatible (build timeouts, CSS processing failures). Next.js 16.2.4 + React 19 works correctly. The docs app is a separate workspace so this doesn't affect the web app on Next.js 14.
- **Tailwind v4** via Nextra's own CSS — instead of configuring Tailwind v3 separately, we import `nextra-theme-docs/style.css` (which includes Tailwind v4 internally) and add custom CSS overrides in globals.css. No separate postcss.config or tailwind.config needed for the theme — Nextra handles it.
- **Simplified _meta.ts** — removed `type: 'page'`, separator, and external link entries from root _meta.ts to avoid Zod validation issues. These can be added back incrementally once confirmed working.
- **CSS directly in layout.tsx** — `import 'nextra-theme-docs/style.css'` in layout.tsx, matching the official Nextra example pattern.

### Issues Encountered
- `next build --webpack` flag doesn't exist on Next.js 14 → removed flag
- Tailwind v3 `@tailwind base/components/utilities` incompatible with nextra-theme-docs CSS (built with Tailwind v4) → switched to Tailwind v4 import pattern
- `mdx/types` module not found → simplified mdx-components.tsx to re-export from nextra-theme-docs
- Nextra 4.6.1 `LayoutPropsSchema.safeParse` Zod error "expected nonoptional, received undefined → at children" → downgraded to 4.5.1

### Build Verification
- `pnpm --filter @tinyops/docs build` ✅ (compiles + Pagefind indexes 31 pages)
- Dev server on localhost:3002 ✅ (all routes return 200)
- Pagefind search index generated ✅ (163 words indexed)

### Next Steps
- Phase 4: Content migration — expand placeholder MDX with real content from existing docs page
- Phase 5: Content expansion — write integration guides, feature docs, API reference
- Phase 6: Landing page polish, 404 page, favicon
- Phase 7: Vercel deployment configuration
- Phase 8: Link everything and redirect old /docs page

---

## Phase 3: Custom MDX Components — 2026-04-30

### Work Completed
- Created: `apps/docs/src/components/api-endpoint.tsx` — color-coded method badge, mono path, auth indicator
- Created: `apps/docs/src/components/integration-badge.tsx` — inline provider pill with color coding
- Added CSS for both components to globals.css (`.api-endpoint`, `.api-method`, `.method-*`, `.integration-badge`, `.badge-*`)
- Updated mdx-components.tsx to register ApiEndpoint + IntegrationBadge globally
- Updated `api/authentication.mdx` with real ApiEndpoint usage as verification
- Verified: Nextra built-in components (Cards, Callout, Steps, Tabs, FileTree, code blocks with `filename`) all work without custom code

### Decisions Made
- **CSS classes over Tailwind utilities** for custom components — since Nextra uses Tailwind v4 with `x:` prefix internally, custom components use plain CSS classes defined in globals.css instead of Tailwind utilities to avoid prefix confusion
- **Inline color values for method badges** — using raw RGB values (e.g., `rgb(96 165 250 / 0.1)` for GET blue) rather than Tailwind color tokens since the docs app doesn't have a separate Tailwind config

### Build Verification
- Build passes with custom components ✅
- ApiEndpoint renders with method colors, path, auth badge ✅
- Callout renders correctly ✅
- All 33 pages generate statically ✅

---

## Phase 4: Content Migration — 2026-04-30

### Work Completed
- **Getting Started** (3 pages): Fully written with Steps, Callout, Tabs, Cards, code examples
  - quickstart.mdx: 4-step guide (create account, connect, create rule, test)
  - connect-integration.mdx: Provider-specific auth flows with tabbed UI
  - create-first-rule.mdx: Step-by-step rule building with annotated YAML, templates table, mode comparison
- **Rule Reference** (5 pages): Fully written from actual codebase schemas
  - yaml-syntax.mdx: Complete schema reference with field tables and annotated examples
  - triggers.mdx: All 3 trigger types (schedule, webhook, poll) with format tables and examples
  - conditions.mdx: All 12 operators with descriptions, provider checks, tabbed examples
  - actions.mdx: Per-provider methods with param tables and YAML examples
  - template-variables.mdx: All 5 variables with context table and usage examples
- **API** (1 page updated): authentication.mdx with real ApiEndpoint component usage

### Issues Encountered
- MDX treats bare `<` and `>` as JSX tags. Fixed `>=` and `<=` in conditions.mdx and `<number><unit>` in triggers.mdx
- Content agent wrote good content but needed manual fixes for MDX-incompatible characters

### Build Verification
- All 33 pages generate statically ✅
- Pagefind indexes 696 words (up from 163 placeholder words) ✅
- No compilation errors ✅

### Next Steps
- Phase 5: Content expansion (integrations, features, API reference)
- Phase 6: Landing page polish
- Phase 7: Vercel deployment
- Phase 8: Link/redirect old docs

---

## Phase 5: Content Expansion — 2026-04-30

### Work Completed
- **Integrations** (5 pages): github.mdx (9 checks, 4 actions, 3 examples), vercel.mdx (6 checks, 2 actions, 3 examples), supabase.mdx (2 checks, 0 actions, 2 examples), slack.mdx (1 check, 3 actions, 3 examples), email.mdx (0 checks, 1 action, 3 examples)
- **Features** (10 pages): pr-health-pack, cost-guard, deploy-safety, policies (enforcement levels, circuit breaker, 6 templates), simulation-mode (shadow counters, plan thresholds), webhooks (HMAC, idempotency, delivery logs), dashboard-analytics, schedules (cron, poll, guards, freeze windows), approvals (72h expiry, atomic transitions), audit-log (resilient writes, DLQ)
- **API Reference** (6 pages): rules (16 endpoints), policies (14 endpoints), executions (2 endpoints), integrations (14 endpoints), webhooks-api (1 endpoint, HMAC docs), rate-limits (per-plan limits table, headers)

### Research Done
- Extracted exact check names, action methods, and params from all 5 provider files
- Extracted feature details from PR Health, Cost Guard, Deploy Safety pack constants
- Extracted policy enforcement logic, circuit breaker params, approval workflow from service files
- Extracted all API controller routes, methods, params, and role requirements

### Build Verification
- 33/33 pages generate statically ✅
- Pagefind indexes 1437 words (up from 696) ✅
- All spot-checked pages return 200 ✅
- Zero compilation errors ✅

---

## Phase 6: Landing Page & Navigation Polish — 2026-04-30

### Work Completed
- Enhanced landing page (index.mdx): Added "Quick example" YAML section, "Core resources" cards, "Integrations" section with 5-provider card grid, help Callout
- Updated layout.tsx: Added OpenGraph meta (og:title, og:description, twitter:card), metadataBase for docs.tinyops.cc, faviconGlyph
- Branded 404 page (not-found.tsx): Logo, title, description, "Back to docs" primary CTA, "Quickstart guide" secondary link
- Dashboard CTA button: Styled `.dashboard-cta` in navbar with emerald accent
- Footer: Styled `.footer-content` / `.footer-links` with subtle gray colors and hover states

### Build Verification
- 33/33 pages generate ✅
- Landing page sections render (What you can build, Quick example, Core resources, Integrations) ✅
- 404 page renders with branding ✅
- OpenGraph meta present (og:title, og:description) ✅
- Dashboard CTA button renders in navbar ✅
- Footer renders with Home/Pricing/Dashboard links ✅

---

## Phase 7: Vercel Deployment Config — 2026-04-30

### Work Completed
- Created: `apps/docs/vercel.json` with build + pagefind chained command
- Verified: `pnpm turbo build --filter=@tinyops/docs` succeeds (33/33 pages, Turbo cache works)
- Verified: Pagefind runs both via postbuild (Turbo) and via explicit chained command in vercel.json
- Verified: Web app (`@tinyops/web`) still builds with no regressions
- turbo.json: No changes needed (existing build config covers Next.js outputs)

### Manual Steps Remaining (for user to do)
1. Vercel dashboard: Add new project, import monorepo, root directory `apps/docs`
2. Domain: Add `docs.tinyops.cc` in Vercel project settings
3. DNS: Add CNAME record `docs` → `cname.vercel-dns.com` in GoDaddy
4. Wait for SSL cert provisioning (automatic)

### Build Verification
- `pnpm turbo build --filter=@tinyops/docs` ✅ (33/33 pages + Pagefind 1443 words)
- Full chained Vercel command simulation ✅
- Web app build no regression ✅

---

## Phase 8: Link Everything & Remove Old Docs Page — 2026-04-30

### Work Completed
- Updated marketing page (page.tsx): 3 /docs references → docs.tinyops.cc (navLinks, footer, hero CTA)
- Updated CTA banner (cta-banner.tsx): /docs → docs.tinyops.cc
- Replaced old docs page with redirect: `redirect('https://docs.tinyops.cc')`
- Added next.config.js redirects: /docs and /docs/:path* → docs.tinyops.cc (permanent)
- Added Docs link to dashboard sidebar: BookOpen icon, above Sign out button (both collapsed and expanded states)

### Files Modified
- `apps/web/src/app/(marketing)/page.tsx` — 3 link updates
- `apps/web/src/components/marketing/cta-banner.tsx` — 1 link update
- `apps/web/src/app/(marketing)/docs/page.tsx` — replaced with redirect
- `apps/web/next.config.js` — added redirects()
- `apps/web/src/components/dashboard/sidebar.tsx` — added Docs link + BookOpen import

### Build Verification
- Web app compiles successfully ✅
- Docs app compiles successfully ✅
- Zero remaining `/docs` href references in web app ✅
- All 4 original /docs links updated to docs.tinyops.cc ✅

---

## Implementation Complete — 2026-04-30

All 8 phases implemented:
1. ✅ Nextra 4.5.1 scaffold (Next.js 16 + React 19)
2. ✅ TinyOps brand theme (dark mode, emerald accent, Geist fonts)
3. ✅ Custom MDX components (ApiEndpoint, IntegrationBadge)
4. ✅ Content migration (Getting Started 3p, Rule Reference 5p)
5. ✅ Content expansion (Integrations 5p, Features 10p, API 6p)
6. ✅ Landing page, 404, meta, navbar CTA, footer
7. ✅ Vercel deployment config (vercel.json + Pagefind)
8. ✅ Link updates + redirects + sidebar docs link

Total: 31 content pages, 33 static HTML pages, 1443 words indexed by Pagefind
