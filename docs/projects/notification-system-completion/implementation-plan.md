## AI Context Summary

- **Purpose**: Complete the notification system by wiring 8 email template triggers, fixing quiet hours persistence, fixing ApprovalResponse email, removing dead ExecutionMode variant, and improving notification preferences UX
- **Use When**: Implementing issue #190 (rescoped after business, consumer, and UX reviews)
- **Key Components**: NotificationsService, NotificationTriggerProcessor, EnforcementService, IntegrationsService, BillingService, TeamService, ApprovalsService, NotificationsController, notifications-tab.tsx, api-client.ts
- **Critical Dependencies**: BullMQ queues (notification-triggers, email-delivery), Redis (suppression), Resend (email delivery), Drizzle ORM (notification_preferences table)
- **Common Patterns**: `notificationsService.notify()` with emailTemplateId + emailData, BullMQ processor for async triggers, RecipientResolver for category-based routing, suppression keys for dedup
- **Related Files**: `apps/api/src/modules/notifications/`, `packages/email/src/templates/`, `apps/web/src/components/settings/notifications-tab.tsx`

# Notification System Completion — Implementation Plan

## Skills To Be Used

- **manage-tests**: Use when implementing test files in Phases 1, 2, 3, and 4

## Overview

Issue #190 was originally scoped as "remove unused code" but three parallel reviews (business, consumer, UX) revealed the code isn't dead — it's staged infrastructure for existing product features that lack wiring. This plan completes the notification system end-to-end: wiring 8 email templates to their triggers, fixing the broken quiet hours persistence, fixing misused approval response emails, removing a genuinely dead type variant, and polishing the notification preferences UI.

## Current State Analysis

### What Works
- **7 active email templates** correctly wired: Welcome, TeamInvitation, ApprovalRequest, PaymentFailed, PlanChange, DailyDigest, RuleAlert (plus PolicyEvaluationError, NotificationTest, PasswordReset, OAuthLoginHelp, RuleExecution, SystemAlert)
- **In-app notifications** fire for all categories via `notificationsService.notify()`
- **Email delivery pipeline**: BullMQ queue → EmailProcessor → Resend API with suppression, quiet hours delay, unsubscribe tokens, frequency options
- **Digest processor** aggregates daily_digest categories hourly at `digest-scheduler.ts:20`
- **Recipient resolver** routes by category (owner+admins for most, +creator for rules, +integrator for integrations)

### What's Broken
- **Quiet hours UI never persists**: `QuietHoursSection` calls `onChange` which only updates React state (`notifications-tab.tsx:69-75`). No API endpoint exists to save. Backend reads from `_quiet_hours` category row (`notifications.service.ts:429-444`) that is never written.
- **Approval responses use wrong template**: `approve()` and `deny()` both use `emailTemplateId: 'approval-request'` with hacked data like `triggerEvent: 'Approved'` (`approvals.service.ts:209,285`). The dedicated `approval-response` template exists but isn't used.

### What's Missing (8 Unwired Templates)
| Template | Category | Feature Exists? | Trigger Point |
|----------|----------|-----------------|---------------|
| `approval-response` | approvals | Yes — approvals.service.ts | approve()/deny() use wrong template |
| `cost-guard-alert` | cost_guard | Partial — pack rules only, no threshold monitor | Need scheduled usage check |
| `deploy-safety-alert` | deploy_safety | Partial — pack rules only, no risk evaluator | Need deployment event handler |
| `policy-violation` | policy_violations | Yes — enforcement.service.ts evaluates | Only errors trigger, not violations |
| `integration-issue` | integration_issues | Yes — checkHealth() exists | No failure notification on unhealthy |
| `integration-restored` | integration_issues | Yes — checkHealth() exists | No recovery notification |
| `usage-limit` | billing | Yes — getUsage() tracks daily limits | No threshold alert |
| `invitation-reminder` | team_updates | Yes — invitations have expiresAt | No scheduled reminder |

### Key Discoveries
- `computeQuietHoursDelay()` at `notifications.service.ts:421-473` correctly reads and computes delay — only the save path is missing
- `getAllPreferences()` at `notifications.service.ts:305` filters out `_quiet_hours` from the response, so it won't conflict with the preferences matrix
- `DigestScheduler` runs hourly (`digest-scheduler.ts:21`), pattern for adding more scheduled jobs
- `NotificationsModule` at `notifications.module.ts:16-40` registers all queues and processors — new processors need registration here
- `RecipientResolver` already handles all 10 categories including `cost_guard`, `deploy_safety`, `integration_issues`
- `QUIET_HOURS_EXEMPT_CATEGORIES` = `['billing', 'security', 'rule_alerts']` — hardcoded at `constants.ts:3`

## What We're NOT Doing

- No new DB migrations (quiet hours columns already exist, exceptions stay hardcoded server-side)
- No Slack integration (stays "Coming soon" — consider a single banner instead of per-row text in a future PR)
- No email template preview in preferences (nice-to-have, tracked separately)
- No role-aware default preferences
- No changes to the digest processor or suppression service
- No changes to the email rendering pipeline or Resend integration
- No user-configurable quiet hours exceptions (hardcoded `QUIET_HOURS_EXEMPT_CATEGORIES` covers critical categories; making them configurable requires a DB schema change)
- No rollout communication for new email types (existing users have all categories `emailEnabled: true` by default — this matches the product's current defaults and these triggers will only fire for features users actively use)

## Implementation Approach

Four phases, each independently testable and deployable:
1. **Quick wins** — ExecutionMode cleanup + ApprovalResponse fix (no new infrastructure)
2. **Quiet hours persistence** — Complete the broken save flow (API + frontend)
3. **Wire email triggers** — Connect 7 remaining templates to product events (the 8th, ApprovalResponse, is fixed in Phase 1)
4. **Preferences UI polish** — Inline descriptions, notification health summary, accessibility fixes

---

## Phase 1: Fix ApprovalResponse Email ✅

### Overview
Fix the approval response emails to use the correct template. The ExecutionMode `'test'` removal listed in the original issue is already done — confirmed `ExecutionMode = 'live' | 'shadow'` at `execution.ts:3`.

### Implementation

#### 1. Fix ApprovalResponse template wiring
**File**: `apps/api/src/modules/approvals/approvals.service.ts`
**Changes**: Replace `approval-request` with `approval-response` template for approve/deny/execution-failed notifications. Update emailData to match `ApprovalResponseProps`.

**For `approve()` success path (lines 198-221):**
```typescript
emailTemplateId: 'approval-response',
emailSubject: `Approved: ${ruleName}`,
emailData: {
  status: 'approved',
  ruleName,
  responderName: 'A team member',
  respondedAt: new Date().toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' }),
  executionStatus: 'success',
  approvalId,
  appUrl: FRONTEND_URL,
},
```

**For `approve()` execution-failed path (lines 174-197):**
```typescript
emailTemplateId: 'approval-response',
emailSubject: `Action failed: ${ruleName}`,
emailData: {
  status: 'approved',
  ruleName,
  responderName: 'A team member',
  respondedAt: new Date().toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' }),
  executionStatus: 'failed',
  approvalId,
  appUrl: FRONTEND_URL,
},
```

**For `deny()` path (lines 273-296):**
```typescript
emailTemplateId: 'approval-response',
emailSubject: `Denied: ${deniedRuleName}`,
emailData: {
  status: 'denied',
  ruleName: deniedRuleName,
  responderName: 'A team member',
  respondedAt: new Date().toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' }),
  comment,
  approvalId,
  appUrl: FRONTEND_URL,
},
```

### Tests (TDD)

#### Unit Tests
- **approvals.service.test.ts**: Verify `approve()` calls `notify()` with `emailTemplateId: 'approval-response'` and correct `ApprovalResponseProps` shape
- **approvals.service.test.ts**: Verify `deny()` calls `notify()` with `status: 'denied'` and includes comment
- **approvals.service.test.ts**: Verify execution-failed path sends `executionStatus: 'failed'`

### Success Criteria

#### Automated Verification
- [ ] `pnpm tsc --noEmit` passes
- [ ] Existing approval tests pass
- [ ] New approval response template tests pass

#### Manual Verification
- [ ] Approve an approval request → email uses "Your request was approved" format with StatusIndicator, not "Approval Request"
- [ ] Deny an approval → email shows denial with comment and danger StatusIndicator
- [ ] Execution-failed → email shows "approved" status with `executionStatus: 'failed'` AlertBox

---

## Phase 2: Quiet Hours Persistence ✅

### Overview
Complete the broken quiet hours feature by adding a backend save endpoint and wiring the frontend to call it. The backend read logic already works (`computeQuietHoursDelay`), only the write path is missing.

### Implementation

#### 1. Add quiet hours API endpoints
**File**: `apps/api/src/modules/notifications/notifications.controller.ts`
**Changes**: Add `GET` and `PATCH /api/notifications/quiet-hours` endpoints. **Route placement**: these MUST be added BEFORE the root `@Get()` handler at line 60 to avoid any route ambiguity — static segments before parameterized ones.

**Required imports**: Add `HttpStatus` to the `@nestjs/common` import (line 1-11), and add `import { AppException } from '../../common/app-exception';` — these are needed for the validation throws below.

```typescript
@Get('quiet-hours')
async getQuietHours(@Req() req: AuthenticatedRequest) {
  return this.notificationsService.getQuietHours(
    req.user.userId,
    req.user.orgId,
  );
}

@Patch('quiet-hours')
async updateQuietHours(
  @Req() req: AuthenticatedRequest,
  @Body() body: {
    enabled: boolean;
    start: string;
    end: string;
    timezone: string;
  },
) {
  // Input validation — throw AppException (consistent with codebase pattern, e.g. integrations.service.ts:38)
  const startNum = parseInt(body.start, 10);
  const endNum = parseInt(body.end, 10);
  if (
    typeof body.enabled !== 'boolean' ||
    isNaN(startNum) || startNum < 0 || startNum > 23 ||
    isNaN(endNum) || endNum < 0 || endNum > 23 ||
    typeof body.timezone !== 'string' || body.timezone.length > 64
  ) {
    throw new AppException({
      code: 'VALIDATION_FAILED',
      message: 'Invalid quiet hours configuration: start/end must be 0-23, timezone max 64 chars',
      status: HttpStatus.BAD_REQUEST,
    });
  }

  // Validate timezone is a recognized IANA timezone (authoritative check, no regex needed)
  try {
    Intl.DateTimeFormat(undefined, { timeZone: body.timezone });
  } catch {
    throw new AppException({
      code: 'VALIDATION_FAILED',
      message: 'Invalid timezone',
      status: HttpStatus.BAD_REQUEST,
    });
  }

  await this.notificationsService.updateQuietHours(
    req.user.userId,
    req.user.orgId,
    { enabled: body.enabled, start: body.start, end: body.end, timezone: body.timezone },
  );
  return { success: true };
}
```

#### 2. Add service methods for quiet hours persistence
**File**: `apps/api/src/modules/notifications/notifications.service.ts`
**Changes**: Add `updateQuietHours()` and `getQuietHours()` methods. The `_quiet_hours` row reuses the `notification_preferences` table. Note: `emailEnabled` and `emailFrequency` are NOT NULL columns — explicitly provide defaults on insert.

> **Design decision (from reviews):** Quiet hours exceptions are NOT user-configurable. The backend uses `QUIET_HOURS_EXEMPT_CATEGORIES` (hardcoded: billing, security, rule_alerts) at `constants.ts:3`. The frontend shows these as informational (locked pills) and does not persist them. This avoids a DB schema change and keeps the security-critical "billing always delivers" guarantee server-side.

```typescript
async updateQuietHours(
  userId: string,
  orgId: string,
  config: {
    enabled: boolean;
    start: string;
    end: string;
    timezone: string;
  },
): Promise<void> {
  const db = getDb();
  const existing = await db
    .select({ id: notificationPreferences.id })
    .from(notificationPreferences)
    .where(
      and(
        eq(notificationPreferences.userId, userId),
        eq(notificationPreferences.orgId, orgId),
        eq(notificationPreferences.category, '_quiet_hours'),
      ),
    )
    .limit(1);

  const values = {
    quietHoursEnabled: config.enabled,
    quietHoursStart: config.start,
    quietHoursEnd: config.end,
    quietHoursTimezone: config.timezone,
    updatedAt: new Date(),
  };

  if (existing.length > 0) {
    await db
      .update(notificationPreferences)
      .set(values)
      .where(eq(notificationPreferences.id, existing[0].id));
  } else {
    await db.insert(notificationPreferences).values({
      userId,
      orgId,
      category: '_quiet_hours',
      emailEnabled: true,
      emailFrequency: 'immediate',
      ...values,
    });
  }
}

async getQuietHours(
  userId: string,
  orgId: string,
): Promise<{
  enabled: boolean;
  start: string;
  end: string;
  timezone: string;
}> {
  const db = getDb();
  const [row] = await db
    .select({
      enabled: notificationPreferences.quietHoursEnabled,
      start: notificationPreferences.quietHoursStart,
      end: notificationPreferences.quietHoursEnd,
      timezone: notificationPreferences.quietHoursTimezone,
    })
    .from(notificationPreferences)
    .where(
      and(
        eq(notificationPreferences.userId, userId),
        eq(notificationPreferences.orgId, orgId),
        eq(notificationPreferences.category, '_quiet_hours'),
      ),
    )
    .limit(1);

  return {
    enabled: row?.enabled ?? false,
    start: row?.start ?? '21',
    end: row?.end ?? '8',
    timezone: row?.timezone ?? 'UTC',
  };
}
```

#### 3. Add API client methods
**File**: `apps/web/src/lib/api-client.ts`
**Changes**: Add two methods after `sendTestNotification`

```typescript
getQuietHours: () =>
  request<{
    enabled: boolean;
    start: string;
    end: string;
    timezone: string;
  }>('/api/notifications/quiet-hours'),

updateQuietHours: (config: {
  enabled: boolean;
  start: string;
  end: string;
  timezone: string;
}) =>
  request<{ success: boolean }>('/api/notifications/quiet-hours', {
    method: 'PATCH',
    body: JSON.stringify(config),
  }),
```

#### 4. Fix HOUR_OPTIONS to cover full 24-hour range
**File**: `apps/web/src/components/settings/notifications-tab.tsx`
**Changes**: Replace the existing `HOUR_OPTIONS` (lines 55-59) which only generates hours 6-22 (6 AM to 10 PM). Users cannot set quiet hours starting at 11 PM or ending before 6 AM — the most common overnight schedules.

```typescript
const HOUR_OPTIONS = Array.from({ length: 24 }, (_, i) => {
  const label = i === 0 ? '12 AM' : i < 12 ? `${i} AM` : i === 12 ? '12 PM' : `${i - 12} PM`;
  return { value: String(i), label };
});
```

#### 5. Wire QuietHoursSection to persist via API
**File**: `apps/web/src/components/settings/notifications-tab.tsx`
**Changes**:
- Update React import to include `useRef`: `import { useState, useEffect, useCallback, useRef } from 'react';`
- Import `useReducedMotion` from framer-motion: `import { motion, AnimatePresence, useReducedMotion } from 'framer-motion';`
- Load quiet hours from API on mount
- **Split save strategy**: toggle fires immediately (no debounce), time selectors debounce at 800ms
- Show save confirmation with error recovery (rollback on failure)

Replace the quiet hours state initialization (lines 69-75) and add persistence:

```typescript
const [quietHours, setQuietHours] = useState<QuietHoursValue>({
  enabled: false,
  start: '21',
  end: '8',
  timezone: typeof window !== 'undefined' ? Intl.DateTimeFormat().resolvedOptions().timeZone : 'UTC',
  exceptions: ['billing', 'security', 'rule_alerts'],
});
const [quietHoursSaving, setQuietHoursSaving] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
const quietHoursSaveTimer = useRef<ReturnType<typeof setTimeout>>(null);
const lastSavedQuietHours = useRef<QuietHoursValue | null>(null);
const prefersReducedMotion = useReducedMotion();
```

Add load effect (with error handling that shows a warning instead of silently swallowing):

```typescript
const [quietHoursLoadError, setQuietHoursLoadError] = useState(false);

useEffect(() => {
  apiClient.getQuietHours().then((data) => {
    const loaded = {
      enabled: data.enabled,
      start: data.start,
      end: data.end,
      timezone: data.timezone,
      exceptions: ['billing', 'security', 'rule_alerts'],
    };
    setQuietHours(loaded);
    lastSavedQuietHours.current = loaded;
  }).catch(() => {
    setQuietHoursLoadError(true);
  });
}, []);
```

Add save handler with split debounce (immediate for toggle, 800ms for values):

```typescript
const saveQuietHours = useCallback((value: QuietHoursValue, immediate = false) => {
  setQuietHours(value);
  if (quietHoursSaveTimer.current) clearTimeout(quietHoursSaveTimer.current);

  const doSave = async () => {
    setQuietHoursSaving('saving');
    try {
      await apiClient.updateQuietHours({
        enabled: value.enabled,
        start: value.start,
        end: value.end,
        timezone: value.timezone,
      });
      lastSavedQuietHours.current = value;
      setQuietHoursSaving('saved');
      setTimeout(() => setQuietHoursSaving('idle'), 1500);
    } catch {
      // Rollback to last known server state
      if (lastSavedQuietHours.current) {
        setQuietHours(lastSavedQuietHours.current);
      }
      setQuietHoursSaving('error');
      // Error persists until next successful save (no auto-clear)
    }
  };

  if (immediate) {
    doSave();
  } else {
    quietHoursSaveTimer.current = setTimeout(doSave, 800);
  }
}, []);
```

Update QuietHoursSection usage:
```tsx
<QuietHoursSection
  value={quietHours}
  onChange={saveQuietHours}
  saveState={quietHoursSaving}
  loadError={quietHoursLoadError}
  prefersReducedMotion={prefersReducedMotion ?? false}
/>
```

#### 6. Reframe exceptions UI — separate system-required from informational
**File**: `apps/web/src/components/settings/notifications-tab.tsx`
**Changes**: Exceptions are NOT user-configurable (backed by hardcoded `QUIET_HOURS_EXEMPT_CATEGORIES`). Show them as informational only — split into system-required (always delivers) and informational display. Remove the `toggleException` handler and `ALL_EXCEPTION_CATEGORIES` interactivity.

Replace the exceptions section in `QuietHoursSection`:
```tsx
<div>
  <p className="text-2xs text-content-tertiary mb-2">
    Always delivers during Do Not Disturb:
  </p>
  <div className="flex flex-wrap gap-1.5">
    {[
      { id: 'billing', label: 'Billing' },
      { id: 'security', label: 'Security' },
      { id: 'rule_alerts', label: 'Rule alerts' },
    ].map((cat) => (
      <span
        key={cat.id}
        className="px-3.5 py-2.5 rounded-full text-2xs font-medium bg-surface-tertiary text-content-tertiary border border-edge/30"
      >
        {cat.label}
        <Lock className="w-2 h-2 ml-1 inline" />
      </span>
    ))}
  </div>
  <p className="text-2xs text-content-tertiary mt-2">
    Billing is always exempt because payment failures require immediate attention.
  </p>
</div>
```

> **Why not user-configurable?** The backend hardcodes `QUIET_HOURS_EXEMPT_CATEGORIES` and the previous UI let users toggle exceptions that were never persisted. Making them configurable requires a DB schema change (jsonb column) and backend logic changes. Since the hardcoded set covers the critical categories, this is deferred.

#### 7. Rewrite QuietHoursSection with full accessibility and error recovery
**File**: `apps/web/src/components/settings/notifications-tab.tsx`
**Changes**: Updated component signature with all new props, proper `role="switch"` + `aria-checked`, focus-visible rings, error recovery display, reduced motion support, and quiet hours window preview.

```tsx
function QuietHoursSection({
  value,
  onChange,
  saveState,
  loadError,
  prefersReducedMotion,
}: {
  value: QuietHoursValue;
  onChange: (v: QuietHoursValue, immediate?: boolean) => void;
  saveState?: 'idle' | 'saving' | 'saved' | 'error';
  loadError?: boolean;
  prefersReducedMotion?: boolean;
}) {
```

DND toggle — reuse the existing `Toggle` component (`apps/web/src/components/ui/toggle.tsx`) which already handles `role="switch"`, `aria-checked`, keyboard events (Space/Enter), `focus-visible`, and `type="button"`:
```tsx
import { Toggle } from '@/components/ui/toggle';

<Toggle
  aria-label="Do Not Disturb"
  checked={value.enabled}
  onChange={(checked) => onChange({ ...value, enabled: checked }, true)}
  size="sm"
/>
```

Save state indicators next to the "Do Not Disturb" label, with `aria-live` for screen reader announcements (matches `profile-tab.tsx:374` pattern):
```tsx
{/* Visual indicators */}
{saveState === 'saving' && <Loader2 className="w-3 h-3 text-content-tertiary animate-spin" />}
{saveState === 'saved' && (
  <motion.span
    initial={prefersReducedMotion ? false : { opacity: 0, scale: 0.5 }}
    animate={{ opacity: 1, scale: 1 }}
  >
    <Check className="w-3 h-3 text-success" />
  </motion.span>
)}
{saveState === 'error' && (
  <button
    onClick={() => onChange(value, true)}
    className="flex items-center gap-1 text-2xs text-danger hover:text-danger/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-danger/50 focus-visible:ring-offset-2 focus-visible:ring-offset-surface-primary rounded"
  >
    <AlertTriangle className="w-3 h-3" />
    <span>Not saved. Retry</span>
  </button>
)}

{/* Screen reader announcements */}
<span className="sr-only" aria-live="polite" aria-atomic="true">
  {saveState === 'saving' && 'Saving quiet hours settings'}
  {saveState === 'saved' && 'Quiet hours settings saved'}
  {saveState === 'error' && 'Failed to save quiet hours settings. Retry available.'}
</span>
```

Load error warning:
```tsx
{loadError && (
  <p className="text-2xs text-warning mt-1">
    Couldn't load your DND settings. They may still be active on the server.
  </p>
)}
```

Quiet hours window preview (below time selectors):
```tsx
{value.enabled && (
  <span className="text-2xs text-content-tertiary mt-1 block">
    {formatHourLabel(value.start)} to {formatHourLabel(value.end)} ({value.timezone})
  </span>
)}
```

Where `formatHourLabel` is a module-scope helper (hoisted above both `NotificationsTab` and `QuietHoursSection` so Phase 4's DND indicator can also use it):
```typescript
function formatHourLabel(hour: string): string {
  const h = parseInt(hour, 10);
  if (h === 0) return '12 AM';
  if (h < 12) return `${h} AM`;
  if (h === 12) return '12 PM';
  return `${h - 12} PM`;
}
```

AnimatePresence with reduced motion:
```tsx
<motion.div
  initial={prefersReducedMotion ? false : { height: 0, opacity: 0 }}
  animate={{ height: 'auto', opacity: 1 }}
  exit={prefersReducedMotion ? undefined : { height: 0, opacity: 0 }}
  transition={{ duration: prefersReducedMotion ? 0 : 0.2 }}
  className="overflow-hidden"
>
```

Time selectors with `aria-label` for screen readers and debounced save (`immediate` defaults to `false`):
```tsx
<select
  aria-label="Quiet hours start time"
  value={value.start}
  onChange={(e) => onChange({ ...value, start: e.target.value })}
  className="h-7 px-1.5 rounded-md bg-surface-tertiary border border-edge/50 text-2xs text-content-primary sm:min-h-0 min-h-[44px]"
>
  {HOUR_OPTIONS.map((h) => (
    <option key={h.value} value={h.value}>{h.label}</option>
  ))}
</select>
<span className="text-xs text-content-tertiary">to</span>
<select
  aria-label="Quiet hours end time"
  value={value.end}
  onChange={(e) => onChange({ ...value, end: e.target.value })}
  className="h-7 px-1.5 rounded-md bg-surface-tertiary border border-edge/50 text-2xs text-content-primary sm:min-h-0 min-h-[44px]"
>
  {HOUR_OPTIONS.map((h) => (
    <option key={h.value} value={h.value}>{h.label}</option>
  ))}
</select>
```

### Tests (TDD)

#### Unit Tests
- **notifications.service.test.ts**: `updateQuietHours()` upserts `_quiet_hours` row correctly (insert with NOT NULL defaults when new, update when existing)
- **notifications.service.test.ts**: `getQuietHours()` returns defaults when no row exists
- **notifications.service.test.ts**: `getQuietHours()` returns saved values when row exists
- **notifications.controller.test.ts**: `PATCH /api/notifications/quiet-hours` validates input (rejects non-numeric start/end, invalid timezone, out-of-range hours)
- **notifications.controller.test.ts**: `PATCH /api/notifications/quiet-hours` calls service with correct params on valid input
- **notifications.controller.test.ts**: `GET /api/notifications/quiet-hours` returns quiet hours config

#### Integration Tests
- **notifications-tab.test.tsx**: DND toggle fires API immediately (not debounced)
- **notifications-tab.test.tsx**: Time selector changes are debounced at 800ms
- **notifications-tab.test.tsx**: QuietHoursSection loads saved state on mount
- **notifications-tab.test.tsx**: On save error, UI reverts to last-saved state and shows "Not saved. Retry"
- **notifications-tab.test.tsx**: HOUR_OPTIONS covers all 24 hours (0-23)
- **notifications-tab.test.tsx**: DND toggle has `role="switch"` and `aria-checked`

### Success Criteria

#### Automated Verification
- [ ] `pnpm tsc --noEmit` passes
- [ ] Service unit tests pass for updateQuietHours and getQuietHours
- [ ] Controller tests pass for both endpoints including validation
- [ ] Component tests pass for accessibility and save behavior

#### Manual Verification
- [ ] Toggle DND on, set hours to 11 PM - 5 AM (hours 23 and 5), refresh page → settings persist
- [ ] Green checkmark appears after saving, error shows "Not saved. Retry" with rollback
- [ ] System-required exceptions (Billing, Security, Rule alerts) show as non-interactive pills with lock icon
- [ ] Email sent during quiet hours is delayed until end of quiet period
- [ ] DND toggle shows visible focus ring when tabbed to with keyboard
- [ ] Timezone displays next to time selectors (e.g., "9 PM to 8 AM (America/New_York)")

---

## Phase 3: Wire Email Template Triggers ✅

### Overview
Connect the 7 remaining unwired email templates to their product events. Each trigger follows the same pattern: detect event → resolve recipients → call `notificationsService.notify()` with the template ID and props.

### Implementation

#### 1. PolicyViolation trigger — wire actual violations (not just errors)
**File**: `apps/api/src/modules/notifications/notification-trigger.processor.ts`
**Changes**: Add new trigger type `policy_violation` and handler

Add interface:
```typescript
interface PolicyViolationTrigger {
  type: 'policy_violation';
  orgId: string;
  policyId: string;
  policyName: string;
  policySlug: string;
  repo: string;
  prNumber: number;
  enforcementLevel: string;
  violationMessage: string;
}
```

Add to `TriggerData` union:
```typescript
type TriggerData = RuleFailureTrigger | SystemAlertTrigger | PolicyEvaluationFailureTrigger | PolicyViolationTrigger;
```

Add case in `process()` switch:
```typescript
case 'policy_violation':
  await this.handlePolicyViolation(data as PolicyViolationTrigger);
  break;
```

Add handler:
```typescript
private async handlePolicyViolation(data: PolicyViolationTrigger): Promise<void> {
  const frontendUrl = process.env.FRONTEND_URL ?? 'https://tinyops.cc';
  const severity = data.enforcementLevel === 'block' ? 'danger' : 'warning';

  await this.notificationsService.notify({
    orgId: data.orgId,
    category: 'policy_violations',
    title: `Policy violated: ${data.policyName}`,
    body: data.violationMessage.slice(0, 200),
    actionUrl: `${frontendUrl}/policies/${data.policyId}`,
    resourceType: 'policy',
    resourceId: data.policyId,
    severity,
    recipients: await this.recipientResolver.resolve(data.orgId, 'policy_violations'),
    emailTemplateId: 'policy-violation',
    emailSubject: `Policy violated: ${data.policyName}`,
    emailData: {
      severity,
      policyName: data.policyName,
      repoName: data.repo,
      prNumber: data.prNumber,
      enforcementLevel: data.enforcementLevel,
      violationMessage: data.violationMessage,
      appUrl: frontendUrl,
    },
    suppressionKey: `policy-violation:${data.policyId}`,
    suppressionWindowMs: 3_600_000,
  });
}
```

**File**: `apps/api/src/modules/policies/enforcement.service.ts`
**Changes**: After a policy evaluation fails (not an error, but `passed === false`), queue a `policy_violation` trigger.

After line 246 (`if (!passed) { await this.checkAndTripCircuitBreaker(policy.id); }`), add:
```typescript
if (!passed && enforcementLevel !== 'advisory') {
  this.triggerQueue
    .add('policy-violation', {
      type: 'policy_violation',
      orgId,
      policyId: policy.id,
      policyName: policy.name,
      policySlug: policy.slug,
      repo,
      prNumber,
      enforcementLevel,
      violationMessage: violationMessage ?? description,
    }, { attempts: 1, removeOnComplete: { count: 50 } })
    .catch((queueErr) => log.warn({ err: queueErr }, 'Failed to enqueue policy violation notification'));
}
```

#### 2. IntegrationIssue + IntegrationRestored triggers
**File**: `apps/api/src/modules/integrations/integrations.service.ts`
**Changes**: Enhance `checkHealth()` to detect transitions and notify

Add state tracking and notification logic to `checkHealth()` at line 212. Notifications are fire-and-forget (wrapped in `void Promise.resolve().then(...)`) to avoid slowing the health check critical path — `countAffectedRules` and `getIntegrationRecipients` add DB queries that callers (e.g., integration list page) shouldn't wait for:

```typescript
async checkHealth(orgId: string, providerName: string): Promise<{ healthy: boolean }> {
  const cacheKey = `${orgId}:${providerName}`;
  const cached = this.healthCache.get(cacheKey);
  if (cached && Date.now() - cached.checkedAt < 10 * 60 * 1000) {
    return { healthy: cached.healthy };
  }

  const wasHealthy = cached?.healthy;

  let healthy: boolean;
  try {
    const creds = await this.getCredentials(orgId, providerName);
    const provider = this.getProvider(providerName);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3000);
    try {
      const { valid } = await provider.validateCredentials(creds);
      healthy = valid;
    } finally {
      clearTimeout(timer);
    }
  } catch {
    healthy = false;
  }

  this.healthCache.set(cacheKey, { healthy, checkedAt: Date.now() });

  // Fire-and-forget: don't block the health check response
  const displayName = providerName.charAt(0).toUpperCase() + providerName.slice(1);

  if (wasHealthy === true && !healthy) {
    void Promise.resolve().then(async () => {
      const affectedRuleCount = await this.countAffectedRules(orgId, providerName);
      this.notificationsService.notify({
      orgId,
      category: 'integration_issues',
      title: `${displayName} disconnected`,
      body: `Your ${displayName} integration needs reconnection. ${affectedRuleCount} rule${affectedRuleCount !== 1 ? 's' : ''} affected.`,
      actionUrl: '/integrations',
      resourceType: 'integration',
      resourceId: `${orgId}:${providerName}`,
      severity: 'warning',
      recipients: await this.getIntegrationRecipients(orgId),
      emailTemplateId: 'integration-issue',
      emailSubject: `${displayName} needs reconnection`,
      emailData: {
        providerName: displayName,
        reason: `Your ${displayName} access token has expired or been revoked. Rules depending on ${displayName} data will not execute until reconnected.`,
        affectedRuleCount,
        appUrl: process.env.FRONTEND_URL ?? 'https://tinyops.cc',
      },
      suppressionKey: `integration-issue:${orgId}:${providerName}`,
      suppressionWindowMs: 3_600_000,
      }).catch((error) => log.warn({ error: String(error) }, 'Failed to send integration issue notification'));
    }).catch((error) => log.warn({ error: String(error) }, 'Integration issue notification pipeline error'));
  } else if (wasHealthy === false && healthy) {
    void Promise.resolve().then(async () => {
      this.notificationsService.notify({
      orgId,
      category: 'integration_issues',
      title: `${displayName} reconnected`,
      body: `Your ${displayName} integration is back online. All dependent rules will resume.`,
      actionUrl: '/integrations',
      resourceType: 'integration',
      resourceId: `${orgId}:${providerName}`,
      severity: 'success',
      recipients: await this.getIntegrationRecipients(orgId),
      emailTemplateId: 'integration-restored',
      emailSubject: `${displayName} is back online`,
      emailData: {
        providerName: displayName,
        restoredAt: new Date().toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' }),
        appUrl: process.env.FRONTEND_URL ?? 'https://tinyops.cc',
      },
      }).catch((error) => log.warn({ error: String(error) }, 'Failed to send integration restored notification'));
    }).catch((error) => log.warn({ error: String(error) }, 'Integration restored notification pipeline error'));
  }

  return { healthy };
}
```

Add helper methods and inject `RecipientResolver`:

**Constructor change** — `IntegrationsService` needs `RecipientResolver` added. Since `IntegrationsModule` already imports `NotificationsModule` (which exports `RecipientResolver`), this is safe — no circular dependency (direction is unidirectional).

```typescript
constructor(
  private readonly notificationsService: NotificationsService,
  private readonly recipientResolver: RecipientResolver,
) { ... }
```

```typescript
private async countAffectedRules(orgId: string, providerName: string): Promise<number> {
  const db = getDb();
  const [{ count }] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(rules)
    .where(
      and(
        eq(rules.orgId, orgId),
        sql`${rules.mode} != 'disabled'`,
        or(
          sql`${rules.conditionConfig}->>'provider' = ${providerName}`,
          sql`${rules.actionConfig}->>'provider' = ${providerName}`,
        ),
      ),
    );
  return count;
}

private async getIntegrationRecipients(orgId: string) {
  return this.recipientResolver.resolve(orgId, 'integration_issues');
}
```

> **Known limitation (from reviews):** Integration health transitions rely on in-memory `healthCache` Map. After server restart, `previousState` is `undefined`, so the first health check won't trigger a transition notification. This means down-transitions during restart are silently missed. Acceptable for MVP — document as known limitation. To fix later, persist health state in Redis.

#### 3. UsageLimit trigger — BullMQ scheduled processor
**File**: `apps/api/src/modules/notifications/usage-limit.scheduler.ts` (NEW — scheduler)
**File**: `apps/api/src/modules/notifications/usage-limit.processor.ts` (NEW — processor)

> **Critical fix from reviews:** `@nestjs/schedule` does NOT exist in this project. All scheduling uses BullMQ repeatable jobs via `OnModuleInit`, following the `DigestScheduler` pattern at `digest-scheduler.ts`.

**Scheduler** — registers the repeatable job on module init:
```typescript
import { Injectable, OnModuleInit } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { logger } from '../../common/logger';

@Injectable()
export class UsageLimitScheduler implements OnModuleInit {
  constructor(
    @InjectQueue('usage-limit') private readonly usageLimitQueue: Queue,
  ) {}

  async onModuleInit() {
    const existing = await this.usageLimitQueue.getRepeatableJobs();
    for (const job of existing) {
      if (job.name === 'check-usage-limits') {
        await this.usageLimitQueue.removeRepeatableByKey(job.key);
      }
    }

    await this.usageLimitQueue.add(
      'check-usage-limits',
      {},
      {
        repeat: { pattern: '0 * * * *' },
        removeOnComplete: { count: 24 },
        removeOnFail: { count: 48 },
      },
    );

    logger.info('Usage limit check cron registered (hourly)');
  }
}
```

**Processor** — handles the repeatable job with concurrency limiter:
```typescript
import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Job } from 'bullmq';
import { getDb, organizations, executions, users } from '@tinyops/db';
import { eq, and, gte, sql } from 'drizzle-orm';
import { PLAN_LIMITS, type PlanType } from '@tinyops/shared';
import { NotificationsService } from './notifications.service';
import { RecipientResolver } from './recipient-resolver';
import { logger } from '../../common/logger';

@Processor('usage-limit', { concurrency: 1 })
export class UsageLimitProcessor extends WorkerHost {
  constructor(
    private readonly notificationsService: NotificationsService,
    private readonly recipientResolver: RecipientResolver,
  ) {
    super();
  }

  async process(_job: Job): Promise<void> {
    const db = getDb();
    const orgs = await db
      .select({ id: organizations.id, plan: organizations.plan, name: organizations.name })
      .from(organizations);

    const BATCH_SIZE = 10;
    for (let i = 0; i < orgs.length; i += BATCH_SIZE) {
      const batch = orgs.slice(i, i + BATCH_SIZE);
      await Promise.allSettled(batch.map((org) => this.checkOrgUsage(org)));
    }
  }

  private async checkOrgUsage(org: { id: string; plan: string | null; name: string }) {
    const db = getDb();
    const plan = (org.plan ?? 'free') as PlanType;
    const limits = PLAN_LIMITS[plan];
    if (!limits || limits.maxExecutionsPerDay === -1) return;

    const [{ execToday }] = await db
      .select({ execToday: sql<number>`count(*)::int` })
      .from(executions)
      .where(and(
        eq(executions.orgId, org.id),
        gte(executions.startedAt, sql`date_trunc('day', now())`),
      ));

    const percentage = Math.round((execToday / limits.maxExecutionsPerDay) * 100);
    if (percentage < 80) return;

    const frontendUrl = process.env.FRONTEND_URL ?? 'https://tinyops.cc';
    const nextPlan = this.getNextPlan(plan);

    const recipients = await this.recipientResolver.resolve(org.id, 'billing');
    const ownerRecipient = recipients[0];
    if (!ownerRecipient) return;

    const [owner] = ownerRecipient.userId
      ? await db.select({ name: users.name }).from(users).where(eq(users.id, ownerRecipient.userId)).limit(1)
      : [{ name: 'there' }];

    await this.notificationsService.notify({
      orgId: org.id,
      category: 'billing',
      title: `Approaching daily limit: ${percentage}%`,
      body: `${execToday} of ${limits.maxExecutionsPerDay} daily executions used.`,
      actionUrl: `${frontendUrl}/settings?tab=billing`,
      resourceType: 'billing',
      resourceId: `usage-${org.id}`,
      severity: percentage >= 90 ? 'danger' : 'warning',
      recipients,
      emailTemplateId: 'usage-limit',
      emailSubject: percentage >= 90
        ? `Running out of executions today — ${percentage}% used`
        : `You're at ${percentage}% of your daily limit`,
      emailData: {
        firstName: owner?.name ?? 'there',
        planName: plan.charAt(0).toUpperCase() + plan.slice(1),
        used: execToday,
        limit: limits.maxExecutionsPerDay,
        percentage,
        nextPlan: nextPlan.name,
        nextLimit: nextPlan.limit,
        appUrl: frontendUrl,
      },
      suppressionKey: `usage-limit:${org.id}`,
      suppressionWindowMs: 4 * 3_600_000,
    });

    logger.info({ orgId: org.id, percentage }, 'Usage limit notification sent');
  }

  private getNextPlan(current: PlanType): { name: string; limit: string } {
    const upgrades: Record<string, { name: string; limit: string }> = {
      free: { name: 'Pro', limit: '5,000/day' },
      pro: { name: 'Team', limit: '25,000/day' },
      team: { name: 'Business', limit: '100,000/day' },
      business: { name: 'Enterprise', limit: 'Unlimited' },
    };
    return upgrades[current] ?? { name: 'Pro', limit: '5,000/day' };
  }
}
```

> **Fixes from reviews:**
> - Uses BullMQ repeatable jobs (not `@nestjs/schedule` which is absent from project)
> - Processes orgs in batches of 10 via `Promise.allSettled` to limit DB connection pressure
> - Suppression window reduced from 12h to 4h (allows severity escalation: 80% → 90% will re-alert after 4h)

Register in `notifications.module.ts`:
- Add `BullModule.registerQueue({ name: 'usage-limit' })` to imports array
- Add `UsageLimitScheduler` and `UsageLimitProcessor` to providers array

#### 4. InvitationReminder trigger — BullMQ scheduled processor
**File**: `apps/api/src/modules/notifications/invitation-reminder.scheduler.ts` (NEW — scheduler)
**File**: `apps/api/src/modules/notifications/invitation-reminder.processor.ts` (NEW — processor)

> Uses BullMQ repeatable jobs (same pattern as DigestScheduler and UsageLimitScheduler above).

**Scheduler:**
```typescript
import { Injectable, OnModuleInit } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { logger } from '../../common/logger';

@Injectable()
export class InvitationReminderScheduler implements OnModuleInit {
  constructor(
    @InjectQueue('invitation-reminders') private readonly queue: Queue,
  ) {}

  async onModuleInit() {
    const existing = await this.queue.getRepeatableJobs();
    for (const job of existing) {
      if (job.name === 'check-expiring-invitations') {
        await this.queue.removeRepeatableByKey(job.key);
      }
    }

    await this.queue.add(
      'check-expiring-invitations',
      {},
      {
        repeat: { pattern: '0 10 * * *' },
        removeOnComplete: { count: 7 },
        removeOnFail: { count: 14 },
      },
    );

    logger.info('Invitation reminder cron registered (daily at 10 AM UTC)');
  }
}
```

**Processor:**
```typescript
import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Job } from 'bullmq';
import { getDb, teamInvitations, organizations } from '@tinyops/db';
import { eq, and, gt, lt } from 'drizzle-orm';
import { NotificationsService } from './notifications.service';
import { logger } from '../../common/logger';

@Processor('invitation-reminders', { concurrency: 1 })
export class InvitationReminderProcessor extends WorkerHost {
  constructor(
    private readonly notificationsService: NotificationsService,
  ) {
    super();
  }

  async process(_job: Job): Promise<void> {
    const db = getDb();
    const now = new Date();
    const twoDaysFromNow = new Date(now.getTime() + 2 * 24 * 60 * 60 * 1000);
    const frontendUrl = process.env.FRONTEND_URL ?? 'https://tinyops.cc';

    const expiring = await db
      .select({
        id: teamInvitations.id,
        email: teamInvitations.email,
        role: teamInvitations.role,
        token: teamInvitations.token,
        expiresAt: teamInvitations.expiresAt,
        orgId: teamInvitations.orgId,
        orgName: organizations.name,
      })
      .from(teamInvitations)
      .innerJoin(organizations, eq(teamInvitations.orgId, organizations.id))
      .where(
        and(
          eq(teamInvitations.status, 'pending'),
          gt(teamInvitations.expiresAt, now),
          lt(teamInvitations.expiresAt, twoDaysFromNow),
        ),
      );

    const BATCH_SIZE = 10;
    for (let i = 0; i < expiring.length; i += BATCH_SIZE) {
      const batch = expiring.slice(i, i + BATCH_SIZE);
      await Promise.allSettled(batch.map((inv) => this.sendReminder(inv, now, frontendUrl)));
    }

    logger.info({ count: expiring.length }, 'Invitation reminder check complete');
  }

  private async sendReminder(
    inv: { id: string; email: string; role: string; token: string; expiresAt: Date; orgId: string; orgName: string },
    now: Date,
    frontendUrl: string,
  ) {
    const daysLeft = Math.ceil(
      (new Date(inv.expiresAt).getTime() - now.getTime()) / (24 * 60 * 60 * 1000),
    );

    await this.notificationsService.notify({
      orgId: inv.orgId,
      category: 'team_updates',
      title: `Invitation expiring: ${inv.orgName}`,
      body: `Your invitation to join ${inv.orgName} expires in ${daysLeft} day${daysLeft !== 1 ? 's' : ''}.`,
      actionUrl: `${frontendUrl}/invite/${inv.token}`,
      resourceType: 'invitation',
      resourceId: inv.id,
      severity: 'warning',
      recipients: [{ userId: null, email: inv.email, role: 'invitee' }],
      emailTemplateId: 'invitation-reminder',
      emailSubject: `Your invitation to ${inv.orgName} expires soon`,
      emailData: {
        orgName: inv.orgName,
        role: inv.role,
        token: inv.token,
        expiresAt: new Date(inv.expiresAt).toLocaleDateString('en-US', { dateStyle: 'medium' }),
        daysLeft,
        appUrl: frontendUrl,
      },
      suppressionKey: `invitation-reminder:${inv.id}`,
      suppressionWindowMs: 24 * 3_600_000,
    }).catch((err) =>
      logger.warn({ err, invitationId: inv.id }, 'Failed to send invitation reminder'),
    );
  }
}
```

> **Note (from reviews):** Invitation reminders go to non-users (`userId: null`). This bypasses preference checks, bounced-email checks, and unsubscribe token generation in `notifyRecipient()`. This is intentional — invitees don't have accounts to manage preferences. The invitation reminder email template should include text like "Don't want to join? Simply ignore this email." which it already does via the expiry-based design.

Register in `notifications.module.ts`:
- Add `BullModule.registerQueue({ name: 'invitation-reminders' })` to imports array
- Add `InvitationReminderScheduler` and `InvitationReminderProcessor` to providers array

#### 5. CostGuardAlert trigger
**File**: `apps/api/src/modules/notifications/notification-trigger.processor.ts`
**Changes**: Add `cost_guard_alert` trigger type

Add interface:
```typescript
interface CostGuardAlertTrigger {
  type: 'cost_guard_alert';
  orgId: string;
  budgetName: string;
  currentSpend: string;
  budgetLimit: string;
  percentage: number;
  topServices: string[];
  severity: 'warning' | 'danger';
}
```

Add to `TriggerData` union and switch case. Add handler:
```typescript
private async handleCostGuardAlert(data: CostGuardAlertTrigger): Promise<void> {
  const frontendUrl = process.env.FRONTEND_URL ?? 'https://tinyops.cc';

  await this.notificationsService.notify({
    orgId: data.orgId,
    category: 'cost_guard',
    title: `Budget alert: ${data.budgetName} at ${data.percentage}%`,
    body: `${data.currentSpend} of ${data.budgetLimit} used.`,
    actionUrl: `${frontendUrl}/dashboard/cost-guard`,
    resourceType: 'cost_guard',
    resourceId: `budget:${data.budgetName}`,
    severity: data.severity,
    recipients: await this.recipientResolver.resolve(data.orgId, 'cost_guard'),
    emailTemplateId: 'cost-guard-alert',
    emailSubject: `Budget threshold exceeded: ${data.budgetName}`,
    emailData: {
      severity: data.severity,
      budgetName: data.budgetName,
      currentSpend: data.currentSpend,
      budgetLimit: data.budgetLimit,
      percentage: data.percentage,
      topServices: data.topServices,
      appUrl: frontendUrl,
    },
    suppressionKey: `cost-guard:${data.orgId}:${data.budgetName}`,
    suppressionWindowMs: 6 * 3_600_000,
  });
}
```

Note: The actual cost monitoring that queues these jobs depends on integration with Vercel/Supabase billing APIs. The trigger handler is ready; the monitor that feeds it will be a follow-up when cost guard evaluation is fully implemented.

#### 6. DeploySafetyAlert trigger
**File**: `apps/api/src/modules/notifications/notification-trigger.processor.ts`
**Changes**: Add `deploy_safety_alert` trigger type

Add interface:
```typescript
interface DeploySafetyAlertTrigger {
  type: 'deploy_safety_alert';
  orgId: string;
  deployerName: string;
  serviceName: string;
  environment: string;
  commitSha: string;
  riskReason: string;
  deployedAt: string;
  severity: 'warning' | 'danger';
}
```

Add to union, switch, and handler:
```typescript
private async handleDeploySafetyAlert(data: DeploySafetyAlertTrigger): Promise<void> {
  const frontendUrl = process.env.FRONTEND_URL ?? 'https://tinyops.cc';

  await this.notificationsService.notify({
    orgId: data.orgId,
    category: 'deploy_safety',
    title: `Deploy risk: ${data.serviceName} → ${data.environment}`,
    body: data.riskReason.slice(0, 200),
    actionUrl: `${frontendUrl}/dashboard/deploy-safety`,
    resourceType: 'deploy_safety',
    resourceId: `deploy:${data.commitSha}`,
    severity: data.severity,
    recipients: await this.recipientResolver.resolve(data.orgId, 'deploy_safety'),
    emailTemplateId: 'deploy-safety-alert',
    emailSubject: `Deployment needs attention: ${data.serviceName}`,
    emailData: {
      severity: data.severity,
      deployerName: data.deployerName,
      serviceName: data.serviceName,
      environment: data.environment,
      commitSha: data.commitSha,
      riskReason: data.riskReason,
      deployedAt: data.deployedAt,
      appUrl: frontendUrl,
    },
    suppressionKey: `deploy-safety:${data.orgId}:${data.commitSha}`,
    suppressionWindowMs: 3_600_000,
  });
}
```

Note: Like cost guard, the actual deployment risk evaluator that queues these jobs depends on GitHub webhook integration for push/deploy events. The trigger handler is ready.

### Tests (TDD)

#### Unit Tests
- **notification-trigger.processor.test.ts**: `handlePolicyViolation()` calls notify with correct template and props
- **notification-trigger.processor.test.ts**: `handleCostGuardAlert()` calls notify with correct template
- **notification-trigger.processor.test.ts**: `handleDeploySafetyAlert()` calls notify with correct template
- **integrations.service.test.ts**: `checkHealth()` sends integration-issue notification on healthy→unhealthy transition
- **integrations.service.test.ts**: `checkHealth()` sends integration-restored notification on unhealthy→healthy transition
- **integrations.service.test.ts**: `checkHealth()` does NOT notify when state hasn't changed
- **usage-limit.processor.test.ts**: Sends notification when usage >= 80%, does not when < 80%
- **usage-limit.processor.test.ts**: Processes orgs in batches of 10 (verify Promise.allSettled batching)
- **usage-limit.processor.test.ts**: Uses 4-hour suppression window (allows re-alert on severity escalation)
- **usage-limit.processor.test.ts**: Skips orgs with unlimited plans (`maxExecutionsPerDay === -1`)
- **usage-limit.scheduler.test.ts**: Registers hourly repeatable job on module init
- **invitation-reminder.processor.test.ts**: Sends reminder for invitations expiring within 48h
- **invitation-reminder.processor.test.ts**: Does not send for already-accepted invitations
- **invitation-reminder.processor.test.ts**: Handles empty result set gracefully
- **invitation-reminder.scheduler.test.ts**: Registers daily repeatable job on module init

#### Integration Tests
- **enforcement.service.test.ts**: Policy violation queues `policy_violation` trigger when `passed === false` and enforcement is `warn` or `block`
- **enforcement.service.test.ts**: Policy violation does NOT queue when enforcement is `advisory`

### Success Criteria

#### Automated Verification
- [ ] `pnpm tsc --noEmit` passes
- [ ] All new processor tests pass
- [ ] All new checker tests pass
- [ ] Enforcement service tests pass with violation trigger

#### Manual Verification
- [ ] Violation: Create a policy that will fail on a PR → verify `policy-violation` email received
- [ ] Integration: Disconnect GitHub → wait for next health check → verify `integration-issue` email
- [ ] Integration: Reconnect GitHub → verify `integration-restored` email
- [ ] Usage: Approach 80% of daily execution limit → verify `usage-limit` email
- [ ] Invitation: Create an invitation, wait for it to be within 48h of expiry → verify reminder email

---

## Phase 4: Notification Preferences UI Polish ✅

### Overview
Improve the notification preferences UX based on review findings: show descriptions inline, add a notification health summary, fix accessibility gaps, and mark categories without email delivery.

### Implementation

#### 1. Show category descriptions inline (compact hybrid approach)
**File**: `apps/web/src/components/settings/notifications-tab.tsx`
**Changes**: Replace the tooltip (lines 195-202) with inline descriptions. Use a compact layout — descriptions on the same line for self-explanatory categories, separate line for ambiguous ones. Add `title` attribute for screen readers on all categories. Remove the `<Info>` icon tooltip entirely.

```tsx
<div>
  <span className="text-sm text-content-primary" title={CATEGORY_DESCRIPTIONS[pref.category]}>
    {CATEGORY_LABELS[pref.category] ?? pref.category}
    {needsDescription(pref.category) && (
      <span className="text-content-tertiary font-normal ml-1.5 text-2xs">
        — {CATEGORY_DESCRIPTIONS[pref.category]}
      </span>
    )}
  </span>
</div>
```

Where `needsDescription` returns true for non-obvious categories:
```typescript
const NEEDS_DESCRIPTION = new Set(['pr_health', 'cost_guard', 'deploy_safety', 'policy_violations']);
const needsDescription = (cat: string) => NEEDS_DESCRIPTION.has(cat);
```

Self-explanatory categories (Security alerts, Payment issues, Team updates, etc.) show label only — descriptions still accessible via `title` attribute and screen readers.

#### 2. Add conditional notification status indicator
**File**: `apps/web/src/components/settings/notifications-tab.tsx`
**Changes**: Instead of a permanent health summary bar (which adds noise when everything is fine), show a contextual indicator only when something needs attention:

```tsx
{/* DND active indicator — includes timezone for clarity across team members */}
{!loading && !error && quietHours.enabled && (
  <div className="flex items-center gap-2 px-3 py-2 rounded-lg bg-accent/5 border border-accent/20 mb-6">
    <Moon className="w-3.5 h-3.5 text-accent" />
    <span className="text-xs text-content-secondary">
      Do Not Disturb active — emails held until {formatHourLabel(quietHours.end)} ({quietHours.timezone.split('/').pop()?.replace(/_/g, ' ') ?? quietHours.timezone})
    </span>
  </div>
)}

{/* Warning if zero categories emailed */}
{!loading && !error && preferences.every((p) => !p.emailEnabled || p.mandatory) && (
  <div className="flex items-center gap-2 px-3 py-2 rounded-lg bg-warning/5 border border-warning/20 mb-6">
    <AlertTriangle className="w-3.5 h-3.5 text-warning" />
    <span className="text-xs text-content-secondary">
      All email notifications are off. You'll only see alerts in-app.
    </span>
  </div>
)}
```

#### 3. Add "daily digest" explanation
**File**: `apps/web/src/components/settings/notifications-tab.tsx`
**Changes**: Below the preferences matrix, add a one-liner explaining what "Daily digest" means:

```tsx
<p className="text-2xs text-content-tertiary mt-3 px-4">
  Daily digest categories are bundled into one summary email each morning (UTC).
</p>
```

#### 4. Apply `prefers-reduced-motion` to existing category save animations
**File**: `apps/web/src/components/settings/notifications-tab.tsx`
**Changes**: The `prefersReducedMotion` hook (added in Phase 2) should also apply to the existing `motion.span` for category save indicators (line 206):

```tsx
{saving[pref.category] === 'saved' && (
  <motion.span
    initial={prefersReducedMotion ? false : { opacity: 0, scale: 0.5 }}
    animate={{ opacity: 1, scale: 1 }}
  >
    <Check className="w-3 h-3 text-success" />
  </motion.span>
)}
```

#### 5. Fix focus-visible on ALL interactive elements
**File**: `apps/web/src/components/settings/notifications-tab.tsx`
**Changes**: The DND toggle focus ring is already added in Phase 2 (item 7). Also add to:
- Exception info pills: already non-interactive (Phase 2 change)
- Mobile accordion buttons: add `focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50`
- Test notification buttons: add same focus-visible pattern

Standardize focus ring: `focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50 focus-visible:ring-offset-2 focus-visible:ring-offset-surface-primary`

#### 5. Improve touch targets for mobile
**File**: `apps/web/src/components/settings/notifications-tab.tsx`
**Changes**: Exception pills are now non-interactive `<span>` elements (Phase 2), so touch targets only matter for:
- Mobile accordion buttons: already full-width (good)
- Test notification buttons: add `min-h-[44px]` to ensure 44pt minimum
- Email frequency `<select>` elements: add `min-h-[44px]` on mobile via responsive class `sm:min-h-0 min-h-[44px]`

### Tests (TDD)

#### Unit Tests
- **notifications-tab.test.tsx**: Non-obvious categories (pr_health, cost_guard, deploy_safety, policy_violations) show inline descriptions
- **notifications-tab.test.tsx**: Self-explanatory categories (security, billing, team_updates) do NOT show inline descriptions
- **notifications-tab.test.tsx**: No `<Info>` icon tooltip rendered
- **notifications-tab.test.tsx**: DND active indicator shows when quiet hours enabled
- **notifications-tab.test.tsx**: Warning banner shows when all email categories disabled
- **notifications-tab.test.tsx**: All interactive elements have focus-visible classes
- **notifications-tab.test.tsx**: Test notification buttons have min-h-[44px]

### Success Criteria

#### Automated Verification
- [ ] `pnpm tsc --noEmit` passes
- [ ] Component tests pass

#### Manual Verification
- [ ] Ambiguous categories show descriptions inline on same line; obvious ones show label only
- [ ] No tooltip icon visible anywhere in the matrix
- [ ] DND active indicator shows "Do Not Disturb active — emails held until 8 AM" when enabled
- [ ] Warning banner appears when all email notifications are turned off
- [ ] "Daily digest categories are bundled into one email at 9 AM" text visible below matrix
- [ ] All interactive elements show visible focus ring when tabbed to with keyboard
- [ ] Touch targets meet 44px minimum on mobile for buttons and selects
- [ ] Animations respect `prefers-reduced-motion` system setting

---

## Testing Strategy

Tests are written alongside implementation (TDD) as specified in each phase above. Key patterns:
- **Service tests**: Mock DB calls, verify `notificationsService.notify()` is called with correct `emailTemplateId` and `emailData` shape
- **Processor tests**: Mock `notificationsService` and `recipientResolver`, verify correct routing
- **Controller tests**: Mock service, verify endpoint params/response
- **Component tests**: Mock `apiClient`, verify API calls on user interaction

## Performance Considerations

- **UsageLimitProcessor** iterates all orgs hourly in batches of 10 via `Promise.allSettled` — acceptable at current scale. If org count exceeds ~1000, switch to per-org BullMQ jobs with staggered scheduling.
- **InvitationReminderProcessor** runs daily — minimal overhead.
- **Integration health transitions** are detected on-demand (when `checkHealth()` is called), not polled. No new scheduled job needed. **Known limitation:** in-memory healthCache is lost on server restart — first check after restart won't trigger transition notifications.
- **Suppression windows** prevent notification flooding: 1h for policy violations, 6h for cost alerts, 4h for usage limits (allows severity escalation), 24h for invitation reminders.

## Migration Notes

- No database migrations required. The `_quiet_hours` row uses existing `notification_preferences` table columns.
- No new npm dependencies required. All scheduling uses BullMQ (already in project).
- New BullMQ queues to register in `notifications.module.ts`: `usage-limit`, `invitation-reminders`
- New files: `usage-limit.scheduler.ts`, `usage-limit.processor.ts`, `invitation-reminder.scheduler.ts`, `invitation-reminder.processor.ts`
- New dependency: `IntegrationsService` → `RecipientResolver` (constructor injection, no circular dependency — `IntegrationsModule` already imports `NotificationsModule` which exports `RecipientResolver`)
- **Controller route placement**: `GET/PATCH quiet-hours` endpoints must be placed BEFORE the root `@Get()` handler in `notifications.controller.ts`
- **Quiet hours insert**: explicitly provides `emailEnabled: true, emailFrequency: 'immediate'` for NOT NULL columns on the `_quiet_hours` row

## References

- Issue: https://github.com/Okekejr/tinyops/issues/190
- Email templates: `packages/email/src/templates/`
- Notification service: `apps/api/src/modules/notifications/notifications.service.ts`
- Approval service: `apps/api/src/modules/approvals/approvals.service.ts`
- Enforcement service: `apps/api/src/modules/policies/enforcement.service.ts`
- Integration service: `apps/api/src/modules/integrations/integrations.service.ts`
- Frontend preferences: `apps/web/src/components/settings/notifications-tab.tsx`
- API client: `apps/web/src/lib/api-client.ts`
