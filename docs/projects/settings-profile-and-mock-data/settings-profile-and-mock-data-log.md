# Settings Profile & Mock Data — Implementation Log

## Session: 2026-04-27

### Starting State
- Branch: `fix/settings-profile-and-mock-data` (clean, based on origin/main)
- Plan reviewed and approved after 2 review loops (42 findings addressed)
- No prior implementation work

### Work Completed

#### Phase 1: Fix Mock Execution Data (Issue #113)
- Created: `packages/shared/src/types/integration-bridge.ts` — extracted IntegrationBridge interface to shared types
- Modified: `packages/shared/src/index.ts` — added export for IntegrationBridge
- Modified: `apps/api/src/modules/engine/executor.service.ts` — imported IntegrationBridge from shared, removed local interface definition, replaced mock fallback with explicit throw
- Modified: `apps/api/src/modules/engine/engine.module.ts` — imported IntegrationsModule, added OnModuleInit to wire bridge
- Modified: `apps/api/src/modules/integrations/integrations.service.ts` — added `implements IntegrationBridge`
- Modified: `apps/api/src/modules/engine/action.service.ts` — replaced mock return with throw
- Modified: `apps/web/src/app/(dashboard)/logs/page.tsx` — added isMockExecution helper, simulated badge, expanded warning banner, CSV export Simulated column

#### Phase 2: Wire Settings Profile Tab (Issue #119)
- Installed `bcryptjs` + `@types/bcryptjs` in `apps/api`
- Modified: `apps/api/src/modules/auth/auth.controller.ts` — added GET /api/auth/profile, PATCH /api/auth/profile with rate limiting
- Modified: `apps/web/src/lib/auth.ts` — added trigger/session to JWT callback, name field to JWT type, session propagation
- Modified: `apps/web/src/lib/api-client.ts` — added getProfile + updateProfile methods
- Modified: `apps/web/src/app/(dashboard)/settings/page.tsx` — full ProfileTab rewrite (controlled state, validation, save states, password section, accessibility, keyboard shortcuts, dirty guard, DangerTab fix)

#### Phase 3: Tests
- Created: `apps/api/src/modules/engine/executor.service.test.ts` — 6 tests (bridge null failure, bridge set success/failure, parameter passing, disabled rule skip)
- Modified: `apps/api/src/modules/engine/action.service.test.ts` — updated mock test to expect throw, added callback delegation test
- Created: `apps/api/src/modules/auth/auth.controller.test.ts` — 14 tests (profile CRUD, name validation, password validation, OAuth rejection, rate limiting)

### Build Verification
- `pnpm --filter @tinyops/shared build` — ✅ clean
- `pnpm --filter @tinyops/api build` — ✅ clean
- `pnpm --filter @tinyops/web build` — ✅ clean
- `pnpm --filter @tinyops/api test` — ✅ 273 tests passed (24 files), 20 new tests added

### Decisions Made
- Wrapped Badge tooltip in `<span title="">` because Badge component doesn't accept `title` prop
- Used `FlaskConical` icon (not `AlertTriangle`) for mock execution badge to differentiate from timeout
- Kept `GET /api/auth/me` lightweight (JWT-only) and added separate `GET /api/auth/profile` for rich data
- Used fire-and-forget pattern for `updateSession()` to avoid masking successful DB saves

### Issues Encountered
- Badge component type doesn't include `title` prop → wrapped in `<span>` for native HTML tooltip
- No other issues; all changes compiled and tested on first pass after the Badge fix

### Status
All 3 phases complete. Ready for commit when user requests.
