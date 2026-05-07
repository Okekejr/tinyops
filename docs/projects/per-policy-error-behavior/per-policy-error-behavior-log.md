# Per-Policy Error Behavior Implementation Log

## Session: 2026-05-06

### Work Completed

#### Phase 1: Core Feature + Safety Rails
- Phase 1.1: Added `errorBehavior` column to policies schema (`packages/db/src/schema/policies.ts`)
- Phase 1.1: Generated migration `0042_redundant_mercury.sql` (includes error_behavior column + other pending schema changes)
- Phase 1.2: Added `ErrorBehavior` type to `packages/shared/src/types/policy.ts`
- Phase 1.2: Added `errorBehavior` field to `Policy` interface
- Phase 1.2: Added `errorBehaviorEnum` to `packages/shared/src/validation/policy-schema.ts`
- Phase 1.2: Added `errorBehavior` field to both `createPolicySchema` and `updatePolicySchema`
- Phase 1.3: Added OverridesService DI to EnforcementService constructor
- Phase 1.3: Added `desc`, `inArray` to drizzle-orm imports
- Phase 1.4: Replaced catch block with error-behavior-aware logic (circuit breaker check, effectiveBehavior, .returning(), postErrorBehaviorStatus, createErrorOverrideRequest)
- Phase 1.4: Added helper methods: `determineErrorStatusState`, `postErrorBehaviorStatus`, `createErrorOverrideRequest`, `clearErrorStatuses`, `clearErrorBlockedEvaluations`
- Phase 1.4: Added `ERROR_DESCRIPTIONS` record for GitHub status messages
- Phase 1.4: Updated `overrides.service.ts` — `requestedBy: string | null`, self-approval bypass for null, dual-status posting on approve
- Phase 1.5: Updated timeout handler to respect errorBehavior with same pattern as catch block
- Phase 1.5: Updated circuit breaker skip block to respect errorBehavior (block → pending with override request)
- Phase 1.6: Added `clearErrorBlockedEvaluations` public method to EnforcementService
- Phase 1.6: Added `POST :id/clear-error-blocks` and `GET :id/error-blocked-count` controller endpoints
- Phase 1.6: Added `getPolicyErrorBlockedCount` to PoliciesService
- Phase 1.7: Added validation guard in `create` (block error behavior requires block enforcement)
- Phase 1.7: Added validation guard in `update` (same check with effective values)
- Phase 1.7: Added explicit `errorBehavior` field in create `.values()` call
- Phase 1.8: Added `errorBehavior` field to notification queue payload
- Phase 1.9: Created `error-behavior-picker.tsx` component (radio cards, ARIA, reduced motion, confirmation dialog)
- Phase 1.10: Integrated ErrorBehaviorPicker into policy creation wizard (step 3, progressive disclosure)
- Phase 1.11: Integrated ErrorBehaviorPicker into policy detail/edit page
- Phase 1.12: Updated email template with behavior-aware status, caption, and CTA
- Phase 1.13: Added `clearErrorBlocks` and `getErrorBlockedCount` to API client

#### Phase 2: Operational Polish
- Phase 2.1: Added `GET org-error-blocked-count` endpoint and `getOrgErrorBlockedCount` service method
- Phase 2.1: Created `ErrorBlockedBanner` component (polls every 60s, shows when PRs are blocked)
- Phase 2.1: Integrated banner into dashboard layout
- Phase 2.2: Added `expireManualOverrides` method to OverridesService (4hr auto-approve with dual-status)
- Phase 2.2: Created `OverrideExpiryScheduler` cron (runs every 30 min)
- Phase 2.2: Registered scheduler in policies.module.ts
- Phase 2.3: Added `error_blocking` filter to `findAll` in PoliciesService
- Phase 2.3: Added "Strict" and "Manual review" badges to PolicyCard component
- Phase 2.4: Added "What if TinyOps can't run this check?" section to SimulationPanel
- Phase 2.4: Passed `errorBehavior` prop through to SimulationPanel from policy detail page

### Decisions Made
- Migration file includes other pending schema changes (billing_events table, indexes) — expected from drizzle-kit bundling
- Used `(policy as { errorBehavior?: string })` cast where DB query type doesn't yet include the column in TS inference
- Kept existing `postFailOpenStatus` and `postTimeoutStatus` methods (not called from new code, remove in future cleanup)
- Used `@Cron('*/30 * * * *')` pattern for override expiry (same as export-expiry.service.ts)
- Emergency banner polls every 60s client-side (non-critical, no SSE needed)

### Verification
- All packages typecheck clean: api (0 errors), web (0 errors), email (0 errors), shared (0 errors), db (0 errors)
- Lint passes: api (0 errors, 1 pre-existing warning), web (0 errors)
- New files lint clean: error-behavior-picker.tsx, error-blocked-banner.tsx

### Next Steps
- ~~Run the migration against the database~~ ✓ Done (manual ALTER TABLE)
- ~~Write unit tests (enforcement.service.test.ts)~~ ✓ Done (66 tests passing)
- Write unit tests (policies.service.test.ts, error-behavior-picker.test.tsx)
- Integration tests
- Manual verification against live PRs

---

## Session: 2026-05-06 (continued)

### Work Completed
- Fixed enforcement.service.test.ts: updated constructor to include OverridesService mock
- Rewrote 3 timeout tests to match new `.returning()` + errorBehavior-aware flow
- Added "error behavior status mapping" describe block (3 tests for determineErrorStatusState)
- Added "error behavior in evaluation errors" describe block (4 tests: auto_pass, require_manual, block, block+CB)
- Fixed circuit breaker + block test assertion (find → filter + find by description to avoid matching initial "Evaluating..." status)

### Work Completed (continued)
- Added 10 new tests to policies.service.test.ts:
  - 6 errorBehavior validation tests (create + update guards)
  - 2 getPolicyErrorBlockedCount tests
  - 2 getOrgErrorBlockedCount tests
- Updated drizzle-orm mock to include `gte` and `inArray`
- Updated policyEvaluations mock schema with `status` and `statusPosted` columns

### Fixes Applied (from review)
- Fixed race condition in `expireManualOverrides`: added `eq(policyOverrides.status, 'pending')` to WHERE + `.returning()` + early continue
- Removed dead code: `postTimeoutStatus` method (never called after new error-behavior-aware flow)

### Endpoint Verification (local server)
- `GET /api/policies/org-error-blocked-count` → `{"blockedCount":0}` ✓
- `GET /api/policies/error-trend` → 24-element array ✓
- `GET /api/policies/health-status` → `{"reliabilityRate":null,"recentErrorCount":0}` ✓
- `GET /api/policies/enforcement-health` → empty/null defaults ✓
- `GET /api/policies/:id/error-blocked-count` → `{"count":0}` ✓
- `POST /api/policies/:id/clear-error-blocks` → `{"cleared":0}` ✓
- Validation guard: `errorBehavior=block` + `enforcement=warn` → 400 with clear message ✓
- Zod validation: invalid enum value → 400 with expected values ✓

### Verification
- 66 tests pass in enforcement.service.test.ts
- 59 tests pass in policies.service.test.ts (10 new)
- Full API test suite: 1,371 tests pass across 69 files
- Lint clean
- API typecheck clean (0 errors)
