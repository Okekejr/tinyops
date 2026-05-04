## AI Context Summary

- **Purpose**: Implement the missing GET /api/notifications/digest-status endpoint and overhaul the digest status UX across three frontend surfaces
- **Use When**: Implementing issue #252 — missing digest-status endpoint, silent error handling, hardcoded copy, and incomplete digest UX
- **Key Components**: NotificationsController, NotificationsService, DigestStatusCard, notifications-tab.tsx, notifications/page.tsx, notification-center.tsx, api-client.ts
- **Critical Dependencies**: Drizzle ORM (notifications + notificationPreferences tables), BullMQ digest queue, organizations.timezone column, `_digest_sent` marker pattern
- **Common Patterns**: Parallel Drizzle queries, validate() for Zod schemas, AnimatePresence with useReducedMotion, sonner toast, .catch degradation pattern
- **Related Files**: Business review (.context/reviews/issue-252-business-review.md), UX review (.context/reviews/issue-252-ux-review.md), Consumer review (.context/reviews/issue-252-consumer-review.md), Existing spec (docs/projects/db-query-performance/implementation-plan.md lines 320-422)

# Digest Status Endpoint & UX Overhaul — Implementation Plan

## Skills To Be Used

- **manage-tests**: Use in Phase 1 (service unit tests), Phase 2 (component tests), Phase 5 (controller integration test)

## Overview

The frontend calls `GET /api/notifications/digest-status` in three locations, but the backend never implements this endpoint. This causes silent failures: users see loading skeletons that resolve to nothing, hardcoded "9 AM" text that ignores the real schedule, and incorrect "UTC" copy when the system actually uses org timezone. The fix implements the endpoint, replaces silent error swallowing with visible degraded states, creates a structured DigestStatusCard component with 5 distinct states, adds a "send test digest" capability, and includes a mini delivery history.

## Current State Analysis

### What exists:
- **Frontend API client** (`apps/web/src/lib/api-client.ts:695-700`): `getDigestStatus()` method defined, calls `/api/notifications/digest-status`, expects `{ lastSentAt: string | null; nextScheduledHour: number; hasDigestPreference: boolean }`
- **Frontend consumer 1** (`apps/web/src/components/settings/notifications-tab.tsx:122-131`): Calls `getDigestStatus()`, catches error silently with `void 0`, renders three states inline (lines 285-299)
- **Frontend consumer 2** (`apps/web/src/app/(dashboard)/notifications/page.tsx:77-81`): Same pattern, renders in empty state (lines 367-374)
- **Frontend consumer 3** (`apps/web/src/components/notifications/notification-center.tsx:273`): Hardcoded "Next digest: tomorrow at 9:00 AM" — doesn't even call the endpoint
- **Backend controller** (`apps/api/src/modules/notifications/notifications.controller.ts`): NO `digest-status` route exists. Routes present: test, quiet-hours, notifications list, unread-count, mark-read, mark-all-read, mark-category-read, preferences
- **Digest processor** (`apps/api/src/modules/notifications/digest.processor.ts:118-119`): Sends digests when `orgHour >= 9` in org timezone (NOT UTC)
- **Digest marker** (`digest.processor.ts:258-265`): Inserts `_digest_sent` notification after each successful digest send
- **Default preferences** (`constants.ts:5-19`): 5 of 10 categories default to `daily_digest`: pr_health, rule_alerts, integration_issues, policy_violations, team_updates
- **Org timezone** (`packages/db/src/schema/organizations.ts:18`): `timezone varchar(64) default 'UTC'` — IANA string

### What's broken:
1. Endpoint returns 404 → `.catch(() => void 0)` → `digestStatus` stays `null` → conditional renders nothing
2. `nextScheduledHour` is in the API type but never used — UI hardcodes "9 AM" in 3 places
3. Footer text says "(UTC)" (`notifications-tab.tsx:437`) but actual behavior is org timezone
4. "above" spatial reference (`notifications-tab.tsx:296`) points wrong direction — controls are below
5. notification-center.tsx:273 hardcodes "tomorrow at 9:00 AM" without calling the endpoint at all

### Key Discoveries:
- The implementation spec already exists in `docs/projects/db-query-performance/implementation-plan.md:320-372` with full code
- The `_digest_sent` marker contains item count in the body field: `${digestEligible.length} items`
- Existing index `idx_notifications_user_org_email_sent` on `(userId, orgId, emailSentAt)` supports the pending count query
- Existing index `idx_notifications_user_org_cat_created` on `(userId, orgId, category, createdAt)` supports the `_digest_sent` lookup
- The digest queue name is `'digest'` (registered in `notifications.module.ts:23`)
- `QuietHoursSection` at `notifications-tab.tsx:485-618` is the design reference for card components in this settings page

## What We're NOT Doing

- Weekly digest frequency option (consumer review suggested it, but it's a separate feature requiring schema + processor changes)
- Team-level digest visibility for admins (separate feature)
- Email bounce detection and recovery (separate infrastructure concern)
- Notification data retention/privacy policy display
- PR Health Digest worker changes (separate system from the notifications digest)
- API contract validation CI check (noted as process recommendation, tracked separately)

## Implementation Approach

**Note**: Line numbers referenced below are from the initial codebase snapshot. As earlier phases modify files, line numbers will shift. Use function names, landmarks (e.g., "after `getUnreadCount` method"), and code patterns rather than relying on exact line numbers.

**6 phases, ordered by dependency chain:**

1. **Backend endpoints + service + API client types** — both `digest-status` AND `send-test-digest` endpoints, plus all API client method definitions. Phase 3 wires the test digest button so the API client method must exist by then.
2. **DigestStatusCard component** — new component with 5 states, extracted from inline rendering
3. **Frontend integration** — wire DigestStatusCard into all 3 consumers, fix error handling, fix copy, wire test digest button
4. **Local timezone display** — `getLocalEquivalent` helper
5. **Remaining polish** — dropdown tooltip, footer copy fix
6. **Tests** — service unit tests, component tests, controller test

---

## Phase 1: Backend — Implement digest-status Endpoint

### Overview
Add `GET /api/notifications/digest-status` to the controller and implement `getDigestStatus()` in the service. Returns last sent time, next scheduled hour, whether user has digest preferences, pending item count, and last 5 delivery records.

### Implementation:

#### 1. Service Method
**File**: `apps/api/src/modules/notifications/notifications.service.ts`
**Changes**: Add `getDigestStatus()` method and `getDigestHistory()` method after `getUnreadCount()` (after line 463)

Extend the existing drizzle-orm import (do NOT add `count` or `lt` — they are unused; the service uses `sql<number>\`count(*)\`` for counts):
```typescript
import { eq, and, desc, isNull, sql, inArray, or, gte, ne } from 'drizzle-orm';
```
(No change needed — the existing import already has all required operators.)

Add `organizations` to the `@tinyops/db` import (line 1-7):
```typescript
import {
  getDb,
  notifications,
  notificationPreferences,
  unsubscribeTokens,
  users,
  organizations,
} from '@tinyops/db';
```

Add new methods after line 463 (`getUnreadCount` ends):
```typescript
async getDigestStatus(
  userId: string,
  orgId: string,
): Promise<{
  lastSentAt: string | null;
  nextScheduledHour: number;
  hasDigestPreference: boolean;
  pendingItemCount: number;
  orgTimezone: string;
  history: Array<{
    sentAt: string;
    itemCount: number;
  }>;
}> {
  const db = getDb();
  // Must match digest.processor.ts DIGEST_CATEGORIES exactly (4 items).
  // NOTE: team_updates defaults to daily_digest in constants.ts but is NOT
  // in the processor's list — this is a pre-existing gap tracked separately.
  const DIGEST_CATEGORIES = [
    'pr_health',
    'rule_alerts',
    'policy_violations',
    'integration_issues',
  ];

  const [
    [lastMarker],
    digestPrefs,
    [pendingResult],
    [org],
    historyRows,
  ] = await Promise.all([
    // 1. Last _digest_sent marker for this user
    db
      .select({ createdAt: notifications.createdAt })
      .from(notifications)
      .where(
        and(
          eq(notifications.userId, userId),
          eq(notifications.orgId, orgId),
          eq(notifications.category, '_digest_sent'),
        ),
      )
      .orderBy(desc(notifications.createdAt))
      .limit(1),

    // 2. User's explicit digest preferences
    db
      .select({ id: notificationPreferences.id })
      .from(notificationPreferences)
      .where(
        and(
          eq(notificationPreferences.userId, userId),
          eq(notificationPreferences.orgId, orgId),
          eq(notificationPreferences.emailFrequency, 'daily_digest'),
        ),
      )
      .limit(1),

    // 3. Pending items count (notifications in digest categories not yet emailed)
    db
      .select({ count: sql<number>`count(*)` })
      .from(notifications)
      .where(
        and(
          eq(notifications.userId, userId),
          eq(notifications.orgId, orgId),
          isNull(notifications.emailSentAt),
          ne(notifications.category, '_digest_sent'),
          inArray(notifications.category, DIGEST_CATEGORIES),
        ),
      ),

    // 4. Org timezone
    db
      .select({ timezone: organizations.timezone })
      .from(organizations)
      .where(eq(organizations.id, orgId))
      .limit(1),

    // 5. Last 5 digest history entries
    db
      .select({
        createdAt: notifications.createdAt,
        body: notifications.body,
      })
      .from(notifications)
      .where(
        and(
          eq(notifications.userId, userId),
          eq(notifications.orgId, orgId),
          eq(notifications.category, '_digest_sent'),
        ),
      )
      .orderBy(desc(notifications.createdAt))
      .limit(5),
  ]);

  // hasDigestPreference: true if user has ANY category set to daily_digest.
  // Check explicit DB preferences first. If none found, check whether the
  // user has NOT overridden any default-digest category to something else
  // (i.e., defaults are still in effect).
  //
  // NOTE: Do NOT use `Object.values(DEFAULT_PREFERENCES).some(...)` as a
  // fallback — that is always true (5 categories default to daily_digest)
  // and would make the "Not Configured" state unreachable.
  //
  // Instead, query whether the user has any explicit preference that DISABLES
  // digest (emailFrequency !== 'daily_digest') for ALL default-digest categories.
  // If they've overridden all of them away from digest, hasDigestPreference = false.
  const defaultDigestCategories = Object.entries(DEFAULT_PREFERENCES)
    .filter(([, pref]) => pref.emailFrequency === 'daily_digest')
    .map(([cat]) => cat);

  let hasDigestPreference: boolean;
  if (digestPrefs.length > 0) {
    // User explicitly has at least one category set to daily_digest
    hasDigestPreference = true;
  } else {
    // No explicit daily_digest preference. Check if user has overridden
    // ALL default-digest categories away from digest.
    const [overrideCount] = await db
      .select({ count: sql<number>`count(*)` })
      .from(notificationPreferences)
      .where(
        and(
          eq(notificationPreferences.userId, userId),
          eq(notificationPreferences.orgId, orgId),
          inArray(notificationPreferences.category, defaultDigestCategories),
          ne(notificationPreferences.emailFrequency, 'daily_digest'),
        ),
      );
    // If user hasn't overridden all defaults, some defaults are still active
    hasDigestPreference = Number(overrideCount?.count ?? 0) < defaultDigestCategories.length;
  }

  const history = historyRows.map((row) => ({
    sentAt: row.createdAt.toISOString(),
    itemCount: parseInt(row.body.match(/^(\d+)/)?.[1] ?? '0', 10),
  }));

  // DIGEST_HOUR matches digest.processor.ts:119 (`if (orgHour < 9) return 0`)
  const DIGEST_HOUR = 9;

  return {
    lastSentAt: lastMarker?.createdAt?.toISOString() ?? null,
    nextScheduledHour: DIGEST_HOUR,
    hasDigestPreference,
    pendingItemCount: Number(pendingResult?.count ?? 0),
    orgTimezone: org?.timezone ?? 'UTC',
    history,
  };
}
```

#### 2. Controller Endpoint
**File**: `apps/api/src/modules/notifications/notifications.controller.ts`
**Changes**: Add `@Get('digest-status')` handler. Place it after `@Patch('quiet-hours')` alongside the other specific routes. NestJS matches literal path segments, so `@Get()` (which matches the bare prefix `/api/notifications`) does not conflict with `@Get('digest-status')`. The existing `@Get('unread-count')` and `@Get('preferences')` already appear after `@Get()` and work correctly.

Insert after `@Patch('quiet-hours')` block (after the `updateQuietHours` method):

```typescript
@Get('digest-status')
async getDigestStatus(@Req() req: AuthenticatedRequest) {
  return this.notificationsService.getDigestStatus(
    req.user.userId,
    req.user.orgId,
  );
}
```

#### 3. API Client — Extend Response Type
**File**: `apps/web/src/lib/api-client.ts`
**Changes**: Update the `getDigestStatus` return type at line 695-700 to include new fields:

```typescript
getDigestStatus: () =>
  request<{
    lastSentAt: string | null;
    nextScheduledHour: number;
    hasDigestPreference: boolean;
    pendingItemCount: number;
    orgTimezone: string;
    history: Array<{
      sentAt: string;
      itemCount: number;
    }>;
  }>('/api/notifications/digest-status'),

sendTestDigest: () =>
  request<{ sent: boolean; itemCount: number }>('/api/notifications/send-test-digest', {
    method: 'POST',
  }),
```

Both API client methods are defined in Phase 1 so Phase 3 can reference `apiClient.sendTestDigest()` without compile errors.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
**File**: `apps/api/src/modules/notifications/notifications.service.test.ts`

Add a new `describe('getDigestStatus')` block with these test cases:

1. **Returns last sent time and history when digest markers exist**: Mock `_digest_sent` markers in notifications table. Assert `lastSentAt` is ISO string, `history` has correct entries with parsed item counts.
2. **Returns null lastSentAt when no markers exist**: No `_digest_sent` records. Assert `lastSentAt === null`, `history` is empty array.
3. **Returns hasDigestPreference true from explicit preferences**: User has a row in notificationPreferences with `emailFrequency: 'daily_digest'`. Assert `hasDigestPreference === true`.
4. **Returns hasDigestPreference true from defaults**: No explicit preferences, but DEFAULT_PREFERENCES contain daily_digest entries. Assert `hasDigestPreference === true`.
5. **Returns correct pending item count**: Mock unsent notifications in digest categories. Assert `pendingItemCount` matches.
6. **Returns org timezone**: Mock org with timezone `'America/New_York'`. Assert `orgTimezone === 'America/New_York'`.
7. **Returns UTC when org not found**: No org record. Assert `orgTimezone === 'UTC'`.

### Success Criteria:

#### Automated Verification:
- [ ] `GET /api/notifications/digest-status` returns 200 with correct shape
- [ ] All 7 unit tests pass
- [ ] TypeScript compiles with no errors in both `apps/api` and `apps/web`

#### Manual Verification:
- [ ] Endpoint returns real data when called via curl/API client
- [ ] `pendingItemCount` reflects actual unsent notifications in digest categories

---

## Phase 2: Frontend — Shared Utility & DigestStatusCard Component

### Overview
Create a shared digest time formatting utility, then build a standalone `DigestStatusCard` component with 5 distinct states (active, scheduled-never-sent, not-configured, loading, error) that replaces the current inline rendering. Follows the card pattern from `QuietHoursSection` and the UX review wireframes.

### Implementation:

#### 0. Shared Digest Time Utility
**File**: `apps/web/src/lib/format-digest-time.ts` (new file)

Extract `formatScheduledTime` and `formatNextDigest` into a single shared utility. All three consumers (DigestStatusCard, notifications/page.tsx, notification-center.tsx) import from here — no copy-pasting.

```typescript
export function formatScheduledTime(hour: number, timezone: string): string {
  const h = hour === 0 ? 12 : hour > 12 ? hour - 12 : hour;
  const period = hour < 12 ? 'AM' : 'PM';
  const tzLabel = timezone.split('/').pop()?.replace(/_/g, ' ') ?? timezone;
  return `${h} ${period} (${tzLabel})`;
}

export function formatNextDigest(
  hour: number,
  timezone: string,
  lastSentAt?: string | null,
): string {
  // Use lastSentAt to determine if today's digest has already been sent,
  // rather than purely comparing clock hours (which can be wrong if the
  // processor is delayed). Falls back to clock comparison if no lastSentAt.
  let showTomorrow = false;

  if (lastSentAt) {
    try {
      const sentDate = new Date(lastSentAt);
      const todayStr = new Date().toLocaleDateString('en-US', { timeZone: timezone });
      const sentStr = sentDate.toLocaleDateString('en-US', { timeZone: timezone });
      showTomorrow = todayStr === sentStr;
    } catch {
      showTomorrow = false;
    }
  }

  if (!showTomorrow) {
    try {
      const currentHour = parseInt(
        new Date().toLocaleString('en-US', { hour: 'numeric', hour12: false, timeZone: timezone }),
        10,
      );
      // Guard against toLocaleString returning "24" in edge environments
      showTomorrow = (currentHour % 24) >= hour;
    } catch {
      showTomorrow = new Date().getUTCHours() >= hour;
    }
  }

  const prefix = showTomorrow ? 'Tomorrow' : 'Today';
  return `${prefix} at ${formatScheduledTime(hour, timezone)}`;
}
```

#### 1. DigestStatusCard Component
**File**: `apps/web/src/components/settings/digest-status-card.tsx` (new file)

```tsx
'use client';

import { useState } from 'react';
import { motion, AnimatePresence, useReducedMotion } from 'framer-motion';
import { Clock, Mail, Send, ChevronDown } from 'lucide-react';
import { cn } from '@/lib/utils';
import { formatRelativeTime } from '@/lib/format-relative-time';
import { formatScheduledTime, formatNextDigest } from '@/lib/format-digest-time';
import { Skeleton } from '@/components/ui/skeleton';
import { InlineError } from '@/components/ui/inline-error';

interface DigestStatusData {
  lastSentAt: string | null;
  nextScheduledHour: number;
  hasDigestPreference: boolean;
  pendingItemCount: number;
  orgTimezone: string;
  history: Array<{ sentAt: string; itemCount: number }>;
}

interface DigestStatusCardProps {
  data: DigestStatusData | null;
  loading: boolean;
  error: boolean;
  retrying?: boolean;
  onRetry: () => void;
  onSendTest?: () => void;
  sendingTest?: boolean;
  testDigestCooldown?: boolean;
  compact?: boolean;
}

export function DigestStatusCard({
  data,
  loading,
  error,
  retrying,
  onRetry,
  onSendTest,
  sendingTest,
  testDigestCooldown,
  compact = false,
}: DigestStatusCardProps) {
  const prefersReducedMotion = useReducedMotion();
  const [historyOpen, setHistoryOpen] = useState(false);

  // State D: Loading — wrapped in aria-busy container for screen readers
  if (loading) {
    return (
      <div
        role="status"
        aria-busy="true"
        aria-label="Loading digest status"
        className={cn('rounded-lg border border-edge/50 bg-surface-secondary/30 p-4', compact && 'p-3')}
      >
        {/* Skeleton mirrors State A layout to prevent CLS */}
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Skeleton className="h-1.5 w-1.5 rounded-full" />
            <Skeleton className="h-4 w-32" />
          </div>
          <Skeleton className="h-3 w-20" />
        </div>
        <div className="mt-3 flex gap-8">
          <div>
            <Skeleton className="h-2.5 w-16 mb-1.5" />
            <Skeleton className="h-4 w-20" />
          </div>
          <div>
            <Skeleton className="h-2.5 w-20 mb-1.5" />
            <Skeleton className="h-4 w-28" />
          </div>
        </div>
        <Skeleton className="h-3 w-24 mt-3" />
      </div>
    );
  }

  // State E: Error — uses InlineError compact for consistency with QuietHoursSection
  if (error || (!loading && !data)) {
    return (
      <InlineError
        compact
        message="Digest status unavailable"
        onRetry={onRetry}
        retrying={retrying}
      />
    );
  }

  if (!data) return null;

  const isActive = data.hasDigestPreference && data.lastSentAt;
  const isScheduled = data.hasDigestPreference && !data.lastSentAt;
  const isNotConfigured = !data.hasDigestPreference;
  const canSendTest = onSendTest && data.pendingItemCount > 0 && !testDigestCooldown;

  // State C: Not Configured
  if (isNotConfigured) {
    return (
      <div
        className={cn(
          'rounded-lg border border-dashed border-edge/50 bg-surface-secondary/30 p-4',
          compact && 'p-3',
        )}
        role="status"
        aria-label="No Daily digest configured. Set a category to Daily digest to enable."
      >
        <div className="flex items-center gap-2">
          <Mail className="h-3.5 w-3.5 text-content-tertiary" />
          <span className="text-sm text-content-secondary">No Daily digest configured</span>
        </div>
        <p className="text-xs text-content-tertiary mt-1.5">
          Set any category to &quot;Daily digest&quot; to receive a bundled morning summary instead of individual emails.
        </p>
      </div>
    );
  }

  // State B: Configured, Never Sent
  if (isScheduled) {
    return (
      <div
        className={cn(
          'rounded-lg border border-edge/50 bg-surface-secondary/30 p-4',
          compact && 'p-3',
        )}
        role="status"
        aria-label={`Daily digest scheduled. Your first digest will arrive at ${formatScheduledTime(data.nextScheduledHour, data.orgTimezone)}.`}
      >
        <div className="flex items-center gap-2">
          <Clock className="h-3.5 w-3.5 text-content-tertiary" />
          <span className="text-sm font-medium text-content-primary">Daily digest scheduled</span>
        </div>
        <p className="text-xs text-content-tertiary mt-1.5">
          Your first digest will arrive at {formatScheduledTime(data.nextScheduledHour, data.orgTimezone)}.
        </p>
        {data.pendingItemCount > 0 ? (
          <p className="text-xs text-content-tertiary mt-1">
            {data.pendingItemCount} {data.pendingItemCount === 1 ? 'item' : 'items'} pending.
          </p>
        ) : (
          <p className="text-xs text-content-tertiary mt-1">
            No items have accumulated yet. Alerts will queue as they arrive.
          </p>
        )}
        {/* Only show test button when there are pending items to send */}
        {canSendTest && !compact && (
          <button
            onClick={onSendTest}
            disabled={sendingTest}
            className="mt-3 inline-flex items-center gap-1.5 text-2xs text-accent hover:text-accent/80 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50 rounded"
          >
            <Send className="w-3 h-3" />
            {sendingTest ? 'Sending...' : 'Send a test digest now'}
          </button>
        )}
      </div>
    );
  }

  // State A: Active, Last Sent
  return (
    <div
      className={cn(
        'rounded-lg border border-edge/50 bg-surface-secondary/30 p-4',
        compact && 'p-3',
      )}
      role="status"
      aria-live="polite"
      aria-label={`Daily digest active. Last delivered ${formatRelativeTime(data.lastSentAt!)}. Next scheduled ${formatNextDigest(data.nextScheduledHour, data.orgTimezone, data.lastSentAt)}.`}
    >
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <span
            className={cn(
              'h-1.5 w-1.5 rounded-full bg-emerald-500',
              !prefersReducedMotion && 'animate-[digest-pulse_2s_ease-in-out_infinite]',
            )}
          />
          <span className="text-sm font-medium text-content-primary">Daily digest active</span>
        </div>
        {data.pendingItemCount > 0 && (
          <span className="text-2xs text-accent font-medium">
            {data.pendingItemCount} {data.pendingItemCount === 1 ? 'item' : 'items'} pending
          </span>
        )}
      </div>

      {compact ? (
        /* Compact mode: single-line summary for notification-center dropdown */
        <p className="text-2xs text-content-tertiary mt-1.5">
          Last: {formatRelativeTime(data.lastSentAt!)} | Next: {formatNextDigest(data.nextScheduledHour, data.orgTimezone, data.lastSentAt)}
        </p>
      ) : (
        <>
          <div className="flex gap-8 mt-3 flex-wrap">
            <div>
              <span className="text-2xs text-content-tertiary uppercase tracking-wider block">Last delivered</span>
              <span className="text-sm font-medium text-content-primary">{formatRelativeTime(data.lastSentAt!)}</span>
            </div>
            <div>
              <span className="text-2xs text-content-tertiary uppercase tracking-wider block">Next scheduled</span>
              <span className="text-sm font-medium text-content-primary">
                {formatNextDigest(data.nextScheduledHour, data.orgTimezone, data.lastSentAt)}
              </span>
            </div>
          </div>

          {/* Delivery history — hidden in compact mode */}
          {data.history.length > 0 && (
            <div className="mt-3">
              <button
                onClick={() => setHistoryOpen(!historyOpen)}
                aria-expanded={historyOpen}
                aria-controls="digest-delivery-history"
                className="flex items-center gap-1 text-2xs text-content-tertiary hover:text-content-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50 rounded"
              >
                <ChevronDown className={cn('w-3 h-3 transition-transform', historyOpen && 'rotate-180')} />
                Recent deliveries
              </button>
              <AnimatePresence>
                {historyOpen && (
                  <motion.div
                    id="digest-delivery-history"
                    initial={prefersReducedMotion ? false : { height: 0, opacity: 0 }}
                    animate={{ height: 'auto', opacity: 1 }}
                    exit={prefersReducedMotion ? undefined : { height: 0, opacity: 0 }}
                    transition={{ duration: prefersReducedMotion ? 0 : 0.15 }}
                    className="overflow-hidden"
                  >
                    <div className="mt-2 space-y-1">
                      {data.history.map((entry, index) => (
                        <div
                          key={`${entry.sentAt}-${index}`}
                          className="flex items-center justify-between text-2xs text-content-tertiary"
                        >
                          <span>{new Date(entry.sentAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}</span>
                          <span>{entry.itemCount > 0 ? `${entry.itemCount} ${entry.itemCount === 1 ? 'item' : 'items'}` : 'Sent'}</span>
                        </div>
                      ))}
                    </div>
                    <p className="text-2xs text-content-tertiary/60 mt-1.5">
                      Digests are only sent on days with pending items.
                    </p>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          )}

          {/* Send test button — hidden when 0 pending items or in cooldown */}
          {canSendTest && (
            <button
              onClick={onSendTest}
              disabled={sendingTest}
              className="mt-3 inline-flex items-center gap-1.5 text-2xs text-accent hover:text-accent/80 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50 rounded"
            >
              <Send className="w-3 h-3" />
              {sendingTest ? 'Sending...' : 'Send a test digest now'}
            </button>
          )}
          {testDigestCooldown && (
            <p className="mt-3 text-2xs text-content-tertiary">
              Test digest sent. You can send another in a moment.
            </p>
          )}
        </>
      )}
    </div>
  );
}
```

#### 2. Pulse Animation CSS
**File**: `apps/web/src/app/globals.css`
**Changes**: Add the digest-pulse keyframe animation (place near other utility animations):

```css
/* Opacity-only pulse — no scale transform. A 1.5px dot with scale(1.3) is visually
   jarring. Opacity-only matches the codebase pattern (dataPulse) and Linear's approach. */
@keyframes digest-pulse {
  0%, 100% { opacity: 1; }
  50% { opacity: 0.4; }
}
```

### Tests (write alongside implementation — TDD):

#### Component Tests:
**File**: `apps/web/src/components/settings/digest-status-card.test.tsx` (new file)

1. **Renders loading skeleton when loading=true**: Assert skeleton elements present, no status text
2. **Renders error state with retry button when error=true**: Assert "Digest status unavailable" text and Retry button present
3. **Renders not-configured state with dashed border**: Pass `data.hasDigestPreference: false`. Assert "No daily digest configured" text, border-dashed class
4. **Renders scheduled state when hasDigestPreference but no lastSentAt**: Assert "Daily digest scheduled" text, pending count, send test button
5. **Renders active state with last delivered and next scheduled**: Pass `data.lastSentAt` and `data.history`. Assert "Daily digest active" text, timestamps, pulse dot
6. **Renders pending item count in active state**: Pass `data.pendingItemCount: 5`. Assert "5 items pending" text
7. **Calls onRetry when retry button clicked**: Assert callback invoked
8. **Calls onSendTest when send test button clicked**: Assert callback invoked
9. **History section expands on click**: Click "Recent deliveries", assert history rows visible

### Success Criteria:

#### Automated Verification:
- [ ] All 9 component tests pass
- [ ] TypeScript compiles cleanly
- [ ] Component renders all 5 states correctly

#### Manual Verification:
- [ ] Card matches the wireframe layout from UX review
- [ ] Pulse animation visible on active state, respects reduced-motion preference
- [ ] History section expands/collapses smoothly

---

## Phase 3: Frontend — Integrate DigestStatusCard & Fix Copy

### Overview
Replace inline digest status rendering in all three consumers with the new `DigestStatusCard`. Fix silent error handling, hardcoded "9 AM" text, incorrect "UTC" copy, and the "above" spatial reference. Add first-digest-configured toast.

### Implementation:

#### 1. Update notifications-tab.tsx
**File**: `apps/web/src/components/settings/notifications-tab.tsx`

**Add new imports** (the file currently does NOT import `toast` from sonner — only `showErrorToast`):
```typescript
import { toast } from 'sonner';
import { DigestStatusCard } from './digest-status-card';
import { formatScheduledTime } from '@/lib/format-digest-time';
```

**Update state** (replace lines 92-96):
```typescript
const [digestStatus, setDigestStatus] = useState<{
  lastSentAt: string | null;
  nextScheduledHour: number;
  hasDigestPreference: boolean;
  pendingItemCount: number;
  orgTimezone: string;
  history: Array<{ sentAt: string; itemCount: number }>;
} | null>(null);
const [digestStatusLoading, setDigestStatusLoading] = useState(true);
const [digestStatusError, setDigestStatusError] = useState(false);
const [digestStatusRetrying, setDigestStatusRetrying] = useState(false);
const [sendingTestDigest, setSendingTestDigest] = useState(false);
const [testDigestCooldown, setTestDigestCooldown] = useState(false);
```

**Update fetch** (replace lines 122-132):
```typescript
const fetchDigestStatus = useCallback(() => {
  // Set retrying=true if we already have an error (user clicked Retry)
  // Do NOT clear the error until success — otherwise the InlineError's
  // `retrying` prop sees (loading && error) = false immediately.
  if (digestStatusError) setDigestStatusRetrying(true);
  setDigestStatusLoading(true);
  apiClient
    .getDigestStatus()
    .then((data) => {
      setDigestStatus(data);
      setDigestStatusError(false);
    })
    .catch(() => setDigestStatusError(true))
    .finally(() => {
      setDigestStatusLoading(false);
      setDigestStatusRetrying(false);
    });
}, [digestStatusError]);

useEffect(() => {
  fetchPreferences();
  fetchDigestStatus();
}, [fetchPreferences, fetchDigestStatus]);
```

**Add send test digest handler** (after `sendTest` function). Includes a 30-second cooldown matching the existing `testCooldown` pattern for test notifications:
```typescript
const sendTestDigest = async () => {
  if (testDigestCooldown) return;
  setSendingTestDigest(true);
  try {
    const result = await apiClient.sendTestDigest();
    if (result.sent) {
      toast.success(
        `Test digest sent with ${result.itemCount} items. Check your email (and spam folder) within a few minutes.`,
      );
      setTestDigestCooldown(true);
      setTimeout(() => setTestDigestCooldown(false), 30000);
    } else {
      toast('Digest setup is working', {
        description: 'No new alerts yet. Items will queue as they arrive and send in your next morning digest.',
        duration: 6000,
      });
    }
    fetchDigestStatus();
  } catch {
    toast.error('Could not send test digest. Try again.');
  } finally {
    setSendingTestDigest(false);
  }
};
```

**Replace digest status rendering** (replace lines 285-299):
```tsx
{/* Digest status */}
<DigestStatusCard
  data={digestStatus}
  loading={digestStatusLoading}
  error={digestStatusError}
  retrying={digestStatusRetrying}
  onRetry={fetchDigestStatus}
  onSendTest={sendTestDigest}
  sendingTest={sendingTestDigest}
  testDigestCooldown={testDigestCooldown}
/>
```

**Add first-digest-configured toast** in `updatePreference` (after the successful preference update, before the setSaving 'saved').

Note: The toast condition must check local preferences state, NOT `digestStatus.hasDigestPreference`, because that field includes defaults (which already contain `daily_digest` entries) and would always be true. Instead, check whether any preference in the local `preferences` array already has `emailFrequency === 'daily_digest'` BEFORE this update:

```typescript
const hadDigestBefore = preferences.some(
  (p) => p.emailFrequency === 'daily_digest' && p.category !== category,
);
if (
  updates.emailFrequency === 'daily_digest' &&
  !hadDigestBefore &&
  digestStatus?.orgTimezone
) {
  const tzLabel = digestStatus.orgTimezone.split('/').pop()?.replace(/_/g, ' ') ?? digestStatus.orgTimezone;
  toast('Daily digest enabled', {
    description: `You'll receive a bundled summary at ${formatScheduledTime(digestStatus.nextScheduledHour, digestStatus.orgTimezone)}. All alerts in this category from the past 24 hours will be included.`,
    duration: 6000,
  });
  fetchDigestStatus();
}
```

**Add tooltip to "Daily digest" dropdown option** — first-time users need to understand what this means before selecting. Add a `title` attribute to the `<option>`:
```tsx
<option key="daily_digest" value="daily_digest" title="All alerts in this category bundled into one morning email">
  Daily digest
</option>
```

**Fix the UTC footer copy** (replace the `(UTC)` footer text). Use the shared `formatScheduledTime` utility instead of the legacy `formatHourLabel`:
```tsx
<p className="text-2xs text-content-tertiary mt-3 px-4">
  Daily digest categories are bundled into one summary email each morning
  {digestStatus?.orgTimezone
    ? ` at ${formatScheduledTime(digestStatus.nextScheduledHour, digestStatus.orgTimezone)}`
    : ''}.
</p>
```

#### 2. Update notifications/page.tsx
**File**: `apps/web/src/app/(dashboard)/notifications/page.tsx`

**Update state** (replace lines 72-75):
```typescript
const [digestStatus, setDigestStatus] = useState<{
  lastSentAt: string | null;
  nextScheduledHour: number;
  hasDigestPreference: boolean;
  pendingItemCount: number;
  orgTimezone: string;
  history: Array<{ sentAt: string; itemCount: number }>;
} | null>(null);
const [digestStatusError, setDigestStatusError] = useState(false);
```

**Update fetch** (replace lines 77-83):
```typescript
useEffect(() => {
  apiClient.getDigestStatus().then(setDigestStatus).catch(() => {
    setDigestStatusError(true);
  });
  setShortcutsSeen(!!localStorage.getItem('tinyops:notification-shortcuts-seen'));
}, []);
```

**Update empty state rendering** (replace lines 367-374):
```tsx
{digestStatus ? (
  <p className="text-xs text-content-tertiary mt-1">
    {digestStatus.lastSentAt
      ? `Last digest: ${formatRelativeTime(digestStatus.lastSentAt)}`
      : digestStatus.hasDigestPreference
        ? `Your first digest is scheduled for ${formatScheduledTime(digestStatus.nextScheduledHour, digestStatus.orgTimezone)}.`
        : null}
    {digestStatus.pendingItemCount > 0 && digestStatus.hasDigestPreference && (
      <> — {digestStatus.pendingItemCount} items pending</>
    )}
  </p>
) : digestStatusError ? (
  <p className="text-xs text-content-tertiary mt-1">
    Could not load digest status.{' '}
    <button
      onClick={() => {
        setDigestStatusError(false);
        apiClient.getDigestStatus().then(setDigestStatus).catch(() => setDigestStatusError(true));
      }}
      className="text-accent hover:underline"
    >
      Retry
    </button>
  </p>
) : null}
```

**Add import** for the shared utility (do NOT duplicate the helper):
```typescript
import { formatScheduledTime } from '@/lib/format-digest-time';
```

#### 3. Update notification-center.tsx
**File**: `apps/web/src/components/notifications/notification-center.tsx`

**Add missing import** (the file currently does NOT import `apiClient` — this must be added):
```typescript
import { apiClient } from '@/lib/api-client';
import { formatNextDigest } from '@/lib/format-digest-time';
```

**Replace hardcoded "Next digest: tomorrow at 9:00 AM"**:

Add state and fetch. The fetch should fire when the dropdown opens (tied to `isOpen` state) to retry on transient failures without requiring a full page reload:
```typescript
const [digestInfo, setDigestInfo] = useState<{
  nextScheduledHour: number;
  orgTimezone: string;
  pendingItemCount: number;
} | null>(null);

// Fetch digest status when dropdown opens (retries on transient failures)
useEffect(() => {
  if (isOpen) {
    apiClient.getDigestStatus()
      .then((d) => setDigestInfo({
        nextScheduledHour: d.nextScheduledHour,
        orgTimezone: d.orgTimezone,
        pendingItemCount: d.pendingItemCount,
      }))
      .catch(() => { /* non-critical, falls back to generic text */ });
  }
}, [isOpen]);
```

Replace the hardcoded line with:
```tsx
{digestInfo ? (
  <p className="text-2xs text-content-tertiary mt-1">
    Next digest: {formatNextDigest(digestInfo.nextScheduledHour, digestInfo.orgTimezone)}
    {digestInfo.pendingItemCount > 0 && ` — ${digestInfo.pendingItemCount} items pending`}
  </p>
) : (
  <p className="text-2xs text-content-tertiary mt-1">
    Digest emails are sent each morning.
  </p>
)}
```

### Success Criteria:

#### Automated Verification:
- [ ] TypeScript compiles cleanly across all changed files
- [ ] No hardcoded "9 AM" or "(UTC)" references remain (grep check)

#### Manual Verification:
- [ ] Settings > Notifications tab shows DigestStatusCard with correct state
- [ ] Notifications page empty state shows timezone-aware text with retry on error
- [ ] Notification center dropdown shows dynamic "Next digest" text
- [ ] Changing a category to "Daily digest" triggers the guidance toast
- [ ] Footer text shows org timezone, not UTC
- [ ] All states work: loading skeleton matches card shape, error shows retry, data shows correct state

---

## Phase 4: Backend — Send Test Digest Endpoint

### Overview
Add a `POST /api/notifications/send-test-digest` endpoint that immediately queues a digest job for the requesting user. This eliminates the 24-hour feedback loop that was identified as the #1 adoption killer in the consumer review.

### Implementation:

#### 1. Service Method
**File**: `apps/api/src/modules/notifications/notifications.service.ts`
**Changes**: Add `sendTestDigest()` method after `getDigestStatus()`.

The method needs access to the `EmailQueueService` (already injected in the constructor) and needs to build the same digest email structure that `digest.processor.ts` uses. Rather than duplicating the digest processor logic, we query pending notifications and queue a digest email directly.

**Design decision**: Test digests intentionally do NOT mark notifications as `emailSentAt`. This ensures the real scheduled digest still picks them up. The `pendingItemCount` will not decrease after a test send — this is expected behavior, and the toast copy makes this clear.

```typescript
async sendTestDigest(
  userId: string,
  orgId: string,
): Promise<{ sent: boolean; itemCount: number }> {
  const db = getDb();
  // Must match digest.processor.ts DIGEST_CATEGORIES exactly
  const DIGEST_CATEGORIES = [
    'pr_health', 'rule_alerts', 'policy_violations', 'integration_issues',
  ];

  const [user] = await db
    .select({ email: users.email, name: users.name })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);

  if (!user) return { sent: false, itemCount: 0 };

  const pendingItems = await db
    .select({
      id: notifications.id,
      category: notifications.category,
      title: notifications.title,
      body: notifications.body,
      actionUrl: notifications.actionUrl,
      createdAt: notifications.createdAt,
    })
    .from(notifications)
    .where(
      and(
        eq(notifications.userId, userId),
        eq(notifications.orgId, orgId),
        isNull(notifications.emailSentAt),
        ne(notifications.category, '_digest_sent'),
        inArray(notifications.category, DIGEST_CATEGORIES),
      ),
    )
    .orderBy(desc(notifications.createdAt))
    .limit(100);

  if (pendingItems.length === 0) {
    return { sent: false, itemCount: 0 };
  }

  // Match the exact template shape from digest.processor.ts:208-232
  const CATEGORY_LABELS: Record<string, string> = {
    pr_health: 'PR Health',
    rule_alerts: 'Rule Alerts',
    policy_violations: 'Policy Violations',
    integration_issues: 'Integration Issues',
  };

  const sections: Array<{
    category: string;
    label: string;
    items: Array<{ title: string; detail: string; url?: string }>;
    overflowCount?: number;
  }> = [];

  for (const cat of DIGEST_CATEGORIES) {
    const catItems = pendingItems.filter((i) => i.category === cat);
    if (catItems.length === 0) continue;

    const displayItems = catItems.slice(0, 20);
    const overflow = catItems.length - displayItems.length;

    sections.push({
      category: cat,
      label: CATEGORY_LABELS[cat] ?? cat,
      items: displayItems.map((i) => ({
        title: i.title,
        detail: i.body,
        url: i.actionUrl ?? undefined,
      })),
      overflowCount: overflow > 0 ? overflow : undefined,
    });
  }

  if (sections.length === 0) return { sent: false, itemCount: 0 };

  const unsubToken = await this.getOrCreateUnsubscribeToken(userId, orgId);
  const now = new Date();

  // Fetch org timezone for date formatting (matches digest.processor.ts:245-249)
  const [orgRow] = await db
    .select({ timezone: organizations.timezone })
    .from(organizations)
    .where(eq(organizations.id, orgId))
    .limit(1);
  const orgTz = orgRow?.timezone ?? 'UTC';

  // Use queueEmail (not enqueue) — matches EmailQueueService.queueEmail() signature
  await this.emailQueue.queueEmail({
    to: user.email,
    templateId: 'daily-digest',
    data: {
      firstName: user.name ?? user.email.split('@')[0],
      date: now.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: orgTz }),
      sections,
      appUrl: appConfig.frontendUrl,
    },
    subject: 'TinyOps daily digest (test)',
    notificationId: null,
    unsubscribeUrl: `${appConfig.frontendUrl}/unsubscribe/${unsubToken}`,
  });

  return { sent: true, itemCount: pendingItems.length };
}
```

#### 2. Controller Endpoint
**File**: `apps/api/src/modules/notifications/notifications.controller.ts`
**Changes**: Add after the `digest-status` GET handler:

Add server-side rate limiting: max 1 test digest per user per 5 minutes. Use a simple Redis check (the BullMQ connection is already available) or an in-memory Map with TTL as a first pass:

```typescript
@Post('send-test-digest')
async sendTestDigest(@Req() req: AuthenticatedRequest) {
  // Rate limit: 1 test digest per user per 5 minutes
  const cacheKey = `test-digest:${req.user.userId}`;
  const lastSent = this.testDigestTimestamps?.get(cacheKey);
  if (lastSent && Date.now() - lastSent < 300_000) {
    throw new AppException({
      code: 'RATE_LIMITED',
      message: 'You can send one test digest every 5 minutes.',
      status: HttpStatus.TOO_MANY_REQUESTS,
    });
  }

  const result = await this.notificationsService.sendTestDigest(
    req.user.userId,
    req.user.orgId,
  );

  if (result.sent) {
    this.testDigestTimestamps.set(cacheKey, Date.now());
  }

  return result;
}

// Add as class properties:
private testDigestTimestamps = new Map<string, number>();
private readonly TEST_DIGEST_WINDOW_MS = 300_000; // 5 minutes
private cleanupInterval?: ReturnType<typeof setInterval>;

// In onModuleInit (periodic TTL-based eviction, runs every 10 minutes):
onModuleInit() {
  this.cleanupInterval = setInterval(() => {
    const now = Date.now();
    for (const [key, ts] of this.testDigestTimestamps) {
      if (now - ts > this.TEST_DIGEST_WINDOW_MS) {
        this.testDigestTimestamps.delete(key);
      }
    }
  }, 600_000);
}

// Clean up interval on shutdown to prevent memory leaks in tests:
onModuleDestroy() {
  if (this.cleanupInterval) clearInterval(this.cleanupInterval);
}
```

#### 3. API Client Method
**File**: `apps/web/src/lib/api-client.ts`
**Changes**: Add after `getDigestStatus` method:

```typescript
sendTestDigest: () =>
  request<{ sent: boolean; itemCount: number }>('/api/notifications/send-test-digest', {
    method: 'POST',
  }),
```

**Accessibility**: Sonner toasts should announce to screen readers via their internal `aria-live` region. As belt-and-suspenders, the `DigestStatusCard` already has `role="status"` with `aria-live="polite"` on State A — when `fetchDigestStatus()` refreshes after a test send, the card's aria-label will update and announce.

### Success Criteria:

#### Automated Verification:
- [ ] TypeScript compiles cleanly
- [ ] Endpoint returns `{ sent: true, itemCount: N }` or `{ sent: false, itemCount: 0 }`
- [ ] Rate limit returns 429 when called within 5-minute window

#### Manual Verification:
- [ ] Clicking "Send a test digest now" in settings triggers an actual digest email
- [ ] Email arrives with "(test)" subject suffix
- [ ] If no pending items, the button is hidden and status text explains why
- [ ] Toast shows success/error feedback with spam folder guidance
- [ ] 30-second cooldown on button after successful send
- [ ] Server returns 429 if button somehow bypassed cooldown

---

## Phase 5: Frontend — Wire Test Digest & Local Timezone Display

### Overview
Wire the send-test-digest button to the new endpoint and add local timezone display when org timezone differs from the user's local timezone.

### Implementation:

#### 1. Test digest handler
The `sendTestDigest` handler was already defined in Phase 3 with proper cooldown, zero-pending copy, and spam folder guidance. No additional changes needed here — Phase 3's handler is the final version.

#### 2. Local timezone hint in DigestStatusCard
**File**: `apps/web/src/components/settings/digest-status-card.tsx`

Add local timezone comparison in the active and scheduled states. After the "Next scheduled" line in state A and the "will arrive at" line in state B, add:

```tsx
function getLocalEquivalent(hour: number, orgTimezone: string): string | null {
  const userTz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  if (userTz === orgTimezone) return null;

  // Construct a date at the target hour in the org timezone, then format
  // it in the user's timezone. Uses Intl API directly — no manual offset math.
  try {
    // Build a reference date at the target hour (approximate — we only need hour accuracy)
    const ref = new Date();
    ref.setHours(hour, 0, 0, 0);

    // Format in both timezones and compare
    const orgHourStr = new Intl.DateTimeFormat('en-US', {
      hour: 'numeric', hour12: false, timeZone: orgTimezone,
    }).format(ref);
    const orgHourNum = parseInt(orgHourStr, 10) % 24;
    const diff = orgHourNum - hour;
    const adjusted = new Date(ref.getTime() - diff * 3600000);

    const localTime = new Intl.DateTimeFormat('en-US', {
      hour: 'numeric', minute: '2-digit', hour12: true, timeZone: userTz,
    }).format(adjusted);

    const localTzLabel = userTz.split('/').pop()?.replace(/_/g, ' ') ?? userTz;

    // Only show hint when offset exceeds 2 hours (avoid noise for 1h DST diffs)
    const userHourStr = new Intl.DateTimeFormat('en-US', {
      hour: 'numeric', hour12: false, timeZone: userTz,
    }).format(adjusted);
    const userHourNum = parseInt(userHourStr, 10) % 24;
    if (Math.abs(userHourNum - hour) <= 2) return null;

    return `${localTime} your time (${localTzLabel})`;
  } catch {
    return null;
  }
}
```

In the active state, add below the "Next scheduled" value:
```tsx
{(() => {
  const local = getLocalEquivalent(data.nextScheduledHour, data.orgTimezone);
  return local ? (
    <span className="text-2xs text-content-tertiary block mt-0.5">{local}</span>
  ) : null;
})()}
```

### Success Criteria:

#### Automated Verification:
- [ ] TypeScript compiles cleanly

#### Manual Verification:
- [ ] "Send a test digest now" button works end-to-end
- [ ] Local timezone hint appears when user timezone differs from org timezone
- [ ] Local timezone hint hidden when user and org timezone match

---

## Phase 6: Tests — Service, Controller, and Component

### Overview
Write all remaining tests: service unit tests for `getDigestStatus` and `sendTestDigest`, controller endpoint test for route registration, and component tests for `DigestStatusCard`.

### Implementation:

#### 1. Service Unit Tests
**File**: `apps/api/src/modules/notifications/notifications.service.test.ts`
**Changes**: Add `describe('getDigestStatus')` and `describe('sendTestDigest')` blocks.

Follow the existing test patterns in this file:
- Mock `getDb()` to return chainable query builders
- Use `vi.fn().mockResolvedValue()` for async operations
- Test cases detailed in Phase 1 and Phase 4

#### 2. Controller Test
**File**: `apps/api/src/modules/notifications/notifications.controller.test.ts` (new file if none exists, or extend existing)

Test that:
1. `@Get('digest-status')` route is registered and calls `getDigestStatus` on the service
2. `@Post('send-test-digest')` route is registered and calls `sendTestDigest` on the service
3. Both pass `req.user.userId` and `req.user.orgId` correctly

Follow the pattern from `apps/api/src/modules/packs/packs.controller.test.ts` for guard and decorator metadata checks.

#### 3. Component Tests
Tests detailed in Phase 2. Verify all 5 states render correctly with proper accessibility attributes.

### Success Criteria:

#### Automated Verification:
- [ ] All unit tests pass: `pnpm --filter @tinyops/api test`
- [ ] All component tests pass: `pnpm --filter @tinyops/web test`
- [ ] TypeScript compiles: `pnpm --filter @tinyops/api build && pnpm --filter @tinyops/web build`
- [ ] Lint passes: `pnpm lint`
- [ ] No hardcoded "9 AM", "9:00 AM", or "(UTC)" in the three frontend files (grep verification)

#### Manual Verification:
- [ ] Settings > Notifications shows DigestStatusCard in correct state
- [ ] Notifications page empty state shows dynamic timezone text
- [ ] Notification center dropdown shows dynamic "Next digest" text
- [ ] First-time digest configuration shows guidance toast
- [ ] "Send a test digest now" sends an actual email
- [ ] Error state shows "Digest status unavailable. Retry" and retry works
- [ ] Loading state shows skeleton matching card dimensions
- [ ] Pulse dot animates on active state, stops on reduced-motion
- [ ] History section expands to show last 5 deliveries
- [ ] Local timezone hint shows when user and org timezone differ
- [ ] Footer text shows correct org timezone, not UTC

---

## Known Limitations

- **DST edge case in `formatNextDigest`**: On DST transition days (2 per year), the Today/Tomorrow logic may be off by one hour. The `lastSentAt`-based check mitigates this for the common case, but a purely clock-based fallback at the exact transition hour could show the wrong day. Text-only impact, no functional consequence. Accepted for initial implementation.
- **`team_updates` email black hole**: `constants.ts` defaults `team_updates` to `daily_digest` but `digest.processor.ts` excludes it from `DIGEST_CATEGORIES`. These notifications are skipped from immediate delivery AND never picked up by the digest processor. This is a pre-existing bug unrelated to this plan but now more visible. Tracked separately.
- **Card component divergence**: DigestStatusCard uses raw Tailwind classes matching `QuietHoursSection`'s pattern on this page, not the design system `Card` component. This is intentional for visual consistency with adjacent sections. Flagged for future design-system alignment.
- **Delivery history limit**: Shows last 5 entries. Users debugging multi-week gaps may need more. A "View all" link could be added as a follow-up if needed.
- **`<option title>` browser support**: The `title` attribute on `<option>` elements has inconsistent mobile/screen-reader support. The post-selection toast provides the same guidance reliably, so this is supplementary.
- **`aria-controls` on conditionally rendered history panel**: When the history panel is collapsed, the `id` target does not exist in the DOM. Most screen readers handle this gracefully (VoiceOver, NVDA). JAWS may log a warning. The Radix Accordion uses the same pattern — accepted.
- **`getLocalEquivalent` not memoized**: Constructs `Intl.DateTimeFormat` instances on each render. Negligible performance impact. Wrap in `useMemo` if profiling shows it matters.
- **ChevronDown CSS rotation under reduced-motion**: The `transition-transform` class fires regardless of `prefers-reduced-motion`. The rotation is functional (indicates disclosure state) and at 150ms is exempt from WCAG decorative-motion requirements.
- **Timezone label extraction for multi-level IANA zones**: `America/Indiana/Indianapolis` produces "Indianapolis" (loses state context). Recognizable but imprecise. `Intl.DisplayNames` would be more accurate but adds complexity.
- **Rapid notification-center open/close**: Multiple concurrent fetches may fire. The last response wins (correct behavior). SWR deduplication could eliminate this but is over-engineering for a 50ms endpoint.
- **Rate limit window gap**: Client cooldown is 30 seconds, server rate limit is 5 minutes. A user who refreshes the page between 30s and 5min could click the button again and hit a 429 error. The 429 response message ("You can send one test digest every 5 minutes") is clear enough to explain this. The frontend `catch` block handles it with the generic error toast.

## Performance Considerations

- **5 parallel queries in getDigestStatus**: All queries use existing indexes. Expected latency: < 50ms.
  - `idx_notifications_user_org_cat_created` covers the `_digest_sent` lookup and history
  - `idx_notifications_user_org_email_sent` covers the pending count query
  - `idx_notification_prefs_user_org_cat` covers the preference lookup
- **Frontend fires digest-status in parallel** with preferences fetch — no waterfall
- **Notification center** fetches digest-status when the dropdown opens (tied to `isOpen` state). This retries on transient failures without requiring a page reload. The endpoint is lightweight (~50ms). If frequency becomes a concern, wrap in SWR or a React context with 5-minute stale time.
- **sendTestDigest** queries up to 100 pending notifications. Limited by the 100-row cap, not by total notification volume.

## Migration Notes

- No database migrations required. All queries use existing tables and indexes.
- The response shape extends the existing frontend type (new fields are additive). The frontend already expects the base shape.
- `notification-center.tsx` changes from hardcoded text to an API call — if the endpoint is unreachable, it falls back to a generic message ("Digest emails are sent each morning").

## References

- Original ticket: GitHub issue #252
- Business review: `.context/reviews/issue-252-business-review.md`
- UX review: `.context/reviews/issue-252-ux-review.md`
- Consumer review: `.context/reviews/issue-252-consumer-review.md`
- Existing spec: `docs/projects/db-query-performance/implementation-plan.md:320-422`
- Digest processor: `apps/api/src/modules/notifications/digest.processor.ts`
- Constants: `apps/api/src/modules/notifications/constants.ts`
