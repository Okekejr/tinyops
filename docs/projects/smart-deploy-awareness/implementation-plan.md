## AI Context Summary

- **Purpose**: Implement "Smart Deploy Awareness" (Issue A from #94 decomposition) — post-deploy health alerting, manual rollback, enhanced Safe to Deploy banner, and shadow mode reporting
- **Use When**: Implementing deploy gates Phase 1; extending the Deploy Safety pack
- **Key Components**: Vercel provider, Deploy Safety pack rules, SafeToDeployBanner, BullMQ health-check worker, deploy-safety dashboard page, DeploySafetyService, HealthCheckService, pack_settings table
- **Critical Dependencies**: Vercel integration (connected + working rollback), GitHub integration (CI status checks), Slack integration (alerts), existing rule engine
- **Common Patterns**: Trigger-condition-action rules, BullMQ async workers, fail-open enforcement, shadow mode evaluation, provider bridge, event-driven decoupling
- **Related Files**: `apps/api/src/modules/integrations/providers/vercel.provider.ts`, `packages/shared/src/constants/deploy-safety-pack.ts`, `apps/web/src/components/deploy-safety/safe-to-deploy.tsx`, `apps/web/src/app/(dashboard)/dashboard/deploy-safety/page.tsx`, `apps/api/src/modules/policies/enforcement.service.ts`

# Smart Deploy Awareness — Implementation Plan

**Issue**: #94 (Phase A — decomposed from triple review)
**Branch**: `Okekejr/issue-94-smart-deploy-awareness`
**Estimated effort**: ~10 working days across 5 phases
**Review round**: R2 (addresses all findings from senior, consumer, and UX reviews)

## Skills To Be Used

- **manage-tests**: Use when implementing test files in Phases 1-5

## Overview

This plan implements the Minimum Lovable Product for deploy gates: **awareness and manual action, not automatic enforcement**. Users get better information about deploy safety (real CI status, health checks) and a one-click rollback button — but nothing blocks their deploys.

This directly addresses the triple review consensus: "For small teams, the cost of a false positive blocking a deploy exceeds the cost of the problems gates are trying to prevent. Build trust first, enforce later."

## Current State Analysis

### What exists:
- **SafeToDeployBanner** computes safety from 3 signals: freeze status, recent failure count (threshold: 3+), business hours (`apps/web/src/components/deploy-safety/safe-to-deploy.tsx`)
- **Deploy Safety pack** has 1 live rule (Slack deploy notification) and 2 "coming soon" stubs that return empty YAML (`packages/shared/src/constants/deploy-safety-pack.ts:29-48`)
- **Vercel provider** has a `rollback` action that redeploys the previous deployment via `POST /v13/deployments` with the previous deployment's UID — this triggers a full rebuild, not Vercel's Instant Rollback API (`apps/api/src/modules/integrations/providers/vercel.provider.ts:84-101`)
- **GitHub provider** has `actions.status` check that returns only the workflow run conclusion string — not the full object with name/timestamp (`apps/api/src/modules/integrations/providers/github.provider.ts:196-199`)
- **Enforcement service** demonstrates production-ready patterns: circuit breakers, fail-open, timeout handling, data confidence tracking (`apps/api/src/modules/policies/enforcement.service.ts`)
- **BullMQ infrastructure** has multiple queues registered per feature module (not in `app.module.ts`): `PoliciesModule`, `NotificationsModule`, `PrHealthModule` each register their own queues
- **Rule engine** supports shadow mode with `shadowSuccessCount`/`shadowEvaluationCount` tracking (`apps/api/src/modules/engine/executor.service.ts:103-125`)
- **usePoll hook** provides 60-second polling for the deploy safety dashboard (`apps/web/src/hooks/use-poll.ts`)
- **ConfirmationModal** has hardcoded `Trash2` icon and "can't recover" copy — needs extension for non-delete actions (`apps/web/src/components/ui/confirmation-modal.tsx`)
- **Motion presets**: `presets.dashboardBlur`, `timing.micro`, `StaggerItem`, `AnimatePresence` available for consistent animation (`apps/web/src/components/ui/motion.tsx`)
- **StatusPulse** component provides animated status dots with correct tokens and reduced-motion support (`apps/web/src/components/ui/status-pulse.tsx`)
- **WidgetErrorBoundary** wraps all existing dashboard widgets for crash isolation (`apps/web/src/components/ui/widget-error-boundary.tsx`)

### Key Discoveries:
- Vercel "rollback" is actually a **redeploy** (triggers full rebuild via `POST /v13/deployments`). The Vercel Instant Rollback API (`POST /v9/projects/:projectId/rollback`) is not used. The confirmation dialog must communicate this: "This redeploys the previous version (rebuild takes ~2-3 minutes)"
- GitHub `actions.status` returns only `conclusion` string — need a new `actions.latest_run` check to get `{ conclusion, name, created_at }` for the banner
- No pack-level config storage exists. `PacksService.activatePack()` consumes config during activation but doesn't persist it. A `pack_settings` table is needed
- Queues are registered per feature module, not in `app.module.ts`
- Deploy Safety pack requires `github` + `slack` but NOT `vercel` — Vercel integration is optional for enhanced features

## What We're NOT Doing

- **No auto-rollback** — too dangerous without months of shadow mode data proving reliability
- **No horizontal pipeline visualization** — the SafeToDeployBanner pattern answers "Can I deploy?" more effectively for small teams
- **No approval workflows** — enterprise overhead for 3-5 person teams
- **No Railway integration** — zero demand signal, zero code exists
- **No blocking/gating behavior** — awareness only; enforcement comes in Issue B
- **No Vercel deployment webhook ingestion** — deferred to Phase B; we use polling for health checks instead
- **No multi-endpoint health checks** — single health URL per org for Phase A (UI labels it "Primary health endpoint" to signal future expansion)

## Implementation Approach

Build incrementally in 5 phases, each delivering standalone value:

1. **Verify & harden Vercel rollback + foundation** — confirm the primitive works, add error handling, create storage for pack config, add SSRF-safe health check service
2. **Implement post-deploy health check rule** — new BullMQ worker, delayed health ping after deploy events, event-driven decoupling
3. **Enhance SafeToDeployBanner with CI status** — wire new GitHub `actions.latest_run` check into safety computation
4. **Add manual rollback button to dashboard** — one-click rollback with deploy context, rate limiting, proper confirmation UX
5. **Shadow mode reporting UI** — show what gates would have decided with premium animations

---

## Phase 1: Foundation — Vercel Hardening, Pack Config Storage, Health Check Service (2 days)

### Overview
Before building features, lay the foundation: harden the Vercel rollback, create persistent storage for pack-level settings, and build an SSRF-safe HTTP health check service. This phase has no user-visible output but unblocks all subsequent phases.

### Implementation:

#### 1. Create `pack_settings` table (DB migration)
**File**: `packages/db/src/schema/pack-settings.ts`

```typescript
export const packSettings = pgTable(
  'pack_settings',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: uuid('org_id').references(() => organizations.id, { onDelete: 'cascade' }).notNull(),
    packId: varchar('pack_id', { length: 100 }).notNull(),
    config: jsonb('config').notNull().default({}),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow(),
  },
  (table) => [
    index('idx_pack_settings_org_pack').on(table.orgId, table.packId),
  ],
);
```

Export from `packages/db/src/schema/index.ts`. Generate migration with `drizzle-kit generate`. Apply with `pnpm --filter @tinyops/db db:migrate` (reading `DATABASE_URL` from `apps/api/.env.local`).

This stores per-org, per-pack configuration: `healthUrl`, `vercelProject`, `delayMinutes`, `deployBranch`.

#### 2. Add PackSettingsService
**File**: `apps/api/src/modules/packs/pack-settings.service.ts`

CRUD service for `pack_settings`:
- `getConfig(orgId, packId)`: returns config JSONB or empty object
- `updateConfig(orgId, packId, config)`: upsert config
- Config is preserved across pack deactivation/reactivation — deactivating a pack only removes rules, not settings

#### 3. Create standalone HealthCheckService (SSRF-safe)
**File**: `apps/api/src/modules/deploy-safety/health-check.service.ts`

A dedicated HTTP service for health checks, NOT routed through the Vercel provider:

```typescript
@Injectable()
export class HealthCheckService {
  async check(url: string, timeoutMs = 10_000): Promise<HealthCheckResult> {
    this.validateUrl(url); // SSRF protection
    const start = Date.now();
    // ... perform GET, return { healthy, statusCode, responseTimeMs, error?, bodyPreview? }
  }

  private validateUrl(url: string): void {
    // 1. Must be https:// (reject http://)
    // 2. Resolve hostname via dns.resolve4/dns.resolve6
    // 3. Reject private/internal IP ranges: 10.x, 172.16-31.x, 192.168.x, 127.x, 169.254.x, fd00::/8, ::1
    // 4. Reject non-443 ports
    // 5. Follow max 1 redirect, re-validate redirect target
    // Throw AppException with code 'SSRF_BLOCKED' if validation fails
  }
}
```

This is NOT in the Vercel provider because:
- Health checking doesn't require Vercel credentials
- `ProviderContext` doesn't support `healthUrl` in its type
- Decoupling allows health checks without Vercel connected

#### 4. Remove `deployment.health` from Vercel provider scope
The original plan incorrectly placed health checks in the Vercel provider. Only add `deployment.latest` and `deployment.list` checks to the Vercel provider (not `deployment.health`).

#### 5. Add new Vercel provider checks
**File**: `apps/api/src/modules/integrations/providers/vercel.provider.ts`

Add two checks (NOT health — that's in HealthCheckService):

```typescript
{ name: 'deployment.latest', description: 'Latest deployment metadata', returnType: 'object' },
{ name: 'deployment.list', description: 'Recent deployments (up to 5)', returnType: 'array' },
```

`deployment.latest`: returns `{ uid, url, state, createdAt, commitSha, commitMessage, commitAuthor }` from `GET /v6/deployments?limit=1`. Commit fields are extracted from `meta` with null-safety: `meta?.githubCommitSha ?? null`, `meta?.githubCommitMessage ?? 'Manual deployment'`, `meta?.githubCommitAuthorName ?? 'Unknown'`. Non-GitHub deploys (CLI, manual) do NOT have these `meta` fields — null-checking is mandatory.

`deployment.list`: returns array of 5 most recent deployments with uid, url, state, createdAt, and commit info. Used by rollback UI to show "roll back to which version?"

#### 6. Add new GitHub provider check
**File**: `apps/api/src/modules/integrations/providers/github.provider.ts`

Add a new check `actions.latest_run` that returns the full workflow run object:

```typescript
{ name: 'actions.latest_run', description: 'Latest workflow run with metadata', returnType: 'object' },
```

Implementation: `GET /repos/{repo}/actions/runs?per_page=1`. If `workflow_runs` is empty (repo has no GitHub Actions), return `null` (not a string or object with 'unknown'). Otherwise return `{ conclusion, name, createdAt, htmlUrl }`. The frontend handles `null` by omitting the CI badge entirely — "no CI configured" is distinct from "CI status unknown due to error."

#### 7. Harden rollback error handling
**File**: `apps/api/src/modules/integrations/providers/vercel.provider.ts`

Improve the `rollback` action case:
- Wrap API calls in try/catch with specific error messages
- `HTTP 403`: "Vercel token may have expired or lacks deployment permissions"
- `HTTP 404`: "Project not found — verify the project name matches your Vercel dashboard"
- `deployments.length < 2`: `{ success: false, error: 'Only one deployment exists — nothing to roll back to' }`
- Success response includes: `{ success: true, data: { deploymentId, url, note: 'This triggers a rebuild of the previous deployment (~2-3 minutes)' } }`

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `pack_settings` CRUD: get returns empty config for new org, upsert creates and updates, config preserved on pack deactivation
- `HealthCheckService.validateUrl`: rejects `http://` URLs, rejects private IPs (10.x, 172.16.x, 192.168.x, 127.0.0.1, 169.254.169.254), rejects non-443 ports, accepts valid https URLs
- `HealthCheckService.check`: returns healthy:true for 200, returns healthy:false for 500, returns error on timeout, returns bodyPreview (first 200 chars)
- `rollback` returns specific error when only 1 deployment exists
- `rollback` returns specific error on HTTP 403/404
- `rollback` returns deploymentId, url, and rebuild note on success
- `deployment.latest` returns full deployment metadata with commit info
- `deployment.list` returns up to 5 recent deployments
- `actions.latest_run` returns conclusion, name, createdAt, htmlUrl

### Success Criteria:

#### Automated Verification:
- [x] Migration generates cleanly (`drizzle-kit generate`)
- [ ] All new tests pass
- [x] TypeScript compiles cleanly (`pnpm tsc --noEmit`)

#### Manual Verification:
- [ ] Pack settings persist and survive pack deactivation/reactivation
- [ ] Health check service correctly blocks private IP targets
- [ ] Rollback action works against a real Vercel project

---

## Phase 2: Post-Deploy Health Check Rule (2.5 days)

### Overview
Implement the "coming soon" `postDeployHealthCheck` rule. After a deploy event is detected (via the existing deploy notification), schedule a delayed health check that pings the user-configured URL and alerts via Slack if unhealthy. Uses event-driven decoupling — no pack-specific logic in the executor.

### Implementation:

#### 1. Create DeployHealthModule with queue registration
**File**: `apps/api/src/modules/deploy-safety/deploy-health.module.ts`

Create a feature module following the existing pattern (like `PoliciesModule`, `PrHealthModule`):

```typescript
@Module({
  imports: [
    BullModule.registerQueue({ name: 'deploy-health-checks' }),
    // ... other module imports
  ],
  providers: [DeployHealthCheckProcessor, HealthCheckService, DeploySafetyService],
  controllers: [DeploySafetyController],
})
export class DeployHealthModule {}
```

Register the queue HERE, not in `app.module.ts`, following the per-module pattern.

#### 2. Create DeploySafetyService
**File**: `apps/api/src/modules/deploy-safety/deploy-safety.service.ts`

Orchestration service for deploy safety features:
- `onDeployNotificationComplete(execution)`: called via event listener when a deploy notification rule succeeds. Checks if org has health URL configured (via `PackSettingsService`), enqueues delayed health check job if so.
- `triggerRollback(orgId, project, userId)`: orchestrates rollback (calls integrations, logs audit, sends Slack). Includes rate limiting: checks if a rollback audit event exists within the last 5 minutes for this org and rejects if so.
- `getPackConfig(orgId)`: delegates to `PackSettingsService`
- `updatePackConfig(orgId, config)`: validates then delegates to `PackSettingsService`. Validation includes:
  1. **SSRF check on healthUrl**: calls `HealthCheckService.validateUrl(config.healthUrl)` at write time, not just execution time. Rejects immediately with clear error ("URL must be https and not point to a private network")
  2. **YAML injection sanitization on channel, repo, deployBranch**: rejects values containing newlines (`\n`), double quotes (`"`), colons followed by space (`: `), or `#`. These characters could produce altered YAML when interpolated into rule templates. This also fixes the pre-existing YAML injection risk in the deploy notification rule's `channel` field

#### 3. Wire health check via event emitter (NOT in executor)
**File**: `apps/api/src/modules/engine/executor.service.ts`

Instead of embedding pack-specific logic in the executor, emit an event after successful rule execution:

First, extend the `StoredRule` interface to include `packId` (the DB column exists on the `rules` table but the typed interface omits it):

```typescript
// In StoredRule interface, add:
packId?: string | null;
```

Then emit the event after successful execution. **Critical**: the emission must happen OUTSIDE the `executionGuardService.execute()` callback and AFTER the entire try/catch block, so listener failures cannot corrupt the execution outcome:

```typescript
// AFTER the try/catch block that wraps executionGuardService.execute():
try {
  this.eventEmitter.emit('rule.execution.completed', {
    ruleId: actualRule.id,
    orgId: actualRule.orgId,
    packId: actualRule.packId,
    mode: actualRule.mode,
    triggerData,
  });
} catch (emitErr) {
  // Swallow — event listeners must never affect execution outcome
  log.warn({ err: emitErr, ruleId: actualRule.id }, 'Event emission failed');
}
```

The `DeploySafetyService` listens for this event and decides whether to enqueue a health check:

```typescript
@OnEvent('rule.execution.completed', { async: true })
async handleRuleCompleted(payload: RuleCompletedEvent) {
  if (payload.packId !== DEPLOY_SAFETY_PACK_ID) return;
  const config = await this.packSettingsService.getConfig(payload.orgId, DEPLOY_SAFETY_PACK_ID);
  if (!config.healthUrl) return;
  try {
    await this.healthCheckQueue.add('check', { ... }, {
      delay: (config.delayMinutes ?? 5) * 60 * 1000,
      jobId: `health:${payload.orgId}:${Date.now()}`,
    });
  } catch (err) {
    log.warn({ err, orgId: payload.orgId }, 'Failed to enqueue health check');
  }
}
```

The `{ async: true }` option ensures the listener runs as fire-and-forget — it never blocks the emitter or delays the webhook response.

This keeps the executor generic and pack-agnostic.

#### 4. Create health check processor
**File**: `apps/api/src/modules/deploy-safety/deploy-health-check.processor.ts`

BullMQ processor for `deploy-health-checks` queue:

Job data:
```typescript
interface DeployHealthCheckJob {
  orgId: string;
  ruleId: string;
  executionId: string;
  healthUrl: string;
  deployCommit: string;
  deployAuthor: string;
  repo: string;
  slackChannel: string;
  attempt: number;
  maxAttempts: number;
}
```

Processing logic:
1. Call `healthCheckService.check(healthUrl)` (SSRF-safe)
2. If 2xx → record success, done
3. If non-2xx or timeout → increment attempt
4. If `attempt < maxAttempts` (default 3), re-queue with 60-second delay
5. If `attempt >= maxAttempts` → record failure, send Slack alert

Slack alert respects existing notification preferences: check org's notification threshold (warnings-only vs. all) and quiet hours before sending.

Slack alert message includes actionable recovery:
```
Health check failed after deploy
• Repo: {repo}
• Commit: {deployCommit} by {deployAuthor}
• Health URL: {healthUrl}
• Status: {statusCode} (expected 2xx)
• Response time: {responseTimeMs}ms
• Checked {maxAttempts} times over {totalMinutes} minutes
→ [Rollback in TinyOps]({frontendUrl}/dashboard/deploy-safety)
→ [View in Vercel]({vercelDashboardUrl})
```

If same health endpoint has failed for 3+ consecutive deploys, append: "This endpoint has been failing since {firstFailureTime}. Consider checking your health endpoint configuration."

**Stale job guard**: Before executing, the processor re-fetches the org's pack settings to confirm `healthUrl` is still configured. If the URL was removed since the job was enqueued, skip execution and mark the job as `skipped`. Note: BullMQ v5 has no pattern-based job removal API, so we rely on this re-fetch guard rather than trying to cancel pending jobs when settings change. The delayed job fires, checks config, finds no healthUrl, and exits without action.

Concurrency: 3. Cleanup: `removeOnComplete: { count: 200 }`, `removeOnFail: { count: 500 }`.

#### 5. Implement the postDeployHealthCheck rule YAML
**File**: `packages/shared/src/constants/deploy-safety-pack.ts`

Replace the empty stub. **Architecture note**: The YAML rule below is the **notification** component only — it sends a Slack message saying "Health check scheduled." The actual health check is performed by the event-driven BullMQ processor (Phase 2, Step 4), NOT by this rule's action. The `DEPLOY_SAFETY_RULES.postDeployHealthCheck` entry serves as metadata for the settings UI and pack listing, while the real work happens in `DeploySafetyService`'s event listener.

Key change from R1: `requiresIntegration` is `null` (not `'vercel'`) because health checks use a standalone HTTP service, not the Vercel provider. The Slack dependency is already satisfied at the pack level.

```typescript
postDeployHealthCheck: {
  name: 'Post-Deploy Health Check',
  description: 'Ping a health endpoint after deploy and alert if unhealthy',
  status: 'live' as const,
  optional: true,
  requiresIntegration: null,
  defaultThreshold: null as number | null,
  unit: null as string | null,
  yaml: (config: { repo: string; channel: string; healthUrl: string; delayMinutes?: number }) =>
    `name: Post-Deploy Health Check
trigger:
  type: webhook
  event: push
condition:
  provider: github
  check: ref
  operator: eq
  value: "refs/heads/${config.deployBranch ?? 'main'}"
action:
  provider: slack
  method: send_message
  params:
    channel: "${config.channel}"
    message: "Health check scheduled for ${config.repo} (checking in ${config.delayMinutes ?? 5} min)"`,
},
```

Update pack metadata:
- `liveRuleCount`: 1 → 1 (health check is `optional: true` and only activates when health URL is configured — don't count it in the default live count)
- `optionalRuleCount`: 0 → 1 (health check is an optional add-on)
- `comingSoonCount`: 2 → 1
- `optionalIntegrations`: [] → ['vercel']

#### 6. Update pack activation to handle health check config
**File**: `apps/api/src/modules/packs/packs.service.ts`

In `generatePackYaml()`, add logic for `postDeployHealthCheck`:
- Generate if `config.healthUrl` is provided (no Vercel requirement)
- Pass `healthUrl`, `channel`, `delayMinutes`, and `deployBranch` from config

#### 7. Add health check configuration to deploy safety settings
**File**: `apps/web/src/app/(dashboard)/dashboard/deploy-safety/settings/page.tsx`

Add a new "Deployment Monitoring" settings section (separate card below rule list, matching `rounded-xl border border-edge bg-surface-secondary p-5` pattern):

**Fields:**
- "Primary health endpoint" (text input, placeholder: `https://your-app.vercel.app/api/health`)
  - Server-side and client-side validation (must be https)
  - Inline guidance below input: "Should return a non-200 status when unhealthy. A simple /api/health route that checks your database connection is ideal."
- "Check delay" (numeric input, default: 5, range: 1-30 minutes)
- "Deploy branch" (text input, default: "main", helper: "Health checks only run for deploys to this branch, not preview deployments")
- "Test endpoint" button (`Button variant="secondary" size="sm"`):
  - Loading state: `Loader2` spinner + "Testing..." label
  - Result card wrapped in `<AnimatePresence mode="wait">` to enable animated exit on dismiss/auto-dismiss. Uses `presets.fadeIn` (which includes exit variant `{ opacity: 0, y: -4 }`)
  - Success: inline result card below input with `StatusPulse status="active"` + response time + status code + body preview (first 200 chars). Auto-dismiss after 10s via `setTimeout` that triggers unmount within AnimatePresence
  - Failure: inline result card with `StatusPulse status="critical"` + error message. Does NOT auto-dismiss — user must explicitly dismiss or fix the URL
- `InfoTooltip` on section header: "We'll ping this URL after each deploy to your configured branch. If it returns non-2xx 3 times, you'll get a Slack alert."

Save persists to `pack_settings` via `DeploySafetyService.updatePackConfig()`.

#### 8. Add onboarding nudge for new features
**File**: `apps/web/src/app/(dashboard)/dashboard/deploy-safety/page.tsx`

After Deploy Safety is activated but health URL is not configured, show a subtle prompt card in the dashboard (between the banner and stat cards):

```
"Add a health endpoint to get post-deploy monitoring"
[Configure] → links to /dashboard/deploy-safety/settings
```

Uses existing card style (`rounded-xl border border-accent/20 bg-accent/5 p-4`) with `presets.fadeIn` entry animation. Dismissible via `X` icon button (`min-w-6 min-h-6` touch target for WCAG 2.2 compliance) that persists dismissal in localStorage.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- Health check processor: records success on 2xx response
- Health check processor: retries on non-2xx up to maxAttempts
- Health check processor: sends Slack alert after all attempts exhausted
- Health check processor: handles timeout gracefully
- Health check processor: respects notification preferences (quiet hours, threshold)
- Health check processor: appends consecutive failure note when 3+ consecutive fails
- Event listener only enqueues for deploy-safety pack rules
- Event listener skips when no healthUrl configured
- Pack YAML generation includes health check when healthUrl provided
- Pack YAML generation skips health check when no healthUrl
- Pack YAML generation uses custom deployBranch when configured

#### Integration Tests:
- Full flow: deploy notification → event emitted → health check enqueued → health check executes → Slack alert sent (using test doubles)

### Success Criteria:

#### Automated Verification:
- [ ] All health check processor tests pass
- [ ] Event listener tests pass
- [ ] Pack YAML generation tests pass
- [x] TypeScript compiles cleanly
- [ ] Lint passes

#### Manual Verification:
- [ ] Configure health URL in deploy safety settings (settings persist on page reload)
- [ ] Trigger a deploy notification → health check job appears in queue after configured delay
- [ ] Health check against a live URL records correct status
- [ ] Health check against an unreachable URL sends Slack alert after retries
- [ ] "Test endpoint" button shows response time, status code, and body preview
- [ ] "Test endpoint" rejects private IPs with clear error message
- [ ] Onboarding nudge appears when health URL not configured, dismissible

---

## Phase 3: Enhanced SafeToDeployBanner with CI Status (2 days)

### Overview
Wire GitHub CI status into the safety computation. Uses the new `actions.latest_run` check (Phase 1) to get conclusion, workflow name, and timestamp — not the existing `actions.status` which only returns a string.

### Implementation:

#### 1. Add CI status endpoint to DeploySafetyController
**File**: `apps/api/src/modules/deploy-safety/deploy-safety.controller.ts`

Add `GET /api/deploy-safety/ci-status?repo=...`:
1. Get org's GitHub integration credentials
2. Call `github.fetchData(creds, 'actions.latest_run', { repo })` — the NEW check from Phase 1
3. Return `{ ciStatus: 'success' | 'failure' | 'pending' | 'unknown', lastRunAt: string | null, workflowName: string | null }`
4. On fetch failure, return `{ ciStatus: 'unknown', lastRunAt: null, workflowName: null }` (fail-open)

#### 2. Add deploy status endpoint to DeploySafetyController
**File**: `apps/api/src/modules/deploy-safety/deploy-safety.controller.ts`

Add `GET /api/deploy-safety/deploy-status`:
1. Get org's Vercel integration credentials (if connected)
2. Call `vercel.fetchData(creds, 'deployment.latest')` — the NEW check from Phase 1
3. Return `{ latestDeploy: { uid, url, state, createdAt, commitSha, commitMessage, commitAuthor } | null, vercelConnected: boolean }`

#### 3. Add API client methods
**File**: `apps/web/src/lib/api-client.ts`

```typescript
getCiStatus: (repo?: string) =>
  request<{ ciStatus: string; lastRunAt: string | null; workflowName: string | null }>(
    `/api/deploy-safety/ci-status${repo ? `?repo=${encodeURIComponent(repo)}` : ''}`
  ),

getDeployStatus: () =>
  request<{ latestDeploy: {...} | null; vercelConnected: boolean }>(
    '/api/deploy-safety/deploy-status'
  ),
```

#### 4. Wire CI + deploy status into dashboard polling
**File**: `apps/web/src/app/(dashboard)/dashboard/deploy-safety/page.tsx`

Add `getCiStatus` and `getDeployStatus` to the `usePoll` fetch batch (6 total endpoints). Switch from `Promise.all()` with individual `.catch()` to `Promise.allSettled()` — this makes fail-open intent explicit and prevents a slow endpoint (e.g., Vercel API timeout at 10s) from blocking the entire poll result. Extract successful values with fallback defaults for rejected promises.

#### 5. Enhance computeSafetyStatus with CI awareness and degraded state
**File**: `apps/web/src/app/(dashboard)/dashboard/deploy-safety/page.tsx`

Update `computeSafetyStatus()`:
- Accept `ciStatus` and `ciFetchFailed` as **optional** parameters with defaults (`ciStatus: string = 'unknown'`, `ciFetchFailed: boolean = false`). This keeps the single existing caller at line 214 working without modification until it's updated to pass CI data in the same PR
- If `ciStatus === 'failure'` → add reason "CI checks are failing on latest commit", set status to at least `'warning'`
- If `ciStatus === 'pending'` → add reason "CI checks still running", set status to at least `'caution'`
- If `ciStatus === 'unknown'` AND `ciFetchFailed === true` (GitHub connected but fetch failed) → set `degraded: true` on the return value. If GitHub is NOT connected, don't set degraded (CI was never expected)
- Return `degraded` flag so the banner shows "Some safety checks unavailable"

#### 6. Enhance SafeToDeployBanner component
**File**: `apps/web/src/components/deploy-safety/safe-to-deploy.tsx`

Add new props:
```typescript
ciStatus?: 'success' | 'failure' | 'pending' | 'unknown';
latestDeployUrl?: string | null;
vercelConnected?: boolean;
```

Display CI status using the existing **StatusPulse** component (not custom dots):
- Success: `<StatusPulse status="active" />` + "CI passing" label
- Failure: `<StatusPulse status="critical" />` + "CI failing" label
- Pending: `<StatusPulse status="warning" />` + "CI running" label
- Unknown/not provided: omit entirely

CI badge transitions use `AnimatePresence` with `presets.fadeIn` for appearance, `timing.micro` (150ms) for state crossfade.

If `vercelConnected` and `latestDeployUrl`, show the deploy URL as a clickable link.

**Reduced motion**: Use `useReducedMotion()` hook. When enabled, skip badge transitions — render immediately without animation.

#### 7. Add Vercel upgrade prompt (progressive disclosure)
**File**: `apps/web/src/app/(dashboard)/dashboard/deploy-safety/page.tsx`

When Vercel is NOT connected but Deploy Safety IS active, show a subtle prompt card:

```
"Deploy Safety is running in basic mode. Connect Vercel to unlock: one-click rollback, deployment health monitoring."
[Connect Vercel] → /integrations
```

Uses `rounded-xl border border-edge/50 bg-surface-secondary/50 p-4` with `presets.fadeIn`. Dismissible.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `computeSafetyStatus` returns 'warning' when ciStatus is 'failure'
- `computeSafetyStatus` returns 'caution' when ciStatus is 'pending'
- `computeSafetyStatus` sets degraded:true when ciStatus is 'unknown' due to fetch failure
- `computeSafetyStatus` does NOT set degraded when GitHub is not connected
- `computeSafetyStatus` combines CI failure with freeze active correctly
- CI status API uses `actions.latest_run` and returns correct shape
- Deploy status API returns null when Vercel not connected

#### Integration Tests:
- Dashboard renders CI status with StatusPulse when data available
- Dashboard renders without CI badge and shows degraded when fetch fails

### Success Criteria:

#### Automated Verification:
- [ ] computeSafetyStatus tests pass
- [ ] API endpoint tests pass
- [ ] TypeScript compiles cleanly
- [ ] Lint passes

#### Manual Verification:
- [ ] Banner shows "CI passing" with green StatusPulse when latest workflow succeeds
- [ ] Banner shows "CI failing" with red StatusPulse and upgrades to warning status
- [ ] Banner shows "Some safety checks unavailable" when GitHub fetch fails
- [ ] Banner works normally (no CI badge, no degraded) when GitHub not connected
- [ ] Vercel upgrade prompt appears when Vercel not connected, dismissible

---

## Phase 4: Manual Rollback Button (2 days)

### Overview
Add a rollback button to the deploy safety dashboard with full deployment context (what you're rolling back from/to), rate limiting, proper confirmation UX, and actionable error recovery.

### Implementation:

#### 1. Add `warning` variant to Button, then extend ConfirmationModal

**File**: `apps/web/src/components/ui/button.tsx`

Add a `warning` variant to the `buttonVariants` object:
```typescript
warning: 'bg-status-warning-subtle text-status-warning border border-status-warning/20 hover:bg-status-warning-muted',
```

This is needed because ConfirmationModal passes its `variant` directly to `<Button variant={variant}>`.

**File**: `apps/web/src/components/ui/confirmation-modal.tsx`

Then add configurable props to support rollback (and future non-delete confirmations):
- `confirmIcon?: LucideIcon` (default: `Trash2` for backward compat)
- `variant?: 'danger' | 'warning'` (default: `'danger'`). Warning variant uses the new amber Button variant
- `subtext?: string | null` (default: `"We can't recover this once it's gone."` — preserving the exact existing hardcoded copy for all 8 current callers. Pass `null` to explicitly hide it for the rollback case)

This is a small, backward-compatible extension — all 8 existing callers are unaffected because they omit `subtext` and get the existing default.

#### 2. Add rollback endpoint to DeploySafetyController
**File**: `apps/api/src/modules/deploy-safety/deploy-safety.controller.ts`

Add `POST /api/deploy-safety/rollback`:
```typescript
@Post('rollback')
@UseGuards(JwtGuard, RoleFreshnessGuard, OrgGuard, RolesGuard)
@Roles('owner', 'admin')
async triggerRollback(
  @Req() req: AuthenticatedRequest,
  @Body() body: { project: string },
) {
  return this.deploySafetyService.triggerRollback(req.user.orgId, body.project, req.user.id);
}
```

Uses the correct `@Roles('owner', 'admin')` + `RolesGuard` pattern (not the non-existent `RoleGuard()`).

**Rate limiting**: `DeploySafetyService.triggerRollback()` uses Redis atomic rate limiting via `SET NX EX 300` (set-if-not-exists with 5-minute TTL) on key `rollback:rate:{orgId}`, matching the `RedisStateStore` pattern used by `PrHealthService`. This is race-condition safe (unlike audit-event read-then-write). The audit event is still written for the audit trail, but the Redis key is the rate limiter. Returns `{ success: false, error: 'A rollback was triggered recently. Please wait a few minutes.' }` if rate-limited.

#### 3. Add API client method
**File**: `apps/web/src/lib/api-client.ts`

```typescript
triggerRollback: (project: string) =>
  request<{ success: boolean; data?: { deploymentId: string; url: string; note: string }; error?: string }>(
    '/api/deploy-safety/rollback',
    { method: 'POST', body: JSON.stringify({ project }) }
  ),
```

#### 4. Create RollbackButton component
**File**: `apps/web/src/components/deploy-safety/rollback-button.tsx`

Props:
```typescript
interface RollbackButtonProps {
  project: string | null;
  vercelConnected: boolean;
  canManage: boolean;
  latestDeploy?: { uid: string; url: string; state: string; createdAt: string; commitSha?: string; commitMessage?: string; commitAuthor?: string } | null;
  previousDeploy?: { uid: string; url: string; createdAt: string; commitSha?: string; commitMessage?: string } | null;
  onRollbackComplete?: () => void;
}
```

**Confirmation dialog** uses the extended ConfirmationModal with:
- `confirmIcon={RotateCcw}`
- `variant="warning"` (not danger — rollback is recoverable)
- `subtext={null}` (no "can't recover" text)
- `confirmLabel="Redeploy Previous Version"`
- Body content shows deployment context:
  - "Current: {commitMessage} ({commitSha short}) deployed {relative time}"
  - "Rolling back to: {prevCommitMessage} ({prevCommitSha short}) deployed {relative time}"
  - "This promotes the previous deployment. Your current code is not deleted — you can redeploy it by pushing to main."
  - "Rebuild takes ~2-3 minutes."

**Loading states:**
- Confirmation dialog: use existing `confirming` prop on ConfirmationModal (shows `Loader2` + disabled)
- Banner: emit a `rollingBack` state so parent can show `StatusPulse status="warning" label="Rolling back..."`

**Success state**: toast "Rollback initiated. Rebuilding previous version: {url}" with `Sonner`

**Error state**: toast with actionable next steps:
- Rate limited: "A rollback was triggered recently. Please wait a few minutes."
- Network error: "Rollback failed: connection error. Try again, or go to your Vercel dashboard to rollback manually. [Open Vercel →]"
- Auth error: "Rollback failed: Vercel token may have expired. Reconnect in Integrations settings."
- Generic: "Rollback failed: {error}. You can try again, or rollback manually in Vercel."

**Focus management**: `triggerRef` captures the button ref. On dialog close (cancel or success), focus returns to the trigger button. `aria-label="Redeploy previous version for {project}"`.

**Disabled states** with tooltips: "Connect Vercel to enable rollback" / "Admin or owner role required"

**Reduced motion**: No custom animations on this component — uses ConfirmationModal's built-in handling.

#### 5. Add Vercel project to settings
**File**: `apps/web/src/app/(dashboard)/dashboard/deploy-safety/settings/page.tsx`

Add "Vercel project name" field to the "Deployment Monitoring" section (same card as health URL from Phase 2):
- Label: "Vercel project name"
- Placeholder: "my-project"
- Helper: "Find this in your Vercel dashboard → Project Settings. Used for rollback and deployment status."
- Link: "Need help finding it?" → inline expandable hint showing a screenshot path description

#### 6. Wire rollback button into dashboard
**File**: `apps/web/src/app/(dashboard)/dashboard/deploy-safety/page.tsx`

Place `RollbackButton` **inside the SafeToDeployBanner** (not in the header row — the header is already crowded with PeriodToggle + Settings).

First, extend `SafeToDeployBanner` to accept a `children?: ReactNode` prop, rendered inside the `.flex.items-start.gap-4` container as a peer to the icon and content divs:

```tsx
// In SafeToDeployBanner component:
<div className="flex items-start gap-4">
  {/* icon */}
  {/* content */}
  {children} {/* action slot — right-aligned via ml-auto */}
</div>
```

Then in the dashboard page:

```tsx
<SafeToDeployBanner ...>
  <div className="flex items-center gap-2 ml-auto shrink-0">
    <RollbackButton ... />
  </div>
</SafeToDeployBanner>
```

This co-locates the action with the safety context. On mobile (<768px), the button drops below the subtitle as a full-width secondary action.

Wrap in `<WidgetErrorBoundary>` (or the banner's existing boundary covers it).

Pass `latestDeploy` and `previousDeploy` from the deploy status API so the confirmation shows deployment context.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- ConfirmationModal: renders custom icon when `confirmIcon` provided
- ConfirmationModal: hides subtext when `subtext={null}`
- ConfirmationModal: uses warning colors when `variant="warning"`
- Rollback API calls Vercel provider rollback action
- Rollback API logs audit event
- Rollback API returns 403 for member role
- Rollback API rejects when rate-limited (rollback within 5 min)
- Rollback API returns 400 when Vercel not connected
- RollbackButton renders disabled with tooltip when Vercel not connected
- RollbackButton shows deployment context in confirmation dialog
- RollbackButton shows actionable error messages per error type
- RollbackButton returns focus to trigger after dialog closes

#### Integration Tests:
- Full flow: click rollback → confirm → API call → success toast → poll refresh

### Success Criteria:

#### Automated Verification:
- [ ] ConfirmationModal extension tests pass
- [ ] Rollback API tests pass (including rate limiting)
- [ ] RollbackButton component tests pass
- [ ] TypeScript compiles cleanly
- [ ] Lint passes

#### Manual Verification:
- [ ] Rollback button appears inside SafeToDeployBanner when Vercel is connected
- [ ] Confirmation shows current and target deployment details
- [ ] Confirmation dialog says "Redeploy Previous Version" (not "Delete")
- [ ] Loading state shows in both dialog button and banner
- [ ] Error messages include specific recovery guidance
- [ ] Rate limiting prevents rapid successive rollbacks
- [ ] Rollback is logged in audit trail
- [ ] Focus returns to rollback button after dialog closes

---

## Phase 5: Shadow Mode Reporting (2 days)

### Overview
Show what deploy gates "would have decided" without blocking anything. This builds trust and provides data for graduating from awareness to enforcement (Issue B). Uses premium animations and clear visual distinction from live data.

### Implementation:

#### 1. Add shadow gate evaluation via event listener
**File**: `apps/api/src/modules/deploy-safety/deploy-safety.service.ts`

Extend the existing `rule.execution.completed` event handler (from Phase 2) to also run shadow gate evaluation AFTER enqueueing the health check (not before, so the notification isn't delayed):

```typescript
@OnEvent('rule.execution.completed')
async handleRuleCompleted(payload: RuleCompletedEvent) {
  if (payload.packId !== DEPLOY_SAFETY_PACK_ID) return;
  
  // Both operations are independent — fire both concurrently with individual error isolation
  const [healthResult, shadowResult] = await Promise.allSettled([
    this.enqueueHealthCheckIfConfigured(payload),
    this.evaluateShadowGates(payload),
  ]);
  if (healthResult.status === 'rejected') log.warn({ err: healthResult.reason, orgId: payload.orgId }, 'Health check enqueue failed');
  if (shadowResult.status === 'rejected') log.warn({ err: shadowResult.reason, orgId: payload.orgId }, 'Shadow gate evaluation failed silently');
}
```

`evaluateShadowGates()` runs with a 5-second independent timeout via `Promise.race`. It checks:
1. **CI status**: `github.fetchData(creds, 'actions.latest_run', { repo })`
2. **Business hours**: `scheduleGuardService.evaluate()`
3. **Freeze window**: freeze status check
4. **Health endpoint**: `healthCheckService.check(healthUrl)` (if configured)

Each gate evaluation is individually try/caught — a failed GitHub fetch doesn't prevent business hours evaluation.

Store results in the execution record's `actionResult.shadowGates`:
```typescript
{
  shadowGates: {
    evaluatedAt: string;
    gates: Array<{ name: string; passed: boolean; detail: string }>;
    wouldHaveBlocked: boolean;
    overallResult: 'all-clear' | 'would-warn' | 'would-block';
  }
}
```

If the 5-second timeout fires, silently skip — don't record partial results.

**Upgrade path note**: For Phase B (enforcement), this JSONB data will be migrated to a dedicated `shadow_gate_evaluations` table for efficient aggregate queries. For Phase A's small-team scale, JSONB iteration is acceptable.

#### 2. Add shadow gate summary to analytics
**File**: `apps/api/src/modules/deploy-safety/deploy-safety.controller.ts`

Add `GET /api/deploy-safety/shadow-summary`:
- Queries recent executions where `actionResult.shadowGates` is not null
- Returns aggregated `shadowGateSummary`:
```typescript
{
  totalEvaluated: number;
  wouldHaveBlocked: number;
  gatePassRates: Array<{ gate: string; passRate: number; total: number }>;
  recentResults: Array<{ executionId: string; evaluatedAt: string; gates: Gate[]; wouldHaveBlocked: boolean }>;
}
```

#### 3. Create ShadowGateReport component
**File**: `apps/web/src/components/deploy-safety/shadow-gate-report.tsx`

**Visual distinction from live data**: Uses `bg-surface-secondary/50` with `border-dashed border-edge/50` and `Badge variant="shadow" size="sm"` (purple tint) in the header. This signals "simulation, not real."

**Layout**: `rounded-xl border border-dashed border-edge/50 bg-surface-secondary/50 p-5`

**Header**: `Badge variant="shadow"` + "Gate Simulation" + `InfoTooltip`: "Shows what deploy gates would have decided on recent deploys. Nothing is blocked — this is observation mode."

**Content**:
- Summary line: "X of Y recent deploys would have triggered a warning" (not "blocked" — avoids anxiety). Uses amber text if any flagged. Clarification text: "This is informational only — nothing was blocked."
- Per-gate pass rate bars: animated from width 0 to target using `GSAPLineDraw`-style `clipPath` animation. Pass rate numbers count up from 0 via `GSAPCounter`. Status colors: green >90%, amber 50-90%, red <50%. Gate result dots use inline `h-2 w-2 rounded-full` dots (NOT left-border accents).
- Recent results list (last 5): compact rows with deploy timestamp, gate result dots, and "All clear" / "Would warn: {reason}"
- CTA at bottom (when 20+ evaluations with <5% false positives): "Gate simulation has been consistent. [View enforcement options →]" linking to settings. Before Phase B exists, this links to docs or is hidden.

**Empty state**: Use `<EmptyState compact icon={<ShieldCheck />} title="No gate simulations yet" description="Shadow gates will appear after your next deploy to main." />`

**Responsive**: On mobile (<768px), recent results list shows only latest 3 with "Show all" expansion using `<details>/<summary>`.

**Animation specs** (pure Framer Motion for dashboard context — avoids GSAP ScrollTrigger conflicts with poll-refreshed data):
- Widget entry: wrapped in `StaggerItem` within the existing `StaggerList` orchestration. Uses `presets.dashboardBlur` for depth.
- Pass rate bars: Framer Motion `motion.div` with `initial={{ width: 0 }}` and `animate={{ width: targetPercent }}` using `transition={{ duration: 0.6, ease: [0.4, 0, 0.2, 1] }}` on initial mount. On poll-cycle data updates, use `layout` prop for smooth width transitions. This avoids the GSAP ScrollTrigger + Framer Motion `transform` conflict that would occur with `GSAPLineDraw` in a polling context.
- Counter numbers: Framer Motion `useMotionValue` + `useTransform` + `animate` for reactivity on poll updates (better fit than `GSAPCounter` which is ScrollTrigger-bound for marketing page use). Animates from 0 to target over 400ms on mount; on subsequent polls, transitions smoothly to new value.
- Respects `useReducedMotion()` — renders at full width/value immediately if enabled.

**Reduced motion**: All animations check `useReducedMotion()` and render statically when enabled.

#### 4. Wire shadow report into dashboard
**File**: `apps/web/src/app/(dashboard)/dashboard/deploy-safety/page.tsx`

Add `ShadowGateReport` as a new row between the current Row 3 (SafetyChecks + Active Rules) and Row 4 (Freeze/Business Hours link). Full-width (`lg:col-span-full`), keeping the existing 8/4 split in Row 3 unchanged.

Wrap in `<WidgetErrorBoundary>`.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- Shadow gate evaluation runs all 4 gates with individual error isolation
- Shadow gate evaluation respects 5-second timeout (fails silently)
- Shadow gate evaluation marks wouldHaveBlocked correctly
- Shadow gate summary aggregates pass rates correctly from JSONB
- ShadowGateReport renders summary with correct counts and "informational" clarification
- ShadowGateReport renders per-gate pass rate bars with correct colors
- ShadowGateReport renders empty state using EmptyState component
- ShadowGateReport renders CTA when 20+ consistent evaluations
- ShadowGateReport muted styling (dashed border, shadow badge) applied

### Success Criteria:

#### Automated Verification:
- [ ] Shadow gate evaluation tests pass (including timeout and error isolation)
- [ ] Shadow gate summary tests pass
- [ ] ShadowGateReport component tests pass
- [ ] TypeScript compiles cleanly
- [ ] Lint passes

#### Manual Verification:
- [ ] Shadow gate results appear after a deploy event
- [ ] Widget uses dashed border and purple "Shadow" badge (visually distinct from live data)
- [ ] Pass rate bars animate from 0 to target (and render statically with reduced motion)
- [ ] Empty state renders with EmptyState component
- [ ] Widget shows "informational only" clarification, not anxiety-inducing "blocked" language
- [ ] Widget participates in StaggerList page entry animation
- [ ] Widget is wrapped in WidgetErrorBoundary (crash doesn't break page)

---

## Testing Strategy

Tests are integrated into each phase above (TDD approach). Summary:

| Phase | Unit Tests | Integration Tests |
|-------|-----------|-------------------|
| 1. Foundation | 9 tests | — |
| 2. Health check rule | 11 tests | 1 flow test |
| 3. CI status banner | 7 tests | 2 render tests |
| 4. Rollback button | 12 tests | 1 flow test |
| 5. Shadow reporting | 9 tests | — |
| **Total** | **48 tests** | **4 tests** |

Use the `manage-tests` skill (planning mode) when implementing each phase's test files.

## Performance Considerations

- **Health check**: BullMQ delayed job (not polling). One job per deploy event. SSRF validation adds ~50ms DNS resolution.
- **CI status fetch**: Called in dashboard's 60-second poll. GitHub rate limit 5000/hr — negligible.
- **Shadow gate evaluation**: Runs AFTER the primary action completes via event listener. Has independent 5-second timeout. Fails silently. Never delays the deploy notification.
- **Shadow gate summary**: Queries JSONB in `executions` table. Acceptable at small-team scale. Phase B will migrate to dedicated table if needed.
- **Rollback**: User-initiated, rate-limited to 1 per 5 minutes per org.

## Migration Notes

### Database
One new table: `pack_settings` (stores health URL, Vercel project name, deploy branch per org per pack). Migration generated via `drizzle-kit generate`, applied via `pnpm --filter @tinyops/db db:migrate`.

Shadow gate data stored in existing `executions.actionResult` JSONB. Upgrade path to dedicated table documented for Phase B.

### Pack configuration
Users with Deploy Safety already activated:
1. Visit settings to configure health URL (optional — onboarding nudge shown)
2. Visit settings to configure Vercel project name (optional — upgrade prompt shown)
3. Settings persist across pack deactivation/reactivation (stored in `pack_settings`, not with rules)

### Deploy Safety pack metadata
- `liveRuleCount`: remains 1 (deploy notification is the only auto-activated rule)
- `optionalRuleCount`: 0 → 1 (health check activates when configured)
- `comingSoonCount`: 2 → 1 (fridayDeployWarning stays coming-soon)
- `optionalIntegrations`: [] → ['vercel'] (rollback + deployment context)

### ConfirmationModal extension
Backward-compatible: existing callers unchanged. New `confirmIcon`, `variant`, `subtext` props with existing defaults.

## References

- Original issue: [#94](https://github.com/Okekejr/tinyops/issues/94)
- Triple review findings: `.context/reviews/business-review-issue-94.md`, `.context/reviews/ux-review-issue-94.md`, `.context/reviews/consumer-review-issue-94.md`
- R1 review findings: `.context/reviews/senior-review-impl-plan-r1.md`, `.context/reviews/consumer-review-impl-plan-r1.md`, `.context/reviews/ux-review-impl-plan-r1.md`
- Vercel provider: `apps/api/src/modules/integrations/providers/vercel.provider.ts`
- GitHub provider: `apps/api/src/modules/integrations/providers/github.provider.ts`
- Deploy Safety pack: `packages/shared/src/constants/deploy-safety-pack.ts`
- SafeToDeployBanner: `apps/web/src/components/deploy-safety/safe-to-deploy.tsx`
- Dashboard page: `apps/web/src/app/(dashboard)/dashboard/deploy-safety/page.tsx`
- Enforcement service (pattern reference): `apps/api/src/modules/policies/enforcement.service.ts`
- Executor service: `apps/api/src/modules/engine/executor.service.ts`
- Pack registry: `packages/shared/src/constants/packs.ts`
- Motion presets: `apps/web/src/components/ui/motion.tsx`
- StatusPulse: `apps/web/src/components/ui/status-pulse.tsx`
- ConfirmationModal: `apps/web/src/components/ui/confirmation-modal.tsx`
- WidgetErrorBoundary: `apps/web/src/components/ui/widget-error-boundary.tsx`
- EmptyState: `apps/web/src/components/ui/empty-state.tsx`
