# Schedule Zod Validation Implementation Log

## Session: 2026-05-03

### Work Completed

**Phase 1: Backend — Wire Schemas & Fix Guards (COMPLETE)**
- Modified: `apps/api/src/modules/schedules/schedules.controller.ts`
  - Added RoleFreshnessGuard, RolesGuard, Roles imports
  - Changed class-level @UseGuards to include all 4 guards
  - Wired createFreezeWindowSchema into POST /freeze-windows
  - Wired quickFreezeSchema into POST /freeze-windows/quick
  - Wired setTimezoneSchema into PUT /timezone
  - Wired businessHoursSchema into PUT /business-hours (with `as BusinessHoursSchedule` cast)
  - Added @Roles('owner', 'admin') to all write endpoints except endFreezeWindowEarly (safety valve)
  - Retained HttpStatus/AppException imports for getFreezeWindow NOT_FOUND check
- Modified: `apps/api/src/modules/schedules/schedules.controller.test.ts`
  - Expanded from 5 to 26 tests
  - Added: createFreezeWindow (7), quickFreeze (8), upsertBusinessHours (3), setTimezone (3)
- All 26 tests pass, tsc --noEmit clean

**Phase 2: Frontend — Client-Side Zod Validation, Field Constraints & Accessibility (COMPLETE)**
- Rewrote: `apps/web/src/components/schedules/freeze-window-form.tsx`
  - Imported createFreezeWindowSchema from @tinyops/shared
  - Added fieldErrors state with clearFieldError, validateName, validateDescription
  - Replaced ad-hoc isValid with schema-aware check including recurring validation
  - Added isRecurringValid with zero/negative duration guards
  - Full safeParse on submit for both one-time and recurring payloads
  - Server-side VALIDATION_FAILED errors displayed inline via ApiError parsing
  - maxLength on name (100) and description (500) with character counters at threshold
  - aria-describedby, aria-invalid, error icons (AlertCircle) on all inputs
  - role="dialog", aria-modal, aria-labelledby on modal
  - useReducedMotion for animation control
  - Escape handler via useEffect, focus to cancel button via cancelRef
- Rewrote: `apps/web/src/components/schedules/quick-freeze-popover.tsx`
  - Imported quickFreezeSchema from @tinyops/shared
  - Added duration unit selector (minutes/hours/days) replacing raw minutes input
  - Cancelled-flag useEffect cleanup for React Strict Mode
  - Escape handler, role="dialog", aria-label, max-w-[calc(100vw-2rem)]
  - maxLength on reason (500) with counter at threshold
  - safeParse before API call
  - Button disabled when effectiveMinutes > 43200

**Phase 3: Frontend — Role Gating, Confirmation Flows & Edit Support (COMPLETE)**
- Rewrote: `apps/web/src/components/schedules/freeze-window-list.tsx`
  - Added usePermissions() with canManageOrg gating
  - New/Quick Freeze buttons hidden for members, read-only notice shown
  - Edit/Delete in menu hidden for members, End Early visible for all (safety valve)
  - End Early uses ConfirmationModal (warning variant) with affected rules count
  - Edit state wired: editTarget opens FreezeWindowForm in edit mode
  - Menu has role="menu", menuitem, Escape/click-outside close
  - Click-outside-to-close for QuickFreezePopover
- Updated: `apps/web/src/components/schedules/freeze-window-form.tsx`
  - editWindow prop for edit mode: pre-populates all fields
  - handleSubmit routes to updateFreezeWindow or createFreezeWindow
  - 404 handling for deleted windows
  - Dirty-state check via ConfirmationModal (not window.confirm)
  - stableHandleClose with useCallback, showDiscardConfirm guard on Escape
  - Active window warning banner
  - Type toggle disabled in edit mode with explanation
- Updated: `apps/web/src/components/schedules/active-freeze-banner.tsx`
  - Added aria-live="assertive" on End Early confirmation state swap

**Phase 4: Frontend — Timezone Context, Recurring Validation, Responsive & Polish (COMPLETE)**
- In `freeze-window-form.tsx`:
  - Combined timezone + affected-rules fetch in single useEffect with cancelled flag
  - Timezone label showing browser TZ, warning when org TZ differs
  - Loading shimmer while async data loads
  - Affected rules count above submit button
  - Live duration label between start/end dates
  - Recurring >72h/week warning
  - Responsive: recurring day/time inputs use flex-col sm:flex-row

### Verification
- tsc --noEmit: Clean for both @tinyops/api and @tinyops/web
- API tests: 26/26 schedules controller tests pass (1121 total pass, 2 pre-existing timeout failures unrelated)

### Decisions Made
- endFreezeWindowEarly has no @Roles — safety valve pattern matching policies controller
- businessHoursSchema output uses `as BusinessHoursSchedule` cast — same pattern as recurrenceRule
- Used canManageOrg from usePermissions (not custom canManage) — verified in ROLE_PERMISSIONS
- Dirty-state uses ConfirmationModal (not window.confirm) for visual consistency
- Escape handler guarded with !showDiscardConfirm to prevent double-fire with nested modal
