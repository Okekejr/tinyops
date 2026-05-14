## AI Context Summary

- **Purpose**: Implement simulation mode (shadow execution, explainability, confidence meter) for TinyOps rules engine
- **Use When**: Building any phase of issue #23 — simulation, shadow mode, explainability, or historical replay
- **Key Components**: ExecutorService, worker-main.ts, RulesService, ExecutionsService, ConditionService, BillingService, IntegrationsService, rule detail page, execution logs, Badge, StatCard, HealthScoreGauge
- **Critical Dependencies**: Two-phase Drizzle schema migration (rules.mode, executions.mode, executions.conditionData), existing test endpoint step format, ConditionService.evaluate() returning `{ passed, actualValue }`, worker-main.ts standalone execution engine
- **Common Patterns**: NestJS service/controller DI, Drizzle ORM migrations, framer-motion animations, StaggerList/StaggerItem, terminal-style test panel, plan-tier gating via PLAN_LIMITS
- **Related Files**: `.context/issue-23-reviews.md`, `packages/db/src/schema/rules.ts`, `packages/db/src/schema/executions.ts`, `apps/api/src/modules/engine/executor.service.ts`, `apps/api/src/worker-main.ts`, `apps/api/src/modules/billing/billing.service.ts`, `apps/api/src/modules/integrations/integrations.service.ts`, `apps/web/src/app/(dashboard)/rules/[id]/page.tsx`

# Simulation Mode Implementation Plan

## Skills To Be Used

- **manage-tests**: Use when implementing test files in Phases 1-3

## Overview

Simulation mode lets users preview what a rule *would do* before enabling it in production. Three reviews (business, UX, consumer) converged on a phased approach: ship explainability and shadow mode first (highest value, lowest cost), then build confidence/go-live UX, then historical replay with the "time machine" scrubber.

The existing `ExecutorService` already separates condition evaluation from action execution at `executor.service.ts:77-88` vs `executor.service.ts:106-120`, making a shadow fork architecturally clean. The `ConditionService.evaluate()` already returns `{ passed, actualValue }` — the explainability data is there, just not surfaced richly enough.

**Critical**: There are **two execution paths** in production — the NestJS `ExecutorService` (used by the test endpoint and SchedulerService) and the **standalone BullMQ worker** at `worker-main.ts` (lines 129-238) which has its own complete inline execution engine. Both must be updated for shadow mode.

## Current State Analysis

### What Exists
- **Test endpoint** (`rules.controller.ts:78-148`): Returns step-by-step trace with `{ label, status, detail }` format. Already captures `result.actualValue` but only as a raw JSON dump in the detail string. **Note: this endpoint executes real actions** — it is NOT a dry-run.
- **ExecutorService** (`executor.service.ts:47-138`): Clean separation — condition evaluation at line 77, action execution at line 106. Shadow mode = skip everything after line 88.
- **Standalone worker** (`worker-main.ts:129-238`): Independent BullMQ worker with its own `evaluateCondition()` (line 36), `resolveTemplates()` (line 77), and inline action execution. Checks `!rule.enabled` at line 137. Queries `eq(rules.enabled, true)` at line 104 during startup registration.
- **ConditionService** (`condition.service.ts:6-19`): Returns `ConditionResult { passed: boolean, actualValue: unknown }`. Supports 11 operators.
- **Rules schema** (`rules.ts:15-48`): Has `enabled: boolean` but no `mode` field. Toggle endpoint at `rules.controller.ts:73-76` flips the boolean.
- **Executions schema** (`executions.ts:15-40`): Stores `conditionResult: boolean` and `actionResult: jsonb` but NOT the raw condition values that were evaluated.
- **Badge component** (`badge.tsx:1-34`): 5 variants (default, success, warning, danger, accent). No shadow/purple variant.
- **Plan tiers** (`limits.ts:1-6`): free/pro/team/business with `maxRules`, `maxExecutionsPerDay`, `integrations`, `minPollIntervalMin`.
- **Rule detail page** (`rules/[id]/page.tsx:1-574`): Shows test panel with terminal-style output, execution history with expandable rows, enable/disable toggle.

### All `enabled` References (must all be updated)
- `apps/api/src/worker-main.ts:104` — `eq(rules.enabled, true)` in `registerAllRulesFromDb()`
- `apps/api/src/worker-main.ts:137` — `!rule.enabled` guard in job processor
- `apps/api/src/modules/billing/billing.service.ts:163` — `eq(rules.enabled, true)` in `handleSubscriptionDeleted()`
- `apps/api/src/modules/billing/billing.service.ts:169` — `set({ enabled: false })` for excess rule disabling
- `apps/api/src/modules/integrations/integrations.service.ts:94` — `eq(rules.enabled, true)` in dependent rules check for provider disconnect
- `apps/api/src/modules/rules/rules.service.ts:133` — `if (existing.enabled)` in `update()` scheduler re-registration
- `apps/api/src/modules/rules/rules.service.ts:207` — `set({ enabled: !existing.enabled })` in `toggle()`
- `apps/api/src/modules/engine/executor.service.ts:53` — `!actualRule.enabled` guard
- `apps/web/src/app/(dashboard)/rules/page.tsx` — lines 136, 137, 173, 188, 260, 266
- `apps/web/src/app/(dashboard)/rules/[id]/page.tsx:173` — `setEnabled(r.enabled)`

### Key Discoveries
- `executor.service.ts:53` — `if (!actualRule || !actualRule.enabled) return;` is the guard. Shadow mode needs a third path.
- `worker-main.ts:137` — `if (!rule || !rule.enabled)` is an **independent** guard that bypasses ExecutorService entirely. This worker has its own complete execution engine and is the actual production execution path.
- `condition.service.ts:18` — `return { passed, actualValue: value }` — this is the key data for explainability.
- `billing.service.ts:163-169` — subscription downgrade disables excess rules. Must use `mode` instead of `enabled`.
- `integrations.service.ts:94` — provider disconnect checks for dependent enabled rules. Must use `mode` instead.
- `rules.service.ts:133` — `update()` method checks `existing.enabled` for scheduler re-registration. Must use `mode`.

## What We're NOT Doing

- **Historical replay** — requires data infrastructure that doesn't exist (no stored condition values). Deferred to Phase 3 after data accumulates.
- **False positive detection** — undefined scope, risky to promise. Replaced with user-guided review (frequency annotations).
- **Timeline visualization with time-machine scrubber** — depends on historical data. Deferred to Phase 3.
- **ML-based analysis** — out of scope entirely.
- **Email/push notifications for shadow runs** — out of scope for initial release.
- **Making the test endpoint a dry-run** — the existing `POST /api/rules/:id/test` executes real actions by design. This behavior is preserved; shadow mode is the path for non-executing evaluation.

## Implementation Approach

Three phases aligned with the three-review consensus:

1. **Phase 1 — Explainability + Shadow Schema** (~5 days): Two-step schema migration, enhanced test endpoint with structured explainability, shadow mode execution path in BOTH ExecutorService AND worker-main.ts, three-state rule control UI.
2. **Phase 2 — Shadow Dashboard + Confidence** (~5 days): Shadow execution logging with purple badges, confidence meter, go-live nudge, simulation summary panel.
3. **Phase 3 — Historical Replay + Timeline** (~7 days, future): Simulation API with period selection, timeline heatmap, time-machine scrubber. Gated to Pro+.

---

## Phase 1: Explainability + Shadow Mode Foundation

### Overview
Add `mode` column to rules and executions tables via a safe two-step migration. Enhance the test endpoint to return structured explainability data. Build the shadow execution path in BOTH ExecutorService and worker-main.ts. Replace the enable/disable toggle with a three-state segmented control. Update all `enabled` references across billing, integrations, and rules services.

### Implementation

#### 1. Schema Migration — Two-Step Approach (Safe Rollback)

The migration is split into two steps to allow safe rollback. Step A is deployed first; Step B follows after the new code is confirmed stable.

**Step A — Additive migration (non-breaking):**

**File**: `packages/db/src/schema/rules.ts`
**Changes**: Add `mode` and `shadowSuccessCount` columns alongside existing `enabled`.

```ts
// KEEP enabled for now (removed in Step B):
enabled: boolean('enabled').default(true),
// ADD:
mode: varchar('mode', { length: 10 }).notNull().default('live'),
shadowSuccessCount: integer('shadow_success_count').default(0),
```

**File**: `packages/db/src/schema/executions.ts`
**Changes**: Add `mode` and `conditionData` columns.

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
- Add new index: `idx_rules_org_mode` on `(orgId, mode)` WHERE `mode != 'disabled'`
- **DO NOT drop `enabled` column yet** — keep it as a deprecated dual-write field

**New code dual-writes both fields**: When `setMode()` is called, it sets both `mode` AND `enabled` (where `enabled = mode !== 'disabled'`). This means the old code path works if a rollback is needed.

**Step B — Cleanup migration (after stable deploy, separate PR):**
- Drop `enabled` column from rules
- Drop `idx_rules_org_enabled` index
- Remove dual-write logic from `setMode()`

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
**Changes**: Refactor `test()` method (lines 78-148) to return structured step data with actual values, thresholds, and operator comparisons instead of plain text. **The test endpoint continues to execute real actions** — this is by design and documented in the response.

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
    executed: true; // always true for test endpoint — it runs real actions
  };
}
```

Key changes to `test()`:
- Line 94: Add `type: 'condition_fetch'` to fetch step
- Lines 103-109: Split into structured `conditionDetail` object with `check`, `operator`, `expectedValue` (from `conditionConfig.value`), `actualValue` (from `result.actualValue`), and `passed`.
- Lines 128-141: Add `actionDetail` with `provider`, `method`, summary, and `executed: true`.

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
    conditionData: conditionData,
  });
  return;
}
```

**After the condition block closes (after line 88), BEFORE action execution**, check for shadow mode. This placement catches BOTH conditioned and unconditioned rules. **Important**: extract provider/method from `actionConfig` directly here — do NOT reference `actionProvider`/`actionMethod`/`resolvedParams` which are computed later (after line 90):
```ts
// Shadow mode gate — placed AFTER condition block, BEFORE action execution
if (actualRule.mode === 'shadow') {
  const shadowActionProvider = (actualRule.actionConfig as { provider: string }).provider;
  const shadowActionMethod = (actualRule.actionConfig as { method: string }).method;

  await this.executionsService.complete(execution.id, 'success', {
    conditionResult: true,
    conditionData: conditionData,
    actionResult: {
      shadow: true,
      wouldExecute: {
        provider: shadowActionProvider,
        method: shadowActionMethod,
      },
    },
  });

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
  conditionData: conditionData,
  actionResult,
});
```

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

#### 5. Worker-Main.ts — Shadow Execution Path (CRITICAL)

**File**: `apps/api/src/worker-main.ts`
**Changes**: This is the standalone BullMQ worker that runs the actual production execution path. It has its own inline execution engine (lines 129-238) that completely bypasses `ExecutorService`. ALL shadow mode logic must be duplicated here.

**At line 6** — add `sql` to imports:
```ts
// Before:
import { eq, and, isNull, lt } from 'drizzle-orm';

// After:
import { eq, and, isNull, lt, sql } from 'drizzle-orm';
```

**At line 104** — update `registerAllRulesFromDb()`:
```ts
// Before:
const enabledRules = await db.select().from(rules).where(eq(rules.enabled, true));

// After (dual-read during Step A):
const activeRules = await db.select().from(rules).where(
  sql`${rules.mode} != 'disabled'`
);
```

**At line 137** — update the job processor guard:
```ts
// Before:
if (!rule || !rule.enabled) {

// After:
if (!rule || rule.mode === 'disabled') {
```

**After line 188 (condition block close), BEFORE action execution at line 190** — add shadow mode gate:
```ts
// Shadow mode: condition passed, record what would happen, skip action
if (rule.mode === 'shadow') {
  const actionConfig = rule.actionConfig as { provider: string; method: string; params: Record<string, unknown> };

  await db.update(executions).set({
    status: 'success',
    conditionResult: conditionPassed,
    conditionData: conditionData,
    actionResult: {
      shadow: true,
      wouldExecute: {
        provider: actionConfig.provider,
        method: actionConfig.method,
      },
    },
    completedAt: new Date(),
    durationMs: Date.now() - startTime,
  }).where(and(eq(executions.id, execution.id), isNull(executions.completedAt)));

  await db.update(rules).set({
    lastRunAt: new Date(),
    lastStatus: 'success',
    runCount: (rule.runCount ?? 0) + 1,
    shadowSuccessCount: sql`shadow_success_count + 1`,
  }).where(eq(rules.id, rule.id));

  logger.info({ ruleId, executionId: execution.id }, 'Shadow execution — action skipped');
  return;
}
```

**At line 142** — pass `mode` to execution insert:
```ts
const [execution] = await db.insert(executions).values({
  orgId: rule.orgId,
  ruleId: rule.id,
  status: 'running',
  mode: rule.mode === 'shadow' ? 'shadow' : 'live',
}).returning();
```

**At lines 172, 206** — store `conditionData` in skipped and success paths:
```ts
conditionData: conditionData, // add to both .set() calls
```

#### 6. RulesService — Mode Management

**File**: `apps/api/src/modules/rules/rules.service.ts`
**Changes**: Replace `toggle()` with `setMode()`. Update ALL `enabled` references to `mode`.

Replace `toggle()` at lines 201-229:
```ts
async setMode(id: string, orgId: string, mode: RuleMode) {
  const existing = await this.findByIdAndOrg(id, orgId);
  if (!existing) throw new NotFoundException('Rule not found');

  const db = getDb();
  const updates: Record<string, unknown> = {
    mode,
    enabled: mode !== 'disabled', // dual-write for Step A backward compat
    updatedAt: new Date(),
  };

  if (mode === 'shadow') {
    updates.shadowSuccessCount = 0;
  }

  const [updated] = await db
    .update(rules)
    .set(updates)
    .where(and(eq(rules.id, id), eq(rules.orgId, orgId)))
    .returning();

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

**Update `update()` at line 133** — replace `enabled` check:
```ts
// Before:
if (existing.enabled) {

// After:
if (existing.mode !== 'disabled') {
```

Keep backward-compat `toggle()` that calls `setMode`:
```ts
async toggle(id: string, orgId: string) {
  const existing = await this.findByIdAndOrg(id, orgId);
  if (!existing) throw new NotFoundException('Rule not found');
  const newMode = existing.mode === 'disabled' ? 'live' : 'disabled';
  return this.setMode(id, orgId, newMode as RuleMode);
}
```

#### 7. BillingService — Update `enabled` References

**File**: `apps/api/src/modules/billing/billing.service.ts`
**Changes**: Update `handleSubscriptionDeleted()` at lines 162-171.

```ts
// Before (line 163):
.where(and(eq(rules.orgId, org.id), eq(rules.enabled, true)))

// After:
.where(and(eq(rules.orgId, org.id), sql`${rules.mode} != 'disabled'`))

// Before (line 169):
await db.update(rules).set({ enabled: false, updatedAt: new Date() }).where(eq(rules.id, rule.id));

// After (dual-write for Step A):
await db.update(rules).set({ mode: 'disabled', enabled: false, updatedAt: new Date() }).where(eq(rules.id, rule.id));
```

#### 8. IntegrationsService — Update `enabled` References

**File**: `apps/api/src/modules/integrations/integrations.service.ts`
**Changes**: Update dependent rules query at line 94 AND the disable action at line 106.

```ts
// Before (line 94):
eq(rules.enabled, true),

// After:
sql`${rules.mode} != 'disabled'`,
```

```ts
// Before (line 106 — disabling dependent rules when provider is disconnected):
set({ enabled: false, updatedAt: new Date() })

// After (dual-write for Step A):
set({ mode: 'disabled', enabled: false, updatedAt: new Date() })
```

#### 9. Rules Controller — New State Endpoint

**File**: `apps/api/src/modules/rules/rules.controller.ts`
**Changes**: Add `state` endpoint alongside existing `toggle`.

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

Keep `POST /api/rules/:id/toggle` working (calls `setMode` internally) for backward compatibility.

#### 10. ExecutionsService Update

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
  conditionData?: unknown;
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
      conditionData: data.conditionData,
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

#### 11. Frontend — Badge Shadow Variant + Design Token

**File**: `apps/web/src/components/ui/badge.tsx`
**Changes**: Add `shadow` variant. Use bg+text only (no border) to match existing badge consistency.

```ts
type BadgeVariant = 'default' | 'success' | 'warning' | 'danger' | 'accent' | 'shadow';

const variants: Record<BadgeVariant, string> = {
  default: 'bg-surface-tertiary text-content-secondary',
  success: 'bg-success/10 text-success',
  warning: 'bg-warning/10 text-warning',
  danger: 'bg-danger/10 text-danger',
  accent: 'bg-accent/10 text-accent',
  shadow: 'bg-purple-500/10 text-purple-300',
};
```

Note: Uses `text-purple-300` instead of `text-purple-400` for better WCAG AA contrast on dark backgrounds.

**File**: `apps/web/tailwind.config.ts`
**Changes**: Add `--shadow` CSS variable for theming.

```ts
simulation: 'rgb(var(--simulation) / <alpha-value>)',
```

With CSS variable `--simulation: 168 85 247` (purple-500). Named `--simulation` (not `--shadow`) to avoid collision with Tailwind's `shadow-*` utilities. This makes the simulation color themeable alongside `--accent`, `--danger`, etc.

#### 12. Frontend — RuleStateControl Component

**File**: `apps/web/src/components/rules/rule-state-control.tsx` (NEW)
**Purpose**: Three-state segmented control (Off / Shadow / Live) replacing the binary toggle.

Key design requirements from UX review:
- Single animated background pill that slides between segments (not per-button conditional div)
- `role="radiogroup"` with arrow key navigation (WCAG compliance)
- `disabled` state with opacity reduction and pointer-events-none
- `focus-visible` ring on each segment
- Respects `prefers-reduced-motion`

```tsx
'use client';

import { motion, useReducedMotion } from 'framer-motion';
import { useCallback } from 'react';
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

const pillColors: Record<RuleMode, string> = {
  disabled: 'bg-surface-tertiary',
  shadow: 'bg-purple-500/15',
  live: 'bg-success/15',
};

const textColors: Record<RuleMode, string> = {
  disabled: 'text-content-primary',
  shadow: 'text-purple-300',
  live: 'text-success',
};

export function RuleStateControl({ mode, onChange, disabled }: RuleStateControlProps) {
  const reducedMotion = useReducedMotion();
  const currentIndex = modes.findIndex((m) => m.value === mode);

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if (disabled) return;
      let nextIndex = currentIndex;
      if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
        nextIndex = Math.min(currentIndex + 1, modes.length - 1);
        e.preventDefault();
      } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
        nextIndex = Math.max(currentIndex - 1, 0);
        e.preventDefault();
      }
      if (nextIndex !== currentIndex) onChange(modes[nextIndex].value);
    },
    [currentIndex, disabled, onChange],
  );

  return (
    <div
      className={cn(
        'relative flex rounded-lg border border-edge',
        disabled && 'opacity-40 pointer-events-none',
      )}
      role="radiogroup"
      aria-label="Rule mode"
      onKeyDown={handleKeyDown}
    >
      {/* Animated sliding pill */}
      <motion.div
        className={cn('absolute inset-y-0.5 rounded-md', pillColors[mode])}
        style={{ width: `${100 / modes.length}%` }}
        animate={{ x: `${currentIndex * 100}%` }}
        transition={
          reducedMotion
            ? { duration: 0 }
            : { type: 'spring', stiffness: 400, damping: 28 }
        }
      />

      {modes.map((m, i) => (
        <button
          key={m.value}
          role="radio"
          aria-checked={mode === m.value}
          tabIndex={mode === m.value ? 0 : -1}
          disabled={disabled}
          onClick={() => onChange(m.value)}
          className={cn(
            'relative z-10 flex-1 px-3 py-1.5 text-xs font-medium transition-colors',
            'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50 focus-visible:ring-inset',
            mode === m.value ? textColors[m.value] : 'text-content-tertiary hover:text-content-secondary',
          )}
        >
          {m.label}
        </button>
      ))}
    </div>
  );
}
```

#### 13. Frontend — Enhanced Test Panel with Condition Comparison Component

**File**: `apps/web/src/app/(dashboard)/rules/[id]/page.tsx`
**Changes**: Update the test result rendering (lines 288-339) to use structured `conditionDetail` for rich display.

For `conditionDetail` steps, render a visual comparison component:

```tsx
{step.conditionDetail && (
  <div className="mt-2 rounded-lg bg-surface-primary border border-edge px-3 py-2.5">
    <div className="flex items-center justify-between mb-1.5">
      <code className="text-2xs font-mono text-content-tertiary">
        {step.conditionDetail.check}
      </code>
      <Badge variant={step.conditionDetail.passed ? 'success' : 'default'}>
        {step.conditionDetail.passed ? 'Passed' : 'Failed'}
      </Badge>
    </div>
    <div className="flex items-baseline gap-2">
      <span className={cn(
        'text-lg font-mono font-semibold',
        step.conditionDetail.passed ? 'text-success' : 'text-content-primary',
      )}>
        {formatConditionValue(step.conditionDetail.actualValue)}
      </span>
      <span className="text-xs text-content-tertiary">
        {operatorLabels[step.conditionDetail.operator] ?? step.conditionDetail.operator}
      </span>
      <span className="text-sm font-mono text-content-secondary">
        {formatConditionValue(step.conditionDetail.expectedValue)}
      </span>
    </div>
  </div>
)}
```

For `actionDetail` steps, show what was executed:
```tsx
{step.actionDetail && (
  <p className="text-2xs text-content-tertiary mt-0.5">
    {step.actionDetail.summary}
  </p>
)}
```

Keep the terminal-style header (three dots, monospace label). The structured data enriches the content within the existing chrome.

#### 14. Frontend — Rule Detail Page Updates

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
- Update `handleToggle` to become `handleModeChange` with confirmation dialogs:
  ```tsx
  const handleModeChange = async (newMode: RuleMode) => {
    // Show confirmation for shadow mode entry
    if (newMode === 'shadow') {
      setShowShadowConfirm(true);
      setPendingMode(newMode);
      return;
    }
    // Show confirmation for going live (higher stakes)
    if (newMode === 'live' && rule.mode === 'shadow') {
      setShowGoLiveConfirm(true);
      setPendingMode(newMode);
      return;
    }
    await applyModeChange(newMode);
  };
  ```
- **Confirmation dialog for shadow mode**: "Enable Shadow Mode?" / "Your rule will evaluate on schedule but won't execute actions. Shadow runs count toward your daily execution limit." For webhook-triggered rules, append: "This rule will evaluate next time the webhook fires. You can trigger a test event from your provider to see results sooner."
- **Confirmation dialog for going live** (from shadow): "Go Live?" / "Based on shadow data, this rule fires ~X times/day. Going live will execute real actions (Slack messages, GitHub issues, etc.)." Buttons: "Keep Monitoring" (ghost) | "Go Live" (success).
- **Revert-to-shadow feedback**: When a live rule is switched back to shadow, show inline toast: "Rule returned to shadow mode. No more actions will execute. Confidence meter has been reset." (The `setMode('shadow')` already resets `shadowSuccessCount = 0`.)
- In execution history (lines 412-538): show shadow badge on shadow executions, show "Would have" prefix on shadow action results.

#### 15. Frontend — Rules List Page Updates

**File**: `apps/web/src/app/(dashboard)/rules/page.tsx`
**Changes**:
- Update status dot (line 266): purple for shadow, green for live, gray for disabled.
- Add shadow badge next to rule name for shadow-mode rules.
- Update dropdown menu (lines 136-138): replace enable/disable with mode options (Off / Shadow / Live).
- Update opacity rule (line 260): only dim disabled rules, not shadow.
- Add summary chip in page header: "X rules in shadow mode" if any exist.

#### 16. Frontend — Logs Page Updates

**File**: `apps/web/src/app/(dashboard)/logs/page.tsx`
**Changes**:
- Default view shows live executions only. Add a "Show shadow runs" toggle (not a filter pill — shadow is a mode, not a status).
- Shadow executions show `SHADOW` badge in purple, with `border-l-2 border-purple-500/30` left accent.
- In expanded details: show `conditionData` when available.
- For shadow executions, show "Would have executed: [provider.method]" instead of action result.

#### 17. API Client Updates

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
- **ExecutorService**: Test shadow mode for rules WITHOUT conditions — action still skipped
- **ExecutorService**: Test disabled mode — returns immediately, no execution created
- **ExecutorService**: Test live mode — condition + action both execute (existing behavior preserved)
- **RulesService.setMode()**: Test transition from disabled->shadow registers scheduler, shadow->disabled removes scheduler, shadow->live preserves scheduler
- **RulesService.setMode()**: Test dual-write sets both `mode` and `enabled` fields
- **RulesService.update()**: Test scheduler re-registration uses `mode !== 'disabled'` check
- **RulesController.setState()**: Test validation rejects invalid mode values
- **RulesController.test()**: Test enhanced response includes `conditionDetail` with actualValue, expectedValue, operator
- **BillingService.handleSubscriptionDeleted()**: Test downgrade disables excess rules using `mode: 'disabled'`

#### Integration Tests:
- Full shadow execution flow via worker-main.ts: create rule in shadow mode, trigger BullMQ job, verify execution recorded with `mode: 'shadow'` and no actual action calls
- Full shadow execution flow via ExecutorService: same test through the NestJS path
- Mode transitions: create rule -> set shadow -> set live -> set disabled, verify scheduler state at each step
- Migration: verify backfill correctly maps `enabled=true` -> `mode='live'` and `enabled=false` -> `mode='disabled'`
- Worker startup: verify `registerAllRulesFromDb()` registers shadow + live rules, skips disabled
- Billing downgrade: verify excess rules set to `mode: 'disabled'` on subscription cancellation

### Success Criteria

#### Automated Verification:
- [ ] `pnpm db:generate` produces valid migration
- [ ] `pnpm db:migrate` applies without errors
- [ ] All unit tests pass
- [ ] All integration tests pass
- [ ] `pnpm lint` passes across all packages
- [ ] `pnpm typecheck` passes (no type errors from enabled->mode transition)
- [ ] grep for `rules.enabled` in `apps/api/src/` returns only dual-write SET operations (no code READS `enabled` — all reads use `mode`)

#### Manual Verification:
- [ ] Rule detail page shows three-state control (Off/Shadow/Live) instead of toggle
- [ ] Three-state control is keyboard-navigable (arrow keys move between segments)
- [ ] Clicking "Shadow" shows confirmation dialog mentioning execution quota impact
- [ ] Shadow-mode rule evaluates conditions but does NOT send Slack messages / create GitHub issues
- [ ] Shadow executions appear in logs with purple SHADOW badge
- [ ] Test Run shows structured explainability: actual value vs threshold with visual comparison
- [ ] Switching from shadow to live shows confirmation with expected frequency
- [ ] Existing rules migrated correctly (enabled rules are "Live", disabled are "Off")
- [ ] Rules list page shows purple dot and "Shadow" badge for shadow-mode rules
- [ ] Logs page defaults to live-only, with toggle to show shadow runs

---

## Phase 2: Shadow Dashboard + Confidence Meter + Go-Live

### Overview
Build the shadow confidence experience: a confidence meter that fills as shadow runs succeed, a simulation summary panel with stats, and a go-live nudge that appears when the rule has proven itself. Track total evaluation count alongside success count to detect stalled rules.

### Implementation

#### 1. Schema Addition — Shadow Evaluation Counter

**File**: `packages/db/src/schema/rules.ts`
**Changes**: Add `shadowEvaluationCount` to track total evaluations (not just successes).

```ts
shadowEvaluationCount: integer('shadow_evaluation_count').default(0),
```

This enables the UI to show "Evaluated 47 times, triggered 3 times" which helps users distinguish "the rule is running but not matching" from "the rule is broken."

Update ExecutorService and worker-main.ts shadow paths: increment `shadowEvaluationCount` on EVERY shadow execution (both condition-pass and condition-skip), and `shadowSuccessCount` only when condition passes.

#### 2. Confidence API Endpoint

**File**: `apps/api/src/modules/rules/rules.controller.ts`
**Changes**: Add `GET /api/rules/:id/confidence` endpoint.

```ts
@Get(':id/confidence')
async getConfidence(@Req() req: AuthenticatedRequest, @Param('id') id: string) {
  const rule = await this.rulesService.findByIdAndOrg(id, req.user.orgId);
  if (!rule) throw new NotFoundException('Rule not found');

  const org = await this.organizationsService.findById(req.user.orgId);
  const plan = (org?.plan ?? 'free') as PlanType;

  // Higher tiers = fewer required runs (more sophisticated users need less hand-holding)
  const requiredRuns = plan === 'team' || plan === 'business' ? 3 : plan === 'pro' ? 5 : 10;

  const shadowStats = await this.executionsService.getShadowStats(id);

  return {
    mode: rule.mode,
    successCount: rule.shadowSuccessCount ?? 0,
    evaluationCount: rule.shadowEvaluationCount ?? 0,
    requiredRuns,
    totalShadowRuns: shadowStats.total,
    failedRuns: shadowStats.failed,
    lastShadowRun: shadowStats.lastRun,
    readyToGoLive: (rule.shadowSuccessCount ?? 0) >= requiredRuns,
  };
}
```

Note: `requiredRuns` is hardcoded per plan tier (free=10, pro=5, team/business=3) — higher tiers need fewer runs. Per-rule configuration deferred to a future iteration.

#### 3. Shadow Execution Stats Query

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

#### 4. Shadow Log Endpoint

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

#### 5. ConfidenceMeter Component

**File**: `apps/web/src/components/rules/confidence-meter.tsx` (NEW)
**Purpose**: Progress ring showing shadow run progress toward go-live readiness. Reuses the `HealthScoreGauge` SVG pattern with purple stroke.

Props:
- `successCount: number`
- `evaluationCount: number`
- `requiredRuns: number`
- `lastShadowRun: string | null`
- `readyToGoLive: boolean`
- `onGoLive: () => void`

Design:
- Use `md` size (80px) gauge for visibility, not `sm` (48px)
- Purple stroke progress ring
- `{successCount}/{requiredRuns}` inside the ring
- Below the ring: status text and evaluation context
  - At 0 progress with evaluations > 0: "Evaluated {N} times, condition hasn't matched yet"
  - At 0 progress with evaluations = 0: "Waiting for first evaluation..." (pulsing track animation)
  - In progress: "{X} more successful runs needed"
  - Complete: "Ready to go live"
- `lastShadowRun` shows "Last run: {formatTimeAgo}" or "Waiting for first evaluation..."
- "Go Live" button (success variant) appears when `readyToGoLive` is true, placed below the meter as full-width action
- Spring animation on button appearance, respects `useReducedMotion()`
- **Stalled rule nudge**: if `evaluationCount > requiredRuns * 3` and `successCount < requiredRuns`, show: "Your condition may be too restrictive. It's been evaluated {N} times but only matched {M} times."
- ARIA: `role="progressbar"` with `aria-valuenow={successCount}`, `aria-valuemin={0}`, `aria-valuemax={requiredRuns}`, `aria-label="Shadow confidence: {successCount} of {requiredRuns} successful runs"`

#### 6. SimulationSummary Panel

**File**: `apps/web/src/components/rules/simulation-summary.tsx` (NEW)
**Purpose**: Grid of stat cards showing shadow mode performance.

Renders on rule detail page between header and YAML definition when `mode === 'shadow'`:
- Responsive grid: `grid-cols-2 md:grid-cols-4` (4 columns on desktop, 2 on mobile)
- StatCards:
  - "Shadow Runs" — total count
  - "Success Rate" — percentage (hide "Avg Interval" until >= 3 data points)
  - "Evaluations" — total evaluations including skipped
  - "Since" — time since shadow mode was activated
- Below the stat grid, render the `ConfidenceMeter` in its own card with subtle purple border accent.
- Show plan tier threshold: "0 of 10 runs required (Free plan)" / "0 of 5 (Pro)" / "0 of 3 (Team)"

#### 7. Rule Detail Page — Shadow Panel Integration

**File**: `apps/web/src/app/(dashboard)/rules/[id]/page.tsx`
**Changes**: Insert `SimulationSummary` between the header and stats grid when rule is in shadow mode.

- Fetch confidence data: `useEffect` that calls `GET /api/rules/${ruleId}/confidence` when `mode === 'shadow'`. Auto-refresh every 30 seconds.
- Show the panel with a fade-in animation.
- When "Go Live" is clicked: show confirmation dialog (already specified in Phase 1 Section 14).

#### 8. Shadow Execution Detail in Logs

**File**: `apps/web/src/app/(dashboard)/rules/[id]/page.tsx`
**Changes**: In the execution list, differentiate shadow executions.

For shadow executions:
- Show `Eye` icon (Lucide) instead of the standard status icon
- Purple `SHADOW` badge instead of success/failure badge
- Left border accent: `border-l-2 border-purple-500/30`
- In expanded detail: show "Would have executed: [provider.method]" with `conditionData` values
- Show "Simulated — not actually sent" in purple text for the action section

#### 9. Empty State for Shadow Mode

**File**: `apps/web/src/components/rules/shadow-empty-state.tsx` (NEW)
**Purpose**: Shown when a rule enters shadow mode with no shadow executions yet.

Content:
- Eye icon (muted purple) with pulse animation
- "Shadow mode is active"
- "This rule will evaluate on its normal schedule but won't execute actions. Shadow results will appear here."
- Note: "Shadow evaluations count toward your daily execution limit."

#### 10. Shadow Discovery — New Rule Banner

**File**: `apps/web/src/app/(dashboard)/rules/[id]/page.tsx`
**Changes**: Show a one-time contextual hint for newly created rules.

When a rule has `runCount === 0` and `mode === 'live'`, show a dismissible banner:
- "Tip: Use Shadow mode to verify this rule works correctly before it executes real actions."
- "Try Shadow" button (ghost, purple text) that calls `handleModeChange('shadow')`
- Dismiss with X button, stores dismissal in localStorage per rule

### Tests (write alongside implementation -- TDD)

#### Unit Tests:
- **ExecutionsService.getShadowStats()**: Returns correct totals, failed counts, and lastRun
- **RulesController.getConfidence()**: Returns correct requiredRuns per plan tier (free=10, pro=5, team/business=3)
- **RulesController.getConfidence()**: Returns `readyToGoLive: true` when `shadowSuccessCount >= requiredRuns`
- **RulesController.getConfidence()**: Returns `evaluationCount` alongside `successCount`
- **ConfidenceMeter component**: Renders progress ring at correct fill, shows stalled-rule nudge when evaluation count is high but success count is low
- **ConfidenceMeter component**: Has correct ARIA progressbar attributes

#### Integration Tests:
- Shadow confidence flow: create rule, set shadow mode, execute 3 times (condition passes), verify `shadowSuccessCount` and `shadowEvaluationCount` both increment
- Shadow stall detection: create rule, set shadow mode, execute 10 times (condition fails), verify `evaluationCount: 10, successCount: 0`
- Go-live transition: shadow rule with 3+ successful runs, call `setMode('live')`, verify first live execution triggers actual action

### Success Criteria

#### Automated Verification:
- [ ] All new unit tests pass
- [ ] All new integration tests pass
- [ ] `pnpm lint` passes
- [ ] `pnpm typecheck` passes

#### Manual Verification:
- [ ] Shadow mode rule shows simulation summary panel with responsive stat cards
- [ ] Confidence meter fills as shadow executions succeed (purple ring, 80px)
- [ ] Confidence meter shows "Waiting for first evaluation..." with pulsing track at 0 evaluations
- [ ] Confidence meter shows stalled nudge when many evaluations but few matches
- [ ] "Go Live" button appears when threshold reached
- [ ] Shadow executions in logs have distinct purple styling
- [ ] Empty state appears when entering shadow mode with no prior shadow runs
- [ ] New rule banner suggests trying shadow mode
- [ ] Plan tier threshold shown explicitly: "0 of 10 runs required (Free plan)"
- [ ] Screen reader correctly announces confidence progress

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
**Purpose**: Horizontal heatmap with vertical markers where the rule would have fired.

Features:
- SVG-based timeline (reuse HealthSparkline pattern)
- Vertical fire markers at timestamps with framer-motion stagger animation (100ms per marker)
- Threshold line (dashed, warning color) for condition-based rules
- Day labels on X axis
- Hover tooltips showing timestamp and condition values

#### 4. TimeScrubber Component (The Unique Touch)

**File**: `apps/web/src/components/rules/time-scrubber.tsx` (NEW)
**Purpose**: Interactive cursor overlay on timeline.

Features:
- Mouse tracking with `requestAnimationFrame` throttling for smooth performance
- Touch support: `onTouchMove` handler with same cursor logic (not desktop-only)
- Vertical cursor line follows pointer position
- Timestamp tooltip at cursor
- `onTimestampChange` callback updates the execution trace below (debounced to 100ms — see Nice-to-Have #12 for dual-concern separation between cursor visuals at rAF and trace data at 100ms)
- Uses `AnimatePresence mode="wait"` for smooth trace transitions (150ms fade)
- Keyboard: arrow keys move cursor, snapping to nearest data point
- `aria-live="polite"` on trace container for screen reader announcements
- Respects `prefers-reduced-motion`

#### 5. Simulation Report Page/Panel

**File**: `apps/web/src/app/(dashboard)/rules/[id]/page.tsx`
**Changes**: Add "Simulate" dropdown button (replacing "Test Run"). Show inline simulation results.

Entry point: dropdown button with options:
- "Run now" (existing test behavior)
- "Last 7 days" (Pro+) — shows "(N evaluations available)" inline
- "Last 14 days" (Pro+)
- "Last 30 days" (Team+)
- Free users see disabled options with "Upgrade to Pro" hint

Results panel:
1. Summary stat cards (reuse StatCard): fires count, period, avg interval, condition pass rate
2. SimulationTimeline with TimeScrubber
3. Expandable execution traces (reuse StaggerList pattern)

Loading state: ScanReveal-style progressive animation

#### 6. Frequency Annotations (replaces "false positive detection")

Simple frequency annotations (not automated judgment):
- "This rule fires 12 times/day — is that expected?" (if > 10/day)
- "This fired 3 times within 1 hour" (if burst detected)
- "Value was borderline: $51 vs $50 threshold" (if within 5% of threshold)

### Tests (write alongside implementation -- TDD)

#### Unit Tests:
- **Simulate endpoint**: Returns correct `wouldHaveFired` count from historical conditionData
- **Simulate endpoint**: Respects plan tier day limits (free=0, pro=7, team=30, business=90)
- **Simulate endpoint**: Correctly re-evaluates current condition config against historical data
- **Frequency annotations**: Detects burst patterns (>3 fires in 1 hour)
- **Frequency annotations**: Detects borderline values (within 5% of threshold)

#### Integration Tests:
- Full simulation flow: create rule, generate 7 days of executions with conditionData, run simulation, verify report matches expected fire count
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
- [ ] Time-machine scrubber works with both mouse and touch
- [ ] Frequency annotations appear for high-frequency or borderline rules
- [ ] Free users see upgrade prompt when trying to simulate
- [ ] Keyboard navigation works on the time scrubber (arrow keys, snap to data points)

---

## Testing Strategy

Tests are integrated into each phase above. The approach is TDD:
- Write tests alongside or before implementation, not after
- Each phase's success criteria include "all tests pass" as a gate
- Use the `manage-tests` skill (planning mode) when specifying tests for each phase

### Test Pyramid
- **Unit tests** (majority): Service methods, condition evaluation, mode transitions, component rendering
- **Integration tests** (some): Full execution flows (both ExecutorService AND worker-main.ts paths), API endpoint chains, migration backfill verification
- **Manual tests**: UI interactions, animation quality, responsive layout, accessibility

## Performance Considerations

- **Shadow executions increase execution volume**: Shadow-mode rules still poll providers and evaluate conditions. Shadow runs count toward `maxExecutionsPerDay` implicitly (the existing `getUsage()` query at `billing.service.ts:89` counts all executions with no mode filter). The UI must communicate this to users (Phase 1 confirmation dialog).
- **conditionData storage**: JSONB column adds ~0.5-2KB per execution. With 100 executions/day, this is negligible. Monitor growth.
- **Simulation queries**: Historical replay queries scan executions by ruleId + date range. The existing `idx_executions_rule_id` index covers this. For large execution volumes, consider adding a composite index on `(ruleId, startedAt)`.
- **Confidence counter**: `shadowSuccessCount` is incremented per execution using SQL-level `shadow_success_count + 1` (not read-modify-write). Safe under concurrent shadow executions.

## Migration Notes

### Two-Step Schema Migration (Phase 1)

**Step A (deployed with Phase 1 code):**
- Add `mode` varchar column to rules (default 'live')
- Add `shadow_success_count` integer to rules (default 0)
- Add `mode` varchar column to executions (default 'live')
- Add `condition_data` jsonb column to executions
- Backfill: `UPDATE rules SET mode = CASE WHEN enabled THEN 'live' ELSE 'disabled' END`
- Add `idx_rules_org_mode` index
- **Keep `enabled` column** — all code dual-writes both fields

**Step B (separate PR after Step A is stable in production, ~1 week later):**
- Drop `enabled` column from rules
- Drop `idx_rules_org_enabled` index
- Remove dual-write logic from code
- This is safe because Step A's code never reads `enabled` — it only writes it for backward compat

### Data Accumulation (Phase 1 -> Phase 3)
- Phase 1 starts storing `conditionData` on every execution
- Phase 3's historical replay only works for executions created after Phase 1 deploys
- The simulate endpoint should show a notice: "Historical data available from [deploy date]"

## Nice-to-Have Enhancements

These items were surfaced across two review loops (senior, consumer, UX) and validated. They are not blockers — the plan is implementable without them — but each elevates the feature from "solid" to "premium." Implement opportunistically during or after the relevant phase.

### Phase 1 Enhancements

#### 1. Haptic Pill Snap on RuleStateControl

When the sliding pill lands on a new segment, add a subtle scale pulse on the destination label text:

```tsx
<motion.span
  key={mode}
  initial={{ scale: 1 }}
  animate={{ scale: [1, 1.04, 1] }}
  transition={{ duration: 0.15, ease: 'easeOut' }}
>
  {m.label}
</motion.span>
```

This creates tactile "click into place" feedback. Linear does this with status transitions. Respect `useReducedMotion()`.

#### 2. Progressive Disclosure on Explainability Panel

Instead of showing the full condition comparison (check name, actual value, operator, threshold) immediately, start collapsed with just the verdict:

```
✓ Condition passed                    [Expand ▾]
```

On expand, reveal the comparison component with actual vs threshold. Most users only care about pass/fail; power users want the math. Keeps the test panel compact by default.

#### 3. Shadow Mode Ambient Glow

When viewing a rule detail page in shadow mode, add a very subtle purple ambient glow to the page container:

```tsx
className={cn(
  'max-w-3xl mx-auto',
  rule.mode === 'shadow' && 'shadow-[0_0_40px_rgb(168_85_247/0.04)]',
)}
```

Creates an immersive "observation mode" atmosphere without being distracting. Remove when rule transitions to live or off.

#### 4. Reusable ConfirmDialog Component

The plan introduces two new confirmation dialogs (shadow entry, go-live) alongside the existing delete confirmation. Extract a shared `ConfirmDialog` component to ensure consistent premium treatment:

**File**: `apps/web/src/components/ui/confirm-dialog.tsx` (NEW)

```tsx
interface ConfirmDialogProps {
  open: boolean;
  onClose: () => void;
  onConfirm: () => void;
  title: string;
  description: string;
  confirmLabel: string;
  confirmVariant?: 'primary' | 'danger' | 'success';
  cancelLabel?: string;
}
```

Design:
- Backdrop blur (`bg-black/60 backdrop-blur-sm`, matching existing delete modal)
- `AnimatePresence` with `initial={{ opacity: 0, scale: 0.95 }}` entrance
- Focus trap (Tab cycles within the modal, Escape dismisses)
- Buttons: cancel (ghost) | confirm (variant-colored)
- Refactor existing delete confirm to use this component

#### 5. Keyboard Shortcut for Mode Cycling

Power users benefit from keyboard-driven workflows. Add `Shift+M` on the rule detail page to cycle through modes (Off → Shadow → Live → Off):

```tsx
useEffect(() => {
  const handler = (e: KeyboardEvent) => {
    if (e.shiftKey && e.key === 'M') {
      const next = modes[(currentIndex + 1) % modes.length];
      handleModeChange(next.value);
    }
  };
  window.addEventListener('keydown', handler);
  return () => window.removeEventListener('keydown', handler);
}, [currentIndex]);
```

Show a subtle tooltip on hover over the RuleStateControl: "Shift+M to cycle modes"

### Phase 2 Enhancements

#### 6. ConfidenceMeter Pulsing Track at Zero

When `evaluationCount === 0` (waiting for first evaluation), the track circle should pulse to indicate the system is actively monitoring:

```tsx
// Track circle at 0 evaluations:
<motion.circle
  cx={dim / 2} cy={dim / 2} r={radius}
  fill="none" stroke={trackColor} strokeWidth={stroke}
  animate={evaluationCount === 0 ? { opacity: [0.3, 0.6, 0.3] } : { opacity: 1 }}
  transition={
    evaluationCount === 0
      ? { duration: 2, repeat: Infinity, ease: 'easeInOut' }
      : { duration: 0.3 }
  }
/>
```

With `useReducedMotion()`: static `opacity: 0.5`, no animation.

#### 7. Go-Live Celebration Moment

When `readyToGoLive` transitions to true (confidence threshold met), create a satisfying "level up" moment:

1. Purple gauge ring completes fill with overshoot spring (`stiffness: 300, damping: 15`)
2. Ring color cross-fades from purple to success green over 400ms
3. Ring pulses outward briefly (`scale: [1, 1.08, 1]` over 300ms)
4. Status text updates to "Your rule is ready for production"
5. "Go Live" button slides up into view

When the user actually clicks "Go Live" and confirms:
1. Success green flash on the entire simulation panel
2. Panel fades out as the rule transitions to live mode

This transforms shadow-to-live from a settings toggle into an achievement. No competitor offers this.

#### 8. Real-Time Shadow Activity Pulse on Rules List

When a shadow-mode rule evaluates in the background, show a brief pulse animation on its status dot in the rules list page:

```tsx
// On the purple dot for shadow-mode rules:
<motion.div
  className="h-2 w-2 rounded-full bg-purple-400"
  animate={recentShadowRun ? { scale: [1, 1.6, 1], opacity: [1, 0.5, 1] } : {}}
  transition={{ duration: 0.6, ease: 'easeOut' }}
/>
```

This gives the visceral feeling of "this rule is alive and monitoring" without needing to navigate to the detail page. Poll the rules list endpoint every 30 seconds (already the existing logs refresh interval) and compare `lastRunAt` timestamps.

#### 9. Shadow Mode "Report Card" on Go-Live

When a user transitions from Shadow to Live (after confirmation), briefly show a summary card before the simulation panel fades out:

```
┌──────────────────────────────────────────┐
│  Shadow Report                           │
│  14 shadow runs · 12 would have fired    │
│  Avg 2.1 fires/day · All within params   │
│  ──────────────────────────────────────── │
│  Going live now...                  ✓    │
└──────────────────────────────────────────┘
```

This creates a moment of confidence right at the decision point — the user sees proof their rule works before it starts executing for real. Display for 2-3 seconds before auto-dismissing.

#### 10. Dashboard-Level Shadow Activity Awareness

The main dashboard shows aggregate execution stats. If shadow executions are included in the totals, they could mislead users ("50 executions today!" when 45 were shadow).

Option A: Exclude shadow from dashboard totals, add a separate "Shadow Activity" mini-card showing active shadow rules count and total shadow evaluations.

Option B: Include shadow in totals but show a breakdown tooltip: "50 total (5 live, 45 shadow)".

Option A is cleaner for the dashboard's purpose (showing real operational activity).

#### 11. In-App Notification Badge for Shadow Activity

When a user returns to TinyOps after shadow evaluations have occurred since their last visit, show a subtle notification indicator on the Rules nav item:

```tsx
// In the sidebar/nav:
<span className="relative">
  Rules
  {unseenShadowRuns > 0 && (
    <span className="absolute -top-1 -right-2 h-2 w-2 rounded-full bg-purple-400" />
  )}
</span>
```

Track "last seen" timestamp in localStorage. Compare against latest shadow execution timestamp from the API. This answers the question "is my shadow rule doing anything?" without requiring the user to navigate to the rule.

### Phase 3 Enhancements

#### 12. TimeScrubber Dual-Concern Debounce

Separate cursor visual tracking from data updates for smooth performance:

- **Cursor position**: `requestAnimationFrame` loop, CSS transform only, no React re-render. The vertical line and timestamp tooltip follow the pointer at 60fps.
- **Trace data update**: 100ms debounce on the `onTimestampChange` callback. This triggers the React state update and re-render of the execution trace below.

```tsx
const cursorRef = useRef<HTMLDivElement>(null);
const pendingTimestamp = useRef<number>(0);

const handlePointerMove = useCallback((e: PointerEvent) => {
  // Immediate: move cursor via ref (no re-render)
  const x = getPositionFromEvent(e);
  if (cursorRef.current) {
    cursorRef.current.style.transform = `translateX(${x}px)`;
  }

  // Debounced: update trace data
  pendingTimestamp.current = getTimestampAtPosition(x, timeRange);
  debouncedUpdateTrace(pendingTimestamp.current);
}, [timeRange]);
```

This prevents the janky feel of re-rendering a complex execution trace on every mouse move.

#### 13. Proactive Composite Index for Simulation Queries

Add a composite index `(ruleId, startedAt)` on the executions table in the Phase 1 Step A migration, even though it's not needed until Phase 3. This is cheap to add upfront and prevents a future migration:

```sql
CREATE INDEX idx_executions_rule_started ON executions (rule_id, started_at);
```

The existing `idx_executions_rule_id` is sufficient for Phase 1-2 queries, but Phase 3's historical replay scans by `(ruleId, startedAt)` range and will benefit from this composite index on larger datasets.

## References

- Review findings: `.context/issue-23-reviews.md`
- GitHub issue: #23 "Simulation mode -- dry-run and test rules before deploying"
- Standalone worker: `apps/api/src/worker-main.ts`
- Rules schema: `packages/db/src/schema/rules.ts`
- Executions schema: `packages/db/src/schema/executions.ts`
- ExecutorService: `apps/api/src/modules/engine/executor.service.ts`
- ConditionService: `apps/api/src/modules/engine/condition.service.ts`
- Test endpoint: `apps/api/src/modules/rules/rules.controller.ts:78-148`
- BillingService: `apps/api/src/modules/billing/billing.service.ts`
- IntegrationsService: `apps/api/src/modules/integrations/integrations.service.ts`
- Rule detail page: `apps/web/src/app/(dashboard)/rules/[id]/page.tsx`
- Badge component: `apps/web/src/components/ui/badge.tsx`
- HealthScoreGauge: `apps/web/src/components/pr-health/health-score-gauge.tsx`
- StatCard: `apps/web/src/components/dashboard/stat-card.tsx`
- Plan limits: `packages/shared/src/constants/limits.ts`
- UX inspiration: Linear (triage queue), Blaze (premium data display), Datadog (historical evaluation), Stripe (test mode), Vercel (preview deployments)
