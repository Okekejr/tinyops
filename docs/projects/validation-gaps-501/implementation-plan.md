## AI Context Summary

- **Purpose**: Fix 9 frontend validation gaps — double-submit, input bounds, regex, and form handling
- **Use When**: Implementing issue #501
- **Key Components**: policies/new page, waitlist-form, organization-tab, transfer-ownership-dialog, unsubscribe page, use-pr-scan-polling, violations page, policies list page
- **Critical Dependencies**: None (all frontend, no API/DB changes)
- **Common Patterns**: useRef synchronous lock, sessionStorage persistence, input normalization
- **Related Files**: apps/web/src/hooks/, apps/web/src/app/(dashboard)/policies/, apps/web/src/components/settings/, apps/web/src/components/marketing/

# [GAP] Validation Gaps: Input Bounds, Double-Submit, and Form Handling

**Issue**: [#501](https://github.com/Okekejr/tinyops/issues/501)
**Branch**: `feature/issue-501`
**Estimated Effort**: 4-5 hours

## Skills To Be Used

- **manage-tests**: Use when implementing test files for email validation (Phase 2)

## Overview

Multiple forms and interactive components lack proper input validation, double-submit protection, or handle edge cases poorly. This causes: duplicate policy creation, weakened safety on destructive operations, invalid data reaching the backend, and confusing user experiences.

All 9 items are fixed in this plan. Nothing is deferred.

## Current State Analysis

### Key Discoveries:
- `apps/web/src/app/(dashboard)/policies/new/page.tsx:252-287` — `handleCreate` only checks `isCreateReady`, not `creating` state. The keyboard shortcut at line 316-318 calls `handleCreate()` without any lock.
- `apps/web/src/hooks/use-pr-scan-polling.ts:248-273` — `start()` has no guard against concurrent invocation. `setRunning(true)` at line 261 is async (React batched).
- `apps/web/src/components/settings/transfer-ownership-dialog.tsx:322-333` — Both `aria-invalid` and button `disabled` use `.toLowerCase()` comparison.
- `apps/web/src/components/settings/organization-tab.tsx:103` — Regex `/^[a-z0-9][a-z0-9-]*[a-z0-9]$/` passes `my--org`. The `canSave` guard at line 125 doesn't check regex validity.
- `apps/web/src/components/marketing/waitlist-form.tsx:107-156` — `setFormState('submitting')` at line 118 is async; no ref guard.
- `apps/web/src/components/marketing/waitlist-form.tsx:96` — Regex `/^[^\s@]+@[^\s@]+\.[^\s@]+$/` accepts `a@b.c`.
- `apps/web/src/app/unsubscribe/[token]/page.tsx:71` — Regex has `/i` flag but API expects lowercase tokens.
- `apps/web/src/app/(dashboard)/policies/page.tsx:70-72` — `parseInt` with no upper bound. Self-heals at line 225-227 but wastes an API call.
- `apps/web/src/app/violations/[id]/page.tsx:95,150-184` — `cooldownSeconds` initialized to 0, lost on refresh.
- `apps/web/src/app/(dashboard)/policies/page.tsx:93` — Existing `bulkActionInFlightRef` uses the same ref-guard pattern we are applying elsewhere.

### Cross-Cutting Root Cause:
Items #2, #3, and #8 share the same bug pattern: React's batched state updates mean `useState`-based guards (`if (loading) return`) have a race window where rapid actions bypass the check. The fix is always a synchronous `useRef` lock, declared at component/hook scope, set before the async call, and released in a `finally` block.

## What We're NOT Doing

- No API/backend changes (all fixes are frontend-only)
- No new dependencies
- No database migrations
- No design system component changes (using existing primitives)
- No "Did you mean @gmail.com?" email suggestion feature (out of scope for a bug fix PR)
- No shared `useGuardedAction` hook — each call site has unique guard conditions (debounce, readiness checks) that make a generic hook add complexity without benefit. Inline refs are simpler and match the existing codebase pattern (`bulkActionInFlightRef`).

## Implementation Approach

1. **Phase 1**: P0/P1 fixes (policy double-submit, scan debounce, transfer ownership, slug regex)
2. **Phase 2**: P2 fixes (waitlist form, email regex, token normalization, page bounds, cooldown persistence)

---

## Phase 1: P0 and P1 Fixes

### Overview
Fix the ship-blocking and high-value items: policy double-submit, scan debounce, transfer ownership exact-match, and slug validation.

### Implementation:

#### 1. Policy Creation Double-Submit (Item #2 — P0)
**File**: `apps/web/src/app/(dashboard)/policies/new/page.tsx`
**Changes**: Add ref-based lock to `handleCreate` and keyboard shortcut handler. Ensure button reads from both state and ref for immediate visual feedback.

**Add** at component scope (near other refs):
```typescript
const creatingRef = useRef(false);
```

**Modify** `handleCreate` (line 252-287):
```typescript
const handleCreate = useCallback(async () => {
  if (!isCreateReady || creatingRef.current) return;
  creatingRef.current = true;
  setCreating(true);
  setError('');
  setFieldErrors(null);
  try {
    const policy = await apiClient.createPolicy({
      name: name.trim(), type: policyType, enforcementLevel,
      conditions: {
        logic,
        conditions: conditions.filter((c) => c.provider && c.check && c.operator)
          .map((c) => ({
            provider: c.provider, check: c.check, operator: c.operator,
            ...(c.value ? { value: isNaN(Number(c.value)) ? c.value : Number(c.value) } : {}),
          })),
        dataUnavailableBehavior,
      },
      repos, message: message || undefined, templateId,
    });
    setCreatedPolicy(policy);
    setStep(5);
    window.history.replaceState(null, '', `/policies/new?created=${policy.id}`);
  } catch (e) {
    const err = e as ApiError;
    if (err.details && Object.keys(err.details).length > 0) {
      setError('__structured__');
      setFieldErrors(err.details as Record<string, string>);
    } else {
      setError(err.message || 'Failed to create policy');
      setFieldErrors(null);
    }
    requestAnimationFrame(() => errorRef.current?.focus());
  } finally {
    creatingRef.current = false;
    setCreating(false);
  }
}, [isCreateReady, name, policyType, enforcementLevel, logic, conditions, repos, message, templateId, dataUnavailableBehavior]);
```

**Modify** keyboard handler (line 316-318):
```typescript
if (e.key === 'Enter' && e.metaKey && isCreateReady && !creatingRef.current) {
  e.preventDefault();
  handleCreate();
}
```

**Modify** the Create Policy button's `disabled` prop (line ~713) to also check the ref for immediate synchronous feedback:
```tsx
disabled={creating || !isCreateReady}
```
Note: Since `creatingRef.current = true` and `setCreating(true)` fire in the same synchronous block inside `handleCreate`, and the button already checks `creating` state, the state-based disabled is sufficient for visual purposes — the ref only guards against the sub-frame race in the keyboard handler. The button's `disabled={creating || !isCreateReady}` remains unchanged because `creating` will be true by the next render.

**Accessibility**: The button already has `loading={creating}` which renders a spinner. Add `aria-busy={creating}` to the button for screen reader announcement:
```tsx
<Button
  variant="accent"
  size="sm"
  disabled={creating || !isCreateReady}
  loading={creating}
  aria-busy={creating}
  onClick={handleCreate}
>
```

#### 2. PR Scan Debounce (Item #8 — P1)
**File**: `apps/web/src/hooks/use-pr-scan-polling.ts`
**Changes**: Add ref-based guard and debounce to `start()`. Reuse existing `runningRef` (already declared at line 87, synced via `useEffect` at line 90).

**Note**: `runningRef` already exists in this file at line 87 (`const runningRef = useRef(false)`) with a sync effect at line 90 (`useEffect(() => { runningRef.current = running; }, [running])`). Do NOT redeclare it. Only add `startingRef` and `lastStartRef`:

**Add** at hook scope (near other refs):
```typescript
const startingRef = useRef(false);
const lastStartRef = useRef(0);
```

**Define** debounce constant at module level (top of file, outside the hook):
```typescript
const START_DEBOUNCE_MS = 2000;
```

**Modify** `start` (line 248-273):
```typescript
const start = useCallback((repo: string) => {
  if (startingRef.current || runningRef.current) return;
  const now = Date.now();
  if (now - lastStartRef.current < START_DEBOUNCE_MS) return;

  startingRef.current = true;
  lastStartRef.current = now;
  cancelledRef.current = false;
  pollFailCountRef.current = 0;
  notFoundCountRef.current = 0;
  startTimeRef.current = Date.now();
  lastProgressRef.current = { scanned: 0, at: Date.now() };
  setPhase('connecting');
  setProgress(null);
  setResult(null);
  setError(null);
  setPartial(false);
  setPartialReason(null);
  setStallLevel('none');
  setRunning(true);
  setInterrupted(false);
  setLastSnapshot(null);

  apiClient.startPrScan(repo).then(() => {
    startPolling();
  }).catch((err) => {
    const msg = err instanceof Error ? err.message : 'Failed to start scan';
    setError(msg);
    setRunning(false);
    onErrorRef.current?.(msg);
  }).finally(() => {
    startingRef.current = false;
  });
}, [startPolling]);
```

Key design decisions:
- `runningRef` (existing, line 87) is used instead of `running` state to avoid adding `running` to the dep array, which would cause the `start` function identity to change every time `running` toggles (breaking consumers holding stale refs).
- The existing `useEffect` at line 90 syncs `runningRef.current = running` with a one-tick delay — acceptable because `startingRef` provides the primary sub-frame guard.
- `START_DEBOUNCE_MS` is declared at module level (not inline) per QR-013 spirit.
- The dep array remains `[startPolling]` — stable.

**Debounce feedback to consumers**: The debounce window only matters when `running` is false (between rapid `start()` calls before the first one sets `running = true`). Once `setRunning(true)` fires inside `start()`, the button is disabled by `running` anyway. The consuming component should disable the scan button with `disabled={running}` (already the case). No additional `isRecentlyStarted` computed value is needed — the 2s debounce is purely a backend protection guard, and from the user's perspective, the button transitions to disabled via `running` state within the same frame as `start()` being called.

#### 3. Transfer Ownership Case-Sensitive (Item #5 — P1)
**File**: `apps/web/src/components/settings/transfer-ownership-dialog.tsx`
**Changes**: Exact-case match, explicit instructional copy, character-level hint, input trimming.

**Modify** the instruction text (line ~309-312). Replace:
```tsx
<p className="text-xs text-content-secondary">
  Type <span className="font-mono font-medium text-content-primary">{orgSlug}</span> to confirm
</p>
<p className="text-2xs text-content-tertiary">This is your organization&#39;s unique identifier.</p>
```

With:
```tsx
<p className="text-xs text-content-secondary">
  Type exactly as shown (case-sensitive): <span className="font-mono font-medium text-content-primary bg-surface-secondary px-1.5 py-0.5 rounded">{orgSlug}</span>
</p>
<p className="text-2xs text-content-tertiary" id="type-slug-instruction">
  This is your organization&#39;s unique slug. It must match exactly, including lowercase letters.
</p>
```

**Modify** the input's onChange to trim trailing whitespace (handles paste from Slack/docs). Use `trimEnd()` to only strip trailing whitespace — more forgiving for typing flow while still catching the Slack paste case:
```tsx
onChange={(e) => setConfirmInput(e.target.value.trimEnd())}
```

**Modify** `aria-invalid` (line 322):
```tsx
aria-invalid={confirmInput.length > 0 && confirmInput !== orgSlug}
```

**Modify** button `disabled` (line 333):
```tsx
disabled={confirmInput !== orgSlug}
```

**Add** character-level amber hint below the input (before the closing `</div>` at line ~324):
```tsx
{confirmInput.length > 0 && confirmInput !== orgSlug && confirmInput.toLowerCase() === orgSlug.slice(0, confirmInput.length).toLowerCase() && (
  <p className="text-xs text-amber-500 mt-1.5 flex items-center gap-1">
    <span className="shrink-0">Case mismatch</span>
    <span className="text-content-tertiary">—</span>
    <span>type exactly: <span className="font-mono font-medium">{orgSlug}</span></span>
  </p>
)}
```

Note: Uses `text-xs` (verified Tailwind class) instead of `text-2xs`. The hint compares character-by-character using `.slice(0, confirmInput.length)` so it appears as soon as the first character has wrong case, not only when the full string is typed.

**Accessibility**: The input already has `aria-describedby="type-slug-instruction"`. The `aria-invalid` update ensures screen readers announce invalid state on case mismatch.

#### 4. Slug Regex — Block Consecutive Hyphens (Item #4 — P1)
**File**: `apps/web/src/components/settings/organization-tab.tsx`
**Changes**: Auto-collapse consecutive hyphens in onChange, add regex check to `canSave`, add brief explanatory hint, fix the length gap.

**Change 1** — Modify the slug input's onChange handler to collapse consecutive hyphens:
```typescript
onChange={(e) => {
  const cleaned = e.target.value
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, '')
    .replace(/-{2,}/g, '-');
  setSlug(cleaned);
  setSlugManuallyEdited(true);
  setShowSlugConfirm(false);
}}
```

**Change 2** — Add state for the collapse hint:
```typescript
const [showCollapseHint, setShowCollapseHint] = useState(false);
const collapseHintTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
```

**Change 3** — Show hint when collapse occurs (modify the onChange to detect it):
```typescript
onChange={(e) => {
  const raw = e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '');
  const cleaned = raw.replace(/-{2,}/g, '-');
  if (cleaned !== raw) {
    setShowCollapseHint(true);
    if (collapseHintTimerRef.current) clearTimeout(collapseHintTimerRef.current);
    collapseHintTimerRef.current = setTimeout(() => setShowCollapseHint(false), 3000);
  }
  setSlug(cleaned);
  setSlugManuallyEdited(true);
  setShowSlugConfirm(false);
}}
```

**Change 4** — Render the hint below the slug input (conditionally):
```tsx
{showCollapseHint && (
  <p className="text-xs text-content-tertiary mt-1 animate-in fade-in duration-150">
    Consecutive hyphens merged automatically
  </p>
)}
```

**Change 5** — Fix `canSave` to block save for invalid slugs AND require minimum length (line 125):

**Current**:
```typescript
const canSave = isDirty && !saving && name.trim().length >= 2 && slugStatus !== 'taken';
```

**New**:
```typescript
const isSlugValid = slug.length >= 3 && /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(slug);
const canSave = isDirty && !saving && name.trim().length >= 2 && slugStatus !== 'taken' && (!isSlugDirty || isSlugValid);
```

Note: The guard is `!isSlugDirty || isSlugValid` — if the user hasn't touched the slug, we don't block save (the existing slug is valid). If they have modified it, the new slug must pass the regex AND be at least 3 chars. This closes the gap where a 2-char slug like `a-` could pass.

**Cleanup**: Clear the hint timer on unmount:
```typescript
useEffect(() => {
  return () => { if (collapseHintTimerRef.current) clearTimeout(collapseHintTimerRef.current); };
}, []);
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- Policy creation: Verify `handleCreate` cannot be called while `creatingRef.current` is true
- Scan start: Verify `start()` returns early if called within 2s debounce window
- Scan start: Verify `start()` returns early if `runningRef.current` is true

#### Manual Verification Tests:
- Policy creation: Press Cmd+Enter rapidly 5 times — only 1 policy created, button shows spinner immediately
- Scan: Click "Scan" button rapidly — only 1 scan starts, button disabled via `running` state
- Transfer ownership: Type slug in UPPERCASE — button stays disabled, amber "Case mismatch" hint shown immediately on first wrong-case character
- Transfer ownership: Paste slug with trailing space — trimmed, works correctly
- Slug: Type `my--org` — auto-collapses to `my-org`, brief hint appears and fades after 3s

### Success Criteria:

#### Automated Verification:
- [ ] TypeScript compiles without errors (`pnpm --filter @tinyops/web tsc --noEmit`)
- [ ] ESLint passes
- [ ] No console errors in test runs

#### Manual Verification:
- [ ] Rapid Cmd+Enter on policy creation page creates exactly 1 policy
- [ ] Button shows spinner/loading state immediately on Cmd+Enter
- [ ] Rapid scan button clicks start exactly 1 scan
- [ ] Scan button disabled via `running` state immediately after scan starts
- [ ] Transfer ownership requires exact case match with explicit instructional copy
- [ ] Slug input collapses consecutive hyphens with transient hint
- [ ] Slug save blocked when format is invalid or length < 3

---

## Phase 2: P2 Fixes

### Overview
Fix the remaining items: waitlist double-submit, email regex, token normalization, page bounds, and cooldown persistence.

### Implementation:

#### 1. Waitlist Form Double-Submit (Item #3)
**File**: `apps/web/src/components/marketing/waitlist-form.tsx`
**Changes**: Add ref-based guard at top of `handleSubmit`. Button already has `disabled={formState === 'submitting'}` for visual feedback.

**Add** at component scope (near other refs/state):
```typescript
const submittingRef = useRef(false);
```

**Modify** `handleSubmit` (line 107-156):
```typescript
const handleSubmit = async (e: React.FormEvent) => {
  e.preventDefault();
  if (submittingRef.current) return;

  const validationError = validateEmail(email);
  if (validationError) {
    setEmailError(validationError);
    return;
  }

  submittingRef.current = true;
  setErrorMessage('');
  setEmailError('');
  setFormState('submitting');
  trackEvent('waitlist_form_submit');

  try {
    const honeypotField = (e.target as HTMLFormElement).querySelector<HTMLInputElement>('[name="company_url"]');
    const res = await fetch('/api/waitlist', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: email.trim(),
        source: getSource(),
        honeypot: honeypotField?.value || '',
      }),
    });

    if (res.status === 429) {
      const data = await res.json().catch(() => ({}));
      setFormState('rate-limited');
      setErrorMessage(data.error || 'Too many attempts. Try again in a few minutes.');
      return;
    }

    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      setFormState('error');
      setErrorMessage(data.error || 'Something went wrong. Please try again.');
      return;
    }

    const data = await res.json();
    setSignupCount(data.count);
    setFormState('success');
    trackEvent('waitlist_signup_success');
    try { localStorage.setItem(STORAGE_KEY, 'true'); } catch { /* private browsing */ }
  } catch {
    setFormState('error');
    setErrorMessage('Network error. Please check your connection and try again.');
  } finally {
    submittingRef.current = false;
  }
};
```

**Visual feedback**: The existing `disabled={formState === 'submitting'}` on the button provides immediate visual feedback once `setFormState('submitting')` renders. Since `submittingRef.current = true` and `setFormState('submitting')` fire in the same synchronous block, the button will show disabled state on the next frame. Add `aria-busy` to the form:
```tsx
<form
  ref={formRef}
  onSubmit={handleSubmit}
  className="flex flex-col gap-4"
  noValidate
  aria-busy={formState === 'submitting'}
>
```

#### 2. Email Regex (Item #6)
**File**: `apps/web/src/components/marketing/waitlist-form.tsx`
**Changes**: Replace the regex-only validation with a structured function that provides specific, actionable error messages.

**Replace** the existing `validateEmail` function (line 94-98):
```typescript
const validateEmail = (value: string): string => {
  if (!value) return '';
  const trimmed = value.trim();
  if (!trimmed.includes('@')) return 'Enter a valid email address';
  const [local, domain] = trimmed.split('@');
  if (!local || !domain || !domain.includes('.')) return 'Enter a valid email address';
  if (/\.\./.test(domain)) return 'Remove the extra dot in your email domain';
  const tld = domain.split('.').pop() || '';
  if (tld.length < 2) return 'Your email domain looks incomplete (e.g., .co, .com)';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(trimmed)) return 'Enter a valid email address';
  return '';
};
```

Key differences from previous version:
- "Remove the extra dot in your email domain" — actionable, tells user exactly what to fix
- "Your email domain looks incomplete (e.g., .co, .com)" — suggests the fix with examples
- "Enter a valid email address" — generic fallback only for structural failures

The error messages appear as inline text below the email input (the existing `emailError` state and its rendering at line ~248 already handle this with `role="alert"` semantics for screen readers).

#### 3. Unsubscribe Token Normalization (Item #7)
**File**: `apps/web/src/app/unsubscribe/[token]/page.tsx`
**Changes**: Normalize token to lowercase at component level. Update ALL 7 usages. Canonicalize URL.

**At component level** (near the top of the component, after extracting `token` from params):
```typescript
const normalizedToken = token.toLowerCase();
```

**Canonicalize URL on mount** — if the original token had uppercase characters, redirect to the normalized URL so the browser URL bar matches what the API sees:
```typescript
useEffect(() => {
  if (token !== normalizedToken) {
    router.replace(`/unsubscribe/${normalizedToken}${categoryParam ? `?c=${categoryParam}` : ''}`, { scroll: false });
  }
}, [token, normalizedToken, router, categoryParam]);
```

**Update ALL occurrences** of `token` in API/URL contexts to `normalizedToken`:
1. Line 67: `router.replace(\`/unsubscribe/${normalizedToken}...\`)` (URL display)
2. Line 71: Regex validation uses `normalizedToken` (drop the `/i` flag): `if (!/^[a-f0-9]{64}$/.test(normalizedToken))`
3. Line 77: Fetch URL uses `normalizedToken`
4. Line 148: Any other fetch/update call uses `normalizedToken`
5. Line 167-168: Preference update API calls use `normalizedToken`
6. Line 198: Any additional API endpoint uses `normalizedToken`
7. Line 404: If present, uses `normalizedToken`

The `fetchPreferences` callback's dependency changes from `[token, categoryParam]` to `[normalizedToken, categoryParam]`.

#### 4. Page Param Upper Bound (Item #1)
**File**: `apps/web/src/app/(dashboard)/policies/page.tsx`
**Changes**: Clamp page to a reasonable maximum. Sync URL when clamped.

**Current** (line 70-72):
```typescript
const [page, setPage] = useState(() => {
  const p = parseInt(searchParams.get('page') ?? '1', 10);
  return p > 0 ? p : 1;
});
```

**New** — define constant at module level:
```typescript
const MAX_PAGE = 1000;
```

**New** state initializer:
```typescript
const [page, setPage] = useState(() => {
  const p = parseInt(searchParams.get('page') ?? '1', 10);
  if (isNaN(p) || p < 1) return 1;
  return Math.min(p, MAX_PAGE);
});
```

**URL synchronization** — the existing code at line 187-196 already has a URL sync effect using `window.history.replaceState` that fires whenever `page` changes (deps include `[filter, debouncedQuery, page]`). This existing effect will automatically write the clamped page value to the URL after the initializer runs. No new URL sync `useEffect` is needed — the existing mechanism covers this case:
1. User arrives at `?page=999999999`
2. Initializer clamps to 1000
3. Existing URL sync effect fires, writes `?page=1000` to URL via `window.history.replaceState`
4. If page 1000 has no data, self-heal at line 225-227 sets `page = totalPages`
5. Existing URL sync effect fires again, writes `?page={totalPages}` to URL

No competing `router.replace` call is added — using a single URL sync mechanism avoids duplicate re-renders and maintainability confusion.

Note: `MAX_PAGE = 1000` is chosen because at 20 items per page, this supports 20,000 policies — well beyond any realistic org. More conservative than the original 10,000 while still being generous.

#### 5. Retry Cooldown Persistence (Item #9)
**File**: `apps/web/src/app/violations/[id]/page.tsx`
**Changes**: Persist cooldown timestamp in sessionStorage, resume on mount with contextual explanation.

**Define** constants at module level (outside component):
```typescript
const COOLDOWN_DURATION = 30;
```

**Compute** storage key with `useMemo` for referential stability:
```typescript
const cooldownStorageKey = useMemo(() => `tinyops-retry-cooldown-${id}`, [id]);
```

**Add** state for tracking whether cooldown was loaded from storage:
```typescript
const [wasPersistedCooldown, setWasPersistedCooldown] = useState(false);
```

**Replace** the cooldown state initializer (line 95):
```typescript
const [cooldownSeconds, setCooldownSeconds] = useState(() => {
  if (typeof window === 'undefined') return 0;
  try {
    const stored = sessionStorage.getItem(`tinyops-retry-cooldown-${id}`);
    if (!stored) return 0;
    const ts = parseInt(stored, 10);
    if (isNaN(ts)) return 0;
    const elapsed = Math.floor((Date.now() - ts) / 1000);
    const remaining = COOLDOWN_DURATION - elapsed;
    if (remaining > 0) return remaining;
    return 0;
  } catch {
    return 0;
  }
});
```

**Set** the persisted flag on mount (inside a useEffect, not the initializer):
```typescript
useEffect(() => {
  if (cooldownSeconds > 0) {
    setWasPersistedCooldown(true);
  }
  // eslint-disable-next-line react-hooks/exhaustive-deps
}, []); // Only on mount — check initial value
```

**Start** countdown interval on mount if persisted cooldown exists:
```typescript
useEffect(() => {
  if (cooldownSeconds > 0 && !cooldownRef.current) {
    cooldownRef.current = setInterval(() => {
      setCooldownSeconds((prev) => {
        if (prev <= 1) {
          if (cooldownRef.current) clearInterval(cooldownRef.current);
          cooldownRef.current = null;
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
  }
  return () => {
    if (cooldownRef.current) clearInterval(cooldownRef.current);
    cooldownRef.current = null;
  };
  // eslint-disable-next-line react-hooks/exhaustive-deps
}, []); // Run once on mount to resume persisted cooldown
```

**Modify** `handleRetryEvaluation` — write to sessionStorage INSIDE the `finally` block (line 171-184):
```typescript
} finally {
  setRetrying(false);
  setCooldownSeconds(COOLDOWN_DURATION);
  setWasPersistedCooldown(false);
  try { sessionStorage.setItem(cooldownStorageKey, String(Date.now())); } catch { /* private browsing - no-op */ }
  if (cooldownRef.current) clearInterval(cooldownRef.current);
  cooldownRef.current = setInterval(() => {
    setCooldownSeconds((prev) => {
      if (prev <= 1) {
        if (cooldownRef.current) clearInterval(cooldownRef.current);
        cooldownRef.current = null;
        return 0;
      }
      return prev - 1;
    });
  }, 1000);
}
```

**Cleanup** — remove storage key when cooldown expires:
```typescript
useEffect(() => {
  if (cooldownSeconds === 0) {
    try { sessionStorage.removeItem(cooldownStorageKey); } catch { /* private browsing - no-op */ }
    setWasPersistedCooldown(false);
  }
}, [cooldownSeconds, cooldownStorageKey]);
```

**Render** contextual explanation when cooldown was loaded from storage — add near the retry button:
```tsx
{cooldownSeconds > 0 && wasPersistedCooldown && (
  <p className="text-xs text-content-tertiary mt-1">
    Previous retry attempted — cooldown resets in {cooldownSeconds}s
  </p>
)}
```

**ESLint compliance for empty catch blocks**: The `catch { /* private browsing - no-op */ }` blocks include a comment body. If the ESLint rule (`no-restricted-syntax` for empty catch) matches on catch blocks with only comments, add a minimal no-op statement:
```typescript
catch (_) { void 0; /* sessionStorage unavailable in private browsing */ }
```
Verify during implementation which form passes the lint rule and use that consistently.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- Email validation: `a@b.c` → returns "Your email domain looks incomplete (e.g., .co, .com)"
- Email validation: `test@domain..com` → returns "Remove the extra dot in your email domain"
- Email validation: `user@gmail.com` → returns empty string (valid)
- Email validation: `user@company.co.uk` → returns empty string (valid)
- Email validation: `user+tag@company.com` → returns empty string (valid)
- Email validation: empty string → returns empty string
- Email validation: `noatsign` → returns "Enter a valid email address"

#### Manual Verification Tests:
- Waitlist form: Double-click submit rapidly — only 1 submission, button disabled immediately
- Unsubscribe: Visit `/unsubscribe/ABCDEF...` (uppercase) — URL canonicalizes to lowercase, page works
- Policies list: Visit `?page=999999999` — URL updates to clamped value, shows last valid page
- Violations: Retry → refresh page → cooldown still active with "Previous retry attempted" message
- Violations: Wait for cooldown to expire → message disappears, retry button re-enabled

### Success Criteria:

#### Automated Verification:
- [ ] TypeScript compiles without errors
- [ ] ESLint passes (including empty-catch rule)
- [ ] Email validation tests pass

#### Manual Verification:
- [ ] Waitlist form cannot double-submit (rapid clicks)
- [ ] Email `a@b.c` rejected with "Your email domain looks incomplete"
- [ ] Email `user@domain..com` rejected with "Remove the extra dot"
- [ ] Uppercase unsubscribe tokens redirect to lowercase URL and load correctly
- [ ] `?page=999999999` clamps and URL updates
- [ ] Retry cooldown persists across page refresh with contextual message
- [ ] Cooldown cleanup on expiry (sessionStorage key removed)

---

## Testing Strategy

Tests are written alongside implementation (TDD):
- **Phase 1**: Manual verification of double-submit prevention (keyboard + mouse), scan debounce, transfer ownership UX
- **Phase 2**: Unit tests for email validation function, manual verification of remaining items

Use the `manage-tests` skill (planning mode) when specifying tests for each phase.

## Performance Considerations

- `useRef` guards have zero render cost (no re-renders triggered)
- `runningRef.current = running` sync at render level is O(1) with no allocation
- `sessionStorage` reads are synchronous but fast (~1ms for simple key lookups)
- Page param clamping eliminates one unnecessary API call for out-of-bounds pages
- Scan debounce (2s) prevents unnecessary backend compute
- URL sync effects use `router.replace` (no history entry, no re-mount)

## Quality Rules Compliance (REQUIRED)

| Rule | Relevant? | How Satisfied |
|------|-----------|---------------|
| QR-001: No sequential loop updates | No | No DB operations in this PR |
| QR-002: All queries must have limits | No | No new queries |
| QR-003: No raw parseInt | **Yes** | Page param now has `isNaN()` check + `Math.min()` bound. Cooldown `parseInt` is inside try/catch with fallback to 0. |
| QR-004: JSONB typed access | No | No JSONB access |
| QR-005: Rate limiting fail closed | No | No rate limiting changes |
| QR-006: Dedup/idempotency TTL | No | No dedup mechanisms |
| QR-007: Token validation format | **Yes** | Unsubscribe token regex drops `/i` flag, uses strict `/^[a-f0-9]{64}$/` after lowercase normalization |
| QR-008: Public endpoints rate limiting | No | No endpoint changes |
| QR-009: Fire-and-forget logging | **Yes** | Empty catch blocks use `catch (_) { void 0; /* explanation */ }` to satisfy ESLint rule while being intentional no-ops for sessionStorage/localStorage failures |
| QR-010: Loops/waits must have timeouts | No | No new loops/waits (countdown interval has natural termination at 0) |
| QR-011: DB commit before side-effects | No | No DB commits |
| QR-012: No hardcoded string literals | No | No enum-like values |
| QR-013: Centralized config | **Yes** | `START_DEBOUNCE_MS`, `COOLDOWN_DURATION`, `MAX_PAGE` declared as named module-level constants |
| QR-014: No conflated states | No | No new status fields |
| QR-015: Bulk-load before loop | No | No loops with fetches |

## ESLint Rules Compliance (REQUIRED)

| ESLint Rule | Maps To | Impact |
|-------------|---------|--------|
| `tinyops/no-parseint-without-validation` | QR-003 | Fixed: page param validates with `isNaN()` + bound. Cooldown `parseInt` inside try/catch with 0 fallback. |
| `tinyops/no-unbounded-query` | QR-002 | N/A — no new queries |
| `tinyops/no-await-in-loop` | QR-001 | N/A — no await-in-loop |
| `tinyops/no-new-map-without-bounded` | QR-005 | N/A — no new Maps |
| `no-restricted-syntax` (process.env) | QR-013 | N/A — no process.env |
| `no-restricted-syntax` (empty catch) | QR-009 | All catch blocks use `catch (_) { void 0; /* reason */ }` pattern — has a statement body, satisfies rule |

## Changelog

**Include entry:** Yes
**Reason:** These are user-facing bug fixes that prevent duplicate submissions and improve safety checks
**Category:** fix
**Draft title:** "Form validation and double-submit protection"
**Draft summary:** "Fixed validation gaps across forms including double-submit prevention, stricter input validation, and persistent retry cooldowns."

## Migration Notes

None. All changes are frontend-only. No database or API changes required.

## References

- Original issue: https://github.com/Okekejr/tinyops/issues/501
- Business Architect Review: Completed 2026-05-14 (P0: policy double-submit, total effort 3-4h)
- UX Strategist Review: Completed 2026-05-14 (ref-based lock pattern, Stripe idempotency inspiration)
- Consumer Advocate Review: Completed 2026-05-14 (severity ratings, minimum bar per fix)
- Similar pattern: `apps/web/src/app/(dashboard)/policies/page.tsx:93` — existing `bulkActionInFlightRef` uses the same ref-guard pattern
