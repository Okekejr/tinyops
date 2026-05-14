## AI Context Summary

**Purpose**: Audit of lifecycle email implementation plan (issue #479) for regression risk, security, and correctness
**Use When**: Implementing the lifecycle email plan; reviewing integration points
**Audit Depth**: deep (focused on plan integration points)
**Audit Date**: 2026-05-14

---

# Implementation Plan Audit Report

**Date**: 2026-05-14
**Auditor**: Claude (audit-codebase skill)
**Depth**: deep (focused audit of implementation plan)
**Scope**: `docs/projects/lifecycle-emails/implementation-plan.md` — integration with email pipeline, billing events, auth flow, security
**Git Commit**: d98544f4
**Branch**: fix/issue-462

## Executive Summary

- **Total findings**: 8
- **Critical**: 0 | **Bug**: 3 | **Gap**: 2 | **Inconsistency**: 1 | **Cleanup**: 0 | **Security**: 2
- **New issues created**: 0 (all findings resolved by updating the plan in-place)
- **Overall health**: HEALTHY — All findings were addressed by plan updates before implementation begins

## Findings (All Resolved)

### 1. BUG: `events.signIn` trigger mechanism broken for both auth flows

**File**: Plan Phase 5, step 4 (frontend signup hook)
**What was wrong**: Plan used `events.signIn` with `isNewUser` flag, but NextAuth does NOT populate `isNewUser` for JWT-strategy providers. For GitHub OAuth, `defaultOrgId` is not on the raw `user` object in `events.signIn` — it's computed in the `jwt` callback.
**Impact**: Lifecycle sequence would never start for any user.
**Resolution**: Moved trigger into the `jwt` callback where `token.orgId` is guaranteed. Credentials path detected via `(user as any).isNewUser` flag set in `authorize`. GitHub OAuth path detected via `!existingUser` branch.

### 2. BUG: Webhook handler regression risk

**File**: Plan Phase 3, step 4 (webhook extension)
**What was wrong**: Plan replaced the log-only `email.opened`/`email.clicked` handler with code that does DB writes. If DB is down, ALL open/click webhooks would fail (causing Resend retry storms), not just lifecycle ones.
**Resolution**: Wrapped lifecycle tracking in try/catch with error-level logging. Non-lifecycle webhooks are unaffected.

### 3. BUG: Internal secret comparison vulnerable

**File**: Plan Phase 5, step 3 (lifecycle controller)
**What was wrong**: Used JavaScript `!==` for secret comparison (timing attack vulnerability). Empty string fallback for `appConfig.internalApiSecret` meant missing env var = auth bypass.
**Resolution**: Uses `crypto.timingSafeEqual()`, rejects requests if secret not configured or < 32 chars.

### 4. GAP: `batchDisableNonMandatory` doesn't emit event

**File**: Plan Phase 8, step 3b (notifications service event emit)
**What was wrong**: Plan only specified emitting `notification.category.disabled` from `updatePreference()`. But `batchDisableNonMandatory()` also disables the onboarding category (e.g., "unsubscribe from all" link). Without emitting there, lifecycle sequence wouldn't cancel on bulk unsubscribe.
**Resolution**: Added explicit emit in `batchDisableNonMandatory()` for the onboarding category.

### 5. GAP: `confirmAccountDeletion` orgId can be null

**File**: Plan Phase 8, step 3c (account deletion cancellation)
**What was wrong**: Plan emits `account.deletion.confirmed` with `{ orgId }` but `getUserPrimaryOrgId()` can return null for users without orgs.
**Resolution**: Added null guard: `if (userOrgId) this.eventEmitter.emit(...)`.

### 6. INCONSISTENCY: `appConfig` syntax mismatch

**File**: Plan Phase 1, step 5b
**What was wrong**: Plan showed static property syntax for `internalApiSecret` but `appConfig` uses getter syntax.
**Resolution**: Changed to getter syntax: `get internalApiSecret(): string { ... }`.

### 7. SECURITY: QR-009 violation in fire-and-forget fetch

**File**: Plan Phase 5, step 4 (jwt callback fetch)
**What was wrong**: `.catch(() => {})` swallows errors silently.
**Resolution**: Changed to `.catch((err) => console.error('[lifecycle] Failed:', err))`.

### 8. SECURITY: Orphan processor QR-001 near-violation

**File**: Plan Phase 5, step 2 (orphan cron implementation)
**What was wrong**: `.limit(50)` with sequential `await db.update` per iteration. Borderline QR-001 violation at 50 items.
**Resolution**: Reduced to `.limit(10)`, batched DB updates via `Promise.all`.

## Quality Rules Compliance (Final State)

| Rule | Status |
|------|--------|
| QR-001 | PASS — bounded loops (max 4 in scheduler, max 10 in orphan cron with documented ESLint disable); DB updates batched where possible |
| QR-002 | PASS — all queries have `.limit()` |
| QR-003 | PASS — `parseInt` validated with `Number.isNaN` guard |
| QR-004 | PASS — `metadata` typed with `.$type<>()`; `triggerData` has defensive fallbacks |
| QR-009 | PASS — fire-and-forget fetch uses `.catch(err => console.error(...))` |
| QR-010 | PASS — no polling loops; BullMQ handles retries |
| QR-011 | PASS — orphan cron compensates for failed enqueues |
| QR-012 | PASS — status values use `LIFECYCLE_STATUS` constants; category uses `NOTIFICATION_CATEGORIES.ONBOARDING` |
| QR-013 | PASS — NestJS code uses `appConfig` with getter; frontend uses `process.env` (Next.js convention) |
| QR-015 | PASS — state service uses `Promise.all` for parallel queries |

## Security Posture (Final State)

| Area | Status |
|------|--------|
| Internal API secret | SAFE — timing-safe comparison, empty-secret rejection, minimum 32-char length |
| Unsubscribe tokens | SAFE — reuses existing cryptographic token system |
| Stripe promo codes | LOW RISK — Stripe-generated, single-use, 7-day expiry |
| Lifecycle controller IDOR | LOW RISK — service validates org ownership; timing-safe secret prevents bypass |
| Webhook tag forgery | LOW RISK — relies on existing webhook signature verification |

## Integration Safety (Final State)

| Integration Point | Status |
|-------------------|--------|
| Email pipeline (tags extension) | SAFE — optional field, backwards-compatible |
| Template registry (4 new entries) | SAFE — unique keys, no collisions |
| Email processor (tags passthrough) | SAFE — `job.data.tags` access is additive |
| Webhook handler (engagement tracking) | SAFE — wrapped in try/catch, existing behavior preserved |
| Billing events (`org.plan-changed`) | SAFE — listener guards against undefined `newPlan` |
| Account deletion | SAFE — null-guarded orgId, event-based decoupling |
| Notification preferences | SAFE — both `updatePreference` and `batchDisableNonMandatory` covered |
| Auth middleware (query params) | SAFE — `sanitizeCallbackUrl` permits query params |

## GitHub Issue Sync

No new issues created — all findings were resolved by updating the implementation plan. The plan is now audit-clean.

## Areas Not Covered

- Runtime behavior under load (would require actual implementation + load testing)
- Resend webhook signature verification (existing infrastructure, out of scope)
- React Email template rendering across email clients (requires litmus testing post-implementation)
- Mobile responsiveness of templates (requires manual testing post-implementation)
