# Stripe Webhook Org ID Fix (#334) Implementation Log

## Session: 2026-05-07

### Work Completed
- Phase 0: Database index migration on `organizations.stripe_customer_id`
  - Modified: `packages/db/src/schema/organizations.ts` (added index)
  - Created: `packages/db/src/migrations/0043_great_longshot.sql`
- Phase 1: Core bug fix — org ID resolution via DB lookup
  - Created: `apps/api/src/modules/billing/billing.constants.ts`
  - Modified: `apps/api/src/modules/billing/stripe-webhook.service.ts` (resolveOrgFromCustomer cache, fixed updateLastProcessedAt, removed duplicate call from processEventWithDedup, added getFallbackCount/incrementFallbackCount)
  - Modified: `apps/api/src/modules/billing/billing.service.ts` (added resolveOrgIdByCustomerId)
  - Modified: `apps/api/src/modules/billing/stripe-webhook.service.test.ts` (updated broken test, added new tests, 4th constructor param)
- Phase 2: Belt-and-suspenders — BillingService handler updates
  - Modified: `apps/api/src/modules/billing/billing.service.ts` (injected Redis, added refreshLastProcessedKey, called from all handlers + sync)
- Phase 3: Frontend — BillingSyncStatus fix
  - Modified: `apps/web/src/components/billing/billing-sync-status.tsx` (complete rewrite: usePoll, plan-aware threshold, button, aria, scroll-to-activity)
  - Modified: `apps/web/src/components/billing/billing-activity-log.tsx` (added id, updated sync message)
  - Modified: `apps/web/src/components/settings/billing-tab.tsx` (pass billingInterval prop)
  - Modified: `apps/web/src/lib/api-client.ts` (typed getWebhookStatus)
  - Modified: `packages/shared/src/types/enforcement-health.ts` (extended BillingHealthResponse, added BillingWebhookStatus)
- Phase 4: Billing Health Card & Dashboard Integration
  - Created: `apps/web/src/components/dashboard/billing-health-card.tsx`
  - Created: `apps/web/src/components/billing/billing-sparkline.tsx`
  - Modified: `apps/web/src/app/(dashboard)/dashboard/page.tsx` (imported + rendered BillingHealthCard)
  - Modified: `apps/api/src/modules/billing/billing.controller.ts` (extended health endpoint)
  - Modified: `apps/api/src/modules/billing/billing.service.ts` (added getBillingEventSparkline)
- Phase 5: Command Palette integration
  - Modified: `apps/web/src/components/command-palette/command-palette.tsx` (added HeartPulse icon, "View billing health" command)

### Commits
- (none yet — awaiting user instruction)

### Decisions Made
- Used `null` for billingInterval prop initially — default 7-day threshold is much better than old 48h, full implementation can follow
- Kept `incrementFallbackCount` logging at thresholds (5, 20, 50) via log.error instead of system.degraded (requires orgId)
- First test timeout was pre-existing cold-start flakiness, not caused by changes — confirmed by running original code

### Issues Encountered
- Smart quote character in `doesn't` caused JSX parse error → fixed with double-quoted string
- Shared package types not visible until `pnpm --filter @tinyops/shared build` → resolved

### Verification
- All 25 webhook service tests pass
- Zero billing-related TypeScript errors in frontend (after shared build)
- Zero billing-related TypeScript errors in API (pre-existing errors in other modules unrelated)

### Next Steps
- Awaiting user instruction to commit and push
