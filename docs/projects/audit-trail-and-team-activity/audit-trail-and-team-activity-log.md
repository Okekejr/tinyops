# Audit Trail & Team Activity Implementation Log

## Session: 2026-04-28

### Starting Point
- Branch: `fix/audit-trail-and-team-activity`
- Plan reviewed and approved through 2 rounds of 4 parallel reviews (senior, consumer, UX, validator)
- Zero findings remaining — plan is clean
- No prior implementation work — starting from Phase 1

### Work Completed
- Phase 1: Created `failedAuditEvents` schema, exported from schema index, created `AuditWriterService` with retry+dead-letter, made `AuditModule` @Global, rewired `AuditInterceptor`, `TeamService`, and `ApprovalsService` to use centralized service. Deleted all 3 private `writeAuditEvent` methods. Zero `console.warn('Audit write failed')` remaining.
  - Created: `packages/db/src/schema/failed-audit-events.ts`
  - Created: `apps/api/src/common/services/audit-writer.service.ts`
  - Modified: `packages/db/src/schema/index.ts`
  - Modified: `apps/api/src/common/interceptors/audit.module.ts`
  - Modified: `apps/api/src/common/interceptors/audit.interceptor.ts`
  - Modified: `apps/api/src/modules/team/team.service.ts`
  - Modified: `apps/api/src/modules/approvals/approvals.service.ts`

- Phase 2: Converted `getActivity()` to cursor-based pagination (accepts `since`, `filter`, returns `hasMore`+`nextCursor`). Updated controller to accept new params. Updated API client response type.
  - Modified: `apps/api/src/modules/team/team.service.ts` (getActivity method)
  - Modified: `apps/api/src/modules/team/team.controller.ts` (activity endpoint)
  - Modified: `apps/web/src/lib/api-client.ts` (getTeamActivity type)

- Phase 3: Full activity feed UX rebuild with infinite scroll, time-grouped sections, filter chips, new-event toast, timeline connector, accessibility (aria-live, role=feed, role=article, aria-pressed), responsive design, reduced motion support.
  - Created: `apps/web/src/hooks/use-activity-feed.ts`
  - Created: `apps/web/src/lib/time-groups.ts`
  - Created: `apps/web/src/components/dashboard/activity-filter-chips.tsx`
  - Modified: `apps/web/src/components/dashboard/team-activity-feed.tsx` (complete rewrite)

- Phase 4: Added audit health endpoint, failed events endpoint (admin-only), API client methods, AuditHealthCard component, failed events view with tab routing on audit log page.
  - Created: `apps/web/src/components/audit/audit-health-card.tsx`
  - Modified: `apps/api/src/modules/team/team.service.ts` (getAuditHealth, getFailedAuditEvents)
  - Modified: `apps/api/src/modules/team/team.controller.ts` (health, failed-events endpoints)
  - Modified: `apps/web/src/lib/api-client.ts` (getAuditHealth, getFailedAuditEvents)
  - Modified: `apps/web/src/app/(dashboard)/audit-log/page.tsx` (health card + failed events tab)

### Build Verification
- `pnpm --filter @tinyops/db build` — PASS
- `pnpm --filter @tinyops/api build` — PASS
- `pnpm --filter @tinyops/web build` — PASS
- Zero `console.warn('Audit write failed')` in source code

### Decisions Made
- Kept `auditEvents` import in team.service.ts because it's still used by `getActivity`, `searchAuditLog`, and `exportAuditLog`
- Removed `auditEvents` import from approvals.service.ts (no longer needed)
- Fixed lint error: removed `pageSize` from `pollForNew` deps (hardcoded to 50)
- Fixed hook rules violation: moved tab routing to a separate `AuditLogRouter` component to avoid conditional hooks

### Issues Encountered
- DB package needed to be built before API package could resolve `failedAuditEvents` export
- Web build failed on lint: `useCallback` had unnecessary `pageSize` dep → removed
- Web build failed on hook rules: early return for `tab === 'failed'` before hooks → extracted to router component

### Next Steps
- DB migration needs to be generated and applied (`drizzle-kit generate` + `db:migrate`)
- Tests need to be written (45 total across all phases)
- Manual verification needed once dev server is running
