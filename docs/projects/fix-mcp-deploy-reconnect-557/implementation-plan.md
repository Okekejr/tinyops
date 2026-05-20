## AI Context Summary

- **Purpose**: Fix 6 logic bugs causing silent wrong results in MCP rule testing, integration reconnect, deploy-safety health status, and cost guard visualization
- **Use When**: Implementing fixes for issue #557
- **Key Components**: McpService, ConditionService, IntegrationsService, DeployHealthCheckProcessor, DeploySafetyService, Cost Guard page, Rule detail page, Integrations page
- **Critical Dependencies**: EngineModule (ConditionService), Redis, BullMQ processor, rules schema (previousMode column)
- **Common Patterns**: Delegate to canonical service, previousMode save/restore, Redis result persistence, correct unit display
- **Related Files**: quality-rules.md, audit-baseline.md, issue #557

# Fix: MCP Operator Parity + Deploy-Safety Broken Status + Reconnect Mode Corruption

## Skills To Be Used

- **manage-tests**: Use when implementing integration tests for operator parity (Phase 1) and reconnect mode preservation (Phase 2)

## Overview

Six logic bugs silently produce wrong results across four modules. The core theme is **integration boundaries where services were built independently without verifying contracts**: MCP duplicated condition logic and drifted, reconnect doesn't use the existing `previousMode` column, the health check processor never writes to the Redis key the service reads, and the cost guard mixes incompatible units.

## Current State Analysis

### Key Discoveries:

- **MCP `evaluateCondition`** (`mcp.service.ts:266-281`): Private method handling 9 operators. Returns `false` for `matches`, `none_match`, `any_match` via default case. No NaN guards on numeric conversion.
- **Canonical `ConditionService`** (`engine/condition.service.ts:138-173`): Handles all 11 operators including glob matching with `createGlobMatcher`. Has NaN guards (line 143). Is `@Injectable()` with no constructor dependencies.
- **MCP module** does NOT import `EngineModule` — cannot currently inject `ConditionService`.
- **Reconnect** (`integrations.service.ts:117-130`): Sets `mode: 'live'` unconditionally. Disconnect (`line 224-230`) does NOT save `previousMode` before disabling.
- **`previousMode` column** exists in rules schema (`packages/db/src/schema/rules.ts:52`). Used correctly by billing (`billing.service.ts:589`) and restore (`rules.service.ts:717-730`).
- **Health check processor** (`deploy-health-check.processor.ts:41-94`): Runs checks, logs results, sends Slack alerts, but NEVER writes to Redis key `health-check-result:${orgId}`.
- **Deploy safety service** (`deploy-safety.service.ts:214-260`): Reads `health-check-result:${orgId}` from Redis, expects JSON with `healthy`, `checkedAt`, `responseTimeMs`, `statusCode`, `error`.
- **Cost Guard** (`cost-guard/page.tsx:214-220`): `percentUsed = alertCount / alertThreshold` where alertCount is failed execution count and alertThreshold is the dollar budget value from `conditionConfig.value`.
- **BudgetBar** (`components/ui/budget-bar.tsx`): Generic component accepting `current`, `limit`, `label`, `unit`, `showAmount`, `statusLabel`.
- **Toast pattern**: Uses `sonner` library — `toast.success()`, `toast.warning()` with duration and description.
- **Freshness pattern**: `formatRelative()` / `formatRelativeFromEpoch()` used in integration cards for "Verified {time}" display.

## What We're NOT Doing

- Adding actual Vercel spend/billing API integration (no real cost data available — out of scope)
- Changing the BudgetBar component interface (it's generic and correct)
- Adding webhook sample payload testing (requires new API endpoint design — tracked separately)
- Migrating the entire MCP module to use EngineModule for everything (only delegating condition evaluation)
- Adding pre-reconnect confirmation modal (would require frontend API call before connect — out of scope for this bug fix, but we DO add post-reconnect notification)
- Adding "undo reconnect" action (would require a dedicated "re-disable rules" API endpoint — scope creep for a bug fix)
- Retroactive notification to users who experienced false negatives (out of scope — changelog entry covers this)
- Renaming Cost Guard section to "Cost Alerts" (product decision, not a bug fix)
- Toast grouping for multiple sequential reconnections (edge case, sonner handles stacking natively)

## Implementation Approach

Fix in priority order based on production safety risk. Phase 2 (MCP) is simpler and lower-risk, but Phase 1 (reconnect) is ordered first because it has the highest production safety impact — a user's shadow rule going live could cause a production incident.

1. **Phase 1**: Reconnect mode preservation (critical safety — prevents silent enforcement)
2. **Phase 2**: MCP operator parity (delegate to ConditionService — fixes bugs 1, 2, 3)
3. **Phase 3**: Deploy-safety Redis write (processor writes results for service to read)
4. **Phase 4**: Cost Guard unit fix (correct the display to show meaningful data)
5. **Phase 5**: UX trust signals (notifications, freshness timestamps, enhanced test results)

---

## Phase 1: Integration Reconnect Mode Preservation

### Overview
Fix the reconnect flow to save `previousMode` on disconnect and restore it on reconnect, matching the pattern already used by the billing service. Add notification on reconnect showing which rules were re-enabled and their modes.

### Implementation:

#### 1. Save `previousMode` on disconnect
**File**: `apps/api/src/modules/integrations/integrations.service.ts`
**Lines**: 224-230

**Current code:**
```typescript
if (dependentRules.length > 0) {
  const ruleIds = dependentRules.map((r) => r.id);
  await db
    .update(rules)
    .set({ mode: RULE_MODES.DISABLED, enabled: false, updatedAt: new Date() })
    .where(inArray(rules.id, ruleIds));
}
```

**Change to** (use the proven select-then-group pattern from billing.service.ts):
```typescript
if (dependentRules.length > 0) {
  const modeGroups = new Map<string, string[]>();
  for (const rule of dependentRules) {
    const ids = modeGroups.get(rule.mode) ?? [];
    ids.push(rule.id);
    modeGroups.set(rule.mode, ids);
  }
  for (const [mode, ids] of modeGroups) {
    await db
      .update(rules)
      .set({
        previousMode: mode,
        mode: RULE_MODES.DISABLED,
        enabled: false,
        updatedAt: new Date(),
      })
      .where(inArray(rules.id, ids));
  }
}
```

This matches the exact pattern used in `billing.service.ts:585-596` — select rules, group by current mode, then batch-update each group with the literal mode string as `previousMode`. Max 3 iterations (live/shadow/disabled). The `dependentRules` are already fetched at line 210-222 and include `mode`.

**Additionally** for the existing `dependentRules` select (line 210):
1. Add `.limit(500)` for QR-002 compliance
2. Narrow the select to only needed columns: `.select({ id: rules.id, mode: rules.mode })` instead of `db.select().from(rules)` which fetches ALL columns including heavy JSONB fields (`yamlSource`, `parsedRule`, `conditionConfig`). With 500 rules at full width, this could be significant memory overhead.

#### 2. Restore `previousMode` on reconnect
**File**: `apps/api/src/modules/integrations/integrations.service.ts`
**Lines**: 117-130

**Current code:**
```typescript
const reenabledRules = await db
  .update(rules)
  .set({ mode: 'live', enabled: true, updatedAt: new Date() })
  .where(
    and(
      eq(rules.orgId, orgId),
      eq(rules.mode, 'disabled'),
      or(
        sql`${rules.conditionConfig}->>'provider' = ${providerName}`,
        sql`${rules.actionConfig}->>'provider' = ${providerName}`,
      ),
    ),
  )
  .returning({ id: rules.id, name: rules.name });
```

**Change to** (two-step: fetch then batch-update by target mode):
```typescript
const disabledRules = await db
  .select({ id: rules.id, name: rules.name, previousMode: rules.previousMode })
  .from(rules)
  .where(
    and(
      eq(rules.orgId, orgId),
      eq(rules.mode, RULE_MODES.DISABLED),
      isNotNull(rules.previousMode), // Only re-enable rules disabled by disconnect (not manually disabled). Add `isNotNull` to the drizzle-orm import at line 10.
      or(
        sql`${rules.conditionConfig}->>'provider' = ${providerName}`,
        sql`${rules.actionConfig}->>'provider' = ${providerName}`,
      ),
    ),
  )
  .limit(500);

if (disabledRules.length === 0) return { reenabledRules: [] };

const restoreGroups = new Map<string, string[]>();
for (const rule of disabledRules) {
  const targetMode = rule.previousMode ?? RULE_MODES.SHADOW;
  const group = restoreGroups.get(targetMode) ?? [];
  group.push(rule.id);
  restoreGroups.set(targetMode, group);
}

const reenabledRules: { id: string; name: string; mode: string }[] = [];

for (const [targetMode, ids] of restoreGroups) {
  const updated = await db
    .update(rules)
    .set({
      mode: targetMode,
      enabled: true,
      previousMode: null,
      updatedAt: new Date(),
    })
    .where(inArray(rules.id, ids))
    .returning({ id: rules.id, name: rules.name });
  
  for (const r of updated) {
    reenabledRules.push({ ...r, mode: targetMode });
  }
}
```

#### 3. Inject AuditWriterService and add audit event for mode restoration
**File**: `apps/api/src/modules/integrations/integrations.service.ts`

First, add `AuditWriterService` to the constructor (it's not currently injected):
```typescript
import { AuditWriterService } from '../../common/services/audit-writer.service';

constructor(
  // ... existing injections
  private readonly auditWriter: AuditWriterService,
) {}
```

The `AuditWriterService` is a global injectable (used across many modules). No module import needed — it's provided at the app level.

Second, add `userId` to the `connect()` method signature. Currently `connect(orgId, providerName, ...)` does not receive a user ID. Update:
- **Controller** (`integrations.controller.ts`): Pass `req.user.id` to the service `connect()` call
- **Service** (`integrations.service.ts`): Add `userId: string` parameter to `connect()` method signature

After the reconnect restore logic, add audit logging using the correct `AuditEventPayload` interface:
```typescript
if (reenabledRules.length > 0) {
  await this.auditWriter.write({
    orgId,
    actorId: userId,
    action: 'rules.mode_restored',
    resourceType: 'rule',
    resourceId: null,
    resourceName: null,
    metadata: {
      provider: providerName,
      rules: reenabledRules.map(r => ({ id: r.id, name: r.name, restoredMode: r.mode })),
    },
  });
}
```

**Note**: `AuditEventPayload` requires `actorId` (not `userId`), `resourceId`, and `resourceName`. Since this event covers multiple rules (not one), `resourceId`/`resourceName` are null and the details are in `metadata`.

#### 4. Update connect response to include mode info
Ensure the existing notification on reconnect (lines 174-184) includes mode details in its metadata so the frontend can display which modes were restored.

#### 5. Update disconnect modal copy
**File**: `apps/web/src/app/(dashboard)/integrations/page.tsx`

The disconnect confirmation modal currently says "You can re-enable them after reconnecting." With auto-restoration, this is misleading — users might expect manual re-enablement but rules auto-restore. Update the copy to:

> "These rules will be automatically restored to their previous mode (including live enforcement) when you reconnect {provider.name}."

This sets correct expectations BEFORE the action and prevents confusion when rules auto-activate on reconnect.

### Edge Cases Handled:
- **Rules with null `previousMode`**: Won't be selected (the `isNotNull(rules.previousMode)` filter excludes them). Only rules explicitly disabled by disconnect are re-enabled.
- **Manually disabled rules**: Not re-enabled — they have `previousMode: null` and are excluded by the filter.
- **Billing-disabled rules**: Not re-enabled — billing sets `disabledByDowngrade: true` which is a separate restore path via `restoreDowngradedRules()`.
- **Partial failure**: Each `restoreGroups` batch is independent. If one fails, others still complete. The audit event only includes successfully restored rules.
- **Multi-integration rules**: A rule disabled by GitHub disconnect won't be re-enabled until GitHub reconnects (filter matches the disconnected provider in conditionConfig/actionConfig).
- **Soft-deleted rules**: The `dependentRules` select at line 210 already filters by org and provider — verify it also excludes soft-deleted rules (check for `deletedAt IS NULL` or equivalent). If the schema uses a `deletedAt` column, add `isNull(rules.deletedAt)` to both disconnect and reconnect queries.
- **Rule deleted between disconnect and reconnect**: If a user deletes a rule while disconnected, it won't appear in the reconnect select (deleted rules are removed from the table or have `deletedAt` set).

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `integrations.service.spec.ts`: Disconnect saves `previousMode` correctly for live, shadow, and already-disabled rules
- `integrations.service.spec.ts`: Reconnect restores shadow rules to shadow, live rules to live
- `integrations.service.spec.ts`: Reconnect with null `previousMode` defaults to shadow
- `integrations.service.spec.ts`: Reconnect creates audit event with correct metadata

#### Integration Tests:
- Full disconnect→reconnect cycle preserves original modes
- Reconnect when no disabled rules exist returns empty array without error

### Success Criteria:

#### Automated Verification:
- [ ] Unit tests pass for disconnect/reconnect mode preservation
- [ ] TypeScript compiles without errors
- [ ] ESLint passes (no `await-in-loop` violation — restore uses `for...of` over a small Map, max 3 entries for live/shadow/disabled)

#### Manual Verification:
- [ ] Create shadow rule → disconnect integration → verify previousMode saved → reconnect → verify rule is still shadow
- [ ] Create live rule → disconnect → reconnect → verify rule is still live
- [ ] Verify audit trail shows mode restoration event

---

## Phase 2: MCP Operator Parity (Delegate to ConditionService)

### Overview
Delete the private `evaluateCondition` method from McpService. Import EngineModule and inject ConditionService. Delegate all condition evaluation to the canonical service. This fixes bugs #1 (missing operators), #2 (NaN assertion), and #3 (code duplication/drift).

### Implementation:

#### 1. Import EngineModule in MCP module
**File**: `apps/api/src/modules/mcp/mcp.module.ts`

Add `EngineModule` to imports:
```typescript
import { EngineModule } from '../engine/engine.module';

@Module({
  imports: [
    EngineModule,
    RulesModule,
    ExecutionsModule,
    IntegrationsModule,
    ApiKeysModule,
  ],
  // ...
})
```

#### 2. Inject ConditionService in McpService
**File**: `apps/api/src/modules/mcp/mcp.service.ts`

Add to constructor:
```typescript
import { ConditionService } from '../engine/condition.service';

constructor(
  // ... existing injections
  private readonly conditionService: ConditionService,
) {}
```

#### 3. Replace `evaluateCondition` call in `testRule`
**File**: `apps/api/src/modules/mcp/mcp.service.ts`
**Line**: ~144

**Current:**
```typescript
const wouldFire = this.evaluateCondition(currentValue, conditionConfig.operator!, conditionConfig.value);
```

**Change to:**
```typescript
import { Operator } from '@tinyops/shared';

const operator: Operator = (conditionConfig.operator as Operator) ?? 'eq';
const conditionResult = this.conditionService.evaluateWithDetails(
  {
    provider: conditionConfig.provider,
    check: conditionConfig.check,
    operator,
    value: conditionConfig.value,
  },
  currentValue,
);
const wouldFire = conditionResult.passed;
```

**Type safety notes**:
- `conditionConfig.operator` is typed as `string | undefined` from JSONB. Cast to `Operator` is safe because operators are validated on rule creation. The `?? 'eq'` fallback handles the undefined case for legacy rules.
- `provider` is a required field on `ConditionConfig` — include it from `conditionConfig.provider`.
- Uses `evaluateWithDetails()` (the new non-breaking method from Phase 5) to get `matchedItems` for the response.

This fixes:
- Bug #1: `matches`, `none_match`, `any_match` now handled by canonical service
- Bug #2: Null operator falls back to `'eq'` instead of non-null assertion
- Bug #3: Single source of truth — no more drift

#### 4. Enhance test result to include match details
The `evaluateWithDetails()` method (added in Phase 5) returns `matchedItems` for glob operators. Include this in the test response:
```typescript
return {
  wouldFire,
  dryRun: true,
  conditionDetail: {
    check: conditionConfig.check,
    operator: operator,
    expectedValue: conditionConfig.value,
    actualValue: conditionResult.actualValue,
    passed: conditionResult.passed,
    typeMismatch: conditionResult.typeMismatch,
    matchedItems: conditionResult.matchedItems, // Capped at 50 server-side
  },
};
```

**Implementation order note**: Phase 5 step 4 (`evaluateWithDetails()`) must be implemented BEFORE Phase 2 step 3 uses it. During implementation, build `evaluateWithDetails()` first, then wire up MCP to call it.

#### 5. Delete the private `evaluateCondition` method
**File**: `apps/api/src/modules/mcp/mcp.service.ts`
**Lines**: 266-281

Remove entirely.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `mcp.service.spec.ts`: `testRule` with `matches` operator returns correct result
- `mcp.service.spec.ts`: `testRule` with `none_match` operator returns correct result  
- `mcp.service.spec.ts`: `testRule` with `any_match` operator returns correct result
- `mcp.service.spec.ts`: `testRule` with null operator defaults to `eq`
- `mcp.service.spec.ts`: `testRule` with non-numeric data doesn't crash (NaN guard)

#### Integration Tests:
- Verify every operator in the `Operator` type union is handled (prevent future drift):
```typescript
const ALL_OPERATORS = ['gt', 'lt', 'eq', 'gte', 'lte', 'contains', 'not_contains', 'matches', 'none_match', 'any_match', 'is_empty', 'is_not_empty'];
for (const op of ALL_OPERATORS) {
  it(`handles operator: ${op}`, () => { ... });
}
```

### Success Criteria:

#### Automated Verification:
- [ ] All operator tests pass
- [ ] TypeScript compiles (EngineModule properly imported)
- [ ] ESLint passes
- [ ] No remaining references to private `evaluateCondition`

#### Manual Verification:
- [ ] MCP `testRule` with `matches` pattern returns correct true/false
- [ ] MCP `testRule` with `any_match` on file list works correctly
- [ ] Legacy rule with null operator doesn't crash

---

## Phase 3: Deploy-Safety Health Check Redis Write

### Overview
Fix the processor to write health check results to Redis after each check completes. This populates the key that `getHealthCheckStatus()` reads, making the deploy-safety dashboard show real health status instead of permanent "checking".

### Implementation:

#### 1. Inject Redis into the processor
**File**: `apps/api/src/modules/deploy-safety/deploy-health-check.processor.ts`

The processor currently has no Redis injection. Add it to the constructor:
```typescript
import { Inject } from '@nestjs/common';
import IORedis from 'ioredis';

constructor(
  // ... existing injections (HealthCheckService, PackSettingsService, IntegrationsService, @InjectQueue)
  @Inject('REDIS') private readonly redis: IORedis | null,
) {}
```

The `REDIS` token is already available globally (used by `DeploySafetyService` in the same module). The `| null` accounts for the nullable Redis pattern used throughout the codebase.

#### 2. Write result to Redis in processor
**File**: `apps/api/src/modules/deploy-safety/deploy-health-check.processor.ts`

**After health check completes (line ~60 for healthy, line ~88 for unhealthy after max attempts):**

For healthy result (after the log statement around line 60):
```typescript
const HEALTH_RESULT_TTL = 86400; // 24 hours — long TTL prevents false "not_configured" state

await this.redis.set(
  `health-check-result:${data.orgId}`,
  JSON.stringify({
    healthy: true,
    checkedAt: new Date().toISOString(),
    responseTimeMs: result.responseTimeMs,
    statusCode: result.statusCode,
  }),
  'EX',
  HEALTH_RESULT_TTL,
);
```

For unhealthy result after max attempts (around line 88):
```typescript
await this.redis.set(
  `health-check-result:${data.orgId}`,
  JSON.stringify({
    healthy: false,
    checkedAt: new Date().toISOString(),
    lastHealthyAt: data.lastHealthyAt ?? null,
    responseTimeMs: result.responseTimeMs,
    statusCode: result.statusCode,
    error: result.error ?? `Health check failed with status ${result.statusCode}`,
  }),
  'EX',
  HEALTH_RESULT_TTL,
);
```

**Why 24h TTL (not 1h)**: If TTL is too short (1h), the key expires during idle periods (overnight, weekends) and the service returns "not_configured" even though health checks ARE configured. This is a false state that confuses users. A 24h TTL ensures the data persists through typical inactivity windows while still cleaning up abandoned orgs eventually.

#### 2. Handle Redis write failures gracefully
Wrap with `.catch()` at error level (per QR-009):
```typescript
await this.redis.set(...).catch((err) => {
  this.logger.error({ err, orgId: data.orgId }, 'Failed to write health check result to Redis');
});
```

#### 3. Preserve existing `getHealthCheckStatus()` logic — only add Redis key awareness
**File**: `apps/api/src/modules/deploy-safety/deploy-safety.service.ts`

The existing `getHealthCheckStatus()` (lines 214-260) already handles status derivation well with multiple states. Do NOT replace its logic with a simplified version — instead, ensure it correctly reads the now-populated Redis key.

The existing code already does:
```typescript
const lastResult = await this.redis?.get(`health-check-result:${orgId}`).catch(() => null);
```

With the processor now writing to this key (Phase 3 step 2), the existing service logic will work correctly. The only addition needed is a staleness guard for the case where the processor crashes or the queue stalls:

```typescript
// Add after parsing the Redis result, before returning status:
const HEALTH_STALENESS_MS = 600_000; // 10 minutes — accounts for 5-min delay + check time + retries
const checkedAt = new Date(parsed.checkedAt).getTime();
const isStale = Date.now() - checkedAt > HEALTH_STALENESS_MS;

if (isStale) {
  return {
    status: 'checking',
    lastCheckedAt: parsed.checkedAt,
    lastKnownHealthy: parsed.healthy,
  };
}
```

**Why 10 minutes (not 90 seconds)**: Health checks are delayed by `(config.delayMinutes ?? 5) * 60 * 1000` (default 5 minutes) after a deploy trigger, plus up to 3 retry attempts at 60-second intervals. A 90-second staleness window would cause almost ALL results to show as "checking" since the first check doesn't run until 5 minutes after deploy. 10 minutes accounts for: 5-min delay + check execution + retry cycles.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `deploy-health-check.processor.spec.ts`: Healthy result writes correct JSON to Redis with 24h TTL
- `deploy-health-check.processor.spec.ts`: Unhealthy result writes error details to Redis
- `deploy-health-check.processor.spec.ts`: Redis write failure logs error but doesn't crash processor
- `deploy-safety.service.spec.ts`: `getHealthCheckStatus` returns 'healthy' when Redis has fresh healthy result
- `deploy-safety.service.spec.ts`: `getHealthCheckStatus` returns 'checking' when result is stale (>90s old)
- `deploy-safety.service.spec.ts`: `getHealthCheckStatus` returns 'not_configured' when key doesn't exist

#### Integration Tests:
- Full flow: processor runs → writes Redis → service reads → returns correct status

### Success Criteria:

#### Automated Verification:
- [ ] Processor tests pass for Redis write
- [ ] Service tests pass for status derivation
- [ ] TypeScript compiles
- [ ] ESLint passes (QR-009: `.catch()` with error-level logging)

#### Manual Verification:
- [ ] Deploy-safety page shows "Health: passing" after a successful check
- [ ] Deploy-safety page shows "Health: failing" with error details after failed check
- [ ] After Redis TTL expires, status transitions to "checking" with last known timestamp
- [ ] If health URL is not configured, shows "not_configured" state

---

## Phase 4: Cost Guard Unit Fix

### Overview
Fix the Cost Guard page to display meaningful data. Since actual spend data is not available from any API, change the display from a misleading BudgetBar (alert count / dollar threshold) to a correct alert-based display with proper labeling and separate threshold context.

### Implementation:

#### 1. Fix the percentUsed calculation and BudgetBar usage
**File**: `apps/web/src/app/(dashboard)/dashboard/cost-guard/page.tsx`
**Lines**: 214-279

**Current (broken):**
```typescript
const alertThreshold = configuredThreshold;
const percentUsed = alertThreshold !== null && alertThreshold > 0 ? alertCount / alertThreshold : 0;

// ... later in JSX:
<BudgetBar
  current={alertCount}
  limit={alertThreshold}
  label="Cost Alerts This Period"
  unit="alerts"
  showAmount
  statusLabel={...}
/>
```

**Change to:**
```typescript
const budgetThreshold = configuredThreshold; // Dollar threshold from rule config

// ... in JSX, replace BudgetBar with a correct dual display:
<div className="rounded-xl border border-edge bg-surface-secondary p-5 space-y-4">
  <div className="flex items-center justify-between">
    <span className="text-2xs font-medium uppercase tracking-wider text-content-tertiary">
      Cost Monitoring
    </span>
    {budgetThreshold !== null && (
      <span className="text-2xs text-content-tertiary">
        Budget threshold: ${budgetThreshold}
      </span>
    )}
  </div>

  <div className="flex items-center gap-3">
    <p className={cn(
      'text-2xl font-mono font-semibold',
      alertCount === 0 ? 'text-success' : alertCount >= 5 ? 'text-danger' : 'text-warning'
    )}>
      {alertCount}
    </p>
    <div className="space-y-0.5">
      <span className="text-sm text-content-secondary">
        {alertCount === 1 ? 'alert' : 'alerts'} triggered
      </span>
      <span className="text-2xs text-content-tertiary block">
        Rules fired when estimated costs approached ${budgetThreshold ?? '—'}
      </span>
    </div>
  </div>

  {alertCount === 0 && (
    <p className="text-2xs text-success">
      All clear — no cost threshold breaches this period.
    </p>
  )}

  {alertCount > 0 && (
    <div className="flex items-center justify-between">
      <p className={cn(
        'text-2xs',
        alertCount <= 2 ? 'text-content-tertiary'
        : alertCount <= 5 ? 'text-warning'
        : 'text-danger'
      )}>
        {alertCount <= 2 ? 'Low alert activity this period.'
        : alertCount <= 5 ? 'Moderate alert activity. Review cost trends.'
        : 'High alert activity. Investigate cost spikes.'}
      </p>
      <Link
        href="/executions?status=failure"
        className="text-2xs text-accent hover:text-accent-hover"
      >
        View triggered alerts →
      </Link>
    </div>
  )}
</div>
```

**Key changes:**
- Dollar threshold shown as context label, NOT as the progress bar denominator
- Alert count displayed prominently with severity coloring
- BudgetBar (when shown) uses alert count relative to a sensible alert-based scale
- Clear labeling: "alerts triggered" not "alerts / $100"
- Threshold displayed with dollar sign for clarity

#### 2. Remove the misleading `percentUsed` variable
Delete the old calculation that mixed units:
```typescript
// DELETE THIS:
const percentUsed = alertThreshold !== null && alertThreshold > 0 ? alertCount / alertThreshold : 0;
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- Cost Guard page renders correctly with 0 alerts and configured threshold
- Cost Guard page renders correctly with multiple alerts
- Cost Guard page renders correctly with null threshold (no rule configured)
- Dollar threshold displays with `$` prefix
- Alert count severity colors: 0=green, 1-4=warning, 5+=danger

### Success Criteria:

#### Automated Verification:
- [ ] TypeScript compiles
- [ ] ESLint passes
- [ ] Component renders without errors in test environment

#### Manual Verification:
- [ ] Cost Guard page shows alert count prominently with correct severity color
- [ ] Dollar threshold is displayed as context ("Budget threshold: $100"), not as a progress bar denominator
- [ ] No misleading percentage shown
- [ ] Page handles edge cases: 0 alerts, null threshold, high alert count

---

## Phase 5: UX Trust Signals

### Overview
Add post-reconnect toast with mode details, "Verified" freshness timestamps on health status, and enhanced test result display showing matched items for glob operators.

### Implementation:

#### 1. Post-reconnect toast with mode details
**File**: `apps/web/src/components/integrations/connection-wizard.tsx`

**Important**: The `handleConnect` callback on the integrations page does NOT receive the API response — it only gets `(provider, username)`. The actual API call (`apiClient.connectIntegration(provider.id, values)`) happens inside `ConnectionWizard`. The toast logic must be placed in the `ConnectionWizard` component after the successful API call, where the response is available:

```typescript
// Inside ConnectionWizard, after successful connectIntegration call:
const response = await apiClient.connectIntegration(provider.id, values);

if (response.reenabledRules?.length > 0) {
  const shadowCount = response.reenabledRules.filter(r => r.mode === 'shadow').length;
  const liveCount = response.reenabledRules.filter(r => r.mode === 'live').length;
  
  const modeDetail = [
    liveCount > 0 && `${liveCount} enforcing`,
    shadowCount > 0 && `${shadowCount} monitoring`,
  ].filter(Boolean).join(', ');

  toast.success(
    `${provider.name} reconnected — ${response.reenabledRules.length} rules re-enabled`,
    {
      description: `Modes preserved: ${modeDetail}`,
      duration: 5000,
      action: { label: 'View rules', onClick: () => router.push('/rules') },
    },
  );
} else if (response.isReconnect) {
  toast.success(`${provider.name} reconnected. No rules needed restoration.`);
} else {
  toast.success(`${provider.name} connected successfully`);
}

onConnect(provider, username);
```

**Implementation notes**:
- Toast duration is 5000ms (not 8000ms) — success toasts should be scannable in 2-3 seconds. An action button ("View rules") provides the path to verify without extending display time.
- The current result type assertion in ConnectionWizard (`as { _username?: string }`) must be broadened to include `reenabledRules?: { id: string; name: string; mode: string }[]` and `isReconnect?: boolean`.
- The API `connect` endpoint response must be updated to include `reenabledRules` and `isReconnect` in its return value.

#### 2. Health check freshness timestamp
**File**: `apps/web/src/components/deploy-safety/safe-to-deploy.tsx`

In the `HealthCheckPill` component, add verified timestamp:
```typescript
{healthCheck.status === 'healthy' && healthCheck.checkedAt && (
  <span className="inline-flex items-center gap-1 text-2xs text-content-tertiary ml-1.5">
    <Check className="h-2.5 w-2.5 text-success" />
    Verified {formatRelative(healthCheck.checkedAt)}
  </span>
)}
```

For stale/timeout state, use explicit "Stale" language with a "Check now" action (DevOps users parse "stale" as actionable):
```typescript
{healthCheck.status === 'checking' && healthCheck.lastCheckedAt && (
  <span className="inline-flex items-center gap-1 text-2xs text-warning ml-1.5">
    <Clock className="h-2.5 w-2.5" />
    Stale — last verified {formatRelative(healthCheck.lastCheckedAt)}
    {onManualCheck && (
      <button
        onClick={onManualCheck}
        className="text-accent hover:text-accent-hover ml-1 underline"
      >
        Check now
      </button>
    )}
  </span>
)}
```

The word "Stale" (vs just "Last checked") follows the Datadog convention — it communicates an actionable state rather than just metadata. The "Check now" button wires to the existing `onManualCheck` prop already accepted by `SafeToDeployBanner`.

#### 3. Enhanced MCP test result display with match details
**File**: `apps/web/src/app/(dashboard)/rules/[id]/page.tsx`

First, add local state for the expand/collapse toggle (scoped per condition step):
```typescript
const [expandedMatches, setExpandedMatches] = useState<Record<number, boolean>>({});
const showAllMatches = (stepIdx: number) => expandedMatches[stepIdx] ?? false;
const toggleMatches = (stepIdx: number) => setExpandedMatches(prev => ({ ...prev, [stepIdx]: !prev[stepIdx] }));
```

Then update the type assertion for `condDetail` (around line 779 of the rules page) to include `matchedItems`:
```typescript
interface ConditionDetail {
  check: string;
  operator: string;
  expectedValue: unknown;
  actualValue: unknown;
  passed: boolean;
  typeMismatch?: string;
  matchedItems?: string[];  // NEW: for glob operators
}
```

Then, in the test result condition detail rendering, add glob match details when available:
```typescript
{condDetail?.matchedItems && condDetail.matchedItems.length > 0 && (
  <div className="rounded-md bg-surface-secondary/50 p-2 mt-2 space-y-0.5">
    <code className="text-2xs font-mono text-content-tertiary block mb-1">
      Pattern: {JSON.stringify(condDetail.expectedValue)}
    </code>
    <span className="text-2xs text-content-tertiary">
      {condDetail.passed ? 'Matched' : 'Unexpected matches'} ({condDetail.matchedItems.length}):
    </span>
    {condDetail.matchedItems.slice(0, showAllMatches(stepIdx) ? 50 : 10).map((item, idx) => (
      <div key={idx} className="flex items-center gap-1.5 text-2xs font-mono">
        <span className={condDetail.passed ? 'text-success' : 'text-danger'}>
          {condDetail.passed ? '✓' : '✗'}
        </span>
        <span className="text-content-secondary">{item}</span>
      </div>
    ))}
    {condDetail.matchedItems.length > 10 && (
      <button
        onClick={() => toggleMatches(stepIdx)}
        className="text-2xs text-accent hover:text-accent-hover transition-colors mt-1"
      >
        {showAllMatches(stepIdx) ? 'Show fewer' : `+${condDetail.matchedItems.length - 10} more`}
      </button>
    )}
  </div>
)}
```

#### 4. Add `matchedItems` via a NEW `compareWithDetails()` method (non-breaking)
**File**: `apps/api/src/modules/engine/condition.service.ts`

**Critical design decision**: Do NOT change the existing `compare()` method signature. It returns `boolean` and is called by `evaluate()` which is the public API consumed by ExecutorService, RulesController, and EnforcementService. Changing its return type would be a breaking internal API change affecting all callers.

Instead, add a **new** `compareWithDetails()` method that wraps `compare()` and adds matched item extraction for glob operators only:

```typescript
interface CompareDetails {
  passed: boolean;
  matchedItems?: string[];
}

compareWithDetails(actual: unknown, operator: Operator, expected: unknown): CompareDetails {
  const passed = this.compare(actual, operator, expected);
  
  if (operator === 'any_match' || operator === 'none_match') {
    const arr = this.asArray(actual);
    const matcher = createGlobMatcher(String(expected));
    const matched = arr.filter(item => matcher(String(item))).map(String).slice(0, 50);
    return { passed, matchedItems: matched };
  }
  
  if (operator === 'matches') {
    return { passed, matchedItems: passed ? [String(actual)] : [] };
  }
  
  return { passed };
}
```

Then add a corresponding `evaluateWithDetails()` method for MCP use:
```typescript
evaluateWithDetails(condition: ConditionConfig, data: unknown): ConditionResult & { matchedItems?: string[] } {
  let value: unknown;
  if (data != null && typeof data === 'object' && !Array.isArray(data)) {
    const nested = getNestedValue(data, condition.check);
    value = nested !== undefined ? nested : data;
  } else {
    value = data;
  }
  const details = this.compareWithDetails(value, condition.operator, condition.value);
  const typeMismatch = !details.passed
    ? this.detectTypeMismatch(value, condition.operator, condition.value)
    : undefined;
  return {
    passed: details.passed,
    actualValue: value,
    ...(typeMismatch && { typeMismatch }),
    ...(details.matchedItems && { matchedItems: details.matchedItems }),
  };
}
```

**This approach**:
- Preserves the existing `compare()` → `boolean` contract (zero risk to existing callers)
- Only the MCP test path uses the new `evaluateWithDetails()` method
- Matched items are capped at 50 items server-side to prevent large payloads
- No changes needed to ExecutorService, RulesController, or EnforcementService

Extend the `ConditionResult` interface in the shared package (`packages/shared/src/types/execution.ts`):
```typescript
export interface ConditionResult {
  passed: boolean;
  actualValue: unknown;
  typeMismatch?: {
    actual: string;
    expected: string;
    operator: string;
    message: string;
  };
  matchedItems?: string[];  // NEW: for glob operators (any_match, none_match, matches)
}
```

**Important**: Modify ONLY the shared package definition. Do NOT create a local `interface ConditionResult` in the engine module — there must be one authoritative definition.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `condition.service.spec.ts`: `evaluate` with `any_match` returns matchedItems
- `condition.service.spec.ts`: `evaluate` with `none_match` returns empty matchedItems on pass
- Toast displays mode count correctly (0 shadow, 2 live → "2 live")
- Health check pill shows "Verified {time}" for healthy status with timestamp

### Success Criteria:

#### Automated Verification:
- [ ] ConditionService tests pass with matchedItems
- [ ] TypeScript compiles across all modified files
- [ ] ESLint passes

#### Manual Verification:
- [ ] Reconnect toast shows "3 rules re-enabled" with mode breakdown
- [ ] Health check pill shows "Verified 2m ago" after successful check
- [ ] Rule test result shows matched file list for glob operators
- [ ] Matched items list truncates at 10 with "+N more" indicator

---

## Testing Strategy

Tests are **not** optional or a trailing follow-up. The preferred approach is **TDD**:
- Write tests alongside or before implementation, not after
- Each phase above includes its own test specifications
- A phase is not complete until its tests are written and passing
- Use the `manage-tests` skill (planning mode) when specifying tests for each phase

**Key integration test**: Verify that every operator in the `Operator` type union is handled by both the canonical ConditionService AND the MCP test path (prevents future drift via compile-time or runtime assertion).

## Performance Considerations

- **Reconnect mode restoration**: Uses batch updates grouped by target mode (max 3 groups: live, shadow, disabled). The `.limit(500)` on both disconnect and reconnect selects prevents unbounded reads. The `for...of` over restoreGroups iterates max 3 times — acceptable per QR-001 exception.
- **Redis writes in processor**: Single SET with 24h TTL — negligible overhead. Wrapped in `.catch()` to not block the processor on Redis failure.
- **ConditionService injection**: Stateless service, no additional memory footprint.
- **`compareWithDetails()` glob matching**: For `any_match`/`none_match`, runs the glob matcher on the full array (same as `compare()`) then collects matched items. The `.slice(0, 50)` cap prevents large payloads. Since `compare()` already iterates the array, the overhead is negligible (one additional filter pass).

## Quality Rules Compliance (REQUIRED)

| Rule | Relevant? | How Satisfied |
|------|-----------|---------------|
| QR-001: No sequential loop updates | Yes | Reconnect groups by mode (max 3 iterations), each does a batch `inArray` update. Not N individual updates. |
| QR-002: All queries must have limits | Yes | Both disconnect `dependentRules` select AND reconnect select have `.limit(500)` |
| QR-003: No raw parseInt | No | No parseInt usage in these changes |
| QR-004: JSONB columns must have typed access | Yes | `conditionConfig` already typed via schema `.$type<T>()` |
| QR-005: Rate limiting fail closed | No | No rate limiting changes |
| QR-009: Fire-and-forget must have error logging | Yes | Redis write in processor wrapped with `.catch(err => log.error(...))` |
| QR-010: Loops/waits must have timeouts | Yes | Health status staleness check uses 600s (10-min) timeout threshold via named constant `HEALTH_STALENESS_MS` |
| QR-011: DB commit before fallible side-effects | No | No such pattern introduced |
| QR-012: No hardcoded string literals | Yes | Use `RULE_MODES.DISABLED`, `RULE_MODES.SHADOW`, `RULE_MODES.LIVE` from shared constants |
| QR-013: Centralized config | No | No new env vars introduced |
| QR-014: Never conflate distinct states | Yes | Health status returns distinct states: healthy, unhealthy, checking, not_configured, skipped |
| QR-015: Bulk-load before loop | Yes | Reconnect fetches all disabled rules first, then groups and batch-updates |

## ESLint Rules Compliance (REQUIRED)

| ESLint Rule | Maps To | Status |
|-------------|---------|--------|
| `tinyops/no-parseint-without-validation` | QR-003 | No parseInt in changes — passes |
| `tinyops/no-unbounded-query` | QR-002 | Both disconnect and reconnect selects have `.limit(500)` — passes |
| `tinyops/no-await-in-loop` | QR-001/QR-015 | Reconnect `for...of` over restoreGroups (max 3 entries) — legitimate exception, each iteration does a batch update. If ESLint flags it, add inline disable with comment: `// eslint-disable-next-line tinyops/no-await-in-loop -- batch update grouped by mode, max 3 iterations` |
| `tinyops/no-new-map-without-bounded` | QR-005/QR-010 | `restoreGroups` Map has max 3 entries (live/shadow/disabled). Use regular Map since it's scoped to one function call, not a class property. If ESLint flags it, it should only flag class properties — function-scoped is fine. |
| `no-restricted-syntax` (process.env) | QR-013 | No process.env usage — passes |
| `no-restricted-syntax` (empty catch) | QR-009 | All .catch() handlers log at error level — passes |

## Changelog

**Include entry:** Yes
**Reason:** These are significant bug fixes that users would have noticed — broken rule testing, silent mode promotion, permanently broken health status, and misleading budget display.
**Category:** fix
**Draft title:** "Fix silent logic bugs in rule testing, deploy safety, and cost monitoring"
**Draft summary:** "Fixed MCP rule test operator evaluation, integration reconnect mode preservation, deploy-safety health status display, and cost guard unit mismatch."

## Migration Notes

No database migrations needed. The `previousMode` column already exists in the rules schema. The Redis key structure is already expected by the service — we're just adding the writer.

## References

- Original issue: GitHub #557
- Rules schema previousMode: `packages/db/src/schema/rules.ts:52`
- Billing previousMode pattern: `apps/api/src/modules/billing/billing.service.ts:589`
- Rules restore pattern: `apps/api/src/modules/rules/rules.service.ts:717-730`
- Canonical ConditionService: `apps/api/src/modules/engine/condition.service.ts:138-173`
- MCP evaluateCondition (to delete): `apps/api/src/modules/mcp/mcp.service.ts:266-281`
- Health check processor: `apps/api/src/modules/deploy-safety/deploy-health-check.processor.ts:41-94`
- Deploy safety service: `apps/api/src/modules/deploy-safety/deploy-safety.service.ts:214-260`
- Cost Guard page: `apps/web/src/app/(dashboard)/dashboard/cost-guard/page.tsx:214-279`
