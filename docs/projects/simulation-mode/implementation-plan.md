## AI Context Summary

- **Purpose**: Implement simulation mode (shadow execution, explainability, confidence meter) for TinyOps rules engine
- **Use When**: Building any phase of issue #23 — simulation, shadow mode, explainability, or historical replay
- **Key Components**: ExecutorService, RulesService, ExecutionsService, ConditionService, rule detail page, execution logs, Badge, StatCard, HealthScoreGauge
- **Critical Dependencies**: Drizzle schema migration (rules.mode, executions.mode, executions.conditionData), existing test endpoint step format, ConditionService.evaluate() returning `{ passed, actualValue }`
- **Common Patterns**: NestJS service/controller DI, Drizzle ORM migrations, framer-motion animations, StaggerList/StaggerItem, terminal-style test panel, plan-tier gating via PLAN_LIMITS
- **Related Files**: `.context/issue-23-reviews.md`, `packages/db/src/schema/rules.ts`, `packages/db/src/schema/executions.ts`, `apps/api/src/modules/engine/executor.service.ts`, `apps/web/src/app/(dashboard)/rules/[id]/page.tsx`

# Simulation Mode Implementation Plan

## Skills To Be Used

- **manage-tests**: Use when implementing test files in Phases 1-3

## Overview

Simulation mode lets users preview what a rule *would do* before enabling it in production. Three reviews (business, UX, consumer) converged on a phased approach: ship explainability and shadow mode first (highest value, lowest cost), then build confidence/go-live UX, then historical replay with the "time machine" scrubber.

The existing `ExecutorService` already separates condition evaluation from action execution at `executor.service.ts:77-88` vs `executor.service.ts:106-120`, making a shadow fork architecturally clean. The `ConditionService.evaluate()` already returns `{ passed, actualValue }` — the explainability data is there, just not surfaced richly enough.

## Current State Analysis

### What Exists
- **Test endpoint** (`rules.controller.ts:78-148`): Returns step-by-step trace with `{ label, status, detail }` format. Already captures `result.actualValue` but only as a raw JSON dump in the detail string.
- **ExecutorService** (`executor.service.ts:47-138`): Clean separation — condition evaluation at line 77, action execution at line 106. Shadow mode = skip everything after line 88.
- **ConditionService** (`condition.service.ts:6-19`): Returns `ConditionResult { passed: boolean, actualValue: unknown }`. Supports 11 operators.
- **Rules schema** (`rules.ts:15-48`): Has `enabled: boolean` but no `mode` field. Toggle endpoint at `rules.controller.ts:73-76` flips the boolean.
- **Executions schema** (`executions.ts:15-40`): Stores `conditionResult: boolean` and `actionResult: jsonb` but NOT the raw condition values that were evaluated.
- **Badge component** (`badge.tsx:1-34`): 5 variants (default, success, warning, danger, accent). No shadow/purple variant.
- **Plan tiers** (`limits.ts:1-6`): free/pro/team/business with `maxRules`, `maxExecutionsPerDay`, `integrations`, `minPollIntervalMin`.
- **Rule detail page** (`rules/[id]/page.tsx:1-574`): Shows test panel with terminal-style output, execution history with expandable rows, enable/disable toggle.

### Key Discoveries
- `executor.service.ts:53` — `if (!actualRule || !actualRule.enabled) return;` is the guard. Shadow mode needs a third path: enabled for evaluation but not action execution.
- `condition.service.ts:18` — `return { passed, actualValue: value }` — this is the key data for explainability. Currently the test endpoint at `rules.controller.ts:107` dumps it as `Actual value: ${JSON.stringify(result.actualValue)}` — needs structured formatting.
- `executions.service.ts:21-34` — `create()` only takes `orgId, ruleId, triggerData, idempotencyKey`. Will need to accept `mode` parameter.
- `rules.service.ts:201-229` — `toggle()` flips `enabled` boolean. Needs to become `setMode()` with three states.
- `rules/[id]/page.tsx:269-281` — Enable/disable is a spring-animated toggle. Needs to become a three-state segmented control.
- No `conditionData` column in executions — historical replay cannot work until we store raw values AND accumulate data over time.

## What We're NOT Doing

- **Historical replay** — requires data infrastructure that doesn't exist (no stored condition values). Deferred to Phase 3 after data accumulates.
- **False positive detection** — undefined scope, risky to promise. Replaced with user-guided review (frequency annotations).
- **Timeline visualization with time-machine scrubber** — depends on historical data. Deferred to Phase 3.
- **ML-based analysis** — out of scope entirely.
- **Email/push notifications for shadow runs** — out of scope for initial release.

## Implementation Approach

Three phases aligned with the three-review consensus:

1. **Phase 1 — Explainability + Shadow Schema** (~4 days): Schema migration, enhanced test endpoint with structured explainability, shadow mode execution path, three-state rule control UI.
2. **Phase 2 — Shadow Dashboard + Confidence** (~5 days): Shadow execution logging with purple badges, confidence meter, go-live nudge, simulation summary panel.
3. **Phase 3 — Historical Replay + Timeline** (~7 days, future): Simulation API with period selection, timeline heatmap, time-machine scrubber. Gated to Pro+.

---

## Phase 1: Explainability + Shadow Mode Foundation

### Overview
Add `mode` column to rules and executions tables. Enhance the test endpoint to return structured explainability data (actual values, thresholds, operator comparisons). Build the shadow execution path in ExecutorService. Replace the enable/disable toggle with a three-state segmented control.

### Implementation

#### 1. Schema Migration — Rules & Executions

**File**: `packages/db/src/schema/rules.ts`
**Changes**: Replace `enabled: boolean` with `mode: varchar`. Add `shadowSuccessCount: integer`.

```ts
// Remove:
enabled: boolean('enabled').default(true),

// Add:
mode: varchar('mode', { length: 10 }).notNull().default('live'),
shadowSuccessCount: integer('shadow_success_count').default(0),
```

**File**: `packages/db/src/schema/executions.ts`
**Changes**: Add `mode: varchar` and `conditionData: jsonb` columns.

```ts
mode: varchar('mode', { length: 10 }).notNull().default('live'),
conditionData: jsonb('condition_data'),
```

**File**: `packages/db/src/migrations/0002_simulation_mode.sql` (generated via `pnpm db:generate`)
**Changes**: Migration SQL to:
- Add `mode` column to rules (default 'live')
- Backfill existing rules: `UPDATE rules SET mode = CASE WHEN enabled THEN 'live' ELSE 'disabled' END`
- Add `shadow_success_count` column to rules (default 0)
- Add `mode` column to executions (default 'live')
- Add `condition_data` column to executions (jsonb, nullable)
- Drop `enabled` column from rules after backfill
- Update indexes: replace `idx_rules_org_enabled` with `idx_rules_org_mode` on `(orgId, mode)` WHERE `mode != 'disabled'`

**Important**: The `enabled` boolean must be fully removed and all references updated to use `mode` checks. The partial index `WHERE enabled = true` at `rules.ts:41-43` becomes `WHERE mode != 'disabled'`.

#### 2. Shared Types Update

**File**: `packages/shared/src/types/rule.ts`
**Changes**: Add `RuleMode` type, update `Rule` interface.

```ts
export type RuleMode = 'disabled' | 'shadow' | 'live';

export interface Rule {
  id: string;
  orgId: string;
  name: string;
  description?: string;
  yamlSource: string;
  trigger: TriggerConfig;
  condition?: ConditionConfig;
  action: ActionConfig;
  mode: RuleMode;
}
```

**File**: `packages/shared/src/types/execution.ts`
**Changes**: Add mode to `Execution` interface, add `ExecutionMode` type.

```ts
export type ExecutionMode = 'live' | 'shadow' | 'test';

export interface Execution {
  // ... existing fields ...
  mode: ExecutionMode;
  conditionData?: unknown;
}
```

#### 3. Enhanced Test Endpoint — Structured Explainability

**File**: `apps/api/src/modules/rules/rules.controller.ts`
**Changes**: Refactor `test()` method (lines 78-148) to return structured step data with actual values, thresholds, and operator comparisons instead of plain text.

New response shape:
```ts
interface TestResult {
  message: string;
  success: boolean;
  steps: ExplainabilityStep[];
}

interface ExplainabilityStep {
  type: 'trigger' | 'condition_fetch' | 'condition_eval' | 'action';
  status: 'success' | 'fail' | 'skip' | 'info';
  label: string;
  detail?: string;
  // Structured data for rich UI rendering
  conditionDetail?: {
    check: string;
    operator: string;
    expectedValue: unknown;
    actualValue: unknown;
    passed: boolean;
  };
  actionDetail?: {
    provider: string;
    method: string;
    summary: string;
    wouldExecute: boolean; // false in shadow/test mode
  };
}
```

Key changes to `test()`:
- Line 94: Add `type: 'condition_fetch'` to fetch step
- Lines 103-109: Split into structured `conditionDetail` object with `check`, `operator`, `expectedValue` (from `conditionConfig.value`), `actualValue` (from `result.actualValue`), and `passed`.
- Lines 128-141: Add `actionDetail` with `provider`, `method`, summary, and `wouldExecute: false` for test mode.
- Store `conditionData` in the execution record: call `this.executionsService.create()` with the fetched condition data.

#### 4. ExecutorService — Shadow Execution Path

**File**: `apps/api/src/modules/engine/executor.service.ts`
**Changes**: Modify `executeRule()` to respect `mode` field instead of `enabled` boolean.

At line 53, change:
```ts
// Before:
if (!actualRule || !actualRule.enabled) return;

// After:
if (!actualRule || actualRule.mode === 'disabled') return;
```

At line 55-59, pass mode to execution creation:
```ts
const execution = await this.executionsService.create({
  orgId: actualRule.orgId,
  ruleId: actualRule.id,
  triggerData,
  mode: actualRule.mode === 'shadow' ? 'shadow' : 'live',
});
```

After condition evaluation (line 82-87), store raw condition data:
```ts
if (!condResult.passed) {
  await this.executionsService.complete(execution.id, 'skipped', {
    conditionResult: false,
    conditionData: conditionData, // NEW: store raw values
  });
  return;
}
```

Before action execution (after line 88), check for shadow mode:
```ts
if (actualRule.mode === 'shadow') {
  // Shadow mode: condition passed, but don't execute action
  await this.executionsService.complete(execution.id, 'success', {
    conditionResult: true,
    conditionData: conditionData,
    actionResult: {
      shadow: true,
      wouldExecute: {
        provider: actionProvider,
        method: actionMethod,
        params: resolvedParams,
      },
    },
  });

  // Increment shadow success count
  const db = getDb();
  await db.update(rules)
    .set({ shadowSuccessCount: sql`shadow_success_count + 1` })
    .where(eq(rules.id, actualRule.id));

  return;
}
```

Also store `conditionData` in the success path at line 122:
```ts
await this.executionsService.complete(execution.id, 'success', {
  conditionResult: true,
  conditionData: conditionData, // NEW
  actionResult,
});
```

**File**: `apps/api/src/modules/engine/executor.service.ts`
**Changes to `StoredRule` interface**: Replace `enabled` with `mode`.

```ts
export interface StoredRule {
  id: string;
  orgId: string;
  name: string;
  mode: string; // 'disabled' | 'shadow' | 'live'
  triggerType: string;
  // ... rest unchanged
}
```

#### 5. RulesService — Mode Management

**File**: `apps/api/src/modules/rules/rules.service.ts`
**Changes**: Replace `toggle()` with `setMode()`. Update all `enabled` references to `mode`.

Replace `toggle()` at lines 201-229:
```ts
async setMode(id: string, orgId: string, mode: RuleMode) {
  const existing = await this.findByIdAndOrg(id, orgId);
  if (!existing) throw new NotFoundException('Rule not found');

  const db = getDb();
  const updates: Record<string, unknown> = { mode, updatedAt: new Date() };

  // Reset shadow counter when entering shadow mode
  if (mode === 'shadow') {
    updates.shadowSuccessCount = 0;
  }

  const [updated] = await db
    .update(rules)
    .set(updates)
    .where(and(eq(rules.id, id), eq(rules.orgId, orgId)))
    .returning();

  // Scheduler management: register for shadow + live, remove for disabled
  try {
    if (mode === 'disabled') {
      await this.scheduler.removeRuleJob({
        id: updated.id,
        trigger: updated.triggerConfig as TriggerConfig,
      });
    } else {
      await this.scheduler.registerRule({
        id: updated.id,
        trigger: updated.triggerConfig as TriggerConfig,
      });
    }
  } catch {
    // Scheduler state may be stale until restart
  }

  return updated;
}
```

Update `create()` — new rules default to `mode: 'live'` (already the schema default).

Update the worker (`rule-executor.worker.ts`) — the worker fetches rules by ID; `ExecutorService.executeRule()` already handles mode checks.

#### 6. Rules Controller — New State Endpoint

**File**: `apps/api/src/modules/rules/rules.controller.ts`
**Changes**: Replace `toggle` endpoint with `state` endpoint.

```ts
@Post(':id/state')
async setState(
  @Req() req: AuthenticatedRequest,
  @Param('id') id: string,
  @Body() body: { mode: string },
) {
  const validModes = ['disabled', 'shadow', 'live'];
  if (!validModes.includes(body.mode)) {
    throw new BadRequestException(`Invalid mode: ${body.mode}. Must be one of: ${validModes.join(', ')}`);
  }
  return this.rulesService.setMode(id, req.user.orgId, body.mode as RuleMode);
}
```

Keep backward-compat: `POST /api/rules/:id/toggle` should still work by calling `setMode` with the opposite of current mode (disabled vs live). This prevents breaking existing frontend code during transition.

#### 7. ExecutionsService Update

**File**: `apps/api/src/modules/executions/executions.service.ts`
**Changes**: Accept `mode` and `conditionData` in create/complete.

Update `CreateExecutionParams`:
```ts
export interface CreateExecutionParams {
  orgId: string;
  ruleId: string;
  triggerData?: unknown;
  idempotencyKey?: string;
  mode?: string; // 'live' | 'shadow' | 'test'
}
```

Update `create()` to include mode:
```ts
async create(params: CreateExecutionParams) {
  const db = getDb();
  const [execution] = await db
    .insert(executions)
    .values({
      orgId: params.orgId,
      ruleId: params.ruleId,
      status: 'running',
      triggerData: params.triggerData,
      idempotencyKey: params.idempotencyKey,
      mode: params.mode ?? 'live',
    })
    .returning();
  return execution;
}
```

Update `CompleteExecutionData`:
```ts
export interface CompleteExecutionData {
  conditionResult?: boolean;
  conditionData?: unknown; // NEW: raw condition values
  actionResult?: unknown;
  error?: string;
}
```

Update `complete()` to store conditionData:
```ts
async complete(id: string, status: ExecutionStatus, data: CompleteExecutionData = {}) {
  const db = getDb();
  const startedAt = await this.getStartedAt(id);
  const durationMs = startedAt ? Date.now() - startedAt.getTime() : undefined;

  await db
    .update(executions)
    .set({
      status,
      conditionResult: data.conditionResult,
      conditionData: data.conditionData, // NEW
      actionResult: data.actionResult,
      error: data.error,
      durationMs,
      completedAt: new Date(),
    })
    .where(and(eq(executions.id, id), isNull(executions.completedAt)));
}
```

Update `findByOrgId()` — add mode filter option:
```ts
if (options.mode) conditions.push(eq(executions.mode, options.mode));
```

#### 8. Frontend — Badge Shadow Variant

**File**: `apps/web/src/components/ui/badge.tsx`
**Changes**: Add `shadow` variant.

```ts
type BadgeVariant = 'default' | 'success' | 'warning' | 'danger' | 'accent' | 'shadow';

const variants: Record<BadgeVariant, string> = {
  default: 'bg-surface-tertiary text-content-secondary',
  success: 'bg-success/10 text-success',
  warning: 'bg-warning/10 text-warning',
  danger: 'bg-danger/10 text-danger',
  accent: 'bg-accent/10 text-accent',
  shadow: 'bg-purple-500/10 text-purple-400 border border-purple-500/20',
};
```

#### 9. Frontend — RuleStateControl Component

**File**: `apps/web/src/components/rules/rule-state-control.tsx` (NEW)
**Purpose**: Three-state segmented control (Off / Shadow / Live) replacing the binary toggle.

```tsx
'use client';

import { motion } from 'framer-motion';
import { cn } from '@/lib/utils';
import type { RuleMode } from '@tinyops/shared';

interface RuleStateControlProps {
  mode: RuleMode;
  onChange: (mode: RuleMode) => void;
  disabled?: boolean;
}

const modes: { value: RuleMode; label: string }[] = [
  { value: 'disabled', label: 'Off' },
  { value: 'shadow', label: 'Shadow' },
  { value: 'live', label: 'Live' },
];

export function RuleStateControl({ mode, onChange, disabled }: RuleStateControlProps) {
  return (
    <div className="flex rounded-lg border border-edge overflow-hidden" role="radiogroup" aria-label="Rule mode">
      {modes.map((m) => (
        <button
          key={m.value}
          role="radio"
          aria-checked={mode === m.value}
          disabled={disabled}
          onClick={() => onChange(m.value)}
          className={cn(
            'relative px-3 py-1.5 text-xs font-medium transition-colors',
            mode === m.value && m.value === 'disabled' && 'bg-surface-tertiary text-content-primary',
            mode === m.value && m.value === 'shadow' && 'bg-purple-500/10 text-purple-400',
            mode === m.value && m.value === 'live' && 'bg-success/10 text-success',
            mode !== m.value && 'text-content-tertiary hover:text-content-secondary hover:bg-surface-secondary/50',
            m.value !== 'disabled' && 'border-l border-edge',
          )}
        >
          {mode === m.value && (
            <motion.div
              layoutId="mode-indicator"
              className="absolute inset-0 rounded-sm"
              transition={{ type: 'spring', stiffness: 500, damping: 30 }}
            />
          )}
          <span className="relative z-10">{m.label}</span>
        </button>
      ))}
    </div>
  );
}
```

#### 10. Frontend — Enhanced Test Panel (Explainability)

**File**: `apps/web/src/app/(dashboard)/rules/[id]/page.tsx`
**Changes**: Update the test result rendering (lines 288-339) to use structured `conditionDetail` for rich display.

Replace the flat step rendering with a structured execution trace:
- For `conditionDetail` steps: show the check name, actual value prominently, operator, expected value, and a pass/fail badge with the comparison (e.g., `$63 > $50`).
- For `actionDetail` steps: show provider.method and summary. In shadow/test mode, show "Simulated -- not actually sent" in purple.
- Keep the terminal-style header (three dots, monospace label).

#### 11. Frontend — Rule Detail Page Updates

**File**: `apps/web/src/app/(dashboard)/rules/[id]/page.tsx`
**Changes**:
- Update `RuleDetail` interface: replace `enabled: boolean` with `mode: string`.
- Replace the toggle switch (lines 269-281) with `<RuleStateControl>`.
- Replace the `Enabled`/`Disabled` badge (lines 236-238) with mode-aware badge:
  ```tsx
  <Badge variant={rule.mode === 'live' ? 'accent' : rule.mode === 'shadow' ? 'shadow' : 'default'}>
    {rule.mode === 'live' ? 'Live' : rule.mode === 'shadow' ? 'Shadow' : 'Off'}
  </Badge>
  ```
- Update `handleToggle` to become `handleModeChange`:
  ```tsx
  const handleModeChange = async (newMode: RuleMode) => {
    setRule(prev => prev ? { ...prev, mode: newMode } : prev);
    try {
      await apiClient.setRuleMode(ruleId, newMode);
    } catch {
      setRule(prev => prev ? { ...prev, mode: rule.mode } : prev);
    }
  };
  ```
- Add confirmation dialog when entering shadow mode for the first time (consumer review finding).
- In execution history (lines 412-538): show shadow badge on shadow executions, show "Would have" prefix on shadow action results.

#### 12. Frontend — Rules List Page Updates

**File**: `apps/web/src/app/(dashboard)/rules/page.tsx`
**Changes**:
- Update status dot (line 263): purple for shadow, green for live, gray for disabled.
- Add shadow badge next to rule name for shadow-mode rules.
- Update dropdown menu (lines 136-138): replace enable/disable with mode options.
- Update opacity rule (line 260): only dim disabled rules, not shadow.

#### 13. Frontend — Logs Page Updates

**File**: `apps/web/src/app/(dashboard)/logs/page.tsx`
**Changes**:
- Add "shadow" to status filter pills (lines 191-207). Shadow executions use `mode` field, not status.
- Add a mode filter or visual indicator: shadow executions show `SHADOW` badge in purple, with `border-l-2 border-purple-500/30` left accent.
- In expanded details: show `conditionData` when available (the raw values that were evaluated).
- For shadow executions, show "Would have executed: [provider.method]" instead of action result.

#### 14. API Client Updates

**File**: `apps/web/src/lib/api-client.ts`
**Changes**: Add `setRuleMode(id, mode)` method, keep `toggleRule` for backward compat.

```ts
async setRuleMode(id: string, mode: string) {
  return this.post(`/api/rules/${id}/state`, { mode });
}
```

### Tests (write alongside implementation -- TDD)

#### Unit Tests:
- **ConditionService**: Verify `evaluate()` returns structured `{ passed, actualValue }` for all 11 operators
- **ExecutorService**: Test shadow mode path — condition evaluates, action does NOT execute, execution recorded with `mode: 'shadow'` and `actionResult.shadow: true`
- **ExecutorService**: Test disabled mode — returns immediately, no execution created
- **ExecutorService**: Test live mode — condition + action both execute (existing behavior preserved)
- **RulesService.setMode()**: Test transition from disabled->shadow registers scheduler, shadow->disabled removes scheduler, shadow->live preserves scheduler
- **RulesController.setState()**: Test validation rejects invalid mode values
- **RulesController.test()**: Test enhanced response includes `conditionDetail` with actualValue, expectedValue, operator

#### Integration Tests:
- Full shadow execution flow: create rule in shadow mode, trigger execution, verify execution recorded with `mode: 'shadow'` and no actual action calls
- Mode transitions: create rule -> set shadow -> set live -> set disabled, verify scheduler state at each step
- Migration: verify backfill correctly maps `enabled=true` -> `mode='live'` and `enabled=false` -> `mode='disabled'`

### Success Criteria

#### Automated Verification:
- [ ] `pnpm db:generate` produces valid migration
- [ ] `pnpm db:migrate` applies without errors
- [ ] All unit tests pass
- [ ] All integration tests pass
- [ ] `pnpm lint` passes across all packages
- [ ] `pnpm typecheck` passes (no type errors from enabled->mode transition)

#### Manual Verification:
- [ ] Rule detail page shows three-state control (Off/Shadow/Live) instead of toggle
- [ ] Clicking "Shadow" switches rule to shadow mode with purple badge
- [ ] Shadow-mode rule evaluates conditions but does NOT send Slack messages / create GitHub issues
- [ ] Shadow executions appear in logs with purple SHADOW badge
- [ ] Test Run shows structured explainability: actual value vs threshold with pass/fail comparison
- [ ] Switching from shadow to live makes the rule execute actions normally
- [ ] Existing rules migrated correctly (enabled rules are "Live", disabled are "Off")
- [ ] Rules list page shows purple dot for shadow-mode rules

---

## Phase 2: Shadow Dashboard + Confidence Meter + Go-Live

### Overview
Build the shadow confidence experience: a confidence meter that fills as shadow runs succeed, a simulation summary panel with stats, and a go-live nudge that appears when the rule has proven itself.

### Implementation

#### 1. Confidence API Endpoint

**File**: `apps/api/src/modules/rules/rules.controller.ts`
**Changes**: Add `GET /api/rules/:id/confidence` endpoint.

```ts
@Get(':id/confidence')
async getConfidence(@Req() req: AuthenticatedRequest, @Param('id') id: string) {
  const rule = await this.rulesService.findByIdAndOrg(id, req.user.orgId);
  if (!rule) throw new NotFoundException('Rule not found');

  const org = await this.organizationsService.findById(req.user.orgId);
  const plan = (org?.plan ?? 'free') as PlanType;

  // Required runs based on plan tier
  const requiredRuns = plan === 'team' || plan === 'business'
    ? (rule.shadowRequiredRuns ?? 5) // configurable for team+
    : plan === 'pro' ? 10 : 3;

  // Get shadow execution stats
  const shadowStats = await this.executionsService.getShadowStats(id);

  return {
    mode: rule.mode,
    successCount: rule.shadowSuccessCount ?? 0,
    requiredRuns,
    totalShadowRuns: shadowStats.total,
    failedRuns: shadowStats.failed,
    lastShadowRun: shadowStats.lastRun,
    readyToGoLive: (rule.shadowSuccessCount ?? 0) >= requiredRuns,
  };
}
```

#### 2. Shadow Execution Stats Query

**File**: `apps/api/src/modules/executions/executions.service.ts`
**Changes**: Add `getShadowStats(ruleId)` method.

```ts
async getShadowStats(ruleId: string) {
  const db = getDb();

  const [stats] = await db
    .select({
      total: sql<number>`count(*)::int`,
      failed: sql<number>`count(*) FILTER (WHERE ${executions.status} IN ('failure', 'timeout'))::int`,
      lastRun: sql<string>`max(${executions.startedAt})`,
    })
    .from(executions)
    .where(and(eq(executions.ruleId, ruleId), eq(executions.mode, 'shadow')));

  return {
    total: stats?.total ?? 0,
    failed: stats?.failed ?? 0,
    lastRun: stats?.lastRun ?? null,
  };
}
```

#### 3. Shadow Log Endpoint

**File**: `apps/api/src/modules/rules/rules.controller.ts`
**Changes**: Add `GET /api/rules/:id/shadow-log` endpoint.

```ts
@Get(':id/shadow-log')
async getShadowLog(
  @Req() req: AuthenticatedRequest,
  @Param('id') id: string,
  @Query('page') page?: string,
  @Query('pageSize') pageSize?: string,
) {
  return this.executionsService.findByOrgId(req.user.orgId, {
    ruleId: id,
    mode: 'shadow',
    page: page ? parseInt(page, 10) : 1,
    pageSize: pageSize ? parseInt(pageSize, 10) : 20,
  });
}
```

#### 4. ConfidenceMeter Component

**File**: `apps/web/src/components/rules/confidence-meter.tsx` (NEW)
**Purpose**: Progress ring showing shadow run progress toward go-live readiness. Reuses the `HealthScoreGauge` SVG pattern with purple stroke.

Props:
- `successCount: number`
- `requiredRuns: number`
- `lastShadowRun: string | null`
- `readyToGoLive: boolean`
- `onGoLive: () => void`

Design:
- Purple progress ring (48px, reuse HealthScoreGauge pattern at `health-score-gauge.tsx:49-70`)
- `{successCount}/{requiredRuns}` inside the ring
- Status text: "X more successful runs needed" or "Ready to go live"
- Last shadow run time (formatTimeAgo)
- "Go Live" button (green, success variant) appears when `readyToGoLive` is true
- Subtle spring bounce animation on the button when it first appears (scale 0.95 -> 1)

#### 5. SimulationSummary Panel

**File**: `apps/web/src/components/rules/simulation-summary.tsx` (NEW)
**Purpose**: Grid of stat cards showing shadow mode performance. Reuses existing `StatCard` component.

Props:
- `confidence: ConfidenceData`
- `mode: RuleMode`

Renders on rule detail page between header and YAML definition when `mode === 'shadow'`:
- 4-column grid of StatCards:
  - "Shadow Runs" — total count
  - "Success Rate" — percentage
  - "Avg Interval" — hours between shadow fires
  - "Since" — time since shadow mode was activated

Below the stat grid, render the `ConfidenceMeter`.

#### 6. Rule Detail Page — Shadow Panel Integration

**File**: `apps/web/src/app/(dashboard)/rules/[id]/page.tsx`
**Changes**: Insert `SimulationSummary` between the header and stats grid when rule is in shadow mode.

- Fetch confidence data: `useEffect` that calls `GET /api/rules/${ruleId}/confidence` when `mode === 'shadow'`.
- Show the panel with a fade-in animation (`initial={{ opacity: 0, y: -4 }}` matching existing test panel pattern).
- When "Go Live" is clicked: call `setRuleMode(ruleId, 'live')` with a confirmation dialog. On success, show a brief celebration animation (scale bounce + success badge flash, 300ms).

#### 7. Shadow Execution Detail in Logs

**File**: `apps/web/src/app/(dashboard)/rules/[id]/page.tsx`
**Changes**: In the execution list (lines 416-535), differentiate shadow executions.

For shadow executions:
- Show a ghost icon (from Lucide: `Eye` or `EyeOff`) instead of the standard status icon
- Purple `SHADOW` badge instead of success/failure badge
- Left border accent: `border-l-2 border-purple-500/30`
- In expanded detail: show "Would have executed: [provider.method]" with `conditionData` values
- Show "Simulated -- not actually sent" in purple text for the action section

#### 8. Empty State for Shadow Mode

**File**: `apps/web/src/components/rules/shadow-empty-state.tsx` (NEW)
**Purpose**: Shown when a rule enters shadow mode for the first time with no shadow executions yet.

Content:
- Ghost icon (muted purple)
- "Shadow mode is active"
- "This rule will evaluate on its normal schedule but won't execute actions. Shadow results will appear here."
- Subtle pulse animation on the icon to indicate "monitoring"

#### 9. Shadow Mode Confirmation Dialog

**File**: `apps/web/src/app/(dashboard)/rules/[id]/page.tsx`
**Changes**: Add confirmation when switching to shadow mode.

When user clicks "Shadow" in the RuleStateControl:
- Show modal: "Enable Shadow Mode?"
- Body: "Your rule will evaluate conditions on its normal schedule but won't execute any actions (no Slack messages, GitHub issues, etc.). You can switch to Live mode at any time."
- Buttons: "Cancel" (ghost) | "Enable Shadow" (purple/shadow variant button)

### Tests (write alongside implementation -- TDD)

#### Unit Tests:
- **ExecutionsService.getShadowStats()**: Returns correct totals, failed counts, and lastRun for shadow executions
- **RulesController.getConfidence()**: Returns correct requiredRuns per plan tier (free=3, pro=10, team=configurable)
- **RulesController.getConfidence()**: Returns `readyToGoLive: true` when `shadowSuccessCount >= requiredRuns`
- **ConfidenceMeter component**: Renders progress ring at correct fill percentage, shows "Go Live" button when ready

#### Integration Tests:
- Shadow confidence flow: create rule, set shadow mode, execute 3 times, verify `shadowSuccessCount` increments, verify confidence endpoint returns updated counts
- Go-live transition: shadow rule with 3+ successful runs, call `setMode('live')`, verify first live execution triggers actual action

### Success Criteria

#### Automated Verification:
- [ ] All new unit tests pass
- [ ] All new integration tests pass
- [ ] `pnpm lint` passes
- [ ] `pnpm typecheck` passes

#### Manual Verification:
- [ ] Shadow mode rule shows simulation summary panel with stat cards
- [ ] Confidence meter fills as shadow executions succeed (purple ring animation)
- [ ] "Go Live" button appears when threshold is reached
- [ ] Clicking "Go Live" transitions rule with brief celebration animation
- [ ] Shadow executions in logs have distinct purple styling (badge, border, ghost icon)
- [ ] Empty state appears when entering shadow mode with no prior shadow runs
- [ ] Confirmation dialog appears when switching to shadow mode
- [ ] Shadow mode stats show correct counts (total, success rate, avg interval)

---

## Phase 3: Historical Replay + Timeline (Future — Pro+ Gated)

### Overview
Enable users to simulate a rule against historical execution data. Build the timeline heatmap and time-machine scrubber. Gate to Pro+ plans per business review recommendation.

### Prerequisites
- Phase 1 and 2 complete
- `conditionData` column has been populated for several days/weeks of executions
- Sufficient execution history to make replay meaningful

### Implementation

#### 1. Plan Tier Gating

**File**: `packages/shared/src/constants/limits.ts`
**Changes**: Add simulation limits.

```ts
export const PLAN_LIMITS = {
  free:     { maxRules: 5,  maxExecutionsPerDay: 100,   integrations: 2,  minPollIntervalMin: 15, simulationDays: 0 },
  pro:      { maxRules: 50, maxExecutionsPerDay: 5000,  integrations: 10, minPollIntervalMin: 5,  simulationDays: 7 },
  team:     { maxRules: -1, maxExecutionsPerDay: 25000, integrations: -1, minPollIntervalMin: 1,  simulationDays: 30 },
  business: { maxRules: -1, maxExecutionsPerDay: -1,    integrations: -1, minPollIntervalMin: 1,  simulationDays: 90 },
} as const;
```

#### 2. Simulation API Endpoint

**File**: `apps/api/src/modules/rules/rules.controller.ts`
**Changes**: Add `POST /api/rules/:id/simulate` endpoint.

```ts
@Post(':id/simulate')
async simulate(
  @Req() req: AuthenticatedRequest,
  @Param('id') id: string,
  @Body() body: { period: '7d' | '14d' | '30d' | { from: string; to: string } },
) {
  const org = await this.organizationsService.findById(req.user.orgId);
  const plan = (org?.plan ?? 'free') as PlanType;
  const maxDays = PLAN_LIMITS[plan].simulationDays;

  if (maxDays === 0) {
    throw new ForbiddenException('Historical simulation requires a Pro plan or higher.');
  }

  // Parse period and validate against plan limits
  // Query executions with conditionData in the period
  // Re-evaluate conditions against historical conditionData
  // Return simulation report
}
```

The simulate endpoint:
1. Queries executions (any mode) for the rule within the period that have `conditionData` populated
2. For each execution, re-evaluates the rule's *current* condition config against the stored `conditionData`
3. Returns a simulation report:

```ts
interface SimulationReport {
  period: { from: string; to: string };
  totalEvaluations: number;
  wouldHaveFired: number;
  wouldNotHaveFired: number;
  avgIntervalHours: number;
  evaluations: SimulatedExecution[];
}

interface SimulatedExecution {
  timestamp: string;
  conditionData: unknown;
  conditionResult: { passed: boolean; actualValue: unknown };
  wouldHaveFired: boolean;
  actionThatWouldRun: { provider: string; method: string };
}
```

#### 3. SimulationTimeline Component

**File**: `apps/web/src/components/rules/simulation-timeline.tsx` (NEW)
**Purpose**: Horizontal heatmap with vertical markers where the rule would have fired. Inspired by Datadog's monitor history graph.

Features:
- SVG-based timeline (reuse HealthSparkline pattern for smooth curves)
- Vertical fire markers at timestamps with framer-motion stagger animation (100ms per marker)
- Threshold line (dashed, warning color) for condition-based rules
- Day labels on X axis
- Hover tooltips showing timestamp and condition values

#### 4. TimeScrubber Component (The Unique Touch)

**File**: `apps/web/src/components/rules/time-scrubber.tsx` (NEW)
**Purpose**: Interactive cursor overlay on timeline. As user drags, the execution trace below updates in real-time showing the system state at that historical moment.

Features:
- Transparent overlay on SimulationTimeline
- Vertical cursor line follows mouse position
- Timestamp tooltip at cursor
- `onTimestampChange` callback updates the execution trace below
- Uses `AnimatePresence mode="wait"` for smooth trace transitions (150ms fade)
- Keyboard accessible: arrow keys move cursor by time increment

#### 5. Simulation Report Page/Panel

**File**: `apps/web/src/app/(dashboard)/rules/[id]/page.tsx`
**Changes**: Add "Simulate" dropdown button (replacing "Test Run"). Show inline simulation results.

Entry point: dropdown button with options:
- "Run now" (existing test behavior)
- "Last 7 days" (Pro+)
- "Last 14 days" (Pro+)
- "Last 30 days" (Team+)
- Free users see disabled options with "Upgrade to Pro" hint

Results panel:
1. Summary stat cards (reuse StatCard): fires count, period, avg interval, condition pass rate
2. SimulationTimeline with TimeScrubber
3. Expandable execution traces (reuse StaggerList pattern)

Loading state: ScanReveal-style progressive animation ("Fetching historical data...", "Evaluating conditions...", "Building report...")

#### 6. Frequency Annotations (replaces "false positive detection")

Instead of automated false-positive detection (consumer review recommended against this), show simple frequency annotations:
- "This rule fires 12 times/day -- is that expected?" (if > 10/day)
- "This fired 3 times within 1 hour" (if burst detected)
- "Value was borderline: $51 vs $50 threshold" (if within 5% of threshold)

These are informational, not judgmental. User makes the call.

### Tests (write alongside implementation -- TDD)

#### Unit Tests:
- **Simulate endpoint**: Returns correct `wouldHaveFired` count from historical conditionData
- **Simulate endpoint**: Respects plan tier day limits (free=0, pro=7, team=30, business=90)
- **Simulate endpoint**: Correctly re-evaluates current condition config against historical data
- **Frequency annotations**: Detects burst patterns (>3 fires in 1 hour)
- **Frequency annotations**: Detects borderline values (within 5% of threshold)

#### Integration Tests:
- Full simulation flow: create rule with condition, generate 7 days of executions with conditionData, run simulation, verify report matches expected fire count
- Plan gating: free user gets 403, pro user gets 7 days max, team user gets 30 days

### Success Criteria

#### Automated Verification:
- [ ] All unit and integration tests pass
- [ ] Plan gating correctly restricts simulation to Pro+
- [ ] `pnpm lint` and `pnpm typecheck` pass

#### Manual Verification:
- [ ] "Simulate" dropdown shows period options with plan-gated items
- [ ] Simulation report loads with progressive animation
- [ ] Timeline heatmap shows fire markers at correct timestamps
- [ ] Time-machine scrubber updates execution trace on drag/hover
- [ ] Frequency annotations appear for high-frequency or borderline rules
- [ ] Free users see upgrade prompt when trying to simulate
- [ ] Keyboard navigation works on the time scrubber (arrow keys)

---

## Testing Strategy

Tests are integrated into each phase above. The approach is TDD:
- Write tests alongside or before implementation, not after
- Each phase's success criteria include "all tests pass" as a gate
- Use the `manage-tests` skill (planning mode) when specifying tests for each phase

### Test Pyramid
- **Unit tests** (majority): Service methods, condition evaluation, mode transitions, component rendering
- **Integration tests** (some): Full execution flows, API endpoint chains, migration backfill verification
- **Manual tests**: UI interactions, animation quality, responsive layout, accessibility

## Performance Considerations

- **Shadow executions increase execution volume**: Shadow-mode rules still poll providers and evaluate conditions. Monitor rate limit usage per org — shadow runs should count toward `maxExecutionsPerDay`.
- **conditionData storage**: JSONB column adds ~0.5-2KB per execution. With 100 executions/day, this is negligible. Monitor growth.
- **Simulation queries**: Historical replay queries scan executions by ruleId + date range. The existing `idx_executions_rule_id` index covers this. For large execution volumes, consider adding a composite index on `(ruleId, startedAt)`.
- **Confidence counter**: `shadowSuccessCount` is incremented per execution. Under high concurrency, use `SET shadow_success_count = shadow_success_count + 1` (SQL-level increment, not read-modify-write) as already specified.

## Migration Notes

### Schema Migration (Phase 1)
- **Backfill**: `enabled=true` -> `mode='live'`, `enabled=false` -> `mode='disabled'`
- **Breaking change**: `enabled` column removed. All code must use `mode` checks.
- **Index update**: `idx_rules_org_enabled` replaced with `idx_rules_org_mode`
- **Backward compat**: Keep `POST /api/rules/:id/toggle` working during transition (maps to setMode toggle between live/disabled)

### Data Accumulation (Phase 1 -> Phase 3)
- Phase 1 starts storing `conditionData` on every execution
- Phase 3's historical replay only works for executions created after Phase 1 deploys
- The simulate endpoint should show a notice: "Historical data available from [deploy date]"

## References

- Review findings: `.context/issue-23-reviews.md`
- GitHub issue: #23 "Simulation mode -- dry-run and test rules before deploying"
- Rules schema: `packages/db/src/schema/rules.ts`
- Executions schema: `packages/db/src/schema/executions.ts`
- ExecutorService: `apps/api/src/modules/engine/executor.service.ts`
- ConditionService: `apps/api/src/modules/engine/condition.service.ts`
- Test endpoint: `apps/api/src/modules/rules/rules.controller.ts:78-148`
- Rule detail page: `apps/web/src/app/(dashboard)/rules/[id]/page.tsx`
- Badge component: `apps/web/src/components/ui/badge.tsx`
- HealthScoreGauge: `apps/web/src/components/pr-health/health-score-gauge.tsx`
- StatCard: `apps/web/src/components/dashboard/stat-card.tsx`
- Plan limits: `packages/shared/src/constants/limits.ts`
- UX inspiration: Linear (triage queue), Blaze (premium data display), Datadog (historical evaluation), Stripe (test mode), Vercel (preview deployments)
