## AI Context Summary

**Purpose**: Deep backend audit findings and GitHub issue sync
**Use When**: Reviewing project health, planning sprints, tracking technical debt
**Audit Depth**: deep
**Audit Date**: 2026-05-05

---

# Backend Deep Audit Report

**Date**: 2026-05-05
**Auditor**: Claude (audit-codebase skill)
**Depth**: deep
**Scope**: All 23 backend modules + common layer
**Git Commit**: 0de6bb4a (HEAD of main)
**Branch**: feature/issue-291 (merged with main)

## Executive Summary

- **Total findings**: 32 (de-duplicated, verified, HIGH/MEDIUM confidence only)
- **Critical**: 5 | **Bug**: 10 | **Gap**: 9 | **Inconsistency**: 5 | **Cleanup**: 3
- **New issues created**: 5
- **Existing issues updated**: 1
- **Overall health**: NEEDS ATTENTION

The codebase has solid architecture and conventions. The dominant issues are: (1) N+1 sequential DB updates in billing flows, (2) silent fail-open patterns on Redis failures, (3) unbounded queries loading all records into memory, and (4) missing input validation on parsed integers in controllers.

---

## Findings by Dimension

### 1. Broken & Incomplete Implementations

| # | Severity | File | Line | Finding |
|---|----------|------|------|---------|
| 1 | GAP | `modules/integrations/providers/supabase.provider.ts` | 45-48 | Three checks (`db.size`, `storage.usage`, `edge_functions.invocations`) throw "not yet available" — users can create rules that always fail at execution |
| 2 | GAP | `modules/export/export.processor.ts` | 220 | `isCancelled()` checks `status === 'failed'`, conflating user cancellation with error failures — user won't be notified of legitimate export errors |

### 2. Dead Code & Unused Exports

| # | Severity | File | Line | Finding |
|---|----------|------|------|---------|
| 3 | CLEANUP | `modules/engine/action.service.ts` | 52-66 | Generic type parameter `<T>` on `executeAction()` is never used |
| 4 | CLEANUP | `modules/schedules/freeze-window.service.ts` | 61 | `endedEarlyByName` subquery included in select but not consumed by caller |

### 3. Schema & Type Consistency

| # | Severity | File | Line | Finding |
|---|----------|------|------|---------|
| 5 | INCONSISTENCY | `modules/policies/enforcement.service.ts` | 86, 177, 357 | Policy conditions stored as `Record<string, unknown>` then cast to `PolicyConditionGroup` without runtime validation |
| 6 | INCONSISTENCY | `modules/approvals/approvals.service.ts` | 167+ (11 occurrences) | `ruleSnapshot` cast `as any` 11 times to access `.name` — missing proper `RuleSnapshot` type |

### 4. Validation & Error Handling

| # | Severity | File | Line | Finding |
|---|----------|------|------|---------|
| 7 | BUG | `modules/rules/rules.controller.ts` | 78-83, 116-122 | `parseInt(pageSize, 10)` can return NaN without fallback — breaks pagination silently |
| 8 | BUG | `modules/schedules/business-hours.service.ts` | 139 | `time.split(':').map(Number)` has no validation — malformed input produces NaN in Date math |
| 9 | CRITICAL | `modules/account/account.controller.ts` | 30 | Deletion token validation only checks `length < 32` — no character format validation (should be hex from `randomBytes(32).toString('hex')`) |
| 10 | GAP | `modules/notifications/unsubscribe.controller.ts` | 107 | `frequency` field not validated against allowed values before DB storage |

### 5. Configuration & Environment

| # | Severity | File | Line | Finding |
|---|----------|------|------|---------|
| 11 | BUG | `modules/notifications/system-alert.listener.ts` | 97 | `process.env.APP_URL ?? 'https://tinyops.cc'` hardcoded fallback — inconsistent with `appConfig.frontendUrl` used elsewhere |

### 6. Best Practices & Code Quality

| # | Severity | File | Line | Finding |
|---|----------|------|------|---------|
| 12 | BUG | `modules/billing/billing.service.ts` | 311, 450 | Hardcoded `'disabled'` and `'live'` mode strings instead of using enum/constant — schema changes will silently break |
| 13 | BUG | `modules/billing/stripe-webhook.service.ts` | 104-110 | Empty catch on Redis `del()` in dedup — if Redis fails, stale dedup state can cause webhook replay |
| 14 | INCONSISTENCY | `modules/policies/enforcement.service.ts` | 262-289 | "Fail-open" policy evaluation returns `passed: true` on error — contrasts with rules module that fails loudly |

### 7. Security Posture

| # | Severity | File | Line | Finding |
|---|----------|------|------|---------|
| 15 | CRITICAL | `modules/deploy-safety/deploy-safety.service.ts` | 118-128 | Rate limiting fails open on Redis error — allows unlimited rollbacks during Redis outage |
| 16 | CRITICAL | `modules/billing/stripe-webhook.service.ts` | 96-100 | Fallback dedup Map evicts by FIFO without respecting TTL — allows webhook replay outside Stripe's 72-hour retry window |
| 17 | BUG | `modules/webhooks/webhook.service.ts` | 201 | `(rule as any).webhookRateLimit` — type-unsafe rate limit config, can be bypassed with non-numeric data |
| 18 | GAP | `modules/notifications/unsubscribe.controller.ts` | 33-76 | No rate limit on `/api/unsubscribe/:token` — brute-force risk for preference manipulation |

### 8. Async Flow & Runtime Behavior

| # | Severity | File | Line | Finding |
|---|----------|------|------|---------|
| 19 | BUG | `modules/integrations/integrations.service.ts` | 231-315 | Health check state transition uses non-atomic cache read + write — duplicate/missed notifications under concurrency |
| 20 | BUG | `modules/integrations/org-scan.service.ts` | 241-252 | Semaphore `waitForSlot()` never times out — stuck API call blocks entire scan indefinitely |
| 21 | GAP | `modules/rules/rules.service.ts` | 251-294 | `setMode()` commits DB update before scheduler registration — if scheduler fails, inconsistent state |

### 9. Performance & Scalability

| # | Severity | File | Line | Finding |
|---|----------|------|------|---------|
| 22 | CRITICAL | `modules/billing/billing.service.ts` | 318-329 | N+1 sequential UPDATE in loop during subscription deletion (O(n) queries for n rules) |
| 23 | CRITICAL | `modules/billing/billing.service.ts` | 446-457 | N+1 sequential UPDATE in loop during re-enable after payment recovery (O(n) queries) |
| 24 | BUG | `modules/analytics/analytics.service.ts` | 157-181 | `getDashboardSummary()` loads ALL pack rules AND all policies without limit — memory exhaustion on large orgs |
| 25 | BUG | `modules/notifications/usage-limit.processor.ts` | 22-24 | Loads ALL orgs into memory without pagination before processing usage checks |
| 26 | GAP | `modules/policies/policies.service.ts` | 505-526 | `bulkAction()` calls `findById()` per policy in a loop — should batch-fetch |
| 27 | GAP | `modules/pr-health/pr-health-digest.service.ts` | 127-152 | Fetches all org members without limit, sends emails in sequential loop — blocks worker for large orgs |

### 10. Testing Gaps

| # | Severity | File | Line | Finding |
|---|----------|------|------|---------|
| 28 | GAP | `modules/organizations/organizations.service.test.ts` | — | Zero tests for `initiateOrgDeletion`, `cancelOrgDeletion`, `getOrgStats`, `getDeletionStatus` |
| 29 | GAP | `modules/approvals/approvals.service.ts` | 575, 669, 786 | Cron methods `expirePendingApprovals`, `sendExpiryReminders`, `recoverStaleRetries` have no tests |

### 11. Cross-Module Consistency

| # | Severity | File | Line | Finding |
|---|----------|------|------|---------|
| 30 | INCONSISTENCY | Multiple modules | — | Notification error handling: approvals uses `.catch(logger.warn)` (graceful), notifications module throws (fatal) — unpredictable behavior |
| 31 | INCONSISTENCY | `modules/notifications/digest.processor.ts` | 118 vs 295 | `getHourInTimezone()` falls back to UTC on error, `getDateStringInTimezone()` falls back to ISO string — different fallback behaviors |
| 32 | CLEANUP | `modules/webhooks/webhook.service.ts` | 293-296 | Custom `safeCompare()` using HMAC when Node.js `crypto.timingSafeEqual()` exists |

---

## GitHub Issue Sync

### New Issues Created

| # | Title | Severity | Dimensions |
|---|-------|----------|-----------|
| #298 | N+1 sequential DB updates in billing service (downgrade/re-enable loops) | CRITICAL | Performance |
| #299 | Deploy-safety rate limiting fails open on Redis error | CRITICAL | Security |
| #300 | Stripe webhook dedup fallback Map ignores TTL — allows event replay | CRITICAL | Security |
| #301 | Unbounded queries load all records into memory (analytics, usage-limit, pr-health-digest) | BUG | Performance |
| #302 | Integer parsing without NaN validation in controllers (rules, schedules) | BUG | Validation |
| #303 | Input validation and rate limiting gaps across controllers | SECURITY | Validation, Security |
| #304 | Silent failures and hardcoded values in billing/notifications | BUG | Best Practices, Config |
| #305 | Async race conditions and missing timeouts in integrations | BUG | Async Flow |
| #306 | Unsafe type casts for ruleSnapshot and policy conditions | INCONSISTENCY | Schema, Types |
| #307 | Incomplete implementations — Supabase provider, export cancellation, bulk fetch | GAP | Broken/Incomplete |
| #308 | Missing test coverage for critical business logic | GAP | Testing |
| #309 | Cleanup: dead code, redundant implementations, unused queries | CLEANUP | Dead Code |

### Existing Issues Updated

| # | Title | What was added |
|---|-------|----------------|
| #293 | Rules controller missing role guards and pagination bounds | Confirmed additional parseInt NaN issues at lines 78-83, 116-122, 188-195 |

---

## Top Priority Actions

1. **[CRITICAL] Batch billing rule updates** — Replace sequential `for` loops with single `UPDATE ... WHERE id IN (...)` query in `billing.service.ts:318-329` and `446-457`. Risk: subscription cancellation can timeout for orgs with many rules.

2. **[CRITICAL] Fail-closed on Redis rate-limit error** — `deploy-safety.service.ts:126` should throw/return error instead of proceeding without rate limit. An attacker can force unlimited rollbacks during Redis outage.

3. **[CRITICAL] Add TTL check to dedup fallback Map** — `stripe-webhook.service.ts:96-100` evicts by FIFO but doesn't check if entry has expired. Add: `if (Date.now() - this.dedupMap.get(eventId) < TTL_MS)` before considering it processed.

4. **[BUG] Add pagination/limits to bulk-loading queries** — `analytics.service.ts:157-181`, `usage-limit.processor.ts:22-24`, `pr-health-digest.service.ts:127`. All load entire tables into memory.

5. **[BUG] Validate parseInt results** — All controller `parseInt()` calls should add `|| defaultValue` fallback, or use Zod schema coercion with `.pipe(z.number().int().min(1))`.

---

## Areas Not Covered

- Runtime behavior under actual load (only static analysis)
- Third-party API contract changes (Stripe, GitHub, Vercel webhook payloads)
- Frontend consumption of API responses (backend-only audit)
- Infrastructure configuration (Railway, Vercel deployment settings)
- Email delivery reliability (Resend API behavior)
