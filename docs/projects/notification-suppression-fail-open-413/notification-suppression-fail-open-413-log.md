# Notification Suppression Fail-Open Fix — Implementation Log

## Session: 2026-05-12

### Work Completed
- Phase 1: Rewrote SuppressionService with BoundedMap, fail-open logic, rate cap (3/hr), recovery hysteresis
- Phase 1: Updated all 4 callers of `isSuppressed` to handle new `{ suppressed, reason }` return type
- Phase 1: Updated all 4 test files (suppression, notifications, trigger-processor, executor)
- Phase 2: Updated system-alert.listener.ts title/recovery maps for notification-suppression
- Phase 2: Added suppression health to system-health.controller.ts combined endpoint
- Phase 2: Added audit trail writes for notification delivery/suppression events
- Phase 3: Added BoundedMap dedup to email.processor.ts (2K entries, 5min TTL)
- Phase 3: Added `isResend` flag to email job data in notifications.service.ts
- Phase 4: Added `/api/notifications/suppression-health` endpoint (no role restriction)
- Phase 4: Updated api-client.ts with `getSuppressionHealth` method and suppression type
- Phase 4: Updated health page notifications card to show suppression status
- Phase 4: Updated use-system-event-toasts.ts with suppression polling + toast logic

### Files Modified
- `apps/api/src/modules/notifications/suppression.service.ts` — Complete rewrite
- `apps/api/src/modules/notifications/notifications.service.ts` — New return type handling, audit writes, isResend flag
- `apps/api/src/modules/notifications/notification-trigger.processor.ts` — Destructured return type
- `apps/api/src/modules/notifications/unsubscribe.controller.ts` — Destructured return type
- `apps/api/src/modules/engine/executor.service.ts` — Added `.suppressed` access
- `apps/api/src/modules/notifications/system-alert.listener.ts` — Recovery maps
- `apps/api/src/modules/system/system-health.controller.ts` — SuppressionService injection + combined health
- `apps/api/src/modules/notifications/notifications.controller.ts` — SuppressionService injection + new endpoint
- `apps/api/src/modules/notifications/email.processor.ts` — BoundedMap dedup
- `apps/web/src/lib/api-client.ts` — New method + updated type
- `apps/web/src/app/(dashboard)/health/page.tsx` — Suppression status in card
- `apps/web/src/hooks/use-system-event-toasts.ts` — Suppression toast polling
- `apps/api/src/modules/notifications/suppression.service.test.ts` — Complete rewrite (25 tests)
- `apps/api/src/modules/engine/executor.service.test.ts` — Updated mock return values
- `apps/api/src/modules/notifications/notifications.service.test.ts` — Updated mock return values
- `apps/api/src/modules/notifications/notification-trigger.processor.test.ts` — Updated mock return values

### Test Results
- 98 tests pass across all 4 affected test files
- No new TypeScript errors introduced (pre-existing errors unrelated to this work)

### Decisions Made
- Used short `windowMs` in rate cap tests to trigger per-key expiry without requiring 10K filler entries
- Mocked `cache-registry` (not `bounded-map`) in tests to allow real BoundedMap behavior
- Added `getHealthStatus` to suppression mock in notifications.service.test.ts for `isResend` flag

### Next Steps
- Generate changelog entry
- No commits without explicit user instruction
