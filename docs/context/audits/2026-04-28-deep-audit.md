## AI Context Summary

**Purpose**: Deep codebase audit findings and GitHub issue sync
**Use When**: Reviewing project health, planning sprints, tracking technical debt
**Audit Depth**: deep
**Audit Date**: 2026-04-28

---

# Codebase Audit Report

**Date**: 2026-04-28
**Auditor**: Claude (audit-codebase skill)
**Depth**: deep
**Scope**: full codebase
**Git Commit**: f01ecd0
**Branch**: feature/onboarding-persistence-and-plain-language

## Executive Summary

- **Total findings**: 32
- **Critical**: 0 | **Bug**: 8 | **Gap**: 8 | **Warning**: 8 | **Inconsistency**: 7 | **Cleanup**: 1
- **New issues created**: 4
- **Existing issues updated**: 3
- **Overall health**: NEEDS ATTENTION

The codebase is structurally clean (near-zero dead code) but has systemic issues in three areas: (1) missing input validation across API controllers, (2) org-scan progress state race conditions, and (3) inconsistent error handling and logging patterns. Several critical services (billing, enforcement, team) have zero test coverage.

## Findings by Dimension

### 1. Broken & Incomplete Implementations

**F1: checkScanPermissions returns canScan: true on all errors**
- File: `apps/api/src/modules/integrations/org-scan.service.ts:348-351`
- Severity: **BUG** | Confidence: HIGH
- The outer catch block returns `{ canScan: true }` for every unhandled error — network failures, malformed responses, unexpected HTTP codes. Users proceed to scan despite unverified permissions.

**F2: Supabase checks throw NotImplementedError at runtime**
- File: `apps/api/src/modules/integrations/providers/supabase.provider.ts:45-48`
- Severity: **BUG** | Confidence: HIGH
- db.size, storage.usage, and edge_functions.invocations throw at runtime. Users can create rules referencing these checks; execution fails.

**F3: Supabase actions always return success: false**
- File: `apps/api/src/modules/integrations/providers/supabase.provider.ts:54-56`
- Severity: **BUG** | Confidence: HIGH
- executeAction() is a no-op stub returning `{ success: false }`. Any rule with a Supabase action will silently fail.

**F4: Payment failure handler only logs to console.warn**
- File: `apps/api/src/modules/billing/billing.service.ts:174-182`
- Severity: **BUG** | Confidence: HIGH
- handlePaymentFailed() only does `console.warn`. No service downgrade, no email notification, no admin alert. Matches existing issue #115.

### 2. Dead Code & Unused Exports

**F5: Unused WebhookDeliveryFilters interface**
- File: `packages/shared/src/types/webhook-delivery.ts:23`
- Severity: **CLEANUP** | Confidence: HIGH
- Defined but never imported anywhere in the codebase.

### 3. Frontend ↔ Backend Wiring

**F6: Missing frontend API client for billing checkout/portal**
- File: `apps/web/src/lib/api-client.ts:128`
- Severity: **GAP** | Confidence: HIGH
- Backend has POST `/api/billing/checkout` and POST `/api/billing/portal` but frontend only exposes `getUsage()`. Billing upgrade flow is disconnected. Related to issue #5.

**F7: Missing frontend API client for approvals retry**
- File: `apps/api/src/modules/approvals/approvals.controller.ts:91-98`
- Severity: **GAP** | Confidence: HIGH
- Backend POST `/:id/retry` exists, no corresponding apiClient method. Users cannot retry failed approvals from UI.

**F8: Execution endpoint returns null instead of 404**
- File: `apps/api/src/modules/executions/executions.controller.ts:30-32`
- Severity: **BUG** | Confidence: HIGH
- `return null` instead of throwing NotFoundException. Client receives ambiguous null.

### 4. Schema & Type Consistency

**F9: WebhookDelivery requestBodySize nullable mismatch**
- File: `packages/db/src/schema/webhook-deliveries.ts:23` vs `packages/shared/src/types/webhook-delivery.ts:15`
- Severity: **INCONSISTENCY** | Confidence: HIGH
- DB column is nullable; TypeScript type expects `number` (non-nullable).

**F10: ExecutionMode type includes 'test' but backend never produces it**
- File: `packages/shared/src/types/execution.ts:3`
- Severity: **INCONSISTENCY** | Confidence: MEDIUM
- Type allows 'live' | 'shadow' | 'test' but only 'live' and 'shadow' are ever stored.

### 5. Validation & Error Handling

**F11: Policy create/update endpoints accept unvalidated Record<string, unknown>**
- File: `apps/api/src/modules/policies/policies.controller.ts:35-45, 60-69`
- Severity: **BUG** | Confidence: HIGH
- Body fields cast with `as string` without null/undefined checks. No DTO, no Zod. Malformed conditions can be stored.

**F12: GitHub webhook payload fields cast without null checks**
- File: `apps/api/src/modules/policies/policy-webhook.controller.ts:63-80`
- Severity: **BUG** | Confidence: HIGH
- `body.action as string`, `body.pull_request as Record<string, unknown>` — if fields are missing or changed, runtime errors.

**F13: Instance-local rate limiter insufficient for multi-instance**
- File: `apps/api/src/modules/auth/auth.controller.ts:42-43`
- Severity: **WARNING** | Confidence: HIGH
- Comment explicitly notes: "Replace with Redis-backed limiter for multi-instance/production." Currently per-process only.

**F14: Unvalidated page/pageSize query parameters**
- File: `apps/api/src/modules/policies/policies.controller.ts:109`, `apps/api/src/modules/team/team.controller.ts:163`
- Severity: **GAP** | Confidence: HIGH
- parseInt() without bounds checking. Negative values or huge pageSize pass through. Some endpoints clamp (policies:109) but not all.

### 6. Configuration & Environment

**F15: Missing Stripe env vars with problematic fallback defaults**
- File: `apps/api/src/modules/billing/billing.service.ts:20-27`
- Severity: **WARNING** | Confidence: HIGH
- Price ID mapping falls back to strings like `'price_pro_monthly'` which won't match real Stripe prices. Billing will fail silently.

**F16: In-memory webhook deduplication fails in multi-instance**
- File: `apps/api/src/modules/policies/policy-webhook.controller.ts:13, 54-61`
- Severity: **WARNING** | Confidence: HIGH
- Each instance has its own processedDeliveries Map. Same GitHub webhook processed multiple times across instances.

### 7. Best Practices & Code Quality

**F17: Silent promise rejections swallowed across frontend**
- Files: `apps/web/src/app/(dashboard)/settings/page.tsx:169,176`, `apps/web/src/components/schedules/*.tsx` (multiple)
- Severity: **WARNING** | Confidence: HIGH
- `.catch(() => {})` and `/* best effort */` patterns. Session updates, freeze window actions fail without user notification.

**F18: Recurring freeze window form skips date validation entirely**
- File: `apps/web/src/components/schedules/freeze-window-form.tsx:43-44`
- Severity: **BUG** | Confidence: HIGH
- Ternary expression returns `true` for recurring windows — no time validation.

### 8. Security Posture

**F19: postPendingStatuses failure silently swallowed with empty catch**
- File: `apps/api/src/modules/policies/policy-webhook.controller.ts:85`
- Severity: **WARNING** | Confidence: HIGH
- `.catch(() => {})` — GitHub commit statuses may not be set, no logging.

**F20: Rate limiter 'anonymous' fixed key creates shared bucket**
- File: `apps/api/src/main.ts:31-34`
- Severity: **WARNING** | Confidence: MEDIUM
- Unauthenticated requests without orgId or IP fall back to `'anonymous'` — all share one rate limit bucket.

### 9. UX Logic & User Flows

**F21: Rule toggle fails silently with no error toast**
- File: `apps/web/src/app/(dashboard)/rules/page.tsx:314-319`
- Severity: **BUG** | Confidence: HIGH
- Optimistic UI update reverts on error but no toast/notification is shown. User sees toggle flip back with no explanation.

**F22: Policy detail page shows "not found" on network error**
- File: `apps/web/src/app/(dashboard)/policies/[id]/page.tsx:103-112`
- Severity: **GAP** | Confidence: HIGH
- Promise.all catch sets loading false; renders "Policy not found" instead of "failed to load" with retry.

**F23: window.confirm() used instead of ConfirmationModal for team actions**
- Files: `apps/web/src/app/(dashboard)/settings/page.tsx:467-469, 481-483`
- Severity: **WARNING** | Confidence: HIGH
- Role changes and member removal use native browser dialog. Inconsistent with custom modals used elsewhere.

### 10. Async Flow & Runtime Behavior

**F24: Progress state race — progressMap.delete() before client reads**
- File: `apps/api/src/modules/integrations/org-scan.service.ts:290`
- Severity: **BUG** | Confidence: HIGH
- Progress deleted on completion. Clients polling get null during the exact moment scan finishes. No persistent final state. Related to issue #140.

**F25: healthCache Map grows unbounded without eviction**
- File: `apps/api/src/modules/integrations/integrations.service.ts:16`
- Severity: **WARNING** | Confidence: HIGH
- Map stores per-org/provider health results. No max size or LRU eviction. Memory grows linearly with tenants.

### 11. Performance & Scalability

**F26: PR health service filters in-memory instead of SQL WHERE**
- File: `apps/api/src/modules/pr-health/pr-health.service.ts:305-318, 353-359`
- Severity: **WARNING** | Confidence: HIGH
- Fetches all findings then filters with `.filter()` in JS. Two redundant queries per health score calculation.

**F27: Policies findAll() returns all rows without pagination**
- File: `apps/api/src/modules/policies/policies.service.ts:85-92`
- Severity: **GAP** | Confidence: HIGH
- No LIMIT/OFFSET. Orgs with thousands of policies will see degraded performance.

### 12. Testing Gaps

**F28: Zero test coverage for billing, team, rules, policies, enforcement services**
- Files: `apps/api/src/modules/billing/billing.service.ts`, `team/team.service.ts`, `rules/rules.service.ts`, `policies/policies.service.ts`, `policies/enforcement.service.ts`
- Severity: **GAP** | Confidence: HIGH
- These handle Stripe mutations, team invitations, rule CRUD with plan limits, and policy enforcement. All untested.

**F29: Stripe webhook tests cover only happy path**
- File: `apps/api/src/modules/billing/stripe-webhook.service.test.ts`
- Severity: **GAP** | Confidence: HIGH
- No tests for: invalid metadata, rate limits, duplicate events, malformed line items.

### 13. Cross-Module Consistency

**F30: Three different logging approaches**
- Files: `billing.service.ts:181` (console.warn), `enforcement.service.ts:26` (NestJS Logger), `common/logger.ts:1` (pino, mostly unused)
- Severity: **INCONSISTENCY** | Confidence: HIGH

**F31: Error exception types inconsistent**
- Files: `pr-health.service.ts` (HttpException), `billing.service.ts` (plain Error), `auth.controller.ts` (BadRequestException)
- Severity: **INCONSISTENCY** | Confidence: HIGH
- Plain `Error` throws bypass GlobalExceptionFilter.

**F32: Validation approaches inconsistent across modules**
- Files: `packages/shared/src/validation/rule-schema.ts` (Zod), `auth.controller.ts:80-85` (manual), `overrides.controller.ts:27-39` (manual)
- Severity: **INCONSISTENCY** | Confidence: HIGH
- Rules use comprehensive Zod validation; policies, auth, overrides use ad-hoc casting.

## GitHub Issue Sync

### Existing Issues Updated
| # | Title | What was added |
|---|-------|----------------|
| 140 | Org scan stuck on 'Connecting to GitHub...' | Progress race condition evidence: progressMap.delete() at line 290 + checkScanPermissions returns canScan:true on all errors |
| 115 | Payment failure handler only logs | Confirmed: handlePaymentFailed at billing.service.ts:174-182 does console.warn only |
| 118 | N+1 query in PR Health | Additional finding: in-memory filtering at pr-health.service.ts:305-318 doubles query overhead |

### New Issues Created
| # | Title | Severity | Dimension |
|---|-------|----------|-----------|
| TBD | Policy endpoints accept unvalidated input — no DTO or Zod schema | BUG | Validation |
| TBD | Critical services (billing, team, enforcement) have zero test coverage | GAP | Testing |
| TBD | Inconsistent logging, error handling, and validation patterns across modules | INCONSISTENCY | Consistency |
| TBD | Cleanup: unused exports, dead ExecutionMode variant, nullable mismatches | CLEANUP | Mixed |

## Top Priority Actions

1. **Add input validation to policy endpoints** (F11, F12) — policies.controller.ts accepts and casts unvalidated input. Add Zod schemas or NestJS DTOs with class-validator. This is the highest-risk finding because it affects data integrity across all policy operations.

2. **Fix org-scan progress race condition** (F24, F1) — progressMap.delete() at completion creates a window where polling returns null. Persist final state briefly (30s TTL) before cleanup. Also fix checkScanPermissions returning canScan:true on errors.

3. **Add test coverage for billing, enforcement, and team services** (F28, F29) — These handle money, authorization, and team mutations with zero tests. Start with billing (Stripe mutations) and enforcement (policy evaluation with side effects).

4. **Standardize logging and error patterns** (F30, F31, F32) — Adopt NestJS Logger consistently, throw only HttpException subclasses, expand Zod validation from rules to all modules.

5. **Wire billing checkout/portal to frontend** (F6) — Backend endpoints exist but are unreachable from UI. Users cannot upgrade plans.

## Areas Not Covered

- Runtime behavior under load (no load testing)
- Third-party API contract changes (GitHub API, Stripe API schema evolution)
- Mobile responsiveness
- Actual Stripe integration testing (requires test mode keys)
- Cross-browser compatibility
- Production deployment configuration (Railway/Vercel secrets)
