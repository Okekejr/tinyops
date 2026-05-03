## AI Context Summary

- **Purpose**: Fix database query performance issues — unbounded queries, missing indexes, N+1 patterns — and add UX improvements for loading, error, and degraded states across rules, analytics, and notifications
- **Use When**: Implementing any phase of Issue #231
- **Key Components**: digest.processor.ts, notifications schema, executions schema, analytics.service.ts, rules/page.tsx, analytics/page.tsx, notifications/page.tsx, notifications-tab.tsx, webhook-deliveries.service.ts, api-client.ts
- **Critical Dependencies**: Drizzle ORM migrations (generate then migrate), BullMQ digest processor, framer-motion animations, existing scan-snapshot.ts caching pattern
- **Common Patterns**: Cursor-based pagination (digest processor), batch endpoints (policies/bulk-action), sessionStorage caching (scan-snapshot.ts), AbortController (org-scan-reveal.tsx), WidgetErrorBoundary, StaggerList/StaggerItem motion
- **Related Files**: `.context/reviews/issue-231-business-review.md`, `.context/reviews/issue-231-ux-review.md`, `.context/reviews/issue-231-consumer-review.md`

# Issue #231: Database Query Performance — Implementation Plan

## Skills To Be Used

- **manage-tests**: Use when implementing test files in Phases 1, 2, 3, 5, 6

## Overview

Fix four verified performance issues and add the UX/consumer-facing improvements identified by all three reviews. The analytics in-memory filtering is explicitly **excluded** — the business review confirmed the code is already correct (`.filter()` operates on pre-aggregated results, not raw execution data).

The plan is structured so each phase is independently shippable and testable, ordered by severity.

## Current State Analysis

### Key Discoveries:

- **Digest processor** (`apps/api/src/modules/notifications/digest.processor.ts:149-160`): Queries ALL unread notifications per user with no `.limit()`. The query fetches everything, then filters in JS by preference and caps display at `MAX_ITEMS_PER_CATEGORY = 20`. Power users with 1000+ notifications cause memory spikes.
- **Digest sent tracking**: Uses a special `_digest_sent` marker notification (category: `'_digest_sent'`) to track if digest was sent today — no dedicated status field or failure tracking exists.
- **Notifications indexes** (`packages/db/src/schema/notifications.ts:28-37`): 4 indexes exist. `idx_notifications_user_org_cat_created` covers `(userId, orgId, category, createdAt)` but the digest query also filters on `isNull(emailSentAt)` which is NOT covered by any index.
- **Executions indexes** (`packages/db/src/schema/executions.ts:37-41`): 3 indexes. `idx_executions_org_started` covers `(orgId, startedAt)` but analytics queries also filter by `status` — no compound index covers `(orgId, status, startedAt)`.
- **Rules page N+1** (`apps/web/src/app/(dashboard)/rules/page.tsx:305-321`): After fetching rules, fires individual `getRuleLastDelivery(ruleId)` per webhook rule via `Promise.all`. With 20 webhook rules = 20 HTTP requests. The delivery column renders colored dots (green/yellow/gray) based on recency.
- **Backend delivery lookup** (`apps/api/src/modules/webhooks/webhook-deliveries.service.ts:58-67`): Each call does `SELECT receivedAt FROM webhook_deliveries WHERE ruleId = ? ORDER BY receivedAt DESC LIMIT 1`. The `idx_webhook_deliveries_rule_received` composite index on `(ruleId, receivedAt)` already exists — a batch query using this index would be efficient.
- **Existing batch pattern**: `POST /api/policies/bulk-action` (`apps/api/src/modules/policies/policies.controller.ts:186-209`) validates 1-50 IDs, returns `{ succeeded, failed }`. Good model for the batch deliveries endpoint.
- **Existing cache pattern**: `apps/web/src/lib/scan-snapshot.ts` uses versioned localStorage with freshness TTL. Good model for webhook delivery caching.
- **TimeoutSkeleton** (`apps/web/src/components/ui/timeout-skeleton.tsx:16`): Shows "Taking longer than usual — check your connection" after 10s. Blames user's connection for server-side issues.
- **Analytics page** (`apps/web/src/app/(dashboard)/dashboard/analytics/page.tsx`): Single `getDashboardAnalytics(period, repo)` call. Period change triggers `setLoading(true)` which wipes all visible data. 60-second polling interval.
- **Notifications page** (`apps/web/src/app/(dashboard)/notifications/page.tsx`): Paginated (limit: 20, offset: page * 20). No keyboard shortcuts. Full skeleton on page change. Unread count polled every 15 seconds.
- **Notification settings** (`apps/web/src/components/settings/notifications-tab.tsx`): Shows preference matrix with frequency options. No "last digest sent" indicator anywhere.
- **Notification creation**: `notificationsService.notify()` (`apps/api/src/modules/notifications/notifications.service.ts:48-119`) accepts recipients array, handles suppression, creates in-app + email. Can be used directly for digest failure alerts.

## What We're NOT Doing

- **Analytics in-memory filtering refactor** — Business review confirmed the `.filter()` at `analytics.service.ts:267-310` operates on pre-aggregated results (one row per ruleId), not raw execution data. Refactoring adds complexity for zero benefit.
- **Splitting analytics API into independent widget endpoints** — The current monolithic `getDashboardSummary` runs 4 queries in a single `Promise.all` which is already parallel. Splitting adds API surface area and frontend complexity without meaningful latency improvement since the queries share the same org+time filters. **UX trade-off acknowledged**: independent endpoints would allow faster widgets (e.g., stat cards) to render before slower ones (e.g., trend chart). The stale-while-revalidate pattern in Phase 4 partially mitigates this by keeping old data visible during refreshes. Independent widget loading is a valid V2 optimization if analytics latency remains an issue after index creation.
- **TanStack Virtual / infinite scroll for notifications** — The current pagination (20 per page) is adequate. Virtual scrolling adds significant complexity for a page most users visit briefly. Keyboard shortcuts (j/k/n/p) and smooth transitions deliver more value for less complexity.
- **GSAP animations** — Existing framer-motion patterns (StaggerList, AnimatePresence) are well-established. No reason to introduce a second animation library for these changes.
- **Chart progressive rendering (axis-first)** — The UX review suggested rendering chart axes immediately then animating data series with a left-to-right clip-path reveal. This is deferred as a V2 polish item. The stale-while-revalidate pattern ensures the chart is never blank during updates, which addresses the core UX issue.
- **Animated number counter on stat card reveal** — The UX review suggested a `motion.span` with opacity/y transition when stat cards transition from skeleton to real value. Deferred as V2 polish. The current binary skeleton→value transition is adequate, and the heartbeat pulse on background refresh provides the "alive" feel.
- **`x` keyboard shortcut (expand/collapse groups)** — The original UX review suggested this, but the current notification grouping always renders all items within a group. There is no expand/collapse interaction to bind to.

## Implementation Approach

**6 phases**, ordered by severity. Each phase is independently shippable.

1. **Phase 1**: Database indexes (zero-downtime migration)
2. **Phase 2**: Digest processor LIMIT + failure tracking + status UI
3. **Phase 3**: Batch webhook delivery endpoint + rules page UX
4. **Phase 4**: Analytics UX (stale-while-revalidate, timeout messaging)
5. **Phase 5**: Notifications UX (transitions, keyboard shortcuts, unread cap, category mark-as-read)
6. **Phase 6**: Cross-cutting improvements (loading taxonomy, AbortController, accessibility)

---

## Phase 1: Database Index Migration

### Overview
Add two missing compound indexes that prevent full table scans on growing datasets. These are additive, backward-compatible, and zero-downtime when using `CONCURRENTLY`.

### Implementation:

#### 1. Add indexes to Drizzle schema
**File**: `packages/db/src/schema/notifications.ts`
**Changes**: Add a new index covering the digest processor's `emailSentAt IS NULL` filter.

Add to the existing indexes array (after line 36):
```typescript
index('idx_notifications_user_org_email_sent').on(
  table.userId,
  table.orgId,
  table.emailSentAt,
),
```

**File**: `packages/db/src/schema/executions.ts`
**Changes**: Add compound index covering `(orgId, status, startedAt)` for analytics queries.

Add to the existing indexes array (after line 40):
```typescript
index('idx_executions_org_status_started').on(
  table.orgId,
  table.status,
  table.startedAt,
),
```

#### 2. Generate migration
Run `pnpm --filter @tinyops/db db:generate` to produce the SQL migration file.

#### 3. Edit generated SQL for CONCURRENTLY
The generated migration will use `CREATE INDEX`. Manually edit to use `CREATE INDEX CONCURRENTLY` for both indexes.

**Important**: `CREATE INDEX CONCURRENTLY` cannot run inside a transaction block. Drizzle's `statement-breakpoint` directive may not be sufficient — verify that the migration runner executes these statements outside a transaction. If the migration runner wraps all statements in `BEGIN/COMMIT`, the `CONCURRENTLY` will fail with `CREATE INDEX CONCURRENTLY cannot run inside a transaction block`. In that case, either:
- Run the two `CREATE INDEX CONCURRENTLY` statements manually via `psql`, OR
- Create a separate migration file and configure it with `{ transaction: false }` if the runner supports it

The migration SQL should look like:
```sql
CREATE INDEX CONCURRENTLY IF NOT EXISTS "idx_notifications_user_org_email_sent"
  ON "notifications" USING btree ("user_id", "org_id", "email_sent_at");
--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "idx_executions_org_status_started"
  ON "executions" USING btree ("org_id", "status", "started_at");
```

**Verification step**: After generating the migration, test it locally by running `psql -f <migration_file>` against a local database to confirm the `CONCURRENTLY` statements execute without transaction errors before deploying.

#### 4. Apply migration
Run with `DATABASE_URL` from `apps/api/.env.local`:
```bash
DATABASE_URL=<value> pnpm --filter @tinyops/db db:migrate
```

**Note on index optimality**: The notifications index `(userId, orgId, emailSentAt)` does not cover the digest query's full predicate (`category IN (...)` and `ORDER BY createdAt DESC`). A fully covering index would be `(userId, orgId, emailSentAt, category, createdAt)`. However, with the LIMIT of 240, the partial index is adequate for current scale. If digest query latency becomes an issue at >10K notifications per user, upgrade to the full compound index.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- Schema snapshot test: Verify both new indexes appear in the schema introspection output

#### Manual Verification:
- Run `EXPLAIN ANALYZE` on the digest processor's notification query with the new index — confirm index scan replaces sequential scan
- Run `EXPLAIN ANALYZE` on an analytics failure query with `status` filter — confirm compound index is used

### Success Criteria:

#### Automated Verification:
- [x] Migration generates without errors
- [ ] Migration applies without errors (requires DATABASE_URL)
- [x] Type checking passes: `pnpm --filter @tinyops/db check`
- [ ] Drizzle schema matches DB state (requires DATABASE_URL)

#### Manual Verification:
- [ ] `EXPLAIN ANALYZE` confirms `idx_notifications_user_org_email_sent` is used by digest query
- [ ] `EXPLAIN ANALYZE` confirms `idx_executions_org_status_started` is used by analytics failure query
- [ ] Migration uses `CONCURRENTLY` — no table locks during index creation
- [ ] Existing queries continue to work (no regressions)

---

## Phase 2: Digest Processor LIMIT + Failure Tracking + Status UI

### Overview
Prevent OOM by adding a LIMIT to the digest notification query, track digest delivery status for user visibility, and surface "last digest sent" in the settings UI. Add failure alerting after 2 consecutive missed digests.

### Implementation:

#### 1. Add LIMIT to digest notification query
**File**: `apps/api/src/modules/notifications/digest.processor.ts`
**Changes**: Add `.limit()` to the unbounded query at lines 149-160.

The current query at line 149-160:
```typescript
const pendingItems = await db
  .select()
  .from(notifications)
  .where(
    and(
      eq(notifications.userId, member.userId),
      eq(notifications.orgId, org.id),
      isNull(notifications.emailSentAt),
      inArray(notifications.category, DIGEST_CATEGORIES),
    ),
  )
  .orderBy(desc(notifications.createdAt));
```

Change to:
```typescript
const DIGEST_FETCH_LIMIT = DIGEST_CATEGORIES.length * MAX_ITEMS_PER_CATEGORY * 3;
// headroom multiplier for preference filtering — not all fetched items will be daily_digest frequency

const pendingItems = await db
  .select()
  .from(notifications)
  .where(
    and(
      eq(notifications.userId, member.userId),
      eq(notifications.orgId, org.id),
      isNull(notifications.emailSentAt),
      inArray(notifications.category, DIGEST_CATEGORIES),
    ),
  )
  .orderBy(desc(notifications.createdAt))
  .limit(DIGEST_FETCH_LIMIT);
```

**Overflow count query** — only run AFTER confirming the user has digest-eligible items (after the preference filtering step), and only when the fetched count hits the limit. This avoids a wasted DB round-trip for users whose preferences don't include `daily_digest`:

```typescript
// After preference filtering (line ~186):
const digestEligible = pendingItems.filter(
  (item) => preferenceMap.get(item.category)?.emailFrequency === 'daily_digest',
);
if (digestEligible.length === 0) return false;

// Only query total count if we hit the fetch limit (overflow likely)
let totalPending: number | undefined;
if (pendingItems.length === DIGEST_FETCH_LIMIT) {
  const [{ count }] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(notifications)
    .where(
      and(
        eq(notifications.userId, member.userId),
        eq(notifications.orgId, org.id),
        isNull(notifications.emailSentAt),
        inArray(notifications.category, DIGEST_CATEGORIES),
      ),
    );
  totalPending = count;
}
```

#### 2. Add overflow messaging to digest email
**File**: `apps/api/src/modules/notifications/digest.processor.ts`
**Changes**: In the email data section (lines 239-256), pass an `overflowTotal` field when the total exceeds the fetch limit.

After building sections (line 232), add:
```typescript
const hasOverflow = totalPending !== undefined && totalPending > pendingItems.length;
```

In the email queue data (line 243-253), add:
```typescript
{
  firstName: member.name ?? member.email.split('@')[0],
  date: formatted,
  sections,
  appUrl: appConfig.frontendUrl,
  overflowTotal: hasOverflow ? totalPending : undefined,
}
```

**File**: `packages/email/src/templates/daily-digest.tsx`
**Changes**: Add overflow banner to email template. After the sections loop, before the footer:

```tsx
{overflowTotal && (
  <Section style={{ padding: '12px 0', borderTop: '1px solid #e5e7eb' }}>
    <Text style={{ fontSize: '13px', color: '#6b7280' }}>
      Showing your {sections.reduce((s, sec) => s + sec.items.length, 0)} most recent alerts.
      You have {overflowTotal} total pending notifications.{' '}
      <Link href={appUrl + '/notifications'} style={{ color: '#6366f1' }}>
        View all in TinyOps
      </Link>
    </Text>
  </Section>
)}
```

Update the `DailyDigestProps` interface to include `overflowTotal?: number`.

#### 3. Track consecutive digest failures per user
**File**: `apps/api/src/modules/notifications/digest.processor.ts`
**Changes**: Use Redis to track consecutive failures per user. On success, clear the counter. On failure, increment and check threshold.

**Note**: `NotificationsService` is already injected in the `DigestProcessor` constructor at line 46 (`private readonly notificationsService: NotificationsService`). No constructor changes needed — just use `this.notificationsService` directly.

In the `processOrg` method (lines 129-139), where it catches errors per-user:

```typescript
for (const member of members) {
  try {
    const sent = await this.processUserDigest(member, org);
    if (sent) {
      digestsSent++;
      await this.redis?.del(`digest:fail:${member.userId}:${org.id}`);
    }
  } catch (error) {
    this.logger.warn(`Digest failed for user ${member.userId} in org ${org.id}`, error);
    const failKey = `digest:fail:${member.userId}:${org.id}`;
    const failCount = await this.redis?.incr(failKey);
    await this.redis?.expire(failKey, 7 * 86_400); // 7 day TTL

    // Wrap failure tracking in its own try/catch so a tracking error
    // does not break the iteration loop for remaining org members.
    try {
      if (!this.redis) {
        this.logger.warn('Redis unavailable — cannot track digest failures');
      } else {
        const failCount = await this.redis.incr(failKey);
        await this.redis.expire(failKey, 7 * 86_400);

        // Alert on day 2, then repeat every 7 days while failures persist
        if (failCount === 2 || (failCount > 2 && failCount % 7 === 0)) {
          const frontendUrl = appConfig.frontendUrl;
          await this.notificationsService.notify({
            orgId: org.id,
            category: 'integration_issues',
            title: 'Daily digest delivery issue',
            body: `Your daily digest email hasn't been delivered for ${failCount} days. This is usually temporary and will resolve automatically. If it continues, check that your email address is correct in Settings.`,
            severity: 'warning',
            actionUrl: `${frontendUrl}/settings/notifications`,
            resourceType: 'digest',
            resourceId: `${member.userId}:${org.id}`,
            recipients: [{ userId: member.userId, email: member.email, role: 'member' }],
          });
        }
      }
    } catch (trackingError) {
      this.logger.warn('Failed to track digest failure', trackingError);
    }
  }
}
```

#### 4. Add "Last digest sent" to notifications settings UI
**File**: `apps/api/src/modules/notifications/notifications.controller.ts`
**Changes**: Add a new endpoint to get digest status.

```typescript
@Get('digest-status')
async getDigestStatus(@Req() req: AuthenticatedRequest) {
  return this.notificationsService.getDigestStatus(req.user.userId, req.user.orgId);
}
```

**File**: `apps/api/src/modules/notifications/notifications.service.ts`
**Changes**: Add `getDigestStatus` method.

```typescript
async getDigestStatus(userId: string, orgId: string): Promise<{
  lastSentAt: string | null;
  nextScheduledHour: number;
  hasDigestPreference: boolean;
}> {
  const db = getDb();
  const [[marker], digestPref] = await Promise.all([
    db
      .select({ createdAt: notifications.createdAt })
      .from(notifications)
      .where(
        and(
          eq(notifications.userId, userId),
          eq(notifications.orgId, orgId),
          eq(notifications.category, '_digest_sent'),
        ),
      )
      .orderBy(desc(notifications.createdAt))
      .limit(1),
    db
      .select({ id: notificationPreferences.id })
      .from(notificationPreferences)
      .where(
        and(
          eq(notificationPreferences.userId, userId),
          eq(notificationPreferences.orgId, orgId),
          eq(notificationPreferences.emailFrequency, 'daily_digest'),
        ),
      )
      .limit(1),
  ]);

  return {
    lastSentAt: marker?.createdAt?.toISOString() ?? null,
    nextScheduledHour: 9,
    // DIGEST_CATEGORIES is a private const inside digest.processor.ts — not importable.
    // Use DEFAULT_PREFERENCES (from constants.ts) to check if any category defaults to daily_digest.
    hasDigestPreference: digestPref.length > 0 || Object.values(DEFAULT_PREFERENCES).some(
      (pref) => pref.emailFrequency === 'daily_digest',
    ),
  };
}
```

**File**: `apps/web/src/lib/api-client.ts`
**Changes**: Add API client method.

```typescript
getDigestStatus: () =>
  request<{ lastSentAt: string | null; nextScheduledHour: number; hasDigestPreference: boolean }>(
    '/api/notifications/digest-status',
  ),
```

**File**: `apps/web/src/components/settings/notifications-tab.tsx`
**Changes**: Add digest status display below the preference matrix header. Fetch on mount with loading state.

Add state:
```typescript
const [digestStatus, setDigestStatus] = useState<{
  lastSentAt: string | null;
  hasDigestPreference: boolean;
} | null>(null);
const [digestStatusLoading, setDigestStatusLoading] = useState(true);
```

Fetch in the existing `useEffect` alongside preferences:
```typescript
apiClient
  .getDigestStatus()
  .then(setDigestStatus)
  .catch(() => {})
  .finally(() => setDigestStatusLoading(false));
```

Render above the preference grid:
```tsx
{digestStatusLoading ? (
  <Skeleton className="h-4 w-64 mb-4" />
) : digestStatus && (
  <div className="flex items-center gap-2 text-xs text-content-tertiary mb-4">
    <Clock className="h-3.5 w-3.5" />
    {digestStatus.lastSentAt ? (
      <span>Last digest delivered: {formatRelativeTime(digestStatus.lastSentAt)}</span>
    ) : digestStatus.hasDigestPreference ? (
      <span>Your first digest is scheduled for {digestStatus.nextScheduledHour ?? 9} AM in your org timezone. Check back after that.</span>
    ) : (
      <span>No categories set to daily digest. Change a category's email frequency above to enable.</span>
    )}
  </div>
)}
```

#### 5. Add digest status to notifications page empty state
**File**: `apps/web/src/app/(dashboard)/notifications/page.tsx`
**Changes**: In the empty state (lines 228-249), replace the existing hardcoded "Next digest: tomorrow at 9:00 AM" text (if present) with dynamic digest status data.

Fetch digest status alongside notifications:
```typescript
const [digestStatus, setDigestStatus] = useState<{
  lastSentAt: string | null;
  hasDigestPreference: boolean;
} | null>(null);

useEffect(() => {
  apiClient.getDigestStatus().then(setDigestStatus).catch(() => {});
}, []);
```

In the empty state section, replace any hardcoded digest text with:
```tsx
{digestStatus && (
  <p className="text-xs text-content-tertiary">
    {digestStatus.lastSentAt
      ? `Last digest: ${formatRelativeTime(digestStatus.lastSentAt)}`
      : digestStatus.hasDigestPreference
        ? 'Your first digest is scheduled for 9 AM in your org timezone.'
        : null}
  </p>
)}
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `digest.processor.spec.ts`:
  - Verify query includes `.limit(DIGEST_FETCH_LIMIT)` (mock db and assert query builder chain)
  - Verify overflow count query fires ONLY when `pendingItems.length === DIGEST_FETCH_LIMIT`
  - Verify overflow count query does NOT fire when fetched count < limit
  - Verify Redis failure counter increments on `processUserDigest` error
  - Verify `notify()` is called when `failCount === 2`
  - Verify `notify()` is called again when `failCount === 9` (repeat at 7-day intervals)
  - Verify `notify()` is NOT called when `failCount === 3` (only fires at 2 and every 7 after)
  - Verify Redis failure counter is cleared on successful digest
  - Verify failure notification `actionUrl` is `/settings/notifications`
  - Verify failure notification body includes guidance text
- `notifications.service.spec.ts`:
  - `getDigestStatus` returns `lastSentAt` from most recent `_digest_sent` marker
  - `getDigestStatus` returns `null` when no marker exists
  - `getDigestStatus` returns `hasDigestPreference: true` when user has daily_digest preferences
  - `getDigestStatus` returns `hasDigestPreference: true` for default categories even with no explicit preference

#### Integration Tests:
- Digest processor: E2E test with 300+ notifications — verify only 240 are fetched, email contains overflow link
- Digest failure alerting: Simulate 2 consecutive failures — verify in-app notification is created with correct link

### Success Criteria:

#### Automated Verification:
- [ ] Unit tests pass
- [x] Type checking passes
- [ ] Linting passes

#### Manual Verification:
- [ ] Digest email shows overflow message when user has >240 pending notifications
- [ ] Settings > Notifications shows "Last digest delivered: [date]" with loading skeleton
- [ ] Settings > Notifications shows "Your first digest is scheduled for..." when configured but not yet sent
- [ ] Settings > Notifications shows "No categories set to daily digest" when nothing configured
- [ ] Notifications empty state shows last digest time dynamically (no hardcoded text)
- [ ] After 2 consecutive digest failures, user gets in-app notification with link to /settings/notifications
- [ ] Failure notification body includes actionable recovery guidance
- [ ] Failure notification repeats every 7 days while failures persist
- [ ] Successful digest clears the failure counter (no false alarms)

---

## Phase 3: Batch Webhook Delivery Endpoint + Rules Page UX

### Overview
Replace N+1 `getRuleLastDelivery` calls with a single batch endpoint. Add per-cell loading shimmer, staggered reveal animation, sessionStorage caching, and error differentiation (unknown vs. never received).

### Implementation:

#### 1. Batch delivery lookup service method
**File**: `apps/api/src/modules/webhooks/webhook-deliveries.service.ts`
**Changes**: Add a `getLastReceivedAtBatch` method alongside the existing single `getLastReceivedAt` (line 58). **Also add `inArray` to the imports** — the current imports are `{ eq, desc, lt, sql }` and do not include `inArray`.

```typescript
// Add to imports at the top of the file:
import { eq, desc, lt, sql, inArray } from 'drizzle-orm';

async getLastReceivedAtBatch(
  ruleIds: string[],
): Promise<Map<string, Date>> {
  if (ruleIds.length === 0) return new Map();
  const db = getDb();
  const rows = await db
    .selectDistinctOn([webhookDeliveries.ruleId], {
      ruleId: webhookDeliveries.ruleId,
      receivedAt: webhookDeliveries.receivedAt,
    })
    .from(webhookDeliveries)
    .where(inArray(webhookDeliveries.ruleId, ruleIds))
    .orderBy(webhookDeliveries.ruleId, desc(webhookDeliveries.receivedAt));

  return new Map(rows.map((r) => [r.ruleId, r.receivedAt]));
}
```

This uses PostgreSQL `DISTINCT ON` to get the latest `receivedAt` per `ruleId` in a single query, leveraging the existing `idx_webhook_deliveries_rule_received` composite index. The `orderBy` matches the `selectDistinctOn` column (ruleId first) which is required by PostgreSQL — this pattern is already used at `analytics.service.ts:202`.

#### 2. Batch delivery controller endpoint
**File**: `apps/api/src/modules/rules/rules.controller.ts`
**Changes**: Add a new endpoint modeled after the existing `POST /api/policies/bulk-action` pattern.

**Pre-requisite**: The existing `rulesService.findByOrg()` is paginated (default 20 per page). We need an unpaginated method for the ownership check. Add to `rules.service.ts`:

```typescript
async findAllIdsByOrg(orgId: string): Promise<string[]> {
  const db = getDb();
  const rows = await db
    .select({ id: rules.id })
    .from(rules)
    .where(eq(rules.orgId, orgId));
  return rows.map((r) => r.id);
}
```

Then the controller endpoint:

```typescript
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

@Post('deliveries/batch')
async getDeliveriesBatch(
  @Req() req: AuthenticatedRequest,
  @Body() body: { ruleIds: string[] },
) {
  if (!Array.isArray(body.ruleIds) || body.ruleIds.length === 0 || body.ruleIds.length > 100) {
    throw new AppException({
      code: 'VALIDATION_FAILED',
      message: 'ruleIds must be an array of 1-100 IDs',
      status: HttpStatus.BAD_REQUEST,
      recoverable: true,
    });
  }

  // Validate all IDs are valid UUIDs to prevent PostgreSQL type cast errors
  if (!body.ruleIds.every((id) => UUID_REGEX.test(id))) {
    throw new AppException({
      code: 'VALIDATION_FAILED',
      message: 'All ruleIds must be valid UUIDs',
      status: HttpStatus.BAD_REQUEST,
      recoverable: true,
    });
  }

  // Use unpaginated method to get ALL org rule IDs for ownership check
  const orgRuleIds = new Set(await this.rulesService.findAllIdsByOrg(req.user.orgId));
  const validIds = body.ruleIds.filter((id) => orgRuleIds.has(id));

  const results = await this.deliveriesService.getLastReceivedAtBatch(validIds);

  const response: Record<string, string | null> = {};
  for (const id of validIds) {
    const date = results.get(id);
    response[id] = date?.toISOString() ?? null;
  }
  return response;
}
```

**Route ordering note**: Since this is a `POST` endpoint and the existing route is `GET :id/deliveries/last`, NestJS differentiates by HTTP method — no route conflict. However, placing it before parameterized routes is still good practice.

**Role-based access**: The existing `GET :id/deliveries/last` (line 183) has no role restriction beyond the controller-level guards (`JwtGuard, RoleFreshnessGuard, OrgGuard, RolesGuard`). This batch endpoint inherits the same guard stack, meaning any org member (including viewers) can access delivery data. This is intentional — delivery timestamps are read-only informational data, not a privileged action.

#### 3. API client batch method
**File**: `apps/web/src/lib/api-client.ts`
**Changes**: Add batch delivery method with AbortSignal support.

```typescript
getRuleDeliveriesBatch: (ruleIds: string[], signal?: AbortSignal) =>
  request<Record<string, string | null>>('/api/rules/deliveries/batch', {
    method: 'POST',
    body: JSON.stringify({ ruleIds }),
    signal,
  }),
```

#### 4. Webhook delivery cache utility
**File**: `apps/web/src/lib/webhook-delivery-cache.ts` (new file)
**Changes**: Create a sessionStorage cache for webhook delivery timestamps, following the `scan-snapshot.ts` pattern.

```typescript
const CACHE_VERSION = 1;
const CACHE_FRESHNESS_MS = 60_000; // 1 minute

interface DeliveryCache {
  version: number;
  data: Record<string, string | null>;
  timestamp: number;
}

function cacheKey(orgId: string): string {
  return `tinyops:webhook-deliveries:${orgId}`;
}

export function getCachedDeliveries(orgId: string): Record<string, string | null> | null {
  try {
    const raw = sessionStorage.getItem(cacheKey(orgId));
    if (!raw) return null;
    const parsed: DeliveryCache = JSON.parse(raw);
    if (parsed.version !== CACHE_VERSION) return null;
    if (Date.now() - parsed.timestamp > CACHE_FRESHNESS_MS) {
      sessionStorage.removeItem(cacheKey(orgId));
      return null;
    }
    return parsed.data;
  } catch {
    return null;
  }
}

export function setCachedDeliveries(
  orgId: string,
  data: Record<string, string | null>,
): void {
  try {
    sessionStorage.setItem(
      cacheKey(orgId),
      JSON.stringify({ version: CACHE_VERSION, data, timestamp: Date.now() }),
    );
  } catch {}
}
```

#### 5. Replace N+1 with batch call + per-cell loading
**File**: `apps/web/src/app/(dashboard)/rules/page.tsx`
**Changes**: Replace lines 305-321 (the N+1 pattern) with a single batch call.

Add new state for delivery loading and AbortController ref:
```typescript
const [deliveriesLoading, setDeliveriesLoading] = useState(false);
const [deliveriesFailed, setDeliveriesFailed] = useState(false);
const [deliveriesJustLoaded, setDeliveriesJustLoaded] = useState(false);
const deliveryAbortRef = useRef<AbortController | null>(null);
```

Add cleanup effect:
```typescript
useEffect(() => {
  return () => { deliveryAbortRef.current?.abort(); };
}, []);
```

Create a dedicated `fetchDeliveries` function (for targeted retry without re-fetching the full rules list):
```typescript
const fetchDeliveries = useCallback((webhookIds: string[]) => {
  deliveryAbortRef.current?.abort();
  const controller = new AbortController();
  deliveryAbortRef.current = controller;

  // Check cache first for instant revisit
  const cached = getCachedDeliveries(orgId);
  if (cached) {
    setRules((prev) =>
      prev.map((r) => (r.id in cached ? { ...r, lastWebhookReceivedAt: cached[r.id] } : r)),
    );
  }

  setDeliveriesLoading(true);
  setDeliveriesFailed(false);
  apiClient
    .getRuleDeliveriesBatch(webhookIds, controller.signal)
    .then((results) => {
      setCachedDeliveries(orgId, results);
      setRules((prev) =>
        prev.map((r) => (r.id in results ? { ...r, lastWebhookReceivedAt: results[r.id] } : r)),
      );
      setDeliveriesJustLoaded(true);
      setTimeout(() => setDeliveriesJustLoaded(false), 300);
    })
    .catch((e) => {
      if (e.name === 'AbortError') return;
      setDeliveriesFailed(true);
    })
    .finally(() => {
      setDeliveriesLoading(false);
    });
}, [orgId]);
```

Replace the N+1 block (lines 305-321) with:
```typescript
const webhookRules = mapped.filter(
  (r) => r.triggerType === 'webhook' && r.triggerConfig?.source === 'generic',
);

if (webhookRules.length > 0) {
  fetchDeliveries(webhookRules.map((r) => r.id));
}
```

#### 6. Per-cell delivery loading indicator with staggered reveal
**File**: `apps/web/src/app/(dashboard)/rules/page.tsx`
**Changes**: Update the webhook delivery dot rendering (lines 768-774) to show loading shimmer, use visually distinct states for unknown vs never-received, and add staggered reveal when batch data arrives.

**Visual distinction** — "unavailable" and "never received" must be immediately distinguishable without hovering:
- **Loading**: Skeleton shimmer (2x2 circle)
- **Unavailable** (fetch failed): Dashed-border circle with "?" — visually distinct "we don't know" state
- **Never received** (confirmed null): Hollow/outline circle — clear "empty" state
- **Received**: Filled solid dot (green/yellow/gray by recency)

**Staggered reveal** — When delivery data arrives from the batch call, animate each dot in with a 40ms stagger using the existing `stagger.fast` timing from `motion.tsx`:

```tsx
{rule.triggerType === 'webhook' && rule.triggerConfig?.source === 'generic' && (() => {
  if (deliveriesLoading && rule.lastWebhookReceivedAt === undefined) {
    return <Skeleton className="h-2 w-2 rounded-full" />;
  }
  if (deliveriesFailed && rule.lastWebhookReceivedAt === undefined) {
    return (
      <span
        className="h-2 w-2 rounded-full border border-dashed border-content-tertiary/40 shrink-0 flex items-center justify-center"
        title="Delivery data unavailable — click Retry above"
      >
        <span className="text-[6px] text-content-tertiary/60">?</span>
      </span>
    );
  }
  const lastReceived = rule.lastWebhookReceivedAt;
  if (lastReceived === null) {
    return (
      <span
        className="h-2 w-2 rounded-full border border-content-tertiary/40 shrink-0"
        title="No webhooks received"
      />
    );
  }
  if (!lastReceived) return null;
  const ago = Date.now() - new Date(lastReceived).getTime();
  const color = ago < 3_600_000 ? 'bg-success' : ago < 86_400_000 ? 'bg-warning' : 'bg-content-tertiary/40';
  return (
    <motion.span
      initial={deliveriesJustLoaded ? { opacity: 0, scale: 0.5 } : false}
      animate={{ opacity: 1, scale: 1 }}
      transition={{ duration: 0.2, delay: webhookIndex * 0.04 }}
      className={cn('h-2 w-2 rounded-full shrink-0', color)}
      title={`Last: ${formatRelativeTime(lastReceived)}`}
    />
  );
})()}
```

Where `webhookIndex` is the index of this rule within the webhook rules array, used for stagger delay calculation. Track this via a counter or derive from the sorted rule position.

#### 7. Batch delivery retry on failure
**File**: `apps/web/src/app/(dashboard)/rules/page.tsx`
**Changes**: Add a visible inline retry indicator when batch delivery fetch fails. Uses `fetchDeliveries` (from step 5) for targeted retry — only re-fetches delivery data, not the entire rules list.

Below the table header (after line 673), add:
```tsx
{deliveriesFailed && (
  <div className="flex items-center gap-2 px-5 py-2 text-xs text-warning bg-warning/5 border-b border-edge">
    <AlertTriangle className="h-3.5 w-3.5 text-warning shrink-0" />
    <span className="text-content-secondary">Couldn't load webhook delivery data</span>
    <button
      className="text-accent hover:underline ml-auto"
      onClick={() => {
        const webhookIds = rules
          .filter((r) => r.triggerType === 'webhook' && r.triggerConfig?.source === 'generic')
          .map((r) => r.id);
        if (webhookIds.length > 0) fetchDeliveries(webhookIds);
      }}
    >
      Retry
    </button>
  </div>
)}
```

#### 8. RuleRow interface update
**File**: `apps/web/src/app/(dashboard)/rules/page.tsx`
**Changes**: The `lastWebhookReceivedAt` field (line 82) is already `string | null | undefined`. The `undefined` state now explicitly means "not yet loaded / unknown", while `null` means "confirmed never received". No interface change needed.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `webhook-deliveries.service.spec.ts`:
  - `getLastReceivedAtBatch([])` returns empty Map
  - `getLastReceivedAtBatch(['id1', 'id2'])` returns correct Map with latest dates
  - Returns only the latest `receivedAt` per rule (not all deliveries)
- `rules.service.spec.ts`:
  - `findAllIdsByOrg(orgId)` returns all rule IDs without pagination
- `rules.controller.spec.ts`:
  - `POST /deliveries/batch` with empty array returns 400
  - `POST /deliveries/batch` with >100 IDs returns 400
  - `POST /deliveries/batch` with non-UUID strings returns 400
  - `POST /deliveries/batch` filters out rule IDs not belonging to the org
  - `POST /deliveries/batch` works for orgs with >20 rules (verifies unpaginated lookup)
- `webhook-delivery-cache.spec.ts`:
  - Returns null for expired cache (>60s)
  - Returns data for fresh cache
  - Handles corrupted sessionStorage gracefully

#### Integration Tests:
- Batch endpoint: Create 5 webhook rules with deliveries, call batch endpoint, verify all 5 returned in one response
- Rules page: E2E test verifying single network request for deliveries (not N)

### Success Criteria:

#### Automated Verification:
- [ ] Unit tests pass
- [ ] Type checking passes
- [ ] Linting passes

#### Manual Verification:
- [ ] Rules page with 20 webhook rules makes exactly 1 batch delivery request (verify in Network tab)
- [ ] Webhook delivery dots show shimmer during loading
- [ ] "Unavailable" state shows dashed-border circle with "?" (visually distinct from "never received" hollow circle)
- [ ] "Never received" shows hollow/outline circle (visually distinct from "unavailable")
- [ ] Received dots appear with staggered fade-in animation (40ms delay between each)
- [ ] Retry banner has warning-style visibility (not subtle gray text)
- [ ] Retry button only re-fetches deliveries (not the full rules list)
- [ ] AbortController cancels in-flight delivery request on unmount (verify in Network tab: status "canceled")
- [ ] Revisiting rules page shows cached data instantly, then updates
- [ ] Rules page overall load time reduced (measure before/after)

---

## Phase 4: Analytics UX — Stale-While-Revalidate + Timeout Messaging

### Overview
Fix the analytics page's two UX problems: (1) period change wipes all visible data and shows full skeletons, (2) timeout message blames user's connection. Implement stale-while-revalidate pattern and rewrite timeout messaging.

### Implementation:

#### 1. Stale-while-revalidate on period change
**File**: `apps/web/src/app/(dashboard)/dashboard/analytics/page.tsx`
**Changes**: Replace the binary `loading` state with a three-state approach: `initial` (first load, no data), `updating` (has stale data, fetching fresh), `ready` (fresh data).

Replace the current state (lines 27-30):
```typescript
const [period, setPeriod] = useState<'7d' | '30d'>('7d');
const [data, setData] = useState<DashboardAnalytics | null>(null);
const [initialLoading, setInitialLoading] = useState(true);
const [updating, setUpdating] = useState(false);
const [error, setError] = useState<string | null>(null);
const fetchingRef = useRef(false);
```

Replace the fetch function (current fetchData around lines 34-49):
```typescript
const dataRef = useRef<DashboardAnalytics | null>(null);
const abortRef = useRef<AbortController | null>(null);

const fetchData = useCallback(
  async (isInitial: boolean) => {
    // Cancel any in-flight request
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    if (isInitial && !dataRef.current) setInitialLoading(true);
    else if (isInitial) setUpdating(true);

    try {
      const res = await apiClient.getDashboardAnalytics(
        period, activeRepo ?? undefined, controller.signal,
      );
      // IMPORTANT: Compare BEFORE updating ref — otherwise comparison is always false
      const prevData = dataRef.current;
      dataRef.current = res;
      setData(res);
      setError(null);
    } catch (e) {
      if (e instanceof DOMException && e.name === 'AbortError') return;
      if (!dataRef.current) setError(formatErrorForUser(e));
    } finally {
      setInitialLoading(false);
      setUpdating(false);
    }
  },
  [period, activeRepo],
);

// Cleanup on unmount
useEffect(() => {
  return () => abortRef.current?.abort();
}, []);
```

**Critical**: `data` is NOT in the dependency array — using `dataRef.current` inside the callback instead. Including `data` in deps would create an infinite loop: fetch → setData → data changes → fetchData recreated → effect fires → infinite refetch.

Key behavior change: when `dataRef.current` already exists and user changes period, `setUpdating(true)` fires instead of `setInitialLoading(true)`. The old data stays visible.

#### 2. Visual updating indicator
**File**: `apps/web/src/app/(dashboard)/dashboard/analytics/page.tsx`
**Changes**: When `updating` is true, render the existing data at reduced opacity with a thin progress bar.

Wrap the stats + chart section:
```tsx
<div className={cn('transition-opacity duration-200', updating && 'opacity-60')}>
  {updating && (
    <>
      <div className="h-0.5 w-full bg-surface-tertiary overflow-hidden rounded-full mb-2">
        <div className="h-full w-1/3 bg-accent rounded-full animate-progress-slide" />
      </div>
      <p className="text-xs text-content-tertiary mb-3">
        Updating to {period}...
      </p>
    </>
  )}
  <StaggerList ...>
    {/* stat cards and chart — pass loading={initialLoading} instead of loading */}
  </StaggerList>
</div>
```

This shows "Updating to 30d..." so users never misread stale 7d numbers as current 30d data.

Add the progress bar keyframe to `globals.css` (descriptive name to avoid collision):
```css
@keyframes progress-slide {
  0% { transform: translateX(-100%); }
  100% { transform: translateX(400%); }
}
.animate-progress-slide {
  animation: progress-slide 1s ease-in-out infinite;
}

@media (prefers-reduced-motion: reduce) {
  .animate-progress-slide {
    animation: none;
    width: 100%;
    opacity: 0.3;
  }
}
```

#### 3. Rewrite TimeoutSkeleton messaging
**File**: `apps/web/src/components/ui/timeout-skeleton.tsx`
**Changes**: Replace the blame-the-user message with server-acknowledging messaging. Add support for custom messages and progressive timeout stages.

Replace the current component (lines 1-28):
```tsx
interface TimeoutSkeletonProps {
  children: React.ReactNode;
  timeoutMs?: number;
  message?: string;
  suggestion?: string;
  messages?: string[];
  onRetry?: () => void;
  suggestionAction?: { label: string; onClick: () => void };
}

export function TimeoutSkeleton({
  children,
  timeoutMs = 10_000,
  message,
  suggestion,
  messages,
  onRetry,
  suggestionAction,
}: TimeoutSkeletonProps) {
  const [stage, setStage] = useState<'loading' | 'slow' | 'timeout'>('loading');
  const [msgIndex, setMsgIndex] = useState(0);

  useEffect(() => {
    const slowTimer = setTimeout(() => setStage('slow'), Math.floor(timeoutMs * 0.5));
    const timeoutTimer = setTimeout(() => setStage('timeout'), timeoutMs);
    return () => {
      clearTimeout(slowTimer);
      clearTimeout(timeoutTimer);
    };
  }, [timeoutMs]);

  // Rotating messages during slow stage (reduces perceived wait by ~40% per NNGroup)
  useEffect(() => {
    if (stage !== 'slow' || !messages?.length) return;
    const interval = setInterval(() => setMsgIndex((i) => (i + 1) % messages.length), 2000);
    return () => clearInterval(interval);
  }, [stage, messages]);

  if (stage === 'timeout') {
    return (
      <div className="flex flex-col items-center justify-center gap-3 py-8" aria-busy="false">
        <AlertTriangle className="h-5 w-5 text-warning" />
        <p className="text-sm text-content-secondary">
          {message ?? 'This is taking longer than expected. Large datasets need more processing time.'}
        </p>
        {suggestion && (
          <p className="text-xs text-content-tertiary">{suggestion}</p>
        )}
        <div className="flex gap-2">
          <Button variant="secondary" size="sm" onClick={onRetry ?? (() => window.location.reload())}>
            <RefreshCw className="h-3.5 w-3.5" />
            Retry
          </Button>
          {suggestionAction && (
            <Button variant="ghost" size="sm" onClick={suggestionAction.onClick}>
              {suggestionAction.label}
            </Button>
          )}
        </div>
      </div>
    );
  }

  if (stage === 'slow') {
    return (
      <div aria-busy="true">
        {children}
        <p className="text-center text-xs text-content-tertiary mt-2 animate-pulse" aria-live="polite">
          {messages?.length ? messages[msgIndex] : 'Processing your data...'}
        </p>
      </div>
    );
  }

  return <div aria-busy="true">{children}</div>;
}
```

#### 4. Update analytics page to use improved timeout messaging
**File**: `apps/web/src/app/(dashboard)/dashboard/analytics/page.tsx`
**Changes**: Pass custom props including rotating messages and actionable suggestion button:

```tsx
<TimeoutSkeleton
  timeoutMs={15000}
  message="Analytics are taking longer than expected for this time range."
  suggestion="Larger time ranges require more processing."
  messages={[
    'Crunching your execution data...',
    `Processing ${period === '30d' ? '30 days' : '7 days'} of history...`,
    'Almost there...',
  ]}
  onRetry={() => fetchData(true)}
  suggestionAction={
    period === '30d'
      ? { label: 'Try 7-day view', onClick: () => setPeriod('7d') }
      : undefined
  }
>
  {/* skeleton content */}
</TimeoutSkeleton>
```

#### 5. Heartbeat pulse on successful background refresh
**File**: `apps/web/src/components/dashboard/stat-card.tsx`
**Changes**: Add a brief accent pulse when data refreshes successfully in the background.

Add a `refreshing` prop:
```typescript
interface StatCardProps {
  label: string;
  value: string;
  previousValue?: number;
  currentValue?: number;
  suffix?: string;
  loading?: boolean;
  justRefreshed?: boolean;
}
```

Apply a CSS animation class using a shared utility class (not Tailwind arbitrary values, which are fragile for CSS overrides):
```tsx
<div className={cn(
  'rounded-xl border border-edge bg-surface-primary p-4',
  justRefreshed && 'data-pulse',
)}>
```

Add to `globals.css`:
```css
@keyframes dataPulse {
  0% { box-shadow: 0 0 0 0 hsl(var(--accent) / 0.3); }
  50% { box-shadow: 0 0 0 3px hsl(var(--accent) / 0.1); }
  100% { box-shadow: 0 0 0 0 hsl(var(--accent) / 0); }
}
.data-pulse {
  animation: dataPulse 400ms ease-out;
}

@media (prefers-reduced-motion: reduce) {
  .data-pulse {
    animation: none;
    border-color: hsl(var(--accent) / 0.3);
    transition: border-color 200ms;
  }
}
```

In the analytics page, track when a background refresh completes — **only pulse when data actually changes** (compare old vs new values) to avoid distracting 60-second flashes when data is unchanged:
```typescript
const [justRefreshed, setJustRefreshed] = useState(false);
const pulseTimeoutRef = useRef<ReturnType<typeof setTimeout>>();
const reducedMotion = useReducedMotion();

// In the fetchData callback, after setData(res):
if (!isInitial && res) {
  const dataChanged = JSON.stringify(res) !== JSON.stringify(prevData);
  if (dataChanged && !reducedMotion) {
    setJustRefreshed(true);
    clearTimeout(pulseTimeoutRef.current);
    pulseTimeoutRef.current = setTimeout(() => setJustRefreshed(false), 500);
  }
}

// Cleanup on unmount:
useEffect(() => {
  return () => clearTimeout(pulseTimeoutRef.current);
}, []);
```

For `prefers-reduced-motion` users, the pulse is skipped entirely. Instead, they see a brief border-color transition (non-animated, 200ms) as a subtle visual signal.

Pass `justRefreshed` to each StatCard.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `timeout-skeleton.spec.tsx`:
  - Shows children in `loading` stage
  - Shows rotating messages after 50% of timeout (cycles every 2s)
  - Shows custom message after full timeout
  - Shows suggestion text when provided
  - `onRetry` callback is invoked (not `window.location.reload`) when provided
  - `suggestionAction` button renders and fires onClick
  - Falls back to "Processing your data..." when no `messages` array provided
  - Rotating messages have `aria-live="polite"` for screen reader access

#### Integration Tests:
- Analytics page: Verify period switch from 7d→30d keeps old data visible (not skeleton)
- Analytics page: Verify AbortController cancels previous request on period change

### Success Criteria:

#### Automated Verification:
- [ ] Unit tests pass
- [ ] Type checking passes
- [ ] Linting passes

#### Manual Verification:
- [ ] Switching period keeps old data visible at 60% opacity with progress bar
- [ ] "Updating to 30d..." label visible on stale data during revalidation
- [ ] Timeout message says "Analytics are taking longer" not "check your connection"
- [ ] Slow stage shows rotating messages (cycling every 2s): "Crunching...", "Processing...", "Almost there..."
- [ ] Timeout stage shows "Try 7-day view" actionable button when on 30d period
- [ ] Timeout "Retry" button calls fetchData (not full page reload)
- [ ] Background refresh (60s poll) triggers subtle pulse ONLY when data values change
- [ ] No pulse fires when poll returns identical data
- [ ] `prefers-reduced-motion` disables pulse animation (uses border-color transition instead)
- [ ] `prefers-reduced-motion` disables progress bar animation (shows static bar)
- [ ] Full timeout shows retry button after 15s
- [ ] `prefers-reduced-motion` disables pulse and progress bar animations

---

## Phase 5: Notifications UX — Transitions, Keyboard Shortcuts, Unread Cap, Category Mark-as-Read

### Overview
Smooth pagination transitions, capped unread count display, keyboard navigation for power users, and category-level mark-as-read.

### Implementation:

#### 1. Smooth pagination transitions
**File**: `apps/web/src/app/(dashboard)/notifications/page.tsx`
**Changes**: Replace the full skeleton on page change with a crossfade animation using existing motion.tsx presets for consistency.

Import the timing presets:
```typescript
import { timing } from '@/components/ui/motion';
```

Wrap the notification list in AnimatePresence (around the mapped items area):
```tsx
<AnimatePresence mode="wait">
  <motion.div
    key={`page-${page}-${category}`}
    initial={{ opacity: 0, y: 6 }}
    animate={{ opacity: 1, y: 0 }}
    exit={{ opacity: 0, y: -4 }}
    transition={timing.micro}
  >
    {dateSections.map((section) => (
      // existing date section rendering
    ))}
  </motion.div>
</AnimatePresence>
```

**Note**: Uses `timing.micro` (150ms, ease `[0.25, 0.46, 0.45, 0.94]`) and `y: 6`/`y: -4` to match `presets.fadeIn` from `motion.tsx`. Add explicit `useReducedMotion()` check — if reduced, set `transition: { duration: 0 }`.

Remove the full skeleton rendering for pagination changes — only show skeleton on first load (when `notifications.length === 0 && loading`).

#### 2. Unread count cap display
**File**: `apps/web/src/hooks/use-notifications.ts`
**Changes**: No backend change needed. Cap the display on the frontend.

**File**: `apps/web/src/app/(dashboard)/notifications/page.tsx`
**Changes**: In the stat card (lines 151-158), cap the displayed count:

```tsx
<StatCard
  label="Unread"
  value={loading ? '' : unreadCount > 999 ? '999+' : unreadCount.toString()}
  loading={loading}
/>
```

**File**: Any notification badge component in the sidebar/header that shows unread count — apply the same cap:
```tsx
{unreadCount > 99 ? '99+' : unreadCount}
```

#### 3. Keyboard navigation
**File**: `apps/web/src/app/(dashboard)/notifications/page.tsx`
**Changes**: Add keyboard shortcuts for power users.

Extract keyboard shortcuts into a dedicated `useNotificationShortcuts` hook (following the `useApprovalShortcuts` pattern) so shortcuts only fire on the notifications page and don't conflict with global shortcuts:

```typescript
// apps/web/src/hooks/use-notification-shortcuts.ts
import { useEffect, useRef, useCallback } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import type { GroupedNotification } from '@/lib/group-notifications';
import { toast } from 'sonner';

export function useNotificationShortcuts({
  groups,
  focusedIndex,
  setFocusedIndex,
  category,
  page,
  setPage,
  totalPages,
  markRead,
  markCategoryRead,
  refetch,
}: {
  groups: GroupedNotification[];
  focusedIndex: number;
  setFocusedIndex: (fn: (i: number) => number) => void;
  category: string;
  page: number;
  setPage: (fn: (p: number) => number) => void;
  totalPages: number;
  markRead: (ids: string[]) => Promise<void>;
  markCategoryRead: (cat: string) => Promise<void>;
  refetch: () => void;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const groupsRef = useRef(groups);
  groupsRef.current = groups;
  const focusedRef = useRef(focusedIndex);
  focusedRef.current = focusedIndex;

  useEffect(() => {
    if (!pathname.startsWith('/notifications')) return;

    const handler = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      const g = groupsRef.current;
      const fi = focusedRef.current;

      switch (e.key) {
        case 'j':
          e.preventDefault();
          e.stopImmediatePropagation();
          if (fi >= g.length - 1 && page < totalPages - 1) {
            setPage((p) => p + 1);
            setFocusedIndex(() => 0);
          } else {
            setFocusedIndex((i) => Math.min(i + 1, g.length - 1));
          }
          break;
        case 'k':
          e.preventDefault();
          e.stopImmediatePropagation();
          setFocusedIndex((i) => Math.max(i - 1, 0));
          break;
        case 'r':
          if (!e.shiftKey && fi >= 0 && fi < g.length) {
            e.preventDefault();
            e.stopImmediatePropagation();
            const group = g[fi];
            if (group.hasUnread) {
              const ids = group.items.map((n) => n.id);
              markRead(ids).catch(() => toast.error('Could not mark as read. Try again.'));
            }
          }
          break;
        case 'R':
          if (e.shiftKey && category !== 'all') {
            e.preventDefault();
            e.stopImmediatePropagation();
            markCategoryRead(category)
              .then(() => refetch())
              .catch(() => toast.error('Could not mark category as read. Try again.'));
          }
          break;
        case 'Enter':
          if (fi >= 0 && fi < g.length) {
            e.preventDefault();
            e.stopImmediatePropagation();
            const url = g[fi].latest.actionUrl;
            if (url) router.push(url);
          }
          break;
        case 'n':
          if (page < totalPages - 1) {
            e.preventDefault();
            e.stopImmediatePropagation();
            setPage((p) => p + 1);
            setFocusedIndex(() => 0);
          }
          break;
        case 'p':
          if (page > 0) {
            e.preventDefault();
            e.stopImmediatePropagation();
            setPage((p) => p - 1);
            setFocusedIndex(() => 0);
          }
          break;
      }
    };

    document.addEventListener('keydown', handler);
    return () => document.removeEventListener('keydown', handler);
  }, [pathname, category, page, totalPages, markRead, markCategoryRead, refetch, router, setFocusedIndex, setPage]);
}
```

**Key design decisions**:
- Uses `e.stopImmediatePropagation()` to prevent the global `g+r` (go to rules) chord from firing when `r` is pressed for "mark as read"
- Uses `useRef` for `groups` and `focusedIndex` to keep the effect dependency array stable — avoids excessive listener churn on every render
- Pathname guard ensures shortcuts only fire on `/notifications`
- Error handling on `markRead` and `markCategoryRead` — shows toast on failure instead of silently swallowing
- `j` on last item auto-advances to next page; `n`/`p` for explicit page navigation

**Reset focusedIndex on page change** to prevent stale index:
```typescript
useEffect(() => {
  setFocusedIndex(() => 0);
}, [page]);
```

Visually indicate the focused item with a smooth ring transition:
```tsx
<div
  className={cn(
    'group relative transition-shadow duration-100',
    focusedIndex === globalIndex && 'ring-2 ring-accent/50 rounded-lg',
  )}
  tabIndex={0}
>
```

Add a keyboard hint at the bottom of the notifications list:
```tsx
<div className="flex justify-center py-3">
  <button
    className="text-xs text-content-tertiary hover:text-content-secondary transition-colors"
    onClick={() => setShowShortcuts((v) => !v)}
  >
    ? Keyboard shortcuts
  </button>
</div>

{showShortcuts && (
  <div className="flex justify-center gap-6 pb-3 text-xs text-content-tertiary">
    <span><kbd className="px-1.5 py-0.5 rounded border border-edge bg-surface-secondary text-[10px]">j</kbd> / <kbd className="px-1.5 py-0.5 rounded border border-edge bg-surface-secondary text-[10px]">k</kbd> Navigate</span>
    <span><kbd className="px-1.5 py-0.5 rounded border border-edge bg-surface-secondary text-[10px]">r</kbd> Mark read</span>
    <span><kbd className="px-1.5 py-0.5 rounded border border-edge bg-surface-secondary text-[10px]">Enter</kbd> Open</span>
  </div>
)}
```

#### 4. Category-level mark-as-read
**File**: `apps/api/src/modules/notifications/notifications.controller.ts`
**Changes**: Add a new endpoint for marking all in a category as read.

```typescript
@Post('mark-category-read')
async markCategoryRead(
  @Req() req: AuthenticatedRequest,
  @Body() body: { category: string },
) {
  if (!body.category || typeof body.category !== 'string') {
    throw new AppException({
      code: 'VALIDATION_FAILED',
      message: 'category is required',
      status: HttpStatus.BAD_REQUEST,
      recoverable: true,
    });
  }
  return this.notificationsService.markCategoryRead(
    req.user.userId,
    req.user.orgId,
    body.category,
  );
}
```

**File**: `apps/api/src/modules/notifications/notifications.service.ts`
**Changes**: Add `markCategoryRead` method.

```typescript
async markCategoryRead(
  userId: string,
  orgId: string,
  category: string,
): Promise<{ updated: number }> {
  const db = getDb();
  const result = await db
    .update(notifications)
    .set({ readAt: new Date() })
    .where(
      and(
        eq(notifications.userId, userId),
        eq(notifications.orgId, orgId),
        eq(notifications.category, category),
        isNull(notifications.readAt),
      ),
    );
  return { updated: result.rowCount ?? 0 };
}
```

**File**: `apps/web/src/lib/api-client.ts`
**Changes**: Add client method.

```typescript
markCategoryRead: (category: string) =>
  request<{ updated: number }>('/api/notifications/mark-category-read', {
    method: 'POST',
    body: JSON.stringify({ category }),
  }),
```

**File**: `apps/web/src/app/(dashboard)/notifications/page.tsx`
**Changes**: Add an action button next to the category filter chips. When the active filter is a specific category, show a "Mark all [category] as read" button with undo support (matching the existing "Mark all as read" pattern which uses undo).

```tsx
{category !== 'all' && (
  <Button
    variant="ghost"
    size="sm"
    className="text-xs text-content-tertiary"
    onClick={async () => {
      const catLabel = CATEGORIES.find((c) => c.id === category)?.label ?? category;
      try {
        const { updated } = await apiClient.markCategoryRead(category);
        refetch();
        if (updated > 0) {
          toast.success(`${updated} ${catLabel} notifications marked as read`);
        }
      } catch {
        toast.error(`Could not mark ${catLabel} as read. Try again.`);
      }
    }}
  >
    Mark all {CATEGORIES.find((c) => c.id === category)?.label} as read
  </Button>
)}
```

#### 5. Keyboard shortcut for category mark-as-read (Shift+R)
Already included in the `useNotificationShortcuts` hook from step 3. The hook handles `Shift+R` with error handling and toast on failure.

#### 6. Keyboard shortcuts discoverability
Place the shortcut hint in the **page header area** (next to the "Mark all read" button), not at the bottom of the list where users would never see it. Show a one-time tooltip on first visit.

```tsx
// In the header actions area
<div className="flex items-center gap-2">
  {/* existing Mark all read button */}
  <button
    className="flex items-center gap-1 px-2 py-1 rounded-md text-xs text-content-tertiary hover:text-content-secondary hover:bg-surface-secondary transition-colors"
    onClick={() => setShowShortcuts((v) => !v)}
    aria-label="Show keyboard shortcuts"
  >
    <kbd className="px-1 py-0.5 rounded border border-edge bg-surface-secondary text-[10px] font-mono">?</kbd>
  </button>
</div>

{/* Shortcut panel — shown when toggled OR on first visit */}
{/* Use state initialized in useEffect to avoid SSR hydration mismatch with localStorage */}
```typescript
const [shortcutsSeen, setShortcutsSeen] = useState(true); // default true to avoid flash
useEffect(() => {
  setShortcutsSeen(!!localStorage.getItem('tinyops:notification-shortcuts-seen'));
}, []);
```

```tsx
{(showShortcuts || !shortcutsSeen) && (
  <div className="flex flex-wrap gap-4 px-5 py-2 bg-surface-secondary/50 border-b border-edge text-xs text-content-tertiary">
    <span><kbd className="kbd">j</kbd>/<kbd className="kbd">k</kbd> Navigate</span>
    <span><kbd className="kbd">r</kbd> Mark read</span>
    <span><kbd className="kbd">⇧R</kbd> Mark category read</span>
    <span><kbd className="kbd">Enter</kbd> Open</span>
    <span><kbd className="kbd">n</kbd>/<kbd className="kbd">p</kbd> Next/prev page</span>
    {!shortcutsSeen && (
      <button
        className="text-accent hover:underline ml-auto"
        onClick={() => {
          localStorage.setItem('tinyops:notification-shortcuts-seen', '1');
          setShortcutsSeen(true);
          setShowShortcuts(false);
        }}
      >
        Got it
      </button>
    )}
  </div>
)}
```

**Note on `x` shortcut**: The original UX review suggested `x` for expand/collapse groups. This is deferred because the current notification grouping always renders all items within a group — there is no expand/collapse interaction in the current UI.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `notifications.service.spec.ts`:
  - `markCategoryRead` updates only unread notifications in the specified category
  - Returns correct `updated` count
- `notifications.controller.spec.ts`:
  - `POST /mark-category-read` validates category parameter
  - Returns 400 for missing category
- `use-notification-shortcuts.spec.ts`:
  - `j` increments focusedIndex, capped at list length
  - `k` decrements focusedIndex, capped at 0
  - `r` calls markRead with correct IDs; shows toast on failure
  - `Shift+R` calls markCategoryRead; shows toast on failure
  - `Enter` navigates to actionUrl
  - `n`/`p` change page
  - `j` on last item auto-advances to next page
  - Shortcuts do not fire when input/textarea is focused
  - `stopImmediatePropagation` prevents global shortcut interference

#### Integration Tests:
- Keyboard navigation: Verify j/k moves focus, r marks read, Enter navigates
- Category mark-as-read: Mark a category, verify only that category's unread count changes
- Category mark-as-read: Verify undo toast appears with count

### Success Criteria:

#### Automated Verification:
- [ ] Unit tests pass
- [ ] Type checking passes
- [ ] Linting passes

#### Manual Verification:
- [ ] Page transitions use crossfade with `timing.micro` easing (no full skeleton between pages)
- [ ] `prefers-reduced-motion` disables crossfade animation
- [ ] Unread badge shows "99+" for counts over 99; stat card shows "999+"
- [ ] j/k navigates notification list with visible focus ring (`ring-accent/50` with 100ms transition)
- [ ] Focus ring contrast passes 3:1 ratio against card background
- [ ] r marks focused notification as read; shows toast on failure
- [ ] Enter navigates to notification action URL
- [ ] Shift+R marks all in current category as read; shows undo toast with count
- [ ] n/p navigates to next/previous page; j on last item auto-advances
- [ ] focusedIndex resets to 0 on page change
- [ ] Keyboard shortcuts hint visible in header area on first visit (with "Got it" dismiss)
- [ ] `?` button in header toggles shortcut panel on subsequent visits
- [ ] `r` shortcut does NOT trigger global `g+r` navigation (stopImmediatePropagation works)
- [ ] Category mark-as-read button appears when filtering by category
- [ ] Category mark-as-read shows toast on error (not silent failure)
- [ ] Keyboard shortcuts do not fire when typing in search/input fields

---

## Phase 6: Cross-Cutting Improvements — Loading Taxonomy, AbortController, Accessibility

### Overview
Apply consistent loading patterns across all modified pages, add request cancellation, and fix accessibility gaps identified in the UX review.

### Implementation:

#### 1. AbortController consolidation
AbortController has already been integrated into the specific phases where it's needed:
- **Rules page**: Phase 3, Step 5 — `deliveryAbortRef` in `fetchDeliveries` function with cleanup on unmount
- **Analytics page**: Phase 4, Step 1 — `abortRef` in `fetchData` callback with cleanup on unmount

Both use the consistent pattern `e.name === 'AbortError'` for abort detection (simpler form, handles both `DOMException` and fetch library abort errors). No additional AbortController work needed in this phase.

The API client methods updated in earlier phases:
- `getRuleDeliveriesBatch(ruleIds, signal?)` — Phase 3, Step 3
- `getDashboardAnalytics(period, repo, signal?)` — update the existing method to accept optional `AbortSignal`

#### 3. aria-busy on loading containers
**File**: `apps/web/src/app/(dashboard)/rules/page.tsx`
**Changes**: Add `aria-busy` to the table container:

```tsx
<div role="table" aria-busy={loading || deliveriesLoading}>
```

**File**: `apps/web/src/app/(dashboard)/dashboard/analytics/page.tsx`
**Changes**: Add `aria-busy` to the stats container:

```tsx
<div aria-busy={initialLoading || updating}>
```

**File**: `apps/web/src/app/(dashboard)/notifications/page.tsx`
**Changes**: Add `aria-busy` to the notification list:

```tsx
<div role="feed" aria-busy={loading}>
```

#### 4. aria-live for async data updates
**File**: `apps/web/src/app/(dashboard)/rules/page.tsx`
**Changes**: Add an aria-live region that announces delivery data updates:

```tsx
<div className="sr-only" aria-live="polite" aria-atomic="true">
  {!deliveriesLoading && !deliveriesFailed && 'Webhook delivery data loaded'}
</div>
```

**File**: `apps/web/src/app/(dashboard)/notifications/page.tsx`
**Changes**: Announce unread count updates:

```tsx
<div className="sr-only" aria-live="polite" aria-atomic="true">
  {unreadCount} unread notifications
</div>
```

#### 5. Focus management after pagination
**File**: `apps/web/src/app/(dashboard)/notifications/page.tsx`
**Changes**: After page change, move focus to the first notification item.

```typescript
const listRef = useRef<HTMLDivElement>(null);

// After setPage:
useEffect(() => {
  const firstItem = listRef.current?.querySelector('[data-notification]');
  if (firstItem instanceof HTMLElement) {
    firstItem.focus({ preventScroll: false });
  }
}, [page]);
```

Add `data-notification` attribute to each notification row and `tabIndex={0}`.

#### 6. prefers-reduced-motion for new animations
All new CSS animations use **shared utility class names** (not Tailwind arbitrary values) as the override target. This decouples the CSS selector from Tailwind class generation, preventing silent breakage if animation timing changes.

The reduced-motion overrides have been specified inline with each animation in earlier phases:
- **`.data-pulse`** (Phase 4, Step 5): `animation: none; border-color: hsl(var(--accent) / 0.3); transition: border-color 200ms;`
- **`.animate-progress-slide`** (Phase 4, Step 2): `animation: none; width: 100%; opacity: 0.3;`

For **framer-motion** animations (crossfade, stagger reveal), the codebase uses `useReducedMotion` explicitly in some components but not universally. Add an explicit check in the notifications page:
```typescript
const reducedMotion = useReducedMotion();
// Pass to AnimatePresence transition:
transition={reducedMotion ? { duration: 0 } : timing.micro}
```

The existing `globals.css:294-300` block already disables `.animate-pulse` and `.animate-shimmer` under reduced motion. No additional global CSS needed.

#### 7. Loading patterns documentation
**File**: `apps/web/src/lib/loading-patterns.ts` (new file)
**Changes**: Codify the three loading tiers as a reference for future development. This is a documentation file, not runtime code.

```typescript
/**
 * Loading Pattern Taxonomy
 *
 * Tier 1 — Silent: Background refresh, polling, revalidation.
 *   Pattern: Spinning refresh icon only, no skeleton. Duration <1s expected.
 *   Example: Analytics 60s poll, notification unread count poll.
 *
 * Tier 2 — Inline: Secondary data, period changes, cell-level updates.
 *   Pattern: Per-cell/per-widget shimmer OR stale-while-revalidate (old data at 60% opacity).
 *   Duration 1-3s expected.
 *   Example: Webhook delivery batch, analytics period switch.
 *
 * Tier 3 — Structural: First load, no cache available.
 *   Pattern: Full skeleton matching final layout. Duration 2-5s expected.
 *   Example: Initial rules page load, initial analytics load.
 *
 * Rule: Never use Tier 3 for what should be Tier 1 or 2.
 * Anti-pattern: Wiping visible data on a background refresh or period change.
 */
export type LoadingTier = 'silent' | 'inline' | 'structural';
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `timeout-skeleton.spec.tsx`: Verify `aria-busy` toggles correctly between stages

#### Integration Tests:
- Rules page: Verify AbortController cancels on unmount (mock fetch, navigate away, assert abort called)
- Analytics page: Verify period switch aborts previous request

### Success Criteria:

#### Automated Verification:
- [ ] Type checking passes
- [ ] Linting passes
- [ ] All existing tests pass (no regressions)

#### Manual Verification:
- [ ] Navigating away from rules page cancels in-flight delivery request (verify in Network tab: status "canceled")
- [ ] Switching analytics period cancels previous request
- [ ] Screen reader announces "Webhook delivery data loaded" when deliveries finish loading
- [ ] Screen reader announces unread count updates
- [ ] After pagination, focus moves to first notification
- [ ] All animations disabled with `prefers-reduced-motion: reduce` system setting
- [ ] `aria-busy` attributes toggle correctly during loading states

---

## Performance Considerations

| Change | Expected Impact |
|--------|----------------|
| Notifications compound index | Digest query: ~10x faster for users with 1000+ notifications (index scan vs seq scan) |
| Executions compound index | Analytics failure query: ~5x faster for orgs with 50+ rules (eliminates post-scan status filter) |
| Digest LIMIT 240 | Memory: caps per-user allocation at ~240 rows instead of unbounded. Prevents OOM. |
| Batch delivery endpoint | Network: 1 request instead of N. Rules page load: ~200-300ms instead of 2-10s for 20+ webhook rules |
| sessionStorage cache | Perceived performance: instant on revisit within 60s TTL |
| Stale-while-revalidate | Perceived performance: no blank screen on period switch |
| AbortController | Network: cancels wasted requests on navigation/period change |

## Migration Notes

### Database Migration
- Both indexes use `CREATE INDEX CONCURRENTLY` — no table locks, zero downtime
- Migration must be run outside a transaction (CONCURRENTLY requirement). Verify the Drizzle migration runner handles `statement-breakpoint` for non-transactional DDL. If it wraps in `BEGIN/COMMIT`, run the indexes manually via `psql` or use a separate migration file (see Phase 1, Step 3 for details).
- Test locally first: `psql -f <migration_file>` against a local database before deploying
- Rollback: `DROP INDEX CONCURRENTLY idx_notifications_user_org_email_sent; DROP INDEX CONCURRENTLY idx_executions_org_status_started;`

### Schema Changes
- No schema changes beyond indexes (no new tables, no column additions)
- The `_digest_sent` marker notification is already used for tracking — no new tracking mechanism needed
- Redis keys added: `digest:fail:{userId}:{orgId}` with 7-day TTL — auto-cleanup, no migration

### API Changes
- New endpoint: `POST /api/rules/deliveries/batch` — additive, no breaking changes
- New endpoint: `GET /api/notifications/digest-status` — additive
- New endpoint: `POST /api/notifications/mark-category-read` — additive
- `TimeoutSkeleton` props extended with optional `message` and `suggestion` — backward compatible

## References

- Original issue: GitHub Issue #231
- Business review: `.context/reviews/issue-231-business-review.md`
- UX review: `.context/reviews/issue-231-ux-review.md`
- Consumer review: `.context/reviews/issue-231-consumer-review.md`
- Existing batch pattern: `apps/api/src/modules/policies/policies.controller.ts:186-209`
- Existing cache pattern: `apps/web/src/lib/scan-snapshot.ts:1-52`
- Existing AbortController pattern: `apps/web/src/components/onboarding/org-scan-reveal.tsx:52-145`
- Existing motion presets: `apps/web/src/components/ui/motion.tsx:1-111`
- Digest processor: `apps/api/src/modules/notifications/digest.processor.ts`
- Notifications schema: `packages/db/src/schema/notifications.ts`
- Executions schema: `packages/db/src/schema/executions.ts`
- Analytics service: `apps/api/src/modules/analytics/analytics.service.ts`
- Rules page: `apps/web/src/app/(dashboard)/rules/page.tsx`
- Analytics page: `apps/web/src/app/(dashboard)/dashboard/analytics/page.tsx`
- Notifications page: `apps/web/src/app/(dashboard)/notifications/page.tsx`
- Notification settings: `apps/web/src/components/settings/notifications-tab.tsx`
- Webhook deliveries service: `apps/api/src/modules/webhooks/webhook-deliveries.service.ts`
- API client: `apps/web/src/lib/api-client.ts`
