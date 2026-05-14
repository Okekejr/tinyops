## AI Context Summary

- **Purpose**: Fix 8 UX gaps where mutations fail silently, long-running operations show no progress, and navigation breaks SPA state
- **Use When**: Implementing issue #466 — UX feedback for mutations, optimistic update failures, and navigation fixes
- **Key Components**: policies/page.tsx, policies/[id]/page.tsx, rules/[id]/page.tsx, deploy-safety/page.tsx, rollback-button.tsx, pr-health/settings/page.tsx, confirm-deletion/content.tsx, inline-error.tsx, progress.tsx
- **Critical Dependencies**: Sonner toasts, Framer Motion, InlineError component, Progress component, ConfirmationModal component, error-codes.ts, format-error.ts (formatError function)
- **Common Patterns**: Optimistic updates with revert, Promise.allSettled for parallel calls, state machines for multi-step flows, usePoll hook, error-action mapping
- **Related Files**: .context/issue-466-reviews.md, docs/context/quality-rules.md

# UX Feedback Gaps Implementation Plan

## Skills To Be Used

- **manage-tests**: Use across all phases for component and integration test specs

## Overview

Issue #466 identifies 8 places where user actions fail silently, long-running operations provide no progress feedback, and navigation breaks SPA state. This erodes trust in a DevOps platform where certainty about system state is critical.

The implementation adds explicit success/failure feedback to every mutation, progress indicators for long-running operations, itemized reporting for partial failures, and proper SPA navigation for the account deletion flow.

## Current State Analysis

### Key Discoveries:

- **Toast library**: Sonner v2.0.7 via `toast.error()`, `toast.success()`, `toast.warning()` — supports `action`, `description`, `duration`, `id` props (`apps/web/src/lib/error-toast.ts`)
- **InlineError component exists**: `apps/web/src/components/ui/inline-error.tsx` — supports `message`, `detail`, `onRetry`, `retrying`, `compact`, `visible` (Framer Motion animated), `recoveryUrl`, `recoveryLabel`
- **Progress component exists**: `apps/web/src/components/ui/progress.tsx` — supports `value`, `max`, `indeterminate`, `animated`, `variant` (default/success/warning/danger), `label`
- **Motion utilities**: `apps/web/src/components/ui/motion.tsx` — `timing.micro` (0.15s), `timing.standard` (0.25s), `presets.fadeIn`, `presets.scaleIn`
- **Dialog component**: Custom Framer Motion dialog with `DialogContent`, `DialogHeader`, `DialogBody`, `DialogFooter` parts
- **Error code mapping**: `packages/shared/src/constants/error-codes.ts` has `FORBIDDEN` code, `error-actions.ts` maps it to `'show_message'`
- **Format error**: `apps/web/src/lib/format-error.ts` has role-based access message extraction
- **CSS animations**: `globals.css` has `animate-shimmer`, `animate-pulse`, `animate-pulse-ring` — no `shake` animation yet
- **StatusPulse component**: `apps/web/src/components/ui/status-pulse.tsx` — supports `active`, `success`, `warning`, `critical`, `inactive`
- **usePoll hook**: Used in deploy-safety with 60s interval and visibility awareness

### Existing Patterns to Leverage:

1. `InlineError` with `compact` mode for contextual errors (no need for new component)
2. `Progress` with `indeterminate` mode for operations without known duration
3. `StatusPulse` for per-card health indicators in deploy-safety
4. Error code → action mapping already handles `FORBIDDEN` → `show_message`
5. `formatError()` in `format-error.ts` already extracts role info from 403s (returns `FormattedError` with `message` + `description`). Note: `formatErrorForUser()` returns only a `string` — use `formatError()` when you need structured error data

## What We're NOT Doing

- No new toast library or notification system
- No backend changes (all fixes are frontend state management and feedback)
- No GSAP animations (CSS transitions and Framer Motion for micro-interactions)
- No redesign of existing component APIs
- No new polling infrastructure (reuse existing `usePoll` patterns)
- No rollback status API (the API returns success/failure synchronously — the "progress" is a confirmation flow, not real polling)

## Implementation Approach

Each item is a self-contained change. We implement in priority order (trust-critical first), but all items ship in a single PR. The approach reuses existing components (`InlineError`, `Progress`, `StatusPulse`, `ConfirmationModal`) rather than creating new ones.

### Implementation Notes (from code audit)

These were verified against the actual source files and must be followed during implementation:

1. **Phase 2** — Add `import { formatError } from '@/lib/format-error'` (not `formatErrorForUser`). The shake class target element is the `<div className="flex items-start gap-2">` wrapping each policy card (around line 1056 in policies/page.tsx).
2. **Phase 4** — When building `sourceHealth`, extract fulfilled values directly from `results[N].value` (e.g. `(results[4].value as typeof ciData).errorType`) rather than relying on the fallback variables (`ciData`, `deployData`), since those variables reference the fallback defaults when rejected.
3. **Phase 6** — Add `import { StatusPulse } from '@/components/ui/status-pulse'` for the "Unsaved" badge on failed threshold rows.
4. **Phase 7** — Add `Check` to the existing lucide-react import (file already imports `X`).
5. **Phase 8** — The stale banner must be rendered conditionally alongside the `<SimulationPanel>` component (around line 1137 in policies/[id]/page.tsx), OR pass `dryRunStale` as a prop to SimulationPanel. The SimulationPanel owns dry-run result rendering — the banner should appear above it when `showSimulation && dryRunResults && dryRunStale`.

---

## Phase 1: Add CSS Shake Animation

### Overview
Add a reusable `animate-shake` CSS keyframe for optimistic revert feedback. This is a prerequisite for Phase 2.

### Implementation:

#### 1. Add shake keyframe to globals.css
**File**: `apps/web/src/app/globals.css`
**Changes**: Add shake animation keyframe and utility class

```css
@keyframes shake {
  0%, 100% { transform: translateX(0); }
  20% { transform: translateX(-2px); }
  40% { transform: translateX(2px); }
  60% { transform: translateX(-2px); }
  80% { transform: translateX(1px); }
}

.animate-shake {
  animation: shake 0.3s ease-in-out;
}

@media (prefers-reduced-motion: reduce) {
  .animate-shake {
    animation: none;
    outline: 2px solid hsl(var(--danger));
    outline-offset: -2px;
    border-radius: var(--radius);
  }
}
```

### Success Criteria:

#### Automated Verification:
- [ ] CSS compiles without errors
- [ ] `animate-shake` class is available in Tailwind/global scope

#### Manual Verification:
- [ ] Applying `animate-shake` to an element produces a subtle horizontal shake

---

## Phase 2: Policy Toggle — Inline Revert Feedback

### Overview
When the optimistic toggle reverts on API failure, show a shake animation on the toggle row and display an inline error below it explaining what happened and offering retry.

### Implementation:

#### 1. Add error state tracking per policy
**File**: `apps/web/src/app/(dashboard)/policies/page.tsx`
**Changes**: Track which policy has an active error, show inline feedback on revert

```typescript
// Add state for tracking toggle errors
const [toggleError, setToggleError] = useState<{ id: string; message: string } | null>(null);
const [shakingId, setShakingId] = useState<string | null>(null);
const shakeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
const dismissTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

// Cleanup timers on unmount
useEffect(() => {
  return () => {
    if (shakeTimerRef.current) clearTimeout(shakeTimerRef.current);
    if (dismissTimerRef.current) clearTimeout(dismissTimerRef.current);
  };
}, []);

const handleToggle = async (policy: Policy) => {
  setToggleError(null);
  if (dismissTimerRef.current) clearTimeout(dismissTimerRef.current);
  setPolicies((prev) =>
    prev.map((p) => (p.id === policy.id ? { ...p, isActive: !p.isActive } : p)),
  );
  try {
    policy.isActive
      ? await apiClient.deactivatePolicy(policy.id)
      : await apiClient.activatePolicy(policy.id);
    refreshListRef.current();
  } catch (e) {
    setPolicies((prev) =>
      prev.map((p) => (p.id === policy.id ? { ...p, isActive: policy.isActive } : p)),
    );
    // Trigger shake animation with cleanup
    setShakingId(policy.id);
    if (shakeTimerRef.current) clearTimeout(shakeTimerRef.current);
    shakeTimerRef.current = setTimeout(() => setShakingId(null), 300);
    // Show inline error with auto-dismiss after 10s
    // Use formatError (returns { message, description }) not formatErrorForUser (returns string)
    const formatted = formatError(e);
    setToggleError({
      id: policy.id,
      message: formatted.message || 'Failed to update policy. Try again.',
    });
    dismissTimerRef.current = setTimeout(() => setToggleError(null), 10_000);
  }
};
```

#### 2. Render inline error below the affected policy row
**File**: `apps/web/src/app/(dashboard)/policies/page.tsx`
**Changes**: In the policy list rendering, add shake class and InlineError below the row

In the policy card/row rendering (where each policy is mapped):
```tsx
<div
  className={cn(
    'policy-row-classes',
    shakingId === policy.id && 'animate-shake'
  )}
>
  {/* existing policy row content */}
</div>
{toggleError?.id === policy.id && (
  <InlineError
    message={toggleError.message}
    onRetry={() => handleToggle(policy)}
    compact
    visible
    className="mt-1"
  />
)}
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `handleToggle`: verify state reverts AND `toggleError` is set on API failure
- `handleToggle`: verify `shakingId` is set and cleared after 300ms
- `handleToggle`: verify `toggleError` is cleared on next toggle attempt
- `handleToggle`: verify `toggleError` auto-dismisses after 10s
- Timer refs are cleaned up on unmount (no memory leaks)

#### Manual Verification:
- Toggle a policy with network error → see shake + inline error
- Click retry in inline error → toggle attempts again
- Toggle a different policy → previous error clears
- Wait 10s → error auto-dismisses
- With `prefers-reduced-motion` → no shake, red outline instead

### Success Criteria:

#### Automated Verification:
- [ ] Type checking passes
- [ ] Lint passes
- [ ] Component renders without errors
- [ ] Timer cleanup in useEffect return

#### Manual Verification:
- [ ] Toggle revert shows shake animation (0.3s, subtle horizontal)
- [ ] Inline error appears below the affected row with retry button
- [ ] Error auto-clears when user tries another action OR after 10s
- [ ] Successful toggle shows no error state
- [ ] Reduced-motion: red outline instead of shake animation

---

## Phase 3: Rollback Button — Confirmation + Progress Flow

### Overview
Enhance the existing `ConfirmationModal`-based rollback with post-trigger feedback. The component already uses `ConfirmationModal` (not Dialog) with `confirming` state. We add a result phase after the API call resolves, showing success or failure inline within the same modal before the user dismisses it.

**Key design decisions:**
- Keep existing `ConfirmationModal` component — no switch to Dialog
- No auto-close — user explicitly dismisses after seeing result (critical production operation)
- The API call is synchronous (returns immediately), so progress = "confirming" spinner already in ConfirmationModal
- After the call resolves, swap the modal description to show result

### Implementation:

#### 1. Add post-trigger result state
**File**: `apps/web/src/components/deploy-safety/rollback-button.tsx`
**Changes**: Add result state to show success/failure after the API call resolves, before user dismisses

```typescript
import { Check, RotateCcw, XCircle } from 'lucide-react';
import { InlineError } from '@/components/ui/inline-error';

// Add result state alongside existing state
const [rollbackResult, setRollbackResult] = useState<
  | { status: 'success'; url: string }
  | { status: 'failed'; error: string }
  | null
>(null);

const handleConfirm = async () => {
  if (!project) return;
  setConfirming(true);
  try {
    const result = await apiClient.triggerRollback(project);
    if (result.success && result.data) {
      setConfirming(false);
      setRollbackResult({ status: 'success', url: result.data.url });
      onRollbackComplete?.();
    } else {
      setConfirming(false);
      const error = result.error ?? 'Rollback failed';
      const message = error.includes('token')
        ? 'Vercel token may have expired. Reconnect in Integrations settings.'
        : error.includes('recently')
          ? error
          : `${error}. You can try again, or rollback manually in Vercel.`;
      setRollbackResult({ status: 'failed', error: message });
    }
  } catch (err) {
    setConfirming(false);
    const message = err instanceof Error ? err.message : 'Rollback failed unexpectedly.';
    setRollbackResult({ status: 'failed', error: message });
  }
};

const handleClose = () => {
  setOpen(false);
  setRollbackResult(null);
  triggerRef.current?.focus();
};

const handleRetry = () => {
  setRollbackResult(null);
  handleConfirm();
};
```

#### 2. Update ConfirmationModal description to show result
**File**: `apps/web/src/components/deploy-safety/rollback-button.tsx`
**Changes**: Conditionally render result in the description prop when rollbackResult is set

```tsx
<ConfirmationModal
  open={open}
  onConfirm={rollbackResult ? handleClose : handleConfirm}
  onCancel={confirming ? () => {} : handleClose}
  title={
    rollbackResult?.status === 'success'
      ? 'Rollback complete'
      : rollbackResult?.status === 'failed'
        ? 'Rollback failed'
        : 'Redeploy previous version?'
  }
  description={
    rollbackResult?.status === 'success' ? (
      <div className="space-y-2">
        <div className="flex items-center gap-2 text-status-success">
          <Check className="h-4 w-4" />
          <span className="text-xs font-medium">Previous version is now rebuilding</span>
        </div>
        <p className="text-xs text-content-tertiary">
          Rebuild takes ~2-3 minutes. Now running: {rollbackResult.url}
        </p>
      </div>
    ) : rollbackResult?.status === 'failed' ? (
      <div className="space-y-3">
        <InlineError
          message={rollbackResult.error}
          onRetry={handleRetry}
          compact
          visible
        />
        <a
          href="/settings/integrations"
          className="text-xs text-primary hover:underline inline-flex items-center gap-1"
        >
          Check integrations settings
        </a>
      </div>
    ) : (
      <div className="space-y-2">
        <p className="text-xs text-content-secondary">
          <span className="font-medium">Current:</span> {currentLabel}
        </p>
        <p className="text-xs text-content-secondary">
          <span className="font-medium">Rolling back to:</span> {targetLabel}
        </p>
        <p className="text-xs text-content-tertiary mt-3">
          This promotes the previous deployment. Your current code is not deleted — you can redeploy it by pushing to main.
        </p>
        <p className="text-xs text-content-tertiary">Rebuild takes ~2-3 minutes.</p>
      </div>
    )
  }
  confirmLabel={rollbackResult ? 'Done' : 'Redeploy Previous Version'}
  confirmingLabel="Rolling back..."
  confirming={confirming}
  variant="warning"
  confirmIcon={rollbackResult?.status === 'success' ? Check : RotateCcw}
  subtext={null}
/>
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `rollbackResult` set to success after API returns `{ success: true }`
- `rollbackResult` set to failed after API returns `{ success: false }`
- `handleClose` resets `rollbackResult` to null and closes modal
- `handleRetry` clears result and re-invokes `handleConfirm`
- `onRollbackComplete` callback fires only on success

#### Manual Verification:
- Click rollback → see confirmation with current/target deployment info
- Confirm → see "Rolling back..." spinner (existing ConfirmationModal behavior)
- On success → modal title changes to "Rollback complete", shows green check + URL
- On failure → modal title changes to "Rollback failed", shows InlineError with retry + integrations link
- User explicitly clicks "Done" or "Close" to dismiss — no auto-close
- Cannot trigger second rollback while one is in progress (confirming=true disables button)

### Success Criteria:

#### Automated Verification:
- [ ] Type checking passes
- [ ] No lint errors
- [ ] Component renders all result states without crashes

#### Manual Verification:
- [ ] Confirmation dialog prevents accidental triggers
- [ ] "Rolling back..." spinner shows immediately after confirm
- [ ] Success shows green check + deployment URL + "Done" button
- [ ] Failure shows InlineError with retry and integrations link
- [ ] User must explicitly dismiss the modal (no auto-close)
- [ ] Cannot trigger second rollback while one is in progress

---

## Phase 4: Deploy Safety — Partial Degradation Indicators

### Overview
Add per-data-source health indicators to the deploy safety dashboard. When any of the 7 parallel API calls fails or returns stale data, show that specific section's status rather than hiding the failure.

### Implementation:

#### 1. Track per-source error state from Promise.allSettled
**File**: `apps/web/src/app/(dashboard)/dashboard/deploy-safety/page.tsx`
**Changes**: Extract error/staleness metadata from results and expose to UI

```typescript
// Add to the usePoll return type
type SourceStatus = 'ok' | 'stale' | 'failed';
interface SourceHealth {
  analytics: SourceStatus;
  businessHours: SourceStatus;
  freeze: SourceStatus;
  timezone: SourceStatus;
  ci: SourceStatus;
  deploy: SourceStatus;
  config: SourceStatus;
}

// Inside the usePoll callback, after Promise.allSettled:
const sourceHealth: SourceHealth = {
  analytics: results[0].status === 'fulfilled' ? 'ok' : 'failed',
  businessHours: results[1].status === 'fulfilled' ? 'ok' : 'failed',
  freeze: results[2].status === 'fulfilled' ? 'ok' : 'failed',
  timezone: results[3].status === 'fulfilled' ? 'ok' : 'failed',
  ci: results[4].status === 'fulfilled'
    ? (ciData.errorType === 'fetch_failed' ? 'stale' : 'ok')
    : 'failed',
  deploy: results[5].status === 'fulfilled'
    ? (deployData.errorType === 'fetch_failed' ? 'stale' : 'ok')
    : 'failed',
  config: results[6].status === 'fulfilled' ? 'ok' : 'failed',
};

return {
  // ... existing return fields
  sourceHealth,
};
```

#### 2. Create a DataSourceIndicator sub-component
**File**: `apps/web/src/app/(dashboard)/dashboard/deploy-safety/page.tsx` (or extract to a local component)
**Changes**: Small indicator showing source health per card

```tsx
function DataSourceIndicator({
  status,
  label,
  onRetry,
}: {
  status: SourceStatus;
  label: string;
  onRetry?: () => void;
}) {
  if (status === 'ok') return null;
  const message = status === 'stale' ? `${label} data may be stale` : `${label} unavailable`;
  return (
    <div className="flex items-center gap-1.5 text-xs mt-2" role="status" aria-live="polite">
      <StatusPulse
        status={status === 'stale' ? 'warning' : 'critical'}
        size="sm"
      />
      <span className="text-content-secondary">
        {message}
      </span>
      {onRetry && (
        <button
          onClick={onRetry}
          className="text-xs text-primary hover:underline ml-1"
          aria-label={`Retry loading ${label} data`}
        >
          Retry
        </button>
      )}
    </div>
  );
}
```

#### 3. Add indicators to relevant dashboard cards
**File**: `apps/web/src/app/(dashboard)/dashboard/deploy-safety/page.tsx`
**Changes**: Add `DataSourceIndicator` to each card that depends on a specific data source

```tsx
{/* Example: CI Status card */}
<DataSourceIndicator
  status={pollData?.sourceHealth.ci ?? 'ok'}
  label="CI"
  onRetry={refresh}
/>

{/* Deploy status card */}
<DataSourceIndicator
  status={pollData?.sourceHealth.deploy ?? 'ok'}
  label="Deploy"
  onRetry={refresh}
/>

{/* Analytics section */}
<DataSourceIndicator
  status={pollData?.sourceHealth.analytics ?? 'ok'}
  label="Analytics"
  onRetry={refresh}
/>
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `DataSourceIndicator` renders nothing when status is 'ok'
- `DataSourceIndicator` shows warning text for 'stale'
- `DataSourceIndicator` shows critical text for 'failed'
- Retry button calls `onRetry`
- Component has `role="status"` and `aria-live="polite"`
- Retry button has `aria-label` with the data source label

#### Manual Verification:
- Block one API endpoint → see that card shows degradation indicator
- Other cards remain unaffected
- Click retry → triggers refresh for all data
- Screen reader announces status changes

### Success Criteria:

#### Automated Verification:
- [ ] Type checking passes
- [ ] New component has no lint errors
- [ ] StatusPulse import resolves

#### Manual Verification:
- [ ] Working API: no indicators visible (clean state)
- [ ] Failed endpoint: affected card shows "unavailable" with retry
- [ ] Stale data (errorType === 'fetch_failed'): shows "data may be stale"
- [ ] Indicators don't disrupt card layout

---

## Phase 5: Rule Test — Specific 403 Permission Error

### Overview
Replace the generic `showErrorToast(e)` for 403 errors in `executeTest()` with a specific permission message that tells the user which permission they need and how to get it.

### Implementation:

#### 1. Enhance 403 error handling in executeTest
**File**: `apps/web/src/app/(dashboard)/rules/[id]/page.tsx`
**Changes**: Replace generic toast with specific permission error in test result display

```typescript
import { formatError } from '@/lib/format-error';

const executeTest = async () => {
  setTestRunning(true);
  setShowTestConfirm(false);
  setTestResult({ message: 'Running test...', loading: true });
  try {
    const result = await apiClient.testRule(ruleId) as {
      message: string;
      steps?: { label: string; status: string; detail?: string }[];
      success?: boolean;
    };
    setTestResult(result);
  } catch (e) {
    if (e instanceof ApiError && e.status === 403) {
      // formatError() extracts role info from the API response (e.g. "admin role required")
      // and provides a description with action guidance
      const formatted = formatError(e);
      setTestResult({
        message: formatted.message,
        success: false,
        steps: [{
          label: 'Permission check',
          status: 'failed',
          detail: formatted.description || 'Contact your team admin for access.',
        }],
      });
    } else {
      setTestResult({ message: (e as Error).message, success: false });
    }
  } finally {
    setTestRunning(false);
  }
};
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- 403 error → `testResult` contains permission-specific message and step
- Non-403 error → `testResult` contains generic error message
- `formatError` is called for 403 path (returns `{ message, description }`)
- When API response contains role info (e.g. "requires the admin role"), it's extracted and shown

#### Manual Verification:
- Trigger 403 on rule test → see "Permission check failed" step with explanation
- No generic "something went wrong" toast for 403s
- Non-permission errors still show correctly

### Success Criteria:

#### Automated Verification:
- [ ] Type checking passes
- [ ] `formatError` import from `@/lib/format-error` exists
- [ ] No lint errors

#### Manual Verification:
- [ ] 403 shows inline permission error (not toast)
- [ ] Error includes actionable guidance (who to contact)
- [ ] Test result panel displays the error steps correctly
- [ ] Other error codes still show generic message

---

## Phase 6: PR Health Thresholds — Itemized Partial Failure

### Overview
Replace "Some thresholds saved" with a detailed breakdown showing which thresholds succeeded and which failed, allowing the user to retry only the failed ones.

### Implementation:

#### 1. Track per-item save results
**File**: `apps/web/src/app/(dashboard)/dashboard/pr-health/settings/page.tsx`
**Changes**: Build a results array during sequential saves, show itemized feedback

```typescript
interface SaveResult {
  name: string;
  ruleId: string;
  threshold: number;
  status: 'saved' | 'failed';
  error?: string;
}

// Track which rules failed to save (persists after toast dismisses)
const [failedRuleIds, setFailedRuleIds] = useState<Set<string>>(new Set());

const handleSave = async () => {
  setSaving(true);
  setFailedRuleIds(new Set());
  const toSave = ruleStates.filter(
    (r) => r.status === 'live' && r.ruleId && r.threshold !== null && r.threshold !== r.defaultThreshold,
  );
  const results: SaveResult[] = [];

  for (const rule of toSave) {
    try {
      await apiClient.updateRuleThreshold(rule.ruleId!, rule.threshold!);
      results.push({ name: rule.name, ruleId: rule.ruleId!, threshold: rule.threshold!, status: 'saved' });
    } catch (e) {
      results.push({
        name: rule.name,
        ruleId: rule.ruleId!,
        threshold: rule.threshold!,
        status: 'failed',
        error: (e as Error).message,
      });
    }
  }

  const failed = results.filter((r) => r.status === 'failed');
  const saved = results.filter((r) => r.status === 'saved');

  if (failed.length === 0) {
    toast.success('All thresholds saved');
    setHasChanges(false);
  } else if (saved.length === 0) {
    showErrorToast(new Error('Failed to save thresholds'), { onRetry: handleSave });
  } else {
    // Partial failure — show itemized toast with capped name list
    const MAX_NAMES = 3;
    const failedNames = failed.map((f) => f.name);
    const nameDisplay = failedNames.length <= MAX_NAMES
      ? failedNames.join(', ')
      : `${failedNames.slice(0, MAX_NAMES).join(', ')} and ${failedNames.length - MAX_NAMES} more`;

    // Mark failed rows so visual indicator persists after toast dismisses
    setFailedRuleIds(new Set(failed.map((f) => f.ruleId)));

    toast.warning('Some thresholds failed to save', {
      duration: 15_000,
      description: `${saved.length} saved, ${failed.length} failed: ${nameDisplay}`,
      action: {
        label: 'Retry failed',
        onClick: () => retryFailed(failed),
      },
    });
    // Reload to show current server state
    try { await loadSettings(); } catch (e) { console.error('Failed to reload settings:', e); }
    setHasChanges(false);
  }
  setSaving(false);
};

const retryFailed = async (failed: SaveResult[]) => {
  setSaving(true);
  let allFixed = true;
  for (const item of failed) {
    try {
      await apiClient.updateRuleThreshold(item.ruleId, item.threshold);
    } catch (e) {
      console.error(`Threshold retry failed for ${item.name}:`, e);
      allFixed = false;
    }
  }
  if (allFixed) {
    toast.success('All thresholds saved');
    setFailedRuleIds(new Set());
  } else {
    toast.error('Some thresholds still failed. Try again later.');
  }
  try { await loadSettings(); } catch (e) { console.error('Failed to reload settings:', e); }
  setSaving(false);
  setHasChanges(false);
};
```

#### 3. Add visual indicator on failed threshold rows
**File**: `apps/web/src/app/(dashboard)/dashboard/pr-health/settings/page.tsx`
**Changes**: In the threshold row rendering, show a warning badge when ruleId is in `failedRuleIds`

```tsx
{/* In the threshold row rendering, add after the threshold input/slider */}
{failedRuleIds.has(rule.ruleId!) && (
  <span className="text-xs text-warning flex items-center gap-1">
    <StatusPulse status="warning" size="sm" />
    Unsaved
  </span>
)}
```

This persists after the 15s toast dismisses, so users who navigate away and return can still see which thresholds need attention. The indicator clears when:
- A successful retry saves the threshold (`setFailedRuleIds(new Set())`)
- The user modifies and re-saves successfully

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- All succeed → `toast.success('All thresholds saved')`, `failedRuleIds` is empty
- All fail → `showErrorToast` with retry, `failedRuleIds` is empty (no partial indicator needed)
- Partial failure → `toast.warning` with item names, `failedRuleIds` contains failed IDs
- `retryFailed` clears `failedRuleIds` on full success
- `failedRuleIds` is cleared at start of each save attempt

#### Manual Verification:
- Save with all succeeding → simple success toast, no warning badges
- Force one to fail → warning toast lists the failed threshold name + row shows "Unsaved" badge
- Wait for toast to dismiss → "Unsaved" badge persists on affected rows
- Click "Retry failed" → on success, badges clear
- Start a new save → all previous badges clear

### Success Criteria:

#### Automated Verification:
- [ ] Type checking passes
- [ ] No lint errors (note: sequential await in loop is intentional here — preserves existing behavior)

#### Manual Verification:
- [ ] Full success: clean "All thresholds saved" toast, no badges
- [ ] Partial failure: lists failed threshold names in toast description
- [ ] After toast dismisses: "Unsaved" badge persists on failed rows
- [ ] "Retry failed" button only retries the failed items
- [ ] Successful retry clears badges
- [ ] Settings reload after partial failure shows true server state

---

## Phase 7: Scheduler Retry — Fix Stuck Spinner

### Overview
Fix `handleRetryScheduler` to always reset `retryingScheduler` state (use `.finally()`), and add success/failure visual states to the button.

### Implementation:

#### 1. Fix state reset and add transient success/failure feedback
**File**: `apps/web/src/app/(dashboard)/rules/[id]/page.tsx`
**Changes**: Ensure spinner resets in all paths, add brief success confirmation

```typescript
const [retryingScheduler, setRetryingScheduler] = useState(false);
const [retryResult, setRetryResult] = useState<'idle' | 'success' | 'failed'>('idle');
const retryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

// Cleanup on unmount
useEffect(() => {
  return () => {
    if (retryTimerRef.current) clearTimeout(retryTimerRef.current);
  };
}, []);

const handleRetryScheduler = async () => {
  if (!rule) return;
  setRetryingScheduler(true);
  setRetryResult('idle');
  if (retryTimerRef.current) clearTimeout(retryTimerRef.current);
  try {
    await apiClient.retryScheduler(rule.id);
    setRetryResult('success');
    loadRule();
    retryTimerRef.current = setTimeout(() => setRetryResult('idle'), 2000);
  } catch (e) {
    setRetryResult('failed');
    console.error('Scheduler retry failed:', e);
    toast.error('Retry failed. Try again or check your rule configuration.');
    retryTimerRef.current = setTimeout(() => setRetryResult('idle'), 3000);
  } finally {
    setRetryingScheduler(false);
  }
};
```

#### 2. Update button render to show result state
**File**: `apps/web/src/app/(dashboard)/rules/[id]/page.tsx`
**Changes**: Render button text/icon based on `retryResult`

```tsx
<Button
  onClick={handleRetryScheduler}
  disabled={retryingScheduler}
  size="sm"
  variant={retryResult === 'failed' ? 'danger' : retryResult === 'success' ? 'success' : 'secondary'}
>
  {retryingScheduler && <Loader2 className="h-3 w-3 animate-spin mr-1.5" />}
  {retryResult === 'success' && <Check className="h-3 w-3 mr-1.5" />}
  {retryResult === 'failed' && <X className="h-3 w-3 mr-1.5" />}
  {retryingScheduler ? 'Retrying...' : retryResult === 'success' ? 'Retried' : retryResult === 'failed' ? 'Failed' : 'Retry'}
</Button>
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `retryingScheduler` is always reset to false (success and failure paths)
- `retryResult` transitions: idle → success → idle (after 2s) on success
- `retryResult` transitions: idle → failed → idle (after 3s) on failure

#### Manual Verification:
- Click retry → spinner shows → success shows checkmark for 2s → reverts
- Force failure → spinner shows → "Failed" state for 3s → reverts
- Spinner NEVER gets stuck

### Success Criteria:

#### Automated Verification:
- [ ] Type checking passes
- [ ] `.finally()` ensures state reset
- [ ] No lint errors

#### Manual Verification:
- [ ] Spinner shows during retry
- [ ] Success: green checkmark + "Retried" text for 2s
- [ ] Failure: red "Failed" text for 3s + error toast
- [ ] Button returns to normal state after timeout
- [ ] Cannot click during retry (disabled)

---

## Phase 8: Policy Edit — Stale DryRun Warning

### Overview
Instead of clearing `dryRunResults` after save, keep them visible but mark as stale with a warning banner and a re-simulate CTA.

### Implementation:

#### 1. Replace null-clear with stale flag
**File**: `apps/web/src/app/(dashboard)/policies/[id]/page.tsx`
**Changes**: Add `dryRunStale` state, set it on save instead of clearing results

```typescript
const [dryRunStale, setDryRunStale] = useState(false);

const performSaveEdit = async () => {
  if (!policy) return;
  setSaving(true);
  try {
    await apiClient.updatePolicy(policy.id, {
      enforcementLevel: editEnforcement,
      conditions: {
        logic: editLogic,
        conditions: editConditions
          .filter((c) => c.provider && c.check && c.operator)
          .map((c) => ({
            provider: c.provider, check: c.check, operator: c.operator,
            ...(c.value ? { value: isNaN(Number(c.value)) ? c.value : Number(c.value) } : {}),
          })),
        dataUnavailableBehavior: editDataUnavailableBehavior,
      },
      repos: editRepos,
      message: editMessage || undefined,
    });
    const fresh = await apiClient.getPolicy(id);
    setPolicy(fresh as PolicyDetail);
    setLastModified(fresh.updatedAt);
    setEditing(false);
    setShowDiff(false);
    // Mark dry run results as stale instead of clearing
    if (dryRunResults) {
      setDryRunStale(true);
    }
    toast.success('Policy updated. Simulate again to verify your changes.', {
      duration: 8000,
      action: { label: 'Simulate', onClick: () => handleDryRun() },
    });
  } catch (e) {
    showErrorToast(e);
  } finally {
    setSaving(false);
  }
};

// Reset stale flag when new dry run completes
const handleDryRun = async () => {
  // ... existing dry run logic
  setDryRunStale(false);
  // ... rest of function
};
```

#### 2. Show stale banner above dry run results
**File**: `apps/web/src/app/(dashboard)/policies/[id]/page.tsx`
**Changes**: Render amber warning banner when `dryRunStale` is true

```tsx
{dryRunResults && (
  <div className="space-y-3">
    {dryRunStale && (
      <div
        className="flex items-center gap-2 rounded-lg border border-amber-500/20 bg-amber-500/5 px-3 py-2 text-sm"
        role="status"
        aria-live="polite"
      >
        <AlertTriangle className="h-4 w-4 text-amber-500 shrink-0" aria-hidden="true" />
        <span className="text-amber-200/80">
          Policy was updated since this simulation ran. Results may not reflect current conditions.
        </span>
        <button
          onClick={handleDryRun}
          className="ml-auto text-xs font-medium text-primary hover:underline shrink-0"
          aria-label="Re-run simulation with updated policy"
        >
          Re-simulate
        </button>
      </div>
    )}
    {/* existing dry run results rendering */}
  </div>
)}
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `performSaveEdit` sets `dryRunStale = true` when `dryRunResults` exists
- `performSaveEdit` does not set stale when no prior dry run
- `handleDryRun` resets `dryRunStale = false`

#### Manual Verification:
- Run simulation → edit policy → save → results show with amber "stale" banner
- Click "Re-simulate" → banner disappears, fresh results show
- Save without prior dry run → no banner appears

### Success Criteria:

#### Automated Verification:
- [ ] Type checking passes
- [ ] No lint errors
- [ ] `dryRunResults` is never set to null on save

#### Manual Verification:
- [ ] Stale banner appears only when results exist at time of save
- [ ] Banner has amber styling (not red — it's a warning, not error)
- [ ] "Re-simulate" button triggers dry run
- [ ] After re-simulation, banner disappears
- [ ] Toast still shows with Simulate action button

---

## Phase 9: Account Deletion — SPA Navigation

### Overview
Replace all 6 `window.location.href` instances with Next.js `router.push()` to prevent full-page reloads and maintain SPA state through the deletion flow.

### Implementation:

#### 1. Replace window.location.href with router.push (5 of 6 instances)
**File**: `apps/web/src/app/account/confirm-deletion/content.tsx`
**Changes**: Import and use `useRouter`, replace navigation calls — EXCEPT the sign-out route

```typescript
import { useRouter } from 'next/navigation';

// Inside component:
const router = useRouter();
```

**Specific replacements** (5 of 6 instances):
- Line 106: `window.location.href = '/settings?tab=danger'` → `router.push('/settings?tab=danger')`
- Line 123: `window.location.href = '/settings?tab=billing'` → `router.push('/settings?tab=billing')`
- Line 155: `window.location.href = '/settings?tab=danger'` → `router.push('/settings?tab=danger')`
- Line 175: `window.location.href = '/settings?tab=danger'` → `router.push('/settings?tab=danger')`
- Line 189: `window.location.href = '/settings?tab=danger'` → `router.push('/settings?tab=danger')`

**KEEP as window.location.href** (1 instance):
- Line 158: `window.location.href = '/api/auth/signout'` — This hits an API route that clears server-side session cookies via full HTTP request/response cycle. `router.push()` performs client-side navigation which would NOT trigger the API route handler. This MUST remain as a full page navigation.

#### 2. Add transition animation between states
**File**: `apps/web/src/app/account/confirm-deletion/content.tsx`
**Changes**: Wrap state-based content in AnimatePresence with fade transition (not directional slide — since navigation goes both forward and backward to settings, directional animation would be semantically incorrect)

```tsx
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';

// Inside component:
const shouldReduceMotion = useReducedMotion();

// Wrap the state-machine content:
<AnimatePresence mode="wait">
  <motion.div
    key={state.status}
    initial={shouldReduceMotion ? false : { opacity: 0, y: 4 }}
    animate={{ opacity: 1, y: 0 }}
    exit={shouldReduceMotion ? undefined : { opacity: 0, y: -4 }}
    transition={{ duration: shouldReduceMotion ? 0 : 0.2, ease: [0.4, 0, 0.2, 1] }}
  >
    {/* existing state-based content */}
  </motion.div>
</AnimatePresence>
```

**Design note**: Uses vertical fade (y: 4px) instead of horizontal slide. This is semantically neutral — it doesn't imply forward/backward direction, which is important because the flow has both forward transitions (confirming → success) and "back" transitions (expired → go to settings). Respects `prefers-reduced-motion` via `useReducedMotion()` hook.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- Only 1 `window.location.href` remains in file (the `/api/auth/signout` route)
- `router.push` is called with correct paths for the 5 replaced instances
- AnimatePresence wraps state transitions
- `useReducedMotion` disables animation when preference is set

#### Manual Verification:
- Navigate through deletion flow → no full-page flashes (except sign-out)
- Each state transition fades smoothly (200ms)
- Sign out still works (clears session properly via full page navigation)
- Back button works correctly (SPA history)

### Success Criteria:

#### Automated Verification:
- [ ] Type checking passes
- [ ] No lint errors
- [ ] Exactly 1 `window.location.href` remains (the sign-out API route)
- [ ] `useReducedMotion` is imported and used

#### Manual Verification:
- [ ] No full-page reload between non-signout steps
- [ ] Smooth fade transition between states (200ms vertical)
- [ ] Sign out still clears auth state (full page reload to API route)
- [ ] Browser back button doesn't break flow
- [ ] Expired/invalid token states still display correctly
- [ ] With `prefers-reduced-motion: reduce` → no animation, instant transitions

---

## Testing Strategy

Tests are integrated into each phase above (TDD approach). Summary:

| Phase | Test Type | Focus |
|-------|-----------|-------|
| 2 | Unit | Toggle error state, shake timing, error clear |
| 3 | Unit | Phase transitions, auto-reset timer, callback |
| 4 | Unit | DataSourceIndicator rendering per status |
| 5 | Unit | 403 mapping, test result structure |
| 6 | Unit | Partial save detection, retry logic |
| 7 | Unit | State reset in finally, timeout cleanup |
| 8 | Unit | Stale flag set/clear logic |
| 9 | Unit | No window.location.href, router calls |

Use the `manage-tests` skill when implementing to generate full test specs.

## Performance Considerations

- **No new network requests** — all fixes use existing API responses or state
- **CSS animations over JS** — shake uses CSS keyframes, not JS animation frames
- **Framer Motion layout** — only account deletion adds AnimatePresence (already used elsewhere in the app)
- **Toast duration** — partial failure toasts use 15s duration with retry action button (long enough to read and act, not permanent)
- **Polling unchanged** — deploy safety still polls at 60s, just exposes existing error state

## Quality Rules Compliance (REQUIRED)

| Rule | Relevant? | How Satisfied |
|------|-----------|---------------|
| QR-001: No sequential loop updates | Yes | Phase 6 preserves existing sequential pattern for threshold saves (intentional — order matters for partial failure tracking). No new loops introduced |
| QR-002: All queries must have limits | No | No new queries |
| QR-003: No raw parseInt | No | No parseInt usage |
| QR-004: JSONB typed access | No | No JSONB changes |
| QR-005: Rate limiting fail closed | No | No rate limiting changes |
| QR-006: Dedup/idempotency TTL | No | No dedup changes |
| QR-007: Token validation | No | No token changes |
| QR-008: Public endpoint rate limits | No | No public endpoints |
| QR-009: Fire-and-forget logging | No | No fire-and-forget patterns added |
| QR-010: Loops with timeouts | Yes | Phase 2 timers use refs + useEffect cleanup. Phase 7 timers use refs + useEffect cleanup. Phase 3 has no timers (user dismisses explicitly). All timers are cleaned up on unmount |
| QR-011: DB commit before side-effects | No | No DB commits |
| QR-012: No hardcoded string enums | Yes | Permission names extracted from API error response, not hardcoded |
| QR-013: Centralized config | No | No config/env access |
| QR-014: No conflated states | Yes | Phase 3 uses explicit discriminated union for `rollbackResult` state (`{status:'success'} | {status:'failed'} | null`). Phase 7 uses explicit `retryResult` literal union (`'idle' | 'success' | 'failed'`) |
| QR-015: Bulk-load before loop | No | No new data loading in loops |

## ESLint Rules Compliance (REQUIRED)

| ESLint Rule | Maps To | Impact |
|-------------|---------|--------|
| `tinyops/no-parseint-without-validation` | QR-003 | N/A — no parseInt |
| `tinyops/no-unbounded-query` | QR-002 | N/A — no DB queries |
| `tinyops/no-await-in-loop` | QR-001/015 | Phase 6 has sequential awaits in loop (existing pattern, not new). If lint fails, add `// eslint-disable-next-line tinyops/no-await-in-loop -- intentional sequential save for partial-failure tracking` |
| `tinyops/no-new-map-without-bounded` | QR-005/010 | N/A — no Maps |
| `no-restricted-syntax` (process.env) | QR-013 | N/A — no env access |
| `no-restricted-syntax` (empty catch) | QR-009 | All catch blocks now log errors (Phase 6 `loadSettings` catch logs, `retryFailed` catch logs per-item). No empty catches remain |

## Changelog

**Include entry:** Yes
**Reason:** User-facing improvement to mutation feedback across multiple core workflows — users will notice improved error handling and progress indicators
**Category:** improvement
**Draft title:** "Better feedback for policy changes, rollbacks, and settings"
**Draft summary:** "Actions now show clear success/failure feedback, rollbacks display progress, and partial save failures tell you exactly which items need attention."

## References

- Issue: https://github.com/Okekejr/tinyops/issues/466
- Reviews: `.context/issue-466-reviews.md`
- Quality rules: `docs/context/quality-rules.md`
- InlineError component: `apps/web/src/components/ui/inline-error.tsx`
- Progress component: `apps/web/src/components/ui/progress.tsx`
- Motion utilities: `apps/web/src/components/ui/motion.tsx`
- Error formatting: `apps/web/src/lib/format-error.ts`
- Error codes: `packages/shared/src/constants/error-codes.ts`
- ConfirmationModal: `apps/web/src/components/ui/confirmation-modal.tsx`
- StatusPulse: `apps/web/src/components/ui/status-pulse.tsx`
