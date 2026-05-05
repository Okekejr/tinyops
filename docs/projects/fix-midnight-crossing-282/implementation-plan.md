## AI Context Summary

- **Purpose**: Fix business hours midnight-crossing logic that breaks overnight schedules (22:00-06:00) across backend evaluation, frontend validation, and timeline visualization
- **Use When**: Implementing issue #282 — business hours overnight window support
- **Key Components**: BusinessHoursService, schedule-guard utility, BusinessHoursEditor, ScheduleTimeline, SchedulesController
- **Critical Dependencies**: date-fns-tz (toZonedTime), existing audit system, Zod validation schemas
- **Common Patterns**: Midnight-crossing OR-logic (already used in `isInRecurringFreezeWindow`), split-bar timeline rendering
- **Related Files**: `apps/api/src/modules/schedules/business-hours.service.ts`, `packages/shared/src/utils/schedule-guard.ts`, `apps/web/src/components/schedules/business-hours-editor.tsx`, `apps/web/src/components/schedules/schedule-timeline.tsx`

# Fix Business Hours Midnight-Crossing Logic (Issue #282)

## Skills To Be Used

- **manage-tests**: Use in Phases 1 and 2 for backend unit tests (TDD approach)

## Overview

Business hours enforcement breaks for overnight schedules (e.g., 22:00-06:00) due to string comparison logic. The bug exists in **two backend locations** and is compounded by frontend validation that prevents users from even entering overnight schedules. This plan fixes all three layers: backend logic, shared utility, and frontend UI — plus adds UX improvements for overnight schedule visibility.

## Current State Analysis

### Key Discoveries:

1. **Backend bug** at `apps/api/src/modules/schedules/business-hours.service.ts:159`:
   ```typescript
   return timeStr >= daySchedule.start && timeStr < daySchedule.end;
   ```
   Fails when `end < start` (midnight crossing). "23:00" >= "22:00" is true, but "23:00" < "06:00" is false.

2. **Same bug in shared utility** at `packages/shared/src/utils/schedule-guard.ts:47`:
   ```typescript
   if (timeStr < daySchedule.start || timeStr >= daySchedule.end) {
   ```
   This is the inverse check but has the same midnight-crossing failure.

3. **Correct pattern already exists** in the same file at `schedule-guard.ts:144-148` (`isInRecurringFreezeWindow`):
   ```typescript
   if (rule.startTime <= rule.endTime) {
     return timeStr >= rule.startTime && timeStr < rule.endTime;
   }
   return timeStr >= rule.startTime || timeStr < rule.endTime;
   ```

4. **Frontend blocks overnight input** at `business-hours-editor.tsx:204`:
   ```typescript
   {d.start >= d.end && (
     <span className="text-2xs text-danger">End must be after start</span>
   )}
   ```
   Users cannot save overnight schedules through the UI.

5. **Timeline visualization** at `schedule-timeline.tsx:149` calculates height as `bhEnd - bhStart` which would produce negative values for overnight ranges.

6. **Existing "current status" display** on the schedules page (lines 174-196) already shows "Within/Outside business hours" — this will automatically work correctly once the backend is fixed.

7. **Audit system exists** with `AuditWriterService` and structured event logging. The schedule-guard utility already returns detailed `reason` strings that get logged.

## What We're NOT Doing

- No database schema changes (JSONB format is fine as-is)
- No drag-to-adjust on timeline (significant interaction complexity, better as a follow-up)
- No DST-specific handling beyond what `date-fns-tz`'s `toZonedTime` already provides (it handles DST transitions correctly)
- No changes to freeze window logic (it already handles midnight crossing correctly)

## Implementation Approach

Fix bottom-up: shared utility first (since both backend service and rule evaluation depend on it), then backend service, then frontend validation/UI. Each phase is independently testable.

**Phase dependency note**: Phase 1 introduces a simple midnight-crossing fix. Phase 6 *supersedes* Phase 1's `evaluateSchedule()` with a more complete version that handles week-boundary carryover. Phase 1's simpler fix is still valuable as an intermediate deliverable (it handles same-day overnight correctly), but Phase 6's implementation is the final form. Phase 5's simulate endpoint delegates to the service method so it automatically benefits from Phase 6's carryover logic.

---

## Phase 1: Fix Backend Midnight-Crossing Logic

### Overview
Fix the time comparison logic in both locations where business hours are evaluated. Apply the same OR-logic pattern already proven in `isInRecurringFreezeWindow`.

### Implementation:

#### 1. Shared Schedule Guard Utility
**File**: `packages/shared/src/utils/schedule-guard.ts`
**Changes**: Fix the business hours check at line 47 to handle midnight crossing

Replace lines 47-53:
```typescript
// Current (broken):
if (timeStr < daySchedule.start || timeStr >= daySchedule.end) {

// Fixed:
const isWithinHours = daySchedule.start <= daySchedule.end
  ? timeStr >= daySchedule.start && timeStr < daySchedule.end
  : timeStr >= daySchedule.start || timeStr < daySchedule.end;

if (!isWithinHours) {
```

The rest of the block (returning the `allowed: false` result with reason) stays the same.

#### 2. Business Hours Service
**File**: `apps/api/src/modules/schedules/business-hours.service.ts`
**Changes**: Fix `evaluateSchedule()` at line 159

Replace line 159:
```typescript
// Current (broken):
return timeStr >= daySchedule.start && timeStr < daySchedule.end;

// Fixed:
if (daySchedule.start <= daySchedule.end) {
  return timeStr >= daySchedule.start && timeStr < daySchedule.end;
} else {
  return timeStr >= daySchedule.start || timeStr < daySchedule.end;
}
```

### Tests (write alongside implementation — TDD):

#### Unit Tests — Business Hours Service:
**File**: `apps/api/src/modules/schedules/business-hours.service.test.ts`

Convert existing "known limitation" test (line 293-309) to expect correct behavior, then add:

- **Overnight schedule — time after start (23:00 in 22:00-06:00)**: Should return `true`
- **Overnight schedule — time before end (04:00 in 22:00-06:00)**: Should return `true`
- **Overnight schedule — time at boundary end (06:00 in 22:00-06:00)**: Should return `false` (end exclusive)
- **Overnight schedule — time outside window (10:00 in 22:00-06:00)**: Should return `false`
- **Overnight schedule — time at boundary start (22:00 in 22:00-06:00)**: Should return `true` (start inclusive)
- **Normal schedule still works — regression check (10:00 in 09:00-17:00)**: Should return `true`

#### Unit Tests — Schedule Guard Utility:
**File**: `packages/shared/src/utils/schedule-guard.test.ts` (create if needed, or add to existing)

- **Overnight business hours — allowed during night**: `evaluateScheduleGuard` with overnight schedule at 23:00 returns `{ allowed: true }`
- **Overnight business hours — allowed early morning**: At 04:00 returns `{ allowed: true }`
- **Overnight business hours — blocked during day**: At 10:00 returns `{ allowed: false, reason: ... }`
- **Normal business hours — still works correctly**: Regression test

### Success Criteria:

#### Automated Verification:
- [ ] All existing business-hours tests pass (no regressions)
- [ ] New overnight tests pass in both service and shared utility
- [ ] `pnpm --filter @tinyops/api test -- --run business-hours` passes
- [ ] `pnpm --filter @tinyops/shared test -- --run schedule-guard` passes
- [ ] TypeScript type-check passes: `pnpm --filter @tinyops/api tsc --noEmit`

#### Manual Verification:
- [ ] API endpoint `GET /api/schedules/business-hours/status` returns correct value when org has overnight schedule

---

## Phase 2: Fix Frontend Validation & "Ends Next Day" Badge

### Overview
Remove the blocking error for overnight schedules and replace with an informative "ends next day" indicator. Add a helper text explaining what the overnight schedule means.

### Implementation:

#### 1. Business Hours Editor — Remove Blocking Validation
**File**: `apps/web/src/components/schedules/business-hours-editor.tsx`
**Changes**: Replace the error message at lines 204-206 with an informative badge

Replace:
```tsx
{d.start >= d.end && (
  <span className="text-2xs text-danger">End must be after start</span>
)}
```

With:
```tsx
{d.start >= d.end && d.start !== d.end && (
  <Tooltip content={`Active from ${d.start} ${DAY_LABELS[day]} through midnight to ${d.end} the next morning`}>
    <span className="text-2xs text-accent font-medium cursor-help">
      Ends next day
    </span>
  </Tooltip>
)}
{d.start === d.end && (
  <span className="text-2xs text-warning">
    Start and end are the same
  </span>
)}
```

Import `Tooltip` from `@/components/ui/tooltip`. The tooltip provides full context for first-time users without cluttering the inline view.

#### 2. Add Overnight Helper Text
**File**: `apps/web/src/components/schedules/business-hours-editor.tsx`
**Changes**: Below the day rows, add contextual helper when any day has overnight hours

After the DAYS map block (after line 213), add:
```tsx
{DAYS.some((day) => {
  const d = schedule[day];
  return d?.enabled && d.start > d.end;
}) && (
  <p className="text-2xs text-content-tertiary mt-2 ml-3">
    Overnight schedules run from the start time through midnight to the end time the following morning.
  </p>
)}
```

#### 3. Add Overnight Preset
**File**: `apps/web/src/components/schedules/business-hours-editor.tsx`
**Changes**: Add a "Night shift" preset alongside the existing Standard and Extended presets

Add to the presets array:
```typescript
const NIGHT_SHIFT_SCHEDULE: BusinessHoursSchedule = Object.fromEntries(
  DAYS.map((d) => [d, { enabled: !['saturday', 'sunday'].includes(d), start: '22:00', end: '06:00' }]),
);
```

Add to preset buttons:
```tsx
{ label: 'Night shift 22-6', preset: NIGHT_SHIFT_SCHEDULE }
```

#### 4. Soft Warning for Very Short Windows
**File**: `apps/web/src/components/schedules/business-hours-editor.tsx`
**Changes**: Add a warning for windows shorter than 30 minutes

After the "ends next day" badge:
```tsx
{d.start !== d.end && (() => {
  const [sh, sm] = d.start.split(':').map(Number);
  const [eh, em] = d.end.split(':').map(Number);
  const startMin = sh * 60 + sm;
  const endMin = eh * 60 + em;
  const duration = d.start < d.end ? endMin - startMin : (1440 - startMin) + endMin;
  return duration > 0 && duration < 30;
})() && (
  <span className="text-2xs text-warning">Very short window</span>
)}
```

### Tests (write alongside implementation — TDD):

No automated unit tests needed for this phase (UI validation removal is a template change). Verification is manual.

### Success Criteria:

#### Automated Verification:
- [ ] TypeScript compiles: `pnpm --filter @tinyops/web tsc --noEmit`
- [ ] Lint passes: `pnpm --filter @tinyops/web lint`

#### Manual Verification:
- [ ] Entering 22:00 → 06:00 shows "Ends next day" badge (not an error)
- [ ] Entering 09:00 → 17:00 shows no badge (normal case)
- [ ] Entering same start/end shows "Start and end are the same" warning
- [ ] Entering 23:45 → 00:05 shows "Ends next day" + "Very short window"
- [ ] Night shift preset populates all weekdays with 22:00-06:00
- [ ] Overnight helper text appears when any day has overnight hours
- [ ] Save button is NOT disabled when overnight hours are set
- [ ] Saving overnight hours succeeds (no backend validation failure)

---

## Phase 3: Fix Timeline Visualization for Overnight Ranges

### Overview
Update the schedule timeline to render overnight ranges as two split bars (start→midnight + midnight→end), correctly display tooltips, and handle the mobile view.

### Implementation:

#### 1. Desktop Timeline — Split Bar Rendering
**File**: `apps/web/src/components/schedules/schedule-timeline.tsx`
**Changes**: Modify the business hours bar rendering (lines 178-183) to handle overnight

Replace the single bar div:
```tsx
{bh?.enabled && (
  <div
    className="absolute inset-x-0 bg-success/15 rounded-sm"
    style={{ top: `${bhStart}%`, height: `${bhEnd - bhStart}%` }}
  />
)}
```

With split-bar logic:
```tsx
{bh?.enabled && (() => {
  const isOvernight = bh.start > bh.end;
  if (!isOvernight) {
    return (
      <div
        className="absolute inset-x-0 bg-success/15 rounded-sm"
        style={{ top: `${bhStart}%`, height: `${bhEnd - bhStart}%` }}
      />
    );
  }
  // Overnight: render two segments with connected styling
  // Bottom segment (start→midnight): rounded top, flat bottom edge
  // Top segment (midnight→end): flat top edge, rounded bottom
  // A 1px border-accent/20 line at midnight connects them visually
  return (
    <>
      <div
        className="absolute inset-x-0 bg-success/15 rounded-t-sm"
        style={{ top: `${bhStart}%`, height: `${100 - bhStart}%` }}
      />
      <div
        className="absolute inset-x-0 bg-success/15 rounded-b-sm"
        style={{ top: '0%', height: `${bhEnd}%` }}
      />
      <div
        className="absolute inset-x-0 h-px bg-accent/30 z-[5]"
        style={{ top: '0%' }}
        aria-hidden="true"
      />
    </>
  );
})()}
```

#### 2. Tooltip Update for Overnight
**File**: `apps/web/src/components/schedules/schedule-timeline.tsx`
**Changes**: Update the tooltip label generation (line 151-153)

Replace:
```typescript
const bhLabel = bh?.enabled
  ? `${DAY_LABELS[dayIdx]}, ${bh.start} to ${bh.end}: Business hours active`
  : `${DAY_LABELS[dayIdx]}: No business hours`;
```

With:
```typescript
const isOvernight = bh?.enabled && bh.start > bh.end;
const bhLabel = bh?.enabled
  ? isOvernight
    ? `${DAY_LABELS[dayIdx]}, ${bh.start} to ${bh.end} (overnight): Business hours active`
    : `${DAY_LABELS[dayIdx]}, ${bh.start} to ${bh.end}: Business hours active`
  : `${DAY_LABELS[dayIdx]}: No business hours`;
```

#### 3. Mobile Timeline — Overnight Indicator
**File**: `apps/web/src/components/schedules/schedule-timeline.tsx`
**Changes**: Update mobile view (lines 234-238) to show overnight label

Replace:
```tsx
<span className="text-xs text-content-secondary">{bh.start} - {bh.end}</span>
```

With:
```tsx
<span className="text-xs text-content-secondary">
  {bh.start} - {bh.end}
  {bh.start > bh.end && (
    <span className="text-2xs text-accent ml-1">(overnight)</span>
  )}
</span>
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
**File**: `apps/web/src/components/schedules/schedule-timeline.test.tsx` (create if needed)

- **timeToPercent** returns correct values (existing function, but verify 0, 12:00, 24:00 edge cases)
- Snapshot or render test: overnight schedule renders two bar elements (not one)

### Success Criteria:

#### Automated Verification:
- [ ] TypeScript compiles: `pnpm --filter @tinyops/web tsc --noEmit`
- [ ] Lint passes: `pnpm --filter @tinyops/web lint`

#### Manual Verification:
- [ ] Timeline shows two green segments for overnight hours (top segment 0-6, bottom segment 22-24)
- [ ] Normal hours (9-17) still render as single bar
- [ ] Tooltip shows "(overnight)" label for overnight schedules
- [ ] Mobile view shows "(overnight)" text for overnight entries
- [ ] "Current time" red line indicator still works correctly
- [ ] Freeze window overlay still renders correctly over split bars

---

## Phase 4: Timezone Mismatch Warning & Enhanced Status

### Overview
Add a warning when the user's browser timezone differs from the organization's configured schedule timezone. Enhance the "Currently" status display with countdown information.

### Implementation:

#### 1. Timezone Mismatch Warning in Editor
**File**: `apps/web/src/components/schedules/business-hours-editor.tsx`
**Changes**: After the timezone selector (line 170), add mismatch warning

After the `currentTime` span (line 170), add:
```tsx
{timezone !== detectedTz && (
  <span className="text-2xs text-warning flex items-center gap-1">
    <AlertTriangle className="h-3 w-3" />
    Differs from your local time ({detectedTz})
  </span>
)}
```

Import `AlertTriangle` from `lucide-react`.

#### 2. Enhanced Status on Schedules Page
**File**: `apps/web/src/app/(dashboard)/schedules/page.tsx`
**Changes**: The existing status card (lines 174-196) already shows active/frozen/outside state. Enhance with timezone context.

After the `<p className="text-xs text-content-tertiary">` status line, add timezone info:
```tsx
<p className="text-2xs text-content-quaternary mt-0.5">
  Schedule timezone: {timezone}
</p>
```

#### 3. Audit Trail Enhancement
**File**: `packages/shared/src/utils/schedule-guard.ts`
**Changes**: Update the `reason` string for overnight blocked scenarios to be clearer

In the `formatBusinessHoursRange` function (lines 103-120), handle overnight:
```typescript
function formatBusinessHoursRange(schedule: BusinessHoursSchedule): string {
  const enabledDays = DAY_NAMES.filter((d) => schedule[d]?.enabled);
  if (enabledDays.length === 0) return 'no business hours configured';

  const firstDay = enabledDays[0];
  const start = schedule[firstDay]?.start ?? '09:00';
  const end = schedule[firstDay]?.end ?? '17:00';
  const isOvernight = start > end;

  const dayRange =
    enabledDays.length === 5 &&
    enabledDays.every((d) => d !== 'saturday' && d !== 'sunday')
      ? 'Mon-Fri'
      : enabledDays.map((d) => capitalize(d).slice(0, 3)).join(', ');

  return isOvernight
    ? `${start} - ${end} next day ${dayRange}`
    : `${start} - ${end} ${dayRange}`;
}
```

### Tests (write alongside implementation — TDD):

#### Unit Tests — Schedule Guard:
- **formatBusinessHoursRange with overnight**: Returns "22:00 - 06:00 next day Mon-Fri"
- **Reason string for overnight block**: Contains "overnight" or "next day" when schedule crosses midnight

### Success Criteria:

#### Automated Verification:
- [ ] All shared package tests pass
- [ ] TypeScript compiles across all packages
- [ ] Lint passes

#### Manual Verification:
- [ ] When browser tz differs from schedule tz, warning appears in editor
- [ ] When browser tz matches schedule tz, no warning
- [ ] Status card shows schedule timezone
- [ ] Audit log entries for blocked operations include clear overnight context in reason

---

## Phase 5: Schedule Simulation Endpoint

### Overview
Add a `POST /api/schedules/business-hours/simulate` endpoint that lets users test what would happen at a specific time. This answers the user's question: "Is my overnight schedule configured correctly?"

### Implementation:

#### 1. Add Simulation Endpoint
**File**: `apps/api/src/modules/schedules/schedules.controller.ts`
**Changes**: Add a new POST endpoint that delegates to the service's `isCurrentlyBusinessHours` with a synthetic Date, ensuring consistency with Phase 6's carryover logic.

```typescript
@Post('business-hours/simulate')
async simulateBusinessHours(
  @Req() req: AuthenticatedRequest,
  @Body() body: Record<string, unknown>,
) {
  const { time, day } = validate(simulateBusinessHoursSchema, body);
  const { schedule, timezone } = await this.businessHoursService.getScheduleAndTimezone(req.user.orgId);
  if (!schedule) return { isBusinessHours: true, reason: 'No business hours configured' };

  // Build a synthetic Date for the given day+time in the org's timezone
  // Use the service's evaluateSchedule so carryover logic is included
  const isBusinessHours = await this.businessHoursService.simulateAt(req.user.orgId, day, time);

  const dayNames = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
  const daySchedule = schedule[dayNames[day]];
  const isOvernight = daySchedule && daySchedule.start > daySchedule.end;

  return {
    isBusinessHours,
    reason: isBusinessHours
      ? `${time} on ${dayNames[day]} is within business hours`
      : `${time} on ${dayNames[day]} is outside business hours`,
    schedule: daySchedule ? { start: daySchedule.start, end: daySchedule.end, overnight: !!isOvernight } : null,
    timezone,
  };
}
```

**File**: `apps/api/src/modules/schedules/business-hours.service.ts`
**Changes**: Add a `simulateAt` method that reuses `evaluateSchedule` with a synthetic date:

```typescript
async simulateAt(orgId: string, dayOfWeek: number, time: string): Promise<boolean> {
  const { schedule, timezone } = await this.getScheduleAndTimezone(orgId);
  if (!schedule) return true;

  // Build a Date object for the target day and time
  const [h, m] = time.split(':').map(Number);
  const now = new Date();
  const diff = dayOfWeek - now.getDay();
  const target = new Date(now);
  target.setDate(target.getDate() + diff);
  target.setHours(h, m, 0, 0);

  return this.evaluateSchedule(schedule, timezone, target);
}
```

This ensures the simulate endpoint always uses the same logic path as live evaluation, including Phase 6's week-boundary carryover.

#### 2. Add Validation Schema
**File**: `packages/shared/src/validation/schedule-schema.ts`
**Changes**: Add simulation schema

```typescript
export const simulateBusinessHoursSchema = z.object({
  time: z.string()
    .regex(/^\d{2}:\d{2}$/, 'Time must be HH:MM format')
    .refine((t) => {
      const [h, m] = t.split(':').map(Number);
      return h >= 0 && h <= 23 && m >= 0 && m <= 59;
    }, 'Time must be a valid hour (00-23) and minute (00-59)'),
  day: z.coerce.number().int().min(0).max(6),
});
```

Export it from the shared package index.

#### 3. Add Frontend "Test Schedule" Component
**File**: `apps/web/src/components/schedules/business-hours-editor.tsx`
**Changes**: Add a collapsible schedule tester ABOVE the save button area, logically grouped with the schedule it tests.

Place before the save button section, inside a `<details>` element so it doesn't clutter the default view:

```tsx
<details className="mt-4 rounded-lg border border-edge bg-surface-secondary/20 px-4 py-3">
  <summary className="text-xs text-content-secondary cursor-pointer hover:text-content-primary select-none">
    Test this schedule
  </summary>
  <ScheduleTester timezone={timezone} dirty={dirty} />
</details>
```

Component implementation — addresses: error states, save-first hint, loading text:
```tsx
function ScheduleTester({ timezone, dirty }: { timezone: string; dirty: boolean }) {
  const [testTime, setTestTime] = useState('');
  const [testDay, setTestDay] = useState(new Date().getDay());
  const [result, setResult] = useState<{ isBusinessHours: boolean; reason: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [testing, setTesting] = useState(false);

  const runTest = async () => {
    if (!testTime) return;
    setTesting(true);
    setError(null);
    try {
      const res = await apiClient.simulateBusinessHours(testTime, testDay);
      setResult(res);
    } catch {
      setError('Could not test schedule. Try again.');
      setResult(null);
    } finally {
      setTesting(false);
    }
  };

  return (
    <div className="mt-3 space-y-2">
      {dirty && (
        <p className="text-2xs text-warning">
          You have unsaved changes. Test results reflect the last saved schedule.
        </p>
      )}
      <div className="flex items-center gap-2">
        <select value={testDay} onChange={(e) => setTestDay(Number(e.target.value))} className={cn(inputClass, 'w-28')}>
          {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((d, i) => (
            <option key={i} value={i}>{d}</option>
          ))}
        </select>
        <input type="time" value={testTime} onChange={(e) => setTestTime(e.target.value)} className={cn(inputClass, 'w-28')} />
        <button type="button" onClick={runTest} disabled={!testTime || testing} className="text-xs text-accent hover:text-accent-muted disabled:opacity-50 transition-colors">
          {testing ? 'Testing...' : 'Test'}
        </button>
      </div>
      {error && (
        <p className="text-2xs text-danger">{error}</p>
      )}
      {result && !error && (
        <p className={cn('text-2xs', result.isBusinessHours ? 'text-success' : 'text-content-tertiary')}>
          {result.isBusinessHours ? 'Within business hours' : 'Outside business hours'}
          <span className="text-content-quaternary ml-1">— {result.reason}</span>
        </p>
      )}
    </div>
  );
}
```

**Design rationale**: Placed in a collapsible `<details>` so it's discoverable but doesn't dominate the page. The `dirty` prop surfaces the "unsaved changes" hint proactively. Error state provides clear recovery text. "Testing..." label indicates loading.

#### 4. API Client Method
**File**: `apps/web/src/lib/api-client.ts` (add method)

```typescript
async simulateBusinessHours(time: string, day: number) {
  return this.post<{ isBusinessHours: boolean; reason: string; schedule: { start: string; end: string; overnight: boolean }; timezone: string }>(
    '/api/schedules/business-hours/simulate',
    { time, day },
  );
}
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- **Simulate overnight — time in window**: POST with time "23:00", day 1 (Monday), schedule 22:00-06:00 → `isBusinessHours: true`
- **Simulate overnight — time outside**: POST with time "10:00", day 1, schedule 22:00-06:00 → `isBusinessHours: false`
- **Simulate normal — time in window**: POST with time "10:00", day 1, schedule 09:00-17:00 → `isBusinessHours: true`
- **Simulate — day disabled**: POST with day 0 (Sunday) when Sunday disabled → `isBusinessHours: false`

### Success Criteria:

#### Automated Verification:
- [ ] New endpoint passes unit tests
- [ ] Schema validation rejects invalid input (bad time format, day > 6)
- [ ] TypeScript compiles across all packages

#### Manual Verification:
- [ ] Test button in editor lets user pick a day + time and see result
- [ ] Testing "Mon 23:00" with overnight schedule (22:00-06:00) shows "Within hours"
- [ ] Testing "Mon 10:00" with overnight schedule shows "Outside hours"
- [ ] Testing without saving first uses the saved (not in-progress) schedule

---

## Phase 6: Week Boundary Handling (Sun night → Mon morning)

### Overview
Handle the case where an overnight schedule on Sunday (22:00-06:00) should cover early Monday morning (00:00-06:00). The current per-day evaluation only checks the current day's schedule, not the previous day's overnight carryover.

### Implementation:

#### 1. Backend — Check Previous Day's Overnight Carryover
**File**: `apps/api/src/modules/schedules/business-hours.service.ts`
**Changes**: Modify `evaluateSchedule()` to also check if the previous day's overnight window carries into the current day

```typescript
private evaluateSchedule(
  schedule: BusinessHoursSchedule,
  timezone: string,
  now: Date,
): boolean {
  const nowInTz = toZonedTime(now, timezone);
  const dayNames = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
  const dayIndex = nowInTz.getDay();
  const dayName = dayNames[dayIndex];
  const daySchedule = schedule[dayName];

  const h = String(nowInTz.getHours()).padStart(2, '0');
  const m = String(nowInTz.getMinutes()).padStart(2, '0');
  const timeStr = `${h}:${m}`;

  // Check current day's schedule
  if (daySchedule?.enabled) {
    if (daySchedule.start <= daySchedule.end) {
      if (timeStr >= daySchedule.start && timeStr < daySchedule.end) return true;
    } else {
      // Overnight: active from start until midnight
      if (timeStr >= daySchedule.start) return true;
    }
  }

  // Check previous day's overnight carryover (e.g., Sunday 22:00-06:00 covers Monday 00:00-06:00)
  const prevDayIndex = (dayIndex + 6) % 7;
  const prevDayName = dayNames[prevDayIndex];
  const prevDaySchedule = schedule[prevDayName];

  if (prevDaySchedule?.enabled && prevDaySchedule.start > prevDaySchedule.end) {
    // Previous day has overnight hours — check if we're in the morning carryover
    if (timeStr < prevDaySchedule.end) return true;
  }

  return false;
}
```

#### 2. Shared Utility — Same Fix
**File**: `packages/shared/src/utils/schedule-guard.ts`
**Changes**: Apply the same previous-day carryover logic in `evaluateScheduleGuard`

Update the business hours check block to also check previous day:
```typescript
if (guard.duringBusinessHours) {
  if (businessHours) {
    const daySchedule = businessHours[dayName];
    const prevDayIndex = (dayIndex + 6) % 7;
    const prevDayName = DAY_NAMES[prevDayIndex];
    const prevDaySchedule = businessHours[prevDayName];

    // Check if current time is within today's schedule
    let isWithinHours = false;

    if (daySchedule?.enabled) {
      if (daySchedule.start <= daySchedule.end) {
        isWithinHours = timeStr >= daySchedule.start && timeStr < daySchedule.end;
      } else {
        isWithinHours = timeStr >= daySchedule.start;
      }
    }

    // Check previous day's overnight carryover
    if (!isWithinHours && prevDaySchedule?.enabled && prevDaySchedule.start > prevDaySchedule.end) {
      isWithinHours = timeStr < prevDaySchedule.end;
    }

    if (!isWithinHours) {
      if (!daySchedule || !daySchedule.enabled) {
        return {
          allowed: false,
          reason: `Outside business hours: ${capitalize(dayName)} is not a business day (evaluated at ${formatDateTime(nowInTz, orgTimezone)})`,
        };
      }
      const range = formatBusinessHoursRange(businessHours);
      return {
        allowed: false,
        reason: `Outside business hours (evaluated at ${formatDateTime(nowInTz, orgTimezone)}, business hours are ${range})`,
      };
    }
  }
}
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- **Week boundary — Monday 04:00 with Sunday 22:00-06:00**: Should return true (Sunday's overnight carries over)
- **Week boundary — Monday 04:00 with Sunday disabled**: Should return false (no carryover from disabled day)
- **Week boundary — Monday 07:00 with Sunday 22:00-06:00**: Should return false (past the carryover end)
- **Carryover — Saturday 03:00 with Friday 22:00-06:00**: Should return true
- **No carryover — Monday 04:00 with Sunday 09:00-17:00**: Should return false (Sunday isn't overnight)

### Success Criteria:

#### Automated Verification:
- [ ] All overnight tests pass including week boundary cases
- [ ] No regressions in existing tests
- [ ] TypeScript compiles

#### Manual Verification:
- [ ] Setting Sunday 22:00-06:00 correctly allows operations at Monday 03:00
- [ ] Status endpoint correctly reports "within business hours" at Monday 03:00 when Sunday has overnight schedule
- [ ] Simulate endpoint correctly handles week boundary

---

## Testing Strategy

Tests are written TDD-style in each phase. Key test files:

| File | Phase | Coverage |
|------|-------|----------|
| `apps/api/src/modules/schedules/business-hours.service.test.ts` | 1, 6 | Service-level overnight + week boundary |
| `packages/shared/src/utils/schedule-guard.test.ts` | 1, 4, 6 | Shared utility overnight + reason strings |
| Integration via existing rule evaluation tests | 1 | End-to-end schedule guard evaluation |

Run all tests: `pnpm test --run`

## Performance Considerations

- No performance impact: the fix adds one comparison (`start <= end`) before the existing string comparison
- Cache behavior unchanged (60s TTL)
- Timeline rendering: split bars are two DOM elements instead of one — negligible

## Migration Notes

- No database migration required
- No breaking API changes
- Existing schedules with `start < end` (normal hours) continue working identically
- Users who previously tried overnight schedules and got an error can now re-enter them
- The "known limitation" test becomes a passing test — no test removal needed

## References

- Issue: #282
- Correct pattern: `packages/shared/src/utils/schedule-guard.ts:144-148` (isInRecurringFreezeWindow)
- Frontend editor: `apps/web/src/components/schedules/business-hours-editor.tsx`
- Timeline: `apps/web/src/components/schedules/schedule-timeline.tsx`
- Backend service: `apps/api/src/modules/schedules/business-hours.service.ts`
- Shared guard: `packages/shared/src/utils/schedule-guard.ts`
- Controller: `apps/api/src/modules/schedules/schedules.controller.ts`
- Validation: `packages/shared/src/validation/schedule-schema.ts`
