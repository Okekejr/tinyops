## AI Context Summary

- **Purpose**: Add comprehensive test coverage to 5 critical services (billing, enforcement, team, rules, policies) and expand stripe-webhook tests
- **Use When**: Implementing test files for issue #142; reviewing test patterns for these service modules
- **Key Components**: BillingService, EnforcementService, TeamService, RulesService, PoliciesService, StripeWebhookService
- **Critical Dependencies**: Vitest, @tinyops/db (Drizzle), @tinyops/shared (PLAN_LIMITS), Stripe SDK, BullMQ, ioredis, EmailProvider, AuditWriterService
- **Common Patterns**: vi.mock for Drizzle DB, vi.fn() for service mocks, chainable proxy for DB queries, factory functions for test data, AppException assertions
- **Related Files**: `apps/api/src/modules/billing/billing.service.ts`, `apps/api/src/modules/policies/enforcement.service.ts`, `apps/api/src/modules/team/team.service.ts`, `apps/api/src/modules/rules/rules.service.ts`, `apps/api/src/modules/policies/policies.service.ts`

# Critical Service Test Coverage — Implementation Plan

Issue: [#142](https://github.com/Okekejr/tinyops/issues/142)
Branch: `feature/critical-service-test-coverage`

## Skills To Be Used

- **manage-tests**: Use across all 6 phases for writing tests following project standards

## Overview

Five critical services that handle billing, policy enforcement, team management, rule CRUD, and policy lifecycle have zero test coverage. These services total ~2,339 lines of code covering money flows, authorization, compliance enforcement, and team mutations. Additionally, the existing `stripe-webhook.service.test.ts` only covers happy paths.

This plan adds comprehensive unit tests to all 5 services and expands the webhook tests, using the existing Vitest patterns established in 13 already-tested services.

## Current State Analysis

### What exists:
- 13/29 API services have test coverage (45%)
- Vitest framework configured with `vitest run` script
- Established patterns: chainable DB proxy mocks, `vi.fn()` service mocks, factory functions for test data
- Test files live alongside source files as `*.test.ts`

### Key Discoveries:
- `BillingService` (459 LOC) instantiates `EmailProvider` directly (not injected), and uses a module-level `getStripe()` singleton — both need `vi.mock()` (`billing.service.ts:15-22`, `billing.service.ts:37`)
- `EnforcementService` (444 LOC) has 3 constructor-injected dependencies making it cleanly testable (`enforcement.service.ts:34-38`)
- `TeamService` (653 LOC) uses a module-level `sendEmail()` function calling `fetch()` directly — needs `vi.spyOn(globalThis, 'fetch')` (`team.service.ts:24-38`)
- `RulesService` (406 LOC) has 3 injected deps (parser, validator, scheduler) — straightforward mocking (`rules.service.ts:13-17`)
- `PoliciesService` (377 LOC) has 1 injected dep (integrationsService) and uses `db.query.policies.findFirst()` — needs query mock (`policies.service.ts:10`)
- Existing DB mock pattern from `overrides.service.test.ts` supports `select/from/where/limit/returning/insert/values/update/set` chains
- All services throw `AppException` with `{ code, message, status, recoverable?, details? }` signature

### What's missing:
- Zero test files for: `billing.service.ts`, `enforcement.service.ts`, `team.service.ts`, `rules.service.ts`, `policies.service.ts`
- `stripe-webhook.service.test.ts` lacks: invalid metadata, duplicate events, malformed line items, error scenarios

## What We're NOT Doing

- Integration tests against real databases or Stripe APIs
- E2E tests for full request/response cycles
- Controller-level tests (controllers are thin wrappers)
- Refactoring any service code — tests verify current behavior
- Testing private helper methods directly — tested through public method paths

## Implementation Approach

**TDD-adjacent**: Write tests that validate the existing implementation. Each phase produces one test file. Phases are ordered by business risk (P0-P4 from the business review) plus a bonus phase for webhook expansion.

**Mocking strategy**: Follow existing patterns exactly:
- Drizzle DB: chainable proxy via `vi.mock('@tinyops/db', ...)`
- Drizzle ORM functions: `vi.mock('drizzle-orm', ...)`
- Injected services: `vi.fn()` mocks passed via constructor
- Module-level singletons (Stripe, email): `vi.mock()` at module level
- Environment variables: `vi.stubEnv()`

**Test naming convention**: `describe('MethodName')` → `it('does X when Y')` — matches existing codebase style.

---

## DB Mock Convention

Each test file defines its own Drizzle chainable proxy inline via `vi.mock('@tinyops/db', ...)` at the top of the file — matching the pattern established by all 13 existing test files (overrides, analytics, executor, auth controller, etc.). No shared test utility is extracted.

The chainable proxy must support these methods per service needs:
- **Base chain**: `select`, `from`, `where`, `limit`, `offset`, `orderBy`, `returning`, `insert`, `values`, `update`, `set`, `delete`
- **Joins**: `innerJoin` (required for TeamService — used at lines 58, 454, 505, 546)
- **Query API**: `db.query.{table}.findFirst()` (required for PoliciesService — used in deduplication checks)

Each test file must include cleanup in `afterEach`:
```typescript
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});
```

---

## Phase 1: BillingService Tests (P0 — Money)

### Overview
Test all 10 public methods and 3 private helpers of `BillingService`. Focus areas: checkout flow, downgrade cascades, payment failure retry scheduling, rule re-enablement on recovery.

### Implementation:

#### 1. Test file
**File**: `apps/api/src/modules/billing/billing.service.test.ts`

#### Mock Setup:
- `vi.mock('@tinyops/db')` — chainable proxy for organizations, rules, executions, integrations, users, orgMembers tables
- `vi.mock('drizzle-orm')` — eq, and, sql, desc, gte, isNull stubs
- `vi.mock('stripe')` — mock Stripe constructor returning object with `customers.create`, `checkout.sessions.create`, `billingPortal.sessions.create`, `checkout.sessions.listLineItems`
- `vi.mock('bullmq')` — mock Queue constructor with `add`, `close` methods
- `vi.mock('ioredis')` — mock IORedis constructor with `quit` method
- `vi.mock('../integrations/providers/email.provider')` — mock `executeAction` method
- `vi.stubEnv('STRIPE_SECRET_KEY', 'sk_test_xxx')` — required for `getStripe()`
- `vi.stubEnv('FRONTEND_URL', 'https://app.tinyops.dev')`
- **Stripe singleton reset**: `getStripe()` caches a module-level `stripeInstance` (`billing.service.ts:13`). Use `vi.resetModules()` in `beforeEach` or re-import the module per test suite to prevent cached instances from leaking between tests.
- **Cleanup**: `afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); })`

#### Test Suites:

**`describe('createCheckoutSession')`** — 4 tests
- `it('creates Stripe customer when org has no stripeCustomerId')` — org.stripeCustomerId is null → calls `stripe.customers.create`, updates org, creates session
- `it('reuses existing Stripe customer when org has stripeCustomerId')` — org.stripeCustomerId set → skips customer creation, creates session
- `it('throws NOT_FOUND when org does not exist')` — empty DB result → AppException with NOT_FOUND
- `it('returns session URL')` — verify returned `{ url }` matches mock session.url

**`describe('createPortalSession')`** — 2 tests
- `it('creates portal session for org with Stripe customer')` — org has stripeCustomerId → calls billingPortal.sessions.create
- `it('throws NOT_FOUND when org has no Stripe customer')` — org.stripeCustomerId is null → AppException NOT_FOUND

**`describe('getUsage')`** — 3 tests
- `it('returns usage metrics with correct plan limits')` — org with 'pro' plan → returns pro limits from PLAN_LIMITS
- `it('defaults to free plan when org.plan is null')` — org.plan is null → uses free limits
- `it('throws NOT_FOUND when org does not exist')` — empty result → AppException NOT_FOUND

**`describe('getBillingStatus')`** — 4 tests
- `it('returns isBillingManager=true for org owner')` — userId matches org.ownerId
- `it('returns isBillingManager=true for admin role')` — orgMember role is 'admin'
- `it('returns isBillingManager=false for member role')` — orgMember role is 'member'
- `it('throws NOT_FOUND when org does not exist')` — empty result → AppException NOT_FOUND

**`describe('handleCheckoutCompleted')`** — 5 tests
- `it('updates org with new plan and re-enables disabled rules')` — full happy path: metadata has orgId, line items have priceId mapped to 'team' → org updated, rules re-enabled
- `it('returns early when metadata.orgId is missing')` — session.metadata.orgId undefined → no DB calls
- `it('returns early when subscriptionId is missing')` — session.subscription null → no DB calls
- `it('defaults to pro plan when priceId is not in PRICE_MAP')` — unmapped priceId → org.plan set to 'pro'
- `it('re-enables rules that were disabled by downgrade')` — 3 rules with disabledByDowngrade=true → all restored to previousMode

**`describe('handleSubscriptionUpdated')`** — 4 tests
- `it('updates org plan when priceId maps to a known plan')` — priceId in PRICE_MAP → plan updated
- `it('skips plan update when priceId is not in PRICE_MAP')` — unmapped priceId → no plan update
- `it('re-enables rules and resets payment when recovering from past_due')` — org.paymentStatus='past_due', subscription.status='active' → rules re-enabled, payment reset
- `it('returns early when org not found')` — no org with customerId → no updates

**`describe('handleSubscriptionDeleted')`** — 5 tests
- `it('downgrades to free and disables excess rules in FIFO order')` — org has 8 rules, free limit is 5 → 3 oldest disabled with disabledByDowngrade=true, previousMode preserved
- `it('sends downgrade email with correct disabled count')` — verify email sent with `disabledRuleCount`
- `it('handles org with rules within free limit')` — org has 3 rules, free limit 5 → no rules disabled, email sent with count=0
- `it('returns early when org not found')` — no org → no updates
- `it('preserves previousMode when disabling rules')` — rules in 'live' and 'shadow' modes → previousMode stored correctly per rule

**`describe('handlePaymentFailed')`** — 7 tests
- `it('marks org as past_due and sends failure email on first failure')` — org.paymentStatus='active' → set to 'past_due', email sent, retry jobs scheduled
- `it('increments attempt count on subsequent failures')` — org.paymentStatus='past_due' → paymentFailAttempts incremented, no new queue jobs
- `it('schedules 3 delayed email jobs on first failure')` — verify queue.add called 3 times with delays: 3d, 7d, 12d
- `it('returns early when invoice has no customer')` — invoice.customer null → no action
- `it('returns early when org is on free plan')` — org.plan='free' → no action
- `it('returns early when org already unpaid')` — org.paymentStatus='unpaid' → no action
- `it('handles Redis connection failure gracefully')` — ioredis constructor throws → webhook still succeeds, no unhandled error

**`describe('handlePaymentSucceeded')`** — 5 tests
- `it('re-enables rules and resets payment when recovering from unpaid')` — org.paymentStatus='unpaid' → rules re-enabled, payment fields reset
- `it('resets payment fields when recovering from past_due')` — org.paymentStatus='past_due' → payment fields reset, no rule re-enable
- `it('returns early when org already active')` — org.paymentStatus='active' → no action (idempotent)
- `it('returns early when org has no subscription')` — org.stripeSubscriptionId null → no action
- `it('returns early when org not found')` — no org → no action

**`describe('markDowngradeNotified')`** — 1 test
- `it('sets downgradeNotifiedAt timestamp')` — verify DB update with new Date()

**Total: 40 tests**

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/api test -- billing.service.test` passes
- [ ] All 40 tests pass
- [ ] No type errors: `pnpm --filter @tinyops/api tsc --noEmit`

---

## Phase 2: EnforcementService Tests (P1 — Trust)

### Overview
Test the `evaluatePoliciesForPR` method and all private helpers. Focus areas: circuit breaker state machine, timeout behavior, fail-open guarantees, status posting, PR comments, description formatting.

### Implementation:

#### 1. Test file
**File**: `apps/api/src/modules/policies/enforcement.service.test.ts`

#### Mock Setup:
- `vi.mock('@tinyops/db')` — chainable proxy for policyEvaluations table (insert + select for circuit breaker query)
- `vi.mock('drizzle-orm')` — eq, and, gte, sql stubs
- ConditionService: real instance (lightweight, no external deps) OR mock if needed
- IntegrationsService: `vi.fn()` mock with `fetchData`, `executeAction`
- PoliciesService: `vi.fn()` mock with `findByOrgAndRepo`, `updateStats`, `incrementErrorCount`, `tripCircuitBreaker`, `clearCircuitBreaker`
- `vi.stubEnv('FRONTEND_URL', 'https://app.tinyops.dev')`
- **Timeout testing technique**: Use `vi.spyOn(Date, 'now')` to return controlled values. First call returns `T`, second call (at deadline check, line 85) returns `T + 6000` (exceeding the 5s timeout). This is targeted and doesn't affect timers or other Date usage.
- **Cleanup**: `afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); })`

#### Test Suites:

**`describe('evaluatePoliciesForPR')`** — 12 tests

*Happy path:*
- `it('returns empty array when no policies match org/repo')` — findByOrgAndRepo returns [] → returns []
- `it('evaluates passing policy and posts success status')` — 1 policy, condition passes → status='success', passed=true, evaluation inserted
- `it('evaluates failing policy at advisory level — posts success')` — condition fails, level=advisory → status='success' (non-blocking)
- `it('evaluates failing policy at warn level — posts success and PR comment')` — condition fails, level=warn → status='success', PR comment posted
- `it('evaluates failing policy at block level — posts failure')` — condition fails, level=block → status='failure' (blocking)

*Timeout path:*
- `it('posts timeout status and inserts timeout record when deadline exceeded')` — mock Date.now to exceed 5s → status='success', status='timeout' in DB, passed=true (fail-open)
- `it('increments error count on timeout')` — verify `policiesService.incrementErrorCount` called

*Circuit breaker path:*
- `it('skips evaluation when circuit breaker is active (within 30 min)')` — policy.circuitBreakerTrippedAt = 10 min ago → status='success', circuit_breaker_skip in DB
- `it('clears circuit breaker and evaluates when cooldown elapsed (>= 30 min)')` — policy.circuitBreakerTrippedAt = 31 min ago → clearCircuitBreaker called, normal evaluation proceeds
- `it('trips circuit breaker when failure rate exceeds 80% with 5+ evals')` — mock recentEvals query: total=6, failed=5 → tripCircuitBreaker called

*Error/fail-open path:*
- `it('posts fail-open status when condition evaluation throws')` — conditionService.evaluateGroup throws → status='success' (fail-open), error recorded in DB
- `it('handles data fetch failure gracefully — sets data to null')` — integrationsService.fetchData throws → dataMap has null, evaluation continues

**`describe('status description formatting')`** — 5 tests (verified through evaluatePoliciesForPR by inspecting the `description` argument passed to `postCommitStatus`)
- `it('returns "All checks passing" when passed')` — passed=true → description includes 'All checks passing'
- `it('prefixes "Observing:" for advisory level')` — advisory + failed → description starts with 'Observing:'
- `it('prefixes "Warning:" for warn level')` — warn + failed → starts with 'Warning:'
- `it('shows raw message for block level')` — block + failed → no prefix
- `it('truncates description to 140 chars')` — long condition message → description.length <= 140, ends with '...'

**`describe('humanize condition failure messages')`** — 12 tests (verified through evaluatePoliciesForPR by constructing specific condition configs and checking the description argument to `postCommitStatus`)
- `it('humanizes gt operator')` — condition `{operator: 'gt', check: 'pr.lines_changed', value: 500}`, actualValue=100 → description contains 'PR size is 100 (must be > 500)'
- `it('humanizes lt operator')` — `{operator: 'lt', value: 500}`, actualValue=600 → contains '(limit: 500)'
- `it('humanizes gte operator')` — `{operator: 'gte', value: 2}`, actualValue=1 → contains '(must be >= 2)'
- `it('humanizes lte operator')` — `{operator: 'lte', value: 10}`, actualValue=15 → contains '(max: 10)'
- `it('humanizes eq operator')` — `{operator: 'eq', value: 'approved'}`, actualValue='pending' → contains '(expected: approved)'
- `it('humanizes contains operator')` — `{operator: 'contains', value: 'bug'}` → contains 'missing "bug"'
- `it('humanizes not_contains operator')` — `{operator: 'not_contains', value: 'WIP'}` → contains 'contains "WIP"'
- `it('humanizes matches operator')` — `{operator: 'matches', value: '^feat/'}` → contains 'doesn\'t match pattern'
- `it('humanizes any_match operator')` — `{operator: 'any_match', value: 'approved'}` → contains 'No match for'
- `it('humanizes none_match operator')` — `{operator: 'none_match', value: 'blocked'}` → contains 'matches "blocked" (not allowed)'
- `it('humanizes is_empty operator')` — `{operator: 'is_empty'}` → contains 'is not empty'
- `it('humanizes is_not_empty operator')` — `{operator: 'is_not_empty'}` → contains 'is empty'

**`describe('circuit breaker trip logic')`** — 4 tests (verified through evaluatePoliciesForPR by setting up a failing condition and controlling the DB query result for recent evaluations)
- `it('does not trip when fewer than 5 evaluations')` — mock recentEvals query returns total=4, failed=4 → `tripCircuitBreaker` NOT called
- `it('does not trip when failure rate is exactly 80%')` — total=5, failed=4 (80%) → NOT called (threshold is >0.8, not >=)
- `it('trips when failure rate exceeds 80% with 5+ evals')` — total=5, failed=5 (100%) → `tripCircuitBreaker` called
- `it('does not trip when failure rate is below threshold')` — total=10, failed=7 (70%) → NOT called

**`describe('PR comment posting')`** — 2 tests
- `it('posts PR comment only for warn level failures')` — warn + failed → `executeAction` called with 'pr_comment', body contains policy name and failed condition details
- `it('handles PR comment post failure gracefully')` — `executeAction` throws on 'pr_comment' → no unhandled error, evaluation still returns result

**`describe('concurrent evaluation')`** — 2 tests
- `it('evaluates multiple policies in parallel')` — 3 policies → all 3 evaluated, 3 status updates posted
- `it('continues evaluating remaining policies when one throws')` — 3 policies, middle one throws → first and third still produce results

**Total: 37 tests**

Note: `determineStatusState` is private and fully exercised through the `evaluatePoliciesForPR` happy path tests (advisory/warn/block level tests verify the correct status state is posted). No separate describe block needed.

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/api test -- enforcement.service.test` passes
- [ ] All 37 tests pass
- [ ] No type errors

---

## Phase 3: TeamService Tests (P2 — Expansion Revenue)

### Overview
Test all 16 public methods of `TeamService`. Focus areas: invitation lifecycle, role change authorization, ownership transfer atomicity, plan limit enforcement, audit logging, CSV export safety.

### Implementation:

#### 1. Test file
**File**: `apps/api/src/modules/team/team.service.test.ts`

#### Mock Setup:
- `vi.mock('@tinyops/db')` — chainable proxy for orgMembers, users, organizations, teamInvitations, auditEvents, failedAuditEvents. **Must support `.innerJoin()`** (used at lines 58, 454, 505, 546 for joining users to orgMembers/auditEvents).
- `vi.mock('drizzle-orm')` — eq, and, desc, sql, gt stubs
- `vi.mock('crypto', () => ({ randomBytes: vi.fn(() => Buffer.from('a'.repeat(32))) }))` — deterministic tokens
- AuditWriterService: `vi.fn()` mock with `write` method
- `vi.spyOn(globalThis, 'fetch')` — mock email sending via Resend API
- `vi.stubEnv('EMAIL_API_KEY', 'test-key')`
- `vi.stubEnv('FRONTEND_URL', 'https://app.tinyops.dev')`
- **Cleanup**: `afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); })`

#### Test Suites:

**`describe('listMembers')`** — 3 tests
- `it('returns members with joined user details')` — org has 2 members → returns array with name, email, avatarUrl from users table via innerJoin
- `it('returns empty array when org has no members')` — no orgMembers rows → returns []
- `it('orders members by createdAt')` — 3 members → returned in creation order (ascending)

**`describe('sendInvitation')`** — 10 tests
- `it('creates invitation for new user and sends email')` — no existing user, no existing invite → invitation inserted, email sent via fetch
- `it('auto-joins existing user who is not a member')` — user exists by email, not in orgMembers → orgMember created, audit logged with autoJoined=true, returns status='joined'
- `it('rejects invitation for user already in org')` — user exists and is member → throws CONFLICT
- `it('rejects invalid role')` — role='superadmin' → throws validation error
- `it('enforces plan member limit')` — memberCount >= limit → throws PLAN_LIMIT_EXCEEDED with details
- `it('allows invite when plan limit is unlimited (-1)')` — team plan with -1 limit → invitation created
- `it('rejects duplicate pending invitation that has not expired')` — existing pending invite with expiresAt > now → throws CONFLICT
- `it('reuses expired invitation with new token')` — existing invite with expiresAt < now → updates with new token/expiry
- `it('reuses used invitation slot with new token')` — existing invite with status='accepted' → updates with new token/expiry
- `it('sends email silently even when EMAIL_API_KEY is missing')` — no API key → fetch not called, no error thrown

**`describe('listInvitations')`** — 3 tests
- `it('returns pending invitations by default, max 50, newest first')` — 3 pending invites → returned ordered by createdAt desc
- `it('filters by status when provided')` — status='revoked' → only revoked invitations returned
- `it('returns empty array when no invitations match')` — no matching invitations → returns []

**`describe('acceptInvitation')`** — 6 tests
- `it('accepts valid invitation and adds member to org')` — valid token, pending, not expired, email matches → invitation status='accepted', orgMember created, audit logged
- `it('rejects invalid token')` — token not found → throws NOT_FOUND
- `it('rejects already-used invitation')` — status='accepted' → throws CONFLICT
- `it('rejects expired invitation')` — expiresAt < now → throws GONE (recoverable=false)
- `it('rejects email mismatch')` — userEmail != invitation.email → throws FORBIDDEN (recoverable=false)
- `it('atomically updates invitation and creates member')` — verify both operations happen in sequence

**`describe('resendInvitation')`** — 3 tests
- `it('resends email for pending invitation')` — pending invite → email sent with same token
- `it('throws NOT_FOUND for missing invitation')` — no invite found
- `it('rejects non-pending invitation')` — status='revoked' → throws error

**`describe('revokeInvitation')`** — 3 tests
- `it('revokes pending invitation')` — pending invite → status set to 'revoked'
- `it('throws NOT_FOUND for missing invitation')` — no invite found
- `it('rejects non-pending invitation')` — status='accepted' → throws error

**`describe('changeRole')`** — 5 tests
- `it('changes member role from member to admin as owner')` — actorRole='owner', newRole='admin' → role updated, audit logged with before/after
- `it('changes member role from admin to member as owner')` — actorRole='owner', newRole='member' → role updated
- `it('rejects admin promotion by non-owner')` — actorRole='admin', newRole='admin' → throws FORBIDDEN
- `it('rejects changing owner role directly')` — target member.role='owner' → throws FORBIDDEN
- `it('rejects invalid role')` — newRole='superadmin' → throws validation error

**`describe('removeMember')`** — 5 tests
- `it('removes member from org')` — valid member → deleted from orgMembers, audit logged
- `it('rejects self-removal')` — actorId === memberId → throws FORBIDDEN
- `it('rejects removing the owner')` — target is owner → throws FORBIDDEN
- `it('rejects removing last admin')` — only 1 admin/owner in org → throws FORBIDDEN
- `it('allows removing admin when other admins exist')` — 2+ admins → removal succeeds

**`describe('transferOwnership')`** — 4 tests
- `it('transfers ownership to admin member')` — new owner is admin → org.ownerId updated, new owner role='owner', old owner role='admin', audit logged
- `it('rejects transfer to non-admin')` — target role='member' → throws FORBIDDEN
- `it('rejects transfer to non-member')` — target not in org → throws NOT_FOUND
- `it('updates all three records atomically')` — verify org update + 2 member updates happen in transaction

**`describe('getActivity')`** — 3 tests
- `it('returns paginated activity with cursor')` — audit events exist → returns data with nextCursor when hasMore
- `it('filters by action type')` — filter='team' → LIKE 'team%' applied
- `it('returns empty data when no events')` — no audit events → empty array

**`describe('searchAuditLog')`** — 3 tests
- `it('returns results with offset pagination and total count')` — events exist → returns data, total, page, pageSize
- `it('applies all optional filters')` — action, actorId, resourceType, from, to, search all provided → all WHERE clauses applied
- `it('returns empty results for unmatched search')` — no matches → empty data, total=0

**`describe('exportAuditLog')`** — 3 tests
- `it('exports audit events as CSV with headers')` — events exist → CSV string with header row + data rows
- `it('sanitizes CSV injection characters')` — event with metadata containing '=cmd' → escaped with leading quote
- `it('applies date range filters')` — from/to provided → filtered results

**`describe('getAuditHealth')`** — 3 tests
- `it('returns healthy status when no failed events')` — failedCount=0 → status='healthy', coverage=100
- `it('returns degraded status when failed events exist')` — failedCount > 0 → status='degraded', coverage < 100
- `it('defaults to 100% coverage when zero total events')` — no events → coverage=100

**`describe('getFailedAuditEvents')`** — 2 tests
- `it('returns failed audit events ordered newest first, max 50')` — 3 failed events → returned in desc createdAt order
- `it('returns empty array when no failed events')` — no rows → returns []

**`describe('getApprovalSettings / updateApprovalSettings')`** — 2 tests
- `it('returns approval settings for org')` — settings exist → returns record
- `it('updates approval settings with new timestamp')` — new settings → updatedAt set

**Total: 58 tests**

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/api test -- team.service.test` passes
- [ ] All 58 tests pass
- [ ] No type errors

---

## Phase 4: RulesService Tests (P3 — Quota Enforcement)

### Overview
Test all 14 public methods of `RulesService`. Focus areas: plan limit enforcement, webhook secret handling, batch operations, pack lifecycle, scheduler integration.

### Implementation:

#### 1. Test file
**File**: `apps/api/src/modules/rules/rules.service.test.ts`

#### Mock Setup:
- `vi.mock('@tinyops/db')` — chainable proxy for rules table. **Must support `.offset()`** for `findByOrg` pagination.
- `vi.mock('drizzle-orm')` — eq, and, sql, isNull stubs
- `vi.mock('crypto', () => ({ randomBytes: vi.fn(() => Buffer.from('a'.repeat(32))) }))` — deterministic secrets
- RuleParserService: `vi.fn()` mock with `parseOne`, `parse`
- RuleValidatorService: `vi.fn()` mock with `validate`
- SchedulerService: `vi.fn()` mock with `registerRule`, `removeRule`, `updateRule`
- **Cleanup**: `afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); })`

#### Test Suites:

**`describe('create')`** — 6 tests
- `it('parses, validates, and inserts rule')` — happy path → parser.parseOne called, validator.validate called, DB insert, scheduler.registerRule called
- `it('generates webhook secret when trigger type is webhook')` — trigger.type='webhook' → webhookSecret stored (32-byte hex)
- `it('does not generate webhook secret for non-webhook triggers')` — trigger.type='schedule' → webhookSecret is null
- `it('enforces plan rule limit')` — currentCount >= limit → throws PLAN_LIMIT_EXCEEDED
- `it('allows creation when plan limit is unlimited (-1)')` — business plan → no limit check blocks
- `it('handles scheduler registration failure gracefully')` — scheduler.registerRule throws → rule still created (best-effort)

**`describe('createBatch')`** — 5 tests
- `it('creates multiple rules from YAML')` — 3 valid rules → all 3 created, returns {created: 3}
- `it('throws when no valid rules parsed')` — parser returns empty → throws error
- `it('enforces aggregate limit check')` — 3 rules but only 2 slots remaining → throws PLAN_LIMIT_EXCEEDED with remaining capacity
- `it('validates each rule individually')` — 3 rules → validator.validate called 3 times
- `it('allows batch for unlimited plan')` — business plan (limit=-1) → all created

**`describe('findByIdAndOrg')`** — 2 tests
- `it('returns rule when it exists and belongs to org')` — rule found → returns rule object
- `it('returns null when rule does not exist or belongs to different org')` — no matching row → returns null

**`describe('findById')`** — 2 tests
- `it('returns rule when it exists')` — rule found → returns rule object
- `it('returns null when rule does not exist')` — no matching row → returns null

**`describe('findByOrg')`** — 3 tests
- `it('returns paginated rules with total count')` — 10 rules, page=1, pageSize=5 → returns 5 data rows, total=10, totalPages=2
- `it('calculates correct offset for page 2')` — page=2, pageSize=5 → offset=5
- `it('returns empty data with zero total when org has no rules')` — no rules → data=[], total=0, totalPages=0

**`describe('update')`** — 4 tests
- `it('updates rule and refreshes scheduler')` — rule exists → parsed, validated, DB updated, scheduler.updateRule called with old/new config
- `it('throws NOT_FOUND when rule does not exist')` — no rule → AppException NOT_FOUND
- `it('updates scheduler based on mode')` — disabled mode → scheduler.removeRule; live mode → scheduler.registerRule
- `it('preserves org ownership check')` — rule belongs to different org → NOT_FOUND

**`describe('delete')`** — 3 tests
- `it('deletes rule and cleans up scheduler')` — rule exists → scheduler.removeRule called, DB delete
- `it('throws NOT_FOUND when rule does not exist')` — no rule → NOT_FOUND
- `it('handles scheduler cleanup failure gracefully')` — scheduler throws → rule still deleted

**`describe('toggle')`** — 2 tests
- `it('toggles disabled rule to live')` — mode='disabled' → set to 'live'
- `it('toggles live rule to disabled')` — mode='live' → set to 'disabled'

**`describe('setMode')`** — 4 tests
- `it('sets rule to shadow mode and resets counters')` — mode='shadow' → shadowHitCount/shadowMissCount reset to 0
- `it('sets rule to disabled and removes from scheduler')` — mode='disabled' → scheduler.removeRule called
- `it('sets rule to live and registers with scheduler')` — mode='live' → scheduler.registerRule called
- `it('throws NOT_FOUND when rule does not exist')` — no rule → NOT_FOUND

**`describe('rotateWebhookSecret')`** — 3 tests
- `it('generates new secret and stores old with 24h expiry')` — webhook rule → new secret, previousWebhookSecret=old, previousSecretExpiresAt=now+24h
- `it('throws when rule has no webhook secret')` — non-webhook rule → throws error
- `it('throws NOT_FOUND when rule does not exist')` — no rule → NOT_FOUND

**`describe('setHmacSecret')`** — 2 tests
- `it('creates HMAC secret when enabled=true')` — enabled=true → 32-byte hex stored
- `it('clears HMAC secret when enabled=false')` — enabled=false → hmacSecret set to null

**`describe('activatePack')`** — 4 tests
- `it('activates pack by creating all rules')` — 3 rules in pack → all 3 inserted with packId
- `it('throws CONFLICT when pack already active')` — existing pack rules found → throws CONFLICT
- `it('skips scheduler registration for webhook triggers')` — webhook trigger → scheduler.registerRule NOT called
- `it('registers non-webhook triggers with scheduler')` — schedule trigger → scheduler.registerRule called

**`describe('deactivatePack')`** — 3 tests
- `it('deletes all pack rules and cleans up scheduler')` — 3 pack rules → scheduler cleanup for non-webhook, all deleted
- `it('skips scheduler cleanup for webhook rules')` — webhook rules → scheduler.removeRule NOT called
- `it('handles empty pack gracefully')` — no pack rules found → no error

**`describe('countByOrg')`** — 2 tests
- `it('counts only non-pack rules')` — 5 rules (3 custom, 2 pack) → returns 3
- `it('returns 0 when org has no rules')` — no rules → returns 0

**Total: 45 tests**

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/api test -- rules.service.test` passes
- [ ] All 45 tests pass
- [ ] No type errors

---

## Phase 5: PoliciesService Tests (P4 — Lifecycle)

### Overview
Test all 18 public methods of `PoliciesService`. Focus areas: deduplication, slug generation, enforcement level promotion, circuit breaker state management, plan limits, provider validation.

### Implementation:

#### 1. Test file
**File**: `apps/api/src/modules/policies/policies.service.test.ts`

#### Mock Setup:
- `vi.mock('@tinyops/db')` — chainable proxy for policies, policyEvaluations, organizations tables; also mock `db.query.policies.findFirst` for deduplication checks. **Must support `.offset()`** for `getEvaluations` pagination.
- `vi.mock('drizzle-orm')` — eq, and, sql, desc stubs
- IntegrationsService: `vi.fn()` mock with `listByOrg` (called at `policies.service.ts:297` for provider validation)
- **Cleanup**: `afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); })`

#### Test Suites:

**`describe('create')`** — 7 tests
- `it('creates policy with advisory enforcement level by default')` — no enforcementLevel in input → set to 'advisory', advisoryStartedAt set
- `it('generates unique slug from name')` — name='PR Size Check' → slug='pr-size-check'
- `it('appends suffix when slug collides')` — existing slug='pr-size-check' → generates 'pr-size-check-2'
- `it('falls back to timestamp suffix after 20 retries')` — 20 collisions → slug ends with base36 timestamp
- `it('enforces plan policy limit')` — count >= limit → throws PLAN_LIMIT_EXCEEDED
- `it('rejects duplicate templateId for active policy')` — existing active policy with same templateId → throws CONFLICT
- `it('rejects duplicate name for active policy')` — existing active policy with same name → throws CONFLICT

**`describe('findAll')`** — 2 tests
- `it('returns all policies for org sorted by createdAt desc')` — 3 policies → returned newest first
- `it('returns empty array when org has no policies')` — no policies → empty array

**`describe('findById')`** — 7 tests
- `it('returns policy with readyToPromote=true when advisory >= 7 days and >= 10 evals')` — advisoryStartedAt=8 days ago, evaluationCount=15 → readyToPromote=true
- `it('returns readyToPromote=false when advisory < 7 days')` — advisoryStartedAt=6 days ago, evaluationCount=15 → readyToPromote=false
- `it('returns readyToPromote=false when evaluations < 10')` — advisoryStartedAt=8 days ago, evaluationCount=9 → readyToPromote=false
- `it('returns readyToPromote=true at exactly 7 days and 10 evals boundary')` — advisoryStartedAt=exactly 7 days ago, evaluationCount=10 → readyToPromote=true (>= 7 and >= 10)
- `it('returns readyToPromote=false when enforcement level is block')` — enforcementLevel='block' → readyToPromote=false regardless of age/evals
- `it('scopes to org when orgId provided')` — orgId in query → WHERE includes orgId
- `it('throws NOT_FOUND when policy does not exist')` — no policy → AppException NOT_FOUND

**`describe('findByOrgAndRepo')`** — 3 tests
- `it('returns active policies matching specific repo')` — policy.repos includes repo → returned
- `it('returns policies with empty repos array (applies to all)')` — policy.repos=[] → returned for any repo
- `it('excludes inactive policies')` — isActive=false → not returned

**`describe('getEvaluations')`** — 3 tests
- `it('returns paginated evaluations for policy sorted by evaluatedAt desc')` — 5 evaluations, page=1, pageSize=3 → returns 3 rows newest first
- `it('calculates correct offset for page 2')` — page=2, pageSize=3 → offset=3
- `it('returns empty array when no evaluations exist')` — no rows → returns []

**`describe('update')`** — 3 tests
- `it('updates policy fields')` — new name/conditions → DB updated
- `it('resets advisory stats when enforcement level changes')` — enforcementLevel changed → advisoryStartedAt reset, evaluationCount/passCount/failCount reset to 0
- `it('does not reset stats when enforcement level unchanged')` — same level → stats preserved

**`describe('promote')`** — 4 tests
- `it('promotes advisory to warn')` — enforcementLevel='advisory' → set to 'warn', advisory stats reset
- `it('promotes warn to block')` — enforcementLevel='warn' → set to 'block'
- `it('throws FORBIDDEN when already at block level')` — enforcementLevel='block' → throws FORBIDDEN
- `it('resets evaluation counts on promotion')` — evaluationCount/passCount/failCount reset to 0

**`describe('delete')`** — 2 tests
- `it('deletes policy by ID')` — policy exists → deleted from DB
- `it('deletes by ID without org-scoping validation')` — documents that `policies.service.ts:149-152` has no org ownership check; any caller with a policy ID can delete. This test passes any orgId and verifies deletion still occurs.

**`describe('activate / deactivate')`** — 2 tests
- `it('sets isActive to true on activate')` — deactivated policy → isActive=true
- `it('sets isActive to false on deactivate')` — active policy → isActive=false

**`describe('updateStats')`** — 2 tests
- `it('increments passCount when passed=true')` — passed=true → passCount +1, evaluationCount +1
- `it('increments failCount when passed=false')` — passed=false → failCount +1, evaluationCount +1

**`describe('circuit breaker methods')`** — 4 tests
- `it('tripCircuitBreaker sets trippedAt and increments tripCount')` — tripCircuitBreaker called → circuitBreakerTrippedAt=now, tripCount +1
- `it('resetCircuitBreaker clears all circuit breaker state')` — resetCircuitBreaker called → trippedAt=null, tripCount=0, errorCount=0
- `it('clearCircuitBreaker only clears trippedAt')` — clearCircuitBreaker called → trippedAt=null, tripCount preserved, errorCount preserved
- `it('incrementErrorCount increments by 1')` — called → errorCount +1

**`describe('pauseAll / resumeAll')`** — 2 tests
- `it('pauseAll deactivates all active policies for org')` — 3 active policies → all set isActive=false
- `it('resumeAll activates all inactive policies for org')` — 2 inactive policies → all set isActive=true

**`describe('validateConditionProviders')`** — 3 tests
- `it('returns no warnings when all providers are connected')` — all providers active → empty warnings array
- `it('returns warnings for disconnected providers')` — github not connected → warning includes 'github'
- `it('handles provider check failure gracefully')` — integrationsService throws → warning returned

**`describe('enforcePolicyLimit')`** — 3 tests (tested via `create`)
- `it('allows creation when under limit')` — count < limit → no error
- `it('throws when at limit')` — count >= limit → PLAN_LIMIT_EXCEEDED
- `it('allows unlimited policies for business plan')` — limit=-1 → no error

**Total: 47 tests**

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/api test -- policies.service.test` passes
- [ ] All 47 tests pass
- [ ] No type errors

---

## Phase 6: Stripe Webhook Service Test Expansion (Bonus)

### Overview
Expand the existing `stripe-webhook.service.test.ts` to cover error scenarios, edge cases, and the `verifyAndConstruct` method that are currently missing.

### Implementation:

#### 1. Expand existing test file
**File**: `apps/api/src/modules/billing/stripe-webhook.service.test.ts`

#### Additional Mock Setup:
- `vi.mock('./billing.service', () => ({ getStripe: vi.fn() }))` — mock `getStripe()` for `verifyAndConstruct` tests
- `vi.stubEnv('STRIPE_WEBHOOK_SECRET', 'whsec_test')` — required for signature verification
- **Module-level set reset**: `processedEvents` at `stripe-webhook.service.ts:6` is module-level (not instance-level), so `new StripeWebhookService()` does NOT clear it. The set pruning describe block must use `vi.resetModules()` before its `beforeEach` to get a fresh module-level Set, then re-import `StripeWebhookService` via dynamic `await import()`. This prevents the 10,001 events from polluting other test suites.
- **Cleanup**: `afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); })`

#### New Test Cases to Add:

Note: The existing test file already covers: 5 happy-path event types, unknown event type handling, and event deduplication by ID. These are NOT re-tested.

**`describe('verifyAndConstruct')`** — 3 tests
- `it('constructs event from valid payload and signature')` — mock `stripe.webhooks.constructEvent` returns event → returns event
- `it('throws BadRequestException when STRIPE_WEBHOOK_SECRET is not set')` — env var missing → throws BadRequestException
- `it('throws when signature is invalid')` — `constructEvent` throws → error propagates

**`describe('error propagation')`** — 2 tests
- `it('propagates error when BillingService handler throws')` — `billing.handleCheckoutCompleted` rejects → `handleEvent` rejects with same error (no try/catch in `stripe-webhook.service.ts:33-58`)
- `it('propagates error for each event type handler')` — `billing.handlePaymentFailed` rejects → `handleEvent` rejects

**`describe('set pruning at 10,000 events')`** — 2 tests
- `it('prunes oldest 5,000 entries when set exceeds 10,000')` — process 10,001 unique events → set size reduced to ~5,001; the 10,001st event is still tracked
- `it('still deduplicates retained events after pruning')` — process event, prune, re-send same event that was retained → second call is no-op

**Total: 7 new tests**

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/api test -- stripe-webhook.service.test` passes
- [ ] All existing 7 + 7 new = 14 total tests pass
- [ ] No type errors

---

## Testing Strategy

Tests follow **TDD-adjacent** approach — written to verify existing behavior, not to drive new code:

- **Unit tests only** — no database, no external API calls, no network
- **Vitest** with `vi.fn()`, `vi.mock()`, `vi.spyOn()`, `vi.stubEnv()`
- **Drizzle mocking** via chainable proxy pattern (established in 5+ existing test files)
- **Factory functions** per test file for creating test data with partial overrides
- **AppException assertions** using `expect(...).rejects.toThrow()` and property checks
- Each phase is independently implementable and testable
- Tests written alongside implementation, not deferred

### Test Pyramid:
- **234 unit tests** across 6 phases (40 + 37 + 58 + 45 + 47 + 7)
- **0 integration tests** (out of scope)
- **0 E2E tests** (out of scope)

## Performance Considerations

- All tests use mocks — no real DB or API calls — so execution should be fast (<5s total)
- No `setTimeout` or `setInterval` in tests — EnforcementService timeout tests use `vi.spyOn(Date, 'now')` (targeted, no timer side effects)
- Parallel test execution supported (no shared mutable state between test files)

## Execution Order

| Order | Phase | File | Tests | Estimated Effort |
|-------|-------|------|-------|-----------------|
| 1 | Phase 1 | `billing.service.test.ts` | 40 | 2-3 hours |
| 2 | Phase 2 | `enforcement.service.test.ts` | 37 | 2-3 hours |
| 3 | Phase 3 | `team.service.test.ts` | 58 | 2.5-3 hours |
| 4 | Phase 4 | `rules.service.test.ts` | 45 | 2-2.5 hours |
| 5 | Phase 5 | `policies.service.test.ts` | 47 | 2-2.5 hours |
| 6 | Phase 6 | `stripe-webhook.service.test.ts` | 7 | 30 min |

**Total: 234 tests, ~11-14 hours of implementation**

## References

- Original ticket: [#142](https://github.com/Okekejr/tinyops/issues/142)
- Billing service: `apps/api/src/modules/billing/billing.service.ts`
- Enforcement service: `apps/api/src/modules/policies/enforcement.service.ts`
- Team service: `apps/api/src/modules/team/team.service.ts`
- Rules service: `apps/api/src/modules/rules/rules.service.ts`
- Policies service: `apps/api/src/modules/policies/policies.service.ts`
- Plan limits: `packages/shared/src/constants/limits.ts`
- Existing test pattern (DB mock): `apps/api/src/modules/policies/overrides.service.test.ts`
- Existing test pattern (service mock): `apps/api/src/modules/engine/executor.service.test.ts`
- Existing test pattern (external API): `apps/api/src/modules/integrations/providers/github.provider.test.ts`
