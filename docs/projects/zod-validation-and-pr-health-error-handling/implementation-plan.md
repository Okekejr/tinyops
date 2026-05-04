## AI Context Summary

- **Purpose**: Replace manual validation in 4 controllers with Zod schemas, fix silent error handling in PR Health frontend, add snooze duration picker
- **Use When**: Implementing issue #255 and the consumer/UX review findings
- **Key Components**: notifications.controller, pr-health.controller, policy-webhook-settings.controller, controller-schemas, pr-health page, pr-health settings page, alert-card, notification-bell, snooze-popover
- **Critical Dependencies**: `packages/shared/src/validation/controller-schemas.ts`, `apps/api/src/common/validate.ts`, `apps/web/src/lib/error-toast.ts`
- **Common Patterns**: `validate(schema, body)` helper, `showErrorToast(error)`, `toast.success()`, QuickFreezePopover for duration picker
- **Related Files**: `apps/web/src/components/schedules/quick-freeze-popover.tsx` (pattern reference)

# Zod Validation Migration + PR Health Error Handling

**Issue**: [#255](https://github.com/Okekejr/tinyops/issues/255)
**Branch**: `fix/issue-255`

## Skills To Be Used

- **manage-tests**: Use in Phase 1 for schema unit tests and Phase 4 for integration verification

## Overview

Four API controllers use manual `parseInt`/`typeof`/`Number()` validation instead of the established Zod schema pattern. Three reviews (business, UX, consumer) confirmed this is cheap to fix (~80% of schemas already exist) and uncovered two additional user-facing bugs: PR Health snooze/dismiss and threshold save silently swallow errors with zero user feedback.

This plan addresses all findings: backend schema migration, frontend error handling, and a snooze duration picker.

## Current State Analysis

### Backend - Manual Validation

| Controller | Route | Validation Style | Schema Exists? |
|---|---|---|---|
| `notifications.controller.ts:84-107` | `PATCH /api/notifications/quiet-hours` | `parseInt` + `typeof` + `Intl.DateTimeFormat` (24 lines) | YES: `quietHoursSchema` |
| `pr-health.controller.ts:88` | `POST /api/pr-health/findings/:id/snooze` | `!body.days \|\| body.days < 1` | NO |
| `pr-health.controller.ts:105-107` | `PUT /api/pr-health/rules/:ruleId/threshold` | `=== undefined \|\| === null \|\| < 0` | NO |
| `policy-webhook-settings.controller.ts:68-69` | `POST /api/policy-webhooks/rotate-secret` | `Number()` + silent default to 24 | YES: `rotateSecretSchema` (has `.catch(24)`) |
| `policy-webhook-settings.controller.ts:150` | `POST /api/policy-webhooks/re-evaluate` | No validation at all | YES: `reEvaluateSchema` |
| `policy-webhook-settings.controller.ts:182` | `PUT /api/policy-webhooks/alert-config` | No validation at all | YES: `alertConfigSchema` |

### Key Discoveries

- `validate()` helper at `apps/api/src/common/validate.ts` returns structured `{ code: 'VALIDATION_FAILED', details: { fields: { fieldName: message } } }` errors
- `notifications.controller.ts:23` already imports `validate` and `apps/api/src/common/validate.ts:210` already uses it for preference updates
- Frontend `formatError.ts:6-14` already extracts field-specific errors from `VALIDATION_FAILED` responses
- `showErrorToast()` in `apps/web/src/lib/error-toast.ts` handles all error codes including retry actions
- `rotateSecretSchema` line 56 has `.catch(24)` which silently defaults invalid input instead of rejecting

### Frontend - Silent Error Handling

| Component | Handler | Issue |
|---|---|---|
| `pr-health/page.tsx:185-188` | `handleSnooze` | No try/catch, no toast, no loading state |
| `pr-health/page.tsx:190-193` | `handleDismiss` | No try/catch, no toast, no loading state |
| `pr-health/settings/page.tsx:87-88` | `handleSave` catch block | Empty catch, error silently swallowed |

### Frontend - Hardcoded Snooze Duration

- `pr-health/page.tsx:186`: `apiClient.snoozeFinding(findingId, 3)` always sends 3 days
- `alert-card.tsx:59`: Button text says "Snooze 3d" with no choice
- `notification-bell.tsx:133`: Button says "Snooze" with no duration option
- Backend accepts any positive integer via `body.days`

## What We're NOT Doing

- Changing the `ThresholdSlider` component (range input already prevents invalid values client-side)
- Adding client-side Zod validation for these forms (server-side is sufficient; inputs are already constrained)
- Modifying the quiet hours frontend (it already has solid error recovery with "Not saved. Retry")
- Modifying the webhook settings frontend (it already has toast.error on failure)
- Adding numeric input alongside threshold sliders (out of scope, marginal value)
- Wiring up `duplicatePolicySchema` (tracked in the input-validation-standardization project)
- Expanding snooze to non-stale-PR rule types (backend API currently only supports stale_pr snooze)
- Differentiating "no findings" vs "all snoozed/dismissed" empty states (separate UX improvement)

## Implementation Approach

Four phases, each independently testable:

1. **Backend schemas** - Add 2 missing schemas, fix `rotateSecretSchema`, add tests
2. **Backend controller migration** - Wire `validate()` into all 6 endpoints, delete manual validation
3. **Frontend error handling** - Add try/catch + toast to PR Health snooze/dismiss/save handlers
4. **Snooze duration picker** - Replace hardcoded 3-day snooze with popover (1d/3d/7d/14d)

---

## Phase 1: Add Missing Schemas + Fix Existing

### Overview
Add `snoozeFindingSchema` and `updateThresholdSchema` to the shared validation package. Remove `.catch(24)` from `rotateSecretSchema` so invalid grace period values produce errors instead of silent defaults.

### Implementation

#### 1. Add schemas
**File**: `packages/shared/src/validation/controller-schemas.ts`

After `confirmAvatarSchema` (line 53), before `rotateSecretSchema` (line 55), add:

```typescript
export const snoozeFindingSchema = z.object({
  days: z.coerce.number({ invalid_type_error: 'Snooze duration must be a number' }).int('Snooze duration must be a whole number').min(1, 'Snooze duration must be at least 1 day').max(365, 'Snooze duration cannot exceed 1 year'),
});

export const updateThresholdSchema = z.object({
  value: z.preprocess(
    (v) => (v === null || v === undefined ? undefined : v),
    z.coerce.number({ invalid_type_error: 'Threshold must be a number' }).min(0, 'Threshold cannot be negative').max(10000, 'Threshold cannot exceed 10,000'),
  ),
});
```

> **Note on `z.coerce.number()`**: `Number(null)` returns `0` and `Number(undefined)` returns `NaN`. For `snoozeFindingSchema` (no preprocess): `null` coerces to `0`, fails `.min(1)`. For `updateThresholdSchema` (has `z.preprocess`): `null` is converted to `undefined` first, then `Number(undefined)` returns `NaN`, which fails type validation — so `null` is correctly rejected even with `.min(0)`. `undefined` always coerces to `NaN` and fails. `.default()` only fires for `undefined`, not `null`.
>
> **Note on `invalid_type_error`**: This project uses `zod@3.25.76`. In Zod 3.x, `z.coerce.number({ invalid_type_error: '...' })` applies the custom message when coercion produces `NaN`. The custom messages on `.min()` and `.max()` also work correctly. These error strings surface directly in user-facing toasts via `formatError`, so they should read as helpful sentences.

#### 2. Fix rotateSecretSchema
**File**: `packages/shared/src/validation/controller-schemas.ts:56`

Change:
```typescript
export const rotateSecretSchema = z.object({
  gracePeriodHours: z.coerce.number().min(1).max(168).catch(24),
});
```
To:
```typescript
export const rotateSecretSchema = z.object({
  gracePeriodHours: z.coerce.number({ invalid_type_error: 'Grace period must be a number' }).min(1, 'Grace period must be at least 1 hour').max(168, 'Grace period cannot exceed 168 hours (7 days)').default(24),
});
```

This changes behavior: `.catch(24)` silently accepts `500` and returns `24`. `.default(24)` only applies when the field is `undefined` (omitted). Invalid values like `500` or `"abc"` will now produce a `VALIDATION_FAILED` error.

> **Edge case**: `null` input coerces to `0` via `Number(null)`, which fails `.min(1)` — this is correct (reject, not default). Only truly omitted fields (`undefined`) get the default of 24. This is a tightening from the old `.catch(24)` which silently accepted any invalid value.

### Tests (TDD)
**File**: `packages/shared/src/validation/controller-schemas.test.ts`

**Step 1**: Update the import statement (lines 2-12) to add the new schemas:
```typescript
import {
  analyticsPeriodSchema,
  billingCheckoutSchema,
  quietHoursSchema,
  bulkPolicyActionSchema,
  markReadSchema,
  avatarPresignSchema,
  confirmAvatarSchema,
  rotateSecretSchema,
  alertConfigSchema,
  snoozeFindingSchema,
  updateThresholdSchema,
} from './controller-schemas';
```

**Step 2**: Add test suites after existing tests (after line 154):

```typescript
describe('snoozeFindingSchema', () => {
  it('accepts valid days', () => {
    const result = snoozeFindingSchema.safeParse({ days: 3 });
    expect(result.success).toBe(true);
    if (result.success) expect(result.data.days).toBe(3);
  });

  it('coerces string to number', () => {
    const result = snoozeFindingSchema.safeParse({ days: '7' });
    expect(result.success).toBe(true);
    if (result.success) expect(result.data.days).toBe(7);
  });

  it('rejects zero', () => {
    expect(snoozeFindingSchema.safeParse({ days: 0 }).success).toBe(false);
  });

  it('rejects negative', () => {
    expect(snoozeFindingSchema.safeParse({ days: -1 }).success).toBe(false);
  });

  it('rejects floats', () => {
    expect(snoozeFindingSchema.safeParse({ days: 1.5 }).success).toBe(false);
  });

  it('rejects > 365', () => {
    expect(snoozeFindingSchema.safeParse({ days: 400 }).success).toBe(false);
  });

  it('rejects missing days field', () => {
    expect(snoozeFindingSchema.safeParse({}).success).toBe(false);
  });

  it('rejects null', () => {
    expect(snoozeFindingSchema.safeParse({ days: null }).success).toBe(false);
  });

  it('rejects empty string', () => {
    expect(snoozeFindingSchema.safeParse({ days: '' }).success).toBe(false);
  });
});

describe('updateThresholdSchema', () => {
  it('accepts valid value', () => {
    const result = updateThresholdSchema.safeParse({ value: 5 });
    expect(result.success).toBe(true);
    if (result.success) expect(result.data.value).toBe(5);
  });

  it('accepts zero', () => {
    const result = updateThresholdSchema.safeParse({ value: 0 });
    expect(result.success).toBe(true);
  });

  it('coerces string to number', () => {
    const result = updateThresholdSchema.safeParse({ value: '10' });
    expect(result.success).toBe(true);
    if (result.success) expect(result.data.value).toBe(10);
  });

  it('rejects negative', () => {
    expect(updateThresholdSchema.safeParse({ value: -1 }).success).toBe(false);
  });

  it('rejects values above 10000', () => {
    expect(updateThresholdSchema.safeParse({ value: 10001 }).success).toBe(false);
  });

  it('rejects missing value field', () => {
    expect(updateThresholdSchema.safeParse({}).success).toBe(false);
  });

  it('rejects null', () => {
    expect(updateThresholdSchema.safeParse({ value: null }).success).toBe(false);
  });
});
```

**Step 3**: REPLACE the existing `rotateSecretSchema` describe block (lines 132-144) with:

```typescript
describe('rotateSecretSchema', () => {
  it('accepts valid hours', () => {
    const result = rotateSecretSchema.safeParse({ gracePeriodHours: 48 });
    expect(result.success).toBe(true);
    if (result.success) expect(result.data.gracePeriodHours).toBe(48);
  });

  it('defaults to 24 when omitted', () => {
    const result = rotateSecretSchema.safeParse({});
    expect(result.success).toBe(true);
    if (result.success) expect(result.data.gracePeriodHours).toBe(24);
  });

  it('rejects out-of-range values', () => {
    expect(rotateSecretSchema.safeParse({ gracePeriodHours: 500 }).success).toBe(false);
    expect(rotateSecretSchema.safeParse({ gracePeriodHours: 0 }).success).toBe(false);
  });

  it('rejects null (coerces to 0, fails min)', () => {
    expect(rotateSecretSchema.safeParse({ gracePeriodHours: null }).success).toBe(false);
  });

  it('rejects non-numeric string', () => {
    expect(rotateSecretSchema.safeParse({ gracePeriodHours: 'abc' }).success).toBe(false);
  });
});
```

### Success Criteria

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/shared test` passes
- [ ] New schemas are exported from `packages/shared/src/index.ts` (already re-exports all from `controller-schemas`)
- [ ] `rotateSecretSchema` rejects out-of-range values instead of catching them

#### Manual Verification:
- [ ] `snoozeFindingSchema.safeParse({ days: "abc" })` returns `success: false`
- [ ] `rotateSecretSchema.safeParse({ gracePeriodHours: 500 })` returns `success: false` (not `{ gracePeriodHours: 24 }`)

---

## Phase 2: Migrate Controllers to validate()

### Overview
Replace manual validation in all 6 endpoints with `validate(schema, body)` calls. This deletes ~60 lines of manual checks and replaces them with ~6 one-liner calls.

### Implementation

#### 1. Notifications Controller
**File**: `apps/api/src/modules/notifications/notifications.controller.ts`

Add import (line 24, alongside existing `userNotificationPreferenceSchema` import):
```typescript
import { userNotificationPreferenceSchema, quietHoursSchema } from '@tinyops/shared';
```

Replace lines 74-114 (the entire `updateQuietHours` method):
```typescript
@Patch('quiet-hours')
async updateQuietHours(
  @Req() req: AuthenticatedRequest,
  @Body() body: Record<string, unknown>,
) {
  const data = validate(quietHoursSchema, body);
  await this.notificationsService.updateQuietHours(
    req.user.userId,
    req.user.orgId,
    data,
  );
  return { success: true };
}
```

This removes: `parseInt` calls, manual range checks, `Intl.DateTimeFormat` try/catch (handled by the schema's `VALID_TIMEZONES.has(tz)` refine). The `validate` import already exists at line 23.

Also update import to include `markReadSchema`:
```typescript
import { userNotificationPreferenceSchema, quietHoursSchema, markReadSchema } from '@tinyops/shared';
```

**Bonus: migrate `markRead` endpoint (line 148-156)** — uses manual `Array.isArray(body?.ids) ? body.ids.slice(0, 100) : []` while `markReadSchema` already exists:

Replace lines 148-156:
```typescript
@Post('mark-read')
async markRead(
  @Req() req: AuthenticatedRequest,
  @Body() body: Record<string, unknown>,
) {
  const { ids } = validate(markReadSchema, body);
  await this.notificationsService.markRead(req.user.userId, ids);
  return { success: true };
}
```

After this change, `HttpStatus` import at line 11 is still needed: `markCategoryRead` (line 175) and `updatePreference` (line 206) still use `AppException` with `HttpStatus.BAD_REQUEST`. Keep both imports.

> **Behavioral tightening**: The `quietHoursSchema` validates `start`/`end` as `z.string()`. The old manual code used `parseInt(body.start, 10)` which accepts both `"22"` and `22`. The schema will reject numeric `22` since it expects a string. This is safe: the frontend always sends strings from `<select>` dropdowns. But it's a stricter contract for direct API consumers.
>
> **Timezone validation tightening**: The old code used `Intl.DateTimeFormat(undefined, { timeZone: tz })` which may accept non-standard aliases (e.g., `US/Eastern`). The schema uses `VALID_TIMEZONES.has(tz)` from `Intl.supportedValuesOf('timeZone')` which is a stricter canonical set. Low risk: the frontend populates its dropdown from the same set.

#### 2. PR Health Controller
**File**: `apps/api/src/modules/pr-health/pr-health.controller.ts`

Add two new imports after line 8 (do NOT remove or replace existing imports — `z`, `repoSchema`, and `scanSchema` at lines 2, 10-11 are used by `switchRepo` and `scan` methods):
```typescript
import { snoozeFindingSchema, updateThresholdSchema } from '@tinyops/shared';
import { validate } from '../../common/validate';
```

> **Critical**: The existing `import { z } from 'zod'` (line 2) and local schema definitions `const repoSchema = z.object(...)` / `const scanSchema = z.object(...)` (lines 10-11) must be kept. They are used by `switchRepo` (line 23) and `scan` (line 42) which are NOT being migrated.

Replace snooze method (lines 86-91):
```typescript
@Post('findings/:id/snooze')
async snooze(@Req() req: AuthenticatedRequest, @Param('id') id: string, @Body() body: Record<string, unknown>) {
  const { days } = validate(snoozeFindingSchema, body);
  await this.prHealthService.snoozeFinding(req.user.orgId, id, days);
  return { success: true };
}
```

Replace threshold method (lines 99-109):
```typescript
@Put('rules/:ruleId/threshold')
async updateThreshold(
  @Req() req: AuthenticatedRequest,
  @Param('ruleId') ruleId: string,
  @Body() body: Record<string, unknown>,
) {
  const { value } = validate(updateThresholdSchema, body);
  return this.prHealthService.updateRuleThreshold(req.user.orgId, ruleId, value);
}
```

#### 3. Policy Webhook Settings Controller
**File**: `apps/api/src/modules/policies/policy-webhook-settings.controller.ts`

Add imports after line 23:
```typescript
import { validate } from '../../common/validate';
import { rotateSecretSchema, reEvaluateSchema, alertConfigSchema } from '@tinyops/shared';
```

Replace rotate-secret method body (lines 60-76):
```typescript
@Post('rotate-secret')
@Roles('owner', 'admin')
@HttpCode(200)
@Audit({ action: 'policy_webhook.secret_rotated', resourceType: 'organization' })
async rotateSecret(
  @Req() req: AuthenticatedRequest,
  @Body() body: Record<string, unknown>,
) {
  const { gracePeriodHours } = validate(rotateSecretSchema, body);
  const result = await this.webhookService.rotateSecret(req.user.orgId, gracePeriodHours);
  return {
    newSecret: result.newSecret,
    previousSecretExpiresAt: result.oldSecretExpiresAt.toISOString(),
    gracePeriodHours,
  };
}
```

Replace re-evaluate method body (lines 143-157):
```typescript
@Post('re-evaluate')
@Roles('owner', 'admin')
@HttpCode(200)
@Audit({ action: 'policy_webhook.re_evaluate', resourceType: 'organization' })
async reEvaluate(
  @Req() req: AuthenticatedRequest,
  @Body() body: Record<string, unknown>,
) {
  const data = validate(reEvaluateSchema, body);
  const count = await this.evalQueueService.queueReEvaluation(
    req.user.orgId,
    data.repo,
    data.prNumber,
  );
  return { ok: true, queued: count };
}
```

Replace alert-config method body (lines 171-184):
```typescript
@Put('alert-config')
@Roles('owner', 'admin')
@HttpCode(200)
async updateAlertConfig(
  @Req() req: AuthenticatedRequest,
  @Body() body: Record<string, unknown>,
) {
  const data = validate(alertConfigSchema, body);
  await this.webhookService.updateAlertConfig(req.user.orgId, data);
  return { ok: true };
}
```

After migration, check if `AppException` import (line 20) is still used by other methods in this file. Lines 46-51 (`generateSecret`) still use it, so keep the import.

### Tests (TDD)

No new test files needed. The schemas are tested in Phase 1. The `validate()` helper is already tested. The controller behavior change (structured errors vs flat strings) will be verified manually.

### Success Criteria

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/api build` succeeds (TypeScript compiles)
- [ ] `pnpm --filter @tinyops/shared test` passes
- [ ] `pnpm lint` passes

#### Manual Verification:
- [ ] Sending `{ "days": "abc" }` to `POST /api/pr-health/findings/:id/snooze` returns `{ code: "VALIDATION_FAILED", details: { fields: { days: "Expected number..." } } }`
- [ ] Sending `{ "gracePeriodHours": 500 }` to `POST /api/policy-webhooks/rotate-secret` returns 400 (not silent default to 24)
- [ ] Quiet hours still saves correctly from the frontend UI
- [ ] Webhook rotation still works from the frontend UI

---

## Phase 3: Frontend Error Handling for PR Health

### Overview
Add try/catch + toast feedback to the three silent-failure handlers in PR Health pages. Pattern follows `quick-freeze-popover.tsx` which uses `showErrorToast(e)` and `toast.success()`.

### Implementation

#### 1. PR Health Dashboard - Snooze and Dismiss
**File**: `apps/web/src/app/(dashboard)/dashboard/pr-health/page.tsx`

Add imports (after line 25):
```typescript
import { toast } from 'sonner';
import { showErrorToast } from '@/lib/error-toast';
```

Add state for double-click protection (after the existing `useState` declarations around line 52):
```typescript
const [pendingIds, setPendingIds] = useState<Set<string>>(new Set());
```

Replace `handleSnooze` (lines 185-188):
```typescript
const handleSnooze = async (findingId: string, days = 3) => {
  if (pendingIds.has(findingId)) return;
  const finding = findings.find((f) => f.id === findingId);
  setPendingIds((prev) => new Set(prev).add(findingId));
  try {
    await apiClient.snoozeFinding(findingId, days);
    setFindings((prev) => prev.filter((f) => f.id !== findingId));
    toast.success(finding ? `PR #${finding.prNumber} snoozed for ${days}d` : `Snoozed for ${days}d`);
  } catch (e) {
    showErrorToast(e, {
      onRetry: () => handleSnooze(findingId, days),
    });
  } finally {
    setPendingIds((prev) => { const next = new Set(prev); next.delete(findingId); return next; });
  }
};
```

Replace `handleDismiss` (lines 190-193):
```typescript
const handleDismiss = async (findingId: string) => {
  if (pendingIds.has(findingId)) return;
  const finding = findings.find((f) => f.id === findingId);
  setPendingIds((prev) => new Set(prev).add(findingId));
  try {
    await apiClient.dismissFinding(findingId);
    setFindings((prev) => prev.filter((f) => f.id !== findingId));
    toast.success(finding ? `PR #${finding.prNumber} dismissed` : 'Finding dismissed');
  } catch (e) {
    showErrorToast(e, {
      onRetry: () => handleDismiss(findingId),
    });
  } finally {
    setPendingIds((prev) => { const next = new Set(prev); next.delete(findingId); return next; });
  }
};
```

> **Note on `createPortal`**: This is the first usage of `createPortal` from `react-dom` in the frontend codebase. It is needed to escape the NotificationBell's `overflow-y-auto max-h-80` container which would clip a regular absolutely-positioned child. Reviewers should be aware of this new pattern.

> **Design decisions**:
> - **Pessimistic updates**: `setFindings` is intentionally placed AFTER `await`, not before. The finding stays visible until the API confirms success. This prevents state desync on failure.
> - **Double-click protection**: `pendingIds` set prevents duplicate API calls. The guard returns early if an action is already in-flight for that finding. `finally` always clears the ID.
> - **PR number in toast**: Uses the finding's PR number for disambiguation when rapidly snoozing multiple items.

Note: `handleSnooze` signature changes to accept `days` parameter (defaults to 3 for backwards compatibility). This prepares for Phase 4 where the snooze popover passes different values. Pass `pendingIds` to `AlertCard` and `NotificationBell` so they can dim in-flight items (see Phase 4).

#### 2. PR Health Settings - Threshold Save
**File**: `apps/web/src/app/(dashboard)/dashboard/pr-health/settings/page.tsx`

Add imports (after line 11):
```typescript
import { toast } from 'sonner';
import { showErrorToast } from '@/lib/error-toast';
```

Replace `handleSave` (lines 78-92):
```typescript
const handleSave = async () => {
  setSaving(true);
  let savedCount = 0;
  try {
    const toSave = ruleStates.filter(
      (r) => r.status === 'live' && r.ruleId && r.threshold !== null && r.threshold !== r.defaultThreshold,
    );
    for (const rule of toSave) {
      await apiClient.updateRuleThreshold(rule.ruleId!, rule.threshold!);
      savedCount++;
    }
    setHasChanges(false);
    toast.success('Thresholds saved');
  } catch (e) {
    if (savedCount > 0) {
      toast.warning('Some thresholds saved, but an error occurred. Reloading current values...');
      await loadSettings();
      setHasChanges(false);
    } else {
      showErrorToast(e, { onRetry: handleSave });
    }
  } finally {
    setSaving(false);
  }
};
```

> **Partial failure handling**: If some rules save before the error, the user is told and `loadSettings()` reloads server state so the UI shows accurate values. This avoids the confusing state where some sliders show saved values and others don't.

### Tests (TDD)

Frontend error handling is UI behavior. No unit test changes needed for this phase.

### Success Criteria

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/web build` succeeds
- [ ] `pnpm lint` passes

#### Manual Verification:
- [ ] Click "Snooze 3d" on a finding in PR Health dashboard: green "PR #X snoozed for 3d" toast appears
- [ ] Click "Dismiss" on a finding: green "Finding dismissed" toast appears
- [ ] With network disconnected, click "Snooze 3d": red error toast appears with "Retry" action
- [ ] With network disconnected, click "Save Changes" in PR Health settings: red error toast appears with "Retry" action
- [ ] Finding remains in list when snooze/dismiss fails (state not prematurely updated)
- [ ] Rapidly clicking snooze/dismiss twice on the same finding only fires one API request
- [ ] In PR Health settings, save 3 rules where the 3rd fails: toast says "Some thresholds saved..." and sliders reload to server state
- [ ] Expired token triggers "Session expired" toast with "Sign in" action (via showErrorToast)

---

## Phase 4: Snooze Duration Picker

### Overview
Replace the hardcoded "Snooze 3d" button with a popover offering 1d, 3d, 7d, and 14d options. Pattern modeled after `QuickFreezePopover` from `apps/web/src/components/schedules/quick-freeze-popover.tsx` but much simpler (no custom input, no confirmation step).

### Implementation

#### 1. Create SnoozePopover Component
**File**: `apps/web/src/components/pr-health/snooze-popover.tsx` (new file)

```typescript
'use client';

import { useState, useEffect, useRef, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { motion, AnimatePresence } from 'framer-motion';
import { ChevronDown } from 'lucide-react';

const SNOOZE_OPTIONS = [
  { label: '1 day', days: 1 },
  { label: '3 days', days: 3 },
  { label: '7 days', days: 7 },
  { label: '14 days', days: 14 },
];

interface SnoozePopoverProps {
  onSnooze: (days: number) => void;
  disabled?: boolean;
}

export function SnoozePopover({ onSnooze, disabled }: SnoozePopoverProps) {
  const [isOpen, setIsOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState({ top: 0, left: 0 });

  const updatePosition = useCallback(() => {
    if (!triggerRef.current) return;
    const rect = triggerRef.current.getBoundingClientRect();
    const spaceBelow = window.innerHeight - rect.bottom;
    const menuHeight = 140; // approximate: 4 items * 32px + padding
    const placeAbove = spaceBelow < menuHeight && rect.top > menuHeight;
    setPosition({
      top: placeAbove ? rect.top - menuHeight - 4 : rect.bottom + 4,
      left: Math.max(8, rect.right - 128), // 128 = w-32, clamp to 8px from left edge
    });
  }, []);

  useEffect(() => {
    if (isOpen) {
      requestAnimationFrame(() => {
        const first = menuRef.current?.querySelector('[role="menuitem"]') as HTMLElement;
        first?.focus();
      });
    }
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    updatePosition();
    function handleClickOutside(e: MouseEvent) {
      if (
        triggerRef.current?.contains(e.target as Node) ||
        menuRef.current?.contains(e.target as Node)
      ) return;
      setIsOpen(false);
    }
    function handleEscape(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        setIsOpen(false);
        triggerRef.current?.focus();
      }
    }
    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleEscape);
    window.addEventListener('scroll', updatePosition, true);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleEscape);
      window.removeEventListener('scroll', updatePosition, true);
    };
  }, [isOpen, updatePosition]);

  const handleKeyDown = (e: React.KeyboardEvent, index: number) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      const next = menuRef.current?.querySelectorAll('[role="menuitem"]')[index + 1] as HTMLElement;
      next?.focus();
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      const prev = menuRef.current?.querySelectorAll('[role="menuitem"]')[index - 1] as HTMLElement;
      prev?.focus();
    }
  };

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        disabled={disabled}
        onClick={(e) => { e.stopPropagation(); setIsOpen(!isOpen); }}
        aria-haspopup="menu"
        aria-expanded={isOpen}
        className="inline-flex items-center gap-0.5 text-2xs text-content-tertiary hover:text-content-secondary disabled:opacity-40"
      >
        Snooze
        <ChevronDown className="h-2.5 w-2.5" />
      </button>
      {createPortal(
        <AnimatePresence>
          {isOpen && (
            <motion.div
              ref={menuRef}
              initial={{ opacity: 0, scale: 0.95, y: -4 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: -4 }}
              transition={{ duration: 0.15 }}
              style={{ position: 'fixed', top: position.top, left: position.left, visibility: position.top === 0 ? 'hidden' : 'visible' }}
              className="w-32 max-w-[calc(100vw-2rem)] rounded-lg border border-edge bg-surface-primary shadow-xl py-1 z-[60]"
              role="menu"
              aria-label="Snooze duration options"
            >
              {SNOOZE_OPTIONS.map((opt, i) => (
                <button
                  key={opt.days}
                  type="button"
                  role="menuitem"
                  tabIndex={i === 0 ? 0 : -1}
                  onKeyDown={(e) => handleKeyDown(e, i)}
                  onClick={() => {
                    setIsOpen(false);
                    onSnooze(opt.days);
                  }}
                  className="w-full px-3 py-1.5 text-left text-xs text-content-secondary hover:bg-surface-tertiary hover:text-content-primary transition-colors focus:bg-surface-tertiary focus:text-content-primary focus:outline-none"
                >
                  {opt.label}
                </button>
              ))}
            </motion.div>
          )}
        </AnimatePresence>,
        document.body,
      )}
    </>
  );
}
```

#### 2. Update AlertCard
**File**: `apps/web/src/components/pr-health/alert-card.tsx`

Change the props type and replace the button:

```typescript
import { SnoozePopover } from './snooze-popover';

interface AlertCardProps {
  finding: Finding;
  index: number;
  onSnooze: (findingId: string, days: number) => void;
  onDismiss: (findingId: string) => void;
  pending?: boolean;
}
```

Replace the snooze button (lines 54-61):
```typescript
{f.rule === 'stale_pr' && f.id && (
  <SnoozePopover
    onSnooze={(days) => onSnooze(f.id!, days)}
    disabled={pending}
  />
)}
```

Add visual feedback for pending state — wrap the card root with:
```typescript
className={cn(
  "flex items-start gap-3 py-3 border-b border-edge last:border-0",
  pending && "opacity-50 pointer-events-none",
)}
```

#### 3. Update NotificationBell
**File**: `apps/web/src/components/pr-health/notification-bell.tsx`

Change the prop types to accept `pendingIds` and close the dropdown after snooze/dismiss:

```typescript
import { SnoozePopover } from './snooze-popover';

interface NotificationBellProps {
  findings: Finding[];
  onSnooze: (findingId: string, days: number) => void;
  onDismiss: (findingId: string) => void;
  pendingIds?: Set<string>;
}
```

Replace snooze button (lines 128-135):
```typescript
{f.id && f.rule === 'stale_pr' && (
  <SnoozePopover
    onSnooze={(days) => { setIsOpen(false); onSnooze(f.id!, days); }}
    disabled={pendingIds?.has(f.id)}
  />
)}
```

Also update the dismiss button to close the dropdown:
```typescript
{f.id && (
  <button
    onClick={() => { setIsOpen(false); onDismiss(f.id!); }}
    disabled={pendingIds?.has(f.id)}
    className="text-2xs text-content-tertiary hover:text-content-secondary disabled:opacity-40"
  >
    Dismiss
  </button>
)}
```

> **Portal approach solves z-index/overflow**: The SnoozePopover uses `createPortal(... , document.body)` so the menu renders outside the NotificationBell's `overflow-y-auto max-h-80` scrollable container. This avoids clipping and z-index collision entirely. The portal uses `z-[60]` which is above the NotificationBell's `z-50`.
>
> **Close dropdown after action**: `setIsOpen(false)` is called before `onSnooze`/`onDismiss` so the user sees the success toast clearly instead of it appearing behind the dropdown.
>
#### 4. Fix NotificationBell click-outside handler for portal compatibility
**File**: `apps/web/src/components/pr-health/notification-bell.tsx`

**This step is REQUIRED** — without it, the SnoozePopover is unusable from the NotificationBell. The portal renders the snooze menu on `document.body`, outside the bell's `ref`. The bell's `handleClickOutside` (lines 27-30) will detect clicks on the portaled menu as "outside" and close the dropdown prematurely.

Replace the `handleClickOutside` function (lines 27-30):
```typescript
function handleClickOutside(e: MouseEvent) {
  const target = e.target as Node;
  if (ref.current && !ref.current.contains(target)) {
    const menu = (target as Element).closest?.('[role="menu"]');
    if (menu) return;
    setIsOpen(false);
  }
}
```

#### 5. Update API Client
**File**: `apps/web/src/lib/api-client.ts:326-327`

No change needed. `snoozeFinding` already accepts `(id: string, days: number)`.

#### 5. Update Page to Pass pendingIds and Add Undo
**File**: `apps/web/src/app/(dashboard)/dashboard/pr-health/page.tsx`

The `handleSnooze` from Phase 3 already accepts `(findingId: string, days = 3)`. Pass `pendingIds` to child components:

In the `<AlertCard>` usage (around line 457):
```typescript
<AlertCard
  key={f.id ?? `${f.prNumber}-${f.rule}`}
  finding={f}
  index={i}
  onSnooze={handleSnooze}
  onDismiss={handleDismiss}
  pending={pendingIds.has(f.id ?? '')}
/>
```

In the `<NotificationBell>` usage (around line 318):
```typescript
<NotificationBell
  findings={findings}
  onSnooze={handleSnooze}
  onDismiss={handleDismiss}
  pendingIds={pendingIds}
/>
```

No undo action in this scope. The `snoozeFindingSchema` rejects `days: 0` (`.min(1)`), so there is no way to reverse a snooze without a dedicated `POST /api/pr-health/findings/:id/unsnooze` endpoint. File as a follow-up issue if undo is desired.

The toast from Phase 3 is sufficient:
```typescript
toast.success(finding ? `PR #${finding.prNumber} snoozed for ${days}d` : `Snoozed for ${days}d`);
```

### Tests (TDD)

Frontend component behavior tested manually. The snooze popover is a presentational component with click handlers.

### Success Criteria

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/web build` succeeds
- [ ] `pnpm lint` passes

#### Manual Verification:
- [ ] Click "Snooze >" on an alert card: popover appears with 1d/3d/7d/14d options
- [ ] Trigger has chevron icon indicating a menu will open
- [ ] Click "1 day": finding disappears, toast says "PR #X snoozed for 1d"
- [ ] Click "14 days": finding disappears, toast says "PR #X snoozed for 14d"
- [ ] Click outside popover: it closes
- [ ] Press Escape: popover closes, focus returns to trigger button
- [ ] Arrow keys navigate between menu items
- [ ] Snooze popover works from NotificationBell dropdown (portal escapes overflow)
- [ ] NotificationBell dropdown closes after selecting a snooze duration
- [ ] Popover does not clip or overflow viewport on small screens
- [ ] Popover flips above trigger when at bottom of viewport
- [ ] Rapid double-click on snooze option only sends one API request
- [ ] In-flight items show dimmed/disabled state

---

## Testing Strategy

Tests follow TDD approach integrated into each phase above.

**Phase 1**: Unit tests for new schemas (`snoozeFindingSchema`, `updateThresholdSchema`) and updated `rotateSecretSchema` test. Run: `pnpm --filter @tinyops/shared test`

**Phase 2**: Type-check and lint only (controller behavior change verified by schema tests + manual API calls). Run: `pnpm --filter @tinyops/api build && pnpm lint`

**Phase 3**: Manual verification only (UI error handling behavior). Run: `pnpm --filter @tinyops/web build`

**Phase 4**: Manual verification only (popover interaction). Run: `pnpm --filter @tinyops/web build`

## Performance Considerations

None. This is a pure validation refactor + UI error handling. No new API calls, no new database queries, no new network requests. The snooze popover is lazy (only renders when opened).

## Migration Notes

**Breaking changes for direct API consumers** (frontend UI is unaffected since it uses constrained inputs):

1. **`POST /api/policy-webhooks/rotate-secret`**: `gracePeriodHours: 500` currently silently defaults to 24. After: returns 400 `VALIDATION_FAILED`. Fix: send valid values (1-168) or omit the field for the default of 24. Error message: "Grace period must be at least 1 hour" / "Grace period cannot exceed 168 hours (7 days)".

2. **`POST /api/policy-webhooks/rotate-secret`**: `gracePeriodHours: null` currently coerces to `NaN`, then defaults to 24. After: returns 400 (coerces to 0, fails min check). Fix: omit the field instead of sending null.

3. **`PATCH /api/notifications/quiet-hours`**: `start: 22` (numeric) currently works via `parseInt(22, 10)`. After: returns 400 because `quietHoursSchema` expects `z.string()`. Fix: send `"22"` (string). The frontend always sends strings from `<select>`.

4. **`POST /api/pr-health/findings/:id/snooze`**: `days: 1.5` (fractional) currently accepted (the old check `body.days < 1` passes for 1.5). After: returns 400 because `snoozeFindingSchema` enforces `.int()`. Fix: send whole numbers only. The frontend always sends integers (1/3/7/14).

5. **`POST /api/pr-health/findings/:id/snooze`**: `days: 500` currently accepted (no upper bound). After: returns 400 because schema enforces `.max(365)`. Similarly, `PUT /api/pr-health/rules/:ruleId/threshold` now enforces `.max(10000)`.

6. **All 6 endpoints**: Error response shape changes from flat `{ code, message }` to structured `{ code: "VALIDATION_FAILED", message: "Validation failed", details: { fields: { fieldName: "message" } } }`. This is the standard format used by all other validated endpoints.

No database migrations required. No data model changes.

## References

- Issue: [#255](https://github.com/Okekejr/tinyops/issues/255) - Manual validation in 4 controllers
- Validate helper: `apps/api/src/common/validate.ts`
- Existing schemas: `packages/shared/src/validation/controller-schemas.ts`
- Schema tests: `packages/shared/src/validation/controller-schemas.test.ts`
- Error toast: `apps/web/src/lib/error-toast.ts`
- Error formatter: `apps/web/src/lib/format-error.ts`
- QuickFreezePopover (pattern reference): `apps/web/src/components/schedules/quick-freeze-popover.tsx`
