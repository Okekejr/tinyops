## AI Context Summary

- **Purpose**: Fix all cross-module consistency issues and dead code identified in issue #370 — hardcoded enums, missing decorators, error class misuse, JSONB type gaps, dead code removal, and prevention mechanisms
- **Use When**: Implementing issue #370 fixes across the API, shared package, and DB schema
- **Key Components**: Shared constants (ENFORCEMENT_LEVELS, EXECUTION_STATUS, APPROVAL_STATUS, WEBHOOK_DELIVERY_STATUS, NOTIFICATION_CATEGORIES), @Audit/@Roles decorators, AppException guards, JSONB .$type<>() annotations, dead code removal, architectural tests
- **Critical Dependencies**: @tinyops/shared constants, AppException class, Drizzle schema types, NestJS decorator system, BullMQ cron pattern
- **Common Patterns**: Constant objects with `as const`, .$type<T>() on jsonb columns, @Audit/@Roles on every mutating endpoint, AppException for all error throws
- **Related Files**: docs/context/quality-rules.md (QR-004, QR-012), docs/context/audit-baseline.md (#370)

# Cross-Module Consistency & Dead Code — Implementation Plan (Issue #370)

## Skills To Be Used

- **manage-tests**: Use in Phase 8 for architectural test specs

## Overview

Fix all cross-module inconsistencies and dead code identified in issue #370. This covers 8 categories: missing security/audit decorators, hardcoded enum strings, missing shared constants, error class misuse, JSONB type annotations, validation gaps, dead code removal, and prevention mechanisms. Nothing is deferred — all items ship in a single PR.

**Already fixed** (confirmed in commits #344 and #367 — skip these):
- `retryEvaluation` @Roles — fixed in #367
- `promote` @Audit — fixed in #367
- Provider validation on integration endpoints — fixed in #367
- PrHealthSlackService and action.service dead code — removed in #344

## Current State Analysis

### Key Discoveries

**Decorators:**
- `endFreezeWindowEarly` (schedules.controller.ts:157) — has `@Roles('owner', 'admin')` but missing `@Audit`
- `duplicate` (policies.controller.ts:234) — has `@Audit` but missing `@Roles('owner', 'admin')`

**Shared Constants That Already Exist:**
- `RULE_MODES` — `{ DISABLED: 'disabled', SHADOW: 'shadow', LIVE: 'live' }` in `packages/shared/src/constants/rule-modes.ts`
- `EXPORT_STATUS` — `{ PENDING, PROCESSING, READY, FAILED, CANCELLED, EXPIRED }` in `packages/shared/src/constants/export.ts`
- `EnforcementLevel` type — `'advisory' | 'warn' | 'block'` in `packages/shared/src/types/policy.ts`
- `enforcementLevelEnum` — Zod enum in `packages/shared/src/validation/policy-schema.ts`
- `ExecutionStatus` type — `'running' | 'success' | 'failure' | 'skipped' | 'timeout'` in `packages/shared/src/types/execution.ts`
- `ExecutionMode` type — `'live' | 'shadow'` in `packages/shared/src/types/execution.ts`
- `RuleMode` type — `'disabled' | 'shadow' | 'live'` in `packages/shared/src/types/rule.ts`

**Shared Constants That Need Creating:**
- `ENFORCEMENT_LEVELS` — runtime constant for `'advisory' | 'warn' | 'block'`
- `EXECUTION_STATUS` — runtime constant for `'running' | 'success' | 'failure' | 'skipped' | 'timeout'`
- `EXECUTION_MODES` — runtime constant for `'live' | 'shadow'`
- `APPROVAL_STATUS` — runtime constant for all approval statuses
- `WEBHOOK_DELIVERY_STATUS` — runtime constant for `'accepted' | 'rate_limited' | 'throttled_degraded'`
- `DELETION_STATUS` — runtime constant for `'active' | 'pending_deletion'`
- `NOTIFICATION_CATEGORIES` — 14 categories currently only in API-local `notifications/constants.ts`

**AppException:**
- Defined in `apps/api/src/common/app-exception.ts`
- Constructor: `{ code, message, status, details?, recoverable?, recoveryHint?, recoveryUrl? }`
- Two guards use NestJS `ForbiddenException` instead

**Cron Pattern:**
- Uses BullMQ + `OnModuleInit` with `@InjectQueue`
- Examples: `deletion-purge.scheduler.ts`, `invitation-reminder.scheduler.ts`

## What We're NOT Doing

- Refactoring module architecture or file organization
- Adding new API endpoints or changing behavior (except session cleanup cron)
- Modifying database migrations (JSONB type annotations are TypeScript-only)
- Fixing issues tracked in other GitHub issues (#289, #298, #301, etc.)
- Changing the values of any status/mode — only replacing literals with constant references
- Adding user-facing notifications (e.g., "freeze window ended early" push notification — this is a feature request, not a consistency fix; file separately if desired)
- Making knip a CI blocker on first pass (establish baseline first)

## Implementation Approach

Ordered by blast radius (smallest/safest first → largest last):

1. Security decorators (1 @Roles + 3 @Audit additions, zero risk)
2. Create shared constants (new files, no existing code touched)
3. Replace hardcoded strings with constants (find-and-replace, type-safe)
4. Fix error class usage (2 guards + 2 services)
5. Add JSONB type annotations (schema-only, no runtime effect)
6. Fix validation duplication (auth controller)
7. Remove dead code + wire session cleanup
8. Add prevention mechanisms (architectural test, lint rule)

---

## Phase 1: Security & Audit Decorators

### Overview
Add missing `@Audit` and `@Roles` decorators to controller endpoints. Highest-priority — these are governance gaps in a governance product.

**Canonical decorator order**: `@Route` → `@Roles` → `@Audit` → method. This matches the existing codebase convention (e.g., `delete`, `promote` in policies.controller.ts).

### Implementation

#### 1. endFreezeWindowEarly — Already has service-level audit
**File**: `apps/api/src/modules/schedules/freeze-window.service.ts`
**Status**: The service already writes an audit entry at line 145-153 via `this.auditWriter.write({ action: 'freeze.ended_early', resourceType: 'freeze' })`. Adding a `@Audit` decorator to the controller would create **duplicate audit entries** with inconsistent action names.

**Resolution**: Do NOT add `@Audit` to the controller. The endpoint already has audit coverage via the service layer. The issue's claim that this endpoint "missing @Audit" is incorrect — it has manual audit, just not decorator-based. The existing pattern (`freeze.ended_early`) matches the `AuditAction` type and renders correctly in the frontend `AuditEventRow` component.

**No changes needed** — this item is already addressed.

**Note for Phase 8**: The service uses `void this.auditWriter.write(...)` (fire-and-forget). Per QR-009, this should have a `.catch()` with error-level logging. This is out of scope for #370 (it's a pre-existing pattern across multiple services) but the Phase 8 architectural test's exception set should document that `endFreezeWindowEarly` has service-level audit via this fire-and-forget pattern.

#### 2. Add @Roles to duplicate (SECURITY FIX — highest priority)
**File**: `apps/api/src/modules/policies/policies.controller.ts`
**Change**: Add `@Roles('owner', 'admin')` before the `@Post(':id/duplicate')` decorator at line 234.

This is an **authorization bypass** — any `member`-role user can currently duplicate policies without admin privileges. For a governance product, policy management must be access-controlled.

```typescript
@Post(':id/duplicate')
@Roles('owner', 'admin')
@Audit({ action: 'policy.duplicated', resourceType: 'policy' })
async duplicate(
```

#### 3. Additional POST endpoints missing @Audit in policies.controller.ts
**File**: `apps/api/src/modules/policies/policies.controller.ts`
**Context**: The validation review found additional POST endpoints with `@Roles` but missing `@Audit`. Add `@Audit` to these:

| ~Line | Method | Audit Action |
|-------|--------|------|
| 282 | `pauseAll` | `@Audit({ action: 'policy.paused_all', resourceType: 'policy' })` |
| 289 | `resumeAll` | `@Audit({ action: 'policy.resumed_all', resourceType: 'policy' })` |
| 296 | `retryEvaluation` | `@Audit({ action: 'policy.evaluation_retried', resourceType: 'policy' })` |
| 302 | `retryPolicyEvaluation` | `@Audit({ action: 'policy.evaluation_retried', resourceType: 'policy' })` |

**Note**: `retryEvaluation` already has `@Roles` (fixed in #367) but still missing `@Audit`. The Phase 8 architectural test will catch any remaining gaps.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- Verify `endFreezeWindowEarly` has service-level audit coverage (already present)
- Verify `duplicate` has `@Roles` metadata via reflection
- Verify `pauseAll`, `resumeAll`, `retryEvaluation` have `@Audit` metadata

### Success Criteria:

#### Automated Verification:
- [ ] TypeScript compiles without errors
- [ ] Existing tests pass (no behavioral change)

#### Manual Verification:
- [ ] Calling `endFreezeWindowEarly` creates an audit log entry
- [ ] Calling `duplicate` as a `member` role returns 403

---

## Phase 2: Create Shared Constants

### Overview
Create new constant files in `packages/shared/src/constants/` for values that are currently scattered as raw strings. Follow the `RULE_MODES` pattern exactly.

### Implementation

#### 1. Enforcement Levels Constant
**File**: `packages/shared/src/constants/enforcement-levels.ts` (new)

```typescript
import type { EnforcementLevel } from '../types/policy';

export const ENFORCEMENT_LEVELS = {
  ADVISORY: 'advisory',
  WARN: 'warn',
  BLOCK: 'block',
} as const satisfies Record<string, EnforcementLevel>;
```

**Note**: Uses `as const satisfies Record<string, EnforcementLevel>` instead of `Record<Uppercase<EnforcementLevel>, EnforcementLevel>`. The `satisfies` pattern ensures each value is a valid `EnforcementLevel` while preserving literal types for autocomplete. The `Record<Uppercase<...>>` pattern (used in `RULE_MODES`) doesn't enforce that `ADVISORY` maps specifically to `'advisory'` — but `satisfies` + `as const` provides the same practical safety with better inference.

#### 2. Execution Status Constant
**File**: `packages/shared/src/constants/execution-status.ts` (new)

```typescript
import type { ExecutionStatus, ExecutionMode } from '../types/execution';

export const EXECUTION_STATUS = {
  RUNNING: 'running',
  SUCCESS: 'success',
  FAILURE: 'failure',
  SKIPPED: 'skipped',
  TIMEOUT: 'timeout',
} as const satisfies Record<string, ExecutionStatus>;

export const EXECUTION_MODES = {
  LIVE: 'live',
  SHADOW: 'shadow',
} as const satisfies Record<string, ExecutionMode>;
```

**Note**: Uses `as const satisfies Record<string, T>` pattern (same as `ENFORCEMENT_LEVELS`) for consistency. `ExecutionMode` is imported from `../types/execution` (not re-declared) to avoid duplicate type conflicts.

#### 3. Approval Status Constant
**File**: `packages/shared/src/constants/approval-status.ts` (new)

Search the codebase for all approval status values used, then define:

```typescript
export const APPROVAL_STATUS = {
  PENDING: 'pending',
  APPROVED: 'approved',
  DENIED: 'denied',
  EXPIRED: 'expired',
  CANCELLED: 'cancelled',
  APPROVED_EXECUTION_FAILED: 'approved_execution_failed',
  RETRYING: 'retrying',
  SUPERSEDED: 'superseded',
} as const;

export type ApprovalStatus = (typeof APPROVAL_STATUS)[keyof typeof APPROVAL_STATUS];
```

#### 4. Webhook Delivery Status Constant
**File**: `packages/shared/src/constants/webhook-delivery-status.ts` (new)

```typescript
export const WEBHOOK_DELIVERY_STATUS = {
  ACCEPTED: 'accepted',
  RATE_LIMITED: 'rate_limited',
  THROTTLED_DEGRADED: 'throttled_degraded',
  FAILED: 'failed',
  PENDING: 'pending',
} as const;

export type WebhookDeliveryStatus = (typeof WEBHOOK_DELIVERY_STATUS)[keyof typeof WEBHOOK_DELIVERY_STATUS];
```

#### 5. Deletion Status Constant
**File**: `packages/shared/src/constants/deletion-status.ts` (new)

```typescript
export const DELETION_STATUS = {
  ACTIVE: 'active',
  PENDING_DELETION: 'pending_deletion',
} as const;

export type DeletionStatus = (typeof DELETION_STATUS)[keyof typeof DELETION_STATUS];
```

#### 6. Notification Categories Constant
**File**: `packages/shared/src/constants/notification-categories.ts` (new)

Issue #370 explicitly calls out: "Notification categories — 13 categories defined only in API-local constants.ts, not shared." Move the category type and labels to the shared package:

```typescript
export const NOTIFICATION_CATEGORIES = {
  SECURITY: 'security',
  BILLING: 'billing',
  APPROVALS: 'approvals',
  PR_HEALTH: 'pr_health',
  RULE_ALERTS: 'rule_alerts',
  COST_GUARD: 'cost_guard',
  DEPLOY_SAFETY: 'deploy_safety',
  INTEGRATION_ISSUES: 'integration_issues',
  POLICY_VIOLATIONS: 'policy_violations',
  DATA_AVAILABILITY: 'data_availability',
  TEAM_UPDATES: 'team_updates',
  SYSTEM_ALERTS: 'system_alerts',
  OWNERSHIP_TRANSFER: 'ownership_transfer',
  PRODUCT_UPDATES: 'product_updates',
} as const;

export type NotificationCategory = (typeof NOTIFICATION_CATEGORIES)[keyof typeof NOTIFICATION_CATEGORIES];

export const CATEGORY_LABELS: Record<NotificationCategory, string> = {
  security: 'Security alerts',
  billing: 'Payment issues',
  approvals: 'Approval requests',
  pr_health: 'PR Health',
  rule_alerts: 'Rule Alerts',
  cost_guard: 'Cost Guard',
  deploy_safety: 'Deploy Safety',
  integration_issues: 'Integration Issues',
  policy_violations: 'Policy Violations',
  data_availability: 'Data Availability',
  team_updates: 'Team Updates',
  system_alerts: 'System Alerts',
  ownership_transfer: 'Ownership Transfer',
  product_updates: 'Product Updates',
};
```

Then update `apps/api/src/modules/notifications/constants.ts` to import from shared:
```typescript
import { NOTIFICATION_CATEGORIES, CATEGORY_LABELS, type NotificationCategory } from '@tinyops/shared';

// Re-export for backwards compatibility within this module
export { NOTIFICATION_CATEGORIES, CATEGORY_LABELS, type NotificationCategory };

// Keep API-local concerns here (not shared with frontend):
export const DIGEST_CATEGORIES: NotificationCategory[] = ['pr_health', 'rule_alerts', 'policy_violations', 'integration_issues', 'team_updates'];
export const MANDATORY_CATEGORIES: NotificationCategory[] = ['billing', 'ownership_transfer'];
export const QUIET_HOURS_EXEMPT_CATEGORIES: NotificationCategory[] = ['billing', 'security', 'rule_alerts', 'system_alerts', 'ownership_transfer', 'policy_violations'];
// DEFAULT_PREFERENCES stays local (API concern)
```

#### 7. Export Index
**File**: `packages/shared/src/constants/index.ts`
**Change**: Add exports for all new constant files.

```typescript
export { ENFORCEMENT_LEVELS } from './enforcement-levels';
export { EXECUTION_STATUS, EXECUTION_MODES } from './execution-status';
export { APPROVAL_STATUS, type ApprovalStatus } from './approval-status';
export { WEBHOOK_DELIVERY_STATUS, type WebhookDeliveryStatus } from './webhook-delivery-status';
export { DELETION_STATUS, type DeletionStatus } from './deletion-status';
export { NOTIFICATION_CATEGORIES, CATEGORY_LABELS, type NotificationCategory } from './notification-categories';
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- Each constant object has the expected keys and values
- Type inference works correctly (e.g., `ENFORCEMENT_LEVELS.ADVISORY` satisfies `EnforcementLevel`)

### Success Criteria:

#### Automated Verification:
- [ ] TypeScript compiles without errors
- [ ] New constants are importable from `@tinyops/shared`
- [ ] Existing tests still pass (no behavioral change)

#### Manual Verification:
- [ ] None needed — pure type-level change

---

## Phase 3: Replace Hardcoded Enum Strings

### Overview
Replace all raw string literals with their corresponding shared constants. This is the largest phase by file count but mechanically simple — find literal, replace with constant import.

### Implementation

**Note on line numbers**: Lines are approximate references from the time of research. Use the function/context name to locate the exact position during implementation, as active development may shift lines.

#### 1. rules/rules.service.ts
**File**: `apps/api/src/modules/rules/rules.service.ts`
**Changes**: Replace all raw `'disabled'`, `'shadow'`, `'live'` with `RULE_MODES.DISABLED`, `RULE_MODES.SHADOW`, `RULE_MODES.LIVE`. The import already exists.

| ~Line | Function | Before | After |
|-------|----------|--------|-------|
| 42 | `auditBrokenRules()` | `ne(rules.mode, 'disabled')` | `ne(rules.mode, RULE_MODES.DISABLED)` |
| 94 | `create()` | `mode: 'shadow' as const` | `mode: RULE_MODES.SHADOW` |
| 267 | `update()` | `existing.mode !== 'disabled'` | `existing.mode !== RULE_MODES.DISABLED` |
| 354 | `toggle()` | `existing.mode === 'disabled' ? 'live' : 'disabled'` | `existing.mode === RULE_MODES.DISABLED ? RULE_MODES.LIVE : RULE_MODES.DISABLED` |
| 365 | `setMode()` | `mode !== 'disabled'` | `mode !== RULE_MODES.DISABLED` |
| 382 | `setMode()` | `mode === 'disabled'` | `mode === RULE_MODES.DISABLED` |
| 435 | `getHealthCounts()` | `row.mode === 'disabled'` | `row.mode === RULE_MODES.DISABLED` |
| 677 | `buildRuleInsertValues()` | `mode: 'shadow' as const` | `mode: RULE_MODES.SHADOW` |

#### 2. policies/policies.service.ts
**File**: `apps/api/src/modules/policies/policies.service.ts`
**Changes**: Add `import { ENFORCEMENT_LEVELS } from '@tinyops/shared'` and replace:

| Line | Before | After |
|------|--------|-------|
| 80 | `enforcementLevel: input.enforcementLevel ?? 'advisory'` | `enforcementLevel: input.enforcementLevel ?? ENFORCEMENT_LEVELS.ADVISORY` |
| 264 | `existing.enforcementLevel === 'advisory'` | `existing.enforcementLevel === ENFORCEMENT_LEVELS.ADVISORY` |
| 265 | `? 'warn'` | `? ENFORCEMENT_LEVELS.WARN` |
| 267 | `? 'block'` | `? ENFORCEMENT_LEVELS.BLOCK` |
| 478 | `policy.enforcementLevel === 'block'` | `policy.enforcementLevel === ENFORCEMENT_LEVELS.BLOCK` |
| 496 | `policy.enforcementLevel === 'block'` | `policy.enforcementLevel === ENFORCEMENT_LEVELS.BLOCK` |
| 549 | `enforcementLevel: 'advisory'` | `enforcementLevel: ENFORCEMENT_LEVELS.ADVISORY` |

#### 3. policies/enforcement.service.ts
**File**: `apps/api/src/modules/policies/enforcement.service.ts`
**Changes**: Add `import { ENFORCEMENT_LEVELS } from '@tinyops/shared'` and replace:

| Line | Before | After |
|------|--------|-------|
| 280 | `enforcementLevel === 'warn'` | `enforcementLevel === ENFORCEMENT_LEVELS.WARN` |
| 306 | `enforcementLevel !== 'advisory'` | `enforcementLevel !== ENFORCEMENT_LEVELS.ADVISORY` |
| 556 | `case 'advisory':` | `case ENFORCEMENT_LEVELS.ADVISORY:` |
| 558 | `case 'warn':` | `case ENFORCEMENT_LEVELS.WARN:` |
| 560 | `case 'block':` | `case ENFORCEMENT_LEVELS.BLOCK:` |
| 615 | `case 'advisory':` | `case ENFORCEMENT_LEVELS.ADVISORY:` |
| 617 | `case 'warn':` | `case ENFORCEMENT_LEVELS.WARN:` |
| 619 | `case 'block':` | `case ENFORCEMENT_LEVELS.BLOCK:` |

#### 4. executions/executions.service.ts
**File**: `apps/api/src/modules/executions/executions.service.ts`
**Changes**: Add `import { EXECUTION_STATUS, EXECUTION_MODES } from '@tinyops/shared'` and replace:

| Line | Before | After |
|------|--------|-------|
| 30 | `status: 'running'` | `status: EXECUTION_STATUS.RUNNING` |
| 31 | `mode: params.mode ?? 'live'` | `mode: params.mode ?? EXECUTION_MODES.LIVE` |
| 138 | `IN ('failure', 'timeout')` | Keep as-is (see note below) |
| 142 | `eq(executions.mode, 'shadow')` | `eq(executions.mode, EXECUTION_MODES.SHADOW)` |
| 156 | `status: 'timeout'` | `status: EXECUTION_STATUS.TIMEOUT` |
| 162 | `eq(executions.status, 'running')` | `eq(executions.status, EXECUTION_STATUS.RUNNING)` |

**IMPORTANT — SQL template literal safety**: Line 138 uses Drizzle's `sql` tagged template where `${}` expressions become parameterized placeholders, NOT string interpolation. Writing `'${EXECUTION_STATUS.FAILURE}'` would produce malformed SQL. The correct approaches are:
- **Option A (recommended)**: Leave line 138 as-is with raw strings inside the SQL template — these are compile-time constants embedded in a SQL expression and Drizzle's type system ensures correctness via the column type.
- **Option B**: Use `sql.raw()` — e.g., `sql\`...IN (${sql.raw("'" + EXECUTION_STATUS.FAILURE + "'")}, ${sql.raw("'" + EXECUTION_STATUS.TIMEOUT + "'")})\`` — but this is less readable.
- **Option C**: Refactor to use Drizzle's `inArray()` helper instead of raw SQL: `inArray(executions.status, [EXECUTION_STATUS.FAILURE, EXECUTION_STATUS.TIMEOUT])` — but this changes the query structure.

**Decision**: Use Option A for line 138. The `FILTER (WHERE ... IN (...))` clause is a PostgreSQL aggregate filter that doesn't have a direct Drizzle query builder equivalent. The string values are safe (they match the DB enum) and are already type-checked by the column's TypeScript type.

#### 5. webhooks/webhook.service.ts
**File**: `apps/api/src/modules/webhooks/webhook.service.ts`
**Changes**: Add `import { RULE_MODES } from '@tinyops/shared'` and replace:

| Line | Before | After |
|------|--------|-------|
| 184 | `rule.mode === 'disabled'` | `rule.mode === RULE_MODES.DISABLED` |

#### 6. webhooks/webhook-deliveries.service.ts
**File**: `apps/api/src/modules/webhooks/webhook-deliveries.service.ts`
**Changes**: Lines 95-97 are inside Drizzle `sql` tagged templates (PostgreSQL `FILTER (WHERE ...)` aggregate clauses). Same as executions.service.ts line 138 — `${}` in Drizzle's `sql` tag creates parameterized placeholders, not string interpolation.

**Decision**: Leave lines 95-97 as-is with raw strings inside the SQL template. These are compile-time constants in PostgreSQL aggregate filter expressions that have no Drizzle query builder equivalent. The `WEBHOOK_DELIVERY_STATUS` constant is still created (Phase 2) for use in non-SQL contexts (comparisons, assignments, etc.) but these specific SQL lines remain unchanged.

Add `import { WEBHOOK_DELIVERY_STATUS } from '@tinyops/shared'` for any non-SQL usages of these status strings elsewhere in the file. If no non-SQL usages exist, skip the import for this file.

#### 7. worker-main.ts
**File**: `apps/api/src/worker-main.ts`
**Changes**: Add `import { RULE_MODES, EXECUTION_STATUS, EXECUTION_MODES } from '@tinyops/shared'` and replace all hardcoded mode/status comparisons (~9 occurrences):

| Context | Before | After |
|---------|--------|-------|
| Rule mode check | `rule.mode === 'shadow'` | `rule.mode === RULE_MODES.SHADOW` |
| Rule mode check | `rule.mode === 'disabled'` | `rule.mode === RULE_MODES.DISABLED` |
| Rule mode check | `rule.mode === 'live'` | `rule.mode === RULE_MODES.LIVE` |
| SQL template | `` sql`${rules.mode} != 'disabled'` `` | `ne(rules.mode, RULE_MODES.DISABLED)` (refactor to Drizzle helper — safe here since it's a simple column comparison, not an aggregate filter) |
| Execution status | `status: 'running'` | `status: EXECUTION_STATUS.RUNNING` |
| Execution status | `status: 'failure'` | `status: EXECUTION_STATUS.FAILURE` |
| Execution status | `status: 'timeout'` | `status: EXECUTION_STATUS.TIMEOUT` |
| Execution status | `status: 'skipped'` | `status: EXECUTION_STATUS.SKIPPED` |
| Execution mode | `mode: 'shadow'` | `mode: EXECUTION_MODES.SHADOW` |
| Execution mode | `mode: 'live'` | `mode: EXECUTION_MODES.LIVE` |
| Last status | `lastStatus: 'success'` | `lastStatus: EXECUTION_STATUS.SUCCESS` |
| Last status | `lastStatus: 'failure'` | `lastStatus: EXECUTION_STATUS.FAILURE` |
| Last status | `lastStatus: 'skipped'` | `lastStatus: EXECUTION_STATUS.SKIPPED` |
| Last status | `lastStatus: 'timeout'` | `lastStatus: EXECUTION_STATUS.TIMEOUT` |
| Last status check | `rule.lastStatus === 'timeout'` | `rule.lastStatus === EXECUTION_STATUS.TIMEOUT` |

**Note**: worker-main.ts has ~17+ occurrences total (more than the ~9 initially estimated). The table above covers the patterns; during implementation, do a comprehensive find-and-replace for all raw status/mode strings in this file. The Phase 8 lint script includes `worker-main.ts` in its scope.

#### 8. export/export-expiry.service.ts
**File**: `apps/api/src/modules/export/export-expiry.service.ts`
**Changes**: Add `import { EXPORT_STATUS } from '@tinyops/shared'` and replace:

| Line | Before | After |
|------|--------|-------|
| 21 | `status: 'expired'` | `status: EXPORT_STATUS.EXPIRED` |
| 25 | `eq(dataExports.status, 'ready')` | `eq(dataExports.status, EXPORT_STATUS.READY)` |
| 33 | `status: 'failed'` | `status: EXPORT_STATUS.FAILED` |
| 36 | `inArray(dataExports.status, ['pending', 'processing'])` | `inArray(dataExports.status, [EXPORT_STATUS.PENDING, EXPORT_STATUS.PROCESSING])` |

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- Existing service tests must still pass (behavior unchanged)
- No new tests needed — this is a refactor with no behavioral change

### Success Criteria:

#### Automated Verification:
- [ ] TypeScript compiles without errors
- [ ] All existing tests pass
- [ ] No raw string literals remain for known status/mode values in modified files

#### Manual Verification:
- [ ] None needed — pure refactor, same runtime values

---

## Phase 4: Fix Error Class Inconsistencies

### Overview
Replace NestJS `ForbiddenException` with `AppException` in 2 guards, and fix 2 services that return ambiguous signals instead of throwing.

### Implementation

#### 0. Add new error codes to shared package
**File**: `packages/shared/src/constants/error-codes.ts`
**Changes**: Add `ACCOUNT_PENDING_DELETION` and `ORG_PENDING_DELETION` to the `ErrorCode` constant:

```typescript
export const ErrorCode = {
  // ... existing codes ...
  ORG_MEMBERSHIP_REVOKED: 'ORG_MEMBERSHIP_REVOKED',
  ACCOUNT_PENDING_DELETION: 'ACCOUNT_PENDING_DELETION',
  ORG_PENDING_DELETION: 'ORG_PENDING_DELETION',
} as const;
```

**File**: `packages/shared/src/constants/error-actions.ts`
**Changes**: Add entries to `ERROR_ACTION_MAP` for the new codes:

```typescript
ACCOUNT_PENDING_DELETION: 'show_message',
ORG_PENDING_DELETION: 'show_message',
```

Uses `'show_message'` (not `'navigate'` which doesn't exist in the `ErrorAction` type union). The actual navigation behavior is already handled by dedicated code in `error-toast.ts` (line 60 for `ORG_PENDING_DELETION`) and by the generic `recoveryUrl` handler (line 70-74). The `ERROR_ACTION_MAP` value tells the error formatter how to present the error — `'show_message'` means display the message with recovery hint.

**File**: `apps/web/src/lib/error-toast.ts`
**Changes**: Add a handler for `ACCOUNT_PENDING_DELETION` BEFORE the generic 403 handler (line 65), matching the existing `ORG_PENDING_DELETION` pattern:

```typescript
} else if (status === 403 && error instanceof ApiError && (error.code as string) === 'ACCOUNT_PENDING_DELETION') {
  action = {
    label: 'Cancel deletion',
    onClick: () => { window.location.href = '/settings?tab=danger'; },
  };
}
```

Without this, a 403 with code `ACCOUNT_PENDING_DELETION` falls into the generic 403 handler (line 65) which shows "View team" and navigates to `/settings?tab=team` — completely wrong for account deletion.

**File**: `apps/web/src/lib/format-error.ts`
**Changes**: Add `CODE_MESSAGES` entries for defense-in-depth (so any code path using `formatError()` gets correct messages). Note: `CODE_MESSAGES` is typed as `Partial<Record<ErrorCode, (error: ApiError) => FormattedError>>` — entries must be functions:

```typescript
ACCOUNT_PENDING_DELETION: () => ({ message: 'Your account is scheduled for deletion. Cancel deletion in Settings to continue.', persistent: true }),
ORG_PENDING_DELETION: () => ({ message: 'This organization is scheduled for deletion. Contact the owner to cancel.', persistent: true }),
```

#### 1. deletion-status.guard.ts
**File**: `apps/api/src/modules/auth/guards/deletion-status.guard.ts`
**Changes**:
- Remove `ForbiddenException` from `@nestjs/common` import
- Add `import { AppException } from '../../common/app-exception'`
- Add `import { DELETION_STATUS } from '@tinyops/shared'`
- Replace line 50 `?? 'active'` with `?? DELETION_STATUS.ACTIVE`
- Replace line 54 `=== 'pending_deletion'` with `=== DELETION_STATUS.PENDING_DELETION` (per QR-012)
- Replace line 57-62:

```typescript
// Before
throw new ForbiddenException({
  statusCode: 403,
  code: 'ACCOUNT_PENDING_DELETION',
  message: 'Your account is scheduled for deletion. Cancel deletion in Settings to continue.',
});

// After
throw new AppException({
  status: 403,
  code: 'ACCOUNT_PENDING_DELETION',
  message: 'Your account is scheduled for deletion. Cancel deletion in Settings to continue.',
  recoveryHint: 'Cancel deletion in Settings to continue.',
  recoveryUrl: '/settings?tab=danger',
});
```

**Note**: `recoveryUrl` uses `/settings?tab=danger` (not `/settings/account`) — verified against `error-toast.ts:63`, `deletion-banner.tsx:39`, and `confirm-deletion/content.tsx` which all use this path.

#### 2. org-deletion-status.guard.ts
**File**: `apps/api/src/modules/auth/guards/org-deletion-status.guard.ts`
**Changes**:
- Remove `ForbiddenException` from `@nestjs/common` import
- Add `import { AppException } from '../../common/app-exception'`
- Add `import { DELETION_STATUS } from '@tinyops/shared'`
- Replace hardcoded `'pending_deletion'` and `'active'` checks with `DELETION_STATUS.PENDING_DELETION` and `DELETION_STATUS.ACTIVE` (per QR-012)
- Replace line 58-62:

```typescript
// Before
throw new ForbiddenException({
  statusCode: 403,
  code: 'ORG_PENDING_DELETION',
  message: 'This organization is scheduled for deletion. No changes can be saved. Contact the owner to cancel deletion.',
});

// After
throw new AppException({
  status: 403,
  code: 'ORG_PENDING_DELETION',
  message: 'This organization is scheduled for deletion. No changes can be saved. Contact the owner to cancel deletion.',
  recoveryHint: 'Contact the organization owner to cancel deletion.',
  recoveryUrl: '/settings?tab=danger',
});
```

**Verification**: The frontend already has a handler at `error-toast.ts:60` that checks `error.code === 'ORG_PENDING_DELETION'` and navigates to `/settings?tab=danger`. The new `AppException` response will match this handler correctly since it provides `code` in the response body via the exception filter.

#### 3. billing.service.ts — reconciliation job lookup
**File**: `apps/api/src/modules/billing/billing.service.ts`
**Change at line 761**: The controller already converts `null` to `{}`. Leave this pattern as-is — reconciliation jobs are in-memory and "not found" is a valid state (job completed and was evicted). No behavioral change needed here; the controller handles the null correctly.

**Decision**: Skip this item — it's not actually a bug. The in-memory job Map naturally evicts completed jobs, so "not found" is expected behavior, not an error.

#### 4. policy-webhook.service.ts — empty string return
**File**: `apps/api/src/modules/policies/policy-webhook.service.ts`
**Change at line 116**: Replace empty string return with `null` for semantic clarity.

```typescript
// Before
if (!updated) {
  return '';
}

// After
if (!updated) {
  return null;
}
```

**Update return type** signature from `Promise<string>` to `Promise<string | null>`.

**Controller already handles this correctly**: The controller at `policy-webhook-settings.controller.ts:46-53` already checks `if (!plaintext)` which catches both `''` and `null` (both are falsy), then throws `AppException` with CONFLICT. No controller changes needed.

**Test update required**: The existing test asserts `expect(result).toBe('')` — update to `expect(result).toBeNull()`.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- Guards throw `AppException` with correct code and recovery fields
- `generateSecret` returns `null` when secret already exists

### Success Criteria:

#### Automated Verification:
- [ ] TypeScript compiles without errors
- [ ] Guard tests pass with new exception type
- [ ] Frontend error handling still receives structured error codes

#### Manual Verification:
- [ ] Accessing a deleted account shows helpful recovery message (not generic "Forbidden")
- [ ] Accessing a deleted org shows owner contact hint

---

## Phase 5: JSONB Type Annotations

### Overview
Add `.$type<T>()` to all 15 JSONB columns that lack typed access. This is a TypeScript-only change with zero runtime effect — it adds compile-time safety to prevent accessing nonexistent fields.

### Implementation

#### 1. packages/db/src/schema/rules.ts
**Changes**: Add type annotations to 5 columns. First, define or import the types (may need to create interfaces if they don't exist):

```typescript
// Line 26
parsedRule: jsonb('parsed_rule').notNull().$type<Record<string, unknown>>(),
// Line 32
triggerConfig: jsonb('trigger_config').notNull().$type<Record<string, unknown>>(),
// Line 33
conditionConfig: jsonb('condition_config').$type<Record<string, unknown>>(),
// Line 34
actionConfig: jsonb('action_config').notNull().$type<Record<string, unknown>>(),
// Line 45
scheduleGuard: jsonb('schedule_guard').$type<{ days?: number[]; hours?: { start: string; end: string } } | null>(),
```

**Note on `Record<string, unknown>`**: This is a minimal improvement over untyped — it prevents `as any` but still requires runtime checks for nested access. Used here because rule configs vary by rule type and a single interface cannot cover all variants. During implementation, examine how each column is actually accessed in service code and create narrower union types where feasible (e.g., `TriggerConfig = WebhookTrigger | CronTrigger | EventTrigger`). At minimum, `Record<string, unknown>` satisfies QR-004 and forces developers to add runtime validation at access points.

#### 2. packages/db/src/schema/policies.ts
```typescript
// Line 30
repos: jsonb('repos').notNull().default(sql`'[]'::jsonb`).$type<string[]>(),
```

#### 3. packages/db/src/schema/freeze-windows.ts
```typescript
// Line 27
recurrenceRule: jsonb('recurrence_rule').$type<{ frequency: string; interval?: number; byDay?: string[]; until?: string } | null>(),
```

#### 4. packages/db/src/schema/business-hours.ts
```typescript
// Line 19
schedule: jsonb('schedule').notNull().$type<Record<string, { start: string; end: string; enabled: boolean }>>(),
```

#### 5. packages/db/src/schema/organizations.ts
```typescript
// Line 19
approvalSettings: jsonb('approval_settings').$type<{ requireApproval?: boolean; approvalActions?: string[]; expiryHours?: number } | null>(),
// Line 20
notificationPreferences: jsonb('notification_preferences').default({}).$type<Record<string, boolean>>(),
```

#### 6. packages/db/src/schema/integrations.ts
```typescript
// Line 12
credentials: jsonb('credentials').notNull().$type<Record<string, string>>(),
// Line 13
config: jsonb('config').default({}).$type<Record<string, unknown>>(),
```

#### 7. packages/db/src/schema/pack-settings.ts
```typescript
// Line 19
config: jsonb('config').notNull().default({}).$type<Record<string, unknown>>(),
```

**Implementation note**: After adding types, run `tsc --noEmit` to find any type errors surfaced. Fix type assertions (`as any`) that relied on the untyped column. The goal is to make currently-implicit types explicit — if an existing cast breaks, that's a bug we're now catching.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- No new tests needed — this is a type-level change only
- Run `tsc --noEmit` as the verification step

### Success Criteria:

#### Automated Verification:
- [ ] `tsc --noEmit` passes without errors
- [ ] No `as any` casts needed on JSONB column access
- [ ] Existing tests still pass

#### Manual Verification:
- [ ] None needed — pure type-level change

---

## Phase 6: Fix Validation Duplication

### Overview
Replace only the **shape validation** portion of `auth.controller.ts:updateProfile` with `updateProfileSchema`. The controller contains critical business logic (password rate limiting, bcrypt comparison, GitHub-login guard, failed attempt recording) that CANNOT live in a Zod schema and MUST remain in the controller.

### Implementation

#### 1. auth.controller.ts
**File**: `apps/api/src/modules/auth/auth.controller.ts`
**Changes at lines 87-139**:
- Import `updateProfileSchema` from `@tinyops/shared`
- Replace ONLY the shape validation (name length check at lines 98-102, password length checks at lines 123-128) with `validate(updateProfileSchema, body)` at the top of the method
- KEEP all business logic: DB user lookup, `!user.passwordHash` GitHub guard, `checkPasswordRateLimit`, `bcrypt.compare`, `recordFailedPasswordAttempt`, `clearPasswordAttempts`, and the DB update

```typescript
// After:
@Patch('profile')
@UseGuards(JwtGuard, OrgGuard)
async updateProfile(
  @Req() req: AuthenticatedRequest,
  @Body() body: unknown,
) {
  // Shape validation only (replaces manual length/presence checks)
  const { name, currentPassword, newPassword } = validate(updateProfileSchema, body);

  const db = getDb();
  const [user] = await db.select().from(users).where(eq(users.id, req.user.userId)).limit(1);
  if (!user) throw new AppException({ code: 'VALIDATION_FAILED', message: 'User not found', status: HttpStatus.BAD_REQUEST });

  const updates: Record<string, unknown> = { updatedAt: new Date() };

  if (name !== undefined) {
    updates.name = name.trim();
  }

  if (newPassword) {
    // Business logic that CANNOT move to schema:
    if (!user.passwordHash) {
      throw new AppException({ code: 'VALIDATION_FAILED', message: 'Your account uses GitHub login, so passwords are not supported.', status: HttpStatus.BAD_REQUEST });
    }
    if (!currentPassword) {
      throw new AppException({ code: 'VALIDATION_FAILED', message: 'Current password is required to set a new one', status: HttpStatus.BAD_REQUEST });
    }

    await this.checkPasswordRateLimit(req.user.userId);

    const valid = await compare(currentPassword, user.passwordHash);
    if (!valid) {
      await this.recordFailedPasswordAttempt(req.user.userId);
      throw new AppException({ code: 'VALIDATION_FAILED', message: 'Current password is incorrect', status: HttpStatus.BAD_REQUEST });
    }

    await this.clearPasswordAttempts(req.user.userId);
    updates.passwordHash = await hash(newPassword, 12);
  }

  const [updated] = await db
    .update(users)
    .set(updates)
    .where(eq(users.id, req.user.userId))
    .returning({ id: users.id, name: users.name, email: users.email });

  return updated;
}
```

**Pre-check and schema modification**: The existing `updateProfileSchema` in `packages/shared/src/validation/auth-schema.ts` has a `.refine()` that rejects `newPassword` without `currentPassword`. This MUST be removed because:
- A GitHub-login user submitting `{ newPassword: 'test1234' }` should get "Your account uses GitHub login, so passwords are not supported" (from the controller's `!user.passwordHash` check)
- With the refine in place, they'd instead get "Current password is required" (from Zod) — wrong message, wrong UX

**Modify the schema** to remove the `.refine()`:

```typescript
export const updateProfileSchema = z.object({
  name: z.string().trim().min(2, 'Name must be at least 2 characters').max(50, 'Name must be 50 characters or fewer').optional(),
  currentPassword: z.string().optional(),
  newPassword: z.string().min(8, 'New password must be at least 8 characters').max(72, 'Password must be 72 characters or fewer').optional(),
});
```

**Update the test** at `packages/shared/src/validation/auth-schema.test.ts`: Remove the test case "rejects newPassword without currentPassword" (this validation is now handled by controller logic that first checks the GitHub-login guard).

The controller retains the `if (!currentPassword)` check AFTER the GitHub-login guard — this is NOT redundant, it runs only for non-GitHub users.

**Important**: Do NOT add `@Roles` — any authenticated user must be able to update their own profile. Do NOT add `@Audit` unless it matches the existing pattern (currently no audit on profile updates).

#### 2. Verify error message consistency
The existing manual validation messages (e.g., "Name must be between 2 and 50 characters") will change to Zod's default messages (e.g., "String must contain at least 2 character(s)"). To preserve exact messages, add custom messages to the schema:

```typescript
export const updateProfileSchema = z.object({
  name: z.string().trim().min(2, 'Name must be between 2 and 50 characters').max(50, 'Name must be between 2 and 50 characters').optional(),
  currentPassword: z.string().optional(),
  newPassword: z.string().min(8, 'New password must be at least 8 characters').max(72, 'Password must be 72 characters or fewer').optional(),
});
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- Profile update rejects name < 2 chars
- Profile update rejects name > 50 chars
- Profile update requires currentPassword when newPassword provided (business logic)
- Profile update rejects newPassword < 8 or > 72 chars
- Profile update rejects password change for GitHub-login users (no passwordHash)
- Profile update rate-limits password attempts

### Success Criteria:

#### Automated Verification:
- [ ] TypeScript compiles without errors
- [ ] Auth controller tests pass
- [ ] Schema validation matches previous manual behavior exactly
- [ ] Password verification, rate limiting, and GitHub-login guard logic preserved

#### Manual Verification:
- [ ] Profile update still works in the app
- [ ] Error messages are consistent with previous behavior
- [ ] GitHub-login users cannot set passwords

---

## Phase 7: Dead Code Removal & Session Cleanup Wiring

### Overview
Remove 12+ dead methods/exports and wire the `cleanupOldSessions` method to a BullMQ cron job (it has value — sessions accumulate without it).

### Implementation

#### 1. Wire cleanupOldSessions to a cron
**File**: `apps/api/src/modules/auth/session-cleanup.scheduler.ts` (new)

```typescript
import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';

@Injectable()
export class SessionCleanupScheduler implements OnModuleInit {
  private readonly logger = new Logger(SessionCleanupScheduler.name);

  constructor(@InjectQueue('session-cleanup') private readonly queue: Queue) {}

  async onModuleInit() {
    const existing = await this.queue.getRepeatableJobs();
    for (const job of existing) {
      if (job.name === 'cleanup-old-sessions') {
        await this.queue.removeRepeatableByKey(job.key);
      }
    }

    await this.queue.add('cleanup-old-sessions', {}, {
      repeat: { pattern: '0 3 * * *' },
      removeOnComplete: { count: 30 },
      removeOnFail: { count: 60 },
    });

    this.logger.log('Session cleanup cron registered (daily 3 AM UTC)');
  }
}
```

**File**: `apps/api/src/modules/auth/session-cleanup.processor.ts` (new)

```typescript
import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { Job } from 'bullmq';
import { SessionService } from './session.service';

@Processor('session-cleanup')
export class SessionCleanupProcessor extends WorkerHost {
  private readonly logger = new Logger(SessionCleanupProcessor.name);

  constructor(private readonly sessionService: SessionService) {
    super();
  }

  async process(job: Job): Promise<void> {
    // Process in batches to avoid a massive single DELETE on first deployment
    // (sessions may have accumulated for months before this cron is wired)
    let totalCleaned = 0;
    let batchCount: number;
    do {
      batchCount = await this.sessionService.cleanupOldSessions();
      totalCleaned += batchCount;
    } while (batchCount >= 10_000);
    this.logger.log(`Cleaned up ${totalCleaned} expired sessions`);
  }
}
```

Register both in the auth module's providers and add `BullModule.registerQueue({ name: 'session-cleanup' })` to imports.

**Also modify `cleanupOldSessions` in `session.service.ts`** to add a LIMIT (QR-002 compliance for first deployment) and also clean up expired-but-never-revoked sessions (GDPR data minimization):

```typescript
async cleanupOldSessions(): Promise<number> {
  const db = getDb();
  const revocationCutoff = new Date(Date.now() - 90 * 24 * 3600_000); // 90 days
  const expiryCutoff = new Date(Date.now() - 180 * 24 * 3600_000); // 180 days for never-revoked

  // Clean revoked sessions older than 90 days + expired sessions older than 180 days
  const stale = await db.select({ id: sessions.id }).from(sessions)
    .where(
      or(
        and(isNotNull(sessions.revokedAt), lt(sessions.revokedAt, revocationCutoff)),
        and(isNull(sessions.revokedAt), lt(sessions.createdAt, expiryCutoff))
      )
    )
    .limit(10_000);
  if (stale.length === 0) return 0;
  const result = await db.delete(sessions)
    .where(inArray(sessions.id, stale.map(s => s.id)))
    .returning({ id: sessions.id });
  return result.length;
}
```

**Observability**: The processor logs the count on each run. For production monitoring, the operations-health endpoint (already exists at `system/operations-health.controller.ts`) can be extended in a follow-up to include session cleanup status. For now, BullMQ's built-in job history (retained via `removeOnComplete: { count: 30 }`) provides visibility into recent runs via the Bull dashboard.

**Index consideration**: The `idx_sessions_cleanup` partial index only covers `revoked_at IS NOT NULL`. The new expired-but-never-revoked query path (`isNull(revokedAt) AND lt(createdAt, expiryCutoff)`) may use the `idx_sessions_user_active` partial index. If the query proves slow on first deployment (due to months of accumulated sessions), a follow-up index `CREATE INDEX idx_sessions_expiry ON sessions(created_at) WHERE revoked_at IS NULL` can be added. At 10K batch limit, even a full scan is bounded.

**180-day cutoff rationale**: JWT token lifetime is 7-30 days. Using 180 days provides a very conservative buffer — any session older than 180 days without explicit revocation is certainly expired. If JWT lifetime is ever extended beyond 180 days, this cutoff must be updated accordingly.

#### 2. Remove dead methods

**Verification protocol**: Before deleting each method, run:
1. `grep -r "methodName" apps/ packages/` — confirm no static references
2. Check test files — delete corresponding test cases
3. Check for dynamic invocations (e.g., `service[methodName]()`) — unlikely in this codebase but verify

| File | Method | Line Range | Action |
|------|--------|------------|--------|
| `auth/revocation-store.service.ts` | `bustSessionCache`, `bustInvalidationCache` | 102-110 | Delete methods |
| `policies/enforcement.service.ts` | `getMatchingPolicyCount` | 830-833 | Delete method |
| `rules/rules.service.ts` | `createBatch` | 122-196 (full method, not 122-159) | Delete method |
| `pr-health/pr-health.service.ts` | `shouldAlert` | 817+ | Delete method |
| `pr-health/pr-health.service.ts` | `scanRepository` | 419-440 | Delete method |
| `common/services/storage.service.ts` | `validateExportKey` | 137-140 | Delete method + `EXPORT_KEY_REGEX` if only used there |

#### 3. Remove dead worker factory functions

| File | Export | Action |
|------|--------|--------|
| `workers/log-retention.worker.ts:10` | `createLogRetentionWorker` | Delete function |
| `workers/stale-execution-cleanup.worker.ts:7` | `createStaleExecutionCleanup` | Delete function |
| `workers/rule-executor.worker.ts:7` | `createRuleExecutorWorker` | Delete function |

#### 4. Remove unused shared package exports

| File | Export | Action |
|------|--------|--------|
| `packages/shared/src/validation/controller-schemas.ts` | `avatarPresignSchema`, `confirmAvatarSchema` | Delete — genuinely dead, never wired into any controller |
| `packages/shared/src/validation/controller-schemas.ts` | `analyticsPeriodSchema`, `bulkPolicyActionSchema`, `duplicatePolicySchema` | **KEEP** — these are not dead, they are "not yet wired". `analyticsPeriodSchema` should replace the local `VALID_PERIODS` pattern in the analytics controller; `bulkPolicyActionSchema` should replace inline validation in `policies.controller.ts:bulkAction`; `duplicatePolicySchema` is already used (imported via local DTO that re-exports it). Wire them during Phase 6 or leave for a follow-up, but do not delete. |
| `packages/shared/src/validation/auth-schema.ts` | `updateProfileSchema` | **KEEP** — will be used after Phase 6 |
| `packages/shared/src/constants/integrations.ts` | `WEBHOOK_EVENTS`, `PROVIDER_DISPLAY_NAMES`, `SUPPORTED_PROVIDERS` | Evaluate: if `PROVIDER_DISPLAY_NAMES` is redefined locally in `parse-provider.pipe.ts`, replace the local copy with the shared import. Remove truly unused ones. |

#### 5. Consolidate PROVIDER_DISPLAY_NAMES
**File**: `apps/api/src/modules/integrations/pipes/parse-provider.pipe.ts`
**Change**: Replace local `PROVIDER_DISPLAY_NAMES` (lines 5-11) with import from `@tinyops/shared`:

```typescript
import { PROVIDER_DISPLAY_NAMES } from '@tinyops/shared';
```

Then `PROVIDER_DISPLAY_NAMES` in `packages/shared/src/constants/integrations.ts` is no longer unused. Remove ONLY `WEBHOOK_EVENTS` (confirmed never imported). Keep `SUPPORTED_PROVIDERS` — it is used in `packages/shared/src/constants/packs.test.ts` (lines 7, 39, 48).

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- Session cleanup processor calls `cleanupOldSessions` and logs count
- Session cleanup scheduler registers a repeatable job

### Success Criteria:

#### Automated Verification:
- [ ] TypeScript compiles without errors
- [ ] All existing tests pass
- [ ] No import errors from removed code
- [ ] `grep -r "createBatch\|shouldAlert\|scanRepository\|validateExportKey\|bustSessionCache\|bustInvalidationCache\|getMatchingPolicyCount"` returns no results (except test files being deleted)

#### Manual Verification:
- [ ] Session cleanup cron fires at expected time in dev (can test by temporarily changing pattern to `*/1 * * * *`)

---

## Phase 8: Prevention Mechanisms

### Overview
Add automated checks that prevent these issues from recurring: an architectural test for decorator coverage, and an ESLint-equivalent check for hardcoded status strings.

### Implementation

#### 1. Architectural Test — Decorator Coverage
**File**: `apps/api/src/tests/architecture/decorator-coverage.spec.ts` (new)

Use NestJS reflection to verify every mutating endpoint has `@Audit` and `@Roles`:

```typescript
import { Reflector } from '@nestjs/core';
import { REQUEST_METHOD_METADATA } from '@nestjs/common/constants';
// Import all controllers

// Endpoints that legitimately skip decorators (webhook receivers, OAuth callbacks)
const AUDIT_EXCEPTIONS = new Set([
  'WebhookController.handleGithub',
  'WebhookController.handleStripe',
  'AuthController.oauthCallback',
]);

const ROLES_EXCEPTIONS = new Set([
  'WebhookController.handleGithub',
  'WebhookController.handleStripe',
  'AuthController.oauthCallback',
  'AuthController.updateProfile', // any authenticated user can update own profile
]);

describe('Decorator Coverage', () => {
  it('every POST/PUT/PATCH/DELETE endpoint should have @Audit or be in AUDIT_EXCEPTIONS', () => {
    // Use Reflect.getMetadata to check each controller method
    // Verify AUDIT_KEY metadata exists on mutating methods
    // Skip methods in AUDIT_EXCEPTIONS set
    // NOTE: Some endpoints have service-level audit (e.g., endFreezeWindowEarly)
    // — those should also be in exceptions with a comment explaining why
  });

  it('every POST/PUT/PATCH/DELETE endpoint should have @Roles or be in ROLES_EXCEPTIONS', () => {
    // Use Reflect.getMetadata to check ROLES_KEY exists
    // Skip methods in ROLES_EXCEPTIONS set
  });
});
```

**Design decisions**:
- Uses an explicit exception set (not a decorator) — simpler, no new decorator to maintain
- Exceptions are documented in the test file with the reason
- Adding a new exception requires modifying the test — which triggers code review
- This test runs in CI and fails if any new endpoint is added without decorators or an explicit exception

#### 2. Grep-based Lint Check
**File**: `scripts/lint-hardcoded-strings.sh` (new)

```bash
#!/usr/bin/env bash
# Detect hardcoded TinyOps-owned status/mode strings in service files.
# Only checks *.service.ts files (not controllers, which may have legitimate
# uses like Zod schema definitions or external API status mappings).
# Run as part of CI or pre-commit.

# Only match patterns in comparison/assignment contexts (=== or :)
# to reduce false positives from log messages, comments, etc.
PATTERNS=(
  "=== *'disabled'"
  "=== *'shadow'"
  "=== *'live'"
  "=== *'advisory'"
  "=== *'warn'"
  "=== *'block'"
  "status: *'running'"
  "status: *'timeout'"
  "status: *'failure'"
  "mode: *'shadow'"
  "mode: *'live'"
  "mode: *'disabled'"
)

ERRORS=0
for pattern in "${PATTERNS[@]}"; do
  matches=$(grep -rn --include="*.service.ts" --include="worker-main.ts" \
    --exclude-dir="__tests__" --exclude-dir="tests" \
    -E "$pattern" apps/api/src/ \
    | grep -v "// lint:allow-literal")
  if [ -n "$matches" ]; then
    echo "ERROR: Hardcoded enum string found (use shared constants):"
    echo "$matches"
    ERRORS=$((ERRORS + 1))
  fi
done

if [ $ERRORS -gt 0 ]; then
  echo ""
  echo "Use RULE_MODES, ENFORCEMENT_LEVELS, EXECUTION_STATUS, etc. from @tinyops/shared."
  echo "If intentional, add '// lint:allow-literal' to the line."
  exit 1
fi
```

**Design decisions** (addressing false-positive concerns):
- Only searches `*.service.ts` files (not controllers — they have legitimate uses like Zod enums, external API mappings)
- Matches patterns in comparison/assignment context (`===`, `status:`, `mode:`) not bare strings
- Uses `// lint:allow-literal` pragma for intentional exceptions (e.g., SQL template literals)
- Does NOT match common words like `'pending'`/`'expired'` in isolation — only in typed assignment context

#### 3. Dead Code Detection
**File**: `package.json` (root)
**Change**: Add `knip` as a dev dependency and a script:

```json
{
  "scripts": {
    "lint:dead-code": "knip --include exports,types || true"
  },
  "devDependencies": {
    "knip": "^5.x"
  }
}
```

**Important**: Run with `|| true` initially (warning mode, not CI blocker). NestJS's decorator-based DI (`@Injectable`, providers arrays) creates many false positives where services appear "unused" from static analysis. Establish a baseline first, then add `knip.json` ignore patterns for NestJS conventions before making it a CI gate.

**File**: `knip.json` (new, root)

```json
{
  "workspaces": {
    "apps/api": {
      "entry": ["src/main.ts", "src/worker-main.ts"],
      "project": ["src/**/*.ts"],
      "ignoreDependencies": ["@nestjs/*"]
    },
    "apps/web": {
      "entry": ["src/app/**/*.tsx", "src/app/layout.tsx"],
      "project": ["src/**/*.{ts,tsx}"]
    },
    "packages/shared": {
      "entry": ["src/index.ts"],
      "project": ["src/**/*.ts"]
    },
    "packages/db": {
      "entry": ["src/index.ts"],
      "project": ["src/**/*.ts"]
    }
  },
  "ignore": ["**/*.spec.ts", "**/*.test.ts"],
  "ignoreExportsUsedInFile": true
}
```

**Note**: Includes `apps/web` so shared package exports consumed only by the frontend are not incorrectly flagged as dead code.

**Follow-up**: After initial run, review output, add NestJS-specific ignore patterns, then remove `|| true` to make it a CI blocker in a subsequent PR.

### Tests (write alongside implementation — TDD):

> Use the `manage-tests` skill (planning mode) to generate detailed specs for the architectural test.

**Implementation order note**: Run `knip` AFTER Phase 7 dead code removal. The manual removal in Phase 7 is verified by grep and confirmed during research. Running knip afterwards validates we caught everything and identifies any additional dead exports we missed.

#### Unit Tests:
- Decorator coverage test catches a mock controller missing @Audit
- Decorator coverage test passes for a fully-decorated controller

### Success Criteria:

#### Automated Verification:
- [ ] `decorator-coverage.spec.ts` passes with current codebase (after Phases 1-7)
- [ ] `lint-hardcoded-strings.sh` passes with current codebase (after Phase 3)
- [ ] `knip` runs without reporting false positives on intentional exports

#### Manual Verification:
- [ ] Add a test endpoint without @Audit — verify the architectural test catches it
- [ ] Add a hardcoded string — verify the lint script catches it

---

## Testing Strategy

Tests are integrated into each phase above (TDD approach). Summary:

| Phase | Test Type | What's Tested |
|-------|-----------|---------------|
| 1 | Unit (reflection) | Decorators present on endpoints |
| 2 | Unit | Constants have correct values and types |
| 3 | None (existing tests cover behavior) | Refactor only |
| 4 | Unit | Guards throw AppException, service returns null |
| 5 | Type check (`tsc --noEmit`) | JSONB columns compile correctly |
| 6 | Unit | Validation schema matches manual rules |
| 7 | Unit | Session cleanup processor/scheduler |
| 8 | Integration | Architectural test, lint script |

---

## Performance Considerations

- **No runtime performance impact** from Phases 1-6 (same values at runtime)
- **Session cleanup cron** (Phase 7) adds one daily DB query — negligible impact, but ensures sessions don't grow unbounded
- **Architectural test** (Phase 8) runs only in CI, not at runtime
- **knip** runs only as a lint step, not at runtime

---

## Quality Rules Compliance (REQUIRED)

| Rule | Relevant? | How Satisfied |
|------|-----------|---------------|
| QR-001: No sequential loop updates | No | No loops introduced |
| QR-002: All queries must have limits | **Yes** | Session cleanup uses `.limit(10_000)` batch processing to prevent unbounded DELETE on first deployment |
| QR-003: No raw parseInt | No | No parseInt usage |
| QR-004: JSONB columns must have typed access | **Yes** | Phase 5 adds `.$type<>()` to all 15 untyped JSONB columns |
| QR-005: Rate limiting must fail closed | No | No rate limiting code touched |
| QR-006: Dedup/idempotency must respect TTL | No | No dedup code touched |
| QR-007: Token validation must check format | No | No token validation touched |
| QR-008: Public endpoints must have rate limiting | No | No public endpoints added |
| QR-009: Fire-and-forget must have error-level logging | No | Session cleanup is awaited, not fire-and-forget |
| QR-010: Loops/waits must have timeouts | No | No loops/waits introduced |
| QR-011: DB commit must not precede fallible side-effects | No | Session cleanup is a standalone DB operation |
| QR-012: No hardcoded string literals for enum-like values | **Yes** | Phase 3 replaces all hardcoded strings with shared constants |
| QR-013: Use centralized config | No | No process.env usage |
| QR-014: Never conflate distinct states | No | No status fields modified |
| QR-015: Bulk-load before loop | No | No loops over IDs |

---

## Migration Notes

- **No database migrations required** — all changes are TypeScript-only
- JSONB `.$type<>()` annotations have zero effect on the database schema
- Session cleanup cron requires `BullModule.registerQueue({ name: 'session-cleanup' })` in the auth module — this creates a new Redis queue key but requires no migration

---

## References

- Original issue: https://github.com/Okekejr/tinyops/issues/370
- Quality rules: `docs/context/quality-rules.md` (QR-004, QR-012)
- Audit baseline: `docs/context/audit-baseline.md` (#370 tracked)
- Existing RULE_MODES pattern: `packages/shared/src/constants/rule-modes.ts`
- AppException definition: `apps/api/src/common/app-exception.ts`
- Cron pattern: `apps/api/src/modules/deletion/deletion-purge.scheduler.ts`
- Session service: `apps/api/src/modules/auth/session.service.ts:69-76`
