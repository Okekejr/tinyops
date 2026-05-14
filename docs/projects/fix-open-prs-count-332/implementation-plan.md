## AI Context Summary

- **Purpose**: Fix broken `repo.open_prs` check (always returns 0/1) and add live value preview, evaluation history visibility, rule health indicators, and post-fix grace period
- **Use When**: Implementing issue #332 — the open PRs count bug and surrounding UX improvements
- **Key Components**: GitHubProvider, ConditionEditor, rules detail page, integrations controller, notification-trigger processor, executions schema
- **Critical Dependencies**: GitHub Search API (rate limits: 30/min), existing suppression service, BullMQ scheduler, executions table
- **Common Patterns**: Provider check pattern (BaseProvider.fetchData), notification suppression, condition evaluation, test-run step display
- **Related Files**: `apps/api/src/modules/integrations/providers/github.provider.ts`, `apps/web/src/components/rule-builder/condition-editor.tsx`, `apps/web/src/app/(dashboard)/rules/[id]/page.tsx`

# Fix `repo.open_prs` Count & Rule Observability Improvements

## Skills To Be Used

- **manage-tests**: Use when implementing test files in Phases 1, 2, 3, 4, and 5

## Overview

Issue #332: The `repo.open_prs` check fetches PRs with `per_page=1` and returns `data.length`, which is always 0 or 1. This silently breaks any rule using PR count thresholds. The fix uses GitHub's Search API to get accurate `total_count`. Beyond the bug fix, we implement the consumer/UX review recommendations: live value preview in the condition editor, evaluation history on rule detail pages, rule health indicators, and a post-fix grace period to prevent alert storms.

## Current State Analysis

### Key Discoveries:
- **The bug** (`github.provider.ts:196-199`): `per_page=1` with `data.length` can only return 0 or 1
- **Working pattern** (`github.provider.ts:191-194`): `repo.open_issues` correctly uses the repo endpoint's `open_issues_count` field
- **Existing test infrastructure**: Full test-run system exists (`POST /api/rules/:id/test`) with step-by-step result display — no need to build from scratch
- **Existing evaluation tracking**: `executions` table stores every rule evaluation with `conditionData`, `conditionResult`, `status`, `startedAt`
- **Existing suppression service**: Redis-backed notification deduplication with configurable windows and in-memory fallback — requires adding `SuppressionService` to NotificationsModule exports (prerequisite 0a in Phase 5)
- **Frontend condition editor** (`condition-editor.tsx`): Already fetches available checks dynamically but has no live value preview
- **Rule detail page**: Already has test-run button, condition detail display, and shadow mode confidence metrics
- **Module dependencies**: EngineModule imports NotificationsModule; RedisModule is @Global. SuppressionService is a provider in NotificationsModule but NOT currently exported — must be exported (Phase 5 prerequisite 0a)

### What's NOT Broken:
- Other `per_page=1` usages (lines 203, 208) are intentionally fetching the latest single item, not counting
- The condition evaluation engine, action execution, and notification system all work correctly
- Test-run infrastructure is fully functional

## What We're NOT Doing

- Changing the `repo.open_issues` implementation (already works correctly)
- Building a standalone "Rule Health Dashboard" page (separate feature, out of scope)
- Adding pagination to the `repo.pull_requests` check (different check, different purpose)
- Modifying the cron/scheduler system
- Adding a "current value" column to the rules list page (scope creep — just the detail/edit page)

## Implementation Approach

**Strategy**: Fix the bug first (highest priority, lowest risk), then layer on observability improvements that leverage existing infrastructure. Each phase is independently shippable and testable.

**GitHub API choice**: Use the Search API (`GET /search/issues?q=repo:{owner}/{repo}+type:pr+state:open`) which returns `total_count` directly. This avoids pagination complexity and gives an accurate count regardless of repo size. Rate limit is 30 requests/min for authenticated users — acceptable for scheduled rule evaluations (most orgs evaluate once per 5-15 minutes).

---

## Phase 1: Fix the Bug

### Overview
Replace the broken `per_page=1` fetch with GitHub's Search API to get accurate open PR count.

### Implementation:

#### 1. Fix `repo.open_prs` check
**File**: `apps/api/src/modules/integrations/providers/github.provider.ts`
**Changes**: Replace lines 196-200 with Search API call

```typescript
case 'repo.open_prs': {
  const repo = this.resolveRepo(creds, context);
  const data = await this.httpGet(
    `https://api.github.com/search/issues?q=repo:${encodeURIComponent(repo)}+type:pr+state:open`,
    h,
  ) as { total_count: number; incomplete_results: boolean; items: unknown[] };
  return data.total_count;
}
```

Notes:
- `encodeURIComponent(repo)` defensively handles edge-case repo names (matches existing pattern at line 69)
- Full response type includes `incomplete_results` and `items` for self-documentation, even though we only use `total_count`

### Tests (write alongside implementation — TDD):

#### Unit Tests:
**File**: `apps/api/src/modules/integrations/providers/github.provider.test.ts`

- `repo.open_prs` returns accurate count from Search API `total_count` field
- `repo.open_prs` uses correct Search API URL format (`/search/issues?q=repo:{encoded_owner/repo}+type:pr+state:open`)
- `repo.open_prs` throws on HTTP errors (404, 403) with meaningful message from BaseProvider error handling
- `repo.open_prs` uses `context.repo` when provided, falls back to `creds.repo`
- `repo.open_prs` handles `incomplete_results: true` gracefully (still returns total_count)

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/api test -- github.provider` passes
- [ ] TypeScript compiles without errors
- [ ] Existing tests still pass (no regression)

#### Manual Verification:
- [ ] Test-run on a rule with `repo.open_prs > 5` returns actual PR count (not 0 or 1)
- [ ] Verify search API URL is correctly formatted in network logs

---

## Phase 2: Live Value Preview in Condition Editor

### Overview
When a user selects a check (e.g., `repo.open_prs`) and a repo, show the current live value next to the threshold input. This surfaces broken checks immediately during rule setup and gives users confidence their threshold is meaningful.

### Implementation:

#### 1. New backend endpoint: Preview check value
**File**: `apps/api/src/modules/integrations/integrations.controller.ts`
**Changes**: Add a new authenticated endpoint to fetch the current value of a provider check. Add `BadRequestException` to the `@nestjs/common` import.

```typescript
@Get(':provider/preview-check')
@UseGuards(PreviewCheckThrottleGuard)
async previewCheck(
  @Req() req: AuthenticatedRequest,
  @Param('provider') provider: string,
  @Query('check') check: string,
  @Query('repo') repo?: string,
  @Query('channel') channel?: string,
) {
  if (!check) throw new BadRequestException('check query param is required');
  if (provider === 'webhook_payload') {
    throw new BadRequestException('Preview not supported for webhook payload triggers');
  }
  try {
    const value = await this.integrationsService.fetchData(
      req.user.orgId,
      provider,
      check,
      { repo, channel },
    );
    return { value, fetchedAt: new Date().toISOString() };
  } catch (error) {
    logger.warn({ err: error, provider, check, orgId: req.user.orgId }, 'Preview check failed');
    return { value: null, error: (error as Error).message, fetchedAt: new Date().toISOString() };
  }
}
```

#### 1b. Create PreviewCheckThrottleGuard
**File**: `apps/api/src/common/guards/preview-check-throttle.guard.ts` (new file)
**Changes**: Create a custom throttle guard following the established pattern (`IntegrationsPublicThrottleGuard`). Limits to 10 requests per 60 seconds per authenticated user (keyed by userId, not IP — since endpoint is authenticated).

```typescript
// Follows same pattern as IntegrationsPublicThrottleGuard
// Key: `throttle:preview-check:${userId}` (per-user, not per-IP)
// WINDOW_S = 60, MAX_HITS = 10
// Redis + in-memory fallback (QR-005 compliant)
```

Notes:
- Uses `PreviewCheckThrottleGuard` (custom guard) instead of `@Throttle` — codebase does NOT use `@nestjs/throttler`; all rate limiting uses custom Redis-backed guards with in-memory fallback
- Keyed by userId (authenticated endpoint) for fair per-user limits
- Returns 429 with `Retry-After` header and `RATE_LIMITED` AppException (consistent with other guards)
- Errors are logged for ops visibility (rate limit spikes, auth failures)
- Register guard in `IntegrationsModule` providers

#### 2. Frontend API client method
**File**: `apps/web/src/lib/api-client.ts`
**Changes**: Add `previewCheck` method

```typescript
previewCheck: (provider: string, check: string, repo?: string, channel?: string) => {
  const params = new URLSearchParams({ check });
  if (repo) params.set('repo', repo);
  if (channel) params.set('channel', channel);
  return request<{ value: unknown; error?: string; fetchedAt: string }>(
    `/api/integrations/${provider}/preview-check?${params.toString()}`,
  );
},
```

#### 3. Live value badge in condition editor
**File**: `apps/web/src/components/rule-builder/condition-editor.tsx`
**Changes**: After a check + repo/channel are selected, fetch (with debounce) and display the current value as a badge next to the value input. Uses accent color for "condition met" (not danger red — triggering is the desired outcome, not an error).

Add helper function:
```typescript
function conditionWouldPass(
  operator: string,
  actualValue: unknown,
  expectedValue: string | number | boolean,
): boolean {
  const actual = Number(actualValue);
  const expected = Number(expectedValue);
  if (isNaN(actual) || isNaN(expected)) return false;
  switch (operator) {
    case 'gt': return actual > expected;
    case 'gte': return actual >= expected;
    case 'lt': return actual < expected;
    case 'lte': return actual <= expected;
    case 'eq': return actual === expected;
    default: return false;
  }
}

function friendlyPreviewError(error: string): string {
  if (error.includes('not found') || error.includes('404')) {
    return 'Repository not found. Check the repo name or your GitHub access.';
  }
  if (error.includes('rate limit') || error.includes('403')) {
    return 'GitHub rate limit reached. This is a temporary GitHub quota — try again in a few minutes.';
  }
  if (error.includes('429') || error.includes('RATE_LIMITED')) {
    return 'Too many preview requests. Wait a moment and try again.';
  }
  if (error.includes('401') || error.includes('Bad credentials')) {
    return 'GitHub connection expired. Reconnect in Integrations.';
  }
  if (error.includes('timed out') || error.includes('AbortError')) {
    return 'Request timed out. GitHub may be slow — try again shortly.';
  }
  return error;
}
```

Add state and effect for live preview (with 500ms debounce + 10s timeout + unmount safety):
```typescript
const [liveValue, setLiveValue] = useState<{ value: unknown; error?: string; fetchedAt: string } | null>(null);
const [liveLoading, setLiveLoading] = useState(false);

useEffect(() => {
  if (!condition.provider || !condition.check || condition.provider === 'webhook_payload') {
    setLiveValue(null);
    return;
  }
  const needsRepo = condition.provider === 'github' && !condition.repo;
  const needsChannel = condition.provider === 'slack' && condition.check === 'channel.member_count' && !condition.channel;
  if (needsRepo || needsChannel) {
    setLiveValue(null);
    return;
  }

  let cancelled = false;
  const timer = setTimeout(() => {
    setLiveLoading(true);
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10_000);

    apiClient.previewCheck(condition.provider, condition.check, condition.repo, condition.channel)
      .then((result) => { if (!cancelled) setLiveValue(result); })
      .catch((err) => {
        if (!cancelled) {
          if (err.name === 'AbortError') {
            setLiveValue({ value: null, error: 'Request timed out. Try again.', fetchedAt: new Date().toISOString() });
          } else {
            setLiveValue(null);
          }
        }
      })
      .finally(() => { clearTimeout(timeout); if (!cancelled) setLiveLoading(false); });
  }, 500);

  return () => { cancelled = true; clearTimeout(timer); };
}, [condition.provider, condition.check, condition.repo, condition.channel]);
```

Notes:
- 500ms debounce prevents rapid API calls during field changes
- 10s timeout via AbortController — shows friendly "Request timed out" error
- `cancelled` flag prevents state updates on unmounted component
- Cleanup function clears both timer and marks as cancelled

Add badge display below the value input:
```tsx
{liveLoading && (
  <div className="flex items-center gap-1.5 mt-1.5">
    <div className="h-4 w-14 rounded-full bg-surface-secondary animate-pulse" />
    <span className="text-2xs text-content-tertiary">Checking current value...</span>
  </div>
)}
{liveValue && !liveValue.error && (
  <div className="flex items-center gap-2 mt-1.5">
    {typeof liveValue.value === 'number' && ['gt', 'gte', 'lt', 'lte', 'eq'].includes(condition.operator) ? (
      <>
        <span className={cn(
          'inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-2xs font-medium',
          conditionWouldPass(condition.operator, liveValue.value, condition.value)
            ? 'bg-accent/10 text-accent'
            : 'bg-surface-secondary text-content-tertiary',
        )}>
          <span className={cn(
            'h-1.5 w-1.5 rounded-full',
            conditionWouldPass(condition.operator, liveValue.value, condition.value)
              ? 'bg-accent'
              : 'bg-content-tertiary/50',
          )} />
          Current: {liveValue.value}
        </span>
        {conditionWouldPass(condition.operator, liveValue.value, condition.value) && (
          <span className="text-2xs text-accent">Would trigger now</span>
        )}
      </>
    ) : (
      <span
        className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-2xs font-medium bg-surface-secondary text-content-tertiary"
        title={JSON.stringify(liveValue.value)}
      >
        <span className="h-1.5 w-1.5 rounded-full bg-content-tertiary/50" />
        Current: {String(liveValue.value).length > 20
          ? String(liveValue.value).slice(0, 20) + '...'
          : JSON.stringify(liveValue.value)}
      </span>
    )}
    <span className="text-2xs text-content-tertiary">
      {formatRelative(liveValue.fetchedAt)}
    </span>
  </div>
)}
{liveValue?.error && (
  <div className="flex items-center gap-2 mt-1.5">
    <span className="text-2xs text-danger">{friendlyPreviewError(liveValue.error)}</span>
    <button
      type="button"
      onClick={() => {
        setLiveLoading(true);
        apiClient.previewCheck(condition.provider, condition.check, condition.repo, condition.channel)
          .then(setLiveValue)
          .catch(() => setLiveValue(null))
          .finally(() => setLiveLoading(false));
      }}
      className="text-2xs text-accent hover:underline"
    >
      Retry
    </button>
  </div>
)}
```

Notes:
- Uses `accent` color (not `danger`) when condition is met — triggering is the desired outcome
- Falls back to neutral gray badge for non-numeric checks (string values, arrays)
- 500ms debounce prevents rate-limit spam during rapid field changes
- Shows `formatRelative(fetchedAt)` timestamp so stale values are obvious
- Friendly error messages for common GitHub API failures (404, 403, 401)
- Retry button for error recovery
- Long values truncated to 20 chars with ellipsis

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `GET /integrations/:provider/preview-check` returns value for valid check
- `GET /integrations/:provider/preview-check` returns error object (not 500) when fetch fails
- `GET /integrations/:provider/preview-check` requires `check` query param (400 without it)
- `GET /integrations/:provider/preview-check` rejects `webhook_payload` provider (400)
- `GET /integrations/:provider/preview-check` requires authentication (not @Public)
- `conditionWouldPass` correctly evaluates all operators (gt, gte, lt, lte, eq)
- `conditionWouldPass` returns false for NaN inputs
- `friendlyPreviewError` maps common errors to friendly messages

#### Integration Tests:
- Condition editor shows live value badge after selecting provider + check + repo
- Badge uses accent color when condition is met, neutral when not
- Badge shows "Would trigger now" text when condition would pass
- Non-numeric checks show neutral gray badge without condition evaluation
- Error state shows friendly message + retry button
- Debounce prevents multiple rapid API calls

### Success Criteria:

#### Automated Verification:
- [ ] New endpoint unit tests pass
- [ ] TypeScript compiles without errors
- [ ] Linting passes

#### Manual Verification:
- [ ] Create a rule → select GitHub → select repo → select `repo.open_prs` → see live count appear after 500ms
- [ ] Set threshold below current count → see accent badge with "Would trigger now"
- [ ] Set threshold above current count → see neutral gray badge
- [ ] Disconnect GitHub → badge shows friendly error + Retry button
- [ ] Rapidly switch repos → only one API call fires (debounce working)

---

## Phase 3: Evaluation History on Rule Detail Page

### Overview
Show the last 30 evaluations for a rule on its detail page, so users can audit whether their rules are working. Leverage the existing `executions` table which already stores all evaluation data.

### Prerequisites:
- Ensure `ExecutionsModule` exports `ExecutionsService`
- Ensure `RulesModule` imports `ExecutionsModule` (so RulesController can inject ExecutionsService)

### Implementation:

#### 1. Backend endpoint: Rule evaluation history
**File**: `apps/api/src/modules/rules/rules.controller.ts`
**Changes**: Add `GET /api/rules/:id/evaluations` endpoint. Inject `ExecutionsService` into the controller constructor.

```typescript
@Get(':id/evaluations')
async getEvaluations(
  @Req() req: AuthenticatedRequest,
  @Param('id') id: string,
  @Query('limit') limitParam?: string,
) {
  const rule = await this.rulesService.findByIdAndOrg(id, req.user.orgId);
  if (!rule) return { evaluations: [] };
  const limit = Math.min(Math.max(parseInt(limitParam ?? '30', 10) || 30, 1), 100);
  const evaluations = await this.executionsService.findByRule(rule.id, req.user.orgId, limit);
  return { evaluations };
}
```

#### 2. Executions service method
**File**: `apps/api/src/modules/executions/executions.service.ts`
**Changes**: Add `findByRule` method. Uses both `ruleId` and `orgId` in the WHERE clause to leverage the composite index `idx_executions_org_rule_started`.

```typescript
async findByRule(ruleId: string, orgId: string, limit: number = 30) {
  const db = getDb();
  return db
    .select({
      id: executions.id,
      status: executions.status,
      mode: executions.mode,
      conditionResult: executions.conditionResult,
      conditionData: executions.conditionData,
      actionResult: executions.actionResult,
      error: executions.error,
      durationMs: executions.durationMs,
      startedAt: executions.startedAt,
      completedAt: executions.completedAt,
    })
    .from(executions)
    .where(and(eq(executions.ruleId, ruleId), eq(executions.orgId, orgId)))
    .orderBy(desc(executions.startedAt))
    .limit(limit);
}
```

Notes:
- Includes `actionResult` in the select — needed to detect grace-period skips (`actionResult.gracePeriod === true`)
- Uses composite index `idx_executions_org_rule_started` for efficient lookup

#### 3. Frontend API client
**File**: `apps/web/src/lib/api-client.ts`
**Changes**: Add `getRuleEvaluations` method

```typescript
getRuleEvaluations: (ruleId: string, limit?: number) =>
  request<{ evaluations: Array<{
    id: string;
    status: string;
    mode: string;
    conditionResult: boolean | null;
    conditionData: unknown;
    actionResult: unknown;
    error: string | null;
    durationMs: number | null;
    startedAt: string;
    completedAt: string | null;
  }> }>(`/api/rules/${ruleId}/evaluations${limit ? `?limit=${limit}` : ''}`),
```

#### 4. Evaluation history section on rule detail page
**File**: `apps/web/src/app/(dashboard)/rules/[id]/page.tsx`
**Changes**: Add an "Evaluation History" section below the test result area. Always visible (not hidden when empty). Shows empty state when no evaluations, collapsible summary when populated.

```tsx
import { History, ChevronDown, RefreshCw } from 'lucide-react';
import { formatRelative } from '@/lib/format-time';

function EvaluationHistory({ ruleId, triggerType }: { ruleId: string; triggerType: string }) {
  const [evaluations, setEvaluations] = useState<Array<{
    id: string; status: string; mode: string;
    conditionResult: boolean | null; conditionData: unknown;
    actionResult: unknown; error: string | null;
    durationMs: number | null; startedAt: string;
    completedAt: string | null;
  }>>([]);
  const [loading, setLoading] = useState(true);
  const [expanded, setExpanded] = useState(false);
  const [expandedRow, setExpandedRow] = useState<string | null>(null);

  const fetchEvaluations = () => {
    setLoading(true);
    apiClient.getRuleEvaluations(ruleId, 30)
      .then((data) => setEvaluations(data.evaluations))
      .catch(() => setEvaluations([]))
      .finally(() => setLoading(false));
  };

  useEffect(() => { fetchEvaluations(); }, [ruleId]);

  if (loading) return <div className="h-20 rounded-xl bg-surface-secondary animate-pulse" />;

  if (evaluations.length === 0) {
    return (
      <div className="rounded-xl border border-edge bg-surface-secondary/20 px-4 py-3">
        <div className="flex items-center gap-2">
          <History className="h-4 w-4 text-content-tertiary" />
          <span className="text-sm text-content-tertiary">
            {triggerType === 'webhook'
              ? 'No evaluations yet. This rule will evaluate when your webhook fires. Send a test event or use Test Run above.'
              : 'No evaluations yet. This rule will evaluate on its next scheduled run (typically every 5–15 minutes). Use Test Run above to verify it now.'}
          </span>
        </div>
      </div>
    );
  }

  return (
    <div className="rounded-xl border border-edge overflow-hidden">
      <button
        onClick={() => setExpanded(!expanded)}
        className="w-full flex items-center justify-between px-4 py-3 bg-surface-secondary/50 hover:bg-surface-secondary transition-colors focus:outline-none focus:ring-2 focus:ring-accent/30 focus:ring-inset"
        aria-expanded={expanded}
        aria-label="Toggle evaluation history"
      >
        <div className="flex items-center gap-2">
          <History className="h-4 w-4 text-content-tertiary" />
          <span className="text-sm font-medium text-content-primary">Evaluation History</span>
          <span className="text-2xs text-content-tertiary">
            {evaluations.length < 30 ? `${evaluations.length} total` : `Last ${evaluations.length}`}
          </span>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={(e) => { e.stopPropagation(); fetchEvaluations(); }}
            disabled={loading}
            className="p-1 hover:bg-surface-primary rounded-md transition-colors disabled:opacity-50"
            aria-label="Refresh evaluation history"
          >
            <RefreshCw className={cn('h-3.5 w-3.5 text-content-tertiary', loading && 'animate-spin')} />
          </button>
          <ChevronDown className={cn('h-4 w-4 text-content-tertiary transition-transform', expanded && 'rotate-180')} />
        </div>
      </button>
      {expanded && (
        <div className="divide-y divide-edge">
          {evaluations.map((ev) => {
            const isGracePeriod = ev.status === 'skipped' && (ev.actionResult as Record<string, unknown>)?.gracePeriod === true;
            const rowSummary = isGracePeriod
              ? 'Grace period: would have triggered'
              : ev.status === 'skipped' && ev.conditionResult === false
                ? 'Condition not met'
                : ev.status === 'success'
                  ? 'Triggered'
                  : ev.error ?? ev.status;

            return (
              <div key={ev.id}>
                <button
                  type="button"
                  onClick={() => setExpandedRow(expandedRow === ev.id ? null : ev.id)}
                  className="w-full flex items-center gap-3 px-4 py-2.5 text-xs hover:bg-surface-secondary/30 transition-colors text-left"
                  aria-label={rowSummary}
                  onKeyDown={(e) => { if (e.key === 'Escape' && expandedRow === ev.id) setExpandedRow(null); }}
                >
                  <span className={cn(
                    'h-2 w-2 rounded-full shrink-0',
                    ev.status === 'success' && 'bg-success',
                    ev.status === 'failure' && 'bg-danger',
                    ev.status === 'skipped' && !isGracePeriod && 'bg-content-tertiary/50',
                    ev.status === 'skipped' && isGracePeriod && 'bg-warning',
                    ev.status === 'timeout' && 'bg-orange-500',
                  )} />
                  <span className="text-content-secondary font-mono w-24 shrink-0" title={new Date(ev.startedAt).toLocaleString()}>
                    {formatRelative(ev.startedAt)}
                  </span>
                  {ev.mode === 'shadow' && (
                    <span className="px-1.5 py-0.5 rounded bg-purple-500/10 text-purple-400 text-2xs shrink-0">Shadow</span>
                  )}
                  <span className="text-content-secondary flex-1 truncate" title={rowSummary}>
                    {rowSummary}
                  </span>
                  {ev.durationMs != null && (
                    <span className="text-content-tertiary text-2xs shrink-0">{ev.durationMs}ms</span>
                  )}
                </button>
                {expandedRow === ev.id && (
                  <div className="px-4 py-3 bg-surface-secondary/30 text-2xs font-mono text-content-tertiary border-t border-edge/50">
                    <div className="space-y-1">
                      {ev.conditionData != null && (
                        <p>Condition data: {JSON.stringify(ev.conditionData)}</p>
                      )}
                      {ev.error && <p className="text-danger">Error: {ev.error}</p>}
                      {isGracePeriod && (
                        <p className="text-warning">Delayed after system update. Rule will fire normally on next evaluation.</p>
                      )}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
```

Notes:
- Always renders (never returns null) — shows empty state when no evaluations to ensure discoverability
- Rows are clickable buttons for expanded detail view (keyboard accessible)
- Grace-period skips show amber dot + distinct "Grace period: would have triggered" message
- Shadow mode evaluations show a purple "Shadow" badge
- Uses `formatRelative` (existing utility) for time display with date context
- Refresh button allows manual update after test runs
- Focus styles on toggle button (`focus:ring-2 focus:ring-accent/30`)
- Count label says "N total" (< 30) or "Last N" (= 30) to avoid confusion
- `title` attribute on truncated text shows full summary on hover

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `GET /api/rules/:id/evaluations` returns up to 30 evaluations ordered by startedAt desc
- `GET /api/rules/:id/evaluations` respects limit param (max 100)
- `GET /api/rules/:id/evaluations` returns empty array for unknown rule
- `GET /api/rules/:id/evaluations` only returns evaluations for the authenticated user's org
- `findByRule` uses both ruleId and orgId in the WHERE clause

#### Integration Tests:
- EvaluationHistory component renders evaluation rows correctly
- Status dots show correct colors for each status type (including grace-period amber)
- Collapsible toggle works with keyboard (Enter/Space)
- Empty state renders when no evaluations exist
- Row click expands detail view
- Refresh button triggers re-fetch

### Success Criteria:

#### Automated Verification:
- [ ] New endpoint unit tests pass
- [ ] TypeScript compiles
- [ ] Linting passes
- [ ] ExecutionsModule exports ExecutionsService
- [ ] RulesModule imports ExecutionsModule

#### Manual Verification:
- [ ] Rule detail page always shows "Evaluation History" section
- [ ] Empty state: shows "No evaluations yet. Use Test Run..." message
- [ ] Populated: clicking section header expands to show evaluations
- [ ] Each row: status dot + relative time + mode badge + summary + duration
- [ ] Click a row → expands to show condition data and error details
- [ ] Refresh button updates list (e.g., after running a test)
- [ ] Grace-period skips show amber dot + distinct message

---

## Phase 4: Rule Health Indicators

### Overview
Add health status indicators to the rule detail page header, showing whether the rule is healthy (evaluated recently), stale (no evaluation in 24h+), or failing (recent errors). Uses existing `lastRunAt`, `lastStatus`, and `runCount` fields from the rules table.

### Prerequisites:
- Verify `@/components/ui/tooltip` exists and accepts a `content` prop. If not, use a simple `title` attribute instead.

### Implementation:

#### 1. Health indicator component
**File**: `apps/web/src/components/rules/rule-health-indicator.tsx` (new file)
**Changes**: Create a small badge component that computes health from rule metadata

```typescript
'use client';

import { cn } from '@/lib/utils';
import { Tooltip } from '@/components/ui/tooltip';

type HealthStatus = 'healthy' | 'stale' | 'failing' | 'pending' | 'disabled';

interface RuleHealthIndicatorProps {
  lastRunAt: string | null;
  lastStatus: string | null;
  mode: string;
  runCount: number;
}

export function computeHealth(props: RuleHealthIndicatorProps): HealthStatus {
  if (props.mode === 'disabled') return 'disabled';
  if (!props.lastRunAt || props.runCount === 0) return 'pending';

  const hoursSinceRun = (Date.now() - new Date(props.lastRunAt).getTime()) / (1000 * 60 * 60);

  if (props.lastStatus === 'failure' || props.lastStatus === 'timeout') return 'failing';
  if (hoursSinceRun > 24) return 'stale';
  return 'healthy';
}

function formatLastRun(lastRunAt: string | null): string {
  if (!lastRunAt) return '';
  const d = new Date(lastRunAt);
  return d.toLocaleDateString([], { month: 'short', day: 'numeric' }) + ', ' +
    d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

const statusConfig: Record<HealthStatus, { color: string; label: string; tooltip: (lastRunAt: string | null) => string }> = {
  healthy: {
    color: 'bg-success',
    label: 'Healthy',
    tooltip: (lastRunAt) => `Evaluated recently with no errors.${lastRunAt ? ` Last run: ${formatLastRun(lastRunAt)}` : ''}`,
  },
  stale: {
    color: 'bg-warning',
    label: 'Stale',
    tooltip: (lastRunAt) => `No evaluation in 24+ hours.${lastRunAt ? ` Last run: ${formatLastRun(lastRunAt)}.` : ''} Check evaluation history below or run a test to diagnose.`,
  },
  failing: {
    color: 'bg-danger',
    label: 'Failing',
    tooltip: (lastRunAt) => `Last evaluation failed or timed out.${lastRunAt ? ` Last run: ${formatLastRun(lastRunAt)}.` : ''} Check evaluation history below for error details, or run a test.`,
  },
  pending: {
    color: 'bg-content-tertiary/40',
    label: 'Pending',
    tooltip: () => 'This rule has not evaluated yet. It will run on its next scheduled interval.',
  },
  disabled: {
    color: 'bg-content-tertiary/40',
    label: 'Disabled',
    tooltip: () => 'This rule is disabled and will not evaluate.',
  },
};

export function RuleHealthIndicator(props: RuleHealthIndicatorProps) {
  const health = computeHealth(props);
  const config = statusConfig[health];

  return (
    <Tooltip content={config.tooltip(props.lastRunAt)}>
      <span
        className="inline-flex items-center gap-1.5"
        aria-label={`Rule health: ${config.label}. ${config.tooltip(props.lastRunAt)}`}
      >
        <span className={cn('h-2 w-2 rounded-full', config.color)} aria-hidden="true" />
        <span className="text-2xs text-content-tertiary">{config.label}</span>
      </span>
    </Tooltip>
  );
}
```

Notes:
- Split previous `'new'` state into `'pending'` (active, awaiting first run) and `'disabled'` — removes ambiguity
- Tooltips include last run timestamp when available (e.g., "Last run: May 7, 3:42 PM")
- Tooltips provide actionable guidance: "Check evaluation history below" / "run a test"
- `aria-label` ensures screen readers announce both status and guidance
- Dot uses `aria-hidden="true"` since it's decorative (label carries the semantics)

#### 2. Integrate into rule detail page header
**File**: `apps/web/src/app/(dashboard)/rules/[id]/page.tsx`
**Changes**: Add `RuleHealthIndicator` next to the rule name/metadata area. Only render after rule data is loaded (avoid flicker).

```tsx
import { RuleHealthIndicator } from '@/components/rules/rule-health-indicator';

{/* Inside the rule header, next to the rule name */}
{rule && (
  <RuleHealthIndicator
    lastRunAt={rule.lastRunAt}
    lastStatus={rule.lastStatus}
    mode={rule.mode}
    runCount={rule.runCount ?? 0}
  />
)}
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `computeHealth` returns `'pending'` when `runCount` is 0 and mode is not 'disabled'
- `computeHealth` returns `'disabled'` when mode is 'disabled'
- `computeHealth` returns `'healthy'` when last run < 24h ago with success status
- `computeHealth` returns `'stale'` when last run > 24h ago with success status
- `computeHealth` returns `'failing'` when lastStatus is 'failure'
- `computeHealth` returns `'failing'` when lastStatus is 'timeout'
- Tooltip for 'stale' includes last run timestamp
- Tooltip for 'failing' includes actionable guidance

### Success Criteria:

#### Automated Verification:
- [ ] Unit tests for `computeHealth` pass
- [ ] TypeScript compiles
- [ ] Linting passes
- [ ] Tooltip component exists at `@/components/ui/tooltip` (verify during implementation)

#### Manual Verification:
- [ ] Rule detail page shows health dot next to rule name (only after data loads)
- [ ] Tooltip displays explanation + timestamp on hover
- [ ] Color correctly reflects rule state
- [ ] Screen reader announces "Rule health: Healthy. Evaluated recently..." on focus
- [ ] "Stale" and "Failing" tooltips guide user to evaluation history or test run

---

## Phase 5: Post-Fix Grace Period for Alert Storms

### Overview
After deploying the bug fix, rules that were silently broken may suddenly trigger. Add a one-time grace period mechanism: when a rule using `repo.open_prs` passes its condition for the first time after the fix deployment, suppress the action for 24 hours and send a notification instead. This prevents alert storms while giving users time to adjust thresholds.

### Prerequisites:

#### 0a. Export SuppressionService from NotificationsModule
**File**: `apps/api/src/modules/notifications/notifications.module.ts`
**Changes**: Add `SuppressionService` to the module's `exports` array. Currently only exports `[NotificationsService, RecipientResolver, EmailQueueService]`.

```typescript
exports: [NotificationsService, RecipientResolver, EmailQueueService, SuppressionService],
```

This is required because EngineModule imports NotificationsModule, and ExecutorService needs to inject SuppressionService. Without this export, NestJS cannot resolve the dependency.

#### 0b. Add `openPrsFixDeployedAt` to centralized config
**File**: `apps/api/src/common/app-config.ts`
**Changes**: Add a new getter for the grace period deployment date (QR-013 compliant).

```typescript
get openPrsFixDeployedAt(): string {
  return process.env.OPEN_PRS_FIX_DEPLOYED_AT ?? '2026-05-08T00:00:00Z';
}
```

#### 0c. Add `createdAt` to `StoredRule` interface
**File**: `apps/api/src/modules/engine/executor.service.ts`
**Changes**: Add `createdAt` field to the `StoredRule` interface (QR-004 compliant — avoids `as unknown as` cast).

```typescript
export interface StoredRule {
  id: string;
  orgId: string;
  name: string;
  mode: string;
  triggerType: string;
  triggerConfig: Record<string, unknown>;
  conditionConfig: Record<string, unknown> | null;
  actionConfig: Record<string, unknown>;
  scheduleGuard?: ScheduleGuard | null;
  packId?: string | null;
  createdAt?: string;  // NEW — needed for grace period date comparison
}
```

### Implementation:

#### 1. Grace period check via SuppressionService
**File**: `apps/api/src/modules/engine/executor.service.ts`
**Changes**: Inject `SuppressionService` (now available via NotificationsModule export added in prerequisite 0a).

Add SuppressionService to constructor:
```typescript
constructor(
  // ... existing deps ...
  private readonly suppressionService: SuppressionService,
) {}
```

Add constant and grace period method:
```typescript
private static readonly GRACE_PERIOD_HOURS = 24;
private static readonly GRACE_PERIOD_MS = ExecutorService.GRACE_PERIOD_HOURS * 3600 * 1000;
// Suppression key TTL: 30 days (much longer than grace period).
// This ensures the key outlives the grace period code. If we used 24h,
// the key would expire and the grace period would re-trigger on the next evaluation.
private static readonly SUPPRESSION_TTL_MS = 30 * 24 * 3600 * 1000;
// Only apply grace period to rules created before this fix was deployed.
// Rules created after this date already see correct values — no grace period needed.
private static readonly OPEN_PRS_FIX_DEPLOYED_AT = new Date(appConfig.openPrsFixDeployedAt ?? '2026-05-08T00:00:00Z');

/**
 * Returns true if this rule's first trigger should be delayed (grace period).
 *
 * SuppressionService.isSuppressed() behavior:
 *   - First call for a key → sets key with TTL, returns FALSE ("not suppressed yet")
 *   - Subsequent calls → key exists, returns TRUE ("already suppressed")
 *
 * We want grace period on the FIRST trigger only, so:
 *   - isSuppressed returns false → first time → grace period applies → return true
 *   - isSuppressed returns true  → already seen → no grace period → return false
 */
private async checkOpenPrsGracePeriod(rule: StoredRule): Promise<boolean> {
  const condConfig = rule.conditionConfig as { check?: string } | null;
  if (condConfig?.check !== 'repo.open_prs') return false;

  // Only apply to rules that existed before the fix — new rules see correct data
  if (rule.createdAt && new Date(rule.createdAt) >= ExecutorService.OPEN_PRS_FIX_DEPLOYED_AT) {
    return false;
  }

  const isFirstTrigger = !(await this.suppressionService.isSuppressed(
    rule.orgId,
    'grace:open-prs-fix',
    rule.id,
    ExecutorService.SUPPRESSION_TTL_MS,  // 30 days — outlives the grace period code
  ));

  return isFirstTrigger;
}
```

**Configuration**: Add `openPrsFixDeployedAt` to `app-config.ts` (complies with QR-013). Set to the deployment date of this fix. After 24h has passed for all orgs, this code path becomes a no-op (suppression keys all exist or have expired). Can be removed in a future cleanup.

In `executeRule()`, after condition passes and before action execution (inside the guard closure, after line 136):
```typescript
if (actualRule.conditionConfig) {
  const condResult = this.conditionService.evaluate(...);
  if (!condResult.passed) { /* existing skip logic */ }

  // Grace period check — after condition passes, before action
  const inGracePeriod = await this.checkOpenPrsGracePeriod(actualRule);
  if (inGracePeriod) {
    await this.executionsService.complete(execution.id, 'skipped', {
      conditionResult: true,
      conditionData,
      actionResult: {
        gracePeriod: true,
        reason: 'First trigger after system update — 24h delay to prevent alert fatigue',
        gracePeriodExpiresAt: new Date(Date.now() + ExecutorService.GRACE_PERIOD_MS).toISOString(),
      },
    });
    // Fire-and-forget notification (QR-009 compliant)
    const gracePeriodExpiresAt = new Date(Date.now() + ExecutorService.GRACE_PERIOD_MS);
    void this.notificationsService.notify({
      orgId: actualRule.orgId,
      category: 'rule',
      title: `Rule "${actualRule.name}" delayed (first run after fix)`,
      body: `We fixed a bug that was preventing open PR count rules from working correctly. Your rule now detects ${conditionData} open PRs. To prevent alert fatigue, the first action is delayed until ${gracePeriodExpiresAt.toLocaleString('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}. The rule will trigger normally on the next evaluation after that — no action needed unless you want to adjust the threshold.`,
      actionUrl: `/rules/${actualRule.id}`,
      resourceType: 'rule',
      resourceId: actualRule.id,
      severity: 'warning',
      recipients: await this.recipientResolver.resolve(actualRule.orgId, 'rule'),
    }).catch((err) => log.error({ err, ruleId: actualRule.id }, 'Failed to send grace period notification'));
    return;
  }
}
```

Notes:
- Uses `SuppressionService` which already has Redis + in-memory fallback (satisfies QR-005 concern)
- SuppressionService available via NotificationsModule export (added in prerequisite 0a)
- Notification is fire-and-forget with `void ... .catch(log.error)` — satisfies QR-009 and QR-011 (DB write completes regardless of notification failure)
- Notification severity is `'warning'` (not 'info') — signals action needed
- Copy explicitly mentions "bug fix" so users understand why a previously-silent rule suddenly triggered
- Includes exact expiration timestamp so users know when normal execution resumes
- Grace period hours (`GRACE_PERIOD_HOURS`) used in notification body; suppression key uses separate 30-day TTL (`SUPPRESSION_TTL_MS`) to prevent key expiry re-triggering the grace period
- `gracePeriodExpiresAt` stored in execution record for UI display (this is the user-facing 24h delay, not the key TTL)
- **Only applies to rules created BEFORE the fix deployment** — new rules (created after fix) see correct data immediately and should fire normally
- Deployment date configured via `appConfig.openPrsFixDeployedAt` (QR-013 compliant)
- SuppressionService.isSuppressed logic is clearly documented: first call = returns false = grace period applies; subsequent calls = returns true = proceed normally

#### 2. Declare conditionData in outer scope for event emission
**File**: `apps/api/src/modules/engine/executor.service.ts`
**Changes**: Move `conditionData` declaration before the execution guard closure so it's accessible for the event emission at line 213.

```typescript
// Before the guard closure (around line 92)
let outerConditionData: unknown = triggerData;
let outerActionResult: Record<string, unknown> | undefined;

try {
  await this.executionGuardService.execute(async () => {
    let conditionData: unknown = triggerData;

    // ... condition fetch logic ...
    if (actualRule.conditionConfig && actualRule.triggerType !== 'webhook') {
      conditionData = await this.integrationBridge.fetchData(...);
      // Update outer variable IMMEDIATELY after fetch so event emission
      // always has the latest data — even if action execution fails later
      outerConditionData = conditionData;
    }

    // ... condition evaluation, grace period check ...
    // If grace period triggers:
    //   outerActionResult = { gracePeriod: true, ... };
    //   return; (early exit — event still emits with gracePeriod flag)

    // ... action execution ...
    // After successful action:
    //   outerActionResult = actionResult;
  }, { timeoutMs: 30_000 });
} catch (error) { /* existing error handling — outerConditionData/outerActionResult have last known values */ }

// Event emission (line 213) now has access to condition context + actionResult:
this.eventEmitter.emit('rule.execution.completed', {
  ruleId: actualRule.id,
  orgId: actualRule.orgId,
  packId: actualRule.packId ?? null,
  mode: actualRule.mode,
  triggerData,
  conditionData: outerConditionData,
  conditionConfig: actualRule.conditionConfig,
  actionResult: outerActionResult,  // includes gracePeriod flag if applicable
});
```

Notes:
- `outerConditionData` is updated as early as possible (immediately after fetch) so it captures the data even if execution fails downstream
- `outerActionResult` is set inside the closure — for grace period skips it includes `{ gracePeriod: true }`, for normal executions it holds the action result
- Event emission only runs on success path (existing code at line 212 is inside a `try` that only reaches this point if no error was caught)
- Event emission uses whatever the latest captured values are

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- Grace period triggers on first condition pass for `repo.open_prs` rules created before fix deployment
- Grace period does NOT trigger for rules created AFTER fix deployment date
- Grace period does NOT trigger for checks other than `repo.open_prs`
- Grace period only fires once per rule (subsequent evaluations proceed normally — SuppressionService returns true)
- Grace period works when Redis is unavailable (SuppressionService in-memory fallback)
- Execution is recorded as 'skipped' with `gracePeriod: true` and `gracePeriodExpiresAt` in actionResult
- Notification is fire-and-forget (test that notification failure doesn't prevent execution completion)
- Notification severity is 'warning'
- `outerConditionData` is accessible for event emission after guard completes
- Event payload includes `conditionData` and `conditionConfig` after successful execution

#### Integration Tests:
- Full flow: rule evaluates with fixed open_prs → first time skipped with notification → second time fires normally

### Success Criteria:

#### Automated Verification:
- [ ] Unit tests pass
- [ ] TypeScript compiles
- [ ] Linting passes
- [ ] SuppressionService is injectable in ExecutorService (via NotificationsModule)

#### Manual Verification:
- [ ] After deploying fix, first rule evaluation with `repo.open_prs > N` where actual > N results in skip + notification
- [ ] Second evaluation fires the action normally
- [ ] Notification says "delayed (first run after update)" with warning severity
- [ ] Evaluation history shows amber dot + "Grace period: would have triggered" for skipped run
- [ ] Redis unavailable → grace period still works via in-memory fallback (action proceeds if fallback fails)

---

## Phase 6: Rich Alert Context in Notifications

### Overview
When a `repo.open_prs` rule triggers, include the actual count, threshold, and a direct link to the repo's PR page in the notification. Enhance the existing notification-trigger processor to include richer context for rule executions.

### Implementation:

#### 1. Enhance notification body builder
**File**: `apps/api/src/modules/notifications/notification-trigger.processor.ts`
**Changes**: Add a helper method that builds rich notification bodies when condition context is available. This is used by the existing `rule_failure` handler when condition data is passed through.

```typescript
private buildRuleNotificationBody(
  rule: { name: string; conditionConfig?: Record<string, unknown> | null },
  conditionData: unknown,
): string {
  const condConfig = rule.conditionConfig;
  if (!condConfig) return `Rule "${rule.name}" triggered.`;

  const check = condConfig.check as string | undefined;
  const operator = condConfig.operator as string | undefined;
  const threshold = condConfig.value ?? 'N/A';
  const repo = condConfig.repo as string | undefined;

  if (check === 'repo.open_prs' && typeof conditionData === 'number' && repo) {
    return `${conditionData} open PRs in ${repo} (threshold: ${operator ?? '>'} ${threshold}). Review at github.com/${repo}/pulls`;
  }

  if (typeof conditionData === 'number') {
    return `Rule "${rule.name}" triggered. Current value: ${conditionData}, threshold: ${operator ?? '>'} ${threshold}`;
  }

  return `Rule "${rule.name}" triggered. Current value: ${JSON.stringify(conditionData)}, threshold: ${operator ?? '>'} ${threshold}`;
}
```

#### 2. Update rule execution event emission (done in Phase 5)
The event payload change in Phase 5 (adding `conditionData` and `conditionConfig` to `rule.execution.completed`) enables downstream processors to access condition context.

#### 3. Wire rich body into rule success notifications
**File**: `apps/api/src/modules/notifications/notification-trigger.processor.ts`
**Changes**: First, verify no existing `@OnEvent('rule.execution.completed')` handler exists in this file. If one exists, update it. If none exists, add the handler below.

The handler:
- Only fires for live mode (not shadow)
- Skips grace-period executions (prevents duplicate notifications — grace period already sends its own)
- Uses 1-hour suppression to prevent spam from frequently-triggering rules
- Skips if no conditionConfig (nothing useful to report)

```typescript
@OnEvent('rule.execution.completed', { async: true })
async handleRuleExecutionCompleted(payload: {
  ruleId: string;
  orgId: string;
  mode: string;
  conditionData?: unknown;
  conditionConfig?: Record<string, unknown> | null;
  actionResult?: Record<string, unknown>;
}) {
  // Only notify for live mode executions
  if (payload.mode !== 'live') return;
  if (!payload.conditionConfig) return;
  // Skip grace-period executions — they send their own notification
  if (payload.actionResult?.gracePeriod === true) return;

  // Build rich notification body if condition data is available
  const rule = await this.rulesService.findById(payload.ruleId);
  if (!rule) return;

  const body = this.buildRuleNotificationBody(
    { name: rule.name, conditionConfig: payload.conditionConfig },
    payload.conditionData,
  );

  // Use existing notification with suppression (1 hour window)
  const suppressed = await this.suppressionService.isSuppressed(
    payload.orgId,
    'rule-success',
    payload.ruleId,
    3_600_000,
  );
  if (suppressed) return;

  await this.notificationsService.notify({
    orgId: payload.orgId,
    category: 'rule',
    title: `Rule "${rule.name}" triggered`,
    body,
    actionUrl: `/rules/${payload.ruleId}`,
    resourceType: 'rule',
    resourceId: payload.ruleId,
    severity: 'info',
    recipients: await this.recipientResolver.resolve(payload.orgId, 'rule'),
  });
}
```

**Important**: The event emission must also include `actionResult` in the payload for the grace-period skip check to work. Update the event emission in Phase 5 Section 2 to also pass the execution's action result (or a flag indicating grace period).

Notes:
- Only fires for `mode: 'live'` — shadow evaluations don't notify
- Uses 1-hour suppression window to prevent spam from frequently-triggering rules
- `threshold` has `?? 'N/A'` fallback for malformed conditionConfig
- Rich body for `repo.open_prs` includes count, threshold, and direct GitHub link
- Generic fallback for other checks still shows useful context

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `buildRuleNotificationBody` returns rich message for `repo.open_prs` with count, repo, and threshold
- `buildRuleNotificationBody` returns generic message for non-PR numeric checks
- `buildRuleNotificationBody` handles missing threshold gracefully (shows 'N/A')
- `buildRuleNotificationBody` handles null conditionConfig (returns simple message)
- `rule.execution.completed` event includes conditionData and conditionConfig
- Event handler only notifies for live mode (skips shadow)
- Event handler skips grace-period executions (actionResult.gracePeriod === true)
- Event handler respects 1-hour suppression window
- No existing `@OnEvent('rule.execution.completed')` handler conflicts (verify before adding)

### Success Criteria:

#### Automated Verification:
- [ ] Unit tests pass
- [ ] TypeScript compiles
- [ ] No existing `@OnEvent('rule.execution.completed')` handler in notification-trigger.processor.ts (verify before adding)

#### Manual Verification:
- [ ] Trigger a `repo.open_prs > 5` rule → notification shows "12 open PRs in owner/repo (threshold: > 5)"
- [ ] Notification includes link to GitHub PRs page
- [ ] Same rule triggering twice within 1 hour → only one notification sent
- [ ] Grace-period execution → no duplicate notification from Phase 6 handler

---

## Testing Strategy

Tests are written alongside implementation in each phase (TDD approach). Key testing principles:

- **Phase 1**: Core bug fix — must have 100% coverage on the new Search API path
- **Phase 2**: New endpoint + UI integration — test endpoint independently, test helper functions, manual test the UI
- **Phase 3**: Data retrieval — test query correctness, limit bounds, and module dependencies
- **Phase 4**: Pure function — unit test `computeHealth` exhaustively with all state combinations
- **Phase 5**: Service interaction — mock SuppressionService for unit tests, verify grace period logic and notification fire-and-forget
- **Phase 6**: String formatting + event handling — unit test the notification body builder and event listener

## Performance Considerations

1. **Search API rate limits**: GitHub Search API allows 30 requests/min (authenticated). Since rules evaluate on cron schedules (typically every 5-15 min), this is well within limits. If an org has many rules checking `repo.open_prs` on different repos simultaneously, they could hit limits. Mitigation: the existing execution guard service has a 30s timeout; rate limit errors will surface as `failure` status in evaluation history.

2. **Preview check endpoint**: Fetches live data on condition editor interaction. To prevent spam:
   - 500ms debounce in the frontend prevents rapid-fire calls
   - No server-side caching needed — endpoint is fast (single API call) and called only during rule editing (low frequency)

3. **Evaluation history query**: Uses existing composite index `idx_executions_org_rule_started` on `(orgId, ruleId, startedAt)`. Query filters on both `orgId` and `ruleId` and is bounded by `limit(30)`. No performance concern.

4. **Grace period suppression**: Single Redis SET NX call (O(1)). Falls back to in-memory Map if Redis unavailable. No performance concern.

## Quality Rules Compliance (REQUIRED)

| Rule | Relevant? | How Satisfied |
|------|-----------|---------------|
| QR-001: No sequential loop updates | No | No loop updates in this implementation |
| QR-002: All queries must have limits | Yes | `findByRule` uses `.limit(limit)` with max 100; preview endpoint returns single value |
| QR-003: No raw parseInt | Yes | Phase 3 uses `parseInt(limitParam ?? '30', 10) \|\| 30` with `Math.min/Math.max` bounds (fallback + clamp) |
| QR-004: JSONB typed access | Yes | `actionResult` accessed via typed cast `(ev.actionResult as Record<string, unknown>)?.gracePeriod`; `createdAt` accessed via `StoredRule` interface (added in prerequisite 0c); conditionConfig accessed with explicit field casts |
| QR-005: Rate limiting fails closed | Yes | Grace period uses SuppressionService which has Redis + in-memory fallback (fails closed — if both fail, suppression returns true) |
| QR-006: Dedup/idempotency TTL | Yes | Grace period uses SuppressionService with explicit 30-day TTL (SUPPRESSION_TTL_MS); Phase 6 uses 3,600,000ms suppression |
| QR-007: Token validation | No | No new token handling |
| QR-008: Public endpoints rate limited | Yes | Preview endpoint (authenticated) uses custom `PreviewCheckThrottleGuard` with Redis + in-memory fallback (10 req/60s per user) |
| QR-009: Fire-and-forget logging | Yes | Grace period notification uses `void notify(...).catch(err => log.error(...))` |
| QR-010: Loops/waits have timeouts | No | No new loops or waits |
| QR-011: DB commit before fallible side-effect | Yes | Grace period: execution record saved first (DB), then notification sent fire-and-forget. Notification failure doesn't affect execution state. |
| QR-012: No hardcoded string literals | Yes | Grace period hours extracted to `GRACE_PERIOD_HOURS` constant; check name `'repo.open_prs'` matches provider definition |
| QR-013: Centralized config | Yes | Grace period deployment date uses `appConfig.openPrsFixDeployedAt` (not raw process.env) |
| QR-014: Distinct states | Yes | Grace period skip: `status: 'skipped'` with `actionResult.gracePeriod: true` + `gracePeriodExpiresAt` — clearly distinguishable from condition-not-met skips (which have `conditionResult: false`) |
| QR-015: Bulk-load before loop | No | No loop processing |

## Migration Notes

- **No database migration required** — all new functionality uses existing tables and columns
- **Module export change**: Add `SuppressionService` to NotificationsModule exports (Phase 5 prerequisite 0a)
- **New file**: `apps/api/src/common/guards/preview-check-throttle.guard.ts` — custom throttle guard for preview endpoint (Phase 2)
- **Module dependency**: Ensure ExecutionsModule exports ExecutionsService; RulesModule imports ExecutionsModule
- **Config addition**: Add `openPrsFixDeployedAt` getter to `app-config.ts` with the deployment date (e.g., `'2026-05-08T00:00:00Z'`) and env var `OPEN_PRS_FIX_DEPLOYED_AT`. Grace period only applies to rules created before this date.
- **StoredRule interface**: Add `createdAt?: string` field (prerequisite 0c) — avoids unsafe `as unknown as` cast
- **Grace period suppression key**: Namespaced `grace:open-prs-fix:{ruleId}` with 30-day TTL (not 24h — key must outlive the grace period code to prevent re-triggering after expiry)
- **Grace period removal**: After 30 days post-deployment, the grace period code path is dead (all keys exist as "already seen"). Can be removed in future cleanup.
- **Backwards compatible** — existing rules continue to work; the fix only changes the return value of `repo.open_prs`
- **Rollback safe** — if reverted, `repo.open_prs` goes back to returning 0/1 (broken but not worse than before)

## References

- Original issue: GitHub issue #332
- Audit baseline: `docs/context/audit-baseline.md` (line 46)
- GitHub provider: `apps/api/src/modules/integrations/providers/github.provider.ts:196-200`
- Working pattern: `apps/api/src/modules/integrations/providers/github.provider.ts:191-194`
- Condition editor: `apps/web/src/components/rule-builder/condition-editor.tsx`
- Rule detail page: `apps/web/src/app/(dashboard)/rules/[id]/page.tsx`
- Executor service: `apps/api/src/modules/engine/executor.service.ts`
- Suppression service: `apps/api/src/modules/notifications/suppression.service.ts`
- Executions schema: `packages/db/src/schema/executions.ts`
- GitHub Search API docs: https://docs.github.com/en/rest/search/search?apiVersion=2022-11-28#search-issues-and-pull-requests
