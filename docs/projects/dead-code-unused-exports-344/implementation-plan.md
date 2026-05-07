## AI Context Summary

- **Purpose**: Clean up dead code, fix compliance gaps, centralize duplicated constants, and build missing UI for orphan endpoints
- **Use When**: Implementing issue #344 — dead code, unused exports, and minor inconsistencies
- **Key Components**: overrides.controller, notifications constants, approvals.service, enforcement-gap.controller, export.processor, notifications-tab, billing-tab, approvals page
- **Critical Dependencies**: @Audit decorator (existing), EXPORT_STATUS constant (existing), notifications constants.ts (existing)
- **Common Patterns**: @Audit decorator pattern from policies.controller.ts, pagination pattern from rules.service.ts
- **Related Files**: .context/reviews/business-review-344.md, .context/reviews/ux-review-344.md, .context/reviews/consumer-review-344.md

# Issue #344: Dead Code, Unused Exports, and Minor Inconsistencies — Implementation Plan

## Skills To Be Used

- **manage-tests**: Use when implementing test files for Phase 1 (audit decorator) and Phase 2 (pagination)

## Overview

This plan addresses all 12 items from issue #344, organized into 5 phases by priority. The three reviews (Business, UX, Consumer) unanimously agree this is the highest-ROI ticket on the board — 2-4 hours of work, near-zero regression risk, each item independently deployable.

Key insight from reviews: several items flagged as "dead code" are actually **incomplete features** (orphan endpoints) or **live compliance gaps** (missing audit decorators). The plan builds missing pieces rather than blindly deleting.

## Current State Analysis

### Key Discoveries:
- `overrides.controller.ts:43-60` — approve/deny methods have `@Roles` but no `@Audit`, unlike every other mutation in the policies module
- `DIGEST_CATEGORIES` defined in 3 locations with inconsistent values — already caused shipped bug #330 (`team_updates` missing from one copy)
- `approvals.service.ts:509-525` — `listByOrg` is the only list endpoint missing `total`/`totalPages`; frontend uses fragile `length === 25` heuristic
- `enforcement-gap.controller.ts:170` — `activeGaps: summary.totalGaps - (summary.longestGap ? 0 : 0)` always evaluates to `totalGaps`
- `export.processor.ts:67` — uses hardcoded `'processing'` despite importing `EXPORT_STATUS` on line 25
- Two notification endpoints (`revoke-unsubscribe-token`, `usage-check-status`) are security/operational features designed in #303 and #301 with no frontend consumer
- `inAppEnabled` column is a reserved field — "Always on" is the correct UX decision (per Linear/Vercel patterns)

## What We're NOT Doing

- Dropping the `inAppEnabled` column (reserved for future in-app notification granularity — decision documented in UX review: Linear/Vercel also enforce "Always on" for in-app baseline channel)
- Removing the two orphan notification endpoints (building UI for them instead)
- Building an in-app notification toggle ("Always on" is the correct pattern)
- Modifying the `@tinyops/db` package (the `trackQueryStart`/`trackQueryEnd` functions live there and may have other consumers)

---

## Phase 1: Compliance Gap Fix (P0 — @Audit Decorators)

### Overview
Add missing `@Audit` decorators to override approve/deny endpoints. This is a live compliance gap in a compliance product — enterprise customers cannot prove override authorization.

### Implementation:

#### 1. Add @Audit to overrides.controller.ts
**File**: `apps/api/src/modules/policies/overrides.controller.ts`
**Changes**: Import `Audit` decorator and add it to both methods

```typescript
// Add to imports (line ~5)
import { Audit } from '../../common/interceptors/audit.interceptor';

// Add before approve method (line 43)
@Post('overrides/:id/approve')
@Roles('owner', 'admin')
@Audit({ action: 'override.approved', resourceType: 'policy' })
async approve(...)

// Add before deny method (line 53)
@Post('overrides/:id/deny')
@Roles('owner', 'admin')
@Audit({ action: 'override.denied', resourceType: 'policy' })
async deny(...)
```

**Design decision**: Use `resourceType: 'policy'` (not `'policy_override'`) so that override events appear alongside other policy actions when filtering the audit log by resource type. This matches the convention in `enforcement-gap.controller.ts` which uses `action: 'policy.gap_recheck', resourceType: 'policy'`. The `action` prefix `override.*` distinguishes them within the policy resource family.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `overrides.controller.spec.ts`: Verify approve/deny endpoints produce audit events with `action: 'override.approved'`/`'override.denied'`, `resourceType: 'policy'`, `overrideId`, and `actorId`

#### Integration Tests:
- Call POST `/overrides/:id/approve` → verify audit log entry exists with `action: 'override.approved'`, `resourceType: 'policy'`
- Call POST `/overrides/:id/deny` → verify audit log entry exists with `action: 'override.denied'`, `resourceType: 'policy'`

### Success Criteria:

#### Automated Verification:
- [ ] TypeScript compiles without errors
- [ ] Existing tests pass (no regressions)
- [ ] New audit decorator tests pass

#### Manual Verification:
- [ ] Approve an override → check audit log page shows "Override Approved" event with human-readable label (the audit log UI renders `action` values as formatted labels, e.g., `override.approved` → "Override Approved")
- [ ] Deny an override → check audit log page shows "Override Denied" event
- [ ] Filter audit log by resource type "Policy" → override events appear alongside policy CRUD events
- [ ] The override approval/denial success toast already exists in the approvals UI — no additional "recorded in audit log" copy needed since the audit trail is an infrastructure guarantee, not a per-action user notification. Users can verify via the audit log page.

---

## Phase 2: Constants Centralization (P0 — DIGEST_CATEGORIES)

### Overview
Centralize `DIGEST_CATEGORIES` and `CATEGORY_LABELS` into the existing `constants.ts` file. This duplication already caused shipped bug #330 and will cause another unless fixed.

### Implementation:

#### 1. Add to existing constants.ts
**File**: `apps/api/src/modules/notifications/constants.ts`
**Changes**: Export `DIGEST_CATEGORIES` and `CATEGORY_LABELS`

```typescript
export const DIGEST_CATEGORIES = [
  'pr_health',
  'rule_alerts',
  'policy_violations',
  'integration_issues',
  'team_updates',
] as const;

export const CATEGORY_LABELS: Record<string, string> = {
  pr_health: 'PR Health',
  rule_alerts: 'Rule Alerts',
  policy_violations: 'Policy Violations',
  integration_issues: 'Integration Issues',
  team_updates: 'Team Updates',
};
```

Note: `team_updates` was missing from some copies — this is the root cause of bug #330.

**Intentional behavior change**: After centralization, `sendTestDigest` will now include `team_updates` items in test digests (previously it did not, because its local copy of `CATEGORY_LABELS` lacked the entry). This is the desired fix — test digests should match scheduled digests.

#### 2. Replace in digest.processor.ts
**File**: `apps/api/src/modules/notifications/digest.processor.ts`
**Changes**: Remove local `DIGEST_CATEGORIES` (lines 20-24) and `CATEGORY_LABELS` (lines 26-32), import from constants

```typescript
import { DIGEST_CATEGORIES, CATEGORY_LABELS } from './constants';
```

#### 3. Replace in notifications.service.ts (two locations)
**File**: `apps/api/src/modules/notifications/notifications.service.ts`
**Changes**: Remove local `DIGEST_CATEGORIES` at lines 522-527 and 641-643, remove `CATEGORY_LABELS` at lines 679-684, import from constants

```typescript
import { DIGEST_CATEGORIES, CATEGORY_LABELS, MANDATORY_CATEGORIES, ... } from './constants';
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- Verify `DIGEST_CATEGORIES` includes `team_updates` (regression test for #330)
- Verify `CATEGORY_LABELS` has an entry for every item in `DIGEST_CATEGORIES`
- Verify all categories in `DEFAULT_PREFERENCES` with `emailFrequency: 'daily_digest'` are in `DIGEST_CATEGORIES`

### Success Criteria:

#### Automated Verification:
- [ ] TypeScript compiles without errors
- [ ] All existing notification/digest tests pass
- [ ] New constants consistency test passes
- [ ] `grep -r "const DIGEST_CATEGORIES" apps/api/src/modules/notifications/` returns only `constants.ts`

#### Manual Verification:
- [ ] Send test digest → all 5 categories included
- [ ] Scheduled digest processor runs without error

---

## Phase 3: API Consistency Fixes (P1)

### Overview
Fix three inconsistencies: missing pagination metadata, no-op ternary, and hardcoded status string.

### Implementation:

#### 1. Fix listByOrg pagination
**File**: `apps/api/src/modules/approvals/approvals.service.ts`
**Changes**: Add count query and return `total`/`totalPages` (lines 509-525)

Note: The service default is `pageSize = 20`, but the frontend explicitly passes `pageSize: 25` for history queries. The `totalPages` calculation uses whichever `pageSize` is passed, so both cases work correctly.

```typescript
async listByOrg(orgId: string, status?: string, page = 1, pageSize = 20) {
  const db = getDb();
  const offset = (page - 1) * pageSize;

  const conditions = [eq(approvals.orgId, orgId)];
  if (status) conditions.push(eq(approvals.status, status));

  const [{ count: total }] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(approvals)
    .where(and(...conditions));

  const data = await db
    .select()
    .from(approvals)
    .where(and(...conditions))
    .orderBy(desc(approvals.createdAt))
    .limit(pageSize)
    .offset(offset);

  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  return { data, total, page, pageSize, totalPages };
}
```

#### 2. Update frontend pagination
**File**: `apps/web/src/app/(dashboard)/approvals/page.tsx`
**Changes**:

**2-pre. Update api-client.ts type definition:**
**File**: `apps/web/src/lib/api-client.ts`
**Changes**: Update the `getApprovals` return type (line ~747) to include the new pagination fields as optional (for rolling-deploy safety):

```typescript
// Before:
{ data: ApprovalSummary[]; page: number; pageSize: number }

// After:
{ data: ApprovalSummary[]; page: number; pageSize: number; total?: number; totalPages?: number }
```

Fields are optional so the frontend compiles correctly even during a rolling deploy where the backend hasn't been updated yet.

**2a. Replace heuristic `hasMoreHistory` logic (lines 171-175) with proper `totalPages` check:**

```typescript
// Replace the heuristic:
// setHasMoreHistory(approved.data.length === 25 || ...)

// With proper pagination using total from API (with rolling deploy fallback):
const PAGE_SIZE = 25; // matches the explicit pageSize passed to the API
const anyHasMore = [approved, denied, expired, executionFailed, cancelled]
  .some(res => res.totalPages != null
    ? res.totalPages > historyPage
    : res.data.length === PAGE_SIZE  // fallback during rolling deploy if backend hasn't updated yet
  );
setHasMoreHistory(anyHasMore);
```

Note: During a rolling deploy where the frontend is updated before the backend, `totalPages` may be `undefined`. The fallback uses the same `PAGE_SIZE` (25) that the frontend passes to the API, not the service default (20).

**2b. Update tab chip counts to show exact totals (replace `+` suffix heuristic):**

Store `total` per status from the API response and display exact counts in tab chips instead of the `{count}{hasMoreHistory ? '+' : ''}` pattern.

**2c. Terminal state for "Load more" button:**

When `!hasMoreHistory` (all pages loaded), hide the "Load more" button entirely (do not show a disabled "All items loaded" — this matches the existing pattern for other paginated lists in the app).

**2d. Loading skeleton for paginated loads:**

When `historyLoading && historyPage > 1`, show 3 skeleton approval cards below the existing list (matching the skeleton height of real cards) with staggered entrance animation using Framer Motion (50ms delay between items). This matches the existing card animation pattern in the approvals page.

#### 3. Fix activeGaps no-op ternary
**File**: `apps/api/src/modules/policies/enforcement-gap.controller.ts`
**Changes**: Replace no-op expression at line 170

```typescript
// Before:
activeGaps: summary.totalGaps - (summary.longestGap ? 0 : 0)

// After:
activeGaps: summary.totalGaps
```

Note: The expression was likely intended to subtract resolved gaps, but `resolvedGaps` is not available in the summary. For now, simplify to `totalGaps` which is what it already computes. If resolved gap tracking is needed, that's a separate feature issue.

#### 4. Replace hardcoded 'processing'
**File**: `apps/api/src/modules/export/export.processor.ts`
**Changes**: Replace string literal at line 67

```typescript
// Before:
.set({ status: 'processing' })

// After:
.set({ status: EXPORT_STATUS.PROCESSING })
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `approvals.service.spec.ts`: Verify `listByOrg` returns `{ data, total, page, pageSize, totalPages }`
- `approvals.service.spec.ts`: Verify `totalPages` calculation (e.g., 50 items / 20 pageSize = 3 pages)
- `enforcement-gap.controller.spec.ts`: Verify `activeGaps` returns `totalGaps` directly without no-op expression (simplified pending future resolved-gaps feature)

#### Integration Tests:
- Call GET `/approvals?status=approved&page=1&pageSize=5` → response includes `total` and `totalPages`

### Success Criteria:

#### Automated Verification:
- [ ] TypeScript compiles without errors
- [ ] All existing approval and export tests pass
- [ ] New pagination tests pass
- [ ] `grep -rn "'processing'" apps/api/src/modules/export/` returns no results

#### Manual Verification:
- [ ] Approvals history page shows correct "Load more" behavior
- [ ] No phantom "Load more" button when all items are loaded (button hidden when `page >= totalPages`)
- [ ] Tab chip counts show exact numbers (no `+` suffix)
- [ ] When loading more items, skeleton cards appear below existing list
- [ ] Approvals page with zero history items shows existing empty state (confirm it already handles `total: 0` — if not, add "No approved requests yet" / similar per status)
- [ ] Enforcement gaps dashboard shows correct active count

---

## Phase 4: Dead Code Removal (P2)

### Overview
Remove confirmed dead code: unused imports, injections, exports, and service registrations. Each removal is independently safe.

### Implementation:

#### 1. Remove unused forwardRef import
**File**: `apps/api/src/modules/analytics/analytics.module.ts`
**Changes**: Remove `forwardRef` from import (line 1)

```typescript
// Before:
import { Module, forwardRef } from '@nestjs/common';

// After:
import { Module } from '@nestjs/common';
```

#### 2. Remove unused triggerQueue injection
**File**: `apps/api/src/modules/rules/rules.service.ts`
**Changes**: Remove `@InjectQueue('notification-triggers') private readonly triggerQueue: Queue` from constructor (line 22). Remove the `@InjectQueue` import only if `scheduler-retries` queue (also in this constructor) does not use it — otherwise keep the import.

**Important**: The `BullModule.registerQueue({ name: 'notification-triggers' })` registration in `rules.module.ts` MUST remain. The `scheduler-retry.processor.ts` also injects this queue (line 16) and depends on the module-level registration. We are only removing the unused injection from `RulesService`, not the queue registration itself.

#### 3. Remove executeAction dead method
**File**: `apps/api/src/modules/engine/action.service.ts`
**Changes**: Remove the `executeAction` method (lines 52-66).

**File**: `apps/api/src/modules/engine/action.service.test.ts`
**Changes**: Remove only the `describe('executeAction')` block (lines 72-84). Keep all other tests for `resolveTemplates` and `resolveJsonPath` — those are live methods used by `executor.service.ts:170`.

#### 4. Remove withTrackedDbRetry function
**File**: `apps/api/src/common/utils/db-retry.ts`
**Changes**: Remove the `withTrackedDbRetry` function (lines 74-84) and its import of `trackQueryStart`/`trackQueryEnd` from `@tinyops/db`. Do NOT modify the `@tinyops/db` package — those tracking functions are defined in `packages/db/src/index.ts` and may have other consumers or future uses.

#### 5. Remove PrHealthSlackService entirely
**File**: `apps/api/src/modules/pr-health/pr-health.module.ts`
**Changes**: Remove `PrHealthSlackService` from providers (line 32) and exports (line 39). Remove the import.
**File**: `apps/api/src/modules/pr-health/pr-health-slack.service.ts`
**Changes**: Delete the entire file (no consumers anywhere in the codebase, confirmed via grep). The service builds Slack Block Kit messages but is never injected — `PrHealthDigestService` uses `NotificationsService` directly instead.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- Verify project compiles without the removed code
- Remove only `describe('executeAction')` block (lines 72-84) from `action.service.test.ts`
- Verify `resolveTemplates` and `resolveJsonPath` tests still pass (these test live methods)

### Success Criteria:

#### Automated Verification:
- [ ] TypeScript compiles without errors (`pnpm build`)
- [ ] All existing tests pass (`pnpm test`)
- [ ] No import errors anywhere in the codebase
- [ ] `grep -rn "PrHealthSlackService" apps/api/src/` returns nothing
- [ ] `grep -rn "withTrackedDbRetry" apps/api/src/` returns nothing
- [ ] `grep -rn "executeAction" apps/api/src/modules/engine/action.service.ts` returns nothing
- [ ] `action.service.test.ts` still has `resolveTemplates` and `resolveJsonPath` tests passing

#### Manual Verification:
- [ ] API starts without errors
- [ ] PR health digest still sends correctly (uses NotificationsService, not PrHealthSlackService)

---

## Phase 5: Build Missing UI for Orphan Endpoints (P2+)

### Overview
Build minimal frontend UI for the two notification endpoints that serve real security/operational purposes but have no frontend consumer. These were designed in issues #303 (security hardening) and #301 (operational visibility).

### Implementation:

#### 1. Revoke Unsubscribe Links — Notification Settings
**File**: `apps/web/src/components/settings/notifications-tab.tsx`
**Changes**: Add a new "Email Security" section **BEFORE** the test notifications section (before line ~519, not after). Security controls outrank diagnostic utilities in information hierarchy.

**Section placement order**: Configure preferences → Quiet hours → Policy alerts → **Email Security (new)** → Test Notifications

**State management:**
```tsx
const [showRevokeConfirm, setShowRevokeConfirm] = useState(false);
const [revoking, setRevoking] = useState(false);
const [revokeCooldown, setRevokeCooldown] = useState(false);
const reducedMotion = useReducedMotion();
```

**Confirmation dialog (using existing `ConfirmationModal` component):**
```tsx
<ConfirmationModal
  open={showRevokeConfirm}
  onConfirm={handleRevokeUnsubscribeLinks}
  onCancel={() => setShowRevokeConfirm(false)}
  title="Revoke all unsubscribe links?"
  description="Every one-click unsubscribe link in previously sent emails will stop working. Anyone who clicks those links will see a message explaining they have been revoked. New links will appear in your next notification email."
  confirmLabel="Revoke links"
  confirmingLabel="Revoking..."
  confirming={revoking}
  variant="warning"
  subtext="This action cannot be undone."
/>
```

**Section JSX:**
```tsx
{/* Email Security Section — placed BEFORE Test Notifications */}
<div className="mt-8 pt-6 border-t border-edge">
  <div>
    <h4 className="text-sm font-medium text-content-primary">Email Security</h4>
    <p id="revoke-links-desc" className="text-2xs text-content-tertiary mt-1">
      Invalidates all one-click unsubscribe links in previously sent emails.
      Use this if you suspect unauthorized access to your email.
    </p>
  </div>
  <div className="mt-3">
    <Button
      variant="outline"
      size="sm"
      onClick={() => setShowRevokeConfirm(true)}
      disabled={revoking || revokeCooldown}
      aria-describedby="revoke-links-desc"
    >
      {revokeCooldown ? (
        <motion.span
          initial={reducedMotion ? {} : { scale: 0.5 }}
          animate={{ scale: 1 }}
          className="flex items-center gap-1.5"
        >
          <CheckIcon className="w-3.5 h-3.5" /> Links revoked
        </motion.span>
      ) : revoking ? 'Revoking...' : 'Revoke all unsubscribe links'}
    </Button>
  </div>
  <p className="text-2xs text-content-quaternary mt-2">
    New unsubscribe links will appear in your next notification email.
  </p>
</div>
```

**Handler logic with 30s post-success cooldown:**
```tsx
async function handleRevokeUnsubscribeLinks() {
  setRevoking(true);
  try {
    await apiClient.post('/notifications/revoke-unsubscribe-token');
    toast.success('All unsubscribe links revoked successfully');
    setRevokeCooldown(true);
    setTimeout(() => setRevokeCooldown(false), 30000);
  } catch {
    toast.error('Failed to revoke unsubscribe links. Please try again, or contact support if this persists.');
  } finally {
    setRevoking(false);
    setShowRevokeConfirm(false);
  }
}
```

**Edge case — user has never received emails**: The backend `revokeUnsubscribeToken` method succeeds silently when there are no tokens to revoke (it runs a DELETE with a WHERE clause that matches zero rows). The UI shows the same success toast — this is the correct behavior (idempotent action).

**Edge case — cooldown timer lost on navigation**: If the user navigates away from Settings and returns within 30s, the cooldown state resets (component remount). This is acceptable because: (a) the backend is idempotent (re-revoking is harmless), and (b) the confirmation dialog provides a secondary gate against accidental re-clicks.

#### 2. Usage Check Status — Billing Tab
**File**: `apps/web/src/components/settings/billing-tab.tsx`
**Changes**: Add a subtle metadata line near the usage meters (after line ~155). Only render once data is loaded (avoid layout shift).

**Data fetching (using local `useEffect` + `apiClient` matching the `notifications-tab.tsx` pattern for `digestStatus` — NOT `useSWR` which billing-tab does not use):**
```tsx
const [usageCheckStatus, setUsageCheckStatus] = useState<{ lastCheckedAt: string | null } | null>(null);

useEffect(() => {
  apiClient.get('/notifications/usage-check-status')
    .then(setUsageCheckStatus)
    .catch(() => {}); // Silent fail — informational only, no user action needed
}, [apiClient]);
```

Note: `apiClient` is a stable singleton (module-level export or context value), so the deps array satisfies the eslint `react-hooks/exhaustive-deps` rule without causing re-fetches. This matches the pattern used in `notifications-tab.tsx` for `digestStatus` fetching.

**Render (only when data is loaded — hidden until first fetch resolves):**
```tsx
{usageCheckStatus && (
  <div className="flex items-center gap-1.5">
    <p className="text-2xs text-content-tertiary">
      Usage limits last verified: {usageCheckStatus.lastCheckedAt
        ? formatRelativeTime(usageCheckStatus.lastCheckedAt)
        : 'Waiting for first check'}
    </p>
    <InfoTooltip content="Usage is checked automatically every 15 minutes during active billing periods." />
  </div>
)}
```

**Design decisions:**
- "Waiting for first check" instead of "Not yet checked" — less anxiety-inducing, implies the system will do it automatically
- Hidden until data loads — no layout shift, no "loading..." for informational-only content
- InfoTooltip provides context about check frequency without cluttering the UI
- Silent catch on error — if Redis is down, the line simply doesn't appear

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `notifications-tab.test.tsx`: Verify "Revoke all unsubscribe links" button renders, opens confirmation dialog on click, calls API on confirm, shows cooldown state after success
- `notifications-tab.test.tsx`: Verify button is disabled during cooldown period
- `billing-tab.test.tsx`: Verify usage check status displays relative time when data is present
- `billing-tab.test.tsx`: Verify usage check status is not rendered when fetch fails

### Success Criteria:

#### Automated Verification:
- [ ] TypeScript compiles without errors
- [ ] Frontend builds successfully
- [ ] Component tests pass
- [ ] `aria-describedby` attribute present on revoke button

#### Manual Verification:
- [ ] Navigate to Settings → Notifications → see "Email Security" section BEFORE "Test Notifications"
- [ ] Click "Revoke all unsubscribe links" → confirmation dialog appears with warning variant
- [ ] Confirm in dialog → button shows "Revoking..." → success toast → button shows checkmark "Links revoked" for 30s
- [ ] During cooldown, button is disabled (cannot spam)
- [ ] Navigate to Settings → Billing → see "Usage limits last verified: X ago" text with info tooltip
- [ ] If API fails or loading, the usage line is simply absent (no error state visible)
- [ ] With `prefers-reduced-motion: reduce`, animations are disabled (checkmark appears instantly)

---

## Testing Strategy

Tests are written alongside each phase using TDD principles:

- **Phase 1**: Audit decorator integration test (verify events appear in audit log)
- **Phase 2**: Constants consistency test (regression guard for #330)
- **Phase 3**: Pagination contract test (verify `total`/`totalPages` in response)
- **Phase 4**: Compilation verification (dead code removal cannot break callers)
- **Phase 5**: Component render tests (UI elements present and functional)

---

## Performance Considerations

- **Phase 3 (pagination)**: The `count(*)` query adds one extra DB round-trip per `listByOrg` call. This is negligible — the same pattern is used in every other list endpoint without issues.
- **Phase 4 (dead code)**: Removing `PrHealthSlackService` from the DI container reduces memory footprint slightly.
- **No new indexes needed**: The `approvals` table already has an index on `(orgId, status)` which covers both the count and data queries.

---

## Quality Rules Compliance (REQUIRED)

| Rule | Relevant? | How Satisfied |
|------|-----------|---------------|
| QR-001: No sequential loop updates | No | No loops introduced |
| QR-002: All queries must have limits | Yes | `listByOrg` already has `.limit(pageSize)` — unchanged. Count query returns single scalar. |
| QR-003: No raw parseInt | No | No parseInt usage |
| QR-004: JSONB typed access | No | No JSONB changes |
| QR-005: Rate limiting fails closed | No | No rate limiting changes |
| QR-006: Dedup respects TTL | No | No dedup changes |
| QR-007: Token format validation | No | No token changes |
| QR-008: Public endpoints rate limited | No | Orphan endpoints are behind auth (no `@Public()`) |
| QR-009: Fire-and-forget has error logging | Yes | No fire-and-forget introduced. Frontend awaits the revoke API call with try/catch. Backend `revokeUnsubscribeToken` method is a synchronous DB operation (awaited), not fire-and-forget. The billing usage fetch silently catches errors (informational only — acceptable per "Accepted Patterns" in audit-baseline.md for non-critical reads). |
| QR-010: Loops have timeouts | No | No loops introduced |
| QR-011: DB commit before fallible side-effects | No | No side-effects after DB writes |
| QR-012: No hardcoded string literals | Yes | Phase 3 explicitly fixes the `'processing'` violation. Phase 2 centralizes `DIGEST_CATEGORIES`. |
| QR-013: Centralized config | No | No env var access |
| QR-014: Distinct states | No | No status field changes |
| QR-015: Bulk-load before loop | No | No loops with DB calls |

---

## Migration Notes

- **No database migrations needed**: No schema changes. The `inAppEnabled` column stays as-is.
- **No breaking API changes**: Phase 3 adds fields (`total`, `totalPages`) to the response — backward-compatible. During a rolling deploy, the frontend may temporarily receive responses without `totalPages` (old backend) — the frontend code handles `undefined` gracefully by falling back to the old heuristic: `res.totalPages != null ? res.totalPages > historyPage : res.data.length === 25` (using the explicit `PAGE_SIZE` constant, not the service default of 20).
- **Safe rollback**: Each phase is independently deployable and reversible.
- **No backfill needed**: Override approve/deny actions that occurred before Phase 1 will not have audit trail entries. This is acceptable — the audit log shows events from when tracking began. No customer communication needed since this is a gap being fixed, not a regression.

---

## References

- Original issue: GitHub #344
- Review findings: `.context/reviews/business-review-344.md`, `.context/reviews/ux-review-344.md`, `.context/reviews/consumer-review-344.md`
- Bug caused by duplication: GitHub #330
- Security hardening design: GitHub #303
- Operational visibility design: GitHub #301
- Audit decorator pattern: `apps/api/src/modules/policies/policies.controller.ts:20,64-65`
- Pagination pattern: `apps/api/src/modules/policies/policies.service.ts:139`
