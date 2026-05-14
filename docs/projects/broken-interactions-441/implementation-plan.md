## AI Context Summary

- **Purpose**: Fix 7 broken user-facing interactions — dead buttons, missing confirmations, wrong routes — that block revenue, growth, and trust
- **Use When**: Implementing fixes for issue #441; reference for testing and review of invite, deletion, toggle, upgrade, and retry flows
- **Key Components**: invite page, confirm-deletion, transfer-undo, deploy-safety settings, upgrade-modal, pack-preview
- **Critical Dependencies**: `use-upgrade` hook, `apiClient` methods, `RuleConfigCard` component, `sonner` toast, Framer Motion
- **Common Patterns**: State machine UI, optimistic toggles, `fetchTrigger` for re-fetching, localStorage persistence, typed confirmation for destructive actions
- **Related Files**: `apps/web/src/hooks/use-upgrade.ts`, `apps/web/src/lib/api-client.ts`, `apps/web/src/components/pr-health/rule-config-card.tsx`

# [BUG] Broken Interactions: Dead Buttons, Missing Confirmations, Wrong Routes

**Issue**: #441
**Branch**: `feature/issue-441`

## Skills To Be Used

- **manage-tests**: Phases 1-7 for unit/integration test specs

## Overview

Seven broken user-facing interactions need fixing across the TinyOps frontend. These range from revenue-blocking dead buttons to security-critical auto-executing destructive actions. All fixes are isolated (no shared state, no migrations) and follow existing codebase patterns.

## Current State Analysis

### Key Discoveries:

- **Invite page** (`apps/web/src/app/invite/[token]/page.tsx`): Both "Sign in" and "Create account" buttons route to `/login`. A `/signup` route exists at `apps/web/src/app/(auth)/signup/`. The page auto-accepts invitations for logged-in users via a `useEffect` with no confirmation gate.
- **Confirm deletion** (`apps/web/src/app/account/confirm-deletion/content.tsx`): `apiClient.confirmAccountDeletion(token)` fires in `useEffect` on mount — no explicit user action required. Vulnerable to email prefetchers.
- **Transfer-undo** (`apps/web/src/app/transfer-undo/page.tsx:283`): Network error retry sets `setState({ step: 'loading' })` but doesn't increment `fetchTrigger`. The working retry pattern at line 134 does `setFetchTrigger(prev => prev + 1)`.
- **Deploy Safety settings** (`apps/web/src/app/(dashboard)/dashboard/deploy-safety/settings/page.tsx:353`): `onToggle={canManagePacks ? () => {} : undefined}` — empty handler. PR Health settings at the same path uses `onToggle={(enabled) => updateRule(rule.key, { enabled })}` with a local `updateRule` + `setHasChanges(true)` pattern.
- **Upgrade modal** (`apps/web/src/components/pr-health/upgrade-modal.tsx:114`): Button has no `onClick`. The `useUpgrade` hook exists and works in `billing-tab.tsx`.
- **Pack preview** (`apps/web/src/components/pr-health/pack-preview.tsx:49-55`): Direct DOM manipulation (`textContent = 'Subscribed'`) instead of React state.
- **Backend invitation service** (`apps/api/src/modules/team/team.service.ts:334`): `acceptInvitation()` validates token, checks status/expiry/email match, then inserts org member. Returns `{ success, orgId, role }`. No separate "get invitation info" endpoint exists — one needs to be created for the preview screen.

## What We're NOT Doing

- No database schema changes or migrations
- No changes to the backend `acceptInvitation` logic (it already validates correctly)
- No redesign of the overall invite email template
- No changes to Stripe billing infrastructure (already works)
- No redesign of the account deletion email flow
- No changes to the transfer-undo security/rate-limiting logic
- No new toast/notification library (using existing `sonner`)

## Implementation Approach

Fix in priority order (P0 → P3). Each phase is independent and can be implemented/tested in isolation. The approach follows existing codebase patterns exactly — no new abstractions.

---

## Phase 1: Fix "Upgrade to Pro" Dead Button (P0 — Revenue)

### Overview
Wire the existing `useUpgrade` hook to the dead button in the upgrade modal. This is a 3-line fix with loading state.

### Implementation:

#### 1. Upgrade Modal
**File**: `apps/web/src/components/pr-health/upgrade-modal.tsx`
**Changes**: Import `useUpgrade`, add `onClick` handler with loading state

```tsx
// Add import at top
import { useUpgrade } from '@/hooks/use-upgrade';
import { PLAN_LIMITS } from '@tinyops/shared';

// Inside UpgradeModal component, add hook:
const { upgrade, loading: upgradeLoading } = useUpgrade();

// Replace the dead button (line 114):
<Button
  size="sm"
  className="w-full"
  onClick={() => upgrade('pro')}
  loading={upgradeLoading === 'pro'}
>
  Upgrade to Pro
</Button>
```

**Note:** Price is already shown in the plan card header (`$19/mo`) — do not hardcode it in the button text to avoid staleness. The `plans` array already references `PLAN_LIMITS` for dynamic values.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `upgrade-modal.test.tsx`: Verify button calls `upgrade('pro')` on click
- `upgrade-modal.test.tsx`: Verify button shows loading state when `upgradeLoading === 'pro'`
- `upgrade-modal.test.tsx`: Verify button is not disabled when modal is open

### Success Criteria:

#### Automated Verification:
- [x] Type checking passes (`pnpm --filter @tinyops/web typecheck`)
- [x] Lint passes (`pnpm --filter @tinyops/web lint`)
- [ ] Unit test passes

#### Manual Verification:
- [ ] Click "Upgrade to Pro" in PR Health upgrade modal → redirects to Stripe checkout
- [ ] Button shows spinner during redirect
- [ ] Modal still closeable via X button and backdrop click
- [ ] If user hits browser back from Stripe, modal is still functional (no broken state)

---

## Phase 2: Fix Account Deletion Auto-Fire (P0 — Security)

### Overview
Replace the `useEffect` auto-execution with an explicit confirmation flow. Add typed confirmation ("delete my account") and show consequences before executing.

### Implementation:

#### 1. Confirm Deletion Content
**File**: `apps/web/src/app/account/confirm-deletion/content.tsx`
**Changes**: Complete rewrite of the state machine. Add `confirming` state between `loading` and `success`. Remove auto-fire `useEffect`.

New state machine:
```
loading → confirming (show confirmation UI) → submitting → success
                                            → submitting → error (retry returns to confirming)
loading → expired
loading → invalid
```

```tsx
type State =
  | { status: 'loading' }
  | { status: 'confirming'; token: string }
  | { status: 'submitting'; token: string }
  | { status: 'success'; deletesAt: string }
  | { status: 'expired' }
  | { status: 'invalid'; message: string };
```

**Key design decisions:**
- `submitting` retains `token` so we can return to `confirming` on error (retry without page reload)
- Focus moves to the text input on mount of `confirming` state via `autoFocus` or `useRef`
- The confirmation text comparison uses `.toLowerCase()` — add a note beneath the input: "Not case-sensitive"

The `useEffect` now only validates the token exists (does NOT call the API):
```tsx
useEffect(() => {
  if (!token) {
    setState({ status: 'invalid', message: 'No confirmation token provided.' });
    return;
  }
  setState({ status: 'confirming', token });
}, [token]);
```

New `confirming` state UI:
```tsx
{state.status === 'confirming' && (
  <div className="flex flex-col items-center gap-4">
    <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-danger/10">
      <AlertTriangle className="h-6 w-6 text-danger" />
    </div>
    <h1 className="text-lg font-semibold text-content-primary">Confirm account deletion</h1>
    <p className="text-sm text-content-tertiary">
      This will permanently delete your account and all associated data after a 30-day grace period.
    </p>
    <div className="rounded-lg border border-edge bg-surface-secondary p-4 text-left w-full space-y-2">
      <p className="text-xs text-content-secondary font-medium">What happens next:</p>
      <ul className="text-xs text-content-tertiary space-y-1 list-disc list-inside">
        <li>Your account enters a 30-day grace period</li>
        <li>You can still sign in to cancel deletion</li>
        <li>After 30 days, all data is permanently removed</li>
      </ul>
    </div>
    <div className="w-full space-y-2">
      <label className="text-xs font-medium text-content-secondary block text-left">
        Type <span className="font-mono text-content-primary">delete my account</span> to confirm:
      </label>
      <input
        type="text"
        value={confirmText}
        onChange={(e) => setConfirmText(e.target.value)}
        placeholder="delete my account"
        className="w-full rounded-md border border-edge bg-bg-base px-3 py-2 text-sm text-content-primary placeholder:text-content-placeholder focus:outline-none focus:border-danger/50 focus:ring-1 focus:ring-danger/20"
        autoComplete="off"
        spellCheck={false}
      />
    </div>
    <div className="flex gap-2 w-full">
      <Button
        variant="ghost"
        size="sm"
        className="flex-1"
        onClick={() => window.location.href = '/settings?tab=danger'}
      >
        Cancel
      </Button>
      <Button
        variant="danger"
        size="sm"
        className="flex-1"
        disabled={confirmText.toLowerCase() !== 'delete my account'}
        onClick={handleConfirmDeletion}
      >
        Delete my account
      </Button>
    </div>
  </div>
)}
```

The `handleConfirmDeletion` function:
```tsx
const handleConfirmDeletion = async () => {
  if (state.status !== 'confirming') return;
  const { token: currentToken } = state;
  setState({ status: 'submitting', token: currentToken });
  try {
    const result = await apiClient.confirmAccountDeletion(currentToken);
    const date = new Date(result.deletesAt).toLocaleDateString('en-US', {
      month: 'long', day: 'numeric', year: 'numeric',
    });
    setState({ status: 'success', deletesAt: date });
  } catch (err) {
    const message = (err as Error)?.message ?? '';
    if (message.includes('expired')) {
      setState({ status: 'expired' });
    } else if (message.includes('already') || message.includes('not valid')) {
      setState({
        status: 'invalid',
        message: 'This link is not valid. It may have been used already, copied incorrectly, or belongs to a different account.',
      });
    } else {
      // Network or transient error — return to confirming so user can retry
      toast.error('Something went wrong. Please try again.');
      setState({ status: 'confirming', token: currentToken });
    }
  }
};
```

Add a `submitting` state UI (spinner with "Confirming deletion...").

Add below the Cancel/Delete buttons a "Downgrade to Free" alternative:
```tsx
<p className="text-2xs text-content-tertiary text-center mt-3">
  Changed your mind?{' '}
  <button
    onClick={() => window.location.href = '/settings?tab=billing'}
    className="text-accent hover:underline"
  >
    Downgrade to Free instead
  </button>
</p>
```

**Focus management:** Add `autoFocus` to the confirmation text input so the user can immediately start typing when the page loads into `confirming` state.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `confirm-deletion-content.test.tsx`: Page renders confirmation UI without calling API on mount
- `confirm-deletion-content.test.tsx`: "Delete my account" button disabled until text matches
- `confirm-deletion-content.test.tsx`: API only called after button click
- `confirm-deletion-content.test.tsx`: Shows success state with deletion date after API confirms
- `confirm-deletion-content.test.tsx`: Shows expired state when API returns expired error
- `confirm-deletion-content.test.tsx`: Returns to confirming state on network/transient error (retry possible)
- `confirm-deletion-content.test.tsx`: Cancel button navigates to settings
- `confirm-deletion-content.test.tsx`: Confirmation input has autoFocus

### Success Criteria:

#### Automated Verification:
- [x] Type checking passes
- [x] Lint passes
- [ ] Unit tests pass
- [x] No `useEffect` calls `confirmAccountDeletion` (verify via grep)

#### Manual Verification:
- [ ] Visiting `/account/confirm-deletion?token=xyz` does NOT auto-confirm
- [ ] Page shows typed confirmation input
- [ ] Button stays disabled until "delete my account" is typed exactly
- [ ] After confirmation, shows success state with 30-day grace period date
- [ ] "Cancel" button returns to settings

---

## Phase 3: Fix Invite "Create Account" Routing (P0 — Growth)

### Overview
Change the "Create account" button to route to `/signup` instead of `/login`. The signup route already exists at `apps/web/src/app/(auth)/signup/`.

### Implementation:

#### 1. Invite Page Button Fix
**File**: `apps/web/src/app/invite/[token]/page.tsx`
**Changes**: Update line 75 — change `/login` to `/signup`

```tsx
// Line 75 - change from:
onClick={() => router.push(`/login?callbackUrl=/invite/${token}`)}
// To:
onClick={() => router.push(`/signup?callbackUrl=/invite/${token}`)}
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `invite-page.test.tsx`: "Create account" button routes to `/signup?callbackUrl=...`
- `invite-page.test.tsx`: "Sign in" button still routes to `/login?callbackUrl=...`
- `invite-page.test.tsx`: Both buttons preserve the invite token in callbackUrl

### Success Criteria:

#### Automated Verification:
- [x] Type checking passes
- [x] Lint passes
- [ ] Unit test verifies routing difference between buttons

#### Manual Verification:
- [ ] Visit `/invite/some-token` while logged out
- [ ] "Sign in to accept" → goes to `/login?callbackUrl=/invite/some-token`
- [ ] "Create account" → goes to `/signup?callbackUrl=/invite/some-token`

---

## Phase 4: Fix Invite Auto-Accept (P1 — Consent)

### Overview
Add a preview/confirmation screen before auto-accepting invitations for logged-in users. Requires a new backend endpoint to fetch invitation details without accepting.

### Implementation:

#### 1. New Backend Endpoint: Get Invitation Preview
**File**: `apps/api/src/modules/team/team.controller.ts`
**Changes**: Add a new `GET /api/team/invitations/preview` endpoint. 

**Guard analysis:** The `TeamController` has class-level `@UseGuards(JwtGuard, RoleFreshnessGuard, OrgGuard, RolesGuard)`. However, `OrgGuard` only rejects when `requestOrgId` exists in params/body AND mismatches the JWT's orgId. Since this is a GET endpoint with only a `token` query param (no `orgId` in params or body), OrgGuard passes implicitly — the same mechanism that allows `acceptInvitation` to work for non-members.

```typescript
@Get('invitations/preview')
async getInvitationPreview(@Req() req: AuthenticatedRequest, @Query() query: { token: string }) {
  const parsed = z.object({ token: z.string().min(1) }).safeParse(query);
  if (!parsed.success) throw new AppException({ code: 'VALIDATION_FAILED', message: 'Token is required', status: HttpStatus.BAD_REQUEST });
  return this.teamService.getInvitationPreview(parsed.data.token, req.user.id);
}
```

**No @SkipOrgGuard needed.** OrgGuard allows requests that don't reference an orgId (confirmed by examining `apps/api/src/modules/auth/guards/org.guard.ts:23` — guard only rejects if `requestOrgId && requestOrgId !== user.orgId`). This is the same pattern used by `acceptInvitation`.

**Security consideration:** This endpoint exposes team metadata (name, member count, plan) to any authenticated user with a valid token. This is acceptable because:
- Tokens are 64-char random hex — not guessable
- The same metadata would be visible immediately after accepting anyway
- Rate limiting on the controller applies
- User must be authenticated (JwtGuard still enforced)

#### 2. New Service Method: getInvitationPreview
**File**: `apps/api/src/modules/team/team.service.ts`
**Changes**: Add method that fetches invitation + org info without mutating.

**Schema correction:** The `teamInvitations` table has `invitedBy` (UUID FK to `users`), NOT `inviterEmail`. Must JOIN with `users` table to get the inviter's email.

```typescript
async getInvitationPreview(token: string, userId: string) {
  const db = getDb();
  const [invitation] = await db
    .select({
      id: teamInvitations.id,
      orgId: teamInvitations.orgId,
      email: teamInvitations.email,
      role: teamInvitations.role,
      status: teamInvitations.status,
      expiresAt: teamInvitations.expiresAt,
      invitedBy: teamInvitations.invitedBy,
    })
    .from(teamInvitations)
    .where(eq(teamInvitations.token, token))
    .limit(1);

  if (!invitation) throw new AppException({ code: 'NOT_FOUND', message: 'Invitation not found', status: HttpStatus.NOT_FOUND, recoverable: false });

  // Get org info
  const [org] = await db
    .select({ name: organizations.name, plan: organizations.plan })
    .from(organizations)
    .where(eq(organizations.id, invitation.orgId))
    .limit(1);

  // Get inviter email via JOIN on users table (invitedBy is a user ID)
  let inviterEmail: string | null = null;
  if (invitation.invitedBy) {
    const [inviter] = await db
      .select({ email: users.email })
      .from(users)
      .where(eq(users.id, invitation.invitedBy))
      .limit(1);
    inviterEmail = inviter?.email ?? null;
  }

  // Get member count (COUNT always returns 1 row, add .limit(1) for ESLint compliance)
  const [memberCountResult] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(orgMembers)
    .where(eq(orgMembers.orgId, invitation.orgId))
    .limit(1);

  // Check if user is already a member
  const [existingMember] = await db
    .select({ id: orgMembers.id })
    .from(orgMembers)
    .where(and(eq(orgMembers.orgId, invitation.orgId), eq(orgMembers.userId, userId)))
    .limit(1);

  return {
    orgName: org?.name ?? 'Unknown team',
    plan: org?.plan ?? 'free',
    role: invitation.role,
    inviterEmail: inviterEmail ?? 'A team member',
    memberCount: memberCountResult?.count ?? 0,
    status: invitation.status,
    expired: invitation.expiresAt < new Date(),
    alreadyMember: !!existingMember,
  };
}
```

#### 3. New API Client Method
**File**: `apps/web/src/lib/api-client.ts`
**Changes**: Add `getInvitationPreview` method.

```typescript
getInvitationPreview: (token: string) =>
  request<{
    orgName: string;
    plan: string;
    role: string;
    inviterEmail: string;
    memberCount: number;
    status: string;
    expired: boolean;
    alreadyMember: boolean;
  }>(`/api/team/invitations/preview?token=${encodeURIComponent(token)}`),
```

#### 4. Rewrite Invite Page State Machine
**File**: `apps/web/src/app/invite/[token]/page.tsx`
**Changes**: Replace auto-accept with preview → accept/decline flow.

New state machine:
```
loading → login-needed (no session)
loading → preview (show team info + accept/decline)
loading → already-member (show "you're already in this team")
loading → error (expired/invalid)
preview → accepting → accepted → redirect
preview → declined (confirmation + close)
```

New states:
```tsx
type InviteState =
  | { step: 'loading' }
  | { step: 'login-needed' }
  | { step: 'preview'; info: InvitePreview }
  | { step: 'already-member'; orgName: string }
  | { step: 'accepting' }
  | { step: 'accepted' }
  | { step: 'declined' }
  | { step: 'error'; message: string };
```

The `useEffect` now fetches preview instead of auto-accepting:
```tsx
useEffect(() => {
  if (sessionStatus === 'loading') return;
  if (!session) {
    setState({ step: 'login-needed' });
    return;
  }

  apiClient.getInvitationPreview(token)
    .then((info) => {
      if (info.alreadyMember) {
        setState({ step: 'already-member', orgName: info.orgName });
      } else if (info.expired) {
        setState({ step: 'error', message: 'This invitation has expired. Ask the team admin to resend it.' });
      } else if (info.status !== 'pending') {
        setState({ step: 'error', message: 'This invitation has already been used.' });
      } else {
        setState({ step: 'preview', info });
      }
    })
    .catch((e: Error) => {
      setState({ step: 'error', message: e.message });
    });
}, [session, sessionStatus, token]);
```

**Animation:** Wrap all state renders in `<AnimatePresence mode="wait">` with keyed `motion.div` per state for smooth transitions (matching existing pattern in the file).

Preview UI:
```tsx
{state.step === 'preview' && (
  <>
    <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-accent/10 mx-auto mb-4">
      <Users className="h-6 w-6 text-accent" />
    </div>
    <h1 className="text-lg font-semibold text-content-primary mb-2">
      Join {state.info.orgName}
    </h1>
    <div className="rounded-lg border border-edge bg-surface-primary p-3 mb-4 text-left space-y-2">
      <div className="flex justify-between text-xs">
        <span className="text-content-tertiary">Invited by</span>
        <span className="text-content-secondary">{state.info.inviterEmail}</span>
      </div>
      <div className="flex justify-between text-xs">
        <span className="text-content-tertiary">Your role</span>
        <span className="text-content-secondary capitalize">{state.info.role}</span>
      </div>
      <div className="flex justify-between text-xs">
        <span className="text-content-tertiary">Team size</span>
        <span className="text-content-secondary">{state.info.memberCount} member{state.info.memberCount !== 1 ? 's' : ''}</span>
      </div>
    </div>
    <div className="space-y-2">
      <Button className="w-full" onClick={handleAccept} loading={accepting}>
        Join team
      </Button>
      <Button variant="ghost" className="w-full" onClick={handleDecline}>
        Decline
      </Button>
    </div>
  </>
)}
```

**Track accepting state locally** for the loading prop:
```tsx
const [accepting, setAccepting] = useState(false);
```

Accept handler:
```tsx
const handleAccept = async () => {
  if (state.step !== 'preview') return;
  const orgName = state.info.orgName;
  setAccepting(true);
  setState({ step: 'accepting' });
  try {
    await apiClient.acceptInvitation(token);
    setState({ step: 'accepted' });
    toast.success(`Welcome to ${orgName}!`);
    setTimeout(() => router.push('/dashboard'), 2000);
  } catch (e: unknown) {
    setAccepting(false);
    setState({ step: 'error', message: e instanceof Error ? e.message : 'Failed to join team' });
  }
};
```

Decline handler (client-only — intentionally does NOT mark as declined on backend so the invitation can be accepted later if user changes mind):
```tsx
const handleDecline = () => {
  setState({ step: 'declined' });
};
```

`declined` state UI:
```tsx
{state.step === 'declined' && (
  <>
    <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-surface-tertiary mx-auto mb-4">
      <Users className="h-6 w-6 text-content-tertiary" />
    </div>
    <h1 className="text-lg font-semibold text-content-primary mb-2">Invitation declined</h1>
    <p className="text-sm text-content-tertiary mb-4">
      You can always accept this invitation later if you change your mind.
    </p>
    <Button variant="secondary" className="w-full" onClick={() => router.push('/dashboard')}>
      Go to dashboard
    </Button>
  </>
)}
```

`already-member` state UI:
```tsx
{state.step === 'already-member' && (
  <>
    <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-success/10 mx-auto mb-4">
      <CheckCircle2 className="h-6 w-6 text-success" />
    </div>
    <h1 className="text-lg font-semibold text-content-primary mb-2">Already a member</h1>
    <p className="text-sm text-content-tertiary mb-4">
      You&apos;re already part of {state.orgName}.
    </p>
    <Button className="w-full" onClick={() => router.push('/dashboard')}>
      Go to dashboard
    </Button>
  </>
)}
```

#### 5. Backend Schema Note
The `teamInvitations` table has `invitedBy` (UUID FK to `users.id`), NOT an `inviterEmail` column. The service method in Step 2 already handles this via a JOIN to the `users` table. No schema changes needed.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `invite-page.test.tsx`: Logged-in user sees preview with team info (not auto-accepted)
- `invite-page.test.tsx`: Accept button calls `acceptInvitation`
- `invite-page.test.tsx`: Decline button shows declined state
- `invite-page.test.tsx`: Already-member state shows dashboard link
- `team.service.test.ts`: `getInvitationPreview` returns correct info
- `team.service.test.ts`: `getInvitationPreview` returns `alreadyMember: true` when user is in org
- `team.controller.test.ts`: Preview endpoint validates token param

#### Integration Tests:
- Invite flow: preview → accept → member created
- Invite flow: preview → expired invitation → error shown

### Success Criteria:

#### Automated Verification:
- [x] Type checking passes (frontend + backend)
- [x] Lint passes
- [ ] Backend unit tests pass
- [ ] Frontend unit tests pass
- [x] No auto-accept on page load (verify `acceptInvitation` not in any `useEffect`)

#### Manual Verification:
- [ ] Logged-in user visiting invite link sees team preview (name, role, inviter)
- [ ] Clicking "Join team" accepts and redirects to dashboard
- [ ] Clicking "Decline" shows confirmation without joining
- [ ] Expired invite shows clear error message
- [ ] Already-a-member shows appropriate message with dashboard link

---

## Phase 5: Fix Deploy Safety Rule Toggle (P1 — Core Feature)

### Overview
Wire the `onToggle` handler to update rule state, matching the PR Health and Cost Guard settings pattern exactly.

### Implementation:

#### 1. Deploy Safety Settings Page
**File**: `apps/web/src/app/(dashboard)/dashboard/deploy-safety/settings/page.tsx`
**Changes**: 
1. Add `updateRule` function (matching PR Health pattern)
2. Add `hasChanges` state for dirty tracking
3. Wire `onToggle` to `updateRule`

Add state tracking (after `ruleStates` state declaration):
```tsx
const [hasChanges, setHasChanges] = useState(false);
const [initialRuleStates, setInitialRuleStates] = useState<RuleState[]>([]);
```

**Fix `enabled` initialization** (CRITICAL — current code is semantically wrong):

The current `loadSettings` function (line 148) casts the API response as `Array<{ id: string; name: string }>`, losing the `mode` field. Line 160 uses `enabled: !!dbRule` which only checks if a DB record *exists* — a DISABLED rule with a DB record would show as "enabled" in the UI.

Fix the type cast and the `enabled` derivation:
```tsx
// Fix the type cast (line 148):
const [packRules, packConfig] = await Promise.all([
  apiClient.getPackRules(DEPLOY_SAFETY_PACK_ID) as Promise<Array<{ id: string; name: string; mode: string }>>,
  apiClient.getDeploySafetyConfig() as Promise<DeploySafetyConfig>,
]);

// Fix the enabled derivation (line 160):
// From:
enabled: !!dbRule,
// To:
enabled: dbRule?.mode === 'live',
```

**Why:** The `rules` table has both `enabled: boolean` and `mode: varchar('live'|'disabled'|'shadow')`. The `toggleRule` API flips mode between `'live'` and `'disabled'`. So the correct source of truth for UI toggle state is `mode === 'live'`, not record existence.

Store initial state after load (in `loadSettings`, after `setRuleStates(states)`):
```tsx
setInitialRuleStates(states);
```

Add `updateRule` function:
```tsx
const updateRule = (key: string, updates: Partial<RuleState>) => {
  setRuleStates((prev) =>
    prev.map((r) => (r.key === key ? { ...r, ...updates } : r)),
  );
  setHasChanges(true);
};
```

Replace the no-op handler (line 353):
```tsx
// From:
onToggle={canManagePacks ? () => {} : undefined}
// To:
onToggle={canManagePacks 
  ? (rule.status === 'live' && rule.ruleId 
      ? (enabled) => updateRule(rule.key, { enabled }) 
      : undefined)  // coming_soon rules without IDs can't be toggled
  : undefined}
```

**Guard:** Rules with `status: 'coming_soon'` have `ruleId: null` (no DB entry). The `toggleRule(id)` API requires an ID. Only show/enable toggle for `live` rules that have a `ruleId`.

Integrate `hasChanges` into the existing save bar visibility:
```tsx
// The StickyActionBar already uses `configDirty` — extend it:
<StickyActionBar visible={(configDirty || hasChanges) && canManagePacks}>
```

**Save handler for rule toggles** — extend `handleSaveConfig` to also persist toggled rules:
```tsx
// After saving config, persist rule toggle changes using Promise.allSettled (avoids await-in-loop ESLint rule):
const toggledRules = ruleStates.filter((r, i) => 
  r.ruleId && r.enabled !== initialRuleStates[i]?.enabled
);
if (toggledRules.length > 0) {
  const results = await Promise.allSettled(
    toggledRules.map((rule) => apiClient.toggleRule(rule.ruleId!))
  );
  const failures = results.filter((r) => r.status === 'rejected');
  if (failures.length > 0) {
    toast.error(`Failed to save ${failures.length} rule toggle(s). Please try again.`);
  }
  setInitialRuleStates([...ruleStates]);
}
setHasChanges(false);
```

**Note:** Uses `Promise.allSettled` instead of a sequential loop to comply with `tinyops/no-await-in-loop` ESLint rule. Deploy-safety has max 2-3 rules, so parallel calls are fine.

**Discard handler:** When discarding changes, also reset rule states:
```tsx
// In handleDiscardChanges:
setRuleStates([...initialRuleStates]);
setHasChanges(false);
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `deploy-safety-settings.test.tsx`: Toggle calls `updateRule` with new enabled state
- `deploy-safety-settings.test.tsx`: Toggling a rule marks page as dirty (save bar appears)
- `deploy-safety-settings.test.tsx`: Toggle disabled when `canManagePacks` is false
- `deploy-safety-settings.test.tsx`: Toggle disabled for `coming_soon` rules (no ruleId)
- `deploy-safety-settings.test.tsx`: Save handler calls `toggleRule` for changed rules
- `deploy-safety-settings.test.tsx`: Discard resets rule states to initial
- `deploy-safety-settings.test.tsx`: `hasChanges` resets to false after save

### Success Criteria:

#### Automated Verification:
- [x] Type checking passes
- [x] Lint passes
- [x] No empty `() => {}` handlers remain in deploy-safety settings

#### Manual Verification:
- [ ] Click Deploy Safety rule toggle → rule state visually updates
- [ ] Toggling shows save bar / dirty state indicator
- [ ] Saving persists the toggle change (verify via page reload)
- [ ] Discarding changes reverts toggle to original state
- [ ] Users without permission see disabled toggle (not a dead one)
- [ ] Coming-soon rules show no toggle (or a disabled one with tooltip)

---

## Phase 6: Fix Transfer-Undo Retry Button (P2 — Security Flow)

### Overview
Add `setFetchTrigger(prev => prev + 1)` to the network error retry button, matching the working `handleRetry` pattern at line 134.

### Implementation:

#### 1. Transfer-Undo Page
**File**: `apps/web/src/app/transfer-undo/page.tsx`
**Changes**: Update the retry button in the `network_error` state (line 283).

```tsx
// From (line 283):
<Button variant="secondary" size="sm" onClick={() => setState({ step: 'loading' })}>
  Try Again
</Button>

// To:
<Button variant="secondary" size="sm" onClick={() => {
  setState({ step: 'loading' });
  setFetchTrigger(prev => prev + 1);
}}>
  Try Again
</Button>
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `transfer-undo.test.tsx`: Network error "Try Again" button increments fetchTrigger
- `transfer-undo.test.tsx`: After retry, loading state shown and fetch re-fires

### Success Criteria:

#### Automated Verification:
- [x] Type checking passes
- [x] Lint passes
- [ ] Unit test verifies `setFetchTrigger` is called

#### Manual Verification:
- [ ] Simulate network error → click "Try Again" → page re-fetches transfer info
- [ ] Multiple retries work (each click re-triggers)

---

## Phase 7: Fix Pack Preview DOM Manipulation (P3 — State Management)

### Overview
Convert the "Notify me" button from direct DOM manipulation to proper React state with localStorage sync.

### Implementation:

#### 1. Pack Preview Component
**File**: `apps/web/src/components/pr-health/pack-preview.tsx`
**Changes**: Add `useState` with localStorage initialization. Replace DOM manipulation with state-driven rendering.

```tsx
'use client';

import { useState } from 'react';
import { motion } from 'framer-motion';
import { ShieldCheck, Clock, AlertTriangle, FileWarning, TestTubeDiagonal } from 'lucide-react';
import { PR_HEALTH_RULES } from '@tinyops/shared';

const ruleIcons: Record<string, typeof ShieldCheck> = {
  stalePr: Clock,
  oversizedPr: FileWarning,
  missingTests: TestTubeDiagonal,
  reviewSla: AlertTriangle,
  riskyMerge: AlertTriangle,
};

function NotifyButton({ ruleKey }: { ruleKey: string }) {
  const [subscribed, setSubscribed] = useState(() =>
    typeof window !== 'undefined' && localStorage.getItem(`tinyops:notify-${ruleKey}`) === 'true'
  );

  if (subscribed) {
    return (
      <span className="text-2xs text-content-tertiary" title="We'll notify you in-app when this rule launches">
        ✓ Subscribed
      </span>
    );
  }

  return (
    <button
      onClick={(e) => {
        e.stopPropagation();
        localStorage.setItem(`tinyops:notify-${ruleKey}`, 'true');
        setSubscribed(true);
      }}
      className="text-2xs text-accent hover:text-accent-muted transition-colors"
    >
      Notify me
    </button>
  );
}

export function PackPreview() {
  const rules = Object.entries(PR_HEALTH_RULES);

  return (
    <div className="flex flex-wrap gap-2">
      {rules.map(([key, rule], i) => {
        const Icon = ruleIcons[key] ?? ShieldCheck;
        const isLive = rule.status === 'live';

        return (
          <motion.div
            key={key}
            initial={{ opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: i * 0.06, duration: 0.25 }}
            className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-xs ${
              isLive
                ? 'border-edge bg-surface-tertiary text-content-secondary'
                : 'border-edge/50 bg-surface-secondary/30 text-content-tertiary'
            }`}
          >
            <Icon className="h-3.5 w-3.5 shrink-0" />
            <span>{rule.name}</span>
            {rule.defaultThreshold !== null && rule.unit && (
              <span className="text-content-tertiary">
                &gt;{rule.defaultThreshold}{rule.unit === 'days' ? 'd' : rule.unit === 'lines' ? ' LOC' : 'h'}
              </span>
            )}
            {!isLive && (
              <>
                <span className="inline-flex items-center gap-1 rounded-full bg-surface-tertiary px-1.5 py-0.5 text-2xs text-content-tertiary">
                  <Clock className="h-2.5 w-2.5" /> Soon
                </span>
                <NotifyButton ruleKey={key} />
              </>
            )}
          </motion.div>
        );
      })}
    </div>
  );
}
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `pack-preview.test.tsx`: "Notify me" button visible for non-live rules
- `pack-preview.test.tsx`: Clicking sets localStorage and shows "Subscribed"
- `pack-preview.test.tsx`: On mount with existing localStorage, shows "Subscribed" directly
- `pack-preview.test.tsx`: No direct DOM manipulation (no `textContent` assignment)

### Success Criteria:

#### Automated Verification:
- [x] Type checking passes
- [x] Lint passes
- [ ] Unit tests pass
- [x] No `textContent` or `(e.target as` patterns in pack-preview.tsx

#### Manual Verification:
- [ ] Click "Notify me" → shows "Subscribed"
- [ ] Navigate away and back → still shows "Subscribed"
- [ ] Different rules can be subscribed independently

---

## Testing Strategy

Tests are written alongside or before implementation (TDD). Each phase includes its own test specifications. A phase is not complete until its tests pass.

**Test framework**: Vitest + React Testing Library (existing setup)
**Mock pattern**: Mock `apiClient` methods, mock `next/navigation` hooks

## Performance Considerations

- **Phase 4** (invite preview) adds one extra API call before acceptance. This is acceptable — it's a one-time page load, not a polling pattern.
- **Phase 7** (pack preview) reads localStorage synchronously on mount. This is fine for a small number of keys (max 5 rules).
- No new polling, no new intervals, no WebSocket connections.

## Known Risks & Mitigations (from Audit)

| Risk | Severity | Mitigation |
|------|----------|------------|
| **Bug 4:** No AbortController for invite preview fetch | WARNING | Harmless in React 18+ (strict mode double-mount doesn't cause state-after-unmount errors). Adding AbortController is optional polish. |
| **Bug 5:** StickyActionBar integration — must wire into existing `configDirty`/`handleSaveConfig`/`handleDiscardChanges` | WARNING | Plan specifies extending existing `visible` condition and both handlers. Implementer must verify actual prop names in StickyActionBar match. |
| **Bug 5:** `toggleRule` is a flip (not a set) — if UI state drifts from backend, toggle calls can produce opposite effect | WARNING | Low risk for 2-3 rules. Mitigated by always reading fresh state in `loadSettings` and resetting `initialRuleStates` after save. If paranoid, reload rules after save. |

## Quality Rules Compliance

| Rule | Relevant? | How Satisfied |
|------|-----------|---------------|
| QR-001: No sequential loop updates | Yes (Phase 5) | Uses `Promise.allSettled` for parallel toggle calls — no await-in-loop |
| QR-002: All queries must have limits | Yes | Phase 4 backend queries all use `.limit(1)` including COUNT query |
| QR-003: No raw parseInt | No | No parseInt usage |
| QR-005: BoundedMap for caches | No | No Maps used |
| QR-009: No empty catch | No | All catches have error handling; Phase 2 returns to `confirming` on transient errors |
| QR-013: Centralized config | No | No env access added |
| QR-014: Don't conflate distinct states | Yes | Phase 2 adds `confirming` vs `submitting` (with token retained); Phase 4 adds `preview` vs `accepting` vs `declined` vs `already-member` |

## ESLint Rules Compliance

| ESLint Rule | Passes? | Notes |
|-------------|---------|-------|
| `tinyops/no-parseint-without-validation` | Yes | No parseInt |
| `tinyops/no-unbounded-query` | Yes | All new queries bounded with `.limit(1)` |
| `tinyops/no-await-in-loop` | Yes | Phase 5 uses `Promise.allSettled` (not sequential await); no other loops with await |
| `tinyops/no-new-map-without-bounded` | Yes | No new Maps |
| `no-restricted-syntax` (process.env) | Yes | No direct env access |
| `no-restricted-syntax` (empty catch) | Yes | All catches handle errors |

## Changelog

**Include entry:** Yes
**Reason:** These are user-visible bug fixes affecting critical flows (signup, billing, account management)
**Category:** fix
**Draft title:** "Fix broken interactions across invite, billing, and settings flows"
**Draft summary:** "Fixed 7 broken user interactions including dead upgrade button, auto-firing account deletion, wrong signup routing, missing invite confirmation, broken deploy safety toggles, and state management issues."

## Migration Notes

- **Phase 4** adds a new API endpoint (`GET /api/team/invitations/preview`). This is additive — no breaking changes to existing endpoints.
- **Phase 4** uses `invitedBy` (UUID) from `teamInvitations` and JOINs with `users` table to resolve the inviter's email. No schema changes needed.
- **Phase 4** OrgGuard passes implicitly for the preview endpoint (no `orgId` in params/body) — same pattern as `acceptInvitation`. No decorator or bypass needed.
- No database migrations required for any phase.

## References

- Original ticket: GitHub issue #441
- Working upgrade pattern: `apps/web/src/components/settings/billing-tab.tsx:189`
- Working toggle pattern: `apps/web/src/app/(dashboard)/dashboard/pr-health/settings/page.tsx:199`
- Working retry pattern: `apps/web/src/app/transfer-undo/page.tsx:129-136`
- use-upgrade hook: `apps/web/src/hooks/use-upgrade.ts`
- API client: `apps/web/src/lib/api-client.ts`
- RuleConfigCard: `apps/web/src/components/pr-health/rule-config-card.tsx`
