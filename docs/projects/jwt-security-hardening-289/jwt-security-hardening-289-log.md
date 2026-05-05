# JWT Security Hardening Implementation Log

## Session: 2026-05-05

### Phase 1: Critical JWT Fix + Algorithm Mismatch Logging — COMPLETE

### Work Completed
- Phase 1: All 7 implementation items done
- Modified: `apps/api/src/modules/auth/guards/jwt.guard.ts` — Added `{ algorithms: ['HS256'] }`, AuditWriterService injection, security event logging, safeDecodeHeader/Payload, extractClientIp
- Modified: `apps/web/src/lib/auth.ts` — Added `algorithm: 'HS256'` to jwt.sign()
- Modified: `packages/shared/src/types/audit.ts` — Added 6 security audit action types
- Modified: `apps/api/src/modules/auth/auth.module.ts` — Added AuditModule import
- Modified: `apps/api/src/modules/auth/guards/jwt.guard.test.ts` — Updated tests with AuditWriterService mock, added 4 new security tests (alg:none, RS256, oversized header, IP extraction)

### Test Results
- 10/10 tests passing (6 existing updated + 4 new security tests)
- TypeScript compilation clean for all modified files
- Pre-existing TS errors in approvals/rules modules unrelated to this work

### Decisions Made
- AuditWriterService is a required dependency (not optional) — if DI fails, it's a config error that should surface immediately
- TokenExpiredError handled first (routine) to avoid false security alerts in Phase 4
- Only extracting { alg, typ, kid } from header and { orgId, userId } from payload — prevents storing attacker junk
- Size limit of 2048 chars per JWT segment prevents DoS via oversized tokens

---

### Phase 2: Token Invalidation Mechanism — COMPLETE

### Work Completed
- Added `tokenInvalidatedAt` column to `packages/db/src/schema/users.ts`
- Generated migration `0035_hesitant_xorn.sql`
- Installed `lru-cache` package in `apps/api`
- Updated `jwt.guard.ts` to async with LRU cache, `getTokenInvalidatedAt` lookup, fail-open pattern
- Added `POST /api/auth/invalidate-sessions` endpoint with rate limiting (Redis + fallback)
- Updated `handle-session-expired.ts` to differentiate `?reason=invalidated` from `?reason=expired`
- Added `invalidateSessions()` to frontend API client
- Built DB package to export new column type

### Technical Decisions
- Used `LRUCache<string, { at: Date | null }>` wrapper because lru-cache v11 requires `V extends {}` (no null/undefined values directly)
- Rate limiting uses same pattern as existing password rate limiter (Redis INCR with fallback Map)
- Fail-open on DB errors: logs warning, allows request (availability > security lockout given 24h expiry ceiling)
- Set invalidation time to future in tests to reliably test "iat < invalidatedAt" condition

### Test Results
- 12/12 tests passing (including 2 new invalidation tests)
- TypeScript clean for all modified files

---

### Phase 3: Security Audit Events — COMPLETE

### Work Completed
- Added 6 security action filter options to `audit-filters.tsx`
- Added "Authentication" resource type to filter options
- Updated `audit-event-row.tsx` with security-specific dot colors and accessible text badges (Blocked, Expired, Revoked, Cleared, Forced, Updated)
- Refactored `audit-diff-view.tsx` with `SecurityMetadataView` for contextual interpretation of security events
- Added `MetaField` component for type-safe metadata rendering
- Passed `action` prop through to `AuditDiffView` for context-aware rendering

### Design Decisions
- Security events get priority in `getActionDotColor` (checked before generic keyword matching)
- Badge labels use pill style (`rounded-full`) with tinted backgrounds — accessible without color alone
- "This attempt was automatically blocked. No action is required." — calms the user, tells a story
- Used a `MetaField` helper component to avoid TypeScript `unknown` rendering issues in JSX

### Test Results
- TypeScript compilation clean
- All 12 guard tests still passing

---

### Phase 4: Security Notifications — COMPLETE

### Work Completed
- Created `packages/email/src/templates/security-alert.tsx` — React Email template with CTA buttons, mobile-friendly
- Registered template in `packages/email/src/index.ts` 
- Added `securityAlertConfig` jsonb column to `packages/db/src/schema/organizations.ts`
- Generated migration `0036_gray_susan_delgado.sql`
- Created `apps/api/src/modules/auth/security-alert.service.ts` — Redis-backed counters, cooldown, fallback, org config lookup, email dispatch
- Added `GET/PATCH /api/auth/security-config` endpoints with validation (threshold 1-100, cooldown 1-24h, roles must be owner/admin)
- Registered `SecurityAlertService` in AuthModule
- Added `getSecurityConfig()` and `updateSecurityConfig()` to frontend API client

### Technical Decisions
- Used `sendTemplateEmail({ to, subject, templateId, data })` matching existing pattern (not `template` + `props`)
- Exported `SecurityAlertConfig` interface so controller return types resolve
- Validation done inline in controller body (no class-validator DTOs — matches existing pattern in this controller)
- Fixed-window counter (not sliding window) — acceptable for alerting, documented

### Test Results
- 12/12 guard tests passing
- TypeScript clean for all modified files
- DB and email packages build clean

---

### Phase 5: Session Visibility & Management — COMPLETE

### Work Completed
- Installed `ua-parser-js` + `@types/ua-parser-js`
- Created `packages/db/src/schema/sessions.ts` — sessions table with 3 indexes (user_id, user_active partial, cleanup partial)
- Exported sessions from `packages/db/src/schema/index.ts`
- Generated migration `0037_nice_old_lace.sql` — CREATE TABLE + FK + indexes
- Created `apps/api/src/modules/auth/session.service.ts` — CRUD with UA parsing, IDOR prevention, cleanup
- Updated `jwt.guard.ts` — Added `sid` to JwtPayload, `sessionRevokedCache`, `isSessionRevoked()` check
- Updated `auth.controller.ts` — GET /sessions, DELETE /sessions/:id with current-session protection
- Updated `auth.controller.ts` — `getProfile` now includes `lastLoginAt` + `lastLoginDevice`
- Updated `auth.module.ts` — Registered SessionService
- Updated `api-client.ts` — Added `listSessions()` and `revokeSession()` methods

### Technical Decisions
- Used `{ revoked: boolean }` wrapper for LRU cache (same pattern as invalidation cache)
- Session revoke uses `.returning({ id })` + `result.length` instead of `rowCount` (Drizzle/postgres-js doesn't expose rowCount directly)
- Current session protection: `VALIDATION_FAILED` error code (not custom `INVALID_REQUEST` — doesn't exist in ErrorCode enum)
- Profile endpoint enhanced non-destructively (new nullable fields added to existing response)

### Test Results
- 12/12 guard tests passing
- TypeScript clean for all Phase 5 files

---

### Phase 6: Security Changelog — COMPLETE

### Work Completed
- Created `apps/web/content/updates/2026-05-05-sign-in-security-hardening.md` — markdown changelog entry using existing system
- Added "View security changelog" link to security-tab.tsx

### Decisions Made
- Discovered existing changelog system (markdown files in `content/updates/`, parsed via gray-matter + remark) — used it directly instead of creating a new data file
- Existing system already has `category: 'security'` support, filter UI, and RSS feed
- Entry leads with user benefit ("Strengthened sign-in security") not jargon ("Hardened JWT validation")
- No need to create new components — existing `ChangelogPageClient` handles everything

### Final Status
- **All 6 phases complete**
- 12/12 unit tests passing
- TypeScript clean across all modified files
- No commits or pushes made (per user instruction)
