## AI Context Summary

- **Purpose**: Add comprehensive test coverage to 5 security-critical services and wire them into existing health/operations UX infrastructure
- **Use When**: Implementing tests for issue #564; adding health surface for security services
- **Key Components**: RevocationStoreService, SecurityAlertService, AnalyticsThrottleGuard, BillingReconciliationCron, McpController, OperationsHealthPanel, Health Page
- **Critical Dependencies**: Vitest, ioredis (nullable), @tinyops/db (Drizzle), BoundedMap, FailedOperationsService, NotificationsService, BillingService, EventEmitter2, McpService
- **Common Patterns**: vi.mock for modules, vi.fn() for service mocks, chainable DB proxy, factory functions for test data, AppException assertions, fake timers for TTL logic
- **Related Files**: `apps/api/src/modules/auth/revocation-store.service.ts`, `apps/api/src/modules/auth/security-alert.service.ts`, `apps/api/src/modules/billing/guards/analytics-throttle.guard.ts`, `apps/api/src/modules/billing/billing-reconciliation.cron.ts`, `apps/api/src/modules/mcp/mcp.controller.ts`

# Security-Critical Test Coverage + Health Surfacing — Implementation Plan

Issue: [#564](https://github.com/Okekejr/tinyops/issues/564)
Branch: `feature/issue-564`

## Skills To Be Used

- **manage-tests**: Use across Phases 1–5 for writing tests following project standards

## Overview

Five security-critical services have zero test coverage despite implementing sensitive logic: session revocation (fail-closed), security alerting (threshold + cooldown), rate limiting (Redis + fallback), billing reconciliation (deadline-guarded), and MCP scope enforcement. This plan adds comprehensive unit tests (86 test cases total across 5 files) and wires the security services into the existing health/operations UX infrastructure with surgical additions (no new pages).

Three independent reviews (business, UX, consumer) rated this:
- **Severity**: 8/10
- **Urgency**: 9/10
- **ROI**: Extremely high — 2-3 days of work removing existential security risk

## Current State Analysis

### What exists:
- 90+ test files in `apps/api/src/modules/` using Vitest
- Established patterns: `createDbMock()` from `src/test/fixtures/db-mock.ts`, `createMockQueue()` from `src/test/fixtures/bullmq-mock.ts`
- Template tests: `webhook-rate-limiter.test.ts` (Redis + fallback pattern), `dunning-verification.cron.test.ts` (cron + deadline), `jwt.guard.test.ts` (guard + execution context)
- Test files live alongside source as `*.test.ts`
- Vitest config at `apps/api/vitest.config.ts`: covers `*.service.ts`, `*.controller.ts`, `*.guard.ts`, `*.processor.ts`

### Key Discoveries:
- `RevocationStoreService` uses `@Optional()` Redis injection and plain `Map` for caches (not BoundedMap) — FIFO eviction at 1000 entries (`revocation-store.service.ts:149-152`)
- `SecurityAlertService` uses `@Inject('REDIS')` (NOT `@Optional()`) — Redis resolves to `IORedis | null` via provider, service handles null internally (`security-alert.service.ts:46`). Uses `BoundedMap` for both counters and cooldown, `FailedOperationsService` is already injected and emitting to operations panel (`security-alert.service.ts:239-248`)
- `AnalyticsThrottleGuard` has the cleanest test surface — 76 lines, 3 paths (Redis OK, Redis error, no Redis) (`analytics-throttle.guard.ts:23-48`)
- `BillingReconciliationCron` uses `EventEmitter2` to broadcast completion — testable via spy (`billing-reconciliation.cron.ts:56-63`)
- `McpController` is thin delegation with one logic method `requireScope` — scope level map at line 105
- `FAILED_OP_CATEGORIES.SECURITY_ALERT` already exists in shared constants — security alerts already feed into operations health panel
- Health page already imports `ShieldCheck` icon (line 12) and shows reconciliation data in `CombinedHealth` interface (line 22)

### What's missing:
- Zero test files for all 5 services
- No "Session Protection" card in health page service grid
- No `RATE_LIMITING_FALLBACK` category in operations health constants
- No revocation confirmation feedback in session management UI
- No "billing verified" display in billing settings
- `RevocationStoreService` not injected into `SystemHealthService` (requires DI wiring via module import)

## What We're NOT Doing

- Integration tests against real Redis/DB (all mocked)
- E2E tests for full request/response cycles
- Public status page (future work)
- 90-day uptime bars (requires new DB table)
- Test coverage dashboard visible to users (anti-pattern per UX review)

## Implementation Approach

**Phase order follows the priority confirmed by all three reviews:**

1. Revocation Store tests (highest severity — on critical path of every authenticated request)
2. Security Alert Service tests (detection layer — if alerting breaks, breaches go unnoticed)
3. Analytics Throttle Guard tests (infrastructure protection during Redis outage)
4. Billing Reconciliation Cron tests (revenue hygiene)
5. MCP Controller tests (scope enforcement for programmatic API)
6. UX Quick Wins (wire health data into existing UI)

Each phase is self-contained and can be verified independently.

---

## Phase 1: Revocation Store Service Tests

### Overview
Test the most critical security primitive — fail-closed session revocation with multi-tier lookup. This is on the critical path of every authenticated request via the JWT guard.

### Implementation:

#### 1. Test File
**File**: `apps/api/src/modules/auth/revocation-store.service.test.ts`

**Mock Setup:**
```typescript
vi.mock('@tinyops/db', () => ({
  getDb: vi.fn(),
  users: { id: 'users.id', tokenInvalidatedAt: 'users.tokenInvalidatedAt' },
  sessions: { id: 'sessions.id', revokedAt: 'sessions.revokedAt' },
}));
vi.mock('drizzle-orm', () => ({ eq: vi.fn() }));
vi.mock('../../common/logger', () => ({
  logger: { child: () => ({ warn: vi.fn(), error: vi.fn(), info: vi.fn() }) },
}));
```

**DB Chain Mock** (use the established `createDbMock` pattern from `src/test/fixtures/db-mock.ts` or inline):
```typescript
import { getDb } from '@tinyops/db';
const mockDbChain = {
  select: vi.fn().mockReturnThis(),
  from: vi.fn().mockReturnThis(),
  where: vi.fn().mockReturnThis(),
  limit: vi.fn().mockResolvedValue([]), // default: empty result
};
(getDb as vi.Mock).mockReturnValue(mockDbChain);
```

Set per-test DB results via: `mockDbChain.limit.mockResolvedValueOnce([{ revokedAt: new Date() }])` for revoked session tests, or `mockDbChain.limit.mockRejectedValueOnce(new Error('DB down'))` for fail-closed tests.

**Important**: Redis `get` mock must return STRING values (not booleans). `JSON.stringify(true)` = `"true"`, `JSON.stringify(false)` = `"false"`. Mock: `mockRedis.get.mockResolvedValueOnce('"true"')` for a cached revocation. Returning a boolean `true` instead of a string would cause `JSON.parse` to throw, silently falling through to the next tier — a false-positive source.

**Service Instantiation:**
```typescript
const mockRedis = { get: vi.fn(), setex: vi.fn() };
const mockAuditWriter = { write: vi.fn().mockResolvedValue(undefined) };
const service = new RevocationStoreService(mockRedis as any, mockAuditWriter as any);
```

**Timer setup** (required for TTL and throttle tests):
```typescript
beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });
```

**Test Cases (28 total):**

**describe('isRevoked')**
- it('returns true when Redis has revocation cached')
- it('returns false when Redis has non-revoked session cached')
- it('falls through to memory cache when Redis returns null')
- it('falls through to DB when both Redis and memory miss')
- it('returns DB result (revoked) when session.revokedAt is not null')
- it('returns DB result (not revoked) when session.revokedAt is null')
- it('caches DB result in memory after successful lookup')
- it('returns true (fail-closed) on first DB failure, before reaching threshold')
- it('returns true (fail-closed) on every DB failure — fail-closed is unconditional')
- it('increments consecutiveFailures on each DB error')
- it('escalates to error-level logging and audit write when consecutiveFailures reaches threshold (3)')
- it('throttles audit event logging to once per 60s after threshold')
- it('resets consecutiveFailures to 0 on successful Redis read')
- it('resets consecutiveFailures to 0 on successful DB read')
- it('returns undefined from Redis when redis is null (skips Redis tier)')

**describe('getTokenInvalidatedAt')**
- it('returns Date from Redis when cached')
- it('returns Date from memory cache when Redis misses')
- it('fails closed with new Date() when all backends fail — all pre-existing tokens treated as invalidated (intentional lockout for safety)')

**describe('memory cache')**
- it('evicts oldest entry (FIFO) when cache reaches MAX_CACHE_SIZE (1000)')
- it('returns undefined for expired cache entries (TTL 60s)')

**describe('writeRevocationToCache')**
- it('writes to both memory and Redis')
- it('succeeds even if Redis write fails')

**describe('writeInvalidationToCache')**
- it('writes Date to both memory and Redis')
- it('succeeds even if Redis write fails')

**describe('getHealthStatus')**
- it('returns healthy when all checks are recent and no failures')
- it('returns degraded when DB check is stale (>60s)')
- it('returns degraded when Redis check is stale (>60s)')
- it('returns degraded when consecutiveFailures >= 3')

### Tests (TDD — write alongside implementation):

#### Unit Tests:
- `RevocationStoreService.isRevoked`: Multi-tier fallback chain (Redis → memory → DB → fail-closed)
- `RevocationStoreService.getTokenInvalidatedAt`: Same pattern with Date parsing
- `RevocationStoreService` private state: FIFO eviction, TTL expiry, consecutive failure counting
- `RevocationStoreService.getHealthStatus`: Degradation detection logic

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/api test -- --run apps/api/src/modules/auth/revocation-store.service.test.ts` passes
- [ ] All 28 test cases pass
- [ ] Fail-closed behavior explicitly tested on EVERY DB failure (not just at threshold)
- [ ] Audit escalation tested separately from fail-closed (threshold governs logging, not behavior)
- [ ] Counter reset behavior tested (a single success resets consecutiveFailures to 0)
- [ ] FIFO eviction tested at boundary (1000th entry)
- [ ] Both `writeRevocationToCache` and `writeInvalidationToCache` tested
- [ ] All 3 degradation conditions tested independently (DB stale, Redis stale, failure count)
- [ ] Type checking passes: `pnpm --filter @tinyops/api tsc --noEmit`

#### Manual Verification:
- [ ] Test names read like documentation of security invariants
- [ ] A developer reading the test file understands: fail-closed is UNCONDITIONAL on any failure; the threshold only escalates logging
- [ ] The `getTokenInvalidatedAt` fail-closed test documents WHY `new Date()` is returned (all tokens invalidated = safe default)

---

## Phase 2: Security Alert Service Tests

### Overview
Test the detection layer — threshold counting, cooldown enforcement, multi-recipient delivery, and failed delivery escalation. If this service breaks silently, org owners miss credential stuffing attacks.

### Implementation:

#### 1. Test File
**File**: `apps/api/src/modules/auth/security-alert.service.test.ts`

**Mock Setup:**
```typescript
vi.mock('@tinyops/db', () => ({
  getDb: vi.fn(),
  organizations: { id: 'organizations.id', name: 'organizations.name', securityAlertConfig: 'organizations.securityAlertConfig' },
  orgMembers: { userId: 'orgMembers.userId', orgId: 'orgMembers.orgId', role: 'orgMembers.role' },
  users: { id: 'users.id', email: 'users.email' },
}));
vi.mock('../../common/logger', () => ({ logger: { child: () => ({ warn: vi.fn(), error: vi.fn(), info: vi.fn() }) } }));
vi.mock('../../common/app-config', () => ({ appConfig: { frontendUrl: 'https://app.tinyops.cc' } }));
vi.mock('../../common/process-meta', () => ({ processMeta: { restartCount: 0 } }));
vi.mock('@tinyops/shared', async (importOriginal) => ({ ...(await importOriginal()), FAILED_OP_CATEGORIES: { SECURITY_ALERT: 'security_alert' }, FAILED_OP_OPERATIONS: { SEND_SECURITY_ALERT: 'send_security_alert' } }));
```

**Service Instantiation:**
```typescript
const mockRedis = { incr: vi.fn(), expire: vi.fn(), get: vi.fn(), set: vi.fn() };
const mockNotifications = { notify: vi.fn().mockResolvedValue({ sent: 1, failed: 0 }) };
const mockFailedOps = { record: vi.fn().mockResolvedValue(undefined) };
const service = new SecurityAlertService(mockRedis as any, mockNotifications as any, mockFailedOps as any);
```

**Test Cases (22 total):**

**describe('onModuleInit')**
- it('sends reset notifications when restartCount > 0 AND redis is null')
- it('does NOT send notifications when restartCount === 0')
- it('does NOT send notifications when redis is available')
- it('handles DB failure gracefully during init')

**describe('onTokenRejected')**
- it('skips processing for orgId "system"')
- it('skips when config.enabled is false')
- it('increments counter via Redis')
- it('uses fallback counter when Redis fails')
- it('sends alert when count >= threshold AND not in cooldown')
- it('does NOT send alert when count < threshold')
- it('does NOT send alert when in cooldown')
- it('marks cooldown after successful alert delivery')

**describe('sendSecurityAlert')**
- it('returns false when org not found in DB')
- it('returns false when no recipients match notifyRoles')
- it('records failed operation when all emails fail (sent=0, failed>0)')
- it('sends secondary in-app notification on delivery failure')

**describe('cooldown interaction')**
- it('does NOT mark cooldown when sendSecurityAlert returns false (delivery failed)')
- it('marks cooldown only after confirmed successful delivery')

**describe('getOrgSecurityConfig')**
- it('returns DEFAULT_CONFIG when DB query throws')

**describe('updateSecurityConfig')**
- it('merges partial updates with existing config')
- it('returns merged config after successful DB write')

**describe('incrementFallbackCounter')**
- it('resets window after 3600ms expiry')

### Tests (TDD):

#### Unit Tests:
- `SecurityAlertService.onModuleInit`: Restart-aware notification dispatch
- `SecurityAlertService.onTokenRejected`: Counter + threshold + cooldown state machine
- `SecurityAlertService.sendSecurityAlert`: Delivery success/failure branching with FailedOps recording

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/api test -- --run apps/api/src/modules/auth/security-alert.service.test.ts` passes
- [ ] All 22 test cases pass
- [ ] Threshold + cooldown state machine fully exercised
- [ ] Delivery failure escalation path tested (FailedOperationsService.record called)
- [ ] onModuleInit restart logic tested with both restartCount states
- [ ] Both "org not found" and "no matching recipients" paths verified as distinct failure modes
- [ ] updateSecurityConfig merge logic tested

#### Manual Verification:
- [ ] Alert dispatch test verifies email data structure matches what templates expect
- [ ] Cooldown enforcement prevents alert fatigue (no duplicate alerts within window)

---

## Phase 3: Analytics Throttle Guard Tests

### Overview
Test the rate limiting guard with Redis + in-memory fallback. This is the simplest service (76 lines) but protects infrastructure stability during Redis outages.

### Implementation:

#### 1. Test File
**File**: `apps/api/src/modules/billing/guards/analytics-throttle.guard.test.ts`

**Mock Setup:**
```typescript
// Do NOT mock BoundedMap — use the real implementation (matches webhook-rate-limiter.test.ts pattern)
// The real BoundedMap respects TTL and eviction, preventing false-positive tests
vi.mock('../../../common/cache-names', () => ({ CACHE_NAMES: { THROTTLE_ANALYTICS: 'test-throttle' } }));
vi.mock('@tinyops/shared', () => ({ ErrorCode: { RATE_LIMITED: 'RATE_LIMITED' } }));
```

**Timer setup** (required for window expiry tests):
```typescript
beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });
```

**Guard Instantiation + Execution Context Factory:**
```typescript
const mockRedis = { incr: vi.fn(), expire: vi.fn() };
const guard = new AnalyticsThrottleGuard(mockRedis as any);

function createMockContext(orgId = 'org-1'): ExecutionContext {
  return {
    switchToHttp: () => ({
      getRequest: () => ({ user: { orgId } }),
    }),
  } as ExecutionContext;
}
```

**Test Cases (11 total):**

**describe('Redis available')**
- it('allows request when count <= MAX_HITS (60)')
- it('allows exactly 60 requests via Redis (60th allowed, 61st denied)')
- it('sets expire on first increment (count === 1)')
- it('throws RATE_LIMITED when count > 60')
- it('throws with correct error details (orgId, limit, window)')

**describe('Redis unavailable (null)')**
- it('uses fallback when redis is null')
- it('allows exactly 60 requests via fallback (60th allowed, 61st denied)')
- it('resets fallback counter after window expires')
- it('throws RATE_LIMITED from fallback with source: "fallback" in details')

**describe('Redis error')**
- it('falls back to in-memory when Redis throws')
- it('re-throws AppException (does not fall back for app errors)')

**Note on boundary behavior**: Both paths allow exactly 60 requests and deny the 61st. Redis uses `count > MAX_HITS` (INCR returns 61, which is >60). Fallback uses `entry.count >= MAX_HITS` but the check runs BEFORE increment on an entry that started at `count: 1` — after 60 requests, `entry.count` is 60, and `60 >= 60` triggers on the 61st attempt. Both converge to the same boundary.

### Tests (TDD):

#### Unit Tests:
- `AnalyticsThrottleGuard.canActivate`: All three paths (Redis OK, Redis null, Redis error)
- `AnalyticsThrottleGuard.checkFallback`: Window reset, counter increment, limit enforcement

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/api test -- --run apps/api/src/modules/billing/guards/analytics-throttle.guard.test.ts` passes
- [ ] All 11 test cases pass
- [ ] Both rate limit paths (Redis + fallback) throw identical error codes
- [ ] Boundary behavior verified: both Redis and fallback allow exactly 60, deny 61st
- [ ] AppException re-throw (not swallowed) verified
- [ ] Fallback error details include `source: 'fallback'` differentiator

#### Manual Verification:
- [ ] Error details structure matches what frontend expects for "try again" display
- [ ] Boundary convergence documented: both paths produce identical 60-request limit despite different comparison operators

---

## Phase 4: Billing Reconciliation Cron Tests

### Overview
Test the daily reconciliation with deadline guard, partial completion handling, and event emission. Revenue hygiene — mismatches could mean users are overcharged for weeks.

### Implementation:

#### 1. Test File
**File**: `apps/api/src/modules/billing/billing-reconciliation.cron.test.ts`

**Mock Setup:**
```typescript
vi.mock('@tinyops/db', () => ({
  getDb: vi.fn(),
  organizations: { id: 'organizations.id', stripeSubscriptionId: 'organizations.stripeSubscriptionId' },
}));
vi.mock('drizzle-orm', () => ({ isNotNull: vi.fn() }));
vi.mock('../../common/logger', () => ({ logger: { child: () => ({ info: vi.fn(), warn: vi.fn() }) } }));
vi.mock('../../common/queue-config', () => ({
  CRON_PATTERNS: { BILLING_RECONCILIATION: '0 0 * * *' },
  TIMEOUTS: { BILLING_RECONCILIATION_MS: 30_000 },
}));
```

**Service Instantiation:**
```typescript
const mockBillingService = { getReconciliationMismatches: vi.fn() };
const mockEventEmitter = { emit: vi.fn() };
const cron = new BillingReconciliationCron(mockBillingService as any, mockEventEmitter as any);
```

**Note on sequential mocking**: The `reconcile` method calls `getReconciliationMismatches` sequentially per org. Use `.mockResolvedValueOnce()` chains to return different results per org call (e.g., first org returns `{ status: 'ok' }`, second returns `{ status: 'mismatch_detected', mismatches: [...] }`, third returns `{ status: 'check_failed' }`). This simulates realistic mixed results.

**Timer technique for deadline test**: The deadline check uses `Date.now() - start > TIMEOUTS.BILLING_RECONCILIATION_MS`. Since `start` is captured at the beginning of `reconcile()` and the check runs inside the loop AFTER each awaited call, use a side-effect inside the mock to advance time:
```typescript
vi.useFakeTimers();
mockBillingService.getReconciliationMismatches.mockImplementation(async () => {
  vi.advanceTimersByTime(15_001); // Each org takes 15s, deadline at 30s
  return { status: 'ok', mismatches: [] };
});
```
This causes `Date.now()` to advance between iterations. After 2 orgs, elapsed = 30_002ms > 30_000ms deadline → loop breaks. Do NOT call `vi.advanceTimersByTime()` AFTER `await cron.reconcile()` — by then the method has already completed.

**Test Cases (9 total):**

**describe('reconcile')**
- it('queries orgs with stripeSubscriptionId (limit 200)')
- it('calls getReconciliationMismatches for each org')
- it('counts mismatches correctly when status is mismatch_detected')
- it('counts failures correctly when status is check_failed')
- it('emits billing.reconciliation.completed with status "complete" on success')
- it('emits status "issues" when failedCount > 0')
- it('emits status "partial" when deadline is reached')
- it('stops processing when deadline exceeded')
- it('handles empty org list gracefully')

### Tests (TDD):

#### Unit Tests:
- `BillingReconciliationCron.reconcile`: Deadline guard, event emission, result counting
- Uses `vi.useFakeTimers()` to control `Date.now()` for deadline testing

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/api test -- --run apps/api/src/modules/billing/billing-reconciliation.cron.test.ts` passes
- [ ] All 9 test cases pass
- [ ] Deadline guard tested with fake timers advancing past BILLING_RECONCILIATION_MS
- [ ] Event emission verified with correct payload structure

#### Manual Verification:
- [ ] Partial completion event includes processedCount < totalOrgs (verifying remaining orgs are deferred)

---

## Phase 5: MCP Controller Tests

### Overview
Test scope enforcement for the programmatic API. The controller is thin delegation, but `requireScope` is the single point of access control for all write operations.

### Implementation:

#### 1. Test File
**File**: `apps/api/src/modules/mcp/mcp.controller.test.ts`

**Mock Setup:**
```typescript
vi.mock('./mcp.service', () => ({
  McpService: vi.fn().mockImplementation(() => ({
    listRules: vi.fn().mockResolvedValue([]),
    getRule: vi.fn().mockResolvedValue({}),
    createRule: vi.fn().mockResolvedValue({ id: 'rule-1' }),
    updateRule: vi.fn().mockResolvedValue({}),
    promoteRule: vi.fn().mockResolvedValue({}),
    setRuleMode: vi.fn().mockResolvedValue({}),
    validateRule: vi.fn().mockResolvedValue({ valid: true }),
    testRule: vi.fn().mockResolvedValue({ passed: true }),
    generateDeleteToken: vi.fn().mockResolvedValue({ token: 'tok-123' }),
    executeDelete: vi.fn().mockResolvedValue({ deleted: true }),
    listExecutions: vi.fn().mockResolvedValue([]),
    getExecution: vi.fn().mockResolvedValue({}),
    getUsage: vi.fn().mockResolvedValue({}),
    getProviders: vi.fn().mockResolvedValue([]),
    getPlanLimits: vi.fn().mockResolvedValue({}),
  })),
}));
```

**Controller Instantiation + Request Factory:**
```typescript
const mockMcpService = {
  listRules: vi.fn().mockResolvedValue([]),
  getRule: vi.fn().mockResolvedValue({}),
  createRule: vi.fn().mockResolvedValue({ id: 'rule-1' }),
  updateRule: vi.fn().mockResolvedValue({}),
  promoteRule: vi.fn().mockResolvedValue({}),
  setRuleMode: vi.fn().mockResolvedValue({}),
  validateRule: vi.fn().mockResolvedValue({ valid: true }),
  testRule: vi.fn().mockResolvedValue({ passed: true }),
  generateDeleteToken: vi.fn().mockResolvedValue({ token: 'tok-123' }),
  executeDelete: vi.fn().mockResolvedValue({ deleted: true }),
  listExecutions: vi.fn().mockResolvedValue([]),
  getExecution: vi.fn().mockResolvedValue({}),
  getUsage: vi.fn().mockResolvedValue({}),
  getProviders: vi.fn().mockResolvedValue([]),
  getPlanLimits: vi.fn().mockResolvedValue({}),
} as unknown as McpService;
const controller = new McpController(mockMcpService);

function createReq(scope: string = 'write', orgId = 'org-1'): ApiKeyAuthenticatedRequest {
  return {
    apiKey: { id: 'key-1', orgId, scope, rateLimit: null },
    user: { userId: 'user-1', orgId, orgRole: 'owner' },
  } as any;
}
```

**Test Cases (16 total):**

**describe('requireScope')**
- it('allows write-scoped key to access write endpoints')
- it('allows admin-scoped key to access write endpoints')
- it('denies read-scoped key from write endpoints (throws SCOPE_INSUFFICIENT)')
- it('denies unknown scope (defaults to 0, treated as read)')
- it('throws FORBIDDEN status with non-recoverable flag')

**describe('route delegation — write endpoints (all enforce scope)')**
- it('createRule calls requireScope("write") then delegates to service')
- it('updateRule calls requireScope("write") before delegating')
- it('promoteRule calls requireScope("write") before delegating')
- it('setRuleMode calls requireScope("write") before delegating')
- it('deleteConfirm calls requireScope("write")')
- it('deleteRule calls requireScope("write") and passes ruleId + confirmationToken to service')

**describe('route delegation — read endpoints')**
- it('listRules passes orgId and query to service without scope check')
- it('getUsage passes orgId and apiKeyId to service')

**describe('route delegation — scope-free endpoints')**
- it('validateRule does NOT require a request object (no scope check)')
- it('testRule does NOT call requireScope (read-scoped access allowed)')
- it('testRule still requires authenticated request (passes orgId to service)')

### Tests (TDD):

#### Unit Tests:
- `McpController.requireScope`: Scope level hierarchy enforcement
- `McpController` route handlers: Correct delegation with org scoping

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/api test -- --run apps/api/src/modules/mcp/mcp.controller.test.ts` passes
- [ ] All 16 test cases pass
- [ ] Unknown scope defaults to denied (defensive posture verified)
- [ ] Public endpoint (validateRule) confirmed to not require request object
- [ ] testRule confirmed to not enforce scope (distinct from validateRule — still requires auth)
- [ ] ALL 6 write endpoints (create, update, promote, setMode, deleteConfirm, delete) verified to call requireScope
- [ ] Read endpoints verified to pass orgId without scope check

#### Manual Verification:
- [ ] Scope hierarchy {read: 0, write: 1, admin: 2} is documented in test assertions
- [ ] testRule's lack of requireScope is explicitly noted — intentional for read-only test operations

---

## Phase 6: UX Quick Wins — Wire Security Services into Health Infrastructure

### Overview
Surface the tested services' health data in the existing UI infrastructure. No new pages — surgical additions to existing components. These changes make the security testing work visible to users without exposing engineering internals.

**Design principles (from reviews):**
- Use outcome language, not engineering jargon ("Active and verified", not "Fail-closed active")
- Only surface information when actionable (degraded/critical banners, not "all good" banners)
- Define ALL states (healthy, degraded, critical, data unavailable) for every new element
- Match existing patterns exactly (CATEGORY_LABELS/DESCRIPTIONS dicts, toast confirmations, InfoTooltip)
- No 1500ms delays — use existing AnimatePresence + toast patterns for snappy confirmation

### Implementation:

#### 1. Add "Rate Limiting Fallback" category to operations health constants
**File**: `packages/shared/src/constants/operations-health.ts`
**Changes**: Add new category and operation

```typescript
export const FAILED_OP_CATEGORIES = {
  // ...existing
  RATE_LIMITING_FALLBACK: 'rate_limiting_fallback',
} as const;

export const FAILED_OP_OPERATIONS = {
  // ...existing
  RATE_LIMIT_FALLBACK_ACTIVE: 'rate_limit_fallback_active',
} as const;
```

#### 2. Wire RevocationStoreService into SystemHealthService (DI plumbing)
**File**: `apps/api/src/modules/system/system-health.service.ts`
**Changes**: Add `RevocationStoreService` as a constructor dependency

`AuthModule` is decorated with `@Global()`, which means its exports (including `RevocationStoreService`) are available application-wide without needing an explicit module import. No changes to `system.module.ts` are required.

Steps:
1. Add `RevocationStoreService` as a constructor parameter in `SystemHealthService`
2. Update the existing `system-health.service.test.ts` to mock the new dependency

```typescript
// system-health.service.ts constructor addition:
import { RevocationStoreService } from '../auth/revocation-store.service';

constructor(
  // ...existing params
  private readonly revocationStore: RevocationStoreService,
)
```

#### 3. Add "Session Protection" service to combined health endpoint
**File**: `apps/api/src/modules/system/system-health.service.ts`
**Changes**: Include `RevocationStoreService.getHealthStatus()` in combined health response

```typescript
// Add to the services array in getCombinedHealth():
const revHealth = this.revocationStore.getHealthStatus();
{
  name: 'Session Protection',
  status: revHealth.status,
  metric: revHealth.status === 'healthy'
    ? 'Revoked sessions blocked within seconds'
    : 'Session checks using backup path. Sessions remain protected.',
}
```

**How it renders (via existing `buildCards` logic):**
- `buildCards` puts capitalized `status` as the bold card metric: "Healthy" / "Degraded"
- `buildCards` puts `metric` string as the detail line below

**State definitions for this card (as rendered):**
- Healthy: bold = "Healthy", detail = "Revoked sessions blocked within seconds"
- Degraded: bold = "Degraded", detail = "Session checks using backup path. Sessions remain protected."
- Critical (N/A — service always has at least memory fallback, but if ever added): metric = "Temporarily restricted"

**On first boot** (before any session check has run): status will be "healthy" (timestamps initialize to `new Date()` in constructor), metric = "Active and verified". This is correct — the service IS ready.

**Stale data handling**: If the health endpoint itself fails (network error), the existing health page shows `error` state with a banner "Could not load health data." All service cards including Session Protection will show stale cached data. This is handled by existing React Query / fetch error logic in the page — no additional handling needed for this card specifically. The card does NOT assert "Active and verified" when data is stale; it simply retains its last-known state, same as all other cards.

#### 4. Add "Session Protection" to health page service grid
**File**: `apps/web/src/app/(dashboard)/health/page.tsx`
**Changes**: 

1. Add ShieldCheck to SERVICE_ICONS (line 79):
```typescript
'Session Protection': ShieldCheck,
```

2. The existing `buildCards` function uses `svc.metric` as the DETAIL text and capitalizes `svc.status` as the bold METRIC. Do NOT change this semantic mapping — it would break existing cards ("Rate Limiting" shows "Redis (primary)" as detail).

Instead, for the new "Session Protection" card, the API should return the custom display strings via the existing fields:
- `status: 'healthy' | 'degraded'` → used by `buildCards` for the bold metric ("Healthy" / "Degraded")
- `metric: 'Revoked sessions blocked within seconds'` → used by `buildCards` as the detail text

The card's bold metric will show "Healthy"/"Degraded" (same as all other cards), and the detail line shows the descriptive text. This is consistent with how "Rate Limiting" shows "Healthy" + "Redis (primary)".

**No changes to `buildCards` function or frontend types needed.** The existing mapping handles this correctly:
```typescript
// Existing code (unchanged):
metric: svc.status.charAt(0).toUpperCase() + svc.status.slice(1),  // "Healthy" / "Degraded"
detail: svc.metric ?? '',  // "Revoked sessions blocked within seconds"
```

3. Add an `InfoTooltip` on the "Session Protection" card title to explain the service to first-time users:
```typescript
// In the service grid card rendering, when name === 'Session Protection':
<InfoTooltip content="Automatically verifies that revoked sessions cannot access your account. No configuration needed." />
```
This prevents "what is this?" confusion and preempts support tickets. Uses the existing `InfoTooltip` component pattern from billing-tab.

**Entrance animation**: The service grid cards already use framer-motion staggered entrance (the grid maps cards with index-based `transition.delay`). The new "Session Protection" card will inherit this behavior automatically since `buildCards` returns it as part of the array. No additional animation code needed.

**No "Security posture" summary banner.** Per UX review: showing a green banner when healthy trains users to expect it, creating anxiety when it disappears. The existing "All Systems Operational" status banner + the Session Protection card in the grid already communicate health. Only surface a banner when something is WRONG — which the existing `DegradationBanner` already handles.

#### 5. Add "rate_limiting_fallback" category to OperationGroupCard
**File**: `apps/web/src/components/dashboard/operation-group-card.tsx`
**Changes**: Add entries to the EXISTING `CATEGORY_LABELS` and `CATEGORY_DESCRIPTIONS` dictionaries (not a new metadata structure)

```typescript
// In CATEGORY_LABELS (existing Record<string, string>):
rate_limiting_fallback: 'Rate Limiting on Backup',

// In CATEGORY_DESCRIPTIONS (existing Record<string, string>):
rate_limiting_fallback: 'API rate limiting is using a backup system. Your requests are still processed normally, but response times may be slightly longer.',
```

This matches the established pattern exactly — no new structure, no icon-per-category map changes needed.

#### 6. Add "Billing accuracy verified" to billing settings
**File**: `apps/web/src/components/settings/billing-tab.tsx`
**Changes**: Display reconciliation timestamp near existing usage check status.

**Data access**: The billing-tab does not currently fetch reconciliation data. The `getUsageCheckStatus` endpoint lives in `NotificationsController` which CANNOT import `SystemModule` (circular dependency: `SystemModule` already imports `NotificationsModule`).

**Recommended approach**: Call `apiClient.getCombinedHealth()` from the billing-tab component and extract `reconciliation.completedAt`. This endpoint already returns the reconciliation data (confirmed in the `CombinedHealth` interface). The call is lightweight (no DB queries for reconciliation — it reads in-memory event data).

```typescript
// In billing-tab.tsx:
const [reconciliation, setReconciliation] = useState<{ completedAt?: string; mismatchCount?: number } | null>(null);

useEffect(() => {
  apiClient.getCombinedHealth()
    .then(data => setReconciliation(data.reconciliation ?? null))
    .catch(() => {}); // Non-critical — graceful degradation if health endpoint fails
}, []);
```

**Display**: Group both timestamps into a single row matching the existing pattern:
```tsx
<div className="flex items-center gap-3 text-2xs text-content-tertiary flex-wrap">
  <span>Usage verified: {formatRelative(usageCheckStatus.lastCheckedAt)}</span>
  {usageCheckStatus.reconciliationCompletedAt && (
    <>
      <span className="w-px h-3 bg-edge" />
      <span>Billing verified: {formatRelative(usageCheckStatus.reconciliationCompletedAt)}</span>
    </>
  )}
</div>
```

Add `InfoTooltip` matching the existing usage check pattern:
```tsx
<InfoTooltip content="Your billing is automatically verified daily to ensure charges match your actual usage." />
```

**State definitions:**
- Present: shows relative timestamp ("3h ago") in `text-content-tertiary` — reassuring
- Stale (>48h): `text-amber-400` with text "Billing verification overdue" — matches existing amber pattern from status indicators
- Absent (null): don't render the element — no confusing empty states
- Mismatch found (`mismatchCount > 0`): show "We detected a discrepancy in your last billing check." with a link to the existing support/billing contact path (the billing-tab already has a "Manage subscription" link to Stripe portal; add "Contact support" linking to the same support mechanism used elsewhere in the app)

#### 7. Add revocation confirmation via toast (NOT delay)
**File**: `apps/web/src/components/settings/sessions-list.tsx`
**Changes**: After session revocation API call succeeds, show a toast confirmation. Do NOT add a 1500ms delay — the existing `AnimatePresence` exit animation (200ms opacity+height) provides sufficient visual feedback.

```tsx
// After successful revocation API call:
import { toast } from 'sonner';

// In the revocation success handler (after setSessions filter):
toast.success('Session revoked. That device will need to sign in again.');
```

This matches existing toast patterns in the codebase (sonner is imported in billing-tab and operation-group-card). The row is immediately removed with exit animation — the toast provides confirmation without blocking UI flow or introducing race conditions from concurrent timeouts.

**Why NOT the 1500ms delay**: The existing code manages focus (`rowRefs.current.get(nextSession.id)?.focus()`). A delay would break focus management, create race conditions with concurrent revocations, and feel sluggish for a developer tool.

### Tests (TDD):

#### Unit Tests:
- No new frontend test files (existing component tests cover rendering)
- Update `system-health.service.test.ts`: add mock for `RevocationStoreService` in existing test setup
- Verify the health endpoint includes "Session Protection" in its response

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/web tsc --noEmit` passes (no type errors)
- [ ] `pnpm --filter @tinyops/api tsc --noEmit` passes
- [ ] Lint passes: `pnpm --filter @tinyops/web lint` and `pnpm --filter @tinyops/api lint`
- [ ] Existing `system-health.service.test.ts` still passes with new mock

#### Manual Verification:
- [ ] Health page shows "Session Protection" card with "Healthy" metric and "Revoked sessions blocked within seconds" detail
- [ ] Health page shows "Session Protection" card with "Degraded" metric and "Session checks using backup path" detail when degraded
- [ ] Operations Health Panel shows rate limiting fallback events with user-friendly label "Rate Limiting on Backup"
- [ ] Operations Health Panel shows descriptive copy explaining impact to user
- [ ] Billing settings shows "Billing verified: X ago" timestamp inline with usage verified timestamp
- [ ] Billing settings shows InfoTooltip explaining automatic daily verification
- [ ] Session revocation triggers toast "Session revoked. That device will need to sign in again."
- [ ] Session row animates out immediately (no delay) with existing AnimatePresence
- [ ] No "Security posture" banner rendered (intentionally removed per UX review)
- [ ] Screen reader announces toast via sonner's built-in aria-live region
- [ ] All existing health page functionality unchanged (no regressions)

---

## Testing Strategy

Tests are integrated into each phase above (Phases 1–5). The approach is TDD:
- Write tests alongside implementation
- Each phase is complete only when its tests pass
- Use `vi.useFakeTimers()` for all time-dependent logic (TTL, cooldown, deadline)
- Use `vi.fn()` for all injected dependencies
- Use `(service as any).privateField` for whitebox assertions on internal state (established pattern)

**Total test cases: 86 across 5 test files** (Phase 1: 28, Phase 2: 22, Phase 3: 11, Phase 4: 9, Phase 5: 16)

## Performance Considerations

- All tests use mocked dependencies — no network/DB calls
- Fake timers prevent actual `setTimeout` delays
- Each test file is independent and can run in parallel
- No shared state between test files
- Memory cache eviction tests verify the 1000-entry boundary without allocating 1000+ entries (test via `(service as any).sessionCache.size`)

## Quality Rules Compliance (REQUIRED)

| Rule | Relevant? | How Satisfied |
|------|-----------|---------------|
| QR-001: No sequential loop updates | No | Tests don't perform DB operations |
| QR-002: All queries must have limits | N/A | Tests mock DB — but verify source code uses `.limit()` |
| QR-003: No raw parseInt | No | No parseInt in test code |
| QR-004: JSONB typed access | N/A | SecurityAlertConfig cast tested via mock |
| QR-005: Rate limiting fail-closed | Yes | Phase 3 explicitly tests fallback behavior |
| QR-006: Dedup TTL check | N/A | Not applicable to these services |
| QR-007: Token format validation | N/A | Token format tested in jwt.guard.test.ts |
| QR-008: Public endpoint rate limiting | Yes | Phase 5 tests validateRule (public) delegation |
| QR-009: Fire-and-forget .catch() | Yes | Phase 1 tests auditWriter.write().catch() pattern |
| QR-010: Timeout escapes | Yes | Phase 4 tests deadline guard explicitly |
| QR-011: DB commits before side-effects | N/A | No DB commits in test code |
| QR-012: No hardcoded enum strings | Yes | Tests use shared constants (ErrorCode, FAILED_OP_CATEGORIES) |
| QR-013: Use appConfig | Yes | Phase 2 mocks appConfig correctly |
| QR-014: No conflated status fields | N/A | Tests verify distinct statuses (partial/issues/complete) |
| QR-015: Bulk-load before loop | N/A | Tests don't perform loops with DB calls |

## ESLint Rules Compliance (REQUIRED)

| ESLint Rule | Maps To | How Satisfied |
|-------------|---------|---------------|
| `tinyops/no-parseint-without-validation` | QR-003 | No parseInt in new code |
| `tinyops/no-unbounded-query` | QR-002 | No DB queries in test files (mocked) |
| `tinyops/no-await-in-loop` | QR-001/015 | No await-in-loop in test code |
| `tinyops/no-new-map-without-bounded` | QR-005/010 | Test mocks use plain objects, not new Map() in service layer |
| `no-restricted-syntax` (process.env) | QR-013 | No process.env in test code (mocked via vi.mock) |
| `no-restricted-syntax` (empty catch) | QR-009 | No empty catches in test code |

**Note on Phase 6**: The `RevocationStoreService` uses plain `Map` (not BoundedMap) for its caches. This is a pre-existing pattern — the MAX_CACHE_SIZE constant provides the bound. The ESLint rule should not trigger since the map is a private class field, not a newly added one.

## Changelog

**Include entry:** Yes
**Reason:** Security hardening that increases user trust — test coverage for critical auth/billing services + new health visibility
**Category:** security
**Draft title:** "Security service test coverage and health visibility"
**Draft summary:** "Added comprehensive test coverage for session revocation, security alerts, rate limiting, billing reconciliation, and MCP scope enforcement. Security service health is now visible in the system health dashboard."

## Migration Notes

- No database migrations required
- No environment variable changes
- Phase 6.2: `AuthModule` is `@Global()` so `RevocationStoreService` is already available — just add it as a constructor param in `SystemHealthService`
- Phase 6.6: Uses existing `getCombinedHealth` endpoint from frontend (already returns reconciliation data). No backend changes needed for this item. Avoids circular dependency between NotificationsModule and SystemModule.
- Update existing `system-health.service.test.ts`: (a) add `RevocationStoreService` mock to constructor calls, (b) update `services.toHaveLength(3)` assertion to `toHaveLength(4)` since the new "Session Protection" entry is added to the array

## References

- Original ticket: [#564](https://github.com/Okekejr/tinyops/issues/564)
- Template test (Redis + fallback): `apps/api/src/modules/webhooks/webhook-rate-limiter.test.ts`
- Template test (cron + deadline): `apps/api/src/modules/billing/dunning-verification.cron.test.ts`
- Template test (guard + context): `apps/api/src/modules/auth/guards/jwt.guard.test.ts`
- DB mock utility: `apps/api/src/test/fixtures/db-mock.ts`
- Business review finding: Fail-closed at threshold 3 is the single highest-severity security primitive
- Consumer review finding: A refactor moving `recordSuccess()` after an early return = 100% user lockout
- UX review finding: Do NOT surface test coverage to users — wire health data into existing operations panel instead
