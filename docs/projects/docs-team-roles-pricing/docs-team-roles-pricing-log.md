# Docs Team Roles & Pricing Implementation Log

## Session: 2026-05-02

### Work Completed
- Phase 1: Created docs infrastructure — `_meta.ts` with separator, `team/_meta.ts`, `billing/_meta.ts`
- Phase 2: Created `team/roles.mdx` — 13 error messages, 7 guardrails, 3 split permission tables, quick-nav links
- Phase 3: Created `billing/pricing.mdx` — plan comparison with overflow wrapper, downgrade impact, execution log retention
- Phase 4: Fixed broken links (permissions-matrix → team/roles, billing-tab → docs pricing), added cross-links to approvals.mdx, audit-log.mdx, index.mdx
- Phase 5: Improved RolesGuard error messages with role names, created test file (5 tests pass)
- Phase 6: Fixed Pro team member count (1→3), added Policies category to marketing pricing page, fixed billing-tab "Seats" bug (was showing integrations as seats), updated invite modal descriptions, added `teamMembers` to billing API response + TypeScript interface, updated billing service tests

### Files Created
- `apps/docs/src/content/team/_meta.ts`
- `apps/docs/src/content/billing/_meta.ts`
- `apps/docs/src/content/team/roles.mdx`
- `apps/docs/src/content/billing/pricing.mdx`
- `apps/api/src/modules/auth/guards/roles.guard.test.ts`

### Files Modified
- `apps/docs/src/content/_meta.ts`
- `apps/docs/src/content/index.mdx`
- `apps/docs/src/content/features/approvals.mdx`
- `apps/docs/src/content/features/audit-log.mdx`
- `apps/web/src/components/team/permissions-matrix.tsx`
- `apps/web/src/components/settings/billing-tab.tsx`
- `apps/web/src/components/team/invite-modal.tsx`
- `apps/web/src/app/(marketing)/pricing/page.tsx`
- `apps/api/src/modules/auth/guards/roles.guard.ts`
- `apps/api/src/modules/billing/billing.service.ts`
- `apps/web/src/lib/api-client.ts`
- `apps/api/src/modules/billing/billing.service.test.ts`

### Test Results
- `pnpm --filter @tinyops/api test`: 685 passed, 0 failed (45 test files)
- `pnpm --filter @tinyops/shared test`: 147 passed, 0 failed (9 test files)

### Decisions Made
- Used `type: 'separator'` in `_meta.ts` to visually separate product docs from account docs in sidebar
- Used "Yes"/"No" text instead of ✓/✗ unicode for accessibility (screen reader friendly)
- Split permissions into 3 sub-tables with H3 headings instead of one large table with inline category rows
- Used H3 headings per error message instead of a 3-column table for mobile readability
- Changed billing-tab "Plans and pricing" link from marketing page to docs page for richer content
- Added `teamMembers` field to billing API response to fix the "Seats" display bug

### Next Steps
- All 6 phases complete. Ready for commit when user gives the go-ahead.
