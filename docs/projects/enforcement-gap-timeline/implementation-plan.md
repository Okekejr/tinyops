## AI Context Summary

- **Purpose**: Implement enforcement gap timeline showing when policy enforcement was degraded and which PRs merged unverified during those windows
- **Use When**: Building issue #318 — the Coverage Gaps feature (backend aggregation, CSV export, timeline UI, notifications, discovery entry points)
- **Key Components**: policy-webhook.service.ts, enforcement.service.ts, policies controller, api-client.ts, policy detail page, sidebar, notification service, export service
- **Critical Dependencies**: policyEvaluations table, policyWebhookDeliveries table, policies table (circuitBreakerTrippedAt), existing export infrastructure (BullMQ), notification service (EventEmitter2 + suppression)
- **Common Patterns**: BullMQ async jobs, Drizzle ORM queries, NestJS guards/decorators/audit, Framer Motion presets (dashboardBlur, staggerItem), Tabs component (underline variant), StatCard, EmptyState
- **Related Files**: `packages/db/src/schema/policy-evaluations.ts`, `packages/db/src/schema/policy-webhook-deliveries.ts`, `packages/shared/src/types/policy-webhook.ts`, `apps/api/src/modules/policies/policy-webhook.service.ts:401-424`, `apps/web/src/app/(dashboard)/policies/[id]/page.tsx`, `docs/context/quality-rules.md`

# Enforcement Gap Timeline Implementation Plan

## Skills To Be Used

- **manage-tests**: Use when implementing test files for each phase (unit tests for gap aggregation service, integration tests for API endpoints, component tests for frontend)

## Overview

Build a **Coverage Gaps** feature that detects periods of degraded policy enforcement, identifies which PRs merged unverified during those windows, and provides actionable tools (re-check, export, notifications) so users can maintain compliance confidence. This addresses the #1 trust-building finding from the consumer review of #304.

## Current State Analysis

### What Exists:
- `getEnforcementGaps()` at `apps/api/src/modules/policies/policy-webhook.service.ts:401-424` — returns flat list of 50 `evaluation_failed` deliveries (not time windows)
- `EnforcementGap` type at `packages/shared/src/types/policy-webhook.ts:54-62` — only captures individual delivery failures
- `GET /api/policy-webhooks/enforcement-gaps` endpoint at `apps/api/src/modules/policies/policy-webhook-settings.controller.ts:160-164`
- `apiClient.getEnforcementGaps()` at `apps/web/src/lib/api-client.ts:964-967`
- Circuit breaker fields on `policies` table: `circuitBreakerTrippedAt`, `circuitBreakerTripCount`
- `policyEvaluations.status` tracking: `'evaluated'`, `'error'`, `'timeout'`, `'circuit_breaker_skip'`
- `policyWebhookDeliveries.evalStatus` tracking: `'evaluation_failed'`, `'completed'`, etc.
- Indexes: `idx_policy_evals_status` on (policyId, status), `idx_policy_evals_policy_time` on (policyId, evaluatedAt)
- Export infrastructure: BullMQ queue, async progress tracking, download URL generation
- Notification service: categories include `system_alerts`, EventEmitter2 listener, suppression with TTL

### What's Missing:
- Time-window aggregation logic (grouping consecutive failures into gap windows)
- Merge status tracking (knowing if a PR actually merged during the gap)
- Retroactive check status (marking gap PRs as "verified after the fact")
- Frontend UI (no timeline visualization, no gap detail cards, no aggregate view)
- Gap-specific notifications (start/end alerts)
- Discovery entry points (sidebar, banners, OpsHealthStrip links)
- CSV export specific to enforcement gaps
- Deep-linkable URLs with filter persistence

### Key Discoveries:
- `policy-webhook.service.ts:401-424` only queries `policyWebhookDeliveries` with `evalStatus='evaluation_failed'` — misses timeouts and circuit breaker skips from `policyEvaluations`
- `policyWebhookDeliveries` has no `policyId` column — correlation must go through `policyEvaluations` or be inferred from repo+prNumber+timestamp
- Circuit breaker trips are on the `policies` table but individual `circuit_breaker_skip` evaluations are logged to `policyEvaluations`
- Existing `EvaluationTimeline` component (78 lines) is horizontal ticks, not suitable for gap windows — need new `CoverageRibbon` component
- Export service uses BullMQ with `data-export` queue — gap export can reuse this infrastructure
- Notification service has `system_alerts` category — gap alerts fit here
- `OpsHealthStrip` already shows "Policies" indicator with `degraded`/`failing` status — can link to gaps page

## What We're NOT Doing

- Real-time gap detection via WebSocket (polling is sufficient for MVP)
- GitHub API calls to fetch PR metadata at display time (too expensive; store what we have)
- Historical backfill of gaps from before this feature ships (only gaps detected going forward)
- Custom compliance report templates (CSV with fixed columns is sufficient)
- Gap prevention/auto-remediation (this is observability, not mitigation)
- Materialized view or separate `enforcement_gaps` table (compute on-read from existing data; no migration needed for gap storage)

## Implementation Approach

**Strategy:** Compute gap windows on-read by querying `policyEvaluations` (status in error/timeout/circuit_breaker_skip) and grouping consecutive failures within a 5-minute proximity window. Cross-reference with `policyWebhookDeliveries` for PR merge metadata. No new tables needed for gap storage — the data already exists.

**Key architectural decision:** Gaps are computed, not stored. This avoids schema migrations, ensures accuracy against source data, and eliminates sync issues. Performance is managed via existing indexes + query-time date filters.

**PR metadata limitation:** `policyWebhookDeliveries` stores only `repo`, `prNumber`, `receivedAt`, and `evalStatus`. Rich PR metadata (title, mergedAt, mergedBy, additions, deletions, commitCount) is NOT stored in any table. For v1, AffectedPR rows will show repo, PR number (linked to GitHub), sha (from policyEvaluations), and retroCheck status. PR title and diff stats will be `null` unless enriched via GitHub API in a future iteration. The `sha` field comes from `policyEvaluations` (joined by repo+prNumber within the gap time window), not from deliveries.

---

## Phase 1: Shared Types & Gap Aggregation Service

### Overview
Define the shared type contracts and build the backend service that computes gap windows from existing data. This is the foundation everything else depends on.

### Implementation:

#### 1. Shared Types
**File**: `packages/shared/src/types/enforcement-gap.ts` (NEW)
**Changes**: Define all types for the gap feature

```typescript
export type GapCause =
  | 'circuit_breaker'
  | 'timeout_cluster'
  | 'error_cluster'
  | 'api_failure'
  | 'policy_paused_by_system';

export interface AffectedPR {
  repo: string;
  prNumber: number;
  sha: string; // from policyEvaluations (joined via repo+prNumber within gap window)
  receivedAt: string; // from policyWebhookDeliveries — when the webhook arrived
  prUrl: string; // constructed: https://github.com/${repo}/pull/${prNumber}
  retroChecked: boolean;
  retroCheckedAt: string | null;
  // Fields below are nullable — populated via optional GitHub API enrichment (v2)
  // Not available from DB alone; requires GitHub REST call per PR
  prTitle: string | null;
  mergedAt: string | null;
  mergedBy: string | null;
  additions: number | null;
  deletions: number | null;
  commitCount: number | null;
}

export interface EnforcementGapWindow {
  id: string;
  policyId: string;
  policyName: string;
  policySlug: string;
  enforcementLevel: string;
  startedAt: string;
  endedAt: string | null;
  durationMs: number;
  cause: GapCause;
  causeDetail: string;
  affectedPRs: AffectedPR[];
  affectedPRCount: number;
  resolved: boolean;
  evaluationIds: string[];
}

export interface GapSummary {
  totalGaps: number;
  totalGapDurationMs: number;
  totalAffectedPRs: number;
  unresolvedPRs: number;
  longestGap: {
    durationMs: number;
    policyName: string;
    startedAt: string;
  } | null;
  policiesAffected: number;
}

export interface GapTimelineResponse {
  gaps: EnforcementGapWindow[];
  summary: GapSummary;
  timeRange: { from: string; to: string };
  pagination: { total: number; limit: number; offset: number };
}

export interface GapExportRequest {
  from: string;
  to: string;
  policyId?: string;
  cause?: GapCause;
  format: 'csv';
}
```

#### 2. Update Shared Types Index
**File**: `packages/shared/src/types/index.ts`
**Changes**: Add export for new types

```typescript
export * from './enforcement-gap';
```

#### 3. Gap Aggregation Service
**File**: `apps/api/src/modules/policies/enforcement-gap.service.ts` (NEW)
**Changes**: Core service computing gap windows from existing data

Key methods:
- `getGapsForPolicy(orgId, policyId, from, to, limit, offset)` — single policy gaps
- `getAggregateGaps(orgId, from, to, policyId?, cause?, limit, offset)` — cross-policy
- `getSummary(orgId, from, to, policyId?)` — aggregate stats
- `recheckGap(orgId, gapId)` — trigger re-evaluation for all PRs in a gap window

**Gap detection algorithm:**
1. Query `policyEvaluations` WHERE `status IN ('error', 'timeout', 'circuit_breaker_skip')` AND `evaluatedAt BETWEEN from AND to`, ordered by `evaluatedAt ASC`
2. Group into windows: consecutive failures for the same policy where the gap between any two is < 5 minutes
3. For each window, determine `cause` by majority status (circuit_breaker_skip → `circuit_breaker`, timeout → `timeout_cluster`, error → `error_cluster`)
4. Generate `causeDetail` in plain language (e.g., "GitHub API was unreachable for 47 minutes" or "Automatic pause after 5 consecutive timeouts")
5. Find `endedAt`: first successful evaluation for same policy after the window's last failure
6. Cross-reference with `policyWebhookDeliveries` to find PRs that were delivered during the window (match by orgId + receivedAt BETWEEN startedAt AND endedAt) AND where `evalStatus NOT IN ('evaluated')` — this ensures only PRs that actually went unverified are included, filtering out deliveries that succeeded before or after the gap. Note: the successful evalStatus value is `'evaluated'` (not `'completed'`). Valid non-success values: `'evaluation_failed'`, `'queue_failed'`, `'pending'`, `'retrying'`, `null`
7. Construct `prUrl` from repo + prNumber: `https://github.com/${repo}/pull/${prNumber}`
8. Mark `retroChecked` by checking if a successful evaluation exists for same repo+prNumber+sha after the gap ended. Note: `sha` is on `policyEvaluations` (not `policyWebhookDeliveries`), so retroCheck requires: find the evaluation record for this delivery's repo+prNumber during the gap window → get its sha → check if a later evaluation with status='evaluated' exists for that repo+prNumber+sha

**Performance constraints:**
- All queries filtered by `orgId` + date range (existing indexes cover this)
- Limit window computation to max 200 failure records per query (paginate if more)
- Use `idx_policy_evals_policy_time` index for time-range queries
- Use `idx_policy_evals_status` for status filtering
- Target: < 500ms for 30-day window on org with ~1000 evaluations/week
- **Response caching**: Cache computed gap results with 60s TTL keyed by `orgId + from + to + policyId + cause`. Invalidate on new evaluation records. This prevents repeated expensive computations when multiple users view the same page or a user refreshes

#### 4. Gap ID Generation
Gap windows are computed, not stored, so IDs must be deterministic and stable:
- `gapId = sha256(policyId + firstEvaluationId).substring(0, 16)` where `firstEvaluationId` is the ID of the first failure record in the window
- Using the first evaluation's ID (rather than `startedAt` timestamp) ensures stability even if late-arriving records shift the computed window boundary
- This ensures the same gap always gets the same ID for deep-linking

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `enforcement-gap.service.spec.ts`:
  - Window grouping: 3 failures within 5 min → 1 window
  - Window splitting: failures 10 min apart → 2 separate windows
  - Cause detection: majority circuit_breaker_skip → cause is `circuit_breaker`
  - Cause detection: majority timeout → cause is `timeout_cluster`
  - Duration calculation: endedAt - startedAt
  - Ongoing gap: no successful eval after → endedAt is null, resolved is false
  - Affected PRs: only deliveries within window timeframe are included
  - RetroChecked: PR with successful eval after gap → retroChecked = true
  - Summary aggregation: totals calculated correctly across multiple gaps
  - Pagination: limit/offset applied to computed windows
  - Empty result: no failures → empty gaps array, zero summary
  - Gap ID stability: same inputs always produce same ID

#### Integration Tests:
- `enforcement-gap.integration.spec.ts`:
  - Full flow: seed evaluations → query gaps → verify correct windows
  - Cross-policy aggregate: multiple policies with overlapping gaps
  - Date range filtering: only gaps within range returned
  - Performance: 1000 evaluations queries in < 500ms

### Success Criteria:

#### Automated Verification:
- [x] All unit tests pass
- [ ] Integration tests pass
- [x] TypeScript compiles with no errors (`pnpm --filter @tinyops/shared build`)
- [x] Linting passes

#### Manual Verification:
- [ ] Seed test data with known gap patterns and verify computed windows match expected output
- [x] Verify gap IDs are deterministic (same query twice → same IDs)

---

## Phase 2: API Endpoints

### Overview
Expose the gap aggregation service through REST endpoints following existing controller patterns (guards, audit decorators, role checks).

### Implementation:

#### 1. Gap Controller
**File**: `apps/api/src/modules/policies/enforcement-gap.controller.ts` (NEW)
**Changes**: New controller with all gap-related endpoints

```typescript
@Controller('api/policies')
@UseGuards(JwtGuard, RoleFreshnessGuard, OrgGuard, RolesGuard)
export class EnforcementGapController {
  // GET /api/policies/gaps — aggregate across all policies
  // GET /api/policies/:id/gaps — single policy gaps
  // POST /api/policies/gaps/export — CSV export (creates background job)
  // POST /api/policies/gaps/:gapId/recheck — re-evaluate PRs in a gap
}
```

**Endpoint details:**

**GET /api/policies/gaps**
- Query params: `from` (ISO date, required), `to` (ISO date, required), `policyId` (optional), `cause` (optional GapCause), `limit` (default 20, max 100), `offset` (default 0)
- Returns: `GapTimelineResponse`
- Validation: Zod schema for query params, `from` must be before `to`, max range 90 days

**GET /api/policies/:id/gaps**
- Query params: `from`, `to`, `limit`, `offset`
- Returns: `GapTimelineResponse` filtered to single policy
- Validates policy belongs to org

**POST /api/policies/gaps/export**
- Body: `{ from, to, policyId?, cause?, format: 'csv' }`
- Uses existing export infrastructure (BullMQ queue)
- Returns: `{ exportId, status }` immediately
- POST is correct since this is a state-changing action (creates a background job)
- CSV columns: gap_id, policy_name, enforcement_level, started_at, ended_at, duration_minutes, cause, cause_detail, affected_pr_count, affected_prs (semicolon-separated "repo#number" list), resolved

**POST /api/policies/gaps/:gapId/recheck**
- Body: `{ from, to }` (to reconstruct the gap window for ID matching)
- Internally calls `PolicyEvaluationQueueService.queueReEvaluation(orgId, repo, prNumber)` for each affected PR in the gap (this is the same service method used by the existing `POST /api/policy-webhooks/re-evaluate` endpoint at `policy-webhook-settings.controller.ts:147-158`)
- **Batch cap**: Maximum 25 PRs per recheck request. If gap has more, return `{ queued: 25, total: N, truncated: true, prs: [...] }` and UI shows "25 of N PRs queued. Run again to check more."
- Returns: `{ queued: number, total: number, truncated: boolean, prs: Array<{ repo, prNumber }> }`
- Uses BullMQ rate-limited queue to avoid GitHub API abuse
- Role: owner or admin only
- Audit: `{ action: 'policy.gap_recheck', resourceType: 'policy' }`

#### 2. Zod Validation Schemas
**File**: `apps/api/src/modules/policies/dto/enforcement-gap.dto.ts` (NEW)

```typescript
import { z } from 'zod';

export const gapQuerySchema = z.object({
  from: z.string().datetime(),
  to: z.string().datetime(),
  policyId: z.string().uuid().optional(),
  cause: z.enum(['circuit_breaker', 'timeout_cluster', 'error_cluster', 'api_failure', 'policy_paused_by_system']).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  offset: z.coerce.number().int().min(0).default(0),
});

export const gapExportBodySchema = z.object({
  from: z.string().datetime(),
  to: z.string().datetime(),
  policyId: z.string().uuid().optional(),
  cause: z.enum(['circuit_breaker', 'timeout_cluster', 'error_cluster', 'api_failure', 'policy_paused_by_system']).optional(),
  format: z.literal('csv'),
});

export const gapRecheckSchema = z.object({
  from: z.string().datetime(),
  to: z.string().datetime(),
});
```

#### 3. Register Controller in Module
**File**: `apps/api/src/modules/policies/policies.module.ts`
**Changes**: Add `EnforcementGapController` and `EnforcementGapService` to module providers/controllers

#### 3b. Deprecate Old Endpoint
**File**: `apps/api/src/modules/policies/policy-webhook-settings.controller.ts`
**Changes**: Remove the existing `GET /api/policy-webhooks/enforcement-gaps` endpoint (lines 160-164) as the new endpoints fully supersede it.
**File**: `apps/web/src/lib/api-client.ts`
**Changes**: Remove the existing `getEnforcementGaps()` method (lines 964-967) and replace usages with the new `getEnforcementGapTimeline()` method.

#### 4. Export Processor Extension
**File**: `apps/api/src/modules/export/export.service.ts`
**Changes**: Add `'enforcement_gaps'` to supported export types, implement gap-specific CSV generation using the gap aggregation service

#### 5. API Client Updates
**File**: `apps/web/src/lib/api-client.ts`
**Changes**: Add new client methods

```typescript
getEnforcementGapTimeline: (params: {
  from: string;
  to: string;
  policyId?: string;
  cause?: string;
  limit?: number;
  offset?: number;
}) =>
  request<import('@tinyops/shared').GapTimelineResponse>(
    `/api/policies/gaps?${new URLSearchParams(
      Object.entries(params).filter(([, v]) => v != null).map(([k, v]) => [k, String(v)])
    ).toString()}`
  ),

getPolicyGaps: (policyId: string, params: { from: string; to: string; limit?: number; offset?: number }) =>
  request<import('@tinyops/shared').GapTimelineResponse>(
    `/api/policies/${policyId}/gaps?${new URLSearchParams(
      Object.entries(params).filter(([, v]) => v != null).map(([k, v]) => [k, String(v)])
    ).toString()}`
  ),

exportEnforcementGaps: (params: { from: string; to: string; policyId?: string; cause?: string }) =>
  request<{ exportId: string; status: string }>('/api/policies/gaps/export', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...params, format: 'csv' }),
  }),

recheckGap: (gapId: string, params: { from: string; to: string }) =>
  request<{ queued: number; total: number; truncated: boolean; prs: Array<{ repo: string; prNumber: number }> }>(
    `/api/policies/gaps/${gapId}/recheck`,
    { method: 'POST', body: JSON.stringify(params) }
  ),
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `enforcement-gap.controller.spec.ts`:
  - Query param validation: missing `from`/`to` → 400
  - Query param validation: `from` after `to` → 400
  - Query param validation: range > 90 days → 400
  - Limit clamping: limit=500 → clamped to 100
  - Correct service method called with parsed params
  - Recheck endpoint: returns queued count
  - Recheck endpoint: non-owner/admin → 403

#### Integration Tests:
- `enforcement-gap.e2e.spec.ts`:
  - Full round trip: POST evaluation failures → GET /gaps → verify response shape
  - Export: request → poll status → download URL
  - Recheck: POST triggers re-evaluation queue jobs
  - Auth: unauthenticated → 401, wrong org → 404

### Success Criteria:

#### Automated Verification:
- [x] All endpoint tests pass
- [x] Zod validation rejects invalid inputs
- [x] TypeScript compiles
- [x] Linting passes

#### Manual Verification:
- [ ] Hit endpoints with curl/httpie and verify response shapes
- [ ] Export generates valid CSV with correct columns
- [ ] Recheck triggers evaluation jobs visible in queue

---

## Phase 3: Gap Notifications

### Overview
Emit notifications when enforcement gaps start and end, using the existing notification service and `system_alerts` category.

### Implementation:

#### 1. Gap Event Emission
**File**: `apps/api/src/modules/policies/enforcement.service.ts`
**Changes**: After tripping the circuit breaker (line ~713), emit a gap-start event. After clearing (line ~690), emit a gap-end event.

**Gap Start** (after circuit breaker trips):
```typescript
this.eventEmitter.emit('enforcement.gap.started', {
  orgId,
  policyId: policy.id,
  policyName: policy.name,
  cause: 'circuit_breaker',
  startedAt: new Date().toISOString(),
});
```

**Gap End** (after circuit breaker clears, line ~690):
```typescript
// Count PRs that merged during the gap
this.eventEmitter.emit('enforcement.gap.ended', {
  orgId,
  policyId: policy.id,
  policyName: policy.name,
  endedAt: new Date().toISOString(),
  startedAt: policy.circuitBreakerTrippedAt?.toISOString(),
});
```

**Timeout/Error cluster detection** — add to evaluation failure path (after recording error status):
- Track consecutive failures in-memory (Map<policyId, { count, firstFailedAt }>)
- When count reaches 3 within 5 minutes, emit `enforcement.gap.started` with cause `timeout_cluster` or `error_cluster`
- Clear tracker on successful evaluation

#### 2. Gap Event Listener
**File**: `apps/api/src/modules/notifications/gap-alert.listener.ts` (NEW)
**Changes**: EventEmitter2 listener for gap events

```typescript
@Injectable()
export class GapAlertListener {
  @OnEvent('enforcement.gap.started')
  async handleGapStarted(payload) {
    // Notify with suppression (no duplicate within 30 min for same policy)
    await this.notificationsService.notify({
      orgId: payload.orgId,
      category: 'system_alerts',
      title: `Checks paused: ${payload.policyName}`,
      body: `Policy "${payload.policyName}" is temporarily skipping checks. PRs merging now will not be verified against this policy.`,
      actionUrl: `/policies/${payload.policyId}?tab=gaps`,
      resourceType: 'policy',
      resourceId: payload.policyId,
      severity: 'warning',
      recipients: await this.recipientResolver.resolve(payload.orgId, 'system_alerts'),
      suppressionKey: `gap-start:${payload.policyId}`,
      suppressionWindowMs: 30 * 60 * 1000,
    });
  }

  @OnEvent('enforcement.gap.ended')
  async handleGapEnded(payload) {
    // Count affected PRs during the gap window
    const affectedCount = await this.gapService.countAffectedPRs(
      payload.orgId, payload.policyId, payload.startedAt, payload.endedAt
    );
    
    await this.notificationsService.notify({
      orgId: payload.orgId,
      category: 'system_alerts',
      title: `Checks resumed: ${payload.policyName}`,
      body: `Policy "${payload.policyName}" is back to normal. ${affectedCount} PR${affectedCount !== 1 ? 's' : ''} merged during the gap without verification.`,
      actionUrl: `/policies/${payload.policyId}?tab=gaps`,
      resourceType: 'policy',
      resourceId: payload.policyId,
      severity: affectedCount > 0 ? 'warning' : 'success',
      recipients: await this.recipientResolver.resolve(payload.orgId, 'system_alerts'),
      suppressionKey: `gap-end:${payload.policyId}`,
      suppressionWindowMs: 5 * 60 * 1000,
    });
  }
}
```

#### 3. Register Listener
**File**: `apps/api/src/modules/notifications/notifications.module.ts`
**Changes**: Add `GapAlertListener` to providers

#### 4. In-Memory Failure Tracker
**File**: `apps/api/src/modules/policies/enforcement-gap-tracker.ts` (NEW)
**Changes**: Simple in-memory tracker for detecting error/timeout clusters

```typescript
// Map<policyId, { count: number; firstFailedAt: Date; lastFailedAt: Date }>
// - Increment on each failure
// - Reset on success
// - Emit gap.started when count >= 3 within 5 minutes
// - Has cleanup interval (every 10 min) to prune stale entries > 30 min old
// - Note: in-memory only, not Redis (acceptable for single-instance; document as scaling concern)
// - **Boot warmup**: On service init (onModuleInit), query policyEvaluations for failures
//   in the last 10 minutes to pre-populate the tracker. This eliminates the blind spot
//   where a restart mid-failure-cluster would lose the count and miss a gap-start notification.
//   Cost: one query at boot.
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `gap-alert.listener.spec.ts`:
  - Gap started: notification sent with correct category, title, actionUrl
  - Gap started: suppression prevents duplicate within 30 min
  - Gap ended: includes affected PR count in body
  - Gap ended: severity is 'success' when 0 PRs affected
  - Gap ended: severity is 'warning' when PRs affected
- `enforcement-gap-tracker.spec.ts`:
  - 3 failures within 5 min → emits gap.started
  - 2 failures then success → resets, no emission
  - Failures 10 min apart → no emission (not consecutive enough)
  - Cleanup prunes entries older than 30 min

#### Integration Tests:
- Verify event flow: trip circuit breaker → notification created in DB → actionUrl is correct

### Success Criteria:

#### Automated Verification:
- [x] Unit tests pass
- [ ] Event emission verified in integration test
- [x] TypeScript compiles

#### Manual Verification:
- [ ] Trip a policy's circuit breaker → notification appears in notification center
- [ ] Notification links correctly to policy gaps tab
- [ ] Recovery notification shows correct PR count

---

## Phase 4: Coverage Ribbon Component

### Overview
Build the hero visualization component — a horizontal segmented bar showing healthy (emerald) and gap (amber with glow) periods. This is the centerpiece of the premium aesthetic.

### Implementation:

#### 1. CoverageRibbon Component
**File**: `apps/web/src/components/policies/coverage-ribbon.tsx` (NEW)

**Props:**
```typescript
interface CoverageRibbonProps {
  gaps: EnforcementGapWindow[];
  timeRange: { from: string; to: string };
  onGapClick?: (gapId: string) => void;
  loading?: boolean;
  variant?: 'single' | 'multi'; // single policy vs aggregate
}
```

**Visual design:**
- Container: `h-[72px]` (48px ribbon + 24px time axis), `rounded-xl border border-edge bg-surface-secondary/30`
- Healthy segments: `bg-accent/8` (subtle emerald tint), no border
- Gap segments: `bg-status-warning/15` with `radial-gradient` glow at center, `border-y-2 border-status-warning/40`
- Current time: vertical hairline with pulsing dot (`animate-pulse`)
- Time axis: tick marks at regular intervals, `text-2xs font-mono text-content-tertiary`

**Interactions:**
- Hover gap segment: `scaleY(1.15)` + tooltip with duration and cause
- Click gap segment: calls `onGapClick(gapId)` to scroll to detail card
- Gradient glow follows cursor position via `onMouseMove` → CSS variable

**Animation on first mount:**
- `clipPath: inset(0 100% 0 0)` → `inset(0 0% 0 0)` over 400ms with `[0.25, 0.46, 0.45, 0.94]` easing
- Gap segments pulse once after reveal (scale 1 → 1.02 → 1, 400ms, 100ms stagger)
- Respects `prefers-reduced-motion`: falls back to simple opacity fade

**Animation on time range change (NOT first mount):**
- NO clipPath re-reveal — use Framer Motion `layout` animations at 300ms to morph segment positions/widths
- This keeps subsequent interactions feeling fast and responsive

**Responsive:**
- Desktop: full width, all segments visible. Minimum gap segment width: 8px (ensures visibility and clickability even for very short gaps)
- Tablet: same layout, condensed time labels
- Mobile: horizontal scroll with swipe, overflow visible. Minimum gap segment width: 44px (touch target)

**Ongoing gap visualization:**
- Ongoing gaps (endedAt = null): segment extends to current time marker with a pulsing right edge (opacity 0.7 → 1 → 0.7, 2s cycle) + small pulsing dot at terminus
- Resolved gaps: solid fill, no animation
- Reduced-motion fallback: ongoing gaps get a "LIVE" text label instead of animation

**Time axis tick density (adaptive):**
- ≤24h range: ticks every 4 hours
- 7d range: daily ticks
- 30d range: weekly ticks
- Custom/90d: auto-scaled (use logarithmic step selection)

**Ribbon click feedback:**
- When user clicks a gap segment, scroll to the target card AND apply a highlight ring (`ring-2 ring-status-warning/40`) with 1.5s fade-out on the target card
- This provides the visual feedback loop connecting ribbon interaction to card below

#### 2. Multi-Policy Ribbon Variant
**File**: Same component with `variant="multi"`

**Changes for multi-policy:**
- **Compact mode** (default for 5+ policies): 12px rows, no labels, hover reveals policy name tooltip. Toggle to expand.
- **Full mode** (default for ≤4 policies): Stacked rows (one per policy), each 32px tall with policy name label left-aligned (truncated, 120px max)
- Shared time axis at bottom
- Max 8 rows visible in full mode, "Show all" expand for more

#### 3. RibbonSegment Sub-component
**File**: `apps/web/src/components/policies/coverage-ribbon.tsx` (inline)

- Calculates width as percentage of total time range
- Positioned absolutely within the ribbon container
- Gap segments get `data-gap-id` attribute for scroll targeting

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `coverage-ribbon.test.tsx`:
  - Renders correct number of gap segments for given gaps array
  - Segment widths proportional to time range
  - Click handler fires with correct gapId
  - Loading state renders skeleton
  - Empty gaps array renders single healthy bar
  - Respects prefers-reduced-motion (no clipPath animation)
  - Tooltip shows duration and cause on hover
  - Multi variant renders one row per policy

### Success Criteria:

#### Automated Verification:
- [ ] Component tests pass
- [ ] TypeScript compiles
- [ ] Storybook renders without errors (if using Storybook)

#### Manual Verification:
- [ ] Ribbon animates on mount with clipPath reveal
- [ ] Gap segments glow on hover with cursor-following gradient
- [ ] Click scrolls to gap card below
- [ ] Mobile: horizontal scroll works with swipe

---

## Phase 5: Gap Event Cards & Stats Grid

### Overview
Build the gap detail cards (with affected PR lists) and the summary stats bento grid.

### Implementation:

#### 1. GapEventCard Component
**File**: `apps/web/src/components/policies/gap-event-card.tsx` (NEW)

**Props:**
```typescript
interface GapEventCardProps {
  gap: EnforcementGapWindow;
  onRecheck?: (gapId: string) => void;
  recheckLoading?: boolean;
  defaultExpanded?: boolean;
}
```

**Visual design (NO left-border accents):**
- Outer card: `rounded-xl border border-edge bg-surface-secondary/30`
- Header row: amber dot (`h-2.5 w-2.5 rounded-full bg-status-warning`) + `animate-pulse-subtle` + "Gap #N" + duration pill + timestamp right-aligned
- Cause block: inset `rounded-lg bg-status-warning-subtle/30 px-4 py-3` with one-sentence explanation + recovery status. Uses **human-readable cause labels** (not enum values):
  - `circuit_breaker` → "Automatic pause (too many failures)"
  - `timeout_cluster` → "Checks timed out repeatedly"
  - `error_cluster` → "Errors during policy checks"
  - `api_failure` → "GitHub API was unavailable"
  - `policy_paused_by_system` → "System paused this policy"
- **"What should I do?" guidance** (shown on first gap card for first-time visitors, dismissible):
  - "Option 1: Re-check PRs to verify they pass now"
  - "Option 2: Review the listed PRs manually on GitHub"
  - "Option 3: Export the list and assign to your team"
- Severity via background tint (not border):
  - < 30 min: `bg-status-warning/[0.02]`
  - 30min - 4h: `bg-status-warning/[0.04]`
  - > 4h: `bg-status-warning/[0.06]`
- "Re-check all" button (secondary variant, owner/admin only) with tooltip: "Re-runs policy checks against these PRs now. Won't block or revert anything — just verifies whether they'd pass today."
- **Re-check confirmation**: When gap has > 5 PRs, show confirmation dialog: "This will re-check [N] PRs against [policy name]. Estimated time: ~[N×5]s. This won't block merges or revert anything." with "Proceed" / "Cancel"
- **Re-check completion feedback**: After re-check jobs complete, affected PR rows update to show new Verified/Still Failing status. Use polling (reuse export-card.tsx adaptive polling pattern: 2s → 5s → 10s) to refresh PR statuses. Show toast: "Re-check complete: X of Y PRs verified."
- Collapsible PR list with count badge when collapsed

**PR row design:**
- Each row: `repo#number` linked to GitHub, PR title if available (truncated) or repo badge + number, received timestamp (relative)
- Note: PR title, mergedBy, additions/deletions are null in v1 (no GitHub API enrichment). Design the row to work gracefully without them — show `repo#number` as primary identifier with external link
- RetroChecked indicator: green checkmark badge (`ShieldCheck` icon)
- External link icon (ArrowUpRight) for GitHub link
- Stagger animation on expand: `staggerItem` preset (0.05s delay)

**Interactions:**
- Expand/collapse PR list: `AnimatePresence` with height auto-animate
- Default collapsed if > 3 PRs
- "Re-check all" triggers `recheckGap()` API call → toast feedback
- Card gets `id={gap-${gapId}}` for scroll-to targeting

#### 2. GapSummaryGrid Component
**File**: `apps/web/src/components/policies/gap-summary-grid.tsx` (NEW)

**Props:**
```typescript
interface GapSummaryGridProps {
  summary: GapSummary;
  loading?: boolean;
}
```

**Layout:** 3-column bento grid (responsive: 2-col tablet, 1-col mobile)

**Cards (reuse StatCard component):**
1. "Total gaps" — `summary.totalGaps` with suffix "in selected range"
2. "Gap time" — formatted duration (e.g., "6h 23m") with suffix "cumulative"
3. "Affected PRs" — `summary.totalAffectedPRs` with suffix `${summary.unresolvedPRs} unresolved`

**Animation:** Cards blur-in using `dashboardBlur` preset on mount. Numbers count up from 0 using Framer Motion's `useMotionValue` + `animate`.

#### 3. AffectedPRRow Component
**File**: `apps/web/src/components/policies/affected-pr-row.tsx` (NEW)

**Props:**
```typescript
interface AffectedPRRowProps {
  pr: AffectedPR;
}
```

**Design:**
- Compact row: repo badge (muted), `#number` linked to GitHub, title truncated at 50 chars (if available, else show repo name)
- Right side: receivedAt timestamp (relative, since mergedAt unavailable in v1), external link icon
- RetroChecked: green dot + "Verified" text in success color
- Not checked: amber dot + "Unverified" text

#### 4. Duration Formatter Utility
**File**: `apps/web/src/lib/format-duration.ts` (NEW)

```typescript
export function formatDuration(ms: number): string {
  // < 60s → "Xs"
  // < 60m → "Xm Ys"  
  // < 24h → "Xh Ym"
  // >= 24h → "Xd Yh"
}
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `gap-event-card.test.tsx`:
  - Renders gap number, duration, timestamp
  - Collapse/expand toggles PR list visibility
  - Recheck button visible only for owner/admin role
  - Severity background tint applied based on duration
  - RetroChecked PRs show green badge
- `gap-summary-grid.test.tsx`:
  - Renders all 3 stat cards with correct values
  - Loading state shows skeletons
  - Zero state shows "0" not undefined
- `format-duration.test.ts`:
  - 45000ms → "45s"
  - 180000ms → "3m 0s"
  - 3720000ms → "1h 2m"
  - 90000000ms → "1d 1h"

### Success Criteria:

#### Automated Verification:
- [ ] Component tests pass
- [ ] Duration formatter tests pass
- [ ] TypeScript compiles

#### Manual Verification:
- [ ] Cards expand/collapse smoothly with stagger animation
- [ ] "Re-check all" shows loading spinner then success toast
- [ ] GitHub links open in new tab
- [ ] Number count-up animation visible on grid mount

---

## Phase 6: Coverage Gaps Tab (Policy Detail Page)

### Overview
Integrate all components into a new "Coverage gaps" tab on the existing policy detail page, with time range selection, export button, and all states (empty, loading, error).

### Implementation:

#### 1. CoverageGapsTab Component
**File**: `apps/web/src/components/policies/coverage-gaps-tab.tsx` (NEW)

**Props:**
```typescript
interface CoverageGapsTabProps {
  policyId: string;
  policyName: string;
}
```

**Layout (vertical stack):**
1. Header row: Time range selector (left) + Export button (right)
2. CoverageRibbon (hero)
3. GapSummaryGrid (3-col bento)
4. GapEventList (stacked cards)

**State management:**
```typescript
const [timeRange, setTimeRange] = useState<'24h' | '7d' | '30d' | 'custom'>('7d');
const [gaps, setGaps] = useState<GapTimelineResponse | null>(null);
const [loading, setLoading] = useState(true);
const [error, setError] = useState<string | null>(null);
```

**Data fetching:**
- On mount and time range change, call `apiClient.getPolicyGaps(policyId, { from, to })`
- URL state persistence: `?tab=gaps&range=7d` via searchParams
- Deep-link support: `?tab=gaps&window=<gapId>` scrolls to and highlights specific gap
- **Deep-link time range auto-expansion**: If `window` param is present but the gap falls outside the current time range, auto-expand the range to include it (e.g., switch from 7d to 30d) and show a subtle note: "Showing 30-day range to include linked gap"

**Time range selector:**
- Reuse `Tabs` component with `variant="segment"` and `size="sm"`
- Options: 24h, 7d, 30d, Custom
- "Custom" opens date picker (use existing Popover + date inputs)

**Export button:**
- `<Button variant="secondary" size="sm">` with Download icon
- Click: `apiClient.exportEnforcementGaps({ from, to, policyId })`
- Returns exportId → show persistent toast "Generating export..." → poll using adaptive intervals (reuse export-card.tsx pattern: 2s → 5s → 10s) → toast success with "Download CSV" link
- If user navigates away during generation, show completion notification in the notification center
- Error state: "Export failed — try again" with retry button in toast

#### 2. Add Tab to Policy Detail Page
**File**: `apps/web/src/app/(dashboard)/policies/[id]/page.tsx`
**Changes**: Add "Coverage gaps" tab after "Check history" (between evaluations and overrides)

- Add to tabs array: `{ id: 'gaps', label: 'Coverage gaps' }`
- Add keyboard shortcut: `3` key for gaps tab (since tabs become: overview=1, evaluations=2, gaps=3, overrides=4, settings=5)
- Add tab panel content: `<CoverageGapsTab policyId={policy.id} policyName={policy.name} />`
- Add stat card to header grid: "Gap time" card that links to gaps tab (only shown when gaps exist)

#### 3. Empty State
**File**: Within `coverage-gaps-tab.tsx`

When no gaps detected:
- Icon: `ShieldCheck` from lucide-react in `bg-accent-subtle` circle
- Title: "Full enforcement coverage"
- Description: "No coverage gaps detected in the selected time range. Every PR was verified against this policy."
- Action: "Change time range" button

When policy too new:
- Icon: `Clock`
- Title: "Coverage tracking active"
- Description: "Gap detection begins after the first evaluation. Push a PR to a connected repo to start."

#### 4. Loading State
Skeleton matching the full layout:
```tsx
<Skeleton className="h-[72px] w-full rounded-xl" /> {/* Ribbon */}
<div className="grid grid-cols-3 gap-3">
  <Skeleton className="h-[80px] rounded-xl" />
  <Skeleton className="h-[80px] rounded-xl" />
  <Skeleton className="h-[80px] rounded-xl" />
</div>
<Skeleton className="h-[120px] rounded-xl" /> {/* Gap card */}
<Skeleton className="h-[120px] rounded-xl" />
```

#### 5. Error State
Reuse existing pattern from policy detail page (lines 484-492):
- Icon: `AlertTriangle` in danger tint
- Title: "Could not load coverage gap data"
- Action: "Retry" button

#### 6. Animation on tab switch
Content wrapped in `AnimatePresence mode="wait"`:
- Exit: blur-out (dashboardBlur exit)
- Enter: blur-in (dashboardBlur enter, 600ms)

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `coverage-gaps-tab.test.tsx`:
  - Renders loading skeleton initially
  - Renders empty state when no gaps
  - Renders ribbon + grid + cards when gaps exist
  - Time range change triggers new fetch
  - Export button calls API and shows toast
  - Deep-link scrolls to specific gap card
  - Error state shows retry button

### Success Criteria:

#### Automated Verification:
- [ ] Component tests pass
- [ ] TypeScript compiles
- [ ] No console errors in dev mode

#### Manual Verification:
- [ ] Navigate to policy detail → Coverage gaps tab → data loads
- [ ] Switch time ranges → content refreshes with blur animation
- [ ] Export → toast feedback → CSV downloads
- [ ] Empty state displays correctly for policy with no failures
- [ ] URL updates with tab=gaps&range=7d
- [ ] Deep-link ?tab=gaps&window=abc123 scrolls to gap

---

## Phase 7: Aggregate Gaps Page

### Overview
Build the cross-policy aggregate view at `/policies/gaps` showing all enforcement gaps across the organization.

### Implementation:

#### 1. Page Route
**File**: `apps/web/src/app/(dashboard)/policies/gaps/page.tsx` (NEW)

**Layout:**
1. Page header: "Coverage gaps" title + time range selector + export button
2. Multi-policy CoverageRibbon (`variant="multi"`)
3. GapSummaryGrid (4-col for aggregate: total gaps, gap time, affected PRs, policies affected)
4. Filter row: policy multi-select + cause dropdown
5. GapEventList (with policy name badge on each card)

**Data fetching:**
- `apiClient.getEnforcementGapTimeline({ from, to, policyId, cause, limit, offset })`
- URL state: `/policies/gaps?from=...&to=...&policy=...&cause=...`
- Pagination: "Load more" button at bottom (not infinite scroll). Show count indicator above list: "Showing 20 of 47 gaps" to set expectations

**Filters:**
- Policy filter: multi-select dropdown using existing Select pattern, shows policy name + enforcement badge
- Cause filter: single-select with human-readable labels: All, "Automatic pause", "Timeout cluster", "Check errors", "API unavailable", "System paused" (mapped to enum values internally)
- Active filters shown as removable chips below filter row

#### 2. Help Tooltip (First Visit)
**File**: Within the page component

On first visit (check localStorage flag `tinyops:gaps-tooltip-dismissed`):
- Show dismissible tooltip/callout above the page explaining:
  - "Coverage gaps are periods when checks were temporarily skipped"
  - "PRs that merged during these windows were not verified against your policies"
  - "Use this page to identify and re-check affected PRs"
- Dismiss: "Got it" button sets localStorage flag

#### 3. Fourth Stat Card for Aggregate
Add to GapSummaryGrid when in aggregate mode:
- "Policies affected" — `summary.policiesAffected` with suffix `of ${totalPolicies}`

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `policies-gaps-page.test.tsx`:
  - Renders multi-policy ribbon
  - Filters update URL params and refetch
  - Policy badge visible on gap cards
  - Pagination loads more gaps
  - Help tooltip shows on first visit, dismisses on click
  - Empty aggregate state shows positive message

### Success Criteria:

#### Automated Verification:
- [ ] Page tests pass
- [ ] TypeScript compiles
- [ ] Route accessible without 404

#### Manual Verification:
- [ ] Navigate to /policies/gaps → data loads
- [ ] Multi-policy ribbon shows stacked rows
- [ ] Filter by policy → only that policy's gaps shown
- [ ] Filter by cause → correctly filters
- [ ] "Load more" pagination works
- [ ] Help tooltip appears once, dismisses permanently
- [ ] URL is shareable/bookmarkable with filter state

---

## Phase 8: Discovery Entry Points

### Overview
Make the gaps feature discoverable through 4 entry points: sidebar navigation, circuit breaker banner link, OpsHealthStrip link, and notification deep-links.

### Implementation:

#### 1. Sidebar Navigation Entry
**File**: `apps/web/src/components/dashboard/sidebar.tsx`
**Changes**: Add "Coverage gaps" link under the Enforcement section (below Policies)

- Icon: `ShieldAlert` from lucide-react
- Label: "Coverage gaps"
- Path: `/policies/gaps`
- Badge: Show count of active/ongoing gaps (poll with existing 60s interval)
- Only visible when org has had at least 1 gap (check via new `apiClient.hasEnforcementGaps()`)

#### 2. Circuit Breaker Banner Enhancement
**File**: `apps/web/src/app/(dashboard)/policies/[id]/page.tsx`
**Changes**: In the existing circuit breaker banner (lines 625-674), add a link to the gaps tab

Add after the existing "Resume checking" button:
```tsx
<button
  onClick={() => setActiveTab('gaps')}
  className="text-sm text-content-secondary hover:text-content-primary underline-offset-2 hover:underline"
>
  View gap history
</button>
```

#### 3. OpsHealthStrip Enhancement
**File**: `apps/web/src/components/dashboard/ops-health-strip.tsx`
**Changes**: When "Policies" indicator is `degraded` or `failing`, link to `/policies/gaps` instead of current destination

Current link (line 20): `/settings?tab=security&filter=evaluation_failed`
Change to: When status is degraded/failing → `/policies/gaps`

#### 4. Notification Deep-Links
Already handled in Phase 3 — `actionUrl` in gap notifications points to `/policies/${policyId}?tab=gaps`

#### 5. Dashboard Stat Card Link (Optional Enhancement)
**File**: `apps/web/src/app/(dashboard)/page.tsx` (or wherever the main dashboard lives)
**Changes**: If the dashboard has an "Enforcement" or "Policies" section, add a sub-stat for active gaps that links to `/policies/gaps`

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `sidebar.test.tsx`:
  - "Coverage gaps" nav item renders when gaps exist
  - Badge shows correct count
  - Hidden when org has never had gaps
- `ops-health-strip.test.tsx`:
  - Degraded policies status links to /policies/gaps

### Success Criteria:

#### Automated Verification:
- [ ] Sidebar test passes
- [ ] OpsHealthStrip link test passes
- [ ] TypeScript compiles

#### Manual Verification:
- [ ] Sidebar shows "Coverage gaps" with badge when gaps exist
- [ ] Circuit breaker banner has "View gap history" link
- [ ] OpsHealthStrip click navigates to /policies/gaps when degraded
- [ ] Notification click navigates to correct policy + gaps tab

---

## Phase 9: Premium Animations & Polish

### Overview
Add the premium micro-interactions and animations that elevate this from functional to $100M product feel.

### Implementation:

#### 1. Number Count-Up Animation
**File**: `apps/web/src/components/policies/gap-summary-grid.tsx`
**Changes**: Stat values animate from 0 to final value on mount

```typescript
// Use Framer Motion's useMotionValue + useTransform + animate
const count = useMotionValue(0);
const rounded = useTransform(count, (v) => Math.round(v));

useEffect(() => {
  const controls = animate(count, targetValue, {
    duration: 0.8,
    ease: [0.25, 0.46, 0.45, 0.94],
  });
  return controls.stop;
}, [targetValue]);
```

Duration values count up with formatted output (e.g., 0h 0m → 6h 23m)

#### 2. Cursor-Following Gradient Glow on Ribbon
**File**: `apps/web/src/components/policies/coverage-ribbon.tsx`
**Changes**: Gap segments respond to cursor position

```typescript
// On gap segment mousemove:
const handleMouseMove = (e: React.MouseEvent) => {
  const rect = e.currentTarget.getBoundingClientRect();
  const x = ((e.clientX - rect.left) / rect.width) * 100;
  const y = ((e.clientY - rect.top) / rect.height) * 100;
  e.currentTarget.style.setProperty('--glow-x', `${x}%`);
  e.currentTarget.style.setProperty('--glow-y', `${y}%`);
};

// CSS on gap segment:
// background: radial-gradient(circle at var(--glow-x) var(--glow-y), 
//   var(--status-warning) / 0.15, transparent 60%);
```

#### 3. Subtle Elevation on Gap Cards (hover)
**File**: `apps/web/src/components/policies/gap-event-card.tsx`
**Changes**: Subtle lift on hover for interactivity affordance (no 3D tilt — genre-inappropriate for developer compliance tools)

```typescript
// CSS on gap card:
// transition: transform 200ms ease-out, box-shadow 200ms ease-out;
// &:hover { transform: translateY(-1px); box-shadow: var(--shadow-md); }
```

#### 4. Ribbon Layout Animation on Time Range Change
**File**: `apps/web/src/components/policies/coverage-ribbon.tsx`
**Changes**: When time range changes, gap segments morph position/width using Framer Motion's `layout` prop

```tsx
<motion.div layout layoutId={`gap-${gap.id}`} transition={{ duration: 0.4, ease: [0.4, 0, 0.2, 1] }}>
  {/* gap segment */}
</motion.div>
```

#### 5. Accessible Motion Preferences
**File**: All animation components
**Changes**: Check `prefers-reduced-motion` and disable animations

```typescript
const prefersReduced = useReducedMotion();
// If true: no clipPath reveals, no count-up, no tilt, no glow
// Instead: simple opacity transitions
```

#### 6. Current Time Pulse on Ribbon
```tsx
<motion.div
  className="absolute top-0 h-full w-px bg-content-primary/30"
  style={{ left: `${currentTimePercent}%` }}
  animate={{ opacity: [0.7, 1, 0.7] }}
  transition={{ duration: 2, repeat: Infinity, ease: 'easeInOut' }}
/>
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `coverage-ribbon.test.tsx` (additions):
  - Reduced motion: no clipPath animation applied
  - Layout animation keys match gap IDs
- `gap-summary-grid.test.tsx` (additions):
  - Count-up animation respects reduced motion

### Success Criteria:

#### Automated Verification:
- [ ] All component tests still pass with animations
- [ ] No layout shift during animations (CLS = 0)
- [ ] TypeScript compiles

#### Manual Verification:
- [ ] Ribbon reveal animation plays smoothly (no jank)
- [ ] Cursor glow follows mouse on gap segments
- [ ] Card hover lifts subtly (translateY -1px + shadow elevation)
- [ ] Time range change morphs segments (not hard cut)
- [ ] With prefers-reduced-motion: all animations are instant/opacity only
- [ ] Number count-up is satisfying and not too slow

---

## Phase 10: Accessibility & Responsive

### Overview
Ensure the feature is fully accessible and responsive across all breakpoints.

### Implementation:

#### 1. Coverage Ribbon Accessibility
- `role="img"` on container with `aria-label` describing total gaps and time range
- Each gap segment: `role="button"`, `tabIndex={0}`, `aria-label="Gap: 3 hours 12 minutes, circuit breaker, 3 PRs affected"`
- Keyboard: Enter/Space activates gap click
- Screen reader summary on tab change AND on data refresh (time range change): `aria-live="polite"` region announcing "Coverage gaps: 4 gaps detected in the last 7 days, 12 PRs merged unverified" — this ensures screen reader users are notified when ribbon data changes after time range selection

#### 2. Color Independence
- Gap segments have both amber color AND a dotted overlay pattern (`background-image: repeating-linear-gradient(...)`) for high contrast mode
- RetroChecked uses both green color AND checkmark icon
- Unverified uses both amber color AND text label

#### 3. Touch Targets
- All interactive elements: minimum 44x44px
- Ribbon gap segments on mobile: minimum 44px wide (collapse very short gaps into a single tap target)

#### 4. Responsive Breakpoints
| Element | Desktop (>1024) | Tablet (768-1024) | Mobile (<768) |
|---------|----------------|-------------------|---------------|
| Stats grid | 3-col | 2-col | 1-col |
| Ribbon | Full width | Full width | Horizontal scroll |
| Gap cards | Full width | Full width | Full width, PR list always collapsed |
| Filters | Inline row | Inline row | Stacked |
| Export button | In header row | In header row | Full width below filters |

#### 5. Time Format Accessibility
- All timestamps include full ISO datetime in `title` attribute
- Relative times ("3h ago") always paired with absolute time on hover
- Date format respects user locale

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- Accessibility: axe-core audit on CoverageGapsTab component (no violations)
- Keyboard navigation: Tab through gap segments, Enter activates
- Screen reader text: aria-labels contain meaningful descriptions

### Success Criteria:

#### Automated Verification:
- [ ] axe-core audit passes with 0 violations
- [ ] All interactive elements have accessible names
- [ ] TypeScript compiles

#### Manual Verification:
- [ ] VoiceOver reads gap information correctly
- [ ] Keyboard-only navigation works end-to-end
- [ ] Mobile layout is usable on 375px width
- [ ] Tablet layout uses space efficiently
- [ ] High contrast mode: gaps distinguishable without color

---

## Testing Strategy

Tests are integrated into each phase above (TDD approach). Summary:

| Phase | Unit Tests | Integration Tests |
|-------|-----------|-------------------|
| 1. Gap Service | 12 test cases (windowing, cause detection, pagination, edge cases) | 4 (full flow, cross-policy, date filter, perf) |
| 2. API Endpoints | 7 test cases (validation, auth, response shape) | 4 (round trip, export, recheck, auth) |
| 3. Notifications | 7 test cases (emission, suppression, content) | 1 (event flow) |
| 4. Coverage Ribbon | 8 test cases (rendering, interaction, responsive) | - |
| 5. Gap Cards & Grid | 12 test cases (rendering, expand/collapse, formatting) | - |
| 6. Gaps Tab | 7 test cases (states, fetch, deep-link) | - |
| 7. Aggregate Page | 6 test cases (multi-policy, filters, pagination) | - |
| 8. Discovery | 3 test cases (sidebar, OpsHealth link) | - |
| 9. Animations | 3 test cases (reduced motion, layout keys) | - |
| 10. Accessibility | 3 test cases (axe-core, keyboard, screen reader) | - |

**Total: ~68 test cases**

## Performance Considerations

1. **Query Performance**: All gap queries filtered by date range + orgId. Existing indexes (`idx_policy_evals_policy_time`, `idx_policy_evals_status`) cover the primary access patterns. Target: < 500ms for 30-day window.

2. **Computation Ceiling**: Gap windowing is O(n) where n = number of failures in the time range. For an org with 1000 evaluations/week, a 30-day query processes ~4000 records max. This is well within acceptable limits.

3. **Pagination**: API returns paginated gap windows (default 20, max 100). Frontend uses "Load more" pattern to avoid loading all gaps at once.

4. **Export**: Uses existing BullMQ async pattern — no blocking of HTTP response. Large exports processed in background.

5. **In-Memory Tracker** (Phase 3): The failure tracker Map grows by at most O(policies) entries. For orgs with ~100 policies, this is negligible. Cleanup runs every 10 min. Documented as scaling concern for future Redis migration if needed.

6. **Animation Performance**: All animations use CSS transforms and opacity (GPU-accelerated). No layout-triggering properties animated. `will-change: transform` on ribbon segments during hover.

## Quality Rules Compliance (REQUIRED)

| Rule | Relevant? | How Satisfied |
|------|-----------|---------------|
| QR-001: No sequential loop updates | Yes | Gap service computes windows in a single pass over sorted results; recheck uses batch queue (not sequential awaits) |
| QR-002: All queries must have limits | Yes | All gap queries have explicit `.limit()` (default 20, max 100). Export pagination capped at 1000 per batch |
| QR-003: No raw parseInt | Yes | All numeric params validated via Zod `z.coerce.number()` — never raw parseInt |
| QR-004: JSONB typed access | No | No new JSONB columns; existing `evalRetryHistory` accessed through existing typed patterns |
| QR-005: Rate limiting fail closed | No | No new public endpoints; all behind JwtGuard |
| QR-006: Dedup timestamps | Yes | Notification suppression uses `suppressionKey` + `suppressionWindowMs` (30 min for gap-start) |
| QR-007: Token validation format | No | No new token handling |
| QR-008: Public endpoints need rate limiting | No | No public endpoints added |
| QR-009: Fire-and-forget needs .catch() | Yes | Event emissions in enforcement.service.ts wrapped in try/catch with ERROR logging; notification failures caught per-recipient |
| QR-010: Loops need timeout escape | Yes | In-memory tracker cleanup interval has AbortController; gap computation capped at 200 records per policy query |
| QR-011: DB commit before side-effects | Yes | Gap notifications are fire-and-forget after evaluation is recorded — no transaction spanning both |
| QR-012: No hardcoded enum strings | Yes | `GapCause` type imported from shared package; status strings imported from constants |
| QR-013: Centralized config | Yes | 5-minute window threshold, 30-min suppression window, etc. defined as named constants in gap service (not magic numbers) |
| QR-014: Distinct states not conflated | Yes | Gap causes are separate enum values; resolved vs ongoing is explicit boolean |
| QR-015: Bulk-load before loop | Yes | Gap computation: single query fetches all failures, then processes in-memory. No per-gap DB call |

## Migration Notes

**No database migrations required.** This feature computes gap windows on-read from existing `policyEvaluations` and `policyWebhookDeliveries` data. The existing indexes are sufficient:
- `idx_policy_evals_policy_time` (policyId, evaluatedAt) — primary gap query
- `idx_policy_evals_status` (policyId, status) — status filtering
- `idx_policy_webhook_deliveries_org_received` (orgId, receivedAt) — PR correlation

**Optional future optimization:** If gap queries become slow at scale (>10k evaluations/month), consider a materialized `enforcement_gap_windows` table populated by a cron job. This is NOT needed for launch.

## References

- Original issue: [#318](https://github.com/Okekejr/tinyops/issues/318)
- Parent issue: [#304](https://github.com/Okekejr/tinyops/issues/304) (silent failures)
- Schema: `packages/db/src/schema/policy-evaluations.ts`, `packages/db/src/schema/policy-webhook-deliveries.ts`
- Existing service: `apps/api/src/modules/policies/policy-webhook.service.ts:401-424`
- Existing types: `packages/shared/src/types/policy-webhook.ts:54-62`
- Policy detail page: `apps/web/src/app/(dashboard)/policies/[id]/page.tsx`
- Motion presets: `apps/web/src/components/ui/motion.tsx`
- Export infrastructure: `apps/api/src/modules/export/export.service.ts`
- Notification service: `apps/api/src/modules/notifications/notifications.service.ts`
- Circuit breaker: `apps/api/src/modules/policies/enforcement.service.ts:682-715`
- Quality rules: `docs/context/quality-rules.md`
- Audit baseline: `docs/context/audit-baseline.md`
- Dev workflow: `docs/context/dev-workflow.md`
