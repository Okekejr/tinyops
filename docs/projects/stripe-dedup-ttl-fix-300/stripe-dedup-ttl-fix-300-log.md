# Stripe Dedup TTL Fix Implementation Log

## Session: 2026-05-05

### Work Completed
- Phase 1: Fixed TTL-aware eviction in `stripe-webhook.service.ts`
  - Changed `FALLBACK_DEDUP_TTL_MS` from 1h to 24h
  - Extracted `tryFallbackDedup()` — checks TTL on lookup, removes expired entries
  - Extracted `evictExpiredOrOldest()` — batch-evicts up to 100 expired entries before FIFO
  - Refactored `tryMarkProcessed()` to use the new helpers
- Phase 2: Added system.degraded/recovered events for dedup fallback mode
  - Injected `EventEmitter2` (third constructor param)
  - Added `dedupMode` tracking with proper initialization (based on Redis availability)
  - Emits `system.degraded` on Redis failure (throttled to 60s)
  - Emits `system.recovered` when Redis comes back
  - Created `apps/api/src/common/health-registry.ts` (avoids circular dependency)
  - Updated `system-health.controller.ts` to include `dedup.mode` in response
  - Updated `packages/shared/src/types/system-health.ts` with optional `dedup` field
  - Updated all 10 test instantiations to pass mock EventEmitter2
- Phase 3: Defense-in-depth Stripe API verification
  - Added `verifySubscriptionDeleted()` — checks Stripe before disabling rules
  - Added `verifyInvoicePaid()` — checks Stripe before re-enabling rules
  - Guarded `handleSubscriptionDeleted` and `handlePaymentSucceeded` with verification
  - Updated test mocks: added `subscriptions.retrieve`, `invoices.retrieve`, and `Stripe.errors.StripeError`
- Phase 4: Billing event history (partial — backend complete, frontend deferred to Phase 6)
  - Created `packages/db/src/schema/billing-events.ts` with composite index
  - Added export to schema index
  - Created migration `0039_billing_events.sql` (manual, due to pre-existing drizzle-kit snapshot collision)
  - Added `logBillingEvent()` helper to BillingService
  - Added billing event logging to `handleSubscriptionDeleted`, `handlePaymentFailed`, `handlePaymentSucceeded`
  - Added `getBillingEvents()` with cursor-based pagination (limit 20)
  - Added `GET /api/billing/events` endpoint with Zod cursor validation
  - Added `POST /api/billing/sync` endpoint (self-service Stripe sync)
  - Added `syncOrgBillingWithStripe()` method

### Files Created
- `apps/api/src/common/health-registry.ts`
- `packages/db/src/schema/billing-events.ts`
- `packages/db/src/migrations/0039_billing_events.sql`

### Files Modified
- `apps/api/src/modules/billing/stripe-webhook.service.ts` (Phase 1+2: core fix + events)
- `apps/api/src/modules/billing/stripe-webhook.service.test.ts` (constructor mock updates)
- `apps/api/src/modules/billing/billing.service.ts` (Phase 3+4: verification + events + sync)
- `apps/api/src/modules/billing/billing.service.test.ts` (Stripe mock additions)
- `apps/api/src/modules/billing/billing.controller.ts` (events + sync endpoints)
- `apps/api/src/modules/system/system-health.controller.ts` (dedup in health response)
- `packages/shared/src/types/system-health.ts` (dedup type)
- `packages/db/src/schema/index.ts` (billing-events export)
- `packages/db/src/migrations/meta/_journal.json` (new entry)

### Tests
- All 64 billing tests pass (24 webhook + 40 service)
- Pre-existing failure in billing.controller.test.ts (lru-cache missing) unrelated

### Decisions Made
- Combined Phase 1 and Phase 2 in one pass to avoid intermediate broken state
- Health registry pattern chosen over forwardRef/circular dependency workaround
- Manual migration SQL due to pre-existing drizzle-kit snapshot collision
- Phase 5 (reconciliation) and Phase 6 (frontend polish) deferred — backend complete

### Next Steps
- Phase 5: Reconciliation utility (owner-only async endpoint)
- Phase 6: Frontend polish (billing-activity-log.tsx, webhook-health-widget dedup row, grace-period-card recovery, billing-sync-status tooltip)
