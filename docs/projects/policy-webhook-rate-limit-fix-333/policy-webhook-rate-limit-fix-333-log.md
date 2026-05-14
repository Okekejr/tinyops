# Policy Webhook Rate Limit Fix (#333) Implementation Log

## Session: 2026-05-08

### Work Completed

- **Phase 1: Database Migration**
  - Added `response_retry_after` and `response_rate_limit_remaining` columns to `policy_webhook_deliveries`
  - Generated migration: `0044_lively_imperial_guard.sql`
  - Updated shared types: `PolicyWebhookDelivery`

- **Phase 2: Core Backend Fix**
  - Rewrote `checkRateLimit` to fail-closed with memory fallback (matching gold-standard `webhook-rate-limiter.ts`)
  - Added `EventEmitter2` injection with `OnModuleDestroy` lifecycle
  - Implemented: fallback counters, hysteresis recovery (60s), per-org event throttling, FIFO eviction
  - Added `getRateLimiterMode()`, `getRateLimitStatus()`, `getHealthHistory()`, `isFlapping`
  - Added `commandTimeout: 5000` to Redis module
  - Updated controller: `throttled_degraded` vs `rate_limited` status, response headers
  - Updated ALL test instantiations for new constructor signature
  - Added new tests: fallback, event throttling, rate enforcement in memory

- **Phase 3: System Health Integration**
  - Added `policy-rate-limiter-degraded` to `TITLE_MAP` in SystemAlertListener
  - Added `policy-rate-limiter-recovered` to `RECOVERY_TITLE_MAP` and `RECOVERY_BODY_MAP`
  - Refactored `handleRecovered` to use map instead of ternary
  - Injected `PolicyWebhookService` into `SystemHealthController`
  - Exposed `policyRateLimiter` and `policyRateLimiterFlapping` in health response
  - Updated `SystemHealthResponse` shared type

- **Phase 4: Frontend Banner + Delivery Log**
  - Updated `DegradedModeBanner` with `getWorstStatus()` (checks both rate limiters)
  - Added flapping visual state (shimmer gradient / dashed border for reduced-motion)
  - Added recovery toast when banner was dismissed
  - Updated `PolicyWebhookActivity`: help text, response info display, help icon link, empty state hint
  - Added `Learn more` links from delivery log to help page

- **Phase 5: Rate Limit Warning Toast**
  - Added `GET /api/policy-webhooks/rate-limit-status` endpoint
  - Created `useRateLimitWarning` hook (90% threshold, persistent toast, dismissible)
  - Integrated into `PolicyWebhookActivity`

- **Phase 6: Radial Pressure Gauge**
  - Created `PolicyRateLimitGauge` component (SVG radial arc, threshold-based glow, reduced motion support)
  - `role="meter"` with full ARIA attributes
  - Countdown timer, degraded mode dashed stroke
  - Integrated into activity page between KPI grid and delivery log

- **Phase 7: Clustering** — Deferred to follow-up PR (client-side UI enhancement only, not safety-critical)

- **Phase 8: Flapping State Visual**
  - Added `transitionTimestamps` array with `recordTransition()` and `isFlapping` getter
  - Exposed via health endpoint
  - Banner renders shimmer gradient / dashed border based on motion preference
  - 5-second minimum display duration

- **Phase 9: Dashboard Widget + OpsPulse**
  - Added `GET /api/policy-webhooks/health-history` endpoint (5-min buckets, 12 max)
  - Updated `WebhookHealthWidget`: policy rate limiter status indicator (bubbles to top when degraded)
  - Updated `OpsPulse`: `infraDegraded` now checks both rate limiters

- **Phase 10: Help Page**
  - Added `#policy-webhooks` section with comprehensive FAQ
  - Covers: how it works, recovery, duplicate processing, status meanings, technical details
  - All "Learn more" links point to this anchor

### Files Modified
- `packages/db/src/schema/policy-webhook-deliveries.ts` — 2 new columns
- `packages/db/src/migrations/0044_lively_imperial_guard.sql` — generated
- `packages/shared/src/types/policy-webhook.ts` — 2 new fields
- `packages/shared/src/types/system-health.ts` — 2 new fields
- `apps/api/src/redis.module.ts` — commandTimeout: 5000
- `apps/api/src/modules/policies/policy-webhook.service.ts` — core fix
- `apps/api/src/modules/policies/policy-webhook.controller.ts` — status distinction + headers
- `apps/api/src/modules/policies/policy-webhook-settings.controller.ts` — 2 new endpoints
- `apps/api/src/modules/policies/policy-webhook.service.test.ts` — updated all instantiations + new tests
- `apps/api/src/modules/notifications/system-alert.listener.ts` — title/body maps
- `apps/api/src/modules/system/system-health.controller.ts` — policy rate limiter in health
- `apps/web/src/components/webhooks/degraded-mode-banner.tsx` — getWorstStatus, flapping, recovery toast
- `apps/web/src/components/settings/policy-webhook-activity.tsx` — gauge, help text, response info
- `apps/web/src/components/settings/policy-rate-limit-gauge.tsx` — new component
- `apps/web/src/hooks/use-rate-limit-warning.ts` — new hook
- `apps/web/src/lib/api-client.ts` — 2 new API methods
- `apps/web/src/app/(dashboard)/help/rate-limiter/page.tsx` — #policy-webhooks section
- `apps/web/src/components/dashboard/webhook-health-widget.tsx` — policy status indicator
- `apps/web/src/components/dashboard/ops-pulse.tsx` — checks policyRateLimiter

### Verification Results
- TypeScript: 0 errors (all packages)
- Tests: 1569 passed, 0 failed (81 files)
- Lint: 0 new warnings/errors

### Decisions Made
- Phase 7 (clustering) deferred — it's a client-side UI enhancement only, not safety-critical. The core fix and all observability is complete.
- Used `INFRA_RETRY_AFTER_SECONDS = 30` for fallback mode (can't predict actual window reset with clock drift between instances)
- Sparkline component deferred to Phase 7 follow-up — the health history endpoint is ready for it

### Next Steps
- Apply DB migration before deploying backend
- User approval to commit and push
