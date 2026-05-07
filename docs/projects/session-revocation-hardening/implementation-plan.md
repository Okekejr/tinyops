## AI Context Summary

- **Purpose**: Harden JWT guard to fail-closed on DB/Redis errors for revoked sessions, add session management UI, and implement revocation confidence guarantees
- **Use When**: Implementing issue #345 — JWT guard fails open on DB error
- **Key Components**: JwtGuard, SessionService, AuthController, Redis revocation store, session management UI, email notifications, admin health indicator
- **Critical Dependencies**: Redis (already integrated), email queue system (BullMQ), existing LRU caches in JwtGuard, settings page tab structure
- **Common Patterns**: RedisStateStore with in-memory fallback, email template pattern (security-alert.tsx), settings tab structure, apiClient request wrapper
- **Related Files**: `apps/api/src/modules/auth/guards/jwt.guard.ts`, `apps/api/src/modules/auth/session.service.ts`, `apps/api/src/modules/auth/auth.controller.ts`, `apps/api/src/common/redis-state-store.ts`, `apps/web/src/components/settings/security-tab.tsx`

# Session Revocation Hardening — Implementation Plan

## Skills To Be Used

- **manage-tests**: Use when implementing test files for Phases 1, 2, and 3

## Overview

The JWT guard currently fails open when the database is unreachable, meaning explicitly revoked sessions remain valid during DB outages. This plan implements:

1. A Redis-first revocation check with fail-closed fallback
2. Cache-busting on explicit user revocation actions
3. A session management UI for end users
4. Admin session oversight for team members
5. Revocation confirmation guarantees (never show success unless guaranteed)
6. Guided security recovery flow after mass revocation
7. Email notification on mass revocation
8. Auth system health indicator for admins

## Current State Analysis

### Key Discoveries:

- **Fail-open behavior**: `jwt.guard.ts:158-161` and `jwt.guard.ts:174-178` both return permissive values on DB error
- **LRU caches with 30s TTL**: `invalidationCache` (line 34-37) and `sessionRevokedCache` (line 39-42) mean revoked sessions could work for up to 30 seconds even without DB errors
- **Redis already integrated**: `redis.module.ts` provides IORedis globally via `@Inject('REDIS')`, nullable when `REDIS_URL` not set
- **RedisStateStore pattern exists**: `redis-state-store.ts` implements Redis-primary + in-memory fallback with TTL, throttled logging, and bounded fallback size — reuse this pattern
- **Session API exists, no frontend**: `auth.controller.ts:183-205` exposes `GET /sessions`, `DELETE /sessions/:id`, `POST /invalidate-sessions` but no UI renders them
- **Email system is mature**: BullMQ queue with bounce detection, rate limiting, 40+ templates using React Email
- **Settings page has 7 tabs**: SecurityTab currently only shows policy webhook config — session management should live here
- **`apiClient.listSessions()`** and `apiClient.revokeSession()` already exist in the frontend API client

## What We're NOT Doing

- 2FA/MFA implementation (separate feature)
- Changing token expiry duration (product decision outside this scope)
- Geo-IP location enrichment for sessions (would require a new dependency)
- Admin ability to impersonate users
- Changing the JWT signing algorithm (tracked in #289)

## Implementation Approach

**Strategy**: Redis-first revocation list acts as the fast path. DB is the source of truth for writes. When both Redis and DB are unreachable, fail closed (reject the token). The existing `RedisStateStore` pattern provides the exact infrastructure needed.

**Key principle**: Never confirm revocation unless it's guaranteed. If the system can't verify, deny access (fail closed).

---

## Phase 1: Backend — Redis Revocation Store + Fail-Closed Guard

### Overview
Replace the fail-open catch blocks in JwtGuard with a Redis-first revocation check that fails closed when both Redis and DB are unreachable. Add cache-busting on explicit revocation.

### Implementation:

#### 1. Revocation Store Service
**File**: `apps/api/src/modules/auth/revocation-store.service.ts` (new)
**Purpose**: Centralized revocation state management using Redis-primary + in-memory fallback

```typescript
// Uses RedisStateStore pattern for session revocation state
// IMPORTANT: This service owns the READ CACHE layer only. It does NOT write to DB.
// DB writes remain in SessionService (revoke) and AuthController (tokenInvalidatedAt).
// After DB writes succeed, callers notify this service to update the cache.
//
// Provides:
//   - writeRevocationToCache(sessionId): writes revoked=true to Redis + in-memory (called AFTER DB write succeeds)
//   - isRevoked(sessionId): checks Redis first, in-memory fallback, DB fallback, fails closed on total failure
//   - writeInvalidationToCache(userId, at): writes timestamp to Redis + in-memory (called AFTER DB write succeeds)
//   - getTokenInvalidatedAt(userId): checks Redis first, in-memory fallback, DB fallback, fails closed on total failure
//   - bustCache(sessionId | userId): immediately evicts from in-memory + Redis on explicit user action
```

Key design decisions:
- Redis TTL: 86400s (24h, matches JWT expiry — no point tracking revocation longer than token lifetime)
- On Redis write, also write to in-memory fallback (dual-write pattern from `RedisStateStore`)
- **Fail-closed threshold**: Do NOT fail-closed on a single failure. Use a consecutive failure counter:
  - 1-2 consecutive failures: return the last cached value from in-memory fallback (stale-but-safe)
  - 3+ consecutive failures (both Redis AND DB): fail closed — return `true` for isRevoked and `new Date()` for tokenInvalidatedAt
  - On any successful read: reset counter to 0
  - This prevents a single DNS hiccup from locking out all users while still protecting against sustained outages
- Emit audit event when failing closed so ops can detect systemic issues
- Threshold of 3 is configurable via `app-config.ts` as `auth.failClosedThreshold`

#### 2. Update JwtGuard — Replace Fail-Open with Revocation Store
**File**: `apps/api/src/modules/auth/guards/jwt.guard.ts`
**Changes**: Inject `RevocationStoreService`, replace inline DB queries and catch blocks

```typescript
// Line 147-162: Replace getTokenInvalidatedAt
// Before: catch returns null (fail-open)
// After: delegates to RevocationStoreService which fails closed

// Line 164-179: Replace isSessionRevoked
// Before: catch returns false (fail-open)
// After: delegates to RevocationStoreService which fails closed

// Remove: invalidationCache and sessionRevokedCache LRU instances (moved to RevocationStoreService)
```

#### 3. Update AuthController — Cache-Bust on Explicit Actions
**File**: `apps/api/src/modules/auth/auth.controller.ts`
**Changes**: After successful revocation, immediately bust the RevocationStore cache

```typescript
// invalidateSessions endpoint (line 142-153):
// After DB write succeeds, call revocationStore.writeInvalidationToCache(userId, new Date())
// This ensures the next request hitting this node sees the revocation immediately
// Update response shape from { success: true, message: string }
// to { success: true, message: string, revokedCount: number }
// Frontend uses revokedCount for the confirmation message

// revokeSession endpoint (line 193-205):
// After DB write succeeds, call revocationStore.writeRevocationToCache(sessionId)
```

#### 4. Update SessionService — Fix Unbounded Query + Return Revocation Count
**File**: `apps/api/src/modules/auth/session.service.ts`
**Changes**:
- Add `.limit(50)` to `listActive()` query (line 30) to comply with QR-002. 50 active sessions per user is more than generous; beyond that is almost certainly stale data.
- `revokeAll` already returns count. Ensure `invalidateSessions` in controller returns the count to frontend.

#### 4b. Update API Client Type for New Response Shape
**File**: `apps/web/src/lib/api-client.ts`
**Changes**: Update `invalidateSessions` return type from `{ success: boolean; message: string }` to `{ success: boolean; message: string; revokedCount: number }` to match the new backend response shape. TypeScript will enforce that Phase 3 components correctly consume this field.

#### 5. Update Auth Module — Register New Service
**File**: `apps/api/src/modules/auth/auth.module.ts`
**Changes**: Add `RevocationStoreService` to providers

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `RevocationStoreService`:
  - Returns `true` (revoked) when Redis has the entry
  - Falls back to DB when Redis misses
  - Returns `true` (fail-closed) when both Redis and DB throw
  - Writes to both Redis and in-memory on `markRevoked()`
  - `bustCache()` evicts the entry immediately
  - Respects TTL for cached entries

- `JwtGuard` (updated):
  - Rejects token when revocation store says session is revoked
  - Rejects token when revocation store fails closed (both down)
  - Accepts token when revocation store confirms session is valid
  - Properly delegates to RevocationStoreService instead of inline queries

#### Integration Tests:
- Full auth flow: revoke session → next request with that session gets 401
- Full auth flow: invalidate all → tokens issued before timestamp get 401
- Simulated DB failure: token gets rejected (fail-closed behavior)

### Success Criteria:

#### Automated Verification:
- [ ] Unit tests for RevocationStoreService passing
- [ ] Unit tests for updated JwtGuard passing
- [ ] Integration test: revoked session returns 401
- [ ] Integration test: simulated failure returns 401 (not 200)
- [ ] TypeScript compilation passes
- [ ] Linting passes

#### Manual Verification:
- [ ] Start server with Redis connected — normal auth works
- [ ] Revoke a session via API — immediate 401 on next request (no 30s delay)
- [ ] Stop Redis AND disconnect DB — requests get 401 (not silent pass-through)
- [ ] Restart Redis/DB — normal operation resumes

---

## Phase 2: Backend — Email Notification on Mass Revocation

### Overview
Send a transactional email when a user invalidates all sessions, providing out-of-band confirmation and security awareness.

### Implementation:

#### 1. Email Template
**File**: `packages/email/src/templates/sessions-revoked.tsx` (new)
**Purpose**: Notify user that all sessions were signed out

Content:
- Subject: "All sessions signed out on your TinyOps account"
- Body: timestamp, device used to trigger, number of sessions revoked
- CTA: "If this wasn't you, change your password immediately" → links to settings
- Category: `security` (allows notification preference filtering)

Follow the exact pattern from `security-alert.tsx`: Layout wrapper, StatusIndicator, AlertBox, CtaButton, preview props.

#### 2. Trigger Email from Controller
**File**: `apps/api/src/modules/auth/auth.controller.ts`
**Changes**: In `invalidateSessions`, after successful revocation, enqueue the notification email

```typescript
// After revokeAll succeeds:
// 1. Get user email from DB (already have userId)
// 2. Queue email via EmailQueueService with category 'security'
// Fire-and-forget with .catch(err => logger.error(...)) per QR-009
```

#### 3. Inject EmailQueueService
**File**: `apps/api/src/modules/auth/auth.module.ts`
**Changes**: Import NotificationsModule or directly inject EmailQueueService

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- Email template renders without errors with all prop combinations
- Controller enqueues email after successful invalidation
- Controller does NOT enqueue email if revocation fails
- Email includes correct session count and timestamp

#### Integration Tests:
- `POST /api/auth/invalidate-sessions` → email job appears in BullMQ queue

### Success Criteria:

#### Automated Verification:
- [ ] Email template renders correctly (test with preview props)
- [ ] Unit test: email enqueued on successful invalidation
- [ ] TypeScript compilation passes

#### Manual Verification:
- [ ] Trigger "sign out all" → check email received with correct details
- [ ] Email links work (settings page, password change)
- [ ] Email respects notification preferences (if user opted out of security emails, still sends — security is non-optional)

---

## Phase 3: Frontend — Session Management UI

### Overview
Build the active sessions list with revocation controls inside the existing Security settings tab. Users can view all sessions, revoke individual ones, and sign out all other sessions with guaranteed confirmation.

### Implementation:

#### 1. Sessions List Component
**File**: `apps/web/src/components/settings/sessions-list.tsx` (new)
**Purpose**: Display active sessions with device info and revocation controls

UI structure:
- Header: "Active Sessions" with session count badge
- Help text below header: "A session represents a device or browser where you're currently signed in. Revoking a session will require that device to sign in again."
- Current session: highlighted with green dot, "This device" label, non-revokable
- Other sessions: each row shows device name, browser/OS, partial IP (last octet masked: `192.168.1.•••`), relative login time ("Signed in 2 days ago"), last active time ("Active 3h ago"), [Revoke] button. These details differentiate identical-looking sessions (e.g., multiple "Chrome on macOS").
- Empty state: "Only your current session is active"
- Loading state: skeleton rows (follow existing Skeleton pattern)
- **Mobile responsive layout**: On screens < 640px (sm breakpoint), session rows stack vertically: device name + green/gray dot on first line, browser/OS + IP on second line, last active + Revoke button on third line. Touch targets for Revoke button must be at least 44x44px.
- **Hover/focus states**: Session rows have `hover:bg-surface-secondary/50` with 150ms transition. Focus ring on keyboard navigation uses `focus-visible:ring-2 ring-accent/30 rounded-lg`. Gives premium dev-tool polish without being distracting.
- **Time grouping** (when 5+ sessions): Group sessions under subtle "Today", "This week", "Older" headings using `text-2xs text-content-tertiary uppercase tracking-wide`. Below 5 sessions, show flat list (grouping adds clutter when there's little data).
- Each revoke button: on click, the button text transitions (150ms crossfade) from "Revoke" to "Confirm?" in red text. Clicking "Confirm?" fires the API call. Clicking elsewhere or waiting 3s reverts to "Revoke". On API success, the entire row fades out (`opacity: 0, height: 0` over 200ms).
- **Focus management on removal**: After a row animates out, move keyboard focus to the next session row's revoke button. If the removed row was the last one, move focus to the section header. This prevents focus from being lost for keyboard/screen-reader users.
- **Accessibility**: Wrap the session list in an `aria-live="polite"` region so screen readers announce removals (e.g., "Session revoked. 2 other sessions remaining."). The Sign Out All confirmation similarly announces via `aria-live="assertive"` given its security importance.

Interactions:
- Revoke single: `apiClient.revokeSession(id)` → on success, remove row with fade-out animation AND decrement the session count in the header badge. The sessions list state is the source of truth for the "Sign Out All" component (passed as prop or shared via context) — ensures the "Sign Out All" card hides if count reaches 1.
- Error on revoke: show inline error toast "Unable to revoke session. Please try again."
- Never show success unless API returned 200

#### 2. Sign Out All Sessions Component
**File**: `apps/web/src/components/settings/sign-out-all-sessions.tsx` (new)
**Purpose**: Destructive action to invalidate all other sessions with confirmation

UI structure:
- Contained card with warning styling (amber border, not red — it's protective, not destructive)
- Title: "Sign Out All Other Sessions"
- Description: "This will immediately end all other sessions. Those devices will need to sign in again."
- **Conditional rendering**: Only shown when there are 2+ sessions (i.e., at least 1 other session besides current). When only the current session exists, hide entirely — the empty state in SessionsList already communicates "Only your current session is active."
- Button: "Sign Out All" with loading state
- On success: show confirmation with count ("3 sessions were signed out") + guided next steps

Error handling:
- If API returns error (system can't guarantee revocation): show "Unable to sign out sessions right now. Please try again in a moment." — NEVER show success on failure
- Loading state: button shows spinner, disabled during request

#### 3. Security Recovery Flow
**File**: `apps/web/src/components/settings/security-recovery-steps.tsx` (new)
**Purpose**: After mass revocation, guide user through security hardening

Shown only after successful "Sign Out All" with Framer Motion `initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.2 }}` (matches existing SecurityTab animation patterns):
- Inline note: "A confirmation email has been sent to your email address."
- Step 1: "Sessions signed out" (completed, green check)
- Step 2: "Change your password" → links to password section in profile tab
- Step 3: "Review your security activity" → links to security activity section
- Dismissable (X button top-right), does not persist across page loads

#### 4. Integrate into SecurityTab
**File**: `apps/web/src/components/settings/security-tab.tsx`
**Changes**: Add sessions section above the existing webhook config

Layout order:
1. Active Sessions (new)
2. Sign Out All + Recovery Flow (new)
3. Policy Webhook Config (existing)
4. Webhook Activity (existing)
5. Security changelog link (existing)

#### 5. Auth System Health Indicator (Admin Only)
**File**: `apps/web/src/components/settings/auth-health-indicator.tsx` (new)
**Purpose**: Show auth system operational status to admins/owners

UI:
- Only rendered when user role is `owner` or `admin`
- Label: "Security System Status" (not "Auth System Status" — avoid developer jargon)
- Green static dot + "All security checks operational" (healthy) — no animation in steady state
- Amber `animate-pulse` dot + "Session verification running on backup. Revocations may be delayed." (degraded) — pulsing only in degraded state to draw attention; plain-language explanation, not "cached data"
- On state *transition* (healthy→degraded or degraded→healthy): brief `animate-ping` burst (2 cycles) then settle
- Compact, positioned at top of Security tab before sessions list

Backend support:
- New endpoint `GET /api/auth/health-status` (admin only)
- Returns `{ status: 'healthy' | 'degraded', lastDbCheck: ISO, lastRedisCheck: ISO }`
- Checks are derived from the RevocationStore's last successful read timestamps

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- SessionsList renders loading skeleton initially
- SessionsList renders current session as non-revokable
- SessionsList renders revoke button for non-current sessions
- Revoke action calls apiClient and removes row on success
- Revoke action shows error message on failure (not success)
- SignOutAllSessions shows confirmation count on success
- SignOutAllSessions shows error message on API failure (never fake success)
- SecurityRecoverySteps renders after successful sign-out-all
- AuthHealthIndicator only renders for owner/admin roles

#### Integration Tests:
- Full flow: load settings → security tab → sessions visible → revoke one → row disappears
- Full flow: sign out all → confirmation shown → recovery steps appear
- Error flow: API failure → error message shown, no success state

### Success Criteria:

#### Automated Verification:
- [ ] Component unit tests passing
- [ ] TypeScript compilation passes
- [ ] Linting passes

#### Manual Verification:
- [ ] Navigate to Settings → Security → see active sessions list
- [ ] Current session shows "This device" with green dot
- [ ] Revoke individual session → row animates out, API confirms
- [ ] Sign out all → count shown, recovery flow appears
- [ ] API failure → error shown, no false "success" message
- [ ] Admin sees health indicator, regular member does not
- [ ] Mobile responsive layout works

---

## Phase 4: Backend — Admin Session Management

### Overview
Allow org owners/admins to view and force-revoke sessions for team members during incident response.

### Implementation:

#### 1. Admin Sessions Endpoint
**File**: `apps/api/src/modules/auth/auth.controller.ts`
**Changes**: Add admin-only endpoints

```typescript
// GET /api/auth/admin/sessions/:userId
// Guards: JwtGuard, OrgGuard, RolesGuard('owner', 'admin')
// Returns: all active sessions for the specified user (within same org)
// Validates: target user belongs to same org

// DELETE /api/auth/admin/sessions/:userId/:sessionId
// Guards: JwtGuard, OrgGuard, RolesGuard('owner', 'admin')
// Rate limit: 20 calls per 60s per admin (prevents mass abuse from compromised admin session)
// Force-revokes a specific session for a team member
// Audit logs the action with admin's userId as actor

// POST /api/auth/admin/invalidate-sessions/:userId
// Guards: JwtGuard, OrgGuard, RolesGuard('owner', 'admin')
// Rate limit: 10 calls per 60s per admin (same pattern as user-facing invalidate-sessions)
// Force-invalidates all sessions for a team member
// Busts cache immediately via RevocationStoreService
// Sends notification email to affected user
// Audit logs with admin actor
```

#### 2. Update SessionService — Support Admin Operations
**File**: `apps/api/src/modules/auth/session.service.ts`
**Changes**: Add methods that don't filter by actor userId

```typescript
// listActiveForUser(userId: string, orgId: string): verify org membership, return sessions
// revokeForUser(sessionId: string, userId: string, orgId: string): admin revoke with org check
// revokeAllForUser(userId: string, orgId: string): admin force-revoke all
```

#### 3. Update API Client
**File**: `apps/web/src/lib/api-client.ts`
**Changes**: Add admin session methods

```typescript
// adminListSessions(userId: string)
// adminRevokeSession(userId: string, sessionId: string)
// adminInvalidateUserSessions(userId: string)
```

#### 4. Admin Session Management UI
**File**: `apps/web/src/components/settings/admin-session-management.tsx` (new)
**Purpose**: Admin view of team members' sessions with force-revoke

UI:
- Accessible from Organization tab (where team members are listed)
- Each team member row gets a "Manage sessions" action
- Opens a slide-over panel (from right, 400px width) showing that user's active sessions
  - Slide-over uses `role="dialog" aria-modal="true" aria-labelledby="admin-sessions-title"`
  - Focus trapped inside while open (use existing focus-trap utility or `react-focus-lock`)
  - Closeable via Escape key AND clicking backdrop
  - On close: return focus to the "Manage sessions" button that triggered it
- Admin can revoke individual sessions or force sign-out-all
- Confirmation dialog: "This will sign [Name] out of [device]. They'll need to sign in again."
- Audit trail visible: "Admin action logged"

#### 5. Notification to Affected User
**File**: `packages/email/src/templates/admin-sessions-revoked.tsx` (new)
**Purpose**: Notify user that an admin force-revoked their sessions

When an admin force-revokes a user's session(s):
- Email sent to affected user with subject: "An administrator signed you out of [N] sessions"
- Body includes: admin name (from org members lookup), timestamp, number of sessions revoked
- CTA: "If this was unexpected, contact your organization administrator."
- Category: `security` (non-optional, always sent)
- Follow same template pattern as `sessions-revoked.tsx` from Phase 2

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- Admin can list sessions for user in same org
- Admin CANNOT list sessions for user in different org (403)
- Admin can force-revoke session for user in same org
- Regular member CANNOT access admin endpoints (403)
- Force-revoke busts cache immediately
- Notification email enqueued to affected user

#### Integration Tests:
- Admin force-revokes user's session → user's next request gets 401
- Admin invalidates all user sessions → user fully locked out

### Success Criteria:

#### Automated Verification:
- [ ] Admin endpoint authorization tests passing
- [ ] Cross-org access denied tests passing
- [ ] Cache-bust integration test passing
- [ ] TypeScript compilation passes

#### Manual Verification:
- [ ] Admin navigates to team member → "Manage sessions" visible
- [ ] Admin revokes team member's session → that user gets 401 on next request
- [ ] Affected user receives email notification
- [ ] Regular member cannot see/access admin session controls
- [ ] Audit log shows admin action with correct actor

---

## Phase 5: Backend — Auth Health Status Endpoint

### Overview
Expose an admin-only endpoint that reports whether the auth system's revocation checks are operating normally or in degraded mode.

### Implementation:

#### 1. Health Tracking in RevocationStoreService
**File**: `apps/api/src/modules/auth/revocation-store.service.ts`
**Changes**: Track last successful DB and Redis check timestamps

```typescript
// Private state:
// lastSuccessfulDbCheck: Date
// lastSuccessfulRedisCheck: Date
// consecutiveFailures: number

// On each successful read: update timestamp, reset failure count
// On each failure: increment failure count

// getHealthStatus(): returns { status, lastDbCheck, lastRedisCheck, consecutiveFailures }
// status = 'healthy' if both checked within 60s
// status = 'degraded' if either hasn't checked successfully in 60s+ OR consecutiveFailures > 3
```

#### 2. Health Endpoint
**File**: `apps/api/src/modules/auth/auth.controller.ts`
**Changes**: Add admin endpoint with bypass for fail-closed state

```typescript
// GET /api/auth/health-status
// Guards: JwtGuard (with health-check bypass), OrgGuard, RolesGuard('owner', 'admin')
// Returns: { status: 'healthy' | 'degraded', lastDbCheck: ISO, lastRedisCheck: ISO }
//
// IMPORTANT: The JwtGuard must NOT fail-closed for this specific endpoint.
// If both Redis and DB are down, the health endpoint is the only way admins
// can verify the system state.
//
// Implementation: Create a @HealthCheckBypass() decorator (same pattern as @Public()):
//   - Define metadata key: IS_HEALTH_CHECK_KEY = 'isHealthCheck'
//   - In JwtGuard.canActivate(), use Reflector to check this metadata
//   - When present: skip revocation checks (isRevoked/getTokenInvalidatedAt) but still
//     verify token signature and decode payload. Token signature alone proves identity.
//   - This follows the same Reflector pattern used by IS_PUBLIC_KEY at jwt.guard.ts:52-55
//
// This is safe because: (1) token signature still validated, (2) endpoint is read-only,
// (3) returns only system health info, no sensitive user data, (4) RolesGuard still
// enforces admin-only access based on the decoded JWT claims.
```

#### 3. Update API Client
**File**: `apps/web/src/lib/api-client.ts`
**Changes**: Add `getAuthHealthStatus()` method

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- Returns 'healthy' when both DB and Redis checked within 60s
- Returns 'degraded' after 60s without successful DB check
- Returns 'degraded' after 3 consecutive failures
- Resets to healthy after successful check

### Success Criteria:

#### Automated Verification:
- [ ] Health status logic unit tests passing
- [ ] Endpoint returns correct structure
- [ ] Admin-only access enforced

#### Manual Verification:
- [ ] Admin UI shows green dot when system healthy
- [ ] Simulate Redis disconnect → indicator turns amber

---

## Testing Strategy

Tests are integrated into each phase above using TDD. Summary:

| Phase | Unit Tests | Integration Tests |
|-------|-----------|-------------------|
| Phase 1 | RevocationStoreService (6), JwtGuard (4) | Auth flow (3) |
| Phase 2 | Email template (1), Controller (2) | Queue integration (1) |
| Phase 3 | Component tests (9) | UI flow (3) |
| Phase 4 | Admin endpoints (6) | Force-revoke flow (2) |
| Phase 5 | Health status logic (4) | - |

Total: ~35 tests across all phases.

## Performance Considerations

1. **Redis read latency**: Redis GET is <1ms. Adding it as first check before DB improves average latency for the happy path (most sessions are NOT revoked, Redis miss is fast).

2. **Fail-closed penalty**: When both Redis and DB are down, all authenticated requests fail. This is intentional — prefer security over availability for auth. The window is bounded by the Redis/DB recovery time, not by token expiry.

3. **Cache-bust propagation**: In a multi-instance deployment, cache-busting only affects the node handling the revocation request. Other nodes still have 30s TTL on their in-memory caches. The Redis layer solves this: all nodes check Redis first, so the revocation propagates within 1 request.

4. **LRU removal**: Moving from per-node LRU to Redis-backed state means slightly higher latency per request (~1ms), but eliminates the 30s inconsistency window across nodes. Net improvement.

5. **Email queueing**: Fire-and-forget to BullMQ — no impact on response time for the revocation endpoint.

## Quality Rules Compliance

| Rule | Relevant? | How Satisfied |
|------|-----------|---------------|
| QR-001: No sequential loop updates | Yes | Admin revokeAll uses batch update with `inArray` — no loop |
| QR-002: All queries must have limits | Yes | Both user `listActive()` and admin `listActiveForUser()` use `.limit(50)` — bounded |
| QR-003: No raw parseInt | No | No integer parsing in this feature |
| QR-004: JSONB typed access | No | No JSONB columns involved |
| QR-005: Rate limiting must fail closed | Yes | RevocationStore follows exact same pattern — Redis primary, in-memory fallback, never proceeds without check |
| QR-006: Dedup/idempotency TTL | No | No dedup mechanism |
| QR-007: Token format validation | No | Not adding new token endpoints |
| QR-008: Public endpoints rate limited | No | All new endpoints are authenticated |
| QR-009: Fire-and-forget error logging | Yes | Email queue enqueue uses `.catch(err => logger.error(...))` |
| QR-010: Loops/waits must have timeouts | No | No polling loops added |
| QR-011: DB commit before fallible side-effect | Yes | Revocation DB write completes first, then cache-bust and email are fire-and-forget. DB is source of truth — if cache-bust fails, next Redis read will still hit DB. |
| QR-012: No hardcoded enum strings | Yes | Health status uses typed union `'healthy' | 'degraded'` from shared constants |
| QR-013: Centralized config | Yes | Redis TTL and failure thresholds defined in app-config, not inline |
| QR-014: Distinct states | Yes | Health status has exactly 2 states with clear semantics, no conflation |
| QR-015: Bulk-load before loop | Yes | Admin session listing is a single query with org filter, no N+1 |

## Migration Notes

- **No schema migration required**: All changes use existing `sessions` and `users` tables
- **Redis keys are new**: Adding `revocation:session:{id}` and `revocation:user-invalidated:{userId}` keys — no conflict with existing keys
- **Backwards compatible**: Old tokens without `sid` claim still work (guard already handles missing `sid` at line 91). **Known limitation**: Tokens without `sid` bypass the per-session revocation check — they can only be invalidated via the `tokenInvalidatedAt` timestamp (mass invalidation). This is acceptable because: (1) all new tokens issued since session tracking was added include `sid`, (2) old tokens without `sid` have a 24h max lifetime and will naturally expire, (3) `tokenInvalidatedAt` still catches them via the issued-at check. No action needed — this is a self-healing gap.
- **Rollback plan**: If issues arise, revert to old fail-open behavior by removing RevocationStoreService and restoring inline try/catch in JwtGuard. No data loss.

## References

- Original ticket: GitHub issue #345
- Related issue: #289 (JWT algorithm specification — separate scope)
- Related issue: #299 (Deploy-safety rate limiting fails open — same pattern, already fixed)
- Redis state store pattern: `apps/api/src/common/redis-state-store.ts`
- Email template reference: `packages/email/src/templates/security-alert.tsx`
- Settings page structure: `apps/web/src/app/(dashboard)/settings/page.tsx`
- Quality rules: `docs/context/quality-rules.md`
- Audit baseline: `docs/context/audit-baseline.md`
