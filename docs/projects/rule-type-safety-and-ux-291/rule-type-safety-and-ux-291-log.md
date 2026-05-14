# Rule Type Safety & UX Enhancements Implementation Log

## Session: 2026-05-05

### Work Completed
- Phase 1: Extended shared Rule interface with all 32 DB columns
  - Added `RuleResponse`, `RuleStatus`, `ParsedRule` types
  - Added `toRuleResponse` helper to controller (strips `previousWebhookSecret`)
  - Applied to `findOne` and `list` endpoints
  - All 3 packages build clean: shared, API, web

### Commits
- (none yet — will commit after Phase 2)

### Decisions Made
- Used `Record<string, unknown>` typing for `toRuleResponse` to avoid coupling to Drizzle's inferred type directly — keeps it flexible
- Added NOT_FOUND error to `findOne` since wrapping with toRuleResponse requires the null check to be inside the controller now

- Phase 2: Removed all unsafe casts
  - Removed `as any` from rules.service.ts:334 (.set())
  - Removed `(rule as any).webhookRateLimit` from rules.controller.ts:203
  - Removed `(rule as any).webhookRateLimit` from rules/[id]/page.tsx:872
  - Removed all 5 `as unknown as RuleDetail` casts in detail page
  - Removed 11 `as unknown` casts from rules list page
  - Updated api-client.ts to use `RuleResponse` return types
  - Updated `describeScheduleGuard` to use proper `ScheduleGuard` type
  - Fixed RuleMode propagation (handleModeChange, pendingMode, applyModeChange)
  - Fixed TriggerConfig access patterns (direct property access instead of Record<string, unknown> casts)
  - All builds pass: shared, API, web — zero `as any` in rules modules

### Decisions Made
- Used `Record<string, unknown>` typing for `toRuleResponse` to avoid coupling to Drizzle's inferred type directly — keeps it flexible
- Added NOT_FOUND error to `findOne` since wrapping with toRuleResponse requires the null check to be inside the controller now
- Created `type RuleDetail = RuleResponse` alias to minimize frontend changes (avoids renaming all useState/variable usages)
- Left `as unknown as ConditionConfig` in controller test endpoint — legitimate narrowing from jsonb, not a type safety gap
- Updated `schedule-utils.ts` to use proper `ScheduleGuard` type instead of `Record<string, unknown>`

- Phase 3: Secret rotation grace period UX
  - Added `previousSecretExpiresAt` prop to WebhookUrlDisplay
  - Added grace period banner with `formatFuture` for future date display
  - Added toast on successful rotation
  - Passes prop from detail page

- Phase 4: Shadow mode confidence threshold visibility  
  - Updated statusText to "X / Y successful runs" format
  - Added confirmation dialog before Go Live (prevents accidental promotion)
  - Added Zap icon to Go Live button
  - Added threshold context line to SimulationSummary

- Phase 5: Scheduler status display
  - Added scheduler failure banner with Retry button + loading state
  - Added pending registration banner with pulse animation
  - Added `@Roles('owner', 'admin')` to retry-scheduler endpoint (security fix)
  - Added next run time display using existing `nextRunTime` utility
  - Added `formatFuture` utility to format-time.ts
  - Added error toast on retry failure

- Phase 6: Pack membership context
  - Created `format-pack.ts` with `formatPackName` utility
  - Added pack context banner to detail page

### Files Modified
- `packages/shared/src/types/rule.ts` — complete rewrite with all 32 DB fields
- `apps/api/src/modules/rules/rules.controller.ts` — toRuleResponse, @Roles fix, cast removals
- `apps/api/src/modules/rules/rules.service.ts` — removed as any cast
- `apps/web/src/app/(dashboard)/rules/[id]/page.tsx` — all casts removed, UX banners added
- `apps/web/src/app/(dashboard)/rules/page.tsx` — all casts removed
- `apps/web/src/components/rules/confidence-meter.tsx` — confirmation dialog, statusText update
- `apps/web/src/components/rules/simulation-summary.tsx` — threshold context line
- `apps/web/src/components/rules/webhook-url-display.tsx` — grace period banner
- `apps/web/src/lib/api-client.ts` — RuleResponse types
- `apps/web/src/lib/format-time.ts` — formatFuture utility
- `apps/web/src/lib/schedule-utils.ts` — proper ScheduleGuard type
- `apps/web/src/lib/format-pack.ts` — NEW file

### All Phases Complete
All 6 phases implemented and building clean. Ready for commit when user approves.
