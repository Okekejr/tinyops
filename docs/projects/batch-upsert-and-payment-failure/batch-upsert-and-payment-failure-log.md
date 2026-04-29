# Batch Upsert & Payment Failure Handling — Implementation Log

## Session: 2026-04-29

### Starting Point
- Fresh implementation, no prior work
- Plan at v3 (passed 2 review loops)
- Branch: `feature/batch-upsert-and-payment-failure-handling`

### Work Completed — All 8 Phases

**Phase 1: Batch Upsert (#118)**
- Modified: `apps/api/src/modules/pr-health/pr-health.service.ts` — replaced N+1 sequential upsert with chunked `Promise.all` (chunk size 20) inside a transaction

**Phase 2: Database Schema**
- Modified: `packages/db/src/schema/organizations.ts` — added `integer` import, 4 new columns: `paymentStatus`, `paymentFailedAt`, `paymentFailAttempts`, `downgradeNotifiedAt`
- Modified: `packages/db/src/schema/rules.ts` — added 2 new columns: `disabledByDowngrade`, `previousMode`
- Modified: `packages/shared/src/types/user.ts` — added `PaymentStatus` type, updated `Organization` interface
- Generated: `packages/db/src/migrations/0016_unusual_mesmero.sql`

**Phase 3: Webhook Handlers**
- Modified: `apps/api/src/modules/billing/billing.service.ts` — complete rewrite with all webhook handlers, race condition guards, rule re-enablement, email helpers
- Modified: `apps/api/src/modules/billing/stripe-webhook.service.ts` — added `invoice.payment_succeeded` case

**Phase 4: Billing API & Shared Context**
- Modified: `apps/api/src/modules/billing/billing.controller.ts` — added `GET /status` and `POST /downgrade-notified`
- Modified: `apps/web/src/lib/api-client.ts` — added `getBillingStatus`, `createPortalSession`, `createCheckoutSession`, `markDowngradeNotified`
- Created: `apps/web/src/contexts/billing-status-context.tsx` — shared polling provider with adaptive interval
- Modified: `apps/web/src/app/(dashboard)/providers.tsx` — wrapped with `BillingStatusProvider`

**Phase 5: Email Notifications**
- Email helpers in billing.service.ts: `sendEmail`, `sendPaymentFailureEmail`, `sendDowngradeEmail`
- Created: `apps/api/src/workers/payment-failure-email.worker.ts` — BullMQ worker for day 3/7/12 emails
- Modified: `apps/api/src/worker-main.ts` — registered payment failure email worker

**Phase 6: Frontend Components**
- Created: `apps/web/src/lib/constants.ts` — `SUPPORT_EMAIL`
- Created: `apps/web/src/components/billing/payment-failure-banner.tsx` — 5-state banner with localStorage dismiss, role-awareness, adaptive aria-live
- Created: `apps/web/src/components/billing/payment-banner-slot.tsx` — client component for server layout, payment > freeze precedence
- Created: `apps/web/src/components/billing/grace-period-card.tsx` — billing tab payment issue card
- Created: `apps/web/src/components/billing/downgrade-modal.tsx` — one-time modal with strikethrough comparison, focus trap, role-aware CTAs
- Modified: `apps/web/src/app/(dashboard)/layout.tsx` — replaced ActiveFreezeBanner with PaymentBannerSlot + DowngradeModal
- Modified: `apps/web/src/app/(dashboard)/settings/page.tsx` — rewrote BillingTab with live data, added exceeded state to UsageMeter

**Phase 7: Recovery Flow**
- Created: `apps/web/src/components/billing/payment-recovery-form.tsx` — reactivation CTA with "What you'll get back" list
- Created: `apps/web/src/components/billing/recovery-confirmation.tsx` — post-checkout success with spring-animated check

**Phase 8: Retroactive Audit**
- Created: `apps/api/src/scripts/reconcile-payment-status.ts` — dry-run + --apply script with Stripe rate limiting

### Decisions Made
- Used `variant="primary"` not `"default"` — matched actual Button component variant types
- Used `c.was < 0` not `c.was === -1` to compare plan limits — avoids TS type narrowing issues
- Extracted `PaymentBannerSlot` to separate client component file (layout is a server component)
- BillingStatusProvider uses `useState` for interval (not `useRef`) so `usePoll` recreates its interval

### Issues Encountered
- Drizzle types stale after schema changes — needed `pnpm --filter @tinyops/db build` before API could compile
- Button variant type is `'primary'|'secondary'|'ghost'|'danger'`, not `'default'` — fixed
- PLAN_LIMITS free tier values are typed as literal numbers (1, 5, 100), not general `number` — comparison with -1 needed `< 0` pattern

### Commits
(none yet — awaiting explicit user instruction)

### Files Changed Summary
**Modified (10):**
- `apps/api/src/modules/pr-health/pr-health.service.ts`
- `apps/api/src/modules/billing/billing.service.ts`
- `apps/api/src/modules/billing/billing.controller.ts`
- `apps/api/src/modules/billing/stripe-webhook.service.ts`
- `apps/api/src/worker-main.ts`
- `packages/db/src/schema/organizations.ts`
- `packages/db/src/schema/rules.ts`
- `packages/shared/src/types/user.ts`
- `apps/web/src/app/(dashboard)/layout.tsx`
- `apps/web/src/app/(dashboard)/settings/page.tsx`
- `apps/web/src/app/(dashboard)/providers.tsx`
- `apps/web/src/lib/api-client.ts`

**Created (10):**
- `packages/db/src/migrations/0016_unusual_mesmero.sql`
- `apps/api/src/workers/payment-failure-email.worker.ts`
- `apps/api/src/scripts/reconcile-payment-status.ts`
- `apps/web/src/lib/constants.ts`
- `apps/web/src/contexts/billing-status-context.tsx`
- `apps/web/src/components/billing/payment-failure-banner.tsx`
- `apps/web/src/components/billing/payment-banner-slot.tsx`
- `apps/web/src/components/billing/grace-period-card.tsx`
- `apps/web/src/components/billing/downgrade-modal.tsx`
- `apps/web/src/components/billing/payment-recovery-form.tsx`
- `apps/web/src/components/billing/recovery-confirmation.tsx`
