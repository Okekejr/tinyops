# Issue #205 Cleanup Type/Validation/Error Handling Implementation Log

## Session: 2026-05-02

### Work Completed
- Phase 1: Created shared APPROVAL_ACTIONS constant, approval-schema (request + comment), notification-preferences-schema. Updated team-schema to import shared constant. Added validate() to approvals controller (requestApproval, approve, deny), packs controller (notification-preferences + packId check), org controller (normalized to validate() with 422 preservation). Added optional status param to validate() helper.
- Phase 2: Replaced HttpException with AppException in organizations.service.ts for slug conflict.
- Phase 3: Added compact variant to InlineError (bg-warning/5, focus-visible ring). Fixed team-tab silent catches (fetchError state + InlineError for both team members and approval settings). Consolidated profile-tab, organization-tab, notifications-tab error cards to use InlineError. Updated format-error.ts VALIDATION_FAILED handler to surface first field error. Bumped Toaster duration 3000→4000ms. Added duration:8000 to all toast.success with Undo actions (profile-tab, org-tab, quick-freeze-popover, command-palette x2, rules/page, team/page). Fixed duplicate ApprovalSettingsSection in team/page.tsx.
- Phase 4: Changed Date→string in freeze-window, execution, audit, integration, team, user types. Also changed ExecutionFilters startDate/endDate to string.

### Created
- `packages/shared/src/constants/approval-actions.ts`
- `packages/shared/src/validation/approval-schema.ts`
- `packages/shared/src/validation/notification-preferences-schema.ts`

### Modified
- `packages/shared/src/validation/team-schema.ts` — import shared APPROVAL_ACTIONS
- `packages/shared/src/index.ts` — new exports
- `apps/api/src/common/validate.ts` — optional status param
- `apps/api/src/modules/approvals/approvals.controller.ts` — full validation
- `apps/api/src/modules/packs/packs.controller.ts` — validation + packId check
- `apps/api/src/modules/organizations/organizations.controller.ts` — normalized to validate()
- `apps/api/src/modules/organizations/organizations.service.ts` — HttpException→AppException
- `apps/web/src/components/ui/inline-error.tsx` — compact variant + icon color fix
- `apps/web/src/components/settings/team-tab.tsx` — error states for both sections
- `apps/web/src/components/settings/profile-tab.tsx` — consolidated to InlineError
- `apps/web/src/components/settings/organization-tab.tsx` — consolidated to InlineError
- `apps/web/src/components/settings/notifications-tab.tsx` — consolidated to InlineError
- `apps/web/src/lib/format-error.ts` — VALIDATION_FAILED field details
- `apps/web/src/app/(dashboard)/layout.tsx` — toast duration 3000→4000
- `apps/web/src/components/schedules/quick-freeze-popover.tsx` — duration:8000
- `apps/web/src/components/command-palette/command-palette.tsx` — duration:8000 x2
- `apps/web/src/app/(dashboard)/rules/page.tsx` — duration:8000
- `apps/web/src/app/(dashboard)/team/page.tsx` — duration:8000 + ApprovalSettingsSection fix
- `packages/shared/src/types/freeze-window.ts` — Date→string
- `packages/shared/src/types/execution.ts` — Date→string
- `packages/shared/src/types/audit.ts` — Date→string
- `packages/shared/src/types/integration.ts` — Date→string
- `packages/shared/src/types/team.ts` — Date→string
- `packages/shared/src/types/user.ts` — Date→string

### Verification
- `pnpm --filter @tinyops/shared build` — PASSES
- `pnpm --filter @tinyops/api test` — 53 files, 918 tests, ALL PASSING
- Zero regressions

### Next Steps
- Ready for commit when user gives the go-ahead
