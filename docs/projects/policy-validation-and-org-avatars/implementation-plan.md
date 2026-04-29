## AI Context Summary

- **Purpose**: Add Zod validation to policy endpoints, improve clause builder UX with type-aware operators and inline validation, null-guard webhook payloads, and auto-fetch GitHub org avatars
- **Use When**: Implementing issue #141 (policy validation) and the quick-win portion of issue #82 (org avatar auto-fetch)
- **Key Components**: policy-schema.ts (shared), policies.controller.ts, policy-webhook.controller.ts, clause-builder.tsx, new/page.tsx, scope-picker.tsx, organizations schema, api-client.ts, auth.ts
- **Critical Dependencies**: Existing Zod pattern in `packages/shared/src/validation/rule-schema.ts`, shared types in `packages/shared/src/types/policy.ts`, global exception filter in `apps/api/src/common/exception-filter.ts`
- **Common Patterns**: Zod `.safeParse()` with field-level error formatting (see `rule-parser.service.ts:34-40`), `BadRequestException` with details object for structured errors
- **Related Files**: `packages/shared/src/types/rule.ts` (ConditionConfig, Operator types), `packages/shared/src/constants/policy-templates.ts` (template structure)

# Policy Validation & Org Avatar Auto-Fetch — Implementation Plan

## Skills To Be Used

- **manage-tests**: Use when implementing test files in Phase 1 (schema validation) and Phase 2 (webhook guards)

## Overview

Policy enforcement is TinyOps's core product. Right now, policy create/update endpoints accept `Record<string, unknown>` and cast fields with `as string` — zero validation. Malformed conditions, invalid enums, and missing fields pass straight to the database and cause silent evaluation failures. GitHub webhook payloads are similarly unguarded.

This plan fixes the trust-critical validation gap (issue #141) and adds a 30-minute quick win for org identity (issue #82: auto-fetch GitHub org avatar during integration connect).

## Current State Analysis

### Key Discoveries:

- **~28 unsafe `as` casts** across policy files (controller, webhook controller, service, enforcement service)
- **Double casts** at `policies.service.ts` — `(input.repos ?? []) as unknown as Record<string, unknown>` bypasses all type checking
- **Webhook payload** at `policy-webhook.controller.ts:80` — `(pr.head as Record<string, unknown>).sha` will crash on incomplete payloads
- **`policyWebhookSecret` column does not exist** in `packages/db/src/schema/organizations.ts` — the field is referenced at `policy-webhook.controller.ts:104` but was never migrated. Webhook signature verification is currently non-functional. This is a pre-existing issue; this plan does not add the column but acknowledges it.
- **Existing Zod pattern** at `packages/shared/src/validation/rule-schema.ts:29-42` — `operatorEnum`, `conditionSchema` already defined and partially reusable
- **`conditionSchema` is missing `channel` field** — `ConditionConfig` in `types/rule.ts:32` includes `channel?: string` but the Zod schema at `rule-schema.ts:44-50` omits it. We must create a superset `policyConditionSchema` rather than reusing `conditionSchema` directly.
- **Global exception filter** at `apps/api/src/common/exception-filter.ts:30` — extracts `obj.errors ?? obj.details` from HttpException and outputs as `details` in the JSON response. Our `validate()` helper will use `errors` key, which the filter maps to `details` in the response body. The frontend reads `data.details`.
- **Frontend validation** at `new/page.tsx:63-66` — only checks truthy provider/check/operator, no type-awareness or value validation
- **ClauseBuilder** at `clause-builder.tsx:37-49` — shows all 11 operators for every check type, and omits the `matches` operator that exists in the backend
- **No org avatar fields** in `packages/db/src/schema/organizations.ts` — only id, name, slug, plan, stripe, timezone, approvalSettings
- **No edit policy UI** — the detail page has Overview/Check History/Overrides/Settings tabs but no edit flow. The PUT endpoint exists but has no frontend. This plan validates the PUT endpoint but defers the edit UI.
- **Session transport** — JWT callback in `auth.ts:164-206` only stores `userId`, `orgId`, `orgRole`, `name`. No org-level data. Adding a DB query in the JWT callback would run on every request. For the avatar, we will use a client-side API call instead of JWT.

### Design Decisions:

- **`type` is immutable after creation** — `updatePolicySchema` intentionally omits `type`. Zod will silently strip it if sent.
- **`matches` operator included in `list` category** — existing policies and templates use `matches` (e.g., `any_match` uses glob internally via `globMatch`). We include `matches` in the `list` and `string` operator categories so it remains usable.
- **Breaking API change is intentional** — create/update endpoints will now return 400 for previously-accepted invalid input. This catches bugs at the boundary.

## What We're NOT Doing

- Full avatar upload UI with crop/preview/S3 storage (deferred — issue #148)
- Organization settings tab in UI (deferred — issue #155)
- Policy health indicators (green/yellow/red) in list view (deferred — issue #149)
- Policy dry run / test flow (deferred — issue #150)
- Auto-generated policy name suggestions (deferred — issue #151)
- Circuit breaker notification inside TinyOps UI (deferred — issue #152)
- Policy evaluation error recording in Check History (deferred — issue #153)
- GitHub commit status message improvements (deferred — issue #154)
- NestJS class-validator / ValidationPipe setup (using Zod directly, matching existing pattern)
- Edit policy UI (deferred — the PUT endpoint is validated but the frontend edit flow is a separate issue)
- Adding the missing `policyWebhookSecret` column (pre-existing issue, out of scope — webhook signature verification was already non-functional)
- Retroactive scan of existing malformed policies (deferred — valuable follow-up but out of scope)

## Implementation Approach

Work in 4 phases, each independently testable and shippable:

1. **Shared Zod schema** — create `policy-schema.ts` with a superset condition schema, check-to-operator mapping
2. **Backend validation** — apply schema in controllers, null-guard webhooks, structured error responses
3. **Frontend validation** — type-aware operators, value hints, inline errors, step gate feedback, accessibility
4. **Org avatar quick win** — add DB column, fetch GitHub org avatar during connect, display in sidebar via API call

---

## Phase 1: Shared Policy Validation Schema

### Overview
Create a Zod schema for policy create/update in `packages/shared`. We create a `policyConditionSchema` that extends the existing `conditionSchema` with the missing `channel` field, rather than reusing `conditionSchema` directly. Export from the shared package index.

### Implementation:

#### 1. Policy Schema
**File**: `packages/shared/src/validation/policy-schema.ts`
**Changes**: New file — Zod schemas for CreatePolicy and UpdatePolicy

```typescript
import { z } from 'zod';
import { operatorEnum } from './rule-schema';

// Superset of conditionSchema — includes `channel` field that ConditionConfig has
// but the original conditionSchema in rule-schema.ts omits.
export const policyConditionSchema = z.object({
  provider: z.string().min(1),
  check: z.string().min(1),
  operator: operatorEnum,
  value: z.union([z.string(), z.number(), z.boolean()]).optional(),
  repo: z.string().min(1).optional(),
  channel: z.string().min(1).optional(),
});

export const policyTypeEnum = z.enum(['pr', 'deploy', 'org']);
export const enforcementLevelEnum = z.enum(['advisory', 'warn', 'block']);

export const policyConditionGroupSchema = z.object({
  logic: z.enum(['and', 'or']),
  conditions: z
    .array(policyConditionSchema)
    .min(1, 'At least one condition is required'),
});

export const createPolicySchema = z.object({
  name: z
    .string()
    .min(2, 'Policy name must be at least 2 characters')
    .max(64, 'Policy name must be 64 characters or fewer')
    .regex(
      /^[a-zA-Z0-9][a-zA-Z0-9 _-]*$/,
      'Policy name must start with a letter or number and contain only letters, numbers, spaces, hyphens, or underscores',
    ),
  description: z.string().max(500).optional(),
  type: policyTypeEnum,
  enforcementLevel: enforcementLevelEnum.default('advisory'),
  conditions: policyConditionGroupSchema,
  repos: z
    .array(
      z
        .string()
        .regex(/^[^/\s]+\/[^/\s]+$/, 'Repository must be in owner/repo format'),
    )
    .optional()
    .default([]),
  message: z
    .string()
    .max(500, 'Violation message must be 500 characters or fewer')
    .optional(),
  templateId: z.string().optional(),
});

// Update schema: all fields optional, `type` intentionally omitted (immutable after creation).
// `repos` uses `.optional()` without `.default()` — Drizzle treats `undefined` as "don't update".
// `.nullable(false)` is implicit since we don't chain `.nullable()`.
export const updatePolicySchema = z.object({
  name: z
    .string()
    .min(2, 'Policy name must be at least 2 characters')
    .max(64, 'Policy name must be 64 characters or fewer')
    .regex(
      /^[a-zA-Z0-9][a-zA-Z0-9 _-]*$/,
      'Policy name must start with a letter or number',
    )
    .optional(),
  description: z.string().max(500).optional(),
  enforcementLevel: enforcementLevelEnum.optional(),
  conditions: policyConditionGroupSchema.optional(),
  repos: z
    .array(
      z
        .string()
        .regex(/^[^/\s]+\/[^/\s]+$/, 'Repository must be in owner/repo format'),
    )
    .optional(),
  message: z.string().max(500).optional(),
});

export type CreatePolicyInput = z.infer<typeof createPolicySchema>;
export type UpdatePolicyInput = z.infer<typeof updatePolicySchema>;
```

#### 2. Export from shared package
**File**: `packages/shared/src/index.ts`
**Changes**: Add export for the new policy schema

Add after the existing `rule-schema` export:
```typescript
export * from './validation/policy-schema';
```

#### 3. Check-to-operator type mapping (shared constant)
**File**: `packages/shared/src/constants/policy-checks.ts`
**Changes**: New file — defines which operators are valid for each check type, with a fallback for unknown checks

```typescript
export type CheckCategory = 'numeric' | 'string' | 'list' | 'boolean';

export const CHECK_CATEGORIES: Record<string, CheckCategory> = {
  'pr.lines_changed': 'numeric',
  'pr.age': 'numeric',
  'repo.open_prs': 'numeric',
  'billing.mtd': 'numeric',
  'billing.projected': 'numeric',
  'pr.files': 'list',
  'pr.labels': 'list',
  'pr.review_status': 'string',
};

// `matches` included in list and string categories (used by glob-based conditions)
export const OPERATORS_BY_CATEGORY: Record<CheckCategory, string[]> = {
  numeric: ['gt', 'lt', 'eq', 'gte', 'lte'],
  string: ['eq', 'contains', 'not_contains', 'matches', 'is_empty', 'is_not_empty'],
  list: ['any_match', 'none_match', 'contains', 'not_contains', 'matches', 'is_empty', 'is_not_empty'],
  boolean: ['eq', 'is_empty', 'is_not_empty'],
};

// All operators — used as fallback when check category is unknown
export const ALL_OPERATORS = [
  'gt', 'lt', 'eq', 'gte', 'lte',
  'contains', 'not_contains', 'matches',
  'any_match', 'none_match',
  'is_empty', 'is_not_empty',
];

// Value hints — show exactly what to type, no ambiguity
export const VALUE_HINTS: Record<string, string> = {
  'pr.lines_changed': '500',
  'pr.age': '3',
  'repo.open_prs': '10',
  'billing.mtd': '500',
  'billing.projected': '1000',
  'pr.files': '*.test.* (glob)',
  'pr.labels': 'bug',
  'pr.review_status': 'approved',
};

// Helper to get operators for a check, with fallback to all operators for unknown checks
export function getOperatorsForCheck(check: string): string[] {
  const category = CHECK_CATEGORIES[check];
  return category ? OPERATORS_BY_CATEGORY[category] : ALL_OPERATORS;
}
```

Export from shared index:
```typescript
export * from './constants/policy-checks';
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `createPolicySchema`: valid input passes, missing name rejects, empty conditions rejects, invalid type rejects, invalid enforcement level rejects, invalid repo format rejects, message over 500 chars rejects, name with special characters rejects, condition with `channel` field passes (superset test)
- `updatePolicySchema`: all fields optional passes, invalid fields reject individually, `null` for repos is rejected (not nullable), `type` field is silently stripped
- `policyConditionGroupSchema`: empty conditions array rejects, valid condition passes, condition with invalid operator rejects, condition with `matches` operator passes
- `getOperatorsForCheck`: known check returns category-specific operators, unknown check returns all operators

#### Integration Tests:
- Schema output types are compatible with the service layer's expectations (conditions can be cast to `Record<string, unknown>` for Drizzle JSONB)

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/shared build` succeeds
- [ ] All schema unit tests pass
- [ ] TypeScript compiles with no errors across the monorepo

#### Manual Verification:
- [ ] Schema rejects all known-bad inputs from the audit (empty conditions, invalid types, etc.)

---

## Phase 2: Backend Validation & Webhook Guards

### Overview
Apply Zod schemas in the policies controller. Replace `Record<string, unknown>` body types with validated input. Add null guards to webhook payload parsing. Return structured 400 errors via the existing global exception filter.

**Error flow documentation**: `validate()` throws `BadRequestException({ message, errors })` → exception filter extracts `obj.errors` into `details` (line 30) → response body is `{ statusCode: 400, message, details: { field: msg } }` → `api-client.ts` reads `data.details`. This chain is load-bearing — if anyone changes the key name in `validate()`, verify it still maps through the filter.

### Implementation:

#### 1. Validation helper
**File**: `apps/api/src/common/validate.ts`
**Changes**: New file — thin wrapper around Zod `.safeParse()` that throws `BadRequestException` with field-level errors

```typescript
import { BadRequestException } from '@nestjs/common';
import type { ZodSchema } from 'zod';

export function validate<T>(schema: ZodSchema<T>, data: unknown): T {
  const result = schema.safeParse(data);
  if (result.success) return result.data;

  const fields: Record<string, string> = {};
  for (const issue of result.error.issues) {
    const path = issue.path.join('.');
    if (!fields[path]) {
      fields[path] = issue.message;
    }
  }

  throw new BadRequestException({
    message: 'Validation failed',
    errors: fields,
  });
}
```

#### 2. Policies controller — validated create/update
**File**: `apps/api/src/modules/policies/policies.controller.ts`
**Changes**: Import validate helper and schemas, replace `as` casts with validated input

```typescript
import { createPolicySchema, updatePolicySchema } from '@tinyops/shared';
import { validate } from '../../common/validate';

// Replace the create method:
@Post()
@Audit({ action: 'policy.created', resourceType: 'policy' })
async create(@Req() req: AuthenticatedRequest, @Body() body: Record<string, unknown>) {
  const input = validate(createPolicySchema, body);
  return this.policiesService.create(req.user.orgId, input);
}

// Replace the update method:
@Put(':id')
@Audit({ action: 'policy.edited', resourceType: 'policy' })
async update(@Req() req: AuthenticatedRequest, @Param('id') id: string, @Body() body: Record<string, unknown>) {
  await this.policiesService.findById(id, req.user.orgId);
  const input = validate(updatePolicySchema, body);
  return this.policiesService.update(id, input);
}
```

#### 3. Policies service — typed inputs
**File**: `apps/api/src/modules/policies/policies.service.ts`
**Changes**: Replace local `CreatePolicyInput` and `UpdatePolicyInput` interfaces with Zod-inferred types from shared

Replace the local interface definitions with:
```typescript
import type { CreatePolicyInput, UpdatePolicyInput } from '@tinyops/shared';
```

Note: The cast to `Record<string, unknown>` for Drizzle JSONB columns is still needed in the `.values()` and `.set()` calls. The key difference is the data is now *validated* before reaching this point.

#### 4. Webhook null guards
**File**: `apps/api/src/modules/policies/policy-webhook.controller.ts`
**Changes**: Add null/type checks before accessing nested webhook payload fields. Replace the block from `const body = req.body` through the sha extraction.

```typescript
const body = req.body as Record<string, unknown>;
const action = typeof body.action === 'string' ? body.action : null;

if (!action) {
  return { ok: false, error: 'Missing or invalid action field' };
}

const relevantActions = ['opened', 'synchronize', 'reopened', 'labeled', 'unlabeled'];
if (!relevantActions.includes(action)) {
  return { ok: true, processed: false, reason: `Ignored action: ${action}` };
}

const pr = body.pull_request as Record<string, unknown> | undefined;
const repoData = body.repository as Record<string, unknown> | undefined;

if (!pr || !repoData) {
  return { ok: false, error: 'Missing pull_request or repository data' };
}

const repo = typeof repoData.full_name === 'string' ? repoData.full_name : null;
const prNumber = typeof pr.number === 'number' ? pr.number : null;
const head = pr.head as Record<string, unknown> | undefined;
const sha = typeof head?.sha === 'string' ? head.sha : null;

if (!repo || !prNumber || !sha) {
  this.logger.warn(`Incomplete PR payload from ${orgId}: repo=${repo}, pr=${prNumber}, sha=${sha}`);
  return { ok: false, error: 'Incomplete pull_request payload: missing repo, prNumber, or sha' };
}
```

#### 5. Webhook secret access — document pre-existing issue
**File**: `apps/api/src/modules/policies/policy-webhook.controller.ts`
**Changes**: The `getWebhookSecret` method at line 97 references `policyWebhookSecret` which does not exist in the DB schema — this is a pre-existing issue where the column was never migrated. We narrow the cast for type safety but do NOT add the column in this PR. Add a code comment documenting the issue.

```typescript
private async getWebhookSecret(orgId: string): Promise<string | null> {
  const db = getDb();
  const [org] = await db
    .select()
    .from(organizations)
    .where(eq(organizations.id, orgId))
    .limit(1);
  // policyWebhookSecret column does not exist yet — always returns null.
  // See: https://github.com/Okekejr/tinyops/issues/141#webhook-secret-migration
  const record = org as Record<string, unknown> | undefined;
  const secret = record?.policyWebhookSecret;
  return typeof secret === 'string' ? secret : null;
}
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `validate()` helper: returns data on valid input, throws BadRequestException with field-level errors on invalid input, error object has `errors` key (not `details` — the filter remaps it)
- Policy controller create: valid body returns policy, invalid body returns 400 with field errors, missing name returns specific field error
- Policy controller update: partial body validates, invalid fields return 400, `type` in body is ignored
- Webhook controller: missing `pr.head.sha` returns error response (not crash), missing `action` returns error, non-string `action` returns error, complete payload processes normally

#### Integration Tests:
- POST `/api/policies` with invalid body returns `{ statusCode: 400, message: "Validation failed", details: { "name": "..." } }`
- PUT `/api/policies/:id` with invalid enforcementLevel returns field-specific error
- Webhook with incomplete PR payload returns `{ ok: false, error: "..." }` (not 500)

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/api build` succeeds
- [ ] All unit and integration tests pass
- [ ] TypeScript compiles clean

#### Manual Verification:
- [ ] Send malformed POST to `/api/policies` — returns 400 with field-level errors in `details`
- [ ] Send valid POST — policy created successfully
- [ ] Send webhook with `pr.head` missing — returns graceful error, not 500

---

## Phase 3: Frontend Validation & Clause Builder UX

### Overview
Add type-aware operator filtering in the ClauseBuilder, value field placeholders per check type, inline validation with error messages, repo format validation in ScopePicker, step gate feedback with proper accessibility, and human-readable backend error display. All new interactive elements must be accessible (aria-live, focus management, reduced-motion support).

### Implementation:

#### 1. API client — structured error support (MUST be done first in this phase)
**File**: `apps/web/src/lib/api-client.ts`
**Changes**: Add `details` field to `ApiError` class. Parse `details` from API error responses. Without this change, no field-level errors will reach the frontend.

```typescript
class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
    public details?: Record<string, string>,
  ) {
    super(message);
  }
}

// In request() — replace the error handling:
if (!res.ok) {
  const data = await res.json().catch(() => ({}));
  throw new ApiError(
    data.message || `Request failed (${res.status})`,
    res.status,
    data.details,
  );
}
```

#### 2. Type-aware operator filtering
**File**: `apps/web/src/components/policy-builder/clause-builder.tsx`
**Changes**: Import `getOperatorsForCheck`, `VALUE_HINTS`, `CHECK_CATEGORIES` from shared. Filter OPERATORS dropdown based on selected check's category. Show placeholder from VALUE_HINTS. Reset operator when check changes if current operator is incompatible.

Key changes:
- Import shared constants at top
- In the operator `<select>`: filter OPERATORS to only those returned by `getOperatorsForCheck(clause.check)`. If check is empty, show all operators.
- In the value `<input>`: set `placeholder` to `VALUE_HINTS[clause.check] ?? 'value'`
- For numeric checks: use `type="text" inputMode="numeric" pattern="[0-9]*"` (not `type="number"` — avoids spinner arrows in compact layout per Vercel/Stripe convention)
- In `updateCondition` when `check` changes: if current operator is not in the new check's operator list, reset operator to `''` and leave the operator `<select>` focused (draws attention without an explicit message)
- When operator resets due to check change: also reset value to `''`
- Add `matches` to the OPERATORS constant list: `{ value: 'matches', label: 'matches' }`

#### 3. Inline validation errors in clause builder
**File**: `apps/web/src/components/policy-builder/clause-builder.tsx`
**Changes**: Add per-condition error state. Validate on blur. Show inline error text below the condition row with `role="alert"` for screen readers.

```typescript
const [errors, setErrors] = useState<Record<number, string>>({});

const validateValue = (index: number, clause: Clause) => {
  if (['is_empty', 'is_not_empty'].includes(clause.operator)) {
    setErrors((prev) => ({ ...prev, [index]: '' }));
    return;
  }
  const category = CHECK_CATEGORIES[clause.check];
  if (category === 'numeric' && clause.value && isNaN(Number(clause.value))) {
    setErrors((prev) => ({ ...prev, [index]: 'Value must be a number' }));
    return;
  }
  setErrors((prev) => ({ ...prev, [index]: '' }));
};

// In JSX, below the condition row:
{errors[index] && (
  <p className="text-2xs text-danger mt-1" role="alert">{errors[index]}</p>
)}
```

Add `aria-label` attributes to each `<select>` element:
- Provider: `aria-label="Condition provider"`
- Check: `aria-label="Check type"`
- Operator: `aria-label="Operator"`

#### 4. Repo format validation and duplicate feedback
**File**: `apps/web/src/components/policy-builder/scope-picker.tsx`
**Changes**: Validate `owner/repo` format before adding. Show distinct messages for invalid format vs duplicate. Add helper text explaining the format.

```typescript
const [repoError, setRepoError] = useState('');

const addRepo = () => {
  const trimmed = repoInput.trim();
  if (!trimmed) return;
  if (repos.includes(trimmed)) {
    setRepoError('This repository is already added');
    return;
  }
  if (!/^[^/\s]+\/[^/\s]+$/.test(trimmed)) {
    setRepoError('Must be in owner/repo format (e.g. acme/api)');
    return;
  }
  setRepoError('');
  onChange([...repos, trimmed]);
  setRepoInput('');
};
```

Below the input, add helper text:
```tsx
<p className="text-2xs text-content-tertiary mt-1">
  Format: owner/repo — e.g. acme/api
</p>
{repoError && (
  <p className="text-2xs text-danger mt-1" role="alert">{repoError}</p>
)}
```

Clear error when input changes: `onChange={(e) => { setRepoInput(e.target.value); setRepoError(''); }}`

#### 5. Policy name validation
**File**: `apps/web/src/app/(dashboard)/policies/new/page.tsx`
**Changes**: Add name validation on blur — min 2 chars, max 64, valid characters. Show inline error below the name input on step 4 with `role="alert"`.

```typescript
const [nameError, setNameError] = useState('');

const validateName = () => {
  const trimmed = name.trim();
  if (trimmed.length > 0 && trimmed.length < 2) {
    setNameError('Policy name must be at least 2 characters');
  } else if (trimmed.length > 64) {
    setNameError('Policy name must be 64 characters or fewer');
  } else if (trimmed && !/^[a-zA-Z0-9][a-zA-Z0-9 _-]*$/.test(trimmed)) {
    setNameError('Must start with a letter or number');
  } else {
    setNameError('');
  }
};
```

#### 6. Step gate feedback (with accessibility and cleanup)
**File**: `apps/web/src/app/(dashboard)/policies/new/page.tsx`
**Changes**: When Next button cannot proceed, clicking it shows a persistent hint until the condition is met. Uses `aria-live="polite"` for screen reader announcements. Timeout ref is cleaned up properly. Hint clears on step change.

```typescript
const [showHint, setShowHint] = useState('');
const hintTimeoutRef = useRef<NodeJS.Timeout>();

// Cleanup on unmount
useEffect(() => () => clearTimeout(hintTimeoutRef.current), []);

// Clear hint on step change
useEffect(() => {
  setShowHint('');
  clearTimeout(hintTimeoutRef.current);
}, [step]);

const getStepHint = () => {
  if (step === 1 && !isTypeValid) return 'Select a policy type';
  if (step === 2 && !isConditionsValid) return 'Add at least one complete condition (provider, check, and operator)';
  if (step === 3 && !isEnforcementValid) return 'Choose an enforcement level';
  return '';
};

// In JSX — Next button (clickable for feedback, not truly disabled):
<div className="relative">
  <Button
    size="sm"
    onClick={() => {
      const hint = getStepHint();
      if (hint) {
        clearTimeout(hintTimeoutRef.current);
        setShowHint(hint);
        hintTimeoutRef.current = setTimeout(() => setShowHint(''), 5000);
        return;
      }
      setStep(step + 1);
    }}
    className={cn(getStepHint() && 'opacity-60')}
    aria-disabled={!!getStepHint() || undefined}
  >
    Next <ArrowRight className="h-3.5 w-3.5" />
  </Button>
  <div aria-live="polite" className="absolute top-full mt-2 right-0 sm:right-auto">
    {showHint && (
      <motion.p
        initial={prefersReducedMotion ? false : { opacity: 0 }}
        animate={{ opacity: 1 }}
        className="text-2xs text-warning max-w-[200px] sm:whitespace-nowrap sm:max-w-none"
      >
        {showHint}
      </motion.p>
    )}
  </div>
</div>
```

Note: Uses absolute positioning to avoid layout shift. The hint is inside an `aria-live="polite"` container. Import `useReducedMotion` from framer-motion (already used in settings page).

#### 7. Display backend field-level errors (human-readable)
**File**: `apps/web/src/app/(dashboard)/policies/new/page.tsx`
**Changes**: Parse structured error response from API. Map developer field paths to human-readable step references. Focus moves to the error container on submission failure.

```typescript
const errorRef = useRef<HTMLDivElement>(null);

// Field path to human label mapping
const FIELD_LABELS: Record<string, string> = {
  name: 'Policy name',
  type: 'Policy type',
  enforcementLevel: 'Enforcement level',
  'conditions.logic': 'Condition logic',
  message: 'Violation message',
};

function humanizeFieldPath(path: string): string {
  if (FIELD_LABELS[path]) return FIELD_LABELS[path];
  // "conditions.0.operator" → "Condition 1 — operator"
  const condMatch = path.match(/^conditions\.conditions\.(\d+)\.(.+)$/);
  if (condMatch) return `Condition ${Number(condMatch[1]) + 1} — ${condMatch[2]}`;
  const repoMatch = path.match(/^repos\.(\d+)$/);
  if (repoMatch) return `Repository ${Number(repoMatch[1]) + 1}`;
  return path;
}

// In handleCreate catch block:
catch (e) {
  const err = e as ApiError;
  if (err.details && Object.keys(err.details).length > 0) {
    setError('__structured__');
    setFieldErrors(err.details);
  } else {
    setError(err.message || 'Failed to create policy');
    setFieldErrors(null);
  }
  // Focus the error container so screen readers and magnifier users see it
  requestAnimationFrame(() => errorRef.current?.focus());
}

// In JSX — error display:
{error && (
  <motion.div
    ref={errorRef}
    tabIndex={-1}
    role="alert"
    initial={prefersReducedMotion ? false : { opacity: 0, y: -4 }}
    animate={{ opacity: 1, y: 0 }}
    className="mt-4 rounded-lg border border-danger/30 bg-danger/5 px-4 py-3 outline-none"
  >
    {fieldErrors ? (
      <>
        <p className="text-xs font-medium text-danger mb-2">Could not create policy</p>
        <ul className="space-y-1">
          {Object.entries(fieldErrors).map(([field, msg]) => (
            <li key={field} className="text-xs text-danger">
              <span className="font-medium">{humanizeFieldPath(field)}</span>: {msg}
            </li>
          ))}
        </ul>
      </>
    ) : (
      <p className="text-xs text-danger">{error}</p>
    )}
  </motion.div>
)}
```

Add state: `const [fieldErrors, setFieldErrors] = useState<Record<string, string> | null>(null);`

#### 8. Violation message textarea — hard limit + counter
**File**: `apps/web/src/app/(dashboard)/policies/new/page.tsx`
**Changes**: Add `maxLength={500}` to the textarea element. Add character count below. Show counter only when user has started typing. Color escalates: tertiary → warning → danger.

```tsx
<textarea
  value={message}
  onChange={(e) => setMessage(e.target.value)}
  maxLength={500}
  placeholder="Message shown when a PR doesn't meet this policy's requirements..."
  rows={3}
  className="mt-1.5 w-full px-3 py-2 rounded-lg bg-surface-secondary border border-edge text-sm text-content-primary placeholder:text-content-tertiary focus:outline-none focus:ring-2 focus:ring-accent/30 focus:border-accent/40 transition-all resize-none"
/>
{message.length > 0 && (
  <p className={cn(
    'text-2xs mt-1 text-right',
    message.length >= 500 ? 'text-danger' :
    message.length > 450 ? 'text-warning' : 'text-content-tertiary',
  )}>
    {500 - message.length} remaining
  </p>
)}
```

Add tooltip explaining where the message appears:
```tsx
<label className="text-xs font-medium text-content-secondary flex items-center gap-1.5">
  Violation Message (optional)
  <span className="text-2xs text-content-tertiary font-normal">
    — shown on GitHub commit status and in TinyOps violations
  </span>
</label>
```

#### 9. Keyboard shortcuts for step navigation
**File**: `apps/web/src/app/(dashboard)/policies/new/page.tsx`
**Changes**: Add keyboard handler for Enter (advance), Cmd+Enter (submit from any step).

```typescript
useEffect(() => {
  const handleKeyDown = (e: KeyboardEvent) => {
    // Don't intercept when focused on form controls (textarea, select, input)
    const target = e.target;
    if (
      target instanceof HTMLTextAreaElement ||
      target instanceof HTMLSelectElement ||
      (target instanceof HTMLInputElement && target.type !== 'button')
    ) return;
    
    if (e.key === 'Enter' && !e.metaKey && step < 4) {
      e.preventDefault();
      const hint = getStepHint();
      if (!hint) setStep(step + 1);
    }
    if (e.key === 'Enter' && e.metaKey && isCreateReady) {
      e.preventDefault();
      handleCreate();
    }
  };
  window.addEventListener('keydown', handleKeyDown);
  return () => window.removeEventListener('keydown', handleKeyDown);
}, [step, isCreateReady]);
```

#### 10. Responsive clause builder
**File**: `apps/web/src/components/policy-builder/clause-builder.tsx`
**Changes**: Wrap the condition row inputs in `flex-wrap sm:flex-nowrap` so they stack on mobile.

```tsx
<div className="flex flex-wrap sm:flex-nowrap items-center gap-2">
  {/* provider select — full width on mobile */}
  <select className={cn(selectClass, 'w-full sm:w-24')} ...>
  {/* check select */}
  <select className={cn(selectClass, 'w-full sm:flex-1')} ...>
  {/* operator select */}
  <select className={cn(selectClass, 'w-full sm:w-32')} ...>
  {/* value input */}
  <input className={cn(inputClass, 'w-full sm:w-28')} ...>
  {/* remove button */}
</div>
```

#### 11. Reduced motion support
**File**: `apps/web/src/app/(dashboard)/policies/new/page.tsx`
**Changes**: Import `useReducedMotion` from framer-motion. Apply to all `motion.*` elements.

```typescript
import { motion, useReducedMotion } from 'framer-motion';

// In component:
const prefersReducedMotion = useReducedMotion();

// All motion elements use:
initial={prefersReducedMotion ? false : { opacity: 0 }}
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- ClauseBuilder: numeric check shows only numeric operators, list check shows list operators including `matches`, changing check resets incompatible operator, unknown check shows all operators (fallback), `aria-label` attributes present on selects
- ScopePicker: invalid repo format rejected with error message, duplicate shows "already added", valid format accepted and clears input
- Name validation: too short rejected, too long rejected, special chars rejected, valid accepted
- `humanizeFieldPath`: maps known paths, maps condition paths to "Condition N — field", maps repo paths to "Repository N"
- ApiError: `details` property accessible after construction

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/web build` succeeds
- [ ] TypeScript compiles clean
- [ ] Frontend unit tests pass

#### Manual Verification:
- [ ] Select "Lines changed" check — only numeric operators shown (>, <, =, >=, <=)
- [ ] Select "PR files" check — list operators shown including "matches"
- [ ] Unknown/new check type — all operators shown (fallback)
- [ ] Value input shows type-appropriate placeholder ("500" for Lines changed, "*.test.* (glob)" for files)
- [ ] Numeric check with non-numeric value shows inline error on blur
- [ ] Changing check resets incompatible operator (operator select gets focus)
- [ ] Invalid repo format shows "Must be in owner/repo format"
- [ ] Duplicate repo shows "This repository is already added"
- [ ] Clicking muted Next button shows hint (persists ~5 seconds, clears on step change)
- [ ] Screen reader announces hint text (test with VoiceOver)
- [ ] Policy name under 2 chars shows error on blur
- [ ] API validation error shows human-readable field labels ("Condition 1 — operator" not "conditions.conditions.0.operator")
- [ ] Focus moves to error container on submission failure
- [ ] Violation message textarea stops accepting input at 500 chars
- [ ] Counter shows "X remaining", turns warning at 50, danger at 0
- [ ] Counter hidden when message is empty
- [ ] Enter key advances to next step (not in textarea)
- [ ] Cmd+Enter submits from any step
- [ ] Clause builder stacks inputs vertically on mobile
- [ ] Animations disabled when prefers-reduced-motion is set

---

## Phase 4: GitHub Org Avatar Auto-Fetch

### Overview
Add `githubAvatarUrl` column to the organizations table. When a GitHub integration is connected, fetch the org's avatar URL from the GitHub API and store it. Display in the sidebar via a client-side API call (not JWT — avoids adding a DB query to every authenticated request).

### Implementation:

#### 1. Database migration
**File**: `packages/db/src/schema/organizations.ts`
**Changes**: Add `githubAvatarUrl` column (nullable text)

After the `approvalSettings` column:
```typescript
githubAvatarUrl: text('github_avatar_url'),
```

Generate migration: `pnpm --filter @tinyops/db drizzle-kit generate`

#### 2. Fetch org avatar during GitHub connect
**File**: `apps/api/src/modules/integrations/providers/github.provider.ts`
**Changes**: In `validateCredentials`, after validating the token, also fetch the first organization's avatar. The GitHub API endpoint `GET /user/orgs` returns organizations with `avatar_url`.

Strategy for multi-org users: Use the first org returned by `GET /user/orgs`. This is a "best guess" default. If the user belongs to zero orgs (personal account), skip. The avatar can be changed later when the full upload UI ships (issue #148).

```typescript
// In validateCredentials, after the existing user/repo validation:
let orgAvatarUrl: string | undefined;
try {
  const orgsRes = await fetch('https://api.github.com/user/orgs?per_page=1', {
    headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json' },
  });
  if (orgsRes.ok) {
    const orgs = await orgsRes.json();
    if (orgs.length > 0 && typeof orgs[0].avatar_url === 'string') {
      orgAvatarUrl = orgs[0].avatar_url;
    }
  }
} catch {
  // Best-effort — don't fail credential validation for avatar fetch
}

return {
  ...enriched,
  _orgAvatarUrl: orgAvatarUrl,
};
```

Note: `IntegrationCredentials` is `{ [key: string]: unknown }` (in `packages/shared/src/types/integration.ts`), so `_orgAvatarUrl` is already type-safe — no type changes needed.

#### 3. Store org avatar in integrations service
**File**: `apps/api/src/modules/integrations/integrations.service.ts`
**Changes**: After successful GitHub connect, check if the enriched credentials include `_orgAvatarUrl`. If so, update the organization's `githubAvatarUrl` column.

In the `connect` method, extract `_orgAvatarUrl` before encrypting credentials (so it does not get stored in the encrypted blob), then update the org:
```typescript
// Extract and remove avatar URL before encrypting credentials
const orgAvatarUrl = enriched._orgAvatarUrl as string | undefined;
delete enriched._orgAvatarUrl;

// ... existing encryptCredentials(enriched) call ...

// After storing the integration:
if (provider === 'github' && orgAvatarUrl) {
  const db = getDb();
  await db
    .update(organizations)
    .set({ githubAvatarUrl: orgAvatarUrl })
    .where(eq(organizations.id, orgId));
}
```

#### 4. Expose org avatar via existing API
**File**: `apps/api/src/modules/organizations/organizations.service.ts`
**Changes**: The `githubAvatarUrl` field will automatically be included in `select()` queries since it's on the table schema. No code changes needed.

The sidebar will fetch the org data via an API call (not session). Add a lightweight endpoint if one doesn't exist, or use the existing profile/org endpoint.

#### 5. Display in sidebar (client-side fetch, not JWT)
**File**: `apps/web/src/components/dashboard/sidebar.tsx`
**Changes**: Fetch the org's avatar URL from the API on mount. Display with an `onError` fallback to the Zap icon. This avoids adding a DB query to the JWT callback on every request.

```tsx
const [orgAvatarUrl, setOrgAvatarUrl] = useState<string | null>(null);
const [avatarError, setAvatarError] = useState(false);

useEffect(() => {
  apiClient.getOrgProfile?.()
    .then((org) => {
      if (org?.githubAvatarUrl) setOrgAvatarUrl(org.githubAvatarUrl);
    })
    .catch(() => {});
}, []);

// In the header area:
{orgAvatarUrl && !avatarError ? (
  <img
    src={orgAvatarUrl}
    alt={session?.user?.name ? `${session.user.name}'s organization` : 'Organization'}
    className="h-7 w-7 rounded-lg object-cover ring-1 ring-edge/50"
    onError={() => setAvatarError(true)}
  />
) : (
  <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-accent/10">
    <Zap className="h-4 w-4 text-accent" />
  </div>
)}
```

The organizations module currently has NO controller (`apps/api/src/modules/organizations/` contains only `organizations.module.ts` and `organizations.service.ts`). We need to create one:

**File**: `apps/api/src/modules/organizations/organizations.controller.ts` (NEW)
```typescript
import { Controller, Get, Req, UseGuards } from '@nestjs/common';
import { JwtGuard, type AuthenticatedRequest } from '../auth/guards/jwt.guard';
import { OrgGuard } from '../auth/guards/org.guard';
import { OrganizationsService } from './organizations.service';

@Controller('api/org')
@UseGuards(JwtGuard, OrgGuard)
export class OrganizationsController {
  constructor(private readonly organizationsService: OrganizationsService) {}

  @Get('profile')
  async getProfile(@Req() req: AuthenticatedRequest) {
    return this.organizationsService.findById(req.user.orgId);
  }
}
```

**File**: `apps/api/src/modules/organizations/organizations.module.ts` (MODIFY)
Register the new controller:
```typescript
import { Module } from '@nestjs/common';
import { OrganizationsService } from './organizations.service';
import { OrganizationsController } from './organizations.controller';

@Module({
  controllers: [OrganizationsController],
  providers: [OrganizationsService],
  exports: [OrganizationsService],
})
export class OrganizationsModule {}
```

Guard chain: `JwtGuard` (authenticates the user) + `OrgGuard` (ensures user belongs to the org) — matching the pattern used by `PoliciesController` and other org-scoped endpoints.

**File**: `apps/web/src/lib/api-client.ts` (MODIFY)
Add the client method:
```typescript
getOrgProfile: () => request<{ githubAvatarUrl?: string }>('/api/org/profile'),
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- GitHub provider: `validateCredentials` returns `_orgAvatarUrl` when org data available, returns undefined when user has no orgs, does not fail when orgs endpoint errors
- Integrations service: `connect` updates org `githubAvatarUrl` when GitHub provider returns it, does not update when `_orgAvatarUrl` is undefined

### Success Criteria:

#### Automated Verification:
- [ ] Migration generates and applies cleanly
- [ ] `pnpm --filter @tinyops/db build` succeeds
- [ ] `pnpm --filter @tinyops/api build` succeeds
- [ ] `pnpm --filter @tinyops/web build` succeeds

#### Manual Verification:
- [ ] Connect GitHub integration — org's GitHub avatar URL stored in DB
- [ ] Sidebar shows GitHub org avatar instead of Zap icon
- [ ] Sidebar falls back to Zap icon when no avatar URL exists
- [ ] Sidebar falls back to Zap icon when avatar URL returns 404 (broken image handled)
- [ ] Avatar renders as 28px rounded-square with subtle ring
- [ ] Page load does not slow down (avatar fetched asynchronously, not in JWT)

---

## Testing Strategy

Tests are integrated into each phase above. The preferred approach is TDD:
- Phase 1: Schema validation unit tests (most critical — validates the contract)
- Phase 2: Controller integration tests (validate HTTP error responses and error flow through exception filter)
- Phase 3: Frontend component tests (validate operator filtering, accessibility attributes, error display)
- Phase 4: Service-level tests (validate avatar fetch and storage)

Use the `manage-tests` skill in planning mode for detailed test specifications per phase.

## Performance Considerations

- Zod `.safeParse()` adds ~0.1ms overhead per request — negligible
- Webhook null guards add no measurable overhead (simple typeof checks)
- Frontend operator filtering is a static lookup via `getOperatorsForCheck()` — no performance impact
- GitHub org avatar fetch happens once during integration connect, not on every page load
- Sidebar avatar is fetched client-side on mount (one lightweight API call), not embedded in the JWT callback which runs on every authenticated request

## Migration Notes

- **Existing policies with invalid data**: The Zod schema will not retroactively fix policies already stored with malformed conditions. A follow-up task could scan and flag them. Out of scope for this PR.
- **Database migration**: Single new column (`github_avatar_url`) on organizations table — nullable, no data backfill needed.
- **API backwards compatibility**: The create/update endpoints will now return 400 for previously-accepted invalid input. This is intentional — catching bugs at the boundary, not breaking features. Any external automation sending malformed payloads will start receiving structured errors explaining what to fix.
- **`policyWebhookSecret` column**: Does not exist in the DB schema. This is a pre-existing issue — webhook signature verification was already non-functional. Out of scope for this PR; documented in the code.

## Review Resolution Log

All findings from four parallel reviews (Senior Engineer, Consumer Advocate, UX Strategist, Independent Validator) have been addressed:

| # | Source | Severity | Finding | Resolution |
|---|--------|----------|---------|------------|
| V1 | Validator | Blocker | `conditionSchema` missing `channel` field | Created `policyConditionSchema` superset with `channel` (Phase 1) |
| V2 | Validator | Blocker | `policyWebhookSecret` column doesn't exist | Documented as pre-existing issue, out of scope, code comment added (Phase 2§5) |
| C1 | Consumer | Blocker | Error messages use developer field paths | Added `humanizeFieldPath()` mapping (Phase 3§7) |
| C2 | Consumer | Blocker | No mechanism to edit policies | Documented as deferred in "What We're NOT Doing" — PUT validated but edit UI is separate issue |
| UX1 | UX | Blocker | No focus management / aria-live on validation | Added `aria-live="polite"`, `role="alert"`, focus management (Phase 3§6,7) |
| S2 | Senior | High | Session plumbing for avatar not specified | Changed to client-side API fetch instead of JWT (Phase 4§5) |
| S3 | Senior | High | Missing `matches` operator in category map | Added `matches` to `list` and `string` categories (Phase 1§3) |
| S4 | Senior | High | Which GitHub org for avatar? | Use first org from `GET /user/orgs`, documented as best-guess default (Phase 4§2) |
| V3 | Validator | High | `api-client.ts` won't read `details` without update | Made API client update Phase 3§1 (first sub-task, explicit dependency) |
| V4 | Validator | High | `repos` with `.optional()` could pass `null` | Documented that `.optional()` means absent, not null; Zod rejects null by default |
| V5 | Validator | High | Phase 4 session transport unspecified | Replaced with client-side fetch via new org profile endpoint (Phase 4§5) |
| UX2 | UX | High | `setTimeout` without cleanup causes stale state | Added `useRef` cleanup, clear on unmount/step change (Phase 3§6) |
| UX3 | UX | High | Silent operator reset with no visual cue | Operator select receives focus after reset (Phase 3§2) |
| UX4 | UX | High | No `maxLength` on textarea | Added `maxLength={500}`, counter shows "remaining" (Phase 3§8) |
| C3 | Consumer | High | Step hint disappears too fast (3s) | Extended to 5s, clears on step change, persistent while blocking (Phase 3§6) |
| C4 | Consumer | High | No repo autocomplete from connected repos | Acknowledged — valuable follow-up but requires async GitHub API call in the builder. The format validation and helper text address the immediate friction. |
| C5 | Consumer | High | "Coming soon" on 2/3 policy types | Pre-existing, acknowledged in plan, not introduced by this change |
| C6 | Consumer | High | No violation message context | Added label explaining where message appears (Phase 3§8) |
| S1 | Senior | Medium | Exception filter field name mismatch documentation | Documented the `errors` → `details` mapping chain in Phase 2 overview |
| V6 | Validator | Medium | Cast count claim inaccurate (31 vs ~28) | Fixed to "~28" in Current State Analysis |
| V7 | Validator | Medium | `is_empty`/`is_not_empty` accept unnecessary values | Noted — harmless today, evaluation engine ignores value for these operators |
| V8 | Validator | Medium | `CHECK_CATEGORIES` missing fallback for unknown checks | Added `getOperatorsForCheck()` with `ALL_OPERATORS` fallback (Phase 1§3) |
| V9 | Validator | Medium | Phase 3§6 tight coupling with api-client change | Made api-client update Phase 3§1 with explicit note it must be done first |
| UX5 | UX | Medium | Multi-field error display lacks hierarchy | Added structured `<ul>` with bold field labels (Phase 3§7) |
| UX6 | UX | Medium | ScopePicker duplicate fails silently | Added "already added" feedback (Phase 3§4) |
| UX7 | UX | Medium | No keyboard shortcuts for step navigation | Added Enter/Cmd+Enter handlers (Phase 3§9) |
| UX8 | UX | Medium | Clause builder not responsive below 640px | Added flex-wrap responsive layout (Phase 3§10) |
| UX9 | UX | Medium | Hint text causes layout shift | Changed to absolute positioning (Phase 3§6) |
| C7 | Consumer | Medium | No post-creation success feedback | Acknowledged — toast/guidance is a polish item, the redirect to detail page is adequate for MVP |
| C8 | Consumer | Medium | Template fetch failure silent | Pre-existing `.catch(() => {})`, not introduced by this change |
| C9 | Consumer | Medium | No nav-away confirmation for half-filled builder | Acknowledged — valuable but requires `beforeunload` + router event handling, deferred |
| S5 | Senior | Medium | `repo.open_prs` returns max 1 due to `?per_page=1` | Pre-existing bug in github.provider.ts, not introduced by this plan |
| UX10 | UX | Low | `type="number"` shows spinner arrows | Changed to `inputMode="numeric"` (Phase 3§2) |
| UX11 | UX | Low | Org avatar no `onError` fallback | Added `onError` handler with `avatarError` state (Phase 4§5) |
| UX12 | UX | Low | Step hint ignores `prefers-reduced-motion` | Added `useReducedMotion` support (Phase 3§11) |
| UX13 | UX | Low | Value hint copy ambiguous | Rewritten to show exact input with format note (Phase 1§3) |
| S6 | Senior | Low | Frontend pre-check when all conditions incomplete | Covered by step gate hint "Add at least one complete condition" (Phase 3§6) |
| S7 | Senior | Low | Plan references line numbers that will shift | Replaced with method/section references where possible |
| S8 | Senior | Low | Character counter shows 0/500 on load | Counter hidden when message is empty (Phase 3§8) |
| S9 | Senior | Low | `CHECK_CATEGORIES` type not exhaustive | Added `getOperatorsForCheck()` helper with fallback (Phase 1§3) |
| V10 | Validator | Low | Session type augmentation for avatar | Not needed — using client-side fetch instead of session (Phase 4§5) |
| V11 | Validator | Low | Line number references slightly off | Fixed throughout |

### Round 2 Resolutions

| # | Source | Severity | Finding | Resolution |
|---|--------|----------|---------|------------|
| S-R2-H1 | Senior | High | Phase 4 org profile controller underspecified | Added full controller spec: file path, module registration, guard chain (`JwtGuard + OrgGuard`), matching `PoliciesController` pattern (Phase 4§5) |
| S-R2-M1 | Senior | Medium | `ValidateCredentialsResult` doesn't support `_orgAvatarUrl` | Documented that `IntegrationCredentials` is `{ [key: string]: unknown }` — already type-safe (Phase 4§2) |
| S-R2-M2 | Senior | Medium | `conditions` update without `repos` silently keeps stale scope | Acknowledged — standard partial-update (PATCH) semantics. Frontend edit UI (deferred) should send both together. |
| S-R2-M3 | Senior | Medium | Enter key conflicts with select/input elements | Added exclusion for `HTMLSelectElement` and `HTMLInputElement` (Phase 3§9) |
| V-R2-M1 | Validator | Medium | `_orgAvatarUrl` persisted in encrypted credentials blob | Extract and delete before encryption (Phase 4§3) |
| C-R2-N1 | Consumer | Moderate | Missing `aria-disabled` on muted Next button | Added `aria-disabled={!!getStepHint() || undefined}` (Phase 3§6) |
| UX-R2-L3 | UX | Low | Hint `whitespace-nowrap` overflows on mobile | Changed to `max-w-[200px] sm:whitespace-nowrap sm:max-w-none` (Phase 3§6) |
| UX-R2-L1 | UX | Low | Keyboard shortcut discoverability | Acceptable for developer-tool genre — Enter/Cmd+Enter are convention |
| UX-R2-L2 | UX | Low | Keyboard handler stale closure risk | Edge case only — deps array covers the primary triggers |
| C-R2-R1 | Consumer | Moderate | Check type discoverability for future checks | Covered by `getOperatorsForCheck` fallback to all operators (Phase 1§3) |
| C-R2-R2 | Consumer | Moderate | No feedback on which GitHub org avatar selected | Documented as "best-guess default" — correctable when full upload UI ships (#148) |
| C-R2-R3 | Consumer | Moderate | Existing malformed policies remain invisible | Acknowledged — deferred to health indicators (#149) |
| S-R2-L1 | Senior | Low | `CHECK_CATEGORIES` not exhaustive over CHECKS | Fallback to `ALL_OPERATORS` handles this (Phase 1§3) |

## References

- Original tickets: Issue #141, Issue #82
- Deferred issues: #148, #149, #150, #151, #152, #153, #154, #155
- Existing Zod pattern: `packages/shared/src/validation/rule-schema.ts`
- Shared types: `packages/shared/src/types/policy.ts`, `packages/shared/src/types/rule.ts`
- Global exception filter: `apps/api/src/common/exception-filter.ts`
- Policy templates: `packages/shared/src/constants/policy-templates.ts`
- Auth/session: `apps/web/src/lib/auth.ts` (JWT callback lines 164-206, session callback lines 208-221)
- Business review: Ship #141 urgently (Business 9/10, Tech 9/10), defer #82 full scope
- UX review: Type-aware operators, value hints, Stripe-pattern step gates, rounded-square org avatars
- Consumer review: Silent broken policies are the #1 trust risk, need inline validation at source
