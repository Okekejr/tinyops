# Issue #307: Incomplete Implementations — Implementation Log

## Session: 2026-05-06

### Work Completed

- **Phase 0**: Created `packages/shared/src/constants/export.ts` with EXPORT_STATUS constant, exported from barrel
- **Phase 1**: Supabase provider — added 3 coming_soon checks, created ProviderCheckUnavailableError, added validation guards in policies create/update, updated enforcement and executor services to gracefully skip unavailable checks, added frontend ComingSoonChecks disclosure in condition-editor
- **Phase 2**: Export processor — separated cancelled from failed status, added WHERE guards on mark-ready and markFailed to prevent race conditions, changed cancellation to early return (no throw), removed fragile string comparison, updated rate limit to exclude cancelled, added frontend cancelled state to export-card, added display normalization in export-history
- **Phase 3**: Notification validation — added category validation to unsubscribeFromCategory and resubscribeToCategory, added defense-in-depth validation in updatePreference service (category + frequency), replaced `<select>` with accessible FrequencyControl segmented component with Framer Motion sliding indicator and info tooltip
- **Phase 4**: Bulk policy — replaced sequential N+1 bulkAction with batch inArray operations (2 queries: SELECT validation + batch UPDATE/DELETE), updated frontend with optimistic updates, partial failure handling, failed state indicators, bulkActionInFlight loading state in toolbar

### Files Created
- `packages/shared/src/constants/export.ts`
- `apps/api/src/modules/integrations/errors.ts`

### Files Modified
- `packages/shared/src/index.ts` — added export for constants/export
- `apps/api/src/modules/integrations/providers/supabase.provider.ts` — 5 checks with status, ProviderCheckUnavailableError
- `apps/api/src/modules/integrations/providers/supabase.provider.test.ts` — updated assertions
- `apps/api/src/modules/policies/policies.service.ts` — validation guards in create/update, batch bulkAction, inArray import
- `apps/api/src/modules/policies/enforcement.service.ts` — ProviderCheckUnavailableError handling
- `apps/api/src/modules/engine/executor.service.ts` — ProviderCheckUnavailableError handling
- `apps/api/src/modules/export/export.service.ts` — EXPORT_STATUS constant, cancelled in rate limit exclusion
- `apps/api/src/modules/export/export.processor.ts` — EXPORT_STATUS, race guards, early return for cancellation
- `apps/api/src/modules/notifications/unsubscribe.controller.ts` — category validation
- `apps/api/src/modules/notifications/notifications.service.ts` — defense-in-depth validation
- `apps/web/src/components/rule-builder/condition-editor.tsx` — ComingSoonChecks disclosure
- `apps/web/src/components/settings/export-card.tsx` — cancelled state, enhanced failed state
- `apps/web/src/components/settings/export-history.tsx` — display normalization, cancelled badge
- `apps/web/src/components/settings/notifications-tab.tsx` — FrequencyControl segmented component
- `apps/web/src/app/(dashboard)/policies/page.tsx` — batch optimistic updates, failed indicators

### Decisions Made
- Used lowercase provider name in ProviderCheckUnavailableError (matches `provider.name` field)
- Kept handleBulkDelete as separate function (already well-implemented with its own modal flow)
- Added `not(inArray(...))` instead of multiple `ne()` in rate limit query for cleaner exclusion of 3 statuses

### Verification
- TypeScript: all packages compile clean (shared, API, web)
- Tests: 1354 API tests pass, 275 shared tests pass
- No migration needed (varchar status column, no enum constraints)
