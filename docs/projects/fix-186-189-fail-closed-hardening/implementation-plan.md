## AI Context Summary

- **Purpose**: Fix critical fail-open notification suppression (#186) and harden invitation acceptance (#189), plus audit/fix systemic silent error swallowing
- **Use When**: Implementing fixes on branch `feature/issue-186-189`
- **Key Components**: SuppressionService, EmailQueueService, TeamController, TeamService, team-schema validation
- **Critical Dependencies**: Redis (IORedis), BullMQ, Zod, @tinyops/shared
- **Common Patterns**: Zod schema validation via `validate()`, AppException, `vi.mock` with chain proxy for Drizzle
- **Related Files**: `suppression.service.ts`, `email-queue.service.ts`, `team.controller.ts`, `team.service.ts`, `team-schema.ts`, `validate.ts`

# Fix #186 & #189: Fail-Closed Suppression + Invitation Hardening

## Skills To Be Used

- **manage-tests**: Phases 1, 2, 3, and 4 all include test specifications

## Overview

Two bugs from the codebase audit. Issue #186 is critical: the notification suppression service fails open when Redis is unavailable, flooding users with duplicate alerts. Issue #189 reported a missing email check on invitation acceptance, but the check already exists at `team.service.ts:282` -- however, the controller has no input validation and passes `''` as a fallback email, which warrants hardening. This plan also addresses the systemic `.catch(() => {})` and `.catch((e) => { /* comment */ })` patterns found across 11 backend locations.

## Current State Analysis

### Issue #186 -- Suppression Service (CRITICAL)
- **File**: `apps/api/src/modules/notifications/suppression.service.ts` (34 lines)
- Line 15-17: `!this.redis` returns `false` (not suppressed) -- fail-open
- Line 26-31: Redis error caught, returns `false` -- fail-open
- Both paths should return `true` (suppressed) to fail-closed
- No fallback deduplication when Redis is unavailable

### Issue #189 -- Invitation Acceptance
- **File**: `apps/api/src/modules/team/team.service.ts:282` -- email check EXISTS
- **File**: `apps/api/src/modules/team/team.controller.ts:98` -- `user?.email ?? ''` passes empty string on DB miss
- No Zod schema for `acceptInvitation` body (token is unvalidated)
- No Zod schema for `transferOwnership` body (newOwnerId is unvalidated)

### Systemic: Silent Error Swallowing (Backend Only)
| Location | Pattern | Severity |
|----------|---------|----------|
| `worker-main.ts:384` | `.catch(() => {})` on cleanup queue registration | HIGH |
| `policy-webhook.controller.ts:99` | `.catch(() => {})` on pending status post | MEDIUM |
| `billing.service.ts:322-323` | `.catch(() => {})` on queue/connection close | MEDIUM |
| `team.service.ts:319` | `.catch(() => {})` on join notification | LOW |
| `organizations.controller.ts:145` | `.catch(() => {})` on old avatar delete | LOW |
| `organizations.controller.ts:167` | `.catch(() => {})` on avatar delete | LOW |
| `email-queue.service.ts:29-34` | catch logs warning but returns void (caller unaware of failure) | LOW |
| `approvals.service.ts:91,184,256` | `.catch((e) => { /* notification best-effort */ })` -- error captured but unused | MEDIUM |
| `integrations.service.ts:107` | `.catch((e) => { /* notification best-effort */ })` -- error captured but unused | MEDIUM |
| `billing.service.ts:319` | bare `} catch {` swallows email scheduling failure silently | MEDIUM |

### Key Discoveries
- Circuit breaker pattern exists in `enforcement.service.ts:485-518` (DB-backed, 80% threshold, 30min cooldown) -- too heavy for suppression; in-memory fallback is simpler and sufficient
- Validation uses Zod schemas via `validate()` helper at `common/validate.ts`
- Team schemas live in `packages/shared/src/validation/team-schema.ts`, re-exported from `packages/shared/src/index.ts`
- Test framework: Vitest with `vi.mock`, `vi.fn()`, chain proxy for Drizzle
- Redis injected as `IORedis | null` via `@Inject('REDIS')` token

## What We're NOT Doing

- Frontend `.catch(() => {})` fixes (separate issue; different risk profile and different patterns)
- Full circuit breaker for suppression (in-memory Map fallback is simpler and equally effective)
- Rate limiting on invitation acceptance (token is 32-byte hex = 2^256 entropy; brute force is not practical)
- Notification service health indicator in dashboard (nice-to-have, separate issue)

## Implementation Approach

Four sequential phases, each independently testable and committable:

1. **Phase 1**: Fix the critical fail-open bug (5 minutes, immediate risk reduction)
2. **Phase 2**: Add in-memory fallback for Redis-down dedup (resilience)
3. **Phase 3**: Harden invitation acceptance with validation (security)
4. **Phase 4**: Fix systemic silent error swallowing across backend (reliability)

---

## Phase 1: Fail-Closed Suppression (Critical Fix)

### Overview
Flip both `return false` to `return true` in suppression.service.ts. When Redis is unavailable, suppress all duplicate-eligible notifications rather than allowing floods.

**Note**: Phase 1 is an interim safety fix. Phase 2 immediately replaces these `return true` paths with the in-memory fallback, which is strictly better (allows first-occurrence notifications through). Phase 1 tests that assert `return true` on Redis failure will be updated in Phase 2 to assert fallback behavior.

### Implementation

#### 1. SuppressionService -- Fail-Closed
**File**: `apps/api/src/modules/notifications/suppression.service.ts`
**Changes**: Change both `return false` to `return true`, upgrade log levels

```typescript
// Line 15-17: Change from fail-open to fail-closed
if (!this.redis) {
  logger.warn('Redis unavailable — suppression active (fail-closed)');
  return true;  // was: return false
}

// Line 26-31: Change from fail-open to fail-closed
catch (error) {
  logger.error(
    { error: String(error) },
    'Redis suppression check failed — suppressing (fail-closed)',
  );
  return true;  // was: return false
}
```

### Tests (write alongside implementation -- TDD)

#### Unit Tests
**File**: `apps/api/src/modules/notifications/suppression.service.test.ts` (NEW)

| Test | What to verify |
|------|----------------|
| `isSuppressed returns false for first notification (Redis SET NX returns OK)` | When Redis SET returns `'OK'`, notification is NOT suppressed |
| `isSuppressed returns true for duplicate within window (Redis SET NX returns null)` | When Redis SET returns `null`, notification IS suppressed |
| `isSuppressed returns true when Redis is null (fail-closed)` | When `this.redis` is `null`, returns `true` |
| `isSuppressed returns true when Redis throws (fail-closed)` | When `redis.set()` throws, returns `true` |
| `isSuppressed constructs correct Redis key` | Key format: `suppress:{orgId}:{category}:{suppressionKey}` |
| `isSuppressed uses correct TTL from windowMs` | `Math.ceil(windowMs / 1000)` passed as EX value |
| `isSuppressed defaults windowMs to 3600000 (1 hour)` | Default parameter used when not provided |

**Mock setup**:
```typescript
const mockRedis = { set: vi.fn() };
// Test null redis: new SuppressionService(null)
// Test error: mockRedis.set.mockRejectedValue(new Error('Connection lost'))
// Test OK: mockRedis.set.mockResolvedValue('OK')
// Test suppressed: mockRedis.set.mockResolvedValue(null)
```

### Success Criteria

#### Automated Verification
- [ ] `suppression.service.test.ts` -- all 7 tests pass
- [ ] `pnpm --filter @tinyops/api exec tsc --noEmit` passes
- [ ] `pnpm --filter @tinyops/api test` passes

#### Manual Verification
- [ ] With `REDIS_URL` unset, notifications with suppression keys are suppressed (check logs for "fail-closed")
- [ ] With `REDIS_URL` set and Redis running, normal dedup works (first notification through, duplicates suppressed)

---

## Phase 2: In-Memory Fallback for Redis-Down Deduplication

### Overview
When Redis is unavailable, fall back to an in-memory `Map` with TTL-based eviction. This provides reduced-quality deduplication (per-process, not shared across instances) rather than suppressing everything or allowing everything.

### Implementation

#### 1. SuppressionService -- In-Memory Fallback
**File**: `apps/api/src/modules/notifications/suppression.service.ts`
**Changes**: Add private `Map<string, number>` with TTL eviction; use as fallback when Redis fails

```typescript
import { Injectable, Inject } from '@nestjs/common';
import type IORedis from 'ioredis';
import { logger } from '../../common/logger';

@Injectable()
export class SuppressionService {
  private readonly fallbackCache = new Map<string, number>();
  private lastEviction = Date.now();
  private fallbackLoggedAt = 0;

  constructor(@Inject('REDIS') private readonly redis: IORedis | null) {}

  async isSuppressed(
    orgId: string,
    category: string,
    suppressionKey: string,
    windowMs: number = 3_600_000,
  ): Promise<boolean> {
    const key = `suppress:${orgId}:${category}:${suppressionKey}`;

    if (!this.redis) {
      this.logFallbackOnce('Redis unavailable — using in-memory suppression fallback');
      return this.checkFallback(key, windowMs);
    }

    const windowSeconds = Math.ceil(windowMs / 1000);

    try {
      const result = await this.redis.set(key, '1', 'EX', windowSeconds, 'NX');
      return result !== 'OK';
    } catch (error) {
      logger.error({ error: String(error) }, 'Redis suppression check failed');
      this.logFallbackOnce('Falling back to in-memory suppression');
      return this.checkFallback(key, windowMs);
    }
  }

  // Throttles warn logs to once per 60s to avoid noise during sustained outage.
  // Resets on process restart (intentional: you want to know each time a process starts degraded).
  private logFallbackOnce(message: string): void {
    const now = Date.now();
    if (now - this.fallbackLoggedAt > 60_000) {
      logger.warn(message);
      this.fallbackLoggedAt = now;
    }
  }

  private checkFallback(key: string, windowMs: number): boolean {
    this.evictStale();

    if (this.fallbackCache.size >= 10_000) {
      this.logFallbackOnce('In-memory suppression cache full (10,000 keys) — suppressing to protect memory');
      return true;
    }
    // Known limitation: when cache is full, legitimate first-occurrence notifications
    // are suppressed until eviction clears stale entries (runs every 60s).

    const expiresAt = this.fallbackCache.get(key);
    if (expiresAt && expiresAt > Date.now()) {
      return true; // suppressed
    }
    this.fallbackCache.set(key, Date.now() + windowMs);
    return false; // first occurrence, allow through
  }

  private evictStale(): void {
    const now = Date.now();
    if (now - this.lastEviction < 60_000) return; // evict at most once per minute
    this.lastEviction = now;
    for (const [key, expiresAt] of this.fallbackCache) {
      if (expiresAt <= now) this.fallbackCache.delete(key);
    }
  }
}
```

### Tests (write alongside implementation -- TDD)

#### Unit Tests
**File**: `apps/api/src/modules/notifications/suppression.service.test.ts` (extend from Phase 1)

| Test | What to verify |
|------|----------------|
| `fallback: first notification is allowed through` | Returns `false` for first call with a key |
| `fallback: duplicate within window is suppressed` | Returns `true` for second call with same key within windowMs |
| `fallback: notification allowed after window expires` | Returns `false` after windowMs has elapsed |
| `fallback: different keys are independent` | Two different suppression keys don't interfere |
| `fallback used when redis is null` | Null redis triggers fallback path, not `return true` |
| `fallback used when redis throws` | Redis error triggers fallback path, not `return true` |
| `eviction runs at most once per minute` | Multiple rapid calls don't trigger repeated evictions |
| `stale entries are evicted` | Entries past their TTL are removed from the map |
| `fallback: suppresses when cache reaches 10,000 entries` | Returns `true` without adding new entry when Map.size >= 10,000 |
| `fallback: warn log throttled to once per minute` | `logger.warn` called once, not on every subsequent call within 60s |

**Mock setup**: Use `vi.useFakeTimers()` to control `Date.now()` for TTL testing.

### Success Criteria

#### Automated Verification
- [ ] All Phase 1 + Phase 2 tests pass (17 total)
- [ ] Type checking passes
- [ ] No regressions in existing tests

#### Manual Verification
- [ ] With `REDIS_URL` unset: first notification with a suppression key goes through, immediate duplicate is suppressed, notification goes through again after window expires
- [ ] With Redis running: behavior unchanged from Phase 1 (Redis is primary)

---

## Phase 3: Invitation Acceptance Hardening

### Overview
Add Zod validation for `acceptInvitation` and `transferOwnership` request bodies. Add explicit null-check for user email in the controller before calling the service.

### Implementation

#### 1. Add Zod Schemas
**File**: `packages/shared/src/validation/team-schema.ts`
**Changes**: Add `acceptInvitationSchema` and `transferOwnershipSchema`

```typescript
// Add after existing schemas:

export const acceptInvitationSchema = z.object({
  token: z
    .string()
    .min(1, 'This invitation link appears to be incomplete. Please use the full link from your email.')
    .length(64, 'This invitation link is invalid. Please ask your team admin to resend it.')
    .regex(/^[0-9a-f]+$/, 'This invitation link is invalid. Please ask your team admin to resend it.'),
});

export const transferOwnershipSchema = z.object({
  newOwnerId: z.string().uuid('Something went wrong. Please try again.'),
});

export type AcceptInvitationInput = z.infer<typeof acceptInvitationSchema>;
export type TransferOwnershipInput = z.infer<typeof transferOwnershipSchema>;
```

Token validation uses `.length(64)` + lowercase hex regex because `randomBytes(32).toString('hex')` produces exactly 64 lowercase hex characters. The `i` flag is omitted since tokens are always lowercase. Error messages are user-facing (invitation links are clicked, not typed).

#### 2. Harden Controller
**File**: `apps/api/src/modules/team/team.controller.ts`
**Changes**: Add validation + explicit email null check for `acceptInvitation`; add validation for `transferOwnership`

**Important**: The `validate()` helper throws with a generic `message: 'Validation failed'` and puts per-field Zod messages in `details.fields`. The frontend invitation page reads `e.message` directly, so "Validation failed" would be displayed instead of our user-friendly messages. To fix this, we throw `AppException` directly for invitation token validation failures, bypassing `validate()`.

```typescript
// acceptInvitation (lines 83-100):
@Post('invitations/accept')
async acceptInvitation(
  @Req() req: AuthenticatedRequest,
  @Body() body: Record<string, unknown>,
) {
  const result = acceptInvitationSchema.safeParse(body);
  if (!result.success) {
    const fieldError = result.error.issues[0]?.message ?? 'Invalid invitation link';
    throw new AppException({
      code: 'VALIDATION_FAILED',
      message: fieldError,
      status: HttpStatus.BAD_REQUEST,
    });
  }
  const { token } = result.data;
  const db = getDb();
  const [user] = await db
    .select({ email: users.email })
    .from(users)
    .where(eq(users.id, req.user.userId))
    .limit(1);

  if (!user) {
    throw new AppException({
      code: 'NOT_FOUND',
      message: 'Unable to verify your account. Please sign out and sign in again, then retry.',
      status: HttpStatus.NOT_FOUND,
      recoverable: false,
    });
  }

  if (!user.email) {
    throw new AppException({
      code: 'VALIDATION_FAILED',
      message: 'Your account does not have an email address. Please add one in Settings before accepting invitations.',
      status: HttpStatus.BAD_REQUEST,
      recoverable: true,
    });
  }

  return this.teamService.acceptInvitation(
    token,
    req.user.userId,
    user.email,
  );
}

// transferOwnership (lines 132-143):
@Post('transfer-ownership')
@Roles('owner')
async transferOwnership(
  @Req() req: AuthenticatedRequest,
  @Body() body: Record<string, unknown>,
) {
  const { newOwnerId } = validate(transferOwnershipSchema, body);
  return this.teamService.transferOwnership(
    req.user.orgId,
    newOwnerId,
    req.user.userId,
  );
}
```

#### 3. Validate updateApprovalSettings Endpoint
**File**: `apps/api/src/modules/team/team.controller.ts` (lines 153-158)
**File**: `packages/shared/src/validation/team-schema.ts`
**Changes**: Add Zod schema for approval settings and validate in controller

```typescript
// In team-schema.ts, add:
const APPROVAL_ACTIONS = [
  'enable_production_rule',
  'delete_rule_with_history',
  'edit_active_policy',
] as const;

export const updateApprovalSettingsSchema = z.object({
  requireApprovalFor: z.array(z.enum(APPROVAL_ACTIONS)),
});

export type UpdateApprovalSettingsInput = z.infer<typeof updateApprovalSettingsSchema>;
```

Note: The frontend sends `{ requireApprovalFor: string[] }` where values are action keys. The service stores this as a JSONB blob. The schema ensures only known action keys are accepted.

```typescript
// In team.controller.ts, update:
@Post('approval-settings')
@Roles('owner', 'admin')
async updateApprovalSettings(
  @Req() req: AuthenticatedRequest,
  @Body() body: Record<string, unknown>,
) {
  const settings = validate(updateApprovalSettingsSchema, body);
  return this.teamService.updateApprovalSettings(req.user.orgId, settings);
}
```

#### 4. Update Imports
**File**: `apps/api/src/modules/team/team.controller.ts`
**Changes**: Add new schema imports and missing utilities. Note: `validate` is already imported at line 24.

```typescript
// Update existing @tinyops/shared import to include new schemas:
import {
  sendInvitationSchema,
  changeMemberRoleSchema,
  acceptInvitationSchema,          // NEW
  transferOwnershipSchema,         // NEW
  updateApprovalSettingsSchema,    // NEW
} from '@tinyops/shared';

// Add to existing @nestjs/common import:
// HttpStatus (not currently imported, add to the existing import destructure)

// Add new import:
import { AppException } from '../../common/app-exception';
```

### Tests (write alongside implementation -- TDD)

#### Unit Tests
**File**: `packages/shared/src/validation/team-schema.test.ts` (NEW or extend existing)

| Test | What to verify |
|------|----------------|
| `acceptInvitationSchema: accepts valid 64-char hex token` | 64-char lowercase hex string passes |
| `acceptInvitationSchema: rejects empty string` | Empty string fails with incomplete link message |
| `acceptInvitationSchema: rejects wrong-length hex` | 32-char hex fails with invalid link message |
| `acceptInvitationSchema: rejects non-hex characters` | `"xyz..."` fails with invalid link message |
| `acceptInvitationSchema: rejects missing token field` | `{}` fails validation |
| `transferOwnershipSchema: accepts valid UUID` | Standard UUID passes |
| `transferOwnershipSchema: rejects non-UUID string` | `"abc123"` fails |
| `transferOwnershipSchema: rejects empty string` | Empty string fails |

**File**: `apps/api/src/modules/team/team.controller.test.ts` (NEW)

| Test | What to verify |
|------|----------------|
| `acceptInvitation: throws VALIDATION_FAILED with user-friendly message for invalid token` | Body `{ token: '' }` returns 400 with message containing "invitation link" (not "Validation failed") |
| `acceptInvitation: throws NOT_FOUND when user row is null` | DB returns no user, returns 404 |
| `acceptInvitation: throws VALIDATION_FAILED when user has no email` | DB returns user with null email, returns 400 with recovery guidance |
| `acceptInvitation: calls service with validated token and user email` | Happy path passes correct args |
| `transferOwnership: throws VALIDATION_FAILED for invalid UUID` | Body `{ newOwnerId: 'bad' }` returns 400 |
| `transferOwnership: calls service with validated newOwnerId` | Happy path passes correct args |

### Success Criteria

#### Automated Verification
- [ ] Schema tests pass (8 tests)
- [ ] Controller tests pass (6 tests)
- [ ] `pnpm --filter @tinyops/shared exec tsc --noEmit` passes
- [ ] `pnpm --filter @tinyops/api exec tsc --noEmit` passes
- [ ] Full test suite passes

#### Manual Verification
- [ ] `POST /api/team/invitations/accept` with `{}` returns 400 with user-friendly message about incomplete link
- [ ] `POST /api/team/invitations/accept` with `{ token: "xyz!" }` returns 400 with "invalid link" message
- [ ] `POST /api/team/invitations/accept` with 32-char hex (wrong length) returns 400
- [ ] `POST /api/team/invitations/accept` with valid 64-char hex token still works end-to-end
- [ ] `POST /api/team/transfer-ownership` with `{ newOwnerId: "bad" }` returns 400
- [ ] `POST /api/team/approval-settings` with invalid body returns 400

---

## Phase 4: Fix Systemic Silent Error Swallowing (Backend)

### Overview
Replace `.catch(() => {})` and `.catch((e) => { /* comment */ })` patterns with proper logging. For fire-and-forget operations, add `logger.warn` so failures are visible in logs. For operations where callers should know about failures, propagate or return error status. Also add a clarifying code comment in `notifications.service.ts` about the no-suppression-key path.

#### 0. Clarifying Comment in NotificationsService
**File**: `apps/api/src/modules/notifications/notifications.service.ts`
**Line**: 59
**Change**: Add comment clarifying that notifications without suppression keys are unaffected by Redis state

```typescript
if (suppressionKey) {
  // Only notifications with explicit suppression keys are subject to dedup.
  // Notifications without a key always fire regardless of Redis availability.
  const suppressed = await this.suppression.isSuppressed(
```

### Implementation

#### 1. Worker Cleanup Queue Registration
**File**: `apps/api/src/worker-main.ts`
**Line**: 384
**Change**: Add error logging

```typescript
// Before:
cleanupQueue.add('stale-check', {}, { repeat: { every: 5 * 60 * 1000 } })
  .catch(() => {});

// After:
cleanupQueue.add('stale-check', {}, { repeat: { every: 5 * 60 * 1000 } })
  .catch((error) => logger.error({ error: String(error) }, 'Failed to register stale-check cleanup job'));
```

#### 2. Policy Webhook Pending Status
**File**: `apps/api/src/modules/policies/policy-webhook.controller.ts`
**Line**: 99
**Change**: Add error logging

```typescript
// Before:
this.postPendingStatuses(orgId, repo, sha).catch(() => {});

// After:
this.postPendingStatuses(orgId, repo, sha)
  .catch((error) => logger.warn({ error: String(error), orgId, repo, sha }, 'Failed to post pending statuses'));
```

#### 3. Billing Queue/Connection Cleanup
**File**: `apps/api/src/modules/billing/billing.service.ts`
**Lines**: 322-323
**Change**: Add error logging

```typescript
// Before:
await queue?.close().catch(() => {});
await connection?.quit().catch(() => {});

// After:
await queue?.close().catch((error) => logger.warn({ error: String(error) }, 'Failed to close billing email queue'));
await connection?.quit().catch((error) => logger.warn({ error: String(error) }, 'Failed to close billing Redis connection'));
```

#### 4. Team Join Notification
**File**: `apps/api/src/modules/team/team.service.ts`
**Line**: 319
**Change**: Add error logging

```typescript
// Before:
}).catch(() => {});

// After:
}).catch((error) => logger.warn({ error: String(error), orgId: invitation.orgId }, 'Failed to send team join notification'));
```

#### 5. Avatar Cleanup (2 locations)
**File**: `apps/api/src/modules/organizations/organizations.controller.ts`
**Lines**: 145, 167
**Change**: Add error logging

```typescript
// Line 145 - Before:
await this.storage.deleteObject(oldKey).catch(() => {});
// After:
await this.storage.deleteObject(oldKey)
  .catch((error) => logger.warn({ error: String(error), key: oldKey }, 'Failed to delete old avatar'));

// Line 167 - Before:
await this.storage.deleteObject(key).catch(() => {});
// After:
await this.storage.deleteObject(key)
  .catch((error) => logger.warn({ error: String(error), key }, 'Failed to delete avatar from storage'));
```

#### 6. Approvals Service Notification Catches (3 locations)
**File**: `apps/api/src/modules/approvals/approvals.service.ts`
**Lines**: 91, 184, 256
**Change**: Log the captured error instead of discarding it

```typescript
// Before (all 3 locations):
.catch((e) => { /* notification best-effort */ })

// After (all 3 locations):
.catch((error) => logger.warn({ error: String(error) }, 'Failed to send approval notification'))
```

#### 7. Integrations Service Notification Catch
**File**: `apps/api/src/modules/integrations/integrations.service.ts`
**Line**: 107
**Change**: Log the captured error

```typescript
// Before:
.catch((e) => { /* notification best-effort */ })

// After:
.catch((error) => logger.warn({ error: String(error) }, 'Failed to send integration notification'))
```

#### 8. Billing Email Scheduling (bare catch)
**File**: `apps/api/src/modules/billing/billing.service.ts`
**Line**: 319
**Change**: Log the scheduling failure

```typescript
// Before:
} catch {
  // Email scheduling failure should not block webhook processing
}

// After:
} catch (error) {
  logger.warn({ error: String(error) }, 'Failed to schedule billing reminder emails');
}
```

#### 9. EmailQueueService -- Return Success/Failure
**File**: `apps/api/src/modules/notifications/email-queue.service.ts`
**Changes**: Change return type to indicate success/failure so callers can make decisions

```typescript
async queueEmail(params: EmailJobData): Promise<boolean> {
  try {
    await this.emailQueue.add('send', params, {
      attempts: 3,
      backoff: { type: 'exponential', delay: 2000 },
      removeOnComplete: { count: 500 },
      removeOnFail: { count: 1000 },
    });
    return true;
  } catch (error) {
    logger.warn(
      { error: String(error), templateId: params.templateId, notificationId: params.notificationId },
      'Failed to queue email — in-app notification still delivered',
    );
    return false;
  }
}
```

This is a non-breaking change: current callers ignore the return value (`await this.emailQueue.queueEmail(...)` with no assignment). Future callers can check the return value if needed.

### Tests (write alongside implementation -- TDD)

#### Unit Tests
**File**: `apps/api/src/modules/notifications/email-queue.service.test.ts` (NEW)

| Test | What to verify |
|------|----------------|
| `queueEmail: returns true on successful queue add` | Queue.add resolves, returns `true` |
| `queueEmail: returns false and logs warning on queue failure` | Queue.add rejects, returns `false`, logger.warn called |
| `queueEmail: passes correct job options (attempts, backoff, cleanup)` | Job options match expected config |

**File**: `apps/api/src/modules/notifications/suppression.service.test.ts` (verify no regressions)

All Phase 4 changes are logging-only (except email-queue return type), so they're verified by:
1. The email-queue unit tests above
2. Confirming existing tests still pass (no behavioral changes)
3. Log output verification in integration testing

### Success Criteria

#### Automated Verification
- [ ] `email-queue.service.test.ts` -- 3 tests pass
- [ ] All existing tests pass (no regressions)
- [ ] Type checking passes across all packages
- [ ] `pnpm --filter @tinyops/api test` passes

#### Manual Verification
- [ ] Trigger a notification with Redis down -- logs show "in-memory fallback" messages (not silent)
- [ ] Stop BullMQ Redis briefly -- email queue failure logged with template ID and recipient
- [ ] Avatar upload replacing old avatar -- if S3 delete fails, warning appears in logs

---

## Testing Strategy

Tests are integrated into each phase above (TDD approach). Summary of all new test files:

| File | Phase | Test Count | Type |
|------|-------|------------|------|
| `suppression.service.test.ts` | 1 + 2 | 17 | Unit |
| `team-schema.test.ts` | 3 | 8 | Unit |
| `team.controller.test.ts` | 3 | 6 | Unit |
| `email-queue.service.test.ts` | 4 | 3 | Unit |
| **Total** | | **34** | |

Run all tests: `pnpm --filter @tinyops/api test`
Run shared tests: `pnpm --filter @tinyops/shared test`

## Performance Considerations

- **In-memory fallback Map**: Hard-capped at 10,000 entries with eviction every 60s. During a sustained Redis outage, memory tops out at ~1MB worst case. When the cap is hit, all subsequent notifications are suppressed until eviction clears stale entries. This is a known trade-off: memory safety over notification delivery during extreme conditions.
- **Zod validation**: Adds ~0.1ms per request. Negligible.
- **Logging additions**: Structured JSON logging via Pino. No performance impact on happy path; only fires on error paths.

## Migration Notes

- No database migrations required
- No environment variable changes
- `EmailQueueService.queueEmail()` return type changes from `Promise<void>` to `Promise<boolean>` -- non-breaking since no callers currently use the return value
- All changes are backwards-compatible

## References

- Issue #186: https://github.com/Okekejr/tinyops/issues/186
- Issue #189: https://github.com/Okekejr/tinyops/issues/189
- Suppression service: `apps/api/src/modules/notifications/suppression.service.ts`
- Email queue service: `apps/api/src/modules/notifications/email-queue.service.ts`
- Team controller: `apps/api/src/modules/team/team.controller.ts`
- Team service: `apps/api/src/modules/team/team.service.ts`
- Team schemas: `packages/shared/src/validation/team-schema.ts`
- Validate helper: `apps/api/src/common/validate.ts`
- Circuit breaker reference: `apps/api/src/modules/policies/enforcement.service.ts:485-518`
