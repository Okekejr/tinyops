## AI Context Summary

- **Purpose**: Add server-side pagination, SQL query optimizations, and a summary endpoint to the policies module
- **Use When**: Implementing issue #203 — policies list endpoints lack pagination
- **Key Components**: PoliciesService, PoliciesController, api-client.ts, policies/page.tsx, PolicyConstellation, onboarding-scan-flow.tsx, quick-start-flow.tsx
- **Critical Dependencies**: `PaginatedResponse<T>` from `@tinyops/shared`, existing pagination pattern from executions module
- **Common Patterns**: Offset-based pagination with `count(*)::int`, `PaginatedResponse<T>` envelope, debounced server-side search
- **Related Files**: `.context/issue-203-{business,ux,consumer}-review.md`

# Policies Pagination & Query Optimization — Implementation Plan

## Skills To Be Used

- **manage-tests**: Use when implementing test files in Phases 1-4 to ensure tests follow established standards

## Overview

Issue #203 identifies four unbounded queries in the policies module that degrade as organizations scale. This plan addresses all four with SQL-level fixes, adds a dedicated summary endpoint for aggregate metrics, converts the frontend from client-side to server-side pagination, and enhances the pagination UX with transition states and URL sync.

The approach preserves the existing premium UX (GSAP animations, keyboard shortcuts, bulk selection, PolicyConstellation) while moving the heavy lifting server-side.

## Current State Analysis

### Key Discoveries:

- `findAll()` (`policies.service.ts:73-80`) returns all policies with no `.limit()` clause
- `enforcePolicyLimit()` (`policies.service.ts:435-438`) fetches all rows just to count them
- `getAttentionCount()` (`policies.controller.ts:40-56`) loads all policies and loops in JS to count attention items
- `findByOrgAndRepo()` (`policies.service.ts:99-115`) loads all active policies then filters by repo in JS
- Frontend (`policies/page.tsx:122`) fetches all policies in one call, does client-side pagination (`PAGE_SIZE = 20`, line 32), filtering (lines 190-206), and metrics computation (lines 147-177)
- `PaginatedResponse<T>` already exists in `@tinyops/shared` (packages/shared/src/types/execution.ts:35-41)
- Executions module (`executions.service.ts:74-119`) has a proven pagination pattern: offset-based with `count(*)::int`, returns `{ data, total, page, pageSize, totalPages }`
- API client already imports `PaginatedResponse` type (api-client.ts:2)

## What We're NOT Doing

- Cursor-based pagination (offset-based is sufficient for max hundreds of policies)
- Virtual scrolling / infinite scroll (traditional pagination fits the task-oriented tool UX per Nielsen Norman)
- GIN index on `policies.repos` (can be added later as a migration when needed)
- Threshold-based hybrid (always paginate server-side for consistency; the overhead is negligible)
- Changes to policy detail page, creation flow, or template pages
- Cross-page "select all matching" (bulk selection is scoped to current page; Gmail-style "select all 47" is future work)
- Page size selector (fixed at 20; NNGroup recommends a single default for task-oriented tools)
- Real-time sync across browser tabs (future: SWR/React Query focus-refetch pattern)

## Edge Cases Handled

- **Stale bookmarks**: User navigates to `?page=999` — auto-corrects to last valid page
- **Empty page after deletion**: Delete policies on page 3 leaving 0 items — auto-corrects to page `min(current, totalPages)`
- **Policy created while on page 3**: `refreshList()` re-fetches current page; new policy appears on page 1 (creation navigates to page 1 via redirect in handler)
- **Filter reduces results below current page**: Filter/search change resets to page 1 (existing behavior preserved)
- **Concurrent creates exceeding limit**: `enforcePolicyLimit` uses COUNT at query time; PostgreSQL serialization handles the race (acceptable for current scale)
- **Bulk selection across pages**: Selections clear on page change to avoid phantom state

## Implementation Approach

Four phases, each independently shippable. Backend changes first (Phases 1-2), then frontend migration (Phase 3), then UX polish (Phase 4).

---

## Phase 1: Backend Query Optimizations (No API Contract Changes)

### Overview
Fix the three wasteful queries that don't require any API response shape changes: `enforcePolicyLimit()`, `getAttentionCount()`, and `findByOrgAndRepo()`.

### Implementation:

#### 1. Fix `enforcePolicyLimit()` — replace full row fetch with COUNT(*)

**File**: `apps/api/src/modules/policies/policies.service.ts`
**Changes**: Replace lines 435-438 with a COUNT query

```typescript
// Before (lines 435-438):
const existing = await db
  .select()
  .from(policies)
  .where(eq(policies.orgId, orgId));

if (existing.length >= limit) {

// After:
const [{ count }] = await db
  .select({ count: sql<number>`count(*)::int` })
  .from(policies)
  .where(eq(policies.orgId, orgId));

if (count >= limit) {
```

#### 2. Fix `getAttentionCount()` — push logic to SQL WHERE clause

**File**: `apps/api/src/modules/policies/policies.controller.ts`
**Changes**: Replace lines 40-56 with a SQL count query. Move the attention logic from JS to a SQL WHERE clause.

The current JS logic checks three conditions on each active policy:
- `hasCircuitBreaker`: `circuitBreakerTrippedAt` is within last 30 minutes
- `hasErrorRate`: `errorCount > 0 AND (evaluationCount + errorCount) >= 5 AND errorCount / (evaluationCount + errorCount) > 0.05`
- `hasHighFailRate`: `evaluationCount >= 5 AND failCount / evaluationCount > 0.2`

New implementation — add a `getAttentionCount()` method to `PoliciesService`:

```typescript
// In policies.service.ts — new method
async getAttentionCount(orgId: string): Promise<number> {
  const db = getDb();
  const [{ count }] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(policies)
    .where(
      and(
        eq(policies.orgId, orgId),
        eq(policies.isActive, true),
        this.attentionCondition(),
      ),
    );
  return count;
}
```

Extract the shared attention condition as a private helper (reused in Phase 2's `findAll` and `getSummary`):

```typescript
// In policies.service.ts — private helper
private attentionCondition() {
  return sql`(
    (${policies.circuitBreakerTrippedAt} IS NOT NULL
     AND ${policies.circuitBreakerTrippedAt} > NOW() - INTERVAL '30 minutes')
    OR (COALESCE(${policies.errorCount}, 0) > 0
        AND (COALESCE(${policies.evaluationCount}, 0) + COALESCE(${policies.errorCount}, 0)) >= 5
        AND COALESCE(${policies.errorCount}, 0)::float / (COALESCE(${policies.evaluationCount}, 0) + COALESCE(${policies.errorCount}, 0))::float > 0.05)
    OR (COALESCE(${policies.evaluationCount}, 0) >= 5
        AND COALESCE(${policies.failCount}, 0)::float / GREATEST(COALESCE(${policies.evaluationCount}, 0), 1)::float > 0.2)
  )`;
}
```

**Why COALESCE**: The schema defines `errorCount`, `failCount`, `evaluationCount` with `.default(0)` but columns can still be NULL for rows inserted before defaults were added or if explicitly set to null. The JS code uses `?? 0` (nullish coalescing); the SQL must use `COALESCE` to match.

Update the controller to call the service method:

```typescript
// In policies.controller.ts — replace lines 40-56
@Get('attention-count')
async getAttentionCount(@Req() req: AuthenticatedRequest) {
  const count = await this.policiesService.getAttentionCount(req.user.orgId);
  return { count };
}
```

#### 3. Fix `findByOrgAndRepo()` — JSONB containment query

**File**: `apps/api/src/modules/policies/policies.service.ts`
**Changes**: Replace lines 99-115. Use PostgreSQL JSONB `@>` operator instead of fetching all and filtering in JS.

```typescript
// Before (lines 99-115):
async findByOrgAndRepo(orgId: string, repo: string) {
  const db = getDb();
  const allPolicies = await db
    .select()
    .from(policies)
    .where(
      and(
        eq(policies.orgId, orgId),
        eq(policies.isActive, true),
      ),
    );

  return allPolicies.filter((p) => {
    const repos = p.repos as string[];
    return repos.length === 0 || repos.includes(repo);
  });
}

// After:
async findByOrgAndRepo(orgId: string, repo: string) {
  const db = getDb();
  return db
    .select()
    .from(policies)
    .where(
      and(
        eq(policies.orgId, orgId),
        eq(policies.isActive, true),
        sql`(${policies.repos} = '[]'::jsonb OR ${policies.repos} @> ${JSON.stringify([repo])}::jsonb)`,
      ),
    );
}
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `enforcePolicyLimit`: Verify COUNT query is used (mock db, assert no full row select)
- `getAttentionCount`: Verify returns correct count for: no attention policies, circuit-breaker tripped, high error rate, high fail rate, mixed conditions
- `findByOrgAndRepo`: Verify returns policies with matching repo, policies with empty repos array (applies to all), and excludes policies for other repos

#### Integration Tests:
- Create multiple policies, verify `enforcePolicyLimit` throws at correct limit
- Create policies with various health states, verify `getAttentionCount` returns accurate count
- Create policies scoped to different repos, verify `findByOrgAndRepo` returns correct subset

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/api test` passes
- [ ] TypeScript compilation passes (`pnpm --filter @tinyops/api build`)
- [ ] All existing policy tests still pass

#### Manual Verification:
- [ ] `POST /api/policies` still correctly enforces plan limits
- [ ] `GET /api/policies/attention-count` returns same count as before (verify against manual calculation)
- [ ] Webhook evaluation still correctly matches policies to repos

---

## Phase 2: Server-Side Pagination & Summary Endpoint

### Overview
Add pagination parameters to `findAll()`, create a new `/api/policies/summary` endpoint for aggregate metrics, and update the evaluations endpoint to return `PaginatedResponse`.

### Implementation:

#### 1. Add paginated `findAll()` with search and filter support

**File**: `apps/api/src/modules/policies/policies.service.ts`
**Changes**: Replace `findAll()` (lines 73-80) with a paginated version that accepts query options.

```typescript
async findAll(
  orgId: string,
  options: {
    page?: number;
    pageSize?: number;
    filter?: string;
    search?: string;
    repo?: string;
  } = {},
) {
  const db = getDb();
  const page = options.page ?? 1;
  const pageSize = Math.min(options.pageSize ?? 20, 100);
  const offset = (page - 1) * pageSize;

  const conditions = [eq(policies.orgId, orgId)];

  if (options.filter === 'active') {
    conditions.push(eq(policies.isActive, true));
  }

  if (options.repo) {
    conditions.push(
      sql`(${policies.repos} = '[]'::jsonb OR ${policies.repos} @> ${JSON.stringify([options.repo])}::jsonb)`,
    );
  }

  if (options.search) {
    // String wrapping with % happens BEFORE the sql template.
    // Drizzle's sql`` tag automatically parameterizes ${} values as SQL parameters
    // (not string interpolation), so this is safe from SQL injection.
    // Same pattern used in team.service.ts:527.
    const searchTerm = `%${options.search}%`;
    conditions.push(
      sql`(${policies.name} ILIKE ${searchTerm} OR ${policies.description} ILIKE ${searchTerm})`,
    );
  }

  const where = conditions.length === 1 ? conditions[0] : and(...conditions)!;

  const data = await db
    .select()
    .from(policies)
    .where(where)
    .orderBy(desc(policies.createdAt))
    .limit(pageSize)
    .offset(offset);

  const [{ count }] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(policies)
    .where(where);

  return { data, total: count, page, pageSize, totalPages: Math.max(1, Math.ceil(count / pageSize)) };
}
```

**Note**: The `filter === 'attention'` case reuses the `attentionCondition()` helper extracted in Phase 1. Add this case to `findAll()`:

```typescript
if (options.filter === 'attention') {
  conditions.push(eq(policies.isActive, true));
  conditions.push(this.attentionCondition());
}
```

**Phase dependency**: Phase 2's `findAll()` refactoring REQUIRES Phase 1's `getAttentionCount()` + `attentionCondition()` extraction to be complete first. If `findAll()` signature changes before the controller's `getAttentionCount()` is updated, the controller will call `findAll()` expecting an array but get `{ data, total, ... }`, causing a runtime error.

#### 2. Update controller `findAll()` to accept query params

**File**: `apps/api/src/modules/policies/policies.controller.ts`
**Changes**: Replace lines 74-77.

```typescript
@Get()
async findAll(
  @Req() req: AuthenticatedRequest,
  @Query('page') page?: string,
  @Query('pageSize') pageSize?: string,
  @Query('filter') filter?: string,
  @Query('search') search?: string,
  @Query('repo') repo?: string,
) {
  return this.policiesService.findAll(req.user.orgId, {
    page: page ? parseInt(page, 10) : undefined,
    pageSize: pageSize ? Math.min(parseInt(pageSize, 10), 100) : undefined,
    filter,
    search,
    repo,
  });
}
```

#### 3. Add `/api/policies/summary` endpoint

**File**: `apps/api/src/modules/policies/policies.service.ts`
**Changes**: Add new method.

```typescript
async getSummary(orgId: string): Promise<PolicySummary> {
  const db = getDb();

  const [stats] = await db
    .select({
      total: sql<number>`count(*)::int`,
      active: sql<number>`count(*) filter (where ${policies.isActive} = true)::int`,
      totalEvaluations: sql<number>`coalesce(sum(${policies.evaluationCount}), 0)::int`,
      totalPasses: sql<number>`coalesce(sum(${policies.passCount}), 0)::int`,
      lastEvaluatedAt: sql<string | null>`max(${policies.lastEvaluatedAt})`,
    })
    .from(policies)
    .where(eq(policies.orgId, orgId));

  // Coverage: count distinct repos across active policies
  const coverageRows = await db
    .select({ repos: policies.repos })
    .from(policies)
    .where(and(eq(policies.orgId, orgId), eq(policies.isActive, true)));

  const hasAllReposPolicy = coverageRows.some((r) => (r.repos as string[]).length === 0);
  const coveredRepos = new Set(coverageRows.flatMap((r) => r.repos as string[]));

  // Health distribution for PolicyConstellation
  const [health] = await db
    .select({
      healthy: sql<number>`count(*) filter (where ${policies.isActive} = true AND NOT (${this.attentionCondition()}))::int`,
      attention: sql<number>`count(*) filter (where ${policies.isActive} = true AND (${this.attentionCondition()}))::int`,
      paused: sql<number>`count(*) filter (where ${policies.isActive} = false)::int`,
    })
    .from(policies)
    .where(eq(policies.orgId, orgId));

  const attentionCount = health.attention;

  const complianceRate = stats.totalEvaluations > 0
    ? Math.round((stats.totalPasses / stats.totalEvaluations) * 100)
    : null;

  return {
    total: stats.total,
    active: stats.active,
    attentionCount,
    complianceRate,
    totalEvaluations: stats.totalEvaluations,
    totalPasses: stats.totalPasses,
    lastEvaluatedAt: stats.lastEvaluatedAt,
    coveredRepoCount: coveredRepos.size,
    hasAllReposPolicy,
    healthDistribution: {
      healthy: health.healthy,
      attention: health.attention,
      paused: health.paused,
    },
  };
}
```

**Note**: The `conditions` array relies on TypeScript inference (same pattern as `executions.service.ts`) — no explicit type annotation needed.

**File**: `apps/api/src/modules/policies/policies.controller.ts`
**Changes**: Add new route. Place ABOVE the `@Get(':id')` route to avoid NestJS treating "summary" as a param.

```typescript
@Get('summary')
async getSummary(@Req() req: AuthenticatedRequest) {
  return this.policiesService.getSummary(req.user.orgId);
}
```

**Route ordering matters**: The controller has static routes (`templates`, `attention-count`, `summary`) that must come before the `:id` param route. Verify the order is:
1. `@Get('templates')` (line 35)
2. `@Get('attention-count')` (line 40)
3. `@Get('summary')` — new
4. `@Get()` (line 74)
5. `@Get(':id')` (line 79)

#### 4. Add `PolicySummary` type to `@tinyops/shared`

**File**: `packages/shared/src/types/policy.ts` (or wherever `Policy` is defined)
**Changes**: Add and export:

```typescript
export interface PolicySummary {
  total: number;
  active: number;
  attentionCount: number;
  complianceRate: number | null;
  totalEvaluations: number;
  totalPasses: number;
  lastEvaluatedAt: string | null;
  coveredRepoCount: number;
  hasAllReposPolicy: boolean;
  healthDistribution: {
    healthy: number;
    attention: number;
    paused: number;
  };
}
```

Export from the shared package index.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `findAll` with pagination: verify correct `data`, `total`, `page`, `pageSize`, `totalPages` for various page/pageSize combos
- `findAll` with search: verify ILIKE matching on name and description
- `findAll` with filter: verify 'active', 'attention' filters return correct subsets
- `findAll` with repo: verify JSONB containment filtering
- `getSummary`: verify aggregate calculations (total, active, compliance, attentionCount, lastEvaluatedAt, coveredRepoCount, hasAllReposPolicy, healthDistribution) match manual computation

#### Integration Tests:
- `GET /api/policies?page=1&pageSize=5` returns correct page with total count
- `GET /api/policies?search=deploy` returns only matching policies
- `GET /api/policies?filter=active` returns only active policies
- `GET /api/policies/summary` returns correct aggregates
- Verify backward compatibility: `GET /api/policies` (no params) returns page 1 with defaults

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/api test` passes
- [ ] `pnpm --filter @tinyops/shared build` passes (new type exports)
- [ ] TypeScript compilation passes

#### Manual Verification:
- [ ] `GET /api/policies` returns `{ data: [...], total, page, pageSize, totalPages }` shape
- [ ] `GET /api/policies?page=2&pageSize=5` returns second page correctly
- [ ] `GET /api/policies?search=test` returns only matching policies
- [ ] `GET /api/policies/summary` returns correct aggregate metrics
- [ ] All existing policy operations (create, update, delete, toggle, promote, duplicate) still work

---

## Phase 3: Frontend Migration to Server-Side Pagination

### Overview
Update the API client and policies page to use server-side pagination, search, and filtering. Fetch summary metrics from the dedicated endpoint. Remove client-side slicing and filtering.

### Implementation:

#### 1. Update API client

**File**: `apps/web/src/lib/api-client.ts`
**Changes**: Update `getPolicies` to accept params and return `PaginatedResponse<Policy>`. Add `getPolicySummary`.

Replace line 346:
```typescript
// Before:
getPolicies: () => request<Policy[]>('/api/policies'),

// After:
getPolicies: (opts?: { page?: number; pageSize?: number; filter?: string; search?: string; repo?: string }) => {
  const params = new URLSearchParams();
  if (opts?.page) params.set('page', String(opts.page));
  if (opts?.pageSize) params.set('pageSize', String(opts.pageSize));
  if (opts?.filter && opts.filter !== 'all') params.set('filter', opts.filter);
  if (opts?.search) params.set('search', opts.search);
  if (opts?.repo) params.set('repo', opts.repo);
  const qs = params.toString();
  return request<PaginatedResponse<Policy>>(`/api/policies${qs ? `?${qs}` : ''}`);
},
getPolicySummary: () =>
  request<PolicySummary>('/api/policies/summary'),
```

Import `PolicySummary` in the import line (line 2).

#### 2. Update all other callers of `getPolicies()`

The return type changes from `Policy[]` to `PaginatedResponse<Policy>`. Two other files call `getPolicies()` and treat the result as an array — they will break at compile time if not updated:

**File**: `apps/web/src/components/onboarding/onboarding-scan-flow.tsx` (line 169-172)
The Promise.all assigns the result to `policies`, then line 172 uses `policies.length` for quota:
```typescript
// Line 172 — BEFORE:
setRemainingQuota(max === -1 ? Infinity : Math.max(0, max - policies.length));
// AFTER (policies is now PaginatedResponse, use .total for org-wide count):
const res = await apiClient.getPolicies();
setRemainingQuota(max === -1 ? Infinity : Math.max(0, max - res.total));
```

**File**: `apps/web/src/components/onboarding/quick-start-flow.tsx` (line 76-83)
The Promise.all assigns to `existingPolicies`, then line 83 calls `.filter()` directly:
```typescript
// Line 83 — BEFORE:
const existingTemplateIds = new Set(
  existingPolicies.filter(p => p.isActive).map(p => p.templateId)
);
// AFTER (extract .data first):
const res = await apiClient.getPolicies();
const existingPolicies = res.data;
const existingTemplateIds = new Set(
  existingPolicies.filter(p => p.isActive).map(p => p.templateId)
);
```

**File**: `apps/web/src/app/(dashboard)/policies/page.tsx` (line 316)
The undo handler in `handleBulkAction` calls `const refreshed = await apiClient.getPolicies(); setPolicies(refreshed)`. This must use `refreshList()` instead:
```typescript
// In the undo callback (current line ~316):
// Before:
const refreshed = await apiClient.getPolicies();
setPolicies(refreshed);
// After:
refreshList();
```

All three callers must be updated in this phase. TypeScript will catch any missed callers at compile time since the return type change is enforced.

#### 3. Rewrite policies page data fetching

**File**: `apps/web/src/app/(dashboard)/policies/page.tsx`

**Major state changes**:

Remove:
- Client-side `filtered` memo (lines 190-206)
- Client-side pagination calculation (lines 209-210)
- Client-side metrics computation (lines 147-177 — compliance rate, attention count, sparkline, coverage)

Add:
- `summary` state for metrics from `/api/policies/summary`
- `total` / `totalPages` from server response
- `transitioning` state for page/filter/search transitions
- Server-side fetch triggered by `page`, `debouncedQuery`, `filter`, `activeRepo` changes

```typescript
const [policies, setPolicies] = useState<Policy[]>([]);
const [summary, setSummary] = useState<PolicySummary | null>(null);
const [total, setTotal] = useState(0);
const [totalPages, setTotalPages] = useState(1);
const [loading, setLoading] = useState(true);
const [transitioning, setTransitioning] = useState(false);
```

Replace the single fetch `useEffect` (lines 120-129) with a reactive fetch:

Guard against race conditions from rapid page changes using a request counter ref. Without this, network reordering could cause page 4's data to flash before being replaced by page 5's:

```typescript
const fetchIdRef = useRef(0);

useEffect(() => {
  const id = ++fetchIdRef.current;
  const isInitial = policies.length === 0 && loading;
  if (!isInitial) setTransitioning(true);

  apiClient.getPolicies({
    page,
    pageSize: PAGE_SIZE,
    filter: filter !== 'all' ? filter : undefined,
    search: debouncedQuery || undefined,
    repo: activeRepo || undefined,
  }).then((res) => {
    if (id !== fetchIdRef.current) return; // stale response from a superseded request
    // Page auto-correction: if current page is empty but data exists, redirect to last valid page
    if (res.data.length === 0 && page > 1 && res.total > 0) {
      setPage(res.totalPages);
      return; // the page state change will re-trigger this effect
    }
    setPolicies(res.data);
    setTotal(res.total);
    setTotalPages(res.totalPages);
    setLoading(false);
    setTransitioning(false);
  }).catch((e) => {
    if (id !== fetchIdRef.current) return; // stale error from a superseded request
    setError(e instanceof Error ? e.message : String(e));
    setLoading(false);
    setTransitioning(false);
  });
}, [page, debouncedQuery, filter, activeRepo]);
```

Fetch summary in parallel (separate effect):

```typescript
const fetchSummary = useCallback(() => {
  apiClient.getPolicySummary().then(setSummary).catch(() => {});
}, []);

useEffect(() => { fetchSummary(); }, [fetchSummary]);
```

Re-fetch summary after mutations (create, delete, toggle, bulk actions) by calling `fetchSummary()` in those handlers.

#### 3. Update metrics to use summary

Replace the computed metrics with values from `summary`:

```typescript
const complianceRate = summary?.complianceRate ?? null;
const attentionCount = summary?.attentionCount ?? 0;
const activeCount = summary?.active ?? 0;
```

The active count card (line 524-525) changes from:
```typescript
{policies.filter((p) => p.isActive).length}
```
to:
```typescript
{activeCount}
```

**Sparkline**: Keep the sparkline computed from current page's policies as a page-scoped visual hint. Add a tooltip: "Compliance rates for policies on this page".

```typescript
const sparklineData = useMemo(() => {
  const rates = policies
    .filter((p) => p.evaluationCount > 0)
    .slice(0, 10)
    .map((p) => Math.round((p.passCount / p.evaluationCount) * 100));
  return rates.length >= 2 ? rates : [];
}, [policies]);
```

**Coverage**: Move from client-side computation to summary endpoint data. Replace lines 170-176:
```typescript
// Before (computed from all policies — breaks with pagination):
const coveredRepos = new Set(policies.filter((p) => p.isActive).flatMap((p) => p.repos));

// After (from summary endpoint):
const coveredCount = summary?.coveredRepoCount ?? 0;
const effectiveCovered = summary?.hasAllReposPolicy ? totalRepoCount : coveredCount;
```

**Last evaluated**: Replace lines 179-185 (computed from all policies) with summary data:
```typescript
// Before:
const lastEvaluatedAt = useMemo(() => { ... compute from all policies ... });

// After:
const lastEvaluatedAt = summary?.lastEvaluatedAt ?? null;
```

#### 4. Update client-side filtering references

The `filtered` memo is no longer needed since the server handles filtering. Replace ALL references:

- `filtered.length` → `total` (from server response)
- `paginated` → `policies` (already the current page's data)
- `filtered.map(...)` in `toggleSelectAll` → `policies.map(...)`

**Critical: Update the search no-results state condition** (current line 672). After removing the `filtered` memo, distinguish "search returned 0 results" from "org has no policies":

```tsx
// BEFORE (line 672):
{!loading && filtered.length === 0 && policies.length > 0 && (debouncedQuery || filter !== 'all') && (

// AFTER — use `total` from summary to check if org has ANY policies:
{!loading && policies.length === 0 && (summary?.total ?? 0) > 0 && (debouncedQuery || filter !== 'all') && (
```

Why `summary?.total` instead of `total` (from paginated response): `total` from the paginated response is the count matching the current filter/search — it will be 0 when there are no matches. We need the **unfiltered org-wide total** to distinguish "no matches" from "no policies at all". The summary endpoint always returns the global total regardless of filters.

**Also update the empty state condition** (current line 430):
```tsx
// BEFORE:
{!loading && !error && policies.length === 0 && (

// AFTER — show empty state only when the org truly has no policies:
{!loading && !error && (summary?.total ?? 0) === 0 && !debouncedQuery && filter === 'all' && (
```

**Also update the attention filter all-clear** (current line 688):
```tsx
// BEFORE:
{!loading && filtered.length === 0 && filter === 'attention' && !debouncedQuery && policies.length > 0 && (

// AFTER:
{!loading && policies.length === 0 && filter === 'attention' && !debouncedQuery && (summary?.total ?? 0) > 0 && (
```

**Bulk selection note**: `toggleSelectAll` (line 362-368) currently selects all filtered policies across all pages. With server-side pagination, it should select all policies on the **current page**. Cross-page "select all" would require a separate UX pattern. Keep it simple — select current page only:

```typescript
const toggleSelectAll = () => {
  if (selectedIds.size === policies.length) {
    setSelectedIds(new Set());
  } else {
    setSelectedIds(new Set(policies.map((p) => p.id)));
  }
};
```

The bulk action bar label changes to `{selectedIds.size} selected`. Also update the select-all checkbox condition (current line 656: `selectedIds.size === filtered.length`) to use `policies.length` (current page count) instead of `filtered.length`.

**Clear selections on page change** to avoid phantom selections persisting across pages:
```typescript
useEffect(() => { setSelectedIds(new Set()); }, [page]);
```

#### 5. Summary loading state

Add a `summaryLoading` state so metric cards show skeletons until the summary resolves (not stale nulls):

```typescript
const [summaryLoading, setSummaryLoading] = useState(true);
const [summaryError, setSummaryError] = useState(false);

const fetchSummary = useCallback((retryCount = 0) => {
  setSummaryLoading(true);
  setSummaryError(false);
  apiClient.getPolicySummary()
    .then((s) => { setSummary(s); setSummaryLoading(false); })
    .catch(() => {
      if (retryCount < 1) {
        setTimeout(() => fetchSummary(retryCount + 1), 3000);
      } else {
        setSummaryLoading(false);
        setSummaryError(true);
      }
    });
}, []);
```

In the hero metrics section: show `Skeleton` for each card while `summaryLoading` is true. If `summaryError` is true after retry, show a muted inline message: "Unable to load metrics. [Retry]" so the user knows it's not just slow.

#### 6. Reset page on filter/search change

Already handled: the debounce effect (line 115) calls `setPage(1)`, and the filter tabs (line 591) call `setPage(1)`. These trigger a re-fetch with page 1.

#### 6. Re-fetch policies list after mutations

Handlers that modify policies need to refresh the list. Instead of locally mutating the `policies` array, re-fetch:

```typescript
const refreshList = useCallback(() => {
  setTransitioning(true);
  Promise.all([
    apiClient.getPolicies({
      page,
      pageSize: PAGE_SIZE,
      filter: filter !== 'all' ? filter : undefined,
      search: debouncedQuery || undefined,
      repo: activeRepo || undefined,
    }),
    apiClient.getPolicySummary(),
  ]).then(([res, sum]) => {
    setPolicies(res.data);
    setTotal(res.total);
    setTotalPages(res.totalPages);
    setSummary(sum);
    setTransitioning(false);
  }).catch(() => setTransitioning(false));
}, [page, debouncedQuery, filter, activeRepo]);
```

Use `refreshList()` after: delete, toggle, duplicate, bulk actions, **restore**. Keep optimistic updates for toggle (instant feedback), then `refreshList()` on success/failure. On toggle failure, after the optimistic revert and error toast, briefly flash the affected card with a 200ms red border pulse (via a `failedId` state) to visually connect the toast to the specific card that failed.

**`handleRestore` must also use `refreshList()`**: The single-delete restore handler (current line 236-255) currently does `setPolicies((prev) => [restored, ...prev])` — a local mutation that leaves summary metrics stale. Replace with `refreshList()` after the `createPolicy` call succeeds.

**Undo callbacks and stale closures**: The undo callback in `handleBulkAction` is passed to `toast()` and may execute after the user has changed page/filter. Use a ref to always get the latest `refreshList`:
```typescript
const refreshListRef = useRef(refreshList);
useEffect(() => { refreshListRef.current = refreshList; }, [refreshList]);
// In undo callback: refreshListRef.current();
```

#### 8. Health map remains client-side for card rendering

`healthMap` (lines 147-150) computes from the current page's policies. This is fine for PolicyCard rendering (each card needs its own health state).

**PolicyConstellation**: Must switch from per-policy health data to the summary's `healthDistribution`. The constellation currently renders one dot per active policy — with pagination, it only has the current page's policies. Update `PolicyConstellation` to accept a `healthDistribution` prop from the summary endpoint:

```tsx
// Before:
<PolicyConstellation policies={policies} healthMap={healthMap} />

// After:
<PolicyConstellation
  healthDistribution={summary?.healthDistribution ?? { healthy: 0, attention: 0, paused: 0 }}
  total={summary?.total ?? 0}
/>
```

Update the `PolicyConstellation` component to render dots from the distribution counts rather than individual policies. This preserves the constellation as a global org-health indicator rather than a page-scoped one.

**Visual spec for the refactored constellation**: Render proportional dot clusters — one dot per policy in the org, colored by health state (green=healthy, amber=attention, gray=paused). Layout: arrange dots in a single horizontal row with 8px spacing, grouped by state (healthy first, then attention, then paused). This maintains the current visual language (one dot per policy) while using distribution counts instead of per-policy data. Per-policy tooltips are replaced with group tooltips: "12 healthy" / "3 need attention" / "2 paused". The "recently evaluated" pulse is removed (requires per-policy data not available from summary).

**Page-change micro-animation**: When `summary` changes (e.g., after mutation), trigger a brief GSAP elastic animation on constellation dots — they scatter slightly and spring back. Use a composite key based on the full distribution (not just `attentionCount`, which could stay the same if policies swap states):

```tsx
const constellationKey = summary
  ? `${summary.healthDistribution.healthy}-${summary.healthDistribution.attention}-${summary.healthDistribution.paused}`
  : 'loading';
```

Pass this as a `trigger` prop to `PolicyConstellation`. This connects pagination interactions to the product's visual identity.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- API client: `getPolicies` builds correct query string for various param combos
- API client: `getPolicySummary` calls the correct endpoint
- API client: verify all callers of `getPolicies` use `.data` to access the array

#### Integration Tests:
- Policies page loads and displays first page of policies
- Changing page triggers new API call and updates list
- Search debounces and triggers server-side search
- Filter tabs trigger server-side filter
- Summary metrics display from summary endpoint
- Bulk selection works for current page and clears on page change
- Delete/toggle/duplicate refreshes both list and summary
- Onboarding flows (`onboarding-scan-flow`, `quick-start-flow`) still work after `getPolicies` return type change
- Undo on bulk action calls `refreshList()` (not old `getPolicies()` directly)
- Page auto-correction: navigate to `?page=999`, verify redirect to last valid page
- Delete policies on last page, verify page auto-corrects to new last valid page

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/web build` passes (no TypeScript errors — confirms all callers updated)
- [ ] No console errors in browser dev tools

#### Manual Verification:
- [ ] Policies page loads with correct metrics in hero cards (from summary endpoint)
- [ ] Coverage bar shows correct count (from summary, not client-side computation)
- [ ] "Last check" timestamp is correct (from summary, not client-side computation)
- [ ] PolicyConstellation shows global health distribution (from summary)
- [ ] Pagination controls navigate between pages correctly
- [ ] Search filters policies server-side with debounce
- [ ] Filter tabs (All / Needs attention / Active) work correctly
- [ ] Bulk selection works for current page policies, clears on page change
- [ ] Delete, toggle, duplicate refresh the list and summary
- [ ] Empty state still renders correctly when no policies exist
- [ ] Error state renders correctly on API failure
- [ ] Keyboard shortcuts still work (n, /, Esc, ?)
- [ ] GSAP stagger animation fires on page load AND page change (via key prop)
- [ ] Onboarding scan flow and quick-start flow still work correctly
- [ ] Navigating to stale bookmark `?page=999` auto-corrects to last valid page

---

## Phase 4: UX Polish & Accessibility

### Overview
Add transition states, enhanced pagination strip, URL state sync for page, "live pulse" on count changes, and accessibility improvements.

### Implementation:

#### 1. Transition state — delayed opacity dim with NProgress-style bar

**File**: `apps/web/src/app/(dashboard)/policies/page.tsx`

Only show transition state after a 150ms delay. If the response arrives within 150ms, users see no transition at all (perceived as instant). If slow, the dim appears gracefully:

```typescript
const [visibleTransition, setVisibleTransition] = useState(false);

useEffect(() => {
  if (!transitioning) { setVisibleTransition(false); return; }
  const timer = setTimeout(() => setVisibleTransition(true), 150);
  return () => { clearTimeout(timer); setVisibleTransition(false); };
}, [transitioning]);
```

Wrap the card grid — use `opacity-70` (not 50 — half-opacity looks broken, 70% looks "updating"):

```tsx
<div className={cn(
  'transition-opacity duration-200',
  visibleTransition && 'opacity-70 pointer-events-none',
)}>
  {/* GSAPStagger + policy cards */}
</div>
```

Add a thin NProgress-style bar at the top of the list section (not inline with cards):

```tsx
{visibleTransition && (
  <div className="absolute top-0 left-0 right-0 h-[2px] overflow-hidden z-10">
    <motion.div
      className="h-full bg-accent/60 rounded-full"
      initial={{ width: '0%', x: '0%' }}
      animate={{ width: '60%', x: '30%' }}
      transition={{ duration: 2, ease: [0.4, 0, 0.2, 1] }}
    />
  </div>
)}
```

When `prefers-reduced-motion` is active, skip the progress bar animation — show a static accent line at full width instead:

```tsx
{visibleTransition && reducedMotion && (
  <div className="h-[2px] w-full bg-accent/40 rounded-full" />
)}
```

#### 2. GSAP stagger re-fire on page/filter/search change

`GSAPStagger` uses `useLayoutEffect` with an empty dependency array — it fires once on mount. When `policies` state updates with new page data, the stagger animation will NOT re-fire. Add a `key` prop to force remount:

Place `aria-busy` on a stable parent wrapper that does NOT remount (so screen readers track the busy state correctly across page transitions):

```tsx
<div aria-busy={transitioning} aria-label="Policies list region">
  <AnimatePresence mode="wait">
    <motion.div
      key={`page-${page}-${filter}-${debouncedQuery}`}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.15 }}
    >
      <GSAPStagger
        stagger={0.05}
        from={{ opacity: 0, y: 12 }}
        to={{ opacity: 1, y: 0 }}
      >
        <div role="list" aria-label="Policies" className="grid grid-cols-1 gap-3">
          {/* policy cards */}
        </div>
      </GSAPStagger>
    </motion.div>
  </AnimatePresence>
</div>
```

The `AnimatePresence mode="wait"` creates a smooth exit (150ms fade) then enter (GSAP stagger) choreography. The `key` changes on every page/filter/search change, forcing a full remount with fresh stagger animation.

When `prefers-reduced-motion` is active, skip the `AnimatePresence` wrapper and just swap content directly.

#### 3. Search loading indicator

Replace the static `Search` icon with a loading spinner during server-side search:

```tsx
{transitioning && debouncedQuery ? (
  <Loader2 className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-content-tertiary animate-spin" />
) : (
  <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-content-tertiary" />
)}
```

Import `Loader2` from `lucide-react`.

Add a keyboard hint badge inside the search input when not focused and empty (like VS Code / Linear):

```tsx
{!searchFocused && !query && (
  <span className="absolute right-3 top-1/2 -translate-y-1/2 text-[10px] text-content-tertiary border border-edge rounded px-1 py-0.5 font-mono">
    /
  </span>
)}
```

Track focus state with `onFocus`/`onBlur` on the search input:
```typescript
const [searchFocused, setSearchFocused] = useState(false);
```

#### 4. Compact pagination strip

Replace the current minimal pagination (lines 745-771) with a compact, keyboard-aware design. For a policies list that will rarely exceed 5-10 pages, numbered buttons with ellipsis look generic. A compact `1 / 5` display with chevron buttons is cleaner and more premium:

```tsx
{totalPages > 1 && (
  <nav
    className={cn(
      'flex items-center justify-between mt-6 pt-4 border-t border-edge/50',
      hasSelection && 'pb-16',
    )}
    aria-label="Pagination"
  >
    <motion.span
      key={total}
      initial={reducedMotion ? undefined : { scale: 1.05, color: 'var(--accent)' }}
      animate={{ scale: 1, color: 'var(--content-tertiary)' }}
      transition={{ duration: 0.4, ease: 'easeOut' }}
      className="text-xs text-content-tertiary tabular-nums"
    >
      {(page - 1) * PAGE_SIZE + 1}–{Math.min(page * PAGE_SIZE, total)} of {total}
    </motion.span>

    <div className="flex items-center gap-1.5">
      <Tooltip content="Previous page ([)">
        <Button
          variant="ghost"
          size="xs"
          disabled={page <= 1}
          onClick={() => setPage((p) => p - 1)}
          aria-label="Previous page"
        >
          <ChevronLeft className="h-3.5 w-3.5" />
        </Button>
      </Tooltip>
      <span className="text-xs text-content-secondary tabular-nums min-w-[3ch] text-center">{page}</span>
      <span className="text-xs text-content-tertiary">/</span>
      <span className="text-xs text-content-tertiary tabular-nums min-w-[3ch] text-center">{totalPages}</span>
      <Tooltip content="Next page (])">
        <Button
          variant="ghost"
          size="xs"
          disabled={page >= totalPages}
          onClick={() => setPage((p) => p + 1)}
          aria-label="Next page"
        >
          <ChevronRight className="h-3.5 w-3.5" />
        </Button>
      </Tooltip>
    </div>
  </nav>
)}
```

Import `ChevronLeft`, `ChevronRight` from `lucide-react`. The `tabular-nums` class prevents layout shift as numbers change.

**Always show result count** — also display a count below the search bar when a query is active, regardless of pagination visibility:

```tsx
{debouncedQuery && !transitioning && (
  <p className="text-2xs text-content-tertiary mt-1.5">
    {total} {total === 1 ? 'policy' : 'policies'} found
  </p>
)}
```

#### 4. URL state sync — add `page` param

**File**: `apps/web/src/app/(dashboard)/policies/page.tsx`

Update the URL sync effect (lines 99-107) to include page:

```typescript
useEffect(() => {
  const params = new URLSearchParams();
  if (filter !== 'all') params.set('filter', filter);
  if (debouncedQuery) params.set('q', debouncedQuery);
  if (page > 1) params.set('page', String(page));
  const qs = params.toString();
  const newUrl = qs ? `/policies?${qs}` : '/policies';
  window.history.replaceState(null, '', newUrl);
}, [filter, debouncedQuery, page]);
```

Initialize `page` from URL params:

```typescript
const [page, setPage] = useState(() => {
  const p = parseInt(searchParams.get('page') ?? '1', 10);
  return p > 0 ? p : 1;
});
```

#### 5. Accessibility improvements

Add `aria-busy` to the list container during transitions:

```tsx
<div
  role="list"
  aria-label="Policies"
  aria-busy={transitioning}
  className="grid grid-cols-1 gap-3"
>
```

Update the aria-live region to announce page range and filter changes:

```tsx
<div className="sr-only" aria-live="polite">
  {!loading && !transitioning && total > 0 &&
    `Showing ${(page - 1) * PAGE_SIZE + 1} to ${Math.min(page * PAGE_SIZE, total)} of ${total} policies${filter !== 'all' ? `, filtered by ${filter}` : ''}`}
  {!loading && !transitioning && total === 0 && debouncedQuery &&
    `No policies found for "${debouncedQuery}"`}
</div>
```

**Focus management on page change**: After page navigation (not initial load or bookmark arrival), move focus to the first policy card so keyboard users land on the new content. Use a `hasNavigated` ref to skip the first render (bookmark load should not steal focus). Use `preventScroll: true` since the GSAP stagger animation draws the user's eye:

```typescript
const hasNavigated = useRef(false);
useEffect(() => {
  if (!hasNavigated.current) { hasNavigated.current = true; return; }
  if (loading || transitioning) return;
  requestAnimationFrame(() => {
    const firstCard = document.querySelector('[role="list"] [role="listitem"]');
    if (firstCard instanceof HTMLElement) firstCard.focus({ preventScroll: true });
  });
}, [policies]);
```

#### 7. Keyboard navigation for pagination

Use `[` and `]` keys (not arrow keys, which conflict with text cursor movement in inputs and text selection). Extend the existing keyboard handler (lines 72-97):

```typescript
if (e.key === '[' && !e.metaKey && !e.ctrlKey && totalPages > 1) {
  if (page > 1) { e.preventDefault(); setPage((p) => p - 1); }
}
if (e.key === ']' && !e.metaKey && !e.ctrlKey && totalPages > 1) {
  if (page < totalPages) { e.preventDefault(); setPage((p) => p + 1); }
}
```

These bindings are inside the existing guard that checks `target.tagName !== 'INPUT'`, so they won't fire when the search input is focused.

Update the keyboard help to include the new shortcuts:

```typescript
{ keys: '[ / ]', label: 'Navigate pages' },
```

Keyboard hints are also shown as tooltips on the pagination chevron buttons ("Previous page ([)" / "Next page (])"). On first page navigation via click/touch, consider showing a one-time tooltip: "Tip: Use [ and ] to navigate pages" — dismiss after first keyboard use or after 5 seconds.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- Transition delay: verify `visibleTransition` only becomes true after 150ms
- Reduced motion: verify all new animations are skipped when `prefers-reduced-motion` is active

#### Integration Tests:
- Pagination strip shows correct range text ("1-20 of 47") with compact page/total display
- URL updates with `?page=N` on page change
- Loading from a URL with `?page=2&filter=active&q=test` initializes correctly
- Transition opacity dims after 150ms delay and resolves on data arrival
- Fast responses (<150ms) show no transition state
- Search input shows spinner during server-side search; shows `/` hint when empty and unfocused
- `[` and `]` keys navigate pages (not arrow keys)
- aria-live region announces page range and filter changes
- Focus moves to first card after page navigation
- GSAP stagger re-fires on page change (via AnimatePresence + key prop)
- PolicyConstellation renders global health distribution from summary (not page-scoped)
- Search results count ("3 policies found") shows below search when query is active

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/web build` passes
- [ ] No TypeScript errors
- [ ] No console warnings about missing keys or accessibility

#### Manual Verification:
- [ ] Switching pages shows subtle opacity dim after 150ms delay (not instant, not full skeleton)
- [ ] Fast responses show no transition at all (perceived instant)
- [ ] GSAP stagger + AnimatePresence exit/enter choreography on page change
- [ ] Searching shows spinner in search input; `/` hint visible when empty
- [ ] Pagination strip shows compact "1-20 of 47" + chevron buttons with page/total
- [ ] Keyboard hints in tooltips on pagination buttons
- [ ] URL updates to include `?page=N` when navigating
- [ ] Refreshing with `?page=2&q=test` loads correct state
- [ ] `[`/`]` keys navigate pages; do not fire when search input focused
- [ ] Screen reader announces page range and filter changes
- [ ] Total count pulses with accent color when it changes
- [ ] `prefers-reduced-motion` disables: pulse, progress bar animation, AnimatePresence transitions
- [ ] PolicyConstellation shows global health distribution, micro-animates on summary changes
- [ ] Focus moves to first card after page navigation (accessibility)
- [ ] All existing features still work: keyboard shortcuts, bulk selection, empty states, error states

---

## Testing Strategy

Tests are written alongside implementation in each phase (TDD approach). The test split follows the testing pyramid:

- **Phase 1**: Mostly integration tests (SQL queries produce correct results against test DB)
- **Phase 2**: Unit tests for query building, integration tests for endpoint responses
- **Phase 3**: Integration/component tests for API client and page behavior
- **Phase 4**: Unit tests for helpers, manual verification for UX polish

Use the `manage-tests` skill when implementing test files to ensure they follow established standards.

## Performance Considerations

- **Two queries per page load**: One for data (with LIMIT/OFFSET), one for COUNT. For the expected scale (<1000 policies per org), this is negligible. Both queries use the `orgId` index.
- **Summary endpoint**: Single query with aggregate functions + one attention count query. Cached by React Query or SWR if added later.
- **ILIKE search**: For small tables (<1000 rows), sequential scan with ILIKE is fast enough. If search becomes a bottleneck at scale, add a trigram index (`CREATE INDEX ON policies USING gin (name gin_trgm_ops)`).
- **JSONB `@>` operator**: Works without a GIN index for small tables. Add GIN index on `policies.repos` if webhook latency degrades.

## Performance Targets

Per the consumer review recommendations:
- API response time: < 200ms p95 regardless of org size
- First contentful render: < 1 second
- Search results: < 500ms from keystroke to render

## Migration Notes

- **API contract change**: `GET /api/policies` response shape changes from `Policy[]` to `PaginatedResponse<Policy>`. This is a breaking change for three frontend callers: `policies/page.tsx`, `onboarding-scan-flow.tsx`, and `quick-start-flow.tsx`. All are updated in Phase 3.
- **No database migration needed**: All changes are query-level. No schema changes.
- **Deploy order**: Backend (Phases 1-2) and frontend (Phases 3-4) MUST deploy together to avoid the contract mismatch. Ship as a single PR. Since TinyOps uses separate deploys (API on Railway, frontend on Vercel), coordinate the deploy or add temporary backward compatibility: if no pagination query params are sent, the backend could wrap the result in `{ data: [...], total, page: 1, pageSize: total, totalPages: 1 }` to avoid breaking old frontends during the brief deploy gap.
- **Phase sequencing**: Phase 2 REQUIRES Phase 1 to be complete first (see Phase 2 dependency note).

## References

- Original issue: GitHub #203
- Business review: `.context/issue-203-business-review.md`
- UX review: `.context/issue-203-ux-review.md`
- Consumer review: `.context/issue-203-consumer-review.md`
- Existing pagination pattern: `apps/api/src/modules/executions/executions.service.ts:74-119`
- PaginatedResponse type: `packages/shared/src/types/execution.ts:35-41`
- Policies service: `apps/api/src/modules/policies/policies.service.ts`
- Policies controller: `apps/api/src/modules/policies/policies.controller.ts`
- API client: `apps/web/src/lib/api-client.ts:346`
- Policies page: `apps/web/src/app/(dashboard)/policies/page.tsx`
- PolicyConstellation: `apps/web/src/components/policies/policy-constellation.tsx`
- Onboarding scan flow: `apps/web/src/components/onboarding/onboarding-scan-flow.tsx:169`
- Quick-start flow: `apps/web/src/components/onboarding/quick-start-flow.tsx:76`
