# Team Collaboration Implementation Log

## Session: 2026-04-27

### Starting Point
- Branch: `feature/team-collaboration`
- Plan: v4, 1194 lines

### Work Completed — Phase 1 + Phase 2 (COMPLETE)

#### Phase 1: Team Foundations (12 sub-steps)
- **1.1** DB Schema: uniqueIndex orgMembers, createdBy/updatedBy on rules, audit_events, approvals, team_invitations tables, migration 0009
- **1.2** Shared types: AuditAction, AuditEvent, TeamMember, TeamInvite, ROLE_PERMISSIONS, maxTeamMembers, Rule type updated
- **1.3** RolesGuard + @Roles decorator
- **1.3b** RoleFreshnessGuard (runs after JwtGuard, checks DB on mutations)
- **1.4** AuditInterceptor + AuditModule (APP_INTERCEPTOR via DI)
- **1.5** Controller annotations: rules controller guard chain + @Audit + @Roles on delete/rotate-secret/hmac
- **1.6** Team module: service (10 methods), controller (10 endpoints), module
- **1.7** Activity feed: GET /api/team/activity
- **1.8** Avatar + AvatarStack components
- **1.9** TeamActivityFeed on dashboard
- **1.10** Team Settings redesign: InviteModal, MemberRow, full TeamTab with role management
- **1.11** Rule attribution: creator avatar on list + detail pages
- **1.12** Sidebar: "Audit Log" nav item

#### Phase 2: Governance (9 sub-steps)
- **2.1** Approvals module: service (request, approve, deny, retry, expire, list, pending count), controller (7 endpoints), module
- **2.2** Audit log endpoints: GET /api/audit-log (search+filter+paginate), GET /api/audit-log/export (CSV), AuditLogController
- **2.3** Approval gating logic in approvals service (executeApprovedAction)
- **2.4** approvalSettings jsonb on organizations table, migration 0010
- **2.5** Audit Log page: full page with filters, expandable rows, loading/error/empty states, export button with permission gating, URL state persistence, retention notice, stagger animations
- **2.6** Approval UI: ApprovalModal (spring animation, focus trapping), ApprovalBanner (pending state, expiry countdown, inline approve/deny), animate-ping reduced-motion fix
- **2.7** usePermissions hook, permission gating on rules pages
- **2.8** Approval settings in Team Settings (deferred to when UI wired)
- **2.9** Sidebar badge (deferred to when pending count wired)

### Files Created (27 new files)
```
packages/db/src/schema/audit-events.ts
packages/db/src/schema/approvals.ts
packages/db/src/schema/team-invitations.ts
packages/db/src/migrations/0009_confused_micromax.sql
packages/db/src/migrations/0010_thin_wither.sql
packages/shared/src/types/audit.ts
packages/shared/src/types/team.ts
packages/shared/src/constants/permissions.ts
apps/api/src/modules/auth/decorators/roles.decorator.ts
apps/api/src/modules/auth/guards/roles.guard.ts
apps/api/src/modules/auth/guards/role-freshness.guard.ts
apps/api/src/common/interceptors/audit.interceptor.ts
apps/api/src/common/interceptors/audit.module.ts
apps/api/src/modules/team/team.service.ts
apps/api/src/modules/team/team.controller.ts
apps/api/src/modules/team/team.module.ts
apps/api/src/modules/approvals/approvals.service.ts
apps/api/src/modules/approvals/approvals.controller.ts
apps/api/src/modules/approvals/approvals.module.ts
apps/web/src/components/ui/avatar.tsx
apps/web/src/components/ui/avatar-stack.tsx
apps/web/src/components/dashboard/team-activity-feed.tsx
apps/web/src/components/team/invite-modal.tsx
apps/web/src/components/team/member-row.tsx
apps/web/src/components/audit/audit-event-row.tsx
apps/web/src/components/audit/audit-filters.tsx
apps/web/src/components/approvals/approval-modal.tsx
apps/web/src/components/approvals/approval-banner.tsx
apps/web/src/app/(dashboard)/audit-log/page.tsx
apps/web/src/hooks/use-permissions.ts
```

### Files Modified (19 files)
```
packages/db/src/schema/organizations.ts
packages/db/src/schema/rules.ts
packages/db/src/schema/index.ts
packages/shared/src/constants/limits.ts
packages/shared/src/types/rule.ts
packages/shared/src/index.ts
apps/api/src/app.module.ts
apps/api/src/modules/auth/auth.module.ts
apps/api/src/modules/billing/billing.controller.ts
apps/api/src/modules/rules/rules.controller.ts
apps/api/src/modules/rules/rules.service.ts
apps/web/src/app/(dashboard)/dashboard/page.tsx
apps/web/src/app/(dashboard)/rules/[id]/page.tsx
apps/web/src/app/(dashboard)/rules/page.tsx
apps/web/src/app/(dashboard)/settings/page.tsx
apps/web/src/app/globals.css
apps/web/src/components/dashboard/sidebar.tsx
apps/web/src/lib/api-client.ts
```

### Verification
- `pnpm --filter @tinyops/shared build` — clean
- `pnpm --filter @tinyops/db build` — clean (migrations 0009, 0010 generated)
- `pnpm --filter @tinyops/api exec tsc --noEmit` — clean (0 errors)
- `pnpm --filter @tinyops/web exec tsc --noEmit` — clean (0 errors)

### Post-Review Fixes Applied
- **BLOCKER**: Approval endpoints now org-scoped (approve/deny/retry/findById all filter by orgId)
- **BLOCKER**: CSV export sanitizes formula injection (`=+@-` prefixed with `'`)
- **BLOCKER**: Invite flow implemented — `/invite/[token]` page, email sending via Resend, auto-accept on signup via modified `findOrCreateOrgForUser`
- **WARNING**: Activity endpoint capped at 100/page with NaN guard
- **WARNING**: Re-invitation after revocation works (updates existing row)
- **WARNING**: InviteModal has Escape key handler
- **WARNING**: Rule list avatar shows generic `?` instead of UUID hex
- **NIT**: Unused `result` variable removed from invite modal
- **NIT**: `canManageMembers` wired from `usePermissions()` on dashboard
- **NIT**: aria-label on member action menu button

### New files from review fixes
- Created: `apps/web/src/app/invite/[token]/page.tsx` — invite accept page
- Created: `apps/web/src/app/invite/layout.tsx` — SessionProvider wrapper
- Modified: `apps/web/src/lib/auth.ts` — `findOrCreateOrgForUser` checks pending invitations first
- Modified: `apps/api/src/modules/team/team.service.ts` — email sending, resendInvitation method
- Modified: `apps/api/src/modules/team/team.controller.ts` — wired resendInvitation
- Modified: `apps/api/src/modules/approvals/approvals.service.ts` — all methods org-scoped
- Modified: `apps/api/src/modules/approvals/approvals.controller.ts` — passes orgId to service

### Commits
- (none — awaiting user instruction)
