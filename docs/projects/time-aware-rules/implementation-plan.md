## AI Context Summary

- **Purpose**: Add time-aware rule evaluation with business hours configuration, freeze windows, and schedule guards to the TinyOps rule engine
- **Use When**: Implementing issue #29 — time-based conditions, freeze window management, and business hours configuration
- **Key Components**: ExecutorService, worker-main.ts, ConditionService, business_hours table, freeze_windows table, SchedulesPage, TimeConstraintsEditor, ActiveFreezeBanner, TimeAwarenessIndicator
- **Critical Dependencies**: Drizzle ORM (PostgreSQL), date-fns-tz for timezone handling, existing rule engine pipeline (dual: ExecutorService + worker-main.ts), Framer Motion for UI animations
- **Common Patterns**: JSONB config columns, REST API endpoints via api-client.ts, pill-button presets, 3-step rule wizard, cascade deletes on orgId
- **Related Files**: `apps/api/src/modules/engine/executor.service.ts`, `apps/api/src/worker-main.ts`, `packages/db/src/schema/rules.ts`, `packages/shared/src/types/rule.ts`, `packages/shared/src/validation/rule-schema.ts`, `apps/api/src/modules/rules/rule-parser.service.ts`, `apps/web/src/components/rule-builder/condition-editor.tsx`, `apps/web/src/components/dashboard/sidebar.tsx`

# Time-Aware Rules Implementation Plan

**Issue**: #29 — Time-aware rules: business hours, freeze windows, and schedules

## Skills To Be Used

- **manage-tests**: Use when implementing test files in Phases 1-4 to ensure tests follow established standards

## Overview

Add time awareness to TinyOps rules so they understand context — what's acceptable at 2 PM on Tuesday should behave differently at 11 PM on Friday. This is implemented as a **schedule guard** layer that sits before condition evaluation in the executor pipeline, keeping it cleanly separated from the existing provider/check/operator condition model.

Three review processes (Business, Consumer, UX) informed this plan. Key consensus:
1. **Don't build the full scope** — phase it aggressively, validate demand
2. **Time is a constraint, not a condition** — toggle switches, not provider dropdowns
3. **Timezone is the prerequisite** — nothing works without it
4. **Templates drive adoption** — "Friday Deploy Guard" out of the box
5. **Ambient visibility** — users must see freeze state at a glance

## Current State Analysis

### Rule Engine Pipeline (Dual Execution Paths)

**CRITICAL**: The codebase has two separate execution paths for rules:

1. **`ExecutorService`** (`apps/api/src/modules/engine/executor.service.ts:49-173`) — a NestJS injectable class used for webhook-triggered rules and test runs in the API process.
2. **`worker-main.ts`** (`apps/api/src/worker-main.ts:129-283`) — a standalone BullMQ worker that is the **production execution path** for all cron/poll-triggered rules. This worker has its own inline execution logic and does NOT import or use `ExecutorService`. It is the Docker production entrypoint (`Dockerfile.worker`).

Both paths must receive schedule guard evaluation. There is also a dormant `rule-executor.worker.ts` that correctly delegates to `ExecutorService` but is never imported in production. Previous plans have recommended migrating `worker-main.ts` to use this delegation pattern.

The **insertion point for time guards** in `ExecutorService` is around line 65-66 (after execution record creation, before `executionGuardService.execute()`). For `worker-main.ts`, the guard must be added after the rule is fetched (line ~136) and before condition evaluation (line ~178).

### Key Discoveries
- **Dual pipeline**: `worker-main.ts` is the production worker — any engine change MUST be applied to both paths or rules will silently skip the guard in production
- `ConditionConfig` is a single object (`packages/shared/src/types/rule.ts:20-27`) — time cannot be another condition without breaking this model
- `conditionConfig` is a nullable JSONB column on the rules table (`packages/db/src/schema/rules.ts:35`) — a separate `scheduleGuard` JSONB column is the cleanest approach
- The organizations table (`packages/db/src/schema/organizations.ts:4-16`) has NO settings/config column — timezone needs a new column or table
- Execution status already supports `'skipped'` (`packages/shared/src/types/execution.ts:1`) — time-skipped executions fit naturally
- The `executions.conditionData` JSONB field (`packages/db/src/schema/executions.ts:27`) can store time-skip reasoning
- **Zod schema** (`packages/shared/src/validation/rule-schema.ts`) uses `z.object()` which silently strips unknown keys — `schedule_guard` MUST be added to the schema or it will be dropped during parsing
- **Rule parser** is `apps/api/src/modules/rules/rule-parser.service.ts` (NOT `yaml-parser.service.ts` which does not exist) — uses `js-yaml` + Zod validation
- `StoredRule` interface (`executor.service.ts:11-20`) must be extended with `scheduleGuard` field
- `RulesService.create()` (`rules.service.ts:27-40`) and `update()` (lines 117-131) explicitly list inserted fields — `scheduleGuard` must be added to both
- `serializeRule()` helper (`rules.service.ts:83-104`) re-generates YAML but has no `schedule_guard` handling — must be updated or round-tripped rules lose their guard
- Sidebar nav is now organized into **sections** (`apps/web/src/components/dashboard/sidebar.tsx:35-64`): Home, Protection, Tools, Settings. "Schedules" fits in the Tools section alongside "All Rules" and "Activity"
- Pill-button preset UI pattern at `trigger-picker.tsx:96-109` (data arrays at lines 28-36) — reusable for duration selectors and day pickers
- `Badge` component has `warning` variant (`apps/web/src/components/ui/badge.tsx`) — suitable for freeze indicators

## What We're NOT Doing

- **`time_since_last` operator** — requires cross-rule state, breaks stateless execution model (separate issue)
- **Multiple composed conditions** — `conditionConfig` stays a single object; time is a separate guard layer
- **Timeline calendar view** — complex UI, wait for demand (Phase 4 / future)
- **Per-rule timezone overrides** — org-level timezone only in Phase 1-3
- **Recurring freeze windows with full rrule support** — simple day-of-week recurrence only
- **Rule templates** — "Friday Deploy Guard" etc. deferred to Phase 4 after core is stable
- **Per-rule freeze behavior settings** (pause/shadow/ignore) — future enhancement

## Implementation Approach

Time awareness is implemented as a **guard layer** in the executor pipeline, separate from the existing condition system. This preserves the clean provider/check/operator model and treats time as a filter ("should this rule run right now?") rather than a data comparison ("is the time greater than X?").

```
Trigger → [SCHEDULE GUARD] → Condition → Action
                ↓ (if blocked)
          execution.status = 'skipped'
          execution.conditionData = { timeSkipReason: "..." }
```

---

## Phase 1: Foundation — Timezone, Business Hours & Schedule Guard Engine

### Overview
Establish the database foundation (business hours table, timezone on orgs, schedule guard on rules) and the backend evaluation logic. No UI yet — this phase makes the engine time-aware.

### Implementation

#### 1. Add timezone column to organizations
**File**: `packages/db/src/schema/organizations.ts`
**Changes**: Add `timezone` varchar column with default `'UTC'`

```typescript
timezone: varchar('timezone', { length: 64 }).notNull().default('UTC'),
```

**File**: `packages/shared/src/types/user.ts`
**Changes**: Add `timezone: string` to the `Organization` interface

#### 2. Create business_hours table
**File**: `packages/db/src/schema/business-hours.ts` (new)
**Changes**: New Drizzle table definition

```typescript
import { pgTable, uuid, jsonb, timestamp, boolean, index } from 'drizzle-orm/pg-core';
import { organizations } from './organizations';

export const businessHours = pgTable(
  'business_hours',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: uuid('org_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull()
      .unique(),
    schedule: jsonb('schedule').notNull(),
    isEnabled: boolean('is_enabled').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow(),
  },
  (table) => [
    index('idx_business_hours_org').on(table.orgId),
  ],
);
```

Schedule JSONB structure (typed in shared):
```typescript
export interface BusinessHoursSchedule {
  [day: string]: {  // 'monday' | 'tuesday' | ... | 'sunday'
    enabled: boolean;
    start: string;   // 'HH:mm' format, e.g. '09:00'
    end: string;     // 'HH:mm' format, e.g. '17:00'
  };
}
```

**File**: `packages/db/src/schema/index.ts`
**Changes**: Export the new table

#### 3. Add scheduleGuard column to rules
**File**: `packages/db/src/schema/rules.ts`
**Changes**: Add `scheduleGuard` nullable JSONB column

```typescript
scheduleGuard: jsonb('schedule_guard'),
```

**File**: `packages/shared/src/types/rule.ts`
**Changes**: Add ScheduleGuard types

```typescript
export interface ScheduleGuard {
  duringBusinessHours?: boolean;
  excludeFreezeWindows?: boolean;
  daysOfWeek?: number[];  // 0=Sun, 1=Mon, ..., 6=Sat
}
```

Add `scheduleGuard?: ScheduleGuard` to the `Rule` interface.

#### 4. Generate and review migration
**Command**: `cd packages/db && npx drizzle-kit generate`
**Output**: New SQL migration file in `packages/db/src/migrations/`
**Review**: Verify the migration adds timezone to organizations, creates business_hours table, adds schedule_guard to rules

#### 5. Create BusinessHoursService
**File**: `apps/api/src/modules/schedules/business-hours.service.ts` (new)
**Changes**: CRUD service for business hours

Key methods:
- `getByOrgId(orgId: string): Promise<BusinessHours | null>`
- `upsert(orgId: string, schedule: BusinessHoursSchedule): Promise<BusinessHours>`
- `isCurrentlyBusinessHours(orgId: string): Promise<boolean>` — evaluates schedule against current time in org timezone

#### 6. Create ScheduleGuardService
**File**: `apps/api/src/modules/engine/schedule-guard.service.ts` (new)
**Changes**: Evaluates whether a rule should execute based on time context

```typescript
export interface ScheduleGuardResult {
  allowed: boolean;
  reason?: string;  // e.g. "Outside business hours (evaluated at 11:32 PM EST, business hours are 9:00 AM - 5:00 PM Mon-Fri)"
}

@Injectable()
export class ScheduleGuardService {
  async evaluate(
    rule: StoredRule,
    orgId: string,
  ): Promise<ScheduleGuardResult>
}
```

Logic (evaluation order matters for user-facing reason messages):
1. If `rule.scheduleGuard` is null/undefined → `{ allowed: true }`
2. If `excludeFreezeWindows: true` → check FreezeWindowService.isCurrentlyFrozen() (Phase 2, stub returns `false` for now). **Freeze windows are checked FIRST** so the reason message says "freeze active" rather than "outside business hours" when both apply — freeze is the more actionable context.
3. If `duringBusinessHours: true` → check BusinessHoursService.isCurrentlyBusinessHours()
4. If `daysOfWeek` set → check current day in org timezone against allowed days
5. All constraints must pass (AND logic) — return on FIRST failure
6. Return detailed `reason` string when blocked

**Known limitation (Phase 1)**: Business hours are cached in-process with 60-second TTL (simple `Map` with expiry). This means updates take up to 60 seconds to take effect. In multi-instance deployments, each worker has its own cache. This is acceptable for MVP — a Redis-backed cache can replace this if needed later. The save UI should note: "Changes may take up to a minute to apply to running rules."

#### 7. Update StoredRule interface
**File**: `apps/api/src/modules/engine/executor.service.ts`
**Changes**: Add `scheduleGuard` to the `StoredRule` interface (lines 11-20)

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
  scheduleGuard?: ScheduleGuard | null;  // NEW
}
```

#### 8. Integrate ScheduleGuard into ExecutorService
**File**: `apps/api/src/modules/engine/executor.service.ts`
**Changes**: Add schedule guard check after execution record creation (~line 65), before `executionGuardService.execute()`

```typescript
if (rule.scheduleGuard) {
  const guardResult = await this.scheduleGuardService.evaluate(rule, rule.orgId);
  if (!guardResult.allowed) {
    await this.executionsService.complete(execution.id, 'skipped', {
      conditionData: { timeSkipReason: guardResult.reason },
      conditionResult: false,
    });
    return;
  }
}
```

This ensures:
- Time-skipped executions are recorded with detailed reason
- Existing condition evaluation is untouched
- The guard runs before any provider data is fetched (no wasted API calls)

#### 9. Integrate ScheduleGuard into worker-main.ts (CRITICAL)
**File**: `apps/api/src/worker-main.ts`
**Changes**: Add schedule guard evaluation to the standalone production worker

The worker at lines 129-283 has its own inline execution logic. Add schedule guard check after the rule is fetched (~line 136) and before condition evaluation (~line 178).

Extract the schedule guard evaluation into a **shared pure function** in `packages/shared/src/utils/schedule-guard.ts` so both `ExecutorService` and `worker-main.ts` can use the same logic without NestJS DI:

```typescript
// packages/shared/src/utils/schedule-guard.ts
export function evaluateScheduleGuard(
  guard: ScheduleGuard,
  businessHours: BusinessHoursSchedule | null,
  orgTimezone: string,
  now: Date,
  activeFreezeWindow?: { name: string; endsAt: Date } | null,
): ScheduleGuardResult
```

In `worker-main.ts`, call this function with data fetched directly from the DB (business hours and freeze window queries). The `ExecutorService` version wraps this same function via the NestJS service layer.

This avoids duplicating business logic while respecting the dual-pipeline architecture.

**worker-main.ts imports**: Update the import line (~line 5) to include new tables:
```typescript
import { getDb, rules, executions, integrations, webhookDeliveries, businessHours, organizations } from '@tinyops/db';
// Phase 2 adds: freezeWindows
```

#### 10. Add schedule_guard to Zod rule schema (CRITICAL)
**File**: `packages/shared/src/validation/rule-schema.ts`
**Changes**: Add `schedule_guard` field to `ruleSchema`. Without this, Zod's default strip mode silently drops the field during parsing.

```typescript
const scheduleGuardSchema = z.object({
  during_business_hours: z.boolean().optional(),
  exclude_freeze_windows: z.boolean().optional(),
  days_of_week: z.array(z.number().min(0).max(6)).optional(),
}).optional();

export const ruleSchema = z.object({
  name: z.string().min(1).max(255),
  description: z.string().optional(),
  schedule_guard: scheduleGuardSchema,  // NEW
  trigger: triggerSchema,
  condition: conditionSchema.optional(),
  action: actionSchema,
});
```

**File**: `packages/shared/src/types/rule.ts`
**Changes**: Add `scheduleGuard` to `RuleInput` type (derived from Zod schema output) so the parsed data can flow through to `RulesService.create()`.

#### 11. Update RuleParserService for schedule_guard
**File**: `apps/api/src/modules/rules/rule-parser.service.ts`
**Changes**: The parser at line 35 runs `ruleSchema.safeParse()`. With the Zod schema updated (step 10), the field will now be preserved in the parse output. Map the snake_case `schedule_guard` from YAML to camelCase `scheduleGuard` in the parsed result.

Example YAML:
```yaml
name: vercel-cost-guard
schedule_guard:
  during_business_hours: true
  days_of_week: [1, 2, 3, 4, 5]
trigger:
  type: schedule
  cron: '0 * * * *'
condition:
  provider: vercel
  check: billing.current_cost
  operator: gt
  value: 50
action:
  provider: slack
  method: send_message
  params:
    channel: '#alerts'
    text: 'Cost alert: {{condition.result}}'
```

#### 12. Add scheduleGuard to rule CRUD persistence (CRITICAL)
**File**: `apps/api/src/modules/rules/rules.service.ts`
**Changes**: 

1. **`create()` method** (lines 27-40): Add `scheduleGuard` to the `db.insert(rules).values({...})` call
2. **`update()` method** (lines 117-131): Add `scheduleGuard` to the `db.update(rules).set({...})` call
3. **`serializeRule()` helper** (lines 83-104): Add `schedule_guard` section when re-generating YAML so round-tripped rules preserve their guard configuration
4. **`activatePack()` method** (line ~315-328): Has its own `db.insert(rules).values({...})` that does NOT delegate to `create()`. Add `scheduleGuard` here too, even though pack rules are unlikely to have schedule guards in the short term — prevents silent data loss if they ever do

**File**: `apps/api/src/modules/rules/rules.controller.ts`
**Changes**: Include `scheduleGuard` in rule response serialization

#### 13. Create SchedulesModule and wire DI
**File**: `apps/api/src/modules/schedules/schedules.module.ts` (new)
**Changes**: NestJS module registering BusinessHoursService and controller. Export `BusinessHoursService` so other modules can import it.

**File**: `apps/api/src/modules/engine/engine.module.ts`
**Changes**: 
1. Import `SchedulesModule` (for `BusinessHoursService` dependency)
2. Add `ScheduleGuardService` to `providers` and `exports`
3. Inject `ScheduleGuardService` into `ExecutorService` constructor

**File**: `apps/api/src/app.module.ts`
**Changes**: Import `SchedulesModule` so its controller routes are registered

**File**: `apps/api/src/modules/schedules/schedules.controller.ts` (new)
**Changes**: REST endpoints for business hours and timezone. Note: no `OrganizationsController` exists in the codebase, so timezone endpoints are placed on the schedules controller.

```
GET    /api/schedules/business-hours          → get org business hours
PUT    /api/schedules/business-hours          → upsert org business hours
GET    /api/schedules/business-hours/status   → is it currently business hours?
GET    /api/schedules/timezone                → get org timezone
PUT    /api/schedules/timezone                → set org timezone
```

#### 14. Install date-fns-tz
**Command**: `pnpm add date-fns-tz --filter api --filter web --filter shared`
**Purpose**: Timezone-aware date operations. Installed in `packages/shared` (for the shared `evaluateScheduleGuard` pure function), `apps/api` (for service layer), and `apps/web` (for timezone display). Note: this project uses **pnpm** (declared in root `package.json`), not npm.

### Tests (write alongside implementation — TDD)

#### Unit Tests
- **evaluateScheduleGuard (shared pure function)**: Test with various combinations:
  - No guard → allowed
  - `excludeFreezeWindows: true` during freeze → blocked with freeze window name in reason (checked FIRST)
  - `duringBusinessHours: true` during hours → allowed
  - `duringBusinessHours: true` outside hours → blocked with reason string including evaluated time and business hours range
  - `daysOfWeek: [1,2,3,4,5]` on Saturday → blocked
  - `daysOfWeek: [1,2,3,4,5]` on Wednesday → allowed
  - Combined: business hours + days → AND logic, returns on FIRST failure
  - Combined: freeze + business hours both fail → reason says "freeze" (priority order)
  - DST transition edge case (mock clock near transition)

- **BusinessHoursService**: Test `isCurrentlyBusinessHours()`:
  - Default schedule (Mon-Fri 9-5)
  - Custom per-day hours (Friday ends at 2 PM)
  - Weekends disabled
  - Timezone conversion (9 AM EST vs UTC)
  - No business hours configured → returns true (permissive default)

- **ExecutorService integration**: Test schedule guard integration:
  - Rule with scheduleGuard blocked → execution status is 'skipped', conditionData has timeSkipReason
  - Rule with scheduleGuard allowed → normal execution proceeds
  - Rule without scheduleGuard → no change in behavior

- **worker-main.ts integration**: Verify schedule guard is evaluated in the production worker:
  - Rule with scheduleGuard blocked → execution skipped in worker path
  - Rule without scheduleGuard → normal execution in worker path

- **Zod schema**: Test `ruleSchema.safeParse()` with schedule_guard:
  - YAML with valid schedule_guard → field preserved in output
  - YAML without schedule_guard → field absent (optional)
  - YAML with invalid schedule_guard (e.g., `days_of_week: [8]`) → validation error

- **RulesService persistence**: Test create/update/serialize:
  - `create()` with scheduleGuard → column populated in DB
  - `update()` with scheduleGuard → column updated in DB
  - `serializeRule()` with scheduleGuard → YAML output includes `schedule_guard` section

#### Integration Tests
- **CRUD endpoints**: Business hours upsert and retrieval
- **Timezone endpoint**: Set and get org timezone
- **End-to-end**: Create rule with scheduleGuard via YAML → trigger execution outside business hours → verify skipped with reason
- **Round-trip**: Create rule via YAML with schedule_guard → serialize back to YAML → verify schedule_guard section preserved

### Success Criteria

#### Automated Verification
- [ ] `npm run build` passes in apps/api and packages/shared
- [ ] `npm run lint` passes across monorepo
- [ ] Migration generates cleanly (`drizzle-kit generate`)
- [ ] All new unit tests pass
- [ ] All new integration tests pass
- [ ] Existing test suite still passes (no regressions)

#### Manual Verification
- [ ] Create a rule with `schedule_guard.during_business_hours: true` via YAML
- [ ] Trigger the rule outside business hours → execution shows as "skipped" in logs with time reason
- [ ] Trigger the rule during business hours → normal execution
- [ ] Set org timezone to non-UTC value → business hours evaluate in correct timezone
- [ ] Verify DST: set timezone to America/New_York, check behavior near transition

---

## Phase 2: Freeze Windows — Backend + CRUD

### Overview
Add freeze window management with one-time and simple recurring windows. Includes the backend service, database table, REST endpoints, and integration with the schedule guard from Phase 1.

### Implementation

#### 1. Create freeze_windows table
**File**: `packages/db/src/schema/freeze-windows.ts` (new)

```typescript
export const freezeWindows = pgTable(
  'freeze_windows',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: uuid('org_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    name: varchar('name', { length: 255 }).notNull(),
    description: text('description'),
    startsAt: timestamp('starts_at', { withTimezone: true }).notNull(),
    endsAt: timestamp('ends_at', { withTimezone: true }).notNull(),
    isRecurring: boolean('is_recurring').notNull().default(false),
    recurrenceRule: jsonb('recurrence_rule'),
    isActive: boolean('is_active').notNull().default(true),
    createdBy: uuid('created_by').references(() => users.id),  // import { users } from './users'
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow(),
  },
  (table) => [
    index('idx_freeze_windows_org').on(table.orgId),
    index('idx_freeze_windows_org_active').on(table.orgId, table.isActive)
      .where(sql`${table.isActive} = true`),
  ],
);
```

Recurrence rule JSONB structure (typed in shared):
```typescript
export interface RecurrenceRule {
  frequency: 'weekly';
  daysOfWeek: number[];  // 0=Sun, ..., 6=Sat
  startTime: string;     // 'HH:mm'
  endTime: string;       // 'HH:mm'
}
```

**File**: `packages/shared/src/types/freeze-window.ts` (new)
```typescript
export type FreezeWindowStatus = 'active' | 'scheduled' | 'expired' | 'ended_early';

export interface FreezeWindow {
  id: string;
  orgId: string;
  name: string;
  description?: string;
  startsAt: Date;
  endsAt: Date;
  isRecurring: boolean;
  recurrenceRule?: RecurrenceRule;
  isActive: boolean;
  createdBy?: string;
  createdAt: Date;
  updatedAt: Date;
  computedStatus?: FreezeWindowStatus;  // derived, not stored
}
```

#### 2. Create FreezeWindowService
**File**: `apps/api/src/modules/schedules/freeze-window.service.ts` (new)

Key methods:
- `create(orgId: string, data: CreateFreezeWindowDto): Promise<FreezeWindow>`
- `findByOrg(orgId: string): Promise<FreezeWindow[]>` — includes computed `computedStatus`
- `findById(id: string): Promise<FreezeWindow | null>`
- `update(id: string, data: UpdateFreezeWindowDto): Promise<FreezeWindow>`
- `delete(id: string): Promise<void>`
- `endEarly(id: string, userId: string): Promise<FreezeWindow>` — sets `endsAt` to now
- `isCurrentlyFrozen(orgId: string): Promise<{ frozen: boolean; activeWindow?: FreezeWindow }>` — checks both one-time (startsAt <= now <= endsAt) and recurring windows
- `quickFreeze(orgId: string, durationMinutes: number, userId: string): Promise<FreezeWindow>` — creates one-time freeze starting now

Computing `computedStatus`:
- If `isActive === false` → `'ended_early'`
- If `endsAt < now` → `'expired'`
- If `startsAt <= now <= endsAt` → `'active'`
- Otherwise → `'scheduled'`

For recurring windows, `isCurrentlyFrozen` evaluates:
1. Get org timezone
2. Get current day-of-week and time in that timezone
3. Check if current day is in `recurrenceRule.daysOfWeek`
4. Check if current time is between `recurrenceRule.startTime` and `recurrenceRule.endTime`
5. Handle overnight spans (e.g., Friday 4 PM → Monday 9 AM spans multiple days)

#### 3. Wire freeze windows into ScheduleGuardService
**File**: `apps/api/src/modules/engine/schedule-guard.service.ts`
**Changes**: Replace the Phase 1 stub for `excludeFreezeWindows` with actual FreezeWindowService call

```typescript
if (guard.excludeFreezeWindows) {
  const { frozen, activeWindow } = await this.freezeWindowService.isCurrentlyFrozen(orgId);
  if (frozen) {
    return {
      allowed: false,
      reason: `Freeze window active: "${activeWindow.name}" (ends ${formatInTimezone(activeWindow.endsAt, orgTimezone)})`,
    };
  }
}
```

#### 4. Add freeze window REST endpoints
**File**: `apps/api/src/modules/schedules/schedules.controller.ts`
**Changes**: Add freeze window CRUD endpoints

```
GET    /api/schedules/freeze-windows           → list org freeze windows
POST   /api/schedules/freeze-windows           → create freeze window
GET    /api/schedules/freeze-windows/:id       → get single freeze window
PUT    /api/schedules/freeze-windows/:id       → update freeze window
DELETE /api/schedules/freeze-windows/:id       → delete freeze window
POST   /api/schedules/freeze-windows/:id/end   → end freeze window early
POST   /api/schedules/freeze-windows/quick     → quick freeze (duration-based)
GET    /api/schedules/freeze-windows/status     → current freeze status for org
```

#### 5. Generate migration
**Command**: `cd packages/db && npx drizzle-kit generate`

#### 6. Add API client methods
**File**: `apps/web/src/lib/api-client.ts`
**Changes**: Add freeze window API methods matching the endpoints above

### Tests (write alongside implementation — TDD)

#### Unit Tests
- **FreezeWindowService**:
  - `isCurrentlyFrozen` with no windows → not frozen
  - `isCurrentlyFrozen` with active one-time window → frozen
  - `isCurrentlyFrozen` with expired window → not frozen
  - `isCurrentlyFrozen` with recurring weekly window, currently in window → frozen
  - `isCurrentlyFrozen` with recurring weekly window, currently outside → not frozen
  - Overnight recurring span (Fri 4PM → Mon 9AM) on Saturday → frozen
  - `quickFreeze` creates window with correct start/end
  - `endEarly` sets endsAt to current time
  - `computedStatus` derivation for all states

- **ScheduleGuardService** (extend Phase 1 tests):
  - `excludeFreezeWindows: true` during freeze → blocked with window name in reason
  - `excludeFreezeWindows: true` outside freeze → allowed
  - Combined: business hours + freeze windows → both must pass

#### Integration Tests
- **CRUD endpoints**: Create, list, update, delete freeze windows
- **Quick freeze**: Create via POST, verify active status
- **End early**: End an active freeze, verify status changes
- **Status endpoint**: Returns current freeze state

### Success Criteria

#### Automated Verification
- [ ] `npm run build` passes
- [ ] Migration generates cleanly
- [ ] All new + existing tests pass
- [ ] Freeze window CRUD endpoints return correct HTTP status codes

#### Manual Verification
- [ ] Create one-time freeze window via API → verify it appears in list
- [ ] Create recurring weekly freeze → verify `isCurrentlyFrozen` returns correct state
- [ ] Quick freeze for 1 hour → verify active status → wait/manually end → verify ended
- [ ] Rule with `excludeFreezeWindows: true` → trigger during freeze → skipped with reason
- [ ] End freeze early → rule starts executing again

---

## Phase 3: Frontend — Schedules Page, Business Hours UI & Freeze Window Management

### Overview
Build the complete frontend: Schedules nav item, business hours configuration (Calendly-style weekly grid), freeze window list with status badges, quick freeze modal, active freeze banner, and the time awareness sidebar indicator.

### Prerequisites (resolve before building components)

1. **Install toast library**: `pnpm add sonner --filter web`. Add `<Toaster />` provider to `apps/web/src/app/(dashboard)/layout.tsx`. The plan references toasts in 5+ places (business hours save, freeze creation, Quick Freeze, errors). No toast infrastructure currently exists in the codebase.
2. **Wizard step strategy**: The time constraints editor (step 10) embeds **within the Condition step** as a collapsible sub-section, not as a new step. The existing 3-step wizard (Trigger, Condition, Action) uses numbered circle indicators that don't support fractional steps. Keeping it as 3 steps avoids UI complexity.
3. **Data fetching for polling**: Use a simple `useInterval` + `apiClient` polling hook consistent with the existing fetch pattern in the codebase. No SWR/React Query is currently installed. A lightweight `usePoll(fn, intervalMs)` hook is sufficient for freeze status and time indicator.

### Implementation

#### 1. Add "Schedules" to sidebar navigation
**File**: `apps/web/src/components/dashboard/sidebar.tsx`
**Changes**: The sidebar now uses a `sections` array (lines 35-64) with groups: Home, Protection, Tools, Settings. Add "Schedules" to the **Tools** section (lines 50-55), after "All Rules":

```typescript
// In the Tools section:
{ label: 'Schedules', href: '/schedules', icon: CalendarClock },
```

Uses `CalendarClock` from `lucide-react`.

#### 2. Create Schedules page layout (stacked sections, not tabs)
**File**: `apps/web/src/app/(dashboard)/schedules/page.tsx` (new)

Single-page layout with **stacked sections** separated by generous spacing (48px), not tabs. Business Hours and Freeze Windows are different objects with different lifecycles — tabs hide one section behind a click. Stacked layout gives the page a "control center" feel.

```
[Page header: "Schedules" + description]

[Business Hours section]
  - Section heading with brief description
  - Weekly grid editor (component below)

--- (48px spacer) ---

[Freeze Windows section]
  - Section heading + "New Freeze Window" + "Quick Freeze" buttons
  - Card list (component below)
```

**Header registration**: Add `'/schedules': 'Schedules'` to the `titles` map in `apps/web/src/components/dashboard/header.tsx`.

**Page description**: "Control when your rules run. Set business hours and freeze windows, and your rules will automatically respect them."

**Empty state (first visit, no config)**: Before any configuration exists, show an illustration and brief explanation: "Tell TinyOps when you're working. Rules with time constraints will automatically pause outside your hours — so deploy alerts don't fire at 3 AM and freeze windows hold during release deployments." With a CTA: "Set up business hours."

#### 3. Shared DayPicker component
**File**: `apps/web/src/components/schedules/day-picker.tsx` (new)

Reusable day-of-week selector used in 3 places (business hours, rule builder, freeze window form):
- Individual day pills: `[Sun] [Mon] [Tue] [Wed] [Thu] [Fri] [Sat]`
- **Shortcut buttons** above pills: "Weekdays" and "Every day" (ghost variant, smaller text)
- Clicking a shortcut selects/deselects the appropriate days
- Uses pill-button styling from trigger-picker pattern
- ARIA: `role="group"` on container, `role="checkbox"` + `aria-checked` on each pill
- Touch targets: `px-4 py-2.5` on mobile (min 44x44pt)

#### 4. Business Hours Editor component
**File**: `apps/web/src/components/schedules/business-hours-editor.tsx` (new)

Calendly-style weekly grid with **presets and batch operations**:

```
Presets: [Standard 9-5] [Extended 8-7] [Custom]    ← one-click setup

Timezone: [America/New_York  v]  (auto-detected, stored on org)
Current time: 2:34 PM EST  ← live, prominent verification

  Monday     [x]  [09:00] — [17:00]   [Copy to weekdays ↓]  ← appears after first day configured
  Tuesday    [x]  [09:00] — [17:00]
  Wednesday  [x]  [09:00] — [17:00]
  Thursday   [x]  [09:00] — [17:00]
  Friday     [x]  [09:00] — [14:00]
  Saturday   [ ]  Off
  Sunday     [ ]  Off

[Save Changes]
```

- **Presets**: "Standard (Mon-Fri 9-5)" and "Extended (Mon-Sat 8-7)" as pill buttons that pre-fill the grid. Covers 80% of users with one click.
- **"Copy to weekdays"**: Ghost-variant button that appears after the first day is configured. Copies that day's times to all weekday rows. Uses `motion.div` with fade-in animation.
- Each row: checkbox toggle + two `<input type="time">` fields with explicit `<label>` elements
- Days toggled off are visually dimmed (`opacity-50`)
- **Validation**: End time must be after start time — inline error below the row
- Timezone selector: searchable dropdown of IANA timezone names
- Auto-detect timezone on first visit via `Intl.DateTimeFormat().resolvedOptions().timeZone`
- **"Current time in your timezone"** display — prominent, not just helper text. Updates every minute.
- Uses existing input styling pattern from condition-editor
- Save button uses `primary` variant, disabled until changes exist
- **Success toast on save**: "Business hours saved. Changes may take up to a minute to apply to running rules."
- **Post-save CTA**: "Your business hours are set. Enable them on your rules to start using them." with link to Rules page
- **Loading state**: 7 shimmer skeleton rows matching the day-row layout during initial fetch (uses existing `Skeleton` component)
- **Error recovery**: If save fails, show error toast and keep form state so user can retry

#### 5. Freeze Window List component
**File**: `apps/web/src/components/schedules/freeze-window-list.tsx` (new)

Card-based list (follows rules page pattern):
- Each card shows: name, status badge, time range (human-readable), description, **affected rule count**, **created by**
- **Scheduled windows** show relative countdown directly on the card: "Starts in 2h 30m" or "Starts Jan 15 at 4:00 PM" — no expansion needed
- **Active windows** show: "Affects N rules" with expandable list of rule names that have `excludeFreezeWindows: true`
- Status badges using existing `Badge` component:
  - `Active` → `variant="warning"` with pulse dot animation
  - `Scheduled` → `variant="accent"`
  - `Expired` → `variant="default"` (gray)
  - `Ended Early` → `variant="default"`
- Active cards have `border-warning/30` highlight
- Dropdown menu per card: Edit, End Early (if active), Delete
- Empty state: centered CalendarOff icon + "No freeze windows yet. Create one to pause rules during sensitive times." + CTA button
- "New Freeze Window" button (top-right) + "Quick Freeze" button (accent outline)
- **Loading state**: Shimmer skeleton cards during fetch

#### 6. Freeze Window Form modal
**File**: `apps/web/src/components/schedules/freeze-window-form.tsx` (new)

Modal dialog for create/edit:
```
Name: [Holiday freeze_________________]
Description: [Optional notes____________]

Type:
  ( ) One-time window
  ( ) Recurring weekly

[One-time fields:]
  Starts: [date picker] [time picker]
  Ends:   [date picker] [time picker]

[Recurring fields:]
  Start: [Friday  v] at [16:00]
  End:   [Monday  v] at [09:00]
  Summary: "Active every Friday 4:00 PM through Monday 9:00 AM EST"
```

- **Recurring windows use start day+time to end day+time** (not days + time range) to make overnight/multi-day spans unambiguous
- Natural language summary shown beneath recurring config for verification
- Uses `DayPicker` component (step 3) for day selection where appropriate
- Date/time inputs use native HTML inputs styled with the existing input class
- **Validation**: end must be after start (one-time), name required, end time must be in the future (prevent creating expired windows)
- **Success toast**: "Freeze window created. Rules that skip during freezes will respect this schedule."
- Note when freeze overlaps business hours: "Rules that only run during business hours will also be paused during this freeze."
- Framer Motion entry animation on modal

#### 7. Quick Freeze Popover (not modal)
**File**: `apps/web/src/components/schedules/quick-freeze-popover.tsx` (new)

**Popover** anchored to the Quick Freeze button — not a full modal. Emergency actions need fewer steps and should keep the dashboard visible.

```
Quick Freeze — pauses ALL rules with freeze constraints
Currently [N] rules will be affected.

[1 hour] [4 hours] [Until tomorrow 9am] [Custom...]

+ Add reason (optional, collapsed by default)

                              [Cancel]  [Activate Freeze]
```

- **Scope is explicit**: "This will pause ALL rules that have 'Skip during freeze windows' enabled. Currently [N] rules will be affected."
- Duration presets as pill buttons (reuse trigger-picker pattern) — 2 clicks to freeze (select duration, click Activate)
- "Custom" expands inline date/time picker
- Reason field **collapsed by default** (shown as "+ Add reason") — not needed to complete the action
- "Activate Freeze" uses `danger` button variant with filled background
- On success: **optimistic UI** — immediately render the freeze banner locally, then toast with "Undo" button for 10 seconds
- If API fails: revert optimistic banner, show error toast

#### 8. Active Freeze Banner
**File**: `apps/web/src/components/schedules/active-freeze-banner.tsx` (new)

Persistent banner below dashboard header when freeze is active:
```
[CalendarOff icon]  Freeze window active: "Holiday freeze" (ends Jan 2, 9:00 AM EST)  [View] [End Early]
```

- Styled: `bg-warning/10 border border-warning/20 text-warning`
- Uses `AnimatePresence` for smooth entry/exit
- **"End Early" confirmation dialog** must show:
  1. How many rules have `excludeFreezeWindows: true` and will resume
  2. Time remaining vs. original end: "Ending 3h 12m early"
  3. Clear warning: "Rules will resume on their next trigger immediately."
  4. Uses `danger` card pattern from settings page
- **Optimistic UI**: After Quick Freeze or End Early, update banner state immediately (don't wait for next poll cycle). Use local override state that gets reconciled with server data.
- Fetches freeze status via `GET /api/schedules/freeze-windows/status` with 60-second polling (SWR/React Query)
- `role="alert"` and `aria-live="assertive"` for screen reader announcement

**File**: `apps/web/src/app/(dashboard)/layout.tsx`
**Changes**: Add `<ActiveFreezeBanner />` below the header in the dashboard layout

#### 9. Time Awareness Indicator in header
**File**: `apps/web/src/components/schedules/time-awareness-indicator.tsx` (new)

Compact chip in the **header bar** (right side), not the sidebar — avoids breaking the sidebar's consistent nav item rhythm. Always visible regardless of current page.

- During business hours: `[green dot] Business hours` (tooltip: "Active until 5:00 PM EST")
- Off hours: `[amber dot] Off hours` (tooltip: "Business hours resume Mon 9:00 AM")
- During freeze: `[red pulse dot] FROZEN 2h 14m` (tooltip: "Holiday freeze — ends Jan 2, 9:00 AM")

- Compact inline chip: `text-2xs`, `rounded-full`, `px-2 py-0.5`
- Pulse animation on freeze dot: `animate-pulse`, respects `prefers-reduced-motion` via `motion-safe:` Tailwind variant
- Polls every 60 seconds (same SWR cache as freeze banner)
- Only renders if org has business hours or freeze windows configured

**File**: `apps/web/src/components/dashboard/header.tsx`
**Changes**: Render `<TimeAwarenessIndicator />` in the header right section

#### 10. Time Constraints section in Rule Builder
**File**: `apps/web/src/components/rule-builder/time-constraints-editor.tsx` (new)

New section between Condition and Action steps in the rule wizard. Toggle-based:

```
Schedule Constraints (optional)
  [toggle] Only run during business hours     [⚠ No business hours configured. Set up →]
  [toggle] Skip during freeze windows
  [toggle] Only on specific days
           [Weekdays] [Every day]
           [Sun] [Mon] [Tue] [Wed] [Thu] [Fri] [Sat]  (pill toggles, shown when enabled)

Preview: "This rule will run Mon-Fri 9am-5pm EST, excluding freeze windows"
```

- **First-time discoverability**: For users who haven't used schedule constraints yet, show the section **expanded** with a brief callout: "New: You can now control when this rule runs." After first use, collapse by default.
- **"No business hours configured" warning**: When the business hours toggle is enabled but no hours are set, show an inline warning with direct link to Schedules page. This prevents the dangerous silent failure where users think they're protected but the permissive default means the constraint does nothing.
- **Redundancy hints**: If business hours already exclude weekends and user also selects weekdays only, show: "Your business hours already exclude weekends, so the days constraint is redundant here."
- Each toggle is independent (AND logic)
- When any toggle is enabled, shows a preview line: "This rule will run Mon-Fri 9am-5pm EST, excluding freeze windows"
- Uses shared `DayPicker` component (step 3) with Weekdays/Every day shortcuts
- **YAML comment hint**: When `schedule_guard` is present in YAML mode, include a comment: `# 0=Sun, 1=Mon, 2=Tue, 3=Wed, 4=Thu, 5=Fri, 6=Sat`

**File**: `apps/web/src/app/(dashboard)/rules/new/page.tsx`
**Changes**: 
- Embed `TimeConstraintsEditor` within the Condition step as a collapsible sub-section (see Prerequisites)
- Add `scheduleGuard` state and include in YAML generation (`buildYaml`)
- Update validation: time constraints are always valid (all optional)

**File**: `apps/web/src/app/(dashboard)/rules/[id]/page.tsx`
**Changes**: Add `TimeConstraintsEditor` to the rule edit view so existing rules can have schedule constraints added/removed through the toggle UI. Include `scheduleGuard` in the edit-mode state and persist via the existing `updateRule` YAML flow. This is critical — users with existing rules are the primary audience for time constraints.

#### 11. Schedule constraint badge on rules list
**File**: `apps/web/src/app/(dashboard)/rules/page.tsx`
**Changes**: Show a clock badge on rules that have a scheduleGuard configured

```typescript
{rule.scheduleGuard && (
  <Badge variant="accent" className="gap-1">
    <Clock className="h-3 w-3" />
    Scheduled
  </Badge>
)}
```

#### 12. Time skip reason in execution detail
**File**: `apps/web/src/app/(dashboard)/logs/page.tsx` (or execution detail component)
**Changes**: Differentiate "skipped by time" from "skipped by condition" — the existing "skipped" status is overloaded.

When execution status is 'skipped':
- If `conditionData.timeSkipReason` exists → show clock icon + "Skipped (schedule)" badge + reason text
- If no `timeSkipReason` → show standard "Skipped (condition)" badge

Display the reason prominently in the row (not just in expanded detail):
```
Status: Skipped (schedule)  [Clock icon]
Reason: Outside business hours (evaluated at 11:32 PM EST, business hours are 9:00 AM - 5:00 PM Mon-Fri)
```

#### 13. Cross-links between Schedules and Rules
**File**: Various
**Changes**:
- After saving business hours (step 4): CTA link to Rules page
- In rule builder time constraints (step 10): "Configure business hours →" link to Schedules page
- In rule detail view: Show "Schedule" section with active constraints + link to Schedules
- In freeze window detail: Show "Affects N rules" with rule names

#### 14. API client additions
**File**: `apps/web/src/lib/api-client.ts`
**Changes**: Add methods for all schedule endpoints (business hours, freeze windows, timezone, status)

### Tests (write alongside implementation — TDD)

#### Unit Tests
- **BusinessHoursEditor**: Renders 7 days, toggles enable/disable, time inputs update state
- **FreezeWindowList**: Renders empty state, renders cards with correct status badges
- **QuickFreezeModal**: Duration presets set correct end time, custom picker works
- **TimeConstraintsEditor**: Toggles update scheduleGuard state, day pills toggle correctly
- **ActiveFreezeBanner**: Renders when frozen, hidden when not, "End Early" triggers confirmation

#### Integration Tests
- **Rule creation flow**: Create rule with schedule constraints → verify YAML includes schedule_guard section
- **Schedules page**: Navigate to /schedules → tabs switch content → business hours save persists

### Success Criteria

#### Automated Verification
- [ ] `npm run build` passes for apps/web
- [ ] `npm run lint` passes
- [ ] All component tests pass
- [ ] Type checking passes (no TypeScript errors)

#### Manual Verification
- [ ] Navigate to Schedules → Business Hours section → configure hours → save → reload → persisted
- [ ] Navigate to Schedules → Freeze Windows section → empty state shows → create window → appears in list
- [ ] Quick Freeze → activate → banner appears in header → end early → banner disappears
- [ ] Create rule → expand schedule constraints → toggle business hours + days → YAML preview shows schedule_guard
- [ ] Trigger rule outside business hours → logs show "Skipped" with time reason
- [ ] Header shows time awareness indicator when business hours are configured
- [ ] Rules list shows clock badge on time-constrained rules
- [ ] Responsive: all new components work on mobile viewport

---

## Phase 4: Polish, Templates & Advanced Features (Future — Demand-Driven)

### Overview
This phase is intentionally deferred until user demand validates it. Items here should be tracked as separate issues and prioritized based on feedback.

### Deferred Items

1. **Rule Templates** — "Friday Deploy Guard", "Weekend Safety", "SLA Review" pre-built templates in `apps/web/src/lib/templates.ts`
2. **Timeline View** — Visual horizontal timeline for freeze windows (Opsgenie-inspired)
3. **Per-rule freeze behavior** — pause/shadow/ignore freeze windows per rule
4. **Natural language summaries** — "Runs Mon-Fri 9am-5pm EST" on rule cards
5. **Next evaluation preview** — "Next 3 runs" display in rule detail
6. **Per-rule timezone overrides** — override org timezone for specific rules
7. **`time_since_last` operator** — requires cross-rule state design (separate issue)
8. **Multiple business hour schedules** — "US hours", "EU hours" named schedules
9. **Freeze window audit log** — who activated/deactivated/overrode
10. **Emergency override with time limit** — "Override freeze for N hours" with audit

---

## Testing Strategy

Tests are **not** optional. The preferred approach is **TDD** — write tests alongside or before implementation, not after. Each phase above includes its own test specifications. A phase is not complete until its tests are written and passing.

Use the `manage-tests` skill (planning mode) when specifying tests for each phase.

**Testing pyramid:**
- **Unit tests (majority)**: ScheduleGuardService, BusinessHoursService, FreezeWindowService, UI components
- **Integration tests (some)**: API endpoints, executor pipeline with schedule guard, rule creation with YAML
- **Manual tests**: Full user flows (configure hours → create rule → trigger → verify skip)

## Performance Considerations

1. **Schedule guard evaluation should be fast** — business hours check is pure date math (no DB query if cached). Cache org business hours in-process with 60-second TTL (simple `Map` with timestamp). Known limitation: updates take up to 60s to propagate, each worker has its own cache in multi-instance deployments.
2. **Freeze window check** — query `freeze_windows WHERE org_id = ? AND is_active = true AND starts_at <= now AND ends_at >= now`. Index on `(org_id, is_active)` covers this.
3. **Recurring freeze evaluation** — pure date math against recurrence rule, no extra DB queries.
4. **Frontend polling** — freeze status polled every 60 seconds, not on every render. Use SWR with `refreshInterval`. Shared cache key between freeze banner and time awareness indicator to avoid duplicate requests.
5. **No additional latency for rules without scheduleGuard** — the guard check is skipped entirely if `scheduleGuard` is null.
6. **Optimistic UI for freeze actions** — Quick Freeze activation and End Early immediately update local state before server confirmation, then reconcile on next poll cycle. Prevents up-to-60s visual staleness.

## Migration Notes

- **Phase 1 migration**: Adds `timezone` column to organizations (default 'UTC', non-breaking), creates `business_hours` table, adds `schedule_guard` column to rules (nullable, non-breaking)
- **Phase 2 migration**: Creates `freeze_windows` table
- **No data migration needed** — all new columns are either nullable or have defaults
- **Rollback safe** — dropping the new columns/tables doesn't affect existing functionality
- All migrations via `drizzle-kit generate` then `db:migrate` (never `push`)

## Edge Cases Addressed

| Edge Case | Handling |
|---|---|
| DST transition | Use `date-fns-tz` with IANA timezone IDs; always convert to org timezone before comparison |
| Freeze window overlaps business hours | Freeze window takes precedence (checked first in guard evaluation order). UI notes overlap: "Rules that only run during business hours will also be paused during this freeze." |
| Deleted business hours while rules reference them | `duringBusinessHours` returns `allowed: true` if no hours configured (permissive default). Confirmation dialog: "Deleting business hours will cause [N] rules to run at all times." |
| Freeze window boundary (exactly at start/end time) | Start is inclusive, end is exclusive: `startsAt <= now < endsAt` |
| Overnight recurring freeze (Fri 4PM → Mon 9AM) | Recurring form uses explicit start day+time to end day+time. FreezeWindowService handles multi-day spans by checking if current day+time falls within any active period |
| Multiple active freeze windows | Union — if any window is active, org is frozen. UI shows "2 freeze windows active" |
| User in different timezone than org | All times displayed with org timezone label: "4:00 PM EST" |
| Business hours updated while rules mid-evaluation | Stale cache possible (60s TTL). Save UI notes: "Changes may take up to a minute to apply to running rules." |
| Friday end time before start time (e.g., end 09:00, start 17:00) | Frontend validation: "End time must be after start time" with inline error |
| Creating a freeze window already expired (end date in the past) | Block creation: "End time must be in the future" |
| Business hours enabled on rule but no hours configured | Inline warning in rule builder with link to Schedules page. Permissive default prevents silent failures but user is warned. |
| Team member changes timezone while another expects existing one | Show who last changed timezone and when. Require confirmation if changing from non-UTC. |
| `duringBusinessHours` + `daysOfWeek` redundancy | Hint in rule builder: "Your business hours already exclude weekends, so the days constraint is redundant here." |
| Dual execution pipeline | Schedule guard logic extracted to shared pure function used by both `ExecutorService` and `worker-main.ts` |

## References

- Original issue: GitHub #29
- Business Review: Recommended phased approach, "not now" for full scope
- Consumer Review: Identified 3 blockers (timezone, condition UI, business hours prerequisite), recommended constraints-as-toggles pattern
- UX Review: Designed Calendly-style hours editor, freeze card list, quick freeze modal, ambient time indicator
- Engine insertion point: `apps/api/src/modules/engine/executor.service.ts:67`
- Rule types: `packages/shared/src/types/rule.ts`
- DB schema: `packages/db/src/schema/rules.ts`, `packages/db/src/schema/organizations.ts`
- Sidebar: `apps/web/src/components/dashboard/sidebar.tsx:19-26`
- Condition editor: `apps/web/src/components/rule-builder/condition-editor.tsx`
- Design tokens: `apps/web/src/app/globals.css` (HSL color system)
- Pill-button pattern: `apps/web/src/components/rule-builder/trigger-picker.tsx:28-36`
