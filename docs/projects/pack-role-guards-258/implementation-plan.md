## AI Context Summary

- **Purpose**: Add role-based access guards to pack management endpoints and gate pack management UI behind permissions
- **Use When**: Implementing issue #258 — pack activate/deactivate missing role guards
- **Key Components**: packs.controller.ts, pr-health.controller.ts, permissions.ts, use-permissions.ts, permissions-matrix.tsx, problem-picker.tsx, pack-onboarding.tsx, notification-preferences.tsx, alert-card.tsx, repo-switcher.tsx, 3x settings pages, 3x dashboard pages
- **Critical Dependencies**: RoleFreshnessGuard, RolesGuard, Roles decorator, Audit interceptor, usePermissions hook, ROLE_PERMISSIONS constant
- **Common Patterns**: `@UseGuards(RoleFreshnessGuard, RolesGuard)` + `@Roles('owner', 'admin')` + `@Audit()` on mutations; `usePermissions()` + conditional render on frontend
- **Related Files**: deploy-safety.controller.ts (reference impl), integrations.controller.ts (audit pattern), rollback-button.tsx (disabled+tooltip pattern)

# Pack Role Guards Implementation Plan (Issue #258)

## Skills To Be Used

- **manage-tests**: Use when implementing test files in Phase 5

## Overview

The pack activate/deactivate endpoints (`packs.controller.ts` and `pr-health.controller.ts`) allow any authenticated org member to toggle packs, bypassing the role-based access control established across every other controller. This plan adds backend guards, audit trails, frontend permission gating, and the shared permission constant to close the gap completely.

## Current State Analysis

### Backend — Two Controllers Missing Guards

**`packs.controller.ts` (line 20-21):** Only `JwtGuard, OrgGuard` at controller level. Three mutation endpoints unguarded:
- `POST :packId/activate` (line 49) — any member can enable packs
- `POST :packId/deactivate` (line 70) — any member can disable packs
- `PUT :packId/notification-preferences` (line 95) — any member can change org-wide notification routing

**`pr-health.controller.ts` (line 13-14):** Same problem, seven mutation endpoints unguarded:
- `POST switch-repo` (line 21) — switches monitored repository
- `POST scan` (line 39) — triggers resource-intensive org scan
- `POST activate` (line 51) — enables PR Health monitoring
- `POST deactivate` (line 58) — disables PR Health monitoring
- `POST findings/:id/snooze` (line 86) — snoozes findings
- `POST findings/:id/dismiss` (line 93) — dismisses findings
- `PUT rules/:ruleId/threshold` (line 99) — changes detection thresholds

### Backend — Zero Audit Trail

Neither controller uses `@Audit()` on any endpoint. Compare: `integrations.controller.ts` has `@Audit()` on every mutation (lines 28, 60, 73).

### Frontend — No Permission Gating

- **Pack cards** (`problem-picker.tsx` line 164-191): All 3 pack cards are clickable by any role. Only the "Scan" button checks `canScan`.
- **Onboarding wizard** (`pack-onboarding.tsx`): No permission check at any step. Members complete 4 steps, then hit a 403 at the final API call.
- **Settings pages** (all 3): Deactivate buttons rendered for all users with no role check. PR Health (line 204), Cost Guard (line 209), Deploy Safety (line 375).
- **Permissions matrix** (`permissions-matrix.tsx` line 8-20): No "Manage packs" row exists.

### Key Discoveries

- **Established guard pattern** (deploy-safety.controller.ts:38): `@UseGuards(RoleFreshnessGuard, RolesGuard)` + `@Roles('owner', 'admin')` per-endpoint
- **Established audit pattern** (integrations.controller.ts:28): `@Audit({ action: 'integration.org-scan', resourceType: 'integration' })`
- **Established frontend pattern** (problem-picker.tsx:45-46): `const { role } = usePermissions(); const canScan = role === 'owner' || role === 'admin';` with disabled state + "Admin only" badge
- **Existing disabled+tooltip pattern** (rollback-button.tsx:46-53): `disabled` prop + tooltip string for permission explanation
- **`usePermissions` hook** (use-permissions.ts:7): Spreads `ROLE_PERMISSIONS[role]`, so adding `canManagePacks` to the constant auto-surfaces it in the hook
- **`ROLE_PERMISSIONS`** (permissions.ts:3-55): 11 keys, typed record. Adding `canManagePacks` requires updating the type, all 3 role objects, and the permission labels

## What We're NOT Doing

- Role guard audit for controllers beyond `packs` and `pr-health` (separate issue)
- "Request activation" flow for members (follow-up issue)
- Notification when admins toggle packs (follow-up issue)
- Per-user notification preferences (current is org-wide by design)
- Splitting `canManagePacks` into finer-grained permissions (e.g., `canConfigurePacks` vs `canTogglePacks`). A single permission is intentional for now — pack activation, configuration, and deactivation are all org-impacting admin operations. A future refinement can split if needed.
- Deep-linking to the permissions matrix with row highlighting (e.g., `/team?highlight=canManagePacks`). Current "View team roles" links are sufficient.
- Gating the "Quick setup" button in `problem-picker.tsx`. Quick setup creates policies via `apiClient.createPolicy()`, which uses a separate `canCreateRules` permission (already true for all roles). Quick setup is NOT a pack activation flow and does not need `canManagePacks` gating.

## Implementation Approach

Five phases, each independently testable:

1. **Shared permission constant** — add `canManagePacks` so both backend and frontend can reference it
2. **Backend guards + audit** — secure both controllers with role guards and audit decorators
3. **Frontend permission gating** — gate onboarding entry, pack cards, settings deactivation
4. **Permissions matrix** — add "Manage packs" row to the reference table
5. **Tests** — unit tests for guards, integration tests for permission flows

---

## Phase 1: Shared Permission Constant

### Overview
Add `canManagePacks` to `ROLE_PERMISSIONS` so the `usePermissions` hook and permissions matrix automatically pick it up.

### Implementation

#### 1. Add `canManagePacks` to permission type and role objects
**File**: `packages/shared/src/constants/permissions.ts`
**Changes**: Add `canManagePacks: boolean` to the type definition and set values in all three role objects.

```typescript
// Add to the Record type (after line 8, canToggleRules — NOT at the end):
canManagePacks: boolean;

// owner (after canToggleRules: true):
canManagePacks: true,

// admin (after canToggleRules: true):
canManagePacks: true,

// member (after canToggleRules: false):
canManagePacks: false,
```

**Placement note**: Insert `canManagePacks` immediately after `canToggleRules` in **both** `ROLE_PERMISSIONS` (this file) and `PERMISSION_LABELS` (Phase 4). This groups rule management → pack management → org management in a logical hierarchy and ensures the permissions matrix displays them in the correct order.

### Success Criteria

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/shared build` passes
- [ ] TypeScript compilation succeeds across all packages

---

## Phase 2: Backend Guards + Audit Trail

### Overview
Add `RoleFreshnessGuard`, `RolesGuard`, `@Roles('owner', 'admin')`, and `@Audit()` decorators to all mutation endpoints in both controllers. Keep GET endpoints read-only (no role guard needed — any authenticated member can view pack status).

### Implementation

#### 1. Packs Controller — Add Guards and Audit
**File**: `apps/api/src/modules/packs/packs.controller.ts`
**Changes**: Add imports and decorators to 3 mutation endpoints.

Add imports (top of file):
```typescript
import { RoleFreshnessGuard } from '../auth/guards/role-freshness.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { Audit } from '../../common/interceptors/audit.interceptor';
```

Decorate `activate` (before line 49):

**Note on `resourceId`**: The `packId` is a route param, not in `request.body`. The Audit interceptor (audit.interceptor.ts:54) passes `request.body` to `getResourceId`, so we cannot extract the route param there. Instead, use `getMetadata` to capture useful context from the body, and let `resourceId` auto-extract from the result's `.id` field (audit.interceptor.ts:55) or fall through to `null`. This is consistent with how the codebase handles param-based resource IDs.

```typescript
@Post(':packId/activate')
@UseGuards(RoleFreshnessGuard, RolesGuard)
@Roles('owner', 'admin')
@Audit({
  action: 'pack.activated',
  resourceType: 'pack',
  getMetadata: (body) => ({ config: body }),
})
```

Decorate `deactivate` (before line 70):
```typescript
@Post(':packId/deactivate')
@UseGuards(RoleFreshnessGuard, RolesGuard)
@Roles('owner', 'admin')
@Audit({ action: 'pack.deactivated', resourceType: 'pack' })
```

Decorate `updateNotificationPreferences` (before line 95):
```typescript
@Put(':packId/notification-preferences')
@UseGuards(RoleFreshnessGuard, RolesGuard)
@Roles('owner', 'admin')
@Audit({ action: 'pack.notification_preferences_updated', resourceType: 'pack' })
```

#### 2. PR Health Controller — Add Guards and Audit
**File**: `apps/api/src/modules/pr-health/pr-health.controller.ts`
**Changes**: Add imports and decorators to 7 mutation endpoints.

Add imports (top of file):
```typescript
import { RoleFreshnessGuard } from '../auth/guards/role-freshness.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { Audit } from '../../common/interceptors/audit.interceptor';
```

Endpoints to decorate with `@UseGuards(RoleFreshnessGuard, RolesGuard)` + `@Roles('owner', 'admin')`:

| Endpoint | Line | Audit Action |
|----------|------|-------------|
| `POST switch-repo` | 21 | `@Audit({ action: 'pr-health.repo_switched', resourceType: 'pack', getMetadata: (body) => ({ newRepo: (body as { newRepo?: string })?.newRepo }) })` |
| `POST scan` | 39 | `@Audit({ action: 'pr-health.scan_started', resourceType: 'pack', getMetadata: (body) => ({ repo: (body as { repo?: string })?.repo }) })` — **Note**: already has partial frontend gating in `problem-picker.tsx:46` (`canScan`) but lacks backend enforcement |
| `POST activate` | 51 | `@Audit({ action: 'pr-health.activated', resourceType: 'pack', getMetadata: (body) => ({ repo: (body as { repo?: string })?.repo }) })` |
| `POST deactivate` | 58 | `@Audit({ action: 'pr-health.deactivated', resourceType: 'pack' })` |
| `POST findings/:id/snooze` | 86 | `@Audit({ action: 'pr-health.finding_snoozed', resourceType: 'finding' })` |
| `POST findings/:id/dismiss` | 93 | `@Audit({ action: 'pr-health.finding_dismissed', resourceType: 'finding' })` |
| `PUT rules/:ruleId/threshold` | 99 | `@Audit({ action: 'pr-health.threshold_updated', resourceType: 'rule', getMetadata: (body) => ({ value: (body as { value?: number })?.value }) })` |

### Success Criteria

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/api build` passes
- [ ] TypeScript compilation succeeds
- [ ] Lint passes

#### Manual Verification:
- [ ] As member: `POST /api/packs/:id/activate` returns 403
- [ ] As admin: `POST /api/packs/:id/activate` succeeds
- [ ] As member: `POST /api/pr-health/activate` returns 403
- [ ] Audit events appear in `auditEvents` table after admin activates

---

## Phase 3: Frontend Permission Gating

### Overview
Prevent members from entering pack activation flows at **every entry point** — onboarding pack cards, dashboard discovery CTAs, settings deactivation, PR Health dashboard actions (snooze/dismiss/scan/repo-switch), and threshold save buttons. Use the established pattern: disabled state + "Admin only" badge or tooltip for restricted actions.

### Implementation

#### 1. Gate Discovery-State CTAs on Dashboard Pages
**Files**:
- `apps/web/src/app/(dashboard)/dashboard/pr-health/page.tsx` (line 256-262, "Protect this repo" button)
- `apps/web/src/app/(dashboard)/dashboard/cost-guard/page.tsx` (line 174, "Set up Cost Guard" button)
- `apps/web/src/app/(dashboard)/dashboard/deploy-safety/page.tsx` (line 347, "Set up Deploy Safety" button)

**Changes**: Each dashboard page renders a full-width setup CTA when the pack is not activated. These are a **primary entry point** to onboarding — they must be gated to prevent members from walking through a multi-step wizard only to hit a 403 at the end.

In each page, add the permission check:
```typescript
import { usePermissions } from '@/hooks/use-permissions';
const { canManagePacks } = usePermissions();
```

Replace each setup CTA with a conditional:
```tsx
{canManagePacks ? (
  // existing CTA button
) : (
  <Button disabled className="w-full opacity-60 cursor-not-allowed">
    <Lock className="h-4 w-4" />
    Set up {packName}
  </Button>
  <p className="text-xs text-content-tertiary mt-2">
    Your admin can enable this pack.{' '}
    <Link href="/team" className="text-accent hover:underline">View team roles</Link>
  </p>
)}
```

#### 2. Gate Pack Cards in Problem Picker
**File**: `apps/web/src/components/onboarding/problem-picker.tsx`
**Changes**: Pass `canManagePacks` to `PackCard` and disable for non-admins.

In `ProblemPicker` component (after line 46):
```typescript
const { role, canManagePacks } = usePermissions();
const canScan = role === 'owner' || role === 'admin';
```

Update each `PackCard` render (lines 165, 176, 185) to pass disabled state:
```tsx
<PackCard
  pack={prHealth}
  icon={categoryIcons['pr-quality']}
  dotColor="bg-accent"
  onClick={() => onSelectPack(prHealth.id)}
  className="md:row-span-2"
  tall
  disabled={!canManagePacks}
/>
```

Update `PackCard` component (line 204) to accept and use `disabled` prop:
```tsx
function PackCard({
  pack, icon: Icon, dotColor, onClick, className, tall, disabled,
}: {
  // ...existing props
  disabled?: boolean;
}) {
```

Apply disabled styling (mirrors the Scan button pattern at lines 114-136). Add `focus-visible` ring for keyboard accessibility:
```tsx
<button
  onClick={disabled ? undefined : onClick}
  disabled={disabled}
  className={cn(
    'relative flex flex-col items-start rounded-2xl border p-4 text-left transition-all focus-visible:ring-2 focus-visible:ring-accent/30 focus-visible:outline-none',
    disabled
      ? 'border-edge bg-surface-secondary/30 opacity-60 cursor-not-allowed'
      : pack.activated
        ? 'border-success/30 bg-success/5'
        : 'border-edge bg-surface-secondary/20 hover:border-accent/20 hover:bg-surface-secondary/30',
    className,
  )}
>
```

Add "Admin only" badge when disabled (inside PackCard, after the "Active" badge):
```tsx
{disabled && (
  <span className="text-[9px] font-medium text-content-tertiary bg-surface-tertiary px-2 py-0.5 rounded-full ml-auto">
    Admin only
  </span>
)}
```

**Accessibility**: Add `aria-label` to the disabled button for screen reader context:
```tsx
<button
  ...
  aria-label={disabled ? `${pack.name} — requires admin or owner role to activate` : pack.name}
  aria-disabled={disabled || undefined}
>
```
The "Admin only" badge should NOT have `aria-hidden` so screen readers can discover it in browse mode. The `disabled` HTML attribute removes the button from tab order, and `aria-label` provides the "why" context.

**Note**: Show the "Admin only" badge for ALL disabled cards (including already-activated packs), not just inactive ones. This makes the restriction universally clear regardless of pack state.

#### 3. Gate ALL Pack Onboarding Pages at Entry AND Step 4
**Files**:
- `apps/web/src/components/onboarding/pack-onboarding.tsx` (generic onboarding component used by Cost Guard, Deploy Safety)
- `apps/web/src/app/(dashboard)/pr-health/onboarding/page.tsx` (dedicated PR Health onboarding page with its own 4-step wizard and `handleActivate` calling `apiClient.activatePrHealthPack()`)

**Important**: PR Health has a **separate onboarding page** at `/pr-health/onboarding` that is a completely different component tree from `pack-onboarding.tsx`. The PR Health dashboard CTA ("Protect this repo in 30 seconds") routes to this page. Both files must be gated.

**Changes**: Members can reach either onboarding wizard via direct URL, browser history, bookmarks, or resumed localStorage progress — bypassing pack card gates. Guard at **mount** (not just Step 4) to prevent wasted effort.

Import and use permissions:
```typescript
import { usePermissions } from '@/hooks/use-permissions';
import { Lock } from 'lucide-react';
import Link from 'next/link';
// Inside component:
const { canManagePacks } = usePermissions();
```

**At component mount** (early return before rendering any step):
```tsx
if (!canManagePacks) {
  return (
    <div className="flex flex-col items-center justify-center py-16 text-center space-y-4">
      <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-surface-secondary">
        <Lock className="h-5 w-5 text-content-tertiary" />
      </div>
      <div>
        <h2 className="text-lg font-semibold text-content-primary">Pack activation requires admin access</h2>
        <p className="text-sm text-content-tertiary mt-1">
          Ask your team admin to enable this pack, or request an admin role.
        </p>
      </div>
      <Link href="/team" className="text-sm text-accent hover:underline">
        View team roles
      </Link>
    </div>
  );
}
```

**For `pr-health/onboarding/page.tsx`** — apply the same mount-level guard in `PrHealthOnboardingContent`:
```tsx
const { canManagePacks } = usePermissions();

if (!canManagePacks) {
  // Same lock screen as above
}
```
Also gate the `handleActivate` function (line 79) which calls `apiClient.activatePrHealthPack()`.

**At Step 4** (defense-in-depth, around line 498) — wrap the activate button:
```tsx
{canManagePacks ? (
  // existing activate button
) : (
  <div className="space-y-2 text-center">
    <Button size="lg" className="w-full" disabled>
      <Lock className="h-4 w-4" />
      Activate {pack?.name}
    </Button>
    <p className="text-xs text-content-tertiary">
      Requires admin or owner role.{' '}
      <Link href="/team" className="text-accent hover:underline">
        View roles
      </Link>
    </p>
  </div>
)}
```

#### 4. Gate Deactivate Button on PR Health Settings
**File**: `apps/web/src/app/(dashboard)/dashboard/pr-health/settings/page.tsx`
**Changes**: Conditionally render the deactivate section based on role.

Add import and hook:
```typescript
import { usePermissions } from '@/hooks/use-permissions';
import { Lock } from 'lucide-react';
// Inside component:
const { canManagePacks } = usePermissions();
```

Replace the deactivate section (lines 202-215):
```tsx
<div className="border-t border-edge pt-6">
  {canManagePacks ? (
    <>
      <Button variant="danger" size="sm" onClick={handleDeactivate} disabled={deactivating}>
        {deactivating ? 'Disabling...' : 'Disable PR Health Pack'}
      </Button>
      <p className="text-2xs text-content-tertiary mt-2">
        This will remove all PR Health rules and stop monitoring.
      </p>
    </>
  ) : (
    <div className="rounded-xl border border-edge bg-accent/[0.02] p-5">
      <div className="flex items-center gap-2 mb-2">
        <Lock className="h-4 w-4 text-accent/40" />
        <p className="text-sm font-medium text-content-secondary">Pack management restricted</p>
      </div>
      <p className="text-xs text-content-tertiary">
        Activating and deactivating packs requires the admin or owner role.
      </p>
      <Link href="/team" className="text-xs text-accent hover:underline mt-2 inline-block">
        View team roles
      </Link>
    </div>
  )}
</div>
```

#### 5. Gate Deactivate Button on Cost Guard Settings
**File**: `apps/web/src/app/(dashboard)/dashboard/cost-guard/settings/page.tsx`
**Changes**: Same pattern as PR Health settings. Add `usePermissions` + `Lock` import, replace deactivate section (lines 209-221) with the same conditional pattern.

#### 6. Gate Deactivate Button on Deploy Safety Settings
**File**: `apps/web/src/app/(dashboard)/dashboard/deploy-safety/settings/page.tsx`
**Changes**: Same pattern. Replace deactivate section (lines 375-387) with the same conditional pattern.

**Also in `deploy-safety/page.tsx`** (the dashboard page, not settings): Replace the existing inline permission check (lines 162-163) with the hook:
```typescript
// BEFORE:
const userRole = (session as { user?: { orgRole?: string } })?.user?.orgRole ?? 'member';
const canManage = userRole === 'owner' || userRole === 'admin';

// AFTER:
const { canManagePacks } = usePermissions();
```
Then update the local variable usage. **Important**: The `RollbackButton` component's prop is named `canManage` (line 14 of rollback-button.tsx) — do NOT rename the prop. Instead, pass the new permission value to the existing prop name:
```tsx
<RollbackButton
  ...
  canManage={canManagePacks}  // prop name stays "canManage", value comes from hook
  ...
/>
```
This eliminates the duplicate permission derivation and ensures a single source of truth via the `usePermissions` hook, without requiring a breaking interface change to `RollbackButton`.

Additionally, gate config inputs and the save button behind `canManagePacks`. Config changes (health URL, delay, deploy branch, vercel project) are admin operations.

```tsx
const { canManagePacks } = usePermissions();

// Disable config inputs when !canManagePacks:
<input ... disabled={!canManagePacks} />

// Disable save button:
<Button ... disabled={saving || !configDirty || !canManagePacks}>Save Settings</Button>
```

**"Test endpoint" remains accessible to all roles on the frontend.** Testing a health URL is a non-destructive read-only diagnostic. The backend `POST test-health` endpoint in deploy-safety.controller.ts (line 49) already has `@UseGuards(RoleFreshnessGuard, RolesGuard)` + `@Roles('owner', 'admin')`. Since deploy-safety.controller.ts is **out of scope** for this issue (per "What We're NOT Doing"), we do **not** change its guards here. Instead, keep the "Test endpoint" button enabled on the frontend for all users, and let the existing `format-error.ts` FORBIDDEN handler display a clear message if a member clicks it. The test-health guard is a pre-existing restriction, not one introduced by this plan. If it should be relaxed, file a separate issue.

When `!canManagePacks`, add a subtle read-only indicator at the top of the config card:
```tsx
{!canManagePacks && (
  <p className="text-xs text-content-tertiary flex items-center gap-1.5 mb-3">
    <Lock className="h-3.5 w-3.5 text-accent/40" /> Configuration is view-only for your role
  </p>
)}
```

#### 7. Gate PR Health Dashboard Actions (Snooze, Dismiss, Scan, Repo Switch)
**File**: `apps/web/src/app/(dashboard)/dashboard/pr-health/page.tsx`
**Changes**: Multiple interactive elements on the PR Health dashboard call endpoints now guarded by `@Roles('owner', 'admin')`. All must be gated in the UI.

Add permission check:
```typescript
const { canManagePacks } = usePermissions();
```

**(a) Snooze/Dismiss buttons** (lines 185-192, passed to `AlertCard` and `NotificationBell`):

**Required interface changes** — both `AlertCardProps` (`alert-card.tsx`) and `NotificationBellProps` (`notification-bell.tsx`) currently define `onSnooze` and `onDismiss` as **required** props. Make them optional:
```typescript
// alert-card.tsx — AlertCardProps:
onSnooze?: (findingId: string) => void;  // was required
onDismiss?: (findingId: string) => void; // was required

// notification-bell.tsx — same change for its props
```

Then conditionally render the buttons only when callbacks are defined:
```tsx
// Inside AlertCard:
{onSnooze && (
  <button onClick={() => onSnooze(finding.id)}>Snooze 3d</button>
)}
{onDismiss && (
  <button onClick={() => onDismiss(finding.id)}>Dismiss</button>
)}
```

Pass from the dashboard page:
```tsx
<AlertCard
  ...
  onSnooze={canManagePacks ? handleSnooze : undefined}
  onDismiss={canManagePacks ? handleDismiss : undefined}
/>
```
Apply the same pattern to `NotificationBell` (`notification-bell.tsx`):
```typescript
// notification-bell.tsx — NotificationBellProps:
onSnooze?: (findingId: string) => void;  // was required
onDismiss?: (findingId: string) => void; // was required
```
Conditionally render snooze/dismiss buttons in the notification dropdown only when callbacks are defined.

**(b) Refresh scan button** (lines 323-329):
```tsx
<button
  onClick={canManagePacks ? handleRefresh : undefined}
  disabled={!canManagePacks}
  title={!canManagePacks ? 'Admin or owner role required' : 'Refresh scan'}
  className={cn(
    'p-1.5 rounded-md transition-colors',
    canManagePacks ? 'hover:bg-surface-secondary text-content-tertiary hover:text-content-secondary' : 'opacity-50 cursor-not-allowed text-content-tertiary',
  )}
>
```

**(c) RepoSwitcher** (lines 292-299):
Pass `canManagePacks` to the `RepoSwitcher` component. When false, render the current repo as read-only text (no dropdown/popover trigger). This follows the `RollbackButton` pattern where `canManage` disables the control.

**Required interface change** — add to `RepoSwitcherProps` (`repo-switcher.tsx`):
```typescript
disabled?: boolean;
disabledTooltip?: string;
```
When `disabled`, render the repo name as static text (no `Popover` trigger) with a native `title` tooltip.

**(d) Recovery flow navigation** (lines 298, 359):
The `RepoSwitcher` has an `onNavigateToRecovery` callback and `MonitoringDegradedBanner` has an `onReactivate` callback — both navigate to `/pr-health/onboarding?recover=true`. Gate these:
```tsx
// RepoSwitcher: suppress recovery navigation for non-admins
<RepoSwitcher
  onNavigateToRecovery={canManagePacks ? handleNavigateToRecovery : undefined}
  ...
/>

// MonitoringDegradedBanner: disable reactivation for non-admins
{canManagePacks ? (
  <Button onClick={handleReactivate}>Re-activate monitoring</Button>
) : (
  <p className="text-xs text-content-tertiary">Ask your admin to re-activate monitoring.</p>
)}
```
Since the PR Health onboarding page is also mount-gated (Section 3), a member who somehow reaches `/pr-health/onboarding?recover=true` directly would see the lock screen.
```tsx
<RepoSwitcher
  ...
  disabled={!canManagePacks}
  disabledTooltip="Admin or owner role required to switch repos"
/>
```

#### 8. Gate Threshold Save on PR Health and Cost Guard Settings
**Files**:
- `apps/web/src/app/(dashboard)/dashboard/pr-health/settings/page.tsx` (lines 78-91, 161-168, 226-231)
- `apps/web/src/app/(dashboard)/dashboard/cost-guard/settings/page.tsx` (lines 83-97, 167-179, 224-235)

**Changes**: Both pages allow any user to adjust threshold sliders and click "Save Changes". With `PUT rules/:ruleId/threshold` now guarded, members would hit a 403 on save.

**Required interface change** — `ThresholdSliderProps` (`threshold-slider.tsx`) currently has no `disabled` prop and `onChange` is required. Add:
```typescript
// threshold-slider.tsx — ThresholdSliderProps:
onChange?: (value: number) => void;  // was required
disabled?: boolean;                  // NEW
```
When `disabled`, render a grayed-out track with a non-interactive thumb and `aria-disabled="true"`.

Add `canManagePacks` check. Disable `ThresholdSlider` components and the "Save Changes" / "Reset to Defaults" buttons:
```tsx
<ThresholdSlider
  ...
  onChange={canManagePacks ? (v) => updateRule(rule.key, { threshold: v }) : undefined}
  disabled={!canManagePacks}
/>

// Sticky save footer:
<Button size="sm" onClick={handleSave} disabled={saving || !canManagePacks}>
  {saving ? 'Saving...' : 'Save Changes'}
</Button>
```

Also disable `RuleConfigCard` toggles to prevent members from toggling rules locally (which they cannot persist):
```tsx
<RuleConfigCard
  ...
  onToggle={canManagePacks ? (enabled) => updateRule(rule.key, { enabled }) : undefined}
/>
```
**Required interface change** — `RuleConfigCard` (`rule-config-card.tsx`): make `onToggle` optional:
```typescript
onToggle?: (enabled: boolean) => void;  // was required
```
When `onToggle` is undefined, hide the toggle switch entirely (do not render a disabled toggle — just show the card as informational/read-only).

When `!canManagePacks`, add a small inline notice at the top of the rules section:
```tsx
{!canManagePacks && (
  <p className="text-xs text-content-tertiary flex items-center gap-1.5">
    <Lock className="h-3.5 w-3.5" /> Threshold editing requires admin or owner role
  </p>
)}
```

#### 9. Gate Notification Preferences Updates
**Files**:
- `apps/web/src/components/dashboard/notification-preferences.tsx` (component change)
- All 3 settings pages that render `<NotificationPreferences>`

**Problem**: `onSave` is typed as a **required** prop (`onSave: (prefs: NotificationPrefs) => Promise<void>` at line 22). Passing `undefined` would cause a TypeScript compilation error, and at runtime `handleSave` calls `onSave(prefs)` unconditionally (line 56).

**Changes (2 steps)**:

**Step 1 — Update `NotificationPreferences` component** (`notification-preferences.tsx`):
Add a `readOnly?: boolean` prop to `NotificationPreferencesProps`:
```typescript
interface NotificationPreferencesProps {
  packId: string;
  currentPreferences: NotificationPrefs;
  onSave: (prefs: NotificationPrefs) => Promise<void>;
  readOnly?: boolean;  // NEW
}
```

When `readOnly` is true:
- Disable all toggle switches (Slack, Email, Dashboard) with `opacity-60`
- Hide the "Save preferences" button
- Show a subtle lock notice: `<p className="text-xs text-content-tertiary flex items-center gap-1.5"><Lock className="h-3.5 w-3.5" /> Notification settings are view-only for your role</p>`

**Step 2 — Pass `readOnly` from settings pages**:
```tsx
<NotificationPreferences
  packId="pr-health"
  currentPreferences={...}
  onSave={async (prefs) => {
    await apiClient.updatePackNotificationPreferences('pr-health', prefs as unknown as Record<string, unknown>);
  }}
  readOnly={!canManagePacks}
/>
```

This keeps `onSave` always defined (satisfying TypeScript) while the `readOnly` flag controls UI interactivity.

### Success Criteria

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/web build` passes
- [ ] TypeScript compilation succeeds
- [ ] Lint passes

#### Manual Verification:
- [ ] As member: pack cards in onboarding show "Admin only" badge and are non-clickable
- [ ] As member: settings pages show lock notice instead of deactivate button
- [ ] As member: threshold sliders disabled on PR Health/Cost Guard settings, "Save Changes" disabled
- [ ] As member: deploy safety config inputs are disabled, read-only indicator shown
- [ ] As member: notification preferences show in read-only mode (toggles disabled, save hidden)
- [ ] As member: PR Health dashboard snooze/dismiss buttons hidden
- [ ] As member: PR Health dashboard refresh scan button disabled with tooltip
- [ ] As member: PR Health dashboard RepoSwitcher is disabled/read-only
- [ ] As member: dashboard discovery CTAs ("Set up Pack") show disabled state with "View team roles" link
- [ ] As member: direct navigation to `/onboarding?pack=pr-health` shows permission gate (not the wizard)
- [ ] As member: direct navigation to `/pr-health/onboarding` shows permission gate (not the wizard)
- [ ] As member: MonitoringDegradedBanner shows "Ask your admin" text instead of re-activate button
- [ ] As member: RuleConfigCard toggles are disabled on settings pages
- [ ] As admin: all pack cards, activation, deactivation, snooze, dismiss, scan, repo switch work normally
- [ ] Deploy Safety dashboard uses `canManagePacks` from `usePermissions()` (not local `canManage`)

---

## Phase 4: Permissions Matrix Update

### Overview
Add "Manage packs" row to the permissions reference table so users can self-serve on understanding who can toggle packs.

### Implementation

#### 1. Add Label to Permission Labels
**File**: `apps/web/src/components/team/permissions-matrix.tsx`
**Changes**: Add `canManagePacks` entry to `PERMISSION_LABELS` (after line 19).

```typescript
const PERMISSION_LABELS: Record<string, string> = {
  canCreateRules: 'Create rules',
  canEditOwnRules: 'Edit own rules',
  canEditAllRules: 'Edit all rules',
  canDeleteRules: 'Delete rules',
  canToggleRules: 'Toggle rules',
  canManagePacks: 'Manage packs',        // NEW
  canManageMembers: 'Manage team members',
  canManageOrg: 'Manage organization',
  canApprove: 'Approve requests',
  canViewAuditLog: 'View audit log',
  canExportAuditLog: 'Export audit log',
  canManageBilling: 'Manage billing',
};
```

Placed after `canToggleRules` and before `canManageMembers` for logical grouping (rule management, then pack management, then org management).

### Success Criteria

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/web build` passes

#### Manual Verification:
- [ ] Permissions matrix shows "Manage packs" row with check for Owner/Admin, minus for Member

---

## Phase 5: Tests

### Overview
Write unit tests for the backend guard additions and frontend permission gating.

> Use the `manage-tests` skill (planning mode) to generate detailed specs for this phase.

### Unit Tests

#### Backend — Packs Controller Guard Tests
**File**: `apps/api/src/modules/packs/__tests__/packs.controller.spec.ts` (create or extend)

Test cases:
- `activate` endpoint returns 403 for member role
- `activate` endpoint succeeds for admin role
- `activate` endpoint succeeds for owner role
- `deactivate` endpoint returns 403 for member role
- `deactivate` endpoint succeeds for admin role
- `updateNotificationPreferences` endpoint returns 403 for member role
- `updateNotificationPreferences` endpoint succeeds for admin role
- Audit event is written after successful `activate`
- Audit event is written after successful `deactivate`

#### Backend — PR Health Controller Guard Tests
**File**: `apps/api/src/modules/pr-health/__tests__/pr-health.controller.spec.ts` (create or extend)

Test cases:
- `activate` endpoint returns 403 for member role
- `activate` endpoint succeeds for admin role
- `deactivate` endpoint returns 403 for member role
- `switchRepo` endpoint returns 403 for member role
- `scan` endpoint returns 403 for member role
- `snooze` endpoint returns 403 for member role
- `dismiss` endpoint returns 403 for member role
- `updateThreshold` endpoint returns 403 for member role
- GET endpoints (status, score, findings) succeed for member role (read access preserved)

#### Frontend — Permission Gating Tests
**File**: `apps/web/src/components/onboarding/__tests__/problem-picker.test.tsx` (create or extend)

Test cases:
- Pack cards render as disabled with `aria-disabled` when `canManagePacks` is false
- "Admin only" badge appears on disabled pack cards (including already-activated packs)
- Pack cards are clickable when `canManagePacks` is true
- No "Admin only" badge when `canManagePacks` is true

**File**: `apps/web/src/components/onboarding/__tests__/pack-onboarding.test.tsx` (create or extend)

Test cases:
- Component renders permission gate (not wizard) when `canManagePacks` is false
- Component renders normal wizard when `canManagePacks` is true

**File**: Settings pages (PR Health, Cost Guard, Deploy Safety)

Test cases:
- Deactivate button visible for admin, lock notice visible for member
- Threshold sliders disabled for member, enabled for admin
- NotificationPreferences renders in `readOnly` mode for member

### Success Criteria

#### Automated Verification:
- [ ] All new tests pass: `pnpm test`
- [ ] No regressions in existing tests

---

## Testing Strategy

Tests are integrated into Phase 5 as specified above. The approach is:
- Backend: test the guard stack by calling endpoints with different role contexts
- Frontend: test conditional rendering based on permission state
- Each phase can be manually verified independently before moving to the next

## Performance Considerations

- `RoleFreshnessGuard` caches roles for 5 minutes on GET requests and does a fresh DB lookup on mutations (POST/PUT). This is the existing behavior — no performance impact from adding it to more endpoints.
- Audit writes are fire-and-forget (uses `tap()` in RxJS pipe) — does not block the response.

## Error Handling (Defense in Depth)

Even with all frontend gates, a 403 can occur if a user's role is downgraded mid-session (stale tab, concurrent admin action). The existing `format-error.ts` FORBIDDEN handler (lines 17-24) already extracts the required role from the error message and produces: `"admin or owner role required"` with recovery text `"Contact your team owner to request access."` The `RolesGuard` (roles.guard.ts:31) throws with `"This action requires the {roles} role"` which matches this regex extraction. **No additional error handling changes are needed** — the existing system handles this correctly.

## Migration Notes

- No database migrations required. The `auditEvents` table already exists and accepts any `action` string.
- No breaking API changes — existing authorized users (owner/admin) are unaffected. Only members lose access they shouldn't have had.
- Frontend changes are purely additive (conditional rendering).

## References

- Original issue: #258
- Packs controller: `apps/api/src/modules/packs/packs.controller.ts`
- PR Health controller: `apps/api/src/modules/pr-health/pr-health.controller.ts`
- Reference guard pattern: `apps/api/src/modules/deploy-safety/deploy-safety.controller.ts:38-39`
- Reference audit pattern: `apps/api/src/modules/integrations/integrations.controller.ts:28`
- Permissions constant: `packages/shared/src/constants/permissions.ts`
- Permissions hook: `apps/web/src/hooks/use-permissions.ts`
- Permissions matrix: `apps/web/src/components/team/permissions-matrix.tsx`
- Problem picker: `apps/web/src/components/onboarding/problem-picker.tsx`
- Pack onboarding: `apps/web/src/components/onboarding/pack-onboarding.tsx`
- PR Health settings: `apps/web/src/app/(dashboard)/dashboard/pr-health/settings/page.tsx`
- Cost Guard settings: `apps/web/src/app/(dashboard)/dashboard/cost-guard/settings/page.tsx`
- Deploy Safety settings: `apps/web/src/app/(dashboard)/dashboard/deploy-safety/settings/page.tsx`
- PR Health onboarding (dedicated): `apps/web/src/app/(dashboard)/pr-health/onboarding/page.tsx`
- Alert card: `apps/web/src/components/pr-health/alert-card.tsx`
- Notification bell: `apps/web/src/components/pr-health/notification-bell.tsx`
- Repo switcher: `apps/web/src/components/pr-health/repo-switcher.tsx`
- Threshold slider: `apps/web/src/components/pr-health/threshold-slider.tsx`
- Notification preferences: `apps/web/src/components/dashboard/notification-preferences.tsx`
- Audit interceptor: `apps/api/src/common/interceptors/audit.interceptor.ts`
- Rollback button (disabled+tooltip ref): `apps/web/src/components/deploy-safety/rollback-button.tsx:46-53`
