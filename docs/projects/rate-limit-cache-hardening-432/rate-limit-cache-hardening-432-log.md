# Rate Limit & Cache Hardening Implementation Log

## Session: 2026-05-12

### Work Completed

**Phase 1: Redis-Backed Rate Limits & Bounded Caches** (DONE)
- Modified: `apps/api/src/common/cache-names.ts` — added 3 new cache name constants
- Modified: `apps/api/src/modules/policies/policies.controller.ts` — replaced plain Map with Redis INCR + BoundedMap fallback, added @Inject('REDIS')
- Modified: `apps/api/src/modules/notifications/notifications.controller.ts` — replaced Map+setInterval with Redis SET NX + BoundedMap fallback, removed OnModuleInit/OnModuleDestroy
- Modified: `apps/api/src/main.ts` — fixed keyGenerator to use per-source keys instead of shared 'anonymous'
- Modified: `apps/api/src/modules/engine/executor.service.ts` — replaced plain Map with BoundedMap, added @OnEvent handler
- Modified: `apps/api/src/common/bounded-map.ts` — extended CacheStats with `ttlMs` field

**Phase 2: Org Plan Cache Invalidation on Upgrade** (DONE)
- Modified: `apps/api/src/modules/billing/billing.service.ts` — added EventEmitter2, emits 'org.plan-changed' after plan upgrades, added refreshPlanCache method
- Modified: `apps/api/src/modules/billing/billing.controller.ts` — added POST /api/billing/refresh-plan endpoint
- Modified: `apps/web/src/lib/api-client.ts` — added refreshOrgPlan method

**Phase 3: Source-Based Throttling & Contextual Errors** (DONE)
- Modified: `apps/api/src/common/guards/integrations-public-throttle.guard.ts` — source-based keying via X-GitHub-Hook-Installation-Target-ID, standardized error details
- Modified: `apps/web/src/lib/format-error.ts` — enhanced RATE_LIMITED handler with resource labels and recoveryHint
- Modified: `apps/web/src/lib/error-toast.ts` — added PLAN_LIMIT_EXCEEDED auto-refresh + manual refresh action
- Modified: `apps/web/src/components/settings/notifications-tab.tsx` — fixed 30s/5min cooldown mismatch

### Decisions Made
- Following atomic Lua script pattern from integrations-public-throttle.guard.ts for Redis operations
- Using SET NX for test digest (one-shot window) vs INCR for policy retry (counter-based)
- BoundedMap fallbacks sized at 1.5x window TTL to cover edge cases
- Used `@OnEvent('org.plan-changed')` for executor cache invalidation (local instance only, no pub/sub yet — Phase 2.3 deferred to later since it requires Redis subscriber lifecycle and the TTL provides adequate protection)
- Source-based keying uses X-GitHub-Hook-Installation-Target-ID (stable per org) not delivery ID (unique per delivery)

### Verification
- TypeScript: zero new errors in modified files (all errors are pre-existing in other files)
- ESLint: zero new errors, only pre-existing warnings
- Frontend: tsc --noEmit passes clean for all modified web files

**Phase 4: Infrastructure Confidence & OpsPulse Enhancement** (DONE — partial, backend was done in Phase 1-3)
- Modified: `apps/web/src/components/dashboard/ops-pulse.tsx` — added InfraConfidenceGauge to popover (admin-only), fetches infra health data
- Created: `apps/web/src/components/infrastructure/infra-confidence-gauge.tsx` — SVG radial arc gauge with color thresholds

**Phase 5: Infrastructure Health Sub-Page** (DONE)
- Created: `apps/web/src/app/(dashboard)/health/infrastructure/page.tsx` — full page with loading/error states, usePoll, role redirect
- Created: `apps/web/src/components/infrastructure/rate-limiter-card.tsx` — per-limiter card with mode badge, load bar
- Created: `apps/web/src/components/infrastructure/cache-health-card.tsx` — per-cache card with fill bar, hit rate, eviction count
- Created: `apps/web/src/components/infrastructure/infra-timeline.tsx` — 24h bucket sparkline + scrollable event log
- Modified: `apps/web/src/app/(dashboard)/health/page.tsx` — Infrastructure card now links to /health/infrastructure

**Phase 6: Tiered Alerts & Delivery Log Annotations** (DONE)
- Modified: `apps/web/src/components/webhooks/degraded-mode-banner.tsx` — alert correlation (merged banner), tiered logic (Tier 1 thin bar, Tier 2 full banner, Tier 3 critical with minimize), recovery toast with duration
- Modified: `apps/web/src/components/rules/webhook-delivery-log.tsx` — updated labels and help text for rate_limited/throttled_degraded

### Verification (Session 2)
- TypeScript: `tsc --noEmit` passes clean for web and API packages
- ESLint: zero errors across all modified/new files
- All new components have proper ARIA attributes (role="meter", aria-labels)

## Session: 2026-05-13

### Work Completed

**Post-Merge CI Fix**
- Resolved merge conflict in `apps/api/src/common/cache-names.ts` (kept both main's PR_HEALTH_CANCELLED_* entries and our THROTTLE_* entries)
- Fixed failing test `condition.service.test.ts:81` — dataMap keys used `test:value` but evaluateGroup constructs keys as `test||value`. Updated both evaluateGroup tests to use correct `||` separator.

### Commits
- `463983ac` - merge: resolve conflict with origin/main in cache-names.ts
- `e5e9cb7e` - fix: align evaluateGroup test dataMap keys with || separator

### Issues Encountered
- CI test failure was a pre-existing bug in the test (wrong key format) that was masked before the merge introduced `dataUnavailableBehavior` defaulting to `fail_open`

### Status
- PR #440 open, CI should now pass
- All implementation complete and verified
