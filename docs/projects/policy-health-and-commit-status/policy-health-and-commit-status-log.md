# Policy Health & Commit Status Implementation Log

## Session: 2026-04-29

### Work Completed
- Phase 1: Commit Status Messages (Backend) — COMPLETE
  - 1.1: Added `errorCount` column to DB schema + shared types + generated migration `0014_nice_rhodey.sql`
  - 1.2: Added `ConditionConfig` import, `frontendUrl` getter, `humanizeCheckName`, `formatValue`, `humanizeConditionFailure` (all 12 operators)
  - 1.3: Rewrote `formatDescription` with humanized messages + `truncateDescription` helper (Phase 3.1 done early)
  - 1.4: Rewrote 3 fail-open status methods with new messages, `target_url` to `/policies/${policyId}`, `policyId` param
  - 1.5: Added `incrementErrorCount`, reset `errorCount` in `promote()` and `update()` resetAdvisory block
  - 1.6: Added `pending` state post before evaluation with `target_url`
  - Built `@tinyops/db` and `@tinyops/shared` packages — TypeScript clean
- Phase 2: Policy Health Indicators (Frontend) — COMPLETE
  - 2.1: Created `apps/web/src/lib/policy-health.ts` — `computeHealth` with all states, rate-based error threshold, circuit breaker time check
  - 2.2: Created `apps/web/src/components/ui/tooltip.tsx` — accessible tooltip with `useId`, `tabIndex`, `focus-within`
  - 2.3: Replaced `StatusDot` with `HealthIndicator` using memoized `healthMap`
  - 2.4: Added left-border health accent with `border-l-transparent` for no layout shift
  - 2.5: Updated ComplianceBar "No data" → "Awaiting"
  - 2.6: Replaced stats grid with health-aware "Attention" card (warning-colored)
  - 2.7: Added "Needs attention" filter with count badge + "All clear" empty state
  - 2.8: Added health banner on detail page (actionable, no jargon) + promote banner suppression
  - 2.9: Added conditional "Check errors" stat card on detail page
  - TypeScript clean after rebuilding shared/db packages
- Phase 3: Polish — COMPLETE (truncateDescription done in Phase 1)

### Files Created
- `apps/web/src/lib/policy-health.ts`
- `apps/web/src/components/ui/tooltip.tsx`
- `packages/db/src/migrations/0014_nice_rhodey.sql`

### Files Modified
- `packages/db/src/schema/policies.ts` — added `errorCount` column
- `packages/shared/src/types/policy.ts` — added `errorCount` to Policy interface
- `apps/api/src/modules/policies/enforcement.service.ts` — full rewrite of status messages, added humanize methods, pending state, target_url, frontendUrl getter
- `apps/api/src/modules/policies/policies.service.ts` — added `incrementErrorCount`, `errorCount: 0` in promote/update resets
- `apps/web/src/app/(dashboard)/policies/page.tsx` — replaced StatusDot with HealthIndicator, health-aware stats, needs attention filter, left-border accents
- `apps/web/src/app/(dashboard)/policies/[id]/page.tsx` — health banner, error count stat card, promote suppression

### Decisions Made
- Included `truncateDescription` helper directly in Phase 1 rather than deferring to Phase 3
- Used `as FilterType` type assertion in filter array to accommodate the new attention filter alongside the existing `as const` pattern

### Next Steps
- Run full test suite
- Apply DB migration if needed for manual testing
