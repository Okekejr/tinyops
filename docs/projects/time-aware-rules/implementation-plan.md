## AI Context Summary

- **Purpose**: Add time-aware rule evaluation with business hours configuration, freeze windows, and schedule guards to the TinyOps rule engine
- **Use When**: Implementing issue #29 — time-based conditions, freeze window management, and business hours configuration
- **Key Components**: ExecutorService, ConditionService, business_hours table, freeze_windows table, SchedulesPage, TimeConstraintsEditor, ActiveFreezeBanner, TimeAwarenessIndicator
- **Critical Dependencies**: Drizzle ORM (PostgreSQL), date-fns-tz for timezone handling, existing rule engine pipeline, Framer Motion for UI animations
- **Common Patterns**: JSONB config columns, REST API endpoints via api-client.ts, pill-button presets, 3-step rule wizard, cascade deletes on orgId
- **Related Files**: `apps/api/src/modules/engine/executor.service.ts`, `packages/db/src/schema/rules.ts`, `packages/shared/src/types/rule.ts`, `apps/web/src/components/rule-builder/condition-editor.tsx`, `apps/web/src/components/dashboard/sidebar.tsx`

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

### Rule Engine Pipeline
The executor at `apps/api/src/modules/engine/executor.service.ts:49-173` follows a linear flow:

```
validateRule → createExecution → executionGuard.execute() →
  fetchConditionData → conditionService.evaluate() →
  [shadow mode check] → actionService.resolveTemplates() → executeAction
```

The **insertion point for time guards** is at line 67, just before `executionGuardService.execute()`. This allows skipping execution with proper tracking before any condition data is fetched.

### Key Discoveries
- `ConditionConfig` is a single object (`packages/shared/src/types/rule.ts:20-27`) — time cannot be another condition without breaking this model
- `conditionConfig` is a nullable JSONB column on the rules table (`packages/db/src/schema/rules.ts:35`) — a separate `scheduleGuard` JSONB column is the cleanest approach
- The organizations table (`packages/db/src/schema/organizations.ts:4-16`) has NO settings/config column — timezone needs a new column or table
- Execution status already supports `'skipped'` (`packages/shared/src/types/execution.ts:1`) — time-skipped executions fit naturally
- The `executions.conditionData` JSONB field (`packages/db/src/schema/executions.ts:27`) can store time-skip reasoning
- Sidebar nav items are a static array (`apps/web/src/components/dashboard/sidebar.tsx:19-26`) — easy to add "Schedules"
- Pill-button preset pattern exists in `trigger-picker.tsx:28-36` — reusable for duration selectors and day pickers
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

Logic:
1. If `rule.scheduleGuard` is null/undefined → `{ allowed: true }`
2. If `duringBusinessHours: true` → check BusinessHoursService.isCurrentlyBusinessHours()
3. If `daysOfWeek` set → check current day in org timezone against allowed days
4. If `excludeFreezeWindows: true` → check FreezeWindowService.isCurrentlyFrozen() (Phase 2, stub for now)
5. All constraints must pass (AND logic)
6. Return detailed `reason` string when blocked

#### 7. Integrate ScheduleGuard into ExecutorService
**File**: `apps/api/src/modules/engine/executor.service.ts`
**Changes**: Add schedule guard check before the main execution block

At line 67 (before `executionGuardService.execute()`), insert:

```typescript
// Schedule guard — check time constraints before executing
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

#### 8. Add scheduleGuard to YAML parser
**File**: `apps/api/src/modules/rules/yaml-parser.service.ts`
**Changes**: Parse `schedule_guard` section from YAML, map to ScheduleGuard type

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

#### 9. Add scheduleGuard to rule CRUD endpoints
**File**: `apps/api/src/modules/rules/rules.service.ts`
**Changes**: Store/retrieve `scheduleGuard` from rules table when creating/updating rules

**File**: `apps/api/src/modules/rules/rules.controller.ts`
**Changes**: Include `scheduleGuard` in rule response serialization

#### 10. Create SchedulesModule
**File**: `apps/api/src/modules/schedules/schedules.module.ts` (new)
**Changes**: NestJS module registering BusinessHoursService, ScheduleGuardService, and controller

**File**: `apps/api/src/modules/schedules/schedules.controller.ts` (new)
**Changes**: REST endpoints for business hours

```
GET    /api/schedules/business-hours          → get org business hours
PUT    /api/schedules/business-hours          → upsert org business hours
GET    /api/schedules/business-hours/status   → is it currently business hours?
GET    /api/organizations/:id/timezone        → get org timezone
PUT    /api/organizations/:id/timezone        → set org timezone
```

#### 11. Install date-fns-tz
**Command**: `cd apps/api && npm install date-fns-tz`
**Purpose**: Timezone-aware date operations for business hours evaluation with proper DST handling

### Tests (write alongside implementation — TDD)

#### Unit Tests
- **ScheduleGuardService**: Test `evaluate()` with various combinations:
  - No guard → allowed
  - `duringBusinessHours: true` during hours → allowed
  - `duringBusinessHours: true` outside hours → blocked with reason string
  - `daysOfWeek: [1,2,3,4,5]` on Saturday → blocked
  - `daysOfWeek: [1,2,3,4,5]` on Wednesday → allowed
  - Combined: business hours + days → AND logic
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

#### Integration Tests
- **CRUD endpoints**: Business hours upsert and retrieval
- **Timezone endpoint**: Set and get org timezone
- **End-to-end**: Create rule with scheduleGuard via YAML → trigger execution outside business hours → verify skipped with reason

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
    createdBy: uuid('created_by').references(() => users.id),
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

### Implementation

#### 1. Add "Schedules" to sidebar navigation
**File**: `apps/web/src/components/dashboard/sidebar.tsx`
**Changes**: Add nav item after "Rules" (line 22)

```typescript
{ label: 'Schedules', href: '/schedules', icon: CalendarClock },
```

Uses `CalendarClock` from `lucide-react`.

#### 2. Create Schedules page layout with tabs
**File**: `apps/web/src/app/(dashboard)/schedules/page.tsx` (new)

Two tabs using the existing `Tabs` component:
- **Business Hours** — weekly schedule editor
- **Freeze Windows** — list + create/manage

Layout follows the settings page pattern with tab navigation on the left and content area on the right.

#### 3. Business Hours Editor component
**File**: `apps/web/src/components/schedules/business-hours-editor.tsx` (new)

Calendly-style weekly grid:
```
Timezone: [America/New_York  v]  (auto-detected, stored on org)

  Monday     [x]  [09:00] — [17:00]
  Tuesday    [x]  [09:00] — [17:00]
  Wednesday  [x]  [09:00] — [17:00]
  Thursday   [x]  [09:00] — [17:00]
  Friday     [x]  [09:00] — [14:00]
  Saturday   [ ]  Off
  Sunday     [ ]  Off

[Save Changes]
```

- Each row: checkbox toggle + two `<input type="time">` fields
- Days toggled off are visually dimmed (`opacity-50`)
- Timezone selector: searchable dropdown of IANA timezone names
- Auto-detect timezone on first visit via `Intl.DateTimeFormat().resolvedOptions().timeZone`
- "Current time in your timezone" display for verification
- Uses existing input styling pattern from condition-editor
- Save button uses `primary` variant, disabled until changes exist

#### 4. Freeze Window List component
**File**: `apps/web/src/components/schedules/freeze-window-list.tsx` (new)

Card-based list (follows rules page pattern):
- Each card shows: name, status badge, time range (human-readable), description
- Status badges using existing `Badge` component:
  - `Active` → `variant="warning"` with pulse dot animation
  - `Scheduled` → `variant="accent"`
  - `Expired` → `variant="default"` (gray)
  - `Ended Early` → `variant="default"`
- Active cards have `border-warning/30` highlight
- Dropdown menu per card: Edit, End Early (if active), Delete
- Empty state: centered CalendarOff icon + "No freeze windows yet" + CTA button
- "New Freeze Window" button (top-right) + "Quick Freeze" button (accent outline)

#### 5. Freeze Window Form modal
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
  Days: [Mon] [Tue] [Wed] [Thu] [Fri] [Sat] [Sun]  (pill toggles)
  From: [16:00]  To: [09:00]  (next occurrence)

                         [Cancel]  [Create Freeze Window]
```

- Uses pill-button pattern from trigger-picker for day selection
- Date/time inputs use native HTML inputs styled with the existing input class
- Validation: end must be after start, name required
- Framer Motion entry animation on modal

#### 6. Quick Freeze Modal
**File**: `apps/web/src/components/schedules/quick-freeze-modal.tsx` (new)

Compact emergency dialog:
```
Quick Freeze

How long?
[1 hour] [4 hours] [Until tomorrow 9am] [Custom...]

Reason (optional): [Release deployment___________]

                              [Cancel]  [Activate Freeze]
```

- Duration presets as pill buttons (reuse trigger-picker pattern)
- "Custom" opens inline date/time picker
- "Activate Freeze" uses `danger` button variant
- On success: toast notification + banner appears

#### 7. Active Freeze Banner
**File**: `apps/web/src/components/schedules/active-freeze-banner.tsx` (new)

Persistent banner below dashboard header when freeze is active:
```
[CalendarOff icon]  Freeze window active: "Holiday freeze" (ends Jan 2, 9:00 AM EST)  [View] [End Early]
```

- Styled: `bg-warning/10 border border-warning/20 text-warning`
- Uses `AnimatePresence` for smooth entry/exit
- "End Early" requires confirmation dialog
- Fetches freeze status via `GET /api/schedules/freeze-windows/status` with 60-second polling (SWR/React Query)

**File**: `apps/web/src/app/(dashboard)/layout.tsx`
**Changes**: Add `<ActiveFreezeBanner />` below the header in the dashboard layout

#### 8. Time Awareness Indicator in sidebar
**File**: `apps/web/src/components/schedules/time-awareness-indicator.tsx` (new)

Subtle line below Schedules nav item:
- During business hours: `Business hours [green dot] Active until 5:00 PM`
- Off hours: `Off hours [amber dot]`
- During freeze: `FROZEN [red pulse dot] Ends in 2h 14m`

- 24px height, `text-2xs` label
- Pulse animation: CSS `animate-pulse` on the dot
- Polls every 60 seconds
- Only renders if org has business hours or freeze windows configured

**File**: `apps/web/src/components/dashboard/sidebar.tsx`
**Changes**: Render `<TimeAwarenessIndicator />` below the Schedules nav item

#### 9. Time Constraints section in Rule Builder
**File**: `apps/web/src/components/rule-builder/time-constraints-editor.tsx` (new)

New section between Condition and Action steps in the rule wizard. Toggle-based:

```
Schedule Constraints (optional)
  [toggle] Only run during business hours
  [toggle] Skip during freeze windows
  [toggle] Only on specific days
           [Mon] [Tue] [Wed] [Thu] [Fri] [Sat] [Sun]  (pill toggles, shown when enabled)
```

- Collapsed by default with "Add schedule constraints" link
- Each toggle is independent (AND logic)
- When any toggle is enabled, shows a preview line: "This rule will run Mon-Fri 9am-5pm EST, excluding freeze windows"
- Pill-button day selector uses the trigger-picker pattern

**File**: `apps/web/src/app/(dashboard)/rules/new/page.tsx`
**Changes**: 
- Add Step 2.5 or expand Step 2 to include time constraints after condition
- Add `scheduleGuard` state and include in YAML generation (`buildYaml`)
- Update validation: time constraints are always valid (all optional)

#### 10. Schedule constraint badge on rules list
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

#### 11. Time skip reason in execution detail
**File**: `apps/web/src/app/(dashboard)/logs/page.tsx` (or execution detail component)
**Changes**: When execution status is 'skipped' and `conditionData.timeSkipReason` exists, display the reason prominently

```
Status: Skipped
Reason: Outside business hours (evaluated at 11:32 PM EST, business hours are 9:00 AM - 5:00 PM Mon-Fri)
```

#### 12. API client additions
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
- [ ] Navigate to Schedules → Business Hours tab → configure hours → save → reload → persisted
- [ ] Navigate to Schedules → Freeze Windows tab → empty state shows → create window → appears in list
- [ ] Quick Freeze → activate → banner appears in header → end early → banner disappears
- [ ] Create rule → expand schedule constraints → toggle business hours + days → YAML preview shows schedule_guard
- [ ] Trigger rule outside business hours → logs show "Skipped" with time reason
- [ ] Sidebar shows time awareness indicator when business hours are configured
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

1. **Schedule guard evaluation should be fast** — business hours check is pure date math (no DB query if cached). Cache org business hours in memory with 60-second TTL.
2. **Freeze window check** — query `freeze_windows WHERE org_id = ? AND is_active = true AND starts_at <= now AND ends_at >= now`. Index on `(org_id, is_active)` covers this.
3. **Recurring freeze evaluation** — pure date math against recurrence rule, no extra DB queries.
4. **Frontend polling** — freeze status polled every 60 seconds, not on every render. Use SWR with `refreshInterval`.
5. **No additional latency for rules without scheduleGuard** — the guard check is skipped entirely if `scheduleGuard` is null.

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
| Freeze window overlaps business hours | Freeze window takes precedence (checked first in guard evaluation) |
| Deleted business hours while rules reference them | `duringBusinessHours` returns `allowed: true` if no hours configured (permissive default) |
| Freeze window boundary (exactly at start/end time) | Start is inclusive, end is exclusive: `startsAt <= now < endsAt` |
| Overnight recurring freeze (Fri 4PM → Mon 9AM) | FreezeWindowService handles multi-day spans by checking if current day+time falls within any active period |
| Multiple active freeze windows | Union — if any window is active, org is frozen |
| User in different timezone than org | All times displayed with org timezone label: "4:00 PM EST" |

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
