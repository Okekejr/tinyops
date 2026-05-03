## AI Context Summary

- **Purpose**: Fix shared type Date/string mismatches, add validation to unvalidated API endpoints, normalize error handling, and fix silent frontend error swallowing across settings components
- **Use When**: Implementing issue #205 cleanup work
- **Key Components**: shared types (freeze-window, execution, audit, integration, team, user), approvals controller, packs controller, organizations service, team-tab, notifications-tab, InlineError component, Toaster config
- **Critical Dependencies**: Zod validation (packages/shared), AppException (apps/api/src/common), InlineError UI component, Sonner toast library
- **Common Patterns**: `validate()` helper with Zod schemas, `AppException` for structured errors, `showErrorToast` for frontend, `fetchError` state + InlineError for load failures
- **Related Files**: `.context/issue-205-business-review.md`, `.context/issue-205-ux-review.md`, `.context/issue-205-consumer-review.md`

# Issue #205: Cleanup Type/Validation/Error Handling Consistency

## Skills To Be Used

- **manage-tests**: Use when implementing test files for new validation schemas (Phase 1) and updated service behavior (Phase 2)

## Overview

Codebase audit found five categories of inconsistency. After three independent reviews (business, UX, consumer), Finding #4 (test coverage gaps) is confirmed resolved — tests already exist. The remaining four findings are implemented here in priority order: security-critical validation gaps first, then error handling normalization, then frontend error feedback, then type fixes.

## Current State Analysis

### Key Discoveries:
- `POST /api/approvals` accepts `{ ruleId: string; actionType: string }` via TypeScript type hint only — zero runtime validation (`approvals.controller.ts:23-35`)
- `PUT /api/packs/:id/notification-preferences` accepts `Record<string, unknown>` and stores arbitrary JSON directly to the database (`packs.controller.ts:94-105`)
- `PATCH /api/org/profile` timezone validation IS present (IANA check via `updateOrgSchema`) — the issue overstated this; the real problem is pattern inconsistency (uses `safeParse` instead of `validate()`)
- `organizations.service.ts:51` throws raw `HttpException` instead of `AppException` — bypasses structured error codes
- `team-tab.tsx:32` and `team-tab.tsx:91` silently swallow fetch errors with `console.error()` — users see empty state with no indication of failure
- `notifications-tab.tsx:160` uses `text-content-tertiary` for error icon instead of `text-warning`
- An `InlineError` component already exists at `apps/web/src/components/ui/inline-error.tsx` with message/detail/onRetry/retrying props — can be reused directly
- Profile-tab and organization-tab have bespoke fetch-error cards that should be consolidated to use `InlineError`
- Toaster global duration is 3000ms (`layout.tsx:51`); `showErrorToast` overrides to 5000ms for errors, `Infinity` for persistent
- 6 shared type files declare `Date` for timestamp fields, but JSON serialization returns ISO strings. Frontend already wraps in `new Date()` so no runtime bugs today, but the types lie
- An `approvalRequestSchema` does NOT exist yet — needs to be created in `packages/shared/src/validation/`
- A `notificationPreferencesSchema` does NOT exist yet — needs to be created
- The `validate()` helper at `apps/api/src/common/validate.ts` returns typed output on success or throws `AppException` with field-level details on failure

## What We're NOT Doing

- Creating new test files for Finding #4 (tests already exist)
- Building a "connection lost" persistent banner (nice-to-have, separate issue)
- Adding promise-based toasts for long-running actions (separate scope)
- Adding optimistic updates with rollback animations to approval settings (separate scope)
- Changing how background/non-critical fetches handle errors (sidebar badge counts, session updates — these can stay silent)
- Deriving frontend `APPROVAL_SETTINGS_OPTIONS` keys from the shared `APPROVAL_ACTIONS` constant (follow-up improvement — current hardcoded keys are correct and won't drift without a deliberate schema change)

## Implementation Approach

Four phases in strict priority order. Each phase is independently shippable, but they'll be delivered as a single PR for issue #205.

---

## Phase 1: Add Validation to Unvalidated Endpoints

### Overview
Add Zod schemas and `validate()` calls to the two unvalidated endpoints. Normalize the third endpoint (org profile) to use `validate()` instead of manual `safeParse`.

### Implementation:

#### 1a. Extract APPROVAL_ACTIONS to a shared constant
**File**: `packages/shared/src/constants/approval-actions.ts`
**Changes**: New file — single source of truth for approval action types

```typescript
export const APPROVAL_ACTIONS = [
  'enable_production_rule',
  'delete_rule_with_history',
  'edit_active_policy',
] as const;

export type ApprovalAction = (typeof APPROVAL_ACTIONS)[number];
```

**File**: `packages/shared/src/index.ts`
**Changes**: Add export

```typescript
export * from './constants/approval-actions';
```

**File**: `packages/shared/src/validation/team-schema.ts`
**Changes**: Replace local `APPROVAL_ACTIONS` with the shared import

```typescript
import { APPROVAL_ACTIONS } from '../constants/approval-actions';

// Remove the local const APPROVAL_ACTIONS = [...] declaration (lines 28-32)
// The updateApprovalSettingsSchema and its z.enum(APPROVAL_ACTIONS) usage remains unchanged
```

#### 1b. Create approval request schema
**File**: `packages/shared/src/validation/approval-schema.ts`
**Changes**: New file — Zod schema for POST /api/approvals

```typescript
import { z } from 'zod';
import { APPROVAL_ACTIONS } from '../constants/approval-actions';

export const approvalRequestSchema = z.object({
  ruleId: z.string().uuid('Invalid rule reference'),
  actionType: z.enum(APPROVAL_ACTIONS, {
    errorMap: () => ({ message: 'Invalid approval action type' }),
  }),
  notes: z.string().trim().max(500, 'Notes must be under 500 characters').optional(),
});

export type ApprovalRequestInput = z.infer<typeof approvalRequestSchema>;
```

> Note: `notes` uses `.trim()` before `.max()` to prevent whitespace-padded text wasting the character limit, following the precedent in `update-org.dto.ts:10`.

#### 2. Create notification preferences schema
**File**: `packages/shared/src/validation/notification-preferences-schema.ts`
**Changes**: New file — Zod schema for PUT /api/packs/:id/notification-preferences

```typescript
import { z } from 'zod';

export const notificationPreferencesSchema = z.object({
  slackEnabled: z.boolean().optional(),
  slackChannel: z.string().max(100).optional(),
  emailEnabled: z.boolean().optional(),
  emailRecipients: z.array(z.string().email()).max(20).optional(),
  dashboardOnly: z.boolean().optional(),
  threshold: z.enum(['all', 'warnings', 'critical']).optional(),
});

export type NotificationPreferencesInput = z.infer<typeof notificationPreferencesSchema>;

```

> Note: The threshold enum uses `'critical'` (not `'errors'`) to match the frontend's `NotificationPrefs` type which sends `'all' | 'warnings' | 'critical'`. All fields are optional to support partial updates. Zod's default `z.object()` strips unrecognized keys, which is intentional — prevents arbitrary data storage.

#### 3. Export new schemas from shared package
**File**: `packages/shared/src/index.ts`
**Changes**: Add export lines for the two new schema files

```typescript
export * from './validation/approval-schema';
export * from './validation/notification-preferences-schema';
```

#### 4. Add validation to approvals controller
**File**: `apps/api/src/modules/approvals/approvals.controller.ts`
**Changes**: Import `validate` and `approvalRequestSchema`, replace untyped body with validated input

Also add validation to the `approve` and `deny` endpoints (lines 71-89) which accept `{ comment?: string }` without schema validation. Add this schema to `packages/shared/src/validation/approval-schema.ts` alongside `approvalRequestSchema` (collocated by domain entity):

```typescript
export const approvalCommentSchema = z.object({
  comment: z.string().trim().max(500, 'Comment must be under 500 characters').optional(),
});

export type ApprovalCommentInput = z.infer<typeof approvalCommentSchema>;
```

Apply `validate(approvalCommentSchema, body)` to both `approve` and `deny` methods:

```typescript
@Post(':id/approve')
@Roles('owner', 'admin')
async approve(
  @Req() req: AuthenticatedRequest,
  @Param('id') id: string,
  @Body() body: Record<string, unknown>,
) {
  const validated = validate(approvalCommentSchema, body ?? {});
  return this.approvalsService.approve(id, req.user.orgId, req.user.userId, validated.comment);
}

@Post(':id/deny')
@Roles('owner', 'admin')
async deny(
  @Req() req: AuthenticatedRequest,
  @Param('id') id: string,
  @Body() body: Record<string, unknown>,
) {
  const validated = validate(approvalCommentSchema, body ?? {});
  return this.approvalsService.deny(id, req.user.orgId, req.user.userId, validated.comment);
}
```

> Note: `body ?? {}` guards against `undefined` when a POST request is sent without a body or without `Content-Type: application/json`. NestJS returns `undefined` in this case, and `z.object()` would reject it. The `??` fallback ensures an empty object is validated instead.

Change the `requestApproval` method (lines 23-35):

```typescript
import { validate } from '../../common/validate';
import { approvalRequestSchema } from '@tinyops/shared';

// ...

@Post()
async requestApproval(
  @Req() req: AuthenticatedRequest,
  @Body() body: Record<string, unknown>,
) {
  const validated = validate(approvalRequestSchema, body);
  return this.approvalsService.requestApproval({
    orgId: req.user.orgId,
    ruleId: validated.ruleId,
    requestedBy: req.user.userId,
    actionType: validated.actionType,
    notes: validated.notes,
  });
}
```

#### 5. Add validation to packs notification-preferences endpoint
**File**: `apps/api/src/modules/packs/packs.controller.ts`
**Changes**: Import `validate` and `notificationPreferencesSchema`, validate body before storing

Change the `updateNotificationPreferences` method (lines 94-105):

```typescript
import { validate } from '../../common/validate';
import { notificationPreferencesSchema } from '@tinyops/shared';

// ...

@Put(':packId/notification-preferences')
async updateNotificationPreferences(
  @Req() req: AuthenticatedRequest,
  @Param('packId') packId: string,
  @Body() body: Record<string, unknown>,
) {
  if (!PACK_REGISTRY[packId]) {
    throw new AppException({ code: 'VALIDATION_FAILED', message: `Unknown pack: ${packId}`, status: HttpStatus.BAD_REQUEST });
  }
  const validated = validate(notificationPreferencesSchema, body);
  const org = await this.organizationsService.findById(req.user.orgId);
  const existing = (org?.notificationPreferences as Record<string, unknown>) ?? {};
  const updated = { ...existing, [packId]: validated };
  await this.organizationsService.updateNotificationPreferences(req.user.orgId, updated);
  return validated;
}
```

> Note: `packId` is validated against `PACK_REGISTRY` before processing, consistent with the `activate` endpoint pattern (line 54-55). This prevents arbitrary keys from being stored in the org's `notificationPreferences` JSON column.

#### 6. Normalize org profile endpoint to use validate() — preserving 422 status

**File**: `apps/api/src/modules/organizations/organizations.controller.ts`
**Changes**: Replace manual `safeParse` + `throw` with `validate()` helper (lines 58-88)

**Important**: The existing endpoint returns HTTP 422 (Unprocessable Entity) for validation failures, but the `validate()` helper returns HTTP 400 (Bad Request). To avoid a silent status code regression that could break frontend or API consumers that differentiate on status code, first add an optional `status` parameter to the `validate()` helper.

**File**: `apps/api/src/common/validate.ts`
**Changes**: Add optional `status` parameter

```typescript
export function validate<Output, Def extends ZodTypeDef, Input>(
  schema: ZodType<Output, Def, Input>,
  data: unknown,
  status: HttpStatus = HttpStatus.BAD_REQUEST,
): Output {
  const result = schema.safeParse(data);
  if (result.success) return result.data;

  const fields: Record<string, string> = {};
  for (const issue of result.error.issues) {
    const path = issue.path.length > 0 ? issue.path.join('.') : '_root';
    if (!fields[path]) {
      fields[path] = issue.message;
    }
  }

  throw new AppException({
    code: 'VALIDATION_FAILED',
    message: 'Validation failed',
    status,
    details: { fields },
  });
}
```

Then update the controller to pass 422:

```typescript
import { validate } from '../../common/validate';

// ...

@Patch('profile')
@UseGuards(JwtGuard, RoleFreshnessGuard, OrgGuard, RolesGuard)
@Roles('owner', 'admin')
@Audit({
  action: 'org.profile_updated',
  resourceType: 'organization',
  getMetadata: (body) => body as Record<string, unknown>,
})
async updateProfile(@Req() req: AuthenticatedRequest, @Body() body: Record<string, unknown>) {
  const data = validate(updateOrgSchema, body, HttpStatus.UNPROCESSABLE_ENTITY);

  if (!data.name && !data.slug && !data.timezone) {
    throw new AppException({ code: 'VALIDATION_FAILED', message: 'No fields to update', status: HttpStatus.UNPROCESSABLE_ENTITY });
  }

  const updated = await this.organizationsService.updateOrg(req.user.orgId, data);
  return {
    id: updated.id,
    name: updated.name,
    slug: updated.slug,
    timezone: updated.timezone,
  };
}
```

Remove the now-unused `updateOrgSchema.safeParse` import if no longer needed elsewhere in the file. The new `status` parameter defaults to 400 (BAD_REQUEST), so all existing `validate()` callers are unaffected.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- **approval-schema**: Rejects missing ruleId, non-UUID ruleId, invalid actionType, notes over 500 chars, untrimmed notes. Accepts valid input with and without notes.
- **approval-comment-schema**: Rejects comment over 500 chars. Accepts empty object (comment is optional). Trims whitespace.
- **notification-preferences-schema**: Rejects invalid email in emailRecipients, invalid threshold value (including the old `'errors'` value). Accepts partial updates (only slackEnabled). Accepts empty object. Rejects `threshold: 'errors'` (must be `'critical'`).
- **validate() helper**: Verify the new optional `status` parameter works — defaults to 400, passes through custom status.
- **approvals.controller** (existing test file): Add test that POST /api/approvals with invalid body returns 400 with VALIDATION_FAILED code and field-level errors. Add tests for approve/deny with oversized comment returning 400. Add test for approve/deny with empty body (no Content-Type header) — should succeed with `comment: undefined` via `body ?? {}` fallback.
- **packs.controller**: Add test that PUT /notification-preferences with arbitrary JSON returns 400. Add test that PUT with unknown `packId` returns 400.

#### Integration Tests:
- Verify that a valid POST /api/approvals still creates an approval (regression).
- Verify that a valid PUT /notification-preferences still saves (regression).
- Verify PATCH /api/org/profile validation errors still return 422 (not 400).

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/shared build` passes
- [ ] `pnpm --filter @tinyops/api build` passes (type check)
- [ ] New schema unit tests pass
- [ ] Existing approval/packs tests still pass (no regressions)
- [ ] `validate()` helper tests pass with optional status parameter

#### Manual Verification:
- [ ] POST /api/approvals with `{ ruleId: "not-a-uuid", actionType: "invalid" }` returns 400 with field-level errors
- [ ] POST /api/approvals/:id/approve with `{ comment: "x".repeat(501) }` returns 400
- [ ] PUT /api/packs/unknown-pack/notification-preferences returns 400 with "Unknown pack" message
- [ ] PUT /api/packs/:id/notification-preferences with `{ arbitrary: "data" }` strips unknown fields
- [ ] PUT /api/packs/:id/notification-preferences with `{ threshold: "errors" }` returns 400 (must be `"critical"`)
- [ ] PATCH /api/org/profile validation errors return 422 (not 400)
- [ ] PATCH /api/org/profile still works for name/slug/timezone updates
- [ ] Frontend approval flow still works end-to-end

---

## Phase 2: Normalize HttpException to AppException

### Overview
Replace the single `HttpException` usage in `organizations.service.ts` with `AppException` using the `CONFLICT` error code. This ensures the frontend `formatError` chain produces structured error messages instead of falling back to "Unexpected error."

### Implementation:

#### 1. Fix organizations service
**File**: `apps/api/src/modules/organizations/organizations.service.ts`
**Changes**: Replace `HttpException` with `AppException` at line 51

Change:
```typescript
throw new HttpException('This slug is already in use', HttpStatus.CONFLICT);
```

To:
```typescript
throw new AppException({
  code: 'CONFLICT',
  message: 'This slug is already in use',
  status: HttpStatus.CONFLICT,
});
```

Update imports: Add `AppException` import, remove `HttpException` from imports if no longer used.

```typescript
import { Injectable, HttpStatus } from '@nestjs/common';
import { AppException } from '../../common/app-exception';
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- **organizations.service.test.ts**: Update the existing slug conflict test to verify `AppException` is thrown (not `HttpException`). Verify the error has `code: 'CONFLICT'`.

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/api build` passes
- [ ] organizations.service.test.ts passes with updated assertion

#### Manual Verification:
- [ ] Changing org slug to a taken value shows "This slug is already in use" toast (not "Unexpected error")

---

## Phase 3: Fix Frontend Silent Error Swallowing

### Overview
Fix team-tab silent catches, extend `InlineError` with a compact variant, consolidate duplicate error cards across settings tabs, fix notification tab icon color, and bump toast duration.

### Implementation:

#### 1. Add compact variant to InlineError
**File**: `apps/web/src/components/ui/inline-error.tsx`
**Changes**: Add `compact` prop for inline-within-section usage

```typescript
interface InlineErrorProps {
  message: string;
  detail?: string;
  onRetry?: () => void;
  retrying?: boolean;
  compact?: boolean;
  className?: string;
}

export function InlineError({ message, detail, onRetry, retrying, compact, className }: InlineErrorProps) {
  if (compact) {
    return (
      <div role="alert" className={cn('flex items-center gap-2 p-3 rounded-lg bg-warning/5 border border-warning/10', className)}>
        <AlertTriangle className="h-3.5 w-3.5 text-warning shrink-0" />
        <p className="text-xs text-content-secondary">{message}</p>
        {onRetry && (
          <button
            onClick={onRetry}
            disabled={retrying}
            className="text-xs text-accent hover:underline ml-auto shrink-0 rounded px-1.5 py-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/40"
          >
            {retrying ? 'Retrying...' : 'Retry'}
          </button>
        )}
      </div>
    );
  }

  return (
    <div role="alert" className={cn('flex flex-col items-center justify-center py-12 text-center gap-3', className)}>
      <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-surface-tertiary">
        <AlertTriangle className="h-4.5 w-4.5 text-warning" />
      </div>
      <div className="space-y-1">
        <p className="text-sm font-medium text-content-primary">{message}</p>
        {detail && <p className="text-xs text-content-tertiary">{detail}</p>}
      </div>
      {onRetry && (
        <Button variant="secondary" size="sm" onClick={onRetry} disabled={retrying}>
          <RefreshCw className={cn('h-3.5 w-3.5', retrying && 'animate-spin')} />
          Retry
        </Button>
      )}
    </div>
  );
}
```

> Note: Also change the existing icon from `text-content-tertiary` to `text-warning` in the full variant to match the correct pattern from profile-tab. This also fixes the inconsistency flagged in the UX review.

#### 2. Fix team-tab: add error state for team member fetch
**File**: `apps/web/src/components/settings/team-tab.tsx`
**Changes**: Add `fetchError` state to `TeamTab`, render `InlineError` on failure

Add state:
```typescript
const [fetchError, setFetchError] = useState(false);
```

Update `fetchTeam` (line 82-93):
```typescript
const fetchTeam = useCallback(() => {
  setFetchError(false);
  setLoading(true);
  Promise.all([
    apiClient.getTeamMembers(),
    canManage ? apiClient.getInvitations() : Promise.resolve([]),
  ])
    .then(([m, inv]) => {
      setMembers(m as TeamMember[]);
      setInvitations(inv as { id: string; email: string; role: string; createdAt: string }[]);
    })
    .catch((e) => {
      console.error(e);
      setFetchError(true);
    })
    .finally(() => setLoading(false));
}, [canManage]);
```

> Note: `setLoading(true)` is called at the start so the retry path shows the loading skeleton while data reloads, matching the profile-tab pattern.

Add error render after the loading check (before `const isOnlyOwner`):
```typescript
if (fetchError) {
  return (
    <InlineError
      message="Could not load team members"
      detail="Check your connection and try again."
      onRetry={fetchTeam}
      retrying={loading}
    />
  );
}
```

Import `InlineError`:
```typescript
import { InlineError } from '@/components/ui/inline-error';
```

#### 3. Fix team-tab: add error state for approval settings fetch
**File**: `apps/web/src/components/settings/team-tab.tsx`
**Also**: `apps/web/src/app/(dashboard)/team/page.tsx` contains a duplicate `ApprovalSettingsSection` with the same silent-catch bug (~line 40). Apply the identical fix there.
**Changes**: Add `fetchError` state to `ApprovalSettingsSection`, render compact `InlineError` on failure

Add state:
```typescript
const [fetchError, setFetchError] = useState(false);
```

Update the useEffect catch (line 32):
```typescript
.catch((e) => { console.error(e); setFetchError(true); setLoaded(true); });
```

Add a retry function:
```typescript
const fetchSettings = useCallback(() => {
  setFetchError(false);
  setLoaded(false);
  apiClient.getApprovalSettings().then((data) => {
    if (data && Array.isArray((data as { requireApprovalFor?: string[] }).requireApprovalFor)) {
      setSettings({ requireApprovalFor: (data as { requireApprovalFor: string[] }).requireApprovalFor });
    }
    setLoaded(true);
  }).catch((e) => { console.error(e); setFetchError(true); setLoaded(true); });
}, []);

useEffect(() => { fetchSettings(); }, [fetchSettings]);
```

Render compact error in the section body (replace `if (!loaded) return null;`):
```typescript
if (!loaded) return null;

if (fetchError) {
  return (
    <div className="space-y-3 mt-8 pt-6 border-t border-edge">
      <h4 className="text-sm font-medium text-content-primary">Approval Settings</h4>
      <InlineError
        compact
        message="Could not load approval settings."
        onRetry={fetchSettings}
        retrying={!loaded}
      />
    </div>
  );
}
```

#### 4. Consolidate profile-tab error card to use InlineError
**File**: `apps/web/src/components/settings/profile-tab.tsx`
**Changes**: Replace bespoke error card (lines 173-182) with `InlineError`

```typescript
if (fetchError) {
  return (
    <InlineError
      message="Could not load your profile"
      detail="Check your connection and try again."
      onRetry={loadProfile}
      className="max-w-lg"
    />
  );
}
```

Import `InlineError`, remove the now-unused `AlertTriangle` import if no other usage exists in the file.

#### 5. Consolidate organization-tab error card to use InlineError
**File**: `apps/web/src/components/settings/organization-tab.tsx`
**Changes**: Replace bespoke error card (lines 260-268) with `InlineError`

```typescript
if (fetchError) {
  return (
    <InlineError
      message="Unable to load organization settings"
      detail="Check your connection and try again."
      onRetry={loadProfile}
      className="max-w-lg"
    />
  );
}
```

Import `InlineError`, remove the now-unused `AlertTriangle` import if no other usage exists in the file.

#### 6. Fix notification tab error icon color
**File**: `apps/web/src/components/settings/notifications-tab.tsx`
**Changes**: Change error state (lines 157-170) to use `InlineError` for consistency

```typescript
if (error) {
  return (
    <InlineError
      message="Couldn't load your preferences."
      detail="Check your connection and try again."
      onRetry={() => { setLoading(true); fetchPreferences(); }}
      retrying={loading}
    />
  );
}
```

This replaces the bespoke error card and automatically fixes the `text-content-tertiary` → `text-warning` icon color issue since `InlineError` uses `text-warning`.

#### 7. Improve VALIDATION_FAILED error formatting to surface field details
**File**: `apps/web/src/lib/format-error.ts`
**Changes**: Update the `VALIDATION_FAILED` handler (line 6) to surface field-level details from `AppException`

The `validate()` helper throws `AppException` with `details: { fields: { ruleId: "Invalid rule reference", ... } }`. The current `VALIDATION_FAILED` handler only shows `e.message` ("Validation failed"), losing the field-level detail.

```typescript
VALIDATION_FAILED: (e) => {
  const fields = e.details?.fields;
  if (fields && typeof fields === 'object') {
    const firstField = Object.values(fields)[0];
    if (typeof firstField === 'string') {
      return { message: firstField };
    }
  }
  return { message: e.message };
},
```

This extracts the first field-level error as the toast message (e.g., "Invalid rule reference" instead of "Validation failed"). For most validation failures there is a single problematic field, and the first error is the most actionable. When multiple fields are invalid, only the first is shown in the toast — this is intentional, as showing all errors in a toast would be overwhelming. JS object property insertion order (guaranteed for non-integer string keys) ensures deterministic field selection.

#### 8. Bump Toaster duration
**File**: `apps/web/src/app/(dashboard)/layout.tsx`
**Changes**: Change `duration={3000}` to `duration={4000}` at line 51

```typescript
<Toaster
  theme="dark"
  position="bottom-right"
  duration={4000}
```

> Note: This change affects ALL toasts across the entire app, not just settings pages. 4000ms is still within standard toast library defaults (Sonner recommends 4-5s) and is a net improvement — the previous 3000ms was too short for users to read multi-line toasts. Error toasts are unaffected (they use 5000ms or `Infinity` via `showErrorToast`).

#### 9. Add explicit duration to success toasts with action buttons

Success toasts that include an "Undo" action currently use the global duration (3000ms, bumped to 4000ms above). 4 seconds is still too short for a user to read a message, decide to undo, and click. Set explicit `duration: 8000` on any `toast.success` that includes an `action` prop.

**File**: `apps/web/src/components/settings/profile-tab.tsx`
**Changes**: Add `duration: 8000` to the success toast with Undo action (around line 102)

```typescript
toast.success(`Name updated to "${name}"`, {
  duration: 8000,
  action: {
    label: 'Undo',
    onClick: () => { /* existing undo logic */ },
  },
});
```

**File**: `apps/web/src/components/settings/organization-tab.tsx`
**Changes**: Same pattern — add `duration: 8000` to any success toast that includes an Undo action (around line 162)

Apply the same `duration: 8000` treatment to all other `toast.success` calls with `action` props across the web app. Known files requiring this change:
- `apps/web/src/components/schedules/quick-freeze-popover.tsx` (~line 80)
- `apps/web/src/components/command-palette.tsx` (~lines 117, 150)
- `apps/web/src/app/(dashboard)/rules/page.tsx` (~line 380, already has `duration: 5000` — bump to 8000)
- `apps/web/src/app/(dashboard)/team/page.tsx` (~line 155)

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- **InlineError**: Renders compact variant with `bg-warning/5` classes. Renders full variant with `text-warning` icon. Shows retry button when `onRetry` provided. Hides retry when not provided. Shows `retrying` state with "Retrying..." text (compact) and spinner (full). Compact retry button has `focus-visible:ring-2` class. Both variants have `role="alert"`.
- **formatError VALIDATION_FAILED handler**: Returns first field error message when details.fields is present. Falls back to `e.message` when no fields.

#### Manual Verification (primary):
- Settings tabs are UI-heavy; manual testing is the primary verification method for this phase.

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/web build` passes (type check)
- [ ] No lint errors across modified files
- [ ] InlineError unit tests pass (compact + full variants, retrying state)

#### Manual Verification:
- [ ] Team tab: simulate API failure → see "Could not load team members" with Retry button, clicking Retry shows loading skeleton
- [ ] Approval settings: simulate API failure → see compact warning banner with Retry link, clicking Retry shows "Retrying..." text
- [ ] Profile tab: simulate API failure → InlineError renders (same UX, consistent component)
- [ ] Organization tab: simulate API failure → InlineError renders (constrained to max-w-lg)
- [ ] Notifications tab: simulate API failure → InlineError renders with `text-warning` icon and "Check your connection" detail text
- [ ] Success toasts with Undo actions remain visible for 8 seconds
- [ ] Regular success toasts auto-dismiss at 4 seconds
- [ ] Compact retry button is keyboard-focusable with visible focus ring
- [ ] Validation error toast shows first field error (e.g., "Invalid rule reference") not generic "Validation failed"

---

## Phase 4: Fix Shared Type Date/String Mismatches

### Overview
Change `Date` to `string` in all shared type files where JSON serialization returns ISO 8601 strings. This aligns the TypeScript types with runtime behavior and prevents future `instanceof Date` bugs.

### Implementation:

#### 1. Fix freeze-window types
**File**: `packages/shared/src/types/freeze-window.ts`
**Changes**: Change lines 15, 16, 21, 22

```
startsAt: Date   →  startsAt: string
endsAt: Date     →  endsAt: string
createdAt: Date  →  createdAt: string
updatedAt: Date  →  updatedAt: string
```

#### 2. Fix execution types
**File**: `packages/shared/src/types/execution.ts`
**Changes**: Change lines 18-19 (response fields)

```
startedAt: Date       →  startedAt: string
completedAt?: Date    →  completedAt?: string
```

For `ExecutionFilters` (lines 43-44): These are request/query parameter fields, not API response fields. Before changing, verify how `startDate`/`endDate` are used in `executions.service.ts`:
- If they are passed as query strings and compared as strings → change to `string`
- If they are constructed as `new Date()` in the API layer for comparison → keep as `Date` or use `string | Date`

```
startDate?: Date      →  startDate?: string  (only if verified as query param strings)
endDate?: Date        →  endDate?: string    (only if verified as query param strings)
```

> Note: `ExecutionFilters` has different semantics than response types. These are filter inputs, not serialized JSON. The codebase audit confirmed that `startDate`/`endDate` are **never referenced** in the API service layer (zero hits in `apps/api/src/modules/`). They only appear in the frontend `api-client.ts` where they are converted to query strings via `URLSearchParams`. Therefore, changing to `string` is safe. However, since these fields are entirely unused, consider removing them altogether as dead code (separate follow-up).

#### 3. Fix audit types
**File**: `packages/shared/src/types/audit.ts`
**Changes**: Change line 18

```
createdAt: Date  →  createdAt: string
```

#### 4. Fix integration types
**File**: `packages/shared/src/types/integration.ts`
**Changes**: Change lines 12-13

```
createdAt: Date  →  createdAt: string
updatedAt: Date  →  updatedAt: string
```

#### 5. Fix team types
**File**: `packages/shared/src/types/team.ts`
**Changes**: Change line 11

```
createdAt: Date  →  createdAt: string
```

#### 6. Fix user types
**File**: `packages/shared/src/types/user.ts`
**Changes**: Change lines 13-14, 24, 26, 30-31, 39

```
createdAt: Date           →  createdAt: string
updatedAt: Date           →  updatedAt: string
paymentFailedAt?: Date    →  paymentFailedAt?: string
downgradeNotifiedAt?: Date →  downgradeNotifiedAt?: string
```

All four interfaces: `User` (lines 13-14), `Organization` (lines 24, 26, 30-31), `OrgMember` (line 39).

#### 7. Fix any downstream type errors
After changing the shared types, run the TypeScript compiler across the monorepo and fix any resulting errors. Expected impact:
- **Frontend**: Code already uses `new Date(field)` which works identically with strings — no changes needed
- **Backend service layer**: Code like `organizations.service.ts:55` (`updatedAt: new Date()`) passes `Date` objects to Drizzle's `.set()` method. Drizzle handles the conversion to timestamps in the DB query. These shared types describe the **API response shape**, not the DB insertion shape. Service-layer code using `new Date()` with Drizzle does NOT need changing.
- **Backend controllers/response construction**: Only code that explicitly constructs objects conforming to these interfaces outside of Drizzle would need `new Date().toISOString()`. Scan for any such patterns. Known files to check:
  - `apps/api/src/modules/analytics/analytics.service.ts:288` — calls `packLastExec.startedAt?.toISOString()` (safe: Drizzle returns actual `Date` objects internally, and `.toISOString()` returns a string, which matches the new type)
  - `apps/api/src/modules/team/team.service.ts:503` — uses `(data[data.length - 1].createdAt as Date).toISOString()` (safe: explicit `as Date` cast is on Drizzle result, not the shared type)
- **API response serialization**: `JSON.stringify` already converts Date → string, so HTTP responses don't change

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- No new tests needed — existing tests verify the runtime behavior. Type changes are compile-time only.

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/shared build` passes
- [ ] `pnpm --filter @tinyops/api build` passes
- [ ] `pnpm --filter @tinyops/web build` passes
- [ ] Full test suite passes (no regressions from type changes)

#### Manual Verification:
- [ ] Freeze window dates display correctly in the UI
- [ ] Execution timestamps display correctly
- [ ] Audit log timestamps display correctly

---

## Testing Strategy

Tests are integrated into each phase above. Summary:

| Phase | Test Type | What |
|-------|-----------|------|
| 1 | Unit | New Zod schema validation tests (approval, approval-comment, notification-preferences) |
| 1 | Unit | `validate()` helper optional status parameter |
| 1 | Integration | Regression tests for validated endpoints + 422 status preservation |
| 2 | Unit | Update slug conflict assertion in organizations.service.test.ts |
| 3 | Unit | InlineError compact + full variants, retrying state, focus ring, role="alert" |
| 3 | Unit | formatError VALIDATION_FAILED field-level detail extraction |
| 3 | Manual | All settings tabs error states, retry loading feedback, toast durations |
| 4 | Automated | Full monorepo type check + existing test suite |

## Performance Considerations

- No performance impact. All changes are validation (microseconds), error handling (UI renders), or type declarations (compile-time only).
- Zod schema validation adds negligible overhead per request (~0.1ms).

## Migration Notes

- No database migrations required.
- No breaking API changes — validation adds constraints but doesn't change response shapes.
- The Date → string type change in shared types is backwards compatible because the runtime values were already strings (JSON serialization). Any consuming code using `new Date(field)` continues to work.

## References

- Original issue: GitHub #205
- Business review: `.context/issue-205-business-review.md`
- UX review: `.context/issue-205-ux-review.md`
- Consumer review: `.context/issue-205-consumer-review.md`
- Validation helper: `apps/api/src/common/validate.ts`
- AppException: `apps/api/src/common/app-exception.ts`
- Error codes: `packages/shared/src/constants/error-codes.ts`
- InlineError component: `apps/web/src/components/ui/inline-error.tsx`
- Reference controller (overrides): `apps/api/src/modules/policies/overrides.controller.ts`
- showErrorToast: `apps/web/src/lib/error-toast.ts`
- formatError: `apps/web/src/lib/format-error.ts`
