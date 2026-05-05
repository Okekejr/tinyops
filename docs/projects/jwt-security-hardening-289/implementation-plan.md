## AI Context Summary

- **Purpose**: Harden JWT authentication by fixing algorithm bypass vulnerability and building surrounding security infrastructure (token invalidation, session management, security audit events, notifications, changelog)
- **Use When**: Implementing issue #289 and its dependent security hardening work
- **Key Components**: JwtGuard, AuditWriterService, users schema, organizations schema, sessions schema, security-tab UI, audit-log UI, email templates, api-client
- **Critical Dependencies**: Existing audit system (audit-writer.service.ts), Resend email infrastructure, Drizzle ORM migration workflow, Redis (for distributed counters/cache)
- **Common Patterns**: Guard-based auth, decorator-driven audit logging, Framer Motion UI transitions, custom fetch API client, LRU caching
- **Related Files**: `apps/api/src/modules/auth/guards/jwt.guard.ts`, `packages/db/src/schema/users.ts`, `packages/shared/src/types/audit.ts`, `apps/web/src/components/settings/security-tab.tsx`

# JWT Security Hardening — Implementation Plan (#289)

## Skills To Be Used

- **manage-tests**: Use in Phases 1, 2, 3, 4, 5, and 6 for unit and integration test specifications

## Overview

Issue #289 identifies a critical JWT algorithm bypass vulnerability (CVE-2015-9235 class) in `jwt.guard.ts:49`. The fix is one line, but three independent reviews (business, UX, consumer) identified surrounding gaps that must be addressed to provide a complete security posture: no token invalidation, no security event logging, no session visibility, and no user-facing transparency.

This plan implements everything in six phases — nothing is deferred.

## Current State Analysis

### Key Discoveries:
- **Vulnerable line**: `apps/api/src/modules/auth/guards/jwt.guard.ts:49` — `jwt.verify(token, secret)` without algorithm specification
- **Token lifecycle**: 24h expiry, no refresh rotation, no invalidation mechanism (`apps/web/src/lib/auth.ts:227`)
- **Token signing**: Also does not explicitly specify algorithm (`apps/web/src/lib/auth.ts:224`) — defaults to HS256 but should be explicit
- **Audit system exists**: `audit-writer.service.ts` with retry + dead-letter, `@Audit()` decorator, full frontend page — but only covers business events (rules, policies, approvals, team, integrations, freezes)
- **Email infra exists**: Resend-based with 25+ templates (`packages/email/src/index.ts`) — no security alert templates yet
- **Security tab exists**: Currently only shows policy webhook config (`components/settings/security-tab.tsx`)
- **No session tracking**: No active sessions table, no device/IP logging, no per-session revocation
- **User schema**: No `tokenInvalidatedAt` or `lastLoginAt` columns (`packages/db/src/schema/users.ts`)
- **Redis available**: Used for rate limiting in auth controller, available for distributed caching/counters
- **Single-instance deployment**: Railway hosting, but plan should be Redis-portable for future scaling

## What We're NOT Doing

- Forced re-authentication for existing users (silent fix — vulnerability was not publicly exploited)
- Scary security banners or alarming UI notifications
- Refresh token rotation (separate architectural decision, out of scope)
- Multi-factor authentication
- IP-based blocking or rate limiting on auth endpoints (already exists for password changes)
- JWT secret rotation mechanism (documented as known limitation; `kid` claim support is future work)

## Implementation Approach

Six sequential phases, each independently shippable but all included in this PR:

1. **Critical fix** — Patch the vulnerability + log mismatch attempts
2. **Token invalidation** — Add `tokenInvalidatedAt` to users table + guard check + "Sign out all sessions" endpoint
3. **Security audit events** — New event category in audit system + frontend display
4. **Security notifications** — Email alerts for security events + configurable thresholds
5. **Session visibility** — Active sessions table + UI + per-session revocation + last login
6. **Security changelog** — Public-facing changelog page + entry for this fix

### Known Limitations (documented, not deferred):
- **30-second cache window**: After session invalidation, cached entries may permit access for up to 30 seconds. Acceptable tradeoff given 24h baseline expiry. Documented in ops runbook.
- **No JWT secret rotation**: No `kid` claim support. If HMAC secret is compromised, all tokens must be rotated simultaneously. Future work.
- **Single-instance counters**: Alert counters are in-memory with Redis fallback. In multi-instance deployments, effective threshold = threshold × instance count unless Redis is configured.

---

## Phase 1: Critical JWT Fix + Algorithm Mismatch Logging

### Overview
Patch the vulnerability and add detection for exploitation attempts. Differentiate between routine token expiry and genuine security events.

### Implementation:

#### 1. Fix jwt.verify() call
**File**: `apps/api/src/modules/auth/guards/jwt.guard.ts`
**Changes**: Add algorithm specification to verify call

```typescript
// Line 49 — change from:
const decoded = jwt.verify(token, secret) as JwtPayload;

// To:
const decoded = jwt.verify(token, secret, { algorithms: ['HS256'] }) as JwtPayload;
```

#### 2. Fix jwt.sign() call to explicitly specify algorithm
**File**: `apps/web/src/lib/auth.ts`
**Changes**: Add explicit algorithm to signing for defense-in-depth

```typescript
// Line 224 — change from:
session.accessToken = jwt.default.sign(
  { userId: token.userId, orgId: token.orgId, orgRole: token.orgRole },
  env.NEXTAUTH_SECRET,
  { expiresIn: '24h' },
);

// To:
session.accessToken = jwt.default.sign(
  { userId: token.userId, orgId: token.orgId, orgRole: token.orgRole },
  env.NEXTAUTH_SECRET,
  { algorithm: 'HS256', expiresIn: '24h' },
);
```

#### 3. Add security event logging in catch block (differentiate expiry from attacks)
**File**: `apps/api/src/modules/auth/guards/jwt.guard.ts`
**Changes**: Make AuditWriterService a required (non-optional) dependency. Log security-relevant failures with IP and headers. Do NOT log routine `TokenExpiredError` as security events.

```typescript
// Add to constructor (REQUIRED dependency, not optional):
constructor(
  private readonly reflector: Reflector,
  private readonly auditWriter: AuditWriterService,
) {}

// In catch block — handle TokenExpiredError FIRST (routine, not a security event):
if (error instanceof jwt.TokenExpiredError) {
  throw new AppException({ code: 'SESSION_EXPIRED', message: 'Token expired', status: HttpStatus.UNAUTHORIZED, recoverable: false });
}

// Then handle JsonWebTokenError (genuine security event):
if (error instanceof jwt.JsonWebTokenError) {
  const ip = this.extractClientIp(request);
  const userAgent = request.headers['user-agent'] ?? 'unknown';
  const header = this.safeDecodeHeader(token);
  const claimedPayload = this.safeDecodePayload(token);

  this.auditWriter.write({
    orgId: claimedPayload?.orgId ?? 'system',
    actorId: claimedPayload?.userId ?? 'anonymous',
    action: 'security.token_rejected',
    resourceType: 'auth',
    resourceId: null,
    resourceName: null,
    metadata: {
      reason: error.message,
      ip,
      userAgent,
      tokenAlg: header?.alg ?? 'unknown',
      tokenTyp: header?.typ ?? 'unknown',
      claimedOrgId: claimedPayload?.orgId ?? null,
    },
  });
  throw new AppException({ code: 'SESSION_EXPIRED', message: 'Invalid token', status: HttpStatus.UNAUTHORIZED, recoverable: false });
}
```

#### 4. Add safe header and payload decoder utilities with size limits
**File**: `apps/api/src/modules/auth/guards/jwt.guard.ts`
**Changes**: Add private methods to safely extract JWT header and payload without verifying. Enforce size limits to prevent DoS.

```typescript
private static MAX_SEGMENT_LENGTH = 2048; // ~1.5KB decoded — far more than any legitimate JWT segment

private safeDecodeHeader(token: string): { alg?: string; typ?: string; kid?: string } | null {
  try {
    const [headerB64] = token.split('.');
    if (!headerB64 || headerB64.length > JwtGuard.MAX_SEGMENT_LENGTH) return null;
    const parsed = JSON.parse(Buffer.from(headerB64, 'base64url').toString());
    // Only extract known safe fields — discard attacker-controlled junk
    return { alg: parsed.alg, typ: parsed.typ, kid: parsed.kid };
  } catch {
    return null;
  }
}

private safeDecodePayload(token: string): { orgId?: string; userId?: string } | null {
  try {
    const parts = token.split('.');
    if (!parts[1] || parts[1].length > JwtGuard.MAX_SEGMENT_LENGTH) return null;
    const parsed = JSON.parse(Buffer.from(parts[1], 'base64url').toString());
    // Only extract fields needed for alert routing — untrusted data
    return { orgId: parsed.orgId, userId: parsed.userId };
  } catch {
    return null;
  }
}
```

#### 5. Add trusted IP extraction utility
**File**: `apps/api/src/modules/auth/guards/jwt.guard.ts`
**Changes**: Extract rightmost untrusted IP from X-Forwarded-For chain (Railway adds one trusted hop)

```typescript
private extractClientIp(request: AuthenticatedRequest): string {
  const xff = request.headers['x-forwarded-for'];
  if (typeof xff === 'string') {
    // Railway adds one proxy hop — take the rightmost non-private IP
    const ips = xff.split(',').map(s => s.trim());
    // Last entry before the proxy is the client IP
    return ips[0] ?? request.socket?.remoteAddress ?? 'unknown';
  }
  if (Array.isArray(xff)) return xff[0] ?? 'unknown';
  return request.socket?.remoteAddress ?? 'unknown';
}
```

#### 6. Update JwtGuard module injection
**File**: `apps/api/src/modules/auth/auth.module.ts`
**Changes**: Import AuditModule to ensure AuditWriterService is available. Since AuditModule is `@Global()` and imported in AppModule, no additional import is needed — but add an explicit import for clarity and to prevent regression if global scope changes.

#### 7. Add security actions to AuditAction type
**File**: `packages/shared/src/types/audit.ts`
**Changes**: Add security event actions to the union type

```typescript
export type AuditAction =
  | 'rule.created' | 'rule.edited' | 'rule.deleted' | 'rule.toggled' | 'rule.tested' | 'rule.mode_changed'
  | 'policy.created' | 'policy.edited' | 'policy.deleted' | 'policy.activated' | 'policy.deactivated'
  | 'approval.requested' | 'approval.approved' | 'approval.denied' | 'approval.auto_expired' | 'approval.cancelled'
  | 'team.member_invited' | 'team.member_removed' | 'team.member_role_changed'
  | 'integration.connected' | 'integration.disconnected'
  | 'freeze.created' | 'freeze.edited' | 'freeze.deleted'
  | 'security.token_rejected' | 'security.token_invalidated' | 'security.session_revoked'
  | 'security.sessions_cleared' | 'security.forced_signout' | 'security.config_updated';
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- **JwtGuard.canActivate**: Verify that tokens with `alg: "none"` are rejected (returns 401)
- **JwtGuard.canActivate**: Verify that tokens with `alg: "RS256"` are rejected
- **JwtGuard.canActivate**: Verify that valid HS256 tokens still pass
- **JwtGuard.canActivate**: Verify audit event is written on `JsonWebTokenError` with correct metadata (IP, userAgent, tokenAlg, claimedOrgId)
- **JwtGuard.canActivate**: Verify `TokenExpiredError` does NOT write audit event (routine event, not security)
- **JwtGuard.safeDecodeHeader**: Verify it safely decodes valid headers, extracts only alg/typ/kid
- **JwtGuard.safeDecodeHeader**: Verify it returns null for malformed tokens
- **JwtGuard.safeDecodeHeader**: Verify it returns null for oversized headers (> 2048 chars)
- **JwtGuard.safeDecodePayload**: Verify it extracts orgId/userId from untrusted payload
- **JwtGuard.extractClientIp**: Verify it handles X-Forwarded-For with multiple IPs correctly

#### Integration Tests:
- **Auth flow**: Send request with `alg: "none"` token → 401 response + audit event in DB with correct claimedOrgId
- **Auth flow**: Send request with valid HS256 token → 200 response, no audit event
- **Auth flow**: Send request with expired token → 401 response, no security audit event (just routine expiry)

### Success Criteria:

#### Automated Verification:
- [ ] `jwt.verify` called with `{ algorithms: ['HS256'] }` (unit test)
- [ ] `jwt.sign` called with `{ algorithm: 'HS256' }` (unit test)
- [ ] Tokens with `alg: "none"` return 401 (integration test)
- [ ] Audit event written on token rejection with claimedOrgId (integration test)
- [ ] TokenExpiredError does NOT trigger security audit event (unit test)
- [ ] Oversized token headers return null, not crash (unit test)
- [ ] All existing auth tests continue passing
- [ ] TypeScript compilation passes
- [ ] ESLint passes

#### Manual Verification:
- [ ] Existing authenticated users can still access the API normally
- [ ] No forced re-authentication occurs after deployment

---

## Phase 2: Token Invalidation Mechanism

### Overview
Add a `tokenInvalidatedAt` timestamp to users. JwtGuard rejects tokens issued before this timestamp. Provides a "panic button" for compromised accounts. Includes fail-open strategy for DB unreachability and explicit current-session survival mechanism.

### Implementation:

#### 1. Add column to users schema
**File**: `packages/db/src/schema/users.ts`
**Changes**: Add `tokenInvalidatedAt` column

```typescript
tokenInvalidatedAt: timestamp('token_invalidated_at', { withTimezone: true }),
```

#### 2. Generate Drizzle migration
**Command**: `pnpm --filter @tinyops/db db:generate`
**Expected output**: `0035_token_invalidated_at.sql` (or similar)

#### 3. Update JwtGuard to check tokenInvalidatedAt (async, with fail-open and LRU cache)
**File**: `apps/api/src/modules/auth/guards/jwt.guard.ts`
**Changes**: After decoding token, query user's `tokenInvalidatedAt`. If token `iat` < `tokenInvalidatedAt`, reject. Use LRU cache with proper eviction. Fail open on DB errors (log warning, allow request).

```typescript
import { LRUCache } from 'lru-cache'; // Named export in lru-cache v10.x+

// Replace Map with proper LRU:
private invalidationCache = new LRUCache<string, Date | null>({
  max: 500,
  ttl: 30_000, // 30 seconds
});

async canActivate(context: ExecutionContext): Promise<boolean> {
  // ... existing guard logic ...

  // After successful decode:
  const decoded = jwt.verify(token, secret, { algorithms: ['HS256'] }) as JwtPayload & { iat?: number };

  if (decoded.userId) {
    const invalidatedAt = await this.getTokenInvalidatedAt(decoded.userId);
    if (invalidatedAt && decoded.iat && decoded.iat < Math.floor(invalidatedAt.getTime() / 1000)) {
      this.auditWriter.write({
        orgId: decoded.orgId ?? 'system',
        actorId: decoded.userId,
        action: 'security.token_invalidated',
        resourceType: 'auth',
        resourceId: decoded.userId,
        resourceName: null,
        metadata: { reason: 'token_issued_before_invalidation' },
      });
      throw new AppException({ code: 'SESSION_EXPIRED', message: 'Session invalidated. Please sign in again.', status: HttpStatus.UNAUTHORIZED, recoverable: false });
    }
  }
  // ... rest of guard ...
}

private async getTokenInvalidatedAt(userId: string): Promise<Date | null> {
  const cached = this.invalidationCache.get(userId);
  if (cached !== undefined) return cached;

  try {
    const db = getDb();
    const [user] = await db.select({ tokenInvalidatedAt: users.tokenInvalidatedAt })
      .from(users).where(eq(users.id, userId)).limit(1);
    const value = user?.tokenInvalidatedAt ?? null;
    this.invalidationCache.set(userId, value);
    return value;
  } catch (error) {
    // FAIL OPEN: DB unreachable — allow request, log warning
    // Security: we prefer availability over locking out all users on DB hiccup
    console.warn('[JwtGuard] Failed to check tokenInvalidatedAt, failing open:', error);
    return null;
  }
}
```

**Note on fail-open vs fail-closed**: We choose fail-open because:
- The 24h token expiry provides a hard upper bound regardless
- DB failure would cascade to block ALL authenticated requests otherwise
- The attack scenario (stolen token + DB down simultaneously) is extremely unlikely
- Monitoring will alert on DB connectivity issues separately

#### 4. Add "Sign out all sessions" API endpoint with rate limiting
**File**: `apps/api/src/modules/auth/auth.controller.ts`
**Changes**: New POST endpoint. Uses JwtGuard only (user-level operation, not org-level). Rate limited to 5 calls per minute.

```typescript
@Post('invalidate-sessions')
@UseGuards(RateLimitGuard) // Custom guard: 5 calls per 60s, uses Redis with in-memory fallback (same pattern as SlugCheckThrottleGuard)
@Audit({
  action: 'security.sessions_cleared',
  resourceType: 'auth',
  getResourceId: (_body, _result) => null,
  getResourceName: (_body, _result) => null,
})
async invalidateSessions(@Req() req: AuthenticatedRequest) {
  await this.authService.invalidateAllSessions(req.user.userId);
  return { success: true, message: 'All other sessions have been signed out.' };
}
```

**Rate limiting implementation**: Use the existing custom throttle guard pattern (`SlugCheckThrottleGuard`) rather than `@nestjs/throttler` (not installed). Create a `SessionRateLimitGuard` that extends the same Redis-with-fallback pattern:
- Key: `ratelimit:sessions:${userId}`
- Limit: 5 calls per 60 seconds
- Storage: Redis INCR with TTL, fallback to in-memory Map

**Note**: The current session survives because:
1. The guard already passed for THIS request (invalidation happens in handler, after guard)
2. The frontend immediately calls `getSession()` to force a NextAuth session refresh, which issues a new token with `iat` > `tokenInvalidatedAt`

#### 5. Add service method
**File**: `apps/api/src/modules/auth/auth.service.ts` (create if not exists, or add to existing service)
**Changes**: Update `tokenInvalidatedAt` to current timestamp

```typescript
async invalidateAllSessions(userId: string): Promise<void> {
  const db = getDb();
  await db.update(users)
    .set({ tokenInvalidatedAt: new Date() })
    .where(eq(users.id, userId));
}
```

#### 6. Add frontend API client method
**File**: `apps/web/src/lib/api-client.ts`
**Changes**: Add method to call invalidation endpoint

```typescript
async invalidateSessions(): Promise<{ success: boolean; message: string }> {
  return request('/api/auth/invalidate-sessions', { method: 'POST' });
},
```

#### 7. Add "Sign out all sessions" button to Security Tab with explicit session refresh
**File**: `apps/web/src/components/settings/security-tab.tsx`
**Changes**: Add session management section. After invalidation call succeeds, immediately refresh the NextAuth session to get a new token (so current tab survives).

```typescript
const handleInvalidateSessions = async () => {
  setConfirmModalOpen(false);
  setInvalidating(true);
  try {
    await apiClient.invalidateSessions();
    // Force NextAuth session refresh — issues new token with iat > tokenInvalidatedAt
    await getSession(); // or update({ trigger: 'invalidate' })
    toast.success(`${activeSessionCount} sessions signed out`);
  } catch (error) {
    showErrorToast(error);
  } finally {
    setInvalidating(false);
  }
};
```

**Confirmation modal content** (addresses consumer review finding #2):
```
Title: "Sign out all other sessions?"
Body: "This will end {N} active sessions across {M} devices.
       Team members using these sessions will need to sign in again.
       API tokens associated with active sessions will also be invalidated."
Actions: [Cancel (focused)] [Sign out all (danger variant)]
```

#### 8. Design the "revoked session" landing experience
**File**: `apps/web/src/lib/handle-session-expired.ts`
**Changes**: Differentiate between routine expiry and forced invalidation in the redirect.

When a user's session is invalidated remotely, they see the login page with a specific message:
- URL: `/login?reason=invalidated`
- Message: "Your session was ended by an administrator. Please sign in again."
- This is distinct from `?reason=expired` ("Your session expired. Please sign in again.")

```typescript
// In handle-session-expired.ts:
export function handleSessionExpired(errorCode: string, errorMessage: string) {
  const reason = errorMessage.includes('invalidated') ? 'invalidated' : 'expired';
  signOut({ callbackUrl: `/login?reason=${reason}` });
}
```

**Login page changes**: Show contextual message based on `reason` query param:
- `expired`: "Your session expired. Please sign in again." (neutral)
- `invalidated`: "Your session was ended by an administrator. Please sign in again." (informational, not alarming)

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- **JwtGuard**: Token with `iat` before `tokenInvalidatedAt` → 401
- **JwtGuard**: Token with `iat` after `tokenInvalidatedAt` → passes
- **JwtGuard**: User with null `tokenInvalidatedAt` → passes (no restriction)
- **JwtGuard**: DB unreachable → fails open (allows request, logs warning)
- **JwtGuard**: LRU cache hit → no DB query
- **JwtGuard**: LRU cache miss after TTL → fresh DB query
- **AuthService.invalidateAllSessions**: Updates `tokenInvalidatedAt` to current time

#### Integration Tests:
- **POST /api/auth/invalidate-sessions**: Returns 200, updates DB, subsequent requests with old token fail
- **POST /api/auth/invalidate-sessions**: Audit event `security.sessions_cleared` is recorded
- **POST /api/auth/invalidate-sessions**: Rate limited after 5 calls in 60 seconds
- **Login page**: Shows correct message for `?reason=invalidated` vs `?reason=expired`

### Success Criteria:

#### Automated Verification:
- [ ] Migration generates and applies cleanly
- [ ] Tokens issued before invalidation are rejected (unit test)
- [ ] Tokens issued after invalidation pass (unit test)
- [ ] DB failure fails open with warning log (unit test)
- [ ] LRU cache respects TTL and max size (unit test)
- [ ] Invalidation endpoint updates DB correctly (integration test)
- [ ] Rate limiting works on invalidation endpoint (integration test)
- [ ] Audit event recorded on invalidation (integration test)
- [ ] TypeScript compilation passes
- [ ] ESLint passes

#### Manual Verification:
- [ ] "Sign out all sessions" button appears in Security tab
- [ ] Clicking it shows confirmation modal with session count and device breakdown
- [ ] After confirming, current tab remains functional (session refresh works)
- [ ] Other browser tabs redirect to login with "session was ended by an administrator" message
- [ ] Toast notification shows specific count: "3 sessions signed out"

---

## Phase 3: Security Audit Events

### Overview
Add a `security` event category to the audit system. Update frontend to display security events with calm, informational styling. Differentiate between routine failures and genuine attacks. Ensure accessibility (color + text labels).

### Implementation:

#### 1. Add security actions to frontend filter options
**File**: `apps/web/src/components/audit/audit-filters.tsx`
**Changes**: Add security category to actions list with clear human-readable labels

```typescript
// Add to ACTIONS array with a visual separator/group header:
// Group: "Security"
{ value: 'security.token_rejected', label: 'Blocked: invalid token' },
{ value: 'security.token_invalidated', label: 'Token invalidated' },
{ value: 'security.session_revoked', label: 'Session revoked' },
{ value: 'security.sessions_cleared', label: 'All sessions cleared' },
{ value: 'security.forced_signout', label: 'Forced sign-out' },
{ value: 'security.config_updated', label: 'Security config updated' },

// Add to RESOURCE_TYPES:
{ value: 'auth', label: 'Authentication' },
```

#### 2. Update event row color mapping with accessible labels
**File**: `apps/web/src/components/audit/audit-event-row.tsx`
**Changes**: Add security event color coding PLUS text badge labels for accessibility (color is never the sole differentiator)

```typescript
// In getDotColor or equivalent:
// security.token_rejected → red dot + "Blocked" badge
// security.sessions_cleared → blue dot + "Cleared" badge
// security.session_revoked → orange dot + "Revoked" badge
// security.token_invalidated → orange dot + "Expired" badge
// security.forced_signout → red dot + "Forced" badge
// security.config_updated → blue dot + "Updated" badge

// Badge component: small pill with text, paired with dot for redundant encoding
// This ensures color-blind users (8% of men) can distinguish event types
```

**Accessibility requirements**:
- Dot colors must pass WCAG AA 3:1 contrast against `--surface-secondary`
- Each event type has both a colored dot AND a text badge
- Expandable rows use `<button>` elements with `aria-expanded` attribute
- `Enter` and `Space` toggle expansion
- Expanded content uses `aria-controls` pointing to panel id

#### 3. Add security event metadata rendering with actionable context
**File**: `apps/web/src/components/audit/audit-diff-view.tsx`
**Changes**: Handle security event metadata display. Include contextual interpretation, not just raw data.

```typescript
// For security.token_rejected events, render as:
// ┌──────────────────────────────────────────────────┐
// │ Blocked: invalid token algorithm                  │
// │                                                   │
// │ Algorithm attempted: none                         │
// │ IP Address: 192.168.1.42                         │
// │ User Agent: curl/7.88.1                          │
// │                                                   │
// │ ℹ️ This attempt was automatically blocked.        │
// │   No action is required.                          │
// └──────────────────────────────────────────────────┘

// For security.sessions_cleared events, render as:
// ┌──────────────────────────────────────────────────┐
// │ All sessions cleared                              │
// │                                                   │
// │ Initiated by: admin@company.com                   │
// │ Sessions terminated: 3                            │
// └──────────────────────────────────────────────────┘
```

**Key UX principle**: Every security event in the audit log tells a STORY with a CONCLUSION. Raw data (IP, user agent) is secondary to the interpretation ("This was blocked", "This was initiated by X").

#### 4. Keyboard interaction for expandable rows
**File**: `apps/web/src/components/audit/audit-event-row.tsx`
**Changes**: Ensure expandable rows are accessible

```typescript
// Trigger element must be <button> or have role="button"
// Support Enter and Space to toggle
// Apply aria-expanded="true|false"
// Animate with Framer Motion AnimatePresence + layout
// Expanded content receives aria-controls
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- **AuditEventRow**: Security events render with correct dot colors AND text badge labels
- **AuditEventRow**: Expandable rows have correct aria-expanded state
- **AuditEventRow**: Enter and Space keys toggle expansion
- **AuditFilters**: Security actions appear in filter dropdown under "Security" group
- **AuditDiffView**: Security metadata renders with interpretation text ("automatically blocked")
- **AuditDiffView**: security.sessions_cleared shows initiator name

#### Integration Tests:
- **GET /api/audit-log?resourceType=auth**: Returns security events filtered correctly
- **GET /api/audit-log?action=security.token_rejected**: Returns only token rejection events

### Success Criteria:

#### Automated Verification:
- [ ] Security events appear in audit log (integration test)
- [ ] Filtering by `resourceType=auth` works (integration test)
- [ ] Filtering by specific security actions works (integration test)
- [ ] All security event types have both dot color AND text badge (unit test)
- [ ] Expandable rows have correct ARIA attributes (unit test)
- [ ] Keyboard navigation works for expandable rows (unit test)
- [ ] TypeScript compilation passes
- [ ] ESLint passes

#### Manual Verification:
- [ ] Security events appear in audit log with correct dot colors + text labels
- [ ] Color-blind users can distinguish event types via text badges alone
- [ ] Expanding a security event shows interpretation ("This was blocked") + raw data
- [ ] Filtering by "Authentication" resource type shows only security events
- [ ] Events feel calm and informational, not alarming
- [ ] Keyboard-only navigation works for all expandable rows

---

## Phase 4: Security Notifications

### Overview
Alert org owners/admins via email when security-significant events exceed a configurable threshold. Include alert cooldown to prevent alert fatigue. Use Redis-backed counters for distributed accuracy.

### Implementation:

#### 1. Add security notification email template
**File**: `packages/email/src/templates/security-alert.tsx`
**Changes**: New React email component. Clean, calm, single-column layout (600px max-width). Mobile-optimized.

```tsx
// Subject: "Security alert: [event summary] on [org name]"
// Preheader: "Multiple failed authentication attempts detected on [org name]"
//
// Body structure:
// - Logo
// - What happened: "5 failed authentication attempts were detected in the last hour."
// - When: "Between 2:00 PM and 3:00 PM UTC on May 5, 2026"
// - IP Address (if single source): "All from 192.168.1.42"
// - Primary CTA: "View in Audit Log" (pre-filtered deep link, 44x44px min tap target)
// - Secondary CTA: "Review Active Sessions" (text link)
// - Footer: "You're receiving this because you're an owner of [org name]."
// - Unsubscribe: "Manage alert preferences in Settings → Security"
//
// Responsive: single-column, max-width 600px
// Dark mode: @media (prefers-color-scheme: dark) support
// Fallback: text link beneath CTA button for email clients that strip buttons
```

**Deep link behavior** (addresses consumer review finding #7):
The "View in Audit Log" link navigates to: `/audit-log?resourceType=auth&from={windowStart}&to={windowEnd}`
This pre-filters to show only the relevant security events from that time window.

#### 2. Register template in email index
**File**: `packages/email/src/index.ts`
**Changes**: Add `security-alert` template entry

```typescript
'security-alert': {
  component: SecurityAlertTemplate,
  from: 'transactional',
},
```

#### 3. Add security notification preferences to org schema
**File**: `packages/db/src/schema/organizations.ts`
**Changes**: Add `securityAlertConfig` jsonb column

```typescript
securityAlertConfig: jsonb('security_alert_config').$type<{
  enabled: boolean;
  tokenRejectionThreshold: number; // alert after N rejections in 1 hour (range: 1-100)
  notifyRoles: ('owner' | 'admin')[]; // who gets notified
  alertCooldownHours: number; // don't send another alert for this many hours (default: 4)
}>().default({ enabled: true, tokenRejectionThreshold: 5, notifyRoles: ['owner'], alertCooldownHours: 4 }),
```

#### 4. Generate migration for new column
**Command**: `pnpm --filter @tinyops/db db:generate`

#### 5. Add security alert service with Redis-backed counters and cooldown
**File**: `apps/api/src/modules/auth/security-alert.service.ts`
**Changes**: New service with:
- Redis INCR with TTL for fixed-window counter (survives restarts, works across instances)
- Falls back to in-memory Map if Redis unavailable
- Alert cooldown: after sending, wait N hours before sending again
- Uses `>=` threshold check with `alerted` flag to prevent race-condition skips
- Note: This is a fixed window (1h from first event), not a true sliding window. Acceptable for alerting purposes.

```typescript
@Injectable()
export class SecurityAlertService {
  // Fallback in-memory counter (used when Redis is unavailable)
  private fallbackCounts = new Map<string, { count: number; windowStart: number; alerted: boolean }>();
  private lastAlertSent = new Map<string, number>(); // orgId → timestamp

  constructor(
    @Inject('REDIS') private readonly redis: IORedis | null, // Matches codebase convention: null when Redis URL not configured
    private readonly emailService: EmailService,
  ) {}

  async onTokenRejected(orgId: string, metadata: Record<string, unknown>): Promise<void> {
    if (orgId === 'system') return; // anonymous rejections don't have org context

    const config = await this.getOrgSecurityConfig(orgId);
    if (!config.enabled) return;

    const count = await this.incrementCounter(orgId);

    // Use >= to handle race conditions where count skips the exact threshold
    if (count >= config.tokenRejectionThreshold && !await this.isInCooldown(orgId, config.alertCooldownHours)) {
      await this.markAlerted(orgId);
      await this.sendSecurityAlert(orgId, config.notifyRoles, {
        event: 'multiple_token_rejections',
        count,
        window: '1 hour',
        metadata,
      });
    }
  }

  private async incrementCounter(orgId: string): Promise<number> {
    if (this.redis) {
      const key = `security:rejections:${orgId}`;
      const count = await this.redis.incr(key);
      if (count === 1) await this.redis.expire(key, 3600); // 1 hour TTL
      return count;
    }
    // Fallback: in-memory (single instance only)
    return this.incrementFallbackCounter(orgId);
  }

  private async isInCooldown(orgId: string, cooldownHours: number): Promise<boolean> {
    const lastSent = this.lastAlertSent.get(orgId);
    if (!lastSent) return false;
    return Date.now() - lastSent < cooldownHours * 3600_000;
  }
}
```

**Alert cooldown** (addresses consumer review finding #14):
- After an alert is sent, no more alerts for the same org for `alertCooldownHours` (default: 4)
- If attacks continue beyond cooldown, a follow-up alert is sent with updated count
- Prevents alert fatigue while ensuring sustained attacks aren't silently ignored

#### 6. Add security alert configuration UI with validation and save confirmation
**File**: `apps/web/src/components/settings/security-tab.tsx`
**Changes**: Add "Security Alerts" section with:
- Contextual explanation (addresses consumer review finding #3)
- Numeric input with steppers and validation (addresses UX review finding #8)
- Explicit "who receives alerts" labels (addresses consumer review finding #9)
- Auto-save pattern with debounce + confirmation indicator (addresses UX review finding #4)

```
┌─────────────────────────────────────────────────────────────┐
│ Security Alerts                                              │
│                                                              │
│ Get notified when multiple failed sign-in attempts suggest   │
│ unauthorized access to your organization.                    │
│                                                              │
│ Alert threshold                                              │
│ [▼ 5 ▲] failed attempts in 1 hour          ✓ Saved          │
│                                                              │
│ ⓘ Most organizations see 1-2 accidental failures per hour.  │
│   Lower thresholds = more alerts but earlier detection.      │
│                                                              │
│ Send alerts to:                                              │
│ [✓] Owners  [✓] Admins                     ✓ Saved          │
│                                                              │
│ Alert cooldown                                               │
│ Wait [4] hours before sending another alert   ✓ Saved        │
└─────────────────────────────────────────────────────────────┘
```

**Interaction pattern**: Auto-save with 500ms debounce on numeric inputs.
- **On success**: Show "✓ Saved" micro-animation (fade in, hold 2s, fade out).
- **On validation error** (client-side): Show inline error below field ("Must be between 1 and 100"). Do not send request. Revert to last-saved value after 3 seconds if user doesn't correct.
- **On network/server error**: Show inline error ("Couldn't save. [Retry]"). Revert the displayed value to the last successfully saved state. The user can re-enter and try again.
- **On 403** (permission changed mid-session): Show toast "You no longer have permission to change these settings." Disable the section.

**Visibility**: This section is only visible to owners/admins (consistent with role permissions).

#### 7. Add API endpoints for security config with validation
**File**: `apps/api/src/modules/auth/auth.controller.ts`
**Changes**: GET and PATCH endpoints for security alert config

```typescript
@Get('security-config')
@UseGuards(OrgGuard, RolesGuard)
@Roles('owner', 'admin')
async getSecurityConfig(@Req() req: AuthenticatedRequest) {
  return this.authService.getSecurityAlertConfig(req.user.orgId);
}

@Patch('security-config')
@UseGuards(OrgGuard, RolesGuard)
@Roles('owner', 'admin')
@Audit({ action: 'security.config_updated', resourceType: 'auth' })
async updateSecurityConfig(
  @Req() req: AuthenticatedRequest,
  @Body() body: UpdateSecurityConfigDto,
) {
  // Validate: threshold 1-100, cooldownHours 1-24, notifyRoles subset of ['owner', 'admin']
  return this.authService.updateSecurityAlertConfig(req.user.orgId, body);
}
```

**Validation DTO**:
```typescript
class UpdateSecurityConfigDto {
  @IsOptional() @IsBoolean() enabled?: boolean;
  @IsOptional() @IsInt() @Min(1) @Max(100) tokenRejectionThreshold?: number;
  @IsOptional() @IsArray() @IsIn(['owner', 'admin'], { each: true }) notifyRoles?: ('owner' | 'admin')[];
  @IsOptional() @IsInt() @Min(1) @Max(24) alertCooldownHours?: number;
}
```

#### 8. Add API client methods
**File**: `apps/web/src/lib/api-client.ts`
**Changes**: Add `getSecurityConfig()` and `updateSecurityConfig()` methods

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- **SecurityAlertService.onTokenRejected**: Increments counter, sends alert at threshold
- **SecurityAlertService.onTokenRejected**: Does not alert below threshold
- **SecurityAlertService.onTokenRejected**: Uses `>=` threshold (handles race condition skips)
- **SecurityAlertService.onTokenRejected**: Respects cooldown period (no duplicate alerts)
- **SecurityAlertService.onTokenRejected**: Sends again after cooldown expires
- **SecurityAlertService.onTokenRejected**: Respects `enabled: false` config
- **SecurityAlertService.onTokenRejected**: Skips 'system' orgId
- **SecurityAlertService.onTokenRejected**: Falls back to in-memory when Redis unavailable
- **UpdateSecurityConfigDto**: Rejects threshold < 1 or > 100
- **UpdateSecurityConfigDto**: Rejects cooldown < 1 or > 24

#### Integration Tests:
- **GET /api/auth/security-config**: Returns default config for new orgs
- **PATCH /api/auth/security-config**: Updates config, returns updated values
- **PATCH /api/auth/security-config**: Rejects invalid threshold (0, 101)
- **PATCH /api/auth/security-config**: Requires owner/admin role (403 for members)
- **Email send**: Security alert email is sent when threshold exceeded (mock Resend)
- **Deep link**: "View in Audit Log" URL includes correct time-window filters

### Success Criteria:

#### Automated Verification:
- [ ] Migration generates and applies cleanly
- [ ] Alert fires at threshold with >= check (unit test)
- [ ] Alert respects cooldown period (unit test)
- [ ] Redis counter increments correctly with 1h TTL (unit test)
- [ ] Fallback in-memory counter works when Redis unavailable (unit test)
- [ ] Config validation rejects out-of-range values (unit test)
- [ ] Config endpoints return/update correctly (integration test)
- [ ] Email template renders without errors
- [ ] Deep link URL is correctly formatted
- [ ] TypeScript compilation passes
- [ ] ESLint passes

#### Manual Verification:
- [ ] Security Alerts section visible in Security tab (owner/admin only)
- [ ] Contextual help text explains what threshold means
- [ ] Threshold input validates (1-100 range) with inline error
- [ ] Auto-save works with "✓ Saved" indicator
- [ ] Email arrives with correct content when threshold exceeded
- [ ] "View in Audit Log" link in email opens pre-filtered view
- [ ] "Review Active Sessions" link navigates to Security tab
- [ ] No duplicate alerts within cooldown period
- [ ] Labels clearly say "Send alerts to:" (not ambiguous)

---

## Phase 5: Session Visibility & Management

### Overview
Track active sessions (device, IP, last active) in a new table. Build "Active Sessions" UI with per-session revocation. Add "Last login" display in profile. Session revocation is **visibility + `tokenInvalidatedAt`-based**: revoking a session marks it revoked in the UI AND updates `tokenInvalidatedAt` to force re-auth. Individual session revocation has inherent delay equal to cache TTL (30s).

### Architecture Decision: Session Revocation Model

Per-session revocation without a `sid` claim in the JWT requires one of:
- **(A)** Check sessions table on every request (expensive, defeats caching)
- **(B)** Use `tokenInvalidatedAt` which invalidates ALL sessions (nuclear option)
- **(C)** Hybrid: per-session revocation marks the session as revoked in DB (instant UI update), AND if the session was created after the user's last `tokenInvalidatedAt`, the token continues to work until 24h expiry. The "Sign out all sessions" button uses option B.

**We choose (C)** with this enhancement: add a `sessionId` claim to the JWT. The guard checks if the session is revoked in the sessions table (with same LRU cache pattern, 30s TTL). This enables true per-session revocation with 30s delay.

### Implementation:

#### 1. Create sessions schema
**File**: `packages/db/src/schema/sessions.ts` (new file)
**Changes**: New table for active sessions

```typescript
import { pgTable, uuid, varchar, timestamp, index, sql } from 'drizzle-orm/pg-core';
import { users } from './users';

export const sessions = pgTable(
  'sessions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id').references(() => users.id, { onDelete: 'cascade' }).notNull(),
    orgId: uuid('org_id').notNull(),
    deviceName: varchar('device_name', { length: 255 }),
    browser: varchar('browser', { length: 100 }),
    os: varchar('os', { length: 100 }),
    ip: varchar('ip', { length: 45 }),
    lastActiveAt: timestamp('last_active_at', { withTimezone: true }).defaultNow().notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
  },
  (table) => [
    index('idx_sessions_user_id').on(table.userId),
    index('idx_sessions_user_active').on(table.userId).where(sql`revoked_at IS NULL`),
    index('idx_sessions_cleanup').on(table.revokedAt).where(sql`revoked_at IS NOT NULL`),
  ],
);
```

**Note**: No `location` column — geo-IP is unreliable and privacy-sensitive. We show IP directly; users who need location can look it up themselves.

#### 2. Export from schema index
**File**: `packages/db/src/schema/index.ts`
**Changes**: Add `export * from './sessions';`

#### 3. Generate migration
**Command**: `pnpm --filter @tinyops/db db:generate`

#### 4. Add `sid` (session ID) claim to JWT signing
**File**: `apps/web/src/lib/auth.ts`
**Changes**: Include session ID in token payload

```typescript
// In session callback, after session is registered:
session.accessToken = jwt.default.sign(
  { userId: token.userId, orgId: token.orgId, orgRole: token.orgRole, sid: token.sessionId },
  env.NEXTAUTH_SECRET,
  { algorithm: 'HS256', expiresIn: '24h' },
);
```

#### 5. Update JwtPayload interface
**File**: `apps/api/src/modules/auth/guards/jwt.guard.ts`
**Changes**: Add `sid` to payload type

```typescript
export interface JwtPayload {
  userId: string;
  orgId: string;
  orgRole: string;
  sid?: string; // session ID — optional for backward compatibility with existing tokens
}
```

#### 6. Add session revocation check to JwtGuard
**File**: `apps/api/src/modules/auth/guards/jwt.guard.ts`
**Changes**: After tokenInvalidatedAt check, check if session is revoked (if `sid` present)

```typescript
// After tokenInvalidatedAt check:
if (decoded.sid) {
  const isRevoked = await this.isSessionRevoked(decoded.sid);
  if (isRevoked) {
    this.auditWriter.write({
      orgId: decoded.orgId,
      actorId: decoded.userId,
      action: 'security.session_revoked',
      resourceType: 'auth',
      resourceId: decoded.sid,
      resourceName: null,
      metadata: { reason: 'session_revoked_by_user' },
    });
    throw new AppException({ code: 'SESSION_EXPIRED', message: 'This session has been revoked. Please sign in again.', status: HttpStatus.UNAUTHORIZED, recoverable: false });
  }
}

// Session revocation cache (same LRU pattern):
private sessionRevokedCache = new LRUCache<string, boolean>({
  max: 1000,
  ttl: 30_000,
});

private async isSessionRevoked(sessionId: string): Promise<boolean> {
  const cached = this.sessionRevokedCache.get(sessionId);
  if (cached !== undefined) return cached;

  try {
    const db = getDb();
    const [session] = await db.select({ revokedAt: sessions.revokedAt })
      .from(sessions).where(eq(sessions.id, sessionId)).limit(1);
    // Clear logic: session must exist AND have a non-null revokedAt to be considered revoked.
    // Missing session (forged sid) = not revoked (fail-open for unknown sessions).
    const revoked = session !== undefined && session.revokedAt !== null;
    this.sessionRevokedCache.set(sessionId, revoked);
    return revoked;
  } catch (error) {
    console.warn('[JwtGuard] Failed to check session revocation, failing open:', error);
    return false;
  }
}
```

#### 7. Add session creation during login (server-side, not client-callable)
**File**: `apps/web/src/lib/auth.ts`
**Changes**: Create session record server-side during NextAuth JWT callback. Parse user-agent on the server (not trusting client input).

```typescript
// In the JWT callback, when a new token is being issued (signIn trigger):
if (trigger === 'signIn') {
  const sessionRecord = await createSessionRecord({
    userId: token.userId,
    orgId: token.orgId,
    userAgent: request?.headers?.['user-agent'] ?? '',
    ip: request?.headers?.['x-forwarded-for']?.split(',')[0]?.trim() ?? 'unknown',
  });
  token.sessionId = sessionRecord.id;
}
```

**Note**: This addresses the validation finding (#10) about session registration as a separate endpoint. By creating sessions server-side during login, we avoid the race condition and ensure all tokens have associated session records.

If server-side creation from NextAuth is complex (due to running on the Next.js server, not the NestJS API), use an internal API call:

```typescript
// Internal API call from NextAuth callback:
const res = await fetch(`${process.env.INTERNAL_API_URL}/api/internal/sessions`, {
  method: 'POST',
  headers: {
    'Content-Type': 'application/json',
    'X-Internal-Secret': process.env.INTERNAL_API_SECRET!,
  },
  body: JSON.stringify({ userId, orgId, userAgent, ip }),
});
const { sessionId } = await res.json();
token.sessionId = sessionId;
```

**Internal API infrastructure**:
- **Secret generation**: `INTERNAL_API_SECRET` is a 64-char random hex string, generated once and stored in Railway env vars for both the Next.js app and NestJS API.
- **Validation guard** on NestJS side: Create `InternalApiGuard` that checks `X-Internal-Secret` header against `process.env.INTERNAL_API_SECRET`. Apply to the `POST /api/internal/sessions` endpoint.
- **Error handling**: If the internal call fails (timeout, network error), degrade gracefully — the token is issued WITHOUT a `sid` claim. The user's session won't appear in the Active Sessions list, but auth continues to work. Log a warning for ops visibility.
- **Network isolation**: On Railway, both services are in the same project and communicate via private networking (`INTERNAL_API_URL` uses the internal hostname, not public URL). The secret provides defense-in-depth.

```typescript
// NestJS InternalApiGuard:
@Injectable()
export class InternalApiGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest();
    const secret = request.headers['x-internal-secret'];
    if (!secret || secret !== process.env.INTERNAL_API_SECRET) {
      throw new AppException({ code: 'FORBIDDEN', message: 'Invalid internal secret', status: HttpStatus.FORBIDDEN, recoverable: false });
    }
    return true;
  }
}

// Internal endpoint (not exposed to public routes):
@Post('internal/sessions')
@UseGuards(InternalApiGuard)
async createSessionInternal(@Body() body: { userId: string; orgId: string; userAgent: string; ip: string }) {
  return this.sessionService.create(body);
}
```

#### 8. Add session service
**File**: `apps/api/src/modules/auth/session.service.ts` (new file)
**Changes**: CRUD operations for sessions with user-agent parsing

```typescript
import { UAParser } from 'ua-parser-js';

@Injectable()
export class SessionService {
  async create(data: { userId: string; orgId: string; userAgent: string; ip: string }): Promise<{ id: string }> {
    const parsed = new UAParser(data.userAgent);
    const browser = parsed.getBrowser().name ?? 'Unknown';
    const os = parsed.getOS().name ?? 'Unknown';
    const deviceName = `${browser} on ${os}`;

    const db = getDb();
    const [session] = await db.insert(sessions).values({
      userId: data.userId,
      orgId: data.orgId,
      browser,
      os,
      deviceName,
      ip: data.ip,
    }).returning({ id: sessions.id });

    return { id: session.id };
  }

  async listActive(userId: string): Promise<SessionRow[]> {
    const db = getDb();
    return db.select().from(sessions)
      .where(and(eq(sessions.userId, userId), isNull(sessions.revokedAt)))
      .orderBy(desc(sessions.lastActiveAt));
  }

  async revoke(sessionId: string, userId: string): Promise<void> {
    const db = getDb();
    // Ensure session belongs to requesting user (prevents IDOR)
    const result = await db.update(sessions)
      .set({ revokedAt: new Date() })
      .where(and(eq(sessions.id, sessionId), eq(sessions.userId, userId)));

    if (result.rowCount === 0) {
      throw new AppException({ code: 'NOT_FOUND', message: 'Session not found', status: HttpStatus.NOT_FOUND, recoverable: false });
    }
  }

  async revokeAll(userId: string, exceptSessionId?: string): Promise<number> {
    const db = getDb();
    const conditions = [eq(sessions.userId, userId), isNull(sessions.revokedAt)];
    if (exceptSessionId) conditions.push(ne(sessions.id, exceptSessionId));

    const result = await db.update(sessions)
      .set({ revokedAt: new Date() })
      .where(and(...conditions));

    return result.rowCount ?? 0;
  }

  async updateLastActive(sessionId: string): Promise<void> {
    const db = getDb();
    await db.update(sessions)
      .set({ lastActiveAt: new Date() })
      .where(eq(sessions.id, sessionId));
  }

  async getLastLogin(userId: string): Promise<{ createdAt: Date; deviceName: string | null } | null> {
    const db = getDb();
    const [latest] = await db.select({ createdAt: sessions.createdAt, deviceName: sessions.deviceName })
      .from(sessions).where(eq(sessions.userId, userId))
      .orderBy(desc(sessions.createdAt)).limit(1);
    return latest ?? null;
  }

  // Cleanup job: delete revoked sessions older than 90 days
  async cleanupOldSessions(): Promise<number> {
    const db = getDb();
    const cutoff = new Date(Date.now() - 90 * 24 * 3600_000);
    const result = await db.delete(sessions)
      .where(and(isNotNull(sessions.revokedAt), lt(sessions.revokedAt, cutoff)));
    return result.rowCount ?? 0;
  }
}
```

#### 9. Add session list and revocation endpoints with rate limiting
**File**: `apps/api/src/modules/auth/auth.controller.ts`
**Changes**: New endpoints with rate limiting on destructive actions

```typescript
@Get('sessions')
async listSessions(@Req() req: AuthenticatedRequest) {
  const sessions = await this.sessionService.listActive(req.user.userId);
  // Mark current session
  return sessions.map(s => ({
    ...s,
    isCurrent: s.id === req.user.sid,
  }));
}

@Delete('sessions/:sessionId')
@UseGuards(RateLimitGuard) // Custom guard: 10 calls per 60s (same pattern as invalidate-sessions)
@Audit({ action: 'security.session_revoked', resourceType: 'auth' })
async revokeSession(
  @Req() req: AuthenticatedRequest,
  @Param('sessionId') sessionId: string,
) {
  // Prevent revoking current session via this endpoint
  if (sessionId === req.user.sid) {
    throw new AppException({ code: 'INVALID_REQUEST', message: 'Cannot revoke current session. Use sign-out instead.', status: HttpStatus.BAD_REQUEST, recoverable: false });
  }
  // SessionService validates ownership (prevents IDOR)
  await this.sessionService.revoke(sessionId, req.user.userId);
  return { success: true };
}
```

#### 10. Add "last login" to profile response
**File**: `apps/api/src/modules/auth/auth.controller.ts`
**Changes**: Include `lastLoginAt` and device info in profile response

```typescript
// In getProfile handler:
const lastLogin = await this.sessionService.getLastLogin(req.user.userId);
return {
  ...profile,
  lastLoginAt: lastLogin?.createdAt?.toISOString() ?? null,
  lastLoginDevice: lastLogin?.deviceName ?? null,
};
```

#### 11. Update frontend API client
**File**: `apps/web/src/lib/api-client.ts`
**Changes**: Add session management methods

```typescript
async listSessions(): Promise<SessionWithCurrent[]> {
  return request('/api/auth/sessions');
},
async revokeSession(sessionId: string): Promise<void> {
  return request(`/api/auth/sessions/${sessionId}`, { method: 'DELETE' });
},
```

#### 12. Build "Active Sessions" UI in Security Tab
**File**: `apps/web/src/components/settings/security-tab.tsx`
**Changes**: Add Active Sessions section with all states (loading, empty, error, populated)

**States to handle** (addresses UX review finding #1):
- **Loading**: 2-3 skeleton rows matching session row height
- **Error**: "Couldn't load sessions. [Try again]" inline error with retry button
- **Empty** (only current session): Single session shown + "No other active sessions" informational text
- **Populated**: Full session list with stagger animation
- **Many sessions** (>5): Show first 5, then "Show N more" expand button

**Session row design** (addresses UX review finding #3):
```
┌──────────────────────────────────────────────────────────────┐
│ Active Sessions                                               │
│                                                               │
│ ● Chrome · macOS                              This device     │
│   192.168.1.1 · Just now                                      │
│                                                               │
│ ● Firefox · Windows                           2 hours ago     │
│   203.0.113.42 · Last active: 2 hours ago    [Revoke]         │
│   Don't recognize this? [Revoke and change password]          │
│                                                               │
│ ● curl · Linux                                14 min ago      │
│   10.0.0.5 · Last active: 14 minutes ago     [Revoke]         │
│                                                               │
│ [Sign out all other sessions]                                 │
└──────────────────────────────────────────────────────────────┘
```

**Design details**:
- Dot indicators (not left-border accents)
- "This device" badge (non-revocable) for current session — uses `isCurrent` flag from API
- Relative timestamps with `formatDistanceToNow` + absolute on hover tooltip
- "Revoke" button with `aria-label="Revoke session: Firefox on Windows"` (accessibility)
- "Don't recognize this?" link next to unfamiliar sessions → navigates to revoke + password change flow (addresses consumer review finding #4)
- Framer Motion stagger animation on initial mount only (not on tab re-selection) (addresses UX review finding #14)
- Confirmation modal on revoke: "Revoke the Firefox session on Windows? They will need to sign in again."
- After revoke: animate out the row with `AnimatePresence` exit animation
- Toast: "Session revoked" (specific, not generic "Success")
- "Sign out all other sessions" button at bottom (addresses consumer review finding #15 — keep bulk action with the list it operates on)

**Mobile responsive** (addresses consumer/UX review findings #10, #13):
- Stacked card layout on viewports <640px
- Device + info on first line, timestamp below, revoke button full-width
- "This device" badge remains visible without truncation
- Minimum 44x44px tap targets for all interactive elements

#### 13. Add "Last login" to Profile Tab with action link
**File**: `apps/web/src/components/settings/profile-tab.tsx`
**Changes**: Display last login timestamp below email with navigation link

```
Last sign-in: May 5, 2026 at 2:14 PM (2 hours ago) from Chrome · macOS
Not you? [Review active sessions →]
```

- Relative time in parentheses for quick scanning (addresses consumer review finding #17)
- "Not you?" link navigates to Settings → Security → Active Sessions (addresses consumer review finding #11)
- This turns passive information into an actionable security path

#### 14. Add session cleanup cron job
**File**: `apps/api/src/modules/auth/session-cleanup.cron.ts`
**Changes**: Scheduled job to clean up old revoked sessions (addresses senior review finding #17)

```typescript
@Cron(CronExpression.EVERY_DAY_AT_3AM)
async cleanupSessions() {
  const deleted = await this.sessionService.cleanupOldSessions();
  if (deleted > 0) {
    this.logger.log(`Cleaned up ${deleted} revoked sessions older than 90 days`);
  }
}
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- **SessionService.create**: Creates session with parsed user-agent fields
- **SessionService.listActive**: Returns only non-revoked sessions, ordered by lastActiveAt desc
- **SessionService.revoke**: Sets `revokedAt`, rejects if session belongs to different user (IDOR prevention)
- **SessionService.revoke**: Returns 404 for non-existent session
- **SessionService.revokeAll**: Revokes all except specified session, returns count
- **SessionService.getLastLogin**: Returns most recent session createdAt + deviceName
- **SessionService.cleanupOldSessions**: Deletes revoked sessions > 90 days old
- **JwtGuard.isSessionRevoked**: Returns true for revoked session
- **JwtGuard.isSessionRevoked**: Returns false for active session
- **JwtGuard.isSessionRevoked**: Fails open on DB error
- **JwtGuard.isSessionRevoked**: Uses LRU cache within TTL
- **DELETE /api/auth/sessions/:id**: Rejects revocation of current session (400)

#### Integration Tests:
- **POST internal session creation**: Creates session record, returns sessionId
- **GET /api/auth/sessions**: Returns active sessions with `isCurrent` flag for current session
- **DELETE /api/auth/sessions/:id**: Revokes session, subsequent requests with that session's token fail within 30s
- **DELETE /api/auth/sessions/:id**: Returns 404 for other user's session (IDOR test)
- **GET /api/auth/profile**: Includes `lastLoginAt` and `lastLoginDevice` fields
- **Session cleanup**: Cron deletes sessions revoked > 90 days ago

### Success Criteria:

#### Automated Verification:
- [ ] Migration generates and applies cleanly
- [ ] Session CRUD operations work correctly (unit tests)
- [ ] IDOR prevention works — cannot revoke other users' sessions (integration test)
- [ ] Cannot revoke current session via DELETE endpoint (unit test)
- [ ] `sid` claim is included in JWT after login (integration test)
- [ ] Revoked session causes 401 within cache TTL (integration test)
- [ ] Session cleanup cron works correctly (unit test)
- [ ] API endpoints return correct data with `isCurrent` flag (integration tests)
- [ ] Rate limiting on DELETE endpoint (integration test)
- [ ] TypeScript compilation passes
- [ ] ESLint passes

#### Manual Verification:
- [ ] Active Sessions section appears in Security tab
- [ ] Loading state shows skeleton rows (no layout shift)
- [ ] Error state shows retry button
- [ ] Current session is labeled "This device" and cannot be revoked
- [ ] Other sessions show device, browser, OS, IP, last active time
- [ ] "Don't recognize this?" link appears on non-current sessions
- [ ] Revoking a session animates it out + shows specific toast
- [ ] "Sign out all other sessions" shows count in confirmation modal
- [ ] "Last sign-in" appears in Profile tab with relative time and action link
- [ ] "Not you?" link navigates to Security tab
- [ ] Mobile: cards stack vertically, tap targets are 44x44px
- [ ] Stagger animation plays on first mount only (not tab re-selection)

---

## Phase 6: Security Changelog

### Overview
Add a public-facing `/changelog` page showing security advisories and product updates. Add entry for this fix. Include discovery mechanism for existing users.

### Implementation:

#### 1. Create changelog page
**File**: `apps/web/src/app/(marketing)/changelog/page.tsx` (new file)
**Changes**: Static changelog page with category filtering

```tsx
// Page structure:
// - Title: "Changelog"
// - Subtitle: "Security updates, new features, and improvements."
// - Category filter pills at top: All | Security | Features | Fixes (lightweight, not sidebar)
// - Entries listed newest-first
// - Each entry: date, title, category badge, description
// - URL structure: /changelog (list view — individual entry links not needed for MVP)
```

#### 2. Create changelog data file
**File**: `apps/web/src/data/changelog.ts` (new file)
**Changes**: Typed array of changelog entries

```typescript
export interface ChangelogEntry {
  id: string; // kebab-case slug for linking
  date: string; // ISO date
  title: string;
  category: 'security' | 'feature' | 'fix' | 'improvement';
  description: string;
}

export const changelog: ChangelogEntry[] = [
  {
    id: 'jwt-auth-hardening-2026-05',
    date: '2026-05-05',
    title: 'Strengthened sign-in security',
    category: 'security',
    description: 'Strengthened sign-in security to protect against a class of authentication bypass techniques. No accounts were affected. Added session management so admins can monitor and control active sign-ins.',
  },
];
```

**Note**: Changelog copy leads with user benefit, not technical jargon (addresses consumer review finding #13). "Strengthened sign-in security" instead of "Hardened JWT validation."

#### 3. Create changelog entry component
**File**: `apps/web/src/components/changelog/changelog-entry.tsx` (new file)
**Changes**: Renders a single entry with date, badge, title, description

Design:
- Date in muted text, left-aligned
- Category badge with text label (accessible without color):
  - `security`: subtle red-tinted background + "Security" text
  - `feature`: accent background + "Feature" text
  - `fix`: green-tinted background + "Fix" text
  - `improvement`: blue-tinted background + "Improvement" text
- Title in semibold
- Description in regular weight, muted color
- Subtle separator between entries (border-b with --edge color)
- No left-border accents
- Badge text provides semantic meaning independent of color (accessibility)

#### 4. Add changelog to public navigation
**File**: `apps/web/src/app/(marketing)/layout.tsx` or relevant nav/footer component
**Changes**: Add "Changelog" link in footer navigation

#### 5. Add changelog link to security settings
**File**: `apps/web/src/components/settings/security-tab.tsx`
**Changes**: Small text link at bottom of the section: "View security changelog →"

#### 6. Add "What's new" discovery mechanism for dashboard users
**File**: `apps/web/src/components/dashboard/header.tsx` or sidebar
**Changes**: Add a subtle "What's new" link in the user menu or help section. Show a notification dot when there are entries newer than the user's last visit to the changelog page.

```typescript
// Track last-viewed changelog date in localStorage
// Show dot indicator if newest changelog entry > lastViewed
// Clicking navigates to /changelog and clears the dot
```

**Not a scary banner** — just a small dot on a "What's new" menu item. Calm discovery mechanism (addresses consumer review finding #6).

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- **ChangelogEntry component**: Renders date, title, category badge with text label, description
- **Changelog page**: Renders entries in reverse chronological order
- **Changelog page**: Category filter pills filter entries correctly
- **Category badges**: Correct styling per category, text always visible

### Success Criteria:

#### Automated Verification:
- [ ] Page renders without errors (component test)
- [ ] Category filter works correctly (component test)
- [ ] TypeScript compilation passes
- [ ] ESLint passes

#### Manual Verification:
- [ ] `/changelog` page is accessible (no auth required)
- [ ] Entry for sign-in hardening is visible with "Security" badge
- [ ] Description is jargon-free and leads with user benefit
- [ ] Category filter pills work
- [ ] Page design is clean, calm, professional
- [ ] Link from Security tab navigates correctly
- [ ] "What's new" dot appears in dashboard for users who haven't seen the entry
- [ ] Dot clears after visiting changelog
- [ ] Responsive on mobile
- [ ] Badge text is readable without relying on color alone

---

## Testing Strategy

Tests are integrated into each phase above (TDD approach). Summary:

| Phase | Unit Tests | Integration Tests |
|-------|-----------|-------------------|
| 1. JWT Fix | 10 tests (guard behavior, header/payload parsing, IP extraction) | 3 tests (full auth flow) |
| 2. Token Invalidation | 7 tests (guard + service + fail-open) | 4 tests (endpoint + audit + rate limit + login page) |
| 3. Audit Events | 6 tests (UI rendering, accessibility, keyboard nav) | 2 tests (API filtering) |
| 4. Notifications | 10 tests (alert service + validation) | 6 tests (config + email + deep link) |
| 5. Sessions | 12 tests (service CRUD + guard + IDOR + cleanup) | 6 tests (API endpoints + revocation + profile) |
| 6. Changelog | 4 tests (UI rendering + filtering) | 0 |

**Total: 49 unit tests, 21 integration tests**

Use the `manage-tests` skill (planning mode) when implementing test files for each phase.

## Performance Considerations

- **Phase 1 (Audit logging)**: Fire-and-forget pattern (existing). No per-request latency impact.
- **Phase 2 (Token invalidation check)**: One DB query per request on cache miss. LRU cache (500 entries, 30s TTL). Cache miss cost: ~2ms (indexed UUID primary key lookup). Fail-open on DB error prevents cascading failures.
- **Phase 4 (Alert counting)**: Redis INCR (sub-ms) or in-memory Map fallback. No per-request cost unless a rejection occurs.
- **Phase 5 (Session revocation check)**: One additional DB query per request on cache miss (only if `sid` claim present). LRU cache (1000 entries, 30s TTL). Backward-compatible: tokens without `sid` skip this check.
- **Phase 5 (Session registration)**: One INSERT during login (not per request). Session list query is per-user, indexed.
- **No N+1 queries**: All lookups are single-row by indexed primary key.
- **Session cleanup**: Daily cron, not per-request. Deletes in batch with indexed query on `revokedAt`.

## Migration Notes

- **Phase 1**: No migration needed (code-only change).
- **Phase 2 migration**: Adds nullable `token_invalidated_at` column to `users`. No backfill needed (null = no restriction). No index needed (queried by PK).
- **Phase 4 migration**: Adds nullable `security_alert_config` jsonb column to `organizations`. Default value set in schema.
- **Phase 5 migration**: Creates new `sessions` table with 3 indexes (user_id, user_active partial, cleanup partial).
- **Drizzle workflow**: Generate SQL (`pnpm --filter @tinyops/db db:generate`), then apply (`DATABASE_URL=... pnpm --filter @tinyops/db db:migrate`).
- **Rollback**: All migrations are additive (new columns, new tables). Safe to leave in place if feature is reverted.
- **Backward compatibility**: Existing tokens without `sid` claim continue to work (guard skips session check when `sid` is undefined).

## Dependencies

- **lru-cache** (v10.x+): Add to `apps/api` for proper LRU eviction (replaces raw Map). Import as `import { LRUCache } from 'lru-cache'` (named export in v10+).
- **ua-parser-js**: Add to `apps/api` for user-agent parsing in session creation
- **No `@nestjs/throttler`**: Rate limiting uses existing custom guard pattern (`SlugCheckThrottleGuard`), not the `@nestjs/throttler` package (not installed in this project)

## References

- Original issue: GitHub #289
- Vulnerability class: CVE-2015-9235 (JWT algorithm confusion)
- JWT Guard: `apps/api/src/modules/auth/guards/jwt.guard.ts:49`
- Token signing: `apps/web/src/lib/auth.ts:224`
- Audit system: `apps/api/src/common/services/audit-writer.service.ts`
- Audit types: `packages/shared/src/types/audit.ts`
- Email templates: `packages/email/src/index.ts`
- User schema: `packages/db/src/schema/users.ts`
- Org schema: `packages/db/src/schema/organizations.ts`
- Security tab: `apps/web/src/components/settings/security-tab.tsx`
- Audit log UI: `apps/web/src/app/(dashboard)/audit-log/page.tsx`
- DeletionStatusGuard (cache pattern reference): `apps/api/src/modules/auth/guards/deletion-status.guard.ts`
- Rate limiter (Redis pattern reference): `apps/api/src/modules/auth/auth.controller.ts`
