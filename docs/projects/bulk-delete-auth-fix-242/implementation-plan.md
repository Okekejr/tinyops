## AI Context Summary

- **Purpose**: Fix bulk delete auth bypass (req.user.role → req.user.orgRole) and harden the entire bulk delete UX with permission gating, better error messaging, type-to-confirm, floating action bar, animations, keyboard shortcuts, and accessibility
- **Use When**: Implementing issue #242 or reviewing bulk action patterns in the policies module
- **Key Components**: PoliciesController.bulkAction, policies/page.tsx, ConfirmationModal, format-error.ts, usePermissions hook, KeyboardHelp
- **Critical Dependencies**: @tinyops/shared (ROLE_PERMISSIONS, BulkActionResult), framer-motion, sonner toasts, Audit interceptor
- **Common Patterns**: @Roles decorator for auth, @Audit decorator for logging, usePermissions() for frontend gating, ConfirmationModal for destructive actions, optimistic UI with rollback
- **Related Files**: .context/issue-242-reviews.md (business/UX/consumer reviews)

# Issue #242: Bulk Delete Auth Fix + UX Hardening

## Skills To Be Used

- **manage-tests**: Use when implementing test files in Phase 1 and Phase 6

## Overview

The bulk policy delete endpoint is completely broken — `req.user.role` is always `undefined` because `JwtPayload` uses `orgRole`. Every bulk delete fails with 403 for all users, including owners and admins. Beyond the one-line fix, the reviews identified 12 additional gaps: missing audit trail, no frontend permission gating, misleading error messages, weak confirmation flow, inline action bar that scrolls away, no partial failure detail, basic exit animations, missing keyboard shortcuts, and accessibility gaps.

This plan implements everything. Nothing is deferred.

## Current State Analysis

### Key Discoveries:
- **The bug**: `policies.controller.ts:203` — `(req.user as unknown as Record<string, unknown>).role` reads undefined; `JwtPayload` (jwt.guard.ts:11-15) defines `orgRole`, not `role`
- **Pattern inconsistency**: Every other protected endpoint uses `@Roles('owner', 'admin')` decorator + `RolesGuard`; `bulkAction` does a manual check instead. The manual check is pragmatic here because activate/deactivate should be available to all roles while only delete needs owner/admin — a single `@Roles` decorator can't gate conditionally by action type.
- **Missing audit**: `bulkAction` has no `@Audit` decorator — single delete at line 114 does. Note: the `AuditInterceptor` uses `tap()` in the RxJS pipe, which only fires on successful responses. Denied requests (FORBIDDEN throws) are NOT audited by the decorator. For denied attempts, we add inline logging before the throw.
- **No permission gating**: `usePermissions()` hook exists with `canDeleteRule()` but is NOT imported on `policies/page.tsx`
- **format-error.ts:17-25**: The FORBIDDEN handler at line 17 is the code path that fires for this error (the API sets `code: 'FORBIDDEN'`, so the code-matched handler runs, NOT the generic 403 fallback at lines 96-101). The handler already returns `e.message` when the regex doesn't match — so the current server message "Only owners and admins can bulk delete policies" IS surfaced in the toast, not generic "Insufficient permissions". The Phase 1 message fix improves formatting consistency with `RolesGuard` output, but is not required for message visibility.
- **Confirmation modal**: `ConfirmationModal` has no `typeToConfirm` prop — same lightweight confirm for 1 or 50 policies. The `description` prop is wrapped in a `<p>` tag at line 121, which means passing JSX block elements (div, ul) would create invalid HTML nesting. The wrapper must be changed to `<div>`.
- **Bulk action bar**: Inline `motion.div` at line 790 — scrolls out of view on long lists
- **Exit animation**: `exit={{ opacity: 0, scale: 0.98 }}` at line 876 — subtle but no gravity/stagger
- **Keyboard shortcuts**: Escape clears selection (line 97-100). `Cmd+A` CANNOT be used for select-all — it conflicts with the browser's native text select-all. `Backspace` CANNOT be used for delete — Firefox still uses it for back-navigation. We use `Shift + A` and `Delete` key instead.
- **Undo gap**: Bulk activate/deactivate has "Undo (5s)" (line 406); bulk delete has none
- **Partial failures**: API returns `errors: Array<{ policyId, error }>` but frontend discards the detail (line 437-440). After partial failure, `setSelectedIds(new Set())` clears the selection before results arrive — user loses the failed IDs and can't retry.
- **Cross-page selection**: `useEffect` at line 240 clears `selectedIds` on page change. Users can only select within the current page. This must be communicated.
- **Test gap**: `policies.controller.test.ts` has 82 lines, only tests `validateConditions` — no bulkAction coverage. Note: `OrgRole` is `'owner' | 'admin' | 'member'` — there is no `'viewer'` role.
- **Existing `reducedMotion`**: Already declared at line 39 as `const reducedMotion = useReducedMotion()` — reuse this, don't call the hook again.
- **KeyboardHelp type**: The `keys` prop is `string` (not `string[]`), split on `+` at line 59. Use format `'⌘+A'` not `['⌘', 'A']`.
- **Existing floating bar patterns**: `approvals/page.tsx:723-728` and `rules/page.tsx:914-919` use `initial={{ y: 20, opacity: 0 }}`, `exit={{ y: 20, opacity: 0 }}`, `transition={{ type: 'spring', damping: 25, stiffness: 400 }}`, `bg-surface-secondary`, `shadow-lg`, `bottom-6`, and `aria-live="assertive"`. Match these exactly for consistency.
- **Logging pattern**: The codebase uses `pino` via `import { logger as rootLogger } from '../../common/logger'` with `.child()` — NOT NestJS's built-in `Logger` class. See `billing.service.ts:7`, `enforcement.service.ts:10`.
- **BulkActionResult type**: Already includes `errors?: Array<{ policyId: string; error: string }>` at `packages/shared/src/types/policy.ts:88-92`. No type changes needed.
- **Tooltip + disabled button**: The `Button` component applies `disabled:pointer-events-none`, which prevents hover events. Tooltips on disabled buttons need a `<span>` wrapper to preserve pointer events.

## What We're NOT Doing

- Soft-delete / trash with grace period (requires schema migration — separate issue)
- Cascade deletion of orphan `policyEvaluations` (separate data integrity issue)
- Notification to policy creators when their policies are bulk-deleted by an admin
- Changelog/release notes infrastructure (but we add a one-time trust-repair banner)
- Audit of ALL manual `req.user` checks across the codebase (systemic — separate issue)
- Persisting selections across pages (complex state management — current pagination clears selection, and we communicate this clearly)

## Implementation Approach

Six phases, each independently testable. The backend fix ships first so the feature works immediately. Frontend improvements build on each other but each phase leaves the app in a working state.

---

## Phase 1: Backend Bug Fix + Audit Decorator + Tests

### Overview
Fix the auth bypass, add audit logging to bulkAction (for successful operations), add inline logging for denied attempts, and add test coverage.

### Implementation:

#### 1. Fix role check in bulkAction
**File**: `apps/api/src/modules/policies/policies.controller.ts`
**Line 203**: Replace the broken manual role extraction

```typescript
// BEFORE (line 203):
const role = (req.user as unknown as Record<string, unknown>).role as string;

// AFTER:
const role = req.user.orgRole;
```

This works because `req.user` is typed as `JwtPayload` which has `orgRole: string` (jwt.guard.ts:13). The unsafe cast to `Record<string, unknown>` is no longer needed.

#### 2. Add @Audit decorator to bulkAction
**File**: `apps/api/src/modules/policies/policies.controller.ts`
**Line 190**: Add decorator above the method

```typescript
@Post('bulk-action')
@Audit({
  action: 'policy.bulk_action',
  resourceType: 'policy',
  getMetadata: (body: unknown, _result: unknown) => {
    const b = body as { policyIds: string[]; action: string };
    return { policyIds: b.policyIds, bulkAction: b.action, count: b.policyIds.length };
  },
})
async bulkAction(
```

**Important limitation**: The `AuditInterceptor` uses `tap()` in the RxJS pipe (audit.interceptor.ts:46), which only fires on successful responses. When the FORBIDDEN check throws, the audit entry is NOT written. This is acceptable — the decorator logs successful bulk operations. For denied attempts, we add inline logging (next step).

#### 3. Add inline logging for denied attempts
**File**: `apps/api/src/modules/policies/policies.controller.ts`
**Inside the FORBIDDEN block** (after fixing the role check):

```typescript
if (body.action === 'delete') {
  const role = req.user.orgRole;
  if (!['owner', 'admin'].includes(role)) {
    log.warn(
      { userId: req.user.userId, orgId: req.user.orgId, role, policyCount: body.policyIds.length },
      'Bulk delete denied',
    );
    throw new AppException({
      code: 'FORBIDDEN',
      message: 'This action requires the owner or admin role',
      status: 403,
    });
  }
}
```

Add the pino logger at the top of the file (the codebase uses pino, NOT NestJS's built-in `Logger`):
```typescript
import { logger as rootLogger } from '../../common/logger';
const log = rootLogger.child({ service: 'PoliciesController' });
```

#### 4. Fix error message to match format-error.ts regex
**File**: `apps/api/src/modules/policies/policies.controller.ts`
**Lines 205-209**: Update the FORBIDDEN message to use the pattern that `format-error.ts:18` matches on: `requires the (.+) role`

```typescript
// BEFORE:
message: 'Only owners and admins can bulk delete policies',

// AFTER:
message: 'This action requires the owner or admin role',
```

**Clarification**: The code-matched FORBIDDEN handler at `format-error.ts:17` IS what processes this error (the API sets `code: 'FORBIDDEN'`). The generic 403 fallback at lines 96-101 is NOT reached. The current handler already returns `e.message` when the regex doesn't match, so the old message WAS visible — just inconsistently formatted compared to `RolesGuard` output. This fix ensures consistent formatting: the regex matches `requires the (owner or admin) role` → produces "owner or admin role required" with the standard description.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
**File**: `apps/api/src/modules/policies/policies.controller.test.ts`

Add a new `describe('bulkAction')` block with 7 tests:

- **owner can bulk delete**: Call bulkAction with `req.user.orgRole = 'owner'`, action `'delete'`, valid policyIds → should call `policiesService.bulkAction` and return result
- **admin can bulk delete**: Same with `orgRole = 'admin'` → should succeed
- **member cannot bulk delete**: `orgRole = 'member'`, action `'delete'` → should throw FORBIDDEN with message matching `requires the (.+) role`
- **activate/deactivate bypasses role check**: `orgRole = 'member'`, action `'activate'` → should succeed (no role restriction on non-delete actions)
- **rejects empty policyIds**: `policyIds = []` → should throw VALIDATION_FAILED
- **rejects >50 policyIds**: `policyIds` with 51 items → should throw VALIDATION_FAILED
- **rejects missing policyIds**: `({ action: 'delete' } as any)` → should throw VALIDATION_FAILED (use `as any` to bypass TypeScript type enforcement since this tests runtime validation of malformed input)

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/api test -- --grep "bulkAction"` passes all 7 tests
- [ ] `pnpm --filter @tinyops/api typecheck` passes
- [ ] `pnpm --filter @tinyops/api lint` passes

#### Manual Verification:
- [ ] Admin can bulk delete policies (previously always failed with 403)
- [ ] Member gets "owner or admin role required" toast with description "This action requires the owner or admin role. Contact your team owner to request access."
- [ ] Audit log shows `policy.bulk_action` entries after successful bulk delete (with policyIds, action, count in metadata)
- [ ] Server logs show warning for denied bulk delete attempts by non-admin users

---

## Phase 2: Frontend Permission Gating + Error Handling

### Overview
Gate the Delete button with `usePermissions()` so members never see a clickable Delete. The format-error.ts code path is already correct for this error (the FORBIDDEN handler at line 17 fires and surfaces `e.message`), but we harden the generic 403 fallback at lines 96-101 as defensive improvement.

### Implementation:

#### 1. Import and use usePermissions on policies page
**File**: `apps/web/src/app/(dashboard)/policies/page.tsx`

Add import (near line 8):
```typescript
import { usePermissions } from '@/hooks/use-permissions';
```

Add hook call inside the component (near existing hooks):
```typescript
const { canDeleteRule } = usePermissions();
```

#### 2. Gate the Delete button in bulk action bar
**File**: `apps/web/src/app/(dashboard)/policies/page.tsx`
**Lines 810-811**: Replace the raw Delete button with a permission-gated version.

The `Button` component applies `disabled:pointer-events-none`, which prevents hover events and breaks tooltips on disabled buttons. Wrap the disabled button in a `<span>` to preserve pointer events for the tooltip:

```typescript
// BEFORE:
<Button size="xs" variant="danger" onClick={() => setBulkDeleteConfirm(true)}>Delete</Button>

// AFTER:
{canDeleteRule() ? (
  <Button size="xs" variant="danger" onClick={() => setBulkDeleteConfirm(true)}>Delete</Button>
) : (
  <Tooltip content="Admin or owner role required">
    <span className="inline-flex cursor-not-allowed">
      <Button size="xs" variant="danger" disabled aria-disabled="true">Delete</Button>
    </span>
  </Tooltip>
)}
```

The `<span>` wrapper catches hover events while the inner button remains visually disabled. This is the standard pattern for tooltips on disabled elements (used by Radix UI).

#### 3. Harden format-error.ts generic 403 fallback (defensive)
**File**: `apps/web/src/lib/format-error.ts`
**Lines 96-101**: This path is NOT reached for the bulk delete error (the code-matched FORBIDDEN handler at line 17 handles it). However, harden it to surface server messages for any future 403 errors that arrive without an error code:

```typescript
// BEFORE (lines 96-101):
if (status === 403) {
  return {
    message: 'Insufficient permissions',
    description: 'Your role may have changed. Refresh the page to update your permissions, or contact your team admin.',
  };
}

// AFTER:
if (status === 403) {
  return {
    message: e.message || 'Insufficient permissions',
    description: e.message
      ? 'Contact your team admin for access.'
      : 'Your role may have changed. Refresh the page to update your permissions, or contact your team admin.',
  };
}
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- **format-error.ts**: Test FORBIDDEN with code + message matching regex → extracts role name, produces "X role required"
- **format-error.ts**: Test FORBIDDEN with code + message NOT matching regex → passes through server message directly
- **format-error.ts**: Test generic 403 (no code field) with message → surfaces server message
- **format-error.ts**: Test generic 403 (no code, no message) → shows "Insufficient permissions" with generic description

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/web typecheck` passes
- [ ] `pnpm --filter @tinyops/web lint` passes

#### Manual Verification:
- [ ] Member user sees disabled Delete button with tooltip "Admin or owner role required" (hover the span wrapper)
- [ ] Admin user sees enabled Delete button with no tooltip or wrapper
- [ ] The tooltip appears correctly despite the button having `pointer-events-none`
- [ ] If a member triggers the API directly (e.g., via devtools), the toast says "owner or admin role required"

---

## Phase 3: Enhanced Confirmation — Type-to-Confirm + Policy List

### Overview
Add a `typeToConfirm` prop to `ConfirmationModal`. For bulk deletes of 3+ policies, require typing "permanently delete" (case-insensitive) to confirm. Show policy names and active status in the confirmation dialog. Fix the description wrapper to accept block-level JSX.

### Implementation:

#### 1. Fix description wrapper in ConfirmationModal
**File**: `apps/web/src/components/ui/confirmation-modal.tsx`
**Line 121**: Change the `<p>` wrapper to `<div>` so block-level JSX can be passed as `description` without invalid HTML nesting:

```typescript
// BEFORE (line 121):
<p className="text-xs text-content-tertiary mb-1">{description}</p>

// AFTER:
<div className="text-xs text-content-tertiary mb-1">{description}</div>
```

The `description` prop type is already `ReactNode`, so no type changes needed.

#### 2. Add typeToConfirm prop to ConfirmationModal
**File**: `apps/web/src/components/ui/confirmation-modal.tsx`

Add to props interface:
```typescript
typeToConfirm?: string;
```

Add state and ref inside the component:
```typescript
const [confirmInput, setConfirmInput] = useState('');
const inputRef = useRef<HTMLInputElement>(null);
```

Reset on open/close, and auto-focus the input when typeToConfirm is provided:
```typescript
useEffect(() => {
  if (!open) {
    setConfirmInput('');
  } else if (typeToConfirm && inputRef.current) {
    inputRef.current.focus();
  }
}, [open, typeToConfirm]);
```

#### 3. Update focus trap to include the input
**File**: `apps/web/src/components/ui/confirmation-modal.tsx`
**Lines 52-65**: Update the focusable elements array to include the type-to-confirm input:

```typescript
// BEFORE:
const focusable = [cancelRef.current, confirmRef.current].filter(Boolean) as HTMLElement[];

// AFTER:
const focusable = [cancelRef.current, inputRef.current, confirmRef.current].filter(Boolean) as HTMLElement[];
```

When `typeToConfirm` is provided, auto-focus the input instead of the cancel button:
```typescript
// In the open effect (around line 45):
if (typeToConfirm && inputRef.current) {
  inputRef.current.focus();
} else {
  cancelRef.current?.focus();
}
```

Tab order: Cancel → Input → Confirm → (wraps to Cancel).

#### 4. Add input field and disable logic
Add input field in the dialog body, after the description and before the buttons, only when `typeToConfirm` is provided:

```typescript
{typeToConfirm && (
  <div className="mt-4 space-y-2">
    <p id="type-to-confirm-instruction" className="text-xs text-content-secondary">
      Type <span className="font-mono font-medium text-content-primary">{typeToConfirm}</span> to confirm
    </p>
    <input
      ref={inputRef}
      type="text"
      value={confirmInput}
      onChange={(e) => setConfirmInput(e.target.value)}
      className="w-full rounded-lg border border-edge bg-surface-primary px-3 py-2 text-sm text-content-primary placeholder:text-content-tertiary focus:outline-none focus:ring-2 focus:ring-accent"
      placeholder={typeToConfirm}
      aria-describedby="type-to-confirm-instruction"
      autoComplete="off"
      spellCheck={false}
    />
  </div>
)}
```

Disable the confirm button when typeToConfirm is set but input doesn't match (case-insensitive):
```typescript
const confirmDisabled = confirming || (!!typeToConfirm && confirmInput.toLowerCase() !== typeToConfirm.toLowerCase());
```

Apply to the confirm button, and add `aria-describedby` so screen readers explain WHY the button is disabled:
```typescript
<button
  disabled={confirmDisabled}
  aria-describedby={typeToConfirm ? 'type-to-confirm-instruction' : undefined}
  ...
>
```

This ensures a screen reader user hears both the button label ("Delete 5 policies") and the instruction ("Type 'permanently delete' to confirm") when the button is focused.

#### 5. Enhance bulk delete confirmation with policy list
**File**: `apps/web/src/app/(dashboard)/policies/page.tsx`
**Lines 980-989**: Replace the simple description with a rich description showing policy names and active status.

Use `"permanently delete"` as the confirmation string (not `"delete N"`). This is semantically meaningful (confirms the irreversible action), consistent across any selection count, and case-insensitive comparison prevents user confusion.

Show the first 5 policies visible, with an expandable "+N more" section for larger selections:

```typescript
<ConfirmationModal
  open={bulkDeleteConfirm}
  onConfirm={handleBulkDelete}
  onCancel={() => setBulkDeleteConfirm(false)}
  title={`Delete ${selectedIds.size} policies?`}
  description={
    <div className="space-y-3">
      <p className="text-sm text-content-secondary">
        This cannot be undone. {selectedIds.size} policies and their evaluation history will be permanently removed.
      </p>
      {(() => {
        const selected = policies.filter((p) => selectedIds.has(p.id));
        const visible = selected.slice(0, 5);
        const remaining = selected.length - visible.length;
        const activeCount = selected.filter((p) => p.isActive).length;
        return (
          <>
            <ul className="max-h-60 overflow-y-auto space-y-1.5 rounded-lg border border-edge bg-surface-primary/50 p-3">
              {visible.map((p) => (
                <li key={p.id} className="flex items-center gap-2 text-xs">
                  <span
                    className={cn(
                      'h-1.5 w-1.5 shrink-0 rounded-full',
                      p.isActive ? 'bg-success' : 'bg-content-tertiary',
                    )}
                  />
                  <span className="break-words text-content-primary">{p.name}</span>
                  {p.isActive && (
                    <span className="ml-auto shrink-0 rounded bg-warning/10 px-1.5 py-0.5 text-[10px] font-medium text-warning">
                      Active
                    </span>
                  )}
                </li>
              ))}
              {remaining > 0 && (
                <li className="text-xs text-content-tertiary pt-1">
                  and {remaining} more {remaining === 1 ? 'policy' : 'policies'}
                </li>
              )}
            </ul>
            {activeCount > 0 && (
              <p className="text-xs text-warning">
                {activeCount} active {activeCount === 1 ? 'policy' : 'policies'} will stop enforcing immediately.
              </p>
            )}
          </>
        );
      })()}
    </div>
  }
  confirming={bulkDeleting}
  confirmLabel={`Delete ${selectedIds.size} policies`}
  confirmingLabel="Deleting..."
  icon={<Shield className="h-5 w-5 text-danger" />}
  typeToConfirm={selectedIds.size >= 3 ? 'permanently delete' : undefined}
/>
```

**Design decisions**:
- `"permanently delete"` instead of `"delete N"`: semantically meaningful, doesn't change with selection count, case-insensitive comparison prevents confusion
- First 5 policies shown, rest collapsed behind "+N more": prevents impractical scrolling for 50 items
- `break-words` instead of `truncate` on policy names: the confirmation modal is the last safety gate — names must be fully readable to verify the right policies
- `max-h-60` (240px) instead of `max-h-40` (160px): more comfortable reading
- Active policies grouped visually with green dot + "Active" badge + warning count below

**Concurrency note**: If another admin deletes one of the selected policies between opening the modal and confirming, the type-to-confirm string ("permanently delete") remains valid and the operation will partially fail. The partial failure toast (Phase 5) handles this gracefully by showing which policies failed.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- **ConfirmationModal**: Renders input when `typeToConfirm` is provided
- **ConfirmationModal**: Confirm button disabled when input doesn't match `typeToConfirm`
- **ConfirmationModal**: Confirm button enabled when input matches (case-insensitive: "Permanently Delete" matches "permanently delete")
- **ConfirmationModal**: Input resets when modal closes
- **ConfirmationModal**: Input is auto-focused when typeToConfirm is provided
- **ConfirmationModal**: Focus trap cycles through Cancel → Input → Confirm

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/web typecheck` passes
- [ ] `pnpm --filter @tinyops/web lint` passes

#### Manual Verification:
- [ ] Selecting 1-2 policies → standard confirmation (no type-to-confirm input)
- [ ] Selecting 3+ policies → must type "permanently delete" (any casing) to enable button
- [ ] Policy names visible in modal, word-wrapped (not truncated)
- [ ] Selecting 10+ policies → first 5 shown, "+5 more policies" collapsed text
- [ ] Warning about active policies shown when applicable
- [ ] Type-to-confirm input clears when modal is reopened
- [ ] Tab key cycles: Cancel → Input → Confirm → Cancel (focus trap)
- [ ] Input auto-focuses when modal opens with typeToConfirm
- [ ] No React DOM nesting warnings in console (div, not p, wraps description)

---

## Phase 4: Floating Bottom Action Bar

### Overview
Convert the inline bulk action bar to a fixed-bottom floating bar that stays visible regardless of scroll position. Match existing floating bar patterns from approvals and rules pages for consistency.

### Implementation:

#### 1. Replace inline action bar with fixed bottom bar
**File**: `apps/web/src/app/(dashboard)/policies/page.tsx`
**Lines 790-814**: Replace the inline `motion.div`

Remove the old inline bar and move to the end of the page JSX (before the modals, after the policy list), wrapped in `AnimatePresence`:

```typescript
<AnimatePresence>
  {hasSelection && (
    <motion.div
      initial={{ y: 20, opacity: 0 }}
      animate={{ y: 0, opacity: 1 }}
      exit={{ y: 20, opacity: 0 }}
      transition={{ type: 'spring', damping: 25, stiffness: 400 }}
      className="fixed bottom-6 left-1/2 z-40 flex max-w-lg -translate-x-1/2 items-center gap-3 rounded-xl border border-edge bg-surface-secondary px-5 py-3 shadow-lg"
      aria-live="assertive"
    >
      <label className="flex items-center gap-2 text-xs text-content-secondary cursor-pointer">
        <input
          type="checkbox"
          checked={selectedIds.size === policies.length}
          ref={(el) => { if (el) el.indeterminate = selectedIds.size > 0 && selectedIds.size < policies.length; }}
          onChange={toggleSelectAll}
          className="rounded"
          aria-label={`Select all, ${selectedIds.size} selected`}
        />
        {selectedIds.size} selected{query ? ' (filtered)' : ''}
      </label>
      <div className="h-4 w-px bg-edge" />
      <Button size="xs" variant="secondary" onClick={() => handleBulkAction('activate')}>Activate</Button>
      <Button size="xs" variant="secondary" onClick={() => handleBulkAction('deactivate')}>Pause</Button>
      {canDeleteRule() ? (
        <Button size="xs" variant="danger" onClick={() => setBulkDeleteConfirm(true)}>Delete</Button>
      ) : (
        <Tooltip content="Admin or owner role required">
          <span className="inline-flex cursor-not-allowed">
            <Button size="xs" variant="danger" disabled aria-disabled="true">Delete</Button>
          </span>
        </Tooltip>
      )}
      <Button size="xs" variant="ghost" onClick={() => setSelectedIds(new Set())}>Cancel</Button>
    </motion.div>
  )}
</AnimatePresence>
```

**Design decisions matching existing patterns**:
- `transition={{ type: 'spring', damping: 25, stiffness: 400 }}` — matches approvals/page.tsx:728 and rules/page.tsx:919 exactly
- `bg-surface-secondary shadow-lg` — matches existing floating bars (not `bg-surface-secondary/80 shadow-2xl backdrop-blur-xl` which is inconsistent)
- `z-40` — matches existing floating bars, correctly behind modals at z-50
- `aria-live="assertive"` — matches approvals page floating bar pattern
- `max-w-lg` — enhancement to prevent the bar from stretching too wide on ultra-wide monitors (not present on existing bars, but a deliberate improvement)
- `bottom-6` — matches existing approvals/rules bars exactly
- `initial/exit y: 20` — matches existing bars (not 60, which would feel 3x more dramatic)

#### 2. Add bottom padding for floating bar overlap
**File**: `apps/web/src/app/(dashboard)/policies/page.tsx`

Add bottom padding to the policy list container when the floating bar is visible, preventing overlap with the last policy card:

```typescript
<div className={cn('space-y-3', hasSelection && 'pb-20')}>
  {/* policy cards */}
</div>
```

#### 3. Communicate cross-page selection clearing
**File**: `apps/web/src/app/(dashboard)/policies/page.tsx`
**Line 240**: The existing `useEffect` clears `selectedIds` on page change. Replace with a ref-based pattern to avoid stale closures and lint warnings (reading `selectedIds` without it in the dep array):

```typescript
const prevPageRef = useRef(page);

useEffect(() => {
  if (prevPageRef.current !== page) {
    if (selectedIds.size > 0) {
      setSelectedIds(new Set());
      toast('Selection cleared', {
        description: 'Bulk actions apply to the current page.',
        duration: 3000,
      });
    }
    prevPageRef.current = page;
  }
}, [page, selectedIds.size]);
```

This avoids the stale closure: `selectedIds.size` is in deps (a primitive number, so it doesn't cause spurious triggers from the effect itself setting it to 0), and the `prevPageRef` guard ensures the toast only fires on actual page navigation, not on selection changes.

#### 4. Communicate filtered-view select-all scope
**File**: `apps/web/src/app/(dashboard)/policies/page.tsx`

When a search query or filter is active and select-all is triggered (via Shift + A or checkbox), show the scope in the floating bar count:

In the floating bar's selection label (Phase 4, step 1):
```typescript
{selectedIds.size} selected{query ? ' (filtered)' : ''}
```

This disambiguates "5 selected" from "5 selected (filtered)" so users know they are operating on a subset, preventing accidental bulk deletion of the wrong scope.

### Tests (write alongside implementation — TDD):

#### Manual-only for this phase — layout/positioning changes are best verified visually.

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/web typecheck` passes
- [ ] `pnpm --filter @tinyops/web lint` passes

#### Manual Verification:
- [ ] Action bar slides up from bottom when policies are selected
- [ ] Bar stays visible when scrolling down a long policy list
- [ ] Bar slides down when selection is cleared
- [ ] Bar is centered horizontally on all viewport widths
- [ ] Bar does not stretch beyond max-w-lg on wide monitors
- [ ] No layout shift when bar appears/disappears (it's fixed, not in flow)
- [ ] Bar doesn't overlap with other fixed elements (navigation, sidebar)
- [ ] Spring animation matches the feel of approvals/rules page floating bars (same y:20, damping:25, stiffness:400)
- [ ] Navigating to another page while policies are selected → toast says "Selection cleared"
- [ ] Bottom padding added so last policy card isn't hidden behind the bar
- [ ] Screen reader announces selection count changes (aria-live)
- [ ] With search active + select all: floating bar shows "N selected (filtered)"
- [ ] Without search: floating bar shows "N selected" (no suffix)

---

## Phase 5: Partial Failure Detail + Better Success Toast + Recovery

### Overview
Surface per-item failure details when some bulk deletes fail. Improve the success toast. Add beforeunload warning during the operation. Retain failed IDs in selection for retry.

### Implementation:

#### 1. Add beforeunload warning during bulk delete
**File**: `apps/web/src/app/(dashboard)/policies/page.tsx`

Add a `useEffect` that warns users when navigating away during the operation:

```typescript
useEffect(() => {
  if (!bulkDeleting) return;
  const handler = (e: BeforeUnloadEvent) => {
    e.preventDefault();
  };
  window.addEventListener('beforeunload', handler);
  return () => window.removeEventListener('beforeunload', handler);
}, [bulkDeleting]);
```

Also add a note in the confirmation modal description: "Deletion begins immediately once confirmed and cannot be cancelled."

#### 2. Declare deletingIds state + Rewrite handleBulkDelete to retain failed IDs
**File**: `apps/web/src/app/(dashboard)/policies/page.tsx`

First, declare the `deletingIds` state near other state declarations (needed here for the gravity animation in Phase 6):
```typescript
const [deletingIds, setDeletingIds] = useState<Set<string>>(new Set());
```

**Lines 431-448**: Rewrite `handleBulkDelete` to close the modal immediately, show a progress toast, retain failed IDs in selection, and surface failure detail:

```typescript
const handleBulkDelete = async () => {
  setBulkDeleting(true);
  setDeletingIds(new Set(selectedIds));
  setBulkDeleteConfirm(false);
  const deletingToast = toast.loading(`Deleting ${selectedIds.size} policies...`);

  try {
    const result = await apiClient.bulkPolicyAction([...selectedIds], 'delete');
    toast.dismiss(deletingToast);
    refreshListRef.current();

    if (result.failed > 0) {
      const failedIds = new Set(result.errors?.map((err) => err.policyId) ?? []);
      setSelectedIds(failedIds);

      const failedNames = result.errors
        ?.map((err) => {
          const policy = policies.find((p) => p.id === err.policyId);
          return policy?.name ?? err.policyId;
        })
        .slice(0, 5);
      const remaining = (result.errors?.length ?? 0) - (failedNames?.length ?? 0);

      toast.error(`${result.succeeded} deleted, ${result.failed} failed`, {
        description: failedNames
          ? `Failed: ${failedNames.join(', ')}${remaining > 0 ? ` +${remaining} more` : ''}`
          : 'Some policies could not be deleted.',
        duration: 8000,
      });
    } else {
      setSelectedIds(new Set());
      toast.success(`${result.succeeded} policies permanently deleted`, {
        duration: 5000,
      });
    }
  } catch (e) {
    toast.dismiss(deletingToast);
    showErrorToast(e);
  } finally {
    setBulkDeleting(false);
    setDeletingIds(new Set());
  }
};
```

**Key changes from original**:
- Modal closes immediately via `setBulkDeleteConfirm(false)` at the start — no waiting during the operation
- Loading toast shows "Deleting N policies..." while the API processes
- `setDeletingIds` cleared in `finally` block (not just success path) — prevents stuck gravity animation state on error
- On partial failure: `setSelectedIds(failedIds)` retains only the failed policy IDs in selection, enabling one-click retry
- On full success: selection cleared
- Partial failure duration: 8000ms (matches existing error toast patterns)
- Success toast: no description (user already confirmed what they deleted; "Evaluation history has been removed" is redundant with the confirmation dialog)
- `refreshListRef.current()` fires after success — the existing fetch logic at line 154-156 handles the edge case where all policies on the current page are deleted by auto-redirecting to the last valid page (`if (res.data.length === 0 && page > 1) setPage(res.totalPages)`). The gravity animation (0.8s total) provides natural delay before the refresh response arrives, preventing a jarring empty-state flash.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- **handleBulkDelete**: On partial failure, selectedIds is set to the failed policy IDs (not cleared)
- **handleBulkDelete**: On full success, selectedIds is cleared
- **handleBulkDelete**: Modal closes before API call completes

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/web typecheck` passes
- [ ] `pnpm --filter @tinyops/web lint` passes

#### Manual Verification:
- [ ] Full success: Modal closes → loading toast → "N policies permanently deleted"
- [ ] Partial failure: Modal closes → loading toast → error toast with failed policy names (up to 5)
- [ ] Partial failure: "+N more" shown when more than 5 failures
- [ ] Partial failure: Failed policy IDs remain selected in the list for easy retry
- [ ] Closing browser tab during deletion shows "Leave site?" warning
- [ ] Error toast persists for 8 seconds
- [ ] On API error (network failure): loading toast dismissed, error toast shown, deletingIds cleared

---

## Phase 6: Gravity-Drop Animation + Keyboard Shortcuts + Accessibility

### Overview
Enhance the delete exit animation with a gravity-drop effect with stagger. Add `Shift + A` to select all and `Delete` key to trigger bulk delete (avoiding browser-native conflicts with Cmd+A and Backspace). Add accessibility improvements.

### Implementation:

#### 1. Gravity-drop exit animation on policy cards
**File**: `apps/web/src/app/(dashboard)/policies/page.tsx`
**Line 876**: Enhance the exit animation

**Note on `deletingIds` state**: This state is declared here in Phase 6 but referenced in Phase 5's `handleBulkDelete`. When implementing, declare `deletingIds`/`setDeletingIds` in Phase 5 alongside `handleBulkDelete` so both phases have access. The state declaration is shown here for completeness:

```typescript
const [deletingIds, setDeletingIds] = useState<Set<string>>(new Set());
```

Compute the deletion index for stagger. Convert `deletingIds` to an array for stable ordering:
```typescript
const deletingArray = useMemo(() => [...deletingIds], [deletingIds]);
```

Update the motion.div exit animation (line 876). Use the existing `reducedMotion` variable (already declared at line 39 — do NOT call `useReducedMotion()` again):

```typescript
<motion.div
  key={policy.id}
  layout
  initial={{ opacity: 0, y: 4 }}
  animate={{ opacity: 1, y: 0, transition: { duration: 0.2 } }}
  exit={
    reducedMotion
      ? { opacity: 0 }
      : deletingIds.has(policy.id)
        ? {
            opacity: 0,
            y: 40,
            scale: 0.92,
            transition: {
              duration: 0.35,
              delay: Math.min(deletingArray.indexOf(policy.id) * 0.03, 0.45),
              ease: [0.6, 0, 0.9, 0.4],
            },
          }
        : { opacity: 0, scale: 0.98, transition: { duration: 0.15, ease: 'easeIn' } }
  }
  transition={{ layout: { duration: 0.2, ease: 'easeInOut' } }}
>
```

**Design decisions**:
- `ease: [0.6, 0, 0.9, 0.4]` — stronger ease-in curve that approximates gravitational acceleration better than the original `[0.55, 0.085, 0.68, 0.53]` (which felt more like a linear push)
- `delay: index * 0.03` with max 0.45s cap — 30ms stagger per item creates a natural cascade. For 15 items, max delay = 0.45s + 0.35s duration = 0.8s total animation time
- `reducedMotion` check at the top — respects `prefers-reduced-motion` with a simple opacity fade
- Single delete (not in `deletingIds`) uses the original subtle exit

#### 2. Keyboard shortcuts — Shift + A and Delete key
**File**: `apps/web/src/app/(dashboard)/policies/page.tsx`
**Lines 83-114**: Add to the existing keyboard event handler

Add after the existing Escape handler (around line 100). Use a ref for `canDeleteRule` to avoid unstable dependency (the `usePermissions()` hook returns a new function reference every render, which would cause unnecessary event listener teardown/re-attach on every render if added directly to deps):

```typescript
const canDeleteRuleRef = useRef(canDeleteRule);
canDeleteRuleRef.current = canDeleteRule;
```

Then in the keyboard handler, use `canDeleteRuleRef.current()` instead of `canDeleteRule()`:

```typescript
// Select all policies (Shift + A — avoids Cmd+A browser conflict)
if (e.shiftKey && e.key === 'A' && policies.length > 0) {
  e.preventDefault();
  setSelectedIds(new Set(policies.map((p) => p.id)));
  return;
}

// Trigger bulk delete confirmation (Delete key only — Backspace navigates back in Firefox)
if (e.key === 'Delete' && selectedIds.size > 0) {
  e.preventDefault();
  if (canDeleteRuleRef.current()) {
    setBulkDeleteConfirm(true);
  } else {
    toast('Delete requires admin or owner role', { duration: 3000 });
  }
  return;
}
```

**Update the dependency array** (line 114) to include `policies` only. `canDeleteRule` is accessed via ref (stable across renders), so it does NOT go in deps:

```typescript
// BEFORE:
}, [router, selectedIds, query, page, totalPages]);

// AFTER:
}, [router, selectedIds, query, page, totalPages, policies]);
```

**Why a ref for canDeleteRule**: The `usePermissions()` hook returns `canDeleteRule` as a new arrow function on every render (`() => perms.canDeleteRules` at use-permissions.ts:18). Adding an unstable function reference to useEffect deps would cause the keyboard event listener to be torn down and re-attached on every single render — unnecessary churn. The ref pattern (`canDeleteRuleRef.current = canDeleteRule` on each render) keeps the handler stable while always reading the latest permission value.

**Design decisions**:
- `Shift + A` instead of `Cmd+A`: Cmd+A is the browser's native "Select All Text" shortcut. Overriding it breaks text selection on the entire page. `Shift + A` matches the existing pattern of `Shift + E` (edit) and `Shift + D` (toggle) on the policy detail page.
- `Delete` key only (no `Backspace`): Firefox still uses Backspace for back-navigation by default. The `Delete` key has no browser-native side effects and is semantically correct for a destructive action. Note: on Mac compact keyboards, `Delete` requires `fn+delete` (forward-delete). The KeyboardHelp label "Del" is standard shorthand. This is primarily useful on extended keyboards and Windows/Linux.
- `canDeleteRule()` guard on Delete key: non-admins pressing Delete get a brief toast feedback ("Delete requires admin or owner role") rather than silent no-op, matching the tooltip message on the disabled button. This ensures keyboard-only users get feedback:
  ```typescript
  if (e.key === 'Delete' && selectedIds.size > 0) {
    e.preventDefault();
    if (canDeleteRuleRef.current()) {
      setBulkDeleteConfirm(true);
    } else {
      toast('Delete requires admin or owner role', { duration: 3000 });
    }
    return;
  }
  ```
- Input exclusion at lines 85-88 already prevents shortcuts from firing when typing in inputs

#### 3. Update KeyboardHelp with new shortcuts
**File**: `apps/web/src/app/(dashboard)/policies/page.tsx`
**Lines 995-1021**: Add new shortcuts to the keyboard help groups

In the "Policies list" group, add (using `string` type, `+` separator for KeyboardHelp component):
```typescript
{ keys: 'Shift + A', label: 'Select all policies' },
{ keys: 'Del', label: 'Delete selected (admin/owner only)' },
```

#### 4. Accessibility: aria-live region for permission denials
**File**: `apps/web/src/app/(dashboard)/policies/page.tsx`

The floating bar already has `aria-live="assertive"` (added in Phase 4), which announces selection count changes. The disabled Delete button has `aria-disabled="true"`. The Tooltip component applies `aria-describedby` pointing to the tooltip content ("Admin or owner role required"), which screen readers will announce when focus reaches the button.

No additional `aria-live` region is needed — the existing mechanisms cover the use case.

#### 5. Trust repair: one-time banner for first bulk delete post-fix
**File**: `apps/web/src/app/(dashboard)/policies/page.tsx`

**This replaces the success toast from Phase 5's `handleBulkDelete`.** In the full-success branch of `handleBulkDelete`, replace the Phase 5 success toast with this trust-repair-aware version:

```typescript
// In handleBulkDelete, on full success (REPLACES the Phase 5 success toast):
setSelectedIds(new Set());
if (typeof window !== 'undefined' && !localStorage.getItem('bulk-delete-fix-shown')) {
  localStorage.setItem('bulk-delete-fix-shown', '1');
  toast.success(`${result.succeeded} policies permanently deleted`, {
    description: 'Bulk actions have been improved. Previous permission issues have been resolved.',
    duration: 6000,
  });
} else {
  toast.success(`${result.succeeded} policies permanently deleted`, {
    duration: 5000,
  });
}
```

Uses `localStorage` (not `sessionStorage`) so the trust-repair message shows exactly once per browser, then never again. `sessionStorage` would repeat every session which becomes annoying for power users. This is lightweight — no infrastructure needed — and directly addresses the trust damage from the gaslighting error message. Plan to remove this code after ~30 days (add a `// TODO: remove after 2026-06-03` comment).

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- **Keyboard shortcuts**: Shift + A selects all policies
- **Keyboard shortcuts**: Delete key opens bulk delete confirmation when policies are selected and user is admin
- **Keyboard shortcuts**: Delete key does nothing when no policies are selected
- **Keyboard shortcuts**: Delete key shows "Delete requires admin or owner role" toast for non-admin users
- **Keyboard shortcuts**: Shortcuts do not fire when focus is in an input element

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/web typecheck` passes
- [ ] `pnpm --filter @tinyops/web lint` passes

#### Manual Verification:
- [ ] Bulk deleting 5 policies → cards fall with staggered gravity effect (30ms between each)
- [ ] Single deleting 1 policy → standard fade-out (no gravity)
- [ ] `prefers-reduced-motion: reduce` → simple opacity fade, no gravity or movement
- [ ] Shift + A selects all visible policies
- [ ] Delete key opens bulk delete confirmation (when admin + policies selected)
- [ ] Delete key does nothing when typing in search input
- [ ] Backspace does NOT trigger any bulk delete action (no browser back-nav disruption)
- [ ] Keyboard help modal shows "Shift + A" and "Del" shortcuts with correct labels
- [ ] First successful bulk delete in a session shows trust-repair message
- [ ] Subsequent bulk deletes in same session show standard message
- [ ] Screen reader announces "Admin or owner role required" when focus reaches disabled Delete button
- [ ] Non-admin pressing Delete key → toast "Delete requires admin or owner role" (not silent no-op)
- [ ] Confirm button has aria-describedby pointing to type-to-confirm instruction

---

## Testing Strategy

Tests are integrated into each phase above. The approach is TDD — write tests alongside or before implementation.

### Backend tests (Phase 1):
- 7 new tests for `bulkAction` in `policies.controller.test.ts`
- Covers role validation (owner, admin, member), input validation, action routing

### Frontend tests (Phases 2-6):
- `format-error.ts` — FORBIDDEN handler paths, generic 403 fallback (Phase 2)
- `ConfirmationModal` — typeToConfirm behavior, focus trap, case-insensitive matching (Phase 3)
- Keyboard shortcuts — Shift + A, Delete, input exclusion (Phase 6)

### Manual testing checklist (all phases):
- [ ] Admin bulk delete works end-to-end (was broken, now fixed)
- [ ] Member sees disabled Delete with tooltip via span wrapper
- [ ] Type-to-confirm "permanently delete" required for 3+ policies (case-insensitive)
- [ ] Floating bar stays visible on scroll, matches approvals/rules page feel
- [ ] Partial failures show policy names, retain failed IDs in selection
- [ ] Gravity animation plays on bulk delete with stagger
- [ ] Shift + A and Delete shortcuts work (not Cmd+A / Backspace)
- [ ] Screen reader correctly announces disabled state
- [ ] Cross-page navigation clears selection with toast notice
- [ ] beforeunload warning during active bulk delete
- [ ] Trust-repair message on first successful bulk delete (localStorage, once per browser)
- [ ] Filtered view select-all shows "(filtered)" in action bar
- [ ] Non-admin Delete key press shows feedback toast

## Performance Considerations

- **Sequential deletion loop**: The service processes deletions in a `for` loop (service line 513-523). For 50 policies this is acceptable — each delete is a single DB query. A loading toast provides feedback during the wait. No need to parallelize unless we observe latency issues.
- **Floating bar**: Uses `position: fixed` + `shadow-lg`. Matches existing approvals/rules floating bars. The `will-change: transform` from framer-motion assists with compositing. No additional optimization needed.
- **Gravity animation**: 0.35s duration with 0.03s stagger, capped at 0.45s max delay. Total animation time for 15 items ≈ 0.8s. Lightweight — no GSAP needed.
- **beforeunload listener**: Added/removed via useEffect tied to `bulkDeleting` state. Zero overhead when not deleting.

## Migration Notes

No database migrations required. All changes are code-level fixes and UI enhancements.

## References

- Original issue: GitHub #242
- Reviews: `.context/issue-242-reviews.md` (business, UX, consumer)
- JWT payload: `apps/api/src/modules/auth/guards/jwt.guard.ts:11-15`
- RolesGuard pattern: `apps/api/src/modules/auth/guards/roles.guard.ts:27`
- Audit decorator: `apps/api/src/common/interceptors/audit.interceptor.ts:21-26`
- Permissions hook: `apps/web/src/hooks/use-permissions.ts:1-21`
- ROLE_PERMISSIONS: `packages/shared/src/constants/permissions.ts`
- Existing floating bar patterns: `approvals/page.tsx:728`, `rules/page.tsx:919`
