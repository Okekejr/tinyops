# Dead Code / Unused Exports #344 Implementation Log

## Session: 2026-05-07

### Work Completed

- Phase 1: Added `@Audit` decorators to `overrides.controller.ts` approve/deny methods
- Phase 2: Centralized `DIGEST_CATEGORIES` and `CATEGORY_LABELS` in `notifications/constants.ts`, removed duplicates from `digest.processor.ts` and `notifications.service.ts`
- Phase 3 (backend): Added `total`/`totalPages` pagination to `approvals.service.ts` `listByOrg`
- Phase 3 (backend): Fixed no-op ternary in `enforcement-gap.controller.ts`
- Phase 3 (backend): Replaced hardcoded `'processing'` with `EXPORT_STATUS.PROCESSING` in `export.processor.ts`
- Phase 3 (frontend): Updated `api-client.ts` type to include `total?`/`totalPages?`
- Phase 3 (frontend): Updated `approvals/page.tsx` — `hasMoreHistory` now uses `totalPages` when available
- Phase 4: Removed `forwardRef` from `analytics.module.ts`
- Phase 4: Removed unused `triggerQueue` injection from `rules.service.ts` (kept BullMQ registration)
- Phase 4: Removed dead `executeAction` method from `action.service.ts` and its test block
- Phase 4: Removed `withTrackedDbRetry` from `db-retry.ts`
- Phase 4: Deleted `pr-health-slack.service.ts` and removed from module
- Phase 5: Added "Email Security" section to `notifications-tab.tsx` (revoke unsubscribe links with ConfirmationModal, 30s cooldown, aria-describedby, motion)
- Phase 5: Added `revokeUnsubscribeToken` and `getUsageCheckStatus` to `api-client.ts`
- Phase 5: Added usage check status display to `billing-tab.tsx`

### Files Created
- `docs/projects/dead-code-unused-exports-344/dead-code-unused-exports-344-log.md`

### Files Modified
- `apps/api/src/modules/policies/overrides.controller.ts`
- `apps/api/src/modules/notifications/constants.ts`
- `apps/api/src/modules/notifications/digest.processor.ts`
- `apps/api/src/modules/notifications/notifications.service.ts`
- `apps/api/src/modules/approvals/approvals.service.ts`
- `apps/api/src/modules/policies/enforcement-gap.controller.ts`
- `apps/api/src/modules/export/export.processor.ts`
- `apps/api/src/modules/analytics/analytics.module.ts`
- `apps/api/src/modules/rules/rules.service.ts`
- `apps/api/src/modules/engine/action.service.ts`
- `apps/api/src/modules/engine/action.service.test.ts`
- `apps/api/src/common/utils/db-retry.ts`
- `apps/api/src/modules/pr-health/pr-health.module.ts`
- `apps/web/src/lib/api-client.ts`
- `apps/web/src/app/(dashboard)/approvals/page.tsx`
- `apps/web/src/components/settings/notifications-tab.tsx`
- `apps/web/src/components/settings/billing-tab.tsx`

### Files Deleted
- `apps/api/src/modules/pr-health/pr-health-slack.service.ts`

### Decisions Made
- Used `string[]` instead of `as const` for `DIGEST_CATEGORIES` to avoid Drizzle `inArray` type incompatibility
- Kept BullMQ `notification-triggers` queue registration in `rules.module.ts` (scheduler-retry.processor depends on it)
- Used `title` attribute instead of `InfoTooltip` component in billing-tab to avoid an extra import for a single tooltip
- Used native `<button>` with existing utility classes instead of `<Button variant="outline">` for revoke button to match the test notification buttons pattern

### Verification
- TypeScript: 0 new errors (only pre-existing errors from feature/issue-318 types)
- Tests: action.service.test.ts — 9/9 passing

### Next Steps
- All phases complete
- Awaiting user instruction to commit/push
