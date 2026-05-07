# Notification Audit Trail #340 Implementation Log

## Session: 2026-05-07

### Work Completed
- Phase 1: Wired audit fields in backend service
  - Modified: `apps/api/src/modules/notifications/notifications.service.ts` — removed `_options` underscore, wired `updatedBy`/`updatedVia` into update and insert paths, added audit event emission, added `options` param to `batchDisableNonMandatory`
  - Modified: `apps/api/src/modules/notifications/notifications.controller.ts` — imported `NOTIFICATION_UPDATE_SOURCES`, passed audit context to `updatePreference`
  - Modified: `apps/api/src/modules/notifications/unsubscribe.controller.ts` — passed audit context to `batchDisableNonMandatory`
- Phase 2: Emit formal audit events on preference changes
  - Modified: `packages/shared/src/types/audit.ts` — added `notification.preference_changed` and `notification.bulk_unsubscribed` to `AuditAction`
  - Service already emits events via `AuditWriterService` with `.catch()` error logging (QR-009)
- Phase 3: Expose audit metadata in preferences API
  - Added `getPreferenceHistory` and `undoPreferenceChange` methods to service
  - Added `GET preferences/:category/history` and `POST preferences/:category/undo` endpoints to controller
  - Expanded `getAllPreferences` return type with `updatedAt`/`updatedVia`
- Phase 4: Frontend API client updates
  - Modified: `apps/web/src/lib/api-client.ts` — expanded preference type, added `getNotificationPreferenceHistory` and `undoNotificationPreference` methods
- Phase 5: Frontend "Changed Via" indicators and undo
  - Modified: `apps/web/src/components/settings/notifications-tab.tsx` — added `ChangedViaIndicator` component, `handleUndo` handler, rendered in desktop grid and mobile accordion
- Phase 6: Frontend expandable change history
  - Added `PreferenceHistory` component with lazy-loaded timeline, `SourceIcon` and `describeChange` helpers
- Phase 7: Unsubscribe page confirmation UX
  - Modified: `apps/web/src/app/unsubscribe/[token]/page.tsx` — added inline success confirmation per category, bulk success banner, fixed settings link to go through `/login?redirect=`

### Verification
- `pnpm --filter @tinyops/api exec tsc --noEmit` — passes (0 errors)
- `pnpm --filter @tinyops/web exec tsc --noEmit` — passes (0 errors)
- `pnpm --filter @tinyops/shared exec tsc --noEmit` — passes (0 errors)

### Decisions Made
- `resourceId: null` for audit events (category is a string, not uuid) — category stored in `resourceName` and `metadata`
- Used existing `formatRelative` from `@/lib/format-time` (not deprecated `format-relative-time.ts`)
- Settings link on unsubscribe page routes through `/login?redirect=` since it requires auth

### Next Steps
- Ready for commit when user says so (not auto-committed per instructions)
- Manual verification: test in browser (toggle via unsubscribe link, check "Changed via" indicator appears in settings, test undo, test history)
