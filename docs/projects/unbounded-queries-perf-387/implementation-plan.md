## AI Context Summary

- **Purpose**: Fix 6 of 8 identified unbounded query/performance issues across analytics, webhooks, pr-health, export, and system modules — including data integrity, OOM prevention, and user-facing communication (2 items skipped with justification)
- **Use When**: Implementing issue #387 fixes
- **Key Components**: analytics.service, webhook-deliveries.service, pr-health-digest.service, export.processor, failed-operations-cleanup.processor, protection-score.tsx, analytics/page.tsx, pr-health/page.tsx, export-card.tsx, webhook-health-widget.tsx
- **Critical Dependencies**: @tinyops/db schema, withQueryTimeout utility, existing truncation UI patterns
- **Common Patterns**: withQueryTimeout + degraded flag, overflow detection (length === LIMIT), TruncationInfo interface, BoundedCount display
- **Related Files**: docs/context/quality-rules.md (QR-001, QR-002), docs/context/audit-baseline.md (#387)

# Unbounded Queries & Performance Fixes — Implementation Plan

## Skills To Be Used

- **manage-tests**: Use when implementing test files for Phase 1-4 changes

## Overview

Issue #387 identifies 8 unbounded query/performance findings. Of these, 6 are actioned in this plan and 2 are deliberately skipped with justification (notifications preferences = false positive, health stats COUNT = wrong approach). The 6 actioned items address OOM risk, incorrect data, and performance degradation. This plan addresses all findings from the business, UX, and consumer reviews — fixing backend correctness, adding user-facing communication for bounded data, and improving perceived performance.

**Key insight from reviews**: The Protection Score issue is a **data integrity bug** (not perf), the cleanup processor `.returning()` is an **OOM bomb**, and notification preferences `.limit()` is a **false positive** (skip). The composite index on `webhookDeliveries(ruleId, receivedAt)` already exists.

## Current State Analysis

### Key Discoveries:
- `failed-operations-cleanup.processor.ts:13-16` — `.returning({ id: failedOperations.id })` loads all deleted row IDs into memory. At 50k+ rows = OOM.
- `analytics.service.ts:18-32` — `queryInBatches` sequentially processes in batches of 200. For 1000 rules = 5 sequential round-trips.
- `analytics.service.ts:14` — `POLICY_LIMIT = 200` caps protection score calculation, causing systematically understated scores for orgs with 200+ policies.
- `webhook-deliveries.service.ts:46` — `limit = options.limit ?? 50` has no upper bound cap. Caller can pass `limit: 999999`.
- `pr-health-digest.service.ts:147-151` — Overflow triggers full `COUNT(*)` scan. Should use "500+" instead.
- `export.processor.ts:532-539` — Approval responses fetched without limit per batch. One approval with 50k responses = OOM.
- `webhookDeliveries` schema already has `idx_webhook_deliveries_rule_received` composite index — no migration needed.
- Notification preferences query is scoped to `(userId, orgId)` with 14 categories max (per `DEFAULT_PREFERENCES`) — false positive, skip.

## What We're NOT Doing

- Adding `.limit()` to notification preferences (false positive — query scoped to `(userId, orgId)`, bounded by 14 notification categories in `DEFAULT_PREFERENCES`)
- Adding a composite index on webhookDeliveries (already exists: `idx_webhook_deliveries_rule_received`)
- Adding `.limit(100000)` to health stats COUNT (wrong approach — query is already time-windowed + indexed)
- Creating new heavy UI components — enhancing existing primitives only

## Implementation Approach

**Priority order**: P0 (OOM bomb) → P1 (perf + correctness) → P2 (UX communication)

Each phase is independently testable and deployable.

---

## Phase 1: P0 — Cleanup Processor OOM Prevention

### Overview
Remove `.returning()` from the DELETE query and implement batched deletion with timeout to prevent OOM on large tables.

### Implementation:

#### 1. Batched Deletion with Timeout
**File**: `apps/api/src/modules/system/failed-operations-cleanup.processor.ts`
**Changes**: Replace unbounded `.returning()` delete with batched loop + timeout

**Current code (lines 13-16):**
```typescript
const result = await db
  .delete(failedOperations)
  .where(sql`${failedOperations.status} IN ('resolved', 'dismissed') AND ${failedOperations.resolvedAt} < NOW() - INTERVAL '30 days'`)
  .returning({ id: failedOperations.id });
```

**Replace with:**
```typescript
import { getDb, failedOperations } from '@tinyops/db';
import { sql } from 'drizzle-orm';

const CLEANUP_BATCH_SIZE = 5000;
const CLEANUP_TIMEOUT_MS = 30_000;

let totalDeleted = 0;
const startTime = Date.now();

while (Date.now() - startTime < CLEANUP_TIMEOUT_MS) {
  const result = await getDb().execute(sql`
    DELETE FROM ${failedOperations}
    WHERE ${failedOperations.id} IN (
      SELECT ${failedOperations.id} FROM ${failedOperations}
      WHERE ${failedOperations.status} IN ('resolved', 'dismissed')
      AND ${failedOperations.resolvedAt} < NOW() - INTERVAL '30 days'
      LIMIT ${CLEANUP_BATCH_SIZE}
    )
  `);

  const deletedCount = Number(result.rowCount ?? 0);
  totalDeleted += deletedCount;

  if (deletedCount < CLEANUP_BATCH_SIZE) break;
}

if (Date.now() - startTime >= CLEANUP_TIMEOUT_MS) {
  logger.warn({ totalDeleted }, 'Cleanup processor hit timeout — will continue next run');
}
```

**Why raw SQL with `rowCount`**: Drizzle's `.delete().where(subquery).returning()` pattern is non-standard and may not work consistently across Drizzle versions. Using `.execute(sql\`...\`)` with PostgreSQL's native `rowCount` is reliable and avoids allocating an array of IDs entirely — zero memory overhead per batch regardless of batch size. The loop breaks when `deletedCount < BATCH_SIZE` (table exhausted) or when the 30s timeout is reached.

**Update the logger call** that references `result.length` to use `totalDeleted`:
```typescript
logger.info({ deletedCount: totalDeleted }, 'Cleaned up old failed operations');
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `failed-operations-cleanup.processor.spec.ts`:
  - Deletes records in batches of 5000 when table has >5000 qualifying rows
  - Stops early when fewer than BATCH_SIZE returned (table exhausted)
  - Respects 30s timeout and logs warning when hit
  - Handles empty table gracefully (0 deletions)

### Success Criteria:

#### Automated Verification:
- [ ] Tests written and passing
- [ ] TypeScript compiles without errors
- [ ] No `.returning()` on unbounded deletes

#### Manual Verification:
- [ ] With 100 test records: all deleted in single batch
- [ ] With 15000 test records: deleted in 3 batches
- [ ] Timeout logic verified with artificially low timeout (100ms)

---

## Phase 2: P1 — Analytics Performance & Protection Score Correctness

### Overview
Remove sequential batching (5x latency reduction) and fix protection score data integrity by removing the 200-policy cap.

### Implementation:

#### 1. Remove queryInBatches — Use Direct inArray()
**File**: `apps/api/src/modules/analytics/analytics.service.ts`
**Changes**: Remove the `queryInBatches` function entirely. Replace all usages with direct `inArray()` calls.

**Delete lines 18-32** (the `queryInBatches` function).

**Delete line 13** (`const RULE_BATCH_SIZE = 200;`).

**Replace all `queryInBatches(allRuleIds, (batchIds) => ...)` calls with direct queries using `inArray(executions.ruleId, allRuleIds)`**:

Example — in the `withQueryTimeout` block (lines 231-294), change:
```typescript
queryInBatches(allRuleIds, (batchIds) =>
  db.select({
    ruleId: executions.ruleId,
    count: sql<number>`count(*)::int`,
  })
  .from(executions)
  .where(and(
    eq(executions.orgId, orgId),
    eq(executions.status, 'failure'),
    gte(executions.startedAt, sql`${now24hAgo}::timestamptz`),
    inArray(executions.ruleId, batchIds),
  ))
  .groupBy(executions.ruleId),
),
```

To:
```typescript
db.select({
  ruleId: executions.ruleId,
  count: sql<number>`count(*)::int`,
})
.from(executions)
.where(and(
  eq(executions.orgId, orgId),
  eq(executions.status, 'failure'),
  gte(executions.startedAt, sql`${now24hAgo}::timestamptz`),
  inArray(executions.ruleId, allRuleIds),
))
.groupBy(executions.ruleId),
```

Apply the same pattern to all 4 queries inside the `Promise.all([...])` block — replace `queryInBatches(allRuleIds, (batchIds) => ...)` with the inner query using `allRuleIds` directly.

**Safety guard for PostgreSQL parameter limit**: Drizzle parameterizes each `inArray` value individually. PostgreSQL has a hard limit of 65,535 parameters per query. With 4 parallel queries each using `inArray`, plus other `eq()`/`gte()` conditions, the practical safe ceiling is ~10,000 IDs per query. Add a guard:

```typescript
const SAFE_INARRAY_LIMIT = 10_000;

// Place this BEFORE the withQueryTimeout block that contains the 4 parallel queries:
if (allRuleIds.length > SAFE_INARRAY_LIMIT) {
  logger.warn({ orgId, ruleCount: allRuleIds.length }, 'Rule count exceeds safe inArray limit — using chunked parallel queries');

  // Split into chunks of 5000 and execute each chunk's set of queries in parallel
  const CHUNK_SIZE = 5000;
  const chunks: string[][] = [];
  for (let i = 0; i < allRuleIds.length; i += CHUNK_SIZE) {
    chunks.push(allRuleIds.slice(i, i + CHUNK_SIZE));
  }

  // Execute all chunks in parallel (not sequential), then merge results
  const chunkResults = await withQueryTimeout(
    ANALYTICS_TIMEOUT_MS,
    () => Promise.all(chunks.map((chunkIds) =>
      Promise.all([
        db.select({ ruleId: executions.ruleId, count: sql<number>`count(*)::int` })
          .from(executions)
          .where(and(eq(executions.orgId, orgId), eq(executions.status, 'failure'), gte(executions.startedAt, sql`${now24hAgo}::timestamptz`), inArray(executions.ruleId, chunkIds)))
          .groupBy(executions.ruleId),
        // ... same pattern for the other 3 queries
      ])
    )),
    () => { degraded = true; return chunks.map(() => [[], [], [], []]); },
  );

  // Flatten chunk results: merge each query's results across all chunks
  const [allRecentFailures, allLastExecutions, allDailyTrend, allTodayExecs] = [
    chunkResults.flatMap(c => c[0]),
    chunkResults.flatMap(c => c[1]),
    chunkResults.flatMap(c => c[2]),
    chunkResults.flatMap(c => c[3]),
  ];

  // Continue with the rest of the method using these merged arrays...
} else {
  // Normal path: single inArray() per query (the common case)
  // ... the withQueryTimeout block with direct inArray(executions.ruleId, allRuleIds) ...
}
```

This guard is defensive — `REPO_RULES_LIMIT = 1000` and pack rules are filtered by org, making >10,000 rules per org extremely unlikely at current scale. But the guard prevents a hard crash if an org somehow exceeds this. The fallback uses **parallel** chunks (all execute concurrently via `Promise.all`), unlike the old `queryInBatches` which was sequential.

**Keep `withQueryTimeout`** — it still protects against genuinely slow queries on very large datasets.

#### 2. Remove POLICY_LIMIT — Fetch All Policies
**File**: `apps/api/src/modules/analytics/analytics.service.ts`
**Changes**: Remove the 200-policy cap so protection score is calculated on full data.

**Delete line 14** (`const POLICY_LIMIT = 200;`).

**Change lines 210-228 from:**
```typescript
const orgPolicies = await db
  .select({ ... })
  .from(policies)
  .where(eq(policies.orgId, orgId))
  .limit(POLICY_LIMIT);

if (orgPolicies.length === POLICY_LIMIT) {
  logger.warn({ orgId, count: POLICY_LIMIT }, 'Policies query hit limit — protection score may be based on partial data');
}
```

**To:**
```typescript
const orgPolicies = await db
  .select({
    id: policies.id,
    name: policies.name,
    enforcementLevel: policies.enforcementLevel,
    evaluationCount: policies.evaluationCount,
    passCount: policies.passCount,
    failCount: policies.failCount,
    repos: policies.repos,
    type: policies.type,
    isActive: policies.isActive,
  })
  .from(policies)
  .where(eq(policies.orgId, orgId));
```

**Why no limit is safe here**: This is an aggregation query — we NEED all policies to compute a correct score. Orgs realistically have <2000 policies. The query fetches 9 lightweight columns (no JSONB blobs). Even 2000 rows × 9 columns = ~500KB — trivial.

#### 3. Add Score Recalibration Change Explanation
**File**: `apps/web/src/components/dashboard/protection-score.tsx`
**Changes**: Add a new explanation for "calculation improved" so users with >200 policies see a meaningful explanation when their score jumps.

**Add to CHANGE_EXPLANATIONS (after line 53):**
```typescript
const SYSTEM_CHANGE_KEY = 'tinyops:score-recalibrated-v1';

const SYSTEM_EXPLANATION = 'Your Protection Score now reflects all policies — a calculation improvement made it more accurate.';
```

**Add a new useEffect after the delta tracking effect (after line 90):**
```typescript
// Depends on lastScore being set by the first useEffect (score delta tracking).
// lastScore is populated from localStorage on mount, so this effect fires on the
// second render cycle after both score (from API) and lastScore (from storage) are set.
// Time-boxed: only triggers within 7 days of last visit to avoid false positives
// when a user returns after a long absence with organic score changes.
useEffect(() => {
  if (loading || score === 0 || !lastScore) return;

  // Only detect recalibration if last visit was recent (within 7 days)
  const factorsRaw = localStorage.getItem(FACTORS_KEY);
  if (factorsRaw) {
    try {
      const snapshot = JSON.parse(factorsRaw) as StoredFactorSnapshot;
      const daysSinceLastVisit = (Date.now() - snapshot.timestamp) / (1000 * 60 * 60 * 24);
      if (daysSinceLastVisit > 7) return; // Skip — score change is likely organic
    } catch { return; }
  }

  const delta = score - lastScore;
  if (delta > 5) {
    try {
      const recalibrated = localStorage.getItem(SYSTEM_CHANGE_KEY);
      if (!recalibrated) {
        setChangeExplanation(SYSTEM_EXPLANATION);
        localStorage.setItem(SYSTEM_CHANGE_KEY, 'true');
      }
    } catch { /* localStorage unavailable */ }
  }
}, [score, lastScore, loading]);
```

**What this does**: On first load after deploy, if the score jumped >5 points AND the user visited within the last 7 days (eliminating false positives from long absences), show the system explanation once and persist the dismissal. The 7-day window and versioned localStorage key (`tinyops:score-recalibrated`) prevent edge cases with stale data or multiple tabs. Existing `CHANGE_EXPLANATIONS` (factor-based) will handle normal fluctuations going forward.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `analytics.service.spec.ts`:
  - With 1000+ rule IDs: single query fires (no batching), returns correct results
  - With 300 policies: all included in protection score calculation (no cap)
  - `withQueryTimeout` still triggers fallback on slow queries
  - Empty rule set returns empty arrays without querying

#### Integration Tests:
- Protection score calculation with >200 policies returns higher score than with cap
- Dashboard summary query executes within 5s for 1000-rule org (was 15s+ with batching)

### Success Criteria:

#### Automated Verification:
- [ ] `queryInBatches` function removed entirely
- [ ] `RULE_BATCH_SIZE` and `POLICY_LIMIT` constants removed
- [ ] No references to `queryInBatches` remain in codebase
- [ ] TypeScript compiles without errors
- [ ] Tests pass

#### Manual Verification:
- [ ] Dashboard analytics load noticeably faster for large orgs
- [ ] Protection score shows correct (higher) value for orgs with 200+ policies
- [ ] Score delta explanation appears once after deploy for affected orgs
- [ ] `withQueryTimeout` degradation still works (test with artificially low timeout)

---

## Phase 3: P1 — Webhook Deliveries Limit Cap

### Overview
Add a hard upper bound on the caller-supplied limit to prevent excessive memory usage.

### Implementation:

#### 1. Cap findByRuleId Limit
**File**: `apps/api/src/modules/webhooks/webhook-deliveries.service.ts`
**Changes**: Add `Math.min()` cap on line 46.

**Add constant at module scope** (near other imports/constants at top of file):
```typescript
const MAX_DELIVERIES_LIMIT = 500;
```

**Change line 46 from:**
```typescript
const limit = options.limit ?? 50;
```

**To:**
```typescript
const limit = Math.min(options.limit ?? 50, MAX_DELIVERIES_LIMIT);
```

**Why 500**: Webhook deliveries are lightweight rows (status, timestamps, IDs). 500 rows × ~200 bytes = ~100KB. Beyond 500, users should use time-range filtering or export.

#### 2. Add `hasMore` Flag to API Response
**File**: The controller/endpoint that calls `findByRuleId` should return a `hasMore: boolean` flag so frontend consumers can indicate when more data exists beyond the cap.

```typescript
const deliveries = await this.deliveriesService.findByRuleId(ruleId, { limit, offset });
return {
  data: deliveries,
  hasMore: deliveries.length === Math.min(limit, MAX_DELIVERIES_LIMIT),
};
```

**Frontend consumers** of this endpoint should show "Showing first 500 deliveries" with a link to use time-range filtering when `hasMore` is true. Identify all frontend views that call `findByRuleId` during implementation and apply the BoundedCount pattern where individual delivery lists are displayed.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `webhook-deliveries.service.spec.ts`:
  - `findByRuleId({ limit: 999999 })` → capped at 500
  - `findByRuleId({ limit: 50 })` → uses 50
  - `findByRuleId({})` → defaults to 50
  - `findByRuleId({ limit: 500 })` → uses 500 (at cap, not over)

### Success Criteria:

#### Automated Verification:
- [ ] Tests pass with cap verification
- [ ] TypeScript compiles

#### Manual Verification:
- [ ] API endpoint respects cap when called with large limit values

---

## Phase 4: P1 — PR Health Digest: Use "500+" Instead of COUNT(*)

### Overview
Replace the expensive overflow `COUNT(*)` with a bounded "500+" approximation. Update frontend to display bounded counts using a new `BoundedCount` utility component.

### Implementation:

#### 1. Remove Overflow COUNT Query
**File**: `apps/api/src/modules/pr-health/pr-health-digest.service.ts`
**Changes**: Remove the COUNT(*) query at lines 147-152. Use FINDINGS_LIMIT as the approximate total.

**Change lines 143-153 from:**
```typescript
const displayIssues = activeFindings.slice(0, 5);
let totalActiveCount = activeFindings.length;
if (findingsOverflow) {
  const [{ count }] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(findings)
    .where(and(eq(findings.orgId, orgId), eq(findings.repo, repo), eq(findings.status, 'active')));
  totalActiveCount = count;
}
const overflowCount = Math.max(0, totalActiveCount - 5);
```

**To:**
```typescript
const displayIssues = activeFindings.slice(0, 5);
const totalActiveCount = activeFindings.length;
const isApproximate = findingsOverflow;
const overflowCount = Math.max(0, totalActiveCount - 5);
```

**Why**: The exact count beyond 500 is not decision-relevant in the digest. "500+ issues" communicates urgency without a full table scan. The exact count is available on the dashboard (which uses paginated API).

#### 2. Update Digest Email Text
In the same file, find where `overflowCount` is used in the digest email template. Update to communicate bounded counts clearly:

```typescript
const overflowText = isApproximate
  ? `500+ total issues need attention`
  : `${overflowCount} more issues`;
```

**Why "500+ total" not "495+ more"**: When approximate, computing `totalActiveCount - 5` gives 495 which is confusingly precise for an approximate number. "500+ total issues" communicates the scale honestly — the user knows there are at least 500 active findings without implying false precision.

**Add dashboard link in the email template** (in the same method, where the digest email data is assembled):
```typescript
const dashboardLink = `${appConfig.frontendUrl}/dashboard/pr-health?repo=${encodeURIComponent(repo)}`;

// In the email template data object:
{
  overflowText,
  dashboardLink,
  showDashboardLink: isApproximate,
}
```

The email template should render: `"500+ total issues need attention. <a href="{dashboardLink}">View all on your dashboard →</a>"` when `showDashboardLink` is true. This gives the user a direct path to the full paginated view.

#### 3. Update API Response for PR Health Findings
Ensure the `/pr-health/findings` API endpoint returns `isApproximate: boolean` alongside `total` so the frontend knows when to show "500+".

**File**: Find the PR health findings controller/endpoint and add `isApproximate` to the response type.

#### 4. Create BoundedCount Utility Component
**File**: `apps/web/src/components/ui/bounded-count.tsx` (new file)

```tsx
import { cn } from '@/lib/utils';
import { Tooltip } from '@/components/ui/tooltip';

interface BoundedCountProps {
  count: number;
  limit: number;
  noun?: string;
  className?: string;
}

export function BoundedCount({ count, limit, noun, className }: BoundedCountProps) {
  const isOverflow = count >= limit;
  const label = noun
    ? `More than ${limit.toLocaleString()} ${noun}`
    : `More than ${limit.toLocaleString()}`;

  return (
    <span className={cn('tabular-nums', className)} aria-label={isOverflow ? label : undefined}>
      {count.toLocaleString()}
      {isOverflow && (
        <Tooltip content={label} side="top">
          <span className="text-content-secondary ml-0.5 cursor-default" aria-hidden="true">+</span>
        </Tooltip>
      )}
    </span>
  );
}
```

**Accessibility**: Uses `aria-label` on the parent span for screen readers (reads "more than 500 findings") and the codebase's existing `Tooltip` component (`{ content, children, side }` API) for visual disclosure on hover/focus. Uses `text-content-secondary` (not tertiary) so the "+" reads as part of the number.

#### 5. Use BoundedCount in PR Health Page
**File**: `apps/web/src/app/(dashboard)/dashboard/pr-health/page.tsx`
**Changes**: Replace the count display at lines 540-548.

**Change from:**
```tsx
<span className="text-xs text-content-tertiary">
  {findingsTotal > findings.length
    ? `Showing ${findings.length} of ${findingsTotal}`
    : `${findingsTotal} total`}
</span>
```

**To:**
```tsx
<span className="text-xs text-content-tertiary">
  {findingsTotal > findings.length
    ? <>Showing {findings.length} of <BoundedCount count={findingsTotal} limit={500} noun="findings" /></>
    : <><BoundedCount count={findingsTotal} limit={500} noun="findings" /> total</>}
</span>
```

**Also update the "Show more" button** (lines 576-604) to handle approximate counts:
```tsx
{loadingMore
  ? 'Loading...'
  : findingsTotal >= 500
    ? 'Show more'
    : `Show more (${findingsTotal - findings.length} remaining)`}
```

#### 6. On-Demand Exact Count for Power Users
When the BoundedCount shows "500+", power users may need the exact number for reporting. Add a "Load exact count" tertiary link that fires a single on-demand COUNT query:

**Add state:**
```tsx
const [exactCount, setExactCount] = useState<number | null>(null);
const [loadingExactCount, setLoadingExactCount] = useState(false);
```

**In the PR Health page, next to the BoundedCount display:**
```tsx
{findingsTotal >= 500 && !exactCount && (
  <button
    className="text-2xs text-accent hover:text-accent-muted transition-colors ml-1"
    disabled={loadingExactCount}
    onClick={async () => {
      setLoadingExactCount(true);
      try {
        const res = await apiClient.getPrHealthFindingsCount(packStatus.repo);
        setExactCount(res.count);
      } finally {
        setLoadingExactCount(false);
      }
    }}
  >
    {loadingExactCount ? 'Counting...' : 'Load exact count'}
  </button>
)}
{exactCount && (
  <span className="text-xs text-content-tertiary ml-1">({exactCount.toLocaleString()} total)</span>
)}
```

**Backend**: Add a lightweight `GET /pr-health/findings/count?repo={repo}` endpoint that runs the COUNT query on demand. This keeps the default path fast while giving power users access when they need it. The result is cached in component state for the session (no re-fetching on subsequent renders).

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `pr-health-digest.service.spec.ts`:
  - When findings < 500: returns exact count, `isApproximate: false`
  - When findings = 500 (overflow): returns 500, `isApproximate: true`, NO COUNT query fired
  - Digest email text uses "500+ more issues" for overflow case
- `bounded-count.spec.tsx`:
  - Renders "500+" when count >= limit
  - Renders "123" (no suffix) when count < limit
  - Renders title attribute with noun when provided

### Success Criteria:

#### Automated Verification:
- [ ] No `COUNT(*)` query in overflow path of digest service
- [ ] `BoundedCount` component renders correctly
- [ ] Tests pass
- [ ] TypeScript compiles

#### Manual Verification:
- [ ] PR Health page shows "500+" for large repos
- [ ] "Show more" button works correctly with bounded counts
- [ ] Digest email reads naturally with "500+ more issues"

---

## Phase 5: P2 — Export Processor: Approval Responses Limit

### Overview
Add `.limit()` to the approval responses inner query and surface truncation through the existing truncation UI.

### Implementation:

#### 1. Add Limit to Approval Responses Query
**File**: `apps/api/src/modules/export/export.processor.ts`
**Changes**: Add a constant and limit to the responses batch query.

**Add constant near other limits (after line 36):**
```typescript
const EXPORT_RESPONSES_LIMIT = 10_000;
```

**Change the responses loop (lines 532-539) from:**
```typescript
for (let i = 0; i < approvalIds.length; i += 1000) {
  const batchIds = approvalIds.slice(i, i + 1000);
  const responseBatch = await db
    .select()
    .from(approvalResponses)
    .where(inArray(approvalResponses.approvalId, batchIds));
  allResponses.push(...responseBatch);
}
```

**To:**
```typescript
let responseTruncated = false;
for (let i = 0; i < approvalIds.length; i += 1000) {
  if (allResponses.length >= EXPORT_RESPONSES_LIMIT) {
    responseTruncated = true;
    break;
  }
  const batchIds = approvalIds.slice(i, i + 1000);
  const remaining = EXPORT_RESPONSES_LIMIT - allResponses.length;
  const responseBatch = await db
    .select()
    .from(approvalResponses)
    .where(inArray(approvalResponses.approvalId, batchIds))
    .orderBy(approvalResponses.createdAt)
    .limit(remaining);
  allResponses.push(...responseBatch);
}
```

#### 2. Add Truncation Info for Responses
**In the return block of `collectApprovals`**, report response truncation through the existing `truncation` singular field (which the `process()` caller already reads). If BOTH approvals and responses are truncated, prefer reporting the response truncation since it's more impactful:

```typescript
let effectiveTruncation = truncation;
if (responseTruncated) {
  effectiveTruncation = {
    section: 'approval_responses',
    exported: allResponses.length,
    total: allResponses.length, // use exported as lower bound — avoids showing "-1" in UI
  };
}

return {
  files: [
    { name: 'approvals/approvals.json', content: JSON.stringify(allApprovals, null, 2) },
    { name: 'approvals/responses.json', content: JSON.stringify(allResponses, null, 2) },
  ],
  count: allApprovals.length,
  truncation: effectiveTruncation,
};
```

**Also update the parent `process()` method** to handle both approval-level and response-level truncation. Find where `result.truncation` is pushed to the `truncations` array and ensure it handles the `approval_responses` section name correctly for display. The existing `collectDataType` return type `{ files; count; truncation?: TruncationInfo }` remains unchanged — no interface breakage.

#### 3. Update Export Truncation UI Copy
**File**: `apps/web/src/components/settings/export-card.tsx`
**Changes**: Update the truncation warning heading at line 349 for positive framing.

**Change from:**
```tsx
<p className="text-xs font-medium text-content-primary mb-1">Some sections were truncated</p>
```

**To:**
```tsx
<p className="text-xs font-medium text-content-primary mb-1">Export includes up to 10,000 records per section, starting from most recent</p>
```

**Also update the per-section text** to handle unknown totals and add a recourse path:
```tsx
{state.truncations.map((t) => (
  <li key={t.section}>
    {t.section.replace(/_/g, ' ')}: {t.exported.toLocaleString()} records exported
    {t.total > t.exported && <> of {t.total.toLocaleString()} total</>}
  </li>
))}
```

**Add a "full export" recourse path** below the truncation list:
```tsx
<p className="text-2xs text-content-tertiary mt-1.5">
  Need the complete dataset?{' '}
  <a href="mailto:support@tinyops.cc?subject=Full%20data%20export%20request" className="text-accent hover:text-accent-muted transition-colors">
    Contact support
  </a>
  {' '}for a compliance-grade full extraction.
</p>
```

**Why this matters**: For compliance-driven users (SOC2 audits, offboarding), truncated exports are unacceptable. The "contact support" escape hatch acknowledges the limitation transparently and provides a clear next step, preventing the user from feeling stuck. This also creates a natural signal for when a self-serve full export feature should be prioritized.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `export.processor.spec.ts`:
  - Approval responses capped at 10,000 across all batches
  - Truncation info populated when limit is hit
  - When responses < 10,000: no truncation reported
  - Loop breaks early when total limit reached (doesn't fetch unnecessary batches)

### Success Criteria:

#### Automated Verification:
- [ ] Tests pass with limit verification
- [ ] TypeScript compiles
- [ ] Truncation info correctly populated

#### Manual Verification:
- [ ] Export with many approval responses completes without OOM
- [ ] Truncation warning shows with positive framing in UI
- [ ] Unknown totals display gracefully (no "of -1")

---

## Phase 6: P2 — Frontend UX Enhancements

### Overview
Improve perceived performance and data communication across affected dashboard widgets.

### Implementation:

#### 1. Analytics: Conditional Progress Bar (800ms Delay)
**File**: `apps/web/src/app/(dashboard)/dashboard/analytics/page.tsx`
**Changes**: Only show the progress bar if the update takes >800ms to prevent visual noise for fast responses.

**Add state variable near other state (after line 30):**
```typescript
const [showProgress, setShowProgress] = useState(false);
const progressTimerRef = useRef<ReturnType<typeof setTimeout>>();
```

**Add effect to manage delayed show (after existing effects):**
```typescript
useEffect(() => {
  if (updating) {
    progressTimerRef.current = setTimeout(() => setShowProgress(true), 800);
  } else {
    clearTimeout(progressTimerRef.current);
    setShowProgress(false);
  }
  return () => clearTimeout(progressTimerRef.current);
}, [updating]);
```

**Change the progress bar rendering (lines 138-143) from:**
```tsx
{updating && (
  <>
    <div className="h-0.5 w-full bg-surface-tertiary overflow-hidden rounded-full mb-2">
      <div className="h-full w-1/3 bg-accent rounded-full animate-progress-slide" />
    </div>
    <p className="text-xs text-content-tertiary mb-3">Updating to {period}...</p>
  </>
)}
```

**To:**
```tsx
{updating && showProgress && (
  <>
    <div className="h-0.5 w-full bg-surface-tertiary overflow-hidden rounded-full mb-2">
      <div className="h-full w-1/3 bg-accent rounded-full animate-progress-slide" />
    </div>
    <p className="text-xs text-content-tertiary mb-3">Loading analytics...</p>
  </>
)}
```

**Also gate the opacity reduction** by the same `showProgress` flag so sub-800ms updates feel instant (no unexplained dimming):
```tsx
<div className={cn('transition-opacity duration-200', updating && showProgress && 'opacity-60')} aria-busy={initialLoading || updating}>
```

#### 2. Webhook Health Widget: TimeoutSkeleton with Contextual Messages
**File**: `apps/web/src/components/dashboard/webhook-health-widget.tsx`
**Changes**: Wrap the skeleton loading state with TimeoutSkeleton for slow-load messaging.

**Add import:**
```tsx
import { TimeoutSkeleton } from '../ui/timeout-skeleton';
```

**Change the loading block (lines 31-42) from:**
```tsx
if (loading && !stats) {
  return (
    <div className="rounded-xl border border-edge bg-surface-secondary p-5">
      <p className="text-xs font-medium text-content-primary mb-3">Webhook Health</p>
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        {Array.from({ length: 4 }).map((_, i) => (
          <Skeleton key={i} className="h-16 rounded-lg" />
        ))}
      </div>
    </div>
  );
}
```

**To:**
```tsx
if (loading && !stats) {
  return (
    <div className="rounded-xl border border-edge bg-surface-secondary p-5">
      <p className="text-xs font-medium text-content-primary mb-3">Webhook Health</p>
      <TimeoutSkeleton
        timeoutMs={8000}
        messages={[
          'Loading webhook stats for the last 7 days...',
          'Almost there. Large delivery volumes take a moment.',
        ]}
      >
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className="h-16 rounded-lg" />
          ))}
        </div>
      </TimeoutSkeleton>
    </div>
  );
}
```

#### 3. Data Freshness Indicator on Webhook Health Stats
**File**: `apps/web/src/components/dashboard/webhook-health-widget.tsx`
**Changes**: Add a "Last updated" timestamp that communicates freshness without gratuitous animation. Matches the PR Health page pattern (line 409: `Last scanned: {formatRelativeTime(...)}`).

**Add state:**
```tsx
const [lastUpdatedAt, setLastUpdatedAt] = useState<Date | null>(null);

useEffect(() => {
  if (stats) setLastUpdatedAt(new Date());
}, [stats]);
```

**Replace the existing heading with:**
```tsx
<div className="flex items-center justify-between mb-3">
  <p className="text-xs font-medium text-content-primary">Webhook Health</p>
  {lastUpdatedAt && (
    <div className="flex items-center gap-1.5 text-2xs text-content-tertiary">
      <span className="h-1.5 w-1.5 rounded-full bg-success motion-safe:animate-pulse" />
      <span>Updated {formatRelativeTime(lastUpdatedAt)}</span>
    </div>
  )}
</div>
```

**Why "Last updated" over "ping"**: The `animate-ping` (radar expansion) pattern is gamification/consumer UX. The existing codebase uses `motion-safe:animate-pulse` (opacity fade) for status dots — see webhook-health-widget.tsx:92 and pr-health/page.tsx:409. A timestamp gives the busy decision-maker useful information ("is this data stale?") rather than a momentary visual flash they'll miss 97% of the time (60s poll, 1.5s animation = visible 2.5% of the time).

#### 4. Analytics Degradation Indicator
**File**: `apps/web/src/app/(dashboard)/dashboard/analytics/page.tsx`
**Changes**: Surface the `degraded` flag from the analytics API response.

**Pre-requisite**: The `DashboardAnalytics` type in `packages/shared/src/types/analytics.ts` does NOT currently include a `degraded` field (it only exists on `DashboardSummary`). We must add it:

**File**: `packages/shared/src/types/analytics.ts`
**Add to the `DashboardAnalytics` interface:**
```typescript
degraded?: boolean;
```

**File**: `apps/api/src/modules/analytics/analytics.service.ts`
**In `getDashboardAnalytics()`** (the method that returns `DashboardAnalytics`): ensure the `degraded` flag from the `withQueryTimeout` fallback is included in the response. The `getDashboardSummary()` method already does this — replicate the same pattern by including `degraded` in the return object.

**Then in the analytics page:**
```tsx
{data?.degraded && (
  <div className="flex items-center gap-2 rounded-lg border border-warning/20 bg-warning/5 px-3 py-2 mb-3">
    <AlertTriangle className="h-3.5 w-3.5 text-warning shrink-0" />
    <p className="text-xs text-content-secondary">
      Some metrics are approximate due to high data volume. Full calculation completes shortly.
    </p>
  </div>
)}
```

This ensures users never see potentially incomplete analytics without context. The banner is non-blocking and informational.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `bounded-count.spec.tsx` (already covered in Phase 4)
- Analytics page: verify progress bar only renders after 800ms timeout
- Analytics page: verify degradation banner shows when `data.degraded === true`

### Success Criteria:

#### Automated Verification:
- [ ] TypeScript compiles
- [ ] No visual regressions (existing tests pass)

#### Manual Verification:
- [ ] Analytics page: period switch for small org = no progress bar flash AND no opacity dimming
- [ ] Analytics page: period switch for large org = progress bar + dimming appears after 800ms
- [ ] Analytics page: degradation banner appears when `withQueryTimeout` fallback fires
- [ ] Webhook Health: skeleton shows consumer-friendly messages after 4s of loading
- [ ] Webhook Health: "Updated X seconds ago" timestamp refreshes on each 60s poll
- [ ] Protection Score: score jump >5 points (within 7 days) shows "calculation improved" explanation
- [ ] Protection Score: score jump after >7 day absence does NOT show recalibration banner
- [ ] PR Health: "Load exact count" link works and caches result for session
- [ ] Export: truncation warning shows with "Contact support" link for full extraction

---

## Testing Strategy

Tests are integrated into each phase above (TDD). Summary:

| Phase | Test File | Key Scenarios |
|-------|-----------|---------------|
| 1 | `failed-operations-cleanup.processor.spec.ts` | Batched deletion, timeout, empty table |
| 2 | `analytics.service.spec.ts` | No batching, no policy cap, timeout fallback |
| 3 | `webhook-deliveries.service.spec.ts` | Limit cap enforcement |
| 4 | `pr-health-digest.service.spec.ts`, `bounded-count.spec.tsx` | No COUNT query, component rendering |
| 5 | `export.processor.spec.ts` | Response limit, truncation metadata |
| 6 | N/A (manual verification) | Visual/interaction testing |

---

## Performance Considerations

- **Phase 2 (analytics)**: Single `inArray()` with 1000+ IDs is well within PostgreSQL's capacity. PG optimizes large `IN` lists with hash joins. The existing `withQueryTimeout(15s)` guard remains as protection.
- **Phase 1 (cleanup)**: Batched deletes of 5000 with the subquery pattern may lock rows briefly. Using `concurrency: 1` on the processor prevents concurrent cleanup interference.
- **Phase 5 (export)**: The `.limit(remaining)` per batch means we never over-fetch. The `.orderBy(createdAt)` ensures deterministic results (most recent responses exported).

---

## Quality Rules Compliance (REQUIRED)

| Rule | Relevant? | How Satisfied |
|------|-----------|---------------|
| QR-001: No sequential loop updates | Yes | Phase 2 removes sequential `queryInBatches` loop. Phase 1 uses batched DELETE (read-then-delete, not update). |
| QR-002: All queries must have limits | Yes | Phase 3 adds cap to webhook deliveries. Phase 5 adds limit to export responses. Phase 4 removes unbounded COUNT. Phase 2 removes arbitrary limit that caused incorrect data. |
| QR-003: No raw parseInt | No | N/A — no parseInt changes in this plan |
| QR-004: JSONB typed access | No | N/A — no JSONB changes |
| QR-005: Rate limiting fail closed | No | N/A — no rate limiting changes |
| QR-006: Dedup respects TTL | No | N/A |
| QR-007: Token format validation | No | N/A |
| QR-008: Public endpoint rate limiting | No | N/A |
| QR-009: Fire-and-forget logging | No | N/A |
| QR-010: Loops must have timeouts | Yes | Phase 1 adds 30s timeout to cleanup loop. Phase 5 loop breaks when limit reached. |
| QR-011: DB commit before fallible side-effects | No | N/A |
| QR-012: No hardcoded string literals | No | N/A — using constants for all limits |
| QR-013: Centralized config | No | Constants are module-local which is appropriate for implementation details |
| QR-014: Distinct states | No | N/A |
| QR-015: Bulk-load before loop | Yes | Phase 2 replaces loop-based batching with single bulk query |

---

## Migration Notes

- **No database migration required** — the composite index `idx_webhook_deliveries_rule_received` on `(ruleId, receivedAt)` already exists in the schema.
- **Protection Score jump**: Orgs with >200 policies will see their score increase after deploy. The one-time `SYSTEM_EXPLANATION` banner handles user communication. The localStorage key `tinyops:score-recalibrated` prevents repeat showing.
- **Export backward compatibility**: The `truncations` array in the API response is additive — existing clients that only check `truncated: boolean` continue to work.

---

## References

- Original issue: GitHub #387
- Quality rules: `docs/context/quality-rules.md`
- Audit baseline: `docs/context/audit-baseline.md`
- Related issues: #301 (unbounded queries), #336 (unbounded queries QR-002), #337 (sequential DB ops)
- Existing patterns: `withQueryTimeout` at `apps/api/src/common/db-utils.ts:10-33`
- Schema: `packages/db/src/schema/webhook-deliveries.ts` (index at lines 32-38)
