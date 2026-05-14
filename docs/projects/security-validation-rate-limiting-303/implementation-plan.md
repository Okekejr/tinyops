## AI Context Summary

- **Purpose**: Fix input validation gaps, add rate limiting to public endpoints, add audit logging and user-facing security features for account deletion, webhook config, and unsubscribe flows
- **Use When**: Implementing issue #303 security hardening across account, webhook, and notification modules
- **Key Components**: AccountController, WebhookService, UnsubscribeController, NotificationPreferences schema, AuditWriter, SecurityAlertService, email templates, frontend unsubscribe page, account settings page
- **Critical Dependencies**: Redis (rate limiting), Drizzle ORM (schema migrations), BullMQ (email queue), existing SlugCheckThrottleGuard pattern, AuditWriter service
- **Common Patterns**: Hybrid Redis + in-memory fallback guards, @Audit decorator, fire-and-forget audit writes, Stripe-style rate limit headers
- **Related Files**: `apps/api/src/common/guards/simple-throttle.guard.ts`, `apps/api/src/common/services/audit-writer.service.ts`, `apps/api/src/common/interceptors/audit.interceptor.ts`

# [SECURITY] Input Validation and Rate Limiting Gaps — Implementation Plan

## Skills To Be Used

- **manage-tests**: Use when implementing test files for each phase (Phases 1–7)

## Overview

This plan addresses three security gaps identified in issue #303, plus all findings from business, UX, and consumer advocate reviews. The implementation covers:

1. **Account deletion token format validation** + rate limiting on confirmation endpoint + audit logging
2. **Webhook rate limit type-safe config** + warning logging on fallback + DB constraint
3. **Unsubscribe endpoint rate limiting** + fix QR-001 batch violation + frontend 429 handling
4. **Audit logging for preference changes** + `updatedBy`/`updatedVia` tracking columns
5. **Email alerts on preference change via unsubscribe token** + suppression
6. **Frontend hardening** — resend deletion email, token revocation, "Default" badge, expiry visibility
7. **Security activity page** — user-facing event log with context/guidance

## Current State Analysis

### Key Discoveries:
- `apps/api/src/modules/account/account.controller.ts:30` — Token validation checks `typeof body.token !== 'string' || body.token.length < 32` but doesn't validate hex format
- `apps/api/src/modules/webhooks/webhook.service.ts:201` — `(rule as any).webhookRateLimit ?? 60` bypasses TypeScript safety
- `apps/api/src/modules/notifications/unsubscribe.controller.ts:64-72` — `unsubscribeFromAll()` loops sequential DB updates (violates QR-001)
- `apps/api/src/common/guards/simple-throttle.guard.ts` — Reusable guard pattern: Redis INCR + in-memory fallback (500 entries, 5-min cleanup, 60s window, 10 hits)
- `apps/api/src/common/services/audit-writer.service.ts:8` — `AuditEventPayload` requires `orgId: string` (non-nullable) and `actorId: string`
- `apps/api/src/modules/notifications/email-queue.service.ts:21` — Method is `queueEmail()` (not `enqueue`), params use `templateId` and `data` fields
- `packages/db/src/schema/audit-events.ts:12` — DB schema has `actorId` without `.notNull()` (nullable in DB, but TypeScript interface requires string)
- `packages/db/src/schema/notification-preferences.ts` — Has `updatedAt` column but no `updatedBy` or `updatedVia`
- `packages/db/src/schema/rules.ts:49` — `webhookRateLimit: integer('webhook_rate_limit')` nullable, no DB constraint

## What We're NOT Doing

- Replacing the global express rate limiter (stays at 1000/min)
- Rewriting webhook rate limiter architecture (already has Redis + fallback)
- Changing unsubscribe token generation algorithm (already uses `randomBytes(32).toString('hex')`)
- Adding CSRF protection to public confirm-deletion endpoint (token-based auth is sufficient)
- Adding feature flags — all changes ship directly

## Phase Dependencies

```
Phase 1 ─── (independent)
Phase 2 ─── (independent)
Phase 3 ─── (independent, but fixes QR-001 violation)
Phase 4 ─── depends on Phase 3 completion (audit writes reference batch logic)
Phase 5 ─── depends on Phase 4 (needs updatedVia column for suppression decisions)
Phase 6 ─── depends on Phase 1 (resend uses same throttle pattern) + Phase 3 (frontend 429)
Phase 7 ─── depends on Phase 4 (queries audit events created by Phase 4)
```

Phases 1, 2, 3 can be implemented in parallel. Phase 4 after 3. Phase 5 after 4. Phases 6 and 7 last.

## Implementation Approach

Seven phases, each independently testable, addressing all BLOCKER/HIGH/MEDIUM/LOW findings from senior, consumer, UX, and validation reviews.

---

## Phase 1: Account Deletion Token Validation & Rate Limiting

### Overview
Add hex format regex validation to reject malformed tokens before DB lookup. Add endpoint-specific rate limiting (5 attempts/hour/IP). Log failed attempts at application level (not audit table, since orgId is unknown for invalid tokens).

### Implementation:

#### 1. Token Format Validation
**File**: `apps/api/src/modules/account/account.controller.ts`
**Changes**: Replace length check with strict hex regex. Normalize to lowercase first to handle case variations from copy-paste.

```typescript
@Public()
@Post('confirm-deletion')
@UseGuards(AccountDeletionThrottleGuard)
async confirmDeletion(@Body() body: { token?: string }) {
  const normalizedToken = body.token?.toLowerCase();
  if (!normalizedToken || !/^[a-f0-9]{64}$/.test(normalizedToken)) {
    throw new AppException({
      code: 'VALIDATION_FAILED',
      message: 'Invalid or missing confirmation token',
      status: HttpStatus.BAD_REQUEST,
    });
  }
  return this.accountService.confirmAccountDeletion(normalizedToken);
}
```

**Rationale for case normalization**: `randomBytes(32).toString('hex')` always produces lowercase, but users might copy-paste from logs or email clients that uppercase hex. Normalizing is defense-in-depth without losing security.

#### 2. Account Deletion Throttle Guard
**File**: `apps/api/src/common/guards/account-deletion-throttle.guard.ts` (NEW)
**Changes**: Create guard with explicit configuration:

```typescript
import { Injectable, Inject, CanActivate, ExecutionContext, HttpException, HttpStatus, OnModuleDestroy } from '@nestjs/common';
import type IORedis from 'ioredis';
import type { Request } from 'express';
import { logger } from '../logger';

const WINDOW_MS = 3_600_000; // 1 hour
const MAX_HITS = 5;
const MAX_FALLBACK_ENTRIES = 500;
const CLEANUP_INTERVAL_MS = 5 * 60_000;

@Injectable()
export class AccountDeletionThrottleGuard implements CanActivate, OnModuleDestroy {
  private readonly fallbackHits = new Map<string, { count: number; resetAt: number }>();
  private readonly cleanupInterval: ReturnType<typeof setInterval>;

  constructor(@Inject('REDIS') private readonly redis: IORedis | null) {
    this.cleanupInterval = setInterval(() => {
      const now = Date.now();
      for (const [key, entry] of this.fallbackHits) {
        if (now > entry.resetAt) this.fallbackHits.delete(key);
      }
    }, CLEANUP_INTERVAL_MS);
  }

  onModuleDestroy(): void {
    clearInterval(this.cleanupInterval);
    this.fallbackHits.clear();
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<Request>();
    const response = context.switchToHttp().getResponse();
    const ip = request.ip ?? request.socket.remoteAddress ?? 'unknown';
    const key = `confirm-deletion:${ip}`;

    if (this.redis) {
      return this.checkRedis(key, response);
    }
    return this.checkFallback(key, response);
  }

  private async checkRedis(key: string, response: any): Promise<boolean> {
    try {
      const redisKey = `throttle:${key}`;
      const count = await this.redis!.incr(redisKey);
      if (count === 1) {
        await this.redis!.expire(redisKey, Math.ceil(WINDOW_MS / 1000));
      }
      if (count > MAX_HITS) {
        const ttl = await this.redis!.ttl(redisKey);
        response.setHeader('Retry-After', String(Math.max(ttl, 1)));
        throw new HttpException(
          'Too many attempts. Please try again later.',
          HttpStatus.TOO_MANY_REQUESTS,
        );
      }
      return true;
    } catch (error) {
      if (error instanceof HttpException) throw error;
      logger.warn({ err: error }, 'AccountDeletionThrottle: Redis failed, using fallback');
      return this.checkFallback(key, response);
    }
  }

  private checkFallback(key: string, response: any): boolean {
    if (this.fallbackHits.size >= MAX_FALLBACK_ENTRIES) {
      const oldest = this.fallbackHits.keys().next().value;
      if (oldest) this.fallbackHits.delete(oldest);
    }

    const now = Date.now();
    const entry = this.fallbackHits.get(key);
    if (!entry || now > entry.resetAt) {
      this.fallbackHits.set(key, { count: 1, resetAt: now + WINDOW_MS });
      return true;
    }

    if (entry.count >= MAX_HITS) {
      const retryAfter = Math.ceil((entry.resetAt - now) / 1000);
      response.setHeader('Retry-After', String(Math.max(retryAfter, 1)));
      throw new HttpException(
        'Too many attempts. Please try again later.',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    entry.count++;
    return true;
  }
}
```

**Why 5/hour**: Brute-forcing a 64-char hex token at 5 attempts/hour is cryptographically infeasible. Legitimate users retry at most 2-3 times (expired link, copy-paste error). 5 provides headroom without enabling attacks.

**REDIS availability**: `RedisModule` is `@Global()` and imported in `app.module.ts:40`. The `@Inject('REDIS')` token is available to all modules without additional imports. Confirmed: all existing guards (SlugCheckThrottleGuard) and services (SuppressionService, WebhookRateLimiter) successfully inject REDIS via this pattern.

#### 3. Application-Level Logging for Failed Attempts
**File**: `apps/api/src/modules/account/account.service.ts`
**Changes**: In `confirmAccountDeletion()`, log failed lookups at WARN level (not audit table, since orgId is unknown for invalid tokens):

```typescript
async confirmAccountDeletion(token: string): Promise<{ deletesAt: string }> {
  const hashedToken = createHash('sha256').update(token).digest('hex');
  // ... existing DB lookup ...
  if (!record) {
    logger.warn(
      { tokenPrefix: token.slice(0, 8), reason: 'not_found_or_expired' },
      'Account deletion token validation failed',
    );
    throw new AppException({ ... });
  }
  // ... rest of confirmation logic ...
}
```

**Why not audit table**: `AuditWriterService.write()` requires `orgId: string` (non-nullable, matching DB schema `audit_events.org_id NOT NULL`). For invalid tokens we cannot determine the org. Application logs (Pino) capture this for ops monitoring without breaking the audit contract.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `account.controller.spec.ts`: Rejects non-hex strings (uppercase-only, special chars, whitespace)
- `account.controller.spec.ts`: Rejects wrong length (63 chars, 65 chars, empty string)
- `account.controller.spec.ts`: Accepts valid 64-char lowercase hex
- `account.controller.spec.ts`: Normalizes uppercase hex to lowercase before processing
- `account-deletion-throttle.guard.spec.ts`: Allows first 5 requests within 1-hour window
- `account-deletion-throttle.guard.spec.ts`: Returns 429 with Retry-After header on 6th request
- `account-deletion-throttle.guard.spec.ts`: Window resets after 1 hour
- `account-deletion-throttle.guard.spec.ts`: Falls back to in-memory when Redis throws error

```typescript
// Test setup for Redis failure:
const mockRedis = { incr: jest.fn(), expire: jest.fn(), ttl: jest.fn() };
mockRedis.incr.mockRejectedValueOnce(new Error('Connection refused'));
// Guard should fall through to checkFallback without throwing
```

- `account.service.spec.ts`: Logs warning with tokenPrefix on failed token lookup

#### Integration Tests:
- POST /api/auth/account/confirm-deletion with `{ token: "AABBCC..." }` (uppercase) normalizes and processes
- POST /api/auth/account/confirm-deletion with `{ token: "not-hex!" }` returns 400
- POST /api/auth/account/confirm-deletion rate-limited after 5 attempts returns 429 with Retry-After

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/api test -- --testPathPattern=account` passes
- [ ] `pnpm --filter @tinyops/api test -- --testPathPattern=account-deletion-throttle` passes
- [ ] TypeScript compiles without errors
- [ ] No `(rule as any)` patterns in modified files

#### Manual Verification:
- [ ] Non-hex token returns 400 immediately (verify no DB query in logs)
- [ ] 6th request in 1 hour returns 429 with numeric Retry-After header
- [ ] Valid lowercase hex token confirms deletion successfully
- [ ] Valid uppercase hex token normalizes and confirms successfully

---

## Phase 2: Webhook Rate Limit Type Safety

### Overview
Replace unsafe `(rule as any).webhookRateLimit` with a type guard. Log at WARN level when fallback to default occurs. Add DB CHECK constraint. Show "Default" badge context in frontend.

### Implementation:

#### 1. Type-Safe Access in Webhook Service
**File**: `apps/api/src/modules/webhooks/webhook.service.ts`
**Changes**: Replace line 201

```typescript
// OLD: const maxPerMinute = (rule as any).webhookRateLimit ?? 60;
// NEW:
const rawLimit = rule.webhookRateLimit;
let maxPerMinute: number;
if (rawLimit === -1) {
  maxPerMinute = -1;
} else if (typeof rawLimit === 'number' && rawLimit > 0) {
  maxPerMinute = rawLimit;
} else {
  maxPerMinute = 60;
  if (rawLimit !== null && rawLimit !== undefined) {
    this.logger.warn(
      { ruleId, rawLimit, rawLimitType: typeof rawLimit },
      'webhookRateLimit invalid value — falling back to default 60/min',
    );
  }
}
```

#### 2. Ensure Rule Type Includes webhookRateLimit
**File**: `packages/shared/src/types/rule.ts`
**Verify**: `webhookRateLimit: number | null` is already in the Rule interface (confirmed at line 31). The `(rule as any)` cast in the service is unnecessary — remove it and rely on the proper type.

**File**: `apps/api/src/modules/webhooks/webhook.service.ts`
**Changes**: Ensure the `rule` parameter/variable type includes `webhookRateLimit: number | null`. If it comes from a DB query, verify the Drizzle select includes this field.

#### 3. Database CHECK Constraint
**File**: New Drizzle migration (generate via `drizzle-kit generate`)
**SQL**:

```sql
-- Verify no existing violations first (should be clean since controller validates on input)
-- SELECT id, webhook_rate_limit FROM rules WHERE webhook_rate_limit IS NOT NULL AND webhook_rate_limit <= 0;

ALTER TABLE rules ADD CONSTRAINT chk_webhook_rate_limit
  CHECK (webhook_rate_limit IS NULL OR webhook_rate_limit > 0);
```

**Design decision**: The CHECK constraint does NOT include `-1` because the API controller (`rules.controller.ts:344`) rejects values < 1. The `-1` "unlimited" semantic is only used internally by the Business plan tier (set directly via migration/admin, never via user API). If the type guard encounters `-1` in the DB, it handles it correctly (passes through as unlimited). The constraint prevents invalid values (0, negative) that would be semantically meaningless.

**Migration safety**: This is a metadata-only change (CHECK constraints don't lock rows). If existing data violates the constraint, the ALTER will fail. Run the verification SELECT first. Existing data should be clean since the rules controller validates input and only allows positive integers or null. Rollback: `ALTER TABLE rules DROP CONSTRAINT chk_webhook_rate_limit;`

#### 4. Frontend "Default" Badge with Context
**File**: `apps/web/src/components/rules/rate-limit-config.tsx`
**Changes**: When `webhookRateLimit` is null, show informational badge with tooltip:

```typescript
{rule.webhookRateLimit === null && (
  <div className="flex items-center gap-1.5">
    <span className="text-2xs px-1.5 py-0.5 rounded-md bg-accent/10 text-accent font-medium">
      Plan default
    </span>
    <span className="text-2xs text-content-tertiary">
      60 requests/min
    </span>
  </div>
)}
```

Uses accent color (not grey) to distinguish from disabled state. Shows the actual numeric value so users know what "default" means.

If plan allows upgrade (not already on business tier), show upgrade path:
```typescript
{rule.webhookRateLimit === null && planMax < Infinity && (
  <a href="/app/settings/billing" className="text-2xs text-accent hover:underline">
    Need more? Upgrade plan
  </a>
)}
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `webhook.service.spec.ts`: Valid positive number used as-is (e.g., 120)
- `webhook.service.spec.ts`: `null` falls back to 60 WITHOUT warning log
- `webhook.service.spec.ts`: `undefined` falls back to 60 WITHOUT warning log
- `webhook.service.spec.ts`: Non-numeric value (e.g., string from corrupted data) falls back to 60 WITH warning log
- `webhook.service.spec.ts`: `-1` (unlimited) passes through correctly
- `webhook.service.spec.ts`: `0` falls back to 60 WITH warning log
- `webhook.service.spec.ts`: Negative numbers (except -1) fall back to 60 WITH warning log

```typescript
// Mock logger to verify warn call:
const warnSpy = jest.spyOn(service['logger'], 'warn');
await service.processWebhook(ruleWithBadLimit);
expect(warnSpy).toHaveBeenCalledWith(
  expect.objectContaining({ rawLimit: 'invalid', rawLimitType: 'string' }),
  expect.stringContaining('falling back to default'),
);
```

#### Integration Tests:
- PUT /api/rules/:id/rate-limit with `{ webhookRateLimit: 0 }` returns validation error
- PUT /api/rules/:id/rate-limit with `{ webhookRateLimit: -2 }` returns validation error
- Migration applies successfully on existing data (no constraint violations)

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/api test -- --testPathPattern=webhook.service` passes
- [ ] `pnpm --filter @tinyops/db drizzle-kit generate` produces migration
- [ ] Migration applies: `DATABASE_URL=<...> pnpm --filter @tinyops/db db:migrate`
- [ ] `grep -r "(rule as any)" apps/api/src/modules/webhooks/` returns zero results
- [ ] TypeScript compiles without errors

#### Manual Verification:
- [ ] Webhook delivery with null rate limit uses default 60 (check X-RateLimit-Limit response header)
- [ ] Webhook delivery with configured limit (e.g., 120) uses that value
- [ ] Frontend shows "Plan default — 60 requests/min" badge when limit is null
- [ ] INSERT INTO rules with `webhook_rate_limit = 0` fails with CHECK violation

---

## Phase 3: Unsubscribe Endpoint Rate Limiting + QR-001 Fix

### Overview
Add rate limiting to all public unsubscribe endpoints. Fix existing QR-001 violation in `unsubscribeFromAll()` by converting loop to batch update. Frontend 429 handling with branded cooldown UI.

### Implementation:

#### 1. Unsubscribe Throttle Guard
**File**: `apps/api/src/common/guards/unsubscribe-throttle.guard.ts` (NEW)
**Changes**: Create guard with these explicit parameters:

```typescript
import { Injectable, Inject, CanActivate, ExecutionContext, HttpException, HttpStatus, OnModuleDestroy } from '@nestjs/common';
import type IORedis from 'ioredis';
import type { Request } from 'express';
import { createHash } from 'crypto';
import { logger } from '../logger';

const WINDOW_MS = 60_000; // 1 minute
const MAX_HITS = 20; // 20/min — allows rapid toggling of ~13 categories without hitting limit
const MAX_FALLBACK_ENTRIES = 1000; // Higher than SlugCheck (500) due to token entropy
const CLEANUP_INTERVAL_MS = 5 * 60_000;

@Injectable()
export class UnsubscribeThrottleGuard implements CanActivate, OnModuleDestroy {
  private readonly fallbackHits = new Map<string, { count: number; resetAt: number }>();
  private readonly cleanupInterval: ReturnType<typeof setInterval>;

  constructor(@Inject('REDIS') private readonly redis: IORedis | null) {
    this.cleanupInterval = setInterval(() => {
      const now = Date.now();
      for (const [key, entry] of this.fallbackHits) {
        if (now > entry.resetAt) this.fallbackHits.delete(key);
      }
    }, CLEANUP_INTERVAL_MS);
  }

  onModuleDestroy(): void {
    clearInterval(this.cleanupInterval);
    this.fallbackHits.clear();
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<Request>();
    const response = context.switchToHttp().getResponse();
    const ip = request.ip ?? request.socket.remoteAddress ?? 'unknown';
    const token = request.params?.token ?? '';
    // Use SHA-256 hash of full token (not prefix) to prevent enumeration via shared prefixes
    const tokenHash = createHash('sha256').update(token).digest('hex').slice(0, 16);
    const key = `unsubscribe:${tokenHash}:${ip}`;

    if (this.redis) {
      return this.checkRedis(key, response);
    }
    return this.checkFallback(key, response);
  }

  private async checkRedis(key: string, response: any): Promise<boolean> {
    try {
      const redisKey = `throttle:${key}`;
      const count = await this.redis!.incr(redisKey);
      if (count === 1) {
        await this.redis!.expire(redisKey, Math.ceil(WINDOW_MS / 1000));
      }
      if (count > MAX_HITS) {
        const ttl = await this.redis!.ttl(redisKey);
        const retryAfter = Math.max(ttl, 1);
        response.setHeader('Retry-After', String(retryAfter));
        throw new HttpException(
          'Too many requests. Please try again shortly.',
          HttpStatus.TOO_MANY_REQUESTS,
        );
      }
      return true;
    } catch (error) {
      if (error instanceof HttpException) throw error;
      logger.warn({ err: error }, 'UnsubscribeThrottle: Redis failed, using fallback');
      return this.checkFallback(key, response);
    }
  }

  private checkFallback(key: string, response: any): boolean {
    if (this.fallbackHits.size >= MAX_FALLBACK_ENTRIES) {
      const oldest = this.fallbackHits.keys().next().value;
      if (oldest) this.fallbackHits.delete(oldest);
    }

    const now = Date.now();
    const entry = this.fallbackHits.get(key);
    if (!entry || now > entry.resetAt) {
      this.fallbackHits.set(key, { count: 1, resetAt: now + WINDOW_MS });
      return true;
    }

    if (entry.count >= MAX_HITS) {
      const retryAfter = Math.ceil((entry.resetAt - now) / 1000);
      response.setHeader('Retry-After', String(Math.max(retryAfter, 1)));
      throw new HttpException(
        'Too many requests. Please try again shortly.',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    entry.count++;
    return true;
  }
}
```

**Why 20/min (not 10)**: A legitimate user managing 13 notification categories + "Unsubscribe All" can generate 14 requests in quick succession. 20/min allows full preference management in one session without hitting the limit. An attacker still can't enumerate tokens (20 attempts/min against 16^64 keyspace is infeasible).

**Why SHA-256 hash of full token (not prefix)**: Using token prefix as rate-limit key leaks information — an attacker could infer active token prefixes by observing which prefixes hit rate limits faster. Hashing the full token ensures rate-limit keys don't reveal token structure.

#### 2. Apply Guard to Unsubscribe Controller
**File**: `apps/api/src/modules/notifications/unsubscribe.controller.ts`
**Changes**: Add guard at controller level

```typescript
@Public()
@UseGuards(UnsubscribeThrottleGuard)
@Controller('api/unsubscribe')
export class UnsubscribeController { ... }
```

#### 3. Fix QR-001 Violation: Batch unsubscribeFromAll
**File**: `apps/api/src/modules/notifications/unsubscribe.controller.ts`
**Changes**: Replace sequential loop with batch update

```typescript
@Post(':token/all')
@HttpCode(200)
async unsubscribeFromAll(@Param('token') token: string) {
  const resolved = await this.resolveToken(token);
  await this.notificationsService.batchDisableNonMandatory(
    resolved.userId,
    resolved.orgId,
  );
  return { success: true };
}
```

**File**: `apps/api/src/modules/notifications/notifications.service.ts`
**Changes**: Add batch method

```typescript
async batchDisableNonMandatory(userId: string, orgId: string): Promise<void> {
  const db = getDb();
  await db
    .update(notificationPreferences)
    .set({ emailEnabled: false, updatedAt: new Date() })
    .where(
      and(
        eq(notificationPreferences.userId, userId),
        eq(notificationPreferences.orgId, orgId),
        not(inArray(notificationPreferences.category, MANDATORY_CATEGORIES)),
      ),
    );
}
```

**Import requirement**: Add `not` to drizzle-orm imports in notifications.service.ts:
```typescript
import { eq, and, desc, isNull, sql, inArray, or, gte, ne, not } from 'drizzle-orm';
```

This satisfies QR-001: single batch update instead of O(n) sequential round-trips.

#### 4. Frontend 429 Handling (Branded Cooldown)
**File**: `apps/web/src/app/unsubscribe/[token]/page.tsx`
**Changes**: Add rate-limit state management with branded UI

```typescript
const [cooldownSeconds, setCooldownSeconds] = useState(0);
const [isRateLimited, setIsRateLimited] = useState(false);
const cooldownRef = useRef<NodeJS.Timeout | null>(null);

const handleRateLimitError = (error: any) => {
  const headerValue = error?.response?.headers?.get?.('retry-after')
    ?? error?.headers?.get?.('retry-after');
  const parsed = parseInt(headerValue ?? '60', 10);
  const retryAfter = Math.max(1, Number.isNaN(parsed) ? 60 : parsed);
  setCooldownSeconds(retryAfter);
  setIsRateLimited(true);

  // Countdown timer
  cooldownRef.current = setInterval(() => {
    setCooldownSeconds((s) => {
      if (s <= 1) {
        setIsRateLimited(false);
        if (cooldownRef.current) clearInterval(cooldownRef.current);
        return 0;
      }
      return s - 1;
    });
  }, 1000);
};

// Cleanup on unmount
useEffect(() => {
  return () => { if (cooldownRef.current) clearInterval(cooldownRef.current); };
}, []);
```

**Cooldown Banner UI** (inline, above preference list):
```typescript
{isRateLimited && (
  <div
    role="alert"
    aria-live="assertive"
    className="rounded-lg border border-amber-500/20 bg-amber-500/5 px-4 py-3 mb-4"
  >
    <div className="flex items-center justify-between">
      <div className="flex items-center gap-2">
        <Clock className="h-4 w-4 text-amber-500" />
        <span className="text-sm text-content-secondary">
          Too many changes at once.
        </span>
      </div>
      <span
        className="text-sm font-mono text-amber-500"
        aria-live="polite"
        aria-label={`Try again in ${cooldownSeconds} seconds`}
      >
        {cooldownSeconds}s
      </span>
    </div>
    <p className="text-xs text-content-tertiary mt-1">
      You can make up to 20 preference changes per minute.
    </p>
  </div>
)}
```

**Toggle state during cooldown**:
```typescript
<button
  role="switch"
  aria-checked={enabled}
  aria-disabled={isRateLimited}
  disabled={isRateLimited || saving[category]}
  className={cn(
    'relative inline-flex h-5 w-9 rounded-full transition-colors',
    isRateLimited && 'opacity-50 cursor-not-allowed',
  )}
  title={isRateLimited ? `Try again in ${cooldownSeconds}s` : undefined}
>
```

**Per-category loading state** (inline spinner during save):
```typescript
// Each toggle shows its own loading state:
<div className="flex items-center gap-2">
  <button role="switch" aria-checked={enabled} disabled={isRateLimited || saving[category]}>
    {/* toggle switch */}
  </button>
  {saving[category] && (
    <span className="h-3 w-3 animate-spin rounded-full border-2 border-accent border-t-transparent" aria-label="Saving..." />
  )}
  {saved[category] && (
    <Check className="h-3 w-3 text-green-500 animate-in fade-in duration-200" aria-label="Saved" />
  )}
</div>
```

**Semantic grouping** (fieldset for preferences):
```typescript
<fieldset disabled={isRateLimited} aria-describedby="rate-limit-banner">
  <legend className="sr-only">Notification Preferences</legend>
  {/* preference toggles */}
</fieldset>
```

**Mandatory category explanation**:
```typescript
{pref.mandatory && (
  <div className="flex items-center gap-1 mt-0.5">
    <Lock className="h-3 w-3 text-content-tertiary" aria-hidden="true" />
    <span className="text-2xs text-content-tertiary">
      Required for account security
    </span>
  </div>
)}
```

**Cooldown persistence** (survives page reload):
```typescript
// On rate limit: persist to sessionStorage
const cooldownKey = `unsubscribe-cooldown-${tokenHash}`;
sessionStorage.setItem(cooldownKey, String(Date.now() + retryAfter * 1000));

// On mount: check for active cooldown
useEffect(() => {
  const stored = sessionStorage.getItem(cooldownKey);
  if (stored) {
    const remaining = Math.ceil((Number(stored) - Date.now()) / 1000);
    if (remaining > 0) {
      setCooldownSeconds(remaining);
      setIsRateLimited(true);
      // Start countdown...
    } else {
      sessionStorage.removeItem(cooldownKey);
    }
  }
}, []);
```

**Expired token page** (shown when resolveToken returns 404):
```typescript
// In error handling when token is expired/invalid:
{tokenError === 'expired' && (
  <div className="text-center py-12 space-y-4">
    <div className="inline-flex h-12 w-12 items-center justify-center rounded-full bg-amber-500/10">
      <Clock className="h-6 w-6 text-amber-500" />
    </div>
    <h2 className="text-lg font-medium">This link has expired</h2>
    <p className="text-sm text-content-secondary max-w-sm mx-auto">
      Unsubscribe links expire after 1 year. You can manage your notification
      preferences from your account settings.
    </p>
    <Button variant="outline" size="sm" asChild>
      <a href="/app/settings/notifications">Go to notification settings</a>
    </Button>
  </div>
)}
```

**Inline confirmation toast on toggle** (per consumer review):
```typescript
// After successful toggle:
toast.success(
  enabled ? `${categoryLabel} notifications enabled` : `${categoryLabel} notifications disabled`,
  { duration: 3000 },
);
```

**Accessibility**: `role="alert"` with `aria-live="assertive"` announces rate limit to screen readers. `aria-disabled` on toggles during cooldown. Title attribute provides tooltip context. `<fieldset>` groups preferences semantically. Per-category loading announced via `aria-label="Saving..."`. Skip link from banner to first toggle via `aria-describedby`.

**Transitions and animations** (brand-appropriate):
```typescript
// Cooldown banner entrance/exit:
className="animate-in slide-in-from-top-2 fade-in duration-300 ease-out"

// Toggle switch animation:
className="transition-colors duration-200 ease-in-out"

// Saved checkmark:
className="animate-in fade-in zoom-in-75 duration-200"

// Security event cards (Phase 7) entrance stagger:
style={{ animationDelay: `${index * 50}ms` }}
className="animate-in fade-in slide-in-from-bottom-1 duration-300"
```

**Mobile responsive adjustments** (320px+):
```typescript
// Cooldown banner: stack on mobile
className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1"

// Security event cards (Phase 7): full-width on mobile
className="p-2.5 sm:p-3"

// Touch target minimum: 44x44px on all interactive elements
className="min-h-[44px] min-w-[44px]"
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `unsubscribe-throttle.guard.spec.ts`: Allows 20 requests within 60s window
- `unsubscribe-throttle.guard.spec.ts`: Returns 429 on 21st request
- `unsubscribe-throttle.guard.spec.ts`: Different token hashes have independent limits
- `unsubscribe-throttle.guard.spec.ts`: Same token, different IPs have independent limits
- `unsubscribe-throttle.guard.spec.ts`: Window resets after 60s
- `unsubscribe-throttle.guard.spec.ts`: Falls back to in-memory when Redis throws

```typescript
// Redis failure test setup:
const mockRedis = { incr: jest.fn(), expire: jest.fn(), ttl: jest.fn() };
mockRedis.incr.mockRejectedValueOnce(new Error('ECONNREFUSED'));
// Verify guard falls through to checkFallback
```

- `unsubscribe-throttle.guard.spec.ts`: Sets Retry-After header on 429 response
- `unsubscribe-throttle.guard.spec.ts`: Uses SHA-256 hash of token (not prefix) in key
- `notifications.service.spec.ts`: `batchDisableNonMandatory` updates all non-mandatory in single query
- `notifications.service.spec.ts`: `batchDisableNonMandatory` does NOT disable mandatory categories

#### Integration Tests:
- GET /api/unsubscribe/:token rate-limited after 20 requests → 429 with Retry-After
- POST /api/unsubscribe/:token/all uses batch update (single SQL statement, not loop)

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/api test -- --testPathPattern=unsubscribe-throttle` passes
- [ ] `pnpm --filter @tinyops/api test -- --testPathPattern=unsubscribe` passes
- [ ] `pnpm --filter @tinyops/web build` compiles without errors
- [ ] TypeScript compiles without errors
- [ ] No sequential loop remains in `unsubscribeFromAll` (QR-001 satisfied)

#### Manual Verification:
- [ ] 21st rapid request returns 429 with numeric Retry-After header
- [ ] Toggling 13 categories in sequence does NOT trigger rate limit (within 20/min)
- [ ] Frontend shows amber cooldown banner when 429 received
- [ ] Countdown timer decrements every second, re-enables toggles when it reaches 0
- [ ] Screen reader announces "Too many changes at once" when banner appears

---

## Phase 4: Audit Logging for Preference Changes

### Overview
Track all notification preference changes with source attribution. Add `updatedBy` and `updatedVia` columns. Write audit events for every preference modification. Update `AuditWriterService` to accept nullable `actorId` (matching DB schema).

### Prerequisites
- Phase 3 complete (batch method exists in notifications service)

### Implementation:

#### 1. Update AuditWriter Interface
**File**: `apps/api/src/common/services/audit-writer.service.ts`
**Changes**: Allow `actorId` to be null (matches DB schema where `actor_id` is nullable with `onDelete: 'set null'`)

```typescript
interface AuditEventPayload {
  orgId: string;
  actorId: string | null;  // Changed from string — DB allows null
  action: string;
  resourceType: string;
  resourceId: string | null;
  resourceName: string | null;
  metadata: Record<string, unknown> | null;
}
```

**Rationale**: The DB schema (`audit-events.ts:12`) defines `actorId` without `.notNull()` — it's nullable with `onDelete: 'set null'`. The TypeScript interface was overly strict. System-initiated events (e.g., cron jobs) legitimately have no actor.

#### 2. Schema Migration — Add Tracking Columns
**File**: New Drizzle migration
**SQL**:

```sql
ALTER TABLE notification_preferences
  ADD COLUMN updated_by UUID REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN updated_via VARCHAR(30) NOT NULL DEFAULT 'authenticated';

COMMENT ON COLUMN notification_preferences.updated_via IS
  'Source of last update: authenticated (dashboard), unsubscribe_token (email link), system (automatic)';
COMMENT ON COLUMN notification_preferences.updated_by IS
  'User who last modified this preference. NULL for rows that have never been explicitly updated.';
```

**Migration safety**: Adding nullable column + column with DEFAULT are both non-blocking in PostgreSQL (no full table rewrite). Existing rows get `updated_via = 'authenticated'` (appropriate default since they were created via authenticated flows or system initialization). `updated_by = NULL` for existing rows is acceptable — represents "historical, source unknown."

#### 3. Update Drizzle Schema
**File**: `packages/db/src/schema/notification-preferences.ts`
**Changes**: Add columns with proper type annotations

```typescript
updatedBy: uuid('updated_by').references(() => users.id, { onDelete: 'set null' }),
updatedVia: varchar('updated_via', { length: 30 }).notNull().default('authenticated'),
```

#### 4. Define Source Constants
**File**: `packages/shared/src/constants/notification-sources.ts` (NEW)
**Changes**: Shared constants for `updatedVia` values (satisfies QR-012: no hardcoded enum strings)

```typescript
export const NOTIFICATION_UPDATE_SOURCES = {
  AUTHENTICATED: 'authenticated',
  UNSUBSCRIBE_TOKEN: 'unsubscribe_token',
  SYSTEM: 'system',
} as const;

export type NotificationUpdateSource =
  (typeof NOTIFICATION_UPDATE_SOURCES)[keyof typeof NOTIFICATION_UPDATE_SOURCES];
```

#### 5. Update NotificationsService.updatePreference
**File**: `apps/api/src/modules/notifications/notifications.service.ts`
**Changes**: Add optional `options` parameter to existing signature. All existing callers pass 4 args and remain valid (5th param is optional with defaults).

**Backward compatibility**: The new parameter is optional with defaults. All existing call sites (unsubscribe.controller.ts, notifications.controller.ts, etc.) pass only the first 4 arguments and will continue to work unchanged, defaulting to `source: 'authenticated'` and `actorId: userId`.

```typescript
async updatePreference(
  userId: string,
  orgId: string,
  category: string,
  updates: { emailEnabled?: boolean; emailFrequency?: string },
  options?: { source?: NotificationUpdateSource; actorId?: string | null },
): Promise<void> {
  const source = options?.source ?? NOTIFICATION_UPDATE_SOURCES.AUTHENTICATED;
  const actorId = options?.actorId ?? userId;

  // Get old value for audit
  const [existing] = await db.select().from(notificationPreferences)
    .where(and(
      eq(notificationPreferences.userId, userId),
      eq(notificationPreferences.orgId, orgId),
      eq(notificationPreferences.category, category),
    )).limit(1);

  // Perform update
  await db.update(notificationPreferences)
    .set({
      ...update,
      updatedAt: new Date(),
      updatedBy: actorId,
      updatedVia: source,
    })
    .where(and(
      eq(notificationPreferences.userId, userId),
      eq(notificationPreferences.orgId, orgId),
      eq(notificationPreferences.category, category),
    ));

  // Fire-and-forget audit write
  void this.auditWriter.write({
    orgId,
    actorId,
    action: 'notification.preference_changed',
    resourceType: 'notification_preference',
    resourceId: existing?.id ?? null,
    resourceName: category,
    metadata: {
      category,
      changes: update,
      previousValues: existing ? { emailEnabled: existing.emailEnabled, emailFrequency: existing.emailFrequency } : null,
      source,
    },
  });
}
```

#### 6. Module Registration: Provide AuditWriter in Notifications Module
**File**: `apps/api/src/modules/notifications/notifications.module.ts`
**Changes**: Import and provide `AuditWriterService` for injection into UnsubscribeController

```typescript
import { AuditWriterService } from '../../common/services/audit-writer.service';

@Module({
  // ... existing config ...
  providers: [
    // ... existing providers ...
    AuditWriterService,
  ],
})
```

Also update UnsubscribeController constructor to inject new dependencies:
```typescript
constructor(
  private readonly notificationsService: NotificationsService,
  private readonly suppressionService: SuppressionService,
  private readonly emailQueueService: EmailQueueService,
  private readonly auditWriter: AuditWriterService,
) {}
```

**Note**: `SuppressionService` and `EmailQueueService` are already provided in notifications.module.ts. Only `AuditWriterService` needs to be added.

#### 7. Update Unsubscribe Controller to Pass Source
**File**: `apps/api/src/modules/notifications/unsubscribe.controller.ts`
**Changes**: Pass source context on all preference updates

```typescript
await this.notificationsService.updatePreference(
  resolved.userId,
  resolved.orgId,
  category,
  { emailEnabled: false },
  { source: NOTIFICATION_UPDATE_SOURCES.UNSUBSCRIBE_TOKEN, actorId: resolved.userId },
);
```

#### 7. Update batchDisableNonMandatory to Include Source
**File**: `apps/api/src/modules/notifications/notifications.service.ts`
**Changes**: Batch method also sets source and writes single audit event

```typescript
async batchDisableNonMandatory(
  userId: string,
  orgId: string,
  source: NotificationUpdateSource = NOTIFICATION_UPDATE_SOURCES.UNSUBSCRIBE_TOKEN,
): Promise<void> {
  const db = getDb();
  await db
    .update(notificationPreferences)
    .set({
      emailEnabled: false,
      updatedAt: new Date(),
      updatedBy: userId,
      updatedVia: source,
    })
    .where(
      and(
        eq(notificationPreferences.userId, userId),
        eq(notificationPreferences.orgId, orgId),
        not(inArray(notificationPreferences.category, MANDATORY_CATEGORIES)),
      ),
    );

  // Single audit event for bulk action
  void this.auditWriter.write({
    orgId,
    actorId: userId,
    action: 'notification.bulk_preferences_changed',
    resourceType: 'notification_preference',
    resourceId: null,
    resourceName: 'all_non_mandatory',
    metadata: { action: 'disable_all', source },
  });
}
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `audit-writer.service.spec.ts`: Accepts `actorId: null` without TypeScript error
- `notifications.service.spec.ts`: `updatePreference` with unsubscribe_token source sets `updatedVia` correctly
- `notifications.service.spec.ts`: `updatePreference` with authenticated source sets `updatedVia` correctly
- `notifications.service.spec.ts`: Audit event includes old and new values
- `notifications.service.spec.ts`: `batchDisableNonMandatory` writes single audit event (not N events)

#### Integration Tests:
- POST /api/unsubscribe/:token/category/:cat → `notification_preferences.updated_via = 'unsubscribe_token'`
- Preference change via authenticated settings → `notification_preferences.updated_via = 'authenticated'`
- `audit_events` table has record after preference change

### Success Criteria:

#### Automated Verification:
- [ ] Migration applies cleanly: `DATABASE_URL=<...> pnpm --filter @tinyops/db db:migrate`
- [ ] `pnpm --filter @tinyops/api test -- --testPathPattern=notifications` passes
- [ ] `pnpm --filter @tinyops/api test -- --testPathPattern=audit-writer` passes
- [ ] TypeScript compiles — `actorId: string | null` accepted everywhere

#### Manual Verification:
- [ ] Toggle preference via unsubscribe link → `audit_events` record with source = 'unsubscribe_token'
- [ ] Toggle preference via settings → `audit_events` record with source = 'authenticated'
- [ ] Bulk disable → single audit event with action = 'notification.bulk_preferences_changed'

---

## Phase 5: Email Alerts on Preference Change via Unsubscribe Token

### Overview
When notification preferences are disabled through an unsubscribe token, send the user an email alert. Only fires for disable actions (not re-enable — that's clearly intentional). Suppressed per-category per-user within 1 hour to prevent alert spam. Bulk "unsubscribe all" sends a single consolidated alert listing all disabled categories.

### Prerequisites
- Phase 4 complete (updatedVia column exists, audit events written)

### Implementation:

#### 1. Email Template
**File**: `packages/email/src/templates/preference-change-alert.tsx` (NEW)
**Changes**: React Email template with premium brand voice

```typescript
interface PreferenceChangeAlertProps {
  userName: string;
  categories: string[];  // One or more categories that were disabled
  timestamp: string;
  resetUrl: string;      // /app/settings/notifications
  securityUrl: string;   // /app/settings/account (security activity)
  revokeUrl: string;     // Direct link to revoke tokens
}

// Subject: "Your notification preferences were changed"
//
// Body structure:
// - Greeting: "Hi {userName},"
// - What happened: "{N} notification categories were just disabled via an email unsubscribe link:"
//   - Bulleted list of category labels
// - Timestamp: "Changed on {formatted date}"
// - If this was you: "If you made this change, no action needed."
// - If not: "If you didn't do this:"
//   - "Re-enable notifications in your settings"
//   - "Revoke all unsubscribe links to prevent further changes"
//   - "Review recent account activity"
// - CTAs: [View my preferences] [Review security activity]
// - Footer: Standard email footer with unsubscribe (mandatory category: billing/security)
```

**Brand voice**: Confident, factual, empowering. No corporate passive voice. No alarm language unless multiple categories disabled simultaneously.

**Suppression transparency** (include in email footer):
```
You'll receive this alert at most once per hour, even if multiple changes are made.
```

**Email rendering**: Use existing React Email components from `packages/email/src/components/layout.tsx` for cross-client compatibility (Outlook, Gmail, Apple Mail). Follow existing template patterns (see `account-deletion-confirm.tsx` for reference). Test with `pnpm --filter @tinyops/email build` to verify rendering.

#### 2. Trigger Alert After Unsubscribe Token Preference Change
**File**: `apps/api/src/modules/notifications/unsubscribe.controller.ts`
**Changes**: After successful disable via token, queue alert with suppression check

```typescript
// In unsubscribeFromCategory, after updatePreference:
if (/* action is disable */) {
  await this.queuePreferenceChangeAlert(resolved.userId, resolved.orgId, [category]);
}

// In unsubscribeFromAll (via batchDisableNonMandatory):
// Pass categories to alert method
const disabledCategories = Object.keys(DEFAULT_PREFERENCES)
  .filter((c) => !MANDATORY_CATEGORIES.includes(c));
await this.queuePreferenceChangeAlert(resolved.userId, resolved.orgId, disabledCategories);
```

#### 3. Alert Queueing with Suppression
**File**: `apps/api/src/modules/notifications/unsubscribe.controller.ts`
**Changes**: Private method with per-user suppression (not per-token, not per-category — per-user to batch alerts)

```typescript
private async queuePreferenceChangeAlert(
  userId: string,
  orgId: string,
  categories: string[],
): Promise<void> {
  // Suppress: max 1 alert per user+org per hour (org-scoped to prevent cross-org leakage)
  const suppressionKey = `pref-change-alert:${orgId}:${userId}`;
  const suppressed = await this.suppressionService.isSuppressed(
    orgId,
    'preference_change',
    suppressionKey,
  );
  if (suppressed) return;

  // Look up user email — only alert verified addresses
  const user = await this.getUserForAlert(userId);
  if (!user?.email || !user.emailVerified) return;

  const frontendUrl = appConfig.frontendUrl;
  await this.emailQueueService.queueEmail({
    to: user.email,
    subject: 'Your notification preferences were changed',
    templateId: 'preference-change-alert',
    data: {
      userName: user.name ?? 'there',
      categories,
      timestamp: new Date().toISOString(),
      resetUrl: `${frontendUrl}/app/settings/notifications`,
      securityUrl: `${frontendUrl}/app/settings/account`,
      revokeUrl: `${frontendUrl}/app/settings/notifications?action=revoke`,
    },
    notificationId: null,
  });
}
```

**QR-009 compliance**: The alert queueing is fire-and-forget (`void this.queuePreferenceChangeAlert(...)`). Wrap with ERROR-level catch to satisfy QR-009:
```typescript
void this.queuePreferenceChangeAlert(resolved.userId, resolved.orgId, [category])
  .catch((err) => logger.error({ err, userId: resolved.userId }, 'Failed to queue preference change alert'));
```

**Suppression is atomic**: `SuppressionService.isSuppressed()` uses Redis `SET NX EX` (set-if-not-exists with expiry) — a single atomic operation that both checks and marks suppression. No race condition between check and set.

**Why per-user+org suppression**: Includes orgId to prevent cross-org suppression leakage if same user belongs to multiple orgs. If a user rapidly disables 5 categories individually, they receive ONE alert listing all changes, not 5 separate emails. The 1-hour window batches changes naturally.

**Why not per-token suppression**: Token revocation (Phase 6) generates a new token. Per-user suppression ensures alerts work correctly across token rotations.

**Email verification check**: Only sends alerts to verified email addresses. If user's email changed and isn't re-verified, alert won't reach attacker-controlled address. If email is unverified, user must verify before alerts are enabled (existing auth flow handles this).

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `unsubscribe.controller.spec.ts`: Email queued when category disabled via token
- `unsubscribe.controller.spec.ts`: Email NOT queued when category re-enabled via token
- `unsubscribe.controller.spec.ts`: Email NOT queued when preference changed via authenticated settings
- `unsubscribe.controller.spec.ts`: Email suppressed for same user within 1 hour
- `unsubscribe.controller.spec.ts`: "Unsubscribe All" sends single alert with all category names
- `unsubscribe.controller.spec.ts`: Alert email uses correct `queueEmail` signature (templateId, data fields)

```typescript
// Verify correct API call:
expect(emailQueueService.queueEmail).toHaveBeenCalledWith({
  to: 'user@example.com',
  subject: 'Your notification preferences were changed',
  templateId: 'preference-change-alert',
  data: expect.objectContaining({ categories: ['rule_alerts'] }),
  notificationId: null,
});
```

#### Integration Tests:
- POST /api/unsubscribe/:token/category/:cat (disable) → email job in BullMQ queue
- POST /api/unsubscribe/:token/category/:cat/enable → no email job
- Two disables within 1 hour → only 1 email job (suppression)

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/email build` compiles new template
- [ ] `pnpm --filter @tinyops/api test -- --testPathPattern=unsubscribe` passes
- [ ] TypeScript compiles without errors
- [ ] No references to `enqueue()` or `props` field (uses correct `queueEmail`/`data` API)

#### Manual Verification:
- [ ] Disable category via unsubscribe link → alert email received within minutes
- [ ] Re-enable same category → no alert email
- [ ] Disable 3 categories in quick succession → only 1 email (suppression)
- [ ] "Unsubscribe All" → single email listing all disabled categories
- [ ] Email includes working links to settings, security activity, and revoke

---

## Phase 6: Frontend Hardening & Recovery UX

### Overview
Resend deletion email button with state feedback. Token revocation with consequence warning. Token expiry visibility. Apply AccountDeletionThrottleGuard to resend endpoint.

### Prerequisites
- Phase 1 complete (throttle guard exists)
- Phase 3 complete (frontend 429 pattern established)

### Implementation:

#### 1. Resend Deletion Email — Backend
**File**: `apps/api/src/modules/account/account.controller.ts`
**Changes**: Add rate-limited resend endpoint

```typescript
@Post('resend-deletion-email')
@UseGuards(JwtGuard, AccountDeletionThrottleGuard)
async resendDeletionEmail(@Req() req: AuthenticatedRequest) {
  return this.accountService.resendDeletionEmail(req.user.userId);
}
```

**File**: `apps/api/src/modules/account/account.service.ts`
**Changes**: Full implementation of `resendDeletionEmail()`

```typescript
async resendDeletionEmail(userId: string): Promise<{ sentAt: string; expiresAt: string }> {
  const db = getDb();

  // Verify user has pending deletion (token requested but not confirmed)
  const [user] = await db.select().from(users)
    .where(eq(users.id, userId)).limit(1);

  if (!user || user.deletionStatus !== 'pending_deletion') {
    throw new AppException({
      code: 'INVALID_STATE',
      message: 'No pending deletion request to resend.',
      status: HttpStatus.BAD_REQUEST,
    });
  }

  // Check if token exists and is not expired
  if (!user.deletionConfirmToken || !user.deletionConfirmTokenExpiresAt) {
    throw new AppException({
      code: 'INVALID_STATE',
      message: 'No active deletion token. Please request deletion again.',
      status: HttpStatus.BAD_REQUEST,
    });
  }

  // Generate fresh token, invalidate old one
  const rawToken = randomBytes(32).toString('hex');
  const hashedToken = createHash('sha256').update(rawToken).digest('hex');
  const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000); // 24 hours

  await db.update(users).set({
    deletionConfirmToken: hashedToken,
    deletionConfirmTokenExpiresAt: expiresAt,
  }).where(eq(users.id, userId));

  // Send email with new token
  await this.sendDeletionConfirmationEmail(user.email, user.name, rawToken);

  return {
    sentAt: new Date().toISOString(),
    expiresAt: expiresAt.toISOString(),
  };
}
```

**Rate limiting**: Uses same `AccountDeletionThrottleGuard` (5/hour) as confirm-deletion. Authenticated users are additionally protected by JwtGuard.

**Why authenticated-only (not public)**: Resend requires knowing the user's current email address. A public resend endpoint would need email verification to prevent abuse (sending deletion emails to arbitrary addresses). Since users requesting deletion are already authenticated, requiring JwtGuard is sufficient. If a user loses access entirely, they can use the standard "forgot password" flow to regain access, then resend from settings.

#### 2. Resend Deletion Email — Frontend
**File**: Account settings danger zone component (find where deletion status is shown)
**Changes**: Show contextual UI based on deletion state

```typescript
// When deletionStatus === 'pending_deletion' and token exists:
<div className="rounded-lg border border-destructive/20 bg-destructive/5 p-4">
  <div className="flex items-center justify-between mb-2">
    <h4 className="text-sm font-medium text-content-primary">
      Account Deletion Pending
    </h4>
    <span className="text-2xs text-content-tertiary">
      Confirmation link sent {formatRelativeDate(sentAt)}
    </span>
  </div>
  <p className="text-sm text-content-secondary mb-3">
    Check your email for the confirmation link. It expires in {formatRelativeDate(expiresAt)}.
  </p>
  <div className="flex gap-2">
    <Button
      variant="outline"
      size="sm"
      onClick={handleResend}
      disabled={resending}
      aria-label="Resend deletion confirmation email"
    >
      {resending ? <Spinner className="h-3 w-3" /> : null}
      {resending ? 'Sending...' : 'Resend link'}
    </Button>
    <Button
      variant="ghost"
      size="sm"
      onClick={handleCancelDeletion}
      aria-label="Cancel account deletion"
    >
      Cancel deletion
    </Button>
  </div>
  {resendSuccess && (
    <p className="text-xs text-green-600 mt-2" role="status">
      New confirmation link sent. Previous links are no longer valid.
    </p>
  )}
</div>
```

**Loading states**: Button shows spinner during request. Success/error feedback inline. Previous link invalidation communicated clearly.

#### 3. Token Revocation — Backend
**File**: `apps/api/src/modules/notifications/notifications.controller.ts`
**Changes**: Add revocation endpoint

```typescript
@Post('revoke-unsubscribe-token')
@UseGuards(JwtGuard)
async revokeUnsubscribeToken(@Req() req: AuthenticatedRequest) {
  await this.notificationsService.revokeUnsubscribeToken(
    req.user.userId,
    req.user.orgId,
  );

  // Audit the revocation
  void this.auditWriter.write({
    orgId: req.user.orgId,
    actorId: req.user.userId,
    action: 'notification.unsubscribe_token_revoked',
    resourceType: 'unsubscribe_token',
    resourceId: null,
    resourceName: null,
    metadata: { revokedAt: new Date().toISOString() },
  });

  return {
    ok: true,
    message: 'Unsubscribe links revoked. New links will appear in your next email.',
  };
}
```

**File**: `apps/api/src/modules/notifications/notifications.service.ts`
**Changes**: Add revocation method

```typescript
async revokeUnsubscribeToken(userId: string, orgId: string): Promise<void> {
  const db = getDb();
  await db.delete(unsubscribeTokens)
    .where(and(
      eq(unsubscribeTokens.userId, userId),
      eq(unsubscribeTokens.orgId, orgId),
    ));
  // Next email send will auto-generate a new token (existing flow)
}
```

#### 4. Token Revocation — Frontend with Consequence Warning
**File**: Notification settings page
**Changes**: Button with confirmation dialog

```typescript
// Revocation button:
<Button
  variant="outline"
  size="sm"
  onClick={() => setShowRevokeConfirm(true)}
  className="text-destructive border-destructive/30 hover:bg-destructive/5"
>
  Revoke unsubscribe links
</Button>

// Confirmation dialog:
<AlertDialog open={showRevokeConfirm} onOpenChange={setShowRevokeConfirm}>
  <AlertDialogContent>
    <AlertDialogHeader>
      <AlertDialogTitle>Revoke unsubscribe links?</AlertDialogTitle>
      <AlertDialogDescription className="space-y-2">
        <p>This will permanently invalidate all unsubscribe links in emails you've already received.</p>
        <ul className="list-disc pl-4 text-sm space-y-1">
          <li>Old unsubscribe links will show "link expired" if clicked</li>
          <li>New links will be generated in your next email</li>
          <li>This cannot be undone</li>
        </ul>
      </AlertDialogDescription>
    </AlertDialogHeader>
    <AlertDialogFooter>
      <AlertDialogCancel>Cancel</AlertDialogCancel>
      <AlertDialogAction
        onClick={handleRevoke}
        className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
      >
        {revoking ? <Spinner className="h-3 w-3 mr-1" /> : null}
        I understand, revoke
      </AlertDialogAction>
    </AlertDialogFooter>
  </AlertDialogContent>
</AlertDialog>

// Success feedback:
{revokeSuccess && (
  <div className="flex items-center gap-2 mt-2" role="status">
    <Check className="h-3 w-3 text-green-600" />
    <span className="text-xs text-content-secondary">
      Links revoked. New ones will appear in your next email.
    </span>
  </div>
)}
```

#### 5. Token Expiry Visibility on Unsubscribe Page
**File**: `apps/api/src/modules/notifications/unsubscribe.controller.ts`
**Changes**: Return `expiresAt` in GET /:token response

```typescript
@Get(':token')
async getPreferences(@Param('token') token: string) {
  const resolved = await this.resolveToken(token);
  const prefs = await this.notificationsService.getAllPreferences(
    resolved.userId,
    resolved.orgId,
  );
  return { preferences: prefs, expiresAt: resolved.expiresAt };
}
```

Update `resolveToken` to return `expiresAt`:
```typescript
private async resolveToken(token: string): Promise<{ userId: string; orgId: string; expiresAt: string | null }> {
  // ... existing query, add expiresAt to select ...
  return { userId: record.userId, orgId: record.orgId, expiresAt: record.expiresAt?.toISOString() ?? null };
}
```

**File**: `apps/web/src/app/unsubscribe/[token]/page.tsx`
**Changes**: Show expiry prominently at top of page (above fold)

```typescript
{expiresAt && (
  <div className="flex items-center gap-2 rounded-md bg-surface-secondary/50 px-3 py-2 mb-4">
    <Clock className="h-3.5 w-3.5 text-content-tertiary" />
    <span className="text-xs text-content-secondary">
      This link expires {formatRelativeDate(expiresAt)}
    </span>
  </div>
)}
```

Placed above the preference list (not buried below). Uses relative formatting ("in 5 days", "in 2 hours"). If expired, the `resolveToken` method already throws 404 before reaching this point.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `account.service.spec.ts`: `resendDeletionEmail` generates new token, invalidates old
- `account.service.spec.ts`: `resendDeletionEmail` rejects if `deletionStatus !== 'pending_deletion'`
- `account.service.spec.ts`: `resendDeletionEmail` rejects if no existing token
- `notifications.service.spec.ts`: `revokeUnsubscribeToken` deletes token from DB
- `unsubscribe.controller.spec.ts`: GET /:token returns `expiresAt` field

#### Integration Tests:
- POST /api/auth/account/resend-deletion-email generates new token and sends email
- POST /api/auth/account/resend-deletion-email rate-limited after 5 attempts
- POST /api/notifications/revoke-unsubscribe-token deletes token
- Old unsubscribe token returns 404 after revocation
- GET /api/unsubscribe/:token includes `expiresAt` in response

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/api test -- --testPathPattern=account` passes
- [ ] `pnpm --filter @tinyops/api test -- --testPathPattern=notifications` passes
- [ ] `pnpm --filter @tinyops/web build` compiles without errors
- [ ] TypeScript compiles without errors

#### Manual Verification:
- [ ] "Resend link" button shows spinner, then success message with "Previous links are no longer valid"
- [ ] "Resend link" returns 429 after 5 attempts with Retry-After header
- [ ] "Revoke unsubscribe links" shows confirmation dialog with consequences list
- [ ] After revocation, old unsubscribe link shows "link expired" page
- [ ] Token expiry date shown at top of unsubscribe page in relative format
- [ ] All buttons have proper aria-labels for screen readers

---

## Phase 7: Security Activity Page

### Overview
User-facing security event log showing account-sensitive operations. Card-based layout (not table) for mobile compatibility. Visual severity indicators. Event-specific context/guidance so users know whether to act. Filtering and pagination.

### Prerequisites
- Phase 4 complete (audit events exist to query)

### Implementation:

#### 1. API Endpoint — User Security Events
**File**: `apps/api/src/modules/account/account.controller.ts`
**Changes**: Paginated endpoint with cursor-based pagination

```typescript
@Get('security-events')
@UseGuards(JwtGuard)
async getSecurityEvents(
  @Req() req: AuthenticatedRequest,
  @Query('limit') limitParam?: string,
  @Query('before') beforeParam?: string,  // Cursor: ISO timestamp of last item
  @Query('period') period?: string,       // '7d', '30d', '90d'
) {
  const limit = Math.min(Math.max(Number(limitParam) || 20, 1), 50);
  const before = beforeParam ? new Date(beforeParam) : undefined;
  return this.accountService.getSecurityEvents(
    req.user.userId,
    req.user.orgId,
    { limit, before, period },
  );
}
```

#### 2. Account Service — Complete Query Implementation
**File**: `apps/api/src/modules/account/account.service.ts`
**Changes**: Paginated, filtered query using existing indexes

```typescript
private static readonly SECURITY_ACTIONS = [
  'account.deletion_requested',
  'account.deletion_confirmed',
  'account.deletion_cancelled',
  'notification.preference_changed',
  'notification.bulk_preferences_changed',
  'notification.unsubscribe_token_revoked',
  'auth.login',
  'auth.password_changed',
  'auth.session_revoked',
] as const;

async getSecurityEvents(
  userId: string,
  orgId: string,
  options: { limit: number; before?: Date; period?: string },
): Promise<{ events: SecurityEvent[]; hasMore: boolean }> {
  const db = getDb();
  const { limit, before, period } = options;

  // Calculate period start
  let periodStart: Date | undefined;
  if (period === '7d') periodStart = new Date(Date.now() - 7 * 86_400_000);
  else if (period === '30d') periodStart = new Date(Date.now() - 30 * 86_400_000);
  else if (period === '90d') periodStart = new Date(Date.now() - 90 * 86_400_000);

  const conditions = [
    eq(auditEvents.orgId, orgId),
    inArray(auditEvents.action, [...AccountService.SECURITY_ACTIONS]),
    or(
      eq(auditEvents.actorId, userId),
      and(
        eq(auditEvents.resourceType, 'account'),
        eq(auditEvents.resourceId, userId),
      ),
    ),
  ];

  if (before) conditions.push(lt(auditEvents.createdAt, before));
  if (periodStart) conditions.push(gte(auditEvents.createdAt, periodStart));

  const events = await db
    .select()
    .from(auditEvents)
    .where(and(...conditions))
    .orderBy(desc(auditEvents.createdAt))
    .limit(limit + 1); // Fetch one extra to determine hasMore

  const hasMore = events.length > limit;
  if (hasMore) events.pop();

  return {
    events: events.map(this.formatSecurityEvent),
    hasMore,
  };
}

private formatSecurityEvent(event: typeof auditEvents.$inferSelect): SecurityEvent {
  const metadata = event.metadata as Record<string, unknown> | null;
  return {
    id: event.id,
    action: event.action,
    label: SECURITY_EVENT_LABELS[event.action] ?? event.action,
    severity: SECURITY_EVENT_SEVERITY[event.action] ?? 'info',
    source: metadata?.source as string ?? 'authenticated',
    ipAddress: metadata?.ipAddress as string | undefined,
    userAgent: metadata?.userAgent as string | undefined,
    details: metadata,
    createdAt: event.createdAt?.toISOString() ?? null,
  };
}
```

**IP/device context in audit metadata** (captured at controller level):
When writing audit events from controllers, include request context:
```typescript
metadata: {
  ...existingMetadata,
  ipAddress: request.ip,
  userAgent: request.headers['user-agent']?.slice(0, 200), // Truncate for storage
}
```

This allows security activity to show "From: 192.168.1.x (Chrome on macOS)" giving users enough context to identify if actions were theirs. User-agent is truncated to 200 chars to prevent storage bloat.
```

**Index usage**: Query filters on `orgId` + `createdAt` (covered by `idx_audit_events_org_created`) and `actorId` (covered by `idx_audit_events_actor`). PostgreSQL optimizer will use whichever is more selective. For most users, the actor index is best.

**Cursor pagination**: Uses `before` timestamp (not offset) to avoid race conditions with new events being inserted. `hasMore` determined by fetching limit+1 rows.

#### 3. Security Event Constants
**File**: `packages/shared/src/constants/security-events.ts` (NEW)
**Changes**: Human-readable labels, severity, and guidance per event type

```typescript
export const SECURITY_EVENT_LABELS: Record<string, string> = {
  'account.deletion_requested': 'Account deletion requested',
  'account.deletion_confirmed': 'Account deletion confirmed',
  'account.deletion_cancelled': 'Account deletion cancelled',
  'notification.preference_changed': 'Notification preferences updated',
  'notification.bulk_preferences_changed': 'All notifications disabled',
  'notification.unsubscribe_token_revoked': 'Unsubscribe links revoked',
  'auth.login': 'Sign in',
  'auth.password_changed': 'Password changed',
  'auth.session_revoked': 'Session ended',
};

export const SECURITY_EVENT_SEVERITY: Record<string, 'blocked' | 'warning' | 'info'> = {
  'account.deletion_requested': 'warning',
  'account.deletion_confirmed': 'warning',
  'account.deletion_cancelled': 'info',
  'notification.preference_changed': 'info',
  'notification.bulk_preferences_changed': 'warning',
  'notification.unsubscribe_token_revoked': 'info',
  'auth.login': 'info',
  'auth.password_changed': 'warning',
  'auth.session_revoked': 'info',
};

export const SECURITY_EVENT_GUIDANCE: Record<string, string> = {
  'account.deletion_requested': 'You requested to delete your account. Cancel anytime in settings.',
  'account.deletion_confirmed': 'Deletion confirmed. Your account will be removed in 30 days.',
  'account.deletion_cancelled': 'Deletion cancelled. Your account is active.',
  'notification.preference_changed': 'A notification category was toggled. If unexpected, review your settings.',
  'notification.bulk_preferences_changed': 'All non-essential notifications were disabled. If you didn\'t do this, revoke your unsubscribe links.',
  'notification.unsubscribe_token_revoked': 'Old email unsubscribe links have been invalidated.',
  'auth.login': 'A sign-in to your account.',
  'auth.password_changed': 'Your password was changed. If unexpected, contact support immediately.',
  'auth.session_revoked': 'A session was ended.',
};
```

#### 4. Frontend — Security Activity Component (Card-based, Mobile-first)
**File**: `apps/web/src/app/(app)/settings/account/security-activity.tsx` (NEW)
**Changes**: Card-based bento layout, not table

```typescript
// Event card component:
function SecurityEventCard({ event }: { event: SecurityEvent }) {
  const severityConfig = {
    blocked: { icon: ShieldAlert, color: 'text-red-500', bg: 'bg-red-500/10', border: 'border-red-500/20' },
    warning: { icon: AlertTriangle, color: 'text-amber-500', bg: 'bg-amber-500/10', border: 'border-amber-500/20' },
    info: { icon: Info, color: 'text-blue-500', bg: 'bg-blue-500/10', border: 'border-blue-500/20' },
  };
  const config = severityConfig[event.severity];
  const Icon = config.icon;

  return (
    <div className={cn('rounded-lg border p-3', config.border, config.bg)}>
      <div className="flex items-start gap-3">
        <div className={cn('mt-0.5', config.color)}>
          <Icon className="h-4 w-4" aria-hidden="true" />
        </div>
        <div className="flex-1 min-w-0">
          <div className="flex items-center justify-between gap-2">
            <span className="text-sm font-medium text-content-primary truncate">
              {event.label}
            </span>
            <time
              className="text-2xs text-content-tertiary whitespace-nowrap"
              dateTime={event.createdAt}
              title={new Date(event.createdAt).toLocaleString()}
            >
              {formatRelativeDate(event.createdAt)}
            </time>
          </div>
          <p className="text-xs text-content-tertiary mt-0.5">
            Via {SOURCE_LABELS[event.source] ?? event.source}
            {event.ipAddress && ` · ${event.ipAddress}`}
          </p>
          {/* Expandable guidance (click to show) */}
          <Disclosure>
            <DisclosureButton className="text-2xs text-accent mt-1 hover:underline">
              What does this mean?
            </DisclosureButton>
            <DisclosurePanel className="text-xs text-content-secondary mt-1 pl-0">
              {SECURITY_EVENT_GUIDANCE[event.action]}
            </DisclosurePanel>
          </Disclosure>
        </div>
      </div>
    </div>
  );
}
```

**Source labels**: Map `source` values to user-friendly text:
```typescript
const SOURCE_LABELS: Record<string, string> = {
  authenticated: 'Dashboard',
  unsubscribe_token: 'Email unsubscribe link',
  system: 'System',
};
```

**Page layout**:
```typescript
// Period filter + event list:
<div className="space-y-4">
  <div className="flex items-center justify-between">
    <h3 className="text-sm font-medium">Security Activity</h3>
    <Select value={period} onValueChange={setPeriod}>
      <SelectTrigger className="w-[120px] h-8 text-xs">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="7d">Last 7 days</SelectItem>
        <SelectItem value="30d">Last 30 days</SelectItem>
        <SelectItem value="90d">Last 90 days</SelectItem>
      </SelectContent>
    </Select>
  </div>

  {events.length === 0 ? (
    <div className="text-center py-8 text-sm text-content-tertiary">
      {period === '90d'
        ? 'No security activity to show.'
        : `No events in the last ${periodLabel}. Try a longer time range.`}
    </div>
  ) : (
    <div className="space-y-2">
      {events.map((event) => (
        <SecurityEventCard key={event.id} event={event} />
      ))}
    </div>
  )}

  {hasMore && (
    <Button
      variant="ghost"
      size="sm"
      onClick={loadMore}
      className="w-full"
      disabled={loadingMore}
    >
      {loadingMore ? 'Loading...' : 'Load more'}
    </Button>
  )}
</div>
```

**Data retention notice**:
```typescript
<p className="text-2xs text-content-tertiary mt-4">
  Security events are retained for 90 days.
</p>
```

#### 5. Integration into Account Settings
**File**: Account settings page
**Changes**: Add "Security Activity" section after existing account info

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `account.service.spec.ts`: `getSecurityEvents` returns paginated results with `hasMore`
- `account.service.spec.ts`: `getSecurityEvents` filters to SECURITY_ACTIONS only
- `account.service.spec.ts`: `getSecurityEvents` respects limit bounds (max 50, min 1)
- `account.service.spec.ts`: `getSecurityEvents` cursor pagination excludes events before cursor
- `account.service.spec.ts`: `getSecurityEvents` period filter works (7d, 30d, 90d)
- `account.service.spec.ts`: `getSecurityEvents` includes events where user is actor OR target

#### Integration Tests:
- GET /api/auth/account/security-events returns events after triggering deletion flow
- GET /api/auth/account/security-events?period=7d filters correctly
- GET /api/auth/account/security-events?before=<cursor> returns next page
- GET /api/auth/account/security-events requires authentication (401 without JWT)
- GET /api/auth/account/security-events?limit=100 caps at 50

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/api test -- --testPathPattern=account` passes
- [ ] `pnpm --filter @tinyops/web build` compiles without errors
- [ ] TypeScript compiles without errors

#### Manual Verification:
- [ ] Security activity page shows events after toggling preferences via unsubscribe link
- [ ] "What does this mean?" expands guidance text
- [ ] Period filter changes visible events
- [ ] "Load more" fetches next page (cursor-based, no duplicates)
- [ ] Empty state shows when no events in period
- [ ] Cards display correctly on mobile viewport (320px+)
- [ ] Screen reader can navigate events (proper heading hierarchy, aria labels)
- [ ] Events from token-based preference changes show "Via Email unsubscribe link"
- [ ] Data retention notice visible: "Security events are retained for 90 days"

---

## Copy Tone Guide (All Phases)

Consistent voice across all user-facing strings. Premium dev-tool voice: confident, clear, concise.

| Context | Pattern | Example |
|---------|---------|---------|
| Rate limit hit | Active observation + guidance | "Too many changes at once. Try again in 45s." |
| Success feedback | Direct confirmation | "Notification preferences updated" |
| Recovery prompt | Clear + actionable | "This link has expired. Go to notification settings." |
| Security alert (email) | Factual + empowering | "Rule alerts were just disabled via an email link." |
| Error (generic) | Clear cause + next step | "Something went wrong. Please try again." |
| Destructive confirm | Consequences + action verb | "This will invalidate all unsubscribe links. Revoke?" |

**Avoid**: "Please wait", passive voice, exclamation marks, "Oops", corporate filler ("We're sorry"), unexplained jargon ("429", "token invalid").

---

## Testing Strategy

Tests are **not** optional or a trailing follow-up. The preferred approach is **TDD**:
- Write tests alongside or before implementation, not after
- Each phase above includes its own test specifications
- A phase is not complete until its tests are written and passing
- Use the `manage-tests` skill (planning mode) when specifying tests for each phase

### Test pyramid:
- **Unit tests** (majority): Guards, services, validation logic, formatting
- **Integration tests** (some): Endpoint behavior with real/mocked DB
- **Frontend component tests** (if infra exists): 429 handling state machine, cooldown behavior

### Redis Mocking Pattern:
```typescript
// For all guard tests:
const createMockRedis = () => ({
  incr: jest.fn().mockResolvedValue(1),
  expire: jest.fn().mockResolvedValue(1),
  ttl: jest.fn().mockResolvedValue(60),
});

// To test fallback:
const failingRedis = createMockRedis();
failingRedis.incr.mockRejectedValueOnce(new Error('ECONNREFUSED'));
```

---

## Performance Considerations

1. **Token regex validation** — O(1) check before any DB query; net positive
2. **Rate limit guards** — Single Redis INCR per request (~1ms); in-memory fallback is O(1)
3. **Audit writes** — Fire-and-forget async; no request latency impact
4. **Email alerts** — Queued via BullMQ; no request latency impact
5. **Security events query** — Uses existing composite indexes (`idx_audit_events_org_created`, `idx_audit_events_actor`); cursor pagination avoids offset scanning
6. **DB constraint** — CHECK evaluated only on INSERT/UPDATE to `rules` table (metadata operation)
7. **Batch unsubscribe** — Single UPDATE with WHERE clause vs. O(n) individual updates; major improvement

---

## Quality Rules Compliance (REQUIRED)

| Rule | Relevant? | How Satisfied |
|------|-----------|---------------|
| QR-001: No sequential loop updates | **Yes** | Phase 3 converts `unsubscribeFromAll` loop to single batch UPDATE. Phase 4 bulk audit is single INSERT. |
| QR-002: All queries must have limits | **Yes** | Security events: `limit` param capped at 50. All DB selects use `.limit(1)` or explicit limit. |
| QR-003: No raw parseInt | **Yes** | Frontend: `parseInt(x, 10)` with fallback and `Math.max(1, ...)` bound. Backend: `Number()` with bounds check and `Math.min/Math.max`. |
| QR-004: JSONB columns must have typed access | **Yes** | `metadata` in audit events always constructed as typed object literal, never cast from unknown. |
| QR-005: Rate limiting must fail closed with fallback | **Yes** | All three new guards (AccountDeletion, Unsubscribe) use Redis + in-memory fallback. On Redis failure, fallback activates and still enforces limits. |
| QR-006: Dedup/idempotency must respect TTL | **Yes** | Suppression for preference alerts uses existing SuppressionService with default 1-hour TTL. Keys expire automatically. |
| QR-007: Token validation must check format & length | **Yes** | Phase 1: `/^[a-f0-9]{64}$/` after lowercase normalization — validates both format and exact length. |
| QR-008: Public endpoints must have rate limiting | **Yes** | Phase 1: AccountDeletionThrottleGuard on confirm-deletion (5/hour/IP). Phase 3: UnsubscribeThrottleGuard on all unsubscribe endpoints (20/min/token+IP). |
| QR-009: Fire-and-forget must log at ERROR level | **Yes** | AuditWriter logs at ERROR/FATAL. Email alert queueing wrapped with `.catch((err) => logger.error(...))`. |
| QR-010: Loops/waits must have timeouts | N/A | No loops or waits introduced. Guards use Redis commands with library-level timeouts. |
| QR-011: DB commit must not precede fallible side-effects | **Yes** | Preference update committed first, then email alert queued (if queue fails, preference is still saved correctly). |
| QR-012: No hardcoded enum-like string values | **Yes** | `NOTIFICATION_UPDATE_SOURCES` constant in shared package. `SECURITY_ACTIONS` array in account service. `SECURITY_EVENT_LABELS/SEVERITY/GUIDANCE` in shared constants. |
| QR-013: Use centralized config, not process.env | **Yes** | Uses existing `appConfig` for URLs. No new `process.env` reads. |
| QR-014: Never conflate distinct states in a single status | N/A | No new status fields with ambiguous states. `updatedVia` has 3 distinct values with clear semantics. |
| QR-015: Bulk-load before loop, not load-per-iteration | **Yes** | Phase 3 batch update. Phase 7 single query with WHERE clause (no N+1). |

---

## Migration Notes

### Database Migrations (Drizzle):
1. **notification_preferences** — Add `updated_by` (UUID, nullable FK) and `updated_via` (VARCHAR(30), default 'authenticated')
2. **rules** — Add CHECK constraint `chk_webhook_rate_limit` (NULL OR -1 OR > 0)

### Migration Command:
```bash
pnpm --filter @tinyops/db drizzle-kit generate
# Review generated SQL in packages/db/drizzle/ directory
DATABASE_URL=<from apps/api/.env.local> pnpm --filter @tinyops/db db:migrate
```

### Migration Safety:
- **notification_preferences columns**: Adding nullable column and column with DEFAULT are both non-blocking in PostgreSQL (no table lock/rewrite). Safe for production.
- **rules CHECK constraint**: Metadata-only change. If any existing rows violate (unlikely — controller validates input), ALTER fails. Run verification query first:
  ```sql
  SELECT id, webhook_rate_limit FROM rules
  WHERE webhook_rate_limit IS NOT NULL AND webhook_rate_limit != -1 AND webhook_rate_limit <= 0;
  ```
- **Rollback plan**: `ALTER TABLE rules DROP CONSTRAINT chk_webhook_rate_limit;` / `ALTER TABLE notification_preferences DROP COLUMN updated_by, DROP COLUMN updated_via;`

### Backward Compatibility:
- Existing preferences get `updated_via = 'authenticated'` (default) — semantically correct for rows created via authenticated flows
- `updated_by = NULL` for existing rows — represents "historical, never explicitly updated"
- Existing valid rules data satisfies CHECK constraint (NULL or positive integers only)

---

## References

- Original issue: GitHub #303
- Quality rules: `docs/context/quality-rules.md`
- Audit baseline: `docs/context/audit-baseline.md`
- Dev workflow: `docs/context/dev-workflow.md`
- Throttle guard pattern: `apps/api/src/common/guards/simple-throttle.guard.ts`
- Audit writer: `apps/api/src/common/services/audit-writer.service.ts`
- Audit interceptor: `apps/api/src/common/interceptors/audit.interceptor.ts`
- Webhook rate limiter: `apps/api/src/modules/webhooks/webhook-rate-limiter.ts`
- Email queue service: `apps/api/src/modules/notifications/email-queue.service.ts` (method: `queueEmail`, fields: `templateId`, `data`)
- Unsubscribe controller: `apps/api/src/modules/notifications/unsubscribe.controller.ts`
- Account controller: `apps/api/src/modules/account/account.controller.ts`
- Notification preferences schema: `packages/db/src/schema/notification-preferences.ts`
- Unsubscribe tokens schema: `packages/db/src/schema/unsubscribe-tokens.ts`
- Security alert service: `apps/api/src/modules/auth/security-alert.service.ts`
