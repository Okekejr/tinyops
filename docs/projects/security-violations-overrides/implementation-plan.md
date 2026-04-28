## AI Context Summary

- **Purpose**: Fix critical cross-tenant security vulnerabilities in ViolationsController and OverridesController, wire the override workflow end-to-end, and add proper error/auth UX
- **Use When**: Implementing issues #111 and #116 on branch `fix/security-violations-overrides`
- **Key Components**: ViolationsController, OverridesController, OverridesService, violations page, api-client, override approval UI, login page callbackUrl
- **Critical Dependencies**: Existing auth guards (JwtGuard, OrgGuard, RolesGuard), ROLE_PERMISSIONS, usePermissions hook, approval-banner pattern
- **Common Patterns**: 4-guard stack from ApprovalsController, orgId filtering in Drizzle queries, canApprove permission gating, atomic UPDATE with status check
- **Related Files**: `apps/api/src/modules/policies/violations.controller.ts`, `overrides.controller.ts`, `overrides.service.ts`, `apps/web/src/app/violations/[id]/page.tsx`, `apps/web/src/lib/api-client.ts`, `apps/web/src/app/login/page.tsx`

# Security Fixes & Override Workflow — Implementation Plan (v3)

*Updated after Round 2 reviews. All blockers and high-severity findings resolved. Remaining medium/low findings from R2 incorporated.*

## Skills To Be Used

- **manage-tests**: Use when implementing test files in all phases

## Overview

Issues #111 and #116 expose critical cross-tenant security vulnerabilities in TinyOps's policy enforcement system. The ViolationsController has zero authentication — anyone can read violation data for any org. The OverridesController has auth guards but no org-scoping in service queries and no role checks on approve/deny — any authenticated user can approve overrides for any org.

Beyond the security fixes, the consumer review uncovered that the override workflow is **end-to-end non-functional**: the "Submit Request" button on the violations page is fake (local state only, no API call), and no admin UI exists to approve or deny overrides.

This plan addresses all of it across 4 phases. **Phases 1 and 2 MUST deploy atomically** — the backend security lockdown and frontend auth handling ship together to avoid a broken intermediate state.

## Current State Analysis

### Key Discoveries:

- **ViolationsController** (`violations.controller.ts:7-72`): Zero guards. Public endpoint. No orgId check.
- **ViolationsController policy lookup** (`violations.controller.ts:25-38`): Fetches policy by `evaluation.policyId` without orgId — defense-in-depth gap.
- **OverridesController** (`overrides.controller.ts:14-15`): Has `@UseGuards(JwtGuard, OrgGuard)` but missing `RoleFreshnessGuard` and `RolesGuard`. No `@Roles()` on approve/deny.
- **OverridesService.requestOverride** (`overrides.service.ts:12-42`): Accepts `evaluationId` and `policyId` from request body without verifying they belong to the caller's org. An attacker in Org A can insert an override pointing to Org B's evaluation.
- **OverridesService.approve** (`overrides.service.ts:44-88`): SELECT and UPDATE are not atomic — TOCTOU race allows double-approval. The `policyEvaluations` UPDATE at line 68-74 uses only `evaluationId` with no orgId check, enabling cross-org mutation.
- **OverridesService.deny** (`overrides.service.ts:90-113`): Parameter named `approvedBy` and stored in `approvedBy` column — semantic corruption for denial actions.
- **OverridesService.listByPolicy** (`overrides.service.ts:115-123`): No orgId filter. Returns overrides across all orgs.
- **OverridesService.findById** (`overrides.service.ts:125-134`): No orgId filter. Public method.
- **PoliciesService.getEvaluations** (`policies.service.ts:231-241`): Queries `policyEvaluations` by `policyId` only, no orgId. Data could leak if cross-org evaluations exist.
- **Violations page** (`violations/[id]/page.tsx:63, 233`): Uses raw `fetch()` without auth token (note: `apiClient.getViolation` already exists at `api-client.ts:292-317` but is unused). Override submit handler is `setOverrideSubmitted(true)` — no API call. Error handling is a single boolean with no 401/403/network distinction.
- **api-client.ts** (`api-client.ts:24-26`): Throws plain `Error` — loses HTTP status code. No `requestOverride()` method exists. `getViolation` already exists at line 292.
- **Login page** (`app/login/page.tsx:47, 58`): Hardcodes `callbackUrl: '/dashboard'` — does not read from query params. Violations page 401 → Sign In flow will redirect to dashboard instead of back to violation.
- **Existing pattern** (`approvals.controller.ts:18-19`): Full 4-guard stack `@UseGuards(JwtGuard, RoleFreshnessGuard, OrgGuard, RolesGuard)` with `@Roles('owner', 'admin')` on approve/deny at lines 72, 82. Approve service uses atomic `and(eq(id), eq(orgId))` in queries.
- **Permissions** (`permissions.ts:10, 22, 34, 46`): `canApprove` already defined — owner/admin: true, member: false.
- **Schema**: Both `policy_overrides` and `policy_evaluations` already have `orgId` columns with indexes.
- **OrgGuard limitation** (`org.guard.ts:19`): Only validates orgId if present in URL params or request body. Does NOT verify resource-level ownership — service-layer filtering is the real protection.
- **RoleFreshnessGuard limitation** (`role-freshness.guard.ts:13`): Skips role refresh on GET/HEAD/OPTIONS — effectively a no-op for read endpoints. Acceptable since no `@Roles` is applied to GET endpoints.

## What We're NOT Doing

- **Override notifications via email/Slack** — future enhancement. Mitigated by showing expiry info in the UI and extending override TTL to 24 hours. Accepted tradeoff: 24h window means pending overrides sit actionable longer than 4h. Since admin role is required and self-approval is prevented, the increased exposure is low-risk.
- **Audit logging for overrides** — can be added later following the existing `writeAuditEvent` pattern.
- **Multi-org workspace switcher** — unrelated scope.
- **Cron job to revert expired override commit statuses** — deferred. The commit status description will say "Override approved" without claiming a specific expiry window. Document that overrides are permanent at the GitHub level once approved.
- **Migration to rename `approvedBy` column to `resolvedBy`** — the column stores the resolver's userId for both approve and deny. Renaming is correct but requires a DB migration. Deferred; fix the parameter name in code now and document the column as tech debt.

## Deployment Strategy

**Phases 1 and 2 MUST ship as a single atomic deployment.** If the backend deploys auth guards (Phase 1) before the frontend switches to authenticated requests (Phase 2), the violations page will show "Evaluation not found" for all users because raw `fetch()` sends no auth token and the API returns 401.

**Deployment order:**
1. **Phase 1 + Phase 2**: Ship together in one PR. Backend security + frontend auth handling.
2. **Phase 3**: Can ship independently — adds override approval UI to the policy detail page.
3. **Phase 4**: Can ship independently — polish, hardening, and accessibility improvements.

**Backwards compatibility:** The `ApiError` change to `request()` is backwards-compatible — existing consumers that catch `Error` will still work since `ApiError extends Error`. The only behavioral change is that `err.status` is now available.

## Implementation Approach

Four phases:

1. **Phase 1** — Backend security fixes (guards, orgId filtering, atomic operations, input validation)
2. **Phase 2** — Frontend security + override wiring (ApiError, violations page auth, override form, login callbackUrl) — **ships atomically with Phase 1**
3. **Phase 3** — Override approval UI (admin queue on policy detail page)
4. **Phase 4** — Polish & hardening (audit, accessibility, design tokens, edge cases)

---

## Phase 1: Backend Security Fixes

### Overview
Close all cross-tenant vulnerabilities: add auth guards, scope all queries by orgId, validate input ownership, use atomic updates, and add role checks. This is deploy-blocking.

### Implementation:

#### 1. ViolationsController — Add Auth Guards + orgId on All Queries
**File**: `apps/api/src/modules/policies/violations.controller.ts`
**Changes**: Add full 4-guard stack. Extract orgId from JWT. Filter both the evaluation query AND the policy query by orgId for defense-in-depth.

```typescript
import { Controller, Get, Param, NotFoundException, BadRequestException, UseGuards, Req } from '@nestjs/common';
import { JwtGuard, type AuthenticatedRequest } from '../auth/guards/jwt.guard';
import { OrgGuard } from '../auth/guards/org.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { RoleFreshnessGuard } from '../auth/guards/role-freshness.guard';
import { getDb, policyEvaluations, policies } from '@tinyops/db';
import { eq, and } from 'drizzle-orm';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

@Controller('api/violations')
@UseGuards(JwtGuard, RoleFreshnessGuard, OrgGuard, RolesGuard)
export class ViolationsController {
  @Get(':evaluationId')
  async getViolation(
    @Req() req: AuthenticatedRequest,
    @Param('evaluationId') evaluationId: string,
  ) {
    if (!UUID_REGEX.test(evaluationId)) {
      throw new BadRequestException('Invalid evaluation ID format');
    }

    const db = getDb();
    const orgId = req.user.orgId;

    const [evaluation] = await db
      .select()
      .from(policyEvaluations)
      .where(and(
        eq(policyEvaluations.id, evaluationId),
        eq(policyEvaluations.orgId, orgId),
      ))
      .limit(1);

    if (!evaluation) throw new NotFoundException('Evaluation not found');

    const [policy] = await db
      .select({
        id: policies.id,
        name: policies.name,
        slug: policies.slug,
        description: policies.description,
        type: policies.type,
        enforcementLevel: policies.enforcementLevel,
        conditions: policies.conditions,
        message: policies.message,
      })
      .from(policies)
      .where(and(
        eq(policies.id, evaluation.policyId),
        eq(policies.orgId, orgId),
      ))
      .limit(1);

    // ... rest of response mapping unchanged ...
  }
}
```

#### 2. OverridesController — Add Full Guard Stack + @Roles + Pass orgId
**File**: `apps/api/src/modules/policies/overrides.controller.ts`
**Changes**: 
- Replace `@UseGuards(JwtGuard, OrgGuard)` with full 4-guard stack
- Add `@Roles('owner', 'admin')` to approve and deny endpoints
- Pass `req.user.orgId` to ALL service methods
- Note: `requestOverride` intentionally has no `@Roles` — any authenticated org member can request an override. Only approve/deny are admin-gated. This is documented and intentional.

```typescript
import {
  Controller, Get, Post, Param, Body, UseGuards, Req,
} from '@nestjs/common';
import { JwtGuard, type AuthenticatedRequest } from '../auth/guards/jwt.guard';
import { OrgGuard } from '../auth/guards/org.guard';
import { RoleFreshnessGuard } from '../auth/guards/role-freshness.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { OverridesService } from './overrides.service';

@Controller('api')
@UseGuards(JwtGuard, RoleFreshnessGuard, OrgGuard, RolesGuard)
export class OverridesController {
  constructor(private readonly overridesService: OverridesService) {}

  // No @Roles — any authenticated org member can request an override
  @Post('policies/:policyId/override')
  async requestOverride(
    @Req() req: AuthenticatedRequest,
    @Param('policyId') policyId: string,
    @Body() body: { evaluationId: string; repo: string; prNumber: number; sha: string; reason: string },
  ) {
    return this.overridesService.requestOverride({
      orgId: req.user.orgId,
      policyId,
      evaluationId: body.evaluationId,
      repo: body.repo,
      prNumber: body.prNumber,
      sha: body.sha,
      requestedBy: req.user.userId,
      requestReason: body.reason,
    });
  }

  @Post('overrides/:id/approve')
  @Roles('owner', 'admin')
  async approve(
    @Req() req: AuthenticatedRequest,
    @Param('id') id: string,
    @Body() body: { reason?: string },
  ) {
    return this.overridesService.approve(id, req.user.orgId, req.user.userId, body.reason);
  }

  @Post('overrides/:id/deny')
  @Roles('owner', 'admin')
  async deny(
    @Req() req: AuthenticatedRequest,
    @Param('id') id: string,
    @Body() body: { reason?: string },
  ) {
    return this.overridesService.deny(id, req.user.orgId, req.user.userId, body.reason);
  }

  @Get('policies/:policyId/overrides')
  async listByPolicy(
    @Req() req: AuthenticatedRequest,
    @Param('policyId') policyId: string,
  ) {
    return this.overridesService.listByPolicy(policyId, req.user.orgId);
  }
}
```

#### 3. OverridesService — Complete Security Overhaul
**File**: `apps/api/src/modules/policies/overrides.service.ts`
**Changes**:
- **requestOverride**: Validate `evaluationId` and `policyId` belong to caller's org before inserting. Check for existing pending override to prevent duplicates.
- **approve**: Add orgId to all queries (SELECT, UPDATE on policyOverrides, UPDATE on policyEvaluations). Use atomic UPDATE with `status = 'pending'` in WHERE to prevent TOCTOU race. Fix self-approval check.
- **deny**: Same atomic pattern. Rename parameter from `approvedBy` to `resolvedBy` for semantic correctness (column name stays as-is — documented tech debt).
- **listByPolicy**: Add orgId filter.
- **findById**: Add orgId parameter.

```typescript
import { Injectable, NotFoundException, ForbiddenException, ConflictException } from '@nestjs/common';
import { getDb, policyOverrides, policyEvaluations, policies } from '@tinyops/db';
import { eq, and, desc } from 'drizzle-orm';
import { IntegrationsService } from '../integrations/integrations.service';

const OVERRIDE_DURATION_HOURS = 24; // Extended from 4h — no notification system yet

@Injectable()
export class OverridesService {
  constructor(private readonly integrationsService: IntegrationsService) {}

  async requestOverride(input: {
    orgId: string;
    policyId: string;
    evaluationId: string;
    repo: string;
    prNumber: number;
    sha: string;
    requestedBy: string;
    requestReason: string;
  }) {
    const db = getDb();

    // Validate evaluationId belongs to caller's org
    const [evaluation] = await db
      .select({ id: policyEvaluations.id })
      .from(policyEvaluations)
      .where(and(
        eq(policyEvaluations.id, input.evaluationId),
        eq(policyEvaluations.orgId, input.orgId),
      ))
      .limit(1);
    if (!evaluation) throw new NotFoundException('Evaluation not found');

    // Validate policyId belongs to caller's org
    const [policy] = await db
      .select({ id: policies.id })
      .from(policies)
      .where(and(
        eq(policies.id, input.policyId),
        eq(policies.orgId, input.orgId),
      ))
      .limit(1);
    if (!policy) throw new NotFoundException('Policy not found');

    // Duplicate prevention: a partial unique index on (evaluation_id, org_id) WHERE status='pending'
    // enforces uniqueness at the DB level, eliminating the check-then-insert TOCTOU race.
    // The INSERT below will throw a unique constraint violation if a duplicate exists.
    // Wrap in try/catch and throw ConflictException on constraint error.

    const expiresAt = new Date(Date.now() + OVERRIDE_DURATION_HOURS * 60 * 60 * 1000);

    try {
      const [override] = await db
        .insert(policyOverrides)
        .values({
          orgId: input.orgId,
          policyId: input.policyId,
          evaluationId: input.evaluationId,
          repo: input.repo,
          prNumber: input.prNumber,
          sha: input.sha,
          requestedBy: input.requestedBy,
          requestReason: input.requestReason,
          status: 'pending',
          expiresAt,
        })
        .returning();

      return override;
    } catch (err: unknown) {
      if ((err as { code?: string }).code === '23505') {
        throw new ConflictException('A pending override already exists for this evaluation');
      }
      throw err;
    }
  }

  async approve(overrideId: string, orgId: string, approvedBy: string, reason?: string) {
    const db = getDb();

    // Pre-check: verify override exists, belongs to org, and is not self-approval
    // requestedBy is immutable after insert — no TOCTOU risk on this check
    const [existing] = await db
      .select({ requestedBy: policyOverrides.requestedBy })
      .from(policyOverrides)
      .where(and(
        eq(policyOverrides.id, overrideId),
        eq(policyOverrides.orgId, orgId),
      ))
      .limit(1);

    if (!existing) throw new NotFoundException('Override not found');
    if (existing.requestedBy === approvedBy) throw new ForbiddenException('Cannot approve your own override request');

    // Atomic check-and-update: include status='pending' and orgId in WHERE
    // Prevents TOCTOU race (double-approval) and cross-org access in one query
    const [updated] = await db
      .update(policyOverrides)
      .set({
        status: 'approved',
        approvedBy,
        approvalReason: reason,
        resolvedAt: new Date(),
        expiresAt: new Date(Date.now() + OVERRIDE_DURATION_HOURS * 60 * 60 * 1000),
      })
      .where(and(
        eq(policyOverrides.id, overrideId),
        eq(policyOverrides.orgId, orgId),
        eq(policyOverrides.status, 'pending'),
      ))
      .returning();

    if (!updated) throw new NotFoundException('Override not found or already resolved');

    // Update evaluation — scoped by orgId for defense-in-depth
    // If this affects 0 rows, it means pre-existing corrupt data — log warning but don't fail
    const evalResult = await db
      .update(policyEvaluations)
      .set({
        overrideBy: approvedBy,
        overrideReason: reason ?? 'Override approved',
      })
      .where(and(
        eq(policyEvaluations.id, updated.evaluationId),
        eq(policyEvaluations.orgId, orgId),
      ))
      .returning({ id: policyEvaluations.id });

    if (evalResult.length === 0) {
      console.warn(`Override ${overrideId} approved but evaluation ${updated.evaluationId} not found in org ${orgId} — possible pre-existing data corruption`);
    }

    // Post GitHub commit status — best effort
    try {
      await this.integrationsService.executeAction(orgId, 'github', 'set_commit_status', {
        sha: updated.sha,
        state: 'success',
        context: `TinyOps/override`,
        description: 'Override approved',
      }, { repo: updated.repo });
    } catch {
      // best-effort
    }

    return updated;
  }

  async deny(overrideId: string, orgId: string, resolvedBy: string, reason?: string) {
    const db = getDb();

    // Atomic check-and-update with orgId + status
    const [updated] = await db
      .update(policyOverrides)
      .set({
        status: 'denied',
        approvedBy: resolvedBy, // column name is tech debt — stores resolver's userId
        approvalReason: reason,
        resolvedAt: new Date(),
      })
      .where(and(
        eq(policyOverrides.id, overrideId),
        eq(policyOverrides.orgId, orgId),
        eq(policyOverrides.status, 'pending'),
      ))
      .returning();

    if (!updated) throw new NotFoundException('Override not found or already resolved');

    return updated;
  }

  async listByPolicy(policyId: string, orgId: string) {
    const db = getDb();
    return db
      .select()
      .from(policyOverrides)
      .where(and(
        eq(policyOverrides.policyId, policyId),
        eq(policyOverrides.orgId, orgId),
      ))
      .orderBy(desc(policyOverrides.createdAt))
      .limit(50);
  }

  async findById(id: string, orgId: string) {
    const db = getDb();
    const [override] = await db
      .select()
      .from(policyOverrides)
      .where(and(
        eq(policyOverrides.id, id),
        eq(policyOverrides.orgId, orgId),
      ))
      .limit(1);
    if (!override) throw new NotFoundException('Override not found');
    return override;
  }
}
```

#### 4. Schema — Add Partial Unique Index for Duplicate Override Prevention
**File**: `packages/db/src/schema/policy-overrides.ts`
**Changes**: Add a partial unique index that prevents duplicate pending overrides at the database level, eliminating the check-then-insert TOCTOU race entirely.

```typescript
// Add to indexes:
idx_policy_overrides_pending_unique: uniqueIndex('idx_policy_overrides_pending_unique')
  .on(policyOverrides.evaluationId, policyOverrides.orgId)
  .where(eq(policyOverrides.status, 'pending')),
```

This requires a Drizzle migration (`pnpm --filter @tinyops/db drizzle-kit generate`, then apply).

#### 5. Enforcement Service — Embed Policy Context in target_url
**File**: `apps/api/src/modules/policies/enforcement.service.ts`
**Changes**: When constructing the violations `target_url` for GitHub commit statuses, append query params with the policy name and pass/fail status. This allows the 401 screen to show a meaningful summary to unauthenticated users (external contributors) without requiring a separate API call.

```typescript
const targetUrl = evaluation
  ? `${frontendUrl}/violations/${evaluation.id}?policy=${encodeURIComponent(policy.name)}&passed=${evaluation.passed}`
  : undefined;
```

The violations page 401 screen reads these from `searchParams` to display: "Policy '[name]' failed. Sign in for full details."

#### 6. PoliciesService.getEvaluations — Add orgId Filter
**File**: `apps/api/src/modules/policies/policies.service.ts`
**Changes**: Add orgId parameter to `getEvaluations` and include it in the WHERE clause for defense-in-depth.

```typescript
async getEvaluations(policyId: string, orgId: string, page: number, pageSize: number) {
  const db = getDb();
  return db
    .select()
    .from(policyEvaluations)
    .where(and(
      eq(policyEvaluations.policyId, policyId),
      eq(policyEvaluations.orgId, orgId),
    ))
    .orderBy(desc(policyEvaluations.evaluatedAt))
    .offset((page - 1) * pageSize)
    .limit(pageSize);
}
```

Update the corresponding controller call in `PoliciesController` to pass `req.user.orgId`:

```typescript
// In PoliciesController.getEvaluations:
return this.policiesService.getEvaluations(id, req.user.orgId, page, pageSize);
```

### Tests (write alongside implementation — TDD):

> Use the `manage-tests` skill (planning mode) to generate detailed specs for this phase.

#### Unit Tests:
- **OverridesService.requestOverride**: Throws NotFoundException when evaluationId belongs to different org
- **OverridesService.requestOverride**: Throws NotFoundException when policyId belongs to different org
- **OverridesService.requestOverride**: Throws ConflictException when pending override already exists
- **OverridesService.approve**: Returns NotFoundException when override belongs to different org
- **OverridesService.approve**: Returns NotFoundException when override is already resolved (atomic check)
- **OverridesService.approve**: Throws ForbiddenException on self-approval and rolls back
- **OverridesService.approve**: Scopes policyEvaluations UPDATE by orgId
- **OverridesService.deny**: Same org-isolation and atomic tests
- **OverridesService.listByPolicy**: Returns empty for wrong orgId
- **OverridesService.findById**: Throws NotFoundException for wrong orgId
- **Concurrent approve race**: Two simultaneous approvals — only one succeeds

#### Integration Tests:
- `GET /api/violations/:id` returns 401 with no token
- `GET /api/violations/:id` returns 404 when evaluation belongs to different org
- `GET /api/violations/:id` scopes policy lookup by orgId
- `POST /api/policies/:policyId/override` returns 404 when evaluationId belongs to different org
- `POST /api/policies/:policyId/override` returns 409 when pending override exists
- `POST /api/overrides/:id/approve` returns 403 for member role
- `POST /api/overrides/:id/deny` returns 403 for member role
- `POST /api/overrides/:id/approve` returns 404 when override belongs to different org
- `POST /api/overrides/:id/approve` returns 404 when override is already approved (atomic)
- `POST /api/overrides/:id/approve` returns 403 on self-approval
- `GET /api/policies/:policyId/overrides` returns empty array for wrong org
- `GET /api/policies/:id/evaluations` scoped by orgId

### Success Criteria:

#### Automated Verification:
- [ ] All integration tests above pass
- [ ] All unit tests above pass
- [ ] TypeScript compiles with no errors
- [ ] `grep -rn "@Controller" apps/api/src --include="*.ts"` — all data-access controllers have `@UseGuards`

#### Manual Verification:
- [ ] Unauthenticated curl to violations endpoint returns 401
- [ ] Authenticated curl with wrong org context returns 404 for violations
- [ ] Member-role user gets 403 on approve/deny
- [ ] `requestOverride` with cross-org evaluationId returns 404
- [ ] Two simultaneous approve requests — only one succeeds

---

## Phase 2: Frontend Security + Override Wiring

**DEPLOYMENT: Ships atomically with Phase 1.**

### Overview
Update the API client to preserve HTTP status codes, update the violations page to use authenticated requests with proper error/auth states (including a public summary for unauthenticated users), wire the override form to the real API, and fix the login page to support callbackUrl.

### Implementation:

#### 1. ApiError Class in api-client.ts
**File**: `apps/web/src/lib/api-client.ts`
**Changes**: Add `ApiError` class. Update `request()` to throw it. Remove stale `// Violations (public)` comment at line 195. Backwards-compatible — `ApiError extends Error`.

```typescript
export class ApiError extends Error {
  constructor(message: string, public status: number) {
    super(message);
    this.name = 'ApiError';
  }
}

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  // ... existing session/headers logic ...

  if (!res.ok) {
    const error = await res.json().catch(() => ({ message: res.statusText }));
    throw new ApiError(error.message ?? `Request failed: ${res.status}`, res.status);
  }
  // ... rest unchanged ...
}
```

#### 2. Add Override API Methods to apiClient
**File**: `apps/web/src/lib/api-client.ts`
**Changes**: Add `requestOverride()`, `approveOverride()`, `denyOverride()`, `getOverridesByPolicy()`. Note: `getViolation` already exists at line 292 — no changes needed for it.

```typescript
// Policy Overrides
requestOverride: (policyId: string, input: {
  evaluationId: string; repo: string; prNumber: number; sha: string; reason: string;
}) =>
  request<unknown>(`/api/policies/${policyId}/override`, {
    method: 'POST',
    body: JSON.stringify(input),
  }),
getOverridesByPolicy: (policyId: string) =>
  request<unknown[]>(`/api/policies/${policyId}/overrides`),
approveOverride: (id: string, reason?: string) =>
  request<unknown>(`/api/overrides/${id}/approve`, {
    method: 'POST',
    body: JSON.stringify({ reason }),
  }),
denyOverride: (id: string, reason?: string) =>
  request<unknown>(`/api/overrides/${id}/deny`, {
    method: 'POST',
    body: JSON.stringify({ reason }),
  }),
```

#### 3. Login Page — Support callbackUrl from Query Params
**File**: `apps/web/src/app/login/page.tsx`
**Changes**: Read `callbackUrl` from `searchParams` and pass it to `signIn()` instead of hardcoding `/dashboard`. This is a prerequisite for the violations auth flow.

```typescript
// Read from URL: /login?callbackUrl=/violations/abc-123
const callbackUrl = searchParams.get('callbackUrl') ?? '/dashboard';

// Pass to signIn:
signIn('github', { callbackUrl });
signIn('credentials', { ...creds, callbackUrl });
```

#### 4. Violations Page — Auth + Error States + Public Summary + Real Override
**File**: `apps/web/src/app/violations/[id]/page.tsx`
**Changes**:
- Switch from raw `fetch()` to existing `apiClient.getViolation()` (already exists at `api-client.ts:292`)
- Replace boolean `error` state with union: `'loading' | 'ok' | 'unauthenticated' | 'forbidden' | 'not-found' | 'network-error'`
- Wire override form to `apiClient.requestOverride()` with validation
- Add branded error screens for each state
- Add skeleton loading state

```typescript
import { apiClient, ApiError } from '@/lib/api-client';
import { useSession } from 'next-auth/react';
import { Skeleton } from '@/components/ui/skeleton';
import { toast } from 'sonner';

type PageState = 'loading' | 'ok' | 'unauthenticated' | 'forbidden' | 'not-found' | 'network-error';

export default function ViolationDetailPage() {
  const params = useParams();
  const id = params.id as string;
  const { data: session, status: sessionStatus } = useSession();
  const [pageState, setPageState] = useState<PageState>('loading');
  const [data, setData] = useState<ViolationData | null>(null);
  const [overrideReason, setOverrideReason] = useState('');
  const [overrideLoading, setOverrideLoading] = useState(false);
  const [overrideSubmitted, setOverrideSubmitted] = useState(false);
  const [showOverrideForm, setShowOverrideForm] = useState(false);

  useEffect(() => {
    if (sessionStatus === 'loading') return;

    apiClient.getViolation(id)
      .then((result) => { setData(result); setPageState('ok'); })
      .catch((err) => {
        if (err instanceof ApiError) {
          if (err.status === 401) setPageState('unauthenticated');
          else if (err.status === 403) setPageState('forbidden');
          else setPageState('not-found');
        } else if (err instanceof TypeError && err.message.includes('fetch')) {
          setPageState('network-error');
        } else {
          setPageState('not-found');
        }
      });
  }, [id, sessionStatus]);

  // Override submit handler — REAL API call with validation
  const handleOverrideSubmit = async () => {
    if (!data?.evaluation || !data?.policy) return;
    if (overrideReason.trim().length < 10) return;
    setOverrideLoading(true);
    try {
      await apiClient.requestOverride(data.policy.id, {
        evaluationId: data.evaluation.id,
        repo: data.evaluation.repo,
        prNumber: data.evaluation.prNumber,
        sha: data.evaluation.sha,
        reason: overrideReason,
      });
      setOverrideSubmitted(true);
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        toast.error('A pending override already exists for this evaluation');
      } else {
        toast.error((err as Error).message);
      }
    } finally {
      setOverrideLoading(false);
    }
  };
  // ... render based on pageState ...
}
```

**Error screens** (branded, using semantic color tokens from design system):

**Loading state**: Skeleton layout matching the page structure (header + card + sections). Use `<Skeleton>` component from `ui/skeleton.tsx`.

**401 (unauthenticated)**: Same page layout with TinyOps header. Read `policy` and `passed` from URL searchParams (embedded in target_url by the enforcement service in Phase 1). Show:
- If params present: "Policy '[name]' failed. Sign in for full details and to request an override." + Sign In button
- If no params (direct URL visit): "Sign in to view this policy check" + Sign In button
- Sign In links to `/login?callbackUrl=${encodeURIComponent(window.location.pathname + window.location.search)}`
- This gives external contributors immediate context about what failed without requiring auth.

**403 (forbidden)**: Shield icon + "You don't have access to this evaluation" + "Go to Dashboard" button + footer showing signed-in email (fallback to "Signed in via GitHub" when email is null due to GitHub privacy settings).

**404 (not found)**: Keep existing screen.

**Network error**: Wifi-off icon + "Unable to connect. Check your internet and try again." + "Retry" button. On retry: set pageState to `'loading'` (shows skeleton), re-run the fetch. On re-failure: return to `'network-error'` screen. Use a `retry()` callback function (not useEffect dependency) so the button can trigger imperatively.

**Override form validation**:
- Minimum 10 characters with inline helper text: "Minimum 10 characters — explain the business reason"
- Character counter showing current / 10 minimum (and 500 max)
- Submit button: shows "Submitting..." + spinner while loading, disabled during submission
- Cancel button: also disabled during submission
- On error: show inline red error text below the submit button (matches login form pattern) in addition to toast
- `aria-live="polite"` on the form feedback container so screen readers announce success/error
- Success message: "Override requested. An admin must approve within 24 hours or this request will expire. You'll see the commit status update when approved."

#### 5. Loading State — Use Skeleton
**File**: `apps/web/src/app/violations/[id]/page.tsx`
**Changes**: Replace plain "Loading..." text with `<Skeleton>` components matching the page layout (header bar, status card, condition list).

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- **ApiError**: `status` property preserved, `instanceof Error` is true, `instanceof ApiError` is true
- **Override form validation**: Submit disabled when reason < 10 chars
- **Override form**: Shows character counter

#### Integration Tests:
- Violations page renders 401 screen when session is unauthenticated
- Violations page renders 403 screen on ApiError with status 403
- Violations page renders network-error screen on TypeError
- Violations page renders skeleton during loading
- Override form submit calls `apiClient.requestOverride` with correct params
- Override form shows error toast on 409 (duplicate)
- Override form shows "Submitting..." state during API call
- Login page reads callbackUrl from searchParams and passes to signIn

### Success Criteria:

#### Automated Verification:
- [ ] `ApiError` class exported from api-client.ts
- [ ] `apiClient.requestOverride` method exists and sends POST
- [ ] Violations page imports and uses existing `apiClient.getViolation` (not raw fetch)
- [ ] No raw `fetch()` calls remain on violations page
- [ ] `// Violations (public)` comment removed
- [ ] Login page reads `callbackUrl` from searchParams
- [ ] TypeScript compiles with no errors

#### Manual Verification:
- [ ] Visit `/violations/{id}` while logged out → see "Sign in" screen with Sign In button
- [ ] Click Sign In → login → redirected back to `/violations/{id}` (not dashboard)
- [ ] Visit `/violations/{id}` for wrong org → see "Access denied" screen
- [ ] Visit `/violations/{id}` for own org → see full violation details
- [ ] Disconnect network → visit violations page → see "Unable to connect" with Retry button
- [ ] Click "Request Override" → type 5 chars → submit button disabled, helper text shown
- [ ] Type 10+ chars → submit → see "Submitting..." state → see success message with 24h expiry info
- [ ] Submit override with network error → see error toast
- [ ] Click "Request Override" twice on same evaluation → second attempt shows "pending override already exists" toast

---

## Phase 3: Override Approval UI

### Overview
Add override approval queue to the policy detail page. Mirror the existing `ApprovalBanner` pattern for consistency. Admins/owners see approve/deny with confirmation; members see read-only status.

### Implementation:

#### 1. Override List Component
**File**: `apps/web/src/components/policies/override-list.tsx` (new)
**Changes**: Create a component that lists override requests for a policy with approve/deny actions.

```typescript
interface OverrideListProps {
  policyId: string;
  canApprove: boolean;
  currentUserId?: string;
}

export function OverrideList({ policyId, canApprove, currentUserId }: OverrideListProps) {
  // ... implementation below
}
```

**Component states**:
- **Loading**: `<Skeleton>` rows matching the table layout (use `TableSkeleton` pattern)
- **Error**: Inline retry banner — "Failed to load overrides. [Retry]" (matches existing error pattern)
- **Empty**: "No override requests for this policy. Team members can request overrides when a blocking policy prevents their PR from merging."
- **Data**: Table with columns: Requester, Reason, Status, Time, Actions

**Row rendering by status**:
- **Pending**: Amber border, clock icon + `formatTimeRemaining(expiresAt)` (reuse from `ApprovalBanner`). If `expiresAt < now`, show "Expired" label and disable action buttons.
- **Approved**: Green border, checkmark icon, "Approved by [name]"
- **Denied**: Muted/dimmed row, "Denied by [name]"

**Action buttons** (only on pending rows):
- Shown only when `canApprove === true` — hidden (not disabled) for members
- Hidden on self-request rows (where `requestedBy === currentUserId`) with tooltip: "Cannot approve your own request"
- Hidden on expired rows
- **Inline confirmation before approve**: Replace approve/deny buttons with confirmation: "Approve override for [repo]#[PR]? This will update the commit status." + Confirm/Cancel buttons (matches `RepoSwitchConfirm` inline pattern). `autoFocus` on Confirm button. Escape key dismisses and restores original buttons.
- **Deny**: Same inline pattern: "Deny override for [repo]#[PR]?" + Confirm/Cancel. `autoFocus` on Confirm. Escape dismisses.
- Per-row loading state: disable both buttons + show spinner on clicked button (mirror `ApprovalBanner`'s `loading: 'approve' | 'deny' | null` pattern)

**Toast messages** (specific, not generic):
- Approve success: "Override approved — commit status updated for [repo]#[PR]"
- Deny success: "Override denied for [repo]#[PR]"
- Error: pass through `(err as Error).message`

**Non-admin label**: When `canApprove === false`, show subtle info line below the table: "Only admins can approve or deny override requests"

**Accessibility**:
- `aria-live="polite"` on the list container for dynamic status changes
- `aria-label` on approve/deny buttons with context: "Approve override for [repo]#[PR]"
- `role="status"` on pending/approved/denied badges
- Semantic `<table>` with `<th>` headers
- All interactive elements keyboard-navigable (native `<button>` handles this)

**Reduced motion**: Wrap any entrance animations in the existing `PageTransition` component or check `prefersReducedMotion`.

#### 2. Integrate into Policy Detail Page
**File**: `apps/web/src/app/(dashboard)/policies/[id]/page.tsx`
**Changes**: Add "Override Requests" section after evaluations. Use `usePermissions()` to get `canApprove`. Pass `currentUserId` from session.

```typescript
import { OverrideList } from '@/components/policies/override-list';
import { usePermissions } from '@/hooks/use-permissions';
import { useSession } from 'next-auth/react';

const { canApprove } = usePermissions();
const { data: session } = useSession();
const currentUserId = (session as { user?: { id?: string } })?.user?.id;

// In JSX, after evaluations section:
<section>
  <h2>Override Requests</h2>
  <OverrideList
    policyId={policy.id}
    canApprove={canApprove}
    currentUserId={currentUserId}
  />
</section>
```

#### 3. Self-Approval Warning on Override Request
**File**: `apps/web/src/app/violations/[id]/page.tsx` (update from Phase 2)
**Changes**: After successful override submission, if the current user has the `canApprove` permission (is admin/owner), show an additional note below the success message: "Note: You cannot approve your own override request. Another admin or owner will need to review it." This uses `usePermissions().canApprove` which is already available — no new API call needed.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- **OverrideList**: Renders skeleton during loading
- **OverrideList**: Renders error state with retry button on fetch failure
- **OverrideList**: Renders empty state with guidance text
- **OverrideList**: Renders override rows with correct status indicators and colors
- **OverrideList**: Hides approve/deny buttons when `canApprove` is false
- **OverrideList**: Shows "Only admins can approve" label for members
- **OverrideList**: Hides approve/deny on self-request rows
- **OverrideList**: Shows "Expired" label when `expiresAt < now`
- **OverrideList**: Shows inline confirmation on approve click
- **OverrideList**: Disables buttons during per-row action loading

#### Integration Tests:
- Policy detail page shows override list section
- Admin user can approve an override → confirmation → confirm → success toast → list refreshes
- Admin user denies an override → confirmation → success toast
- Member user sees read-only override list with "Only admins can approve" label
- Self-request rows show no action buttons
- Approve triggers GitHub commit status update
- Deny posts a GitHub PR comment

#### 4. GitHub PR Comments on Override Resolution
**File**: `apps/api/src/modules/policies/overrides.service.ts`
**Changes**: Post a GitHub PR comment on both approval and denial so the requesting developer gets feedback on the PR timeline.
- Approve: "Override approved by [admin]. Commit status updated." (best-effort, after commit status)
- Deny: "Override request denied by [admin]. Reason: [reason]." (best-effort)
Both use `this.integrationsService.executeAction(orgId, 'github', 'create_pr_comment', ...)` wrapped in try/catch.

### Success Criteria:

#### Automated Verification:
- [ ] `OverrideList` component exists and renders all states (loading, error, empty, data)
- [ ] Approve/deny buttons conditionally rendered based on `canApprove`
- [ ] Inline confirmation shown before approve/deny
- [ ] `aria-live`, `aria-label`, `role="status"` present on appropriate elements
- [ ] Policy detail page imports and renders `OverrideList`
- [ ] TypeScript compiles with no errors
- [ ] All existing tests pass

#### Manual Verification:
- [ ] Navigate to policy detail page → see "Override Requests" section
- [ ] As admin: see approve/deny buttons on pending overrides → click approve → see confirmation → confirm → see success toast → list refreshes
- [ ] As member: see override list without action buttons → see "Only admins can approve" label
- [ ] Expired override: shows "Expired" label, no action buttons
- [ ] Self-request row: no action buttons visible
- [ ] After approving override: check GitHub → commit status updated to success
- [ ] Keyboard navigation: Tab through action buttons, Enter to activate

---

## Phase 4: Polish & Hardening

### Overview
Final safety checks, edge cases, design consistency, and accessibility improvements.

### Implementation:

#### 1. Grep-Audit All Controllers for Missing Guards
Run a quick audit to ensure no other controllers have similar gaps.

```bash
grep -rn "@Controller" apps/api/src --include="*.ts" | while read line; do
  file=$(echo "$line" | cut -d: -f1)
  grep -q "UseGuards" "$file" || echo "MISSING GUARDS: $file"
done
```

Document any intentionally public endpoints (e.g., webhook receivers).

#### 2. Violations Page — Migrate from Raw RGB to Design Tokens
**File**: `apps/web/src/app/violations/[id]/page.tsx`
**Changes**: Replace hardcoded `rgb(9,9,11)`, `rgb(250,250,250)`, etc. with semantic tokens (`bg-surface-primary`, `text-content-primary`, `text-content-tertiary`, `border-edge`). This is a visual no-op (tokens map to same values) but prevents the page from diverging from the design system.

#### 3. Input Validation DTO for Override Request
**File**: `apps/api/src/modules/policies/overrides.controller.ts`
**Changes**: Add a validation DTO with class-validator decorators:
- `evaluationId`: `@IsUUID()`
- `policyId`: validated via URL param
- `repo`: `@IsString()`, `@MaxLength(255)`
- `prNumber`: `@IsInt()`, `@Min(1)`
- `sha`: `@IsString()`, `@Length(40, 40)`
- `reason`: `@IsString()`, `@MinLength(10)`, `@MaxLength(500)`

#### 5. Document OrgGuard Limitation
**File**: `apps/api/src/modules/auth/guards/org.guard.ts`
**Changes**: Add a code comment explaining that OrgGuard only validates orgId from URL params/body. Service-layer filtering is the real multi-tenancy protection. OrgGuard is defense-in-depth for endpoints that include orgId in the request shape.

#### 6. Document RoleFreshnessGuard GET Skip
**File**: `apps/api/src/modules/auth/guards/role-freshness.guard.ts`
**Changes**: Add a code comment explaining that GET endpoints use the JWT role without refresh. If `@Roles` is ever added to a GET endpoint, consider removing the GET skip.

#### 7. Expired Session Handling
**File**: `apps/web/src/app/violations/[id]/page.tsx`
**Changes**: If session expires while on the page (detected via `useSession` status change), show inline "Your session has expired" + Sign In link (not a toast).

### Success Criteria:

#### Automated Verification:
- [ ] No data-access controllers found without `@UseGuards` (excluding intentionally public webhook endpoints)
- [ ] Full test suite passes
- [ ] TypeScript compiles cleanly
- [ ] Linting passes
- [ ] Validation DTO rejects invalid input (unit tests)

#### Manual Verification:
- [ ] End-to-end flow: Create PR → policy fails → click "Details" on GitHub → sign in → redirected back to violations page → see violation → request override → admin approves on policy page → commit status updates to success
- [ ] Verify no cross-org data leakage via curl with different org tokens
- [ ] Verify member cannot approve/deny overrides via both UI and direct API call
- [ ] Violations page visual consistency with dashboard pages (design tokens)
- [ ] Screen reader: override list announces status changes via aria-live

---

## Testing Strategy

Tests are **not** optional or a trailing follow-up. The preferred approach is **TDD**:
- Write tests alongside or before implementation, not after
- Each phase above includes its own test specifications
- A phase is not complete until its tests are written and passing
- Use the `manage-tests` skill (planning mode) when specifying tests for each phase

### Test Priorities:
1. **Security assertions** (Phase 1) — most critical, prevent regression of the vulnerability
2. **API integration** (Phase 2) — verify override form actually submits, error states render correctly
3. **Permission gating** (Phase 3) — verify role-based UI rendering, confirmation dialogs
4. **Edge cases** (Phase 4) — expired sessions, validation DTOs, cross-org curl tests

### Critical Race Condition Tests:
- Two simultaneous approve requests → only one succeeds, other gets 404
- Approve + deny race → only one succeeds
- Request override twice for same evaluation → second gets 409

## Performance Considerations

- `listByPolicy` already has `LIMIT 50` and the `orgId` index exists — no new performance concerns
- Violations query adds one `AND` condition to an indexed column — negligible impact
- `requestOverride` adds two SELECT queries for validation — acceptable for a write operation
- Override list on policy page is a new network request — use SWR or React Query for caching if latency is noticeable
- Duplicate override check adds one SELECT — bounded by unique (evaluationId, orgId, status) combination

## Migration Notes

- No database migrations required — all columns and indexes already exist
- Override TTL changed from 4 hours to 24 hours — this is a code constant change, not a migration
- The `approvedBy` column stores the resolver's userId for both approvals and denials. This is semantic tech debt. A future migration should rename it to `resolvedBy`. For now, the code parameter is renamed but the column stays.

## References

- Issue #111: [CRITICAL] Unauthenticated ViolationsController exposes cross-org policy data
- Issue #116: [CRITICAL] Override endpoints missing org-scoping and role checks — cross-org IDOR
- Business Review: `.context/business-review-security-fixes.md`
- Consumer Review: `.context/consumer-review-security-fixes.md`
- UX Review: `.context/ux-review-security-fixes.md`
- Round 1 Reviews: `.context/senior-review-security-plan-r1.md`, `consumer-review-security-plan-r1.md`, `ux-review-security-plan-r1.md`, `validate-review-security-plan-r1.md`
- Existing approval pattern: `apps/api/src/modules/approvals/approvals.controller.ts:18-19, 71-88`
- Guard implementations: `apps/api/src/modules/auth/guards/`
- Permission constants: `packages/shared/src/constants/permissions.ts`
