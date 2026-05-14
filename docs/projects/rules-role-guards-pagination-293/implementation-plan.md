## AI Context Summary

- **Purpose**: Add collaboration-oriented role guards and pagination bounds to the rules controller, fixing privilege escalation and DoS vectors
- **Use When**: Implementing issue #293 — rules controller security hardening with member-create/admin-approve model
- **Key Components**: rules.controller.ts, rules.service.ts, permissions.ts, use-permissions.ts, rules list page, rules detail page, rules creation page, format-error.ts
- **Critical Dependencies**: @Roles decorator, RolesGuard, ROLE_PERMISSIONS constant, usePermissions hook, AppException, paginationSchema
- **Common Patterns**: @Roles('owner', 'admin') decorator, paginationSchema + validate(), ownership-aware controller checks, conditional UI rendering via usePermissions
- **Related Files**: approvals.controller.ts (ownership pattern), executions.controller.ts (paginationSchema usage), roles.guard.ts, roles.decorator.ts

# Rules Role Guards & Pagination Bounds — Implementation Plan

## Skills To Be Used

- **manage-tests**: Use when implementing test files in Phase 5

## Overview

Issue #293 identified two security gaps in the rules controller: missing role guards on mutation endpoints and unbounded pagination. After Business, UX, and Consumer reviews, the approved model is collaboration-oriented:

- **Members can create rules** — but they always start in `shadow` mode (enforced server-side at insert time)
- **Members can edit their own non-live rules** — iterate on drafts before admin approval
- **Only admins/owners can set state to `live`**, edit live rules, toggle live rules, or edit others' rules
- **Test endpoints remain open** to all authenticated org members (read-only simulation)
- **Delete, rate-limit, rotate-secret, hmac, retry-scheduler** — already guarded (owner/admin)

## Current State Analysis

### Key Discoveries:
- **19 endpoints** in rules controller; only 5 have `@Roles` guards (delete:150, rate-limit:229, rotate-secret:254, hmac:260, retry-scheduler:270)
- **Pagination has no clamp**: `GET /` (line 74) and `GET /:id/shadow-log` (line 111) pass raw pageSize to service
- **Service `findByOrg`** (line 208) applies `pageSize` directly as SQL LIMIT — no internal cap
- **DB schema defaults `mode='live'`** (`packages/db/src/schema/rules.ts:28`) — rules created without explicit mode are live immediately
- **Service `create()`** (line 24) does NOT insert a `mode` field — relies on DB default (`live`)
- **Frontend creation flow** is two-step: `createRule(yaml)` then `setRuleMode(id, mode)` — race window exists where rule is live between calls
- **Service `toggle()`** (line 244-248) transitions `disabled -> live` and `non-disabled -> disabled` — a member toggling their own disabled rule would escalate to live
- **Create endpoint** accepts `@Body() body: { yaml: string }` — there is NO `body.mode` field
- **Service signatures**: `create(orgId, yamlSource, orgPlan, userId?)`, `update(id, orgId, yamlSource, orgPlan, userId?)`, `setMode(id, orgId, mode)`
- **`paginationSchema`** exists at `packages/shared/src/validation/pagination-schema.ts` and is already used by `executions.controller.ts` via `validate(paginationSchema, {...})`
- **Permissions model** gives members `canCreateRules: true` and `canEditOwnRules: true`, `canToggleRules: false`
- **Type definition** in `permissions.ts` is an explicit `Record<OrgRole, {...}>` with all keys listed — adding a new key requires updating the Record type (lines 3-16)
- **`usePermissions` hook** returns `canEditRule(createdBy)` (1 arg), `canToggleRule()` (0 args), `canDeleteRule()` (0 args)
- **Detail page** calls `canEditRule(rule.createdBy)` at line 558 and `canToggleRule()` at line 564 — no mode param
- **Read-only banner** at line 605 shows when `!canEditRule(rule.createdBy) && !canDeleteRule()`
- **RuleDropdown** passes global `canToggleRules` boolean (line 871), not per-rule check
- **Bulk action bar** (lines 930-932) shows Enable/Shadow/Disable to ALL users without any permission check
- **Creation page code tab** has a `<select>` for mode (lines 537-545) completely ungated

## What We're NOT Doing

- No cursor-based pagination redesign (offset pagination with clamped pageSize is sufficient)
- No changes to pack activation/deactivation flows
- No changes to the RolesGuard, Roles decorator, or guard infrastructure
- No changes to already-guarded endpoints (delete, rate-limit, rotate-secret, hmac, retry-scheduler)
- No new email/notification system (admins discover pending activations via the existing approvals system and the rule detail page)
- No changes to the `createBatch` service method (only used for pack activation, admin-only context)

## Implementation Approach

The fix is split into 5 phases. **Phases 1 and 2 MUST deploy together** (the frontend permission hooks must align with backend behavior). Phases 3 and 4 can deploy incrementally after.

1. **Backend guards + service hardening** — Pagination clamping, force shadow on member-created rules, ownership/state-aware guards on mutations
2. **Permissions model + hook alignment** — Update shared constants, update hook signatures with backward-compatible defaults
3. **Frontend gating (list page)** — Bulk actions, dropdown, per-rule permission checks, empty state
4. **Frontend gating (detail + creation pages)** — Mode restriction, enhanced read-only banner, admin activation CTA, "request activation" flow
5. **Tests** — Unit tests for guard logic, integration tests for permission scenarios

---

## Phase 1: Backend — Role Guards, Pagination & Service Hardening

### Overview
Fix the security gaps at the source: clamp pagination, force member-created rules into shadow mode at the DB layer (eliminating the race condition), and add ownership/state-aware guards to mutation endpoints.

### Implementation:

#### 1. Pagination Clamping via `paginationSchema`
**File**: `apps/api/src/modules/rules/rules.controller.ts`

Import the existing `paginationSchema` from `@tinyops/shared` (already used by `executions.controller.ts`):

```typescript
import { paginationSchema } from '@tinyops/shared';
```

Update `list()` method (line 74-86):

```typescript
@Get()
async list(
  @Req() req: AuthenticatedRequest,
  @Query('page') page?: string,
  @Query('pageSize') pageSize?: string,
) {
  const pagination = validate(paginationSchema, {
    page: page ?? 1,
    pageSize: pageSize ?? 20,
  });
  const result = await this.rulesService.findByOrg(
    req.user.orgId,
    pagination.page,
    pagination.pageSize,
  );
  return { ...result, data: result.data.map(toRuleResponse) };
}
```

Update `getShadowLog()` method (line 111-124):

```typescript
@Get(':id/shadow-log')
async getShadowLog(
  @Req() req: AuthenticatedRequest,
  @Param('id') id: string,
  @Query('page') page?: string,
  @Query('pageSize') pageSize?: string,
) {
  const pagination = validate(paginationSchema, {
    page: page ?? 1,
    pageSize: pageSize ?? 20,
  });
  return this.executionsService.findByOrgId(req.user.orgId, {
    ruleId: id,
    mode: 'shadow',
    page: pagination.page,
    pageSize: pagination.pageSize,
  });
}
```

This uses Zod coercion with `.positive().max(100).catch(20)`. Because `.catch()` absorbs parse failures, `validate()` will never throw for invalid pagination input — values are silently coerced (not rejected with 400). For example: `pageSize=999` becomes 20 (fails max(100), catch returns 20); `page=-1` becomes 1 (fails positive(), catch returns 1). This is the established pattern used by `executions.controller.ts`.

#### 2. Force Shadow Mode on Member-Created Rules (Service Layer)
**File**: `apps/api/src/modules/rules/rules.service.ts`
**Method**: `create()` (line 24)

Add a `callerRole` parameter and override the insert to set `mode: 'shadow'` for members. This eliminates the race condition where a rule is briefly `live` between creation and the separate `setRuleMode` call.

Update the method signature:

```typescript
async create(orgId: string, yamlSource: string, orgPlan: PlanType, userId?: string, callerRole?: string) {
```

In the `db.insert(rules).values({...})` block (line 33-52), use **conditional spread** (NOT `undefined` values — Drizzle on a `.notNull().default('live')` column may insert NULL if `undefined` is passed explicitly, violating the constraint):

```typescript
const [rule] = await db
  .insert(rules)
  .values({
    orgId,
    name: parsed.name,
    description: parsed.description,
    yamlSource,
    parsedRule: parsed,
    triggerType: parsed.trigger.type,
    triggerConfig: parsed.trigger,
    conditionConfig: parsed.condition ?? null,
    actionConfig: parsed.action,
    scheduleGuard: parsed.schedule_guard ? { ... } : null,
    webhookSecret,
    createdBy: userId ?? null,
    ...(callerRole === 'member' ? { mode: 'shadow' as const, enabled: true } : {}),
  })
  .returning();
```

This means:
- Admins/owners: `mode` and `enabled` fields are NOT in the insert — DB default applies (`mode='live'`, `enabled=true`)
- Members: `mode='shadow'` and `enabled=true` are explicitly set at INSERT time — no race condition

**Note on `createBatch()`** (line 99): This method calls `this.create(orgId, ...)` without passing `callerRole`. Since `callerRole` is optional and defaults to `undefined`, the conditional spread produces `{}` (empty object), so the DB default (`live`) applies. This is correct — `createBatch` is only used for pack activation, which is an admin operation. No change needed, but add a comment documenting this assumption.

#### 3. Update Create Controller to Pass Role
**File**: `apps/api/src/modules/rules/rules.controller.ts`
**Method**: `create()` (line 60-67)

```typescript
@Post()
@Audit({ action: 'rule.created', resourceType: 'rule' })
async create(@Req() req: AuthenticatedRequest, @Body() body: { yaml: string }) {
  const org = await this.organizationsService.findById(req.user.orgId);
  const result = await this.rulesService.create(
    req.user.orgId,
    body.yaml,
    (org?.plan ?? 'free') as PlanType,
    req.user.userId,
    req.user.orgRole,
  );
  const { warnings, ...rule } = result;
  return { ...toRuleResponse(rule), warnings };
}
```

No `@Roles` decorator — all org members can create. The service enforces shadow mode for members.

#### 4. Update Endpoint — Ownership + State-Aware Guard
**File**: `apps/api/src/modules/rules/rules.controller.ts`
**Method**: `update()` (line 133-147)

Add authorization logic BEFORE the existing service call. Keep the existing service call signature intact:

```typescript
@Put(':id')
@Audit({
  action: 'rule.edited',
  resourceType: 'rule',
  getMetadata: (_body, result) => ({ updatedFields: ['yamlSource'] }),
})
async update(
  @Req() req: AuthenticatedRequest,
  @Param('id') id: string,
  @Body() body: { yaml: string },
) {
  const role = req.user.orgRole;

  if (!['owner', 'admin'].includes(role)) {
    const rule = await this.rulesService.findByIdAndOrg(id, req.user.orgId);
    if (!rule) {
      throw new AppException({ code: 'NOT_FOUND', message: 'Rule not found', status: HttpStatus.NOT_FOUND, recoverable: false });
    }
    if (rule.createdBy !== req.user.userId) {
      throw new AppException({
        code: 'FORBIDDEN',
        message: 'You can only edit rules you created. Contact an admin to modify this rule.',
        status: HttpStatus.FORBIDDEN,
        recoverable: false,
      });
    }
    if (rule.mode === 'live') {
      throw new AppException({
        code: 'FORBIDDEN',
        message: 'Only admins can edit live rules. Request admin approval to make changes.',
        status: HttpStatus.FORBIDDEN,
        recoverable: false,
      });
    }
  }

  const org = await this.organizationsService.findById(req.user.orgId);
  const result = await this.rulesService.update(id, req.user.orgId, body.yaml, (org?.plan ?? 'free') as PlanType, req.user.userId);
  return toRuleResponse(result);
}
```

Note: The service `update()` signature is `update(id, orgId, yamlSource, orgPlan, userId?)` — preserved exactly.

#### 5. setState Endpoint — Admin-Only for Live Transitions
**File**: `apps/api/src/modules/rules/rules.controller.ts`
**Method**: `setState()` (line 168-182)

```typescript
@Post(':id/state')
@Audit({
  action: 'rule.mode_changed',
  resourceType: 'rule',
  getMetadata: (body) => ({ after: { mode: (body as { mode?: string })?.mode } }),
})
async setState(
  @Req() req: AuthenticatedRequest,
  @Param('id') id: string,
  @Body() body: { mode: string },
) {
  const { mode } = validate(setModeSchema, body);
  const role = req.user.orgRole;

  if (!['owner', 'admin'].includes(role)) {
    if (mode === 'live') {
      throw new AppException({
        code: 'FORBIDDEN',
        message: 'Only admins can activate rules to live mode. Request admin approval.',
        status: HttpStatus.FORBIDDEN,
        recoverable: false,
      });
    }
    const rule = await this.rulesService.findByIdAndOrg(id, req.user.orgId);
    if (!rule) {
      throw new AppException({ code: 'NOT_FOUND', message: 'Rule not found', status: HttpStatus.NOT_FOUND, recoverable: false });
    }
    if (rule.createdBy !== req.user.userId) {
      throw new AppException({
        code: 'FORBIDDEN',
        message: 'You can only change the state of rules you created.',
        status: HttpStatus.FORBIDDEN,
        recoverable: false,
      });
    }
    if (rule.mode === 'live') {
      throw new AppException({
        code: 'FORBIDDEN',
        message: 'Only admins can change the state of live rules.',
        status: HttpStatus.FORBIDDEN,
        recoverable: false,
      });
    }
  }

  const result = await this.rulesService.setMode(id, req.user.orgId, mode);
  return toRuleResponse(result);
}
```

Note: validation via `setModeSchema` is preserved (already exists at line 34-38). Service call is `setMode(id, orgId, mode)`.

#### 6. Toggle Endpoint — Block Members from Escalating to Live
**File**: `apps/api/src/modules/rules/rules.controller.ts`
**Method**: `toggle()` (line 161-166)

**Critical fix**: The service `toggle()` transitions `disabled -> live`. The controller must check the TARGET mode, not just the current mode.

```typescript
@Post(':id/toggle')
@Audit({ action: 'rule.toggled', resourceType: 'rule' })
async toggle(@Req() req: AuthenticatedRequest, @Param('id') id: string) {
  const role = req.user.orgRole;

  if (!['owner', 'admin'].includes(role)) {
    const rule = await this.rulesService.findByIdAndOrg(id, req.user.orgId);
    if (!rule) {
      throw new AppException({ code: 'NOT_FOUND', message: 'Rule not found', status: HttpStatus.NOT_FOUND, recoverable: false });
    }
    if (rule.createdBy !== req.user.userId) {
      throw new AppException({
        code: 'FORBIDDEN',
        message: 'You can only toggle rules you created.',
        status: HttpStatus.FORBIDDEN,
        recoverable: false,
      });
    }
    // Service toggle() does: disabled -> live, non-disabled -> disabled
    // Members cannot escalate to live via toggle
    const targetMode = rule.mode === 'disabled' ? 'live' : 'disabled';
    if (targetMode === 'live') {
      throw new AppException({
        code: 'FORBIDDEN',
        message: 'Only admins can activate rules to live mode. Use the state control to switch between shadow and disabled.',
        status: HttpStatus.FORBIDDEN,
        recoverable: false,
      });
    }
    if (rule.mode === 'live') {
      throw new AppException({
        code: 'FORBIDDEN',
        message: 'Only admins can toggle live rules.',
        status: HttpStatus.FORBIDDEN,
        recoverable: false,
      });
    }
  }

  const result = await this.rulesService.toggle(id, req.user.orgId);
  return toRuleResponse(result);
}
```

This means for members: toggle only works on `shadow -> disabled` and `live` rules are always blocked (both as source and as target).

#### 7. Test Endpoints — No Changes
`POST :id/test` (line 294) and `POST :id/test-webhook` (line 276) remain open to all authenticated org members. Testing is read-only simulation.

#### 8. Retry-Scheduler — Already Guarded
`POST :id/retry-scheduler` (line 269-274) already has `@Roles('owner', 'admin')`. No change needed.

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/api build` passes (TypeScript compilation)
- [ ] Existing tests continue to pass
- [ ] No lint errors introduced

#### Manual Verification:
- [ ] Member creates rule → stored with `mode='shadow'` in DB (no race)
- [ ] Admin creates rule → stored with `mode='live'` (current behavior preserved)
- [ ] Member editing their own shadow rule → 200 OK
- [ ] Member editing another user's rule → 403 FORBIDDEN
- [ ] Member editing a live rule (even their own) → 403 FORBIDDEN
- [ ] Member setting state to live → 403 FORBIDDEN
- [ ] Member setting own shadow rule to disabled → 200 OK
- [ ] Member toggling own disabled rule → 403 (would go to live)
- [ ] Member toggling own shadow rule → 200 (goes to disabled)
- [ ] Admin can do all operations freely
- [ ] `GET /rules?pageSize=999` returns at most 100 items
- [ ] `GET /rules?pageSize=-1` defaults to 20
- [ ] Test endpoints work for all roles

---

## Phase 2: Shared Permissions Model & Hook Alignment

### Overview
Update the shared permissions constants and the `usePermissions` hook to reflect the new collaboration model. The hook signature changes are backward-compatible (new `mode` parameter is optional with safe defaults).

### Implementation:

#### 1. Update Permissions Type Definition AND Constants
**File**: `packages/shared/src/constants/permissions.ts`

The type is an explicit `Record<OrgRole, {...}>` with listed keys (lines 3-16). Both the type definition AND the values must be updated:

```typescript
import type { OrgRole } from '../types/user';

export const ROLE_PERMISSIONS: Record<OrgRole, {
  canCreateRules: boolean;
  canEditOwnRules: boolean;
  canEditAllRules: boolean;
  canDeleteRules: boolean;
  canToggleRules: boolean;
  canSetRulesLive: boolean;
  canManagePacks: boolean;
  canManageMembers: boolean;
  canManageOrg: boolean;
  canApprove: boolean;
  canViewAuditLog: boolean;
  canExportAuditLog: boolean;
  canManageBilling: boolean;
}> = {
  owner: {
    canCreateRules: true,
    canEditOwnRules: true,
    canEditAllRules: true,
    canDeleteRules: true,
    canToggleRules: true,
    canSetRulesLive: true,
    canManagePacks: true,
    canManageMembers: true,
    canManageOrg: true,
    canApprove: true,
    canViewAuditLog: true,
    canExportAuditLog: true,
    canManageBilling: true,
  },
  admin: {
    canCreateRules: true,
    canEditOwnRules: true,
    canEditAllRules: true,
    canDeleteRules: true,
    canToggleRules: true,
    canSetRulesLive: true,
    canManagePacks: true,
    canManageMembers: true,
    canManageOrg: true,
    canApprove: true,
    canViewAuditLog: true,
    canExportAuditLog: true,
    canManageBilling: false,
  },
  member: {
    canCreateRules: true,
    canEditOwnRules: true,
    canEditAllRules: false,
    canDeleteRules: false,
    canToggleRules: false,
    canSetRulesLive: false,
    canManagePacks: false,
    canManageMembers: false,
    canManageOrg: false,
    canApprove: false,
    canViewAuditLog: true,
    canExportAuditLog: false,
    canManageBilling: false,
  },
};
```

#### 2. Update usePermissions Hook
**File**: `apps/web/src/hooks/use-permissions.ts`

The new `mode` parameter is optional. When not provided AND user is not admin, the function returns `false` (safe default — prevents showing UI that will 403):

```typescript
import { useSession } from 'next-auth/react';
import { ROLE_PERMISSIONS, type OrgRole } from '@tinyops/shared';

export function usePermissions() {
  const { data: session } = useSession();
  const role = ((session as { user?: { orgRole?: string } })?.user?.orgRole ?? 'member') as OrgRole;
  const perms = ROLE_PERMISSIONS[role] ?? ROLE_PERMISSIONS.member;
  const userId = (session as { user?: { id?: string } })?.user?.id;

  return {
    role,
    ...perms,
    canEditRule: (createdBy?: string | null, mode?: string | null) => {
      if (perms.canEditAllRules) return true;
      if (!perms.canEditOwnRules) return false;
      if (!mode) return false; // safe default: if mode unknown, deny for non-admins
      if (mode === 'live') return false;
      return !!createdBy && createdBy === userId;
    },
    canToggleRule: (createdBy?: string | null, mode?: string | null) => {
      if (perms.canToggleRules) return true;
      if (!perms.canEditOwnRules) return false;
      if (!mode) return false; // safe default
      if (mode === 'live') return false;
      // Members can only toggle own non-live rules, and only shadow->disabled (not disabled->live)
      // But the UI will use setState for granular control; toggle is legacy
      return !!createdBy && createdBy === userId && mode !== 'disabled';
    },
    canDeleteRule: () => perms.canDeleteRules,
  };
}
```

Key design decisions:
- `canSetRulesLive` is spread as a plain boolean (via `...perms`) — accessed as `canSetRulesLive` not `canSetLive()`. Consistent with other boolean permissions.
- `canEditRule(createdBy, mode)` with `mode` optional — if mode is not passed (e.g., from a stale call site), non-admins get `false`. This prevents showing an Edit button that will 403.
- `canToggleRule(createdBy, mode)` — for members, only allows toggling their own `shadow` rules (shadow -> disabled). `disabled` rules are blocked because toggle would escalate to `live`.

#### 3. Update Permissions Matrix Component
**File**: `apps/web/src/components/team/permissions-matrix.tsx`

Add the new `canSetRulesLive` key to the `PERMISSION_LABELS` map, placed after `canToggleRules`:

```typescript
canSetRulesLive: 'Promote rules to live',
```

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/shared build` passes
- [ ] `pnpm --filter @tinyops/web build` passes (no missing properties on Record type)
- [ ] No type errors from consuming components

#### Manual Verification:
- [ ] `canSetRulesLive` is `false` for members, `true` for admin/owner
- [ ] `canEditRule(userId, 'shadow')` returns true for members on own rules
- [ ] `canEditRule(userId, 'live')` returns false for members
- [ ] `canEditRule(userId)` (no mode) returns false for members (safe default)
- [ ] `canEditRule(userId, 'shadow')` returns true for admins regardless of createdBy
- [ ] `canToggleRule(userId, 'shadow')` returns true for members on own rules
- [ ] `canToggleRule(userId, 'disabled')` returns false for members (would escalate to live)
- [ ] `canToggleRule()` (no args) returns false for members (safe default)

---

## Phase 3: Frontend — Rules List Page Gating

### Overview
Update the rules list page with per-rule permission checks, accessible disabled states, and inline guidance. No "Contributor" badge — the UI adapts silently.

### Implementation:

#### 1. Update usePermissions Destructuring & Add Per-Rule Logic
**File**: `apps/web/src/app/(dashboard)/rules/page.tsx`

Update the permissions destructuring (currently uses `canToggleRules` and `canDeleteRules` at ~line 230):

```typescript
const { role, canToggleRules, canDeleteRules, canSetRulesLive, canToggleRule, canEditRule } = usePermissions();
```

#### 2. RuleDropdown — Per-Rule Permission Checks with Semantic Disabled State
**File**: `apps/web/src/app/(dashboard)/rules/page.tsx`

Update the `RuleDropdown` component (line 148) to accept rule `createdBy` and `mode`, and compute per-rule permissions:

```tsx
function RuleDropdown({
  rule,
  onToggle,
  onDelete,
  canToggle,
  canDelete,
}: {
  rule: RuleRow;
  onToggle: () => void;
  onDelete: () => void;
  canToggle: boolean;
  canDelete: boolean;
}) {
```

Update where `RuleDropdown` is called (line 867-873) to pass per-rule permissions:

```tsx
<RuleDropdown
  rule={rule}
  onToggle={() => handleToggle(rule.id)}
  onDelete={() => setDeleteTarget(rule)}
  canToggle={canToggleRule(rule.createdBy, rule.mode)}
  canDelete={canDeleteRules}
/>
```

Inside the dropdown menu, replace hidden items with semantic disabled buttons.

**Accessibility pattern decision**: Use native `disabled` attribute (removes from tab order). Rationale: dropdown items are already inside a menu that opens on demand — keyboard users can discover that toggle exists by opening the menu; they don't need to tab through disabled items. This matches how native `<select>` handles disabled `<option>` elements.

```tsx
{canToggle ? (
  <button
    onClick={(e) => { e.preventDefault(); e.stopPropagation(); setOpen(false); onToggle(); }}
    className="w-full flex items-center gap-2.5 px-3 py-2 text-xs text-content-secondary hover:bg-surface-tertiary transition-colors"
  >
    {rule.mode !== 'disabled' ? <ToggleLeft className="h-3.5 w-3.5" /> : <ToggleRight className="h-3.5 w-3.5" />}
    {rule.mode !== 'disabled' ? 'Disable' : 'Enable'}
  </button>
) : (
  <button
    type="button"
    disabled
    className="w-full flex items-center gap-2.5 px-3 py-2 text-xs text-content-tertiary cursor-not-allowed opacity-50"
  >
    {rule.mode !== 'disabled' ? <ToggleLeft className="h-3.5 w-3.5" /> : <ToggleRight className="h-3.5 w-3.5" />}
    <span>{rule.mode !== 'disabled' ? 'Disable' : 'Enable'}</span>
    <span className="ml-auto text-2xs">Admin</span>
  </button>
)}
```

Same pattern for delete:

```tsx
{canDelete ? (
  <>
    <div className="my-1 border-t border-edge" />
    <button onClick={(e) => { e.preventDefault(); e.stopPropagation(); setOpen(false); onDelete(); }} className="w-full flex items-center gap-2.5 px-3 py-2 text-xs text-danger hover:bg-danger/5 transition-colors">
      <Trash2 className="h-3.5 w-3.5" /> Delete
    </button>
  </>
) : (
  <>
    <div className="my-1 border-t border-edge" />
    <button type="button" disabled className="w-full flex items-center gap-2.5 px-3 py-2 text-xs text-content-tertiary cursor-not-allowed opacity-50">
      <Trash2 className="h-3.5 w-3.5" />
      <span>Delete</span>
      <span className="ml-auto text-2xs">Admin</span>
    </button>
  </>
)}
```

#### 3. Bulk Action Bar — Single Inline Message for Members
**File**: `apps/web/src/app/(dashboard)/rules/page.tsx`
**Lines**: 920-950

Replace three identical disabled buttons with one clear message. Add `role="status"` for screen reader announcement:

```tsx
{isSelecting && (
  <motion.div ...>
    <span className="text-sm text-content-secondary">{selectedIds.size} selected</span>
    {canSetRulesLive ? (
      <>
        <Button size="sm" onClick={() => handleBulkSetMode('live')}>Enable</Button>
        <Button variant="secondary" size="sm" onClick={() => handleBulkSetMode('shadow')}>Shadow</Button>
        <Button variant="secondary" size="sm" onClick={() => handleBulkSetMode('disabled')}>Disable</Button>
      </>
    ) : (
      <span role="status" className="text-xs text-content-tertiary px-3 py-1.5 rounded-lg bg-surface-tertiary/50">
        Bulk state changes require admin access
      </span>
    )}
    {canDeleteRules && (
      <Button variant="danger" size="sm" onClick={() => { ... }}>Delete</Button>
    )}
    <button type="button" onClick={() => setSelectedIds(new Set())} className="ml-1 text-content-tertiary hover:text-content-secondary transition-colors" aria-label="Clear selection">
      <X className="h-4 w-4" />
    </button>
  </motion.div>
)}
```

#### 4. handleToggle — Optimistic Permission Check with Actionable Guidance
**File**: `apps/web/src/app/(dashboard)/rules/page.tsx`
**Line**: 441-446

Add a client-side permission check BEFORE the optimistic update to prevent flash-then-revert. Include actionable guidance in the error:

```typescript
const handleToggle = async (ruleId: string) => {
  const current = rules.find((r) => r.id === ruleId);
  if (!current) return;
  if (!canToggleRule(current.createdBy, current.mode)) {
    toast.error('Only admins can enable this rule. Open the rule to request activation.');
    return;
  }
  const newMode = current.mode === 'disabled' ? 'live' : 'disabled';
  setRules((prev) => prev.map((r) => r.id === ruleId ? { ...r, mode: newMode } : r));
  try { await apiClient.toggleRule(ruleId); } catch { fetchRules(); }
};
```

#### 5. Empty State — Explain the Workflow
**File**: `apps/web/src/app/(dashboard)/rules/page.tsx`
**Lines**: 138-145

Update the empty state to explain the full contribution loop for members:

```tsx
<Link href="/rules/new">
  <Button size="lg">
    <Plus className="h-4 w-4" />
    {canSetRulesLive ? 'Create your first rule' : 'Draft your first rule'}
  </Button>
</Link>
{!canSetRulesLive && (
  <p className="text-xs text-content-tertiary mt-2 max-w-xs text-center">
    Rules you create start in shadow mode so you can test them safely. When ready, share with your admin to activate.
  </p>
)}
```

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/web build` passes
- [ ] No TypeScript errors from updated hook signatures

#### Manual Verification:
- [ ] Member sees per-rule disabled toggle/delete in dropdown with "Admin" label (not hidden)
- [ ] Member sees "Bulk state changes require admin access" inline message (not 3 disabled buttons)
- [ ] Member sees "Draft your first rule" + explanation in empty state
- [ ] Member can still toggle their own shadow rules via dropdown (shadow -> disabled)
- [ ] Admin/owner sees full controls without restrictions
- [ ] "Test run" and "View details" in dropdown remain accessible to all roles
- [ ] Clicking handleToggle on a rule the member can't toggle shows toast error (no flash)

---

## Phase 4: Frontend — Detail Page & Creation Page

### Overview
Update the rule detail page to pass `mode` to permission checks, enhance the read-only banner with contextual messaging, add an admin "Activate Rule" CTA, add a member "Request Activation" flow, and restrict the creation page mode selection (both visual and code tabs).

### Implementation:

#### 1. Creation Page — Restrict Live Mode (Visual Tab)
**File**: `apps/web/src/app/(dashboard)/rules/new/page.tsx`
**Lines**: 464-478

Add `usePermissions` and gate the live radio:

```tsx
const { canSetRulesLive } = usePermissions();

// In the mode selection (line 468-477):
{(['shadow', 'live', 'disabled'] as RuleMode[]).map((m) => (
  <label
    key={m}
    className={cn(
      'flex items-start gap-3',
      m === 'live' && !canSetRulesLive ? 'cursor-not-allowed opacity-50' : 'cursor-pointer'
    )}
  >
    <input
      type="radio"
      name="rule-mode"
      value={m}
      checked={mode === m}
      onChange={() => setMode(m)}
      disabled={m === 'live' && !canSetRulesLive}
    />
    <div>
      <span className="text-sm text-content-primary capitalize">{m}</span>
      {m === 'live' && !canSetRulesLive && (
        <span className="text-2xs text-content-tertiary ml-2">(Admin only)</span>
      )}
      <p className="text-2xs text-content-tertiary">{modeDescriptions[m]}</p>
    </div>
  </label>
))}
```

Add informational note below mode selection for members:

```tsx
{!canSetRulesLive && (
  <p className="text-xs text-content-tertiary mt-3 flex items-center gap-1.5">
    <Info className="h-3.5 w-3.5 shrink-0" />
    Your rule starts in shadow mode. When you're ready, share it with your admin to activate.
  </p>
)}
```

#### 2. Creation Page — Restrict Live Mode (Code Tab)
**File**: `apps/web/src/app/(dashboard)/rules/new/page.tsx`
**Lines**: 537-545

Gate the `<select>` dropdown in the code tab:

```tsx
<select
  value={mode}
  onChange={(e) => setMode(e.target.value as RuleMode)}
  className="h-7 px-2 rounded-md bg-surface-secondary border border-edge text-xs text-content-primary focus:outline-none focus:ring-2 focus:ring-accent/30"
>
  <option value="shadow">Shadow</option>
  <option value="live" disabled={!canSetRulesLive}>
    Live{!canSetRulesLive ? ' (Admin)' : ''}
  </option>
  <option value="disabled">Disabled</option>
</select>
```

#### 3. Creation Page — Post-Create Success Guidance & Redirect
**File**: `apps/web/src/app/(dashboard)/rules/new/page.tsx`
**Lines**: 257-271 (inside `handleCreate` success path)

After successful creation, if member: show actionable toast and redirect to the rule detail page (not the list page) so "Request Activation" is immediately visible:

```typescript
let toastMsg = 'Rule created';
if (triggerType === 'schedule' && triggerConfig.cron) {
  const next = nextRunTime(triggerConfig.cron);
  if (next) {
    toastMsg += ` — next run ${next.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}`;
  }
}
if (!canSetRulesLive) {
  toastMsg += ' in shadow mode. Request activation when you\'re ready.';
} else if (mode === 'shadow') {
  toastMsg += ' (shadow mode)';
}
toast.success(toastMsg);

// Members always redirect to the detail page so "Request Activation" is visible
if (!canSetRulesLive && created?.id) {
  router.push(`/rules/${created.id}`);
} else if (triggerType === 'webhook' && triggerConfig.source === 'generic' && created?.id) {
  router.push(`/rules/${created.id}?tab=activity`);
} else {
  router.push('/rules');
}
```

This ensures:
- Members land on the detail page where "Request Activation" button is visible
- Toast says "Request activation when you're ready" (actionable, not vague)
- Admins retain current behavior (redirect to list or webhook detail)

#### 4. Detail Page — Pass Mode to Permission Checks
**File**: `apps/web/src/app/(dashboard)/rules/[id]/page.tsx`

Update all permission check call sites to pass `rule.mode`:

```tsx
// Line 558: Edit button
{canEditRule(rule.createdBy, rule.mode) && (
  <Button variant="secondary" size="sm" onClick={handleEdit}>
    <Pencil className="h-3.5 w-3.5" />
    Edit
  </Button>
)}

// Line 564: State control — show for users who can toggle OR admins
{canToggleRule(rule.createdBy, rule.mode) && (
  <RuleStateControl
    mode={(rule.mode ?? 'live') as 'disabled' | 'shadow' | 'live'}
    onChange={handleModeChange}
    canSetLive={canSetRulesLive}
  />
)}
```

Also update the `RuleStateControl` component to accept `canSetLive` prop and disable the "Live" option:

```tsx
// Inside RuleStateControl, disable the live button:
<button
  disabled={m === 'live' && !canSetLive}
  aria-disabled={m === 'live' && !canSetLive ? 'true' : undefined}
  className={cn(
    // existing classes...
    m === 'live' && !canSetLive && 'opacity-50 cursor-not-allowed'
  )}
  onClick={() => canSetLive || m !== 'live' ? onChange(m) : undefined}
>
  {m === 'live' && !canSetLive ? 'Live (Admin)' : m.charAt(0).toUpperCase() + m.slice(1)}
</button>
```

#### 5. Detail Page — Enhanced Read-Only Banner
**File**: `apps/web/src/app/(dashboard)/rules/[id]/page.tsx`
**Lines**: 605-618

Replace the current banner with contextual messaging and proper condition:

```tsx
{!canEditRule(rule.createdBy, rule.mode) && !canDeleteRule() && (
  <div className="rounded-xl border border-accent/15 bg-accent/[0.03] p-4 mb-6" role="status">
    <div className="flex items-start gap-3">
      <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-accent/10 shrink-0">
        <Eye className="h-4 w-4 text-accent" />
      </div>
      <div className="flex-1">
        <p className="text-sm font-medium text-content-primary">View-only access</p>
        <p className="text-xs text-content-tertiary mt-0.5">
          {rule.mode === 'live'
            ? 'This rule is live. Only admins can edit live rules.'
            : rule.createdBy !== currentUserId
              ? 'This rule was created by another team member. You can view its configuration and activity.'
              : 'You don\'t have edit access to this rule right now. Contact your team admin if this is unexpected.'}
        </p>
      </div>
      <Button variant="ghost" size="sm" onClick={() => setShowApprovalModal(true)}>
        Request Access
      </Button>
    </div>
  </div>
)}
```

#### 6. Detail Page — Admin "Activate Rule" CTA
**File**: `apps/web/src/app/(dashboard)/rules/[id]/page.tsx`

First, add a `success` variant to the Button component:

**File**: `apps/web/src/components/ui/button.tsx` (line 21, after `warning` variant)

```typescript
success: 'bg-status-success-subtle text-status-success border border-status-success/20 hover:bg-status-success-muted',
```

Then show a contextual activation button for admins viewing member-created shadow rules:

```tsx
{canSetRulesLive && rule.mode === 'shadow' && rule.createdBy && rule.createdBy !== currentUserId && (
  <Button
    size="sm"
    variant="success"
    onClick={() => handleModeChange('live')}
  >
    <Zap className="h-3.5 w-3.5" />
    Activate Rule
  </Button>
)}
```

This uses semantic design system tokens via the new `success` variant (matching the existing `danger` and `warning` pattern) rather than hardcoded Tailwind color classes.

#### 7. Detail Page — Member "Request Activation" CTA
**File**: `apps/web/src/app/(dashboard)/rules/[id]/page.tsx`

For members viewing their own shadow rule, show a distinct "Request Activation" button (separate from the generic "Request Edit Access"):

```tsx
{!canSetRulesLive && rule.mode === 'shadow' && rule.createdBy === currentUserId && !pendingApproval && (
  <Button
    variant="secondary"
    size="sm"
    onClick={() => setShowApprovalModal(true)}
  >
    <ArrowUpCircle className="h-3.5 w-3.5" />
    Request Activation
  </Button>
)}

{/* After request is submitted, show disabled state with pending indicator */}
{!canSetRulesLive && rule.mode === 'shadow' && rule.createdBy === currentUserId && pendingApproval && (
  <Button variant="ghost" size="sm" disabled>
    <Clock className="h-3.5 w-3.5" />
    Activation Requested
  </Button>
)}
```

This opens the existing `ApprovalModal` with `actionType="promote_to_live"` so the admin knows this is a promotion request. The `!pendingApproval` guard prevents duplicate requests — once submitted, the button changes to "Activation Requested" (disabled).

**Post-submission flow**:
1. Member clicks "Request Activation" → ApprovalModal opens with `actionType="promote_to_live"`
2. On submit: approval record is created, toast shows "Activation requested. Your admin will see this on the rule's detail page."
3. Button becomes "Activation Requested" (disabled) — `pendingApproval` state is populated
4. Admin visits the rule's detail page → sees both the `ApprovalBanner` (existing, line 578-592) AND the "Activate Rule" CTA
5. Admin approves → approval resolved, rule mode set to `live`
6. Member's next page load shows the rule as live

**Admin discovery**: Admins see pending activation requests via the existing `ApprovalBanner` component when they visit the rule's detail page. The existing approvals system also surfaces pending requests on the `/approvals` page (centralized queue). No new notification system needed — the existing infrastructure handles it.

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/web build` passes
- [ ] No TypeScript errors from updated function signatures

#### Manual Verification:
- [ ] Member on creation page (visual tab) sees "Live" radio disabled with "(Admin only)" label
- [ ] Member on creation page (code tab) sees "Live (Admin)" option disabled in select
- [ ] Member on creation page sees info note about shadow mode
- [ ] After member creates rule, toast says "in shadow mode. Share with your admin when ready to activate."
- [ ] Member viewing their own shadow rule sees Edit button + "Request Activation" button
- [ ] Member viewing their own live rule sees read-only banner ("This rule is live. Only admins can edit live rules.")
- [ ] Member viewing another member's shadow rule sees read-only banner ("created by another team member")
- [ ] Admin viewing a member's shadow rule sees "Activate Rule" button (variant="success")
- [ ] Admin can freely edit/toggle any rule regardless of creator or state
- [ ] RuleStateControl disables "Live" option for members with "(Admin)" suffix

---

## Phase 5: Tests

### Overview
Write unit tests covering the new authorization logic and pagination bounds. Focus on the decision boundaries (member vs admin, own vs other, live vs shadow, toggle target mode).

### Tests (write alongside implementation — TDD):

> Use the `manage-tests` skill (planning mode) to generate detailed specs for this phase.

#### Unit Tests:

**File**: `apps/api/src/modules/rules/rules.controller.spec.ts` (create or extend)

Test cases for the controller authorization logic:

| Scenario | Role | Current Mode | Target | Ownership | Expected |
|----------|------|-------------|--------|-----------|----------|
| Create rule | member | N/A | N/A | N/A | 201 OK, stored as shadow |
| Create rule | admin | N/A | N/A | N/A | 201 OK, stored as live |
| Edit own shadow rule | member | shadow | — | own | 200 OK |
| Edit own live rule | member | live | — | own | 403 FORBIDDEN |
| Edit other's shadow rule | member | shadow | — | other | 403 FORBIDDEN |
| Edit any rule | admin | any | — | any | 200 OK |
| Set state to live (own shadow) | member | shadow | live | own | 403 FORBIDDEN |
| Set state to disabled (own shadow) | member | shadow | disabled | own | 200 OK |
| Set state to shadow (own disabled) | member | disabled | shadow | own | 200 OK |
| Set state to live | admin | shadow | live | any | 200 OK |
| Set state (other's rule) | member | shadow | disabled | other | 403 FORBIDDEN |
| Set state (live rule) | member | live | disabled | own | 403 FORBIDDEN |
| Toggle own shadow rule | member | shadow | disabled | own | 200 OK |
| Toggle own disabled rule | member | disabled | live | own | 403 FORBIDDEN (target is live) |
| Toggle own live rule | member | live | disabled | own | 403 FORBIDDEN |
| Toggle other's rule | member | any | — | other | 403 FORBIDDEN |
| Toggle any rule | admin | any | — | any | 200 OK |
| Test rule | member | any | — | any | 200 OK |
| Test webhook | member | any | — | any | 200 OK |
| Retry scheduler | member | any | — | any | 403 FORBIDDEN (existing guard) |
| List pageSize=999 | any | — | — | — | Returns max 100 |
| List pageSize=-1 | any | — | — | — | Defaults to 20 |
| Shadow-log pageSize=200 | any | — | — | — | Returns max 100 |
| List page=0 | any | — | — | — | Defaults to page 1 |

#### Service Tests:

**File**: `apps/api/src/modules/rules/rules.service.spec.ts` (create or extend)

| Scenario | Expected |
|----------|----------|
| `create()` with `callerRole='member'` | Rule inserted with `mode='shadow'` |
| `create()` with `callerRole='admin'` | Rule inserted with DB default (`mode='live'`) |
| `create()` with `callerRole=undefined` | Rule inserted with DB default (`mode='live'`) |

#### Hook Tests:

**File**: `apps/web/src/hooks/use-permissions.test.ts` (create or extend)

| Scenario | Expected |
|----------|----------|
| `canEditRule(myId, 'shadow')` as member | true |
| `canEditRule(myId, 'live')` as member | false |
| `canEditRule(myId)` as member (no mode) | false (safe default) |
| `canEditRule(otherId, 'shadow')` as member | false |
| `canEditRule(anyId, 'live')` as admin | true |
| `canToggleRule(myId, 'shadow')` as member | true |
| `canToggleRule(myId, 'disabled')` as member | false (would go live) |
| `canToggleRule(myId, 'live')` as member | false |
| `canToggleRule()` as member (no args) | false |
| `canSetRulesLive` as member | false |
| `canSetRulesLive` as admin | true |

### Success Criteria:

#### Automated Verification:
- [ ] All new tests pass: `pnpm --filter @tinyops/api test`
- [ ] All hook tests pass: `pnpm --filter @tinyops/web test`
- [ ] Coverage for rules controller authorization logic > 90%
- [ ] No test flakiness on repeated runs

#### Manual Verification:
- [ ] Test names clearly describe the permission scenario being tested
- [ ] Tests cover both positive (allowed) and negative (denied) paths
- [ ] Tests use realistic data (valid YAML payloads, real role values)
- [ ] Toggle test specifically verifies disabled->live escalation is blocked

---

## Performance Considerations

- **Extra DB query on member mutations**: The ownership/state check requires fetching the rule BEFORE allowing the mutation (via `findByIdAndOrg`). This adds one SELECT per mutation for members only. Admins/owners skip this entirely. Acceptable trade-off given mutations are infrequent.
- **Double fetch on update**: For members, the controller fetches the rule for authorization, then the service fetches it again for the actual update. This is 2 queries instead of 1. Acceptable at mutation frequency. If this becomes a concern, the rule object could be attached to the request context, but that's premature optimization.
- **Pagination cap at 100**: Eliminates the DoS vector via `paginationSchema` Zod validation. Invalid inputs are caught and coerced (not rejected with 400) — consistent with the existing pattern in `executions.controller.ts`.
- **No caching needed**: Rule mutations are low-frequency. The extra SELECT is on a primary key lookup (indexed, <1ms).

## Migration Notes

- **Existing live rules created by members**: Remain live and functional. Members can VIEW them but cannot EDIT or TOGGLE them. This is correct — rules already in production should not be modified without admin oversight.
- **No data migration needed**: The `createdBy` field already exists on all rules.
- **Race condition eliminated**: Previously, the frontend created a rule (live by DB default) then called `setRuleMode(id, 'shadow')` as a separate request. If the second call failed, the rule stayed live. Now the service forces `mode='shadow'` at INSERT time for members — no race.
- **Frontend backward compatibility**: The `usePermissions` hook changes are backward-compatible. `canEditRule(createdBy)` without mode returns `false` for non-admins (safe default). Existing call sites that haven't been updated yet will show FEWER buttons (safe) rather than more (dangerous). Call sites are updated in Phases 3-4.
- **Deploy order**: Phases 1+2 should deploy together. The backend will enforce restrictions, and the frontend permissions model aligns. Phases 3-4 can follow incrementally — until they land, the existing `format-error.ts` 403 handler provides acceptable fallback messaging.
- **Intermediate deploy state (Phase 2 without Phase 3)**: Between Phase 2 and Phase 3 deployment, members will see toggle/edit buttons hidden for ALL their rules (even shadow ones they own). This is because existing call sites pass no `mode` argument, and the safe default returns `false`. This is acceptable as a temporary over-restriction (safe) that resolves once Phase 3 lands with per-rule permission checks.

### User-Facing Migration Communication

When this change deploys, members who previously had unrestricted access will notice:
- Edit buttons disappear on their own live rules
- Toggle/Enable options become disabled
- Bulk state changes are restricted

**Required**: Add a one-time dismissible migration banner on the rules list page for members who have existing live rules they created:

**File**: `apps/web/src/app/(dashboard)/rules/page.tsx`

```tsx
{role === 'member' && rules.some((r) => r.createdBy === currentUserId && r.mode === 'live') && !dismissedMigrationBanner && (
  <div className="rounded-xl border border-accent/15 bg-accent/[0.03] p-4 mb-6 flex items-start justify-between">
    <div className="flex items-start gap-3">
      <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-accent/10 shrink-0">
        <Shield className="h-4 w-4 text-accent" />
      </div>
      <div>
        <p className="text-sm font-medium text-content-primary">Your rules are now protected</p>
        <p className="text-xs text-content-tertiary mt-0.5">
          Live rules now require admin approval to modify. Your active rules continue running normally.
          To make changes, ask an admin or duplicate the rule into shadow mode to iterate.
        </p>
      </div>
    </div>
    <button onClick={() => { setDismissedMigrationBanner(true); localStorage.setItem('tinyops_rules_migration_v1', '1'); }} className="text-content-tertiary hover:text-content-secondary">
      <X className="h-4 w-4" />
    </button>
  </div>
)}
```

The banner is stored in `localStorage` so it only shows once. It explains WHAT changed, WHY (protection), and WHAT TO DO (ask admin or duplicate).

## References

- Original issue: GitHub #293
- Rules controller: `apps/api/src/modules/rules/rules.controller.ts`
- Rules service: `apps/api/src/modules/rules/rules.service.ts`
- DB schema (mode default): `packages/db/src/schema/rules.ts:28`
- Permissions constants: `packages/shared/src/constants/permissions.ts`
- Frontend hook: `apps/web/src/hooks/use-permissions.ts`
- Pagination schema: `packages/shared/src/validation/pagination-schema.ts`
- Executions controller (paginationSchema usage): `apps/api/src/modules/executions/executions.controller.ts:23-26`
- Ownership pattern reference: `apps/api/src/modules/approvals/approvals.service.ts:732-761`
- Roles decorator: `apps/api/src/modules/auth/decorators/roles.decorator.ts`
- Roles guard: `apps/api/src/modules/auth/guards/roles.guard.ts`
- Error formatting: `apps/web/src/lib/format-error.ts`
- Rule detail page: `apps/web/src/app/(dashboard)/rules/[id]/page.tsx`
- Rules list page: `apps/web/src/app/(dashboard)/rules/page.tsx`
- Rule creation page: `apps/web/src/app/(dashboard)/rules/new/page.tsx`
