## AI Context Summary

- **Purpose**: Consolidate duplicated Redis throttle logic, Stripe metadata extraction, inconsistent logging, hardcoded constants, and custom regex into shared utilities with zero behavior change
- **Use When**: Implementing issue #417 — cross-module pattern consolidation
- **Key Components**: Throttle guards (7 files), stripe-webhook.service, timing constants, override-schema
- **Critical Dependencies**: Redis key format stability, Stripe event routing correctness, TIME_MS constants
- **Common Patterns**: Lua INCR script, BoundedMap fallback, child logger, AppException rate-limit shape
- **Related Files**: `docs/context/quality-rules.md`, `docs/context/audit-baseline.md`

# Cross-Module Pattern Consolidation — Implementation Plan

## Skills To Be Used

- **manage-tests**: Phases 1-2 (behavioral contract tests written before implementation)

## Overview

Extract duplicated logic into shared utilities, standardize logging patterns across all 7 throttle guards, replace hardcoded time values with `TIME_MS` constants, and switch from custom UUID regex to `z.string().uuid()`. This is a **code-organization refactor with zero behavior change**.

### Behavioral Contract

> Rate limit thresholds, Redis key formats, Stripe event routing logic, error messages, and validation acceptance criteria MUST NOT change. Any behavior change is a separate issue and a bug.

## Current State Analysis

### Throttle Guards (7 total)

| Guard | Redis Pattern | Logger | Key Format | Limits | Fallback Logging |
|-------|--------------|--------|------------|--------|-----------------|
| integrations-public | Lua INCR_SCRIPT | child logger | `throttle:integrations-public:{ip}` | 60/60s | Yes |
| preview-check | Lua INCR_SCRIPT | child logger | `throttle:preview-check:{userId}` | 10/60s | Yes |
| resend-webhook | Lua INCR_SCRIPT | child logger | `throttle:resend-webhook:{ip}` | 100/60s | Yes |
| transfer-undo | Lua INCR_SCRIPT + GRACE | child logger | `throttle:transfer-undo:{hash}:{ip}` | tiered | Yes |
| account-deletion | raw incr/expire | module logger | `throttle:confirm-deletion:{ip}` | 5/3600s | Yes |
| simple-throttle | raw incr/expire | **NONE** | `throttle:slug-check:{userId\|ip}` | 10/60s | **NO** |
| unsubscribe | raw incr/expire | module logger | `throttle:unsubscribe:{hash}:{ip}` | 20/60s | Yes |

### Key Discoveries

- **4 guards** copy the identical Lua INCR_SCRIPT (integrations-public, preview-check, resend-webhook, transfer-undo)
- **simple-throttle** has NO logging in Redis failure path — violates observability standards
- **3 different error messages** across guards for the same error type
- `TIME_MS` only defines `ONE_DAY` — hardcoded hour/minute values exist elsewhere
- `override-schema.ts` UUID regex accepts all UUID formats (v1-v8); `z.string().uuid()` is equivalent for RFC 4122

### Stripe Webhook Service

- `extractOrgId()` at lines 143-150: safely extracts `event.data.object.metadata.orgId`
- Lines 219-223 in `updateLastProcessedAt()`: duplicates the same extraction inline
- Comprehensive test suite exists (395 lines) covering both paths
- Dedup uses `stripe-webhook:dedup:{eventId}` key with 72h TTL

## What We're NOT Doing

- Changing rate limit thresholds or windows
- Changing Redis key formats
- Changing error messages (except normalizing per UX review — tracked separately if desired)
- Changing Stripe event routing behavior
- Changing dedup TTLs or mechanisms
- Refactoring `transfer-undo-throttle.guard.ts` GRACE_SCRIPT (unique to that guard)
- Adding new rate limiting to endpoints (tracked in #335)
- Fixing the simple-throttle non-atomic incr/expire race condition (separate concern)

---

## Phase 1: Behavioral Contract Tests (TDD — write FIRST)

### Overview

Write tests that assert the exact current behavior before any refactoring. These tests become the safety net — if any test breaks during refactoring, the behavioral contract is violated.

### Implementation

#### 1. Redis Throttle Key Format Snapshot Tests

**File**: `apps/api/src/common/guards/throttle-key-format.test.ts`

These tests instantiate the actual guards with a mock Redis client, invoke `canActivate()` with a mock ExecutionContext, and assert the exact Redis key passed to `eval()` or `incr()`. This ensures the contract test catches any key format drift in the real implementation.

```typescript
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { ExecutionContext } from '@nestjs/common';
import { IntegrationsPublicThrottleGuard } from './integrations-public-throttle.guard';
import { PreviewCheckThrottleGuard } from './preview-check-throttle.guard';
import { SlugCheckThrottleGuard } from './simple-throttle.guard';
import { AccountDeletionThrottleGuard } from './account-deletion-throttle.guard';

function mockContext(overrides: { ip?: string; userId?: string } = {}): ExecutionContext {
  const request = {
    ip: overrides.ip ?? '192.168.1.1',
    socket: { remoteAddress: overrides.ip ?? '192.168.1.1' },
    user: overrides.userId ? { userId: overrides.userId } : undefined,
  };
  return {
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;
}

function mockRedis() {
  return {
    eval: vi.fn().mockResolvedValue(1),
    incr: vi.fn().mockResolvedValue(1),
    expire: vi.fn().mockResolvedValue(1),
    ttl: vi.fn().mockResolvedValue(60),
  };
}

describe('Throttle Redis Key Formats (behavioral contract)', () => {
  it('IntegrationsPublicThrottleGuard passes throttle:integrations-public:{ip} to eval', async () => {
    const redis = mockRedis();
    const guard = new IntegrationsPublicThrottleGuard(redis as any);
    await guard.canActivate(mockContext({ ip: '10.0.0.1' }));
    expect(redis.eval).toHaveBeenCalledWith(
      expect.any(String), 1, 'throttle:integrations-public:10.0.0.1', expect.any(String),
    );
  });

  it('PreviewCheckThrottleGuard passes throttle:preview-check:{userId} to eval', async () => {
    const redis = mockRedis();
    const guard = new PreviewCheckThrottleGuard(redis as any);
    await guard.canActivate(mockContext({ userId: 'usr_abc' }));
    expect(redis.eval).toHaveBeenCalledWith(
      expect.any(String), 1, 'throttle:preview-check:usr_abc', expect.any(String),
    );
  });

  it('SlugCheckThrottleGuard passes throttle:slug-check:{userId} to incr', async () => {
    const redis = mockRedis();
    const guard = new SlugCheckThrottleGuard(redis as any);
    await guard.canActivate(mockContext({ userId: 'usr_xyz' }));
    expect(redis.incr).toHaveBeenCalledWith('throttle:slug-check:usr_xyz');
  });

  it('AccountDeletionThrottleGuard passes throttle:confirm-deletion:{ip} to incr', async () => {
    const redis = mockRedis();
    const guard = new AccountDeletionThrottleGuard(redis as any);
    await guard.canActivate(mockContext({ ip: '172.16.0.1' }));
    expect(redis.incr).toHaveBeenCalledWith('throttle:confirm-deletion:172.16.0.1');
  });
});
```

Note: ResendWebhook, TransferUndo, and Unsubscribe guards follow the same pattern — add tests for each during implementation. The above covers the representative patterns (Lua eval vs raw incr).

#### 2. Stripe Metadata Extraction Contract Test

**File**: `apps/api/src/modules/billing/stripe-metadata-extraction.test.ts`

```typescript
import { describe, it, expect } from 'vitest';

// Test the extraction logic in isolation before refactoring
describe('Stripe metadata orgId extraction (behavioral contract)', () => {
  function extractOrgId(event: { data: { object: unknown } }): string | null {
    const obj = event.data.object as unknown as Record<string, unknown>;
    if (obj.metadata && typeof obj.metadata === 'object') {
      const orgId = (obj.metadata as Record<string, string>).orgId;
      if (orgId) return orgId;
    }
    return null;
  }

  it('extracts orgId from checkout.session.completed metadata', () => {
    const event = {
      data: { object: { metadata: { orgId: 'org_123' }, customer: 'cus_abc' } },
    };
    expect(extractOrgId(event)).toBe('org_123');
  });

  it('extracts orgId from subscription event metadata', () => {
    const event = {
      data: { object: { metadata: { orgId: 'org_456', plan: 'pro' } } },
    };
    expect(extractOrgId(event)).toBe('org_456');
  });

  it('returns null when metadata is missing', () => {
    const event = { data: { object: { customer: 'cus_abc' } } };
    expect(extractOrgId(event)).toBeNull();
  });

  it('returns null when metadata has no orgId', () => {
    const event = { data: { object: { metadata: { plan: 'pro' } } } };
    expect(extractOrgId(event)).toBeNull();
  });

  it('returns null when metadata is not an object', () => {
    const event = { data: { object: { metadata: 'string' } } };
    expect(extractOrgId(event)).toBeNull();
  });

  it('returns null when orgId is empty string', () => {
    const event = { data: { object: { metadata: { orgId: '' } } } };
    expect(extractOrgId(event)).toBeNull();
  });
});
```

#### 3. UUID Validation Compatibility Test

**File**: `packages/shared/src/validation/uuid-compat.test.ts`

```typescript
import { describe, it, expect } from 'vitest';
import { z } from 'zod';
import crypto from 'crypto';

describe('UUID validation compatibility (behavioral contract)', () => {
  const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const zodUuid = z.string().uuid();

  it('z.string().uuid() accepts crypto.randomUUID() output', () => {
    const uuid = crypto.randomUUID();
    expect(zodUuid.safeParse(uuid).success).toBe(true);
    expect(UUID_REGEX.test(uuid)).toBe(true);
  });

  it('z.string().uuid() accepts lowercase UUIDs', () => {
    const uuid = '550e8400-e29b-41d4-a716-446655440000';
    expect(zodUuid.safeParse(uuid).success).toBe(true);
  });

  it('z.string().uuid() accepts uppercase UUIDs', () => {
    const uuid = '550E8400-E29B-41D4-A716-446655440000';
    expect(zodUuid.safeParse(uuid).success).toBe(true);
  });

  it('both reject invalid UUIDs', () => {
    const invalid = 'not-a-uuid';
    expect(zodUuid.safeParse(invalid).success).toBe(false);
    expect(UUID_REGEX.test(invalid)).toBe(false);
  });

  it('both reject UUIDs with wrong length', () => {
    const short = '550e8400-e29b-41d4-a716-44665544000';
    expect(zodUuid.safeParse(short).success).toBe(false);
    expect(UUID_REGEX.test(short)).toBe(false);
  });

  // Generate 100 UUIDs and verify both validators agree
  it('regex and z.string().uuid() agree on 100 random UUIDs', () => {
    for (let i = 0; i < 100; i++) {
      const uuid = crypto.randomUUID();
      const regexResult = UUID_REGEX.test(uuid);
      const zodResult = zodUuid.safeParse(uuid).success;
      expect(regexResult).toBe(zodResult);
    }
  });
});
```

#### 4. TIME_MS Constant Value Tests

**File**: `packages/shared/src/constants/timing.test.ts`

```typescript
import { describe, it, expect } from 'vitest';
import { TIME_MS } from './timing';

describe('TIME_MS constants (behavioral contract)', () => {
  it('ONE_DAY equals 86400000 ms', () => {
    expect(TIME_MS.ONE_DAY).toBe(86_400_000);
  });
});
```

### Tests (TDD):

#### Unit Tests:
- Key format snapshot tests: verify each guard produces the exact Redis key string
- Stripe extraction: verify orgId extraction behavior against real event shapes
- UUID compat: verify `z.string().uuid()` is equivalent to current regex for all valid inputs
- TIME_MS: verify constant values match hardcoded equivalents

### Success Criteria:

#### Automated Verification:
- [ ] All 4 test files created and passing
- [ ] `pnpm test` passes with new test files
- [ ] Type checking passes

#### Manual Verification:
- [ ] UUID compat test confirms z.string().uuid() accepts crypto.randomUUID()
- [ ] No false positives or negatives between regex and Zod validator

---

## Phase 2: Shared Redis Throttle Utility

### Overview

Extract the duplicated Lua INCR_SCRIPT into a shared constant. Do NOT abstract the entire throttle guard pattern into a base class — the guards have intentionally different configurations and behaviors. Only extract the literal string duplication.

### Implementation

#### 1. Create Shared Lua Script Constant

**Directory**: `apps/api/src/common/redis/` — this directory does not exist yet; create it as part of this phase.

**File**: `apps/api/src/common/redis/throttle-incr-script.ts`

```typescript
// Atomic INCR + EXPIRE-on-first-hit for sliding-window rate limiting
export const THROTTLE_INCR_SCRIPT = `
local count = redis.call('INCR', KEYS[1])
if count == 1 then redis.call('EXPIRE', KEYS[1], ARGV[1]) end
return count
`;
```

#### 2. Update Guards to Import Shared Script

**Files to modify** (remove inline `INCR_SCRIPT`, import shared):
- `apps/api/src/common/guards/integrations-public-throttle.guard.ts`
- `apps/api/src/common/guards/preview-check-throttle.guard.ts`
- `apps/api/src/common/guards/resend-webhook-throttle.guard.ts`
- `apps/api/src/common/guards/transfer-undo-throttle.guard.ts`

**Change in each file**:
```diff
-const INCR_SCRIPT = `
-local count = redis.call('INCR', KEYS[1])
-if count == 1 then redis.call('EXPIRE', KEYS[1], ARGV[1]) end
-return count
-`;
+import { THROTTLE_INCR_SCRIPT } from '../redis/throttle-incr-script';
```

Then replace all `INCR_SCRIPT` references with `THROTTLE_INCR_SCRIPT` in each file.

#### 3. Add Warn Logging to simple-throttle Redis Fallback

**File**: `apps/api/src/common/guards/simple-throttle.guard.ts`

```diff
+import { logger } from '../logger';
+
+const log = logger.child({ guard: 'SlugCheckThrottle' });

 // In checkRedis catch block:
    } catch (error) {
      if (error instanceof AppException) throw error;
+     log.warn({ err: error }, 'Redis failed, using fallback');
      return this.checkFallback(key);
    }
```

#### 4. Standardize Logging in account-deletion and unsubscribe Guards

**File**: `apps/api/src/common/guards/account-deletion-throttle.guard.ts`

```diff
-import { logger } from '../logger';
+import { logger } from '../logger';
+
+const log = logger.child({ guard: 'AccountDeletionThrottle' });

 // Replace:
-      logger.warn({ err: error }, 'AccountDeletionThrottle: Redis failed, using fallback');
+      log.warn({ err: error }, 'Redis failed, using fallback');
```

**File**: `apps/api/src/common/guards/unsubscribe-throttle.guard.ts`

```diff
-import { logger } from '../logger';
+import { logger } from '../logger';
+
+const log = logger.child({ guard: 'UnsubscribeThrottle' });

 // Replace:
-      logger.warn({ err: error }, 'UnsubscribeThrottle: Redis failed, using fallback');
+      log.warn({ err: error }, 'Redis failed, using fallback');
```

### Tests (TDD):

#### Unit Tests:
- Verify `THROTTLE_INCR_SCRIPT` string is byte-identical to the original inline scripts
- Verify simple-throttle now logs on Redis failure (mock logger, assert `log.warn` called)

### Success Criteria:

#### Automated Verification:
- [ ] All 4 guards import from `throttle-incr-script.ts`
- [ ] No inline `INCR_SCRIPT` definitions remain in guard files
- [ ] All 7 guards use child logger pattern
- [ ] simple-throttle logs on Redis failure
- [ ] `pnpm test` passes
- [ ] `pnpm typecheck` passes (if available)
- [ ] Existing stripe-webhook tests still pass

#### Manual Verification:
- [ ] Grep for `const INCR_SCRIPT` in guards directory returns 0 results
- [ ] Grep for `logger.warn(` (non-child) in guards returns 0 results (all use `log.warn`)

---

## Phase 3: Stripe Metadata Extraction Helper

### Overview

Eliminate the duplicated metadata extraction in `stripe-webhook.service.ts` by reusing the existing `extractOrgId()` method inside `updateLastProcessedAt()`.

### Implementation

#### 1. Refactor `updateLastProcessedAt()` to Call `extractOrgId()`

**File**: `apps/api/src/modules/billing/stripe-webhook.service.ts`

Replace the inline extraction at lines 218-223:

```diff
 async updateLastProcessedAt(event: Stripe.Event): Promise<void> {
   if (!this.redis) return;

-  const obj = event.data.object as unknown as Record<string, unknown>;
-  let orgId: string | undefined;
-
-  if (obj.metadata && typeof obj.metadata === 'object') {
-    orgId = (obj.metadata as Record<string, string>).orgId;
-  }
+  const obj = event.data.object as unknown as Record<string, unknown>;
+  let orgId: string | undefined = this.extractOrgId(event) ?? undefined;

   if (!orgId && typeof obj.customer === 'string') {
     // Fallback: resolve from customer ID via database
     // ... (existing logic unchanged)
```

Type safety note: `extractOrgId()` returns `string | null` but the original variable is `string | undefined`. We convert with `?? undefined` to maintain the exact same type signature downstream. The `obj` declaration is preserved because line 225 still needs `obj.customer` access. This ensures `pnpm typecheck` passes without any downstream changes.

### Tests (TDD):

#### Unit Tests:
- Existing `stripe-webhook.service.test.ts` already covers `updateLastProcessedAt` with:
  - Metadata orgId present → stores timestamp (lines 282-302)
  - Metadata orgId absent → falls back to DB lookup (lines 304-327)
  - These tests MUST continue passing unchanged

#### Integration Tests:
- Run the full existing test suite for this service — if any test fails, the refactor introduced a behavior change

### Success Criteria:

#### Automated Verification:
- [ ] `stripe-webhook.service.test.ts` passes unchanged
- [ ] No duplicate metadata extraction logic in the file
- [ ] `extractOrgId` has only one definition
- [ ] Type checking passes

#### Manual Verification:
- [ ] Grep for `obj.metadata && typeof obj.metadata` in stripe-webhook.service.ts returns only `extractOrgId()`

---

## Phase 4: Replace Hardcoded Time Values with TIME_MS Constants

### Overview

Add missing constants to `TIME_MS` and replace all hardcoded time calculations with named constants.

### Implementation

#### 1. Extend TIME_MS Constants

**File**: `packages/shared/src/constants/timing.ts`

```diff
 export const TIME_MS = {
+  ONE_MINUTE: 60_000,
+  ONE_HOUR: 3_600_000,
   ONE_DAY: 86_400_000,
 } as const;
```

#### 2. Replace Hardcoded Values

**File**: `apps/api/src/modules/engine/executor.service.ts`

```diff
+import { TIME_MS } from '@tinyops/shared';

 // Line 44:
-private static readonly SUPPRESSION_TTL_MS = 30 * 24 * 3600 * 1000;
+private static readonly SUPPRESSION_TTL_MS = 30 * TIME_MS.ONE_DAY;

 // Line 425:
-suppressionWindowMs: 24 * 60 * 60 * 1000,
+suppressionWindowMs: TIME_MS.ONE_DAY,
```

Note: Line 43 (`GRACE_PERIOD_HOURS * 3600 * 1000`) converts hours to ms. Replace with:
```diff
-private static readonly GRACE_PERIOD_MS = ExecutorService.GRACE_PERIOD_HOURS * 3600 * 1000;
+private static readonly GRACE_PERIOD_MS = ExecutorService.GRACE_PERIOD_HOURS * TIME_MS.ONE_HOUR;
```

**File**: `apps/api/src/modules/pr-health/pr-health-digest.service.ts`

```diff
+import { TIME_MS } from '@tinyops/shared';

 // Line 135:
-const oneDayAgo = new Date(Date.now() - 86400000);
+const oneDayAgo = new Date(Date.now() - TIME_MS.ONE_DAY);
```

**File**: `apps/api/src/modules/pr-health/pr-health.service.ts`

```diff
+import { TIME_MS } from '@tinyops/shared';

 // Line 970:
-new Date(Date.now() + days * 86400000)
+new Date(Date.now() + days * TIME_MS.ONE_DAY)
```

**File**: `apps/api/src/modules/billing/stripe-webhook.service.ts`

```diff
+import { TIME_MS } from '@tinyops/shared';

 // Line 254 (inside updateLastProcessedAt, redis.set TTL in seconds):
-        'EX',
-        30 * 24 * 60 * 60,
+        'EX',
+        (30 * TIME_MS.ONE_DAY) / 1000,
```

Note: Redis `EX` flag expects seconds, so divide by 1000. The expression `(30 * TIME_MS.ONE_DAY) / 1000` evaluates to `2_592_000` — identical to the original `30 * 24 * 60 * 60 = 2_592_000`.

**File**: `apps/api/src/modules/approvals/approvals.service.ts`

```diff
+import { TIME_MS } from '@tinyops/shared';

 // Line 496 (retry-success notification suppression window):
-        suppressionWindowMs: 3_600_000,
+        suppressionWindowMs: TIME_MS.ONE_HOUR,
```

Note: The issue references `approvals.service.ts:82 (72 hours)` but that line number is stale. The actual hardcoded value is `3_600_000` (1 hour) at line 496. This replacement closes that issue checkbox.

#### 3. Intentionally NOT Replaced

- **`pr-health-digest.service.ts:71`** — `PX 600_000` is a 10-minute Redis processing lock TTL, not a calendar time unit. Creating `TIME_MS.TEN_MINUTES` for a single lock would be over-engineering. This is a product-specific timeout, not a standardizable constant. The issue references this but it is intentionally left as-is.
- **`pr-health-digest.service.ts:131`** — `20 * 60 * 60 * 1000` is a 20-hour digest cooldown. This is documented in `audit-baseline.md` as an Accepted Pattern ("product decision, will be configurable post-launch"). Not in scope.
- **`approvals.service.ts:773`** — `3_600_000` used as a divisor to convert ms→hours for display. This is arithmetic context, not a time window constant.

#### 4. Do NOT Replace Test File Values

The `approvals.service.test.ts` uses `86400000` in test assertions — these are acceptable as explicit expected values in test code (test readability > abstraction).

### Tests (TDD):

#### Unit Tests:
- `packages/shared/src/constants/timing.test.ts` — extend to verify new constants:
  ```typescript
  it('ONE_MINUTE equals 60000 ms', () => {
    expect(TIME_MS.ONE_MINUTE).toBe(60_000);
  });
  it('ONE_HOUR equals 3600000 ms', () => {
    expect(TIME_MS.ONE_HOUR).toBe(3_600_000);
  });
  ```
- Existing service tests must continue passing (values are identical)

### Success Criteria:

#### Automated Verification:
- [ ] No `86400000` or `86_400_000` in non-test source files
- [ ] No `24 * 60 * 60 * 1000` or `24 * 3600 * 1000` in source files
- [ ] No bare `3_600_000` used as a time window in source files (except display-context arithmetic)
- [ ] TIME_MS defines ONE_MINUTE, ONE_HOUR, ONE_DAY
- [ ] `pnpm test` passes
- [ ] Type checking passes

#### Manual Verification:
- [ ] `grep -r "86400000\|86_400_000" apps/ packages/ --include="*.ts" | grep -v test | grep -v node_modules` returns 0 results
- [ ] `grep -r "3600 \* 1000\|60 \* 60 \* 1000" apps/ packages/ --include="*.ts" | grep -v test | grep -v node_modules` returns 0 results
- [ ] `approvals.service.ts:496` now uses `TIME_MS.ONE_HOUR`

---

## Phase 5: Replace Custom UUID Regex with z.string().uuid()

### Overview

Replace the custom `UUID_REGEX` in override-schema.ts with Zod's built-in `z.string().uuid()`. Keep the SHA regex (no Zod built-in for 40-char hex).

### Implementation

#### 1. Update Override Schema

**File**: `packages/shared/src/validation/override-schema.ts`

```diff
 import { z } from 'zod';

-const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
 const SHA_REGEX = /^[0-9a-f]{40}$/i;

 export const overrideRequestSchema = z.object({
-  evaluationId: z
-    .string()
-    .regex(UUID_REGEX, 'evaluationId must be a valid UUID'),
+  evaluationId: z
+    .string()
+    .uuid('evaluationId must be a valid UUID'),
   repo: z
```

### Tests (TDD):

#### Unit Tests:
- `uuid-compat.test.ts` from Phase 1 already validates equivalence
- Existing `override-schema.test.ts` covers `overrideDecisionSchema` — add tests for `overrideRequestSchema`:
  ```typescript
  describe('overrideRequestSchema', () => {
    it('accepts valid input', () => {
      const result = overrideRequestSchema.safeParse({
        evaluationId: crypto.randomUUID(),
        repo: 'org/repo',
        prNumber: 42,
        sha: 'a'.repeat(40),
        reason: 'Override for hotfix deployment',
      });
      expect(result.success).toBe(true);
    });

    it('rejects invalid UUID', () => {
      const result = overrideRequestSchema.safeParse({
        evaluationId: 'not-a-uuid',
        repo: 'org/repo',
        prNumber: 42,
        sha: 'a'.repeat(40),
        reason: 'Override reason here',
      });
      expect(result.success).toBe(false);
    });
  });
  ```

### Success Criteria:

#### Automated Verification:
- [ ] No `UUID_REGEX` in override-schema.ts
- [ ] SHA_REGEX remains (it's justified)
- [ ] `pnpm test` passes
- [ ] Type checking passes
- [ ] UUID compat test passes (Phase 1 test)

#### Manual Verification:
- [ ] `z.string().uuid()` accepts `crypto.randomUUID()` (verified by test)

---

## Testing Strategy

Tests are written FIRST (Phase 1) as behavioral contracts, then each subsequent phase must keep them passing. The TDD flow:

1. **Phase 1**: Write contract tests that lock in current behavior
2. **Phases 2-5**: Refactor code — all Phase 1 tests must remain green
3. **Each phase**: Adds its own tests for newly created utilities

Test files created:
| File | Purpose |
|------|---------|
| `apps/api/src/common/guards/throttle-key-format.test.ts` | Redis key format contracts |
| `apps/api/src/modules/billing/stripe-metadata-extraction.test.ts` | Stripe orgId extraction contract |
| `packages/shared/src/validation/uuid-compat.test.ts` | UUID regex ↔ z.string().uuid() equivalence |
| `packages/shared/src/constants/timing.test.ts` | TIME_MS constant value contracts |

---

## Performance Considerations

- **Zero runtime performance change**: All modifications are organizational (import paths, constant references)
- **Redis script caching**: Redis caches Lua scripts by SHA. The `THROTTLE_INCR_SCRIPT` string MUST be byte-identical to the original — verified by test. If the string changes (even whitespace), Redis computes a new SHA, which is a one-time ~1ms cost per node, not a concern.
- **Import cost**: One additional import per guard file — negligible

---

## Quality Rules Compliance

| Rule | Relevant? | How Satisfied |
|------|-----------|---------------|
| QR-001: No sequential loop updates | No | No DB operations in this refactor |
| QR-002: All queries must have limits | No | No queries added or modified |
| QR-003: No raw parseInt | No | No parseInt usage |
| QR-004: JSONB typed access | No | No JSONB access |
| QR-005: Rate limiting must fail closed | Yes | All guards maintain existing BoundedMap fallback; simple-throttle already had fallback, now also logs per standard |
| QR-006: Dedup respects TTL | Yes | Stripe dedup unchanged — just eliminating duplicate extraction code |
| QR-007: Token format validation | No | Not touching token endpoints |
| QR-008: Public endpoints must have rate limiting | No | Not adding/removing guards |
| QR-009: Fire-and-forget must log errors | Yes | simple-throttle Redis failure now logs at warn level (was silent) |
| QR-010: Loops must have timeouts | No | No loops modified |
| QR-011: DB commit before side-effects | No | No DB commits |
| QR-012: No hardcoded enum strings | Yes | Already compliant — TIME_MS is a numeric constant, not an enum string |
| QR-013: Centralized config | Yes | Hardcoded ms values replaced with `TIME_MS` constants from shared package |
| QR-014: Distinct statuses | No | No status fields modified |
| QR-015: Bulk-load before loop | No | No loops |

---

## Changelog

**Include entry:** No
**Reason:** Internal refactoring with zero user-visible change. No behavior, API, or UI modifications. Rate limits, billing webhooks, and validation all function identically.

---

## Migration Notes

- No database migrations
- No Redis key format changes (existing keys remain valid)
- No environment variable changes
- No configuration changes
- Safe for zero-downtime deploy — all changes are internal code organization

---

## Deploy Strategy

1. Deploy as normal (no feature flag needed — zero behavior change)
2. Post-deploy: monitor for 1 hour:
   - Check `stripe-webhook:dedup:*` keys are still being created
   - Check no unexpected 429 responses in API logs
   - Verify throttle guards still produce `throttle:{guard-name}:{id}` keys
3. If any anomaly: immediate revert (Stripe retries for 72h, no events lost)

---

## References

- Original issue: [#417](https://github.com/Okekejr/tinyops/issues/417)
- Business Review: Scores 6/10 business, 8/10 tech, 2/10 UX — approved as batched housekeeping
- UX Review: No user-facing changes needed; optional message normalization deferred
- Consumer Review: Identified 3 risks (Stripe routing, key format, UUID strictness) — all addressed by Phase 1 contract tests
- Quality rules: `docs/context/quality-rules.md`
- Audit baseline: `docs/context/audit-baseline.md`
