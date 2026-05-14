## AI Context Summary

**Purpose**: Audit baseline — tracks what was audited, what's fixed, what's accepted, and what's deferred
**Use When**: Running /audit-codebase — read this FIRST to avoid re-reporting known items
**Last Clean Audit**: 2026-05-12
**Last Clean Commit**: d098065c

---

# Audit Baseline

This file prevents audits from re-discovering known issues. Before reporting ANY finding, check if it's listed here.

## Instructions for /audit-codebase

1. **Read this file before reporting findings**
2. **Skip anything in "Tracked Issues"** — these are already in GitHub issues
3. **Skip anything in "Accepted Patterns"** — these are intentional
4. **Only report NEW findings** that aren't covered here or in existing GitHub issues
5. **After an issue is fixed and merged**, move it from "Tracked Issues" to "Resolved" with the fix commit hash

---

## Tracked Issues (Do Not Re-Report)

These are open GitHub issues from audit findings. They will be fixed. Do not create duplicates.

| Issue | Title | Status |
|-------|-------|--------|
| #289 | JWT verification missing algorithm specification | Fixed (verified 2026-05-12) |
| #293 | Rules controller missing role guards and pagination bounds | Open |
| #298 | N+1 sequential DB updates in billing service | Open |
| #299 | Deploy-safety rate limiting fails open on Redis error | Fixed (feature/issue-299) |
| #300 | Stripe webhook dedup fallback ignores TTL | Fixed (uses BoundedMap) |
| #301 | Unbounded queries load all records into memory | Open |
| #302 | Integer parsing without NaN validation in controllers | Open |
| #303 | Input validation and rate limiting gaps | Open |
| #304 | Silent failures and hardcoded values in billing/notifications | Open |
| #305 | Async race conditions and missing timeouts in integrations | Open |
| #306 | Unsafe type casts for ruleSnapshot and policy conditions | Open |
| #307 | Incomplete implementations (Supabase, export, bulk fetch) | Open |
| #308 | Missing test coverage for critical business logic | Open |
| #309 | Cleanup: dead code, redundant implementations, unused queries | Open |
| #330 | team_updates notifications silently dropped from daily digest | Open |
| #331 | GET endpoint mutates notification preferences (link prefetch risk) | Open |
| #332 | repo.open_prs check always returns 0 or 1 instead of actual count | Open |
| #333 | Policy webhook rate limiter fails open on Redis connection error | Open |
| #334 | Stripe webhook uses customer ID as org ID for last-processed tracking | Open |
| #335 | Public endpoints missing rate limiting (resend, transfer-undo, integrations) | Open |
| #336 | Unbounded queries across multiple modules (QR-002) | Open |
| #337 | Sequential DB operations in loops (QR-001/QR-015) | Open |
| #338 | Missing timeout guards on polling/while loops (QR-010) | Open |
| #339 | Fire-and-forget operations swallowing errors without logging (QR-009) | Open |
| #340 | Notification updatePreference ignores audit trail options parameter | Open |
| #341 | DB commit precedes fallible side-effects in billing/org deletion (QR-011) | Open |
| #342 | Missing test coverage for export module and critical services | Open |
| #343 | process.env used directly instead of centralized appConfig (QR-013) | Open |
| #344 | Dead code, unused exports, and minor inconsistencies | Open |
| #345 | JWT guard fails open on DB error — revoked sessions remain valid | Open |
| #361 | ReDoS vulnerability in user-supplied glob patterns (condition.service.ts) | Open |
| #362 | Policy conditions fail OPEN when data is unavailable | Open |
| #363 | Encrypted credentials returned in integration connect response | Open |
| #364 | IDOR in billing reconciliation — cross-tenant data leak and mutation | Open |
| #365 | Deletion purge does not clean up R2 storage objects (GDPR gap) | Open |
| #366 | Multiple async/race condition bugs in rules, schedules, notifications | Open |
| #367 | Missing input validation and role guards across multiple endpoints | Open |
| #368 | Unbounded queries, SELECT *, and performance issues across backend | Open |
| #369 | Missing test coverage for critical backend services and workers | Open |
| #370 | Cross-module consistency issues and dead code | Open |
| #371 | Remaining functional bugs and gaps found in deep audit | Open |
| #384 | Session cleanup, billing transactions, and fire-and-forget logging violations | Open |
| #385 | Async race conditions and resource leaks in rules, pr-health, integrations | Open |
| #386 | Validation gaps and security findings across auth, rules, notifications | Open |
| #387 | Unbounded queries and performance issues in analytics, webhooks, pr-health | Open |
| #388 | Consistency issues: type safety, hardcoded strings, config patterns | Open |
| #389 | Missing user notifications and observability for critical failures | Open |
| #390 | Testing gaps for critical business logic paths | Open |
| #398 | Restored rules not re-registered with scheduler after plan upgrade | Open |
| #399 | Critical logic errors in billing dunning, account deletion, and deploy-safety | Open |
| #400 | Unbounded in-memory caches across 5 services (memory leak) | Open |
| #401 | Input validation gaps: ILIKE injection, unvalidated arrays, markdown injection | Open |
| #402 | Unbounded queries and performance issues (QR-002 violations) | Open |
| #403 | Type divergences, hardcoded strings, and missing shared constants | Open |
| #410 | Fire-and-forget promises missing .catch() in pr-health and notification paths | Open |
| #411 | parseInt without NaN validation in stripe-webhook and approvals (QR-003) | Open |
| #412 | Unbounded in-memory Sets in pr-health block operations permanently on crash | Open |
| #413 | Notification suppression cache fails OPEN when full — blocks notifications | Open |
| #414 | Unsafe JSONB type casts without runtime validation (QR-004) | Open |
| #415 | Hardcoded timeouts, queue names, and cron patterns not in centralized config (QR-013) | Open |
| #416 | PR Health digest missing global wall-clock timeout | Open |
| #417 | Cross-module patterns: duplicated logic, inconsistent logging, missing constants | Open |
| #428 | Logic bugs: incorrect uptime calc, health defaults, Redis parse crash, freeze-window gap | Open |
| #429 | Concurrency: TOCTOU race, SIGTERM hang, permanent idempotency, startup failure | Open |
| #430 | Input validation: Invalid Date to DB, negative limits, NaN comparisons, unresolved templates | Open |
| #431 | Sequential operations without deadline/parallelization across 6 services | Open |
| #432 | Rate limiting and caching gaps that fail open in multi-instance deployments | Open |
| #433 | JSONB access without validation, fire-and-forget at wrong log level, info disclosure | Open |
| #434 | Remaining architectural gaps: config inconsistency, state-store race, scheduling pollution | Open |
| #441 | Broken interactions: dead buttons, missing confirmations, wrong routes (frontend) | Open |
| #442 | React hydration mismatches, missing Suspense boundaries, SVG ID collisions | Open |
| #443 | Silent error swallowing and missing user feedback across settings/dashboard | Open |
| #444 | Stale data after integration connect/disconnect and missing revalidation | Open |
| #445 | UX issues: missing feedback, broken layouts, stale states | Open |
| #446 | Security and validation gaps in auth flows and token handling | Open |
| #447 | Design system violations, type safety, and cross-module patterns (frontend) | Open |
| #448 | Performance issues and missing test coverage in frontend | Open |
| #497 | Suggestions page: unhandled API errors cause silent data loss on accept/dismiss/snooze | Open |
| #498 | Async flow: polling leaks, timer cleanup, and race conditions across dashboard | Open |
| #499 | localStorage hydration mismatch and inconsistent safe-storage usage | Open |
| #500 | Missing user feedback, loading states, and error recovery across frontend | Open |
| #501 | Validation gaps: input bounds, double-submit, and form handling | Open |
| #502 | Frontend cross-module patterns: error handling, loading states, timer management | Open |
| #503 | Performance and caching gaps: missing HTTP cache headers, aggressive polling | Open |
| #504 | Dead code, stale TODOs, and minor code quality findings | Open |

---

## Accepted Patterns (Intentional — Do Not Flag)

These look like findings but are intentional design decisions:

| Pattern | Location | Reason |
|---------|----------|--------|
| `catch { }` in notification send within approvals | `approvals.service.ts` | Intentional graceful degradation — approval flow must succeed even if notification fails |
| Supabase provider placeholder checks | `supabase.provider.ts:45-48` | Tracked in #307 — waiting for Supabase Management API access |
| Hardcoded 20-hour digest cooldown | `pr-health-digest.service.ts:64` | Product decision — prevents spam; will be configurable post-launch |
| Cron at 9 AM UTC without timezone config | `pr-health-digest.scheduler.ts:19` | Accepted for MVP — timezone awareness is a deferred feature |
| Fire-and-forget for non-critical notifications | Various | Pattern accepted IF `.catch()` logs at error level (per QR-009) |

---

## Resolved (Fixed — For Historical Record)

| Issue | Fix Commit | Date |
|-------|-----------|------|
| Deploy-safety rate limiting fails open on Redis error (#299) | feature/issue-299 | 2026-05-05 |
| TOCTOU race conditions (billing, PR health, org slug, export) | `31d25236` | 2026-05-04 |
| Freeze window auth + audit trail | `43b50dd3` | 2026-05-04 |
| Business hours midnight-crossing logic | `5e8be306` | 2026-05-03 |
| Approval retry race condition | `77b0aea7` | 2026-05-03 |
| Protection score broken links | `7b4bf2d7` | 2026-05-04 |

---

## How to Update This File

### When an issue is fixed:
1. Move it from "Tracked Issues" to "Resolved" with commit hash and date
2. If the fix introduced a quality rule, add it to `docs/context/quality-rules.md`

### When a new audit finding is intentionally deferred:
1. Create a GitHub issue
2. Add it to "Tracked Issues"

### When a pattern is accepted as intentional:
1. Add it to "Accepted Patterns" with the reason
2. This prevents future audits from flagging it

### When running a new audit:
1. Update "Last Clean Commit" after fixing all findings from that audit
2. Remove any "Tracked Issues" that were resolved between audits
