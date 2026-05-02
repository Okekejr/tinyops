## AI Context Summary

**Purpose**: Audit of the webhook signature validation implementation plan against the actual codebase
**Use When**: Before implementing issue #201 — verifying plan accuracy and safety
**Audit Depth**: deep (plan-specific, focused on correctness and regression prevention)
**Audit Date**: 2026-05-02

---

# Implementation Plan Audit Report

**Date**: 2026-05-02
**Auditor**: Claude (audit-codebase skill)
**Depth**: Deep (plan-specific)
**Scope**: `docs/projects/webhook-signature-validation/implementation-plan.md` vs actual codebase
**Git Commit**: f4b80c3
**Branch**: feature/issue-201-webhook-signature-validation

## Executive Summary

- **Total findings**: 2
- **Critical**: 0 | **Bug**: 0 | **Gap**: 1 | **Inconsistency**: 1 | **Cleanup**: 0
- **New issues created**: 0
- **Existing issues updated**: 0
- **Overall health**: HEALTHY

The implementation plan **correctly identifies and fixes the vulnerability**. All 8 vulnerability claims verified against source code. All 12 codebase pattern references confirmed accurate (file paths, line numbers, API shapes). Schema changes, API routes, and frontend modifications are all compatible with the existing codebase. No route conflicts, no type collisions, no breaking changes.

Two minor gaps were found that should be addressed during implementation (not plan changes needed).

## Vulnerability Verification

The plan correctly identifies the root cause and proposes a sound fix:

| Claim | Evidence | Status |
|-------|----------|--------|
| `getWebhookSecret()` always returns null (line 119 comment) | `policy-webhook.controller.ts:119` — confirmed | VERIFIED |
| `if (secret)` at line 41 skips all verification | `policy-webhook.controller.ts:41` — confirmed | VERIFIED |
| Ping event bypasses auth (lines 36-38) | Returns before `getWebhookSecret()` call | VERIFIED |
| `SESSION_EXPIRED` error code (lines 43, 50) | Both throw `AppException({ code: 'SESSION_EXPIRED' })` | VERIFIED |
| `JSON.stringify(req.body)` instead of `req.rawBody` (line 45) | Re-serializes parsed body, not raw bytes | VERIFIED |
| `main.ts:15` has `rawBody: true` | `NestFactory.create(AppModule, { rawBody: true })` | VERIFIED |
| No `policyWebhookSecret` column in organizations schema | Schema has 18 columns, none webhook-related | VERIFIED |
| `ParseUUIDPipe` pattern exists at `webhook.controller.ts:21` | `@Param('ruleId', ParseUUIDPipe)` confirmed | VERIFIED |

**The plan's pseudocode correctly fixes the bypass** by:
1. Moving signature verification before event routing (ping no longer bypasses auth)
2. Using `req.rawBody` buffer instead of `JSON.stringify(req.body)`
3. Implementing fail-closed logic (reject when enforcement enabled but no secret)
4. Adding org existence validation, content-type check, rate limiting, and delivery logging

## Pattern Reference Accuracy

All 12 codebase pattern citations verified:

| Pattern | File:Line | Status |
|---------|-----------|--------|
| Timing-safe comparison | `webhook.service.ts:262-266` | CONFIRMED |
| Secret rotation (24h grace) | `rules.service.ts:312-320` | CONFIRMED |
| Redis Lua rate limiting | `webhook-rate-limiter.ts:4-10` | CONFIRMED |
| Payload size validation (256KB) | `webhook.service.ts:10, 77-88` | CONFIRMED |
| AES-256-GCM encryption | `credential-encryption.ts:15-25` | CONFIRMED |
| "Shown once" UI pattern | `api-key-manager.tsx:96-120` | CONFIRMED |
| Secret reveal/rotate UI | `webhook-url-display.tsx:76-82, 96-118` | CONFIRMED |
| Listening indicator + polling | `webhook-listening-indicator.tsx:47-111` | CONFIRMED |
| Delivery log expandable rows | `webhook-delivery-log.tsx:74-185` | CONFIRMED |
| MiniSparkline component | `connected-card.tsx:33-54` | CONFIRMED |
| Focus trap + useReducedMotion | `simulation-panel.tsx:185, 276` | CONFIRMED |
| usePoll hook | `hooks/use-poll.ts` (used in 10 files) | CONFIRMED |

## Compatibility Verification

| Check | Status | Evidence |
|-------|--------|----------|
| Schema additions (5 nullable columns) | COMPATIBLE | All nullable, `text` type matches existing patterns |
| New `policyWebhookDeliveries` table | COMPATIBLE | Mirrors `webhookDeliveries` pattern, no export conflicts |
| Route `@Controller('api/policy-webhooks')` | NO CONFLICT | No existing routes use this prefix |
| Settings page Security tab | COMPATIBLE | Tab array extensible, `TabId` auto-derives, `useTabSync` accepts it |
| API client new methods | COMPATIBLE | Follow existing naming/typing patterns, no conflicts |
| New error codes | COMPATIBLE | `WEBHOOK_SIGNATURE_INVALID` + `WEBHOOK_SIGNATURE_MISSING` don't conflict with 10 existing codes |
| Module registration | COMPATIBLE | `PolicyWebhookService` fits existing provider pattern in `policies.module.ts` |
| Migration backward compat | SAFE | Nullable columns, old code reads null gracefully, no breaking changes |

## Findings

### 1. Unhandled `decrypt()` exceptions in webhook request path

**Severity**: GAP
**Confidence**: HIGH
**File**: `apps/api/src/modules/integrations/credential-encryption.ts:27-41`

**What's there**: `decrypt()` throws plain `Error` on malformed data (line 30) and can throw OpenSSL errors on auth tag failure (line 40: `decipher.final()`). The plan's pseudocode calls `getDecryptedSecret(orgId)` without showing try-catch around the decryption.

**What's expected**: The `PolicyWebhookService.getDecryptedSecret()` method should wrap `decrypt()` calls in try-catch. On failure: log CRITICAL (ENCRYPTION_KEY may be corrupted/rotated), return a distinct state (`signatureValid: 'decryption_error'`), and respond with 500 (not 401, to avoid misleading the user about signature validity).

**Impact**: If ENCRYPTION_KEY is rotated or a stored ciphertext is corrupted, the entire webhook endpoint returns unhandled 500 errors. The plan acknowledges this risk in the Performance Considerations section (line 962) and specifies mitigations (startup health check, `decryption_error` status, 500 response), but the pseudocode in Phase 1.6 doesn't show the try-catch. The implementer should follow the mitigations specified in the Performance section.

**Action**: No plan change needed — the mitigations are documented in the Performance Considerations section. The implementer should ensure `getDecryptedSecret()` wraps `decrypt()` in try-catch as specified there.

### 2. Delivery log cleanup needs separate worker from existing webhook cleanup

**Severity**: INCONSISTENCY
**Confidence**: HIGH
**File**: `apps/api/src/worker-main.ts:279-286`

**What's there**: The existing webhook delivery cleanup runs with a 7-day retention threshold on the `webhook_deliveries` table. The plan specifies 30-day retention for the new `policy_webhook_deliveries` table.

**What's expected**: The plan's cleanup job (daily cron, 30-day retention, batched deletes of 1000) should be implemented as a separate worker task, not added to the existing webhook delivery cleanup which uses a different table and different retention period.

**Impact**: If the implementer reuses the existing cleanup logic without adjusting the table reference and threshold, policy deliveries could be deleted at 7 days instead of 30.

**Action**: No plan change needed — the plan clearly specifies the table name, retention period, and batch size. The implementer should create a separate cleanup task.

## Does the Plan Actually Fix Issue #201?

**YES.** The plan addresses every aspect of the vulnerability:

1. **Root cause** (no secret column): Adds `policyWebhookSecret` column with encrypted storage
2. **Fail-open bypass** (`if (secret)` skip): Rewrites to fail-closed with enforcement column check
3. **Ping bypass** (returns before auth): Moves signature verification before event routing
4. **Wrong error codes** (`SESSION_EXPIRED`): Replaces with `WEBHOOK_SIGNATURE_MISSING` / `WEBHOOK_SIGNATURE_INVALID`
5. **Raw body issue** (`JSON.stringify`): Uses `req.rawBody` buffer
6. **No rate limiting**: Adds Redis-backed rate limiting at 120/min per org
7. **No delivery logging**: Adds `policy_webhook_deliveries` table with 30-day retention
8. **In-memory dedup**: Replaces with Redis-backed dedup + bounded FIFO fallback
9. **No UI for secret management**: Adds Security tab, setup wizard, rotation, activity log
10. **Migration risk**: 2-phase rollout with deprecation headers and in-app notifications

## Does the Plan Introduce New Bugs?

**NO new bugs identified.** Adversarial analysis results:

| Potential Issue | Assessment |
|----------------|------------|
| Race condition in generate-secret | SAFE — PostgreSQL atomic WHERE + UPDATE semantics |
| Rate limit key collision | SAFE — different prefixes (`policy-webhook:rate:` vs `webhook:rate:`) |
| Content-type validation bypass | SAFE — `.includes('application/json')` handles charset variants |
| Migration backward compat | SAFE — nullable columns, old code reads null gracefully |
| DELETE /secret admin downgrade | SAFE (accepted risk) — owner-only, audit-logged, type-to-confirm |
| Delivery table growth | SAFE — 30-day retention with batched deletes |
| Org existence DB query per request | SAFE — single SELECT by primary key, bounded cost |

## Areas Not Covered

- Runtime behavior under concurrent load (would need load testing)
- Actual HMAC signature computation correctness (needs integration test with real GitHub payloads)
- Mobile responsiveness of new UI components (needs browser testing)
- Third-party API contract changes (GitHub webhook format evolution)

## Top Priority Actions

1. **Implement as planned** — the plan is sound, verified, and ready
2. **Wrap `decrypt()` in try-catch** during Phase 1.5 implementation (follow Performance Considerations mitigations)
3. **Create separate cleanup worker** for policy webhook deliveries (don't reuse existing 7-day cleanup)
