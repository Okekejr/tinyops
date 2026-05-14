# Billing Reconciliation IDOR Fix — Implementation Log

## Session: 2026-05-11

### Starting State
- Branch: `fix/issue-364` (clean, based on origin/main)
- Plan reviewed and approved through 2 iterations of senior/consumer/UX/validate reviews
- All findings addressed: 0 blockers, 0 warnings remaining

### Work Completed
- Phase 1: Fixed controller — added `@Req() req: AuthenticatedRequest` to both endpoints, Zod validation with `reconcileActionSchema`, `Header` import added
- Phase 2: Fixed service — scoped `getReconciliationMismatches` to single org, added `status` field (`healthy`/`mismatch_detected`/`check_failed`), renamed fields to UI-friendly names, fixed notification copy
- Phase 3: Added 11 tenant isolation tests (6 for getReconciliationMismatches, 5 for resolveReconciliationMismatch)
- Phase 4: Added deprecation headers (Sunset, Link rel=successor-version), audit logging via logBillingEvent, info-level access logs
- Fixed cron job: Updated `billing-reconciliation.cron.ts` to iterate per-org instead of calling the old global method

### Files Modified
- `apps/api/src/modules/billing/billing.controller.ts` — controller fix + deprecation headers
- `apps/api/src/modules/billing/billing.service.ts` — service fix + notification copy + audit log
- `apps/api/src/modules/billing/billing-reconciliation.cron.ts` — adapted to new per-org API
- `apps/api/src/modules/billing/billing.controller.test.ts` — 8 new tests
- `apps/api/src/modules/billing/billing.service.reconciliation.test.ts` — 11 new tests

### Verification
- TypeScript build: PASS (only pre-existing errors in unrelated files)
- Lint: PASS (0 errors)
- All billing tests: 149 PASS (4 test files, 0 failures)
- Controller tests: 28 pass (20 existing + 8 new)
- Reconciliation tests: 56 pass (45 existing + 11 new)

### Decisions Made
- Combined Phases 1-4 into a single implementation pass since the changes were all in the same files and interdependent
- Updated the cron job (`billing-reconciliation.cron.ts`) which wasn't explicitly in the plan but was a necessary consequence of changing the service signature
- Added `beforeEach` mock reset for `notify` in the resolve tests due to `vi.restoreAllMocks()` in `afterEach` clearing the mock implementation between tests

### Issues Encountered
- Cron file called `getReconciliationMismatches()` without args → fixed by iterating per-org
- `validate` mock in controller tests only handled `priceId` validation → updated to handle both schemas
- `vi.restoreAllMocks()` in `afterEach` cleared notify mock → added `beforeEach` mock setup in resolve test block

### Post-Implementation Review (Session 2)

**Senior Code Review:**
- 2 findings classified BLOCKING (false positives after analysis):
  - Cron log aggregation (mismatchCount/failedCount) — not a data leak, contains no PII/org identifiers
  - orgId not Zod-validated in service — already guarded by `!orgId` check + OrgGuard guarantees non-null from JWT
- 3 WARNINGs (all acceptable):
  - RFC 8288 Link header uses relative URI — correct per spec Section 3
  - Zod mocked in unit tests — standard practice; validate helper tested separately
  - No error logging in controller — service already logs at appropriate level
- **Verdict: 0 actual blockers**

**Consumer Review:**
- All 5 dimensions passed
- Notification copy rated "excellent" for non-technical users
- API response shape well-designed for future UI
- Deprecation headers follow RFC 8594/8288 correctly
- No confusing/alarming response paths for legitimate users
- `check_failed` status acceptable — doesn't leak internal details

**Audit:**
- Legacy endpoints (`admin/reconciliation/*`) — IDOR fully fixed ✓
- **New finding (out of scope):** Pre-existing IDOR in `POST /api/billing/reconcile/fix` (successor endpoint) — accepts `fixes[].orgId` from body without JWT scoping. This existed before #364 branch. Filed as follow-up.
- Cron error handling: acceptable (single org failure returns `check_failed`, doesn't kill loop)
- TOCTOU race: benign (Stripe 404 handled gracefully)
- Concurrent resolve: acceptable (idempotent state, low-impact)

**Verification Results:**
- TypeScript: 0 errors
- Lint: 0 errors
- Tests: 1592/1592 pass (full suite)
- App starts on port 3001
- Unauthenticated access returns 401 with proper error shape
- No DB migrations needed

### Follow-Up Fix: IDOR in `POST /api/billing/reconcile/fix`

Audit discovered that the successor endpoint `reconcile/fix` also has an IDOR — the `fixBillingDrift()` method accepts arbitrary orgIds in the body without JWT validation. Fixed:

**Changes:**
- `billing.controller.ts:140-141` — Added `@Req() req: AuthenticatedRequest`, passes `req.user.orgId` to service
- `billing.service.ts:789-816` — New `callerOrgId` parameter; rejects fixes targeting other orgs with 403 FORBIDDEN
- `billing.controller.test.ts` — 3 new tests (orgId wiring, body orgId irrelevant, guard assertion)
- `billing.service.reconciliation.test.ts` — 2 new tests (cross-org rejection, mixed-org rejection), updated 7 existing tests to pass callerOrgId

**Verification:**
- Tests: 1597/1597 pass (89 billing tests, +5 new)
- TypeScript: 0 errors
- Lint: 0 errors

### Next Steps
- Ready for commit (awaiting user instruction)
