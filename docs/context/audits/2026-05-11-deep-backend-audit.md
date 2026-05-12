## AI Context Summary

**Purpose**: Codebase audit findings and GitHub issue sync
**Use When**: Reviewing project health, planning sprints, tracking technical debt
**Audit Depth**: deep
**Audit Date**: 2026-05-11

---

# Codebase Audit Report

**Date**: 2026-05-11
**Auditor**: Claude (audit-codebase skill)
**Depth**: deep
**Scope**: Backend only — all 23 modules + common layer + workers + shared packages
**Git Commit**: 61826a68
**Branch**: feature/issue-369

## Executive Summary

- **Total findings**: 34
- **Critical**: 3 | **Bug**: 12 | **Gap**: 7 | **Inconsistency**: 7 | **Cleanup**: 5
- **New issues created**: 6
- **Existing issues updated**: 2
- **Overall health**: NEEDS ATTENTION

Most modules are production-ready with excellent patterns (SSRF protection, fail-closed rate limiting, comprehensive audit trails). However, several cross-cutting issues emerged: (1) billing rule restoration not wrapped in transactions with payment status updates, (2) session cleanup processor missing timeout guard, (3) fire-and-forget notification calls using warn-level logging instead of error, and (4) multiple unbounded aggregation queries.

## Findings by Dimension

### 1. Broken & Incomplete Implementations

- **Rules `serializeRule()` method**: Fully implemented but never called (dead code). `rules.service.ts:122-156`. CLEANUP.

### 2. Dead Code & Unused Exports

- **`clearMembershipCache()` in role-freshness guard**: Exported but never imported anywhere. `auth/guards/role-freshness.guard.ts:25-27`. CLEANUP.
- **`isStripeConfigured()` function**: Exported from billing.service.ts but only used internally. CLEANUP.

### 3. Frontend ↔ Backend Wiring

Not audited (backend-only scope).

### 4. Schema & Type Consistency

- **JSONB casts in worker-main.ts without runtime validation**: 8 instances of `as T` casts on JSONB columns (triggerConfig, scheduleGuard, conditionConfig, actionConfig). QR-004 violation. `worker-main.ts:51,126,175,179,189,225,226,278`. GAP.
- **Unsafe type assertion on Vercel API responses**: `vercel.provider.ts:61-70`. No Zod schema for external API shape. GAP.

### 5. Validation & Error Handling

- **Unsubscribe token format not validated before DB query**: `notifications/unsubscribe.controller.ts:296-332`. QR-007 violation. BUG.
- **Rules `webhookRateLimit` accepts string inputs**: Manual type check bypassed by string coercion. `rules.controller.ts:360`. QR-003 violation. BUG.
- **Missing Zod schema for security config updates**: `auth/auth.controller.ts:197-210`. Inline validation instead of proper schema. GAP.
- **Pack activation uses `.passthrough()` on Zod schemas**: Allows arbitrary extra fields. `packs/dto/activate-pack.dto.ts:4-15`. GAP.
- **Operations retry context cast without Zod validation**: `system/operations-retry.service.ts:84-125`. QR-004 violation. GAP.

### 6. Configuration & Environment

- **Direct process.env in main.ts/worker-main.ts**: 4 instances bypassing appConfig (REDIS_URL, PORT). QR-013 violation. `main.ts:44,60`, `worker-main.ts:33-34`. INCONSISTENCY.
- **Hardcoded timeout values in integrations module**: 5 different timeout constants scattered across providers instead of centralized config. INCONSISTENCY.

### 7. Best Practices & Code Quality

- **Throttle guards use `any` type for Response parameter**: 7 guards, 17 instances. Loss of type safety. INCONSISTENCY.
- **Inconsistent error response construction in throttle guards**: Some use AppException (structured), others use plain HttpException. 4 guards affected. INCONSISTENCY.
- **Hardcoded webhook delivery status strings**: 11 instances of raw strings ('rejected', 'accepted', etc.) instead of typed constants. QR-012 violation. `webhooks/webhook.service.ts`. INCONSISTENCY.

### 8. Security Posture

- **Account deletion token timing attack**: Token normalized to lowercase AFTER regex validation, creating timing side-channel. `account/account.controller.ts:32-33`. BUG.

### 9. UX Logic & User Flows

- **Execution timeout has no user notification**: Users whose rules time out are never informed. `executions/executions.service.ts:151-168`. GAP.
- **Rules test endpoint has no ownership check**: Any member can test any org rule (including live rules), triggering real actions. `rules/rules.controller.ts:419`. BUG.

### 10. Async Flow & Runtime Behavior

- **Session cleanup processor missing timeout (QR-010)**: `do-while` loop can run indefinitely if `cleanupOldSessions()` keeps returning 10,000. `auth/session-cleanup.processor.ts:17-20`. CRITICAL.
- **Billing rule restoration not transactional with payment status**: In `handleSubscriptionUpdated`, rules are restored BEFORE payment status update. If restoration fails, org stays in stale state. In `handlePaymentSucceeded`, same pattern. `billing.service.ts:332-348,568-572`. CRITICAL.
- **Rules `setMode()` scheduler status not persisted to DB on failure**: In-memory mutation lost after response. `rules.service.ts:304-328`. QR-011 violation. BUG.
- **PR-health switch state race condition**: Old Redis state persists for TTL while in-memory flag is cleared, allowing stale reads during new switch. `pr-health.service.ts:128-178`. BUG.
- **PR-health recovery counter incremented before attempt**: If `activatePack` throws, counter shows 3 attempts when only 2 occurred, permanently blocking recovery. `pr-health.service.ts:744-769`. BUG.
- **OrgScan semaphore slot can go negative**: If `waitForSlot()` rejects via timeout, `releaseSlot()` still runs in finally, decrementing a never-incremented counter. `integrations/org-scan.service.ts:363-490`. BUG.
- **OrgScan cleanup interval leaks on module init failure**: `setInterval` not wrapped in try-catch; if destroyed without `onModuleDestroy`, interval leaks. `integrations/org-scan.service.ts:120-131`. BUG.

### 11. Performance & Scalability

- **Unbounded COUNT query in pr-health digest on overflow**: Scans entire findings table for COUNT(*) when initial query hits 500 limit. `pr-health-digest.service.ts:147-151`. BUG.
- **Analytics query batch size creates sequential round-trips**: Batches of 200 rule IDs processed sequentially instead of single `inArray()` call. `analytics/analytics.service.ts:18-32`. BUG.
- **Unbounded aggregation in webhook health stats**: No LIMIT on COUNT/aggregation query over webhook deliveries. `webhooks/webhook-deliveries.service.ts:87-117`. BUG.
- **PR-health digest email sentCount incremented before send**: All emails marked as "alerted" even if Promise.allSettled rejects them all. `pr-health-digest.service.ts:267-277`. BUG.
- **Failed operations cleanup processor missing query timeout**: DELETE without timeout on potentially large table. `system/failed-operations-cleanup.processor.ts:13-16`. GAP.

### 12. Testing Gaps (deep only)

- **No tests for execution timeout notification gap**: Tests document the gap but don't test behavior.
- **No concurrent scenario tests for integrations health checks**: Race conditions untested.
- **Billing: no tests for rule restoration failure during payment recovery**: Mocks always resolve.
- **PR-health: no tests for getDegradedOrgs**: Critical recovery query uncovered.

### 13. Cross-Module Consistency (deep only)

- **Fire-and-forget notification calls use `log.warn` in approvals**: 10 instances should use `log.error` per QR-009. `approvals/approvals.service.ts`. CRITICAL.
- **Security alert service: all-email-failure not escalated**: Individual failures logged at ERROR, but total failure has no special handling. `auth/security-alert.service.ts:151-153`. BUG.
- **Billing payment reminder scheduling: no retry on queue failure**: Queue scheduling failures logged at warn, not error, with no recovery. `billing.service.ts:519-537`. BUG.

## Top Priority Actions

1. **Session cleanup timeout** — Add `Date.now() - start > 5min` escape to `session-cleanup.processor.ts` do-while loop
2. **Billing transaction boundaries** — Wrap rule restoration + payment status update in single DB transaction (or reverse order: update status first, then restore rules)
3. **Approvals QR-009 violations** — Upgrade 10 `.catch(log.warn)` calls to `.catch(log.error)` in approvals.service.ts
4. **Rules setMode scheduler persist** — Add DB update for schedulerStatus in the catch block
5. **OrgScan semaphore leak** — Track slot acquisition state and only release if acquired

## GitHub Issue Sync

### New Issues Created
| # | Title | Severity | Dimensions |
|---|-------|----------|-----------|
| #384 | Session cleanup, billing transactions, fire-and-forget logging | CRITICAL | 10, 13 |
| #385 | Async race conditions and resource leaks | BUG | 10 |
| #386 | Validation gaps and security findings | BUG | 5, 8, 9 |
| #387 | Unbounded queries and performance issues | BUG | 11 |
| #388 | Consistency: type safety, hardcoded strings, config | INCONSISTENCY | 6, 7, 13 |
| #389 | Missing notifications and observability | GAP | 9, 11 |
| #390 | Testing gaps for critical business logic | GAP | 12 |

### Existing Issues Updated
| # | Title | What was added |
|---|-------|----------------|
| #341 | DB commit precedes fallible side-effects | Two new billing-specific instances (handleSubscriptionUpdated, handlePaymentSucceeded) |

## Areas Not Covered

- Frontend components and pages (backend-only audit)
- Runtime behavior under production load
- Third-party API contract changes (Stripe, GitHub, Vercel, Slack)
- Database migration file consistency
- End-to-end integration tests
