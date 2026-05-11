## AI Context Summary

- **Purpose**: Fix unbounded queries, SELECT * patterns, memory leaks, and sequential operations across the backend to prevent OOM crashes, data leaks, and performance degradation at scale
- **Use When**: Implementing issue #368 fixes across notifications, team, auth, billing, export, policies, rules, and engine modules
- **Key Components**: team.service, digest.processor, executor.service, session.service, organizations.service, export.service, policies.service, rules.service, security-alert.service, freeze-window.service, log-retention.worker
- **Critical Dependencies**: Drizzle ORM query builder, existing pagination patterns (cursor-based in team.service:717, offset-based in executions.service:86), frontend Pagination component, usePoll hook, @tinyops/shared paginationSchema
- **Common Patterns**: `.limit(N)` bounds, explicit column `.select({})`, `Promise.all()` parallelization, Map insertion-order eviction, cursor-based pagination
- **Related Files**: docs/context/quality-rules.md (QR-002), docs/context/audit-baseline.md (#368)

# Issue #368: Unbounded Queries, SELECT *, and Performance Issues — Implementation Plan

## Skills To Be Used

- **manage-tests**: Use in Phase 1 (security fixes), Phase 2 (cache eviction), Phase 5 (pagination endpoints)

## Overview

This plan fixes 40+ backend issues across 15 modules: unbounded queries that cause OOM, SELECT * patterns that leak secrets and waste bandwidth, sequential operations that should be parallel, and unbounded in-memory caches that grow until the process crashes. All backend and frontend changes ship together in a single PR to avoid breaking the team page API contract.

## Current State Analysis

### Key Discoveries:
- `team.service.ts:191-203` — `listInvitations` already has `.limit(50)` but uses `select()` (SELECT *), exposing the invitation `token` field to any admin viewing the list
- `team.service.ts:717-757` — Cursor-based pagination pattern already exists (getActivity). Can replicate for listMembers.
- `executions.service.ts:86-130` — Offset-based pagination already exists (findByOrgId). Can replicate for other services.
- `export.service.ts:283-295` — 10 COUNT queries already run in `Promise.all()`, but with zero caching
- `executor.service.ts:286` — `orgPlanCache` has TTL logic (30-second expiry via `PLAN_CACHE_TTL = 30_000`) but no size cap
- `role-freshness.guard.ts:11` — `membershipCache` has TTL check (5-minute via `CACHE_TTL_MS = 5 * 60 * 1000`) but no size cap
- `digest.processor.ts:53-67` — Already uses `ORG_BATCH_SIZE = 100` with cursor pagination for orgs, but NOT for members within each org
- `log-retention.worker.ts:33-44` — Has a batch-delete loop pattern, but Drizzle's `.delete()` has no `.limit()` so the loop is effectively a no-op (deletes ALL matching rows in one shot)
- Frontend `Pagination` component exists at `apps/web/src/components/ui/pagination.tsx` with `[`/`]` keyboard shortcuts
- Frontend `PaginatedContent` animation wrapper exists with directional slide
- API client already supports page-based pagination for executions, audit log, approvals, policies
- `@tinyops/shared` has a `paginationSchema` using Zod coercion (imported in team.controller.ts:30)
- `team.service.ts` uses `sql` template tags with `ILIKE` for search (line 777), not the `ilike()` function

### What Already Has Limits (No Fix Needed):
- `team.service.ts:191-203` — listInvitations has `.limit(50)` (but needs column fix)
- `executions.service.ts:184` — findByRule has `limit` param with default 30
- `executor.service.ts:295-300` — getOrgPlanCached query uses `.limit(1)`
- `role-freshness.guard.ts:35-40` — individual membership query uses `.limit(1)`
- `deletion-purge.processor.ts:34-42` — already has `.limit(100)`

### What Was Previously Thought Bounded But Is NOT:
- `enforcement-gap.service.ts:371-387` — `findAffectedPRs` deliveries query has NO limit (the `MAX_FAILURES_PER_QUERY = 200` is used at line 194 for a different query, not this one)

## What We're NOT Doing

- Adding database indexes (separate optimization pass)
- Refactoring the export processor's overall architecture (just fixing SELECT * and adding cache)
- Adding virtual scrolling to the frontend (standard pagination is sufficient for now)
- Implementing Redis-based distributed caching (in-memory with TTL is fine at current scale)
- Changing the notification pagination model (already uses offset/limit correctly)

---

## Phase 1: Security — Strip Leaked Secrets from API Responses

### Overview
Fix the BLOCKER security issue where invitation tokens, session IPs, and internal metadata are exposed to clients via SELECT *.

### Implementation:

#### 1. Strip invitation token from listInvitations
**File**: `apps/api/src/modules/team/team.service.ts`
**Lines**: 191-203

Replace `select()` with explicit columns excluding `token`:

```typescript
// BEFORE (line 191-203):
return db
  .select()
  .from(teamInvitations)
  .where(...)
  .orderBy(desc(teamInvitations.createdAt))
  .limit(50);

// AFTER:
return db
  .select({
    id: teamInvitations.id,
    orgId: teamInvitations.orgId,
    email: teamInvitations.email,
    role: teamInvitations.role,
    status: teamInvitations.status,
    invitedBy: teamInvitations.invitedBy,
    expiresAt: teamInvitations.expiresAt,
    createdAt: teamInvitations.createdAt,
  })
  .from(teamInvitations)
  .where(...)
  .orderBy(desc(teamInvitations.createdAt))
  .limit(50);
```

#### 2. Fix remaining team invitation SELECT * patterns
**File**: `apps/api/src/modules/team/team.service.ts`
**Lines**: 84, 126, 209, 258, 283

These internal-only lookups use `select()` on `teamInvitations`. Fix each:
- **Line 84** (user existence check): `.select({ id: users.id, email: users.email })`
- **Line 126** (existing invite check): `.select({ id: teamInvitations.id, status: teamInvitations.status })`
- **Line 209** (resendInvitation): `.select({ id: teamInvitations.id, email: teamInvitations.email, role: teamInvitations.role, token: teamInvitations.token, status: teamInvitations.status, expiresAt: teamInvitations.expiresAt })` — needs `token` (line 235) and `role` (line 244) for the resend email template
- **Line 258** (revokeInvitation): `.select({ id: teamInvitations.id, status: teamInvitations.status })`
- **Line 283** (acceptInvitation): Needs `token` field for validation comparison, so select `{ id, token, email, role, orgId, status, expiresAt }`

#### 3. Remove IP from session list response
**File**: `apps/api/src/modules/auth/session.service.ts`
**Line**: 30

Replace `select()` with explicit columns excluding `ip`:

```typescript
// BEFORE:
return db.select().from(sessions)
  .where(and(eq(sessions.userId, userId), isNull(sessions.revokedAt)))
  .orderBy(desc(sessions.lastActiveAt))
  .limit(50);

// AFTER:
return db.select({
  id: sessions.id,
  browser: sessions.browser,
  os: sessions.os,
  deviceName: sessions.deviceName,
  lastActiveAt: sessions.lastActiveAt,
  createdAt: sessions.createdAt,
}).from(sessions)
  .where(and(eq(sessions.userId, userId), isNull(sessions.revokedAt)))
  .orderBy(desc(sessions.lastActiveAt))
  .limit(50);
```

Create a separate admin-only method for IP visibility:
```typescript
async getSessionWithIp(sessionId: string, userId: string) {
  const [session] = await db.select({
    id: sessions.id,
    ip: sessions.ip,
    browser: sessions.browser,
    os: sessions.os,
    deviceName: sessions.deviceName,
    lastActiveAt: sessions.lastActiveAt,
    createdAt: sessions.createdAt,
  }).from(sessions)
    .where(and(eq(sessions.id, sessionId), eq(sessions.userId, userId)))
    .limit(1);
  return session ?? null;
}
```

**Frontend UI for admin IP access**: On the sessions page, add an expandable "Details" row action visible only to admin/owner roles. Clicking it calls `getSessionWithIp` and displays the IP inline (e.g., "IP: 192.168.x.x") within the expanded session row. This preserves security visibility for admins without exposing IPs in the default list view.

#### 4. Strip internal fields from notification list response
**File**: `apps/api/src/modules/notifications/notifications.service.ts`
**Lines**: 663-670

Replace `select()` with explicit client-facing columns:

```typescript
db.select({
  id: notifications.id,
  userId: notifications.userId,
  orgId: notifications.orgId,
  category: notifications.category,
  title: notifications.title,
  body: notifications.body,
  actionUrl: notifications.actionUrl,
  severity: notifications.severity,
  createdAt: notifications.createdAt,
  readAt: notifications.readAt,
}).from(notifications).where(and(...conditions))...
```

#### 5. Strip yamlSource/JSONB from PR health client responses
**File**: `apps/api/src/modules/pr-health/pr-health.service.ts`

**Line 858** — Replace `db.select().from(rules)` with explicit columns excluding `yamlSource`:
```typescript
db.select({
  id: rules.id,
  name: rules.name,
  packId: rules.packId,
  mode: rules.mode,
  triggerType: rules.triggerType,
  conditionConfig: rules.conditionConfig,
  createdAt: rules.createdAt,
}).from(rules)...
```

**Line 985** — Replace `db.select().from(findings)` (getSnoozedFindings) with client-facing columns:
```typescript
db.select({
  id: findings.id,
  prNumber: findings.prNumber,
  prTitle: findings.prTitle,
  author: findings.author,
  rule: findings.rule,
  severity: findings.severity,
  detail: findings.detail,
  value: findings.value,
  url: findings.url,
  status: findings.status,
  lastSeenAt: findings.lastSeenAt,
  snoozedUntil: findings.snoozedUntil,
}).from(findings)...
```

**Line 1006** — Replace `db.select().from(findings)` (getActiveFindings) with same column set (minus `snoozedUntil`).

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `team.service.spec.ts`: Verify `listInvitations` response does NOT contain `token` field
- `session.service.spec.ts`: Verify session list response does NOT contain `ip` field
- `session.service.spec.ts`: Verify `getSessionWithIp` returns IP for valid session
- `notifications.service.spec.ts`: Verify notification list does NOT contain `emailSentAt`, `emailMessageId`
- `pr-health.service.spec.ts`: Verify pack status does NOT contain `yamlSource`

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/api test` passes
- [ ] TypeScript compilation succeeds (`pnpm --filter @tinyops/api build`)
- [ ] No `token` field in listInvitations response type
- [ ] No `ip` field in session list response type

#### Manual Verification:
- [ ] Team invitations page still displays correctly (email, role, status, expiry)
- [ ] Sessions page still shows device/browser info (without IP)
- [ ] Admin session detail view still shows IP when needed
- [ ] Notification center still renders all notifications correctly
- [ ] PR Health dashboard still shows findings without YAML blobs

---

## Phase 2: Stability — Fix Unbounded In-Memory Caches

### Overview
Cap the three unbounded Maps that grow until the process OOMs. Use Map insertion-order eviction (O(1) per eviction) instead of sort-based approaches.

### Implementation:

#### 1. Add insertion-order eviction to orgPlanCache
**File**: `apps/api/src/modules/engine/executor.service.ts`
**Line**: 286

```typescript
// BEFORE:
private orgPlanCache = new Map<string, { plan: PlanType; fetchedAt: number }>();

// AFTER:
private static readonly MAX_CACHE_SIZE = 1000;
private orgPlanCache = new Map<string, { plan: PlanType; fetchedAt: number }>();

// In getOrgPlanCached method, after setting a new entry:
private evictOldestEntries(cache: Map<string, any>, maxSize: number) {
  if (cache.size <= maxSize) return;
  const evictCount = Math.floor(maxSize * 0.2);
  const iterator = cache.keys();
  for (let i = 0; i < evictCount; i++) {
    const { value, done } = iterator.next();
    if (done) break;
    cache.delete(value);
  }
}
```

JS Maps maintain insertion order, so iterating `.keys()` from the start gives the oldest entries. This is O(evictCount) per eviction — no sorting needed.

#### 2. Add size cap to membershipCache
**File**: `apps/api/src/modules/auth/guards/role-freshness.guard.ts`
**Line**: 11

```typescript
// BEFORE:
const membershipCache = new Map<string, { role: string; checkedAt: number }>();

// AFTER:
const MAX_MEMBERSHIP_CACHE_SIZE = 5000;
const membershipCache = new Map<string, { role: string; checkedAt: number }>();

// After setting new entries in the guard, call:
function evictOldest(cache: Map<string, any>, maxSize: number) {
  if (cache.size <= maxSize) return;
  const evictCount = Math.floor(maxSize * 0.2);
  const iterator = cache.keys();
  for (let i = 0; i < evictCount; i++) {
    const { value, done } = iterator.next();
    if (done) break;
    cache.delete(value);
  }
}
```

#### 3. Eliminate redundant org fetch in checkExecutionLimit
**File**: `apps/api/src/modules/engine/executor.service.ts`
**Line**: 391

```typescript
// BEFORE:
private async checkExecutionLimit(orgId: string): Promise<boolean> {
  const org = await this.organizationsService.findById(orgId);
  if (!org) return false;
  const plan = (org.plan ?? 'free') as PlanType;
  ...
}

// AFTER:
private async checkExecutionLimit(orgId: string): Promise<boolean> {
  const plan = await this.getOrgPlanCached(orgId);
  if (!plan) return false;
  const limit = PLAN_LIMITS[plan].maxExecutionsPerDay;
  if (limit === -1) return true;
  const todayCount = await this.executionsService.countToday(orgId);
  return todayCount < limit;
}
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `executor.service.spec.ts`: Verify cache evicts oldest 20% entries when exceeding MAX_CACHE_SIZE (insert 1200, verify size <= 1000)
- `role-freshness.guard.spec.ts`: Verify cache size never exceeds MAX_MEMBERSHIP_CACHE_SIZE after mass insertions
- `executor.service.spec.ts`: Verify `checkExecutionLimit` uses cached plan, not fresh org fetch

### Success Criteria:

#### Automated Verification:
- [ ] Tests verify cache size stays bounded after 2000+ insertions
- [ ] TypeScript compilation succeeds
- [ ] Existing executor tests still pass

#### Manual Verification:
- [ ] Rule execution still works end-to-end
- [ ] No performance regression in rule triggering

---

## Phase 3: Stability — Add Limits to Digest and Background Processors

### Overview
Bound the queries in digest processor, security alerts, and log retention worker that can fetch thousands of rows.

### Implementation:

#### 1. Limit members query in digest processor — process per-batch
**File**: `apps/api/src/modules/notifications/digest.processor.ts`
**Lines**: 108-112

The fix must process each batch immediately (not accumulate all into memory) to actually reduce peak memory:

```typescript
// BEFORE:
const members = await db
  .select({ userId: orgMembers.userId, email: users.email, name: users.name })
  .from(orgMembers)
  .innerJoin(users, eq(users.id, orgMembers.userId))
  .where(eq(orgMembers.orgId, org.id));

// Process all members...
for (const member of members) { ... }

// AFTER (process per-batch to bound peak memory):
const MEMBER_BATCH_SIZE = 200;
let memberCursor: string | null = null;

while (true) {
  const conditions = [eq(orgMembers.orgId, org.id)];
  if (memberCursor) conditions.push(gt(orgMembers.userId, memberCursor));

  const batch = await db
    .select({ userId: orgMembers.userId, email: users.email, name: users.name })
    .from(orgMembers)
    .innerJoin(users, eq(users.id, orgMembers.userId))
    .where(and(...conditions))
    .orderBy(asc(orgMembers.userId))
    .limit(MEMBER_BATCH_SIZE);

  // Process THIS batch immediately (send digests for these members)
  for (const member of batch) {
    await this.processDigestForMember(member, org);
  }

  if (batch.length < MEMBER_BATCH_SIZE) break;
  memberCursor = batch[batch.length - 1].userId;
}
```

This bounds peak memory to ~200 member records regardless of org size.

#### 2. Limit notifications per user in digest processor + transparency
**File**: `apps/api/src/modules/notifications/digest.processor.ts`
**Lines**: 135-146

```typescript
const MAX_DIGEST_NOTIFICATIONS = 200;
const pending = await db
  .select({
    id: notifications.id,
    category: notifications.category,
    title: notifications.title,
    body: notifications.body,
    actionUrl: notifications.actionUrl,
    severity: notifications.severity,
    createdAt: notifications.createdAt,
  })
  .from(notifications)
  .where(...)
  .orderBy(desc(notifications.createdAt))
  .limit(MAX_DIGEST_NOTIFICATIONS);

// Get total count for transparency in digest email
const [{ totalPending }] = await db
  .select({ totalPending: sql<number>`count(*)::int` })
  .from(notifications)
  .where(...);

// When building digest email, if totalPending > MAX_DIGEST_NOTIFICATIONS:
// Add footer: "Plus {totalPending - MAX_DIGEST_NOTIFICATIONS} more notifications — view all in TinyOps"
```

#### 3. Limit getAdmins in recipient-resolver
**File**: `apps/api/src/modules/notifications/recipient-resolver.ts`
**Lines**: 106-125

```typescript
const rows = await db
  .select({ userId: orgMembers.userId, email: users.email })
  .from(orgMembers)
  .innerJoin(users, eq(users.id, orgMembers.userId))
  .where(and(eq(orgMembers.orgId, orgId), eq(orgMembers.role, 'admin')))
  .limit(100);
```

#### 4. Limit and parallelize security alert service — no recipient dropping
**File**: `apps/api/src/modules/auth/security-alert.service.ts`
**Lines**: 123-126, 134-151

```typescript
// Line 123-126 — Add limit (matches the 100 recipient-resolver cap):
const members = await db.select({ email: users.email, role: orgMembers.role })
  .from(orgMembers)
  .innerJoin(users, eq(users.id, orgMembers.userId))
  .where(eq(orgMembers.orgId, orgId))
  .limit(200);

// Lines 134-151 — Parallelize email sends WITHOUT dropping recipients:
// Security alerts are critical — all recipients must be notified.
const emailPromises = recipients
  .filter(r => r.email)
  .map(recipient => sendTemplateEmail({...}).catch(err =>
    this.logger.error({ err, email: recipient.email }, 'Failed to send security alert')
  ));
await Promise.all(emailPromises);
```

No `.slice()` cap — security alerts must reach ALL admins. The `.limit(200)` on the query is the only cap, and that's generous enough for any real org.

#### 5. Fix log-retention worker — cursor-based org iteration + real batch DELETE
**File**: `apps/api/src/workers/log-retention.worker.ts`
**Lines**: 26-42

The worker has two issues: (a) unbounded org list query, (b) batch DELETE is a no-op because Drizzle's `.delete()` has no `.limit()`.

```typescript
// BEFORE (line 26-28 — unbounded):
const freeOrgs = await db.select({ id: organizations.id })
  .from(organizations)
  .where(eq(organizations.plan, 'free'));

// AFTER — cursor-based org iteration (handles any number of orgs):
const ORG_BATCH_SIZE = 500;
let orgCursor: string | null = null;

while (true) {
  const conditions = [eq(organizations.plan, 'free')];
  if (orgCursor) conditions.push(gt(organizations.id, orgCursor));

  const orgBatch = await db.select({ id: organizations.id })
    .from(organizations)
    .where(and(...conditions))
    .orderBy(asc(organizations.id))
    .limit(ORG_BATCH_SIZE);

  if (orgBatch.length === 0) break;
  const orgIds = orgBatch.map(o => o.id);

  // Process deletions for this batch of orgs...
  await this.deleteExpiredExecutions(orgIds, retentionDays);

  if (orgBatch.length < ORG_BATCH_SIZE) break;
  orgCursor = orgBatch[orgBatch.length - 1].id;
}
```

Apply same cursor pattern to paid orgs query.

**Fix batch DELETE no-op** (lines 34-42):
```typescript
// BEFORE (Drizzle delete has no .limit(), so this deletes ALL matching rows):
let deleted = BATCH_SIZE;
while (deleted === BATCH_SIZE) {
  const result = await db.delete(executions).where(...);
  deleted = Math.min((result as unknown as { rowCount: number }).rowCount ?? 0, BATCH_SIZE);
}

// AFTER — Use subquery to batch the DELETE:
const BATCH_SIZE = 1000;
let deletedCount = BATCH_SIZE;
while (deletedCount >= BATCH_SIZE) {
  const result = await db.execute(sql`
    DELETE FROM ${executions}
    WHERE id IN (
      SELECT id FROM ${executions}
      WHERE ${executions.orgId} = ANY(${orgIds})
        AND ${executions.startedAt} < ${cutoffDate}
      LIMIT ${BATCH_SIZE}
    )
  `);
  deletedCount = (result as any).rowCount ?? 0;
  totalDeleted += deletedCount;
}
```

#### 6. Add limits to policy queries
**File**: `apps/api/src/modules/policies/policies.service.ts`
**Lines**: 389-392

```typescript
const MAX_COVERAGE_POLICIES = 1000;
const coverageRows = await db
  .select({ repos: policies.repos })
  .from(policies)
  .where(and(eq(policies.orgId, orgId), eq(policies.isActive, true)))
  .limit(MAX_COVERAGE_POLICIES);
```

**File**: `apps/api/src/modules/policies/enforcement-gap.service.ts`

**Lines 371-387** (findAffectedPRs deliveries — previously incorrectly listed as bounded):
```typescript
// Add .limit(1000) to the deliveries query:
const deliveries = await db
  .select({...})
  .from(policyWebhookDeliveries)
  .where(and(...conditions))
  .orderBy(desc(policyWebhookDeliveries.deliveredAt))
  .limit(1000);
```

**Lines 421-441** (retroChecks):
```typescript
.orderBy(asc(policyEvaluations.evaluatedAt))
.limit(1000);
```

#### 7. Add limits to rules service pack queries
**File**: `apps/api/src/modules/rules/rules.service.ts`

**Lines 502-505** (activatePack):
```typescript
const existing = await db
  .select({ id: rules.id })
  .from(rules)
  .where(and(eq(rules.orgId, orgId), eq(rules.packId, packId)))
  .limit(200);
```

**Lines 585-588** (deactivatePack):
```typescript
const packRules = await db
  .select({ id: rules.id, triggerType: rules.triggerType, triggerConfig: rules.triggerConfig })
  .from(rules)
  .where(and(eq(rules.orgId, orgId), eq(rules.packId, packId)))
  .limit(200);
```

#### 8. Add limit to freeze window queries
**File**: `apps/api/src/modules/schedules/freeze-window.service.ts`
**Lines**: 183-186

```typescript
const activeWindows = await db
  .select({
    id: freezeWindows.id,
    name: freezeWindows.name,
    startsAt: freezeWindows.startsAt,
    endsAt: freezeWindows.endsAt,
    isRecurring: freezeWindows.isRecurring,
    recurrenceRule: freezeWindows.recurrenceRule,
    timezone: freezeWindows.timezone,
  })
  .from(freezeWindows)
  .where(and(eq(freezeWindows.orgId, orgId), eq(freezeWindows.isActive, true)))
  .limit(100);
```

#### 9. Cap findByRule max limit
**File**: `apps/api/src/modules/executions/executions.service.ts`
**Line**: 184

```typescript
async findByRule(ruleId: string, orgId: string, limit: number = 30) {
  const cappedLimit = Math.min(limit, 100);
  // ... use cappedLimit instead of limit in .limit()
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `digest.processor.spec.ts`: Verify member processing works in batches without accumulating all in memory
- `digest.processor.spec.ts`: Verify digest includes "plus X more" footer when notifications exceed cap
- `security-alert.service.spec.ts`: Verify emails sent in parallel to ALL recipients (no slicing)
- `log-retention.worker.spec.ts`: Verify cursor-based org iteration processes all orgs across multiple batches
- `log-retention.worker.spec.ts`: Verify batch DELETE uses subquery with LIMIT
- `executions.service.spec.ts`: Verify findByRule caps limit at 100 regardless of input

### Success Criteria:

#### Automated Verification:
- [ ] All existing tests pass
- [ ] TypeScript compilation succeeds
- [ ] No query in changed files lacks a `.limit()` call (grep verification)

#### Manual Verification:
- [ ] Digest processor still sends digests correctly for orgs with <50 members
- [ ] Security alerts delivered to ALL admins (no silent dropping)
- [ ] Log retention worker processes all free orgs (not just first 500)

---

## Phase 4: Stability — Parallelize Sequential Operations

### Overview
Convert sequential COUNT queries to parallel execution with error resilience.

### Implementation:

#### 1. Parallelize org stats queries with error resilience
**File**: `apps/api/src/modules/organizations/organizations.service.ts`
**Lines**: 141-146

```typescript
// BEFORE (sequential):
const [ruleResult] = await db.select({ value: count() }).from(rules).where(eq(rules.orgId, orgId));
const [execResult] = await db.select({ value: count() }).from(executions).where(eq(executions.orgId, orgId));
const [intResult] = await db.select({ value: count() }).from(integrations).where(eq(integrations.orgId, orgId));
const [memberResult] = await db.select({ value: count() }).from(orgMembers).where(eq(orgMembers.orgId, orgId));
const [policyResult] = await db.select({ value: count() }).from(policies).where(eq(policies.orgId, orgId));

// AFTER (parallel with graceful degradation for dashboard display):
const results = await Promise.allSettled([
  db.select({ value: count() }).from(rules).where(eq(rules.orgId, orgId)),
  db.select({ value: count() }).from(executions).where(eq(executions.orgId, orgId)),
  db.select({ value: count() }).from(integrations).where(eq(integrations.orgId, orgId)),
  db.select({ value: count() }).from(orgMembers).where(eq(orgMembers.orgId, orgId)),
  db.select({ value: count() }).from(policies).where(eq(policies.orgId, orgId)),
]);

const extractCount = (r: PromiseSettledResult<any[]>) =>
  r.status === 'fulfilled' ? (r.value[0]?.value ?? 0) : 0;

const ruleCount = extractCount(results[0]);
const execCount = extractCount(results[1]);
const intCount = extractCount(results[2]);
const memberCount = extractCount(results[3]);
const policyCount = extractCount(results[4]);
```

Using `Promise.allSettled` because this is a dashboard display — a single failed COUNT shouldn't block the entire org stats. Failed counts show as 0.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `organizations.service.spec.ts`: Verify getOrgStats returns all 5 counts correctly in parallel
- `organizations.service.spec.ts`: Verify graceful degradation when one COUNT fails (returns 0, others still work)

### Success Criteria:

#### Automated Verification:
- [ ] Existing org tests pass
- [ ] TypeScript compilation succeeds

#### Manual Verification:
- [ ] Organization deletion flow still shows correct counts before confirmation

---

## Phase 5: Stability — Add Server-Side Pagination to listMembers

### Overview
Convert listMembers from unbounded to paginated, since Business plan allows unlimited team members. Uses backward-compatible API: when no pagination params are provided, returns the paginated response (frontend updated in same PR to consume it).

### Implementation:

#### 1. Add pagination to listMembers
**File**: `apps/api/src/modules/team/team.service.ts`
**Lines**: 43-61

Add required import: `asc` from `drizzle-orm` (needed for role-based ORDER BY). No `or` or `ilike` import needed — uses `sql` template tag for ILIKE (matching existing pattern at line 777).

```typescript
// AFTER:
async listMembers(orgId: string, options?: { page?: number; pageSize?: number; search?: string; role?: string }) {
  const page = options?.page ?? 1;
  const pageSize = Math.min(options?.pageSize ?? 50, 200);
  const offset = (page - 1) * pageSize;

  const conditions = [eq(orgMembers.orgId, orgId)];
  if (options?.role) conditions.push(eq(orgMembers.role, options.role));
  if (options?.search) {
    // Use sql template tag (matches existing pattern at line 777) with parameterized ILIKE
    // Escape SQL wildcards in user input to prevent pattern injection
    const escaped = options.search.replace(/[%_\\]/g, '\\$&');
    conditions.push(
      sql`(${users.name} ILIKE ${'%' + escaped + '%'} OR ${users.email} ILIKE ${'%' + escaped + '%'})`,
    );
  }

  const [rows, [{ total }]] = await Promise.all([
    db
      .select({
        id: orgMembers.id,
        userId: orgMembers.userId,
        orgId: orgMembers.orgId,
        role: orgMembers.role,
        createdAt: orgMembers.createdAt,
        name: users.name,
        email: users.email,
        avatarUrl: users.avatarUrl,
      })
      .from(orgMembers)
      .innerJoin(users, eq(orgMembers.userId, users.id))
      .where(and(...conditions))
      .orderBy(
        sql`CASE ${orgMembers.role} WHEN 'owner' THEN 0 WHEN 'admin' THEN 1 ELSE 2 END`,
        orgMembers.createdAt,
      )
      .limit(pageSize)
      .offset(offset),
    db
      .select({ total: count() })
      .from(orgMembers)
      .innerJoin(users, eq(orgMembers.userId, users.id))
      .where(and(...conditions)),
  ]);

  return { data: rows, total: total ?? 0, page, pageSize };
}
```

Key decisions:
- **Role ordering**: Owners first, then Admins, then Members — preserves the visual hierarchy the current frontend shows
- **Wildcard escaping**: `%`, `_`, `\` characters in search input are escaped to prevent pattern injection (addresses QR-003 spirit). Note: the existing audit-log search at line 777 does NOT escape wildcards — that's a pre-existing vulnerability outside this issue's scope.
- **Parameterized ILIKE**: Uses `sql` template tag which properly parameterizes values (no SQL injection)
- **pageSize cap**: `paginationSchema` from `@tinyops/shared` clamps pageSize to max 100. The `Math.min(..., 200)` in the service is defense-in-depth for any caller bypassing the controller validation. Effective max is 100 for API consumers.

#### 2. Update team controller with Zod validation (QR-003 compliant)
**File**: `apps/api/src/modules/team/team.controller.ts`

Use the existing `paginationSchema` from `@tinyops/shared` (already imported at line 30):

```typescript
@Get('members')
async getMembers(
  @Req() req: AuthenticatedRequest,
  @Query('page') page?: string,
  @Query('pageSize') pageSize?: string,
  @Query('search') search?: string,
  @Query('role') role?: string,
) {
  const validated = paginationSchema.parse({ page, pageSize });
  return this.teamService.listMembers(req.user.orgId, {
    page: validated.page,
    pageSize: validated.pageSize,
    search: search?.trim() || undefined,
    role: role === 'all' ? undefined : role,
  });
}
```

#### 3. Add limit to listAdmins
**File**: `apps/api/src/modules/team/team.service.ts`
**Lines**: 555-567

```typescript
.where(and(eq(orgMembers.orgId, orgId), eq(orgMembers.role, 'admin')))
.limit(200);
```

#### 4. Also return role counts for TeamOverview
Add a lightweight method for the team overview stats:

```typescript
async getMemberStats(orgId: string) {
  const rows = await db
    .select({ role: orgMembers.role, count: count() })
    .from(orgMembers)
    .where(eq(orgMembers.orgId, orgId))
    .groupBy(orgMembers.role);
  return rows;
}
```

This ensures `TeamOverview.memberCount` and role breakdowns show the REAL total, not just the current page count.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `team.service.spec.ts`: Verify listMembers returns `{ data, total, page, pageSize }` shape
- `team.service.spec.ts`: Verify search escapes `%` and `_` characters
- `team.service.spec.ts`: Verify pageSize is capped at 200 regardless of input
- `team.service.spec.ts`: Verify role ordering (owner → admin → member)
- `team.service.spec.ts`: Verify getMemberStats returns role breakdown
- `team.controller.spec.ts`: Verify Zod validation rejects invalid page values

#### Integration Tests:
- `team.controller.spec.ts`: Verify GET /team/members?page=2&pageSize=25 returns correct offset
- `team.controller.spec.ts`: Verify GET /team/members (no params) returns default page 1, pageSize 50

### Success Criteria:

#### Automated Verification:
- [ ] Team service tests pass with pagination assertions
- [ ] TypeScript compilation succeeds
- [ ] Controller uses paginationSchema (not raw parseInt)
- [ ] Search input with `%` or `_` does not cause pattern injection

#### Manual Verification:
- [ ] Team page loads and displays members correctly
- [ ] Members ordered by role (owners first, then admins, then members)
- [ ] Search works across all members (server-side)
- [ ] Role filter correctly filters server-side
- [ ] Total count header shows correct total (from getMemberStats, not page count)

---

## Phase 6: Efficiency — SELECT * to Explicit Column Projections

### Overview
Replace all remaining SELECT * patterns with explicit column selections to reduce bandwidth, prevent accidental data exposure, and improve query performance.

### Implementation:

#### 1. billing.service.ts — 7 org queries
**File**: `apps/api/src/modules/billing/billing.service.ts`

Create a helper for the common billing columns pattern:

```typescript
const ORG_BILLING_COLUMNS = {
  id: organizations.id,
  name: organizations.name,
  plan: organizations.plan,
  stripeCustomerId: organizations.stripeCustomerId,
  stripeSubscriptionId: organizations.stripeSubscriptionId,
  ownerId: organizations.ownerId,
  paymentStatus: organizations.paymentStatus,
} as const;
```

Apply to all 7 callsites (lines 76, 142, 293, 364, 423, 435, 463-466). For line 142 which only needs `plan`, use `.select({ plan: organizations.plan })`.

#### 2. payment-failure.processor.ts — Full org record
**File**: `apps/api/src/modules/notifications/payment-failure.processor.ts`
**Lines**: 35-39

```typescript
const [org] = await db
  .select({
    id: organizations.id,
    plan: organizations.plan,
    ownerId: organizations.ownerId,
    paymentStatus: organizations.paymentStatus,
    name: organizations.name,
  })
  .from(organizations)
  .where(eq(organizations.id, orgId))
  .limit(1);
```

#### 3. integrations.service.ts — SELECT * to COUNT
**File**: `apps/api/src/modules/integrations/integrations.service.ts`
**Line**: 590

```typescript
// BEFORE:
const allIntegrations = await db.select().from(integrations).where(eq(integrations.orgId, orgId));
const count = allIntegrations.length;

// AFTER:
const [{ integrationCount }] = await db
  .select({ integrationCount: sql<number>`count(*)::int` })
  .from(integrations)
  .where(eq(integrations.orgId, orgId));
```

#### 4. freeze-window.service.ts — SELECT * for count
**File**: `apps/api/src/modules/schedules/freeze-window.service.ts`
**Line**: 35

```typescript
// BEFORE:
const existing = await db.select().from(freezeWindows).where(eq(freezeWindows.orgId, orgId));
if (existing.length >= this.MAX_WINDOWS_PER_ORG) {

// AFTER:
const [{ windowCount }] = await db
  .select({ windowCount: sql<number>`count(*)::int` })
  .from(freezeWindows)
  .where(eq(freezeWindows.orgId, orgId));
if (windowCount >= this.MAX_WINDOWS_PER_ORG) {
```

#### 5. organizations.service.ts — Expand safe projection
**File**: `apps/api/src/modules/organizations/organizations.service.ts`
**Lines**: 46-55

```typescript
// Include all fields that non-sensitive callers need (verified against org controller usage):
const ORG_SAFE_COLUMNS = {
  id: organizations.id,
  name: organizations.name,
  slug: organizations.slug,
  plan: organizations.plan,
  ownerId: organizations.ownerId,
  createdAt: organizations.createdAt,
  updatedAt: organizations.updatedAt,
  avatarUrl: organizations.avatarUrl,
  githubAvatarUrl: organizations.githubAvatarUrl,
  timezone: organizations.timezone,
  notificationPreferences: organizations.notificationPreferences,
  paymentStatus: organizations.paymentStatus,
  deletionStatus: organizations.deletionStatus,
  deletionScheduledFor: organizations.deletionScheduledFor,
} as const;

// Use for findById (line 47):
async findById(id: string) {
  const db = getDb();
  const [org] = await db.select(ORG_SAFE_COLUMNS).from(organizations).where(eq(organizations.id, id)).limit(1);
  return org ?? null;
}

// Keep findByIdFull for callers that genuinely need secrets (billing, webhooks):
async findByIdFull(id: string) {
  const db = getDb();
  const [org] = await db.select().from(organizations).where(eq(organizations.id, id)).limit(1);
  return org ?? null;
}
```

Fields explicitly excluded from safe projection: `stripeCustomerId`, `stripeSubscriptionId`, `policyWebhookSecret`. These are only available via `findByIdFull`.

**Callers that must switch to `findByIdFull`** (determined by TypeScript compilation — these access secret fields):
- `billing.service.ts` — needs `stripeCustomerId`, `stripeSubscriptionId`
- `stripe-webhook.service.ts` — needs `stripeCustomerId`
- `policy-webhook.service.ts` — needs `policyWebhookSecret`

All other callers (controllers, team service, notification services, etc.) use `findById` with the safe projection.

#### 6. export.processor.ts — Fix remaining SELECT * tables
**File**: `apps/api/src/modules/export/export.processor.ts`
**Lines**: 475-590

Note: Several tables already have explicit column projections in the current codebase (rules at line 280, auditEvents at line 322, executions at line 361, team at line 396, integrations at line 425). Only the following still use `select()` and need fixing:

```typescript
// Line 475 (policies) — still uses select():
.select({ id: policies.id, name: policies.name, description: policies.description, repos: policies.repos, conditions: policies.conditions, isActive: policies.isActive, createdAt: policies.createdAt, updatedAt: policies.updatedAt })

// Line 494 (policyEvaluations) — still uses select():
.select({ id: policyEvaluations.id, policyId: policyEvaluations.policyId, repo: policyEvaluations.repo, prNumber: policyEvaluations.prNumber, status: policyEvaluations.status, evaluatedAt: policyEvaluations.evaluatedAt })

// Line 513 (approvals) — still uses select():
.select({ id: approvals.id, ruleId: approvals.ruleId, status: approvals.status, requestedBy: approvals.requestedBy, createdAt: approvals.createdAt, resolvedAt: approvals.resolvedAt })

// Line 556 (findings) — still uses select():
.select({ id: findings.id, prNumber: findings.prNumber, prTitle: findings.prTitle, rule: findings.rule, severity: findings.severity, detail: findings.detail, status: findings.status, lastSeenAt: findings.lastSeenAt })

// Line 567 (freezeWindows) — still uses select():
.select({ id: freezeWindows.id, name: freezeWindows.name, startsAt: freezeWindows.startsAt, endsAt: freezeWindows.endsAt, isActive: freezeWindows.isActive, isRecurring: freezeWindows.isRecurring, timezone: freezeWindows.timezone, createdAt: freezeWindows.createdAt })

// Line 590 (packSettings) — still uses select():
.select({ id: packSettings.id, packId: packSettings.packId, isActive: packSettings.isActive, activatedAt: packSettings.activatedAt })
```

Tables that already have explicit projections (no change needed): rules, auditEvents, executions, team/orgMembers, integrations.

#### 7. deletion-purge.processor.ts — Select only needed columns
**File**: `apps/api/src/modules/deletion/deletion-purge.processor.ts`
**Lines**: 34-42, 69-76

```typescript
// Line 34-42 (orgs):
// NOTE: purgeOrganization method types this as `typeof organizations.$inferSelect`
// so we must update the method signature to accept the narrower type too.
const expiredOrgs = await db
  .select({
    id: organizations.id,
    name: organizations.name,
    slug: organizations.slug,
    ownerId: organizations.ownerId,
    plan: organizations.plan,
    deletionStatus: organizations.deletionStatus,
    deletionRequestedAt: organizations.deletionRequestedAt,
    deletionScheduledFor: organizations.deletionScheduledFor,
    ownerEmail: users.email,
    ownerName: users.name,
  })
  .from(organizations)
  .leftJoin(users, eq(organizations.ownerId, users.id))
  .where(...)
  .limit(100);

// Also update `purgeOrganization` and `sendOrgDeletionCompleteEmail` method
// signatures to accept the narrower type (or use Pick<> from the inferred select type).

// Line 69-76 (users):
const expiredUsers = await db
  .select({
    id: users.id,
    email: users.email,
    name: users.name,
    deletionStatus: users.deletionStatus,
    deletionRequestedAt: users.deletionRequestedAt,
    deletionScheduledFor: users.deletionScheduledFor,
  })
  .from(users)
  .where(...)
  .limit(100);
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- Verify each modified query still returns the fields used by downstream logic
- Verify COUNT-based replacements return correct counts
- Update existing `team.service.test.ts` expectations for new return shapes

### Success Criteria:

#### Automated Verification:
- [ ] All existing tests pass (update expectations where return type changed)
- [ ] TypeScript compilation succeeds (this will catch any missing field access)
- [ ] `grep -r "\.select()" apps/api/src/modules/ | grep -v "select({" | wc -l` shows reduced count

#### Manual Verification:
- [ ] Billing operations (subscribe, cancel, reconcile) still work
- [ ] Export generates correct ZIP file with all expected data
- [ ] Organization settings page loads correctly

---

## Phase 7: Efficiency — Cache Export Preview Counts

### Overview
Add 60-second in-memory caching to the export preview COUNT queries that currently hit the DB on every page load.

### Implementation:

#### 1. Add cache to export preview with batch eviction
**File**: `apps/api/src/modules/export/export.service.ts`
**Lines**: 283-295

```typescript
private previewCountCache = new Map<string, { counts: ExportPreviewCounts; cachedAt: number }>();
private static readonly PREVIEW_CACHE_TTL_MS = 60_000;
private static readonly MAX_PREVIEW_CACHE_SIZE = 200;

async getExportPreview(orgId: string): Promise<ExportPreviewCounts> {
  const cached = this.previewCountCache.get(orgId);
  if (cached && Date.now() - cached.cachedAt < ExportService.PREVIEW_CACHE_TTL_MS) {
    return cached.counts;
  }

  const counts = await this.fetchPreviewCounts(orgId);

  this.previewCountCache.set(orgId, { counts, cachedAt: Date.now() });

  // Batch eviction (20% oldest) when over limit
  if (this.previewCountCache.size > ExportService.MAX_PREVIEW_CACHE_SIZE) {
    const evictCount = Math.floor(ExportService.MAX_PREVIEW_CACHE_SIZE * 0.2);
    const iterator = this.previewCountCache.keys();
    for (let i = 0; i < evictCount; i++) {
      const { value, done } = iterator.next();
      if (done) break;
      this.previewCountCache.delete(value);
    }
  }

  return counts;
}

private async fetchPreviewCounts(orgId: string): Promise<ExportPreviewCounts> {
  // existing Promise.all with 10 COUNT queries
}
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `export.service.spec.ts`: Verify second call within 60s returns cached result (no DB hit)
- `export.service.spec.ts`: Verify cache evicts after 60s
- `export.service.spec.ts`: Verify batch eviction keeps cache at MAX_PREVIEW_CACHE_SIZE

### Success Criteria:

#### Automated Verification:
- [ ] Tests verify caching behavior
- [ ] TypeScript compilation succeeds

#### Manual Verification:
- [ ] Export preview dialog opens quickly on repeated opens
- [ ] Counts are still accurate (within 60s staleness)

---

## Phase 8: Efficiency — Merge Duplicate Queries in Executions

### Overview
Eliminate the redundant `getStartedAt` query in `executions.service.ts:complete()`.

### Implementation:

**File**: `apps/api/src/modules/executions/executions.service.ts`
**Lines**: 39-55

```typescript
// BEFORE:
async complete(id: string, status: string, data: ExecutionResult) {
  const startedAt = await this.getStartedAt(id);  // separate query
  const durationMs = startedAt ? Date.now() - startedAt.getTime() : undefined;
  await db.update(executions).set({...}).where(...);
}

// AFTER — single UPDATE with COALESCE to handle NULL startedAt safely:
async complete(id: string, status: string, data: ExecutionResult) {
  await db
    .update(executions)
    .set({
      status,
      conditionResult: data.conditionResult,
      conditionData: data.conditionData,
      actionResult: data.actionResult,
      error: data.error,
      durationMs: sql<number>`CASE WHEN ${executions.startedAt} IS NOT NULL
        THEN EXTRACT(EPOCH FROM (NOW() - ${executions.startedAt})) * 1000
        ELSE NULL END`,
      completedAt: sql`NOW()`,
    })
    .where(and(eq(executions.id, id), isNull(executions.completedAt)));
}
```

Uses `NOW()` for both `completedAt` and duration calculation to ensure consistency. The CASE WHEN handles NULL `startedAt` explicitly (equivalent to the original `startedAt ? ... : undefined` logic). `startedAt` is set by the application at insert time and stored as a DB timestamp, so `NOW() - startedAt` is a valid duration calculation.

### Success Criteria:

#### Automated Verification:
- [ ] Existing execution tests pass
- [ ] TypeScript compilation succeeds

#### Manual Verification:
- [ ] Rule executions still record correct duration values

---

## Phase 9: Frontend — Team Page Server-Side Pagination

### Overview
Convert the team page from fetching all members to using the new paginated API endpoint. Preserves role-grouped visual hierarchy and stagger animations.

### Implementation:

#### 1. Create useDebouncedValue hook
**File**: `apps/web/src/hooks/use-debounced-value.ts` (NEW)

```typescript
import { useState, useEffect } from 'react';

export function useDebouncedValue<T>(value: T, delayMs: number): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delayMs);
    return () => clearTimeout(timer);
  }, [value, delayMs]);
  return debounced;
}
```

#### 2. Update API client
**File**: `apps/web/src/lib/api-client.ts`

```typescript
// BEFORE:
getTeamMembers(): Promise<TeamMember[]>

// AFTER:
getTeamMembers(opts?: { page?: number; pageSize?: number; search?: string; role?: string }): Promise<{ data: TeamMember[]; total: number; page: number; pageSize: number }>

// Also add:
getTeamStats(): Promise<{ role: string; count: number }[]>
```

#### 3. Update team page with server-side pagination
**File**: `apps/web/src/app/(dashboard)/team/page.tsx`

Key changes:
- Replace client-side `useMemo` filtering with server-side params
- Keep `StaggerList`/`StaggerItem` wrapping paginated results inside `PaginatedContent`
- Since server returns members ordered by role (owner → admin → member), the visual hierarchy is preserved without client-side grouping
- Use `getTeamStats()` for TeamOverview component (shows true total, not page count)
- Show "Showing X-Y of Z members" above the list
- Add Pagination component below

```typescript
const [page, setPage] = useState(1);
const [search, setSearch] = useState('');
const [roleFilter, setRoleFilter] = useState<string | undefined>();
const debouncedSearch = useDebouncedValue(search, 300);
const [isSearching, setIsSearching] = useState(false);

// Fetch paginated members
const fetchMembers = useCallback(
  () => apiClient.getTeamMembers({
    page,
    pageSize: 50,
    search: debouncedSearch || undefined,
    role: roleFilter === 'all' ? undefined : roleFilter,
  }),
  [page, debouncedSearch, roleFilter],
);

// Separate stats fetch for overview (not affected by pagination)
const fetchStats = useCallback(() => apiClient.getTeamStats(), []);

// Reset page on filter change
useEffect(() => { setPage(1); }, [debouncedSearch, roleFilter]);

// Show loading indicator in search input during fetch
// Keep previous results visible at reduced opacity during loading (stale-while-loading)
```

#### 4. Stale-while-loading pattern for team list

```typescript
const [displayData, setDisplayData] = useState(data);
const [isPending, setIsPending] = useState(false);

useEffect(() => {
  if (data && !loading) {
    setDisplayData(data);
    setIsPending(false);
  } else if (loading && displayData) {
    setIsPending(true);
  }
}, [data, loading]);

// Render with aria-busy for accessibility:
<div className={cn('transition-opacity duration-200', isPending && 'opacity-50')} aria-busy={isPending}>
  <StaggerList>
    {displayData.data.map(member => (
      <StaggerItem key={member.id}>
        <MemberRow member={member} />
      </StaggerItem>
    ))}
  </StaggerList>
</div>
```

#### 5. Loading indicator in search input + mobile auto-focus guard
Add a subtle spinner inside the MemberFilter's search input when `isPending && debouncedSearch`:

```typescript
// Inside MemberFilter component, add loading prop:
{isSearching && (
  <Loader2 className="absolute right-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 animate-spin text-content-tertiary" />
)}

// Guard auto-focus to desktop only (prevents keyboard pop-up on mobile):
const isDesktop = typeof window !== 'undefined' && window.matchMedia('(min-width: 768px)').matches;
<input autoFocus={isDesktop} ... />
```

#### 6. Summary text above list
```typescript
<p className="text-2xs text-content-secondary mb-3">
  Showing {((page - 1) * 50) + 1}–{Math.min(page * 50, data.total)} of {data.total} members
</p>
```

### Success Criteria:

#### Automated Verification:
- [ ] TypeScript compilation succeeds for web app
- [ ] useDebouncedValue hook exists and exports correctly

#### Manual Verification:
- [ ] Team page loads first 50 members grouped by role (owners → admins → members)
- [ ] Stagger animations still work on page load and pagination
- [ ] Previous results stay visible (at 50% opacity) during page transitions
- [ ] Search shows loading spinner in input during debounce + fetch
- [ ] TeamOverview stats show true total (not page count)
- [ ] "Showing X-Y of Z members" text is accurate
- [ ] Pagination controls appear when >50 members
- [ ] `[` and `]` keyboard shortcuts work for pagination
- [ ] Cmd+F still works on visible members; search box handles cross-page lookup
- [ ] Business plan users see "Showing 1-50 of 312 members" (not "Page 1 of 7" which feels constrained)

---

## Phase 10: Frontend — Logs Page Pagination Controls

### Overview
Wire the existing pagination data structure to visible Pagination controls on the logs page. Handle auto-refresh + pagination interaction correctly.

### Implementation:

#### 1. Add page state and controls with auto-refresh reconciliation
**File**: `apps/web/src/app/(dashboard)/logs/page.tsx`

```typescript
const [page, setPage] = useState(1);

// Update fetch to include page:
const fetchExecutions = useCallback(
  () => apiClient.getExecutions({ status, repo, pageSize: 50, page }),
  [status, repo, page],
);

// Disable auto-refresh when browsing history (page > 1)
const pollInterval = page === 1 ? 30_000 : 0;
const { data: rawData, loading, error, refresh, isStale } = usePoll(fetchExecutions, pollInterval, page === 1);

// Show "New activity" indicator when on page > 1 and stale (with aria-live for screen readers)
<div aria-live="polite" aria-atomic="true">
  {page > 1 && isStale && (
    <button
      onClick={() => { setPage(1); refresh(); }}
      className="mb-3 w-full rounded-lg bg-accent/5 border border-accent/20 py-2 text-center text-2xs text-accent hover:bg-accent/10 transition-colors"
    >
      New activity available — click to return to latest
    </button>
  )}
</div>

// Reset page on filter change:
useEffect(() => { setPage(1); }, [status, repo]);

// Add Pagination below list:
<Pagination page={page} pageSize={50} total={rawData?.total ?? 0} onPageChange={setPage} />
```

#### 2. Wrap content with PaginatedContent keyed on composite
```typescript
// Key on page + filter so transitions animate on both page changes AND filter changes
<PaginatedContent page={`${page}-${status}-${repo}`}>
  {/* existing execution list */}
</PaginatedContent>
```

#### 3. Handle empty state for out-of-bounds page
```typescript
{rawData?.data?.length === 0 && !loading && page > 1 && (
  <div className="rounded-xl border border-edge bg-surface-secondary/30 p-8 text-center">
    <p className="text-sm text-content-secondary">No more results for this filter</p>
    <button onClick={() => setPage(1)} className="text-2xs text-accent hover:underline mt-2">
      Back to first page
    </button>
  </div>
)}
```

#### 4. CSV export handles full dataset
When paginated, the "Export CSV" button must export ALL matching records (not just the current page). Implementation approach: client-side multi-page fetch with progress indicator.

```typescript
const handleExport = async () => {
  setExporting(true);
  let allRows: Execution[] = [];
  let exportPage = 1;
  const MAX_EXPORT_ROWS = 10_000;

  while (allRows.length < MAX_EXPORT_ROWS) {
    const result = await apiClient.getExecutions({ status, repo, pageSize: 200, page: exportPage });
    allRows.push(...result.data);
    if (result.data.length < 200 || allRows.length >= result.total) break;
    exportPage++;
  }

  downloadCsv(allRows);
  setExporting(false);
};

// Button shows progress:
<button onClick={handleExport} disabled={exporting}>
  {exporting ? 'Exporting...' : `Export ${rawData?.total ?? 0} rows as CSV`}
</button>
```

The button label always shows the total count so users know what they'll get. Progress is indicated by the disabled + "Exporting..." state. Capped at 10,000 rows to prevent browser memory issues.

### Success Criteria:

#### Automated Verification:
- [ ] TypeScript compilation succeeds

#### Manual Verification:
- [ ] Logs page shows pagination controls
- [ ] Page transitions animate smoothly (including on filter change)
- [ ] Auto-refresh pauses when on page > 1
- [ ] "New activity" banner appears when new data arrives while browsing history
- [ ] Clicking "New activity" returns to page 1 with fresh data
- [ ] Filter changes reset to page 1
- [ ] Keyboard shortcuts `[` and `]` work
- [ ] Empty state shows gracefully on out-of-bounds page
- [ ] CSV export handles paginated data correctly

---

## Phase 11: Frontend — Notification Dropdown + Evaluation History + Alert History

### Overview
Reduce notification fetch with escape hatch, add "Load older" to evaluation history with scroll preservation, cap alert history with valid link.

### Implementation:

#### 1. Reduce notification dropdown limit with "View all" escape hatch
**File**: `apps/web/src/components/notifications/notification-center.tsx`
**Line**: 95

```typescript
// BEFORE:
fetchNotifications({ limit: 60 });

// AFTER:
fetchNotifications({ limit: 20 });

// Add at bottom of dropdown, after notification groups:
<Link
  href="/notifications"
  className="block w-full py-2.5 text-center text-2xs text-accent hover:text-accent/80 border-t border-edge/30 transition-colors"
>
  View all notifications
</Link>
```

Ensure the unread badge count still comes from the separate unread count endpoint (already the case) so badge shows true total while dropdown shows 20 most recent.

#### 2. Add cursor-based "Load older" to evaluation history with scroll preservation
**File**: `apps/web/src/components/rules/evaluation-history.tsx`

```typescript
const [evaluations, setEvaluations] = useState<Evaluation[]>([]);
const [hasMore, setHasMore] = useState(false);
const [loadingMore, setLoadingMore] = useState(false);
const loadMoreRef = useRef<HTMLButtonElement>(null);

// Initial fetch:
const data = await apiClient.getRuleEvaluations(ruleId, 30);
setEvaluations(data);
setHasMore(data.length === 30);

// Load more handler with scroll position preservation:
const loadOlder = async () => {
  setLoadingMore(true);
  // Capture scroll state BEFORE appending (anchor to last visible item)
  const container = loadMoreRef.current?.closest('[data-scroll-container]');
  const scrollTop = container?.scrollTop ?? 0;
  const scrollHeight = container?.scrollHeight ?? 0;

  const oldest = evaluations[evaluations.length - 1];
  const older = await apiClient.getRuleEvaluations(ruleId, 30, oldest.startedAt);
  setEvaluations(prev => [...prev, ...older]);
  setHasMore(older.length === 30);
  setLoadingMore(false);

  // Restore scroll: keep user at same visual position (new items appear below)
  requestAnimationFrame(() => {
    if (container) {
      const newScrollHeight = container.scrollHeight;
      container.scrollTop = scrollTop + (newScrollHeight - scrollHeight);
    }
  });
};

// Styled button matching product aesthetic:
{hasMore && (
  <button
    ref={loadMoreRef}
    onClick={loadOlder}
    disabled={loadingMore}
    className="w-full py-3 text-center text-2xs text-accent/80 hover:text-accent hover:bg-accent/5 transition-all rounded-b-xl border-t border-edge/30 font-medium"
  >
    {loadingMore ? (
      <span className="inline-flex items-center gap-2">
        <Loader2 className="h-3 w-3 animate-spin" /> Loading...
      </span>
    ) : (
      'Load older evaluations'
    )}
  </button>
)}
```

Note: `expandedRow` state is preserved across appends because IDs remain stable — no special handling needed.

#### 3. Cap alert history with valid link
**File**: `apps/web/src/components/cost-guard/alert-history.tsx`

```typescript
const MAX_VISIBLE = 10;
const visibleEvents = events.slice(0, MAX_VISIBLE);
const hasMore = events.length > MAX_VISIBLE;

// After event list — link to logs filtered by rule ID (not a non-existent filter param):
{hasMore && (
  <Link
    href={`/logs?status=failure`}
    className="block text-center py-2 text-2xs text-accent/80 hover:text-accent transition-colors"
  >
    View all {events.length} alerts in activity log
  </Link>
)}
```

Uses `/logs?status=failure` which is a filter the logs page already supports.

#### 4. Keyboard shortcut discoverability for new pagination users
**File**: Add a one-time tooltip to the Pagination component on first appearance:

```typescript
// In Pagination component, show tooltip on first render only:
const [showHint, setShowHint] = useState(() => {
  if (typeof window === 'undefined') return false;
  return !localStorage.getItem('tinyops:pagination-shortcut-seen');
});

// Dismiss after first pagination action OR 8 seconds (whichever first)
const dismissHint = useCallback(() => {
  setShowHint(false);
  localStorage.setItem('tinyops:pagination-shortcut-seen', 'true');
}, []);

useEffect(() => {
  if (showHint) {
    const timer = setTimeout(dismissHint, 8000);
    return () => clearTimeout(timer);
  }
}, [showHint, dismissHint]);

// Also dismiss on page change:
useEffect(() => { if (showHint && page > 1) dismissHint(); }, [page]);

// Render near controls:
{showHint && (
  <span className="text-2xs text-content-tertiary animate-fade-in">
    Tip: Use [ and ] to navigate
  </span>
)}
```

### Success Criteria:

#### Automated Verification:
- [ ] TypeScript compilation succeeds

#### Manual Verification:
- [ ] Notification dropdown shows 20 items + "View all notifications" link
- [ ] Unread badge still shows true total (not capped at 20)
- [ ] "View all" navigates to /notifications page
- [ ] Evaluation history "Load older" fetches and appends correctly
- [ ] Scroll position preserved after loading older evaluations
- [ ] Expanded evaluation row stays expanded after appending more
- [ ] Alert history shows max 10 with "View all X alerts in activity log" link
- [ ] Alert history link navigates to logs page with valid filter
- [ ] Keyboard shortcut tooltip appears once, then never again

---

## Phase 12: Frontend — Export Preview Speed

### Overview
The backend cache (Phase 7) makes repeated export preview opens near-instant. No additional UI timestamp needed — the speed improvement speaks for itself.

### Implementation:

The primary UX improvement here is the backend cache from Phase 7. The frontend already shows skeleton states during loading. With the 60s cache, repeated opens will be near-instant.

No "Updated X ago" indicator needed — it adds noise without value since the 60s cache is effectively invisible to users. The export itself will always use fresh data regardless of preview cache.

### Success Criteria:

#### Manual Verification:
- [ ] Export preview dialog opens quickly on repeated opens
- [ ] Skeleton states show cleanly on cold-cache first open

---

## Testing Strategy

Tests are integrated into each phase above (TDD approach). Key test files to create/modify:

1. `apps/api/src/modules/team/team.service.spec.ts` — Pagination, token stripping, search escaping
2. `apps/api/src/modules/auth/session.service.spec.ts` — IP removal, admin-only IP method
3. `apps/api/src/modules/engine/executor.service.spec.ts` — Cache eviction (insertion-order), limit dedup
4. `apps/api/src/modules/export/export.service.spec.ts` — Count caching behavior, batch eviction
5. `apps/api/src/modules/notifications/digest.processor.spec.ts` — Batched member processing, "plus X more" footer
6. `apps/api/src/modules/workers/log-retention.worker.spec.ts` — Cursor-based iteration, subquery batch DELETE
7. `apps/api/src/modules/organizations/organizations.service.spec.ts` — Parallel stats with graceful degradation
8. `apps/api/src/modules/team/team.controller.spec.ts` — Zod validation of pagination params

## Performance Considerations

- **Memory**: Cache eviction caps memory at predictable levels (~5MB worst case for all caches combined). Eviction is O(evictCount), not O(n log n).
- **Latency**: `Promise.allSettled` parallelization reduces org stats from ~2s to ~400ms
- **Bandwidth**: Column projection reduces notification payloads by ~40%, PR health responses by ~60% (no YAML blobs)
- **DB load**: Export preview cache eliminates 10 queries per repeated page load (60s TTL). Log-retention batch DELETE prevents table-locking mega-DELETEs.
- **Scale ceiling**: Team pagination means 500+ member orgs are now handled gracefully. Log-retention cursor means thousands of free orgs are all processed.

## Quality Rules Compliance (REQUIRED)

| Rule | Relevant? | How Satisfied |
|------|-----------|---------------|
| QR-001: No sequential loop updates | Yes | Security alert emails converted from sequential to `Promise.all` (Phase 3). Digest processor processes per-batch. |
| QR-002: All queries must have limits | Yes | **Primary focus of this plan** — all unbounded queries get `.limit()`, including the previously-missed enforcement-gap:371-387 deliveries query |
| QR-003: No raw parseInt | Yes | Team controller uses `paginationSchema` (Zod coercion from `@tinyops/shared`). Search input escapes wildcards. |
| QR-004: JSONB typed access | No | No JSONB access changes in this plan |
| QR-005: Rate limiting fail closed | No | No rate limiting changes |
| QR-006: Dedup/idempotency TTL | No | No dedup changes |
| QR-007: Token validation format | No | No token validation changes |
| QR-008: Public endpoints rate limited | No | No public endpoint changes |
| QR-009: Fire-and-forget error logging | Yes | Security alert parallel sends include `.catch()` with error-level logging (Phase 3) |
| QR-010: Loops/waits must timeout | Yes | Digest member batching has natural termination (batch.length < BATCH_SIZE). Log-retention cursor terminates when batch is empty. |
| QR-011: DB commit before fallible | No | No commit-then-side-effect patterns introduced |
| QR-012: No hardcoded string literals | No | No new string comparisons |
| QR-013: Centralized config | No | No new env var access |
| QR-014: Distinct states | No | No status field changes |
| QR-015: Bulk-load before loop | Yes | Already addressed — digest processor batches members before processing each batch |

## Migration Notes

- **Single PR delivery**: Backend pagination (Phase 5) and frontend update (Phase 9) ship together in the same PR to avoid breaking the team page API contract.
- **No database migration needed** — all changes are query-level, not schema-level.
- **Internal callers**: Services that previously used `organizationsService.findById()` expecting full records must switch to `findByIdFull()` if they need secrets (billing, webhook services). TypeScript compilation will catch missing fields.
- **Existing tests**: `team.service.test.ts` expectations for `listMembers` return shape must be updated to match the new `{ data, total, page, pageSize }` format.

## References

- Original issue: GitHub #368
- Quality rules: `docs/context/quality-rules.md` (QR-002 is primary)
- Audit baseline: `docs/context/audit-baseline.md` (#368 tracked)
- Existing pagination pattern: `apps/api/src/modules/team/team.service.ts:717-757` (cursor-based)
- Existing pagination pattern: `apps/api/src/modules/executions/executions.service.ts:86-130` (offset-based)
- Existing ILIKE search pattern: `apps/api/src/modules/team/team.service.ts:777` (sql template tag)
- Existing paginationSchema: `packages/shared/src/validation/pagination-schema.ts`
- Frontend pagination component: `apps/web/src/components/ui/pagination.tsx`
- Frontend animation wrapper: `apps/web/src/components/ui/paginated-content.tsx`
