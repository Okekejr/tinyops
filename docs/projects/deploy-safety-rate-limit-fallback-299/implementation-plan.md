## AI Context Summary

- **Purpose**: Fix deploy-safety rate limiting to use in-memory fallback instead of failing open when Redis is unavailable
- **Use When**: Implementing the fix for issue #299 — deploy-safety rollback rate-limit bypass during Redis outage
- **Key Components**: DeploySafetyService, in-memory rate-limit fallback, system degraded/recovered events, audit metadata
- **Critical Dependencies**: EventEmitter2 (already used in webhook-rate-limiter), Redis module (nullable by design)
- **Common Patterns**: webhook-rate-limiter.ts (hysteresis, FIFO eviction, throttled logging, degraded events)
- **Related Files**: `apps/api/src/modules/deploy-safety/deploy-safety.service.ts`, `apps/api/src/modules/webhooks/webhook-rate-limiter.ts`, `docs/context/quality-rules.md` (QR-005)

# Deploy-Safety Rate-Limit In-Memory Fallback — Implementation Plan

## Skills To Be Used

- **manage-tests**: Use when implementing test files in Phase 2

## Overview

The rollback endpoint's rate-limit check in `deploy-safety.service.ts:118-128` silently proceeds (fails open) when Redis throws an error. This allows unlimited rollbacks during Redis outages, violating the 5-minute cooldown guarantee and creating a security vulnerability.

**Fix**: Replace the fail-open catch block with an in-memory fallback that enforces the same rate limit using a `Map<string, number>` keyed by orgId. Follow the established pattern from `webhook-rate-limiter.ts` — including hysteresis recovery, throttled logging, degraded/recovered events, and FIFO eviction.

## Current State Analysis

### The Vulnerable Code (`deploy-safety.service.ts:118-128`)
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

### Key Discoveries:
- `deploy-safety.service.ts:125-127` — catch block logs warning and continues (fails open)
- `webhook-rate-limiter.ts` — complete fallback pattern with hysteresis, events, FIFO eviction already exists
- `deploy-safety.service.test.ts:244-251` — test explicitly validates the fail-open behavior (must be rewritten)
- `deploy-safety.module.ts` — does NOT import EventEmitter2 (needs adding)
- Controller at `deploy-safety.controller.ts:114-123` — returns service result directly (transparent pass-through, no changes needed for new response fields)
- Quality rule QR-005 explicitly calls out this exact issue and requires fail-closed behavior

### Existing Pattern Reference (`webhook-rate-limiter.ts`):
- In-memory `Map<string, { count, resetAt }>` with FIFO eviction at 1000 entries
- Hysteresis: 60s of successful Redis before exiting fallback (prevents flapping)
- Throttled logging: logs fallback state once per 60s
- Events: `system.degraded` (throttled per org) and `system.recovered` (on hysteresis completion)
- Stale entry cleanup every 5 minutes

## What We're NOT Doing

- No UI changes (this is backend-only; the error message is already user-facing)
- No multi-instance coordination for in-memory fallback (accepted limitation — see consumer review)
- No changes to the 5-minute cooldown duration
- No frontend countdown timer (separate enhancement — the `retryAfterSeconds` field enables it when ready)
- No `Retry-After` HTTP header (the controller returns a JSON envelope with `retryAfterSeconds`; adding the standard HTTP header is a future enhancement for API/CLI consumers)
- No dynamic error message interpolation (message says "5 minutes" statically; frontends should use `retryAfterSeconds` for precise display)
- No changes to the health-check or config endpoints
- No database schema changes

## Implementation Approach

Adapt the webhook-rate-limiter's fallback pattern to the deploy-safety rate limit. The key difference: webhook-rate-limiter tracks per-minute counters, while deploy-safety tracks per-org timestamps (simpler — just needs to know "when was the last rollback for this org?").

---

## Phase 1: Add In-Memory Fallback to DeploySafetyService

### Overview
Replace the fail-open catch block with a proper in-memory fallback that enforces the 5-minute cooldown per-org. Add EventEmitter2 for degraded/recovered events. Add hysteresis recovery and throttled logging.

### Implementation:

#### 1. Update Module to Provide EventEmitter2
**File**: `apps/api/src/modules/deploy-safety/deploy-safety.module.ts`
**Changes**: Import EventEmitterModule (already globally registered by NestJS EventEmitter — just need to inject EventEmitter2 in the service)

No module change needed — EventEmitter2 is globally available via `@nestjs/event-emitter` which is already configured at the app level. The service just needs to inject it.

#### 2. Add Fallback Infrastructure to DeploySafetyService
**File**: `apps/api/src/modules/deploy-safety/deploy-safety.service.ts`
**Changes**: Add in-memory Map, hysteresis state, throttled logging, event emission, and FIFO eviction

```typescript
// New imports
import { EventEmitter2 } from '@nestjs/event-emitter';

// New constants (after existing constants)
const MAX_FALLBACK_ENTRIES = 1000;
const HYSTERESIS_MS = 60_000;
const THROTTLE_LOG_MS = 60_000;
const ROLLBACK_COOLDOWN_MS = ROLLBACK_COOLDOWN_SECONDS * 1000;

// New type
export type RollbackRateLimitMode = 'redis' | 'memory-fallback';
```

Add to class:
```typescript
// Private state for fallback
private readonly fallbackTimestamps = new Map<string, number>();
private readonly degradedOrgs = new Map<string, number>();
private usingFallback = false;
private redisRestoredAt = 0;
private fallbackLoggedAt = 0;

// Inject EventEmitter2 in constructor
constructor(
  // ... existing deps ...
  private readonly eventEmitter: EventEmitter2,
) {}
```

#### 3. Rewrite the Rate-Limit Logic in `triggerRollback`
**File**: `apps/api/src/modules/deploy-safety/deploy-safety.service.ts`
**Changes**: Replace lines 118-128 with proper Redis check + fallback path + hysteresis recovery

New rate-limit block:
```typescript
// Rate-limit check with in-memory fallback
const rateLimitResult = await this.checkRollbackRateLimit(orgId);
if (!rateLimitResult.allowed) {
  return {
    success: false,
    error: 'A rollback was triggered recently. Please wait 5 minutes between rollback attempts.',
    code: 'ROLLBACK_COOLDOWN' as const,
    retryAfterSeconds: rateLimitResult.retryAfterSeconds,
  };
}
```

#### 4. Add Private Rate-Limit Methods
**File**: `apps/api/src/modules/deploy-safety/deploy-safety.service.ts`

```typescript
private async checkRollbackRateLimit(orgId: string): Promise<{
  allowed: boolean;
  retryAfterSeconds: number;
  mode: RollbackRateLimitMode;
}> {
  if (!this.redis) {
    return this.checkFallback(orgId);
  }

  try {
    const rateKey = `${ROLLBACK_RATE_KEY_PREFIX}${orgId}`;
    const acquired = await this.redis.set(rateKey, '1', 'EX', ROLLBACK_COOLDOWN_SECONDS, 'NX');

    if (!acquired) {
      let retryAfterSeconds = ROLLBACK_COOLDOWN_SECONDS;
      try {
        const pttl = await this.redis.pttl(rateKey);
        if (pttl > 0) retryAfterSeconds = Math.ceil(pttl / 1000);
      } catch {
        // PTTL fetch failed — use conservative full cooldown rather than bypassing
      }
      return { allowed: false, retryAfterSeconds, mode: 'redis' };
    }

    // Dual-write: record in memory too, so fallback is accurate if Redis fails mid-cooldown
    this.evictIfFull();
    this.fallbackTimestamps.set(orgId, Date.now());

    // Redis succeeded — check hysteresis recovery
    if (this.usingFallback) {
      const now = Date.now();
      if (!this.redisRestoredAt) {
        this.redisRestoredAt = now;
      }
      if (now - this.redisRestoredAt >= HYSTERESIS_MS) {
        this.usingFallback = false;
        this.redisRestoredAt = 0;
        this.fallbackTimestamps.clear();
        this.degradedOrgs.clear();
        this.eventEmitter.emit('system.recovered', {
          orgId,
          type: 'deploy-safety-rate-limiter-recovered',
        });
      }
    }

    return { allowed: true, retryAfterSeconds: 0, mode: 'redis' };
  } catch (err) {
    log.warn({ err, orgId }, 'Redis rate-limit check failed — using in-memory fallback');
    return this.checkFallback(orgId);
  }
}

private checkFallback(orgId: string): {
  allowed: boolean;
  retryAfterSeconds: number;
  mode: RollbackRateLimitMode;
} {
  if (!this.usingFallback) {
    this.usingFallback = true;
    this.redisRestoredAt = 0;
  }

  this.logFallbackOnce();
  this.emitDegradedForOrg(orgId);
  this.evictIfFull();

  const now = Date.now();
  const lastRollback = this.fallbackTimestamps.get(orgId);

  if (lastRollback !== undefined && now - lastRollback < ROLLBACK_COOLDOWN_MS) {
    const elapsed = now - lastRollback;
    const retryAfterSeconds = Math.ceil((ROLLBACK_COOLDOWN_MS - elapsed) / 1000);
    return { allowed: false, retryAfterSeconds, mode: 'memory-fallback' };
  }

  // Allowed — record this rollback timestamp
  this.fallbackTimestamps.set(orgId, now);
  return { allowed: true, retryAfterSeconds: 0, mode: 'memory-fallback' };
}

private evictIfFull(): void {
  if (this.fallbackTimestamps.size >= MAX_FALLBACK_ENTRIES) {
    const oldest = this.fallbackTimestamps.keys().next().value;
    if (oldest) this.fallbackTimestamps.delete(oldest);
  }
}

private logFallbackOnce(): void {
  const now = Date.now();
  if (now - this.fallbackLoggedAt > THROTTLE_LOG_MS) {
    log.warn('Deploy-safety rate limiter using in-memory fallback — Redis unavailable');
    this.fallbackLoggedAt = now;
  }
}

private emitDegradedForOrg(orgId: string): void {
  const now = Date.now();
  const lastEmitted = this.degradedOrgs.get(orgId) ?? 0;
  if (now - lastEmitted <= THROTTLE_LOG_MS) return;

  if (this.degradedOrgs.size >= MAX_FALLBACK_ENTRIES) {
    const oldest = this.degradedOrgs.keys().next().value;
    if (oldest) this.degradedOrgs.delete(oldest);
  }

  this.degradedOrgs.set(orgId, now);
  this.eventEmitter.emit('system.degraded', {
    orgId,
    type: 'deploy-safety-rate-limiter-degraded',
    message: 'Deploy-safety rate limiting is using in-memory fallback. Rollback cooldowns are still enforced. This resolves automatically when Redis recovers.',
  });
}
```

#### 5. Update Return Type of `triggerRollback`
**File**: `apps/api/src/modules/deploy-safety/deploy-safety.service.ts`

Update the method signature to include the new fields:
```typescript
async triggerRollback(orgId: string, project: string, userId: string): Promise<{
  success: boolean;
  data?: { deploymentId: string; url: string; note: string };
  error?: string;
  code?: 'ROLLBACK_COOLDOWN';
  retryAfterSeconds?: number;
}> {
```

#### 6. Add `rateLimitMode` to Audit Log Entry
**File**: `apps/api/src/modules/deploy-safety/deploy-safety.service.ts`

In the `triggerRollback` method, after the rate-limit check passes, record which mode was used:
```typescript
const rateLimitResult = await this.checkRollbackRateLimit(orgId);
// ... (rate-limit denial handled above) ...

const result = await this.integrationsService.executeAction(orgId, 'vercel', 'rollback', { project });

await this.auditWriter.write({
  orgId,
  actorId: userId,
  action: 'rollback',
  resourceType: 'deploy-safety',
  resourceId: project,
  resourceName: project,
  metadata: { result, rateLimitMode: rateLimitResult.mode },
});
```

### Success Criteria:

#### Automated Verification:
- [ ] TypeScript compiles without errors (`pnpm --filter @tinyops/api exec tsc --noEmit`)
- [ ] Linting passes (`pnpm --filter @tinyops/api lint`)
- [ ] Existing non-rollback tests still pass

#### Manual Verification:
- [ ] Service correctly injects EventEmitter2 (no runtime DI errors)
- [ ] Rate-limit response includes `code` and `retryAfterSeconds` fields

---

## Phase 2: Update Tests

### Overview
Rewrite the fail-open test (line 244-251) and add comprehensive tests for the new fallback behavior, hysteresis recovery, throttled logging, event emission, and the new response fields.

### Tests (write alongside implementation — TDD):

> Use the `manage-tests` skill (planning mode) to generate detailed specs for this phase.

#### Unit Tests:

**File**: `apps/api/src/modules/deploy-safety/deploy-safety.service.test.ts`

**Tests to rewrite:**
1. ~~`'skips rate limiting and proceeds with rollback when redis.set throws'`~~ → Replace with: `'uses in-memory fallback when redis.set throws'` — verify rollback still succeeds AND fallback timestamp is recorded
2. ~~`'still writes audit log when rate limiting is bypassed due to Redis failure'`~~ → Update to verify `rateLimitMode: 'memory-fallback'` in audit metadata
3. ~~`'still sends Slack notification when rate limiting is bypassed due to Redis failure'`~~ → Keep but verify the rollback succeeds via fallback (not bypass)

**New tests to add:**

4. `'denies rollback via in-memory fallback when Redis is down and org rolled back within 5 minutes'`
   - First call: Redis throws → rollback succeeds (fallback records timestamp)
   - Second call (within 5 min): Redis throws → rollback denied with `ROLLBACK_COOLDOWN` code and `retryAfterSeconds`

5. `'allows rollback via fallback after cooldown expires'`
   - Use `vi.useFakeTimers()` to advance past 300s
   - Verify second rollback succeeds after cooldown

6. `'returns retryAfterSeconds from Redis PTTL when rate-limited via Redis'`
   - Mock `redis.set` returning null (lock exists), `redis.pttl` returning e.g. 180000 (180s in ms)
   - Verify response has `retryAfterSeconds: 180` (ceil of 180000/1000)

16. `'returns conservative full-cooldown retryAfterSeconds when redis.pttl throws'`
    - Mock `redis.set` returning null (lock exists), `redis.pttl` throwing
    - Verify response has `retryAfterSeconds: 300` (full cooldown) and `success: false`
    - Verify rollback is NOT executed (rate limit still enforced)

7. `'returns code: ROLLBACK_COOLDOWN on rate-limit denial (both Redis and fallback modes)'`
   - Test both paths return the machine-readable code

8. `'emits system.degraded event when entering fallback mode'`
   - Mock EventEmitter2, verify `system.degraded` emitted with correct payload

9. `'throttles system.degraded emission to once per 60s per org'`
   - Trigger fallback twice within 60s for same org → only one event

10. `'emits system.recovered event after 60s of successful Redis (hysteresis)'`
    - Use fake timers to simulate Redis recovery + 60s elapsed
    - Verify `system.recovered` emitted

11. `'does not emit system.recovered before hysteresis period completes'`
    - Redis recovers but only 30s elapsed → no event, still in fallback mode

12. `'includes rateLimitMode in audit log metadata'`
    - Verify `rateLimitMode: 'redis'` on normal path
    - Verify `rateLimitMode: 'memory-fallback'` on fallback path

13. `'evicts oldest entry when fallback map exceeds 1000 entries'`
    - Fill map to 1000, add one more, verify oldest is removed

14. `'dual-writes timestamp to fallback map on successful Redis lock'`
    - After successful Redis SET, verify fallbackTimestamps has the orgId entry

15. `'fallback provides conservative retryAfterSeconds (remaining cooldown time)'`
    - Trigger at T=0, query at T=120s, verify retryAfterSeconds ≈ 180

**Mock setup changes required:**
```typescript
// 1. Add mockEventEmitter at top of file alongside other mocks
const mockEventEmitter = { emit: vi.fn() };

// 2. Update mockRedis to include pttl method
let mockRedis: { set: ReturnType<typeof vi.fn>; pttl: ReturnType<typeof vi.fn> } | null;

// In beforeEach:
mockRedis = { set: vi.fn(), pttl: vi.fn() };

// 3. Update createService() to pass 7th positional argument:
function createService() {
  return new DeploySafetyService(
    { getConfig: mockGetConfig, updateConfig: mockUpdateConfig } as never,
    { validateUrl: mockValidateUrl, check: mockCheck } as never,
    { executeAction: mockExecuteAction } as never,
    { write: mockAuditWrite } as never,
    { add: mockQueueAdd } as never,
    mockRedis as never,
    mockEventEmitter as never,  // 7th arg: EventEmitter2
  );
}
```

### Success Criteria:

#### Automated Verification:
- [ ] All tests pass (`pnpm --filter @tinyops/api test -- --run deploy-safety.service`)
- [ ] No test validates fail-open behavior (the old vulnerability)
- [ ] Coverage: every branch in `checkRollbackRateLimit` and `checkFallback` is exercised

#### Manual Verification:
- [ ] Test names clearly describe the security property being verified

---

## Phase 3: Update Quality Rule QR-005

### Overview
QR-005 currently says "fail closed — return error." Update it to reflect the agreed approach: in-memory fallback (which is functionally fail-closed but doesn't block legitimate emergency use).

### Implementation:

#### 1. Update QR-005 in Quality Rules
**File**: `docs/context/quality-rules.md`

Update the rule to reflect the nuanced approach:
```markdown
### QR-005: Rate limiting must fail closed (with fallback)
**Rule**: If a rate-limit check fails (Redis down, network error), the operation MUST still be rate-limited — either denied or limited via in-memory fallback. Never proceed without any rate limit.
**Instead**: Use in-memory fallback with the same cooldown. `catch (err) { return this.checkFallback(orgId); }` — continue enforcing the limit via memory.
**Why**: Fail-open allows unlimited operations during Redis outage. Pure fail-closed blocks legitimate emergencies. In-memory fallback preserves both safety and usability. Pattern: `webhook-rate-limiter.ts`. Fixed in deploy-safety (#299).
**Applies to**: Any rate-limiting guard or check.
```

#### 2. Update Audit Baseline
**File**: `docs/context/audit-baseline.md`

Move issue #299 from "Tracked Issues" to "Resolved" after the fix lands.

### Success Criteria:

#### Automated Verification:
- [ ] No lint errors in markdown files

#### Manual Verification:
- [ ] QR-005 accurately reflects the pattern used in the fix
- [ ] Audit baseline reflects resolution

---

## Testing Strategy

Tests are integrated into Phase 3 using TDD principles. The test file is `deploy-safety.service.test.ts`. Key test categories:

| Category | Count | Purpose |
|----------|-------|---------|
| Rewritten (fail-open → fallback) | 3 | Remove vulnerability validation, confirm fallback behavior |
| New: Fallback enforcement | 3 | Verify rate-limit still works without Redis |
| New: Response fields | 4 | `code`, `retryAfterSeconds` in both modes + TTL failure conservative default |
| New: Events & observability | 4 | degraded/recovered events, throttling, audit metadata |
| New: Edge cases | 2 | FIFO eviction, dual-write |

Total: 16 test cases covering all branches.

## Performance Considerations

- **Memory overhead**: `Map<string, number>` — 8 bytes per entry, max 1000 entries = ~8KB. Negligible.
- **Dual-write latency**: One additional `Map.set()` per successful Redis lock. O(1), <1ms.
- **Eviction**: O(1) FIFO via `Map.keys().next()`.
- **Event emission**: Already done elsewhere in the app. EventEmitter2 is synchronous in NestJS (listeners are async but emission is non-blocking for the caller).
- **Mode during hysteresis**: While recovering (60s hysteresis window), `usingFallback` is still true but Redis is being used successfully. The audit log records `rateLimitMode: 'redis'` which is technically correct — Redis WAS used for that specific request. The `usingFallback` flag is internal state management, not a user/audit-facing mode. This matches webhook-rate-limiter behavior.
- **No periodic stale-entry cleanup**: Unlike webhook-rate-limiter (which cleans stale counters every 5 min), this fallback does not need a cleanup interval. Reason: entries are bounded to 1000 by FIFO eviction, each entry is 8 bytes (orgId key + timestamp), and entries naturally expire via the TTL check in `checkFallback`. Total memory ceiling: ~8KB. Not worth the lifecycle complexity of `OnModuleDestroy` + `setInterval`.
- **Multi-instance gap**: Accepted. If 2 instances get simultaneous requests during Redis outage, both may allow one rollback each (2 rollbacks instead of 1 in the 5-minute window). This is an acceptable tradeoff for degraded mode — the probability is extremely low and the blast radius is per-org.

## Quality Rules Compliance

| Rule | Relevant? | How Satisfied |
|------|-----------|---------------|
| QR-001: No sequential loop updates | No | N/A — no DB loops in this change |
| QR-002: All queries must have limits | No | N/A — no DB queries in this change |
| QR-003: No raw parseInt | No | N/A — no user input parsing |
| QR-004: JSONB typed access | No | N/A — no JSONB access |
| QR-005: Rate limiting must fail closed | **Yes** | **This IS the fix.** In-memory fallback ensures rate limiting is always enforced. |
| QR-006: Dedup must respect TTL | Yes | Fallback checks `Date.now() - lastRollback < ROLLBACK_COOLDOWN_MS` (TTL-aware) |
| QR-007: Token format validation | No | N/A — no token handling |
| QR-008: Public endpoints rate limited | No | N/A — rollback endpoint requires auth + roles |
| QR-009: Fire-and-forget error logging | No | N/A — no fire-and-forget in this change |
| QR-010: Loops must have timeouts | No | N/A — no loops |
| QR-011: DB commit before fallible ops | No | N/A — audit write is after rollback (existing order) |
| QR-012: No hardcoded enum strings | Yes | Using `'ROLLBACK_COOLDOWN'` as a typed const, mode typed as `RollbackRateLimitMode` |
| QR-013: Centralized config | Yes | Constants defined at top of file (consistent with existing pattern — `ROLLBACK_COOLDOWN_SECONDS` already there) |
| QR-014: Distinct states | Yes | `mode: 'redis' | 'memory-fallback'` distinguishes the two states in audit metadata |
| QR-015: Bulk-load before loop | No | N/A — no loops with DB access |

## References

- Original issue: GitHub #299
- Quality rule: `docs/context/quality-rules.md` (QR-005)
- Pattern source: `apps/api/src/modules/webhooks/webhook-rate-limiter.ts`
- Service under fix: `apps/api/src/modules/deploy-safety/deploy-safety.service.ts:118-128`
- Test file: `apps/api/src/modules/deploy-safety/deploy-safety.service.test.ts:244-251`
- Audit baseline: `docs/context/audit-baseline.md` (issue #299 tracked)
