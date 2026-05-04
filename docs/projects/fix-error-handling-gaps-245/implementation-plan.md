## AI Context Summary

- **Purpose**: Fix three critical error handling gaps where infrastructure failures (DB, Redis, slow APIs) crash request handlers instead of degrading gracefully
- **Use When**: Implementing fixes for issue #245 — unhandled errors in auth guard, deploy-safety Redis, and AbortController dead code
- **Key Components**: RoleFreshnessGuard, DeploySafetyService, IntegrationsService, AppException, ErrorCode
- **Critical Dependencies**: `@tinyops/shared` ErrorCode enum, pino logger, AppException framework, Vitest test suite
- **Common Patterns**: try/catch with AppException throw, log.warn for degraded paths, Promise.race for timeout enforcement
- **Related Files**: `apps/api/src/modules/auth/guards/role-freshness.guard.ts`, `apps/api/src/modules/deploy-safety/deploy-safety.service.ts`, `apps/api/src/modules/integrations/integrations.service.ts`, `packages/shared/src/constants/error-codes.ts`

# Fix Error Handling Gaps (Issue #245) Implementation Plan

## Skills To Be Used

- **manage-tests**: Use in all three phases to update existing test files with new error-handling coverage

## Overview

Three infrastructure-failure code paths crash request handlers instead of degrading gracefully:

1. **RoleFreshnessGuard** — DB query with no try/catch crashes ALL authenticated write requests on DB outage
2. **DeploySafetyService** — Redis `set()` with no try/catch crashes the rollback endpoint on Redis outage
3. **IntegrationsService** — AbortController created but signal never passed; `validateCredentials()` can hang indefinitely

All three have existing tests that **document** the bugs explicitly. The fix converts each "documents bug" test into a "verifies graceful degradation" test.

## Current State Analysis

### Key Discoveries:

- **role-freshness.guard.ts:26-31**: Bare `await db.select()` with no try/catch. DB error → unhandled 500 on every non-GET authenticated request. Existing test at line 212 explicitly documents this: `'propagates unhandled error when DB query throws (documents bug: no try/catch)'`
- **deploy-safety.service.ts:119-125**: `await this.redis.set()` with no try/catch. Redis error → rollback endpoint crashes. Existing test at line 240 documents: `'propagates unhandled error when redis.set throws (documents bug: no try/catch around Redis call)'`
- **integrations.service.ts:230-237**: `AbortController` created at line 230, timer set at line 231, but `controller.signal` is never passed to `provider.validateCredentials(creds)` at line 233. The `BaseProvider.validateCredentials()` interface (`base.provider.ts:24`) accepts only `credentials` — no signal parameter. Existing test at line 436 documents: `'documents bug: AbortController signal never passed to validateCredentials — timeout has no effect'`
- **ErrorCode enum** (`packages/shared/src/constants/error-codes.ts`): Already has `SERVICE_UNAVAILABLE` — the right code for infrastructure degradation errors
- **Logger pattern**: Services use `const log = rootLogger.child({ service: 'ServiceName' })` with `log.warn({ err, orgId }, 'message')` for degraded paths

### Existing Error Handling Patterns:

- **JWT Guard** (`jwt.guard.ts`): try/catch mapping specific errors to AppException — direct precedent for guard error handling
- **handleRuleCompleted** (`deploy-safety.service.ts:77`): try/catch around queue.add with `log.warn` on failure — exact pattern to follow for Redis fix
- **Slack notification** (`deploy-safety.service.ts:148`): try/catch with `log.warn` for non-critical side effects — confirms the "skip and log" convention

## What We're NOT Doing

- Not changing the `BaseProvider.validateCredentials()` interface (would require changes to all 5 providers)
- Not adding server-side retry logic — the frontend's `useApiCall` hook already provides user-initiated retry via the toast "Retry" button, which is sufficient for transient failures. Automatic server-side retry with backoff would be a separate enhancement (not needed for this bug fix scope)
- Not adding circuit breakers or health monitoring for DB/Redis
- Not refactoring the in-memory caches or TTL logic
- Not adding new ErrorCode values — `SERVICE_UNAVAILABLE` already exists and fits all three cases
- Not adding `Retry-After` headers — the existing frontend retry mechanism doesn't consume this header, and the `recoveryHint` provides equivalent human-readable guidance
- Not distinguishing "provider slow" vs "credentials invalid" in the health check response — both result in `healthy: false` today. The existing healthy→unhealthy notification system already tells users to reconnect. Distinguishing timeout from auth failure would require changing the `checkHealth` return type, which is a separate enhancement
- Not adding a frontend degraded-state indicator for Phase 2 rate-limit bypass — rate limiting is a UX guardrail (not security), and the bypass is transparent. Rapid double-rollbacks are prevented by Vercel's own deployment queue, not just our rate limit

## Frontend Error Handling Verification

The frontend already has a complete error pipeline that will correctly render all three fixes with no frontend changes needed:

1. **`ApiError` class** (`apps/web/src/lib/api-client.ts:13-27`): Extracts `code`, `recoverable`, `recoveryHint`, and `recoveryUrl` from every API error response.
2. **`format-error.ts:5-54`**: Has an explicit `SERVICE_UNAVAILABLE` handler: `{ message: 'Service temporarily unavailable. Try again.' }`.
3. **`enrichWithRecovery()`** (`format-error.ts:119-125`): Populates the toast description from `recoveryHint` when available.
4. **`error-toast.ts:20-83`**: Renders Sonner toasts with context-aware action buttons. `recoverable: true` errors get a "Retry" button via `useApiCall` hook.
5. **`isRecoverable()`** (`error-actions.ts:16-21`): Checks the `recoverable` flag — our Phase 1 error sets `recoverable: true`, so the frontend will show a retry affordance.

**What the user sees after these fixes:**
- **Phase 1 (DB down, write request)**: Toast: "Service temporarily unavailable. Try again." with description "This is a transient infrastructure issue..." and a Retry button.
- **Phase 2 (Redis down, rollback)**: No error visible — rollback proceeds normally (best outcome).
- **Phase 3 (slow provider, health check)**: Integration shows as unhealthy (red indicator). Existing healthy→unhealthy notification fires.

## Implementation Approach

Three surgical fixes, each following established patterns already present in the same files. Each fix wraps an unprotected call in try/catch, logs the failure, and takes the safest fallback action. Existing "documents bug" tests are updated to verify the new behavior.

---

## Phase 1: RoleFreshnessGuard — DB Query Error Handling

### Overview
Wrap the DB query in try/catch. On DB error, deny access with a `SERVICE_UNAVAILABLE` AppException. This is the safest default: allowing writes with stale role data would be a security hole.

### Implementation:

#### 1. Add try/catch to guard
**File**: `apps/api/src/modules/auth/guards/role-freshness.guard.ts`
**Changes**: Wrap lines 26-31 (DB query) in try/catch. On error, throw `AppException` with `SERVICE_UNAVAILABLE` and `recoverable: true` (transient infra issue). Add logger import.

The guard currently reads:

```typescript
const db = getDb();
const [member] = await db
  .select({ role: orgMembers.role })
  .from(orgMembers)
  .where(and(eq(orgMembers.orgId, user.orgId), eq(orgMembers.userId, user.userId)))
  .limit(1);
```

Change to:

```typescript
let member: { role: string } | undefined;
try {
  const db = getDb();
  [member] = await db
    .select({ role: orgMembers.role })
    .from(orgMembers)
    .where(and(eq(orgMembers.orgId, user.orgId), eq(orgMembers.userId, user.userId)))
    .limit(1);
} catch (err) {
  log.warn({ err, userId: user.userId, orgId: user.orgId }, 'Role freshness DB query failed — denying access');
  throw new AppException({
    code: 'SERVICE_UNAVAILABLE',
    message: 'Our systems are temporarily unable to verify your permissions. Please try again in a moment.',
    status: HttpStatus.SERVICE_UNAVAILABLE,
    recoverable: true,
    recoveryHint: 'This is a transient infrastructure issue, not a problem with your account. Read-only operations still work. Please retry shortly.',
  });
}
```

Also add at the top of the file:

```typescript
import { logger as rootLogger } from '../../../common/logger';

const log = rootLogger.child({ service: 'RoleFreshnessGuard' });
```

### Tests (write alongside implementation -- TDD):

Update the existing test file: `apps/api/src/modules/auth/guards/role-freshness.guard.test.ts`

#### Test Setup — Add Logger Mock:

The guard now imports the logger, so the test file needs a mock. Add this alongside the existing `vi.mock` calls (after `vi.mock('drizzle-orm', ...)` at line 37):

```typescript
vi.mock('../../../common/logger', () => ({
  logger: { child: () => ({ warn: vi.fn() }) },
}));
```

#### Unit Tests:

**Replace the existing "failure modes" describe block** (lines 209-219) which currently documents the bug:

```typescript
describe('failure modes', () => {
  const user = { userId: 'u1', orgId: 'o1', orgRole: 'member' };

  it('propagates unhandled error when DB query throws (documents bug: no try/catch)', async () => {
    ...
  });
});
```

With new tests that verify graceful degradation:

```typescript
describe('failure modes', () => {
  const user = { userId: 'u1', orgId: 'o1', orgRole: 'member' };

  it('throws SERVICE_UNAVAILABLE on write request when DB query fails', async () => {
    // Write requests (POST/PUT/DELETE) always query DB, so this is the primary production path
    setQueryResults([new Error('ECONNREFUSED') as never]);
    const guard = new RoleFreshnessGuard();
    await expect(guard.canActivate(createMockContext('POST', { ...user }))).rejects.toThrow(
      'temporarily unable to verify your permissions',
    );
  });

  it('throws SERVICE_UNAVAILABLE on read request with cold cache when DB is down', async () => {
    // GET with no cache entry also hits the DB query path
    setQueryResults([new Error('ECONNREFUSED') as never]);
    const guard = new RoleFreshnessGuard();
    await expect(guard.canActivate(createMockContext('GET', { ...user }))).rejects.toThrow(
      'temporarily unable to verify your permissions',
    );
  });

  it('throws with SERVICE_UNAVAILABLE error code (not raw DB error) on connection timeout', async () => {
    setQueryResults([new Error('Connection terminated unexpectedly') as never]);
    const guard = new RoleFreshnessGuard();
    try {
      await guard.canActivate(createMockContext('POST', { ...user }));
      expect.unreachable('should have thrown');
    } catch (e: unknown) {
      expect((e as { code?: string }).code).toBe('SERVICE_UNAVAILABLE');
    }
  });

  it('includes recoveryHint in the error response', async () => {
    setQueryResults([new Error('ECONNREFUSED') as never]);
    const guard = new RoleFreshnessGuard();
    try {
      await guard.canActivate(createMockContext('POST', { ...user }));
      expect.unreachable('should have thrown');
    } catch (e: unknown) {
      expect((e as { recoveryHint?: string }).recoveryHint).toContain('transient infrastructure issue');
    }
  });

  it('allows cached read requests even when DB is down', async () => {
    // Note: membershipCache is module-level (not instance-level), shared across guard instances.
    // This test works because both calls happen within the same `it` block using the same module import.
    setQueryResults([[{ role: 'admin' }]]);
    const guard = new RoleFreshnessGuard();
    await guard.canActivate(createMockContext('GET', { ...user }));

    // DB goes down — but cache is still valid for reads within TTL
    setQueryResults([new Error('ECONNREFUSED') as never]);
    const userCopy = { ...user };
    const result = await guard.canActivate(createMockContext('GET', userCopy));
    expect(result).toBe(true);
    expect(userCopy.orgRole).toBe('admin');
  });

  it('throws SERVICE_UNAVAILABLE on write request even when read cache exists', async () => {
    // Write requests always bypass cache — DB failure still blocks writes
    setQueryResults([[{ role: 'admin' }]]);
    const guard = new RoleFreshnessGuard();
    await guard.canActivate(createMockContext('GET', { ...user })); // populate cache

    setQueryResults([new Error('ECONNREFUSED') as never]);
    await expect(guard.canActivate(createMockContext('POST', { ...user }))).rejects.toThrow(
      'temporarily unable to verify your permissions',
    );
  });
});
```

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/api test -- --run role-freshness.guard.test` passes
- [ ] All existing tests in the file still pass (cache behavior, read/write request handling)
- [ ] New "failure modes" tests verify SERVICE_UNAVAILABLE instead of raw error propagation
- [ ] TypeScript compiles: `pnpm --filter @tinyops/api exec tsc --noEmit`

#### Manual Verification:
- [ ] Guard still allows normal requests when DB is healthy
- [ ] Cached read requests work even if DB is temporarily down

---

## Phase 2: DeploySafetyService — Redis Rate-Limit Error Handling

### Overview
Wrap the Redis `set()` call in try/catch. On Redis error, skip rate limiting and proceed with the rollback. The rollback is the critical action — rate limiting is a guardrail, not a security boundary.

### Implementation:

#### 1. Add try/catch around Redis call
**File**: `apps/api/src/modules/deploy-safety/deploy-safety.service.ts`
**Changes**: Wrap lines 119-125 in try/catch. On Redis error, log warning and proceed (skip rate limiting).

The service currently reads:

```typescript
if (this.redis) {
  const rateKey = `${ROLLBACK_RATE_KEY_PREFIX}${orgId}`;
  const acquired = await this.redis.set(rateKey, '1', 'EX', ROLLBACK_COOLDOWN_SECONDS, 'NX');
  if (!acquired) {
    return { success: false, error: 'A rollback was triggered recently. Please wait 5 minutes between rollback attempts.' };
  }
}
```

Change to:

```typescript
if (this.redis) {
  try {
    const rateKey = `${ROLLBACK_RATE_KEY_PREFIX}${orgId}`;
    const acquired = await this.redis.set(rateKey, '1', 'EX', ROLLBACK_COOLDOWN_SECONDS, 'NX');
    if (!acquired) {
      return { success: false, error: 'A rollback was triggered recently. Please wait 5 minutes between rollback attempts.' };
    }
  } catch (err) {
    log.warn({ err, orgId }, 'Redis rate-limit check failed — proceeding without rate limit');
  }
}
```

No new imports needed — `log` is already defined at line 14.

### Tests (write alongside implementation -- TDD):

Update the existing test file: `apps/api/src/modules/deploy-safety/deploy-safety.service.test.ts`

#### Unit Tests:

**Replace the existing bug-documenting test** (lines 240-245):

```typescript
it('propagates unhandled error when redis.set throws (documents bug: no try/catch around Redis call)', async () => {
  mockRedis!.set.mockRejectedValue(new Error('Redis connection timeout'));
  const svc = createService();
  await expect(svc.triggerRollback('org-1', 'my-app', 'user-1')).rejects.toThrow('Redis connection timeout');
});
```

With new tests that verify graceful degradation:

```typescript
it('skips rate limiting and proceeds with rollback when redis.set throws', async () => {
  mockRedis!.set.mockRejectedValue(new Error('Redis connection timeout'));
  const svc = createService();
  const result = await svc.triggerRollback('org-1', 'my-app', 'user-1');
  // Verify the code entered the try block (redis.set was called) before failing
  expect(mockRedis!.set).toHaveBeenCalledOnce();
  // Verify rollback proceeded despite Redis failure
  expect(result.success).toBe(true);
  expect(mockExecuteAction).toHaveBeenCalledWith('org-1', 'vercel', 'rollback', { project: 'my-app' });
});

it('still writes audit log when rate limiting is bypassed due to Redis failure', async () => {
  mockRedis!.set.mockRejectedValue(new Error('Redis connection timeout'));
  const svc = createService();
  await svc.triggerRollback('org-1', 'my-app', 'user-1');
  expect(mockAuditWrite).toHaveBeenCalledWith(expect.objectContaining({
    orgId: 'org-1',
    action: 'rollback',
    resourceId: 'my-app',
  }));
});

it('still sends Slack notification when rate limiting is bypassed due to Redis failure', async () => {
  mockRedis!.set.mockRejectedValue(new Error('Redis connection timeout'));
  mockGetConfig.mockResolvedValue({ slackChannel: '#ops' });
  const svc = createService();
  await svc.triggerRollback('org-1', 'my-app', 'user-1');
  // Slack notification is the second call to executeAction (first is vercel rollback)
  expect(mockExecuteAction).toHaveBeenCalledTimes(2);
  const slackCall = mockExecuteAction.mock.calls[1];
  expect(slackCall[1]).toBe('slack');
  expect(slackCall[2]).toBe('send_message');
});
```

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/api test -- --run deploy-safety.service.test` passes
- [ ] All existing tests still pass (rate limiting works when Redis is healthy, Slack notification handling, etc.)
- [ ] New test verifies rollback proceeds when Redis throws
- [ ] TypeScript compiles: `pnpm --filter @tinyops/api exec tsc --noEmit`

#### Manual Verification:
- [ ] Rollback endpoint works normally when Redis is healthy
- [ ] Rate limiting still applies when Redis is healthy (existing behavior preserved)

---

## Phase 3: IntegrationsService — AbortController Timeout Enforcement

### Overview
The current code creates an `AbortController` with a 3s timeout but never passes the signal to `validateCredentials()`. The `BaseProvider.validateCredentials()` interface doesn't accept a signal parameter, and changing it would require modifying all 5 providers. Instead, use `Promise.race` to enforce the timeout externally.

### Implementation:

#### 1. Replace dead AbortController with Promise.race
**File**: `apps/api/src/modules/integrations/integrations.service.ts`
**Changes**: Replace lines 228-237 in the `checkHealth` method.

The service currently reads:

```typescript
const creds = await this.getCredentials(orgId, providerName);
const provider = this.getProvider(providerName);
const controller = new AbortController();
const timer = setTimeout(() => controller.abort(), 3000);
try {
  const { valid } = await provider.validateCredentials(creds);
  healthy = valid;
} finally {
  clearTimeout(timer);
}
```

Change to:

```typescript
const creds = await this.getCredentials(orgId, providerName);
const provider = this.getProvider(providerName);
// timer is assigned synchronously inside the Promise executor before the await,
// so the non-null assertion in finally is safe.
let timer: ReturnType<typeof setTimeout>;
const timeout = new Promise<never>((_, reject) => {
  timer = setTimeout(() => reject(new Error('Health check timed out')), 3000);
});
// Suppress rejection if timeout wins: result is discarded since race already settled.
const validation = provider.validateCredentials(creds).catch(
  () => ({ valid: false, enriched: {} }) as Awaited<ReturnType<typeof provider.validateCredentials>>,
);
try {
  const { valid } = await Promise.race([validation, timeout]);
  healthy = valid;
} finally {
  clearTimeout(timer!);
}
```

Key design decisions:
- **`finally` with `clearTimeout`**: Ensures the timeout timer is always cleared, whether `validateCredentials` wins the race (happy path) or the timeout fires first (slow provider). Without this, the dangling `setTimeout` would fire after the race is won and create an unhandled promise rejection.
- **`.catch()` on `validation`**: If the timeout wins the race, the `validateCredentials` promise continues running in the background. If it later rejects (e.g., network error after 5s), that rejection would be unhandled. The `.catch()` converts it to `{ valid: false }`, which is harmless — the race is already settled. The `as Awaited<ReturnType<...>>` cast ensures TypeScript treats the catch return type as compatible with `ValidateCredentialsResult`, since we only destructure `{ valid }` from the race winner.
- **`let timer` with `!` assertion**: The `setTimeout` executes synchronously inside the Promise executor before the `await`, so `timer` is always assigned before `finally` runs.

The outer `try { ... } catch { healthy = false; }` block at lines 227/238-240 still catches any error (including the timeout rejection) and sets `healthy = false`.

### Tests (write alongside implementation -- TDD):

Update the existing test file: `apps/api/src/modules/integrations/integrations.service.test.ts`

#### Unit Tests:

**Replace the existing bug-documenting test** (lines 436-449):

```typescript
it('documents bug: AbortController signal never passed to validateCredentials — timeout has no effect', async () => {
  ...
  const callArgs = mockValidateCredentials.mock.calls[0];
  expect(callArgs).toHaveLength(1); // only creds, no signal
  expect(result.healthy).toBe(true);
});
```

With new tests verifying timeout enforcement:

```typescript
it('returns healthy:false when validateCredentials exceeds 3s timeout', async () => {
  setQueryResults([[{ id: 'int-1', credentials: 'encrypted' }]]);
  mockValidateCredentials.mockImplementation(
    () => new Promise((resolve) => setTimeout(() => resolve({ valid: true, enriched: {} }), 5000)),
  );
  vi.useFakeTimers();
  try {
    const svc = createService();
    const promise = svc.checkHealth('org-1', 'github');
    // Use advanceTimersByTimeAsync to flush microtask queue after advancing timers,
    // ensuring the Promise.race rejection propagates before we await the result.
    await vi.advanceTimersByTimeAsync(3001);
    const result = await promise;
    expect(result.healthy).toBe(false);
  } finally {
    vi.useRealTimers();
  }
});

it('returns healthy:true when validateCredentials completes within 3s', async () => {
  setQueryResults([[{ id: 'int-1', credentials: 'encrypted' }]]);
  mockValidateCredentials.mockResolvedValue({ valid: true, enriched: { token: 'ghp_test' } });
  const svc = createService();
  const result = await svc.checkHealth('org-1', 'github');
  expect(result.healthy).toBe(true);
});

it('returns healthy:false when validateCredentials rejects after timeout wins race', async () => {
  // Verifies the .catch() suppression on the validation promise —
  // if validateCredentials eventually rejects, no unhandled rejection occurs.
  setQueryResults([[{ id: 'int-1', credentials: 'encrypted' }]]);
  mockValidateCredentials.mockImplementation(
    () => new Promise((_, reject) => setTimeout(() => reject(new Error('late failure')), 5000)),
  );
  vi.useFakeTimers();
  try {
    const svc = createService();
    const promise = svc.checkHealth('org-1', 'github');
    await vi.advanceTimersByTimeAsync(5001);
    const result = await promise;
    expect(result.healthy).toBe(false);
  } finally {
    vi.useRealTimers();
  }
});
```

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/api test -- --run integrations.service.test` passes
- [ ] All existing checkHealth tests still pass (caching, transitions, notifications)
- [ ] New timeout test verifies Promise.race enforcement
- [ ] TypeScript compiles: `pnpm --filter @tinyops/api exec tsc --noEmit`

#### Manual Verification:
- [ ] Health checks return results within a bounded time (no hanging)
- [ ] Health check status transitions still trigger correct notifications

---

## Testing Strategy

Tests are **integrated into each phase above** — no separate testing phase. The approach:

1. **Update existing bug-documenting tests** — each file already has a test that explicitly documents the bug. Replace with tests that verify the fix.
2. **Add edge case coverage** — e.g., Phase 1 adds a test proving cached reads still work when DB is down.
3. **Run existing test suites** to verify no regressions — all three test files have comprehensive coverage (259, 340, 605 lines respectively).

### Test Commands:
```bash
# Run all three test files
pnpm --filter @tinyops/api test -- --run role-freshness.guard.test
pnpm --filter @tinyops/api test -- --run deploy-safety.service.test
pnpm --filter @tinyops/api test -- --run integrations.service.test

# Full API test suite (regression check)
pnpm --filter @tinyops/api test

# Type check
pnpm --filter @tinyops/api exec tsc --noEmit
```

## Performance Considerations

- **Phase 1**: No performance impact. The try/catch is on an already-async DB call. The logger call on the error path is negligible.
- **Phase 2**: No performance impact. The try/catch is on an already-async Redis call.
- **Phase 3**: Slight improvement. The `Promise.race` ensures health checks complete in at most 3s instead of potentially hanging indefinitely. The `finally` block calls `clearTimeout(timer!)` to prevent the timeout timer from firing after the race is won, which would otherwise create an unhandled promise rejection.

## Migration Notes

No migrations needed. These are pure code fixes with no schema, config, or data changes.

## References

- Original issue: [GitHub Issue #245](https://github.com/Okekejr/tinyops/issues/245)
- Business review: Scored 5/5 Business, 5/5 Tech, 4/5 UX — classified as P0 reliability fix
- Error code enum: `packages/shared/src/constants/error-codes.ts`
- AppException class: `apps/api/src/common/app-exception.ts`
- Logger setup: `apps/api/src/common/logger.ts` (pino with child loggers)
- Similar error handling: `apps/api/src/modules/auth/guards/jwt.guard.ts` (guard try/catch pattern)
- Similar error handling: `apps/api/src/modules/deploy-safety/deploy-safety.service.ts:77` (log.warn on failure pattern)
