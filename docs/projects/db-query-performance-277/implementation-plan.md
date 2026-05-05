## AI Context Summary

- **Purpose**: Eliminate N+1 queries and unbounded fetches in account, organizations, and analytics modules to prevent performance degradation at scale
- **Use When**: Implementing the fixes for issue #277
- **Key Components**: account.service.ts, organizations.service.ts, analytics.service.ts, email-queue.service.ts, packages/db/src/index.ts, danger-tab.tsx, delete-organization-modal.tsx, api-client.ts
- **Critical Dependencies**: Drizzle ORM, BullMQ, PostgreSQL JSONB operators, existing indexes on org_members and rules tables
- **Common Patterns**: SQL COUNT aggregation, GROUP BY with conditional counts, JSONB->>operator filtering, BullMQ addBulk, AbortSignal.any()
- **Related Files**: apps/api/src/modules/account/account.service.ts, apps/api/src/modules/organizations/organizations.service.ts, apps/api/src/modules/analytics/analytics.service.ts

# Issue #277: N+1 Queries & Unbounded Fetches — Implementation Plan

## Skills To Be Used

- **manage-tests**: Use when implementing test updates in Phase 1-4

## Overview

Four backend services contain performance anti-patterns (N+1 loops, full-row fetches for counts, in-memory filtering) that degrade linearly with data growth. These are fixed with standard SQL optimizations (COUNT, GROUP BY, WHERE clauses, batch operations). Additionally, frontend improvements ensure the UI communicates state correctly during these operations and provides proper error recovery paths.

## Current State Analysis

### Key Discoveries:
- `organizations.service.ts:67-70` — `getMemberCount` fetches all rows then returns `.length` (but `getOrgStats` at line 131 already uses `count()` correctly)
- `account.service.ts:58-76` — `canDeleteAccount` runs 2 queries per owned org in a for-loop
- `organizations.service.ts:204-231` — `initiateOrgDeletion` does N individual SELECTs + N individual `queueEmail` calls
- `organizations.service.ts:275-298` — `cancelOrgDeletion` has the same N+1 pattern for cancellation emails
- `analytics.service.ts:150-161` — `getDashboardSummary` fetches ALL pack rules then filters by repo in JS
- `analytics.service.ts:393-403` — `getPackAnalytics` has the same in-memory repo filter pattern
- `analytics.service.ts:478-488` — `getHeartbeat` has the same in-memory repo filter pattern
- `analytics.service.ts:516-528` — `findRuleIdsByRepo` already implements the correct SQL JSONB filter (used by `getDashboard`)
- `email-queue.service.ts` — BullMQ Queue v5.76.2 supports `addBulk()` for batch insertion
- `packages/db/src/index.ts:18,29` — Neither `getDb()` nor `getRawClient()` configure connection pool `max`
- `danger-tab.tsx:206-210` — Delete Account button is immediately clickable with no loading gate
- `delete-organization-modal.tsx:265` — Success text says "have been notified" (synchronous assumption)
- Existing tests: `organizations.service.test.ts` and `analytics.service.test.ts` use Vitest with mocked DB chains
- No `account.service.test.ts` exists — new test file required for Phase 3
- No tests exist for `initiateOrgDeletion`/`cancelOrgDeletion` — new tests required for Phase 4
- Test mocks for `drizzle-orm` are missing `count` and `inArray` exports
- `OrganizationsService` constructor requires 3 DI dependencies (`BillingService`, `EmailQueueService`, `AuditWriterService`)

## What We're NOT Doing

- Database migrations (existing indexes cover all optimized queries)
- Changing API response shapes (all fixes are internal implementation changes)
- Virtual scrolling for member lists (future enhancement)
- Prefetching deletion status on settings page mount (future enhancement)
- Adding background jobs/workers (notifications stay inline but batched)
- Optimistic UI for destructive actions (backend perf fixes make responses <100ms, eliminating the need)

---

## Phase 1: getMemberCount — SQL COUNT (P0, ~5 min)

### Overview
Replace full-row fetch + `.length` with a proper `count()` aggregation. The pattern already exists at line 131 in the same file.

### Implementation:

#### 1. Fix getMemberCount
**File**: `apps/api/src/modules/organizations/organizations.service.ts`
**Lines**: 67-71

**Before:**
```typescript
async getMemberCount(orgId: string): Promise<number> {
  const db = getDb();
  const members = await db.select().from(orgMembers).where(eq(orgMembers.orgId, orgId));
  return members.length;
}
```

**After:**
```typescript
async getMemberCount(orgId: string): Promise<number> {
  const db = getDb();
  const [result] = await db
    .select({ value: count() })
    .from(orgMembers)
    .where(eq(orgMembers.orgId, orgId));
  return result?.value ?? 0;
}
```

#### 2. Update drizzle-orm mock in organizations test
**File**: `apps/api/src/modules/organizations/organizations.service.test.ts`
**Lines**: 72-77

Add `count` to the mock (needed for Phase 1's `getMemberCount` which now uses `count()`):

**Before:**
```typescript
vi.mock('drizzle-orm', () => ({
  eq: () => 'eq',
  and: () => 'and',
  ne: () => 'ne',
  sql: Object.assign((s: TemplateStringsArray, ..._v: unknown[]) => ({ strings: s }), { raw: (s: string) => s }),
}));
```

**After:**
```typescript
vi.mock('drizzle-orm', () => ({
  eq: () => 'eq',
  and: () => 'and',
  ne: () => 'ne',
  count: () => 'count',
  sql: Object.assign((s: TemplateStringsArray, ..._v: unknown[]) => ({ strings: s }), { raw: (s: string) => s }),
}));
```

#### 3. Update test assertions for getMemberCount
The existing tests expect `.length` behavior. Update `queryResults` to return count result objects:

**Before** (in test for getMemberCount):
```typescript
queryResults = [[{ orgId: 'org-1' }, { orgId: 'org-1' }, { orgId: 'org-1' }]];
// expects: 3
```

**After:**
```typescript
queryResults = [[{ value: 3 }]];
// expects: 3
```

And for the empty case:
```typescript
queryResults = [[]];
// expects: 0 (via result?.value ?? 0)
```

### Tests (TDD):

#### Unit Tests:
- Update `organizations.service.test.ts` — `getMemberCount` test returns `[{ value: N }]` instead of array of member objects
- Verify it returns 0 when result is empty array

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/api test` passes
- [ ] TypeScript compiles: `pnpm --filter @tinyops/api build`

#### Manual Verification:
- [ ] Organization deletion modal still shows correct member count
- [ ] Team overview page displays correct member count

---

## Phase 2: Analytics — Push Repo Filter to SQL (P0, ~30 min)

### Overview
Three methods (`getDashboardSummary`, `getPackAnalytics`, `getHeartbeat`) fetch all rules then filter by repo in JavaScript. The correct pattern already exists in `findRuleIdsByRepo` (line 516) which uses `conditionConfig->>'repo'` in SQL. Refactor all three to use the same approach.

Note: The SQL `conditionConfig->>'repo'` returns NULL when `conditionConfig` is NULL, and `NULL = 'value'` evaluates to FALSE in PostgreSQL, so the null-safety from the original JS filter is naturally preserved.

### Implementation:

#### 1. Refactor getDashboardSummary repo filter
**File**: `apps/api/src/modules/analytics/analytics.service.ts`
**Lines**: 150-161

**Before:**
```typescript
let allPackRules = await db
  .select()
  .from(rules)
  .where(and(eq(rules.orgId, orgId), isNotNull(rules.packId)));

if (repo) {
  allPackRules = allPackRules.filter((r) => {
    const cc = r.conditionConfig as Record<string, unknown> | null;
    const ac = r.actionConfig as Record<string, unknown>;
    return (cc && cc.repo === repo) || ac.repo === repo;
  });
}
```

**After:**
```typescript
const conditions = [eq(rules.orgId, orgId), isNotNull(rules.packId)];
if (repo) {
  conditions.push(
    sql`(${rules.conditionConfig}->>'repo' = ${repo} OR ${rules.actionConfig}->>'repo' = ${repo})`,
  );
}

const allPackRules = await db
  .select()
  .from(rules)
  .where(and(...conditions));
```

#### 2. Refactor getPackAnalytics repo filter
**File**: `apps/api/src/modules/analytics/analytics.service.ts`
**Lines**: 393-403

**Before:**
```typescript
let packRules = await db.select({ id: rules.id, name: rules.name, conditionConfig: rules.conditionConfig, actionConfig: rules.actionConfig })
  .from(rules)
  .where(and(eq(rules.orgId, orgId), eq(rules.packId, packId)));

if (repo) {
  packRules = packRules.filter((r) => {
    const cc = r.conditionConfig as Record<string, unknown> | null;
    const ac = r.actionConfig as Record<string, unknown>;
    return (cc && cc.repo === repo) || ac.repo === repo;
  });
}
```

**After:**
```typescript
const packConditions = [eq(rules.orgId, orgId), eq(rules.packId, packId)];
if (repo) {
  packConditions.push(
    sql`(${rules.conditionConfig}->>'repo' = ${repo} OR ${rules.actionConfig}->>'repo' = ${repo})`,
  );
}

const packRules = await db
  .select({ id: rules.id, name: rules.name, conditionConfig: rules.conditionConfig, actionConfig: rules.actionConfig })
  .from(rules)
  .where(and(...packConditions));
```

#### 3. Refactor getHeartbeat repo filter
**File**: `apps/api/src/modules/analytics/analytics.service.ts`
**Lines**: 478-488

**Before:**
```typescript
let allPackRules = await db.select({ id: rules.id, packId: rules.packId, conditionConfig: rules.conditionConfig, actionConfig: rules.actionConfig })
  .from(rules)
  .where(and(eq(rules.orgId, orgId), isNotNull(rules.packId)));

if (repo) {
  allPackRules = allPackRules.filter((r) => {
    const cc = r.conditionConfig as Record<string, unknown> | null;
    const ac = r.actionConfig as Record<string, unknown>;
    return (cc && cc.repo === repo) || ac.repo === repo;
  });
}
```

**After:**
```typescript
const heartbeatConditions = [eq(rules.orgId, orgId), isNotNull(rules.packId)];
if (repo) {
  heartbeatConditions.push(
    sql`(${rules.conditionConfig}->>'repo' = ${repo} OR ${rules.actionConfig}->>'repo' = ${repo})`,
  );
}

const allPackRules = await db
  .select({ id: rules.id, packId: rules.packId, conditionConfig: rules.conditionConfig, actionConfig: rules.actionConfig })
  .from(rules)
  .where(and(...heartbeatConditions));
```

### Tests (TDD):

#### Unit Tests:
- **Add NEW tests** to `analytics.service.test.ts` for `getPackAnalytics` and `getHeartbeat` with repo param (these methods don't call `integrationsService`, so the existing single-mock setup works)
- For `getDashboardSummary` testing: requires adding `integrationsService` mock to the test setup since `getDashboardSummary` calls `this.getConnectedProviders()` → `this.integrationsService.listByOrg()`. Also requires adding `rules`, `policies`, `policyWebhookDeliveries` table mocks and `selectDistinctOn` chain method to the DB mock. Scope the test carefully:

```typescript
const mockIntegrationsService = { listByOrg: vi.fn().mockResolvedValue([]) };
service = new AnalyticsService(mockBillingService as never, mockIntegrationsService as never);
```

- Alternatively, limit Phase 2 tests to `getPackAnalytics`/`getHeartbeat` (simpler mocking) and defer `getDashboardSummary` testing to integration tests

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/api test` passes
- [ ] TypeScript compiles: `pnpm --filter @tinyops/api build`

#### Manual Verification:
- [ ] Dashboard summary loads correctly with and without repo filter
- [ ] Pack analytics page loads correctly with repo context
- [ ] Heartbeat visualization works with repo filter

---

## Phase 3: canDeleteAccount — Single GROUP BY Query (P1, ~45 min)

### Overview
Replace the for-loop that runs 2 queries per owned org with a single aggregation query that returns admin counts and total counts per org in one roundtrip.

### Implementation:

#### 1. Rewrite canDeleteAccount
**File**: `apps/api/src/modules/account/account.service.ts`
**Lines**: 42-79

**Before:**
```typescript
async canDeleteAccount(userId: string): Promise<{
  canDelete: boolean;
  blockingOrgs: AccountDeletionStatus['blockingOrgs'];
}> {
  const db = getDb();
  const ownedOrgs = await db
    .select({ id: organizations.id, name: organizations.name, createdAt: organizations.createdAt })
    .from(organizations)
    .where(eq(organizations.ownerId, userId));

  const blockingOrgs: AccountDeletionStatus['blockingOrgs'] = [];

  for (const org of ownedOrgs) {
    const [adminCount] = await db
      .select({ value: count() })
      .from(orgMembers)
      .where(and(eq(orgMembers.orgId, org.id), eq(orgMembers.role, 'admin')));

    const [memberCount] = await db
      .select({ value: count() })
      .from(orgMembers)
      .where(eq(orgMembers.orgId, org.id));

    blockingOrgs.push({
      id: org.id,
      name: org.name,
      memberCount: memberCount?.value ?? 0,
      ownerSince: org.createdAt?.toISOString() ?? '',
      hasAdmins: (adminCount?.value ?? 0) > 0,
    });
  }

  return { canDelete: blockingOrgs.length === 0, blockingOrgs };
}
```

**After:**
```typescript
async canDeleteAccount(userId: string): Promise<{
  canDelete: boolean;
  blockingOrgs: AccountDeletionStatus['blockingOrgs'];
}> {
  const db = getDb();
  const ownedOrgs = await db
    .select({ id: organizations.id, name: organizations.name, createdAt: organizations.createdAt })
    .from(organizations)
    .where(eq(organizations.ownerId, userId));

  if (ownedOrgs.length === 0) {
    return { canDelete: true, blockingOrgs: [] };
  }

  const orgIds = ownedOrgs.map((o) => o.id);
  const memberStats = await db
    .select({
      orgId: orgMembers.orgId,
      totalCount: sql<number>`count(*)::int`,
      adminCount: sql<number>`count(*) filter (where ${orgMembers.role} = 'admin')::int`,
    })
    .from(orgMembers)
    .where(inArray(orgMembers.orgId, orgIds))
    .groupBy(orgMembers.orgId);

  const statsMap = new Map(memberStats.map((s) => [s.orgId, s]));

  const blockingOrgs: AccountDeletionStatus['blockingOrgs'] = ownedOrgs.map((org) => {
    const stats = statsMap.get(org.id);
    return {
      id: org.id,
      name: org.name,
      memberCount: stats?.totalCount ?? 0,
      ownerSince: org.createdAt?.toISOString() ?? '',
      hasAdmins: (stats?.adminCount ?? 0) > 0,
    };
  });

  return { canDelete: blockingOrgs.length === 0, blockingOrgs };
}
```

**Key detail:** Both `totalCount` and `adminCount` use `sql<number>` with `::int` cast. PostgreSQL `count()` returns `bigint`, which `postgres.js` serializes as a string without the cast. The `::int` ensures numeric values that match the `sql<number>` type annotation. This follows the existing pattern at `analytics.service.ts:98`.

**Updated import at top of file (line 4):**
```typescript
import { eq, and, count, desc, inArray, sql } from 'drizzle-orm';
```

(Adding `inArray` and `sql` to the existing import.)

#### 2. Early return guards empty `inArray`
The `if (ownedOrgs.length === 0)` guard on line 287 ensures `orgIds` is never empty when passed to `inArray()`. Drizzle throws on empty arrays in `inArray()`, so this guard is critical.

### Tests (TDD):

#### Unit Tests:
**New file**: `apps/api/src/modules/account/account.service.test.ts`

Create a new test file (none exists) with mocked DB chains following the same pattern as `organizations.service.test.ts`:

```typescript
// Test cases:
// 1. User with 0 owned orgs → { canDelete: true, blockingOrgs: [] }
// 2. User with 3 owned orgs → returns correct member counts and admin flags from batched result
// 3. User with orgs that have no members in stats → defaults to 0/false
```

The mock must include: `eq`, `and`, `count`, `inArray`, `sql`, `desc` from drizzle-orm. The DB chain mock needs `groupBy` method support.

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/api test` passes
- [ ] TypeScript compiles: `pnpm --filter @tinyops/api build`

#### Manual Verification:
- [ ] Account deletion status endpoint returns correct blocking orgs
- [ ] Delete Account modal shows correct org cards with member counts
- [ ] Settings > Danger Zone loads in <200ms for multi-org owner

---

## Phase 4: initiateOrgDeletion & cancelOrgDeletion — Batch Fetch + Bulk Email Queue (P1, ~1.5 hrs)

### Overview
Both `initiateOrgDeletion` (lines 204-231) and `cancelOrgDeletion` (lines 275-298) loop over members with individual SELECT + email queue per member. Fix both with:
1. Single JOIN query to fetch all member emails in one roundtrip
2. Add `queueEmailBulk` method to EmailQueueService using BullMQ's `addBulk()`
3. Replace sequential loops with batch operations

### Implementation:

#### 1. Add queueEmailBulk to EmailQueueService
**File**: `apps/api/src/modules/notifications/email-queue.service.ts`

Add after the existing `queueEmail` method:

```typescript
async queueEmailBulk(jobs: EmailJobData[]): Promise<number> {
  if (jobs.length === 0) return 0;
  try {
    const bulkJobs = jobs.map((data) => ({
      name: 'send',
      data,
      opts: {
        attempts: 3,
        backoff: { type: 'exponential' as const, delay: 2000 },
        removeOnComplete: { count: 500 },
        removeOnFail: { count: 1000 },
      },
    }));
    await this.emailQueue.addBulk(bulkJobs);
    return jobs.length;
  } catch (error) {
    logger.warn(
      { error: String(error), count: jobs.length },
      'Failed to bulk queue emails',
    );
    return 0;
  }
}
```

#### 2. Rewrite initiateOrgDeletion member notification loop
**File**: `apps/api/src/modules/organizations/organizations.service.ts`
**Lines**: 204-231

**Before:**
```typescript
const members = await db
  .select({ userId: orgMembers.userId })
  .from(orgMembers)
  .where(eq(orgMembers.orgId, orgId));

const [owner] = await db.select({ name: users.name, email: users.email }).from(users).where(eq(users.id, org.ownerId)).limit(1);
const appUrl = appConfig.frontendUrl;

for (const member of members) {
  const [memberUser] = await db.select({ email: users.email, name: users.name }).from(users).where(eq(users.id, member.userId)).limit(1);
  if (!memberUser) continue;

  await this.emailQueue.queueEmail({
    to: memberUser.email,
    subject: `"${org.name}" is scheduled for deletion`,
    templateId: 'org-deletion-initiated',
    data: {
      orgName: org.name,
      ownerName: owner?.name ?? owner?.email ?? 'The owner',
      ownerEmail: owner?.email ?? '',
      deletionDate: deletesAt.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' }),
      settingsUrl: `${appUrl}/settings?tab=danger`,
      isOwner: member.userId === org.ownerId,
      recipientName: memberUser.name ?? memberUser.email.split('@')[0],
    },
    notificationId: null,
  });
}
```

**After:**
```typescript
const memberUsers = await db
  .select({
    userId: orgMembers.userId,
    email: users.email,
    name: users.name,
  })
  .from(orgMembers)
  .innerJoin(users, eq(users.id, orgMembers.userId))
  .where(eq(orgMembers.orgId, orgId));

const [owner] = await db.select({ name: users.name, email: users.email }).from(users).where(eq(users.id, org.ownerId)).limit(1);
const appUrl = appConfig.frontendUrl;
const deletionDateStr = deletesAt.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });

const emailJobs = memberUsers.map((member) => ({
  to: member.email,
  subject: `"${org.name}" is scheduled for deletion`,
  templateId: 'org-deletion-initiated' as const,
  data: {
    orgName: org.name,
    ownerName: owner?.name ?? owner?.email ?? 'The owner',
    ownerEmail: owner?.email ?? '',
    deletionDate: deletionDateStr,
    settingsUrl: `${appUrl}/settings?tab=danger`,
    isOwner: member.userId === org.ownerId,
    recipientName: member.name ?? member.email.split('@')[0],
  },
  notificationId: null,
}));

await this.emailQueue.queueEmailBulk(emailJobs);
```

#### 3. Rewrite cancelOrgDeletion member notification loop
**File**: `apps/api/src/modules/organizations/organizations.service.ts`
**Lines**: 275-298

**Before:**
```typescript
const members = await db
  .select({ userId: orgMembers.userId })
  .from(orgMembers)
  .where(eq(orgMembers.orgId, orgId));

const [owner] = await db.select({ name: users.name }).from(users).where(eq(users.id, org.ownerId)).limit(1);
const appUrl = appConfig.frontendUrl;

for (const member of members) {
  const [memberUser] = await db.select({ email: users.email }).from(users).where(eq(users.id, member.userId)).limit(1);
  if (!memberUser) continue;

  await this.emailQueue.queueEmail({
    to: memberUser.email,
    subject: `"${org.name}" deletion has been cancelled`,
    templateId: 'org-deletion-cancelled',
    data: {
      orgName: org.name,
      ownerName: owner?.name ?? 'The owner',
      dashboardUrl: appUrl,
    },
    notificationId: null,
  });
}
```

**After:**
```typescript
const memberUsers = await db
  .select({ email: users.email })
  .from(orgMembers)
  .innerJoin(users, eq(users.id, orgMembers.userId))
  .where(eq(orgMembers.orgId, orgId));

const [owner] = await db.select({ name: users.name }).from(users).where(eq(users.id, org.ownerId)).limit(1);
const appUrl = appConfig.frontendUrl;

const emailJobs = memberUsers.map((member) => ({
  to: member.email,
  subject: `"${org.name}" deletion has been cancelled`,
  templateId: 'org-deletion-cancelled' as const,
  data: {
    orgName: org.name,
    ownerName: owner?.name ?? 'The owner',
    dashboardUrl: appUrl,
  },
  notificationId: null,
}));

await this.emailQueue.queueEmailBulk(emailJobs);
```

### Tests (TDD):

#### Unit Tests:
**File**: `apps/api/src/modules/notifications/email-queue.service.test.ts` (existing)
- Add test for `queueEmailBulk` — verify it calls `emailQueue.addBulk` with correct shape
- Add test for `queueEmailBulk` with empty array returns 0 without calling addBulk
- Add test for `queueEmailBulk` error handling returns 0 and logs warning

**File**: `apps/api/src/modules/organizations/organizations.service.test.ts` (existing)
- **Add NEW tests** (not update — these tests don't exist yet) for `initiateOrgDeletion` and `cancelOrgDeletion`
- Must pass mock constructor dependencies since these methods use `this.billingService`, `this.emailQueue`, `this.auditWriter`:

```typescript
const mockBilling = { cancelSubscription: vi.fn().mockResolvedValue(undefined) };
const mockEmailQueue = { queueEmailBulk: vi.fn().mockResolvedValue(5) };
const mockAuditWriter = { write: vi.fn().mockResolvedValue(undefined) };
service = new mod.OrganizationsService(mockBilling as never, mockEmailQueue as never, mockAuditWriter as never);
```

- Verify: JOIN query returns member+user data in one result, `queueEmailBulk` called once with correct array length

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/api test` passes
- [ ] TypeScript compiles: `pnpm --filter @tinyops/api build`

#### Manual Verification:
- [ ] Org deletion sends emails to all members (check BullMQ dashboard or logs)
- [ ] Org deletion completes in <1s regardless of team size
- [ ] Cancellation emails sent correctly

---

## Phase 5: Connection Pool Configuration (P2, ~5 min)

### Overview
Add explicit `max` connection limit to BOTH postgres clients to prevent connection exhaustion under Railway's limits.

### Implementation:

#### 1. Add max connections to both postgres clients
**File**: `packages/db/src/index.ts`

**Before (line 18, inside getDb):**
```typescript
const client = postgres(connectionString);
```

**After:**
```typescript
const client = postgres(connectionString, { max: 20 });
```

**Before (line 29, inside getRawClient):**
```typescript
rawClient = postgres(connectionString);
```

**After:**
```typescript
rawClient = postgres(connectionString, { max: 5 });
```

Note: `getRawClient()` is used only for migrations and one-off queries, so a lower pool of 5 is sufficient. The main application client (`getDb`) gets 20, leaving headroom within Railway's 25-100 connection cap.

### Success Criteria:

#### Automated Verification:
- [ ] TypeScript compiles: `pnpm --filter @tinyops/db build`
- [ ] API still connects to DB: `pnpm --filter @tinyops/api test` passes

---

## Phase 6: Frontend — Loading State & Error Recovery for Deletion Status (P1, ~25 min)

### Overview
Both the Delete Account button and the Delete Organization section can show incorrect state before their respective status fetches resolve. Gate both behind loading states from `useApiCall`. Provide error recovery paths if either status fetch fails.

### Implementation:

#### 1. Extract loading and error state from both useApiCall hooks
**File**: `apps/web/src/components/settings/danger-tab.tsx`
**Lines**: 33-34

**Before:**
```typescript
const { data: deletionStatus, setData: setDeletionStatus } = useApiCall(() => apiClient.getOrgDeletionStatus());
const { data: accountStatus, setData: setAccountStatus } = useApiCall(() => apiClient.getAccountDeletionStatus());
```

**After:**
```typescript
const { data: deletionStatus, setData: setDeletionStatus, loading: deletionStatusLoading, error: deletionStatusError, retry: retryDeletionStatus } = useApiCall(() => apiClient.getOrgDeletionStatus());
const { data: accountStatus, setData: setAccountStatus, loading: accountStatusLoading, error: accountStatusError, retry: retryAccountStatus } = useApiCall(() => apiClient.getAccountDeletionStatus());
```

#### 2. Gate Delete Account button on loading state and add error recovery
**File**: `apps/web/src/components/settings/danger-tab.tsx`
**Lines**: 206-213

**Before:**
```typescript
<Button
  variant="danger-solid"
  size="sm"
  onClick={() => setDeleteAccountOpen(true)}
>
  <AlertTriangle className="h-3.5 w-3.5" />
  Delete Account
</Button>
```

**After:**
```typescript
{accountStatusError ? (
  <Button
    variant="danger"
    size="sm"
    onClick={retryAccountStatus}
  >
    Unable to load status. Retry
  </Button>
) : (
  <Button
    variant="danger-solid"
    size="sm"
    onClick={() => setDeleteAccountOpen(true)}
    disabled={accountStatusLoading}
    loading={accountStatusLoading}
    aria-busy={accountStatusLoading}
  >
    <AlertTriangle className="h-3.5 w-3.5" />
    Delete Account
  </Button>
)}
```

This mirrors the existing error handling pattern for Transfer Ownership (which shows "Unable to load admins. Please refresh." when `adminFetchError` is true).

#### 3. Gate the Delete Organization button with loading/error state
**File**: `apps/web/src/components/settings/danger-tab.tsx`
**Lines**: 153-160

Add loading/error handling to the Delete Organization button (mirrors the account button pattern):

**Before:**
```typescript
{isOwner ? (
  <Button
    variant="danger-solid"
    size="sm"
    loading={loadingStats}
    onClick={handleDeleteOrgClick}
  >
    <Trash2 className="h-3.5 w-3.5" />
    Delete Organization
  </Button>
```

**After:**
```typescript
{isOwner ? (
  deletionStatusError ? (
    <Button variant="danger" size="sm" onClick={retryDeletionStatus}>
      Unable to load status. Retry
    </Button>
  ) : (
    <Button
      variant="danger-solid"
      size="sm"
      loading={loadingStats || deletionStatusLoading}
      disabled={deletionStatusLoading}
      aria-busy={deletionStatusLoading}
      onClick={handleDeleteOrgClick}
    >
      <Trash2 className="h-3.5 w-3.5" />
      Delete Organization
    </Button>
  )
```

This prevents the user from clicking "Delete Organization" while the status is loading, and shows a retry if the status fetch fails (preventing a confusing 409 if the org is already pending deletion).

#### 4. Gate the modal's canDelete prop safely
**File**: `apps/web/src/components/settings/danger-tab.tsx`
**Line**: 245

**Before:**
```typescript
canDelete={accountStatus?.canDelete ?? true}
```

**After:**
```typescript
canDelete={accountStatus?.canDelete ?? false}
```

This ensures the modal defaults to "cannot delete" until status is confirmed. The button's `disabled` state prevents opening the modal before status loads, so users won't see an empty blocking-orgs list.

### Success Criteria:

#### Automated Verification:
- [ ] TypeScript compiles: `pnpm --filter @tinyops/web build`
- [ ] Verify `useApiCall` hook returns `loading`, `error`, and `retry` properties

#### Manual Verification:
- [ ] Delete Account button shows loading spinner briefly on first mount
- [ ] Delete Account button is not clickable until account status loads
- [ ] Delete Organization button is not clickable until org deletion status loads
- [ ] If either status fetch fails, "Unable to load status. Retry" button appears
- [ ] Clicking retry re-fetches the respective status
- [ ] Modal correctly shows blockers or allows deletion after status resolves
- [ ] Screen reader announces loading state via aria-busy
- [ ] If org is already pending deletion and status loads, DeletionPendingCard renders (not the delete button)

---

## Phase 7: Frontend — Wording Update, Animation & Accessibility Polish (P2, ~25 min)

### Overview
Since email notifications are now batched (not blocking the response), update ALL references from synchronous to async wording. Add staggered animation with reduced-motion support. Add missing `aria-busy` to the Delete Organization confirm button. Conditionally hide notification wording for solo-user orgs.

**Design decision:** NO optimistic UI for org deletion. All four reviews (Senior, UX, Consumer, Validate) agreed: optimistic success on an irreversible destructive action is unsafe. The backend fix in Phase 4 makes deletion respond in <100ms, eliminating the need for optimistic patterns. The existing synchronous flow (spinner → wait for response → show success) is the correct UX.

### Implementation:

#### 0. Fix "What happens immediately" wording in consequences step
**File**: `apps/web/src/components/settings/delete-organization-modal.tsx`
**Line**: 130

**Before:**
```typescript
<li>All team members notified via email</li>
```

**After:**
```typescript
<li>All team members will be notified via email</li>
```

After Phase 4, notifications are queued asynchronously via BullMQ — not sent synchronously. The consequences step must not promise immediate delivery.

#### 0b. Add aria-busy to Delete Organization confirm button
**File**: `apps/web/src/components/settings/delete-organization-modal.tsx`
**Line**: 228

**Before:**
```typescript
<Button
  variant="danger-solid"
  size="sm"
  onClick={handleDelete}
  disabled={!inputMatches || isSubmitting}
  className="transition-opacity duration-150"
>
```

**After:**
```typescript
<Button
  variant="danger-solid"
  size="sm"
  onClick={handleDelete}
  disabled={!inputMatches || isSubmitting}
  aria-busy={isSubmitting}
  className="transition-opacity duration-150"
>
```

This matches the codebase convention (`confirmation-modal.tsx:118`, `transfer-ownership-dialog.tsx:162`) of marking submitting buttons with `aria-busy`.

#### 1. Update success step wording with conditional notification text
**File**: `apps/web/src/components/settings/delete-organization-modal.tsx`
**Lines**: 264-269

**Before:**
```typescript
<div className="space-y-2 mb-4">
  {['Your subscription has been cancelled', 'Team members have been notified', `You can cancel deletion any time before ${deletionDate}`].map((step, i) => (
    <p key={i} className="text-xs text-content-tertiary">
      <span className="text-accent font-semibold">{i + 1}.</span> {step}
    </p>
  ))}
</div>
```

**After:**
```typescript
<motion.div
  initial="hidden"
  animate={shouldReduceMotion ? 'visible' : 'visible'}
  variants={{
    hidden: {},
    visible: {
      transition: shouldReduceMotion
        ? {}
        : { staggerChildren: 0.12, delayChildren: 0.1 },
    },
  }}
  className="space-y-2 mb-4"
>
  {[
    'Your subscription has been cancelled',
    ...(stats && stats.teamMemberCount > 1 ? ['Team members will be notified via email'] : []),
    `You can cancel deletion any time before ${deletionDate}`,
  ].map((stepText, i) => (
    <motion.p
      key={i}
      variants={shouldReduceMotion
        ? { hidden: { opacity: 1 }, visible: { opacity: 1 } }
        : { hidden: { opacity: 0, x: -8 }, visible: { opacity: 1, x: 0 } }
      }
      className="text-xs text-content-tertiary"
    >
      <span className="text-accent font-semibold">{i + 1}.</span> {stepText}
    </motion.p>
  ))}
</motion.div>
```

#### 2. Add useReducedMotion import and hook call
**File**: `apps/web/src/components/settings/delete-organization-modal.tsx`

Add at the top of the component function (after existing hooks):

```typescript
const shouldReduceMotion = useReducedMotion();
```

The `useReducedMotion` is available from framer-motion (already imported via `@/components/ui/motion`). Check if the motion module re-exports it; if not, import directly from `framer-motion`.

#### 3. Fix `step` variable shadowing in map callback
**Line 265:** The `.map((step, i) => ...)` parameter shadows the component-level `step` state variable. The rename to `stepText` in the "After" code above fixes this pre-existing issue.

#### 4. Update DeletionPendingCard for solo users (consistency)
**File**: `apps/web/src/components/settings/deletion-pending-card.tsx`
**Line**: ~105

The persistent `DeletionPendingCard` (shown on return visits) unconditionally displays "Team members have been notified." This contradicts Phase 7's conditional logic in the modal. Update to match:

- If the card receives `teamMemberCount` as a prop (or can derive it from context), conditionally hide the notification text for solo users
- Alternatively, change the static text to "Team members will be notified via email" (async-aware wording) since notifications are now best-effort via BullMQ

#### 5. Note on presets.stepForward and reduced-motion
The `presets.stepForward` animations on all three modal steps (lines 114, 178, 249) and the spring-bounce icon animation (lines 250-257) do NOT check `useReducedMotion()`. These are fast transitions (150ms via `timing.micro` and 400ms spring) that are unlikely to cause discomfort, but for full consistency with the codebase convention, consider wrapping them in a reduced-motion check in future work. For this PR, adding `useReducedMotion` to the stagger animation (the newly added code) is sufficient — existing animations are out of scope.

### Tests (TDD):

No automated tests for animation behavior. TypeScript compilation and manual verification only.

### Success Criteria:

#### Automated Verification:
- [ ] TypeScript compiles: `pnpm --filter @tinyops/web build`

#### Manual Verification:
- [ ] Consequences step says "will be notified" not "notified" (async-aware)
- [ ] Success step items animate in with stagger (120ms between items, 100ms initial delay)
- [ ] With `prefers-reduced-motion: reduce` enabled, items appear instantly without animation
- [ ] Solo-user orgs (1 member) do NOT show "Team members will be notified" text in modal or pending card
- [ ] Multi-user orgs DO show the notification text
- [ ] Delete Organization confirm button announces `aria-busy` to screen readers during submission
- [ ] DeletionPendingCard wording is consistent with modal success step

---

## Phase 8: Frontend — Client-Side Request Timeout (P2, ~15 min)

### Overview
Add a timeout to the api-client `request` function to prevent infinite spinners when backend hangs. Use native `AbortSignal.any()` (supported in all modern browsers: Chrome 116+, Firefox 124+, Safari 17.4+) rather than a custom polyfill to avoid memory leaks.

### Implementation:

#### 1. Add timeout to request function
**File**: `apps/web/src/lib/api-client.ts`
**Lines**: 34-72

**Before:**
```typescript
async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const session = await getSession();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(options.headers as Record<string, string>),
  };

  if (session?.accessToken) {
    headers['Authorization'] = `Bearer ${session.accessToken}`;
  }

  let res: Response;
  try {
    res = await fetch(`${API_URL}${path}`, { ...options, headers });
  } catch (err) {
    connectionListener?.onFailure();
    throw err;
  }
  // ...
}
```

**After:**
```typescript
const DEFAULT_TIMEOUT_MS = 15_000;

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const session = await getSession();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(options.headers as Record<string, string>),
  };

  if (session?.accessToken) {
    headers['Authorization'] = `Bearer ${session.accessToken}`;
  }

  const timeoutSignal = AbortSignal.timeout(DEFAULT_TIMEOUT_MS);
  const signal = options.signal
    ? AbortSignal.any([options.signal, timeoutSignal])
    : timeoutSignal;

  let res: Response;
  try {
    res = await fetch(`${API_URL}${path}`, { ...options, headers, signal });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'TimeoutError') {
      connectionListener?.onFailure();
      throw new ApiError(
        'The server didn\'t respond in time. Your request may still be processing. Please check the current status before retrying.',
        408,
      );
    }
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw err;
    }
    connectionListener?.onFailure();
    throw err;
  }
  // ... rest unchanged
}
```

**Key differences from previous version:**
1. Uses native `AbortSignal.timeout()` which throws `TimeoutError` (not `AbortError`) — allows distinguishing timeout from user-initiated abort
2. Uses native `AbortSignal.any()` — no custom polyfill needed, no memory leak risk
3. Error message is actionable: tells user the request may still be processing (critical for destructive operations)
4. Does NOT catch user-initiated `AbortError` (re-throws it) — preserves existing abort behavior for polling/navigation

### Success Criteria:

#### Automated Verification:
- [ ] TypeScript compiles: `pnpm --filter @tinyops/web build`

#### Manual Verification:
- [ ] If API takes >15s, error toast shows the actionable timeout message
- [ ] Normal requests (<15s) work as before
- [ ] User-initiated aborts (navigation, unmount) are NOT caught as timeouts
- [ ] Requests with custom abort signals (e.g., scan polling) still respect their own signals
- [ ] The 15s timeout does not interfere with legitimate long-polling endpoints (which use their own AbortSignal and will abort via that signal, not the timeout)

---

## Testing Strategy

Tests are integrated into each phase above. The approach is:
- **Phase 1**: Update existing test assertions in `organizations.service.test.ts`, add `count`/`inArray` to drizzle-orm mock
- **Phase 2**: Update existing tests in `analytics.service.test.ts`
- **Phase 3**: Create NEW file `account.service.test.ts` with mocked DB chains and `groupBy` support
- **Phase 4**: Create NEW tests for `initiateOrgDeletion`/`cancelOrgDeletion` with mock constructor dependencies; update `email-queue.service.test.ts`
- **Phase 5**: No new tests (configuration change, validated by existing test suite)
- **Phase 6-8** (frontend): TypeScript compilation validates correctness. Manual verification covers UX behavior.

Test commands:
```bash
pnpm --filter @tinyops/api test          # Backend unit tests
pnpm --filter @tinyops/api build         # TypeScript check
pnpm --filter @tinyops/web build         # Frontend TypeScript check
```

## Performance Targets

| Operation | Before (at scale) | After | Measurement |
|-----------|-------------------|-------|-------------|
| `getMemberCount` (500 members) | ~50ms (fetch 500 rows) | <5ms (single COUNT) | 1 query vs N rows |
| `getDashboardSummary` (200 rules, repo filter) | ~300ms (fetch all + filter) | <50ms (SQL WHERE) | Reduced data transfer |
| `canDeleteAccount` (10 orgs) | ~200ms (20 sequential queries) | <30ms (2 queries total) | O(1) vs O(2N) |
| `initiateOrgDeletion` (50 members) | ~2-5s (100 sequential queries) | <100ms (1 JOIN + 1 bulk insert) | O(1) vs O(2N) |
| Connection pool | Unlimited (potential exhaustion) | max=20/5 (bounded) | No runaway connections |

## Review Findings Addressed

All findings from both review cycles have been incorporated:

| Finding | Source | Resolution |
|---------|--------|------------|
| Optimistic UI unsafe for destructive actions | UX (Blocker), Consumer (High), Senior (Medium), Validate (Medium) | Removed entirely from Phase 7. Backend <100ms makes it unnecessary. |
| Missing `::int` cast on SQL FILTER | Senior (High), Validate (High) | Phase 3 now uses `count(*)::int` and `count(*) filter(...)::int` |
| No existing tests for initiateOrgDeletion/cancelOrgDeletion | Validate (High), Senior (Medium) | Phase 4 tests section says "Add NEW tests" with mock constructor deps |
| drizzle-orm mock missing `count`/`inArray` | Senior (Medium), Validate (Medium) | Phase 1 explicitly updates the mock |
| `getRawClient()` also unbounded | Senior (Medium) | Phase 5 now configures both clients |
| `anySignal` polyfill leaks event listeners | UX (Medium), Senior (Medium), Validate (Low) | Phase 8 uses native `AbortSignal.any()` and `AbortSignal.timeout()` instead |
| Stagger animation ignores `prefers-reduced-motion` | UX (Medium) | Phase 7 uses `useReducedMotion()` hook with conditional variants |
| Button loading not communicated to assistive tech | UX (Medium) | Phase 6 adds `aria-busy={accountStatusLoading}` |
| No error recovery when account status fetch fails | Consumer (High) | Phase 6 adds error state with retry button |
| Timeout error not actionable for destructive ops | UX (Medium), Consumer (Moderate) | Phase 8 message explains request may still be processing |
| "Team members notified" shown to solo users | Consumer (Low) | Phase 7 conditionally hides text when teamMemberCount <= 1 |
| `onDeleted` race if modal closed during flight | Senior (Medium), Consumer (Moderate) | Removed by eliminating optimistic UI — `onDeleted` only fires after confirmed response |
| Optimistic date hardcodes 30-day period | UX (Low), Consumer (Moderate) | Removed by eliminating optimistic UI |
| `delayChildren: 0.2` too slow | UX (Low) | Reduced to 0.1 in Phase 7 |
| `isSubmitting` stale state on unmount | Validate (Medium) | Removed by eliminating optimistic UI — state is always consistent |
| No account.service.test.ts exists | Validate (Low) | Phase 3 test section notes new file creation |
| `as const` on templateId unnecessary | Validate (Low) | Kept for clarity (harmless, makes intent explicit) |
| Line numbers off by 1 in places | Senior (Low), Validate (Low) | Corrected in Phase 3 (lines 42-79) and Phase 6 |
| Phase 2 test needs `integrationsService` mock for `getDashboardSummary` | Senior v2 (Medium) | Phase 2 test section now documents the mock requirement and suggests scoping to `getPackAnalytics`/`getHeartbeat` |
| Phase 2 DB mock missing `selectDistinctOn`/schema | Senior v2 (Medium) | Phase 2 test section notes full mock requirements for `getDashboardSummary` |
| "What happens immediately" says instant notifications | Consumer v2 (Medium) | Phase 7 step 0 changes line 130 wording to "will be notified" |
| No loading/error gate for `getOrgDeletionStatus` | Consumer v2 (Moderate) | Phase 6 now gates both Delete Account AND Delete Organization on their respective status fetches |
| DeletionPendingCard shows "notified" for solo users | Consumer v2 (Low) | Phase 7 step 4 addresses persistent card wording |
| Missing `aria-busy` on Delete Organization confirm button | UX v2 (Low) | Phase 7 step 0b adds `aria-busy={isSubmitting}` |
| `presets.stepForward` doesn't check reduced-motion | UX v2 (Low) | Phase 7 step 5 documents as out-of-scope for this PR (existing code, fast transitions) |
| `inArray` comment inaccuracy in Phase 1 | Senior v2 (Low) | Corrected — Phase 1 mock only adds `count` now |
| "Update" vs "Add" test terminology | Senior v2 (Low), Validate v2 (Low) | Phase 2 and 4 test sections now say "Add NEW tests" |

## References

- Original issue: GitHub #277
- Existing correct pattern: `analytics.service.ts:516-528` (`findRuleIdsByRepo` with JSONB SQL filter)
- Existing correct pattern: `organizations.service.ts:131` (`getOrgStats` using `count()`)
- Existing correct pattern: `analytics.service.ts:98` (`::int` cast on sql FILTER expression)
- BullMQ `addBulk`: https://docs.bullmq.io/guide/queues/adding-bulks
- MDN `AbortSignal.any()`: https://developer.mozilla.org/en-US/docs/Web/API/AbortSignal/any_static
- MDN `AbortSignal.timeout()`: https://developer.mozilla.org/en-US/docs/Web/API/AbortSignal/timeout_static
- Deep audit report: `docs/context/audits/2026-05-04-backend-deep-audit.md`
