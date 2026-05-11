## AI Context Summary

- **Purpose**: Add missing Zod validation, role guards, UUID validation, and frontend error UX across multiple API endpoints
- **Use When**: Implementing input validation and RBAC fixes for issue #367
- **Key Components**: rules.controller, policies.controller, packs.controller, integrations.controller, executions.controller, export.controller, pr-health.controller, PermissionGate component, error-toast system, use-permissions hook
- **Critical Dependencies**: `@tinyops/shared` (providerEnum, ROLE_PERMISSIONS, ErrorCode, ApiErrorResponse), `validate()` helper, `AppException`, `@Roles` decorator, `@Audit` decorator, `ParseUUIDPipe`
- **Common Patterns**: Zod schemas in DTO files, `validate()` wrapper throwing AppException, `@Roles('owner','admin')` decorator, `ParseUUIDPipe` in `@Param()`
- **Related Files**: `apps/api/src/common/validate.ts`, `apps/api/src/common/app-exception.ts`, `packages/shared/src/constants/permissions.ts`, `apps/web/src/hooks/use-permissions.ts`

# Input Validation & Role Guards Implementation Plan (#367)

## Skills To Be Used

- **manage-tests**: Use when implementing test files for each phase

## Overview

Issue #367 identifies missing input validation (Zod schemas), role guards (`@Roles`), and UUID validation (`ParseUUIDPipe`) across 20+ endpoints. This plan incorporates findings from business, UX, and consumer reviews to deliver both backend hardening AND frontend UX for error/permission states — all in a single branch.

## Current State Analysis

### Key Discoveries:

- **Existing `validate()` helper** (`apps/api/src/common/validate.ts`): Already throws `AppException` with field-level error details via `VALIDATION_FAILED` code
- **Existing `AppException`** (`apps/api/src/common/app-exception.ts`): Supports `code`, `message`, `status`, `details`, `recoverable`, `recoveryHint`, `recoveryUrl`
- **Existing `GlobalExceptionFilter`** (`apps/api/src/common/exception-filter.ts`): Already maps all errors to standardized `ApiErrorResponse` with request ID, timestamp, recovery info
- **RolesGuard** (`apps/api/src/modules/auth/guards/roles.guard.ts`): Already throws `FORBIDDEN` with human-readable message naming required roles
- **Frontend `ApiError` class** (`apps/web/src/lib/api-client.ts`): Already captures `code`, `details`, `recoverable`, `recoveryHint`, `recoveryUrl`
- **Frontend `format-error.ts`**: Already maps error codes to user-friendly messages
- **Frontend `error-toast.ts`**: Already handles `FORBIDDEN` with action buttons
- **`ROLE_PERMISSIONS`** (`packages/shared/src/constants/permissions.ts`): Already defines granular permissions per role — but missing `canRetryEvaluation` and `canPromotePolicy`
- **`providerEnum`** (`packages/shared/src/validation/integration-schema.ts`): `z.enum(['github', 'vercel', 'supabase', 'slack', 'email'])`
- **ParseUUIDPipe**: Already used in `webhook.controller.ts` and `policy-webhook.controller.ts`

### What Already Works:
The error infrastructure is mature. The `RolesGuard` already throws descriptive forbidden messages. The frontend already parses `ApiErrorResponse`. The gap is simply that several endpoints don't USE these existing patterns.

## What We're NOT Doing

- Changing the API error response shape (it already matches the UX review's recommendation)
- Adding a "request access" workflow with actual request/approval mechanics (out of scope — we'll use "contact your admin" messaging)
- Validating existing data on read (backward compatibility concern is minimal since validation only applies to write-path — create/update operations)
- Adding client-side form validation (server-side is the gate; client-side is a polish item)

## Implementation Approach

Six phases, ordered by priority (P0 → P2) then backend → frontend:

1. **Phase 1** (P0): Role guard + audit decorator on critical mutations
2. **Phase 2** (P1): Zod schemas for unvalidated bodies
3. **Phase 3** (P1): Provider enum validation on integration endpoints
4. **Phase 4** (P2): UUID validation with friendly 404 responses
5. **Phase 5**: Frontend PermissionGate component + permission additions
6. **Phase 6**: Frontend error toast enhancements + role indicator

---

## Phase 1: Role Guard & Audit on Critical Mutations (P0)

### Overview
Add `@Roles('owner', 'admin')` to `retry-evaluation` endpoint and `@Audit` decorator to `promote` endpoint. These are the highest-impact fixes — privilege escalation and missing audit trail.

### Implementation:

#### 1. Add @Roles to retry-evaluation
**File**: `apps/api/src/modules/policies/policies.controller.ts`
**Line**: 257
**Changes**: Add `@Roles('owner', 'admin')` decorator

```typescript
@Post(':id/retry-evaluation')
@Roles('owner', 'admin')
async retryEvaluation(@Req() req: AuthenticatedRequest, @Param('id') id: string) {
  return this.evalQueueService.retryEvaluation(id, req.user.orgId);
}
```

#### 2. Add @Audit to promote
**File**: `apps/api/src/modules/policies/policies.controller.ts`
**Line**: 150
**Changes**: Add `@Audit` decorator (promote already has `@Roles('owner', 'admin')`)

```typescript
@Post(':id/promote')
@Roles('owner', 'admin')
@Audit({
  action: 'policy.promoted',
  resourceType: 'policy',
  getResourceId: (_body, result) => result?.id ?? null,
  getResourceName: (_body, result) => result?.name ?? null,
})
async promote(@Req() req: AuthenticatedRequest, @Param('id') id: string) {
  await this.policiesService.findById(id, req.user.orgId);
  return this.policiesService.promote(id, req.user.orgId);
}
```

#### 3. Add permissions to shared constants
**File**: `packages/shared/src/constants/permissions.ts`
**Changes**: Add `canRetryEvaluation` and `canPromotePolicy` to the `ROLE_PERMISSIONS` type and all role objects

```typescript
// Add to the type definition:
canRetryEvaluation: boolean;
canPromotePolicy: boolean;

// owner & admin: true for both
// member: false for both
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- **policies.controller**: Verify `retry-evaluation` returns 403 for `member` role
- **policies.controller**: Verify `promote` writes audit entry on success
- **ROLE_PERMISSIONS**: Verify new permissions exist on all three roles with expected values

#### Integration Tests:
- `POST /api/policies/:id/retry-evaluation` with member token → 403 with `FORBIDDEN` code
- `POST /api/policies/:id/retry-evaluation` with admin token → 200
- `POST /api/policies/:id/promote` with admin token → 200 AND audit record created

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/api test -- --testPathPattern=policies.controller` passes
- [ ] TypeScript compiles: `pnpm --filter @tinyops/shared build`
- [ ] Lint passes: `pnpm --filter @tinyops/api lint`

#### Manual Verification:
- [ ] Member user sees 403 JSON when attempting retry-evaluation
- [ ] Promote action appears in audit log after execution

---

## Phase 2: Zod Schemas for Unvalidated Bodies (P1)

### Overview
Add Zod validation to: rules create/update (YAML body), packs activate (body), policies duplicate (name field), rules HMAC toggle (enabled field). Use custom error messages, not default Zod output.

### Implementation:

#### 1. Rules create/update schema
**File**: `apps/api/src/modules/rules/dto/rule-body.dto.ts` (NEW)
**Changes**: Create Zod schema for rule create/update body

```typescript
import { z } from 'zod';

export const ruleBodySchema = z.object({
  yaml: z
    .string({ required_error: 'Rule definition is required' })
    .min(1, 'Rule definition cannot be empty')
    .max(50_000, 'Rule definition exceeds maximum length of 50,000 characters'),
});

export type RuleBodyDto = z.infer<typeof ruleBodySchema>;
```

**File**: `apps/api/src/modules/rules/rules.controller.ts`
**Lines**: 63, 167
**Changes**: Add `validate(ruleBodySchema, body)` call in both create and update methods

```typescript
// In create (line 63):
async create(@Req() req: AuthenticatedRequest, @Body() body: unknown) {
  const { yaml } = validate(ruleBodySchema, body);
  // ... rest unchanged
}

// In update (line 167):
async update(@Req() req: AuthenticatedRequest, @Param('id') id: string, @Body() body: unknown) {
  const { yaml } = validate(ruleBodySchema, body);
  // ... rest unchanged (role checks follow)
}
```

#### 2. Packs activate schema
**File**: `apps/api/src/modules/packs/dto/activate-pack.dto.ts` (NEW)
**Changes**: Create schema for pack activation body

```typescript
import { z } from 'zod';

// .passthrough() is intentional: packs accept arbitrary config keys beyond `repo`
// that are forwarded to the pack activation service. We validate the known required
// fields but allow additional pack-specific config through.
export const activatePackSchema = z
  .object({
    repo: z.string().min(1, 'Repository name is required').optional(),
  })
  .passthrough();

export const activatePrHealthSchema = z.object({
  repo: z.string({ required_error: 'Repository is required for PR Health pack' }).min(1, 'Repository name cannot be empty'),
}).passthrough();

export const activateDeploySafetySchema = z.object({
  repo: z.string({ required_error: 'Repository is required for Deploy Safety pack' }).min(1, 'Repository name cannot be empty'),
}).passthrough();
```

**File**: `apps/api/src/modules/packs/packs.controller.ts`
**Lines**: 64-78
**Changes**: Replace manual validation with schema-based validation

```typescript
async activate(
  @Req() req: AuthenticatedRequest,
  @Param('packId') packId: string,
  @Body() body: unknown,
) {
  const pack = PACK_REGISTRY[packId];
  if (!pack) {
    throw new AppException({
      code: 'VALIDATION_FAILED',
      message: `Unknown pack: ${packId}`,
      status: HttpStatus.BAD_REQUEST,
    });
  }

  let validatedBody: Record<string, unknown>;
  if (packId === 'pr-health') {
    validatedBody = validate(activatePrHealthSchema, body);
  } else if (packId === 'deploy-safety') {
    validatedBody = validate(activateDeploySafetySchema, body);
  } else {
    validatedBody = validate(activatePackSchema, body) as Record<string, unknown>;
  }

  const org = await this.organizationsService.findById(req.user.orgId);
  const plan = (org?.plan ?? 'free') as PlanType;
  return this.packsService.activatePack(req.user.orgId, packId, validatedBody, plan);
}
```

#### 3. Policies duplicate schema
**File**: `apps/api/src/modules/policies/dto/duplicate-policy.dto.ts` (NEW)

```typescript
import { z } from 'zod';

export const duplicatePolicySchema = z.object({
  name: z
    .string()
    .min(1, 'Policy name cannot be empty')
    .max(200, 'Policy name must be 200 characters or fewer')
    .transform((v) => v.trim())
    .optional(),
});

export type DuplicatePolicyDto = z.infer<typeof duplicatePolicySchema>;
```

**File**: `apps/api/src/modules/policies/policies.controller.ts`
**Line**: 196
**Changes**: Add validation

```typescript
async duplicate(
  @Req() req: AuthenticatedRequest,
  @Param('id') id: string,
  @Body() body: unknown,
) {
  const { name } = validate(duplicatePolicySchema, body);
  return this.policiesService.duplicate(id, req.user.orgId, name);
}
```

#### 4. Rules HMAC toggle schema
**File**: `apps/api/src/modules/rules/dto/rule-body.dto.ts` (append to existing new file)

```typescript
export const hmacToggleSchema = z.object({
  enabled: z.boolean({ required_error: 'enabled field is required', invalid_type_error: 'enabled must be a boolean' }),
});

export type HmacToggleDto = z.infer<typeof hmacToggleSchema>;
```

**File**: `apps/api/src/modules/rules/rules.controller.ts`
**Line**: 383
**Changes**: Add validation

```typescript
async setHmac(
  @Req() req: AuthenticatedRequest,
  @Param('id') id: string,
  @Body() body: unknown,
) {
  const { enabled } = validate(hmacToggleSchema, body);
  return this.rulesService.setHmacSecret(id, req.user.orgId, enabled);
}
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- **ruleBodySchema**: Rejects missing `yaml`, empty string, string > 50k chars
- **activatePrHealthSchema**: Rejects missing `repo`, accepts with `repo`
- **duplicatePolicySchema**: Accepts `undefined` name, rejects empty string, trims whitespace
- **hmacToggleSchema**: Rejects missing `enabled`, rejects non-boolean, accepts true/false

#### Integration Tests:
- `POST /api/rules` with `{}` body → 400 with `VALIDATION_FAILED` code and `fields.yaml` message
- `POST /api/rules` with `{ yaml: "" }` → 400 with "cannot be empty" message
- `POST /api/packs/pr-health/activate` with `{}` → 400 with "Repository is required"
- `POST /api/policies/:id/duplicate` with `{ name: "" }` → 400 with "cannot be empty"
- `POST /api/rules/:id/hmac` with `{ enabled: "yes" }` → 400 with "must be a boolean"

### Success Criteria:

#### Automated Verification:
- [ ] All new DTO schema tests pass
- [ ] All integration tests pass
- [ ] TypeScript compiles without errors
- [ ] Lint passes

#### Manual Verification:
- [ ] Creating a rule with empty body returns structured validation error
- [ ] Activating PR Health pack without repo returns clear message
- [ ] Existing valid rule create/update requests still work unchanged

---

## Phase 3: Provider Enum Validation on Integration Endpoints (P1)

### Overview
Validate the `:provider` param against `providerEnum` on all 12 provider-parameterized endpoints. Return a user-friendly message with display-formatted provider names.

### Implementation:

#### 1. Provider validation pipe
**File**: `apps/api/src/modules/integrations/pipes/parse-provider.pipe.ts` (NEW)

```typescript
import { PipeTransform, HttpStatus } from '@nestjs/common';
import { providerEnum } from '@tinyops/shared';
import { AppException } from '../../../common/app-exception';

const PROVIDER_DISPLAY_NAMES: Record<string, string> = {
  github: 'GitHub',
  vercel: 'Vercel',
  supabase: 'Supabase',
  slack: 'Slack',
  email: 'Email',
};

export class ParseProviderPipe implements PipeTransform<string, string> {
  transform(value: string): string {
    const result = providerEnum.safeParse(value);
    if (result.success) return result.data;

    const supported = providerEnum.options
      .map((p) => PROVIDER_DISPLAY_NAMES[p] ?? p)
      .join(', ');
    throw new AppException({
      code: 'VALIDATION_FAILED',
      message: `"${value}" is not a supported integration. Supported: ${supported}.`,
      status: HttpStatus.BAD_REQUEST,
      details: { field: 'provider', supported: providerEnum.options },
    });
  }
}
```

**Note**: Not decorated with `@Injectable()`. When passed as a class reference in `@Param('provider', ParseProviderPipe)`, NestJS instantiates it internally via `new ParseProviderPipe()`. Since it has no constructor args or injected dependencies, `@Injectable()` is unnecessary.

#### 2. Apply pipe to all provider-parameterized endpoints
**File**: `apps/api/src/modules/integrations/integrations.controller.ts`
**Changes**: Add `ParseProviderPipe` to all 12 endpoints that use `:provider` param

```typescript
// Apply to each method that has @Param('provider'):
@Param('provider', ParseProviderPipe) provider: string
```

**Cleanup**: The `connect` endpoint already has inline `validate(providerEnum, provider)` call. Remove that redundant validation since `ParseProviderPipe` now handles it before the handler executes.

Affected endpoints:
- `POST /:provider/connect`
- `POST /:provider/disconnect`
- `GET /:provider/checks`
- `GET /:provider/actions`
- `GET /:provider/repos`
- `GET /:provider/preview-check`
- `GET /:provider/health`
- `POST /:provider/health/check`
- `GET /:provider/verify`
- `GET /:provider/dependencies`
- `GET /:provider/dependencies/details`
- `GET /:provider/health-transitions`

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- **ParseProviderPipe**: Accepts 'github', 'vercel', 'supabase', 'slack', 'email'
- **ParseProviderPipe**: Rejects 'gitlab' with message listing supported providers
- **ParseProviderPipe**: Rejects empty string

#### Integration Tests:
- `GET /api/integrations/gitlab/health` → 400 with "not a supported integration" message
- `GET /api/integrations/github/health` → passes through to handler (no 400)

### Success Criteria:

#### Automated Verification:
- [ ] ParseProviderPipe unit tests pass
- [ ] Integration tests pass
- [ ] TypeScript compiles

#### Manual Verification:
- [ ] Hitting an unsupported provider URL returns friendly error listing valid options
- [ ] All existing integration flows with valid providers still work

---

## Phase 4: UUID Validation with Friendly 404 (P2)

### Overview
Add `ParseUUIDPipe` to ID params on executions, export, and pr-health endpoints. Override the default 400 to return 404 with a friendly "not found" message (following the UX review's security principle: never reveal whether a resource exists).

### Implementation:

#### 1. Custom UUID pipe that returns 404
**File**: `apps/api/src/common/pipes/parse-uuid-or-404.pipe.ts` (NEW)

```typescript
import { PipeTransform, HttpStatus } from '@nestjs/common';
import { AppException } from '../app-exception';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class ParseUuidOr404Pipe implements PipeTransform<string, string> {
  constructor(private readonly resourceName: string = 'Resource') {}

  transform(value: string): string {
    if (UUID_REGEX.test(value)) return value;

    throw new AppException({
      code: 'NOT_FOUND',
      message: `${this.resourceName} not found.`,
      status: HttpStatus.NOT_FOUND,
      recoverable: false,
    });
  }
}
```

**Note**: Uses regex instead of importing the `uuid` package — avoids adding a dependency for a single format check. Not decorated with `@Injectable()` since it's always manually instantiated with a resource name argument.

#### 2. Apply to executions controller
**File**: `apps/api/src/modules/executions/executions.controller.ts`
**Line**: 36
**Changes**: Add pipe to `:id` param

```typescript
@Get(':id')
async findOne(
  @Req() req: AuthenticatedRequest,
  @Param('id', new ParseUuidOr404Pipe('Execution')) id: string,
) {
  // ...
}
```

#### 3. Apply to export controller
**File**: `apps/api/src/modules/export/export.controller.ts`
**Lines**: 28, 35, 63
**Changes**: Add pipe to `:exportId` params

```typescript
// GET /status/:exportId
@Param('exportId', new ParseUuidOr404Pipe('Export')) exportId: string

// GET /download/:exportId
@Param('exportId', new ParseUuidOr404Pipe('Export')) exportId: string

// POST /cancel/:exportId
@Param('exportId', new ParseUuidOr404Pipe('Export')) exportId: string
```

#### 4. Apply to pr-health controller
**File**: `apps/api/src/modules/pr-health/pr-health.controller.ts`
**Lines**: 142, 152, 161, 176
**Changes**: Add pipe to findings `:id` param and `:ruleId` param

```typescript
// POST /findings/:id/snooze
@Param('id', new ParseUuidOr404Pipe('Finding')) id: string

// POST /findings/:id/wake
@Param('id', new ParseUuidOr404Pipe('Finding')) id: string

// POST /findings/:id/dismiss
@Param('id', new ParseUuidOr404Pipe('Finding')) id: string

// PUT /rules/:ruleId/threshold
@Param('ruleId', new ParseUuidOr404Pipe('Rule')) ruleId: string
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- **ParseUuidOr404Pipe**: Accepts valid UUID v4
- **ParseUuidOr404Pipe**: Rejects 'abc' with NOT_FOUND code and 404 status
- **ParseUuidOr404Pipe**: Rejects empty string with NOT_FOUND
- **ParseUuidOr404Pipe**: Uses custom resource name in message

#### Integration Tests:
- `GET /api/executions/not-a-uuid` → 404 with "Execution not found"
- `GET /api/export/status/invalid` → 404 with "Export not found"
- `POST /api/pr-health/findings/invalid/snooze` → 404 with "Finding not found"

### Success Criteria:

#### Automated Verification:
- [ ] ParseUuidOr404Pipe unit tests pass
- [ ] Integration tests pass
- [ ] TypeScript compiles

#### Manual Verification:
- [ ] Navigating to `/executions/garbage` shows 404, not 500
- [ ] Valid UUID requests still work
- [ ] Error message doesn't reveal whether the UUID is invalid vs. doesn't exist

---

## Phase 5: Frontend PermissionGate Component + Permission Additions

### Overview
Create a `PermissionGate` component that wraps role-gated actions, showing disabled state + tooltip for unauthorized users. Extend `use-permissions` hook with new permission checks. Add role indicator to user menu.

### Implementation:

#### 1. PermissionGate component
**File**: `apps/web/src/components/ui/permission-gate.tsx` (NEW)

The `usePermissions` hook returns a flat object (`{ role, canCreateRules, canEditOwnRules, ... }`) — permissions are NOT nested under a `permissions` key. The type must reference the ROLE_PERMISSIONS keys directly.

```tsx
'use client';

import { type ReactNode } from 'react';
import { usePermissions } from '@/hooks/use-permissions';
import { Tooltip } from '@/components/ui/tooltip';
import { ROLE_PERMISSIONS } from '@tinyops/shared';

type PermissionKey = keyof typeof ROLE_PERMISSIONS['member'];

interface PermissionGateProps {
  permission: PermissionKey;
  children: ReactNode;
  fallback?: ReactNode;
  tooltip?: string;
}

export function PermissionGate({ permission, children, fallback, tooltip }: PermissionGateProps) {
  const perms = usePermissions();

  if (perms[permission]) {
    return <>{children}</>;
  }

  if (fallback) return <>{fallback}</>;

  const requiredRole = permission === 'canManageBilling' ? 'Owner' : 'Admin or Owner';
  const message = tooltip ?? `\u{1F512} Requires ${requiredRole} role`;

  return (
    <Tooltip content={message}>
      <span className="inline-flex cursor-not-allowed opacity-50" aria-disabled="true">
        {children}
      </span>
    </Tooltip>
  );
}
```

**Design notes:**
- Uses the actual `Tooltip` component API: `<Tooltip content={string}>` wraps children in a `<span class="group/tooltip">` that receives hover events
- The inner `<span>` with `cursor-not-allowed opacity-50` disables the visual appearance. Button clicks still fire — so child Buttons MUST pass `disabled={true}` or omit `onClick` when used inside a denied PermissionGate. The component visually signals "can't use" while the tooltip explains why.
- Lock emoji (🔒) in the tooltip content since the Tooltip `content` prop only accepts strings (not ReactNode)
- `tooltip` prop allows custom messages for non-standard permission checks (e.g. billing = owner-only)
- Type uses `typeof ROLE_PERMISSIONS['member']` with a value import (not `import type`) since `ROLE_PERMISSIONS` is a runtime const that TypeScript can infer keys from

#### 2. Extend ROLE_PERMISSIONS
**File**: `packages/shared/src/constants/permissions.ts`
**Changes**: Add new permissions

```typescript
// Add to type:
canRetryEvaluation: boolean;
canPromotePolicy: boolean;

// owner: both true
// admin: both true
// member: both false
```

#### 3. Verify use-permissions hook (no changes needed)
**File**: `apps/web/src/hooks/use-permissions.ts`
**Status**: The hook spreads `ROLE_PERMISSIONS[role]` at the top level via `...perms` (line 11). Once the shared constants are updated with `canRetryEvaluation` and `canPromotePolicy`, these will automatically be available as `perms.canRetryEvaluation` from the hook's return value. No hook code changes required.

#### 4. Add role badge to sidebar user menu
**File**: `apps/web/src/components/dashboard/sidebar.tsx`
**Changes**: Add role badge next to username in the sidebar footer

```tsx
// In the user info section (around line 430):
<span className="text-xs capitalize text-muted-foreground">
  {session?.user?.orgRole ?? 'member'}
</span>
```

#### 5. Add PermissionGate to Promote button (exists) and add Retry Evaluation button (new)
**File**: `apps/web/src/app/(dashboard)/policies/[id]/page.tsx`

**Promote button** (line ~831): Already exists. Wrap with PermissionGate and add permission-aware disabled state:

```tsx
const { canPromotePolicy } = usePermissions();

<PermissionGate permission="canPromotePolicy">
  <Button
    size="sm"
    variant={nextLevel === 'block' ? 'danger' : 'primary'}
    onClick={handlePromote}
    disabled={promoting || !canPromotePolicy}
    loading={promoting}
    aria-describedby={nextLevel === 'block' ? 'promote-block-warning' : 'promote-warn-info'}
  >
    {promoting ? 'Promoting...' : `Promote to ${nextLevel === 'block' ? 'Require' : 'Warn'}`}
  </Button>
</PermissionGate>
```

**Retry Evaluation button** (NEW): The `retryEvaluation` API method exists in `api-client.ts:1161` but has NO frontend button. Add it to the policy detail page actions section (near the evaluations panel header):

```tsx
const { canRetryEvaluation } = usePermissions();

<PermissionGate permission="canRetryEvaluation">
  <Button
    size="xs"
    variant="secondary"
    disabled={!canRetryEvaluation}
    onClick={async () => {
      await apiClient.retryEvaluation(id);
      toast.success('Evaluation queued for retry');
    }}
  >
    <RefreshCw className="h-3.5 w-3.5" /> Retry Evaluation
  </Button>
</PermissionGate>
```

**Note**: The button is new — it wasn't just ungated, it was entirely missing from the UI. This phase creates it with the permission gate from the start.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- **PermissionGate**: Renders children directly when permission is granted (admin + `canRetryEvaluation`)
- **PermissionGate**: Renders children inside `opacity-50 cursor-not-allowed` span when permission denied
- **PermissionGate**: Wraps denied state in `<Tooltip content="...">` with lock emoji and role text
- **PermissionGate**: Renders custom fallback when provided and permission denied (skips tooltip)
- **PermissionGate**: Uses custom `tooltip` prop text when provided
- **PermissionGate**: Default tooltip shows "Requires Owner role" for `canManageBilling`, "Admin or Owner" for others
- **ROLE_PERMISSIONS**: `member.canRetryEvaluation === false`
- **ROLE_PERMISSIONS**: `admin.canRetryEvaluation === true`
- **ROLE_PERMISSIONS**: `admin.canPromotePolicy === true`

#### Integration Tests:
- Render policy detail as member → "Retry Evaluation" button not visible (wrapped in PermissionGate disabled state)
- Render policy detail as admin → "Retry Evaluation" button visible and clickable
- Render policy detail as member → Promote button wrapped in disabled gate
- Render policy detail as admin → Promote button clickable

### Success Criteria:

#### Automated Verification:
- [ ] PermissionGate component tests pass
- [ ] Shared package builds: `pnpm --filter @tinyops/shared build`
- [ ] Web app builds: `pnpm --filter @tinyops/web build`
- [ ] Type checking passes

#### Manual Verification:
- [ ] Log in as member → Retry Evaluation button shows disabled with lock tooltip
- [ ] Log in as admin → Retry Evaluation button works normally
- [ ] Role badge visible in sidebar user menu
- [ ] Tooltip text is clear and actionable

---

## Phase 6: Frontend Error Toast Enhancements + Format Error Updates

### Overview
Enhance the existing `format-error.ts` and `error-toast.ts` to handle the new validation scenarios with field-specific messages. Ensure FORBIDDEN errors surface the required role clearly.

### Implementation:

#### 1. Verify VALIDATION_FAILED handler (no changes needed)
**File**: `apps/web/src/lib/format-error.ts` (lines 6-27)
**Status**: Already correctly implemented. The existing handler:
- Extracts `fields` from `error.details`
- Shows the first field error as the primary message
- Shows overflow count for multiple errors
- Falls back to `e.message` if no fields

No changes needed — the existing implementation already matches our requirements.

#### 2. Verify FORBIDDEN handler (no changes needed)
**File**: `apps/web/src/lib/format-error.ts` (lines 29-37)
**Status**: Already correctly implemented. The existing handler:
- Extracts role name from server message via regex: `e.message?.match(/requires the (.+) role/)`
- Formats as "{role} role required" with descriptive subtitle
- Falls back gracefully

No changes needed — the `RolesGuard` message format is already parsed correctly.

#### 3. Fix NOT_FOUND handler to use server-provided message
**File**: `apps/web/src/lib/format-error.ts` (line 46)
**Changes**: The current handler is `NOT_FOUND: () => ({ message: 'Resource not found.' })` which IGNORES the server-provided message (e.g. "Execution not found."). Fix to pass through:

```typescript
NOT_FOUND: (e) => ({ message: e.message || 'Resource not found.' }),
```

This ensures our `ParseUuidOr404Pipe`'s contextual messages ("Execution not found", "Export not found", "Finding not found") display correctly.

#### 4. Verify error-toast recovery URL handling (no changes needed)
**File**: `apps/web/src/lib/error-toast.ts` (lines 70-75)
**Status**: Already correctly implemented. The existing handler:
- Checks `formatted.recoveryUrl` and `isInternalPath()`
- Creates action button with `recoveryLabelFromPath()` for contextual labels
- Avoids duplicate navigation if user is already on the recovery page

No changes needed — recovery URLs already work.

#### 5. Add role badge link to permissions matrix
**File**: `apps/web/src/components/dashboard/sidebar.tsx`
**Changes**: The role badge should link to the team settings page so users can understand their permissions:

```tsx
<Link href="/settings?tab=team" className="text-xs capitalize text-muted-foreground hover:text-content-secondary transition-colors">
  {session?.user?.orgRole ?? 'member'}
</Link>
```

This addresses the consumer finding: users see their role AND can click to understand what it means.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- **format-error**: `NOT_FOUND` with message "Execution not found." → returns "Execution not found." (not generic)
- **format-error**: `NOT_FOUND` without message → returns fallback "Resource not found."
- **format-error**: Existing `VALIDATION_FAILED` tests still pass (regression check)
- **format-error**: Existing `FORBIDDEN` tests still pass (regression check)

#### Integration Tests:
- Trigger a validation error from rules create → toast shows field-specific message (existing behavior confirmed)
- Trigger a 403 from retry-evaluation as member → toast shows role requirement with "View team" action
- Navigate to invalid execution URL → shows "Execution not found" in error state

### Success Criteria:

#### Automated Verification:
- [ ] format-error unit tests pass (including new NOT_FOUND test)
- [ ] Web app builds without errors
- [ ] Lint passes

#### Manual Verification:
- [ ] Navigate to `/executions/invalid-uuid` → toast/page shows "Execution not found" (contextual)
- [ ] Member triggers forbidden action → toast shows "{role} role required" with "View team" button
- [ ] Role badge in sidebar links to team settings page
- [ ] Submit invalid rule YAML → toast shows field error (regression confirmed)

---

## Testing Strategy

Tests are embedded in each phase above. The approach is TDD: write tests alongside implementation. Key testing patterns:

- **Backend unit tests**: Zod schemas tested in isolation, pipes tested in isolation
- **Backend integration tests**: HTTP requests to endpoints verifying status codes and response shapes
- **Frontend unit tests**: Component rendering with different permission states, error formatting logic
- **Frontend integration tests**: Simulated API error responses triggering correct UI behavior

Use the `manage-tests` skill when implementing test files for each phase.

## Performance Considerations

- **ParseProviderPipe**: Enum validation is O(1) set lookup — negligible performance impact
- **Zod schemas**: Validation adds ~1-5ms per request — acceptable for mutation endpoints
- **ParseUuidOr404Pipe**: UUID format check is regex-based, sub-millisecond
- **Frontend PermissionGate**: Reads from session (already in memory), no additional API calls
- **No new API calls added**: All permission checks use existing session data (client) or JWT claims (server)

## Quality Rules Compliance (REQUIRED)

| Rule | Relevant? | How Satisfied |
|------|-----------|---------------|
| QR-001: No sequential loop updates | No | No loops in this implementation |
| QR-002: All queries must have limits | No | No new queries added |
| QR-003: No raw parseInt | Yes | Using Zod `z.coerce.number()` and `z.boolean()` — no parseInt |
| QR-004: JSONB typed access | No | No JSONB column access |
| QR-005: Rate limiting fail closed | No | No rate limiting changes |
| QR-006: Dedup/idempotency TTL | No | No idempotency changes |
| QR-007: Token validation format | No | No token handling |
| QR-008: Public endpoints rate limited | No | No new public endpoints |
| QR-009: Fire-and-forget error logging | No | Audit interceptor already logs errors |
| QR-010: Loops/waits must timeout | No | No loops or waits |
| QR-011: DB commits before side-effects | No | No transactions modified |
| QR-012: No hardcoded enum literals | Yes | Using `providerEnum` from shared package, not inline strings |
| QR-013: Centralized config | No | No env vars added |
| QR-014: No conflated states | No | Error codes are distinct per scenario |
| QR-015: Bulk-load before loops | No | No batch operations |

## Migration Notes

- **No database migrations required** — all changes are code-level (decorators, validation, pipes, components)
- **Backward compatibility**: Existing valid requests continue working. Only previously-invalid requests that happened to succeed will now correctly fail with descriptive errors.
- **No breaking changes to API contracts**: Response shapes for successful requests are unchanged. Error responses already use `ApiErrorResponse` shape — we're just ensuring all endpoints properly throw structured errors instead of crashing with 500s.

## References

- Original issue: GitHub #367
- Existing validation helper: `apps/api/src/common/validate.ts`
- Existing exception handling: `apps/api/src/common/app-exception.ts`, `apps/api/src/common/exception-filter.ts`
- Error codes: `packages/shared/src/constants/error-codes.ts`
- Role permissions: `packages/shared/src/constants/permissions.ts`
- Provider enum: `packages/shared/src/validation/integration-schema.ts`
- Frontend error handling: `apps/web/src/lib/format-error.ts`, `apps/web/src/lib/error-toast.ts`
- Frontend permissions: `apps/web/src/hooks/use-permissions.ts`
- Similar past work: `docs/projects/security-validation-rate-limiting-303/`, `docs/projects/rules-role-guards-pagination-293/`
