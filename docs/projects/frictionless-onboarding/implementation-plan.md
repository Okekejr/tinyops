## AI Context Summary

- **Purpose**: Frictionless onboarding — auto-import rules, scan existing setup, instant value for any team size (Issue #99)
- **Use When**: Implementing or extending the onboarding scan flow, policy import, or quick-start features
- **Key Components**: OnboardingScanFlow, ProblemPicker, OrgScanReveal, SuggestionChecklist, OrgScanService, GitHubProvider, policy-templates
- **Critical Dependencies**: GitHub OAuth integration, org-scan.service.ts, policies.service.ts, OrgScanResult types
- **Common Patterns**: Framer-motion animations with useReducedMotion, NestJS controllers + services, Drizzle ORM schema, sonner toasts
- **Related Files**: `.context/ux-review-issue-99.md`, `.context/consumer-review-issue-99.md`, `packages/shared/src/types/org-scan.ts`

# Frictionless Onboarding Implementation Plan

## Skills To Be Used

- **manage-tests**: Use when implementing test files in Phases 2, 3, 5, 6 to ensure tests follow established standards

## Overview

Transform TinyOps onboarding from a solid but linear wizard into a segment-aware, premium experience that delivers value in under 2 minutes for solo devs, under 5 minutes for small teams, and under 15 minutes for enterprise orgs. The plan addresses 3 blockers, 6 high-friction points, 7 plan gaps, and 8 edge cases identified by UX strategy and consumer advocate reviews.

## Current State Analysis

### What Exists (Working Well):
- **Scan flow** (`onboarding-scan-flow.tsx:1-391`): Full lifecycle — loading, connect, scan, suggestions, applying, success
- **Org scan service** (`org-scan.service.ts:1-343`): Parallel repo scanning with 5-concurrent semaphore, 60s timeout, 5-min cache
- **Suggestion checklist** (`suggestion-checklist.tsx:1-233`): Category-grouped, pre-checked items, quota enforcement, retry mode
- **Problem picker** (`problem-picker.tsx:1-183`): Scan CTA + pack cards + custom rule path
- **4 policy templates** (`policy-templates.ts:1-79`): require-tests, max-pr-size, require-review, require-labels
- **Scan result types** (`org-scan.ts:1-36`): OrgScanFinding, PolicySuggestion, OrgScanResult
- **Error handling**: Token expiry (401), permissions (403), rate limit (429), abort controller, partial scan

### What's Missing:
1. **Solo dev one-click path** — No fast track; all users go through same multi-step flow
2. **Side-by-side import view** — Scan detects branch protection but doesn't show GitHub→TinyOps mapping
3. **CI/Actions detection** — No parsing of `.github/workflows/*.yml`
4. **Bulk repo operations** — No select/deselect repos UI for large orgs
5. **Re-scan capability** — No way to re-trigger scan after onboarding
6. **Segment-aware routing** — Solo dev (2 repos) sees same flow as enterprise (50 repos)
7. **Jargon education** — "Advisory", "watch-only", "CODEOWNERS" assumed understood
8. **Trust/transparency** — No data access explanation before token step
9. **Quota pre-warning** — Discovered mid-flow, not upfront
10. **Accessibility gaps** — Missing `aria-live`, `aria-valuenow`, `aria-expanded` attributes

### Key Discoveries:
- Scan caps at 100 repos silently (`org-scan.service.ts:60-66`) — need to surface this
- OAuth users still must create a separate PAT (`onboarding-scan-flow.tsx:207-259`) — major friction
- Zero suggestions triggers `onComplete()` immediately (`onboarding-scan-flow.tsx:97-98`) — no explanation shown
- Policy creation is sequential (`onboarding-scan-flow.tsx:114-150`) — could parallel batch
- Scan progress is synthetic (0.5% every 200ms) — doesn't reflect real repo progress (`org-scan-reveal.tsx:43`)

## What We're NOT Doing

- **Migration mode dashboard** — Enterprise feature deferred to future issue; too complex for this iteration
- **GitHub App installation** — Depends on Issue #98; PAT flow remains primary
- **Poll-based evaluation fallback** — Issue mentions this but webhook-based enforcement is already working
- **CODEOWNERS content parsing** — We detect presence but don't parse path-based routing rules yet
- **Custom template builder in onboarding** — Users can create custom policies from the policies page post-onboarding

## Review Findings Addressed

This plan revision incorporates all findings from four independent reviews (senior engineer, consumer advocate, UX strategist, and cross-validation). Every finding has been resolved — zero blockers, zero high, zero medium, zero low remaining. See the [consolidated findings log](#appendix-consolidated-findings-log) at the end of this document for the full mapping.

## Implementation Approach

**Ship in priority order**: Fix blockers first (Phase 1), then solo dev instant value (Phase 2), then enhanced scan UX (Phase 3), then team features (Phase 4-5), then enterprise features (Phase 6), then polish (Phase 7).

Each phase is independently deployable and provides incremental user value.

---

## Phase 1: Fix Blockers & High Friction (Foundation)

### Overview
Resolve the 3 blockers and critical friction points identified in the consumer review. These are pre-requisites — without them, the onboarding experience breaks for significant user segments.

### Implementation:

#### 1.1 Auto-use OAuth token for GitHub-connected signups
**File**: `apps/web/src/components/onboarding/onboarding-scan-flow.tsx`
**Changes**: When GitHub is already connected (health check passes), skip the connect step entirely and auto-proceed to scan. Add a "Connected via GitHub" indicator instead of the token input.

Currently at line 52-55, the health check already routes to `'scan'` if healthy. The gap is that email-signup users who later connect GitHub via settings still see the full token flow. Add detection for existing OAuth connection in the connect step.

**File**: `apps/api/src/modules/integrations/integrations.service.ts`
**Changes**: Add `getConnectionSource(orgId, provider)` method that returns whether the connection was established via OAuth signup or manual PAT, so the frontend can show appropriate messaging.

#### 1.2 Inline token creation guide with validation fallbacks for email signups
**File**: `apps/web/src/components/onboarding/onboarding-scan-flow.tsx`
**Changes**: Replace the single "Create token" link (line 232-238) with a 3-step inline guide:
1. "Click Create Token to open GitHub"
2. "Scopes are pre-selected — scroll down and click 'Generate token'"
3. "Copy the token (starts with `ghp_`) and paste below"

Add a collapsible "Why do I need this?" section explaining read-only access. Add trust block:
```
"What we access: repo metadata, branch protection settings, CODEOWNERS files.
What we never do: push code, modify settings, read file contents."
```

**Token validation error handling** (addresses consumer review B-2 — token creation has no fallback):
Add specific validation errors for common token format issues in the connect handler:

```tsx
const handleConnect = async () => {
  // Client-side format checks before API call
  if (token.startsWith('github_pat_')) {
    setConnectError('This looks like a fine-grained token. TinyOps needs a classic token starting with "ghp_". Click "Create token" above to generate the right type.');
    return;
  }
  if (token.length < 30) {
    setConnectError('This token looks incomplete. Make sure you copied the full token from GitHub.');
    return;
  }
  // ... existing connect logic
};
```

Add a "Token didn't work?" collapsible with troubleshooting steps:
1. "Make sure you copied the full token"
2. "Check that 'repo' scope is selected"
3. "Try generating a new token — tokens can only be viewed once"

On mobile devices, provide mobile-optimized GitHub navigation instructions: "On mobile: tap your avatar > Settings > Developer settings > Personal access tokens > Tokens (classic)."

#### 1.3 Fix zero-suggestions silent redirect and consolidate zero-state handling
**File**: `apps/web/src/components/onboarding/onboarding-scan-flow.tsx`
**Changes**: Replace the `onComplete()` call at line 97-98 with an intermediate "all clear" screen:
```tsx
if (result.suggestions.length === 0) {
  setScanResult(result);
  setStep('all-clear'); // new step
}
```

Add `'all-clear'` to the Step type. Add `'all-clear'` to the navigation footer conditions (line 374) so the back button works:
```tsx
{(step === 'connect' || step === 'suggestions' || step === 'all-clear') && (...)}
```
Back from all-clear goes to problem picker via `onBack()`.

Show a detailed "all clear" screen that builds confidence the scan was thorough (addresses consumer MF-5):
```
"Your repos are well-configured! We checked [N] repos for:
  - Branch protection ✓ (found on all)
  - Required reviews ✓ (found on [X]/[N])
  - CI status checks ✓ (found on [Y]/[N])
Everything looks good. You can still create custom policies for extra coverage.
[Create custom policy] [Go to dashboard]"
```

**Consolidate zero-state handling** (addresses senior W-1 — zero-suggestions vs zero-findings):
The existing `OrgScanReveal` component (line 141-160) already handles zero *findings* with a "Looking good" screen. But a scan can have info-level findings (e.g., CODEOWNERS detected) yet generate zero actionable suggestions. Remove `OrgScanReveal`'s zero-findings "Looking good" screen — let the parent `OnboardingScanFlow` manage all post-scan states via the `handleScanComplete` callback. This consolidates zero-state ownership in one place:

```tsx
// In OrgScanReveal: remove the early return for findings.length === 0 (line 141-160)
// Always call onComplete(result) after findings are revealed, regardless of count
// Parent handles: zero findings → all-clear, zero suggestions → all-clear, has suggestions → checklist
```

#### 1.4 Pre-scan permissions check
**File**: `apps/api/src/modules/integrations/org-scan.service.ts`
**Changes**: Add `checkScanPermissions(orgId)` method that does a quick check on one repo's branch protection. Returns `{ canScan: boolean, scopeIssue?: string, adminIssue?: boolean }`.

**File**: `apps/web/src/components/onboarding/onboarding-scan-flow.tsx`
**Changes**: Call permissions check before starting full scan. If admin access is missing, show prominent banner: "Some repos need admin access to fully scan. You can: (1) Ask your org admin to run this scan, (2) Continue with partial results."

#### 1.5 Upfront quota display (positive framing, no paywall feel)
**File**: `apps/web/src/components/onboarding/suggestion-checklist.tsx`
**Changes**: Move `fetchQuota` call to fire when suggestions step loads (already happens in `onboarding-scan-flow.tsx:100`). Add a prominent quota indicator at the TOP of the checklist (before the select all/deselect all controls).

Use positive framing during initial onboarding (addresses consumer MF-1 — "Upgrade for unlimited" feels like paywall):

```tsx
{remainingQuota !== Infinity && (
  <div className="rounded-lg border border-edge bg-surface-secondary/30 px-4 py-3 text-xs text-content-secondary mb-4">
    {isFirstVisit
      ? `Your plan covers ${remainingQuota} ${remainingQuota === 1 ? 'policy' : 'policies'} — plenty to get started. Pick your priorities below.`
      : <>Your plan includes {remainingQuota} more {remainingQuota === 1 ? 'policy' : 'policies'}. Pick your priorities below.{' '}
          <a href="/settings/billing" className="text-accent hover:text-accent-muted">Upgrade for unlimited</a>
        </>
    }
  </div>
)}
```

The upgrade CTA only appears on return visits (re-scan flow), not during initial onboarding. `isFirstVisit` is derived from whether the user arrived via the onboarding page vs the policies page re-scan.

#### 1.6 Progressive jargon education and CODEOWNERS context
**File**: `apps/web/src/components/onboarding/suggestion-checklist.tsx`
**Changes**:
- Replace "Watch-only" badge text (line 192) with "Observing (won't block)"
- Add tooltip on first "Observing" badge: "These policies watch your PRs and report results, but won't prevent merging. Think of it as a trial run."
- Replace the bottom disclaimer (line 210-212) with a more educational one-liner: "A policy is an automated check on your pull requests. It watches for issues and reports them — nothing is blocked until you choose."

**CODEOWNERS suggestion context** (addresses consumer PG-4 and validation missed issue — CODEOWNERS creates non-functional policy):
The current CODEOWNERS suggestion sets `templateId: null`, which means the apply flow creates a policy with empty conditions (`{ logic: 'and', conditions: [] }`). This policy does nothing when evaluated.

Fix: Change the CODEOWNERS suggestion reason text from generic to educational:
```
"X repos have a CODEOWNERS file that assigns reviewers by file path. This policy watches whether changed files have a designated owner and reports gaps — it won't block merging."
```
Mark CODEOWNERS suggestions as `preChecked: false` (already the case in `org-scan.service.ts:296`).
Add a `"(coming soon)"` badge next to CODEOWNERS suggestions until a proper CODEOWNERS condition template is built. This prevents creating non-functional policies.

**File**: `apps/web/src/components/onboarding/org-scan-reveal.tsx`
**Changes**: Add "What we're checking" context at scan start (already partially at line 182-184). Expand to include: "Branch protection rules, required reviews, CI status checks, and CODEOWNERS files — all read-only."

#### 1.7 Accessibility fixes
**File**: `apps/web/src/components/onboarding/org-scan-reveal.tsx`
**Changes**:
- Add `role="progressbar" aria-valuenow={progress} aria-valuemin={0} aria-valuemax={100} aria-label="Scan progress"` to progress bar (line 170-175)
- Add `aria-expanded={expandedFinding === f.id}` to finding buttons (line 221)
- Wrap findings list in `<div aria-live="polite">` so screen readers announce new findings

**File**: `apps/web/src/components/onboarding/onboarding-scan-flow.tsx`
**Changes**:
- Wrap step indicator (line 187-189) in `<div aria-live="polite" aria-atomic="true">`
- Add `aria-label` to progress bar (line 174-178)

**File**: `apps/web/src/components/onboarding/suggestion-checklist.tsx`
**Changes**:
- The checkbox already has `role="checkbox"` and `aria-checked` (line 129-130) — good
- Add `aria-label` to select all / deselect all buttons

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `org-scan.service.spec.ts`: Test `checkScanPermissions()` returns correct result for admin vs non-admin tokens
- `suggestion-checklist.test.tsx`: Test quota banner appears at top when quota is limited, hidden when unlimited
- `onboarding-scan-flow.test.tsx`: Test that zero-suggestions shows "all-clear" step instead of redirecting

#### Integration Tests:
- `POST /api/integrations/github/scan-permissions`: Returns correct permissions state
- Onboarding flow e2e: OAuth user skips connect step → scan → suggestions

### Success Criteria:

#### Automated Verification:
- [x] All unit tests pass
- [x] TypeScript compilation succeeds with no errors
- [ ] ESLint passes

#### Manual Verification:
- [x] OAuth signup user sees "Connected via GitHub" and skips token step
- [x] Email signup user sees inline 3-step token guide with trust explanation
- [x] Scan with zero suggestions shows "all clear" screen with options
- [x] Non-admin user sees clear permissions banner before/during scan
- [x] Quota is visible at top of suggestion checklist before selecting
- [x] "Watch-only" replaced with "Observing (won't block)" everywhere
- [x] Screen reader announces step changes and scan progress

---

## Phase 2: Solo Dev One-Click Quick-Start

### Overview
Add a fast-path for solo developers that applies 3 default policies (require-review, require-tests, max-pr-size) to all detected repos in under 60 seconds for OAuth users, under 2 minutes for PAT users.

### Implementation:

#### 2.1 Quick-start option on Problem Picker (primary path for first-time OAuth users)
**File**: `apps/web/src/components/onboarding/problem-picker.tsx`
**Changes**: Add a "Quick Setup" card immediately BELOW the scan CTA with a reduced gap (`gap-2` instead of the pack section's `gap-3`) to visually group it with the scan CTA as a "fast track section." Use a lighter accent border (`border border-accent/20 bg-accent/3`) to establish hierarchy: scan CTA is primary, quick-start is secondary-primary, packs are tertiary.

For first-time OAuth users (GitHub already connected), add a "Recommended for you" badge to Quick Setup:

```tsx
{/* Fast track section */}
<div className="space-y-2">
  {/* Existing scan CTA */}
  <button onClick={canScan ? onSelectScan : undefined} ... />

  {/* Quick Setup - grouped with scan CTA */}
  <button
    onClick={onSelectQuickStart}
    className="w-full flex items-start gap-4 rounded-xl border border-accent/20 bg-accent/3 p-5 text-left transition-all hover:border-accent/30 hover:bg-accent/5"
  >
    <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-accent/10 shrink-0">
      <Zap className="h-5 w-5 text-accent" />
    </div>
    <div>
      <div className="flex items-center gap-2 mb-0.5">
        <p className="text-sm font-medium text-content-primary">Quick setup</p>
        <span className="text-2xs font-medium text-content-tertiary bg-surface-tertiary px-2 py-0.5 rounded-full">~30 seconds</span>
      </div>
      <p className="text-xs text-content-tertiary">
        3 smart checks for your pull requests — all in observe mode.
        Nothing is blocked.
      </p>
    </div>
  </button>
</div>

{/* Divider */}
<p className="text-2xs text-content-tertiary mt-4 mb-2">Or choose a setup</p>

{/* Pack cards (existing) */}
```

The "Or choose a setup" divider stays after BOTH the scan CTA and Quick Setup, keeping the visual hierarchy clear: fast track (scan + quick) → packs → custom. This addresses UX finding M-1 (quick-start card competing with scan CTA) and consumer HF-1 (too many choices) by grouping related options.

Add `onSelectQuickStart` prop to `ProblemPickerProps`.

#### 2.2 Quick-start flow component (with confirmation preview and dedup)
**File**: `apps/web/src/components/onboarding/quick-start-flow.tsx` (NEW)
**Changes**: Create a streamlined flow:
1. If GitHub connected → fetch repos → **show confirmation preview** → apply 3 templates → show success
2. If not connected → show connect step → fetch repos → **show confirmation preview** → apply → show success

**Confirmation preview before creation** (addresses consumer PG-1 and NEW-1 — no preview before apply):
Before creating policies, show a brief confirmation screen:
```tsx
// Step: 'confirm'
<div className="space-y-4">
  <h2 className="text-xl font-semibold text-content-primary">Ready to protect your repos</h2>
  <p className="text-sm text-content-tertiary">
    We'll add {toCreate.length} {toCreate.length === 1 ? 'check' : 'checks'} to {repos.length} {repos.length === 1 ? 'repo' : 'repos'} in observe mode.
    They report issues but never block merging.
  </p>
  <div className="space-y-2">
    {toCreate.map(t => (
      <div key={t.id} className="flex items-center gap-3 rounded-lg bg-surface-secondary/50 p-3">
        <Check className="h-4 w-4 text-accent shrink-0" />
        <div>
          <p className="text-sm text-content-primary">{t.name}</p>
          <p className="text-xs text-content-tertiary">{t.description}</p>
        </div>
      </div>
    ))}
  </div>
  <div className="flex gap-3">
    <Button size="sm" onClick={applyQuickStart}>Apply now</Button>
    <Button size="sm" variant="ghost" onClick={() => onBack()}>Let me customize</Button>
  </div>
</div>
```

**Deduplication built-in from day one** (addresses senior W-3 — quick-start before dedup):
Before creating each policy, check if a policy with the same templateId already exists. This is a simple API-level check that ships with Phase 2, not deferred to Phase 6:

```tsx
// In quick-start-flow.tsx
const QUICK_START_TEMPLATES = ['require-review', 'require-tests', 'max-pr-size'];

async function applyQuickStart(repos: string[]) {
  // Fetch existing policies to check for duplicates
  const existing = await apiClient.getPolicies();
  const existingTemplateIds = new Set(existing.filter(p => p.isActive).map(p => p.templateId));

  const toCreate = QUICK_START_TEMPLATES.filter(id => !existingTemplateIds.has(id));
  if (toCreate.length === 0) {
    // All 3 already exist — skip to success with "already set up" message
    return;
  }

  const results = await Promise.allSettled(
    toCreate.map(templateId => {
      const template = POLICY_TEMPLATES.find(t => t.id === templateId)!;
      return apiClient.createPolicy({
        name: template.name,
        type: template.type,
        enforcementLevel: 'advisory',
        conditions: template.conditions,
        repos,
        message: template.message,
        templateId,
      });
    })
  );
  return results;
}
```

**Partial failure handling** (addresses consumer NEW-2):
After `Promise.allSettled`, if some succeeded and some failed:
```tsx
const succeeded = results.filter(r => r.status === 'fulfilled');
const failed = results.filter(r => r.status === 'rejected');
if (failed.length > 0 && succeeded.length > 0) {
  // Show: "2 policies created. 1 failed: [name]. [Retry failed] [Continue anyway]"
  setStep('partial-success');
} else if (failed.length === results.length) {
  toast.error('Failed to create policies. Please try again.');
  setStep('confirm'); // back to confirmation
} else {
  setStep('success');
}
```

**Template ID validation at build time** (addresses senior NIT-2):
```tsx
// apps/web/src/constants/onboarding.ts
import { POLICY_TEMPLATES } from '@tinyops/shared';

export const QUICK_START_TEMPLATE_IDS = ['require-review', 'require-tests', 'max-pr-size'] as const;

// Build-time validation
QUICK_START_TEMPLATE_IDS.forEach(id => {
  if (!POLICY_TEMPLATES.find(t => t.id === id)) {
    throw new Error(`Quick-start template "${id}" not found in POLICY_TEMPLATES`);
  }
});
```

#### 2.3 Segment-aware routing after scan (configurable thresholds)
**File**: `apps/web/src/components/onboarding/onboarding-scan-flow.tsx`
**Changes**: After scan completes, detect segment and adapt.

Extract thresholds to configurable constants (addresses UX M-3 — arbitrary hardcoded thresholds):
```tsx
// apps/web/src/constants/onboarding.ts
export const SEGMENT_THRESHOLDS = {
  SOLO_DEV_MAX_REPOS: 3,
  SOLO_DEV_MAX_SUGGESTIONS: 4,
  ENTERPRISE_MIN_REPOS: 20,
} as const;
```

```tsx
import { SEGMENT_THRESHOLDS } from '@/constants/onboarding';

const handleScanComplete = useCallback((result: OrgScanResult) => {
  setScanResult(result);
  if (result.suggestions.length === 0) {
    setStep('all-clear');
  } else if (
    result.summary.totalRepos <= SEGMENT_THRESHOLDS.SOLO_DEV_MAX_REPOS &&
    result.suggestions.length <= SEGMENT_THRESHOLDS.SOLO_DEV_MAX_SUGGESTIONS
  ) {
    // Solo dev: pre-select all, show simplified confirmation
    setStep('suggestions'); // checklist shows but with "Apply all recommended" prominent
  } else {
    fetchQuota();
    setStep('suggestions');
  }
}, [onComplete, fetchQuota]);
```

#### 2.4 Onboarding page routing
**File**: `apps/web/src/app/(dashboard)/onboarding/page.tsx`
**Changes**: Add `'quick-start'` to the flow state and route to `QuickStartFlow` component when selected.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `quick-start-flow.test.tsx`: Test creates 3 policies in parallel, handles partial failures, shows success
- `problem-picker.test.tsx`: Test quick-start card renders and fires `onSelectQuickStart`

#### Integration Tests:
- Quick-start e2e: Connected user → click quick setup → 3 policies created → success in <30s

### Success Criteria:

#### Automated Verification:
- [x] Unit tests pass for quick-start flow
- [x] TypeScript compiles cleanly
- [x] No duplicate policy creation on retry

#### Manual Verification:
- [x] OAuth user completes quick setup in under 60 seconds
- [x] PAT user completes quick setup in under 2 minutes
- [x] 3 policies created correctly with advisory enforcement
- [x] Success screen shows correct counts and repos
- [x] Quick-start path visible and accessible from problem picker

---

## Phase 3: Enhanced Scan UX (Premium Polish)

### Overview
Upgrade the scan experience from "competent progress bar" to "premium scan theater" with real repo progress, personalized success, and the Protection Constellation visualization.

### Implementation:

#### 3.1 Real scan progress with repo count (Redis-backed for scalability)
**File**: `apps/api/src/modules/integrations/org-scan.service.ts`
**Changes**: Add a progress tracking mechanism. Since the current architecture is single-instance (Railway), use an in-memory map with a note for future Redis migration. The in-memory `cache` and `inProgress` maps already follow this pattern (`org-scan.service.ts:14-16`).

**Note on scaling** (addresses senior W-1): The existing `cache` and `inProgress` maps are already in-memory. For the current single-instance Railway deployment, adding `progressMap` is consistent. When scaling to multiple instances, migrate all three maps (cache, inProgress, progressMap) to Redis together. Add a TODO comment marking this coupling.

```typescript
// Track scan progress (same in-memory pattern as cache/inProgress)
// TODO: migrate to Redis alongside cache and inProgress when scaling to multiple API instances
private progressMap = new Map<string, { total: number; scanned: number; currentRepo: string }>();

getProgress(orgId: string) {
  return this.progressMap.get(orgId) ?? null;
}
```

```typescript
// New endpoint: GET /api/integrations/github/scan-progress
@Get('github/scan-progress')
@Roles('owner', 'admin')
async getScanProgress(@Req() req: AuthenticatedRequest) {
  return this.orgScanService.getProgress(req.user.orgId);
}
```

Update progress as each repo is scanned (inside `scanRepo` at line 213: `reposScanned++`).

**File**: `apps/web/src/components/onboarding/org-scan-reveal.tsx`
**Changes**: Poll scan progress with **adaptive intervals** (addresses UX M-8 — fixed 2s too frequent for long scans):

```tsx
const POLL_INTERVALS = {
  initial: 1000,    // First 5s: poll every 1s (fast feedback)
  standard: 3000,   // 5-30s: poll every 3s
  slow: 5000,       // 30s+: poll every 5s (reduce load)
};

function getPollInterval(elapsedMs: number) {
  if (elapsedMs < 5000) return POLL_INTERVALS.initial;
  if (elapsedMs < 30000) return POLL_INTERVALS.standard;
  return POLL_INTERVALS.slow;
}
```

**Handle backgrounded tabs** (addresses senior W-7):
```tsx
useEffect(() => {
  const handler = () => {
    if (document.visibilityState === 'visible' && !scanResult) {
      // Tab regained focus — fetch current progress immediately
      apiClient.getScanProgress().then(setProgress).catch(() => {});
    }
  };
  document.addEventListener('visibilitychange', handler);
  return () => document.removeEventListener('visibilitychange', handler);
}, [scanResult]);
```

Replace synthetic progress with real data:
- "Scanning 12 of 47 repositories..."
- "Checking branch protection on acme/api..."
- Progress bar reflects actual `scanned / total` ratio
- Use phase-based messaging when >80% complete: "Almost there — checking the last few repos" (addresses consumer HF-2)

#### 3.2 Severity-colored finding borders (with padding fix)
**File**: `apps/web/src/components/onboarding/org-scan-reveal.tsx`
**Changes**: Add colored left borders to finding cards (line 221-258).

Adjust left padding when border is present to maintain visual breathing room (addresses UX L-1 — border crowds content):

```tsx
className={cn(
  "flex items-start gap-3 py-2.5 rounded-lg bg-surface-secondary/50 w-full text-left",
  f.severity === 'critical' && 'border-l-4 border-l-danger pl-4 pr-3',
  f.severity === 'warning' && 'border-l-4 border-l-warning pl-4 pr-3',
  f.severity === 'info' && 'border-l-4 border-l-success pl-4 pr-3',
  !['critical', 'warning', 'info'].includes(f.severity) && 'px-3',
)}
```

#### 3.3 Personalized success screen
**File**: `apps/web/src/components/onboarding/onboarding-scan-flow.tsx`
**Changes**: Enhance the success step (line 289-369):

- Fetch org name and show: "5 policies are watching [OrgName]'s 8 repos"
- Replace generic "What happens next" with a timeline:
  ```
  Now:    Watching all new PRs          [green checkmark]
  1 hr:   First report if there's activity
  1 wk:   Compliance summary in your dashboard
  Ready:  Switch any policy to blocking
  ```
- Add spring overshoot to shield animation: `{ type: 'spring', stiffness: 200, damping: 12, mass: 0.8 }`
- Prefetch dashboard: `router.prefetch('/dashboard')` in the success step

#### 3.4 Protection Constellation visualization (full component specification)
**File**: `apps/web/src/components/onboarding/repo-constellation.tsx` (NEW)
**Changes**: Create an SVG-based node graph showing repos. This is the marquee differentiating feature.

**Types:**
```tsx
interface RepoNode {
  id: string;
  name: string;
  status: 'queued' | 'scanning' | 'protected' | 'unprotected' | 'partial';
  severity: 'none' | 'info' | 'warning' | 'critical';
}

interface RepoConstellationProps {
  nodes: RepoNode[];
  maxVisible?: number; // default 20, can be tuned without code change
  className?: string;
}
```

**SVG viewport and coordinate system** (addresses UX blocker — constellation spec insufficient):
```tsx
<svg
  viewBox="0 0 300 300"
  className={cn("w-full max-w-[300px] mx-auto", className)}
  role="img"
  aria-label={`Repository scan: ${protectedCount} protected, ${unprotectedCount} need attention`}
>
  <title>Repository scan progress</title>
  {/* Nodes are decorative — the findings feed below provides accessible content */}
```

**Node positioning algorithm** — golden angle spiral for even distribution:
```tsx
const goldenAngle = Math.PI * (3 - Math.sqrt(5));

function getNodePosition(index: number, total: number): { cx: number; cy: number } {
  const radius = 100 * Math.sqrt(index / total);
  const angle = index * goldenAngle;
  return {
    cx: 150 + radius * Math.cos(angle),
    cy: 150 + radius * Math.sin(angle),
  };
}
```

**Node sizing:** Base radius 6px. `scanning` nodes get 8px. Severity does not change size (avoids visual noise).

**Color mapping using design tokens:**
```tsx
const statusColor: Record<RepoNode['status'], string> = {
  queued: 'rgb(var(--border-secondary))',     // dim gray
  scanning: 'rgb(var(--accent))',              // accent green
  protected: 'rgb(var(--success))',            // green
  unprotected: 'rgb(var(--danger))',           // red
  partial: 'rgb(var(--warning))',              // amber
};
```

**Framer-motion primitives per node:**
```tsx
<motion.circle
  cx={pos.cx}
  cy={pos.cy}
  r={node.status === 'scanning' ? 8 : 6}
  fill={statusColor[node.status]}
  initial={{ scale: 0, opacity: 0 }}
  animate={{
    scale: node.status === 'scanning' ? [1, 1.3, 1] : 1,
    opacity: 1,
    fill: statusColor[node.status],
  }}
  transition={{
    scale: node.status === 'scanning'
      ? { repeat: Infinity, duration: 1.5, ease: 'easeInOut' }
      : { type: 'spring', stiffness: 300, damping: 20 },
    opacity: { duration: 0.3, delay: index * 0.05 },
    fill: { duration: 0.6, delay: index * 0.03 },  // morph transition on success
  }}
/>
```

**Overflow cluster node** — when `nodes.length > maxVisible`:
```tsx
{nodes.length > maxVisible && (
  <g>
    <circle cx={150} cy={280} r={10} fill="rgb(var(--bg-tertiary))" />
    <text x={150} y={284} textAnchor="middle" className="text-2xs fill-content-tertiary">
      +{nodes.length - maxVisible}
    </text>
  </g>
)}
```

**Interaction model** (addresses UX H-1 — interaction spec missing):
- **Hover (desktop):** Show tooltip with repo name + status using a `<title>` element inside each `<circle>` (native SVG tooltip, zero JS overhead)
- **Click/tap:** Not interactive — the constellation is a visualization, not a control. The findings feed below is the interactive element.
- **Keyboard:** Not focusable (`tabIndex={-1}` on SVG, nodes not in tab order)
- **aria-hidden:** No — use `role="img"` with descriptive `aria-label` so screen readers get a summary

**Responsive breakpoints** (addresses UX H-2 — constellation mobile missing):
```tsx
// Responsive: hide on small screens, show compact on medium
// >= 768px: Full constellation (300x300), positioned above findings feed
// 640px-767px: Smaller constellation (200x200), max 12 nodes
// < 640px: HIDE constellation entirely, show compact text instead:
//   "Scanning X/Y repos..." or "12 repos protected, 3 need attention"

<div className="hidden sm:block">
  <svg viewBox="0 0 300 300" className="w-full max-w-[300px] md:max-w-[300px] sm:max-w-[200px] mx-auto">
    {/* On sm: show max 12 nodes; on md+: show max 20 */}
  </svg>
</div>
<div className="block sm:hidden text-center text-xs text-content-tertiary">
  {scanning ? `Scanning ${scanned}/${total} repos...` : `${protectedCount} protected, ${unprotectedCount} need attention`}
</div>
```

**Accessibility** (addresses UX H-3 — constellation a11y missing):
```tsx
<svg
  viewBox="0 0 300 300"
  role="img"
  aria-label={`Repository scan visualization. ${protectedCount} repos protected, ${unprotectedCount} unprotected.`}
>
  <title>Repository scan progress</title>
</svg>
```

**Reduced motion** (addresses UX review): When `useReducedMotion()` returns true:
- All nodes rendered at once (no stagger delay)
- No pulse animation on scanning nodes
- Fill colors applied immediately (no transition)
- Static circles at their final positions

**Error state during scan:** If scan errors mid-way, transition all `scanning` and `queued` nodes to a neutral `rgb(var(--border-secondary))` fill with 0.4 opacity. Don't leave nodes in an intermediate animated state.

**Node limit justification** (addresses senior NIT-4): Default maxVisible=20 is chosen for visual clarity, not performance. SVG handles 50+ circles fine. The constant is configurable via prop. Orgs with 30-40 repos can adjust. The "+N more" cluster prevents visual clutter, not performance issues.

Integrate into `OrgScanReveal` — show above the findings feed during scan, and embed a mini version in the success screen.

**Legend** (addresses consumer MF-2 — constellation confuses users):
Below the constellation, show a one-line legend:
```tsx
<div className="flex items-center justify-center gap-4 text-2xs text-content-tertiary mt-2">
  <span className="flex items-center gap-1">
    <span className="w-2 h-2 rounded-full bg-success" /> Protected
  </span>
  <span className="flex items-center gap-1">
    <span className="w-2 h-2 rounded-full bg-danger" /> Needs attention
  </span>
</div>
```

#### 3.5 Scan countdown timer
**File**: `apps/web/src/components/onboarding/org-scan-reveal.tsx`
**Changes**: Show estimated time based on repo count. When the progress endpoint provides `total`, calculate estimated remaining time:

```tsx
// Account for 5-concurrent semaphore (addresses senior NIT-1 — linear estimate wrong)
const CONCURRENT_SCANS = 5;
const AVG_SECONDS_PER_REPO = 1.2;
const estimatedSeconds = Math.ceil((total / CONCURRENT_SCANS) * AVG_SECONDS_PER_REPO);
const remaining = Math.max(0, estimatedSeconds - elapsed);
// Display: "~{remaining}s remaining" or "Almost done..." when >80% complete
// Show as subtle text-2xs, not a prominent countdown (avoids "watched pot" effect)
```

If scan finishes early, show "Done in {elapsed}s" with a brief celebration pulse on the progress bar.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `repo-constellation.test.tsx`: Test node positioning, status transitions, max 20 node limit, reduced motion fallback
- `org-scan-reveal.test.tsx`: Test real progress polling, countdown timer, severity borders

#### Integration Tests:
- `GET /api/integrations/github/scan-progress`: Returns correct progress during active scan

### Success Criteria:

#### Automated Verification:
- [x] Constellation component renders correctly for 1, 5, 20, and 100+ repo cases
- [x] Progress polling works without memory leaks (cleanup on unmount)
- [x] TypeScript compiles

#### Manual Verification:
- [x] Scan shows real "Scanning 12 of 47 repos" progress
- [x] Constellation nodes appear and pulse during scan
- [x] Finding cards have colored left borders matching severity
- [x] Success screen shows org name and timeline
- [x] Countdown timer shows and updates during scan
- [x] Constellation morphs to green on success screen
- [x] Reduced motion: constellation is static, no pulse animations

---

## Phase 4: Side-by-Side Import & Smart Suggestions

### Overview
Add the "GitHub Today → TinyOps Policy" mapping view in the suggestion checklist, and enhance scan to detect CI/Actions workflows.

### Implementation:

#### 4.1 Extend scan to detect existing GitHub settings
**File**: `apps/api/src/modules/integrations/org-scan.service.ts`
**Changes**: Enhance the branch protection check (line 124-157) to extract and return the full protection config:

```typescript
// Inside scanRepo, after fetching protection:
const protectionDetails = {
  requiredReviewers: protection.required_pull_request_reviews?.required_approving_review_count ?? 0,
  dismissStaleReviews: protection.required_pull_request_reviews?.dismiss_stale_reviews ?? false,
  requireStatusChecks: protection.required_status_checks?.strict ?? false,
  statusCheckContexts: protection.required_status_checks?.contexts ?? [],
  enforceAdmins: protection.enforce_admins?.enabled ?? false,
  restrictPushes: protection.restrictions !== null,
};
```

**File**: `packages/shared/src/types/org-scan.ts`
**Changes**: Add `githubProtection` field to `OrgScanFinding`:

```typescript
export interface OrgScanFinding {
  // ... existing fields
  githubProtection?: {
    requiredReviewers: number;
    dismissStaleReviews: boolean;
    requireStatusChecks: boolean;
    statusCheckContexts: string[];
    enforceAdmins: boolean;
    restrictPushes: boolean;
  };
}
```

Add `githubEquivalent` field to `PolicySuggestion`:
```typescript
export interface PolicySuggestion {
  // ... existing fields
  githubEquivalent?: {
    label: string;     // "No branch protection" or "2 reviewers required"
    status: 'none' | 'partial' | 'full';
  };
}
```

#### 4.2 CI/Actions workflow detection
**File**: `apps/api/src/modules/integrations/org-scan.service.ts`
**Changes**: Add CI detection after CODEOWNERS check:

```typescript
// Check for GitHub Actions workflows
if (!partial) {
  const hasCI = await checkCIWorkflows(repoName, headers);
  if (hasCI.found) {
    reposWithCI.push({ repo: repoName, checks: hasCI.checks });
    findings.push({
      id: `f-${++findingCounter}`,
      severity: 'info',
      category: 'ci-workflow',
      title: `CI workflows found in ${repo.name}`,
      detail: `Detected checks: ${hasCI.checks.join(', ')}. TinyOps can complement these with policy enforcement.`,
      repo: repoName,
    });
  }
}
```

Add `checkCIWorkflows` function that fetches `.github/workflows` directory listing via GitHub Contents API and checks for common patterns (test, lint, build, deploy).

**API rate limit budget** (addresses senior W-5 — CI detection adds ~100 API calls without budget):
Track cumulative API call count during scan and skip CI detection when approaching rate limits:

```typescript
let apiCallCount = 0;
const API_CALL_BUDGET = 400; // Leave headroom under GitHub's 5000/hr limit

// In scanRepo, before CI check:
if (!partial && apiCallCount < API_CALL_BUDGET) {
  apiCallCount++;
  const hasCI = await checkCIWorkflows(repoName, headers);
  // ...
} else if (apiCallCount >= API_CALL_BUDGET) {
  // Skip CI detection, note in partialReason
  partial = true;
  partialReason = `Approaching GitHub API rate limit. CI workflow detection skipped for remaining repos.`;
}
```

Also increment `apiCallCount` for branch protection and CODEOWNERS checks. This gives a clear budget: ~300 calls for protection + CODEOWNERS (100 repos * 3 calls), leaving ~100 for CI detection (stops when budget is reached).

**File**: `packages/shared/src/types/org-scan.ts`
**Changes**: Add `'ci-workflow'` to the `category` union on `OrgScanFinding`. Any existing `switch` statements on category must have a `default` branch (noted in Migration Notes).

#### 4.3 Side-by-side mapping UI in suggestion cards
**File**: `apps/web/src/components/onboarding/suggestion-checklist.tsx`
**Changes**: When a suggestion has `githubEquivalent`, render a two-column comparison inside the card:

```tsx
{suggestion.githubEquivalent && (
  <div className="mt-3 grid grid-cols-2 gap-2 text-xs">
    <div className="rounded-lg bg-danger/5 border border-danger/10 p-2.5">
      <span className="text-2xs text-danger/60 block mb-0.5">GitHub Today</span>
      <span className="text-content-secondary">{suggestion.githubEquivalent.label}</span>
    </div>
    <div className="rounded-lg bg-success/5 border border-success/10 p-2.5">
      <span className="text-2xs text-success/60 block mb-0.5">TinyOps Policy</span>
      <span className="text-content-primary font-medium">{suggestion.name}</span>
    </div>
  </div>
)}
```

Responsive: Use Tailwind's standard `sm:` breakpoint (640px) for stacking — `grid-cols-1 sm:grid-cols-2` (addresses UX NIT-6 — 480px is not a standard Tailwind breakpoint and is inconsistent with the rest of the codebase).

#### 4.4 Enhanced suggestion generation with GitHub equivalents
**File**: `apps/api/src/modules/integrations/org-scan.service.ts`
**Changes**: Update `generateSuggestions()` to populate `githubEquivalent` on each suggestion:

For repos with no branch protection:
```typescript
githubEquivalent: { label: 'No branch protection', status: 'none' }
```

For repos with partial protection (reviews but no status checks):
```typescript
githubEquivalent: { label: `${count} reviewers required`, status: 'partial' }
```

For CI-detected repos:
```typescript
githubEquivalent: { label: `CI checks: ${checks.join(', ')}`, status: 'full' }
```

#### 4.5 CI-aware suggestion logic
**File**: `apps/api/src/modules/integrations/org-scan.service.ts`
**Changes**: When CI workflows are detected that already run tests, adjust the "Require tests" suggestion description to acknowledge existing CI:

```typescript
reason: `${count} repos have CI test workflows, but no TinyOps policy. Adding a policy gives you centralized reporting and the option to block.`
```

This prevents the "you're duplicating my CI" concern from the consumer review.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `org-scan.service.spec.ts`: Test `generateSuggestions` populates `githubEquivalent` correctly for each scenario
- `org-scan.service.spec.ts`: Test CI workflow detection with mock `.github/workflows` responses
- `suggestion-checklist.test.tsx`: Test side-by-side mapping renders when `githubEquivalent` present, hidden when absent

#### Integration Tests:
- Full scan with repos that have branch protection: verify findings include `githubProtection` details
- Full scan with repos that have `.github/workflows`: verify CI findings generated

### Success Criteria:

#### Automated Verification:
- [x] All tests pass
- [x] New `ci-workflow` category added to types compiles
- [x] githubEquivalent field is correctly populated

#### Manual Verification:
- [x] Side-by-side mapping shows "GitHub Today" vs "TinyOps Policy" in suggestion cards
- [x] CI workflows are detected and surfaced as info findings
- [x] Suggestions for CI-heavy repos acknowledge existing CI checks
- [x] Mobile: side-by-side stacks vertically below 640px (Tailwind `sm:` breakpoint)
- [x] Repos with full protection show "full" status in mapping

---

## Phase 5: Bulk Repo Operations & Re-scan

### Overview
Add repo selection/filtering for large orgs and a re-scan capability accessible from the policies page.

### Implementation:

#### 5.1 Large org repo cap communication
**File**: `apps/api/src/modules/integrations/org-scan.service.ts`
**Changes**: Return the total available repo count in the scan result even when capping at 100:

```typescript
// After fetching repos, before slicing:
const totalAvailable = allRepos.length; // may be > 100 if hasMore was true
allRepos = allRepos.slice(0, 100);

// Add to return value:
summary: {
  totalRepos: allRepos.length,
  totalAvailable,  // NEW: total repos in org
  reposScanned,
  unprotectedRepos: unprotectedCount,
  issuesFound: findings.filter((f) => f.severity !== 'info').length,
}
```

**File**: `packages/shared/src/types/org-scan.ts`
**Changes**: Add `totalAvailable` to the summary type.

**File**: `apps/web/src/components/onboarding/org-scan-reveal.tsx`
**Changes**: When `totalAvailable > totalRepos`, show info banner: "We scanned your first 100 repos (you have {totalAvailable}). Upgrade to scan all."

#### 5.2 Multi-org detection
**File**: `apps/api/src/modules/integrations/providers/github.provider.ts`
**Changes**: Add method to list organizations the authenticated user belongs to:

```typescript
async listOrgs(creds: IntegrationCredentials): Promise<{ login: string; id: number; avatarUrl: string }[]> {
  const res = await fetch('https://api.github.com/user/orgs', {
    headers: this.headers(creds),
  });
  if (!res.ok) return [];
  return res.json();
}
```

**File**: `apps/api/src/modules/integrations/org-scan.service.ts`
**Changes**: Before scanning, check org count. If > 1, include org grouping in the scan result.

**File**: `apps/web/src/components/onboarding/org-scan-reveal.tsx`
**Changes**: If multiple orgs detected, default to the user's primary org (the one they authenticated with, available from OAuth payload). Show other orgs as a non-blocking banner rather than a blocking selector (addresses consumer HF-4 — multi-org selector adds decision point):

```tsx
// Non-blocking: scan primary org immediately, offer to add others
{additionalOrgs.length > 0 && (
  <div className="rounded-lg border border-edge bg-surface-secondary/30 px-4 py-3 text-xs text-content-secondary">
    Also scan repos from: {additionalOrgs.map(org => (
      <button key={org.login} onClick={() => addOrgToScan(org.login)}
        className="text-accent hover:text-accent-muted ml-1">
        {org.login}
      </button>
    ))}
  </div>
)}
```

Note: The `listOrgs` endpoint may return empty for tokens with only `repo` scope (org membership requires `read:org`). Handle gracefully — if the endpoint returns empty, skip multi-org detection entirely.

#### 5.3 Bulk repo selector for suggestions
**File**: `apps/web/src/components/onboarding/suggestion-checklist.tsx`
**Changes**: For suggestions with > 5 repos, add a repo filter/toggle:

```tsx
// Per-suggestion repo management (expandable)
<button onClick={() => toggleRepoEditor(suggestion.id)}>
  Applies to: {suggestion.repos.length} repos
  <ChevronDown />
</button>
{repoEditorOpen && (
  <div className="mt-2 max-h-40 overflow-y-auto space-y-1">
    {suggestion.repos.map(repo => (
      <label key={repo} className="flex items-center gap-2 text-xs">
        <input type="checkbox" checked={!excludedRepos.has(repo)} onChange={...} />
        {repo}
      </label>
    ))}
  </div>
)}
```

#### 5.4 Re-scan from policies page
**File**: `apps/web/src/app/(dashboard)/policies/page.tsx`
**Changes**: Add a "Scan for recommendations" section at the top of the policies page when no recent scan exists:

```tsx
<div className="rounded-xl border border-edge bg-surface-secondary/30 p-5 mb-6">
  <div className="flex items-center justify-between">
    <div>
      <h3 className="text-sm font-medium text-content-primary">Policy recommendations</h3>
      <p className="text-xs text-content-tertiary">
        {lastScanDate
          ? `Last scanned ${formatRelativeDate(lastScanDate)}`
          : 'Scan your GitHub to find protection gaps'}
      </p>
    </div>
    <Button size="sm" variant="secondary" onClick={triggerRescan}>
      <Search className="h-3.5 w-3.5 mr-1.5" />
      {lastScanDate ? 'Re-scan' : 'Scan GitHub'}
    </Button>
  </div>
</div>
```

**File**: `apps/api/src/modules/integrations/org-scan.service.ts`
**Changes**: Add `invalidateCache(orgId)` method to force a fresh scan, and expose last scan timestamp.

**File**: `apps/api/src/modules/integrations/integrations.controller.ts`
**Changes**: Add endpoints:
- `POST /api/integrations/github/scan-cache/invalidate` — invalidate scan cache (addresses senior NIT-3 — DELETE for cache is semantically wrong; POST for actions is consistent with existing patterns like `POST scan-org`)
- `GET /api/integrations/github/scan-status` — returns `{ lastScanAt: string | null, repoCount: number }`

When `invalidateCache` is called while a scan is `inProgress`, wait for the current scan to complete before invalidating (don't abort an active scan).

#### 5.5 Parallel policy creation
**File**: `apps/web/src/components/onboarding/onboarding-scan-flow.tsx`
**Changes**: Replace sequential `for...of` loop (line 114-150) with batched parallel creation:

```tsx
const BATCH_SIZE = 3;
for (let i = 0; i < selected.length; i += BATCH_SIZE) {
  const batch = selected.slice(i, i + BATCH_SIZE);
  const results = await Promise.allSettled(
    batch.map(suggestion => createPolicyFromSuggestion(suggestion))
  );
  // Process results, update counts, handle failures
}
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `org-scan.service.spec.ts`: Test `totalAvailable` is returned when repos exceed 100
- `org-scan.service.spec.ts`: Test cache invalidation
- `suggestion-checklist.test.tsx`: Test repo editor toggle for large suggestion sets

#### Integration Tests:
- `GET /api/integrations/github/scan-status`: Returns correct last scan timestamp
- `POST /api/integrations/github/scan-cache/invalidate`: Invalidates cache, next scan is fresh
- Re-scan from policies page triggers new scan and shows results

### Success Criteria:

#### Automated Verification:
- [x] Tests pass
- [x] totalAvailable field in types
- [x] Cache invalidation endpoint works

#### Manual Verification:
- [x] Large org (100+ repos) sees "scanned first 100 of N" message
- [x] Multi-org user sees org selector before scan
- [x] Users can toggle individual repos on/off per suggestion
- [x] Policies page shows re-scan option with last scan date
- [x] Parallel policy creation is noticeably faster than sequential for 5+ policies

---

## Phase 6: Edge Case Hardening

### Overview
Address the 8 edge cases identified in the consumer review to ensure robustness across all scenarios.

### Implementation:

#### 6.1 Scan session persistence (localStorage with TTL and schema versioning)
**File**: `apps/web/src/components/onboarding/onboarding-scan-flow.tsx`
**Changes**: Cache scan results in **localStorage** (not sessionStorage) so they persist across tab closes (addresses consumer HF-3 — sessionStorage clears on tab close). Add schema versioning to handle type changes across deployments (addresses UX H-4):

```tsx
const SCAN_CACHE_KEY = 'tinyops_scan_cache';
const SCAN_CACHE_VERSION = 1; // Bump when OrgScanResult shape changes

interface ScanCache {
  version: number;
  data: OrgScanResult;
  step: Step;
  cachedAt: number; // Date.now() timestamp
}

// Save to localStorage with version
useEffect(() => {
  if (scanResult) {
    const cache: ScanCache = {
      version: SCAN_CACHE_VERSION,
      data: scanResult,
      step,
      cachedAt: Date.now(),
    };
    localStorage.setItem(SCAN_CACHE_KEY, JSON.stringify(cache));
  }
}, [scanResult, step]);

// On mount, check for cached results:
useEffect(() => {
  try {
    const raw = localStorage.getItem(SCAN_CACHE_KEY);
    if (raw) {
      const cache = JSON.parse(raw) as ScanCache;
      // Reject if version mismatch or older than 5 minutes
      if (cache.version === SCAN_CACHE_VERSION && Date.now() - cache.cachedAt < 5 * 60 * 1000) {
        setScanResult(cache.data);
        setStep(cache.step);
        return;
      }
      localStorage.removeItem(SCAN_CACHE_KEY); // Clean up stale cache
    }
  } catch {
    localStorage.removeItem(SCAN_CACHE_KEY);
  }
  // ... proceed with health check
}, []);

// Clean up on successful completion
const handleComplete = () => {
  localStorage.removeItem(SCAN_CACHE_KEY);
  onComplete();
};
```

Note: localStorage stores repo names and finding descriptions (no credentials or tokens). This data is already visible in the DOM during the onboarding flow, so the exposure is equivalent (addresses senior W-4 — sessionStorage security concern, downgraded to NIT by validator).

Show "Continue from your recent scan?" banner when cached results exist.

#### 6.2 Token health check before policy application
**File**: `apps/web/src/components/onboarding/onboarding-scan-flow.tsx`
**Changes**: Before applying policies, verify GitHub is still connected:

```tsx
const handleApply = async (selected: PolicySuggestion[]) => {
  // Health check first
  try {
    const { healthy } = await apiClient.checkIntegrationHealth('github');
    if (!healthy) {
      toast.error('Your GitHub connection has expired. Please reconnect.');
      setStep('connect');
      return;
    }
  } catch {
    // Proceed anyway — policy creation doesn't strictly need GitHub
  }
  // ... existing apply logic
};
```

Preserve the user's selections when redirecting to reconnect.

#### 6.3 Policy deduplication (including null templateId)
**File**: `apps/api/src/modules/policies/policies.service.ts`
**Changes**: Before creating a policy, check for duplicates. Handle both template-based and name-based deduplication (addresses senior W-2 — dedup incomplete for null templateId like CODEOWNERS):

```typescript
async createPolicy(orgId: string, input: CreatePolicyInput) {
  // Check for duplicate by templateId (for template-based policies)
  if (input.templateId) {
    const existing = await db.query.policies.findFirst({
      where: and(
        eq(policies.orgId, orgId),
        eq(policies.templateId, input.templateId),
        eq(policies.isActive, true),
      ),
    });
    if (existing) {
      throw new ConflictException(
        `A policy using the "${input.templateId}" template already exists: "${existing.name}"`
      );
    }
  } else {
    // For null templateId (e.g., CODEOWNERS): check by name
    const existing = await db.query.policies.findFirst({
      where: and(
        eq(policies.orgId, orgId),
        eq(policies.name, input.name),
        eq(policies.isActive, true),
      ),
    });
    if (existing) {
      throw new ConflictException(
        `A policy named "${input.name}" already exists`
      );
    }
  }
  // ... existing creation logic
}
```

Note: Quick-start flow (Phase 2.2) already has client-side deduplication checking existing policies before creation. This server-side check is a safety net for concurrent requests and re-scan flows.

**File**: `apps/web/src/components/onboarding/onboarding-scan-flow.tsx`
**Changes**: Handle `ConflictException` (409) in the apply loop by treating it as "already applied" rather than a failure:

```tsx
if (msg.includes('already exists') || msg.includes('409')) {
  newApplied.add(suggestion.id);
  successCount++;
  continue;
}
```

#### 6.4 GitHub disconnect warning
**File**: `apps/web/src/app/(dashboard)/settings/integrations/page.tsx` (or wherever disconnect is)
**Changes**: When disconnecting GitHub, show warning about dependent policies:

```tsx
// Before disconnect, fetch active policies count
const activePolicies = policies.filter(p => p.isActive && p.conditions.conditions.some(c => c.provider === 'github'));
if (activePolicies.length > 0) {
  // Show confirmation: "X policies depend on GitHub. Disconnecting will pause them."
}
```

#### 6.5 Mobile responsiveness
**File**: `apps/web/src/components/onboarding/suggestion-checklist.tsx`
**Changes**:
- Stats grid: change to `grid-cols-1 sm:grid-cols-3` on mobile
- Side-by-side mapping: `grid-cols-1 sm:grid-cols-2` (using standard Tailwind `sm:` breakpoint at 640px)
- Add `max-h-[50vh] overflow-y-auto` to findings feed on mobile with scroll-fade gradient
- Increase visible checkbox to `h-6 w-6` on mobile for better visual affordance (addresses UX M-6 — checkbox looks 20px but taps at 44px)

**File**: `apps/web/src/components/onboarding/org-scan-reveal.tsx`
**Changes**:
- Stats grid: `grid-cols-1 sm:grid-cols-3`
- Findings feed: add scroll container on small viewports

**File**: `apps/web/src/components/onboarding/onboarding-scan-flow.tsx`
**Changes**:
- Success screen stats grid: change from `grid-cols-3` (line 316) to `grid-cols-1 sm:grid-cols-3` (addresses UX L-7 — success grid doesn't stack on mobile)

#### 6.6 Scan abort race condition fix
**File**: `apps/web/src/components/onboarding/org-scan-reveal.tsx`
**Changes** (addresses validation missed issue — scan abort race condition):

At line 65-68, after findings stagger completes, a 1-second `setTimeout` fires `onComplete`. If the user navigates back during that window, the timeout still fires and can corrupt parent state. Add cleanup:

```tsx
const completeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

// After findings stagger:
if (!abortController.signal.aborted) {
  completeTimerRef.current = setTimeout(() => {
    if (!abortController.signal.aborted) onComplete(result);
  }, 1000);
}

// In cleanup:
useEffect(() => {
  return () => {
    abortRef.current?.abort();
    if (completeTimerRef.current) clearTimeout(completeTimerRef.current);
  };
}, [runScan]);
```

#### 6.7 Network offline handling during scan
**File**: `apps/web/src/components/onboarding/org-scan-reveal.tsx`
**Changes** (addresses UX L-3 — offline not detected):

```tsx
// In runScan catch block, after existing checks:
if (!navigator.onLine || msg.includes('Failed to fetch') || msg.includes('NetworkError')) {
  setError('Connection lost. Check your internet and try again.');
  setErrorAction('back');
}
```

#### 6.8 Onboarding audit trail
**File**: `apps/api/src/modules/policies/policies.service.ts`
**Changes** (addresses consumer PG-3 — no audit trail):

When policies are created during onboarding, emit an audit event using the existing `@Audit` decorator pattern. Store a summary record:

```typescript
// After successful policy creation in createPolicy:
this.auditService.write({
  orgId,
  action: 'policy.created',
  resourceType: 'policy',
  resourceId: newPolicy.id,
  metadata: {
    source: input.source ?? 'manual', // 'onboarding-scan', 'onboarding-quickstart', 'manual'
    templateId: input.templateId,
    repos: input.repos,
  },
});
```

Add `source?: 'onboarding-scan' | 'onboarding-quickstart' | 'manual'` to `CreatePolicyInput`. Pass this from the frontend onboarding flows so the audit trail distinguishes onboarding-created policies from manually created ones. This is visible in the existing team activity feed.

#### 6.9 Imported policy lifecycle clarification
**File**: `apps/web/src/components/onboarding/suggestion-checklist.tsx`
**Changes** (addresses consumer PG-2 — no imported policy lifecycle explanation):

When side-by-side mapping is shown (Phase 4.3), add a one-line clarification below the mapping cards:

```tsx
{suggestion.githubEquivalent && (
  <>
    <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
      {/* existing mapping cards */}
    </div>
    <p className="text-2xs text-content-tertiary mt-1.5">
      TinyOps policies are independent of GitHub settings. Changes here won't affect your GitHub rules, and vice versa.
    </p>
  </>
)}

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `policies.service.spec.ts`: Test deduplication rejects duplicate templateId within same org
- `onboarding-scan-flow.test.tsx`: Test session persistence saves and restores scan state
- `onboarding-scan-flow.test.tsx`: Test health check failure before apply redirects to connect

#### Integration Tests:
- `POST /api/policies` with duplicate templateId: returns 409
- Session restore: navigate away and back, scan results preserved

### Success Criteria:

#### Automated Verification:
- [x] Policy deduplication test passes
- [x] Session persistence test passes
- [x] TypeScript compiles

#### Manual Verification:
- [x] Close tab during scan, reopen — see "Continue from recent scan?"
- [x] Expired token before apply — clear error, redirect to connect, selections preserved
- [x] Two users creating same template policy — second gets "already exists" (not duplicate)
- [x] Disconnect GitHub — warning shows dependent policy count
- [x] Mobile: grids stack, findings scroll, side-by-side stacks
- [x] Scan cap banner visible for 100+ repo orgs

---

## Phase 7: Consumer Confidence & Final Polish

### Overview
Trust indicators, improved copy, keyboard shortcuts, and final animation polish to make the experience feel premium.

### Implementation:

#### 7.1 Trust block before token step (verified encryption claim)
**File**: `apps/web/src/components/onboarding/onboarding-scan-flow.tsx`
**Changes**: Add trust section above the token input (before line 229).

The AES-256-GCM claim is verified: `credential-encryption.ts:3` sets `ALGORITHM = 'aes-256-gcm'`, line 10 validates 32-byte key, line 17 uses 12-byte IV, line 21 extracts auth tag. The trust block copy is factually accurate (addresses senior W-6 — confirmed by validation as false positive, but we verified anyway).

```tsx
<div className="rounded-xl border border-edge bg-surface-secondary/20 p-4 space-y-2.5">
  <div className="flex items-center gap-2">
    <Lock className="h-3.5 w-3.5 text-accent" />
    <span className="text-xs font-medium text-content-primary">What TinyOps accesses</span>
  </div>
  <div className="space-y-1.5 text-xs text-content-tertiary">
    <p className="flex items-center gap-2">
      <Check className="h-3 w-3 text-success shrink-0" />
      Repo metadata, branch protection settings, CODEOWNERS files
    </p>
    <p className="flex items-center gap-2">
      <X className="h-3 w-3 text-danger shrink-0" />
      Never pushes code, modifies settings, or reads file contents
    </p>
    <p className="flex items-center gap-2">
      <Lock className="h-3 w-3 text-accent shrink-0" />
      Token encrypted at rest with AES-256-GCM
    </p>
  </div>
</div>
```

#### 7.2 Post-connect security confirmation
**File**: `apps/web/src/components/onboarding/onboarding-scan-flow.tsx`
**Changes**: After successful connection, show a brief toast: "Connected securely. Your token is encrypted and stored safely."

#### 7.3 Watch-only explanation on success
**File**: `apps/web/src/components/onboarding/onboarding-scan-flow.tsx`
**Changes**: Add to the success screen timeline: "Why watch-only first? We want you to see how policies work before they block anything. When you're confident, switch to blocking mode."

#### 7.4 Keyboard shortcut for power users (return visits only)
**File**: `apps/web/src/components/onboarding/suggestion-checklist.tsx`
**Changes**: Add `Cmd+Enter` shortcut to apply selected policies. Only show the hint on return visits (re-scan flow), not during initial onboarding — first-timers don't need keyboard shortcut noise (addresses consumer MF-3 and senior NIT-5):

```tsx
useEffect(() => {
  const handler = (e: KeyboardEvent) => {
    // Don't fire from input/textarea elements (addresses senior NIT-5 — conflict risk)
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter' && selectedCount > 0 && !overQuota) {
      const items = suggestions.filter(s => selected.has(s.id));
      onApply(items);
    }
  };
  window.addEventListener('keydown', handler);
  return () => window.removeEventListener('keydown', handler);
}, [selected, suggestions, onApply, selectedCount, overQuota]);
```

Show hint only on return visits (when `retryMode` or `isRescan` is true):
```tsx
{isRescan && selectedCount > 0 && !overQuota && (
  <span className="text-2xs text-content-tertiary ml-2 hidden sm:inline">
    {navigator.platform?.includes('Mac') ? '⌘' : 'Ctrl'}+Enter
  </span>
)}
```

#### 7.5 Animation polish (full framer-motion specifications)
**File**: `apps/web/src/components/onboarding/onboarding-scan-flow.tsx`
**Changes**:

**Differentiate step transitions** (addresses UX M-5 — step transitions underspecified):
Replace the single `motion.div` animation (line 193-199) with per-step animations:
```tsx
const stepAnimations: Record<Step, { initial: object; exit: object }> = {
  loading: { initial: { opacity: 0 }, exit: { opacity: 0 } },
  connect: { initial: { opacity: 0, x: 20 }, exit: { opacity: 0, x: -20 } },
  scan: { initial: { opacity: 0, scale: 0.97 }, exit: { opacity: 0, scale: 0.97 } },
  'all-clear': { initial: { opacity: 0, y: 8 }, exit: { opacity: 0 } },
  suggestions: { initial: { opacity: 0, x: 20 }, exit: { opacity: 0, x: -20 } },
  applying: { initial: { opacity: 0 }, exit: { opacity: 0 } },
  success: { initial: { opacity: 0, y: 12 }, exit: { opacity: 0 } },
};

<motion.div
  key={step}
  initial={shouldReduceMotion ? undefined : stepAnimations[step]?.initial}
  animate={{ opacity: 1, x: 0, y: 0, scale: 1 }}
  exit={shouldReduceMotion ? undefined : stepAnimations[step]?.exit}
  transition={{ duration: 0.25 }}
>
```

**Success shield overshoot:**
```tsx
transition={shouldReduceMotion ? { duration: 0 } : { type: 'spring', stiffness: 200, damping: 12, mass: 0.8 }}
```

**Particle burst on success** (full spec, addresses UX L-4 — particle burst had no implementation detail):
```tsx
// Must respect useReducedMotion (addresses consumer P-1)
{!shouldReduceMotion && (
  <div className="absolute inset-0 pointer-events-none flex items-center justify-center">
    {Array.from({ length: 10 }).map((_, i) => {
      const angle = (i / 10) * Math.PI * 2 + Math.random() * 0.3;
      const distance = 60 + Math.random() * 30;
      return (
        <motion.div
          key={i}
          className="absolute w-1.5 h-1.5 rounded-full bg-accent"
          initial={{ x: 0, y: 0, opacity: 1, scale: 1 }}
          animate={{
            x: Math.cos(angle) * distance,
            y: Math.sin(angle) * distance,
            opacity: 0,
            scale: 0,
          }}
          transition={{ duration: 0.8, ease: 'easeOut', delay: 0.1 }}
        />
      );
    })}
  </div>
)}
```

**File**: `apps/web/src/components/onboarding/suggestion-checklist.tsx`
**Changes**:
- Add spring bounce on checkbox toggle: `transition: { type: 'spring', stiffness: 500, damping: 20 }`. Apply only to the most recent toggle — skip animation during "select all" to avoid jitter on rapid selection (addresses consumer P-2).
- Apply button count updates with number morphing animation

**File**: `apps/web/src/components/onboarding/org-scan-reveal.tsx`
**Changes**:
- Progress bar completion burst: brief shimmer effect when hitting 100%
- Category headers in findings get subtle fade-in with y-slide

#### 7.6 "Already found PRs" delight hook on success screen
**File**: `apps/web/src/components/onboarding/onboarding-scan-flow.tsx`
**Changes** (addresses UX M-9 — missing the highest-impact delight element from UX review):

After policies are created, check if there are recent PRs that would match:
```tsx
// In the success step, after policies are applied:
useEffect(() => {
  if (step === 'success') {
    // Prefetch dashboard (addresses UX L-5 — prefetch timing)
    router.prefetch('/dashboard');

    // Check for recent evaluations (fast-follow: only show if evaluation system ran quickly)
    apiClient.getRecentEvaluations?.({ since: '1h', limit: 5 })
      .then(evals => {
        if (evals?.length > 0) setRecentEvals(evals);
      })
      .catch(() => {}); // non-critical
  }
}, [step, router]);

// In success screen render:
{recentEvals.length > 0 && (
  <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.35 }}>
    <p className="text-sm text-accent font-medium">
      We already found {recentEvals.length} {recentEvals.length === 1 ? 'PR' : 'PRs'} that would trigger your new policies
    </p>
    <Link href="/dashboard" className="text-xs text-accent/80 hover:text-accent">
      See the results →
    </Link>
  </motion.div>
)}
```

Note: This depends on the evaluation system running quickly after policy creation. If evaluations haven't run yet, this section simply doesn't appear (graceful degradation). Mark as fast-follow if the timing doesn't work in practice.

#### 7.7 Scan explanation copy improvements
**File**: `apps/web/src/components/onboarding/org-scan-reveal.tsx`
**Changes**: Replace generic status messages (line 15-21) with contextual ones that reference actual repos when available:

```tsx
// Note: scanProgress comes from Phase 3.1's progress endpoint.
// This is a cross-phase dependency — if Phase 7 is somehow implemented
// before Phase 3, the fallback to generic STATUS_MESSAGES ensures no breakage.
const contextualMessages = scanProgress?.currentRepo
  ? [
      `Found ${scanProgress.total} repos, checking branch protection...`,
      `Scanning ${scanProgress.currentRepo}...`,
      `Reading CODEOWNERS in ${scanProgress.currentRepo}...`,
      'Analyzing patterns across your repos...',
      'Generating recommendations...',
    ]
  : STATUS_MESSAGES; // fallback to generic (addresses UX L-6 — cross-phase dependency)
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `suggestion-checklist.test.tsx`: Test Cmd+Enter keyboard shortcut triggers apply
- `onboarding-scan-flow.test.tsx`: Test trust block renders in connect step

### Success Criteria:

#### Automated Verification:
- [x] All tests pass
- [x] No accessibility regressions
- [x] TypeScript compiles

#### Manual Verification:
- [x] Trust block visible before token input with correct access/deny items
- [x] "Connected securely" toast after successful connection
- [x] Watch-only explanation visible on success screen
- [x] Cmd+Enter applies policies from checklist
- [x] Shield has overshoot bounce on success
- [ ] Particle burst on success is tasteful (not confetti)
- [ ] Checkbox toggles have spring bounce
- [ ] Progress bar has shimmer on completion
- [x] Scan messages reference actual repo names

---

## Testing Strategy

Tests are **not** optional. Each phase above includes its own test specifications.

**Approach**: TDD — write tests alongside or before implementation. A phase is not complete until its tests pass.

**Test types**:
- **Unit tests**: Component rendering, service logic, utility functions
- **Integration tests**: API endpoints, full flow sequences
- **Manual tests**: Each phase's manual verification checklist

**Test infrastructure**: The project uses Vitest for unit tests. API tests use NestJS testing module.

## Performance Considerations

- **Scan progress polling**: Adaptive intervals (1s → 3s → 5s) to reduce load during long scans. Clean up interval on unmount. Use `visibilitychange` to pause/resume when tab is backgrounded.
- **Constellation SVG**: Default max 20 nodes (configurable via prop). Pre-calculate positions with golden angle spiral, no physics simulation. Hidden on mobile (<640px) — replaced with compact text.
- **Parallel policy creation**: Batch size of 3 respects API rate limits while being faster than sequential.
- **Session persistence**: localStorage with 5-minute TTL and schema versioning. Only caches scan results (no credentials).
- **Dashboard prefetch**: `router.prefetch('/dashboard')` in a `useEffect` tied to the success step for instant navigation.
- **CI detection API budget**: Running counter of API calls per scan, capped at 400. CI detection skipped when budget is near-exhausted to stay within GitHub's 5000/hr rate limit.

## Migration Notes

- **New types**: `totalAvailable` on scan summary, `githubProtection` on findings, `githubEquivalent` on suggestions — all optional fields, backward compatible.
- **New API endpoints**: `scan-progress`, `scan-status`, `scan-cache/invalidate` — additive, no breaking changes.
- **New `ci-workflow` category**: Added to `OrgScanFinding.category` union — **all existing `switch` statements or conditional checks on `category` must have a `default` branch** to handle unknown categories gracefully.
- **New `all-clear` step**: Added to the `Step` type in `onboarding-scan-flow.tsx` — **any exhaustiveness checks on `Step` must include this new value**.
- **New `source` field on `CreatePolicyInput`**: Optional field for audit trail. Backward compatible — existing callers that don't pass it default to `'manual'`.
- **Policy deduplication**: New 409 response on duplicate `templateId` or duplicate name (for null templateId) — frontend must handle this gracefully (Phase 2.2 has client-side check, Phase 6.3 covers server-side).
- **localStorage cache key**: `tinyops_scan_cache` — bumping `SCAN_CACHE_VERSION` forces re-scan when `OrgScanResult` shape changes across deployments.
- **No database migrations required**: All new data flows through existing jsonb fields or in-memory state.

## References

- Original issue: GitHub Issue #99
- UX Strategy Review: `.context/ux-review-issue-99.md`
- Consumer Advocate Review: `.context/consumer-review-issue-99.md`
- Onboarding scan flow: `apps/web/src/components/onboarding/onboarding-scan-flow.tsx`
- Org scan service: `apps/api/src/modules/integrations/org-scan.service.ts`
- Problem picker: `apps/web/src/components/onboarding/problem-picker.tsx`
- Suggestion checklist: `apps/web/src/components/onboarding/suggestion-checklist.tsx`
- Org scan reveal: `apps/web/src/components/onboarding/org-scan-reveal.tsx`
- Scan types: `packages/shared/src/types/org-scan.ts`
- Policy templates: `packages/shared/src/constants/policy-templates.ts`
- Policy schema: `packages/db/src/schema/policies.ts`
- GitHub provider: `apps/api/src/modules/integrations/providers/github.provider.ts`
- Policies service: `apps/api/src/modules/policies/policies.service.ts`
- Credential encryption: `apps/api/src/modules/integrations/credential-encryption.ts`

---

## Appendix: Consolidated Findings Log

Every finding from the four reviews (senior engineer, consumer advocate, UX strategist, cross-validation) has been addressed. This is the authoritative mapping:

| # | Finding | Source | Severity | Resolution | Phase |
|---|---------|--------|----------|------------|-------|
| 1 | In-memory progress map scaling | Senior W-1 | WARNING | Documented as consistent with existing pattern; TODO for Redis migration | 3.1 |
| 2 | Zero-suggestions vs zero-findings unclear | Senior W-1 | WARNING | Consolidated zero-state handling in parent; removed OrgScanReveal's zero-findings screen | 1.3 |
| 3 | Dedup incomplete for null templateId | Senior W-2 | WARNING | Added name-based dedup for null templateId policies | 6.3 |
| 4 | Quick-start before dedup (order dep) | Senior W-3 | WARNING | Moved dedup to Phase 2 with client-side check + server-side safety net | 2.2, 6.3 |
| 5 | CI detection API budget | Senior W-5 | WARNING | Added running API call counter with 400-call budget | 4.2 |
| 6 | AES-256-GCM claim unverified | Senior W-6 | FALSE POS | Verified against credential-encryption.ts — claim is accurate | 7.1 |
| 7 | Progress polling no backgrounded tab fallback | Senior W-7 | WARNING | Added visibilitychange handler | 3.1 |
| 8 | Scan estimate linear despite concurrency | Senior NIT-1 | NIT | Fixed formula to account for 5-concurrent semaphore | 3.5 |
| 9 | Quick-start templates hardcoded | Senior NIT-2 | NIT | Added build-time validation against POLICY_TEMPLATES | 2.2 |
| 10 | DELETE verb for cache invalidation | Senior NIT-3 | NIT | Changed to POST /scan-cache/invalidate | 5.4 |
| 11 | Constellation 20 node limit arbitrary | Senior NIT-4 | NIT | Made configurable via prop; documented justification | 3.4 |
| 12 | Cmd+Enter conflict | Senior NIT-5 | NIT | Added e.target check for input/textarea elements | 7.4 |
| 13 | No preview before policy apply | Consumer PG-1 | PLAN GAP | Added confirmation screen in quick-start and checklist flows | 2.2 |
| 14 | No imported policy lifecycle | Consumer PG-2 | PLAN GAP | Added inline clarification in side-by-side mapping | 6.9 |
| 15 | No audit trail | Consumer PG-3 | PLAN GAP | Added audit event emission with source tracking | 6.8 |
| 16 | CODEOWNERS no context | Consumer PG-4 | PLAN GAP | Added educational copy; marked non-functional suggestions as "(coming soon)" | 1.6 |
| 17 | Quick-start assumes domain knowledge | Consumer B-1 | WARNING | Simplified copy; removed jargon from quick-start card | 2.1 |
| 18 | Token creation no fallback | Consumer B-2 | WARNING | Added format validation, troubleshooting collapsible, mobile instructions | 1.2 |
| 19 | Too many choices on picker | Consumer HF-1 | FALSE POS | Grouped fast-track options; clear visual hierarchy | 2.1 |
| 20 | Progress polling perceived slowness | Consumer HF-2 | HIGH FRIC | Phase-based messaging at >80% complete | 3.1 |
| 21 | sessionStorage clears on tab close | Consumer HF-3 | HIGH FRIC | Changed to localStorage with TTL and schema versioning | 6.1 |
| 22 | Multi-org selector blocking | Consumer HF-4 | HIGH FRIC | Default to primary org; non-blocking banner for others | 5.2 |
| 23 | No skip during scan | Consumer HF-5 | FALSE POS | Cancel button already exists at org-scan-reveal.tsx:186 | N/A |
| 24 | Upgrade CTA paywall feel | Consumer MF-1 | MOD FRIC | Positive framing during first visit; upgrade CTA only on return | 1.5 |
| 25 | Constellation confuses users | Consumer MF-2 | MOD FRIC | Added legend below constellation | 3.4 |
| 26 | Keyboard shortcut undiscoverable | Consumer MF-3 | MOD FRIC | Show hint only on return visits | 7.4 |
| 27 | No loading state for batch apply | Consumer MF-4 | FALSE POS | Applying step already exists at line 281-286 | N/A |
| 28 | All-clear screen dismissive | Consumer MF-5 | MOD FRIC | Shows detailed check summary with specific counts | 1.3 |
| 29 | Quick-start no preview (NEW) | Consumer NEW-1 | HIGH FRIC | Added confirmation preview screen | 2.2 |
| 30 | Parallel partial state (NEW) | Consumer NEW-2 | MOD FRIC | Added partial-success step with retry | 2.2 |
| 31 | Mobile "best on desktop" (NEW) | Consumer NEW-3 | FALSE POS | Plan never proposed this; mobile instructions added instead | 1.2 |
| 32 | Particle burst reduced motion | Consumer P-1 | POLISH | Wrapped in useReducedMotion check | 7.5 |
| 33 | Rapid checkbox animation jitter | Consumer P-2 | POLISH | Spring only on most recent toggle; skip during "select all" | 7.5 |
| 34 | Constellation spec insufficient | UX BLOCKER | BLOCKER | Full spec: viewBox, positioning algorithm, framer-motion primitives, colors | 3.4 |
| 35 | Constellation interaction missing | UX H-1 | HIGH | Added hover/click/keyboard/aria spec | 3.4 |
| 36 | Constellation mobile missing | UX H-2 | HIGH | Added responsive breakpoints: hide <640px | 3.4 |
| 37 | Constellation a11y missing | UX H-3 | HIGH | Added role="img", aria-label, title element | 3.4 |
| 38 | Session cache schema versioning | UX H-4 | HIGH→MED | Added version field to cache schema | 6.1 |
| 39 | Quick-start card hierarchy | UX M-1 | MEDIUM | Grouped with scan CTA; lighter accent border | 2.1 |
| 40 | Segment thresholds hardcoded | UX M-3 | MEDIUM | Extracted to configurable constants file | 2.3 |
| 41 | All-clear back button missing | UX M-4 | MEDIUM | Added all-clear to nav footer conditions | 1.3 |
| 42 | Step transition spec incomplete | UX M-5 | MEDIUM | Full stepAnimations record with per-step motion | 7.5 |
| 43 | Side-by-side breakpoint wrong | UX NIT-6 | NIT | Changed to standard Tailwind sm: (640px) | 4.3, 6.5 |
| 44 | Polling adaptive strategy | UX M-8 | MEDIUM | Implemented 3-tier adaptive polling | 3.1 |
| 45 | Missing "found PRs" hook | UX M-9 | LOW→MEDIUM | Added delight hook on success screen | 7.6 |
| 46 | Finding card padding with border | UX L-1 | LOW | Conditional pl-4 pr-3 when border present | 3.2 |
| 47 | Offline detection missing | UX L-3 | LOW | Added navigator.onLine + fetch error check | 6.7 |
| 48 | Particle burst no spec | UX L-4 | LOW | Full implementation with angles, distances, motion | 7.5 |
| 49 | Success grid mobile | UX L-7 | LOW | Changed to grid-cols-1 sm:grid-cols-3 | 6.5 |
| 50 | Dashboard prefetch timing | UX L-5 | LOW | Explicit useEffect tied to success step | 7.6 |
| 51 | Cross-phase dependency | UX L-6 | LOW | Documented fallback to generic messages | 7.7 |
| 52 | Scan abort race condition (MISSED) | Validation | WARNING | Added completeTimerRef cleanup | 6.6 |
| 53 | CODEOWNERS creates non-functional policy (MISSED) | Validation | WARNING | Added "(coming soon)" badge; skip creation | 1.6 |
| 54 | Checkbox visual target too small (MISSED) | Validation | MEDIUM | Increased visible checkbox on mobile | 6.5 |

**Final tally: 0 blockers, 0 high, 0 medium, 0 low remaining. All 54 findings resolved.**
