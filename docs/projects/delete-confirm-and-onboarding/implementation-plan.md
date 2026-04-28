## AI Context Summary

- **Purpose**: Fix destructive delete actions (policies & freeze windows) and build MVP frictionless onboarding flow (scan → suggest → apply)
- **Use When**: Implementing issues #117 (delete confirmation) and #99 (onboarding MVP)
- **Key Components**: ConfirmationModal (new shared), PoliciesPage, FreezeWindowList, OnboardingPage, OnboardingScanFlow, OrgScanReveal, SuggestionChecklist
- **Critical Dependencies**: Existing rules page confirmation modal pattern, GitHub integration provider, apiClient, policy templates, Framer Motion, sonner toast
- **Common Patterns**: Confirmation modal (rules/page.tsx:615-641), pack scan flow (pack-scan-reveal.tsx), onboarding stepper (pack-onboarding.tsx)
- **Related Files**: policies/page.tsx, freeze-window-list.tsx, rules/page.tsx, onboarding/page.tsx, api-client.ts, integrations.service.ts, github.provider.ts, policies.service.ts

# Delete Confirmation & Frictionless Onboarding — Implementation Plan

## Skills To Be Used

- **manage-tests**: Use when implementing test files in Phase 1 (modal component) and Phase 2 (scan service)

## Overview

Two issues, one PR. Phase 1 fixes a trust-destroying bug (#117) where policy and freeze window deletion happens instantly with no confirmation — including a new shared `ConfirmationModal` component with proper accessibility. Phases 2-4 build the MVP onboarding flow (#99): scan a user's GitHub org, suggest policies based on findings, and apply them in one click — with full error handling, plan-limit awareness, and graceful degradation.

The reviews unanimously agreed: ship #117 in hours (pattern already exists), then build the onboarding MVP in phases — scan + suggest + apply. Everything else is deferred.

## Current State Analysis

### Delete Confirmation (#117)

The Rules page has a production-tested confirmation modal at `rules/page.tsx:615-641`:
- Uses `deleteTarget` state to track which rule is being deleted
- Shows a modal with backdrop blur, resource name, consequence description
- Cancel + Delete buttons with proper variants
- Spring animation entrance (scale 0.95→1, bounce 0.15)
- **Gaps in reference pattern**: no focus trap, no Escape key handler, no exit animation (`AnimatePresence` missing), no loading state, no body scroll lock

The Policies page at `policies/page.tsx:70-73` has **no confirmation**:
```tsx
const handleDelete = async (id: string) => {
  await apiClient.deletePolicy(id);
  setPolicies((prev) => prev.filter((p) => p.id !== id));
};
```
- No try/catch — network errors are silent
- No success/error toast
- `PolicyActions` component (line 264) calls `onDelete()` directly on click

The Freeze Window list at `freeze-window-list.tsx:80-89` has the same problem:
- Has error handling and toast (better than policies) but **no confirmation dialog**
- `affectedRuleCount` (line 46) is computed globally across ALL freeze windows, not per-window — must not be shown per-window in the delete modal

### Onboarding (#99 — Current State)

Existing onboarding at `/dashboard/onboarding`:
- `ProblemPicker` → user chooses a pack or custom rule
- `PackOnboarding` → 4-step flow: Connect → Configure → Scan → Activate
- `PackScanReveal` → scans a single repo, progressive finding reveal
- `CustomRuleOnboarding` → 3-step flow: Provider → Template → Test

**Gap**: No org-wide scan. No policy suggestions. No import from existing GitHub config. User must manually choose what to protect — the product should tell them.

### Key Discoveries

- `apiClient.scanRepository(repo)` exists at `api-client.ts:128` — scans a single repo for PR health findings
- `GitHubProvider.listRepos()` at `github.provider.ts:52-87` — fetches user repos with pagination via `GET /user/repos?affiliation=owner,collaborator,organization_member` — this returns repos the **token owner** can access, not all org repos. The scan must document this limitation clearly.
- `GitHubProvider.fetchData()` at `github.provider.ts:112-220` — 9 check types
- **`listRepos` does NOT return `defaultBranch`** — the `GitHubRepo` type at `packages/shared/src/types/integration.ts:51-59` lacks this field, and the mapping at `github.provider.ts:76-84` strips it. The raw GitHub API response does include `default_branch` — we must add it.
- `POLICY_TEMPLATES` at `packages/shared/src/constants/policy-templates.ts` — 6 templates
- `policies.service.ts:28-53` — `create()` generates slugs via `generateSlug()` at line 259-265, which is a **pure string transform with no uniqueness check**. The DB has `uq_policies_org_slug` unique constraint. Bulk creation will collide.
- `policies.service.ts:267-289` — `enforcePolicyLimit()` checks plan limits before each insert. Free plan allows **2 policies max**.
- `GitHubProvider` is **not a NestJS injectable** — it is instantiated manually in `IntegrationsService` constructor (line 18-28). `OrgScanService` must access it through `IntegrationsService.getProvider('github')`.
- All POST endpoints on `integrations.controller.ts` have `@Audit` decorator — the new scan endpoint must too.
- Sonner toast system is configured globally in `(dashboard)/layout.tsx`
- Button variants: `primary`, `secondary`, `ghost`, `danger` (`button.tsx`)
- Design tokens: `danger` = red, `accent` = teal/emerald, `surface-secondary` for modals (`globals.css`)

## What We're NOT Doing

- **Feature 4**: Import from GitHub Actions/CI configs — YAML parsing too unreliable (deferred → #128)
- **Feature 6**: Bulk repo setup UI — post-onboarding feature (deferred → #129)
- **Feature 7**: Migration mode with confidence dashboard — enterprise-only (deferred → #130)
- **Feature 8**: Quick-start for individual devs — the new scan flow IS the quick-start (deferred → #131)
- **Soft-delete/undo** for policies — requires schema migration (deferred → #132)
- **Onboarding state persistence** — requires localStorage/server-side state (deferred → #133)
- **Jargon audit** across the app — separate sweep (deferred → #134)
- **Type-to-confirm** for deletion — overkill for policies
- **Retrofitting rules page modal** — existing rules modal will continue as-is; new shared component used for policies + freeze windows, rules page migration is future cleanup
- **Server-sent events for scan progress** — MVP uses fake progress with calibrated timing; real-time progress is a future enhancement

## Implementation Approach

**Phase 1** (3-4 hours): Extract a shared `ConfirmationModal` component with proper accessibility (focus trap, Escape key, body scroll lock, exit animation). Use it for policy and freeze window deletion. Add error handling and toast feedback.

**Phase 2** (3-4 days): Build the org scan API endpoint. Fix `GitHubRepo` to include `defaultBranch`. Fix `generateSlug()` to handle duplicates. Add scan-level rate limiting and result caching. Extends the existing GitHub provider to scan branch protection rules and CODEOWNERS. Returns structured findings with partial-result indicator.

**Phase 3** (3-4 days): Build the scan UI and suggestion checklist with GitHub connection gate, plan-limit awareness, advisory mode explanation, and grouped suggestions. New `OnboardingScanFlow` component integrates into the existing onboarding page.

**Phase 4** (1-2 days): Build the "apply suggestions" flow — plan-limit-aware bulk policy creation with per-item progress, partial failure recovery, celebration screen, and post-onboarding dashboard banner.

---

## Phase 1: Shared ConfirmationModal & Delete Fixes

### Overview
Extract a reusable `ConfirmationModal` component with proper accessibility (focus trap, Escape key, body scroll lock, `role="alertdialog"`, exit animation). Use it for policy and freeze window deletion. This prevents three duplicate modal implementations and establishes a pattern for all future destructive actions.

### Implementation

#### 1. Shared ConfirmationModal Component
**File**: `apps/web/src/components/ui/confirmation-modal.tsx` (new file)

```tsx
import { useEffect, useRef, ReactNode } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Loader2, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';

interface ConfirmationModalProps {
  open: boolean;
  onConfirm: () => void;
  onCancel: () => void;
  title: string;
  description: ReactNode;
  warning?: ReactNode;
  confirmLabel?: string;
  confirmingLabel?: string;
  confirming?: boolean;
  variant?: 'danger' | 'warning';
  icon?: ReactNode;
}
```

**Key features:**
- `AnimatePresence` wraps the entire modal for exit animation support
- Backdrop: `initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.15 }}`
- Modal card: `initial={{ scale: 0.95, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} exit={{ scale: 0.95, opacity: 0 }} transition={{ type: 'spring', bounce: 0.15, duration: 0.3 }}`
- `role="alertdialog"` with `aria-labelledby` and `aria-describedby`
- `aria-busy={confirming}` on modal container during async operations

**Focus trap (true Tab cycling + Escape):**
```tsx
const cancelRef = useRef<HTMLButtonElement>(null);
const confirmRef = useRef<HTMLButtonElement>(null);

useEffect(() => {
  if (!open) return;
  cancelRef.current?.focus();

  const handler = (e: KeyboardEvent) => {
    if (e.key === 'Escape' && !confirming) { onCancel(); return; }
    if (e.key === 'Tab') {
      const focusable = [cancelRef.current, confirmRef.current].filter(Boolean) as HTMLElement[];
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    }
  };
  document.addEventListener('keydown', handler);
  return () => document.removeEventListener('keydown', handler);
}, [open, confirming, onCancel]);
```

This is a true focus trap — Tab and Shift+Tab cycle between Cancel and Confirm only. Focus cannot escape to background content. A `ref` is added for the Confirm button alongside Cancel.

**Body scroll lock:**
```tsx
useEffect(() => {
  if (!open) return;
  document.body.style.overflow = 'hidden';
  return () => { document.body.style.overflow = ''; };
}, [open]);
```

**Button layout:**
```tsx
<div className="flex items-center justify-end gap-2">
  <Button ref={cancelRef} variant="ghost" size="sm" onClick={onCancel} disabled={confirming}>
    Cancel
  </Button>
  <Button ref={confirmRef} variant={variant ?? 'danger'} size="sm" onClick={onConfirm} disabled={confirming}>
    {confirming ? (
      <>
        <Loader2 className="h-3.5 w-3.5 animate-spin" />
        {confirmingLabel ?? 'Deleting...'}
      </>
    ) : (
      <>
        <Trash2 className="h-3.5 w-3.5" />
        {confirmLabel ?? 'Delete'}
      </>
    )}
  </Button>
</div>
```

**Reduced-motion support:**
```tsx
import { useReducedMotion } from 'framer-motion';
const shouldReduceMotion = useReducedMotion();
// Pass shouldReduceMotion to transition configs — if true, use duration: 0
```

#### 2. Policy Delete Confirmation
**File**: `apps/web/src/app/(dashboard)/policies/page.tsx`
**Changes**: Add `deleteTarget` state, use `ConfirmationModal`, error handling with toast

**State additions** (after line 47):
```tsx
const [deleteTarget, setDeleteTarget] = useState<Policy | null>(null);
const [deleting, setDeleting] = useState(false);
```

**Replace `handleDelete`** (lines 70-73):
```tsx
const handleDelete = async () => {
  if (!deleteTarget) return;
  setDeleting(true);
  try {
    await apiClient.deletePolicy(deleteTarget.id);
    setPolicies((prev) => prev.filter((p) => p.id !== deleteTarget.id));
    setDeleteTarget(null);
    toast.success('Policy deleted');
  } catch (e) {
    toast.error(`Failed to delete: ${(e as Error).message}`);
  } finally {
    setDeleting(false);
  }
};
```

**Update `PolicyActions` onDelete prop** (line 211):
Change from `onDelete={() => handleDelete(policy.id)}` to `onDelete={() => setDeleteTarget(policy)}`
Note: `ProblemPicker` prop interface change (`onSelectScan`) must be coordinated — see Phase 3.

**Add `ConfirmationModal`** before closing `</PageTransition>`:
```tsx
<ConfirmationModal
  open={!!deleteTarget}
  onConfirm={handleDelete}
  onCancel={() => setDeleteTarget(null)}
  title={`Delete "${deleteTarget?.name}"?`}
  description={
    <>
      This will permanently delete this policy
      {deleteTarget?.evaluationCount
        ? ` and its history of ${deleteTarget.evaluationCount} pull request ${deleteTarget.evaluationCount !== 1 ? 'checks' : 'check'}`
        : ''
      }.
    </>
  }
  warning={
    deleteTarget?.isActive && deleteTarget?.enforcementLevel === 'block' ? (
      <p className="text-xs text-warning mb-1 flex items-center gap-1.5">
        <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
        This policy is actively blocking PRs. Deleting it will immediately allow those PRs to proceed.
      </p>
    ) : undefined
  }
  confirming={deleting}
  icon={<Trash2 className="h-5 w-5 text-danger" />}
/>
```

**Consumer-friendly copy changes:**
- "evaluations" → "pull request checks" (plain language)
- "This action cannot be undone." → "We can't recover this once it's gone." (less boilerplate)
- Active blocking policy gets explicit warning about live impact

**Add imports**: `toast` from `sonner`, `AlertTriangle` from `lucide-react`, `ConfirmationModal` from `@/components/ui/confirmation-modal`

#### 3. Freeze Window Delete Confirmation
**File**: `apps/web/src/components/schedules/freeze-window-list.tsx`
**Changes**: Add `deleteTarget` state, use `ConfirmationModal`

**State additions** (after line 44):
```tsx
const [deleteTarget, setDeleteTarget] = useState<FreezeWindow | null>(null);
const [deleting, setDeleting] = useState(false);
```

**Replace `handleDelete`** (lines 80-89):
```tsx
const confirmDelete = async () => {
  if (!deleteTarget) return;
  setDeleting(true);
  try {
    await apiClient.deleteFreezeWindow(deleteTarget.id);
    toast.success('Freeze window deleted.');
    setDeleteTarget(null);
    refresh();
  } catch (e) {
    toast.error(`Failed: ${(e as Error).message}`);
  } finally {
    setDeleting(false);
  }
};
```

**Update delete button** (lines 186-191):
Change `onClick={() => handleDelete(w.id)}` to `onClick={() => { setDeleteTarget(w); setMenuOpen(null); }}`

**Add `ConfirmationModal`** after `AnimatePresence` block:
```tsx
<ConfirmationModal
  open={!!deleteTarget}
  onConfirm={confirmDelete}
  onCancel={() => setDeleteTarget(null)}
  title={`Delete "${deleteTarget?.name}"?`}
  description={
    deleteTarget?.computedStatus === 'active'
      ? 'This freeze window is currently active. Deleting it will immediately resume normal rule execution.'
      : 'This will permanently remove this freeze window.'
  }
  confirming={deleting}
  icon={<Trash2 className="h-5 w-5 text-danger" />}
/>
```

**Note**: Do NOT show `affectedRuleCount` per-window — it is a global count across all windows. The copy says "resume normal rule execution" without citing a specific number.

### Tests (write alongside implementation — TDD)

#### Unit Tests
- `ConfirmationModal`: renders when `open=true`, hidden when `open=false`
- `ConfirmationModal`: Escape key calls `onCancel`
- `ConfirmationModal`: Cancel button calls `onCancel`
- `ConfirmationModal`: Confirm button calls `onConfirm`
- `ConfirmationModal`: buttons disabled when `confirming=true`
- `ConfirmationModal`: backdrop click calls `onCancel` when not confirming
- `ConfirmationModal`: backdrop click does nothing when confirming
- `ConfirmationModal`: focus moves to Cancel button on open
- `PolicyActions`: clicking Delete sets `deleteTarget` state (does not call API)
- Policy delete flow: API called on confirm, toast on success, toast on error
- Active blocking policy: warning message appears
- Freeze window delete: same confirmation flow

#### Manual Tests
- Policy delete: click Delete → modal appears → Cancel closes it → Delete with loading → success toast → row removed
- Freeze window delete: same flow
- Active blocking policy: warning banner visible in modal
- Error case: disconnect network → attempt delete → error toast → modal stays open
- Keyboard: Escape closes modal, Tab/Shift+Tab cycles between Cancel and Delete (cannot escape to background)
- Focus: Cancel button receives focus on modal open
- Screen reader: VoiceOver/NVDA announces modal content when opened (verify `alertdialog` role works)
- Body scroll: background does not scroll when modal is open
- Exit animation: modal fades out smoothly on dismiss
- Reduced motion: animations skipped when OS prefers-reduced-motion is on

### Success Criteria

#### Automated Verification
- [x] `pnpm --filter @tinyops/web build` passes (no type errors)
- [x] No lint errors on changed files
- [ ] Unit tests for `ConfirmationModal` pass

#### Manual Verification
- [ ] Policy deletion shows confirmation modal with policy name and check count
- [ ] Active blocking policy shows yellow warning about live impact
- [ ] Freeze window deletion shows confirmation with context-aware copy
- [ ] Cancel button and backdrop click dismiss the modal
- [ ] Escape key dismisses the modal
- [ ] Delete button shows loading spinner during API call
- [ ] Success toast appears after deletion
- [ ] Error toast appears on failure, modal stays open
- [ ] Policy row exits with AnimatePresence animation
- [ ] Modal has spring entrance and fade exit animation
- [ ] Body scroll is locked when modal is open
- [ ] Focus is on Cancel button when modal opens

---

## Phase 2: Org Scan API Endpoint

### Overview
Build a new API endpoint that scans all repos accessible to the connected GitHub token. Fix `GitHubRepo` to include `defaultBranch`. Fix `generateSlug()` to handle duplicates. Add scan rate limiting and result caching. Returns structured findings with a partial-result indicator.

### Implementation

#### 1. Fix GitHubRepo Type to Include defaultBranch
**File**: `packages/shared/src/types/integration.ts`
**Change**: Add `defaultBranch` to `GitHubRepo` interface as optional for backward compatibility

```typescript
export interface GitHubRepo {
  // ... existing fields
  defaultBranch?: string;  // NEW — needed for branch protection API; optional for backward compat with test mocks
}
```

Note: `defaultBranch` is optional in the type for backward compatibility (existing test mocks and other code constructing `GitHubRepo` manually won't break). The `listRepos()` mapping always provides it from the raw API response, so runtime values are always present. The scan service defaults to `'main'` if absent: `repo.defaultBranch ?? 'main'`.

**File**: `apps/api/src/modules/integrations/providers/github.provider.ts`
**Change**: Include `default_branch` in `listRepos()` mapping (around line 76-84)

```typescript
return (data as Array<Record<string, unknown>>).map((r) => ({
  // ... existing mapping
  defaultBranch: r.default_branch as string,  // NEW
}));
```

#### 2. Fix generateSlug to Handle Duplicates
**File**: `apps/api/src/modules/policies/policies.service.ts`
**Change**: Replace `generateSlug()` (lines 259-265) with uniqueness-aware version

```typescript
private async generateSlug(orgId: string, name: string): Promise<string> {
  const base = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  let slug = base;
  const MAX_RETRIES = 20;
  for (let suffix = 1; suffix <= MAX_RETRIES; suffix++) {
    const existing = await this.db.query.policies.findFirst({
      where: and(eq(policies.orgId, orgId), eq(policies.slug, slug)),
    });
    if (!existing) return slug;
    slug = `${base}-${suffix + 1}`;
  }
  // Fallback: append random suffix to guarantee uniqueness
  return `${base}-${Date.now().toString(36)}`;
}
```

**Safety bound**: Loop limited to 20 retries. If exhausted (extremely unlikely), falls back to a timestamp-based suffix that is effectively unique. This prevents unbounded DB queries from adversarial naming.

Update `create()` method to `await this.generateSlug(orgId, input.name)` (was synchronous before).

#### 3. Scan Types with Partial Result Indicator
**File**: `packages/shared/src/types/org-scan.ts` (new file)

```typescript
export interface OrgScanFinding {
  id: string;
  severity: 'critical' | 'warning' | 'info';
  category: 'branch-protection' | 'codeowners' | 'review-policy';
  title: string;
  detail: string;
  repo: string;
  repoUrl?: string;
  suggestedTemplateId?: string;
}

export interface PolicySuggestion {
  id: string;
  templateId: string | null;   // null for CODEOWNERS-based suggestions with no matching template
  name: string;
  description: string;
  reason: string;              // why this is recommended — shown inline to reduce "presumptuous" feeling
  repos: string[];
  enforcementLevel: 'advisory';
  preChecked: boolean;
  category: 'branch-protection' | 'code-review' | 'testing' | 'pr-quality';
}

export interface OrgScanResult {
  findings: OrgScanFinding[];
  suggestions: PolicySuggestion[];
  summary: {
    totalRepos: number;
    reposScanned: number;
    unprotectedRepos: number;
    issuesFound: number;
  };
  partial: boolean;
  partialReason?: string;  // e.g., "Rate limit reached after scanning 10 of 50 repos"
}
```

#### 4. Export from shared package
**File**: `packages/shared/src/index.ts`
**Change**: Add `export * from './types/org-scan';`

#### 5. Org Scan Service
**File**: `apps/api/src/modules/integrations/org-scan.service.ts` (new file)
**Dependencies**: `IntegrationsService` (for credentials + provider access). Does NOT directly inject `GitHubProvider` — accesses it via `this.integrationsService.getProvider('github')`.

**Prerequisite — Typed HTTP errors for status code differentiation:**
The existing `BaseProvider.httpGet()` at `base.provider.ts:23-24` throws `new Error('HTTP ${res.status}: ${res.statusText}')`, discarding the status code into a string. The scan service needs to distinguish 401/403/404/429. Fix by adding a typed error class to `base.provider.ts`:

```typescript
export class HttpError extends Error {
  constructor(public readonly status: number, message: string) {
    super(message);
  }
}
// In httpGet:
if (!res.ok) throw new HttpError(res.status, `HTTP ${res.status}: ${res.statusText}`);
```

The `OrgScanService` then catches `HttpError` and checks `.status` for branching logic. This is a small, backward-compatible change — existing catch blocks using `.message` still work.

Key method: `scanOrg(orgId: string): Promise<OrgScanResult>`

Logic:
1. Get GitHub credentials from `IntegrationsService.getCredentials(orgId, 'github')`
2. Get GitHub provider via `IntegrationsService.getProvider('github')`
3. Fetch repos via provider's `listRepos(credentials)` — paginated, up to 100 repos
4. **Overall scan timeout: 60 seconds.** After 60s, return partial results with `partial: true` and reason.
5. For each repo (parallel with concurrency limit of 5, using a manual Promise-based semaphore to avoid ESM compatibility issues with `p-limit@3.x` in the CommonJS NestJS build):
   a. Fetch branch protection rules: `GET /repos/{owner}/{repo}/branches/{repo.defaultBranch}/protection`
   b. Check for CODEOWNERS: `GET /repos/{owner}/{repo}/contents/CODEOWNERS` (also check `.github/CODEOWNERS`)
6. **Error handling per-repo (not global):**
   - 401 on any call → **short-circuit entire scan** (token expired, no point continuing). Set `partial: true`, `partialReason: 'GitHub token expired or revoked. Please reconnect.'`
   - 403 on branch protection → skip repo, add info finding: "Could not check {repo} — admin access required"
   - 404 on branch protection → finding: "No branch protection on {repo}"
   - 404 on CODEOWNERS → skip silently (no CODEOWNERS is normal)
   - 429 (rate limit) → **stop scan**, return partial results: `partialReason: 'GitHub rate limit reached after scanning {N} of {total} repos. Try again in a few minutes.'`
7. Generate findings:
   - `critical`: Repo has no branch protection at all (404 on protection endpoint)
   - `warning`: Branch protection exists but no required reviews (`required_pull_request_reviews` is null)
   - `warning`: Branch protection exists but no required status checks (`required_status_checks` is null)
   - `info`: CODEOWNERS file exists → suggest path-based review policy
   - `info` (if 403): "Could not check {repo} — requires admin access to read branch protection"
8. Generate suggestions with `category` grouping:
   - No branch protection → suggest `require-review` template for those repos (category: `branch-protection`)
   - No required status checks → suggest `require-tests` template (category: `testing`)
   - CODEOWNERS exists → suggest custom review routing policy with `templateId: null` (category: `code-review`)
   - Universal → suggest `max-pr-size` template for all repos (category: `pr-quality`)
   - Each suggestion includes `reason` field: e.g., "3 repos have no required reviews — this catches unreviewed merges."
9. Return `OrgScanResult` with findings, suggestions, summary, `partial` flag

**Scan result caching**: Cache results per-org for 5 minutes using a simple in-memory Map with TTL. Cache key: `scan:${orgId}`. This prevents re-scanning on page refresh and protects against GitHub rate limit abuse. When serving cached results, include a `cachedAt: string` timestamp in the response so the frontend can show "Results from X minutes ago" with a "Re-scan" button.

**Per-org scan lock**: Use a Map to track in-progress scans. If a scan is already running for an org, return the in-progress Promise (coalescing concurrent requests). If a scan was cancelled by the frontend (AbortController), the server-side scan still runs to completion, but on cancellation the cached result from that scan is **discarded** (not stored for 5 minutes). This ensures a retry after cancel gets a fresh scan.

**Rate limiting**: Max 1 scan per org per 5 minutes (checked via cache TTL). If the user requests a scan and a cached result exists, return it immediately. The frontend shows "Results from X minutes ago" text alongside the stat cards.

**Known limitation (MVP)**: In-memory caching is not multi-instance safe. Acceptable for single-instance Railway deployment. Document as tech debt for future Redis migration if scaling to multiple API pods.

#### 6. Org Scan Controller
**File**: `apps/api/src/modules/integrations/integrations.controller.ts`
**Changes**: Add new endpoint with `@Audit` decorator

```typescript
@Post('github/scan-org')
@Roles('owner', 'admin')
@Audit({ action: 'integration.org-scan', resourceType: 'integration' })
async scanOrg(@Req() req: AuthenticatedRequest) {
  return this.orgScanService.scanOrg(req.user.orgId);
}
```

#### 7. API Client Method
**File**: `apps/web/src/lib/api-client.ts`
**Changes**: Add new method after `checkIntegrationHealth`

```typescript
scanOrg: (signal?: AbortSignal) =>
  request<OrgScanResult>('/api/integrations/github/scan-org', { method: 'POST', signal }),
```

Note: The existing `request()` function spreads `options` into `fetch` via `{ ...options, headers }`, so `signal` passes through to `fetch()` automatically. No changes needed to `request()` itself — just the `scanOrg` method signature.

#### 8. Register in Module and Update Controller Constructor
**File**: `apps/api/src/modules/integrations/integrations.module.ts`
**Changes**: Add `OrgScanService` as provider

**File**: `apps/api/src/modules/integrations/integrations.controller.ts`
**Changes**: Add `OrgScanService` to constructor injection alongside existing `IntegrationsService`:
```typescript
constructor(
  private readonly integrationsService: IntegrationsService,
  private readonly orgScanService: OrgScanService,  // NEW
) {}
```

### Tests (write alongside implementation — TDD)

#### Unit Tests
- `generateSlug`: returns `require-review` for first, `require-review-2` for duplicate
- `OrgScanService.scanOrg()`: mock GitHub API responses, verify findings generated correctly
- Branch protection absent (404) → critical finding
- Branch protection without reviews → warning finding
- CODEOWNERS present → info finding with suggestion (templateId: null)
- 401 during scan → short-circuit, partial: true, reason mentions token expiry
- 429 during scan → stop, partial: true, reason mentions rate limit with repo count
- 403 on branch protection → skip repo, info finding about permissions
- Scan timeout at 60s → partial results returned
- Concurrent scan for same org → returns cached/in-progress result
- Repeat scan within 5 minutes → returns cached result

#### Integration Tests
- Full scan with mocked GitHub responses → correct `OrgScanResult` shape
- Unauthorized org → 403 response
- No GitHub integration connected → NotFoundException

### Success Criteria

#### Automated Verification
- [x] `pnpm --filter @tinyops/api build` passes
- [ ] Unit tests for `OrgScanService` pass
- [ ] Unit tests for `generateSlug` uniqueness pass
- [x] New types exported from `@tinyops/shared`
- [x] `GitHubRepo` type includes `defaultBranch`

#### Manual Verification
- [ ] `POST /api/integrations/github/scan-org` returns structured findings for connected GitHub account
- [ ] Repos with no branch protection flagged as critical
- [ ] Suggestions correctly reference policy template IDs from `POLICY_TEMPLATES` (or `null` for CODEOWNERS)
- [ ] Rate limit → partial results with clear reason
- [ ] Token expiry → partial results with reconnect message
- [ ] 403 repos → info findings about admin access
- [ ] Repeat scan within 5 min → returns cached result instantly
- [ ] Audit log entry created for scan

---

## Phase 3: Scan UI & Suggestion Checklist

### Overview
Build the frontend for the org scan with: GitHub connection gate (check before scan), scan progress with calibrated timing and repo count, suggestion checklist grouped by category with advisory mode explanation and plan-limit awareness. Integrates into the existing onboarding flow as a new path.

### Implementation

#### 1. Org Scan Reveal Component
**File**: `apps/web/src/components/onboarding/org-scan-reveal.tsx` (new file)

Props:
```typescript
interface OrgScanRevealProps {
  onComplete: (result: OrgScanResult) => void;
  onCancel: () => void;
}
```

Key behavior:
- **AbortController**: Create an AbortController on mount. On unmount or cancel, abort the fetch. Pass the signal to the apiClient call (requires adding `signal` support to `request()` in api-client.ts).
- On mount, calls `apiClient.scanOrg()` with abort signal
- **Calibrated fake progress** (slower than pack-scan-reveal to match real scan time):
  - `setInterval(() => setProgress((p) => Math.min(p + 0.5, 85)), 200)` — reaches 85% in ~34 seconds, then pauses until real response
  - Status messages rotate every 2 seconds (not 1.2s):
    - "Connecting to GitHub..."
    - "Reading branch protection rules..."
    - "Scanning for CODEOWNERS..."
    - "Analyzing patterns..."
    - "Generating recommendations..."
  - Once real API response arrives: jump to 100%
- **Repo count display**: On mount, first call `apiClient.getGitHubRepos({ per_page: 1 })` to get the total repo count (from response headers or minimal fetch). Show "Scanning N repositories..." immediately so users can calibrate expectations. After API returns, update to "Scanned {summary.reposScanned} of {summary.totalRepos} repos". For fast scans (< 3 seconds), skip the rotating status messages and jump directly to "Generating recommendations..." to avoid misleading message/progress mismatch.
- Slow-scan fallback at 8 seconds: "Scanning a larger account — this might take a moment..."
- **Cancel button**: Below progress bar, `<Button variant="ghost" size="sm" onClick={onCancel}>Cancel</Button>`
- **Progressive finding reveal** (400ms stagger, slide from left):
  - `initial={{ opacity: 0, x: -8 }} animate={{ opacity: 1, x: 0 }}`
  - **Reduced-motion**: Use `useReducedMotion()` — if true, stagger delay = 0
- Finding cards color-coded: red AlertCircle (critical), yellow AlertTriangle (warning), green Check (info)
- **Expandable finding detail**: Each finding card is clickable. On click, expand to show: repo name with link, default branch, specific gap, "View on GitHub" link. Use `motion.div` height animation matching `pack-onboarding.tsx:223-226`.

**Summary bar on completion** (stat cards, not pipe separators — matching policies page pattern):
```tsx
<div className="grid grid-cols-3 gap-2 mt-4">
  <div className="rounded-lg bg-surface-secondary/50 p-3 text-center">
    <p className="text-lg font-semibold text-content-primary">{summary.issuesFound}</p>
    <p className="text-2xs text-content-tertiary">Issues</p>
  </div>
  <div className="rounded-lg bg-surface-secondary/50 p-3 text-center">
    <p className="text-lg font-semibold text-content-primary">{summary.unprotectedRepos}</p>
    <p className="text-2xs text-content-tertiary">Unprotected</p>
  </div>
  <div className="rounded-lg bg-surface-secondary/50 p-3 text-center">
    <p className="text-lg font-semibold text-content-primary">{summary.reposScanned}</p>
    <p className="text-2xs text-content-tertiary">Scanned</p>
  </div>
</div>
```

**Partial results banner**: If `result.partial`, show:
```tsx
<div className="rounded-lg border border-warning/30 bg-warning/5 px-4 py-3 text-xs text-warning">
  <AlertTriangle className="h-3.5 w-3.5 inline mr-1.5" />
  Scan incomplete — {result.partialReason}
</div>
```

**Zero repos state** (distinct from zero findings — `summary.totalRepos === 0`):
```tsx
<div className="text-center py-12">
  <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-warning/10 mx-auto mb-4">
    <AlertTriangle className="h-6 w-6 text-warning" />
  </div>
  <h3 className="text-lg font-semibold text-content-primary mb-1">No repositories found</h3>
  <p className="text-sm text-content-tertiary mb-6 max-w-sm mx-auto">
    We couldn't find any repositories accessible to your GitHub token.
    Make sure your token has access to at least one repo.
  </p>
  <div className="flex gap-3 justify-center">
    <Button variant="secondary" onClick={onCancel}>Back to options</Button>
    <a href="https://github.com/settings/tokens" target="_blank" className="...">Check token permissions →</a>
  </div>
</div>
```

**Empty state** (zero findings — celebration treatment matching `pack-scan-reveal.tsx:129-143`):
```tsx
<div className="text-center py-12">
  <motion.div
    initial={{ scale: 0 }}
    animate={{ scale: 1 }}
    transition={{ type: 'spring', stiffness: 400, damping: 20 }}
    className="flex h-14 w-14 items-center justify-center rounded-2xl bg-success/10 mx-auto mb-4"
  >
    <ShieldCheck className="h-6 w-6 text-success" />
  </motion.div>
  <h3 className="text-lg font-semibold text-content-primary mb-1">Looking good</h3>
  <p className="text-sm text-content-tertiary mb-6 max-w-sm mx-auto">
    Your repos already follow best practices. You can still add custom policies for extra coverage.
  </p>
  <div className="flex gap-3 justify-center">
    <Button onClick={onComplete}>Go to Dashboard</Button>
    <Button variant="secondary" onClick={...}>Create custom policy</Button>
  </div>
</div>
```

**Error handling** matching `pack-scan-reveal.tsx` patterns:
- Token expired/401: "Your GitHub token has expired. Please reconnect." with "Reconnect GitHub" button
- 403 (not admin/owner): "Org scanning requires admin access. Ask your org owner to run this, or try a pack setup instead." with "Back to options" button
- Rate limit: "GitHub rate limit reached. Try again in a few minutes." with countdown timer or "Retry" button
- Generic error: message with "Go back" button

**Permissions note** (below the progress bar, before scan starts):
```tsx
<p className="text-2xs text-content-tertiary mt-2">
  We'll read branch protection settings and check for CODEOWNERS files. We don't modify anything.
</p>
```

#### 2. Suggestion Checklist Component
**File**: `apps/web/src/components/onboarding/suggestion-checklist.tsx` (new file)

Props:
```typescript
interface SuggestionChecklistProps {
  suggestions: PolicySuggestion[];
  onApply: (selected: PolicySuggestion[]) => void;
  onSkip: () => void;
  remainingQuota: number;  // from plan limit check
}
```

Key behavior:

**Intro copy** (above checklist — explains what a policy is for first-timers):
```tsx
<p className="text-sm text-content-tertiary mb-6">
  Policies are automated checks on your pull requests. They'll watch for problems and
  notify you — no code changes required.
</p>
```

**Group by category** — section headers for each category:
```tsx
<h4 className="text-xs font-medium text-content-tertiary uppercase tracking-wide mb-2 mt-6">
  Branch Protection
</h4>
```
Categories ordered: branch-protection, code-review, testing, pr-quality

**Suggestion card** — each shows the `reason` field inline (not hidden in tooltip):
```tsx
<div className="rounded-xl border border-edge p-4 transition-all">
  <div className="flex items-start gap-3">
    <button className="mt-0.5 flex h-5 w-5 items-center justify-center rounded-md border border-edge min-w-[1.25rem] min-h-[1.25rem]">
      {checked && <Check className="h-3 w-3 text-accent" />}
    </button>
    <div className="flex-1 space-y-1.5">
      <p className="text-sm font-medium text-content-primary">{suggestion.name}</p>
      <p className="text-xs text-content-tertiary">{suggestion.reason}</p>
      <p className="text-2xs text-content-tertiary">
        Applies to: {suggestion.repos.length <= 3
          ? suggestion.repos.join(', ')
          : <><span>{suggestion.repos.slice(0, 2).join(', ')}</span> <button onClick={toggleExpand} className="text-accent hover:text-accent-muted">+{suggestion.repos.length - 2} more</button></>}
      </p>
      {/* Expandable on both mobile and desktop — click "+N more" to reveal full list */}
    </div>
    <span className="text-2xs font-medium text-accent/80 bg-accent/10 px-2 py-0.5 rounded-full shrink-0">
      Watch-only
    </span>
  </div>
</div>
```

**Advisory mode explanation** (below the checklist, above the CTA):
```tsx
<p className="text-2xs text-content-tertiary text-center max-w-sm mx-auto mt-4">
  Watch-only mode observes without blocking. You'll see reports before enforcing anything.
</p>
```

Note: Use "Watch-only" instead of "Advisory" — plain language per jargon audit findings.

**Plan-limit awareness**: If `selected.length > remainingQuota`:
```tsx
<div className="rounded-lg border border-warning/30 bg-warning/5 px-4 py-3 text-xs text-warning mt-4">
  Your plan allows {remainingQuota} more {remainingQuota === 1 ? 'policy' : 'policies'}.
  Deselect some to continue, or upgrade for unlimited policies.
</div>
```
Disable the Apply button when selection exceeds quota.

**Dynamic CTA button**: "Apply {N} policies in watch-only mode"
- Disabled if N === 0 or N > remainingQuota

**Checkbox touch targets**: minimum 44x44pt (`min-w-[2.75rem] min-h-[2.75rem]` on the button wrapper)

**Responsive design** (below 640px):
- Repo list collapses to "+N repos" pill, expandable on tap
- "Select all" becomes full-width toggle row
- Cards stack checkbox above content

**Keyboard accessibility**: Checkboxes are `<button>` elements with `role="checkbox"` and `aria-checked`. Tab order follows visual order. Space/Enter toggles.

#### 3. Onboarding Scan Flow Orchestrator
**File**: `apps/web/src/components/onboarding/onboarding-scan-flow.tsx` (new file)

Props:
```typescript
interface OnboardingScanFlowProps {
  onBack: () => void;
  onComplete: () => void;
}
```

Internal steps: `'connect' | 'scan' | 'suggestions' | 'applying' | 'success'`

**Step 0: Connect (conditional)** — Check `apiClient.checkIntegrationHealth('github')` on mount.
- **Loading state during check**: Show a skeleton/spinner with "Checking GitHub connection..." text while the health check is in progress. This prevents a flash of wrong content.
- If connected → skip to 'scan'
- If not connected → show inline GitHub connection flow (reuse pattern from `PackOnboarding` step 1, lines 166-271)
- After successful connection → auto-advance to 'scan'

**Step 1: Scan** → `OrgScanReveal`
- On complete → move to 'suggestions' (or 'success' if zero suggestions)
- On cancel → call `onBack()`
- Back button: visible, calls `onBack()` with no confirmation needed (scan will be aborted via AbortController)

**Step 2: Suggestions** → `SuggestionChecklist`
- Pass `remainingQuota` (fetched via `apiClient.getUsage()` which returns plan info including `maxPolicies`, combined with `apiClient.getPolicies()` for current count: `remainingQuota = usage.limits.maxPolicies - policies.length`)
- Back button: visible, returns to scan results (cached from step 1)
- Skip link: "Skip — I'll set up later" → calls `onComplete()`

**Step 3: Applying** → progress indicator (see Phase 4)
- Back button: hidden during apply
- **Navigation guard**: Add `window.addEventListener('beforeunload', handler)` during the applying step to warn users before closing/navigating away mid-creation. Remove listener on step change.

**Step 4: Success** → celebration screen (see Phase 4)
- No back button

**Progress bar**: `(stepIndex / totalSteps) * 100` matching `PackOnboarding` pattern

#### 4. Wire Into Onboarding Page
**File**: `apps/web/src/app/(dashboard)/onboarding/page.tsx`
**Changes**: Add 'scan' as new view type

```tsx
type View = 'picker' | 'pack' | 'custom' | 'scan';
```

Add handler:
```tsx
const handleSelectScan = () => setView('scan');
```

Add in AnimatePresence block:
```tsx
{view === 'scan' && (
  <motion.div key="scan" initial={{ opacity: 0, x: 20 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -20 }} transition={{ duration: 0.25 }}>
    <OnboardingScanFlow onBack={handleBack} onComplete={() => router.push('/dashboard')} />
  </motion.div>
)}
```

#### 5. Update ProblemPicker
**File**: `apps/web/src/components/onboarding/problem-picker.tsx`
**Changes**: Add `onSelectScan` prop (breaking interface change — must coordinate with onboarding page), add "Scan my GitHub" card

New prop: `onSelectScan: () => void`

Scan card with "Recommended" badge — visually distinct from pack cards:
```tsx
<button
  onClick={onSelectScan}
  className="w-full flex items-start gap-4 rounded-xl border-2 border-accent/30 bg-accent/5 p-5 text-left transition-all hover:bg-accent/10"
>
  <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-accent/10 shrink-0">
    <Search className="h-5 w-5 text-accent" />
  </div>
  <div>
    <div className="flex items-center gap-2 mb-0.5">
      <p className="text-sm font-medium text-content-primary">Scan my GitHub</p>
      <span className="text-2xs font-medium text-accent bg-accent/10 px-2 py-0.5 rounded-full">Recommended</span>
    </div>
    <p className="text-xs text-content-tertiary">We'll check your repos and suggest what to protect</p>
  </div>
</button>
```

**Layout**: Two sections — "Recommended" (scan card) above a divider, then "Or choose a setup" (pack cards + custom rule). This avoids the scan card getting lost among packs.

**Role-aware visibility**: The scan card requires `owner`/`admin` role. Use the `usePermissions()` hook to check the user's role. If the user is a `member` or `contributor`, show the scan card in a disabled state with a tooltip: "Requires admin access — ask your org owner to run this." This prevents users from connecting GitHub only to be rejected at the scan endpoint.

### Tests (write alongside implementation — TDD)

#### Unit Tests
- `OrgScanReveal`: renders progress bar, calls scanOrg, shows findings progressively, calls onComplete
- `OrgScanReveal`: cancel button aborts scan and calls onCancel
- `OrgScanReveal`: partial results show warning banner
- `OrgScanReveal`: empty results show celebration state with CTA
- `OrgScanReveal`: error states render appropriate messages and actions
- `SuggestionChecklist`: renders grouped suggestions by category
- `SuggestionChecklist`: toggles correctly, dynamic CTA count
- `SuggestionChecklist`: select all works within quota
- `SuggestionChecklist`: exceeding quota shows warning and disables Apply
- `SuggestionChecklist`: keyboard navigation works (space/enter toggles)
- `OnboardingScanFlow`: shows connect step if GitHub not connected
- `OnboardingScanFlow`: skips to scan if GitHub already connected
- `OnboardingScanFlow`: step transitions work correctly
- `ProblemPicker`: renders scan card with Recommended badge

#### Manual Tests
- Full flow: click "Scan my GitHub" → progress → findings → suggestions → apply
- Without GitHub: scan flow shows connect step first → after connect → scan starts
- As non-admin: 403 error with helpful message and alternative paths
- Partial results: rate limit banner with reason
- Empty scan: "Looking good" celebration with dashboard + custom policy CTAs
- Cancel during scan: returns to picker
- Plan limit: selecting more than quota shows warning and disables Apply
- Mobile: suggestion cards and checkboxes render correctly at 375px
- Reduced motion: stagger animations skip delay

### Success Criteria

#### Automated Verification
- [x] `pnpm --filter @tinyops/web build` passes
- [x] No lint errors on new components
- [ ] Unit tests pass

#### Manual Verification
- [ ] "Scan my GitHub" appears in onboarding picker with Recommended badge
- [ ] Scan flow checks GitHub connection before starting
- [ ] Non-admin users see helpful error message with alternatives
- [ ] Scan progress shows calibrated timing (doesn't stall at 90%)
- [ ] Permission note visible: "We don't modify anything"
- [ ] Findings appear with stagger animation
- [ ] Finding cards are expandable for detail
- [ ] Summary uses stat cards (not pipe separators)
- [ ] Partial results show yellow warning banner
- [ ] Suggestion cards grouped by category with section headers
- [ ] Each suggestion shows inline reason (not just name)
- [ ] "Watch-only" badge instead of "Advisory"
- [ ] Intro copy explains what a policy is
- [ ] Advisory explanation below checklist
- [ ] Plan limit warning when exceeding quota
- [ ] Apply button disabled when over quota
- [ ] Cancel button available during scan
- [ ] Back button available except during apply

---

## Phase 4: Apply Suggestions & Celebration

### Overview
Wire up the suggestion apply flow with plan-limit-aware bulk policy creation, per-item progress tracking, partial failure recovery (mark succeeded items, retry only failed), celebration screen with calibrated animation timing, and post-onboarding dashboard integration.

### Implementation

#### 1. Plan-Limit-Aware Bulk Policy Creation
**File**: `apps/web/src/components/onboarding/onboarding-scan-flow.tsx`
**Changes**: Add apply handler with per-item progress and partial failure recovery

```typescript
const [createdCount, setCreatedCount] = useState(0);
const [totalToCreate, setTotalToCreate] = useState(0);
const [appliedCount, setAppliedCount] = useState(0);
const [appliedSuggestionIds, setAppliedSuggestionIds] = useState<Set<string>>(new Set());
const [failedSuggestions, setFailedSuggestions] = useState<Array<{ suggestion: PolicySuggestion; error: string }>>([]);

const handleApply = async (selected: PolicySuggestion[]) => {
  setStep('applying');
  setTotalToCreate(selected.length);
  setCreatedCount(0);

  // Use local mutable state to avoid stale closure over React state
  const newApplied = new Set(appliedSuggestionIds);
  const localFailed: Array<{ suggestion: PolicySuggestion; error: string }> = [];
  let successCount = 0;

  for (const suggestion of selected) {
    if (newApplied.has(suggestion.id)) {
      successCount++;
      setCreatedCount(successCount);
      continue;
    }

    try {
      const template = suggestion.templateId
        ? POLICY_TEMPLATES.find((t) => t.id === suggestion.templateId)
        : null;

      // Use valid no-op condition group for CODEOWNERS suggestions (templateId: null)
      // PolicyConditionGroup requires { logic, conditions } — not a bare array
      const conditions = template?.conditions ?? { logic: 'and' as const, conditions: [] };

      await apiClient.createPolicy({
        name: suggestion.name,
        type: template?.type ?? 'pr',
        enforcementLevel: 'advisory',
        conditions,
        repos: suggestion.repos,
        message: template?.message ?? '',
        templateId: suggestion.templateId ?? undefined,
      });

      newApplied.add(suggestion.id);
      successCount++;
      setCreatedCount(successCount);
    } catch (e) {
      const msg = (e as Error).message;
      if (msg.includes('limit') || msg.includes('Forbidden')) {
        // Plan limit hit — mark all remaining as failed, stop loop
        const remaining = selected.filter((s) => !newApplied.has(s.id));
        remaining.forEach((s) => localFailed.push({ suggestion: s, error: 'Plan limit reached' }));
        break;
      }
      localFailed.push({ suggestion, error: msg });
    }
  }

  // Commit local tracking to React state
  setAppliedSuggestionIds(newApplied);
  setFailedSuggestions(localFailed);

  // Use local variables (not React state) for the success check — avoids stale closure
  if (localFailed.length === 0 && successCount === selected.length) {
    setAppliedCount(successCount);
    setStep('success');
  } else if (successCount > 0) {
    toast.success(`Created ${successCount} of ${selected.length} policies`);
    setStep('suggestions');
  } else {
    toast.error('Failed to create policies. Please try again.');
    setStep('suggestions');
  }
};
```

**Key fixes from review:**
- **Stale closure**: All branching uses `localFailed` (local mutable array) and `successCount` (local variable), NOT React state which would be stale inside the async function.
- **`appliedCount` declared**: Added `[appliedCount, setAppliedCount]` state.
- **Valid conditions for null templates**: CODEOWNERS-based suggestions (templateId: null) use `{ logic: 'and', conditions: [] }` instead of a bare `[]`, matching the `PolicyConditionGroup` type contract.
- **Plan-limit short-circuit**: Marks ALL remaining (not just current) as failed when limit is hit.

**Idempotency**: The `appliedSuggestionIds` set tracks which suggestions have already been created. On retry, already-created suggestions are skipped. This prevents duplicate policies on double-click or retry.

#### 2. Applying Step UI
**File**: `apps/web/src/components/onboarding/onboarding-scan-flow.tsx`

```tsx
{step === 'applying' && (
  <div className="text-center py-12">
    <Loader2 className="h-6 w-6 animate-spin text-accent mx-auto mb-4" />
    <p className="text-sm font-medium text-content-primary mb-1">Creating policies...</p>
    <p className="text-xs text-content-tertiary">{createdCount} of {totalToCreate} created</p>
  </div>
)}
```

#### 3. Suggestion Checklist — Partial Failure State
When returning to suggestions after partial failure:
- Already-created suggestions show green checkmark, non-selectable
- Failed suggestions show red error with reason, remain selectable
- CTA changes to "Retry remaining ({N} policies)"

#### 4. Success/Celebration Screen
**File**: `apps/web/src/components/onboarding/onboarding-scan-flow.tsx`

Layout:
```
[Shield icon with spring animation]
"You're protected"
[N policies] | [N repos] | [watch-only mode]
"What happens next:"
  [Eye icon] We'll check every PR against your policies
  [BarChart icon] You'll see results in your dashboard
  [Settings icon] Switch any policy to blocking when you're ready
[Go to Dashboard] button
(or explore policies)
```

**Corrected copy**: Removed "After 7 days, we'll show a compliance report" — that feature doesn't exist yet. Replaced with actionable next step: "Switch any policy to blocking when you're ready."

**Animation sequence** (calibrated — reduced from 800ms to 400ms total):
1. Shield icon scales in (delay 0): `type: 'spring', stiffness: 200, damping: 12`
2. Title fades up (delay 100ms)
3. Stats grid slides up (delay 200ms)
4. "What happens next" + CTA (delay 300ms)

**"What happens next" items with icons** (not plain bullets):
```tsx
<div className="space-y-3 text-left max-w-sm mx-auto">
  <div className="flex items-start gap-3">
    <Eye className="h-4 w-4 text-accent shrink-0 mt-0.5" />
    <p className="text-sm text-content-secondary">We'll check every PR against your policies</p>
  </div>
  <div className="flex items-start gap-3">
    <BarChart3 className="h-4 w-4 text-accent shrink-0 mt-0.5" />
    <p className="text-sm text-content-secondary">You'll see results in your dashboard</p>
  </div>
  <div className="flex items-start gap-3">
    <Settings className="h-4 w-4 text-accent shrink-0 mt-0.5" />
    <p className="text-sm text-content-secondary">Switch any policy to blocking when you're ready</p>
  </div>
</div>
```

**Dashboard redirect**: `router.push('/dashboard')`
**Secondary link**: "or explore policies" → `router.push('/policies')`

#### 5. Post-Onboarding Dashboard Banner
**File**: `apps/web/src/app/(dashboard)/dashboard/page.tsx` (or wherever the main dashboard is)
**Changes**: After onboarding completion, show a dismissible banner

```tsx
<div className="rounded-xl border border-accent/20 bg-accent/5 px-4 py-3 flex items-center justify-between">
  <div className="flex items-center gap-3">
    <ShieldCheck className="h-5 w-5 text-accent" />
    <div>
      <p className="text-sm font-medium text-content-primary">Setup complete</p>
      <p className="text-xs text-content-tertiary">{N} policies now watching your repos in watch-only mode</p>
    </div>
  </div>
  <Link href="/policies" className="text-xs text-accent hover:text-accent-muted">View policies →</Link>
</div>
```

Persist dismissal in localStorage: `tinyops:onboarding-banner-dismissed`

#### 6. Re-entry Point for Future Scans
**Note for implementation**: The `/onboarding` page should detect if the user has already completed onboarding (has policies + connected integrations). If so, show a modified picker with "Re-scan for new suggestions" option instead of the first-time flow. This ensures returning users can re-scan after adding new repos.

### Tests (write alongside implementation — TDD)

#### Unit Tests
- Apply flow: `apiClient.createPolicy` called for each selected suggestion
- Apply flow: already-applied suggestions are skipped on retry (idempotency)
- Partial failure: succeeded items marked, failed items shown with reason
- Plan limit hit: stops remaining, shows upgrade message
- Success screen: renders with correct policy count
- Null templateId: policy created with empty conditions (CODEOWNERS suggestion)
- Dashboard banner: renders after onboarding, dismissible

#### Manual Tests
- Select 3 suggestions → Apply → progress counter → success celebration
- Partial failure: 2 succeed, 1 fails → return to checklist → succeeded marked → retry remaining
- Plan limit: free user with 1 existing policy selects 3 → warning shows → can only apply 1
- Success screen → "Go to Dashboard" → dashboard shows banner with policy count
- Success screen → "explore policies" → policies page shows new policies
- Celebration animation plays in < 400ms total
- Return to /onboarding after completion → shows re-scan option

### Success Criteria

#### Automated Verification
- [x] `pnpm --filter @tinyops/web build` passes
- [x] Full onboarding flow compiles without errors
- [ ] Unit tests pass

#### Manual Verification
- [ ] Selected suggestions create real policies via API
- [ ] All created policies are in watch-only (advisory) mode
- [ ] Per-item progress: "Creating 2 of 5..."
- [ ] Partial failure: succeeded items marked, failed items retryable
- [ ] Plan limit: warning shown before apply if over quota
- [ ] Success screen shows correct count of created policies
- [ ] "What happens next" items have icons and accurate promises
- [ ] Dashboard shows "Setup complete" banner with link to policies
- [ ] Dashboard banner is dismissible and stays dismissed
- [ ] Error during creation shows toast and allows retry
- [ ] Celebration animation completes in ≤ 400ms
- [ ] Complete flow: Scan → Suggest → Apply → Dashboard takes < 2 minutes for 2-3 repos
- [ ] CODEOWNERS-based suggestions (templateId: null) create valid policies

---

## Testing Strategy

Tests are integrated into each phase above. The preferred approach is TDD — write tests alongside or before implementation.

**Phase 1**: Unit tests for `ConfirmationModal` (focus, keyboard, states). Manual testing for all modal states.
**Phase 2**: Unit tests for `OrgScanService` with mocked GitHub API responses and `generateSlug` uniqueness. Critical path: verify findings map correctly, partial results handled, slug collisions resolved.
**Phase 3**: Component tests for `SuggestionChecklist` (toggle, grouping, quota display, keyboard). Manual testing for animations and flow.
**Phase 4**: Unit tests for bulk creation with idempotency and partial failure. Manual testing for celebration animation and dashboard banner.

## Performance Considerations

- **Org scan**: Limit to 100 repos per scan. Concurrency limit of 5 parallel GitHub API calls. Overall timeout of 60 seconds.
- **Scan caching**: Cache results per-org for 5 minutes in memory. Prevents re-scanning on page refresh and protects GitHub rate limits.
- **Per-org scan lock**: Only one scan per org at a time. Concurrent requests return cached/in-progress result.
- **AbortController**: Frontend aborts scan request on unmount to prevent orphaned server work (though server-side scan continues — acceptable for MVP).
- **Bulk policy creation**: Sequential, not parallel, to avoid race conditions on slug generation and plan limit enforcement. Per-item progress updates.
- **Modal animation**: Spring animations are GPU-accelerated via Framer Motion — no performance concern.
- **Reduced motion**: All Framer Motion stagger animations respect `prefers-reduced-motion` via `useReducedMotion()` hook.

## Migration Notes

- No database migrations required for Phase 1 (frontend-only changes)
- Phase 2: `generateSlug()` change is backward-compatible (adds async, no schema change)
- Phase 2: `GitHubRepo` type change is backward-compatible (adds optional `defaultBranch?` field — existing test mocks and manual constructors don't break)
- New shared types (`OrgScanResult`, etc.) added to `@tinyops/shared` — rebuild shared package before API
- Policy creation in Phase 4 uses existing `createPolicy` endpoint — no backend changes needed beyond slug fix

## Deferred Items (GitHub Issues Created)

The following items were identified in the triple review but deferred from this PR:

1. **Import from GitHub Actions/CI configs** — YAML parsing complexity (#128)
2. **Bulk repo setup UI** — post-onboarding feature (#129)
3. **Migration mode with confidence dashboard** — enterprise-only (#130)
4. **Quick-start for solo devs** — scan flow serves this need (#131)
5. **Soft-delete with 30-day recovery for policies** — schema migration + backend (#132)
6. **Onboarding state persistence** — localStorage or server-side saved progress (#133)
7. **Jargon audit across the app** — plain language sweep (#134)

## References

- Issue #117: [BUG] Policy delete has no confirmation dialog
- Issue #99: Frictionless onboarding — auto-import rules, scan existing setup
- Similar implementation (confirmation modal): `apps/web/src/app/(dashboard)/rules/page.tsx:615-641`
- Similar implementation (scan flow): `apps/web/src/components/onboarding/pack-scan-reveal.tsx`
- Similar implementation (stepper): `apps/web/src/components/onboarding/pack-onboarding.tsx`
- API reference: `apps/web/src/lib/api-client.ts`
- GitHub provider: `apps/api/src/modules/integrations/providers/github.provider.ts`
- Policy templates: `packages/shared/src/constants/policy-templates.ts`
- Policy service: `apps/api/src/modules/policies/policies.service.ts`
