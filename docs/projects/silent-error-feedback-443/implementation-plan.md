## AI Context Summary

- **Purpose**: Fix 15 silent error swallowing locations and add proper user feedback across dashboard/settings pages
- **Use When**: Implementing error handling fixes for issue #443
- **Key Components**: formatError, showErrorToast, FullPageError, Toaster config, 10 page/component files
- **Critical Dependencies**: `@/lib/format-error`, `@/lib/error-toast`, `sonner`, `@/components/ui/full-page-error`
- **Common Patterns**: `showErrorToast(err, { onRetry })`, `toast.error('message')`, `FullPageError` with `onRetry`, `toast.success('message')`
- **Related Files**: Deploy Safety settings (reference implementation), PR Health settings handleSave (correct pattern)

# Fix Silent Error Swallowing and Add User Feedback

## Skills To Be Used

- **manage-tests**: Use in Phase 5 to verify error handling behavior in component tests

## Overview

Multiple pages silently catch errors with empty catch blocks or no user feedback, leaving users unaware their actions failed. This fix addresses 15 locations across 10 files, adding proper error toasts, FullPageError states, success confirmations, and a defensive guard in the `formatError` utility. The infrastructure (`showErrorToast`, `FullPageError`, `formatError`) already exists — these are missing callsite connections.

### Error Handling Pattern Convention

This plan establishes a clear rule for which error pattern to use:

- **`showErrorToast(e, { onRetry })`** — Use for non-destructive operations where the error might be an ApiError with useful context (save operations, fetch operations, exports). The structured error provides status codes, rate limit info, recovery URLs, and request IDs.
- **`toast.error('explicit message')`** — Use for destructive actions (deactivation, deletion) where the user should consciously re-initiate rather than clicking an auto-retry button. Destructive failures get messages, not retry buttons.
- **`FullPageError` with `onRetry`** — Use when an entire page section cannot render due to a load failure. Pass `retrying={loading}` to show spinner on the retry button.

## Current State Analysis

### Key Discoveries:

- `apps/web/src/lib/format-error.ts:151` — `formatError` has no handler for plain strings, falls through to generic "Unexpected error. Try again."
- `apps/web/src/lib/error-toast.ts` — `showErrorToast(error, options?)` already supports `onRetry`, persistent duration, ApiError code handling
- `apps/web/src/components/ui/full-page-error.tsx` — `FullPageError` already exists with retry button, requestId, feedback link
- `apps/web/src/app/(dashboard)/dashboard/deploy-safety/settings/page.tsx:261-269` — Correct handleDeactivate pattern with `toast.error`
- `apps/web/src/app/(dashboard)/dashboard/deploy-safety/settings/page.tsx:217-218` — Correct handleSave pattern with `showErrorToast(err, { onRetry })`
- `apps/web/src/app/(dashboard)/dashboard/pr-health/settings/page.tsx:104-128` — Correct handleSave with `toast.success` + `showErrorToast` + partial-save warning
- `apps/web/src/app/(dashboard)/dashboard/cost-guard/settings/page.tsx:93-94` — Correct loadSettings pattern with `setError(formatErrorForUser(e))` + `FullPageError`
- Toaster config at `apps/web/src/app/(dashboard)/layout.tsx:67-79` — Sonner, dark theme, bottom-right, 4s duration

### Reference Patterns (already correct in codebase):

| Pattern | Reference File | Line |
|---------|---------------|------|
| Save failure toast with retry | deploy-safety/settings | 217-218 |
| Deactivate failure toast | deploy-safety/settings | 266 |
| Load failure → FullPageError | cost-guard/settings | 93-94, 152-162 |
| Success toast after save | pr-health/settings | 112 |
| Partial-save warning | pr-health/settings | 114-118 |

## What We're NOT Doing

- Adding offline/connection-loss detection (separate feature scope)
- Adding "Last saved" timestamps to settings pages (separate enhancement)
- Redesigning the toast component itself (Sonner is sufficient)
- Adding shake animations or GSAP effects (polish iteration, not bug fix)
- Adding confirmation modals before deactivation (UX enhancement, separate issue)
- Changing widget auto-retry intervals or exponential backoff (over-engineering for this fix)

## Implementation Approach

Fix in dependency order: utility layer first (formatError), then page-level fixes grouped by pattern similarity. Each fix follows the nearest correct reference in the same codebase.

---

## Phase 1: Fix `formatError` String Handling (Foundation)

### Overview
Add defensive string guard to `formatError` so that `showErrorToast('message')` passes through the intended message instead of falling to the generic fallback. This unblocks all subsequent fixes that pass strings.

### Implementation:

#### 1. Add string handling to `formatError`
**File**: `apps/web/src/lib/format-error.ts`
**Changes**: Add `typeof error === 'string'` check before the final fallback

```typescript
// Add BEFORE the final return { message: 'Unexpected error. Try again.' }
// Only surface user-safe strings (cap at 200 chars to prevent internal message leakage)
if (typeof error === 'string') {
  return { message: error.length > 200 ? error.slice(0, 200) + '…' : error };
}
```

Also add string handling to `formatErrorForUser` (defense-in-depth — `formatErrorForUser` delegates to `formatError().message` so this is redundant but prevents future refactoring regressions):
```typescript
// Add at the top of formatErrorForUser, before the instanceof checks
if (typeof error === 'string') {
  return error.length > 200 ? error.slice(0, 200) + '…' : error;
}
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `formatError('custom message')` returns `{ message: 'custom message' }`
- `formatErrorForUser('custom message')` returns `'custom message'`
- Existing Error/ApiError/TypeError paths unchanged (regression check)

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/web tsc --noEmit` passes
- [ ] `pnpm --filter @tinyops/web lint` passes

#### Manual Verification:
- [ ] Calling `showErrorToast('Failed to undo preference change')` shows "Failed to undo preference change" in the toast (not "Unexpected error")

---

## Phase 2: Fix Cost Guard Settings (P0 — Financial Impact)

### Overview
Fix silent `handleSave` and `handleDeactivate` failures. Add success toast on save. Add partial-save handling (matching PR Health's `savedCount` pattern) since Cost Guard saves rules sequentially — a mid-loop failure means some rules persisted while others didn't.

### Implementation:

#### 1. Fix `handleSave` — add partial-save handling, error toast, and success toast
**File**: `apps/web/src/app/(dashboard)/dashboard/cost-guard/settings/page.tsx`
**Changes**: Replace empty catch with partial-save pattern (matching PR Health lines 106-128), add success toast, add imports

Add imports (at top with other imports):
```typescript
import { toast } from 'sonner';
import { showErrorToast } from '@/lib/error-toast';
```

Replace the handleSave function (lines 107-121):
```typescript
const handleSave = async () => {
  setSaving(true);
  let savedCount = 0;
  try {
    const rulesToSave = ruleStates.filter(
      (r) => r.status === 'live' && r.ruleId && r.threshold !== null && r.threshold !== r.defaultThreshold
    );
    for (const rule of rulesToSave) {
      await apiClient.updateRuleThreshold(rule.ruleId!, rule.threshold!);
      savedCount++;
    }
    setHasChanges(false);
    toast.success('Cost Guard settings saved', { description: `${savedCount} rule${savedCount !== 1 ? 's' : ''} updated` });
  } catch (e) {
    if (savedCount > 0) {
      toast.warning(`${savedCount} rule(s) saved, but an error occurred. Reloading current values…`);
      try { await loadSettings(); } catch { /* best-effort reload */ }
      setHasChanges(false);
    } else {
      showErrorToast(e, { onRetry: handleSave });
    }
  } finally {
    setSaving(false);
  }
};
```

#### 2. Fix `handleDeactivate` — add error message (no retry button for destructive action)
**File**: `apps/web/src/app/(dashboard)/dashboard/cost-guard/settings/page.tsx`
**Changes**: Add toast.error in catch block (matching deploy-safety pattern). Use plain message, NOT showErrorToast with onRetry — deactivation is destructive, user should consciously re-initiate.

Replace handleDeactivate (lines 130-138):
```typescript
const handleDeactivate = async () => {
  setDeactivating(true);
  try {
    await apiClient.deactivatePack(COST_GUARD_PACK_ID);
    router.push('/dashboard/cost-guard');
  } catch {
    toast.error('Failed to deactivate Cost Guard. Cost Guard is still active and protecting your repos.');
    setDeactivating(false);
  }
};
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- handleSave full success: shows success toast with count, clears hasChanges
- handleSave partial failure (3/5 rules saved): shows warning toast with count, reloads settings, clears hasChanges
- handleSave total failure (0 rules saved): shows error toast with retry, hasChanges remains true
- handleDeactivate failure: shows error toast confirming pack is still active, button re-enables, does NOT redirect

### Success Criteria:

#### Automated Verification:
- [ ] TypeScript compiles without errors
- [ ] Lint passes (no empty catch blocks flagged)

#### Manual Verification:
- [ ] Change a threshold, click Save → see "Cost Guard settings saved — 1 rule updated" toast
- [ ] Change 3 thresholds, save → see "3 rules updated" in description
- [ ] Simulate API failure mid-loop (partial save) → see warning toast "X rule(s) saved, but an error occurred"
- [ ] After partial save, page reloads to show actual persisted values
- [ ] Simulate total API failure → see error toast with Retry button
- [ ] Sticky action bar remains visible during total error (hasChanges stays true)
- [ ] Deactivate failure → see "Cost Guard is still active" message, button re-enables

---

## Phase 3: Fix CSV Export Handlers (P0 — Compliance Data)

### Overview
Fix 4 locations with try/finally-without-catch pattern: 2 export handlers and 2 recheck handlers. Add catch blocks with `showErrorToast` and success toasts on download.

### Implementation:

#### 1. Coverage Gaps Tab — `handleExport`
**File**: `apps/web/src/components/policies/coverage-gaps-tab.tsx`
**Changes**: Add catch block, add success toast, add imports

Add imports:
```typescript
import { toast } from 'sonner';
import { showErrorToast } from '@/lib/error-toast';
```

Replace handleExport (lines 92-107):
```typescript
const handleExport = useCallback(async () => {
  setExporting(true);
  try {
    const { from, to } = getDateRange(timeRange);
    const result = await apiClient.exportEnforcementGaps({ from, to, policyId });
    const blob = new Blob([result.csv], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = result.filename;
    a.click();
    URL.revokeObjectURL(url);
    toast.success('CSV export ready', { description: result.filename });
  } catch (e) {
    showErrorToast(e, { onRetry: handleExport });
  } finally {
    setExporting(false);
  }
}, [timeRange, policyId]);
```

#### 2. Coverage Gaps Tab — `handleRecheck`
**File**: `apps/web/src/components/policies/coverage-gaps-tab.tsx`
**Changes**: Add catch block with toast, add success feedback on completion

Replace handleRecheck (lines 80-90):
```typescript
const handleRecheck = useCallback(async (gapId: string) => {
  if (!data) return;
  setRecheckLoadingId(gapId);
  try {
    const { from, to } = getDateRange(timeRange);
    await apiClient.recheckGap(gapId, { from, to });
    await fetchData(timeRange);
    toast.success('Recheck complete');
  } catch (e) {
    showErrorToast(e);
  } finally {
    setRecheckLoadingId(null);
  }
}, [data, timeRange, fetchData]);
```

Note: The gap disappearing from the list after `fetchData` refresh serves as the primary visual confirmation that it resolved. The toast simply confirms the action completed. We avoid reading `data.gaps.length` after `fetchData` because the closure captures the old `data` reference (React state updates are async and won't reflect in the current execution context).

#### 3. Policies Gaps Page — `handleExport`
**File**: `apps/web/src/app/(dashboard)/policies/gaps/page.tsx`
**Changes**: Add catch block, add success toast, add imports

Add imports:
```typescript
import { toast } from 'sonner';
import { showErrorToast } from '@/lib/error-toast';
```

Replace handleExport (lines 80-95):
```typescript
const handleExport = useCallback(async () => {
  setExporting(true);
  try {
    const { from, to } = getDateRange(timeRange);
    const result = await apiClient.exportEnforcementGaps({ from, to, cause: causeFilter || undefined });
    const blob = new Blob([result.csv], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = result.filename;
    a.click();
    URL.revokeObjectURL(url);
    toast.success('CSV export ready', { description: result.filename });
  } catch (e) {
    showErrorToast(e, { onRetry: handleExport });
  } finally {
    setExporting(false);
  }
}, [timeRange, causeFilter]);
```

#### 4. Policies Gaps Page — `handleRecheck`
**File**: `apps/web/src/app/(dashboard)/policies/gaps/page.tsx`
**Changes**: Add catch block with toast, add success feedback

Replace handleRecheck (lines 69-78):
```typescript
const handleRecheck = useCallback(async (gapId: string) => {
  setRecheckLoadingId(gapId);
  try {
    const { from, to } = getDateRange(timeRange);
    await apiClient.recheckGap(gapId, { from, to });
    await fetchData();
    toast.success('Recheck complete');
  } catch (e) {
    showErrorToast(e);
  } finally {
    setRecheckLoadingId(null);
  }
}, [timeRange, fetchData]);
```

#### 5. Policies Gaps Page — `fetchData` error handling (14th silent error location)
**File**: `apps/web/src/app/(dashboard)/policies/gaps/page.tsx`
**Changes**: Add error state for page-level fetch failure. Currently `setData(null)` in catch leaves a blank page body with no feedback.

Add state:
```typescript
const [fetchError, setFetchError] = useState<string | null>(null);
```

Replace fetchData catch (lines 60-61):
```typescript
} catch (e) {
  setData(null);
  setFetchError(formatErrorForUser(e));
}
```

Clear error on retry (at top of fetchData):
```typescript
setFetchError(null);
```

Add error render (after loading check, before the main data render):
```typescript
if (fetchError && !data) {
  return (
    <FullPageError
      title="Unable to load coverage gaps"
      detail={fetchError}
      onRetry={fetchData}
      retrying={loading}
    />
  );
}
```

Add imports:
```typescript
import { FullPageError } from '@/components/ui/full-page-error';
import { formatErrorForUser } from '@/lib/format-error';
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- Export success: shows "CSV export ready" toast with filename
- Export failure: shows error toast with retry action, toast dismissed on retry click
- Recheck success: shows "Recheck complete" toast (gap disappearing from list serves as primary visual confirmation)
- Recheck failure: shows error toast, clears loading state
- fetchData failure (gaps page): renders FullPageError with retry and retrying prop
- fetchData retry success: clears error, renders data

### Success Criteria:

#### Automated Verification:
- [ ] TypeScript compiles without errors
- [ ] Lint passes (no try/finally-without-catch flagged)

#### Manual Verification:
- [ ] Click Export CSV → file downloads + "CSV export ready" toast with filename
- [ ] Simulate API failure on export → error toast with Retry
- [ ] Click Retry in toast → toast dismisses, export re-attempts
- [ ] Click Recheck on a gap → "Recheck complete" toast, gap disappears from list if resolved
- [ ] Simulate API failure on recheck → error toast, loading spinner stops
- [ ] Policies gaps page: simulate fetchData failure → FullPageError with "Unable to load coverage gaps" and Retry button with spinner

---

## Phase 4: Fix PR Health Settings (P1 — Broken Product Perception)

### Overview
Fix two issues: (1) loadSettings silently transitions to empty state on failure, (2) handleDeactivate silently resets. Add error state + FullPageError for load failures (matching cost-guard), add toast for deactivate failure (matching deploy-safety).

### Implementation:

#### 1. Add error state for `loadSettings`
**File**: `apps/web/src/app/(dashboard)/dashboard/pr-health/settings/page.tsx`
**Changes**: Add error state variable, set it in catch, render FullPageError

Add import (if not already present):
```typescript
import { FullPageError } from '@/components/ui/full-page-error';
import { formatErrorForUser } from '@/lib/format-error';
```

Add state:
```typescript
const [loadError, setLoadError] = useState<string | null>(null);
const [errorKey, setErrorKey] = useState(0);
```

Replace the loadSettings catch block (lines 90-92):
```typescript
} catch (e) {
  setLoadError(formatErrorForUser(e));
  setErrorKey((k) => k + 1);
}
```

Clear error on retry (at top of loadSettings):
```typescript
const loadSettings = async () => {
  setLoading(true);
  setLoadError(null);
  // ... rest of try block
```

Add FullPageError render (after the loading skeleton check, before the main return). Use `errorKey` (monotonically increasing counter) as the React key to force remount on every retry failure — this ensures screen reader focus returns to the heading even when the same error message recurs:
```typescript
if (loadError) {
  return (
    <PageTransition>
      <FullPageError
        key={errorKey}
        title="Unable to load PR Health settings"
        detail="Your rules continue running with their last saved configuration. This page couldn't load the settings editor."
        onRetry={loadSettings}
        retrying={loading}
      />
    </PageTransition>
  );
}
```

#### 2. Fix `handleDeactivate` — add error message (no retry button for destructive action)
**File**: `apps/web/src/app/(dashboard)/dashboard/pr-health/settings/page.tsx`
**Changes**: Add toast.error in catch (matching deploy-safety line 266). Use plain message — deactivation is destructive, user should consciously re-initiate.

Replace handleDeactivate catch (lines 143-145):
```typescript
} catch {
  toast.error('Failed to deactivate PR Health. Your rules are still active.');
  setDeactivating(false);
}
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- loadSettings failure: sets loadError, renders FullPageError with reassuring detail
- loadSettings retry: clears error, shows loading via `retrying` prop, re-fetches
- handleDeactivate failure: shows toast.error confirming pack is still active, re-enables button

### Success Criteria:

#### Automated Verification:
- [ ] TypeScript compiles without errors
- [ ] Lint passes

#### Manual Verification:
- [ ] Simulate API failure on page load → see FullPageError with "Unable to load PR Health settings" and reassuring message "Your rules continue running..."
- [ ] Click Retry → Retry button shows spinner (retrying prop), page re-attempts load
- [ ] On successful load after retry → settings render normally
- [ ] Deactivate failure → toast says "Failed to deactivate PR Health. Your rules are still active." — no retry button in toast
- [ ] User must consciously click Deactivate again (not auto-retry from toast)

---

## Phase 5: Fix Integration Health Widget (P1 — Dashboard Lies by Omission)

### Overview
When the API fails, the widget currently returns `null` (indistinguishable from "no integrations"). Replace with a compact error state card that indicates status is unavailable, with click-to-retry. Also handle the stale-data scenario (successful initial load, then refresh fails).

### Implementation:

#### 1. Add error state and compact error card with click-to-retry
**File**: `apps/web/src/components/dashboard/integration-health-widget.tsx`
**Changes**: Track error state, render minimal error card with onClick retry instead of null on failure, add stale indicator when data exists but refresh failed

Add imports (add `useCallback` to React import alongside existing `useState, useEffect`):
```typescript
import { useCallback, useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
```

Add state:
```typescript
const [error, setError] = useState(false);
```

Extract fetch into a named function for retry:
```typescript
const fetchData = useCallback(() => {
  apiClient.getIntegrationHealthOverview()
    .then((result) => { setData(result); setError(false); })
    .catch((err) => {
      console.error('IntegrationHealthWidget refresh failed', err);
      setError(true);
    });
}, []);
```

Use `fetchData` in the useEffect and event listener.

Replace the early-return logic (with keyboard accessibility — `role="button"`, `tabIndex`, `onKeyDown`):
```typescript
if (error && !data) {
  return (
    <Card
      variant="interactive"
      padding="none"
      className="p-4 cursor-pointer border-warning/20"
      onClick={fetchData}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') fetchData(); }}
      aria-label="Retry loading integration health"
    >
      <div className="flex items-center gap-3">
        <StatusPulse status="inactive" size="sm" />
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2">
            <Activity className="h-3.5 w-3.5 text-content-tertiary" />
            <span className="text-xs font-medium text-content-primary">Integrations</span>
          </div>
          <p className="text-2xs text-content-tertiary mt-0.5">Integration health unavailable — click to retry</p>
        </div>
        <RefreshCw className="h-3.5 w-3.5 text-content-tertiary" />
      </div>
    </Card>
  );
}

if (!data || data.integrations.length === 0) return null;
```

In the normal render path, add a subtle stale indicator when `error && data` (refresh failed but we have old data):
```typescript
{error && data && (
  <span className="text-[10px] text-warning ml-auto">refresh failed</span>
)}
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- API failure (no prior data): renders error card with "Integration health unavailable" text and retry affordance
- Click on error card: re-triggers fetch
- API success after previous failure: clears error, renders normal widget
- Refresh failure with existing data: shows normal widget + "refresh failed" indicator
- No data and no error: returns null (first load / loading state)

### Success Criteria:

#### Automated Verification:
- [ ] TypeScript compiles without errors
- [ ] Lint passes

#### Manual Verification:
- [ ] Simulate API failure (no prior data) → widget shows "Integration health unavailable — click to retry" card with warning border
- [ ] Click on error card → triggers refetch
- [ ] When API recovers → widget shows normal integration health data
- [ ] Simulate refresh failure after successful initial load → widget shows data + subtle "refresh failed" text

---

## Phase 6: Fix Report Page (P1 — Dead-End UX)

### Overview
Replace the minimal "Unable to load report data" text with `FullPageError` component including retry functionality.

### Implementation:

#### 1. Add error state and FullPageError
**File**: `apps/web/src/app/(dashboard)/dashboard/report/page.tsx`
**Changes**: Track error, use FullPageError with onRetry. Separate error-state check from data-absence check to avoid false FullPageError when data is simply null (e.g., new org with no analytics yet).

Add imports (note: add `useCallback`, `useRef` to the React import):
```typescript
import { useCallback, useEffect, useRef, useState } from 'react';
import { FullPageError } from '@/components/ui/full-page-error';
import { formatErrorForUser } from '@/lib/format-error';
```

Add state:
```typescript
const [error, setError] = useState<string | null>(null);
const [errorKey, setErrorKey] = useState(0);
```

Extract fetch into a named function for retry (with loading guard to prevent concurrent calls):
```typescript
const loadingRef = useRef(false);

const loadReport = useCallback(() => {
  if (loadingRef.current) return;
  loadingRef.current = true;
  setLoading(true);
  setError(null);
  Promise.all([
    apiClient.getDashboardSummary(),
    apiClient.getDashboardAnalytics('7d'),
  ])
    .then(([s, a]) => { setSummary(s); setAnalytics(a); })
    .catch((e) => { setError(formatErrorForUser(e)); setErrorKey((k) => k + 1); })
    .finally(() => { setLoading(false); loadingRef.current = false; });
}, []);

useEffect(() => { loadReport(); }, [loadReport]);
```

Note: `useRef` is included in the React import block above.

Replace the error fallback (lines 56-61). Separate the error check from the data-absence check. Use `errorKey` counter as React key to force remount (and re-focus) on every retry failure — handles same-error retries correctly:
```typescript
// Explicit error state — fetch failed
if (error) {
  return (
    <div className="max-w-2xl mx-auto p-8">
      <FullPageError
        key={errorKey}
        title="Unable to load report"
        detail={error}
        onRetry={loadReport}
        retrying={loading}
      />
    </div>
  );
}

// Data absent but no error (shouldn't happen post-loading, but guard against it)
if (!summary || !analytics) {
  return null;
}
```

#### 2. Fix `handleCopy` silent clipboard failure (15th silent error location)
**File**: `apps/web/src/app/(dashboard)/dashboard/report/page.tsx`
**Changes**: The existing `handleCopy` at line 40 uses `navigator.clipboard.writeText()` with no try/catch. If clipboard permissions are denied (common in non-HTTPS, iframes, or some browsers), the promise rejects silently.

Wrap in try/catch:
```typescript
const handleCopy = async () => {
  if (!summary || !analytics) return;
  try {
    const lines = [
      // ... existing lines array construction from summary/analytics ...
    ];
    await navigator.clipboard.writeText(lines.join('\n'));
    toast.success('Copied to clipboard');
  } catch {
    toast.error('Copy failed. Try selecting the text manually.');
  }
};
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- Fetch failure: sets error state, renders FullPageError (NOT the data-absence guard)
- Fetch success with null data: renders null (not FullPageError — no false alarm)
- Retry click: shows spinner on retry button (`retrying={loading}`), re-triggers fetch
- Successful retry: clears error, renders report normally
- Concurrent retry prevention: calling loadReport while already loading is a no-op (guarded by loading state)
- handleCopy success: shows "Copied to clipboard" toast
- handleCopy failure (clipboard denied): shows "Copy failed" toast

### Success Criteria:

#### Automated Verification:
- [ ] TypeScript compiles without errors (including `useCallback`, `useRef` imports)
- [ ] Lint passes

#### Manual Verification:
- [ ] Simulate API failure → see FullPageError with "Unable to load report" and the specific error detail
- [ ] Click Retry → Retry button shows spinner, page re-attempts load
- [ ] On success → report renders normally
- [ ] Double-click Retry rapidly → only one fetch fires (loading guard)
- [ ] Click "Copy as text" → see "Copied to clipboard" success toast
- [ ] Simulate clipboard denial → see "Copy failed. Try selecting the text manually." error toast

---

## Phase 7: Fix Audit Log Export (P2 — Consumer Review Finding)

### Overview
The audit log export handler has `catch { // handled }` with an empty body. Add proper error toast and success toast.

### Implementation:

#### 1. Fix `handleExport`
**File**: `apps/web/src/app/(dashboard)/audit-log/page.tsx`
**Changes**: Replace empty catch with showErrorToast, add success toast

Add imports:
```typescript
import { toast } from 'sonner';
import { showErrorToast } from '@/lib/error-toast';
```

Replace handleExport catch block:
```typescript
const handleExport = async () => {
  try {
    const { from, to } = getDateRange(dateRange);
    const result = await apiClient.exportAuditLog({
      action: action || undefined,
      resourceType: resourceType || undefined,
      from,
      to,
    });
    const blob = new Blob([result.csv], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `audit-log-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    toast.success('Audit log export ready', { description: a.download });
  } catch (e) {
    showErrorToast(e, { onRetry: handleExport });
  }
};
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- Export success: shows success toast
- Export failure: shows error toast with retry

### Success Criteria:

#### Automated Verification:
- [ ] TypeScript compiles without errors
- [ ] Lint passes (no empty catch blocks)

#### Manual Verification:
- [ ] Export audit log → file downloads + "Audit log export ready" toast with filename
- [ ] API failure → error toast with Retry button (toast dismisses on Retry click)

---

## Phase 8: Verify Notifications Tab String Bug is Fixed (P2)

### Overview
Two callsites at lines 389 and 805 pass plain strings to `showErrorToast`. Phase 1's `formatError` string guard already fixes the runtime behavior — these strings will now flow through correctly without wrapping in `Error`. No code change needed in this file; this phase is verification-only.

**Why no wrapping:** Phase 1 adds `if (typeof error === 'string') return { message: error }` to `formatError`. Since `showErrorToast` calls `formatError(error)`, passing a string directly now works correctly. Wrapping in `new Error()` would be redundant and would add a misleading stack trace from the catch-block location rather than the actual failure origin.

### Implementation:

No code changes. Phase 1's fix resolves this automatically.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `showErrorToast('Failed to undo preference change')` → toast shows "Failed to undo preference change"
- `showErrorToast('Failed to load history')` → toast shows "Failed to load history"
- Verify these are already passing after Phase 1 (regression test for string handling)

### Success Criteria:

#### Automated Verification:
- [ ] Phase 1's formatError unit tests cover string inputs
- [ ] TypeScript compiles (no changes to verify)

#### Manual Verification:
- [ ] Trigger notification undo failure → see "Failed to undo preference change" toast (not "Unexpected error")
- [ ] Trigger history load failure → see "Failed to load history" toast

---

## Phase 9: Toast System Enhancement (Cross-Cutting Polish)

### Overview
Enhance the Toaster configuration with color-coded borders per toast type (error/success/warning), add `closeButton` for keyboard accessibility on persistent toasts, and add a subtle error glow. Keep opaque background (matching Linear/Vercel genre standard — readability trumps blur effects, especially when toasts stack).

### Implementation:

#### 1. Update Toaster config
**File**: `apps/web/src/app/(dashboard)/layout.tsx`
**Changes**: Add classNames for error/success/warning states, add closeButton for persistent toast dismissal, keep opaque background for readability

Replace the Toaster (lines 67-79):
```tsx
<Toaster
  theme="dark"
  position="bottom-right"
  duration={4000}
  visibleToasts={3}
  closeButton
  toastOptions={{
    style: {
      background: 'rgb(var(--bg-elevated))',
      border: '1px solid rgb(var(--border-subtle))',
      color: 'rgb(var(--text-primary))',
    },
    classNames: {
      error: 'border-danger/20 shadow-[0_0_12px_rgb(var(--danger)/0.06)]',
      success: 'border-success/20',
      warning: 'border-warning/20',
    },
  }}
/>
```

#### 2. Update `showErrorToast` — dismiss toast on retry click + remove per-toast border class
**File**: `apps/web/src/lib/error-toast.ts`
**Changes**:
1. When the user clicks "Retry" in a toast, dismiss the toast immediately so the component's own loading state takes over. This prevents duplicate actions (clicking Retry in toast + clicking the page button simultaneously) and avoids confusing state where the toast persists after retry is initiated.
2. Remove the per-toast `className: action ? 'border-danger/30' : undefined` (around line 118) since the Toaster-level `classNames.error` now globally applies `border-danger/20` to all error toasts. Having both creates specificity conflicts and inconsistent opacity (actionable errors get `/30`, non-actionable get `/20`). With the Toaster-level approach, all error toasts get the same treatment.

Find the section that builds the action object (around line 107-109):
```typescript
// Current:
action = { label: 'Retry', onClick: options.onRetry };

// Replace with:
action = {
  label: 'Retry',
  onClick: () => {
    toast.dismiss(toastId);
    options.onRetry?.();
  },
};
```

This also naturally prevents "infinite retry loops without escalation" — each retry attempt dismisses the old toast. If the retry fails again, a fresh toast appears. The user always has one clear action path, never accumulating multiple stacked error toasts for the same operation (the `toastId` deduplication also helps here).

**Design decisions:**
- **No `backdropFilter: blur()`** — Toasts use opaque backgrounds (genre standard: Linear, Vercel). Blur requires semi-transparent backgrounds and causes GPU compositing artifacts during entrance/exit animations. With `visibleToasts={3}`, stacked blurred toasts create compounding frosted-glass that hurts readability.
- **`closeButton`** — Enables keyboard dismissal (Escape or click X) for persistent error toasts that have `duration: Infinity` (when retry actions are present). Required for keyboard-only users.
- **Color-coded borders are supplementary** — The toast icon and text content remain the primary accessibility signal. The colored borders (`border-danger/20`, `border-success/20`, `border-warning/20`) provide redundant visual coding at 20% opacity, which is subtle enough to pass contrast checks as decorative elements.
- **No `gap` prop change** — Sonner's default gap is sufficient. Explicit `gap={8}` would be too tight with colored borders.
- **Toast dismiss on retry** — Prevents double-action vectors (toast retry + page button), gives the component's loading state visual priority, and avoids stale toasts lingering after retry is initiated.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `showErrorToast` with `onRetry`: clicking Retry dismisses the toast (calls `toast.dismiss`)
- `showErrorToast` with `onRetry`: clicking Retry invokes the callback

### Success Criteria:

#### Automated Verification:
- [ ] TypeScript compiles without errors
- [ ] App renders without console errors
- [ ] `showErrorToast` unit tests pass for dismiss-on-retry behavior

#### Manual Verification:
- [ ] Error toasts have subtle red border and glow
- [ ] Success toasts have subtle green border
- [ ] Warning toasts have subtle yellow/amber border
- [ ] Persistent error toasts (with Retry action) show close button for dismissal
- [ ] Close button works via keyboard (Tab to focus, Enter to dismiss)
- [ ] Clicking Retry in an error toast → toast immediately dismisses, action fires
- [ ] Multiple stacked toasts are readable without visual interference

---

## Testing Strategy

Tests are integrated into each phase above. The preferred approach is TDD: write tests alongside or before implementation. Key testing approach:

- **Unit tests** for `formatError` string handling (Phase 1)
- **Integration/behavioral tests** for each page's error flow (Phases 2-8) can be verified via manual testing since these are UI state transitions triggered by API failures
- **Visual verification** for toast enhancement (Phase 9)

Primary automated verification across all phases: TypeScript compilation and ESLint (which flags empty catch blocks via `no-restricted-syntax`).

## Performance Considerations

- No performance impact. All changes are in error paths (not hot paths).
- Toast rendering is handled by Sonner's optimized queue (max 3 visible).
- No new API calls, no new polling, no new timers.
- The one reload in Cost Guard partial-save (`loadSettings()`) is a single API call on an already-failed path — no perf concern.

## Quality Rules Compliance (REQUIRED)

| Rule | Relevant? | How Satisfied |
|------|-----------|---------------|
| QR-001: No sequential loop updates | Yes | Cost Guard handleSave has existing sequential loop (pre-existing, not introduced by this fix). Not in scope to refactor. |
| QR-002: All queries must have limits | No | N/A — no new queries |
| QR-003: No raw parseInt | No | N/A — no parseInt usage |
| QR-004: JSONB typed access | No | N/A |
| QR-005: Rate limiting fail closed | No | N/A |
| QR-006: Dedup TTL | No | N/A |
| QR-007: Token format validation | No | N/A |
| QR-008: Public endpoint rate limiting | No | N/A |
| QR-009: Fire-and-forget must .catch() | Yes | All catch blocks now have proper error handling. No fire-and-forget introduced. |
| QR-010: Loops must have timeouts | No | N/A — no new loops |
| QR-011: Commit before side-effects | No | N/A |
| QR-012: No hardcoded enum strings | No | N/A |
| QR-013: Centralized config | No | N/A |
| QR-014: No conflated states | No | N/A |
| QR-015: Bulk-load before loop | No | N/A |

## ESLint Rules Compliance (REQUIRED)

| ESLint Rule | Maps To | Status |
|-------------|---------|--------|
| `no-restricted-syntax` (empty catch) | QR-009 | All empty catch blocks will be filled. This fix directly resolves ESLint violations. |
| `tinyops/no-await-in-loop` | QR-001 | Pre-existing in Cost Guard handleSave. Not introduced by this fix. |
| Others | — | Not applicable to this change set |

## Changelog

**Include entry:** Yes
**Reason:** Users will now see error feedback instead of silent failures — a meaningful improvement to perceived reliability
**Category:** fix
**Draft title:** "Proper error feedback across dashboard and settings"
**Draft summary:** "Fixed 15 locations where errors were silently swallowed, added error toasts with retry actions, success confirmations, and FullPageError states so users always know when actions fail."

## Migration Notes

No migrations needed. No schema changes. No new dependencies. All utilities already exist in the codebase.

## References

- Original issue: GitHub #443
- Deploy Safety settings (reference pattern): `apps/web/src/app/(dashboard)/dashboard/deploy-safety/settings/page.tsx:217-269`
- PR Health handleSave (correct pattern): `apps/web/src/app/(dashboard)/dashboard/pr-health/settings/page.tsx:104-128`
- Cost Guard loadSettings (correct FullPageError pattern): `apps/web/src/app/(dashboard)/dashboard/cost-guard/settings/page.tsx:93-94, 152-162`
- Error toast utility: `apps/web/src/lib/error-toast.ts`
- Format error utility: `apps/web/src/lib/format-error.ts`
- FullPageError component: `apps/web/src/components/ui/full-page-error.tsx`
- Business review findings: P0 items = Cost Guard save + CSV exports (financial/compliance impact)
- Consumer review findings: Trust destruction pattern — users operate on false assumptions
- UX review findings: Error hierarchy (transient → recoverable → degraded → blocking)
