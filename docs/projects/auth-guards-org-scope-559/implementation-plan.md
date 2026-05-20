## AI Context Summary

- **Purpose**: Fix authorization gaps in auth admin endpoints, reconciliation org-scoping, and UUID path param validation
- **Use When**: Implementing issue #559 security hardening
- **Key Components**: auth.controller.ts, billing.controller.ts, billing.service.ts, team.service.ts, role-freshness.guard.ts, format-error.ts, error-toast.ts, admin-session-management.tsx, error-codes.ts
- **Critical Dependencies**: RoleFreshnessGuard, clearMembershipCache, ParseUuidOr404Pipe, NotificationsService, AuditWriterService
- **Common Patterns**: NestJS guards, BoundedMap caching, sonner toast, AnimatePresence, AppException error codes
- **Related Files**: docs/context/quality-rules.md, docs/context/audit-baseline.md

---

# Issue #559: Auth Guards, Org-Scope, and UUID Validation

## Skills To Be Used

- **manage-tests**: Use when implementing test files (Phases 1-4)

## Overview

Three security gaps identified during a deep codebase audit:

1. Admin session management endpoints skip `RoleFreshnessGuard` — demoted admins retain session-kill capabilities for up to 5 minutes
2. Reconciliation status endpoint lacks org-scope — theoretical cross-tenant data leak
3. Path parameters flow to DB without UUID format validation

Additionally, reviews identified a critical cache invalidation gap (`changeRole`/`removeMember` don't clear membership cache) and missing UX for role-change scenarios.

## Current State Analysis

### Key Discoveries:

- `RoleFreshnessGuard` exists at `apps/api/src/modules/auth/guards/role-freshness.guard.ts:24-72` and is used by 56+ endpoints across the codebase, but NOT on the 3 admin session endpoints
- Admin session endpoints at `auth.controller.ts:238-290` use `@UseGuards(JwtGuard, OrgGuard, RolesGuard)` only
- `clearMembershipCache` at `role-freshness.guard.ts:19-21` is only called during ownership transfers (`team.service.ts:609-610, 762-763`), NOT during `changeRole` (line 461) or `removeMember` (line 501)
- `ParseUuidOr404Pipe` already exists at `apps/api/src/common/pipes/parse-uuid-or-404.pipe.ts` — just needs to be applied to path params
- Reconciliation jobs Map at `billing.service.ts:963-971` does NOT store `orgId` on job objects
- `getReconciliationStatus` at `billing.service.ts:1014-1016` does a bare Map lookup with no org verification
- Frontend `format-error.ts` already handles `ORG_MEMBERSHIP_REVOKED` with persistent toast and `FORBIDDEN` with role-specific messaging — existing handlers are sufficient
- `admin-session-management.tsx` catches errors generically at lines 63, 103, 122 — needs 403-specific handling
- Notification system supports `team_updates` category and the `notify()` API is well-defined

## What We're NOT Doing

- WebSocket/BroadcastChannel for cross-tab permission sync (separate feature)
- Grace period UX before role revocation takes effect (product decision, not a security fix)
- Full audit of all controllers for guard consistency (track as separate issue)
- Changing the 5-minute cache TTL on the RoleFreshnessGuard (existing design)
- New `ROLE_DOWNGRADED` error code — reviewed and rejected because the guard cannot know endpoint-required roles (that's RolesGuard's job), and throwing on all requests would break non-admin endpoints for demoted users. Existing `FORBIDDEN` handling is sufficient.

---

## Implementation Approach

**Strategy:** Fix from backend outward. First close the security gaps (guards, org-scope, UUID validation), then fix the cache invalidation gap, then add audit/notification support, then update the frontend UX.

**Order rationale:** Phases 1-3 MUST ship together as a unit. Phase 1 adds the guard but the GET endpoint (`adminListSessions`) will still serve stale cached roles until Phase 3's `clearMembershipCache` call invalidates the cache on role change. The DELETE/POST endpoints are immediately protected by Phase 1 alone (guard does a DB check for non-read requests), but the GET endpoint only becomes fully protected once the cache is cleared on demotion (Phase 3). Phase 4 (frontend UX) is independently shippable but should be included in the same PR for coherence.

---

## Phase 1: Add RoleFreshnessGuard to Auth Admin Endpoints

### Overview
Add `RoleFreshnessGuard` to the 3 admin session management endpoints that currently skip it. This is the highest-priority fix — a one-line change per endpoint.

### Implementation:

#### 1. Auth Controller Guard Addition
**File**: `apps/api/src/modules/auth/auth.controller.ts`
**Changes**: Add `RoleFreshnessGuard` to the guards array for all 3 admin session endpoints

```typescript
// Line 238-240: adminListSessions
@Get('admin/sessions/:userId')
@UseGuards(JwtGuard, RoleFreshnessGuard, OrgGuard, RolesGuard)
@Roles('owner', 'admin')

// Line 250-252: adminRevokeSession
@Delete('admin/sessions/:userId/:sessionId')
@UseGuards(JwtGuard, RoleFreshnessGuard, OrgGuard, RolesGuard)
@Roles('owner', 'admin')

// Line 267-269: adminInvalidateSessions
@Post('admin/invalidate-sessions/:userId')
@UseGuards(JwtGuard, RoleFreshnessGuard, OrgGuard, RolesGuard)
@Roles('owner', 'admin')
```

Note: `RoleFreshnessGuard` must come AFTER `JwtGuard` (needs `req.user`) and BEFORE `OrgGuard`/`RolesGuard` (sets `user.orgRole`). This matches the pattern used in `billing.controller.ts:263`.

#### 2. Import RoleFreshnessGuard
**File**: `apps/api/src/modules/auth/auth.controller.ts`
**Changes**: Add import (confirmed NOT currently present in this file):

```typescript
import { RoleFreshnessGuard } from './guards/role-freshness.guard';
```

### Tests (write alongside implementation -- TDD):

#### Unit Tests:
- **RoleFreshnessGuard on admin endpoints**: Verify that a request with a revoked membership (no orgMembers row) to `GET admin/sessions/:userId` returns 403 with code `ORG_MEMBERSHIP_REVOKED`
- **RoleFreshnessGuard on admin endpoints**: Verify that a request with valid membership passes through to the handler

#### Integration Tests:
- Call `DELETE admin/sessions/:userId/:sessionId` with a user whose membership was just deleted — expect 403
- Call `POST admin/invalidate-sessions/:userId` after the caller's role was changed from admin to member — expect 403 (because RolesGuard will reject after RoleFreshnessGuard updates `orgRole`)

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/api test` passes
- [ ] `pnpm --filter @tinyops/api lint` passes
- [ ] TypeScript compiles without errors

#### Manual Verification:
- [ ] Admin can still list/revoke sessions normally
- [ ] A user whose membership is deleted gets 403 on admin session endpoints

---

## Phase 2: Add Org-Scope to Reconciliation Status + UUID Validation

### Overview
Store `orgId` on reconciliation jobs and verify it on status lookup. Apply `ParseUuidOr404Pipe` to all relevant path params. Return 404 (not 403) for cross-org lookups to avoid revealing resource existence.

### Implementation:

#### 1. Store orgId on Reconciliation Jobs
**File**: `apps/api/src/modules/billing/billing.service.ts`
**Changes**: Add `orgId` field to the reconciliation job type and store it when creating jobs

```typescript
// Line 963-971: Add orgId to job type
private reconciliationJobs = new Map<string, {
  status: 'running' | 'completed' | 'failed';
  orgId: string;
  checked: number;
  total: number;
  drifted: { orgId: string; field: string; dbValue: string; stripeValue: string }[];
  errors: string[];
  startedAt: number;
  completedAt?: number;
}>();

// Line 993-1001: Store orgId when creating job
const job = {
  status: 'running' as const,
  orgId,
  checked: 0,
  total: 0,
  drifted: [],
  errors: [],
  startedAt: Date.now(),
};
```

#### 2. Add Org-Scoped Status Lookup
**File**: `apps/api/src/modules/billing/billing.service.ts`
**Changes**: Update `getReconciliationStatus` to accept and verify orgId

```typescript
getReconciliationStatus(jobId: string, callerOrgId: string) {
  const job = this.reconciliationJobs.get(jobId);
  if (!job || job.orgId !== callerOrgId) return null;
  const { orgId: _orgId, ...result } = job;
  return result;
}
```

Note: Strip `orgId` from the response to avoid leaking internal scoping information to the frontend. The caller already knows their own orgId.

#### 3. Pass orgId from Controller + Return 404 on Not Found
**File**: `apps/api/src/modules/billing/billing.controller.ts`
**Changes**: Add `@Req() req: AuthenticatedRequest` parameter (new param — method currently has no `@Req()`). Pass `req.user.orgId` to `getReconciliationStatus`. Throw 404 when job not found (instead of returning empty object).

```typescript
// Line 269-275
@Get('reconcile/status/:jobId')
@UseGuards(JwtGuard, RoleFreshnessGuard, OrgGuard, RolesGuard)
@Roles('owner')
async getReconciliationStatus(
  @Req() req: AuthenticatedRequest,
  @Param('jobId', new ParseUuidOr404Pipe('Reconciliation job')) jobId: string,
) {
  const result = this.billingService.getReconciliationStatus(jobId, req.user.orgId);
  if (!result) {
    throw new AppException({ code: 'NOT_FOUND', message: 'Reconciliation job not found.', status: HttpStatus.NOT_FOUND, recoverable: false });
  }
  return result;
}
```

Note: This changes behavior from returning `200 {}` to returning `404`. This is a REST semantics improvement — consumers can now distinguish "job doesn't exist" from "job has empty data". No frontend currently polls this endpoint directly (reconciliation is admin/system-only), so no frontend changes are needed for this behavior change.

#### 4. Apply ParseUuidOr404Pipe to Auth Admin Path Params
**File**: `apps/api/src/modules/auth/auth.controller.ts`
**Changes**: Add pipe to `userId` and `sessionId` params on admin endpoints

```typescript
// adminListSessions
async adminListSessions(
  @Req() req: AuthenticatedRequest,
  @Param('userId', new ParseUuidOr404Pipe('User')) userId: string,
)

// adminRevokeSession
async adminRevokeSession(
  @Req() req: AuthenticatedRequest,
  @Param('userId', new ParseUuidOr404Pipe('User')) userId: string,
  @Param('sessionId', new ParseUuidOr404Pipe('Session')) sessionId: string,
)

// adminInvalidateSessions
async adminInvalidateSessions(
  @Req() req: AuthenticatedRequest,
  @Param('userId', new ParseUuidOr404Pipe('User')) userId: string,
)
```

#### 5. Import ParseUuidOr404Pipe
**File**: `apps/api/src/modules/auth/auth.controller.ts` and `apps/api/src/modules/billing/billing.controller.ts`
**Changes**: Add import (confirmed NOT currently present in either file):

```typescript
// In both auth.controller.ts and billing.controller.ts:
import { ParseUuidOr404Pipe } from '../../common/pipes/parse-uuid-or-404.pipe';
```

### Tests (write alongside implementation -- TDD):

#### Unit Tests:
- **getReconciliationStatus**: Returns job (without orgId field) when callerOrgId matches
- **getReconciliationStatus**: Returns null when callerOrgId doesn't match (cross-org attempt)
- **getReconciliationStatus**: Returns null when jobId doesn't exist
- **getReconciliationStatus**: Update existing tests in `billing.service.reconciliation.test.ts` to pass `callerOrgId` second argument (signature changed)
- **ParseUuidOr404Pipe**: Rejects non-UUID strings with 404
- **ParseUuidOr404Pipe**: Accepts valid UUIDs

#### Integration Tests:
- `GET reconcile/status/:jobId` with correct org returns job data (200)
- `GET reconcile/status/:jobId` with wrong org returns 404
- `GET reconcile/status/:jobId` with nonexistent jobId returns 404
- `GET admin/sessions/not-a-uuid` returns 404
- `DELETE admin/sessions/valid-uuid/not-a-uuid` returns 404

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/api test` passes
- [ ] `pnpm --filter @tinyops/api lint` passes
- [ ] TypeScript compiles without errors

#### Manual Verification:
- [ ] Reconciliation start/poll workflow still works for correct org
- [ ] Polling with a fabricated or cross-org jobId returns 404 with "Reconciliation job not found"
- [ ] Malformed UUID in admin session URL returns 404

---

## Phase 3: Fix Cache Invalidation Gap + Audit Logging

### Overview
Add `clearMembershipCache` calls to `changeRole` and `removeMember` so the RoleFreshnessGuard fires immediately (not after 5-minute cache expiry). Add a distinct audit event when the guard blocks an unauthorized admin attempt. Add in-app notification on role demotion.

### Implementation:

#### 1. Cache Invalidation in changeRole
**File**: `apps/api/src/modules/team/team.service.ts`
**Changes**: Add `clearMembershipCache(member.userId, orgId)` after the DB update in `changeRole`

```typescript
// After line 490 (the DB update returning)
const [updated] = await db
  .update(orgMembers)
  .set({ role: newRole })
  .where(eq(orgMembers.id, memberId))
  .returning();

clearMembershipCache(member.userId, orgId);
```

#### 2. Cache Invalidation in removeMember
**File**: `apps/api/src/modules/team/team.service.ts`
**Changes**: Add `clearMembershipCache(member.userId, orgId)` after the DB delete in `removeMember`

```typescript
// After line 538 (the delete)
await db
  .delete(orgMembers)
  .where(eq(orgMembers.id, memberId));

clearMembershipCache(member.userId, orgId);
```

#### 3. In-App Notification on Role Demotion
**File**: `apps/api/src/modules/team/team.service.ts`
**Changes**: After role change, if it's a demotion (admin -> member), send notification to affected user. Fetch both actor name/email and recipient email for proper delivery.

```typescript
// After the audit write in changeRole (after line 496)
const isDemotion = this.isRoleDemotion(oldRole, newRole);
if (isDemotion) {
  try {
    const [actor] = await db
      .select({ name: users.name, email: users.email })
      .from(users)
      .where(eq(users.id, actorId))
      .limit(1);

    const [recipient] = await db
      .select({ email: users.email })
      .from(users)
      .where(eq(users.id, member.userId))
      .limit(1);

    const actorLabel = actor?.name ?? actor?.email?.split('@')[0] ?? 'An admin';

    this.notificationsService.notify({
      orgId,
      category: 'team_updates',
      title: `Your role was changed to ${newRole}`,
      body: `${actorLabel} changed your role from ${oldRole} to ${newRole}. Some features are no longer accessible. Contact the org owner if you have questions.`,
      actionUrl: '/settings',
      resourceType: 'team',
      resourceId: member.userId,
      severity: 'warning',
      recipients: [{ userId: member.userId, email: recipient?.email ?? '', role: newRole, reason: 'target' }],
    }).catch(err => log.error({ err, userId: member.userId }, 'Failed to send role-change notification'));
  } catch (err) {
    log.error({ err, userId: member.userId, orgId }, 'Failed to prepare role-change notification');
  }
}
```

Note: The entire notification block is wrapped in try-catch so a DB failure (actor/recipient lookup) does not cause a 500 response. The role change itself has already succeeded and been committed. Notification delivery is best-effort.

Design decisions:
- **Title** uses specific language ("changed to member") so the user gets immediate signal without reading the body
- **Actor identity** uses display name first, email prefix as fallback — avoids exposing full email addresses (matches existing team notification patterns)
- **Recipient email** is fetched from DB so the notification system can deliver email if configured (empty string could skip email delivery)
- **actionUrl** points to `/settings` (general) not `/settings?tab=team` because a demoted member may not have access to the team tab
- **reason** uses `'target'` to match the concise, role-oriented naming used elsewhere in the codebase
- **Delivery guarantee**: Verified that `notifications.service.ts:124-166` iterates directly over the passed `recipients` array — it does NOT resolve recipients by category. Explicit recipients are the delivery list. The affected user WILL receive the notification regardless of category routing.
- **Deduplication**: The notification service deduplicates by `orgId:category:resourceId` for 5 minutes. Since `resourceId` is `member.userId`, rapid role toggling (admin→member→admin→member within 5 min) would suppress the second notification. This is acceptable — if a role is toggled twice in 5 minutes, the user already knows something is happening. No change needed.

#### 4. Role Demotion Helper
**File**: `apps/api/src/modules/team/team.service.ts`
**Changes**: Add private method to determine if a role change is a demotion

```typescript
private isRoleDemotion(oldRole: string, newRole: string): boolean {
  const hierarchy = ['owner', 'admin', 'member'];
  const oldIdx = hierarchy.indexOf(oldRole);
  const newIdx = hierarchy.indexOf(newRole);
  if (oldIdx === -1 || newIdx === -1) return false;
  return newIdx > oldIdx;
}
```

Note: Returns `false` for unknown roles (defensive — prevents false positives if the DB contains unexpected values). Severity is hardcoded to `'warning'` which is appropriate since only admin→member demotion exists today. If more role tiers are added, `isRoleDemotion` would be the single source of truth for determining demotion severity.

#### 4b. Reconciliation Job orgId Naming Clarification
The existing `drifted` array already has an `orgId` field (the org being checked). The new top-level `orgId` is the CALLER's org. To avoid confusion, the type uses `orgId` at the top level (consistent with how all other services scope data) — the `drifted[].orgId` is a different semantic (the org whose billing data drifted).

#### 5. Audit Event for Blocked Admin Attempts
**File**: `apps/api/src/modules/auth/guards/role-freshness.guard.ts`
**Changes**: When the guard throws `ORG_MEMBERSHIP_REVOKED`, log a distinct audit event. Since guards don't have access to the audit writer service (they're not injectable in the same way), we'll use the logger with a structured security event that can be picked up by the audit trail.

```typescript
// In the if (!member) block, before throwing:
if (!member) {
  membershipCache.delete(cacheKey);
  log.warn(
    { userId: user.userId, orgId: user.orgId, method: request.method, path: request.url },
    'Blocked access from revoked member (security.unauthorized_access_attempt)',
  );
  throw new AppException({
    code: 'ORG_MEMBERSHIP_REVOKED',
    message: 'Your access to this organization has been revoked',
    status: HttpStatus.FORBIDDEN,
    recoverable: false,
  });
}
```

Note: We use structured logging rather than the AuditWriterService here because guards execute before controller context is fully established. The log event can be correlated via the userId/orgId fields. The existing audit trail already captures the endpoint-level `@Audit` decorators for successful admin actions.

### Tests (write alongside implementation -- TDD):

#### Unit Tests:
- **changeRole**: After changing role, `clearMembershipCache` is called with correct userId/orgId
- **removeMember**: After removing member, `clearMembershipCache` is called with correct userId/orgId
- **changeRole**: Demotion (admin -> member) triggers notification
- **changeRole**: Promotion (member -> admin) does NOT trigger demotion notification
- **isRoleDemotion**: Correctly identifies demotions vs promotions

#### Integration Tests:
- Change role from admin to member, then immediately call an admin endpoint as the demoted user — expect 403 (no 5-min delay)
- Remove a member, then immediately call any authenticated endpoint as that user — expect 403

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/api test` passes
- [ ] `pnpm --filter @tinyops/api lint` passes
- [ ] TypeScript compiles without errors

#### Manual Verification:
- [ ] Role change is immediately effective (no 5-minute window)
- [ ] Demoted user receives in-app notification
- [ ] Promoted user does NOT receive demotion notification
- [ ] Blocked access attempts appear in structured logs

---

## Phase 4: Frontend UX Improvements

### Overview
Handle 403s specifically in the admin session panel and improve error messaging for role-change scenarios. The existing `FORBIDDEN` and `ORG_MEMBERSHIP_REVOKED` error codes already provide adequate frontend handling — no new error codes are needed.

**Important implementation notes:**
- The current catch blocks use bare `catch {` (no error variable). All three must be changed to `catch (err)` to bind the error for `instanceof` checking.
- New import needed: `ApiError` from `@/lib/api-client`.
- A new `permissionDenied` state is added to disable all action buttons after a 403.
- Error handling uses inline banner only (component's existing pattern) — no `showErrorToast` to avoid dual-notification.

### Implementation:

#### 1. No New Error Codes Needed
The existing error handling already covers all scenarios:
- `ORG_MEMBERSHIP_REVOKED` (user fully removed) — persistent toast with "Sign out" action
- `FORBIDDEN` with role message (user demoted but still member) — toast showing required role + "View team" action
- Generic 403 fallback — "Your role may have changed. Refresh the page to update your permissions."

No `ROLE_DOWNGRADED` code is introduced. The guard doesn't know what role the endpoint requires, so it cannot throw a demotion-specific error. The existing `RolesGuard` → `FORBIDDEN` flow is correct and already handled well by the frontend.

#### 2. Frontend: Admin Session Panel 403 Handling
**File**: `apps/web/src/components/settings/admin-session-management.tsx`
**Changes**: Detect 403 errors specifically. On 403: show a persistent inline permission-revoked message with a recovery link, and disable all action buttons. Do NOT auto-close the panel — let the user dismiss manually via the X button or Escape key. Use ONLY the inline error banner (not `showErrorToast`) to avoid dual-notification — this matches the component's existing self-managed error pattern.

Add a `permissionDenied` state and a ref for timeout cleanup:
```typescript
const [permissionDenied, setPermissionDenied] = useState(false);
const errorTimeoutRef = useRef<ReturnType<typeof setTimeout>>();
```

Add cleanup on unmount/close (prevents stale `setError(null)` calls on unmounted component):
```typescript
useEffect(() => {
  return () => { if (errorTimeoutRef.current) clearTimeout(errorTimeoutRef.current); };
}, []);
```

Update all three catch blocks (change bare `catch {` to `catch (err)` to bind the error variable):

```typescript
// In fetchSessions (line 57-68):
const fetchSessions = useCallback(async () => {
  if (!userId) return;
  setLoading(true);
  try {
    const result = await apiClient.adminListSessions(userId);
    setSessions(result);
  } catch (err) {
    if (err instanceof ApiError && err.status === 403) {
      setPermissionDenied(true);
      setError('You no longer have admin access to manage sessions.');
    } else {
      setError('Unable to load sessions for this user.');
    }
  } finally {
    setLoading(false);
  }
}, [userId]);

// In handleRevoke (line 92-109):
} catch (err) {
  if (err instanceof ApiError && err.status === 403) {
    setPermissionDenied(true);
    setError('You no longer have admin access to manage sessions.');
  } else {
    setError('Unable to revoke session. Please try again.');
    errorTimeoutRef.current = setTimeout(() => setError(null), 4000);
  }
}

// In handleInvalidateAll (line 111-128):
} catch (err) {
  if (err instanceof ApiError && err.status === 403) {
    setPermissionDenied(true);
    setError('You no longer have admin access to manage sessions.');
  } else {
    setError('Unable to sign out all sessions. Please try again.');
    errorTimeoutRef.current = setTimeout(() => setError(null), 4000);
  }
}
```

Disable action buttons when `permissionDenied` is true:
```typescript
// On each "Revoke" button, add:
disabled={revokingId === session.id || permissionDenied}

// On "Sign Out All" button, add:
disabled={invalidating || permissionDenied}
```

Suppress the empty-state message when `permissionDenied` (to avoid contradictory "No sessions found" appearing alongside the 403 error banner):
```typescript
// Change the empty-state condition (line 181-182):
) : sessions.length === 0 && !permissionDenied ? (
  <p className="text-xs text-content-tertiary py-4">No active sessions found for this user.</p>
) : (
```

Update the error banner to include a recovery link when `permissionDenied`:
```typescript
<AnimatePresence>
  {error && (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      className="text-xs text-status-danger bg-status-danger-subtle rounded-md px-3 py-2 mb-4"
    >
      {error}
      {permissionDenied && (
        <a href="/settings?tab=team" className="block mt-1 text-accent-primary hover:underline">
          View team settings
        </a>
      )}
    </motion.div>
  )}
</AnimatePresence>
```

Note: Using inline error only (no `showErrorToast`) is consistent with this component's existing self-managed error pattern. Other settings components (danger-tab, export-card) use `showErrorToast` exclusively, but this panel manages its own error UI. The recovery link ("View team settings") provides the same navigation path that `showErrorToast` would have offered.

#### 3. Import ApiError in Admin Session Panel
**File**: `apps/web/src/components/settings/admin-session-management.tsx`
**Changes**: Add `ApiError` to the import from `@/lib/api-client`

```typescript
import { apiClient, ApiError } from '@/lib/api-client';
```

#### 4. Add AnimatePresence Exit Animation for Error Banner
**File**: `apps/web/src/components/settings/admin-session-management.tsx`
**Changes**: Wrap the error display in `<AnimatePresence>` and add exit animation for smooth dismissal

```typescript
<AnimatePresence>
  {error && (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      className="text-xs text-status-danger bg-status-danger-subtle rounded-md px-3 py-2 mb-4"
    >
      {error}
    </motion.div>
  )}
</AnimatePresence>
```

### Tests (write alongside implementation -- TDD):

#### Unit Tests:
- **admin-session-management**: 403 error sets `permissionDenied` state and disables action buttons
- **admin-session-management**: Non-403 errors show generic messages and do NOT set permissionDenied
- **admin-session-management**: Recovery link appears when `permissionDenied` is true

#### Integration Tests:
- Admin session panel shows "no longer have admin access" on 403 with disabled buttons
- Panel remains open for user to dismiss manually
- "View team settings" link is visible in the error banner

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/web lint` passes
- [ ] `pnpm --filter @tinyops/web build` passes (type check)
- [ ] TypeScript compiles without errors

#### Manual Verification:
- [ ] Demoted admin sees "You no longer have admin access to manage sessions" inline error
- [ ] All action buttons (Revoke, Sign Out All) are disabled after 403
- [ ] "View team settings" link appears in the inline error banner
- [ ] Empty-state "No active sessions" message is suppressed when permission is denied
- [ ] Panel does NOT auto-close — user dismisses via X or Escape
- [ ] Normal admin flow (list, revoke, invalidate) still works with no regressions
- [ ] Error banner animates in/out smoothly

---

## Testing Strategy

Tests are written alongside each phase (TDD):
- **Phase 1**: Guard presence tests (verify guard rejects unauthorized)
- **Phase 2**: Org-scope logic tests + UUID validation tests
- **Phase 3**: Cache invalidation integration tests + notification tests
- **Phase 4**: Frontend component tests for 403 handling

Use the `manage-tests` skill (planning mode) when specifying tests for each phase.

## Performance Considerations

- **RoleFreshnessGuard DB hit**: Admin session management is a low-frequency operation (admins manually managing sessions). The extra DB query per request is negligible.
- **clearMembershipCache on role change**: No performance impact — just a Map.delete() call.
- **Reconciliation orgId storage**: Adding one string field to an in-memory Map entry. No impact.
- **ParseUuidOr404Pipe**: Pure regex check, sub-microsecond. Actually SAVES DB work by rejecting invalid UUIDs before they hit queries.

## Quality Rules Compliance (REQUIRED)

| Rule | Relevant? | How Satisfied |
|------|-----------|---------------|
| QR-001: No sequential loop updates | No | No loops introduced |
| QR-002: All queries must have limits | Yes | All new DB queries use `.limit(1)` (role lookup in guard, member lookup in notification) |
| QR-003: No raw parseInt | No | No parseInt usage |
| QR-004: JSONB typed access | No | No JSONB columns touched |
| QR-005: Rate limiting fail closed | No | No new rate limiting introduced |
| QR-006: Dedup TTL | No | No dedup mechanisms |
| QR-007: Token format validation | No | We validate UUIDs via ParseUuidOr404Pipe — same principle |
| QR-008: Public endpoints rate limited | No | No public endpoints modified |
| QR-009: Fire-and-forget error logging | Yes | Notification send in changeRole uses `.catch(err => log.error(...))` per rule |
| QR-010: Loops/waits with timeouts | No | No loops introduced |
| QR-011: DB commit before fallible side-effect | Yes | Notification is sent AFTER DB commit and audit write — notification failure doesn't need rollback (graceful degradation) |
| QR-012: No hardcoded string literals | Yes | Role names compared via hierarchy array, error codes use existing constants (`ORG_MEMBERSHIP_REVOKED`, `FORBIDDEN`, `NOT_FOUND`) |
| QR-013: Centralized config | No | No env vars accessed |
| QR-014: Distinct states | No | No conflated statuses |
| QR-015: Bulk-load before loop | No | No loops over IDs |

## ESLint Rules Compliance (REQUIRED)

| ESLint Rule | Maps To | Compliance |
|-------------|---------|------------|
| `tinyops/no-parseint-without-validation` | QR-003 | No parseInt used |
| `tinyops/no-unbounded-query` | QR-002 | All queries have `.limit(1)` |
| `tinyops/no-await-in-loop` | QR-001/QR-015 | No await in loops |
| `tinyops/no-new-map-without-bounded` | QR-005/QR-010 | No new Maps created (existing reconciliationJobs Map already bounded by MAX_RECONCILIATION_JOBS + setTimeout cleanup) |
| `no-restricted-syntax` (process.env) | QR-013 | No process.env usage |
| `no-restricted-syntax` (empty catch) | QR-009 | All catches log at error level |

## Changelog

**Include entry:** Yes
**Reason:** Security fix that hardens authorization for admin operations — users benefit from improved trust and compliance posture
**Category:** security
**Draft title:** "Strengthened admin session and billing authorization"
**Draft summary:** "Added role freshness checks to admin session endpoints, org-scoped reconciliation status, UUID validation on path parameters, and immediate cache invalidation on role changes."

## Migration Notes

No database migrations required. All changes are code-level:
- New guard decorators (behavioral, not schema)
- New field on in-memory Map (not persisted)
- Frontend error handling improvements (additive)

## References

- Original issue: GitHub #559
- Related tracked issue: #364 (IDOR in billing reconciliation — this plan fixes the status endpoint portion)
- RoleFreshnessGuard: `apps/api/src/modules/auth/guards/role-freshness.guard.ts`
- ParseUuidOr404Pipe: `apps/api/src/common/pipes/parse-uuid-or-404.pipe.ts`
- Admin session panel: `apps/web/src/components/settings/admin-session-management.tsx`
- Similar guard usage: `apps/api/src/modules/billing/billing.controller.ts:263`
