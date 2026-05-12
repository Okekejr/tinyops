## AI Context Summary

- **Purpose**: Fix all type divergences, hardcoded strings, missing constants, and dead code identified in issue #403
- **Use When**: Implementing cross-module consistency fixes for shared constants, types, and config
- **Key Components**: webhook-delivery types, notification categories, approval status, billing constants, failed-operations, scheduler status, exception filter, credential encryption, dead code
- **Critical Dependencies**: `@tinyops/shared` constants package, `appConfig` centralized config, QR-012/013/014 quality rules
- **Common Patterns**: Import shared constants → replace raw strings → widen types → delete dead code
- **Related Files**: `packages/shared/src/constants/`, `apps/api/src/modules/`, `apps/web/src/components/settings/`, `apps/web/src/hooks/`

# Issue #403: Type Divergences, Hardcoded Strings, and Missing Shared Constants

## Skills To Be Used

- **manage-tests**: Use when verifying existing tests still pass after constant replacements (all phases)

## Overview

Cross-module consistency cleanup. Shared constants exist but are either not consumed (raw strings used instead), types diverge from their source constants, or constants are missing entirely. This issue was found during the deep backend audit on 2026-05-12 and violates QR-012, QR-013, and QR-014.

All 16 findings are addressed across 5 implementation phases, ordered by user-facing impact (P1 first).

## Current State Analysis

### Key Discoveries:

- `packages/shared/src/constants/webhook-delivery-status.ts:1-12` defines 8 statuses AND exports a derived type — but `packages/shared/src/types/webhook-delivery.ts:1-7` has a manually-written 6-value union that's out of sync
- `packages/shared/src/constants/notification-categories.ts:1-35` defines 14 categories with labels, but `apps/web/src/components/settings/notifications-tab.tsx:30-42` and `apps/web/src/hooks/use-notification-shortcuts.ts:7-19` maintain local 11/10-category copies
- `packages/shared/src/constants/approval-status.ts` exports `APPROVAL_STATUS` with 8 values + derived type, but `apps/api/src/modules/approvals/approvals.service.ts` has 65 occurrences of raw strings across 2 files
- `packages/shared/src/constants/deletion-status.ts:8-15` already exports `DELETION_REQUEST_STATUS` with pending/completed/cancelled/failed — the org purge path at `deletion-purge.processor.ts:132-138` uses raw strings while the user purge path at lines 170-192 correctly uses the constant
- `apps/api/src/common/app-config.ts` exists and already centralizes env vars — `email.provider.ts:57` and `credential-encryption.ts:8` bypass it with direct `process.env`
- No `FAILED_OPERATION_STATUS` constant exists anywhere in the shared package — needs creation
- The scheduler service at `rules.service.ts:862-863` correctly skips webhook rules during registration, but the `registerRestoredRules` flow at line 867 marks invalid-trigger rules as `'registered'` when they should be `'not_applicable'`
- Magic number `86400000` (one day in ms) appears 8+ times across billing and team services

## What We're NOT Doing

- Refactoring the approvals service architecture (just replacing strings with constants)
- Adding new notification categories beyond the existing 14
- Changing billing logic or timing — only extracting the constant
- Modifying test assertions that use `86400000` (tests document behavior — they use the same constant)
- Touching the verify URL map architecture — just extracting it to a provider config constant
- Creating new database migrations (no schema changes)

## Implementation Approach

Five phases, each independently testable and reviewable:

1. **Phase 1** (P1 — user-facing): Fix webhook type divergence + add missing notification categories to web
2. **Phase 2** (P2 — prevent regressions): Replace hardcoded strings with existing shared constants
3. **Phase 3** (P2 — extract new constants): Create missing constants and extract magic numbers
4. **Phase 4** (P3 — consistency fixes): Scheduler status, exception filter, process.env, verify URL
5. **Phase 5** (P3 — cleanup): Remove dead code

---

## Phase 1: Fix Type Divergences (User-Facing)

### Overview
Fix the webhook delivery type to include all 8 statuses, and make the web app consume all 14 notification categories from the shared source. These are user-facing gaps — webhook debugging is broken and 3 notification categories are unconfigurable.

### Implementation:

#### 1. Fix Webhook Delivery Type
**File**: `packages/shared/src/types/webhook-delivery.ts`
**Changes**: Replace the manually-written 6-value union with the derived type from the constants file.

```typescript
// REMOVE lines 1-7 (the manual union type)
// REPLACE with import from the constants file:
import { WebhookDeliveryStatus } from '../constants/webhook-delivery-status';
export type { WebhookDeliveryStatus };
```

This ensures the type always matches the constant. The existing `WebhookDeliveryStatus` type exported from the constants file (`webhook-delivery-status.ts:12`) is identical in shape — it's a union of string literals derived from the const object.

**Verify**: Check all imports of `WebhookDeliveryStatus` from `packages/shared/src/types/webhook-delivery.ts` still resolve. The re-export maintains the same public API.

**Also fix**: `packages/shared/src/index.ts` currently exports `WebhookDeliveryStatus` from TWO sources:
- Line 6: `export * from './types/webhook-delivery'` (re-exports the type from types file)
- Line 60: `export { WEBHOOK_DELIVERY_STATUS, type WebhookDeliveryStatus } from './constants/webhook-delivery-status'`

After fixing `types/webhook-delivery.ts` to re-export from constants, both lines export the same type. Remove the explicit `type WebhookDeliveryStatus` from line 60 to eliminate redundancy:
```typescript
// Line 60: change to:
export { WEBHOOK_DELIVERY_STATUS } from './constants/webhook-delivery-status';
```
The type is already re-exported via the star export on line 6 → types/webhook-delivery.ts → constants/webhook-delivery-status.ts.

#### 2. Replace Local CATEGORY_LABELS in notifications-tab
**File**: `apps/web/src/components/settings/notifications-tab.tsx`
**Changes**: Delete lines 30-42 (local `CATEGORY_LABELS`) and import from shared.

```typescript
import { CATEGORY_LABELS } from '@tinyops/shared';
```

Remove the local constant entirely. The shared version has all 14 categories with consistent labels.

**Note on ordering**: The component iterates over `CATEGORY_LABELS` keys to render the preference toggles. The shared constant's key order is: security, billing, approvals, pr_health, rule_alerts, cost_guard, deploy_safety, integration_issues, policy_violations, data_availability, team_updates, system_alerts, ownership_transfer, product_updates. This is a sensible grouping (operational categories first, informational last). If the component currently renders them in its own order, verify that the shared order still makes sense visually. The 3 new categories (data_availability, ownership_transfer, product_updates) appear naturally at the end of their respective groups in the shared constant.

#### 3. Replace Local CATEGORY_LABELS in notification shortcuts hook
**File**: `apps/web/src/hooks/use-notification-shortcuts.ts`
**Changes**: Delete lines 7-19 (local `CATEGORY_LABELS`) and import from shared.

```typescript
import { CATEGORY_LABELS } from '@tinyops/shared';
```

**Note**: This hook's local labels use abbreviated forms (e.g., `'Team'` for team_updates, `'Integrations'` for integration_issues) because they appear in toast messages like `"5 Team notifications marked as read"`. The shared labels are slightly longer (`'Team Updates'`, `'Integration Issues'`). This produces toast messages like `"5 Team Updates notifications marked as read"` — acceptable; consistency across the app outweighs slightly shorter toasts.

#### 3b. Replace Local CATEGORY_LABELS in unsubscribe page
**File**: `apps/web/src/app/unsubscribe/[token]/page.tsx`
**Changes**: Delete the local `CATEGORY_LABELS` definition at line 20 and import from shared.

```typescript
import { CATEGORY_LABELS } from '@tinyops/shared';
```

This is the third web file that duplicates CATEGORY_LABELS locally (referenced in the issue as "3 web files duplicate CATEGORY_LABELS").

#### 4. Fix validCategories in notification trigger processor
**File**: `apps/api/src/modules/notifications/notification-trigger.processor.ts`
**Changes**: Replace hardcoded array at lines 645-649 with derivation from the shared constant.

```typescript
import { NOTIFICATION_CATEGORIES } from '@tinyops/shared';

// Replace the hardcoded array:
const validCategories = Object.values(NOTIFICATION_CATEGORIES);
```

#### 5. Add `failed` and `pending` to webhook delivery log UI
**File**: `apps/web/src/components/rules/webhook-delivery-log.tsx`
**Changes**: The `statusConfig` object (lines 13-20) only maps 6 statuses. After widening the type, `failed` and `pending` deliveries would fall back to `statusConfig.rejected` (line 96: `?? statusConfig.rejected`), showing incorrect icon/color/label. Add the missing entries:

```typescript
const statusConfig: Record<string, { icon: typeof CheckCircle; badge: 'success' | 'danger' | 'warning' | 'default'; label: string; helpText?: string }> = {
  accepted: { icon: CheckCircle, badge: 'success', label: 'Accepted' },
  rejected: { icon: XCircle, badge: 'danger', label: 'Rejected' },
  failed: { icon: XCircle, badge: 'danger', label: 'Failed', helpText: 'The webhook delivery failed. Check the target endpoint is reachable and returning 2xx responses.' },
  pending: { icon: Clock, badge: 'warning', label: 'Pending', helpText: 'This delivery is queued and will be sent shortly.' },
  rate_limited: { icon: Clock, badge: 'warning', label: 'Rate Limited', helpText: 'This rule is receiving too many webhooks. Consider reducing webhook frequency.' },
  throttled_degraded: { icon: AlertTriangle, badge: 'warning', label: 'Throttled (System)', helpText: 'This delivery was temporarily slowed due to a brief system update. Your webhook was still received. No action needed — this resolves automatically.' },
  disabled: { icon: MinusCircle, badge: 'default', label: 'Disabled', helpText: 'Enable this rule to start processing webhooks.' },
  duplicate: { icon: Copy, badge: 'default', label: 'Duplicate', helpText: 'This webhook was already processed. Your service may be retrying — TinyOps handled it correctly.' },
};
```

This ensures all 8 statuses have proper visual representation. `failed` gets a red danger badge (distinct from `rejected` which implies the webhook was intentionally refused), and `pending` gets a warning-style amber indicator.

#### 6. Verify shared package exports
**File**: `packages/shared/src/index.ts` (or barrel file)
**Changes**: Ensure `CATEGORY_LABELS`, `NOTIFICATION_CATEGORIES`, and `WebhookDeliveryStatus` (from constants) are all exported. Already verified: line 62 exports notification-categories, line 6 will export the corrected type via types/webhook-delivery.ts.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- Verify `WebhookDeliveryStatus` type accepts all 8 values (TypeScript compilation test)
- Verify notification-trigger.processor accepts all 14 categories

#### Integration Tests:
- Existing tests in `notifications-tab` and `notification-trigger.processor` should continue passing with the same behavior

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm tsc --noEmit` passes across all packages (type widening doesn't break consumers)
- [ ] `pnpm lint` passes
- [ ] Existing tests pass

#### Manual Verification:
- [ ] Notification preferences page shows all 14 categories in a sensible order
- [ ] Webhook delivery log displays `failed` status with red "Failed" badge (not falling back to "Rejected")
- [ ] Webhook delivery log displays `pending` status with amber "Pending" badge and clock icon

---

## Phase 2: Replace Hardcoded Strings with Existing Constants

### Overview
Replace all raw string literals where a shared constant already exists: approval statuses, webhook delivery statuses in policy controller, and notification update sources.

### Implementation:

#### 1. Replace raw strings in approvals service
**File**: `apps/api/src/modules/approvals/approvals.service.ts`
**Changes**: Import `APPROVAL_STATUS` and replace all 50+ hardcoded status strings.

```typescript
import { APPROVAL_STATUS } from '@tinyops/shared';

// Replace patterns like:
// status: 'pending' → status: APPROVAL_STATUS.PENDING
// status: 'approved' → status: APPROVAL_STATUS.APPROVED
// status: 'denied' → status: APPROVAL_STATUS.DENIED
// status: 'expired' → status: APPROVAL_STATUS.EXPIRED
// status: 'cancelled' → status: APPROVAL_STATUS.CANCELLED
// status: 'approved_execution_failed' → status: APPROVAL_STATUS.APPROVED_EXECUTION_FAILED
// status: 'retrying' → status: APPROVAL_STATUS.RETRYING
// status: 'superseded' → status: APPROVAL_STATUS.SUPERSEDED
```

Also replace in `approvals.service.test.ts` for consistency. Same find-and-replace patterns.

#### 2. Replace raw strings in policy-webhook controller
**File**: `apps/api/src/modules/policies/policy-webhook.controller.ts`
**Changes**: Import `WEBHOOK_DELIVERY_STATUS` and replace 10+ raw strings.

```typescript
import { WEBHOOK_DELIVERY_STATUS } from '@tinyops/shared';

// Replace patterns:
// status: 'rejected' → status: WEBHOOK_DELIVERY_STATUS.REJECTED
// status: 'duplicate' → status: WEBHOOK_DELIVERY_STATUS.DUPLICATE
// status: 'accepted' → status: WEBHOOK_DELIVERY_STATUS.ACCEPTED
// status: 'throttled_degraded' → status: WEBHOOK_DELIVERY_STATUS.THROTTLED_DEGRADED
// status: 'rate_limited' → status: WEBHOOK_DELIVERY_STATUS.RATE_LIMITED
```

#### 3. Replace raw 'authenticated' strings in notifications service
**File**: `apps/api/src/modules/notifications/notifications.service.ts`
**Changes**: The import of `NOTIFICATION_UPDATE_SOURCES` already exists (line 14). Replace raw `'authenticated'` at lines 375, 390, 415, 432 with the constant.

```typescript
// Lines 375, 390, 415, 432:
// options?.source ?? 'authenticated'
// →
// options?.source ?? NOTIFICATION_UPDATE_SOURCES.AUTHENTICATED
```

Line 605 (`if (current.updatedVia === 'authenticated')`) should also use the constant:
```typescript
if (current.updatedVia === NOTIFICATION_UPDATE_SOURCES.AUTHENTICATED)
```

Line 622 already uses the constant correctly — no change needed there.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- Existing approval service tests should pass unchanged (string values are identical)
- Existing policy-webhook tests should pass unchanged

#### Integration Tests:
- No new tests needed — this is a mechanical refactor with identical runtime values

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm tsc --noEmit` passes
- [ ] `pnpm lint` passes
- [ ] All existing tests pass (values unchanged, only references change)
- [ ] `grep -rn "status:.*'pending'\|status:.*'approved'\|status:.*'denied'\|status:.*'expired'" apps/api/src/modules/approvals/approvals.service.ts` returns 0 matches
- [ ] `grep -rn "'rejected'\|'duplicate'\|'accepted'\|'throttled_degraded'\|'rate_limited'" apps/api/src/modules/policies/policy-webhook.controller.ts` returns 0 matches

#### Manual Verification:
- [ ] Approval flows work identically (create, approve, deny, expire)

---

## Phase 3: Create Missing Constants and Extract Magic Numbers

### Overview
Create new shared constants for failed-operation statuses and billing timing. Extract dunning email config to a single location. Fix the deletion-purge processor to use the existing `DELETION_REQUEST_STATUS` constant consistently.

### Implementation:

#### 1. Create FAILED_OPERATION_STATUS constant
**File**: `packages/shared/src/constants/failed-operation-status.ts` (new file)

```typescript
export const FAILED_OPERATION_STATUS = {
  OPEN: 'open',
  RESOLVED: 'resolved',
  DISMISSED: 'dismissed',
} as const;

export type FailedOperationStatus = (typeof FAILED_OPERATION_STATUS)[keyof typeof FAILED_OPERATION_STATUS];
```

Export from the shared package barrel file.

#### 2. Replace raw strings in failed-operations service and related files
**File**: `apps/api/src/modules/system/failed-operations.service.ts`
**Changes**: Import and use `FAILED_OPERATION_STATUS` at lines 61, 73, 80, 118, 130.

```typescript
import { FAILED_OPERATION_STATUS } from '@tinyops/shared';

// Line 61: eq(failedOperations.status, 'open')
// → eq(failedOperations.status, FAILED_OPERATION_STATUS.OPEN)

// Line 73: status: resolvedBy === 'dismiss' ? 'dismissed' : 'resolved'
// → status: resolvedBy === 'dismiss' ? FAILED_OPERATION_STATUS.DISMISSED : FAILED_OPERATION_STATUS.RESOLVED

// Line 80, 118: eq(failedOperations.status, 'open')
// → eq(failedOperations.status, FAILED_OPERATION_STATUS.OPEN)

// Line 130: sql`... IN ('resolved', 'dismissed')`
// → use inArray(failedOperations.status, [FAILED_OPERATION_STATUS.RESOLVED, FAILED_OPERATION_STATUS.DISMISSED])
// (Prefer Drizzle's inArray over raw sql template for type safety)
```

**File**: `apps/api/src/modules/system/operations-retry.service.ts`
**Changes**: Import and use `FAILED_OPERATION_STATUS` at line 31.

```typescript
import { FAILED_OPERATION_STATUS } from '@tinyops/shared';

// Line 31: eq(failedOperations.status, 'open')
// → eq(failedOperations.status, FAILED_OPERATION_STATUS.OPEN)
```

**File**: `apps/api/src/modules/system/operations-health.controller.ts`
**Changes**: Import and use `FAILED_OPERATION_STATUS` at line 51.

```typescript
import { FAILED_OPERATION_STATUS } from '@tinyops/shared';

// Line 51: { status: 'open', limit: 50 }
// → { status: FAILED_OPERATION_STATUS.OPEN, limit: 50 }
```

**File**: `apps/api/src/modules/system/failed-operations-cleanup.processor.ts`
**Changes**: Import and use `FAILED_OPERATION_STATUS` at line 24. This file uses a raw `sql` template (not Drizzle query builder), so use sql interpolation rather than `inArray()`:

```typescript
import { FAILED_OPERATION_STATUS } from '@tinyops/shared';

// Line 24: WHERE ${failedOperations.status} IN ('resolved', 'dismissed')
// → WHERE ${failedOperations.status} IN (${FAILED_OPERATION_STATUS.RESOLVED}, ${FAILED_OPERATION_STATUS.DISMISSED})
```

#### 3. Fix deletion-purge processor to use constant consistently
**File**: `apps/api/src/modules/deletion/deletion-purge.processor.ts`
**Changes**: Lines 132-138 (org purge) use raw strings while lines 170-192 (user purge) correctly use `DELETION_REQUEST_STATUS`. Fix the org purge path:

```typescript
// Line 133: status: 'completed' → status: DELETION_REQUEST_STATUS.COMPLETED
// Line 138: eq(deletionRequests.status, 'pending') → eq(deletionRequests.status, DELETION_REQUEST_STATUS.PENDING)
```

The import of `DELETION_REQUEST_STATUS` already exists (used in user purge path).

#### 4. Extract timing and dunning constants
**File**: `packages/shared/src/constants/timing.ts` (new file)

```typescript
export const TIME_MS = {
  ONE_DAY: 86_400_000,
} as const;
```

**File**: `packages/shared/src/constants/dunning.ts` (new file)

```typescript
export const DUNNING_SCHEDULE = {
  DAY_3: { type: 'day3', delay: 3 },
  DAY_7: { type: 'day7', delay: 7 },
  DAY_12: { type: 'day12', delay: 12 },
} as const;

export type DunningEmailType = (typeof DUNNING_SCHEDULE)[keyof typeof DUNNING_SCHEDULE]['type'];
```

Note: The property is named `delay` (not `delayDays`) to match the existing destructuring pattern in `dunning-verification.cron.ts:65` which does `for (const { type, delay } of emailTypes)`. Using the same shape avoids breaking the existing destructuring.

Separated into two files: `TIME_MS` is a generic timing constant used across billing, team, and integrations modules (not billing-specific). `DUNNING_SCHEDULE` is billing-specific.

Export both from the shared package barrel file (`packages/shared/src/index.ts`):
```typescript
export * from './constants/timing';
export * from './constants/dunning';
```

#### 5. Replace magic number in billing service
**File**: `apps/api/src/modules/billing/billing.service.ts`
**Changes**: Import `TIME_MS` and `DUNNING_SCHEDULE`, replace at lines 613, 618, 623, 828.

```typescript
import { TIME_MS, DUNNING_SCHEDULE } from '@tinyops/shared';

// Lines 613, 618, 623:
// { delay: 3 * 86400000, ... }
// → { delay: DUNNING_SCHEDULE.DAY_3.delay * TIME_MS.ONE_DAY, ... }
// Similarly for day7 and day12

// Line 828 (retry date calculation):
// Date.now() + 3 * 86400000
// → Date.now() + DUNNING_SCHEDULE.DAY_3.delay * TIME_MS.ONE_DAY
```

#### 6. Replace magic number in dunning-verification cron
**File**: `apps/api/src/modules/billing/dunning-verification.cron.ts`
**Changes**: Import `TIME_MS` and `DUNNING_SCHEDULE`, replace at lines 57, 85.

```typescript
import { TIME_MS, DUNNING_SCHEDULE } from '@tinyops/shared';

// Line 57 (emailTypes array):
// Replace hardcoded array with Object.values(DUNNING_SCHEDULE)
const emailTypes = Object.values(DUNNING_SCHEDULE);

// Line 85 (delay calculation):
// delay * 86400000 → delay * TIME_MS.ONE_DAY
// (The destructured `delay` from DUNNING_SCHEDULE entries is in days, matching the existing pattern)
```

#### 7. Replace magic number in team service
**File**: `apps/api/src/modules/team/team.service.ts`
**Changes**: Import `TIME_MS`, replace at line 924.

```typescript
import { TIME_MS } from '@tinyops/shared';

// Line 924: Date.now() - 30 * 86400000
// → Date.now() - 30 * TIME_MS.ONE_DAY
```

#### 8. Replace magic number in integrations service
**File**: `apps/api/src/modules/integrations/integrations.service.ts`
**Changes**: Import `TIME_MS`, replace at line 680.

```typescript
import { TIME_MS } from '@tinyops/shared';

// Line 680: Date.now() - 30 * 86400000
// → Date.now() - 30 * TIME_MS.ONE_DAY
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- Existing billing tests at `billing.service.test.ts` should pass (values identical)
- Existing team service tests should pass
- Add a simple unit test for the new constants file verifying values match expected

#### Integration Tests:
- No new integration tests — mechanical refactor with identical values

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm tsc --noEmit` passes
- [ ] `pnpm lint` passes
- [ ] All existing tests pass
- [ ] `grep -r "86400000" apps/api/src/modules/billing/billing.service.ts` returns 0 matches
- [ ] `grep -r "86400000" apps/api/src/modules/billing/dunning-verification.cron.ts` returns 0 matches
- [ ] `grep -rn "'open'\|'resolved'\|'dismissed'" apps/api/src/modules/system/failed-operations.service.ts` returns 0 matches
- [ ] `grep -rn "'open'\|'resolved'\|'dismissed'" apps/api/src/modules/system/operations-retry.service.ts` returns 0 matches
- [ ] `grep -rn "'open'" apps/api/src/modules/system/operations-health.controller.ts` returns 0 matches

#### Manual Verification:
- [ ] Billing flows function identically (dunning emails scheduled at correct intervals)

---

## Phase 4: Other Consistency Fixes

### Overview
Fix scheduler status semantics for webhook rules, add missing 503 to exception filter, replace direct `process.env` with `appConfig`, and extract the verify URL map.

### Implementation:

#### 1. Fix scheduler status for webhook rules (QR-014)
**File**: `apps/api/src/modules/rules/rules.service.ts`
**Changes**: In `registerRestoredRules` (line 862-869), webhook rules are skipped with `continue` (line 863) but their `schedulerStatus` was set to `'pending_registration'` at line 857-859 (which only targets non-webhook rules — this is already correct). However, the broader issue is line 867: rules with invalid trigger type get marked `'registered'` when they should be `'not_applicable'`.

```typescript
// Line 867-869:
// logger.warn(..., 'marking as registered (nothing to schedule)');
// await this.updateSchedulerStatus(rule.id, 'registered');
// →
// logger.warn(..., 'marking as not_applicable (nothing to schedule)');
// await this.updateSchedulerStatus(rule.id, 'not_applicable');
```

**Schema verification (already done)**: `packages/db/src/schema/rules.ts:42` defines `schedulerStatus` as `varchar('scheduler_status', { length: 30 }).default('registered').notNull()`. It's a varchar — any string up to 30 chars is valid. `'not_applicable'` (14 chars) fits.

**Note on column default**: The schema default is `'registered'`. This means new webhook rules created via INSERT will get `'registered'` as their schedulerStatus unless explicitly set. The issue only asks us to fix `registerRestoredRules` (where invalid-trigger rules were incorrectly marked), NOT to change the creation flow. Changing the schema default or the rule creation logic is out of scope for #403 but is noted here: if webhook rules should always be `'not_applicable'`, that's a separate change to the `createRule` method. For this fix, we only change the restoration/audit path.

#### 2. Add 503 to STATUS_TO_CODE map (QR-014)
**File**: `apps/api/src/common/exception-filter.ts`
**Changes**: Add the missing 503 mapping at line 26.

```typescript
const STATUS_TO_CODE: Record<number, ErrorCode> = {
  400: 'VALIDATION_FAILED',
  401: 'SESSION_EXPIRED',
  402: 'PAYMENT_REQUIRED',
  403: 'FORBIDDEN',
  404: 'NOT_FOUND',
  409: 'CONFLICT',
  410: 'GONE',
  429: 'RATE_LIMITED',
  503: 'SERVICE_UNAVAILABLE',  // Added
};
```

**Verified**: `'SERVICE_UNAVAILABLE'` is already defined in `packages/shared/src/constants/error-codes.ts:12` as a valid `ErrorCode` value. No type changes needed.

#### 3. Replace process.env in email provider (QR-013)
**File**: `apps/api/src/modules/integrations/providers/email.provider.ts`
**Changes**: Add `resendApiKey` and `emailApiKey` to `appConfig`, then use them.

First, update `apps/api/src/common/app-config.ts`:
```typescript
// Add to appConfig object:
get resendApiKey(): string | undefined {
  return process.env.RESEND_API_KEY;
},
get emailApiKey(): string | undefined {
  return process.env.EMAIL_API_KEY;
},
```

Then update `email.provider.ts:57`:
```typescript
import { appConfig } from '../../../common/app-config';

// Line 57:
// const apiKey = process.env.RESEND_API_KEY ?? process.env.EMAIL_API_KEY;
// →
const apiKey = appConfig.resendApiKey ?? appConfig.emailApiKey;
```

#### 4. Replace process.env in credential-encryption (QR-013)
**File**: `apps/api/src/modules/integrations/credential-encryption.ts`
**Changes**: Add `encryptionKey` to `appConfig`, then use it.

First, update `apps/api/src/common/app-config.ts`:
```typescript
// Add to appConfig object:
get encryptionKey(): string | undefined {
  return process.env.ENCRYPTION_KEY;
},
```

Then update `credential-encryption.ts:8`:
```typescript
import { appConfig } from '../../common/app-config';

// Line 8:
// const key = process.env.ENCRYPTION_KEY;
// →
const key = appConfig.encryptionKey;
```

#### 5. Extract verify URL map from integrations service
**File**: `apps/api/src/modules/integrations/integrations.service.ts`
**Changes**: Extract the hardcoded verify URL map at line 567-570 to a constant.

Create a constant near the top of the file (or in a local constants file):
```typescript
const PROVIDER_VERIFY_URLS: Record<string, string> = {
  github: 'https://api.github.com/user',
  vercel: 'https://api.vercel.com/v2/user',
};
```

Then reference it at line 567:
```typescript
// const verifyUrls: Record<string, string> = { ... };
// →
const verifyUrl = PROVIDER_VERIFY_URLS[providerName];
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- Verify `STATUS_TO_CODE[503]` equals `'SERVICE_UNAVAILABLE'`
- Verify `appConfig.encryptionKey` reads from `process.env.ENCRYPTION_KEY`
- Verify `appConfig.resendApiKey` reads from `process.env.RESEND_API_KEY`

#### Integration Tests:
- Existing scheduler tests should pass (only invalid-trigger rules affected)
- Exception filter tests should pass with new 503 mapping

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm tsc --noEmit` passes
- [ ] `pnpm lint` passes
- [ ] All existing tests pass
- [ ] `grep -r "process.env" apps/api/src/modules/integrations/providers/email.provider.ts` returns 0 matches
- [ ] `grep -r "process.env" apps/api/src/modules/integrations/credential-encryption.ts` returns 0 matches

#### Manual Verification:
- [ ] Integration connection verification still works (GitHub, Vercel)
- [ ] Email provider credential validation still works

---

## Phase 5: Dead Code Removal

### Overview
Remove two unused private methods that add cognitive load without providing value.

### Implementation:

#### 1. Remove serializeRule
**File**: `apps/api/src/modules/rules/rules.service.ts`
**Changes**: Delete lines 156-189 (the entire `private serializeRule` method). Verified via grep that it's never called anywhere.

#### 2. Remove deleteRedis
**File**: `apps/api/src/modules/auth/revocation-store.service.ts`
**Changes**: Delete lines 137-144 (the entire `private async deleteRedis` method). Verified via grep that it's defined but never called.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- No tests reference these methods (they're private and unused)
- All existing tests should pass after removal

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm tsc --noEmit` passes (no references to deleted methods)
- [ ] `pnpm lint` passes
- [ ] All existing tests pass
- [ ] `grep -r "serializeRule" apps/api/src/modules/rules/` returns 0 matches
- [ ] `grep -r "deleteRedis" apps/api/src/modules/auth/` returns 0 matches

#### Manual Verification:
- [ ] N/A — dead code removal has no runtime effect

---

## Testing Strategy

Tests are integrated into each phase above. The approach for this issue is:

1. **Existing tests are the primary safety net** — since we're replacing string values with constants that hold the same strings, all existing tests should pass without modification.
2. **TypeScript compiler is the secondary safety net** — type widening in Phase 1 may surface places that exhaustively switch on the old 6-value type; these would be compile errors (desirable — they show places that need to handle `failed`/`pending`).
3. **New constants get simple existence/value tests** — verify the constant values match expected strings.
4. **No new integration tests needed** — this is a mechanical refactor; the runtime behavior is identical.

Run after each phase:
```bash
pnpm tsc --noEmit
pnpm lint
pnpm test
```

## Performance Considerations

None. This is a compile-time/import-time change. No runtime performance impact — constants are inlined by the bundler, and the string values are identical.

## Quality Rules Compliance (REQUIRED)

| Rule | Relevant? | How Satisfied |
|------|-----------|---------------|
| QR-001: No sequential loop updates | No | N/A — no DB updates added |
| QR-002: All queries must have limits | No | N/A — no new queries |
| QR-003: No raw parseInt | No | N/A — no parsing changes |
| QR-004: JSONB typed access | No | N/A — no JSONB access changes |
| QR-005: Rate limiting fail closed | No | N/A — no rate limit changes |
| QR-006: Dedup respects TTL | No | N/A — no dedup changes |
| QR-007: Token format validation | No | N/A — no token changes |
| QR-008: Public endpoints rate limited | No | N/A — no endpoint changes |
| QR-009: Fire-and-forget error logging | No | N/A — no async changes |
| QR-010: Loops must have timeouts | No | N/A — no loop changes |
| QR-011: DB commit before side-effects | No | N/A — no transaction changes |
| QR-012: No hardcoded string literals | **Yes** | **This is the primary rule being satisfied.** All phases replace raw strings with shared constants |
| QR-013: Use centralized config | **Yes** | Phase 4 moves `process.env.ENCRYPTION_KEY`, `RESEND_API_KEY`, `EMAIL_API_KEY` into `appConfig` |
| QR-014: Never conflate distinct states | **Yes** | Phase 4 fixes webhook rules getting `'registered'` when they should be `'not_applicable'`; Phase 1 fixes missing `'failed'`/`'pending'` from type |

## Migration Notes

No database migrations required. All changes are code-level:
- Type widening is backwards-compatible (adds values, doesn't remove)
- Constant extraction preserves identical runtime string values
- Dead code removal has no runtime effect

## References

- Original issue: GitHub #403
- Audit that found these: `docs/context/audits/2026-05-12-deep-backend-audit.md`
- Quality rules: `docs/context/quality-rules.md` (QR-012, QR-013, QR-014)
- Audit baseline: `docs/context/audit-baseline.md` (tracked as #403)
- Related tracked issues: #343 (process.env centralization), #344 (dead code), #370 (cross-module consistency), #388 (type safety)
