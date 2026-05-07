## AI Context Summary

- **Purpose**: Wire audit trail options (source, actorId) into notification preference updates, expose audit metadata in API/UI, add undo capability and change history
- **Use When**: Implementing issue #340 — notification preference audit trail
- **Key Components**: notifications.service.ts, notifications.controller.ts, unsubscribe.controller.ts, notification-preferences schema, notifications-tab.tsx, unsubscribe page, api-client.ts, audit types
- **Critical Dependencies**: Drizzle ORM, notification-preferences table (updatedBy/updatedVia columns already exist), NOTIFICATION_UPDATE_SOURCES constants, AuditWriterService
- **Common Patterns**: Drizzle .set() with audit fields, shared constants for source values, audit event logging via AuditWriterService
- **Related Files**: packages/db/src/schema/notification-preferences.ts, packages/shared/src/constants/notification-sources.ts, packages/shared/src/types/audit.ts

# Notification Preference Audit Trail — Issue #340

## Skills To Be Used

- **manage-tests**: Use when implementing test files in Phase 2 and Phase 5

## Overview

The `updatePreference` method accepts audit context (`source`, `actorId`) but silently discards it. The DB schema already has `updatedBy` and `updatedVia` columns. Three callers in `unsubscribe.controller.ts` pass this data, and the authenticated controller endpoint does not. This plan wires the audit data through, exposes it in the API, surfaces it in the UI with "changed via" indicators, adds undo capability for recent unsubscribe-link changes, and adds preference change history.

## Current State Analysis

### Key Discoveries:
- `updatePreference` at `notifications.service.ts:263` — `_options` parameter is unused (line 268)
- Update path (line 307): `.set({ ...updates, updatedAt: new Date() })` — missing `updatedBy`/`updatedVia`
- Insert path (line 314-321): `.values({...})` — missing `updatedBy`/`updatedVia`
- `batchDisableNonMandatory` (line 324-333): calls `updatePreference` without options — same gap
- `notifications.controller.ts:239`: authenticated endpoint calls `updatePreference` without passing audit context
- Schema (`notification-preferences.ts:24-25`): `updatedBy` (uuid FK) and `updatedVia` (varchar, default 'authenticated') columns exist
- `NOTIFICATION_UPDATE_SOURCES` (`notification-sources.ts`): defines `AUTHENTICATED`, `UNSUBSCRIBE_TOKEN`, `SYSTEM`
- `getAllPreferences` (line 347-392): returns only `category`, `emailEnabled`, `emailFrequency`, `mandatory` — no audit fields
- Frontend `Preference` interface (`notifications-tab.tsx:16-21`): no audit fields
- `AuditWriterService` exists for formal audit event logging
- `AuditAction` type has no notification-preference action yet

## What We're NOT Doing

- Changing the DB schema (columns already exist, no migration needed)
- Modifying quiet hours logic
- Adding Slack/in-app preference channels
- Changing the existing audit log page layout (we add a new action type, existing UI handles it)

## Implementation Approach

1. **Backend first** — wire audit fields in service, controller, and batch method
2. **API expansion** — expose audit metadata in preferences response
3. **Audit event logging** — emit formal audit events on preference changes
4. **Frontend settings UI** — show "last changed via" indicators with undo for recent unsubscribe-link changes
5. **Unsubscribe page** — clear success confirmation UX
6. **Change history** — expandable per-category history in settings

---

## Phase 1: Wire Audit Fields in Backend Service

### Overview
Remove the underscore prefix from `_options`, wire `updatedBy`/`updatedVia` into both the update and insert paths, and pass audit context from all callers.

### Implementation:

#### 1. Fix `updatePreference` method
**File**: `apps/api/src/modules/notifications/notifications.service.ts`
**Changes**: Use `options` parameter in `.set()` and `.values()` calls

```typescript
// Line 268: Remove underscore prefix
async updatePreference(
  userId: string,
  orgId: string,
  category: string,
  updates: { emailEnabled?: boolean; emailFrequency?: string },
  options?: { source?: string; actorId?: string },
): Promise<void> {
```

```typescript
// Line 304-308: Update path — add audit fields
if (existing.length > 0) {
  await db
    .update(notificationPreferences)
    .set({
      ...updates,
      updatedAt: new Date(),
      updatedBy: options?.actorId ?? userId,
      updatedVia: options?.source ?? 'authenticated',
    })
    .where(eq(notificationPreferences.id, existing[0].id));
}
```

```typescript
// Line 314-321: Insert path — add audit fields
else {
  const defaults = DEFAULT_PREFERENCES[category] ?? {
    emailEnabled: true,
    emailFrequency: 'immediate',
  };
  await db.insert(notificationPreferences).values({
    userId,
    orgId,
    category,
    emailEnabled: updates.emailEnabled ?? defaults.emailEnabled,
    emailFrequency: updates.emailFrequency ?? defaults.emailFrequency,
    updatedBy: options?.actorId ?? userId,
    updatedVia: options?.source ?? 'authenticated',
  });
}
```

#### 2. Fix `batchDisableNonMandatory` to pass audit context
**File**: `apps/api/src/modules/notifications/notifications.service.ts`
**Changes**: Accept and forward options parameter

```typescript
// Line 324: Add options parameter
async batchDisableNonMandatory(
  userId: string,
  orgId: string,
  options?: { source?: string; actorId?: string },
): Promise<void> {
  const db = getDb();
  const categories = Object.keys(DEFAULT_PREFERENCES).filter(
    (c) => !MANDATORY_CATEGORIES.includes(c),
  );

  for (const category of categories) {
    await this.updatePreference(userId, orgId, category, { emailEnabled: false }, options);
  }
}
```

**Note on QR-001**: `batchDisableNonMandatory` uses a sequential loop. This is acceptable here because:
- The number of categories is fixed (~11 total, ~9 non-mandatory) — not data-driven
- Each call does upsert logic (insert or update) that can't easily be batched
- Revisiting this to use a single batch UPDATE is out of scope for this issue

#### 3. Fix `notifications.controller.ts` — pass audit context from authenticated endpoint
**File**: `apps/api/src/modules/notifications/notifications.controller.ts`
**Changes**: Pass source and actorId at line 239

```typescript
// Line 239-247
await this.notificationsService.updatePreference(
  req.user.userId,
  req.user.orgId,
  category,
  {
    emailEnabled: data.emailEnabled,
    emailFrequency: data.emailFrequency,
  },
  { source: NOTIFICATION_UPDATE_SOURCES.AUTHENTICATED, actorId: req.user.userId },
);
```

Import `NOTIFICATION_UPDATE_SOURCES` from `@tinyops/shared`.

#### 4. Fix `unsubscribe.controller.ts` — pass audit context to `batchDisableNonMandatory`
**File**: `apps/api/src/modules/notifications/unsubscribe.controller.ts`
**Changes**: Line 84 — pass options to batch method

```typescript
// Line 83-86
await this.notificationsService.batchDisableNonMandatory(
  resolved.userId,
  resolved.orgId,
  { source: NOTIFICATION_UPDATE_SOURCES.UNSUBSCRIBE_TOKEN, actorId: resolved.userId },
);
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `updatePreference` with options: verify `.set()` includes `updatedBy` and `updatedVia`
- `updatePreference` without options: verify defaults (`userId` for updatedBy, `'authenticated'` for updatedVia)
- `updatePreference` insert path: verify `.values()` includes audit fields
- `batchDisableNonMandatory` with options: verify all categories get the same source/actorId

#### Integration Tests:
- POST `/api/unsubscribe/:token/category/:category` — verify DB row has `updatedVia: 'unsubscribe_token'`
- PATCH `/api/notifications/preferences/:category` — verify DB row has `updatedVia: 'authenticated'`
- POST `/api/unsubscribe/:token/all` — verify all rows have `updatedVia: 'unsubscribe_token'`

### Success Criteria:

#### Automated Verification:
- [ ] TypeScript compiles with no errors (`pnpm typecheck`)
- [ ] Unit tests pass for updatePreference audit fields
- [ ] Integration tests pass for all 3 controller paths
- [ ] ESLint passes (no unused `_options` parameter warning)

#### Manual Verification:
- [ ] Unsubscribe via token → DB shows `updatedVia: 'unsubscribe_token'`, correct `updatedBy`
- [ ] Update via settings → DB shows `updatedVia: 'authenticated'`, correct `updatedBy`
- [ ] Batch unsubscribe → all rows show correct audit fields

---

## Phase 2: Emit Formal Audit Events on Preference Changes

### Overview
Add a `notification.preference_changed` audit action and emit it from `updatePreference` so changes appear in the existing audit log.

### Implementation:

#### 1. Add audit action to shared types
**File**: `packages/shared/src/types/audit.ts`
**Changes**: Add notification preference actions

```typescript
export type AuditAction =
  | 'rule.created' | 'rule.edited' | 'rule.deleted' | 'rule.toggled' | 'rule.tested' | 'rule.mode_changed'
  | 'policy.created' | 'policy.edited' | 'policy.deleted' | 'policy.activated' | 'policy.deactivated'
  | 'approval.requested' | 'approval.approved' | 'approval.denied' | 'approval.auto_expired' | 'approval.cancelled'
  | 'team.member_invited' | 'team.member_removed' | 'team.member_role_changed'
  | 'integration.connected' | 'integration.disconnected'
  | 'freeze.created' | 'freeze.edited' | 'freeze.deleted' | 'freeze.ended_early'
  | 'security.token_rejected' | 'security.token_invalidated' | 'security.session_revoked'
  | 'security.sessions_cleared' | 'security.forced_signout' | 'security.config_updated'
  | 'notification.preference_changed' | 'notification.bulk_unsubscribed';
```

#### 2. Inject AuditWriterService into NotificationsService
**File**: `apps/api/src/modules/notifications/notifications.service.ts`
**Changes**: Add constructor injection (AuditWriterService is already registered in the module providers — see `notifications.module.ts:50`). Also import `auditEvents` from `@tinyops/db` (needed for Phase 3 history query).

```typescript
// Add to imports at top of file:
import { AuditWriterService } from '../../common/services/audit-writer.service';
import { NOTIFICATION_UPDATE_SOURCES } from '@tinyops/shared';
// Also add auditEvents to the existing @tinyops/db import (needed for Phase 3 history query):
// import { getDb, notifications, notificationPreferences, unsubscribeTokens, users, organizations, auditEvents } from '@tinyops/db';

// Update constructor:
constructor(
  private readonly suppression: SuppressionService,
  private readonly emailQueue: EmailQueueService,
  private readonly auditWriter: AuditWriterService,
) {}
```

Emit audit event after preference update:

```typescript
// In updatePreference, after the DB write succeeds (both update and insert paths):
// NOTE: resourceId is uuid type in audit_events schema, so pass null (category is not a uuid).
// Store category in metadata instead.
void this.auditWriter.write({
  orgId,
  actorId: options?.actorId ?? userId,
  action: 'notification.preference_changed',
  resourceType: 'notification_preference',
  resourceId: null,
  resourceName: category,
  metadata: {
    ...updates,
    category,
    source: options?.source ?? 'authenticated',
  },
}).catch((err) => logger.error({ err, userId, category }, 'Failed to write preference audit event'));
```

#### 3. Emit bulk audit event from `batchDisableNonMandatory`
**File**: `apps/api/src/modules/notifications/notifications.service.ts`
**Changes**: After the loop completes, emit a single bulk summary event.

**Note**: The loop already emits individual `notification.preference_changed` events per category (from `updatePreference`). The bulk event is an additional summary for the audit log timeline — it lets the UI show "All notifications disabled" as a single entry rather than 9 separate rows. This is intentional, not a duplication bug.

```typescript
// After the for loop in batchDisableNonMandatory:
void this.auditWriter.write({
  orgId,
  actorId: options?.actorId ?? userId,
  action: 'notification.bulk_unsubscribed',
  resourceType: 'notification_preference',
  resourceId: null,
  resourceName: null,
  metadata: {
    categories,
    source: options?.source ?? 'authenticated',
  },
}).catch((err) => logger.error({ err, userId }, 'Failed to write bulk unsubscribe audit event'));
```

#### 4. Verify AuditWriterService registration in notifications module
**File**: `apps/api/src/modules/notifications/notifications.module.ts`
**Status**: Already registered — `AuditWriterService` is already imported (line 20) and listed in `providers` (line 50). No change needed here.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `updatePreference` calls `auditWriter.write` with correct payload
- `batchDisableNonMandatory` calls `auditWriter.write` with `notification.bulk_unsubscribed`
- Audit write failure does not block preference update (fire-and-forget with error logging)

#### Integration Tests:
- After preference change, audit event exists in `audit_events` table with correct action/metadata

### Success Criteria:

#### Automated Verification:
- [ ] TypeScript compiles with new audit action types
- [ ] Unit tests pass for audit event emission
- [ ] Audit write failures are caught and logged (QR-009 compliance)

#### Manual Verification:
- [ ] Change a preference → event appears in audit log page
- [ ] Bulk unsubscribe → single bulk event appears in audit log
- [ ] Audit log shows correct source (authenticated vs unsubscribe_token)

---

## Phase 3: Expose Audit Metadata in Preferences API

### Overview
Extend `getAllPreferences` to return `updatedAt`, `updatedBy`, and `updatedVia` for each category. Add a new endpoint for per-category change history.

### Implementation:

#### 1. Expand `getAllPreferences` return type
**File**: `apps/api/src/modules/notifications/notifications.service.ts`
**Changes**: Include audit fields in the response

```typescript
async getAllPreferences(
  userId: string,
  orgId: string,
): Promise<
  Array<{
    category: string;
    emailEnabled: boolean;
    emailFrequency: string;
    mandatory: boolean;
    updatedAt: string | null;
    updatedVia: string | null;
  }>
> {
  const db = getDb();
  const overrides = await db
    .select()
    .from(notificationPreferences)
    .where(
      and(
        eq(notificationPreferences.userId, userId),
        eq(notificationPreferences.orgId, orgId),
      ),
    );

  const overrideMap = new Map(
    overrides
      .filter((o) => o.category !== '_quiet_hours')
      .map((o) => [
        o.category,
        {
          emailEnabled: o.emailEnabled,
          emailFrequency: o.emailFrequency,
          updatedAt: o.updatedAt?.toISOString() ?? null,
          updatedVia: o.updatedVia,
        },
      ]),
  );

  return Object.entries(DEFAULT_PREFERENCES).map(([cat, defaults]) => {
    const override = overrideMap.get(cat);
    const mandatory = MANDATORY_CATEGORIES.includes(cat);
    return {
      category: cat,
      emailEnabled: mandatory ? true : (override?.emailEnabled ?? defaults.emailEnabled),
      emailFrequency: mandatory ? 'immediate' : (override?.emailFrequency ?? defaults.emailFrequency),
      mandatory,
      updatedAt: override?.updatedAt ?? null,
      updatedVia: override?.updatedVia ?? null,
    };
  });
}
```

#### 2. Add preference change history endpoint
**File**: `apps/api/src/modules/notifications/notifications.controller.ts`
**Changes**: New GET endpoint for preference audit history

```typescript
@Get('preferences/:category/history')
async getPreferenceHistory(
  @Req() req: AuthenticatedRequest,
  @Param('category') category: string,
  @Query('limit') limitParam?: string,
) {
  if (!Object.hasOwn(DEFAULT_PREFERENCES, category)) {
    throw new AppException({
      code: 'VALIDATION_FAILED',
      message: 'Unknown notification category',
      status: HttpStatus.BAD_REQUEST,
    });
  }

  const limit = Math.min(Math.max(Number(limitParam) || 20, 1), 50);
  return this.notificationsService.getPreferenceHistory(
    req.user.userId,
    req.user.orgId,
    category,
    limit,
  );
}
```

#### 3. Implement `getPreferenceHistory` in service
**File**: `apps/api/src/modules/notifications/notifications.service.ts`
**Changes**: Query audit_events for preference changes on a category

```typescript
async getPreferenceHistory(
  userId: string,
  orgId: string,
  category: string,
  limit: number,
): Promise<Array<{
  action: string;
  metadata: Record<string, unknown> | null;
  createdAt: string;
  source: string | null;
}>> {
  const db = getDb();
  // NOTE: resourceId is uuid type, so we filter by resourceName (which stores category string)
  // and resourceType. We also filter by actorId to scope to the user's own changes.
  const events = await db
    .select({
      action: auditEvents.action,
      metadata: auditEvents.metadata,
      createdAt: auditEvents.createdAt,
    })
    .from(auditEvents)
    .where(
      and(
        eq(auditEvents.orgId, orgId),
        eq(auditEvents.actorId, userId),
        eq(auditEvents.resourceType, 'notification_preference'),
        eq(auditEvents.resourceName, category),
      ),
    )
    .orderBy(desc(auditEvents.createdAt))
    .limit(limit);

  return events.map((e) => ({
    action: e.action,
    metadata: e.metadata as Record<string, unknown> | null,
    createdAt: e.createdAt!.toISOString(),
    source: (e.metadata as Record<string, unknown>)?.source as string | null,
  }));
}
```

**Import required**: Add `auditEvents` to the existing import from `@tinyops/db` at the top of the service file.

#### 4. Add undo preference endpoint
**File**: `apps/api/src/modules/notifications/notifications.controller.ts`
**Changes**: New POST endpoint to revert a recent preference change

```typescript
@Post('preferences/:category/undo')
async undoPreferenceChange(
  @Req() req: AuthenticatedRequest,
  @Param('category') category: string,
) {
  if (!Object.hasOwn(DEFAULT_PREFERENCES, category)) {
    throw new AppException({
      code: 'VALIDATION_FAILED',
      message: 'Unknown notification category',
      status: HttpStatus.BAD_REQUEST,
    });
  }

  return this.notificationsService.undoPreferenceChange(
    req.user.userId,
    req.user.orgId,
    category,
  );
}
```

#### 5. Implement `undoPreferenceChange` in service
**File**: `apps/api/src/modules/notifications/notifications.service.ts`
**Changes**: Revert to previous state if changed via unsubscribe link within 7 days

```typescript
async undoPreferenceChange(
  userId: string,
  orgId: string,
  category: string,
): Promise<{ success: boolean; message: string }> {
  const db = getDb();
  const UNDO_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

  const [current] = await db
    .select()
    .from(notificationPreferences)
    .where(
      and(
        eq(notificationPreferences.userId, userId),
        eq(notificationPreferences.orgId, orgId),
        eq(notificationPreferences.category, category),
      ),
    )
    .limit(1);

  if (!current) {
    return { success: false, message: 'No preference found to undo' };
  }

  if (current.updatedVia === 'authenticated') {
    return { success: false, message: 'Only changes made via unsubscribe link can be undone here' };
  }

  const updatedAt = current.updatedAt ? new Date(current.updatedAt).getTime() : 0;
  if (Date.now() - updatedAt > UNDO_WINDOW_MS) {
    return { success: false, message: 'Undo window expired (7 days)' };
  }

  const defaults = DEFAULT_PREFERENCES[category] ?? { emailEnabled: true, emailFrequency: 'immediate' };
  await db
    .update(notificationPreferences)
    .set({
      emailEnabled: defaults.emailEnabled,
      emailFrequency: defaults.emailFrequency,
      updatedAt: new Date(),
      updatedBy: userId,
      updatedVia: NOTIFICATION_UPDATE_SOURCES.AUTHENTICATED,
    })
    .where(eq(notificationPreferences.id, current.id));

  void this.auditWriter.write({
    orgId,
    actorId: userId,
    action: 'notification.preference_changed',
    resourceType: 'notification_preference',
    resourceId: null,
    resourceName: category,
    metadata: {
      emailEnabled: defaults.emailEnabled,
      emailFrequency: defaults.emailFrequency,
      category,
      source: 'undo',
      previousSource: current.updatedVia,
    },
  }).catch((err) => logger.error({ err, userId, category }, 'Failed to write undo audit event'));

  return { success: true, message: 'Preference restored to default' };
}
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `getAllPreferences` returns `updatedAt` and `updatedVia` fields
- `getPreferenceHistory` returns correct events ordered by date with limit
- `undoPreferenceChange` reverts only unsubscribe-link changes within 7 days
- `undoPreferenceChange` rejects authenticated changes
- `undoPreferenceChange` rejects expired undo window

#### Integration Tests:
- GET `/api/notifications/preferences` — response includes audit fields
- GET `/api/notifications/preferences/:category/history` — returns change history
- POST `/api/notifications/preferences/:category/undo` — reverts recent unsubscribe change
- POST `/api/notifications/preferences/:category/undo` — returns error for expired changes

### Success Criteria:

#### Automated Verification:
- [ ] TypeScript compiles with expanded return types
- [ ] Unit tests pass for all new methods
- [ ] Integration tests pass for new endpoints
- [ ] Limit parameter validated (QR-002, QR-003 compliance)

#### Manual Verification:
- [ ] GET preferences returns audit fields in response
- [ ] History endpoint returns correct events
- [ ] Undo works within 7-day window
- [ ] Undo rejects expired or authenticated changes

---

## Phase 4: Frontend — API Client and Type Updates

### Overview
Update the frontend API client types and methods to support audit metadata, change history, and undo.

### Implementation:

#### 1. Update `Preference` interface
**File**: `apps/web/src/components/settings/notifications-tab.tsx`
**Changes**: Add audit fields to the Preference type

```typescript
interface Preference {
  category: string;
  emailEnabled: boolean;
  emailFrequency: string;
  mandatory: boolean;
  updatedAt: string | null;
  updatedVia: string | null;
}
```

#### 2. Update API client types and add new methods
**File**: `apps/web/src/lib/api-client.ts`
**Changes**: Expand preference type, add history and undo methods

```typescript
getNotificationPreferences: () =>
  request<
    Array<{
      category: string;
      emailEnabled: boolean;
      emailFrequency: string;
      mandatory: boolean;
      updatedAt: string | null;
      updatedVia: string | null;
    }>
  >('/api/notifications/preferences'),

getNotificationPreferenceHistory: (category: string, limit?: number) =>
  request<
    Array<{
      action: string;
      metadata: Record<string, unknown> | null;
      createdAt: string;
      source: string | null;
    }>
  >(`/api/notifications/preferences/${category}/history${limit ? `?limit=${limit}` : ''}`),

undoNotificationPreference: (category: string) =>
  request<{ success: boolean; message: string }>(
    `/api/notifications/preferences/${category}/undo`,
    { method: 'POST' },
  ),
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- Type compilation test — expanded Preference interface compiles correctly

### Success Criteria:

#### Automated Verification:
- [ ] TypeScript compiles with no errors
- [ ] No broken imports or type mismatches

#### Manual Verification:
- [ ] API client methods callable from frontend code

---

## Phase 5: Frontend — "Changed Via" Indicators and Undo

### Overview
Show a contextual indicator below each notification preference when it was changed via unsubscribe link (not in settings). Offer undo for recent changes.

### Implementation:

#### 1. Add "Changed via" indicator component
**File**: `apps/web/src/components/settings/notifications-tab.tsx`
**Changes**: Add a sub-component and render it below each preference row

```typescript
function ChangedViaIndicator({ pref, onUndo, undoing }: {
  pref: Preference;
  onUndo: (category: string) => void;
  undoing?: boolean;
}) {
  if (!pref.updatedVia || pref.updatedVia === 'authenticated' || pref.mandatory) return null;

  const isRecent = pref.updatedAt
    ? Date.now() - new Date(pref.updatedAt).getTime() < 7 * 24 * 60 * 60 * 1000
    : false;

  const sourceLabel = pref.updatedVia === 'unsubscribe_token'
    ? 'email unsubscribe link'
    : pref.updatedVia === 'system'
      ? 'system'
      : pref.updatedVia;

  const timeAgo = pref.updatedAt ? formatRelative(pref.updatedAt) : '';

  return (
    <div className="flex items-center gap-1.5 mt-1" role="status" aria-live="polite">
      <Mail className="w-3 h-3 text-content-tertiary/60" aria-hidden="true" />
      <span className="text-2xs text-content-tertiary">
        Changed via {sourceLabel}{timeAgo ? ` · ${timeAgo}` : ''}
      </span>
      {isRecent && (
        <button
          onClick={() => onUndo(pref.category)}
          disabled={undoing}
          className="text-2xs text-accent hover:text-accent/80 underline underline-offset-2 disabled:opacity-50 disabled:cursor-not-allowed"
          title="Restore this preference to its default (available for 7 days after an unsubscribe-link change)"
          aria-label={`Undo ${sourceLabel} change to ${pref.category}`}
        >
          {undoing ? 'Undoing...' : 'Undo'}
        </button>
      )}
    </div>
  );
}
```

**Props update**: Pass `undoing={saving[pref.category] === 'saving'}` when rendering the component.

#### 2. Use existing `formatRelative` utility
**File**: `apps/web/src/lib/format-time.ts` already exports `formatRelative(date: string | Date): string` which handles all relative time formatting ("just now", "5m ago", "3d ago", short date for older). **Do NOT create a new utility.**

```typescript
// Import in notifications-tab.tsx:
import { formatRelative } from '@/lib/format-time';

// Usage in components:
const timeAgo = pref.updatedAt ? formatRelative(pref.updatedAt) : '';
```

Note: `apps/web/src/lib/format-relative-time.ts` is a deprecated re-export — use `formatRelative` directly from `@/lib/format-time`.

#### 3. Add undo handler to NotificationsTab
**File**: `apps/web/src/components/settings/notifications-tab.tsx`
**Changes**: Add undo function and wire into `ChangedViaIndicator`

```typescript
const handleUndo = async (category: string) => {
  setSaving((s) => ({ ...s, [category]: 'saving' }));
  try {
    const result = await apiClient.undoNotificationPreference(category);
    if (result.success) {
      toast.success('Preference restored');
      await fetchPreferences();
      setSaving((s) => {
        const next = { ...s };
        delete next[category];
        return next;
      });
    } else {
      toast.error(result.message);
      setSaving((s) => ({ ...s, [category]: 'error' }));
    }
  } catch {
    showErrorToast('Failed to undo preference change');
    setSaving((s) => ({ ...s, [category]: 'error' }));
  }
};
```

#### 4. Render `ChangedViaIndicator` in the preference grid (desktop)
**File**: `apps/web/src/components/settings/notifications-tab.tsx`
**Changes**: Add below the category label in each row

```typescript
{/* Below the category name span, inside the grid row */}
<ChangedViaIndicator pref={pref} onUndo={handleUndo} />
```

#### 5. Render `ChangedViaIndicator` in mobile accordion
**File**: `apps/web/src/components/settings/notifications-tab.tsx`
**Changes**: Add inside the expanded accordion content

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `ChangedViaIndicator` renders nothing for `updatedVia: 'authenticated'`
- `ChangedViaIndicator` renders nothing for `updatedVia: null` (never-changed defaults)
- `ChangedViaIndicator` renders source label for `updatedVia: 'unsubscribe_token'`
- `ChangedViaIndicator` shows undo button only within 7-day window
- `ChangedViaIndicator` undo button is disabled when `undoing` prop is true
- `ChangedViaIndicator` has correct aria-label on undo button
- `formatRelative` (from `@/lib/format-time`) already tested — no new utility tests needed

### Success Criteria:

#### Automated Verification:
- [ ] TypeScript compiles
- [ ] Component unit tests pass
- [ ] No console errors in dev mode

#### Manual Verification:
- [ ] Preference changed via unsubscribe link shows "Changed via email unsubscribe link · 2 days ago [Undo]"
- [ ] Preference changed via settings shows no indicator
- [ ] Preferences never changed (null `updatedVia`) show no indicator
- [ ] Undo button disappears after 7 days (client-side check)
- [ ] Clicking Undo reverts preference and shows success toast
- [ ] If undo fails server-side (expired window race), shows descriptive error toast with the server message
- [ ] Undo button shows "Undoing..." and is disabled during request
- [ ] Mobile accordion shows the same indicator
- [ ] Screen reader announces the changed-via status and undo result

---

## Phase 6: Frontend — Expandable Change History

### Overview
Add a "View history" toggle per category that shows recent preference changes in a timeline format.

### Implementation:

#### 1. Add history toggle and display component
**File**: `apps/web/src/components/settings/notifications-tab.tsx`
**Changes**: Add expandable history section

```typescript
function PreferenceHistory({ category }: { category: string }) {
  const [history, setHistory] = useState<Array<{
    action: string;
    metadata: Record<string, unknown> | null;
    createdAt: string;
    source: string | null;
  }> | null>(null);
  const [loading, setLoading] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [error, setError] = useState(false);
  const prefersReducedMotion = useReducedMotion();

  const loadHistory = async () => {
    if (history && !error) { setExpanded(!expanded); return; }
    setLoading(true);
    setError(false);
    try {
      const data = await apiClient.getNotificationPreferenceHistory(category, 10);
      setHistory(data);
      setExpanded(true);
    } catch {
      setError(true);
      showErrorToast('Failed to load history');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="mt-2">
      <button
        onClick={loadHistory}
        className="text-2xs text-content-tertiary hover:text-content-secondary flex items-center gap-1"
        aria-expanded={expanded}
        aria-label={`${expanded ? 'Hide' : 'View'} change history for ${category}`}
      >
        <Clock className="w-3 h-3" aria-hidden="true" />
        {loading ? 'Loading...' : error ? 'Retry' : expanded ? 'Hide history' : 'View history'}
      </button>
      <AnimatePresence>
        {expanded && history && (
          <motion.div
            initial={prefersReducedMotion ? false : { height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={prefersReducedMotion ? undefined : { height: 0, opacity: 0 }}
            transition={{ duration: prefersReducedMotion ? 0 : 0.15 }}
            className="overflow-hidden"
          >
            <div className="mt-2 space-y-1.5 pl-4 border-l border-edge/30" role="list" aria-label="Preference change history">
              {history.length === 0 ? (
                <span className="text-2xs text-content-tertiary">No changes recorded</span>
              ) : (
                history.map((event, i) => (
                  <div key={i} className="flex items-center gap-2" role="listitem">
                    <SourceIcon source={event.source} />
                    <span className="text-2xs text-content-secondary">
                      {describeChange(event)}
                    </span>
                    <span className="text-2xs text-content-tertiary">
                      {formatRelative(event.createdAt)}
                    </span>
                  </div>
                ))
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
```

#### 2. Add source icon helper
**File**: `apps/web/src/components/settings/notifications-tab.tsx`

```typescript
// NOTE: Add Settings (lucide-react alias: Settings2 or use the existing imports).
// Current imports in notifications-tab.tsx include: Check, Loader2, Lock, Send, AlertTriangle, ChevronDown, ChevronRight, Moon
// Add to imports: Mail, Clock, Settings2 (or use a generic icon already imported)
import { Mail, Clock, Settings2 } from 'lucide-react'; // add these to existing import

function SourceIcon({ source }: { source: string | null }) {
  if (source === 'unsubscribe_token') return <Mail className="w-3 h-3 text-content-tertiary/60" />;
  if (source === 'system') return <AlertTriangle className="w-3 h-3 text-content-tertiary/60" />;
  return <Settings2 className="w-3 h-3 text-content-tertiary/60" />;
}

function describeChange(event: { action: string; metadata: Record<string, unknown> | null; source: string | null }): string {
  const meta = event.metadata ?? {};
  // Note: bulk_unsubscribed events won't appear in per-category history (resourceName is null),
  // but handle gracefully in case the query is expanded later.
  if (event.action === 'notification.bulk_unsubscribed') return 'All notifications disabled';
  if (meta.source === 'undo') return 'Preference restored (undo)';
  if (meta.emailEnabled === false) return 'Email disabled';
  if (meta.emailEnabled === true) return 'Email enabled';
  if (meta.emailFrequency) return `Frequency changed to ${meta.emailFrequency === 'daily_digest' ? 'daily digest' : meta.emailFrequency}`;
  return 'Preference updated';
}
```

#### 3. Render `PreferenceHistory` below each preference row
**File**: `apps/web/src/components/settings/notifications-tab.tsx`
**Changes**: Add below `ChangedViaIndicator` for non-mandatory categories (desktop and mobile)

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `PreferenceHistory` shows "View history" button initially
- `PreferenceHistory` loads and displays history on click
- `PreferenceHistory` handles empty history gracefully
- `describeChange` returns correct descriptions for all action types
- `SourceIcon` renders correct icon per source

### Success Criteria:

#### Automated Verification:
- [ ] TypeScript compiles
- [ ] Component tests pass
- [ ] No console errors

#### Manual Verification:
- [ ] "View history" shows correct timeline of changes
- [ ] Source icons match the change type (mail, gear, alert)
- [ ] Empty state shown for categories with no changes
- [ ] Timeline uses border-l indicator (not left-border accent per brand guidelines)
- [ ] Animation smooth, respects reduced motion

---

## Phase 7: Unsubscribe Page — Clear Success Confirmation

### Overview
Enhance the unsubscribe page to show clearer confirmation when preferences are changed, including what was changed and a way to undo.

### Implementation:

#### 1. Add success confirmation banner
**File**: `apps/web/src/app/unsubscribe/[token]/page.tsx`
**Changes**: Show a contextual success message after toggling a category

The unsubscribe page already has toast notifications (`toast.success`) and saving state indicators. Enhance with:

```typescript
// After successful toggle, show inline confirmation below the toggled category.
// NOTE: /settings requires auth, so link to login with redirect, not raw /settings.
{saving[pref.category] === 'saved' && (
  <div className="flex items-center gap-2 mt-1 text-2xs text-success" role="status" aria-live="polite">
    <Check className="w-3 h-3" aria-hidden="true" />
    <span>
      {pref.emailEnabled ? 'Re-enabled' : 'Disabled'} — you can manage all preferences after
      {' '}<a href="/login?redirect=/settings" className="underline">signing in</a>
    </span>
  </div>
)}
```

#### 2. Enhance "Unsubscribe from all" confirmation
**File**: `apps/web/src/app/unsubscribe/[token]/page.tsx`
**Changes**: After bulk unsubscribe, show a summary of what was disabled

```typescript
// State to track bulk unsubscribe success
const [bulkSuccess, setBulkSuccess] = useState(false);

// After successful unsubscribeAll:
setBulkSuccess(true);

// Render confirmation:
{bulkSuccess && (
  <div className="rounded-lg border border-success/20 bg-success/5 p-4 text-sm text-content-secondary">
    <div className="flex items-center gap-2 mb-2">
      <Check className="w-4 h-4 text-success" />
      <span className="font-medium text-content-primary">All non-essential notifications disabled</span>
    </div>
    <p className="text-2xs text-content-tertiary">
      Security alerts remain active (required). You can re-enable any category below or in your notification settings.
    </p>
  </div>
)}
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- Success confirmation renders after preference toggle
- Bulk success banner renders after unsubscribe-all
- Link to settings page is present

### Success Criteria:

#### Automated Verification:
- [ ] TypeScript compiles
- [ ] Component renders without errors

#### Manual Verification:
- [ ] Toggling a category shows inline confirmation with guidance
- [ ] "Unsubscribe from all" shows summary banner
- [ ] Link to settings works
- [ ] Success states clear on page navigation

---

## Testing Strategy

Tests are **not** optional. The preferred approach is **TDD**:
- Write tests alongside or before implementation
- Each phase above includes its own test specifications
- A phase is not complete until its tests are written and passing
- Use the `manage-tests` skill (planning mode) when specifying tests for each phase

**Test scope:**
- Phase 1-3: Backend unit + integration tests
- Phase 4-7: Frontend component tests + E2E verification via manual testing

---

## Performance Considerations

- `getAllPreferences` already does a full table scan per user/org (bounded by ~11 categories) — adding audit fields to the map doesn't increase queries
- `getPreferenceHistory` queries `audit_events` with a composite filter — existing index `idx_audit_events_resource` on `(resourceType, resourceId)` partially covers this. Since we use `resourceName` (not `resourceId`), verify performance. The existing `idx_audit_events_org_created` on `(orgId, createdAt)` helps with the org filter + ordering. If query is slow under load, add a targeted index `(orgId, resourceType, resourceName)` — but defer unless measured.
- History is lazy-loaded (only fetched when "View history" clicked) — no impact on initial page load
- Undo endpoint does a single read + single write — no performance concern
- `batchDisableNonMandatory` individual audit writes per category: acceptable because each `updatePreference` call already writes its own audit event. The bulk event is a single additional write at the end.

---

## Quality Rules Compliance (REQUIRED)

| Rule | Relevant? | How Satisfied |
|------|-----------|---------------|
| QR-001: No sequential loop updates | Yes | `batchDisableNonMandatory` loops ~9 fixed categories — acceptable (not data-driven). Documented in Phase 1. |
| QR-002: All queries must have limits | Yes | `getPreferenceHistory` has explicit `.limit(limit)` with max 50. `getAllPreferences` bounded by fixed category count. |
| QR-003: No raw parseInt | Yes | History endpoint uses `Math.min(Math.max(Number(limitParam) \|\| 20, 1), 50)` — safe fallback. |
| QR-004: JSONB typed access | Yes | `metadata` accessed via typed interface in history response, cast is bounded to `source` field only. |
| QR-005: Rate limiting fail-closed | No | No new rate-limited endpoints (existing unsubscribe rate limit unchanged). |
| QR-006: Dedup/idempotency | No | No dedup mechanism introduced. |
| QR-007: Token validation | No | Existing token validation unchanged. |
| QR-008: Public endpoints rate limited | No | No new public endpoints (unsubscribe already rate-limited). |
| QR-009: Fire-and-forget error logging | Yes | All `void auditWriter.write(...)` calls have `.catch(err => logger.error(...))`. |
| QR-010: Loops/waits with timeouts | No | No polling or wait loops introduced. |
| QR-011: DB commit before fallible side-effects | Yes | Audit write is fire-and-forget AFTER DB commit — acceptable because audit failure shouldn't roll back preference change. |
| QR-012: No hardcoded string literals | Yes | All sources use `NOTIFICATION_UPDATE_SOURCES` constants. |
| QR-013: Centralized config | No | No new env vars needed. |
| QR-014: Distinct states | No | No new status fields. |
| QR-015: Bulk-load before loop | No | `batchDisableNonMandatory` doesn't load per-iteration (it upserts). |

---

## Migration Notes

- **No DB migration required** — `updatedBy` and `updatedVia` columns already exist in the `notification_preferences` table with sensible defaults (`updatedVia` defaults to `'authenticated'`, `updatedBy` is nullable)
- **No breaking API changes** — new fields (`updatedAt`, `updatedVia`) are additive in the response; frontend gracefully handles extra fields it doesn't yet consume
- **New audit actions** are additive — existing audit log UI renders any action string dynamically
- **Existing index coverage**: `idx_audit_events_resource` on `(resourceType, resourceId)` and `idx_audit_events_org_created` on `(orgId, createdAt)` partially cover the history query. Monitor query performance; add a targeted index only if needed.
- **Backward compatibility**: The `resourceId` field is `null` for notification preference audit events (since category is a string, not a uuid). This is consistent with `notification.bulk_unsubscribed` events which also use `null` for `resourceId`.

---

## References

- Original issue: GitHub #340
- Schema: `packages/db/src/schema/notification-preferences.ts`
- Constants: `packages/shared/src/constants/notification-sources.ts`
- Audit types: `packages/shared/src/types/audit.ts`
- Service: `apps/api/src/modules/notifications/notifications.service.ts:263-333`
- Controllers: `apps/api/src/modules/notifications/notifications.controller.ts:224-249`, `unsubscribe.controller.ts:45-159`
- Frontend settings: `apps/web/src/components/settings/notifications-tab.tsx`
- Frontend unsubscribe: `apps/web/src/app/unsubscribe/[token]/page.tsx`
- API client: `apps/web/src/lib/api-client.ts:890-907`
- Audit writer: `apps/api/src/common/services/audit-writer.service.ts`
