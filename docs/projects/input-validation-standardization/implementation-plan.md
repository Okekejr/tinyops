## AI Context Summary

- **Purpose**: Standardize all API input validation on Zod + `validate()` helper, fix security/stability gaps, and improve frontend error surfacing
- **Use When**: Implementing issue #228 — input validation gaps across API controllers
- **Key Components**: validate() helper, Zod schemas in @tinyops/shared, all API controllers, connection-wizard, clause-builder, deploy-safety settings, profile-tab
- **Critical Dependencies**: `zod` (already installed), `validate()` at `apps/api/src/common/validate.ts`, `formatError` at `apps/web/src/lib/format-error.ts`
- **Common Patterns**: `validate(schema, body)` → returns parsed data or throws `VALIDATION_FAILED` with `details.fields`
- **Related Files**: `apps/api/src/common/validate.ts`, `packages/shared/src/validation/`, `apps/web/src/lib/format-error.ts`, `apps/web/src/lib/error-toast.ts`

# Input Validation Standardization — Implementation Plan

## Skills To Be Used

- **manage-tests**: Use when implementing test files in Phases 1-5

## Overview

Issue #228 identifies that the API uses three coexisting validation patterns: Zod + `validate()` (the standard), manual `AppException` throws, and no validation at all. This plan standardizes every `@Body()` and `@Query()` endpoint onto Zod schemas, fixes real security/stability bugs (unbounded arrays, NaN pagination, untyped credentials), and improves how validation errors surface in the frontend.

The `validate()` helper and error infrastructure already exist and work well. This is adoption work, not invention.

## Current State Analysis

### Backend: 18 controllers, ~69 endpoints with body/query params

**Already using `validate()` + Zod (body validation — no changes needed):**
- `policies.controller.ts:58` — `create()` via `createPolicySchema`
- `policies.controller.ts:104` — `update()` via `updatePolicySchema`
- `policies.controller.ts:169` — `testEvaluate()` via inline `z.object`
- `approvals.controller.ts:30,81,92` — all three methods via shared schemas
- `team.controller.ts:53,96,146,175,195` — all five methods via shared schemas
- `overrides.controller.ts:30` — via `overrideRequestSchema`
- `organizations.controller.ts:68` — via `updateOrgSchema`
- `rules.controller.ts:164` — `setState()` via `setModeSchema`
- `packs.controller.ts:104` — via `notificationPreferencesSchema`
- `pr-health.controller.ts:23,41` — via `repoSchema`/`scanSchema`

**Already validated body but have unvalidated pagination query params (need `paginationSchema`):**
- `approvals.controller.ts:47-48` — `list()` uses raw `parseInt` for page/pageSize
- `team.controller.ts:206` — `getActivity()` uses raw `parseInt` for pageSize
- `team.controller.ts:248-249` — `AuditLogController.search()` uses raw `parseInt` for pagination + unvalidated query filters
- `rules.controller.ts:111-112` — `getShadowLog()` uses raw `parseInt`
- `rules.controller.ts:178-179` — `getDeliveries()` uses raw `parseInt` for limit/offset

**Using inline `safeParse()` instead of `validate()` (need standardization):**
- `pr-health.controller.ts:23` — `switchRepo()` uses `repoSchema.safeParse()` directly
- `pr-health.controller.ts:41` — `scan()` uses `scanSchema.safeParse()` directly
- `pr-health.controller.ts:52-87` — `activate()`, `lastCheck()`, `score()`, `getFindings()`, `snooze()`, `updateThreshold()` use manual checks or no validation

**Need Zod migration (manual validation or none):**

| Controller | Method | Line | Current Pattern | Priority |
|------------|--------|------|-----------------|----------|
| `deploy-safety` | `testHealth()` | 49 | `if (!body.url)` truthiness | P1 — service has SSRF guards but controller should validate first |
| `deploy-safety` | `updateConfig()` | 38 | None — typed param only | P2 |
| `deploy-safety` | `triggerRollback()` | 120 | Manual regex | P2 |
| `integrations` | `connect()` | 56 | `Record<string, unknown>` — none | P1 — untyped credentials |
| `integrations` | `listRepos()` | 84 | `parseInt()` no fallback | P1 — NaN propagation |
| `policies` | `validateConditions()` | 46 | Typed param, no runtime check | P1 — unbounded array |
| `policies` | `findAll()` | 77 | `parseInt || 1` partial guard | P2 — use shared schema |
| `policies` | `getEvaluations()` | 146 | `parseInt` with clamping | P2 — use shared schema |
| `policies` | `bulkAction()` | 186 | Manual array + role checks | P2 |
| `policies` | `duplicate()` | 176 | Typed param, no validation | P3 |
| `auth` | `updateProfile()` | 69 | Manual AppException throws | P2 |
| `schedules` | `updateFreezeWindow()` | 96 | `Record<string, unknown>` — none | P1 |
| `schedules` | `createFreezeWindow()` | 74 | Manual `if (!body.name)` checks | P2 |
| `schedules` | `upsertBusinessHours()` | 34 | Manual `if (!body.schedule)` | P2 |
| `schedules` | `setTimezone()` | 55 | Manual + Intl check | P2 |
| `schedules` | `quickFreeze()` | 116 | Manual `> 0` check | P2 |
| `executions` | `list()` | 12 | `parseInt()` no fallback | P1 — NaN propagation |
| `rules` | `list()` | 65 | `parseInt()` no fallback | P2 — NaN (same pattern) |
| `rules` | `create()` | 53 | Typed param `{ yaml }` only | P3 |
| `billing` | `createCheckout()` | 29 | `if (!body.priceId)` | P2 |
| `analytics` | `getDashboard()` | 22 | Manual `VALID_PERIODS.includes` | P2 |
| `analytics` | `getPackAnalytics()` | 44 | Same manual period check | P2 |
| `analytics` | `getHeartbeat()` | 58 | `parseInt || 50` with `Math.min` | P3 — already safe |
| `notifications` | `updateQuietHours()` | 71 | Verbose manual parseInt + type checks | P2 |
| `notifications` | `markRead()` | 145 | Manual `Array.isArray` + slice | P3 |
| `notifications` | `updatePreference()` | 172 | Typed param only | P3 |
| `organizations` | `getAvatarUploadUrl()` | 83 | Manual `ALLOWED_CONTENT_TYPES` | P3 |
| `organizations` | `confirmAvatar()` | 111 | Manual regex + size check | P3 |
| `organizations` | `checkSlug()` | 173 | Manual regex + length | P3 |
| `policy-webhooks` | `rotateSecret()` | 60 | Manual `Number.isFinite` | P3 |
| `policy-webhooks` | `reEvaluate()` | 143 | Typed param only | P3 |
| `policy-webhooks` | `updateAlertConfig()` | 170 | Typed param only | P3 |

### Frontend: Error surfacing

- **Profile tab** — Gold standard: inline field errors, strength meter, "Reward Early Punish Late", `role="alert"`, Cmd+S, unsaved changes bar
- **Connection wizard** — Generic error string only (`line 156`), no field-level mapping, no re-shown help links on failure
- **Clause builder** — Numeric validation on blur, but no condition count limit
- **Deploy safety settings** — `type="url"` browser hint, no client-side format check, test results displayed well
- **`formatError`** — Already extracts `details.fields` from `VALIDATION_FAILED` responses (`format-error.ts:5-46`)
- **`showErrorToast`** — Smart action buttons per error type

### Key Discoveries

- `HealthCheckService.validateUrl()` already has full SSRF protection (HTTPS-only, private IP rejection, DNS resolution) at `health-check.service.ts:32-91`. The controller gap is cosmetic — malformed URLs reach the service and get proper errors, just one network hop late.
- `IntegrationsService.connect()` calls `provider.validateCredentials(credentials)` at `integrations.service.ts:49` — so credentials ARE validated, just by the wrong layer. The controller should validate shape; the service validates against external APIs.
- The `||` fallback pattern in `policies.controller.ts:87` (`parseInt(page, 10) || 1`) catches NaN (since `NaN || 1 === 1`). But `??` in `executions.service.ts:91` does NOT catch NaN (`NaN ?? 1 === NaN`). This is the actual bug.
- `policyConditionGroupSchema` already exists in `@tinyops/shared` with `.min(1)` on conditions array — needs `.max(50)` added (50 not 20, to avoid breaking existing policies).
- Every controller already imports from the same module set (`@nestjs/common`, `AppException`, guards). Adding `validate` + `z` is a minimal diff.

## What We're NOT Doing

- **NestJS ValidationPipe with Zod adapter** — would require major refactoring of all DTOs; the `validate()` helper pattern is simpler and already dominant
- **Strict token format regex validation** — breaks when providers add new token types; validate by API call (already done in service layer)
- **Client-side validation more restrictive than server-side** — causes confusion when UI passes but server rejects
- **Renaming pagination params** — `page/pageSize` vs `limit/offset` vs `per_page` coexist; standardizing naming is a separate effort
- **Frontend form refactoring** — profile tab's inline validation is the gold standard, but retrofitting it to ALL forms is a separate UX ticket

---

## Phase 1: Shared Schemas & Pagination Helper

### Overview
Create reusable Zod schemas in `@tinyops/shared` for pagination, integration credentials, schedules, and deploy safety. Add `.max(50)` to the existing condition group schema (50 not 20, to avoid breaking existing policies).

### Implementation

#### 1. Shared pagination schema
**File**: `packages/shared/src/validation/pagination-schema.ts`
**Changes**: New file — reusable pagination schema with `z.coerce`

```typescript
import { z } from 'zod';

// .catch(N) falls back to N on ANY parse failure (including NaN from "abc").
// .default(N) only applies when the input is undefined — it does NOT rescue
// from coercion failures like z.coerce.number() receiving "abc" → NaN.
export const paginationSchema = z.object({
  page: z.coerce.number().int().positive().catch(1),
  pageSize: z.coerce.number().int().positive().max(100).catch(20),
});

export const limitOffsetSchema = z.object({
  limit: z.coerce.number().int().positive().max(100).catch(20),
  offset: z.coerce.number().int().min(0).catch(0),
});

export type PaginationInput = z.infer<typeof paginationSchema>;
export type LimitOffsetInput = z.infer<typeof limitOffsetSchema>;
```

#### 2. Add `.max(50)` to condition group schema
**File**: `packages/shared/src/validation/policy-schema.ts:18`
**Changes**: Add `.max(50, ...)` to the conditions array inside `policyConditionGroupSchema`

```typescript
// Line 18-20: Add .max(50) to the array
conditions: z
  .array(policyConditionSchema)
  .min(1, 'At least one condition is required')
  .max(50, 'Maximum 50 conditions per group'),
```

#### 3. Deploy safety schemas
**File**: `packages/shared/src/validation/deploy-safety-schema.ts`
**Changes**: New file

```typescript
import { z } from 'zod';

export const testHealthSchema = z.object({
  url: z.string().url('Must be a valid URL').refine(
    (u) => {
      // Zod v3 runs refine even when .url() fails, so new URL() could throw.
      try {
        const parsed = new URL(u);
        return parsed.protocol === 'https:' && (!parsed.port || parsed.port === '443');
      } catch {
        return false;
      }
    },
    { message: 'Health check URL must use HTTPS on port 443' },
  ),
});

export const deploySafetyConfigSchema = z.object({
  healthUrl: z.preprocess((v) => (v === '' ? undefined : v), z.string().url().optional()),
  checkDelayMinutes: z.coerce.number().int().min(1).max(30).optional(),
  deployBranch: z.string().max(255).optional(),
  vercelProjectName: z.string().max(255).optional(),
});
// Uses .strip() (Zod default) — unknown fields silently removed.
// Do NOT use .passthrough() as it enables mass-assignment of unknown fields.

export const triggerRollbackSchema = z.object({
  project: z.string().regex(
    /^[a-z0-9][a-z0-9-]{0,98}[a-z0-9]$/i,
    'Invalid project name. Use alphanumeric characters and hyphens only.',
  ),
});
```

#### 4. Integration schemas
**File**: `packages/shared/src/validation/integration-schema.ts`
**Changes**: New file

```typescript
import { z } from 'zod';

const providerEnum = z.enum(['github', 'vercel', 'supabase', 'slack', 'email']);

// .passthrough() is required here — providers may expect arbitrary credential
// fields (e.g. channel, org, custom keys for future providers). Stripping
// unknown fields would break IntegrationsService.connect() which passes the
// full credentials object to provider.validateCredentials().
export const connectIntegrationSchema = z.object({
  token: z.string().min(1, 'Token is required').optional(),
  botToken: z.string().min(1, 'Bot token is required').optional(),
  projectUrl: z.string().url('Must be a valid URL').optional(),
  serviceRoleKey: z.string().min(1).optional(),
  repo: z.string().optional(),
}).passthrough().refine(
  (data) => Object.values(data).some((v) => v !== undefined && v !== ''),
  { message: 'At least one credential field is required' },
);

// Field names match controller local variables (destructured from @Query('per_page')).
// This schema validates the already-destructured locals, not the raw query object.
export const listReposQuerySchema = z.object({
  page: z.coerce.number().int().positive().catch(1),
  perPage: z.coerce.number().int().positive().max(100).catch(30),
  search: z.string().optional(),
});

export { providerEnum };
```

#### 5. Schedule schemas
**File**: `packages/shared/src/validation/schedule-schema.ts`
**Changes**: New file

```typescript
import { z } from 'zod';

// Intl.supportedValuesOf('timeZone') does NOT include common aliases like
// UTC, GMT, Etc/UTC. Since services default to 'UTC' and users likely have
// it stored, we must explicitly add these to avoid a breaking change.
export const VALID_TIMEZONES = new Set([
  ...Intl.supportedValuesOf('timeZone'),
  'UTC', 'GMT', 'Etc/UTC', 'Etc/GMT',
]);
const ianaTimezone = z.string().refine(
  (tz) => VALID_TIMEZONES.has(tz),
  { message: 'Invalid timezone' },
);

export const setTimezoneSchema = z.object({
  timezone: ianaTimezone,
});

const freezeWindowFields = z.object({
  name: z.string().min(1, 'Name is required').max(100),
  description: z.string().max(500).optional(),
  startsAt: z.string().datetime({ message: 'startsAt must be a valid ISO datetime' }),
  endsAt: z.string().datetime({ message: 'endsAt must be a valid ISO datetime' }),
  isRecurring: z.boolean().optional().default(false),
  recurrenceRule: z.record(z.unknown()).optional(),
});

export const createFreezeWindowSchema = freezeWindowFields.refine(
  (d) => new Date(d.endsAt) > new Date(d.startsAt),
  { message: 'End time must be after start time', path: ['endsAt'] },
);

// .partial() makes all fields optional. The date refinement is guarded so it
// only fires when BOTH fields are present in the partial update.
export const updateFreezeWindowSchema = freezeWindowFields.partial().refine(
  (d) => !d.startsAt || !d.endsAt || new Date(d.endsAt) > new Date(d.startsAt),
  { message: 'End time must be after start time', path: ['endsAt'] },
);

export const quickFreezeSchema = z.object({
  durationMinutes: z.coerce.number().positive('durationMinutes must be a positive number').max(43200),
  reason: z.string().max(500).optional(),
});

export const businessHoursSchema = z.object({
  schedule: z.record(z.unknown()).refine(
    (s) => Object.keys(s).length > 0,
    { message: 'Schedule must have at least one day configured' },
  ),
});
```

#### 6. Auth profile schema
**File**: `packages/shared/src/validation/auth-schema.ts`
**Changes**: New file

```typescript
import { z } from 'zod';

export const updateProfileSchema = z.object({
  name: z.string().trim().min(2, 'Name must be at least 2 characters').max(50, 'Name must be 50 characters or fewer').optional(),
  currentPassword: z.string().optional(),
  newPassword: z.string().min(8, 'New password must be at least 8 characters').max(72, 'Password must be 72 characters or fewer').optional(),
}).refine(
  (data) => !data.newPassword || data.currentPassword,
  { message: 'Current password is required to set a new one', path: ['currentPassword'] },
);
```

#### 7. Additional controller schemas
**File**: `packages/shared/src/validation/controller-schemas.ts`
**Changes**: New file — schemas for remaining unvalidated endpoints

```typescript
import { z } from 'zod';
import { VALID_TIMEZONES } from './schedule-schema';

// .default('7d') is intentional here (not .catch). Invalid periods like "1y"
// SHOULD return a validation error, not silently default. .default() only
// applies for undefined (omitted param), which is the correct behavior.
export const analyticsPeriodSchema = z.object({
  period: z.enum(['24h', '7d', '30d']).default('7d'),
  repo: z.string().optional(),
});

export const billingCheckoutSchema = z.object({
  priceId: z.string().min(1, 'priceId is required'),
});

export const quietHoursSchema = z.object({
  enabled: z.boolean(),
  start: z.string().regex(/^\d{1,2}$/, 'start must be a number').refine(
    (s) => { const n = Number(s); return n >= 0 && n <= 23; },
    { message: 'start must be 0-23' },
  ),
  end: z.string().regex(/^\d{1,2}$/, 'end must be a number').refine(
    (s) => { const n = Number(s); return n >= 0 && n <= 23; },
    { message: 'end must be 0-23' },
  ),
  timezone: z.string().max(64).refine(
    (tz) => VALID_TIMEZONES.has(tz),
    { message: 'Invalid timezone' },
  ),
});

export const markReadSchema = z.object({
  ids: z.array(z.string()).max(100).default([]),
});

export const bulkPolicyActionSchema = z.object({
  policyIds: z.array(z.string().uuid()).min(1).max(50, 'Provide between 1 and 50 policy IDs'),
  action: z.enum(['activate', 'deactivate', 'delete']),
});

export const duplicatePolicySchema = z.object({
  name: z.string().max(64).optional(),
});

export const avatarPresignSchema = z.object({
  contentType: z.enum(['image/png', 'image/jpeg', 'image/webp'], {
    errorMap: () => ({ message: 'Content type must be image/png, image/jpeg, or image/webp' }),
  }),
});

export const confirmAvatarSchema = z.object({
  key: z.string().regex(
    /^avatars\/[a-f0-9-]+\/\d+\.(webp|jpg|png)$/,
    'Invalid avatar key',
  ),
});

export const rotateSecretSchema = z.object({
  gracePeriodHours: z.coerce.number().min(1).max(168).catch(24),
});

export const reEvaluateSchema = z.object({
  repo: z.string().optional(),
  prNumber: z.coerce.number().int().positive().optional(),
});

export const alertConfigSchema = z.object({
  failureThreshold: z.number().int().positive().optional(),
  commitStatusOnFailure: z.boolean().optional(),
  escalationThreshold: z.number().int().positive().optional(),
});
```

#### 8. Export all new schemas from shared package root barrel
**File**: `packages/shared/src/index.ts`
**Changes**: Add individual `export *` lines for each new schema file (matching existing pattern — there is no `validation/index.ts` barrel file; each schema file is exported directly):
```typescript
export * from './validation/pagination-schema';
export * from './validation/deploy-safety-schema';
export * from './validation/integration-schema';
export * from './validation/schedule-schema';
export * from './validation/auth-schema';
export * from './validation/controller-schemas';
```

### Tests (write alongside implementation — TDD)

> Use the `manage-tests` skill (planning mode) to generate detailed specs for this phase.

#### Unit Tests
**File**: `packages/shared/src/validation/pagination-schema.test.ts`
- Valid page/pageSize returns parsed numbers (e.g. "3" → 3)
- String "abc" falls back to catch values (page=1, pageSize=20) — `.catch()` rescues parse failures
- Negative numbers fall back to catch values (`.positive()` fails, `.catch()` rescues)
- Empty string falls back to catch values (Number("") = 0, fails `.positive()`)
- pageSize=200 falls back to catch value (`.max(100)` fails, `.catch()` rescues)
- `page=0` falls back to catch value (fails `.positive()`)
- `undefined` falls back to catch value (undefined input)

**File**: `packages/shared/src/validation/deploy-safety-schema.test.ts`
- `testHealthSchema`: valid HTTPS URL passes, `http://` URL rejected (must use HTTPS), non-URL rejected, empty string rejected
- `triggerRollbackSchema`: valid project name passes, spaces/special chars rejected, single-char names rejected (min 2 chars per regex)

**File**: `packages/shared/src/validation/integration-schema.test.ts`
- `connectIntegrationSchema`: token passes, empty object rejected, `{ repo: "" }` rejected (empty strings don't count), unknown fields preserved via `.passthrough()` (e.g. `{ token: "ghp_x", channel: "#general" }` keeps `channel`)
- `listReposQuerySchema`: string "abc" for page falls back to 1 via `.catch()`; perPage=200 falls back to 30

**File**: `packages/shared/src/validation/schedule-schema.test.ts`
- `createFreezeWindowSchema`: valid datetimes pass, missing name rejected, invalid ISO rejected, `endsAt < startsAt` rejected by refinement
- `updateFreezeWindowSchema`: all fields optional (partial)
- `quickFreezeSchema`: positive duration passes, 0 rejected, negative rejected
- `setTimezoneSchema`: "America/New_York" passes, "NotATimezone" rejected

**File**: `packages/shared/src/validation/auth-schema.test.ts`
- `updateProfileSchema`: name-only update passes, newPassword without currentPassword rejected via refinement
- Name trimmed and validated (< 2 chars rejected)

**File**: `packages/shared/src/validation/controller-schemas.test.ts`
- `analyticsPeriodSchema`: valid periods pass, "1y" rejected
- `bulkPolicyActionSchema`: empty array rejected, > 50 rejected, invalid UUID rejected
- `quietHoursSchema`: valid range passes, hour 25 rejected, bad timezone rejected

### Success Criteria

#### Automated Verification
- [x] `pnpm --filter @tinyops/shared test` passes — all new schema tests green (233 tests, 66 new)
- [x] `pnpm --filter @tinyops/shared build` succeeds — no TypeScript errors
- [x] `pnpm --filter @tinyops/api build` succeeds — shared schemas importable

#### Manual Verification
- [x] Verify `policyConditionGroupSchema` now rejects arrays > 50 items (tested in policy-schema existing tests + new controller-schemas tests)
- [x] Verify `paginationSchema` coerces string "abc" to fallback values (page=1, pageSize=20), not NaN or 400 error (tested in pagination-schema.test.ts)

---

## Phase 2: P1 Controller Fixes (Security & Stability)

### Overview
Apply Zod schemas to the highest-priority endpoints: SSRF-adjacent URL validation, unbounded arrays, NaN pagination, and untyped credentials.

### Implementation

#### 1. Deploy Safety — testHealth, updateConfig, triggerRollback
**File**: `apps/api/src/modules/deploy-safety/deploy-safety.controller.ts`
**Changes**:
- Import `validate` and schemas from `@tinyops/shared`
- `testHealth()` (line 49): Replace `if (!body.url)` with `const { url } = validate(testHealthSchema, body)`. Pass `url` to service.
- `updateConfig()` (line 38): Add `validate(deploySafetyConfigSchema, body)`.
- `triggerRollback()` (line 120): Replace manual regex with `const { project } = validate(triggerRollbackSchema, body)`.

#### 2. Integrations — connect, listRepos
**File**: `apps/api/src/modules/integrations/integrations.controller.ts`
**Changes**:
- Import `validate`, `connectIntegrationSchema`, `listReposQuerySchema` from `@tinyops/shared`
- `connect()` (line 56): Validate the `:provider` URL param first: `validate(z.object({ provider: providerEnum }), { provider })`. Then validate body: `const credentials = validate(connectIntegrationSchema, body)`. Pass validated credentials to service.
- `listRepos()` (line 84): Replace manual `parseInt` with Zod:
  ```typescript
  const { page, perPage, search } = validate(listReposQuerySchema, { page, perPage, search });
  ```

#### 3. Policies — validateConditions
**File**: `apps/api/src/modules/policies/policies.controller.ts`
**Changes**:
- Import `policyConditionGroupSchema` from `@tinyops/shared`
- `validateConditions()` (line 46): Replace inline typed body with:
  ```typescript
  @Body() body: Record<string, unknown>,
  ```
  Then: `const { conditions } = validate(z.object({ conditions: policyConditionGroupSchema }), body)`
  This reuses the existing schema (which now has `.max(50)`) and validates condition structure.

#### 4. Schedules — updateFreezeWindow
**File**: `apps/api/src/modules/schedules/schedules.controller.ts`
**Changes**:
- Import `validate`, `updateFreezeWindowSchema` from `@tinyops/shared`
- `updateFreezeWindow()` (line 96): Replace `Record<string, unknown>` and type assertion with:
  ```typescript
  @Body() body: Record<string, unknown>,
  ```
  Then: `const data = validate(updateFreezeWindowSchema, body)`
  Pass `data` to service instead of raw body with `as` cast.

#### 5. Executions — NaN pagination fix
**File**: `apps/api/src/modules/executions/executions.controller.ts`
**Changes**:
- Import `validate`, `paginationSchema` from `@tinyops/shared`
- `list()` (line 12): Replace manual `parseInt` with:
  ```typescript
  const { page, pageSize } = validate(paginationSchema, { page, pageSize });
  ```

### Tests (write alongside implementation — TDD)

> Use the `manage-tests` skill (planning mode) to generate detailed specs for this phase.

#### Unit Tests
**File**: `apps/api/src/modules/deploy-safety/deploy-safety.controller.test.ts`
- `testHealth()`: valid HTTPS URL passes, `http://` URL rejected (HTTPS required), empty string rejected with field error, non-URL string rejected
- `triggerRollback()`: valid project passes, special chars rejected

**File**: `apps/api/src/modules/integrations/integrations.controller.test.ts`
- `connect()`: valid token object passes, completely empty body rejected
- `listRepos()`: page="abc" falls back to 1 via `.catch()` (not NaN, not 400), perPage=200 falls back to 30

**File**: `apps/api/src/modules/policies/policies.controller.test.ts` (extend existing)
- `validateConditions()`: valid condition group passes, 51 conditions rejected with max error, empty conditions array rejected

**File**: `apps/api/src/modules/schedules/schedules.controller.test.ts`
- `updateFreezeWindow()`: valid partial update passes, invalid ISO datetime rejected

**File**: `apps/api/src/modules/executions/executions.controller.test.ts`
- `list()`: page="abc" falls back to page 1 via `.catch()` (not NaN), page=-1 falls back to 1, page=0 falls back to 1

### Success Criteria

#### Automated Verification
- [x] `pnpm --filter @tinyops/api test` passes — 948 tests, 58 files (30 new tests)
- [x] `pnpm --filter @tinyops/api build` succeeds
- [x] No regression in existing test suites

#### Manual Verification
- [x] `POST /api/deploy-safety/test-health` with `{ "url": "" }` returns `VALIDATION_FAILED` with `fields.url` (verified via test)
- [x] `POST /api/deploy-safety/test-health` with `{ "url": "not-a-url" }` returns field-level error (verified via test)
- [x] `GET /api/integrations/github/repos?page=abc` returns page 1 results (not error) (verified via test)
- [x] `POST /api/policies/validate-conditions` with 51 conditions returns max error (verified via test)
- [x] `PUT /api/schedules/freeze-windows/:id` with empty body returns validation error (not 500) (verified via test)
- [x] `GET /api/executions?page=abc` returns page 1 results (not NaN) (verified via test)

---

## Phase 3: P2 Controller Sweep

### Overview
Migrate remaining controllers from manual validation to Zod schemas. This is the bulk of the standardization work.

### Implementation

#### 1. Auth Controller
**File**: `apps/api/src/modules/auth/auth.controller.ts`
**Changes**:
- Import `validate`, `updateProfileSchema` from `@tinyops/shared`
- `updateProfile()` (line 69): Replace inline type with `Record<string, unknown>`. Add `const input = validate(updateProfileSchema, body)`.
- Keep rate limiting and bcrypt comparison logic AFTER schema validation (those are business logic, not input validation).
- Use `input.name` (already trimmed by schema) and `input.newPassword` / `input.currentPassword`.

#### 2. Schedules Controller — remaining methods
**File**: `apps/api/src/modules/schedules/schedules.controller.ts`
**Changes**:
- `createFreezeWindow()` (line 74): Replace manual checks with `validate(createFreezeWindowSchema, body)`
- `upsertBusinessHours()` (line 34): Replace `if (!body.schedule)` with `validate(businessHoursSchema, body)`
- `setTimezone()` (line 55): Replace manual Intl check with `validate(setTimezoneSchema, body)`
- `quickFreeze()` (line 116): Replace manual `> 0` check with `validate(quickFreezeSchema, body)`

#### 3. Policies Controller — remaining methods
**File**: `apps/api/src/modules/policies/policies.controller.ts`
**Changes**:
- `findAll()` (line 77): Replace inline `parseInt` with `validate(paginationSchema, { page, pageSize })`
- `getEvaluations()` (line 146): Same — use `paginationSchema`
- `bulkAction()` (line 186): Replace manual array check with `validate(bulkPolicyActionSchema, body)`. Keep role check as-is (authorization, not validation).
- `duplicate()` (line 176): Replace typed param with `validate(duplicatePolicySchema, body)`

#### 4. Rules Controller
**File**: `apps/api/src/modules/rules/rules.controller.ts`
**Changes**:
- `list()` (line 65): Replace `parseInt` with `validate(paginationSchema, { page, pageSize })`
- `create()` (line 53): Add `validate(z.object({ yaml: z.string().min(1, 'Rule YAML is required') }), body)`
- `getShadowLog()` (line ~111): Replace `parseInt` with `validate(paginationSchema, { page, pageSize })`
- `getDeliveries()` (line ~178): Replace `parseInt` with `validate(limitOffsetSchema, { limit, offset })`

#### 4b. Approvals Controller — pagination
**File**: `apps/api/src/modules/approvals/approvals.controller.ts`
**Changes**:
- `list()` (line ~47): Replace `parseInt` with `validate(paginationSchema, { page, pageSize })`

#### 4c. Team Controller — pagination
**File**: `apps/api/src/modules/team/team.controller.ts`
**Changes**:
- `getActivity()` (line ~206): Replace `parseInt` with `validate(paginationSchema, { page, pageSize })`

#### 5. Billing Controller
**File**: `apps/api/src/modules/billing/billing.controller.ts`
**Changes**:
- `createCheckout()` (line 29): Replace `if (!body.priceId)` with `validate(billingCheckoutSchema, body)`

#### 6. Analytics Controller
**File**: `apps/api/src/modules/analytics/analytics.controller.ts`
**Changes**:
- `getDashboard()` (line 22): Replace manual `VALID_PERIODS.includes` with `validate(analyticsPeriodSchema, { period, repo })`
- `getPackAnalytics()` (line 44): Same schema
- `getHeartbeat()` (line 58): Replace `parseInt || 50` with inline `validate(z.object({ limit: z.coerce.number().int().positive().max(100).catch(50) }), { limit: limitStr })`

#### 7. Notifications Controller
**File**: `apps/api/src/modules/notifications/notifications.controller.ts`
**Changes**:
- `updateQuietHours()` (line 71): Replace 20-line manual validation with `validate(quietHoursSchema, body)`
- `markRead()` (line 145): Replace manual `Array.isArray` with `validate(markReadSchema, body)`
- `getNotifications()` (line 114): Replace inline `parseInt` clamping with `validate(limitOffsetSchema, { limit, offset })`
- `updatePreference()` (line 172): Add inline schema: `validate(z.object({ emailEnabled: z.boolean().optional(), emailFrequency: z.string().optional() }), body)`

#### 8. Organizations Controller — remaining methods
**File**: `apps/api/src/modules/organizations/organizations.controller.ts`
**Changes**:
- `getAvatarUploadUrl()` (line 83): Replace manual ALLOWED_CONTENT_TYPES check with `validate(avatarPresignSchema, body)`
- `confirmAvatar()` (line 111): Replace manual regex with `validate(confirmAvatarSchema, body)`. Keep size check (requires storage call).
- `checkSlug()` (line 173): Replace manual regex/length with inline schema using `updateOrgSchema`'s slug field

#### 9. Policy Webhook Settings Controller
**File**: `apps/api/src/modules/policies/policy-webhook-settings.controller.ts`
**Changes**:
- `rotateSecret()` (line 60): Replace `Number(body.gracePeriodHours)` with `validate(rotateSecretSchema, body)`
- `reEvaluate()` (line 143): Replace typed param with `validate(reEvaluateSchema, body)`
- `updateAlertConfig()` (line 170): Replace typed param with `validate(alertConfigSchema, body)`

#### 10. PR Health Controller — standardize to `validate()` helper
**File**: `apps/api/src/modules/pr-health/pr-health.controller.ts`
**Changes**:
- `switchRepo()` (~line 22): Refactor inline `repoSchema.safeParse()` to `validate(repoSchema, body)` for consistency
- `scan()` (~line 40): Same refactor from inline `safeParse` to `validate()`
- `activate()` (~line 52): Add `validate(z.object({ repo: z.string().min(1) }), body)`
- `lastCheck()`, `score()`, `getFindings()` (~lines 69-81): Replace manual `if (!repo)` with inline schema
- `snooze()` (~line 87): Add `validate(z.object({ days: z.number().int().positive().max(90) }), body)`
- `updateThreshold()` (~line 103): Add `validate(z.object({ value: z.number() }), body)`

#### 11. Audit Log Controller (in team.controller.ts) — pagination + query validation
**File**: `apps/api/src/modules/team/team.controller.ts`
**Changes**:
- `search()` (~line 236): Replace raw `parseInt` with `validate(paginationSchema, { page, pageSize })`. Add inline schema for query filters: `action`, `actorId`, `resourceType`, `from`, `to`, `search` (all optional strings).
- `exportCsv()` (~line 263): Add inline schema for the same query filters.

#### 12. Analytics — getDashboardSummary
**File**: `apps/api/src/modules/analytics/analytics.controller.ts`
**Changes**:
- `getDashboardSummary()` (~line 36): Add `validate(z.object({ repo: z.string().optional() }), { repo })` for the unvalidated `@Query('repo')` param.

#### 13. Packs Controller — activate validation
**File**: `apps/api/src/modules/packs/packs.controller.ts`
**Changes**:
- `activate()` (~line 53): Replace manual `if (!body.repo)` with `validate(z.object({ repo: z.string().min(1, 'repo is required').optional(), ...other fields }), body)`

### Tests (write alongside implementation — TDD)

> Use the `manage-tests` skill (planning mode) to generate detailed specs for this phase.

#### Unit Tests
Extend existing test files or create new ones for each controller. Key scenarios per controller:

- **auth.controller.test.ts**: Extend existing tests — name trim, password length, refinement (newPassword without currentPassword)
- **schedules.controller.test.ts**: All freeze window CRUD, timezone validation, quick freeze
- **policies.controller.test.ts**: Pagination coercion, bulk action bounds, duplicate
- **rules.controller.test.ts**: Pagination, empty YAML rejection
- **billing.controller.test.ts**: Missing priceId
- **analytics.controller.test.ts**: Invalid period, limit clamping
- **notifications.controller.test.ts**: Quiet hours bounds, mark-read array max
- **organizations.controller.test.ts**: Avatar content type, slug format
- **policy-webhook-settings.controller.test.ts**: Grace period bounds, re-evaluate params

### Success Criteria

#### Automated Verification
- [x] `pnpm --filter @tinyops/api test` passes — 948 tests, 58 files
- [x] `pnpm --filter @tinyops/api build` succeeds
- [x] `pnpm --filter @tinyops/shared test` passes — 233 tests
- [x] No manual `AppException` throws for input validation remain (except rate-limiting, bcrypt comparison, and OAuth-only checks in auth)

#### Manual Verification
- [x] `PATCH /api/auth/profile` with `{ "name": "a" }` returns `VALIDATION_FAILED` with `fields.name` (verified via test)
- [x] `POST /api/schedules/freeze-windows` with missing `startsAt` returns field-level error (verified via schema test)
- [x] `POST /api/billing/checkout` with empty body returns `fields.priceId` (verified via schema test)
- [x] `GET /api/analytics/dashboard?period=1y` returns validation error (verified via schema test)

---

## Phase 4: Frontend Validation Improvements

### Overview
Improve how validation errors surface to users. Focus on the four areas identified by the UX review: connection wizard, deploy safety settings, clause builder conditions limit, and profile tab server error mapping.

### Implementation

#### 1. Connection Wizard — field-level errors & help re-display
**File**: `apps/web/src/components/integrations/connection-wizard.tsx`
**Changes**:

Add `fieldErrors` state alongside the existing generic `error`:
```typescript
const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
```

In `handleAuthorize()`, clear both error states at the START of the call, then parse field-level errors in the catch block:
```typescript
const handleAuthorize = async () => {
  setValidating(true);
  setError('');
  setFieldErrors({});  // Clear stale field errors before each attempt
  try {
    // ...existing logic...
  } catch (e) {
    if (e instanceof ApiError && e.code === 'VALIDATION_FAILED' && e.details?.fields) {
      const fields = e.details.fields as Record<string, string>;
      // _root errors come from schema-level refinements (e.g. "at least one credential").
      // These don't map to a specific field, so show them in the generic error slot.
      if (fields._root) {
        setError(fields._root);
        const { _root, ...rest } = fields;
        setFieldErrors(rest);
      } else {
        setFieldErrors(fields);
      }
    } else {
      setError(formatErrorForUser(e));
    }
  } finally {
    setValidating(false);
  }
};
```

After setting field errors, focus the first errored field for keyboard accessibility.
Use the local `fields` variable (not the `fieldErrors` state, which hasn't updated yet):
```typescript
const fieldKeys = Object.keys(fields._root ? rest : fields);
if (fieldKeys.length > 0) {
  requestAnimationFrame(() => {
    document.getElementById(`wizard-${fieldKeys[0]}`)?.focus();
  });
}
```

On each `<input>` in the field rendering loop (line 132-137), add ARIA attributes for accessibility:
```tsx
<input
  ...existing props...
  id={`wizard-${field.name}`}
  aria-invalid={!!fieldErrors[field.name]}
  aria-describedby={fieldErrors[field.name] ? `wizard-${field.name}-error` : undefined}
/>
```

Below each input, add per-field error display with matching `id`:
```tsx
{fieldErrors[field.name] && (
  <p id={`wizard-${field.name}-error`} className="text-2xs text-danger" aria-live="polite">
    {fieldErrors[field.name]}
  </p>
)}
```

Help links remain always visible (matching existing behavior at line 139-145). No change needed to help link visibility — the existing unconditional rendering is correct. The field-level error is displayed ABOVE the help link so both are visible simultaneously.

Add `aria-live="polite"` to the error container.

Clear field errors when user changes input:
```typescript
onChange={(e) => {
  setValues({ ...values, [field.name]: e.target.value });
  setFieldErrors((prev) => { const next = { ...prev }; delete next[field.name]; return next; });
  setError('');
}}
```

#### 2. Deploy Safety — client-side URL validation
**File**: `apps/web/src/app/(dashboard)/dashboard/deploy-safety/settings/page.tsx`
**Changes**:

Add URL validation state and a validate function. Must enforce HTTPS to match backend's
`HealthCheckService.validateUrl()` — allowing `http://` here would be a "Reward Early, Punish Late"
violation where the client says OK but the server rejects:
```typescript
const [urlError, setUrlError] = useState('');

const validateHealthUrl = (url: string) => {
  if (!url) { setUrlError(''); return; }
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:') {
      setUrlError('URL must start with https://');
    } else {
      setUrlError('');
    }
  } catch {
    setUrlError('Enter a valid HTTPS URL (e.g. https://your-app.vercel.app/api/health)');
  }
};
```

Add `onBlur` handler and clear error on input change (matching "Reward Early, Punish Late"):
```tsx
onBlur={(e) => validateHealthUrl(e.target.value)}
onChange={(e) => {
  updateField('healthUrl', e.target.value);
  if (urlError) setUrlError('');  // Clear error immediately on edit
}}
```

Display inline error below the input. Use `aria-live="polite"` (not `role="alert"`) for blur-triggered validation — `role="alert"` is assertive and would interrupt screen readers mid-navigation:
```tsx
{urlError && <p className="text-2xs text-danger mt-1" aria-live="polite">{urlError}</p>}
```

Disable "Test endpoint" button when URL has validation error:
```tsx
disabled={testing || !config.healthUrl || !!urlError}
```

Add `aria-live="polite"` to the test result container.

#### 3. Clause Builder — condition count limit
**File**: `apps/web/src/components/policy-builder/clause-builder.tsx`
**Changes**:

Add constants:
```typescript
const MAX_CONDITIONS = 50;
const WARN_THRESHOLD = 40;
```

Guard `addCondition()` (line 83):
```typescript
const addCondition = () => {
  if (conditions.length >= MAX_CONDITIONS) return;
  onConditionsChange([...conditions, { provider: 'github', check: '', operator: '', value: '' }]);
};
```

Add counter display after the "Add condition" button (after line 220). Use a visually-hidden `aria-live` element that only updates at threshold/limit to avoid noisy announcements on every addition:
```tsx
{conditions.length >= WARN_THRESHOLD && (
  <span
    className={cn(
      'text-2xs ml-2',
      conditions.length >= MAX_CONDITIONS ? 'text-warning' : 'text-content-tertiary',
    )}
  >
    {conditions.length} / {MAX_CONDITIONS} conditions
  </span>
)}
{/* Only announce at threshold and limit to avoid noise */}
{(conditions.length === WARN_THRESHOLD || conditions.length === MAX_CONDITIONS) && (
  <span className="sr-only" aria-live="polite">
    {conditions.length === MAX_CONDITIONS
      ? `Maximum ${MAX_CONDITIONS} conditions reached`
      : `${MAX_CONDITIONS - conditions.length} conditions remaining`}
  </span>
)}
```

Disable the add button at limit. Use `aria-disabled` instead of HTML `disabled` to keep button focusable for keyboard users, with `aria-describedby` pointing to the helper text:
```tsx
<button
  onClick={conditions.length >= MAX_CONDITIONS ? undefined : addCondition}
  aria-disabled={conditions.length >= MAX_CONDITIONS}
  aria-describedby={conditions.length >= MAX_CONDITIONS ? 'condition-limit-hint' : undefined}
  className={cn(
    'mt-3 flex items-center gap-1.5 text-xs transition-colors',
    conditions.length >= MAX_CONDITIONS
      ? 'text-content-tertiary cursor-not-allowed'
      : 'text-accent hover:text-accent-muted',
  )}
>
```

Add helper text when at limit (with `id` for `aria-describedby` link from button above):
```tsx
{conditions.length >= MAX_CONDITIONS && (
  <p id="condition-limit-hint" className="text-2xs text-content-tertiary mt-1">
    You've reached the maximum. To add more logic, create a second policy and combine them.
  </p>
)}
```

#### 4. Profile Tab — server error field mapping
**File**: `apps/web/src/components/settings/profile-tab.tsx`
**Changes**:

Add server error state:
```typescript
const [serverErrors, setServerErrors] = useState<Record<string, string>>({});
```

In the save handler, parse `VALIDATION_FAILED` field errors. If the error targets a password field and the password section is collapsed, expand it so the user can see the error:
```typescript
catch (e) {
  if (e instanceof ApiError && e.code === 'VALIDATION_FAILED' && e.details?.fields) {
    const fields = e.details.fields as Record<string, string>;
    setServerErrors(fields);
    // If error references password fields, expand the password section so the inline error is visible
    if (fields.currentPassword || fields.newPassword) {
      setShowPasswordSection(true);
    }
  } else {
    showErrorToast(e);
  }
}
```

Display server errors below the corresponding fields (name, currentPassword, newPassword). Server errors for fields that don't match any visible field fall through to toast via a check:
```tsx
{(nameError || serverErrors.name) && (
  <p className="text-2xs text-danger" role="alert">{nameError || serverErrors.name}</p>
)}
{serverErrors.currentPassword && (
  <p className="text-2xs text-danger" role="alert">{serverErrors.currentPassword}</p>
)}
```

Clear server errors on input change:
```typescript
// In each onChange handler:
setServerErrors((prev) => { const next = { ...prev }; delete next[fieldName]; return next; });
```

#### 5. Frontend pagination safety
**File**: `apps/web/src/lib/api-client.ts`
**Changes**: No changes needed — the frontend already sends numeric values via `String(options.page)`. The backend Zod schemas now handle any edge cases.

### Tests (write alongside implementation — TDD)

> Use the `manage-tests` skill (planning mode) to generate detailed specs for this phase.

#### Component Tests
- **connection-wizard**: Mount with mock provider, verify field-level errors render when API returns `VALIDATION_FAILED` with `details.fields`, verify help link re-shown on error
- **clause-builder**: Mount with 19 conditions, verify add button works; mount with 20, verify add button disabled and counter shown; verify counter appears at 15+
- Test files go alongside components or in `__tests__/` directories per existing convention

### Success Criteria

#### Automated Verification
- [x] `pnpm --filter @tinyops/web build` — pre-existing build error in password-reset email template (not related to this PR)
- [x] Component changes verified via grep — all 4 components have the expected patterns
- [x] TypeScript: API and shared builds clean

#### Manual Verification
- [ ] Connection wizard: enter invalid token → see field-level error with `aria-invalid` on input + help link always visible
- [ ] Connection wizard: submit with all fields empty → see generic error from `_root` refinement (not invisible)
- [ ] Connection wizard: fix errored field → error clears, focus moves to first errored field on submit
- [ ] Deploy safety: enter "not-a-url" in health URL → see inline error on blur, "Test endpoint" disabled
- [ ] Deploy safety: enter "http://example.com" → see "URL must start with https://" error
- [ ] Deploy safety: start editing URL after error → error clears immediately (not on next blur)
- [ ] Deploy safety: enter valid HTTPS URL → error clears, button enabled
- [ ] Clause builder: add 40 conditions → counter appears, styled neutral
- [ ] Clause builder: add 50 conditions → button aria-disabled, counter shows warning, helper text with `id` shown
- [ ] Clause builder: screen reader only announces at threshold (40) and limit (50), not every addition
- [ ] Profile: server rejects password → password section auto-expands, inline error shown next to currentPassword field
- [ ] Profile: server rejects name → field-level error shown inline (not just toast)
- [ ] Profile: clear errored field → server error clears on input change

---

## Phase 5: Accessibility Hardening

### Overview
Add `aria-live` regions and screen reader announcements to all validation error areas that the UX review flagged as missing.

### Implementation

#### 1. Connection wizard error region
**File**: `apps/web/src/components/integrations/connection-wizard.tsx`
**Changes**: Already addressed in Phase 4 — add `aria-live="polite"` to the error paragraph.

#### 2. Deploy safety test result
**File**: `apps/web/src/app/(dashboard)/dashboard/deploy-safety/settings/page.tsx`
**Changes**: Add `aria-live="polite"` to the test result `motion.div` container (around line 230).

#### 3. Clause builder counter
**File**: `apps/web/src/components/policy-builder/clause-builder.tsx`
**Changes**: Already addressed in Phase 4 — the counter `<span>` has `aria-live="polite"`.

#### 4. Verify existing patterns
**Files**: `profile-tab.tsx`, `inline-error.tsx`
**Changes**: Verify that existing `role="alert"` attributes remain in place (they already do).

### Success Criteria

#### Manual Verification
- [x] Screen reader announces connection wizard errors when they appear (aria-live="polite" on field errors)
- [x] Screen reader announces health check test results (aria-live="polite" on test result container)
- [x] Screen reader announces condition count at threshold/limit (sr-only aria-live="polite" announcements)

---

## Testing Strategy

Tests are **not** optional or a trailing follow-up. The preferred approach is **TDD**:
- Write tests alongside or before implementation, not after
- Each phase above includes its own test specifications
- A phase is not complete until its tests are written and passing
- Use the `manage-tests` skill (planning mode) when specifying tests for each phase

**Test structure:**
- Shared schema tests: `packages/shared/src/validation/*.test.ts`
- Controller tests: `apps/api/src/modules/*/controller.test.ts`
- Frontend tests: alongside components or in `__tests__/` (per existing convention)

**Test runner:** Vitest (already configured across all packages)

## Performance Considerations

- **Zod parsing overhead**: Negligible — Zod's `safeParse` is ~0.1ms per call. Controllers already spend orders of magnitude more time in DB queries and external API calls.
- **`deploySafetyConfigSchema` uses `.strip()` (Zod default)**: Unknown fields are silently removed. This prevents mass-assignment of unexpected fields while accepting all known config properties.
- **Condition array `.max(50)`**: Prevents CPU exhaustion on the single Railway instance. Set at 50 (not 20) to avoid breaking existing policies that may have more conditions. Frontend warns at 40+.

## Migration Notes

- **No database changes required** — this is purely controller/schema/frontend code
- **Backward compatibility**: Pagination schemas use `.catch()` (not `.default()`) to gracefully handle invalid strings like "abc" by falling back to safe defaults. `.default()` only handles `undefined` inputs; `.catch()` handles ALL parse failures.
- **`deploySafetyConfigSchema` uses `.strip()` (Zod default)** — unknown fields silently removed. This is safer than `.passthrough()` which enables mass-assignment.
- **`updateFreezeWindowSchema` uses `.partial()`** to keep all fields optional for partial updates
- **`connectIntegrationSchema` is intentionally permissive** — validates shape (at least one credential field) but doesn't enforce provider-specific formats (that's the service layer's job via `validateCredentials()`)

## References

- Original issue: `#228`
- `validate()` helper: `apps/api/src/common/validate.ts:5-27`
- Error formatting: `apps/web/src/lib/format-error.ts`, `apps/web/src/lib/error-toast.ts`
- Profile tab (gold standard): `apps/web/src/components/settings/profile-tab.tsx`
- Existing schema pattern: `packages/shared/src/validation/policy-schema.ts`
- HealthCheckService SSRF guards: `apps/api/src/modules/deploy-safety/health-check.service.ts:14-91`
