# System Alerts Notification Fix Implementation Log

## Session: 2026-05-04

### Work Completed

**Phase 1: Add system_alerts to All Category Lists**
- Modified: `apps/api/src/modules/notifications/constants.ts` — Added `system_alerts` to `QUIET_HOURS_EXEMPT_CATEGORIES` and `DEFAULT_PREFERENCES` (after security)
- Modified: `apps/web/src/components/settings/notifications-tab.tsx` — Added to `CATEGORY_LABELS`, `CATEGORY_DESCRIPTIONS`, `NEEDS_DESCRIPTION`, added `DND_EXEMPT_NONMANDATORY` const, updated exceptions arrays (2 locations), added DND exempt badge, added Lock title attributes, added "(bypasses DND)" annotations on desktop + mobile
- Modified: `apps/web/src/app/unsubscribe/[token]/page.tsx` — Added to `CATEGORY_LABELS`, added `<Toaster>` from sonner, fixed raw category toast, added disable toast, added toggle aria attributes
- Modified: `apps/web/src/app/(dashboard)/notifications/page.tsx` — Added `system_alerts` filter after Security
- Modified: `apps/web/src/components/notifications/notification-center.tsx` — Added `system_alerts` filter after Security
- Modified: `apps/web/src/hooks/use-notification-shortcuts.ts` — Added `system_alerts: 'System Alerts'`
- Modified: `apps/api/src/modules/notifications/notifications.service.test.ts` — Updated count assertion (10→11), added system_alerts default assertion

**Phase 2: Unsubscribe Page Query Parameter Feedback**
- Modified: `apps/web/src/app/unsubscribe/[token]/page.tsx` — Added `useSearchParams`, `useRouter`, `useRef` imports, Suspense boundary, ref guard for Strict Mode, query param handling (success/error toasts with durations), URL cleanup via `router.replace`, fallback error handling, Suspense loading fallback with text

### Verification
- `pnpm --filter @tinyops/api test` — 66 files, 1253 tests passed
- `pnpm --filter @tinyops/web build` — Pre-existing type error in `simulation-panel.tsx:138` (not related to our changes, confirmed on main)
- `pnpm --filter @tinyops/api build` — Pre-existing type errors in `pr-health.controller.ts` (not related to our changes, confirmed on main)

### Decisions Made
- Used `text-content-tertiary/60` for DND annotation (instead of non-existent `text-content-quaternary`)
- Added `<Toaster>` directly in unsubscribe page component (not a layout file) since it's the only page outside dashboard layout that uses toasts
- Toast durations: 3s for toggle actions, 4s for redirect success, 6s for redirect errors

### Next Steps
- Awaiting user instruction to commit and push
