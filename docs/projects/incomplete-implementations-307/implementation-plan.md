## AI Context Summary

- **Purpose**: Fix four incomplete implementations — Supabase phantom checks, export status conflation, notification validation gaps, and bulk policy N+1 queries
- **Use When**: Implementing issue #307 fixes across backend API, shared types, DB schema, and frontend components
- **Key Components**: supabase.provider.ts, export.processor.ts, export.service.ts, unsubscribe.controller.ts, policies.service.ts, condition-editor.tsx, export-card.tsx, notifications-tab.tsx, policies/page.tsx
- **Critical Dependencies**: Drizzle ORM, @tinyops/shared types, existing ProviderCheck status field, export state machine, Framer Motion animation system
- **Common Patterns**: Batch queries with inArray(), status enum expansion via shared constants, Zod validation, optimistic UI with undo, Framer Motion staggerChildren
- **Related Files**: docs/context/quality-rules.md (QR-001, QR-012, QR-014, QR-015), packages/db/src/schema/data-exports.ts

# Issue #307: Incomplete Implementations — Fix Plan

## Skills To Be Used

- **manage-tests**: Use when implementing test files for Phase 1-4 service changes

## Overview

Four independent gaps found during backend audit on 2026-05-05. Each is a case where code was built for the developer but fails at the user experience layer — silent failures, conflated states, missing validation, and N+1 performance degradation. All four fix independently with no shared dependencies.

## Current State Analysis

### Key Discoveries:

1. **Supabase provider** (`supabase.provider.ts:45-48`): The `checks` array only contains 2 live checks, but `fetchData()` has switch cases for 3 additional checks (`db.size`, `storage.usage`, `edge_functions.invocations`) that always throw. The `ProviderCheck` interface already has an optional `status?: 'live' | 'coming_soon' | 'deprecated'` field at `packages/shared/src/types/integration.ts:24`. The frontend condition-editor already filters by `(c.status ?? 'live') === 'live'` at line 95.

2. **Export processor** (`export.processor.ts:220`): `isCancelled()` checks `status === 'failed'`. `cancelExport()` in `export.service.ts:318` sets `status: 'failed', error: 'Cancelled by user'`. The error catch at line 188 skips notification only when `message !== 'Cancelled by user'` — a fragile string comparison. The schema uses `varchar(20)` for status with no DB-level constraint.

3. **Notification controller** (`unsubscribe.controller.ts:88-103`): `resubscribeToCategory` accepts any `category` string without validation. The `changeFrequency` endpoint at line 118 already validates `category in DEFAULT_PREFERENCES` — this same check is missing from the resubscribe endpoint. The `updatePreference` service method at `notifications.service.ts:265` has no frequency validation either.

4. **Policies bulk action** (`policies.service.ts:505-526`): Sequential `findById()` + action per policy. `activate()` and `deactivate()` are simple single-row updates (`set({ isActive: true/false })`). `delete()` is a single-row delete. All are trivially batchable with `inArray()`.

## What We're NOT Doing

- Implementing the Supabase Management API integration (deferred until API is stable)
- Adding a time-range slider for quiet hours (current `<select>` for hours is adequate)
- Building a cinematic progress overlay for bulk operations (the backend fix makes operations fast enough that progress is unnecessary)
- Adding `expired` handling to the export UI state (already works correctly)
- Changing the 50-policy bulk action limit (keeping existing Zod validation)
- Building a "Notify me" interest registration system for coming-soon checks (out of scope — tooltip uses neutral language without notification promise)
- Soft-delete for policies (architectural change beyond this fix scope)

## Implementation Approach

Four phases, one per gap, ordered by severity. Each phase is self-contained. Backend changes include schema updates where needed, followed by API logic, then frontend. A shared pre-step (Phase 0) creates the `EXPORT_STATUS` constant to satisfy QR-012.

---

## Phase 0: Shared Constants (QR-012 Compliance)

### Overview
Create shared status constants to eliminate hardcoded string literals across all phases.

### Implementation:

#### 0.1 Create EXPORT_STATUS constant
**File**: `packages/shared/src/constants/export.ts`
**Changes**: New file with export status enum:

```typescript
export const EXPORT_STATUS = {
  PENDING: 'pending',
  PROCESSING: 'processing',
  READY: 'ready',
  FAILED: 'failed',
  CANCELLED: 'cancelled',
  EXPIRED: 'expired',
} as const;

export type ExportStatus = (typeof EXPORT_STATUS)[keyof typeof EXPORT_STATUS];
```

#### 0.2 Export from shared package barrel
**File**: `packages/shared/src/index.ts`
**Changes**: Add `export * from './constants/export';`

All subsequent phases use `EXPORT_STATUS.CANCELLED` etc. instead of raw strings.

---

## Phase 1: Supabase Provider — Surface Coming Soon Checks (BLOCKER)

### Overview
Make the 3 unimplemented checks visible but non-selectable in the rule builder, with clear "Coming Soon" state. Reject rule creation that references them via a blocking `AppException`.

### Implementation:

#### 1.1 Add coming_soon checks to provider definition
**File**: `apps/api/src/modules/integrations/providers/supabase.provider.ts`
**Changes**: Add the 3 checks to the `checks` array with `status: 'coming_soon'`

```typescript
readonly checks: ProviderCheck[] = [
  { name: 'table.{name}.count', description: 'Row count of a table', returnType: 'number', status: 'live' },
  { name: 'auth.users_count', description: 'Total auth users', returnType: 'number', status: 'live' },
  { name: 'db.size', description: 'Database size in bytes', returnType: 'number', status: 'coming_soon' },
  { name: 'storage.usage', description: 'Storage bucket usage in bytes', returnType: 'number', status: 'coming_soon' },
  { name: 'edge_functions.invocations', description: 'Edge function invocation count', returnType: 'number', status: 'coming_soon' },
];
```

#### 1.2 Verify API endpoint returns all checks (no code change needed)
**File**: `apps/api/src/modules/integrations/integrations.controller.ts`
**Verification only**: The `getProviderChecks` endpoint at `integrations.service.ts:383-384` returns `this.getProvider(providerName).checks` — the full array without filtering. No change needed. The frontend handles grouping.

#### 1.3 Add backend validation to block coming_soon checks in rule creation
**File**: `apps/api/src/modules/policies/policies.service.ts` (in `validateConditionProviders`)
**Changes**: The function currently returns `string[]` and iterates over conditions to check provider connectivity. Keep the `string[]` return type unchanged. Expand the existing loop to also resolve individual checks and validate their status:

The existing `validateConditionProviders` at `policies.service.ts:396-420` uses `this.integrationsService.listByOrg(orgId)` to bulk-fetch all integrations, then loops conditions checking connectivity. Add check-status validation INTO the existing loop (after the connectivity check):

```typescript
async validateConditionProviders(orgId: string, conditionGroup: ConditionGroup): Promise<string[]> {
  const warnings: string[] = [];
  const checkedProviders = new Set<string>();

  // Existing: bulk-fetch all org integrations (1 DB query)
  const orgIntegrations = await this.integrationsService.listByOrg(orgId);

  for (const condition of conditionGroup.conditions) {
    const provider = condition.provider;

    // Existing connectivity check (deduplicated by provider)
    if (!checkedProviders.has(provider)) {
      checkedProviders.add(provider);
      const connected = orgIntegrations.some(i => i.provider === provider);
      if (!connected) {
        warnings.push(`Provider "${provider}" is not connected. Connect it in Settings → Integrations.`);
      }
    }

    // NEW: Check individual check availability (synchronous — reads provider's checks array)
    try {
      const providerChecks = this.integrationsService.getChecks(provider);
      const matchedCheck = providerChecks.find(c => c.name === condition.check);
      if (matchedCheck && matchedCheck.status && matchedCheck.status !== 'live') {
        warnings.push(`[BLOCKING] Check "${condition.check}" is not yet available for ${provider}. Choose a different check.`);
      }
    } catch {
      // Provider not registered in the provider map — skip check-level validation
      // (connectivity check above already flagged this provider as not connected)
    }
  }

  return warnings;
}
```

**Key details:**
- Uses existing `listByOrg()` (not a non-existent `findByProvider()`)
- `getChecks()` at `integrations.service.ts:383-384` is synchronous (reads `provider.checks` array directly) — adds no DB queries
- Wrapped in try/catch because `getChecks()` calls `getProvider()` which throws `AppException` for unregistered providers — gracefully skip instead of crashing

**Backend guard (defense-in-depth):** Additionally, in the `create()` and `update()` methods of `policies.service.ts`, call `validateConditionProviders()` and throw `AppException` if any `[BLOCKING]` warning exists. This ensures rules with unavailable checks CANNOT be created regardless of frontend behavior:

```typescript
// In policies.service.ts create() and update() methods, before DB insert/update:
const warnings = await this.validateConditionProviders(orgId, conditions);
const blocking = warnings.filter(w => w.startsWith('[BLOCKING]'));
if (blocking.length > 0) {
  throw new AppException({
    code: 'VALIDATION_FAILED',
    message: blocking[0].replace('[BLOCKING] ', ''),
    status: HttpStatus.BAD_REQUEST,
    recoverable: true,
  });
}
```

This prevents a deploy-ordering bug: if backend deploys before frontend, users are still blocked from creating broken rules.

**Frontend handling** (in the rule builder save logic — provides inline UX before server rejection):
```typescript
const hasBlocking = warnings.some(w => w.startsWith('[BLOCKING]'));
if (hasBlocking) {
  // Show inline error, prevent save attempt
}
```

This preserves the existing `string[]` API contract for the validate-conditions endpoint while adding a hard backend guard on create/update.

#### 1.4 Add catch for ProviderCheckUnavailableError in BOTH rule execution call sites
There are two distinct `fetchData` call sites that need handling:

**Call site 1: Rule execution** — `apps/api/src/modules/engine/executor.service.ts:96`
This call site wraps `fetchData` inside `executionGuardService.execute()`. The generic catch at line 181-191 marks the entire execution as `failure`. Add a specific catch INSIDE the execution callback to skip unavailable checks without failing the whole rule:

```typescript
try {
  result = await provider.fetchData(creds, check, context);
} catch (err) {
  if (err instanceof ProviderCheckUnavailableError) {
    log.warn({ check, provider: provider.name, ruleId }, 'Skipping unavailable check in rule evaluation');
    return { skipped: true, reason: 'Check not yet available' };
  }
  throw err;
}
```

**Call site 2: Policy enforcement** — `apps/api/src/modules/enforcement/enforcement.service.ts:97`
This already has a generic catch that sets `dataMap.set(key, null)` and pushes to `dataFetchErrors`. Enhance it to distinguish unavailable checks from genuine errors:

```typescript
} catch (err) {
  if (err instanceof ProviderCheckUnavailableError) {
    log.warn({ check, provider: provider.name }, 'Skipping unavailable check in policy evaluation');
    dataMap.set(key, { skipped: true });
    // Don't push to dataFetchErrors — this is expected, not an error
  } else {
    log.error({ err, check, provider: provider.name }, 'Failed to fetch check data');
    dataMap.set(key, null);
    dataFetchErrors.push({ check, error: err instanceof Error ? err.message : String(err) });
  }
}
```

This ensures that if a rule/policy somehow references a coming_soon check (e.g., created before this change was deployed), the evaluation skips it gracefully rather than counting it as a failure.

#### 1.5 Handle existing rules referencing coming_soon checks
**File**: `apps/api/src/modules/integrations/providers/supabase.provider.ts`
**Changes**: The switch cases at lines 45-48 throw a specific error type:

```typescript
case 'db.size':
case 'storage.usage':
case 'edge_functions.invocations':
  throw new ProviderCheckUnavailableError(check, 'supabase');
```

Create `ProviderCheckUnavailableError` class in `apps/api/src/modules/integrations/errors.ts`:

```typescript
export class ProviderCheckUnavailableError extends Error {
  constructor(public readonly check: string, public readonly provider: string) {
    super(`Check "${check}" is not yet available for ${provider}`);
    this.name = 'ProviderCheckUnavailableError';
  }
}
```

**Degradation path for existing rules**: Rules that reference these checks will:
1. Continue evaluating — the check is skipped (not failed)
2. The rule result excludes the skipped check from its condition evaluation
3. If ALL checks in a rule are skipped, the rule evaluation is skipped entirely (no pass/fail)
4. The rule's execution history shows "1 check skipped (not yet available)" in the detail view

#### 1.6 Update frontend condition editor with premium grouped checks
**File**: `apps/web/src/components/rule-builder/condition-editor.tsx`
**Changes**: Display coming-soon checks in a collapsible disclosure below live checks:

```typescript
const live = checks.filter(c => (c.status ?? 'live') === 'live');
const comingSoon = checks.filter(c => c.status === 'coming_soon');
```

**Visual treatment for coming-soon checks:**
- Render behind a collapsed disclosure: `"{comingSoon.length} more checks coming soon"` — collapsed by default
- When expanded, items use: `opacity-70 backdrop-blur-[1px]` with a gradient overlay
- Amber pill badge: `rounded-full bg-amber-500/10 text-amber-500 text-2xs px-2 py-0.5 font-medium` containing "Coming soon"
- Items use `aria-disabled="true"` and are not focusable in keyboard navigation
- No click handler (not `pointer-events-none` — use `aria-disabled` for accessibility)
- Tooltip on hover (rendered as a small panel, not browser title): "This check isn't available yet. We're working on it."
- Entry animation: use existing `staggerItem` variants so the section feels integrated

**Tooltip language**: Uses plain language without technical jargon. No promises about notifications. Just: "This check isn't available yet. We're working on it."

**Empty state when all checks are coming_soon**: If a provider has 0 live checks but N coming_soon checks:
```
"All {Provider} checks are in development. They'll be available in a future update."
[Coming soon checks shown below in muted state]
```

#### 1.7 Surface validation errors inline in rule builder
**File**: `apps/web/src/components/rule-builder/` (save handler)
**Changes**: When `validateConditions` returns warnings with `[BLOCKING]` prefix:

- Show inline error below the check selector (where description text appears)
- Use existing error pattern: `bg-danger/5 border border-danger/20` container with `text-xs text-danger` message
- Add subtle shake animation (2px, 300ms) on the check dropdown using `timing.micro`
- Prevent form submission until blocking warnings are resolved
- Do NOT use a toast — this is a contextual field-level error

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `supabase.provider.spec.ts`: Verify `checks` array contains all 5 checks with correct statuses
- `supabase.provider.spec.ts`: Verify `fetchData('db.size')` throws `ProviderCheckUnavailableError`
- `policies.service.spec.ts`: Verify `validateConditionProviders` returns `[BLOCKING]` warning for coming_soon checks
- `integrations.service.spec.ts`: Verify rule evaluation catches `ProviderCheckUnavailableError` and skips gracefully

#### Integration Tests:
- Rule creation API: POST with a condition using `db.size` → validate-conditions returns blocking warning
- Provider checks API: GET returns both live and coming_soon checks with status field
- Rule evaluation with coming_soon check: evaluation skips check, logs warning, rule continues

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/api test` passes
- [ ] TypeScript compiles without errors
- [ ] Provider checks endpoint returns 5 checks (2 live, 3 coming_soon)
- [ ] No existing test assertions on `validateConditionProviders` return type break

#### Manual Verification:
- [ ] Rule builder shows collapsed "N more checks coming soon" disclosure
- [ ] Expanding shows muted checks with amber badges and plain-language tooltip
- [ ] Attempting to save a rule with `db.size` shows inline error below the check field
- [ ] Existing rules with live checks continue working normally
- [ ] Provider with only coming_soon checks shows dedicated empty state

---

## Phase 2: Export Processor — Separate Cancelled from Failed (HIGH FRICTION)

### Overview
Add a distinct `'cancelled'` status to exports so cancellation and failure have different downstream behavior (notifications, UI display, rate limit exemption). Fix the race condition where processor can overwrite 'cancelled' with 'ready'.

### Implementation:

#### 2.1 Update DB schema — no migration needed (varchar)
**File**: `packages/db/src/schema/data-exports.ts`
**Changes**: The `status` column is `varchar(20)` — no enum constraint to alter. The unique index already only covers `'pending'` and `'processing'` so no change needed. Document that valid statuses are now defined by `EXPORT_STATUS` constant from Phase 0.

#### 2.2 Update cancelExport to use EXPORT_STATUS.CANCELLED
**File**: `apps/api/src/modules/export/export.service.ts`
**Changes**: Add `import { EXPORT_STATUS } from '@tinyops/shared'` at imports. Line 318 — change from `status: 'failed'` to `status: EXPORT_STATUS.CANCELLED`

```typescript
async cancelExport(orgId: string, exportId: string) {
  const db = getDb();
  const [updated] = await db
    .update(dataExports)
    .set({ status: EXPORT_STATUS.CANCELLED, error: 'Cancelled by user' })
    .where(
      and(
        eq(dataExports.id, exportId),
        eq(dataExports.orgId, orgId),
        inArray(dataExports.status, [EXPORT_STATUS.PENDING, EXPORT_STATUS.PROCESSING]),
      ),
    )
    .returning({ id: dataExports.id });
  // ...
}
```

#### 2.3 Update imports and isCancelled to check for CANCELLED status
**File**: `apps/api/src/modules/export/export.processor.ts`
**Changes**: 
- Add `ne` to the drizzle-orm import at line 24: `import { eq, and, desc, gte, sql, ne } from 'drizzle-orm'`
- Add `import { EXPORT_STATUS } from '@tinyops/shared'` 
- Line 220 — change status check:

```typescript
private async isCancelled(exportId: string): Promise<boolean> {
  const db = getDb();
  const [record] = await db
    .select({ status: dataExports.status })
    .from(dataExports)
    .where(eq(dataExports.id, exportId))
    .limit(1);
  return record?.status === EXPORT_STATUS.CANCELLED;
}
```

#### 2.4 Fix cancellation flow to avoid triggering markFailed
**File**: `apps/api/src/modules/export/export.processor.ts`
**Changes**: Currently when `isCancelled()` returns true (around line 83-87), the code throws `new Error('Cancelled by user')` which falls into the catch block and calls `markFailed()`. This would overwrite 'cancelled' back to 'failed'. Fix by using an early return instead of throw:

```typescript
// Inside the data collection loop, after isCancelled() check:
if (await this.isCancelled(exportId)) {
  log.info({ exportId }, 'Export cancelled by user');
  await archive.abort();
  return; // Exit process() cleanly — status is already 'cancelled'
}
```

This avoids entering the catch block entirely for cancellations.

#### 2.5 Add WHERE guard on mark-ready to prevent race condition
**File**: `apps/api/src/modules/export/export.processor.ts`
**Changes**: Around line 120, the final `set({ status: 'ready' })` has no WHERE clause on current status. If a user cancels AFTER data collection completes but BEFORE mark-ready executes, the processor would overwrite 'cancelled' with 'ready'. Add a guard:

```typescript
// Replace the unconditional status update:
const [marked] = await db
  .update(dataExports)
  .set({
    status: EXPORT_STATUS.READY,
    fileKey,
    fileSize,
    fileName,
    completedAt: new Date(),
    expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
    progress: 100,
  })
  .where(and(
    eq(dataExports.id, exportId),
    ne(dataExports.status, EXPORT_STATUS.CANCELLED), // Don't overwrite cancellation
  ))
  .returning({ id: dataExports.id });

// If the update affected 0 rows, the export was cancelled during finalization
if (!marked) {
  log.info({ exportId }, 'Export was cancelled during finalization — cleaning up file');
  await this.storage.deleteObject(fileKey);
  return;
}
```

#### 2.6 Add WHERE guard on markFailed
**File**: `apps/api/src/modules/export/export.processor.ts`
**Changes**: The `markFailed` method at line 223 does an unconditional update. Add a guard to not overwrite 'cancelled':

```typescript
private async markFailed(exportId: string, error: string) {
  const db = getDb();
  await db
    .update(dataExports)
    .set({ status: EXPORT_STATUS.FAILED, error: error.slice(0, 500) })
    .where(and(
      eq(dataExports.id, exportId),
      ne(dataExports.status, EXPORT_STATUS.CANCELLED), // Preserve user's cancellation
    ));
}
```

#### 2.7 Remove fragile string comparison in error handler
**File**: `apps/api/src/modules/export/export.processor.ts`
**Changes**: Line 188 — the `message !== 'Cancelled by user'` check is no longer needed. Since cancellations exit via `return` (Phase 2.4), the catch block only fires for genuine errors. Always send the failure notification:

```typescript
if (requester) {
  const [user] = await db.select({ email: users.email }).from(users).where(eq(users.id, requester.userId)).limit(1);
  await this.notificationsService.notify({ ... });
}
```

#### 2.8 Update rate limit to exclude cancelled exports
**File**: `apps/api/src/modules/export/export.service.ts`
**Changes**: In `getRateLimitInfo()` (around line 254), add cancelled to exclusion list:

```typescript
not(inArray(dataExports.status, [EXPORT_STATUS.FAILED, EXPORT_STATUS.EXPIRED, EXPORT_STATUS.CANCELLED])),
```

#### 2.9 Backfill historical cancelled exports in frontend
**File**: `apps/web/src/components/settings/export-history.tsx`
**Changes**: Handle the legacy case where old cancellations show `status='failed'` with `error='Cancelled by user'`. Add a display-level normalization:

```typescript
function getDisplayStatus(item: { status: string; error?: string | null }) {
  // Legacy backfill: old cancellations stored as 'failed' with specific error text
  if (item.status === 'failed' && item.error === 'Cancelled by user') return 'cancelled';
  return item.status;
}
```

Use `getDisplayStatus(item)` instead of raw `item.status` when rendering badges.

#### 2.10 Update frontend export-card with distinct cancelled state and transitions
**File**: `apps/web/src/components/settings/export-card.tsx`
**Changes**: Add `'cancelled'` to the state type:

```typescript
type ExportCardState =
  | { status: 'loading' }
  | { status: 'idle' }
  | { status: 'selecting' }
  | { status: 'submitting' }
  | { status: 'processing'; exportId: string; progress: number; currentStep: string | null; startedAt: number }
  | { status: 'ready'; exportId: string; fileName: string; fileSize: number; expiresAt: string }
  | { status: 'rate-limited'; nextAvailableAt: string }
  | { status: 'cancelled'; previousIncludes?: string[] }
  | { status: 'failed'; error: string; exportId: string };
```

**Transition from processing to cancelled:**
1. Progress bar animates to 0% width (200ms, ease-out)
2. Processing content exits with `presets.fadeIn` exit animation (opacity: 0, y: -4)
3. Cancelled content enters with `presets.fadeIn` — no artificial intermediate dwell (the 200ms progress drain IS the transition feedback; adding a "Cancelling..." text creates a dead-zone stutter on fast API responses)

**UI for cancelled state:**
- Neutral styling: `text-content-secondary`, `bg-surface-secondary` badge
- Icon: `X` (lucide) with `text-content-tertiary`
- Message: "Export cancelled. This doesn't count against your daily limit."
- CTA: "Request New Export" button — pre-fills the export selection with `previousIncludes` so the user doesn't re-select from scratch

**UI for failed state (enhanced to danger severity):**
- Danger styling: `text-danger`, `border-danger/20`, `bg-danger/[0.02]`
- Icon: `AlertTriangle` with `text-danger`
- Message: "Export failed: {sanitized error reason}"
- Dual CTAs: "Try Again" + "Contact Support" (links to `mailto:support@tinyops.cc?subject=Export Failed (ID: ${exportId})&body=My export failed with error: ${error}`)
- `role="alert"` on the container for screen reader announcement

**Rate limit visibility in idle state:**
- Show remaining quota: "X exports remaining today" below the main CTA when in `idle` state
- Use `text-content-tertiary text-xs` — informational, not prominent
- Fetch from existing `getRateLimitInfo()` endpoint

#### 2.11 Update export-history status badge
**File**: `apps/web/src/components/settings/export-history.tsx`
**Changes**: Add 'cancelled' to `getStatusBadge()` with the display normalization:

```typescript
function getStatusBadge(status: string, expiresAt?: string) {
  if (status === 'cancelled') return { label: 'Cancelled', className: 'text-content-tertiary bg-surface-tertiary' };
  if (status === 'failed') return { label: 'Failed', className: 'text-danger bg-danger/10' };
  if (status === 'ready') {
    // existing expiration check...
  }
  // ...
}
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `export.service.spec.ts`: `cancelExport()` sets status to 'cancelled', not 'failed'
- `export.processor.spec.ts`: `isCancelled()` returns true for 'cancelled', false for 'failed'
- `export.processor.spec.ts`: Cancellation during processing returns cleanly (no markFailed called)
- `export.processor.spec.ts`: `markFailed()` does NOT overwrite 'cancelled' status
- `export.processor.spec.ts`: mark-ready does NOT overwrite 'cancelled' status (race guard)
- `export.service.spec.ts`: `getRateLimitInfo()` excludes cancelled exports from count

#### Integration Tests:
- Cancel flow: request export → cancel → verify status='cancelled' in DB → verify no failure notification queued
- Failure flow: request export → simulate error → verify status='failed' → verify failure notification sent
- Race condition: cancel export after data collection → verify status stays 'cancelled', file is cleaned up
- Rate limit: cancel an export → request new one → should succeed (not rate-limited)

### Success Criteria:

#### Automated Verification:
- [ ] All export tests pass
- [ ] TypeScript compiles
- [ ] No references to `message !== 'Cancelled by user'` remain
- [ ] All status string references use `EXPORT_STATUS` constant

#### Manual Verification:
- [ ] Cancel an export → progress bar drains, then neutral "Cancelled" state appears
- [ ] Cancel preserves previous selection → "Request New Export" pre-fills same options
- [ ] Force an export failure → danger-colored state with error message and support link
- [ ] After cancellation, can immediately request a new export (not rate-limited)
- [ ] Export history shows distinct badges for cancelled vs failed (including old legacy exports)
- [ ] Rate limit quota visible in idle state ("X exports remaining today")

---

## Phase 3: Notification Frequency Validation (HIGH FRICTION)

### Overview
Add missing input validation to `resubscribeToCategory` and defense-in-depth validation in `updatePreference` service method. Upgrade frontend frequency selector to an accessible segmented control.

### Implementation:

#### 3.1 Add category validation to ALL category-accepting endpoints
**File**: `apps/api/src/modules/notifications/unsubscribe.controller.ts`
**Changes**: Add validation to BOTH `unsubscribeFromCategory` (line 47) AND `resubscribeToCategory` (line 88) for consistency. The `changeFrequency` endpoint at line 118 already has this check.

**In `unsubscribeFromCategory` (line 47)** — add before the mandatory check at line 53:
```typescript
if (!(category in DEFAULT_PREFERENCES)) {
  throw new AppException({
    code: 'VALIDATION_FAILED',
    message: `Unknown notification category: ${category}`,
    status: HttpStatus.BAD_REQUEST,
    recoverable: false,
  });
}
```

**In `resubscribeToCategory` (line 88)** — add the same validation plus mandatory handling:

```typescript
@Post(':token/category/:category/enable')
@HttpCode(200)
async resubscribeToCategory(
  @Param('token') token: string,
  @Param('category') category: string,
) {
  if (!(category in DEFAULT_PREFERENCES)) {
    throw new AppException({
      code: 'VALIDATION_FAILED',
      message: `Unknown notification category: ${category}`,
      status: HttpStatus.BAD_REQUEST,
      recoverable: false,
    });
  }

  // Mandatory categories are always enabled — return success idempotently
  if (MANDATORY_CATEGORIES.includes(category)) {
    return { success: true, note: 'This category is mandatory and always enabled' };
  }

  const resolved = await this.resolveToken(token);
  await this.notificationsService.updatePreference(
    resolved.userId,
    resolved.orgId,
    category,
    { emailEnabled: true },
    { source: NOTIFICATION_UPDATE_SOURCES.UNSUBSCRIBE_TOKEN, actorId: resolved.userId },
  );
  return { success: true };
}
```

#### 3.2 Add defense-in-depth validation in updatePreference service
**File**: `apps/api/src/modules/notifications/notifications.service.ts`
**Changes**: At the top of `updatePreference()` (around line 265):

```typescript
async updatePreference(
  userId: string,
  orgId: string,
  category: string,
  updates: { emailEnabled?: boolean; emailFrequency?: string },
  options?: { source?: NotificationUpdateSource; actorId?: string | null },
): Promise<void> {
  // Defense-in-depth: validate category
  if (!(category in DEFAULT_PREFERENCES)) {
    throw new AppException({
      code: 'VALIDATION_FAILED',
      message: `Invalid notification category: ${category}`,
      status: HttpStatus.BAD_REQUEST,
      recoverable: false,
    });
  }

  // Defense-in-depth: validate frequency if provided
  const VALID_FREQUENCIES = ['immediate', 'daily_digest'] as const;
  if (updates.emailFrequency && !VALID_FREQUENCIES.includes(updates.emailFrequency as typeof VALID_FREQUENCIES[number])) {
    throw new AppException({
      code: 'VALIDATION_FAILED',
      message: `Invalid email frequency: ${updates.emailFrequency}`,
      status: HttpStatus.BAD_REQUEST,
      recoverable: false,
    });
  }

  // ... existing logic (mandatory check, upsert, audit log)
}
```

#### 3.3 Frontend: Replace `<select>` with accessible SegmentedControl
**File**: `apps/web/src/components/settings/notifications-tab.tsx`
**Changes**: Replace the frequency `<select>` with a proper segmented control using Framer Motion sliding indicator and full keyboard accessibility:

```tsx
function FrequencyControl({ value, onChange, disabled, categoryId }: {
  value: string;
  onChange: (v: string) => void;
  disabled: boolean;
  categoryId: string;
}) {
  const groupRef = useRef<HTMLDivElement>(null);

  const handleKeyDown = (e: React.KeyboardEvent) => {
    const options = FREQUENCY_OPTIONS.map(o => o.value);
    const currentIdx = options.indexOf(value);
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
      e.preventDefault();
      const next = options[(currentIdx + 1) % options.length];
      onChange(next);
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
      e.preventDefault();
      const prev = options[(currentIdx - 1 + options.length) % options.length];
      onChange(prev);
    }
  };

  return (
    <div
      ref={groupRef}
      role="radiogroup"
      aria-labelledby={`freq-label-${categoryId}`}
      className="relative inline-flex rounded-lg bg-surface-secondary p-0.5"
      onKeyDown={handleKeyDown}
    >
      {/* Sliding background indicator */}
      <motion.div
        layoutId={`freq-indicator-${categoryId}`}
        className="absolute inset-y-0.5 rounded-md bg-accent shadow-sm"
        style={{ width: `${100 / FREQUENCY_OPTIONS.length}%`, left: `${(FREQUENCY_OPTIONS.findIndex(o => o.value === value) / FREQUENCY_OPTIONS.length) * 100}%` }}
        transition={{ type: 'spring', stiffness: 400, damping: 30 }}
      />
      {FREQUENCY_OPTIONS.map(opt => (
        <button
          key={opt.value}
          role="radio"
          aria-checked={value === opt.value}
          tabIndex={value === opt.value ? 0 : -1}
          onClick={() => onChange(opt.value)}
          disabled={disabled}
          className={cn(
            'relative z-10 px-3 py-1.5 text-xs font-medium rounded-md transition-colors duration-150',
            'min-h-[44px] min-w-[44px]', // Touch target minimum
            value === opt.value
              ? 'text-white'
              : 'text-content-secondary hover:text-content-primary',
            disabled && 'opacity-50 cursor-not-allowed',
          )}
        >
          {opt.label}
        </button>
      ))}
    </div>
  );
}
```

**Key accessibility features:**
- Arrow key navigation (Left/Right cycle through options)
- Roving tabindex (only active segment is in tab order)
- `aria-labelledby` connects to category label
- 44px minimum touch targets
- `prefers-reduced-motion`: The `motion.div` sliding indicator respects this via Framer Motion's built-in reduced motion support

**FREQUENCY_OPTIONS declaration** (existing at `notifications-tab.tsx:37`):
```typescript
const FREQUENCY_OPTIONS = [
  { value: 'immediate', label: 'Immediate' },
  { value: 'daily_digest', label: 'Daily Digest' },
  { value: 'off', label: 'Off' },
] as const;
```

**Data flow for "Off" segment**: Selecting "Off" does NOT send `emailFrequency: 'off'` to the API. The existing `updatePreference` handler (line 194-197) already maps this:
```typescript
if (updates.emailFrequency === 'off') {
  effectiveUpdates.emailEnabled = false;
  effectiveUpdates.emailFrequency = 'immediate'; // Reset to default, API never sees 'off'
} else if (updates.emailFrequency) {
  effectiveUpdates.emailEnabled = true;
}
```
This existing mapping is preserved — no change needed to the data flow.

**Confirmation for security-critical categories:**
When a user selects "Off" for categories in `QUIET_HOURS_EXEMPT_CATEGORIES` (security, billing, etc.), show a brief confirmation inline:

```tsx
// After clicking "Off" on a security-adjacent category:
if (opt.value === 'off' && QUIET_HOURS_EXEMPT_CATEGORIES.includes(categoryId)) {
  // Show inline confirmation below the control:
  // "Turn off {category} notifications? You won't be alerted about unauthorized access."
  // Require second click on "Confirm" to proceed
  // Clicking away or selecting a different segment cancels
}
```

**Save feedback per-category:**
- On save-in-progress (>300ms): Show a subtle pulse animation on the active segment
- On save success: Brief green checkmark icon fades in adjacent to the control (200ms), fades out after 1.5s
- On save failure: Segment selection reverts to previous value with a red flash, error toast appears

#### 3.4 Frequency description help text
**File**: `apps/web/src/components/settings/notifications-tab.tsx`
**Changes**: Add a small help tooltip next to the frequency control explaining what each option means:

- "Immediate": Sent as soon as the event occurs
- "Daily digest": Bundled into one email, sent daily at 9 AM UTC
- "Off": No email notifications for this category (in-app still active)

Render as an info icon (lucide `Info`) with a hover tooltip panel.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `unsubscribe.controller.spec.ts`: `resubscribeToCategory` with invalid category returns 400
- `unsubscribe.controller.spec.ts`: `resubscribeToCategory` with mandatory category returns success idempotently
- `notifications.service.spec.ts`: `updatePreference` with invalid frequency throws validation error
- `notifications.service.spec.ts`: `updatePreference` with invalid category throws validation error

#### Integration Tests:
- POST `/:token/category/INVALID_CATEGORY/enable` → 400 response
- POST `/:token/category/security/enable` → 200 (valid category)
- POST `/:token/category/billing/enable` → 200 with note about mandatory
- Verify DB is not corrupted after invalid input attempt

### Success Criteria:

#### Automated Verification:
- [ ] Notification service tests pass
- [ ] Controller tests pass for invalid/valid/mandatory categories
- [ ] TypeScript compiles

#### Manual Verification:
- [ ] Frequency selector renders as segmented control with sliding indicator animation
- [ ] Arrow keys cycle between options within a category
- [ ] Tab moves to next category's control (not next segment within same category)
- [ ] Mandatory categories show disabled state with lock icon
- [ ] Selecting "Off" on security categories shows confirmation
- [ ] Save success shows brief checkmark, save failure reverts segment
- [ ] Invalid API calls return clear 400 errors (not silent corruption)
- [ ] Help tooltip explains each frequency option in plain language

---

## Phase 4: Bulk Policy Action — Batch Queries (HIGH FRICTION at Scale)

### Overview
Replace the sequential N+1 loop with batched DB operations. For activate/deactivate: single batch UPDATE. For delete: single batch DELETE. Validate org ownership in one query. Use Framer Motion for visual feedback instead of setTimeout hacks.

### Implementation:

#### 4.1 Add batch methods to policies service
**File**: `apps/api/src/modules/policies/policies.service.ts`
**Changes**: Replace the `bulkAction` method (lines 505-526):

```typescript
async bulkAction(
  orgId: string,
  policyIds: string[],
  action: 'activate' | 'deactivate' | 'delete',
): Promise<{ succeeded: number; failed: number; errors?: Array<{ policyId: string; error: string }> }> {
  const db = getDb();

  // Single query: validate all policies belong to this org
  const validPolicies = await db
    .select({ id: policies.id, isActive: policies.isActive })
    .from(policies)
    .where(and(
      inArray(policies.id, policyIds),
      eq(policies.orgId, orgId),
    ));

  const validIdSet = new Set(validPolicies.map(p => p.id));
  const invalidIds = policyIds.filter(id => !validIdSet.has(id));

  const errors: Array<{ policyId: string; error: string }> = invalidIds.map(id => ({
    policyId: id,
    error: 'Policy not found or access denied',
  }));

  const validIds = Array.from(validIdSet);

  if (validIds.length === 0) {
    return { succeeded: 0, failed: errors.length, ...(errors.length > 0 ? { errors } : {}) };
  }

  // Single batch operation based on action
  if (action === 'activate') {
    await db
      .update(policies)
      .set({ isActive: true, updatedAt: new Date() })
      .where(inArray(policies.id, validIds));
  } else if (action === 'deactivate') {
    await db
      .update(policies)
      .set({ isActive: false, updatedAt: new Date() })
      .where(inArray(policies.id, validIds));
  } else {
    await db
      .delete(policies)
      .where(inArray(policies.id, validIds));
  }

  return {
    succeeded: validIds.length,
    failed: errors.length,
    ...(errors.length > 0 ? { errors } : {}),
  };
}
```

#### 4.2 Frontend: Framer Motion visual cascade (not setTimeout)
**File**: `apps/web/src/app/(dashboard)/policies/page.tsx`
**Changes**: Replace the proposed setTimeout approach with Framer Motion's built-in stagger system. The optimistic update is a single instant state change; the visual cascade is purely in the animation layer:

**Note**: This function handles ONLY activate/deactivate. The existing `handleBulkDelete` (line 469-519) remains as a SEPARATE function for delete operations — it already uses the bulk API endpoint and has its own confirmation modal flow. The backend batch fix benefits both handlers automatically.

```typescript
async function handleBulkAction(action: 'activate' | 'deactivate') {
  const ids = Array.from(selectedIds);
  const newIsActive = action === 'activate';
  const previousStates = new Map(
    policies.filter(p => ids.includes(p.id)).map(p => [p.id, p.isActive])
  );

  // Single instant optimistic update
  setPolicies(prev => prev.map(p =>
    ids.includes(p.id) ? { ...p, isActive: newIsActive } : p
  ));

  // Don't clear selection yet — keep as visual anchor during API call
  setBulkActionInFlight(true);

  try {
    const result = await apiClient.bulkPolicyAction(ids, action);

    if (result.failed > 0 && result.errors) {
      // Revert ONLY failed items (not a full refresh)
      const failedIds = new Set(result.errors.map(e => e.policyId));
      setPolicies(prev => prev.map(p =>
        failedIds.has(p.id) ? { ...p, isActive: previousStates.get(p.id) ?? p.isActive } : p
      ));
      // Keep failed items selected, mark with error state
      setSelectedIds(failedIds);
      setFailedPolicyIds(failedIds);
      toast.error(`${result.failed} policies could not be ${action}d`, {
        action: { label: 'Retry Failed', onClick: () => handleBulkAction(action) },
        duration: 8000,
      });
    } else {
      setSelectedIds(new Set());
      // Undo is only available for reversible actions (activate/deactivate)
      // Delete is permanent — no undo offered (modal confirmation is the safety gate)
      if (action === 'activate' || action === 'deactivate') {
        toast.success(`${result.succeeded} policies ${action}d`, {
          action: {
            label: 'Undo',
            onClick: async () => {
              // Direct API call for undo (don't re-enter handleBulkAction)
              const inverseAction = action === 'activate' ? 'deactivate' : 'activate';
              await apiClient.bulkPolicyAction(ids, inverseAction);
              fetchPolicies();
            },
          },
          duration: 10000, // 10s undo window — toast component shows shrinking progress bar
        });
      } else {
        toast.success(`${result.succeeded} policies deleted`);
      }
    }
  } catch {
    // Total failure: revert all optimistic updates
    setPolicies(prev => prev.map(p =>
      ids.includes(p.id) ? { ...p, isActive: previousStates.get(p.id) ?? p.isActive } : p
    ));
    setSelectedIds(new Set(ids)); // Re-select so user can retry
    toast.error(`Failed to ${action} policies`);
  } finally {
    setBulkActionInFlight(false);
  }
}
```

**Key changes from original plan:**
- No `setTimeout` — single state update, animation handles the visual cascade
- Selection stays until API confirms success (visual anchor)
- Undo calls API directly, doesn't re-enter `handleBulkAction` (no stale closure)
- Partial failure reverts ONLY failed items (no full page refresh flashing)
- Failed items remain selected with visual error indicator
- 10-second undo window (up from 5s)

#### 4.3 Framer Motion stagger on policy rows
**File**: `apps/web/src/app/(dashboard)/policies/page.tsx`
**Changes**: Use `layout` prop and `staggerChildren` on the policy list for smooth visual transitions:

```tsx
<motion.div layout transition={{ staggerChildren: 0.04 }}>
  {policies.map((policy, index) => (
    <motion.div
      key={policy.id}
      layout
      animate={{
        opacity: failedPolicyIds.has(policy.id) ? 0.6 : 1,
        scale: failedPolicyIds.has(policy.id) ? 0.98 : 1,
      }}
      transition={{ type: 'spring', stiffness: 400, damping: 30 }}
      style={{
        transitionDelay: `${index * 40}ms`, // CSS cascade for status badge color change
      }}
    >
      <PolicyRow
        policy={policy}
        isSelected={selectedIds.has(policy.id)}
        hasFailed={failedPolicyIds.has(policy.id)}
        ...
      />
    </motion.div>
  ))}
</motion.div>
```

**Reduced motion support:**
```typescript
const prefersReducedMotion = useReducedMotion();
// If reduced motion: skip stagger delays, instant state change
const staggerDelay = prefersReducedMotion ? 0 : 0.04;
```

#### 4.4 Bulk action toolbar loading state
**File**: `apps/web/src/app/(dashboard)/policies/page.tsx`
**Changes**: While `bulkActionInFlight` is true:
- Action buttons show `Loader2` spinner icon replacing the action icon
- Buttons are disabled
- Selection count shows "Processing..." text
- If API takes >500ms, a subtle progress shimmer appears on the toolbar

#### 4.5 Failed policy visual indicator
**File**: `apps/web/src/app/(dashboard)/policies/page.tsx`
**Changes**: When `failedPolicyIds` contains items, those policy rows show:
- A small red dot (using the existing dot pattern from status indicators)
- Slightly reduced opacity (0.6)
- Tooltip: "Action failed — {error reason}"
- Clear the `failedPolicyIds` set when user deselects or takes another action

#### 4.6 Delete remains without undo (documented asymmetry)
Delete is permanent and destructive — the existing confirmation modal with type-to-confirm is the safety mechanism. The activate/deactivate undo is possible because the inverse operation exists. Delete has no inverse. The Delete button in the toolbar already uses distinct destructive styling (`text-red-500 hover:bg-red-500/10`) which signals permanence. No change needed.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `policies.service.spec.ts`: `bulkAction('activate', [...ids])` executes exactly 2 DB queries (SELECT + UPDATE)
- `policies.service.spec.ts`: Invalid IDs (wrong org) are reported in errors array with Set-based lookup
- `policies.service.spec.ts`: Mixed valid/invalid IDs — valid ones succeed, invalid ones reported
- `policies.service.spec.ts`: Empty valid set after filtering returns `{ succeeded: 0, failed: N }`

#### Integration Tests:
- Bulk activate 50 policies → all activated in <500ms (not 10s+)
- Bulk delete with one invalid ID → valid ones deleted, invalid reported
- Bulk action with 0 valid IDs → returns `{ succeeded: 0, failed: N }`

### Success Criteria:

#### Automated Verification:
- [ ] Policies service tests pass
- [ ] TypeScript compiles
- [ ] No sequential `findById` calls remain in `bulkAction`
- [ ] `useReducedMotion()` used for animation conditional

#### Manual Verification:
- [ ] Select 20+ policies → activate → smooth visual cascade via Framer Motion
- [ ] Bulk operations complete in <1 second (previously 5-10s for 50 policies)
- [ ] Partial failure: failed rows revert + show red dot, remain selected, "Retry Failed" toast
- [ ] Undo calls API directly (no recursive handleBulkAction), refreshes list on success
- [ ] 10-second undo window — toast shows shrinking progress bar (built into sonner's `duration` prop via the existing toast component)
- [ ] Toolbar shows loading state during API call (spinner on buttons, disabled)
- [ ] With `prefers-reduced-motion`: no cascade delay, instant state changes

---

## Testing Strategy

Tests are written alongside each phase (TDD approach). Each phase has its own unit and integration tests covering:
- Happy path (valid inputs)
- Error path (invalid inputs, partial failures)
- Edge cases (empty arrays, all-invalid, concurrent operations, race conditions)
- Accessibility (keyboard navigation, screen reader announcements)

Use the `manage-tests` skill when implementing test files.

## Performance Considerations

| Operation | Before | After |
|-----------|--------|-------|
| Bulk action (50 policies) | ~100 DB queries, 5-10s | 2 DB queries, <200ms |
| Rule validation with coming_soon check | Silent runtime failure | Blocked at creation time, skipped gracefully at runtime |
| Export cancel → re-request | Sometimes rate-limited (counted as failure) | Never rate-limited |
| Export cancel race window | Status overwritten to 'ready' | WHERE guard prevents overwrite |

## Quality Rules Compliance (REQUIRED)

| Rule | Relevant? | How Satisfied |
|------|-----------|---------------|
| QR-001: No sequential loop updates | **Yes** | Phase 4 replaces the `for` loop with batch `inArray()` operations |
| QR-002: All queries must have limits | Yes | Phase 4 validation query bounded by 50-item Zod max on `policyIds` |
| QR-003: No raw parseInt | No | No integer parsing in these changes |
| QR-004: JSONB typed access | No | No JSONB changes |
| QR-005: Rate limiting fail closed | No | No rate limit logic changes (export rate limit only excludes cancelled) |
| QR-009: Fire-and-forget error logging | No | No fire-and-forget patterns introduced |
| QR-012: No hardcoded string literals | **Yes** | Phase 0 creates `EXPORT_STATUS` constant in `@tinyops/shared`; all phases use it |
| QR-014: Never conflate distinct states | **Yes** | Phase 2 explicitly separates `'cancelled'` from `'failed'` with race guards |
| QR-015: Bulk-load before loop | **Yes** | Phase 4 batch-fetches all policies before operating |

## Migration Notes

- **No Drizzle migration needed for Phase 2**: The `status` column is `varchar(20)`, not a Postgres enum. Adding 'cancelled' as a value requires no schema change.
- **No migration needed for Phase 1**: The `ProviderCheck` type already has the `status` field.
- **No migration needed for Phase 3**: Validation is added at the application layer, not DB constraints. A DB CHECK constraint was considered but rejected because the frontend uses `'off'` as a UI-only value that maps to `emailEnabled: false` — the DB never stores 'off', so the existing approach is correct.
- **No migration needed for Phase 4**: The batch query uses existing schema/indexes.
- **Historical data**: Phase 2.9 handles legacy cancelled exports (stored as `status='failed', error='Cancelled by user'`) at the display layer — no data backfill migration needed.

## References

- Original issue: GitHub #307
- Quality rules: `docs/context/quality-rules.md` (QR-001, QR-012, QR-014, QR-015)
- Audit baseline: `docs/context/audit-baseline.md` (tracked as open)
- Supabase provider: `apps/api/src/modules/integrations/providers/supabase.provider.ts`
- Export processor: `apps/api/src/modules/export/export.processor.ts:213-220`
- Export service cancel: `apps/api/src/modules/export/export.service.ts:314-338`
- Notification controller: `apps/api/src/modules/notifications/unsubscribe.controller.ts:88-137`
- Policies bulk action: `apps/api/src/modules/policies/policies.service.ts:505-526`
- ProviderCheck type: `packages/shared/src/types/integration.ts:20-25`
- Condition editor: `apps/web/src/components/rule-builder/condition-editor.tsx:82-104`
- Export card: `apps/web/src/components/settings/export-card.tsx:28-36`
- Notifications tab: `apps/web/src/components/settings/notifications-tab.tsx:37-41`
- Policies page: `apps/web/src/app/(dashboard)/policies/page.tsx:424-510`
