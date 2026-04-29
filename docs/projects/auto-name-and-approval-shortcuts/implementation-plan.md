## AI Context Summary

- **Purpose**: Implement auto-generated policy names from conditions (#151) and approval keyboard shortcuts with queue page (#105)
- **Use When**: Building either feature, or extending the approval/policy-creation UX
- **Key Components**: `generatePolicyName` utility, policy wizard Step 4 integration, `ApprovalSummary` type, `/approvals` queue page, `useApprovalShortcuts` hook, `Kbd` component, `ApprovalCard` component
- **Critical Dependencies**: `@tinyops/shared` (types, constants), existing approval system (schema, API, `ApprovalBanner`), sidebar navigation, Sonner toasts, Framer Motion
- **Common Patterns**: Framer Motion `fadeIn`/`staggerItem`, Sonner `toast.success()`, `usePoll` hook for polling, `usePermissions` for role checks, `apiClient` for API calls
- **Related Files**: `apps/web/src/app/(dashboard)/policies/new/page.tsx`, `apps/web/src/components/approvals/`, `packages/shared/src/constants/policy-checks.ts`, `apps/api/src/modules/approvals/`
- **Review History**: v4 — all findings from 3 iterations of senior, consumer, UX, and validation reviews resolved (0 blockers, 0 high, 0 medium, 0 low).

# Auto-generate Policy Name & Approval Keyboard Shortcuts

**Issues**: #151, #105
**Branch**: `feature/auto-generate-policy-name-and-approval-shortcuts`

## Skills To Be Used

- **manage-tests**: Use when implementing test files in Phase 1 and Phase 3

## Overview

Two features that improve power-user efficiency in TinyOps:

1. **#151 (Phase 1)**: Auto-generate a policy name slug from the conditions defined in Step 2 of the policy creation wizard, pre-filling the name field on Step 4. Low effort, high polish.

2. **#105 (Phases 2-4)**: Build a dedicated `/approvals` queue page with Gmail/Superhuman-style keyboard shortcuts (A/D/N/P) for rapid triage. The queue page is a prerequisite that makes shortcuts meaningful.

## Current State Analysis

### Policy Wizard (Step 4)
- `apps/web/src/app/(dashboard)/policies/new/page.tsx` — 4-step wizard
- Step 4 renders a name `<input>` with `placeholder="e.g. require-tests"` (line 305-316)
- Templates pre-fill name via `setName(template.name)` on line 108
- Name validation: 2-64 chars, starts with letter/number, regex `^[a-zA-Z0-9][a-zA-Z0-9 _-]*$` (lines 124-135)
- `conditions` state is an array of `{ provider, check, operator, value }` objects (line 52)
- `logic` state is `'and' | 'or'` (line 51)

### Approval System
- **DB schema**: `approvals` table with `id`, `org_id`, `rule_id`, `requested_by`, `action_type`, `status` (pending/approved/denied/expired), `notes`, `rule_snapshot`, `expires_at` — `packages/db/src/schema/approvals.ts`
- **API**: Full CRUD at `/api/approvals` — list (with status filter + pagination), approve, deny, retry, pending count — `apps/api/src/modules/approvals/approvals.controller.ts`
- **UI**: `ApprovalBanner` for inline rule-page display, `ApprovalModal` for requesting — `apps/web/src/components/approvals/`
- **Sidebar**: Already polls `getPendingApprovalCount()` every 60s and shows badge on "Audit Log" item — `apps/web/src/components/dashboard/sidebar.tsx`
- **API client**: `getApprovals(status?)`, `approveRequest(id, comment?)`, `denyRequest(id, comment?)`, `getPendingApprovalCount()` — `apps/web/src/lib/api-client.ts`

### Shared Package
- `CHECK_CATEGORIES` maps check names to types (numeric/list/string) — `packages/shared/src/constants/policy-checks.ts`
- `OPERATORS_BY_CATEGORY` maps category to valid operators
- `VALUE_HINTS` provides example values per check
- `Operator` type: `gt | lt | eq | gte | lte | contains | not_contains | matches | none_match | any_match | is_empty | is_not_empty`
- No existing name generation utility; `generateSlug()` exists in `apps/web/src/lib/auth.ts` but is org-name-specific

### Key Discoveries
- The wizard already has keyboard handling (Enter/Cmd+Enter) with input-field guards at lines 178-199 — reuse this pattern for approval shortcuts
- `usePoll` hook supports enabled/disabled polling and stale detection but does NOT respect `document.hidden` — the queue page must add a visibility guard to avoid background network calls
- `usePermissions` hook provides `canApprove`-equivalent via role checks
- Framer Motion `StaggerList`/`StaggerItem` in `motion.tsx` — use for queue card list
- Sonner toasts support `action` property for undo buttons
- The approval API already supports listing by status (`getApprovals('pending')`) and pagination
- `apiClient.getApprovals()` returns `{ data: unknown[] }` — must add an `ApprovalSummary` type to `@tinyops/shared` and update the return type before the queue page can compile
- The API returns `requestedBy` as a UUID — the queue page must resolve requester display names via the existing team members endpoint

## What We're NOT Doing

- Changing the approval database schema or API endpoints (they're sufficient)
- Building a full command palette (`Cmd+K`) — shortcuts are scoped to the approvals context only
- Adding email/push notifications for approvals (separate issue #104)
- Comments on approvals (separate issue #102)
- Sound/haptic feedback — not aligned with devtool restraint brand
- Undo for approve/deny (approval actions are logged and auditable, not reversible by design — the approval system already records `resolved_by` and `resolved_at`)
- Pagination for the queue page (the API supports it but current approval volume is low; document as known limitation for v2 if orgs exceed 50+ pending approvals)
- Comment field on quick approve/deny from queue (API supports `comment?` param but the queue is for rapid triage — comments slow the flow; follow-up issue for optional inline comments)

---

## Phase 1: Auto-generate Policy Name from Conditions (#151)

### Overview
Add a `generatePolicyName()` utility to `@tinyops/shared` and wire it into the policy wizard. When Step 4 renders and the name field is empty (and no template was used), the field pre-fills with a generated slug. A subtle helper text says "Suggested from your conditions" and disappears after the first edit.

### Implementation

#### 1. Name Generation Utility
**File**: `packages/shared/src/utils/generate-policy-name.ts` (new)

```typescript
interface NameableCondition {
  provider: string;
  check: string;
  operator: string;
  value: string;
}

const CHECK_SHORT_NAMES: Record<string, string> = {
  'pr.lines_changed': 'lines',
  'pr.files': 'files',
  'pr.labels': 'labels',
  'pr.review_status': 'review',
  'pr.age': 'age',
  'repo.open_prs': 'open-prs',
  'billing.mtd': 'spend',
  'billing.projected': 'projected-spend',
};

const OPERATOR_PREFIXES: Record<string, string> = {
  lte: 'max',
  lt: 'under',
  gte: 'min',
  gt: 'over',
  eq: 'exact',
  contains: 'with',
  not_contains: 'without',
  any_match: 'require',
  none_match: 'no',
  is_empty: 'no',
  is_not_empty: 'has',
  matches: 'match',
};

const NAME_REGEX = /^[a-zA-Z0-9][a-zA-Z0-9 _-]*$/;

export function generatePolicyName(
  conditions: NameableCondition[],
  logic: 'and' | 'or',
): string {
  const valid = conditions.filter(c => c.provider && c.check && c.operator);
  if (valid.length === 0) return '';

  const first = buildSlugForCondition(valid[0]);
  if (!first) return '';

  let slug: string;
  if (valid.length === 1) {
    slug = truncateSlug(first);
  } else if (valid.length === 2) {
    const second = buildSlugForCondition(valid[1]);
    const combined = `${first}-${logic}-${second}`;
    slug = combined.length <= 40 ? truncateSlug(combined) : truncateSlug(`${first}-and-1-more`);
  } else {
    slug = truncateSlug(`${first}-and-${valid.length - 1}-more`);
  }

  // Defensive guard: return empty if generated name fails validation
  if (!slug || !NAME_REGEX.test(slug)) return '';
  return slug;
}

function buildSlugForCondition(c: NameableCondition): string {
  const checkName = CHECK_SHORT_NAMES[c.check] || c.check.split('.').pop() || 'check';
  const prefix = OPERATOR_PREFIXES[c.operator] || '';

  if (c.value && !isNaN(Number(c.value))) {
    return `${prefix}-${c.value}-${checkName}`;
  }

  if (['any_match', 'none_match'].includes(c.operator) && c.value) {
    const valueSlug = c.value
      .replace(/\*\./g, '')
      .replace(/\.\*/g, '')
      .replace(/[^a-zA-Z0-9-]/g, '-')
      .replace(/-+/g, '-')
      .replace(/^-|-$/g, '');
    return `${prefix}-${valueSlug}`;
  }

  if (['is_empty', 'is_not_empty'].includes(c.operator)) {
    return `${prefix}-${checkName}`;
  }

  if (c.value) {
    const valueSlug = c.value
      .toLowerCase()
      .replace(/[^a-z0-9-]/g, '-')
      .replace(/-+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 20);
    return `${prefix}-${valueSlug}-${checkName}`;
  }

  return `${prefix}-${checkName}`;
}

function truncateSlug(slug: string): string {
  const cleaned = slug
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');

  if (cleaned.length <= 64) return cleaned;

  // Truncate at last hyphen before 64 chars to avoid mid-word cuts
  const truncated = cleaned.slice(0, 64);
  const lastHyphen = truncated.lastIndexOf('-');
  return lastHyphen > 10 ? truncated.slice(0, lastHyphen) : truncated;
}
```

**Expected outputs:**

| Condition(s) | Generated Name |
|---|---|
| `pr.lines_changed <= 500` | `max-500-lines` |
| `pr.files any_match *.test.*` | `require-test` |
| `pr.labels contains bug` | `with-bug-labels` |
| `pr.review_status eq approved` | `exact-approved-review` |
| `pr.labels is_not_empty` | `has-labels` |
| `pr.lines_changed <= 500 AND pr.files any_match *.test.*` | `max-500-lines-and-require-test` |
| 3 conditions (lines + files + labels) | `max-500-lines-and-2-more` |

#### 2. Export from Shared Package
**File**: `packages/shared/src/index.ts`
**Change**: Add `export * from './utils/generate-policy-name';`

#### 3. Wire into Policy Wizard
**File**: `apps/web/src/app/(dashboard)/policies/new/page.tsx`
**Changes**:

Add state and import:
```typescript
import { generatePolicyName } from '@tinyops/shared';

// Inside component, after existing state declarations:
const [nameManuallyEdited, setNameManuallyEdited] = useState(false);
const [wasAutoGenerated, setWasAutoGenerated] = useState(false);
```

Clear `templateId` when the user changes policy type manually (prevents stale template state from permanently suppressing auto-generation):
```typescript
// In the PolicyTypePicker onChange handler (currently just `setPolicyType`):
onChange={(type) => {
  setPolicyType(type);
  setTemplateId(undefined); // Clear template association on manual type change
}}
```
Note: `handleSelectTemplate` already sets `templateId` when a template is chosen. This change ensures that if a user selects a template, then goes back and picks a different type manually, the template lock is released.

Add generation effect — regenerates on Step 4 entry if the user hasn't manually edited:
```typescript
useEffect(() => {
  if (step !== 4) return;
  if (nameManuallyEdited) return; // User typed something — never overwrite
  if (templateId && !wasAutoGenerated) return; // Template name, not auto-generated — preserve

  const generated = generatePolicyName(
    conditions.filter(c => c.provider && c.check && c.operator),
    logic,
  );
  if (generated) {
    setName(generated);
    setWasAutoGenerated(true);
  } else if (!name.trim()) {
    // No valid conditions — leave field empty with placeholder
  }
}, [step, conditions, logic]); // Re-runs when conditions/logic change AND user is on step 4
// ESLint: name and nameManuallyEdited are intentionally excluded — they are checked but not triggers
```

This handles:
- First visit to Step 4 with empty name → generates
- Return to Step 4 after changing conditions (without editing name) → regenerates with new conditions
- User manually edited name then returns → `nameManuallyEdited` is true, skips generation
- Template name → preserved unless user went back and changed conditions (then `wasAutoGenerated` tracks it)

Modify name input `onChange`:
```typescript
onChange={(e) => {
  setName(e.target.value);
  setNameError('');
  if (!nameManuallyEdited) setNameManuallyEdited(true);
  if (wasAutoGenerated) setWasAutoGenerated(false);
}}
```

Add `autocomplete="off"` to the name input to prevent browser autofill interference.

Add `aria-describedby` to the name input when auto-generated helper text is visible:
```tsx
<input
  type="text"
  placeholder="e.g. require-tests"
  autoComplete="off"
  aria-describedby={wasAutoGenerated ? 'name-hint' : undefined}
  value={name}
  onChange={/* ... */}
/>
{wasAutoGenerated && (
  <p id="name-hint" className="text-2xs text-content-tertiary mt-1">
    Suggested from your conditions
  </p>
)}
{!wasAutoGenerated && !name && (
  <p className="text-2xs text-content-tertiary mt-1">
    Shown on GitHub commit statuses and in your policy list
  </p>
)}
```

### Tests (TDD)

#### Unit Tests
**File**: `packages/shared/src/utils/generate-policy-name.test.ts` (new)

| Test | What to verify |
|------|----------------|
| Single numeric condition | `pr.lines_changed lte 500` → `max-500-lines` |
| Single pattern condition | `pr.files any_match *.test.*` → `require-test` |
| Single string condition | `pr.labels contains bug` → `with-bug-labels` |
| Boolean-like condition | `pr.labels is_not_empty` → `has-labels` |
| Two conditions under 40 chars | Joins with logic operator (`and`/`or`) |
| Two conditions over 40 chars | Falls back to `first-and-1-more` |
| Three+ conditions | `first-and-N-more` format |
| Empty conditions array | Returns `''` |
| Incomplete conditions (missing operator) | Filtered out, returns `''` if none valid |
| Long glob patterns | Truncated cleanly at word boundaries, under 64 chars |
| Unknown check name | Falls back to last segment of check key |
| Unknown operator | Uses empty prefix, still generates a valid slug |
| Output always passes name regex | `^[a-zA-Z0-9][a-zA-Z0-9 _-]*$` |

### Success Criteria

#### Automated Verification
- [x] `pnpm --filter @tinyops/shared test` — all `generate-policy-name.test.ts` tests pass
- [x] `pnpm --filter @tinyops/shared build` — compiles without errors
- [x] `pnpm --filter @tinyops/web build` — type-checks clean (pre-existing @tinyops/db error unrelated)

#### Manual Verification
- [ ] Create a policy with a single condition → name auto-fills on Step 4
- [ ] Create a policy with 2 conditions → name shows `first-and-second` or `first-and-1-more`
- [ ] Create a policy from a template → name is template name, not auto-generated
- [ ] Type a custom name on Step 4, go back to Step 2, change conditions, return to Step 4 → custom name preserved
- [ ] Clear the name field manually → field stays empty (no re-generation)
- [ ] Helper text "Suggested from your conditions" appears for auto-generated names
- [ ] Helper text disappears after first keystroke in name field

---

## Phase 2: Approval Queue Page

### Overview
Build a dedicated `/approvals` route that lists all pending approvals in a triage-ready layout. This page is the prerequisite that makes keyboard shortcuts meaningful — without a queue, N/P navigation has no context.

### Implementation

#### 0. Add `ApprovalSummary` Type and Update API Client
The `apiClient.getApprovals()` returns `{ data: unknown[] }` which will cause TypeScript compilation errors when accessing approval properties. This must be fixed first.

**File**: `packages/shared/src/types/approval.ts` (new)
```typescript
export interface ApprovalSummary {
  id: string;
  orgId: string;
  ruleId: string;
  requestedBy: string; // UUID — resolved to display name on frontend
  actionType: string;
  status: 'pending' | 'approved' | 'denied' | 'expired' | 'approved_execution_failed';
  notes?: string | null;
  ruleSnapshot?: { name: string; mode?: string; yamlSource?: string } | null;
  expiresAt: string;
  createdAt: string;
  resolvedAt?: string | null;
  resolvedBy?: string | null;
}
```

**File**: `packages/shared/src/index.ts`
**Change**: Add `export * from './types/approval';`

**File**: `apps/web/src/lib/api-client.ts`
**Change**: Update `getApprovals` return type:
```typescript
import type { ApprovalSummary } from '@tinyops/shared';

async getApprovals(status?: string): Promise<{ data: ApprovalSummary[]; page: number; pageSize: number }> {
  // ... existing implementation
}
```

**Requester name resolution**: The queue page fetches team members via `apiClient.getTeamMembers()` on mount and builds a `Map<userId, displayName>`. The `ApprovalCard` receives `requesterName` as a resolved prop from the parent, falling back to "Team member" if the user ID is not found.

#### 1. Approval Queue Page
**File**: `apps/web/src/app/(dashboard)/approvals/page.tsx` (new)

```typescript
'use client';

// Core page structure:
// - Fetch pending approvals via usePoll(apiClient.getApprovals('pending'), 15000)
// - Track activeIndex state for keyboard focus
// - Track confirmingDenyId state for two-press deny confirmation
// - Render: header with count, card list, shortcut hint bar, empty state
```

**Layout**:
```
+----------------------------------------------------------+
| Pending Approvals (3)                    [? Shortcuts]    |
+----------------------------------------------------------+
|                                                           |
|  [ApprovalCard - active/focused]                          |
|  [ApprovalCard]                                           |
|  [ApprovalCard]                                           |
|                                                           |
+----------------------------------------------------------+
| A approve   D deny   N next   P previous   ? help        |
+----------------------------------------------------------+
```

**Key behaviors**:
- **Polling with visibility guard and optimistic protection**: Do NOT use `usePoll`'s `enabled` param for visibility (it stops the interval and skips the initial fetch — broken for pre-rendered tabs). Instead, wrap the fetch function passed to `usePoll` with a visibility + optimistic guard:
  ```typescript
  const skipNextPollRef = useRef(false);
  const currentDataRef = useRef<ApprovalSummary[]>([]);

  const fetchApprovals = async () => {
    // Skip if tab is hidden (saves network; usePoll doesn't do this natively)
    if (document.hidden) return { data: currentDataRef.current, page: 1, pageSize: 20 };
    // Skip one tick after optimistic removal to prevent zombie card flash
    if (skipNextPollRef.current) {
      skipNextPollRef.current = false;
      return { data: currentDataRef.current, page: 1, pageSize: 20 };
    }
    return apiClient.getApprovals('pending');
  };

  const { data, loading, setData, error } = usePoll(fetchApprovals, 15000);
  // Keep ref in sync for visibility guard fallback
  useEffect(() => { currentDataRef.current = data?.data ?? []; }, [data]);
  ```
  After any optimistic removal, set `skipNextPollRef.current = true` to prevent the next poll from overwriting.
- **Single source of truth for approvals state**: Use `usePoll`'s `setData` for ALL mutations (including optimistic updates) to avoid zombie cards. Do NOT maintain a separate `useState` for the approval list — `usePoll` returns `{ data, setData }` and `setData` is the only way to update the list. When an optimistic removal happens, call `setData(prev => prev.filter(...))`. When the poll ticks, it will fetch fresh data, but because the API will no longer return the approved/denied item, the lists will converge naturally.
- `activeIndex` state initialized to `0` — the first card is expanded on load so users immediately see a clear action target. Without this, all cards start collapsed and the first action is unclear.
- Click a card to select it (sets `activeIndex`, `hasInteracted`, and clears `confirmingDenyId` + timers if navigating away from a card in deny-confirmation state)
- `StaggerList`/`StaggerItem` for initial load animation
- `AnimatePresence` for card exit animation on approve/deny (`opacity: 0, y: -4`, 200ms — matches existing `fadeIn` motion convention; no `x` translation)
- Empty state: "All caught up" centered message when no pending approvals
- Loading state: skeleton cards on initial load
- Error state: when `usePoll.error` is non-null and `data` is null (initial fetch failed), show a centered error message with retry button: "Could not load approvals. [Retry]"
- Permission check: only show approve/deny buttons if user role is owner/admin (via `usePermissions`). Non-admin users see a read-only banner at the top: "You can view pending approvals but only admins and owners can approve or deny requests." This prevents confusion when cards appear without action buttons.

#### 2. Approval Card Component
**File**: `apps/web/src/components/approvals/approval-card.tsx` (modify existing or new)

**Props**:
```typescript
interface ApprovalCardProps {
  approval: {
    id: string;
    status: string;
    actionType: string;
    notes?: string | null;
    expiresAt: string;
    requestedBy: string;
    createdAt: string;
    ruleSnapshot?: { name: string } | null;
  };
  requesterName?: string;
  isActive: boolean;
  isConfirmingDeny: boolean;
  showShortcuts: boolean;
  canApprove: boolean;
  onApprove: () => void;
  onDeny: () => void;
  onSelect: () => void;
}
```

**Visual treatment**:
- Active card: `border-accent/40 bg-accent/[0.03] ring-1 ring-accent/20` — expanded with action buttons visible
- Inactive card: `border-edge bg-surface-secondary/30 hover:border-edge-secondary` — collapsed (no buttons)
- Confirming deny state: `border-warning/40 bg-warning/[0.03]` with context-aware button text — "Press D to confirm" if last interaction was keyboard, "Click again to confirm" if last interaction was mouse. Track `lastInputMethod` via a `pointerdown` listener (`setLastInputMethod('mouse')`) and keydown (`setLastInputMethod('keyboard')`).
- Uses existing `Button` component with `sm` size
- Shows rule name (from `ruleSnapshot.name` or approval metadata), action consequence (e.g., "Will set rule to live mode" derived from `actionType` + `ruleSnapshot.mode`), requester, relative time, notes, time remaining

#### 3. Shortcut Hint Bar
**File**: `apps/web/src/components/approvals/shortcut-bar.tsx` (new)

Sticky bar at bottom of queue — stays visible even when scrolling through long approval lists:
```tsx
<div className="sticky bottom-0 bg-surface-primary/80 backdrop-blur-sm hidden sm:flex items-center justify-center gap-6 py-3 border-t border-edge mt-4">
  <span className="flex items-center gap-1.5 text-2xs text-content-tertiary">
    <Kbd>A</Kbd> approve
  </span>
  {/* D, N, P, ? entries */}
</div>
```

Note: `hidden sm:flex` hides the bar on mobile where keyboard shortcuts are not applicable.

#### 4. Kbd Component
**File**: `apps/web/src/components/ui/kbd.tsx` (new)

```typescript
export function Kbd({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <kbd className={cn(
      'inline-flex h-5 min-w-[20px] items-center justify-center rounded',
      'border border-edge bg-surface-tertiary px-1.5',
      'text-2xs font-mono font-medium text-content-tertiary',
      className,
    )}>
      {children}
    </kbd>
  );
}
```

#### 5. Sidebar Navigation Update
**File**: `apps/web/src/components/dashboard/sidebar.tsx`
**Changes**:
- Add "Approvals" nav item under the Tools section, between "Activity" and "Audit Log"
- Move the existing pending approval count badge from "Audit Log" to "Approvals"
- Route: `/approvals`
- Icon: `Shield` (from lucide-react, matches approval semantics)

### Tests (TDD)

#### Unit Tests
- `Kbd` component renders correctly with various children
- `ApprovalCard` renders active vs inactive states
- `ApprovalCard` shows/hides action buttons based on `isActive` and `canApprove`
- `ApprovalCard` shows deny confirmation state when `isConfirmingDeny` is true

#### Integration Tests
- Approvals page renders loading skeleton, then card list
- Empty state renders when no pending approvals
- Clicking a card makes it active

### Success Criteria

#### Automated Verification
- [ ] `pnpm --filter @tinyops/web build` — compiles without errors
- [ ] Unit tests pass

#### Manual Verification
- [ ] Navigate to `/approvals` — page loads with pending approvals
- [ ] Empty state shows when no pending approvals
- [ ] Clicking a card expands it with approve/deny buttons
- [ ] Approve/deny buttons work (click-based)
- [ ] Sidebar shows "Approvals" with pending count badge
- [ ] Cards refresh automatically (15s polling)

---

## Phase 3: Keyboard Shortcuts Hook & Integration

### Overview
Add keyboard shortcut handling to the approvals queue page with input-field guards, two-press deny confirmation, auto-advance, and optimistic updates with rollback.

### Implementation

#### 1. Keyboard Shortcuts Hook
**File**: `apps/web/src/hooks/use-approval-shortcuts.ts` (new)

```typescript
interface UseApprovalShortcutsOptions {
  enabled: boolean;
  onApprove: () => void;
  onDeny: () => void;
  onNext?: () => void;
  onPrevious?: () => void;
  onHelp?: () => void;
}
// When a handler is undefined, the hook does NOT call preventDefault for that key —
// the browser/OS default behavior is preserved.

export function useApprovalShortcuts(options: UseApprovalShortcutsOptions) {
  // Input-field guard: skip if focus is in input/textarea/select/contenteditable
  // Modifier guard: skip if Cmd/Ctrl/Alt/Shift held
  // Case-insensitive key matching
  // Keys: a → onApprove, d → onDeny, n → onNext, p → onPrevious, ? → onHelp
}
```

**Guards** (critical safety — mirrors pattern at `policies/new/page.tsx:179-186`):
```typescript
const target = e.target as HTMLElement;
if (
  target instanceof HTMLInputElement ||
  target instanceof HTMLTextAreaElement ||
  target instanceof HTMLSelectElement ||
  target.isContentEditable
) return;

if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
```

#### 2. Wire Shortcuts into Queue Page
**File**: `apps/web/src/app/(dashboard)/approvals/page.tsx`
**Changes**:

**Interaction activation guard** — prevents accidental approve/deny before user has engaged with the queue:
```typescript
const [hasInteracted, setHasInteracted] = useState(false);
const prevDataLengthRef = useRef(0);

// Set to true on first N/P keypress OR click on any card
// A/D shortcuts only fire when hasInteracted is true
// This means: user must press N, P, or click a card before A/D activate
// If A/D is pressed before interaction, the active card briefly pulses its border
// (200ms accent/40 flash) as a subtle hint that the card needs to be selected first

// Reset hasInteracted when queue goes from empty to populated (new items arrive while idle)
useEffect(() => {
  const currentLength = data?.length ?? 0;
  if (prevDataLengthRef.current === 0 && currentLength > 0) {
    setHasInteracted(false);
  }
  prevDataLengthRef.current = currentLength;
}, [data?.length]);
```

The `useApprovalShortcuts` hook receives `enabled: canApprove && hasInteracted && !isHelpOpen` for A/D, and `enabled: canApprove && !isHelpOpen` for N/P. The `?` key toggles help regardless of other state. The `isHelpOpen` guard is necessary because `window.addEventListener('keydown')` fires even when a focus trap is active on the help dialog — focus traps prevent Tab-out but do not intercept global keydown listeners.

**Action debounce** (correctness requirement, not polish — prevents double-actions on rapid keypresses):
```typescript
const actionInFlightRef = useRef(false);

// Before any approve/deny handler:
if (actionInFlightRef.current) return;
actionInFlightRef.current = true;
setTimeout(() => { actionInFlightRef.current = false; }, 300);
```

**Approve handler** — optimistic update via `usePoll.setData` (single source of truth, no zombie cards):
```typescript
const handleApprove = async (approvalId: string) => {
  if (actionInFlightRef.current) return;
  actionInFlightRef.current = true;
  setTimeout(() => { actionInFlightRef.current = false; }, 300);

  // Snapshot for rollback
  const currentData = data; // from usePoll
  const index = currentData.findIndex(a => a.id === approvalId);
  const removed = currentData[index];

  // Optimistic: remove via usePoll's setData (single source of truth)
  const filtered = currentData.filter(a => a.id !== approvalId);
  setData({ data: filtered, page: 1, pageSize: 20 });

  // Advance index: use filtered array length, not stale closure
  setActiveIndex(prev => Math.min(prev, Math.max(0, filtered.length - 1)));

  setAnnouncement(`Approved. ${filtered.length > 0 ? `Showing: ${filtered[Math.min(index, filtered.length - 1)]?.ruleSnapshot?.name}` : 'Queue empty.'}`);

  try {
    await apiClient.approveRequest(approvalId);
    toast.success(`"${removed.ruleSnapshot?.name || 'Request'}" approved`);
  } catch (e) {
    // Rollback: re-insert at original position, track highlight separately (avoids type pollution)
    setData(prev => {
      const copy = [...prev.data];
      copy.splice(index, 0, removed);
      return { ...prev, data: copy };
    });
    setActiveIndex(index);
    setRolledBackIds(prev => new Set(prev).add(removed.id));
    toast.error(formatErrorForUser(e));
    // Clear highlight after 2s
    setTimeout(() => {
      setRolledBackIds(prev => {
        const next = new Set(prev);
        next.delete(removed.id);
        return next;
      });
    }, 2000);
  }

  // Set skipNextPollRef to prevent zombie card flash
  skipNextPollRef.current = true;
};
```

**Deny handler** — two-press confirmation with Escape to cancel:
```typescript
const handleDeny = (approvalId: string) => {
  if (actionInFlightRef.current) return;

  if (confirmingDenyId === approvalId) {
    // Second press — execute
    actionInFlightRef.current = true;
    setTimeout(() => { actionInFlightRef.current = false; }, 300);
    clearTimeout(confirmTimeoutRef.current);
    setConfirmingDenyId(null);
    executeDeny(approvalId);
  } else {
    // First press — enter confirmation state with visual countdown
    setConfirmingDenyId(approvalId);
    setDenyCountdown(3);
    // Countdown timer: update every second
    const countdownInterval = setInterval(() => {
      setDenyCountdown(prev => prev - 1);
    }, 1000);
    confirmTimeoutRef.current = setTimeout(() => {
      clearInterval(countdownInterval);
      setConfirmingDenyId(null);
      setDenyCountdown(0);
    }, 3000);
    // Store interval ref for cleanup on Escape
    countdownIntervalRef.current = countdownInterval;
  }
};

// Escape handler in useApprovalShortcuts:
// case 'escape': if confirmingDenyId, clear it + clear timeout + clear countdown
```

**Cleanup on unmount** — prevent dangling timers:
```typescript
useEffect(() => {
  return () => {
    clearTimeout(confirmTimeoutRef.current);
    clearInterval(countdownIntervalRef.current);
  };
}, []);
```

**N/P navigation with scroll-into-view** — ensures active card is always visible on long lists:
```typescript
const cardRefs = useRef<Map<number, HTMLElement>>(new Map());

const handleNext = () => {
  setHasInteracted(true);
  setConfirmingDenyId(null); // Clear orphaned deny confirmation on navigation
  clearTimeout(confirmTimeoutRef.current);
  clearInterval(countdownIntervalRef.current);
  setActiveIndex(prev => {
    const next = Math.min(prev + 1, (data?.length ?? 1) - 1);
    requestAnimationFrame(() => {
      cardRefs.current.get(next)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    });
    return next;
  });
};
// handlePrevious is symmetric (Math.max(prev - 1, 0))
```

**First-visit discoverability toast** — shown once via localStorage, delayed 1.5s to avoid competing with page orientation:
```typescript
const hasData = (data?.data?.length ?? 0) > 0;

useEffect(() => {
  if (!hasData) return;
  const key = 'tinyops:approvals-shortcuts-seen';
  if (localStorage.getItem(key)) return;

  const timer = setTimeout(() => {
    toast('Pro tip: Use keyboard shortcuts to process approvals faster. Press ? for help.', {
      duration: 6000,
    });
    localStorage.setItem(key, '1');
  }, 1500);

  return () => clearTimeout(timer);
}, [hasData]);
```

**Screen reader announcements**:
```tsx
<div aria-live="polite" aria-atomic="true" className="sr-only">
  {announcement}
</div>
```

#### 3. Shortcut Help Overlay
**File**: `apps/web/src/components/approvals/shortcut-help.tsx` (new)

Modal overlay triggered by `?` key or clicking "Shortcuts" button:
```
+--------------------------------------------+
|  Keyboard Shortcuts              [Esc]     |
+--------------------------------------------+
|                                            |
|  Approvals                                 |
|  A     Approve current request             |
|  D     Deny (press twice to confirm)       |
|  N     Next pending approval               |
|  P     Previous approval                   |
|  ?     Toggle this help                    |
|                                            |
+--------------------------------------------+
```

Uses `role="dialog"` with `aria-label="Keyboard shortcuts"` (NOT `alertdialog` — this is informational, not destructive). Lightweight implementation: backdrop with `onClick` to close, Escape to close, focus trap. Does not extend `confirmation-modal.tsx` which has destructive-action semantics.

#### 4. Shortcuts on Existing ApprovalBanner
**File**: `apps/web/src/app/(dashboard)/rules/[id]/page.tsx`
**Changes**: Add `useApprovalShortcuts` when a pending approval banner is visible:

```typescript
useApprovalShortcuts({
  enabled: !!pendingApproval && canApprove,
  onApprove: () => handleApproveFromBanner(),
  onDeny: () => handleDenyFromBanner(),
  // N/P/? not registered in single-item context — avoids consuming key events with preventDefault for no reason
  onNext: undefined,
  onPrevious: undefined,
  onHelp: undefined,
});
```

The hook must be updated to skip `preventDefault` for keys whose handler is `undefined` — only prevent default when a handler will actually run.

### Tests (TDD)

#### Unit Tests
**File**: `apps/web/src/hooks/use-approval-shortcuts.test.ts` (new)

| Test | What to verify |
|------|----------------|
| Calls `onApprove` when A is pressed | Happy path |
| Calls `onDeny` when D is pressed | Happy path |
| Calls `onNext` when N is pressed | Happy path |
| Calls `onPrevious` when P is pressed | Happy path |
| Does NOT fire when focus is in an `<input>` | Input guard |
| Does NOT fire when focus is in a `<textarea>` | Input guard |
| Does NOT fire when Cmd/Ctrl is held | Modifier guard |
| Does NOT fire when `enabled` is false | Disabled state |
| Case-insensitive (A and a both work) | Caps Lock safety |

### Success Criteria

#### Automated Verification
- [ ] `pnpm --filter @tinyops/web test` — all shortcut hook tests pass
- [ ] `pnpm --filter @tinyops/web build` — compiles without errors

#### Manual Verification
- [ ] On `/approvals`: press A → approval is processed, card exits, next card auto-focuses
- [ ] On `/approvals`: press D once → card shows "Press D to confirm" state with warning tint
- [ ] Press D again within 3s → denial executes
- [ ] Wait 3s after first D → confirmation resets
- [ ] Press N/P → focus moves between cards
- [ ] Type in any input field → shortcuts do NOT fire
- [ ] Press `?` → shortcut help overlay appears
- [ ] Press Escape → help overlay closes
- [ ] On rule detail page with approval banner: A/D shortcuts work
- [ ] After approve/deny API error → card rolls back to original position, error toast shows
- [ ] Screen reader announces action results via aria-live region

---

## Phase 4: Polish & Edge Cases

### Overview
Handle the edge cases identified in all three reviews: expired approvals, concurrent resolution by another admin, empty queue celebration, and responsive/accessibility polish.

### Implementation

#### 1. Expired Approval Handling
**File**: `apps/web/src/components/approvals/approval-card.tsx`
**Changes**:
- Compare `expiresAt` to current time on render
- If expired: show "Expired" badge, disable approve/deny buttons, grey out card
- If expires within 1 hour: show time remaining in warning color

#### 2. Concurrent Resolution ("Already handled")
**File**: `apps/web/src/app/(dashboard)/approvals/page.tsx`
**Changes**:
- On approve/deny API **400** (not 409 — the API throws `BadRequestException` for already-resolved approvals) with message containing "not pending": show inline "Already handled" on the card instead of error toast, then auto-remove after 2s
- On poll refresh: if an item disappears from the server response, smoothly animate it out (another admin resolved it) — this happens naturally since `usePoll.setData` is replaced with fresh server data

#### 3. Empty Queue State
**File**: `apps/web/src/app/(dashboard)/approvals/page.tsx`
**Changes**:
```tsx
{data.length === 0 && !loading && (
  <div className="flex flex-col items-center justify-center py-16 text-center">
    <Check className="h-8 w-8 text-success mb-3" />
    <p className="text-sm font-medium text-content-primary">All caught up</p>
    <p className="text-xs text-content-tertiary mt-1">No pending approvals</p>
    <Link href="/rules" className="text-xs text-accent hover:text-accent-muted transition-colors mt-3">
      View all rules
    </Link>
  </div>
)}
```

#### 4. Accessibility
**File**: `apps/web/src/app/(dashboard)/approvals/page.tsx`
**Changes**:
- Approval list: `<ul tabIndex={0} ref={listRef}>` with `aria-label="Pending approvals"` and `outline-none focus-visible:ring-2 focus-visible:ring-accent/50` (NOT `role="listbox"` — cards contain interactive buttons which violates `option` semantics). `tabIndex={0}` is required for programmatic focus and keyboard-only access.
- Each card: `<li>` with `aria-current="true"` on the active card (instead of `aria-selected` which requires `option` role)
- `aria-live="polite"` region for announcing action results ("Approved. Showing next: [rule name]")
- Active card has `focus-visible:ring-2 focus-visible:ring-accent/50` matching existing pattern
- Arrow keys (Up/Down) move between cards within the list (standard list navigation)
- Tab exits the list to the next focusable element (standard Tab behavior — does NOT move between cards)
- Enter activates approve on focused card (primary action)
- `prefers-reduced-motion`: card exits use opacity-only (no y translation)
- Programmatic focus: on initial load, focus the list container so keyboard-only users see the focus ring immediately

#### 5. Rollback Visual Highlight
**File**: `apps/web/src/components/approvals/approval-card.tsx`
**Changes**:
- The queue page tracks `rolledBackIds: Set<string>` state (separate from approval data — avoids type pollution on `ApprovalSummary`)
- `ApprovalCard` receives `isRolledBack: boolean` prop from the parent (derived from `rolledBackIds.has(approval.id)`)
- Rolled-back cards show a brief `bg-warning/5` highlight that fades over 2s, plus an `aria-live` announcement: "Action failed. [Rule name] restored to queue."
- This prevents the jarring "card reappears with no explanation" experience

#### 6. Responsive
**File**: `apps/web/src/app/(dashboard)/approvals/page.tsx`
**Changes**:
- Shortcut hint bar hidden on mobile (`hidden sm:flex` — already specified in shortcut-bar.tsx)
- Cards are fully clickable/tappable without keyboard
- Touch users never see shortcut hints on buttons (only visible when `showShortcuts` from a keyboard interaction detection flag)

### Tests (TDD)

#### Unit Tests
- Expired card renders "Expired" badge and disabled buttons
- Empty queue renders "All caught up" state
- Action debounce prevents rapid double-actions

### Success Criteria

#### Automated Verification
- [ ] `pnpm --filter @tinyops/web build` — compiles without errors
- [ ] All existing tests still pass

#### Manual Verification
- [ ] Expired approval shows "Expired" badge, buttons are disabled
- [ ] Open queue in two tabs, approve in tab 1 → tab 2 removes the item on next poll
- [ ] Process all approvals → "All caught up" empty state appears
- [ ] Rapid key presses (A then N within 100ms) → only approve fires, N is ignored
- [ ] Tab through cards → focus ring visible on each
- [ ] Reduce motion enabled → card exits fade only, no slide
- [ ] On mobile (responsive mode) → shortcut bar hidden, cards work with tap

---

## Testing Strategy

Tests are integrated into each phase above (TDD approach). Summary:

| Phase | Test Type | Files |
|---|---|---|
| Phase 1 | Unit | `packages/shared/src/utils/generate-policy-name.test.ts` |
| Phase 2 | Unit | Component tests for `Kbd`, `ApprovalCard` |
| Phase 3 | Unit | `apps/web/src/hooks/use-approval-shortcuts.test.ts` |
| Phase 4 | Unit | Edge case tests for expired/empty/debounce states |

**Run all**: `pnpm --filter @tinyops/shared test && pnpm --filter @tinyops/web test`

## Performance Considerations

- **Queue polling**: 15s interval via `usePoll` with a manual `document.hidden` guard in the callback (`usePoll` does NOT have this built in — `use-activity-feed.ts` has its own visibility check but that is a separate hook). The guard prevents unnecessary network calls when the tab is backgrounded.
- **Single source of truth**: All approval list mutations go through `usePoll.setData` — no separate `useState` that can drift from poll results. This prevents zombie cards (items reappearing after optimistic removal when the next poll tick fires).
- **Optimistic updates**: Approve/deny removes the card immediately without waiting for API response, so the UI feels instant. Rollback re-inserts with a highlight animation.
- **No unnecessary re-renders**: `activeIndex` and `confirmingDenyId` are primitive state — no object reference issues. `actionInFlightRef` is a ref (no re-renders).
- **Animation**: Only functional motion (card exit via `opacity: 0, y: -4`, focus transition). No decorative animations. `prefers-reduced-motion` respected throughout — card exits use opacity-only when enabled.

## File Summary

### New Files
```
packages/shared/src/types/approval.ts                        — ApprovalSummary type definition
packages/shared/src/utils/generate-policy-name.ts            — Name generation algorithm
packages/shared/src/utils/generate-policy-name.test.ts       — Unit tests
apps/web/src/app/(dashboard)/approvals/page.tsx              — Queue page
apps/web/src/hooks/use-approval-shortcuts.ts                 — Keyboard shortcut hook
apps/web/src/hooks/use-approval-shortcuts.test.ts            — Hook tests
apps/web/src/components/ui/kbd.tsx                           — Keyboard key badge
apps/web/src/components/approvals/approval-card.tsx          — Queue card (may extend existing)
apps/web/src/components/approvals/shortcut-bar.tsx           — Sticky bottom shortcut hints
apps/web/src/components/approvals/shortcut-help.tsx          — Help overlay (role="dialog")
```

### Modified Files
```
packages/shared/src/index.ts                                 — Export generatePolicyName + ApprovalSummary
apps/web/src/lib/api-client.ts                               — Type getApprovals return as ApprovalSummary[]
apps/web/src/app/(dashboard)/policies/new/page.tsx           — Wire auto-generation into Step 4
apps/web/src/components/dashboard/sidebar.tsx                — Add Approvals nav item + move badge
apps/web/src/app/(dashboard)/rules/[id]/page.tsx             — Add shortcut hook for banner
```

## References

- Business review: `.context/reviews/business-review-151-105.md`
- UX review: `.context/reviews/ux-review-151-105.md`
- Consumer review: `.context/reviews/consumer-review-151-105.md`
- Team collaboration plan: `docs/projects/team-collaboration/implementation-plan.md`
- Issue #151: https://github.com/Okekejr/tinyops/issues/151
- Issue #105: https://github.com/Okekejr/tinyops/issues/105
