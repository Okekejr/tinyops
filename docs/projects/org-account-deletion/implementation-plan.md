## AI Context Summary

- **Purpose**: Implement self-service organization and account deletion with GDPR/CCPA compliance, 30-day soft-delete grace period, and full recovery flows
- **Use When**: Implementing issue #235 — org deletion, account deletion, transfer ownership UI, grace period management
- **Key Components**: danger-tab.tsx, organizations.service.ts, team.service.ts, auth.ts, email templates, deletion-purge worker, DB schema migration
- **Critical Dependencies**: Transfer ownership UI must work before account deletion can ship; soft-delete columns must be added before any deletion logic
- **Common Patterns**: ConfirmationModal with typeToConfirm, BullMQ processor for background jobs, Resend email templates, Drizzle schema migrations, useApiCall hook
- **Related Files**: apps/web/src/components/settings/danger-tab.tsx, apps/api/src/modules/organizations/, apps/api/src/modules/team/, packages/db/src/schema/organizations.ts, packages/db/src/schema/users.ts, packages/email/src/templates/

# Self-Service Organization & Account Deletion — Implementation Plan

**Issue**: #235
**Branch**: `fix/issue-235-org-account-deletion`
**Reviews Incorporated**: Business Review, UX Review, Consumer Review (all in `.context/reviews/`)

## Skills To Be Used

- **manage-tests**: Use when implementing test files in Phases 1, 2, 3, 4, and 6

## Overview

Implement self-service deletion for organizations and user accounts, replacing the current "Coming soon" badges in Settings > Danger Zone. Both flows use a 30-day soft-delete grace period with full recovery capability, complying with GDPR Article 17 (right to erasure) and CCPA. The privacy policy already promises 30-day deletion.

The implementation includes: database schema changes for soft-delete tracking, transfer ownership UI wiring (prerequisite), multi-step confirmation modals, Stripe subscription cancellation, team notification emails, grace period management with cancellation, a daily cron worker for hard purge, and session invalidation.

## Current State Analysis

### What Exists
- **Danger Zone UI** (`apps/web/src/components/settings/danger-tab.tsx`, 116 lines): Four sections (Export Data, Transfer Ownership, Delete Organization, Delete Account) all showing "Coming soon" badges with `mailto:hello@tinyops.cc` fallback
- **Transfer Ownership API** (`apps/api/src/modules/team/team.service.ts:415-465`): Fully implemented — atomic transaction that updates `organizations.ownerId`, swaps roles in `orgMembers`, and logs audit event. Route: `POST /api/team/transfer-ownership` with owner-only guard
- **Transfer Ownership client method** (`apps/web/src/lib/api-client.ts:521-525`): `transferOwnership(newOwnerId)` exists but is never called from the Danger Zone UI
- **DB cascades**: 13+ tables cascade-delete on `organizations.id` deletion (`orgMembers`, `rules`, `executions`, `integrations`, `policies`, `findings`, `policyEvaluations`, `approvals`, `approvalResponses`, `auditEvents`, `notifications`, `teamInvitations`, `webhookDeliveries` via rules)
- **Stripe integration** (`apps/api/src/modules/billing/billing.service.ts`): `handleSubscriptionDeleted` handler exists (downgrades to free plan), but no proactive cancellation method
- **Email infrastructure**: 25 templates, 14 components, BullMQ `email-delivery` queue with 3 concurrency, Resend API
- **BullMQ workers**: 11 queues, NestJS processor pattern, cron scheduling via `OnModuleInit`
- **ConfirmationModal** (`apps/web/src/components/ui/confirmation-modal.tsx`): Supports `typeToConfirm` prop, `danger`/`warning` variants, loading state, focus trapping
- **Dialog** (`apps/web/src/components/ui/dialog.tsx`): `sm`/`md`/`lg`/`full` sizes, AnimatePresence, focus trapping, escape key, backdrop click
- **Session management**: NextAuth JWT strategy, 24h token expiry, payload includes `userId`, `orgId`, `orgRole`

### What's Missing
- No `deletedAt`, `deletionRequestedAt`, or `deletionScheduledFor` columns on `users` or `organizations`
- No soft-delete query patterns anywhere in codebase
- No organization deletion endpoint or service method
- No user account deletion endpoint or service method
- No Stripe proactive subscription cancellation method
- No hard-purge cron worker
- No deletion-related email templates
- Transfer Ownership UI not wired up (API exists, frontend button is "Coming soon")
- No grace period dashboard experience
- `audit_events.actorId` FK has no cascade — will dangle on user hard-delete
- `organizations.ownerId` FK has no cascade — must be handled before user deletion
- `failedAuditEvents.orgId` has no FK constraint — orphan cleanup needed
- `policy_evaluations.overrideBy` is a bare UUID (no FK constraint) referencing users — will become a dangling pointer after user purge but won't cause FK violations. Application code displaying this field should handle "user not found" gracefully.

### Key Discoveries
- `organizations.ownerId` → `users.id` uses `ON DELETE NO ACTION` (`packages/db/src/schema/organizations.ts`) — user deletion will fail with FK violation if they own an org
- `auditEvents.actorId` → `users.id` uses no cascade (`packages/db/src/schema/audit-events.ts`) — must anonymize before user purge
- `rules.createdBy`, `rules.updatedBy`, `approvals.requestedBy`, `approvals.resolvedBy`, `approvalResponses.responderId`, `teamInvitations.invitedBy`, `policyOverrides.requestedBy`, `policyOverrides.approvedBy`, `freezeWindows.createdBy` all reference `users.id` with no cascade — must SET NULL before user purge. **Critical**: `actorId`, `requestedBy` (approvals), `responderId`, `invitedBy`, and `requestedBy` (policy_overrides) have `.notNull()` constraints that must be dropped before SET NULL FK will work at runtime
- Existing deletion pattern in codebase: `DELETE /api/rules/:id` uses `@Roles('owner', 'admin')` + `@Audit()` decorator + direct DB delete
- Email queue (`email-delivery`) has deduplication, bounce checking, and rate limiting (8/sec) already built in
- Settings page uses `useTabSync` for URL-based tab navigation (`?tab=danger`)

## What We're NOT Doing

- **Data Export** (Export Your Data feature) — remains "Coming soon" with mailto fallback. Business review recommends shipping this before deletion, but the consumer review notes the mailto fallback is acceptable for now. Data export is a separate issue.
- **Org freeze/read-only mode** during grace period — org remains accessible during the 30-day window (matches the "no friction for recovery" principle). Note: since Stripe subscription is cancelled immediately, the existing `handleSubscriptionDeleted` webhook will downgrade the org to the free plan and disable excess rules. The org is therefore degraded for paid features, not "fully functional." The UI communicates this clearly.
- **External OAuth token revocation** on org deletion — GitHub app installations and Vercel tokens are not revoked. Integration credentials cascade-delete from DB but external state is not cleaned up.
- **Slug reservation** after org deletion — deleted org slugs become immediately available (unlike GitHub's 90-day hold)
- **Command palette integration** — not adding "Delete account" or "Delete organization" to command palette search results in this issue

## Implementation Approach

**Phased delivery with dependency ordering:**

1. **Phase 1 — Schema migration**: Add soft-delete columns, drop NOT NULL constraints, update FK constraints, add partial indexes
2. **Phase 2 — Transfer Ownership UI + Email Templates**: Wire up existing backend to Danger Zone + create ALL 5 email templates. Email templates ship here because Phases 3 and 4 queue emails that require these templates to exist. The ownership-transferred template is also needed by Phase 2 itself.
3. **Phase 3 — Organization Deletion**: Full flow from button click through soft-delete, Stripe cancellation, team emails, and grace period UI
4. **Phase 4 — Account Deletion**: Full flow with sole-owner blocker, email verification gate, and grace period UI
5. **Phase 5 — Hard Purge Worker**: Daily cron that finds expired soft-deletes and performs permanent data destruction

**Note**: Phase 6 (Email Templates) has been merged into Phase 2 to resolve a dependency — Phases 3 and 4 queue emails that would silently fail if templates don't exist yet.

---

## Phase 1: Schema Migration — Soft-Delete Columns & FK Safety

### Overview
Add columns to `organizations` and `users` tables to support soft-delete lifecycle. Update FK constraints on user-referencing columns to prevent hard-delete failures.

### Implementation

#### 1. Drizzle Schema Changes

**File**: `packages/db/src/schema/organizations.ts`
**Changes**: Add soft-delete tracking columns to `organizations` table

```typescript
// Add to organizations table definition:
deletionStatus: varchar('deletion_status', { length: 20 }).default('active').notNull(),
deletionRequestedAt: timestamp('deletion_requested_at', { withTimezone: true }),
deletionScheduledFor: timestamp('deletion_scheduled_for', { withTimezone: true }),
deletionRequestedBy: uuid('deletion_requested_by'),
deletionReason: varchar('deletion_reason', { length: 50 }),
deletionReasonDetail: text('deletion_reason_detail'),
// Note: Deletion reasons are ALSO written to a separate `deletion_requests` table
// (see below) so churn analytics data survives the hard purge.
```

**File**: `packages/db/src/schema/users.ts`
**Changes**: Add soft-delete tracking columns to `users` table

```typescript
// Add to users table definition:
deletionStatus: varchar('deletion_status', { length: 20 }).default('active').notNull(),
deletionRequestedAt: timestamp('deletion_requested_at', { withTimezone: true }),
deletionScheduledFor: timestamp('deletion_scheduled_for', { withTimezone: true }),
deletionConfirmToken: varchar('deletion_confirm_token', { length: 64 }),
deletionConfirmTokenExpiresAt: timestamp('deletion_confirm_token_expires_at', { withTimezone: true }),
```

`deletionStatus` values: `'active'` | `'pending_deletion'` | `'deleted'`

**File**: `packages/db/src/schema/deletion-requests.ts` (new)
**Purpose**: Persist churn analytics data that survives hard purge

```typescript
export const deletionRequests = pgTable('deletion_requests', {
  id: uuid('id').defaultRandom().primaryKey(),
  entityType: varchar('entity_type', { length: 20 }).notNull(), // 'organization' | 'user'
  entityId: uuid('entity_id').notNull(),
  entityName: varchar('entity_name', { length: 255 }), // org name or user email (anonymized after purge)
  reason: varchar('reason', { length: 50 }),
  reasonDetail: text('reason_detail'),
  requestedBy: uuid('requested_by'), // null after user purge (SET NULL)
  requestedAt: timestamp('requested_at', { withTimezone: true }).defaultNow().notNull(),
  scheduledFor: timestamp('scheduled_for', { withTimezone: true }).notNull(),
  completedAt: timestamp('completed_at', { withTimezone: true }),
  cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
  status: varchar('status', { length: 20 }).default('pending').notNull(), // 'pending' | 'completed' | 'cancelled'
});
```

This table is NOT cascade-deleted and persists churn data for analytics after the org/user row is purged.

#### 2. FK Constraint Updates for Safe User Deletion

**File**: New migration SQL (generated via `drizzle-kit generate`)

The following FKs reference `users.id` without cascade and will block user hard-deletion. For each column that has a `.notNull()` constraint, we must first `DROP NOT NULL` before changing the FK to `SET NULL` — PostgreSQL rejects SET NULL on NOT NULL columns at runtime.

**Drizzle schema changes required** (remove `.notNull()` from these columns):
- `packages/db/src/schema/audit-events.ts`: `actorId` — remove `.notNull()`
- `packages/db/src/schema/approvals.ts`: `requestedBy` — remove `.notNull()`
- `packages/db/src/schema/approvals.ts`: `responderId` (in `approvalResponses`) — remove `.notNull()`
- `packages/db/src/schema/team-invitations.ts`: `invitedBy` — remove `.notNull()`
- `packages/db/src/schema/policy-overrides.ts`: `requestedBy` — remove `.notNull()`

**Note**: `approvals.resolvedBy`, `rules.createdBy`, `rules.updatedBy`, and `freeze_windows.createdBy` are already nullable — only the FK cascade needs updating for those.

**Code updates required after making columns nullable**:
- All code that reads `actorId`, `requestedBy`, `responderId`, `invitedBy` must handle `null`
- `team.service.ts` lines 495, 546, 587: change INNER JOIN on `users` via `actorId` to LEFT JOIN — otherwise audit events from deleted users silently disappear from activity feed and audit log search. Display null actor as "Deleted user" in the UI.
- `team.service.ts` `searchAuditLog` and `exportAuditLog`: same LEFT JOIN fix
- TypeScript types will change — any destructure/spread of these records must accept `null`

```sql
-- Step 1: Drop NOT NULL constraints on columns that need to become nullable
ALTER TABLE "audit_events" ALTER COLUMN "actor_id" DROP NOT NULL;
ALTER TABLE "approvals" ALTER COLUMN "requested_by" DROP NOT NULL;
ALTER TABLE "approval_responses" ALTER COLUMN "responder_id" DROP NOT NULL;
ALTER TABLE "team_invitations" ALTER COLUMN "invited_by" DROP NOT NULL;
ALTER TABLE "policy_overrides" ALTER COLUMN "requested_by" DROP NOT NULL;

-- Step 2: Update FK constraints to SET NULL on user delete

-- audit_events.actor_id
ALTER TABLE "audit_events" DROP CONSTRAINT "audit_events_actor_id_users_id_fk";
ALTER TABLE "audit_events" ADD CONSTRAINT "audit_events_actor_id_users_id_fk"
  FOREIGN KEY ("actor_id") REFERENCES "users"("id") ON DELETE SET NULL;

-- rules.created_by and rules.updated_by (already nullable, just need FK change)
ALTER TABLE "rules" DROP CONSTRAINT "rules_created_by_users_id_fk";
ALTER TABLE "rules" ADD CONSTRAINT "rules_created_by_users_id_fk"
  FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE SET NULL;

ALTER TABLE "rules" DROP CONSTRAINT "rules_updated_by_users_id_fk";
ALTER TABLE "rules" ADD CONSTRAINT "rules_updated_by_users_id_fk"
  FOREIGN KEY ("updated_by") REFERENCES "users"("id") ON DELETE SET NULL;

-- approvals.requested_by and approvals.resolved_by
ALTER TABLE "approvals" DROP CONSTRAINT "approvals_requested_by_users_id_fk";
ALTER TABLE "approvals" ADD CONSTRAINT "approvals_requested_by_users_id_fk"
  FOREIGN KEY ("requested_by") REFERENCES "users"("id") ON DELETE SET NULL;

ALTER TABLE "approvals" DROP CONSTRAINT "approvals_resolved_by_users_id_fk";
ALTER TABLE "approvals" ADD CONSTRAINT "approvals_resolved_by_users_id_fk"
  FOREIGN KEY ("resolved_by") REFERENCES "users"("id") ON DELETE SET NULL;

-- approval_responses.responder_id
ALTER TABLE "approval_responses" DROP CONSTRAINT "approval_responses_responder_id_users_id_fk";
ALTER TABLE "approval_responses" ADD CONSTRAINT "approval_responses_responder_id_users_id_fk"
  FOREIGN KEY ("responder_id") REFERENCES "users"("id") ON DELETE SET NULL;

-- team_invitations.invited_by
ALTER TABLE "team_invitations" DROP CONSTRAINT "team_invitations_invited_by_users_id_fk";
ALTER TABLE "team_invitations" ADD CONSTRAINT "team_invitations_invited_by_users_id_fk"
  FOREIGN KEY ("invited_by") REFERENCES "users"("id") ON DELETE SET NULL;

-- policy_overrides.requested_by and policy_overrides.approved_by
ALTER TABLE "policy_overrides" DROP CONSTRAINT "policy_overrides_requested_by_users_id_fk";
ALTER TABLE "policy_overrides" ADD CONSTRAINT "policy_overrides_requested_by_users_id_fk"
  FOREIGN KEY ("requested_by") REFERENCES "users"("id") ON DELETE SET NULL;

ALTER TABLE "policy_overrides" DROP CONSTRAINT "policy_overrides_approved_by_users_id_fk";
ALTER TABLE "policy_overrides" ADD CONSTRAINT "policy_overrides_approved_by_users_id_fk"
  FOREIGN KEY ("approved_by") REFERENCES "users"("id") ON DELETE SET NULL;

-- freeze_windows.created_by (already nullable, just need FK change)
ALTER TABLE "freeze_windows" DROP CONSTRAINT "freeze_windows_created_by_users_id_fk";
ALTER TABLE "freeze_windows" ADD CONSTRAINT "freeze_windows_created_by_users_id_fk"
  FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE SET NULL;

-- Step 3: Add indexes for purge worker queries
CREATE INDEX CONCURRENTLY "idx_organizations_deletion" ON "organizations" ("deletion_status", "deletion_scheduled_for") WHERE "deletion_status" = 'pending_deletion';
CREATE INDEX CONCURRENTLY "idx_users_deletion" ON "users" ("deletion_status", "deletion_scheduled_for") WHERE "deletion_status" = 'pending_deletion';
```

The `organizations.ownerId` FK stays as `NO ACTION` — the application layer enforces the sole-owner guard (must transfer ownership before account deletion).

#### 3. Query Helper for Active Records

**File**: `packages/db/src/helpers/soft-delete.ts` (new)

```typescript
import { eq, SQL } from 'drizzle-orm';

export function whereActive<T extends { deletionStatus: any }>(table: T): SQL {
  return eq(table.deletionStatus, 'active');
}
```

This helper is applied incrementally. An exhaustive audit found **~55 query sites across 24+ files** that read `organizations` or `users` tables. All must be evaluated for `whereActive` filtering.

**Priority 1 — Authentication (deleted user must NOT log in):**
- `apps/web/src/lib/auth.ts:124-128` — credentials login queries `users` by email
- `apps/web/src/lib/auth.ts:184-188` — GitHub OAuth queries `users` by githubId
- `apps/web/src/lib/auth.ts:57-60` — `findOrCreateOrgForUser` queries `organizations` without deletion filter. **Critical**: A user logging in could be placed into a soft-deleted org. Filter must exclude `pending_deletion` orgs. Invitations to pending-deletion orgs should be treated as invalid.
- `apps/web/src/app/api/auth/forgot-password/route.ts:60-63` — password reset for deleted users
- `apps/web/src/app/api/auth/reset-password/route.ts:52-54` — deleted user can set new password

**Priority 2 — Core services (plan already listed):**
- `apps/api/src/modules/organizations/organizations.service.ts` — `findById`, `findWithOwner`
- `apps/api/src/modules/team/team.service.ts` — `listMembers`, `sendInvitation`, `acceptInvitation`
- `apps/api/src/modules/billing/billing.service.ts` — all org lookups, owner email lookups
- `apps/api/src/modules/notifications/notifications.service.ts` — user lookups

**Priority 3 — Notifications (emails sent to deleted users/orgs):**
- `apps/api/src/modules/notifications/recipient-resolver.ts:29,111,132` — resolves recipients from deleted orgs, includes deleted users as notification recipients
- `apps/api/src/modules/notifications/digest.processor.ts:67,122` — sends daily digests for deleted orgs/users
- `apps/api/src/modules/notifications/payment-failure.processor.ts:35,44` — sends payment failure emails for deleted orgs
- `apps/api/src/modules/notifications/usage-limit.processor.ts:22,58` — checks usage limits for deleted orgs
- `apps/api/src/modules/notifications/invitation-reminder.processor.ts:31` — sends reminders for deleted orgs
- `apps/api/src/modules/notifications/email.processor.ts:23` — bounce check on deleted user
- `apps/api/src/modules/pr-health/pr-health-digest.service.ts:70,77` — sends PR health digests to deleted orgs/users

**Priority 4 — Operations on deleted orgs:**
- `apps/api/src/modules/auth/auth.controller.ts:49,72,112` — user profile queries/updates
- `apps/api/src/modules/integrations/integrations.service.ts:497` — plan limit enforcement
- `apps/api/src/modules/policies/policies.service.ts:612` — policy limit enforcement
- `apps/api/src/modules/policies/policy-webhook.controller.ts:85` — processes incoming webhooks for deleted orgs
- `apps/api/src/modules/policies/policy-webhook.service.ts:83,126,276,489` — webhook secret operations
- `apps/api/src/modules/pr-health/pr-health.service.ts:713,776` — auto-recovery and degraded org scans
- `apps/api/src/modules/schedules/freeze-window.service.ts:133` — org timezone
- `apps/api/src/modules/schedules/business-hours.service.ts:63,83,117` — org timezone
- `apps/api/src/worker-main.ts:173` — rule scheduler org timezone

**Exceptions — should NOT get `whereActive` filters:**
- `apps/api/src/workers/avatar-cleanup.worker.ts` — must see all orgs to know which avatar keys are referenced
- `apps/api/src/workers/log-retention.worker.ts` — benign to clean logs for deleted orgs
- Stripe webhook handlers (`handleSubscriptionUpdated/Deleted/PaymentFailed/Succeeded`) — must process webhooks even for pending-deletion orgs
- The purge worker (Phase 5) — queries by `pending_deletion` status explicitly

**Note**: `apps/api/src/modules/rules/rules.service.ts` does NOT directly query `organizations` or `users` — it uses `OrganizationsService` via DI. No filter needed there.
**Note**: `apps/api/src/modules/auth/auth.service.ts` does NOT exist in the codebase. Remove this phantom reference.

#### 4. Migration Execution

Run `drizzle-kit generate` to produce the SQL migration file, then apply with `db:migrate`.

### Tests (write alongside implementation — TDD)

#### Unit Tests
- `packages/db/src/helpers/soft-delete.test.ts`: Verify `whereActive` produces correct SQL clause
- Schema validation: Verify new columns have correct defaults (`deletionStatus` defaults to `'active'`)

#### Integration Tests
- Migration applies cleanly on existing data
- Existing queries return same results (no regression from added columns)
- FK constraint changes: verify user deletion with `SET NULL` works for audit_events, rules, approvals, approval_responses, team_invitations, policy_overrides, freeze_windows
- FK constraint: verify user deletion is blocked when user owns an organization (ownerId FK)
- NOT NULL drop: verify columns accept null values after migration
- LEFT JOIN: verify `getActivity`, `searchAuditLog`, `exportAuditLog` return audit events with null actorId (display as "Deleted user")
- Partial indexes: verify `idx_organizations_deletion` and `idx_users_deletion` exist

### Success Criteria

#### Automated Verification
- [ ] `drizzle-kit generate` produces a valid migration file
- [ ] `db:migrate` applies without errors
- [ ] All existing tests pass (no regression from schema changes)
- [ ] TypeScript compilation passes (`pnpm typecheck`) — includes null handling for newly-nullable columns
- [ ] Lint passes (`pnpm lint`)

#### Manual Verification
- [ ] Query the DB to confirm new columns exist with correct defaults
- [ ] Verify existing org and user records have `deletion_status = 'active'`
- [ ] Verify a test user deletion with `SET NULL` works for audit_events.actor_id
- [ ] Verify `actor_id` column no longer has NOT NULL constraint
- [ ] Verify partial indexes on deletion_status exist

---

## Phase 2: Transfer Ownership UI — Wire Existing API to Danger Zone

### Overview
Connect the existing `POST /api/team/transfer-ownership` endpoint to the Danger Zone UI. This is a prerequisite for account deletion — sole org owners must be able to transfer ownership before they can delete their account.

### Implementation

#### 1. Transfer Ownership Section in Danger Tab

**File**: `apps/web/src/components/settings/danger-tab.tsx`
**Changes**: Replace the "Coming soon" badge on Transfer Ownership with a functional button and admin selector

The Transfer Ownership card (lines 38-58) changes from:
- Badge: "Coming soon"
- Contact link

To:
- A "Transfer Ownership" button (variant: `warning`, not danger — this is a role change, not destruction)
- Clicking opens a `ConfirmationModal` with:
  - A `Select` dropdown listing all admins in the org (fetched from `apiClient.team.getMembers()`, filtered to `role === 'admin'`)
  - Warning text: "You will become an admin after the transfer."
  - Confirm button: "Transfer Ownership"
  - Uses `typeToConfirm` set to the org name for safety

The component needs:
- `useApiCall` to fetch team members
- State for selected admin ID
- `useState` for modal open/close
- Loading state during transfer

```typescript
// Fetch team members for admin dropdown
const { data: members } = useApiCall(
  () => apiClient.team.getMembers(),
  { enabled: isOwner }
);
const admins = members?.filter(m => m.role === 'admin') ?? [];
```

**Transfer action:**
```typescript
const handleTransfer = async () => {
  setTransferring(true);
  try {
    await apiClient.team.transferOwnership(selectedAdminId);
    toast.success(`Ownership transferred to ${selectedAdminName}. You are now an admin.`);
    router.refresh(); // Refresh session to get updated role
  } catch (err) {
    showErrorToast(err);
  } finally {
    setTransferring(false);
  }
};
```

**Post-transfer notification email**: The backend `transferOwnership` method must queue a notification email to the new owner: "You are now the owner of {orgName}. This was transferred by {previousOwnerName} on {date}. As owner, you manage billing, can delete the organization, and control team access." Add a `ownership-transferred` email template (5th template in Phase 6).

**Post-transfer UI explanation**: After `router.refresh()`, the user's role changes from owner to admin. The Danger Zone UI will shift (e.g., Delete Organization button may become disabled). Show an enhanced toast: "You are now an admin of this organization. {newOwnerName} is the new owner." This prevents confusion about why the UI changed.

#### 2. Edge Cases

- **No admins available**: If no team members have the `admin` role, show a message: "You need at least one admin to transfer ownership. Promote a team member to admin first." with a link to the Team tab.
- **Single-person org**: Show "You are the only member. Invite and promote an admin before transferring." with a link to invite members.
- **Session refresh after transfer**: After successful transfer, the user's session JWT contains `orgRole: 'owner'`. The page must refresh to pick up the new `orgRole: 'admin'` from the next `auth/me` call. Use `router.refresh()` or `window.location.reload()`.

### Tests (write alongside implementation — TDD)

#### Unit Tests
- Transfer modal renders admin dropdown correctly
- Empty admin list shows fallback message
- Confirm button disabled until admin selected AND org name typed
- Loading state shows during transfer

#### Integration Tests
- `POST /api/team/transfer-ownership` with valid admin ID succeeds
- `POST /api/team/transfer-ownership` with non-admin ID returns 400
- After transfer, old owner's orgRole is `admin`, new owner's is `owner`

### Success Criteria

#### Automated Verification
- [ ] TypeScript compilation passes
- [ ] Lint passes
- [ ] Existing team tests still pass

#### Manual Verification
- [ ] Owner sees "Transfer Ownership" button in Danger Zone
- [ ] Non-owners do not see the Transfer Ownership section
- [ ] Clicking opens modal with admin dropdown
- [ ] Typing org name + selecting admin enables the confirm button
- [ ] Successful transfer shows toast and refreshes page
- [ ] After transfer, user's role changes from owner to admin in the UI
- [ ] Org with no admins shows appropriate fallback message

---

## Phase 3: Organization Deletion — Full Flow

### Overview
Implement the complete organization deletion flow: multi-step confirmation modal, soft-delete with Stripe cancellation, team notification emails, grace period dashboard state, and cancellation/recovery.

### Implementation

#### 1. Organization Deletion API

**File**: `apps/api/src/modules/organizations/organizations.service.ts`
**Changes**: Add four new methods

```typescript
// 1. Get org stats for impact summary
async getOrgStats(orgId: string): Promise<OrgStats> {
  // Query counts: rules, executions, integrations, team members, policies
  // Return { ruleCount, executionCount, integrationCount, teamMemberCount, policyCount }
}

// 2. Get deletion status
async getDeletionStatus(orgId: string): Promise<OrgDeletionStatus> {
  // Return { isPendingDeletion, scheduledAt, deletesAt, cancelledAt, initiatedBy }
}

// 3. Initiate soft-delete
async initiateOrgDeletion(orgId: string, userId: string, reasons?: { slug: string; detail?: string }): Promise<{ deletesAt: string }> {
  // 1. Verify org exists and is active (throw 409 if already pending_deletion)
  // 2. Cancel Stripe subscription FIRST — if this throws, abort without touching DB
  //    Note: Stripe webhook handleSubscriptionDeleted will fire asynchronously,
  //    downgrading org to free plan and disabling excess rules. The org is degraded
  //    (not "fully functional") for paid features during the grace period.
  // 3. Set deletionStatus='pending_deletion', deletionRequestedAt=now(), deletionScheduledFor=now()+30days
  // 4. Queue team notification emails via BullMQ — include the owner in distribution
  //    so they receive a GDPR-compliant receipt of their own deletion request
  // 5. Write audit event: org.deletion_initiated
  // 6. Save deletionReason/deletionReasonDetail for churn analytics
  //    (write to a separate deletion_requests table so data survives hard purge)
  // 7. Return { deletesAt }
}

// 4. Cancel deletion
async cancelOrgDeletion(orgId: string, userId: string): Promise<void> {
  // 1. Verify org is in pending_deletion status
  // 2. Set deletionStatus='active', clear deletion fields
  // 3. Queue cancellation notification emails
  // 4. Write audit event: org.deletion_cancelled
  // Note: Stripe subscription remains cancelled — user must reactivate separately
}
```

**File**: `apps/api/src/modules/organizations/organizations.controller.ts`
**Changes**: Add four new endpoints

```typescript
@Get('stats')
@UseGuards(JwtGuard, OrgGuard)
async getStats(@OrgId() orgId: string) {
  return this.organizationsService.getOrgStats(orgId);
}

@Get('deletion-status')
@UseGuards(JwtGuard, OrgGuard)
async getDeletionStatus(@OrgId() orgId: string) {
  return this.organizationsService.getDeletionStatus(orgId);
}

@Post('delete')
@UseGuards(JwtGuard, RoleFreshnessGuard, OrgGuard, RolesGuard)
@Roles('owner')
@Audit({
  action: 'org.deletion_initiated',
  resourceType: 'organization',
})
async initiateDelete(
  @OrgId() orgId: string,
  @UserId() userId: string,
  @Body() body: { confirmName: string; reasons?: { slug: string; detail?: string } },
) {
  // Verify confirmName matches org slug (case-insensitive)
  // Call service.initiateOrgDeletion()
  // Return { deletesAt, message: 'Organization scheduled for deletion' }
}

@Post('cancel-deletion')
@UseGuards(JwtGuard, RoleFreshnessGuard, OrgGuard, RolesGuard)
@Roles('owner')
@Audit({
  action: 'org.deletion_cancelled',
  resourceType: 'organization',
})
async cancelDeletion(@OrgId() orgId: string, @UserId() userId: string) {
  // Call service.cancelOrgDeletion()
  // Return { message: 'Organization deletion cancelled' }
}
```

#### 2. Stripe Subscription Cancellation

**File**: `apps/api/src/modules/billing/billing.service.ts`
**Changes**: Add a proactive cancellation method

```typescript
async cancelSubscription(orgId: string): Promise<void> {
  const org = await this.db.query.organizations.findFirst({
    where: eq(organizations.id, orgId),
    columns: { stripeSubscriptionId: true, paymentStatus: true },
  });
  
  if (!org?.stripeSubscriptionId) return;
  
  // Warn if billing dispute is active (paymentStatus === 'past_due')
  // The cancellation still proceeds, but the caller should surface a warning
  // to the user if org.paymentStatus === 'past_due'
  
  // Cancel immediately (not at period end) — user gets no more billing
  await this.stripe.subscriptions.cancel(org.stripeSubscriptionId, {
    prorate: true, // Prorated refund for unused time
  });
  
  // The existing handleSubscriptionDeleted webhook handler will fire
  // asynchronously and set plan='free', paymentStatus='unpaid', and
  // disable excess rules beyond free plan limits.
}
```

The `prorate: true` option ensures users get a refund for unused time. **Note**: In newer Stripe API versions (post-2022), `prorate` on `subscriptions.cancel()` may be deprecated — check the Stripe API version pinned in the project. The correct parameter may be `invoice_now: true` instead.

The Stripe webhook handler (`handleSubscriptionDeleted`) already handles the DB side (sets plan to free, disables excess rules).

**Duplicate email suppression**: When `handleSubscriptionDeleted` fires after a deletion-initiated cancellation, it will call `sendDowngradeNotification()` (`billing.service.ts:314`), sending a "Plan downgraded" email. The deletion flow ALSO sends an `org-deletion-initiated` email. To prevent duplicate emails, add a check in `handleSubscriptionDeleted`: if `org.deletionStatus === 'pending_deletion'`, skip `sendDowngradeNotification()` — the deletion email already covers communication.

**Important ordering**: `initiateOrgDeletion` must call `cancelSubscription` BEFORE writing the soft-delete status to the DB. If Stripe cancellation fails, the deletion is aborted entirely — no DB changes, user sees an error toast and can retry. This prevents an inconsistent state where the DB says `pending_deletion` but the subscription is still active.

#### 3. API Client Methods

**File**: `apps/web/src/lib/api-client.ts`
**Changes**: Add org deletion methods

```typescript
// In the org section of apiClient:
getStats: () =>
  request<OrgStats>('/api/org/stats'),

getDeletionStatus: () =>
  request<OrgDeletionStatus>('/api/org/deletion-status'),

initiateDelete: (confirmName: string, reasons?: { slug: string; detail?: string }) =>
  request<{ deletesAt: string; message: string }>('/api/org/delete', {
    method: 'POST',
    body: JSON.stringify({ confirmName, reasons }),
  }),

cancelDeletion: () =>
  request<{ message: string }>('/api/org/cancel-deletion', {
    method: 'POST',
  }),
```

#### 4. Delete Organization Modal — Multi-Step

**File**: `apps/web/src/components/settings/delete-organization-modal.tsx` (new)

Three-step modal using `Dialog` component with `role="alertdialog"` (add a `role` prop to the Dialog component — default `"dialog"`, override to `"alertdialog"` for destructive flows).

**Pre-modal: Prefetch stats on button click**
- When the user clicks "Delete Organization", set `loading={true}` on the button (existing `Button` component supports this via the `loading` prop, shows `Loader2` spinner)
- Call `apiClient.org.getStats()` in parallel
- Once stats resolve (or after 1s timeout), open the modal with data ready
- This prevents layout shift from empty content inside the modal

**Step 1: Consequences Acknowledgment**
- Icon: `ShieldX` in red circle background
- Title: `Delete "{orgName}"?`
- Body: "This action begins a 30-day deletion process. After the grace period, ALL data is permanently destroyed."
- Two info boxes:
  - "WHAT HAPPENS IMMEDIATELY" (bg-danger/5): Stripe subscription cancelled (with prorated refund), All team members notified, Organization downgraded to free plan
  - "WHAT GETS DELETED AFTER 30 DAYS" (bg-surface-primary): Shows real counts fetched from prefetch — e.g., "12 rules and 1,847 execution records", "4 connected integrations", "3 team member associations"
  - **Empty stats fallback**: If all counts are zero, replace the "WHAT GETS DELETED" box with a single line: "This organization has no data to delete. It will be removed permanently after 30 days."
- Buttons: [Cancel] (primary ghost) | [I understand, continue] (ghost danger text)
- "I understand" is NOT the visually primary button

**Step 2: Type-to-Confirm + Reasons**
- Title: "Confirm deletion"
- Input: Type org slug to confirm (case-insensitive match)
  - `font-mono`, danger-contextual focus ring (`focus:ring-danger/40`) — intentional divergence from standard `focus:ring-accent` in ConfirmationModal, specific to destructive flows only. Consider adding a `focusRingVariant?: 'accent' | 'danger'` prop to ConfirmationModal if reuse is needed.
  - Helper text: `Type "{orgSlug}" (case-insensitive)`
  - `autoComplete="off"`, `spellCheck={false}`, `autoCorrect="off"`, `autoCapitalize="off"` (mobile keyboard fix from consumer review edge case #9)
- Optional reasons (checkboxes, visually de-emphasized):
  - Switching to another tool
  - Too expensive
  - Missing features I need
  - Project ended / no longer needed
  - Other
- Buttons: [Cancel] | [Delete Organization] (danger-solid, disabled until input matches)
- Button enables with 150ms opacity fade when input matches

**During submission**: While the API call is in flight, the "Delete Organization" button shows loading state (`Loader2` spinner + "Deleting..."). The modal cannot be dismissed during submission — override Dialog's `onClose` to no-op while `isSubmitting` is true (Escape key and backdrop click are blocked). This matches the existing `ConfirmationModal` pattern where Escape is blocked during `confirming` state.

**Step 3: Success / Scheduled**
- Icon: `CheckCircle2` in green, scale-in animation (spring, bounce 0.2)
- Title: "Deletion scheduled"
- Body: `"{orgName}" will be permanently deleted on {deletionDate}.`
- Numbered list (StepList style):
  1. Your subscription has been cancelled
  2. Team members have been notified
  3. You can cancel deletion any time before {date}
- Note: "Your personal account is unaffected."
- Button: [Done] (variant `secondary`, not `primary` — "Done" is a passive dismissal, not an important action. Reserve `primary` for the "Cancel Deletion" safe action on the pending card)
- On click: closes modal, calls `setDeletionStatus({ isPendingDeletion: true, ... })` to optimistically update the danger tab without a full page reload, then refetches deletion status in the background to confirm

**Step transitions**: Register a new `stepForward` preset in `apps/web/src/components/ui/motion.tsx`:
```typescript
export const presets = {
  // ... existing
  stepForward: {
    initial: { opacity: 0, x: 8 },
    animate: { opacity: 1, x: 0 },
    exit: { opacity: 0, x: -8 },
    transition: timing.micro, // 150ms
  },
};
```
Use `presets.stepForward` for all step transitions via `AnimatePresence mode="wait"`.

**Accessibility for step transitions**:
- Add an `aria-live="polite"` region inside the modal that announces each step:
```tsx
<div aria-live="polite" aria-atomic="true" className="sr-only">
  {step === 'consequences' && 'Step 1 of 3: Review consequences'}
  {step === 'confirm' && 'Step 2 of 3: Type organization name to confirm'}
  {step === 'success' && 'Step 3 of 3: Deletion scheduled successfully'}
</div>
```
- When transitioning between steps, move focus to the first interactive element of the new step (e.g., "I understand" button on Step 1 → confirm input on Step 2 → "Done" button on Step 3)

**Mobile bottom-sheet behavior**: On `max-sm` breakpoint, the Dialog should display as a bottom sheet. Add a `mobileSheet` prop to `DialogContent`:
```tsx
<DialogContent size="md" mobileSheet>
```
Where `mobileSheet` adds: `max-sm:fixed max-sm:inset-x-0 max-sm:bottom-0 max-sm:top-auto max-sm:rounded-b-none max-sm:rounded-t-2xl max-sm:max-h-[85vh] max-sm:overflow-y-auto`. Buttons stack vertically on mobile: Cancel on top (ghost), Confirm below (full-width). Type-to-confirm input gets larger touch target: `h-12` (48px).

**Component state:**
```typescript
const [step, setStep] = useState<'consequences' | 'confirm' | 'success'>('consequences');
const [confirmInput, setConfirmInput] = useState('');
const [isSubmitting, setIsSubmitting] = useState(false);
const [selectedReasons, setSelectedReasons] = useState<string[]>([]);
const [deletionDate, setDeletionDate] = useState<string | null>(null);
```

#### 5. Pending Deletion Card

**File**: `apps/web/src/components/settings/deletion-pending-card.tsx` (new)

When org has `deletionStatus === 'pending_deletion'`, the Delete Organization card in danger-tab.tsx transforms:

- Icon: `Clock` (replaces Trash2), with slow CSS pulse animation
- Title: "Organization scheduled for deletion"
- Progress bar showing elapsed time: `bg-warning/10` track, `bg-warning` fill, with CSS `deletion-pulse` animation. Width calculated from actual `deletionScheduledFor` timestamp, not a hardcoded 30: `((now - requestedAt) / (scheduledFor - requestedAt)) * 100`. This handles timezone edge cases where the actual period might differ slightly from exactly 30 days.
- Text: "Deletes in {N} days" + "Scheduled: {startDate} · Deletes: {endDate}"
- Body: "All data will be permanently destroyed after {date}. Until then, your organization remains accessible. Your subscription has been cancelled, so free plan limits apply."
- Button: [Cancel Deletion] — primary/green (the safe action is visually primary)
- Footer note: "Subscription cancelled. Team members have been notified."

**Cancel flow**: Clicking "Cancel Deletion" opens a lightweight `ConfirmationModal`:
- Title: "Cancel organization deletion?"
- Description: `"{orgName}" will be restored to its normal state. Your subscription will need to be reactivated separately.`
- Buttons: [Never mind] | [Yes, keep organization] (primary/green)
- On success: toast "Organization deletion cancelled. Your Pro subscription was cancelled during the deletion process." with action button: `{ label: 'Reactivate subscription', onClick: () => router.push('/settings?tab=billing') }`. Card reverts to normal.
- If the org has more active rules than the free plan allows, show an inline warning after cancellation: "Some of your rules are paused on the free plan. Reactivate your subscription to restore them."

**CSS animation** (add to `apps/web/src/app/globals.css`):
```css
@keyframes deletion-pulse {
  0%, 100% { opacity: 1; }
  50% { opacity: 0.75; }
}
.deletion-progress-fill {
  animation: deletion-pulse 3s ease-in-out infinite;
}
@media (prefers-reduced-motion: reduce) {
  .deletion-progress-fill {
    animation: none;
  }
}
```

#### 6. Danger Tab Updates

**File**: `apps/web/src/components/settings/danger-tab.tsx`
**Changes**: Major refactor

- Fetch deletion status on mount: `useApiCall(() => apiClient.org.getDeletionStatus())`
- Conditional render with `AnimatePresence mode="wait"` crossfade to prevent layout jump:
  ```tsx
  <AnimatePresence mode="wait">
    {isPending ? (
      <motion.div key="pending" {...presets.fadeIn}><DeletionPendingCard ... /></motion.div>
    ) : (
      <motion.div key="active" {...presets.fadeIn}><DeleteOrgCard ... /></motion.div>
    )}
  </AnimatePresence>
  ```
  - If `isPendingDeletion === true` → render `DeletionPendingCard`
  - If `isPendingDeletion === false` → render active Delete Organization button (danger-solid variant)
- Remove "Coming soon" badge from Delete Organization section
- Replace static bullet list with dynamic stats from `apiClient.org.getStats()`
- Add grace period note: "A 30-day recovery window begins after confirmation."
- Non-owners: disabled button with tooltip "Only organization owners can delete the organization."

#### 7. Grace Period Login Banner

**File**: `apps/web/src/components/layout/deletion-banner.tsx` (new)

A persistent banner shown at the top of the dashboard when the user's org has `deletionStatus === 'pending_deletion'`:

```
[Warning icon] This organization is scheduled for deletion on {date}. [Cancel Deletion]
```

- Styling: `bg-warning/10 border-b border-warning/20 text-warning`
- "Cancel Deletion" is a text link that navigates to Settings > Danger Zone
- Fetched from org profile data (already loaded in dashboard layout)
- Shown to ALL members, not just the owner
- Owner sees the cancel link; non-owners see: "Contact the organization owner for details."
- **Dismissibility**: Owners see the banner persistently (they can act on it). Non-owners can dismiss with an X button — dismissal persists via `sessionStorage` (resets on new browser session, so they see it again next day as a reminder).
- **Placement**: Renders INSIDE the main content area, above page content but below fixed navigation. Uses `sticky top-0 z-10` if the content area scrolls, or fits in the static flex flow if not.

**File**: `apps/web/src/app/(dashboard)/layout.tsx`
**Changes**: Add `DeletionBanner` component at the top of the dashboard layout, conditionally rendered based on org deletion status from the session/org context.

### Tests (write alongside implementation — TDD)

#### Unit Tests
- `organizations.service.ts`:
  - `getOrgStats` returns correct counts
  - `initiateOrgDeletion` sets correct fields, throws if org already pending
  - `cancelOrgDeletion` restores active status, throws if not pending
  - `getDeletionStatus` returns correct shape
- `billing.service.ts`:
  - `cancelSubscription` calls Stripe API with correct params
  - `cancelSubscription` is no-op when no subscription exists
- `DeleteOrganizationModal`:
  - Renders 3 steps in sequence
  - Step 2 confirm button disabled until org slug matches
  - Reason checkboxes are optional
  - Loading state during API call
  - Error toast on failure
- `DeletionPendingCard`:
  - Renders countdown correctly
  - Progress bar width matches elapsed percentage
  - Cancel button triggers confirmation modal

#### Integration Tests
- `POST /api/org/delete` with correct slug → 200, org status changes
- `POST /api/org/delete` with wrong slug → 400
- `POST /api/org/delete` by non-owner → 403
- `POST /api/org/delete` on already-pending org → 409
- `POST /api/org/cancel-deletion` → 200, org status restored
- `POST /api/org/cancel-deletion` on active org → 409
- `GET /api/org/stats` returns real counts
- `GET /api/org/deletion-status` returns correct status

### Success Criteria

#### Automated Verification
- [ ] All new unit tests pass
- [ ] All new integration tests pass
- [ ] TypeScript compilation passes
- [ ] Lint passes
- [ ] Existing tests pass (no regression)

#### Manual Verification
- [ ] Owner clicks "Delete Organization" → modal opens with real stats
- [ ] Step 1 shows correct impact data
- [ ] Step 2 type-to-confirm works (case-insensitive)
- [ ] Step 2 on mobile: no autocorrect/autocapitalize interfering
- [ ] Confirm → success step shows correct date
- [ ] After closing modal, danger tab shows pending card with countdown
- [ ] Dashboard shows deletion warning banner
- [ ] Cancel Deletion flow works and restores the card to normal
- [ ] Non-owners see disabled delete button
- [ ] Stripe subscription is cancelled (check Stripe dashboard)

---

## Phase 4: Account Deletion — Full Flow

### Overview
Implement user account deletion with email verification gate (Vercel pattern), sole-owner blocker with transfer resolution path, 30-day soft-delete, and session invalidation.

### Implementation

#### 1. Account Deletion API

**File**: `apps/api/src/modules/auth/auth.service.ts` (or new `apps/api/src/modules/account/account.service.ts`)
**Changes**: Add account deletion methods

```typescript
// 1. Check if user can delete (sole owner check)
async canDeleteAccount(userId: string): Promise<{
  canDelete: boolean;
  blockingOrgs: Array<{ id: string; name: string; memberCount: number; ownerSince: string }>;
}> {
  // Find all orgs where user is owner
  // For each, check if there are other admins who could take over
  // Return blockingOrgs = orgs where user is SOLE owner with no admins
}

// 2. Get account deletion status
async getAccountDeletionStatus(userId: string): Promise<AccountDeletionStatus> {
  // Return { isPendingDeletion, scheduledAt, deletesAt, canDelete, blockingOrgs }
}

// 3. Request account deletion (sends email verification)
async requestAccountDeletion(userId: string, reasons?: { slug: string; detail?: string }): Promise<{ email: string }> {
  // 1. Verify user can delete (no sole-owner blocks)
  // 2. Generate secure token (crypto.randomBytes(32).toString('hex'))
  // 3. Store hashed token + 24h expiry in user record (deletionConfirmToken, deletionConfirmTokenExpiresAt)
  // 4. Queue account-deletion-confirm email with token link
  // 5. Write audit event: account.deletion_requested
  // 6. Return { email: user.email }
}

// 4. Confirm account deletion (via email link)
async confirmAccountDeletion(token: string): Promise<void> {
  // 1. Hash token, find user by hashed token
  // 2. Verify token not expired
  // 3. Set deletionStatus='pending_deletion', deletionRequestedAt=now(), deletionScheduledFor=now()+30days
  // 4. Clear token fields (deletionConfirmToken=null, deletionConfirmTokenExpiresAt=null)
  //    — token is SINGLE-USE, prevents replay attacks after cancellation
  // 5. DeletionStatusGuard (global APP_GUARD) will enforce read-only for this user
  // 6. Write audit event: account.deletion_confirmed
}

// 5. Cancel account deletion
async cancelAccountDeletion(userId: string): Promise<void> {
  // 1. Verify user is in pending_deletion status
  // 2. Set deletionStatus='active', clear ALL deletion fields including token fields
  // 3. Write audit event: account.deletion_cancelled
}
```

**File**: `apps/api/src/modules/auth/auth.controller.ts` (or new account controller)
**Changes**: Add endpoints

```typescript
@Get('account/deletion-status')
@UseGuards(JwtGuard)
async getAccountDeletionStatus(@UserId() userId: string) {
  return this.accountService.getAccountDeletionStatus(userId);
}

@Post('account/request-deletion')
@UseGuards(JwtGuard)
async requestDeletion(
  @UserId() userId: string,
  @Body() body: { reasons?: { slug: string; detail?: string } },
) {
  return this.accountService.requestAccountDeletion(userId, body.reasons);
}

@Post('account/confirm-deletion')
@UseGuards(ConfirmDeletionThrottleGuard) // Rate limit: 10 attempts per IP per minute
async confirmDeletion(@Body() body: { token: string }) {
  // No auth guard — this is accessed via email link
  // Rate limited to prevent brute-force token guessing (256-bit token makes this
  // infeasible, but rate limiting prevents log spam and detects attacks)
  return this.accountService.confirmAccountDeletion(body.token);
}

@Post('account/cancel-deletion')
@UseGuards(JwtGuard)
async cancelDeletion(@UserId() userId: string) {
  return this.accountService.cancelAccountDeletion(userId);
}
```

#### 2. Session Invalidation Strategy

Since TinyOps uses JWT (not database sessions), there's no session table to clear. Strategy:

- On account deletion confirmation, set `deletionStatus = 'pending_deletion'` on the user record
- **Architecture constraint**: NestJS executes global guards (APP_GUARD) BEFORE route-level guards. Since `JwtGuard` is route-level, a naive APP_GUARD for deletion status would run before `request.user` is set, making it a no-op. **Two-part fix required:**

**Step 1: Make JwtGuard a global guard**

Register `JwtGuard` as APP_GUARD so it runs on every request and sets `request.user` before any other guard.

```typescript
// app.module.ts
providers: [
  { provide: APP_GUARD, useClass: JwtGuard },
  { provide: APP_GUARD, useClass: DeletionStatusGuard },
]
```

Add a `@Public()` decorator and metadata check to `JwtGuard` so unauthenticated routes can opt out:

```typescript
// decorators/public.decorator.ts (new)
export const IS_PUBLIC_KEY = 'isPublic';
export const Public = () => SetMetadata(IS_PUBLIC_KEY, true);
```

```typescript
// jwt.guard.ts — add at top of canActivate():
const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
  context.getHandler(),
  context.getClass(),
]);
if (isPublic) return true;
```

**Unauthenticated endpoints requiring `@Public()`** (6 POST routes found in codebase):
- `POST webhooks/resend` — `resend-webhook.controller.ts`
- `POST api/webhooks/rules/:ruleId` — `webhook.controller.ts`
- `POST api/billing/webhooks/stripe` — `billing.controller.ts`
- `POST api/webhooks/github/:orgId` — `policy-webhook.controller.ts`
- `POST api/unsubscribe/:token/category/:category` — `unsubscribe.controller.ts`
- `POST api/unsubscribe/:token/all` — `unsubscribe.controller.ts`
- `GET health` — `health.controller.ts`
- `POST api/auth/account/confirm-deletion` — the new confirm endpoint (token-based, no JWT)

**Step 2: Register DeletionStatusGuard as second APP_GUARD**

Runs after JwtGuard, so `request.user` is guaranteed to be set for authenticated routes.

- If `deletionStatus === 'pending_deletion'`: allow read operations (`GET`/`HEAD`/`OPTIONS`), block write operations (`POST`/`PUT`/`PATCH`/`DELETE`) with `ACCOUNT_PENDING_DELETION` error
- Uses a `@SkipDeletionCheck()` decorator (Reflector-based, same pattern as `@Public()`) for exempted endpoints like cancel-deletion. **Do NOT use URL matching** — `request.url.includes(...)` is fragile (query strings, partial matches).
- Cache deletion status with 30-second TTL to avoid a DB hit on every request
- On the frontend, the error handler shows: "Your account is scheduled for deletion. Cancel deletion in Settings to continue."
- Existing JWTs expire naturally within 24h
- **Full-page read-only banner**: When a user with `deletionStatus === 'pending_deletion'` logs in, show a persistent banner on ALL pages (not just Danger Zone): "Your account is scheduled for deletion on {date}. You can view your data but cannot make changes. [Cancel Deletion] to restore full access." This prevents the surprise 403 on write attempts.

**File**: `apps/api/src/modules/auth/guards/deletion-status.guard.ts` (new)

```typescript
@Injectable()
export class DeletionStatusGuard implements CanActivate {
  private cache = new Map<string, { status: string; ts: number }>();
  private CACHE_TTL = 30_000; // 30 seconds

  constructor(
    @Inject('DB') private db: DrizzleDB,
    private reflector: Reflector,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    // Check @SkipDeletionCheck() decorator
    const skip = this.reflector.getAllAndOverride<boolean>('skipDeletionCheck', [
      context.getHandler(),
      context.getClass(),
    ]);
    if (skip) return true;

    const request = context.switchToHttp().getRequest();
    const userId = request.user?.userId;
    if (!userId) return true; // Unauthenticated (already passed @Public() check in JwtGuard)

    const cached = this.cache.get(userId);
    const now = Date.now();
    let status: string;

    if (cached && now - cached.ts < this.CACHE_TTL) {
      status = cached.status;
    } else {
      const user = await this.db.query.users.findFirst({
        where: eq(users.id, userId),
        columns: { deletionStatus: true },
      });
      status = user?.deletionStatus ?? 'active';
      this.cache.set(userId, { status, ts: now });
    }

    if (status === 'pending_deletion') {
      const method = request.method;
      if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) {
        throw new ForbiddenException({
          code: 'ACCOUNT_PENDING_DELETION',
          message: 'Your account is scheduled for deletion. Cancel deletion in Settings to continue.',
        });
      }
    }

    return true;
  }
}
```

**Endpoints requiring `@SkipDeletionCheck()`:**
- `POST /api/auth/account/cancel-deletion` — must be writable so user can cancel
- `POST /api/auth/account/confirm-deletion` — already `@Public()`, skip is implicit

#### 3. Email Verification Landing Page

**File**: `apps/web/src/app/account/confirm-deletion/page.tsx` (new)

A standalone page (outside dashboard layout) that handles the email confirmation link:

- URL: `/account/confirm-deletion?token=abc123`
- On load: calls `POST /api/auth/account/confirm-deletion` with the token
- **Success**: shows "Account deletion confirmed. Your account will be permanently deleted on {date}." with clear explanation: "You are now in a 30-day grace period. You can still sign in to view your data or cancel deletion, but you cannot create or modify anything. If you change your mind, go to Settings > Danger Zone and click 'Cancel Deletion.'" CTA: [Go to Settings] (primary) + [Sign out] (ghost)
- **Error (expired)**: shows "This link has expired." with TWO options: (1) [Resend confirmation email] button that calls `requestAccountDeletion` directly (requires auth — if logged in, sends immediately; if not, redirects to sign-in first), (2) [Go to Settings] to start over. This saves the user from re-navigating the full modal flow.
- **Error (invalid)**: shows "This link is not valid. It may have been used already, copied incorrectly, or belongs to a different account. Please start the account deletion process again from Settings." CTA: [Go to Settings]

#### 4. Delete Account Modal — Multi-Step

**File**: `apps/web/src/components/settings/delete-account-modal.tsx` (new)

**Blocker State: Sole Owner**

If `canDelete === false`, clicking Delete Account opens a blocker modal instead of the deletion flow:

- Icon: `UserX` in amber circle
- Title: "Cannot delete your account"
- Body: "You are the sole owner of {N} organization(s). You must resolve ownership before deleting your account."
- For each blocking org:
  - Card with `Building2` icon, org name, member count, "owner since" date
  - Card has `hover:bg-surface-primary/50 transition-colors`. The "Transfer Ownership" link has `text-accent hover:underline`. The full card is NOT clickable (only the link).
  - **If org has other admins**: "Transfer Ownership →" link — for the currently-viewed org, close the modal and smooth-scroll to the Transfer Ownership card with a brief highlight. For other orgs, link switches org context and navigates to that org's Danger Zone.
  - **If org has only the owner (single-member org)**: Show a different option: "You are the only member of {orgName}. You can either transfer ownership to someone else, or delete the organization first." Two links: "Invite a team member" (→ Team tab) | "Delete this organization" (→ opens org deletion modal directly). This prevents the impossible 8-step journey of invite→accept→promote→transfer→delete.
- Footer: "Once all organizations are resolved, you can proceed with account deletion."
- Button: [Got it] (closes modal)

**Step 1: Consequences**

- Icon: `UserX` in red circle
- Title: "Delete your account?"
- Body: "This will permanently delete your personal account and all associated data after a 30-day grace period."
- "PERMANENTLY DELETED AFTER 30 DAYS" box (bg-danger/5): User profile and avatar, All active sessions and auth tokens, Email notification preferences, Organization memberships (removed after 30-day grace period — you retain access until then)
- "RETAINED (not affected)" box (bg-emerald/5): Organizations you belong to (data remains), Rules and integrations you created (ownership transfers to org)
- Small GDPR note: "This action complies with GDPR Article 17 and CCPA."
- Buttons: [Cancel] | [I understand, continue]

**Step 2: Email Verification**

After clicking "I understand", the API is called to send the verification email. Then:

- Icon: `Mail` in red circle
- Title: "Check your email"
- Body: `We sent a confirmation link to: {email}`
- "Click the link in the email to confirm account deletion. The link expires in 24 hours."
- Resend section: "Didn't receive it? Check spam or [resend email] (available in 60s)" — 60-second countdown timer on resend
- After 2 failed resend attempts, show: "Still not receiving it? Your email on file is {maskedEmail}. If this is incorrect, update your email in Profile settings first." with a direct link to profile email settings.
- Button: [Done] (closes modal)

No type-to-confirm needed — the email link IS the confirmation (Vercel pattern).

**Step 3 occurs on the email landing page, not in the modal.**

#### 5. Account Pending State in Danger Tab

When `user.deletionStatus === 'pending_deletion'`, the Delete Account card transforms similarly to org deletion:

- Clock icon with pulse
- "Account scheduled for deletion"
- Progress bar + countdown
- [Cancel Deletion] button (green)
- "You can view your data and cancel deletion until {date}. Write operations are restricted during the grace period."

#### 6. API Client Methods

**File**: `apps/web/src/lib/api-client.ts`

```typescript
// In an account section:
account: {
  getDeletionStatus: () =>
    request<AccountDeletionStatus>('/api/auth/account/deletion-status'),

  requestDeletion: (reasons?: { slug: string; detail?: string }) =>
    request<{ email: string; message: string }>('/api/auth/account/request-deletion', {
      method: 'POST',
      body: JSON.stringify({ reasons }),
    }),

  confirmDeletion: (token: string) =>
    request<{ message: string }>('/api/auth/account/confirm-deletion', {
      method: 'POST',
      body: JSON.stringify({ token }),
    }),

  cancelDeletion: () =>
    request<{ message: string }>('/api/auth/account/cancel-deletion', {
      method: 'POST',
    }),
},
```

#### 7. Danger Tab Updates for Account Deletion

**File**: `apps/web/src/components/settings/danger-tab.tsx`
**Changes**: Update Delete Account section

- Fetch account deletion status: `useApiCall(() => apiClient.account.getDeletionStatus())`
- If `canDelete === false`: button opens blocker modal
- If `canDelete === true` and not pending: button opens `DeleteAccountModal`
- If pending deletion: render pending card with countdown + cancel
- Remove "Coming soon" badge
- Owner warning transforms: instead of static yellow box saying "You must transfer ownership", it now links directly to the Transfer Ownership action above

### Tests (write alongside implementation — TDD)

#### Unit Tests
- `canDeleteAccount`: correctly identifies sole owners vs non-sole owners
- `requestAccountDeletion`: generates token, queues email, blocks if can't delete
- `confirmAccountDeletion`: sets pending status, rejects expired/invalid tokens
- `cancelAccountDeletion`: restores active status
- `DeleteAccountModal`: renders blocker for sole owners, renders flow for eligible users
- Email step: resend button has 60s cooldown
- Session check: write ops blocked for pending-deletion users, read ops allowed

#### Integration Tests
- `POST /api/auth/account/request-deletion` → sends email, returns masked email
- `POST /api/auth/account/confirm-deletion` with valid token → user status changes
- `POST /api/auth/account/confirm-deletion` with expired token → 400
- `POST /api/auth/account/request-deletion` for sole owner → 400 with blocking orgs
- `GET /api/auth/account/deletion-status` returns correct blocker info
- Write operation after account deletion → 403 with ACCOUNT_PENDING_DELETION code

### Success Criteria

#### Automated Verification
- [ ] All new unit tests pass
- [ ] All new integration tests pass
- [ ] TypeScript compilation passes
- [ ] Lint passes

#### Manual Verification
- [ ] Sole org owner clicks Delete Account → sees blocker modal with org list
- [ ] Blocker modal links to Transfer Ownership
- [ ] After transferring ownership, Delete Account flow works
- [ ] Step 1 shows correct consequences
- [ ] Step 2 sends email (check inbox)
- [ ] Resend button has 60s cooldown
- [ ] Email link opens confirmation page
- [ ] After confirming, danger tab shows pending state with countdown
- [ ] Cancel Deletion restores account to normal
- [ ] Write operations (create rule, etc.) are blocked during pending deletion
- [ ] Read operations (view dashboard, etc.) still work during pending deletion
- [ ] Expired email link shows appropriate error page

---

## Phase 5: Hard Purge Worker — Daily Cron for Permanent Deletion

### Overview
Create a BullMQ processor that runs daily, finds organizations and users whose deletion grace period has expired, anonymizes audit records, and performs permanent data destruction.

### Implementation

#### 1. Purge Processor

**File**: `apps/api/src/modules/deletion/deletion-purge.processor.ts` (new)

```typescript
@Processor('deletion-purge', { concurrency: 1, lockDuration: 300_000 })
export class DeletionPurgeProcessor {
  async process(job: Job) {
    const results = { orgsDeleted: 0, usersDeleted: 0, errors: [] };

    // 1. Find expired org deletions
    const expiredOrgs = await this.db.query.organizations.findMany({
      where: and(
        eq(organizations.deletionStatus, 'pending_deletion'),
        lte(organizations.deletionScheduledFor, new Date()),
      ),
    });

    for (const org of expiredOrgs) {
      try {
        await this.purgeOrganization(org);
        results.orgsDeleted++;
      } catch (err) {
        results.errors.push({ type: 'org', id: org.id, error: err.message });
      }
    }

    // 2. Find expired user deletions
    const expiredUsers = await this.db.query.users.findMany({
      where: and(
        eq(users.deletionStatus, 'pending_deletion'),
        lte(users.deletionScheduledFor, new Date()),
      ),
    });

    for (const user of expiredUsers) {
      try {
        await this.purgeUser(user);
        results.usersDeleted++;
      } catch (err) {
        results.errors.push({ type: 'user', id: user.id, error: err.message });
      }
    }

    return results;
  }

  private async purgeOrganization(org: typeof organizations.$inferSelect) {
    // 1. Clean up failedAuditEvents (no FK, manual cleanup)
    await this.db.delete(failedAuditEvents).where(eq(failedAuditEvents.orgId, org.id));

    // 2. Hard delete the org row — cascades handle everything else
    await this.db.delete(organizations).where(eq(organizations.id, org.id));

    // 3. Queue account-deletion-complete email to the owner
    // (only if the owner's account is still active)
  }

  private async purgeUser(user: typeof users.$inferSelect) {
    // 1. FK SET NULL handles audit_events.actorId, approvals.requestedBy, etc.
    //    automatically on DELETE — no manual anonymization needed.
    //    The NOT NULL constraints were dropped in Phase 1 migration.
    //    INNER JOINs were changed to LEFT JOINs in Phase 1, so null actors
    //    display as "Deleted user" in the activity feed.

    // 2. Update organizations.ownerId where this user is owner
    //    (Should not happen — sole-owner guard prevents this — but safety check)
    const ownedOrgs = await this.db.query.organizations.findMany({
      where: eq(organizations.ownerId, user.id),
    });
    if (ownedOrgs.length > 0) {
      throw new Error(`Cannot purge user ${user.id}: still owns ${ownedOrgs.length} org(s)`);
    }

    // 3. Hard delete the user row — cascades handle orgMembers, notifications, etc.
    //    SET NULL FKs handle audit_events, rules.createdBy, approvals, etc.
    await this.db.delete(users).where(eq(users.id, user.id));

    // 4. Queue account-deletion-complete email to user's email
    await this.emailQueue.queueEmail({
      to: user.email,
      subject: 'Your TinyOps account has been deleted',
      templateId: 'account-deletion-complete',
      data: { email: user.email, deletionDate: user.deletionRequestedAt },
    });
  }
}
```

#### 2. Purge Scheduler

**File**: `apps/api/src/modules/deletion/deletion-purge.scheduler.ts` (new)

```typescript
@Injectable()
export class DeletionPurgeScheduler implements OnModuleInit {
  constructor(@InjectQueue('deletion-purge') private queue: Queue) {}

  async onModuleInit() {
    await this.queue.upsertJobScheduler('purge-expired-deletions', {
      pattern: '0 4 * * *', // Daily at 4 AM UTC
    }, {
      name: 'purge-expired-deletions',
    });

    // Cleanup old completed/failed jobs
    await this.queue.clean(24 * 60 * 60 * 1000, 24, 'completed');
    await this.queue.clean(48 * 60 * 60 * 1000, 48, 'failed');
  }
}
```

#### 3. Module Registration

**File**: `apps/api/src/modules/deletion/deletion.module.ts` (new)

```typescript
@Module({
  imports: [
    BullModule.registerQueue({ name: 'deletion-purge' }),
    // ... other imports
  ],
  providers: [
    DeletionPurgeProcessor,
    DeletionPurgeScheduler,
  ],
})
export class DeletionModule {}
```

Register in the main app module.

#### 4. Error Handling & Monitoring

- Each org/user purge is wrapped in try/catch — one failure doesn't block others
- Errors are collected and returned in the job result for monitoring
- If a user still owns orgs (shouldn't happen but safety), the purge throws and skips that user
- Job retry: 2 attempts with exponential backoff (built into BullMQ config)
- The 4 AM UTC schedule runs during low-traffic hours
- **Idempotency**: The purge operations are inherently idempotent — deleting an already-deleted row is a no-op, and the `failedAuditEvents` cleanup before org delete is safe to re-run. If the worker crashes between step 1 (cleanup) and step 2 (hard delete), retry will succeed because deleting already-deleted `failedAuditEvents` rows is a no-op.
- **Important**: The purge worker queries directly via `this.db` rather than through service methods that apply `whereActive` filters. Service methods would return null for `pending_deletion` records, breaking the purge flow.
- **Active BullMQ jobs**: Scheduled rule executions and notification digests continue to fire during the grace period. This is by design — the org remains accessible. After hard purge, all related BullMQ jobs referencing the org will fail gracefully (org not found) and be cleaned up by BullMQ's built-in job retention.

### Tests (write alongside implementation — TDD)

#### Unit Tests
- `purgeOrganization`: deletes org and failedAuditEvents, cascades verified
- `purgeUser`: blocks if user still owns org, deletes otherwise
- `purgeUser`: queues completion email
- Scheduler: registers correct cron pattern

#### Integration Tests
- Create org with pending_deletion + expired scheduledFor → purge deletes it
- Create user with pending_deletion + expired scheduledFor → purge deletes it
- Verify cascade: after org purge, rules/executions/integrations are gone
- Verify SET NULL: after user purge, audit_events.actorId is null (not dangling)
- User with active org ownership → purge throws and skips

### Success Criteria

#### Automated Verification
- [ ] All purge tests pass
- [ ] TypeScript compilation passes
- [ ] Lint passes

#### Manual Verification
- [ ] Create a test org with expired deletion schedule → run worker manually → org is purged
- [ ] Verify all cascaded tables are empty after org purge
- [ ] Verify failedAuditEvents for that org are cleaned up
- [ ] Verify completion email is sent after purge
- [ ] Verify user purge with owned org throws appropriate error

---

## Phase 6: Email Templates — Deletion Notifications

### Overview
Create four email templates for the deletion lifecycle using the existing React Email component library.

### Implementation

#### 1. org-deletion-initiated.tsx

**File**: `packages/email/src/templates/org-deletion-initiated.tsx` (new)

Sent to ALL team members AND the owner when an org owner initiates deletion.

```
Subject: "{orgName}" is scheduled for deletion

[StatusIndicator: danger]
[H1: Organization deletion initiated]

(If recipient IS the owner):
  You have scheduled "{orgName}" for deletion.
(If recipient is NOT the owner):
  The organization "{orgName}" has been scheduled for deletion by {ownerName}.

All data will be permanently deleted on {deletionDate}.

[AlertBox: danger, "What this means for you"]
  Your access to {orgName} will be revoked on {deletionDate}.
  Your personal TinyOps account is NOT affected.
  If you need to save any work from {orgName}, you have until {deletionDate} to do so.

[StepList: What happens next]
  1. Organization remains accessible during the 30-day grace period
     (subscription has been cancelled; free plan limits apply)
  2. The owner can cancel deletion at any time before {deletionDate}
  3. After {deletionDate}, all data is permanently destroyed

(If recipient IS the owner):
  [CtaButton: "View Organization Settings"]
(If recipient is NOT the owner):
  [CtaButton: "Contact {ownerName}" — mailto:{ownerEmail}]

[Caption: This email serves as confirmation of the deletion request for GDPR compliance.]
```

Props: `orgName`, `ownerName`, `ownerEmail`, `deletionDate`, `settingsUrl`, `isOwner` (boolean), `recipientName`

#### 2. org-deletion-cancelled.tsx

**File**: `packages/email/src/templates/org-deletion-cancelled.tsx` (new)

Sent to ALL team members when org deletion is cancelled.

```
Subject: "{orgName}" deletion has been cancelled

[StatusIndicator: success]
[H1: Deletion cancelled]

Good news. The scheduled deletion of "{orgName}" has been cancelled
by {ownerName}. Your access is unaffected.

[AlertBox: info, "No action needed"]
  Everything is back to normal. Your data and access remain intact.

[CtaButton: "Open Dashboard"]
```

Props: `orgName`, `ownerName`, `dashboardUrl`

#### 3. account-deletion-confirm.tsx

**File**: `packages/email/src/templates/account-deletion-confirm.tsx` (new)

Sent to the user when they request account deletion (email verification gate).

```
Subject: Confirm your account deletion

[StatusIndicator: danger]
[H1: Confirm account deletion]

You requested to delete your TinyOps account. Click the button below
to confirm. This link expires in 24 hours.

[AlertBox: danger, "This action starts a 30-day deletion process"]
  After 30 days, your account and all personal data will be
  permanently purged.

[CtaButton: "Confirm Account Deletion" — danger variant]

[Caption: If you did not request this, ignore this email.
Your account will remain active.]

[Caption: Link not working? Copy this URL: {confirmUrl}]
```

Props: `confirmUrl`, `expiresIn` (string, e.g., "24 hours")

#### 4. account-deletion-complete.tsx

**File**: `packages/email/src/templates/account-deletion-complete.tsx` (new)

Sent after the 30-day purge completes.

```
Subject: Your TinyOps account has been deleted

[StatusIndicator: info]
[H1: Account deleted]

Your TinyOps account ({email}) has been permanently deleted
as requested on {requestDate}.

[AlertBox: info, "What was removed"]
  Your profile, sessions, preferences, and all personal data have
  been permanently purged in accordance with GDPR and CCPA.

If you'd like to use TinyOps again in the future, you're welcome
to create a new account at any time.

[CtaButton: secondary, "Visit TinyOps"]
```

Props: `email`, `requestDate`, `appUrl`

#### 5. ownership-transferred.tsx

**File**: `packages/email/src/templates/ownership-transferred.tsx` (new)

Sent to the NEW owner after ownership transfer.

```
Subject: You are now the owner of "{orgName}"

[StatusIndicator: info]
[H1: Ownership transferred]

{previousOwnerName} has transferred ownership of "{orgName}" to you
on {transferDate}.

[AlertBox: info, "What this means"]
  As owner, you manage billing, can delete the organization, and
  control team access. {previousOwnerName} is now an admin.

[CtaButton: "View Organization Settings"]
```

Props: `orgName`, `previousOwnerName`, `transferDate`, `settingsUrl`

#### 6. Template Registration

**File**: `packages/email/src/index.ts` (or wherever templates are registered)
**Changes**: Register all five new templates in the template registry

```typescript
'org-deletion-initiated': { component: OrgDeletionInitiated, from: 'transactional' },
'org-deletion-cancelled': { component: OrgDeletionCancelled, from: 'transactional' },
'account-deletion-confirm': { component: AccountDeletionConfirm, from: 'transactional' },
'account-deletion-complete': { component: AccountDeletionComplete, from: 'transactional' },
'ownership-transferred': { component: OwnershipTransferred, from: 'transactional' },
```

### Tests (write alongside implementation — TDD)

#### Unit Tests
- Each template renders without errors
- Each template produces valid HTML
- Props are correctly interpolated
- CTA buttons have correct URLs
- StatusIndicator shows correct severity

#### Visual Tests
- Preview each template in the email dev server (`pnpm --filter @tinyops/email dev`)
- Verify dark theme rendering
- Verify mobile responsiveness

### Success Criteria

#### Automated Verification
- [ ] All template render tests pass
- [ ] TypeScript compilation passes
- [ ] Lint passes

#### Manual Verification
- [ ] Preview all 4 templates in the email dev server
- [ ] Verify correct branding (logo, colors, footer)
- [ ] Verify all dynamic props render correctly
- [ ] Verify CTA buttons link to correct URLs
- [ ] Verify email renders correctly in Gmail and Apple Mail (spot check)

---

## Testing Strategy

Tests are integrated into each phase above using TDD principles. The overall strategy:

**Unit Tests** (majority):
- Service methods: getOrgStats, initiateOrgDeletion, cancelOrgDeletion, canDeleteAccount, requestAccountDeletion, confirmAccountDeletion, cancelAccountDeletion, cancelSubscription
- Components: DeleteOrganizationModal steps, DeleteAccountModal steps, DeletionPendingCard, DeletionBanner, TransferOwnership UI
- Worker: purgeOrganization, purgeUser
- Email templates: render without errors, correct HTML output

**Integration Tests** (key paths):
- All new API endpoints with auth/role guards
- DB migration: columns exist, FKs updated, defaults correct
- Cascade behavior: org deletion cascades to all child tables
- SET NULL behavior: user deletion nullifies audit event references
- Stripe: subscription cancellation via API
- Email: templates queued correctly via BullMQ

## Performance Considerations

- **Org stats query** (`getOrgStats`): Uses `COUNT(*)` on indexed columns (`orgId` indexes exist on all tables). Fast for typical org sizes (<10K rows per table). No N+1.
- **Purge worker**: Processes one org/user at a time with error isolation. For v1, this is fine. If org count exceeds 10,000, batch with cursor pagination.
- **Soft-delete query overhead**: Adding `AND deletion_status = 'active'` to ~20-30 queries. Partial indexes `idx_organizations_deletion` and `idx_users_deletion` (created in Phase 1) optimize the purge worker's query. For regular queries, the `deletion_status = 'active'` filter is cheap since almost all records match.
- **DeletionStatusGuard overhead**: The global guard adds a user table query to every authenticated request. Mitigated by a 30-second in-memory cache keyed by userId. This adds ~0ms to most requests (cache hit) and ~1-2ms on cache miss. Consider migrating to Redis for multi-instance deployments.
- **JwtGuard as APP_GUARD**: Making JwtGuard global means it runs on every request including static assets and health checks. The `@Public()` decorator on unauthenticated routes ensures these skip JWT verification with minimal overhead (Reflector metadata lookup is ~0ms).
- **Dashboard banner**: Reads from org profile data already fetched in the dashboard layout. No additional API call.

## Migration Notes

### Database Migration Steps
1. Run `drizzle-kit generate` to produce SQL migration
2. Review the generated SQL (especially FK constraint changes — `DROP CONSTRAINT` + `ADD CONSTRAINT` pairs)
3. Apply with `DATABASE_URL=... pnpm --filter @tinyops/db db:migrate`
4. Verify: all existing records have `deletion_status = 'active'`
5. Verify: FK constraints updated (check with `\d+ audit_events` in psql)

### Rollback Strategy
- Schema changes are additive (new columns with defaults) — safe to keep even if feature is reverted
- FK constraint changes are the riskiest part — test in staging before production
- If needed, revert FK changes by re-running original constraint definitions

## Accessibility Checklist

- [ ] All destructive modals use `role="alertdialog"` (add `role` prop to Dialog component, default "dialog", override to "alertdialog"). Non-destructive modals (cancel confirmation) keep `role="dialog"`.
- [ ] Type-to-confirm input has `aria-describedby` pointing to instruction text
- [ ] Consequence lists use semantic `<ul>` with `<li>` items
- [ ] Disabled confirm button announces state: `aria-disabled="true"`
- [ ] Progress bar: `role="progressbar"`, `aria-valuenow={elapsedDays}` (integer 0-30), `aria-valuemin={0}`, `aria-valuemax={30}`, `aria-label="Deletion grace period: {30 - elapsedDays} days remaining"`
- [ ] Focus trap in all modals (existing Dialog component handles this)
- [ ] Escape key closes modal EXCEPT during API submission (override Dialog onClose to no-op while isSubmitting)
- [ ] Color contrast: Red on dark bg ≥ 4.5:1, Warning on dark bg ≥ 4.5:1
- [ ] `prefers-reduced-motion` respected for pulse animation and step transitions
- [ ] All buttons have visible focus indicators (`focus-visible:shadow-ring-offset`)
- [ ] `aria-live="polite"` region inside multi-step modals announces step changes to screen readers
- [ ] Focus management between steps: when transitioning, move focus to the first interactive element of the new step

## Security Considerations

- Type-to-confirm input: `autoComplete="off"`, `spellCheck={false}` — no password manager interference
- Rate limiting: max 3 deletion attempts per hour per user (reuse existing throttle guard pattern)
- Rate limiting on unauthenticated `confirm-deletion` endpoint: 10 attempts per IP per minute (prevents brute-force token guessing and log spam)
- Email confirmation token: `crypto.randomBytes(32)`, stored as SHA-256 hash in DB, 24h TTL, **single-use** — token is cleared after successful confirmation and also cleared on cancellation to prevent replay
- Audit trail: every deletion action logged (`org.deletion_initiated`, `org.deletion_cancelled`, `account.deletion_requested`, `account.deletion_confirmed`, `account.deletion_cancelled`)
- Grace period enforced server-side — cannot be bypassed by client
- Owner-only guard on org deletion endpoints (existing `@Roles('owner')` decorator)
- Global `DeletionStatusGuard` (APP_GUARD) enforces read-only for pending-deletion users on ALL endpoints
- Stripe cancellation uses `prorate: true` — fair billing
- Stripe cancellation called BEFORE DB update — prevents inconsistent state where DB says pending but subscription is active

## Edge Cases Handled

| Scenario | Behavior |
|----------|----------|
| API error during deletion | Toast error, modal stays on confirm step |
| Org already pending deletion | Button shows "Deletion in progress" (disabled), pending card renders |
| Two owners try to delete simultaneously | Idempotent — second request sees org already pending |
| Stripe cancellation fails | Block deletion, show error, allow retry |
| User deletes account while part of multiple orgs | Removed from all orgs (orgMembers CASCADE) |
| Session expires during modal | Next API call fails 401, redirect to login |
| Another owner cancels deletion while user views stale UI | Next page focus/refetch updates the card |
| Email confirmation link expired | Landing page shows expired message with retry CTA |
| Email link clicked on different device | Works — token tied to deletion request, not session |
| User types org name wrong | Input doesn't match, button stays disabled |
| Mobile keyboard autocorrect | Disabled via `autoCorrect="off"`, `autoCapitalize="off"` |
| Cron job fails to purge | Job retries (BullMQ), errors logged, manual review |
| User is sole owner and tries to delete account | Blocker modal shows with transfer ownership link |
| User owns org with no admins | Blocker modal offers "delete org" or "invite admin" paths |
| Sole owner of single-member org wants to delete account | Blocker offers "Delete this organization first" shortcut |
| Owner transfers ownership during grace period | New owner inherits pending-deletion state and CAN cancel it |
| User has org + account both pending deletion | Both pending cards shown in Danger Zone with clear labels |
| User changes email during pending account deletion | Token was tied to user record not email — old email has the link. Show warning if email changes during pending request. |
| Stripe has active billing dispute during org deletion | Allow deletion but warn: "You have an outstanding billing issue. Cancellation will proceed but you may still be charged for the disputed amount." |
| New user accepts invitation to pending-deletion org | Invitation treated as invalid — `findOrCreateOrgForUser` filters by `deletionStatus = 'active'` |
| Token replay after cancellation | Token is cleared on both confirmation and cancellation — replay returns "invalid link" |
| Confirm-deletion endpoint brute-force | Rate limited to 10 attempts/IP/minute + 256-bit token makes guessing infeasible |

## References

- Issue: [#235](https://github.com/Okekejr/tinyops/issues/235)
- Business Review: `.context/reviews/business-review-235.md`
- UX Review: `.context/reviews/ux-review-235.md`
- Consumer Review: `.context/reviews/consumer-review-235.md`
- Danger Tab: `apps/web/src/components/settings/danger-tab.tsx`
- Dialog component (add `role` prop): `apps/web/src/components/ui/dialog.tsx`
- Motion presets (add `stepForward`): `apps/web/src/components/ui/motion.tsx`
- ConfirmationModal (add `focusRingVariant` prop, optional): `apps/web/src/components/ui/confirmation-modal.tsx`
- DeletionStatusGuard (new global guard): `apps/api/src/modules/auth/guards/deletion-status.guard.ts`
- Transfer Ownership API: `apps/api/src/modules/team/team.service.ts:415-465`
- Billing Service: `apps/api/src/modules/billing/billing.service.ts`
- DB Schema: `packages/db/src/schema/organizations.ts`, `packages/db/src/schema/users.ts`
- ConfirmationModal: `apps/web/src/components/ui/confirmation-modal.tsx`
- Dialog: `apps/web/src/components/ui/dialog.tsx`
- Email Components: `packages/email/src/components/`
- BullMQ Pattern: `apps/api/src/modules/notifications/digest.processor.ts`
