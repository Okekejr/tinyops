# Fix Unbounded In-Memory Maps (#246) Implementation Log

## Session: 2026-05-04

### Work Completed
- Phase 1: Stripe webhook dedup migrated to Redis SET NX PX with bounded Map fallback + rollback on failure + 503 fail-safe
- Phase 2: Password rate limiting migrated to Redis INCR/EXPIRE with bounded Map fallback + OnModuleDestroy cleanup
- Phase 3: Health cache migrated to Redis with fresh/stale logic + forceCheckHealth endpoint + checkedAt return value
- Phase 4: Frontend health freshness ("Verified X ago"), Check Now button, sparkline disclosure, mock events label, accessibility
- Phase 5: BillingSyncStatus component, per-org webhook-status endpoint, billing tab integration

### Files Modified
- `apps/api/src/modules/billing/stripe-webhook.service.ts` — Full rewrite: Redis dedup, updateLastProcessedAt, getLastProcessedAt
- `apps/api/src/modules/billing/stripe-webhook.service.test.ts` — Updated constructor, added 12 new tests (dedup, rollback, Redis paths, lastProcessedAt)
- `apps/api/src/modules/billing/billing.controller.ts` — Added 503 fail-safe, webhook-status endpoint, logger
- `apps/api/src/modules/auth/auth.controller.ts` — Full rewrite: Redis rate limiting, fallback, OnModuleDestroy
- `apps/api/src/modules/auth/auth.controller.test.ts` — Updated constructor to `new AuthController(null)`
- `apps/api/src/modules/integrations/integrations.service.ts` — Redis health cache, forceCheckHealth, getCachedHealth/setCachedHealth
- `apps/api/src/modules/integrations/integrations.service.test.ts` — Updated createService to pass null Redis
- `apps/api/src/modules/integrations/integrations.controller.ts` — Added POST :provider/health/check
- `apps/web/src/lib/format-time.ts` — Added formatRelativeFromEpoch
- `apps/web/src/lib/api-client.ts` — Updated checkIntegrationHealth return type, added forceCheckIntegrationHealth, getWebhookStatus
- `apps/web/src/app/(dashboard)/integrations/page.tsx` — New healthStatus type, handleCheckNow, updated all references
- `apps/web/src/components/integrations/connected-card.tsx` — New props (checkedAt, isRefreshing, onCheckNow), Check Now menu, aria-live
- `apps/web/src/components/integrations/health-detail.tsx` — "Sample data" label on mock events
- `apps/web/src/components/billing/billing-sync-status.tsx` — NEW: BillingSyncStatus component
- `apps/web/src/components/settings/billing-tab.tsx` — Added BillingSyncStatus import and render

### Verification
- All 1130 API tests pass (64 test files)
- API typecheck clean (tsc --noEmit)
- Web typecheck clean (tsc --noEmit)
- API lint clean (eslint)
- Web lint passes (pre-existing warnings only, no new issues)

### Commits
- (not yet committed — waiting for user instruction)

### Next Steps
- User to review and instruct commit/push
