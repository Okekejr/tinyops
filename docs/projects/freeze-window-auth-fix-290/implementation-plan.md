## AI Context Summary

- **Purpose**: Fix missing authorization on endFreezeWindowEarly endpoint and add audit trail, reason tracking, and frontend permission gating
- **Use When**: Implementing issue #290 — freeze window authorization fix with full UX improvements
- **Key Components**: schedules.controller.ts, freeze-window.service.ts, freeze-window-list.tsx, freeze-windows schema, shared types, audit system
- **Critical Dependencies**: Existing @Roles decorator, RolesGuard, AuditWriterService, ConfirmationModal component, usePermissions hook, Zod validation via `validate()` helper
- **Common Patterns**: @Roles decorator on controller methods, @Audit decorator for audit trail (except endEarly which uses service-level audit for idempotency control), canManageOrg conditional rendering, Zod schemas for request validation, ConfirmationModal with variant="warning"
- **Related Files**: `apps/api/src/modules/schedules/schedules.controller.ts`, `apps/api/src/modules/schedules/freeze-window.service.ts`, `apps/web/src/components/schedules/freeze-window-list.tsx`, `packages/db/src/schema/freeze-windows.ts`, `packages/shared/src/types/freeze-window.ts`, `packages/shared/src/types/audit.ts`, `apps/api/src/common/validate.ts`

# Fix Missing Authorization on endFreezeWindowEarly + Audit Trail

## Skills To Be Used

- **manage-tests**: Use when implementing test updates in Phase 2 and Phase 4

## Overview

The `POST /api/schedules/freeze-windows/:id/end` endpoint is missing the `@Roles('owner', 'admin')` decorator, allowing any authenticated user (including viewers) to end deployment freeze windows early. This fix adds authorization, audit logging, reason tracking, idempotency handling, and frontend permission gating.

## Current State Analysis

### Key Discoveries:
- `schedules.controller.ts:152-155` — `endFreezeWindowEarly` has NO `@Roles` or `@Audit` decorator
- `freeze-window.service.ts:102-113` — `endEarly()` sets `endsAt = now()` and `isActive = false`, no user tracking
- `freeze-window-list.tsx:238-246` — "End Early" button renders for ALL users regardless of role
- `freeze-window-list.tsx:248-267` — Edit/Delete buttons correctly check `canManageOrg`
- `packages/db/src/schema/freeze-windows.ts:15-39` — No `endedBy`/`endedReason` columns exist
- `packages/shared/src/types/audit.ts` — Freeze actions already defined (`freeze.created`, `freeze.edited`, `freeze.deleted`) but NO `freeze.ended_early`
- `schedules.controller.ts:108-150` — None of the freeze endpoints have `@Audit` decorators (missed during original implementation)
- `apps/api/src/common/interceptors/audit.interceptor.ts` — Existing audit decorator pattern works via interceptor, auto-extracts actorId from JWT

## What We're NOT Doing

- Notification system for team members when a freeze ends early (future enhancement, tracked separately)
- Undo/revert mechanism for ended freezes (complex, low ROI)
- Time-based restrictions on when "End Early" is available (no artificial constraint)
- Changes to other freeze window endpoints beyond adding missing `@Audit` decorators

---

## Phase 1: Database Schema Migration

### Overview
Add columns to track who ended a freeze early, when, and why. This must happen first so the backend can write to these columns.

### Implementation:

#### 1. Update Drizzle Schema
**File**: `packages/db/src/schema/freeze-windows.ts`
**Changes**: Add three new nullable columns after `createdBy`

```typescript
endedEarlyBy: uuid('ended_early_by').references(() => users.id, { onDelete: 'set null' }),
endedEarlyAt: timestamp('ended_early_at', { withTimezone: true }),
endedEarlyReason: text('ended_early_reason'),
```

#### 2. Generate Migration
Run `pnpm --filter @tinyops/db drizzle-kit generate` to produce SQL migration file.

Expected output (e.g., `0035_freeze_window_ended_early.sql`):
```sql
ALTER TABLE "freeze_windows" ADD COLUMN "ended_early_by" uuid;--> statement-breakpoint
ALTER TABLE "freeze_windows" ADD COLUMN "ended_early_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "freeze_windows" ADD COLUMN "ended_early_reason" text;--> statement-breakpoint
ALTER TABLE "freeze_windows" ADD CONSTRAINT "freeze_windows_ended_early_by_users_id_fk" FOREIGN KEY ("ended_early_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
```

#### 3. Apply Migration
Run `DATABASE_URL=<from apps/api/.env.local> pnpm --filter @tinyops/db db:migrate`

### Tests (write alongside implementation -- TDD):

#### Unit Tests:
- Schema compilation: verify new columns exist in `freezeWindows` table definition

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/db drizzle-kit generate` produces migration file
- [ ] Migration applies successfully against database
- [ ] TypeScript compiles without errors across all packages

#### Manual Verification:
- [ ] New columns visible in database via SQL client
- [ ] Existing freeze window data unaffected (all new columns are nullable)

---

## Phase 2: Backend — Authorization, Validation, Audit, Reason, and Idempotency

### Overview
Add `@Roles` decorator, Zod validation schema, service-level audit (for idempotency-safe emit), accept optional reason in request body, pass userId to service, fix `withComputedStatus` classification, resolve user names, and handle idempotent re-ending.

### Implementation:

#### 1. Update Shared Types — Add Audit Action
**File**: `packages/shared/src/types/audit.ts`
**Changes**: Add `'freeze.ended_early'` to the `AuditAction` union type

```typescript
| 'freeze.created' | 'freeze.edited' | 'freeze.deleted' | 'freeze.ended_early'
```

#### 2. Update Shared Types — Add Fields to FreezeWindow Interface
**File**: `packages/shared/src/types/freeze-window.ts`
**Changes**: Add new optional fields to the `FreezeWindow` interface, including `endedEarlyByName` for resolved display name (the raw `endedEarlyBy` UUID is useless in UI).

```typescript
export interface FreezeWindow {
  // ... existing fields ...
  endedEarlyBy?: string;
  endedEarlyByName?: string;
  endedEarlyAt?: string;
  endedEarlyReason?: string;
}
```

Also add `createdByName?: string` to resolve the pre-existing UUID display issue with `createdBy`.

#### 3. Create Zod Validation Schema for End Early Request
**File**: `packages/shared/src/validation/schedule-schema.ts` (add to existing file where `createFreezeWindowSchema` and `updateFreezeWindowSchema` already live)
**Changes**: Add Zod schema matching the project's validation pattern (all controllers use `validate()` from `apps/api/src/common/validate.ts` with Zod schemas). Already exported via `packages/shared/src/index.ts:42` barrel.

```typescript
export const endFreezeEarlySchema = z.object({
  reason: z.string().max(500).optional(),
});

export type EndFreezeEarlyInput = z.infer<typeof endFreezeEarlySchema>;
```

#### 4. Update Controller — Add `@Roles` and Zod Validation (NO `@Audit` — audit is handled in service for idempotency control)
**File**: `apps/api/src/modules/schedules/schedules.controller.ts`
**Changes**: Add `@Roles('owner', 'admin')`, validate body with Zod. Do NOT add `@Audit` here — the audit interceptor fires on all successful responses including idempotent no-ops, which would produce duplicate audit events. Instead, audit is written in the service only when a mutation actually occurs (see Step 6).

```typescript
@Post('freeze-windows/:id/end')
@Roles('owner', 'admin')
async endFreezeWindowEarly(
  @Req() req: AuthenticatedRequest,
  @Param('id') id: string,
  @Body() body: Record<string, unknown>,
) {
  const { reason } = validate(endFreezeEarlySchema, body);
  return this.freezeWindowService.endEarly(id, req.user.orgId, req.user.userId, reason);
}
```

#### 5. Fix `withComputedStatus` to Use `endedEarlyBy` Column
**File**: `apps/api/src/modules/schedules/freeze-window.service.ts`
**Changes**: Update the status computation logic to correctly distinguish "ended early" from "expired naturally". The current logic marks ANY `isActive=false` window as `ended_early`, which is incorrect. After adding the `endedEarlyBy` column, use it as the authoritative signal. Also update the generic constraint to include the new column.

```typescript
private withComputedStatus<T extends { isActive: boolean; startsAt: Date; endsAt: Date; endedEarlyBy?: string | null }>(window: T): T & { computedStatus: FreezeWindowStatus } {
  const now = new Date();
  let computedStatus: FreezeWindowStatus;

  if (window.isActive && new Date(window.startsAt) <= now && new Date(window.endsAt) > now) {
    computedStatus = 'active';
  } else if (window.isActive && new Date(window.startsAt) > now) {
    computedStatus = 'scheduled';
  } else if (!window.isActive && window.endedEarlyBy) {
    computedStatus = 'ended_early';
  } else {
    computedStatus = 'expired';
  }

  return { ...window, computedStatus };
}
```

This ensures:
- Windows with `endedEarlyBy` set → `ended_early` (intentional manual termination)
- Windows with `isActive=false` and no `endedEarlyBy` → `expired` (natural expiration or pre-fix legacy data)

**Required test updates**: The existing tests at `freeze-window.service.test.ts:199-205` and `471-477` assert that `isActive=false` produces `ended_early`. After this change, `isActive=false` without `endedEarlyBy` produces `expired`. Update these tests: either add `endedEarlyBy: 'user-1'` to the test fixture to keep `ended_early`, or change the assertion to expect `expired` for the bare `isActive=false` case. The latter is correct — the old behavior was imprecise.

#### 6. Resolve User Names in `findByOrg` Response
**File**: `apps/api/src/modules/schedules/freeze-window.service.ts`
**Changes**: Update `findByOrg` (the list query) to LEFT JOIN against the users table and return `endedEarlyByName` and `createdByName` as resolved display names. This prevents the frontend from displaying raw UUIDs.

```typescript
// In findByOrg or wherever the list query is:
const results = await db
  .select({
    ...getTableColumns(freezeWindows),
    createdByName: users.name,
    endedEarlyByName: sql<string | null>`(SELECT name FROM users WHERE id = ${freezeWindows.endedEarlyBy})`,
  })
  .from(freezeWindows)
  .leftJoin(users, eq(freezeWindows.createdBy, users.id))
  .where(eq(freezeWindows.orgId, orgId))
  .orderBy(desc(freezeWindows.createdAt));
```

Alternatively, if the existing query uses a simpler pattern, add a subquery or aliased join. The key requirement: `endedEarlyByName` and `createdByName` must be populated string values (user display names) in the API response.

#### 7. Update Service — Accept userId and Reason, Handle Idempotency, Emit Audit

**Important**: Injecting `AuditWriterService` changes the constructor signature. The existing test at `freeze-window.service.test.ts:106` instantiates with `new FreezeWindowService()` — this must be updated to pass a mock `AuditWriterService` (see `team.service.test.ts:105` for the pattern: `new TeamService(mockAuditWriter as never, ...)`). Create `const mockAuditWriter = { write: vi.fn() };` in the test setup.
**File**: `apps/api/src/modules/schedules/freeze-window.service.ts`
**Changes**: 
- Inject `AuditWriterService` into the service constructor
- Modify `endEarly` method: add userId/reason params, idempotency check, atomic WHERE clause preventing race condition, and service-level audit emit

```typescript
constructor(private readonly auditWriter: AuditWriterService) {}

async endEarly(id: string, orgId: string, userId: string, reason?: string) {
  const existing = await this.findByIdAndOrg(id, orgId);
  if (!existing) throw new AppException({
    code: 'NOT_FOUND',
    message: 'Freeze window not found',
    status: HttpStatus.NOT_FOUND,
    recoverable: false,
  });

  // Idempotent: if already inactive, return current state without mutation or audit
  if (!existing.isActive) {
    return this.withComputedStatus(existing);
  }

  // Atomic update with isActive=true in WHERE clause to prevent race condition:
  // If two concurrent requests both pass the check above, only one UPDATE will
  // match rows (the other sees isActive=false and returns empty). This prevents
  // duplicate audit events.
  const now = new Date();
  const db = getDb();
  const [updated] = await db
    .update(freezeWindows)
    .set({
      endsAt: now,
      isActive: false,
      endedEarlyBy: userId,
      endedEarlyAt: now,
      endedEarlyReason: reason || null,
      updatedAt: now,
    })
    .where(and(
      eq(freezeWindows.id, id),
      eq(freezeWindows.orgId, orgId),
      eq(freezeWindows.isActive, true),
    ))
    .returning();

  // If no rows returned, another request won the race — return current state
  if (!updated) {
    const current = await this.findByIdAndOrg(id, orgId);
    return this.withComputedStatus(current!);
  }

  // Audit: only emitted when mutation actually occurred (fire-and-forget)
  void this.auditWriter.write({
    orgId,
    actorId: userId,
    action: 'freeze.ended_early',
    resourceType: 'freeze',
    resourceId: id,
    resourceName: existing.name,
    metadata: reason ? { reason } : null,
  });

  return this.withComputedStatus(updated);
}
```

### Tests (write alongside implementation -- TDD):

#### Unit Tests:
- `endEarly` with valid admin user stores `endedEarlyBy`, `endedEarlyAt`, and `endedEarlyReason`
- `endEarly` without reason stores `null` for `endedEarlyReason`
- `endEarly` on already-ended window (`isActive=false`) returns current state without DB write (idempotent)
- `endEarly` on non-existent window throws NOT_FOUND
- `endEarly` writes audit event exactly once on successful mutation
- `endEarly` does NOT write audit event on idempotent return
- `endEarly` when UPDATE returns no rows (race condition) returns current state without audit
- `withComputedStatus` returns `ended_early` when `endedEarlyBy` is set
- `withComputedStatus` returns `expired` when `isActive=false` but `endedEarlyBy` is null
- Zod schema rejects reason longer than 500 characters
- Zod schema accepts missing reason (optional field)
- `findByOrg` returns `endedEarlyByName` and `createdByName` as resolved user names

#### Integration Tests:
- `POST /api/schedules/freeze-windows/:id/end` returns 403 for viewer role
- `POST /api/schedules/freeze-windows/:id/end` returns 403 for member role
- `POST /api/schedules/freeze-windows/:id/end` returns 200 for admin role
- `POST /api/schedules/freeze-windows/:id/end` returns 200 for owner role
- `POST /api/schedules/freeze-windows/:id/end` with reason > 500 chars returns 400 (validation error)
- Audit event is written with action `freeze.ended_early` after successful end
- Repeated calls to end same window return 200 (idempotent, no duplicate audit events)

### Success Criteria:

#### Automated Verification:
- [ ] All existing tests pass (no regressions)
- [ ] New unit tests pass
- [ ] New integration tests pass
- [ ] TypeScript compiles without errors
- [ ] Linting passes

#### Manual Verification:
- [ ] Viewer user gets 403 with message "This action requires the owner or admin role..."
- [ ] Admin user can end freeze with optional reason
- [ ] Database shows `ended_early_by`, `ended_early_at`, `ended_early_reason` populated
- [ ] Audit log shows `freeze.ended_early` event with actor and metadata

---

## Phase 3: Frontend — Permission Gating, Enhanced Confirmation, and Status Display

### Overview
Hide "End Early" button for non-admins, improve the confirmation dialog with reason field and consequence warning, and show "ended early" status with attribution.

### Implementation:

#### 1. Hide "End Early" Button and Empty Menu for Non-Admin Users
**File**: `apps/web/src/components/schedules/freeze-window-list.tsx`
**Changes**: 

(a) Wrap the "End Early" button in `canManageOrg` check (matching Edit/Delete pattern):
```tsx
// Change from:
{status === 'active' && (
  <button ...>End Early</button>
)}

// To:
{status === 'active' && canManageOrg && (
  <button ...>End Early</button>
)}
```

(b) Hide the entire three-dot menu trigger when no actions are available. After this fix, ALL menu items (End Early, Edit, Delete) require `canManageOrg`. Conditionally render the trigger:
```tsx
{canManageOrg && (
  <button data-menu-trigger ...>
    <MoreVertical ... />
  </button>
)}
```
This prevents non-admin users from seeing a menu that opens empty. Follows the Linear pattern of removing affordances entirely rather than showing disabled/empty states.

#### 2. Add Reason State and Update API Call
**File**: `apps/web/src/components/schedules/freeze-window-list.tsx`
**Changes**: Add state for reason, pass to API

```tsx
const [endEarlyReason, setEndEarlyReason] = useState('');

const confirmEndEarly = async () => {
  if (!endEarlyTarget) return;
  setEndingEarly(true);
  try {
    await apiClient.endFreezeWindowEarly(endEarlyTarget.id, endEarlyReason || undefined);
    toast.success('Freeze window ended early.');
    setEndEarlyTarget(null);
    setEndEarlyReason('');
    refresh();
  } catch (e) {
    showErrorToast(e);
  } finally {
    setEndingEarly(false);
  }
};
```

#### 3. Update API Client to Accept Reason
**File**: `apps/web/src/lib/api-client.ts`
**Changes**: Update `endFreezeWindowEarly` to send optional body

```typescript
endFreezeWindowEarly: (id: string, reason?: string) =>
  request<FreezeWindow>(`/api/schedules/freeze-windows/${id}/end`, {
    method: 'POST',
    body: JSON.stringify(reason ? { reason } : {}),
  }),
```

#### 4. Enhance Confirmation Modal with Reason Field

**Accessibility concern**: The existing `ConfirmationModal` focus trap (lines 63-75) only cycles between `cancelRef`, `inputRef` (type-to-confirm), and `confirmRef`. A textarea embedded in the `description` prop would be unreachable via keyboard Tab. Two approaches:

**Approach A (Preferred — minimal change):** Update the `ConfirmationModal` focus trap to dynamically query all focusable elements within the modal container instead of hardcoding refs. **Critical implementation detail**: The `querySelectorAll` must be evaluated inside the keydown handler (at Tab press time), NOT at `useEffect` registration time. This ensures dynamically-rendered elements (textarea, character counter) and state changes (confirm button becoming disabled during submission) are correctly reflected in the focus cycle.

```tsx
// In confirmation-modal.tsx, inside the keydown handler (not in useEffect setup):
const handleKeyDown = (e: KeyboardEvent) => {
  if (e.key === 'Tab') {
    const focusable = Array.from(
      modalRef.current?.querySelectorAll(
        'button:not([disabled]), textarea, input:not([disabled]), [tabindex="0"]'
      ) ?? []
    ) as HTMLElement[];
    // ... cycle logic using this dynamically-computed array
  }
};
```

**Approach B (If Approach A is too broad):** Add an `extraContent?: ReactNode` prop to `ConfirmationModal` that renders between description and buttons. Give its container a ref that participates in the focus cycle.

**File**: `apps/web/src/components/ui/confirmation-modal.tsx`
**Changes**: Update focus trap to use dynamic element discovery (Approach A).

**File**: `apps/web/src/components/schedules/freeze-window-list.tsx`
**Changes**: Replace the end-early ConfirmationModal with enhanced version. Uses existing `affectedRuleCount` (already computed at line 61). Adds remaining duration context for decision-making. Adds character counter near limit.

```tsx
<ConfirmationModal
  open={!!endEarlyTarget}
  onConfirm={confirmEndEarly}
  onCancel={() => { setEndEarlyTarget(null); setEndEarlyReason(''); }}
  title={`End "${endEarlyTarget?.name}" early?`}
  description={
    <div className="space-y-3">
      <p>
        Deployments will be allowed to proceed immediately.
        {affectedRuleCount > 0 && ` ${affectedRuleCount} rule${affectedRuleCount !== 1 ? 's' : ''} will become active again.`}
      </p>
      {endEarlyTarget?.endsAt && (
        <p className="text-xs text-tertiary">
          Scheduled to end {timeUntil(endEarlyTarget.endsAt)}.
          Deployments already in progress are not affected.
        </p>
      )}
      <div>
        <label htmlFor="end-early-reason" className="block text-xs font-medium text-secondary mb-1">
          Reason (optional)
        </label>
        <textarea
          id="end-early-reason"
          value={endEarlyReason}
          onChange={(e) => setEndEarlyReason(e.target.value)}
          placeholder="Why are you ending this freeze early?"
          maxLength={500}
          rows={2}
          className="w-full rounded-md border border-border bg-surface-secondary px-3 py-2 text-sm text-primary placeholder:text-tertiary focus:outline-none focus:ring-2 focus:ring-accent"
        />
        {endEarlyReason.length > 0 && (
          <span className={`text-2xs mt-1 block text-right ${endEarlyReason.length > 450 ? 'text-warning' : 'text-tertiary'}`}>
            {endEarlyReason.length}/500
          </span>
        )}
      </div>
    </div>
  }
  confirmLabel="End Freeze"
  confirmingLabel="Ending..."
  confirming={endingEarly}
  variant="warning"
  icon={<Clock className="h-5 w-5 text-warning" />}
  subtext={null}
/>
```

#### 5. Display "Ended Early" Attribution on Freeze Window Cards
**File**: `apps/web/src/components/schedules/freeze-window-list.tsx`
**Changes**: In the status badge area, show who ended it (resolved name, not UUID) and why. Truncate reason to 100 chars to prevent card layout overflow (the DB allows 500).

```tsx
{w.computedStatus === 'ended_early' && w.endedEarlyByName && (
  <p className="text-xs text-secondary mt-1">
    Ended early by {w.endedEarlyByName}
    {w.endedEarlyReason && (
      <span className="text-tertiary">
        {' '}&mdash; {w.endedEarlyReason.length > 100
          ? `${w.endedEarlyReason.slice(0, 100)}...`
          : w.endedEarlyReason}
      </span>
    )}
  </p>
)}
```

#### 6. Fix Pre-Existing `createdBy` UUID Display
**File**: `apps/web/src/components/schedules/freeze-window-list.tsx`
**Changes**: Update the existing `Created by {w.createdBy}` text (line 219) to use the resolved name from the backend:

```tsx
// Change from:
Created by {w.createdBy}

// To:
Created by {w.createdByName || 'Unknown'}
```

This resolves the pre-existing bug where `createdBy` (a UUID) was displayed directly. The backend now returns `createdByName` via the join added in Phase 2, Step 6.

#### 7. Differentiate "Ended Early" vs "Expired" Visually
**File**: `apps/web/src/components/schedules/freeze-window-list.tsx`
**Changes**: Update the `statusBadge` configuration object to use distinct variants. Currently both `expired` and `ended_early` use `variant: 'default'`. Change `ended_early` to use `variant: 'outline'` with an amber dot to visually signal manual intervention vs natural expiration.

```tsx
const statusBadge: Record<FreezeWindowStatus, { variant: BadgeVariant; label: string }> = {
  active: { variant: 'warning', label: 'Active' },
  scheduled: { variant: 'accent', label: 'Scheduled' },
  expired: { variant: 'default', label: 'Expired' },
  ended_early: { variant: 'outline', label: 'Ended Early' },
};
```

The amber dot on `ended_early` communicates "someone intervened" at a glance, while `expired` (gray) communicates "ran its course naturally."

**Required type fix**: The current component at `freeze-window-list.tsx:19` uses an inline union:
```tsx
const statusBadge: Record<FreezeWindowStatus, { variant: 'warning' | 'accent' | 'default'; label: string }>
```
This must be updated to include `'outline'`:
```tsx
const statusBadge: Record<FreezeWindowStatus, { variant: 'warning' | 'accent' | 'default' | 'outline'; label: string }>
```
The `'outline'` variant is confirmed valid in `badge.tsx:17` (`border border-line-default text-text-secondary bg-transparent`). Without this type change, TypeScript will error at compile time.

### Tests (write alongside implementation -- TDD):

#### Unit Tests:
- Component renders "End Early" button only when `canManageOrg` is true
- Component does NOT render "End Early" button when `canManageOrg` is false
- Three-dot menu trigger is NOT rendered when `canManageOrg` is false (prevents empty menu)
- Confirmation modal shows reason textarea that is keyboard-focusable (Tab reaches it)
- Reason is passed to API client when provided
- Empty reason is not sent to API (undefined, not empty string)
- Character counter appears when reason has content, shows warning color above 450 chars
- "Ended early by [name]" attribution renders when `endedEarlyByName` is present
- Reason text is truncated to 100 chars with ellipsis when longer
- Attribution does NOT render when `endedEarlyByName` is absent (legacy data)
- Status badge uses `variant: 'outline'` for `ended_early` vs `variant: 'default'` for `expired`
- Remaining duration text shown in confirmation modal (uses `timeUntil` helper)
- "Deployments already in progress are not affected" text present in modal

### Success Criteria:

#### Automated Verification:
- [ ] TypeScript compiles without errors
- [ ] Linting passes
- [ ] Component tests pass
- [ ] Accessibility: textarea reachable via Tab key in modal (focus trap updated)

#### Manual Verification:
- [ ] Non-admin user does NOT see the three-dot menu at all
- [ ] Admin user sees "End Early" in the context menu for active freezes
- [ ] Confirmation modal shows consequence text, remaining duration, and reason field
- [ ] Reason field is optional (can submit without filling it)
- [ ] Character counter appears as user types, turns amber near 500
- [ ] After ending, the freeze card shows "Ended early by [name] — [reason]" attribution
- [ ] Long reasons (>100 chars) are truncated with "..." on the card
- [ ] Ended-early freezes show distinct badge (`outline` variant); expired freezes show default (gray)
- [ ] Toast confirms success: "Freeze window ended early."
- [ ] Keyboard navigation: Tab cycles through Cancel → Textarea → End Freeze in the modal

---

## Phase 4: Audit Trail Completeness

### Overview
Add `@Audit` decorators to all freeze window mutation endpoints (create, update, delete were also missing them), ensuring full audit coverage.

### Implementation:

#### 1. Import Audit Decorator in Schedules Controller
**File**: `apps/api/src/modules/schedules/schedules.controller.ts`
**Changes**: Add import for `Audit` decorator

```typescript
import { Audit } from '../../common/interceptors/audit.interceptor';
```

#### 2. Add @Audit to createFreezeWindow
**File**: `apps/api/src/modules/schedules/schedules.controller.ts`
**Changes**: Add decorator above `createFreezeWindow`

```typescript
@Post('freeze-windows')
@Roles('owner', 'admin')
@Audit({ action: 'freeze.created', resourceType: 'freeze' })
async createFreezeWindow(...) { ... }
```

#### 3. Add @Audit to updateFreezeWindow
```typescript
@Put('freeze-windows/:id')
@Roles('owner', 'admin')
@Audit({ action: 'freeze.edited', resourceType: 'freeze' })
async updateFreezeWindow(...) { ... }
```

#### 4. Add @Audit to deleteFreezeWindow
```typescript
@Delete('freeze-windows/:id')
@Roles('owner', 'admin')
@Audit({ action: 'freeze.deleted', resourceType: 'freeze' })
async deleteFreezeWindow(...) { ... }
```

#### 5. Add @Audit to quickFreeze (if not already present)
```typescript
@Post('freeze-windows/quick')
@Roles('owner', 'admin')
@Audit({ action: 'freeze.created', resourceType: 'freeze', getMetadata: (_body: unknown, _result: unknown) => ({ quickFreeze: true }) })
async quickFreeze(...) { ... }
```

### Tests (write alongside implementation -- TDD):

#### Integration Tests:
- Creating a freeze window produces a `freeze.created` audit event
- Editing a freeze window produces a `freeze.edited` audit event
- Deleting a freeze window produces a `freeze.deleted` audit event
- Ending early produces a `freeze.ended_early` audit event with reason in metadata
- Quick-freeze produces a `freeze.created` audit event with `{ quickFreeze: true }` metadata
- All audit events include correct `actorId`, `resourceId`, `resourceName`

### Success Criteria:

#### Automated Verification:
- [ ] All integration tests pass
- [ ] Audit events appear in `audit_events` table after each mutation
- [ ] TypeScript compiles without errors

#### Manual Verification:
- [ ] Audit log page (`/audit-log`) shows freeze window events
- [ ] Events display correct actor name, action, resource name, and timestamp
- [ ] `freeze.ended_early` events show reason in metadata expansion

---

## Phase 5: Verification and Edge Case Testing

### Overview
All idempotency, race condition handling, and audit precision logic is implemented in Phase 2 (service-level audit with atomic WHERE clause). This phase is purely verification — confirm the edge cases work correctly end-to-end.

### Verification Checklist:

#### 1. Idempotency (Implemented in Phase 2, Step 7)
The service checks `!existing.isActive` before attempting the UPDATE. The UPDATE uses `eq(freezeWindows.isActive, true)` in its WHERE clause. If the row was already deactivated, the UPDATE returns no rows and no audit event is emitted.

#### 2. Race Condition — Two Admins End Simultaneously (Handled by Atomic WHERE)
The `eq(freezeWindows.isActive, true)` condition in the UPDATE statement is atomic at the PostgreSQL level. Of two concurrent requests:
- Both pass the application-level `if (!existing.isActive)` check (they both read `isActive=true`)
- Both issue `UPDATE ... WHERE isActive=true`
- PostgreSQL row-level locking ensures only ONE update succeeds with a matching row
- The other gets zero rows returned → falls through to the "race lost" path and returns current state
- Result: exactly one audit event, correct data, no errors

#### 3. In-Progress Deployments
Behavior: Ending a freeze early does NOT retroactively affect deployments already in progress. The freeze window check happens at deployment initiation time. This is documented in the confirmation dialog text (Phase 3, Step 4): "Deployments already in progress are not affected."

### Tests (write alongside implementation -- TDD):

#### Unit Tests:
- Calling `endEarly` twice on same window: first call mutates and returns updated, second returns current state without DB write
- Audit writer is called exactly once when `endEarly` is called twice on same window
- When UPDATE returns no rows (race condition), service returns current state without audit write
- Service handles `findByIdAndOrg` returning a window where `isActive=false` and `endedEarlyBy=null` (legacy pre-fix data) — returns as `expired`, not `ended_early`

#### Integration Tests:
- Rapidly calling `POST /freeze-windows/:id/end` 3 times produces exactly 1 audit event in `audit_events` table
- Calling end on an already-expired window (natural expiration, `isActive=false`, no `endedEarlyBy`) returns 200 with `computedStatus: 'expired'`

### Success Criteria:

#### Automated Verification:
- [ ] Idempotency test passes (second call returns same data, no DB write)
- [ ] No duplicate audit events in database after repeated calls
- [ ] Legacy windows (isActive=false, endedEarlyBy=null) correctly show as `expired`
- [ ] All tests pass

#### Manual Verification:
- [ ] Rapidly clicking "End Freeze" in UI doesn't produce errors or duplicate toasts
- [ ] Audit log shows exactly one `freeze.ended_early` event per freeze window
- [ ] Pre-existing ended windows show "Expired" not "Ended Early" in the UI

---

## Testing Strategy

Tests are integrated into each phase above using TDD principles:
- **Phase 1**: Schema validation tests
- **Phase 2**: Service unit tests + controller integration tests (authorization, audit, reason, idempotency)
- **Phase 3**: Component rendering tests (permission gating, reason field, status display)
- **Phase 4**: Audit integration tests (event creation for all freeze mutations)
- **Phase 5**: Idempotency and race condition tests

Use the `manage-tests` skill (planning mode) when specifying tests for each phase.

## Performance Considerations

- Audit writes are fire-and-forget (`void this.auditWriter.write(...)`) — they never block the HTTP response
- The idempotency check (`findByIdAndOrg`) is already performed by the existing code — no additional DB query
- No new indexes needed for the three new columns (they're never queried directly)

## Migration Notes

- All new columns are nullable — zero-downtime migration, no backfill needed
- Existing freeze windows that were ended early before this fix will show `endedEarlyBy = null` (no attribution available)
- Frontend gracefully handles missing `endedEarlyBy` (only shows attribution when present)

## References

- Original issue: https://github.com/Okekejr/tinyops/issues/290
- Schedules controller: `apps/api/src/modules/schedules/schedules.controller.ts`
- Freeze window service: `apps/api/src/modules/schedules/freeze-window.service.ts`
- Freeze window schema: `packages/db/src/schema/freeze-windows.ts`
- Frontend component: `apps/web/src/components/schedules/freeze-window-list.tsx`
- Audit interceptor: `apps/api/src/common/interceptors/audit.interceptor.ts`
- Audit writer service: `apps/api/src/common/services/audit-writer.service.ts`
- Shared types: `packages/shared/src/types/freeze-window.ts`, `packages/shared/src/types/audit.ts`
- Permissions: `packages/shared/src/constants/permissions.ts`
- Existing tests: `apps/api/src/modules/schedules/freeze-window.service.test.ts`
