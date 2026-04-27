## AI Context Summary

- **Purpose**: Implement team collaboration features — shared rules, role enforcement, audit logs, activity feed, approval flows, and team management
- **Use When**: Building any Phase 1-2 feature from issue #16, or planning future Phase 3 collaboration work
- **Key Components**: DB schema (audit_events, approvals, team_invitations), RolesGuard, RoleFreshnessGuard, AuditInterceptor, activity feed, audit log page, approval flow, team settings
- **Critical Dependencies**: Existing org_members (roles), JwtGuard (orgRole in JWT), OrgGuard (tenant isolation), policyOverrides (approval pattern), EmailProvider (Resend)
- **Common Patterns**: NestJS guards/interceptors, Drizzle ORM schema + migrations, Next.js App Router pages, Framer Motion animations, Sonner toasts
- **Related Files**: `packages/db/src/schema/`, `apps/api/src/modules/auth/guards/`, `apps/web/src/components/dashboard/`, `.context/issue-16-*.md`
- **Review History**: v4 — all findings from 2 iterations of senior, consumer, UX, and validation reviews resolved (0 blockers, 0 high, 0 medium, 0 low).

# Team Collaboration Implementation Plan

**Issue**: #16 — Team collaboration: shared rules, approval flows, audit logs
**Branch**: `feature/team-collaboration`

## Skills To Be Used

- **manage-tests**: Use when implementing test files across all phases

## Overview

TinyOps has the multi-tenant infrastructure (org_members with roles, orgRole in JWT, OrgGuard) but zero collaboration logic. This plan implements team collaboration in two phases: **Phase 1** builds the foundations (user attribution, role enforcement, audit log, activity feed, team management), and **Phase 2** adds governance (approval flows, audit log page with search/export, role-based edit permissions). Phase 3 (comments, @mentions, presence) is deferred to separate issues.

## Current State Analysis

### What Exists
- **`orgMembers` table** with `role` column (owner/admin/member) — `packages/db/src/schema/organizations.ts:19-29`
- **`orgRole` in JWT payload** — `apps/api/src/modules/auth/guards/jwt.guard.ts:10-14`
- **`OrgGuard`** enforces tenant isolation — `apps/api/src/modules/auth/guards/org.guard.ts:9-26`
- **`policyOverrides`** approval pattern (request/approve/deny with 4h expiry) — `apps/api/src/modules/policies/overrides.service.ts:8-135`
- **`OrgRole` type** defined — `packages/shared/src/types/user.ts:1`
- **`PLAN_LIMITS`** with Free/Pro/Team/Business tiers — `packages/shared/src/constants/limits.ts:1-6`
- **Settings > Team tab** is a placeholder with upgrade CTA — `apps/web/src/app/(dashboard)/settings/page.tsx:76-97`
- **`RecentActivity` component** shows only executions — `apps/web/src/components/dashboard/recent-activity.tsx:28-101`

### Key Gaps
1. **No user attribution on rules** — `rules` table has no `createdBy`/`updatedBy` (`packages/db/src/schema/rules.ts:15-58`)
2. **No role enforcement** — `OrgGuard` never checks `orgRole`, any member can delete any rule
3. **No audit log table** — no event tracking infrastructure
4. **No activity event system** — `RecentActivity` reads from executions, not team events
5. **No team member management** — no invite/remove/role-change endpoints
6. **No Avatar component** — inline initial-letter div in sidebar only

### Key Discoveries
- `freezeWindows` already has `createdBy` (`packages/db/src/schema/freeze-windows.ts:35`) — follow this pattern
- `policyOverrides` has the full approval flow (request/approve/deny) — generalize for rule approvals
- All 14 API modules use `@UseGuards(JwtGuard, OrgGuard)` — adding `RolesGuard` composes cleanly
- No NestJS interceptors exist yet — `GlobalExceptionFilter` is the only cross-cutting concern (`apps/api/src/main.ts:38`)
- API uses inline body typing, no DTO classes
- Frontend uses `apiClient` fetch wrapper with NextAuth session (`apps/web/src/lib/api-client.ts`)

## What We're NOT Doing (Deferred to Separate Issues)

- Comments on rules, @mentions, threaded discussions → **Issue #102**
- Presence indicators ("X is viewing this rule") → **Issue #103**
- Weekly digest email → **Issue #104**
- Approval keyboard shortcuts → **Issue #105**
- Audit log SIEM streaming / webhook integration → **Issue #106**
- Version history / rule diffing (beyond audit log metadata) → **Issue #107**
- In-app notification bell / notification center → **Issue #108**
- Batch team management (bulk role changes, bulk member removal) → Single operations only for v1
- Custom roles or per-resource permissions → Fixed 3-role model only
- Domain-based auto-join for orgs

## Security Design Principles

1. **Frontend permission gating is cosmetic only** — `usePermissions()` hides UI elements for convenience, but the API `@Roles()` guard is the actual security boundary. Never rely on frontend checks alone.
2. **Role freshness** — JWT tokens carry `orgRole` but can become stale after role changes. A `RoleFreshnessGuard` validates the role against the DB on every mutating request (see Phase 1.3b). It runs after `JwtGuard` in the guard chain, not as middleware.
3. **Tenant isolation** — `OrgGuard` ensures all requests are scoped to the user's org. This is the first line of defense.
4. **Audit immutability** — `audit_events` rows are write-once. `resourceName` is intentionally denormalized to preserve the name at the time of the event, even if the resource is later renamed or deleted.

## Implementation Approach

**Two-phase approach aligned with all three reviews:**

1. **Phase 1 — "Team Foundations"**: Schema migrations (createdBy/updatedBy on rules, audit_events table, approvals tables), RolesGuard, AuditInterceptor, team member management API + UI, activity feed on dashboard, avatar component. This unlocks the Team plan value proposition.

2. **Phase 2 — "Governance"**: Approval flows for production rule changes, audit log page (searchable, filterable, exportable), role-based edit permissions on the frontend, team activity gating by plan. This differentiates Business plan.

---

## Phase 1: Team Foundations

### Overview
Build the data model, role enforcement, audit infrastructure, team management, and activity feed. After this phase, teams can see shared rules with attribution, roles are enforced, all mutations are logged, and the dashboard shows team activity.

### Implementation

#### 1.1 Database Schema: User Attribution + Audit Events + Team Invitations

**File**: `packages/db/src/schema/organizations.ts`
**Changes**: Add unique constraint on `orgMembers(orgId, userId)` to prevent duplicate memberships

```typescript
import { uniqueIndex } from 'drizzle-orm/pg-core';

// Add to orgMembers table indexes:
(table) => [
  uniqueIndex('idx_org_members_org_user').on(table.orgId, table.userId),
]
```

> **[BLOCKER FIX]** Without this, concurrent invite requests can create duplicate memberships, breaking member counts and activity feed queries.

**File**: `packages/db/src/schema/rules.ts`
**Changes**: Add `createdBy` and `updatedBy` columns to rules table

```typescript
// Add after line 13 (import users)
import { users } from './users';

// Add these columns inside the rules table definition, after scheduleGuard (line 42):
createdBy: uuid('created_by').references(() => users.id),
updatedBy: uuid('updated_by').references(() => users.id),
```

**File**: `packages/db/src/schema/team-invitations.ts` *(new file)*
**Changes**: Create team invitations table for inviting users who may not have TinyOps accounts yet

> **[BLOCKER FIX]** The original plan only looked up existing users by email. Real teams need to invite people who haven't signed up yet.

```typescript
import { pgTable, uuid, varchar, timestamp, index, uniqueIndex } from 'drizzle-orm/pg-core';
import { organizations } from './organizations';
import { users } from './users';

export const teamInvitations = pgTable(
  'team_invitations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: uuid('org_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    email: varchar('email', { length: 255 }).notNull(),
    role: varchar('role', { length: 20 }).notNull().default('member'),
    invitedBy: uuid('invited_by')
      .references(() => users.id)
      .notNull(),
    token: varchar('token', { length: 64 }).notNull(),
    status: varchar('status', { length: 20 }).notNull().default('pending'),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    acceptedAt: timestamp('accepted_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow(),
  },
  (table) => [
    index('idx_team_invitations_org').on(table.orgId),
    uniqueIndex('idx_team_invitations_org_email').on(table.orgId, table.email),
    uniqueIndex('idx_team_invitations_token').on(table.token),
  ],
);
```

**Invitation flow:**
1. Admin enters email + role in invite modal
2. Service creates `teamInvitations` row with a crypto-random `token` and 7-day `expiresAt`
3. Email sent via existing `EmailProvider` (Resend) with link: `{FRONTEND_URL}/invite/{token}`
4. If invitee already has a TinyOps account: link adds them to org directly, redirects to dashboard
5. If invitee is new: link redirects to signup with pre-filled email, then auto-joins org on account creation
6. Expired/used tokens return a clear error page
7. `acceptInvitation` uses a DB transaction to atomically mark the token as accepted and insert the org member — prevents race conditions if the link is clicked twice or forwarded
8. The accept endpoint has a per-IP rate limit of 10 req/min (stricter than the global 1000 req/min) to prevent token brute-force
9. Token is preserved through the signup flow via URL query parameter (`/signup?invite={token}`)
10. Invitation link page sets `Referrer-Policy: no-referrer` meta tag to prevent token leaking via referrer headers to external resources
11. If invitee signs up with a different email than the invitation target, show an error: "This invitation was sent to sarah@example.com. Please sign in with that email to accept." Do not silently accept mismatched emails.
12. If invitee already belongs to a different org (JWT carries only one `orgId`), show: "You're currently in [OrgName]. Switch organizations to accept this invitation." Multi-org support is deferred, but the error must be clear.

**File**: `packages/db/src/schema/audit-events.ts` *(new file)*
**Changes**: Create audit events table

```typescript
import { pgTable, uuid, varchar, text, jsonb, timestamp, index } from 'drizzle-orm/pg-core';
import { users } from './users';
import { organizations } from './organizations';

export const auditEvents = pgTable(
  'audit_events',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: uuid('org_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    actorId: uuid('actor_id')
      .references(() => users.id)
      .notNull(),
    action: varchar('action', { length: 100 }).notNull(),
    resourceType: varchar('resource_type', { length: 30 }).notNull(),
    resourceId: uuid('resource_id'),
    resourceName: varchar('resource_name', { length: 255 }),
    metadata: jsonb('metadata'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow(),
  },
  (table) => [
    index('idx_audit_events_org').on(table.orgId),
    index('idx_audit_events_org_created').on(table.orgId, table.createdAt),
    index('idx_audit_events_actor').on(table.actorId),
    index('idx_audit_events_resource').on(table.resourceType, table.resourceId),
  ],
);
```

> **[NIT FIX]** `action` column widened from varchar(50) to varchar(100) for future-proofing (e.g., `integration.webhook_secret_rotated`).

**Event taxonomy** (Vercel-style dot notation stored in `action` column):
- `rule.created`, `rule.edited`, `rule.deleted`, `rule.toggled`, `rule.tested`, `rule.mode_changed`
- `policy.created`, `policy.edited`, `policy.deleted`, `policy.activated`, `policy.deactivated`
- `approval.requested`, `approval.approved`, `approval.denied`
- `team.member_invited`, `team.member_removed`, `team.member_role_changed`
- `integration.connected`, `integration.disconnected`
- `freeze.created`, `freeze.edited`, `freeze.deleted`

**`metadata` column** stores contextual diffs (addresses consumer review concern about audit without context):
```json
{
  "before": { "mode": "disabled" },
  "after": { "mode": "live" },
  "field": "mode"
}
```

**File**: `packages/db/src/schema/approvals.ts` *(new file)*
**Changes**: Create approval request tables (generalized from policyOverrides pattern)

```typescript
import { pgTable, uuid, varchar, text, jsonb, timestamp, index } from 'drizzle-orm/pg-core';
import { users } from './users';
import { organizations } from './organizations';
import { rules } from './rules';

export const approvals = pgTable(
  'approvals',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: uuid('org_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    ruleId: uuid('rule_id')
      .references(() => rules.id, { onDelete: 'cascade' })
      .notNull(),
    requestedBy: uuid('requested_by')
      .references(() => users.id)
      .notNull(),
    actionType: varchar('action_type', { length: 30 }).notNull(),
    status: varchar('status', { length: 20 }).notNull().default('pending'),
    notes: text('notes'),
    ruleSnapshot: jsonb('rule_snapshot'),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow(),
    resolvedAt: timestamp('resolved_at', { withTimezone: true }),
    resolvedBy: uuid('resolved_by').references(() => users.id),
    executedAt: timestamp('executed_at', { withTimezone: true }),
  },
  (table) => [
    index('idx_approvals_org').on(table.orgId),
    index('idx_approvals_org_status').on(table.orgId, table.status),
    index('idx_approvals_rule').on(table.ruleId),
  ],
);

// Status values: 'pending' | 'approved' | 'denied' | 'expired' | 'approved_execution_failed'

export const approvalResponses = pgTable(
  'approval_responses',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    approvalId: uuid('approval_id')
      .references(() => approvals.id, { onDelete: 'cascade' })
      .notNull(),
    responderId: uuid('responder_id')
      .references(() => users.id)
      .notNull(),
    decision: varchar('decision', { length: 20 }).notNull(),
    comment: text('comment'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow(),
  },
  (table) => [
    index('idx_approval_responses_approval').on(table.approvalId),
  ],
);
```

**File**: `packages/db/src/schema/index.ts`
**Changes**: Export new tables

```typescript
// Add to existing exports:
export { auditEvents } from './audit-events';
export { approvals, approvalResponses } from './approvals';
export { teamInvitations } from './team-invitations';
```

**Migration**: Run `pnpm --filter @tinyops/db db:generate` to create SQL migration, then `pnpm --filter @tinyops/db db:migrate` to apply.

#### 1.2 Shared Types: Audit Events + Team

**File**: `packages/shared/src/types/audit.ts` *(new file)*
**Changes**: Define shared audit event types

```typescript
export type AuditAction =
  | 'rule.created' | 'rule.edited' | 'rule.deleted' | 'rule.toggled' | 'rule.tested' | 'rule.mode_changed'
  | 'policy.created' | 'policy.edited' | 'policy.deleted' | 'policy.activated' | 'policy.deactivated'
  | 'approval.requested' | 'approval.approved' | 'approval.denied'
  | 'team.member_invited' | 'team.member_removed' | 'team.member_role_changed'
  | 'integration.connected' | 'integration.disconnected'
  | 'freeze.created' | 'freeze.edited' | 'freeze.deleted';

export interface AuditEvent {
  id: string;
  orgId: string;
  actorId: string;
  action: AuditAction;
  resourceType: string;
  resourceId: string | null;
  resourceName: string | null;
  metadata: Record<string, unknown> | null;
  createdAt: Date;
  actorName?: string;
  actorEmail?: string;
}
```

**File**: `packages/shared/src/types/team.ts` *(new file)*
**Changes**: Team member types

```typescript
import type { OrgRole } from './user';

export interface TeamMember {
  id: string;
  userId: string;
  orgId: string;
  role: OrgRole;
  name: string;
  email: string;
  avatarUrl?: string;
  createdAt: Date;
}

export interface TeamInvite {
  email: string;
  role: OrgRole;
}
```

**File**: `packages/shared/src/constants/limits.ts`
**Changes**: Add team member limits

```typescript
// Update PLAN_LIMITS to include maxTeamMembers:
free:     { ..., maxTeamMembers: 1 },
pro:      { ..., maxTeamMembers: 3 },
team:     { ..., maxTeamMembers: -1 },
business: { ..., maxTeamMembers: -1 },
```

**File**: `packages/shared/src/constants/permissions.ts` *(new file)*
**Changes**: Define role permission matrix

```typescript
import type { OrgRole } from '../types/user';

export const ROLE_PERMISSIONS: Record<OrgRole, {
  canCreateRules: boolean;
  canEditOwnRules: boolean;
  canEditAllRules: boolean;
  canDeleteRules: boolean;
  canToggleRules: boolean;
  canManageMembers: boolean;
  canApprove: boolean;
  canViewAuditLog: boolean;
  canExportAuditLog: boolean;
  canManageBilling: boolean;
}> = {
  owner: {
    canCreateRules: true,
    canEditOwnRules: true,
    canEditAllRules: true,
    canDeleteRules: true,
    canToggleRules: true,
    canManageMembers: true,
    canApprove: true,
    canViewAuditLog: true,
    canExportAuditLog: true,
    canManageBilling: true,
  },
  admin: {
    canCreateRules: true,
    canEditOwnRules: true,
    canEditAllRules: true,
    canDeleteRules: true,
    canToggleRules: true,
    canManageMembers: true,
    canApprove: true,
    canViewAuditLog: true,
    canExportAuditLog: true,
    canManageBilling: false,
  },
  member: {
    canCreateRules: true,
    canEditOwnRules: true,
    canEditAllRules: false,
    canDeleteRules: false,
    canToggleRules: false,
    canManageMembers: false,
    canApprove: false,
    canViewAuditLog: true,
    canExportAuditLog: false,
    canManageBilling: false,
  },
};
```

> **Design note**: `ROLE_PERMISSIONS` is the single source of truth for **frontend** permission gating (`usePermissions()` hook). The **backend** uses `@Roles()` decorators on each endpoint as the authoritative security boundary. These two systems are intentionally decoupled — the backend decorators are explicit per-endpoint, while the frontend matrix provides a convenient lookup. If a permission changes, update both the `@Roles()` decorator on the endpoint AND the `ROLE_PERMISSIONS` matrix.

#### 1.3 API: Roles Guard + Roles Decorator + Role Freshness Guard

> **[BLOCKER FIX]** The JWT carries `orgRole` with a 24h expiry (`apps/web/src/lib/auth.ts:179-183`). After a role change, the affected user's JWT is stale. The `RoleFreshnessGuard` solves this by checking the DB on mutating requests.

**File**: `apps/api/src/modules/auth/decorators/roles.decorator.ts` *(new file)*
**Changes**: Create `@Roles()` decorator

```typescript
import { SetMetadata } from '@nestjs/common';
import type { OrgRole } from '@tinyops/shared';

export const ROLES_KEY = 'roles';
export const Roles = (...roles: OrgRole[]) => SetMetadata(ROLES_KEY, roles);
```

**File**: `apps/api/src/modules/auth/guards/roles.guard.ts` *(new file)*
**Changes**: Create RolesGuard that reads @Roles metadata and checks orgRole from JWT

```typescript
import { Injectable, CanActivate, ExecutionContext, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { OrgRole } from '@tinyops/shared';
import { ROLES_KEY } from '../decorators/roles.decorator';
import type { AuthenticatedRequest } from './jwt.guard';

@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const requiredRoles = this.reflector.getAllAndOverride<OrgRole[]>(ROLES_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!requiredRoles || requiredRoles.length === 0) return true;

    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const userRole = request.user?.orgRole as OrgRole;

    if (!requiredRoles.includes(userRole)) {
      throw new ForbiddenException('Insufficient permissions for this action');
    }
    return true;
  }
}
```

**File**: `apps/api/src/modules/auth/auth.module.ts`
**Changes**: Export RolesGuard

```typescript
// Add to providers and exports:
providers: [JwtGuard, OrgGuard, RolesGuard],
exports: [JwtGuard, OrgGuard, RolesGuard],
```

#### 1.3b API: Role Freshness Guard

> **NestJS lifecycle note**: Middleware runs *before* guards. Since `JwtGuard` populates `req.user`, a middleware cannot access `req.user.orgId`. Therefore, role freshness must be implemented as a **guard** that runs *after* `JwtGuard` in the guard chain, not as middleware.

**File**: `apps/api/src/modules/auth/guards/role-freshness.guard.ts` *(new file)*
**Changes**: Guard that runs after `JwtGuard`, verifies the user's `orgRole` from JWT against the DB on mutating requests, and overwrites if stale.

```typescript
import { Injectable, CanActivate, ExecutionContext } from '@nestjs/common';
import { getDb, orgMembers } from '@tinyops/db';
import { and, eq } from 'drizzle-orm';
import type { AuthenticatedRequest } from './jwt.guard';

@Injectable()
export class RoleFreshnessGuard implements CanActivate {
  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();

    // Skip for read-only requests — role freshness only matters for mutations
    if (['GET', 'HEAD', 'OPTIONS'].includes(request.method)) return true;

    const user = request.user;
    if (!user?.orgId || !user?.userId) return true; // JwtGuard/OrgGuard will handle

    const db = getDb();
    const [member] = await db
      .select({ role: orgMembers.role })
      .from(orgMembers)
      .where(and(eq(orgMembers.orgId, user.orgId), eq(orgMembers.userId, user.userId)))
      .limit(1);

    if (!member) return true; // OrgGuard will reject if not a member
    user.orgRole = member.role; // overwrite JWT role with fresh DB role
    return true;
  }
}
```

**File**: `apps/api/src/modules/auth/auth.module.ts`
**Changes**: Add `RoleFreshnessGuard` to providers and exports

```typescript
providers: [JwtGuard, OrgGuard, RolesGuard, RoleFreshnessGuard],
exports: [JwtGuard, OrgGuard, RolesGuard, RoleFreshnessGuard],
```

**Guard chain on all mutation controllers**: `@UseGuards(JwtGuard, RoleFreshnessGuard, OrgGuard, RolesGuard)`

The execution order is:
1. `JwtGuard` — decodes JWT, populates `req.user` with `userId`, `orgId`, `orgRole`
2. `RoleFreshnessGuard` — on mutations only, checks DB for current role, overwrites `req.user.orgRole` if stale
3. `OrgGuard` — verifies org-level tenant isolation
4. `RolesGuard` — checks `@Roles()` decorator against the now-fresh `orgRole`

> This adds one indexed DB query per mutating request. Acceptable overhead since mutations are low-frequency (compared to reads) and the query hits the `uniqueIndex('idx_org_members_org_user')`. GET requests skip the DB check entirely.

#### 1.4 API: Audit Interceptor

**File**: `apps/api/src/common/interceptors/audit.interceptor.ts` *(new file)*
**Changes**: Global interceptor that auto-logs mutations to audit_events

```typescript
import { Injectable, NestInterceptor, ExecutionContext, CallHandler } from '@nestjs/common';
import { Observable, tap } from 'rxjs';
import { getDb, auditEvents } from '@tinyops/db';
import type { AuthenticatedRequest } from '../../modules/auth/guards/jwt.guard';

interface AuditMeta {
  action: string;
  resourceType: string;
  getResourceId?: (body: unknown, result: unknown) => string | null;
  getResourceName?: (body: unknown, result: unknown) => string | null;
  getMetadata?: (body: unknown, result: unknown) => Record<string, unknown> | null;
}

export const AUDIT_META_KEY = 'audit_meta';

export function Audit(meta: AuditMeta): MethodDecorator {
  return (target, propertyKey, descriptor) => {
    Reflect.defineMetadata(AUDIT_META_KEY, meta, descriptor.value!);
    return descriptor;
  };
}

@Injectable()
export class AuditInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const handler = context.getHandler();
    const meta: AuditMeta | undefined = Reflect.getMetadata(AUDIT_META_KEY, handler);
    if (!meta) return next.handle();

    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const user = request.user;
    if (!user?.orgId) return next.handle();

    return next.handle().pipe(
      tap(async (result) => {
        try {
          const db = getDb();
          await db.insert(auditEvents).values({
            orgId: user.orgId,
            actorId: user.userId,
            action: meta.action,
            resourceType: meta.resourceType,
            resourceId: meta.getResourceId?.(request.body, result) ?? (result as { id?: string })?.id ?? null,
            resourceName: meta.getResourceName?.(request.body, result) ?? (result as { name?: string })?.name ?? null,
            metadata: meta.getMetadata?.(request.body, result) ?? null,
          });
        } catch {
          // Audit logging is best-effort — never block the response
        }
      }),
    );
  }
}
```

**File**: `apps/api/src/common/interceptors/audit.module.ts` *(new file)*
**Changes**: Register AuditInterceptor via DI container (not `new` in main.ts)

```typescript
import { Module } from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { AuditInterceptor } from './audit.interceptor';

@Module({
  providers: [{ provide: APP_INTERCEPTOR, useClass: AuditInterceptor }],
})
export class AuditModule {}
```

> **[WARNING FIX]** Register via `APP_INTERCEPTOR` token instead of `new AuditInterceptor()` in main.ts. This lets the interceptor participate in NestJS DI, enabling future injection of services (logger, notification service).

**File**: `apps/api/src/app.module.ts`
**Changes**: Import `AuditModule`

The interceptor's `catch {}` block should log failures for observability:
```typescript
} catch (error) {
  // Best-effort: log warning but never block the response
  console.warn('Audit write failed:', (error as Error).message);
}
```

#### 1.5 API: Annotate Existing Controllers with @Audit and @Roles

**File**: `apps/api/src/modules/rules/rules.controller.ts`
**Changes**: Add `@Audit()` decorator to all mutation endpoints, `@Roles()` to write endpoints, pass `userId` to create/update

Key changes:
- `POST /api/rules` (create): Add `@Audit({ action: 'rule.created', resourceType: 'rule' })`. Pass `req.user.userId` to service for `createdBy`.
- `PUT /api/rules/:id` (update): Add `@Audit({ action: 'rule.edited', resourceType: 'rule' })`. Pass `req.user.userId` for `updatedBy`. Add metadata with before/after diff.
- `DELETE /api/rules/:id`: Add `@Roles('owner', 'admin')` and `@Audit({ action: 'rule.deleted', resourceType: 'rule' })`.
- `POST /api/rules/:id/toggle`: Add `@Audit({ action: 'rule.toggled', resourceType: 'rule' })`.
- `POST /api/rules/:id/state`: Add `@Audit({ action: 'rule.mode_changed', resourceType: 'rule' })` with metadata for old/new mode.
- `POST /api/rules/:id/rotate-secret`: Add `@Roles('owner', 'admin')` — members should not rotate webhook secrets.
- `POST /api/rules/:id/hmac`: Add `@Roles('owner', 'admin')` — members should not manage HMAC signing.

> **[WARNING FIX]** Also apply `@Roles('owner', 'admin')` to billing endpoints (`billing.controller.ts`) and any other sensitive mutation endpoints.

**File**: `apps/api/src/modules/rules/rules.service.ts`
**Changes**: Accept `userId` param in `create()` and `update()`, set `createdBy`/`updatedBy`

```typescript
// create() — userId is REQUIRED for new code paths (nullable in DB only for migration backcompat):
async create(orgId: string, yamlSource: string, orgPlan: PlanType, userId: string) {
  // ... existing logic ...
  .values({
    ...existingValues,
    createdBy: userId,
  })
}

// update() — userId is REQUIRED:
async update(id: string, orgId: string, yamlSource: string, orgPlan: PlanType, userId: string) {
  // ... existing logic ...
  .set({
    ...existingFields,
    updatedBy: userId,
  })
}
```

**For delete operations**: The `@Audit` decorator's `getMetadata` callback should pre-fetch the resource name before deletion, since the response body for DELETE is typically empty:

```typescript
@Audit({
  action: 'rule.deleted',
  resourceType: 'rule',
  getResourceId: (_body, _result) => null, // resource is gone
  getResourceName: (_body, _result) => null, // fetched from request context instead
  getMetadata: (body, result) => ({ deletedRule: (result as any)?.name ?? 'unknown' }),
})
```

> **[NIT FIX]** The service `delete()` method should `return existing` (the rule object) before deleting, so the interceptor can capture the resource name in metadata.

Apply same `@Audit` + `@Roles` pattern to `policies.controller.ts`, `integrations.controller.ts`, `billing.controller.ts`, and other mutation controllers.

#### 1.6 API: Team Management Module

**File**: `apps/api/src/modules/team/team.module.ts` *(new file)*
**File**: `apps/api/src/modules/team/team.controller.ts` *(new file)*
**File**: `apps/api/src/modules/team/team.service.ts` *(new file)*

**Endpoints:**

| Method | Path | Guard | Description |
|--------|------|-------|-------------|
| GET | `/api/team/members` | JwtGuard, OrgGuard | List all org members with user details |
| POST | `/api/team/invitations` | JwtGuard, OrgGuard, `@Roles('owner', 'admin')` | Send invitation (email + role) |
| GET | `/api/team/invitations` | JwtGuard, OrgGuard, `@Roles('owner', 'admin')` | List invitations (filterable by `status`, default 'pending', paginated) |
| POST | `/api/team/invitations/:id/resend` | JwtGuard, OrgGuard, `@Roles('owner', 'admin')` | Resend invitation email |
| DELETE | `/api/team/invitations/:id` | JwtGuard, OrgGuard, `@Roles('owner', 'admin')` | Revoke invitation |
| POST | `/api/team/invitations/accept` | JwtGuard | Accept invitation (by token) |
| PATCH | `/api/team/members/:id/role` | JwtGuard, OrgGuard, `@Roles('owner', 'admin')` | Change member role |
| DELETE | `/api/team/members/:id` | JwtGuard, OrgGuard, `@Roles('owner', 'admin')` | Remove member |
| POST | `/api/team/transfer-ownership` | JwtGuard, OrgGuard, `@Roles('owner')` | Transfer org ownership to another admin |

**Service logic:**
- `listMembers(orgId)` — Join `orgMembers` with `users` table, return `TeamMember[]`
- `sendInvitation(orgId, email, role, invitedBy)` — Create `teamInvitations` row with crypto-random token and 7-day expiry. Send email via `EmailProvider` (Resend). Enforce `maxTeamMembers` plan limit (count current members + pending invites). If user already exists in TinyOps, auto-add to org and mark invitation as accepted. Rate limit: max 10 invitations per org per hour.
- `acceptInvitation(token, userId)` — Validate token, check not expired/used. Insert into `orgMembers` with invited role. Mark invitation as accepted. Audit log `team.member_invited`.
- `changeRole(orgId, memberId, newRole, actorId, actorRole)` — Prevent demoting owner. Only owner can assign `admin` role. Audit log `team.member_role_changed` with before/after role in metadata.
- `removeMember(orgId, memberId, actorId)` — Prevent removing self or owner. Prevent removing the last admin (must have at least one admin/owner). Audit log `team.member_removed`.
- `transferOwnership(orgId, newOwnerId, currentOwnerId)` — Update `organizations.ownerId`, update `orgMembers.role` for both users atomically. Audit log.

**File**: `apps/api/src/app.module.ts`
**Changes**: Add `TeamModule` to imports

#### 1.7 API: Activity Feed Endpoint

**File**: `apps/api/src/modules/team/team.controller.ts`
**Changes**: Add activity feed endpoint

| Method | Path | Guard | Description |
|--------|------|-------|-------------|
| GET | `/api/team/activity` | JwtGuard, OrgGuard | Recent audit events (paginated), joined with users for actor info |

**Query params:** `page`, `pageSize` (default 20)

**Service logic:**
- `getActivity(orgId, page, pageSize)` — Select from `auditEvents` joined with `users` (for actorName, actorEmail), ordered by `createdAt` desc. Return `AuditEvent[]` with actor info.

#### 1.8 Frontend: Avatar Component

**File**: `apps/web/src/components/ui/avatar.tsx` *(new file)*
**Changes**: Reusable avatar component with sizes, initials fallback

```typescript
// Props: name, email, avatarUrl?, size ('xs' | 'sm' | 'md' | 'lg'), className?
// Sizes: xs=20px, sm=24px, md=32px, lg=40px
// Fallback: First initial from name, bg-accent/20 text-accent
// If avatarUrl: <img> with rounded-full
// When used inside interactive elements (team settings action triggers, clickable rule attribution):
//   add focus-visible:ring-2 focus-visible:ring-accent/50 to match existing button pattern
```

**File**: `apps/web/src/components/ui/avatar-stack.tsx` *(new file)*
**Changes**: Overlapping avatar group for showing multiple team members

#### 1.9 Frontend: Team Activity Feed on Dashboard

**File**: `apps/web/src/components/dashboard/team-activity-feed.tsx` *(new file)*
**Changes**: Replace `RecentActivity` with team-aware activity feed

**Design (Linear-inspired):**
- Each row: Avatar (28px) + actor name (font-medium) + action verb (content-secondary) + target (accent hover) + relative timestamp (right-aligned)
- Color-coded action dots: Green (created/approved), Blue (edited/toggled), Red (deleted/denied), Amber (pending)
- Hover: `bg-surface-secondary/30` with `transition-colors duration-150`
- New events animate with `initial={{ opacity: 0, height: 0 }}` → `animate={{ opacity: 1, height: 'auto' }}` (top-insertion pattern)
- Stagger animation: use existing `StaggerList`/`StaggerItem` components from `components/ui/motion.tsx` (0.06s delay per item, matching the established pattern)
- **Inline approval actions** for admin/owner users: When event is `approval.requested`, show ghost `[Approve]` and danger `[Deny]` buttons inline in the row
- **Default filter**: Show "important" events only (created, deleted, approval events, member changes). Toggle to "Show all activity" for routine toggles/tests.
- Polling every 30s with `since` parameter (last event timestamp) to fetch only new events. On new events arriving, briefly show "New activity" count badge that auto-scrolls on click.
- **Loading state**: Skeleton rows matching the avatar + text bar + timestamp layout (3 skeleton rows)
- **Error state**: "Unable to load activity. [Retry]" with subtle danger styling
- **Empty state**: For admin/owner: Users icon + "Your team's activity will appear here" + "Invite Team Members" button (opens invite modal directly). For members without invite permission: "Your team's activity will appear here once your team starts collaborating" (no action button).
- **Accessibility**: Wrap feed in `aria-live="polite"` container. "New activity" badge text is announced to screen readers.

**File**: `apps/web/src/app/(dashboard)/dashboard/page.tsx`
**Changes**: Import `TeamActivityFeed` to replace or augment `RecentActivity`. Show `TeamActivityFeed` for Team/Business plans, keep `RecentActivity` for solo users.

**File**: `apps/web/src/lib/api-client.ts`
**Changes**: Add methods:
- `getTeamMembers()` → `GET /api/team/members`
- `getTeamActivity(params?: { since?, pageSize? })` → `GET /api/team/activity`
- `sendInvitation(email, role)` → `POST /api/team/invitations`
- `getInvitations()` → `GET /api/team/invitations`
- `resendInvitation(id)` → `POST /api/team/invitations/:id/resend`
- `revokeInvitation(id)` → `DELETE /api/team/invitations/:id`
- `acceptInvitation(token)` → `POST /api/team/invitations/accept`
- `changeMemberRole(memberId, role)` → `PATCH /api/team/members/:id/role`
- `removeMember(memberId)` → `DELETE /api/team/members/:id`
- `transferOwnership(newOwnerId)` → `POST /api/team/transfer-ownership`

#### 1.10 Frontend: Team Settings Redesign

**File**: `apps/web/src/app/(dashboard)/settings/page.tsx`
**Changes**: Redesign the Team tab (lines 76-97)

**Layout:**
- **Members list**: Each row shows avatar + name + email + role badge + action menu (change role, remove). Loading state: skeleton rows while fetching.
- **Invite button**: Opens modal with email input + role radio buttons (Admin/Member with inline capability descriptions per role)
- **Pending invitations section**: Email + role + "Sent X ago" + Resend button + Revoke button
- **Ownership transfer**: Owner sees "Transfer Ownership" in the action menu of admin members
- **Plan gating**: Solo plan users see current member + upgrade CTA. Team/Business users see full management UI.
- **Post-upgrade empty state**: For Team/Business orgs with only 1 member (the owner), show a prominent onboarding card: "Your team plan is active! Invite your first teammate to start collaborating." with a large "Invite Team Member" button. This replaces the generic members list when the org has no invitees yet.
- **Confirmation dialogs**:
  - Role change: "Change Sarah's role to Member? She will no longer be able to: approve requests, delete rules, manage team members." with Cancel/Confirm
  - Member removal: "Remove Sarah from the team? She will lose access to all rules and configurations." with Cancel/Remove (danger variant)
  - Ownership transfer: "Transfer ownership to Sarah? You will become an admin." with Cancel/Transfer
- **Toast notifications**: "Invitation sent to sarah@example.com", "Sarah is now a Member", "Member removed"

**File**: `apps/web/src/components/team/invite-modal.tsx` *(new file)*
**Changes**: Modal for inviting team members. Uses Framer Motion spring animation matching existing delete confirmation modals (`initial={{ scale: 0.95, opacity: 0 }}`).
- Email input with inline validation ("Invalid email address", "This person is already a member")
- Role radio buttons with inline capability descriptions:
  - Admin: "Create, edit, delete rules. Approve changes. Manage team members."
  - Member: "View all rules. Create own rules. Request approvals."
- Success state: toast + modal closes
- Error state: inline error message

**File**: `apps/web/src/components/team/member-row.tsx` *(new file)*
**Changes**: Member list row with role badge and action dropdown

#### 1.11 Frontend: Rule Attribution

**File**: `apps/web/src/app/(dashboard)/rules/page.tsx`
**Changes**: Show creator avatar (16px) next to each rule name in the table. The API response now includes `createdBy` — join with team members to show name.

**File**: `apps/web/src/app/(dashboard)/rules/[id]/page.tsx`
**Changes**: Show "Created by [avatar] [name]" and "Last edited by [avatar] [name]" in the rule detail header area.

#### 1.12 Frontend: Sidebar — Audit Log Nav Item

**File**: `apps/web/src/components/dashboard/sidebar.tsx`
**Changes**: Add "Audit Log" to the Tools section

```typescript
// Add to Tools section items (after Activity, line 63):
{ label: 'Audit Log', href: '/audit-log', icon: History },
```

Import `History` from lucide-react.

### Tests (write alongside implementation — TDD)

#### Unit Tests
- **RolesGuard**: Test allows matching roles, blocks non-matching, passes when no @Roles set
- **RoleFreshnessGuard**: Test skips GET requests, overwrites stale role on POST, handles missing member gracefully
- **AuditInterceptor**: Test writes audit event on success, skips on no @Audit meta, logs warning on failure (not silent)
- **TeamService**: Test `sendInvitation` (plan limit enforcement, duplicate email rejection, token generation), `acceptInvitation` (expired token, already-used token), `changeRole` (prevents owner demotion, prevents removing last admin), `removeMember` (prevents self-removal, prevents removing owner), `transferOwnership`
- **Permissions**: Test `ROLE_PERMISSIONS` matrix correctness
- **Unique constraint**: Test that duplicate `orgMembers(orgId, userId)` insertion throws

#### Integration Tests
- **Invitation flow**: Send invite → verify in pending list → accept with token → verify in members list → verify invitation marked accepted
- **Invitation edge cases**: Expired token → 410 error. Already-used token → 409. Non-existent token → 404.
- **Audit trail**: Create rule → verify audit event written → check metadata has correct structure
- **Role enforcement**: Member tries to delete rule → 403. Admin deletes → 200.
- **Role freshness**: Change member role to admin → member's next POST uses new role without re-login

### Success Criteria

#### Automated Verification
- [ ] `pnpm --filter @tinyops/db db:generate` creates migration SQL without errors
- [ ] `pnpm --filter @tinyops/db db:migrate` applies migration successfully
- [ ] All existing tests continue to pass
- [ ] New unit tests for RolesGuard, AuditInterceptor, TeamService pass
- [ ] TypeScript compilation passes across all packages
- [ ] Linting passes

#### Manual Verification
- [ ] Creating a rule records `createdBy` in the database
- [ ] Editing a rule records `updatedBy` in the database
- [ ] Any mutation (create/edit/delete/toggle rule) creates an `audit_events` row with correct action + metadata
- [ ] Delete audit events capture the deleted resource name in metadata
- [ ] `GET /api/team/members` returns members with user details
- [ ] Invitation flow works end-to-end: send invite → email arrives → click link → user joins org
- [ ] Invitation for non-existing user: email arrives with signup link → signup → auto-join
- [ ] Plan limits enforced on invitations (count current members + pending invites)
- [ ] Duplicate invitation for same email returns clear error
- [ ] Member role cannot delete rules (403), admin can
- [ ] After role change (admin→member), affected user's next POST is blocked by RolesGuard (no re-login needed)
- [ ] Dashboard shows team activity feed for Team/Business plans
- [ ] Activity feed shows correct avatars, action verbs, timestamps, inline approval buttons for admins
- [ ] Activity feed has loading skeleton, error state with retry, and empty state with invite CTA
- [ ] Settings > Team shows real member list with role management
- [ ] Invite modal validates email, shows success/error toast
- [ ] Role change and member removal show confirmation dialogs
- [ ] Rules list shows creator avatar next to rule names
- [ ] Sidebar shows "Audit Log" nav item

---

## Phase 2: Governance

### Overview
Build approval flows for production rule changes, a full audit log page with search/filter/export, and frontend role-based permission gating. This phase differentiates the Business plan.

### Implementation

#### 2.1 API: Approvals Module

**File**: `apps/api/src/modules/approvals/approvals.module.ts` *(new file)*
**File**: `apps/api/src/modules/approvals/approvals.controller.ts` *(new file)*
**File**: `apps/api/src/modules/approvals/approvals.service.ts` *(new file)*

**Endpoints:**

| Method | Path | Guard | Description |
|--------|------|-------|-------------|
| POST | `/api/approvals` | JwtGuard, OrgGuard | Request approval (ruleId, actionType, notes) |
| GET | `/api/approvals` | JwtGuard, OrgGuard | List approvals (filterable by status) |
| GET | `/api/approvals/:id` | JwtGuard, OrgGuard | Get approval details with responses |
| POST | `/api/approvals/:id/approve` | JwtGuard, OrgGuard, `@Roles('owner', 'admin')` | Approve request |
| POST | `/api/approvals/:id/deny` | JwtGuard, OrgGuard, `@Roles('owner', 'admin')` | Deny request |

**Service logic (modeled after `overrides.service.ts`):**
- `requestApproval(orgId, ruleId, requestedBy, actionType, notes)` — Create approval with status='pending', `expiresAt` = now + 72h, `ruleSnapshot` = current rule state (for race detection). Write `approval.requested` audit event. **Send email notification** to all eligible approvers via `EmailProvider` (Resend) with context: rule name, action requested, requester name, and one-click approve/deny links (token-authenticated).
- `approve(approvalId, responderId, comment)` — Prevent self-approval. Check not expired. Create `approvalResponse`. Compare current rule state against `ruleSnapshot` — if rule was edited since request, warn approver ("Rule was modified since this request was created") but allow approval. If all required approvers have approved, auto-execute the gated action. **Idempotency**: check `executedAt IS NOT NULL` before executing — if already executed (e.g., retry after partial failure), skip execution. On execution failure, set status to `approved_execution_failed` and leave `executedAt` = null. On success, set `executedAt` = now. Set `resolvedBy` and `resolvedAt`. Write `approval.approved` audit event.
- `deny(approvalId, responderId, comment)` — Create `approvalResponse`, set status='denied', `resolvedBy`, `resolvedAt`. Write `approval.denied` audit event. **Send email to requester** with denial reason.

> **Note**: Email the requester on **both** approval and denial (not just denial). "Rule [name] has been approved and enabled" is valuable news that shouldn't require polling to discover.
- `expirePendingApprovals()` — CRON job (BullMQ scheduled, every hour): find approvals where `expiresAt < now()` and status='pending', set status='expired'. Notify requester.
- `retryExecution(approvalId, actorId)` — For `approved_execution_failed` status: retry the gated action. Admin-only.
- `listByOrg(orgId, status?)` — Paginated list filtered by status.
- `getPendingCount(orgId)` — Count pending approvals (for sidebar badge). Cache in Redis with 30s TTL.

**actionType values:** `enable_production_rule`, `delete_rule_with_history`, `edit_active_policy`, `edit_others_rule`

> **[BLOCKER FIX]** Email notifications solve the "approval requests rot in a queue nobody checks" problem. The `EmailProvider` handles delivery. **Important**: Approval and invitation emails use the server-level `EMAIL_API_KEY` env var directly (which the provider already falls back to in `executeAction`), NOT the per-org integration credentials. This ensures emails work even if an org hasn't "connected" the email integration.

> **[WARNING FIX]** `expiresAt` (72h default), `ruleSnapshot` (race detection), `resolvedBy`, `executedAt`, and `approved_execution_failed` status address approval expiry, race conditions, and execution failure recovery.

**File**: `apps/api/src/app.module.ts`
**Changes**: Add `ApprovalsModule`

#### 2.2 API: Audit Log Endpoints (Search + Export)

**File**: `apps/api/src/modules/team/team.controller.ts`
**Changes**: Add audit log search and export endpoints

| Method | Path | Guard | Description |
|--------|------|-------|-------------|
| GET | `/api/audit-log` | JwtGuard, OrgGuard | Paginated, filterable audit events |
| GET | `/api/audit-log/export` | JwtGuard, OrgGuard, `@Roles('owner', 'admin')` | CSV download |

**Query params for `/api/audit-log`:**
- `page`, `pageSize` (pagination)
- `action` (filter by action type, e.g., `rule.created`)
- `actorId` (filter by team member)
- `resourceType` (filter by resource: rule, policy, team, etc.)
- `from`, `to` (date range)
- `search` (full-text search on resourceName)

**Export**: Stream audit events as CSV with columns: timestamp, actor, action, resource, details.

#### 2.3 API: Approval Gating on Rule Mode Changes

**File**: `apps/api/src/modules/rules/rules.controller.ts`
**Changes**: When a member (non-admin) tries to enable a rule on a production repo, redirect to approval flow instead of directly enabling.

Logic in `POST /api/rules/:id/state`:
1. Check if org is on Team/Business plan AND has approval settings enabled
2. Check if the action requires approval (e.g., enabling a rule)
3. If user is admin/owner: proceed directly
4. If user is member: create approval request, return `{ pending: true, approvalId }`

#### 2.4 API: Org Approval Settings

**File**: `packages/db/src/schema/organizations.ts`
**Changes**: Add `approvalSettings` jsonb column to organizations table

```typescript
approvalSettings: jsonb('approval_settings'),
```

Structure:
```json
{
  "requireApprovalFor": ["enable_production_rule", "delete_rule_with_history"],
  "requiredApprovers": "any_admin"
}
```

#### 2.5 Frontend: Audit Log Page

**File**: `apps/web/src/app/(dashboard)/audit-log/page.tsx` *(new file)*
**Changes**: Full audit log page (Vercel-inspired)

**Layout:**
- Header: "Audit Log" + "Track all actions across your organization" + Export button. Export button uses `usePermissions()`: visible to all roles, but for members shows tooltip "Only admins can export" and is disabled.
- Retention notice below header, per plan: Free/Pro: "Events retained for 30 days", Team: "Events retained for 90 days", Business: "Unlimited event retention"
- Filter bar: Action type dropdown, Member dropdown, Resource type dropdown, Date range selector
- **Date range selector**: Use preset dropdown with options: "Last 7 days", "Last 30 days", "Last 90 days", "Custom range". Custom range shows two date inputs (from/to) using native `<input type="date">` for simplicity — avoid adding a calendar library for v1.
- Search input for resource name
- Event list with date grouping headers (TODAY, YESTERDAY, etc.) using uppercase tracking-wider text-2xs styling
- Each row: color-coded dot + actor name + action (dot notation) + resource name + timestamp
- **Expandable rows**: Click chevron icon on right (rotates 90° on expand via `rotate(90deg)` transition). Content slides in with `AnimatePresence` + `motion.div initial={{ height: 0, opacity: 0 }}`. Shows full metadata/diff: before/after JSON with `bg-success/10 text-success` for additions and `bg-danger/10 text-danger` for removals (mapped to design tokens). **Keyboard**: Expand trigger is a `<button aria-expanded="false/true" aria-controls="details-{id}">` element. Expanded content container has `id="details-{id}"`. Enter/Space toggles expand. Focus is visible via existing `focus-visible:ring-2 focus-visible:ring-accent/50` pattern.
- "Load more" button (explicit user-triggered pagination, not auto-scroll). More accessible and avoids scroll hijacking. Stagger animation: use existing `StaggerList`/`StaggerItem` (0.06s delay per row).
- **Loading state**: Skeleton rows (dot + text bars + timestamp) × 8, matching the row structure
- **Error state**: "Unable to load audit log. [Retry]" centered in content area
- **Empty state**: History icon + "No activity recorded yet. Events will appear here as your team works."
- URL state: Persist filters in URL query params. Page reads filters from URL on mount and applies them (enables shareable/bookmarkable filter links).
- All filter dropdowns use proper `role="listbox"` with arrow key navigation for accessibility.

**Color-coded action dots:**
- Green (`bg-success`): created, approved, activated, connected
- Blue (`bg-accent`): edited, toggled, triggered, mode_changed
- Red (`bg-danger`): deleted, denied, deactivated, disconnected
- Amber (`bg-warning`): requested, pending

**File**: `apps/web/src/components/audit/audit-event-row.tsx` *(new file)*
**File**: `apps/web/src/components/audit/audit-filters.tsx` *(new file)*
**File**: `apps/web/src/components/audit/audit-diff-view.tsx` *(new file)*

**File**: `apps/web/src/lib/api-client.ts`
**Changes**: Add methods:
- `getAuditLog(filters)` → `GET /api/audit-log`
- `exportAuditLog(filters)` → `GET /api/audit-log/export`
- `getApprovals(status?)` → `GET /api/approvals`
- `requestApproval(ruleId, actionType, notes)` → `POST /api/approvals`
- `approveRequest(id, comment?)` → `POST /api/approvals/:id/approve`
- `denyRequest(id, comment?)` → `POST /api/approvals/:id/deny`
- `getPendingApprovalCount()` → `GET /api/approvals?status=pending` (count)

#### 2.6 Frontend: Approval Flow UI

**File**: `apps/web/src/components/approvals/approval-modal.tsx` *(new file)*
**Changes**: Modal shown when a member tries to enable a production rule that requires approval

**Animation**: Framer Motion spring matching existing modals: `initial={{ scale: 0.95, opacity: 0 }}`, `animate={{ scale: 1, opacity: 1 }}`, `transition={{ type: 'spring', bounce: 0.15, duration: 0.3 }}`. Backdrop: `bg-black/60 backdrop-blur-sm`. Close on Escape key and backdrop click.

**Accessibility**: All new modals (invite-modal, approval-modal, confirmation dialogs) must implement focus trapping: focus first interactive element on open, trap Tab/Shift+Tab within modal, return focus to trigger element on close. Use `@radix-ui/react-dialog` or a custom `useFocusTrap` hook.

**Layout:**
- Shield icon + "Approval Required"
- "This rule affects production repos. An admin must approve before enabling."
- Required approvers list (from team members with admin/owner role)
- Optional note textarea
- Cancel + "Request Approval" buttons

**Toast on success**: "Approval request sent. Admins have been notified by email."

**File**: `apps/web/src/components/approvals/approval-banner.tsx` *(new file)*
**Changes**: Banner shown at top of rule detail page when an approval is pending

**Layout:**
- Amber pulse dot + "Pending Approval"
- "Requested by [name] — [time ago]"
- Description of what was requested: "Emmanuel requested to enable this rule. Currently in shadow mode."
- Expiry countdown: "Expires in 2 days, 14 hours"
- Row of responder avatars with checkmark overlay (approved) or clock icon (pending) — not just text
- Admin users see inline Approve/Deny buttons with loading state while action processes
- `aria-live="polite"` for approval status changes (screen reader accessibility)

**Toast notifications:**
- Requester sees: "Rule [name] has been approved and enabled" (on approval) or "Approval request denied: [reason]" (on denial)
- Approver sees: "Approval submitted" (on approve) or "Request denied" (on deny)

**File**: `apps/web/src/app/(dashboard)/rules/[id]/page.tsx`
**Changes**: 
- Check for pending approval on rule load
- Show `ApprovalBanner` when pending
- When mode change is attempted and requires approval, show `ApprovalModal` instead of direct toggle

**File**: `apps/web/src/app/(dashboard)/rules/page.tsx`
**Changes**: 
- Show amber pulse ring on rules with pending approvals in the list view
- **Pre-indication**: Show a small lock/shield icon next to rules that *would* require approval if enabled (so users know before clicking)

```tsx
// Pending approval pulse ring on rule status dot
<div className="relative">
  <div className="h-2 w-2 rounded-full bg-warning" />
  <div className="absolute inset-0 rounded-full bg-warning/30 animate-ping"
       style={{ animationDuration: '3s' }} />
</div>
```

**File**: `apps/web/src/app/globals.css`
**Changes**: Add `animate-ping` to reduced-motion override

```css
@media (prefers-reduced-motion: reduce) {
  .animate-spin,
  .animate-pulse,
  .animate-shimmer,
  .animate-ping {
    animation: none;
  }
}
```

> **[CRITICAL FIX]** Without this, the amber pulse animation violates WCAG 2.3.3 for users with motion sensitivity.

#### 2.7 Frontend: Role-Based Permission Gating

**File**: `apps/web/src/hooks/use-permissions.ts` *(new file)*
**Changes**: Hook that returns permission checks based on current user's role

```typescript
// Uses session.orgRole + ROLE_PERMISSIONS from shared package
// Returns: { canEditRule(rule), canDeleteRule(rule), canToggleRule(rule), canManageMembers, canApprove, ... }
```

**File**: `apps/web/src/app/(dashboard)/rules/page.tsx`
**Changes**: Use `usePermissions()` to conditionally show/hide Edit, Delete, Toggle buttons. Hide (not disable) for unauthorized users.

**File**: `apps/web/src/app/(dashboard)/rules/[id]/page.tsx`
**Changes**: Show "Managed by [name]" banner on rules created by others when user is a member. Hide Edit/Delete buttons for members viewing others' rules. Include a "Request Edit Access" button that creates an approval request of type `edit_others_rule`, notifying the rule creator and admins.

> **[CRITICAL FIX]** Without this affordance, members viewing others' rules have no action path — the edit button simply vanishes with no explanation.

#### 2.8 Frontend: Approval Settings in Team Settings

**File**: `apps/web/src/app/(dashboard)/settings/page.tsx`
**Changes**: Add "Approval Settings" section to Team tab (visible for Business plan)

**Layout:**
- "Require approval for:" checkboxes with plain-language labels:
  - "When someone tries to enable a rule that affects live repositories"
  - "When someone tries to delete a rule that has execution history"
  - "When someone tries to edit a policy that is currently active"
- "Required approvers:" dropdown (Any 1 admin / All admins)
- Helper text below each setting explaining the impact

> **[GAP FIX]** Labels use plain language instead of technical identifiers like `enable_production_rule`.

#### 2.9 Frontend: Sidebar Pending Approvals Badge

**File**: `apps/web/src/components/dashboard/sidebar.tsx`
**Changes**: Show notification badge on "Audit Log" or a new "Approvals" nav item when there are pending approvals for admin/owner users.

**Badge visual spec**: Position the nav item wrapper as `relative`. Badge element: `absolute -top-0.5 -right-0.5 h-4 min-w-[16px] rounded-full bg-warning text-2xs text-surface-primary flex items-center justify-center font-medium px-1`. Shows count (e.g., "3"). Hidden when count is 0. Fetch pending count via `getPendingApprovalCount()` on sidebar mount and poll every 60s (lighter than the 30s activity feed since sidebar is always visible).

### Tests (write alongside implementation — TDD)

#### Unit Tests
- **ApprovalsService**: Test create (sets expiresAt, saves ruleSnapshot), approve (blocks self-approval, checks expiry, detects rule drift), deny, list, pending count, retry execution
- **Approval expiry CRON**: Test finds and expires stale approvals
- **Approval gating**: Test member triggers approval, admin bypasses
- **Audit log query**: Test filtering by action, actor, resource, date range
- **CSV export**: Test correct column formatting

#### Integration Tests
- **Approval flow end-to-end**: Member requests → admin approves → rule auto-enables → audit trail has all events → resolvedBy is set
- **Approval with rule drift**: Member requests → rule is edited → admin approves → warning about drift in metadata
- **Approval denial**: Member requests → admin denies → rule stays disabled → requester notified
- **Approval expiry**: Create approval → wait for CRON → status becomes 'expired'
- **Execution failure recovery**: Approval approved → execution fails → status is `approved_execution_failed` → admin retries → success
- **Audit log search**: Create multiple events → filter by type → verify correct results
- **Permission gating**: Member cannot access export endpoint (403)
- **URL filter state**: Navigate to audit log with query params → filters applied on load

### Success Criteria

#### Automated Verification
- [ ] Migration for `approvalSettings` column applies successfully
- [ ] All new unit tests pass
- [ ] All integration tests pass
- [ ] TypeScript compilation passes
- [ ] Linting passes
- [ ] Existing tests unaffected

#### Manual Verification
- [ ] Member trying to enable a production rule sees approval modal
- [ ] Admin can directly enable rules without approval
- [ ] Approval request appears in admin's activity feed with inline Approve/Deny
- [ ] Approving an approval auto-enables the rule + creates toast notification
- [ ] Denying shows reason to requester
- [ ] Audit log page loads with correct events, color-coded dots
- [ ] Filtering by action/member/resource/date works
- [ ] Expandable rows show before/after metadata diff
- [ ] CSV export downloads correctly
- [ ] Sidebar shows pending approval count badge for admins
- [ ] Member cannot see Edit/Delete buttons on others' rules
- [ ] Approval settings in Team Settings work for Business plan orgs
- [ ] Amber pulse ring visible on rules with pending approvals in list

---

## Testing Strategy

Tests are integrated into each phase above. The approach is TDD — write tests alongside implementation, not after. Use the `manage-tests` skill (planning mode) for detailed test specifications per phase.

**Test pyramid:**
- **Unit tests (majority)**: Guards, interceptors, services, permission logic, utility functions
- **Integration tests (some)**: API endpoint flows, database operations, approval workflows

## Performance Considerations

1. **Audit log writes are async best-effort** — `AuditInterceptor` uses `tap()` (non-blocking) so mutations are never delayed by audit logging failures. Failures are logged via `console.warn` for observability.
2. **Audit log queries need indexing** — `idx_audit_events_org_created` enables efficient paginated queries sorted by time. Additional indexes on `actorId`, `resourceType`+`resourceId` for filtered queries.
3. **Activity feed polling** — 30s interval with `since` parameter to fetch only new events. For high-activity teams, this keeps payloads small. Document WebSocket/SSE as a future upgrade path for teams with 10+ concurrent users.
4. **CSV export for large audit logs** — Stream rows rather than loading all into memory. Use `Transfer-Encoding: chunked`.
5. **Pending approval count** — Cache in Redis with short TTL (30s) to avoid hitting DB on every sidebar render.
6. **Role freshness guard** — Adds one indexed DB query per mutating request. Acceptable since mutations are low-frequency relative to reads. The `uniqueIndex('idx_org_members_org_user')` ensures fast lookups.
7. **Audit log retention** — Implement a daily CRON job that deletes audit events older than the plan's retention period (Free/Pro: 30 days, Team: 90 days, Business: unlimited). Use `DELETE ... WHERE created_at < $1 AND org_id IN (SELECT id FROM organizations WHERE plan = $2)` to batch efficiently.

## Migration Notes

1. **Adding `createdBy`/`updatedBy` to rules** — These are nullable columns, so existing rules get `null`. No backfill needed; new rules will populate them going forward. The `create()` service method requires `userId` as a non-optional parameter for new code paths.
2. **Adding unique constraint to `orgMembers`** — Run `SELECT org_id, user_id, COUNT(*) FROM org_members GROUP BY org_id, user_id HAVING COUNT(*) > 1` to check for existing duplicates before applying the migration. Remove any duplicates found.
3. **Adding `approvalSettings` to organizations** — Nullable jsonb, defaults to `null` (approvals disabled). Orgs opt in via Settings.
4. **Plan limits for `maxTeamMembers`** — Existing orgs with >limit members are grandfathered. Enforce only on new invites.
5. **All new tables** (`audit_events`, `approvals`, `approval_responses`, `team_invitations`) are purely additive — no impact on existing data.
6. **Plan downgrade behavior** — When an org downgrades from Team/Business to Pro/Free: existing members beyond the limit retain read-only access (can view rules and audit log, but mutations are blocked by plan limit checks). Active approvals are auto-expired. Audit log data is retained but subject to the new plan's retention period. A banner explains: "Your team exceeds the [plan] member limit. Upgrade to restore full access for all members."
7. **Ownership consistency** — `organizations.ownerId` and `orgMembers.role='owner'` must stay in sync. The `transferOwnership` service updates both atomically in a transaction.

## References

- Original issue: GitHub issue #16
- Business review: `.context/issue-16-business-review.md`
- Consumer review: `.context/issue-16-consumer-review.md`
- UX review: `.context/issue-16-ux-review.md`
- Existing approval pattern: `apps/api/src/modules/policies/overrides.service.ts`
- Auth guards: `apps/api/src/modules/auth/guards/`
- Schema barrel: `packages/db/src/schema/index.ts`
- Plan limits: `packages/shared/src/constants/limits.ts`
- Sidebar nav: `apps/web/src/components/dashboard/sidebar.tsx`
- Settings team tab: `apps/web/src/app/(dashboard)/settings/page.tsx:76-97`
