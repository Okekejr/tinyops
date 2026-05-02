## AI Context Summary

**Purpose**: Audit of issue #209 implementation plan against the actual codebase
**Use When**: Before implementing the Redis state migration
**Audit Depth**: deep (focused on plan correctness)
**Audit Date**: 2026-05-02

---

# Implementation Plan Audit Report

**Date**: 2026-05-02
**Auditor**: Claude (audit-codebase skill)
**Depth**: deep (focused)
**Scope**: Implementation plan at `docs/projects/redis-state-migration/implementation-plan.md` vs. actual codebase
**Git Commit**: f16c7a1
**Branch**: feature/issue-209-redis-state-migration

## Executive Summary

- **Total findings**: 12 (across 5 parallel audit agents)
- **Real issues requiring plan updates**: 4
- **False positives / out-of-scope**: 8
- **Plan updates applied**: 4
- **New issues created**: 0
- **Overall assessment**: PLAN IS SOUND — correctly identifies the core problem, proposes a well-architected solution, and the 4 findings found during audit have been incorporated

## Findings

### Fixed During Audit (4)

1. **`enforceSwitchCooldown()` async migration missed** (BUG, HIGH confidence)
   - **File**: `pr-health.service.ts:67-89`
   - **Finding**: Private method reads from/deletes from `switchCooldowns` Map. Must become async when Map becomes Redis-backed. Plan did not mention it.
   - **Fix applied**: Added to Phase 2.2 with async signature and `await` in caller `startSwitch()`.

2. **3 additional frontend detection points not listed** (GAP, HIGH confidence)
   - **Files**: `repo-switcher.tsx:45`, `pr-health/page.tsx:97`, `pr-health/page.tsx:134`
   - **Finding**: These files check `'switchId' in status` or `'scanId' in scanStatus` to detect empty responses. The plan's Phase 3.3 only listed 4 of the 7 detection points.
   - **Fix applied**: Added complete detection point table to Phase 3.3 with all 7 locations.

3. **Initial state write timing race** (BUG, HIGH confidence)
   - **File**: `pr-health.service.ts:115` (startSwitch), `pr-health.service.ts:269` (startScan)
   - **Finding**: After Redis migration, the initial state write becomes async. If not awaited before returning, the first frontend poll could arrive before the Redis write completes, getting `not_found` and falsely triggering the recovery card.
   - **Fix applied**: Added "write-before-return invariant" to Phase 2.2 — initial state write must be `await`ed.

4. **`enforceSwitchCooldown` caller needs await** (GAP, HIGH confidence)
   - **File**: `pr-health.service.ts:109`
   - **Finding**: `startSwitch()` calls `enforceSwitchCooldown()` synchronously. After async migration, must add `await`.
   - **Fix applied**: Documented in Phase 2.2 alongside the method's async signature change.

### Correctly Dismissed (8)

5. **7 additional in-memory Maps not in plan** (OUT OF SCOPE)
   - `IntegrationsService.providers/healthCache`, `SuppressionService.fallbackCache`, `PolicyWebhookService.dedupMap`, `AuthController.passwordAttempts`, `BusinessHoursService.cache`, `StripeWebhookService.processedEvents`, `WorkerMain.providers`
   - **Dismissed because**: These are not the scan/switch state maps causing issue #209. They are either: (a) provider registries (immutable after startup), (b) bounded caches with TTL already implemented, (c) already-Redis-backed fallbacks, or (d) dedup maps with size caps. None cause the memory leak, data loss, or scaling issues described in #209.

6. **Date serialization bug in RedisStateStore** (FALSE POSITIVE)
   - All state types (`SwitchState`, `ScanState`, `CooldownEntry`) use `number` timestamps (`completedAt?: number`, `at: number`), not JavaScript Date objects. JSON.stringify handles these correctly.

7. **Dual-write race condition** (FALSE POSITIVE)
   - `setFallback()` is a synchronous `Map.set()` call. It cannot throw in Node.js unless the process is out of memory (at which point Redis writes also fail). The dual-write is safe.

8. **Stale fallback on Redis GET failure** (BY DESIGN)
   - When Redis GET throws an exception, returning fallback data IS the intended graceful degradation. The fallback has a TTL check (`expiresAt <= Date.now()`), so truly stale data is not returned.

9. **500-entry fallback cap too small** (ACCEPTABLE)
   - Current scale is <100 orgs. Cap is 5x headroom. Documented in Known Limitations with guidance to increase at scale.

10. **BullMQ key namespace collision** (NO RISK)
    - BullMQ uses `bull:{queueName}:*` prefix. Plan uses `scan-state:`, `switch-state:`, `cooldown:`. No overlap.

11. **OrgScanService "not addressed"** (FALSE POSITIVE)
    - Plan Phase 2.3 explicitly addresses all OrgScanService Maps with detailed code.

12. **Multi-instance deployment safeguards** (ALREADY ADDRESSED)
    - "What We're NOT Doing" section explicitly documents this limitation and states it's acceptable for single-instance deployment.

## Verification: Does the Plan Fix Issue #209?

| Issue #209 Problem | Plan Solution | Verified? |
|---------------------|---------------|-----------|
| In-memory Maps grow unbounded | Redis TTL auto-expires keys; fallback has 500-entry cap | YES |
| State lost on server restart | Redis persists across restarts; frontend recovery card for edge cases | YES |
| Multi-instance state not shared | Redis is shared storage; all instances read/write same keys | YES |
| `setInterval` in throttle guard has no cleanup | Phase 1.1: move inside class, store handle, clear in `onModuleDestroy` | YES |
| No `OnModuleDestroy` hooks | Phase 1.2-1.5: added to all services + Redis module | YES |

## Areas Not Covered

- Runtime behavior under actual Redis latency (requires load testing)
- Multi-instance deployment (explicitly out of scope — single instance only)
- Third-party Redis provider failover behavior (Railway Redis specifics)

## Top Priority Actions

1. The 4 findings above have already been incorporated into the plan
2. Plan is ready for implementation
