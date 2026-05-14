## AI Context Summary

- **Purpose**: Persist onboarding progress across sessions and replace jargon with plain language across the app
- **Use When**: Implementing issues #133 and #134; referencing onboarding persistence architecture or terminology standards
- **Key Components**: onboarding page, pack-onboarding, onboarding-scan-flow, custom-rule-onboarding, enforcement-picker, rule-state-control, shadow-empty-state, simulation-summary, confidence-meter, policies pages
- **Critical Dependencies**: localStorage API, PACK_REGISTRY, apiClient.checkIntegrationHealth, useSession (next-auth), existing SCAN_CACHE_KEY pattern
- **Common Patterns**: localStorage with version + TTL (from onboarding-scan-flow.tsx), AnimatePresence transitions, useReducedMotion, useState initializer
- **Related Files**: `.context/reviews/ux-review-133.md`, `.context/reviews/ux-review-134.md`, `.context/reviews/consumer-review-133.md`, `.context/reviews/consumer-review-134.md`, `.context/reviews/senior-review-plan.md`, `.context/reviews/consumer-review-plan.md`, `.context/reviews/ux-review-plan.md`, `.context/reviews/validate-review-plan.md`

# Onboarding Persistence & Plain Language Implementation Plan

**Issues**: #133 (Persist onboarding progress across sessions), #134 (Plain language audit)
**Branch**: `feature/onboarding-persistence-and-plain-language`
**Review iteration**: 2 (addresses all findings from senior, consumer, UX, and validation reviews)

## Skills To Be Used

- **manage-tests**: Use when implementing test files for the persistence utility (Phase 1), resume banner (Phase 2), and terminology constants (Phase 4)

## Overview

Two related improvements shipping together:

1. **Onboarding persistence** (#133): Save onboarding progress to localStorage so users who close their browser mid-flow can resume. Scoped to Pack Onboarding, Scan Flow, and Custom Rule flows only (Quick Start excluded — it's 30 seconds). Uses an inline resume banner above the ProblemPicker, not a modal.

2. **Plain language audit** (#134): Replace 6 jargon terms with clearer alternatives, backed by a shared terminology constants file. Both reviews independently concluded that 6 of 9 originally proposed renames should NOT ship. Only changes that genuinely improve clarity without alienating the DevOps engineer audience.

## Current State Analysis

### Onboarding Architecture
- **Main page** (`apps/web/src/app/(dashboard)/onboarding/page.tsx`): Manages `View` union type (`'picker' | 'pack' | 'custom' | 'scan' | 'quick-start'`) with `useState` only — zero persistence. The picker view (`line 59-82`) is **outside** the `AnimatePresence` wrapper (`line 85`), which only wraps the sub-flow views.
- **Pack flow** (`pack-onboarding.tsx`): 4 numeric steps, tracks `connectedProviders`, `selectedRepo`, `threshold`, `channel`. No persistence. The `checkIntegrationHealth` useEffect (`line 59-78`) only advances steps forward (`line 75: if (allRequired) setStep(2)`) — it never regresses backward.
- **Scan flow** (`onboarding-scan-flow.tsx`): 7 step states, already has localStorage persistence via `SCAN_CACHE_KEY` with version=1 and TTL=5min. Has `beforeunload` handler during 'applying' step (`line 111-119`). The pattern to extend.
- **Custom rule flow** (`custom-rule-onboarding.tsx`): 3 numeric steps, tracks provider/template/repo. Has its own "Skip setup" Link at `line 185`. No persistence.
- **Quick Start** (`quick-start-flow.tsx`): ~30 seconds, 6 step states. Excluded from persistence per review consensus.

### Session Access
The app uses `next-auth`. Session data is accessed via `useSession()` from `next-auth/react`, which returns `{ data: session, status }` where `status` is `'loading' | 'authenticated' | 'unauthenticated'`. The `orgId` is at `session.user.orgId`. The onboarding page currently does NOT import `useSession` — this must be added.

### Key Discoveries
- `onboarding-scan-flow.tsx:34-43` already implements the exact localStorage pattern we'll extend (versioned, TTL'd, cleared on success)
- `pack-onboarding.tsx:59-78` already runs `checkIntegrationHealth` on mount — but only advances forward, never regresses
- `page.tsx:15` View type and `page.tsx:30-31` state management are the insertion points for persistence
- The `ProblemPicker` component renders when `view === 'picker'` at `page.tsx:59-82` — outside `AnimatePresence` (line 85). The resume banner needs its own `AnimatePresence` wrapper for exit animations.
- `shadow-empty-state.tsx:23-25` contains a single `<p>` spanning multiple lines — the full paragraph content must be matched for replacement, not just the "Shadow results" fragment.

### Terminology Current State
- `enforcement-picker.tsx:38` — heading says "Enforcement Level", `line 39` aria-label says "Enforcement level"
- `rule-state-control.tsx:17` — mode label says "Shadow"
- `shadow-empty-state.tsx:22` — heading says "Shadow mode is active"
- `simulation-summary.tsx:42` — label says "Shadow Mode", `line 50` says "Shadow Runs", `line 60` says "Evaluations"
- `confidence-meter.tsx:48-50` — status text uses "evaluation" / "Evaluated", `line 65` aria-label says "Shadow confidence"
- `policies/[id]/page.tsx:238` — tab labeled "Evaluations", `line 205` stat card "Evaluations", `line 278` empty state "No evaluations yet"
- `policies/new/page.tsx:21` — step description says "How should it be enforced?"
- `time-constraints-editor.tsx:76` — heading says "Schedule Constraints"

## What We're NOT Doing

- **NOT renaming "Webhook"** — semantically wrong (webhooks receive events, not send notifications). Both reviews flagged as a blocker.
- **NOT renaming "Pack"** — "Starter kit" implies you outgrow it; devs understand "pack" from npm/Ansible/VS Code. "Protection bundle" sounds like insurance.
- **NOT renaming "PR Health"** — already plain language, "Pull Request Quality" is 3x longer with no clarity gain.
- **NOT merging Shadow mode and Observe** — different features (rules vs policies) that serve different purposes. Rules get "Watch", policies keep "Observe".
- **NOT renaming "Policy-as-code"** — doesn't appear anywhere in the product UI.
- **NOT persisting Quick Start** — 30-second flow, resume prompt adds more friction than it saves.
- **NOT adding server-side persistence** — localStorage MVP is sufficient. Cross-device is future scope.
- **NOT changing API endpoints, URL routes, or database columns** — UI labels are a presentation concern.
- **NOT adding "In plain terms" toggle** — tagged as nice-to-have opportunity, out of scope for this PR.
- **NOT renaming component files** (`shadow-empty-state.tsx` stays as-is) — internal file names match the data model value `'shadow'`. A code comment explains the naming convention.

## Implementation Approach

6 phases, ordered by dependency:

1. **Persistence utility** — the shared localStorage infrastructure
2. **Resume banner + page integration** — the UX users see
3. **Sub-flow persistence** — save/restore in each onboarding flow
4. **Terminology constants + label changes** — shared vocabulary map + the plain language updates
5. **Transition hints for renamed terms** — one-time "(previously: X)" hints for returning users
6. **Verification** — manual testing of all flows

---

## Phase 1: Persistence Utility Module

### Overview
Create the shared localStorage utility that all onboarding flows will use. Mirrors the proven `SCAN_CACHE_KEY` pattern from `onboarding-scan-flow.tsx:34-43`.

### Implementation

#### 1. New persistence utility
**File**: `apps/web/src/lib/onboarding-persistence.ts` (NEW)

```typescript
// SECURITY: flowState must NEVER contain tokens, credentials, or auth state.
// Only navigation state and non-sensitive config (repo names, thresholds, channel names).

const STORAGE_KEY = 'tinyops_onboarding_progress';
const STORAGE_VERSION = 1;
const TTL_MS = 72 * 60 * 60 * 1000; // 72 hours — covers Friday-to-Monday gap

const TERMINAL_STEPS = ['success', 'applying', 'all-clear'];

interface OnboardingProgressMeta {
  packName: string;
  stepLabel: string;
  totalSteps: number;
  currentStep: number;
  completedSummary: string; // e.g. "GitHub connected. Repository: acme/api."
}

interface OnboardingProgress {
  version: number;
  savedAt: number;
  orgId: string;
  view: 'pack' | 'custom' | 'scan';  // NO 'picker' or 'quick-start'
  packId: string | null;
  flowState: Record<string, unknown>;
  meta: OnboardingProgressMeta;
}

// Public API:
export function saveOnboardingProgress(
  orgId: string,
  progress: Omit<OnboardingProgress, 'version' | 'savedAt' | 'orgId'>
): void;
// Wraps in try/catch. Silently fails on QuotaExceededError or missing localStorage.
// Does NOT save if meta.stepLabel is a terminal step.
// Validates flowState shape with lightweight runtime check before writing.

export function loadOnboardingProgress(orgId: string): OnboardingProgress | null;
// Returns null if: missing, expired (>72h), wrong version, different org,
// JSON parse error, or failed shape validation.
// Uses lightweight shape check: must have version, savedAt, orgId, view, meta fields.

export function clearOnboardingProgress(): void;
// Removes the key. Called on: completion, "Start fresh", "Skip setup", TTL expiry.

// Note: pack validation is done at the call site (Phase 2) using PACK_REGISTRY directly,
// NOT inside this utility. This keeps the utility tree-shakeable and decoupled from
// the shared package's pack constants.
```

**Key design decisions:**
- **72-hour TTL** — covers the Friday-to-Monday gap without the staleness risk of 7 days. Integration tokens are unlikely to expire in 72h; repo state is unlikely to change significantly.
- Namespace by `orgId` inside the stored object (not in the key name) — simpler, single key. Stale data from a different org persists in localStorage but is never shown (filtered on read). Cleared when any progress completes.
- `flowState` is `Record<string, unknown>` — each sub-flow defines its own shape. Lightweight runtime shape validation on both write and read (check required keys exist, correct types) prevents crashes from schema drift across app versions.
- Terminal steps (`success`, `applying`, `all-clear`) are never saved.
- All reads/writes wrapped in try/catch with fallback to `null`/no-op. Handles `QuotaExceededError`, missing `localStorage` (Safari private mode), and corrupted JSON.
- `completedSummary` in meta provides context for the resume banner about what the user already accomplished.
- Pack validation is NOT inside this utility — done at the call site to avoid importing `PACK_REGISTRY` into the utility module (keeps bundle size minimal for tree-shaking).

### Tests (TDD)

#### Unit Tests
- `onboarding-persistence.test.ts`:
  - `saveOnboardingProgress` writes valid JSON to localStorage
  - `saveOnboardingProgress` silently handles `QuotaExceededError`
  - `saveOnboardingProgress` rejects terminal steps (does not write)
  - `saveOnboardingProgress` validates flowState shape before writing
  - `loadOnboardingProgress` returns null for missing key
  - `loadOnboardingProgress` returns null for expired TTL (>72h)
  - `loadOnboardingProgress` returns null for wrong version
  - `loadOnboardingProgress` returns null for different orgId
  - `loadOnboardingProgress` returns null for corrupted JSON (try/catch)
  - `loadOnboardingProgress` returns null for malformed shape (missing meta field)
  - `clearOnboardingProgress` removes the key
  - Handles missing `localStorage` (e.g., `Object.defineProperty(window, 'localStorage', { get: () => { throw new Error(); } })`)

### Success Criteria

#### Automated Verification
- [ ] `onboarding-persistence.test.ts` — all tests passing
- [ ] TypeScript: no type errors (`pnpm --filter @tinyops/web typecheck`)
- [ ] Lint: passes (`pnpm --filter @tinyops/web lint`)

#### Manual Verification
- [ ] Open browser console, call save/load/clear manually, verify localStorage contents
- [ ] Verify terminal steps are not written to localStorage

---

## Phase 2: Resume Banner + Page Integration

### Overview
Add the inline resume banner to the onboarding page. When saved progress exists, show a card between the header and ProblemPicker with pack name, step info, completed-work summary, "Continue {packName}" CTA, and "Start fresh" link with explanatory subtitle.

### Implementation

#### 1. Resume banner component
**File**: `apps/web/src/components/onboarding/resume-banner.tsx` (NEW)

A `motion.div` that renders between the header and ProblemPicker:
- Shows pack name + step label + "Step X of Y"
- Shows `completedSummary` below step label (e.g., "GitHub connected. Repository: acme/api.")
- "Continue {packName}" as primary accent Button (falls back to "Continue setup" if packName > 20 chars)
- "Start fresh" as de-emphasized text button with subtitle: "Resets your setup choices. Connections and policies stay." in `text-2xs text-content-tertiary`
- Wrapped in its own `<AnimatePresence>` for exit animation (since the picker view is outside the page's main AnimatePresence at `page.tsx:85`)
- Entrance animation: `initial={{ opacity: 0, y: -8 }}`, `animate={{ opacity: 1, y: 0 }}`, `duration: 0.2`
- Exit animation: `exit={{ opacity: 0 }}`, `transition={{ duration: 0.15 }}`
- Respects `useReducedMotion()` — conditionally disables initial/animate/exit when reduced motion preferred
- `role="status"` for semantic meaning (screen reader discovery via tab order, NOT relying on `aria-live` auto-announcement since the banner renders on initial mount which won't trigger live region announcements)
- Keyboard accessible: Tab order → Continue button → Start fresh button. Continue is the first focusable element so Enter works naturally.
- Mobile responsive: `className="p-3 sm:p-4"` (explicit Tailwind responsive class)
- Bottom margin: `mb-8` for breathing room above ProblemPicker

**Visual spec (from UX review):**
```
+-------------------------------------------------------+
|  [>]  You left off on PR Health (Step 2 of 4)         |
|       Connecting integrations                          |
|       GitHub connected. Repository: acme/api.          |
|                                                        |
|  [Continue PR Health]                                  |
|       Start fresh                                      |
|       Resets your setup choices. Connections stay.      |
+-------------------------------------------------------+
```

Styling: `rounded-xl border border-accent/20 bg-accent/[0.03] p-3 sm:p-4 mb-8`

#### 2. "Progress saved" micro-indicator component
**File**: `apps/web/src/components/onboarding/progress-saved-indicator.tsx` (NEW)

A transient text that appears for 1.5s near the step counter on each step advance:
```tsx
// Renders "Progress saved" in text-2xs text-content-tertiary
// Uses aria-live="polite" so screen readers announce without interrupting
// Fades in/out via opacity animation (respects useReducedMotion)
// Triggered by parent passing a `savedAt` timestamp; shows when timestamp changes
```

This addresses the consumer review finding that users don't know their progress is safe and may rush to complete in one sitting.

#### 3. Modify onboarding page
**File**: `apps/web/src/app/(dashboard)/onboarding/page.tsx`

Changes:
- Import `loadOnboardingProgress`, `clearOnboardingProgress` from `@/lib/onboarding-persistence`
- Import `ResumeBanner` component
- Import `PACK_REGISTRY` from `@tinyops/shared` (for pack validation at the call site)
- Import `useSession` from `next-auth/react` to obtain `orgId`
- Import `apiClient` for the already-activated pack check

**Session and persistence loading strategy:**

```typescript
const { data: session, status: sessionStatus } = useSession();
const orgId = session?.user?.orgId;

// Read localStorage unconditionally on mount using useState initializer.
// This is synchronous — no flash of picker before banner.
const [rawSavedProgress] = useState(() => {
  try {
    const raw = localStorage.getItem('tinyops_onboarding_progress');
    if (!raw) return null;
    return JSON.parse(raw);
  } catch {
    return null;
  }
});

// Validate against orgId once session loads.
// While session is loading, banner is not shown (savedProgress stays null).
const [savedProgress, setSavedProgress] = useState<OnboardingProgress | null>(null);

useEffect(() => {
  if (sessionStatus !== 'authenticated' || !orgId || !rawSavedProgress) return;
  const loaded = loadOnboardingProgress(orgId);
  if (!loaded) return;
  // Validate pack still exists in registry
  if (loaded.packId && !PACK_REGISTRY[loaded.packId]) {
    clearOnboardingProgress();
    return;
  }
  setSavedProgress(loaded);
}, [sessionStatus, orgId, rawSavedProgress]);
```

**URL param precedence:** If `searchParams.get('pack')` is present, do NOT show the resume banner and do not load saved progress for that page render. The URL param represents explicit intent and takes priority.

```typescript
const preselectedPack = searchParams.get('pack');
// Skip persistence when URL has explicit pack selection
if (preselectedPack) {
  // Do not set savedProgress — banner will not show
}
```

**Already-activated pack check:** After `loadOnboardingProgress` returns saved state, cross-check whether the referenced pack is already activated. The `ProblemPicker` already calls `apiClient.listPacks()` — share that data. If the pack is already active, clear progress silently and don't show the banner.

**Rendering structure:**
```tsx
{view === 'picker' && (
  <div>
    {/* Header with logo + Skip setup (lines 61-74) */}
    <AnimatePresence>
      {savedProgress && (
        <ResumeBanner
          key="resume"
          progress={savedProgress}
          onResume={handleResume}
          onStartFresh={handleStartFresh}
        />
      )}
    </AnimatePresence>
    <ProblemPicker ... />
  </div>
)}
```

The banner gets its own `<AnimatePresence>` wrapper because the picker view is outside the page's main AnimatePresence (at `page.tsx:85`). This ensures the banner's exit animation works when the user clicks "Continue" and the view transitions.

**"Skip setup" link refactor:** Convert the `<Link>` at `page.tsx:68-73` to a `<button>` with `onClick` that calls `clearOnboardingProgress()` then `router.push('/dashboard')`. This ensures localStorage is cleared before navigation.

**"Continue setup" handler:**
```typescript
const handleResume = () => {
  setIsResuming(true);
  setView(savedProgress.view);
  setSelectedPackId(savedProgress.packId);
  // Sub-flow receives flowState via initialState prop
};
```

**"Start fresh" handler:**
```typescript
const handleStartFresh = () => {
  clearOnboardingProgress();
  setSavedProgress(null);
  // No confirmation dialog — not destructive enough for developer tool
};
```

#### 4. Add StorageEvent listener for multi-tab sync
In the onboarding page, add:
```typescript
useEffect(() => {
  const handler = (e: StorageEvent) => {
    if (e.key === 'tinyops_onboarding_progress') {
      if (!e.newValue) {
        setSavedProgress(null);
      }
      // Note: we only sync deletions across tabs.
      // If Tab B advances the step, Tab A still shows the original banner state.
      // This is acceptable: the banner only shows on the picker view, not mid-flow.
      // Documented as a known limitation.
    }
  };
  window.addEventListener('storage', handler);
  return () => window.removeEventListener('storage', handler);
}, []);
```

### Tests (TDD)

#### Unit Tests
- `resume-banner.test.tsx`:
  - Renders pack name and step info from props
  - Renders completedSummary text
  - Renders "Start fresh" with explanatory subtitle
  - "Continue {packName}" calls onResume callback (uses pack name in button text)
  - "Start fresh" calls onStartFresh callback
  - Has `role="status"`
  - Buttons are keyboard accessible (tab order)
  - Respects reduced motion preference

### Success Criteria

#### Automated Verification
- [ ] `resume-banner.test.tsx` — all tests passing
- [ ] TypeScript: no type errors
- [ ] Lint: passes

#### Manual Verification
- [ ] Navigate to /onboarding with no saved state — no banner visible
- [ ] Save mock progress to localStorage manually, refresh — banner appears with correct info including completedSummary
- [ ] Click "Continue PR Health" — navigates to correct view
- [ ] Click "Start fresh" — banner disappears, localStorage cleared. Subtitle reads "Resets your setup choices. Connections and policies stay."
- [ ] Click "Skip setup" — localStorage cleared, navigates to dashboard
- [ ] Open two tabs, clear progress in one — banner disappears in the other
- [ ] Navigate to `/onboarding?pack=cost-guard` with saved PR Health progress — no banner shown (URL param wins)
- [ ] Complete a pack via /policies, then visit /onboarding — no stale banner (already-activated check)
- [ ] While session is loading — no banner flash (waits for session)
- [ ] Banner exit animation plays smoothly when clicking "Continue" (AnimatePresence wrapper)

---

## Phase 3: Sub-Flow Persistence (Save + Restore)

### Overview
Wire up save and restore in each eligible onboarding flow. Each sub-flow saves on forward step advance and config changes, and accepts an optional `initialState` prop for restoration. All flows validate integration health on mount regardless of `initialState`.

### Implementation

#### 1. Pack Onboarding
**File**: `apps/web/src/components/onboarding/pack-onboarding.tsx`

Changes:
- Add `initialState?: Record<string, unknown>` to `PackOnboardingProps` (line 32-35)
- Add `isResuming?: boolean` prop to control progress bar animation
- On mount: if `initialState` provided, hydrate `step`, `selectedRepo`, `threshold`, `channel` from it. Use lightweight shape validation (check expected keys exist and have correct types) before hydrating — fall back to step 1 if shape is invalid.
- **Always** run the existing `checkIntegrationHealth` useEffect (line 59-78) even when `initialState` is provided. This validates that saved "connected" state is still true.
- **Add backward-regression logic** to the health check useEffect: if `initialState` was provided with `step > 1` but a required provider is unhealthy, set a `wasRegressed` state flag and `setStep(1)`. Currently this useEffect only advances forward (`line 75`); add regression:

```typescript
// After health check completes:
const allRequired = requiredProviders.every((p) => connected.has(p));
if (allRequired) {
  setStep(Math.max(step, 2)); // advance if needed
} else if (initialState && step > 1) {
  setStep(1);
  setWasRegressed(true); // triggers regression alert
}
```

- **Regression alert:** When `wasRegressed` is true, show an inline alert above the connect form in step 1:
```tsx
{wasRegressed && (
  <div className="flex items-center gap-2 rounded-lg border border-warning/20 bg-warning/5 px-3 py-2 mb-4">
    <AlertCircle className="h-4 w-4 text-warning shrink-0" />
    <p className="text-xs text-content-secondary">
      Your {regressionProvider} connection expired while you were away. Reconnect to continue where you left off.
    </p>
  </div>
)}
```

- **Save behavior:**
  - Save immediately on forward step advance (no debounce). Only forward movement triggers saves — backward navigation (in-flow Back button) does NOT overwrite saved state. Track a `highWaterStep` that only increments.
  - Save on config change with 500ms debounce using a simple `useRef`/`setTimeout`-based debounce (no external dependency needed — avoids adding `use-debounce` package).
  - Save immediately on integration connect.
  - Do NOT save on: step 4 (activate/success terminal step), backward navigation.
- **`beforeunload` protection:** Add handler when `activating === true` (same pattern as scan flow `line 111-119`):
```typescript
useEffect(() => {
  if (!activating) return;
  const handler = (e: BeforeUnloadEvent) => { e.preventDefault(); };
  window.addEventListener('beforeunload', handler);
  return () => window.removeEventListener('beforeunload', handler);
}, [activating]);
```
- On successful completion: call `clearOnboardingProgress()`

**Save shape:**
```typescript
flowState: {
  step: number,
  connectedProviders: string[],
  selectedRepo: string,
  threshold: number,
  channel: string,
}
meta: {
  packName: pack.name,
  stepLabel: stepLabels[step],  // "Connect integrations" | "Configure" | "Scan" | "Activate"
  totalSteps: 4,
  currentStep: step,
  completedSummary: buildCompletedSummary(step, connectedProviders, selectedRepo),
  // e.g. "GitHub connected. Repository: acme/api."
}
```

**`completedSummary` builder:**
```typescript
// providerMeta is already defined at pack-onboarding.tsx:25-30 — reuse it.
function buildCompletedSummary(step: number, providers: Set<string>, repo: string): string {
  const parts: string[] = [];
  if (providers.size > 0) {
    const labels = [...providers]
      .map(p => providerMeta[p]?.label ?? p.charAt(0).toUpperCase() + p.slice(1))
      .join(', ');
    parts.push(`${labels} connected`);
  }
  if (repo) parts.push(`Repository: ${repo}`);
  return parts.length > 0 ? parts.join('. ') + '.' : '';
}
```

**Progress bar enhancement for resume:**
```typescript
<motion.div
  className="h-1 bg-accent origin-left rounded-full mb-8"
  initial={{ width: isResuming ? '0%' : undefined }}
  animate={{ width: `${progress}%` }}
  transition={{
    duration: isResuming ? 0.6 : 0.4,
    ease: [0.25, 0.46, 0.45, 0.94],
  }}
/>
```

**"Progress saved" indicator:** Render `<ProgressSavedIndicator>` near the progress bar. Pass a `savedAt` timestamp that updates on each successful save. The indicator shows "Progress saved" for 1.5s then fades.

#### 2. Scan Flow
**File**: `apps/web/src/components/onboarding/onboarding-scan-flow.tsx`

Changes:
- Add `initialState?: Record<string, unknown>` to `OnboardingScanFlowProps` (line 55-58)
- Increase `SCAN_CACHE_TTL` from `5 * 60 * 1000` to `24 * 60 * 60 * 1000` (line 36) — 24h for scan data specifically (shorter than the 72h onboarding progress TTL because scan results are more volatile — new repos, changed integrations, policies already applied by teammates). The "Rescan" button at >1h provides an additional freshness escape hatch.
- **Always run `checkIntegrationHealth` on mount**, regardless of `initialState`. If health check passes and `initialState` indicates a step past 'connect', go to the saved step. If health check fails, go to 'connect' step (ignoring `initialState`). This resolves the contradiction flagged by the validation review.
- **Add "Rescan" button:** When scan results are >1 hour old (check `cachedAt` timestamp), show a subtle "Rescan" text button next to the suggestions heading. Clicking it: (1) clears the scan cache, (2) navigates back to the 'scan' step, (3) does NOT clear the onboarding progress cache (so the user's nav state is preserved if they close during rescan).
- **Validate suggestions against existing policies on resume:** Before showing the suggestions checklist on resume, call `apiClient.listPolicies()` and filter out suggestions whose template IDs match already-created policies. This prevents duplicate policy creation when a teammate or the user (via /policies) already applied a suggestion.
- Coordinate with the new onboarding progress persistence: the scan cache stores scan data, the progress cache stores navigation state. Both are read on mount.
- On successful completion: `clearOnboardingProgress()` (existing `localStorage.removeItem(SCAN_CACHE_KEY)` on line 107 already handles scan cache)

#### 3. Custom Rule Onboarding
**File**: `apps/web/src/components/onboarding/custom-rule-onboarding.tsx`

Changes:
- Add `initialState?: Record<string, unknown>` prop
- Only persist if past step 1 (user has connected a provider and selected a template — there's meaningful state to save)
- **Always run integration health check on mount** when `initialState` is provided, same pattern as pack flow.
- **"Skip setup" link** at `line 185`: also call `clearOnboardingProgress()` before navigating to `/dashboard`. Convert Link to button + `router.push()` (same pattern as main page "Skip setup" refactor).
- Save shape:
```typescript
flowState: {
  step: number,
  selectedProvider: string,
  selectedTemplate: string,
  selectedRepo: string,
}
meta: {
  packName: 'Custom Rule',
  stepLabel: stepLabels[step],
  totalSteps: 3,
  currentStep: step,
  completedSummary: buildCustomSummary(step, selectedProvider, selectedTemplate),
  // e.g. "GitHub connected. Template: require-review."
}
```
- On successful test/activation: `clearOnboardingProgress()`

#### 4. Quick Start Flow — NO CHANGES
**File**: `apps/web/src/components/onboarding/quick-start-flow.tsx`
No persistence added. Flow is ~30 seconds. Resume prompt would add more friction than it saves.

### Tests (TDD)

#### Unit Tests
- Test that `PackOnboarding` with `initialState` starts at the saved step
- Test that `PackOnboarding` saves to localStorage on forward step advance
- Test that backward navigation does NOT trigger a save (watermark behavior)
- Test that terminal steps do not trigger saves
- Test that `clearOnboardingProgress` is called on completion
- Test that stale integration triggers regression to step 1 with `wasRegressed` flag
- Test that `beforeunload` handler activates during Pack activation
- Test that Scan Flow validates suggestions against existing policies on resume
- Test that Custom Rule "Skip setup" clears onboarding progress

### Success Criteria

#### Automated Verification
- [ ] All persistence-related tests passing
- [ ] TypeScript: no type errors across all modified files
- [ ] Lint: passes

#### Manual Verification
- [ ] **Pack flow**: Start PR Health onboarding, connect GitHub, advance to step 2, close browser. Reopen /onboarding — banner shows "PR Health (Step 2 of 4)" with "GitHub connected. Repository: acme/api." Click "Continue PR Health" — lands on step 2 with GitHub still connected and repo pre-filled.
- [ ] **Pack flow stale integration**: Connect GitHub, advance to step 2, revoke token via GitHub settings. Return to /onboarding, click "Continue" — flow regresses to step 1 with yellow alert: "Your GitHub connection expired while you were away. Reconnect to continue where you left off."
- [ ] **Pack flow beforeunload**: Start activation (step 4 apply), attempt to close browser — beforeunload warning appears.
- [ ] **Scan flow**: Start scan, get to suggestions step, close browser. Return — banner shows scan flow progress. Click "Continue" — scan results restored from cache. If results >1h old, "Rescan" button visible.
- [ ] **Scan flow duplicate prevention**: Complete a suggestion's policy via /policies. Return to scan flow resume — that suggestion is filtered out.
- [ ] **Custom rule flow**: Connect GitHub, select a template, close browser. Return — banner shows custom rule progress.
- [ ] **Custom rule "Skip setup"**: Click skip in custom rule flow — localStorage cleared.
- [ ] **Quick Start**: Start quick start, close browser. Return — no resume banner (Quick Start excluded).
- [ ] **Pack removed**: Save progress on a pack. Manually remove it from PACK_REGISTRY. Return — no banner (stale state silently cleared).
- [ ] **TTL expiry**: Save progress, set `savedAt` to >72h ago in localStorage. Return — no banner.
- [ ] **Completion clears state**: Complete any flow end-to-end. Check localStorage — key removed.
- [ ] **"Progress saved" indicator**: Advance a step — brief "Progress saved" text appears for 1.5s near progress bar.
- [ ] **Back button**: Navigate back from step 3 to step 2, close browser. Reopen — banner shows step 3 (watermark, not step 2).

---

## Phase 4: Terminology Constants + Plain Language Label Changes

### Overview
Create a shared terminology constants file, then replace 6 jargon terms with clearer alternatives across 13 files. Both reviews agreed on these changes. Internal code identifiers, API endpoints, and YAML keys remain unchanged.

### Implementation

#### 0. Shared terminology constants
**File**: `packages/shared/src/constants/terminology.ts` (NEW)

```typescript
export const TERMINOLOGY = {
  ruleModes: {
    disabled: { label: 'Off' },
    shadow: { label: 'Watch' },
    live: { label: 'Live' },
  },
  enforcement: {
    advisory: { label: 'Observe' },
    warn: { label: 'Warn' },
    block: { label: 'Require' },
  },
  evaluation: 'Check',
  evaluationPlural: 'Checks',
  evaluationHistory: 'Check history',
  evaluationStat: 'Checks run',
  scheduleGuard: 'Timing rules',
} as const;
```

This file establishes the canonical vocabulary. Phase 4 label changes reference this file where practical (at minimum, `rule-state-control.tsx` and `enforcement-picker.tsx` import from it). Other files do direct string replacement for simplicity — the constants file prevents drift for future features.

#### 1. Enforcement Picker — heading + aria
**File**: `apps/web/src/components/policy-builder/enforcement-picker.tsx`

| Line | Current | New |
|------|---------|-----|
| 38 | `"Enforcement Level"` | `"When a PR fails"` |
| 39 | `aria-label="Enforcement level"` | `aria-label="PR failure response"` |

Note: The `aria-label` uses "PR failure response" (not "When a PR fails") because screen readers announce it as "{label}, radiogroup" — "PR failure response, radiogroup" is clear, while "When a PR fails, radiogroup" is confusing.

#### 2. Enforcement Badge — aria
**File**: `apps/web/src/components/ui/enforcement-badge.tsx`

| Line | Current | New |
|------|---------|-----|
| 26 | `` aria-label={`Enforcement level: ${config.label}`} `` | `` aria-label={`Policy response: ${config.label}`} `` |

Note: Uses "Policy response" (not just "Response") for screen reader clarity — "Response: Observe" is ambiguous, "Policy response: Observe" is unambiguous.

#### 3. Policy Creation — step description
**File**: `apps/web/src/app/(dashboard)/policies/new/page.tsx`

| Line | Current | New |
|------|---------|-----|
| 21 | `description: 'How should it be enforced?'` | `description: 'What happens when a PR fails?'` |

#### 4. Policy Detail — tab + stat + empty state
**File**: `apps/web/src/app/(dashboard)/policies/[id]/page.tsx`

| Line | Current | New |
|------|---------|-----|
| 205 | `"Evaluations"` (stat card label) | `"Checks run"` |
| 238 | `{ id: 'evaluations', label: 'Evaluations' }` | `{ id: 'evaluations', label: 'Check history' }` |
| 278 | `"No evaluations yet"` | `"No checks yet — this policy will run the next time a PR is pushed"` |

Note: The tab `id` stays `'evaluations'` (internal identifier), only the `label` changes. Empty state now includes actionable context per consumer review.

#### 5. Rule State Control — mode label
**File**: `apps/web/src/components/rules/rule-state-control.tsx`

| Line | Current | New |
|------|---------|-----|
| 17 | `{ value: 'shadow', label: 'Shadow' }` | `{ value: 'shadow', label: 'Watch' }` |

Import `TERMINOLOGY` from `@tinyops/shared` and reference `TERMINOLOGY.ruleModes.shadow.label` to establish the pattern.

#### 6. Shadow Empty State — heading + body
**File**: `apps/web/src/components/rules/shadow-empty-state.tsx`

Add a code comment at the top of the file:
```tsx
// Component name kept as ShadowEmptyState to match internal mode value "shadow"
// User-facing label is "Watch mode" per terminology standards
```

| Line | Current | New |
|------|---------|-----|
| 22 | `"Shadow mode is active"` | `"Watch mode is active"` |
| 23-25 | Full `<p>`: `"This rule will evaluate on its normal schedule but won't execute actions. Shadow results will appear here."` | `"This rule will evaluate on its normal schedule but won't execute actions. Watch results will appear here."` |
| 26-28 | `"Shadow evaluations count toward your daily execution limit."` | `"Watch-mode checks count toward your daily execution limit."` |

Note: Line 23-25 is a single `<p>` element — the entire paragraph content must be matched for replacement.

#### 7. Simulation Summary — labels
**File**: `apps/web/src/components/rules/simulation-summary.tsx`

| Line | Current | New |
|------|---------|-----|
| 42 | `"Shadow Mode"` | `"Watch Mode"` |
| 50 | `label="Shadow Runs"` | `label="Watch Runs"` |
| 60 | `label="Evaluations"` | `label="Checks"` |

#### 8. Confidence Meter — aria + status text
**File**: `apps/web/src/components/rules/confidence-meter.tsx`

| Line | Current | New |
|------|---------|-----|
| 48 | `'Waiting for first evaluation...'` | `'Waiting for first check...'` |
| 50 | `` `Evaluated ${evaluationCount} times...` `` | `` `Checked ${evaluationCount} times...` `` |
| 65 | `` `Shadow confidence: ${successCount}...` `` | `` `Watch confidence: ${successCount}...` `` |

#### 9. Time Constraints Editor — heading
**File**: `apps/web/src/components/rule-builder/time-constraints-editor.tsx`

| Line | Current | New |
|------|---------|-----|
| 76 | `"Schedule Constraints"` | `"Timing rules"` |

#### 10. Rules List Page — badge
**File**: `apps/web/src/app/(dashboard)/rules/page.tsx`

| Line | Current | New |
|------|---------|-----|
| 534 | `<Badge variant="shadow">Shadow</Badge>` | `<Badge variant="shadow">Watch</Badge>` |

#### 11. Rule Detail Page — labels + dialogs
**File**: `apps/web/src/app/(dashboard)/rules/[id]/page.tsx`

| Line | Current | New |
|------|---------|-----|
| 451 | `rule.mode === 'shadow' ? 'Shadow'` | `rule.mode === 'shadow' ? 'Watch'` |
| 626 | `"Tip: Use Shadow mode to verify..."` | `"Tip: Use Watch mode to verify this rule works correctly before it executes real actions."` |
| 913 | `<Badge variant="shadow">shadow</Badge>` | `<Badge variant="shadow">watch</Badge>` |
| 952 | `"Would Have Executed"` | `"Would have executed"` (lowercase for consistency) |
| 956 | `"Simulated — not actually sent"` | Keep as-is (already clear) |
| 1083 | `"Enable Shadow Mode?"` | `"Enable Watch Mode?"` |
| 1084-1090 | Shadow mode description in modal | Update all "Shadow"/"shadow" references to "Watch"/"watch" |

### What We're NOT Changing (explicit)

| Term | Reason |
|------|--------|
| "Webhook" | Standard developer term. Renaming to "Automatic notification" is semantically wrong. |
| "Pack" / "protection pack" | Understood by devs (npm packs, VS Code packs). "Starter kit" implies temporary. |
| "PR Health" | Already plain language. "Pull Request Quality" is 3x longer, no clarity gain. |
| Shadow/Observe distinction | Shadow (rules: won't execute actions) → "Watch". Observe (policies: won't block merges) → stays "Observe". Different features, different words. |
| API field names | `enforcementLevel`, `evaluationCount` etc. — internal, not user-facing. |
| YAML keys | `schedule_guard`, `enforcement_level` — developer-facing config. |
| Badge CSS variant `"shadow"` | Internal class name, not user-facing text. |
| Component/file names | `ShadowEmptyState`, `shadow-empty-state.tsx` — match internal mode value. Code comment explains convention. |

### Tests (TDD)

#### Unit Tests
- Snapshot or text-match tests for updated labels in enforcement-picker, rule-state-control, shadow-empty-state
- Verify aria-labels are updated in enforcement-badge (`"Policy response: Observe"`), confidence-meter (`"Watch confidence"`)
- Verify `TERMINOLOGY` constants export correct values
- Verify enforcement-picker radiogroup `aria-label` is `"PR failure response"`

### Success Criteria

#### Automated Verification
- [ ] TypeScript: no type errors across all 13 modified files + new terminology.ts
- [ ] Lint: passes
- [ ] Existing tests still pass (no regressions from label changes)

#### Manual Verification
- [ ] **Policy builder**: Create new policy — step 3 says "What happens when a PR fails?" and picker heading says "When a PR fails"
- [ ] **Policy detail**: View a policy with evaluations — tab says "Check history", stat says "Checks run", empty state says "No checks yet — this policy will run the next time a PR is pushed"
- [ ] **Rule state control**: Toggle shows "Off / Watch / Live" (not "Shadow")
- [ ] **Rule detail (watch mode)**: Header badge says "Watch", tip says "Watch mode", execution section says "watch"
- [ ] **Enable watch mode dialog**: Title says "Enable Watch Mode?", description updated
- [ ] **Shadow empty state**: Says "Watch mode is active" and "Watch results will appear here"
- [ ] **Simulation summary**: Shows "Watch Mode", "Watch Runs", "Checks"
- [ ] **Confidence meter**: Status text says "Waiting for first check..." and "Checked X times"
- [ ] **Time constraints**: Section heading says "Timing rules"
- [ ] **Rules list**: Shadow rules show "Watch" badge
- [ ] **Screen reader audit**: enforcement-picker announces "PR failure response, radiogroup". Enforcement badge announces "Policy response: Observe". Confidence meter announces "Watch confidence: X of Y successful runs".

---

## Phase 5: Transition Hints for Renamed Terms

### Overview
Add one-time inline hints for returning users who learned the old terminology. Uses the existing localStorage `_seen` pattern from `time-constraints-editor.tsx`. Hints show for 30 days after deploy, then auto-remove.

### Implementation

#### 1. Transition hint component
**File**: `apps/web/src/components/ui/transition-hint.tsx` (NEW)

```tsx
interface TransitionHintProps {
  storageKey: string; // e.g. 'tinyops_term_watch_seen'
  previousTerm: string; // e.g. 'Shadow'
}

// Renders "(previously: {previousTerm})" in text-2xs text-content-tertiary
// Behavior:
//   1. On first render: check localStorage for storageKey.
//   2. If key is ABSENT: show the hint, set the key with `{ firstSeen: Date.now() }`.
//   3. On subsequent renders: read the key. If `Date.now() - firstSeen < 30 days`,
//      continue showing the hint. If >= 30 days, hide the hint permanently.
// In summary: hint is VISIBLE for the first 30 days after initial encounter,
// then auto-hides forever. This gives returning users a transition window.
// All localStorage operations wrapped in try/catch (graceful fallback: show hint).
```

#### 2. Apply transition hints to renamed terms

| Location | Hint text | Storage key |
|----------|-----------|-------------|
| `rule-state-control.tsx` below "Watch" | `(previously: Shadow)` | `tinyops_term_watch_seen` |
| `policies/[id]/page.tsx` below "Check history" tab | `(previously: Evaluations)` | `tinyops_term_checks_seen` |
| `enforcement-picker.tsx` below "When a PR fails" | `(previously: Enforcement Level)` | `tinyops_term_enforcement_seen` |
| `time-constraints-editor.tsx` below "Timing rules" | `(previously: Schedule Constraints)` | `tinyops_term_timing_seen` |

Note: Only applied to the 4 most visible renamed labels. The "Watch" label in simulation-summary, confidence-meter, empty-state, etc. does NOT get hints — one hint per concept is sufficient.

### Tests (TDD)

#### Unit Tests
- `transition-hint.test.tsx`:
  - Shows hint when localStorage key is not set
  - Hides hint when localStorage key is set and <30 days old
  - Hides hint when localStorage key is set and >30 days old
  - Handles missing localStorage gracefully

### Success Criteria

#### Automated Verification
- [ ] `transition-hint.test.tsx` — all tests passing
- [ ] TypeScript: no type errors
- [ ] Lint: passes

#### Manual Verification
- [ ] First visit after deploy: transition hints visible below renamed labels
- [ ] Second visit: hints still visible (within 30 days)
- [ ] After 30 days (mock timestamp): hints no longer visible
- [ ] Incognito mode: hints visible (no localStorage = always first visit)

---

## Phase 6: End-to-End Verification

### Overview
Manual walkthrough of all modified flows to catch integration issues.

### Verification Checklist

#### Onboarding Persistence (Happy Paths)
- [ ] Pack flow: start → close → resume → complete → localStorage cleared
- [ ] Scan flow: start → close → resume → complete → localStorage + scan cache cleared
- [ ] Custom rule: start → close → resume → complete → localStorage cleared

#### Onboarding Persistence (Edge Cases)
- [ ] Stale integration on resume → flow regresses to connect step WITH yellow alert message
- [ ] Removed pack on resume → banner not shown, state cleared
- [ ] TTL expired (>72h) → banner not shown, state cleared
- [ ] Incognito mode → no banner, no errors (persistence silently skipped)
- [ ] QuotaExceededError → no errors, persistence silently fails
- [ ] Browser back button mid-flow → progress bar correct, watermark saves highest step
- [ ] Two tabs open → clear in one, banner updates in other
- [ ] Complete onboarding, visit /onboarding again → no banner
- [ ] "Skip setup" link (main page) → localStorage cleared
- [ ] "Skip setup" link (custom rule flow) → localStorage cleared
- [ ] URL `?pack=` param present with saved progress → URL wins, no banner
- [ ] Already-activated pack with saved progress → no banner, state cleared
- [ ] Session still loading → no banner flash, waits for auth
- [ ] Scan flow resume with suggestions already applied as policies → those suggestions filtered out
- [ ] Scan results >1h old on resume → "Rescan" button visible
- [ ] "Progress saved" indicator appears on step advance

#### Plain Language (Consistency Check)
- [ ] The word "Shadow" does not appear in any user-facing text (search all rendered pages)
- [ ] The word "Evaluation" does not appear as a label/heading in policies (still OK in code/API)
- [ ] "Enforcement Level" does not appear as a heading (still OK as internal concept)
- [ ] "Schedule Constraints" does not appear as a heading
- [ ] aria-labels all updated: "PR failure response", "Policy response: X", "Watch confidence"
- [ ] Transition hints visible for renamed terms on first visit

---

## Performance Considerations

- **localStorage reads are synchronous** — use `useState` initializer pattern (`useState(() => loadOnboardingProgress(orgId))`) so the raw read happens during render, no flash of picker before banner
- **Session loading gates banner display** — banner only shows after `useSession` returns `'authenticated'`. While loading, no banner is rendered (prevents flash of stale/wrong-org data)
- **No network requests for the banner** — integration validation happens AFTER the user clicks "Continue", not before showing the banner. Pack validation against PACK_REGISTRY is synchronous.
- **Save behavior** — step advance saves are immediate (no debounce). Config changes (repo picker, threshold slider, channel input) are debounced at 500ms using a simple `useRef`/`setTimeout`-based debounce to avoid thrashing localStorage.
- **Scan cache TTL increase** (5min → 24h) — scan data uses a shorter TTL than onboarding progress (24h vs 72h) because scan results are more volatile. "Rescan" button appears if >1h old. Suggestions validated against existing policies on resume to prevent duplicates.
- **Transition hints** use individual localStorage keys (one per term) — trivial storage cost, no performance impact.

## Migration Notes

- No database changes
- No API changes
- localStorage key `tinyops_onboarding_progress` is new — no migration needed
- Existing `tinyops_scan_cache` key continues to work; TTL changes from 5min to 24h
- Term changes are UI-only — no API contract, URL, or database column changes
- Badge variant `"shadow"` in CSS is unchanged (internal class name)
- New `packages/shared/src/constants/terminology.ts` — new export, no breaking changes
- Transition hint localStorage keys (`tinyops_term_*_seen`) are new — auto-expire after 30 days

## References

- Issue #133: https://github.com/Okekejr/tinyops/issues/133
- Issue #134: https://github.com/Okekejr/tinyops/issues/134
- UX Review #133: `.context/reviews/ux-review-133.md`
- UX Review #134: `.context/reviews/ux-review-134.md`
- Consumer Review #133: `.context/reviews/consumer-review-133.md`
- Consumer Review #134: `.context/reviews/consumer-review-134.md`
- Senior Review (Plan): `.context/reviews/senior-review-plan.md`
- Consumer Review (Plan): `.context/reviews/consumer-review-plan.md`
- UX Review (Plan): `.context/reviews/ux-review-plan.md`
- Validation Review (Plan): `.context/reviews/validate-review-plan.md`
- Existing scan cache pattern: `apps/web/src/components/onboarding/onboarding-scan-flow.tsx:34-43`
- PACK_REGISTRY: `packages/shared/src/constants/packs.ts:20-59`
