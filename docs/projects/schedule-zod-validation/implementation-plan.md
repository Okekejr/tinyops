## AI Context Summary

- **Purpose**: Wire existing Zod schemas into schedule endpoints, add missing guards, and harden freeze window UX with client-side validation, field constraints, and confirmation flows
- **Use When**: Implementing issue #243 — schedule endpoints bypass Zod validation
- **Key Components**: schedules.controller.ts, freeze-window-form.tsx, quick-freeze-popover.tsx, freeze-window-list.tsx, schedule-schema.ts
- **Critical Dependencies**: `@tinyops/shared` (Zod schemas), `validate()` helper, RoleFreshnessGuard, RolesGuard, Roles decorator, ConfirmationModal
- **Common Patterns**: `validate(schema, body)` for backend, `schema.safeParse()` for frontend, `@UseGuards(JwtGuard, RoleFreshnessGuard, OrgGuard, RolesGuard)` + `@Roles('owner', 'admin')` for write endpoints
- **Related Files**: `.context/reviews/issue-243-triple-review.md`, `packages/shared/src/validation/schedule-schema.ts`, `apps/api/src/common/validate.ts`

# Schedule Zod Validation & UX Hardening — Implementation Plan

## Skills To Be Used

- **manage-tests**: Phases 1, 2, and 3 for controller tests, schema edge-case tests, and component validation tests

## Overview

Three schedule endpoints bypass existing Zod schemas, allowing malformed input (inverted dates, unbounded durations, unlimited text) into the database. The guard stack is also incomplete — missing `RoleFreshnessGuard` and `RolesGuard` that all other write controllers use. The frontend lacks client-side schema validation, field constraints, and confirmation flows for safety-critical actions.

This plan addresses ALL findings from the triple review (Business, UX, Consumer) across 4 phases, all shipping in one PR.

## Current State Analysis

### Backend

- **`schedules.controller.ts:23`** — Uses only `@UseGuards(JwtGuard, OrgGuard)`. Missing `RoleFreshnessGuard` (stale role check) and `RolesGuard` (role-based access). Every other write controller uses all 4 guards.
- **`schedules.controller.ts:76-83`** — `POST /freeze-windows` does manual `if (!body.name)` and `if (!body.startsAt || !body.endsAt)` checks. Bypasses `createFreezeWindowSchema` which validates: datetime format, `endsAt > startsAt` ordering, name 1-100 chars, description max 500 chars.
- **`schedules.controller.ts:119-133`** — `POST /freeze-windows/quick` does manual `if (!body.durationMinutes || body.durationMinutes <= 0)`. Bypasses `quickFreezeSchema` which enforces `max(43200)` (30 days) and `reason.max(500)`. NaN passes the manual check (`NaN <= 0 === false`).
- **`schedules.controller.ts:98-106`** — `PUT /freeze-windows/:id` correctly uses `validate(updateFreezeWindowSchema, body)`. This is the pattern to follow.
- **`schedules.controller.ts:57-69`** — `PUT /timezone` does manual IANA validation. Could use `setTimezoneSchema`.
- **`schedules.controller.ts:36-43`** — `PUT /business-hours` does manual `if (!body.schedule)`. Could use `businessHoursSchema`.

### Frontend

- **`freeze-window-form.tsx:42-46`** — Ad-hoc `isValid` check: `name.trim() && (type === 'one-time' ? startsAt && endsAt && new Date(endsAt) > new Date(startsAt) && new Date(endsAt) > new Date() : true)`. No name length, no description length, recurring type has zero validation (`: true`).
- **`freeze-window-form.tsx:116,121`** — Name and description inputs have no `maxLength`, no character counters.
- **`freeze-window-form.tsx:146,150`** — Datetime inputs have no `min` constraint linking end to start.
- **`quick-freeze-popover.tsx:151-160`** — Custom duration input has `min="1"` but no `max`. No hint about the 30-day cap.
- **`quick-freeze-popover.tsx:172-177`** — Reason input has no `maxLength`.
- **`quick-freeze-popover.tsx:74-101`** — `handleActivate` fires immediately on click with no confirmation step.
- **`freeze-window-list.tsx:180-204`** — Three-dot menu has "End Early" and "Delete" but no "Edit" option.

### Schemas (already complete)

- **`schedule-schema.ts:17-24`** — `freezeWindowFields`: name min(1) max(100), description max(500), startsAt/endsAt datetime, isRecurring boolean, recurrenceRule record.
- **`schedule-schema.ts:26-29`** — `createFreezeWindowSchema`: refine `endsAt > startsAt`.
- **`schedule-schema.ts:40-43`** — `quickFreezeSchema`: `z.coerce.number().positive().max(43200)`, `reason.max(500)`.
- **`schedule-schema.ts:13-15`** — `setTimezoneSchema`: IANA timezone validation.
- **`schedule-schema.ts:45-50`** — `businessHoursSchema`: record with at least one day.

### Key Discoveries

- `validate()` at `apps/api/src/common/validate.ts:5-27` returns typed data on success, throws `AppException` with `{ fields: { path: 'message' } }` on failure.
- `@Roles` decorator at `apps/api/src/modules/auth/decorators/roles.decorator.ts:4` uses `SetMetadata(ROLES_KEY, roles)`.
- `RoleFreshnessGuard` at `apps/api/src/modules/auth/guards/role-freshness.guard.ts` — always hits DB for write operations (POST/PUT/DELETE), uses 5-min cache for reads.
- `RolesGuard` at `apps/api/src/modules/auth/guards/roles.guard.ts` — pass-through if no `@Roles()` found, throws FORBIDDEN if role doesn't match.
- `ConfirmationModal` at `apps/web/src/components/ui/confirmation-modal.tsx` — supports `variant: 'danger' | 'warning'`, custom icons, confirming state.
- Shared schemas export from `packages/shared/src/index.ts:41` — `export * from './validation/schedule-schema'`.
- Frontend already imports from `@tinyops/shared` — e.g., `ruleSchema.safeParse()` in `apps/web/src/lib/rule-yaml.ts:186`.
- `showErrorToast` handles `VALIDATION_FAILED` — it extracts the FIRST field error from `details.fields` and shows it as a toast. It does NOT show inline field-level errors; that is a new enhancement in Phase 2.
- `updateFreezeWindow` already exists in `apps/web/src/lib/api-client.ts:394-395` with signature `(id: string, data: Record<string, unknown>) => request<FreezeWindow>(...)`. No need to add it.

## Known Limitations (Acknowledged, Not Addressed Here)

- **`recurrenceRule` has no typed validation** — the schema uses `z.record(z.unknown()).optional()`, so any object shape passes. A follow-up should add a typed `RecurrenceRule` Zod schema with `frequency`, `daysOfWeek`, `startTime`, `endTime` fields. The `as Parameters<...>` cast in the controller is a pragmatic workaround matching the existing codebase pattern.
- **Type casts between Zod output and service parameters** — `validate()` returns `Record<string, unknown>` for `recurrenceRule` and `schedule`, but the services expect typed interfaces (`RecurrenceRule`, `BusinessHoursSchedule`). The `as` cast is the established pattern (also used on line 83 and 105 of the current controller). Both casts are safe at runtime because the Zod schemas enforce the correct shape — TypeScript just cannot prove it without a tighter schema definition.

## What We're NOT Doing

- No database migration (no schema changes)
- No new API endpoints
- No overlap detection for freeze windows (low priority polish)
- No start/end notification system (separate feature)
- No freeze window history/archive view (separate feature)
- No changes to the `validate()` helper itself
- No duplicate action for expired freeze windows

---

## Phase 1: Backend — Wire Schemas & Fix Guards

### Overview
Replace manual validation with `validate()` calls using existing schemas. Add missing guards and role decorators. Also wire `setTimezoneSchema` and `businessHoursSchema` for consistency.

### Implementation

#### 1. Fix guard stack and add role decorator
**File**: `apps/api/src/modules/schedules/schedules.controller.ts`
**Lines**: 1-24

Add imports for `RoleFreshnessGuard`, `RolesGuard`, `Roles`, and missing schemas. Update class-level `@UseGuards` to include all 4 guards:

```typescript
import {
  Controller,
  Get,
  Post,
  Put,
  Delete,
  Param,
  Body,
  UseGuards,
  Req,
  HttpStatus,
} from '@nestjs/common';
import { JwtGuard, type AuthenticatedRequest } from '../auth/guards/jwt.guard';
import { RoleFreshnessGuard } from '../auth/guards/role-freshness.guard';
import { OrgGuard } from '../auth/guards/org.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { BusinessHoursService } from './business-hours.service';
import { FreezeWindowService } from './freeze-window.service';
import {
  createFreezeWindowSchema,
  updateFreezeWindowSchema,
  quickFreezeSchema,
  setTimezoneSchema,
  businessHoursSchema,
} from '@tinyops/shared';
import { AppException } from '../../common/app-exception';
import { validate } from '../../common/validate';

@Controller('api/schedules')
@UseGuards(JwtGuard, RoleFreshnessGuard, OrgGuard, RolesGuard)
export class SchedulesController {
```

**Note:** `HttpStatus` and `AppException` are still needed — `getFreezeWindow` (line 94) uses both for its NOT_FOUND check. Do NOT remove these imports.

#### 2. Wire `businessHoursSchema` into PUT /business-hours
**File**: `apps/api/src/modules/schedules/schedules.controller.ts`
**Lines**: 36-43

Replace manual check with schema validation:

```typescript
@Put('business-hours')
@Roles('owner', 'admin')
async upsertBusinessHours(
  @Req() req: AuthenticatedRequest,
  @Body() body: Record<string, unknown>,
) {
  const { schedule } = validate(businessHoursSchema, body);
  return this.businessHoursService.upsert(req.user.orgId, schedule as BusinessHoursSchedule);
}
```

Import `BusinessHoursSchedule` from `@tinyops/shared` (add to the existing import block). The cast is needed because `businessHoursSchema` uses `z.record(z.unknown())` which outputs `Record<string, unknown>`, but the service expects the typed `BusinessHoursSchedule`. Same pragmatic cast pattern used for `recurrenceRule`.

#### 3. Wire `setTimezoneSchema` into PUT /timezone
**File**: `apps/api/src/modules/schedules/schedules.controller.ts`
**Lines**: 57-69

Replace manual IANA check with schema validation:

```typescript
@Put('timezone')
@Roles('owner', 'admin')
async setTimezone(
  @Req() req: AuthenticatedRequest,
  @Body() body: Record<string, unknown>,
) {
  const { timezone } = validate(setTimezoneSchema, body);
  return this.businessHoursService.setOrgTimezone(req.user.orgId, timezone);
}
```

#### 4. Wire `createFreezeWindowSchema` into POST /freeze-windows
**File**: `apps/api/src/modules/schedules/schedules.controller.ts`
**Lines**: 76-84

Replace manual checks with schema validation:

```typescript
@Post('freeze-windows')
@Roles('owner', 'admin')
async createFreezeWindow(
  @Req() req: AuthenticatedRequest,
  @Body() body: Record<string, unknown>,
) {
  const input = validate(createFreezeWindowSchema, body);
  return this.freezeWindowService.create(
    req.user.orgId,
    input as Parameters<FreezeWindowService['create']>[1],
    req.user.userId,
  );
}
```

#### 5. Wire `quickFreezeSchema` into POST /freeze-windows/quick
**File**: `apps/api/src/modules/schedules/schedules.controller.ts`
**Lines**: 119-133

Replace manual check with schema validation:

```typescript
@Post('freeze-windows/quick')
@Roles('owner', 'admin')
async quickFreeze(
  @Req() req: AuthenticatedRequest,
  @Body() body: Record<string, unknown>,
) {
  const { durationMinutes, reason } = validate(quickFreezeSchema, body);
  return this.freezeWindowService.quickFreeze(
    req.user.orgId,
    durationMinutes,
    reason,
    req.user.userId,
  );
}
```

#### 6. Add `@Roles` to other write endpoints
**File**: `apps/api/src/modules/schedules/schedules.controller.ts`

Add `@Roles('owner', 'admin')` to:
- `updateFreezeWindow` (PUT /freeze-windows/:id)
- `deleteFreezeWindow` (DELETE /freeze-windows/:id)

**Do NOT add `@Roles` to `endFreezeWindowEarly`** (POST /freeze-windows/:id/end) — this is a safety valve that any authenticated org member should be able to use during an incident, consistent with how `policies.controller.ts` treats `activate`/`deactivate` (no `@Roles` restriction). During an incident, a member should be able to unblock deployments without waiting for an admin.

Read endpoints (GET) require no `@Roles` — `RolesGuard` passes through when no roles are specified.

### Tests (write alongside implementation — TDD)

#### Unit Tests
**File**: `apps/api/src/modules/schedules/schedules.controller.test.ts`

Expand existing test file. Current tests only cover `updateFreezeWindow`. Add:

```
describe('createFreezeWindow')
  - accepts valid freeze window input (name, startsAt, endsAt as ISO datetimes)
  - rejects missing name (AppException with VALIDATION_FAILED)
  - rejects name exceeding 100 characters
  - rejects endsAt before startsAt
  - rejects invalid datetime format for startsAt
  - rejects description exceeding 500 characters
  - calls freezeWindowService.create with validated input

describe('quickFreeze')
  - accepts valid durationMinutes (e.g. 60)
  - accepts string durationMinutes via coercion (e.g. '30')
  - rejects durationMinutes of 0
  - rejects negative durationMinutes
  - rejects durationMinutes exceeding 43200
  - rejects NaN durationMinutes
  - rejects reason exceeding 500 characters
  - calls freezeWindowService.quickFreeze with validated input

describe('upsertBusinessHours')
  - accepts valid schedule object
  - rejects empty schedule object
  - rejects missing schedule field

describe('setTimezone')
  - accepts valid IANA timezone (e.g. 'America/New_York')
  - rejects invalid timezone string
  - rejects empty timezone
```

### Success Criteria

#### Automated Verification
- [ ] `pnpm --filter @tinyops/api test` — all tests pass including new ones
- [ ] `pnpm --filter @tinyops/api typecheck` — no type errors
- [ ] Manual validation code is fully removed (no `if (!body.name)` etc.)
- [ ] `HttpStatus` and `AppException` imports retained (still used by `getFreezeWindow` NOT_FOUND check)

#### Manual Verification
- [ ] POST /freeze-windows with inverted dates returns 400 with `{ code: "VALIDATION_FAILED", details: { fields: { endsAt: "End time must be after start time" } } }`
- [ ] POST /freeze-windows/quick with durationMinutes: 99999 returns 400
- [ ] POST /freeze-windows/quick with durationMinutes: NaN returns 400
- [ ] POST /freeze-windows as a `member` role user returns 403
- [ ] POST /freeze-windows/:id/end as a `member` role user succeeds (safety valve, no role restriction)

---

## Phase 2: Frontend — Client-Side Zod Validation, Field Constraints & Accessibility

### Overview
Import shared Zod schemas on the frontend. Replace ad-hoc `isValid` logic with `safeParse()`. Add field constraints (maxLength, min on datetime), character counters, field-level inline errors with `aria-describedby`, and fix critical accessibility gaps (ARIA roles, focus trap, keyboard handling) in both the FreezeWindowForm modal and QuickFreezePopover.

### Implementation

#### 1. Add field-level validation to FreezeWindowForm
**File**: `apps/web/src/components/schedules/freeze-window-form.tsx`

**Import the shared schema and motion utilities:**
```typescript
import { createFreezeWindowSchema } from '@tinyops/shared';
import { useReducedMotion } from 'framer-motion';
import { ApiError } from '@/lib/api-client';
```

**Add field error state and reduced motion (after line 40):**
```typescript
const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
const shouldReduceMotion = useReducedMotion();
```

**Replace the ad-hoc `isValid` with schema-based validation on blur/submit:**

The approach: validate the full payload with `createFreezeWindowSchema.safeParse()` in `handleCreate`. For inline feedback, validate individual fields on blur.

**Clear field errors on change** (prevents stale errors when user fixes input without blurring):
```typescript
const clearFieldError = (field: string) => {
  setFieldErrors((prev) => { const { [field]: _, ...rest } = prev; return rest; });
};
```

On blur handler for name:
```typescript
const validateName = () => {
  if (!name.trim()) {
    setFieldErrors((prev) => ({ ...prev, name: 'Name is required' }));
  } else if (name.length > 100) {
    setFieldErrors((prev) => ({ ...prev, name: 'Name must be 100 characters or fewer' }));
  } else {
    clearFieldError('name');
  }
};
```

On blur handler for description:
```typescript
const validateDescription = () => {
  if (description.length > 500) {
    setFieldErrors((prev) => ({ ...prev, description: 'Description must be 500 characters or fewer' }));
  } else {
    clearFieldError('description');
  }
};
```

**Full client-side schema validation on submit** (replace current `handleCreate` lines 52-97):
```typescript
const handleCreate = async () => {
  setCreating(true);
  try {
    let payload: Record<string, unknown>;
    if (type === 'one-time') {
      payload = {
        name,
        description: description || undefined,
        startsAt: new Date(startsAt).toISOString(),
        endsAt: new Date(endsAt).toISOString(),
      };
    } else {
      // ... recurring logic (unchanged) ...
      payload = { name, description: description || undefined, startsAt: ..., endsAt: ..., isRecurring: true, recurrenceRule: ... };
    }

    const result = createFreezeWindowSchema.safeParse(payload);
    if (!result.success) {
      const errors: Record<string, string> = {};
      for (const issue of result.error.issues) {
        const key = issue.path[0] as string;
        if (!errors[key]) errors[key] = issue.message;
      }
      setFieldErrors(errors);
      return;
    }

    await apiClient.createFreezeWindow(result.data as Parameters<typeof apiClient.createFreezeWindow>[0]);
    toast.success('Freeze window created. Rules that skip during freezes will respect this schedule.');
    onCreated();
  } catch (e) {
    showErrorToast(e);
  } finally {
    setCreating(false);
  }
};
```

**Keep the basic `isValid` for button disable state** — but now it's just a quick UI check, the real validation is in handleCreate. Note: recurring fields have defaults (`startTime='16:00'`, `endTime='09:00'`), so we also check for non-zero-duration to prevent degenerate windows:
```typescript
const isRecurringValid = startTime && endTime
  && !(startDay === endDay && startTime === endTime)   // zero-duration
  && !(startDay === endDay && startTime > endTime);    // negative-duration within single day (would wrap to ~7 days)
const isValid = name.trim() && name.length <= 100 && (
  type === 'one-time'
    ? startsAt && endsAt && new Date(endsAt) > new Date(startsAt) && new Date(endsAt) > new Date()
    : isRecurringValid
);
```

**Validate the recurring payload with `safeParse` too** — the `handleCreate` code above shows `// ... recurring logic (unchanged) ...`. The full recurring branch must also validate:
```typescript
} else {
  // ... existing daysInRange computation unchanged ...
  payload = {
    name,
    description: description || undefined,
    startsAt: startsAtDate.toISOString(),
    endsAt: endsAtDate.toISOString(),
    isRecurring: true,
    recurrenceRule: { frequency: 'weekly', daysOfWeek: daysInRange, startTime, endTime },
  };
}

const result = createFreezeWindowSchema.safeParse(payload);
// ... same error handling as one-time path ...
```

**Add `maxLength` to inputs and character counters:**

Name input (line 116) — with `aria-describedby`, `aria-invalid`, error icon, and counter only near limit:
```tsx
<div>
  <label htmlFor="fw-name" className="text-xs text-content-secondary mb-1 block">Name</label>
  <input
    id="fw-name"
    value={name}
    onChange={(e) => { setName(e.target.value); clearFieldError('name'); }}
    onBlur={validateName}
    placeholder="Holiday freeze"
    maxLength={100}
    aria-invalid={!!fieldErrors.name}
    aria-describedby={fieldErrors.name ? 'fw-name-error' : undefined}
    className={cn(inputClass, fieldErrors.name && 'border-danger/60 focus:ring-danger/30 focus:border-danger/40')}
  />
  <div className="flex justify-between mt-1">
    {fieldErrors.name
      ? <p id="fw-name-error" className="text-xs text-danger flex items-center gap-1" role="alert"><AlertCircle className="h-3 w-3 shrink-0" />{fieldErrors.name}</p>
      : <span />}
    {name.length > 70 && (
      <span className={cn('text-2xs', name.length > 90 ? 'text-warning' : 'text-content-tertiary')}>{name.length}/100</span>
    )}
  </div>
</div>
```

Description input (line 121) — same pattern:
```tsx
<div>
  <label htmlFor="fw-desc" className="text-xs text-content-secondary mb-1 block">Description (optional)</label>
  <input
    id="fw-desc"
    value={description}
    onChange={(e) => { setDescription(e.target.value); clearFieldError('description'); }}
    onBlur={validateDescription}
    placeholder="Notes..."
    maxLength={500}
    aria-invalid={!!fieldErrors.description}
    aria-describedby={fieldErrors.description ? 'fw-desc-error' : undefined}
    className={cn(inputClass, fieldErrors.description && 'border-danger/60 focus:ring-danger/30 focus:border-danger/40')}
  />
  <div className="flex justify-between mt-1">
    {fieldErrors.description
      ? <p id="fw-desc-error" className="text-xs text-danger flex items-center gap-1" role="alert"><AlertCircle className="h-3 w-3 shrink-0" />{fieldErrors.description}</p>
      : <span />}
    {description.length > 400 && (
      <span className={cn('text-2xs', description.length > 450 ? 'text-warning' : 'text-content-tertiary')}>{description.length}/500</span>
    )}
  </div>
</div>
```

**Import `AlertCircle` from Lucide** alongside the existing `X` import.

**Constrain end datetime `min` to start value** (line 150):
```tsx
<input type="datetime-local" value={endsAt} min={startsAt} onChange={(e) => setEndsAt(e.target.value)} className={inputClass} />
```

**Show field-level errors from server** — the `showErrorToast(e)` already handles VALIDATION_FAILED. For additional field-level display, parse `ApiError.details.fields` in the catch block:
```typescript
} catch (e) {
  if (e instanceof ApiError && e.code === 'VALIDATION_FAILED' && e.details?.fields) {
    setFieldErrors(e.details.fields as Record<string, string>);
  } else {
    showErrorToast(e);
  }
}
```

#### 2. Fix FreezeWindowForm modal accessibility (WCAG blocker)
**File**: `apps/web/src/components/schedules/freeze-window-form.tsx`

The current modal (`div.fixed.inset-0`) has zero ARIA semantics — no `role`, no focus trap, no Escape handling. Model after `ConfirmationModal` which implements all of these correctly.

**Add to the outer overlay `div`:**
```tsx
<div
  className="fixed inset-0 z-50 flex items-center justify-center bg-black/50"
  onClick={onClose}
>
```

**Add to the inner `motion.div` panel:**
```tsx
<motion.div
  initial={shouldReduceMotion ? {} : { opacity: 0, scale: 0.95 }}
  animate={{ opacity: 1, scale: 1 }}
  transition={shouldReduceMotion ? { duration: 0 } : undefined}
  className="w-full max-w-md rounded-xl border border-edge bg-surface-primary p-6 shadow-xl"
  onClick={(e) => e.stopPropagation()}
  role="dialog"
  aria-modal="true"
  aria-labelledby="fw-form-title"
>
```

**Add title id:**
```tsx
<h3 id="fw-form-title" className="text-sm font-semibold text-content-primary">
  {editWindow ? 'Edit Freeze Window' : 'New Freeze Window'}
</h3>
```

**Add focus trap and Escape handler** (useEffect, matching ConfirmationModal pattern). Note: Escape calls `handleClose` (which includes dirty-state check from Phase 3), not raw `onClose`. The `showDiscardConfirm` guard prevents a double-fire when the nested discard ConfirmationModal is open (both modals have document-level keydown listeners — without this guard, Escape would close the discard modal then immediately reopen it):
```typescript
const cancelRef = useRef<HTMLButtonElement>(null);

const stableHandleClose = useCallback(() => {
  if (isDirty) { setShowDiscardConfirm(true); return; }
  onClose();
}, [isDirty, onClose]);

useEffect(() => {
  cancelRef.current?.focus();
  const handler = (e: KeyboardEvent) => {
    if (e.key === 'Escape' && !creating && !showDiscardConfirm) stableHandleClose();
  };
  document.addEventListener('keydown', handler);
  return () => document.removeEventListener('keydown', handler);
}, [creating, showDiscardConfirm, stableHandleClose]);
```

Add `ref={cancelRef}` to the Cancel button. A full focus trap (Tab cycling) should be implemented following the same pattern as `ConfirmationModal:52-65`.

#### 3. Add field constraints and accessibility to QuickFreezePopover
**File**: `apps/web/src/components/schedules/quick-freeze-popover.tsx`

**Import schema:**
```typescript
import { quickFreezeSchema } from '@tinyops/shared';
```

**Add cancelled-flag cleanup to the existing useEffect** (lines 48-65 of `quick-freeze-popover.tsx`). The current useEffect has no cleanup, so React Strict Mode dev double-mount calls setState on the unmounted first instance. Add the same pattern used in Phase 4 for FreezeWindowForm:
```typescript
useEffect(() => {
  let cancelled = false;
  Promise.all([
    apiClient.getTimezone(),
    apiClient.getRules(),
  ]).then(([tz, rulesRes]) => {
    if (cancelled) return;
    setOrgTimezone(tz.timezone);
    setTomorrow9amMinutes(minutesUntilTomorrow9am(tz.timezone));
    const count = (rulesRes.data ?? []).filter((r) => {
      const guard = (r as unknown as { scheduleGuard: Record<string, unknown> | null }).scheduleGuard;
      return guard?.excludeFreezeWindows;
    }).length;
    setAffectedCount(count);
  }).catch(() => {
    if (cancelled) return;
    setTomorrow9amMinutes(minutesUntilTomorrow9am('UTC'));
    setAffectedCount(0);
  });
  return () => { cancelled = true; };
}, []);
```

**Fix popover accessibility** — add ARIA role, Escape handling, click-outside-to-close, and auto-focus:
```tsx
<motion.div
  initial={{ opacity: 0, y: -4 }}
  animate={{ opacity: 1, y: 0 }}
  className="absolute right-0 top-10 z-20 w-80 max-w-[calc(100vw-2rem)] rounded-xl border border-edge bg-surface-primary p-4 shadow-xl"
  role="dialog"
  aria-label="Quick freeze configuration"
>
```

Add Escape handler:
```typescript
useEffect(() => {
  const handler = (e: KeyboardEvent) => {
    if (e.key === 'Escape') onClose();
  };
  document.addEventListener('keydown', handler);
  return () => document.removeEventListener('keydown', handler);
}, [onClose]);
```

Add click-outside-to-close in the parent (`freeze-window-list.tsx`):
```tsx
// In FreezeWindowList, add a click-outside handler when popover is open
useEffect(() => {
  if (!showQuickFreeze) return;
  const handler = (e: MouseEvent) => {
    if (!(e.target as HTMLElement).closest('[role="dialog"]') && !(e.target as HTMLElement).closest('[data-quick-freeze-trigger]')) {
      setShowQuickFreeze(false);
    }
  };
  document.addEventListener('mousedown', handler);
  return () => document.removeEventListener('mousedown', handler);
}, [showQuickFreeze]);
```

**Add duration unit selector** to replace raw minutes input — this is the biggest usability improvement. Users think in hours/days, not minutes:
```tsx
{showCustom && (
  <div className="mb-3">
    <div className="flex items-center gap-2">
      <input
        type="number"
        min="1"
        max={customUnit === 'minutes' ? 43200 : customUnit === 'hours' ? 720 : 30}
        value={customValue}
        onChange={(e) => setCustomValue(e.target.value)}
        placeholder={customUnit === 'minutes' ? '60' : customUnit === 'hours' ? '4' : '2'}
        className="w-20 h-8 px-2.5 rounded-lg bg-surface-secondary border border-edge text-xs text-content-primary focus:outline-none focus:ring-2 focus:ring-accent/30"
      />
      <select
        value={customUnit}
        onChange={(e) => setCustomUnit(e.target.value as 'minutes' | 'hours' | 'days')}
        className="h-8 px-2 rounded-lg bg-surface-secondary border border-edge text-xs text-content-primary"
      >
        <option value="minutes">minutes</option>
        <option value="hours">hours</option>
        <option value="days">days</option>
      </select>
    </div>
```

Add state for unit selector:
```typescript
const [customValue, setCustomValue] = useState('');
const [customUnit, setCustomUnit] = useState<'minutes' | 'hours' | 'days'>('hours');
```

Update `effectiveMinutes` computation:
```typescript
const customMinutesComputed = (() => {
  const val = parseInt(customValue, 10) || 0;
  if (customUnit === 'hours') return val * 60;
  if (customUnit === 'days') return val * 1440;
  return val;
})();
const effectiveMinutes = showCustom ? customMinutesComputed : selected;
```

Show human-readable conversion and max hint:
```tsx
    {effectiveMinutes != null && effectiveMinutes > 0 && (
      <p className="text-2xs text-content-tertiary mt-1">
        = {effectiveMinutes >= 1440
          ? `${Math.floor(effectiveMinutes / 1440)}d ${Math.floor((effectiveMinutes % 1440) / 60)}h`
          : effectiveMinutes >= 60
            ? `${Math.floor(effectiveMinutes / 60)}h ${effectiveMinutes % 60}m`
            : `${effectiveMinutes}m`}
        {effectiveMinutes > 43200 && (
          <span className="text-danger ml-1">Exceeds 30-day maximum</span>
        )}
      </p>
    )}
    <p className="text-2xs text-content-tertiary mt-0.5">Max: 30 days</p>
  </div>
)}
```

**Add `maxLength` to reason input** (line 172-177):
```tsx
<div className="mb-3">
  <input
    value={reason}
    onChange={(e) => setReason(e.target.value)}
    placeholder="e.g. Release deployment"
    maxLength={500}
    className="w-full h-8 px-2.5 rounded-lg bg-surface-secondary border border-edge text-xs text-content-primary placeholder:text-content-tertiary focus:outline-none focus:ring-2 focus:ring-accent/30"
  />
  {reason.length > 400 && (
    <span className="text-2xs text-content-tertiary mt-0.5 block text-right">{reason.length}/500</span>
  )}
</div>
```

**Add client-side schema validation in handleActivate** (line 74):
```typescript
const handleActivate = async () => {
  if (!effectiveMinutes || effectiveMinutes <= 0) return;

  const result = quickFreezeSchema.safeParse({
    durationMinutes: effectiveMinutes,
    reason: reason || undefined,
  });
  if (!result.success) {
    const firstError = result.error.issues[0]?.message ?? 'Invalid input';
    toast.error(firstError);
    return;
  }

  setActivating(true);
  // ... rest of activation logic unchanged
```

**Disable button when over max:**
```tsx
disabled={!effectiveMinutes || effectiveMinutes <= 0 || effectiveMinutes > 43200 || activating}
```

### Tests (write alongside implementation — TDD)

#### Unit Tests
**File**: `apps/web/src/components/schedules/freeze-window-form.test.tsx` (new)

Test the validation logic extracted into testable functions:

```
describe('FreezeWindowForm validation')
  - disables Create button when name is empty
  - disables Create button when name exceeds 100 chars
  - shows character counter for name when > 70 chars (threshold)
  - shows character counter for description when > 400 chars (threshold)
  - clears field errors on onChange (not just blur)
  - shows "End must be after start" when endsAt < startsAt
  - shows "End must be in the future" when endsAt is past
  - constrains end datetime min to start value
  - validates full payload with createFreezeWindowSchema before submit
  - validates recurring payload with createFreezeWindowSchema before submit
  - displays server-side field errors inline on VALIDATION_FAILED
  - error messages have aria-describedby linking to input
  - inputs have aria-invalid when error present
  - error messages include AlertCircle icon (not color-only)

describe('FreezeWindowForm accessibility')
  - modal has role="dialog" and aria-modal="true"
  - modal has aria-labelledby pointing to title
  - Escape key closes the modal
  - reduced motion preference disables scale animation
  - focus moves to Cancel button on open
```

**File**: `apps/web/src/components/schedules/quick-freeze-popover.test.tsx` (new)

```
describe('QuickFreezePopover validation')
  - shows max hint text "Max: 30 days"
  - shows human-readable duration for custom input
  - unit selector converts hours/days to minutes correctly
  - shows "Exceeds 30-day maximum" when computed > 43200
  - disables Activate button when computed > 43200
  - adds maxLength="500" to reason input
  - validates with quickFreezeSchema before submit

describe('QuickFreezePopover accessibility')
  - popover has role="dialog" with aria-label
  - Escape key closes popover
  - max-w-[calc(100vw-2rem)] prevents mobile overflow
```

### Success Criteria

#### Automated Verification
- [ ] `pnpm --filter @tinyops/web typecheck` — no type errors
- [ ] `pnpm --filter @tinyops/web test` — all tests pass
- [ ] `@tinyops/shared` schemas imported and used in both components

#### Manual Verification
- [ ] Name input shows character counter near limit (>70 chars), stops at 100
- [ ] Description input shows counter near limit (>400 chars), stops at 500
- [ ] Field errors clear immediately when user starts typing (not waiting for blur)
- [ ] End datetime picker cannot select a date before start
- [ ] Custom duration unit selector works (minutes/hours/days)
- [ ] Custom duration > 30 days shows red "Exceeds 30-day maximum" and disables button
- [ ] Reason input stops at 500 chars with counter
- [ ] Invalid form submission shows inline field errors with error icon, not just toast
- [ ] Error messages are linked to inputs via aria-describedby (verify with screen reader)
- [ ] Server validation errors display inline under the relevant field
- [ ] FreezeWindowForm modal closes on Escape key
- [ ] FreezeWindowForm modal has role="dialog" (inspect DOM)
- [ ] QuickFreezePopover closes on Escape key and click-outside

---

## Phase 3: Frontend — Role Gating, Confirmation Flows & Edit Support

### Overview
Add frontend role gating so members don't see buttons they can't use. Add confirmation steps to Quick Freeze activation and End Early (both safety-critical). Add an "Edit" option to the freeze window list. Add dirty-state warning when closing the edit form.

### Implementation

#### 0. Add frontend role gating to schedules page (Blocker fix)
**File**: `apps/web/src/components/schedules/freeze-window-list.tsx`

Without this, members see all action buttons, fill out forms, and hit 403 errors. This is the pattern used in `deploy-safety/page.tsx`.

**Import the permissions hook:**
```typescript
import { usePermissions } from '@/hooks/use-permissions';
```

**Get the permission check:**
```typescript
const { canManageOrg } = usePermissions();
```

**Hide write actions for non-admin users:**
```tsx
{/* Only show New Freeze Window and Quick Freeze to admins/owners */}
{canManageOrg && (
  <div className="flex items-center gap-2">
    <Button size="sm" onClick={() => setShowForm(true)}>
      <Plus className="h-3.5 w-3.5" /> New Freeze Window
    </Button>
    <div className="relative">
      <Button size="sm" variant="secondary" onClick={() => setShowQuickFreeze(!showQuickFreeze)} data-quick-freeze-trigger>
        <Zap className="h-3.5 w-3.5" /> Quick Freeze
      </Button>
      {showQuickFreeze && <QuickFreezePopover ... />}
    </div>
  </div>
)}
```

**Hide Edit and Delete in the three-dot menu** — only show to admins/owners:
```tsx
{canManageOrg && (status === 'scheduled' || status === 'active') && (
  <button onClick={() => { setEditTarget(w); setMenuOpen(null); }} ...>Edit</button>
)}
{canManageOrg && (
  <button onClick={() => { setDeleteTarget(w); setMenuOpen(null); }} ...>Delete</button>
)}
```

**"End Early" remains visible to ALL users** — it's a safety valve (no `@Roles` restriction on the backend).

**File**: `apps/web/src/components/schedules/active-freeze-banner.tsx`

The banner's "End Early" button is also available to all users (consistent with backend). The banner already has an inline two-step confirmation (lines 71-88). Add `aria-live="assertive"` to the confirmation content swap so screen readers announce the state change:

```tsx
{showConfirm && (
  <div aria-live="assertive" className="flex items-center gap-3">
    <p className="text-xs text-warning">Rules will resume immediately.</p>
    <Button variant="ghost" size="xs" onClick={() => setShowConfirm(false)}>Cancel</Button>
    <Button variant="danger" size="xs" onClick={handleConfirmEnd} disabled={ending}>
      {ending ? 'Ending...' : 'Confirm'}
    </Button>
  </div>
)}
```

**Show a read-only notice for members** when the action buttons are hidden:
```tsx
{!canManageOrg && (
  <p className="text-2xs text-content-tertiary">Only admins and owners can manage freeze windows.</p>
)}
```

#### 1. Add confirmation step to QuickFreezePopover
**File**: `apps/web/src/components/schedules/quick-freeze-popover.tsx`

Add confirmation state:
```typescript
const [showConfirm, setShowConfirm] = useState(false);
```

Replace the current "Activate Freeze" button flow. When user clicks "Activate Freeze", show a confirmation bar instead of immediately calling the API:

Use `AnimatePresence` for smooth transition between states. Use the friendly duration label (not raw minutes) and guard null checks:

```tsx
// Helper to format minutes as human-readable
const formatMinutes = (m: number) =>
  m >= 1440 ? `${Math.floor(m / 1440)}d ${Math.floor((m % 1440) / 60)}h`
  : m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m`
  : `${m}m`;

// Get the display label — use the friendly preset name if available
const durationLabel = !showCustom && selected
  ? durations.find((d) => d.minutes === selected)?.label ?? formatMinutes(selected)
  : effectiveMinutes ? formatMinutes(effectiveMinutes) : '';
```

```tsx
<AnimatePresence mode="wait">
  {!showConfirm ? (
    <motion.div key="buttons" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="flex justify-end gap-2">
      <Button variant="ghost" size="sm" onClick={onClose}>Cancel</Button>
      <Button
        variant="danger"
        size="sm"
        onClick={() => setShowConfirm(true)}
        disabled={!effectiveMinutes || effectiveMinutes <= 0 || effectiveMinutes > 43200 || activating}
      >
        Activate Freeze
      </Button>
    </motion.div>
  ) : (
    <motion.div key="confirm" initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0 }}
      className="rounded-lg bg-warning/5 border border-warning/20 p-2.5 space-y-2" role="alert" aria-live="assertive">
      <div className="flex items-start gap-2">
        <AlertTriangle className="h-3.5 w-3.5 text-warning shrink-0 mt-0.5" />
        <p className="text-2xs text-content-secondary">
          {affectedCount != null && affectedCount > 0
            ? `${affectedCount} rule${affectedCount !== 1 ? 's' : ''} will be paused for ${durationLabel}.`
            : 'No rules currently use freeze window constraints.'}
        </p>
      </div>
      <div className="flex justify-end gap-2">
        <Button variant="ghost" size="xs" onClick={() => setShowConfirm(false)}>Cancel</Button>
        <Button variant="warning" size="xs" onClick={handleActivate} disabled={activating}>
          {activating ? 'Activating...' : 'Confirm Freeze'}
        </Button>
      </div>
    </motion.div>
  )}
</AnimatePresence>
```

Import `AlertTriangle` from Lucide and `AnimatePresence` from Framer Motion.

#### 1b. Add confirmation to "End Early" action
**File**: `apps/web/src/components/schedules/freeze-window-list.tsx`

Currently `handleEndEarly` fires directly on click with no confirmation. Ending a freeze early has immediate production impact — rules resume. Use the existing `ConfirmationModal` pattern:

```typescript
const [endEarlyTarget, setEndEarlyTarget] = useState<FreezeWindow | null>(null);
const [endingEarly, setEndingEarly] = useState(false);

const confirmEndEarly = async () => {
  if (!endEarlyTarget) return;
  setEndingEarly(true);
  try {
    await apiClient.endFreezeWindowEarly(endEarlyTarget.id);
    toast.success('Freeze window ended.');
    setEndEarlyTarget(null);
    refresh();
  } catch (e) {
    showErrorToast(e);
  } finally {
    setEndingEarly(false);
  }
};
```

Replace the direct `onClick={() => handleEndEarly(w.id)}` in the menu with:
```tsx
<button onClick={() => { setEndEarlyTarget(w); setMenuOpen(null); }} ...>End Early</button>
```

Add the confirmation modal:
```tsx
<ConfirmationModal
  open={!!endEarlyTarget}
  onConfirm={confirmEndEarly}
  onCancel={() => setEndEarlyTarget(null)}
  title={`End "${endEarlyTarget?.name}" early?`}
  description={`This will immediately resume normal rule execution. ${affectedRuleCount} rule${affectedRuleCount !== 1 ? 's' : ''} will become active again.`}
  confirmLabel="End Freeze"
  confirmingLabel="Ending..."
  confirming={endingEarly}
  variant="warning"
  icon={<Clock className="h-5 w-5 text-warning" />}
  subtext={null}
/>
```

#### 2. Add "Edit" option to freeze window list
**File**: `apps/web/src/components/schedules/freeze-window-list.tsx`

Add edit state:
```typescript
const [editTarget, setEditTarget] = useState<FreezeWindow | null>(null);
```

Add "Edit" button in the three-dot menu (after line 196, before the Delete button):
```tsx
{(status === 'scheduled' || status === 'active') && (
  <button
    onClick={() => { setEditTarget(w); setMenuOpen(null); }}
    className="w-full px-3 py-1.5 text-left text-xs text-content-secondary hover:bg-surface-tertiary"
  >
    Edit
  </button>
)}
```

#### 3. Update FreezeWindowForm to support edit mode
**File**: `apps/web/src/components/schedules/freeze-window-form.tsx`

**Update Props interface:**
```typescript
interface Props {
  onClose: () => void;
  onCreated: () => void;
  editWindow?: FreezeWindow | null;
}
```

**Initialize state from `editWindow` when provided:**
```typescript
const [name, setName] = useState(editWindow?.name ?? '');
const [description, setDescription] = useState(editWindow?.description ?? '');
const [type, setType] = useState<'one-time' | 'recurring'>(editWindow?.isRecurring ? 'recurring' : 'one-time');
const [startsAt, setStartsAt] = useState(
  editWindow?.startsAt ? new Date(editWindow.startsAt).toISOString().slice(0, 16) : '',
);
const [endsAt, setEndsAt] = useState(
  editWindow?.endsAt ? new Date(editWindow.endsAt).toISOString().slice(0, 16) : '',
);
```

**Update handleCreate to handle edit vs create:**
```typescript
const handleSubmit = async () => {
  setCreating(true);
  try {
    // ... validation logic (same as Phase 2) ...

    if (editWindow) {
      await apiClient.updateFreezeWindow(editWindow.id, result.data);
      toast.success('Freeze window updated.');
    } else {
      await apiClient.createFreezeWindow(result.data);
      toast.success('Freeze window created. Rules that skip during freezes will respect this schedule.');
    }
    onCreated();
  } catch (e) {
    // ... error handling ...
  } finally {
    setCreating(false);
  }
};
```

**Update modal title and button text:**
```tsx
<h3 className="text-sm font-semibold text-content-primary">
  {editWindow ? 'Edit Freeze Window' : 'New Freeze Window'}
</h3>
// ...
<Button size="sm" onClick={handleSubmit} disabled={!isValid || creating}>
  {creating
    ? (editWindow ? 'Saving...' : 'Creating...')
    : (editWindow ? 'Save Changes' : 'Create Freeze Window')}
</Button>
```

**Disable type toggle in edit mode** with explanation text:
```tsx
<button
  key={t}
  type="button"
  onClick={() => !editWindow && setType(t)}
  disabled={!!editWindow}
  title={editWindow ? 'Type cannot be changed after creation' : undefined}
  className={cn(
    'rounded-lg px-3 py-1.5 text-xs transition-colors',
    editWindow && 'opacity-50 cursor-not-allowed',
    // ... rest of classes
  )}
>
```

If editing, show a helper below the toggle:
```tsx
{editWindow && (
  <p className="text-2xs text-content-tertiary">Type cannot be changed after creation.</p>
)}
```

**Handle 404 in edit mode** — the window may have been deleted by another user:
```typescript
} catch (e) {
  if (e instanceof ApiError && e.status === 404) {
    toast.error('This freeze window was deleted. Refreshing the list.');
    onCreated(); // triggers refresh and closes form
    return;
  }
  if (e instanceof ApiError && e.code === 'VALIDATION_FAILED' && e.details?.fields) {
    setFieldErrors(e.details.fields as Record<string, string>);
  } else {
    showErrorToast(e);
  }
}
```

**Add dirty-state warning on close** — prevent accidental loss of edits. Use a state-driven ConfirmationModal (consistent with the app's design system, not a native `window.confirm`):

```typescript
const [showDiscardConfirm, setShowDiscardConfirm] = useState(false);

const isDirty = editWindow
  ? name !== (editWindow.name ?? '') || description !== (editWindow.description ?? '')
    || startsAt !== (editWindow.startsAt ? new Date(editWindow.startsAt).toISOString().slice(0, 16) : '')
    || endsAt !== (editWindow.endsAt ? new Date(editWindow.endsAt).toISOString().slice(0, 16) : '')
  : !!(name && (description || startsAt || endsAt));
  // For create mode: only warn if name is filled AND at least one other field has content
  // (prevents prompt on single-character exploration)

const handleClose = () => {
  if (isDirty) {
    setShowDiscardConfirm(true);
    return;
  }
  onClose();
};
```

Add the discard confirmation modal at the bottom of the component:
```tsx
<ConfirmationModal
  open={showDiscardConfirm}
  onConfirm={onClose}
  onCancel={() => setShowDiscardConfirm(false)}
  title="Discard changes?"
  description="You have unsaved changes that will be lost."
  confirmLabel="Discard"
  confirmingLabel="Discarding..."
  variant="warning"
  subtext={null}
/>
```

Wire `handleClose` to the X button, Cancel button, and Escape handler instead of raw `onClose`.

**Warning when editing an active freeze window** — show an inline notice:
```tsx
{editWindow?.computedStatus === 'active' && (
  <div className="rounded-lg bg-warning/5 border border-warning/20 p-2.5 mb-4">
    <p className="text-2xs text-warning">This freeze window is currently active. Changes take effect immediately.</p>
  </div>
)}
```

#### 4. API client — `updateFreezeWindow` already exists
**File**: `apps/web/src/lib/api-client.ts:394-395`

Already present with signature `(id: string, data: Record<string, unknown>) => request<FreezeWindow>(...)`. No changes needed.

#### 5. Wire edit form in FreezeWindowList
**File**: `apps/web/src/components/schedules/freeze-window-list.tsx`

Update the form render at line 228:
```tsx
{(showForm || editTarget) && (
  <FreezeWindowForm
    onClose={() => { setShowForm(false); setEditTarget(null); }}
    onCreated={() => { setShowForm(false); setEditTarget(null); refresh(); }}
    editWindow={editTarget}
  />
)}
```

### Tests (write alongside implementation — TDD)

#### Unit Tests
**File**: `apps/web/src/components/schedules/freeze-window-list.test.tsx` (new)

```
describe('FreezeWindowList role gating')
  - hides New Freeze Window, Quick Freeze buttons for member role
  - shows read-only notice for member role
  - shows all action buttons for admin/owner role
  - hides Edit and Delete in menu for member role
  - shows End Early for ALL roles (safety valve)
```

**File**: `apps/web/src/components/schedules/quick-freeze-popover.test.tsx` (extend from Phase 2)

```
describe('QuickFreezePopover confirmation')
  - shows confirmation bar with affected rules count after clicking Activate
  - uses friendly preset label (not raw minutes) in confirmation text
  - does not call API until Confirm is clicked
  - Cancel in confirmation bar returns to initial state
  - Confirm calls quickFreeze API
  - confirmation bar has role="alert" for screen readers
  - Escape key closes popover
```

**File**: `apps/web/src/components/schedules/freeze-window-form.test.tsx` (extend from Phase 2)

```
describe('FreezeWindowForm edit mode')
  - pre-populates fields from editWindow prop
  - shows "Edit Freeze Window" title
  - shows "Save Changes" button text
  - disables type toggle in edit mode with explanation text
  - calls updateFreezeWindow API on submit (not createFreezeWindow)
  - shows active window warning for active editWindow
  - shows 404 toast and closes form when window was deleted
  - prompts dirty-state confirmation on close with unsaved changes

describe('End Early confirmation')
  - shows ConfirmationModal with warning variant when End Early clicked
  - modal describes how many rules will resume
  - confirmation calls endFreezeWindowEarly API
```

### Success Criteria

#### Automated Verification
- [ ] `pnpm --filter @tinyops/web typecheck` — no type errors
- [ ] `pnpm --filter @tinyops/web test` — all tests pass

#### Manual Verification
- [ ] Member role sees read-only view with "Only admins and owners can manage freeze windows"
- [ ] Member role can still see "End Early" in menu (safety valve)
- [ ] Admin/owner role sees all buttons
- [ ] Quick Freeze shows confirmation bar with affected rules count and friendly label before activating
- [ ] Clicking Cancel in confirmation returns to initial state
- [ ] Clicking Confirm actually activates the freeze
- [ ] "End Early" shows a warning confirmation modal before executing
- [ ] Three-dot menu shows "Edit" for scheduled and active windows (admin/owner only)
- [ ] Edit opens form pre-populated with existing values
- [ ] Active window edit shows warning "Changes take effect immediately"
- [ ] Saving edit calls PUT endpoint and refreshes list
- [ ] Type toggle is disabled in edit mode with explanation
- [ ] Closing edit form with unsaved changes shows "Discard?" prompt
- [ ] Editing a deleted window shows toast "This freeze window was deleted" and refreshes

---

## Phase 4: Frontend — Timezone Context, Recurring Validation, Responsive & Polish

### Overview
Add timezone context labels to datetime inputs with org timezone display. Add meaningful validation for recurring freeze windows. Show affected rules count in the creation form. Fix responsive layout on mobile. Add AbortController cleanup for form API calls. Fix three-dot menu accessibility.

### Implementation

#### 1. Add timezone context to FreezeWindowForm
**File**: `apps/web/src/components/schedules/freeze-window-form.tsx`

Combine timezone and affected-rules fetches into a single `useEffect` with cleanup to prevent state updates on unmounted component:
```typescript
const [orgTimezone, setOrgTimezone] = useState<string | null>(null);
const [affectedCount, setAffectedCount] = useState<number | null>(null);

useEffect(() => {
  let cancelled = false;
  Promise.all([
    apiClient.getTimezone(),
    apiClient.getRules(),
  ]).then(([tz, rulesRes]) => {
    if (cancelled) return;
    setOrgTimezone(tz.timezone);
    const count = (rulesRes.data ?? []).filter((r) => {
      const guard = (r as unknown as { scheduleGuard: Record<string, unknown> | null }).scheduleGuard;
      return guard?.excludeFreezeWindows;
    }).length;
    setAffectedCount(count);
  }).catch(() => {});
  return () => { cancelled = true; };
}, []);
```

Add timezone label below datetime inputs — show BOTH browser timezone and org timezone so users understand any discrepancy:
```tsx
<p className="text-2xs text-content-tertiary">
  Times in your browser timezone ({Intl.DateTimeFormat().resolvedOptions().timeZone})
  {orgTimezone && orgTimezone !== Intl.DateTimeFormat().resolvedOptions().timeZone && (
    <span className="text-warning"> — differs from org timezone ({orgTimezone})</span>
  )}
</p>
```

Show a minimal loading shimmer while the async data loads:
```tsx
{orgTimezone === null && (
  <div className="h-3 w-48 bg-surface-tertiary rounded animate-pulse" />
)}
```

#### 2. Add meaningful validation for recurring freeze windows
**File**: `apps/web/src/components/schedules/freeze-window-form.tsx`

The current defaults (`startTime='16:00'`, `endTime='09:00'`, `startDay=5`, `endDay=1`) mean any simple truthiness check is always true. Validate that the window has non-zero duration:

```typescript
const isRecurringValid = startTime && endTime
  && !(startDay === endDay && startTime === endTime)   // zero-duration
  && !(startDay === endDay && startTime > endTime);    // negative-duration within single day (would wrap to ~7 days)
```

This was already added to `isValid` in Phase 2. Additionally, show a warning for recurring windows spanning more than 72 hours (5040 minutes) of each week — this would freeze deployments for most of the week:

```tsx
{type === 'recurring' && (() => {
  // Approximate duration of the recurring window in hours
  const daysInRange: number[] = [];
  let d = startDay;
  while (d !== endDay) { daysInRange.push(d); d = (d + 1) % 7; }
  daysInRange.push(endDay);
  const totalHours = (daysInRange.length - 1) * 24 +
    (parseInt(endTime.split(':')[0]) - parseInt(startTime.split(':')[0]));
  return totalHours > 72 ? (
    <p className="text-2xs text-warning">This window spans {totalHours}+ hours per week.</p>
  ) : null;
})()}
```

#### 3. Show affected rules count above submit button
**File**: `apps/web/src/components/schedules/freeze-window-form.tsx`

(Already fetched in step 1.) Show above the submit button:
```tsx
{affectedCount !== null && affectedCount > 0 && (
  <p className="text-2xs text-content-tertiary mt-4">
    {affectedCount} rule{affectedCount !== 1 ? 's' : ''} with freeze constraints will be affected.
  </p>
)}
```

#### 4. Show live duration label between start and end
**File**: `apps/web/src/components/schedules/freeze-window-form.tsx`

After the end date input and before the error messages:
```tsx
{startsAt && endsAt && new Date(endsAt) > new Date(startsAt) && (
  <p className="text-2xs text-accent">
    Duration: {(() => {
      const ms = new Date(endsAt).getTime() - new Date(startsAt).getTime();
      const hours = Math.floor(ms / 3_600_000);
      const mins = Math.floor((ms % 3_600_000) / 60_000);
      if (hours >= 24) return `${Math.floor(hours / 24)}d ${hours % 24}h`;
      if (hours > 0) return `${hours}h ${mins}m`;
      return `${mins}m`;
    })()}
  </p>
)}
```

#### 5. Fix responsive layout for mobile
**File**: `apps/web/src/components/schedules/freeze-window-form.tsx`

The recurring day/time inputs use `flex items-center gap-2` with fixed widths (`w-36`, `w-28`) that overflow on mobile (320px viewport). Stack vertically on small screens:

```tsx
<div className="flex flex-col sm:flex-row sm:items-center gap-2">
  <label className="text-xs text-content-secondary sm:w-12">Start</label>
  <select ... className={cn(inputClass, 'sm:w-36')} />
  <span className="text-xs text-content-tertiary hidden sm:inline">at</span>
  <input type="time" ... className={cn(inputClass, 'sm:w-28')} />
</div>
```

**File**: `apps/web/src/components/schedules/quick-freeze-popover.tsx`

Already addressed in Phase 2 with `max-w-[calc(100vw-2rem)]` on the popover.

#### 6. Fix three-dot dropdown menu accessibility
**File**: `apps/web/src/components/schedules/freeze-window-list.tsx`

The three-dot menu (lines 181-203) lacks ARIA roles and keyboard handling. Add:

```tsx
<div
  className="absolute right-0 top-8 z-10 w-36 rounded-lg border border-edge bg-surface-secondary py-1 shadow-lg"
  role="menu"
  aria-label="Freeze window actions"
>
  {status === 'active' && (
    <button role="menuitem" tabIndex={0} onClick={() => { setEndEarlyTarget(w); setMenuOpen(null); }} ...>
      End Early
    </button>
  )}
  {canManageOrg && (status === 'scheduled' || status === 'active') && (
    <button role="menuitem" tabIndex={0} onClick={() => { setEditTarget(w); setMenuOpen(null); }} ...>
      Edit
    </button>
  )}
  {canManageOrg && (
    <button role="menuitem" tabIndex={0} onClick={() => { setDeleteTarget(w); setMenuOpen(null); }} ...>
      Delete
    </button>
  )}
</div>
```

Add Escape-to-close and click-outside-to-close for the dropdown:
```typescript
useEffect(() => {
  if (!menuOpen) return;
  const handler = (e: KeyboardEvent) => {
    if (e.key === 'Escape') setMenuOpen(null);
  };
  const clickHandler = (e: MouseEvent) => {
    if (!(e.target as HTMLElement).closest('[role="menu"]')) setMenuOpen(null);
  };
  document.addEventListener('keydown', handler);
  document.addEventListener('mousedown', clickHandler);
  return () => {
    document.removeEventListener('keydown', handler);
    document.removeEventListener('mousedown', clickHandler);
  };
}, [menuOpen]);
```

### Tests (write alongside implementation — TDD)

#### Unit Tests
**File**: `apps/web/src/components/schedules/freeze-window-form.test.tsx` (extend)

```
describe('FreezeWindowForm additional UX')
  - shows timezone context label with browser timezone
  - shows timezone mismatch warning when org TZ differs from browser TZ
  - shows loading shimmer before timezone loads
  - shows affected rules count
  - shows live duration between start and end
  - validates recurring windows rejects zero-duration (same day + same time)
  - shows warning for recurring windows spanning > 72 hours
  - stacks day/time inputs vertically on mobile
  - does not call setState after unmount (cancelled flag in useEffect)
```

### Success Criteria

#### Automated Verification
- [ ] `pnpm --filter @tinyops/web typecheck` — no type errors
- [ ] `pnpm --filter @tinyops/web test` — all tests pass

#### Manual Verification
- [ ] Timezone label shows below datetime inputs with browser timezone
- [ ] Timezone mismatch warning appears when org and browser timezones differ
- [ ] Affected rules count appears above Create button
- [ ] Live "Duration: 8h 0m" label shows between valid start/end dates
- [ ] Recurring windows reject same-day + same-time (zero-duration)
- [ ] Recurring windows spanning > 72h/week show warning
- [ ] Duration label disappears when dates are invalid or missing
- [ ] Recurring day/time inputs stack vertically on 320px screen
- [ ] QuickFreezePopover fits within mobile viewport
- [ ] Three-dot menu closes on Escape and click-outside
- [ ] Three-dot menu items have `role="menuitem"`

---

## Testing Strategy

Tests are integrated into each phase above (TDD). Summary:

| Phase | Test File | Type | Key Coverage |
|-------|-----------|------|-------------|
| 1 | `schedules.controller.test.ts` | Unit | All schema validations on backend, guard checks |
| 2 | `freeze-window-form.test.tsx` | Unit | Client-side validation, char counters, field errors, ARIA, focus trap |
| 2 | `quick-freeze-popover.test.tsx` | Unit | Max constraint, duration unit selector, schema validation, accessibility |
| 3 | `freeze-window-list.test.tsx` | Unit | Role gating, End Early confirmation, edit flow |
| 3 | `quick-freeze-popover.test.tsx` | Unit | Confirmation flow, two-phase activation, AnimatePresence |
| 3 | `freeze-window-form.test.tsx` | Unit | Edit mode, dirty-state, 404 handling, active window warning |
| 4 | `freeze-window-form.test.tsx` | Unit | Timezone, recurring validation, duration label, responsive |

Existing schema tests in `packages/shared/src/validation/schedule-schema.test.ts` already cover the Zod schemas themselves — no changes needed there.

## Performance Considerations

- `RoleFreshnessGuard` adds a DB query for every write request. This is intentional — write operations are infrequent (creating/editing freeze windows) and the query is a simple indexed lookup on `(orgId, userId)`. Read operations (listing freeze windows, checking status) use a 5-minute cache.
- Client-side schema validation (`safeParse`) runs synchronously with zero network cost, preventing unnecessary API calls for clearly invalid input.
- Fetching timezone and affected rules count in `FreezeWindowForm` is combined into a single `useEffect` with a `cancelled` flag for cleanup. These are lightweight GET requests that resolve quickly and only fire once.
- The `useRulesData` hook in `FreezeWindowList` already fetches rules data — consider passing `affectedRuleCount` as a prop to `FreezeWindowForm` instead of re-fetching in a follow-up optimization.

## References

- Original issue: GitHub #243
- Triple review: `.context/reviews/issue-243-triple-review.md`
- Shared schemas: `packages/shared/src/validation/schedule-schema.ts`
- Validate helper: `apps/api/src/common/validate.ts`
- Reference controller (Policies): `apps/api/src/modules/policies/policies.controller.ts`
- Guard implementations: `apps/api/src/modules/auth/guards/`
- `usePermissions` hook: `apps/web/src/hooks/use-permissions.ts`
- ConfirmationModal: `apps/web/src/components/ui/confirmation-modal.tsx`
