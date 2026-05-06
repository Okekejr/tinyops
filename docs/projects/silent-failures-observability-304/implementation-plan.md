## AI Context Summary

- **Purpose**: Fix silent failures in billing/notifications and add operational visibility so users know when enforcement degrades
- **Use When**: Implementing issue #304 — silent failures, hardcoded values, and missing observability
- **Key Components**: enforcement.service.ts, stripe-webhook.service.ts, billing.service.ts, system-alert.listener.ts, PolicyConfidenceRibbon, SystemHealthPanel, BillingHealthStrip, CriticalAlertCard
- **Critical Dependencies**: @tinyops/shared (types/constants), appConfig, existing health registry, OpsHealthStrip, OpsPulse, SystemHealthProvider
- **Common Patterns**: Fail-open with observability, three-tier confidence signals, shared constants, centralized config
- **Related Files**: docs/context/quality-rules.md (QR-012, QR-013, QR-009), packages/shared/src/types/rule.ts, packages/shared/src/types/policy.ts

# Silent Failures & Observability Implementation Plan

## Skills To Be Used

- **manage-tests**: Use when implementing test files in Phases 1 and 2

## Overview

Issue #304 identifies four bugs where production services silently fail: hardcoded URL fallbacks, string literal mode values, swallowed Redis errors, and policy enforcement that fails open with misleading green GitHub commit statuses.

This plan fixes all four bugs AND adds the operational visibility layer identified by the business, UX, and consumer reviews — so users can trust the system is working and know immediately when it isn't.

## Current State Analysis

### Key Discoveries:
- `system-alert.listener.ts:97` uses `process.env.APP_URL ?? 'https://tinyops.cc'` — the ONLY file not using `appConfig.frontendUrl`
- `billing.service.ts` uses hardcoded `'disabled'` (line 350, 371) and `'live'` (line 513) — no shared constant exists for runtime use
- `stripe-webhook.service.ts:163-172` has `unmarkProcessed()` with bare `catch {}` — zero logging
- `enforcement.service.ts:261-289` catches errors and records `passed: true`, `statusPosted: 'success'` — GitHub shows green check even when policy didn't evaluate
- Shared type `RuleMode = 'disabled' | 'shadow' | 'live'` exists but no runtime constant object
- `EvaluationStatus = 'evaluated' | 'error' | 'timeout' | 'circuit_breaker_skip'` already distinguishes fail-open states
- Frontend has rich health infrastructure: `OpsHealthStrip`, `OpsPulse`, `WebhookHealthWidget`, `EvaluationHealthWidget`, `BillingSyncStatus`, `DegradedModeBanner`, `StatusPulse`, `SystemHealthProvider`
- Policy health endpoint already returns `reliabilityRate` and `recentErrorCount`
- `getEnforcementGaps()` method already exists in `policy-webhook.service.ts:401-424`
- Email system has `SystemAlertProps` with severity, alertType, and CTA routing
- `policyAlertConfig` field on organizations already supports `commitStatusOnFailure` config
- Notifications already fire for `policy_evaluation_failure` with suppression
- `appConfig.frontendUrl` throws if `FRONTEND_URL` is not set (except in test) — current fallback prevents crashes
- Existing `postEvaluationFailedStatuses` (line 688) already posts `'error'` state, gated behind `commitStatusOnFailure` org config
- `getDedupMode()` already exists in `stripe-webhook.service.ts:33-35`
- `StripeWebhookService` depends on `BillingService` (circular if reversed)
- Controller file is `system-health.controller.ts` (not `system.controller.ts`)
- No `SystemService` exists — must be created
- `EventEmitter2` is NOT injected in `EnforcementService` constructor
- Shared package has no `constants/index.ts` barrel — exports directly from `src/index.ts`

### Architecture:
- Backend: NestJS with EventEmitter2, BullMQ queues, Drizzle ORM, Redis
- Frontend: Next.js with React, Framer Motion, sonner toasts, 60s polling intervals
- Shared: `@tinyops/shared` monorepo package for types/constants
- Health: `SystemHealthProvider` context (30s poll), per-widget 60s polling

## What We're NOT Doing

- Changing fail-open to fail-closed (architecturally correct as-is for CI/CD guardian)
- Adding a separate status page (health is integrated in-dashboard)
- Real-time SSE/WebSocket for health updates (polling is sufficient at this stage)
- Per-policy fail-open vs fail-closed preference (out of scope — #317)
- Enforcement gap timeline with PR links (out of scope — #318)
- Duplicate event detection in billing activity log (out of scope — #319)

## Implementation Approach

The plan is structured in 5 phases:
1. **Backend bug fixes** — the four core bugs (hardcoded values, swallowed errors, commit status improvement)
2. **Shared constants & types** — runtime constant objects, new API response types
3. **Backend observability endpoints** — new/enhanced health APIs for the frontend
4. **Frontend observability components** — PolicyConfidenceRibbon, SystemHealthPanel, BillingHealthStrip, CriticalAlertCard
5. **Email & notification enhancements** — deep-links, fallback text, degradation alerts

---

## Phase 1: Backend Bug Fixes

### Overview
Fix the four identified bugs: hardcoded URL, hardcoded mode strings, swallowed Redis error, and misleading fail-open commit status.

### Implementation:

#### 1.1 Fix hardcoded URL fallback
**File**: `apps/api/src/modules/notifications/system-alert.listener.ts`
**Changes**: Replace `process.env.APP_URL ?? 'https://tinyops.cc'` with `appConfig.frontendUrl`

```typescript
// Add import at top
import { appConfig } from '../../common/app-config';

// Line 97: Replace
// const appUrl = process.env.APP_URL ?? 'https://tinyops.cc';
// With:
const appUrl = appConfig.frontendUrl;
```

**Note on crash behavior**: `appConfig.frontendUrl` throws if `FRONTEND_URL` is unset (except in test). The `sendDirectEmail` method is already inside a try/catch (line 107), so the throw is caught and logged. This is acceptable: in production `FRONTEND_URL` is always set, and failing explicitly is better than sending emails with a stale/wrong URL. The error log at line 107 will surface this clearly.

#### 1.2 Fix hardcoded mode strings in billing
**File**: `apps/api/src/modules/billing/billing.service.ts`
**Changes**: Import and use the new `RULE_MODES` constant (created in Phase 2 — implement Phase 2.1 first). Replace all hardcoded mode literals.

```typescript
// Add import
import { RULE_MODES } from '@tinyops/shared';

// Line 350: Replace sql`${rules.mode} != 'disabled'`
// With:
sql`${rules.mode} != ${RULE_MODES.DISABLED}`

// Line 371: Replace mode: 'disabled'
// With:
mode: RULE_MODES.DISABLED,

// Line 513: Replace rule.previousMode ?? 'live'
// With:
rule.previousMode ?? RULE_MODES.LIVE,
```

**Implementation order**: Phase 2.1 (create RULE_MODES) must be done before this step.

#### 1.3 Fix swallowed Redis error in unmarkProcessed
**File**: `apps/api/src/modules/billing/stripe-webhook.service.ts`
**Changes**: Add structured warning log in catch block per QR-009.

```typescript
// Uses module-level `log` constant (line 10: const log = rootLogger.child({ service: 'StripeWebhookService' }))
// This class has NO this.logger property — must use the module-level `log`

private async unmarkProcessed(eventId: string): Promise<void> {
  if (this.redis) {
    try {
      await this.redis.del(`stripe-webhook:dedup:${eventId}`);
    } catch (err) {
      log.warn(
        { err, eventId },
        'Failed to remove dedup key from Redis — stale entry may prevent retry',
      );
    }
  }
  this.dedupMap.delete(eventId);
}
```

#### 1.4 Fix fail-open commit status
**File**: `apps/api/src/modules/policies/enforcement.service.ts`

**Design decision (from review)**: We CANNOT change the commit status from `'success'` to `'error'` unconditionally because:
- If a GitHub repo has `TinyOps/<slug>` as a **required status check**, posting `'error'` will BLOCK the PR — defeating the entire purpose of fail-open.
- The existing `postEvaluationFailedStatuses` (line 688) already posts `'error'` state, but it is gated behind the `commitStatusOnFailure` org config flag AND only fires after 3 BullMQ retries.

**Approach**: Keep `'success'` as the commit status state (preserving fail-open / unblocking behavior), but change the **description** to make degradation visible to PR authors. Also add a `target_url` pointing to a public-facing explanation, and update all three status helper methods consistently (`postFailOpenStatus`, `postTimeoutStatus`, `postCircuitBreakerStatus`).

```typescript
// Lines 261-289: Updated catch block (changes in description, target_url, and statusPosted recording)
} catch (err) {
  log.error({ policySlug: policy.slug, err }, 'Fail-open for policy');

  try {
    const db = getDb();
    await db.insert(policyEvaluations).values({
      orgId,
      policyId: policy.id,
      repo,
      prNumber,
      sha,
      passed: true,
      status: 'error',
      enforcementLevel: policy.enforcementLevel as EnforcementLevel,
      conditionResults: [] as unknown as ConditionEvalResult[],
      statusPosted: 'success',
      errorMessage: err instanceof Error ? err.message : String(err),
      durationMs: Date.now() - evalStart,
    });
  } catch (insertErr) {
    log.error({ err: insertErr }, 'Failed to insert error eval row');
  }
  failureErrors.set(policy.id, err instanceof Error ? err.message : String(err));
  try {
    await this.policiesService.incrementErrorCount(policy.id);
    await this.postFailOpenStatus(orgId, repo, sha, policy.slug, policy.id, policy.enforcementLevel);
  } catch (postErr) {
    log.error({ err: postErr, policyId: policy.id }, 'Failed to post fail-open status after error');
  }
}
```

**Update `postFailOpenStatus` method** (lines 674-681):

```typescript
private async postFailOpenStatus(
  orgId: string,
  repo: string,
  sha: string,
  slug: string,
  policyId: string,
  enforcementLevel: string,
) {
  const isBlocking = enforcementLevel === 'block';
  const description = isBlocking
    ? 'Auto-passed — could not evaluate (admin notified). PR is NOT blocked.'
    : 'Skipped — auto-passed (policy error, admin notified)';
  await this.postCommitStatus(orgId, repo, sha, {
    state: 'success',
    context: `TinyOps/${slug}`,
    description,
    target_url: `${appConfig.frontendUrl}/policies/${policyId}?tab=health`,
  });
}
```

**Update `postTimeoutStatus`** (lines 656-663):

```typescript
private async postTimeoutStatus(
  orgId: string,
  repo: string,
  sha: string,
  slug: string,
  policyId: string,
  enforcementLevel: string,
) {
  const isBlocking = enforcementLevel === 'block';
  const description = isBlocking
    ? 'Timed out — could not verify (admin notified). PR is NOT blocked.'
    : 'Timed out — skipped to keep your PR unblocked';
  await this.postCommitStatus(orgId, repo, sha, {
    state: 'success',
    context: `TinyOps/${slug}`,
    description,
    target_url: `${appConfig.frontendUrl}/policies/${policyId}?tab=health`,
  });
}
```

**Update `postCircuitBreakerStatus`** (lines 665-672):

```typescript
private async postCircuitBreakerStatus(
  orgId: string,
  repo: string,
  sha: string,
  slug: string,
  policyId: string,
  enforcementLevel: string,
) {
  const isBlocking = enforcementLevel === 'block';
  const description = isBlocking
    ? 'Temporarily paused — will retry in 30 min (admin notified). PR is NOT blocked.'
    : 'Temporarily paused — will retry automatically in 30 min';
  await this.postCommitStatus(orgId, repo, sha, {
    state: 'success',
    context: `TinyOps/${slug}`,
    description,
    target_url: `${appConfig.frontendUrl}/policies/${policyId}?tab=health`,
  });
}
```

**Update all call sites** passing `enforcementLevel` (verify actual line numbers during implementation as they may shift after edits):
- Timeout path (~line 148): `this.postTimeoutStatus(orgId, repo, sha, policy.slug, policy.id, policy.enforcementLevel)`
- Circuit breaker path (~line 173): `this.postCircuitBreakerStatus(orgId, repo, sha, policy.slug, policy.id, policy.enforcementLevel)`
- Fail-open path (~line 285): already updated above

**Why `'success'` not `'error'`**: The commit status MUST remain `'success'` to preserve fail-open semantics. PRs with required status checks must not be blocked. The improved description + `target_url` makes degradation visible without blocking the developer's workflow. The observability layer (Phase 4) handles admin visibility.

**`target_url` role handling**: The `target_url` links to `/policies/{id}?tab=health` which is behind `@Roles('owner', 'admin')`. Non-admin PR contributors clicking this link will hit the policy detail page. The policy detail page itself is readable by all org members (existing `GET /policies/:id` has no role restriction beyond org membership). The enforcement-health endpoint is admin-only, but the PolicyConfidenceRibbon should gracefully handle a 403 by showing a read-only message: "Contact your org admin for health details." The commit status description itself ("Auto-passed — could not evaluate. PR is NOT blocked.") is self-contained and actionable without clicking through.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `enforcement.service.spec.ts`: Test that fail-open posts `'success'` with descriptive text for `block`-level policies
- `enforcement.service.spec.ts`: Test that `target_url` includes policy health tab link
- `enforcement.service.spec.ts`: Test all three status helpers pass `enforcementLevel` correctly
- `stripe-webhook.service.spec.ts`: Test that `unmarkProcessed` logs warning when Redis throws
- `billing.service.spec.ts`: Verify mode constants are used (snapshot test on SQL query)

#### Integration Tests:
- `system-alert.listener.spec.ts`: Verify email uses `appConfig.frontendUrl` value, not hardcoded URL

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm typecheck` passes
- [ ] All existing tests still pass
- [ ] New unit tests pass for commit status logic
- [ ] New test for `unmarkProcessed` Redis failure path

#### Manual Verification:
- [ ] Trigger a policy evaluation error on a `block` policy → GitHub shows `success` with "Auto-passed — could not evaluate" description
- [ ] Verify `target_url` links to policy health tab
- [ ] System alert emails use correct URL from `appConfig.frontendUrl`

---

## Phase 2: Shared Constants & Types

### Overview
Create the runtime constant objects and new API response types needed by both backend and frontend.

### Implementation:

#### 2.1 Create RULE_MODES runtime constant
**File**: `packages/shared/src/constants/rule-modes.ts` (new file)

```typescript
import type { RuleMode } from '../types/rule';

export const RULE_MODES: Record<Uppercase<RuleMode>, RuleMode> = {
  DISABLED: 'disabled',
  SHADOW: 'shadow',
  LIVE: 'live',
} as const;
```

#### 2.2 Create enforcement health types
**File**: `packages/shared/src/types/enforcement-health.ts` (new file)

```typescript
export interface EnforcementConfidence {
  policyId: string;
  policySlug: string;
  confidence: number | null;
  totalAttempts: number;
  successfulEvals: number;
  errors: number;
  timeouts: number;
  circuitBreakerSkips: number;
  lastHealthyEval: string | null;
  segments: EnforcementSegment[];
}

export interface EnforcementSegment {
  evaluatedAt: string;
  status: 'evaluated' | 'error' | 'timeout' | 'circuit_breaker_skip';
  passed: boolean;
}

export interface EnforcementHealthResponse {
  overallConfidence: number | null;
  policies: EnforcementConfidence[];
  recentErrors: number;
  hasActiveCircuitBreakers: number;
}

export interface BillingHealthResponse {
  syncStatus: 'synced' | 'stale' | 'drift_detected' | 'unknown';
  lastEventAt: string | null;
  dedupMode: 'redis' | 'memory-fallback';
}

export interface SystemHealthDetailResponse {
  overall: 'healthy' | 'degraded' | 'critical';
  services: ServiceHealthEntry[];
  recentEvents: HealthEvent[];
}

export interface ServiceHealthEntry {
  name: string;
  status: 'healthy' | 'degraded' | 'critical';
  metric?: string;
  detail?: string;
}

export interface HealthEvent {
  timestamp: string;
  type: 'degraded' | 'recovered' | 'error' | 'info';
  service: string;
  title: string;
  description?: string;
  actionUrl?: string;
}

export interface CriticalAlert {
  id: string;
  service: string;
  title: string;
  description: string;
  affectedItems: string[];
  startedAt: string;
  severity: 'critical' | 'warning';
  resolved: boolean;
  resolvedAt: string | null;
}
```

**Note**: `CriticalAlert` no longer has `acknowledgedAt`/`acknowledgedBy` fields. Alerts are derived from current state and auto-resolve when conditions clear. Acknowledgment is handled via session-based dismissal on the frontend (stored in sessionStorage, re-appears next session if condition persists). This eliminates the need for a persistence layer.

#### 2.3 Export new constants and types
**File**: `packages/shared/src/index.ts` — add exports (there is no `constants/index.ts` barrel)

```typescript
// Add to existing exports:
export { RULE_MODES } from './constants/rule-modes';
export * from './types/enforcement-health';
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `rule-modes.spec.ts`: Verify `RULE_MODES` values match `RuleMode` type
- `rule-modes.spec.ts`: Verify all three modes are present

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm typecheck` passes across all packages
- [ ] Shared package builds successfully
- [ ] Downstream packages can import new types

#### Manual Verification:
- [ ] `RULE_MODES.DISABLED === 'disabled'` (trivial, covered by type check)

---

## Phase 3: Backend Observability Endpoints

### Overview
Create new health API endpoints that surface enforcement confidence, billing sync health, and system health to the frontend. Addresses DI wiring explicitly.

### Implementation:

#### 3.1 Enforcement health endpoint (batch query approach)
**File**: `apps/api/src/modules/policies/policies.controller.ts`
**Changes**: Add `GET /policies/enforcement-health` endpoint

```typescript
@Get('enforcement-health')
@Roles('owner', 'admin')
async getEnforcementHealth(@Req() req: AuthenticatedRequest) {
  return this.policiesService.getEnforcementHealth(req.user.orgId);
}
```

**File**: `apps/api/src/modules/policies/policies.service.ts`
**Changes**: Add `getEnforcementHealth()` method using batch queries (NOT N+1 per-policy loops).

```typescript
async getEnforcementHealth(orgId: string): Promise<EnforcementHealthResponse> {
  const db = getDb();
  const twentyFourHoursAgo = new Date(Date.now() - 24 * 3_600_000);

  // Batch 1: Get all active policies
  const activePolicies = await db
    .select({ id: policies.id, slug: policies.slug })
    .from(policies)
    .where(and(eq(policies.orgId, orgId), eq(policies.isActive, true)))
    .limit(100);

  if (activePolicies.length === 0) {
    return { overallConfidence: null, policies: [], recentErrors: 0, hasActiveCircuitBreakers: 0 };
  }

  const policyIds = activePolicies.map(p => p.id);

  // Batch 2: Single aggregated stats query for ALL policies
  const statsRows = await db
    .select({
      policyId: policyEvaluations.policyId,
      total: sql<number>`count(*)::int`,
      errors: sql<number>`count(*) filter (where ${policyEvaluations.status} = 'error')::int`,
      timeouts: sql<number>`count(*) filter (where ${policyEvaluations.status} = 'timeout')::int`,
      cbSkips: sql<number>`count(*) filter (where ${policyEvaluations.status} = 'circuit_breaker_skip')::int`,
      lastHealthy: sql<string>`max(${policyEvaluations.evaluatedAt}) filter (where ${policyEvaluations.status} = 'evaluated')`,
    })
    .from(policyEvaluations)
    .where(
      and(
        inArray(policyEvaluations.policyId, policyIds),
        gte(policyEvaluations.evaluatedAt, twentyFourHoursAgo),
      ),
    )
    .groupBy(policyEvaluations.policyId);

  // Batch 3: Single segments query for ALL policies (limited to 50 most recent per policy via window)
  const allSegments = await db
    .select({
      policyId: policyEvaluations.policyId,
      evaluatedAt: policyEvaluations.evaluatedAt,
      status: policyEvaluations.status,
      passed: policyEvaluations.passed,
    })
    .from(policyEvaluations)
    .where(
      and(
        inArray(policyEvaluations.policyId, policyIds),
        gte(policyEvaluations.evaluatedAt, twentyFourHoursAgo),
      ),
    )
    .orderBy(desc(policyEvaluations.evaluatedAt))
    .limit(500);

  // Build lookup maps
  const statsMap = new Map(statsRows.map(s => [s.policyId, s]));
  const segmentsByPolicy = new Map<string, typeof allSegments>();
  for (const seg of allSegments) {
    const list = segmentsByPolicy.get(seg.policyId) ?? [];
    if (list.length < 50) list.push(seg);
    segmentsByPolicy.set(seg.policyId, list);
  }

  // Assemble response
  const policyConfidences: EnforcementConfidence[] = activePolicies.map(policy => {
    const stats = statsMap.get(policy.id) ?? { total: 0, errors: 0, timeouts: 0, cbSkips: 0, lastHealthy: null };
    const segments = segmentsByPolicy.get(policy.id) ?? [];
    const successful = stats.total - stats.errors - stats.timeouts - stats.cbSkips;
    const confidence = stats.total > 0 ? Math.round((successful / stats.total) * 100) : null;

    return {
      policyId: policy.id,
      policySlug: policy.slug,
      confidence,
      totalAttempts: stats.total,
      successfulEvals: successful,
      errors: stats.errors,
      timeouts: stats.timeouts,
      circuitBreakerSkips: stats.cbSkips,
      lastHealthyEval: stats.lastHealthy,
      segments: segments.map(s => ({
        evaluatedAt: s.evaluatedAt.toISOString(),
        status: s.status as EvaluationStatus,
        passed: s.passed,
      })),
    };
  });

  const overallTotal = policyConfidences.reduce((a, p) => a + p.totalAttempts, 0);
  const overallSuccessful = policyConfidences.reduce((a, p) => a + p.successfulEvals, 0);
  const overallConfidence = overallTotal > 0 ? Math.round((overallSuccessful / overallTotal) * 100) : null;

  return {
    overallConfidence,
    policies: policyConfidences,
    recentErrors: policyConfidences.reduce((a, p) => a + p.errors + p.timeouts, 0),
    hasActiveCircuitBreakers: policyConfidences.filter(p => p.circuitBreakerSkips > 0).length,
  };
}
```

**Performance**: 3 queries total (policies, aggregated stats, segments) regardless of policy count. All use existing indexes on `policyId + evaluatedAt`.

**Required import addition**: Add `inArray` to the existing drizzle-orm imports in `policies.service.ts` (currently imports `eq, and, sql, desc, gte` — add `inArray`).

**Confidence = null when no evaluations**: When a policy has 0 evaluations in 24h, confidence returns `null` (not 100%). Frontend renders "No recent data" instead of a misleading green badge.

#### 3.2 Billing health endpoint
**File**: `apps/api/src/modules/billing/billing.controller.ts`
**Changes**: Add `GET /billing/health` endpoint. The controller calls `getDedupMode()` directly from `webhookService` (the existing injected property name — avoiding circular DI in billing.service.ts).

```typescript
@Get('health')
@Roles('owner', 'admin')
async getBillingHealth(@Req() req: AuthenticatedRequest) {
  const health = await this.billingService.getBillingHealthData(req.user.orgId);
  const dedupMode = this.webhookService.getDedupMode();
  return { ...health, dedupMode };
}
```

**File**: `apps/api/src/modules/billing/billing.service.ts`
**Changes**: Add `getBillingHealthData()` method (does NOT call stripeWebhookService — avoids circular DI).

```typescript
async getBillingHealthData(orgId: string): Promise<Omit<BillingHealthResponse, 'dedupMode'>> {
  const db = getDb();
  const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 3_600_000);

  const [lastEvent] = await db
    .select({ createdAt: billingEvents.createdAt })
    .from(billingEvents)
    .where(eq(billingEvents.orgId, orgId))
    .orderBy(desc(billingEvents.createdAt))
    .limit(1);

  const fortyEightHoursAgo = Date.now() - 48 * 3_600_000;
  const lastEventTime = lastEvent?.createdAt?.getTime() ?? 0;
  const isStale = lastEventTime > 0 && lastEventTime < fortyEightHoursAgo;

  return {
    syncStatus: isStale ? 'stale' : 'synced',
    lastEventAt: lastEvent?.createdAt?.toISOString() ?? null,
  };
}
```

**Note**: `getDedupMode()` already exists in `stripe-webhook.service.ts:33-35`. No new method needed. The billing controller already has `StripeWebhookService` injected as `this.webhookService` (see `billing.controller.ts:34`).

#### 3.3 System health detail endpoint
**File**: `apps/api/src/modules/system/system-health.controller.ts` (existing file, NOT `system.controller.ts`)
**Changes**: Add `GET /system/health/detail` and `GET /system/critical-alerts` endpoints

```typescript
@Get('health/detail')
@UseGuards(JwtGuard, OrgGuard, RolesGuard)
@Roles('owner', 'admin')
async getSystemHealthDetail(@Req() req: AuthenticatedRequest) {
  return this.systemHealthService.getHealthDetail(req.user.orgId);
}

@Get('critical-alerts')
@UseGuards(JwtGuard, OrgGuard, RolesGuard)
@Roles('owner', 'admin')
async getCriticalAlerts(@Req() req: AuthenticatedRequest) {
  return this.systemHealthService.getCriticalAlerts(req.user.orgId);
}
```

**Note**: The existing endpoints in this controller use only `@UseGuards(JwtGuard, OrgGuard)` without roles. The new endpoints add `RolesGuard` + `@Roles('owner', 'admin')` for admin-only access. `RolesGuard` is NOT globally registered — it must be imported per-controller via `@UseGuards(...)`. Add these imports to `system-health.controller.ts`:
```typescript
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
```

**File**: `apps/api/src/modules/system/system-health.service.ts` (NEW FILE)
**Changes**: Create `SystemHealthService` that aggregates health data. Uses the `healthRegistry` singleton via direct import (NOT DI injection — it is a module-level singleton, not a NestJS provider).

```typescript
import { Injectable } from '@nestjs/common';
import { healthRegistry } from '../../common/health-registry';
import { PoliciesService } from '../policies/policies.service';
import { WebhookRateLimiter } from '../webhooks/webhook-rate-limiter';
import type { SystemHealthDetailResponse, ServiceHealthEntry, CriticalAlert } from '@tinyops/shared';

@Injectable()
export class SystemHealthService {
  constructor(
    private readonly policiesService: PoliciesService,
    private readonly rateLimiter: WebhookRateLimiter,
  ) {}

  async getHealthDetail(orgId: string): Promise<SystemHealthDetailResponse> {
    const [policyHealth, infraHealth] = await Promise.all([
      this.policiesService.getHealthStatus(orgId),
      this.getInfraHealth(),
    ]);

    const services: ServiceHealthEntry[] = [
      {
        name: 'Policy Engine',
        status: policyHealth.reliabilityRate === null ? 'healthy'
          : policyHealth.reliabilityRate >= 95 ? 'healthy'
          : policyHealth.reliabilityRate >= 80 ? 'degraded'
          : 'critical',
        metric: policyHealth.reliabilityRate !== null
          ? `${policyHealth.reliabilityRate}% reliability`
          : undefined,
        detail: policyHealth.recentErrorCount > 0
          ? `${policyHealth.recentErrorCount} errors in 7d`
          : undefined,
      },
      {
        name: 'Rate Limiting',
        status: infraHealth.rateLimiter === 'redis' ? 'healthy' : 'degraded',
        metric: infraHealth.rateLimiter === 'redis' ? 'Redis (primary)' : 'Memory (fallback)',
      },
      {
        name: 'Dedup Store',
        status: infraHealth.dedup === 'redis' ? 'healthy' : 'degraded',
        metric: infraHealth.dedup === 'redis' ? 'Redis (primary)' : 'Memory (fallback)',
      },
      // Note: rateLimiter comes from WebhookRateLimiter.getMode() (returns 'redis' | 'memory-fallback')
      // dedup comes from healthRegistry.get('stripe-dedup')?.mode (returns 'redis' | 'memory-fallback')
      // Both return plain strings, so === 'redis' comparison is correct.
    ];

    const overall = services.some(s => s.status === 'critical') ? 'critical'
      : services.some(s => s.status === 'degraded') ? 'degraded'
      : 'healthy';

    return { overall, services, recentEvents: [] };
  }

  async getCriticalAlerts(orgId: string): Promise<{ alerts: CriticalAlert[] }> {
    const policyHealth = await this.policiesService.getHealthStatus(orgId);
    const alerts: CriticalAlert[] = [];

    if (policyHealth.reliabilityRate !== null && policyHealth.reliabilityRate < 50) {
      alerts.push({
        id: `policy-critical-${orgId}`,
        service: 'Policy Engine',
        title: 'Policy enforcement partially down',
        description: `Reliability at ${policyHealth.reliabilityRate}%. PRs are being auto-passed to avoid blocking.`,
        affectedItems: [],
        startedAt: new Date().toISOString(),
        severity: 'critical',
        resolved: false,
        resolvedAt: null,
      });
    }

    return { alerts };
  }

  private getInfraHealth() {
    const rateLimiterMode = this.rateLimiter.getMode();
    const dedupResult = healthRegistry.get('stripe-dedup');
    const dedupMode = dedupResult?.mode ?? 'redis';
    return { rateLimiter: rateLimiterMode, dedup: dedupMode };
  }
}
```

**DI Wiring — File**: `apps/api/src/modules/system/system.module.ts`
**Changes**: Register `SystemHealthService`, import `PoliciesModule`. `WebhookModule` is already imported (provides `WebhookRateLimiter`).

```typescript
@Module({
  imports: [WebhookModule, PoliciesModule],
  controllers: [SystemHealthController],
  providers: [SystemHealthService],
})
export class SystemModule {}
```

**DI Notes**:
- `PoliciesModule` must export `PoliciesService` — confirmed it does (`policies.module.ts:40` exports array includes it)
- `WebhookModule` must export `WebhookRateLimiter` — verify during implementation (if not exported, add it to the module's exports)
- `healthRegistry` singleton is imported directly (not DI) — no module dependency needed

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `policies.service.spec.ts`: Test `getEnforcementHealth()` returns correct confidence with batch queries
- `policies.service.spec.ts`: Test confidence = `null` when no evaluations (not 100%)
- `system-health.service.spec.ts`: Test `getHealthDetail()` aggregates services correctly
- `system-health.service.spec.ts`: Test `getCriticalAlerts()` returns alert when reliability < 50%

#### Integration Tests:
- `policies.controller.spec.ts`: Test `GET /policies/enforcement-health` returns 200 with expected shape
- `billing.controller.spec.ts`: Test `GET /billing/health` returns 200 with dedupMode
- `system-health.controller.spec.ts`: Test `GET /system/health/detail` returns 200

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm typecheck` passes
- [ ] All new endpoints return correct response shapes
- [ ] All queries have `.limit()` (QR-002 compliance)
- [ ] Role guards are present on all new endpoints
- [ ] No circular DI errors at runtime

#### Manual Verification:
- [ ] `GET /api/policies/enforcement-health` returns per-policy confidence with segments
- [ ] `GET /api/billing/health` returns sync status and dedup mode
- [ ] `GET /api/system/health/detail` aggregates all service statuses
- [ ] Policies with 0 evaluations show `confidence: null`

---

## Phase 4: Frontend Observability Components

### Overview
Build the four new components and enhance existing ones. Key design decisions from review:
- Ribbon segments are 6px tall (not 2px) — visible on all displays
- CriticalAlertCard uses static visual weight (no animation/pulse)
- OpsPulse popover is KEPT — panel is an additive "View full health" link
- BillingHealthStrip integrates into hero card header (no separate card wall)
- Signal deduplication: CriticalAlertCard suppresses DegradedModeBanner
- Confidence on policies LIST page (not just detail)

### Implementation:

#### 4.1 API client methods
**File**: `apps/web/src/lib/api-client.ts`
**Changes**: Add new API methods

```typescript
async getEnforcementHealth(): Promise<EnforcementHealthResponse> {
  return this.get('/policies/enforcement-health');
}

async getBillingHealth(): Promise<BillingHealthResponse> {
  return this.get('/billing/health');
}

async getSystemHealthDetail(): Promise<SystemHealthDetailResponse> {
  return this.get('/system/health/detail');
}

async getCriticalAlerts(): Promise<{ alerts: CriticalAlert[] }> {
  return this.get('/system/critical-alerts');
}
```

#### 4.2 PolicyConfidenceRibbon component
**File**: `apps/web/src/components/policies/policy-confidence-ribbon.tsx` (new)

A horizontal ribbon showing evaluation confidence over last 24 hours.

**Props:**
```typescript
interface PolicyConfidenceRibbonProps {
  confidence: number | null;
  segments: EnforcementSegment[];
  errors: number;
  timeouts: number;
  lastHealthyEval: string | null;
  totalAttempts: number;
}
```

**Visual spec (updated per UX review):**
- Segment height: **6px** with `rounded-sm` (not 2px — visible on all displays)
- Segment width: fixed **4px** each with 1px gaps
- Cap at 50 segments, most recent on right
- Green (`bg-emerald-500`) for `evaluated`, amber (`bg-amber-500`) for `timeout`, red (`bg-red-500`) for `error`/`circuit_breaker_skip`
- **Always show the ribbon when data exists** (do NOT collapse to invisible when 100%)
- Right-aligned confidence percentage in `text-xs font-mono text-content-tertiary` (e.g., `98%`)
- When `confidence === null` (no data, 0 evaluations in 24h): show "No recent evaluations" in `text-2xs text-content-tertiary`
- When `totalAttempts > 0 && totalAttempts < 5`: show confidence as `null` (treat as insufficient data), display "Still warming up — confidence stabilizes after a few evaluations" instead of a percentage. This prevents showing "100%" alongside "warming up" which is contradictory.
- Hover interaction: segment scales to 1.5x with tooltip showing timestamp and status (Framer Motion `whileHover={{ scaleY: 1.5 }}`)
- Info icon (`HelpCircle` 14px) with tooltip: "Shows how reliably this policy evaluates. 100% means every PR was checked successfully."
- `aria-valuenow`, `aria-valuetext` for screen readers
- Keyboard: single tab stop on ribbon, Enter/Space opens a popover with full segment breakdown

**Rendered in:**
- Policy detail page header (below name/description)
- **Also**: Policies LIST page — each policy card gets a mini confidence indicator (colored dot + percentage or "—" when null)

#### 4.3 SystemHealthPanel component
**File**: `apps/web/src/components/dashboard/system-health-panel.tsx` (new)

A slide-over panel (right edge, **440px** width) showing aggregated system health.

**Props:**
```typescript
interface SystemHealthPanelProps {
  open: boolean;
  onClose: () => void;
}
```

**Data sources:** Calls `getSystemHealthDetail()` on open, polls every 60s while open.

**Layout:**
- Header: "System Health" + manual refresh button (`RefreshCw` icon) + close button
- Overall status bar: 4px gradient bar using CSS gradient that shifts based on `overall` status
- Service list: each row has StatusPulse dot, name, status text, metric, AND a 3-dot micro-ribbon (last 3 health poll results rendered as tiny 3px colored dots). This transforms the list from "dots + text" to "at-a-glance temporal health" — adds visual distinction from OpsHealthStrip. Includes cause category when degraded (e.g., "GitHub API rate limit" / "Connection timeout").
- Recent events timeline (timestamp + title + description). Initially empty (`recentEvents: []` from backend — future enhancement to populate from system event log)
- Footer: "View full activity log" link

**Behavior:**
- Slides in from right with 300ms ease-in-out (Framer Motion)
- Background dims to `bg-black/10`
- Focus-trapped, Escape to close
- **Keyboard shortcut: `Cmd+Shift+H`** — registers in app keyboard listener
- Respects `prefers-reduced-motion`

**Trigger (ADDITIVE, not replacement):**
- **Keep the existing OpsPulse popover** for quick-glance rule failure view
- Add a "View full system health" link at the BOTTOM of the OpsPulse popover that opens SystemHealthPanel
- When system health is degraded/critical, add an amber badge dot overlay on the OpsPulse sidebar icon

#### 4.4 Dashboard degradation banner (new)
**File**: `apps/web/src/components/dashboard/system-degradation-banner.tsx` (new)

A persistent thin banner at the TOP of the dashboard (above OpsHealthStrip grid) that surfaces when `overall !== 'healthy'`. This is the "single at-a-glance trust indicator" from the consumer review.

**Props:**
```typescript
interface SystemDegradationBannerProps {
  overall: 'healthy' | 'degraded' | 'critical';
  primaryMessage: string;
  onViewDetails: () => void;
}
```

**Visual spec:**
- Only renders when `overall !== 'healthy'` (when healthy, the existing OpsHealthStrip green dots + "All systems operating normally" text in OpsPulse serve as the positive trust signal — absence of banner confirms health)
- Container: `rounded-xl border border-warning/20 bg-warning/[0.03] p-3 flex items-center justify-between` (amber for degraded, `border-danger/20 bg-danger/[0.03]` for critical)
- Left: StatusPulse dot + single sentence (e.g., "Policy enforcement reliability is below normal")
- Right: context-specific ghost button using `primaryMessage` to name the destination (e.g., "View policy health" / "View billing status" / "Open health panel" — NOT generic "View details")
- Dismissable per session (sessionStorage key). Re-appears next session if condition persists.
- No animation (static presence)
- `aria-live="polite"`, `role="status"`

**Rendered in:** Dashboard page, ABOVE `OpsHealthStrip` (first thing the 5-minute manager sees)

**Signal deduplication — coordinated via `useSignalPriority` hook:**

The three competing alert surfaces (`CriticalAlertCard`, `SystemDegradationBanner`, existing `DegradedModeBanner`) need coordination to avoid visual flicker from independent polling cycles. Create a `useSignalPriority` hook that derives from `SystemHealthProvider` context:

```typescript
// apps/web/src/hooks/use-signal-priority.ts (new)
// NOTE: Requires extending SystemHealthProvider to also fetch critical alerts and system detail.
// Current useSystemHealth() returns { data: SystemHealthResponse, loading, error }.
// Extend the provider to add: criticalAlerts (from getCriticalAlerts) and overall (from getSystemHealthDetail).

function useSignalPriority() {
  const { data: systemHealth } = useSystemHealth(); // existing shape
  const { data: detailData } = usePoll(() => apiClient.getSystemHealthDetail(), 60_000);
  const { data: alertsData } = usePoll(() => apiClient.getCriticalAlerts(), 60_000);

  const hasCriticalAlerts = (alertsData?.alerts?.length ?? 0) > 0;
  const isDegraded = detailData?.overall !== 'healthy';

  return {
    criticalAlerts: alertsData?.alerts ?? [],
    showCriticalAlertCard: hasCriticalAlerts,
    showDegradationBanner: isDegraded && !hasCriticalAlerts,
    showDegradedModeBanner: !isDegraded && !hasCriticalAlerts && systemHealth?.rateLimiter === 'memory-fallback',
  };
}
```

**Priority chain (strict):**
1. If `CriticalAlertCard` renders → suppress BOTH `SystemDegradationBanner` AND `DegradedModeBanner`
2. If `SystemDegradationBanner` renders (no critical alerts) → suppress `DegradedModeBanner`
3. `DegradedModeBanner` only renders when neither of the above is active

**Data coordination:** Extend `SystemHealthProvider` to also fetch `getCriticalAlerts()` in its 30s poll cycle (one additional lightweight call). Both the dashboard page and the hook read from the same context, eliminating race conditions between independent polling cycles.

**Implementation**: The dashboard page uses `useSignalPriority()` to conditionally render components:
```tsx
const { showCriticalAlertCard, showDegradationBanner } = useSignalPriority();
// ...
{showDegradationBanner && <SystemDegradationBanner ... />}
{showCriticalAlertCard && <CriticalAlertCards alerts={alerts} />}
```

The existing `DegradedModeBanner` component adds `const { showDegradedModeBanner } = useSignalPriority()` and returns `null` if suppressed.

#### 4.5 CriticalAlertCard component
**File**: `apps/web/src/components/dashboard/critical-alert-card.tsx` (new)

Dashboard grid card for critical system failures.

**Props:**
```typescript
interface CriticalAlertCardProps {
  alert: CriticalAlert;
  onDismiss: (alertId: string) => void;
}
```

**Visual spec (updated per UX review — NO animation, tinted pill):**
- Container: `rounded-xl border border-danger/40 bg-danger/[0.04] p-5` (static, no pulse)
- Top-right: tinted pill `bg-danger/10 text-danger text-2xs font-medium uppercase tracking-wider px-2 py-0.5 rounded-full` — "Critical" (matches existing transparency-based severity vocabulary — NOT solid `bg-danger text-white` which is a different visual system)
- Icon: `ShieldAlert` at **24x24** in `text-danger`
- Title: `text-sm font-semibold text-content-primary`
- Body: `text-xs text-content-secondary`, max 3 lines. Includes whether user action is needed: "This usually resolves automatically within minutes" vs "Review your GitHub App permissions."
- Affected list: `text-2xs font-mono text-content-tertiary`
- Buttons: "Dismiss" (localStorage with 4h TTL) + "View affected" → links to `/policies?filter=attention` (specific, not generic panel)
- Timestamp: `text-2xs text-content-tertiary` bottom-right
- `aria-live="assertive"`
- **Max 2 visible** — if 3+ alerts, show 2 + "and N more" link to SystemHealthPanel

**Lifecycle (no persistence layer needed):**
- Alerts are derived from current state (`getCriticalAlerts()`)
- "Dismiss" stores `{ alertId: dismissedAt }` in localStorage with 4-hour TTL. On render, filter out alerts where `Date.now() - dismissedAt < 4 * 3_600_000`. After 4 hours, if condition persists, alert resurfaces (appropriate for something broken that long). Cleanup: when `getCriticalAlerts()` returns, remove any localStorage entries whose IDs are not in the current alert set.
- Auto-resolves: when underlying condition clears, alert disappears from API response
- No acknowledgment endpoint (frontend-only dismissal with TTL eliminates need for persistence layer)

**Rendered in:** Dashboard page grid (conditional, between degradation banner and `OpsHealthStrip`)

#### 4.6 BillingHealthStrip (integrated into hero card)
**File**: `apps/web/src/components/settings/billing-tab.tsx`
**Changes**: Integrate health status into the existing plan hero card header (NOT a separate card).

**Implementation approach (per UX review — no card wall):**

- **Healthy state**: Inside hero card header area, top-right: `StatusPulse` dot (active) + "In sync" in `text-2xs`. Zero additional vertical space.
- **Stale state (>48h)**: Single-line amber indicator row at TOP INSIDE of hero card: "No recent billing changes — this is normal if you haven't changed your plan" with subtle `bg-warning/[0.03]` tint. Include "Sync now" ghost button.
- **Drift detected**: Full amber row: "Your plan may be out of date" + "Sync now" primary button.
- **Degraded dedup (memory-fallback)**: Separate banner ABOVE hero card (same pattern as DegradedModeBanner): "Billing updates may be slightly delayed — your plan and features are unaffected." with link to health panel.

This replaces the existing `BillingSyncStatus` component with richer contextual information framed around the user's concern ("is my plan correct?") not infrastructure ("is the webhook processing?").

#### 4.7 Enhance OpsHealthStrip with confidence
**File**: `apps/web/src/components/dashboard/ops-health-strip.tsx`
**Changes**: Show confidence percentage in policies card ONLY when `reliabilityRate < 95`.

- Format: inline with existing metric — `"2 need attention (87%)"` in single line
- Does NOT add a second line or increase card height
- At 95%+, the dot color and metric count communicate health (percentage hidden)

#### 4.8 Policies list page confidence indicators
**File**: `apps/web/src/app/(dashboard)/policies/page.tsx`
**Changes**: Add per-policy health indicator to the policies list.

- Each policy card/row gets a small StatusPulse dot + confidence percentage next to the policy name
- When confidence is `null` (no data): show gray dot with "—" and tooltip: "No evaluations yet — confidence will appear after this policy runs on a PR"
- When confidence < 80%: show red dot + percentage
- When confidence < 95%: show amber dot + percentage
- When confidence >= 95%: show green dot (no percentage needed)
- Degraded policies sort to top when "attention" filter is active

**Data source**: Use `getEnforcementHealth()` response which already returns per-policy confidence. Poll at same 60s interval as existing sidebar policy health polling.

#### 4.9 Frontend billing plan guard
**File**: `apps/web/src/components/settings/billing-tab.tsx`
**Changes**: Add guard for unknown plan states.

```typescript
const KNOWN_PLANS: PlanType[] = ['free', 'pro', 'team', 'business'];

if (!KNOWN_PLANS.includes(billingStatus.plan as PlanType)) {
  return (
    <div className="rounded-xl border border-warning/30 bg-warning/[0.03] p-5">
      <p className="text-sm font-medium">We couldn't determine your current plan.</p>
      <p className="text-xs text-content-secondary mt-1">
        Your features remain active. Try syncing with Stripe to resolve this.
      </p>
      <Button size="sm" variant="outline" onClick={handleSync} className="mt-3">
        Sync with Stripe
      </Button>
    </div>
  );
}
```

#### 4.10 Enhance BillingActivityLog with event-type icons
**File**: `apps/web/src/components/billing/billing-activity-log.tsx`
**Changes**: Add semantic icons and color coding per event type.

Map event types to icons (from lucide-react):
- `checkout.session.completed` → `ArrowUpRight` (emerald)
- `invoice.payment_succeeded` → `CheckCircle` (emerald)
- `customer.subscription.updated` → `RefreshCw` (content-tertiary)
- `customer.subscription.deleted` → `XCircle` (red)
- `invoice.payment_failed` → `AlertTriangle` (amber)
- Default → `Activity` (content-tertiary)

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `policy-confidence-ribbon.spec.tsx`: Renders segments at 6px height, shows "No recent evaluations" when null, shows "warming up" when < 5 attempts, handles 403 gracefully
- `system-health-panel.spec.tsx`: Opens/closes, renders service list with micro-ribbons, handles keyboard shortcut (Cmd+Shift+H)
- `critical-alert-card.spec.tsx`: Renders static (no animation), fires dismiss to localStorage, max 2 visible, shows tinted pill (not solid)
- `system-degradation-banner.spec.tsx`: Only renders when not healthy, suppressed by critical alerts, CTA button names the destination
- `use-signal-priority.spec.ts`: Correct priority chain (critical suppresses banner, banner suppresses DegradedModeBanner)

#### Integration Tests:
- Dashboard renders degradation banner when overall is degraded
- Dashboard renders CriticalAlertCard when alerts are present, limited to 2
- BillingTab shows integrated health in hero card
- Policies list page shows confidence indicators per policy

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm typecheck` passes
- [ ] All component tests pass
- [ ] No accessibility warnings (aria attributes present)
- [ ] No animation on CriticalAlertCard (verify no `animate` prop)

#### Manual Verification:
- [ ] PolicyConfidenceRibbon shows 6px segments on policy detail AND list page
- [ ] Segments are visible on non-Retina displays
- [ ] PolicyConfidenceRibbon shows "warming up" for policies with < 5 evaluations (no misleading 100%)
- [ ] PolicyConfidenceRibbon handles 403 on health data gracefully (non-admin users see fallback)
- [ ] SystemHealthPanel opens from OpsPulse popover "View full health" link
- [ ] SystemHealthPanel opens via Cmd+Shift+H
- [ ] SystemHealthPanel service rows show micro-ribbon (3-dot status history)
- [ ] OpsPulse popover STILL shows recent failures (not removed)
- [ ] Dashboard degradation banner appears at top when system is degraded
- [ ] Dashboard degradation banner CTA names the destination (not generic "View details")
- [ ] CriticalAlertCard has NO animation — static red appearance with tinted pill badge
- [ ] CriticalAlertCard dismiss persists for 4 hours (localStorage), not just current tab
- [ ] Signal deduplication: only ONE alert surface visible at a time (no concurrent banner + card + DegradedModeBanner)
- [ ] BillingTab health is integrated into hero card (no separate card wall)
- [ ] Unknown plan guard shows fallback UI with sync button
- [ ] Max 2 CriticalAlertCards visible (overflow links to panel)
- [ ] Policies list page null confidence shows tooltip explaining "no evaluations yet"

---

## Phase 5: Email & Notification Enhancements

### Overview
Improve email templates with deep-links, fallback text, and degradation alerts. Add `EventEmitter2` injection to `EnforcementService` for event emission.

### Implementation:

#### 5.1 Add EventEmitter2 to EnforcementService
**File**: `apps/api/src/modules/policies/enforcement.service.ts`
**Changes**: Add `EventEmitter2` to constructor injection

```typescript
import { EventEmitter2 } from '@nestjs/event-emitter';

// Update constructor (line 64-69) — add eventEmitter as 5th parameter:
constructor(
  private readonly conditionService: ConditionService,
  private readonly integrationsService: IntegrationsService,
  private readonly policiesService: PoliciesService,
  @InjectQueue('notification-triggers') private readonly triggerQueue: Queue,
  private readonly eventEmitter: EventEmitter2,
) {}
```

**Note**: The class is `ConditionService` (from `'../engine/condition.service'`), NOT `ConditionEvaluationService` (which does not exist).

**File**: `apps/api/src/modules/policies/policies.module.ts`
**Changes**: Ensure `EventEmitterModule` is available (it's globally registered in `app.module.ts` via `EventEmitterModule.forRoot()`, so no additional import needed — NestJS global modules are automatically available).

#### 5.2 Add fallback text to system alert emails
**File**: `packages/email/src/templates/system-alert.tsx`
**Changes**: Add fallback text below CTA button

```tsx
<Text style={{ fontSize: '12px', color: '#6b7280', marginTop: '16px' }}>
  If the link above doesn't work, log in at{' '}
  <Link href={appUrl} style={{ color: '#6b7280' }}>{appUrl}</Link>
  {' '}and navigate to Settings.
</Text>
```

#### 5.3 Improve system alert email deep-links
**File**: `apps/api/src/modules/notifications/system-alert.listener.ts`
**Changes**: Generate context-aware deep-link paths based on alert type.

```typescript
private getAlertActionPath(alertType?: string): string {
  switch (alertType) {
    case 'pr-health-rollback-failed':
    case 'pr-health-recovery-exhausted':
      return '/dashboard/pr-health';
    case 'webhook-rate-limiter-degraded':
      return '/settings?tab=webhooks';
    case 'notification-suppression':
      return '/settings?tab=notifications';
    case 'policy-enforcement-degraded':
      return '/policies?filter=attention';
    default:
      return '/dashboard';
  }
}
```

Update `sendDirectEmail` to pass the full deep-link URL:
```typescript
const appUrl = appConfig.frontendUrl;
const actionPath = this.getAlertActionPath(alertType);
const actionUrl = `${appUrl}${actionPath}`;

// Pass actionUrl to template data
data: { title, body, appUrl, actionUrl, severity, alertType },
```

#### 5.4 Add policy enforcement degradation as system alert type
**File**: `apps/api/src/modules/notifications/system-alert.listener.ts`
**Changes**: Handle new `'policy-enforcement-degraded'` alert type.

```typescript
// Add to type-title mapping:
'policy-enforcement-degraded': {
  title: 'Policy enforcement partially degraded',
  severity: 'warning' as const,
},
```

**File**: `apps/api/src/modules/policies/enforcement.service.ts`
**Changes**: Emit `system.degraded` event when >50% of batch fails.

```typescript
// After the existing notification trigger (around line 338):
if (isCritical) {
  this.eventEmitter.emit('system.degraded', {
    orgId,
    type: 'policy-enforcement-degraded',
    message: `${failedCount} of ${attemptedCount} policy evaluations failed for ${repo}#${prNumber}`,
  });
}
```

#### 5.5 Policy evaluation error email improvement
**File**: `packages/email/src/templates/policy-evaluation-error.tsx`
**Changes**: Add "What this means" section and fallback text.

```tsx
<Text style={{ fontSize: '13px', color: '#374151', fontWeight: 600, marginTop: '20px' }}>
  What this means
</Text>
<Text style={{ fontSize: '13px', color: '#6b7280' }}>
  {isCritical
    ? 'More than half of your policy checks could not run. PRs may be merging without full enforcement.'
    : 'This policy check could not complete. The PR was auto-approved to avoid blocking your workflow.'}
</Text>
<Text style={{ fontSize: '12px', color: '#6b7280', marginTop: '12px' }}>
  If the link above doesn't work, log in at{' '}
  <Link href={appUrl}>{appUrl}</Link> and go to Policies.
</Text>
```

#### 5.6 Email deep-links include specific context
**File**: `apps/api/src/modules/notifications/notification-trigger.processor.ts`
**Changes**: Update `policy_evaluation_failure` handler to use filtered policy URL

```typescript
// Line ~268: Change actionUrl to include filter
actionUrl: `${frontendUrl}/policies/${data.policyId}?tab=health`,
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `system-alert.listener.spec.ts`: Test `getAlertActionPath` returns correct paths for each type
- `system-alert.listener.spec.ts`: Test that email data includes `actionUrl` with deep-link
- `enforcement.service.spec.ts`: Test `system.degraded` event is emitted when `isCritical`
- `enforcement.service.spec.ts`: Test `EventEmitter2` is called with correct payload

#### Integration Tests:
- Render system-alert email template → verify fallback text is present
- Render policy-evaluation-error template → verify "What this means" section

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm typecheck` passes
- [ ] Email templates render without errors
- [ ] Event emission tests pass
- [ ] EventEmitter2 injection resolves correctly

#### Manual Verification:
- [ ] System alert email contains fallback text
- [ ] Email links point to correct deep-link paths with filters
- [ ] Policy evaluation error email explains what happened in plain language
- [ ] Critical policy failure triggers both notification AND system.degraded event

---

## Testing Strategy

Tests are integrated into each phase above (TDD approach). Summary:

| Phase | Unit Tests | Integration Tests |
|-------|-----------|-------------------|
| 1 | Commit status descriptions, Redis warning log, mode constants | Email URL verification |
| 2 | RULE_MODES values match type | Package builds |
| 3 | Health computation (batch queries, confidence = null) | Endpoint response shapes |
| 4 | Component rendering (5 test files) | Page-level integration (4 tests) |
| 5 | Alert path routing, EventEmitter2 injection, event emission | Email template rendering |

Use the `manage-tests` skill (planning mode) when implementing test files.

## Performance Considerations

- **Enforcement health endpoint**: 3 batch queries total (not N+1 per policy). Uses indexed `policyId + evaluatedAt`. Limited to 100 policies, 500 total segments.
- **System health detail**: Aggregates existing cached health data + one policies query.
- **Frontend polling**: New endpoints are admin-only. SystemHealthPanel only polls while open. Degradation banner uses existing `getOpsHealth()` call (already polling at 60s).
- **Billing health**: Two queries with existing indexes on `orgId + createdAt`.
- **Signal deduplication**: CriticalAlertCard presence suppresses redundant banners — reduces DOM elements, not adds them.

## Quality Rules Compliance (REQUIRED)

| Rule | Relevant? | How Satisfied |
|------|-----------|---------------|
| QR-001: No sequential loop updates | Yes | Phase 3.1 refactored to batch queries with `inArray`. No loop updates anywhere. |
| QR-002: All queries must have limits | Yes | All queries: `.limit(100)` policies, `.limit(500)` segments, `.limit(1)` last event |
| QR-003: No raw parseInt | No | N/A — no parseInt usage |
| QR-004: JSONB typed access | No | N/A — no new JSONB access |
| QR-005: Rate limiting fails closed | No | N/A — no rate limiting changes |
| QR-006: Dedup/idempotency TTL | No | N/A — no dedup changes (existing fix in #300) |
| QR-007: Token format validation | No | N/A — no token handling |
| QR-008: Public endpoints rate limited | No | N/A — all new endpoints require auth |
| QR-009: Fire-and-forget error logging | Yes | Phase 1.3 adds `logger.warn` to `unmarkProcessed` catch. Phase 5.4 event emission uses existing `.catch()` pattern on queue. |
| QR-010: Loops/waits must timeout | No | N/A — no polling loops added to backend |
| QR-011: DB commit before fallible side-effect | No | N/A — no new commit+side-effect patterns |
| QR-012: No hardcoded string literals | Yes | Phase 1.2 + Phase 2.1 — creates `RULE_MODES` constant and replaces hardcoded mode strings in `billing.service.ts`. Note: the same pattern exists in `integrations.service.ts` and `worker-main.ts` but those are out of scope for this issue (tracked under #309 cleanup). Once `RULE_MODES` exists, those files can be updated in a followup. |
| QR-013: Centralized config | Yes | Phase 1.1 — replaces `process.env.APP_URL` with `appConfig.frontendUrl` |
| QR-014: Distinct states | Yes | Phase 1.4 — commit status description now distinguishes block vs advisory fail-open behavior |
| QR-015: Bulk-load before loop | Yes | Phase 3.1 batch-loads all policies + stats via `inArray`. No per-iteration DB calls. |

## Migration Notes

- No database schema changes required — all new data comes from existing tables/columns
- No new migrations needed
- Frontend changes are additive (new components, enhanced existing)
- Shared package changes require rebuild (`pnpm build --filter @tinyops/shared`)
- Email template changes deploy with the API
- `SystemHealthService` is a new file that must be created and registered in `system.module.ts`
- `PoliciesModule` must be imported by `SystemModule` (verify `PoliciesService` is exported)
- `EventEmitter2` added to `EnforcementService` constructor (globally available via `EventEmitterModule.forRoot()`)
- Existing `OpsPulse` popover is PRESERVED (additive change, not replacement)
- Existing `BillingSyncStatus` component is replaced by integrated hero card health

## References

- Original issue: GitHub #304
- Out-of-scope issues: #317, #318, #319
- Quality rules: `docs/context/quality-rules.md`
- Audit baseline: `docs/context/audit-baseline.md`
- Dev workflow: `docs/context/dev-workflow.md`
- Existing health system: `apps/web/src/contexts/system-health-context.tsx`
- Policy health: `apps/api/src/modules/policies/policies.service.ts:573-596`
- Email templates: `packages/email/src/templates/`
- Enforcement service: `apps/api/src/modules/policies/enforcement.service.ts`
- Stripe webhook service: `apps/api/src/modules/billing/stripe-webhook.service.ts`
- System alert listener: `apps/api/src/modules/notifications/system-alert.listener.ts`
- System health controller: `apps/api/src/modules/system/system-health.controller.ts`
- Shared types: `packages/shared/src/types/`
- Brand identity: No border-l accents, no consumer-app animations, static visual weight for alerts
