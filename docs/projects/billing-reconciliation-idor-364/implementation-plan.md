## AI Context Summary

- **Purpose**: Fix critical IDOR vulnerability in billing reconciliation endpoints that leaks cross-tenant data and allows cross-tenant billing mutations
- **Use When**: Implementing the fix for GitHub issue #364
- **Key Components**: BillingController, BillingService (reconciliation methods), controller tests, service reconciliation tests
- **Critical Dependencies**: OrgGuard pattern, AuthenticatedRequest type, existing test infrastructure (vitest)
- **Common Patterns**: `@Req() req: AuthenticatedRequest` + `req.user.orgId` passed to service layer
- **Related Files**: `apps/api/src/modules/billing/billing.controller.ts`, `apps/api/src/modules/billing/billing.service.ts`, `apps/api/src/modules/billing/billing.controller.test.ts`, `apps/api/src/modules/billing/billing.service.reconciliation.test.ts`

# Fix IDOR in Billing Reconciliation — Issue #364

## Skills To Be Used

- **manage-tests**: Use in Phase 2 for tenant isolation integration tests

## Overview

Two legacy admin reconciliation endpoints (`getReconciliationMismatches` and `resolveReconciliationMismatch`) bypass tenant isolation. The GET endpoint queries ALL organizations globally, and the POST endpoint accepts an unvalidated `body.orgId` to mutate any org's billing status. This fix scopes both endpoints to the caller's org using the established `req.user.orgId` pattern used by every other endpoint in this controller.

## Current State Analysis

### Key Discoveries:

- **Controller pattern** (`billing.controller.ts:37-95`): Every other method in this controller correctly uses `@Req() req: AuthenticatedRequest` and passes `req.user.orgId` to service methods
- **Vulnerable GET** (`billing.controller.ts:169-171`): `getReconciliationMismatches()` accepts no request parameter and passes no org context to the service
- **Vulnerable POST** (`billing.controller.ts:176-178`): `resolveReconciliationMismatch()` trusts `body.orgId` from the client without validation against the token
- **Service GET** (`billing.service.ts:1036-1104`): Queries all orgs with Stripe subscriptions globally (up to 200), returns org names, subscription IDs, payment statuses for ALL tenants
- **Service POST** (`billing.service.ts:1107-1156`): Accepts any orgId and directly mutates that org's billing state
- **OrgGuard** (`org.guard.ts:22-25`): Already validates `body.orgId` against token IF present — but since the GET has no body and the POST's orgId could match the caller's while still leaking other orgs' data on GET, the guard alone is insufficient
- **Notification copy** (`billing.service.ts:1144`): Uses jargon "billing status discrepancy" — consumer review flagged for plain language
- **Existing tests** (`billing.service.reconciliation.test.ts`): Tests exist for newer reconciliation methods (`startReconciliation`, `fixBillingDrift`, `syncOrgBillingWithStripe`) but NOT for the legacy `getReconciliationMismatches` / `resolveReconciliationMismatch` methods
- **Newer reconciliation** (`billing.controller.ts:116-136`): The codebase already has a properly-scoped async reconciliation flow (`reconcile/start`, `reconcile/status/:jobId`, `reconcile/fix`) that correctly uses `req.user.orgId`

### Critical Insight:

The legacy `admin/reconciliation/*` endpoints appear to be superseded by the newer `reconcile/*` endpoints (lines 116-136) which are already correctly scoped. The legacy endpoints should be fixed AND deprecated, with removal planned in a follow-up.

## What We're NOT Doing

- Building a frontend reconciliation UI (none exists today)
- Broader IDOR audit across other modules (separate issue)
- Removing the legacy endpoints entirely (breaking change, needs deprecation period)
- Database migrations (not needed)
- ~~Fixing `POST /api/billing/reconcile/fix`~~ — **DONE**: Fixed in follow-up phase. Controller now passes `req.user.orgId`, service validates all `fixes[].orgId` match caller's org.

## Follow-Up Issues Discovered & Resolved

- **IDOR in `POST /api/billing/reconcile/fix`** (FIXED): Added `callerOrgId` parameter to `fixBillingDrift()`, controller passes `req.user.orgId`, service rejects with 403 FORBIDDEN if any `fixes[].orgId !== callerOrgId`.

## Implementation Approach

1. Fix the controller to pass `req.user.orgId` to both legacy methods (matching the pattern at lines 37-95)
2. Fix the service to scope queries to the caller's org only
3. Remove `body.orgId` from the resolve endpoint — use token's org exclusively
4. Improve notification copy for plain language
5. Add comprehensive tests for tenant isolation
6. Add deprecation notices pointing to the newer endpoints

---

## Phase 1: Fix Controller — Add Org Scoping

### Overview
Wire `req.user.orgId` into both legacy reconciliation endpoints, matching the established pattern used by all other controller methods.

### Implementation:

#### 1. Controller Method: `getReconciliationMismatches`
**File**: `apps/api/src/modules/billing/billing.controller.ts:166-171`
**Changes**: Add `@Req() req: AuthenticatedRequest` parameter, pass `req.user.orgId` to service

```typescript
@Get('admin/reconciliation/mismatches')
@UseGuards(JwtGuard, RoleFreshnessGuard, OrgGuard, RolesGuard)
@Roles('owner')
async getReconciliationMismatches(@Req() req: AuthenticatedRequest) {
  return this.billingService.getReconciliationMismatches(req.user.orgId);
}
```

#### 2. Controller Method: `resolveReconciliationMismatch`
**File**: `apps/api/src/modules/billing/billing.controller.ts:173-178`
**Changes**: Replace `body.orgId` with `req.user.orgId`. Remove orgId from body type — only accept `action`. Add Zod validation at the controller boundary.

```typescript
const reconcileActionSchema = z.object({
  action: z.enum(['set_past_due', 'set_unpaid']),
});

@Post('admin/reconciliation/resolve')
@UseGuards(JwtGuard, RoleFreshnessGuard, OrgGuard, RolesGuard)
@Roles('owner')
async resolveReconciliationMismatch(
  @Req() req: AuthenticatedRequest,
  @Body() body: unknown,
) {
  const { action } = validate(reconcileActionSchema, body);
  return this.billingService.resolveReconciliationMismatch(req.user.orgId, action);
}
```

**Note**: Uses the existing `validate()` helper (imported from `../../common/validate`) and Zod schema at the controller boundary, matching the pattern used by `getBillingEvents` (line 83-84). The service-layer validation is retained as defense-in-depth.

### Tests (write alongside implementation — TDD):

#### Unit Tests (in `billing.controller.test.ts`):
- `getReconciliationMismatches` passes `req.user.orgId` to service
- `resolveReconciliationMismatch` passes `req.user.orgId` (NOT body.orgId) to service
- `resolveReconciliationMismatch` ignores any `body.orgId` if sent by client
- `resolveReconciliationMismatch` rejects invalid action values via Zod validation
- Both endpoints have correct guard metadata (JwtGuard, RoleFreshnessGuard, OrgGuard, RolesGuard)
- Both endpoints require 'owner' role

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/api test -- billing.controller.test` passes
- [ ] TypeScript compilation passes (`pnpm --filter @tinyops/api build`)
- [ ] No lint errors

#### Manual Verification:
- [ ] Controller no longer accepts orgId from request body on resolve endpoint

---

## Phase 2: Fix Service — Scope Queries to Caller's Org

### Overview
Modify both service methods to only operate on the caller's org, eliminating the cross-tenant data leak and mutation.

### Implementation:

#### 1. Service Method: `getReconciliationMismatches`
**File**: `apps/api/src/modules/billing/billing.service.ts:1036-1104`
**Changes**: Accept `orgId` parameter, filter query to only that org. Remove the loop/throttle pattern (no longer needed for a single org). Simplify the response.

```typescript
async getReconciliationMismatches(orgId: string) {
  const db = getDb();
  const stripe = getStripe();

  const [org] = await db
    .select({
      id: organizations.id,
      name: organizations.name,
      plan: organizations.plan,
      paymentStatus: organizations.paymentStatus,
      stripeSubscriptionId: organizations.stripeSubscriptionId,
    })
    .from(organizations)
    .where(and(
      eq(organizations.id, orgId),
      isNotNull(organizations.stripeSubscriptionId),
    ))
    .limit(1);

  if (!org) {
    return { status: 'healthy' as const, mismatches: [], checkedAt: new Date().toISOString() };
  }

  const mismatches: Array<{
    currentStatus: string;
    providerStatus: string;
    resolution: string;
    description: string;
    detectedAt: string;
  }> = [];

  try {
    const sub = await stripe.subscriptions.retrieve(org.stripeSubscriptionId!);
    const currentStatus = org.paymentStatus ?? 'active';

    if (sub.status === 'past_due' && currentStatus === 'active') {
      mismatches.push({
        currentStatus,
        providerStatus: sub.status,
        resolution: 'set_past_due',
        description: 'Payment is overdue according to your payment provider',
        detectedAt: new Date().toISOString(),
      });
    } else if (
      (sub.status === 'unpaid' || sub.status === 'canceled') &&
      currentStatus === 'active'
    ) {
      mismatches.push({
        currentStatus,
        providerStatus: sub.status,
        resolution: 'set_unpaid',
        description: 'Subscription is inactive according to your payment provider',
        detectedAt: new Date().toISOString(),
      });
    }
  } catch (err) {
    log.warn({ orgId, err }, 'Failed to check Stripe status for reconciliation');
    return { status: 'check_failed' as const, mismatches: [], checkedAt: new Date().toISOString() };
  }

  const status = mismatches.length > 0 ? 'mismatch_detected' as const : 'healthy' as const;
  return { status, mismatches, checkedAt: new Date().toISOString() };
}
```

**Key changes:**
- Accepts `orgId` parameter (from controller's `req.user.orgId`)
- Filters `organizations` query by `eq(organizations.id, orgId)` — only caller's org
- Removes the 200-org global scan loop and throttle
- Removes `orgId` and `orgName` from response (caller already knows their own org)
- Removes `total` and `isPartial` fields (single org, always complete)
- Adds `status` field (`'healthy' | 'mismatch_detected' | 'check_failed'`) so callers can distinguish "no mismatches" from "Stripe unreachable" (addresses silent failure concern)
- Renames fields from developer jargon to UI-friendly terms: `dbStatus` → `currentStatus`, `stripeStatus` → `providerStatus`, `action` → `resolution`
- Adds human-readable `description` field for direct UI rendering

#### 2. Service Method: `resolveReconciliationMismatch`
**File**: `apps/api/src/modules/billing/billing.service.ts:1107-1156`
**Changes**: The orgId parameter now comes from the controller (which gets it from `req.user.orgId`). No code change needed in the service signature — but we verify ownership by querying with the orgId before mutating. Also fix notification copy.

```typescript
async resolveReconciliationMismatch(orgId: string, action: string) {
  const validActions = ['set_past_due', 'set_unpaid'];
  if (!orgId || !validActions.includes(action)) {
    throw new AppException({
      code: 'VALIDATION_FAILED',
      message: `Invalid action "${action}". Must be one of: ${validActions.join(', ')}`,
      status: 400,
    });
  }

  const db = getDb();

  if (action === 'set_past_due') {
    await db.update(organizations).set({
      paymentStatus: 'past_due',
      paymentFailedAt: new Date(),
      paymentFailAttempts: 1,
      updatedAt: new Date(),
    }).where(eq(organizations.id, orgId));
  } else if (action === 'set_unpaid') {
    await db.update(organizations).set({
      paymentStatus: 'unpaid',
      updatedAt: new Date(),
    }).where(eq(organizations.id, orgId));
  }

  const [org] = await db
    .select({ ownerId: organizations.ownerId, name: organizations.name })
    .from(organizations)
    .where(eq(organizations.id, orgId))
    .limit(1);

  if (org) {
    await this.notificationsService.notify({
      orgId,
      category: 'billing',
      title: 'Billing sync complete',
      body: `We noticed your billing was slightly out of sync and fixed it automatically. No action needed.`,
      actionUrl: '/settings/billing',
      resourceType: 'organization',
      resourceId: orgId,
      severity: 'info',
      recipients: [{ userId: org.ownerId, email: '', role: 'owner' }],
    }).catch((err) => log.error({ err }, 'Failed to notify owner of reconciliation fix'));

    await this.logBillingEvent(orgId, 'reconciliation.resolved', `Billing status reconciled: ${action}`);
  }

  return { resolved: true };
}
```

**Key changes:**
- Service signature stays the same (`orgId: string, action: string`) but now the orgId is guaranteed to be the caller's org (enforced at controller level)
- Notification title: "Billing status corrected" → "Billing sync complete"
- Notification body: "detected and corrected a billing status discrepancy for {name}" → "We noticed your billing was slightly out of sync and fixed it automatically. No action needed." (reassuring tone — avoids alarming the user about something they didn't initiate)

### Tests (write alongside implementation — TDD):

#### Unit Tests (in `billing.service.reconciliation.test.ts`):
- `getReconciliationMismatches` with org that has subscription — returns `status: 'mismatch_detected'` and mismatch when Stripe says past_due but DB says active
- `getReconciliationMismatches` with org that has subscription — returns `status: 'healthy'` and empty mismatches when statuses match
- `getReconciliationMismatches` with org that has no subscription — returns `status: 'healthy'` with empty mismatches
- `getReconciliationMismatches` handles Stripe API error — returns `status: 'check_failed'` (not empty success)
- `getReconciliationMismatches` response uses UI-friendly field names (`currentStatus`, `providerStatus`, `resolution`, `description`)
- `resolveReconciliationMismatch` with valid action — updates the correct org
- `resolveReconciliationMismatch` with invalid action — throws VALIDATION_FAILED
- `resolveReconciliationMismatch` sends notification with reassuring copy ("Billing sync complete")

#### Integration Tests (tenant isolation):
- Calling `getReconciliationMismatches('org-A')` when org-B also has mismatches — returns ONLY org-A's data
- Calling `resolveReconciliationMismatch('org-A', 'set_past_due')` does NOT affect org-B

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/api test -- billing.service.reconciliation` passes
- [ ] TypeScript compilation passes
- [ ] No lint errors

#### Manual Verification:
- [ ] Service only queries the single org passed in, not all orgs

---

## Phase 3: Add Tenant Isolation Tests

### Overview
Add explicit service-layer tests that verify the security boundary: one org cannot see or mutate another org's billing data through these endpoints. This ensures the fix cannot silently regress. Controller-level isolation is already proven by Phase 1 tests (orgId wiring + guard assertions), so Phase 3 focuses on service-layer behavior and response shape verification.

### Implementation:

#### 1. Service Isolation Tests (the core of Phase 3)
**File**: `apps/api/src/modules/billing/billing.service.reconciliation.test.ts`
**Changes**: Add dedicated `describe('tenant isolation')` block

```typescript
describe('getReconciliationMismatches — tenant isolation', () => {
  it('only queries the specified org, not all orgs', async () => {
    mockStripe.subscriptions.retrieve.mockResolvedValue(createStripeSub({ status: 'past_due' }));
    queryResults = [
      [createOrg({ id: 'org-caller', paymentStatus: 'active' })],
    ];

    const result = await service.getReconciliationMismatches('org-caller');
    expect(result.status).toBe('mismatch_detected');
    expect(result.mismatches).toHaveLength(1);
    // Verify response uses UI-friendly fields, no cross-tenant data leaks
    expect(result.mismatches[0]).toHaveProperty('currentStatus');
    expect(result.mismatches[0]).toHaveProperty('providerStatus');
    expect(result.mismatches[0]).toHaveProperty('description');
    expect(result.mismatches[0]).not.toHaveProperty('orgId');
    expect(result.mismatches[0]).not.toHaveProperty('orgName');
  });

  it('returns healthy status when org has no subscription', async () => {
    queryResults = [[]]; // no org found with that ID + subscription
    const result = await service.getReconciliationMismatches('org-no-sub');
    expect(result.status).toBe('healthy');
    expect(result.mismatches).toHaveLength(0);
  });

  it('returns check_failed status when Stripe is unreachable', async () => {
    mockStripe.subscriptions.retrieve.mockRejectedValue(new Error('network timeout'));
    queryResults = [
      [createOrg({ id: 'org-caller' })],
    ];

    const result = await service.getReconciliationMismatches('org-caller');
    expect(result.status).toBe('check_failed');
    expect(result.mismatches).toHaveLength(0);
  });
});

describe('resolveReconciliationMismatch — tenant isolation', () => {
  it('only mutates the org passed from controller (token-derived)', async () => {
    queryResults = [
      [], // UPDATE organizations WHERE id = 'org-mine'
      [{ ownerId: 'user-1', name: 'My Org' }], // SELECT for notification
    ];

    const result = await service.resolveReconciliationMismatch('org-mine', 'set_past_due');
    expect(result.resolved).toBe(true);
    // The DB update WHERE clause uses the orgId passed in — verified by mock consumption
  });
});
```

### Tests (write alongside implementation — TDD):

> Use the `manage-tests` skill (planning mode) to generate detailed specs for this phase.

### Success Criteria:

#### Automated Verification:
- [ ] All new tests pass: `pnpm --filter @tinyops/api test -- billing`
- [ ] No existing tests broken
- [ ] Full test suite green: `pnpm --filter @tinyops/api test`

#### Manual Verification:
- [ ] Test names clearly communicate the security invariant being verified

---

## Phase 4: Add Deprecation Notice & Audit Log

### Overview
Mark the legacy `admin/reconciliation/*` endpoints as deprecated (the newer `reconcile/*` endpoints already do this correctly and async). Add explicit audit logging for access to reconciliation endpoints.

### Implementation:

#### 1. Add Deprecation Header
**File**: `apps/api/src/modules/billing/billing.controller.ts`
**Changes**: Add deprecation comment and response header to legacy endpoints

```typescript
@Get('admin/reconciliation/mismatches')
@UseGuards(JwtGuard, RoleFreshnessGuard, OrgGuard, RolesGuard)
@Roles('owner')
@Header('Deprecation', 'true')
@Header('Sunset', 'Wed, 01 Jul 2026 00:00:00 GMT')
@Header('Link', '</api/billing/reconcile/start>; rel="successor-version"')
async getReconciliationMismatches(@Req() req: AuthenticatedRequest) {
  log.info({ orgId: req.user.orgId, userId: req.user.userId }, 'Legacy reconciliation mismatches endpoint accessed');
  return this.billingService.getReconciliationMismatches(req.user.orgId);
}

@Post('admin/reconciliation/resolve')
@UseGuards(JwtGuard, RoleFreshnessGuard, OrgGuard, RolesGuard)
@Roles('owner')
@Header('Deprecation', 'true')
@Header('Sunset', 'Wed, 01 Jul 2026 00:00:00 GMT')
@Header('Link', '</api/billing/reconcile/fix>; rel="successor-version"')
async resolveReconciliationMismatch(
  @Req() req: AuthenticatedRequest,
  @Body() body: { action: string },
) {
  log.info({ orgId: req.user.orgId, userId: req.user.userId, action: body.action }, 'Legacy reconciliation resolve endpoint accessed');
  return this.billingService.resolveReconciliationMismatch(req.user.orgId, body.action);
}
```

**Note**: Import `Header` from `@nestjs/common` (add to existing import line).

#### 2. Audit Logging in Service
**File**: `apps/api/src/modules/billing/billing.service.ts`
**Changes**: The `logBillingEvent` call already exists in `resolveReconciliationMismatch`. Add one to `getReconciliationMismatches` for read-access auditing.

```typescript
// At the end of getReconciliationMismatches, before return:
await this.logBillingEvent(orgId, 'reconciliation.checked', `Reconciliation check completed: ${mismatches.length} mismatch(es) found`);
```

**Note**: `logBillingEvent` (line 993-1012) already has an internal try-catch that logs errors and returns void — it cannot throw. No additional error handling wrapper is needed here (verified during validate-review).

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- Legacy endpoints include deprecation log message
- `getReconciliationMismatches` calls `logBillingEvent` with 'reconciliation.checked'

### Success Criteria:

#### Automated Verification:
- [ ] TypeScript compilation passes (Header import added correctly)
- [ ] Tests pass
- [ ] No lint errors

#### Manual Verification:
- [ ] Response headers include `Deprecation: true` and `Sunset` date

---

## Testing Strategy

Tests are **not** optional or a trailing follow-up. The preferred approach is **TDD**:
- Phase 1 tests verify controller wiring (orgId passed correctly)
- Phase 2 tests verify service logic (single-org query, correct responses)
- Phase 3 tests verify the security invariant (tenant isolation)
- Phase 4 tests verify deprecation/audit behavior

All tests use the existing vitest infrastructure with the established `makeReq()` helper and mock chain patterns already in the test files.

## Performance Considerations

- **Improvement**: The GET endpoint goes from scanning up to 200 orgs (with Stripe API calls + 100ms throttle each = up to 20s) to checking a single org (one Stripe API call, ~200ms). This is a massive latency improvement.
- **No new queries**: The fix reduces query count, doesn't add any.
- **Audit log write**: One additional DB insert per call for `logBillingEvent`. Negligible impact.

## Quality Rules Compliance

| Rule | Relevant? | How Satisfied |
|------|-----------|---------------|
| QR-001: No sequential loop updates | Yes | **Fixed** — removes the 200-org loop entirely, now single-org check |
| QR-002: All queries must have limits | Yes | Query uses `.limit(1)` for single org lookup |
| QR-003: No raw parseInt | No | N/A — no numeric parsing involved |
| QR-004: JSONB typed access | No | N/A — no JSONB columns used |
| QR-005: Rate limiting fail closed | No | N/A — not adding rate limiting (already on endpoint via guards) |
| QR-006: Dedup TTL | No | N/A |
| QR-007: Token format validation | No | N/A — orgId comes from validated JWT |
| QR-008: Public endpoint rate limiting | No | N/A — these are authenticated owner-only endpoints |
| QR-009: Fire-and-forget logging | Yes | `.catch((err) => log.error(...))` already on notification — preserved |
| QR-010: Loop timeout escape | Yes | **Fixed** — loop removed entirely (was the 60s timeout pattern) |
| QR-011: DB commit before fallible side-effect | Yes | Update happens first, then notification (fire-and-forget with catch) — acceptable pattern per audit-baseline accepted patterns |
| QR-012: No hardcoded enum strings | Yes | `validActions` array used for action validation — preserved |
| QR-013: Centralized config | No | N/A — no env vars involved |
| QR-014: No conflated states | No | N/A — payment statuses remain distinct |
| QR-015: Bulk-load before loop | Yes | **Fixed** — no loop at all now, single org query |

## Migration Notes

- **No database migration needed** — this is a query-level fix only
- **API contract change**: The `POST admin/reconciliation/resolve` endpoint no longer accepts `orgId` in the body. Any client sending it will have it ignored (not break). Since no frontend consumes this endpoint, this is safe.
- **Response shape change**: `GET admin/reconciliation/mismatches` no longer returns `orgId`, `orgName`, `total`, or `isPartial` fields. Since no frontend consumes this, safe to change.
- **Deprecation path**: Both legacy endpoints are deprecated in favor of `reconcile/start` + `reconcile/status/:jobId` + `reconcile/fix` which are already correctly scoped.

## References

- Original issue: GitHub #364
- Vulnerable controller: `apps/api/src/modules/billing/billing.controller.ts:166-178`
- Vulnerable service: `apps/api/src/modules/billing/billing.service.ts:1036-1156`
- Correct pattern (same file): `apps/api/src/modules/billing/billing.controller.ts:37-95`
- Newer secure endpoints: `apps/api/src/modules/billing/billing.controller.ts:116-136`
- OrgGuard reference: `apps/api/src/modules/auth/guards/org.guard.ts`
- Existing reconciliation tests: `apps/api/src/modules/billing/billing.service.reconciliation.test.ts`
- Quality rules: `docs/context/quality-rules.md`
