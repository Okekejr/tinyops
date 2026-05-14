## AI Context Summary

- **Purpose**: Fix 6 input validation gaps — ILIKE injection, markdown injection, missing UUID/enum validation
- **Use When**: Implementing issue #401 fixes across backend and frontend
- **Key Components**: team.service.ts, overrides.controller.ts, overrides.service.ts, rules.controller.ts, policies.service.ts, team.controller.ts, override-list.tsx
- **Critical Dependencies**: `validate()` helper, `AppException`, Zod schemas in @tinyops/shared, existing ILIKE escape pattern
- **Common Patterns**: `escapeIlike()` utility, Zod schema validation via `validate()`, `AppException` for structured errors
- **Related Files**: docs/context/quality-rules.md (QR-003, QR-007, QR-012), packages/shared/src/validation/override-schema.ts

# Input Validation Gaps Implementation Plan (#401)

## Skills To Be Used

- **manage-tests**: Use when implementing test files for the `escapeIlike` utility and validation schemas (Phase 1 & 2)

## Overview

Six input validation gaps allow ILIKE wildcard injection, markdown injection into GitHub PR comments, unvalidated UUID arrays causing 500 errors, and unvalidated enum parameters. All fixes use existing infrastructure (Zod schemas, `validate()` helper, `AppException`). One frontend change adds a character counter to the override reason textarea.

## Current State Analysis

### Key Discoveries:
- `team.service.ts:52` — correct escape pattern already exists: `options.search.replace(/[%_\\]/g, '\\$&')`
- `overrides.controller.ts:50,61` — `@Body() body: { reason?: string }` with zero validation
- `overrides.service.ts:159,218` — reason is interpolated directly into GitHub PR comment markdown
- `rules.controller.ts:552-558` — validates array shape but not element format or array bounds
- `policies.service.ts:126` — raw string interpolation without escaping
- `team.controller.ts:86` — `@Query('status') status?: string` with no enum check
- `team-invitations.ts:17` — schema confirms status is varchar(20), default 'pending'
- `override-list.tsx:90-108` — `handleAction` calls `approveOverride`/`denyOverride` WITHOUT passing reason
- `override-schema.ts:21-24` — override REQUEST already validates reason (10-500 chars), but approve/deny have no schema
- `common/validate.ts` — reusable `validate()` function that throws `AppException` with field-level errors

### Infrastructure Available:
- `validate()` in `apps/api/src/common/validate.ts`
- `AppException` with structured error codes
- Zod schemas exported from `@tinyops/shared`
- Frontend `Textarea` component with `error` prop and `autoResize`
- Frontend `showErrorToast` with action buttons

## What We're NOT Doing

- Adding markdown preview to the reason field (just plain text enforcement)
- Changing existing search UX (escaping is silent — no user-facing warnings)
- Adding character counter to override REQUEST reasons (already validated at 10-500 by `overrideRequestSchema`)
- Modifying the audit log or policy search UI components
- Adding end-to-end tests (unit + integration sufficient for this scope)

## Implementation Approach

Extract a shared `escapeIlike()` utility, apply it to all 4 ILIKE/LIKE locations, add Zod validation to override reason and keepIds, add enum validation for invitation status, sanitize markdown in PR comments, and add a character counter to the frontend override approve/deny flow.

---

## Phase 1: Shared Utility — `escapeIlike()`

### Overview
Extract the repeated ILIKE escape pattern into a single utility function that all services import.

### Implementation:

#### 1. Create escape utility
**File**: `apps/api/src/common/utils/escape-ilike.ts`
**Changes**: New file — single exported function

```typescript
export function escapeIlike(input: string): string {
  return input.replace(/[%_\\]/g, '\\$&');
}
```

#### 2. Refactor existing usage in listMembers
**File**: `apps/api/src/modules/team/team.service.ts:52`
**Changes**: Import and use `escapeIlike` instead of inline replace

```typescript
// Before (line 52):
const escaped = options.search.replace(/[%_\\]/g, '\\$&');

// After:
import { escapeIlike } from '../../common/utils/escape-ilike';
// ...
const escaped = escapeIlike(options.search);
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
**File**: `apps/api/src/common/utils/escape-ilike.test.ts`

- `escapeIlike`: escapes `%` character → `\%`
- `escapeIlike`: escapes `_` character → `\_`
- `escapeIlike`: escapes `\` character → `\\`
- `escapeIlike`: escapes combined `%_\` in single string
- `escapeIlike`: passes through normal alphanumeric strings unchanged
- `escapeIlike`: handles empty string
- `escapeIlike`: handles string with only special characters

### Success Criteria:

#### Automated Verification:
- [ ] `escape-ilike.test.ts` passes all cases
- [ ] TypeScript compiles without errors
- [ ] `listMembers` search behavior unchanged (refactor only)

#### Manual Verification:
- [ ] Team member search still works with normal queries
- [ ] Team member search with `%` returns literal matches, not everything

---

## Phase 2: Fix ILIKE/LIKE Injection (3 locations)

### Overview
Apply `escapeIlike()` to the three unprotected search/filter locations.

### Implementation:

#### 1. Fix searchAuditLog
**File**: `apps/api/src/modules/team/team.service.ts:836`
**Changes**: Escape `filters.search` before ILIKE wrapping

```typescript
// Before (line 836):
if (filters.search) conditions.push(sql`${auditEvents.resourceName} ILIKE ${'%' + filters.search + '%'}`);

// After:
if (filters.search) {
  const escaped = escapeIlike(filters.search);
  conditions.push(sql`${auditEvents.resourceName} ILIKE ${'%' + escaped + '%'}`);
}
```

#### 2. Fix getActivity LIKE filter
**File**: `apps/api/src/modules/team/team.service.ts:786`
**Changes**: Validate `options.filter` against known activity categories via enum, then escape as defense-in-depth. The filter values are predefined category names from the frontend (e.g., `'team'`, `'policy'`, `'rule'`). Enum validation is the primary defense; escaping is belt-and-suspenders.

```typescript
// Add to packages/shared/src/validation/team-schema.ts:
// These match the frontend ActivityFilterChips keys AND the audit action prefixes in the backend
export const ACTIVITY_CATEGORIES = ['team', 'policy', 'rule', 'override', 'integration', 'freeze', 'approval'] as const;
export type ActivityCategory = (typeof ACTIVITY_CATEGORIES)[number];
export const activityCategorySchema = z.enum(ACTIVITY_CATEGORIES, {
  errorMap: () => ({ message: 'Invalid activity filter' }),
});

// In team.controller.ts — validate the filter query param:
const validatedFilter = filter && filter !== 'all'
  ? validate(activityCategorySchema, filter)
  : filter;

// In team.service.ts (line 786) — escape as defense-in-depth:
const escaped = escapeIlike(options.filter);
conditions.push(sql`${auditEvents.action} LIKE ${escaped + '.%'}`);
```

#### 3. Fix policy search
**File**: `apps/api/src/modules/policies/policies.service.ts:126`
**Changes**: Escape `options.search` before ILIKE wrapping

```typescript
// Before (lines 125-130):
if (options.search) {
  const searchTerm = `%${options.search}%`;
  conditions.push(
    sql`(${policies.name} ILIKE ${searchTerm} OR ${policies.description} ILIKE ${searchTerm} OR ${policies.repos}::text ILIKE ${searchTerm})`,
  );
}

// After:
if (options.search) {
  const escaped = escapeIlike(options.search);
  const searchTerm = `%${escaped}%`;
  conditions.push(
    sql`(${policies.name} ILIKE ${searchTerm} OR ${policies.description} ILIKE ${searchTerm} OR ${policies.repos}::text ILIKE ${searchTerm})`,
  );
}
```

### Tests (write alongside implementation — TDD):

#### Integration Tests:
These are unit tests on the `escapeIlike` function (already covered in Phase 1) plus schema validation tests for `activityCategorySchema`. The actual ILIKE behavior is verified via the Phase 1 unit tests — the service methods simply call `escapeIlike`, so correctness is transitive. No DB-dependent integration tests needed for this phase.

- `activityCategorySchema`: accepts 'team', 'policy', 'rule', 'override', 'integration', 'freeze', 'approval'
- `activityCategorySchema`: rejects '%', 'banana', '', 'billing', 'settings' (invalid categories)
- Verify that `escapeIlike` is called in each location (code review confirms import + usage)

### Success Criteria:

#### Automated Verification:
- [ ] All ILIKE tests pass — wildcards are treated as literals
- [ ] TypeScript compiles without errors
- [ ] Existing search functionality preserved (normal text queries)

#### Manual Verification:
- [ ] Audit log search with `%` returns zero or specific results, not all
- [ ] Policy search with `_` returns literal underscore matches

---

## Phase 3: Override Reason Validation + Markdown Sanitization

### Overview
Add Zod validation to the approve/deny reason parameter (max 500 chars). Sanitize reason text before interpolating into GitHub PR comments to prevent markdown injection.

### Implementation:

#### 1. Create approval reason schema
**File**: `packages/shared/src/validation/override-schema.ts`
**Changes**: Add schema for approve/deny body

```typescript
export const overrideDecisionSchema = z.object({
  reason: z
    .string()
    .max(500, 'Reason must be 500 characters or fewer')
    .transform((s) => s.trim() || undefined)
    .optional(),
});

export type OverrideDecisionInput = z.infer<typeof overrideDecisionSchema>;
```

**Note**: The `.optional()` at the end means the field can be absent from the body entirely. The `.transform()` converts empty/whitespace-only strings to `undefined`, so the service never receives `""` as a reason. This prevents producing `Reason: ` (empty) in PR comments. The `.max(500)` is placed before `.transform()` so validation runs on the raw input before trimming.

#### 2. Export from shared package
**File**: `packages/shared/src/index.ts`
**Changes**: The existing `export * from './validation/override-schema'` already re-exports everything from that file — no change needed.

#### 3. Apply validation in controller
**File**: `apps/api/src/modules/policies/overrides.controller.ts:44-63`
**Changes**: Replace untyped body with validated schema

```typescript
import { overrideDecisionSchema } from '@tinyops/shared';
import { validate } from '../../../common/validate';

// approve method (line 50):
@Body() body: unknown,
// Inside method:
const { reason } = validate(overrideDecisionSchema, body);
return this.overridesService.approve(id, req.user.orgId, req.user.userId, reason);

// deny method (line 61):
@Body() body: unknown,
// Inside method:
const { reason } = validate(overrideDecisionSchema, body);
return this.overridesService.deny(id, req.user.orgId, req.user.userId, reason);
```

#### 4. Sanitize reason in PR comments
**File**: `apps/api/src/modules/policies/overrides.service.ts:159,218`
**Changes**: Escape markdown special characters in reason before embedding in PR comment

```typescript
// Add helper at top of service file:
function sanitizeForMarkdown(text: string): string {
  return text.replace(/[[\]()#*_~`>|\\!]/g, '\\$&');
}

// Line 159 (approve):
body: `**TinyOps Override Approved**\n\nOverride approved. Commit status updated to passing.${reason ? `\n\nReason: ${sanitizeForMarkdown(reason)}` : ''}`,

// Line 218 (deny):
body: `**TinyOps Override Denied**\n\nOverride request was denied.${reason ? `\n\nReason: ${sanitizeForMarkdown(reason)}` : ''}\n\nPlease update your PR to meet the policy requirements, or submit a new override request with additional context.`,
```

Also update the `failedOperationsService.record` context bodies (lines 174 and ~230) to use the same sanitized version.

**Note**: `sanitizeForMarkdown` is placed in the service file for now. If future services need markdown sanitization (e.g., notification emails), extract to `apps/api/src/common/utils/sanitize-markdown.ts`.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `overrideDecisionSchema`: accepts `undefined` reason (optional)
- `overrideDecisionSchema`: accepts reason with 500 characters
- `overrideDecisionSchema`: rejects reason with 501 characters
- `overrideDecisionSchema`: accepts empty object (reason omitted)
- `overrideDecisionSchema`: transforms empty string `""` to `undefined`
- `overrideDecisionSchema`: transforms whitespace-only `"   "` to `undefined`
- `overrideDecisionSchema`: trims whitespace from valid reasons
- `sanitizeForMarkdown`: escapes `[link](url)` → `\[link\]\(url\)`
- `sanitizeForMarkdown`: escapes `# heading` → `\# heading`
- `sanitizeForMarkdown`: passes plain text unchanged
- `sanitizeForMarkdown`: escapes `**bold**` → `\*\*bold\*\*`
- `sanitizeForMarkdown`: does NOT escape hyphens (normal prose with dashes is preserved)

#### Integration Tests:
- POST `/overrides/:id/approve` with 501-char reason → 400 VALIDATION_FAILED
- POST `/overrides/:id/approve` with valid reason → succeeds
- POST `/overrides/:id/deny` with markdown injection `[phish](http://evil.com)` → sanitized in PR comment

### Success Criteria:

#### Automated Verification:
- [ ] Schema validation tests pass
- [ ] Sanitization tests pass
- [ ] TypeScript compiles without errors

#### Manual Verification:
- [ ] Approve with long reason (>500) returns clean 400 error
- [ ] Approve with markdown characters doesn't render as links in GitHub PR comment

---

## Phase 4: keepIds UUID Array Validation

### Overview
Replace the manual array check with a proper Zod schema that validates each element as a UUID and bounds the array size.

### Implementation:

#### 1. Add schema to controller-schemas
**File**: `packages/shared/src/validation/controller-schemas.ts`
**Changes**: Add prioritize rules schema

```typescript
export const prioritizeRulesSchema = z.object({
  keepIds: z
    .array(z.string().uuid('Each rule ID must be a valid UUID'))
    .min(1, 'At least one rule ID is required')
    .max(500, 'Cannot prioritize more than 500 rules at once'),
});

export type PrioritizeRulesInput = z.infer<typeof prioritizeRulesSchema>;
```

#### 2. Replace manual validation in controller
**File**: `apps/api/src/modules/rules/rules.controller.ts:546-561`
**Changes**: Use `validate()` instead of manual check

```typescript
import { prioritizeRulesSchema } from '@tinyops/shared';
import { validate } from '../../common/validate';

@Post('prioritize')
@Roles('owner', 'admin')
async prioritizeRules(
  @Body() body: unknown,
  @Req() req: AuthenticatedRequest,
) {
  const { keepIds } = validate(prioritizeRulesSchema, body);
  await this.rulesService.prioritizeForDowngrade(req.user.orgId, keepIds);
  return { success: true };
}
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `prioritizeRulesSchema`: accepts array of valid UUIDs
- `prioritizeRulesSchema`: rejects empty array
- `prioritizeRulesSchema`: rejects array with non-UUID string
- `prioritizeRulesSchema`: rejects array with 501 elements
- `prioritizeRulesSchema`: accepts array with 500 elements

#### Integration Tests:
- POST `/rules/prioritize` with `keepIds: ['not-a-uuid']` → 400 with field error
- POST `/rules/prioritize` with `keepIds: []` → 400 "at least one rule ID"
- POST `/rules/prioritize` with valid UUIDs → 200 success

### Success Criteria:

#### Automated Verification:
- [ ] Schema tests pass
- [ ] TypeScript compiles without errors
- [ ] No 500 errors on malformed input (always 400)

#### Manual Verification:
- [ ] Downgrade prioritization UI still works normally
- [ ] Invalid state produces user-friendly error toast (not generic 500)

---

## Phase 5: Invitation Status Enum Validation

### Overview
Add enum validation for the `status` query parameter on `listInvitations` to reject invalid values with a clean 400.

### Implementation:

#### 1. Add invitation status enum to team-schema
**File**: `packages/shared/src/validation/team-schema.ts`
**Changes**: Add status validation schema

```typescript
export const INVITATION_STATUSES = ['pending', 'accepted', 'revoked'] as const;
export type InvitationStatus = (typeof INVITATION_STATUSES)[number];

export const invitationStatusSchema = z.enum(INVITATION_STATUSES, {
  errorMap: () => ({ message: 'Status must be pending, accepted, or revoked' }),
});
```

#### 2. Validate in controller
**File**: `apps/api/src/modules/team/team.controller.ts:84-89`
**Changes**: Validate status param before passing to service

```typescript
import { invitationStatusSchema } from '@tinyops/shared';
import { validate } from '../../common/validate';

@Get('invitations')
@Roles('owner', 'admin')
async listInvitations(
  @Req() req: AuthenticatedRequest,
  @Query('status') status?: string,
) {
  const validatedStatus = status ? validate(invitationStatusSchema, status) : undefined;
  return this.teamService.listInvitations(req.user.orgId, validatedStatus);
}
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `invitationStatusSchema`: accepts 'pending'
- `invitationStatusSchema`: accepts 'accepted'
- `invitationStatusSchema`: accepts 'revoked'
- `invitationStatusSchema`: rejects 'banana'
- `invitationStatusSchema`: rejects empty string

#### Integration Tests:
- GET `/team/invitations?status=banana` → 400 VALIDATION_FAILED
- GET `/team/invitations?status=pending` → 200 with filtered results
- GET `/team/invitations` (no status) → 200 with default 'pending' results

### Success Criteria:

#### Automated Verification:
- [ ] Schema tests pass
- [ ] TypeScript compiles without errors

#### Manual Verification:
- [ ] Invitations tab/filter still works with valid statuses
- [ ] Invalid URL-manipulated status returns clean error

---

## Phase 6: Frontend — Override Reason Character Counter

### Overview
Add a reason textarea with character counter to the override approve/deny confirmation flow. Counter appears at 400+ characters, hard stop at 500.

### Implementation:

#### 1. Add reason state and textarea to override-list
**File**: `apps/web/src/components/policies/override-list.tsx`
**Changes**: Add state for reason, render textarea in confirmation dialog, pass reason to API

```typescript
// Add state (near other useState declarations):
const [reason, setReason] = useState('');

// Reset reason when confirming state changes:
// In the setConfirming calls, also reset: setReason('');

// In the confirmation dialog (between the confirm question text and buttons, line ~234):
<div className="relative">
  <Textarea
    placeholder="Brief reason for your decision (optional)"
    value={reason}
    onChange={(e) => {
      const value = e.target.value.slice(0, 500);
      setReason(value);
    }}
    rows={2}
    autoResize
    maxRows={4}
    className={reason.length >= 500 ? 'border-status-danger focus:ring-status-danger' : ''}
  />
  <span
    className={`text-2xs text-right block mt-1 transition-opacity duration-150 ${
      reason.length >= 400 ? 'opacity-100' : 'opacity-0 pointer-events-none'
    } ${reason.length >= 500 ? 'text-status-danger' : 'text-content-tertiary'}`}
  >
    {reason.length} / 500
  </span>
</div>

// Update handleAction to pass reason (lines 96, 99):
await apiClient.approveOverride(overrideId, reason || undefined);
// and
await apiClient.denyOverride(overrideId, reason || undefined);

// Reset reason after action:
setReason('');
```

#### 2. Verify API client already accepts reason
**File**: `apps/web/src/lib/api-client.ts:653-662`
**Changes**: The API client methods already accept `reason?: string` — no change needed. Confirm they pass it in the body:

```typescript
approveOverride: (id: string, reason?: string) =>
  post(`/api/overrides/${id}/approve`, { reason }),
denyOverride: (id: string, reason?: string) =>
  post(`/api/overrides/${id}/deny`, { reason }),
```

### Tests (write alongside implementation — TDD):

Frontend component behavior — manual testing is primary here.

### Success Criteria:

#### Automated Verification:
- [ ] TypeScript compiles without errors
- [ ] No lint errors

#### Manual Verification:
- [ ] Override approve shows textarea in confirmation step
- [ ] Override deny shows textarea in confirmation step
- [ ] Character counter fades in smoothly at 400+ characters (not abrupt pop-in)
- [ ] Counter turns red at 500 characters
- [ ] Textarea border turns red at 500 characters
- [ ] Pasting 600+ characters trims to 500 (no silent discard, text is visible up to limit)
- [ ] Cannot type beyond 500 characters
- [ ] Reason is sent to API when provided
- [ ] Approval works without reason (optional field)
- [ ] Textarea resets when switching between overrides

---

## Testing Strategy

Tests are integrated into each phase above (TDD approach). Summary:

| Phase | Test Type | File |
|-------|-----------|------|
| 1 | Unit | `apps/api/src/common/utils/escape-ilike.test.ts` |
| 2 | Unit | `packages/shared/src/validation/team-schema.test.ts` (activityCategorySchema tests) |
| 3 | Unit | `packages/shared/src/validation/override-schema.test.ts` (extend existing) |
| 4 | Unit | `packages/shared/src/validation/controller-schemas.test.ts` (extend existing) |
| 5 | Unit | `packages/shared/src/validation/team-schema.test.ts` (invitationStatusSchema tests) |
| 6 | Manual | Browser testing of override approval flow |

## Performance Considerations

- `escapeIlike()` is O(n) on input length — negligible for search strings
- No new database queries or indexes needed
- Zod validation adds microseconds per request — already used across the codebase
- `sanitizeForMarkdown()` runs once per approve/deny — not a hot path

## Quality Rules Compliance (REQUIRED)

| Rule | Relevant? | How Satisfied |
|------|-----------|---------------|
| QR-001: No sequential loop updates | No | N/A — no batch operations |
| QR-002: All queries must have limits | No | N/A — no new queries |
| QR-003: No raw parseInt | Yes | Using Zod schema validation instead of manual parsing |
| QR-004: JSONB typed access | No | N/A — no JSONB columns touched |
| QR-005: Rate limiting fails closed | No | N/A — no rate limiting changes |
| QR-006: Dedup respects TTL | No | N/A — no dedup changes |
| QR-007: Token validation checks format | Yes | UUID validation uses `z.string().uuid()` — validates format, not just length |
| QR-008: Public endpoints rate limited | No | N/A — all endpoints here are authenticated |
| QR-009: Fire-and-forget error logging | No | N/A — no new async operations |
| QR-010: Loops have timeouts | No | N/A — no loops |
| QR-011: DB commit before side-effects | No | N/A — no new transaction patterns |
| QR-012: No hardcoded enum strings | Yes | Invitation statuses defined as `INVITATION_STATUSES` const array, imported from shared |
| QR-013: Use centralized config | No | N/A — no env vars |
| QR-014: Distinct states | No | N/A — no new statuses |
| QR-015: Bulk-load before loop | No | N/A — no loops |

## References

- Original issue: GitHub #401
- Existing escape pattern: `apps/api/src/modules/team/team.service.ts:52`
- Validation helper: `apps/api/src/common/validate.ts`
- Override request schema: `packages/shared/src/validation/override-schema.ts`
- Team schema: `packages/shared/src/validation/team-schema.ts`
- Controller schemas: `packages/shared/src/validation/controller-schemas.ts`
- Frontend override UI: `apps/web/src/components/policies/override-list.tsx`
- Overrides service (PR comments): `apps/api/src/modules/policies/overrides.service.ts:159,218`
