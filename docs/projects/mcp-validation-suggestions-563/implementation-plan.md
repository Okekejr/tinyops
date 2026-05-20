## AI Context Summary

- **Purpose**: Fix MCP input validation gaps, suggestions module icon/pattern issues, and billing pagination bug
- **Use When**: Implementing issue #563 fixes across MCP, suggestions, integrations, and billing modules
- **Key Components**: MCP controller/service/handlers, suggestions cards, integrations service, billing pagination
- **Critical Dependencies**: validate() helper, Zod, @tinyops/shared types, SuggestionsService, lucide-react icons
- **Common Patterns**: Zod DTOs with validate() helper, AppException error handling, sourceIcons map, cursor pagination
- **Related Files**: docs/context/quality-rules.md, apps/api/src/common/validate.ts, apps/api/src/modules/rules/dto/rule-body.dto.ts

# Issue #563: MCP Input Validation Gaps + Suggestions Module Patterns

## Skills To Be Used

- **manage-tests**: Use when implementing test files for MCP validation DTOs and service error handling (Phase 1, Phase 2)

## Overview

Fix validation and consistency issues across 4 areas: (1) MCP controller missing Zod DTOs and scope guards, (2) MCP server handlers interpolating unvalidated args into URL paths, (3) suggestions module displaying wrong source icons and having race conditions in fetch, (4) billing pagination using misaligned cursor/ordering. All findings from business, UX, and consumer reviews are implemented with no deferrals.

## Current State Analysis

### MCP Controller (`apps/api/src/modules/mcp/mcp.controller.ts`)
- Endpoints using `@Param('id')` for ruleId: `updateRule` (line 37), `promoteRule` (line 44), `setRuleMode` (line 51), `testRule` (line 62)
- Endpoints using `@Body()` for ruleId: `deleteConfirm` (line 67), `deleteRule` (line 74)
- `validateRule` (line 56-59) has NO `@Req()` parameter and does NOT call `requireScope`
- `testRule` (line 61-63) has NO scope guard (read-only dry-run, but could be abused for CPU)
- Body parameters on `createRule`, `updateRule`, `setRuleMode` extracted via typed `@Body()` without Zod runtime validation
- All methods use `req.apiKey.orgId` (NOT `req.org.id`)
- Service method signatures: `createRule(orgId, apiKeyId, yaml)`, `updateRule(orgId, id, yaml)`, `setRuleMode(orgId, id, mode)`

### MCP Service (`apps/api/src/modules/mcp/mcp.service.ts`)
- Line 222: `JSON.parse(raw)` on Redis token data with no try/catch
- If Redis returns corrupted data, unhandled SyntaxError propagates as 500
- Token format: `{ ruleId: string; orgId: string }` stored via `JSON.stringify`
- Existing error pattern uses string literal codes: `'NOT_FOUND'`, `'VALIDATION_FAILED'`

### MCP Server Handlers (`packages/mcp-server/src/tools/handlers.ts`)
- Path interpolation without validation: lines 15 (getRule), 29 (getExecution), 45 (updateRule), 50 (promoteRule), 59 (testRule), 63 (setRuleMode), 79 (deactivatePack), 100 (deleteRule token step), 109 (deleteRule confirm step)
- `listExecutions` (line 21) passes `args.ruleId` as query param (lower risk, but still should validate)
- `deactivatePack` (line 78) uses `packId` which is a slug, NOT a UUID
- `McpToolError` constructor: `(code: string, message: string, status: number, details?: Record<string, unknown>)`
- Tool descriptions say "The rule UUID" but provide no format example for LLMs

### MCP Client (`packages/mcp-server/src/client.ts`)
- `McpToolError.toMcpContent()` outputs structured JSON: `{ error, message, details, help }`
- `getHelpText()` switches on `this.code` for known error types
- API errors from backend are caught and re-thrown as `McpToolError` with the backend's `code`, `message`, and `details`
- `recoveryHint` from `AppException` is NOT automatically surfaced; only `details` passes through

### usePoll Hook (`apps/web/src/hooks/use-poll.ts`)
- Returns: `{ data, loading, error, refresh, setData, isStale, isWarning, isFetching, lastSuccessAt }`
- `isStale` becomes true after 3 consecutive errors
- `isFetching` is true during any active fetch (including re-fetches after filter changes)
- Current suggestions page destructures only: `{ data, setData, loading, refresh }`

### Suggestions Cards
- `full-suggestion-card.tsx:86`: Hardcoded `<Github>` icon for all sources
- `compact-suggestion-card.tsx:16-20`: `sourceIcons` map exists but all entries point to `Github`
- `SuggestionSource` type: `'github' | 'vercel' | 'supabase'` (from `@tinyops/shared`)
- DB schema: `source` field is `varchar('source', { length: 20 }).notNull()` -- always populated

### Integrations Service (`apps/api/src/modules/integrations/integrations.service.ts`)
- Line 304: `const { suggestions } = require('@tinyops/db')` inside method body
- Breaks ESM pattern, bypasses TypeScript type checking
- `SuggestionsService.markStaleByProvider` (line 402-414 of suggestions.service.ts) already exists and does the same thing
- Current circular dependency: `SuggestionsModule` imports `IntegrationsModule` (direct import)

### Billing Pagination (`apps/api/src/modules/billing/billing.service.ts`)
- Lines 1355-1373: `getBillingEvents()` uses `lt(billingEvents.id, cursor)` with `orderBy(desc(billingEvents.createdAt))`
- ID ordering and timestamp ordering can diverge under concurrent inserts
- Correct pattern exists in `team.service.ts:900-930` (cursor = last item's createdAt)

### Key Discoveries:
- `validate()` helper at `apps/api/src/common/validate.ts:5-27` returns typed data or throws `AppException` with field-level errors
- Rules DTOs at `apps/api/src/modules/rules/dto/rule-body.dto.ts` show exact Zod schema pattern to copy
- `SuggestionsModule` already imports `IntegrationsModule`; reverse import needs `forwardRef` on BOTH sides
- Redis error handling pattern: `ai-budget.service.ts` returns safe defaults on failure (fail-closed)
- `simple-throttle.guard.ts` shows Redis-with-fallback pattern
- Tailwind JIT does NOT support dynamic class concatenation (`'group-hover:' + variable`)

## What We're NOT Doing

- Rewriting suggestions from offset pagination to cursor pagination (tracked separately, would change API contract)
- Adding rate limiting to validateRule (scope guard is sufficient; rate limiting is a separate concern in #335)
- Changing MCP tool response formats or adding progress indicators
- Adding onboarding tooltips for suggestions source attribution
- Refactoring the entire MCP controller to use class-validator (we use Zod, matching rules controller)
- Adding "undo" to accept actions (accept creates a rule, which is a heavier operation; dismiss/snooze already have undo)
- Showing per-source suggestion counts in filter pills (API does not return per-source counts)

---

## Implementation Approach

Four sequential phases ordered by severity: security/correctness first, then architecture fixes, then UI/UX fixes, then UX polish/states. Each phase is independently testable and deployable.

---

## Phase 1: Security and Correctness Fixes

### Overview
Fix the immediate security gaps: missing scope guard on validateRule, unguarded JSON.parse, and unvalidated path parameters in MCP handlers. These are the highest-severity items that could cause crashes or abuse.

### Implementation:

#### 1. Add scope guard and Zod validation to validateRule endpoint
**File**: `apps/api/src/modules/mcp/mcp.controller.ts`
**Changes**: Add `@Req()` parameter, `requireScope` call, and body validation to `validateRule`

```typescript
// Before (lines 56-59):
@Post('rules/validate')
async validateRule(@Body() body: { yaml: string }) {
  return this.mcpService.validateRule(body.yaml);
}

// After:
@Post('rules/validate')
async validateRule(@Req() req: ApiKeyAuthenticatedRequest, @Body() body: unknown) {
  this.requireScope(req, 'write');
  const { yaml } = validate(ruleBodySchema, body);
  return this.mcpService.validateRule(yaml);
}
```

Add imports at the top of the file:
```typescript
import { validate } from '../../common/validate';
import { ruleBodySchema } from '../rules/dto/rule-body.dto';
```

Justification for write scope: validateRule is a write-precursor operation. It parses and evaluates YAML which is CPU-intensive. Without scope restriction, any read-only key can hammer the YAML parser.

#### 2. Add scope guard to testRule endpoint
**File**: `apps/api/src/modules/mcp/mcp.controller.ts`
**Changes**: Add `requireScope` call to `testRule`

```typescript
// Before (lines 61-63):
@Post('rules/:id/test')
async testRule(@Req() req: ApiKeyAuthenticatedRequest, @Param('id') id: string) {
  return this.mcpService.testRule(req.apiKey.orgId, id);
}

// After:
@Post('rules/:id/test')
async testRule(@Req() req: ApiKeyAuthenticatedRequest, @Param('id') id: string) {
  this.requireScope(req, 'write');
  return this.mcpService.testRule(req.apiKey.orgId, id);
}
```

Justification: testRule evaluates a rule against live data. This is a compute-heavy operation and semantically a write-precursor (you test before promoting). Read-only keys should not be able to trigger rule evaluation.

#### 3. Guard JSON.parse in executeDelete
**File**: `apps/api/src/modules/mcp/mcp.service.ts`
**Changes**: Wrap JSON.parse in try/catch, treat parse failure as expired/invalid token

```typescript
// Before (line 222):
const tokenData = JSON.parse(raw) as { ruleId: string; orgId: string };

// After (note: McpService uses module-level `logger` import, not this.log):
let tokenData: { ruleId: string; orgId: string };
try {
  tokenData = JSON.parse(raw);
} catch {
  logger.warn({ raw: raw.slice(0, 100) }, 'Corrupted delete token data in Redis');
  throw new AppException({
    code: 'VALIDATION_FAILED',
    message: 'Confirmation token has expired or is invalid. Request a new token by calling delete_rule without a confirmationToken.',
    status: HttpStatus.BAD_REQUEST,
    recoverable: true,
    details: { action: 'call delete_rule without confirmationToken to get a fresh token' },
  });
}
```

Uses `'VALIDATION_FAILED'` (matching the existing expired-token error pattern at line 213-219) rather than `'NOT_FOUND'`. The `details.action` field passes through to the MCP response via `McpToolError.toMcpContent()` since the backend error's `details` are forwarded.

#### 4. Add UUID and slug validation to MCP server handlers
**File**: `packages/mcp-server/src/tools/handlers.ts`
**Changes**: Add validator functions and apply before all path interpolations

```typescript
// Add at top of file, after imports:
import { McpToolError } from '../client.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,48}[a-z0-9]$/;

function requireUUID(value: unknown, paramName: string): string {
  const str = String(value ?? '');
  if (!UUID_RE.test(str)) {
    throw new McpToolError(
      'VALIDATION_FAILED',
      `${paramName} must be a valid UUID (format: xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx). Got: '${str.slice(0, 50)}'`,
      400,
      { paramName, expectedFormat: 'UUID v4', suggestedNextTool: paramName === 'executionId' ? 'list_executions' : 'list_rules' },
    );
  }
  return str;
}

function requireSlug(value: unknown, paramName: string): string {
  const str = String(value ?? '');
  if (!SLUG_RE.test(str)) {
    throw new McpToolError(
      'VALIDATION_FAILED',
      `${paramName} must be a valid slug (lowercase alphanumeric + hyphens, 2-50 chars). Got: '${str.slice(0, 50)}'`,
      400,
      { paramName, expectedFormat: 'slug' },
    );
  }
  return str;
}
```

Apply `requireUUID` to all ruleId/executionId usages:
- Line 15 (getRule): `const ruleId = requireUUID(args.ruleId, 'ruleId');`
- Line 21 (listExecutions query param): `if (args.ruleId) params.set('ruleId', requireUUID(args.ruleId, 'ruleId'));`
- Line 29 (getExecution): `const executionId = requireUUID(args.executionId, 'executionId');`
- Line 45 (updateRule): `const ruleId = requireUUID(args.ruleId, 'ruleId');`
- Line 50 (promoteRule): `const ruleId = requireUUID(args.ruleId, 'ruleId');`
- Line 59 (testRule): `const ruleId = requireUUID(args.ruleId, 'ruleId');`
- Line 63 (setRuleMode): `const ruleId = requireUUID(args.ruleId, 'ruleId');`
- Line 100 (deleteRule token step): `const ruleId = requireUUID(args.ruleId, 'ruleId');`
- Line 109 (deleteRule confirm step): uses same validated `ruleId` from line 100

Apply `requireSlug` to packId:
- Line 78 (deactivatePack): `const packId = requireSlug(args.packId, 'packId');`

#### 5. Add UUID format examples to MCP tool descriptions
**File**: `packages/mcp-server/src/tools/index.ts`
**Changes**: Update tool parameter descriptions to include format examples and next-action hints

```typescript
// For all ruleId parameters:
ruleId: { type: 'string', description: 'The rule UUID (e.g., a1b2c3d4-e5f6-7890-abcd-ef1234567890). Use list_rules to find valid IDs.' }

// For executionId parameters:
executionId: { type: 'string', description: 'The execution UUID (e.g., a1b2c3d4-e5f6-7890-abcd-ef1234567890). Use list_executions to find valid IDs.' }

// For packId:
packId: { type: 'string', description: 'The pack slug (e.g., pr-health, cost-guard, deploy-safety)' }
```

#### 6. Add `VALIDATION_FAILED` to McpToolError help text
**File**: `packages/mcp-server/src/client.ts`
**Changes**: Add case to `getHelpText()` for validation errors

```typescript
// In getHelpText() switch statement, add:
case 'VALIDATION_FAILED': return 'Check the parameter format. Use list_rules or list_executions to find valid IDs.';
```

### Tests (write alongside implementation):

#### Unit Tests:
- `apps/api/src/modules/mcp/mcp.controller.spec.ts`:
  - validateRule returns 403 when called with read-only scope
  - validateRule returns 400 when yaml is missing or empty
  - validateRule succeeds with write scope and valid yaml
  - testRule returns 403 when called with read-only scope
- `apps/api/src/modules/mcp/mcp.service.spec.ts`:
  - executeDelete throws VALIDATION_FAILED when Redis data is corrupted JSON
  - executeDelete throws VALIDATION_FAILED when Redis data is empty string
  - executeDelete succeeds when Redis data is valid JSON with matching ruleId/orgId
- `packages/mcp-server/src/tools/handlers.spec.ts`:
  - requireUUID rejects non-UUID strings with McpToolError code VALIDATION_FAILED
  - requireUUID rejects path traversal attempts (../../admin)
  - requireUUID accepts valid UUIDs (lowercase and uppercase)
  - requireUUID error includes suggestedNextTool in details
  - requireSlug rejects strings with path characters
  - requireSlug accepts valid pack slugs (pr-health, cost-guard)

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/api test` passes
- [ ] `pnpm --filter @tinyops/mcp-server build` succeeds
- [ ] `pnpm --filter @tinyops/api lint` passes
- [ ] TypeScript compilation succeeds: `pnpm --filter @tinyops/api build`

#### Manual Verification:
- [ ] Calling validateRule with a read-only API key returns 403
- [ ] Calling validateRule with a write API key and valid YAML succeeds
- [ ] Calling testRule with a read-only API key returns 403
- [ ] MCP delete with corrupted Redis token returns actionable error with `details.action`
- [ ] MCP get_rule with non-UUID string returns VALIDATION_FAILED with suggestedNextTool
- [ ] MCP deactivate_pack with path traversal string returns VALIDATION_FAILED

---

## Phase 2: Validation DTOs and Architecture Fixes

### Overview
Add proper Zod validation to all MCP controller body parameters (respecting the URL param vs body distinction), replace the `require()` antipattern with proper DI, and fix billing pagination ordering.

### Implementation:

#### 1. Create MCP validation DTOs
**File**: `apps/api/src/modules/mcp/dto/mcp-body.dto.ts` (new file)
**Changes**: Define Zod schemas for body-only parameters. URL params (`@Param('id')`) are validated separately.

```typescript
import { z } from 'zod';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// For URL param validation (used inline, not as body schema)
export const uuidParamSchema = z.string().regex(UUID_PATTERN, 'Must be a valid UUID');

// Body schema for setRuleMode (body only contains mode, ruleId is URL param)
export const mcpSetModeBodySchema = z.object({
  mode: z.enum(['disabled', 'shadow', 'live'], {
    errorMap: () => ({ message: 'mode must be one of: disabled, shadow, live' }),
  }),
});

// Body schema for deleteConfirm (ruleId is in body here, not URL param)
export const mcpDeleteConfirmBodySchema = z.object({
  ruleId: z.string({ required_error: 'ruleId is required' })
    .regex(UUID_PATTERN, 'ruleId must be a valid UUID'),
});

// Body schema for deleteRule (both ruleId and confirmationToken in body)
export const mcpDeleteRuleBodySchema = z.object({
  ruleId: z.string({ required_error: 'ruleId is required' })
    .regex(UUID_PATTERN, 'ruleId must be a valid UUID'),
  confirmationToken: z.string({ required_error: 'confirmationToken is required' })
    .min(1, 'confirmationToken cannot be empty'),
});
```

Note: `createRule` and `updateRule` both use `{ yaml: string }` in the body, which is already validated by `ruleBodySchema` from the rules module. `testRule` and `promoteRule` have NO body (ruleId comes from URL param).

#### 2. Apply validation to all MCP controller endpoints
**File**: `apps/api/src/modules/mcp/mcp.controller.ts`
**Changes**: Add Zod validation to bodies, add UUID validation to URL params

```typescript
// Add imports at top:
import { validate } from '../../common/validate';
import { ruleBodySchema } from '../rules/dto/rule-body.dto';
import {
  uuidParamSchema,
  mcpSetModeBodySchema,
  mcpDeleteConfirmBodySchema,
  mcpDeleteRuleBodySchema,
} from './dto/mcp-body.dto';

// Helper for URL param validation (add as private method):
private validateId(id: string): string {
  const result = uuidParamSchema.safeParse(id);
  if (!result.success) {
    throw new AppException({
      code: 'VALIDATION_FAILED',
      message: 'Invalid rule ID format. Must be a valid UUID.',
      status: HttpStatus.BAD_REQUEST,
      details: { fields: { id: 'Must be a valid UUID' } },
    });
  }
  return result.data;
}

// createRule (line 30) - body has yaml:
async createRule(@Req() req: ApiKeyAuthenticatedRequest, @Body() body: unknown) {
  this.requireScope(req, 'write');
  const { yaml } = validate(ruleBodySchema, body);
  return this.mcpService.createRule(req.apiKey.orgId, req.apiKey.id, yaml);
}

// updateRule (line 37) - URL param has id, body has yaml:
async updateRule(@Req() req: ApiKeyAuthenticatedRequest, @Param('id') id: string, @Body() body: unknown) {
  this.requireScope(req, 'write');
  const validId = this.validateId(id);
  const { yaml } = validate(ruleBodySchema, body);
  return this.mcpService.updateRule(req.apiKey.orgId, validId, yaml);
}

// promoteRule (line 44) - URL param has id, no body:
async promoteRule(@Req() req: ApiKeyAuthenticatedRequest, @Param('id') id: string) {
  this.requireScope(req, 'write');
  const validId = this.validateId(id);
  return this.mcpService.promoteRule(req.apiKey.orgId, validId);
}

// setRuleMode (line 51) - URL param has id, body has mode:
async setRuleMode(@Req() req: ApiKeyAuthenticatedRequest, @Param('id') id: string, @Body() body: unknown) {
  this.requireScope(req, 'write');
  const validId = this.validateId(id);
  const { mode } = validate(mcpSetModeBodySchema, body);
  return this.mcpService.setRuleMode(req.apiKey.orgId, validId, mode);
}

// testRule (line 62) - URL param has id, no body (scope guard added in Phase 1):
async testRule(@Req() req: ApiKeyAuthenticatedRequest, @Param('id') id: string) {
  this.requireScope(req, 'write');
  const validId = this.validateId(id);
  return this.mcpService.testRule(req.apiKey.orgId, validId);
}

// deleteConfirm (line 67) - body has ruleId:
async deleteConfirm(@Req() req: ApiKeyAuthenticatedRequest, @Body() body: unknown) {
  this.requireScope(req, 'write');
  const { ruleId } = validate(mcpDeleteConfirmBodySchema, body);
  return this.mcpService.generateDeleteToken(req.apiKey.orgId, ruleId);
}

// deleteRule (line 74) - body has ruleId + confirmationToken:
async deleteRule(@Req() req: ApiKeyAuthenticatedRequest, @Body() body: unknown) {
  this.requireScope(req, 'write');
  const { ruleId, confirmationToken } = validate(mcpDeleteRuleBodySchema, body);
  return this.mcpService.executeDelete(req.apiKey.orgId, ruleId, confirmationToken);
}
```

#### 3. Replace require() with proper DI injection
**File**: `apps/api/src/modules/integrations/integrations.service.ts`
**Changes**: Inject SuggestionsService via forwardRef and call markStaleByProvider

```typescript
// Add imports at top:
import { Inject, forwardRef } from '@nestjs/common';
import { SuggestionsService } from '../suggestions/suggestions.service';

// In constructor (add parameter):
constructor(
  // ... existing deps
  @Inject(forwardRef(() => SuggestionsService))
  private readonly suggestionsService: SuggestionsService,
) {}

// Replace markStaleSuggestions method (lines 303-311):
// Note: IntegrationsService uses module-level `log` (const log = logger.child({...})), not this.log
private markStaleSuggestions(orgId: string, provider: string): void {
  this.suggestionsService.markStaleByProvider(orgId, provider)
    .then(() => log.info({ orgId, provider }, 'Marked suggestions stale after disconnect'))
    .catch((err: unknown) => log.error({ err, orgId, provider }, 'Failed to mark suggestions stale'));
}
```

**File**: `apps/api/src/modules/integrations/integrations.module.ts`
**Changes**: Add forwardRef import of SuggestionsModule

```typescript
import { forwardRef } from '@nestjs/common';
import { SuggestionsModule } from '../suggestions/suggestions.module';

// Add to imports array:
imports: [
  // ... existing imports
  forwardRef(() => SuggestionsModule),
],
```

**File**: `apps/api/src/modules/suggestions/suggestions.module.ts`
**Changes**: Change direct IntegrationsModule import to forwardRef (BOTH sides must use forwardRef for circular dependency resolution)

```typescript
import { forwardRef } from '@nestjs/common';

// Change in imports array:
imports: [
  BullModule.registerQueue({ name: QUEUE_NAMES.SUGGESTIONS_SCAN }),
  forwardRef(() => IntegrationsModule),  // was: IntegrationsModule
],
```

#### 4. Fix billing cursor pagination ordering
**File**: `apps/api/src/modules/billing/billing.service.ts`
**Changes**: Align orderBy with cursor predicate (both use `id`)

```typescript
// Before (around line 1360):
.orderBy(desc(billingEvents.createdAt))

// After:
.orderBy(desc(billingEvents.id))
```

This ensures `lt(billingEvents.id, cursor)` correctly retrieves the next page in descending ID order. Since IDs are sequential integers (serial PK), descending ID order is equivalent to chronological order for single-source inserts and provides stable pagination boundaries regardless of timestamp collisions from concurrent inserts.

### Tests (write alongside implementation):

#### Unit Tests:
- `apps/api/src/modules/mcp/dto/mcp-body.dto.spec.ts`:
  - uuidParamSchema accepts valid UUIDs (lowercase and uppercase)
  - uuidParamSchema rejects non-UUID strings, empty strings, path traversal
  - mcpSetModeBodySchema accepts valid modes (disabled, shadow, live)
  - mcpSetModeBodySchema rejects invalid mode strings
  - mcpDeleteConfirmBodySchema accepts valid UUID ruleId
  - mcpDeleteConfirmBodySchema rejects missing or non-UUID ruleId
  - mcpDeleteRuleBodySchema accepts valid ruleId + non-empty token
  - mcpDeleteRuleBodySchema rejects empty confirmationToken
- `apps/api/src/modules/mcp/mcp.controller.spec.ts`:
  - createRule returns 400 when yaml is missing
  - updateRule returns 400 when URL param id is not a UUID
  - setRuleMode returns 400 when mode is invalid
  - deleteConfirm returns 400 when ruleId is not a UUID
  - deleteRule returns 400 when confirmationToken is empty
- `apps/api/src/modules/integrations/integrations.service.spec.ts`:
  - disconnect() calls suggestionsService.markStaleByProvider with correct args
  - disconnect() logs error if markStaleByProvider rejects

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/api test` passes
- [ ] `pnpm --filter @tinyops/api lint` passes (no `require()` in service file)
- [ ] `pnpm --filter @tinyops/api build` succeeds
- [ ] No circular dependency errors at NestJS bootstrap

#### Manual Verification:
- [ ] MCP createRule with missing yaml returns `{ code: 'VALIDATION_FAILED', details: { fields: { yaml: '...' } } }`
- [ ] MCP updateRule with invalid UUID in URL returns 400 with clear message
- [ ] MCP setRuleMode with invalid mode returns 400 with field-level error
- [ ] MCP deleteConfirm with non-UUID ruleId returns 400
- [ ] Billing events page still loads correctly after orderBy change
- [ ] Integration disconnect correctly marks suggestions as expired (check DB)
- [ ] Application starts without circular dependency errors

---

## Phase 3: UI/UX Fixes - Source Icons and Source Config

### Overview
Create a shared source configuration module, fix both suggestion card components to display correct provider icons, and add provider-colored filter pills with proper loading state.

### Implementation:

#### 1. Create shared source config module
**File**: `apps/web/src/components/suggestions/source-config.ts` (new file)
**Changes**: Define SOURCE_CONFIG with icons, colors, labels, and pre-built hover classes per provider

```typescript
import { Github, Triangle, Database, HelpCircle } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import type { SuggestionSource } from '@tinyops/shared';

export interface SourceConfig {
  icon: LucideIcon;
  label: string;
  tint: string;
  iconColor: string;
  dotColor: string;
  hoverGlowClass: string;
  activeBorderClass: string;
}

export const SOURCE_CONFIG: Record<SuggestionSource, SourceConfig> = {
  github: {
    icon: Github,
    label: 'GitHub',
    tint: 'bg-[#f0f6fc]/[0.06]',
    iconColor: 'text-[#e6edf3]',
    dotColor: 'bg-[#e6edf3]',
    hoverGlowClass: 'group-hover:shadow-[0_0_8px_-2px_rgba(230,237,243,0.3)]',
    activeBorderClass: 'border-[#e6edf3]/20',
  },
  vercel: {
    icon: Triangle,
    label: 'Vercel',
    tint: 'bg-white/[0.06]',
    iconColor: 'text-white',
    dotColor: 'bg-white',
    hoverGlowClass: 'group-hover:shadow-[0_0_8px_-2px_rgba(255,255,255,0.3)]',
    activeBorderClass: 'border-white/20',
  },
  supabase: {
    icon: Database,
    label: 'Supabase',
    tint: 'bg-[#3ECF8E]/[0.08]',
    iconColor: 'text-[#3ECF8E]',
    dotColor: 'bg-[#3ECF8E]',
    hoverGlowClass: 'group-hover:shadow-[0_0_8px_-2px_rgba(62,207,142,0.3)]',
    activeBorderClass: 'border-[#3ECF8E]/20',
  },
};

const UNKNOWN_SOURCE: SourceConfig = {
  icon: HelpCircle,
  label: 'Unknown',
  tint: 'bg-content-tertiary/[0.06]',
  iconColor: 'text-content-tertiary',
  dotColor: 'bg-content-tertiary',
  hoverGlowClass: 'group-hover:shadow-[0_0_8px_-2px_rgba(128,128,128,0.3)]',
  activeBorderClass: 'border-content-tertiary/20',
};

export function getSourceConfig(source: string | null | undefined): SourceConfig {
  if (!source) return UNKNOWN_SOURCE;
  return SOURCE_CONFIG[source as SuggestionSource] ?? UNKNOWN_SOURCE;
}
```

Key design decisions:
- Uses `HelpCircle` for unknown sources (not `Lightbulb`) to avoid collision with page-level empty state icon
- Pre-built `hoverGlowClass` strings (NOT dynamic concatenation) so Tailwind JIT can statically analyze them
- Explicit `dotColor` field instead of runtime `iconColor.replace('text-', 'bg-')` string manipulation
- `activeBorderClass` for filter pills active state
- `getSourceConfig` handles `null`/`undefined` gracefully (DB field is NOT NULL but defensive coding for edge cases)

#### 2. Fix full-suggestion-card.tsx
**File**: `apps/web/src/components/suggestions/full-suggestion-card.tsx`
**Changes**: Replace hardcoded Github icon with dynamic source lookup, add aria-hidden

```typescript
// Remove Github from lucide-react import (line 5) if no other usage
// Add imports:
import { getSourceConfig } from './source-config';
import { AlertTriangle } from 'lucide-react';

// Compute source config inside the component (before JSX return):
const sourceConfig = getSourceConfig(suggestion.source);
const SourceIcon = sourceConfig.icon;

// Replace the icon container (around line 86):
<div className={cn(
  'flex h-10 w-10 shrink-0 items-center justify-center rounded-lg',
  'border border-edge/50 transition-all duration-200',
  sourceConfig.tint,
  sourceConfig.hoverGlowClass,
)}>
  <SourceIcon className={cn('h-5 w-5', sourceConfig.iconColor)} aria-hidden="true" />
</div>

// In the metadata row, add source attribution with colored dot:
<span className={cn('h-1.5 w-1.5 rounded-full', sourceConfig.dotColor)} aria-hidden="true" />
<span className="text-xs text-content-tertiary">{sourceConfig.label}</span>
```

#### 3. Fix compact-suggestion-card.tsx
**File**: `apps/web/src/components/suggestions/compact-suggestion-card.tsx`
**Changes**: Replace sourceIcons map with shared source-config, keep existing h-8 w-8 container

```typescript
// Remove the local sourceIcons map (lines 16-20) and Github import
// Add import:
import { getSourceConfig } from './source-config';

// Replace usage (around lines 29-30):
const sourceConfig = getSourceConfig(suggestion.source);
const SourceIcon = sourceConfig.icon;

// In JSX - keep existing h-8 w-8 size (not h-6 w-6 which would be too cramped):
<div className={cn(
  'flex h-8 w-8 shrink-0 items-center justify-center rounded-md',
  sourceConfig.tint,
)}>
  <SourceIcon className={cn('h-4 w-4', sourceConfig.iconColor)} aria-hidden="true" />
</div>
```

#### 4. Add provider-colored filter pills with proper touch targets
**File**: `apps/web/src/app/(dashboard)/suggestions/page.tsx`
**Changes**: Enhance source filter buttons with icons, brand colors, and mobile-friendly sizing

```typescript
// Add imports:
import { getSourceConfig } from '@/components/suggestions/source-config';
import type { SuggestionSource } from '@tinyops/shared';

// Define filter options:
const sourceFilters: Array<{ key: SuggestionSource | undefined; label: string }> = [
  { key: undefined, label: 'All' },
  { key: 'github', label: 'GitHub' },
  { key: 'vercel', label: 'Vercel' },
  { key: 'supabase', label: 'Supabase' },
];

// JSX for filter pills (min-h-[44px] for touch targets on mobile):
<div className="flex flex-wrap items-center gap-2">
  {sourceFilters.map(({ key, label }) => {
    const config = key ? getSourceConfig(key) : null;
    const isActive = sourceFilter === key;
    const FilterIcon = config?.icon;
    return (
      <button
        key={label}
        onClick={() => setSourceFilter(key)}
        className={cn(
          'flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-medium transition-all min-h-[44px]',
          isActive
            ? config
              ? cn(config.tint, config.iconColor, 'border', config.activeBorderClass)
              : 'bg-accent/10 text-accent border border-accent/20'
            : 'text-content-tertiary hover:text-content-secondary hover:bg-surface-secondary border border-transparent',
        )}
      >
        {FilterIcon && <FilterIcon className="h-3.5 w-3.5" aria-hidden="true" />}
        {label}
      </button>
    );
  })}
</div>
```

#### 5. Add provider-specific empty state with honest messaging
**File**: `apps/web/src/app/(dashboard)/suggestions/page.tsx`
**Changes**: When filtered by source and no results, show neutral messaging (not claiming "healthy")

```typescript
// When data.data.length === 0 and sourceFilter is set:
{data && data.data.length === 0 && sourceFilter && (
  <div className="text-center py-12">
    {(() => {
      const config = getSourceConfig(sourceFilter);
      const EmptyIcon = config.icon;
      return (
        <>
          <div className={cn('h-12 w-12 rounded-xl mx-auto mb-3 flex items-center justify-center', config.tint)}>
            <EmptyIcon className={cn('h-6 w-6', config.iconColor)} aria-hidden="true" />
          </div>
          <p className="text-sm font-medium text-content-primary">
            No {config.label} suggestions right now
          </p>
          <p className="text-xs text-content-secondary mt-1">
            We surface issues here when detected during scans.
          </p>
        </>
      );
    })()}
  </div>
)}
```

Uses neutral "No X suggestions right now" rather than "Everything looks healthy" which makes claims the system cannot guarantee.

### Tests (write alongside implementation):

#### Unit Tests:
- `apps/web/src/components/suggestions/source-config.spec.ts`:
  - getSourceConfig returns correct config for 'github', 'vercel', 'supabase'
  - getSourceConfig returns HelpCircle fallback for unknown strings
  - getSourceConfig returns fallback for null/undefined
  - All configs have all required fields (icon, label, tint, iconColor, dotColor, hoverGlowClass, activeBorderClass)
  - All hoverGlowClass values start with 'group-hover:' (ensures Tailwind can parse them)

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/web build` succeeds (no TypeScript errors)
- [ ] `pnpm --filter @tinyops/web lint` passes
- [ ] Source config tests pass

#### Manual Verification:
- [ ] GitHub suggestions show GitHub icon with pale blue tint
- [ ] Vercel suggestions show Triangle icon with white tint
- [ ] Supabase suggestions show Database icon with green tint
- [ ] Filter pills show provider icons and brand colors when active
- [ ] Filter pills have adequate touch targets on mobile (44px min height)
- [ ] Empty state shows neutral "No X suggestions right now" message
- [ ] Compact cards show correct icons at h-8 w-8 size
- [ ] Source icon glow appears on card hover
- [ ] Colored dot next to source label is visible in full card

---

## Phase 4: Suggestions Fetch Race Condition, Error States, and Premium Polish

### Overview
Separate the `recentlyRemovedRef` cleanup from the fetch callback, add proper loading/error/stale states using all `usePoll` return values, add inline card error states with actionable recovery, and add premium hover treatments.

### Implementation:

#### 1. Destructure all usePoll return values and separate cleanup
**File**: `apps/web/src/app/(dashboard)/suggestions/page.tsx`
**Changes**: Use `error`, `isStale`, `isFetching` from usePoll; move cleanup to its own effect

```typescript
// Change usePoll destructuring (line 171):
// Before:
// const { data, setData, loading, refresh } = usePoll(fetchSuggestions, 60_000);
// After:
const { data, setData, loading, error, refresh, isStale, isFetching } = usePoll(fetchSuggestions, 60_000);

// Add removalVersion state for triggering re-filter after cleanup:
const [removalVersion, setRemovalVersion] = useState(0);

// Separate cleanup effect (runs independently of fetch):
useEffect(() => {
  const interval = setInterval(() => {
    const now = Date.now();
    let changed = false;
    for (const [id, ts] of recentlyRemovedRef.current) {
      if (now - ts > REMOVAL_GRACE_PERIOD) {
        recentlyRemovedRef.current.delete(id);
        changed = true;
      }
    }
    if (changed) setRemovalVersion(v => v + 1);
  }, REMOVAL_GRACE_PERIOD);
  return () => clearInterval(interval);
}, []);

// Simplify fetchSuggestions (remove cleanup from callback):
const fetchSuggestions = useCallback(async (): Promise<SuggestionListResponse> => {
  const result = await apiClient.getSuggestions({ page, pageSize: 20, source: sourceFilter, sort });

  const storedAccepted = getStoredAcceptedIds();
  if (recentlyRemovedRef.current.size > 0 || storedAccepted.size > 0) {
    const filtered = result.data.filter(
      (s: AISuggestion) => !recentlyRemovedRef.current.has(s.id) && !storedAccepted.has(s.id)
    );
    return {
      ...result,
      data: filtered,
      activeCount: result.activeCount - (result.data.length - filtered.length),
    };
  }
  return result;
}, [page, sourceFilter, sort]);
```

Note: `removalVersion` is intentionally NOT included in `fetchSuggestions` deps. Including it would create a new callback reference on every cleanup cycle, causing `usePoll` to restart its polling and re-fetch from the API every 8 seconds (wasteful). Instead, the filtering of removed IDs happens at render time — `recentlyRemovedRef.current` is read fresh on each call since it's a ref, not state. The cleanup interval only bumps `removalVersion` to force a re-render so the derived filtered list updates visually, without triggering a new API call.

To apply the cleanup-driven re-filter without re-fetching, derive the visible list in a `useMemo`:

```typescript
const visibleSuggestions = useMemo(() => {
  if (!data) return [];
  return data.data.filter(
    (s: AISuggestion) => !recentlyRemovedRef.current.has(s.id)
  );
  // eslint-disable-next-line react-hooks/exhaustive-deps
}, [data, removalVersion]);
```

This means `fetchSuggestions` handles the localStorage-accepted filtering (server response filtering), while `visibleSuggestions` handles the transient recently-removed filtering (client-side only, ref-based). The separation ensures cleanup never triggers network calls.

#### 2. Add loading state during filter transitions
**File**: `apps/web/src/app/(dashboard)/suggestions/page.tsx`
**Changes**: Show subtle opacity reduction on card list while fetching after filter change

```typescript
// Wrap the card list container with opacity transition:
<div className={cn(
  'space-y-3 transition-opacity duration-150',
  isFetching && data ? 'opacity-60 pointer-events-none' : 'opacity-100',
)}>
  {/* existing card rendering */}
</div>
```

This provides visual feedback during filter transitions without a jarring skeleton swap. Users see the old results dimmed, signaling "updating" without losing context.

#### 3. Add proper error states (initial load failure + stale data indicator)
**File**: `apps/web/src/app/(dashboard)/suggestions/page.tsx`
**Changes**: Separate initial error from stale-data warning

```typescript
// Import AlertTriangle:
import { AlertTriangle } from 'lucide-react';

// Initial load failure (error AND no data):
{error && !data && (
  <div className="rounded-xl border border-edge bg-surface-secondary/50 p-8 text-center">
    <div className="h-8 w-8 rounded-xl bg-status-warning-subtle flex items-center justify-center mx-auto mb-3">
      <AlertTriangle className="h-4 w-4 text-status-warning" aria-hidden="true" />
    </div>
    <p className="text-sm font-medium text-content-primary mb-1">
      Suggestions temporarily unavailable
    </p>
    <p className="text-xs text-content-secondary mb-4">
      We are having trouble loading your suggestions. Your rules continue working normally.
    </p>
    <button onClick={refresh} className="text-xs font-medium text-accent hover:underline">
      Try again
    </button>
  </div>
)}

// Stale data banner (data exists but backend has been failing):
{isStale && data && (
  <div className="flex items-center gap-2 rounded-lg border border-status-warning/20 bg-status-warning/5 px-3 py-2 mb-3">
    <AlertTriangle className="h-3.5 w-3.5 text-status-warning shrink-0" aria-hidden="true" />
    <p className="text-xs text-content-secondary flex-1">
      Showing cached data. Having trouble reaching the server.
    </p>
    <button onClick={refresh} className="text-xs font-medium text-accent hover:underline shrink-0">
      Retry
    </button>
  </div>
)}
```

#### 4. Add inline card error state with proper recovery actions
**File**: `apps/web/src/components/suggestions/full-suggestion-card.tsx`
**Changes**: When accept/dismiss/snooze fails, show inline error with appropriate recovery

```typescript
// Add imports:
import { useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { AlertTriangle } from 'lucide-react';

// Add state:
const [actionError, setActionError] = useState<{ message: string; type: 'validation' | 'limit' | 'generic' } | null>(null);

// Wrap action handlers with error catching:
const handleAccept = async () => {
  setActionError(null);
  try {
    await onAccept(suggestion.id);
  } catch (err) {
    setActionError(getActionError(err));
  }
};

// Helper function (define outside component):
function getActionError(err: unknown): { message: string; type: 'validation' | 'limit' | 'generic' } {
  if (err instanceof Error && err.message.includes('PLAN_LIMIT')) {
    return { message: 'You have reached your plan\'s rule limit.', type: 'limit' };
  }
  if (err instanceof Error && err.message.includes('VALIDATION')) {
    return { message: 'The auto-generated rule had a configuration issue.', type: 'validation' };
  }
  return { message: 'Something went wrong. Retrying usually fixes it.', type: 'generic' };
}

// In JSX, below the card content (wrapped in AnimatePresence for exit animation):
<AnimatePresence>
  {actionError && (
    <motion.div
      initial={{ opacity: 0, height: 0 }}
      animate={{ opacity: 1, height: 'auto' }}
      exit={{ opacity: 0, height: 0 }}
      transition={{ duration: 0.15 }}
      className="mt-3 rounded-lg border border-status-danger/20 bg-status-danger/5 px-3 py-2.5"
    >
      <div className="flex items-start gap-2">
        <AlertTriangle className="h-3.5 w-3.5 text-status-danger shrink-0 mt-0.5" aria-hidden="true" />
        <div className="min-w-0 flex-1">
          <p className="text-xs text-content-secondary">{actionError.message}</p>
          <div className="flex items-center gap-2 mt-2">
            {actionError.type === 'validation' ? (
              <button
                onClick={() => { setActionError(null); onCustomize?.(suggestion); }}
                className="text-xs font-medium text-accent hover:underline"
              >
                Customize manually
              </button>
            ) : actionError.type === 'limit' ? (
              <a href="/settings/billing" className="text-xs font-medium text-accent hover:underline">
                View plan
              </a>
            ) : (
              <button
                onClick={handleAccept}
                className="text-xs font-medium text-accent hover:underline"
              >
                Retry
              </button>
            )}
            <span className="text-xs text-content-tertiary">or</span>
            <button
              onClick={() => setActionError(null)}
              className="text-xs font-medium text-content-secondary hover:text-content-primary"
            >
              Dismiss
            </button>
          </div>
        </div>
      </div>
    </motion.div>
  )}
</AnimatePresence>
```

Key recovery paths by error type:
- **validation**: "Customize manually" button opens the customize sheet (real recovery, not retry of same failure)
- **limit**: "View plan" link goes to billing (user needs to upgrade or delete rules)
- **generic**: "Retry" button retries the action

Note: The `onCustomize` prop already exists on `FullSuggestionCardProps` (line 14) and is already passed by the parent page (line 759). No interface changes needed; just use the existing prop in the error recovery handler.

#### 5. Add premium card hover states
**File**: `apps/web/src/components/suggestions/full-suggestion-card.tsx`
**Changes**: Add subtle scale, border emphasis (no translateY to avoid layout conflicts with framer-motion)

```typescript
// Update the card container className:
className={cn(
  'group rounded-xl border border-edge p-4 transition-[border-color,box-shadow] duration-200',
  'hover:border-edge-strong/60',
  'hover:shadow-[0_2px_12px_-4px_rgb(0_0_0/0.3)]',
  // ... existing conditional classes
)}
```

Uses `transition-[border-color,box-shadow]` instead of `transition-all` to avoid conflicts with framer-motion layout animations. No `translate-y` or `scale` to prevent layout reflow issues with AnimatePresence.

### Tests (write alongside implementation):

#### Unit Tests:
- `getActionError` returns correct type for PLAN_LIMIT errors
- `getActionError` returns correct type for VALIDATION errors
- `getActionError` returns 'generic' for unknown errors

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/web build` succeeds
- [ ] `pnpm --filter @tinyops/web lint` passes
- [ ] No React warnings about state updates during render

#### Manual Verification:
- [ ] Rapidly switching source filters dims the card list (opacity transition)
- [ ] After 3+ consecutive API failures, stale data banner appears
- [ ] When API fails on initial load, full error state shows with "Try again"
- [ ] When accept fails with validation error, "Customize manually" button appears
- [ ] When accept fails with plan limit, "View plan" link appears
- [ ] When accept fails with generic error, "Retry" button appears
- [ ] Inline error animates in AND out (exit animation, not instant vanish)
- [ ] Card hover shows enhanced border and shadow
- [ ] Source icon glow on hover (from Phase 3 hoverGlowClass)
- [ ] Dismissed items stay dismissed during 8-second grace period
- [ ] No layout jitter when cards are added/removed (transition-[border-color,box-shadow] not transition-all)

---

## Testing Strategy

Tests are written alongside implementation in each phase (TDD approach):

- **Phase 1**: Unit tests for scope guard behavior, JSON.parse error handling, UUID/slug validation
- **Phase 2**: Unit tests for all Zod DTOs, URL param validation, integration test for DI injection
- **Phase 3**: Unit tests for source-config module (all sources + fallback)
- **Phase 4**: Unit tests for error message mapping

Use the `manage-tests` skill (planning mode) when specifying tests for each phase.

## Performance Considerations

- UUID/slug regex validation in handlers adds negligible overhead (single regex test per call)
- Zod validation adds ~1ms per request (acceptable for API endpoints)
- Separate cleanup interval (every 8s) is lightweight (iterates small Map, typically <10 entries)
- `removalVersion` only triggers a re-render for the `useMemo` filter (no new API call)
- Billing orderBy change uses indexed `id` column (already primary key, no new index needed)
- forwardRef DI injection has zero runtime overhead after initialization
- `transition-[border-color,box-shadow]` is more efficient than `transition-all` (fewer properties to track)
- Opacity transition during filter changes is GPU-composited (no layout reflow)

## Quality Rules Compliance (REQUIRED)

| Rule | Relevant? | How Satisfied |
|------|-----------|---------------|
| QR-001: No sequential loop updates | No | No loops with DB updates in this work |
| QR-002: All queries must have limits | Yes | Billing query already has `.limit(pageSize)` - unchanged |
| QR-003: No raw parseInt | No | No parseInt usage added |
| QR-004: JSONB typed access | No | No JSONB columns touched |
| QR-005: Rate limiting fails closed | No | Not adding rate limiting (scope guard instead) |
| QR-006: Dedup respects TTL | No | recentlyRemovedRef cleanup already uses TTL (8s) |
| QR-007: Token format validation | Yes | Delete token in Redis is validated via try/catch on JSON.parse; token format is hex string validated by regex in existing code |
| QR-008: Public endpoints have rate limiting | No | No public endpoints added or modified |
| QR-009: Fire-and-forget has error logging | Yes | markStaleSuggestions replacement uses `.catch(err => log.error(...))` - compliant |
| QR-010: Loops have timeouts | No | No polling loops added (cleanup interval uses setInterval with clearInterval on unmount) |
| QR-011: DB commit before fallible side-effects | No | No DB-then-side-effect patterns introduced |
| QR-012: No hardcoded enum strings | Yes | Using `z.enum(['disabled', 'shadow', 'live'])` in DTO matches existing controller pattern for these exact values |
| QR-013: Centralized config | No | No env vars accessed |

## ESLint Rules Compliance (REQUIRED)

| ESLint Rule | Maps To | Status |
|-------------|---------|--------|
| `tinyops/no-parseint-without-validation` | QR-003 | N/A - no parseInt usage |
| `tinyops/no-unbounded-query` | QR-002 | N/A - no new queries without limits |
| `tinyops/no-await-in-loop` | QR-001/QR-015 | N/A - no await-in-loop patterns |
| `tinyops/no-new-map-without-bounded` | QR-005/QR-010 | N/A - recentlyRemovedRef is existing; cleanup interval prevents unbounded growth |
| `no-restricted-syntax` (process.env) | QR-013 | N/A - no process.env access |
| `no-restricted-syntax` (empty catch) | QR-009 | Phase 1 JSON.parse catch logs warning (not empty) |

## Changelog

**Include entry:** Yes
**Reason:** Security fix (scope guard), reliability improvement (JSON.parse guard, UUID validation), and user-visible bug fix (wrong source icons)
**Category:** security
**Draft title:** "MCP security hardening and suggestions source attribution"
**Draft summary:** "Added input validation to MCP endpoints, fixed scope guard on rule validation, and corrected source icons on suggestion cards to show the actual provider (GitHub, Vercel, or Supabase)."

## Migration Notes

No database migrations required. All changes are code-level:
- New DTO file (additive)
- Module import changes (forwardRef on both sides for circular dependency)
- Frontend component changes (client-side only)
- orderBy change in billing query (behavior fix, no schema change)

## References

- Original ticket: GitHub issue #563
- Similar implementation: `apps/api/src/modules/rules/dto/rule-body.dto.ts` (Zod DTO pattern)
- Validation helper: `apps/api/src/common/validate.ts:5-27`
- Correct pagination: `apps/api/src/modules/team/team.service.ts:900-930`
- Source icons precedent: `apps/web/src/components/suggestions/compact-suggestion-card.tsx:16-20`
- MCP handlers: `packages/mcp-server/src/tools/handlers.ts`
- MCP client error format: `packages/mcp-server/src/client.ts:55-92`
- usePoll hook: `apps/web/src/hooks/use-poll.ts` (returns error, isStale, isFetching)
- DB schema: `packages/db/src/schema/suggestions.ts:42` (source is NOT NULL)
