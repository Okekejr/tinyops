## AI Context Summary

**Purpose**: Deep backend audit findings and GitHub issue sync
**Use When**: Reviewing project health, planning sprints, tracking technical debt
**Audit Depth**: deep
**Audit Date**: 2026-05-12

---

# Codebase Audit Report

**Date**: 2026-05-12
**Auditor**: Claude (audit-codebase skill)
**Depth**: deep
**Scope**: Backend only — all 23 modules, common/ directory, shared packages
**Git Commit**: d098065c
**Branch**: feature/issue-399

## Executive Summary

- **Total findings**: 14
- **Critical**: 1 (IDOR regression) | **Bug**: 5 | **Gap**: 5 | **Inconsistency**: 3 | **Cleanup**: 0
- **New issues created**: 7
- **Existing issues updated**: 1 (#364)
- **Overall health**: NEEDS ATTENTION — one critical IDOR regression, several QR-rule violations in newly-landed code

## Findings by Dimension

### 1. Broken & Incomplete Implementations

None found (recent fixes in #398-403 addressed prior findings).

### 2. Dead Code & Unused Exports

None found (cleaned up in #344, #370).

### 3. Frontend ↔ Backend Wiring

Not in scope (backend-only audit).

### 4. Schema & Type Consistency

| # | Finding | File | Line | Severity |
|---|---------|------|------|----------|
| 1 | Unsafe JSONB casts without validation across engine, analytics, policies, pr-health | Multiple (5+ files) | Various | GAP |

### 5. Validation & Error Handling

| # | Finding | File | Line | Severity |
|---|---------|------|------|----------|
| 2 | parseInt without NaN validation (QR-003) | stripe-webhook.service.ts | 282, 293 | BUG |
| 3 | parseInt without radix or NaN check | approvals.service.ts | 879 | BUG |

### 6. Configuration & Environment

| # | Finding | File | Line | Severity |
|---|---------|------|------|----------|
| 4 | Hardcoded timeouts, queue names, cron patterns (QR-013) | Multiple (10+ locations) | Various | GAP |

### 7. Best Practices & Code Quality

| # | Finding | File | Line | Severity |
|---|---------|------|------|----------|
| 5 | Duplicated Stripe metadata extraction logic | stripe-webhook.service.ts | 143-150, 219-223 | INCONSISTENCY |
| 6 | Duplicated Redis Lua INCR scripts across throttle guards | guards/*.ts | Various | INCONSISTENCY |

### 8. Security Posture

| # | Finding | File | Line | Severity |
|---|---------|------|------|----------|
| 7 | IDOR regression: getReconciliationStatus has no orgId validation | billing.service.ts | 929-931 | CRITICAL |

### 9. UX Logic & User Flows

Not in scope (backend-only audit).

### 10. Async Flow & Runtime Behavior

| # | Finding | File | Line | Severity |
|---|---------|------|------|----------|
| 8 | Fire-and-forget .then() chain missing .catch() in pr-health progress (QR-009) | pr-health.service.ts | 319-324 | BUG |
| 9 | Unbounded Sets block operations permanently if process crashes | pr-health.service.ts | 74-75 | BUG |

### 11. Performance & Scalability

| # | Finding | File | Line | Severity |
|---|---------|------|------|----------|
| 10 | PR Health digest has no global wall-clock timeout — can run indefinitely | pr-health-digest.service.ts | 76-99 | BUG |

### 12. Testing Gaps (deep only)

No new findings beyond those tracked in #342, #369, #390.

### 13. Cross-Module Consistency (deep only)

| # | Finding | File | Line | Severity |
|---|---------|------|------|----------|
| 11 | Inconsistent logging patterns across throttle guards | guards/*.ts | Various | INCONSISTENCY |
| 12 | TIME_MS constants defined but not used in existing hardcoded calculations | Multiple | Various | GAP |
| 13 | Notification suppression cache fails OPEN when full (inverted behavior) | suppression.service.ts | 68-72 | BUG |
| 14 | Custom UUID regex in override-schema when z.string().uuid() available | override-schema.ts | 3-4 | GAP |

## GitHub Issue Sync

### New Issues Created
| # | Title | Severity | Dimension |
|---|-------|----------|-----------|
| #410 | Fire-and-forget promises missing .catch() in pr-health and notification paths | BUG | 10 |
| #411 | parseInt without NaN validation in stripe-webhook and approvals (QR-003) | BUG | 5 |
| #412 | Unbounded in-memory Sets in pr-health block operations permanently on crash | BUG | 10 |
| #413 | Notification suppression cache fails OPEN when full — blocks notifications | BUG | 13 |
| #414 | Unsafe JSONB type casts without runtime validation (QR-004) | GAP | 4 |
| #415 | Hardcoded timeouts, queue names, and cron patterns not in centralized config | GAP | 6 |
| #416 | PR Health digest missing global wall-clock timeout | BUG | 11 |
| #417 | Cross-module patterns: duplicated logic, inconsistent logging, missing constants | INCONSISTENCY | 13 |

### Existing Issues Updated
| # | Title | What was added |
|---|-------|----------------|
| #364 | IDOR in billing reconciliation | Comment: getReconciliationStatus endpoint still unpatched after original fix |

### Issues Verified as Fixed Since Last Audit
| # | Title | Status |
|---|-------|--------|
| #289 | JWT verification missing algorithm specification | Fixed |
| #300 | Stripe webhook dedup fallback ignores TTL | Fixed (uses BoundedMap) |
| #345 | JWT guard fails open on DB error | Fixed |
| #400 | Unbounded in-memory caches | Fixed (BoundedMap) |
| #403 | Type divergences, hardcoded strings | Fixed (shared constants) |

## Top Priority Actions

1. **Fix IDOR in `getReconciliationStatus()`** (#364 regression) — Add orgId parameter and validate caller's org matches job's org before returning. Critical security fix.
2. **Add `.catch()` to pr-health progress chain** (#410) — Line 319 silently swallows Redis failures, leaving progress bar frozen.
3. **Fix suppression cache fail-open behavior** (#413) — When full, return `false` (allow notifications) not `true` (block them). Currently silently drops all notifications under sustained load.
4. **Add wall-clock timeout to digest processor** (#416) — Prevents runaway 8+ hour execution from blocking other scheduled jobs.
5. **Fix parseInt NaN propagation** (#411) — Add `Number.isNaN()` checks to prevent garbage dates reaching clients.

## Areas Not Covered

- Frontend components and pages (backend-only scope)
- E2E test execution
- Runtime behavior under load (would need load testing)
- Third-party API contract changes (Stripe, GitHub, Vercel)
- Database index coverage (schema-level, not code-level)
