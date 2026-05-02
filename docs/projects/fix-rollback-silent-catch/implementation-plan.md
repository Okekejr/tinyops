## AI Context Summary

- **Purpose**: Fix silent catch in PR Health repo-switch rollback, add degraded-state observability, recovery UX, admin notifications, and auto-recovery
- **Use When**: Implementing issue #214 — all phases from backend fix through frontend banners, dashboard integration, notifications, and auto-recovery cron
- **Key Components**: `pr-health.service.ts`, `pr-health.controller.ts`, `system-alert.listener.ts`, `notification-trigger.processor.ts`, `recipient-resolver.ts`, `repo-switch-confirm.tsx`, `repo-switcher.tsx`, `pr-health/page.tsx`, `dashboard/page.tsx`, `attention-banner.tsx`, organizations schema, shared types
- **Critical Dependencies**: EventEmitter2 (`@nestjs/event-emitter`), BullMQ queues, pino logger, Drizzle ORM, Framer Motion, existing banner patterns
- **Common Patterns**: Fire-and-poll async ops, `system.degraded` / `system.recovered` event emission (see `suppression.service.ts:57`, `system-alert.listener.ts:35`), `PaymentFailureBanner` tiered dismiss pattern, `AttentionBanner` aggregation, `AnimatePresence` enter/exit
- **Related Files**: `apps/api/src/modules/pr-health/pr-health.service.ts:196-218`, `apps/api/src/modules/notifications/system-alert.listener.ts`, `apps/web/src/components/billing/payment-failure-banner.tsx`, `packages/db/src/schema/organizations.ts`, `apps/api/src/modules/notifications/recipient-resolver.ts`

# Fix Rollback Silent Catch — Implementation Plan

**Issue**: [#214](../../issues/214) — Silent catch in repo-switch rollback hides infrastructure failures
**Branch**: `Okekejr/fix-rollback-silent-catch`

## Skills To Be Used

- **manage-tests**: Use in Phases 1, 3, 5, 6, 7 for backend unit tests and frontend component verification

## Overview

When a PR Health repo switch fails and rollback also fails, the empty catch block at `pr-health.service.ts:206-208` silently swallows the error. The org loses all monitoring with zero visibility — no logs, no admin notification, no user-facing indicator, and the in-memory state vanishes after 60 seconds.

This plan addresses the full stack: backend observability, DB-persisted degraded state, frontend recovery UX, dashboard integration, user/admin notifications, stale data indicators, and auto-recovery.

## Current State Analysis

### The Bug
```typescript
// pr-health.service.ts:201-208
try {
  await this.activatePack(orgId, newRepo, plan);
} catch {
  if (previousRepo) {
    try {
      await this.activatePack(orgId, previousRepo, plan);
      rollbackSucceeded = true;
    } catch {
      // Rollback also failed  <-- THE BUG: silent swallow
    }
  }
  // ...
}
```

### Key Discoveries
- **Logger exists but is not imported** in `pr-health.service.ts` — 22+ other files use `import { logger } from '../../common/logger'` (`apps/api/src/common/logger.ts`)
- **EventEmitter2 is NOT injected** in `PrHealthService` — only `SuppressionService` uses it currently (`suppression.service.ts:15`). Must add to constructor + module imports.
- **`SystemAlertListener`** already handles `system.degraded` AND `system.recovered` events (`system-alert.listener.ts:13-38`). Payload shape: `{ orgId, type, message }`.
- **`switchStateMap` cleanup** at `pr-health.service.ts:147-154` deletes state after 60s. Server restart also loses it. No DB persistence of degraded state exists.
- **`switchCooldowns.delete(orgId)`** at line 210 clears cooldown on failure. Note: the outer `.catch()` at line 143 also calls `this.switchCooldowns.delete(orgId)` — this results in a harmless double-delete since `Map.delete()` on a non-existent key is a no-op. We accept this redundancy for clarity.
- **`getPackStatus()`** at line 598-611 returns `{ activated, rules, repo, activatedAt }` — no concept of "was active but broke."
- **`PackStatus` frontend type** at `apps/web/src/lib/pr-health.ts:11-16` mirrors the backend shape exactly.
- **Error dialog** in `repo-switch-confirm.tsx:230-264` shows "Close" + "Retry" but no recovery CTA to re-activate monitoring.
- **Health dot** in `repo-switcher.tsx:211-225` has 4 states (gray/green/yellow/red) based on `healthScore` number. No "broken" concept.
- **`RepoSwitcher` component interface** (`repo-switcher.tsx:12-17`) does NOT currently accept a `packStatus` prop. Must add `monitoringBroken` boolean prop to the interface.
- **`PaymentFailureBanner`** is the closest pattern — uses `BannerShell`, `AnimatePresence`, localStorage dismiss with expiration, role-based CTAs. Critical severity states (`unpaid`) are **non-dismissible**.
- **`AttentionBanner`** aggregates `healthStatus === 'attention' | 'critical'` zones + pending approvals count.
- **`NotificationTriggerProcessor`** handles `rule_failure` type. Need a new `system_alert` handler.
- **`RecipientResolver`** has no `system_alerts` case — falls through to `default` which returns only the org owner. Must add a `system_alerts` case that includes admins.
- **`audit_events.actor_id`** is `uuid` type with FK to `users.id` (`packages/db/src/schema/audit-events.ts:12-13`). Cannot use `'system'` string — must pass the actual user ID who triggered the switch.
- **`formatRelativeTime`** already exists at `apps/web/src/lib/format-relative-time.ts` — import it, don't recreate.
- **Drizzle `isNotNull` syntax**: Must use standalone `isNotNull(column)` function (see `analytics.service.ts:3,153`), NOT `column.isNotNull()`.
- **Organizations table** has no monitoring health columns — need to add `pr_health_degraded_at`, `pr_health_degraded_reason`, `pr_health_degraded_target_repo`, and `pr_health_recovery_attempts`.

## What We're NOT Doing

- Changing the happy-path repo switch flow (it works well)
- Redesigning the overall PR Health dashboard layout
- Adding multi-repo monitoring support
- Changing the 5-minute cooldown duration for normal switches
- Building a general-purpose health check framework (this is scoped to PR Health rollback failures)

## Implementation Approach

**7 phases**, ordered by dependency chain:

1. **Backend core fix** — logging, event emission (the literal bug fix)
2. **DB schema + persistence** — store degraded state with structured fields so it survives restarts
3. **API surface** — extend `getPackStatus` to return `monitoringStatus`, scoped admin endpoint
4. **Frontend recovery UX** — error dialog CTAs, degraded banner, health dot broken state, recovery-aware onboarding
5. **Dashboard + stale data** — AttentionBanner integration, "Last scanned" indicator
6. **Notifications** — user in-app + email, admin system alert, audit trail with real actor ID
7. **Auto-recovery cron** — periodic re-activation with race-condition guard, max retries, success/failure notifications

---

## Phase 1: Backend Core Fix

### Overview
Fix the empty catch block. Add structured error logging, emit `system.degraded` event, and also log the original activation error at line 201. Thread the user ID through the async switch context for audit trail use in Phase 6.

### Implementation

#### 1. Import logger, EventEmitter2, and organizations
**File**: `apps/api/src/modules/pr-health/pr-health.service.ts`
**Changes**: Add imports and inject EventEmitter2 into constructor

Update import at line 1:
```typescript
import { getDb, findings, rules, organizations } from '@tinyops/db';
```

Add after existing imports:
```typescript
import { logger } from '../../common/logger';
import { EventEmitter2 } from '@nestjs/event-emitter';
```

Update constructor (line 59-63):
```typescript
constructor(
  private readonly integrationsService: IntegrationsService,
  private readonly rulesService: RulesService,
  private readonly parser: RuleParserService,
  private readonly eventEmitter: EventEmitter2,
) {}
```

#### 2. Update PrHealthModule to provide EventEmitter2
**File**: `apps/api/src/modules/pr-health/pr-health.module.ts`
**Changes**: Import EventEmitterModule so EventEmitter2 is injectable

```typescript
import { EventEmitterModule } from '@nestjs/event-emitter';

@Module({
  imports: [IntegrationsModule, RulesModule, OrganizationsModule, EventEmitterModule],
  // ...
})
```

Note: `EventEmitterModule.forRoot()` is already called in `app.module.ts:29`. Importing `EventEmitterModule` in the feature module makes `EventEmitter2` available for injection.

#### 3. Thread user ID through the switch context
**File**: `apps/api/src/modules/pr-health/pr-health.service.ts`
**Changes**: Add `actorId` to the `startSwitch` signature and pass it through to `executeSwitch`

Update `startSwitch` (line 104):
```typescript
startSwitch(orgId: string, newRepo: string, plan: PlanType, actorId: string): { switchId: string; status: 'running' } {
```

Update `executeSwitch` (line 174):
```typescript
private async executeSwitch(orgId: string, newRepo: string, plan: PlanType, actorId: string): Promise<ScanResult> {
```

Update the call site in `startSwitch` (line 125):
```typescript
this.executeSwitch(orgId, newRepo, plan, actorId)
```

Update the `switchStateMap` type definition (line 30-39) to include both `actorId` and `details`:
```typescript
private switchStateMap = new Map<string, {
  switchId: string;
  targetRepo: string;
  status: 'running' | 'completed' | 'failed';
  phase: SwitchPhase;
  progress: SwitchProgress | null;
  result?: ScanResult;
  error?: string;
  completedAt?: number;
  actorId?: string;
  details?: Record<string, unknown>;
}>();
```

Store `actorId` in the `switchStateMap` entry where state is initialized (line 115-123).

**File**: `apps/api/src/modules/pr-health/pr-health.controller.ts`
**Changes**: Pass `req.user.userId` (the user ID) to `startSwitch`

Update `switchRepo` (line 22-27):
```typescript
return this.prHealthService.startSwitch(req.user.orgId, parsed.data.newRepo, (org?.plan ?? 'free') as PlanType, req.user.userId) ?? {};
```

#### 4. Fix the empty catch block
**File**: `apps/api/src/modules/pr-health/pr-health.service.ts:201-218`
**Changes**: Add logging, event emission, and repo context to error message

Replace the current activation + rollback block (lines 199-218):
```typescript
let rollbackSucceeded = false;
try {
  await this.activatePack(orgId, newRepo, plan);
} catch (activationError) {
  logger.error(
    { orgId, newRepo, err: String(activationError) },
    'Pack activation failed for new repo',
  );

  if (previousRepo) {
    try {
      await this.activatePack(orgId, previousRepo, plan);
      rollbackSucceeded = true;
    } catch (rollbackError) {
      logger.error(
        { orgId, previousRepo, newRepo, err: String(rollbackError) },
        'CRITICAL: Rollback failed — org left without active monitoring',
      );

      this.eventEmitter.emit('system.degraded', {
        orgId,
        type: 'pr-health-rollback-failed',
        message: `PR Health monitoring is broken. Rollback to ${previousRepo} failed after switch attempt to ${newRepo}.`,
      });
    }
  }

  this.switchCooldowns.delete(orgId);

  throw new AppException({
    code: 'SERVICE_UNAVAILABLE',
    message: rollbackSucceeded
      ? `Something went wrong switching repos. Your previous monitoring for ${previousRepo} has been restored.`
      : `Monitoring is currently inactive for both ${previousRepo ?? 'your previous repo'} and ${newRepo}. Please set up monitoring again.`,
    status: HttpStatus.INTERNAL_SERVER_ERROR,
    details: rollbackSucceeded
      ? undefined
      : { previousRepo, newRepo, rollbackFailed: true },
  });
}
```

Key changes:
- Log activation error at `error` level with `orgId` and `newRepo`
- Log rollback failure at `error` level with `CRITICAL` prefix, all repo context
- Emit `system.degraded` event with type `pr-health-rollback-failed` — picked up by `SystemAlertListener`
- Include both repo names in user-facing error message
- Add `details.rollbackFailed` flag so frontend can use structured detection (not string matching)

### Tests (write alongside implementation — TDD)

> Use the `manage-tests` skill (planning mode) to generate detailed specs for this phase.

#### Unit Tests
**File**: `apps/api/src/modules/pr-health/pr-health.service.test.ts`

- **Rollback failure logs error**: When `activatePack` fails for new repo AND fails for previous repo, verify `logger.error` is called with `orgId`, `previousRepo`, `newRepo`, and `CRITICAL` message
- **Rollback failure emits system.degraded**: Verify `eventEmitter.emit` is called with `'system.degraded'` and payload containing `orgId`, `type: 'pr-health-rollback-failed'`, and message with both repo names
- **Activation failure logs error**: When `activatePack` fails for new repo, verify `logger.error` is called with `orgId` and `newRepo`
- **Error message includes repo names**: Verify the thrown `AppException` message contains both repo names when rollback fails
- **Error details flag**: Verify `details.rollbackFailed` is `true` when rollback fails, `undefined` when rollback succeeds
- **Cooldown cleared on rollback failure**: Verify `switchCooldowns` does not contain `orgId` after rollback failure
- **actorId threaded through**: Verify `startSwitch` accepts `actorId` and stores it in `switchStateMap`

Test setup changes:
- Add `mockEventEmitter = { emit: vi.fn() }` to mocks
- Update `PrHealthService` constructor call to include `mockEventEmitter as never`
- Add `vi.mock('../../common/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }))`

### Success Criteria

#### Automated Verification
- [ ] All existing tests still pass (`pnpm --filter @tinyops/api test`)
- [ ] New rollback-failure tests pass
- [ ] TypeScript compiles (`pnpm --filter @tinyops/api build`)
- [ ] Lint passes (`pnpm --filter @tinyops/api lint`)

#### Manual Verification
- [ ] Simulate rollback failure (mock both activatePack calls to throw) — verify structured log output in console
- [ ] Verify `system.degraded` event is received by `SystemAlertListener` (check for "System degradation detected" log)

---

## Phase 2: DB Schema + Persistence

### Overview
Add columns to the organizations table to persist degraded state with **structured fields** (not just a human-readable reason string). Store target repo as a dedicated column so auto-recovery doesn't rely on regex parsing.

### Implementation

#### 1. Add schema columns
**File**: `packages/db/src/schema/organizations.ts`
**Changes**: Add 4 columns for degraded state management

After `policySignatureEnforcedAt` (line 27), add:
```typescript
prHealthDegradedAt: timestamp('pr_health_degraded_at', { withTimezone: true }),
prHealthDegradedReason: text('pr_health_degraded_reason'),
prHealthDegradedTargetRepo: varchar('pr_health_degraded_target_repo', { length: 255 }),
prHealthRecoveryAttempts: integer('pr_health_recovery_attempts').default(0).notNull(),
```

Note: Adding `prHealthRecoveryAttempts` now (not deferring to Phase 7) avoids a cross-phase dependency where `clearMonitoringDegraded` would need to be updated later. All 4 columns ship in a single migration.

#### 2. Generate migration
Run: `pnpm --filter @tinyops/db drizzle-kit generate`

This will create `packages/db/src/migrations/0025_*.sql` with:
```sql
ALTER TABLE "organizations" ADD COLUMN "pr_health_degraded_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "organizations" ADD COLUMN "pr_health_degraded_reason" text;
--> statement-breakpoint
ALTER TABLE "organizations" ADD COLUMN "pr_health_degraded_target_repo" varchar(255);
--> statement-breakpoint
ALTER TABLE "organizations" ADD COLUMN "pr_health_recovery_attempts" integer DEFAULT 0 NOT NULL;
```

#### 3. Apply migration
Run: `DATABASE_URL=<from apps/api/.env.local> pnpm --filter @tinyops/db db:migrate`

#### 4. Add persist/clear methods to PrHealthService
**File**: `apps/api/src/modules/pr-health/pr-health.service.ts`
**Changes**: Add two private methods for DB state management

```typescript
private async markMonitoringDegraded(
  orgId: string,
  reason: string,
  targetRepo: string,
): Promise<void> {
  const db = getDb();
  await db
    .update(organizations)
    .set({
      prHealthDegradedAt: new Date(),
      prHealthDegradedReason: reason,
      prHealthDegradedTargetRepo: targetRepo,
      prHealthRecoveryAttempts: 0,
    })
    .where(eq(organizations.id, orgId));
}

private async clearMonitoringDegraded(orgId: string): Promise<void> {
  const db = getDb();
  await db
    .update(organizations)
    .set({
      prHealthDegradedAt: null,
      prHealthDegradedReason: null,
      prHealthDegradedTargetRepo: null,
      prHealthRecoveryAttempts: 0,
    })
    .where(eq(organizations.id, orgId));
}
```

Note: `organizations` is already imported in Phase 1 step 1.

#### 5. Call markMonitoringDegraded in the rollback catch block
**File**: `apps/api/src/modules/pr-health/pr-health.service.ts`
**Changes**: After the `system.degraded` event emission (added in Phase 1), add:

```typescript
await this.markMonitoringDegraded(
  orgId,
  `Rollback to ${previousRepo} failed after switch attempt to ${newRepo}`,
  previousRepo,
).catch((dbErr) => {
  logger.error({ orgId, err: String(dbErr) }, 'Failed to persist degraded state to DB');
});
```

The `.catch()` ensures a DB write failure doesn't mask the original error. The `targetRepo` is stored as a dedicated column for reliable extraction by auto-recovery (no regex needed).

#### 6. Clear degraded state on successful activation
**File**: `apps/api/src/modules/pr-health/pr-health.service.ts`
**Changes**: In `activatePack()` (line 586-591), add a call to clear degraded state after successful activation:

```typescript
async activatePack(orgId: string, repoFullName: string, orgPlan: PlanType) {
  const liveRules = Object.values(PR_HEALTH_RULES)
    .filter((r) => r.status === 'live')
    .map((r) => r.yaml(repoFullName));

  const result = await this.rulesService.activatePack(orgId, PR_HEALTH_PACK_ID, liveRules, orgPlan);

  await this.clearMonitoringDegraded(orgId).catch((err) => {
    logger.warn({ orgId, err: String(err) }, 'Failed to clear degraded state after activation');
  });

  return result;
}
```

### Tests (write alongside implementation — TDD)

#### Unit Tests
- **markMonitoringDegraded writes to DB**: Verify `db.update().set().where()` is called with correct `prHealthDegradedAt`, `prHealthDegradedReason`, `prHealthDegradedTargetRepo`, and `prHealthRecoveryAttempts: 0`
- **clearMonitoringDegraded nulls all columns**: Verify update sets all 3 nullable columns to `null` and resets attempts to `0`
- **Rollback failure persists degraded state**: After rollback failure, verify `markMonitoringDegraded` is called with reason containing both repo names AND `targetRepo` set to the previous repo
- **DB write failure doesn't throw**: If `markMonitoringDegraded` rejects, the original `AppException` still propagates (not replaced by DB error)
- **Successful activation clears degraded state**: After `activatePack` succeeds, verify `clearMonitoringDegraded` is called

### Success Criteria

#### Automated Verification
- [ ] Migration generates cleanly (`drizzle-kit generate` produces valid SQL)
- [ ] Migration applies without error
- [ ] All existing tests still pass
- [ ] New persistence tests pass
- [ ] TypeScript compiles

#### Manual Verification
- [ ] Verify columns exist in DB after migration: `SELECT pr_health_degraded_at, pr_health_degraded_reason, pr_health_degraded_target_repo, pr_health_recovery_attempts FROM organizations LIMIT 1`
- [ ] Existing org data is unaffected (nullable columns get `NULL`, integer gets `0`)

---

## Phase 3: API Surface — Extended Pack Status + Scoped Admin Endpoint

### Overview
Extend `getPackStatus` to return `monitoringStatus`, `degradedAt`, `degradedReason`, and `recoveryAttempts`. Add an **org-scoped** admin endpoint (not a cross-org data leak). Keep the unscoped `getDegradedOrgs` as an internal-only method for the auto-recovery cron.

### Implementation

#### 1. Update getPackStatus to include monitoring health
**File**: `apps/api/src/modules/pr-health/pr-health.service.ts:598-611`
**Changes**: Query org's degraded state alongside pack rules

Add import at top:
```typescript
import { isNotNull } from 'drizzle-orm';
```

```typescript
async getPackStatus(orgId: string) {
  const db = getDb();

  const [packRules, [org]] = await Promise.all([
    db.select()
      .from(rules)
      .where(and(eq(rules.orgId, orgId), eq(rules.packId, PR_HEALTH_PACK_ID))),
    db.select({
      prHealthDegradedAt: organizations.prHealthDegradedAt,
      prHealthDegradedReason: organizations.prHealthDegradedReason,
      prHealthRecoveryAttempts: organizations.prHealthRecoveryAttempts,
    })
      .from(organizations)
      .where(eq(organizations.id, orgId)),
  ]);

  const activated = packRules.length > 0;
  const degraded = !!org?.prHealthDegradedAt;

  let monitoringStatus: 'active' | 'broken' | 'inactive';
  if (degraded) {
    monitoringStatus = 'broken';
  } else if (activated) {
    monitoringStatus = 'active';
  } else {
    monitoringStatus = 'inactive';
  }

  return {
    activated,
    rules: packRules,
    repo: (packRules[0]?.conditionConfig as Record<string, unknown>)?.repo ?? null,
    activatedAt: packRules[0]?.createdAt ?? null,
    monitoringStatus,
    degradedAt: org?.prHealthDegradedAt ?? null,
    degradedReason: org?.prHealthDegradedReason ?? null,
    recoveryAttempts: org?.prHealthRecoveryAttempts ?? 0,
  };
}
```

#### 2. Internal-only method for degraded orgs (no public endpoint)
**File**: `apps/api/src/modules/pr-health/pr-health.service.ts`
**Changes**: Add method to query all degraded orgs. This is NOT exposed via a controller endpoint — it's only called by the auto-recovery processor (Phase 7).

```typescript
async getDegradedOrgs() {
  const db = getDb();
  return db
    .select({
      id: organizations.id,
      name: organizations.name,
      slug: organizations.slug,
      plan: organizations.plan,
      degradedAt: organizations.prHealthDegradedAt,
      degradedReason: organizations.prHealthDegradedReason,
      targetRepo: organizations.prHealthDegradedTargetRepo,
      recoveryAttempts: organizations.prHealthRecoveryAttempts,
    })
    .from(organizations)
    .where(isNotNull(organizations.prHealthDegradedAt));
}
```

Note: Uses `isNotNull()` standalone function (correct Drizzle syntax), no unnecessary `and()` wrapper. No public controller endpoint — this avoids the security issue of leaking cross-org data. The auto-recovery cron (Phase 7) calls this directly via DI.

#### 3. Update shared PackStatus type
**File**: `apps/web/src/lib/pr-health.ts`
**Changes**: Extend `PackStatus` interface

```typescript
export interface PackStatus {
  activated: boolean;
  rules: unknown[];
  repo: string | null;
  activatedAt: string | null;
  monitoringStatus: 'active' | 'broken' | 'inactive';
  degradedAt: string | null;
  degradedReason: string | null;
  recoveryAttempts: number;
}
```

### Tests (write alongside implementation — TDD)

#### Unit Tests
- **getPackStatus returns 'broken'**: When org has `prHealthDegradedAt` set, `monitoringStatus` is `'broken'` regardless of whether rules exist
- **getPackStatus returns 'active'**: When org has no degraded state and rules exist, `monitoringStatus` is `'active'`
- **getPackStatus returns 'inactive'**: When org has no degraded state and no rules, `monitoringStatus` is `'inactive'`
- **getPackStatus returns recoveryAttempts**: Verify `recoveryAttempts` reflects the DB value
- **getDegradedOrgs uses correct Drizzle syntax**: Verify query uses `isNotNull()` standalone function
- **getDegradedOrgs returns structured data**: Returns org id, name, slug, plan, targetRepo, degradedAt, degradedReason, recoveryAttempts

### Success Criteria

#### Automated Verification
- [ ] All existing tests still pass
- [ ] New getPackStatus tests pass
- [ ] TypeScript compiles (both API and web — shared type changed)

#### Manual Verification
- [ ] `GET /api/pr-health/status` returns `monitoringStatus: 'active'` for a healthy org
- [ ] After simulating rollback failure, `GET /api/pr-health/status` returns `monitoringStatus: 'broken'` with `degradedAt`, `degradedReason`, and `recoveryAttempts: 0`

---

## Phase 4: Frontend Recovery UX

### Overview
Improve the error dialog with recovery CTAs using **structured detection** (not string matching), add a persistent degraded-state banner with **tiered dismiss** on the PR Health page, extend the health dot with a distinct broken state, add a "pick different repo" escape hatch in the recovery popover, and make the onboarding page **recovery-aware**.

### Implementation

#### 1. Update error dialog in RepoSwitchConfirm — structured detection
**File**: `apps/web/src/components/pr-health/repo-switch-confirm.tsx`
**Changes**: Use the `details.rollbackFailed` structured flag from the API response instead of fragile string matching. Add recovery buttons when rollback failed.

Add a `rollbackFailure` state alongside the existing `error` state:
```typescript
const [rollbackFailure, setRollbackFailure] = useState(false);
```

In the polling failure handler (where `s.status === 'failed'`), detect rollback failure from the structured response:
```typescript
if (s.status === 'failed') {
  setError(s.error ?? 'Switch failed');
  setRollbackFailure(s.details?.rollbackFailed === true);
  setUiPhase('error');
}
```

Note: The `SwitchStatusResponse` type needs `details?: Record<string, unknown>` added to the shared types. Also update `getSwitchState()` (line 160-172) to include `details` in the returned object:
```typescript
getSwitchState(orgId: string): SwitchStatusResponse | null {
  const state = this.switchStateMap.get(orgId);
  if (!state) return null;
  return {
    switchId: state.switchId,
    targetRepo: state.targetRepo,
    status: state.status,
    phase: state.phase,
    progress: state.progress,
    result: state.result,
    error: state.error,
    details: state.details,
  };
}
```

In the error state block (lines 228-264), update the button section:

```tsx
<div className="flex gap-2 pt-1">
  <Button size="sm" variant="secondary" onClick={handleClose}>
    Close
  </Button>
  {rollbackFailure ? (
    <Button
      size="sm"
      onClick={() => {
        handleClose();
        onNavigateToRecovery?.();
      }}
    >
      Re-activate monitoring
    </Button>
  ) : !isScanFailure ? (
    <Button size="sm" onClick={handleSwitch}>
      Retry
    </Button>
  ) : null}
</div>
```

Note: `RepoSwitchConfirm` does not import `useRouter` — it's a "dumb" component that uses callback props. Add `onNavigateToRecovery?: () => void` to the component's props interface. The parent page (which has `router`) passes `() => router.push('/pr-health/onboarding?recover=true')` as the callback. This is consistent with the existing pattern (the component already uses `onCancel`, `onConfirm` callbacks).

#### 2. Update SwitchStatusResponse shared type
**File**: `packages/shared/src/types/pr-health.ts`
**Changes**: Add optional `details` to `SwitchStatusResponse`

```typescript
export interface SwitchStatusResponse {
  switchId: string;
  targetRepo: string;
  status: 'running' | 'completed' | 'failed';
  phase: SwitchPhase;
  progress: SwitchProgress | null;
  result?: ScanResult;
  error?: string;
  details?: Record<string, unknown>;
}
```

And on the backend, propagate `details` from the AppException into the switch state map. First, add `details?: Record<string, unknown>` to the `switchStateMap` type definition (line 30-38) and `actorId` (from Phase 1 step 3). Then update the outer `.catch()` at line 135-143:
```typescript
.catch((err) => {
  const state = this.switchStateMap.get(orgId);
  if (state) {
    state.status = 'failed';
    state.phase = 'failed';
    state.error = err.message ?? 'Switch failed';
    state.details = err.errorDetails ?? undefined;  // AppException stores details as 'errorDetails'
    state.completedAt = Date.now();
  }
  this.switchCooldowns.delete(orgId);
})
```

#### 3. Create MonitoringDegradedBanner component with tiered dismiss
**File**: `apps/web/src/components/pr-health/monitoring-degraded-banner.tsx` (new file)
**Changes**: Persistent banner with tiered dismiss strategy matching `PaymentFailureBanner` severity patterns

```tsx
'use client';

import { motion, AnimatePresence } from 'framer-motion';
import { useState } from 'react';
import { X } from 'lucide-react';
import { Button } from '@/components/ui/button';

interface MonitoringDegradedBannerProps {
  degradedAt: string | null;
  degradedReason: string | null;
  recoveryAttempts: number;
  maxRecoveryAttempts?: number;
  onReactivate: () => void;
}

const DISMISS_STORAGE_KEY = 'tinyops:pr-health:degraded-dismissed';
const DISMISS_EXPIRY_MS = 2 * 60 * 60 * 1000; // 2 hours

export function MonitoringDegradedBanner({
  degradedAt,
  degradedReason,
  recoveryAttempts,
  maxRecoveryAttempts = 3,
  onReactivate,
}: MonitoringDegradedBannerProps) {
  const hoursSinceDegraded = degradedAt
    ? (Date.now() - new Date(degradedAt).getTime()) / 3_600_000
    : 0;

  // Tiered dismiss: non-dismissible for first hour, then localStorage with 2h expiry
  const canDismiss = hoursSinceDegraded > 1;

  const [dismissed, setDismissed] = useState(() => {
    if (!canDismiss) return false;
    if (typeof window === 'undefined') return false;
    const stored = localStorage.getItem(DISMISS_STORAGE_KEY);
    if (!stored) return false;
    return Date.now() - Number(stored) < DISMISS_EXPIRY_MS;
  });

  if (dismissed) return null;

  const handleDismiss = () => {
    localStorage.setItem(DISMISS_STORAGE_KEY, String(Date.now()));
    setDismissed(true);
  };

  const exhaustedRecovery = recoveryAttempts >= maxRecoveryAttempts;

  return (
    <AnimatePresence>
      <motion.div
        initial={{ opacity: 0, height: 0 }}
        animate={{ opacity: 1, height: 'auto' }}
        exit={{ opacity: 0, height: 0 }}
        role="alert"
        aria-live="assertive"
      >
        <div className="flex items-center gap-3 rounded-xl border border-danger/20 bg-danger/[0.06] px-4 py-3">
          <span className="relative flex h-2 w-2 shrink-0">
            <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-danger opacity-75" />
            <span className="relative inline-flex h-2 w-2 rounded-full bg-danger" />
          </span>

          <div className="flex-1 min-w-0">
            <p className="text-sm text-content-primary">
              {exhaustedRecovery
                ? 'Monitoring interrupted — automatic recovery failed. Manual setup required.'
                : 'Monitoring interrupted — repo switch failed to complete.'}
            </p>
            {degradedReason && (
              <p className="text-xs text-content-tertiary mt-0.5 truncate">{degradedReason}</p>
            )}
            {!exhaustedRecovery && recoveryAttempts > 0 && (
              <p className="text-xs text-content-tertiary mt-0.5">
                Automatic recovery attempted {recoveryAttempts} of {maxRecoveryAttempts} times.
              </p>
            )}
            {!exhaustedRecovery && recoveryAttempts === 0 && (
              <p className="text-xs text-content-tertiary mt-0.5">
                We'll attempt automatic recovery shortly.
              </p>
            )}
          </div>

          <Button size="sm" onClick={onReactivate}>
            {exhaustedRecovery ? 'Re-activate monitoring' : 'Set up monitoring'}
          </Button>
          {canDismiss && (
            <button
              onClick={handleDismiss}
              className="text-content-tertiary hover:text-content-secondary transition-colors"
              aria-label="Dismiss notification"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
      </motion.div>
    </AnimatePresence>
  );
}
```

Key design decisions:
- **Tiered dismiss**: Non-dismissible for the first hour (active emergency). After 1 hour, dismissible with localStorage + 2h expiry. This follows the `PaymentFailureBanner` pattern where critical states (`unpaid`) are non-dismissible but milder states allow dismiss.
- **Auto-recovery visibility**: Shows "We'll attempt automatic recovery shortly" when no attempts yet, then "Attempted X of 3 times" as retries progress, then "Automatic recovery failed. Manual setup required" when exhausted.
- Uses pulsing dot (not icon) consistent with the health dot pattern in `RepoSwitcher`
- `bg-danger/[0.06]` matches the existing `connectionError` banner on the same page

#### 4. Add banner to PR Health page
**File**: `apps/web/src/app/(dashboard)/dashboard/pr-health/page.tsx`
**Changes**: Import and render `MonitoringDegradedBanner` between the header and stat cards

Add import:
```typescript
import { MonitoringDegradedBanner } from '@/components/pr-health/monitoring-degraded-banner';
```

Add banner render after the connection error banner (after line 314), before the scan-in-progress banner:
```tsx
{packStatus?.monitoringStatus === 'broken' && (
  <MonitoringDegradedBanner
    degradedAt={packStatus.degradedAt}
    degradedReason={packStatus.degradedReason}
    recoveryAttempts={packStatus.recoveryAttempts}
    onReactivate={() => router.push('/pr-health/onboarding?recover=true')}
  />
)}
```

Add polling revalidation while degraded — so if auto-recovery succeeds in the background, the banner disappears without a manual refresh:
```typescript
useEffect(() => {
  if (packStatus?.monitoringStatus !== 'broken') return;
  const interval = setInterval(() => loadData(), 60_000);
  return () => clearInterval(interval);
}, [packStatus?.monitoringStatus]);
```

#### 5. Add recovery success banner
When monitoring transitions from `broken` to `active`, show a transient success banner (similar to the existing `switchedRepo` success banner):

```typescript
const [recoverySuccess, setRecoverySuccess] = useState(false);
const prevMonitoringStatus = useRef(packStatus?.monitoringStatus);

useEffect(() => {
  if (prevMonitoringStatus.current === 'broken' && packStatus?.monitoringStatus === 'active') {
    setRecoverySuccess(true);
    setTimeout(() => setRecoverySuccess(false), 5000);
  }
  prevMonitoringStatus.current = packStatus?.monitoringStatus;
}, [packStatus?.monitoringStatus]);
```

Render alongside the existing switch success banner:
```tsx
<AnimatePresence>
  {recoverySuccess && (
    <motion.div
      initial={{ opacity: 0, height: 0 }}
      animate={{ opacity: 1, height: 'auto' }}
      exit={{ opacity: 0, height: 0 }}
      className="flex items-center gap-3 rounded-xl border border-success/20 bg-success/[0.06] px-4 py-3"
      role="status"
    >
      <Check className="h-4 w-4 text-success shrink-0" />
      <p className="text-sm text-content-primary">
        Monitoring restored. Your next scan will begin shortly.
      </p>
    </motion.div>
  )}
</AnimatePresence>
```

#### 6. Extend health dot with distinct broken state
**File**: `apps/web/src/components/pr-health/repo-switcher.tsx`
**Changes**: Add `monitoringBroken` prop to the component interface and add distinct broken state to health dot.

Update the component interface:
```typescript
interface RepoSwitcherProps {
  currentRepo: string | null;
  healthScore: number | null;
  monitoringBroken?: boolean;
  onSwitchComplete: (repo: string) => void;
  onUpgradeClick: () => void;
  onNavigateToRecovery?: () => void;
}
```

Update the health dot color logic (lines 211-225). Use a **glow-pulse** animation for broken state — clearly distinct from the opacity-based `animate-pulse` used for low scores:

```typescript
const healthDotColor =
  monitoringBroken
    ? 'bg-danger'
    : dotState === 'transitioning' || healthScore === null
      ? 'bg-content-tertiary'
      : healthScore >= 80
        ? 'bg-success'
        : healthScore >= 50
          ? 'bg-warning'
          : 'bg-danger';

const healthDotPulse = prefersReducedMotion
  ? ''
  : monitoringBroken
    ? 'animate-[danger-pulse_2s_ease-in-out_infinite]'
    : dotState === 'transitioning'
      ? 'animate-pulse'
      : healthScore !== null && healthScore < 80
        ? 'animate-pulse'
        : '';
```

Add the `danger-pulse` keyframe to `tailwind.config.ts` in the `keyframes` block:
```javascript
'danger-pulse': {
  '0%, 100%': { opacity: '0.7', boxShadow: '0 0 0 0 rgb(var(--status-danger) / 0.4)' },
  '50%': { opacity: '1', boxShadow: '0 0 0 3px rgb(var(--status-danger) / 0)' },
},
```

And register in the `animation` block:
```javascript
'danger-pulse': 'danger-pulse 2s ease-in-out infinite',
```

This creates a subtle expanding-ring glow (distinct from the standard opacity pulse) that is visually distinguishable between "broken monitoring" and "low health score" — both use `bg-danger` but with different animation types.

Update the `aria-label` on the health dot:
```typescript
const healthDotLabel = monitoringBroken
  ? 'Monitoring broken — click to fix'
  : healthScore === null
    ? 'Loading health'
    : `Health: ${healthScore}`;
```

Add a visible tooltip using the title attribute for sighted users:
```tsx
<span
  className={cn('h-2 w-2 rounded-full', healthDotColor, healthDotPulse)}
  aria-label={healthDotLabel}
  title={healthDotLabel}
/>
```

#### 7. Recovery prompt in RepoSwitcher popover with escape hatch
When broken, clicking the switcher shows a recovery prompt. Add a secondary "Or pick a different repo" link so power users aren't locked in:

```tsx
{monitoringBroken && !showRepoPickerOverride && (
  <div className="p-4 space-y-3">
    <div className="flex items-start gap-3">
      <span className="relative flex h-2 w-2 shrink-0 mt-1.5">
        <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-danger opacity-75" />
        <span className="relative inline-flex h-2 w-2 rounded-full bg-danger" />
      </span>
      <div className="space-y-1">
        <p className="text-sm font-medium text-content-primary">Monitoring interrupted</p>
        <p className="text-xs text-content-tertiary">
          The last repo switch failed and monitoring could not be restored.
        </p>
      </div>
    </div>
    <Button size="sm" className="w-full" onClick={() => onNavigateToRecovery?.()}>
      Re-activate monitoring
    </Button>
    <button
      onClick={() => setShowRepoPickerOverride(true)}
      className="w-full text-center text-2xs text-content-tertiary hover:text-content-secondary transition-colors"
    >
      Or pick a different repo
    </button>
  </div>
)}
```

Add state: `const [showRepoPickerOverride, setShowRepoPickerOverride] = useState(false);`

When the popover closes, reset: `setShowRepoPickerOverride(false)` in the close handler.

#### 8. Pass monitoringBroken to RepoSwitcher from PR Health page
**File**: `apps/web/src/app/(dashboard)/dashboard/pr-health/page.tsx`
**Changes**: Pass the new prop

```tsx
<RepoSwitcher
  currentRepo={packStatus?.repo ?? null}
  healthScore={healthScore?.score ?? null}
  monitoringBroken={packStatus?.monitoringStatus === 'broken'}
  onSwitchComplete={handleSwitchComplete}
  onUpgradeClick={() => setShowUpgradeModal(true)}
  onNavigateToRecovery={() => router.push('/pr-health/onboarding?recover=true')}
/>
```

#### 9. Make onboarding page recovery-aware
**File**: `apps/web/src/app/(dashboard)/pr-health/onboarding/page.tsx`
**Changes**: When `?recover=true` query param is present, adapt the language

```typescript
const searchParams = useSearchParams();
const isRecovery = searchParams.get('recover') === 'true';
```

Changes when `isRecovery` is true:
- Page title: "Restore PR Health Monitoring" instead of "Set up PR Health"
- Step 1 (Connect GitHub): Auto-skip if already connected (this already happens, but confirm)
- Step 2 (Select Repo): Show "Select a repo to restore monitoring" instead of "Select a repo to monitor"
- Step 4 (Success): Show "Monitoring restored" instead of "is protected"

### Tests (write alongside implementation — TDD)

#### Unit Tests
- **MonitoringDegradedBanner renders when degraded**: Verify banner text, pulsing dot, and CTA button are present
- **MonitoringDegradedBanner non-dismissible first hour**: When `degradedAt` is < 1h ago, no X button rendered
- **MonitoringDegradedBanner dismissible after hour**: When `degradedAt` is > 1h ago, X button renders; clicking stores to localStorage
- **MonitoringDegradedBanner shows recovery progress**: When `recoveryAttempts > 0`, shows "Attempted X of 3"
- **MonitoringDegradedBanner shows exhausted state**: When `recoveryAttempts >= 3`, shows "Manual setup required"
- **RepoSwitchConfirm uses structured flag**: When `rollbackFailure` state is true, "Re-activate monitoring" button appears (not based on string matching)
- **Health dot uses danger-pulse when broken**: When `monitoringBroken` is true, dot has `bg-danger` and `danger-pulse` animation class (not `animate-pulse`)
- **RepoSwitcher shows recovery prompt when broken**: When `monitoringBroken` is true, popover shows recovery prompt instead of repo picker
- **RepoSwitcher escape hatch**: Clicking "Or pick a different repo" shows the regular repo picker
- **Recovery success banner**: When `monitoringStatus` transitions from `broken` to `active`, success banner appears for 5s

### Success Criteria

#### Automated Verification
- [ ] TypeScript compiles (web)
- [ ] Lint passes
- [ ] Component tests pass

#### Manual Verification
- [ ] With `monitoringStatus: 'broken'` in API response, the degraded banner appears on PR Health page
- [ ] Banner is NOT dismissible within first hour; dismiss button appears after 1 hour
- [ ] After dismissing, banner returns after 2 hours (or on localStorage expiry)
- [ ] Banner shows auto-recovery progress text
- [ ] "Set up monitoring" navigates to `/pr-health/onboarding?recover=true`
- [ ] Onboarding page shows "Restore PR Health Monitoring" title when `?recover=true`
- [ ] Health dot shows red glow-pulse animation when broken (visually distinct from standard opacity pulse)
- [ ] Health dot tooltip shows "Monitoring broken — click to fix" on hover
- [ ] Clicking switcher in broken state shows recovery prompt with "Or pick a different repo" link
- [ ] Error dialog shows "Re-activate monitoring" after simulated rollback failure (detected via structured flag)
- [ ] When monitoring restores, brief green "Monitoring restored" banner appears for 5s
- [ ] Animations disabled when `prefers-reduced-motion: reduce` is set
- [ ] Auto-refresh every 60s while degraded picks up background recovery

---

## Phase 5: Dashboard + Stale Data Indicators

### Overview
Feed the PR Health broken state into the main dashboard's `AttentionBanner` and add a "Last scanned" timestamp to the PR Health page using existing utilities.

### Implementation

#### 1. Include PR Health degraded state in dashboard zones
**File**: `apps/web/src/app/(dashboard)/dashboard/page.tsx`
**Changes**: Fetch PR Health status and include it in the zones passed to `AttentionBanner`

Go with **Option A** — extend the existing `DashboardSummary` API response to include PR Health monitoring status. The backend should check `prHealthDegradedAt` when computing the PR Health zone's `healthStatus`.

**Backend change** — In the dashboard summary service, when computing PR Health zone health:
```typescript
const [orgRow] = await db.select({
  prHealthDegradedAt: organizations.prHealthDegradedAt,
}).from(organizations).where(eq(organizations.id, orgId));

if (orgRow?.prHealthDegradedAt) {
  prHealthZone.healthStatus = 'critical';
}
```

This makes the existing `AttentionBanner` automatically pick up the broken state (it already filters for `healthStatus === 'critical'`).

#### 2. Upgrade AttentionBanner icon for critical zones
**File**: `apps/web/src/components/dashboard/attention-banner.tsx`
**Changes**: Use `AlertCircle` (danger) instead of `AlertTriangle` (warning) when any zone is critical

```typescript
import { AlertTriangle, AlertCircle, ArrowDown } from 'lucide-react';

// In the component:
const hasCritical = attentionZones.some((z) => z.healthStatus === 'critical');
const Icon = hasCritical ? AlertCircle : AlertTriangle;
const borderClass = hasCritical ? 'border-danger/30 bg-danger/5' : 'border-warning/30 bg-warning/5';
const iconClass = hasCritical ? 'text-danger' : 'text-warning';
```

#### 3. Add "Jump to first" scroll target on PR Health zone
**File**: The PR Health zone card on the dashboard (likely in `ProtectionZone` component)
**Changes**: Add `data-zone-attention` attribute when zone is critical

The `AttentionBanner.handleJumpToFirst()` already queries for `[data-zone-attention]` elements. Ensure the PR Health zone card includes this attribute:
```tsx
<div data-zone-attention={healthStatus === 'attention' || healthStatus === 'critical' ? '' : undefined}>
```

#### 4. Add "Last scanned" stale indicator to PR Health page
**File**: `apps/web/src/app/(dashboard)/dashboard/pr-health/page.tsx`
**Changes**: Enhance the existing "Last scanned" display to flag stale data using existing utilities.

Import the existing shared utility and **remove the local duplicate** at `page.tsx:479-487`:
```typescript
import { formatRelativeTime } from '@/lib/format-relative-time';
```

Add stale threshold check — only flag when monitoring is in degraded state (to avoid false alarms for orgs with low push frequency):
```typescript
const isStaleData = packStatus?.monitoringStatus === 'broken' && healthScore?.scannedAt
  ? (Date.now() - new Date(healthScore.scannedAt).getTime()) > 24 * 60 * 60 * 1000
  : false;
```

Render with dot-based visual indicator (matching `StaleDataBanner` and `RepoSwitcher` dot patterns — no Unicode emoji):
```tsx
{healthScore?.scannedAt && (
  <div className="flex items-center gap-1.5 text-2xs text-content-tertiary">
    <span className={cn(
      'h-1.5 w-1.5 rounded-full',
      isStaleData ? 'bg-warning animate-pulse' : 'bg-success'
    )} />
    <span className={isStaleData ? 'text-warning' : undefined}>
      Last scanned {formatRelativeTime(healthScore.scannedAt)}
    </span>
  </div>
)}
```

### Tests (write alongside implementation — TDD)

#### Unit Tests
- **Dashboard zones include critical PR Health**: When org has `prHealthDegradedAt`, PR Health zone `healthStatus` is `'critical'`
- **AttentionBanner uses AlertCircle for critical**: When any zone is critical, icon is `AlertCircle` with danger styling
- **AttentionBanner uses AlertTriangle for attention**: When zones are attention-only (no critical), icon remains `AlertTriangle` with warning styling
- **Stale data detection scoped to broken state**: `isStaleData` is true only when `monitoringStatus === 'broken'` AND `scannedAt > 24h`; false when monitoring is active even if data is old
- **Uses existing formatRelativeTime**: Import verified from `@/lib/format-relative-time`

### Success Criteria

#### Automated Verification
- [ ] All existing tests pass
- [ ] New tests pass
- [ ] TypeScript compiles

#### Manual Verification
- [ ] Dashboard shows "X items need your attention" with `AlertCircle` (red) when PR Health monitoring is broken
- [ ] "Jump to first" scrolls to the PR Health zone card
- [ ] PR Health page shows "Last scanned Xh ago" with green dot in normal state
- [ ] Shows warning-colored "Last scanned Xd ago" with pulsing yellow dot when monitoring is broken and data is stale

---

## Phase 6: Notifications — User + Admin + Audit

### Overview
Send in-app + email notification to the user who triggered the failed switch AND to admins. Add `system_alerts` category to `RecipientResolver`. Write an audit trail entry with the **real user ID** (not a system placeholder). Emit `system.recovered` event when auto-recovery succeeds.

### Implementation

#### 1. Add `system_alerts` category to RecipientResolver
**File**: `apps/api/src/modules/notifications/recipient-resolver.ts`
**Changes**: Add a `system_alerts` case that returns the org owner + all admin members

```typescript
case 'system_alerts': {
  const admins = await this.getAdminRecipients(orgId);
  return [ownerRecipient, ...admins];
}
```

Note: Check the existing `RecipientResolver` for an `getAdminRecipients` or similar method. If none exists, add one that queries `orgMembers` for `role = 'admin'` and joins to `users` for email/name.

#### 2. Add system_alert handler to NotificationTriggerProcessor
**File**: `apps/api/src/modules/notifications/notification-trigger.processor.ts`
**Changes**: Add `system_alert` case to the switch statement

```typescript
interface SystemAlertTrigger {
  type: 'system_alert';
  orgId: string;
  title: string;
  body: string;
  severity: 'warning' | 'danger';
}

type TriggerData = RuleFailureTrigger | SystemAlertTrigger;

// In process() method:
case 'system_alert':
  await this.handleSystemAlert(data as SystemAlertTrigger);
  break;
```

Add handler:
```typescript
private async handleSystemAlert(data: SystemAlertTrigger): Promise<void> {
  const frontendUrl = process.env.FRONTEND_URL ?? 'https://tinyops.cc';

  await this.notificationsService.notify({
    orgId: data.orgId,
    category: 'system_alerts',
    title: data.title,
    body: data.body,
    actionUrl: `${frontendUrl}/dashboard/pr-health`,
    resourceType: 'system',
    resourceId: 'pr-health-monitoring',
    severity: data.severity,
    recipients: await this.recipientResolver.resolve(data.orgId, 'system_alerts'),
    emailTemplateId: 'system-alert',
    emailSubject: data.title,
    emailData: {
      title: data.title,
      body: data.body,
      appUrl: frontendUrl,
    },
    suppressionKey: `system-alert:pr-health-rollback`,
    suppressionWindowMs: 3_600_000,
  });

  logger.info({ orgId: data.orgId }, 'System alert notification processed');
}
```

#### 3. Update SystemAlertListener for PR Health specificity
**File**: `apps/api/src/modules/notifications/system-alert.listener.ts`
**Changes**: Use `severity: 'danger'` for rollback failures (currently hardcoded to `'warning'`). Update the title to be context-specific.

```typescript
@OnEvent('system.degraded')
async handleDegraded(payload: { orgId: string; type: string; message: string }): Promise<void> {
  const severity = payload.type === 'pr-health-rollback-failed' ? 'danger' : 'warning';

  logger.warn(
    { orgId: payload.orgId, type: payload.type },
    'System degradation detected — notifying admins',
  );

  await this.triggerQueue.add('system-alert', {
    type: 'system_alert',
    orgId: payload.orgId,
    title: payload.type === 'pr-health-rollback-failed'
      ? 'PR Health monitoring broken'
      : 'Notification system degraded',
    body: payload.message,
    severity,
  }, {
    attempts: 1,
    removeOnComplete: { count: 10 },
    removeOnFail: { count: 10 },
  }).catch((error) => {
    logger.warn({ error: String(error) }, 'Failed to queue system alert');
  });
}
```

#### 4. Create audit trail entry with real actor ID
**File**: `apps/api/src/modules/pr-health/pr-health.service.ts`
**Changes**: After the `system.degraded` event emission and `markMonitoringDegraded` in the rollback catch block, write an audit entry using the **real user ID** (threaded through from Phase 1 step 3).

Inject `AuditWriterService` into `PrHealthService` constructor:
```typescript
constructor(
  private readonly integrationsService: IntegrationsService,
  private readonly rulesService: RulesService,
  private readonly parser: RuleParserService,
  private readonly eventEmitter: EventEmitter2,
  private readonly auditWriter: AuditWriterService,
) {}
```

In the rollback catch block:
```typescript
await this.auditWriter.write({
  orgId,
  actorId,  // Real user UUID from the switch initiator, NOT 'system'
  action: 'monitoring.degraded',
  resourceType: 'pr-health',
  resourceId: orgId,
  resourceName: `${previousRepo} → ${newRepo}`,
  metadata: { previousRepo, newRepo, reason: 'rollback_failed' },
}).catch((err) => {
  logger.warn({ orgId, err: String(err) }, 'Failed to write audit entry for degraded monitoring');
});
```

Note: The `actorId` is the UUID of the user who triggered the repo switch, threaded through `startSwitch` → `executeSwitch` (Phase 1 step 3). This satisfies the FK constraint on `audit_events.actor_id → users.id` and preserves who triggered the failure for forensic purposes.

Update `PrHealthModule` to import the audit writer service module if needed.

### Tests (write alongside implementation — TDD)

#### Unit Tests
- **RecipientResolver handles system_alerts**: Verify `resolve(orgId, 'system_alerts')` returns owner + admin members
- **NotificationTriggerProcessor handles system_alert**: Verify `notificationsService.notify` is called with correct payload for `system_alert` type
- **SystemAlertListener uses danger severity for rollback failures**: When `type === 'pr-health-rollback-failed'`, verify queued job has `severity: 'danger'`
- **SystemAlertListener uses warning for other degraded events**: When type is not rollback-related, severity remains `'warning'`
- **Audit entry uses real user ID**: Verify audit writer is called with `actorId` matching the user who initiated the switch (not `'system'`)
- **Audit entry has correct metadata**: Verify `metadata` includes `previousRepo`, `newRepo`, and `reason`

### Success Criteria

#### Automated Verification
- [ ] All existing tests pass
- [ ] New notification handler tests pass
- [ ] RecipientResolver tests pass
- [ ] TypeScript compiles

#### Manual Verification
- [ ] After simulated rollback failure, admin receives in-app notification with "PR Health monitoring broken" title
- [ ] Owner AND admins receive the notification (not just owner)
- [ ] Notification links to `/dashboard/pr-health`
- [ ] Audit trail shows `monitoring.degraded` entry with the correct user (not "system") and repo context
- [ ] Suppression prevents duplicate alerts within 1 hour

---

## Phase 7: Auto-Recovery Cron

### Overview
Add a periodic job that checks for degraded orgs and attempts to re-activate monitoring. Uses the **structured `targetRepo` column** (no regex parsing). Includes a race-condition guard, retry limits, and emits `system.recovered` event on success / sends escalation notification on max-attempts exhaustion.

### Implementation

#### 1. Add auto-recovery method to PrHealthService
**File**: `apps/api/src/modules/pr-health/pr-health.service.ts`
**Changes**: Add method that attempts re-activation for a single degraded org with race-condition guard

```typescript
private static readonly MAX_RECOVERY_ATTEMPTS = 3;

async attemptAutoRecovery(orgId: string): Promise<{ recovered: boolean; reason?: string }> {
  const db = getDb();

  const [org] = await db.select({
    prHealthDegradedAt: organizations.prHealthDegradedAt,
    prHealthDegradedTargetRepo: organizations.prHealthDegradedTargetRepo,
    prHealthRecoveryAttempts: organizations.prHealthRecoveryAttempts,
    plan: organizations.plan,
  }).from(organizations).where(eq(organizations.id, orgId));

  if (!org?.prHealthDegradedAt) {
    return { recovered: false, reason: 'not_degraded' };
  }

  // Race-condition guard: check if monitoring was already manually restored
  const packStatus = await this.getPackStatus(orgId);
  if (packStatus.activated) {
    await this.clearMonitoringDegraded(orgId).catch(() => {});
    return { recovered: false, reason: 'already_recovered' };
  }

  if (org.prHealthRecoveryAttempts >= PrHealthService.MAX_RECOVERY_ATTEMPTS) {
    return { recovered: false, reason: 'max_attempts_reached' };
  }

  // Increment attempt counter
  await db.update(organizations).set({
    prHealthRecoveryAttempts: org.prHealthRecoveryAttempts + 1,
  }).where(eq(organizations.id, orgId));

  // Use the structured targetRepo column (no regex parsing)
  const targetRepo = org.prHealthDegradedTargetRepo;

  if (!targetRepo) {
    return { recovered: false, reason: 'no_target_repo' };
  }

  try {
    await this.activatePack(orgId, targetRepo, org.plan as PlanType);
    logger.info({ orgId, targetRepo }, 'Auto-recovery succeeded — monitoring restored');

    // Emit system.recovered so SystemAlertListener logs it
    // and admins know the issue self-resolved
    this.eventEmitter.emit('system.recovered', { orgId });

    return { recovered: true };
  } catch (err) {
    logger.warn(
      { orgId, targetRepo, err: String(err), attempt: org.prHealthRecoveryAttempts + 1 },
      'Auto-recovery attempt failed',
    );

    // If this was the last attempt, send escalation notification
    if (org.prHealthRecoveryAttempts + 1 >= PrHealthService.MAX_RECOVERY_ATTEMPTS) {
      this.eventEmitter.emit('system.degraded', {
        orgId,
        type: 'pr-health-recovery-exhausted',
        message: `Auto-recovery exhausted after ${PrHealthService.MAX_RECOVERY_ATTEMPTS} attempts. Manual intervention required for repo ${targetRepo}.`,
      });
    }

    return { recovered: false, reason: `activation_failed: ${(err as Error).message}` };
  }
}
```

Key changes from original plan:
- **Race-condition guard**: Checks `getPackStatus` to see if monitoring was already manually restored before attempting recovery. If rules exist, clears degraded state and skips.
- **Structured target repo**: Uses `org.prHealthDegradedTargetRepo` column instead of regex parsing `org.prHealthDegradedReason`.
- **`system.recovered` event**: Emitted on successful recovery — `SystemAlertListener.handleRecovered()` already logs this. Admins who received the degraded alert get closure.
- **Escalation on exhaustion**: When max attempts reached, emits `system.degraded` with type `pr-health-recovery-exhausted` which triggers a final notification to admins + owner saying manual intervention is needed.

#### 2. Update SystemAlertListener title for recovery exhaustion
**File**: `apps/api/src/modules/notifications/system-alert.listener.ts`
**Changes**: Add title mapping for the new event type

```typescript
const titleMap: Record<string, string> = {
  'pr-health-rollback-failed': 'PR Health monitoring broken',
  'pr-health-recovery-exhausted': 'PR Health auto-recovery failed — manual action required',
};

const title = titleMap[payload.type] ?? 'Notification system degraded';
```

#### 3. Add recovery cron job as NestJS Processor
**File**: `apps/api/src/modules/pr-health/pr-health-recovery.processor.ts` (new file)

```typescript
import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Job } from 'bullmq';
import { PrHealthService } from './pr-health.service';
import { logger } from '../../common/logger';

@Processor('pr-health-recovery', { concurrency: 1 })
export class PrHealthRecoveryProcessor extends WorkerHost {
  constructor(private readonly prHealthService: PrHealthService) {
    super();
  }

  async process(_job: Job): Promise<void> {
    const degradedOrgs = await this.prHealthService.getDegradedOrgs();

    for (const org of degradedOrgs) {
      const result = await this.prHealthService.attemptAutoRecovery(org.id);
      if (result.recovered) {
        logger.info({ orgId: org.id }, 'PR Health auto-recovery succeeded');
      } else if (result.reason !== 'max_attempts_reached' && result.reason !== 'already_recovered') {
        logger.debug({ orgId: org.id, reason: result.reason }, 'PR Health auto-recovery skipped/failed');
      }
    }
  }
}
```

**File**: `apps/api/src/modules/pr-health/pr-health-recovery.scheduler.ts` (new file)

```typescript
import { Injectable, OnModuleInit } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { logger } from '../../common/logger';

@Injectable()
export class PrHealthRecoveryScheduler implements OnModuleInit {
  constructor(@InjectQueue('pr-health-recovery') private readonly queue: Queue) {}

  async onModuleInit(): Promise<void> {
    // Align with existing pattern from digest-scheduler.ts:
    // Remove stale repeatable jobs, then add with repeat config
    const existing = await this.queue.getRepeatableJobs();
    for (const job of existing) {
      if (job.name === 'attempt-recovery') {
        await this.queue.removeRepeatableByKey(job.key);
      }
    }

    await this.queue.add('attempt-recovery', {}, {
      repeat: { every: 15 * 60 * 1000 },
      removeOnComplete: { count: 24 },
      removeOnFail: { count: 48 },
    });

    logger.info('PR Health recovery scheduler registered (every 15m)');
  }
}
```

Note: This uses the `queue.add` + `repeat` pattern consistent with the existing `DigestScheduler` at `apps/api/src/modules/notifications/digest-scheduler.ts`, rather than the newer `upsertJobSchedulers` API which is not used elsewhere in the codebase.

**File**: `apps/api/src/modules/pr-health/pr-health.module.ts`
**Changes**: Register the queue, processor, and scheduler

```typescript
import { BullModule } from '@nestjs/bullmq';
import { EventEmitterModule } from '@nestjs/event-emitter';
import { PrHealthRecoveryProcessor } from './pr-health-recovery.processor';
import { PrHealthRecoveryScheduler } from './pr-health-recovery.scheduler';

@Module({
  imports: [
    IntegrationsModule,
    RulesModule,
    OrganizationsModule,
    EventEmitterModule,
    BullModule.registerQueue({ name: 'pr-health-recovery' }),
  ],
  controllers: [PrHealthController],
  providers: [
    PrHealthService,
    PrHealthSlackService,
    PrHealthDigestService,
    PrHealthRecoveryProcessor,
    PrHealthRecoveryScheduler,
  ],
  exports: [PrHealthService, PrHealthSlackService, PrHealthDigestService],
})
```

Note: BullMQ with shared Redis provides distributed job scheduling out of the box. `upsertJobSchedulers` ensures only one scheduled job exists, and workers compete via Redis. No additional distributed lock needed.

### Tests (write alongside implementation — TDD)

#### Unit Tests
- **attemptAutoRecovery succeeds**: When `activatePack` succeeds, returns `{ recovered: true }`, clears degraded state, and emits `system.recovered` event
- **attemptAutoRecovery race-condition guard**: When pack rules already exist (user manually recovered), returns `{ recovered: false, reason: 'already_recovered' }` and clears degraded state without attempting activation
- **attemptAutoRecovery respects max attempts**: After 3 failed attempts, returns `{ recovered: false, reason: 'max_attempts_reached' }` without trying activation
- **attemptAutoRecovery escalation**: On last failed attempt, emits `system.degraded` with type `pr-health-recovery-exhausted`
- **attemptAutoRecovery increments counter**: Each attempt increments `prHealthRecoveryAttempts` in DB
- **attemptAutoRecovery uses structured targetRepo**: Reads from `prHealthDegradedTargetRepo` column, not regex on reason string
- **clearMonitoringDegraded resets all fields**: On successful recovery, all degraded columns are nulled and attempts reset to 0
- **Recovery processor iterates all degraded orgs**: Verify `attemptAutoRecovery` is called for each org returned by `getDegradedOrgs`
- **Recovery processor skips already_recovered silently**: No debug log for `already_recovered` reason

### Success Criteria

#### Automated Verification
- [ ] All existing tests pass
- [ ] New recovery tests pass
- [ ] TypeScript compiles

#### Manual Verification
- [ ] Set an org to degraded state in DB
- [ ] Wait for recovery cron (or trigger manually)
- [ ] Verify recovery is attempted and logged
- [ ] If monitoring was already manually restored, verify cron skips with `already_recovered`
- [ ] After 3 failed attempts, verify escalation notification sent with "manual action required"
- [ ] After successful recovery, verify `system.recovered` event logged and degraded state cleared
- [ ] Verify frontend polling picks up restored state and shows success banner

---

## Testing Strategy

Tests are integrated into each phase above (TDD approach). Summary:

| Phase | Test Type | Key Scenarios |
|-------|-----------|---------------|
| 1 | Unit | Logger called, event emitted, error message includes repos, details flag, actorId threaded |
| 2 | Unit | DB writes/clears degraded state with all 4 columns, DB failure doesn't mask original error |
| 3 | Unit | monitoringStatus returns correct value for each state, getDegradedOrgs uses isNotNull() |
| 4 | Component | Banner tiered dismiss, recovery progress text, structured detection, health dot distinct animation, popover escape hatch, recovery success banner |
| 5 | Unit + Component | Dashboard zones include critical PR Health, AttentionBanner icon swap, stale detection scoped to broken state |
| 6 | Unit | RecipientResolver system_alerts category, notification processor, severity routing, audit with real actorId |
| 7 | Unit | Race-condition guard, recovery attempts, max retries, structured targetRepo, system.recovered event, escalation on exhaustion |

## Performance Considerations

- **getPackStatus adds one extra query**: The parallel `Promise.all` fetches org degraded state alongside pack rules. Minimal overhead (single row by PK).
- **Auto-recovery cron**: Runs every 15 minutes with `concurrency: 1`. Iterates only degraded orgs (expected to be rare — 0-2 at any time). No performance concern. BullMQ handles distributed scheduling via Redis.
- **Dashboard summary**: Adds one column check to existing org query. Negligible.
- **Frontend polling while degraded**: 60s interval — minimal load, stops immediately when status changes.

## Migration Notes

- **Single migration**: Adds 4 columns to `organizations` in one migration:
  - `pr_health_degraded_at` (timestamp, nullable) — zero-downtime
  - `pr_health_degraded_reason` (text, nullable) — zero-downtime
  - `pr_health_degraded_target_repo` (varchar 255, nullable) — zero-downtime
  - `pr_health_recovery_attempts` (integer, DEFAULT 0 NOT NULL) — zero-downtime, automatic backfill
- **Rollback**: Drop the 4 columns. No data loss (they're only populated during failure states).

## Edge Cases Addressed

| Edge Case | Phase | How It's Handled |
|-----------|-------|------------------|
| Server restart loses in-memory state | 2 | Degraded state persisted to DB with structured columns; `getPackStatus` reads from DB on every call |
| Browser refresh during error dialog | 4 | PR Health page checks `monitoringStatus` on mount and shows banner |
| Team member (not switch initiator) sees banner | 4, 5 | Degraded state is org-level; all members see banner with context. Audit trail records who triggered it. |
| Multiple rapid switches where each fails | 1 | Cooldown cleared on failure; degraded state overwritten with latest failure context |
| DB write fails when persisting degraded state | 2 | `.catch()` logs error but doesn't mask original AppException |
| Auto-recovery races with manual recovery | 7 | Race-condition guard checks `getPackStatus().activated` before attempting; if already active, clears degraded and skips |
| Auto-recovery loops indefinitely | 7 | Max 3 attempts; counter persisted in DB; escalation notification on exhaustion |
| Auto-recovery succeeds — nobody knows | 7 | `system.recovered` event emitted; frontend 60s poll picks up restored state and shows success banner |
| Auto-recovery exhausts retries — nobody knows | 7 | Escalation `system.degraded` event with type `pr-health-recovery-exhausted` triggers notification to admins + owner |
| User navigates to `/pr-health/onboarding` for recovery | 4 | `?recover=true` query param adapts language: "Restore" instead of "Set up", skips completed steps |
| Audit trail FK violation with 'system' actorId | 6 | Uses real user UUID threaded from controller (Phase 1 step 3), satisfying `audit_events.actor_id → users.id` FK |
| Cross-org data leak via admin endpoint | 3 | No public admin endpoint. `getDegradedOrgs` is internal-only (called by recovery processor via DI, not exposed on controller) |
| RecipientResolver falls through for system_alerts | 6 | Added explicit `system_alerts` case returning owner + admins |
| Frontend detects rollback failure via string matching | 4 | Uses structured `details.rollbackFailed` flag propagated via `err.errorDetails` through `switchStateMap` → `getSwitchState()` → `SwitchStatusResponse`; no string matching |
| Child components need navigation without `useRouter` | 4 | Callback props (`onNavigateToRecovery`) passed from parent page which owns the router |
| `req.user.id` doesn't exist on JwtPayload | 1 | Uses `req.user.userId` (the correct field per `JwtPayload` interface in `jwt.guard.ts:11-15`) |

## References

- Issue: [#214](../../issues/214)
- Related fix: [#202 / PR #208](../../pull/208) — fixed silent errors in approvals and enforcement
- PR Health service: `apps/api/src/modules/pr-health/pr-health.service.ts`
- SystemAlertListener: `apps/api/src/modules/notifications/system-alert.listener.ts`
- SuppressionService (EventEmitter2 pattern): `apps/api/src/modules/notifications/suppression.service.ts`
- RecipientResolver: `apps/api/src/modules/notifications/recipient-resolver.ts`
- AuditWriterService: `apps/api/src/common/services/audit-writer.service.ts`
- PaymentFailureBanner (banner pattern): `apps/web/src/components/billing/payment-failure-banner.tsx`
- AttentionBanner: `apps/web/src/components/dashboard/attention-banner.tsx`
- Organizations schema: `packages/db/src/schema/organizations.ts`
- formatRelativeTime: `apps/web/src/lib/format-relative-time.ts`
- Drizzle isNotNull pattern: `apps/api/src/modules/analytics/analytics.service.ts:3,153`
