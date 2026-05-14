## AI Context Summary

- **Purpose**: Fix deceptive danger zone interactions, improve rules filtered empty state, and add dependency data to integration disconnect modal
- **Use When**: Implementing fixes for issue #229 (danger zone UX + empty states + disconnect modal)
- **Key Components**: DangerTab, Rules page filtered empty state, DisconnectModal, DependencyMap, IntegrationsService
- **Critical Dependencies**: Existing `getDependencyCount` backend method, `apiClient.getIntegrationDependencies`, Badge component, framer-motion
- **Common Patterns**: Badge with "default" variant, motion.div fade-in, Skeleton loading, sonner toast, Dialog component patterns
- **Related Files**: `danger-tab.tsx`, `rules/page.tsx`, `integrations/page.tsx`, `dependency-map.tsx`, `health-detail.tsx`, `integrations.service.ts`, `integrations.controller.ts`, `api-client.ts`

# Issue #229: Danger Zone UX + Empty States + Disconnect Modal

## Skills To Be Used

- **manage-tests**: Use in Phase 2 (backend endpoint) and Phase 4 (integration tests)

## Overview

Three related UX issues where the UI either deceives users, provides insufficient feedback, or withholds available information at decision points. The fixes range from pure frontend changes (Phases 1, 3) to a backend extension + frontend rewrite (Phase 2). All changes improve trust, reduce user anxiety, and surface data that already exists in the system.

## Current State Analysis

### Problem 1: Danger Zone (P0 — trust violation)

**File**: `apps/web/src/components/settings/danger-tab.tsx`

Four actions (Export Data, Transfer Ownership, Delete Org, Delete Account) present fully interactive confirmation flows — users type their org name, select admins from a dropdown — then fire a casual "coming soon" toast (lines 38-53). This is a trust violation at the highest-anxiety touchpoint in the product.

### Key Discoveries:
- All four handlers are stubs: `toast('... is coming soon. Your request has been noted.')` (lines 38-53)
- Delete Org requires typing org name to enable button (line 144: `disabled={orgLoading || !orgName || confirmDeleteOrg !== orgName}`)
- Delete Account requires typing "delete my account" (line 190: `disabled={confirmDeleteAccount !== 'delete my account'}`)
- Transfer Ownership loads real admin data from API (line 32-33) and shows a working select dropdown
- Owner guard uses `session?.user?.orgRole === 'owner'` (line 14-15)
- Badge component exists at `@/components/ui/badge` with `default` variant (neutral bg) but is NOT imported in this file

### Problem 2: Rules Filtered Empty State (P2 — UX polish)

**File**: `apps/web/src/app/(dashboard)/rules/page.tsx`

A basic filtered empty state exists (lines 812-831) but is minimal compared to the initial empty state (lines 126-150). Issues:
- Ternary only shows one filter context: repo OR search, never both (line 815-817)
- No icon or visual anchor (the initial EmptyState uses a 16x16 rounded icon container)
- No animation (the initial EmptyState uses `motion.div` with scale/opacity)
- No "Create rule" CTA when repo filter is active

### Problem 3: Disconnect Modal (P1 — hidden impact data)

**File**: `apps/web/src/app/(dashboard)/integrations/page.tsx` (lines 22-54)

Static warning text with no data fetching. The data already exists:
- `apiClient.getIntegrationDependencies(provider)` returns `{ rules: number; schedules: number }` (api-client.ts:207-208)
- Backend `getDependencyCount` queries rules by JSONB provider fields (integrations.service.ts:364-384)
- HealthDetail already displays these counts (health-detail.tsx:113-126)
- DependencyMap uses `MOCK_DEPENDENCIES` hardcoded data (dependency-map.tsx:18-33) instead of real API data

## What We're NOT Doing

- **NOT implementing actual Export Data / Delete Org / Delete Account / Transfer Ownership backends** — these remain deferred as a dedicated project
- **NOT replacing the DependencyMap SVG visualization** — we're wiring it to real data but keeping the circular graph design
- **NOT adding query param support to `/rules/new`** — the route doesn't currently accept query params, and adding that is out of scope
- **NOT touching other "coming soon" toasts** (API keys, webhooks, notifications) — those are additive actions where the pattern is acceptable

## Implementation Approach

Four sequential phases. Phase 1 (danger zone) and Phase 3 (empty state) are pure frontend. Phase 2 (backend + frontend for disconnect modal + DependencyMap) requires a new API endpoint. Phase 4 is testing.

---

## Phase 1: Fix Danger Zone Deception

### Overview
Remove all fake confirmation flows from unimplemented actions. Replace with honest "Coming soon" badges, descriptive text, and a real support email escape hatch. Export Data keeps its visual separation but the fake export button is replaced with a "Coming soon" badge only. No notification or email capture.

### Implementation:

#### 1. Rewrite DangerTab component
**File**: `apps/web/src/components/settings/danger-tab.tsx`

**Changes**:
- Add `Badge` import from `@/components/ui/badge`
- Remove ALL unused state variables: `confirmDeleteOrg`, `confirmDeleteAccount`, `transferTarget`, `admins`
- Remove all four handler functions (`handleExport`, `handleTransfer`, `handleDeleteOrg`, `handleDeleteAccount`)
- Remove `orgName`, `orgLoading` state and the entire `useEffect` (lines 24-36) — no section uses this data anymore. Do NOT keep state "for future implementation"; re-add when the features ship.
- Replace the Export Data button with a "Coming soon" badge. No fake action button — the badge and description communicate status honestly.

**Export Data section (lines 58-72) — replace button area:**
```tsx
<Badge variant="default" size="sm">Coming soon</Badge>
<p className="text-2xs text-content-tertiary mt-3">
  Need your data sooner? Contact{' '}
  <a href="mailto:hello@tinyops.cc" className="text-accent hover:underline">hello@tinyops.cc</a>
  {' '}and we will export it for you.
</p>
```

Remove the `<Button>` entirely. The card keeps its icon, title, and description text explaining what export will include. The badge communicates status, and the email link provides a real path for users who need their data now.

**Transfer Ownership section (lines 80-111) — replace interactive form:**
Remove the select dropdown and Transfer button entirely. Replace with:
```tsx
{isOwner && (
  <div className="rounded-xl border border-danger/20 bg-danger/[0.02] p-5">
    <div className="flex items-start gap-3">
      <Crown className="h-5 w-5 text-danger shrink-0 mt-0.5" />
      <div className="flex-1">
        <div className="flex items-center gap-2 mb-1">
          <h4 className="text-sm font-semibold text-content-primary">Transfer Ownership</h4>
          <Badge variant="default" size="sm">Coming soon</Badge>
        </div>
        <p className="text-xs text-content-tertiary mb-3">
          Transfer this organization to another admin. You will become an admin after the transfer.
        </p>
        <p className="text-2xs text-content-tertiary">
          Need to transfer now? Contact{' '}
          <a href="mailto:hello@tinyops.cc" className="text-accent hover:underline">hello@tinyops.cc</a>
        </p>
      </div>
    </div>
  </div>
)}
```

**Delete Organization section (lines 113-151) — remove confirmation form:**
Remove the confirmation input and button. Replace the form area with:
```tsx
<div className="rounded-xl border border-danger/20 bg-danger/[0.02] p-5">
  <div className="flex items-start gap-3">
    <Trash2 className="h-5 w-5 text-danger shrink-0 mt-0.5" />
    <div className="flex-1">
      <div className="flex items-center gap-2 mb-1">
        <h4 className="text-sm font-semibold text-content-primary">Delete Organization</h4>
        <Badge variant="default" size="sm">Coming soon</Badge>
      </div>
      <p className="text-xs text-content-tertiary mb-3">This will permanently delete:</p>
      <ul className="text-xs text-content-tertiary space-y-1 mb-3 list-disc pl-4">
        <li>All rules and execution history</li>
        <li>All integrations and configurations</li>
        <li>All team member access</li>
        <li>Your Stripe subscription will be cancelled automatically</li>
      </ul>
      <p className="text-xs text-content-secondary mb-3">Your personal account will NOT be deleted.</p>
      <p className="text-2xs text-content-tertiary">
        Need to delete your organization now? Contact{' '}
        <a href="mailto:hello@tinyops.cc" className="text-accent hover:underline">hello@tinyops.cc</a>
      </p>
    </div>
  </div>
</div>
```

**Delete Account section (lines 153-198) — remove confirmation form:**
Remove the type-to-confirm input and button for non-owners. Keep the owner warning about transferring ownership first. Replace with:
```tsx
<div className="rounded-xl border border-danger/20 bg-danger/[0.02] p-5">
  <div className="flex items-start gap-3">
    <AlertTriangle className="h-5 w-5 text-danger shrink-0 mt-0.5" />
    <div className="flex-1">
      <div className="flex items-center gap-2 mb-1">
        <h4 className="text-sm font-semibold text-content-primary">Delete Account</h4>
        <Badge variant="default" size="sm">Coming soon</Badge>
      </div>
      <p className="text-xs text-content-tertiary mb-3">
        Permanently delete your personal account and all associated data. This cannot be undone.
      </p>
      {isOwner && (
        <div className="rounded-lg border border-warning/30 bg-warning/5 p-3 mb-3">
          <p className="text-xs text-warning font-medium">You must transfer ownership before deleting your account.</p>
          <p className="text-2xs text-warning/80 mt-1">
            Contact{' '}
            <a href="mailto:hello@tinyops.cc" className="underline">hello@tinyops.cc</a>
            {' '}for assistance with ownership transfer or account deletion.
          </p>
        </div>
      )}
      <p className="text-2xs text-content-tertiary">
        Need to delete your account now? Contact{' '}
        <a href="mailto:hello@tinyops.cc" className="text-accent hover:underline">hello@tinyops.cc</a>
      </p>
    </div>
  </div>
</div>
```

**Removed imports/state** (cleanup):
- Remove `useState`, `useEffect`, `useCallback` from React import (nothing uses state or effects anymore)
- Remove `useSession` import (role check no longer needed for interactive forms — `isOwner` only controls conditional rendering, which can be passed as a prop from the parent settings page or kept via `useSession` for the single `isOwner` check)
- Actually: keep `useSession` since `isOwner` is still used for conditional rendering of Transfer Ownership and the owner warning on Delete Account
- Remove ALL state declarations: `orgName`, `orgLoading`, `confirmDeleteOrg`, `confirmDeleteAccount`, `admins`, `transferTarget`
- Remove the entire `useEffect` block (lines 24-36)
- Remove all four handler functions (lines 38-53)
- Remove `cn` import (no longer used)
- Remove `TeamMember` type import (no longer used)
- Remove `apiClient` import (no API calls remain)
- Remove `toast` import (no toasts remain)

**Added imports:**
- `import { Badge } from '@/components/ui/badge';`

**Kept imports:**
- `useSession` from `next-auth/react` — needed for `isOwner` conditional rendering
- `Download`, `Crown`, `AlertTriangle`, `Trash2` from `lucide-react` — still used as section icons
- `Button` — no longer needed (no interactive buttons remain), REMOVE

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- DangerTab renders "Coming soon" badges for all four actions
- No confirmation inputs are rendered (no `<input>` elements in the danger zone)
- No interactive buttons are rendered (no clickable delete/transfer/export buttons)
- No `toast()` calls exist in the component (no fake action toasts)
- Support email links render with correct `mailto:hello@tinyops.cc` href for Delete Org and Delete Account
- Owner warning box still renders for owners on Delete Account
- Owner sees support email link in Delete Account warning for assistance with transfer/deletion
- Transfer Ownership section only renders for owners
- Non-owner does NOT see Transfer Ownership section

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/web typecheck` passes
- [ ] `pnpm --filter @tinyops/web lint` passes
- [ ] No `<input>` elements render in the danger tab
- [ ] No handler functions exist that show "coming soon" toasts

#### Manual Verification:
- [ ] Navigate to Settings > Danger Zone
- [ ] Verify all four sections show "Coming soon" badges
- [ ] Verify NO confirmation inputs, NO interactive buttons exist
- [ ] Export Data section shows badge only (no "Notify me" or "Export" button)
- [ ] Verify support email links are visible and clickable for Delete Org and Delete Account
- [ ] As owner: verify Transfer Ownership section is visible with badge
- [ ] As non-owner: verify Transfer Ownership section is hidden
- [ ] Owner warning on Delete Account shows with email link for transfer/deletion assistance
- [ ] Verify WCAG AA contrast is maintained on all text (no opacity reduction on cards)
- [ ] Verify no toast messages appear anywhere in the danger tab

---

## Phase 2: Disconnect Modal with Dependency Data

### Overview
Extend the backend to return dependency details (rule names, not just counts). Rewrite the DisconnectModal to fetch and display impact data before the user confirms. Wire the DependencyMap component to use real data from the same endpoint.

### Implementation:

#### 1. Extend backend service
**File**: `apps/api/src/modules/integrations/integrations.service.ts`

**Changes**: Add a new method `getDependencyDetails` alongside the existing `getDependencyCount` (line 364). This method returns rule names, IDs, modes, and a `hasSchedule` flag. It filters to only non-disabled rules (matching the disconnect logic at line 136 which uses `mode != 'disabled'`) so the count accurately reflects rules that will actually be affected.

```typescript
async getDependencyDetails(
  orgId: string,
  providerId: string,
): Promise<{
  rules: { id: string; name: string; mode: string; hasSchedule: boolean }[];
  schedules: number;
}> {
  const db = getDb();

  const dependentRules = await db
    .select({
      id: rules.id,
      name: rules.name,
      mode: rules.mode,
      scheduleGuard: rules.scheduleGuard,
    })
    .from(rules)
    .where(
      and(
        eq(rules.orgId, orgId),
        sql`${rules.mode} != 'disabled'`,
        or(
          sql`${rules.conditionConfig}->>'provider' = ${providerId}`,
          sql`${rules.actionConfig}->>'provider' = ${providerId}`,
        ),
      ),
    );

  const schedulesCount = dependentRules.filter(
    (r) => r.scheduleGuard != null,
  ).length;

  return {
    rules: dependentRules.map((r) => ({
      id: r.id,
      name: r.name,
      mode: r.mode ?? 'live',
      hasSchedule: r.scheduleGuard != null,
    })),
    schedules: schedulesCount,
  };
}
```

Add this method after line 384 (after `getDependencyCount`).

#### 2. Add controller endpoint
**File**: `apps/api/src/modules/integrations/integrations.controller.ts`

**Changes**: Add a new route after the existing `getDependencies` endpoint (line 115).

```typescript
@Get(':provider/dependencies/details')
async getDependencyDetails(
  @Param('provider') provider: string,
  @Req() req: AuthenticatedRequest,
) {
  return this.integrationsService.getDependencyDetails(
    req.user.orgId,
    provider,
  );
}
```

Insert before the closing `}` of the class (currently line 116).

#### 3. Add API client method
**File**: `apps/web/src/lib/api-client.ts`

**Changes**: Add new method after `getIntegrationDependencies` (line 208).

```typescript
getIntegrationDependencyDetails: (provider: string) =>
  request<{
    rules: { id: string; name: string; mode: string; hasSchedule: boolean }[];
    schedules: number;
  }>(`/api/integrations/${provider}/dependencies/details`),
```

#### 4. Rewrite DisconnectModal
**File**: `apps/web/src/app/(dashboard)/integrations/page.tsx`

**Changes**: Replace the entire `DisconnectModal` function (lines 22-54) with a version that fetches dependency data on mount, shows a loading skeleton, lists affected rules, and adjusts messaging based on impact. The rewrite adds full accessibility: `role="alertdialog"`, `aria-labelledby/describedby`, `aria-busy` during loading, focus trap with Tab/Shift+Tab cycling, Escape key to close, scroll lock, and AnimatePresence entry/exit animation matching the ConfirmationModal pattern.

**Import changes** at the top of the file:
- Line 1: Update React import to include `useRef`: `import { useState, useEffect, useRef } from 'react';`
- Line 4: Update framer-motion import to include `motion` and `useReducedMotion`: `import { motion, AnimatePresence, useReducedMotion } from 'framer-motion';`
- Add new import: `import { Skeleton } from '@/components/ui/skeleton';`

```tsx
function DisconnectModal({
  provider,
  onClose,
  onConfirm,
}: {
  provider: ProviderInfo;
  onClose: () => void;
  onConfirm: () => Promise<void>;
}) {
  const [confirming, setConfirming] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [deps, setDeps] = useState<{
    rules: { id: string; name: string; mode: string; hasSchedule: boolean }[];
    schedules: number;
  } | null>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const prefersReducedMotion = useReducedMotion();

  useEffect(() => {
    let cancelled = false;
    apiClient
      .getIntegrationDependencyDetails(provider.id)
      .then((data) => { if (!cancelled) setDeps(data); })
      .catch(() => { if (!cancelled) setError(true); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [provider.id]);

  // Scroll lock (matches Dialog pattern: preserve scroll position + scrollbar width)
  useEffect(() => {
    const scrollY = window.scrollY;
    const scrollbarWidth = window.innerWidth - document.documentElement.clientWidth;
    document.body.style.position = 'fixed';
    document.body.style.top = `-${scrollY}px`;
    document.body.style.width = '100%';
    document.body.style.paddingRight = `${scrollbarWidth}px`;
    return () => {
      document.body.style.position = '';
      document.body.style.top = '';
      document.body.style.width = '';
      document.body.style.paddingRight = '';
      window.scrollTo(0, scrollY);
    };
  }, []);

  // Focus trap + Escape key
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    // Focus Cancel button on open (matches ConfirmationModal pattern)
    const cancelBtn = panelRef.current?.querySelector<HTMLElement>('button');
    cancelBtn?.focus();

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { if (!confirming) onClose(); return; }
      if (e.key !== 'Tab' || !panelRef.current) return;
      const focusable = panelRef.current.querySelectorAll<HTMLElement>(
        'button:not(:disabled), a[href], input, [tabindex]:not([tabindex="-1"])',
      );
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault(); last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault(); first.focus();
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      prev?.focus();
    };
  }, [onClose, confirming]);

  const hasImpact = deps && (deps.rules.length > 0 || deps.schedules > 0);
  const motionProps = prefersReducedMotion
    ? {}
    : {
        initial: { scale: 0.95, opacity: 0 },
        animate: { scale: 1, opacity: 1 },
        exit: { scale: 0.95, opacity: 0 },
        transition: { type: 'spring' as const, bounce: 0.15, duration: 0.3 },
      };

  return (
    <motion.div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm"
      onClick={() => { if (!confirming) onClose(); }}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.15 }}
    >
      <motion.div
        ref={panelRef}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="disconnect-title"
        aria-describedby="disconnect-desc"
        aria-busy={loading}
        tabIndex={-1}
        className="w-full max-w-sm rounded-xl border border-edge bg-surface-secondary p-6 mx-4 outline-none"
        onClick={(e) => e.stopPropagation()}
        {...motionProps}
      >
        <h3 id="disconnect-title" className="text-sm font-semibold text-content-primary mb-3">
          Disconnect {provider.name}?
        </h3>
        <div id="disconnect-desc">

        {loading ? (
          <div className="space-y-2 mb-6">
            <Skeleton width={192} height={12} />
            <Skeleton width={128} height={12} />
          </div>
        ) : error ? (
          <div className="rounded-lg bg-warning/5 border border-warning/20 p-3 mb-6">
            <p className="text-xs text-warning">
              Could not verify dependencies. Disconnecting may disable rules
              that depend on {provider.name}.
            </p>
          </div>
        ) : hasImpact ? (
          <div className="mb-6">
            <p className="text-xs text-content-tertiary mb-3">
              This will affect {deps?.rules.length} rule
              {deps?.rules.length !== 1 ? 's' : ''}:
            </p>
            <div className="rounded-lg bg-surface-tertiary/50 border border-edge p-3 max-h-32 overflow-y-auto space-y-1.5 mb-3">
              {deps?.rules.map((rule) => (
                <a
                  key={rule.id}
                  href={`/rules/${rule.id}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center gap-2 text-xs text-content-secondary hover:text-content-primary transition-colors"
                >
                  <span className="h-1.5 w-1.5 rounded-full bg-danger shrink-0" />
                  {rule.name}
                </a>
              ))}
            </div>
            {(deps?.schedules ?? 0) > 0 && (
              <p className="text-xs text-content-tertiary mb-3">
                {deps?.schedules} of these rule{deps?.schedules !== 1 ? 's have' : ' has'} active schedules that will also stop.
              </p>
            )}
            <div className="rounded-lg bg-warning/5 border border-warning/20 p-3">
              <p className="text-xs text-warning">
                These rules will be disabled immediately. You can re-enable them
                after reconnecting {provider.name}.
              </p>
            </div>
          </div>
        ) : (
          <p className="text-xs text-content-tertiary mb-6">
            No rules or schedules depend on this integration. It is safe to
            disconnect.
          </p>
        )}
        </div>

        <div className="flex items-center justify-end gap-2">
          <Button variant="ghost" size="sm" onClick={onClose} disabled={confirming}>
            Cancel
          </Button>
          <Button
            variant="danger"
            size="sm"
            onClick={async () => {
              setConfirming(true);
              try {
                await onConfirm();
                onClose();
              } catch {
                setConfirming(false);
              }
            }}
            disabled={confirming || loading}
          >
            {confirming ? 'Disconnecting...' : 'Disconnect'}
          </Button>
        </div>
      </motion.div>
    </motion.div>
  );
}
```

#### 4b. Update DisconnectModal rendering in parent
**File**: `apps/web/src/app/(dashboard)/integrations/page.tsx`

The parent already renders inside an `<AnimatePresence>` block (closes at line 336). Do NOT add a second nested `<AnimatePresence>`. Instead, just add a `key` prop and update `onConfirm` so the modal controls its own close lifecycle:

```tsx
{disconnectingProvider && (
  <DisconnectModal
    key={disconnectingProvider.id}
    provider={disconnectingProvider}
    onClose={() => setDisconnectingProvider(null)}
    onConfirm={async () => {
      const provider = disconnectingProvider;
      try {
        await apiClient.disconnectIntegration(provider.id);
        setConnectedState((prev) => ({ ...prev, [provider.id]: false }));
        setHealthStatus((prev) => ({ ...prev, [provider.id]: undefined }));
      } catch (e) {
        showErrorToast(e);
        throw e;
      }
    }}
  />
)}
```

**Critical change**: The `onConfirm` callback no longer calls `setDisconnectingProvider(null)`. The modal itself calls `onClose()` on success (see step 4 above). On error, it catches the re-thrown error and resets `confirming` to `false`, leaving the modal open so the user sees the error context and can retry or dismiss.

Also update imports:
- Add `useRef` to the React import at line 3: `import { useState, useEffect, useRef } from 'react';`
- Update framer-motion import at line 4: `import { motion, AnimatePresence, useReducedMotion } from 'framer-motion';`

#### 5. Wire DependencyMap to real data
**File**: `apps/web/src/components/integrations/dependency-map.tsx`

**Changes**:
- Remove `MOCK_DEPENDENCIES` constant (lines 18-33)
- Add props to accept real dependency data
- Update the component interface to receive data from parent
- Keep the `'notification'` type in `DependencyNode` and `TYPE_ICONS` for forward-compatibility (notification dependencies will be added when the notification system ships). No dead code cleanup needed since the type union and icon map are intentional extensibility points.
- Add import: `import { Skeleton } from '@/components/ui/skeleton';` (for loading state)

Update the `DependencyMapProps` interface (line 53). The `dependencies` prop is nullable: `null` = still loading (show skeleton), `[]` = confirmed empty, `[...items]` = real data:
```typescript
interface DependencyMapProps {
  provider: ProviderInfo;
  dependencies?: DependencyNode[] | null;
  error?: boolean;
}
```

Update `DependencyMapInner` to use props instead of mock data (line 57). Handle null (loading) and error states:
```typescript
function DependencyMapInner({ provider, dependencies, error }: DependencyMapProps) {
  // ... existing refs and state ...

  if (error) {
    return (
      <div className="text-center py-8">
        <p className="text-xs text-content-tertiary">Could not load dependency data.</p>
      </div>
    );
  }

  if (dependencies === null || dependencies === undefined) {
    return (
      <div className="space-y-2 py-8">
        <Skeleton width={200} height={12} />
        <Skeleton width={160} height={12} />
      </div>
    );
  }

  const deps = dependencies;
  // ... rest of component unchanged ...
}
```

Update `DependencyMap` export to pass through the new props (line 172):
```typescript
export function DependencyMap({ provider, dependencies, error }: DependencyMapProps) {
  return (
    <SectionErrorBoundary fallbackMessage={`Unable to load dependency map for ${provider.name}`}>
      <DependencyMapInner provider={provider} dependencies={dependencies} error={error} />
    </SectionErrorBoundary>
  );
}
```

#### 6. Update HealthDetail to fetch and pass real dependency data
**File**: `apps/web/src/components/integrations/health-detail.tsx`

**Changes**: Fetch dependency details and pass to DependencyMap.

Add state and effect to fetch details, mapping rules to DependencyNode entries. Rules with a `scheduleGuard` produce an additional node with `type: 'schedule'` so the DependencyMap renders both icon types and its footer text (`deps.filter(d => d.type === 'schedule').length`) works correctly.

Track loading and error states so DependencyMap can distinguish "no deps" from "still loading" from "failed to load":
```typescript
const [depDetails, setDepDetails] = useState<DependencyNode[] | null>(null);
const [depError, setDepError] = useState(false);

useEffect(() => {
  let cancelled = false;
  setDepDetails(null);
  setDepError(false);
  apiClient
    .getIntegrationDependencyDetails(provider.id)
    .then((data) => {
      if (cancelled) return;
      const nodes: DependencyNode[] = [];
      data.rules.forEach((r) => {
        const status: DependencyNode['status'] = 'active';
        nodes.push({
          id: r.id,
          type: 'rule',
          name: r.name,
          href: `/rules/${r.id}`,
          status,
        });
        if (r.hasSchedule) {
          nodes.push({
            id: `${r.id}-sched`,
            type: 'schedule',
            name: `${r.name} (schedule)`,
            href: `/rules/${r.id}`,
            status,
          });
        }
      });
      setDepDetails(nodes);
    })
    .catch(() => { if (!cancelled) setDepError(true); });
  return () => { cancelled = true; };
}, [provider.id]);
```

**Count discrepancy fix**: The existing `dependencyCount` prop (from `getDependencyCount`) counts ALL rules including disabled. The new `getDependencyDetails` filters to non-disabled only. Update the Dependencies summary JSX in HealthDetail (lines 113-126) to use `depDetails` when loaded:

```tsx
{/* Dependencies */}
<div>
  <h4 className="text-xs font-medium text-content-primary mb-2">Dependencies</h4>
  {depDetails === null ? (
    <Skeleton width={180} height={12} />
  ) : depDetails.filter((d) => d.type === 'rule').length > 0 ? (
    <p className="text-2xs text-content-tertiary">
      Connected to{' '}
      <span className="text-content-secondary font-medium">
        {depDetails.filter((d) => d.type === 'rule').length} rules
      </span>
      {depDetails.filter((d) => d.type === 'schedule').length > 0 && (
        <>
          {' '}and{' '}
          <span className="text-content-secondary font-medium">
            {depDetails.filter((d) => d.type === 'schedule').length} schedules
          </span>
        </>
      )}
    </p>
  ) : (
    <p className="text-2xs text-content-tertiary">No rules or schedules depend on this integration yet.</p>
  )}
</div>
```

This replaces the existing `dependencyCount.rules` / `dependencyCount.schedules` usage with live data from `depDetails`, ensuring the summary count matches the DependencyMap visualization below it.

**Dead code cleanup**: Since the Dependencies summary and DependencyMap now both use `depDetails` from the new endpoint, the `dependencyCount` prop and `totalDeps` computation (line 38: `const totalDeps = dependencyCount.rules + dependencyCount.schedules;`) become dead code. Remove:
- The `dependencyCount` prop from `HealthDetailProps` interface (line 24)
- The `totalDeps` computation (line 38)
- The `dependencyCount` prop from the parent rendering site (page.tsx line 331: `dependencyCount={depCount}`)
- The parent's `depCount` state and the `useEffect` that fetches `getIntegrationDependencies` for it (page.tsx lines 111-119) — unless `depCount` is used elsewhere on the page (verify before removing)
```

Update the DependencyMap usage (line 149):
```tsx
<DependencyMap provider={provider} dependencies={depDetails} error={depError} />
```

Add imports:
```typescript
import { apiClient } from '@/lib/api-client';
import type { DependencyNode } from './dependency-map';
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `getDependencyDetails` service method returns rule names, modes, and hasSchedule flag
- `getDependencyDetails` filters out disabled rules (`mode != 'disabled'`)
- `getDependencyDetails` correctly counts schedules from scheduleGuard
- Controller endpoint `/dependencies/details` returns expected shape
- DisconnectModal shows loading skeleton while fetching
- DisconnectModal shows rule list when dependencies exist
- DisconnectModal shows "safe to disconnect" when no dependencies
- DisconnectModal shows warning state when API call fails (error branch)
- DisconnectModal disables Disconnect button while loading
- DisconnectModal has `role="alertdialog"` and correct ARIA attributes
- DisconnectModal closes on Escape key press
- DisconnectModal traps focus within the panel
- DependencyMap renders with empty array (no deps)
- DependencyMap renders with provided dependency nodes including schedule-type entries

#### Integration Tests:
- `GET /api/integrations/:provider/dependencies/details` returns correct data for org with rules

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/api typecheck` passes
- [ ] `pnpm --filter @tinyops/web typecheck` passes
- [ ] `pnpm --filter @tinyops/api lint` passes
- [ ] `pnpm --filter @tinyops/web lint` passes
- [ ] Backend unit tests pass for `getDependencyDetails`
- [ ] Frontend component tests pass for DisconnectModal states

#### Manual Verification:
- [ ] Connect an integration with dependent rules, click Disconnect — see rule names listed
- [ ] Rule names in the modal are clickable links opening in new tab
- [ ] Connect an integration with NO dependent rules, click Disconnect — see "safe to disconnect" message
- [ ] Simulate API failure (e.g., disconnect network) — see "Could not verify dependencies" warning, NOT "safe to disconnect"
- [ ] Loading skeleton appears briefly before data loads
- [ ] Disconnect button is disabled during loading
- [ ] Warning box shows "disabled immediately" message when rules exist
- [ ] Schedule count shows when applicable
- [ ] Press Escape while modal is open — modal closes
- [ ] Tab through modal — focus stays trapped within the modal panel
- [ ] Modal animates in/out smoothly (spring animation)
- [ ] Test with OS reduced-motion enabled — modal appears without animation
- [ ] DependencyMap in HealthDetail shows real rule names (not mock data)
- [ ] DependencyMap SVG shows both rule and schedule type nodes with correct icons
- [ ] Disabled rules do NOT appear in the dependency list (only active/shadow rules)

---

## Phase 3: Enhanced Rules Filtered Empty State

### Overview
Replace the minimal filtered empty state with a visually consistent version matching the initial EmptyState's quality: icon container, split heading/description, contextual messaging for all filter combinations, animation, and a "Create rule" CTA when repo filter is active.

### Implementation:

#### 1. Replace filtered empty state
**File**: `apps/web/src/app/(dashboard)/rules/page.tsx`

**Changes**: Replace lines 812-831 with an enhanced empty state that matches the initial EmptyState pattern (lines 126-150).

Replace this block:
```tsx
{sorted.length === 0 && !loading && rules.length > 0 && (
  <div className="flex flex-col items-center py-12 text-content-tertiary">
    <p className="text-sm">
      {repoFilter
        ? `No rules targeting ${getChipLabel(repoFilter)}`
        : `No rules matching "${search}"`}
    </p>
    <Button
      variant="ghost"
      size="sm"
      onClick={() => {
        if (repoFilter) updateRepoFilter(null);
        if (search) setSearch('');
      }}
      className="mt-2"
    >
      Clear {repoFilter && search ? 'filters' : repoFilter ? 'repo filter' : 'search'}
    </Button>
  </div>
)}
```

**New import** (add to existing framer-motion import at line 6):
```tsx
import { motion, AnimatePresence, useReducedMotion } from 'framer-motion';
```
Note: `useReducedMotion` is not currently imported. Add it to the destructured import.

Add inside `RulesPageContent` component body (alongside other hooks):
```tsx
const prefersReducedMotion = useReducedMotion();
```

With:
```tsx
{sorted.length === 0 && !loading && rules.length > 0 && (
  <motion.div
    initial={prefersReducedMotion ? {} : { opacity: 0, scale: 0.96 }}
    animate={{ opacity: 1, scale: 1 }}
    transition={{ duration: 0.4, ease: [0.25, 0.46, 0.45, 0.94] }}
    className="flex flex-col items-center py-16"
  >
    <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-surface-tertiary mb-4">
      <Search className="h-5 w-5 text-content-tertiary" />
    </div>
    <p className="text-sm font-medium text-content-secondary mb-1">
      No rules match your filters
    </p>
    <p className="text-xs text-content-tertiary text-center max-w-xs mb-6">
      {repoFilter && search
        ? `No rules in ${getChipLabel(repoFilter)} matching "${search}".`
        : repoFilter
          ? `No rules target ${getChipLabel(repoFilter)} yet.`
          : `No rules matching "${search}". Try a different term or check spelling.`}
    </p>
    <div className="flex items-center gap-2">
      <Button
        variant="ghost"
        size="sm"
        onClick={() => {
          if (repoFilter) updateRepoFilter(null);
          if (search) setSearch('');
        }}
      >
        <X className="h-3.5 w-3.5" />
        Clear {repoFilter && search ? 'filters' : repoFilter ? 'repo filter' : 'search'}
      </Button>
    </div>
  </motion.div>
)}
```

**Import change**: Add `useReducedMotion` to the framer-motion import (line 6). All other symbols (`motion`, `Search`, `X`, `Button`) are already imported.

**Note on sizing**: The filtered empty state intentionally uses smaller dimensions (`h-12 w-12`, `py-16`) than the initial EmptyState (`h-16 w-16`, `py-24`). This is a deliberate visual hierarchy choice — the filtered state is secondary feedback, not a first-time onboarding moment.

**Consistency fix**: While adding `useReducedMotion` to the filtered empty state, also apply the same fix to the existing `EmptyState` component (lines 126-150). Change its `initial` prop to be conditional:
```tsx
function EmptyState() {
  const prefersReducedMotion = useReducedMotion();
  return (
    <motion.div
      initial={prefersReducedMotion ? {} : { opacity: 0, scale: 0.96 }}
      // ... rest unchanged
```
This eliminates the inconsistency where one empty state respects reduced-motion and the other doesn't.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- Filtered empty state renders when `sorted.length === 0 && rules.length > 0 && !loading`
- Shows correct message for repo filter only
- Shows correct message for search only
- Shows correct message for combined repo + search filters
- "Clear filters" button resets both filters when both active
- "Clear repo filter" button only resets repo filter
- "Clear search" button only resets search

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/web typecheck` passes
- [ ] `pnpm --filter @tinyops/web lint` passes

#### Manual Verification:
- [ ] Filter rules by repo with no matches — see icon, heading, contextual description
- [ ] Search for nonexistent term — see search-specific message
- [ ] Apply both repo filter AND search with no matches — see combined message
- [ ] Click "Clear filters" — filters reset and rules reappear
- [ ] Verify animation matches the initial EmptyState (scale + opacity fade-in)
- [ ] Verify visual consistency: icon container size, spacing, typography

---

## Phase 4: Testing & Validation

### Overview
Run full type checking, linting, and existing test suites to verify no regressions. Manual end-to-end validation of all three fixes.

### Implementation:

#### 1. Type checking
```bash
pnpm --filter @tinyops/api typecheck
pnpm --filter @tinyops/web typecheck
```

#### 2. Linting
```bash
pnpm --filter @tinyops/api lint
pnpm --filter @tinyops/web lint
```

#### 3. Existing tests
```bash
pnpm --filter @tinyops/api test
pnpm --filter @tinyops/web test
```

#### 4. Residual string check
Verify no "coming soon" toast strings remain in the danger tab:
```bash
grep -r "coming soon" apps/web/src/components/settings/danger-tab.tsx || echo "Clean"
grep -r "Your request has been noted" apps/web/src/components/settings/danger-tab.tsx || echo "Clean"
```

### Success Criteria:

#### Automated Verification:
- [ ] All typecheck passes (api + web)
- [ ] All lint passes (api + web)
- [ ] All existing tests pass (no regressions)

#### Manual Verification:
- [ ] Complete walkthrough of all three fixes in the browser
- [ ] Verify no visual regressions in adjacent settings tabs
- [ ] Verify integrations page health detail still works correctly
- [ ] Verify HealthDetail dependency count matches DependencyMap node count
- [ ] Verify rules page sorting and bulk actions still work
- [ ] Verify DependencyMap shows loading skeleton before data arrives (not "no deps" flash)
- [ ] Simulate HealthDetail API failure — DependencyMap shows "Could not load" (not "no deps")

---

## Testing Strategy

Tests are integrated into each phase above (TDD approach). Key test areas:

1. **Phase 1** — Component tests for DangerTab ensuring no fake interactive elements render
2. **Phase 2** — Unit tests for `getDependencyDetails` service method + component tests for DisconnectModal states (loading, with deps, without deps)
3. **Phase 3** — Component tests for filtered empty state message variations
4. **Phase 4** — Full regression suite

## Performance Considerations

- **DisconnectModal**: The `getIntegrationDependencyDetails` call happens on modal open, not page load. Typically returns <10 rules, so payload is tiny.
- **DependencyMap**: Now receives data as props instead of using hardcoded constants. No additional API calls from DependencyMap itself — the parent fetches once and passes down.
- **Rules filtered empty state**: No performance change — just replacing a div with a motion.div.

## Migration Notes

- No database migrations required
- No breaking API changes — the new endpoint is additive (`/dependencies/details` alongside existing `/dependencies`)
- Existing `getIntegrationDependencies` client method remains unchanged for HealthDetail count display
- DependencyMap's `dependencies` prop is nullable: `null`/`undefined` = loading skeleton, `[]` = confirmed empty. The only consumer (HealthDetail) always passes the prop.

## References

- Original issue: [#229](https://github.com/Okekejr/tinyops/issues/229)
- Danger tab: `apps/web/src/components/settings/danger-tab.tsx`
- Rules page: `apps/web/src/app/(dashboard)/rules/page.tsx:812-831`
- Disconnect modal: `apps/web/src/app/(dashboard)/integrations/page.tsx:22-54`
- Dependency map: `apps/web/src/components/integrations/dependency-map.tsx`
- Health detail: `apps/web/src/components/integrations/health-detail.tsx`
- Backend service: `apps/api/src/modules/integrations/integrations.service.ts:364-384`
- Backend controller: `apps/api/src/modules/integrations/integrations.controller.ts:112-115`
- API client: `apps/web/src/lib/api-client.ts:207-208`
- Badge component: `apps/web/src/components/ui/badge.tsx`
- Motion presets: `apps/web/src/components/ui/motion.tsx`
