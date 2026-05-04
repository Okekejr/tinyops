## AI Context Summary

- **Purpose**: Fix missing mark-category-read endpoint and wire up notification preference validation
- **Use When**: Implementing issue #244 — notifications controller bug fixes
- **Key Components**: NotificationsController, NotificationsService, userNotificationPreferenceSchema, use-notification-shortcuts hook, notifications page, notifications-tab settings
- **Critical Dependencies**: `@tinyops/shared` validation schema, Drizzle ORM `returning()`, existing `validate()` utility, Sonner toast library
- **Common Patterns**: `validate()` for input validation, `Object.hasOwn()` for category validation, Drizzle `update().returning()` for atomic writes, `toast()` for user feedback, `aria-live` for screen reader announcements
- **Related Files**: `apps/api/src/modules/notifications/notifications.controller.ts`, `apps/api/src/modules/notifications/notifications.service.ts`, `packages/shared/src/validation/notification-preferences-schema.ts`, `apps/web/src/hooks/use-notification-shortcuts.ts`, `apps/web/src/app/(dashboard)/notifications/page.tsx`, `apps/web/src/components/settings/notifications-tab.tsx`

# Fix Missing mark-category-read Endpoint + Notification Preference Validation

**Issue:** [#244](https://github.com/Okekejr/tinyops/issues/244)
**Branch:** `fix/issue-244`
**Priority:** P1 — broken visible UI + data integrity gap

## Skills To Be Used

- **manage-tests**: Use in Phases 1 and 2 for writing service and controller tests

## Overview

Two bugs shipped with incomplete backend wiring:

1. **Missing endpoint + service method:** Frontend calls `POST /api/notifications/mark-category-read` from both a visible button and Shift+R keyboard shortcut. No controller handler or service method exists — both paths return 404.
2. **Unvalidated preferences:** `PATCH /preferences/:category` accepts arbitrary strings for `emailFrequency`. A Zod schema (`userNotificationPreferenceSchema`) was created in PR #233 but never wired to the endpoint.

This plan also incorporates all findings from the business, UX, and consumer reviews — no items deferred.

## Current State Analysis

### What Exists

| Component | Status | Location |
|-----------|--------|----------|
| Frontend API client | Fully wired, expects `{ updated: number }` | `api-client.ts:683-687` |
| Keyboard shortcut (Shift+R) | Wired, calls `markCategoryRead()`, shows toast on error | `use-notification-shortcuts.ts:77-85` |
| Button "Mark all [Category] as read" | Wired, shows success toast with count | `notifications/page.tsx:279-307` |
| Zod schema `userNotificationPreferenceSchema` | Created, not imported in controller | `notification-preferences-schema.ts:17-21` |
| `validate()` utility | Ready to use | `apps/api/src/common/validate.ts` |
| `markAllRead()` service method | Exists — pattern to follow | `notifications.service.ts:413-425` |
| `markRead()` controller handler | Exists — pattern to follow | `notifications.controller.ts:145-153` |
| Service tests | 372 lines, cover markRead/markAllRead | `notifications.service.test.ts` |
| Aria-live region | Exists on notifications page | `notifications/page.tsx:309-311` |

### What's Missing

| Component | Gap | Phase |
|-----------|-----|-------|
| Controller `@Post('mark-category-read')` | Does not exist | 1 |
| Service `markCategoryRead()` method | Does not exist | 1 |
| `validate()` call on `PATCH preferences/:category` | Not wired | 1 |
| Category param validation | Neither endpoint validates category against known list | 1 |
| Shortcut path success toast | Shift+R only refetches, no success feedback | 2 |
| Shortcut path "nothing to do" feedback | No toast when `updated === 0` via shortcut | 2 |
| Button path "nothing to do" feedback | No toast when `updated === 0` via button click | 2 |
| Shift+R on "All" feedback | Silently ignored, no guidance toast | 2 |
| Button loading/disabled state | Button stays enabled during async call, allows double-click | 2 |
| Shortcut re-entry guard | No debounce on rapid Shift+R presses | 2 |
| Unified toast messages | Button and shortcut paths show different toast formats | 2 |
| Screen reader operation announcement | aria-live only shows count, not what action occurred | 2 |
| Schema `inAppEnabled` field | In Zod schema but service silently drops it on insert | 3 |
| Schema `'off'` value | In enum but never sent by frontend; semantic mismatch | 3 |
| Schema `'weekly'` value | In enum but no UI or backend processor supports it | 3 |
| Stale DB data | Possible `'off'`/`'weekly'` values stored in notification_preferences | 3 |

### Key Discoveries

- `notifications.service.ts:413-425` — `markAllRead()` filters by `userId + orgId + readAt IS NULL`. The new `markCategoryRead()` adds one more condition: `category = X`.
- `notifications.controller.ts:172-185` — PATCH handler uses inline TypeScript type annotation `{ emailEnabled?: boolean; emailFrequency?: string }` instead of Zod. Must change `body` type to `Record<string, unknown>` for `validate()` to work.
- `constants.ts:5-19` — `DEFAULT_PREFERENCES` keys define the valid category set: `security`, `billing`, `approvals`, `pr_health`, `rule_alerts`, `cost_guard`, `deploy_safety`, `integration_issues`, `policy_violations`, `team_updates`.
- `notification-preferences-schema.ts:17-21` — Schema includes `inAppEnabled: z.boolean().optional()` (line 20), but the service's `updatePreference()` type at line 265 only accepts `{ emailEnabled?: boolean; emailFrequency?: string }`. The DB column `in_app_enabled` exists but the service never writes it. To avoid silent data loss (validation passes but field is dropped), `inAppEnabled` must be removed from the Zod schema until the service fully supports it.
- `notification-preferences-schema.ts:19` — Schema allows `emailFrequency: z.enum(['immediate', 'daily_digest', 'weekly', 'off'])`. The `'off'` value is never sent by the frontend (it maps "off" to `{ emailEnabled: false, emailFrequency: 'immediate' }` at `notifications-tab.tsx:166-171`). Remove `'off'` from the enum to prevent semantic confusion. Also remove `'weekly'` since it is not in `DEFAULT_PREFERENCES` and no frontend UI sends it — adding unused enum values creates false API contracts.
- The frontend expects `{ updated: number }` from mark-category-read. Use Drizzle's `returning()` on the update query to get actual rows affected in a single atomic operation, avoiding the race condition inherent in a count-then-update approach.
- `idx_notifications_user_org_cat_created` index on `(userId, orgId, category, createdAt)` at `notifications.ts:30-32` means the mark-category-read query will be efficient.

## What We're NOT Doing

- No optimistic UI for mark-category-read (would require significant refactor of the notifications hook state management — tracked as future improvement)
- No undo for mark-category-read (mark-all-read has undo via `undoMarkAllRead()`, but category-read undo requires tracking which specific notifications were just marked and restoring their `readAt` to null — significant complexity for a bug fix PR. The loading/disabled state and confirmation toast provide sufficient feedback to prevent accidental triggers.)
- No changes to email processing logic
- No changes to pagination shortcuts (n/p boundary feedback is low priority — buttons already visually disable at boundaries)

## Implementation Approach

Three phases: backend service + controller (core fix), frontend UX polish (review findings), tests (TDD alongside each phase).

---

## Phase 1: Backend — Service Method + Controller Endpoint + Validation

### Overview
Add the missing `markCategoryRead()` service method, the `@Post('mark-category-read')` controller handler, and wire `validate()` to the preference update endpoint. Also add category validation to both endpoints.

### Implementation

#### 1. Add `markCategoryRead()` to NotificationsService

**File:** `apps/api/src/modules/notifications/notifications.service.ts`
**Where:** After `markAllRead()` at line 425
**Changes:** Add new method that filters by category, counts affected rows, and updates.

```typescript
async markCategoryRead(
  userId: string,
  orgId: string,
  category: string,
): Promise<{ updated: number }> {
  const db = getDb();

  const rows = await db
    .update(notifications)
    .set({ readAt: new Date() })
    .where(
      and(
        eq(notifications.userId, userId),
        eq(notifications.orgId, orgId),
        eq(notifications.category, category),
        isNull(notifications.readAt),
      ),
    )
    .returning({ id: notifications.id });

  return { updated: rows.length };
}
```

#### 2. Add `@Post('mark-category-read')` to NotificationsController

**File:** `apps/api/src/modules/notifications/notifications.controller.ts`
**Where:** After `markAllRead()` at line 162, before `@Get('preferences')`
**Changes:** Add new handler with category validation.

```typescript
@Post('mark-category-read')
async markCategoryRead(
  @Req() req: AuthenticatedRequest,
  @Body() body: { category?: string },
) {
  const category = typeof body?.category === 'string' ? body.category : '';
  if (!category || !Object.hasOwn(DEFAULT_PREFERENCES, category)) {
    throw new AppException({
      code: 'VALIDATION_FAILED',
      message: 'Invalid or missing category',
      status: HttpStatus.BAD_REQUEST,
    });
  }

  return this.notificationsService.markCategoryRead(
    req.user.userId,
    req.user.orgId,
    category,
  );
}
```

**Imports to add:** `DEFAULT_PREFERENCES` from `./constants`.

#### 3. Wire `validate()` to PATCH preferences/:category

**File:** `apps/api/src/modules/notifications/notifications.controller.ts`
**Where:** Lines 172-185, modify existing `updatePreference` handler
**Changes:**
1. Import `validate` from `../../common/validate`
2. Import `userNotificationPreferenceSchema` from `@tinyops/shared`
3. Change body type from `{ emailEnabled?: boolean; emailFrequency?: string }` to `Record<string, unknown>`
4. Add `validate()` call
5. Add category validation against `DEFAULT_PREFERENCES`

```typescript
@Patch('preferences/:category')
async updatePreference(
  @Req() req: AuthenticatedRequest,
  @Param('category') category: string,
  @Body() body: Record<string, unknown>,
) {
  if (!Object.hasOwn(DEFAULT_PREFERENCES, category)) {
    throw new AppException({
      code: 'VALIDATION_FAILED',
      message: 'Unknown notification category',
      status: HttpStatus.BAD_REQUEST,
    });
  }

  const data = validate(userNotificationPreferenceSchema, body);
  await this.notificationsService.updatePreference(
    req.user.userId,
    req.user.orgId,
    category,
    {
      emailEnabled: data.emailEnabled,
      emailFrequency: data.emailFrequency,
    },
  );
  return { success: true };
}
```

### Tests (write alongside implementation — TDD)

> Use the `manage-tests` skill (planning mode) to generate detailed specs for this phase.

#### Unit Tests — Service (`notifications.service.test.ts`)

Add a `describe('markCategoryRead()')` block following the existing test patterns:

- **returns { updated: 0 } when no unread in category:** Set `queryResults = [[]]` (empty returning array from update). Assert return is `{ updated: 0 }`.
- **returns count of updated rows:** Set `queryResults = [[{ id: 'n1' }, { id: 'n2' }, { id: 'n3' }]]` (returning array from update). Assert return is `{ updated: 3 }` and `updatedSets.length > 0`.
- **sets readAt on matched rows:** Assert `updatedSets[0]` contains a `readAt` property that is a Date instance.

Note: The mock resolves `returning()` with `queryResults[queryIndex]` (line 33-35 of test file). The update chain: `update().set().where().returning()` — the `returning()` call triggers resolution. This matches the existing mock pattern used by `notify()`'s insert path (line 143-158 of service, test line 110-117) which also uses `.returning()`.

#### Unit Tests — Controller (new file or inline)

Since no controller test file exists for notifications, validate through the service tests + manual verification. The controller is thin (delegates to service after validation).

### Success Criteria

#### Automated Verification
- [x] `pnpm --filter @tinyops/api test -- --run notifications.service.test` passes with new markCategoryRead tests
- [x] `pnpm --filter @tinyops/api build` compiles without errors
- [x] `pnpm --filter @tinyops/shared build` compiles without errors

#### Manual Verification
- [ ] `POST /api/notifications/mark-category-read` with `{ "category": "rule_alerts" }` returns `{ "updated": N }`
- [ ] Same endpoint with `{ "category": "invalid" }` returns 400
- [ ] Same endpoint with empty body returns 400
- [ ] `PATCH /api/notifications/preferences/rule_alerts` with `{ "emailFrequency": "garbage" }` returns 400 with field-level error
- [ ] `PATCH /api/notifications/preferences/rule_alerts` with `{ "emailFrequency": "daily_digest" }` returns `{ "success": true }`
- [ ] `PATCH /api/notifications/preferences/nonexistent` returns 400 "Unknown notification category"

---

## Phase 2: Frontend — Shortcut + Button UX Polish

### Overview
Address all UX, consumer, and accessibility findings: unified toast messages between button and shortcut paths, "nothing to do" feedback on both paths, loading/disabled state on the button, guidance toast on "All" tab, and dedicated screen reader announcements.

### Implementation

#### 1. Add success toast + "nothing to do" feedback to Shift+R handler

**File:** `apps/web/src/hooks/use-notification-shortcuts.ts`
**Where:** Lines 77-85, modify the `'R'` case
**Changes:** The `markCategoryRead` function returns `{ updated: number }`. Use that to show appropriate feedback. Add a `markingRef` guard to prevent duplicate triggers during in-flight requests. Use unified toast message format matching the button path.

```typescript
case 'R':
  if (e.shiftKey) {
    e.preventDefault();
    e.stopImmediatePropagation();
    if (category === 'all') {
      toast('Select a category to mark as read', { duration: 3000, id: 'category-read-hint' });
    } else if (!markingRef.current) {
      markingRef.current = true;
      markCategoryRead(category)
        .then(({ updated }) => {
          if (updated > 0) {
            toast.success(`${updated} ${catLabel} notifications marked as read`);
          } else {
            toast('Already all read', { duration: 2500, id: 'category-read-empty' });
          }
          refetch();
        })
        .catch(() =>
          toast.error('Could not mark category as read. Try again.'),
        )
        .finally(() => { markingRef.current = false; });
    }
  }
  break;
```

**Additional changes to the hook:**
- Add `markingRef` at the top of the hook: `const markingRef = useRef(false);`
- Add `catLabel` parameter to the hook interface so both button and shortcut paths can use the same label. Alternatively, derive it inside the hook from a `categories` prop or compute from the `category` string.

#### 1b. Add "already read" feedback to single-item `r` shortcut

**File:** `apps/web/src/hooks/use-notification-shortcuts.ts`
**Where:** Lines 67-74, the `'r'` case
**Changes:** When user presses `r` on a focused notification that is already read (`!group.hasUnread`), the keypress is swallowed but no feedback is given. Add a subtle toast.

```typescript
case 'r':
  if (!e.shiftKey && fi >= 0 && fi < g.length) {
    e.preventDefault();
    e.stopImmediatePropagation();
    const group = g[fi];
    if (group.hasUnread) {
      markRead(group.items.map((n) => n.id));
    } else {
      toast('Already read', { duration: 1500, id: 'already-read' });
    }
  }
  break;
```

The `id: 'already-read'` ensures Sonner replaces any existing "Already read" toast rather than stacking duplicates when the user rapidly presses `r` while navigating with `j`/`k`.

#### 2. Add "nothing to do" feedback + loading state to the button path

**File:** `apps/web/src/app/(dashboard)/notifications/page.tsx`
**Where:** Lines 280-306, the category mark-as-read button
**Changes:**
1. Add local `isMarkingCategory` state: `const [isMarkingCategory, setIsMarkingCategory] = useState(false);`
2. Disable button while in-flight and show spinner
3. Add "Already all read" toast when `updated === 0`
4. Unify toast format to match shortcut path

```typescript
{category !== 'all' && (
  <div className="mb-4">
    <Button
      variant="ghost"
      size="sm"
      className="text-xs text-content-tertiary"
      disabled={isMarkingCategory}
      onClick={async () => {
        const catLabel = CATEGORIES.find((c) => c.id === category)?.label ?? category;
        setIsMarkingCategory(true);
        try {
          const { updated } = await apiClient.markCategoryRead(category);
          fetchNotifications({
            category: category === 'all' ? undefined : category,
            unreadOnly,
            limit: 20,
            offset: page * 20,
          });
          if (updated > 0) {
            toast.success(`${updated} ${catLabel} notifications marked as read`);
            setAriaAnnouncement(`${updated} ${catLabel} notifications marked as read`);
          } else {
            toast('Already all read', { duration: 2500 });
          }
        } catch {
          toast.error(`Could not mark ${catLabel} as read. Try again.`);
        } finally {
          setIsMarkingCategory(false);
        }
      }}
    >
      {isMarkingCategory ? 'Marking...' : `Mark all ${CATEGORIES.find((c) => c.id === category)?.label} as read`}
    </Button>
  </div>
)}
```

#### 3. Add dedicated aria-live announcement for bulk operations

**File:** `apps/web/src/app/(dashboard)/notifications/page.tsx`
**Where:** Near the existing aria-live region (line 309-311)
**Changes:** Add a state-driven aria-live region that announces the result of mark-category-read operations, rather than relying solely on the count changing (which may not trigger if the count doesn't change or changes too quickly).

```typescript
const [ariaAnnouncement, setAriaAnnouncement] = useState('');

// Clear announcement after it has been read
useEffect(() => {
  if (ariaAnnouncement) {
    const t = setTimeout(() => setAriaAnnouncement(''), 3000);
    return () => clearTimeout(t);
  }
}, [ariaAnnouncement]);

// In JSX, alongside existing sr-only region:
<div className="sr-only" aria-live="assertive" aria-atomic="true">
  {ariaAnnouncement}
</div>
```

Also update the shortcut handler to set `ariaAnnouncement` via a callback prop or by lifting the state.

#### 4. Add comment to notifications-tab.tsx "off" mapping

**File:** `apps/web/src/components/settings/notifications-tab.tsx`
**Where:** Line 166-171, the "off" → `emailEnabled: false` mapping
**Changes:** Add a brief comment explaining the mapping for maintainability.

```typescript
// "Off" is a UI-only value — API uses emailEnabled:false, not emailFrequency:'off'
if (newFreq === 'off') {
```

### Tests (write alongside implementation — TDD)

No automated tests exist for frontend hooks. Verify through manual testing.

### Success Criteria

#### Automated Verification
- [x] `pnpm --filter @tinyops/web build` compiles without errors
- [x] TypeScript types pass (`markCategoryRead` return type matches `{ updated: number }`)

#### Manual Verification
- [ ] Press Shift+R on a category with unread → see toast "N [Category] notifications marked as read" + list refreshes
- [ ] Press Shift+R on a category with 0 unread → see toast "Already all read" (2.5s duration)
- [ ] Press Shift+R on "All" tab → see toast "Select a category to mark as read" (3s duration)
- [ ] Press Shift+R rapidly twice → only one request fires (markingRef guard)
- [ ] Press `r` on an already-read notification → see toast "Already read" (1.5s duration)
- [ ] Press `r` on an unread notification → notification marked as read (existing behavior)
- [ ] Click "Mark all [Category] as read" button → button shows "Marking..." and disables during request
- [ ] Click button with 0 unread → see toast "Already all read"
- [ ] Click button with unread → see toast "N [Category] notifications marked as read" (same message as shortcut)
- [ ] Screen reader announces "[N] [Category] notifications marked as read" via assertive aria-live
- [ ] Slow network: button stays disabled until response arrives, then re-enables
- [ ] VoiceOver/NVDA: aria-live announcement fires after bulk mark-read

---

## Phase 3: Validation Schema Alignment + Data Cleanup

### Overview
Tighten the Zod schema to match actual usage: remove `'off'` and `'weekly'` from `emailFrequency` enum, remove `inAppEnabled` (not supported by service), and add a one-time data cleanup script for any stale `'off'` values in the DB.

### Implementation

#### 1. Tighten the schema

**File:** `packages/shared/src/validation/notification-preferences-schema.ts`
**Where:** Lines 17-21
**Changes:**

```typescript
// Before
export const userNotificationPreferenceSchema = z.object({
  emailEnabled: z.boolean().optional(),
  emailFrequency: z.enum(['immediate', 'daily_digest', 'weekly', 'off']).optional(),
  inAppEnabled: z.boolean().optional(),
});

// After
export const userNotificationPreferenceSchema = z.object({
  emailEnabled: z.boolean().optional(),
  emailFrequency: z.enum(['immediate', 'daily_digest']).optional(),
});
```

**Rationale:**
- **Remove `'off'`:** Disabling is handled by `emailEnabled: false`, not by frequency. The frontend maps the UI "Off" option to `{ emailEnabled: false, emailFrequency: 'immediate' }` at `notifications-tab.tsx:166-171` and never sends `'off'` as a raw frequency.
- **Remove `'weekly'`:** Not in `DEFAULT_PREFERENCES`, no frontend UI sends it, no backend processor handles it. Adding unused enum values creates false API contracts. Re-add when weekly digests are actually built.
- **Remove `inAppEnabled`:** The service's `updatePreference()` method (line 265) only accepts `{ emailEnabled?: boolean; emailFrequency?: string }`. The DB column `in_app_enabled` exists but the service never writes it on the insert path (line 292-299). Keeping it in the schema would cause silent data loss — validation passes but the field is dropped. Re-add when the service supports it end-to-end.

#### 2. Data cleanup script for stale `'off'` values

**File:** `apps/api/src/modules/notifications/notifications.service.ts`
**Where:** Not a runtime method — document as a one-time migration query to run manually or via a seed script.

```sql
-- Step 1: AUDIT — check for contradictory state before cleanup
-- If any rows have email_enabled=true AND email_frequency='off', those users
-- are currently receiving emails (service gates on emailEnabled, not frequency).
-- The cleanup will STOP their emails. Review these rows before proceeding.
SELECT user_id, org_id, category, email_enabled, email_frequency
FROM notification_preferences
WHERE email_frequency IN ('off', 'weekly');

-- Step 2: Cleanup 'off' → canonical disabled form
UPDATE notification_preferences
SET email_frequency = 'immediate', email_enabled = false, updated_at = NOW()
WHERE email_frequency = 'off';

-- Step 3: Cleanup 'weekly' → nearest supported frequency
UPDATE notification_preferences
SET email_frequency = 'daily_digest', updated_at = NOW()
WHERE email_frequency = 'weekly';
```

**When to run:** After deploying the schema change, before any user hits the updated validation. Run Step 1 first and review the output — if any rows show `email_enabled = true` with `email_frequency = 'off'`, decide whether those users intended to receive emails (the contradictory state means the service was sending emails because it only checks `emailEnabled` at `notifications.service.ts:176`). Steps 2-3 can be run idempotently. Include in the PR description as a deploy step.

### Tests (write alongside implementation — TDD)

#### Unit Tests — Validation

Add to service tests or as standalone:

- **rejects 'off' as emailFrequency:** Call `validate(userNotificationPreferenceSchema, { emailFrequency: 'off' })` → should throw with VALIDATION_FAILED
- **rejects 'weekly' as emailFrequency:** Same pattern
- **rejects unknown string as emailFrequency:** `validate(userNotificationPreferenceSchema, { emailFrequency: 'every_5_minutes' })` → should throw
- **strips unknown fields silently:** `validate(userNotificationPreferenceSchema, { inAppEnabled: false })` → returns `{}` (Zod's default `.strip()` mode removes unknown keys without throwing; all remaining fields are optional so result is empty object). This confirms `inAppEnabled` is NOT preserved in validated output.
- **accepts 'immediate':** `validate(userNotificationPreferenceSchema, { emailFrequency: 'immediate' })` → returns data
- **accepts 'daily_digest':** Same pattern
- **accepts empty object:** `validate(userNotificationPreferenceSchema, {})` → returns `{}` (all fields optional)
- **accepts emailEnabled only:** `validate(userNotificationPreferenceSchema, { emailEnabled: false })` → returns `{ emailEnabled: false }`

### Success Criteria

#### Automated Verification
- [x] `pnpm --filter @tinyops/shared build` compiles
- [x] Validation tests pass
- [x] No TypeScript errors from removing `inAppEnabled` (grep for imports of the type)

#### Manual Verification
- [ ] Settings page preference toggles still save correctly (verify immediate, daily_digest work)
- [ ] Turning email "off" via the UI toggle still works (sends `emailEnabled: false`, not `emailFrequency: 'off'`)
- [ ] Data cleanup SQL runs without errors on dev DB
- [ ] After cleanup, no rows remain with `email_frequency = 'off'` or `email_frequency = 'weekly'`

---

## Testing Strategy

Tests are integrated into each phase above (TDD). Summary:

| Test Type | Phase | What's Tested |
|-----------|-------|---------------|
| Service unit tests | Phase 1 | `markCategoryRead()` — 0 rows, N rows, readAt set correctly |
| Validation unit tests | Phase 3 | Schema rejects `'off'`, `'weekly'`; strips unknown fields like `inAppEnabled`; accepts `'immediate'`, `'daily_digest'`, empty object |
| Manual — API | Phase 1 | Endpoint responses for valid/invalid categories, validation error shapes |
| Manual — Button | Phase 2 | Loading state, disabled during request, toast feedback, "nothing to do" |
| Manual — Shortcut | Phase 2 | Shift+R on category, on "All", rapid double-press, success/error toasts |
| Manual — A11y | Phase 2 | Screen reader aria-live announcements, VoiceOver/NVDA verification |
| Manual — Preferences | Phase 3 | Settings page save/load cycle, "Off" toggle, cleanup SQL verification |

Test runner: `pnpm --filter @tinyops/api test -- --run` (Vitest)

## Performance Considerations

- The `markCategoryRead` query uses index `idx_notifications_user_org_cat_created` on `(userId, orgId, category, createdAt)`, which covers the `WHERE` clause efficiently.
- Single atomic query using `update().returning()` — no race condition between count and update, and the returned row count is always accurate.
- For categories with very large unread counts (1000+), `returning({ id })` returns an array of IDs. This is acceptable since notification categories per user rarely exceed a few hundred. If scale becomes a concern, switch to raw SQL `UPDATE ... RETURNING count(*)`.
- No new database indexes needed.

## Migration Notes

- No database schema changes (DDL). No Drizzle migrations needed.
- **Data cleanup required:** Run the SQL in Phase 3 step 2 after deployment to normalize any `'off'` or `'weekly'` values in `notification_preferences`. This is idempotent and can be run multiple times safely.
- `POST /api/notifications/mark-category-read` — additive endpoint, no breaking change.
- `PATCH /api/notifications/preferences/:category` — now validates body and rejects unknown categories. Breaking for any API consumer sending invalid values, but no known consumers do this (frontend uses constrained selects).
- `userNotificationPreferenceSchema` — `inAppEnabled` field removed. Any code importing this type will need to be checked (grep for `inAppEnabled` in consuming code).

## File Change Summary

| File | Change Type | Lines Changed (est.) |
|------|-------------|---------------------|
| `apps/api/src/modules/notifications/notifications.service.ts` | Add `markCategoryRead()` method | +15 |
| `apps/api/src/modules/notifications/notifications.controller.ts` | Add endpoint + modify PATCH handler + add imports | +25, ~15 modified |
| `apps/api/src/modules/notifications/notifications.service.test.ts` | Add `markCategoryRead` + validation test cases | +50 |
| `apps/web/src/hooks/use-notification-shortcuts.ts` | Modify Shift+R handler, add markingRef guard, add `r` already-read feedback | ~30 modified |
| `apps/web/src/app/(dashboard)/notifications/page.tsx` | Button loading state, "nothing to do" feedback, aria-live | ~30 modified, +15 new |
| `apps/web/src/components/settings/notifications-tab.tsx` | Add clarifying comment on "off" mapping | +1 |
| `packages/shared/src/validation/notification-preferences-schema.ts` | Remove `'off'`, `'weekly'`, `inAppEnabled` | ~5 modified |

**Total estimated effort:** ~180 lines changed across 7 files.

## References

- Issue: [#244](https://github.com/Okekejr/tinyops/issues/244)
- Validation utility: `apps/api/src/common/validate.ts`
- Existing pattern: `markAllRead()` at `notifications.service.ts:413-425`
- Frontend contract: `api-client.ts:683-687`
- DB index: `idx_notifications_user_org_cat_created` in `packages/db/src/schema/notifications.ts:30-32`
- Frontend "off" mapping: `notifications-tab.tsx:166-171`
- Service type constraint: `notifications.service.ts:265` (`updatePreference` signature)
- DB schema: `packages/db/src/schema/notification-preferences.ts` (includes `in_app_enabled` column)
- Existing mark-all-read undo pattern: `notifications/page.tsx:108-114`
