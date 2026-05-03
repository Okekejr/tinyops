## AI Context Summary

- **Purpose**: Close critical test coverage gaps across deploy-safety, billing, integrations, auth guards, and CI infrastructure
- **Use When**: Implementing tests for issue #232, reviewing test PRs, or extending test coverage in the API
- **Key Components**: health-check.service, deploy-safety.service, billing.controller, integrations.service, pack-settings.service, role-freshness.guard, AppException, vitest.config, CI workflow
- **Critical Dependencies**: Vitest, vi.mock(), createDbMock fixture, AppException, @tinyops/shared ErrorCode, @vitest/coverage-v8, GlobalExceptionFilter, ApiError, ApiErrorResponse
- **Common Patterns**: Vitest + vi.mock() + chainable DB proxy mocks + vi.stubEnv() + vi.useFakeTimers(), .test.ts naming, factory functions for mocks, flushPromises() for fire-and-forget assertions
- **Related Files**: apps/api/src/test/fixtures/db-mock.ts, apps/api/vitest.config.ts, .github/workflows/ci.yml, apps/api/src/common/app-exception.ts, apps/api/src/common/exception-filter.ts, apps/web/src/lib/api-client.ts, packages/shared/src/types/api-error.ts

# Test Coverage Gaps — Issue #232 Implementation Plan

## Skills To Be Used

- **manage-tests**: Use during Phases 1-5 for writing all test files

## Overview

18 API controllers and critical security services have zero test coverage. This plan closes the gaps across SSRF prevention, YAML injection, billing webhooks, integration orchestration, auth guards, and CI visibility. Three independent reviews (Business, Consumer, UX) converged on the same priority order: security-critical pure-logic services first, then orchestration layers, then infrastructure improvements.

The plan is structured as 7 phases across 5 PRs, each independently shippable and reviewable in under 30 minutes.

## Current State Analysis

### What's Already Tested (53 files):
- `credential-encryption.test.ts` — round-trip, tampering detection, key validation, random IV
- `stripe-webhook.service.test.ts` — event dispatch, deduplication, error propagation
- `billing.service.test.ts` — checkout, portal, usage, status logic
- All 5 providers tested individually (github, vercel, supabase, slack, email)
- Auth guards: `jwt.guard.test.ts`, `org.guard.test.ts`, `roles.guard.test.ts`
- DB mock fixture: `db-mock.ts` with chainable Proxy, result queuing, assertAllResultsConsumed

### What's NOT Tested (the gaps):
- `health-check.service.ts` — SSRF prevention, URL validation, DNS, redirect validation (0 tests)
- `deploy-safety.service.ts` — YAML injection, rollback rate-limiting, queue enqueue, event handling (0 tests)
- `billing.controller.ts` — Stripe webhook signature entry point, guard enforcement (0 tests)
- `integrations.service.ts` — connect/disconnect orchestration, health state machine, plan limits (0 tests)
- `pack-settings.service.ts` — getConfig/updateConfig (0 tests)
- `role-freshness.guard.ts` — cache TTL, DB failure behavior, write vs read paths (0 tests)
- 18 controllers missing guard enforcement verification
- `vitest.config.ts` — coverage only tracks `*.service.ts`, missing controllers/processors
- CI — single monolithic test job, no coverage thresholds, no PR annotations

### Key Discoveries:
- `health-check.service.ts:14-24` — 9 private IP regex patterns, pure function, no DB dependency — easiest high-value test target
- `health-check.service.ts:64-65` — DNS resolve4/resolve6 each have individual `.catch(() => [])` that swallow errors — outer try/catch on line 67 is effectively unreachable via normal DNS failure. The effective "DNS failure" path is "resolves to zero addresses" (line 75)
- `deploy-safety.service.ts:16` — `YAML_UNSAFE_PATTERN = /[\n"#]|:\s/` is the only YAML injection defense
- `deploy-safety.service.ts:119-125` — rollback rate-limiting uses Redis NX+EX. Three distinct Redis states: (1) `redis` is `null` (no Redis injected), (2) `redis.set` returns `null` (cooldown active), (3) `redis.set` throws (Redis degraded). State 3 is UNHANDLED — propagates as 500. This is a discovered source bug to document via test
- `billing.controller.ts:66-78` — thin webhook handler, but raw body extraction + signature header is the entry point
- `integrations.service.ts:217-295` — health check state machine with fire-and-forget notification pipeline via `void Promise.resolve().then()`. Tests must flush microtasks before asserting notification calls
- `integrations.service.ts:230-235` — `checkHealth` creates an AbortController with 3s timeout but NEVER passes signal to `validateCredentials()`. The abort fires into the void. This is a discovered source bug to document via test
- `integrations.service.ts:337-341` — `verifyConnection` only has verify URLs for github and vercel. Other providers (slack, supabase, email) silently return `{ verified: true }` without any actual verification
- `role-freshness.guard.ts:8` — `membershipCache` is a module-level `Map`, not an instance property. Tests need `vi.useFakeTimers()` for TTL tests and `vi.resetModules()` for isolation between tests
- `role-freshness.guard.ts:15` — Guard returns `true` (pass-through) when `user` is null/missing orgId/userId — intended for unauthenticated routes
- `role-freshness.guard.ts:26-44` — NO try/catch around DB query. DB failure propagates as unhandled 500, NOT a controlled deny. The guard does NOT implement fail-closed semantics — this is a discovered source bug to document via test
- `app-exception.ts:4-9` — AppExceptionOptions interface lacks `recoveryHint`/`recoveryUrl` fields
- `exception-filter.ts:70-79` — `GlobalExceptionFilter` constructs response from fixed `ApiErrorResponse` interface — does NOT include `recoveryHint`/`recoveryUrl`. The filter must be updated for Phase 7 fields to reach the frontend
- `api-client.ts:13-25` — `ApiError` class only extracts `message`, `status`, `details`, `code`, `requestId`, `recoverable`. Does NOT parse `recoveryHint`/`recoveryUrl` from API response. The client must be updated for Phase 7
- `packages/shared/src/types/api-error.ts` — `ApiErrorResponse` shared type must be updated for Phase 7
- `vitest.config.ts:8` — coverage include is `['src/**/*.service.ts']` — controllers and processors excluded
- `.github/workflows/ci.yml:75` — single `pnpm turbo test` command with no coverage reporting
- `@vitest/coverage-v8` is NOT in devDependencies — must be added for coverage commands to work

## What We're NOT Doing

- Re-testing credential encryption (already has comprehensive coverage)
- Re-testing billing.service or stripe-webhook.service (already tested)
- Re-testing individual providers (github, vercel, supabase, slack, email — all tested)
- Writing E2E tests requiring a running server (unit + isolated integration only)
- Testing all 18 controllers exhaustively — focus on security-critical ones, batch the rest via guard metadata checks
- Adding Codecov/Coveralls integration (can be a follow-up)

## Implementation Approach

**TDD throughout**: write tests first, verify they fail for the right reasons, then confirm they pass against existing implementation. Since we're testing existing code (not writing new features), the "red" phase confirms our tests actually exercise the right paths.

**Discovered source bugs and UX gaps**: Several reviews independently identified issues in the source code. These are documented via tests that assert current behavior with comments noting the issue. This creates a paper trail for follow-up fixes:
1. `checkHealth` AbortController signal never passed to `validateCredentials` (integrations.service.ts:230-235)
2. `triggerRollback` has no try/catch around Redis calls — throws 500 when Redis is degraded (deploy-safety.service.ts:119-125)
3. `RoleFreshnessGuard` has no try/catch around DB query — throws 500 instead of denying access (role-freshness.guard.ts:26-44)
4. `triggerRollback` cooldown error says "wait a few minutes" with no concrete duration or remaining time — UX gap during incidents. **Small fix included in Phase 2**: change message to include the fixed 5-minute window. Full countdown (Redis TTL query + `retryAfterMs` response field) is a follow-up

**Cross-cutting mock utilities** (used across multiple phases):
- `flushPromises()`: `await new Promise(process.nextTick)` — required after calling methods with fire-and-forget notification patterns. Two distinct patterns exist:
  - `checkHealth()` uses `void Promise.resolve().then(async () => {...})` (lines 247, 272)
  - `connect()` uses bare `this.notificationsService.notify({...}).catch(...)` (line 105) — unawaited Promise with `.catch()`
  - Both need `flushPromises()` for assertion safety, but for different reasons
- `vi.useFakeTimers()` + `vi.advanceTimersByTime(ms)`: Required for cache TTL tests (RoleFreshnessGuard), timeout tests (verifyConnection 10s, checkHealth 3s)
- `vi.resetModules()`: Required for tests that need fresh module-level state (RoleFreshnessGuard's module-level `membershipCache` Map)
- Table schema stubs: When mocking `@tinyops/db`, include stub table objects (`integrations: {}, rules: {}, organizations: {}, packSettings: {}`) alongside `getDb`. The chainable proxy ignores `.from()` arguments, but imports need the exports to exist

**PR structure**: 5 PRs matching the 7 phases, grouped by risk and reviewability:
- PR 1: Phases 1-2 (P0 security tests — health-check + deploy-safety)
- PR 2: Phase 3 (P1 billing controller tests)
- PR 3: Phase 4 (P1 integrations service tests)
- PR 4: Phases 5-6 (P2 guards, pack-settings, infrastructure)
- PR 5: Phase 7 (AppException + error UX enhancement — full pipeline: shared type → filter → API client → formatter → toast)

---

## Phase 1: Health Check Service Tests (P0 — Security Critical)

### Overview
Test all SSRF prevention logic, URL validation branches, DNS resolution, redirect validation, and timeout handling. These are pure functions with no DB dependency — highest value, lowest effort.

### Implementation:

#### 1. Health Check Service Test File
**File**: `apps/api/src/modules/deploy-safety/health-check.service.test.ts`
**Changes**: New file — 10-12 test cases covering all branches

**Mock strategy**:
- Mock `dns` module via `vi.mock('dns', () => ({ promises: { resolve4: vi.fn(), resolve6: vi.fn() } }))` — note: source uses `dns.resolve4().catch(() => [])` and `dns.resolve6().catch(() => [])` individually, so each resolve mock must be controlled separately
- Mock global `fetch` via `vi.fn()` for the `check()` method
- Use `vi.useFakeTimers()` for timeout tests in `check()`
- No DB mocking needed — this service has zero DB dependencies

**DNS mock nuance**: The source has individual `.catch(() => [])` on each resolve call (lines 64-65), meaning the outer try/catch (line 67) is effectively unreachable via normal DNS rejection. Both resolvers rejecting → both return `[]` → `addresses = []` → triggers the "zero addresses" path (line 75), NOT the "DNS failure" catch. Tests must reflect this actual behavior.

**Test cases**:

```
describe('HealthCheckService')
  describe('validateUrl')
    it('accepts HTTPS URL with no explicit port (default 443)')
    it('accepts HTTPS URL with explicit port 443')
    it('rejects an invalid URL format')
    it('rejects HTTP URLs (non-HTTPS)')
    it('rejects HTTPS URL with explicit non-443 port (e.g., 8443)')
    it('rejects URLs that resolve to 127.x.x.x (loopback)')
    it('rejects URLs that resolve to 10.x.x.x (Class A private)')
    it('rejects URLs that resolve to 172.16-31.x.x (Class B private)')
    it('rejects URLs that resolve to 192.168.x.x (Class C private)')
    it('rejects URLs that resolve to 169.254.x.x (link-local)')
    it('rejects URLs that resolve to 0.x.x.x')
    it('rejects URLs that resolve to ::1 (IPv6 loopback)')
    it('rejects URLs that resolve to fd00:: (IPv6 ULA)')
    it('rejects URLs that resolve to fe80:: (IPv6 link-local)')
    it('rejects URLs whose hostname resolves to zero addresses (both resolve4 and resolve6 reject)')
    it('rejects URLs when only one resolver returns private IP among public IPs')
    it('accepts URLs that resolve to public IPs only')

  describe('check')
    it('returns healthy:true for a 200 response')
    it('returns healthy:false for a 500 response')
    it('returns healthy:false with error when request times out (AbortError)')
    it('returns healthy:false when redirect target points to private IP (SSRF bypass)')
    it('returns healthy:false when redirect target is non-HTTPS')
    it('returns healthy:false with no error message when redirect has no Location header (status 3xx, error: undefined)')
    it('includes bodyPreview truncated to 200 chars')
    it('returns healthy:false with error message on network failure')
    it('returns undefined bodyPreview when res.text() throws')
    it('passes custom User-Agent header')
    it('uses manual redirect mode (does not auto-follow)')
```

### Tests (TDD):

> Use the `manage-tests` skill (planning mode) to generate detailed specs for this phase.

#### Unit Tests:
- `HealthCheckService.validateUrl()`: All 9 private IP range patterns tested individually with known IPs from each range
- `HealthCheckService.validateUrl()`: Protocol, port, DNS failure, and empty resolution branches
- `HealthCheckService.check()`: Response status mapping, timeout, redirect validation, body preview truncation

### Success Criteria:

#### Automated Verification:
- [ ] `health-check.service.test.ts` exists with 20+ test cases
- [ ] All tests pass: `pnpm vitest run apps/api/src/modules/deploy-safety/health-check.service.test.ts`
- [ ] Every private IP regex pattern in `PRIVATE_IP_RANGES` (lines 14-24) has at least one positive test
- [ ] SSRF redirect bypass scenario (302 → private IP) explicitly tested
- [ ] Type checking passes: `pnpm turbo build`

#### Manual Verification:
- [ ] Review test file confirms each branch of `validateUrl()` is exercised
- [ ] Review test file confirms redirect-to-private-IP attack vector is covered

---

## Phase 2: Deploy Safety Service Tests (P0 — Security Critical)

### Overview
Test YAML injection prevention regex, rollback rate-limiting (including Redis-down), queue enqueue logic, and event handler filtering.

### Implementation:

#### 1. Deploy Safety Service Test File
**File**: `apps/api/src/modules/deploy-safety/deploy-safety.service.test.ts`
**Changes**: New file — 12-15 test cases

**Mock strategy**:
- Pass mock objects directly to `new DeploySafetyService(...)` constructor (NestJS DI — all deps are constructor-injected, matching the established pattern in `billing.service.test.ts`):
  - `mockPackSettingsService` with `getConfig` and `updateConfig` as `vi.fn()`
  - `mockHealthCheckService` with `validateUrl` and `check` as `vi.fn()`
  - `mockIntegrationsService` with `executeAction` as `vi.fn()`
  - `mockAuditWriter` with `write` as `vi.fn()`
  - `mockQueue` with `add` as `vi.fn()`
  - `mockRedis` as `{ set: vi.fn() }` or `null` (for Redis-absent tests)
- Use `as never` cast for type safety: `new DeploySafetyService(mockPackSettings as never, mockHealthCheck as never, ...)`
- No `vi.mock()` needed for these services — constructor injection makes module mocking unnecessary

**Test cases**:

```
describe('DeploySafetyService')
  describe('handleRuleCompleted')
    it('ignores events for non-deploy-safety packs')
    it('ignores events in shadow mode')
    it('does not enqueue when config has no healthUrl')
    it('enqueues health check with correct delay from config')
    it('enqueues with default 5-minute delay when delayMinutes not set')
    it('logs warning but does not throw when queue.add fails')

  describe('updatePackConfig')
    it('validates healthUrl via HealthCheckService when provided')
    it('rejects delayMinutes < 1')
    it('rejects delayMinutes > 30')
    it('accepts delayMinutes between 1 and 30')
    it('rejects slackChannel containing newline character')
    it('rejects slackChannel containing double quote')
    it('rejects slackChannel containing hash character')
    it('rejects deployBranch containing colon-space sequence')
    it('rejects vercelProject containing YAML special characters')
    it('accepts clean string values without special characters')
    it('delegates to packSettingsService.updateConfig on success')

  describe('getPackConfig')
    it('delegates to packSettingsService.getConfig with orgId and DEPLOY_SAFETY_PACK_ID')

  describe('triggerRollback')
    it('acquires Redis rate-limit lock before rollback')
    it('returns error with fixed 5-minute cooldown message when rate-limit lock not acquired')
    it('proceeds with rollback when Redis is null (no Redis injected — skips rate-limiting)')
    it('propagates unhandled error when redis.set throws (documents bug: no try/catch around Redis call)')

  describe('triggerRollback — rollback cooldown UX')
    it('error message includes concrete wait duration (not vague "few minutes")')
    it('documents gap: no remainingSeconds/retryAfterMs field in error response for frontend countdown')
    it('calls integrationsService.executeAction with vercel rollback')
    it('writes audit log entry on rollback attempt')
    it('returns error message when Vercel rollback fails')
    it('sends Slack notification on successful rollback')
    it('returns success even when Slack notification fails (non-blocking)')
    it('returns deploymentId, url, and note from Vercel response')

  describe('handleRuleCompleted — triggerData extraction')
    it('uses "unknown" defaults when triggerData has no head_commit or repository')
    it('extracts deployCommit, deployAuthor, repo from well-formed triggerData')

  describe('testHealthEndpoint')
    it('delegates to healthCheckService.check with 10s timeout')
```

### Tests (TDD):

> Use the `manage-tests` skill (planning mode) to generate detailed specs for this phase.

#### Unit Tests:
- `YAML_UNSAFE_PATTERN` regex: Each dangerous character tested individually (`\n`, `"`, `#`, `: `)
- Rollback rate-limiting: Redis available (lock acquired vs cooldown), Redis null (skip rate-limit), Redis throws (document unhandled error bug)
- Event handler: Pack ID filtering, shadow mode filtering, missing healthUrl, triggerData extraction with missing/malformed fields
- Queue enqueue: Correct delay calculation, failure handling
- `getPackConfig`: Delegation verification

### Success Criteria:

#### Automated Verification:
- [ ] `deploy-safety.service.test.ts` exists with 20+ test cases
- [ ] All tests pass: `pnpm vitest run apps/api/src/modules/deploy-safety/deploy-safety.service.test.ts`
- [ ] YAML injection regex tested for each individual unsafe character
- [ ] Redis-down rollback scenario explicitly tested
- [ ] Type checking passes: `pnpm turbo build`

#### Manual Verification:
- [ ] Review confirms rollback rate-limiting logic is covered for all Redis states
- [ ] Review confirms event handler correctly filters non-deploy-safety and shadow-mode events

---

## Phase 3: Billing Controller Tests (P1 — Revenue Critical)

### Overview
Test the Stripe webhook entry point (raw body + signature header), guard enforcement on protected endpoints, and input validation.

### Implementation:

#### 1. Billing Controller Test File
**File**: `apps/api/src/modules/billing/billing.controller.test.ts`
**Changes**: New file — 8-10 test cases

**Mock strategy**:
- Mock `BillingService` via `vi.mock()` — spy on method calls
- Mock `StripeWebhookService` via `vi.mock()` — control verifyAndConstruct behavior
- Mock request objects with `rawBody` buffer and headers
- Use `as never` cast pattern from existing team.controller.test.ts

**Test cases**:

```
describe('BillingController')
  describe('POST /api/billing/webhooks/stripe')
    it('throws VALIDATION_FAILED when stripe-signature header is missing')
    it('throws VALIDATION_FAILED when raw body is missing')
    it('calls webhookService.verifyAndConstruct with raw body and signature')
    it('propagates error when verifyAndConstruct throws (invalid Stripe signature)')
    it('calls webhookService.handleEvent with the constructed event')
    it('returns the result from handleEvent')

  describe('POST /api/billing/checkout')
    it('throws VALIDATION_FAILED when priceId is empty')
    it('calls billingService.createCheckoutSession with orgId and priceId')
    it('returns checkout session URL')

  describe('POST /api/billing/portal')
    it('calls billingService.createPortalSession with orgId')

  describe('GET /api/billing/usage')
    it('calls billingService.getUsage with orgId')

  describe('GET /api/billing/status')
    it('calls billingService.getBillingStatus with orgId and userId')

  describe('POST /api/billing/downgrade-notified')
    it('calls billingService.markDowngradeNotified with orgId')
```

#### 2. Guard Enforcement Verification
**Within the same test file**, add metadata-level guard verification:

```
  describe('guard enforcement')
    it('checkout endpoint requires JwtGuard, RoleFreshnessGuard, OrgGuard, RolesGuard')
    it('portal endpoint requires JwtGuard, RoleFreshnessGuard, OrgGuard, RolesGuard')
    it('downgrade-notified endpoint requires JwtGuard, RoleFreshnessGuard, OrgGuard, RolesGuard')
    it('usage endpoint requires JwtGuard, OrgGuard (no RoleFreshnessGuard)')
    it('status endpoint requires JwtGuard, OrgGuard (no RoleFreshnessGuard)')
    it('webhook endpoint has no auth guards (public endpoint — undefined or empty)')
    it('checkout, portal, and downgrade-notified endpoints require owner or admin role')
```

**Guard verification approach**: Use NestJS `GUARDS_METADATA` constant with the **two-argument** form of `Reflect.getMetadata`:
```typescript
import { GUARDS_METADATA } from '@nestjs/common/constants';
// Correct: two-argument form, passing the method function directly
const guards = Reflect.getMetadata(GUARDS_METADATA, BillingController.prototype.createCheckout);
// WRONG: three-argument form returns undefined for method-level decorators
// Reflect.getMetadata('__guards__', BillingController.prototype, 'createCheckout') // ← DO NOT USE
```
NestJS `@UseGuards()` stores guard classes on the method function itself via `extendArrayMetadata`. The two-argument form retrieves metadata from the target object (the method), not from a property key on the prototype. Verify this works with a positive test first (a guarded endpoint), then test the negative case (webhook). For the "no guards" assertion, check that the result is `undefined` or an empty array.

### Tests (TDD):

> Use the `manage-tests` skill (planning mode) to generate detailed specs for this phase.

#### Unit Tests:
- `BillingController.handleWebhook()`: Missing signature, missing body, successful flow
- `BillingController.createCheckout()`: Empty priceId, successful delegation
- Guard metadata: Verify each endpoint has the correct guard stack

### Success Criteria:

#### Automated Verification:
- [ ] `billing.controller.test.ts` exists with 12+ test cases
- [ ] All tests pass: `pnpm vitest run apps/api/src/modules/billing/billing.controller.test.ts`
- [ ] Webhook endpoint verified as unguarded (public)
- [ ] Protected endpoints verified with correct guard stack
- [ ] Type checking passes: `pnpm turbo build`

#### Manual Verification:
- [ ] Review confirms webhook raw body and signature handling is tested
- [ ] Review confirms guard metadata tests match actual decorator usage in source

---

## Phase 4: Integrations Service Tests (P1 — Platform Critical)

### Overview
Test connect/disconnect orchestration, health state machine, plan limit enforcement, dependency cascade, and verification flows. The individual providers and encryption are already tested — this tests the orchestration layer.

### Implementation:

#### 1. Integrations Service Test File
**File**: `apps/api/src/modules/integrations/integrations.service.test.ts`
**Changes**: New file — 18-22 test cases

**Mock strategy**:
- Mock `@tinyops/db` via `vi.mock()` with `createDbMock()` fixture — include stub table schema objects: `integrations: {}, rules: {}, organizations: {}` (the chainable proxy ignores `.from()` arguments, but imports need the exports to exist)
- Mock `./credential-encryption` via `vi.mock()` — `encryptCredentials` returns `'encrypted'`, `decryptCredentials` returns canned objects
- Mock `NotificationsService` and `RecipientResolver` via `vi.mock()`
- Mock all providers by mocking the provider module imports
- Mock `@tinyops/shared` for PLAN_LIMITS
- Mock global `fetch` via `vi.fn()` for verifyConnection tests
- Use `vi.useFakeTimers()` for verifyConnection 10s timeout test and checkHealth 10-minute TTL test
- Use `flushPromises()` (`await new Promise(process.nextTick)`) after `checkHealth()` and `connect()` calls before asserting notification dispatch — these use `void Promise.resolve().then()` fire-and-forget patterns

**Test cases**:

```
describe('IntegrationsService')
  describe('getProvider')
    it('returns the provider instance for a known provider name')
    it('throws VALIDATION_FAILED for an unknown provider name')

  describe('connect')
    it('validates credentials via provider before saving')
    it('throws VALIDATION_FAILED when credentials are invalid')
    it('encrypts credentials before storing in database')
    it('creates new integration when none exists for org+provider')
    it('updates existing integration when one exists for org+provider')
    it('updates org githubAvatarUrl when connecting github with avatar')
    it('stores hasLegacyRepo config flag when credentials contain repo field')
    it('sends notification on new integration connection (bare .catch() fire-and-forget — flush microtasks before asserting)')
    it('does NOT send notification when updating existing integration (only on create)')
    it('does not throw when notification dispatch fails (fire-and-forget)')
    it('enforces integration limit for the org plan before creating')
    it('returns integration record with _username from enriched credentials')

  describe('disconnect')
    it('throws NOT_FOUND when integration does not exist')
    it('disables all dependent rules that reference the provider')
    it('deletes the integration record from database')
    it('returns list of disabled rules with id and name')
    it('returns empty disabledRules array when no rules depend on provider')

  describe('checkHealth')
    it('returns cached health status within 10-minute TTL (use vi.useFakeTimers)')
    it('re-checks when cache has expired (advance timer past 10 min)')
    it('sends disconnection notification on healthy→unhealthy transition (flush microtasks)')
    it('sends reconnection notification on unhealthy→healthy transition (flush microtasks)')
    it('does not send notification when health status is unchanged')
    it('does not send notification on first health check (wasHealthy is undefined, not false)')
    it('returns healthy:false when getCredentials throws')
    it('returns healthy:false when validateCredentials throws')
    it('documents bug: AbortController signal never passed to validateCredentials — timeout has no effect')

  describe('verifyConnection')
    it('throws NOT_FOUND when integration does not exist')
    it('calls provider verify URL with Bearer token for github')
    it('calls provider verify URL with Bearer token for vercel')
    it('returns verified:true without API call for providers without verify URL (e.g., supabase, slack)')
    it('throws VALIDATION_FAILED when provider API returns non-OK')
    it('throws SERVICE_UNAVAILABLE when fetch fails with network error')
    it('returns verified:true when provider API responds OK')
    it('times out verification after 10 seconds (use vi.useFakeTimers + vi.advanceTimersByTime)')

  describe('listRepos')
    it('throws VALIDATION_FAILED when providerName is not github')
    it('delegates to GitHubProvider.listRepos for github provider')

  describe('enforceIntegrationLimit')
    it('allows connection when under plan limit')
    it('throws PLAN_LIMIT_EXCEEDED when at plan limit')
    it('allows unlimited connections when limit is -1')
    it('defaults to free plan limit when org is not found in database')

  describe('getDependencyCount')
    it('returns count of ALL rules referencing provider (includes disabled — no mode filter)')

  describe('getDependencyDetails')
    it('returns rule details with hasSchedule flag')
    it('returns only non-disabled rules (filters mode != disabled)')
    it('semantic distinction: getDependencyCount includes disabled, getDependencyDetails excludes disabled')
```

### Tests (TDD):

> Use the `manage-tests` skill (planning mode) to generate detailed specs for this phase.

#### Unit Tests:
- `connect()`: Full orchestration — validation → encryption → DB upsert → notification
- `disconnect()`: Cascade — find integration → disable rules → delete → return disabled list
- `checkHealth()`: State machine — cache TTL, transition notifications, error handling
- `verifyConnection()`: External API call — success, auth failure, network failure, timeout
- `enforceIntegrationLimit()`: Boundary — under limit, at limit, unlimited plan

### Success Criteria:

#### Automated Verification:
- [ ] `integrations.service.test.ts` exists with 30+ test cases
- [ ] All tests pass: `pnpm vitest run apps/api/src/modules/integrations/integrations.service.test.ts`
- [ ] Health state machine transitions tested (healthy→unhealthy, unhealthy→healthy, unchanged, first check)
- [ ] Fire-and-forget notification failures don't propagate
- [ ] Type checking passes: `pnpm turbo build`

#### Manual Verification:
- [ ] Review confirms connect/disconnect orchestration matches actual service flow
- [ ] Review confirms plan limit boundary tested at exact limit value

---

## Phase 5: Pack Settings Service + RoleFreshnessGuard Tests (P2)

### Overview
Test the remaining service gap (pack-settings CRUD) and the untested auth guard (role-freshness cache, DB failure, write vs read behavior).

### Implementation:

#### 1. Pack Settings Service Test File
**File**: `apps/api/src/modules/packs/pack-settings.service.test.ts`
**Changes**: New file — 5-6 test cases

**Mock strategy**:
- Mock `@tinyops/db` via `vi.mock()` with `createDbMock()` fixture

**Test cases**:

```
describe('PackSettingsService')
  describe('getConfig')
    it('returns config from database when row exists')
    it('returns empty object when no row exists')
    it('queries by orgId and packId')

  describe('updateConfig')
    it('inserts new config when none exists (upsert)')
    it('updates existing config on conflict (upsert)')
    it('sets updatedAt on conflict update')
```

#### 2. RoleFreshnessGuard Test File
**File**: `apps/api/src/modules/auth/guards/role-freshness.guard.test.ts`
**Changes**: New file — 10-12 test cases

**Mock strategy**:
- Mock `@tinyops/db` via `vi.mock()` with `createDbMock()` fixture for member lookup
- Mock `ExecutionContext` with configurable HTTP method (GET vs POST/PUT/DELETE) — factory function: `createMockContext(method: string, user: object)`
- Mock request object with `user` property containing orgId, userId, orgRole
- **`vi.useFakeTimers()`**: Required for TTL tests — advance time by `CACHE_TTL_MS + 1` (5 min + 1ms) to test expiry
- **`vi.resetModules()` in beforeEach**: Required because `membershipCache` is a module-level `Map` (line 8), not an instance property. Without resetting modules, cache state bleeds between tests. Use dynamic `import()` after `vi.resetModules()` to get a fresh module instance per test
- Alternative approach: If `vi.resetModules()` is too heavy, manually access and clear the cache between tests by importing the module once and calling `membershipCache.clear()` (requires the Map to be exported or accessed via module internals)

**Test cases**:

```
describe('RoleFreshnessGuard')
  describe('pass-through')
    it('returns true (allows request) when user is null or missing orgId/userId — no-op for unauthenticated routes')

  describe('read requests (GET, HEAD, OPTIONS)')
    it('allows request and populates cache on first access')
    it('treats HEAD and OPTIONS methods as read requests (uses cache)')
    it('returns cached result within 5-minute TTL (no DB query — advance timer < 5 min)')
    it('re-queries DB after cache TTL expires (advance timer > 5 min)')
    it('throws ORG_MEMBERSHIP_REVOKED when member not found in DB')
    it('deletes cache entry when membership is revoked (prevents stale cache on retry)')

  describe('write requests (POST/PUT/DELETE)')
    it('always queries DB regardless of cache state')
    it('updates cache after successful DB lookup')
    it('throws ORG_MEMBERSHIP_REVOKED when member not found')
    it('updates req.user.orgRole with fresh role from DB')

  describe('failure modes')
    it('propagates unhandled error as 500 when DB query throws (documents bug: no try/catch — NOT fail-closed)')
    it('propagates unhandled error as 500 when DB connection times out (documents bug: should deny access but throws instead)')

  describe('cache behavior')
    it('caches by userId:orgId composite key')
    it('does not share cache between different users')
    it('does not share cache between different orgs')
```

### Tests (TDD):

> Use the `manage-tests` skill (planning mode) to generate detailed specs for this phase.

#### Unit Tests:
- `PackSettingsService`: getConfig with/without existing row, updateConfig upsert behavior
- `RoleFreshnessGuard`: Cache TTL enforcement, read vs write path branching, DB failure → deny access

### Success Criteria:

#### Automated Verification:
- [ ] `pack-settings.service.test.ts` exists with 5+ test cases
- [ ] `role-freshness.guard.test.ts` exists with 13+ test cases
- [ ] All tests pass for both files
- [ ] DB failure behavior documented via test (current behavior: unhandled 500, NOT fail-closed)
- [ ] Pass-through for missing user tested
- [ ] Type checking passes: `pnpm turbo build`

#### Manual Verification:
- [ ] Review confirms RoleFreshnessGuard DB failure tests document the bug (propagates 500 instead of denying access)
- [ ] Review confirms cache TTL behavior matches the 5-minute constant in source
- [ ] Review confirms vi.useFakeTimers() is used for TTL tests (no real time delays)

---

## Phase 6: Vitest Config + CI Enhancement (P2 — Infrastructure)

### Overview
Expand coverage tracking to include controllers and processors. Add a dedicated CI check for critical service tests with coverage thresholds.

### Implementation:

#### 0. Install Missing Coverage Dependency
**File**: `apps/api/package.json`
**Changes**: Add `@vitest/coverage-v8` to devDependencies

```bash
pnpm --filter @tinyops/api add -D @vitest/coverage-v8@^2.0.0
```

This dependency is required by `vitest.config.ts` (`provider: 'v8'`) but is NOT currently installed. Without it, `vitest run --coverage` fails. **Must pin to `^2.0.0`** to match the workspace's `vitest@2.1.9`. The root lockfile also has `vitest@3.2.4` for another workspace — without the pin, pnpm may resolve v3.x which is incompatible.

#### 1. Vitest Config Update
**File**: `apps/api/vitest.config.ts`
**Changes**: Expand coverage include to track controllers, guards, processors, interceptors, and middleware. Add a baseline coverage threshold to prevent regression.

```typescript
// Before:
coverage: {
  provider: 'v8',
  include: ['src/**/*.service.ts'],
  exclude: ['src/**/*.test.ts', 'src/test/**'],
}

// After:
coverage: {
  provider: 'v8',
  include: [
    'src/**/*.service.ts',
    'src/**/*.controller.ts',
    'src/**/*.guard.ts',
    'src/**/*.processor.ts',
    'src/**/*.interceptor.ts',
    'src/**/*.middleware.ts',
  ],
  exclude: ['src/**/*.test.ts', 'src/test/**'],
  thresholds: {
    lines: 55,
  },
}
```

The threshold starts at 55% and should be ratcheted up after each phase ships. Run `pnpm vitest run --coverage` after Phase 5 completes to determine actual coverage, then set the threshold 2-3% below the measured value. This prevents regression while allowing normal fluctuation.

#### 2. CI Workflow Enhancement
**File**: `.github/workflows/ci.yml`
**Changes**: Add a dedicated critical services test job and coverage reporting

```yaml
# Add after existing test job:

test-critical:
  name: "Test: Critical Services"
  runs-on: ubuntu-latest
  needs: lint-and-typecheck
  steps:
    - uses: actions/checkout@v4
    - uses: pnpm/action-setup@v4
    - uses: actions/setup-node@v4
      with:
        node-version: 20
        cache: pnpm
    - run: pnpm install --frozen-lockfile
    - name: Run Critical Service Tests
      run: |
        cd apps/api && pnpm vitest run \
          src/modules/deploy-safety/ \
          src/modules/billing/ \
          src/modules/integrations/ \
          src/modules/auth/guards/
      env:
        # Test-only dummy values — all tests use mocked dependencies, but some modules
        # may reference these env vars at import time before mocks are applied
        ENCRYPTION_KEY: 0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef
        DATABASE_URL: postgres://localhost/noop
        REDIS_URL: redis://localhost:6379
```

**Note on service containers**: This job intentionally omits Postgres/Redis services because all critical tests use mocked dependencies. The dummy env vars prevent import-time failures if any module references them before mocks are applied. If any test inadvertently requires a real connection, it will fail with a clear connection error rather than a cryptic undefined env var.

#### 3. Package.json Test Scripts
**File**: `apps/api/package.json`
**Changes**: Add granular test scripts

```json
{
  "test:critical": "vitest run src/modules/deploy-safety/ src/modules/billing/ src/modules/integrations/ src/modules/auth/guards/",
  "test:coverage": "vitest run --coverage"
}
```

### Tests (TDD):

No tests for this phase — it IS the test infrastructure.

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm vitest run --coverage` reports coverage for controllers, guards, and processors
- [ ] `pnpm --filter @tinyops/api test:critical` runs only critical service tests
- [ ] CI workflow validates with `act` or passes on push
- [ ] Type checking passes: `pnpm turbo build`

#### Manual Verification:
- [ ] Review CI workflow confirms critical services job runs independently
- [ ] Review vitest config confirms coverage includes all target patterns

---

## Phase 7: AppException Enhancement + Error UX — Full Pipeline (P2 — UX)

### Overview
Add `recoveryHint` and `recoveryUrl` fields that flow through the ENTIRE error pipeline: `AppException` → `GlobalExceptionFilter` → HTTP response → `ApiError` client class → `formatError` → `showErrorToast`/`InlineError`. All six layers must be updated for the fields to reach the user.

**Critical lesson from reviews**: The original plan only updated `AppException` and `formatError`, which would have produced code changes with zero user-facing effect. The `GlobalExceptionFilter` silently drops unknown fields, and `ApiError` never parses them from the response. This phase traces the full data path.

### Implementation:

#### 1. Shared Type Update (packages layer)
**File**: `packages/shared/src/types/api-error.ts`
**Changes**: Add `recoveryHint` and `recoveryUrl` to the `ApiErrorResponse` interface

```typescript
export interface ApiErrorResponse {
  message: string;
  code: ErrorCode;
  details?: Record<string, unknown>;
  recoverable?: boolean;
  requestId?: string;
  recoveryHint?: string;
  recoveryUrl?: string;
}
```

This is a cross-package change — both `@tinyops/api` and `@tinyops/web` depend on `@tinyops/shared`.

#### 2. AppException Enhancement (API layer)
**File**: `apps/api/src/common/app-exception.ts`
**Changes**: Add optional `recoveryHint` and `recoveryUrl` to the interface and class

```typescript
interface AppExceptionOptions {
  code: ErrorCode;
  message: string;
  status: HttpStatus;
  details?: Record<string, unknown>;
  recoverable?: boolean;
  recoveryHint?: string;
  recoveryUrl?: string;
}

export class AppException extends HttpException {
  readonly code: ErrorCode;
  readonly recoverable: boolean;
  readonly errorDetails?: Record<string, unknown>;
  readonly recoveryHint?: string;
  readonly recoveryUrl?: string;

  constructor(opts: AppExceptionOptions) {
    super(
      {
        message: opts.message,
        code: opts.code,
        details: opts.details,
        recoverable: opts.recoverable ?? true,
        recoveryHint: opts.recoveryHint,
        recoveryUrl: opts.recoveryUrl,
      },
      opts.status,
    );
    this.code = opts.code;
    this.recoverable = opts.recoverable ?? true;
    this.errorDetails = opts.details;
    this.recoveryHint = opts.recoveryHint;
    this.recoveryUrl = opts.recoveryUrl;
  }
}
```

#### 3. GlobalExceptionFilter Update (serialization layer)
**File**: `apps/api/src/common/exception-filter.ts`
**Changes**: Read `recoveryHint` and `recoveryUrl` from `AppException` instances and include them in the HTTP response body

```typescript
// In the catch() method, when constructing the response body for AppException:
if (exception instanceof AppException) {
  body.recoveryHint = exception.recoveryHint;
  body.recoveryUrl = exception.recoveryUrl;
}
```

Without this change, the new fields exist on the class instance but are silently dropped before the HTTP response leaves the server.

#### 4. Add Recovery Hints to Critical Error Sites (API layer)

**File**: `apps/api/src/modules/integrations/integrations.service.ts`
```typescript
// In getCredentials() — line 184:
throw new AppException({
  code: 'NOT_FOUND',
  message: `Integration ${providerName} not connected`,
  status: HttpStatus.NOT_FOUND,
  recoverable: false,
  recoveryHint: `Deploy safety checks require a ${providerName} connection. Connect it in Integrations.`,
  recoveryUrl: '/integrations',
});

// In verifyConnection() — line 352:
throw new AppException({
  code: 'VALIDATION_FAILED',
  message: `${providerName} token is no longer valid`,
  status: HttpStatus.UNAUTHORIZED,
  recoveryHint: `Your ${providerName} access token has expired. Reconnect with a fresh token.`,
  recoveryUrl: '/integrations',
});

// In enforceIntegrationLimit() — line 438-442:
throw new AppException({
  code: 'PLAN_LIMIT_EXCEEDED',
  message: `You've reached the ${limit}-integration limit on the ${plan} plan. Upgrade to connect more services.`,
  status: HttpStatus.FORBIDDEN,
  details: { resource: 'integration' },
  recoveryHint: 'Upgrade your plan to connect more integrations.',
  recoveryUrl: '/settings?tab=billing',
});
```

**File**: `apps/api/src/modules/deploy-safety/health-check.service.ts`
```typescript
// In validateUrl() — private IP rejection (line 85-89):
throw new AppException({
  code: 'VALIDATION_FAILED',
  message: 'Health check URL must not point to a private or internal network',
  status: HttpStatus.BAD_REQUEST,
  recoveryHint: 'Health check URLs must be publicly accessible. Internal staging URLs are not supported.',
});
```

**File**: `apps/api/src/modules/deploy-safety/deploy-safety.service.ts`
```typescript
// In updatePackConfig() — YAML validation errors (line 102-107):
// Add recovery hints for Slack channel hash character specifically:
throw new AppException({
  code: 'VALIDATION_FAILED',
  message: `${key} contains invalid characters (newlines, quotes, or YAML special characters are not allowed)`,
  status: HttpStatus.BAD_REQUEST,
  recoveryHint: key === 'slackChannel' && typeof value === 'string' && value.startsWith('#')
    ? 'Slack channels should not include the # prefix. Use "deploys" instead of "#deploys".'
    : `Remove special characters from ${key}. Newlines, quotes, # and ": " are not allowed.`,
});
```

#### 5. ApiError Client Class Update (frontend API layer)
**File**: `apps/web/src/lib/api-client.ts`
**Changes**: Extract `recoveryHint` and `recoveryUrl` from API response and store on `ApiError` instance

```typescript
// Add to ApiError class:
export class ApiError extends Error {
  // ... existing fields
  recoveryHint?: string;
  recoveryUrl?: string;

  constructor(message, status, details, code, requestId, recoverable, recoveryHint?, recoveryUrl?) {
    // ... existing constructor
    this.recoveryHint = recoveryHint;
    this.recoveryUrl = recoveryUrl;
  }
}

// In request() function, when constructing ApiError from response:
throw new ApiError(
  data.message, res.status, data.details, data.code,
  data.requestId, data.recoverable,
  data.recoveryHint, data.recoveryUrl,
);
```

#### 6. Frontend Error Formatter Update (formatting layer)
**File**: `apps/web/src/lib/format-error.ts`
**Changes**: Add `recoveryUrl` to `FormattedError` interface. Use `recoveryHint` as a supplement to existing descriptions, NOT a replacement.

```typescript
// Update FormattedError interface:
export interface FormattedError {
  message: string;
  description?: string;
  persistent?: boolean;
  recoveryUrl?: string;
}

// In formatError():
// recoveryHint supplements the description — only used as fallback when no CODE_MESSAGES handler provides a description
const formatted = /* existing mapping logic */;
if (error instanceof ApiError && error.recoveryUrl) {
  formatted.recoveryUrl = error.recoveryUrl;
}
if (error instanceof ApiError && error.recoveryHint && !formatted.description) {
  formatted.description = error.recoveryHint;
}
return formatted;
```

**Key design decision**: `recoveryHint` is a fallback, NOT an override. Existing `CODE_MESSAGES` handlers already provide curated descriptions (e.g., PLAN_LIMIT_EXCEEDED shows usage counts). The API hint only fills in when no client-side handler exists.

#### 7. Error Toast Update (rendering layer)
**File**: `apps/web/src/lib/error-toast.ts`
**Changes**: When `recoveryUrl` is present and no existing code-specific action applies, render a navigation action

```typescript
// Priority order for toast actions:
// 1. Specific code-based actions (ORG_MEMBERSHIP_REVOKED → redirect, 401 → sign in, 402 → upgrade)
// 2. recoveryUrl from API response (new — navigates to the suggested page)
// 3. Generic onRetry callback (existing)
// 4. No action (existing)

// After existing code-specific handlers, before generic onRetry:
if (formatted.recoveryUrl && isInternalPath(formatted.recoveryUrl) && currentPath !== formatted.recoveryUrl) {
  const label = recoveryLabelFromPath(formatted.recoveryUrl);
  action = { label, onClick: () => { window.location.href = formatted.recoveryUrl!; } };
}

// Helper: prevent open-redirect via malicious API responses
const isInternalPath = (url: string) => url.startsWith('/') && !url.startsWith('//') && !url.includes('://');

// Helper: derive descriptive label from path (not generic "Go to page")
const recoveryLabelFromPath = (url: string): string => {
  if (url.includes('billing')) return 'Upgrade plan';
  if (url.includes('integrations')) return 'Go to Integrations';
  if (url.includes('settings')) return 'Go to Settings';
  return 'View details';
};
```

**Navigation**: Uses `window.location.href` (NOT `router.push`) because `error-toast.ts` is a plain utility function, not a React component — it has no access to `useRouter()`. This matches existing navigation patterns in the file (lines 36, 41, 45, 51).

**Security**: The `isInternalPath` guard prevents open-redirect attacks where a compromised API response sets `recoveryUrl` to an external URL. Only paths starting with `/` and not containing `://` are allowed.

**Accessibility**: Toasts with recovery actions already get `persistent: true` via existing logic (`const persistent = formatted.persistent || !!action` at line 57). No additional change needed.

#### 8. InlineError Component Update (contextual rendering)
**File**: `apps/web/src/components/ui/inline-error.tsx`
**Changes**: Accept optional `recoveryUrl` prop and render as a subtle inline link

```typescript
// Add to existing InlineErrorProps (which already has message, detail, onRetry, retrying, compact, visible, className):
interface InlineErrorProps {
  // ... existing props
  recoveryUrl?: string;
  recoveryLabel?: string;
}

// Render recovery link when present (with accessible label):
{recoveryUrl && (
  <Link
    href={recoveryUrl}
    className="text-sm underline ml-2"
    aria-label={recoveryLabel || `Fix: ${message}`}
  >
    {recoveryLabel || 'View details'}
  </Link>
)}
```

InlineError is used in 13+ places across the app. Recovery links are **opt-in** — existing callers are unaffected (props are optional). Callers will be incrementally updated in follow-up PRs to pass `recoveryUrl` where appropriate. The most impactful first targets: integrations page (`fetchError`), deploy-safety settings, and billing status.

#### 9. Tests

**File**: `apps/api/src/common/app-exception.test.ts` (UPDATE EXISTING — file has 5 existing tests covering code, status, message, details, recoverable)
```
describe('AppException — recovery fields')
  it('includes recoveryHint in response body when provided')
  it('includes recoveryUrl in response body when provided')
  it('omits recoveryHint from response body when not provided')
  it('exposes recoveryHint and recoveryUrl as instance properties')
```

**File**: `apps/api/src/common/exception-filter.test.ts` (UPDATE EXISTING)
```
describe('GlobalExceptionFilter — recovery fields')
  it('includes recoveryHint in HTTP response when AppException has it')
  it('includes recoveryUrl in HTTP response when AppException has it')
  it('omits recovery fields from HTTP response when AppException does not have them')
```

**File**: `apps/web/src/lib/format-error.test.ts` (CREATE NEW — this file does not exist on disk)
```
describe('formatError — recovery fields')
  it('includes recoveryUrl in output when ApiError has it')
  it('uses recoveryHint as description fallback when no CODE_MESSAGES description exists')
  it('does NOT override existing CODE_MESSAGES description with recoveryHint (e.g., NOT_FOUND has handler but no description — hint fills in)')
  it('handles missing recoveryHint gracefully (no undefined in output)')
```

**File**: `apps/web/src/lib/error-toast.test.ts` (CREATE NEW)
```
describe('showErrorToast — recoveryUrl')
  it('renders navigation action when formatted.recoveryUrl is present and is internal path')
  it('does NOT render recovery action when already on the same page as recoveryUrl')
  it('prioritizes code-specific actions (401, 402, ORG_MEMBERSHIP_REVOKED) over recoveryUrl')
  it('rejects full external URLs like https://evil.com (open-redirect prevention)')
  it('rejects protocol-relative URLs like //evil.com (open-redirect prevention)')
  it('derives descriptive label from path (not generic "Go to page")')
  it('sets persistent duration when recovery action is present')
```

### Tests (TDD):

> Use the `manage-tests` skill (planning mode) to generate detailed specs for this phase.

#### Unit Tests:
- `AppException`: New fields stored as instance properties, serialized in super() call
- `GlobalExceptionFilter`: New fields included in HTTP response body for AppException instances
- `formatError()`: recoveryUrl passed through, recoveryHint used as fallback only, existing descriptions not overridden
- `showErrorToast()`: recoveryUrl action rendering, open-redirect prevention, action priority order, label derivation

### Success Criteria:

#### Automated Verification:
- [ ] `app-exception.test.ts` updated with 4 new test cases (alongside 5 existing), all passing
- [ ] `exception-filter.test.ts` updated with 3 new test cases (alongside 11 existing), all passing
- [ ] `format-error.test.ts` created with 4 test cases, all passing
- [ ] `error-toast.test.ts` created with 6 test cases, all passing
- [ ] `ApiErrorResponse` in shared package includes `recoveryHint` and `recoveryUrl` fields
- [ ] `ApiError` class in api-client.ts includes `recoveryHint` and `recoveryUrl` fields
- [ ] Type checking passes across all packages: `pnpm turbo build`
- [ ] Lint passes: `pnpm turbo lint`
- [ ] Web tests pass: `pnpm --filter @tinyops/web vitest run src/lib/format-error.test.ts src/lib/error-toast.test.ts`

#### Manual Verification:
- [ ] Trigger PLAN_LIMIT_EXCEEDED — toast shows existing description (with usage count), "Upgrade plan" recovery link to `/settings?tab=billing`
- [ ] Trigger integration NOT_FOUND — toast shows recovery hint as description fallback (CODE_MESSAGES has handler but no description), "Go to Integrations" link
- [ ] Trigger YAML validation error on slackChannel with "#deploys" — toast shows specific hint about removing # prefix
- [ ] Trigger YAML validation error on slackChannel with quotes — toast shows generic "remove special characters" hint (NOT the # prefix hint)
- [ ] Verify `recoveryUrl` pointing to external URL (e.g., `https://evil.com`) is rejected by `isInternalPath` guard
- [ ] Verify InlineError component accepts `recoveryUrl` prop and renders accessible link
- [ ] Verify existing error flows still work correctly (no regression)
- [ ] Verify toasts with recovery actions are persistent (auto-dismiss skipped due to existing `!!action` logic)

---

## Testing Strategy

Tests are **TDD and embedded in each phase** — not a trailing section. Each phase specifies:
- Exact test file path and name
- Mock strategy with specific modules to mock
- Every test case with describe/it structure
- Success criteria including automated verification commands

**Testing pyramid for this issue:**
- **Unit tests**: ~115 new test cases across 11 files (Phases 1-5 + Phase 7 across API and web packages)
- **Guard metadata tests**: ~10 test cases verifying decorator correctness (Phase 3)
- **No E2E tests**: All verification is at the unit/isolated level — services are tested against mocked dependencies
- **Discovered source bugs/gaps documented via tests**: 4 issues captured with comments (checkHealth AbortController, triggerRollback Redis throw, RoleFreshnessGuard DB failure, rollback cooldown vague timing)

**Running all new API tests:**
```bash
cd apps/api && pnpm vitest run \
  src/modules/deploy-safety/health-check.service.test.ts \
  src/modules/deploy-safety/deploy-safety.service.test.ts \
  src/modules/billing/billing.controller.test.ts \
  src/modules/integrations/integrations.service.test.ts \
  src/modules/packs/pack-settings.service.test.ts \
  src/modules/auth/guards/role-freshness.guard.test.ts \
  src/common/app-exception.test.ts \
  src/common/exception-filter.test.ts
```

**Running all new web tests:**
```bash
pnpm --filter @tinyops/web vitest run \
  src/lib/format-error.test.ts \
  src/lib/error-toast.test.ts
```

## Performance Considerations

- All tests use mocked dependencies — no real DB, Redis, or network calls
- Tests using `vi.useFakeTimers()` (Phases 4, 5) run instantly without real time delays
- Tests using `flushPromises()` (Phase 4) add negligible overhead (single microtask tick)
- Each test file can run independently in under 2 seconds
- The `test:critical` CI job adds ~30 seconds to CI pipeline (parallel with existing test job, no service containers needed)
- No impact on production runtime — tests only

## References

- Original issue: GitHub #232
- Business review: Score 8.7/10 — BUILD, high-priority, phased execution
- Consumer review: "Testing the dashboard while skipping the brakes"
- UX review: Score 6/10 — opaque error UX for critical failure modes
- Existing test patterns: `apps/api/src/modules/billing/stripe-webhook.service.test.ts`
- DB mock fixture: `apps/api/src/test/fixtures/db-mock.ts`
- Guard test patterns: `apps/api/src/modules/auth/guards/roles.guard.test.ts`
- AppException source: `apps/api/src/common/app-exception.ts`
- GlobalExceptionFilter: `apps/api/src/common/exception-filter.ts`
- ApiErrorResponse shared type: `packages/shared/src/types/api-error.ts`
- ApiError client class: `apps/web/src/lib/api-client.ts`
- Error formatter: `apps/web/src/lib/format-error.ts`
- Error toast: `apps/web/src/lib/error-toast.ts`
- InlineError component: `apps/web/src/components/ui/inline-error.tsx`
- Vitest config: `apps/api/vitest.config.ts`
- CI workflow: `.github/workflows/ci.yml`
