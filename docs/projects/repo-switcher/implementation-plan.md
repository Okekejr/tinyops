## AI Context Summary

- **Purpose**: Add a repo switcher to the PR Health dashboard so users can change their monitored repo without deactivating/re-onboarding, with multi-repo as a future Pro upsell
- **Use When**: Implementing issue #81 — PR Health repo switcher (Phase 1: switch, Phase 2: multi-repo)
- **Key Components**: RepoSwitcher trigger, RepoSwitchPopover, SwitchConfirmation, switchRepo API endpoint, PLAN_LIMITS extension
- **Critical Dependencies**: RepoPickerCombobox, useGitHubRepos hook, pr-health.service (deactivate/activate/scan), rules.service (activatePack/deactivatePack)
- **Common Patterns**: Custom popovers via AnimatePresence + motion.div, click-outside refs, inline error states, Framer Motion spring animations
- **Related Files**: Issue #81, Business/UX/Consumer reviews, PR Health wedge strategy (Issue #37)

# PR Health: Repo Switcher Implementation Plan

## Skills To Be Used

- **manage-tests**: Use when implementing test files in Phase 2 and Phase 4

## Overview

PR Health currently locks users to a single repo chosen during onboarding. There is no way to switch repos without deactivating the entire pack and re-onboarding (7 steps, ~60-90 seconds). This plan implements a repo switcher that reduces that to 3 steps (~15 seconds) and lays groundwork for multi-repo Pro upsell.

**Scope**: Phase 1 only (single-repo switching for Free tier). Phase 2 (multi-repo) is deferred until demand is validated via analytics.

### Review Findings Incorporated

Three parallel reviews (Business, UX, Consumer) produced consensus on:

1. **Confirmation dialog is mandatory** -- switching is destructive (deletes rules, resets thresholds)
2. **Atomic API endpoint required** -- `POST /api/pr-health/switch-repo` prevents partial failure states
3. **Transition state with progress** -- reuse ScanReveal pattern inline during switch
4. **Discoverability** -- replace static text with interactive trigger (health dot + chevron)
5. **Rate-limit guard** -- prevent GitHub API exhaustion from rapid switching
6. **UpgradeBanner fix** -- wire the broken "Add Another Repo" button
7. **PLG prep** -- add `maxProtectedRepos` to PLAN_LIMITS for Phase 2

### R1 Review Cycle Findings Addressed

A senior-review, consumer-review, UX-review, and validation-review cycle identified the following issues, all resolved below:

| # | Finding | Severity | Resolution |
|---|---------|----------|------------|
| 1 | `fetchData` API signature wrong (object instead of string check) | Blocker | Fixed: use `'repo.open_issues'` check with `{ repo: newRepo }` context |
| 2 | Nested dropdown conflict (RepoPickerCombobox manages own open state/popover) | Blocker | Fixed: add `embedded` prop to render inline without own popover/click-outside |
| 3 | No rollback on activation failure | Warning | Fixed: attempt re-activation of previous repo before throwing |
| 4 | Progress animation decoupled from API response | Warning | Fixed: show all spinners from start, check off only when API returns |
| 5 | UpgradeModal import claim incorrect (line 16 is TeamInvitePrompt) | Warning | Fixed: explicitly add UpgradeModal import and state |
| 6 | HttpStatus enum not used in existing service (uses raw numeric codes) | Warning | Fixed: use raw codes matching existing convention |
| 7 | No Escape key handler on popover | Warning | Fixed: added keydown listener in useEffect |
| 8 | No `prefers-reduced-motion` support | Warning | Fixed: added motion check, zero-duration fallback |
| 9 | No focus management (focus into popover / return to trigger) | Warning | Fixed: auto-focus search on open, return focus on close |
| 10 | No ARIA live region for switch progress | Warning | Fixed: added `aria-live="polite"` status region |
| 11 | Click-outside during switching phase abandons operation | Warning | Fixed: suppress click-outside and Escape when switching |
| 12 | Dashboard shows broken refetch (passes old repo) | Warning | Fixed: only correct version shown |
| 13 | In-memory rate limit lost on restart | Nit | Documented as known Phase 1 limitation |

### R2 Review Cycle Findings Addressed

| # | Finding | Severity | Resolution |
|---|---------|----------|------------|
| 14 | `fetchData` error surfaces as 500 not 404 (plain Error, not HttpException) | Warning | Fixed: added try/catch in `switchRepo` converting to `HttpException(404)` |
| 15 | `apiClient.switchRepo` uses `this.post` but apiClient is object literal | Warning | Fixed: use `request<T>()` pattern matching existing methods |
| 16 | Embedded mode `handleSelect` still calls `setOpen(false)` | Warning | Fixed: guard with `if (!embedded)` in handleSelect |
| 17 | Rollback failure message claims "restored" even when rollback fails | Warning | Fixed: differentiate success/failure messages |
| 18 | SSR hydration mismatch for `prefersReducedMotion` at module level | False positive | Framer Motion transitions are not DOM-serialized; no hydration diff |
| 19 | Health dot shows red (score=0) during loading | Nit | Dashboard renders skeleton during loading; narrow transition window only |

## Current State Analysis

### Frontend
- Repo name is static text: `<p className="text-xs text-content-tertiary">{packStatus.repo}</p>` at `apps/web/src/app/(dashboard)/dashboard/pr-health/page.tsx:151`
- `RepoPickerCombobox` exists at `apps/web/src/components/rule-builder/repo-picker.tsx` with search, recent repos, infinite scroll, error states, keyboard nav
- `useGitHubRepos` hook at `apps/web/src/hooks/use-github-repos.ts` handles fetching, 5-min cache TTL, localStorage recents, debounced search
- No toast library -- all feedback is inline (ScanReveal pattern, button loading states)
- No Radix UI -- custom popovers via AnimatePresence + absolute positioning + click-outside refs
- `UpgradeBanner` at `apps/web/src/components/pr-health/upgrade-banner.tsx:63` has "Add Another Repo" button with **no onClick handler**
- `RepoPickerCombobox` manages its own `open` state (line 21), renders its own absolutely-positioned `<motion.ul>` dropdown (line 155+), and registers its own click-outside handler (lines 45-53) -- **cannot be embedded directly inside another popover** without refactoring

### Backend
- `deactivatePack` at `apps/api/src/modules/pr-health/pr-health.service.ts:198-200` -- deletes all pack rules for org
- `activatePack` at `apps/api/src/modules/rules/rules.service.ts:258-301` -- throws 409 if pack already exists, creates rules from YAML
- `scanRepository` at `apps/api/src/modules/pr-health/pr-health.service.ts:37-130` -- fetches PRs in batches of 10, checks 3 rules, calculates health score
- Global rate limit: 1000 req/60s per org at `apps/api/src/main.ts:24-35`
- Findings persist per-repo in DB (indexed on `orgId, repo`) -- survive deactivation
- Custom thresholds are stored on rule instances -- lost on deactivation

### Key Discoveries
- Findings table has unique index on `(orgId, repo, prNumber, rule)` at `packages/db/src/schema/findings.ts` -- findings for a previously monitored repo persist in DB and would reappear if user switches back
- `activatePack` 409 guard checks for existing rules, not specific repo -- safe for switch flow since deactivate runs first
- `ScanReveal` at `apps/web/src/components/pr-health/scan-reveal.tsx` has progress bar, status rotation, slow indicator, and staggered finding cards -- reusable pattern for switch transition
- Settings page deactivation at `apps/web/src/app/(dashboard)/dashboard/pr-health/settings/page.tsx` has **no confirmation dialog** -- direct action

## What We're NOT Doing

- Multi-repo support (Phase 2) -- deferred until demand validated via "Add Another Repo" click tracking
- Aggregated health score across repos
- Threshold preference preservation across switches (tracked as future improvement)
- Toast notification system (use inline feedback consistent with existing patterns)
- Comparative repo health views
- Per-repo notification preferences
- Mobile-responsive combobox redesign

## Implementation Approach

Four phases, each independently shippable:

1. **Backend**: Atomic `switchRepo` endpoint with rate limiting
2. **Frontend**: Repo switcher UI (trigger + popover + confirmation + progress)
3. **PLG Prep**: Fix UpgradeBanner, add `maxProtectedRepos` to PLAN_LIMITS
4. **Tests**: Unit and integration tests for switch flow

---

## Phase 1: Backend — Atomic Switch Endpoint

### Overview
Create a single `POST /api/pr-health/switch-repo` endpoint that atomically handles deactivate + activate + scan. This prevents partial-failure states where the user ends up with no active pack.

### Implementation

#### 1. Switch Repo Method
**File**: `apps/api/src/modules/pr-health/pr-health.service.ts`
**Changes**: Add `switchRepo` method

```typescript
async switchRepo(orgId: string, newRepo: string, plan: string): Promise<ScanResult> {
  this.enforceSwitchCooldown(orgId);

  // 1. Validate new repo is accessible before touching current state.
  // The GitHub provider throws a plain Error (not HttpException) for 404s,
  // so we must catch and convert to preserve the correct status code.
  const currentStatus = await this.getPackStatus(orgId);
  const previousRepo = currentStatus.repo;
  try {
    await this.integrationsService.fetchData(orgId, 'github', 'repo.open_issues', { repo: newRepo });
  } catch {
    throw new HttpException(`Repository "${newRepo}" not found or not accessible.`, 404);
  }

  // 2. Deactivate current pack (safe -- findings persist in DB)
  await this.deactivatePack(orgId);

  // 3. Activate for new repo — rollback to previous repo on failure
  let rollbackSucceeded = false;
  try {
    await this.activatePack(orgId, newRepo, plan);
  } catch (error) {
    // Attempt to restore previous repo so user is not left stranded
    if (previousRepo) {
      try {
        await this.activatePack(orgId, previousRepo, plan);
        rollbackSucceeded = true;
      } catch {
        // Rollback also failed — user must re-onboard
      }
    }
    throw new HttpException(
      rollbackSucceeded
        ? 'Something went wrong switching repos. Your previous monitoring has been restored.'
        : 'Something went wrong and we couldn\'t restore your previous monitoring. Please set up monitoring again for your preferred repo.',
      500,
    );
  }

  // 4. Record cooldown and scan new repo
  this.switchCooldowns.set(orgId, Date.now());
  return this.scanRepository(orgId, newRepo);
}
```

Key design decisions:
- **Pre-validation**: uses `fetchData(orgId, 'github', 'repo.open_issues', { repo: newRepo })` matching the existing `fetchData(orgId, provider, check, context?)` signature at `integrations.service.ts:146`. The GitHub provider throws a plain `Error` (not `HttpException`) on 404, so we wrap in try/catch and convert to `HttpException(404)`.
- **Rollback**: if activation fails after deactivation, attempts to re-activate the previous repo. Tracks `rollbackSucceeded` to differentiate error messages — "restored" vs. "please set up again".
- **Raw status codes**: matches existing service convention (`throw new HttpException('...', 500)` not `HttpStatus.INTERNAL_SERVER_ERROR`).
- **Cooldown recorded after success**: only recorded if the switch completes, not on failure.

#### 2. Rate Limit Guard
**File**: `apps/api/src/modules/pr-health/pr-health.service.ts`
**Changes**: Add in-memory rate limit for switch operations

```typescript
private switchCooldowns = new Map<string, number>();
private readonly SWITCH_COOLDOWN_MS = 5 * 60 * 1000; // 5 minutes

// Note: in-memory cooldown is a known Phase 1 limitation. It resets on server
// restart and does not sync across instances. Adequate for single-instance MVP;
// move to Redis for production scale in Phase 2.
private enforceSwitchCooldown(orgId: string): void {
  const lastSwitch = this.switchCooldowns.get(orgId);
  if (lastSwitch && Date.now() - lastSwitch < this.SWITCH_COOLDOWN_MS) {
    const remaining = Math.ceil((this.SWITCH_COOLDOWN_MS - (Date.now() - lastSwitch)) / 1000);
    throw new HttpException(
      `Please wait ${remaining} seconds before switching repos again`,
      429,
    );
  }
}
```

#### 3. Controller Endpoint
**File**: `apps/api/src/modules/pr-health/pr-health.controller.ts`
**Changes**: Add `POST /api/pr-health/switch-repo` route

```typescript
@Post('switch-repo')
async switchRepo(
  @Req() req: AuthenticatedRequest,
  @Body() body: { newRepo: string },
) {
  const org = await this.organizationsService.findById(req.user.orgId);
  return this.prHealthService.switchRepo(req.user.orgId, body.newRepo, org.plan);
}
```

### Tests (write alongside implementation -- TDD)

#### Unit Tests
- `switchRepo` uses correct `fetchData` signature: `fetchData(orgId, 'github', 'repo.open_issues', { repo: newRepo })`
- `switchRepo` converts plain Error from `fetchData` to `HttpException(404)`
- `switchRepo` validates repo accessibility before deactivating
- `switchRepo` deactivates old pack, activates new, and scans in order
- `switchRepo` throws 404 if repo is not accessible (old pack preserved)
- `switchRepo` attempts rollback to previous repo if activation fails
- `switchRepo` returns "restored" message when rollback succeeds
- `switchRepo` returns "please set up again" message when rollback fails
- `switchRepo` records cooldown only after successful switch
- Rate limit guard blocks requests within 5-minute cooldown
- Rate limit guard allows requests after cooldown expires
- Rate limit guard tracks per-org (org A cooldown doesn't block org B)

#### Integration Tests
- `POST /api/pr-health/switch-repo` returns 200 with ScanResult on success
- `POST /api/pr-health/switch-repo` returns 404 for inaccessible repo (fetchData Error converted to HttpException)
- `POST /api/pr-health/switch-repo` returns 429 within cooldown window
- `POST /api/pr-health/switch-repo` returns 401 without auth
- `POST /api/pr-health/switch-repo` rolls back to previous repo on activation failure with "restored" message
- `POST /api/pr-health/switch-repo` returns "please set up again" when rollback also fails

### Success Criteria

#### Automated Verification
- [ ] All unit tests pass
- [ ] Integration tests pass
- [ ] TypeScript compiles without errors
- [ ] Linting passes

#### Manual Verification
- [ ] Switching to a valid repo returns scan results
- [ ] Switching to an inaccessible repo returns 400 (old pack intact)
- [ ] Rapid switching returns 429 with cooldown message
- [ ] After switch, `GET /status` returns new repo
- [ ] Old repo's findings still exist in DB (query findings table directly)

---

## Phase 2: Frontend — Repo Switcher UI

### Overview
Replace the static repo name in the dashboard header with an interactive trigger that opens a popover for switching repos. Include confirmation step and progress animation.

### Implementation

#### 0. RepoPickerCombobox Embedded Mode (prerequisite)
**File**: `apps/web/src/components/rule-builder/repo-picker.tsx`
**Changes**: Add `embedded` prop to support inline rendering without own popover shell

The existing `RepoPickerCombobox` manages its own `open` state (line 21), renders an absolutely-positioned `<motion.ul>` dropdown (line 155+), and registers its own click-outside handler (lines 45-53). Embedding it inside the RepoSwitcher popover would create nested absolute positioning, competing click-outside handlers, and z-index conflicts.

Add an `embedded` prop:

```typescript
interface RepoPickerComboboxProps {
  value: string;
  onChange: (repo: string) => void;
  embedded?: boolean;
}
```

When `embedded === true`:
- Initialize `open` to `true` and skip the `setOpen(false)` in the click-outside handler (or skip registering the click-outside handler entirely)
- Guard `handleSelect` at line 68: wrap `setOpen(false)` and `inputRef.current?.blur()` with `if (!embedded)` so selecting a repo does not collapse the list inside the popover
- Remove absolute positioning from the `<motion.ul>` -- render inline (`relative` instead of `absolute z-50`)
- Remove the `AnimatePresence` enter/exit wrapper around the list (always visible)
- Reduce `max-h-64` to `max-h-48` to fit within the 320px-wide popover
- Keep all other behavior: search, keyboard nav, infinite scroll, error states, ARIA attributes

```typescript
// In handleSelect:
const handleSelect = useCallback((repo: GitHubRepo) => {
  onChange(repo.fullName);
  selectRepo(repo);
  if (!embedded) {
    setOpen(false);
    inputRef.current?.blur();
  }
  setSearch('');
  setActiveIndex(-1);
}, [onChange, selectRepo, setSearch, embedded]);
```

This is a minimal change (~12 lines of conditional logic) that preserves the component's standalone behavior when `embedded` is not set.

#### 1. RepoSwitcher Component (Trigger + Popover)
**File**: `apps/web/src/components/pr-health/repo-switcher.tsx` (new)
**Purpose**: Interactive trigger showing health dot + repo name + chevron, opens popover with repo picker

```tsx
"use client";

import { useState, useRef, useEffect, useCallback } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { ChevronDown } from "lucide-react";
import { RepoPickerCombobox } from "@/components/rule-builder/repo-picker";
import { RepoSwitchConfirm } from "./repo-switch-confirm";
import { cn } from "@/lib/utils";

interface RepoSwitcherProps {
  currentRepo: string;
  healthScore: number;
  onSwitchComplete: () => void;
}

const prefersReducedMotion =
  typeof window !== "undefined" &&
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;

const transition = prefersReducedMotion
  ? { duration: 0 }
  : { duration: 0.15, ease: "easeOut" as const };

export function RepoSwitcher({
  currentRepo,
  healthScore,
  onSwitchComplete,
}: RepoSwitcherProps) {
  const [open, setOpen] = useState(false);
  const [selectedRepo, setSelectedRepo] = useState<string | null>(null);
  const [isSwitching, setIsSwitching] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  // Click-outside to close — suppressed during switching phase
  useEffect(() => {
    if (!open) return;
    const handler = (e: MouseEvent) => {
      if (isSwitching) return;
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
        setSelectedRepo(null);
      }
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, [open, isSwitching]);

  // Escape key to close — suppressed during switching phase
  useEffect(() => {
    if (!open) return;
    const handler = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !isSwitching) {
        setOpen(false);
        setSelectedRepo(null);
        triggerRef.current?.focus();
      }
    };
    document.addEventListener("keydown", handler);
    return () => document.removeEventListener("keydown", handler);
  }, [open, isSwitching]);

  // Focus management: auto-focus search input when popover opens
  useEffect(() => {
    if (open && !selectedRepo) {
      requestAnimationFrame(() => {
        const input = containerRef.current?.querySelector<HTMLInputElement>(
          'input[type="text"]'
        );
        input?.focus();
      });
    }
  }, [open, selectedRepo]);

  const handleRepoSelect = useCallback((repo: string) => {
    if (repo === currentRepo) return;
    setSelectedRepo(repo);
  }, [currentRepo]);

  const handleSwitchComplete = useCallback(() => {
    setIsSwitching(false);
    setOpen(false);
    setSelectedRepo(null);
    triggerRef.current?.focus();
    onSwitchComplete();
  }, [onSwitchComplete]);

  const handleCancel = useCallback(() => {
    setSelectedRepo(null);
  }, []);

  return (
    <div ref={containerRef} className="relative">
      {/* Trigger */}
      <button
        ref={triggerRef}
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        aria-haspopup="dialog"
        className={cn(
          "group flex items-center gap-2 rounded-lg px-2.5 py-2 -ml-2 min-h-[44px]",
          "border border-transparent hover:border-edge hover:bg-surface-tertiary",
          "transition-all cursor-pointer",
          "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50",
          "focus-visible:ring-offset-2 focus-visible:ring-offset-surface-primary",
          open && "border-edge bg-surface-tertiary"
        )}
      >
        <span
          className={cn(
            "h-2 w-2 rounded-full shrink-0",
            healthScore >= 80 ? "bg-success" : healthScore >= 50 ? "bg-warning" : "bg-danger",
            healthScore < 80 && "animate-pulse"
          )}
          aria-label={`Health: ${healthScore}/100`}
        />
        <span className="text-xs text-content-secondary group-hover:text-content-primary transition-colors truncate max-w-[200px]">
          {currentRepo}
        </span>
        <ChevronDown
          className={cn(
            "h-3 w-3 text-content-tertiary group-hover:text-content-secondary transition-all",
            open && "rotate-180"
          )}
        />
      </button>

      {/* Popover */}
      <AnimatePresence>
        {open && (
          <motion.div
            role="dialog"
            aria-label="Switch repository"
            initial={{ opacity: 0, y: -4, scale: 0.95 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -4, scale: 0.95 }}
            transition={transition}
            className="absolute top-full left-0 mt-2 w-80 max-w-[calc(100vw-2rem)] rounded-xl border border-edge bg-surface-secondary shadow-xl z-50"
          >
            <AnimatePresence mode="wait">
              {selectedRepo ? (
                <RepoSwitchConfirm
                  key="confirm"
                  currentRepo={currentRepo}
                  newRepo={selectedRepo}
                  onConfirm={handleSwitchComplete}
                  onCancel={handleCancel}
                  onSwitchingChange={setIsSwitching}
                />
              ) : (
                <motion.div
                  key="picker"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0, x: -20 }}
                  transition={transition}
                  className="p-3"
                >
                  {/* Current repo indicator */}
                  <div className="flex items-center gap-2 px-2 py-1.5 mb-2 rounded-md bg-accent/5 border border-accent/10">
                    <span className="h-1.5 w-1.5 rounded-full bg-accent" />
                    <span className="text-xs text-content-secondary truncate">
                      {currentRepo}
                    </span>
                    <span className="text-2xs text-accent ml-auto">Active</span>
                  </div>

                  {/* Repo picker — embedded mode: inline list, no own popover */}
                  <RepoPickerCombobox
                    value=""
                    onChange={handleRepoSelect}
                    embedded
                  />

                  {/* PLG upsell footer */}
                  <div className="border-t border-edge mt-3 pt-3 flex items-center gap-2 px-1">
                    <span className="text-2xs text-content-tertiary">
                      Free plan: 1 repo at a time
                    </span>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
```

Changes from R1:
- **Escape key handler** added via `useEffect` keydown listener
- **`prefers-reduced-motion`** check with zero-duration fallback for all animations
- **Focus management**: auto-focuses search input on open, returns focus to trigger on close
- **Click-outside suppressed** during `isSwitching` phase (via `onSwitchingChange` callback)
- **`role="dialog"` and `aria-label`** on popover container
- **Focus ring** on trigger matching Button component pattern
- **`min-h-[44px]`** on trigger for touch target compliance
- **`max-w-[calc(100vw-2rem)]`** on popover for narrow viewport safety
- **`embedded` prop** passed to `RepoPickerCombobox` to avoid nested dropdown conflict
- **`border border-transparent hover:border-edge`** on trigger for persistent interactive affordance

#### 2. RepoSwitchConfirm Component (Confirmation + Progress)
**File**: `apps/web/src/components/pr-health/repo-switch-confirm.tsx` (new)
**Purpose**: Inline confirmation step that transitions to progress animation on confirm

```tsx
"use client";

import { useState, useEffect } from "react";
import { motion } from "framer-motion";
import { AlertCircle, Check, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { apiClient } from "@/lib/api-client";

type SwitchPhase = "confirm" | "switching" | "error";

interface SwitchStep {
  label: string;
  done: boolean;
}

interface RepoSwitchConfirmProps {
  currentRepo: string;
  newRepo: string;
  onConfirm: () => void;
  onCancel: () => void;
  onSwitchingChange: (switching: boolean) => void;
}

const prefersReducedMotion =
  typeof window !== "undefined" &&
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;

export function RepoSwitchConfirm({
  currentRepo,
  newRepo,
  onConfirm,
  onCancel,
  onSwitchingChange,
}: RepoSwitchConfirmProps) {
  const [phase, setPhase] = useState<SwitchPhase>("confirm");
  const [error, setError] = useState<string | null>(null);
  const [steps, setSteps] = useState<SwitchStep[]>([
    { label: "Deactivating current rules", done: false },
    { label: `Activating for ${newRepo.split("/")[1] || newRepo}`, done: false },
    { label: "Scanning open PRs", done: false },
  ]);

  // Notify parent when switching phase changes (locks popover dismissal)
  useEffect(() => {
    onSwitchingChange(phase === "switching");
  }, [phase, onSwitchingChange]);

  const handleSwitch = async () => {
    setPhase("switching");

    // All steps show as spinning from the start — no faked timers.
    // Steps check off together when the API returns.
    try {
      await apiClient.switchRepo(newRepo);
      setSteps((prev) => prev.map((s) => ({ ...s, done: true })));
      await new Promise((r) => setTimeout(r, 600));
      onConfirm();
    } catch (err: unknown) {
      const message =
        err instanceof Error ? err.message : "Something went wrong. Please try again.";
      setError(message);
      setPhase("error");
    }
  };

  if (phase === "error") {
    return (
      <motion.div
        initial={prefersReducedMotion ? false : { opacity: 0, x: 20 }}
        animate={{ opacity: 1, x: 0 }}
        className="p-4"
      >
        <div className="flex items-start gap-3">
          <AlertCircle className="h-5 w-5 text-danger shrink-0 mt-0.5" />
          <div className="space-y-2">
            <p className="text-sm font-medium text-content-primary">Switch failed</p>
            <p className="text-xs text-content-tertiary">{error}</p>
            <div className="flex gap-2 pt-1">
              <Button size="sm" variant="secondary" onClick={onCancel}>
                Close
              </Button>
              <Button size="sm" onClick={handleSwitch}>
                Retry
              </Button>
            </div>
          </div>
        </div>
      </motion.div>
    );
  }

  if (phase === "switching") {
    const doneCount = steps.filter((s) => s.done).length;
    const statusText =
      doneCount === steps.length
        ? "Switch complete"
        : `Switching repos — step ${doneCount + 1} of ${steps.length}`;

    return (
      <motion.div
        initial={prefersReducedMotion ? false : { opacity: 0, x: 20 }}
        animate={{ opacity: 1, x: 0 }}
        className="p-4 space-y-3"
      >
        <p className="text-sm font-medium text-content-primary">
          Switching to {newRepo.split("/")[1] || newRepo}...
        </p>

        {/* Screen reader live region */}
        <div aria-live="polite" aria-atomic="true" className="sr-only">
          {statusText}
        </div>

        <div className="space-y-2">
          {steps.map((step, i) => (
            <motion.div
              key={step.label}
              initial={prefersReducedMotion ? false : { opacity: 0, x: -8 }}
              animate={{ opacity: 1, x: 0 }}
              transition={{ delay: i * 0.06, duration: 0.2 }}
              className="flex items-center gap-2"
            >
              {step.done ? (
                <Check className="h-3.5 w-3.5 text-success" />
              ) : (
                <Loader2 className="h-3.5 w-3.5 text-content-tertiary animate-spin" />
              )}
              <span
                className={
                  step.done ? "text-xs text-content-secondary" : "text-xs text-content-tertiary"
                }
              >
                {step.label}
              </span>
            </motion.div>
          ))}
        </div>
      </motion.div>
    );
  }

  // Confirm phase
  return (
    <motion.div
      initial={prefersReducedMotion ? false : { opacity: 0, x: 20 }}
      animate={{ opacity: 1, x: 0 }}
      className="p-4 space-y-3"
    >
      <p className="text-sm font-medium text-content-primary">
        Switch to {newRepo.split("/")[1] || newRepo}?
      </p>
      <div className="space-y-1.5">
        <p className="text-xs text-content-tertiary">
          This will stop monitoring{" "}
          <span className="text-content-secondary">{currentRepo}</span>.
        </p>
        <p className="text-xs text-content-tertiary">
          Historical findings are preserved — you can switch back anytime.
        </p>
        <p className="text-xs text-warning/80">
          Custom thresholds will reset to defaults.
        </p>
      </div>
      <div className="flex gap-2 pt-1">
        <Button size="sm" variant="secondary" onClick={onCancel}>
          Cancel
        </Button>
        <Button size="sm" onClick={handleSwitch}>
          Switch & Scan
        </Button>
      </div>
    </motion.div>
  );
}
```

Changes from R1:
- **No faked progress timers** — all steps show spinners from the start, check off together when the API returns
- **`onSwitchingChange` callback** — notifies parent to suppress click-outside/Escape during switching
- **`aria-live="polite"` region** — announces progress to screen readers
- **`prefers-reduced-motion`** — disables entry animations when user prefers reduced motion
- **Step stagger delay** — uses 60ms (matching codebase `staggerContainer` convention) instead of 100ms
- **Error messages** — use non-technical language ("Something went wrong" not "Pack has been deactivated")

#### 3. Dashboard Integration
**File**: `apps/web/src/app/(dashboard)/dashboard/pr-health/page.tsx`
**Changes**: Replace static repo text with `RepoSwitcher` component

Add import for `RepoSwitcher` at the top of the file:
```tsx
import { RepoSwitcher } from '@/components/pr-health/repo-switcher';
```

At line 151, replace:
```tsx
<p className="text-xs text-content-tertiary">{packStatus.repo}</p>
```

With:
```tsx
<RepoSwitcher
  currentRepo={packStatus.repo}
  healthScore={score?.score ?? 0}
  onSwitchComplete={handleSwitchComplete}
/>
```

Add the `handleSwitchComplete` callback — re-fetches status first to get the new repo, then fetches score and findings for it:

```tsx
const handleSwitchComplete = useCallback(async () => {
  const newStatus = await apiClient.getPrHealthStatus();
  setPackStatus(newStatus);
  if (newStatus.activated && newStatus.repo) {
    const [newScore, newFindings] = await Promise.all([
      apiClient.getPrHealthScore(newStatus.repo),
      apiClient.getPrHealthFindings(newStatus.repo),
    ]);
    setScore(newScore);
    setFindings(newFindings);
  }
}, []);
```

#### 4. API Client Method
**File**: `apps/web/src/lib/api-client.ts`
**Changes**: Add `switchRepo` method

```typescript
switchRepo: (newRepo: string) =>
  request<ScanResult>('/api/pr-health/switch-repo', {
    method: 'POST',
    body: JSON.stringify({ newRepo }),
  }),
```

This matches the existing `apiClient` pattern — a plain object literal with arrow function properties using the standalone `request<T>()` helper. There is no `this.post` method on this object.

### Tests (write alongside implementation -- TDD)

#### Unit Tests
- RepoSwitcher renders current repo name and health dot
- Health dot color: green >= 80, amber >= 50, red < 50
- Health dot pulses when score < 80
- Clicking trigger opens popover
- Clicking outside closes popover (not during switching phase)
- Clicking outside during switching phase does NOT close popover
- Escape key closes popover (not during switching phase)
- Escape key during switching phase does NOT close popover
- Focus moves to search input when popover opens
- Focus returns to trigger button when popover closes
- Popover has `role="dialog"` and `aria-label`
- Selecting current repo in picker is ignored
- Selecting new repo shows confirmation step
- Cancel in confirmation returns to picker
- Confirmation shows correct current/new repo names
- Confirmation warns about threshold reset
- Progress steps all show as spinning, check off together when API returns
- ARIA live region announces progress to screen readers
- Error state shows retry button
- Successful switch calls onSwitchComplete
- RepoPickerCombobox receives `embedded` prop
- Animations respect `prefers-reduced-motion`

#### Integration Tests
- Full flow: open popover -> select repo -> confirm -> progress -> complete
- Error flow: open popover -> select repo -> confirm -> API error -> retry
- Dashboard re-fetches status first to get new repo, then score + findings

### Success Criteria

#### Automated Verification
- [ ] All unit tests pass
- [ ] TypeScript compiles without errors
- [ ] Linting passes

#### Manual Verification
- [ ] Trigger shows health dot with correct color for current score
- [ ] Trigger has visible border on hover (interactive affordance)
- [ ] Trigger has visible focus ring when focused via keyboard
- [ ] Trigger meets 44px minimum touch target height
- [ ] Trigger chevron rotates on open
- [ ] Popover opens below trigger with smooth animation
- [ ] Popover does not overflow on narrow viewport (max-w constraint)
- [ ] Current repo shows "Active" badge in popover
- [ ] Search works in repo picker within popover (embedded mode, no nested dropdown)
- [ ] Selecting same repo does nothing
- [ ] Selecting new repo slides to confirmation
- [ ] Confirmation shows consequences (stop monitoring, data preserved, thresholds reset)
- [ ] "Cancel" returns to picker view
- [ ] "Switch & Scan" shows 3-step progress (all spinning, check off together on API return)
- [ ] Popover cannot be dismissed during switching phase (click-outside and Escape suppressed)
- [ ] On success, popover closes and dashboard refreshes with new repo data
- [ ] On API error, error state appears with retry option
- [ ] Click-outside closes popover when not switching
- [ ] Keyboard: Escape closes popover when not switching
- [ ] Focus moves to search input when popover opens
- [ ] Focus returns to trigger when popover closes
- [ ] Animations are suppressed with `prefers-reduced-motion: reduce`
- [ ] Screen reader announces switch progress (ARIA live region)

---

## Phase 3: PLG Prep — UpgradeBanner Fix & Plan Limits

### Overview
Fix the broken "Add Another Repo" button and add `maxProtectedRepos` to PLAN_LIMITS for future multi-repo gating.

### Implementation

#### 1. Fix UpgradeBanner Button
**File**: `apps/web/src/components/pr-health/upgrade-banner.tsx`
**Changes**: Wire "Add Another Repo" button to open UpgradeModal

At line 63, the button currently has no onClick. Add:

```tsx
<Button size="sm" onClick={onUpgradeClick}>
  Add Another Repo
</Button>
```

Add prop to interface:
```typescript
interface UpgradeBannerProps {
  activatedAt: string | null;
  repo: string | null;
  onUpgradeClick: () => void;
}
```

In the dashboard page, pass the handler:
```tsx
<UpgradeBanner
  activatedAt={packStatus.activatedAt}
  repo={packStatus.repo}
  onUpgradeClick={() => setShowUpgradeModal(true)}
/>
```

Add UpgradeModal import, state, and rendering to the dashboard page. Note: `UpgradeModal` is **not** currently imported (line 15 is `UpgradeBanner`, line 16 is `TeamInvitePrompt`). Add:

```tsx
import { UpgradeModal } from '@/components/pr-health/upgrade-modal';

// In component body:
const [showUpgradeModal, setShowUpgradeModal] = useState(false);

// In JSX:
<UpgradeModal isOpen={showUpgradeModal} onClose={() => setShowUpgradeModal(false)} />
```

#### 2. Add maxProtectedRepos to PLAN_LIMITS
**File**: `packages/shared/src/constants/limits.ts`
**Changes**: Add `maxProtectedRepos` field to each plan

```typescript
export const PLAN_LIMITS = {
  free:     { maxRules: 5,  maxExecutionsPerDay: 100,   integrations: 2,  minPollIntervalMin: 15, maxProtectedRepos: 1 },
  pro:      { maxRules: 50, maxExecutionsPerDay: 5000,  integrations: 10, minPollIntervalMin: 5,  maxProtectedRepos: 10 },
  team:     { maxRules: -1, maxExecutionsPerDay: 25000, integrations: -1, minPollIntervalMin: 1,  maxProtectedRepos: -1 },
  business: { maxRules: -1, maxExecutionsPerDay: -1,    integrations: -1, minPollIntervalMin: 1,  maxProtectedRepos: -1 },
} as const;
```

Update the `PlanLimits` type if one exists to include the new field.

#### 3. Track Switch Events (Analytics Prep)
**File**: `apps/web/src/components/pr-health/repo-switcher.tsx`
**Changes**: Add event tracking on switch completion

In `handleSwitchComplete`, after the successful switch:
```typescript
// Track for Phase 2 demand validation
if (typeof window !== 'undefined') {
  localStorage.setItem('tinyops:last-repo-switch', new Date().toISOString());
  const switchCount = parseInt(localStorage.getItem('tinyops:repo-switch-count') || '0', 10);
  localStorage.setItem('tinyops:repo-switch-count', String(switchCount + 1));
}
```

This is lightweight localStorage tracking. Replace with proper analytics (PostHog, Mixpanel, etc.) when available.

### Tests (write alongside implementation -- TDD)

#### Unit Tests
- UpgradeBanner "Add Another Repo" calls onUpgradeClick
- PLAN_LIMITS includes maxProtectedRepos for all plans
- Free plan maxProtectedRepos is 1
- Pro plan maxProtectedRepos is 10
- Team/Business maxProtectedRepos is -1 (unlimited)

### Success Criteria

#### Automated Verification
- [ ] All tests pass
- [ ] TypeScript compiles (no type errors from new PLAN_LIMITS field)
- [ ] Linting passes

#### Manual Verification
- [ ] Clicking "Add Another Repo" in UpgradeBanner opens UpgradeModal
- [ ] UpgradeModal shows plan comparison correctly

---

## Phase 4: Tests — Comprehensive Coverage

### Overview
Ensure full test coverage for the switch flow across backend and frontend.

### Implementation

> Use the `manage-tests` skill (planning mode) to generate detailed test specs.

#### Backend Unit Tests
**File**: `apps/api/src/modules/pr-health/pr-health.service.spec.ts`

Test cases:
- `switchRepo` calls `fetchData(orgId, 'github', 'repo.open_issues', { repo })` to validate
- `switchRepo` converts plain Error from `fetchData` to `HttpException(404)`
- `switchRepo` calls `deactivatePack` then `activatePack` then `scanRepository` in order
- `switchRepo` does NOT deactivate if repo validation fails
- `switchRepo` attempts rollback to `previousRepo` if activation fails
- `switchRepo` returns "restored" message when rollback succeeds
- `switchRepo` returns "please set up again" message when rollback fails
- `switchRepo` records cooldown only after successful switch
- `enforceSwitchCooldown` blocks within 5-minute window
- `enforceSwitchCooldown` allows after cooldown expires
- `enforceSwitchCooldown` is per-org (doesn't cross-contaminate)

#### Backend Integration Tests
**File**: `apps/api/src/modules/pr-health/pr-health.controller.spec.ts`

Test cases:
- `POST /switch-repo` returns 200 with valid repo
- `POST /switch-repo` returns 404 for inaccessible repo (Error -> HttpException conversion)
- `POST /switch-repo` returns 429 within cooldown
- `POST /switch-repo` returns 401 without auth token
- `POST /switch-repo` returns 403 for wrong org
- `POST /switch-repo` rolls back to previous repo on activation failure ("restored" message)
- `POST /switch-repo` returns "please set up again" when rollback also fails
- After switch, `GET /status` returns new repo
- After switch, `GET /findings?repo=oldRepo` still returns old findings

#### Frontend Component Tests
**File**: `apps/web/src/components/pr-health/__tests__/repo-switcher.test.tsx`

Test cases:
- Renders trigger with repo name and health dot
- Health dot colors: green (80+), amber (50-79), red (<50)
- Trigger has min-h-[44px] for touch target compliance
- Opens popover on click
- Closes popover on outside click (not during switching)
- Click-outside suppressed during switching phase
- Closes popover on Escape key (not during switching)
- Escape suppressed during switching phase
- Focus moves to search input on open
- Focus returns to trigger on close
- Popover has role="dialog" and aria-label
- Shows "Active" badge for current repo
- RepoPickerCombobox renders in embedded mode (no nested dropdown)
- RepoPickerCombobox `handleSelect` does NOT call `setOpen(false)` in embedded mode
- Selecting different repo shows confirmation
- Confirmation displays both repo names
- Confirmation warns about threshold reset
- Cancel returns to picker
- Switch & Scan triggers API call, all steps show spinners, check off on response
- ARIA live region announces switch progress
- Error state renders with retry
- onSwitchComplete called after successful switch
- Animations suppressed with prefers-reduced-motion

### Success Criteria

#### Automated Verification
- [ ] All backend unit tests pass
- [ ] All backend integration tests pass
- [ ] All frontend component tests pass
- [ ] Code coverage meets project thresholds

#### Manual Verification
- [ ] Full happy path works end-to-end in browser
- [ ] Error path works (disconnect network, retry)
- [ ] Rate limit works (try switching twice within 5 minutes)

---

## Phase 5: Polish — Nice-to-Haves & Nit Fixes

### Overview
Accumulated from R1 and R2 review cycles across senior, consumer, UX, and validation reviews. These are not required for shipping but improve the experience from "works correctly" to "feels premium." Implement after Phases 1-4 are merged and stable.

### 5A. Accessibility Polish

#### 1. Suppress `animate-spin` and `animate-pulse` under `prefers-reduced-motion`
**File**: `apps/web/tailwind.config.ts`
**Source**: UX R2 Finding #5

Tailwind's `animate-spin` (on `Loader2` during switching) and `animate-pulse` (on the health dot) are not gated by the reduced-motion media query. Users who request reduced motion still see continuous spinning/pulsing.

```css
/* Add to global CSS or tailwind plugin */
@media (prefers-reduced-motion: reduce) {
  .animate-spin, .animate-pulse { animation: none; }
}
```

#### 2. Focus trap during modal-like switching phase
**File**: `apps/web/src/components/pr-health/repo-switcher.tsx`
**Source**: UX R2 Finding #6

During the switching phase, click-outside and Escape are suppressed — the popover acts as a modal. But there is no focus trap, so users can Tab out into the dashboard behind it. Add a lightweight focus trap (loop Tab between first and last focusable elements in the popover, or use a small util) during `isSwitching === true`.

#### 3. Use `useId()` for ARIA ID namespacing in embedded mode
**File**: `apps/web/src/components/rule-builder/repo-picker.tsx`
**Source**: UX R2 Finding #3

The combobox uses static `id="repo-listbox"` and `id="repo-option-${i}"`. If multiple instances exist on the same page (e.g., during React transitions or future multi-repo mode), these IDs collide, breaking ARIA linkage. Replace with `useId()` from React 18+:

```tsx
const instanceId = useId();
// Then: id={`repo-listbox-${instanceId}`}
```

#### 4. Refine `aria-haspopup` semantics
**File**: `apps/web/src/components/pr-health/repo-switcher.tsx`
**Source**: UX R2 Finding #2

The trigger uses `aria-haspopup="dialog"` but the popover primarily functions as a combobox-driven picker. Consider changing to `aria-haspopup="listbox"` to better match the primary interaction pattern, or keep `dialog` and ensure the first focusable element inside is clearly labeled for screen reader users.

### 5B. UX Enhancements

#### 5. Keyboard shortcut to open switcher
**File**: `apps/web/src/components/pr-health/repo-switcher.tsx`
**Source**: UX R1 Opportunity #11, Business R1

Register a global keyboard listener for `Cmd+Shift+R` (Mac) / `Ctrl+Shift+R` (Windows) that opens the popover. Power users who switch frequently will appreciate the shortcut.

```tsx
useEffect(() => {
  const handler = (e: KeyboardEvent) => {
    if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key === 'r') {
      e.preventDefault();
      setOpen(true);
    }
  };
  document.addEventListener('keydown', handler);
  return () => document.removeEventListener('keydown', handler);
}, []);
```

#### 6. "Repo Pulse" transition on switch completion
**File**: `apps/web/src/components/pr-health/repo-switcher.tsx`
**Source**: UX R1 "Unique Touch"

When a switch completes, morph the health dot from its current color to a brief neutral gray pulse, then transition to the new score's color as fresh data loads. This creates a visceral "recalibrating" moment that:
- Provides feedback that something changed
- Bridges the gap while new data loads
- Draws the eye back to the trigger, reinforcing the repo context

```tsx
// After switch completes, before closing popover:
setHealthDotState('transitioning'); // gray pulse
await new Promise(r => setTimeout(r, 400));
onSwitchComplete(); // triggers data refetch
// In trigger: healthDotState === 'transitioning' && "bg-content-tertiary animate-pulse"
```

#### 7. Smooth popover height transition between picker and confirmation
**File**: `apps/web/src/components/pr-health/repo-switcher.tsx`
**Source**: UX R1 Opportunity #12

The picker view (tall, with scrollable list) and the confirmation view (short, ~120px) have different heights. The current `AnimatePresence mode="wait"` creates a jarring height snap. Add a `layout` prop to the popover container for smooth height animation:

```tsx
<motion.div layout transition={{ duration: 0.2 }}>
```

#### 8. "Switch back" shortcut for recent switches
**File**: `apps/web/src/components/pr-health/repo-switcher.tsx`
**Source**: UX R1 Opportunity #13, Consumer R2

When a user opens the picker after a recent switch, show a "Recently monitored: owner/repo (switch back)" item pinned at the top of the list. Reduces a wrong-repo switch recovery from the full 3-step flow to 2 clicks. Can use the `recentRepos` localStorage data from `useGitHubRepos`.

#### 9. Success confirmation after switch
**File**: `apps/web/src/app/(dashboard)/dashboard/pr-health/page.tsx`
**Source**: Consumer R1, Consumer R2 Finding #1

After the popover closes, show a brief inline success banner at the top of the dashboard for 4-5 seconds: "Now monitoring owner/new-repo" with a checkmark icon. Auto-dismisses. Follows the existing inline feedback pattern (no toast library needed).

```tsx
{switchedRepo && (
  <motion.div
    initial={{ opacity: 0, y: -8 }}
    animate={{ opacity: 1, y: 0 }}
    exit={{ opacity: 0 }}
    className="flex items-center gap-2 rounded-lg bg-success/10 border border-success/20 px-4 py-2 mb-4"
  >
    <Check className="h-4 w-4 text-success" />
    <span className="text-sm text-content-secondary">
      Now monitoring {switchedRepo}
    </span>
  </motion.div>
)}
```

#### 10. Repo health preview on hover (Phase 2 prep)
**Source**: UX R1 Opportunity #14

In multi-repo mode (Phase 2), hovering a repo in the dropdown shows a mini health score badge. Lets users see at a glance which repos need attention without switching to each one. Defer until Phase 2 when multiple repos have active scores.

### 5C. Error & Edge Case Polish

#### 11. Contextual cooldown message
**File**: `apps/api/src/modules/pr-health/pr-health.service.ts`
**Source**: Consumer R2 Finding #2

The current 429 message is: "Please wait X seconds before switching repos again." Users don't understand WHY. Change to: "You recently switched repos. To prevent GitHub rate limits, please wait X seconds before switching again."

Also add a subtle note in the confirmation dialog: "You can switch repos once every 5 minutes."

#### 12. Cooldown undo exemption
**File**: `apps/api/src/modules/pr-health/pr-health.service.ts`
**Source**: Consumer R2 Finding #3

Allow switching back to the immediately-previous repo within 30 seconds without triggering the cooldown. Track `previousRepo` and `switchedAt` in the cooldown map:

```typescript
private switchCooldowns = new Map<string, { at: number; previousRepo: string }>();

private enforceSwitchCooldown(orgId: string, targetRepo: string): void {
  const last = this.switchCooldowns.get(orgId);
  if (!last) return;
  const elapsed = Date.now() - last.at;
  // Allow undo (switch back to previous repo) within 30 seconds
  if (targetRepo === last.previousRepo && elapsed < 30_000) return;
  if (elapsed < this.SWITCH_COOLDOWN_MS) {
    const remaining = Math.ceil((this.SWITCH_COOLDOWN_MS - elapsed) / 1000);
    throw new HttpException(
      `You recently switched repos. To prevent GitHub rate limits, please wait ${remaining} seconds before switching again.`,
      429,
    );
  }
}
```

#### 13. Neutral health dot during score loading
**File**: `apps/web/src/app/(dashboard)/dashboard/pr-health/page.tsx`
**Source**: Consumer R2 Finding #7

Pass a `loading` prop or `null` score to `RepoSwitcher` so the health dot shows a neutral gray during the brief window after switching when the new score hasn't loaded yet. Prevents a flash of red (score=0 fallback).

```tsx
<RepoSwitcher
  currentRepo={packStatus.repo}
  healthScore={score?.score ?? null}
  onSwitchComplete={handleSwitchComplete}
/>
```

In the component, when `healthScore === null`:
```tsx
healthScore === null ? "bg-content-tertiary" : healthScore >= 80 ? "bg-success" : ...
```

#### 14. Guard localStorage writes against QuotaExceededError
**File**: `apps/web/src/components/pr-health/repo-switcher.tsx`
**Source**: Senior R2 Nit #3

The localStorage analytics tracking can throw `QuotaExceededError` in private browsing mode on some browsers. Wrap in try/catch:

```typescript
try {
  localStorage.setItem('tinyops:last-repo-switch', new Date().toISOString());
  const switchCount = parseInt(localStorage.getItem('tinyops:repo-switch-count') || '0', 10);
  localStorage.setItem('tinyops:repo-switch-count', String(switchCount + 1));
} catch {
  // localStorage unavailable (private browsing, quota exceeded)
}
```

### 5D. Visual & Interaction Polish

#### 15. Popover vertical overflow detection
**File**: `apps/web/src/components/pr-health/repo-switcher.tsx`
**Source**: UX R2 Finding #4

The popover opens below the trigger with no vertical bounds check. On short viewports (mobile landscape, low dashboard position), the repo list clips below screen. Add a simple collision check:

```tsx
useEffect(() => {
  if (!open || !containerRef.current) return;
  const rect = containerRef.current.getBoundingClientRect();
  const popover = containerRef.current.querySelector<HTMLElement>('[role="dialog"]');
  if (popover && rect.bottom + popover.offsetHeight > window.innerHeight) {
    popover.style.bottom = '100%';
    popover.style.top = 'auto';
    popover.style.marginBottom = '0.5rem';
    popover.style.marginTop = '0';
  }
}, [open]);
```

Or adopt `@floating-ui/react-dom` (~3.5kB) for robust collision-aware positioning.

#### 16. Disable trigger during switching
**File**: `apps/web/src/components/pr-health/repo-switcher.tsx`
**Source**: UX R2 Finding #8

When `isSwitching` is true, the trigger button behind the popover remains fully interactive. Add `aria-disabled="true"` and visual dimming:

```tsx
<button
  ref={triggerRef}
  onClick={() => !isSwitching && setOpen(!open)}
  aria-expanded={open}
  aria-haspopup="dialog"
  aria-disabled={isSwitching}
  className={cn(
    // ...existing classes...
    isSwitching && "opacity-50 pointer-events-none"
  )}
>
```

#### 17. Reduce celebration delay under `prefers-reduced-motion`
**File**: `apps/web/src/components/pr-health/repo-switch-confirm.tsx`
**Source**: UX R2 Finding #9

The 600ms pause after all steps complete lets users see the checkmarks. Under `prefers-reduced-motion`, the decorative pause is unnecessary — reduce to 100ms or remove:

```tsx
await new Promise((r) => setTimeout(r, prefersReducedMotion ? 100 : 600));
```

#### 18. Body scroll lock on mobile when popover is open
**File**: `apps/web/src/components/pr-health/repo-switcher.tsx`
**Source**: Consumer R2 Finding #9

On mobile, scrolling through the repo picker can inadvertently scroll the page behind the popover. Add `overflow: hidden` to body when open on mobile:

```tsx
useEffect(() => {
  if (!open) return;
  const isMobile = window.innerWidth < 640;
  if (!isMobile) return;
  document.body.style.overflow = 'hidden';
  return () => { document.body.style.overflow = ''; };
}, [open]);
```

#### 19. Match `useCallback` style to existing page conventions
**File**: `apps/web/src/app/(dashboard)/dashboard/pr-health/page.tsx`
**Source**: Senior R2 Nit #2

The existing dashboard page uses plain function declarations for handlers (`loadData`, `handleRefresh`, `handleSnooze`), not `useCallback`. For consistency, use the same pattern for `handleSwitchComplete`:

```tsx
async function handleSwitchComplete() {
  const newStatus = await apiClient.getPrHealthStatus();
  setPackStatus(newStatus);
  if (newStatus.activated && newStatus.repo) {
    const [newScore, newFindings] = await Promise.all([
      apiClient.getPrHealthScore(newStatus.repo),
      apiClient.getPrHealthFindings(newStatus.repo),
    ]);
    setScore(newScore);
    setFindings(newFindings);
  }
}
```

#### 20. PLG upsell link in popover footer
**File**: `apps/web/src/components/pr-health/repo-switcher.tsx`
**Source**: Consumer R2 Finding #1 (friction)

The popover footer says "Free plan: 1 repo at a time" but has no action path. Add an "Upgrade" link:

```tsx
<div className="border-t border-edge mt-3 pt-3 flex items-center gap-2 px-1">
  <span className="text-2xs text-content-tertiary">
    Free plan: 1 repo at a time
  </span>
  <button
    onClick={() => { setOpen(false); onUpgradeClick?.(); }}
    className="text-2xs text-accent hover:text-accent-muted ml-auto transition-colors"
  >
    Upgrade
  </button>
</div>
```

Requires adding `onUpgradeClick?: () => void` to `RepoSwitcherProps` and wiring it to `setShowUpgradeModal(true)` in the dashboard page.

### 5E. Future Enhancements (Not Phase 1)

These emerged from the reviews but are explicitly Phase 2+ scope:

- **Threshold preference preservation**: store per-repo threshold presets separately from rule instances so switching back restores customizations
- **Historical findings indicator**: show a clock icon or "Has history" badge next to repos the user has previously monitored
- **Concurrent switch detection**: real-time notification when another team member switches the org's monitored repo
- **Backend analytics**: track switch events server-side (increment counter on org record) instead of relying on localStorage

### Success Criteria (Phase 5)

#### Automated Verification
- [ ] `animate-spin`/`animate-pulse` suppressed under `prefers-reduced-motion` (CSS media query test)
- [ ] `useId()` generates unique ARIA IDs per instance
- [ ] localStorage writes wrapped in try/catch (no uncaught exceptions)
- [ ] TypeScript compiles without errors

#### Manual Verification
- [ ] Keyboard shortcut `Cmd+Shift+R` opens the switcher
- [ ] Health dot transitions gray -> new color on switch completion
- [ ] Popover height animates smoothly between picker and confirmation
- [ ] "Now monitoring" success banner appears for ~4 seconds after switch
- [ ] Cooldown allows immediate switch-back within 30 seconds
- [ ] Cooldown message explains the GitHub rate limit reason
- [ ] Health dot is neutral gray during score loading (not red)
- [ ] Popover flips above trigger when near bottom of viewport
- [ ] Trigger is visually disabled during switching
- [ ] No body scroll on mobile when popover is open
- [ ] "Upgrade" link in popover footer opens UpgradeModal

---

## Performance Considerations

- **Repo picker fetching**: `useGitHubRepos` has 5-min cache + localStorage recents. No additional caching needed for the popover.
- **Switch operation**: The atomic endpoint makes 1 validation call + deactivate + activate + scan (batched). For a repo with 50 open PRs, expect ~5-8 seconds total. The progress animation covers this time.
- **Dashboard refetch**: After switch, the dashboard fetches status + score + findings in parallel. This is ~3 API calls, same as initial page load.
- **Rate limit**: 5-minute cooldown prevents GitHub API exhaustion. At worst, a user can trigger 12 full scans per hour.

## Migration Notes

- No database schema changes required for Phase 1
- `PLAN_LIMITS` type extension is additive (no breaking changes)
- No data migration needed -- findings already persist per-repo
- Phase 2 (multi-repo) will require schema changes to the rules table (allow multiple packs per org)

## Edge Cases Addressed

| Edge Case | Handling |
|-----------|----------|
| User selects currently active repo | Ignored in picker (no-op) |
| Repo becomes inaccessible mid-switch | Pre-validation via `fetchData('repo.open_issues')` catches this; Error converted to HttpException(404); old pack preserved |
| Activation fails after deactivation | Backend attempts rollback to previous repo; "restored" message if rollback succeeds |
| Rollback also fails | User sees "please set up monitoring again" with clear next step; narrow edge case |
| GitHub rate limit during scan | Scan failure returns partial results; user can refresh later |
| Concurrent switches by team members | Last write wins; second user's dashboard refreshes to new repo |
| Rapid switching (< 5 min) | 429 with cooldown message |
| User switches back to previously monitored repo | Old findings reappear (persisted in DB); thresholds reset to defaults |
| Network disconnect during switch | API timeout; error state with retry |
| Click-outside during switching phase | Popover dismissal suppressed; user must wait for completion |
| User has `prefers-reduced-motion` | All animations use `duration: 0`; content still transitions correctly |
| Popover overflows viewport edge | `max-w-[calc(100vw-2rem)]` prevents horizontal overflow |
| Server restart clears cooldown | Known Phase 1 limitation; user can switch one extra time (no data risk) |

## References

- Issue #81: PR Health repo switcher
- Issue #37: PR Health wedge strategy
- Business Review: Phase 1 is P1 (1-2 days), Phase 2 gated on demand
- UX Review: "Repo Pulse" trigger, inline popover confirmation, Linear/Vercel inspiration
- Consumer Review: Confirmation mandatory, atomic switch, threshold warning, data preservation
- Dashboard page: `apps/web/src/app/(dashboard)/dashboard/pr-health/page.tsx`
- PR Health service: `apps/api/src/modules/pr-health/pr-health.service.ts`
- Rules service: `apps/api/src/modules/rules/rules.service.ts`
- RepoPickerCombobox: `apps/web/src/components/rule-builder/repo-picker.tsx`
- ScanReveal: `apps/web/src/components/pr-health/scan-reveal.tsx`
- Plan limits: `packages/shared/src/constants/limits.ts`
