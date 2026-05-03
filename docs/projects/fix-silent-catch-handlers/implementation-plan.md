## AI Context Summary

- **Purpose**: Replace all silent `.catch()` handlers with proper error feedback across frontend and backend, add regression prevention
- **Use When**: Implementing issue #230 — silent error swallowing bug fix
- **Key Components**: enforcement.service.ts, pr-health.service.ts, repo-switcher, notifications-tab, policies/new, policies/page, rules/page, rules/[id]/page, danger-tab, policy-webhook-setup, repo-switch-confirm, InlineError, StaleDataBanner, showErrorToast, usePoll, useApiCall (new)
- **Critical Dependencies**: Existing error infrastructure (formatError, showErrorToast, InlineError, StaleDataBanner, usePoll)
- **Common Patterns**: Optimistic rollback with saving state, inline error with retrying prop, stale data banner, structured logging
- **Related Files**: .context/issue-230-business-review.md, .context/issue-230-consumer-review.md, .context/issue-230-ux-review.md

# Fix Silent .catch() Handlers — Implementation Plan

**Issue**: [#230](https://github.com/Okekejr/tinyops/issues/230) — Silent `.catch()` handlers swallow errors across frontend and backend
**Branch**: `feature/issue-230-silent-catch-error-handling`
**Effort**: ~2.5-3 days
**Priority**: P1

## Skills To Be Used

- **manage-tests**: Use when implementing test files for Phases 1, 2, 6, and 7

## Overview

Over 13 priority locations (and ~20+ additional cosmetic locations) use `.catch(() => {})` or `.catch((e) => { console.error(e); })` to silently discard failures. Users see frozen UIs, stale data, or no feedback. Backend has state corruption risk from swallowed DB operations.

The codebase already has excellent error infrastructure (`formatError`, `showErrorToast`, `InlineError`, `StaleDataBanner`, `usePoll`). These locations simply bypass it. The fix is primarily wiring — connecting existing components — plus two new utilities (`useApiCall` hook, ESLint rule) to prevent recurrence, and a small enhancement to `InlineError` for animated entry/exit.

## Current State Analysis

### Existing Error Infrastructure (already built, just unused by these locations)

| Component | File | Purpose |
|-----------|------|---------|
| `formatError()` | `apps/web/src/lib/format-error.ts` | Maps HTTP status/error codes to user-friendly messages |
| `showErrorToast()` | `apps/web/src/lib/error-toast.ts` | Toast with contextual actions (Retry, Sign in, Upgrade) + deduplication |
| `InlineError` | `apps/web/src/components/ui/inline-error.tsx` | Compact/full inline error with retry button, `role="alert"` |
| `StaleDataBanner` | `apps/web/src/components/ui/stale-indicator.tsx` | Framer Motion animated banner with age display, retry, `aria-live` |
| `StaleDot` | `apps/web/src/components/ui/stale-dot.tsx` | Pulsing amber dot for ambient staleness |
| `StaleBanner` | `apps/web/src/components/ui/stale-banner.tsx` | Simple inline stale banner with retry |
| `usePoll` | `apps/web/src/hooks/use-poll.ts` | Polling with `isStale` (3+ errors), `lastSuccessAt`, `consecutiveErrors` |
| `handleRateLimit` | `apps/web/src/lib/handle-rate-limit.ts` | Auto retry-after with user feedback for 429s |

### Well-Implemented Pages to Model After

| Page | File | Pattern |
|------|------|---------|
| Approvals | `apps/web/src/app/(dashboard)/approvals/page.tsx` | `usePoll` + `StaleDataBanner` + `showErrorToast` on actions |
| Team | `apps/web/src/app/(dashboard)/team/page.tsx` | Full-page `InlineError` + `showErrorToast` on actions |
| Integrations | `apps/web/src/app/(dashboard)/integrations/page.tsx` | `InlineError compact` for section errors |

### Backend Logger
- **Pino** via `apps/api/src/common/logger.ts`
- Child loggers: `const log = logger.child({ service: 'ServiceName' })`
- Structured format: `log.warn({ err }, 'description')`

## What We're NOT Doing

- No offline support or request queuing
- No per-endpoint error message mapping (generic messages acceptable)
- No retry-after logic for non-429 errors (existing `handleRateLimit` handles 429s)
- No global connection health indicator (requires a new context provider and significant testing — follow-up issue)
- No confidence decay visual (progressive desaturation of polling data as it ages — follow-up enhancement)
- No "Retry All" banner for simultaneous multi-section failures (toast deduplication already prevents spam)

## Implementation Approach

Single PR, 8 phases ordered by severity:
1. Backend critical fixes (state corruption + silent commit status + notification)
2. Frontend `InlineError` animation enhancement (prerequisite for all subsequent phases)
3. Frontend `useApiCall` hook (shared utility adopted in subsequent phases)
4. Frontend P0 fixes (optimistic-lie + frozen UI)
5. Frontend P1 fixes (misleading data + broken feature discovery)
6. Frontend P2 fixes (cosmetic + already-covered locations)
7. `usePoll` enhancement (exponential backoff + early warning)
8. ESLint rule + triage pass (regression prevention)

---

## Phase 1: Backend — Fix State Corruption & Silent Commit Status

### Overview
Replace 2 empty `.catch(() => {})` handlers in backend services with structured logging and user-facing notification for commit status failures.

### Implementation

#### 1a. enforcement.service.ts — Log + notify on commit status posting failures
**File**: `apps/api/src/modules/policies/enforcement.service.ts:721`

**Current code (line 717-722):**
```typescript
await this.postCommitStatus(orgId, repo, sha, {
  state: 'pending',
  context: `TinyOps/${policy.slug}`,
  description: `Evaluating (retry ${attempt}/${maxAttempts})...`,
  target_url: `${appConfig.frontendUrl}/policies/${policy.id}`,
}).catch(() => {});
```

**Replace with:**
```typescript
await this.postCommitStatus(orgId, repo, sha, {
  state: 'pending',
  context: `TinyOps/${policy.slug}`,
  description: `Evaluating (retry ${attempt}/${maxAttempts})...`,
  target_url: `${appConfig.frontendUrl}/policies/${policy.id}`,
}).catch((err) =>
  log.warn({ err, orgId, repo, sha, policySlug: policy.slug },
    'Failed to post retry-pending commit status'),
);
```

**Rationale**: The `log.warn` matches the existing pattern at lines 258 and 336 in the same file. Non-blocking — loop continues for remaining policies.

**Why not triggerQueue**: The audit found that `notification-trigger.processor.ts` only handles 7 known event types (`rule_failure`, `system_alert`, `policy_evaluation_failure`, `policy_evaluation_failed`, `policy_violation`, `cost_guard_alert`, `deploy_safety_alert`). A new `commit_status_failure` event type would require adding a `CommitStatusFailureTrigger` interface to the `TriggerData` union, a `case 'commit_status_failure':` handler in the processor's switch, and an email template — significant scope beyond this bug fix. For now, structured logging is the correct fix (matching all other non-critical `.catch` patterns in this file). User-facing notification for commit status failures should be tracked as a separate enhancement issue.

#### 1b. pr-health.service.ts — Fix state corruption in attemptAutoRecovery
**File**: `apps/api/src/modules/pr-health/pr-health.service.ts:726`

**Current code (line 724-727):**
```typescript
const packStatus = await this.getPackStatus(orgId);
if (packStatus.activated) {
  await this.clearMonitoringDegraded(orgId).catch(() => {});
  return { recovered: false, reason: 'already_recovered' };
}
```

**Replace with:**
```typescript
const packStatus = await this.getPackStatus(orgId);
if (packStatus.activated) {
  try {
    await this.clearMonitoringDegraded(orgId);
  } catch (err) {
    logger.error({ orgId, err: String(err) },
      'Failed to clear degraded state after confirmed recovery — org may remain stuck as degraded');
  }
  return { recovered: false, reason: 'already_recovered' };
}
```

**Rationale**: This is the critical state corruption bug. If `clearMonitoringDegraded` fails, the org stays flagged as degraded even though the pack is confirmed working. This causes `attemptRecovery` to re-trigger on every health check, incrementing `prHealthRecoveryAttempts` until hitting `MAX_RECOVERY_ATTEMPTS` and marking the org as permanently unrecoverable. Using `logger.error` (not warn) because this leads to permanent data inconsistency. Using `String(err)` matches the established pattern at line 226.

**Note on line 814**: The `clearMonitoringDegraded` call around line 814 already has proper logging: `.catch((err) => { logger.warn({ orgId, err: String(err) }, 'Failed to clear degraded state after activation'); })`. No changes needed there.

### Tests (write alongside implementation — TDD)

#### Unit Tests
- **enforcement.service.ts**: Verify that when `postCommitStatus` rejects, the method completes without throwing (loop continues for remaining policies). Verify `log.warn` receives the warning with correct context fields (`orgId`, `repo`, `sha`, `policySlug`).
- **pr-health.service.ts**: Verify that when `clearMonitoringDegraded` rejects, `attemptAutoRecovery` still returns `{ recovered: false, reason: 'already_recovered' }`. Verify `logger.error` is called with orgId.

### Success Criteria

#### Automated Verification
- [ ] All existing tests pass
- [ ] New unit tests for catch-and-log behavior pass
- [ ] No empty `.catch(() => {})` in `enforcement.service.ts` or `pr-health.service.ts`

#### Manual Verification
- [ ] Simulate a GitHub API failure during commit status posting → verify warning appears in structured logs
- [ ] Simulate a DB failure during `clearMonitoringDegraded` → verify error logged, recovery flow continues

---

## Phase 2: Frontend — Add AnimatePresence to InlineError

### Overview
The `InlineError` component currently renders/unmounts immediately with no animation. `StaleDataBanner` already uses Framer Motion `AnimatePresence` for smooth entry/exit. Add the same treatment to `InlineError` so error states appear/disappear smoothly across all usages in Phases 4-6.

### Implementation

**File**: `apps/web/src/components/ui/inline-error.tsx`

Wrap the component in `AnimatePresence` with a `visible` prop, matching `StaleDataBanner`'s pattern:

```tsx
import { AnimatePresence, motion } from 'framer-motion';

interface InlineErrorProps {
  message: string;
  detail?: string;
  onRetry?: () => void;
  retrying?: boolean;
  compact?: boolean;
  visible?: boolean;    // NEW: controls animated mount/unmount
  className?: string;
}

export function InlineError({
  message, detail, onRetry, retrying, compact, visible = true, className,
}: InlineErrorProps) {
  const content = compact ? (
    // ... existing compact layout ...
  ) : (
    // ... existing full layout ...
  );

  return (
    <AnimatePresence>
      {visible && (
        <motion.div
          initial={{ opacity: 0, height: 0 }}
          animate={{ opacity: 1, height: 'auto' }}
          exit={{ opacity: 0, height: 0 }}
          transition={{ duration: 0.2, ease: 'easeOut' }}
          className="overflow-hidden"
        >
          {content}
        </motion.div>
      )}
    </AnimatePresence>
  );
}
```

**Design decisions:**
- `visible` defaults to `true` for backward compatibility — existing usages with `{condition && <InlineError />}` still render correctly, though they won't get exit animations (the component unmounts before `AnimatePresence` can animate out). For animated exit, use the `visible` prop pattern instead.
- New usages should prefer `<InlineError visible={hasError} ... />` for full animated entry/exit
- Matches `StaleDataBanner`'s 200ms ease-out entry
- `overflow-hidden` prevents content from leaking during height animation
- Respects `prefers-reduced-motion` via Framer Motion's built-in support

### Tests

#### Unit Tests
- Verify `visible={true}` renders content
- Verify `visible={false}` renders nothing
- Verify backward compatibility: `<InlineError message="test" />` renders (visible defaults to true)

### Success Criteria

#### Automated Verification
- [ ] All existing InlineError usages still render correctly
- [ ] TypeScript compiles (new optional prop is backward-compatible)

---

## Phase 3: Frontend — Create `useApiCall` Hook

### Overview
Create a thin wrapper hook for one-shot API calls that enforces consistent error handling. Prevents the `.catch(() => {})` pattern by making error handling the default.

### Implementation

**New file**: `apps/web/src/hooks/use-api-call.ts`

```typescript
import { useCallback, useEffect, useRef, useState } from 'react';
import { showErrorToast } from '@/lib/error-toast';

type ErrorMode = 'toast' | 'inline';

interface UseApiCallOptions<T> {
  onError?: ErrorMode;
  retryable?: boolean;
  fallback?: T;
  enabled?: boolean;
}

interface UseApiCallResult<T> {
  data: T | null;
  loading: boolean;
  error: unknown;
  retry: () => Promise<void>;
  setData: React.Dispatch<React.SetStateAction<T | null>>;
}

export function useApiCall<T>(
  fn: () => Promise<T>,
  options: UseApiCallOptions<T> = {},
): UseApiCallResult<T> {
  const { onError = 'toast', retryable = true, fallback, enabled = true } = options;
  const [data, setData] = useState<T | null>(fallback ?? null);
  const [loading, setLoading] = useState(enabled);
  const [error, setError] = useState<unknown>(null);
  const fnRef = useRef(fn);
  fnRef.current = fn;
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;
  const retryableRef = useRef(retryable);
  retryableRef.current = retryable;
  const executeRef = useRef<() => Promise<void>>();

  const execute = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const result = await fnRef.current();
      setData(result);
    } catch (e) {
      setError(e);
      if (onErrorRef.current === 'toast') {
        showErrorToast(e, retryableRef.current
          ? { onRetry: () => void executeRef.current?.() }
          : undefined);
      }
    } finally {
      setLoading(false);
    }
  }, []);
  executeRef.current = execute;

  useEffect(() => {
    if (enabled) void execute();
  }, [enabled, execute]);

  return { data, loading, error, retry: execute, setData };
}
```

**Design decisions:**
- **No `silent` mode**: The original plan had `onError: 'silent'` which recreates the very problem this issue exists to fix. Callers who need optional data should use `onError: 'inline'` and simply not render the error. This forces every usage to at least capture the error in state.
- **Refs for all option values**: `onErrorRef`, `retryableRef`, and `executeRef` prevent stale closures in the toast's `onRetry` callback. When a toast's retry button is clicked after a re-render, it calls the latest `execute` via `executeRef.current`.
- **`execute` has `[]` deps**: Using `fnRef.current` means `execute` identity is stable across renders, preventing effect re-triggers when callers pass inline arrow functions (same pattern as `usePoll`).
- **`enabled` param**: Allows conditional fetching (e.g., only fetch when a modal opens).
- **`setData` exposed**: For optimistic updates with rollback in consumer components.

### Tests (write alongside implementation — TDD)

#### Unit Tests
- Verify `data` is set on successful fetch
- Verify `error` is set and `showErrorToast` called when `onError: 'toast'`
- Verify `error` is set but no toast when `onError: 'inline'`
- Verify `retry()` re-executes the fetch
- Verify `loading` transitions: true → false on success, true → false on error
- Verify `enabled: false` prevents initial fetch
- Verify `fallback` value is used as initial data
- Verify toast `onRetry` calls latest `execute` (not stale closure)

### Success Criteria

#### Automated Verification
- [ ] Hook unit tests pass
- [ ] TypeScript compiles without errors
- [ ] No regressions in existing tests

#### Manual Verification
- [ ] N/A — hook is tested via unit tests and via the pages that adopt it in subsequent phases

---

## Phase 4: Frontend P0 — Fix Optimistic Lies & Frozen UIs

### Overview
Fix the highest-impact frontend locations: the notifications tab that lies about saved settings, the repo switcher that appears frozen, and the policy templates that vanish.

### Implementation

#### 4a. notifications-tab.tsx — Fix optimistic save that lies
**File**: `apps/web/src/components/settings/notifications-tab.tsx`

**Fix line 590 — Load with error state:**
Replace:
```typescript
useEffect(() => {
  apiClient.getPolicyAlertConfig()
    .then((c) => { setConfig(c); setLoaded(true); })
    .catch(() => setLoaded(true));
}, []);
```
With:
```typescript
const [configError, setConfigError] = useState(false);
const [configRetrying, setConfigRetrying] = useState(false);

useEffect(() => {
  apiClient.getPolicyAlertConfig()
    .then((c) => { setConfig(c); setLoaded(true); setConfigError(false); })
    .catch((e) => {
      setLoaded(true);
      setConfigError(true);
      showErrorToast(e);
    });
}, []);
```

Then render `InlineError` with `retrying` prop above the config section:
```tsx
<InlineError
  visible={configError}
  compact
  message="Couldn't load alert settings"
  retrying={configRetrying}
  onRetry={() => {
    setConfigRetrying(true);
    apiClient.getPolicyAlertConfig()
      .then((c) => { setConfig(c); setConfigError(false); })
      .catch((e) => { showErrorToast(e); })
      .finally(() => setConfigRetrying(false));
  }}
/>
```

**Fix line 596 — Optimistic rollback with saving guard + debounce:**
Replace:
```typescript
const save = (updates: Partial<typeof config>) => {
  const merged = { ...config, ...updates };
  setConfig(merged);
  apiClient.updatePolicyAlertConfig(updates).catch(() => {});
};
```
With:
```typescript
const [savingConfig, setSavingConfig] = useState(false);
const saveTimeoutRef = useRef<ReturnType<typeof setTimeout>>();

const previousRef = useRef<typeof config | null>(null);

const save = (updates: Partial<typeof config>) => {
  if (!saveTimeoutRef.current) {
    previousRef.current = { ...config };
  }
  if (saveTimeoutRef.current) clearTimeout(saveTimeoutRef.current);
  const merged = { ...config, ...updates };
  setConfig(merged);

  saveTimeoutRef.current = setTimeout(() => {
    saveTimeoutRef.current = undefined;
    setSavingConfig(true);
    apiClient.updatePolicyAlertConfig(merged)
      .catch((e) => {
        setConfig(previousRef.current!);
        showErrorToast(e, { onRetry: () => save(merged) });
      })
      .finally(() => setSavingConfig(false));
  }, 300);
};

useEffect(() => () => clearTimeout(saveTimeoutRef.current), []);
```

**Design decisions:**
- **300ms debounce**: Prevents race conditions from rapid toggle clicks. Only the last change fires. If a user clicks 3 toggles in quick succession, one API call is made with the final merged state.
- **`previousRef` captures on first call**: The `previousRef` is only set when no debounce timer is active (`!saveTimeoutRef.current`), ensuring rollback always reverts to the pre-first-toggle state, not an intermediate optimistic state.
- **Sends full `merged` state**: The debounced API call sends the full merged config (not the partial `updates`), so after multiple rapid toggles the server receives the correct combined state.
- **`savingConfig` state**: Can be used to show a subtle saving indicator during flight.
- **Rollback on failure**: If the API rejects, the config reverts to `previousRef` and a toast with retry appears.
- **Cleanup on unmount**: `useEffect` cleanup clears any pending debounce timer to prevent state updates on unmounted components.

**Imports to add**: `showErrorToast` from `@/lib/error-toast`, `InlineError` from `@/components/ui/inline-error`.

#### 4b. repo-switcher.tsx — Fix frozen switch status check
**File**: `apps/web/src/components/pr-health/repo-switcher.tsx`

**Fix line 49 — Recheck status when popover opens (not just on mount):**

The status check currently runs on mount, but the error renders inside the popover. If the check fails on mount, the popover is closed and the user never sees the error. Fix: recheck when the popover opens, clearing any stale error.

Replace:
```typescript
useEffect(() => {
  apiClient.getPrSwitchStatus().then((s) => {
    if (s.status === 'running' && s.targetRepo) {
      setSelectedRepo(s.targetRepo);
      setIsSwitching(true);
      setDotState('transitioning');
      setOpen(true);
    }
  }).catch((e) => { console.error(e); });
}, []);
```
With:
```typescript
const [statusError, setStatusError] = useState(false);
const [statusRetrying, setStatusRetrying] = useState(false);

const checkSwitchStatus = useCallback(() => {
  apiClient.getPrSwitchStatus().then((s) => {
    if (s.status === 'running' && s.targetRepo) {
      setSelectedRepo(s.targetRepo);
      setIsSwitching(true);
      setDotState('transitioning');
      setOpen(true);
    }
    setStatusError(false);
  }).catch(() => {
    setStatusError(true);
  });
}, []);

// Check on mount (for resume-on-return behavior)
useEffect(() => { checkSwitchStatus(); }, [checkSwitchStatus]);

// Recheck when popover opens (clears stale errors, catches fresh state)
useEffect(() => {
  if (open) checkSwitchStatus();
}, [open, checkSwitchStatus]);
```

Then render inside the popover content:
```tsx
<InlineError
  visible={statusError}
  compact
  message="Couldn't check switch status"
  retrying={statusRetrying}
  onRetry={() => {
    setStatusRetrying(true);
    apiClient.getPrSwitchStatus().then((s) => {
      if (s.status === 'running' && s.targetRepo) {
        setSelectedRepo(s.targetRepo);
        setIsSwitching(true);
        setDotState('transitioning');
      }
      setStatusError(false);
    }).catch(() => setStatusError(true))
      .finally(() => setStatusRetrying(false));
  }}
/>
```

**Fix line 66 — Cooldown check error:**
Replace:
```typescript
apiClient.getPrSwitchCooldown().then((res) => {
  setCooldownMs(res.active ? res.remainingMs : 0);
  setCooldownChecked(true);
}).catch((e) => { console.error(e); setCooldownChecked(true); });
```
With:
```typescript
apiClient.getPrSwitchCooldown().then((res) => {
  setCooldownMs(res.active ? res.remainingMs : 0);
  setCooldownChecked(true);
}).catch(() => {
  setCooldownMs(0);
  setCooldownChecked(true);
  // intentional: cooldown is a guard, not critical data — defaulting to 0 lets the user proceed
});
```
**Rationale**: Cooldown defaults to 0ms (no cooldown) on error — the safe, user-friendly path. The comment makes the catch non-empty for lint compliance.

#### 4c. policies/new/page.tsx — Fix vanishing templates (using `useApiCall`)
**File**: `apps/web/src/app/(dashboard)/policies/new/page.tsx`

**Fix line 84 — Template load with error state:**

The `useApiCall` hook returns `data: T | null`, but the existing code uses `templates` as `PolicyTemplate[]` (never null) — passed to `<PolicyTypePicker templates={templates} />` which requires `PolicyTemplate[]`, and the existing URL-param effect at line 88 uses `templates.length === 0`. Changing to `null` would cause type errors and runtime crashes. Use manual error state instead:

Replace:
```typescript
useEffect(() => {
  apiClient.getPolicyTemplates().then(setTemplates).catch(() => {});
}, []);
```
With:
```typescript
const [templateError, setTemplateError] = useState(false);
const [templateRetrying, setTemplateRetrying] = useState(false);

useEffect(() => {
  apiClient.getPolicyTemplates()
    .then((t) => { setTemplates(t); setTemplateError(false); })
    .catch(() => setTemplateError(true));
}, []);
```

Then render in the template picker section:
```tsx
<InlineError
  visible={templateError}
  compact
  message="Couldn't load templates"
  retrying={templateRetrying}
  onRetry={() => {
    setTemplateRetrying(true);
    apiClient.getPolicyTemplates()
      .then((t) => { setTemplates(t); setTemplateError(false); })
      .catch(() => setTemplateError(true))
      .finally(() => setTemplateRetrying(false));
  }}
/>
```

**URL param preservation**: The existing effect at line 88-94 already handles `?template=` pre-fill and reacts to `templates` changes:
```typescript
useEffect(() => {
  const templateIdParam = searchParams.get('template');
  if (!templateIdParam || templates.length === 0) return;
  const t = templates.find((tp) => tp.id === templateIdParam);
  if (t) handleSelectTemplate(t);
}, [searchParams, templates]);
```
When retry succeeds and `setTemplates(t)` fires, this existing effect re-runs and applies the URL-triggered template automatically. No additional effect is needed — the existing one already handles this case correctly.

### Tests (write alongside implementation — TDD)

#### Unit Tests
- **notifications-tab**: Verify save rollback — mock `updatePolicyAlertConfig` to reject, assert `config` reverts to `previousRef` (pre-first-toggle state) and `savingConfig` returns to false
- **notifications-tab**: Verify debounce — call `save` 3 times rapidly, assert API called once after 300ms with the full merged state (not partial updates)
- **notifications-tab**: Verify `previousRef` captures first-call state — call `save` twice rapidly, assert rollback reverts to the state before the first call, not the intermediate state
- **notifications-tab**: Verify load error — mock `getPolicyAlertConfig` to reject, assert `configError` true and `loaded` true
- **notifications-tab**: Verify debounce cleanup on unmount — trigger save, unmount component within 300ms, assert no state update warnings
- **repo-switcher**: Verify status error state — mock `getPrSwitchStatus` to reject, assert `statusError` renders InlineError
- **repo-switcher**: Verify recheck on popover open — mock status, open popover, assert `checkSwitchStatus` called
- **policies/new**: Verify template retry — mock `getPolicyTemplates` to fail then succeed on retry, assert `templateError` clears and templates render
- **policies/new**: Verify URL param preservation — mock templates to fail then succeed on retry, assert existing `searchParams` effect re-fires and applies `?template=` param via `handleSelectTemplate`

### Success Criteria

#### Automated Verification
- [ ] All existing tests pass
- [ ] New unit tests pass
- [ ] TypeScript compiles without errors

#### Manual Verification
- [ ] Notifications tab: toggle a setting with network blocked → see toast + setting reverts after 300ms debounce
- [ ] Notifications tab: rapid-toggle 3 settings → only one API call fires
- [ ] Notifications tab: load page with API down → see animated inline error with retry
- [ ] Repo switcher: open popover with API down → see inline error, not frozen UI
- [ ] Repo switcher: API fails on mount, then recover → open popover → error cleared automatically
- [ ] New policy page: navigate to `/policies/new?template=cost-guard` with templates API down → see error → click retry → template auto-applied

---

## Phase 5: Frontend P1 — Fix Misleading Data & Broken Feature Discovery

### Overview
Fix locations where silent errors produce misleading UI state: wrong repo counts, missing execution history, missing validation warnings.

### Implementation

#### 5a. policies/page.tsx — Distinguish "zero" from "unknown"
**File**: `apps/web/src/app/(dashboard)/policies/page.tsx`

**Fix line 258 — GitHub integration check:**
Replace:
```typescript
apiClient.getIntegrations().then((integrations) => {
  const github = (integrations as Array<Record<string, unknown>>).find(
    (i) => i.provider === 'github',
  );
  setGithubConnected(!!github && github.status === 'active');
}).catch(() => setGithubConnected(false));
```
With:
```typescript
apiClient.getIntegrations().then((integrations) => {
  const github = (integrations as Array<Record<string, unknown>>).find(
    (i) => i.provider === 'github',
  );
  setGithubConnected(!!github && github.status === 'active');
}).catch((e) => {
  setGithubConnected(false);
  showErrorToast(e);
});
```

**Fix line 264 — Repo count with null propagation guard:**
Change `totalRepoCount` state from `number` to `number | null`:
```typescript
const [totalRepoCount, setTotalRepoCount] = useState<number | null>(null);
```
Replace:
```typescript
apiClient.getGitHubRepos({ perPage: 100 })
  .then((res) => setTotalRepoCount(res.repos?.length ?? 0))
  .catch(() => {});
```
With:
```typescript
apiClient.getGitHubRepos({ perPage: 100 })
  .then((res) => setTotalRepoCount(res.repos?.length ?? 0))
  .catch(() => setTotalRepoCount(null));
```

**Fix downstream null propagation** — the existing code at ~line 285 uses:
```typescript
const effectiveCovered = summary?.hasAllReposPolicy ? totalRepoCount : coveredCount;
```
When `totalRepoCount` is `null` and `hasAllReposPolicy` is true, `effectiveCovered` becomes `null`. The existing render guard at ~line 697 is `{totalRepoCount > 0 && <CoverageBar ... />}`. While `null > 0` evaluates to `false` at runtime (so CoverageBar hides correctly), TypeScript does NOT narrow `number | null` via a `> 0` comparison — it still considers `totalRepoCount` as `number | null` inside the truthy branch, causing a type error on `CoverageBarProps.total: number`.

**Fix**: Change the render guard to use an explicit null check that TypeScript can narrow:
```tsx
{totalRepoCount !== null && totalRepoCount > 0 && (
  <CoverageBar covered={effectiveCovered} total={totalRepoCount} />
)}
```
With `totalRepoCount !== null` first, TypeScript narrows the type to `number` for the rest of the expression. The `effectiveCovered` computation also needs a guard:
```typescript
const effectiveCovered = summary?.hasAllReposPolicy && totalRepoCount !== null
  ? totalRepoCount
  : coveredCount;
```
This ensures `effectiveCovered` is always `number` (never `null`), avoiding type errors downstream.

Where `totalRepoCount` is displayed as text, render with tooltip:
```tsx
{totalRepoCount === null ? (
  <span className="text-content-tertiary" title="Unable to fetch repo count">--</span>
) : (
  <span>{totalRepoCount}</span>
)}
```

#### 5b. rules/[id]/page.tsx — Execution, approval, and confidence fixes
**File**: `apps/web/src/app/(dashboard)/rules/[id]/page.tsx`

**Fix line 296 — Executions fetch with error state:**

The executions fetch lives inside the `loadRule()` function which is called by `useEffect` on mount AND re-invoked on manual actions (e.g., after editing a rule). Using `useApiCall` would break this reload-on-edit behavior because the hook only fires on mount. Instead, add inline error state manually (matching the notifications-tab pattern):

Replace:
```typescript
apiClient.getExecutions({ ruleId, pageSize: 10 })
  .then((execData) => { /* ... mapping ... */ })
  .catch((e) => { console.error(e); });
```
With:
```typescript
const [executionsError, setExecutionsError] = useState(false);
const [executionsRetrying, setExecutionsRetrying] = useState(false);

// Inside loadRule():
apiClient.getExecutions({ ruleId, pageSize: 10 })
  .then((execData) => {
    setExecutions((execData.data ?? []).map((e) => ({
      /* ... existing mapping ... */
    })));
    setExecutionsError(false);
  })
  .catch(() => setExecutionsError(true));
```
Then in the executions section:
```tsx
<InlineError
  visible={executionsError}
  compact
  message="Couldn't load recent executions"
  retrying={executionsRetrying}
  onRetry={() => {
    setExecutionsRetrying(true);
    apiClient.getExecutions({ ruleId, pageSize: 10 })
      .then((execData) => {
        setExecutions(/* ... existing mapping ... */);
        setExecutionsError(false);
      })
      .catch(() => setExecutionsError(true))
      .finally(() => setExecutionsRetrying(false));
  }}
/>
```

This preserves the existing `loadRule()` reload semantics — when the rule is edited and `loadRule()` re-fires, executions are re-fetched alongside the rule data.

**Fix line 301 — Pending approval fetch with loading distinction:**
The original plan kept a silent catch here. However, in a deploy-safety context, there's a trust difference between "no pending approval exists" and "we couldn't check." A user might trigger a rule believing it will auto-execute when there's actually a pending approval they can't see.

Replace:
```typescript
apiClient.getPendingApprovalForRule(ruleId)
  .then((approvalData) => { setPendingApproval(approvalData as typeof pendingApproval); })
  .catch((e) => { console.error(e); });
```
With:
```typescript
const [approvalLoaded, setApprovalLoaded] = useState(false);

apiClient.getPendingApprovalForRule(ruleId)
  .then((approvalData) => {
    setPendingApproval(approvalData as typeof pendingApproval);
    setApprovalLoaded(true);
  })
  .catch(() => {
    setApprovalLoaded(true);
    // intentional: approval state is unknown but page remains functional
    // setPendingApproval stays null = "unknown" vs explicit "no approval"
  });
```
Then where pending approval is rendered, show a skeleton/loading state until `approvalLoaded` is true. This way the user sees "loading" → "no approval needed" or "loading" → "approval pending", never a false "no approval" state during the fetch.

**Fix line 329 — Confidence polling with correct condition:**
The current code only polls confidence when `rule?.mode === 'shadow'` and sets confidence to `null` otherwise. Wire to `usePoll` with the correct condition:

```typescript
const {
  data: confidence,
  isStale: confidenceStale,
  lastSuccessAt: confidenceLastSuccess,
  refresh: refreshConfidence,
} = usePoll(
  () => apiClient.getRuleConfidence(ruleId),
  30_000,
  !!ruleId && rule?.mode === 'shadow',
);
```

**Important**: When `enabled` flips from `true` to `false` (mode changes from shadow to live), `usePoll` does not reset `data`. Add a separate effect to clear confidence when mode changes:
```typescript
const { data: confidence, setData: setConfidence, ... } = usePoll(...);

useEffect(() => {
  if (rule?.mode !== 'shadow') {
    setConfidence(null);
  }
}, [rule?.mode, setConfidence]);
```
This uses `usePoll`'s returned `setData` to manually reset confidence to `null` when the mode changes away from shadow. Without this, stale confidence data from a previous shadow-mode session would remain visible.

Then render the stale banner:
```tsx
<StaleDataBanner
  visible={confidenceStale}
  onRetry={refreshConfidence}
  context="Confidence score"
  lastSuccessAt={confidenceLastSuccess}
/>
```

#### 5c. policies/new/page.tsx — Condition validation warnings
**File**: `apps/web/src/app/(dashboard)/policies/new/page.tsx`

If line 104 has a silent catch on condition validation, add inline feedback:
```typescript
apiClient.validatePolicyConditions(conditions)
  .then((warnings) => setValidationWarnings(warnings))
  .catch(() => setValidationWarnings(null));
```
Where `null` means "couldn't validate" vs `[]` meaning "no warnings":
```tsx
{validationWarnings === null && (
  <p className="text-xs text-content-tertiary">Condition validation unavailable</p>
)}
```

### Tests (write alongside implementation — TDD)

#### Unit Tests
- **policies/page**: Verify `totalRepoCount` renders "--" with tooltip when API fails; verify `effectiveCovered` fallback when null
- **rules/[id]/page**: Verify `executionsError` renders InlineError when fetch fails
- **rules/[id]/page**: Verify confidence polling only enabled when `rule.mode === 'shadow'`

### Success Criteria

#### Automated Verification
- [ ] All existing tests pass
- [ ] New unit tests pass
- [ ] TypeScript compiles (especially `number | null` change and CoverageBar guards)

#### Manual Verification
- [ ] Policies page: block GitHub API → see toast, repo count shows "--" with tooltip
- [ ] Policies page: verify CoverageBar doesn't crash when totalRepoCount is null
- [ ] Rule detail: block executions API → see animated inline error with retry spinner
- [ ] Rule detail: pending approval shows loading state before resolving
- [ ] Rule detail: confidence StaleDataBanner appears after 3 poll failures in shadow mode
- [ ] New policy: block validation API → see "Condition validation unavailable"

---

## Phase 6: Frontend P2 — Fix Cosmetic & Already-Covered Locations

### Overview
Handle the remaining lower-severity locations. Some get small fixes, some are confirmed acceptable as-is with lint-compliant comments.

### Implementation

#### 6a. rules/page.tsx — Team members fetch
**File**: `apps/web/src/app/(dashboard)/rules/page.tsx:336`

**Keep catch — add lint-compliant comment:**
```typescript
apiClient.getTeamMembers()
  .then((m: TeamMember[]) => {
    const map = new Map<string, TeamMember>();
    m.forEach((member) => map.set(member.userId, member));
    setMembers(map);
  })
  .catch(() => {
    // intentional: team member avatars are cosmetic — rules page is fully functional without them
  });
```

#### 6b. danger-tab.tsx — Admin list for ownership transfer
**File**: `apps/web/src/components/settings/danger-tab.tsx:34`

Replace:
```typescript
apiClient.getTeamMembers().then((members) => {
  setAdmins((members as TeamMember[]).filter((m) => m.role === 'admin'));
}).catch(() => {});
```
With:
```typescript
const [adminsError, setAdminsError] = useState(false);
const [adminsRetrying, setAdminsRetrying] = useState(false);

apiClient.getTeamMembers().then((members) => {
  setAdmins((members as TeamMember[]).filter((m) => m.role === 'admin'));
  setAdminsError(false);
}).catch(() => setAdminsError(true));
```
Then render with `retrying` prop:
```tsx
<InlineError
  visible={adminsError}
  compact
  message="Couldn't load team members for transfer"
  retrying={adminsRetrying}
  onRetry={() => {
    setAdminsRetrying(true);
    apiClient.getTeamMembers().then((members) => {
      setAdmins((members as TeamMember[]).filter((m) => m.role === 'admin'));
      setAdminsError(false);
    }).catch(() => setAdminsError(true))
      .finally(() => setAdminsRetrying(false));
  }}
/>
```

#### 6c. repo-switch-confirm.tsx — Visibility recovery
**File**: `apps/web/src/components/pr-health/repo-switch-confirm.tsx:198`

**Keep existing catch — add lint-compliant comment:**
```typescript
apiClient.getPrSwitchStatus().then((s) => {
  if (s && 'switchId' in s) updateFromStatus(s as SwitchStatusResponse);
}).catch((e) => {
  console.error(e);
  // intentional: stall detection (lastPhaseChangeRef) already provides visual feedback;
  // existing polling picks up status within seconds
});
```

#### 6d. policy-webhook-setup.tsx — Polling verification
**File**: `apps/web/src/components/settings/policy-webhook-setup.tsx`

**Already partially handled** — the component tracks `consecutiveErrors` and shows troubleshooting after 30s. Add lint-compliant comment to the catch:
```typescript
} catch {
  setConsecutiveErrors((e) => e + 1);
  // intentional: individual poll failures tracked via consecutiveErrors; stall UI shows after threshold
}
```

### Tests (write alongside implementation — TDD)

#### Unit Tests
- **danger-tab**: Verify `adminsError` renders InlineError when fetch fails, retry with `retrying` state works

### Success Criteria

#### Automated Verification
- [ ] All existing tests pass
- [ ] TypeScript compiles
- [ ] All catch blocks in this phase have non-empty bodies (lint-compliant)

#### Manual Verification
- [ ] Danger tab: block team API → see animated inline error with retry spinner
- [ ] Verify repo-switch-confirm stall detection still works (no regression)

---

## Phase 7: Enhance `usePoll` — Exponential Backoff + Early Warning

### Overview
Add exponential backoff to `usePoll` after 3+ consecutive errors, and add an early warning signal (`isWarning`) between errors 1-3 so users aren't left in 45-90 seconds of invisible staleness.

### Implementation

**File**: `apps/web/src/hooks/use-poll.ts`

The rewrite must preserve the existing `fnRef` pattern for stable callback identity, and use a `cancelled` flag to prevent orphaned timers on cleanup.

```typescript
import { useCallback, useEffect, useRef, useState } from 'react';

export function usePoll<T>(
  fn: () => Promise<T>,
  intervalMs: number,
  enabled: boolean = true,
) {
  const [data, setData] = useState<T | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<unknown>(null);
  const [isStale, setIsStale] = useState(false);
  const [isWarning, setIsWarning] = useState(false);
  const [lastSuccessAt, setLastSuccessAt] = useState<Date | null>(null);
  const consecutiveErrorsRef = useRef(0);
  const fnRef = useRef(fn);
  fnRef.current = fn;

  const execute = useCallback(async () => {
    try {
      const result = await fnRef.current();
      setData(result);
      setError(null);
      setIsStale(false);
      setIsWarning(false);
      setLastSuccessAt(new Date());
      consecutiveErrorsRef.current = 0;
    } catch (e) {
      setError(e);
      consecutiveErrorsRef.current += 1;
      if (consecutiveErrorsRef.current >= 3) {
        setIsStale(true);
        setIsWarning(false);
      } else if (consecutiveErrorsRef.current >= 1) {
        setIsWarning(true);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;

    const getInterval = () => {
      const errors = consecutiveErrorsRef.current;
      if (errors < 3) return intervalMs;
      return Math.min(intervalMs * Math.pow(2, errors - 2), 60_000);
    };

    const schedule = () => {
      timer = setTimeout(async () => {
        if (cancelled) return;
        await execute();
        if (!cancelled) schedule();
      }, getInterval());
    };

    const init = async () => {
      await execute();
      if (!cancelled) schedule();
    };
    void init();

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [enabled, execute, intervalMs]);

  return {
    data,
    loading,
    error,
    refresh: execute,
    setData,
    isStale,
    isWarning,
    lastSuccessAt,
  };
}
```

**Key design decisions:**
- **`fnRef.current` with `[]` deps on `execute`**: Prevents infinite re-renders when callers pass inline arrow functions. Matches the existing pattern at line 15-18 of the current hook.
- **`cancelled` flag**: Checked after `await execute()` and before `schedule()`. If the effect cleaned up during the async work, no new timer is scheduled. Prevents orphaned timers and state updates on unmounted components. Pattern matches `apps/web/src/hooks/use-pr-scan-polling.ts:55`.
- **`init()` awaits first execute before scheduling**: The initial `execute()` is awaited inside an `async init()` function, and `schedule()` only starts after it resolves. This prevents the init-to-first-schedule overlap (where the first timer fires while the initial fetch is still in flight). Note: manual `refresh()` calls can still overlap with a scheduled poll — this matches the existing `setInterval` behavior and is acceptable since `setData`/`setError` are idempotent React state setters.
- **`setTimeout` chains (not `setInterval`)**: Interval changes dynamically based on `consecutiveErrorsRef.current`. Each `schedule()` call reads the current error count.
- **`isWarning` (new)**: True when 1-2 consecutive errors have occurred. Components can show a subtle amber dot or opacity reduction on data to signal "this data might be slightly stale" — before the full `StaleDataBanner` threshold at 3 errors. This addresses the 45-90 second invisible staleness gap.
- **Backoff curve**: 0-2 errors → normal `intervalMs`. 3 errors → `intervalMs * 2`. 4 errors → `intervalMs * 4`. Capped at 60s. Any success resets to normal.
- **`refresh`** (manual retry) is the raw `execute` function — always runs at full speed regardless of backoff state. When a user clicks "Retry" on a `StaleDataBanner`, they get an immediate attempt.

**Usage of `isWarning`** — consuming components can optionally reduce opacity on data sections:
```tsx
const { data, isStale, isWarning, lastSuccessAt, refresh } = usePoll(fetchFn, 15_000);

<div className={cn(isWarning && !isStale && 'opacity-80 transition-opacity duration-500')}>
  {/* data content */}
</div>
<StaleDataBanner visible={isStale} onRetry={refresh} context="..." lastSuccessAt={lastSuccessAt} />
```

### Tests (write alongside implementation — TDD)

#### Unit Tests
- Verify normal polling at `intervalMs` when no errors
- Verify `isWarning` becomes true after 1 error, stays true at 2 errors
- Verify `isStale` becomes true at 3 errors, `isWarning` becomes false
- Verify interval doubles after 3 consecutive errors
- Verify interval caps at 60_000ms
- Verify interval resets to `intervalMs` after a success
- Verify `isStale` and `isWarning` both reset to false on success
- Verify `lastSuccessAt` updates on success, stays null on error
- Verify `enabled: false` stops polling and cleans up timers
- Verify cleanup during mid-flight `execute()` — no orphaned timers (mock setTimeout/clearTimeout)
- Verify `refresh()` executes immediately regardless of backoff state
- Verify no concurrent double-execution on mount — initial `execute()` completes before first scheduled poll starts
- Verify `consecutiveErrors` ref is not returned in the public API (only `isStale` and `isWarning`)

### Success Criteria

#### Automated Verification
- [ ] All existing `usePoll` consumers still work (approvals, rules, etc.)
- [ ] New backoff unit tests pass
- [ ] No "setState on unmounted component" warnings in React dev mode

#### Manual Verification
- [ ] With API blocked: verify polling slows down (check network tab — intervals increase)
- [ ] With API blocked: verify `isWarning` signal appears after first failure (subtle opacity change)
- [ ] With API blocked: verify `StaleDataBanner` appears after 3rd failure
- [ ] Restore API: verify polling immediately resumes at normal rate, warning clears
- [ ] Click Retry on StaleDataBanner: verify immediate attempt (no backoff delay)

---

## Phase 8: ESLint Rule + Triage Pass — Prevent Regression

### Overview
Add ESLint rules to flag empty catch blocks, then triage ~20+ additional locations that will be flagged. The `no-empty` rule flags all empty block statements (not just catches), so a triage pass is budgeted to add `// intentional:` comments where silence is justified and fix locations that genuinely need error handling.

### Implementation

**Important ESLint caveat**: The `no-empty` rule will NOT catch `.catch(() => {})` patterns — it explicitly skips blocks whose parent is a function (including `ArrowFunctionExpression`). Only `} catch {}` try/catch blocks are flagged. To catch the actual anti-pattern, use `no-restricted-syntax` with an AST selector targeting empty arrow functions inside `.catch()` calls.

#### 8a. Backend packages (ESLint v9 flat config)
**Files**: `apps/api/eslint.config.mjs`, `packages/shared/eslint.config.mjs`, `packages/db/eslint.config.mjs`

Add rules to each:
```javascript
import tseslint from 'typescript-eslint';

export default tseslint.config(
  { ignores: ['dist/**', 'node_modules/**'] },
  {
    files: ['src/**/*.ts'],
    extends: [tseslint.configs.base],
    rules: {
      'no-empty': ['error', { allowEmptyCatch: false }],
      'no-restricted-syntax': ['error', {
        selector: 'CallExpression[callee.property.name="catch"] > ArrowFunctionExpression[body.type="BlockStatement"][body.body.length=0]',
        message: 'Empty .catch() handler swallows errors. Add error handling or a // intentional: reason comment.',
      }],
    },
  },
);
```

#### 8b. Frontend package (ESLint v8 legacy config)
**File**: `apps/web/.eslintrc.json`

```json
{
  "extends": "next/core-web-vitals",
  "rules": {
    "no-empty": ["error", { "allowEmptyCatch": false }],
    "no-restricted-syntax": ["error", {
      "selector": "CallExpression[callee.property.name='catch'] > ArrowFunctionExpression[body.type='BlockStatement'][body.body.length=0]",
      "message": "Empty .catch() handler swallows errors. Add error handling or a // intentional: reason comment."
    }]
  }
}
```

**What this catches**: The `no-restricted-syntax` AST selector targets arrow functions with an empty block body (`body.body.length=0`) that are direct children of a `.catch()` call expression. This catches `.catch(() => {})` and `.catch((e) => {})` but NOT catches with content (comments make the block non-empty for parsing purposes, so `// intentional:` comments satisfy the rule).

**What this does NOT catch**: `.catch((e) => { console.error(e); })` patterns — these have a non-empty block. A `no-console` rule could catch these, but that has a much broader blast radius. For now, the code review process + the explicit lint message educating developers is the mitigation. If needed, a custom ESLint plugin could be added later to detect catch blocks whose only statement is `console.error/log/warn`.

#### 8c. Triage pass — fix or annotate all remaining locations
After enabling the rule, run `pnpm lint` across the monorepo. The validation review found ~20+ additional `.catch(() => {})` and `.catch((e) => { console.error(e); })` patterns beyond the 13 priority locations, including:

**Known additional locations to triage:**
- `apps/web/src/app/(dashboard)/dashboard/report/page.tsx:22` — combined summary+analytics fetch (has fallback UI at line 56 showing "Unable to load report data", add `// intentional` comment)
- `apps/web/src/components/settings/policy-webhook-config.tsx:50` — recent deliveries list shows blank on error (add `InlineError compact` or `// intentional: cosmetic`)
- `apps/web/src/components/settings/policy-webhook-activity.tsx:129` — activity table empty on load error (add `InlineError compact` or `// intentional: cosmetic`)
- `apps/web/src/components/settings/policy-webhook-activity.tsx:140` — `} catch {}` inside polling interval (add `// intentional: polling retries on next interval`)
- `apps/web/src/components/policies/webhook-security-banner.tsx:23` — `getPolicyWebhookStatus().catch(() => {})` — advisory banner fails to show (add `// intentional: banner is advisory, non-blocking`)
- `apps/web/src/app/(dashboard)/pr-health/onboarding/page.tsx:53` — GitHub health check (page has full error flow)
- `apps/web/src/hooks/use-pr-scan-polling.ts:82` — visibility recovery (scan polling has retry)
- `apps/web/src/components/onboarding/onboarding-scan-flow.tsx:161` — permission check (optional)
- `apps/web/src/components/onboarding/org-scan-reveal.tsx:238` — visibility recovery (polling handles it)
- `apps/web/src/components/onboarding/quick-start-flow.tsx:69` — falls back to `setStep('connect')`
- `apps/web/src/app/(dashboard)/approvals/page.tsx:102` — team members (cosmetic avatars)
- `apps/web/src/app/(dashboard)/dashboard/page.tsx:104` — rule names (cosmetic labels)
- `apps/web/src/components/rule-builder/time-constraints-editor.tsx:47` — business hours (cosmetic hint)
- `apps/web/src/components/settings/profile-tab.tsx:112,119` — session update (secondary side-effect)
- `apps/web/src/components/dashboard/sidebar.tsx:174` — org profile (cosmetic avatar)

**Triage rules:**
- If the catch already has a fallback UI or error flow: add `// intentional: {reason}` comment
- If the data is purely cosmetic (avatars, labels, counts that don't affect functionality): add `// intentional: cosmetic enhancement only`
- If the catch should have error handling but was missed: fix it using `showErrorToast`, `InlineError`, or the `useApiCall` hook
- If `no-empty` flags empty blocks that are NOT catches (empty `if` bodies, `finally` blocks): fix those too or add justification comments

**Budget**: ~2-3 hours for the triage pass. The `no-empty` rule flags ALL empty block statements (not just catches) — empty `if` bodies, `finally` blocks, etc. Initial lint run may surface ~30-50 violations across the monorepo. Most need only a `// intentional:` comment, but budget extra time for the broader blast radius.

### Tests (write alongside implementation — TDD)

#### Validation
- Run `pnpm lint` at root — should pass with zero violations
- Verify the rule catches a newly introduced empty catch (manual test: add `.catch(() => {})` to a file, run lint, confirm it fails, remove it)

### Success Criteria

#### Automated Verification
- [ ] `pnpm lint` passes across all packages with zero violations
- [ ] No empty blocks remain (all have either error handling or `// intentional:` comments)

#### Manual Verification
- [ ] Add a test `.catch(() => {})` to any file → confirm lint fails → remove it

---

## Testing Strategy

Tests are integrated into each phase above (TDD approach). Summary:

| Phase | Test Type | What's Tested |
|-------|-----------|---------------|
| 1 | Unit | Backend catch-and-log behavior, notification enqueuing |
| 2 | Unit | InlineError animation, visible prop, backward compatibility |
| 3 | Unit | `useApiCall` hook — all modes, retry, loading states, stale closure prevention |
| 4 | Unit | Optimistic rollback with debounce, retrying states, URL param preservation |
| 5 | Unit | Null state rendering, CoverageBar guards, confidence polling condition |
| 6 | Unit | Danger tab error/retrying state |
| 7 | Unit | Exponential backoff timing, early warning, stale detection, cleanup safety |
| 8 | Lint | ESLint rule validation across monorepo, triage of ~20+ additional locations |

Use the `manage-tests` skill when implementing test files for each phase.

## Performance Considerations

- **Exponential backoff** (Phase 7) reduces server load during outages — beneficial for both client and API
- **Debounced saves** (Phase 4a) reduce API calls from rapid UI interactions
- **`useApiCall` hook** adds negligible overhead — refs + one `useEffect` per usage
- **No new network requests** — all changes modify handling of existing requests
- **Toast deduplication** in `showErrorToast` prevents toast spam when multiple sections fail simultaneously (errors share toast IDs by status code)
- **InlineError animation** uses Framer Motion's GPU-accelerated transforms — no layout thrashing

## Migration Notes

- No database migrations required
- No API contract changes
- Frontend changes are all backwards-compatible (existing behavior is improved, not replaced)
- The `totalRepoCount` type change from `number` to `number | null` requires an explicit `!== null` check in the render guard (TypeScript does not narrow via `> 0` comparisons) and a null-safe `effectiveCovered` computation
- `InlineError` gains an optional `visible` prop — defaults to `true` for backward compatibility
- `usePoll` gains `isWarning` in return type — existing destructures are unaffected (new field is additive)
- `usePoll` changes `consecutiveErrors` from reactive state to internal ref — it is no longer returned. No current consumer destructures it (verified via grep). The derived values `isStale` and `isWarning` replace it in the public API

## References

- Issue: [#230](https://github.com/Okekejr/tinyops/issues/230)
- Business review: `.context/issue-230-business-review.md`
- Consumer review: `.context/issue-230-consumer-review.md`
- UX review: `.context/issue-230-ux-review.md`
- Error infrastructure: `apps/web/src/lib/format-error.ts`, `apps/web/src/lib/error-toast.ts`
- Model pages: `apps/web/src/app/(dashboard)/approvals/page.tsx`, `apps/web/src/app/(dashboard)/team/page.tsx`
- Cleanup reference for Phase 8 triage: `apps/web/src/hooks/use-pr-scan-polling.ts` (cancelled flag pattern)
