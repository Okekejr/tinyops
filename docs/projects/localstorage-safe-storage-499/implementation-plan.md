## AI Context Summary

- **Purpose**: Fix localStorage hydration mismatches and crashes by migrating all raw storage access to the existing `safeLocalStorage`/`safeSessionStorage` wrappers, creating a shared `usePeriod` hook, and adding UX polish for graceful degradation.
- **Use When**: Implementing issue #499 — localStorage hydration mismatch and inconsistent safe-storage usage
- **Key Components**: `usePeriod` hook, `safe-storage.ts`, period-toggle, dashboard pages, upgrade hooks, changelog hook, suggestions page
- **Critical Dependencies**: `@/lib/safe-storage.ts` (already exists), `sonner` (toast library), `framer-motion` (animations), `next/navigation` (router/searchParams)
- **Common Patterns**: Two-phase hydration (`useState(default)` + `useEffect`), safe storage wrapper, URL param sync, inline updating states
- **Related Files**: `apps/web/src/lib/safe-storage.ts`, `apps/web/src/components/dashboard/period-toggle.tsx`, `apps/web/src/hooks/use-upgrade.ts`

# Fix localStorage Hydration Mismatch & Inconsistent Safe-Storage Usage

## Skills To Be Used

- **manage-tests**: Use when implementing test files for the `usePeriod` hook and storage migration (Phase 1, Phase 5)

## Overview

Multiple dashboard pages use raw `localStorage.getItem/setItem` instead of the project's `safeLocalStorage` wrapper, causing SSR hydration mismatches and crashes when localStorage is unavailable (private browsing, quota exceeded). The fix consolidates all period management into a shared hook, migrates all raw storage calls to safe wrappers, adds shape validation, and introduces UX polish for graceful degradation.

## Current State Analysis

### What Exists:
- **`safe-storage.ts`** (`apps/web/src/lib/safe-storage.ts:1-47`): Full-featured wrapper with memory fallback, handles QuotaExceededError and SecurityError. Exports `safeLocalStorage` and `safeSessionStorage`.
- **Main dashboard** (`apps/web/src/app/(dashboard)/dashboard/page.tsx:49-79`): Already uses `safeLocalStorage` correctly with hydration guard. This is the reference pattern.
- **PeriodToggle** (`apps/web/src/components/dashboard/period-toggle.tsx:1-62`): Pure presentational component — no storage, no hydration concerns. Uses framer-motion `layoutId` for animated indicator.

### What's Broken:
- **3 dashboard pages** (cost-guard, deploy-safety, pr-health) use raw `localStorage` in `useState` initializers — causes hydration mismatch when stored value differs from server-rendered default
- **Analytics page** uses `safeLocalStorage` (won't crash) but still reads in `useState` initializer — same hydration mismatch pattern, plus doesn't sync to URL
- **4 hooks** use raw `localStorage`/`sessionStorage` without safe wrapper — crashes in private browsing
- **`use-post-upgrade-return.ts`** parses JSON without shape validation — corrupted data causes silent failure in the billing funnel
- **`use-upgrade.ts:31-34`** writes upgrade intent with raw `localStorage` and 30-min TTL — too short for 3D Secure flows

### Key Discoveries:
- `safe-storage.ts:1-47` — wrapper has NO internal hydration guard; callers must handle SSR themselves
- `cost-guard/page.tsx:57-73` — duplicates exact same period logic as deploy-safety and pr-health (copy-paste)
- `dashboard/page.tsx:54-62` — `getInitialPeriod()` helper demonstrates the correct pattern but reads in useState initializer (still causes hydration mismatch, just doesn't crash)
- `use-upgrade-prompt.ts:24` — uses raw `parseInt` without validation beyond `isNaN` check
- `period-toggle.tsx:50-54` — framer-motion `layoutId` animation fires on every mount including hydration (causes visual jump)
- Toast infrastructure uses `sonner` — available for degradation notifications

## What We're NOT Doing

- Server-side preference persistence (user settings API) — future enhancement
- Migrating period state to a React Context provider — hook-based approach is sufficient
- Adding localStorage mocking to existing test suites beyond what's directly affected
- Rewriting `safe-storage.ts` core logic — we only add an `isAvailable()` accessor to the existing return object

## Implementation Approach

**Strategy**: Bottom-up — fix the foundation first (shared hook + safe wrapper migration), then layer UX improvements on top.

1. Create the `usePeriod` hook with hydration-safe pattern
2. Migrate all 5 dashboard pages to use it (cost-guard, deploy-safety, pr-health, main dashboard, analytics)
3. Fix the 4 hooks with safe wrapper replacement + hydration-safe pattern for upgrade prompt
4. Add shape validation and extend upgrade intent TTL
5. Layer UX polish (inline updating, animation suppression, cross-tab sync, degradation toast)
6. Add ESLint rule to prevent recurrence

---

## Phase 1: Create Shared `usePeriod` Hook

### Overview
Create a single hook that encapsulates period preference management with hydration-safe initialization, URL param sync, and safe storage. This replaces the duplicated pattern across 4 pages.

### Implementation:

#### 1. New Hook File
**File**: `apps/web/src/hooks/use-period.ts`
**Changes**: New file — shared period management hook

```typescript
'use client';

import { useState, useEffect, useCallback } from 'react';
import { useSearchParams, useRouter } from 'next/navigation';
import { safeLocalStorage } from '@/lib/safe-storage';
import type { Period } from '@/components/dashboard/period-toggle';

const STORAGE_KEY = 'tinyops-period';
const DEFAULT_PERIOD: Period = '7d';
const VALID_PERIODS: readonly Period[] = ['24h', '7d', '30d'] as const;

function isValidPeriod(v: string | null): v is Period {
  return v !== null && VALID_PERIODS.includes(v as Period);
}

export function usePeriod() {
  const searchParams = useSearchParams();
  const router = useRouter();

  // Always initialize with safe default to match SSR — no hydration mismatch
  const [period, setPeriodState] = useState<Period>(DEFAULT_PERIOD);
  const [isHydrated, setIsHydrated] = useState(false);

  // After mount: resolve actual period from URL > localStorage > default
  // eslint-disable-next-line react-hooks/exhaustive-deps — intentionally mount-only
  useEffect(() => {
    const urlPeriod = searchParams.get('period');
    if (isValidPeriod(urlPeriod)) {
      setPeriodState(urlPeriod);
    } else {
      const stored = safeLocalStorage.getItem(STORAGE_KEY);
      if (isValidPeriod(stored)) {
        setPeriodState(stored);
        const params = new URLSearchParams(window.location.search);
        params.set('period', stored);
        router.replace(`?${params}`, { scroll: false });
      }
    }
    setIsHydrated(true);
  }, []);

  const setPeriod = useCallback((p: Period) => {
    setPeriodState(p);
    safeLocalStorage.setItem(STORAGE_KEY, p);
    const params = new URLSearchParams(window.location.search);
    params.set('period', p);
    router.replace(`?${params}`, { scroll: false });
  }, [router]);

  return { period, setPeriod, isHydrated };
}
```

**Key design decisions:**
- `useState(DEFAULT_PERIOD)` — always matches SSR, zero hydration mismatch
- `useEffect` reads storage after mount — browser APIs only in effects
- `isHydrated` flag lets consumers know when true period is resolved (reactive state, not a ref)
- URL always synced — shareable links always work
- `safeLocalStorage` — no crashes in private browsing
- `isValidPeriod` — validates against enum, rejects corrupted values
- Empty dependency array is intentional (mount-only) — `searchParams` and `router` are stable refs in Next.js App Router, but we add the eslint-disable comment to suppress `react-hooks/exhaustive-deps`

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `usePeriod` hook: initializes with '7d' default (SSR-safe)
- `usePeriod` hook: reads valid period from URL param on mount
- `usePeriod` hook: reads valid period from safeLocalStorage when no URL param
- `usePeriod` hook: ignores invalid stored values and stays at default
- `usePeriod` hook: `setPeriod` writes to safeLocalStorage and syncs URL
- `usePeriod` hook: `isHydrated` starts false, becomes true after mount effect

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/web tsc --noEmit` passes
- [ ] `pnpm --filter @tinyops/web lint` passes
- [ ] Unit tests for `usePeriod` pass

#### Manual Verification:
- [ ] Hook can be imported and used in a test page

---

## Phase 2: Migrate Dashboard Pages to `usePeriod`

### Overview
Replace the duplicated period logic in all 5 dashboard pages (cost-guard, deploy-safety, pr-health, main dashboard, analytics) with the shared `usePeriod` hook. This eliminates 5 independent implementations with a single, hydration-safe, URL-syncing hook.

### Implementation:

#### 1. Cost Guard Page
**File**: `apps/web/src/app/(dashboard)/dashboard/cost-guard/page.tsx`
**Changes**: Remove period state management (~20 lines), replace with `usePeriod()` import

Remove:
- Line 21: `import { useSearchParams, useRouter } from 'next/navigation'` (keep if used elsewhere)
- Line 37: `const STORAGE_KEY = 'tinyops-period';`
- Lines 57-73: Entire `useState` initializer and `setPeriod` function

Replace with:
```typescript
import { usePeriod } from '@/hooks/use-period';
// ...
const { period, setPeriod, isHydrated } = usePeriod();
```

Remove `useSearchParams` and `useRouter` imports if no longer used elsewhere in the file.

#### 2. Deploy Safety Page
**File**: `apps/web/src/app/(dashboard)/dashboard/deploy-safety/page.tsx`
**Changes**: Same pattern as cost-guard

Remove:
- Line 38: `const STORAGE_KEY = 'tinyops-period';`
- Lines 212-228: Entire `useState` initializer and `setPeriod` function

Replace with:
```typescript
import { usePeriod } from '@/hooks/use-period';
// ...
const { period, setPeriod, isHydrated } = usePeriod();
```

#### 3. PR Health Page
**File**: `apps/web/src/app/(dashboard)/dashboard/pr-health/page.tsx`
**Changes**: Same pattern as cost-guard

Remove:
- Line 41: `const STORAGE_KEY = 'tinyops-period';`
- Lines 57-73: Entire `useState` initializer and `setPeriod` function

Replace with:
```typescript
import { usePeriod } from '@/hooks/use-period';
// ...
const { period, setPeriod, isHydrated } = usePeriod();
```

#### 4. Main Dashboard Page
**File**: `apps/web/src/app/(dashboard)/dashboard/page.tsx`
**Changes**: Replace `getInitialPeriod` helper and inline period management with `usePeriod()`. Remove `safeLocalStorage` import if no longer needed for period (keep if used for other keys like `dashboard-last-good-summary`).

Remove:
- Lines 52-62: `STORAGE_KEY` constant and `getInitialPeriod()` helper
- Lines 70-79: `useState` initializer and `setPeriod` callback

Replace with:
```typescript
import { usePeriod } from '@/hooks/use-period';
// ...
const { period, setPeriod, isHydrated } = usePeriod();
```

Keep the `safeLocalStorage` and `safeSessionStorage` imports — they're still used for other storage keys in this file (lines 173, 181, 200, 202, 334, 337).

#### 5. Analytics Page
**File**: `apps/web/src/app/(dashboard)/dashboard/analytics/page.tsx`
**Changes**: Replace duplicated period logic with `usePeriod()`. The analytics page already uses `safeLocalStorage` (so no crash risk), but still has the hydration mismatch pattern — reading storage in the `useState` initializer.

Remove:
- Line 19: `import { safeLocalStorage } from '@/lib/safe-storage';` (if only used for period)
- Line 26: `const STORAGE_KEY = 'tinyops-period';`
- Lines 30-39: `useState` initializer and `setPeriod` callback

Replace with:
```typescript
import { usePeriod } from '@/hooks/use-period';
// ...
const { period, setPeriod, isHydrated } = usePeriod();
```

Note: The analytics page does NOT currently sync period to URL params. After this migration, it will (via `usePeriod`), which is an improvement — analytics links become shareable.

### Tests (write alongside implementation — TDD):

#### Integration Tests:
- Pages render without hydration warnings when period is stored
- Pages use default period ('7d') on first render regardless of stored value
- Period changes update URL param

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/web tsc --noEmit` passes
- [ ] `pnpm --filter @tinyops/web lint` passes
- [ ] No `STORAGE_KEY` or raw `localStorage` references remain in the 5 affected page files (cost-guard, deploy-safety, pr-health, main dashboard, analytics)

#### Manual Verification:
- [ ] Cost Guard loads without hydration flash (check browser console for React hydration warnings)
- [ ] Deploy Safety loads without hydration flash
- [ ] PR Health loads without hydration flash
- [ ] Analytics loads without hydration flash
- [ ] Setting period to "30d" on Cost Guard, navigating to Deploy Safety shows "30d"
- [ ] Setting period on Analytics page now syncs to URL (new behavior — improvement)
- [ ] Refreshing page after setting "30d" restores "30d" without visual jump
- [ ] Opening page in incognito/private mode works without crash
- [ ] URL shows `?period=30d` after setting period

---

## Phase 3: Migrate Hooks to Safe Storage

### Overview
Replace all raw `localStorage`/`sessionStorage` calls in hooks with `safeLocalStorage`/`safeSessionStorage`.

### Implementation:

#### 1. use-changelog-status.ts
**File**: `apps/web/src/hooks/use-changelog-status.ts`
**Changes**: Import and use `safeLocalStorage`

```typescript
// Add import
import { safeLocalStorage } from '@/lib/safe-storage';

// Line 15: Replace
// const lastSeen = localStorage.getItem(SEEN_KEY);
const lastSeen = safeLocalStorage.getItem(SEEN_KEY);

// Line 20: Replace
// localStorage.setItem(SEEN_KEY, new Date().toISOString());
safeLocalStorage.setItem(SEEN_KEY, new Date().toISOString());
```

#### 2. use-upgrade-prompt.ts
**File**: `apps/web/src/hooks/use-upgrade-prompt.ts`
**Changes**: Import safe wrappers, replace all raw calls, fix hydration pattern using useState(default) + useEffect (same pattern as usePeriod — never read storage in initializer)

```typescript
// Add import
import { safeLocalStorage, safeSessionStorage } from '@/lib/safe-storage';

// Line 17-29: REWRITE — hydration-safe pattern (no storage read in initializer)
// Initialize to a safe default that matches SSR, resolve in useEffect
const [shouldShow, setShouldShow] = useState(false);

useEffect(() => {
  if (promptType === 'hard') {
    setShouldShow(true);
    return;
  }

  // Check session-level suppression first
  const sessionKey = `${STORAGE_PREFIX}${resource}_session`;
  const shownThisSession = safeSessionStorage.getItem(sessionKey);
  if (shownThisSession) return; // stays false

  // Check cooldown-based suppression
  const stored = safeLocalStorage.getItem(storageKey);
  if (!stored) {
    setShouldShow(true);
    return;
  }

  const dismissedAt = parseInt(stored, 10);
  if (isNaN(dismissedAt)) {
    setShouldShow(true);
    return;
  }

  const cooldownMs = cooldownDays * 24 * 60 * 60 * 1000;
  if (Date.now() - dismissedAt > cooldownMs) {
    setShouldShow(true);
  }
}, [promptType, resource, storageKey, cooldownDays]);

// Line 43: Replace
// localStorage.setItem(storageKey, String(Date.now()));
safeLocalStorage.setItem(storageKey, String(Date.now()));

// Line 44: Replace
// sessionStorage.setItem(`${STORAGE_PREFIX}${resource}_session`, '1');
safeSessionStorage.setItem(`${STORAGE_PREFIX}${resource}_session`, '1');

// Line 51: Replace
// sessionStorage.setItem(`${STORAGE_PREFIX}${resource}_session`, '1');
safeSessionStorage.setItem(`${STORAGE_PREFIX}${resource}_session`, '1');
```

**Note**: This merges the previous separate `useEffect` (lines 31-39 in original) into the single initialization effect. The `shouldShow` state starts `false` (matching SSR), then resolves to the correct value client-side. This eliminates any hydration mismatch where server renders `false` but client would compute `true`.

**Important verification (from consumer review):** Ensure that components consuming `useUpgradePrompt` also gate on the user's current plan from server state (billing context). If a paying user clears browser data, their localStorage dismissal is lost — the hook would compute `shouldShow=true`. The component must independently check: "Is this user already on Pro?" before rendering the prompt. This is a trust issue — paid users must never see upgrade nags. Verify this is handled in the consuming component, not in this hook (separation of concerns: hook manages local dismissal state, component gates on plan status).

#### 3. use-post-upgrade-return.ts
**File**: `apps/web/src/hooks/use-post-upgrade-return.ts`
**Changes**: Import safe wrapper, replace calls, add shape validation

```typescript
import { safeLocalStorage } from '@/lib/safe-storage';
import type { UpgradeIntent } from './use-upgrade';

// Shape validation helper
function isValidIntent(v: unknown): v is UpgradeIntent & { expiresAt: number } {
  return (
    typeof v === 'object' &&
    v !== null &&
    'action' in v &&
    'returnPath' in v &&
    'expiresAt' in v &&
    typeof (v as { returnPath: unknown }).returnPath === 'string' &&
    typeof (v as { expiresAt: unknown }).expiresAt === 'number'
  );
}

// Line 17: Replace
// const raw = localStorage.getItem('tinyops_upgrade_intent');
const raw = safeLocalStorage.getItem('tinyops_upgrade_intent');

// Line 19: Replace
// localStorage.removeItem('tinyops_upgrade_intent');
safeLocalStorage.removeItem('tinyops_upgrade_intent');

// Lines 20-27: Replace JSON parse with validated version
try {
  const parsed = JSON.parse(raw);
  if (isValidIntent(parsed) && parsed.expiresAt > Date.now()) {
    intent = parsed;
  }
} catch {
  // Corrupted intent — ignore
}
```

#### 4. use-upgrade.ts (Intent Writer — BOTH functions)
**File**: `apps/web/src/hooks/use-upgrade.ts`
**Changes**: Import safe wrappers, replace raw localStorage in BOTH `upgrade()` (line 31) AND `startTrial()` (line 59), extend TTL to 2 hours, dual-write to sessionStorage

```typescript
// Add import
import { safeLocalStorage, safeSessionStorage } from '@/lib/safe-storage';

// Helper to DRY the intent write (used by both upgrade and startTrial)
function writeUpgradeIntent(intent: UpgradeIntent) {
  const intentPayload = JSON.stringify({
    ...intent,
    expiresAt: Date.now() + 2 * 60 * 60 * 1000, // 2 hours (supports 3D Secure flows)
  });
  safeLocalStorage.setItem('tinyops_upgrade_intent', intentPayload);
  safeSessionStorage.setItem('tinyops_upgrade_intent', intentPayload);
}

// Lines 30-34 (upgrade function): Replace
if (returnIntent) {
  writeUpgradeIntent(returnIntent);
}

// Lines 58-62 (startTrial function): Replace SAME pattern
if (returnIntent) {
  writeUpgradeIntent(returnIntent);
}
```

**Note**: Both `upgrade()` and `startTrial()` had identical raw `localStorage.setItem` calls with 30-min TTL. Both are replaced with the shared helper that uses safe wrappers, 2-hour TTL, and dual-write.

#### 5. use-post-upgrade-return.ts (Intent Reader — dual read)
Update to check both storage locations:

```typescript
const raw = safeLocalStorage.getItem('tinyops_upgrade_intent')
  || safeSessionStorage.getItem('tinyops_upgrade_intent');
if (raw) {
  safeLocalStorage.removeItem('tinyops_upgrade_intent');
  safeSessionStorage.removeItem('tinyops_upgrade_intent');
  // ...parse and validate
}
```

**Architectural note — Return path precedence (critical for future maintainers):**
The `usePostUpgradeReturn` hook resolves the return path in this order:
1. **URL `returnTo` param** (from Stripe redirect `successUrl`) — always available, never expires, survives all storage failures. This is the PRIMARY mechanism.
2. **localStorage intent** — backup for edge cases where URL param is lost
3. **sessionStorage intent** — backup for private browsing where localStorage falls back to memory (lost on navigation to Stripe)

In private browsing: storage writes go to the memory Map, which is destroyed when navigating to Stripe checkout. On return, both storage reads return null. The URL `returnTo` param carries the user home. The 2-hour TTL is only relevant as a cleanup/security mechanism, not as the primary return path source.

#### 6. suggestions/page.tsx
**File**: `apps/web/src/app/(dashboard)/suggestions/page.tsx`
**Changes**: Import and use `safeLocalStorage`

```typescript
// Add import
import { safeLocalStorage } from '@/lib/safe-storage';

// Line 24: Replace
// localStorage.setItem('suggestions_last_visited', Date.now().toString());
safeLocalStorage.setItem('suggestions_last_visited', Date.now().toString());
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `use-changelog-status`: reads/writes via safeLocalStorage (mock verifies)
- `use-upgrade-prompt`: uses safeLocalStorage for dismissal, safeSessionStorage for session tracking
- `use-post-upgrade-return`: validates shape before navigating, rejects malformed JSON
- `use-post-upgrade-return`: checks both localStorage and sessionStorage for intent
- `use-post-upgrade-return`: rejects expired intents (2-hour window)

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/web tsc --noEmit` passes
- [ ] `pnpm --filter @tinyops/web lint` passes
- [ ] Zero raw `localStorage`/`sessionStorage` calls remain in the 8 files explicitly migrated by this issue (cost-guard, deploy-safety, pr-health, analytics, main dashboard, use-changelog-status, use-upgrade-prompt, use-post-upgrade-return, use-upgrade, suggestions/page)
- [ ] Note: ~45 other files in the codebase still use raw storage — those are tracked by a separate follow-up issue and are NOT in scope for this PR
- [ ] Unit tests pass

#### Manual Verification:
- [ ] Dismiss upgrade prompt in private browsing — no crash, stays dismissed for session
- [ ] Complete upgrade flow — correctly returns to original page
- [ ] Changelog badge works in private browsing (shows unread without crashing)
- [ ] Suggestions page loads in private browsing without crash

---

## Phase 4: UX Polish — Inline Updating & Animation Control

### Overview
Layer premium UX improvements: suppress hydration animation on PeriodToggle, add inline updating state (opacity reduction during data refetch), add cross-tab period sync, and gate content rendering on `isHydrated` to ensure a single clean transition.

### Critical Pattern: Gate Content on `isHydrated`

To prevent any flash of wrong-period data, each dashboard page should show its skeleton/loading state until `isHydrated` is `true`. This gives a single clean transition: skeleton → content with correct period.

```tsx
const { period, setPeriod, isHydrated } = usePeriod();

// Show skeleton until we know the real period — prevents 7d→30d data flash
if (!isHydrated) return <DashboardSkeleton />;

// Content renders only after period is resolved — data fetch uses correct period from the start
```

This means the initial data fetch should NOT fire until `isHydrated` is true, avoiding a wasted fetch with the wrong period.

### Implementation:

#### 1. PeriodToggle Animation Suppression
**File**: `apps/web/src/components/dashboard/period-toggle.tsx`
**Changes**: Add prop to suppress initial animation on hydration

```typescript
interface PeriodToggleProps {
  value: Period;
  onChange: (v: Period) => void;
  periods?: Period[];
  controlsId?: string;
  suppressInitialAnimation?: boolean;
}

// In the component:
const [hasMounted, setHasMounted] = useState(false);
useEffect(() => { setHasMounted(true); }, []);

// On the motion.div:
<motion.div
  layoutId={layoutId}
  className="absolute inset-0 rounded-full bg-surface-elevated border border-edge"
  transition={
    hasMounted && !suppressInitialAnimation
      ? { type: 'spring', bounce: 0.15, duration: 0.4 }
      : { duration: 0 }
  }
/>
```

The key insight: React batches state updates. When `usePeriod`'s effect fires, it calls both `setPeriodState('30d')` and `setIsHydrated(true)` synchronously. React batches these into one re-render where `period='30d'` and `isHydrated=true`. If we pass `animate={isHydrated}`, the animation IS enabled on the first value change.

**Fix: Delay animation enablement by one frame** so the hydration period resolution renders with `duration: 0`:

```typescript
interface PeriodToggleProps {
  value: Period;
  onChange: (v: Period) => void;
  periods?: Period[];
  controlsId?: string;
  animate?: boolean; // false suppresses spring, uses duration:0
}

// In motion.div transition:
transition={
  animate !== false
    ? { type: 'spring', bounce: 0.15, duration: 0.4 }
    : { duration: 0 }
}
```

Consumer usage — delay `animate` by one frame after hydration:
```typescript
const { period, setPeriod, isHydrated } = usePeriod();
const [animateReady, setAnimateReady] = useState(false);

useEffect(() => {
  if (isHydrated) {
    requestAnimationFrame(() => setAnimateReady(true));
  }
}, [isHydrated]);

<PeriodToggle value={period} onChange={setPeriod} animate={animateReady} />
```

This ensures:
1. First render: `period='7d'`, `animate=false` — toggle shows 7d, no animation
2. Hydration render: `period='30d'`, `animate=false` (rAF hasn't fired yet) — toggle snaps to 30d instantly
3. Next frame: `animate=true` — all subsequent user-driven changes animate with spring

#### 2. Inline Updating State on Period Change
**File**: Each dashboard page (cost-guard, deploy-safety, pr-health, main dashboard, analytics)
**Changes**: When period changes after initial load, show a localized loading indicator and reduce content opacity slightly — NOT full skeleton. Scoped to data content only (header and period toggle remain fully interactive).

Add to each page's data-fetching section:
```typescript
const { period, setPeriod, isHydrated } = usePeriod();
const [isUpdating, setIsUpdating] = useState(false);

// Track whether this is the first render after hydration.
// Use a separate mount-only effect to reset the ref — this handles React Strict Mode
// double-mount correctly (refs persist across Strict Mode cycles, but effects re-run).
const isFirstRenderAfterHydration = useRef(true);
useEffect(() => {
  isFirstRenderAfterHydration.current = true;
}, []);

useEffect(() => {
  if (!isHydrated) return;
  // Skip the first post-hydration period resolution — that's not a user action
  if (isFirstRenderAfterHydration.current) {
    isFirstRenderAfterHydration.current = false;
    return;
  }
  // Any subsequent period change is user-initiated — show updating state
  setIsUpdating(true);
}, [period, isHydrated]);
```

**React Strict Mode note**: Refs persist across Strict Mode unmount/re-mount. Without the separate mount-only `useEffect(() => { ref = true }, [])`, the ref would stay `false` after re-mount, causing the guard to be skipped. The mount-only effect fires again on re-mount, resetting the flag correctly.

In the render — scope dimming to data content only, not the page header or toggle:
```tsx
{/* Header area with period toggle — always fully visible and interactive */}
<div className="flex items-center justify-between">
  <h1>Cost Guard</h1>
  <div className="flex items-center gap-2">
    <PeriodToggle value={period} onChange={setPeriod} animate={isHydrated} />
    {isUpdating && <Spinner className="h-3 w-3 text-content-tertiary" />}
  </div>
</div>

{/* Data content area — scoped opacity reduction */}
<div
  aria-busy={isUpdating}
  className={cn(
    'transition-opacity duration-200',
    isUpdating && 'opacity-75'
  )}
>
  {/* Charts, cards, metrics — NO pointer-events-none */}
</div>
```

**Design decisions (from UX review):**
- Opacity 0.75 (not 0.60) — 0.60 looks disabled; 0.75 is the React `useTransition` convention
- NO `pointer-events-none` — users can still interact with visible content during the brief fetch (WCAG compliance; blocking keyboard access to interactive elements is a violation)
- Localized spinner next to the period toggle — matches Linear/Vercel pattern of showing fetch state at the trigger point
- Header and toggle never dim — only the data area that's actually refreshing
- **Abort previous fetch on rapid period changes** — if user clicks 24h then immediately 30d, abort the 24h fetch. Use an `AbortController` ref (pattern already exists in analytics page at `abortRef`). Replicate to other pages if not present:
  ```typescript
  const abortRef = useRef<AbortController | null>(null);
  useEffect(() => {
    if (!isHydrated) return;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    fetchData(period, controller.signal).finally(() => {
      if (!controller.signal.aborted) setIsUpdating(false);
    });
    // Cleanup: abort on unmount (required for React Strict Mode double-mount)
    return () => controller.abort();
  }, [period, isHydrated]);
  ```
  The `return () => controller.abort()` is critical — without it, React Strict Mode's simulated unmount/re-mount creates parallel fetches. The `if (!controller.signal.aborted)` guard prevents the aborted fetch's `.finally` from setting state on a stale render.

#### 3. Cross-Tab Period Sync
**File**: `apps/web/src/hooks/use-period.ts`
**Changes**: Add storage event listener for cross-tab synchronization

Add to the `usePeriod` hook:
```typescript
// Cross-tab sync — only update state, do NOT call router.replace()
// Calling router.replace in a background tab could disrupt form state or trigger
// unexpected re-renders in useSearchParams subscribers. The URL will sync naturally
// when the user interacts with the tab.
useEffect(() => {
  const handleStorage = (e: StorageEvent) => {
    if (e.key === STORAGE_KEY && isValidPeriod(e.newValue)) {
      setPeriodState(e.newValue);
    }
  };
  window.addEventListener('storage', handleStorage);
  return () => window.removeEventListener('storage', handleStorage);
}, []);
```

**Design decision**: We intentionally do NOT sync the URL in the background tab. The `storage` event fires only in other tabs (not the originating tab). Calling `router.replace()` in a background tab risks disrupting the user's current state (forms, scroll position, useSearchParams subscribers). The state update alone is sufficient — the URL will be updated when the user next interacts with the period toggle or navigates.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `PeriodToggle`: does not animate when `animate={false}` (transition duration is 0)
- `PeriodToggle`: animates normally when `animate={true}` (spring transition)
- `usePeriod`: responds to storage events from other tabs (state updates without router.replace)
- `usePeriod`: cross-tab sync does NOT call router.replace
- Inline updating: `isUpdating` stays false during hydration resolution, becomes true on user-initiated change

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/web tsc --noEmit` passes
- [ ] `pnpm --filter @tinyops/web lint` passes
- [ ] Tests pass

#### Manual Verification:
- [ ] Changing period on Cost Guard — data area dims to ~75% opacity, header/toggle stay normal, spinner shows next to toggle
- [ ] Opening page with stored "30d" — period toggle snaps to "30d" instantly (no spring animation)
- [ ] User's first period change (from default) correctly shows updating state (no false suppression)
- [ ] Opening two tabs, changing period in one — other tab's period state updates, data refetches
- [ ] Background tab does NOT have URL updated (only state; URL syncs on next interaction)
- [ ] Skeleton still shows on initial page load (not the inline updating pattern)
- [ ] Rapid period changes (click 24h, then immediately 30d) — only final period's data loads (previous aborted)

---

## Phase 5: Graceful Degradation Toast & Accessibility

### Overview
Add a one-time notification when storage falls back to memory mode. Add aria attributes for loading states.

### Implementation:

#### 1. Storage Degradation Detection
**File**: `apps/web/src/lib/safe-storage.ts`
**Changes**: Add `isAvailable()` to the returned object from `createSafeStorage`. This is the ONLY change to this file — the existing `checkAvailable()` function already does the detection; we just expose it.

```typescript
// In the existing createSafeStorage return object, add ONE method:
  return {
    getItem(key: string): string | null { /* unchanged */ },
    setItem(key: string, value: string): void { /* unchanged */ },
    removeItem(key: string): void { /* unchanged */ },

    // NEW — expose availability check for degradation detection
    isAvailable(): boolean {
      return checkAvailable();
    },
  };
```

The existing `checkAvailable()` function (lines 5-17 in current file) already tests storage with a write/remove probe and caches the result. No new logic needed — just expose it on the public API.

#### 2. Degradation Toast Hook
**File**: `apps/web/src/hooks/use-storage-degradation-notice.ts`
**Changes**: New file — shows a one-time toast when the user first changes a preference AND storage is in fallback mode. NOT on page load (that's premature — warn when the limitation actually bites, not before).

```typescript
'use client';

import { toast } from 'sonner';
import { safeLocalStorage } from '@/lib/safe-storage';

let notified = false;

/**
 * Call this when the user changes a preference. If storage is degraded,
 * shows a one-time plain-language notification.
 */
export function notifyStorageDegradation() {
  if (notified) return;
  if (!safeLocalStorage.isAvailable()) {
    notified = true;
    toast('Your settings will reset when you close this tab', {
      duration: 3000,
      id: 'storage-degradation',
    });
  }
}
```

**Design decisions (from UX + consumer reviews):**
- **Lazy trigger**: Only shown when user actively changes a preference — not on page load. Users in private mode expect nothing persists; warning before they've done anything creates anxiety.
- **Plain language**: "Your settings will reset when you close this tab" — no jargon ("session-only", "browser mode"). Describes the outcome, not the cause.
- **3000ms duration** (not 5000ms): User cannot act on this (they can't "fix" private browsing), so don't occupy screen space longer than needed.
- **Not a hook**: Exported as a plain function so it can be called from `setPeriod` and other preference-setting callbacks without adding a hook dependency.

#### 3. Integrate into usePeriod and other preference setters
**File**: `apps/web/src/hooks/use-period.ts` (and other hooks that write preferences)
**Changes**: Call `notifyStorageDegradation()` when a preference is written

```typescript
import { notifyStorageDegradation } from '@/hooks/use-storage-degradation-notice';

const setPeriod = useCallback((p: Period) => {
  setPeriodState(p);
  safeLocalStorage.setItem(STORAGE_KEY, p);
  notifyStorageDegradation(); // Only shows toast once, only if degraded
  // ...URL sync
}, [router]);
```

Similarly add to `useChangelogStatus.markAsSeen()` and `useUpgradePrompt.dismiss()`.

**Note**: The dashboard layout (`apps/web/src/app/(dashboard)/layout.tsx`) is a server component — hooks cannot be called there. The degradation notice is triggered lazily from preference-writing hooks instead, which are always called in client components.

#### 4. Accessibility: aria-busy and aria-live
**File**: Each dashboard page content wrapper (the data content area from Phase 4)
**Changes**: Add accessibility attributes for loading/updating states. These are applied to the SAME content wrapper specified in Phase 4 Section 2.

```tsx
<div
  aria-busy={loading || isUpdating}
  aria-live="polite"
  className={cn(
    'transition-opacity duration-200',
    isUpdating && 'opacity-75'
  )}
>
  {/* Charts, cards, metrics — consistent with Phase 4: opacity-75, NO pointer-events-none */}
</div>
```

Note: This uses the same values as Phase 4 (`opacity-75`, no `pointer-events-none`). The `aria-busy` and `aria-live` attributes are the additions from this phase — the visual styling comes from Phase 4's specification.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `safeLocalStorage.isAvailable()`: returns true when localStorage works
- `safeLocalStorage.isAvailable()`: returns false when localStorage throws
- `notifyStorageDegradation`: shows toast when called and storage unavailable
- `notifyStorageDegradation`: does NOT show toast when storage is available
- `notifyStorageDegradation`: only shows toast once even if called multiple times (module-level flag)
- `notifyStorageDegradation`: does NOT fire on page load — only when explicitly called

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/web tsc --noEmit` passes
- [ ] `pnpm --filter @tinyops/web lint` passes
- [ ] Tests pass (including extended `safe-storage.test.ts` which already exists at `apps/web/src/lib/__tests__/safe-storage.test.ts`)

#### Manual Verification:
- [ ] In private browsing (Safari): change period on any dashboard page — toast appears: "Your settings will reset when you close this tab"
- [ ] Toast does NOT appear on page load (only on first preference change)
- [ ] Toast does not reappear after first showing (subsequent period changes are silent)
- [ ] Normal browsing: no toast ever shown regardless of actions
- [ ] Screen reader announces loading state changes (test with VoiceOver)
- [ ] `aria-busy` is `true` during loading, `false` when complete

---

## Phase 6: ESLint Rule to Prevent Recurrence

### Overview
Add ESLint `no-restricted-syntax` rules that flag raw `localStorage` and `sessionStorage` access. **Critical scoping note**: The codebase has ~45+ additional files with raw storage access beyond what Phases 2-3 migrate. The rule is set to `"warn"` initially to avoid blocking CI, with a plan to promote to `"error"` after a separate follow-up migration PR addresses all remaining files.

### Implementation:

#### 1. Update ESLint Config
**File**: `apps/web/.eslintrc.json`
**Changes**: Add rules flagging raw storage access at `warn` level

```json
{
  "extends": "next/core-web-vitals",
  "rules": {
    "no-empty": ["error", { "allowEmptyCatch": false }],
    "no-restricted-syntax": ["error",
      {
        "selector": "CallExpression[callee.property.name='catch'] > ArrowFunctionExpression[body.type='BlockStatement'][body.body.length=0]",
        "message": "Empty .catch() handler swallows errors. Add error handling or a // intentional: reason comment."
      }
    ],
    "no-restricted-globals": ["warn",
      {
        "name": "localStorage",
        "message": "Use safeLocalStorage from '@/lib/safe-storage' instead. Raw access crashes in private browsing."
      },
      {
        "name": "sessionStorage",
        "message": "Use safeSessionStorage from '@/lib/safe-storage' instead. Raw access crashes in private browsing."
      }
    ]
  },
  "overrides": [
    {
      "files": ["src/lib/safe-storage.ts"],
      "rules": {
        "no-restricted-globals": "off"
      }
    },
    {
      "files": ["**/*.test.ts", "**/*.test.tsx"],
      "rules": {
        "no-restricted-globals": "off"
      }
    }
  ]
}
```

**Why `warn` not `error`**: The codebase has ~150+ raw storage calls across ~45 files not covered by this issue's migration scope (Phases 2-3 only cover the 8 files listed in issue #499). Setting `error` would immediately break CI. The `warn` level:
- Surfaces the issue in editor and lint output
- Does NOT block CI
- Creates visibility for a follow-up migration PR

**Why separate `no-restricted-globals` instead of also using `no-restricted-syntax`**: Using `no-restricted-globals` alone catches both bare references (`localStorage`) and member access (`localStorage.getItem`). The `MemberExpression` selector is redundant when `no-restricted-globals` is active — ESLint flags the global reference before it even evaluates the member access.

**Overrides**:
- `safe-storage.ts` — the wrapper itself legitimately accesses raw storage
- Test files (`*.test.ts`, `*.test.tsx`) — tests legitimately mock/stub storage for testing purposes

**Gap acknowledged**: `window.localStorage` would escape `no-restricted-globals` (property access via `window` is not a bare global reference). This pattern does NOT exist in the current codebase. If it appears in the future, add a `no-restricted-syntax` selector: `MemberExpression[object.name='window'][property.name='localStorage']`.

#### 2. Create follow-up issue for full migration
After this PR lands, create a GitHub issue to track the remaining ~45 files migration. This is a mechanical find-replace task that can be done incrementally without risk.

### Tests (write alongside implementation — TDD):

#### Automated Tests:
- Run `pnpm --filter @tinyops/web lint` — should pass (warnings in unmigrated files, but no errors from this rule)
- Verify migrated files (from Phases 2-3) produce ZERO warnings
- Verify `safe-storage.ts` and test files produce ZERO warnings (overrides work)

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/web lint` passes (no errors from new rule; warnings expected in unmigrated files)
- [ ] Files migrated in Phases 2-3 produce zero storage warnings
- [ ] `safe-storage.ts` itself does NOT trigger the lint rule (override works)
- [ ] Test files (`.test.ts`) do NOT trigger the lint rule (override works)
- [ ] Follow-up GitHub issue created to track remaining ~45 file migration

#### Manual Verification:
- [ ] Developer experience: attempting to use raw localStorage shows warning in editor with helpful message
- [ ] The warning message directs developer to the correct import path (`@/lib/safe-storage`)

---

## Testing Strategy

Tests are **not** optional or a trailing follow-up. The preferred approach is **TDD**:
- Write tests alongside or before implementation, not after
- Each phase above includes its own test specifications
- A phase is not complete until its tests are written and passing
- Use the `manage-tests` skill (planning mode) when specifying tests for each phase

Key test files to create/extend:
- `apps/web/src/hooks/use-period.test.ts` — hook unit tests (new file)
- `apps/web/src/hooks/use-post-upgrade-return.test.ts` — shape validation tests (new file)
- `apps/web/src/hooks/use-storage-degradation-notice.test.ts` — toast behavior (new file)
- `apps/web/src/lib/__tests__/safe-storage.test.ts` — extend existing file (confirmed at 89 lines) with `isAvailable()` tests

## Performance Considerations

- **No performance regression**: `safeLocalStorage` adds a single `try/catch` wrapper — negligible overhead
- **Memory fallback Map**: Unbounded in theory, but storage keys in this app are fixed strings (period, changelog-seen, upgrade intents). No risk of memory growth.
- **Cross-tab sync**: Uses native `storage` event — zero polling, zero network overhead
- **Animation suppression**: `duration: 0` transition is cheaper than spring animation on hydration

## Quality Rules Compliance (REQUIRED)

| Rule | Relevant? | How Satisfied |
|------|-----------|---------------|
| QR-001: No sequential loop updates | No | No loops or batch operations in this change |
| QR-002: All queries must have limits | No | No database queries in this change |
| QR-003: No raw parseInt | Yes | `use-upgrade-prompt.ts` already has `isNaN` guard; we add `safeLocalStorage` wrapping but leave parseInt pattern unchanged (it's frontend-only, already guarded) |
| QR-004: JSONB typed access | No | No JSONB columns affected |
| QR-005: Rate limiting fail closed | No | No rate limiting in this change |
| QR-006: Dedup/idempotency TTL | No | Not applicable |
| QR-007: Token validation format | No | No tokens in this change |
| QR-008: Public endpoint rate limiting | No | No endpoints in this change |
| QR-009: Fire-and-forget logging | No | No fire-and-forget patterns |
| QR-010: Loops/waits timeouts | No | No loops or waits |
| QR-011: DB commit before side-effects | No | No DB operations |
| QR-012: No hardcoded string literals | Yes | Period values validated against `VALID_PERIODS` const array. Storage keys use named constants. |
| QR-013: Centralized config | No | No process.env usage |
| QR-014: Don't conflate distinct states | Yes | `isHydrated` and `isUpdating` are separate boolean states, not combined |
| QR-015: Bulk-load before loop | No | No loops |

## ESLint Rules Compliance (REQUIRED)

| ESLint Rule | Maps To | Status |
|-------------|---------|--------|
| `tinyops/no-parseint-without-validation` | QR-003 | N/A — no parseInt in new code; existing guarded usage in `use-upgrade-prompt.ts` left unchanged |
| `tinyops/no-unbounded-query` | QR-002 | N/A — no DB queries |
| `tinyops/no-await-in-loop` | QR-001/QR-015 | N/A — no loops |
| `tinyops/no-new-map-without-bounded` | QR-005/QR-010 | N/A — the Map in `safe-storage.ts` is bounded by fixed key set (existing code, not modified) |
| `no-restricted-syntax` (process.env) | QR-013 | N/A — no env access |
| `no-restricted-syntax` (empty catch) | QR-009 | The `catch` in `use-post-upgrade-return.ts` has a comment explaining intentional ignore of corrupted data — compliant |

## Changelog

**Include entry:** Yes
**Reason:** Fixes user-facing crashes in private browsing and visible hydration flashes on dashboard pages
**Category:** fix
**Draft title:** "Fixed dashboard crashes in private browsing mode"
**Draft summary:** "Resolved localStorage-related crashes in incognito/private browsing and eliminated visual flashes when loading dashboard pages with saved preferences."

## Migration Notes

No data migration required. Existing localStorage values remain readable by `safeLocalStorage.getItem()` — the wrapper reads from the same underlying storage. The only behavioral change is the upgrade intent TTL extending from 30 minutes to 2 hours, which is backwards-compatible (old intents with shorter expiry still work).

## References

- Original issue: #499
- Existing safe wrapper: `apps/web/src/lib/safe-storage.ts`
- Reference correct pattern: `apps/web/src/app/(dashboard)/dashboard/page.tsx:49-79`
- Period toggle component: `apps/web/src/components/dashboard/period-toggle.tsx`
- Upgrade intent type: `apps/web/src/hooks/use-upgrade.ts:9-13`
- Business review findings: upgrade flow is revenue-critical P0
- Consumer review findings: 2 blockers (crashes, post-upgrade failure), 3 high-friction items
- UX review findings: Linear/Vercel patterns for hydration-safe period management
