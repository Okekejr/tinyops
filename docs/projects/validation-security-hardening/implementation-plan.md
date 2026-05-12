## AI Context Summary

- **Purpose**: Fix 6 validation/security gaps across auth, rules, notifications, and packs modules
- **Use When**: Implementing issue #386 — validation hardening and authorization fixes
- **Key Components**: rules.controller.ts, unsubscribe.controller.ts, account.controller.ts, auth.controller.ts, activate-pack.dto.ts, rules/[id]/page.tsx, rate-limit-config.tsx, pack-onboarding.tsx
- **Critical Dependencies**: Zod schemas, validate() utility, AppException, existing ownership check patterns, ConfirmationModal component
- **Common Patterns**: Zod schema + validate(), createdBy ownership check with orgRole bypass, ConfirmationModal component (ARIA/focus trap/exit anim), AnimatePresence for inline errors, showErrorToast() for 403s
- **Related Files**: docs/context/quality-rules.md (QR-003, QR-007), docs/context/audit-baseline.md

# Validation Gaps & Security Hardening — Implementation Plan

## Skills To Be Used

- **manage-tests**: Use when implementing test files for each phase

## Overview

Fix 6 security/validation findings from issue #386. Each fix is surgical — additive validation using existing patterns. No schema migrations, no breaking API contracts. Total estimated effort: 4-8 hours.

Priority order (from triple review consensus): P0 test() ownership → P1 unsubscribe token → P2 rate limit schema → P3 pack passthrough → P4 security config schema → P5 token normalization.

## Current State Analysis

### Key Discoveries:

- **Ownership check pattern** exists at `rules.controller.ts:175-187` — checks `rule.createdBy !== req.user.userId` with role bypass for owner/admin. Used consistently in update, toggle, setState.
- **test() endpoint** (`rules.controller.ts:418-511`) has NO ownership check, NO role guard. Any org member calls it.
- **validate() utility** at `apps/api/src/common/validate.ts:10-26` wraps `schema.safeParse()` and throws AppException with field errors.
- **Unsubscribe controller** (`unsubscribe.controller.ts:296-332`) does raw DB lookup with no format validation — relies on DB returning empty.
- **Account controller** (`account.controller.ts:32-33`) normalizes token to lowercase THEN validates — correct logic but order should validate original first.
- **Auth controller** (`auth.controller.ts:197-210`) uses inline imperative validation for security config — no Zod schema.
- **Pack DTOs** (`activate-pack.dto.ts:3-15`) all use `.passthrough()` — `activatePackSchema`, `activatePrHealthSchema`, `activateDeploySafetySchema`.
- **Frontend ConfirmationModal** component exists at `apps/web/src/components/ui/confirmation-modal.tsx` — supports `danger` and `warning` variants with accessible dialogs.
- **Frontend rate-limit-config** (`rate-limit-config.tsx:20-22`) uses raw `parseInt` with manual validation — no Zod, no presets.
- **Frontend rules/[id] page** has test button at lines 557-576, fires immediately with no confirmation.
- **Existing confirmation modals** in rules page (lines 1270-1374) use inline `motion.div` pattern for delete, watch mode, go live. These lack ARIA/focus-trap — new modals should use `ConfirmationModal` component instead (established migration path).
- **usePermissions() hook** provides `role` field and `canEditRule()` method — the correct way to check permissions on the frontend (not `user?.role` which doesn't exist in component scope).

## What We're NOT Doing

- No new API endpoints
- No database schema changes or migrations
- No refactoring of existing working validation patterns
- No changes to the rate limiter infrastructure itself
- No frontend redesign of existing working flows
- No changes to token generation logic (only validation of received tokens)

## Implementation Approach

Six phases, one per fix, in priority order. Each phase is self-contained and independently shippable. Backend fix first, then frontend enhancement.

---

## Phase 1: Rule test() Endpoint Ownership Check (P0)

### Overview
Add ownership/permission gate to the test endpoint matching the pattern used by update/toggle/setState. Add frontend confirmation modal for live rules and disable button for non-owners.

### Implementation:

#### 1. Backend — Ownership Check
**File**: `apps/api/src/modules/rules/rules.controller.ts`
**Changes**: Add ownership check after the rule existence check at line 420, before any test execution logic.

Insert after the `if (!rule)` check (currently `return { message: 'Rule not found' }` — a 200 response).

**Note on information leak**: The existing "not found" path returns 200 with a message body, while our ownership check throws 403. This allows distinguishing "rule exists but no permission" from "rule doesn't exist." This is a pre-existing pattern (same in update/toggle) and not introduced by this fix. Changing it to throw NOT_FOUND would be a separate consistency improvement out of scope here.

```typescript
const role = req.user.orgRole;
if (!['owner', 'admin'].includes(role)) {
  if (rule.createdBy !== req.user.userId) {
    throw new AppException({
      code: 'FORBIDDEN',
      message: 'Only the rule creator or admins can run test executions',
      status: HttpStatus.FORBIDDEN,
      recoverable: false,
    });
  }
}
```

This matches the existing pattern at lines 175-187 exactly:
- Uses `req.user.orgRole` (not `role` — the JWT payload field is `orgRole`)
- Uses `AppException` object constructor (not positional args)
- Admins/owners bypass the `createdBy` check entirely (no unnecessary comparison)

**Intentional divergence from update pattern**: The update endpoint (line 175) additionally blocks non-admins from editing LIVE rules (`if (rule.mode === 'live')` → FORBIDDEN). We intentionally omit this for test() because testing a live rule is the primary use case — users need to verify their live rules work. The confirmation modal on the frontend handles the "are you sure?" gate for live rules instead.

#### 2. Frontend — Confirmation Modal and Permission Gating
**File**: `apps/web/src/app/(dashboard)/rules/[id]/page.tsx`
**Changes**: 

a) Add state and derive permission from existing `usePermissions()` hook. Add `role` to the existing destructuring at line 228 (do NOT create a second hook call):
```typescript
// Update existing line 228:
const { role, canEditRule, canDeleteRule, canToggleRule, canApprove, canSetRulesLive } = usePermissions();

// Add new state:
const [showTestConfirm, setShowTestConfirm] = useState(false);
const [testRunning, setTestRunning] = useState(false);
const canTestRule = role === 'owner' || role === 'admin' || rule?.createdBy === currentUserId;
```

Also add required imports at the top of the file:
```typescript
import { Tooltip } from '@/components/ui/tooltip';
import { AlertTriangle } from 'lucide-react';
// ConfirmationModal likely already imported, verify during implementation
import { ConfirmationModal } from '@/components/ui/confirmation-modal';
```

b) Replace the inline `onClick` on the Test Run button (lines 557-576) with a permission-gated button. Conditionally wrap in `Tooltip` only when disabled (the `Tooltip` component requires `content: string` — passing `undefined` would cause a TypeScript error):

```typescript
{canTestRule ? (
  <Button
    variant="secondary"
    size="sm"
    onClick={() => {
      if (rule?.mode === 'live') {
        setShowTestConfirm(true);
      } else {
        executeTest();
      }
    }}
  >
    <Play className="h-3.5 w-3.5" />
    Test Run
  </Button>
) : (
  <Tooltip content="Only the rule creator or admins can test this rule" side="top">
    <Button
      variant="secondary"
      size="sm"
      disabled
      aria-disabled="true"
    >
      <Play className="h-3.5 w-3.5" />
      Test Run
    </Button>
  </Tooltip>
)}
```

The `Tooltip` component's outer `<span>` receives hover events even when the child button has `pointer-events-none`. Default `canTestRule` to `false` until both `rule` and session data load to prevent permission flicker.

c) Extract test execution logic into a function with 403-specific error handling:
```typescript
const executeTest = async () => {
  setTestRunning(true);
  setShowTestConfirm(false);
  setTestResult({ message: 'Running test...', loading: true });
  try {
    const result = await apiClient.testRule(ruleId) as {
      message: string;
      steps?: { label: string; status: string; detail?: string }[];
      success?: boolean;
    };
    setTestResult(result);
  } catch (e) {
    if (e instanceof Error && 'status' in e && (e as { status: number }).status === 403) {
      showErrorToast(e);
      setTestResult(null);
    } else {
      setTestResult({ message: (e as Error).message, success: false });
    }
  } finally {
    setTestRunning(false);
  }
};
```

Permission errors (403) route to `showErrorToast()` which already has "View team" recovery action — they do NOT pollute the terminal-style test result panel. Only execution failures show inline.

d) Add confirmation modal using the existing `ConfirmationModal` component (full ARIA, focus trap, escape key, exit animations, reduced motion support):
```typescript
<ConfirmationModal
  open={showTestConfirm}
  onConfirm={executeTest}
  onCancel={() => setShowTestConfirm(false)}
  title="Run a live test?"
  description={`This will execute the rule's action for real${rule?.actionConfig?.provider ? ` (${rule.actionConfig.provider})` : ''}. The test will be recorded in the activity log.`}
  confirmLabel="Run Test"
  confirmingLabel="Running..."
  confirming={testRunning}
  variant="warning"
  icon={<AlertTriangle className="h-5 w-5 text-warning" />}
  subtext={null}
/>
```

The description dynamically includes the action provider (e.g., "This will execute the rule's action for real (slack)") so users understand what side effect will occur. Uses `confirming` state to show spinner before the modal closes.

**Note**: Future tech debt — migrate existing delete/shadow/go-live inline modals to `ConfirmationModal` for consistency. Out of scope for this fix.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `rules.controller.spec.ts`: test() returns 403 when non-owner/non-admin user attempts test
- `rules.controller.spec.ts`: test() succeeds for rule creator
- `rules.controller.spec.ts`: test() succeeds for admin on any rule
- `rules.controller.spec.ts`: test() succeeds for owner on any rule

#### Integration Tests:
- POST `/api/rules/:id/test` with member token on another member's rule → 403
- POST `/api/rules/:id/test` with admin token on any rule → 200

### Success Criteria:

#### Automated Verification:
- [ ] Unit tests pass for ownership check logic
- [ ] TypeScript compiles without errors
- [ ] Linting passes

#### Manual Verification:
- [ ] Non-owner sees disabled "Test Run" button with tooltip visible on hover
- [ ] Owner/admin sees enabled "Test Run" button
- [ ] Live rule shows ConfirmationModal (warning variant) with action provider name before executing
- [ ] Shadow/disabled rules execute test immediately without modal
- [ ] Test result displays correctly after execution
- [ ] 403 error shows via showErrorToast() with recovery action — does NOT appear in test result panel
- [ ] Button starts disabled until both rule and session data load (no permission flicker)
- [ ] Modal shows "Running..." spinner state before closing

---

## Phase 2: Unsubscribe Token Format Validation (P1)

### Overview
Add hex format validation before DB query to prevent wasteful lookups. Return 400 for malformed tokens. Add client-side format check in frontend.

### Implementation:

#### 1. Backend — Format Validation
**File**: `apps/api/src/modules/notifications/unsubscribe.controller.ts`
**Changes**: Add regex check at the top of `resolveToken()` method (before line 309 DB query). Since all route handlers funnel through `resolveToken()` (verified: lines 39, 62, 85, 119, 160, 203 all call `this.resolveToken(token)`), adding validation here is sufficient — no other methods need the check.

**Token format verified**: Generation at `notifications.service.ts:1139` uses `randomBytes(32).toString('hex')` producing exactly 64 lowercase hex characters. DB column is `varchar(64)`.

Insert at the start of `resolveToken()`:
```typescript
if (!/^[a-f0-9]{64}$/.test(token)) {
  throw new AppException({
    code: 'VALIDATION_FAILED',
    message: 'Invalid unsubscribe token format',
    status: HttpStatus.BAD_REQUEST,
    recoverable: false,
  });
}
```

**Shared constant** (optional optimization): Extract as `const UNSUBSCRIBE_TOKEN_FORMAT = /^[a-f0-9]{64}$/` in the controller file so the regex stays in sync if token generation changes.

#### 2. Frontend — Client-Side Token Check
**File**: `apps/web/src/app/unsubscribe/[token]/page.tsx`
**Changes**: Add early-return format check before the API call in `fetchPreferences()`. Set loading to false immediately to skip the skeleton flash.

Add before the fetch call (around line 75):
```typescript
if (!/^[a-f0-9]{64}$/i.test(token)) {
  setLoading(false);
  setError('malformed');
  return;
}
```

**Note**: Uses case-insensitive `/i` flag on the frontend to be lenient — some email clients or URL rewriters may uppercase hex characters in the link. The backend uses strict lowercase matching, but the frontend shows a helpful error rather than making a doomed request. If the token has valid hex chars but wrong case, the backend will still reject with 400, but this client-side check catches obviously malformed tokens (wrong length, non-hex chars) instantly.

Add a new error state rendering for `error === 'malformed'` with entrance animation:
```tsx
{error === 'malformed' && (
  <motion.div
    initial={{ opacity: 0, y: 8 }}
    animate={{ opacity: 1, y: 0 }}
    transition={{ duration: 0.3 }}
    className="text-center space-y-4"
  >
    <div className="p-3 rounded-full bg-amber-500/10 w-fit mx-auto">
      <LinkIcon className="h-6 w-6 text-amber-500" />
    </div>
    <h2 className="text-xl font-semibold">This link doesn&apos;t look right</h2>
    <p className="text-muted-foreground text-sm max-w-md">
      The unsubscribe link may have been truncated by your email client.
      Try copying the full link from your email and pasting it directly
      in your browser&apos;s address bar.
    </p>
    <Button variant="secondary" size="sm" asChild>
      <a href="/login?redirect=/settings?tab=notifications">Manage in Settings</a>
    </Button>
  </motion.div>
)}
```

Key UX decisions:
- `setLoading(false)` before `setError` prevents skeleton flash for malformed tokens
- Settings link includes `/login?redirect=` since users arriving from email are likely not authenticated
- Suggests "copy full link from email" as the primary recovery action (addresses truncation root cause)
- `motion.div` entrance animation matches other page states for consistency

**Imports**: Verify `motion` from `framer-motion` is already imported in the unsubscribe page. If not, add `import { motion } from 'framer-motion'`.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `unsubscribe.controller.spec.ts`: resolveToken rejects non-hex token with 400
- `unsubscribe.controller.spec.ts`: resolveToken rejects short token (< 64 chars) with 400
- `unsubscribe.controller.spec.ts`: resolveToken rejects uppercase token with 400
- `unsubscribe.controller.spec.ts`: resolveToken accepts valid 64-char hex token

#### Integration Tests:
- GET `/api/unsubscribe/:token/preferences` with garbage token → 400
- GET `/api/unsubscribe/:token/preferences` with SQL injection attempt → 400
- GET `/api/unsubscribe/:token/preferences` with valid format but non-existent → 404

### Success Criteria:

#### Automated Verification:
- [ ] Unit tests pass for format validation
- [ ] TypeScript compiles without errors
- [ ] Linting passes

#### Manual Verification:
- [ ] Malformed token in URL shows "link doesn't look right" page immediately (no network call, no skeleton flash)
- [ ] Valid token still works normally (preferences load)
- [ ] Expired token still shows "expired or invalid" message (existing behavior preserved)
- [ ] Uppercase hex token in URL shows malformed error on client (backend would reject anyway)
- [ ] Settings link includes login redirect for unauthenticated users
- [ ] Error state has entrance animation matching other page states

---

## Phase 3: webhookRateLimit Zod Schema (P2)

### Overview
Replace inline `typeof` check with Zod schema validation. Add preset chips and inline validation to frontend rate limit config.

### Implementation:

#### 1. Backend — Zod Schema
**File**: `apps/api/src/modules/rules/dto/rule-body.dto.ts`
**Changes**: Add new schema for rate limit updates.

```typescript
export const webhookRateLimitSchema = z.object({
  webhookRateLimit: z
    .number({ message: 'Rate limit must be a number' })
    .int({ message: 'Rate limit must be a whole number' })
    .min(1, { message: 'Rate limit must be at least 1' })
    .max(100_000, { message: 'Maximum rate limit is 100,000 requests/min' })
    .nullable(),
});
```

Uses object-form error messages for Zod compatibility across versions. Hard ceiling of 100,000 prevents integer overflow in rate-limiter arithmetic regardless of plan limits. The plan-based max validation that follows (lines 363-371) provides the tighter per-plan constraint.

**File**: `apps/api/src/modules/rules/rules.controller.ts`
**Changes**: Replace lines 360-361 manual validation with Zod.

Replace the manual type check and AppException at lines 360-361:
```typescript
if (body.webhookRateLimit !== null && (typeof body.webhookRateLimit !== 'number' || body.webhookRateLimit < 1)) {
  throw new AppException({ code: 'VALIDATION_FAILED', message: 'Rate limit must be a positive integer or null', status: HttpStatus.BAD_REQUEST, recoverable: true });
}
```

With:
```typescript
const { webhookRateLimit } = validate(webhookRateLimitSchema, body);
```

**Important**: After this change, update all subsequent references to `body.webhookRateLimit` (e.g., line 364, 368) to use the validated `webhookRateLimit` variable instead. Keep the plan-based max validation that follows (lines 363-371) as-is — that's business logic, not input validation, but it should reference the validated value.

#### 2. Frontend — Preset Chips and Validation
**File**: `apps/web/src/components/rules/rate-limit-config.tsx`
**Changes**: Add preset buttons and improve validation messages.

Add preset chips above or beside the custom input with animated selection indicator (matching the tab indicator pattern in the rules page):
```tsx
const PRESETS = [60, 120, 300] as const;
const [customMode, setCustomMode] = useState(
  () => !PRESETS.includes(Number(value) as 60 | 120 | 300)
);

{/* Preset chips */}
<div className="flex gap-2 mb-2">
  {PRESETS.map((preset) => (
    <button
      key={preset}
      type="button"
      onClick={() => {
        setValue(String(preset));
        setCustomMode(false);
      }}
      className="relative px-3 py-1 rounded-md text-xs font-medium"
    >
      {Number(value) === preset && !customMode && (
        <motion.div
          layoutId="rate-limit-preset-indicator"
          className="absolute inset-0 rounded-md bg-primary"
          transition={{ type: 'spring', bounce: 0.15, duration: 0.3 }}
        />
      )}
      <span className={cn(
        'relative z-10',
        Number(value) === preset && !customMode
          ? 'text-primary-foreground'
          : 'text-muted-foreground hover:text-foreground'
      )}>
        {preset}/min
      </span>
    </button>
  ))}
  <button
    type="button"
    onClick={() => setCustomMode(true)}
    className="relative px-3 py-1 rounded-md text-xs font-medium"
  >
    {customMode && (
      <motion.div
        layoutId="rate-limit-preset-indicator"
        className="absolute inset-0 rounded-md bg-primary"
        transition={{ type: 'spring', bounce: 0.15, duration: 0.3 }}
      />
    )}
    <span className={cn(
      'relative z-10',
      customMode ? 'text-primary-foreground' : 'text-muted-foreground hover:text-foreground'
    )}>
      Custom
    </span>
  </button>
</div>
```

Initialize `customMode` based on whether the saved value matches a preset — returning users see the correct chip highlighted.

Show current saved value as reference when editing:
```tsx
{savedValue && Number(value) !== savedValue && (
  <p className="text-xs text-muted-foreground">Current: {savedValue}/min</p>
)}
```

Add specific inline validation messages with animated entrance (matching save error pattern at line 1073):
```tsx
<AnimatePresence>
  {isInvalid && value !== '' && (
    <motion.p
      initial={{ opacity: 0, height: 0 }}
      animate={{ opacity: 1, height: 'auto' }}
      exit={{ opacity: 0, height: 0 }}
      className="text-xs text-destructive mt-1"
    >
      {isNaN(Number(value))
        ? 'Enter a number between 1 and ' + (planMax > 0 ? planMax : '100,000')
        : !Number.isInteger(Number(value))
          ? 'Rate limit must be a whole number (no decimals)'
          : Number(value) < 1
            ? 'Rate limit must be at least 1 request per minute'
            : 'Maximum supported value is ' + (planMax > 0 ? planMax : '100,000') + ' requests/min'}
    </motion.p>
  )}
  {isOverPlanMax && (
    <motion.p
      initial={{ opacity: 0, height: 0 }}
      animate={{ opacity: 1, height: 'auto' }}
      exit={{ opacity: 0, height: 0 }}
      className="text-xs text-destructive mt-1"
    >
      Your plan allows up to {planMax}/min
    </motion.p>
  )}
</AnimatePresence>
```

Replace raw `parseInt` with validated parsing (QR-003 compliance):
```typescript
const numericValue = Number(value);
const isValid = Number.isInteger(numericValue) && numericValue >= 1;
const isOverPlanMax = isValid && planMax > 0 && numericValue > planMax;
const isInvalid = value !== '' && !isValid;
```

**Behavior change note**: Previously `parseInt("3.5", 10)` silently truncated to `3`. Now `Number("3.5")` correctly identifies non-integers and shows "Rate limit must be a whole number (no decimals)". This is intentionally stricter — decimals should not silently truncate in a rate limit setting.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `rules.controller.spec.ts`: updateRateLimit rejects string "100" with validation error
- `rules.controller.spec.ts`: updateRateLimit rejects 0 with validation error
- `rules.controller.spec.ts`: updateRateLimit rejects 1.5 (non-integer) with validation error
- `rules.controller.spec.ts`: updateRateLimit accepts null (remove custom limit)
- `rules.controller.spec.ts`: updateRateLimit accepts valid integer within plan max

#### Integration Tests:
- PUT `/api/rules/:id/rate-limit` with `{"webhookRateLimit": "100"}` → 400
- PUT `/api/rules/:id/rate-limit` with `{"webhookRateLimit": 1e10}` → 400 (exceeds plan)
- PUT `/api/rules/:id/rate-limit` with `{"webhookRateLimit": null}` → 200

### Success Criteria:

#### Automated Verification:
- [ ] Unit tests pass for schema validation
- [ ] No raw `parseInt` usage in rate-limit-config.tsx (QR-003)
- [ ] TypeScript compiles without errors
- [ ] Linting passes

#### Manual Verification:
- [ ] Preset chips render with animated selection indicator (spring transition)
- [ ] Returning user sees correct chip highlighted based on saved value
- [ ] Custom mode shows number input; saved value reference text shows when editing
- [ ] Inline validation messages animate in/out (no hard cut)
- [ ] Decimal input (e.g., "3.5") shows "must be a whole number" message
- [ ] Plan max exceeded shows specific message
- [ ] Save button disabled when invalid
- [ ] Valid submission saves and shows success toast
- [ ] Hard ceiling of 100,000 enforced regardless of plan

---

## Phase 4: Pack Activation — Remove .passthrough() (P3)

### Overview
Replace `.passthrough()` with explicit field schemas using `.strict()`. Add client-side validation before pack activation.

### Implementation:

#### 1. Backend — Strict Schemas with Complete Field Enumeration
**File**: `apps/api/src/modules/packs/dto/activate-pack.dto.ts`
**Changes**: Replace `.passthrough()` with `.strict()` and enumerate ALL fields consumed by `packs.service.ts` per pack type.

**Field audit** (verified against `packs.service.ts:147-184` and `pack-onboarding.tsx:235-238`):
- PR Health: uses `repo`
- Deploy Safety: uses `repo`, `channel`, `healthUrl`, `delayMinutes`, `deployBranch`
- Cost Guard: uses `repo`, `threshold`, `channel`
- Generic fallback: uses `repo` only

```typescript
import { z } from 'zod';

export const activatePackSchema = z.object({
  repo: z.string().min(1, { message: 'Repository name is required' }).optional(),
}).strict();

export const activatePrHealthSchema = z.object({
  repo: z.string({ required_error: 'Repository is required for PR Health pack' }).min(1, { message: 'Repository name cannot be empty' }),
}).strict();

export const activateDeploySafetySchema = z.object({
  repo: z.string({ required_error: 'Repository is required for Deploy Safety pack' }).min(1, { message: 'Repository name cannot be empty' }),
  channel: z.string().min(1).optional(),
  healthUrl: z.string().url({ message: 'Health URL must be a valid URL' }).optional(),
  delayMinutes: z.number().int().min(1).max(60).optional(),
  deployBranch: z.string().min(1).optional(),
}).strict();

export const activateCostGuardSchema = z.object({
  repo: z.string().min(1).optional(),
  threshold: z.number().int().min(1).max(100_000).optional(),
  channel: z.string().min(1).optional(),
  supabaseThreshold: z.number().int().min(1).optional(),
  tableName: z.string().min(1).optional(),
}).strict();
```

**Note**: `.strict()` will throw a ZodError if any unrecognized keys are present, surfaced through the existing `validate()` utility as a clear error. Each schema explicitly enumerates every field its corresponding service method consumes — no more, no less.

#### 1b. Backend — Controller Routing for Cost Guard
**File**: `apps/api/src/modules/packs/packs.controller.ts`
**Changes**: Add a `cost-guard` branch in the pack activation endpoint (around lines 70-77) so it routes to the correct schema.

Add after the existing deploy-safety branch:
```typescript
} else if (packId === 'cost-guard') {
  validated = validate(activateCostGuardSchema, body);
}
```

Import `activateCostGuardSchema` from the DTO file. Without this routing change, Cost Guard would fall through to the generic `activatePackSchema` (which only allows `repo`), causing `.strict()` to reject `threshold`, `channel`, `supabaseThreshold`, and `tableName` — breaking Supabase row limit functionality.

#### 2. Frontend — Fix Silent Error Swallowing and Add Confirmation
**File**: `apps/web/src/components/onboarding/pack-onboarding.tsx`
**Changes**: 

a) Fix existing bug where activation errors are silently swallowed. Currently the catch block has `// Pack may already be activated` and still navigates away. After this fix, validation errors surface to the user:

```typescript
const handleActivate = async () => {
  setActivating(true);
  try {
    const config: Record<string, unknown> = {};
    if (selectedRepo) config.repo = selectedRepo;
    // Only include fields for packs that consume them (mirrors UI visibility logic)
    if (packId === 'cost-guard' && threshold != null) config.threshold = threshold;
    if ((packId === 'deploy-safety' || packId === 'cost-guard') && channel) config.channel = channel;
    await apiClient.activatePack(packId, config);
    // Only navigate on success
    router.push('/dashboard');
  } catch (e) {
    setActivating(false);
    showErrorToast(e);
    // Do NOT navigate away on error — user stays on the form to fix
  }
};
```

**Critical**: The current code sends `threshold` and `channel` unconditionally (always truthy — initialized to `50` and `'#alerts'`). With `.strict()` schemas, PR Health would reject `{ repo, threshold, channel }` since its schema only allows `repo`. The fix conditions each field to only be included for packs whose schemas accept it, matching the UI visibility logic already in the template (threshold shown only for cost-guard, channel shown for deploy-safety/cost-guard).

b) Add post-activation success confirmation with animation:
```tsx
{activated && (
  <motion.div
    initial={{ opacity: 0, scale: 0.95 }}
    animate={{ opacity: 1, scale: 1 }}
    className="rounded-xl border border-success/20 bg-success/5 p-4 space-y-2"
  >
    <div className="flex items-center gap-2">
      <motion.div initial={{ scale: 0 }} animate={{ scale: 1 }} transition={{ delay: 0.1, type: 'spring' }}>
        <CheckCircle2 className="h-5 w-5 text-success" />
      </motion.div>
      <p className="text-sm font-medium">Pack activated</p>
    </div>
    {selectedRepo && (
      <p className="text-xs text-muted-foreground ml-7">Monitoring {selectedRepo}</p>
    )}
  </motion.div>
)}
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `activate-pack.dto.spec.ts`: activatePackSchema rejects extra fields with clear error
- `activate-pack.dto.spec.ts`: activatePrHealthSchema rejects missing repo
- `activate-pack.dto.spec.ts`: activateDeploySafetySchema accepts `{ repo, channel, healthUrl, delayMinutes, deployBranch }`
- `activate-pack.dto.spec.ts`: activateDeploySafetySchema rejects extra fields beyond allowed set
- `activate-pack.dto.spec.ts`: activateCostGuardSchema accepts `{ repo, threshold, channel }`
- `activate-pack.dto.spec.ts`: activateCostGuardSchema rejects `{ repo, threshold, channel, admin: true }`
- `activate-pack.dto.spec.ts`: all schemas accept valid input without error

#### Integration Tests:
- POST `/api/packs/:id/activate` (PR Health) with `{"repo": "org/repo", "admin": true}` → 400 (unrecognized key)
- POST `/api/packs/:id/activate` (PR Health) with `{"repo": "org/repo"}` → 200
- POST `/api/packs/:id/activate` (Deploy Safety) with `{"repo": "org/repo", "channel": "#alerts"}` → 200
- POST `/api/packs/:id/activate` (Cost Guard) with `{"threshold": 50, "channel": "#billing"}` → 200

### Success Criteria:

#### Automated Verification:
- [ ] Unit tests pass for strict schema validation (all pack types)
- [ ] TypeScript compiles without errors
- [ ] Linting passes

#### Manual Verification:
- [ ] PR Health pack activation works with repo selection
- [ ] Deploy Safety pack activation works with repo + optional channel/healthUrl
- [ ] Cost Guard pack activation works with threshold + optional channel
- [ ] Extra fields in API call return clear validation error
- [ ] Activation error shows toast and does NOT navigate away (error swallow fixed)
- [ ] Post-activation shows animated success state with configured details
- [ ] Existing pack activation UI still works end-to-end

---

## Phase 5: Security Config Zod Schema (P4)

### Overview
Create a proper Zod schema for security config updates. Replace inline validation with `validate()` call. Add frontend field-level validation.

### Implementation:

#### 1. Backend — Create Schema
**File**: `packages/shared/src/validation/auth-schema.ts`
**Changes**: Add `securityConfigSchema` alongside existing `updateProfileSchema`.

```typescript
export const securityConfigSchema = z.object({
  enabled: z.boolean().optional(),
  tokenRejectionThreshold: z
    .number({ message: 'Threshold must be a number' })
    .int({ message: 'Threshold must be a whole number' })
    .min(1, { message: 'Minimum threshold is 1' })
    .max(100, { message: 'Maximum threshold is 100' })
    .optional(),
  notifyRoles: z
    .array(z.enum(['owner', 'admin']))
    .min(1, { message: 'At least one role must be selected' })
    .optional(),
  alertCooldownHours: z
    .number({ message: 'Cooldown must be a number' })
    .int({ message: 'Cooldown must be a whole number' })
    .min(1, { message: 'Minimum cooldown is 1 hour' })
    .max(24, { message: 'Maximum cooldown is 24 hours' })
    .optional(),
}).strict();
```

Uses object-form `{ message: '...' }` for all Zod validators for compatibility across Zod 3.x versions.

**Export**: The shared package already barrel-exports via `packages/shared/src/index.ts:46` (`export * from './validation/auth-schema'`), so the new schema is automatically available as `import { securityConfigSchema } from '@tinyops/shared'` with no additional export configuration needed.

#### 2. Backend — Replace Inline Validation
**File**: `apps/api/src/modules/auth/auth.controller.ts`
**Changes**: Replace lines 197-210 inline validation with schema.

Replace the inline checks with:
```typescript
const validated = validate(securityConfigSchema, body);
await this.securityAlertService.updateSecurityConfig(req.user.orgId, validated);
```

Import `validate` from `@common/validate` and `securityConfigSchema` from `@tinyops/shared`.

#### 3. Frontend — Error Handling for Security Config
The security config endpoint is consumed by the settings security tab. If a dedicated security settings form exists in `apps/web/src/components/settings/`, add inline field validation matching the schema constraints (same pattern as profile-tab: debounced validation on change, field-level error messages with `text-xs text-destructive`).

If the form does NOT exist (API-only consumption), ensure that server-side validation errors from the Zod schema are user-friendly enough to display via `showErrorToast()` — they are: "Minimum threshold is 1", "Maximum cooldown is 24 hours", "At least one role must be selected". These messages surface correctly through the existing error toast infrastructure without additional frontend work.

**Implementation decision**: During implementation, check for the form component. If found, add inline validation. If not found, the backend Zod schema with `.strict()` and descriptive messages is sufficient — errors will surface via the global error handler.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `auth-schema.spec.ts`: securityConfigSchema rejects tokenRejectionThreshold > 100
- `auth-schema.spec.ts`: securityConfigSchema rejects alertCooldownHours = 0
- `auth-schema.spec.ts`: securityConfigSchema rejects empty notifyRoles array
- `auth-schema.spec.ts`: securityConfigSchema rejects extraneous fields (`.strict()`)
- `auth-schema.spec.ts`: securityConfigSchema accepts valid partial config

#### Integration Tests:
- PUT security config with `{"enabled": true, "hackerField": "pwned"}` → 400
- PUT security config with `{"tokenRejectionThreshold": 200}` → 400
- PUT security config with `{"tokenRejectionThreshold": 50}` → 200

### Success Criteria:

#### Automated Verification:
- [ ] Unit tests pass for schema validation
- [ ] TypeScript compiles without errors
- [ ] Linting passes
- [ ] No extraneous fields pass through validation

#### Manual Verification:
- [ ] Security settings save correctly with valid values
- [ ] Invalid values show clear error messages
- [ ] Existing security config functionality preserved

---

## Phase 6: Token Case Normalization Fix (P5)

### Overview
Validate raw input format before any transformation. Defense-in-depth principle: validate the original input, then normalize. Transformations should only apply to already-validated data. This makes error semantics clearer and follows QR-007 correctly.

### Implementation:

#### 1. Backend — Reorder Validation
**File**: `apps/api/src/modules/account/account.controller.ts`
**Changes**: Validate original input first, then normalize.

Replace lines 32-33:
```typescript
const normalizedToken = body.token?.toLowerCase();
if (!normalizedToken || !/^[a-f0-9]{64}$/.test(normalizedToken)) {
```

With:
```typescript
const rawToken = body.token;
if (!rawToken || !/^[a-f0-9]{64}$/i.test(rawToken)) {
  throw new AppException({
    code: 'VALIDATION_FAILED',
    message: 'This confirmation link is invalid. Please start the account deletion process again from Settings.',
    status: HttpStatus.BAD_REQUEST,
    recoverable: true,
  });
}
const normalizedToken = rawToken.toLowerCase();
```

Error message is user-facing (the frontend displays raw API messages) — avoids jargon like "token". Includes guidance to retry from Settings.

Key changes:
1. Validate the RAW token first (case-insensitive regex `/i` flag)
2. Reject immediately if format is wrong — before any normalization
3. Normalize AFTER validation passes
4. Both valid uppercase and lowercase hex tokens are accepted, then normalized

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `account.controller.spec.ts`: confirmDeletion accepts lowercase hex token
- `account.controller.spec.ts`: confirmDeletion accepts uppercase hex token (normalizes to lowercase)
- `account.controller.spec.ts`: confirmDeletion accepts mixed-case hex token
- `account.controller.spec.ts`: confirmDeletion rejects non-hex characters
- `account.controller.spec.ts`: confirmDeletion rejects short token (< 64 chars)
- `account.controller.spec.ts`: confirmDeletion rejects missing token

#### Integration Tests:
- POST confirm-deletion with uppercase hex token → 200 (normalized internally)
- POST confirm-deletion with non-hex token → 400

### Success Criteria:

#### Automated Verification:
- [ ] Unit tests pass for token validation
- [ ] TypeScript compiles without errors
- [ ] Linting passes

#### Manual Verification:
- [ ] Account deletion flow works with standard lowercase tokens
- [ ] No observable timing difference between invalid format and valid-but-nonexistent tokens

---

## Testing Strategy

Tests are written alongside each phase (TDD). Each phase has its own unit and integration tests that must pass before proceeding to the next phase. Use the `manage-tests` skill when implementing test files.

**Test file locations:**
- Backend unit tests: `apps/api/src/modules/{module}/__tests__/` or colocated `.spec.ts`
- Schema tests: `packages/shared/src/validation/__tests__/`
- Frontend component tests: colocated with components

---

## Performance Considerations

- **Phase 1**: No performance impact — ownership check uses data already fetched (rule object has `createdBy` field)
- **Phase 2**: Performance IMPROVEMENT — malformed tokens rejected before DB query (saves ~5-10ms per invalid request)
- **Phase 3**: No performance impact — Zod parse is sub-millisecond
- **Phase 4**: No performance impact — `.strict()` adds negligible overhead vs `.passthrough()`
- **Phase 5**: No performance impact — schema parse replaces equivalent inline logic
- **Phase 6**: No performance impact — regex check is nanoseconds

---

## Quality Rules Compliance (REQUIRED)

| Rule | Relevant? | How Satisfied |
|------|-----------|---------------|
| QR-001: No sequential loop updates | No | N/A — no batch operations in this plan |
| QR-002: All queries must have limits | No | N/A — no new list queries introduced |
| QR-003: No raw parseInt | Yes | Phase 3 replaces `parseInt` in rate-limit-config.tsx with `Number()` + `Number.isInteger()` check. Backend uses Zod `.int()` |
| QR-004: JSONB typed access | No | N/A — no JSONB columns accessed |
| QR-005: Rate limiting fail closed | No | N/A — no rate limiter changes |
| QR-006: Dedup respects TTL | No | N/A — no dedup changes |
| QR-007: Token validation format check | Yes | Phase 2 adds `/^[a-f0-9]{64}$/` check before DB query. Phase 6 fixes validation order with `/i` flag |
| QR-008: Public endpoints rate limited | No | Unsubscribe endpoint already has `UnsubscribeThrottleGuard` — not adding new public endpoints |
| QR-009: Fire-and-forget error logging | No | N/A — no new async operations |
| QR-010: Loops must have timeouts | No | N/A — no loops or polling |
| QR-011: DB commit before fallible side-effects | No | N/A — no DB+side-effect sequences |
| QR-012: No hardcoded string literals | No | N/A — using existing constants/patterns |
| QR-013: Centralized config | No | N/A — no new env vars |
| QR-014: Distinct states | No | N/A — no new status fields |
| QR-015: Bulk-load before loop | No | N/A — no loops over IDs |

---

## Migration Notes

No database migrations required. All changes are application-level validation logic.

---

## References

- Original ticket: GitHub Issue #386
- Quality rules: `docs/context/quality-rules.md` (QR-003, QR-007)
- Audit baseline: `docs/context/audit-baseline.md`
- Existing ownership pattern: `apps/api/src/modules/rules/rules.controller.ts:175-187`
- Existing validate utility: `apps/api/src/common/validate.ts:10-26`
- Existing Zod schemas: `apps/api/src/modules/rules/dto/rule-body.dto.ts`
- Shared auth schema: `packages/shared/src/validation/auth-schema.ts`
- Frontend ConfirmationModal: `apps/web/src/components/ui/confirmation-modal.tsx`
- Frontend error toast: `apps/web/src/lib/error-toast.ts`
