# PR Health Wedge Implementation Log

## Session: 2026-04-26

### Phase 1: Foundation — COMPLETE
- Modified: `packages/db/src/schema/rules.ts` — added `packId` column
- Created: `packages/db/src/schema/findings.ts` — alert deduplication table
- Modified: `packages/db/src/schema/index.ts` — exports findings
- Created: `packages/shared/src/constants/pr-health-pack.ts` — 5 rule templates, score weights
- Modified: `packages/shared/src/index.ts` — exports pr-health-pack
- Modified: `apps/api/src/modules/integrations/base.provider.ts` — `ProviderContext` type
- Modified: `apps/api/src/modules/integrations/integrations.service.ts` — `fetchData` uses `ProviderContext`
- Modified: `apps/api/src/modules/integrations/providers/github.provider.ts` — 3 new checks
- Modified: `apps/api/src/modules/rules/rules.service.ts` — pack methods
- Created: `apps/api/src/modules/pr-health/pr-health.service.ts`
- Created: `apps/api/src/modules/pr-health/pr-health.controller.ts`
- Created: `apps/api/src/modules/pr-health/pr-health.module.ts`
- Modified: `apps/api/src/app.module.ts` — registered PrHealthModule
- Modified: `apps/web/src/lib/api-client.ts` — 8 API methods
- Created: `apps/web/src/lib/pr-health.ts` — shared types
- Generated: `packages/db/src/migrations/0001_cool_betty_ross.sql`

### Phase 2: Onboarding — COMPLETE
- Modified: `apps/web/src/components/dashboard/sidebar.tsx` — PR Health nav item
- Created: `apps/web/src/components/pr-health/health-score-gauge.tsx` — radial SVG gauge
- Created: `apps/web/src/components/pr-health/scan-reveal.tsx` — progressive scan animation
- Created: `apps/web/src/components/pr-health/pack-preview.tsx` — rule pills grid
- Created: `apps/web/src/app/(dashboard)/pr-health/onboarding/page.tsx` — 4-screen flow
- Created: `apps/web/src/app/(dashboard)/dashboard/pr-health/page.tsx` — discovery + dashboard

### Phase 3: Dashboard Refinements — COMPLETE
- Created: `apps/web/src/components/pr-health/alert-card.tsx` — extracted alert component
- Created: `apps/web/src/components/pr-health/health-sparkline.tsx` — SVG sparkline
- Created: `apps/web/src/components/pr-health/rule-activity.tsx` — horizontal bar chart
- Created: `apps/web/src/components/pr-health/threshold-slider.tsx` — range slider
- Created: `apps/web/src/components/pr-health/rule-config-card.tsx` — collapsible card
- Created: `apps/web/src/app/(dashboard)/dashboard/pr-health/settings/page.tsx` — rule config
- Modified: `apps/web/src/app/(dashboard)/dashboard/pr-health/page.tsx` — sparkline + rule activity

### Phase 4: Notifications + Config — COMPLETE
- Created: `apps/web/src/components/pr-health/notification-bell.tsx` — bell with dropdown
- Created: `apps/api/src/modules/pr-health/pr-health-slack.service.ts` — Block Kit builder
- Modified: `apps/api/src/modules/pr-health/pr-health.service.ts` — `updateRuleThreshold`
- Modified: `apps/api/src/modules/pr-health/pr-health.controller.ts` — PUT threshold endpoint
- Modified: `apps/api/src/modules/pr-health/pr-health.module.ts` — registered Slack service
- Modified: `apps/web/src/lib/api-client.ts` — `updateRuleThreshold` method
- Modified: `apps/web/src/app/(dashboard)/dashboard/pr-health/page.tsx` — NotificationBell in header

### Phase 5: Expansion + Growth — COMPLETE
- Created: `apps/api/src/modules/pr-health/pr-health-digest.service.ts` — daily email digest service
- Created: `apps/api/src/workers/pr-health-digest.worker.ts` — BullMQ worker (daily 9am cron)
- Modified: `apps/api/src/worker-main.ts` — registered digest worker + SIGTERM cleanup
- Modified: `apps/api/src/modules/pr-health/pr-health.module.ts` — registered DigestService
- Created: `apps/web/src/components/pr-health/upgrade-banner.tsx` — multi-repo prompt (7d trigger)
- Created: `apps/web/src/components/pr-health/upgrade-modal.tsx` — plan comparison Free vs Pro
- Created: `apps/web/src/components/pr-health/team-invite-prompt.tsx` — contributor names (14d + 3 authors)
- Modified: `apps/web/src/components/pr-health/pack-preview.tsx` — "Notify me" for coming-soon rules
- Modified: `apps/web/src/app/(dashboard)/dashboard/pr-health/page.tsx` — integrated UpgradeBanner + TeamInvitePrompt

### Build Verification — ALL PHASES
- `@tinyops/shared` — clean
- `@tinyops/db` — clean
- `@tinyops/api` — clean
- `@tinyops/web` — clean

### Decisions Made
- Digest worker follows `log-retention.worker.ts` pattern (factory function, BullMQ cron)
- Digest sends plain text email via existing Resend/EmailProvider (HTML templates deferred)
- Digest queries findings table directly (not re-scanning GitHub)
- Upgrade banner uses localStorage dismissal with 7-day TTL
- Team invite prompt derives unique authors from findings array
- Upgrade modal is a standalone component (not wired to Stripe — pricing integration deferred)
- "Notify me" on pack-preview writes to localStorage (queried when rules ship)
- Digest worker wired into worker-main.ts alongside existing cleanup/rules workers

### Total Files Changed
- Created: 22 new files
- Modified: 13 existing files
- Generated: 1 migration

### All Implementation Complete
All 5 phases of the PR Health Wedge are implemented and building clean.
