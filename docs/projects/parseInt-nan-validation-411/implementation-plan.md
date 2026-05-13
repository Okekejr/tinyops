## AI Context Summary

- **Purpose**: Fix parseInt NaN propagation in stripe-webhook and approvals services, add structured logging, Redis health validation endpoint, and frontend graceful handling
- **Use When**: Implementing issue #411 — runtime parseInt safety for Redis-sourced strings
- **Key Components**: StripeWebhookService, ApprovalsService, SystemHealthController, frontend approval resend UI
- **Critical Dependencies**: Redis (ioredis), pino logger, existing health check infrastructure
- **Common Patterns**: `Number.isNaN(parsed) ? defaultValue : parsed`, structured pino logging `log.warn({context}, 'message')`
- **Related Files**: `apps/api/src/modules/billing/stripe-webhook.service.ts`, `apps/api/src/modules/approvals/approvals.service.ts`, `apps/api/src/modules/system/system-health.controller.ts`, `apps/web/src/lib/api-client.ts`

# parseInt NaN Validation (Issue #411) Implementation Plan

## Skills To Be Used

- **manage-tests**: Use when implementing test files in Phase 1 and Phase 3

## Overview

Multiple `parseInt()` calls on Redis-sourced strings lack NaN validation (QR-003 violation). If Redis returns corrupted data, NaN silently propagates into Date arithmetic and counter logic — breaking Stripe webhook dedup, org-level event ordering, and approval resend suppression. This plan fixes all three call sites, adds structured logging for observability, adds a Redis data integrity check to the existing health endpoint, and ensures the frontend handles null `retryAfter` gracefully.

## Current State Analysis

### Key Discoveries:
- `stripe-webhook.service.ts:282` — `getFallbackCount()` returns `count ? parseInt(count, 10) : 0`. Truthy check passes for non-numeric strings like `"error"`, resulting in NaN
- `stripe-webhook.service.ts:293` — `getLastProcessedAt()` returns `ts ? parseInt(ts, 10) : null`. Same truthy-but-non-numeric problem
- `approvals.service.ts:879` — `parseInt(existing)` missing radix parameter AND no NaN check. Creates Invalid Date when existing is non-numeric, returning garbage `retryAfter` to client
- Logger is module-level pino child: `const log = rootLogger.child({ service: '...' })`
- Redis is injected as `@Inject('REDIS') private readonly redis: IORedis | null`
- Existing health check at `/api/system/health` already checks Redis connectivity and dedup mode
- Frontend `resendApprovalNotification` types `retryAfter` as `string | undefined` — no validation of the ISO string
- The unsubscribe page at `apps/web/src/app/unsubscribe/[token]/page.tsx:99` already uses the correct pattern: `Number.isNaN(parsed) ? 60 : parsed`

## What We're NOT Doing

- Refactoring all Redis access patterns across the codebase (separate audit item — e.g., `processor-heartbeat.service.ts:43` has the same truthy-but-non-numeric vulnerability, but its consequence is a false "not stale" reading, not data corruption or user-facing garbage. The controller's `getOpsHealth()` at line 116 already guards against NaN for the same value at the display layer.)
- Adding Zod coercion — using lightweight `Number.isNaN` guard instead (simpler, no new dependency in these modules)
- Changing the 4-hour suppression window TTL logic
- Modifying the Stripe webhook processing flow beyond the NaN fix
- Fixing the pre-existing `sentAt: ''` empty string footgun (separate ticket)
- Fixing the pre-existing frontend "waiting for first sync event" UX when `lastProcessedAt` is null (this state already exists for "Redis not configured" — a null fallback from corruption produces the same benign UI state, not a crash)

## Implementation Approach

Surgical fixes at each call site with structured warning logs, followed by a Redis data integrity probe in the existing health endpoint, and frontend graceful handling. No new files except tests.

**Pattern choice:** We use `parseInt(value, 10)` + `Number.isNaN()` consistently (not `Number(value)`). The existing `system-health.controller.ts:116` uses `Number(workerLastBeat)` for its own check — that's fine for that context (it handles floats too), but for Redis-stored integer counters and timestamps, `parseInt` with explicit radix 10 is the correct semantic choice and matches the existing code being fixed.

---

## Phase 1: Backend parseInt Fixes + Structured Logging

### Overview
Fix all three `parseInt` call sites with NaN validation and add structured warning logs when corruption is detected.

### Implementation:

#### 1. StripeWebhookService — getFallbackCount
**File**: `apps/api/src/modules/billing/stripe-webhook.service.ts`
**Lines**: 278-286

**Current:**
```typescript
async getFallbackCount(): Promise<number> {
  if (!this.redis) return 0;
  try {
    const count = await this.redis.get(FALLBACK_COUNT_KEY);
    return count ? parseInt(count, 10) : 0;
  } catch {
    return 0;
  }
}
```

**Change to:**
```typescript
async getFallbackCount(): Promise<number> {
  if (!this.redis) return 0;
  try {
    const count = await this.redis.get(FALLBACK_COUNT_KEY);
    if (!count) return 0;
    const parsed = parseInt(count, 10);
    if (Number.isNaN(parsed)) {
      log.warn({ key: FALLBACK_COUNT_KEY, raw: count }, 'Redis returned non-numeric value for fallback count');
      return 0;
    }
    return parsed;
  } catch {
    return 0;
  }
}
```

#### 2. StripeWebhookService — getLastProcessedAt
**File**: `apps/api/src/modules/billing/stripe-webhook.service.ts`
**Lines**: 288-297

**Current:**
```typescript
async getLastProcessedAt(orgId: string): Promise<{ lastProcessedAt: number | null }> {
  if (!this.redis) return { lastProcessedAt: null };
  try {
    const ts = await this.redis.get(`${LAST_PROCESSED_KEY_PREFIX}${orgId}`);
    return { lastProcessedAt: ts ? parseInt(ts, 10) : null };
  } catch {
    return { lastProcessedAt: null };
  }
}
```

**Change to:**
```typescript
async getLastProcessedAt(orgId: string): Promise<{ lastProcessedAt: number | null }> {
  if (!this.redis) return { lastProcessedAt: null };
  try {
    const ts = await this.redis.get(`${LAST_PROCESSED_KEY_PREFIX}${orgId}`);
    if (!ts) return { lastProcessedAt: null };
    const parsed = parseInt(ts, 10);
    if (Number.isNaN(parsed)) {
      log.warn({ key: `${LAST_PROCESSED_KEY_PREFIX}${orgId}`, raw: ts }, 'Redis returned non-numeric value for lastProcessedAt');
      return { lastProcessedAt: null };
    }
    return { lastProcessedAt: parsed };
  } catch {
    return { lastProcessedAt: null };
  }
}
```

#### 3. ApprovalsService — resendNotification suppression check
**File**: `apps/api/src/modules/approvals/approvals.service.ts`
**Line**: 879

**Current:**
```typescript
const retryAfter = new Date(parseInt(existing) + 4 * 60 * 60 * 1000).toISOString();
```

**Change to:**
```typescript
const parsed = parseInt(existing, 10);
if (Number.isNaN(parsed)) {
  log.warn({ key: suppressionKey, raw: existing }, 'Redis returned non-numeric value for resend suppression timestamp');
  return { delivered: 0, failed: 0, sentAt: '', suppressed: true, retryAfter: null };
}
const retryAfter = new Date(parsed + 4 * 60 * 60 * 1000).toISOString();
```

Note: This changes `retryAfter` from always being a string to potentially being `null`. The return type must be updated:
```typescript
retryAfter?: string | null;
```

**Pre-existing concern (not in scope):** The `sentAt: ''` empty string in the suppressed response (line 880) is a pre-existing pattern — passing it to `new Date('')` produces Invalid Date. This exists on the non-corrupted path too. It is NOT introduced by this fix and is out of scope. If addressed, it would be a separate ticket.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `stripe-webhook.service.spec.ts`:
  - `getFallbackCount` returns 0 when Redis value is non-numeric string (e.g., "error")
  - `getFallbackCount` returns correct number when Redis value is valid (e.g., "5")
  - `getFallbackCount` returns 0 when Redis value is null
  - `getLastProcessedAt` returns null when Redis value is non-numeric string
  - `getLastProcessedAt` returns correct timestamp when Redis value is valid
  - `getLastProcessedAt` returns null when Redis value is null
  - Verify `log.warn` is called with structured context when NaN detected
  - Verify `log.warn` message string contains `'Redis returned non-numeric value'` (matches alert rule pattern)

- `approvals.service.spec.ts`:
  - `resendNotification` returns `retryAfter: null` when Redis value is non-numeric
  - `resendNotification` returns valid ISO string when Redis value is valid timestamp
  - `resendNotification` handles hex-prefixed string correctly (e.g., `"0x1A"` — parseInt with radix 10 returns 0, not 26)
  - Verify `log.warn` is called with structured context when NaN detected
  - Verify `log.warn` message string is exactly `'Redis returned non-numeric value for resend suppression timestamp'` (matches alert rule pattern)

### Success Criteria:

#### Automated Verification:
- [x] All new unit tests pass
- [x] TypeScript compilation passes (`pnpm --filter @tinyops/api tsc --noEmit`)
- [x] Linting passes (`pnpm --filter @tinyops/api lint`)

#### Manual Verification:
- [ ] Set a Redis key to "error" manually, verify fallback behavior
- [ ] Confirm warning log appears in structured JSON format

---

## Phase 2: Frontend Graceful Handling of null retryAfter

### Overview
Ensure the frontend handles `retryAfter: null` from the approval resend endpoint without crashing or showing garbage.

### Implementation:

#### 1. Update API Client Type
**File**: `apps/web/src/lib/api-client.ts`
**Line**: 875

**Current:**
```typescript
request<{ delivered: number; failed: number; failedRecipients?: string[]; sentAt: string; suppressed?: boolean; retryAfter?: string }>
```

**Change to:**
```typescript
request<{ delivered: number; failed: number; failedRecipients?: string[]; sentAt: string; suppressed?: boolean; retryAfter?: string | null }>
```

#### 2. Frontend Consumer Status (Verified)
**No component currently calls `resendApprovalNotification`.** The function is defined in `api-client.ts:874` but no `.tsx` file imports or invokes it (confirmed via codebase grep). The type change alone is sufficient — when a component is built to use this endpoint in the future, TypeScript will enforce null-checking on `retryAfter`.

**Pattern for future consumers** (to be applied when the approval resend UI is built):
```typescript
const retryDisplay = result.retryAfter
  ? new Date(result.retryAfter).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  : null;

{result.suppressed && (
  <p className="text-sm text-content-secondary">
    {retryDisplay
      ? `You can resend again after ${retryDisplay}`
      : 'Try again in a few hours'}
  </p>
)}
```

Note: The fallback message says "Try again in a few hours" (not vague "later") because the suppression window is a known 4-hour TTL.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- Verify type compilation with `retryAfter: null` — TypeScript catches any unsafe access

### Success Criteria:

#### Automated Verification:
- [x] TypeScript compilation passes across all packages
- [x] No unsafe `.toISOString()` or `new Date(retryAfter)` calls without null checks

#### Manual Verification:
- [ ] Call `POST /api/approvals/{id}/resend-notification` with corrupted Redis data — API response returns `retryAfter: null` (not `"Invalid Date"`)
- [ ] Verify TypeScript compilation enforces null-check on `retryAfter` for any future consumer

---

## Phase 3: Redis Data Integrity Health Check

### Overview
Add a Redis data integrity probe to the existing `/api/system/health` endpoint that validates numeric keys aren't corrupted.

### Implementation:

#### 1. Update shared types FIRST (prerequisite for type safety)
**File**: `packages/shared/src/types/system-health.ts`

Add to `SystemHealthResponse` (before implementing the method, so TypeScript enforces correctness):
```typescript
redisDataIntegrity?: {
  status: 'healthy' | 'degraded';
  corruptedKeys: string[];
};
```

Note: Marked as optional (`?`) for backwards-compatible API response — older clients won't break if they don't expect this field.

#### 2. Add Redis injection and integrity check to SystemHealthService
**File**: `apps/api/src/modules/system/system-health.service.ts`

The `SystemHealthService` is the correct home for health-aggregation logic (keeps controller thin). It currently lacks Redis, so we inject it:

Update existing imports (merge `Inject` into the existing `@nestjs/common` import):
```typescript
// Change: import { Injectable, OnModuleInit } from '@nestjs/common';
// To:
import { Inject, Injectable, OnModuleInit } from '@nestjs/common';
import type IORedis from 'ioredis';
```

Add `@Inject('REDIS')` to the existing constructor (parameter order is irrelevant for NestJS DI):
```typescript
constructor(
  @Inject('REDIS') private readonly redis: IORedis | null,
  private readonly policiesService: PoliciesService,
  private readonly rateLimiter: WebhookRateLimiter,
  private readonly eventEmitter: EventEmitter2,
) {}
```

Add the method:
```typescript
// Mirrors billing.constants FALLBACK_COUNT_KEY — inlined to avoid cross-module dependency
private static readonly NUMERIC_KEYS_TO_VALIDATE = ['stripe-webhook:fallback-count'];

async checkRedisDataIntegrity(): Promise<{
  status: 'healthy' | 'degraded';
  corruptedKeys: string[];
}> {
  if (!this.redis) return { status: 'healthy', corruptedKeys: [] };

  const corruptedKeys: string[] = [];
  // Only check global singleton keys — per-org keys (LAST_PROCESSED_KEY_PREFIX) cannot be
  // enumerated without SCAN (unbounded). Per-org corruption is caught at read-time by the
  // Phase 1 NaN guards and logged.

  for (const key of SystemHealthService.NUMERIC_KEYS_TO_VALIDATE) {
    try {
      const value = await this.redis.get(key);
      if (value !== null && Number.isNaN(parseInt(value, 10))) {
        corruptedKeys.push(key);
      }
    } catch {
      // Redis connectivity issues handled by separate checkRedis() in controller
    }
  }

  return {
    status: corruptedKeys.length > 0 ? 'degraded' : 'healthy',
    corruptedKeys,
  };
}
```

**Architecture note:** The controller's existing `checkRedis()` private method checks *connectivity*. This service method checks *data integrity* — a different concern that belongs with the other health-aggregation logic in `SystemHealthService`. This also avoids making the controller (already 244 lines) fatter. The key string is inlined (not imported from billing module) to avoid cross-module coupling — if the billing module renames the constant, this key still points at the correct Redis key.

#### 3. Expose in health endpoint response
**File**: `apps/api/src/modules/system/system-health.controller.ts`

Modify the existing `getHealth()` method to call the service:

```typescript
const [redisStatus, dbStatus, dataIntegrity] = await Promise.all([
  this.checkRedis(),
  this.checkDatabase(),
  this.systemHealthService.checkRedisDataIntegrity(),
]);

return {
  // ...existing fields
  redisDataIntegrity: dataIntegrity,
};
```

No new imports needed in the controller — it already has `SystemHealthService` injected.

#### 4. Update SystemHealth module providers
**File**: `apps/api/src/modules/system/system.module.ts` (or wherever the module is defined)

Ensure the `'REDIS'` provider is available to `SystemHealthService`. Since `RedisModule` is `@Global()`, the provider is already available to all modules — adding it to the service constructor requires no module changes.

#### 5. Frontend Health UI Surfacing
**File**: The existing frontend health dashboard already consumes `SystemHealthResponse`. Since `redisDataIntegrity` is a new optional field, the frontend will simply not render it until a UI card is added. This is acceptable because:
- Admins can see the field in raw API responses (browser devtools, admin API calls)
- The Phase 1 `log.warn` provides immediate alerting for ops
- A dedicated UI card for Redis data integrity can be added as a follow-up polish item (not blocking this fix)

If the frontend health page iterates over response fields dynamically, it will automatically pick up the new field. If it uses explicit field mapping, no crash will occur because the field is optional.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `system-health.service.spec.ts`:
  - `checkRedisDataIntegrity` returns `healthy` when all keys are valid numbers
  - `checkRedisDataIntegrity` returns `degraded` with key list when a key contains non-numeric value
  - `checkRedisDataIntegrity` returns `healthy` when Redis is null (not configured)
  - Does not throw when Redis GET fails

#### Integration Tests:
- `GET /api/system/health` includes `redisDataIntegrity` field
- Response degrades gracefully when Redis has corrupted keys

### Success Criteria:

#### Automated Verification:
- [x] All tests pass
- [x] TypeScript compilation passes
- [x] Shared types are consistent

#### Manual Verification:
- [ ] Set a test Redis key to "garbage", call `/api/system/health`, verify `redisDataIntegrity.status === 'degraded'`
- [ ] Verify no performance regression (health endpoint still responds < 500ms)

---

## Phase 4: Alert Rule Documentation

### Overview
The project does not use `@sentry/node`. Alerting relies on structured pino logs. This phase documents the log-based alert rule pattern for the ops team. No code changes — purely documentation.

### Implementation:

#### 1. Create alert rule documentation
**File**: `docs/projects/parseInt-nan-validation-411/alert-rule.md`

```markdown
## Redis Data Integrity Alert

**Log pattern to match:**
- Level: `warn`
- Message contains: `Redis returned non-numeric value`
- Fields present: `key`, `raw`

**Recommended alert configuration:**
- Trigger: >= 3 occurrences in 5 minutes
- Severity: warning
- Action: notify #ops-alerts channel
- Runbook: Check the Redis key reported in `key` field, inspect raw value, flush if corrupted
```

### Success Criteria:

#### Automated Verification:
- [x] Alert rule documentation file exists
- [x] Phase 1 tests already verify log.warn includes `key`, `raw` fields and the exact message string `"Redis returned non-numeric value"`

#### Manual Verification:
- [ ] N/A — documentation-only phase

---

## Testing Strategy

Tests are **not** optional or a trailing follow-up. The preferred approach is **TDD**:
- Write tests alongside or before implementation, not after
- Each phase above includes its own test specifications
- A phase is not complete until its tests are written and passing
- Use the `manage-tests` skill (planning mode) when specifying tests for each phase

Key test files to create (verified: no existing spec files in these directories):
- `apps/api/src/modules/billing/stripe-webhook.service.spec.ts` (new file)
- `apps/api/src/modules/approvals/approvals.service.spec.ts` (new file)
- `apps/api/src/modules/system/system-health.service.spec.ts` (new file — integrity check is on service)

## Performance Considerations

- The NaN check (`Number.isNaN`) is O(1) — zero performance impact
- Health endpoint integrity check adds 1 Redis GET per checked key — negligible given existing Redis calls in the endpoint
- No new network calls, no new database queries
- Structured pino logs are buffered and async — no request latency impact

## Quality Rules Compliance (REQUIRED)

| Rule | Relevant? | How Satisfied |
|------|-----------|---------------|
| QR-001: No sequential loop updates | No | N/A — no loops |
| QR-002: All queries must have limits | No | N/A — no new queries |
| QR-003: No raw parseInt | **Yes** | All three call sites now validate with `Number.isNaN` and fall back to safe defaults |
| QR-004: JSONB columns must have typed access | No | N/A — no JSONB |
| QR-005: Rate limiting must fail closed | No | N/A — not touching rate limiting |
| QR-006: Dedup/idempotency must respect TTL | No | N/A — not modifying TTL logic |
| QR-007: Token validation must check format | No | N/A |
| QR-008: Public endpoints must have rate limiting | No | N/A — health endpoint is admin-only |
| QR-009: Fire-and-forget must have error-level logging | No | N/A |
| QR-010: Loops/waits must have timeouts | No | N/A |
| QR-011: DB commit must not precede fallible side-effects | No | N/A |
| QR-012: No hardcoded string literals for enum-like values | No | N/A |
| QR-013: Use centralized config | No | N/A |
| QR-014: Never conflate distinct states | No | N/A |
| QR-015: Bulk-load before loop | No | N/A |

## Changelog

**Include entry:** Yes
**Reason:** Fixes a silent data corruption bug that can cause duplicate billing events and garbage API responses — users would notice the symptoms
**Category:** fix
**Draft title:** "Fixed silent data corruption in billing webhooks and approval notifications"
**Draft summary:** "Added runtime validation for Redis-sourced values in Stripe webhook dedup and approval resend flows, preventing NaN propagation that could cause duplicate event processing or invalid retry timestamps."

## Migration Notes

No database migrations required.

**API Response Contract Change:** The `retryAfter` field on the approval resend endpoint changes from `string | undefined` to `string | null | undefined`. This is a minor contract change:
- JSON serialization: `null` is a valid JSON value, so `{"retryAfter": null}` is well-formed
- Existing consumers: No component currently consumes this field (verified). Future consumers will be typed correctly.
- Backwards compatibility: Any client that checks `if (response.retryAfter)` already handles both `undefined` and `null` (both are falsy). Only clients using strict `=== undefined` checks would break — but no such client exists.

This is safe to ship without a versioned API change.

## References

- Original ticket: GitHub Issue #411
- Quality rule: QR-003 (docs/context/quality-rules.md)
- Existing correct pattern: `apps/web/src/app/unsubscribe/[token]/page.tsx:99`
- Related health infrastructure: `apps/api/src/modules/system/system-health.controller.ts`
- Pino logging convention: `log.warn({ contextObj }, 'message string')`
