## AI Context Summary

- **Purpose**: Fix broken test setups, add comprehensive test coverage for critical untested backend services/workers, and fix fail-open condition bug (#362)
- **Use When**: Implementing issue #369 test coverage + behavior fix (#362)
- **Key Components**: ExecutorService, ConditionService, ScheduleGuardService, AccountService, OperationsRetryService, FailedOperationsService, AuditWriterService, StorageService, RedisStateStore, all workers, notification processors, DeletionStatusGuard
- **Critical Dependencies**: Vitest, @tinyops/db (Drizzle ORM), BullMQ, @aws-sdk/client-s3, ioredis, @nestjs/event-emitter
- **Common Patterns**: Vitest vi.mock/vi.fn, Proxy-based Drizzle chain mocking, constructor DI, BullMQ processor pattern
- **Related Files**: `docs/context/quality-rules.md`, `docs/context/audit-baseline.md`, issue #362 (fail-open tracked)

# Critical Test Coverage & Behavior Fixes Implementation Plan

## Skills To Be Used

- **manage-tests**: All phases (TDD approach — tests written alongside/before implementation)

## Overview

This plan addresses issue #369 comprehensively: fixing 3 broken test setups, adding test coverage for 25+ untested modules/methods, and fixing the fail-open condition evaluation bug (#362). Organized into 7 phases by priority/dependency order.

## Current State Analysis

### Test Infrastructure:
- **Framework**: Vitest (`apps/api/vitest.config.ts`) — 30s hook timeout, 55% line coverage target
- **Existing tests**: 77 test files in `apps/api/src/`
- **Mocking pattern**: Proxy-based Drizzle ORM chain builders, `vi.mock()` at module level, `vi.fn()` for DI services

### Key Discoveries:
- `executor.service.test.ts:71-80` — passes 8 constructor args, needs 11 (missing `failedOperationsService`, `suppressionService`, `eventEmitter`)
- `notification-trigger.processor.test.ts:22-25` — passes 2 constructor args, needs 3 (missing `suppressionService`)
- `analytics.service.test.ts:45` — passes 1 constructor arg, needs 2 (missing `integrationsService`)
- `condition.service.ts:33-43` — treats `undefined`/`null` data as `passed: true` with message "Data unavailable, skipped" (fail-open bug, tracked as #362)
- All workers use factory functions returning BullMQ Worker instances
- `RedisStateStore` uses dual-write pattern (Redis + in-memory fallback) with bounded size (500)

## What We're NOT Doing

- Frontend test coverage (React components, hooks)
- E2E/integration tests requiring live databases
- Refactoring service architectures
- Adding new monitoring infrastructure (Datadog, Sentry)
- Changing BullMQ worker concurrency/rate settings
- Performance optimizations to tested code
- User-facing UX enhancements (System Health card, retry status UI, execution failure detail UI) — these are frontend features that should be separate issues. The backend services tested here (SystemHealthService, FailedOperationsService) already expose the data needed for these UIs.

---

## Phase 1: Fix Broken Test Setups (P0)

### Overview
Fix 3 test files with incorrect constructor arguments so existing test suites actually exercise the code paths they claim to test. This is a 1-hour fix that immediately unlocks trust in existing tests.

### Implementation:

#### 1. Fix ExecutorService test constructor
**File**: `apps/api/src/modules/engine/executor.service.test.ts`
**Changes**: Add missing `failedOperationsService`, `suppressionService`, and `eventEmitter` mocks to constructor call

```typescript
// Add to the mocks section in beforeEach (after mockRecipientResolver):
const mockFailedOperationsService = { record: vi.fn().mockResolvedValue(undefined) };
const mockSuppressionService = { isSuppressed: vi.fn().mockResolvedValue(false) };
const mockEventEmitter = { emit: vi.fn() };

// Update constructor call (lines 71-80):
executor = new ExecutorService(
  new ConditionService(),
  new ActionService(),
  new ExecutionGuardService(),
  mockScheduleGuardService as never,
  mockExecutionsService as never,
  mockOrgService as never,
  mockNotificationsService as never,
  mockRecipientResolver as never,
  mockFailedOperationsService as never,
  mockSuppressionService as never,
  mockEventEmitter as never,
);
```

#### 2. Fix NotificationTriggerProcessor test constructor
**File**: `apps/api/src/modules/notifications/notification-trigger.processor.test.ts`
**Changes**: Add missing `suppressionService` mock

```typescript
// Add mock (after mockResolver):
let mockSuppression: { isSuppressed: ReturnType<typeof vi.fn>; record: ReturnType<typeof vi.fn> };

// In beforeEach:
mockSuppression = { isSuppressed: vi.fn().mockResolvedValue(false), record: vi.fn().mockResolvedValue(undefined) };

// Update constructor (line 22-25):
processor = new NotificationTriggerProcessor(
  mockNotifications as never,
  mockResolver as never,
  mockSuppression as never,
);
```

#### 3. Fix AnalyticsService test constructor
**File**: `apps/api/src/modules/analytics/analytics.service.test.ts`
**Changes**: Add missing `integrationsService` mock

```typescript
// Add mock:
const mockIntegrationsService = { getConnectedCount: vi.fn().mockResolvedValue(2) };

// Update constructor (line 45):
service = new AnalyticsService(mockBillingService as never, mockIntegrationsService as never);
```

### Tests (TDD):
After fixing, run existing tests to confirm they pass:

#### Automated Verification:
- [ ] `vitest run apps/api/src/modules/engine/executor.service.test.ts` passes
- [ ] `vitest run apps/api/src/modules/notifications/notification-trigger.processor.test.ts` passes
- [ ] `vitest run apps/api/src/modules/analytics/analytics.service.test.ts` passes
- [ ] No TypeScript errors in test files

### Success Criteria:

#### Automated Verification:
- [ ] All 3 fixed test files pass with `pnpm --filter @tinyops/api test`
- [ ] Zero TypeScript compilation errors

#### Manual Verification:
- [ ] Constructor argument count matches actual service constructors

---

## Phase 2: Fix Fail-Open Condition Bug + Add Condition Tests (P1)

### Overview
Fix the critical fail-open behavior in `evaluateGroup()` where unavailable data causes conditions to pass silently. This is tracked as issue #362. Change behavior to fail-closed with a `dataUnavailable` marker so upstream code can handle appropriately.

### Implementation:

#### 1. Fix fail-open bug in ConditionService.evaluateGroup
**File**: `apps/api/src/modules/engine/condition.service.ts`
**Changes**: When data is unavailable, mark `passed: false` (fail-closed) instead of `passed: true`

```typescript
// Lines 33-43 — change behavior:
if (data === undefined || data === null) {
  const result: ConditionEvalResult = {
    condition,
    passed: false,  // CHANGED: fail-closed instead of fail-open
    actualValue: null,
    message: 'Data unavailable — condition cannot be evaluated',
    dataUnavailable: true,
  };
  results.push(result);
  if (group.logic === 'and') { groupPassed = false; break; }  // AND: one unavailable = group fails
  continue;  // OR: continue checking other conditions
}
```

**Rationale**: For AND logic, if any condition can't be evaluated, the group should fail (conservative). For OR logic, skip the unavailable condition and continue — another condition might pass. This matches QR-005 (fail-closed with fallback).

#### 2. Verify all evaluateGroup callers handle fail-closed correctly
**File**: `apps/api/src/modules/policies/enforcement.service.ts` (primary caller)
**Changes**: `evaluateGroup` is called by the policy enforcement engine. After changing to fail-closed:
- Verify `enforcement.service.ts` handles `passed: false` with `dataUnavailable: true` results. The execution should be recorded as `skipped` with reason "condition_data_unavailable" (not as a policy violation).
- Check that the enforcement service distinguishes between "condition failed because data didn't meet criteria" vs "condition failed because data was unavailable." The former is a real violation; the latter should be logged as inconclusive.
- If enforcement.service.ts currently treats all `passed: false` as violations, add a check: if any result has `dataUnavailable: true`, record as `inconclusive` instead of `violation`.

**File**: `apps/api/src/modules/engine/executor.service.ts`
**Changes**: The executor uses single-condition `evaluate()` (not `evaluateGroup()`), and already handles `ProviderCheckUnavailableError` at line 118-125 by recording `skipped`. No changes needed here.

**Required verification step**: Grep for all usages of `evaluateGroup` and `conditionService.evaluate` to confirm no other callers exist that would break.

#### 3. Ensure user-visible messaging for behavior change
**Impact on users**: Rules that previously "passed" when a data source was unavailable will now show as "skipped" or "inconclusive" in execution logs. Users need to understand why.

**Changes needed**:
- The `ConditionEvalResult.message` field already exists and is stored in execution logs. The new message `'Data unavailable — condition cannot be evaluated'` is clear and user-facing.
- In the enforcement service, when recording `inconclusive` status, include a descriptive reason: `'One or more condition checks could not be evaluated because the data source was temporarily unavailable. The policy was not enforced for this event.'`
- This is a bugfix (fail-open → fail-closed), not a feature change. No feature flag or opt-in needed — the previous behavior was incorrect and a security gap (#362). The execution log message is the communication mechanism.

#### 4. Write comprehensive ConditionService tests
**File**: `apps/api/src/modules/engine/condition.service.test.ts` (new or extend existing)

```typescript
describe('ConditionService', () => {
  describe('evaluate()', () => {
    // Test all operators: gt, lt, eq, gte, lte, contains, not_contains, matches, none_match, any_match, is_empty, is_not_empty
    // Test nested path lookup
    // Test primitive data passthrough
    // Test array data handling
  });

  describe('evaluateGroup()', () => {
    // Test AND logic: all pass → group passes
    // Test AND logic: one fails → group fails (short-circuit)
    // Test AND logic: data unavailable → group fails (fail-closed)
    // Test OR logic: one passes → group passes (short-circuit)
    // Test OR logic: all fail → group fails
    // Test OR logic: data unavailable for one, another passes → group passes
    // Test OR logic: all data unavailable → group fails
    // Test mixed: available + unavailable conditions in both AND/OR
    // Test dataUnavailable flag is set correctly in results
  });
});
```

### Tests (TDD):

#### Unit Tests:
- `ConditionService.evaluate()`: All 12 operators with various data types
- `ConditionService.evaluateGroup()`: AND/OR logic with available/unavailable data combinations
- `getNestedValue()`: Path resolution edge cases (deep nesting, missing keys, null intermediaries)

### Success Criteria:

#### Automated Verification:
- [ ] `condition.service.test.ts` passes with >95% coverage of condition.service.ts
- [ ] Run `vitest run apps/api/src/modules/policies/enforcement.service.test.ts` — passes (update tests if needed to handle new fail-closed behavior)
- [ ] Grep confirms no other callers of `evaluateGroup` besides enforcement.service.ts
- [ ] TypeScript compiles cleanly

#### Manual Verification:
- [ ] Policy evaluation with unavailable data now records "inconclusive" or "skipped" instead of "passed"
- [ ] Execution log message clearly explains why condition was not evaluated

---

## Phase 3: Executor Service Complete Coverage (P1)

### Overview
Add missing test scenarios to `executor.service.test.ts`: shadow mode, plan compliance, execution limits, schedule guard integration, timeout handling, grace period, and event emission.

### Implementation:

#### 1. Extend executor.service.test.ts
**File**: `apps/api/src/modules/engine/executor.service.test.ts`
**New test groups**:

```typescript
describe('ExecutorService', () => {
  // ... existing tests (fixed in Phase 1)

  describe('shadow mode', () => {
    it('records shadow execution without calling bridge.executeAction');
    it('increments shadowSuccessCount and shadowEvaluationCount on condition pass');
    it('increments only shadowEvaluationCount on condition fail');
    it('records wouldExecute with provider and method');
  });

  describe('plan compliance', () => {
    it('allows execution when rule count is within plan limit');
    it('auto-disables rule and notifies when exceeding plan limit');
    it('checks oldest-first ordering for allowed rules');
    it('returns false and skips execution for null org');
    it('uses cached plan within TTL window');
    it('refreshes plan after TTL expires');
  });

  describe('execution limits', () => {
    it('allows execution when under daily limit');
    it('blocks execution and sends notification when at daily limit');
    it('records failed notification to failedOperationsService');
    it('uses suppression key to prevent duplicate limit notifications');
  });

  describe('schedule guard', () => {
    it('skips execution with reason when guard returns not allowed');
    it('proceeds when guard returns allowed');
    it('only evaluates guard when rule has scheduleGuard config');
  });

  describe('timeout handling', () => {
    it('records timeout status when execution exceeds 30s');
    it('records failure status for non-timeout errors');
  });

  describe('condition evaluation', () => {
    it('fetches data via bridge when condition has provider/check');
    it('skips with reason on ProviderCheckUnavailableError');
    it('propagates other fetch errors as failures');
    it('evaluates condition with fetched data');
    it('uses triggerData as conditionData for webhook triggers');
  });

  describe('grace period (open_prs fix)', () => {
    it('applies grace period for repo.open_prs rules created before fix date');
    it('skips grace period for rules created after fix date');
    it('uses suppressionService to track first trigger');
    it('notifies about grace period delay');
  });

  describe('event emission', () => {
    it('emits rule.execution.completed after successful execution');
    it('does not throw when event emission fails');
    it('includes ruleId, orgId, packId, mode, triggerData, conditionData, actionResult');
  });
});
```

### Tests (TDD):

#### Unit Tests:
- Every `describe` block above with specific assertions on mock interactions
- Coverage target: all branches in `executeRule`, `checkRulePlanCompliance`, `checkExecutionLimit`, `checkOpenPrsGracePeriod`

### Success Criteria:

#### Automated Verification:
- [ ] `executor.service.test.ts` covers all branches (shadow, plan, limit, guard, timeout, grace, events)
- [ ] Line coverage of `executor.service.ts` exceeds 85%
- [ ] All tests pass

---

## Phase 4: Account Module + Auth Guard Tests (P2)

### Overview
Add complete test coverage for the account deletion lifecycle (request → confirm → cancel) and the deletion-status guard that protects API endpoints.

### Implementation:

#### 1. Create AccountService test
**File**: `apps/api/src/modules/account/account.service.test.ts` (new)

```typescript
describe('AccountService', () => {
  describe('canDeleteAccount()', () => {
    it('returns canDelete:true when user owns no organizations');
    it('returns blocking orgs with member stats when user owns orgs');
    it('includes hasAdmins flag from admin count query');
  });

  describe('getAccountDeletionStatus()', () => {
    it('returns isPendingDeletion:true for pending_deletion status');
    it('returns dates and blocking orgs');
    it('returns canDelete:false with blocking org details');
  });

  describe('requestAccountDeletion()', () => {
    it('throws CONFLICT when user owns orgs without transfer');
    it('throws CONFLICT when already pending deletion');
    it('throws NOT_FOUND for missing user');
    it('generates 32-byte hex token and stores SHA256 hash');
    it('sets 24-hour token expiration');
    it('queues confirmation email with correct template');
    it('writes audit event to primary org');
    it('returns user email on success');
  });

  describe('confirmAccountDeletion()', () => {
    it('throws VALIDATION_FAILED for invalid/missing token');
    it('throws VALIDATION_FAILED for expired token');
    it('throws CONFLICT if already pending deletion');
    it('sets 30-day deletion schedule');
    it('clears confirmation token after use');
    it('creates deletion request record');
    it('writes audit event');
    it('returns deletesAt ISO string');
  });

  describe('cancelAccountDeletion()', () => {
    it('throws NOT_FOUND for missing user');
    it('throws CONFLICT when not pending deletion');
    it('resets deletion status to active');
    it('cancels deletion request record');
    it('writes audit event');
  });

  describe('resendDeletionEmail()', () => {
    it('throws VALIDATION_FAILED when no pending deletion');
    it('throws VALIDATION_FAILED when no active token');
    it('generates new token and updates expiry');
    it('queues new confirmation email');
  });

  describe('getSecurityEvents()', () => {
    it('filters by security actions and user');
    it('applies period filter (7d, 30d, 90d)');
    it('applies cursor pagination with before parameter');
    it('returns hasMore when results exceed limit');
  });
});
```

#### 2. Create DeletionStatusGuard test
**File**: `apps/api/src/auth/guards/deletion-status.guard.test.ts` (new)

```typescript
describe('DeletionStatusGuard', () => {
  it('allows all requests when user status is active');
  it('allows GET requests when status is pending_deletion');
  it('blocks POST/PUT/PATCH/DELETE when status is pending_deletion');
  it('allows request when no userId in request (unauthenticated)');
  it('allows request when user not found in DB (defaults active)');
  it('caches status for 30 seconds');
  it('refreshes cache after TTL expires');
  it('bypasses for @Public() endpoints');
  it('bypasses for @SkipDeletionCheck() endpoints');
});
```

### Tests (TDD):

#### Unit Tests:
- `AccountService`: All CRUD lifecycle methods with mocked DB and email queue
- `DeletionStatusGuard`: All HTTP method combinations, cache behavior, decorator bypasses

### Success Criteria:

#### Automated Verification:
- [ ] `account.service.test.ts` passes with >90% coverage
- [ ] `deletion-status.guard.test.ts` passes with >90% coverage
- [ ] Token validation follows QR-007 (hex format check)

---

## Phase 5: System Module + Common Services Tests (P2)

### Overview
Add test coverage for retry logic, failed operations tracking, audit persistence, storage operations, and Redis state management.

### Implementation:

#### 1. Create OperationsRetryService test
**File**: `apps/api/src/modules/system/operations-retry.service.test.ts` (new)

```typescript
describe('OperationsRetryService', () => {
  describe('retry()', () => {
    it('claims operation with atomic update (increment retryCount)');
    it('returns not_found when operation does not exist');
    it('returns not_retryable when status is not open or not retryable');
    it('returns max_retries_exceeded and marks expired at limit (3)');
    it('executes set_commit_status retry with context params');
    it('executes pr_comment retry with context params');
    it('executes send_alert_email retry with dynamic import');
    it('returns success:true and resolves operation on success');
    it('writes audit event on successful retry');
    it('returns retry_failed and writes audit event on failure');
    it('handles limit_reached and auto_recovery as no-ops');
    it('throws for unsupported operation types');
  });

  describe('executeRetry()', () => {
    it('throws when sha/repo missing for commit_status');
    it('throws when body/repo/prNumber missing for pr_comment');
    it('throws when recipientEmail/subject missing for email');
  });
});
```

#### 2. Create FailedOperationsService test
**File**: `apps/api/src/modules/system/failed-operations.service.test.ts` (new)

```typescript
describe('FailedOperationsService', () => {
  describe('record()', () => {
    it('inserts failed operation with all fields');
    it('catches and logs DB errors without throwing');
    it('defaults retryable to yes and detail to null');
  });

  describe('listByOrg()', () => {
    it('returns operations ordered by createdAt desc');
    it('filters by status when provided');
    it('limits to 50 by default');
  });

  describe('getAggregated()', () => {
    it('groups open operations by category and severity');
    it('returns count and latest timestamp per group');
    it('limits to 20 groups');
  });

  describe('resolve()', () => {
    it('sets status to resolved for retry resolution');
    it('sets status to dismissed for dismiss resolution');
    it('only resolves open operations');
    it('returns null when operation not found or already resolved');
  });

  describe('markExpired()', () => {
    it('sets retryable to expired');
  });

  describe('countOpen()', () => {
    it('returns count of open operations for org');
  });
});
```

#### 3. Create AuditWriterService test
**File**: `apps/api/src/common/services/audit-writer.service.test.ts` (new)

```typescript
describe('AuditWriterService', () => {
  describe('write()', () => {
    it('inserts audit event on first attempt');
    it('retries on failure with exponential backoff (1s, 2s)');
    it('writes to dead letter after 3 failed attempts (0, 1, 2)');
    it('logs error level on final failure');
    it('logs warn level on retryable failure');
  });

  describe('writeToDeadLetter()', () => {
    it('inserts to failedAuditEvents with payload and error');
    it('logs fatal when dead letter write also fails');
  });
});
```

#### 4. Create StorageService test
**File**: `apps/api/src/common/services/storage.service.test.ts` (new)

```typescript
describe('StorageService', () => {
  describe('validateAvatarKey()', () => {
    it('accepts valid avatar key format (avatars/{uuid}/{timestamp}.webp)');
    it('rejects key not matching org prefix');
    it('rejects key with invalid extension');
    it('rejects key with path traversal');
  });

  describe('validateExportKey()', () => {
    it('accepts valid export key format');
    it('rejects key not matching org prefix');
  });

  describe('generateUploadUrl()', () => {
    it('generates presigned URL with 300s expiry');
    it('passes correct bucket and content type');
  });

  describe('listObjects()', () => {
    it('paginates through all objects using continuation token');
    it('returns empty array when no objects');
  });

  describe('extractKeyFromUrl()', () => {
    it('extracts key from valid public URL');
    it('returns null for URLs not matching public base');
  });

  describe('uploadStream()', () => {
    it('uses 5MB part size for multipart upload');
  });
});
```

#### 5. Create SystemHealthService test
**File**: `apps/api/src/modules/system/system-health.service.test.ts` (new)

```typescript
describe('SystemHealthService', () => {
  describe('getHealthDetail()', () => {
    it('returns healthy when policy reliability >= 95%');
    it('returns degraded when policy reliability 80-94%');
    it('returns critical when policy reliability < 80%');
    it('returns healthy when reliability is null (no data)');
    it('returns degraded when rate limiter is in memory fallback mode');
    it('returns degraded when dedup store is in memory fallback mode');
    it('overall status is critical if any service is critical');
    it('overall status is degraded if any service is degraded');
  });

  describe('getCriticalAlerts()', () => {
    it('returns policy critical alert when reliability < 50%');
    it('returns empty alerts when reliability >= 50%');
    it('returns empty alerts when reliability is null');
  });
});
```

#### 6. Create RedisStateStore test
**File**: `apps/api/src/common/redis-state-store.test.ts` (new)

```typescript
describe('RedisStateStore', () => {
  describe('set()', () => {
    it('writes to both Redis and fallback');
    it('uses fallback only when redis is null');
    it('catches Redis SET failure and falls back to memory');
    it('evicts oldest entry when fallback exceeds 500');
  });

  describe('get()', () => {
    it('returns parsed JSON from Redis on success');
    it('deletes fallback when Redis returns null (TTL expired)');
    it('returns from fallback when Redis GET fails');
    it('returns null when fallback is expired');
    it('returns from fallback when redis is null');
  });

  describe('delete()', () => {
    it('deletes from both fallback and Redis');
    it('catches Redis DEL failure');
  });

  describe('clear()', () => {
    it('clears in-memory fallback');
  });

  describe('fallback TTL', () => {
    it('respects custom TTL for set entries');
    it('returns null after TTL expires');
  });

  describe('throttled logging', () => {
    it('logs fallback warning at most once per 60 seconds');
  });
});
```

### Tests (TDD):

#### Unit Tests:
- All services above with mocked DB chains and Redis client
- AuditWriter: mock timers for backoff delay testing
- RedisStateStore: mock IORedis with failure simulation

### Success Criteria:

#### Automated Verification:
- [ ] All 6 new test files pass (operations-retry, failed-operations, audit-writer, storage, system-health, redis-state-store)
- [ ] Combined coverage of system module >85%
- [ ] Storage service key validation is bullet-proof against path traversal

---

## Phase 6: Workers + Notification Processors Tests (P3)

### Overview
Add test coverage for all 5 background workers and 3 notification processors/listeners. Workers use BullMQ factory patterns.

### Implementation:

#### 1. Create log-retention.worker.test.ts
**File**: `apps/api/src/workers/log-retention.worker.test.ts` (new)

```typescript
describe('Log Retention Worker', () => {
  it('deletes executions older than 30 days for free orgs');
  it('deletes executions older than 90 days for paid orgs');
  it('processes in batches of 1000');
  it('continues batching until fewer than BATCH_SIZE deleted');
  it('skips deletion when no orgs match criteria');
  it('handles empty result from org query');
});
```

#### 2. Create rule-executor.worker.test.ts
**File**: `apps/api/src/workers/rule-executor.worker.test.ts` (new)

```typescript
describe('Rule Executor Worker', () => {
  it('finds rule by ID and delegates to executorService');
  it('returns early without error when rule not found');
  it('passes triggerData from job data to executeRule');
  it('logs error on execution failure');
});
```

#### 3. Create stale-execution-cleanup.worker.test.ts
**File**: `apps/api/src/workers/stale-execution-cleanup.worker.test.ts` (new)

```typescript
describe('Stale Execution Cleanup Worker', () => {
  it('marks executions older than 5 minutes as timeout');
  it('logs count when stale executions found');
  it('does not log when count is 0');
});
```

#### 4. Create webhook-processor.worker.test.ts
**File**: `apps/api/src/workers/webhook-processor.worker.test.ts` (new)

```typescript
describe('Webhook Processor', () => {
  it('creates idempotency key from ruleId:deliveryId');
  it('returns processed:true for new webhooks');
  it('returns processed:false for duplicate deliveries');
  it('enqueues rule execution job on new webhook');
  it('prevents duplicate rule executions');
});
```

#### 5. Create avatar-cleanup.worker.test.ts
**File**: `apps/api/src/workers/avatar-cleanup.worker.test.ts` (new)

```typescript
describe('Avatar Cleanup Worker', () => {
  it('returns null when storage not configured');
  it('lists all objects in avatars/ prefix');
  it('queries organizations for referenced avatar keys');
  it('deletes objects not referenced by any org');
  it('does not delete referenced avatars');
  it('handles orgs with null avatarUrl');
  it('logs count of deleted orphans');
});
```

#### 6. Create usage-limit.processor.test.ts
**File**: `apps/api/src/modules/notifications/usage-limit.processor.test.ts` (new)

```typescript
describe('UsageLimitProcessor', () => {
  describe('process()', () => {
    it('iterates orgs with cursor-based pagination');
    it('stops at 240s timeout and saves cursor');
    it('resumes from saved cursor on next run');
  });

  describe('checkOrgUsage()', () => {
    it('sends warning notification at 80% usage');
    it('sends danger notification at 90% usage');
    it('skips orgs with unlimited executions (-1)');
    it('suppresses duplicate notifications for 4 hours');
    it('includes upgrade tier in notification');
  });
});
```

#### 7. Create system-alert.listener.test.ts
**File**: `apps/api/src/modules/notifications/system-alert.listener.test.ts` (new)

```typescript
describe('SystemAlertListener', () => {
  describe('system.degraded event', () => {
    it('sends alert via queue with correct severity mapping');
    it('falls back to direct email when queue fails');
    it('records failed emails to FailedOperationsService');
    it('maps PR health failures to danger severity');
  });

  describe('system.recovered event', () => {
    it('sends recovery notification via queue');
  });
});
```

#### 8. Create gap-alert.listener.test.ts
**File**: `apps/api/src/modules/notifications/gap-alert.listener.test.ts` (new)

```typescript
describe('GapAlertListener', () => {
  describe('enforcement.gap.started', () => {
    it('sends warning with policy name and reason');
    it('uses 30-minute suppression window');
  });

  describe('enforcement.gap.ended', () => {
    it('sends warning severity when affected PRs > 0');
    it('sends success severity when no affected PRs');
    it('uses 5-minute suppression window');
    it('handles plural/singular PR text');
  });
});
```

### Tests (TDD):

#### Unit Tests:
- Workers: mock BullMQ Job interface, mock service dependencies
- Listeners: mock event handler invocation, verify notification payloads
- Processor: mock Redis cursor, verify timeout behavior with fake timers

### Success Criteria:

#### Automated Verification:
- [ ] All 8 new test files pass
- [ ] Worker test coverage >80% per file
- [ ] Notification processor/listener coverage >85%

---

## Phase 7: Remaining Coverage Gaps + Integration Tests (P3)

### Overview
Cover the remaining items from issue #369: ScheduleGuardService, team undoTransfer, org-scan cancelScan/checkScanPermissions, PR health processors, and the `pr-health.controller.ts:getDigestStatus` direct DB query.

### Implementation:

#### 1. Create ScheduleGuardService test
**File**: `apps/api/src/modules/engine/schedule-guard.service.test.ts` (new)

```typescript
describe('ScheduleGuardService', () => {
  describe('evaluate()', () => {
    it('returns allowed:true when rule has no scheduleGuard');
    it('fetches business hours schedule and timezone for org');
    it('checks freeze window when excludeFreezeWindows is true');
    it('skips freeze check when excludeFreezeWindows is false');
    it('passes current time to evaluateScheduleGuard');
    it('returns not allowed with reason when outside business hours');
    it('returns not allowed with freeze window name when frozen');
    it('handles timezone correctly (verifies Date passed matches org timezone context)');
  });
});
```

#### 2. Add undoTransfer tests to team service
**File**: `apps/api/src/modules/team/team.service.test.ts` (extend or new)

```typescript
describe('TeamService.undoTransfer()', () => {
  it('throws NOT_FOUND for invalid undo token');
  it('throws CONFLICT when transfer already undone');
  it('throws GONE when undo window expired (including grace)');
  it('applies accumulated lockout grace period to expiry');
  it('atomically reverses roles in transaction (owner↔admin)');
  it('clears membership cache for both users');
  it('sends notification to both original and new owner');
  it('updates billing customer email to original owner');
  it('writes audit event with transfer metadata');
  it('returns success:true with org name and blocked attempts count');
});
```

#### 3. Add org-scan edge case tests
**File**: `apps/api/src/modules/integrations/org-scan.service.test.ts` (extend or new)

```typescript
describe('OrgScanService', () => {
  describe('cancelScan()', () => {
    it('adds orgId to cancelledScans set');
    it('returns false when no scan is running');
    it('cleans up scan state after cancellation');
  });

  describe('checkScanPermissions()', () => {
    it('returns true when GitHub integration connected with repo scope');
    it('returns false when integration not connected');
    it('handles API errors gracefully');
  });
});
```

#### 4. Create PR Health Recovery processor test
**File**: `apps/api/src/modules/pr-health/pr-health-recovery.processor.test.ts` (new)

```typescript
describe('PrHealthRecoveryProcessor', () => {
  it('fetches degraded orgs and attempts recovery on each');
  it('logs success for recovered orgs');
  it('handles max_attempts_reached without recording failure');
  it('records unexpected errors to FailedOperationsService with critical severity');
  it('continues processing remaining orgs after one failure');
});
```

#### 5. Create PR Health Controller getDigestStatus test
**File**: `apps/api/src/modules/pr-health/pr-health.controller.test.ts` (new or extend)

```typescript
describe('PrHealthController.getDigestStatus()', () => {
  it('returns digest status for valid org');
  it('returns last sent timestamp and next scheduled time');
  it('handles org with no digest history');
  it('validates orgId ownership before returning');
});
```

#### 6. Create Deploy Health Check processor test
**File**: `apps/api/src/modules/pr-health/deploy-health-check.processor.test.ts` (new)

```typescript
describe('DeployHealthCheckProcessor', () => {
  it('skips when health URL no longer configured');
  it('marks success when health check passes');
  it('re-enqueues with delay on failure when attempts remain');
  it('sends Slack alert after max attempts exceeded');
  it('does not send Slack alert when no channel configured');
  it('includes deploy details in Slack message (repo, commit, author)');
});
```

### Tests (TDD):

#### Unit Tests:
- ScheduleGuardService: mock BusinessHoursService and FreezeWindowService
- TeamService.undoTransfer: mock transactional DB, verify role reversal
- OrgScanService: mock RedisStateStore and IntegrationsService
- PR Health processors: mock service dependencies and Queue

### Success Criteria:

#### Automated Verification:
- [ ] All new test files pass (schedule-guard, team undoTransfer, org-scan, pr-health-recovery, pr-health-controller getDigestStatus, deploy-health-check)
- [ ] Schedule guard covers timezone edge cases
- [ ] undoTransfer covers grace period calculation
- [ ] getDigestStatus direct DB query is tested with ownership validation
- [ ] Full test suite passes: `pnpm --filter @tinyops/api test`

---

## Testing Strategy

Tests follow **TDD** — written alongside implementation in each phase. Pattern reference:

**DB Mocking** (from `rules.service.test.ts`):
```typescript
const chain = () => {
  const handler: ProxyHandler<() => void> = {
    get: (_t, prop) => {
      if (prop === 'then') return (resolve: (v: unknown) => void) => Promise.resolve(queryResults[queryIndex++] ?? []).then(resolve);
      return () => new Proxy(() => {}, handler);
    },
    apply: () => new Proxy(() => {}, handler),
  };
  return new Proxy(() => {}, handler);
};
```

**Service Mocking**: Constructor DI with `vi.fn()` mocks cast via `as never`.

**BullMQ Worker Testing**: Mock the `Job` interface, invoke processor method directly:
```typescript
const job = { data: { ... }, id: 'job-1' } as Job<T>;
await processor.process(job);
```

**Timer Testing** (for backoff, TTL):
```typescript
vi.useFakeTimers();
// ... trigger action
vi.advanceTimersByTime(2000);
// ... assert retry happened
vi.useRealTimers();
```

---

## Performance Considerations

- **Test execution time**: Each test file should complete in <5s. Use `vi.useFakeTimers()` for delay-heavy services (AuditWriter backoff, worker schedules)
- **No real I/O**: All tests mock Redis, S3, and database. No network calls.
- **Parallel execution**: Vitest runs test files in parallel by default. No shared mutable state between files.

---

## Quality Rules Compliance

| Rule | Relevant? | How Satisfied |
|------|-----------|---------------|
| QR-001: No sequential loop updates | No | Tests don't introduce DB loops |
| QR-002: All queries must have limits | No | Tests don't add new queries |
| QR-003: No raw parseInt | No | No parseInt in test code |
| QR-004: JSONB typed access | No | Not applicable to tests |
| QR-005: Rate limiting fails closed | **Yes** | Phase 2 fixes condition evaluation to fail-closed (matches this rule's spirit) |
| QR-006: Dedup respects TTL | No | Tested but not changed |
| QR-007: Token format validation | **Yes** | Phase 4 tests verify hex format check in account deletion token flow |
| QR-009: Fire-and-forget error logging | **Yes** | Phase 3 tests verify executor catches notification errors and logs at error level |
| QR-010: Loops/waits have timeouts | **Yes** | Phase 6 tests verify usage-limit processor 240s timeout |
| QR-011: DB commit before side-effects | No | Not introducing new flows |
| QR-012: No hardcoded enum strings | No | Tests may use string literals for assertions (acceptable in test code) |
| QR-013: Centralized config | No | Tests use vi.stubEnv, not modifying production config |

---

## Migration Notes

- **No database migrations required** — this is test coverage + 1 behavior fix
- **Breaking behavior change (Phase 2)**: `evaluateGroup()` now fails-closed on unavailable data. Any policy that previously "passed" due to unavailable data will now "fail". This is the correct/safe behavior per #362, but verify no downstream code depends on the old pass-through behavior.
- **Backward compatibility**: The `dataUnavailable: true` flag on results is already in the type definition — no type changes needed.

---

## References

- Original ticket: GitHub issue #369
- Related issue: #362 (Policy conditions fail OPEN when data is unavailable)
- Audit baseline: `docs/context/audit-baseline.md`
- Quality rules: `docs/context/quality-rules.md`
- Test config: `apps/api/vitest.config.ts`
- Example test pattern: `apps/api/src/modules/rules/rules.service.test.ts`
- Example test pattern: `apps/api/src/modules/policies/enforcement.service.test.ts`
