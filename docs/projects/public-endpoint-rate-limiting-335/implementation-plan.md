## AI Context Summary

- **Purpose**: Add rate limiting to all unprotected public endpoints, with progressive lockout on transfer-undo, security alerting, and frontend UX for rate-limited states
- **Use When**: Implementing issue #335 — public endpoint rate limiting
- **Key Components**: TransferUndoThrottleGuard, ResendWebhookThrottleGuard, IntegrationsThrottleGuard, transfer-undo frontend rate limit UX, security alert email, expiry pause logic
- **Critical Dependencies**: Redis (with in-memory fallback), @Public() decorator, existing throttle guard pattern, BullMQ notification queue, security-alert email template
- **Common Patterns**: Redis INCR + EXPIRE, in-memory Map fallback with FIFO eviction, Retry-After header, AppException with RATE_LIMITED code
- **Related Files**: `apps/api/src/common/guards/unsubscribe-throttle.guard.ts`, `apps/api/src/modules/auth/security-alert.service.ts`, `apps/web/src/app/transfer-undo/page.tsx`, `packages/email/src/templates/security-alert.tsx`

# Public Endpoint Rate Limiting Implementation Plan

## Skills To Be Used

- **manage-tests**: Use when implementing test files for throttle guards (Phase 1, Phase 2)

## Overview

Three public/unauthenticated endpoints lack rate limiting, violating QR-008 and creating DoS/brute-force vectors. This plan adds endpoint-specific throttle guards with progressive lockout on the highest-severity endpoint (transfer-undo), security alerting on abuse detection, frontend UX for rate-limited states, and undo-expiry pause during lockout.

## Current State Analysis

### Existing Infrastructure (ready to leverage):
- **3 throttle guards** with identical Redis + in-memory fallback pattern (`unsubscribe-throttle.guard.ts:1-102`, `account-deletion-throttle.guard.ts:1-99`, `simple-throttle.guard.ts`)
- **WebhookRateLimiter** (`webhooks/webhook-rate-limiter.ts`) — production-grade with Lua scripts, hysteresis, system events
- **SecurityAlertService** (`auth/security-alert.service.ts`) — monitors failed attempts, sends emails at threshold
- **Security alert email template** (`packages/email/src/templates/security-alert.tsx`) — already handles suspicious activity notifications
- **Frontend rate limit handling** (`apps/web/src/lib/handle-rate-limit.ts`) — auto-retry with countdown toasts
- **Error format** (`apps/web/src/lib/format-error.ts`) — maps `RATE_LIMITED` code to user-friendly messages with `retryAfterMs`
- **ApiError class** supports `recoverable`, `recoveryHint`, `recoveryUrl` fields

### Key Discoveries:
- `TransferUndoController` (`apps/api/src/modules/team/transfer-undo.controller.ts:1-21`) — NO `@Public()` decorator despite being designed for unauthenticated use. The global JwtGuard will block it unless bypassed. Must fix.
- `ResendWebhookController` (`apps/api/src/modules/resend-webhook/resend-webhook.controller.ts:7`) — Has `@Public()` but no throttle
- `IntegrationsController` (`apps/api/src/modules/integrations/integrations.controller.ts:85-95`) — `@Public()` on `getChecks` and `getActions` only, no throttle
- Transfer undo expiry is checked at `team.service.ts:~590`: `if (existing.undoExpiresAt && existing.undoExpiresAt < new Date())`
- Token is 64-char hex from `randomBytes(32).toString('hex')`
- Undo token column exists in `ownershipTransfers` table

### Endpoints Requiring Protection:

| Endpoint | Current State | Risk Level |
|----------|---------------|------------|
| `POST /api/team/transfer-undo-info` | No @Public, no throttle | Critical (token enumeration) |
| `POST /api/team/transfer-undo` | No @Public, no throttle | Critical (ownership reversal) |
| `POST /webhooks/resend` | @Public, no throttle | High (resource exhaustion) |
| `GET /api/integrations/:provider/checks` | @Public, no throttle | Medium (DoS) |
| `GET /api/integrations/:provider/actions` | @Public, no throttle | Medium (DoS) |

## What We're NOT Doing

- Full WAF dashboard or traffic analytics UI (out of scope for this issue)
- IP allowlisting for Resend (would require maintaining their IP list; Svix signature verification is sufficient)
- Refactoring existing guards into a parameterized factory (separate tech-debt task)
- Rate limiting on authenticated endpoints (different threat model, different issue)
- Rule webhook rate limiting changes (already handled by `WebhookRateLimiter`)

## Implementation Approach

1. Fix the `@Public()` decorator prerequisite on TransferUndoController
2. Create guards bottom-up by severity: transfer-undo (critical), resend webhook (high), integrations (medium)
3. Transfer-undo gets progressive lockout + security alerting + expiry pause — the premium security experience
4. Frontend handles 429 with contextual UX per endpoint
5. All guards follow the established Redis + in-memory fallback pattern (QR-005 compliant)

---

## Phase 1: Transfer-Undo Rate Limiting (Critical Path)

### Overview
Fix the @Public() decorator, create progressive throttle guard, add security alerting, and implement expiry pause logic.

### Implementation:

#### 1.1 Fix @Public() Decorator on TransferUndoController
**File**: `apps/api/src/modules/team/transfer-undo.controller.ts`
**Changes**: Add @Public() decorator to controller class

```typescript
import { Controller, Post, Body, UseGuards } from '@nestjs/common';
import { TeamService } from './team.service';
import { undoTransferSchema } from '@tinyops/shared';
import { validate } from '../../common/validate';
import { Public } from '../auth/decorators/public.decorator';
import { TransferUndoThrottleGuard } from '../../common/guards/transfer-undo-throttle.guard';

@Controller('api/team')
export class TransferUndoController {
  constructor(private readonly teamService: TeamService) {}

  @Public()
  @UseGuards(TransferUndoThrottleGuard)
  @Post('transfer-undo-info')
  async getUndoInfo(@Body() body: Record<string, unknown>) {
    const { token } = validate(undoTransferSchema, body);
    return this.teamService.getUndoInfo(token);
  }

  @Public()
  @UseGuards(TransferUndoThrottleGuard)
  @Post('transfer-undo')
  async undoTransfer(@Body() body: Record<string, unknown>) {
    const { token } = validate(undoTransferSchema, body);
    return this.teamService.undoTransfer(token);
  }
}
```

**Why method-level, not class-level:** Applying `@Public()` at the class level would auto-expose any future endpoints added to this controller. Method-level application is defensive — each endpoint explicitly opts into public access. This prevents accidental auth bypass if the controller is extended later.
```

#### 1.2 Create TransferUndoThrottleGuard with Progressive Lockout
**File**: `apps/api/src/common/guards/transfer-undo-throttle.guard.ts`
**Changes**: New file — progressive rate limiting keyed on tokenHash + IP

**Design:**
- Primary key (per-IP): `throttle:transfer-undo:{tokenHash}:{ip}`
- Secondary key (per-token global): `throttle:transfer-undo:global:{tokenHash}` — prevents IP rotation bypass
- Progressive tiers (applied when EITHER key exceeds threshold):
  - 1-10 attempts: allowed (no throttle) — increased from 5 to account for React Strict Mode double-mount, legitimate refreshes, and browser prefetch
  - 11-15 attempts: 429 with 30s cooldown
  - 16-25 attempts: 429 with 2min cooldown
  - 26+ attempts: 429 with 15min cooldown + security alert emitted
- Window: rolling 60 minutes per tier
- **Dual-key rationale:** Per-IP key prevents a single source from hammering the endpoint. Per-token global key prevents distributed attacks from rotating IPs to get fresh allowances per IP. Lockout triggers when EITHER key exceeds its tier threshold.
- Token extracted from request body (POST) with defensive validation before hashing:
  ```typescript
  const token = request.body?.token;
  if (typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token)) {
    return true; // Pass through — controller validation will reject with proper 400
  }
  const tokenHash = createHash('sha256').update(token).digest('hex').slice(0, 16);
  ```
  This satisfies QR-007 (token format validation in guard) and handles malformed/missing body gracefully
- Emits `security.rate_limit_exceeded` event at tier 3 (21+ attempts)
- Sets `Retry-After` header
- Sets `X-RateLimit-Limit`, `X-RateLimit-Remaining`, `X-RateLimit-Reset` headers
- Response includes `retryAfterMs` in details for frontend parsing
- Fails closed with in-memory fallback (QR-005) — but uses the SAME progressive logic

```typescript
// Constants
const TIER_1_MAX = 10;      // Free attempts (accounts for Strict Mode double-mount + refreshes)
const TIER_2_MAX = 15;      // 30s cooldown
const TIER_3_MAX = 25;      // 2min cooldown
// 26+: 15min cooldown + alert

const TIER_2_COOLDOWN_S = 30;
const TIER_3_COOLDOWN_S = 120;
const TIER_4_COOLDOWN_S = 900;

const WINDOW_S = 3600;     // 1-hour rolling window
const MAX_FALLBACK_ENTRIES = 500;
const CLEANUP_INTERVAL_MS = 5 * 60_000;
const ALERT_COOLDOWN_MS = 4 * 60 * 60_000; // 4 hours between alerts per token
```

**Guard constructor dependencies:**
```typescript
constructor(
  @Inject('REDIS') private readonly redis: IORedis | null,
  private readonly eventEmitter: EventEmitter2,
) { ... }
```
Both `REDIS` (global) and `EventEmitter2` (from `EventEmitterModule.forRoot()` in AppModule) are globally available. The guard must be registered as a provider in `TeamModule` for DI to resolve.

**Invalid token fallback rate limiting:**
For requests with malformed tokens (fails regex validation), the guard still rate-limits by IP alone using a fallback key `throttle:transfer-undo:invalid:{ip}` with a limit of 10/minute. This prevents reconnaissance/DoS against the endpoint validation layer.

**INCR + EXPIRE atomicity:**
Use a Lua script (matching the pattern in `webhook-rate-limiter.ts`) to make INCR + conditional EXPIRE atomic:
```lua
local count = redis.call('INCR', KEYS[1])
if count == 1 then redis.call('EXPIRE', KEYS[1], ARGV[1]) end
return count
```
This prevents the edge case where a process crash between INCR and EXPIRE creates a key without TTL (permanent lockout).

**Multi-node fallback caveat:**
In-memory fallback is per-node. In multi-instance deployment, each node tracks independently — an attacker could get N * TIER_1_MAX free attempts across N nodes during Redis outage. The in-memory fallback uses TIER_1_MAX / 2 (5 attempts) as a more aggressive threshold to compensate for this distribution.

**Structured logging at every enforcement point:**
```typescript
logger.info({ key, tier, ip, tokenHash, mode: 'redis' | 'fallback' }, 'Transfer-undo rate limit enforced');
```
This enables post-deployment monitoring for false positives via log aggregation.

**Response format (all 429s):**
```typescript
throw new AppException({
  code: 'RATE_LIMITED',
  message: 'Too many attempts. Please wait before trying again.',
  status: HttpStatus.TOO_MANY_REQUESTS,
  details: {
    retryAfterMs: cooldownMs,
    tier: currentTier,
    windowPausedUntil: lockoutEndIso, // ISO string — frontend uses to show "undo window paused"
  },
  recoverable: true,
  recoveryHint: `Try again in ${cooldownSeconds} seconds.`,
});
```

#### 1.3 Pause Undo Expiry During Lockout
**File**: `apps/api/src/modules/team/team.service.ts`
**Changes**: Extend effective expiry using Redis-based grace period

**Approach (Redis grace period):** Store lockout grace in Redis. When the guard blocks a tier-3+ request, it accumulates grace time in Redis. When the legitimate user arrives to undo, the service reads the accumulated grace and adds it to the expiry check.

**Guard-side (in TransferUndoThrottleGuard, on tier 3+ block):**
```typescript
// Atomically accumulate grace time using Lua script (prevents GET+SET race under concurrency)
const graceKey = `transfer-undo:grace:${tokenHash}`;
const graceScript = `
  local current = tonumber(redis.call('GET', KEYS[1]) or '0')
  local added = tonumber(ARGV[1])
  local max = tonumber(ARGV[2])
  local newVal = math.min(current + added, max)
  redis.call('SET', KEYS[1], tostring(newVal), 'EX', ARGV[3])
  return newVal
`;
await this.redis.eval(graceScript, 1, graceKey, String(cooldownMs), String(MAX_GRACE_MS), String(25 * 3600));
```

**TeamService Redis injection** (REQUIRED — TeamService does not currently inject Redis):
```typescript
// Add to TeamService constructor:
constructor(
  @Inject('REDIS') private readonly redis: IORedis | null,
  private readonly auditWriter: AuditWriterService,
  private readonly notificationsService: NotificationsService,
  private readonly billingService: BillingService,
) {}
```
Since `REDIS` is registered as a `@Global()` provider, no module import changes are needed.

**Service-side (in team.service.ts undoTransfer method, before expiry check):**
```typescript
const gracePeriodMs = await this.getAccumulatedLockoutGrace(undoToken);
const effectiveExpiry = new Date(existing.undoExpiresAt.getTime() + gracePeriodMs);
if (effectiveExpiry < new Date()) {
  throw new AppException({ code: 'GONE', ... });
}
```

**Service-side (in team.service.ts getUndoInfo method — return grace-aware expiry):**
```typescript
// getUndoInfo must also apply grace period for accurate frontend countdown
const gracePeriodMs = await this.getAccumulatedLockoutGrace(undoToken);
const effectiveExpiresAt = new Date(transfer.undoExpiresAt.getTime() + gracePeriodMs);
return {
  orgName: ...,
  fromUserName: ...,
  toUserName: ...,
  createdAt: transfer.createdAt.toISOString(),
  expiresAt: effectiveExpiresAt.toISOString(), // Grace-adjusted for frontend countdown
  status: transfer.status,
};
```
This ensures the frontend `ExpiryCountdown` component displays the correct effective expiry, not the raw DB value.

**Grace period helper:**
```typescript
private async getAccumulatedLockoutGrace(undoToken: string): Promise<number> {
  const tokenHash = createHash('sha256').update(undoToken).digest('hex').slice(0, 16);
  const graceKey = `transfer-undo:grace:${tokenHash}`;
  if (!this.redis) return 0; // Non-critical feature — fail-open is acceptable
  try {
    const grace = parseInt(await this.redis.get(graceKey) ?? '0', 10);
    return Number.isNaN(grace) ? 0 : Math.min(grace, MAX_GRACE_MS);
  } catch {
    return 0;
  }
}
```

**Constants:**
- `MAX_GRACE_MS = 2 * 60 * 60 * 1000` (2 hours max — prevents unbounded extension)
- Grace key TTL: 25 hours (1h buffer over the 24h undo window)

**Why Redis-only (no DB writes):** Guards should not write to the database. The grace period is a non-critical UX enhancement. If Redis restarts between lockout and undo, the user loses the grace extension but the undo still works within the original 24h window. This is acceptable per QR-005 — rate limiting itself (the security function) fails closed via in-memory fallback; the grace period (a UX bonus) fails open gracefully.

#### 1.4 Security Alert on Brute-Force Detection
**File**: `apps/api/src/common/guards/transfer-undo-throttle.guard.ts` (event emission)
**File**: `apps/api/src/modules/team/transfer-undo-security.listener.ts` (NEW — dedicated event handler)

**Flow:**
1. Guard detects 26+ attempts (tier 4) → emits `EventEmitter2` event: `security.transfer_undo_brute_force`
2. **Dedicated listener** (NOT in TeamService — separation of concerns):
   - Receives the token (the raw token is available in the guard's request context and passed via event — this is an in-process event, not persisted/logged)
   - Looks up the transfer record by `undoToken` column
   - Finds the `fromUserId` (original owner being protected)
   - Queues a security alert email using existing `security-alert` template
   - Writes audit event with metadata

**Why a dedicated listener:** TeamService doesn't currently use EventEmitter2 or inject Redis. Adding these dependencies to a large service creates coupling. A dedicated `TransferUndoSecurityListener` follows the existing pattern of `system-alert.listener.ts` and `gap-alert.listener.ts` — small, focused, independently testable.

**EventEmitter payload:**
```typescript
{
  token: string;      // Raw token for DB lookup (in-process only, never logged)
  tokenHash: string;  // For audit metadata (safe to log)
  ip: string;
  attemptCount: number;
  timestamp: Date;
}
```

**Listener implementation:**
```typescript
@Injectable()
export class TransferUndoSecurityListener {
  constructor(
    @Inject('REDIS') private readonly redis: IORedis | null,
    private readonly auditWriter: AuditWriterService,
    private readonly notificationsService: NotificationsService,
  ) {}

  @OnEvent('security.transfer_undo_brute_force')
  async handleBruteForce(payload: TransferUndoBruteForceEvent) {
    // Look up transfer by raw token
    const transfer = await db.query.ownershipTransfers.findFirst({
      where: eq(ownershipTransfers.undoToken, payload.token),
    });
    if (!transfer) return;
    
    // Write audit event
    await this.auditWriter.create({ ... });
    
    // Queue security alert to fromUserId
    await this.notificationsService.queueEmail({ ... });
  }
}
```

**Email data (reuses existing security-alert template):**
```typescript
{
  orgName: transfer.orgName,
  eventSummary: 'Your transfer undo link is safe. Unauthorized attempts were blocked.',
  eventCount: attemptCount,
  timeWindow: 'in the last hour',
  ip: ip,
  auditLogUrl: `${appUrl}/audit-log?resourceType=team`,
  sessionsUrl: `${appUrl}/settings?tab=security`,
  appUrl,
}
```

This uses the mandatory `security` notification category (cannot be unsubscribed). The email leads with reassurance ("Your transfer undo link is safe") rather than alarm.

**Email content must mention attempt limits:** The security alert email body includes: "We blocked {attemptCount} unauthorized attempts in the last hour. Your undo link allows {TIER_1_MAX} attempts before protective lockout activates." This sets user expectations and prevents support tickets from users who triggered their own lockout via refreshes.

**Alert cooldown:** One alert per token per 4 hours regardless of IP count (intentional — prevents alert flooding during distributed attacks). Tracked via Redis key `security:transfer-undo-alert:{tokenHash}` with 4h TTL.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- **TransferUndoThrottleGuard**:
  - Allows first 10 requests without throttling (TIER_1_MAX)
  - Returns 429 with 30s Retry-After at 11th attempt (TIER_2)
  - Returns 429 with 2min Retry-After at 16th attempt (TIER_3)
  - Returns 429 with 15min Retry-After at 26th attempt (TIER_4)
  - Emits `security.transfer_undo_brute_force` event at 26+ attempts
  - Uses token hash + IP as composite key (different tokens don't share limits)
  - Falls back to in-memory when Redis unavailable
  - In-memory fallback enforces same progressive limits
  - Resets counter after window expiry
  - Sets correct headers (Retry-After, X-RateLimit-*)
  - Includes `retryAfterMs` and `tier` in error details
  - Handles missing/malformed request body gracefully
  - Alert cooldown prevents repeated alerts for same token (4h)

- **Expiry Grace Period**:
  - Grace period accumulates across multiple lockouts
  - Expired transfer with sufficient grace period still allows undo
  - Grace period has a maximum cap (cannot exceed 2 hours total)
  - Grace period key expires after 25 hours (1h buffer over undo window)

- **Security Alert Emission**:
  - Event emitted with correct payload at tier 4
  - Email queued to fromUserId with correct template data
  - Uses mandatory security notification category
  - Alert not re-sent within 4-hour cooldown

#### Integration Tests:
- Full flow: 25 requests with same token → verify progressive 429 responses
- Full flow: legitimate undo after lockout → verify grace period applied
- Redis failure → verify fallback activates and still enforces limits

### Success Criteria:

#### Automated Verification:
- [ ] Unit tests for TransferUndoThrottleGuard pass
- [ ] Unit tests for grace period logic pass
- [ ] Integration test for full progressive lockout flow passes
- [ ] TypeScript compilation passes (`pnpm tsc --noEmit`)
- [ ] Lint passes (`pnpm lint`)

#### Manual Verification:
- [ ] Transfer-undo endpoints return 429 after 10 attempts from same IP
- [ ] Retry-After header present and correct on all 429 responses
- [ ] Security alert email received after 26+ attempts
- [ ] Undo still works after lockout expires (grace period extends window)

---

## Phase 2: Resend Webhook & Integrations Rate Limiting

### Overview
Add throttle guards to the remaining two public endpoint groups with appropriate limits.

### Implementation:

#### 2.1 Create ResendWebhookThrottleGuard
**File**: `apps/api/src/common/guards/resend-webhook-throttle.guard.ts`
**Changes**: New file — IP-based rate limiting for webhook endpoint

**Design:**
- Key: `throttle:resend-webhook:{ip}`
- Window: 60 seconds
- Max hits: 100 per window (generous for email burst patterns)
- Follows exact same structure as `UnsubscribeThrottleGuard`
- Sets `Retry-After` header on 429
- Max fallback entries: 500
- Response is machine-readable (no AppException — uses HttpException since this is machine-to-machine)

```typescript
const WINDOW_MS = 60_000;
const MAX_HITS = 100;
const MAX_FALLBACK_ENTRIES = 500;
```

**Why 100/min:** Resend sends webhooks with retries on failure. A batch email send (e.g., 50 notifications) generates 50 delivery events near-simultaneously. 100/min provides 2x headroom for burst + retries without triggering false positives.

#### 2.2 Apply Guard to ResendWebhookController
**File**: `apps/api/src/modules/resend-webhook/resend-webhook.controller.ts`
**Changes**: Add `@UseGuards(ResendWebhookThrottleGuard)`

```typescript
@Public()
@UseGuards(ResendWebhookThrottleGuard)
@Controller('webhooks/resend')
export class ResendWebhookController { ... }
```

#### 2.3 Create IntegrationsPublicThrottleGuard
**File**: `apps/api/src/common/guards/integrations-public-throttle.guard.ts`
**Changes**: New file — IP-based rate limiting for public integration endpoints

**Design:**
- Key: `throttle:integrations-public:{ip}`
- Window: 60 seconds
- Max hits: 60 per window
- Same Redis + in-memory fallback pattern
- Sets `Retry-After` header
- Uses `AppException` with `code: 'RATE_LIMITED'` and `details: { retryAfterMs }` — these endpoints ARE called by the frontend (connection wizard fetches available checks/actions), so the error response must include the structured fields the frontend expects

```typescript
const WINDOW_MS = 60_000;
const MAX_HITS = 60;
const MAX_FALLBACK_ENTRIES = 500;
```

#### 2.4 Apply Guard to Public Integration Endpoints
**File**: `apps/api/src/modules/integrations/integrations.controller.ts`
**Changes**: Add `@UseGuards(IntegrationsPublicThrottleGuard)` to the two @Public() methods

```typescript
@Public()
@UseGuards(IntegrationsPublicThrottleGuard)
@Get(':provider/checks')
getChecks(@Param('provider') provider: string) { ... }

@Public()
@UseGuards(IntegrationsPublicThrottleGuard)
@Get(':provider/actions')
getActions(@Param('provider') provider: string) { ... }
```

#### 2.5 Add Cache-Control Headers to Integration Responses
**File**: `apps/api/src/modules/integrations/integrations.controller.ts`
**Changes**: Add `@Header('Cache-Control', 'public, max-age=300')` to checks/actions endpoints

These return static provider capability lists. 5-minute cache reduces load and means clients rarely need to re-request within the rate limit window.

**Note:** `@Header()` only applies to successful (2xx) responses. When the throttle guard throws a 429 HttpException, the decorator pipeline is skipped — Cache-Control won't be set on rate-limited responses. This is correct behavior (don't cache errors).

```typescript
import { Header } from '@nestjs/common';

@Public()
@UseGuards(IntegrationsPublicThrottleGuard)
@Get(':provider/checks')
@Header('Cache-Control', 'public, max-age=300')
getChecks(@Param('provider') provider: string) { ... }

@Public()
@UseGuards(IntegrationsPublicThrottleGuard)
@Get(':provider/actions')
@Header('Cache-Control', 'public, max-age=300')
getActions(@Param('provider') provider: string) { ... }
```

#### 2.6 Register Guards in Modules
**File**: `apps/api/src/modules/resend-webhook/resend-webhook.module.ts`
**File**: `apps/api/src/modules/integrations/integrations.module.ts`
**Changes**: Add new guards as providers (they need Redis injection)

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- **ResendWebhookThrottleGuard**:
  - Allows up to 100 requests within 60s window
  - Returns 429 at 101st request
  - Sets Retry-After header
  - Falls back to in-memory on Redis failure
  - Resets after window expires
  - Different IPs have independent limits

- **IntegrationsPublicThrottleGuard**:
  - Allows up to 60 requests within 60s window
  - Returns 429 at 61st request
  - Sets Retry-After header
  - Falls back to in-memory on Redis failure

#### Integration Tests:
- Resend webhook: 100 rapid requests → all pass; 101st → 429 with Retry-After
- Integrations: 60 rapid requests → all pass; 61st → 429
- Cache-Control header present on checks/actions responses

### Success Criteria:

#### Automated Verification:
- [ ] Unit tests for ResendWebhookThrottleGuard pass
- [ ] Unit tests for IntegrationsPublicThrottleGuard pass
- [ ] TypeScript compilation passes
- [ ] Lint passes

#### Manual Verification:
- [ ] Resend webhook responds normally under 100 req/min
- [ ] Integration checks/actions return Cache-Control header
- [ ] 429 responses include Retry-After header

---

## Phase 3: Frontend Transfer-Undo Rate Limit UX

### Overview
Handle 429 responses in the transfer-undo page with contextual messaging, countdown timer, double-click protection, expiry countdown, and post-undo security summary.

### Implementation:

#### 3.1 Add Rate-Limited State to Transfer-Undo Page
**File**: `apps/web/src/app/transfer-undo/page.tsx`
**Changes**: Add `rate_limited` and `network_error` states, countdown timer, handle 429 in catch blocks

**New state type:**
```typescript
type UndoState =
  | { step: 'loading' }
  | { step: 'confirm'; info: UndoInfo }
  | { step: 'processing' }
  | { step: 'success'; orgName: string; blockedAttempts?: number }
  | { step: 'error'; title: string; message: string }
  | { step: 'rate_limited'; retryAfterMs: number; tier: number; windowPausedUntil?: string; retryAction: 'info' | 'undo' }
  | { step: 'network_error' }
  | { step: 'invalid' };
```

**429 Detection — explicit in BOTH the getUndoInfo promise chain AND handleUndo:**

The existing `.catch(() => setState({ step: 'invalid' }))` on `getUndoInfo` MUST be rewritten to distinguish 429 from true invalidity:
```typescript
// In useEffect for getUndoInfo:
apiClient.getUndoInfo(token)
  .then((info) => { /* existing success handling */ })
  .catch((err: unknown) => {
    if (err instanceof ApiError && (err.status === 429 || err.code === 'RATE_LIMITED')) {
      const retryAfterMs = typeof err.details?.retryAfterMs === 'number' ? err.details.retryAfterMs : 30000;
      const tier = typeof err.details?.tier === 'number' ? err.details.tier : 2;
      const windowPausedUntil = err.details?.windowPausedUntil as string | undefined;
      setState({ step: 'rate_limited', retryAfterMs, tier, windowPausedUntil, retryAction: 'info' });
    } else if (!(err instanceof ApiError)) {
      // Network failure — NOT invalid link
      setState({ step: 'network_error' });
    } else {
      setState({ step: 'invalid' });
    }
  });

// In handleUndo:
catch (err: unknown) {
  if (err instanceof ApiError && (err.status === 429 || err.code === 'RATE_LIMITED')) {
    setState({ step: 'rate_limited', ..., retryAction: 'undo' });
  } else if (!(err instanceof ApiError)) {
    setState({ step: 'network_error' });
  } else { /* existing CONFLICT/GONE handling */ }
}
```

**Network error state UI:**
```tsx
{state.step === 'network_error' && (
  <div className="text-center">
    <AlertTriangle className="h-8 w-8 text-status-warning mx-auto mb-3" />
    <h1 className="text-sm font-semibold text-content-primary mb-2">Connection lost</h1>
    <p className="text-xs text-content-tertiary mb-4">Could not reach the server. Check your connection.</p>
    <Button variant="secondary" size="sm" onClick={() => setState({ step: 'loading' })}>
      Try Again
    </Button>
  </div>
)}
```

**Background consistency:** The transfer-undo page uses `bg-bg-primary` as the full-page background. All states (loading, confirm, rate_limited, network_error, success, error, invalid) render within the same outer container, ensuring visual consistency. The page does NOT use a different background from other public pages (unsubscribe, login) — they all use `bg-bg-primary`.

**Rate-limited UI (redesigned per review feedback):**
```tsx
{state.step === 'rate_limited' && (
  <div className="text-center animate-in fade-in duration-200" role="alert" aria-live="assertive" ref={rateLimitedRef} tabIndex={-1}>
    <Shield className="h-8 w-8 text-status-warning mx-auto mb-3" />
    <h1 className="text-sm font-semibold text-content-primary mb-2">
      Link temporarily locked
    </h1>
    <p className="text-xs text-content-tertiary mb-3">
      {state.windowPausedUntil
        ? 'Your undo window is paused and protected while this link is locked.'
        : 'This link is temporarily paused for security. It will unlock automatically.'}
    </p>
    {state.tier <= 2 ? (
      // Short wait (30s) — show live countdown with auto-retry
      <div className="rounded-lg border border-amber-500/20 bg-amber-500/5 p-3 mb-4">
        <CountdownTimer
          durationMs={state.retryAfterMs + 3000} // 3s buffer to avoid clock skew re-trigger
          onComplete={() => {
            if (retryCount >= 1 && lastRetryWas429) {
              // Two consecutive 429s = permanent error
              setState({ step: 'error', title: 'Still locked', message: 'Please try again in a few minutes or contact hello@tinyops.cc.' });
              return;
            }
            setRetryCount(prev => prev + 1);
            if (state.retryAction === 'undo') handleUndo();
            else setState({ step: 'loading' });
          }}
        />
      </div>
    ) : (
      // Long wait (2min+) — show absolute time + manual retry button
      <div className="rounded-lg border border-amber-500/20 bg-amber-500/5 p-3 mb-4">
        <p className="text-xs text-content-secondary">
          Available again around <span className="font-mono font-medium">{formatTime(Date.now() + state.retryAfterMs)}</span>
        </p>
        <p className="text-2xs text-content-tertiary mt-1">You can close this tab and come back later.</p>
        <Button variant="secondary" size="sm" className="mt-3" onClick={() => {
          if (state.retryAction === 'undo') handleUndo();
          else setState({ step: 'loading' });
        }}>
          Try Again
        </Button>
      </div>
    )}
    <p className="text-xs text-content-tertiary">
      If this wasn't you, contact{' '}
      <a href="mailto:hello@tinyops.cc" className="text-accent hover:underline">
        hello@tinyops.cc
      </a>
    </p>
  </div>
)}
```

**Key UX decisions from reviews:**
- No `animate-pulse` on icon — static shield reduces anxiety
- `role="alert"` + `aria-live="assertive"` for screen readers
- `ref` + `tabIndex={-1}` for focus management on state transition
- Short waits (tier 2, 30s): live countdown with auto-retry is acceptable
- Long waits (tier 3+, 2min+): show absolute time + "close tab and come back" guidance + manual retry button (no auto-retry for 15min waits)
- 3-second buffer on retry timing to prevent clock-skew re-trigger
- Two consecutive 429s = immediately show permanent error (don't loop 3 times)
- `retryAction` tracks whether info-fetch or undo-action was rate-limited — retry invokes the correct operation
- Network errors get their own state (not "invalid link")
- Heading leads with "Link temporarily locked" (clear) not "Temporarily unavailable" (vague)
- Body leads with reassurance ("Your undo window is protected") before explanation
- This page intentionally does NOT use `handleRateLimit` from `apps/web/src/lib/handle-rate-limit.ts` because that utility is designed for toast-based auto-retry on authenticated endpoints. Transfer-undo needs full-page state management with contextual messaging, countdown timers, and session-aware redirects — patterns that don't fit the toast abstraction

#### 3.2 Create CountdownTimer Component
**File**: `apps/web/src/app/transfer-undo/countdown-timer.tsx`
**Changes**: New component — displays live countdown

```typescript
interface CountdownTimerProps {
  durationMs: number;
  onComplete: () => void;
}
```

**Behavior:**
- Stores `endTime = Date.now() + durationMs` in a ref (not a decrementing counter)
- Recalculates `remaining = Math.max(0, endTime - Date.now())` on each tick — immune to `setInterval` drift and tab-backgrounding
- Shows `M:SS` countdown in `font-mono text-base sm:text-lg text-content-primary`
- Adds `visibilitychange` listener to force-recalculate when tab is refocused
- `aria-label={`Retry available in ${minutes} minutes and ${seconds} seconds`}`
- Calls `onComplete` when remaining reaches 0
- Cleans up interval and visibility listener on unmount

**Parent state:**
```typescript
const [retryCount, setRetryCount] = useState(0);
const [lastRetryWas429, setLastRetryWas429] = useState(false);
```
Two consecutive 429s = immediate permanent error. Network failures do NOT increment the retry counter.

#### 3.3 Double-Click Protection
**File**: `apps/web/src/app/transfer-undo/page.tsx`
**Changes**: Add submitting state to prevent double-clicks

```typescript
const [submitting, setSubmitting] = useState(false);

async function handleUndo() {
  if (submitting) return;
  setSubmitting(true);
  setState({ step: 'processing' });
  try { ... }
  catch { ... }
  finally { setSubmitting(false); }
}
```

Button:
```tsx
<Button variant="danger" size="sm" onClick={handleUndo} disabled={submitting} className="w-full">
  Reverse Transfer
</Button>
```

#### 3.4 Expiry Countdown on Confirmation Screen
**File**: `apps/web/src/app/transfer-undo/page.tsx`
**Changes**: Show remaining time in the confirm state

```tsx
{state.step === 'confirm' && (
  <div className="text-center">
    {/* ... existing content ... */}
    <p className="text-2xs text-content-tertiary mt-2">
      <Clock className="inline h-3 w-3 mr-1" />
      Expires in <ExpiryCountdown expiresAt={state.info.expiresAt} onExpire={() => {
        setState({ step: 'error', title: 'Link expired', message: 'This undo link has expired.' });
      }} />
    </p>
  </div>
)}
```

#### 3.5 ExpiryCountdown Component
**File**: `apps/web/src/app/transfer-undo/expiry-countdown.tsx`
**Changes**: New component — shows relative time remaining, updates every minute, fires onExpire

```typescript
interface ExpiryCountdownProps {
  expiresAt: string; // Grace-adjusted value from API (effectiveExpiresAt)
  onExpire: () => void;
}
```

**Behavior:**
- Calculates `remaining = new Date(expiresAt).getTime() - Date.now()` using absolute comparison
- Updates display every 60 seconds
- Adds `visibilitychange` listener to recalculate immediately when tab is refocused
- Shows "23h 45m" or "45m" or "< 1m" depending on remaining time
- Only renders when < 4 hours remaining (before that, show static text: "Available for 24 hours from the transfer")
- Calls `onExpire()` when time reaches 0 (live expiry detection without refresh)
- Uses `text-content-secondary font-medium` styling
- Note: `expiresAt` from the API is already grace-adjusted (includes accumulated lockout extensions), so the frontend countdown matches server-side enforcement

#### 3.6 Post-Undo Security Summary
**File**: `apps/web/src/app/transfer-undo/page.tsx`
**Changes**: Enhanced success state showing blocked attempts if any occurred

The `undoTransfer` API response should include `blockedAttempts` count when there were rate-limited requests against this token.

**Backend change** (in `team.service.ts` undoTransfer return):
```typescript
return {
  success: true,
  orgName: org.name,
  blockedAttempts: await this.getBlockedAttemptCount(undoToken),
};
```

**Frontend success state (session-aware redirect):**
```tsx
{state.step === 'success' && (
  <div className="text-center">
    <CheckCircle2 className="h-8 w-8 text-status-success mx-auto mb-3" />
    <h1 className="text-sm font-semibold text-content-primary mb-2">Ownership restored</h1>
    <p className="text-xs text-content-tertiary mb-2">
      You are the owner of {state.orgName} again.
    </p>
    {state.blockedAttempts && state.blockedAttempts >= 11 && (
      // Only show for 11+ blocked attempts (likely an actual attack, not self-triggered refreshes)
      <div className="rounded-lg border border-edge bg-surface-primary p-2 mt-3">
        <p className="text-2xs text-content-secondary">
          <Shield className="inline h-3 w-3 mr-1 text-status-success" />
          During the undo window, extra verification was required to protect this link.
        </p>
      </div>
    )}
    {/* Session-aware redirect: check if user is logged in before auto-redirecting */}
    <Button variant="secondary" size="sm" className="mt-4" onClick={() => router.push('/login?redirect=/settings?tab=danger')}>
      Sign in to manage your team
    </Button>
  </div>
)}
```

**Redirect logic (in the handler, after success):**
```typescript
// Check session before auto-redirecting
const redirectTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

// In handleUndo success path:
const session = await getSession();
if (session) {
  redirectTimeoutRef.current = setTimeout(() => router.push('/settings?tab=danger'), 3000);
} else {
  // Don't auto-redirect — let user click "Sign in" button
}

// Cleanup on unmount (prevents stale navigation if component unmounts during countdown)
useEffect(() => {
  return () => {
    if (redirectTimeoutRef.current) clearTimeout(redirectTimeoutRef.current);
  };
}, []);
```

**Blocked attempts threshold:** Only show the security summary when `blockedAttempts >= 11` (tier 2+). Low counts (1-10) are likely the user themselves (refreshes, Strict Mode double-mount, impatient clicks). Uses neutral language ("extra verification was required") rather than alarming language ("unauthorized attempts blocked") — since we can't distinguish attacker from user at low counts. Uses `<Shield>` icon (not `<ShieldAlert>`) with success color for a resolved/positive semantic.

#### 3.7 Near-Expiry + Rate-Limited Emergency Messaging
**File**: `apps/web/src/app/transfer-undo/page.tsx`
**Changes**: Ensure `windowPausedUntil` is ALWAYS present at tier 3+ (backend guarantee)

**Backend guarantee:** The guard MUST always include `windowPausedUntil` in the 429 response when tier >= 3. If grace period write to Redis fails, the guard should still include the `windowPausedUntil` field calculated from the cooldown duration (optimistic — assume grace will be applied). This ensures there is NO path where a user is rate-limited at a high tier AND their undo window continues ticking without the frontend showing "paused" messaging.

**Fallback only if `windowPausedUntil` is somehow missing (defensive):**
```tsx
{!state.windowPausedUntil && state.tier >= 3 && (
  <div className="rounded-lg border border-status-danger/20 bg-status-danger/5 p-3 mt-3">
    <p className="text-xs text-content-primary font-medium">
      If you need to undo this transfer urgently:
    </p>
    <ul className="text-xs text-content-secondary mt-1 space-y-1">
      <li><a href="/login?redirect=/settings?tab=danger" className="text-accent hover:underline">Sign in to manage this transfer</a></li>
      <li>Or contact <a href="mailto:hello@tinyops.cc" className="text-accent hover:underline">hello@tinyops.cc</a></li>
    </ul>
  </div>
)}
```
This provides two recovery paths (sign-in OR email support) rather than just email.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- **CountdownTimer**: renders correctly, decrements, fires onComplete at 0
- **ExpiryCountdown**: displays correct remaining time, fires onExpire, handles past dates
- **Rate-limited state**: renders when state.step === 'rate_limited', shows countdown, shows window paused message when applicable
- **Double-click protection**: button disabled during submission, re-enabled on error
- **Security summary**: shows blocked attempt count when > 0, hidden when 0

#### Integration Tests:
- Full page flow: load → 429 response → rate_limited state → countdown → retry → confirm
- Expiry detection: time passes on page → state transitions to expired

### Success Criteria:

#### Automated Verification:
- [ ] Component tests pass
- [ ] TypeScript compilation passes
- [ ] Lint passes

#### Manual Verification:
- [ ] Rate-limited state appears correctly when API returns 429
- [ ] Countdown timer decrements and auto-retries on completion
- [ ] Double-click does not fire multiple requests
- [ ] Expiry countdown shows correct remaining time
- [ ] Security summary appears after undo when attempts were blocked
- [ ] Emergency messaging appears at tier 3+ without window pause

---

## Phase 4: Security Visibility & Admin UX

### Overview
Surface rate-limit threshold breaches in the Security Activity feed and add webhook delivery status to rule detail pages.

### Implementation:

#### 4.1 Add Rate Limit Security Event Type
**File**: `apps/api/src/modules/auth/security-alert.service.ts` (or new listener)
**Changes**: Listen for `security.transfer_undo_brute_force` and write audit event

The existing audit system writes events via the `AuditInterceptor` pattern. For security events triggered by guards (not controller actions), we write directly to the audit table:

```typescript
@OnEvent('security.transfer_undo_brute_force')
async handleBruteForceDetection(payload: {
  tokenHash: string;
  ip: string;
  attemptCount: number;
}) {
  // 1. Look up the transfer by token to get orgId
  // 2. Write audit event:
  await this.auditService.create({
    orgId,
    userId: null, // No authenticated user (public endpoint)
    action: 'security.rate_limit_exceeded',
    resourceType: 'team',
    resourceId: transferId,
    metadata: {
      endpoint: 'transfer-undo',
      ip: payload.ip,
      attemptCount: payload.attemptCount,
      severity: 'blocked',
    },
  });
  // 3. Queue security alert email (using existing template)
}
```

#### 4.2 Frontend Security Activity — Display Rate Limit Events
**File**: `apps/web/src/components/settings/security-activity.tsx`
**Changes**: Add handling for `security.rate_limit_exceeded` action type

The component already renders security events from the API. We just need to ensure the new event type has proper severity mapping and guidance text.

**Add to SECURITY_EVENT_SEVERITY constant (wherever defined):**
```typescript
'security.rate_limit_exceeded': 'blocked',
```

**Add to SECURITY_EVENT_GUIDANCE constant:**
```typescript
'security.rate_limit_exceeded': 'Multiple failed attempts were detected and blocked on a sensitive endpoint. If you did not trigger this, your account is safe — the attempts were denied.',
```

#### 4.3 Operations Health — Sustained Webhook Throttling
**Approach: Structured logging only (ops health integration deferred)**

Rather than adding complex Redis timestamp tracking + ops event emission inside the guard (which couples the guard to the operations health module and makes testing harder), the guard simply emits structured log lines at each 429:

```typescript
logger.warn({ ip, count, windowRemainingSec }, 'Resend webhook rate limit enforced');
```

This enables:
- Post-deployment alerting via log aggregation (query for sustained 429s within 10-minute windows)
- No additional Redis keys or module coupling in the guard
- Operations Health panel integration can be added later via a periodic cron that queries logs or a Redis counter

**Note:** Create a follow-up GitHub issue for "Operations Health integration for sustained webhook throttling" — this is observability enhancement, not security-critical. The rate limiting itself provides immediate protection regardless of whether ops is notified.

#### 4.4 Blocked Attempts Counter for Post-Undo Summary
**File**: `apps/api/src/modules/team/team.service.ts`
**Changes**: Add method to retrieve blocked attempt count for a token

```typescript
private async getBlockedAttemptCount(undoToken: string): Promise<number> {
  const tokenHash = createHash('sha256').update(undoToken).digest('hex').slice(0, 16);
  const key = `throttle:transfer-undo:blocked:${tokenHash}`;
  // Single O(1) GET — blocked count is accumulated atomically by the guard
  // during rate limiting (guard INCRs this key on each blocked request)
  if (!this.redis) return 0;
  try {
    const count = parseInt(await this.redis.get(key) ?? '0', 10);
    return Number.isNaN(count) ? 0 : count;
  } catch {
    return 0;
  }
}
```

**Guard-side accumulation** (in TransferUndoThrottleGuard, when blocking a request):
```typescript
// After determining request is blocked (count > TIER_1_MAX):
const blockedKey = `throttle:transfer-undo:blocked:${tokenHash}`;
await this.redis.incr(blockedKey);
await this.redis.expire(blockedKey, 25 * 3600); // 25h TTL — survives full undo window
```
Uses 25-hour TTL (same as grace key) so the blocked count is available for the post-undo security summary throughout the entire undo window, not just during the rate-limit window.

This avoids the O(N) `KEYS` command entirely — single atomic O(1) operation per read.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- Security event written with correct action, metadata, and severity
- Email queued with correct template and mandatory category
- Alert cooldown prevents duplicate emails within 4 hours
- `getBlockedAttemptCount` returns 0 when Redis unavailable
- `getBlockedAttemptCount` correctly sums blocked attempts across IPs

#### Integration Tests:
- Full flow: 21+ attempts → security event in audit log → visible in Security Activity frontend
- Operations health: sustained webhook throttling → warning appears in panel

### Success Criteria:

#### Automated Verification:
- [ ] Unit tests pass for security event emission
- [ ] Unit tests pass for blocked attempt counter
- [ ] TypeScript compilation passes
- [ ] Lint passes

#### Manual Verification:
- [ ] Security Activity feed shows rate limit events with correct severity/guidance
- [ ] Operations Health shows warning after sustained Resend webhook throttling
- [ ] Post-undo success shows blocked attempt count from API

---

## Phase 5: Guard Registration & Module Wiring

### Overview
Register all new guards in their respective NestJS modules, ensure Redis injection works, and verify the full dependency graph compiles.

### Implementation:

#### 5.1 Register TransferUndoThrottleGuard
**File**: `apps/api/src/modules/team/team.module.ts`
**Changes**: Add TransferUndoThrottleGuard to providers

The guard uses `@Inject('REDIS')` which is provided by the global Redis module. As long as 'REDIS' is registered globally (verify this), the guard can be injected as a provider in the team module.

#### 5.2 Register ResendWebhookThrottleGuard
**File**: `apps/api/src/modules/resend-webhook/resend-webhook.module.ts`
**Changes**: Add ResendWebhookThrottleGuard to providers

#### 5.3 Register IntegrationsPublicThrottleGuard
**File**: `apps/api/src/modules/integrations/integrations.module.ts`
**Changes**: Add IntegrationsPublicThrottleGuard to providers

#### 5.4 EventEmitter Integration
**File**: `apps/api/src/modules/team/team.module.ts`
**Changes**: Ensure `EventEmitterModule` is imported (likely already global)

The guard emits events via `EventEmitter2`. The dedicated `TransferUndoSecurityListener` listens with `@OnEvent()`. Verify:
- `EventEmitterModule.forRoot()` is registered in AppModule (should already be)
- Guard can inject EventEmitter2

**Guard execution order note:** When `@UseGuards(TransferUndoThrottleGuard)` is applied alongside the global `JwtGuard`, the execution order is: global guards first, then route-specific guards. Since `@Public()` causes JwtGuard to skip authentication (returns `true` early), the throttle guard executes second on the unauthenticated request. This is the correct order — the rate limiter does not depend on authentication context.

#### 5.5 Update Shared Package (if needed)
**File**: `packages/shared/src/constants/error-codes.ts`
**Changes**: Verify `RATE_LIMITED` exists (it does — confirmed)

**File**: `packages/shared/src/schemas/team.ts` (or wherever `undoTransferSchema` lives)
**Changes**: No changes needed — token validation already exists

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- Module compiles without circular dependency errors
- Guard injection resolves correctly (Redis provided)

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm build` succeeds (full monorepo build)
- [ ] `pnpm tsc --noEmit` passes across all packages
- [ ] No circular dependency warnings

#### Manual Verification:
- [ ] App starts locally without errors
- [ ] All three protected endpoints respond correctly under normal load

---

## Testing Strategy

Tests are written alongside implementation (TDD approach) as specified in each phase above. Summary:

| Phase | Test Type | Key Coverage |
|-------|-----------|-------------|
| 1 | Unit + Integration | Progressive lockout tiers, grace period, security alert emission |
| 2 | Unit + Integration | Simple throttle behavior, fallback, window reset |
| 3 | Component | Countdown timer, rate-limited state rendering, double-click |
| 4 | Unit + Integration | Event emission, blocked attempt counting, ops health |
| 5 | Integration | Module compilation, dependency injection |

**Test file locations** (colocated with source — no existing `__tests__` directories for guards):
- `apps/api/src/common/guards/transfer-undo-throttle.guard.spec.ts`
- `apps/api/src/common/guards/resend-webhook-throttle.guard.spec.ts`
- `apps/api/src/common/guards/integrations-public-throttle.guard.spec.ts`
- `apps/web/src/app/transfer-undo/page.test.tsx`

**Test infrastructure setup** (no existing guard tests — establishing pattern):
- Framework: vitest (configured in `apps/api/vitest.config.ts`)
- Redis mock: Create a simple mock implementing `incr`, `expire`, `ttl`, `get`, `set` methods
- ExecutionContext mock: Use NestJS `createMock` from `@golevelup/ts-jest` or manual mock with `switchToHttp().getRequest()/getResponse()`
- Pattern: Each test file creates a fresh guard instance with mocked Redis, exercises all tiers, verifies headers and error responses

## Performance Considerations

- **Redis latency**: Each guard adds one `INCR` + conditional `EXPIRE` + conditional `TTL` call (~1-3ms). Negligible for these low-frequency endpoints.
- **In-memory fallback bounded**: Max 500-1000 entries per guard with FIFO eviction. Memory impact: <100KB per guard.
- **Cleanup intervals**: 5-minute stale entry cleanup prevents unbounded growth.
- **No hot path impact**: None of these endpoints are on hot paths (transfer-undo is used rarely, webhooks are external, integrations checks are cacheable).
- **Cache-Control on integrations**: 5-minute cache eliminates most repeated requests before they hit the server.

## Quality Rules Compliance (REQUIRED)

| Rule | Relevant? | How Satisfied |
|------|-----------|---------------|
| QR-001: No sequential loop updates | No | No loops over DB updates in this implementation |
| QR-002: All queries must have limits | Yes | `getBlockedAttemptCount` uses Redis KEYS (bounded by rate limit window); audit event creation is single-row insert |
| QR-003: No raw parseInt | Yes | Using `parseInt(..., 10)` only with `?? '0'` fallback and result is bounded by known range |
| QR-004: JSONB typed access | No | No JSONB columns accessed |
| QR-005: Rate limiting must fail closed | Yes | All guards use in-memory fallback for RATE LIMITING enforcement (fail-closed). The grace period extension (non-critical UX feature) returns 0 on Redis failure — this does not bypass rate limiting, only skips the expiry extension bonus. The blocked-attempts counter also returns 0 on Redis failure (display-only, non-security). |
| QR-006: Dedup/idempotency TTL | No | No dedup in this implementation |
| QR-007: Token format validation | Yes | TransferUndoController already validates via `undoTransferSchema`; guard also validates token presence in body before hashing |
| QR-008: Public endpoints must have rate limiting | Yes | This is the primary rule being satisfied — all 5 public endpoints get guards |
| QR-009: Fire-and-forget error logging | Yes | Security alert email queuing uses `.catch(err => logger.error(...))` pattern |
| QR-010: Loops/waits must have timeouts | No | No polling loops introduced |
| QR-011: DB commit before fallible side-effects | Yes | Grace period is stored in Redis (not DB); security alert is fire-and-forget with error logging. The undo operation itself is already atomic. |
| QR-012: No hardcoded string literals | Yes | Using constants for tier thresholds, window durations, Redis key prefixes |
| QR-013: Centralized config | Yes | Threshold values are file-level constants (acceptable for guard-specific config); not using process.env anywhere |
| QR-014: Distinct states | N/A | No status conflation |
| QR-015: Bulk-load before loop | No | `getBlockedAttemptCount` uses a single O(1) Redis GET on an atomically-incremented counter — no loop or KEYS scan involved. N/A. |

## Migration Notes

- No database schema changes required
- No Drizzle migrations needed
- Redis keys are new and self-expiring (no cleanup migration needed)
- Deployment is backwards-compatible (guards simply didn't exist before)
- Rollback: remove `@UseGuards()` decorators to revert to current behavior

## Redis Key Rollback & Cleanup

If rate limiting needs to be disabled for a specific token (e.g., support case where user locked themselves out):

```bash
# Clear rate limit state for a specific token hash
redis-cli DEL "throttle:transfer-undo:{tokenHash}:*"
redis-cli DEL "throttle:transfer-undo:global:{tokenHash}"
redis-cli DEL "throttle:transfer-undo:blocked:{tokenHash}"
redis-cli DEL "transfer-undo:grace:{tokenHash}"
redis-cli DEL "security:transfer-undo-alert:{tokenHash}"
```

All keys are self-expiring (TTL ≤ 25h), so no orphan cleanup is needed in normal operation. If Redis is flushed, the in-memory fallback engages immediately and rate limiting continues without interruption.

For the simpler guards (Resend webhook, integrations), keys expire within 60s. No manual intervention should ever be needed.

## References

- Original ticket: Issue #335
- Quality rules: `docs/context/quality-rules.md` (QR-005, QR-008)
- Audit baseline: `docs/context/audit-baseline.md` (tracked as open)
- Pattern reference: `apps/api/src/common/guards/unsubscribe-throttle.guard.ts`
- Pattern reference: `apps/api/src/modules/webhooks/webhook-rate-limiter.ts`
- Pattern reference: `apps/api/src/modules/auth/security-alert.service.ts`
- Frontend pattern: `apps/web/src/app/unsubscribe/page.tsx` (countdown timer)
- Frontend utility: `apps/web/src/lib/handle-rate-limit.ts`
