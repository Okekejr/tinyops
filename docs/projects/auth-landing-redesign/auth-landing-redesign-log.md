# Auth + Landing Page Redesign Implementation Log

## Session: 2026-04-29 → 2026-04-30

### Starting Point
- Plan approved with zero findings across all severity levels after 2 review rounds
- Branch: feature/issue-38-phase-2-auth-landing

### Work Completed — All 6 Phases

#### Phase 1: Critical Blockers ✅
- Mobile slide-in nav with focus trap, escape key, scroll lock, reduced motion, focus return
- Forgot password flow: DB schema, 2 API routes, 2 pages (request + reset)
- Pricing CTAs wired: Free/Pro/Team → /signup?plan=X, Business → mailto
- OG meta tags: OpenGraph + Twitter summary card

#### Phase 2: Auth Craft ✅
- Shared (auth) layout with motion.div entrance, logo, tagline, aria-hidden
- Auth pages moved into (auth) route group, old files deleted
- Branded GitHub button (#24292f) with loading spinner + popup timeout hint
- Segmented password bar with relaxed gating (length-only, visual guidance for 4 checks)
- Enhanced error states: border-l-4, AlertCircle icon, role="alert", aria-live, recovery links
- GitHub-only account detection with specific error message
- callbackUrl sanitization (including protocol-relative URLs)
- Full accessibility: htmlFor/id, aria-label, aria-busy, expanded touch targets
- Copy changes: workspace language, softened error messages
- Plan parameter handling: badge + localStorage for onboarding

#### Phase 3: Content & Legal ✅
- Terms of Service page: 8 sections covering service description, beta status, data handling, authentication, liability
- Privacy Policy page: 7 sections covering data collection, storage, third parties, cookies, deletion

#### Phase 4: Landing Nav & Hero ✅ (incorporated into Phase 1 landing rewrite)
- Footer: dead links removed, Terms/Privacy/Docs added, status indicator
- Nav scroll border transition
- Hero headline: "Automated guardrails for your dev stack"
- Hero badge trimmed, secondary CTA as text link
- "Why" sentence added
- Hero code: pr-without-tests rule with line numbers + hover border
- Execution result card below YAML
- Skip-to-content link
- CopyButton on ExampleRules

#### Phase 5: Section Polish ✅ (incorporated into Phase 1 landing rewrite)
- Problem: emoji → Lucide icons (DollarSign, GitPullRequest, Database)
- How It Works: mono step numbers + connecting line + onboarding packs mention
- Integrations: fixed grid (2/3/5 cols) + coming soon row
- ExampleRules: ARIA tab/tabpanel roles
- Pricing: accent top border, comparison table (desktop-only), 3 integrations on Free
- FAQ: grouped (Product / Security & Billing), 2-column, aria-expanded, string openId
- ProductMetrics bar between Hero and Problem

#### Phase 6: Final QA ✅
- OAuth error recovery from searchParams (OAuthCallback, OAuthAccountNotLinked)
- Mobile pricing: comparison table hidden on mobile (hidden md:block)
- All Zap icons: aria-hidden="true"
- Inline email validation: aria-live="polite"

### Files Created (17)
- `packages/db/src/schema/password-reset-tokens.ts`
- `apps/web/src/lib/auth-constants.ts`
- `apps/web/src/app/(auth)/layout.tsx`
- `apps/web/src/app/(auth)/login/page.tsx`
- `apps/web/src/app/(auth)/signup/page.tsx`
- `apps/web/src/app/(auth)/forgot-password/page.tsx`
- `apps/web/src/app/(auth)/reset-password/page.tsx`
- `apps/web/src/app/api/auth/forgot-password/route.ts`
- `apps/web/src/app/api/auth/reset-password/route.ts`
- `apps/web/src/app/(marketing)/terms/page.tsx`
- `apps/web/src/app/(marketing)/privacy/page.tsx`
- `docs/projects/auth-landing-redesign/implementation-plan.md`
- `docs/projects/auth-landing-redesign/auth-landing-redesign-log.md`

### Files Modified (4)
- `apps/web/src/app/(marketing)/page.tsx` — complete rewrite
- `apps/web/src/app/layout.tsx` — OG meta tags
- `apps/web/src/lib/auth.ts` — password validation + GitHub-only detection
- `packages/db/src/schema/index.ts` — passwordResetTokens export

### Files Deleted (2)
- `apps/web/src/app/login/page.tsx` (moved to (auth) route group)
- `apps/web/src/app/signup/page.tsx` (moved to (auth) route group)

### Build Status
- `pnpm --filter @tinyops/db build` ✅
- `pnpm --filter @tinyops/web build` ✅

### Remaining
- Dashboard screenshot (Phase 3.4): Requires running the dev server with realistic data to capture
- DB migration: Requires DATABASE_URL to run `drizzle-kit generate` then `db:migrate`
- Lighthouse audit: Run after deployment to Vercel preview
