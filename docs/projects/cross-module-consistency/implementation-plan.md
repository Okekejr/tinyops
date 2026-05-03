## AI Context Summary

- **Purpose**: Fix 5 cross-module inconsistencies (auth guards, scan failures, notification schema, error handling, date formatting) found in deep codebase audit
- **Use When**: Implementing issue #233 fixes across API controllers, services, shared schemas, and frontend components
- **Key Components**: Auth guards, org-scan service, notification preferences, AppException, date formatting utilities, frontend UI components
- **Critical Dependencies**: RoleFreshnessGuard, RolesGuard, OrgScanService, notification-preferences DB schema, AppException class
- **Common Patterns**: 4-guard stack (JwtGuard, RoleFreshnessGuard, OrgGuard, RolesGuard), AppException throws, formatRelativeTime utility
- **Related Files**: .context/issue-233-reviews.md (triple review synthesis)

# Cross-Module Consistency — Implementation Plan (Issue #233)

## Skills To Be Used

- **manage-tests**: Use in Phases 1-5 for unit and integration test specs

## Overview

Fix 5 categories of cross-module inconsistency discovered during deep codebase audit. These range from security-critical (auth guard gaps, silent scan failures) to polish (date formatting). The plan is split into 5 phases ordered by severity. All phases ship in a single PR.

## Current State Analysis

### Key Discoveries

**Auth Guards — 6 controllers missing RoleFreshnessGuard:**
- `analytics.controller.ts` — No class-level guards at all; per-method `@UseGuards(JwtGuard, OrgGuard)` only. Zero role checks on any endpoint.
- `pr-health.controller.ts:14` — Class-level `@UseGuards(JwtGuard, OrgGuard)` only
- `schedules.controller.ts:21` — Class-level `@UseGuards(JwtGuard, OrgGuard)` only
- `executions.controller.ts:8` — Class-level `@UseGuards(JwtGuard, OrgGuard)` only
- `packs.controller.ts:21` — Class-level `@UseGuards(JwtGuard, OrgGuard)` only
- `deploy-safety.controller.ts:23` — Class-level `@UseGuards(JwtGuard, OrgGuard)`, but method-level guards on writes are correct

**Correctly guarded controllers (reference pattern):**
- `policies.controller.ts:28` — `@UseGuards(JwtGuard, RoleFreshnessGuard, OrgGuard, RolesGuard)` class-level
- `rules.controller.ts:40` — Same 4-guard pattern
- `team.controller.ts:35` — Same 4-guard pattern
- `integrations.controller.ts:12` — Same 4-guard pattern
- `approvals.controller.ts:21` — Same 4-guard pattern
- `notifications.controller.ts:25` — Same 4-guard pattern

**Scan failures — Promise.allSettled results discarded:**
- `org-scan.service.ts:375` — `await Promise.allSettled(batch.map(scanRepo))` discards return value
- `partial` flag only set for known failure modes (timeout, rate limit, auth). Unexpected errors (JSON parse, undefined access) bubble to allSettled as "rejected" but are never counted.
- `reposScanned` counter only increments on success (line 364), so summary shows 45/50 but `partial` stays `false`
- Frontend (`org-scan-reveal.tsx:478-482`) shows warning only when `result.partial && partialReason` — misses the implicit partial case

**Notification schema — two completely different models:**
- DB schema (`notification-preferences.ts`): `category`, `emailEnabled`, `emailFrequency`, `inAppEnabled`, `quietHoursEnabled/Start/End/Timezone`
- Zod schema (`notification-preferences-schema.ts`): `slackEnabled`, `slackChannel`, `emailRecipients`, `dashboardOnly`, `threshold`
- These serve different concerns: Zod = pack-level prefs (`packs.controller.ts:104`), DB = user-level prefs (`notifications.controller.ts:172-185`)
- Frontend `notifications-tab.tsx` already works with DB fields correctly — the Zod schema name is misleading

**Error handling — 3 patterns identified:**
- AppException throws (dominant, correct): billing, rules, approvals, policies
- Null returns: `executions.service.ts:73,83` — callers must null-check
- Sentinel values: `deploy-safety.controller.ts:74,95` — returns `{ ciStatus: 'unknown' }` masking errors

**Date formatting — 11 local redefinitions under 3 names, 20+ inline calls:**
- Shared utility: `apps/web/src/lib/format-relative-time.ts` (imported by 21 files)
- 5 local `formatRelativeTime` redefinitions: `audit-event-row.tsx:27-37`, `approval-card.tsx:48-56`, `approval-banner.tsx:38-42`, `team-activity-feed.tsx:34-42`, `override-list.tsx:49+`
- 3 local `formatTimeAgo` redefinitions (same logic, different name): `ops-pulse.tsx:19-25`, `rules/page.tsx:117-124`, `audit-log/page.tsx:17-27` (as `getDateLabel`)
- 3 local `getRelativeTime` redefinitions (same logic, yet another name): `policies/page.tsx:35-43`, `policies/[id]/page.tsx:43-51`, `policy-card.tsx:25-34`
- `audit-event-row.tsx:27-37` has extended version with 30d threshold fallback to `toLocaleDateString()` (no locale — browser-dependent output)
- `organization-tab.tsx:442` uses `month: 'long'`, `:561` uses `month: 'short'` on same page
- `protection-report.tsx:17` uses `toLocaleDateString()` with no format options
- 2 time-grouping utilities: `time-groups.ts` (groups audit events by day) and `group-notifications.ts` (groups notifications by resource + 1hr window, has extra "This week" tier) — NOT duplicates, but share date-label formatting code

## What We're NOT Doing

- Adding SSE/WebSocket for real-time role change push notifications (future enhancement — the frontend 403 interceptor in Phase 1 provides adequate feedback without requiring WebSocket infrastructure)
- Redesigning notification preferences UI (schema fix only — the category matrix UI recommended by the UX review is already implemented in `notifications-tab.tsx:32-36` with per-category rows, email/in-app columns, and frequency dropdowns)
- Changing the org-scan async architecture (already correct with polling)
- Adding a full `<PermissionGate />` component that hides/disables UI elements based on role (requires broader frontend role context — separate issue). Phase 1 does add a frontend 403 interceptor for role-change feedback.
- Refactoring `toISOString()` usage (these are for state/storage, not display)
- Changing `toLocaleString()` on numbers (not date formatting)
- Building a backend partial-retry endpoint for org scans (the "Retry failed" button in Phase 2 triggers a full re-scan as a pragmatic first step; targeted partial retry is a future enhancement)

## Implementation Approach

Single PR with 5 phases, ordered by severity. Each phase is independently testable. Backend fixes come with corresponding frontend improvements where applicable (consumer review principle: every fix needs the backend correctness fix AND the user-facing feedback fix).

---

## Phase 1: Auth Guard Consistency + Frontend 403 Feedback (Security — P0)

### Overview
Add `RoleFreshnessGuard` and `RolesGuard` to all controllers currently missing them, AND add a frontend 403 interceptor so demoted users get a clear explanation instead of a cryptic error. This ensures demoted users lose access immediately (within 5-min cache TTL for reads, instantly for writes) and understand why.

### Implementation

#### 1. Analytics Controller
**File**: `apps/api/src/modules/analytics/analytics.controller.ts`
**Changes**: Add class-level 4-guard stack, remove per-method guards

Currently each method has `@UseGuards(JwtGuard, OrgGuard)`. Refactor to class-level:

```typescript
@Controller('api/analytics')
@UseGuards(JwtGuard, RoleFreshnessGuard, OrgGuard, RolesGuard)
export class AnalyticsController {
```

Remove `@UseGuards(JwtGuard, OrgGuard)` from individual methods (lines 23, 36, 45, 59).

Add imports for `RoleFreshnessGuard` and `RolesGuard`.

#### 2. PR Health Controller
**File**: `apps/api/src/modules/pr-health/pr-health.controller.ts`
**Changes**: Upgrade class-level guards from 2 to 4

```typescript
@Controller('api/pr-health')
@UseGuards(JwtGuard, RoleFreshnessGuard, OrgGuard, RolesGuard)
export class PrHealthController {
```

Add imports for `RoleFreshnessGuard` and `RolesGuard`.

#### 3. Schedules Controller
**File**: `apps/api/src/modules/schedules/schedules.controller.ts`
**Changes**: Upgrade class-level guards from 2 to 4, add `@Roles` to write endpoints

```typescript
@Controller('api/schedules')
@UseGuards(JwtGuard, RoleFreshnessGuard, OrgGuard, RolesGuard)
export class SchedulesController {
```

Add imports for `RoleFreshnessGuard`, `RolesGuard`, and `Roles`.

Add `@Roles('owner', 'admin')` to these 7 write methods:
- `upsertBusinessHours` (PUT)
- `setTimezone` (PUT)
- `createFreezeWindow` (POST)
- `updateFreezeWindow` (PUT)
- `deleteFreezeWindow` (DELETE)
- `endFreezeWindowEarly` (POST)
- `quickFreeze` (POST)

Read endpoints (`getBusinessHours`, `getBusinessHoursStatus`, `getTimezone`, `listFreezeWindows`, `getFreezeStatus`, `getFreezeWindow`) remain accessible to all authenticated org members since RolesGuard passes when no `@Roles()` is specified.

#### 4. Executions Controller
**File**: `apps/api/src/modules/executions/executions.controller.ts`
**Changes**: Upgrade class-level guards from 2 to 4

```typescript
@Controller('api/executions')
@UseGuards(JwtGuard, RoleFreshnessGuard, OrgGuard, RolesGuard)
export class ExecutionsController {
```

Add imports for `RoleFreshnessGuard` and `RolesGuard`.

Note: This controller has only GET endpoints (list, findOne). The 4-guard stack is added for role freshness checking (membership revocation detection), not for write protection. No `@Roles()` decorators needed.

#### 5. Packs Controller
**File**: `apps/api/src/modules/packs/packs.controller.ts`
**Changes**: Upgrade class-level guards from 2 to 4, add `@Roles` to write endpoints

```typescript
@Controller('api/packs')
@UseGuards(JwtGuard, RoleFreshnessGuard, OrgGuard, RolesGuard)
export class PacksController {
```

Add imports for `RoleFreshnessGuard`, `RolesGuard`, and `Roles`.

Add `@Roles('owner', 'admin')` to these 3 write methods:
- `activate` (POST `:packId/activate`)
- `deactivate` (POST `:packId/deactivate`)
- `updateNotificationPreferences` (PUT `:packId/notification-preferences`)

Read endpoints (`listPacks`, `getStatus`, `getRules`, `getNotificationPreferences`) remain accessible to all members.

#### 6. Deploy Safety Controller
**File**: `apps/api/src/modules/deploy-safety/deploy-safety.controller.ts`
**Changes**: Upgrade class-level guards from 2 to 4

Currently: class-level `@UseGuards(JwtGuard, OrgGuard)` with method-level `@UseGuards(RoleFreshnessGuard, RolesGuard)` on writes. Consolidate to class-level 4-guard stack (consistent with other controllers), keep method-level `@Roles()` on writes.

```typescript
@Controller('api/deploy-safety')
@UseGuards(JwtGuard, RoleFreshnessGuard, OrgGuard, RolesGuard)
export class DeploySafetyController {
```

Remove method-level `@UseGuards(RoleFreshnessGuard, RolesGuard)` from lines 36, 47, 118. Keep `@Roles('owner', 'admin')` on those methods.

#### 7. Frontend 403 Interceptor for Role-Change Feedback
**File**: `apps/web/src/lib/format-error.ts`
**Changes**: Enhance the existing 403 handling. The file already has three layers:

1. **`CODE_MESSAGES` map** (dispatched first, lines 60-63): Already handles `ORG_MEMBERSHIP_REVOKED` (line 41-45, returns "Your access has been revoked" with persistent flag) and `FORBIDDEN` (line 17, returns the error message or "Insufficient permissions"). These fire when `error.code` is set — no changes needed here.

2. **Status-based 403 fallback** (lines 87-92): Fires when there's no recognized `error.code`. Currently returns generic "Insufficient permissions / Contact your team admin for access." This is the only part we change.

Update the status-403 fallback (lines 87-92) to provide role-change guidance:

```typescript
if (error.status === 403) {
  return {
    message: 'Insufficient permissions',
    description: 'Your role may have changed. Refresh the page to update your permissions, or contact your team admin.',
  };
}
```

3. **Enhance the existing `FORBIDDEN` code handler** (line 17): Update it to extract the required role from the `RolesGuard` message pattern (`"This action requires the owner or admin role"`):

```typescript
FORBIDDEN: (e) => {
  const requiredRole = e.message?.match(/requires the (.+) role/)?.[1];
  return {
    message: requiredRole ? `${requiredRole} role required` : 'Insufficient permissions',
    description: requiredRole
      ? `This action requires the ${requiredRole} role. Contact your team owner to request access.`
      : 'Contact your team admin for access.',
  };
},
```

This way, when `RolesGuard` rejects with code `FORBIDDEN` and message "This action requires the owner or admin role", the user sees "owner or admin role required" instead of generic "Insufficient permissions." The `ORG_MEMBERSHIP_REVOKED` handler already works correctly.

### Tests (write alongside implementation — TDD)

#### Unit Tests
- **RoleFreshnessGuard presence**: For each controller, verify the guard decorator includes all 4 guards via Reflector metadata check.
- **Role enforcement on write endpoints**: Verify that write endpoints on schedules (`upsertBusinessHours`, `createFreezeWindow`, `quickFreeze`), packs (`activate`, `deactivate`, `updateNotificationPreferences`) return 403 for non-admin roles.
- **403 message formatting**: Verify `format-error.ts` returns role-specific messages for `ORG_MEMBERSHIP_REVOKED` and `FORBIDDEN` codes, and a general "role may have changed" message for unrecognized 403s.

#### Integration Tests
- **Demoted admin scenario**: Create a user with admin role, issue JWT, demote to member in DB, verify analytics/pr-health/schedules/executions/packs endpoints refresh the role and deny write access.
- **Error message accuracy**: Verify that a member hitting a schedules write endpoint gets the message "owner or admin role required" (not generic "Insufficient permissions").

### Success Criteria

#### Automated Verification
- [x] All 6 controllers have 4-guard class-level stack
- [x] `grep -r "UseGuards(JwtGuard, OrgGuard)" apps/api/src/modules/` returns only `auth.controller.ts`, `billing.controller.ts`, and `organizations.controller.ts` (intentionally per-method 2-guard on read-only endpoints like getProfile, getUsage, getStatus, checkSlug)
- [x] `format-error.ts` handles `ORG_MEMBERSHIP_REVOKED` and role-specific `FORBIDDEN` codes
- [x] TypeScript compiles without errors
- [ ] Existing tests pass

#### Manual Verification
- [ ] Demoted admin sees "Your role may have changed" message (not generic "Insufficient permissions")
- [ ] Revoked member sees "Access revoked" with persistent toast
- [ ] Member attempting schedule creation sees "owner or admin role required"
- [ ] Write operations on schedules/packs require admin role
- [ ] Read operations on all controllers still work for authenticated members

---

## Phase 2: Scan Failure Tracking (Data Integrity — P0)

### Overview
Track scan failures in org-scan through two mechanisms: (1) capture `Promise.allSettled` rejections for unexpected errors, and (2) add explicit failure tracking inside `scanRepo` for handled-but-failed repos. Surface per-repo failure reasons in the UI with an expandable list and a retry button.

**Important design note:** Most errors are caught inside `scanRepo`'s try/catch and do NOT reject the Promise. Only unhandled exceptions (before/after the try block, e.g. in `waitForSlot`) appear as allSettled rejections. The primary tracking mechanism is an explicit `failedRepos` array that `scanRepo` pushes to when a repo is attempted but `reposScanned` is not incremented.

### Implementation

#### 1. Track Failed Repos in Scan Service
**File**: `apps/api/src/modules/integrations/org-scan.service.ts`
**Changes**: Add a shared `failedRepos` array accessible to both the batch loop and `scanRepo`

Before the batch loop (~line 370), add:

```typescript
const failedRepos: Array<{ name: string; reason: string; retryable: boolean }> = [];
```

**Inside `scanRepo`** (~line 233), add failure tracking for unhandled error paths where the repo is attempted but `reposScanned` is NOT incremented.

Note: Use `repo.fullName` (camelCase), not `repo.full_name` (snake_case) — the GitHubRepo type uses camelCase.

**Do NOT push to `failedRepos` for the 403 case** (lines 301-310). The 403 path logs a finding and continues execution — `reposScanned++` still runs at line 364. Pushing to `failedRepos` would double-count the repo, producing a negative `skippedCount`.

Instead, add an `else` branch to the existing `if (e instanceof HttpError)` block (line 289) to catch non-HTTP errors. **Critical: include `return;`** after pushing to `failedRepos` — without it, execution falls through to `reposScanned++` at line 364, double-counting the repo.

Note: The catch at line 289 is the **inner** try/catch that wraps only the branch-protection API call (lines 254-325). After this catch closes, execution continues to `apiCallCount++`, CODEOWNERS check, CI check, and eventually `reposScanned++`. The `return` ensures we exit `scanRepo` early.

```typescript
} catch (e) {
  if (e instanceof HttpError) {
    // existing HTTP error handling (401, 429, 403, 404)...
  } else {
    failedRepos.push({
      name: repo.fullName,
      reason: e instanceof Error ? e.message : String(e),
      retryable: true,
    });
    return;
  }
}
```

This catches unexpected errors (JSON parse failures, undefined access, etc.) that aren't `HttpError` instances. The `return` exits `scanRepo` before `reposScanned++`, ensuring the invariant `reposScanned + failedRepos.length + skippedCount === totalRepos` holds.

**Replace the batch loop** (lines 371-376) to also capture allSettled rejections:

```typescript
const batchSize = 5;
for (let i = 0; i < allRepos.length; i += batchSize) {
  if (partial) break;
  const batch = allRepos.slice(i, i + batchSize);
  const results = await Promise.allSettled(batch.map(scanRepo));

  for (let j = 0; j < results.length; j++) {
    const result = results[j];
    if (result.status === 'rejected') {
      const repo = batch[j];
      const reason = result.reason instanceof Error ? result.reason.message : String(result.reason);
      failedRepos.push({
        name: repo.fullName ?? repo.name ?? `repo-${i + j}`,
        reason,
        retryable: true,
      });
      log.warn({ repo: repo.fullName, error: reason }, 'Repo scan rejected unexpectedly');
    }
  }
}
```

**After the batch loop**, before the return (~line 394), add implicit partial detection:

```typescript
const skippedCount = allRepos.length - reposScanned - failedRepos.length;
if (!partial && (failedRepos.length > 0 || skippedCount > 0)) {
  partial = true;
  const parts: string[] = [];
  if (failedRepos.length > 0) {
    parts.push(`${failedRepos.length} failed`);
  }
  if (skippedCount > 0) {
    parts.push(`${skippedCount} not attempted (scan stopped early)`);
  }
  partialReason = `${parts.join(', ')} out of ${allRepos.length} repositories`;
}
```

Include `failedRepos` in the return value.

#### 2. Update OrgScanResult Type
**File**: `packages/shared/src/types/org-scan.ts`
**Changes**: Add `failedRepos` field to `OrgScanResult`

```typescript
export interface ScanFailedRepo {
  name: string;
  reason: string;
  retryable: boolean;
}

export interface OrgScanResult {
  findings: OrgScanFinding[];
  suggestions: PolicySuggestion[];
  summary: {
    totalRepos: number;
    totalAvailable?: number;
    reposScanned: number;
    unprotectedRepos: number;
    issuesFound: number;
  };
  partial: boolean;
  partialReason?: string;
  failedRepos?: ScanFailedRepo[];
  cachedAt?: string;
}
```

#### 3. Surface Failed Repos in Frontend
**File**: `apps/web/src/components/onboarding/org-scan-reveal.tsx`
**Changes**: Display failed repos in an expandable, accessible section with a retry button

In the partial warning section (~lines 478-482), enhance to show per-repo failures. Place inside the existing `aria-live="polite"` region:

```tsx
{result.failedRepos && result.failedRepos.length > 0 && (
  <div className="mt-3 rounded-lg border border-warning/20 bg-warning/5 p-4">
    <details>
      <summary className="cursor-pointer text-sm font-medium text-warning">
        {result.failedRepos.length} {result.failedRepos.length === 1 ? 'repository' : 'repositories'} could not be scanned
      </summary>
      <dl className="mt-2 space-y-1">
        {result.failedRepos.map((repo) => (
          <div key={repo.name} className="flex gap-2 text-xs">
            <dt className="font-mono text-foreground">{repo.name}</dt>
            <dd className="text-content-tertiary">{repo.reason}</dd>
          </div>
        ))}
      </dl>
    </details>
    {result.failedRepos.some((r) => r.retryable) && (
      <button
        onClick={() => runScan()}
        className="mt-3 text-xs font-medium text-primary hover:underline"
      >
        Retry scan
      </button>
    )}
  </div>
)}
```

Edge case: when `reposScanned === 0 && failedRepos?.length > 0`, show a full error state:

```tsx
{result.summary.reposScanned === 0 && result.failedRepos && result.failedRepos.length > 0 && (
  <div className="text-center py-8">
    <p className="text-sm font-medium text-destructive">Scan failed for all repositories</p>
    <p className="text-xs text-muted-foreground mt-1">{result.partialReason}</p>
    <button onClick={() => runScan()} className="mt-4 text-xs font-medium text-primary hover:underline">
      Retry scan
    </button>
  </div>
)}
```

Also update the summary stat display: when `reposScanned < totalRepos`, show the count with an amber indicator instead of green.

**Note:** `failedRepos` is only present in the final scan result, not during polling progress. The polling endpoint returns phase/progress only; per-repo failures are part of the completed result.

### Tests (write alongside implementation — TDD)

#### Unit Tests
- **Rejection tracking**: Mock `scanRepo` to reject for specific repos, verify `failedRepos` array is populated with correct `fullName` (camelCase) and reasons
- **Internal failure tracking**: Mock a 403 error inside `scanRepo`, verify it pushes to `failedRepos` with `retryable: false`
- **Implicit partial detection**: When `failedRepos.length > 0` and `partial` was not already set, verify `partial` becomes `true`
- **Skipped repo counting**: When `partial` is set mid-batch (timeout), verify `skippedCount` is calculated correctly as `totalRepos - reposScanned - failedRepos.length`
- **Counter consistency**: Verify `reposScanned + failedRepos.length + skippedCount === totalRepos`

#### Integration Tests
- **Partial scan end-to-end**: Trigger a scan with a repo that causes an unexpected error, verify the API response includes `failedRepos` and `partial: true`
- **All-fail edge case**: Mock all repos failing, verify `reposScanned === 0` and all repos appear in `failedRepos`

### Success Criteria

#### Automated Verification
- [ ] `Promise.allSettled` results are captured (no more discarded return value)
- [ ] `scanRepo` pushes to `failedRepos` on handled errors
- [ ] `failedRepos` field exists in OrgScanResult type
- [ ] TypeScript compiles without errors
- [ ] Existing scan tests pass

#### Manual Verification
- [ ] When a repo scan fails, the UI shows which repos failed and why in an expandable `<details>` section
- [ ] "Retry scan" button appears when retryable failures exist
- [ ] When ALL repos fail, a full error state replaces the stats display
- [ ] The scan summary shows amber indicator when `reposScanned < totalRepos`
- [ ] Complete scans (0 failures) show no warning banner
- [ ] Screen reader announces failure count via `aria-live` region

---

## Phase 3: Notification Preferences Schema Alignment

### Overview
The Zod schema (`notification-preferences-schema.ts`) and DB schema (`notification-preferences.ts`) serve different purposes — Zod is for pack-level prefs, DB is for user-level prefs. The fix is to rename the Zod schema to clarify its purpose and create a proper Zod schema for user-level notification preferences.

### Implementation

#### 1. Rename Pack Notification Schema
**File**: `packages/shared/src/validation/notification-preferences-schema.ts`
**Changes**: Rename schema to `packNotificationPreferencesSchema` to clarify it's for pack-level preferences, not user-level

```typescript
export const packNotificationPreferencesSchema = z.object({
  slackEnabled: z.boolean().optional(),
  slackChannel: z.string().max(100).optional(),
  emailEnabled: z.boolean().optional(),
  emailRecipients: z.array(z.string().email()).max(20).optional(),
  dashboardOnly: z.boolean().optional(),
  threshold: z.enum(['all', 'warnings', 'critical']).optional(),
});
```

Update the export name and any re-exports from shared index.

#### 2. Update Pack Controller Import
**File**: `apps/api/src/modules/packs/packs.controller.ts`
**Changes**: Update import to use new schema name

```typescript
import { packNotificationPreferencesSchema } from '@tinyops/shared';
```

Update usage at line 104.

#### 3. Create User Notification Preference Schema
**File**: `packages/shared/src/validation/notification-preferences-schema.ts`
**Changes**: Add a new schema matching the DB fields, used by the notifications controller

The `emailFrequency` enum must match the values the frontend actually sends. The UI (`notifications-tab.tsx:32-36`) uses `FREQUENCY_OPTIONS` with values `'immediate'`, `'daily_digest'`, and `'off'`. When `'off'` is selected, the UI sets `emailEnabled = false` and converts frequency to `'immediate'` before sending (lines 148-151). So the schema must accept what the frontend sends AND what the DB stores:

```typescript
export const userNotificationPreferenceSchema = z.object({
  emailEnabled: z.boolean().optional(),
  emailFrequency: z.enum(['immediate', 'daily_digest', 'weekly', 'off']).optional(),
  inAppEnabled: z.boolean().optional(),
});

export const quietHoursSchema = z.object({
  enabled: z.boolean(),
  start: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).optional(),
  end: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).optional(),
  timezone: z.string().max(64).optional(),
});
```

Changes from original plan:
- `emailFrequency` enum includes `'daily_digest'` and `'off'` to match frontend values. Note: the frontend transforms `'off'` to `emailEnabled: false` + `emailFrequency: 'immediate'` before sending (lines 148-151 of `notifications-tab.tsx`), so `'off'` may never arrive at the API. Including it in the schema is defensive — if a future UI sends it directly, the backend accepts it gracefully.
- `inAppEnabled` added to match DB schema field
- Quiet hours regex validates valid time ranges (00:00-23:59), not just digit patterns

#### 4. Add Validation to Notifications Controller
**File**: `apps/api/src/modules/notifications/notifications.controller.ts`
**Changes**: Validate the PATCH body (lines 172-185) using the new `userNotificationPreferenceSchema`

Currently the endpoint accepts `{ emailEnabled?: boolean; emailFrequency?: string }` without validation. Add:

```typescript
const validated = validate(userNotificationPreferenceSchema, body);
```

This ensures `emailFrequency` is one of the allowed enum values and prevents invalid data from reaching the DB.

#### 5. Update Shared Package Exports
**File**: `packages/shared/src/index.ts` (or wherever schemas are re-exported)
**Changes**: Export both `packNotificationPreferencesSchema` and `userNotificationPreferenceSchema`. Add backward-compatible alias if the old name is used elsewhere:

```typescript
/** @deprecated Use packNotificationPreferencesSchema */
export const notificationPreferencesSchema = packNotificationPreferencesSchema;
```

### Tests (write alongside implementation — TDD)

#### Unit Tests
- **Pack schema validation**: Verify `packNotificationPreferencesSchema` accepts valid pack prefs and rejects invalid ones
- **User schema validation**: Verify `userNotificationPreferenceSchema` accepts all frontend values (`'immediate'`, `'daily_digest'`, `'weekly'`, `'off'`) and rejects invalid values (e.g., `'hourly'`)
- **inAppEnabled field**: Verify `userNotificationPreferenceSchema` accepts `inAppEnabled: true/false`
- **Quiet hours schema**: Verify regex accepts `"00:00"`, `"23:59"`, `"09:30"` and rejects `"99:99"`, `"24:00"`, `"12:60"`, `"abc"`
- **Validation error message**: Verify that Zod errors for invalid `emailFrequency` produce a VALIDATION_FAILED error code that `format-error.ts` can display as a user-friendly message

#### Integration Tests
- **Notification preference update**: POST invalid `emailFrequency` value, verify 400 response with VALIDATION_FAILED code
- **Pack notification update**: POST valid pack prefs, verify they save correctly

### Success Criteria

#### Automated Verification
- [ ] `packNotificationPreferencesSchema` and `userNotificationPreferenceSchema` both export correctly
- [ ] `userNotificationPreferenceSchema` accepts `'daily_digest'` and `'off'` values (matching frontend)
- [ ] `notifications.controller.ts` validates request body
- [ ] TypeScript compiles without errors
- [ ] Existing tests pass

#### Manual Verification
- [ ] Notification preferences save and load correctly in the settings UI (all three frequency options work)
- [ ] Invalid `emailFrequency` values are rejected with a clear, user-friendly error message (not raw Zod output)
- [ ] Pack notification preferences still work as before

---

## Phase 4: Error Handling Standardization

### Overview
Standardize error handling in deploy-safety controller to distinguish "no data available" from "error fetching data" — for BOTH `ci-status` and `deploy-status` endpoints. Keep the rollback `{success, error}` return pattern for business logic constraints (rate limiting) but throw AppException for actual service failures. Update the frontend to use `errorType` for rendering and add actionable links.

### Implementation

#### 1. Deploy Safety — Distinguish Error from Unknown (CI Status)
**File**: `apps/api/src/modules/deploy-safety/deploy-safety.controller.ts`
**Changes**: Add `errorType` field to CI status response to distinguish error from no-data

Currently the catch block (lines 94-96) uses bare `catch {` with no variable binding. Change `catch {` to `catch (error)` and add error context fields:

```typescript
} catch (error) {
  return {
    ciStatus: 'unknown' as const,
    lastRunAt: null,
    workflowName: null,
    error: 'Unable to fetch CI status',
    errorType: 'fetch_failed' as const,
  };
}
```

Also update the "no data" path (line 73-75) to NOT include `error`:

```typescript
if (!data) {
  return {
    ciStatus: 'unknown' as const,
    lastRunAt: null,
    workflowName: null,
    errorType: 'no_data' as const,
  };
}
```

#### 2. Deploy Safety — Distinguish Error from Unknown (Deploy Status)
**File**: `apps/api/src/modules/deploy-safety/deploy-safety.controller.ts`
**Changes**: Apply the same `errorType` pattern to the `deploy-status` endpoint (lines 99-115)

Currently the catch block (line 112-114) uses bare `catch {` with no variable binding and returns `{ latestDeploy: null, vercelConnected: false }`, which falsely indicates Vercel is not connected when it may just be a transient network error. Change `catch {` to `catch (error)` and add error context:

```typescript
} catch (error) {
  return {
    latestDeploy: null,
    vercelConnected: false,
    error: 'Unable to fetch deploy status',
    errorType: 'fetch_failed' as const,
  };
}
```

#### 3. Deploy Safety — Rollback Error Handling (Keep {success} Pattern, Add AppException for Service Failures)
**File**: `apps/api/src/modules/deploy-safety/deploy-safety.service.ts`
**Changes**: The rate-limit case (~line 123) returns `{ success: false, error: 'A rollback was triggered recently...' }` — this is a business logic constraint, NOT a service error. Keep this as-is.

Only throw AppException for the actual Vercel API failure case (~line 139-140):

```typescript
const result = await this.integrationsService.executeAction(orgId, 'vercel', 'redeploy', { project });
if (!result.success) {
  throw new AppException({
    code: 'SERVICE_UNAVAILABLE',
    message: result.error ?? 'Rollback action failed. Try again, or rollback manually in Vercel.',
    status: HttpStatus.BAD_GATEWAY,
    recoverable: true,
  });
}
```

The rate-limit return stays as `{ success: false, error: '...' }` so the frontend `rollback-button.tsx` (which checks `result.success` and pattern-matches on `error.includes('recently')`) continues to work.

**Frontend `rollback-button.tsx` impact:** Minimal. The rate-limit path still returns `{success: false, error}` as before. The Vercel API failure path now throws, which the component's existing `catch` block (line 73) handles — but the current catch uses bare `catch {` with no variable binding and a generic "connection error" message. Change `catch {` to `catch (err)` and use the error message from the exception directly (do NOT append extra guidance — the AppException message already includes it):

```typescript
} catch (err) {
  const message = err instanceof Error ? err.message : 'Rollback failed. Try again, or rollback manually in Vercel.';
  toast.error(message);
}
```

Note: The AppException message is `'Rollback action failed. Try again, or rollback manually in Vercel.'` — using `err.message` directly avoids doubling the guidance text. For non-Error exceptions (unlikely), the fallback string includes the guidance.

#### 4. Frontend — Propagate errorType and Show Error State
**File**: `apps/web/src/app/(dashboard)/dashboard/deploy-safety/page.tsx`
**Changes**: Two parts: (a) propagate `errorType` through the data flow, (b) render based on it.

**Data flow:** The page fetches CI data via `Promise.allSettled` (line 227). When the HTTP request succeeds (fulfilled), `results[4].value` contains the full response including `errorType`. The existing code only destructures `ciStatus`, `lastRunAt`, `workflowName`. Add `errorType` and `error` to the destructured fields. Also update the `ciFetchFailed` flag (line 237) to use backend-reported `errorType` instead of only the client-side Promise rejection:

```typescript
const ciData = results[4].status === 'fulfilled' ? results[4].value : { ciStatus: 'unknown', lastRunAt: null, workflowName: null, errorType: 'fetch_failed' as const };
```

This way `ciData.errorType` is always available in the render scope — set to `'fetch_failed'` both when the HTTP request itself fails (rejected) and when the backend reports a fetch failure (fulfilled with `errorType`).

**Update apiClient types:** The frontend `apiClient` declares return types for these endpoints (e.g., `request<{ ciStatus: string; lastRunAt: string | null; workflowName: string | null }>(...)`). Add the new optional fields to these type parameters:

```typescript
getCiStatus: (repo?: string) =>
  request<{ ciStatus: string; lastRunAt: string | null; workflowName: string | null; errorType?: 'fetch_failed' | 'no_data'; error?: string }>(...),

getDeployStatus: () =>
  request<{ latestDeploy: Record<string, unknown> | null; vercelConnected: boolean; errorType?: 'fetch_failed'; error?: string }>(...),
```

Without this, accessing `ciData.errorType` in the template will produce a TypeScript error.

**Rendering:** When `errorType === 'fetch_failed'`, show an error indicator with a link. When `errorType === 'no_data'`, show neutral text.

```tsx
{ciData.errorType === 'fetch_failed' ? (
  <Tooltip content="Check your GitHub integration connection in Settings > Integrations">
    <div className="flex items-center gap-2 text-warning">
      <AlertTriangle className="h-3.5 w-3.5" />
      <span className="text-xs">
        Unable to fetch CI status.{' '}
        <Link href="/settings?tab=integrations" className="underline">
          Check integration
        </Link>
      </span>
    </div>
  </Tooltip>
) : ciData.errorType === 'no_data' ? (
  <span className="text-xs text-muted-foreground">No CI data</span>
) : (
  // existing status badge
)}
```

Apply the same pattern for the deploy-status section: when `errorType === 'fetch_failed'`, show "Unable to fetch deploy status" instead of the misleading "Vercel not connected" display.

Note: The deploy-safety page already polls every 60 seconds, so transient errors will auto-resolve. Add a subtle "Retrying..." text when `errorType === 'fetch_failed'`:

```tsx
{ciData.errorType === 'fetch_failed' && (
  <span className="text-[10px] text-muted-foreground/50 ml-1">Retrying...</span>
)}
```

### Tests (write alongside implementation — TDD)

#### Unit Tests
- **CI status error vs no-data**: Verify response includes `errorType: 'fetch_failed'` with `error` string on exception, and `errorType: 'no_data'` without `error` when data is null
- **Deploy status error vs no-data**: Same verification for the deploy-status endpoint
- **Rollback rate-limit**: Verify rate-limit case still returns `{ success: false, error: '...' }` (NOT AppException)
- **Rollback service failure**: Verify Vercel API failure throws AppException with `SERVICE_UNAVAILABLE` code
- **Frontend error rendering**: Verify `errorType === 'fetch_failed'` renders actionable link, `errorType === 'no_data'` renders neutral text

#### Integration Tests
- **Deploy safety error flow**: Mock GitHub API failure, verify CI status endpoint returns `{ ciStatus: 'unknown', error: '...', errorType: 'fetch_failed' }`
- **Rollback button**: Verify rate-limit message still shows the specific "recently" toast, and Vercel failure shows the exception message

### Success Criteria

#### Automated Verification
- [ ] CI status and deploy-status catch blocks changed from bare `catch {` to `catch (error)` with variable binding
- [ ] CI status and deploy-status responses include `errorType` field
- [ ] Frontend `apiClient` type parameters updated to include `errorType` and `error` optional fields
- [ ] Rollback rate-limit still returns `{ success: false }` (NOT an exception)
- [ ] Rollback service failure throws AppException
- [ ] `rollback-button.tsx` catch block changed from bare `catch {` to `catch (err)` and uses error message
- [ ] TypeScript compiles without errors
- [ ] Existing tests pass

#### Manual Verification
- [ ] CI status shows "Unable to fetch CI status" with amber indicator and "Check integration" link when GitHub is unreachable
- [ ] CI status shows "No CI data" (neutral) when no workflow runs exist
- [ ] Deploy status shows "Unable to fetch deploy status" when Vercel API fails (not "Vercel not connected")
- [ ] "Retrying..." text appears during fetch_failed state
- [ ] Rollback rate-limit shows specific "recently" toast
- [ ] Rollback Vercel failure shows descriptive error toast with "try again or rollback manually" guidance

---

## Phase 5: Date Formatting Consolidation

### Overview
Create a unified date formatting utility and `<TimeAgo />` component with live-updating. Replace local `formatRelativeTime`/`formatTimeAgo` duplicates and standardize inline `toLocaleDateString` calls.

**Intentional behavioral change:** The existing shared `formatRelativeTime` returns "Xd ago" for any number of days with no upper bound. The new `formatRelative` switches to an absolute date (e.g., "May 3") after 7 days. This matches the UX review's recommendation (Linear/GitLab pattern) and is an improvement — "45d ago" requires mental math. The backward-compatible re-export in `format-relative-time.ts` inherits this new behavior.

### Implementation

#### 1. Create Unified Format Utility
**File**: `apps/web/src/lib/format-time.ts` (new file)
**Changes**: Single source of truth for all date display formatting

```typescript
const MINUTE = 60_000;
const HOUR = 3_600_000;
const DAY = 86_400_000;
const WEEK = 604_800_000;

function toDate(date: string | Date): Date {
  return typeof date === 'string' ? new Date(date) : date;
}

export function formatRelative(date: string | Date): string {
  const d = toDate(date);
  if (isNaN(d.getTime())) return '—';
  const now = Date.now();
  const diff = now - d.getTime();

  if (diff < MINUTE) return 'just now';
  if (diff < HOUR) return `${Math.floor(diff / MINUTE)}m ago`;
  if (diff < DAY) return `${Math.floor(diff / HOUR)}h ago`;
  if (diff < WEEK) return `${Math.floor(diff / DAY)}d ago`;

  return formatShort(d);
}

export function formatShort(date: string | Date): string {
  const d = toDate(date);
  if (isNaN(d.getTime())) return '—';
  const now = new Date();
  const sameYear = d.getFullYear() === now.getFullYear();

  return d.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    ...(sameYear ? {} : { year: 'numeric' }),
  });
}

export function formatFull(date: string | Date): string {
  const d = toDate(date);
  if (isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });
}

export function formatWithTime(date: string | Date): string {
  const d = toDate(date);
  if (isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

export function formatTooltip(date: string | Date): string {
  const d = toDate(date);
  if (isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-US', {
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZoneName: 'short',
  });
}

export function formatGroupLabel(date: string | Date): string {
  const d = toDate(date);
  if (isNaN(d.getTime())) return '—';
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const yesterday = new Date(today.getTime() - DAY);
  const eventDay = new Date(d.getFullYear(), d.getMonth(), d.getDate());

  if (eventDay.getTime() === today.getTime()) return 'Today';
  if (eventDay.getTime() === yesterday.getTime()) return 'Yesterday';
  return formatShort(d);
}
```

Notes:
- Every function includes `isNaN(d.getTime())` guard returning an em-dash for invalid dates
- `toDate` helper avoids repeating the string/Date coercion

#### 2. Create `<TimeAgo />` Component
**File**: `apps/web/src/components/ui/time-ago.tsx` (new file)
**Changes**: Reusable component using the existing `Tooltip` component API (`content` prop pattern, NOT Radix sub-components). Includes live-updating via `useEffect` interval.

```tsx
'use client';

import { useEffect, useState } from 'react';
import { formatRelative, formatFull, formatWithTime, formatTooltip } from '@/lib/format-time';
import { Tooltip } from '@/components/ui/tooltip';

interface TimeAgoProps {
  date: string | Date;
  mode?: 'relative' | 'absolute' | 'absolute-with-time';
  className?: string;
}

export function TimeAgo({ date, mode = 'relative', className }: TimeAgoProps) {
  const [, setTick] = useState(0);

  useEffect(() => {
    if (mode !== 'relative') return;
    const id = setInterval(() => setTick((t) => t + 1), 60_000);
    return () => clearInterval(id);
  }, [mode]);

  const display =
    mode === 'relative'
      ? formatRelative(date)
      : mode === 'absolute-with-time'
        ? formatWithTime(date)
        : formatFull(date);

  return (
    <Tooltip content={formatTooltip(date)}>
      <time dateTime={new Date(date).toISOString()} className={className}>
        {display}
      </time>
    </Tooltip>
  );
}
```

Notes:
- Uses the existing `Tooltip` API: `<Tooltip content="..."><children /></Tooltip>`
- Live-updates every 60 seconds in `relative` mode via a counter state tick
- No interval in `absolute` modes (static dates don't change)
- The existing `Tooltip` component wraps children in a `<span tabIndex={0}>`, making each `TimeAgo` instance focusable. In dense views (e.g., audit log with 50 rows), this creates extra tab stops. This is acceptable since the tooltip provides useful datetime context on focus for keyboard/screen-reader users. If it becomes a usability issue in a specific view, pass `tabIndex={-1}` to the wrapping element.

#### 3. Remove Local Date Formatting Duplicates
Replace all local redefinitions with imports from `@/lib/format-time`. Functions exist under three different names: `formatRelativeTime`, `formatTimeAgo`, and `getRelativeTime` — all implement the same logic.

| File | Function Name | Lines | Replace with |
|------|---------------|-------|-------------|
| `components/audit/audit-event-row.tsx` | `formatRelativeTime` | 27-37 | `import { formatRelative } from '@/lib/format-time'` |
| `components/approvals/approval-card.tsx` | `formatRelativeTime` | 48-56 | Same import |
| `components/approvals/approval-banner.tsx` | `formatRelativeTime` | 38-42 | Same import |
| `components/dashboard/team-activity-feed.tsx` | `formatRelativeTime` | 34-42 | Same import |
| `components/policies/override-list.tsx` | `formatRelativeTime` | 49+ | Same import |
| `components/dashboard/ops-pulse.tsx` | `formatTimeAgo` | 19-25 | `import { formatRelative } from '@/lib/format-time'`, rename usages from `formatTimeAgo` to `formatRelative` |
| `app/(dashboard)/rules/page.tsx` | `formatTimeAgo` | 117-124 | Same import + rename |
| `components/policies/policy-card.tsx` | `getRelativeTime` | 25-34 | `import { formatRelative } from '@/lib/format-time'`, rename usages from `getRelativeTime` to `formatRelative` |
| `app/(dashboard)/policies/page.tsx` | `getRelativeTime` | 35-43 | Same import + rename |
| `app/(dashboard)/policies/[id]/page.tsx` | `getRelativeTime` | 43-51 | Same import + rename |
| `app/(dashboard)/audit-log/page.tsx` | `getDateLabel` | 17-27 | `import { formatGroupLabel } from '@/lib/format-time'`, rename usages from `getDateLabel` to `formatGroupLabel` |

Note for `audit-event-row.tsx`: The current local version has a 30-day threshold that falls back to `toLocaleDateString()` with no locale (browser-dependent output). The new `formatRelative` falls back to `formatShort` (locale-aware `'en-US'`) after 7 days. This is an improvement: earlier switch to readable dates, consistent locale.

#### 4. Update Old Shared Utility
**File**: `apps/web/src/lib/format-relative-time.ts`
**Changes**: Re-export from new utility for backward compatibility

```typescript
import { formatRelative } from './format-time';
/** @deprecated Use formatRelative from '@/lib/format-time' instead */
export const formatRelativeTime = formatRelative;
```

**Note:** This is NOT a fully backward-compatible re-export — the behavior changes for dates older than 7 days (previously "Xd ago", now absolute date). This is intentional per UX review. The 21 files that import from this path will get the new behavior automatically.

#### 5. Standardize Inline Date Calls
Update inline `toLocaleDateString` calls to use format-time utilities:

| File | Current | New |
|------|---------|-----|
| `organization-tab.tsx:442` | `toLocaleDateString('en-US', { month: 'long' })` | `formatFull(createdAt)` |
| `organization-tab.tsx:561` | `toLocaleDateString('en-US', { month: 'short' })` | `formatShort(updatedAt)` |
| `protection-report.tsx:17` | `new Date().toLocaleDateString()` | `formatFull(new Date())` |
| `audit-event-row.tsx:36` (30d fallback) | `toLocaleDateString()` (no locale) | Removed — `formatRelative` handles the fallback to `formatShort` |
| `approvals/page.tsx:699` | `toLocaleDateString('en-US', { month: 'short', ... })` | `formatWithTime(date)` |

Leave these alone (they serve special purposes):
- `schedule-timeline.tsx` — Uses `Intl.DateTimeFormat` with timezone-aware formatting for freeze windows
- `cost-trend-chart-inner.tsx` — Chart axis formatting (Recharts callback)
- `execution-chart-inner.tsx` — Chart axis formatting (Recharts callback)
- `business-hours-editor.tsx` — Timezone-aware time display
- `freeze-window-list.tsx` — Timezone-aware datetime display
- `quick-freeze-popover.tsx` — Timezone-aware datetime display

#### 6. Consolidate Time Grouping
**File**: `apps/web/src/lib/time-groups.ts`
**Changes**: Import `formatGroupLabel` from `format-time.ts` to replace the inline `toLocaleDateString` call at line 25. Keep the grouping logic itself (it groups events by calendar day).

**File**: `apps/web/src/lib/group-notifications.ts`
**Changes**: Import `formatGroupLabel` from `format-time.ts` to replace the `getDateLabel` inline date formatting. Keep the notification grouping logic (groups by resource identity within 1-hour window) — this is NOT a duplicate of `time-groups.ts`, they have different grouping semantics. Only the date-label rendering is shared.

Note: `group-notifications.ts` has a "This week" tier that `time-groups.ts` does not. The `formatGroupLabel` function provides "Today"/"Yesterday"/date — the "This week" logic remains in `group-notifications.ts` and calls `formatGroupLabel` only for the final date fallback.

### Tests (write alongside implementation — TDD)

#### Unit Tests
- **formatRelative tiers**: "just now" (< 1min), "Xm ago" (< 1hr), "Xh ago" (< 1day), "Xd ago" (< 1week), "May 3" (same year, > 7d), "May 3, 2025" (different year)
- **formatRelative invalid date**: Verify `formatRelative(null)`, `formatRelative('invalid')`, `formatRelative('')` all return em-dash
- **Behavioral change check**: Update any existing test assertions that check for "Xd ago" where d > 7 — these now return an absolute date (e.g., "May 3")
- **formatShort**: Same-year omits year, different-year includes year
- **formatFull**: Always includes year and long month
- **formatWithTime**: Includes time component
- **formatTooltip**: Includes weekday, full date, time, timezone
- **formatGroupLabel**: "Today", "Yesterday", date fallback
- **TimeAgo live update**: Mount component with `mode="relative"`, advance timer by 60s, verify re-render

#### Integration Tests
- **TimeAgo component**: Render with various dates, verify display text and tooltip `content` prop

### Success Criteria

#### Automated Verification
- [ ] `format-time.ts` exports all 6 format functions + `toDate` helper
- [ ] All format functions handle invalid dates (return em-dash)
- [ ] `time-ago.tsx` uses `<Tooltip content={...}>` API (not Radix sub-components)
- [ ] `time-ago.tsx` includes `useEffect` interval for live-updating
- [ ] No local date formatting function definitions remain (formatRelativeTime, formatTimeAgo, getRelativeTime, getDateLabel)
- [ ] `grep -rn "function formatRelativeTime\|function formatTimeAgo\|function getRelativeTime\|function getDateLabel" apps/web/src/` returns 0 results (excluding format-relative-time.ts re-export)
- [ ] TypeScript compiles without errors
- [ ] All existing tests pass

#### Manual Verification
- [ ] Organization tab shows consistent date formats (both use `formatFull`/`formatShort`)
- [ ] Hover over any relative time shows full datetime tooltip
- [ ] Relative times update every 60 seconds without page refresh
- [ ] Audit log shows correct date grouping ("Today", "Yesterday", "May 3")
- [ ] Invalid dates show em-dash instead of "Invalid Date" or "NaN"
- [ ] All pages with dates display consistently

---

## Testing Strategy

Tests follow TDD — written alongside or before implementation for each phase. Each phase includes:
- Unit tests for new utilities and modified logic
- Integration tests for end-to-end flows

Use the `manage-tests` skill (planning mode) when specifying tests for each phase.

Priority for test coverage:
1. Auth guard metadata tests (Phase 1) — verify guards are correctly applied
2. Scan failure tracking (Phase 2) — verify rejection counting and partial detection
3. Format utility tests (Phase 5) — verify all tier boundaries
4. Schema validation tests (Phase 3) — verify reject/accept cases
5. Error shape tests (Phase 4) — verify response shapes

## Performance Considerations

- **RoleFreshnessGuard cache**: Already has 5-min TTL for reads. Adding it to 6 more controllers increases DB lookups slightly but the cache mitigates this. Write operations always bypass cache (no performance concern). **Multi-instance note:** The cache is an in-memory `Map` per process instance. In a horizontally-scaled deployment, a role change on instance A won't invalidate instance B's cache for up to 5 minutes (reads only — writes always check DB). This is acceptable for the current single-instance deployment but should be noted for future scaling.
- **Date formatting**: `formatRelative` is pure computation, no performance concern. `<TimeAgo />` adds a 60-second interval per mounted instance — acceptable overhead. The interval is cleaned up on unmount and skipped entirely for non-relative modes.
- **Scan failure tracking**: Adds a `failedRepos` array to scan results. Minor memory increase proportional to failure count — negligible.

## Migration Notes

- **Backward compatibility**: The old `notificationPreferencesSchema` name is re-exported as a deprecated alias. Existing consumers won't break.
- **`format-relative-time.ts`**: Re-exports from new utility. Existing imports won't break at compile time. **Behavioral change:** dates older than 7 days now show as absolute dates (e.g., "May 3") instead of "Xd ago". This is intentional per UX review (Linear/GitLab pattern). The 21 files importing from this path inherit the new behavior.
- **CI status response**: Adds `errorType` field (optional). Frontend uses `errorType` for rendering decisions — older frontend versions that don't check `errorType` will still work (they check only `ciStatus`).
- **Deploy status response**: Adds `error` and `errorType` fields (optional). Frontend must check `errorType` to distinguish "Vercel not connected" from "fetch failed."
- **Scan results**: Adds `failedRepos` optional field. Frontend must handle presence/absence gracefully.
- **Rollback response**: Rate-limit case unchanged (`{success: false}`). Vercel API failure now throws AppException (caught by frontend catch block). Frontend `rollback-button.tsx` catch block updated to use exception message.

## References

- Issue: https://github.com/Okekejr/tinyops/issues/233
- Triple review synthesis: `.context/issue-233-reviews.md`
- RoleFreshnessGuard: `apps/api/src/modules/auth/guards/role-freshness.guard.ts`
- Global exception filter: `apps/api/src/common/exception-filter.ts`
- AppException: `apps/api/src/common/app-exception.ts`
