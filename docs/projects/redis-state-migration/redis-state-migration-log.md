# Redis State Migration Implementation Log

## Session: 2026-05-02

### Work Completed — ALL 4 PHASES

#### Phase 1: Shutdown Hooks & Hardening — COMPLETE
- OnModuleDestroy hooks on PrHealthService, OrgScanService, RedisModule
- Throttle guard moved to class scope with cleanup
- enableShutdownHooks in main.ts
- Cache caps (500 entries) on OrgScanService

#### Phase 2: Redis State Layer — COMPLETE
- Created `RedisStateStore<T>` utility (dual-write, fallback, TTL, throttled logging)
- Migrated PrHealthService: 7 Maps → 3 RedisStateStore instances, all methods async, progress throttling
- Migrated OrgScanService: 2 Maps → 2 RedisStateStore instances, local accumulator pattern
- Migrated throttle guard to Redis INCR + fallback

#### Phase 3: API Contract + Frontend Recovery — COMPLETE
- Shared types: added `'not_found'` status to all response interfaces
- Backend: services return `{ status: 'not_found' }` instead of null, controllers removed `?? {}`
- Frontend: replaced all 7 `'scanId' in`/`'switchId' in` detection points with `status` field checks
- Created `scan-snapshot.ts` (localStorage, orgId-scoped, versioned, 150s freshness)
- Created `ScanInterruptedCard` (premium centered pattern, focus management, reassuring copy)
- Rewrote `usePrScanPolling` with snapshot support, interrupted state, 3-retry terminal state

#### Phase 4: Connection Resilience — COMPLETE
- Created `ConnectionStatusProvider` (debounced state machine: 10s show / 5s hide)
- Rewrote `ConnectionBanner` (progressive degradation, reduced-motion, reconnection toast)
- Added `setConnectionListener` to API client (tracks success/failure on every request)
- Created `ConnectionWiring` component to bridge provider ↔ API client
- Wired into dashboard layout
- Added `GET /api/pr-health/last-check` endpoint (MAX lastSeenAt from findings table)
- Added `getPrLastCheck` to frontend API client

### All Files Modified
**Backend (8 files):**
- `apps/api/src/common/redis-state-store.ts` (NEW)
- `apps/api/src/common/guards/simple-throttle.guard.ts`
- `apps/api/src/modules/pr-health/pr-health.service.ts`
- `apps/api/src/modules/pr-health/pr-health.controller.ts`
- `apps/api/src/modules/integrations/org-scan.service.ts`
- `apps/api/src/modules/integrations/integrations.controller.ts`
- `apps/api/src/main.ts`
- `apps/api/src/redis.module.ts`

**Shared (2 files):**
- `packages/shared/src/types/pr-health.ts`
- `packages/shared/src/types/org-scan.ts`

**Frontend (10 files):**
- `apps/web/src/lib/api-client.ts`
- `apps/web/src/lib/scan-snapshot.ts` (NEW)
- `apps/web/src/components/ui/scan-interrupted-card.tsx` (NEW)
- `apps/web/src/components/providers/connection-status-provider.tsx` (NEW)
- `apps/web/src/components/providers/connection-wiring.tsx` (NEW)
- `apps/web/src/components/dashboard/connection-banner.tsx`
- `apps/web/src/hooks/use-pr-scan-polling.ts`
- `apps/web/src/components/onboarding/org-scan-reveal.tsx`
- `apps/web/src/components/pr-health/repo-switch-confirm.tsx`
- `apps/web/src/components/pr-health/repo-switcher.tsx`
- `apps/web/src/app/(dashboard)/dashboard/pr-health/page.tsx`
- `apps/web/src/app/(dashboard)/layout.tsx`

### Build Verification
- `@tinyops/shared build` — clean
- `@tinyops/api build` — 0 new errors (18 pre-existing in unrelated policy-webhook files)
- `@tinyops/web build` — compiled successfully, all 40 static pages generated

### Commits
- (none — user controls commit/push timing)
