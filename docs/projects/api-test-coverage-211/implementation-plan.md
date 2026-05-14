## AI Context Summary

- **Purpose**: Add comprehensive test coverage to 7 untested API services plus shared test infrastructure extraction
- **Use When**: Implementing test files for issue #211; referencing test patterns for approvals, webhooks, schedules
- **Key Components**: ApprovalsService, PolicyWebhookService, ExecutionsService, WebhookService, OrganizationsService, FreezeWindowService, BusinessHoursService, shared test fixtures
- **Critical Dependencies**: Vitest 2.0, @tinyops/db (Drizzle ORM), crypto (HMAC/timingSafeEqual), ioredis, date-fns-tz, BullMQ, AppException
- **Common Patterns**: vi.mock for Drizzle DB chain proxy, vi.fn() for service mocks, vi.useFakeTimers()+vi.setSystemTime() for time control, vi.stubEnv for environment
- **Related Files**: Previous plan `docs/projects/critical-service-test-coverage/implementation-plan.md` (issue #142), existing test patterns in `enforcement.service.test.ts`, `billing.service.test.ts`

# API Test Coverage for Critical Services — Implementation Plan

Issue: [#211](https://github.com/Okekejr/tinyops/issues/211)
Branch: `feature/issue-211`

## Skills To Be Used

- **manage-tests**: Use across all 8 phases for writing tests following project standards

## Overview

Seven critical API services totaling ~1,753 lines of production code have zero test coverage. These services handle approval workflows (TOCTOU races, self-approval prevention, 72h expiry), webhook security (HMAC verification, secret rotation, rate limiting), execution tracking (idempotency, timeout detection), and scheduling (freeze windows with DST, business hours with timezone conversion).

This plan also extracts the duplicated Drizzle chain proxy mock into a shared fixture — currently copy-pasted across 44+ test files — to reduce maintenance burden and standardize test infrastructure.

### Review Findings Incorporated

Three parallel reviews (business, UX, consumer) identified these priorities:

1. **Approvals TOCTOU race conditions** are the highest-risk untested path — concurrent approve/deny can cause unauthorized deploys (Business + Consumer)
2. **Policy webhook HMAC during secret rotation** — if rotation breaks in-flight requests, users learn never to rotate secrets, which is a security anti-pattern (Consumer)
3. **Execution idempotency** — CI retries can create duplicate executions with phantom audit entries (Consumer)
4. **Freeze window DST transitions** — windows can shift by 1 hour during DST, allowing deploys during intended freeze (Consumer)
5. **Shared test fixtures** should be extracted to reduce the 44-file duplication of the Drizzle chain proxy (UX/Tech)

## Current State Analysis

### What exists:
- 59 test files across the monorepo (44 in apps/api)
- Vitest 2.0 framework with `vitest run` script
- Established Drizzle chain proxy mock pattern (copy-pasted per file)
- CI pipeline with PostgreSQL 16 + Redis 7 service containers
- Comprehensive tests for: billing (656 LOC), enforcement (1015 LOC), team, rules, policies, notifications, integrations

### Key Discoveries:
- `ApprovalsService` uses atomic `UPDATE...WHERE status='pending'` for TOCTOU prevention (`approvals.service.ts:114-122`) — the test must verify that a second concurrent approve returns empty and throws
- `PolicyWebhookService` stores both current and previous secrets with grace period (`policy-webhook.service.ts:73-113`) — optimistic locking via `updatedAt` comparison
- `PolicyWebhookService` has dual Redis/in-memory paths for rate limiting and dedup (`policy-webhook.service.ts:179-344`) — both paths need independent testing
- `FreezeWindowService` delegates DST logic to shared `isInRecurringFreezeWindow()` — test must mock this function
- `BusinessHoursService` has a 60-second in-memory cache (`business-hours.service.ts:49-78`) — test must verify cache invalidation
- `expirePendingApprovals()` method exists but is NOT wired to any cron job (`approvals.service.ts:407-420`) — tests document this gap
- `WebhookService` supports multiple signature header formats: `x-signature-256`, `x-hub-signature-256`, `stripe-signature` (`webhook.service.ts:132-135`)
- `OrganizationsService.getMemberCount()` loads all members into memory instead of using COUNT (`organizations.service.ts:39-43`) — documented as performance concern

### What's missing (the 7 untested services):
| Service | File | LOC | Risk Level |
|---------|------|-----|------------|
| ApprovalsService | `apps/api/src/modules/approvals/approvals.service.ts` | 432 | CRITICAL — TOCTOU, self-approval, expiry |
| PolicyWebhookService | `apps/api/src/modules/policies/policy-webhook.service.ts` | 397 | CRITICAL — HMAC, secret rotation, rate limiting |
| ExecutionsService | `apps/api/src/modules/executions/executions.service.ts` | 182 | HIGH — idempotency, stale detection |
| WebhookService | `apps/api/src/modules/webhooks/webhook.service.ts` | 268 | HIGH — signature validation, dedup, rate limiting |
| OrganizationsService | `apps/api/src/modules/organizations/organizations.service.ts` | 94 | MODERATE — slug collision |
| FreezeWindowService | `apps/api/src/modules/schedules/freeze-window.service.ts` | 202 | MODERATE — recurring windows, DST |
| BusinessHoursService | `apps/api/src/modules/schedules/business-hours.service.ts` | 177 | MODERATE — timezone conversion, caching |

## What We're NOT Doing

- Integration tests against real databases or external APIs
- E2E tests for full request/response cycles
- Controller-level tests (controllers are thin wrappers)
- Refactoring any service code — tests verify current behavior
- Testing private helper methods directly — tested through public method paths
- Re-testing billing or enforcement (already covered by issue #142)

## Implementation Approach

**TDD-adjacent**: Write tests that validate existing implementation behavior. Each phase produces one test file except Phase 0 (shared fixtures). Phases ordered by business risk per the three reviews.

**Mocking strategy**: Follow existing patterns exactly, then extract to shared fixtures:
- Drizzle DB: chainable proxy via `vi.mock('@tinyops/db', ...)`
- Drizzle ORM functions: `vi.mock('drizzle-orm', ...)`
- Injected services: `vi.fn()` mocks passed via constructor
- Redis: `vi.fn()` for ioredis methods (eval, exists, set, incr, pttl)
- crypto: `vi.mock('crypto')` for deterministic randomBytes, createHmac, timingSafeEqual
- Environment variables: `vi.stubEnv()`
- Time control: `vi.useFakeTimers()` with `vi.setSystemTime()` for any code that compares against `new Date()` (approvals expiry, freeze window status, business hours cache). Note: `vi.spyOn(Date, 'now')` does NOT affect `new Date()` calls — use fake timers instead.
- Module-level constants: Services that capture `process.env.*` at module load (e.g., `FRONTEND_URL`) require `vi.resetModules()` + dynamic `await import()` for env stubbing to take effect.

**Test naming convention**: `describe('MethodName')` -> `it('[action] [expected outcome] when [precondition]')` — every test name should be sufficient to diagnose the bug from CI failure output alone. Matches existing codebase style.

**Test isolation rule**: Services with internal state (caches, Maps) MUST be instantiated fresh in `beforeEach`, not shared across the describe block. Stateful services:
- `PolicyWebhookService.dedupMap` (in-memory dedup Map)
- `BusinessHoursService` (60-second TTL cache Map)

---

## DB Mock Convention

Each test file currently defines its own Drizzle chainable proxy inline. Phase 0 extracts this into a shared utility. All subsequent phases import from the shared fixture instead of copy-pasting.

The chainable proxy supports: `select`, `from`, `where`, `limit`, `offset`, `orderBy`, `groupBy`, `returning`, `insert`, `values`, `update`, `set`, `delete`, `innerJoin`, `onConflictDoUpdate`, `onConflictDoNothing`.

**Result types**: `setResults` accepts `unknown[]` (not just arrays-of-arrays). Individual results can be arrays (for SELECT/RETURNING) or objects (for UPDATE rowCount returns like `{ rowCount: 2 }`).

**Multi-query methods**: Many service methods execute multiple DB queries sequentially. Document the query sequence in test descriptions using the pattern `// DB sequence: [SELECT approval -> [...], UPDATE status -> [...], INSERT response -> [...]]`. Key multi-query methods:
- `approve()`: 4 queries (SELECT pre-check, UPDATE lock, INSERT response, UPDATE final status)
- `deny()`: 2-3 queries (UPDATE lock, optional SELECT if lock fails, INSERT response)
- `complete()`: 2 queries (SELECT getStartedAt, UPDATE completion)
- `upsert()`: 2 queries (SELECT existing, INSERT or UPDATE)
- `findByOrgId()` with repo filter: 3 queries (SELECT ruleIds, SELECT data, SELECT count)
- `create()` (FreezeWindow): 2 queries (SELECT count for 50-window limit check — returns array, then INSERT)

Each test file must include cleanup and result validation:
```typescript
afterEach(() => {
  assertAllResultsConsumed(dbMock); // Catches dead query paths early
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});
```

---

## Phase 0: Shared Test Fixtures

### Overview
Extract the duplicated Drizzle chain proxy mock and common helpers into shared test utilities. This reduces maintenance burden across 44+ test files and provides factories for the 7 new test files.

### Implementation:

#### 1. Shared DB Mock
**File**: `apps/api/src/test/fixtures/db-mock.ts`
**Changes**: Extract the chainable proxy pattern from existing test files into a reusable factory.

```typescript
export function createDbMock() {
  let queryResults: unknown[] = [];
  let queryIndex = 0;

  function nextResult() {
    const result = queryResults[queryIndex];
    queryIndex++;
    if (result instanceof Error) throw result;
    return result ?? [];
  }

  const createChain = (): Record<string, unknown> => {
    const chain: Record<string, unknown> = {};
    const terminal = () => Promise.resolve(nextResult());
    const terminalOrChain = (..._args: unknown[]) => {
      const proxy = new Proxy(chain, {
        get(_, prop) {
          if (prop === 'then') return (...thenArgs: unknown[]) => terminal().then(...(thenArgs as [never]));
          return chain[prop as string];
        },
      });
      return proxy;
    };

    for (const method of [
      'select', 'from', 'where', 'orderBy', 'groupBy', 'insert', 'values',
      'update', 'set', 'delete', 'limit', 'offset', 'innerJoin',
      'onConflictDoUpdate', 'onConflictDoNothing',
    ]) {
      chain[method] = terminalOrChain;
    }

    chain.returning = () => {
      const r = queryResults[queryIndex];
      queryIndex++;
      if (r instanceof Error) return Promise.reject(r);
      return Promise.resolve(r ?? []);
    };

    return chain;
  };

  return {
    getDb: () => createChain(),
    setResults: (results: unknown[]) => { queryResults = results; queryIndex = 0; },
    reset: () => { queryResults = []; queryIndex = 0; },
    getConsumedCount: () => queryIndex,
    getRemainingCount: () => queryResults.length - queryIndex,
  };
}

export function assertAllResultsConsumed(mock: ReturnType<typeof createDbMock>) {
  if (mock.getRemainingCount() > 0) {
    throw new Error(
      `Test finished with ${mock.getRemainingCount()} unconsumed DB mock results ` +
      `(consumed ${mock.getConsumedCount()}). This indicates a dead code path or wrong assumption.`
    );
  }
}
```

#### 2. Shared Drizzle ORM Mock
**File**: `apps/api/src/test/fixtures/drizzle-mock.ts`
**Changes**: Standard drizzle-orm operator stubs.

```typescript
export const drizzleOrmMock = {
  eq: () => 'eq',
  ne: () => 'ne',
  and: (...args: unknown[]) => args,
  or: (...args: unknown[]) => args,
  gte: () => 'gte',
  gt: () => 'gt',
  lt: () => 'lt',
  lte: () => 'lte',
  desc: () => 'desc',
  asc: () => 'asc',
  isNull: () => 'isNull',
  isNotNull: () => 'isNotNull',
  inArray: () => 'inArray',
  sql: Object.assign(
    (s: TemplateStringsArray, ..._v: unknown[]) => ({ strings: s }),
    { raw: (s: string) => s },
  ),
};
```

#### 3. Entity Factories
**File**: `apps/api/src/test/factories/approval.factory.ts`
**Changes**: Factory functions for approval-related test data.

```typescript
export function buildApproval(overrides: Partial<Approval> = {}): Approval {
  return {
    id: 'approval-1',
    orgId: 'org-1',
    ruleId: 'rule-1',
    requestedBy: 'user-requester',
    actionType: 'enable_production_rule',
    status: 'pending',
    notes: null,
    ruleSnapshot: { name: 'Test Rule', mode: 'shadow', yamlSource: '' },
    expiresAt: new Date(Date.now() + 72 * 60 * 60 * 1000),
    createdAt: new Date(),
    resolvedAt: null,
    resolvedBy: null,
    executedAt: null,
    ...overrides,
  };
}

export function buildApprovalResponse(overrides = {}) {
  return {
    id: 'response-1',
    approvalId: 'approval-1',
    responderId: 'user-approver',
    decision: 'approved',
    comment: null,
    createdAt: new Date(),
    ...overrides,
  };
}
```

**File**: `apps/api/src/test/factories/webhook.factory.ts`
**Changes**: Factories for webhook, delivery, and organization test data.

**File**: `apps/api/src/test/factories/schedule.factory.ts`
**Changes**: Factories for freeze windows and business hours.

**File**: `apps/api/src/test/factories/execution.factory.ts`
**Changes**: Factory for execution records.

**File**: `apps/api/src/test/factories/organization.factory.ts`
**Changes**: Factory for organization records with billing/webhook fields.

**File**: `apps/api/src/test/factories/rule.factory.ts`
**Changes**: Factory for rule records (needed by scenario builders and approval/webhook tests).

#### 4. Scenario Builders
**File**: `apps/api/src/test/factories/scenarios.ts`
**Changes**: Pre-wired entity graphs for common test setups.

```typescript
export function approvalScenario(overrides?: {
  orgId?: string;
  rule?: Partial<Rule>;
  approval?: Partial<Approval>;
  responderId?: string;
}) {
  const orgId = overrides?.orgId ?? 'org-1';
  const rule = buildRule({ orgId, ...overrides?.rule });
  const approval = buildApproval({ orgId, ruleId: rule.id, ...overrides?.approval });
  const responder = { id: overrides?.responderId ?? 'user-approver' };
  return { orgId, rule, approval, responder };
}

export function webhookScenario(overrides?: {
  orgId?: string;
  rule?: Partial<Rule>;
  secret?: string;
}) {
  const orgId = overrides?.orgId ?? 'org-1';
  const secret = overrides?.secret ?? 'test-webhook-secret';
  const rule = buildRule({
    orgId,
    webhookSecret: secret,
    enabled: true,
    mode: 'live',
    ...overrides?.rule,
  });
  return { orgId, rule, secret };
}
```

#### 5. AppException Assertion Helper
**File**: `apps/api/src/test/matchers/app-exception.ts`
**Changes**: Reusable assertion helper for structured AppException checks.

```typescript
import { AppException } from '../../common/app-exception';

export async function expectAppException(
  fn: () => Promise<unknown>,
  expected: { code: string; status?: number; message?: RegExp | string; recoverable?: boolean },
) {
  try {
    await fn();
    throw new Error('Expected AppException but none was thrown');
  } catch (err) {
    expect(err).toBeInstanceOf(AppException);
    const appErr = err as AppException;
    expect(appErr.code).toBe(expected.code);
    if (expected.status !== undefined) expect(appErr.getStatus()).toBe(expected.status);
    if (expected.message !== undefined) {
      if (expected.message instanceof RegExp) {
        expect(appErr.message).toMatch(expected.message);
      } else {
        expect(appErr.message).toBe(expected.message);
      }
    }
    if (expected.recoverable !== undefined) expect(appErr.recoverable).toBe(expected.recoverable);
  }
}
```

#### 6. HttpException Assertion Helper
**File**: `apps/api/src/test/matchers/http-exception.ts`
**Changes**: For OrganizationsService which uses NestJS HttpException instead of AppException.

```typescript
import { HttpException } from '@nestjs/common';

export async function expectHttpException(
  fn: () => Promise<unknown>,
  expected: { status: number; message?: string },
) {
  try {
    await fn();
    throw new Error('Expected HttpException but none was thrown');
  } catch (err) {
    expect(err).toBeInstanceOf(HttpException);
    const httpErr = err as HttpException;
    expect(httpErr.getStatus()).toBe(expected.status);
    if (expected.message) expect(httpErr.message).toBe(expected.message);
  }
}
```

#### 7. Vitest Coverage Configuration
**File**: `apps/api/vitest.config.ts`
**Changes**: Create vitest config with coverage provider so CI coverage gates work. Currently no config exists — the API package relies on Vitest defaults from `"test": "vitest run"`.

```typescript
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    coverage: {
      provider: 'v8',
      include: ['src/**/*.service.ts'],
      exclude: ['src/**/*.test.ts', 'src/test/**'],
    },
  },
});
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `apps/api/src/test/fixtures/db-mock.test.ts`:
  - `it('returns queued results in sequence when 3 results queued and 3 queries execute')` — 3 results queued, 3 queries return them in order
  - `it('returns empty array when no results are queued and a query executes')` — no results → returns []
  - `it('throws the queued Error when an Error instance is in the result queue')` — Error in queue → throws
  - `it('returns result after chained .select().from().where().limit() calls')` — chainable methods → returns result
  - `it('returns result from .insert().values().returning() chain')` — returning variant → returns result
  - `it('resets queryIndex to 0 and clears results when reset() is called')` — reset() → clean state
  - `it('reports correct consumed and remaining counts via getConsumedCount/getRemainingCount')` — after 2 of 3 consumed → consumed=2, remaining=1
  - `it('assertAllResultsConsumed throws when results remain unconsumed')` — 1 remaining → Error with count
  - `it('assertAllResultsConsumed succeeds when all results consumed')` — 0 remaining → no error

- Backward-compatibility smoke test:
  - `it('produces identical behavior to the inline pattern in enforcement.service.test.ts')` — temporarily instantiate shared mock and verify it matches the chain proxy output of the existing inline mock pattern

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/api test -- db-mock.test` passes
- [ ] All 10 fixture tests pass
- [ ] No type errors: `pnpm --filter @tinyops/api exec tsc --noEmit`

---

## Phase 1: ApprovalsService Tests (P0 — TOCTOU Race Conditions)

### Overview
Test all 9 public methods of `ApprovalsService` (plus 1 private method tested via `approve`). Focus areas: atomic status transitions preventing TOCTOU races, self-approval prevention, 72h expiry logic, concurrent approve/deny safety, execution retry with identity-UPDATE locking, notification payload content validation.

This is the highest-priority service per all three reviews — the TOCTOU race in approvals means unauthorized deploys if broken.

**Known code gaps documented by tests:**
- `expirePendingApprovals()` exists but is NOT wired to any cron job — tests document this
- `retryExecution` uses an identity UPDATE (SET status=X WHERE status=X) as a claim mechanism — not a true atomic state transition. Tests document this limitation.

### Implementation:

#### 1. Test file
**File**: `apps/api/src/modules/approvals/approvals.service.test.ts`

**Specification header** (top of file):
```typescript
/**
 * ApprovalsService Specification
 *
 * State Machine: pending -> processing -> approved | approved_execution_failed
 *                pending -> denied
 *                pending -> expired (via expirePendingApprovals, NOT WIRED to cron)
 *
 * Concurrency: Atomic UPDATE...WHERE status='pending' prevents TOCTOU
 * Self-approval: FORBIDDEN (checked before atomic lock, uses immutable requestedBy field)
 * Expiry: 72h from creation (checked before atomic lock, uses immutable expiresAt field)
 *
 * Known gaps:
 * - expirePendingApprovals() has no cron trigger — expired approvals stay 'pending' until manually expired
 * - retryExecution uses identity UPDATE (no real concurrent guard — SET status=X WHERE status=X)
 */
```

#### Mock Setup:
- `vi.mock('@tinyops/db')` — use shared `createDbMock()` for approvals + approvalResponses tables
- `vi.mock('drizzle-orm')` — use shared `drizzleOrmMock`
- RulesService: `vi.fn()` mock with `findByIdAndOrg`, `setMode`
- AuditWriterService: `vi.fn()` mock with `write`
- NotificationsService: `vi.fn()` mock with `notify` (returns Promise.resolve())
- RecipientResolver: `vi.fn()` mock with `resolve` (returns `{ recipients: [...], owners: [...] }`)
- `vi.useFakeTimers()` with `vi.setSystemTime()` for expiry testing — required because code compares against `new Date()` not `Date.now()`
- `vi.resetModules()` + dynamic `await import()` in beforeEach — required because `FRONTEND_URL` is captured at module load time
- **Cleanup**: `afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllEnvs(); })`

#### Test Suites:

**`describe('requestApproval')`** — 5 tests
- `it('creates approval with 72h expiry and rule snapshot')` — rule exists → approval inserted with expiresAt = now + 72h, ruleSnapshot captured
- `it('throws NOT_FOUND when rule does not exist')` — RulesService returns null → AppException NOT_FOUND
- `it('records audit event approval.requested')` — verify auditWriter.write called with action='approval.requested'
- `it('sends notification to resolved recipients')` — verify notificationsService.notify called with 'approval-request' template
- `it('does not throw when notification fails')` — notify rejects → no unhandled error (fire-and-forget .catch pattern)

**`describe('approve — TOCTOU safety')`** — 11 tests
- `it('atomically transitions pending → processing → approved on success')` — happy path: approval pending, execution succeeds → status transitions through processing to approved
- `it('prevents double-approval via atomic WHERE status=pending')` — first approve succeeds (returns row), second approve returns empty (no row matches WHERE status=pending) → throws VALIDATION_FAILED "not pending"
- `it('prevents concurrent approve+deny race')` — approve locks to processing, deny attempt on same approval returns empty → deny throws VALIDATION_FAILED
- `it('throws FORBIDDEN for self-approval')` — requestedBy === responderId → AppException FORBIDDEN "Cannot approve your own request"
- `it('throws VALIDATION_FAILED when approval expiresAt is before current time')` — set system time to after expiresAt via `vi.setSystemTime()` → AppException VALIDATION_FAILED
- `it('throws NOT_FOUND when approval does not exist for the given org')` — no row returned → AppException NOT_FOUND
- `it('records approval response with responderId and comment in approvalResponses table')` — verify approvalResponses insert with correct fields
- `it('sets finalStatus to approved_execution_failed and stores sanitized error when execution throws')` — executeApprovedAction throws → status set to 'approved_execution_failed', executionError stored in ruleSnapshot. Verify error message is a string (not a stack trace object).
- `it('sends success notification with rule name in title and valid actionUrl when execution succeeds')` — execution succeeds → notify called with 'approval-request' template, severity='success'. Assert: `title` contains rule name, `actionUrl` starts with expected FRONTEND_URL, `emailData.approvalId` is populated
- `it('sends failure notification with human-readable error when execution fails')` — execution fails → notify called with severity='warning', body contains error message (not raw stack trace)
- `it('completes approve flow and logs warning when notification delivery fails')` — notify rejects → approve still returns successfully, no unhandled error. Verify log.warn called.

**`describe('deny — TOCTOU safety')`** — 6 tests
- `it('atomically transitions pending → denied')` — deny on pending → status='denied', resolvedAt set, resolvedBy set
- `it('prevents double-denial via atomic WHERE status=pending')` — second deny returns empty → throws VALIDATION_FAILED
- `it('prevents deny after approve')` — approve locks to processing → deny on same approval returns empty → throws VALIDATION_FAILED
- `it('records denial response and audit event')` — verify approvalResponses insert + auditWriter.write with action='approval.denied'
- `it('sends denial notification to requester with severity=danger')` — verify notify called with severity='danger', title contains rule name
- `it('completes deny flow and logs warning when notification delivery fails')` — notify rejects → deny still returns successfully

**`describe('retryExecution')`** — 5 tests
- `it('retries failed execution and transitions to approved when status is approved_execution_failed')` — status='approved_execution_failed' → claims via identity UPDATE (SET status=X WHERE status=X), executes, sets status='approved'
- `it('throws VALIDATION_FAILED when approval is not in approved_execution_failed state')` — status='approved' → UPDATE returns empty → throws
- `it('throws VALIDATION_FAILED with wrapped error message when retry execution also fails')` — executeApprovedAction throws again → wraps error message
- `it('NOTE: identity UPDATE does not prevent concurrent retries — documents current limitation')` — two retries on same approval, both UPDATE WHERE status=approved_execution_failed could theoretically succeed since status value does not change. Test documents this as a known gap.
- `it('NOTE: retryExecution does not notify requester on success — documents missing user communication')` — verify notificationsService.notify is NOT called after successful retry. User received a failure notification earlier but is never told the retry worked.

**`describe('listByOrg')`** — 3 tests
- `it('returns paginated approvals sorted by createdAt desc')` — 3 approvals → returned newest first
- `it('filters by status when provided')` — status='pending' → only pending returned
- `it('returns empty array when org has no approvals')` — no rows → empty array

**`describe('findById')`** — 2 tests
- `it('returns approval with all responses')` — approval exists → returns approval object + responses array
- `it('throws NOT_FOUND when approval does not exist')` — no row → AppException NOT_FOUND

**`describe('getPendingForRule')`** — 2 tests
- `it('returns pending approval when one exists for rule')` — pending approval for ruleId → returns it
- `it('returns null when no pending approval exists')` — no matching row → returns null

**`describe('getPendingCount')`** — 2 tests
- `it('returns count of pending approvals')` — 3 pending → returns 3
- `it('returns 0 when no pending approvals')` — no pending → returns 0

**`describe('expirePendingApprovals')`** — 4 tests
- `it('marks expired pending approvals with status=expired and resolvedAt=now')` — 2 approvals past expiresAt → both updated to status='expired', resolvedAt set
- `it('returns count of expired records when 2 approvals are expired')` — 2 expired → returns 2
- `it('does not affect approved or non-expired approvals')` — approved approval past expiresAt → not modified
- `it('NOTE: does not send any notification to requester — documents missing user communication')` — verify notificationsService.notify is NOT called. This is a known gap: users whose approvals expire are not notified. Documents the behavior for future fix.

**`describe('executeApprovedAction (via approve)')`** — 2 tests
- `it('calls RulesService.setMode for enable_production_rule action')` — actionType='enable_production_rule' → rulesService.setMode called with (ruleId, orgId, 'live')
- `it('propagates error from setMode')` — setMode throws → error propagated to approve, finalStatus='approved_execution_failed'

**Total: 42 tests** (5+11+6+5+3+2+2+2+4+2 = 42)

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/api test -- approvals.service.test` passes
- [ ] All 42 tests pass
- [ ] No type errors: `pnpm --filter @tinyops/api exec tsc --noEmit`

---

## Phase 2: PolicyWebhookService Tests (P1 — Webhook Security)

### Overview
Test all 13 public methods of `PolicyWebhookService`. Focus areas: HMAC-SHA256 verification with timing-safe comparison, secret rotation with optimistic locking, rate limiting with Redis fallback to in-memory, deduplication with TTL and LRU eviction.

### Implementation:

#### 1. Test file
**File**: `apps/api/src/modules/policies/policy-webhook.service.test.ts`

#### Mock Setup:
- `vi.mock('@tinyops/db')` — use shared `createDbMock()` for organizations + policyWebhookDeliveries tables
- `vi.mock('drizzle-orm')` — use shared `drizzleOrmMock`
- `vi.mock('../integrations/credential-encryption')` — mock `encrypt` (returns 'encrypted-xxx'), `decrypt` (returns original)
- `vi.mock('crypto')` — mock `randomBytes` (deterministic), `createHmac` (real or controlled), `timingSafeEqual` (real for correctness testing)
- Redis mock: `vi.fn()` object with `eval`, `exists`, `set`, `pttl` methods
- `vi.mock('../../common/logger')` — mock logger to suppress output
- **Cleanup**: `afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); })`

#### Test Suites:

**`describe('generateSecret')`** — 4 tests
- `it('generates 32-byte hex secret and encrypts it')` — no existing secret → randomBytes called, encrypt called, org updated with encrypted secret
- `it('returns empty string when secret already exists')` — org already has policyWebhookSecret → returns '', no DB update (optimistic UPDATE with WHERE policyWebhookSecret IS NULL returns 0 rows)
- `it('sets policySecretConfiguredAt timestamp')` — verify DB update includes policySecretConfiguredAt
- `it('returns plaintext secret to caller')` — returned string is hex-encoded 32 bytes (64 chars)

**`describe('rotateSecret — optimistic locking')`** — 5 tests
- `it('rotates secret with grace period for old secret')` — existing secret → new secret generated, old moved to previousPolicyWebhookSecret, previousPolicySecretExpiresAt set
- `it('throws descriptive error on concurrent rotation via updatedAt mismatch')` — UPDATE returns 0 rows (updatedAt changed) → throws "Concurrent secret rotation detected — retry". Verify error message is actionable (indicates rotation was NOT applied and user should try again).
- `it('calculates correct grace period expiration')` — gracePeriodHours=2 → previousPolicySecretExpiresAt = now + 2h
- `it('encrypts new secret before storing')` — encrypt called with new plaintext secret
- `it('returns new plaintext secret and old expiration date')` — return value has { newSecret: string, oldSecretExpiresAt: Date }

**`describe('getDecryptedSecret')`** — 5 tests
- `it('decrypts and returns current secret')` — org has encrypted secret → decrypt called, returns { current: plaintext }
- `it('returns previous secret within grace period')` — previousPolicySecretExpiresAt > now → returns both current and previous
- `it('returns null for previous secret after grace period expires')` — previousPolicySecretExpiresAt < now → previous is null
- `it('logs fatal and rethrows when current secret decryption fails')` — decrypt throws → log.fatal called, error rethrown
- `it('silently handles previous secret decryption failure')` — previous decrypt throws → previous set to null, no rethrow

**`describe('verifySignature — HMAC-SHA256')`** — 5 tests

**NOTE: Do NOT mock crypto for verifySignature tests.** This is a pure function (Buffer + string + string → boolean). Use real `crypto` module for actual HMAC confidence, matching how Stripe tests webhook signature verification.

- `it('returns true when HMAC-SHA256 signature matches body and secret using real crypto')` — construct real HMAC: `'sha256=' + createHmac('sha256', secret).update(body).digest('hex')` → returns true
- `it('returns false when signature does not match body content')` — wrong body or wrong secret → returns false
- `it('returns false without calling timingSafeEqual when signature length does not match expected')` — truncated signature → returns false immediately
- `it('uses timing-safe comparison preventing timing attacks')` — spy on timingSafeEqual, verify it is called (not simple ===)
- `it('returns true when signature includes sha256= prefix matching the expected format')` — both expected and input have `sha256=` prefix — compared directly (method does NOT strip prefix; it adds prefix to expected)

**`describe('checkRateLimit — Redis path')`** — 4 tests
- `it('allows request when under limit')` — Redis INCR returns 1 → { allowed: true, remaining: 119 }
- `it('blocks request when over limit (121 > 120)')` — Redis INCR returns 121 → { allowed: false, remaining: 0, retryAfterSeconds > 0 }. Note: 120 is still allowed (current <= 120); 121 is the first blocked value.
- `it('sets 60-second expiry on first request in window')` — INCR returns 1 → Lua script calls PEXPIRE
- `it('returns correct retryAfterSeconds from PTTL')` — PTTL returns 30000ms → retryAfterSeconds = 30

**`describe('checkRateLimit — fallback and error behavior')`** — 2 tests
- `it('returns unlimited access when Redis is null')` — redis=null → { allowed: true, remaining: 120, retryAfterSeconds: 0 }
- `it('propagates error to caller when Redis eval throws (no internal try/catch)')` — eval throws → error propagates. NOTE: there is NO fallback to in-memory for rate limiting. The only null-check is `if (!this.redis)` at line 184. If Redis is connected but throws, the error reaches the caller.

**`describe('isDuplicate / markProcessed — Redis path')`** — 4 tests
- `it('returns false when delivery ID not in Redis')` — EXISTS returns 0 → false
- `it('returns true when delivery ID in Redis')` — EXISTS returns 1 → true
- `it('marks delivery with 10-minute TTL')` — SET called with PX 600000
- `it('uses correct dedup key format')` — key = `policy-webhook:dedup:${orgId}:${deliveryId}`

**`describe('isDuplicate / markProcessed — in-memory fallback')`** — 5 tests
- `it('returns false when delivery not in map')` — empty map → false
- `it('returns true when delivery in map within TTL')` — marked 5 min ago → true
- `it('returns false when delivery in map but TTL expired')` — marked 11 min ago → false
- `it('evicts oldest entry when map reaches 10,000')` — 10,000 entries → first entry deleted on 10,001st mark
- `it('falls back to in-memory when Redis is null')` — redis=null → uses Map path

**`describe('logDelivery')`** — 2 tests
- `it('inserts delivery record to database')` — valid delivery → DB insert with all fields
- `it('catches and warns on insert failure without throwing')` — DB insert throws → logger.warn called, no unhandled error

**`describe('getDeliveries')`** — 3 tests
- `it('returns paginated deliveries sorted by receivedAt desc')` — 5 deliveries → returns { data, total }
- `it('caps limit at 100')` — limit=200 → actual query uses limit=100
- `it('returns empty data with zero total when no deliveries')` — no rows → { data: [], total: 0 }

**`describe('getDeliveryStats')`** — 3 tests
- `it('returns aggregated stats for time period')` — 10 deliveries, 8 successful, 2 failed → { total: 10, successful: 8, failed: 2 }
- `it('returns daily volume breakdown')` — deliveries across 3 days → dailyVolume array with 3 entries
- `it('returns zeros when no deliveries in period')` — no rows → all counts 0

**`describe('getLastDelivery')`** — 2 tests
- `it('returns receivedAt ISO string when deliveries exist for org')` — delivery exists → { receivedAt: ISO string }
- `it('returns null when no deliveries exist for org')` — no rows → null

**`describe('deleteSecret')`** — 2 tests
- `it('clears all webhook secret fields')` — org has secrets → all 5 fields set to null
- `it('clears policySecretConfiguredAt and policySignatureEnforcedAt')` — verify both timestamps cleared

**`describe('getWebhookStatus')`** — 3 tests
- `it('returns complete webhook configuration status')` — org with webhook configured → returns { hasSecret: true, signatureEnforced: true, ... }
- `it('returns hasSecret=false when no secret configured')` — org without secret → hasSecret=false
- `it('includes delivery stats in response')` — stats fetched → included in return value

**Total: 49 tests** (4+5+5+5+4+2+4+5+2+3+3+2+2+3 = 49)

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/api test -- policy-webhook.service.test` passes
- [ ] All 49 tests pass
- [ ] No type errors: `pnpm --filter @tinyops/api exec tsc --noEmit`

---

## Phase 3: ExecutionsService Tests (P2 — Idempotency)

### Overview
Test all 7 public methods of `ExecutionsService`. Focus areas: idempotency key deduplication, stale execution timeout detection, duration calculation, JSON-based repo filtering, shadow mode stats aggregation.

### Implementation:

#### 1. Test file
**File**: `apps/api/src/modules/executions/executions.service.test.ts`

#### Mock Setup:
- `vi.mock('@tinyops/db')` — use shared `createDbMock()` for executions + rules tables
- `vi.mock('drizzle-orm')` — use shared `drizzleOrmMock`
- **Cleanup**: `afterEach(() => { vi.restoreAllMocks(); })`

#### Test Suites:

**`describe('create')`** — 2 tests
- `it('inserts execution record with orgId, ruleId, status, mode, triggerData, and idempotencyKey')` — valid params → DB insert with all fields from CreateExecutionParams
- `it('stores idempotencyKey for future deduplication lookups')` — verify inserted record includes idempotencyKey field

**`describe('complete')`** — 3 tests
- `it('marks execution as completed with status, completedAt, and calculated durationMs')` — running execution → status updated, completedAt set, durationMs = now - startedAt
- `it('calculates correct durationMs as difference between now and startedAt')` — startedAt was 5s ago → durationMs ~5000
- `it('stores conditionResult, conditionData, actionResult, and error fields')` — error execution → correct field names stored (NOT "resultData"/"errorMessage")

**`describe('findById')`** — 2 tests
- `it('returns execution when found')` — valid ID → returns execution object
- `it('returns null when not found')` — invalid ID → returns null

**`describe('findByIdempotencyKey')`** — 2 tests
- `it('returns existing execution for matching key')` — key exists → returns execution (enables dedup)
- `it('returns null when no execution matches key')` — no match → returns null

**`describe('findByOrgId')`** — 5 tests
- `it('returns paginated executions for org')` — 10 executions, page=1, pageSize=5 → returns 5 with total
- `it('filters by status when provided')` — status='failed' → only failed returned
- `it('filters by mode when provided')` — mode='shadow' → only shadow returned
- `it('filters by ruleId when provided')` — specific ruleId → only that rule's executions
- `it('filters by repo via JSON containment when no ruleId')` — repo='org/repo' → queries rules table for matching conditionConfig/actionConfig JSON

**`describe('getShadowStats')`** — 2 tests
- `it('returns shadow execution total, failed count, and lastRun timestamp')` — 10 shadow runs, 3 failed → { total: 10, failed: 3, lastRun: Date }
- `it('returns zeros and null lastRun when no shadow executions exist')` — no rows → { total: 0, failed: 0, lastRun: null }

**`describe('markStaleAsTimeout')`** — 4 tests

**NOTE**: This method returns `(result as unknown as { rowCount: number }).rowCount ?? 0` — it does NOT use `.returning()`. The mock must return an object with `rowCount` property from the UPDATE chain, not the standard array.

- `it('updates running executions older than threshold to status=timeout with completedAt=now')` — 2 stale executions → UPDATE WHERE status='running' AND startedAt < threshold AND completedAt IS NULL
- `it('returns rowCount matching number of stale executions marked')` — mock returns { rowCount: 2 } → returns 2
- `it('returns 0 when no executions match the stale criteria')` — mock returns { rowCount: 0 } → returns 0
- `it('does not affect completed or non-running executions')` — completed execution older than threshold → not matched by WHERE clause

**`describe('execution timeout notification gap')`** — 1 test
- `it('NOTE: markStaleAsTimeout does not notify users when their executions time out — documents missing user communication')` — verify no notification service is called. Documents the gap for future fix.

**Total: 21 tests** (2+3+2+2+5+2+4+1 = 21)

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/api test -- executions.service.test` passes
- [ ] All 21 tests pass
- [ ] No type errors: `pnpm --filter @tinyops/api exec tsc --noEmit`

---

## Phase 4: WebhookService Tests (P3 — Two-Layer Auth & Dedup)

### Overview
Test both public methods of `WebhookService`. Focus areas: content-type validation (JSON + form-urlencoded), payload size enforcement, **two distinct auth layers** (Layer 1: plaintext webhook secret via `safeCompare`, Layer 2: optional HMAC-SHA256 via `rule.hmacSecret`), previous secret grace period, idempotency dedup, rate limiting, rule state checks.

**Architecture note**: The WebhookService has TWO separate authentication layers that the tests must distinguish:
1. **Webhook secret authentication** (lines 107-129): Compares the `secret` parameter against `rule.webhookSecret` (and optionally `rule.previousWebhookSecret` within grace period) using timing-safe comparison.
2. **Optional HMAC signature verification** (lines 131-174): Only when `rule.hmacSecret` is set. Checks headers `x-signature-256`, `x-hub-signature-256`, `stripe-signature` for HMAC-SHA256 digest.

**Execution order in code**: content-type → payload size → rule lookup → webhook secret auth → HMAC signature (if hmacSecret) → enabled/mode check → rate limit → dedup → processWebhook call.

### Implementation:

#### 1. Test file
**File**: `apps/api/src/modules/webhooks/webhook.service.test.ts`

#### Mock Setup:
- `vi.mock('crypto')` — mock `createHmac`, `timingSafeEqual`, `randomUUID`
- `vi.mock('../../workers/webhook-processor.worker')` — mock `processWebhook` returning `{ processed: true }`. **CRITICAL**: Without this mock, tests will attempt to run actual worker code with DB connections.
- RulesService: `vi.fn()` mock with `findById` — must return rule objects with `webhookSecret`, `previousWebhookSecret`, `previousSecretExpiresAt`, `hmacSecret`, `enabled`, `mode` fields
- WebhookDeliveriesService: `vi.fn()` mock with `create`
- WebhookRateLimiter: `vi.fn()` mock with `checkLimit` — returns `{ allowed: boolean, remaining: number, retryAfterSeconds: number }`
- ExecutionsService: `vi.fn()` mock with `findByIdempotencyKey`
- **Cleanup**: `afterEach(() => { vi.restoreAllMocks(); })`

#### Test Suites:

**`describe('receiveWebhook — content validation')`** — 4 tests
- `it('rejects text/xml content type with 415 unsupported_content_type')` — content-type='text/xml' → { status: 415, reason: 'unsupported_content_type' }
- `it('accepts application/json content type and proceeds')` — content-type='application/json' → passes content check
- `it('accepts application/x-www-form-urlencoded content type and proceeds')` — content-type='application/x-www-form-urlencoded' → passes content check
- `it('rejects payload exceeding 256KB with 413 payload_too_large')` — body > 256KB → { status: 413, reason: 'payload_too_large' }

**`describe('receiveWebhook — rule lookup')`** — 3 tests
- `it('returns 401 when rule is not found')` — rulesService.findById returns null → { status: 401 }
- `it('returns 401 when rule exists but has no webhookSecret configured')` — rule found but webhookSecret is null → { status: 401 } (same combined condition as not-found)
- `it('generates request ID via randomUUID when x-request-id header is missing')` — no header → randomUUID called, ID used in delivery record

**`describe('receiveWebhook — Layer 1: webhook secret authentication')`** — 4 tests
- `it('accepts request when secret parameter matches rule.webhookSecret via safeCompare')` — matching secret → passes auth
- `it('returns 401 when secret parameter does not match rule.webhookSecret')` — wrong secret, no previous secret → { status: 401 }
- `it('accepts previous webhook secret when previousSecretExpiresAt has not passed')` — current secret fails, previous matches + not expired → passes auth
- `it('rejects previous webhook secret when previousSecretExpiresAt has passed')` — current fails, previous matches but expired → { status: 401 }

**`describe('receiveWebhook — Layer 2: optional HMAC signature verification')`** — 4 tests
- `it('validates HMAC signature via x-hub-signature-256 header when rule.hmacSecret is set')` — correct HMAC → passes
- `it('validates HMAC signature via x-signature-256 header when rule.hmacSecret is set')` — correct HMAC in alt header → passes
- `it('validates HMAC signature via stripe-signature header when rule.hmacSecret is set')` — correct HMAC → passes
- `it('skips HMAC verification entirely when rule.hmacSecret is null')` — no hmacSecret → HMAC check not performed, request proceeds
- `it('returns 401 with missing_signature when rule.hmacSecret is set but no signature header present')` — hmacSecret set, no x-hub-signature-256/x-signature-256/stripe-signature headers → { status: 401, reason: 'missing_signature' }

**`describe('receiveWebhook — rule state checks (after auth)')`** — 2 tests

**NOTE**: These checks happen AFTER signature validation. Mock must include valid `rule.webhookSecret` matching the `secret` param.
- `it('returns 200 with processed=false when rule.mode is disabled')` — valid auth + rule.mode='disabled' → { status: 200, processed: false }
- `it('returns 200 with processed=false when rule.enabled is false')` — valid auth + rule.enabled=false → { status: 200, processed: false }

**`describe('receiveWebhook — rate limiting')`** — 2 tests

**NOTE**: `rateLimiter.checkLimit(ruleId)` — rate limiting is per-rule, not per-org (unlike PolicyWebhookService which uses orgId).
- `it('returns 429 with retryAfterSeconds when rate limit exceeded')` — rateLimiter.checkLimit returns { allowed: false, remaining: 0, retryAfterSeconds: 30 } → { status: 429 }
- `it('proceeds to dedup check when under rate limit')` — checkLimit returns { allowed: true, remaining: 119, retryAfterSeconds: 0 } → continues

**`describe('receiveWebhook — deduplication')`** — 2 tests
- `it('returns 200 with processed=false and reason=duplicate for duplicate request')` — executionsService.findByIdempotencyKey returns existing → { status: 200, processed: false, reason: 'duplicate' }
- `it('proceeds to processing when idempotency key is new')` — findByIdempotencyKey returns null → processWebhook called

**`describe('receiveWebhook — webhook processing')`** — 2 tests
- `it('calls processWebhook with rule queue and execution params when all checks pass')` — all checks pass → `processWebhook` (from `../../workers/webhook-processor.worker`) called with rulesQueue, executionsService, and webhook data. NOT `queue.add`.
- `it('returns 503 when rulesQueue is null')` — queue is null → { status: 503 }

**`describe('receiveWebhook — delivery recording')`** — 2 tests
- `it('records delivery via deliveriesService.create for every webhook regardless of outcome')` — any request → deliveriesService.create called with headers, body, bodySize, sourceIp
- `it('records delivery even when webhook is rejected')` — rejected with 401 → deliveriesService.create still called
- `it('propagates unhandled error when deliveriesService.create throws — documents no fault-tolerance for delivery recording')` — deliveriesService.create rejects → error propagates to caller. Unlike PolicyWebhookService.logDelivery which wraps in try/catch, WebhookService has no such resilience.

**`describe('setQueue')`** — 1 test
- `it('sets the BullMQ queue reference for subsequent processWebhook calls')` — setQueue called → subsequent webhooks use provided queue

**Total: 28 tests** (4+3+4+5+2+2+2+2+3+1 = 28)

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/api test -- webhook.service.test` passes
- [ ] All 28 tests pass
- [ ] No type errors: `pnpm --filter @tinyops/api exec tsc --noEmit`

---

## Phase 5: OrganizationsService Tests (P4 — Slug Collision)

### Overview
Test all 7 public methods of `OrganizationsService`. Focus areas: slug collision detection with exclude-self pattern, ownership queries, member counting.

### Implementation:

#### 1. Test file
**File**: `apps/api/src/modules/organizations/organizations.service.test.ts`

#### Mock Setup:
- `vi.mock('@tinyops/db')` — use shared `createDbMock()` for organizations, users, orgMembers tables
- `vi.mock('drizzle-orm')` — use shared `drizzleOrmMock`
- **Cleanup**: `afterEach(() => { vi.restoreAllMocks(); })`

#### Test Suites:

**`describe('findById')`** — 2 tests
- `it('returns organization when found')` — valid ID → returns org
- `it('returns null when not found')` — invalid ID → returns null

**`describe('findWithOwner')`** — 3 tests
- `it('returns org with owner details')` — org exists + owner exists → returns { ...org, owner: { name, email, avatarUrl } }
- `it('returns null when org not found')` — no org → returns null
- `it('returns null when owner not found')` — org exists but owner missing → returns null

**`describe('getMemberCount')`** — 2 tests
- `it('returns count of org members')` — 5 members → returns 5
- `it('returns 0 when org has no members')` — no members → returns 0

**`describe('updateOrg')`** — 5 tests

**NOTE**: OrganizationsService uses NestJS `HttpException` (not `AppException`) for slug conflicts. Use the `expectHttpException` helper from Phase 0.

- `it('updates only org name and leaves slug/timezone unchanged when only name is provided')` — name provided → DB update contains only name
- `it('updates org slug when new slug is available')` — isSlugAvailable returns true → DB update with slug
- `it('throws HttpException CONFLICT (409) when slug is taken by another org')` — isSlugAvailable returns false → HttpException with HttpStatus.CONFLICT (409)
- `it('updates org timezone when timezone is provided')` — timezone provided → DB update with timezone
- `it('updates all provided fields in a single DB update')` — name + slug + timezone → all three in update payload

**`describe('isSlugAvailable')`** — 3 tests
- `it('returns true when slug is not taken')` — count query returns 0 → true
- `it('returns false when slug is taken by another org')` — count returns 1 → false
- `it('excludes current org from collision check')` — same slug on current org → still returns true (count excludes excludeOrgId)

**`describe('updateAvatarUrl')`** — 2 tests
- `it('sets avatar URL')` — valid URL → DB update
- `it('clears avatar URL when null')` — null → DB update with null

**`describe('updateNotificationPreferences')`** — 1 test
- `it('stores notification preferences JSON')` — prefs object → DB update with JSONB field

**Total: 18 tests**

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/api test -- organizations.service.test` passes
- [ ] All 18 tests pass
- [ ] No type errors: `pnpm --filter @tinyops/api exec tsc --noEmit`

---

## Phase 6: FreezeWindowService Tests (P5 — DST Safety)

### Overview
Test all 9 public methods of `FreezeWindowService`. Focus areas: recurring window detection with timezone awareness, DST transition handling (delegated to shared lib), quick freeze creation, early end, max window constraint, computed status derivation.

### Implementation:

#### 1. Test file
**File**: `apps/api/src/modules/schedules/freeze-window.service.test.ts`

#### Mock Setup:
- `vi.mock('@tinyops/db')` — use shared `createDbMock()` for freezeWindows + organizations tables
- `vi.mock('drizzle-orm')` — use shared `drizzleOrmMock`
- `vi.mock('@tinyops/shared')` — mock `isInRecurringFreezeWindow` to control recurring detection (for most tests)
- `vi.useFakeTimers()` + `vi.setSystemTime()` — control current time for status computation. **Required**: `FreezeWindowService` uses `new Date()` throughout (lines 109, 118, 131, 179), NOT `Date.now()`. `vi.spyOn(Date, 'now')` would NOT work here.
- **Cleanup**: `afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); })`

#### Test Suites:

**`describe('create')`** — 4 tests
- `it('creates freeze window with all fields')` — valid input → DB insert with name, startsAt, endsAt, recurrenceRule, reason
- `it('throws CONFLICT when org already has 50 windows')` — mock must queue an array of 50 elements (e.g., `Array(50).fill({})`) because implementation uses `existing.length` not a COUNT query → AppException CONFLICT
- `it('records userId as createdBy')` — userId provided → createdBy stored
- `it('supports recurrence rule configuration')` — recurrenceRule provided → stored in DB

**`describe('findByOrg')`** — 2 tests
- `it('returns all windows with computed status')` — 3 windows (one active, one expired, one scheduled) → each has correct computed status
- `it('returns empty array when org has no windows')` — no rows → []

**`describe('update')`** — 2 tests
- `it('updates window fields')` — new name/endsAt → DB updated
- `it('throws NOT_FOUND when window not found or wrong org')` — no matching row → NOT_FOUND

**`describe('delete')`** — 2 tests
- `it('deletes window by id and orgId')` — valid IDs → DB delete
- `it('throws NOT_FOUND when window not found')` — no match → NOT_FOUND

**`describe('findById')`** — 2 tests
- `it('returns freeze window when found by ID')` — valid ID → returns window
- `it('returns null when window does not exist')` — invalid ID → returns null

**`describe('endEarly')`** — 2 tests
- `it('sets endsAt to now and isActive to false for active window')` — active window → endsAt=now, isActive=false
- `it('throws NOT_FOUND when window not found or belongs to different org')` — no match → NOT_FOUND

**`describe('quickFreeze')`** — 4 tests
- `it('creates immediate freeze with startsAt=now and endsAt=now+duration')` — 90 minutes → startsAt=now, endsAt=now+90min
- `it('auto-generates name "Quick freeze (1h 30m)" when reason is not provided')` — reason=undefined, duration=90min → name matches format. Must explicitly pass reason as undefined/falsy to trigger auto-naming.
- `it('throws VALIDATION_FAILED when duration is zero or negative')` — duration=0 → throws VALIDATION_FAILED
- `it('throws CONFLICT when quickFreeze is called and org already has 50 windows')` — quickFreeze calls create internally, which enforces the 50-window limit

**`describe('isCurrentlyFrozen')`** — 5 tests
- `it('returns true when non-recurring window is active')` — now between startsAt and endsAt → true
- `it('returns false when non-recurring window has passed')` — endsAt < now → false
- `it('delegates to isInRecurringFreezeWindow for recurring windows')` — window has recurrenceRule → shared function called with rule + timezone
- `it('returns true when recurring window matches current time')` — mock returns true → true
- `it('fetches org timezone for recurring checks')` — verify organizations table queried for timezone

**`describe('getFreezeStatus')`** — 2 tests
- `it('returns frozen=true with active window details')` — frozen → { frozen: true, activeWindow: {...} }
- `it('returns frozen=false when no active window')` — not frozen → { frozen: false, activeWindow: null }

**`describe('isCurrentlyFrozen — DST boundary')`** — 1 test

**NOTE**: This test uses `vi.importActual('@tinyops/shared')` to get the REAL `isInRecurringFreezeWindow` for this specific test only. Since `vi.mock('@tinyops/shared')` is hoisted to file scope, use this pattern inside the test:
```typescript
it('...', async () => {
  const real = await vi.importActual<typeof import('@tinyops/shared')>('@tinyops/shared');
  vi.mocked(isInRecurringFreezeWindow).mockImplementation(real.isInRecurringFreezeWindow);
  // ... test with real DST logic
});
```
- `it('correctly evaluates recurring freeze window across March DST spring-forward boundary in America/New_York')` — recurring rule for "Friday 22:00 - Saturday 06:00", timezone America/New_York, test at the exact DST spring-forward time (2nd Sunday of March 02:00 → 03:00). Verify the window status is correct on both sides of the transition.

**`describe('computed status')`** — 4 tests
- `it('returns ended_early for manually ended windows')` — endsAt set early, isActive=false → 'ended_early'
- `it('returns expired for past windows')` — endsAt < now → 'expired'
- `it('returns active for current windows')` — now between startsAt and endsAt → 'active'
- `it('returns scheduled for future windows')` — startsAt > now → 'scheduled'

**Total: 30 tests** (4+2+2+2+2+2+4+5+2+1+4 = 30)

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/api test -- freeze-window.service.test` passes
- [ ] All 30 tests pass
- [ ] No type errors: `pnpm --filter @tinyops/api exec tsc --noEmit`

---

## Phase 7: BusinessHoursService Tests (P6 — Timezone Conversion)

### Overview
Test all 6 public methods of `BusinessHoursService`. Focus areas: timezone-aware business hours checking with date-fns-tz, 60-second TTL cache behavior and invalidation, DST implicit handling, default behavior when not configured.

### Implementation:

#### 1. Test file
**File**: `apps/api/src/modules/schedules/business-hours.service.test.ts`

#### Mock Setup:
- `vi.mock('@tinyops/db')` — use shared `createDbMock()` for businessHours + organizations tables
- `vi.mock('drizzle-orm')` — use shared `drizzleOrmMock`
- `vi.mock('date-fns-tz')` — mock `toZonedTime` to return controlled Date objects
- `vi.useFakeTimers()` + `vi.setSystemTime()` — control time for cache expiry AND schedule evaluation. **Required**: `isCurrentlyBusinessHours` uses `new Date()` as default param (line 49) and cache uses `Date.now()` (line 166). Fake timers control both.
- **Cleanup**: `afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); })`

#### Test Suites:

**`describe('getByOrgId')`** — 2 tests
- `it('returns business hours record when exists')` — record exists → returns schedule
- `it('returns null when not configured')` — no record → returns null

**`describe('upsert')`** — 3 tests
- `it('inserts business hours when no existing record for org')` — getByOrgId returns null → INSERT
- `it('updates existing business hours via conditional UPDATE when record exists')` — getByOrgId returns record → UPDATE (NOT onConflictDoUpdate — implementation uses conditional INSERT/UPDATE)
- `it('invalidates cache after upsert so next read hits DB')` — cached entry exists → cache cleared, next getByOrgId hits DB

**`describe('isCurrentlyBusinessHours')`** — 9 tests
- `it('returns true during configured business hours')` — Monday 10:00 AM, schedule has monday 09:00-17:00 → true
- `it('returns false outside configured business hours')` — Monday 20:00, schedule has monday 09:00-17:00 → false
- `it('returns false on disabled day')` — Saturday, schedule has saturday.enabled=false → false
- `it('returns true when no schedule configured (default)')` — no business hours record → true (always business hours)
- `it('converts UTC time to org timezone before checking')` — org timezone='America/New_York', UTC 14:00 → local 10:00 AM → within 09:00-17:00
- `it('uses cached schedule within 60-second TTL')` — second call within 60s → no DB query
- `it('refreshes cache after 60-second TTL expires')` — call at T=0, call at T=61s → second call hits DB
- `it('returns false for midnight-crossing schedule (22:00-06:00) at 23:00 — documents broken string comparison')` — schedule start=22:00, end=06:00. At 23:00, "23:00" >= "22:00" is true but "23:00" < "06:00" is false → returns false. Documents that simple string comparison breaks at midnight crossing.
- `it('accepts custom now parameter for testing')` — now=specific date → uses provided date instead of Date.now()

**`describe('getOrgTimezone')`** — 2 tests
- `it('returns org timezone')` — org has timezone='America/Chicago' → returns 'America/Chicago'
- `it('returns UTC as default when org not found')` — no org → returns 'UTC'

**`describe('setOrgTimezone')`** — 2 tests
- `it('updates org timezone')` — new timezone → DB update
- `it('invalidates cache after timezone change')` — cached entry → cache cleared

**`describe('getScheduleAndTimezone')`** — 3 tests
- `it('returns combined schedule and timezone')` — both exist → returns { schedule, timezone }
- `it('uses cache when available')` — cached → no DB queries
- `it('returns defaults when nothing configured')` — no records → { schedule: null, timezone: 'UTC' }

**Total: 21 tests**

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/api test -- business-hours.service.test` passes
- [ ] All 21 tests pass
- [ ] No type errors: `pnpm --filter @tinyops/api exec tsc --noEmit`

---

## Testing Strategy

Tests follow **TDD-adjacent** approach — written to verify existing behavior, not to drive new code:

- **Unit tests only** — no database, no external API calls, no network
- **Vitest 2.0** with `vi.fn()`, `vi.mock()`, `vi.spyOn()`, `vi.stubEnv()`
- **Shared Drizzle mocking** via extracted `createDbMock()` fixture (Phase 0)
- **Factory functions** per domain for creating test data with partial overrides
- **AppException assertions** using `expect(...).rejects.toThrow()` and property checks
- **Time control** via `vi.useFakeTimers()` + `vi.setSystemTime()` for any code comparing against `new Date()`. `vi.spyOn(Date, 'now')` alone does NOT affect `new Date()` calls.
- **Real crypto for signature tests** — `verifySignature` uses real `crypto` module, not mocks (pure function, real confidence)
- **Notification content validation** — tests assert not just that `notify` is called, but what the payload contains (title, actionUrl, severity, emailData)
- **Gap documentation** — tests explicitly document known missing behavior (expiry notifications, timeout notifications, identity-UPDATE concurrency)
- Each phase is independently implementable and testable
- Services with internal state (dedupMap, cache) instantiated fresh per test via `beforeEach`

### Test Pyramid:
- **219 unit tests** across 8 phases (10 + 42 + 49 + 21 + 28 + 18 + 30 + 21)
- **1 real DST boundary test** (Phase 6 — uses real shared lib, not mocked)
- **0 integration tests** (out of scope per issue)
- **0 E2E tests** (out of scope per issue)

## CI Integration

Add to the CI pipeline after all tests are written:

```yaml
# In .github/workflows/ci.yml, test job:
- name: Run Tests with Coverage
  run: pnpm turbo test -- --coverage

- name: Coverage Gate
  run: pnpm --filter @tinyops/api test -- --coverage --coverage.thresholds.lines=70
```

Future enhancements (when test count exceeds 300):
- Shard tests by module: `--shard=1/3`, `--shard=2/3`, `--shard=3/3`
- Per-domain CI check names: `TinyOps/tests/approvals`, `TinyOps/tests/webhooks`

## Performance Considerations

- All tests use mocks — no real DB or API calls — execution should be fast (<5s total)
- `vi.useFakeTimers()` used for time-dependent tests — restored in `afterEach` to prevent leakage
- Parallel test execution supported (no shared mutable state between test files)
- Shared fixtures reduce per-file boilerplate but do not introduce cross-file dependencies
- Services with internal state (dedupMap, cache) instantiated fresh per test via `beforeEach`

## Execution Order

| Order | Phase | File | Tests | Estimated Effort |
|-------|-------|------|-------|-----------------|
| 0 | Phase 0 | `test/fixtures/*.ts` + `test/factories/*.ts` + `test/matchers/*.ts` | 10 | 1.5 hours |
| 1 | Phase 1 | `approvals.service.test.ts` | 42 | 3.5 hours |
| 2 | Phase 2 | `policy-webhook.service.test.ts` | 49 | 3.5 hours |
| 3 | Phase 3 | `executions.service.test.ts` | 21 | 1.5 hours |
| 4 | Phase 4 | `webhook.service.test.ts` | 28 | 2.5 hours |
| 5 | Phase 5 | `organizations.service.test.ts` | 18 | 1 hour |
| 6 | Phase 6 | `freeze-window.service.test.ts` | 30 | 2 hours |
| 7 | Phase 7 | `business-hours.service.test.ts` | 21 | 1.5 hours |

**Total: 219 tests, ~17 hours of implementation**

## References

- Original ticket: [#211](https://github.com/Okekejr/tinyops/issues/211)
- Previous test coverage plan (issue #142): `docs/projects/critical-service-test-coverage/implementation-plan.md`
- Approvals service: `apps/api/src/modules/approvals/approvals.service.ts`
- Policy webhook service: `apps/api/src/modules/policies/policy-webhook.service.ts`
- Executions service: `apps/api/src/modules/executions/executions.service.ts`
- Webhook service: `apps/api/src/modules/webhooks/webhook.service.ts`
- Organizations service: `apps/api/src/modules/organizations/organizations.service.ts`
- Freeze window service: `apps/api/src/modules/schedules/freeze-window.service.ts`
- Business hours service: `apps/api/src/modules/schedules/business-hours.service.ts`
- Approvals schema: `packages/db/src/schema/approvals.ts`
- Shared types: `packages/shared/src/types/approval.ts`
- Existing test pattern (DB mock): `apps/api/src/modules/policies/enforcement.service.test.ts`
- Existing test pattern (billing): `apps/api/src/modules/billing/billing.service.test.ts`
- Business review findings: Prioritize approvals TOCTOU + enforcement + billing cascade
- Consumer review findings: 5 UX fixes — fail-open toggle, payment failure comms, concurrent approval dedup, expiry notification, secret rotation grace period
- UX review findings: Extract shared test fixtures, dogfood CI checks, "Governed by TinyOps" trust signal
