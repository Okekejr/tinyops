## AI Context Summary

**Purpose**: Codebase audit findings and GitHub issue sync
**Use When**: Reviewing project health, planning sprints, tracking technical debt
**Audit Depth**: deep
**Audit Date**: 2026-05-12

---

# Codebase Audit Report

**Date**: 2026-05-12
**Auditor**: Claude (audit-codebase skill)
**Depth**: deep
**Scope**: Backend only — all 23 modules + common + workers
**Git Commit**: dadb3808
**Branch**: fix/issue-417

## Executive Summary

- **Total findings**: 33
- **Critical**: 0 | **Bug**: 10 | **Gap**: 19 | **Inconsistency**: 3 | **Cleanup**: 1
- **New issues created**: 7
- **Existing issues updated**: 0
- **Overall health**: NEEDS ATTENTION

The codebase has matured significantly since the last audit (47 tracked issues). Most critical security vulnerabilities are already tracked. This audit found a new class of **operational reliability** issues: multi-instance rate limiting failures, SIGTERM handling gaps, and sequential operations without deadlines that compound under load.

## Findings by Dimension

### 1. Broken & Incomplete Implementations

None found (new).

### 2. Dead Code & Unused Exports

None found (new).

### 3. Frontend ↔ Backend Wiring Gaps

Not applicable (backend-only audit).

### 4. Schema & Type Consistency

| File | Finding | Severity |
|------|---------|----------|
| `billing.service.ts:245` | Redis-cached `rulesRestored` parsed without shape validation | INCONSISTENCY |
| `billing.service.ts:252-254` | `JSON.parse` without try/catch crashes billing endpoint | BUG |
| `pr-health.service.ts:1184` | conditionConfig JSONB bypasses `parseConditionConfig()` | GAP |
| `policy-webhook.service.ts:501` | alertConfig JSONB spread without schema validation | GAP |
| `notifications.service.ts:909` | parseInt regex conflates "no match" with "0 items" | BUG |

### 5. Validation & Error Handling

| File | Finding | Severity |
|------|---------|----------|
| `account.controller.ts:67-69` | Invalid Date passed to DB query without validation | GAP |
| `notifications.controller.ts:326-327` | Negative limit passes to DB | BUG |
| `approvals.controller.ts:43` | Status query param not validated against enum | GAP |
| `condition.service.ts:136-137` | NaN comparison silently fails (QR-014) | GAP |

### 6. Configuration & Environment

| File | Finding | Severity |
|------|---------|----------|
| `app-config.ts:46-127` | Inconsistent env var access: some throw, some return undefined | INCONSISTENCY |
| `pr-health-digest.service.ts:420` | Hardcoded 600_000 diverges from TIMEOUTS constant | INCONSISTENCY |
| `redis-state-store.ts:51-56` | Fallback deleted on Redis null prematurely | GAP |

### 7. Best Practices & Code Quality

| File | Finding | Severity |
|------|---------|----------|
| `integrations.controller.ts:191-276` | Controller directly calls getDb() for complex queries | CLEANUP |
| `enforcement.service.ts:102-105` | Colon-separator in composite key breaks if name contains colon | GAP |
| `worker-main.ts:225-226` | Execution row created before schedule guard = unnecessary rows | GAP |

### 8. Security Posture

| File | Finding | Severity |
|------|---------|----------|
| `action.service.ts:34` | Template path traversal via `__proto__` | GAP |
| `unsubscribe.controller.ts:38` | Full preference list exposed via 1-year token | GAP |

### 9. UX Logic & User Flows

| File | Finding | Severity |
|------|---------|----------|
| `worker-main.ts:150-151` | Unresolved {{...}} templates shown to end users | BUG |
| `integrations.controller.ts:275` | lastIncidentAt may return recovery timestamp | BUG |
| `integrations.service.ts:710` | Never-checked integrations defaulted to healthy (QR-014) | BUG |

### 10. Async Flow & Runtime Behavior

| File | Finding | Severity |
|------|---------|----------|
| `billing-reconciliation.cron.ts:29-35` | 200 sequential Stripe calls with no deadline | GAP |
| `dunning-verification.cron.ts:55` | 100 orgs with no elapsed-time escape | GAP |
| `enforcement-gap.service.ts:229` | N+1 DB queries with no deadline | GAP |
| `integrations.service.ts:267-280` | executeAction has no timeout (fetchData does) | GAP |
| `pr-health.service.ts:393-407` | Force-cancel latency up to 30s in scan-wait phase | GAP |
| `executor.service.ts:353-379` | TOCTOU race: check and disable not atomic | BUG |
| `worker-main.ts:603-611` | SIGTERM hangs without forced timeout | BUG |
| `main.ts:45-55` | Redis failure permanently disables scheduling | GAP |
| `webhook.service.ts:247-260` | Idempotency check has no time bound (QR-006) | BUG |

### 11. Performance & Scalability

| File | Finding | Severity |
|------|---------|----------|
| `policy-evaluation-queue.service.ts:71-99` | Sequential per-delivery DB query (QR-001/QR-015) | GAP |
| `rules.service.ts:84-98` | auditBrokenRules sequential register+update for 200 rules | GAP |
| `deletion-purge.processor.ts:228-232` | R2 deleteObject sequential with no timeout | GAP |
| `worker-main.ts:553` | Unbounded DELETE on high-volume table | GAP |

### 12. Testing Gaps (deep only)

No NEW testing gaps found beyond #308, #342, #369, #390.

### 13. Cross-Module Consistency (deep only)

| File | Finding | Severity |
|------|---------|----------|
| `policies.controller.ts:36-51` | In-memory rate limit fails open in multi-instance | GAP |
| `notifications.controller.ts:109` | In-memory rate limit fails open in multi-instance | GAP |
| `main.ts:38` | Anonymous bucket shared across all public endpoints | GAP |
| `executor.service.ts:308-309` | orgPlanCache never proactively purged | GAP |

## GitHub Issue Sync

### New Issues Created

| # | Title | Severity | Dimension |
|---|-------|----------|-----------|
| #428 | Logic bugs: incorrect uptime calc, health defaults, Redis parse crash | BUG | 4, 9 |
| #429 | Concurrency: TOCTOU race, SIGTERM hang, permanent idempotency | BUG | 10 |
| #430 | Input validation: Invalid Date, negative limits, NaN comparisons | BUG | 5 |
| #431 | Sequential operations without deadline across 6 services | GAP | 10, 11 |
| #432 | Rate limiting fails open in multi-instance deployments | GAP | 13 |
| #433 | JSONB access, fire-and-forget logging, info disclosure | GAP | 4, 8 |
| #434 | Architectural gaps: config, state-store, scheduling pollution | GAP | 6, 7 |

### Existing Issues Updated

None — all findings are new.

## Top Priority Actions

1. **#429 — SIGTERM handler and Redis startup failure** — Worker processes can hang forever on shutdown or permanently lose scheduling. Simple fix (add forced timeout, reconnection logic) with high impact.

2. **#428 — Uptime calculation bug** — Users currently see incorrect reliability metrics. The fix is a one-line formula change but affects displayed data credibility.

3. **#430 — Invalid Date passed to DB** — Any user can trigger a 500 on the audit log endpoint with a malformed query param. Simple validation fix.

4. **#432 — Multi-instance rate limiting** — Critical for production scaling. The per-instance Maps provide no protection once >1 replica is running.

5. **#429 — Idempotency without TTL** — Webhook senders that reuse request-ids (allowed by spec) will be permanently rejected, causing missed events.

## Areas Not Covered

- Runtime behavior under actual load (would need integration testing)
- Third-party API contract changes (Stripe, GitHub, Vercel, Slack)
- Database migration correctness (schema matches live DB)
- Frontend interactions with these backend findings
- Network-level security (TLS config, DNS, CDN)
