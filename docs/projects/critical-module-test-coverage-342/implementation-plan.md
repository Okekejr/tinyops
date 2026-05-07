## AI Context Summary

- **Purpose**: Add comprehensive test coverage to 5 untested critical modules: Export, Deletion, Organizations (deletion orchestration), Billing (reconciliation), PR Health Digest
- **Use When**: Implementing test files for issue #342; reviewing test patterns for these modules
- **Key Components**: ExportService, ExportProcessor, ExportExpiryService, DeletionPurgeProcessor, DeletionPurgeScheduler, OrganizationsService (deletion methods), BillingService (reconciliation methods), PrHealthDigestService
- **Critical Dependencies**: Vitest, @tinyops/db (Drizzle), BullMQ, ioredis, Stripe SDK, R2/StorageService, EmailQueueService, NotificationsService, AuditWriterService
- **Common Patterns**: vi.mock for Drizzle DB, vi.fn() for service mocks, chainable proxy for DB queries, factory functions for test data, AppException assertions
- **Related Files**: `apps/api/src/modules/export/`, `apps/api/src/modules/deletion/`, `apps/api/src/modules/organizations/organizations.service.ts`, `apps/api/src/modules/billing/billing.service.ts`, `apps/api/src/modules/pr-health/pr-health-digest.service.ts`

# Critical Module Test Coverage — Implementation Plan

Issue: [#342](https://github.com/Okekejr/tinyops/issues/342)
Branch: `fix/issue-342`

## Skills To Be Used

- **manage-tests**: Use across all 7 phases for writing tests following project standards

## Overview

Five critical modules totaling ~1,816 lines of production code have zero test coverage. These modules handle the most destructive and financially sensitive operations in the system: permanent data deletion, billing reconciliation, data export lifecycle, and automated health notifications. A single untested regression in any of these paths can cause irreversible data loss, incorrect billing, or compliance violations (GDPR Art. 17/20).

This plan adds comprehensive unit tests across 7 phases plus shared test infrastructure, ordered by blast radius (P0-P4 from the Business Architect Review), incorporating all findings from the Consumer Advocate and UX Strategist reviews.

## Current State Analysis

### What exists:
- 70+ test files across the API with consistent Vitest patterns
- Shared `createDbMock()` fixture at `apps/api/src/test/fixtures/db-mock.ts` (but inconsistently used — most test files duplicate inline)
- Drizzle ORM operator mocks at `apps/api/src/test/fixtures/drizzle-mock.ts`
- Entity factories: Organization, Rule, Approval, Execution, Schedule, Webhook
- Custom matchers: `expectAppException()`, `expectHttpException()`
- CI critical services job at `.github/workflows/ci.yml:89-113`
- Coverage threshold: 55% lines (global)

### Key Discoveries:
- Export module has 978 LOC with 12 data types, ZIP streaming, R2 upload, cancellation, expiry cron — zero tests
- Deletion module has 158 LOC performing irreversible hard DELETEs on organizations and users — zero tests
- Organizations deletion orchestration (177-324 in `organizations.service.ts`) coordinates billing cancellation + bulk email + audit — zero tests
- Billing reconciliation (`startReconciliation`, `runReconciliation`, `fixBillingDrift`, `syncOrgBillingWithStripe`) at lines 628-850 — zero tests
- PR Health Digest (290 LOC) has score calculation, 500-member cap, 20-hour cooldown, batch email — zero tests
- BullMQ processors (Export, Deletion) have no shared mock infrastructure
- StorageService (R2) used by Export has no mock fixture
- Existing `billing.service.test.ts` covers webhook handlers but NOT reconciliation methods
- Existing `organizations.service.test.ts` covers CRUD but NOT deletion orchestration methods

### What's missing:
- No BullMQ job/queue mock fixture (needed by Export, Deletion, PR Health)
- No StorageService mock fixture (needed by Export)
- No EmailQueueService mock pattern (needed by Deletion, Organizations)
- No export/deletion/finding factories
- Zero test files for: `export.service.ts`, `export.processor.ts`, `export-expiry.service.ts`, `deletion-purge.processor.ts`, `deletion-purge.scheduler.ts`, `pr-health-digest.service.ts`
- Zero test coverage for: `organizations.service.ts` lines 156-324 (deletion methods), `billing.service.ts` lines 628-850 (reconciliation)

## What We're NOT Doing

- Integration tests against real databases, Stripe, or R2
- E2E tests for full request/response cycles
- Controller-level tests (controllers are thin wrappers with existing guard tests)
- Refactoring any service code — tests verify current behavior
- Testing private helper methods directly — tested through public method paths
- Fixing the issues found by the Consumer Review (rate limit UX, 90s TTL, etc.) — those are separate issues
- Adding per-module coverage thresholds to vitest.config.ts (CI enhancement is out of scope)

## Implementation Approach

**TDD-adjacent**: Write tests that validate the existing implementation, exercising every critical branch including edge cases identified by the three reviews. Each phase produces one or more test files. Phases are ordered by blast radius (P0-P4).

**Mocking strategy**: Follow existing patterns exactly:
- Drizzle DB: chainable proxy via `vi.mock('@tinyops/db', ...)`
- Drizzle ORM functions: `vi.mock('drizzle-orm', ...)`
- Injected services: `vi.fn()` mocks passed via constructor
- Module-level singletons (Stripe, BullMQ): `vi.mock()` at module level
- Environment variables: `vi.stubEnv()`
- NEW: Shared BullMQ and Storage mock fixtures for reuse

**Test naming convention**: `describe('MethodName')` → `it('does X when Y')` — matches existing codebase style.

---

## Phase 0: Shared Test Infrastructure

### Overview
Create reusable mock fixtures and factories needed by all subsequent phases. This reduces duplication and ensures consistent behavior across test files.

### Implementation:

#### 1. BullMQ Mock Fixture
**File**: `apps/api/src/test/fixtures/bullmq-mock.ts`

```typescript
import { vi } from 'vitest';

export function createMockJob<T = unknown>(
  data: T,
  overrides: Record<string, unknown> = {},
) {
  return {
    id: 'job-1',
    data,
    progress: 0,
    updateProgress: vi.fn(),
    attemptsMade: 0,
    log: vi.fn(),
    ...overrides,
  };
}

export function createMockQueue(name = 'test-queue') {
  return {
    name,
    add: vi.fn().mockResolvedValue({ id: 'job-1' }),
    getRepeatableJobs: vi.fn().mockResolvedValue([]),
    removeRepeatableByKey: vi.fn().mockResolvedValue(undefined),
    close: vi.fn().mockResolvedValue(undefined),
  };
}
```

#### 2. Storage Service Mock Fixture
**File**: `apps/api/src/test/fixtures/storage-mock.ts`

```typescript
import { vi } from 'vitest';

export function createStorageMock() {
  return {
    uploadStream: vi.fn().mockResolvedValue(undefined),
    generateDownloadUrl: vi.fn().mockResolvedValue('https://r2.mock/presigned-url?expires=3600'),
    deleteObject: vi.fn().mockResolvedValue(undefined),
    getObjectSize: vi.fn().mockResolvedValue(1024),
  };
}
```

Note: `uploadStream` accepts `(key, stream, contentType)` matching the real `StorageService` signature. Tests assert behavior through `uploadStream.mock.calls` and `deleteObject.mock.calls` — no internal state coupling.

#### 3. Notifications Service Mock Fixture
**File**: `apps/api/src/test/fixtures/notifications-mock.ts`

```typescript
import { vi } from 'vitest';

export function createNotificationsMock() {
  return {
    notify: vi.fn().mockResolvedValue(undefined),
    getOrCreateUnsubscribeToken: vi.fn().mockResolvedValue('unsub-token-123'),
  };
}

export function createEmailQueueMock() {
  return {
    queueEmail: vi.fn().mockResolvedValue(undefined),
    queueEmailBulk: vi.fn().mockResolvedValue(undefined),
  };
}

export function createAuditWriterMock() {
  return {
    write: vi.fn().mockResolvedValue(undefined),
  };
}
```

#### 4. Export Factory
**File**: `apps/api/src/test/factories/export.factory.ts`

```typescript
import type { InferSelectModel } from 'drizzle-orm';
import type { dataExports } from '@tinyops/db';

type DataExport = InferSelectModel<typeof dataExports>;

export function buildDataExport(overrides: Partial<DataExport> = {}): DataExport {
  return {
    id: 'export-1',
    orgId: 'org-1',
    requestedBy: 'user-1',
    status: 'pending',
    includes: ['rules', 'audit_logs'],
    progress: 0,
    currentStep: null,
    fileKey: null,
    fileSize: null,
    fileName: null,
    expiresAt: null,
    error: null,
    createdAt: new Date('2026-05-01T10:00:00Z'),
    completedAt: null,
    ...overrides,
  };
}
```

#### 5. Deletion Factory
**File**: `apps/api/src/test/factories/deletion.factory.ts`

```typescript
import type { InferSelectModel } from 'drizzle-orm';
import type { deletionRequests, organizations } from '@tinyops/db';

type DeletionRequest = InferSelectModel<typeof deletionRequests>;
type Organization = InferSelectModel<typeof organizations>;

export function buildDeletionRequest(overrides: Partial<DeletionRequest> = {}): DeletionRequest {
  return {
    id: 'del-req-1',
    entityType: 'organization',
    entityId: 'org-1',
    entityName: 'Test Org',
    requestedBy: 'user-1',
    status: 'pending',
    reason: 'no-longer-needed',
    reasonDetail: null,
    requestedAt: new Date('2026-05-01T10:00:00Z'),
    scheduledFor: new Date('2026-06-01T04:00:00Z'),
    completedAt: null,
    cancelledAt: null,
    ...overrides,
  };
}

export function buildPendingDeletionOrg(overrides: Partial<Organization> = {}): Organization {
  return {
    id: 'org-1',
    name: 'Test Org',
    slug: 'test-org',
    ownerId: 'user-1',
    plan: 'pro',
    deletionStatus: 'pending_deletion',
    deletionRequestedAt: new Date('2026-05-01T10:00:00Z'),
    deletionScheduledFor: new Date('2026-06-01T04:00:00Z'),
    deletionRequestedBy: 'user-1',
    deletionReason: 'no-longer-needed',
    deletionReasonDetail: null,
    ...overrides,
  };
}
```

#### 6. Finding Factory
**File**: `apps/api/src/test/factories/finding.factory.ts`

```typescript
import type { InferSelectModel } from 'drizzle-orm';
import type { findings } from '@tinyops/db';

type Finding = InferSelectModel<typeof findings>;

export function buildFinding(overrides: Partial<Finding> = {}): Finding {
  return {
    id: 'finding-1',
    orgId: 'org-1',
    repo: 'owner/repo',
    prNumber: 42,
    prTitle: 'Fix login bug',
    author: 'dev-user',
    rule: 'stale_pr',
    severity: 'high',
    detail: 'Open for 14 days',
    value: 14,
    url: 'https://github.com/owner/repo/pull/42',
    status: 'active',
    snoozedUntil: null,
    firstDetectedAt: new Date('2026-04-20T10:00:00Z'),
    lastSeenAt: new Date('2026-05-06T10:00:00Z'),
    lastAlertedAt: null,
    resolvedAt: null,
    ...overrides,
  };
}
```

All factories use `Partial<SchemaType>` for overrides to enable IDE autocomplete and compile-time type checking. Typos in override keys produce TypeScript errors.

#### 7. DB Mock Convention

**Convention for all new test files**: Import `createDbMock()` from `apps/api/src/test/fixtures/db-mock.ts` rather than duplicating inline chainable proxies. The shared fixture supports all needed chain methods and includes `assertAllResultsConsumed()` for catching stale mock setups.

All new test files MUST call `assertAllResultsConsumed(dbMock)` in `afterEach` to detect unused query results (indicating the test's mental model diverges from the code's actual query pattern).

When setting up `queryResults`, each entry MUST have a trailing comment identifying the corresponding query:

```typescript
dbMock.setResults([
  [buildPendingDeletionOrg()],  // SELECT org WHERE deletionScheduledFor <= now
  [],                            // DELETE failedAuditEvents
  [],                            // UPDATE deletionRequests SET completed
  [],                            // DELETE organizations
]);
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- BullMQ mock: verify `createMockJob` returns correct shape, `updateProgress` is callable
- Storage mock: verify mock functions are callable and return expected values
- Factories: verify `buildDataExport()` returns valid shape, overrides work, type errors on invalid keys

### Success Criteria:

#### Automated Verification:
- [ ] All fixture files exist and export correctly
- [ ] All factory files exist and export correctly
- [ ] `pnpm --filter @tinyops/api tsc --noEmit` passes (no type errors)
- [ ] Existing tests still pass after adding new files

---

## Phase 1: Deletion Module Tests (P0 — Irreversible Data Loss)

### Overview
Test the most destructive operation in the system. The deletion purge processor permanently hard-deletes organizations and user accounts. A single bug means permanent data loss with no recovery path. The Consumer Review identified: race condition with cancel-deletion, no R2 cascade, blocked user purge with silent error, and timezone-dependent date comparison.

### Implementation:

#### 1. Deletion Purge Processor Test
**File**: `apps/api/src/modules/deletion/deletion-purge.processor.test.ts`

#### Mock Setup:
- `vi.mock('@tinyops/db')` — chainable proxy for organizations, users, failedAuditEvents, deletionRequests
- `vi.mock('drizzle-orm')` — eq, and, lte, sql stubs
- EmailQueueService: `vi.fn()` mock with `queueEmail`
- BullMQ Job: use `createMockJob` fixture

#### Test Suites:

**`describe('process')`** — 8 tests
- `it('purges organizations with deletionScheduledFor <= now')` — 2 orgs past schedule → both purged, counts returned
- `it('purges users with deletionScheduledFor <= now')` — 1 user past schedule → purged, email sent
- `it('skips organizations not yet scheduled')` — org with future date → not purged
- `it('continues processing remaining orgs when one fails')` — 3 orgs, middle one throws → first and third still purged, error recorded
- `it('continues processing remaining users when one fails')` — 2 users, first throws → second still purged
- `it('returns aggregate results with error details')` — mixed success/failure → orgsDeleted, usersDeleted, errors all populated
- `it('handles empty result sets gracefully')` — no pending orgs or users → returns zeros
- `it('uses lte(now) for date comparison ensuring exact boundary works')` — org with deletionScheduledFor === now → purged (boundary test for Consumer Review timezone concern)

**`describe('purgeOrganization')`** — 5 tests
- `it('deletes failedAuditEvents before the organization record')` — verify order: failedAuditEvents deleted first, then deletionRequests marked completed, then org deleted
- `it('marks pending deletionRequests as completed')` — deletionRequest status → 'completed', completedAt set
- `it('hard-deletes the organization record')` — verify DELETE FROM organizations WHERE id = orgId
- `it('handles org with no failedAuditEvents')` — empty result for failedAuditEvents delete → continues without error
- `it('propagates database errors upward for aggregate error tracking')` — DB delete throws → error propagates to process() error array

**`describe('purgeUser')`** — 7 tests
- `it('validates user does not own any organizations before purging')` — user owns 0 orgs → proceeds with purge
- `it('throws error with user ID and org count when user still owns organizations')` — user owns 2 orgs → error: "Cannot purge user {userId}: still owns 2 org(s)"
- `it('marks pending deletionRequests as completed')` — deletionRequest updated
- `it('hard-deletes user record BEFORE queuing confirmation email')` — verify DELETE happens first (line 116), then queueEmail (line 118). Note: this ordering means email may fail after deletion — documented as potential QR-011 concern but tests verify actual behavior.
- `it('queues account deletion confirmation email with correct template')` — verify queueEmail called with user email and deletion confirmation template
- `it('completes purge even if email queue fails')` — queueEmail throws → user already deleted, error propagates to aggregate results
- `it('does NOT include org names in error (only count)')` — ownership check selects only `{ id }` not `{ name }` → error has count only

**`describe('purgeOrganization — known limitations')`** — 1 test
- `it('does NOT cascade to R2 storage objects (exports, avatars)')` — verify purgeOrganization only deletes failedAuditEvents and the org record. No StorageService calls are made. Documents GDPR Art. 17 gap for separate issue tracking.

**Action item**: After implementation, create a GitHub issue tracking two known concerns discovered through testing:
1. **QR-011 violation in `purgeUser`**: Hard DELETE executes before email queue (line 116 delete, line 118 email). If email fails, user data is already gone with no confirmation sent. Recommend: swap order to email-first, or wrap in compensation pattern.
2. **GDPR Art. 17 gap in `purgeOrganization`**: R2 objects (export ZIPs, avatars) are not cascaded on org deletion. Recommend: add StorageService cleanup step.

**Total: 21 tests**

---

#### 2. Deletion Purge Scheduler Test
**File**: `apps/api/src/modules/deletion/deletion-purge.scheduler.test.ts`

#### Mock Setup:
- BullMQ Queue: use `createMockQueue` fixture

#### Test Suites:

**`describe('onModuleInit')`** — 4 tests
- `it('removes existing repeatable job before registering new one')` — existing job found → removeRepeatableByKey called, then add called
- `it('registers daily 4 AM UTC repeatable job')` — verify add called with pattern '0 4 * * *'
- `it('handles no existing repeatable jobs gracefully')` — getRepeatableJobs returns [] → only add called
- `it('sets correct job options: removeOnComplete=30, removeOnFail=60')` — verify job options in add call

**Total: 4 tests**

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/api test -- deletion-purge.processor.test` passes
- [ ] `pnpm --filter @tinyops/api test -- deletion-purge.scheduler.test` passes
- [ ] All 25 tests pass
- [ ] No type errors: `pnpm --filter @tinyops/api tsc --noEmit`

---

## Phase 2: Billing Reconciliation Tests (P1 — Revenue Integrity)

### Overview
Test the billing reconciliation system that detects and fixes drift between the database and Stripe. The Business Review identified these as direct revenue integrity risks. The Consumer Review flagged: 90-second TTL for results, bulk fixes without rollback, and the full downgrade→re-subscribe cycle. This phase extends the existing `billing.service.test.ts`.

### Implementation:

#### 1. Extend Billing Service Test
**File**: `apps/api/src/modules/billing/billing.service.test.ts` (extend existing file)

#### Additional Mock Setup:
- Stripe `subscriptions.retrieve()` mock for reconciliation
- Stripe `invoices.retrieve()` mock for payment verification
- `setTimeout` / `clearTimeout` via `vi.useFakeTimers()` for 90-second TTL test
- Add `isNotNull` to existing drizzle-orm mock (used by `runReconciliation` at line 678)
- Add `lt` operator to existing drizzle-orm mock (used by billing event queries)
- Add `billingEvents` table to the `@tinyops/db` mock (used by `fixBillingDrift` for logging and `getBillingHealthData` for staleness check)
- Add `uuid` mock via `vi.spyOn(crypto, 'randomUUID').mockReturnValue('mock-job-id')` for deterministic jobId generation in `startReconciliation` (uses Node's `crypto.randomUUID()`, not a third-party uuid package)

#### New Test Suites (add to existing file):

**`describe('startReconciliation')`** — 5 tests
- `it('returns a jobId and starts async reconciliation for given org')` — call with orgId returns { jobId } immediately while runReconciliation executes
- `it('auto-deletes job results after 90 seconds')` — use fake timers, advance 90s, verify job removed from memory
- `it('returns job status as running initially')` — call getReconciliationStatus immediately → status='running'
- `it('getReconciliationStatus returns null for expired/unknown jobId')` — after TTL expires or invalid jobId → returns null (documents behavior for frontend "results expired" handling)
- `it('sets total to 1 when org has stripeSubscriptionId')` — org with subscription → total=1; org without → total=0

**`describe('runReconciliation')`** — 7 tests
- `it('detects plan drift between DB and Stripe')` — DB has plan='pro', Stripe priceId maps to 'team' → drifted entry with field='plan', dbValue='pro', stripeValue='team'
- `it('detects paymentStatus drift')` — DB has 'active', Stripe subscription.status='past_due' → drifted entry
- `it('marks status as completed when org processed')` — succeeds → status='completed', completedAt set
- `it('handles Stripe resource_missing error as deleted subscription')` — Stripe throws resource_missing → records drift as "free (subscription deleted)"
- `it('marks status as failed when Stripe call throws non-resource-missing error')` — generic error → status='failed', error recorded
- `it('maps Stripe subscription statuses correctly')` — active→'active', past_due→'past_due', canceled→'unpaid', unpaid→'unpaid'
- `it('reports no drift when DB matches Stripe perfectly')` — plan and paymentStatus match → drifted=[], status='completed'

**`describe('fixBillingDrift')`** — 7 tests
- `it('applies plan fix to specified org')` — fix: {orgId, plan: 'team'} → DB updated with plan='team'
- `it('applies paymentStatus fix to specified org')` — fix: {orgId, paymentStatus: 'active'} → DB updated
- `it('applies both plan and paymentStatus in single fix')` — both fields → single DB update
- `it('processes up to 50 fixes in one call')` — 50 fixes → all applied, returns count=50
- `it('rejects more than 50 fixes')` — 51 fixes → Zod validation error
- `it('logs billing event for each fix applied')` — 3 fixes → 3 billingEvent inserts with eventType and metadata
- `it('validates orgId format via Zod')` — invalid UUID → validation error

**`describe('syncOrgBillingWithStripe')`** — 7 tests
- `it('returns synced=true with no changes when DB matches Stripe')` — plan and paymentStatus match → synced=true, changes=[]
- `it('updates plan when Stripe has different priceId')` — DB 'pro', Stripe 'team' → updates plan, returns changes=[{field:'plan', from:'pro', to:'team'}]
- `it('updates paymentStatus when Stripe status differs')` — DB 'active', Stripe 'past_due' → updates, returns change
- `it('handles subscription not found (resource_missing) by setting plan=free, paymentStatus=active')` — Stripe throws resource_missing → plan='free', paymentStatus='active' (NOT 'unpaid'), stripeSubscriptionId NOT nulled. Documents current behavior: user sees "active" payment status despite no subscription (intentional — prevents false alarm in UI).
- `it('returns synced=true when org has no stripeSubscriptionId')` — no subscription → no Stripe call, synced=true
- `it('logs changes to billingEvents')` — changes detected → billingEvent logged with before/after
- `it('applies multiple field changes in single update')` — both plan and status differ → single DB update, 2 changes returned

**`describe('handleSubscriptionDeleted — verification step')`** — 4 tests
- `it('skips processing when Stripe confirms subscription is still active')` — retrieve returns status='active' → no downgrade, warning logged
- `it('proceeds with downgrade when Stripe subscription status is canceled')` — retrieve returns status='canceled' → verification passes, downgrade proceeds
- `it('proceeds with downgrade when Stripe subscription status is unpaid')` — retrieve returns status='unpaid' → verification passes, downgrade proceeds
- `it('skips downgrade notification when org is pending_deletion')` — org.deletionStatus='pending_deletion' → no email sent

**`describe('handlePaymentSucceeded — verification step')`** — 2 tests
- `it('skips processing when Stripe confirms invoice is not paid')` — retrieve returns status='open' → no recovery, warning logged
- `it('proceeds with recovery when Stripe confirms payment')` — retrieve returns status='paid' → payment fields reset

**`describe('rule re-enablement on payment recovery')`** — 4 tests
- `it('re-enables rules disabled by downgrade with correct previousMode')` — 3 rules with disabledByDowngrade=true, previousMode='live'/'shadow' → all re-enabled with correct modes
- `it('does not re-enable manually disabled rules')` — rule with disabledByDowngrade=false → not touched
- `it('handles re-subscription after full downgrade cycle')` — org was free/unpaid, payment succeeds → rules re-enabled, payment fields reset
- `it('defaults previousMode to LIVE when null')` — rule.previousMode=null → re-enabled as 'live'

**`describe('payment failure dunning — deduplication (extends existing coverage)')`** — 1 test
- `it('uses orgId-based jobId for deduplication')` — verify jobId format: '{orgId}-day3', '{orgId}-day7', '{orgId}-day12' (existing tests cover scheduling/increment logic — this only adds the jobId format assertion)

Note: The existing `handlePaymentFailed` describe block already tests scheduling (3 delayed jobs), increment, and early returns. Only the jobId deduplication format is genuinely new.

**`describe('getBillingHealthData')`** — 3 tests
- `it('returns syncStatus=stale when last billing event > 48 hours ago')` — old event → stale
- `it('returns syncStatus=synced when last billing event is recent')` — recent event → synced
- `it('returns syncStatus=synced when no billing events exist')` — lastEventTime=0 (no events) → isStale=false → synced

**Total: 39 new tests**

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/api test -- billing.service.test` passes (all existing + new tests)
- [ ] All 39 new tests pass
- [ ] No type errors

#### Implementation Note:
The reconciliation methods use an in-memory `Map` for job state. To test `startReconciliation` and the 90-second TTL, instantiate the `BillingService` class directly (not via module-level mock) so the internal Map is accessible through the public `getReconciliationStatus` method. Use `vi.useFakeTimers()` to advance time for TTL tests.

---

## Phase 3: Organizations Deletion Orchestration Tests (P2 — Coordination)

### Overview
Test the deletion initiation and cancellation flows that orchestrate billing cancellation, bulk email notification, and audit logging. The Consumer Review identified: race condition between cancel and purge, no redirect for slug changes, and incomplete cascade concerns.

### Implementation:

#### 1. Extend Organizations Service Test
**File**: `apps/api/src/modules/organizations/organizations.service.test.ts` (extend existing file)

#### Additional Mock Setup:
- BillingService: `vi.fn()` mock with `cancelSubscription`
- EmailQueueService: `vi.fn()` mock with `queueEmailBulk`
- AuditWriterService: `vi.fn()` mock with `write`

#### Constructor Dependency Note:
The existing `organizations.service.test.ts` instantiates `OrganizationsService` with zero constructor args (mocks injected via module-level `vi.mock`). The deletion orchestration methods (`initiateOrgDeletion`, `cancelOrgDeletion`) depend on `BillingService`, `EmailQueueService`, and `AuditWriterService` injected via constructor. When extending this file, update the `beforeEach` to pass these as constructor arguments (using `vi.fn()` mocks) without breaking the existing tests — the existing tests should continue to work because they don't call methods that use these dependencies. If the existing test structure uses NestJS `Test.createTestingModule`, add the new services as providers with `useValue: createEmailQueueMock()` etc.

#### New Test Suites (add to existing file):

**`describe('getDeletionStatus')`** — 3 tests
- `it('returns deletion phase info for pending_deletion org')` — org with deletionStatus, dates → returns isPendingDeletion=true, scheduledAt, deletesAt, initiatedBy
- `it('returns null status fields for active org')` — org.deletionStatus='active' → isPendingDeletion=false, all date fields null
- `it('returns default inactive state when org does not exist')` — no org found → returns { isPendingDeletion: false, scheduledAt: null, deletesAt: null, initiatedBy: null } (does NOT throw)

**`describe('initiateOrgDeletion')`** — 10 tests
- `it('cancels Stripe subscription before updating DB')` — verify cancelSubscription called before org update
- `it('sets deletionScheduledFor to 30 days from now')` — verify date is approximately now + 30 days
- `it('updates org with all deletion metadata')` — verify: deletionStatus, deletionRequestedAt, deletionScheduledFor, deletionRequestedBy, deletionReason, deletionReasonDetail
- `it('creates pending deletionRequest record')` — verify insert with entityType='organization', status='pending'
- `it('sends email notification to ALL org members')` — 5 members → queueEmailBulk called with 5 recipients, correct template data
- `it('includes owner name and deletion date in email data')` — verify template includes orgName, ownerName, ownerEmail, deletionDate (formatted), settingsUrl
- `it('sets isOwner=true for the owner in email data')` — owner member → isOwner=true; others → isOwner=false
- `it('writes audit event org.deletion_initiated')` — verify auditWriter.write called with correct action and metadata
- `it('throws CONFLICT when org is already pending_deletion')` — org.deletionStatus='pending_deletion' → AppException CONFLICT
- `it('handles missing owner user gracefully in email')` — owner user not found → falls back to email-only identification

**`describe('cancelOrgDeletion')`** — 8 tests
- `it('resets org to active state clearing all deletion fields')` — verify update: deletionStatus='active', all deletion fields null
- `it('marks pending deletionRequests as cancelled with timestamp')` — deletionRequest status → 'cancelled', cancelledAt set
- `it('sends cancellation notification to ALL org members')` — 3 members → queueEmailBulk with org-deletion-cancelled template
- `it('includes owner name and dashboard URL in cancellation email')` — verify template data: orgName, ownerName, dashboardUrl
- `it('writes audit event org.deletion_cancelled')` — verify auditWriter.write
- `it('throws CONFLICT when org is not pending_deletion')` — org.deletionStatus='active' → AppException CONFLICT
- `it('throws NOT_FOUND when org does not exist')` — no org → AppException NOT_FOUND
- `it('handles missing owner user gracefully in cancellation email')` — owner not found → falls back

**`describe('initiateOrgDeletion — email content verification')`** — 2 tests
- `it('formats deletionDate as human-readable string in email data')` — verify template data.deletionDate is not an ISO string (uses toLocaleDateString or similar)
- `it('uses member name with fallback to email prefix for recipientName')` — member.name=null → recipientName derived from email; member.name='John' → recipientName='John'

**Total: 23 new tests**

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/api test -- organizations.service.test` passes (all existing + new tests)
- [ ] All 23 new tests pass
- [ ] No type errors

---

## Phase 4: Export Service Tests (P3 — Compliance & UX)

### Overview
Test the export service that handles the full data export lifecycle: request validation, rate limiting, status tracking, download URL generation, cancellation, and history. The Consumer Review identified: expired+rate-limited dead end, ISO timestamp UX, and cancellation race conditions.

### Implementation:

#### 1. Export Service Test
**File**: `apps/api/src/modules/export/export.service.test.ts`

#### Mock Setup:
- `vi.mock('@tinyops/db')` — chainable proxy for dataExports, organizations
- `vi.mock('drizzle-orm')` — eq, and, desc, gte, ne, inArray, sql stubs
- BullMQ Queue: `createMockQueue` fixture for 'data-export' queue
- StorageService: `createStorageMock` fixture
- NotificationsService: `createNotificationsMock` fixture

#### Test Suites:

**`describe('requestExport')`** — 10 tests
- `it('creates export record and queues job for valid request')` — valid includes → DB insert, queue.add called, returns export ID
- `it('validates includes array rejects empty')` — includes=[] → validation error
- `it('validates includes array rejects invalid data types')` — includes=['invalid_type'] → validation error
- `it('enforces 24-hour rate limit — blocks when recent export exists')` — export within 24h with status 'ready' → throws RATE_LIMITED with next-available time
- `it('excludes failed/expired/cancelled exports from rate limit check')` — recent export with status 'failed' → allows new request
- `it('handles concurrent request via DB unique constraint')` — constraint violation → returns existing pending export ID
- `it('stores all valid include types')` — all 12 types → stored correctly
- `it('associates export with correct org and requesting user')` — verify orgId and requestedBy in insert
- `it('sets initial status to pending with progress=0')` — verify status='pending', progress=0
- `it('includes nextAvailableAt in RATE_LIMITED error message/recoveryHint')` — verify AppException message or recoveryHint includes parseable nextAvailableAt for frontend formatting

**`describe('getExportStatus')`** — 4 tests
- `it('returns full status for valid export in requesting org')` — export exists → returns progress, currentStep, status, fileName, fileSize, expiresAt, error
- `it('throws NOT_FOUND when export belongs to different org')` — wrong orgId → AppException NOT_FOUND
- `it('throws NOT_FOUND when export does not exist')` — no record → AppException NOT_FOUND
- `it('returns error message for failed exports')` — status='failed', error set → error included in response

**`describe('getDownloadUrl')`** — 4 tests
- `it('generates 1-hour presigned URL for ready exports')` — status='ready', fileKey set → StorageService.generateDownloadUrl called, returns { url, fileName, expiresAt }
- `it('throws GONE for expired exports')` — status='expired' → AppException with GONE status
- `it('throws VALIDATION_FAILED for non-ready exports (pending/processing)')` — status='processing' → AppException
- `it('throws NOT_FOUND when export belongs to different org')` — wrong org → NOT_FOUND

**`describe('cancelExport')`** — 5 tests
- `it('cancels pending export')` — status='pending' → updated to 'cancelled'
- `it('cancels processing export')` — status='processing' → updated to 'cancelled'
- `it('throws VALIDATION_FAILED for already-completed export (ready)')` — status='ready' → AppException VALIDATION_FAILED
- `it('throws VALIDATION_FAILED for already-cancelled export')` — status='cancelled' → AppException VALIDATION_FAILED (same error code for all non-cancellable states)
- `it('throws VALIDATION_FAILED for already-failed export')` — status='failed' → AppException VALIDATION_FAILED

**`describe('getRateLimitInfo')`** — 5 tests
- `it('returns limited=false when no recent exports')` — no exports in 24h → { limited: false, nextAvailableAt: null }
- `it('returns limited=true with nextAvailableAt within 24h window')` — export 12h ago → limited=true, nextAvailableAt ≈ 12h from now
- `it('excludes failed exports from rate limit calculation')` — only failed exports in 24h → limited=false
- `it('excludes expired exports from rate limit calculation')` — only expired in 24h → limited=false
- `it('excludes cancelled exports from rate limit calculation')` — only cancelled in 24h → limited=false

**`describe('getExportHistory')`** — 3 tests
- `it('returns last 5 exports for org sorted by createdAt desc')` — 7 exports → returns 5 newest
- `it('returns empty array when org has no exports')` — no exports → []
- `it('includes all status types in history')` — mix of statuses → all returned

**`describe('getExportPreview')`** — 3 tests
- `it('returns counts and estimated sizes for 11 previewable data types')` — org with data → returns counts per type. Note: `webhook_deliveries` is a valid export include type (12 total) but is omitted from preview counts (only 11 shown). Tests verify preview returns exactly 11 types.
- `it('returns zero counts for empty org')` — new org → all counts=0
- `it('calculates estimated sizes based on row counts')` — known counts → size estimates returned

**Total: 34 tests**

---

#### 2. Export Processor Test
**File**: `apps/api/src/modules/export/export.processor.test.ts`

#### Mock Setup:
- `vi.mock('@tinyops/db')` — chainable proxy for all 12 data tables (rules, auditEvents, executions, orgMembers, users, integrations, organizations, policies, policyEvaluations, approvals, approvalResponses, findings, freezeWindows, packSettings, webhookDeliveries, dataExports)
- `vi.mock('drizzle-orm')` — full operator set including `isNotNull`
- `vi.mock('archiver')` — mock archive with append(), finalize(), pipe(), abort()
- StorageService: `createStorageMock` fixture
- NotificationsService: `createNotificationsMock` fixture
- BullMQ Job: `createMockJob` fixture
- `vi.mock` for `appConfig` to control `frontendUrl`

#### Test Suites:

**`describe('process')`** — 10 tests
- `it('creates ZIP archive with all requested data types')` — includes=['rules','audit_logs'] → archive.append called for each
- `it('updates progress after each data type collection')` — 4 includes → progress updated 4 times (25%, 50%, 75%, 100%)
- `it('checks cancellation between each data type')` — export cancelled after 2nd type → stops processing, no more DB queries
- `it('generates manifest.json with file sizes and metadata')` — verify manifest structure: types, counts, notes, generatedAt
- `it('generates README.txt with human-readable index')` — verify README content
- `it('uploads ZIP to R2 with correct file key pattern')` — verify key: exports/{orgId}/{exportId}.zip
- `it('marks export as ready with 7-day expiry on success')` — status='ready', expiresAt ≈ now+7d, completedAt set
- `it('sends notification to requester on successful completion')` — notify called with export-ready template
- `it('marks export as failed on error with truncated message')` — processor throws → status='failed', error truncated to 500 chars
- `it('cleans up partial R2 file on failure')` — upload started but processor fails → deleteObject called

**`describe('cancellation behavior')`** — 5 tests
- `it('checks isCancelled after every data type boundary')` — 5 types, cancelled between 3rd and 4th → only 3 types collected
- `it('does not send notification when cancelled')` — cancelled export → notify NOT called
- `it('does not update status to ready when cancelled during finalization')` — cancelled during archive.finalize → status remains 'cancelled'
- `it('deletes partial file from R2 when cancelled after upload starts')` — cancelled after upload initiated → deleteObject called
- `it('aborts archive stream on cancellation')` — archive.abort called

**`describe('data collection methods')`** — 12 tests (one per data type)
- `it('collectRules exports all rules as JSON')` — rules exist → JSON array appended to archive
- `it('collectAuditLogs batches at 1000 rows with 10k limit')` — 5000 logs → 5 batches appended, notes "truncated at 10,000" if applicable
- `it('collectExecutions filters to last 90 days with 50k limit')` — verify date filter and limit
- `it('collectTeam exports members with user details')` — members joined with users → JSON with names/emails
- `it('collectIntegrations exports selected columns including config JSONB')` — selects id, provider, status, config, createdAt, updatedAt. Mock DB returns config containing `{ accessToken: 'secret' }` → verify the output includes config as-is (no stripping). Documents that credential stripping is NOT performed at this layer — config JSONB is exported verbatim.
- `it('collectSettings exports org metadata')` — org fields → JSON with org settings
- `it('collectPolicies splits into policies.json and evaluations.json')` — 2 files appended
- `it('collectApprovals splits into approvals.json and responses.json')` — 2 files appended
- `it('collectFindings filters to last 90 days with 10k limit')` — verify date filter and limit
- `it('collectFreezeWindows exports all windows')` — all freeze windows → JSON array
- `it('collectPackSettings exports all pack settings')` — pack settings → JSON array appended
- `it('collectWebhookDeliveries filters to last 90 days with 10k limit')` — verify date filter and limit

**`describe('notification content')`** — 2 tests
- `it('includes formatted fileSize and expiresAt in success notification data')` — verify notify call includes orgName, fileName, fileSize (formatted), expiresAt (human-readable), downloadUrl
- `it('includes "does not count against daily limit" in failure notification')` — verify failure notification data indicates the failed export is exempt from rate limiting

**`describe('error handling')`** — 3 tests
- `it('wraps unexpected errors with user-friendly message')` — random error → status='failed', error stored
- `it('handles org not found during processing')` — org deleted mid-export → fails gracefully
- `it('handles R2 upload failure')` — uploadStream throws → status='failed', error logged

**Total: 32 tests**

---

#### 3. Export Expiry Service Test
**File**: `apps/api/src/modules/export/export-expiry.service.test.ts`

#### Mock Setup:
- `vi.mock('@tinyops/db')` — chainable proxy for dataExports
- `vi.mock('drizzle-orm')` — eq, and, lt, inArray, sql stubs (note: uses `lt` not `lte`)
- StorageService: `createStorageMock` fixture

#### Test Suites:

**`describe('handleExportExpiry')`** — 8 tests
- `it('marks ready exports as expired when expiresAt < now')` — 2 expired exports → both updated to status='expired'
- `it('marks stuck pending exports as failed after 60 minutes')` — export created 61min ago, status='pending' → marked 'failed'
- `it('marks stuck processing exports as failed after 60 minutes')` — export created 61min ago, status='processing' → marked 'failed'
- `it('does not mark exports under 60 minutes as stuck')` — export created 59min ago, status='processing' → NOT marked failed
- `it('deletes R2 files for expired exports')` — 2 expired exports with fileKeys → deleteObject called twice
- `it('deletes R2 files for stuck exports that have fileKeys')` — stuck export with partial upload → deleteObject called
- `it('continues cleanup when individual R2 delete fails')` — first delete throws → second still attempted, error logged
- `it('handles no expired or stuck exports gracefully')` — empty results → no updates, no R2 calls

**Total: 8 tests**

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/api test -- export.service.test` passes
- [ ] `pnpm --filter @tinyops/api test -- export.processor.test` passes
- [ ] `pnpm --filter @tinyops/api test -- export-expiry.service.test` passes
- [ ] All 74 tests pass
- [ ] No type errors

---

## Phase 5: PR Health Digest Tests (P4 — Operational Awareness)

### Overview
Test the daily digest service that calculates health scores, filters eligible members, and sends batch emails. The Consumer Review identified: 500-member cap with silent exclusion, score formula edge cases (divide-by-zero, NaN), 20-hour cooldown logic, and unsubscribe token failures.

### Implementation:

#### 1. PR Health Digest Service Test
**File**: `apps/api/src/modules/pr-health/pr-health-digest.service.test.ts`

#### Mock Setup:
- `vi.mock('@tinyops/db')` — chainable proxy for rules, findings, organizations, users, orgMembers, notificationPreferences
- `vi.mock('drizzle-orm')` — eq, and, gt, desc, sql stubs
- `vi.mock('ioredis')` — mock IORedis constructor; return mock with get/set/quit (or null to test Redis-unavailable path)
- `vi.mock('@tinyops/email')` — mock `sendTemplateEmail` (module-level import, not an injected service)
- NotificationsService: `createNotificationsMock` fixture (for unsubscribe token generation)
- `vi.mock` for `appConfig` to control `frontendUrl`, `apiUrl`

#### Test Suites:

**`describe('sendDigestsForAllOrgs')`** — 7 tests
- `it('paginates through rules with PAGE_SIZE=500 to discover orgs')` — 600 rules across 3 orgs → all 3 processed
- `it('uses first-repo-wins routing when org has multiple repos with PR health rules')` — org-1 has rules for repo-a and repo-b → sendDigestForOrg called once with repo-a only. Documents limitation: multi-repo orgs only get digest for the first discovered repo.
- `it('extracts repo from conditionConfig per rule')` — rule with conditionConfig.repo='owner/repo' → passed to sendDigestForOrg
- `it('tracks processed and failed counts')` — 3 orgs, 1 fails → processed=2, failed=1
- `it('handles empty rule set gracefully')` — no rules with PR_HEALTH_PACK_ID → processed=0, failed=0
- `it('logs warning when job exceeds 10 minutes')` — mock Date.now to simulate >10min → warning logged
- `it('continues processing when individual org fails')` — org-2 throws → org-1 and org-3 still processed

**`describe('sendDigestForOrg — score calculation')`** — 6 tests
- `it('calculates score using weighted formula: 100 - (totalWeight / maxWeight * 100)')` — 2 stale (weight=3), 1 oversized (weight=2) → totalWeight=8, maxWeight = totalPrs * 7 (sum of all rule weights: stale=3 + oversized=2 + missing_tests=2 = 7), verify score formula: `Math.max(0, Math.round(100 - (totalWeight / maxWeight) * 100))`
- `it('handles zero active findings — score=100')` — no findings → score=100
- `it('handles divide-by-zero with || 1 guard on totalPrs')` — no PRs in active+resolved → totalPrs defaults to 1 via `|| 1`, maxWeight=1*7=7, score still computed without NaN
- `it('applies correct weights: stale=3, oversized=2, missing_tests=2')` — verify each rule type weighted correctly. Denominator maxWeight = totalPrs * 7 (sum of all weights)
- `it('clamps score to minimum 0')` — extremely high finding count → score=max(0, computed) = 0
- `it('includes resolved findings in totalPrs denominator')` — 5 active + 3 resolved → 8 unique PRs, maxWeight=8*7=56

**`describe('sendDigestForOrg — cooldown logic')`** — 5 tests
- `it('skips sending when ALL findings were alerted within the last 20 hours')` — all findings have lastAlertedAt within 20h of now (i.e., recently alerted) → skips. The check is `lastAlertedAt > (now - 20h)` meaning "alerted more recently than 20h ago."
- `it('sends when ANY finding has lastAlertedAt older than 20 hours')` — 1 finding alerted 21h ago (lastAlertedAt < now-20h) → sends
- `it('sends when findings have null lastAlertedAt')` — never alerted → sends (null fails the `> threshold` check)
- `it('skips entirely when zero active findings (vacuous truth)')` — empty findings array → `[].every(...)` returns true → skips. Documents that users never receive "all clear" positive reinforcement emails.
- `it('updates lastAlertedAt for all active findings after sending')` — verify bulk update SET lastAlertedAt=now WHERE orgId AND repo AND status=active

**`describe('sendDigestForOrg — member filtering')`** — 6 tests
- `it('caps member query at 500 (MEMBERS_LIMIT)')` — verify query has .limit(500)
- `it('logs error when member count hits 500 limit (overflow)')` — exactly 500 returned → overflow logged, Redis flag set
- `it('filters members by email notification preference')` — 5 members, 2 have emailEnabled=false → 3 eligible
- `it('filters members by frequency preference (daily_digest only)')` — member with frequency='immediate' → excluded
- `it('excludes members without email address')` — member.email=null → excluded
- `it('defaults to eligible when no preference record exists')` — no notificationPreferences row → member included (default: emailEnabled=true, frequency=daily_digest)

**`describe('sendDigestForOrg — email sending')`** — 7 tests
- `it('sends emails in batches of 10')` — 25 eligible members → 3 batches (10, 10, 5)
- `it('generates unsubscribe token per member')` — 3 members → getOrCreateUnsubscribeToken called 3 times
- `it('includes correct email template data')` — verify: firstName, date, healthScore, issueCount, issues, unsubscribeUrl, orgName
- `it('handles unsubscribe token generation failure gracefully')` — getOrCreateUnsubscribeToken throws → member skipped, others still sent
- `it('shows top 5 issues in email with overflow count')` — 12 findings → 5 issues shown, overflowCount=7
- `it('groups issues by rule type with correct severity mapping')` — stale→danger, oversized→warning, missing_tests→warning
- `it('continues sending when individual email fails')` — Promise.allSettled → 1 failure in batch → others succeed

**`describe('sendDigestForOrg — findings query')`** — 4 tests
- `it('fetches active findings for org+repo with 500 limit')` — verify query WHERE orgId, repo, status=active, LIMIT 500
- `it('fetches recently resolved findings from last 24 hours')` — verify resolvedAt > 1 day ago filter
- `it('sorts active findings by lastSeenAt DESC')` — newest findings first
- `it('detects overflow when exactly 500 findings returned')` — 500 results → findingsOverflow=true, warning logged

**`describe('sendDigestForOrg — edge cases')`** — 4 tests
- `it('handles org with zero eligible members after filtering')` — all filtered out → no emails sent, no lastAlertedAt update
- `it('handles org with all findings already alerted (within cooldown)')` — all within 20h → skips entirely
- `it('handles Redis being null/unavailable')` — redis=null → overflow flag not set, continues without error
- `it('uses firstName from name.split or falls back to "there"')` — member.name=null → firstName='there'; member.name='John Doe' → firstName='John'

**Total: 39 tests**

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/api test -- pr-health-digest.service.test` passes
- [ ] All 39 tests pass
- [ ] No type errors

---

## Phase 6: CI Integration & Coverage Gate

### Overview
Expand the existing CI critical services job to include the new test files, ensuring regression detection on every PR.

### Implementation:

#### 1. Update CI Workflow
**File**: `.github/workflows/ci.yml`

**Changes**: Append new module paths to the existing critical services test command (single vitest invocation with multiple paths, matching the existing pattern at lines 104-109):

```yaml
# Existing command becomes (append to arguments):
cd apps/api && pnpm vitest run src/modules/deploy-safety/ src/modules/billing/ src/modules/integrations/ src/modules/auth/guards/ src/modules/export/ src/modules/deletion/ src/modules/pr-health/ src/modules/organizations/
```

#### CI Coverage Map (all test files must be in at least one job):

| Test File | CI Job |
|-----------|--------|
| `billing.service.test.ts` | Critical services (existing) |
| `organizations.service.test.ts` | Critical services (newly added) |
| `export.service.test.ts` | Critical services (newly added) |
| `export.processor.test.ts` | Critical services (newly added) |
| `export-expiry.service.test.ts` | Critical services (newly added) |
| `deletion-purge.processor.test.ts` | Critical services (newly added) |
| `deletion-purge.scheduler.test.ts` | Critical services (newly added) |
| `pr-health-digest.service.test.ts` | Critical services (newly added) |

All files are also covered by the full test suite (`pnpm turbo test`).

### Success Criteria:

#### Automated Verification:
- [ ] CI workflow syntax is valid
- [ ] All 8 test files are included in the critical services job
- [ ] Critical services job step is named clearly for failure attribution

---

## Testing Strategy

Tests follow **TDD-adjacent** approach — written to validate existing behavior including all edge cases identified by the three review processes:

- **Unit tests only** — no database, no external API calls, no network
- **Vitest** with `vi.fn()`, `vi.mock()`, `vi.spyOn()`, `vi.stubEnv()`
- **Drizzle mocking** via chainable proxy pattern (established in 70+ existing test files)
- **Shared fixtures** for BullMQ, Storage, Notifications (Phase 0)
- **Factory functions** for Export, Deletion, Finding entities (Phase 0)
- **AppException assertions** using `expectAppException` matcher
- Each phase is independently implementable and testable
- Tests written alongside implementation, not deferred

### Test Pyramid:
- **211 unit tests** across 7 phases: Phase 0 (~10) + Phase 1 (25) + Phase 2 (39) + Phase 3 (23) + Phase 4 (74) + Phase 5 (39) + Phase 6 (0) = 210 + ~10 infrastructure = ~211
- **0 integration tests** (out of scope)
- **0 E2E tests** (out of scope)

### File Size Guidance:
When extending existing test files (Phase 2: billing, Phase 3: organizations), if the resulting file exceeds ~800 lines, split into a co-located file (e.g., `billing.service.reconciliation.test.ts`). Use section comments (`// === RECONCILIATION TESTS ===`) at minimum.

### Consumer Review Findings Addressed by Tests:

| Finding | Test Phase | Specific Test |
|---------|-----------|---------------|
| Deletion purge fires early (timezone) | Phase 1 | `uses lte(now) for date comparison ensuring exact boundary works` |
| User purge blocked silently | Phase 1 | `throws descriptive error when user still owns organizations` |
| Billing drift auto-delete at 90s | Phase 2 | `auto-deletes job results after 90 seconds` |
| Bulk fix without validation | Phase 2 | `rejects more than 50 fixes`, `validates orgId format via Zod` |
| Downgrade→re-subscribe cycle | Phase 2 | `re-enables rules disabled by downgrade with correct previousMode` |
| Webhook out-of-order delivery | Phase 2 | `skips processing when Stripe confirms subscription is still active` |
| Dunning job deduplication | Phase 2 | `uses orgId-based jobId for deduplication` |
| Cancel race with purge | Phase 3 | `throws CONFLICT when org is not pending_deletion` |
| Export expired+rate-limited dead end | Phase 4 | `excludes failed/expired/cancelled exports from rate limit check` |
| Cancellation at every step boundary | Phase 4 | `checks isCancelled after every data type boundary` |
| Integration config exported verbatim (no stripping) | Phase 4 | `collectIntegrations exports selected columns including config JSONB` (documents current behavior) |
| Export stuck >60min | Phase 4 | `marks stuck processing exports as failed after 60 minutes` |
| 500-member cap silent exclusion | Phase 5 | `logs error when member count hits 500 limit (overflow)` |
| Score divide-by-zero | Phase 5 | `handles divide-by-zero with \|\| 1 guard` |
| 20-hour cooldown logic | Phase 5 | `skips sending when ALL findings were alerted within the last 20 hours` |
| Unsubscribe token failure | Phase 5 | `handles unsubscribe token generation failure gracefully` |

## Performance Considerations

- All tests use mocks — no real DB, Stripe, R2, or Redis calls — execution should be fast (<5s total)
- No real `setTimeout` in tests — use `vi.useFakeTimers()` for TTL tests only
- Parallel test execution supported (no shared mutable state between test files)
- Shared fixtures reduce code duplication without adding runtime overhead
- Each test file targets <500ms execution time

## Quality Rules Compliance

| Rule | Relevant? | How Satisfied |
|------|-----------|---------------|
| QR-001: No sequential loop updates | Yes | Tests verify existing batch operations work correctly (e.g., bulk rule re-enablement uses `inArray`). No new loops introduced. |
| QR-002: All queries must have limits | Yes | Tests verify LIMIT is applied in export (10k audit_logs, 50k executions), digest (500 members, 500 findings). |
| QR-003: No raw parseInt | No | No user input parsing in test infrastructure. |
| QR-004: JSONB typed access | No | Tests mock data at the typed level, no raw JSONB access. |
| QR-005: Rate limiting fail closed | Yes | Tests verify export rate limiting correctly blocks and correctly allows. No fail-open path. |
| QR-006: Dedup/idempotency TTL | Yes | Tests verify dunning job dedup via jobId pattern, reconciliation TTL cleanup at 90s. |
| QR-007: Token format validation | No | No token validation logic in test scope. |
| QR-008: Public endpoints rate limiting | No | No endpoint changes in scope. |
| QR-009: Fire-and-forget error logging | Yes | Tests verify error handling in batch operations (digest email failures, R2 delete failures). |
| QR-010: Loops/waits timeouts | Yes | Tests verify export 60-minute timeout detection in expiry service. |
| QR-011: DB commit before fallible side-effects | Yes | Tests verify actual operation order. Note: `purgeUser` performs hard DELETE before queueing email (potential QR-011 violation in existing code). Tests document this ordering rather than asserting the ideal order. The violation is in existing source code, not introduced by this plan. |
| QR-012: No hardcoded string literals | No | Tests use same string literals as source code (testing current behavior). |
| QR-013: Centralized config | No | No config changes in scope. |
| QR-014: Distinct states | Yes | Tests verify all status transitions (export: pending/processing/ready/failed/expired/cancelled — all distinct). |
| QR-015: Bulk-load before loop | Yes | Tests verify batch operations in processor (batch data collection, batch email sending). |

## Execution Order

| Order | Phase | Files Created/Extended | Tests | Estimated Effort |
|-------|-------|----------------------|-------|-----------------|
| 0 | Shared Infrastructure | 6 new fixtures/factories | ~10 | 1-2 hours |
| 1 | Deletion Module (P0) | 2 new test files | 25 | 3-4 hours |
| 2 | Billing Reconciliation (P1) | 1 extended test file (or split to separate file if >800 LOC) | 39 | 4-6 hours |
| 3 | Organizations Deletion (P2) | 1 extended test file (or split to separate file if >800 LOC) | 23 | 3-4 hours |
| 4 | Export Module (P3) | 3 new test files | 74 | 8-10 hours |
| 5 | PR Health Digest (P4) | 1 new test file | 39 | 5-7 hours |
| 6 | CI Integration | 1 modified workflow | 0 | 30 min |

**Total: ~210 tests, ~25-34 hours of implementation**

## References

- Original ticket: [#342](https://github.com/Okekejr/tinyops/issues/342)
- Related prior plan: `docs/projects/critical-service-test-coverage/implementation-plan.md` (issue #142 — different modules)
- Export module: `apps/api/src/modules/export/`
- Deletion module: `apps/api/src/modules/deletion/`
- Organizations service: `apps/api/src/modules/organizations/organizations.service.ts:156-324`
- Billing service (reconciliation): `apps/api/src/modules/billing/billing.service.ts:628-850`
- PR Health Digest: `apps/api/src/modules/pr-health/pr-health-digest.service.ts`
- Shared test fixtures: `apps/api/src/test/fixtures/`
- Shared factories: `apps/api/src/test/factories/`
- Quality rules: `docs/context/quality-rules.md`
- Audit baseline: `docs/context/audit-baseline.md`
- CI workflow: `.github/workflows/ci.yml`
