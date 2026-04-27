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

## Current State Analysis

### Frontend
- Repo name is static text: `<p className="text-xs text-content-tertiary">{packStatus.repo}</p>` at `apps/web/src/app/(dashboard)/dashboard/pr-health/page.tsx:151`
- `RepoPickerCombobox` exists at `apps/web/src/components/rule-builder/repo-picker.tsx` with search, recent repos, infinite scroll, error states, keyboard nav
- `useGitHubRepos` hook at `apps/web/src/hooks/use-github-repos.ts` handles fetching, 5-min cache TTL, localStorage recents, debounced search
- No toast library -- all feedback is inline (ScanReveal pattern, button loading states)
- No Radix UI -- custom popovers via AnimatePresence + absolute positioning + click-outside refs
- `UpgradeBanner` at `apps/web/src/components/pr-health/upgrade-banner.tsx:63` has "Add Another Repo" button with **no onClick handler**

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
  // 1. Validate new repo is accessible before touching current state
  const testFetch = await this.integrationsService.fetchData(orgId, 'github', {
    endpoint: `/repos/${newRepo}`,
  });
  if (!testFetch) {
    throw new HttpException('Repository not accessible', HttpStatus.BAD_REQUEST);
  }

  // 2. Deactivate current pack (safe -- findings persist in DB)
  await this.deactivatePack(orgId);

  // 3. Activate for new repo
  try {
    await this.activatePack(orgId, newRepo, plan);
  } catch (error) {
    // If activation fails, we're in a deactivated state
    // Re-throw with clear message so frontend can handle
    throw new HttpException(
      'Failed to activate for new repo. Pack has been deactivated.',
      HttpStatus.INTERNAL_SERVER_ERROR,
    );
  }

  // 4. Scan new repo
  return this.scanRepository(orgId, newRepo);
}
```

Key design decision: validate repo accessibility **before** deactivating. This prevents the worst failure mode (deactivate succeeds, activate fails = user stranded). If the validation passes but activate still fails (race condition), the error message tells the user what happened.

#### 2. Rate Limit Guard
**File**: `apps/api/src/modules/pr-health/pr-health.service.ts`
**Changes**: Add in-memory rate limit for switch operations

```typescript
private switchCooldowns = new Map<string, number>();
private readonly SWITCH_COOLDOWN_MS = 5 * 60 * 1000; // 5 minutes

private enforceSwitchCooldown(orgId: string): void {
  const lastSwitch = this.switchCooldowns.get(orgId);
  if (lastSwitch && Date.now() - lastSwitch < this.SWITCH_COOLDOWN_MS) {
    const remaining = Math.ceil((this.SWITCH_COOLDOWN_MS - (Date.now() - lastSwitch)) / 1000);
    throw new HttpException(
      `Please wait ${remaining} seconds before switching repos again`,
      HttpStatus.TOO_MANY_REQUESTS,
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
- `switchRepo` validates repo accessibility before deactivating
- `switchRepo` deactivates old pack, activates new, and scans in order
- `switchRepo` throws if repo is not accessible (old pack preserved)
- `switchRepo` throws clear error if activation fails after deactivation
- Rate limit guard blocks requests within 5-minute cooldown
- Rate limit guard allows requests after cooldown expires
- Rate limit guard tracks per-org (org A cooldown doesn't block org B)

#### Integration Tests
- `POST /api/pr-health/switch-repo` returns 200 with ScanResult on success
- `POST /api/pr-health/switch-repo` returns 400 for inaccessible repo
- `POST /api/pr-health/switch-repo` returns 429 within cooldown window
- `POST /api/pr-health/switch-repo` returns 401 without auth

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

export function RepoSwitcher({
  currentRepo,
  healthScore,
  onSwitchComplete,
}: RepoSwitcherProps) {
  const [open, setOpen] = useState(false);
  const [selectedRepo, setSelectedRepo] = useState<string | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  // Click-outside to close (matches NotificationBell pattern)
  useEffect(() => {
    if (!open) return;
    const handler = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
        setSelectedRepo(null);
      }
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, [open]);

  const handleRepoSelect = useCallback((repo: string) => {
    if (repo === currentRepo) return; // ignore same-repo selection
    setSelectedRepo(repo);
  }, [currentRepo]);

  const handleSwitchComplete = useCallback(() => {
    setOpen(false);
    setSelectedRepo(null);
    onSwitchComplete();
  }, [onSwitchComplete]);

  const handleCancel = useCallback(() => {
    setSelectedRepo(null);
  }, []);

  return (
    <div ref={containerRef} className="relative">
      {/* Trigger */}
      <button
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        aria-haspopup="dialog"
        className={cn(
          "group flex items-center gap-2 rounded-lg px-2 py-1.5 -ml-2",
          "hover:bg-surface-tertiary transition-colors cursor-pointer",
          open && "bg-surface-tertiary"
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
            initial={{ opacity: 0, y: -4, scale: 0.95 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -4, scale: 0.95 }}
            transition={{ duration: 0.15, ease: "easeOut" }}
            className="absolute top-full left-0 mt-2 w-80 rounded-xl border border-edge bg-surface-secondary shadow-xl z-50"
          >
            <AnimatePresence mode="wait">
              {selectedRepo ? (
                <RepoSwitchConfirm
                  key="confirm"
                  currentRepo={currentRepo}
                  newRepo={selectedRepo}
                  onConfirm={handleSwitchComplete}
                  onCancel={handleCancel}
                />
              ) : (
                <motion.div
                  key="picker"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0, x: -20 }}
                  transition={{ duration: 0.15 }}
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

                  {/* Repo picker (reuse existing component) */}
                  <RepoPickerCombobox
                    value=""
                    onChange={handleRepoSelect}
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

#### 2. RepoSwitchConfirm Component (Confirmation + Progress)
**File**: `apps/web/src/components/pr-health/repo-switch-confirm.tsx` (new)
**Purpose**: Inline confirmation step that transitions to progress animation on confirm

```tsx
"use client";

import { useState } from "react";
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
}

export function RepoSwitchConfirm({
  currentRepo,
  newRepo,
  onConfirm,
  onCancel,
}: RepoSwitchConfirmProps) {
  const [phase, setPhase] = useState<SwitchPhase>("confirm");
  const [error, setError] = useState<string | null>(null);
  const [steps, setSteps] = useState<SwitchStep[]>([
    { label: "Deactivating current rules", done: false },
    { label: `Activating for ${newRepo.split("/")[1] || newRepo}`, done: false },
    { label: "Scanning open PRs", done: false },
  ]);

  const handleSwitch = async () => {
    setPhase("switching");

    // Animate steps with staggered timing to match backend progress
    const stepTimers = [500, 1500]; // rough timing for deactivate, activate
    for (let i = 0; i < stepTimers.length; i++) {
      await new Promise((r) => setTimeout(r, stepTimers[i]));
      setSteps((prev) => prev.map((s, j) => (j <= i ? { ...s, done: true } : s)));
    }

    try {
      await apiClient.switchRepo(newRepo);
      // Mark final step done
      setSteps((prev) => prev.map((s) => ({ ...s, done: true })));
      await new Promise((r) => setTimeout(r, 600)); // brief pause to show completion
      onConfirm();
    } catch (err: unknown) {
      const message =
        err instanceof Error ? err.message : "Failed to switch repo. Please try again.";
      setError(message);
      setPhase("error");
    }
  };

  if (phase === "error") {
    return (
      <motion.div
        initial={{ opacity: 0, x: 20 }}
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
    return (
      <motion.div
        initial={{ opacity: 0, x: 20 }}
        animate={{ opacity: 1, x: 0 }}
        className="p-4 space-y-3"
      >
        <p className="text-sm font-medium text-content-primary">
          Switching to {newRepo.split("/")[1] || newRepo}...
        </p>
        <div className="space-y-2">
          {steps.map((step, i) => (
            <motion.div
              key={step.label}
              initial={{ opacity: 0, x: -8 }}
              animate={{ opacity: 1, x: 0 }}
              transition={{ delay: i * 0.1, duration: 0.2 }}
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
      initial={{ opacity: 0, x: 20 }}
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

#### 3. Dashboard Integration
**File**: `apps/web/src/app/(dashboard)/dashboard/pr-health/page.tsx`
**Changes**: Replace static repo text with `RepoSwitcher` component

At line 151, replace:
```tsx
<p className="text-xs text-content-tertiary">{packStatus.repo}</p>
```

With:
```tsx
<RepoSwitcher
  currentRepo={packStatus.repo}
  healthScore={score?.score ?? 0}
  onSwitchComplete={() => {
    // Re-fetch all dashboard data
    fetchStatus();
    fetchScoreAndFindings(packStatus.repo);
  }}
/>
```

Note: `onSwitchComplete` triggers a full refetch. The `fetchScoreAndFindings` call needs the new repo -- we should refactor to read repo from the refreshed status instead:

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
async switchRepo(newRepo: string): Promise<ScanResult> {
  return this.post('/pr-health/switch-repo', { newRepo });
}
```

### Tests (write alongside implementation -- TDD)

#### Unit Tests
- RepoSwitcher renders current repo name and health dot
- Health dot color: green >= 80, amber >= 50, red < 50
- Health dot pulses when score < 80
- Clicking trigger opens popover
- Clicking outside closes popover
- Selecting current repo in picker is ignored
- Selecting new repo shows confirmation step
- Cancel in confirmation returns to picker
- Confirmation shows correct current/new repo names
- Confirmation warns about threshold reset
- Progress steps animate in sequence during switch
- Error state shows retry button
- Successful switch calls onSwitchComplete

#### Integration Tests
- Full flow: open popover -> select repo -> confirm -> progress -> complete
- Error flow: open popover -> select repo -> confirm -> API error -> retry
- Dashboard re-fetches data after successful switch

### Success Criteria

#### Automated Verification
- [ ] All unit tests pass
- [ ] TypeScript compiles without errors
- [ ] Linting passes

#### Manual Verification
- [ ] Trigger shows health dot with correct color for current score
- [ ] Trigger chevron rotates on open
- [ ] Popover opens below trigger with smooth animation
- [ ] Current repo shows "Active" badge in popover
- [ ] Search works in repo picker within popover
- [ ] Selecting same repo does nothing
- [ ] Selecting new repo slides to confirmation
- [ ] Confirmation shows consequences (stop monitoring, data preserved, thresholds reset)
- [ ] "Cancel" returns to picker view
- [ ] "Switch & Scan" shows 3-step progress animation
- [ ] Steps check off sequentially
- [ ] On success, popover closes and dashboard refreshes with new repo data
- [ ] On API error, error state appears with retry option
- [ ] Click-outside closes popover at any stage
- [ ] Keyboard: Escape closes popover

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

Add UpgradeModal state and rendering to the dashboard page (it's already imported at line 16 but may not be wired up for this trigger).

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
- `switchRepo` calls `fetchData` to validate repo before deactivating
- `switchRepo` calls `deactivatePack` then `activatePack` then `scanRepository` in order
- `switchRepo` does NOT deactivate if repo validation fails
- `switchRepo` throws clear error message on activation failure
- `enforceSwitchCooldown` blocks within 5-minute window
- `enforceSwitchCooldown` allows after cooldown expires
- `enforceSwitchCooldown` is per-org (doesn't cross-contaminate)

#### Backend Integration Tests
**File**: `apps/api/src/modules/pr-health/pr-health.controller.spec.ts`

Test cases:
- `POST /switch-repo` returns 200 with valid repo
- `POST /switch-repo` returns 400 for inaccessible repo
- `POST /switch-repo` returns 429 within cooldown
- `POST /switch-repo` returns 401 without auth token
- `POST /switch-repo` returns 403 for wrong org
- After switch, `GET /status` returns new repo
- After switch, `GET /findings?repo=oldRepo` still returns old findings

#### Frontend Component Tests
**File**: `apps/web/src/components/pr-health/__tests__/repo-switcher.test.tsx`

Test cases:
- Renders trigger with repo name and health dot
- Health dot colors: green (80+), amber (50-79), red (<50)
- Opens popover on click
- Closes popover on outside click
- Closes popover on Escape key
- Shows "Active" badge for current repo
- Selecting different repo shows confirmation
- Confirmation displays both repo names
- Confirmation warns about threshold reset
- Cancel returns to picker
- Switch & Scan triggers API call and shows progress
- Error state renders with retry
- onSwitchComplete called after successful switch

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
| Repo becomes inaccessible mid-switch | Pre-validation catches this; old pack preserved |
| Activation fails after deactivation | Error state with clear message; user can retry or re-onboard |
| GitHub rate limit during scan | Scan failure returns partial results; user can refresh later |
| Concurrent switches by team members | Last write wins; second user's dashboard refreshes to new repo |
| Rapid switching (< 5 min) | 429 with cooldown message |
| User switches back to previously monitored repo | Old findings reappear (persisted in DB); thresholds reset to defaults |
| Network disconnect during switch | API timeout; error state with retry |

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
