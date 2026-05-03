## AI Context Summary

**Purpose**: Pre-implementation audit of the Smart Deploy Awareness plan against the live codebase
**Use When**: Before starting implementation of the plan at `docs/projects/smart-deploy-awareness/implementation-plan.md`
**Audit Depth**: deep (focused on plan-specific integration points)
**Audit Date**: 2026-05-02

---

# Pre-Implementation Audit Report: Smart Deploy Awareness

**Date**: 2026-05-02
**Auditor**: Claude Opus 4.6 (audit-codebase skill)
**Depth**: Deep (plan-focused)
**Scope**: Implementation plan vs live codebase — integration risks, breaking changes, security, async patterns
**Git Commit**: ecbeb6c
**Branch**: Okekejr/issue-132-soft-delete-recovery

## Executive Summary

- **Total findings**: 10
- **Critical**: 0 | **Bug**: 2 | **Gap**: 3 | **Inconsistency**: 2 | **Cleanup**: 3
- **New issues created**: 0 (all findings are plan refinements, not codebase bugs)
- **Existing issues updated**: 0
- **Overall health**: HEALTHY — plan is architecturally sound with implementation-level gaps to address

The plan correctly solves Issue #94 Phase A. No new bugs would be introduced. The 2 BUG-severity findings are pre-existing patterns (YAML injection) that the plan extends but doesn't create. All findings are addressable as plan amendments before implementation.

## Findings by Dimension

### 1. Broken & Incomplete Implementations

None found. The plan correctly identifies and builds on existing working code.

### 2. Dead Code & Unused Exports

None found.

### 3. Frontend <> Backend Wiring

**Finding A: Health check rule architecture mismatch**
- **Severity**: GAP
- **Confidence**: HIGH
- **File**: `apps/api/src/modules/packs/packs.service.ts:123-179` (generatePackYaml)
- **Finding**: The plan treats `postDeployHealthCheck` as both a standard pack rule (with YAML generated via `generatePackYaml`) AND an event-driven listener (triggered by `rule.execution.completed`). These are two different mechanisms. The health check's real trigger is the event listener in `DeploySafetyService`, not the YAML rule's `trigger: webhook`. The YAML rule only sends a Slack message saying "Health check scheduled." The actual health check is enqueued by the event listener.
- **Impact**: Confusing dual-path architecture — the YAML rule is a notification, the event listener is the real work. Future developers will wonder why the health check has two trigger paths.
- **Fix**: Clarify in the plan that the YAML rule is the notification-only component ("Health check scheduled for {repo}"), and the event listener + BullMQ processor is the actual health check. The `postDeployHealthCheck` entry in `DEPLOY_SAFETY_RULES` is metadata for the settings UI, not a fully functional rule. Keep `status: 'live'` but document this dual-path clearly.

### 4. Schema & Type Consistency

**Finding B: computeSafetyStatus new params must be optional**
- **Severity**: INCONSISTENCY
- **Confidence**: HIGH
- **File**: `apps/web/src/app/(dashboard)/dashboard/deploy-safety/page.tsx:43-83`
- **Finding**: The plan adds `ciStatus` and `ciFetchFailed` parameters to `computeSafetyStatus()` without specifying they must be optional. The single caller at line 214 would break if the params are required.
- **Fix**: Plan should specify these as optional params with defaults: `ciStatus?: string = 'unknown'`, `ciFetchFailed?: boolean = false`. Caller updated in the same PR.

### 5. Validation & Error Handling

**Finding C: SSRF validation only at execution time, not storage time**
- **Severity**: GAP
- **Confidence**: HIGH
- **File**: Plan Phase 1 Step 3 (HealthCheckService) + Phase 2 Step 7 (settings page)
- **Finding**: The plan validates health URLs in `HealthCheckService.validateUrl()` at execution time (when the BullMQ worker runs), but does NOT validate at storage time (`PackSettingsService.updateConfig()`). A user could save a malicious URL via direct API call (bypassing the "Test endpoint" button) and get no error until the next deploy fires minutes later.
- **Fix**: Call `HealthCheckService.validateUrl()` inside `DeploySafetyService.updatePackConfig()` before persisting. Reject immediately with a clear error.

**Finding D: ConfirmationModal subtext default must preserve existing copy**
- **Severity**: INCONSISTENCY
- **Confidence**: HIGH
- **File**: `apps/web/src/components/ui/confirmation-modal.tsx:119`
- **Finding**: The plan adds `subtext?: string | null` to ConfirmationModal but doesn't specify the default value. If it defaults to `undefined` (no text), all 8 existing callers lose the hardcoded "We can't recover this once it's gone" copy.
- **Fix**: Default `subtext` to the existing hardcoded string: `subtext: string | null = "We can't recover this once it's gone."`. Pass `null` to explicitly hide it (rollback case).

### 6. Configuration & Environment

None found. No new env vars needed.

### 7. Best Practices & Code Quality

**Finding E: YAML injection via string interpolation (pre-existing, extended by plan)**
- **Severity**: BUG (pre-existing)
- **Confidence**: HIGH
- **File**: `packages/shared/src/constants/deploy-safety-pack.ts:26-27`
- **Finding**: The existing pattern `channel: "${config.channel}"` uses JS template literals to build YAML. A channel name containing `"\ninjected_key: value` would produce altered YAML. This pre-exists in the deploy notification rule and is extended by the plan's health check rule (adding `deployBranch` interpolation). The `ruleSchema` Zod validator may catch malformed YAML, but valid-but-altered YAML could pass through.
- **Fix**: Add input sanitization in `DeploySafetyService.updatePackConfig()`: reject values containing newlines, double-quotes, colons, or `#` in channel/repo/branch fields. Or better: use a YAML builder (e.g., `js-yaml.dump()`) instead of string interpolation.

### 8. Security Posture

**Finding F: Rate limiting race condition on rollback**
- **Severity**: CLEANUP
- **Confidence**: HIGH
- **File**: Plan Phase 4 Step 2 (rollback rate limiting)
- **Finding**: The plan uses audit-event-based rate limiting (read-then-write), which has a race condition: two concurrent requests could both pass the check. The codebase already has a better pattern in `PrHealthService` using Redis atomic operations (`RedisStateStore`).
- **Fix**: Use Redis `SET NX EX 300` (set-if-not-exists with 5-min TTL) for rate limiting, matching the `PrHealthService` pattern. Keep the audit event for audit trail, but don't use it as the rate limiter.

### 9. UX Logic & User Flows

None found. User flows are well-specified in the plan.

### 10. Async Flow & Runtime Behavior

**Finding G: Event emission inside try/catch corrupts execution outcome**
- **Severity**: BUG
- **Confidence**: HIGH
- **File**: `apps/api/src/modules/engine/executor.service.ts:69-174` (executeRule try/catch)
- **Finding**: The plan emits `rule.execution.completed` after `executionsService.complete()` but still inside the `executionGuardService.execute()` callback's try block. NestJS `EventEmitter2.emit()` runs listeners synchronously by default. If the `DeploySafetyService` handler throws before returning a Promise, the error propagates into the executor's catch block, marking a successful execution as failed.
- **Fix**: Two changes: (1) Emit the event OUTSIDE the `executionGuardService.execute()` callback, after the entire try/catch block. (2) Use `@OnEvent('rule.execution.completed', { async: true })` on the listener to guarantee fire-and-forget semantics even if the emit is called synchronously.

**Finding H: Vercel deployment meta fields null for non-GitHub deploys**
- **Severity**: GAP
- **Confidence**: HIGH
- **File**: Plan Phase 1 Step 5 (deployment.latest check)
- **Finding**: The plan assumes `meta.githubCommitSha`, `meta.githubCommitMessage`, `meta.githubCommitAuthorName` exist on Vercel deployments. These are only present for GitHub-triggered deploys. CLI deploys, manual deploys, and other CI systems produce deployments where these fields are undefined.
- **Fix**: All usages must use optional chaining with fallbacks: `meta?.githubCommitSha ?? 'unknown'`, `meta?.githubCommitMessage ?? 'Manual deployment'`, `meta?.githubCommitAuthorName ?? 'Unknown'`.

### 11. Performance & Scalability

**Finding I: Dashboard poll uses Promise.all — slow endpoint blocks all data**
- **Severity**: CLEANUP
- **Confidence**: HIGH
- **File**: `apps/web/src/app/(dashboard)/dashboard/deploy-safety/page.tsx:187-201`
- **Finding**: Current poll uses `Promise.all()` with 4 endpoints plus individual `.catch()`. Plan adds 2 more (6 total). If one endpoint is slow (e.g., Vercel API timeout at 10s), the entire poll result is delayed. The other 5 responses are ready but can't render.
- **Fix**: Switch to `Promise.allSettled()` to make the intent explicit, or split into two poll groups: critical (analytics, freeze, business hours) and informational (CI, deploy status) with independent error boundaries.

**Finding J: `actions.latest_run` must return structured null for empty repos**
- **Severity**: CLEANUP
- **Confidence**: HIGH
- **File**: Plan Phase 1 Step 6 (GitHub provider)
- **Finding**: The existing `actions.status` returns `'unknown'` (string) for repos with no Actions. The new `actions.latest_run` returns an object. For repos with no Actions (`workflow_runs: []`), the check must return `null` (not an object with `conclusion: 'unknown'`) so the frontend consumer can distinguish "no CI configured" from "CI status unknown due to error."
- **Fix**: Specify: if `data.workflow_runs.length === 0`, return `null`. Frontend handles `null` by omitting the CI badge entirely.

## GitHub Issue Sync

GitHub issue sync skipped — all findings are plan amendments, not codebase bugs. The one pre-existing vulnerability (YAML injection, Finding E) should be tracked separately if not already.

## Top Priority Actions

1. **Finding G (BUG)**: Move event emission outside the try/catch + use `@OnEvent({ async: true })`. This prevents a successful deploy notification from being incorrectly marked as failed.

2. **Finding E (BUG, pre-existing)**: Sanitize YAML-interpolated config values. This exists today but the plan extends the pattern. Fix both old and new rules.

3. **Finding C (GAP)**: Add write-time URL validation. Users should get immediate feedback when saving a bad URL, not a delayed error on next deploy.

4. **Finding A (GAP)**: Clarify the dual-path health check architecture in the plan so implementers understand the YAML rule is a notification and the event listener is the real check.

5. **Finding F (CLEANUP)**: Use Redis atomic rate limiting instead of audit-event read-then-write.

## Areas Not Covered

- Runtime behavior under load (requires deployed environment)
- Vercel API contract stability (relies on their docs)
- Mobile responsiveness (UI-level, covered by UX reviews)
- Third-party API rate limit interactions at scale
